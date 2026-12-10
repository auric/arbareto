// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T029: the three stash views of `readCommitChanges`, `readCommitFile`, and `readSubmoduleChange` (spec FR-009, FR-010, plan.md D5, data-model §3, contract Δ3).
// The oracle is Git's own `diff-tree` and `diff` between the same commits.

import { describe, expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STASH_LISTING_BYTES } from "../../src/contracts/limits";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { git, gitText, outcome, readOk, SUCCEEDED, subcommand, withService } from "./hunk-harness";
import { waitFor } from "./history-view-harness";
import { caseTest, once, type Capability, type Service, type ServiceResponse } from "./service-harness";

for (const module of ["stash", "session", "commit-changes", "blame"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T029";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 300_000;
const FILE_ALLOW = ["-c", "protocol.file.allow=always"];
const STATUS: Record<string, string> = { A: "added", D: "deleted", M: "modified", R: "renamed", T: "type-changed" };

type Views = { working: string; staged: string; untracked: string };
interface Changes {
  changesId: string;
  viewId: string;
  oid: string;
  parents: string[];
  base: { kind: string; oid?: string };
  files: { fileId: number; status: string; pathBytes: string; oldPathBytes?: string; kind: string; score?: number }[];
}

let builds = 0;
const b64 = (path: string) => Buffer.from(path).toString("base64");
const head = (repo: string) => gitText(repo, ["rev-parse", "HEAD"]).trim();
const write = (repo: string, path: string, text: string) => writeFileSync(join(repo, path), text);
const commitAll = (repo: string, message: string) => {
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "--no-verify", "-m", message]);
};
const emptyTree = (repo: string) => gitText(repo, ["hash-object", "-t", "tree", "--stdin"], { input: new Uint8Array() }).trim();

// H with f.txt and g.txt. The entry holds a staged and a working change of f.txt, a working change of g.txt, and the untracked u.txt.
function stashed(name: string): { repo: string; h: string; w: string; i: string; u: string } {
  const repo = join(fixtureDir(`t029-${name}-${++builds}`), "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  write(repo, "f.txt", "1\n");
  write(repo, "g.txt", "g\n");
  commitAll(repo, "H");
  write(repo, "f.txt", "staged\n");
  git(repo, ["add", "f.txt"]);
  write(repo, "f.txt", "working\n");
  write(repo, "g.txt", "g changed\n");
  write(repo, "u.txt", "untracked\n");
  git(repo, ["stash", "push", "-q", "-u", "-m", "entry"]);
  const [w, h, i, u] = gitText(repo, ["rev-list", "--parents", "-n", "1", "refs/stash"]).trim().split(" ") as [string, string, string, string];
  expect(head(repo)).toBe(h);
  return { repo, h, w, i, u };
}

// diff-format(5) raw `-z` records of Git's own listing between `base` and `oid`.
function oracle(repo: string, base: string, oid: string, global: string[] = []) {
  const out = git(repo, [...global, "diff-tree", "-r", "-z", "--raw", "-M", "-l1000", base, oid]);
  const parts: Buffer[] = [];
  for (let at = 0; at < out.length; ) {
    const nul = out.indexOf(0, at);
    parts.push(out.subarray(at, nul));
    at = nul + 1;
  }
  const entries: { status: string; pathBytes: string }[] = [];
  for (let k = 0; k < parts.length; ) {
    const status = parts[k]!.toString("latin1").split(" ")[4]!;
    const two = status.startsWith("R");
    entries.push({ status: STATUS[status[0]!]!, pathBytes: parts[k + (two ? 2 : 1)]!.toString("base64") });
    k += two ? 3 : 2;
  }
  return entries;
}
const shape = (c: Changes) => c.files.map((f) => ({ status: f.status, pathBytes: f.pathBytes }));
// The `+` and `-` lines of a patch, without the file headers.
const changeLines = (patch: string) =>
  patch
    .split("\n")
    .filter((l) => (l.startsWith("+") && !l.startsWith("+++")) || (l.startsWith("-") && !l.startsWith("---")))
    .join("\n");

interface Opened {
  repositoryId: string;
  views: Views;
}
const envelope = async (service: Service, repositoryId: string) => ({ repositoryId, repositoryGeneration: (await readOk(service, repositoryId)).generation });

async function listStashes(service: Service, repositoryId: string): Promise<Views> {
  const response = await service.request<{ views: Views }>("readStashes", {}, await envelope(service, repositoryId));
  expect(outcome(response)).toEqual(SUCCEEDED);
  return response.result!.views;
}
async function opened(service: Service, repo: string): Promise<Opened> {
  const { repositoryId } = await service.register(repo);
  return { repositoryId, views: await listStashes(service, repositoryId) };
}
const readChanges = async (service: Service, o: Opened, viewId: string, oid: string, parent = 0): Promise<ServiceResponse<Changes>> =>
  service.request<Changes>("readCommitChanges", { viewId, oid, parent }, await envelope(service, o.repositoryId));
async function changesOk(service: Service, o: Opened, viewId: string, oid: string): Promise<Changes> {
  const response = await readChanges(service, o, viewId, oid);
  expect(outcome(response)).toEqual(SUCCEEDED);
  return response.result!;
}
async function patchOf(service: Service, o: Opened, c: Changes, path: string): Promise<string> {
  const file = c.files.find((f) => f.pathBytes === b64(path))!;
  const response = await service.request<{ patch: string | null }>("readCommitFile", { changesId: c.changesId, fileId: file.fileId }, await envelope(service, o.repositoryId));
  expect(outcome(response)).toEqual(SUCCEEDED);
  return Buffer.from(response.result!.patch!, "base64").toString("utf8");
}

describe("the three views (plan.md D5, data-model §3)", () => {
  caseTest(TASK, "working gives diff-tree H W, staged gives diff-tree H I, and untracked gives the empty-tree listing of U", SHELL, () =>
    withService({ name: "t029-views" }, async (service) => {
      const s = stashed("views");
      const o = await opened(service, s.repo);
      const working = await changesOk(service, o, o.views.working, s.w);
      expect({ parents: working.parents, base: working.base.kind, files: shape(working) }).toEqual({ parents: [s.h], base: "parent", files: oracle(s.repo, s.h, s.w) });
      const staged = await changesOk(service, o, o.views.staged, s.i);
      expect({ parents: staged.parents, base: staged.base.kind, files: shape(staged) }).toEqual({ parents: [s.h], base: "parent", files: oracle(s.repo, s.h, s.i) });
      const untracked = await changesOk(service, o, o.views.untracked, s.u);
      expect({ parents: untracked.parents, base: untracked.base, files: shape(untracked) }).toEqual({ parents: [], base: { kind: "empty-tree", oid: emptyTree(s.repo) }, files: oracle(s.repo, emptyTree(s.repo), s.u) });
      // Each view keeps its own retained listing, so all three files stay readable at once.
      expect(changeLines(await patchOf(service, o, working, "f.txt"))).toBe(changeLines(gitText(s.repo, ["diff", s.h, s.w, "--", "f.txt"])));
      expect(changeLines(await patchOf(service, o, staged, "f.txt"))).toBe(changeLines(gitText(s.repo, ["diff", s.h, s.i, "--", "f.txt"])));
      expect(changeLines(await patchOf(service, o, untracked, "u.txt"))).toBe("+untracked");
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a wrong part gives UNKNOWN_TARGET", SHELL, () =>
    withService({ name: "t029-part" }, async (service) => {
      const s = stashed("part");
      const o = await opened(service, s.repo);
      const unknown = { state: "rejected", code: "UNKNOWN_TARGET" };
      expect(outcome(await readChanges(service, o, o.views.staged, s.w))).toEqual(unknown);
      expect(outcome(await readChanges(service, o, o.views.untracked, s.i))).toEqual(unknown);
      expect(outcome(await readChanges(service, o, o.views.working, s.u))).toEqual(unknown);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "an OID outside the last list and an entry that left the list give UNKNOWN_TARGET", SHELL, () =>
    withService({ name: "t029-outside" }, async (service) => {
      const s = stashed("outside");
      const o = await opened(service, s.repo);
      const unknown = { state: "rejected", code: "UNKNOWN_TARGET" };
      // H is a commit of the repository.
      expect(outcome(await readChanges(service, o, o.views.working, s.h))).toEqual(unknown);
      // The entry left the list, and a new list was served.
      git(s.repo, ["stash", "drop", "-q"]);
      expect(await listStashes(service, o.repositoryId)).toEqual(o.views);
      expect(outcome(await readChanges(service, o, o.views.working, s.w))).toEqual(unknown);
    }),
    TIMEOUT_MS,
  );
});

const isDiffTree = (call: { arguments: readonly string[] }) => call.arguments.includes("diff-tree");
type Read = { operation: "readCommitChanges" | "readCommitFile"; payload: object };

// The first `diff-tree` of the batch holds its stdout until every read of the batch is accepted. So the reads overlap.
async function overlapped(service: Service, repositoryId: string, reads: readonly Read[]): Promise<ServiceResponse<Changes>[]> {
  const env = await envelope(service, repositoryId);
  const from = service.runner.calls.length;
  const release = service.runner.pauseStdout(once(isDiffTree));
  const sent: string[] = [];
  try {
    for (const read of reads) {
      sent.push(service.send(read.operation, read.payload, env));
      if (sent.length === 1) await waitFor("the held diff-tree", () => service.runner.calls.slice(from).some(isDiffTree));
    }
    for (const id of sent) await service.operationId(id);
  } finally {
    release();
  }
  return Promise.all(sent.map((id) => service.response<Changes>(id)));
}

describe("pending reads per view (T094, contract Δ3)", () => {
  const T094 = "T094";
  const CANCELED = { state: "canceled", code: "CANCELED" };

  caseTest(T094, "the three part reads of one entry overlap and all succeed, and so do the three file reads of their listings", SHELL, () =>
    withService({ name: "t094-parts" }, async (service) => {
      const s = stashed("t094-parts");
      const o = await opened(service, s.repo);
      const parts = [
        { viewId: o.views.working, oid: s.w, base: s.h, path: "f.txt" },
        { viewId: o.views.staged, oid: s.i, base: s.h, path: "f.txt" },
        { viewId: o.views.untracked, oid: s.u, base: emptyTree(s.repo), path: "u.txt" },
      ];
      const listings = await overlapped(service, o.repositoryId, parts.map((p) => ({ operation: "readCommitChanges", payload: { viewId: p.viewId, oid: p.oid, parent: 0 } })));
      expect(listings.map(outcome)).toEqual([SUCCEEDED, SUCCEEDED, SUCCEEDED]);
      expect(listings.map((r) => shape(r.result!))).toEqual(parts.map((p) => oracle(s.repo, p.base, p.oid)));
      const files = parts.map((p, k) => ({ operation: "readCommitFile" as const, payload: { changesId: listings[k]!.result!.changesId, fileId: listings[k]!.result!.files.find((f) => f.pathBytes === b64(p.path))!.fileId } }));
      expect((await overlapped(service, o.repositoryId, files)).map(outcome)).toEqual([SUCCEEDED, SUCCEEDED, SUCCEEDED]);
    }),
    TIMEOUT_MS,
  );

  caseTest(T094, "control: a newer read of the same view cancels the older one, for readCommitChanges and for readCommitFile", SHELL, () =>
    withService({ name: "t094-same" }, async (service) => {
      const s = stashed("t094-same");
      const o = await opened(service, s.repo);
      const read = { operation: "readCommitChanges" as const, payload: { viewId: o.views.working, oid: s.w, parent: 0 } };
      const listings = await overlapped(service, o.repositoryId, [read, read]);
      expect(listings.map(outcome)).toEqual([CANCELED, SUCCEEDED]);
      const c = listings[1]!.result!;
      const file = { operation: "readCommitFile" as const, payload: { changesId: c.changesId, fileId: c.files.find((f) => f.pathBytes === b64("f.txt"))!.fileId } };
      expect((await overlapped(service, o.repositoryId, [file, file])).map(outcome)).toEqual([CANCELED, SUCCEEDED]);
    }),
    TIMEOUT_MS,
  );
});

// Research.md R7: Git refuses `stash store` for a commit with fewer than 2 parents, so `update-ref` writes these entries.
const storeRaw = (repo: string, oid: string, message: string) => git(repo, ["update-ref", "--create-reflog", "-m", message, "refs/stash", oid]);
const commitTree = (repo: string, tree: string, parents: string[], message: string) =>
  gitText(repo, ["commit-tree", tree, ...parents.flatMap((p) => ["-p", p]), "-m", message]).trim();

describe("entries without parts and crafted entries (data-model §3, §4)", () => {
  const unknown = { state: "rejected", code: "UNKNOWN_TARGET" };

  caseTest(TASK, "an entry with 1 parent and an entry with 0 parents give UNKNOWN_TARGET on each view; the stash-like W still reads", SHELL, () =>
    withService({ name: "t029-no-parts" }, async (service) => {
      const s = stashed("no-parts");
      const single = commitTree(s.repo, `${s.h}^{tree}`, [s.h], "single");
      const root = commitTree(s.repo, `${s.h}^{tree}`, [], "root");
      storeRaw(s.repo, single, "On main: single");
      storeRaw(s.repo, root, "On main: root");
      const o = await opened(service, s.repo);
      for (const oid of [single, root]) for (const viewId of [o.views.working, o.views.staged, o.views.untracked]) expect(outcome(await readChanges(service, o, viewId, oid))).toEqual(unknown);
      const working = await changesOk(service, o, o.views.working, s.w);
      expect(shape(working)).toEqual(oracle(s.repo, s.h, s.w));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a duplicate W keeps the staged view; a crafted W2 with parents H2, I, and U refuses staged I and keeps untracked U", SHELL, () =>
    withService({ name: "t029-crafted" }, async (service) => {
      const s = stashed("crafted");
      // Git writes no reflog record for a `stash store` of the current `refs/stash` value, so another entry comes first.
      write(s.repo, "f.txt", "other\n");
      git(s.repo, ["stash", "push", "-q", "-m", "other"]);
      git(s.repo, ["stash", "store", "-q", "-m", "again", s.w]);
      expect(gitText(s.repo, ["log", "-g", "--format=%H", "refs/stash"]).trim().split("\n").filter((oid) => oid === s.w).length).toBe(2);
      const o = await opened(service, s.repo);
      expect(shape(await changesOk(service, o, o.views.staged, s.i))).toEqual(oracle(s.repo, s.h, s.i));

      const h2 = commitTree(s.repo, `${s.h}^{tree}`, [s.h], "H2");
      const w2 = commitTree(s.repo, `${s.w}^{tree}`, [h2, s.i, s.u], "W2");
      storeRaw(s.repo, w2, "On main: crafted");
      expect(await listStashes(service, o.repositoryId)).toEqual(o.views);
      expect(outcome(await readChanges(service, o, o.views.staged, s.i))).toEqual(unknown);
      const untracked = await changesOk(service, o, o.views.untracked, s.u);
      expect({ parents: untracked.parents, base: untracked.base, files: shape(untracked) }).toEqual({ parents: [], base: { kind: "empty-tree", oid: emptyTree(s.repo) }, files: oracle(s.repo, emptyTree(s.repo), s.u) });
      const working = await changesOk(service, o, o.views.working, w2);
      expect({ parents: working.parents, files: shape(working) }).toEqual({ parents: [h2], files: oracle(s.repo, h2, w2) });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a failed readStashes keeps the last served list", SHELL, () =>
    withService({ name: "t029-failed-read" }, async (service) => {
      const s = stashed("failed-read");
      const o = await opened(service, s.repo);
      service.runner.inject.exit = (c) => (subcommand(c.arguments) === "log" && c.arguments.includes("-g") ? 1 : undefined);
      const failed = await service.request("readStashes", {}, await envelope(service, o.repositoryId));
      expect(outcome(failed)).toEqual({ state: "failed", code: "GIT_FAILED" });
      service.runner.inject.exit = undefined;
      expect(shape(await changesOk(service, o, o.views.working, s.w))).toEqual(oracle(s.repo, s.h, s.w));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a limited readStashes keeps the last served list", SHELL, () =>
    withService({ name: "t029-limited-read" }, async (service) => {
      const s = stashed("limited-read");
      const o = await opened(service, s.repo);
      const target = await envelope(service, o.repositoryId);
      service.runner.inject.stdout = (c) => (subcommand(c.arguments) === "log" && c.arguments.includes("-g") ? new Uint8Array(STASH_LISTING_BYTES + 1).fill(0x61) : undefined);
      const limited = await service.request("readStashes", {}, target);
      service.runner.inject.stdout = undefined;
      expect(outcome(limited)).toEqual({ state: "failed", code: "OUTPUT_LIMIT" });
      expect(shape(await changesOk(service, o, o.views.working, s.w))).toEqual(oracle(s.repo, s.h, s.w));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a released workspace drops its views: a new registration gets new view IDs, and an old view ID gives UNKNOWN_TARGET", SHELL, () =>
    withService({ name: "t029-release" }, async (service) => {
      const s = stashed("release");
      const first = await opened(service, s.repo);
      await changesOk(service, first, first.views.working, s.w);
      // Contract §6 "Registration reuse and release": another registration releases the workspace.
      await service.register(stashed("release-other").repo);
      expect(outcome(await service.readWorkspace(first.repositoryId))).toEqual(unknown);
      const again = await opened(service, s.repo);
      expect(Object.values(again.views).filter((id) => Object.values(first.views).includes(id))).toEqual([]);
      expect(outcome(await readChanges(service, again, first.views.working, s.w))).toEqual(unknown);
      expect(shape(await changesOk(service, again, again.views.working, s.w))).toEqual(oracle(s.repo, s.h, s.w));
    }),
    TIMEOUT_MS,
  );
});

describe("replace refs (plan.md D3, research.md R8)", () => {
  const REAL = ["--no-replace-objects"];
  const OFF = { ignoreWhitespace: false, detectMoves: false, detectCopies: false, ignoreList: true };

  caseTest(TASK, "under replace refs on W, I, and a blob of W, the views, readCommitFile, and Blame read the real objects", SHELL, () =>
    withService({ name: "t029-replace" }, async (service) => {
      const s = stashed("replace");
      const blob = gitText(s.repo, ["rev-parse", `${s.w}:f.txt`]).trim();
      const fake = gitText(s.repo, ["hash-object", "-w", "--stdin"], { input: Buffer.from("replaced\n") }).trim();
      git(s.repo, ["replace", s.w, commitTree(s.repo, `${s.h}^{tree}`, [s.h], "X")]);
      git(s.repo, ["replace", s.i, commitTree(s.repo, `${s.u}^{tree}`, [s.h], "Y")]);
      git(s.repo, ["replace", blob, fake]);
      // The replace refs change what Git shows without the global option.
      expect(oracle(s.repo, s.h, s.w)).not.toEqual(oracle(s.repo, s.h, s.w, REAL));
      expect(oracle(s.repo, s.h, s.i)).not.toEqual(oracle(s.repo, s.h, s.i, REAL));
      const o = await opened(service, s.repo);
      const working = await changesOk(service, o, o.views.working, s.w);
      expect(shape(working)).toEqual(oracle(s.repo, s.h, s.w, REAL));
      expect(shape(await changesOk(service, o, o.views.staged, s.i))).toEqual(oracle(s.repo, s.h, s.i, REAL));
      expect(changeLines(await patchOf(service, o, working, "f.txt"))).toBe(changeLines(gitText(s.repo, [...REAL, "diff", s.h, s.w, "--", "f.txt"])));
      const file = working.files.find((f) => f.pathBytes === b64("f.txt"))!;
      const blame = await service.request<{ content: string }>("readBlame", { source: { changesId: working.changesId, fileId: file.fileId }, options: OFF }, await envelope(service, o.repositoryId));
      expect(outcome(blame)).toEqual(SUCCEEDED);
      expect(Buffer.from(blame.result!.content, "base64").toString("utf8")).toBe("working\n");
    }),
    TIMEOUT_MS,
  );
});

describe("readSubmoduleChange through a stash listing (contract Δ3)", () => {
  caseTest(TASK, "a gitlink change of W reads through its changesId record", SHELL, () =>
    withService({ name: "t029-submodule" }, async (service) => {
      const root = fixtureDir(`t029-submodule-${++builds}`);
      const lib = join(root, "lib");
      mkdirSync(lib);
      git(lib, ["init", "-q", "-b", "main"]);
      const c = ["one", "two"].map((m) => {
        write(lib, "l.txt", `${m}\n`);
        commitAll(lib, m);
        return head(lib);
      });
      git(lib, ["checkout", "-q", "--detach", c[0]!]);
      const sup = join(root, "super");
      mkdirSync(sup);
      git(sup, ["init", "-q", "-b", "main"]);
      write(sup, "s.txt", "s\n");
      commitAll(sup, "base");
      git(sup, [...FILE_ALLOW, "submodule", "add", "-q", "--", lib, "lib"]);
      git(sup, ["commit", "-q", "--no-verify", "-m", "add lib"]);
      git(join(sup, "lib"), ["checkout", "-q", "--detach", c[1]!]);
      // Git saves no gitlink-only change (spec FR-037), so the entry also holds a file change. W leaves out an unstaged gitlink change (spec edge cases), so the fixture stages it.
      write(sup, "s.txt", "s changed\n");
      git(sup, ["add", "lib"]);
      git(sup, ["stash", "push", "-q", "-m", "entry"]);
      const w = gitText(sup, ["rev-parse", "refs/stash"]).trim();
      const o = await opened(service, sup);
      const changes = await changesOk(service, o, o.views.working, w);
      const record = changes.files.find((f) => f.kind === "submodule");
      expect(record?.pathBytes).toBe(b64("lib"));
      const response = await service.request<{ old: string; new: string }>("readSubmoduleChange", { source: { kind: "commit", viewId: o.views.working, oid: w, parent: 0, record: record!.fileId } }, await envelope(service, o.repositoryId));
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect({ old: response.result!.old, new: response.result!.new }).toEqual({ old: c[0]!, new: c[1]! });
    }),
    TIMEOUT_MS,
  );
});
