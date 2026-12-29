// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T024: `applyFiles` and the status cut (spec FR-030, FR-034 to FR-040, SC-006, contract Δ4, Δ5, data-model §6, plan.md D8 and O-17, quickstart.md Q15 and Q19).
// Git's own `add` and `reset` in a disposable copy are the oracle (contract §4 "Tests compare each result with `git add` in a disposable copy").

import { describe, expect, spyOn } from "bun:test";
import { linkSync, lstatSync, mkdirSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import * as fsp from "node:fs/promises";
import { join, relative } from "node:path";
import { MULTI_FILE_ACTION_FILES, STATUS_LISTING_RECORDS } from "../../src/contracts/limits";
import { localFacts } from "../../src/git-service/comparison";
import { fileIdSeam } from "../../src/git-service/index-lock";
import { printOrigin } from "../origin";
import { HOST_SCRIPT, type RecordedCall } from "./bun-runner";
import { cachedF16Status } from "../windows/fixture-cache";
import { fixtureDir, useFixtureRoot, WINDOWS_NAME, WINDOWS_PATH_NAMES, windowsAbsoluteName } from "./fixture-root";
import { buildF04Stage, put, writeIndex } from "./fixtures";
import { indexEntries, rawIndexDigest, workingFileDigests } from "./git-oracle";
import { candidateFiles, copyRepo, git, gitPath, gitPathOf, gitText, outcome, readOk, repoOf, review, subcommand, SUCCEEDED, until, valuesOf, withService as hunkService } from "./hunk-harness";
import { CANCELED_BEFORE_MARKER, caseTest, heldFacts, keepConfigs, once, siblingDeadline, type Capability, type ChangeEntry, type HunkCheckpoint, type Service, type ServiceResponse, type WorkspaceResult } from "./service-harness";
import type { HeldFile } from "./win32";
import { buildWorkbench } from "./workbench-fixtures";

// 001 T424: the host module loads only through `HOST_SCRIPT`, so this shared file stays portable.
const { holdFile, readIdentity } = require(HOST_SCRIPT) as typeof import("./win32");

// SC-009 (T096): each case keeps the bytes of every configuration file of the repositories that it registers.
const withService = (options: Parameters<typeof hunkService>[0], body: (service: Service) => Promise<void>) => hunkService(options, (service) => keepConfigs(service, body));

const TASK = "T024";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 180_000;
// The 100,000-file cases build the files and read them several times.
const LARGE_TIMEOUT_MS = 900_000;

useFixtureRoot();
printOrigin("../../src/git-service/multi-publish.ts", import.meta.dir);
printOrigin("../../src/git-service/comparison.ts", import.meta.dir);
printOrigin("../../src/git-service/status.ts", import.meta.dir);

let builds = 0;
const tree = () => buildWorkbench(gitPath(), "staging-tree", `t024-tree-${++builds}`).repo;

type Kind = "selected" | "folder" | "all-untracked" | "all-changes" | "all-staged";
type Direction = "stage" | "unstage";

// Every entry of the snapshot, from the first page and each `readEntries` page.
async function allEntries(service: Service, repositoryId: string, read: WorkspaceResult): Promise<ChangeEntry[]> {
  const entries = [...read.entries];
  for (let cursor = read.cursor; cursor !== null; ) {
    const page = await service.readEntries(repositoryId, read.generation, read.snapshotId, cursor);
    expect(["succeeded", "limited"]).toContain(page.state);
    entries.push(...page.result!.entries);
    cursor = page.result!.cursor;
  }
  return entries;
}

// Contract Δ3 `applyFiles`: `{snapshotId, entryIds, direction, kind, folder?}` without `repositoryGeneration`.
// A set of thousands of files takes longer than the default response wait of the harness.
function applyFiles(service: Service, repositoryId: string, read: WorkspaceResult, ids: readonly string[], direction: Direction, kind: Kind, folder?: string) {
  const requestId = service.send("applyFiles", { snapshotId: read.snapshotId, entryIds: ids, direction, kind, ...(folder === undefined ? {} : { folder: Buffer.from(folder).toString("base64") }) }, { repositoryId });
  return service.response(requestId, TIMEOUT_MS);
}

const callsOf = (service: Service, operationId: string) => service.runner.calls.filter((c) => c.operationId === operationId);
const pick = (entries: readonly ChangeEntry[], category: ChangeEntry["category"], ...paths: string[]) =>
  paths.map((path) => {
    const e = entries.find((x) => x.path === path && x.category === category);
    expect({ path, category, listed: e !== undefined }).toEqual({ path, category, listed: true });
    return e!;
  });

// One accepted action. The full logical index equals Git's own command in a copy, every working byte stays, and one `update-index` ran with every path.
async function accepted(service: Service, repo: string, direction: Direction, kind: Kind, choose: (entries: ChangeEntry[]) => ChangeEntry[], oracle: string[], folder?: string): Promise<string> {
  const { repositoryId } = await service.register(repo);
  const read = await readOk(service, repositoryId);
  const chosen = choose(await allEntries(service, repositoryId, read));
  const copy = copyRepo(repo, `t024-oracle-${++builds}`);
  git(copy, oracle);
  const files = workingFileDigests(repo);
  const response = await applyFiles(service, repositoryId, read, chosen.map((e) => e.entryId), direction, kind, folder);
  expect({ kind, ...outcome(response) }).toEqual({ kind, ...SUCCEEDED });
  expect({ kind, entries: indexEntries(gitPath(), repo) }).toEqual({ kind, entries: indexEntries(gitPath(), copy) });
  expect({ kind, files: workingFileDigests(repo) }).toEqual({ kind, files });
  expect(candidateFiles(repo)).toEqual([]);
  const updates = callsOf(service, response.operationId!).filter((c) => subcommand(c.arguments) === "update-index");
  expect(updates.map((c) => c.arguments)).toEqual([direction === "stage" ? ["--no-lazy-fetch", "update-index", "--add", "--remove", "-z", "--stdin"] : ["--no-lazy-fetch", "update-index", "-z", "--index-info"]]);
  if (direction === "stage") expect(Buffer.from(updates[0]!.input!).toString("utf8")).toBe(chosen.map((e) => `${e.path}\0`).join(""));
  return response.operationId!;
}

const isProofA = (args: readonly string[], path: string) => subcommand(args) === "cat-file" && args.includes("--filters") && args.includes(`--path=${path}`);
const isProofB = (args: readonly string[], path: string) => subcommand(args) === "hash-object" && args.includes("--stdin") && args.includes(`--path=${path}`);
// Plan.md O-17: each file takes proof A, and proof B only after a failed proof A.
function proofs(service: Service, operationId: string, path: string): string {
  const calls = callsOf(service, operationId);
  const kinds = calls.flatMap((c) => (isProofA(c.arguments, path) ? ["A"] : isProofB(c.arguments, path) ? ["B"] : []));
  return kinds.join("");
}

describe("file sets stage and unstage as Git's own commands (spec FR-034 to FR-036, FR-038, SC-006)", () => {
  caseTest(TASK, `Stage selected, Stage folder, Stage all untracked, and Stage all changes equal git add of the same paths; each staged file takes proof A`, SHELL, () =>
    withService({ name: "t024-stage" }, async (service) => {
      const selected = await accepted(service, tree(), "stage", "selected", (all) => [...pick(all, "unstaged", "src/a.txt", "docs/d.txt"), ...pick(all, "untracked", "top-new.txt")], ["add", "--", "src/a.txt", "docs/d.txt", "top-new.txt"]);
      for (const path of ["src/a.txt", "docs/d.txt", "top-new.txt"]) expect({ path, proofs: proofs(service, selected, path) }).toEqual({ path, proofs: "A" });
      const under = ["src/a.txt", "src/lib/deep/c.txt", "src/lib/new.txt", "src/new-dir/n1.txt", "src/new-dir/n2.txt"];
      await accepted(service, tree(), "stage", "folder", (all) => all.filter((e) => e.category !== "staged" && under.includes(e.path)), ["add", "--", ...under], "src");
      const untracked = ["src/lib/new.txt", "src/new-dir/n1.txt", "src/new-dir/n2.txt", "top-new.txt"];
      await accepted(service, tree(), "stage", "all-untracked", (all) => all.filter((e) => e.category === "untracked"), ["add", "--", ...untracked]);
      await accepted(service, tree(), "stage", "all-changes", (all) => all.filter((e) => e.category !== "staged"), ["add", "-A"]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, `Unstage all and Unstage folder equal git reset of the same paths`, SHELL, () =>
    withService({ name: "t024-unstage" }, async (service) => {
      const all = tree();
      git(all, ["add", "-A"]);
      await accepted(service, all, "unstage", "all-staged", (entries) => entries.filter((e) => e.category === "staged"), ["reset", "-q"]);
      const folder = tree();
      git(folder, ["add", "-A"]);
      const under = ["src/a.txt", "src/lib/deep/c.txt", "src/lib/new.txt", "src/new-dir/n1.txt", "src/new-dir/n2.txt"];
      await accepted(service, folder, "unstage", "folder", (entries) => entries.filter((e) => e.category === "staged" && under.includes(e.path)), ["reset", "-q", "--", ...under], "src");
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, `a set whose step 7 status read needs several processes under the command-line bound stages as git add`, SHELL, () =>
    withService({ name: "t024-batches" }, async (service) => {
      const repo = tree();
      // 300 names of 101 units and then 300 names of 11 units hold more than the 32,767 units of one command line (contract §6). The first batch ends at a short name,
      // less than 11 units below the bound, so a measure with a shorter program path than the shell's gives a refused process. The oracle adds the folder, which holds only these names.
      // Each file takes one proof process (plan.md O-17), about 23 ms per file on a loaded PC. So long names fill the most units, and the file count stays low.
      const names = Array.from({ length: 600 }, (_, i) => `s/${String(i).padStart(i < 300 ? 94 : 4, "0")}.txt`);
      for (const name of names) put(repo, name, `${name}\n`);
      const operationId = await accepted(service, repo, "stage", "selected", (all) => all.filter((e) => e.category === "untracked" && e.path.startsWith("s/")), ["add", "--", "s"]);
      const statuses = callsOf(service, operationId).filter((c) => subcommand(c.arguments) === "status");
      expect(statuses.length).toBeGreaterThan(1);
      expect(statuses[0]!.arguments.at(-1)).toMatch(/^s\/\d{4}\.txt$/);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, `Cancel during the parallel proofs ends every proof process, publishes nothing, and leaves no candidate (plan.md O-17)`, SHELL, () =>
    withService({ name: "t024-cancel" }, async (service) => {
      const repo = tree();
      const names = Array.from({ length: 200 }, (_, i) => `c/${String(i).padStart(3, "0")}.txt`);
      for (const name of names) put(repo, name, `${name}\n`);
      const { repositoryId } = await service.register(repo);
      const read = await readOk(service, repositoryId);
      const ids = (await allEntries(service, repositoryId, read)).filter((e) => e.category === "untracked" && e.path.startsWith("c/")).map((e) => e.entryId);
      const before = rawIndexDigest(gitPath(), repo);
      // The first `stage-files` event comes after one proof. The cancel request goes after the current frame write.
      let canceled: Promise<unknown> | null = null;
      const push = service.progress.push.bind(service.progress);
      service.progress.push = (...events: unknown[]) => {
        const length = push(...events);
        for (const e of events as { phase?: string; operationId?: string }[]) if (e.phase === "stage-files" && canceled === null) canceled = Bun.sleep(0).then(() => service.cancel(e.operationId!));
        return length;
      };
      const response = await applyFiles(service, repositoryId, read, ids, "stage", "selected");
      await canceled;
      expect(outcome(response)).toEqual({ state: "canceled", code: "CANCELED" });
      expect(rawIndexDigest(gitPath(), repo)).toBe(before);
      expect(candidateFiles(repo)).toEqual([]);
      expect(callsOf(service, response.operationId!).filter((c) => subcommand(c.arguments) === "cat-file" && c.arguments.includes("--filters")).length).toBeLessThan(names.length);
      expect(service.runner.liveRecorded()).toBe(0);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, `a file whose proof A fails takes proof B, and the set still equals git add (research.md R3 probe 7, plan.md O-17)`, SHELL, () =>
    withService({ name: "t024-proof-b" }, async (service) => {
      const repo = repoOf(buildF04Stage(gitPath(), "t024-proof-b", "mixed-over-lf"));
      // A NUL byte makes the file binary, so `core.autocrlf=true` converts nothing and proof A holds (gitattributes(5) `text`).
      put(repo, "extra.dat", Uint8Array.of(0x65, 0x00, 0x0a));
      const operationId = await accepted(service, repo, "stage", "selected", (all) => [...pick(all, "unstaged", "f.txt"), ...pick(all, "untracked", "extra.dat")], ["add", "--", "f.txt", "extra.dat"]);
      expect({ f: proofs(service, operationId, "f.txt"), extra: proofs(service, operationId, "extra.dat") }).toEqual({ f: "AB", extra: "A" });
    }),
    TIMEOUT_MS,
  );
});

// 001 T424, contract §6 "Index publication": another reader holds the index with all three share modes from the step 11 recheck to the end.
describe("Stage selected files while another reader holds the index (T424)", () => {
  caseTest("T424", "a holder with FileShare 7 gives succeeded as git add, and the index is the lock that indexPublish named", [...SHELL, "windows-path-rules"], async () => {
    const repo = tree();
    const index = gitPathOf(repo, "index");
    let held: HeldFile | undefined;
    const hunkCheckpoint = ({ step }: HunkCheckpoint) => {
      if (step === 11) held = holdFile(index, 7);
    };
    try {
      await withService({ name: "t424-files-held", hunkCheckpoint }, async (service) => {
        await accepted(service, repo, "stage", "selected", (all) => [...pick(all, "unstaged", "src/a.txt", "docs/d.txt"), ...pick(all, "untracked", "top-new.txt")], ["add", "--", "src/a.txt", "docs/d.txt", "top-new.txt"]);
        // Bun's rename is MoveFileExW. It fails while any handle holds the target open (MS-FSCC 2.4.42).
        expect(held?.probe).toBe("EPERM");
        const sent = service.runner.indexPublishes;
        expect({ sent: sent.length, reply: sent[0]?.reply, identity: readIdentity(index) }).toEqual({ sent: 1, reply: { result: "published" }, identity: sent[0]?.request.lock as ReturnType<typeof readIdentity> });
      });
    } finally {
      held?.close();
    }
  }, TIMEOUT_MS);
});

describe("refusals stage nothing (spec FR-038 to FR-040)", () => {
  // The index stays byte for byte, every working byte stays, and no owned candidate stays.
  async function refused(service: Service, repo: string, send: (repositoryId: string, read: WorkspaceResult, entries: ChangeEntry[]) => Promise<{ state: string; code?: string; result?: unknown; operationId?: string }>, expected: object) {
    const { repositoryId } = await service.register(repo);
    const read = await readOk(service, repositoryId);
    const entries = await allEntries(service, repositoryId, read);
    const before = { index: rawIndexDigest(gitPath(), repo), files: workingFileDigests(repo) };
    const response = await send(repositoryId, read, entries);
    expect({ ...outcome(response), ...(response.result as object | undefined) }).toMatchObject(expected);
    expect({ index: rawIndexDigest(gitPath(), repo), files: workingFileDigests(repo) }).toEqual(before);
    expect(candidateFiles(repo)).toEqual([]);
    return response;
  }

  caseTest(TASK, `one refused file refuses the whole set and names the entry and its reason; no update-index runs`, SHELL, () =>
    withService({ name: "t024-one-refused" }, async (service) => {
      const repo = tree();
      // git-add(1) `-N`: an intent-to-add entry, which the 001 decision refuses with reason `index-flag`.
      git(repo, ["add", "-N", "--", "top-new.txt"]);
      let ita = "";
      const response = await refused(
        service,
        repo,
        (repositoryId, read, entries) => {
          const chosen = [...pick(entries, "unstaged", "src/a.txt", "top-new.txt")];
          ita = chosen[1]!.entryId;
          return applyFiles(service, repositoryId, read, chosen.map((e) => e.entryId), "stage", "selected");
        },
        { state: "rejected", code: "UNSUPPORTED_COMPARISON", reason: "index-flag" },
      );
      expect((response.result as { entryId?: string }).entryId).toBe(ita);
      expect(callsOf(service, response.operationId!).filter((c) => subcommand(c.arguments) === "update-index")).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  // 004 contract Δ4 "Windows path names". Repository content picks index names, so the case writes the index directly.
  caseTest("T181", `Windows path names: an index name with \\, a drive prefix, an absolute name, .., or bytes that are not UTF-8 refuses the set with path before any Git process`, [...SHELL, "windows-path-rules"], () =>
    withService({ name: "t181-multi-names" }, async (service) => {
      const repo = join(fixtureDir("t181-multi-names"), "repo");
      mkdirSync(repo, { recursive: true });
      git(repo, ["init", "-q", "-b", "main"]);
      const oid = gitText(repo, ["hash-object", "-w", "--stdin"], { input: Buffer.from("one\n") }).trim();
      put(repo, "ok", "two\n");
      // The last name is no valid UTF-8. `check-attr --stdin` takes its raw bytes.
      const names: Uint8Array[] = [...WINDOWS_PATH_NAMES, WINDOWS_NAME.dotDot, "..", windowsAbsoluteName(repo)].map((n) => Buffer.from(n));
      names.push(Buffer.concat([Buffer.from(String.raw`C:\nonexist_zz9\zz`), Uint8Array.of(0xff)]));
      writeIndex(join(repo, ".git", "index"), [...names, "ok"].map((name) => ({ name, oid })));
      const { repositoryId } = await service.register(repo);
      const read = await readOk(service, repositoryId);
      const entries = await allEntries(service, repositoryId, read);
      const [ok] = pick(entries, "unstaged", "ok");
      const entryOf = (name: Uint8Array) => entries.find((e) => e.category === "unstaged" && e.pathBytes === Buffer.from(name).toString("base64"));
      const results: object[] = [];
      for (const name of names) {
        const key = Buffer.from(name).toString("latin1");
        const entry = entryOf(name);
        expect({ key, listed: entry !== undefined }).toEqual({ key, listed: true });
        // The ordinary entry comes first, so the check covers every entry of the set.
        const response = await applyFiles(service, repositoryId, read, [ok!.entryId, entry!.entryId], "stage", "selected");
        results.push({ key, ...outcome(response), result: response.result, calls: callsOf(service, response.operationId!).length });
      }
      expect(results).toEqual(names.map((name) => ({ key: Buffer.from(name).toString("latin1"), state: "rejected", code: "UNSUPPORTED_COMPARISON", result: { reason: "path", entryId: entryOf(name)!.entryId }, calls: 0 })));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, `a file without a blob proof refuses the whole set with reason blob-proof after the candidate, and nothing is published`, SHELL, () =>
    withService({ name: "t024-blob-proof" }, async (service) => {
      const repo = repoOf(buildF04Stage(gitPath(), "t024-blob-proof", "index-attribute"));
      put(repo, "extra.dat", Uint8Array.of(0x65, 0x00, 0x0a));
      let f = "";
      const response = await refused(
        service,
        repo,
        (repositoryId, read, entries) => {
          const chosen = [...pick(entries, "unstaged", "f.txt"), ...pick(entries, "untracked", "extra.dat")];
          f = chosen[0]!.entryId;
          return applyFiles(service, repositoryId, read, chosen.map((e) => e.entryId), "stage", "selected");
        },
        { state: "failed", code: "UNSUPPORTED_COMPARISON", reason: "blob-proof" },
      );
      expect((response.result as { entryId?: string }).entryId).toBe(f);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, `a change of the set after step 5 gives STALE_SELECTION, nothing is published, and the changed bytes stay`, SHELL, async () => {
    const repo = tree();
    let fire = false;
    const hunkCheckpoint = (c: HunkCheckpoint) => {
      if (fire && c.step === 5) {
        fire = false;
        writeFileSync(join(repo, "top-new.txt"), "changed during staging\n");
      }
    };
    await withService({ name: "t024-stale", hunkCheckpoint }, async (service) => {
      const { repositoryId } = await service.register(repo);
      const read = await readOk(service, repositoryId);
      const entries = await allEntries(service, repositoryId, read);
      const before = rawIndexDigest(gitPath(), repo);
      fire = true;
      const response = await applyFiles(service, repositoryId, read, [...pick(entries, "unstaged", "src/a.txt"), ...pick(entries, "untracked", "top-new.txt")].map((e) => e.entryId), "stage", "selected");
      expect(outcome(response)).toEqual({ state: "failed", code: "STALE_SELECTION" });
      expect(rawIndexDigest(gitPath(), repo)).toBe(before);
      expect(gitText(repo, ["show", ":src/a.txt"])).toBe(gitText(repo, ["show", "HEAD:src/a.txt"]));
      expect(Bun.file(join(repo, "top-new.txt")).size).toBe("changed during staging\n".length);
      expect(candidateFiles(repo)).toEqual([]);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, `above 512 MiB of working bytes the set refuses with reason limit before any process; above ${MULTI_FILE_ACTION_FILES} entry IDs the request refuses by its schema`, SHELL, () =>
    withService({ name: "t024-bytes" }, async (service) => {
      const repo = tree();
      for (const name of ["big-1.bin", "big-2.bin"]) {
        writeFileSync(join(repo, name), "");
        truncateSync(join(repo, name), 300 * 1024 * 1024);
      }
      const response = await refused(
        service,
        repo,
        (repositoryId, read, entries) => applyFiles(service, repositoryId, read, pick(entries, "untracked", "big-1.bin", "big-2.bin").map((e) => e.entryId), "stage", "selected"),
        { state: "rejected", code: "WORKBENCH_UNAVAILABLE", reason: "limit" },
      );
      expect(callsOf(service, response.operationId!).filter((c) => subcommand(c.arguments) === "update-index")).toEqual([]);
      const { repositoryId } = await service.register(repo);
      const read = await readOk(service, repositoryId);
      const many = Array.from({ length: MULTI_FILE_ACTION_FILES + 1 }, () => crypto.randomUUID());
      expect(outcome(await applyFiles(service, repositoryId, read, many, "stage", "selected")).code).toBe("INVALID_REQUEST");
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, `an entry set that differs from the derived set of the kind gives INVALID_REQUEST, and a snapshot that a newer read replaced is refused`, SHELL, () =>
    withService({ name: "t024-derived" }, async (service) => {
      const repo = tree();
      await refused(
        service,
        repo,
        (repositoryId, read, entries) => applyFiles(service, repositoryId, read, pick(entries, "untracked", "top-new.txt").map((e) => e.entryId), "stage", "all-untracked"),
        { state: "rejected", code: "INVALID_REQUEST" },
      );
      const { repositoryId } = await service.register(repo);
      const old = await readOk(service, repositoryId);
      const ids = pick(await allEntries(service, repositoryId, old), "untracked", "top-new.txt").map((e) => e.entryId);
      put(repo, "later.txt", "later\n");
      await readOk(service, repositoryId);
      const before = rawIndexDigest(gitPath(), repo);
      const response = await applyFiles(service, repositoryId, old, ids, "stage", "selected");
      expect(response.state).toBe("rejected");
      expect(["UNKNOWN_TARGET", "REPOSITORY_CHANGED"]).toContain(response.code!);
      expect(rawIndexDigest(gitPath(), repo)).toBe(before);
    }),
    TIMEOUT_MS,
  );
});

describe("the status cut (contract Δ4 \"Status cut\", research.md R18 and R21 F28)", () => {
  // 100 folders of 1,000 files under `u/`, after the tracked changes of the tree fixture and one staged change.
  function build100k(): string {
    const repo = tree();
    git(repo, ["add", "--", "docs/d.txt"]);
    for (let d = 0; d < 100; d++) {
      const dir = join(repo, "u", String(d).padStart(3, "0"));
      mkdirSync(dir, { recursive: true });
      for (let i = 0; i < 1000; i++) writeFileSync(join(dir, `f${String(i).padStart(4, "0")}.txt`), "x\n");
    }
    return repo;
  }

  // git-status(1) porcelain v2 without untracked files: the tracked entries by category, as `readWorkspace` splits XY.
  function trackedOracle(repo: string): string[] {
    const records = gitText(repo, ["--no-optional-locks", "status", "--porcelain=v2", "-z", "--untracked-files=no"]).split("\0").filter((r) => r.startsWith("1 "));
    return records.flatMap((r) => {
      const fields = r.split(" ");
      const path = fields.slice(8).join(" ");
      return [...(fields[1]![0] !== "." ? [`staged ${path}`] : []), ...(fields[1]![1] !== "." ? [`unstaged ${path}`] : [])];
    }).sort();
  }

  caseTest(TASK, `a read cut inside the untracked records gives cut untracked with complete tracked and staged lists and an unblocked Commit; a derived stage set refuses with limit, and a selected tracked file stages`, SHELL, () =>
    withService({ name: "t024-cut" }, async (service) => {
      const repo = build100k();
      const { repositoryId } = await service.register(repo);
      const read = await service.readWorkspace(repositoryId);
      expect(outcome(read)).toEqual({ state: "limited", code: "OUTPUT_LIMIT" });
      const result = read.result as WorkspaceResult & { cut?: string | null };
      expect({ completeness: result.completeness, cut: result.cut }).toEqual({ completeness: { state: "limited", code: "OUTPUT_LIMIT", reason: "STATUS_LISTING_RECORDS" }, cut: "untracked" });
      const entries = await allEntries(service, repositoryId, result);
      expect(entries.filter((e) => e.category !== "untracked").map((e) => `${e.category} ${e.path}`).sort()).toEqual(trackedOracle(repo));
      // Three tracked records come first, then the untracked records up to the record bound.
      expect(entries.length).toBe(STATUS_LISTING_RECORDS);
      const r = await review(service, repositoryId, result);
      expect({ ...outcome(r.response), token: typeof r.token }).toEqual({ ...SUCCEEDED, token: "string" });
      expect(valuesOf(r.response.result, "pathBytes")).toEqual([Buffer.from("docs/d.txt").toString("base64")]);
      const before = rawIndexDigest(gitPath(), repo);
      const untracked = entries.filter((e) => e.category === "untracked").slice(0, MULTI_FILE_ACTION_FILES);
      for (const [kind, folder] of [["all-untracked", undefined], ["all-changes", undefined], ["folder", "u"]] as const) {
        const response = await applyFiles(service, repositoryId, result, untracked.map((e) => e.entryId), "stage", kind, folder);
        expect({ kind, ...outcome(response), reason: (response.result as { reason?: string })?.reason }).toEqual({ kind, state: "rejected", code: "WORKBENCH_UNAVAILABLE", reason: "limit" });
      }
      expect(rawIndexDigest(gitPath(), repo)).toBe(before);
      // A copy of 100,000 files costs minutes, so the oracle is the blob that git add stores for this file without attributes.
      const others = indexEntries(gitPath(), repo).filter((e) => e.path !== "src/a.txt");
      const blob = gitText(repo, ["hash-object", "--", "src/a.txt"]).trim();
      const response = await applyFiles(service, repositoryId, result, pick(entries, "unstaged", "src/a.txt").map((e) => e.entryId), "stage", "selected");
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect({ others: indexEntries(gitPath(), repo).filter((e) => e.path !== "src/a.txt"), blob: indexEntries(gitPath(), repo).find((e) => e.path === "src/a.txt")?.oid }).toEqual({ others, blob });
      // A complete read of exactly 100,000 untracked records: Stage all untracked derives more than 10,000 entries.
      git(repo, ["reset", "-q", "--hard"]);
      for (const path of ["top-new.txt", "src/lib/new.txt", "src/new-dir"]) rmSync(join(repo, path), { recursive: true });
      const complete = await readOk(service, repositoryId);
      expect({ entryCount: complete.entryCount, cut: (complete as { cut?: unknown }).cut }).toEqual({ entryCount: STATUS_LISTING_RECORDS, cut: null });
      const all = await applyFiles(service, repositoryId, complete, (await allEntries(service, repositoryId, complete)).slice(0, MULTI_FILE_ACTION_FILES).map((e) => e.entryId), "stage", "all-untracked");
      expect({ ...outcome(all), reason: (all.result as { reason?: string })?.reason }).toEqual({ state: "rejected", code: "WORKBENCH_UNAVAILABLE", reason: "limit" });
      expect(callsOf(service, all.operationId!)).toEqual([]);
    }),
    LARGE_TIMEOUT_MS,
  );

  caseTest(TASK, `a read cut inside the tracked records gives cut other, and the Commit review stays limited by the 001 rule`, SHELL, () =>
    withService({ name: "t024-cut-other" }, async (service) => {
      const built = cachedF16Status(gitPath(), "t024-cut-other", "over-limit").built;
      const { repositoryId } = await service.register(repoOf(built));
      const read = await service.readWorkspace(repositoryId);
      const result = read.result as WorkspaceResult & { cut?: string | null };
      expect({ ...outcome(read), cut: result.cut }).toEqual({ state: "limited", code: "OUTPUT_LIMIT", cut: "other" });
      const r = await review(service, repositoryId, result);
      expect(outcome(r.response)).toEqual({ state: "limited", code: "OUTPUT_LIMIT" });
    }),
    LARGE_TIMEOUT_MS,
  );

  caseTest(TASK, `a complete read gives cut null`, SHELL, () =>
    withService({ name: "t024-cut-null" }, async (service) => {
      const { repositoryId } = await service.register(tree());
      expect((await readOk(service, repositoryId) as { cut?: unknown }).cut).toBeNull();
    }),
    TIMEOUT_MS,
  );
});

// T399, 001 contract §5 "Deadline outcomes": a proof at its deadline closes the operation Job, so the proof beside it ends with `exitCode` null and no `deadline`.
// The proofs run before publication, so the set ends failed with DEADLINE and stages nothing (001 contract §5, §9).
describe("parallel proof deadline (T399)", () => {
  caseTest("T399", `proof A of one file expires while the Job close ends proof B of another file first; the set gives DEADLINE, not the blob-proof refusal of the closed proof`, SHELL, () =>
    withService({ name: "t399-proofs" }, async (service) => {
      const repo = repoOf(buildF04Stage(gitPath(), "t399-proofs", "mixed-over-lf"));
      // As in the proof B case above: `f.txt` takes proof B, and `extra.dat` holds proof A.
      put(repo, "extra.dat", Uint8Array.of(0x65, 0x00, 0x0a));
      const { repositoryId } = await service.register(repo);
      const read = await readOk(service, repositoryId);
      const ids = [...pick(read.entries, "unstaged", "f.txt"), ...pick(read.entries, "untracked", "extra.dat")].map((e) => e.entryId);
      const before = rawIndexDigest(gitPath(), repo);
      const target = (call: { arguments: readonly string[] }) => isProofA(call.arguments, "extra.dat");
      const sibling = (call: { arguments: readonly string[] }) => isProofB(call.arguments, "f.txt");
      const from = service.runner.calls.length;
      const release = siblingDeadline(service, target, sibling);
      const response = await applyFiles(service, repositoryId, read, ids, "stage", "selected").finally(release);
      const calls = service.runner.calls.slice(from);
      const endOf = (call: RecordedCall | undefined) => call?.exit?.deadline ?? (call?.exit?.exitCode === null ? "closed" : String(call?.exit?.exitCode));
      const exits = [calls.find(target), calls.find(sibling)].map(endOf);
      console.log(`OBSERVATION T399: proofs exits=${exits.join(",")} state=${response.state} code=${response.code}`);
      expect({ exits, ...outcome(response), index: rawIndexDigest(gitPath(), repo), candidates: candidateFiles(repo) }).toEqual({ exits: ["deadline", "closed"], state: "failed", code: "DEADLINE", index: before, candidates: [] });
    }),
    120_000,
  );
});

// T417, data-model §7: `applyFiles` runs its decision reads in `accepted`. A cancel there stops the reads, and the set does not start (decision 2026-11-14).
describe("cancel during the decision reads (T417)", () => {
  caseTest("T417", `T417: a cancel during the held first decision read gives cancel-requested and ends applyFiles rejected CANCELED with no started frame and the same index and working bytes; the same set then stages once`, SHELL, () =>
    withService({ name: "t417-files" }, async (service) => {
      const repo = tree();
      const { repositoryId } = await service.register(repo);
      const read = await readOk(service, repositoryId);
      const ids = pick(await allEntries(service, repositoryId, read), "unstaged", "src/a.txt", "docs/d.txt").map((e) => e.entryId);
      const before = { index: rawIndexDigest(gitPath(), repo), files: workingFileDigests(repo) };
      const requestId = crypto.randomUUID();
      const accepted = () => (service.progress as { requestId?: string; operationId?: string }[]).find((p) => p.requestId === requestId)?.operationId;
      let held = false;
      const release = service.runner.holdStart(
        once((call) => {
          held ||= call.operationId === accepted();
          return held;
        }),
      );
      let operationId = "";
      let cancel: ServiceResponse;
      try {
        service.send("applyFiles", { snapshotId: read.snapshotId, entryIds: ids, direction: "stage", kind: "selected" }, { repositoryId, requestId });
        await until(() => held, "the held decision read");
        operationId = accepted()!;
        cancel = await service.cancel(operationId);
      } finally {
        release();
      }
      const response = await service.response(requestId, TIMEOUT_MS);
      expect({ ...outcome(response), ...heldFacts(service, operationId, cancel), started: service.runner.frames.some((f) => f.type === "started" && f.operationId === operationId), index: rawIndexDigest(gitPath(), repo), files: workingFileDigests(repo) }).toEqual({
        state: "rejected",
        code: "CANCELED",
        ...CANCELED_BEFORE_MARKER,
        started: false,
        ...before,
      });
      const again = await applyFiles(service, repositoryId, read, ids, "stage", "selected");
      expect({ ...outcome(again), updates: callsOf(service, again.operationId!).filter((c) => subcommand(c.arguments) === "update-index").length }).toEqual({ ...SUCCEEDED, updates: 1 });
    }),
    TIMEOUT_MS,
  );
});

// 001 data-model §5 path rule for a file set. The set shares one read of each path and each folder.
describe("working facts of a file set (001 data-model §5)", () => {
  const named = (n: number) => Array.from({ length: n }, (_, i) => `d/f${String(i).padStart(3, "0")}.txt`);
  // A repository with each path committed and then changed.
  function changed(paths: readonly string[]): string {
    const repo = join(fixtureDir(`t024-facts-${++builds}`), "repo");
    mkdirSync(repo, { recursive: true });
    git(repo, ["init", "-q", "-b", "main"]);
    for (const path of paths) put(repo, path, "one\n");
    git(repo, ["add", "-A"]);
    git(repo, ["commit", "-qm", "one"]);
    for (const path of paths) put(repo, path, `two ${path}\n`);
    return repo;
  }

  // Reports each asynchronous `lstat` and folder read of the service with its path in the repository. `seen` runs before the service gets the reply.
  async function observed<T>(repo: string, seen: (call: "lstat" | "folder", path: string) => unknown, body: () => Promise<T>): Promise<T> {
    const report = (call: "lstat" | "folder", path: unknown) => seen(call, relative(repo, String(path)).replaceAll("\\", "/"));
    const { lstat, opendir, readdir } = { ...fsp };
    const spies = [
      spyOn(fsp, "lstat").mockImplementation((async (path: string, options: never) => {
        const st = await lstat(path, options);
        await report("lstat", path);
        return st;
      }) as never),
      spyOn(fsp, "opendir").mockImplementation((async (path: string) => (await report("folder", path), opendir(path))) as never),
      spyOn(fsp, "readdir").mockImplementation((async (path: string, options: never) => (await report("folder", path), readdir(path, options))) as never),
    ];
    try {
      return await body();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  }

  // Sends `paths` as one set, in this order. `seen` observes the reads of the action only.
  async function send(service: Service, repo: string, direction: Direction, paths: readonly string[], seen: (call: "lstat" | "folder", path: string) => unknown = () => {}) {
    const { repositoryId } = await service.register(repo);
    const read = await readOk(service, repositoryId);
    const chosen = pick(await allEntries(service, repositoryId, read), direction === "stage" ? "unstaged" : "staged", ...paths);
    const before = rawIndexDigest(gitPath(), repo);
    const response = await observed(repo, seen, () => applyFiles(service, repositoryId, read, chosen.map((e) => e.entryId), direction, "selected"));
    return { response, same: rawIndexDigest(gitPath(), repo) === before, idOf: (path: string) => chosen[paths.indexOf(path)]!.entryId };
  }

  caseTest(TASK, `the lstat calls of each path and the reads of each folder do not grow with the set, for Stage and Unstage of same-length names`, SHELL, () =>
    withService({ name: "t024-facts-count" }, async (service) => {
      const counts: object[] = [];
      for (const n of [10, 40]) {
        const all = named(n);
        const repo = changed(all);
        for (const direction of ["stage", "unstage"] as const) {
          const lstats = new Map<string, number>();
          let folders = 0;
          // Half of the index paths stay outside the set. They get the alias check too.
          const { response } = await send(service, repo, direction, all.slice(0, n / 2), (call, path) => {
            if (call === "lstat") lstats.set(path, (lstats.get(path) ?? 0) + 1);
            else if (path === "d") folders++;
          });
          expect(outcome(response)).toEqual(SUCCEEDED);
          const max = (paths: readonly string[]) => Math.max(...paths.map((p) => lstats.get(p) ?? 0));
          counts.push({ n, direction, inside: max(all.slice(0, n / 2)), outside: max(all.slice(n / 2)), folders });
        }
      }
      console.log(`OBSERVATION file set reads: ${JSON.stringify(counts)}`);
      const [stageSmall, unstageSmall, stageLarge, unstageLarge] = counts;
      expect(unstageSmall).toEqual({ n: 10, direction: "unstage", inside: 2, outside: 1, folders: 1 });
      expect(unstageLarge).toEqual({ ...unstageSmall, n: 40 });
      expect(stageSmall).toMatchObject({ outside: 1, folders: 1 });
      expect(stageLarge).toEqual({ ...stageSmall, n: 40 });
    }),
    TIMEOUT_MS,
  );

  const rest = named(12);
  const bad = "d/bad0.txt";
  const refusals: { title: string; needs?: Capability[]; direction?: Direction; file?: string; also?: string; prepare: (repo: string) => void }[] = [
    ...(["stage", "unstage"] as const).map((direction) => ({
      title: `${direction} of a hard link to another index path`,
      direction,
      also: "d/bad1.txt",
      prepare: (repo: string) => {
        rmSync(join(repo, "d/bad1.txt"));
        linkSync(join(repo, bad), join(repo, "d/bad1.txt"));
      },
    })),
    {
      title: "a hard link whose name length differs from the first names of the set",
      file: "d/longer0.txt",
      also: "d/longer1.txt",
      prepare: (repo) => {
        rmSync(join(repo, "d/longer1.txt"));
        linkSync(join(repo, "d/longer0.txt"), join(repo, "d/longer1.txt"));
      },
    },
    {
      title: "an index path that differs from another one only in case",
      needs: ["windows-path-rules"],
      prepare: (repo) => {
        const oid = gitText(repo, ["rev-parse", `HEAD:${bad}`]).trim();
        git(repo, ["-c", "core.ignorecase=false", "update-index", "--add", "--cacheinfo", `100644,${oid},d/BAD0.txt`]);
      },
    },
    { title: "a file name that differs from the index only in case", needs: ["windows-path-rules"], prepare: (repo) => renameSync(join(repo, bad), join(repo, "d/BAD0.txt")) },
  ];
  for (const { title, needs = [], direction = "stage", file = bad, also, prepare } of refusals) {
    caseTest(TASK, `one bad file among many refuses the set with path and names it: ${title}`, [...SHELL, ...needs], () =>
      withService({ name: "t024-facts-refusal" }, async (service) => {
        const repo = changed([...rest, file, ...(also === undefined ? [] : [also])]);
        prepare(repo);
        if (direction === "unstage") git(repo, ["add", "-A"]);
        const { response, same, idOf } = await send(service, repo, direction, [...rest, file]);
        expect({ ...outcome(response), result: response.result, same }).toEqual({ state: "rejected", code: "UNSUPPORTED_COMPARISON", result: { reason: "path", entryId: idOf(file) }, same: true });
      }),
      TIMEOUT_MS,
    );
  }

  caseTest(TASK, `a folder that cannot be read refuses the set with path and names its first file`, SHELL, () =>
    withService({ name: "t024-facts-folder" }, async (service) => {
      const repo = changed([...rest, "e/x.txt"]);
      const { response, same, idOf } = await send(service, repo, "stage", [...rest, "e/x.txt"], (call, path) => {
        if (call === "folder" && path === "e") throw Object.assign(new Error("EACCES"), { code: "EACCES" });
      });
      expect({ ...outcome(response), result: response.result, same }).toEqual({ state: "rejected", code: "UNSUPPORTED_COMPARISON", result: { reason: "path", entryId: idOf("e/x.txt") }, same: true });
    }),
    TIMEOUT_MS,
  );

  // `localFacts` of a set, with every path in the index. The value of each path: is the entry tracked?
  async function factTypes(dir: string, set: Record<string, boolean>, index: readonly string[] = Object.keys(set)) {
    const files = Object.entries(set).map(([path, tracked]) => ({ parts: path.split("/"), tracked }));
    const facts = await localFacts(dir, files, index.map((path) => Buffer.from(path)), new AbortController().signal);
    return Object.fromEntries(Object.keys(set).map((path, i) => [path, facts![i]!.type]));
  }

  caseTest(TASK, `an index path without a proved identity refuses each other entry of its shape, and a missing one refuses none`, SHELL, async () => {
    const dir = fixtureDir("t024-facts-unproved");
    for (const path of ["a.txt", "b.txt", "other.txt"]) put(dir, path, path);
    const set = { "a.txt": true, "other.txt": true };
    const index = ["a.txt", "b.txt", "c.txt", "other.txt"];
    expect(await factTypes(dir, set, index)).toEqual({ "a.txt": "file", "other.txt": "file" });
    const sentinel = async (path: string, paths: readonly string[]) => {
      const { ino } = lstatSync(join(dir, path), { bigint: true });
      fileIdSeam.ino = (x) => (x === ino ? -1n : x);
      try {
        return await factTypes(dir, set, paths);
      } finally {
        delete fileIdSeam.ino;
      }
    };
    expect(await sentinel("b.txt", index)).toEqual({ "a.txt": "unreadable", "other.txt": "file" });
    expect(await sentinel("a.txt", index)).toEqual({ "a.txt": "unreadable", "other.txt": "file" });
    // No other path of its shape exists, so the missing ID hides no alias.
    expect(await sentinel("a.txt", ["a.txt", "c.txt", "other.txt"])).toEqual({ "a.txt": "file", "other.txt": "file" });
    const denied = await observed(dir, (call, path) => {
      if (call === "lstat" && (path === "b.txt" || path === "other.txt")) throw Object.assign(new Error("EACCES"), { code: "EACCES" });
    }, () => factTypes(dir, { ...set, "c.txt": true }, index));
    expect(denied).toEqual({ "a.txt": "unreadable", "other.txt": "unreadable", "c.txt": "absent" });
  }, TIMEOUT_MS);

  caseTest(TASK, `the alias check covers tracked entries only, and an entry behind a link is absent`, [...SHELL, process.platform === "win32" ? "ntfs-junction" : "symlink"], async () => {
    const dir = fixtureDir("t024-facts-links");
    for (const path of ["a.txt", "target/x.txt"]) put(dir, path, path);
    linkSync(join(dir, "a.txt"), join(dir, "b.txt"));
    symlinkSync(join(dir, "target"), join(dir, "link"), "junction");
    expect(await factTypes(dir, { "a.txt": true, "b.txt": false, "link/x.txt": true, "target/x.txt": true })).toEqual({ "a.txt": "unreadable", "b.txt": "file", "link/x.txt": "absent", "target/x.txt": "file" });
  }, TIMEOUT_MS);

  caseTest(TASK, `an on-disk name that no file ID proves is unreadable`, [...SHELL, "windows-path-rules"], async () => {
    const dir = fixtureDir("t024-facts-name");
    put(dir, "A.txt", "a");
    fileIdSeam.ino = () => -1n;
    try {
      expect(await factTypes(dir, { "a.txt": true })).toEqual({ "a.txt": "unreadable" });
    } finally {
      delete fileIdSeam.ino;
    }
  }, TIMEOUT_MS);

  caseTest(TASK, `Cancel during the search for an on-disk name starts no later file read`, [...SHELL, "windows-path-rules"], async () => {
    const dir = fixtureDir("t024-facts-name-cancel");
    for (const path of ["a.txt", "b.txt", "c.txt", "D.txt"]) put(dir, path, path);
    const stop = new AbortController();
    const reads: string[] = [];
    const facts = await observed(dir, (call, path) => {
      if (call === "lstat" && path !== "d.txt") reads.push(path);
      if (reads.length > 0) stop.abort();
    }, () => localFacts(dir, [{ parts: ["d.txt"], tracked: true }], [Buffer.from("a.txt"), Buffer.from("d.txt")], stop.signal));
    expect({ facts, reads: reads.length }).toEqual({ facts: null, reads: 1 });
  }, TIMEOUT_MS);

  // Constitution III. Each case cancels at one kind of read of the working facts.
  for (const [title, call, at] of [
    ["the lstat of the entries", "lstat", "d/f003.txt"],
    ["the folder read", "folder", "d"],
    ["the alias check", "lstat", "d/f020.txt"],
  ] as const) {
    caseTest(TASK, `Cancel during ${title} starts no later file read and writes nothing`, SHELL, () =>
      withService({ name: "t024-facts-cancel" }, async (service) => {
        const all = named(40);
        const repo = changed([...all, "e/x.txt"]);
        const files = workingFileDigests(repo);
        const operationOf = () => (service.progress as { operationId?: string }[]).findLast((p) => p.operationId !== undefined)!.operationId!;
        let operationId = "";
        let cancel: ServiceResponse | undefined;
        const after: string[] = [];
        const { response, same } = await send(service, repo, "stage", [...all.slice(0, 20), "e/x.txt"], async (kind, path) => {
          if (cancel !== undefined) return void after.push(`${kind} ${path}`);
          if (operationId !== "" || kind !== call || path !== at) return;
          operationId = operationOf();
          cancel = await service.cancel(operationId);
        });
        expect(cancel?.state).toBe("succeeded");
        expect({ operation: response.operationId, ...outcome(response), after, same, files: workingFileDigests(repo), candidates: candidateFiles(repo) }).toEqual({ operation: operationId, state: "rejected", code: "CANCELED", after: [], same: true, files, candidates: [] });
        expect(callsOf(service, operationId).filter((c) => subcommand(c.arguments) === "update-index")).toEqual([]);
      }),
      TIMEOUT_MS,
    );
  }

  // The shared reads run after the `lstat` of every entry, so each entry sees a change that comes after its own `lstat`.
  const during: { title: string; needs?: Capability[]; first?: string[]; change: (repo: string) => void }[] = [
    ...[[], ["d/bad1.txt"]].map((first) => ({
      title: `${first.length === 0 ? "an index path outside the set" : "an earlier file of the set"} becomes a hard link to it`,
      first,
      change: (repo: string) => {
        rmSync(join(repo, "d/bad1.txt"));
        linkSync(join(repo, bad), join(repo, "d/bad1.txt"));
      },
    })),
    { title: "its name changes only in case", needs: ["windows-path-rules"], change: (repo) => renameSync(join(repo, bad), join(repo, "d/BAD0.txt")) },
  ];
  for (const { title, needs = [], first = [], change } of during) {
    caseTest(TASK, `a change after the lstat of the last file refuses the set with path: ${title}`, [...SHELL, ...needs], () =>
      withService({ name: "t024-facts-during" }, async (service) => {
        const repo = changed([...rest, bad, "d/bad1.txt"]);
        let done = false;
        const { response, same, idOf } = await send(service, repo, "stage", [...first, ...rest, bad], (call, path) => {
          if (done || call !== "lstat" || path !== bad) return;
          done = true;
          change(repo);
        });
        expect({ done, ...outcome(response), result: response.result, same }).toEqual({ done: true, state: "rejected", code: "UNSUPPORTED_COMPARISON", result: { reason: "path", entryId: idOf(bad) }, same: true });
      }),
      TIMEOUT_MS,
    );
  }

  caseTest(TASK, `a file of the set that becomes a hard link to another one after the decision gives STALE_SELECTION, and nothing is published`, SHELL, async () => {
    let change = () => {};
    const hunkCheckpoint = ({ step }: HunkCheckpoint) => {
      if (step === 5) change();
    };
    await withService({ name: "t024-facts-late", hunkCheckpoint }, async (service) => {
      const repo = changed([...rest, bad, "d/bad1.txt"]);
      change = () => {
        rmSync(join(repo, "d/bad1.txt"));
        linkSync(join(repo, bad), join(repo, "d/bad1.txt"));
      };
      const { response, same } = await send(service, repo, "stage", [...rest, bad, "d/bad1.txt"]);
      expect({ code: response.code, same, candidates: candidateFiles(repo) }).toEqual({ code: "STALE_SELECTION", same: true, candidates: [] });
    });
  }, TIMEOUT_MS);
});
