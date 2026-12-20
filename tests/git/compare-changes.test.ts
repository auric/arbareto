// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 016 T021: contract Δ3 `readCompareChanges` and Δ4 `readCommitFile` on comparison listings (spec FR-030 to FR-038, SC-005, SC-007).
// Oracles: Git's own `diff-tree` for two commits, and porcelain `git diff --raw` on a disposable copy for the working tree (spec FR-035).
// Porcelain `diff` rewrites the index even with `--no-optional-locks` (research.md R7), so it runs only on a copy made before the read.

import { describe, expect, test } from "bun:test";
import { cpSync, existsSync, lstatSync, lutimesSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { ReadCommitFileResult, ReadCompareChangesResult } from "../../src/contracts/envelope";
import { COMMIT_CHANGES_RESULT_BYTES, STATUS_LISTING_RECORDS } from "../../src/contracts/limits";
import { OBJECT_MISSING_REMEDY } from "../../src/git-service/status";
import { printOrigin } from "../origin";
import { fixtureDir, fixturePath, useFixtureRoot } from "./fixture-root";
import { buildHistory, buildPartialClone, copyRepo, HISTORY_LABELS, WIDE_FILES, wideLarge } from "./history-diff-fixtures";
import { commit, g, gitPathOf, init, lines, put, readOk, sha256, stage, TIMEOUT_MS } from "./history-revert-harness";
import { gitPath, withService } from "./hunk-harness";
import { fits, waitFor } from "./history-view-harness";
import { caseTest, once, type Service } from "./service-harness";
import { canary } from "./workbench-fixtures";

for (const module of ["compare-changes", "commit-changes", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T021";
const SHELL = ["shell-double"] as const;
const LARGE_TIMEOUT_MS = 20 * 60_000;
const WINDOWS = process.platform === "win32";
// FR-006: this text is in the fixture files, so a log line with file content shows it.
const MARK = "f016-compare-fixture-text";
const READ = ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs"];
const PATCH = ["-p", "--no-textconv", "--no-ext-diff", "--no-relative", "--src-prefix=a/", "--dst-prefix=b/", "--ignore-submodules=dirty"];
const STATUS: Record<string, string> = { A: "added", D: "deleted", M: "modified", R: "renamed", T: "type-changed" };
// A fixed past time. A file with this modification time differs from its index stat data, so step 1 gives the zero working ID.
const STALE = 1_000_000_000;
const BINARY = new Uint8Array([0, 1, 2, 3, 0, 5, 6, 7]);

type Side = { kind: "commit"; oid: string } | { kind: "branch"; ref: string } | { kind: "head" } | { kind: "working-tree" };
interface Entry {
  status: string;
  score?: number;
  pathBytes: string;
  oldPathBytes?: string;
  kind: string;
}
interface Compared {
  changesId: string;
  left: { oid: string; subject: string };
  right: { oid: string; subject: string } | { workingTree: true };
  state: "listed" | "same-commit";
  entries: (Entry & { fileId: number })[];
  completeness: { state: "complete" } | { state: "limited"; code: string; reason: string; shown: number };
  remedy?: { text: string };
  unmerged?: number;
  side?: string;
  cause?: string;
}
interface CommitFile {
  patch: string | null;
  binary: boolean;
  words?: unknown[];
  whitespaceOnly?: boolean;
  completeness: { state: string };
}
interface Opened {
  repositoryId: string;
  generation: number;
}
type Call = { operationId?: string; arguments: readonly string[]; environmentPolicy?: string; exit?: { exitCode: number | null } };

const b64 = (bytes: Uint8Array | string) => Buffer.from(bytes).toString("base64");
const slash = (path: string) => path.replaceAll("\\", "/");
const withoutIds = (entries: Compared["entries"]) => entries.map(({ fileId: _id, ...rest }) => rest);
const pathsOfEntries = (entries: Compared["entries"]) => entries.map((e) => Buffer.from(e.pathBytes, "base64").toString("utf8"));
const isDiffIndex = (c: Call) => c.arguments.includes("diff-index");
const isStep1 = (c: Call) => isDiffIndex(c) && c.arguments.includes("--raw");
const isStep2 = (c: Call) => isDiffIndex(c) && c.arguments.includes("--numstat") && !c.arguments.includes("-M");
const isStep3 = (c: Call) => isDiffIndex(c) && c.arguments.includes("-p") && !c.arguments.includes("-M");
const isReadOfCompare = (c: Call) => isDiffIndex(c) || c.arguments.includes("diff-tree") || c.arguments.includes("for-each-ref") || c.arguments.includes("cat-file");
const pathArgs = (c: Call) => c.arguments.slice(c.arguments.indexOf("--") + 1);

async function opened(service: Service, repo: string): Promise<Opened> {
  const { repositoryId } = await service.register(repo);
  return { repositoryId, generation: (await readOk(service, repositoryId)).generation };
}

async function compare(service: Service, o: Opened, left: Side, right: Side): Promise<{ state: string; code?: string; result?: Compared }> {
  const response = await service.request<Compared>("readCompareChanges", { viewId: crypto.randomUUID(), left, right }, { repositoryId: o.repositoryId, repositoryGeneration: o.generation });
  if (response.result !== undefined) fits(ReadCompareChangesResult, response.result);
  expect(JSON.stringify(service.log()).includes(MARK)).toBe(false);
  return response;
}

async function listed(service: Service, o: Opened, left: Side, right: Side): Promise<Compared> {
  const response = await compare(service, o, left, right);
  expect({ state: response.state, code: response.code }).toEqual({ state: "succeeded", code: undefined });
  expect(response.result!.entries.map((e) => e.fileId)).toEqual(response.result!.entries.map((_, i) => i));
  return response.result!;
}

async function readFile(service: Service, o: Opened, changesId: string, fileId: number, view?: object) {
  const response = await service.request<CommitFile>("readCommitFile", { changesId, fileId, ...(view === undefined ? {} : { view }) }, { repositoryId: o.repositoryId, repositoryGeneration: o.generation });
  if (response.result !== undefined) fits(ReadCommitFileResult, response.result);
  expect(JSON.stringify(service.log()).includes(MARK)).toBe(false);
  return response;
}

// The calls of the one operation that started at call index `from`.
const callsSince = (service: Service, from: number): Call[] => service.runner.calls.slice(from) as Call[];

// diff-format(5) raw `-z` records as data-model §1 entries.
function rawEntries(out: Buffer): Entry[] {
  const parts: Buffer[] = [];
  for (let at = 0; at < out.length; ) {
    const nul = out.indexOf(0, at);
    parts.push(out.subarray(at, nul));
    at = nul + 1;
  }
  const entries: Entry[] = [];
  for (let i = 0; i < parts.length; ) {
    const [modeA, modeB, , , status] = parts[i]!.toString("latin1").slice(1).split(" ") as [string, string, string, string, string];
    const two = status.startsWith("R");
    const paths = parts.slice(i + 1, i + (two ? 3 : 2));
    const kind = [modeA, modeB].includes("160000") ? "submodule" : [modeA, modeB].includes("120000") ? "link" : "file";
    entries.push({ status: STATUS[status[0]!]!, ...(two ? { score: Number(status.slice(1)) } : {}), pathBytes: b64(paths.at(-1)!), ...(two ? { oldPathBytes: b64(paths[0]!) } : {}), kind });
    i += two ? 3 : 2;
  }
  return entries;
}

const treeOracle = (repo: string, left: string, right: string) => rawEntries(g(repo, [...READ, "diff-tree", "-r", "-z", "--raw", "-M", "-l1000", left, right]));

// Spec FR-035 "Git's own comparison". The copy runs no hook and no monitor, so it cannot touch the files of the original.
function workingOracle(copy: string, left: string): Entry[] {
  const noHooks = fixturePath("t021-no-hooks");
  mkdirSync(noHooks, { recursive: true });
  return rawEntries(g(copy, ["-c", "core.fsmonitor=false", "-c", `core.hooksPath=${noHooks}`, "diff", "--raw", "-z", "-M", "-l1000", "--no-abbrev", "--ignore-submodules=dirty", left, "--"]));
}

// A copy that keeps each symbolic link target as it is.
function copyOf(repo: string, name: string): string {
  const dest = join(fixtureDir(name), "repo");
  const links: string[] = [];
  cpSync(repo, dest, {
    recursive: true,
    filter: (src) => {
      if (!lstatSync(src).isSymbolicLink()) return true;
      links.push(src);
      return false;
    },
  });
  for (const src of links) symlinkSync(readlinkSync(src), join(dest, relative(repo, src)));
  return dest;
}

function stale(repo: string, ...paths: string[]): void {
  for (const p of paths) {
    const file = join(repo, ...p.split("/"));
    (lstatSync(file).isSymbolicLink() ? lutimesSync : utimesSync)(file, STALE, STALE);
  }
}

// Spec FR-035 and SC-007: the index bytes and time stay, and a `post-index-change` hook never runs. Call after the fixture commits.
function watchIndex(repo: string): () => void {
  const index = gitPathOf(repo, "index");
  const marker = join(dirname(index), "post-index-change.marker");
  const hooks = gitPathOf(repo, "hooks");
  mkdirSync(hooks, { recursive: true });
  writeFileSync(join(hooks, "post-index-change"), `#!/bin/sh\necho "$*" >> '${slash(marker)}'\n`, { mode: 0o755 });
  const facts = () => ({ sha256: sha256(readFileSync(index)), mtimeNs: statSync(index, { bigint: true }).mtimeNs, marker: existsSync(marker) });
  const before = facts();
  return () => expect(facts()).toEqual({ ...before, marker: false });
}

// A nested repository at `path` with one commit per content. Returns the commit IDs.
function nested(repo: string, path: string, contents: string[]): string[] {
  const dir = join(repo, path);
  mkdirSync(dir, { recursive: true });
  g(dir, ["init", "-q", "-b", "main"]);
  return contents.map((c) => commit(dir, { "f.txt": c }));
}

const gitlink = (repo: string, path: string, oid: string) => g(repo, ["update-index", "--add", "--cacheinfo", `160000,${oid},${path}`]);

function denyRead(path: string, deny: boolean): void {
  if (!WINDOWS) return void (deny ? Bun.spawnSync(["chmod", "000", path]) : Bun.spawnSync(["chmod", "644", path]));
  const { userInfo } = require("node:os") as typeof import("node:os");
  const args = deny ? [path, "/deny", `${userInfo().username}:(R)`] : [path, "/remove:d", userInfo().username];
  const proc = Bun.spawnSync(["icacls", ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  if (proc.exitCode !== 0) throw new Error(`icacls ${args.join(" ")} exited ${proc.exitCode}`);
}

// A file name with LF. No harness capability names it, so this probe decides, and a skip names it as caseTest does.
const LF_NAMES = (() => {
  if (WINDOWS) return false;
  const dir = mkdtempSync(join(tmpdir(), "arbareto-lf-"));
  try {
    writeFileSync(join(dir, "a\nb"), "");
    return true;
  } catch {
    return false;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
})();
function lfTest(name: string, fn: () => unknown, timeoutMs: number): void {
  if (LF_NAMES) return caseTest(TASK, name, SHELL, fn, timeoutMs);
  console.log(`SKIP ${TASK} ${name}: missing capability lf-name (unverified)`);
  test.skip(name, async () => void (await fn()), timeoutMs);
}

describe("readCompareChanges with two commits (contract Δ3)", () => {
  caseTest(TASK, "each History fixture commit against the root, in both orders, equals git diff-tree -r -z --raw -M -l1000; the same commit gives same-commit", SHELL, () =>
    withService({ name: "t021-commits", watchHints: false }, async (service) => {
      const built = buildHistory(gitPath(), "t021-commits");
      const o = await opened(service, built.repo);
      const root = built.oids.root!;
      for (const label of HISTORY_LABELS) {
        const oid = built.oids[label]!;
        for (const [left, right] of [
          [root, oid],
          [oid, root],
        ] as const) {
          const before = service.runner.calls.length;
          const result = await listed(service, o, { kind: "commit", oid: left }, { kind: "commit", oid: right });
          if (left === right) {
            expect({ label, state: result.state, entries: result.entries, completeness: result.completeness }).toEqual({ label, state: "same-commit", entries: [], completeness: { state: "complete" } });
            expect(callsSince(service, before).filter((c) => c.arguments.includes("diff-tree"))).toEqual([]);
          } else {
            expect({ label, state: result.state, entries: withoutIds(result.entries) }).toEqual({ label, state: "listed", entries: treeOracle(built.repo, left, right) });
            expect(result.completeness).toEqual({ state: "complete" });
          }
          expect(result.left.oid).toBe(left);
          expect(result.right).toEqual({ oid: right, subject: g(built.repo, ["log", "-1", "--format=%s", right]).toString("utf8").trimEnd() });
          expect(result.left.subject).toBe(g(built.repo, ["log", "-1", "--format=%s", left]).toString("utf8").trimEnd());
        }
      }
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "branch sides: local and remote-tracking tips, refs/heads/x beside refs/heads/x/y, a missing ref, a ref to a tag object, and a ref with ..", SHELL, () =>
    withService({ name: "t021-branches", watchHints: false }, async (service) => {
      const repo = init("t021-branches");
      const c1 = commit(repo, { "a.txt": `${MARK}\none\n` }, "first");
      const c2 = commit(repo, { "a.txt": `${MARK}\ntwo\n`, "b.txt": "b\n" }, "second");
      g(repo, ["tag", "-a", "-m", "tag", "t1", c1]);
      const tag = g(repo, ["rev-parse", "refs/tags/t1"]).toString("utf8").trim();
      // Git refuses refs/heads/x beside refs/heads/x/y as loose refs, but a packed-refs file can hold both.
      writeFileSync(
        join(repo, ".git", "packed-refs"),
        `# pack-refs with: peeled fully-peeled sorted \n${c1} refs/heads/q/z\n${tag} refs/heads/tagged\n^${c1}\n${c1} refs/heads/x\n${c2} refs/heads/x/y\n${c2} refs/remotes/origin/r\n`,
      );
      const o = await opened(service, repo);
      const both = await listed(service, o, { kind: "branch", ref: "refs/heads/x" }, { kind: "branch", ref: "refs/remotes/origin/r" });
      expect({ left: both.left.oid, right: both.right, entries: withoutIds(both.entries) }).toEqual({ left: c1, right: { oid: c2, subject: "second" }, entries: treeOracle(repo, c1, c2) });
      expect((await listed(service, o, { kind: "branch", ref: "refs/heads/x/y" }, { kind: "commit", oid: c1 })).left.oid).toBe(c2);
      const head = await listed(service, o, { kind: "head" }, { kind: "branch", ref: "refs/heads/x" });
      expect({ left: head.left, right: head.right }).toEqual({ left: { oid: c2, subject: "second" }, right: { oid: c1, subject: "first" } });
      // Contract Δ3 (2026-12-12): the refusal names the side and the failed check.
      for (const [ref, cause] of [["refs/heads/none", "branch-missing"], ["refs/heads/q", "branch-missing"], ["refs/heads/tagged", "not-commit"]] as const) {
        const response = await compare(service, o, { kind: "branch", ref }, { kind: "commit", oid: c1 });
        expect({ ref, state: response.state, code: response.code, side: response.result?.side, cause: response.result?.cause }).toEqual({ ref, state: "failed", code: "UNKNOWN_TARGET", side: "left", cause });
        const right = await compare(service, o, { kind: "commit", oid: c1 }, { kind: "branch", ref });
        expect({ ref, state: right.state, code: right.code, side: right.result?.side, cause: right.result?.cause }).toEqual({ ref, state: "failed", code: "UNKNOWN_TARGET", side: "right", cause });
      }
      const before = service.runner.calls.length;
      const dotted = await compare(service, o, { kind: "branch", ref: "refs/heads/a..b" }, { kind: "commit", oid: c1 });
      expect({ state: dotted.state, code: dotted.code }).toEqual({ state: "rejected", code: "INVALID_REQUEST" });
      expect(callsSince(service, before).filter(isReadOfCompare)).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a missing commit of a partial clone gives the 005 FR-011 remedy; an absent commit of a full repository gives UNKNOWN_TARGET", SHELL, () =>
    withService({ name: "t021-missing", watchHints: false }, async (service) => {
      const source = buildHistory(gitPath(), "t021-missing-source");
      const clone = buildPartialClone(gitPath(), source, "t021-missing-clone");
      // A commit that the source holds and the clone never fetched. The read never fetches it (`--no-lazy-fetch`).
      const tree = g(source.repo, ["rev-parse", `${source.oids.normal!}^{tree}`]).toString("utf8").trim();
      const later = g(source.repo, ["commit-tree", tree, "-p", source.oids.normal!, "-m", "later"]).toString("utf8").trim();
      const { repositoryId, generation } = await service.register(clone);
      const response = await compare(service, { repositoryId, generation }, { kind: "commit", oid: later }, { kind: "commit", oid: source.oids.normal! });
      expect({ state: response.state, code: response.code, remedy: response.result?.remedy }).toEqual({ state: "failed", code: "OBJECT_MISSING", remedy: { text: OBJECT_MISSING_REMEDY } });
      const full = await opened(service, source.repo);
      const absent = await compare(service, full, { kind: "commit", oid: "1".repeat(40) }, { kind: "commit", oid: source.oids.normal! });
      expect({ state: absent.state, code: absent.code, side: absent.result?.side, cause: absent.result?.cause }).toEqual({ state: "failed", code: "UNKNOWN_TARGET", side: "left", cause: "commit-missing" });
      const absentRight = await compare(service, full, { kind: "commit", oid: source.oids.normal! }, { kind: "commit", oid: "1".repeat(40) });
      expect({ state: absentRight.state, code: absentRight.code, side: absentRight.result?.side, cause: absentRight.result?.cause }).toEqual({ state: "failed", code: "UNKNOWN_TARGET", side: "right", cause: "commit-missing" });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "contract Δ3 (2026-12-12): a branch deleted after the comparison opened names its side and branch-missing", SHELL, () =>
    withService({ name: "t021-gone", watchHints: false }, async (service) => {
      const repo = init("t021-gone");
      commit(repo, { "a.txt": `${MARK}\none\n` }, "first");
      const c2 = commit(repo, { "a.txt": `${MARK}\ntwo\n` }, "second");
      g(repo, ["branch", "feature", c2]);
      g(repo, ["reset", "-q", "--hard", "HEAD~1"]);
      const o = await opened(service, repo);
      const sides = [{ kind: "head" }, { kind: "branch", ref: "refs/heads/feature" }] as const;
      expect((await listed(service, o, ...sides)).right).toEqual({ oid: c2, subject: "second" });
      g(repo, ["branch", "-D", "feature"]);
      const again = { repositoryId: o.repositoryId, generation: (await readOk(service, o.repositoryId)).generation };
      const gone = await compare(service, again, ...sides);
      expect({ state: gone.state, code: gone.code, side: gone.result?.side, cause: gone.result?.cause }).toEqual({ state: "failed", code: "UNKNOWN_TARGET", side: "right", cause: "branch-missing" });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "contract Δ3 (2026-12-12): an unborn HEAD on the left gives UNKNOWN_TARGET with unborn-head and starts no Git read", SHELL, () =>
    withService({ name: "t021-unborn", watchHints: false }, async (service) => {
      const repo = init("t021-unborn");
      const c1 = commit(repo, { "a.txt": `${MARK}\none\n` }, "first");
      g(repo, ["checkout", "-q", "--orphan", "empty"]);
      const o = await opened(service, repo);
      const before = service.runner.calls.length;
      const unborn = await compare(service, o, { kind: "head" }, { kind: "commit", oid: c1 });
      expect({ state: unborn.state, code: unborn.code, side: unborn.result?.side, cause: unborn.result?.cause }).toEqual({ state: "failed", code: "UNKNOWN_TARGET", side: "left", cause: "unborn-head" });
      expect(callsSince(service, before).filter(isReadOfCompare)).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a list above the 005 bound keeps the longest prefix that fits, in Git order", SHELL, () =>
    withService({ name: "t021-large", watchHints: false }, async (service) => {
      const cached = wideLarge(gitPath());
      const repo = copyRepo(cached.repo, "t021-large-repo");
      const { repositoryId, generation } = await service.register(repo);
      const response = await compare(service, { repositoryId, generation }, { kind: "commit", oid: cached.oids.base! }, { kind: "commit", oid: cached.oids.wide! });
      expect({ state: response.state, code: response.code }).toEqual({ state: "limited", code: "OUTPUT_LIMIT" });
      const result = response.result!;
      if (result.completeness.state !== "limited") throw new Error("expected a limited listing");
      const { reason, shown } = result.completeness;
      expect(shown).toBe(result.entries.length);
      expect(shown).toBeLessThan(WIDE_FILES);
      expect(shown).toBeLessThanOrEqual(STATUS_LISTING_RECORDS);
      expect(["STATUS_LISTING_RECORDS", "COMMIT_CHANGES_RESULT_BYTES"]).toContain(reason);
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(COMMIT_CHANGES_RESULT_BYTES);
      expect(withoutIds(result.entries)).toEqual(treeOracle(repo, cached.oids.base!, cached.oids.wide!).slice(0, shown));
    }),
    LARGE_TIMEOUT_MS,
  );
});

// The rows of spec FR-035 in one repository. `core.symlinks=false` gives plain-file links on every host.
function workingFixture(name: string): { repo: string; head: string; gitlinks: string[] } {
  const repo = init(name, [
    ["core.symlinks", "false"],
    ["core.bigFileThreshold", "1k"],
  ]);
  nested(repo, "subd", [`${MARK}\n`]);
  const [n1, n2] = nested(repo, "subn", [`${MARK}\n`, `${MARK}\nnew\n`]);
  const [s1, s2] = nested(repo, "subs", [`${MARK}\n`, `${MARK}\nnew\n`]);
  g(join(repo, "subn"), ["checkout", "-q", n1!]);
  g(join(repo, "subs"), ["checkout", "-q", s1!]);
  const body = lines(20, { 1: MARK });
  put(repo, {
    "s.txt": body,
    "u.txt": body,
    "d1.txt": body,
    "d2.txt": body,
    "r-old.txt": lines(40, { 1: MARK }),
    "tc.txt": "target\n",
    "au.txt": body,
    "sw.txt": body,
    "st.txt": body,
    "sb.bin": BINARY,
    "big.txt": `${MARK}\n${"x".repeat(4096)}\n`,
    ln: "link-target",
  });
  g(repo, ["add", "-A"]);
  g(repo, ["update-index", "--add", "--cacheinfo", `120000,${g(repo, ["hash-object", "-w", "--stdin"], "link-target").toString("utf8").trim()},ln`]);
  g(repo, ["commit", "-q", "--no-verify", "-m", "base"]);
  const head = g(repo, ["rev-parse", "HEAD"]).toString("utf8").trim();

  put(repo, { "s.txt": lines(20, { 1: MARK, 5: "staged" }) });
  stage(repo, "s.txt");
  put(repo, { "u.txt": lines(20, { 1: MARK, 6: "unstaged" }) });
  put(repo, { "d1.txt": null });
  g(repo, ["rm", "-q", "--cached", "d2.txt"]);
  g(repo, ["mv", "r-old.txt", "r-new.txt"]);
  g(repo, ["update-index", "--cacheinfo", `120000,${g(repo, ["hash-object", "-w", "--stdin"], "target\n").toString("utf8").trim()},tc.txt`]);
  put(repo, { "ita.txt": `${MARK}\nita\n` });
  g(repo, ["add", "-N", "ita.txt"]);
  g(repo, ["update-index", "--assume-unchanged", "au.txt"]);
  put(repo, { "au.txt": lines(20, { 1: MARK, 7: "hidden" }) });
  g(repo, ["update-index", "--skip-worktree", "sw.txt"]);
  put(repo, { "sw.txt": lines(20, { 1: MARK, 8: "hidden" }) });
  put(repo, { "un.txt": `${MARK}\nuntracked\n`, "subd/dirty.txt": `${MARK}\n` });
  g(join(repo, "subn"), ["checkout", "-q", n2!]);
  // Research.md R7 gitlink 7c: a staged new commit with the old commit checked out again gives the zero working ID.
  gitlink(repo, "subs", s2!);
  stale(repo, "st.txt", "sb.bin", "big.txt", "ln");
  return { repo, head, gitlinks: ["subd", "subn", "subs"] };
}

describe("readCompareChanges with the working tree (contract Δ3 C2-diff, spec FR-035)", () => {
  caseTest(TASK, "every FR-035 row equals Git's own comparison on a copy; the index and its time stay; no hook runs; no gitlink reaches step 2 or 3; the log holds no file text", SHELL, () =>
    withService({ name: "t021-working", watchHints: false }, async (service) => {
      const f = workingFixture("t021-working");
      const unchanged = watchIndex(f.repo);
      const copy = copyOf(f.repo, "t021-working-copy");
      const o = await opened(service, f.repo);
      const before = service.runner.calls.length;
      const result = await listed(service, o, { kind: "head" }, { kind: "working-tree" });
      expect({ left: result.left, right: result.right, state: result.state }).toEqual({ left: { oid: f.head, subject: "base" }, right: { workingTree: true }, state: "listed" });
      expect(withoutIds(result.entries)).toEqual(workingOracle(copy, f.head));
      expect(result.completeness).toEqual({ state: "complete" });
      const calls = callsSince(service, before);
      expect(calls.filter(isStep1).length).toBe(1);
      expect(calls.filter((c) => isStep2(c) || isStep3(c)).flatMap(pathArgs).filter((p) => f.gitlinks.includes(p))).toEqual([]);
      // Contract Δ3: each step is a `read` policy run, which cannot name a private index (`GIT_INDEX_FILE`).
      expect(calls.filter(isDiffIndex).map((c) => c.environmentPolicy)).toEqual(calls.filter(isDiffIndex).map(() => "read"));
      unchanged();
      expect(JSON.stringify(service.log()).includes(MARK)).toBe(false);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "F1 cases A and B and the autocrlf size-change file equal Git's own comparison", SHELL, () =>
    withService({ name: "t021-crlf", watchHints: false }, async (service) => {
      const repo = init("t021-crlf");
      // Case A: a CRLF blob. Case B: an LF commit with a CRLF index entry. z.txt: an LF blob with a CRLF working file of another size.
      const head = commit(repo, { "a.txt": `${MARK}\r\nline\r\n`, "b.txt": `${MARK}\nline\n`, "z.txt": `${MARK}\nzz\n` }, "crlf");
      put(repo, { "b.txt": `${MARK}\r\nline\r\n` });
      stage(repo, "b.txt");
      put(repo, { "z.txt": `${MARK}\r\nzz\r\n` });
      g(repo, ["config", "core.autocrlf", "true"]);
      stale(repo, "a.txt", "b.txt", "z.txt");
      const unchanged = watchIndex(repo);
      const copy = copyOf(repo, "t021-crlf-copy");
      const o = await opened(service, repo);
      const result = await listed(service, o, { kind: "commit", oid: head }, { kind: "working-tree" });
      expect(withoutIds(result.entries)).toEqual(workingOracle(copy, head));
      expect(pathsOfEntries(result.entries)).toEqual(["b.txt"]);
      unchanged();
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "2,000 stat-dirty files run step 2 in two batches or more and equal Git's own comparison", SHELL, () =>
    withService({ name: "t021-many", watchHints: false }, async (service) => {
      const repo = init("t021-many");
      const name = (i: number) => `many/a-long-folder-name-for-the-command-line/file-${String(i).padStart(5, "0")}-padding.txt`;
      const files: Record<string, string> = {};
      for (let i = 0; i < 2000; i++) files[name(i)] = `${MARK}\n${i}\n`;
      const head = commit(repo, files, "many");
      put(repo, { [name(7)]: `${MARK}\nchanged\n`, [name(1999)]: `${MARK}\nchanged\n` });
      stale(repo, ...Object.keys(files));
      const unchanged = watchIndex(repo);
      const copy = copyOf(repo, "t021-many-copy");
      const o = await opened(service, repo);
      const before = service.runner.calls.length;
      const result = await listed(service, o, { kind: "head" }, { kind: "working-tree" });
      expect(withoutIds(result.entries)).toEqual(workingOracle(copy, head));
      expect(pathsOfEntries(result.entries)).toEqual([name(7), name(1999)]);
      const step2 = callsSince(service, before).filter(isStep2);
      expect(step2.length).toBeGreaterThanOrEqual(2);
      expect(step2.flatMap(pathArgs).sort()).toEqual(Object.keys(files).sort());
      unchanged();
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "real symbolic links: a stat-only link drops, and a changed target stays", [...SHELL, "symlink"], () =>
    withService({ name: "t021-links", watchHints: false }, async (service) => {
      const repo = init("t021-links", [["core.symlinks", "true"]]);
      symlinkSync("t1", join(repo, "l1"));
      symlinkSync("t2", join(repo, "l2"));
      const head = commit(repo, { "t1": `${MARK}\n` }, "links");
      rmSync(join(repo, "l2"));
      symlinkSync("t3", join(repo, "l2"));
      stale(repo, "l1", "l2");
      const unchanged = watchIndex(repo);
      const copy = copyOf(repo, "t021-links-copy");
      const o = await opened(service, repo);
      const result = await listed(service, o, { kind: "commit", oid: head }, { kind: "working-tree" });
      expect(withoutIds(result.entries)).toEqual(workingOracle(copy, head));
      expect(pathsOfEntries(result.entries)).toEqual(["l2"]);
      unchanged();
    }),
    TIMEOUT_MS,
  );

  lfTest(
    "paths with LF: steps 2 and 3 take them, and the quoted step 3 header names them (decision 4)",
    () =>
      withService({ name: "t021-lf", watchHints: false }, async (service) => {
        const repo = init("t021-lf");
        const same = Uint8Array.of(...BINARY);
        const head = commit(repo, { "c\nd.txt": `${MARK}\n`, "e\nf.txt": `${MARK}\n`, "g\nh.bin": BINARY, "i\nj.bin": same }, "lf");
        put(repo, { "e\nf.txt": `${MARK}\nchanged\n`, "g\nh.bin": new Uint8Array([0, 1, 2, 3, 0, 5, 6, 9]) });
        stale(repo, "c\nd.txt", "e\nf.txt", "g\nh.bin", "i\nj.bin");
        const unchanged = watchIndex(repo);
        const copy = copyOf(repo, "t021-lf-copy");
        const o = await opened(service, repo);
        const before = service.runner.calls.length;
        const result = await listed(service, o, { kind: "commit", oid: head }, { kind: "working-tree" });
        expect(withoutIds(result.entries)).toEqual(workingOracle(copy, head));
        expect(pathsOfEntries(result.entries)).toEqual(["e\nf.txt", "g\nh.bin"]);
        expect(callsSince(service, before).filter(isStep3).flatMap(pathArgs).sort()).toEqual(["g\nh.bin", "i\nj.bin"]);
        unchanged();
      }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a split index, a sparse index, and an approved command core.fsmonitor give no refusal; sharedindex.* keeps its bytes; the monitor runs once for each diff-index", SHELL, () =>
    withService({ name: "t021-index-forms", watchHints: false }, async (service) => {
      const make = (name: string) => {
        const repo = init(name);
        const head = commit(repo, { "in/a.txt": `${MARK}\na\n`, "in/b.txt": `${MARK}\nb\n`, "out/c.txt": `${MARK}\nc\n` }, "forms");
        return { repo, head };
      };
      const split = make("t021-split");
      g(split.repo, ["update-index", "--split-index"]);
      const sparse = make("t021-sparse");
      g(sparse.repo, ["sparse-checkout", "init", "--cone", "--sparse-index"]);
      g(sparse.repo, ["sparse-checkout", "set", "in"]);
      const monitored = make("t021-monitor");
      const c = canary(fixturePath("t021-monitor-canary"), "fsmonitor");
      g(monitored.repo, ["config", "core.fsmonitor", c.command]);
      for (const f of [split, sparse, monitored]) {
        put(f.repo, { "in/a.txt": `${MARK}\nchanged\n` });
        stale(f.repo, "in/a.txt", "in/b.txt");
      }
      const shared = () => {
        const dir = dirname(gitPathOf(split.repo, "index"));
        return readdirSync(dir).filter((n) => n.startsWith("sharedindex.")).map((n) => sha256(readFileSync(join(dir, n))));
      };
      const sharedBefore = shared();
      expect(sharedBefore.length).toBe(1);
      for (const [i, f] of [split, sparse, monitored].entries()) {
        const unchanged = watchIndex(f.repo);
        const copy = copyOf(f.repo, `t021-forms-copy-${i}`);
        const { repositoryId } = await service.register(f.repo);
        if (f === monitored) {
          expect((await service.readTrust(repositoryId)).state).toBe("succeeded");
          expect((await service.approveTrust(repositoryId, "read")).state).toBe("succeeded");
        }
        const o = { repositoryId, generation: (await readOk(service, repositoryId)).generation };
        const runs = () => (existsSync(c.log) ? readFileSync(c.log, "utf8").split("\n").filter((l) => l !== "").length : 0);
        const runsBefore = runs();
        const before = service.runner.calls.length;
        const result = await listed(service, o, { kind: "head" }, { kind: "working-tree" });
        expect(withoutIds(result.entries)).toEqual(workingOracle(copy, f.head));
        expect(pathsOfEntries(result.entries)).toEqual(["in/a.txt"]);
        if (f === monitored) expect(runs() - runsBefore).toBe(callsSince(service, before).filter(isDiffIndex).length);
        unchanged();
      }
      expect(shared()).toEqual(sharedBefore);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "core.fsmonitor=true starts the monitor daemon and gives no refusal (decision 3)", [...SHELL, "git-for-windows"], () =>
    withService({ name: "t021-daemon", watchHints: false }, async (service) => {
      const repo = init("t021-daemon", [["core.fsmonitor", "true"]]);
      try {
        const head = commit(repo, { "a.txt": `${MARK}\na\n`, "b.txt": `${MARK}\nb\n` }, "daemon");
        put(repo, { "a.txt": `${MARK}\nchanged\n` });
        stale(repo, "a.txt", "b.txt");
        const unchanged = watchIndex(repo);
        const copy = copyOf(repo, "t021-daemon-copy");
        const o = await opened(service, repo);
        const result = await listed(service, o, { kind: "commit", oid: head }, { kind: "working-tree" });
        expect(withoutIds(result.entries)).toEqual(workingOracle(copy, head));
        unchanged();
      } finally {
        g(repo, ["fsmonitor--daemon", "stop"], undefined, [0, 1, 128]);
      }
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "an unapproved clean filter or command core.fsmonitor gives TRUST_REQUIRED, no Git process of the read, and no program marker", SHELL, () =>
    withService({ name: "t021-trust", watchHints: false }, async (service) => {
      for (const key of ["filter.fx.clean", "core.fsmonitor"]) {
        const repo = init(`t021-trust-${key.split(".")[0]}`);
        const head = commit(repo, { ".gitattributes": "*.txt filter=fx\n", "a.txt": `${MARK}\na\n` }, "trust");
        put(repo, { "a.txt": `${MARK}\nchanged\n` });
        const o = await opened(service, repo);
        const c = canary(fixturePath(`t021-trust-canary-${key.split(".")[0]}`), "program");
        g(repo, ["config", key, c.command]);
        const before = service.runner.calls.length;
        for (const left of [{ kind: "commit", oid: head }, { kind: "head" }] as Side[]) {
          const response = await compare(service, o, left, { kind: "working-tree" });
          expect({ key, state: response.state, code: response.code }).toEqual({ key, state: "failed", code: "TRUST_REQUIRED" });
        }
        expect(callsSince(service, before).filter(isReadOfCompare)).toEqual([]);
        expect(existsSync(c.log)).toBe(false);
      }
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "unmerged entries give CONFLICTED with the count and no Git process", SHELL, () =>
    withService({ name: "t021-conflict", watchHints: false }, async (service) => {
      const repo = init("t021-conflict");
      commit(repo, { "x.txt": `${MARK}\nbase\n`, "y.txt": `${MARK}\nbase\n` }, "base");
      g(repo, ["checkout", "-q", "-b", "side"]);
      commit(repo, { "x.txt": `${MARK}\nside\n`, "y.txt": `${MARK}\nside\n` }, "side");
      g(repo, ["checkout", "-q", "main"]);
      const head = commit(repo, { "x.txt": `${MARK}\nmain\n`, "y.txt": `${MARK}\nmain\n` }, "main");
      g(repo, ["merge", "-q", "--no-edit", "side"], undefined, [1]);
      const o = await opened(service, repo);
      const before = service.runner.calls.length;
      for (const left of [{ kind: "commit", oid: head }, { kind: "head" }] as Side[]) {
        const response = await compare(service, o, left, { kind: "working-tree" });
        expect({ state: response.state, code: response.code, result: response.result }).toEqual({ state: "failed", code: "CONFLICTED", result: { unmerged: 2 } as unknown as Compared });
      }
      expect(callsSince(service, before)).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a candidate deleted between step 1 and step 2 stays listed: text (0 1), empty (0 0), and binary (deleted file mode); every step exits 0", SHELL, () =>
    withService({ name: "t021-deleted", watchHints: false }, async (service) => {
      const repo = init("t021-deleted");
      const head = commit(repo, { "tx.txt": `${MARK}\ntext\n`, "em.txt": "", "bn.bin": BINARY, "keep.txt": `${MARK}\n` }, "deleted");
      stale(repo, "tx.txt", "em.txt", "bn.bin", "keep.txt");
      const unchanged = watchIndex(repo);
      const o = await opened(service, repo);
      let done = false;
      service.runner.inject.refuse = (call) => {
        if (!done && isStep2(call)) {
          done = true;
          put(repo, { "tx.txt": null, "em.txt": null, "bn.bin": null });
        }
        return undefined;
      };
      try {
        const before = service.runner.calls.length;
        const result = await listed(service, o, { kind: "commit", oid: head }, { kind: "working-tree" });
        expect(withoutIds(result.entries)).toEqual(["bn.bin", "em.txt", "tx.txt"].map((p) => ({ status: "modified", pathBytes: b64(p), kind: "file" })));
        const calls = callsSince(service, before).filter(isDiffIndex);
        expect(calls.filter(isStep3).flatMap(pathArgs)).toEqual(["bn.bin"]);
        expect(calls.map((c) => c.exit?.exitCode)).toEqual(calls.map(() => 0));
      } finally {
        service.runner.inject.refuse = undefined;
      }
      unchanged();
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a step 2 or step 3 batch that exits non-zero splits down to single paths, and a single failing path stays listed (decision 1); a step 1 failure gives GIT_FAILED", SHELL, () =>
    withService({ name: "t021-split-batch", watchHints: false }, async (service) => {
      const repo = init("t021-split-batch");
      const stats = ["ok1.txt", "ok2.txt", "ok3.txt", "ok4.txt", "ok5.txt"];
      const head = commit(repo, { "bad.txt": `${MARK}\n`, "bb.bin": BINARY, "ch.txt": `${MARK}\n`, "sb.bin": BINARY, ...Object.fromEntries(stats.map((p) => [p, `${MARK}\n${p}\n`])) }, "split");
      put(repo, { "ch.txt": `${MARK}\nchanged\n` });
      stale(repo, "bad.txt", "bb.bin", "ch.txt", "sb.bin", ...stats);
      const o = await opened(service, repo);
      service.runner.inject.exit = (call) => ((isStep2(call) && call.arguments.includes("bad.txt")) || (isStep3(call) && call.arguments.includes("bb.bin")) ? 128 : undefined);
      try {
        const before = service.runner.calls.length;
        const result = await listed(service, o, { kind: "commit", oid: head }, { kind: "working-tree" });
        expect(pathsOfEntries(result.entries)).toEqual(["bad.txt", "bb.bin", "ch.txt"]);
        const calls = callsSince(service, before);
        const step2 = calls.filter(isStep2);
        const step3 = calls.filter(isStep3);
        // Nine candidates: at most 2n - 1 runs.
        expect(step2.length).toBeLessThanOrEqual(17);
        expect(step2.some((c) => pathArgs(c).length === 1 && pathArgs(c)[0] === "bad.txt")).toBe(true);
        expect(step3.some((c) => pathArgs(c).length === 1 && pathArgs(c)[0] === "bb.bin")).toBe(true);
        expect(step3.flatMap(pathArgs).filter((p) => p === "sb.bin").length).toBeGreaterThanOrEqual(1);
        service.runner.inject.exit = (call) => (isStep1(call) ? 128 : undefined);
        const failed = await compare(service, o, { kind: "commit", oid: head }, { kind: "working-tree" });
        expect({ state: failed.state, code: failed.code }).toEqual({ state: "failed", code: "GIT_FAILED" });
      } finally {
        service.runner.inject.exit = undefined;
      }
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a FIFO that Git cannot compare stays listed and does not fail the listing (decision 1)", [...SHELL, "fifo"], () =>
    withService({ name: "t021-fifo", watchHints: false }, async (service) => {
      const repo = init("t021-fifo");
      const head = commit(repo, { "p.txt": `${MARK}\n`, "ok.txt": `${MARK}\n`, "ch.txt": `${MARK}\n` }, "fifo");
      const o = await opened(service, repo);
      rmSync(join(repo, "p.txt"));
      expect(Bun.spawnSync(["mkfifo", join(repo, "p.txt")]).exitCode).toBe(0);
      put(repo, { "ch.txt": `${MARK}\nchanged\n` });
      stale(repo, "ok.txt", "ch.txt");
      const before = service.runner.calls.length;
      const result = await listed(service, o, { kind: "commit", oid: head }, { kind: "working-tree" });
      expect(pathsOfEntries(result.entries)).toEqual(["ch.txt", "p.txt"]);
      const lone = callsSince(service, before).filter((c) => isStep2(c) && pathArgs(c).length === 1 && pathArgs(c)[0] === "p.txt");
      expect(lone.map((c) => (c.exit?.exitCode ?? 0) > 0)).toEqual([true]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "an unreadable file stays listed and does not fail the listing (decision 1)", [...SHELL, "read-denial"], () =>
    withService({ name: "t021-unreadable", watchHints: false }, async (service) => {
      const repo = init("t021-unreadable");
      const head = commit(repo, { "r.txt": `${MARK}\n`, "ok.txt": `${MARK}\n`, "ch.txt": `${MARK}\n` }, "unreadable");
      put(repo, { "ch.txt": `${MARK}\nchanged\n` });
      stale(repo, "r.txt", "ok.txt", "ch.txt");
      const o = await opened(service, repo);
      denyRead(join(repo, "r.txt"), true);
      try {
        const result = await listed(service, o, { kind: "commit", oid: head }, { kind: "working-tree" });
        expect(pathsOfEntries(result.entries)).toEqual(["ch.txt", "r.txt"]);
      } finally {
        denyRead(join(repo, "r.txt"), false);
      }
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "Cancel in step 2 ends the read, and no step 3 starts", SHELL, () =>
    withService({ name: "t021-cancel", watchHints: false }, async (service) => {
      const repo = init("t021-cancel");
      const head = commit(repo, { "sb.bin": BINARY, "st.txt": `${MARK}\n` }, "cancel");
      stale(repo, "sb.bin", "st.txt");
      const o = await opened(service, repo);
      const before = service.runner.calls.length;
      const release = service.runner.pauseStdout(once(isStep2));
      try {
        const request = service.send("readCompareChanges", { viewId: crypto.randomUUID(), left: { kind: "commit", oid: head }, right: { kind: "working-tree" } }, { repositoryId: o.repositoryId, repositoryGeneration: o.generation });
        await waitFor("step 2 call", () => callsSince(service, before).some(isStep2));
        await service.cancel(await service.operationId(request));
        expect((await service.response(request)).state).toBe("canceled");
      } finally {
        release();
      }
      expect(callsSince(service, before).filter(isStep3)).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a gitlink with the zero working ID opens the 005 submodule read on the submodule HEAD (decision 5)", SHELL, () =>
    withService({ name: "t021-gitlink", watchHints: false }, async (service) => {
      const repo = init("t021-gitlink");
      const [n1, n2] = nested(repo, "subn", [`${MARK}\n`, `${MARK}\nnew\n`]);
      g(join(repo, "subn"), ["checkout", "-q", n1!]);
      put(repo, { ".gitmodules": '[submodule "subn"]\n\tpath = subn\n\turl = ./subn\n' });
      g(repo, ["add", ".gitmodules"]);
      gitlink(repo, "subn", n1!);
      g(repo, ["commit", "-q", "--no-verify", "-m", "gitlink"]);
      const head = g(repo, ["rev-parse", "HEAD"]).toString("utf8").trim();
      g(join(repo, "subn"), ["checkout", "-q", n2!]);
      const o = await opened(service, repo);
      const viewId = crypto.randomUUID();
      const response = await service.request<Compared>("readCompareChanges", { viewId, left: { kind: "head" }, right: { kind: "working-tree" } }, { repositoryId: o.repositoryId, repositoryGeneration: o.generation });
      expect(response.state).toBe("succeeded");
      const record = response.result!.entries.find((e) => e.kind === "submodule");
      expect(record?.pathBytes).toBe(b64("subn"));
      const sub = await service.request<{ old: string | null; new: string | null }>("readSubmoduleChange", { source: { kind: "commit", viewId, oid: head, parent: 0, record: record!.fileId } }, { repositoryId: o.repositoryId, repositoryGeneration: o.generation });
      expect({ state: sub.state, old: sub.result?.old, new: sub.result?.new }).toEqual({ state: "succeeded", old: n1!, new: n2! });
    }),
    TIMEOUT_MS,
  );
});

describe("readCommitFile on comparison listings (contract Δ4)", () => {
  const WS: Record<string, string[]> = { all: [], eol: ["--ignore-space-at-eol"], change: ["-b"], "ignore-all": ["-w"] };
  const VIEWS = [...Object.keys(WS).map((whitespace) => ({ whitespace, context: 3, words: false })), { whitespace: "all", context: 1, words: false }];

  caseTest(TASK, "each view on a two-commit and a working-tree listing equals Git's own patch; the index stays", SHELL, () =>
    withService({ name: "t021-file", watchHints: false }, async (service) => {
      const repo = init("t021-file");
      const p = commit(repo, { "a.txt": lines(30, { 1: MARK, 10: "alpha beta", 20: "gamma delta" }) }, "P");
      const c = commit(repo, { "a.txt": lines(30, { 1: MARK, 5: "five", 10: "alpha  beta", 20: "gamma delta  " }) }, "C");
      put(repo, { "a.txt": lines(30, { 1: MARK, 5: "five", 10: "alpha  beta", 15: "fifteen", 20: "gamma delta", 25: "tail  " }) });
      const unchanged = watchIndex(repo);
      const o = await opened(service, repo);
      const commits = await listed(service, o, { kind: "commit", oid: p }, { kind: "commit", oid: c });
      for (const view of VIEWS) {
        const response = await readFile(service, o, commits.changesId, 0, view);
        const want = g(repo, [...READ, "diff-tree", ...PATCH, ...WS[view.whitespace]!, `-U${view.context}`, "-M", "-l1000", p, c, "--", "a.txt"]);
        expect({ view, state: response.state, patch: Buffer.from(response.result?.patch ?? "", "base64").toString("utf8") }).toEqual({ view, state: "succeeded", patch: want.toString("utf8") });
      }
      const working = await listed(service, o, { kind: "head" }, { kind: "working-tree" });
      expect(pathsOfEntries(working.entries)).toEqual(["a.txt"]);
      for (const view of VIEWS) {
        const response = await readFile(service, o, working.changesId, 0, view);
        const want = g(repo, [...READ, "diff-index", ...PATCH, ...WS[view.whitespace]!, `-U${view.context}`, "-M", "-l1000", c, "--", "a.txt"]);
        expect({ view, state: response.state, patch: Buffer.from(response.result?.patch ?? "", "base64").toString("utf8") }).toEqual({ view, state: "succeeded", patch: want.toString("utf8") });
      }
      const words = await readFile(service, o, working.changesId, 0, { whitespace: "all", context: 3, words: true });
      expect({ state: words.state, words: Array.isArray(words.result?.words) }).toEqual({ state: "succeeded", words: true });
      unchanged();
      expect(JSON.stringify(service.log()).includes(MARK)).toBe(false);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a file reverted after the working-tree listing gives REPOSITORY_CHANGED", SHELL, () =>
    withService({ name: "t021-reverted", watchHints: false }, async (service) => {
      const repo = init("t021-reverted");
      const head = commit(repo, { "x.txt": `${MARK}\nbase\n` }, "base");
      put(repo, { "x.txt": `${MARK}\nchanged\n` });
      const o = await opened(service, repo);
      const result = await listed(service, o, { kind: "commit", oid: head }, { kind: "working-tree" });
      expect(pathsOfEntries(result.entries)).toEqual(["x.txt"]);
      put(repo, { "x.txt": `${MARK}\nbase\n` });
      stale(repo, "x.txt");
      const response = await readFile(service, o, result.changesId, 0);
      expect({ state: response.state, code: response.code }).toEqual({ state: "failed", code: "REPOSITORY_CHANGED" });
    }),
    TIMEOUT_MS,
  );
});
