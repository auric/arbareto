// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T021: feature 014 contract Δ3 `readTree`, `readTreeFile`, and `readBlame` `BlameTreeFile` through the in-process service (plan.md D5, D8).
// Data-model §4 to §7. Spec FR-022 to FR-030, FR-037. The oracles are Git's own `ls-tree -z`, `cat-file --batch-check`, and `cat-file blob`.

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ReadBlameResult, ReadTreeFileResult, ReadTreeResult } from "../../src/contracts/envelope";
import { GIT_PROCESS_DEADLINE_MS, REPO_PATH_BYTES } from "../../src/contracts/limits";
import { repoPathRefusal } from "../../src/contracts/repo-path";
import { compareNames } from "../../src/contracts/tree-order";
import { blameNumstatArgs } from "../../src/git-service/commands";
import { OBJECT_MISSING_REMEDY } from "../../src/git-service/status";
import { printOrigin } from "../origin";
import { FIXTURE_ROOT, fixturePath, serviceEnv, useFixtureRoot } from "./fixture-root";
import { sha256 } from "./git-oracle";
import { buildHistory, buildPartialClone, buildPatchBounds, EMPTY_TREE, gitExit, gitVersion, runGit } from "./history-diff-fixtures";
import { fits, gitPath, load, waitFor } from "./history-view-harness";
import { shortDeadline } from "./hunk-harness";
import { caseTest, heldTimers, once, restoreHeldTimers, openService, RESPONSE_WAIT_MS, type Service, type ServiceResponse } from "./service-harness";
import { canary } from "./workbench-fixtures";

printOrigin("../../src/git-service/commit-tree.ts", import.meta.dir);
printOrigin("../../src/git-service/blame.ts", import.meta.dir);
printOrigin("../../src/git-service/session.ts", import.meta.dir);
printOrigin("../../src/git-service/commands.ts", import.meta.dir);
printOrigin("../../src/contracts/repo-path.ts", import.meta.dir);

useFixtureRoot();
afterEach(restoreHeldTimers);

const TASK = "T021";
const SHELL = ["shell-double"] as const;
const TIMEOUT_MS = 300_000;
const LARGE_TIMEOUT_MS = 20 * 60_000;
const READ2 = ["--no-lazy-fetch", "--no-optional-locks"];
const OFF = { ignoreWhitespace: false, detectMoves: false, detectCopies: false, ignoreList: true };
const IDENT_ENV = { GIT_AUTHOR_NAME: "F", GIT_AUTHOR_EMAIL: "f@x.invalid", GIT_COMMITTER_NAME: "F", GIT_COMMITTER_EMAIL: "f@x.invalid", GIT_AUTHOR_DATE: "1767225600 +0000", GIT_COMMITTER_DATE: "1767225600 +0000" };

type Call = { arguments: readonly string[]; input?: Uint8Array; limits?: { deadlineMs?: number }; operationId?: string; contextKind?: string };
interface Entry {
  record: number;
  kind: string;
  nameBytes: string;
}
interface Folder {
  folderId: string;
  pathBytes: string;
  entries: Entry[];
  completeness: { state: string; code?: string; reason?: string; shown?: number };
}
interface Tree {
  treeId: string;
  oid: string;
  folders: Folder[];
  revealed?: "absent" | { folderId: string; record?: number; state?: string };
  remedy?: { text: string };
  reason?: string;
}
interface TreeFile {
  commit: string;
  pathBytes: string;
  kind: string;
  content?: string;
  lines?: number;
  reason?: string;
  oid?: string;
  remedy?: { text: string };
}

const b64 = (bytes: Uint8Array | string) => Buffer.from(bytes).toString("base64");
const git = (repo: string, args: string[], options: { input?: Uint8Array; env?: Record<string, string | undefined> } = {}) => runGit(gitPath(), FIXTURE_ROOT, repo, args, options);
const text = (repo: string, args: string[]) => git(repo, args).toString("utf8");
const isLsTree = (c: Call) => c.arguments.includes("ls-tree");
const isSize = (c: Call) => c.arguments.includes("--batch-check");
const isBlob = (c: Call) => c.arguments.includes("cat-file") && c.arguments.includes("blob");
const isBlame = (c: Call) => c.arguments.includes("blame");

async function withService(name: string, body: (service: Service) => Promise<void>): Promise<void> {
  const service = await openService({ git: gitPath(), name, watchHints: false, environment: serviceEnv({ GIT_CONFIG_NOSYSTEM: "1" }) });
  try {
    await body(service);
  } finally {
    await service.dispose();
  }
}

interface Viewed {
  repositoryId: string;
  repositoryGeneration: number;
  viewId: string;
}
async function viewOf(service: Service, repo: string): Promise<Viewed> {
  const { repositoryId, generation } = await service.register(repo);
  const opened = await service.request<{ viewId: string }>("openHistory", { scope: "all" }, { repositoryId, repositoryGeneration: generation });
  await load(service, repositoryId, opened.result!.viewId, { end: true });
  return { repositoryId, repositoryGeneration: generation, viewId: opened.result!.viewId };
}

const envelope = (v: Viewed) => ({ repositoryId: v.repositoryId, repositoryGeneration: v.repositoryGeneration });
const readTree = (service: Service, v: Viewed, payload: object, generation = v.repositoryGeneration) =>
  service.request<Tree>("readTree", payload, { repositoryId: v.repositoryId, repositoryGeneration: generation });
const commitTree = (service: Service, v: Viewed, oid: string, reveal?: string) => readTree(service, v, { viewId: v.viewId, oid, ...(reveal === undefined ? {} : { reveal }) });
const readFile = (service: Service, v: Viewed, at: { treeId: string; folderId: string; record: number }, generation = v.repositoryGeneration) =>
  service.request<TreeFile>("readTreeFile", at, { repositoryId: v.repositoryId, repositoryGeneration: generation });
const readBlame = (service: Service, v: Viewed, source: object) => service.request<Record<string, unknown>>("readBlame", { source, options: OFF }, envelope(v));

// The entry `name` of `folder`, by its path text.
function entryAt(tree: Tree, folder: Folder, name: string): { treeId: string; folderId: string; record: number } {
  const e = folder.entries.find((x) => Buffer.from(x.nameBytes, "base64").equals(Buffer.from(name)));
  if (e === undefined) throw new Error(`${name} is not in the folder`);
  return { treeId: tree.treeId, folderId: folder.folderId, record: e.record };
}
const root = (tree: Tree) => tree.folders[0]!;

// Git's own `ls-tree -z` of `oid`, in Git order, as test entries.
function lsTreeOracle(repo: string, oid: string): { record: number; kind: string; name: Buffer }[] {
  const raw = git(repo, ["ls-tree", "-z", oid]);
  const kinds: Record<string, string> = { "040000 tree": "folder", "100644 blob": "file", "100755 blob": "executable", "120000 blob": "link", "160000 commit": "submodule" };
  const out: { record: number; kind: string; name: Buffer }[] = [];
  for (let at = 0; at < raw.length; ) {
    const end = raw.indexOf(0, at);
    const tab = raw.indexOf(9, at);
    const [mode, type] = raw.subarray(at, tab).toString("latin1").split(" ");
    out.push({ record: out.length, kind: kinds[`${mode} ${type}`]!, name: raw.subarray(tab + 1, end) });
    at = end + 1;
  }
  return out;
}
const folderFirst = (kind: string) => kind === "folder" || kind === "submodule";
function expectListing(folder: Folder, oracle: { record: number; kind: string; name: Buffer }[], where: object): void {
  const sorted = oracle.toSorted((a, b) => Number(folderFirst(b.kind)) - Number(folderFirst(a.kind)) || compareNames(a.name, b.name));
  expect({ ...where, entries: folder.entries }).toEqual({ ...where, entries: sorted.map((e) => ({ record: e.record, kind: e.kind, nameBytes: b64(e.name) })) });
  expect({ ...where, completeness: folder.completeness }).toEqual({ ...where, completeness: { state: "complete" } });
}

// ---- Fixtures (built by Git plumbing, never by `src/git-service/`) ----

type FiFile = { mode: "100644" | "100755" | "120000"; data: string | Uint8Array } | { mode: "160000"; oid: string };
// One fast-import commit per step on `refs/heads/<label>`. Each step starts from the previous one.
function importSteps(name: string, steps: { label: string; files: Record<string, FiFile> }[], config: [string, string][] = []): { repo: string; oids: Record<string, string> } {
  const repo = fixturePath(`${name}/repo`);
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  for (const [k, value] of [["core.autocrlf", "false"], ["core.symlinks", "false"], ...config] as const) git(repo, ["config", k, value]);
  const parts: Buffer[] = [];
  steps.forEach((s, i) => {
    const time = 1_767_225_600 + i * 60;
    const message = Buffer.from(`${s.label}\n`);
    parts.push(Buffer.from(`commit refs/heads/main\nmark :${i + 1}\ncommitter F <f@x.invalid> ${time} +0000\ndata ${message.length}\n`), message);
    if (i > 0) parts.push(Buffer.from(`from :${i}\n`));
    for (const [path, f] of Object.entries(s.files)) {
      if (f.mode === "160000") parts.push(Buffer.from(`M 160000 ${f.oid} ${path}\n`));
      else {
        const data = Buffer.from(f.data);
        parts.push(Buffer.from(`M ${f.mode} inline ${path}\ndata ${data.length}\n`), data, Buffer.from("\n"));
      }
    }
    parts.push(Buffer.from("\n"));
  });
  const marks = join(repo, ".git", "t021-marks");
  git(repo, ["fast-import", "--quiet", `--export-marks=${marks}`], { input: Buffer.concat(parts) });
  const byMark = new Map(readFileSync(marks, "utf8").trim().split("\n").map((l) => [Number(l.slice(1, l.indexOf(" "))), l.slice(l.indexOf(" ") + 1)] as const));
  rmSync(marks);
  return { repo, oids: Object.fromEntries(steps.map((s, i) => [s.label, byMark.get(i + 1)!])) };
}

const file = (data: string | Uint8Array, mode: "100644" | "100755" | "120000" = "100644"): FiFile => ({ mode, data });
const deep = (n: number) => Array.from({ length: n }, () => "d").join("/");

// The kinds, a nested path, a 64-folder chain, a link, a submodule, and a binary file.
function buildKinds(name: string) {
  return importSteps(name, [
    {
      label: "tip",
      files: {
        "a.txt": file("alpha\nbeta\n"),
        "run.sh": file("echo run\n", "100755"),
        lnk: file("a.txt", "120000"),
        lib: { mode: "160000", oid: "1".repeat(40) },
        "bin.dat": file(Uint8Array.from([0, 1, 2, 0, 0xff, 0x0a])),
        "Zeta/b.txt": file("b\n"),
        "alpha/x/y.txt": file("deep\n"),
        "B.txt": file("upper\n"),
        [`${deep(64)}/f.txt`]: file("bottom\n"),
      },
    },
  ]);
}

// Loose objects only: a root with folder `d` (one file) and `top.txt`. Each object path is known, so a test can remove one object.
function buildLoose(name: string): { repo: string; commit: string; folder: string; blob: string } {
  const repo = fixturePath(`${name}/repo`);
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  const hash = (data: string) => git(repo, ["hash-object", "-w", "--stdin"], { input: Buffer.from(data) }).toString().trim();
  const inner = hash("inner\n");
  const top = hash("top\n");
  const folder = git(repo, ["mktree", "-z"], { input: Buffer.from(`100644 blob ${inner}\tin.txt\0`) }).toString().trim();
  const tree = git(repo, ["mktree", "-z"], { input: Buffer.from(`040000 tree ${folder}\td\x00100644 blob ${top}\ttop.txt\0`) }).toString().trim();
  const commit = git(repo, ["commit-tree", tree, "-m", "loose"], { env: IDENT_ENV }).toString().trim();
  git(repo, ["update-ref", "refs/heads/main", commit]);
  return { repo, commit, folder, blob: top };
}
const removeLoose = (repo: string, oid: string) => rmSync(join(repo, ".git", "objects", oid.slice(0, 2), oid.slice(2)));
// git-cat-file(1) `-e`: exit 0 only when the object exists. `--no-lazy-fetch` keeps the check itself from a fetch.
const stillMissing = (repo: string, oid: string) => {
  const { exitCode } = gitExit(gitPath(), FIXTURE_ROOT, repo, ["--no-lazy-fetch", "cat-file", "-e", oid]);
  if (exitCode === null) throw new Error(`git cat-file -e ${oid} ended without an exit code`);
  return exitCode !== 0;
};

// Plan.md D5 bound fixtures: one root commit per branch, built with `git mktree -z`. Every entry names one empty blob.
let largeRepo: { repo: string; oids: Record<string, string> } | null = null;
function buildLarge(): { repo: string; oids: Record<string, string> } {
  if (largeRepo !== null) return largeRepo;
  const repo = fixturePath("t021-large/repo");
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  const blob = git(repo, ["hash-object", "-w", "--stdin"], { input: new Uint8Array() }).toString().trim();
  const names = (count: number, bytes: number) => Array.from({ length: count }, (_, i) => `f${String(i).padStart(6, "0")}`.padEnd(bytes, "x"));
  const mktree = (lines: string[]) => git(repo, ["mktree", "-z"], { input: Buffer.from(lines.map((l) => `${l}\0`).join("")) }).toString().trim();
  const blobs = (count: number, bytes: number) => mktree(names(count, bytes).map((n) => `100644 blob ${blob}\t${n}`));
  const below = (tree: string) => mktree([`040000 tree ${tree}\td`]);
  const trees: Record<string, string> = {
    // 100,000 entries with 21-byte names: the result fits (plan.md D5).
    root100k: blobs(100_000, 21),
    sub99999: below(blobs(99_999, 21)),
    sub100k: below(blobs(100_000, 21)),
    root100001: blobs(100_001, 21),
    // Fewer than 100,000 entries and more than 32 MiB of listing output.
    rootBytes: blobs(99_000, 300),
    // 100,000 entries with 40-byte names: the encoded result exceeds 8 MiB.
    rootResult: blobs(100_000, 40),
  };
  const oids: Record<string, string> = {};
  for (const [label, tree] of Object.entries(trees)) {
    oids[label] = git(repo, ["commit-tree", tree, "-m", label], { env: IDENT_ENV }).toString().trim();
    git(repo, ["update-ref", `refs/heads/${label}`, oids[label]!]);
  }
  git(repo, ["symbolic-ref", "HEAD", "refs/heads/root100k"]);
  largeRepo = { repo, oids };
  return largeRepo;
}

const calls = (service: Service, from: number) => (service.runner.calls as Call[]).slice(from);
// The Git processes of a read step. A failed outcome also starts the 001 re-read (`rev-parse`), which reads no tree object.
const STEP_COMMANDS = ["ls-tree", "cat-file", "diff", "blame", "hash-object", "config"];
const steps = (service: Service, from: number) => calls(service, from).filter((c) => STEP_COMMANDS.some((s) => c.arguments.includes(s)));

// ---- Fact gate (T021): both probes use only Git and the existing 005 blame source ----

describe("fact gate", () => {
  caseTest(TASK, "OBSERVATION T021: the binary step reads attributes from the work tree, the index, or the commit", SHELL, async () => {
    const version = gitVersion(gitPath());
    const observed: Record<string, boolean> = {};
    for (const source of ["none", "worktree", "index", "commit"] as const) {
      const { repo, oids } = importSteps(`t021-attr-${source}`, [{ label: "tip", files: { "p.txt": file("plain text\n"), ...(source === "commit" ? { ".gitattributes": file("p.txt binary\n") } : {}) } }]);
      git(repo, ["reset", "-q", "--hard", oids.tip!]);
      const attributes = join(repo, ".gitattributes");
      if (source === "worktree") writeFileSync(attributes, "p.txt binary\n");
      if (source === "index") {
        writeFileSync(attributes, "p.txt binary\n");
        git(repo, ["add", ".gitattributes"]);
        rmSync(attributes);
      }
      if (source === "commit") {
        git(repo, ["rm", "-q", "--cached", ".gitattributes"]);
        rmSync(attributes);
      }
      const out = gitExit(gitPath(), FIXTURE_ROOT, repo, blameNumstatArgs(EMPTY_TREE.sha1, oids.tip!, "sha1", "p.txt"));
      expect(out.exitCode).toBe(0);
      observed[source] = out.stdout.toString("latin1").startsWith("-\t-\t");
      console.log(`OBSERVATION T021: binary step attribute source=${source} binary=${observed[source]} git=${version} os=${process.platform}`);
    }
    // Research R7 finding (a): only the work-tree `.gitattributes` makes the file binary.
    expect(observed).toEqual({ none: false, worktree: true, index: false, commit: false });
  });

  caseTest(TASK, "OBSERVATION T021: the existing 005 readBlame on a link at a commit", SHELL, () =>
    withService("t021-link-probe", async (service) => {
      const built = buildHistory(gitPath(), "t021-link-probe");
      const v = await viewOf(service, built.repo);
      const changes = await service.request<{ changesId: string; files: { fileId: number; pathBytes: string; kind: string }[] }>("readCommitChanges", { viewId: v.viewId, oid: built.oids.normal!, parent: 0 }, envelope(v));
      const link = changes.result!.files.find((f) => f.pathBytes === b64("lnk"))!;
      expect(link.kind).toBe("link");
      const r = await readBlame(service, v, { changesId: changes.result!.changesId, fileId: link.fileId });
      fits(ReadBlameResult, r.result);
      const content = typeof r.result?.content === "string" ? Buffer.from(r.result.content, "base64").toString() : null;
      console.log(`OBSERVATION T021: 005 readBlame on a link state=${r.state} code=${r.code ?? "none"} reason=${(r.result?.reason as string | undefined) ?? "none"} content=${JSON.stringify(content)} git=${gitVersion(gitPath())} os=${process.platform}`);
      expect(r.state).toBeDefined();
    }),
  TIMEOUT_MS);
});

// ---- The shared reveal check (data-model §1 and §5) ----

describe("repoPathRefusal (data-model §1, §5)", () => {
  test("the form rules give path, the byte bound gives length, and a valid path gives null", () => {
    for (const bad of ["", "a//b", ".", "a/./b", "..", "a/../b", "/a", "a/", "a\0b", "\uD800", "a/\uDC00b"]) expect({ bad, r: repoPathRefusal(bad) }).toEqual({ bad, r: "path" });
    expect(repoPathRefusal("x".repeat(REPO_PATH_BYTES))).toBeNull();
    expect(repoPathRefusal("x".repeat(REPO_PATH_BYTES + 1))).toBe("length");
    // A 2-byte character crosses the bound by bytes, not by UTF-16 units.
    expect(repoPathRefusal(`${"x".repeat(REPO_PATH_BYTES - 1)}é`)).toBe("length");
    for (const good of ["a", "a/b.txt", "é/ü.txt", ".a/..b/...c"]) expect({ good, r: repoPathRefusal(good) }).toEqual({ good, r: null });
  });
});

// ---- readTree ----

describe("readTree listings (FR-023)", () => {
  caseTest(TASK, "each root and folder listing equals ls-tree -z, folders first then compareNames; the argv is exact; the root commit lists its tree", SHELL, () =>
    withService("t021-listing", async (service) => {
      const built = buildKinds("t021-listing");
      const v = await viewOf(service, built.repo);
      const from = service.runner.calls.length;
      const r = await commitTree(service, v, built.oids.tip!);
      fits(ReadTreeResult, r.result);
      expect(r.state).toBe("succeeded");
      const tree = r.result!;
      expect({ oid: tree.oid, folders: tree.folders.length, revealed: "revealed" in tree }).toEqual({ oid: built.oids.tip!, folders: 1, revealed: false });
      expectListing(root(tree), lsTreeOracle(built.repo, built.oids.tip!), { folder: "root" });
      for (const name of ["Zeta", "alpha"]) {
        const at = entryAt(tree, root(tree), name);
        const sub = await readTree(service, v, at);
        fits(ReadTreeResult, sub.result);
        expect(sub.result!.folders.length).toBe(1);
        expect(Buffer.from(sub.result!.folders[0]!.pathBytes, "base64").toString()).toBe(name);
        expectListing(sub.result!.folders[0]!, lsTreeOracle(built.repo, `${built.oids.tip}:${name}`), { folder: name });
      }
      const lists = calls(service, from).filter(isLsTree);
      expect(lists.length).toBe(3);
      expect(lists[0]!.arguments).toEqual([...READ2, "ls-tree", "-z", built.oids.tip!]);
      for (const c of lists) {
        expect(c.arguments).not.toContain("-l");
        expect(c.arguments).not.toContain("--literal-pathspecs");
        expect(c.arguments.slice(0, 4)).toEqual([...READ2, "ls-tree", "-z"]);
        expect(c.arguments.length).toBe(5);
      }
      // Lazy loading: the folder listing names the tree OID of the parent record.
      expect(lists[1]!.arguments[4]).toBe(text(built.repo, ["rev-parse", `${built.oids.tip}:Zeta`]).trim());
    }),
  TIMEOUT_MS);

  caseTest(TASK, "an unknown mode, an unknown mode and type pair, a / in a name, and a record in another form give MALFORMED_GIT_OUTPUT", SHELL, () =>
    withService("t021-malformed", async (service) => {
      const built = buildKinds("t021-malformed");
      const v = await viewOf(service, built.repo);
      const blob = text(built.repo, ["rev-parse", `${built.oids.tip}:a.txt`]).trim();
      for (const record of [`100600 blob ${blob}\tx`, `100644 tree ${blob}\tx`, `100644 blob ${blob}\ta/b`, `100644 blob ${blob} x`, `100644 blob ${blob}\t`]) {
        service.runner.inject.stdout = (call) => (call.arguments.includes("ls-tree") ? Buffer.from(`${record}\0`) : undefined);
        const r = await commitTree(service, v, built.oids.tip!);
        service.runner.inject.stdout = undefined;
        expect({ record, code: r.code }).toEqual({ record, code: "MALFORMED_GIT_OUTPUT" });
      }
    }),
  TIMEOUT_MS);
});

describe("reveal (FR-024, FR-025, data-model §5)", () => {
  caseTest(TASK, "T on a file, a folder, and a submodule reveals it with at most depth + 1 listings; a missing path gives absent", SHELL, () =>
    withService("t021-reveal", async (service) => {
      const built = buildKinds("t021-reveal");
      const v = await viewOf(service, built.repo);
      const cases: [reveal: string, listings: number][] = [
        ["alpha/x/y.txt", 3],
        ["alpha/x", 3],
        ["lib", 1],
        ["a.txt", 1],
        [`${deep(64)}`, 65],
      ];
      for (const [reveal, listings] of cases) {
        const from = service.runner.calls.length;
        const r = await commitTree(service, v, built.oids.tip!, reveal);
        fits(ReadTreeResult, r.result);
        const tree = r.result!;
        const parts = reveal.split("/");
        const parent = tree.folders.find((f) => Buffer.from(f.pathBytes, "base64").toString() === parts.slice(0, -1).join("/"))!;
        const expected = entryAt(tree, parent, parts.at(-1)!);
        expect({ reveal, state: r.state, revealed: tree.revealed, listings: calls(service, from).filter(isLsTree).length }).toEqual({ reveal, state: "succeeded", revealed: { folderId: expected.folderId, record: expected.record }, listings });
        expect(calls(service, from).filter(isLsTree).length).toBeLessThanOrEqual(parts.length + 1);
      }
      for (const reveal of ["missing.txt", "alpha/missing", "a.txt/below", "lib/inside", "alpha/x/y.txt/z"]) {
        const r = await commitTree(service, v, built.oids.tip!, reveal);
        fits(ReadTreeResult, r.result);
        expect({ reveal, state: r.state, revealed: r.result!.revealed }).toEqual({ reveal, state: "succeeded", revealed: "absent" });
      }
    }),
  TIMEOUT_MS);

  caseTest(TASK, "a bad reveal gives INVALID_REQUEST with zero Git processes; depth 64 passes; depth 65 gives FILE_TREE_REVEAL_DEPTH with no Git process", SHELL, () =>
    withService("t021-reveal-input", async (service) => {
      const built = buildKinds("t021-reveal-input");
      const v = await viewOf(service, built.repo);
      const from = service.runner.calls.length;
      const bad = ["", "a//b", "./a", "a/.", "../a", "a/..", "/a", "a/", "a\0b", "a\uD800", "x".repeat(REPO_PATH_BYTES + 1), `${deep(63)}/../x`];
      for (const reveal of bad) {
        const r = await commitTree(service, v, built.oids.tip!, reveal);
        expect({ reveal: reveal.slice(0, 20), code: r.code }).toEqual({ reveal: reveal.slice(0, 20), code: "INVALID_REQUEST" });
      }
      const deeper = await commitTree(service, v, built.oids.tip!, deep(65));
      fits(ReadTreeResult, deeper.result);
      expect({ state: deeper.state, code: deeper.code, result: deeper.result }).toEqual({ state: "failed", code: "OUTPUT_LIMIT", result: { reason: "FILE_TREE_REVEAL_DEPTH" } as Tree });
      expect(calls(service, from)).toEqual([]);
      const at64 = await commitTree(service, v, built.oids.tip!, `${deep(63)}/missing`);
      expect({ state: at64.state, revealed: at64.result!.revealed }).toEqual({ state: "succeeded", revealed: "absent" });
    }),
  TIMEOUT_MS);
});

describe("bounds (plan.md D5, data-model §4.1)", () => {
  const limited = (reason: string) => ({ state: "limited", code: "OUTPUT_LIMIT", reason, shown: 0 });

  caseTest(TASK, "a root of 100,000 entries with 21-byte names fits; a subfolder of 99,999 entries below a root of one entry fits", SHELL, () =>
    withService("t021-fit", async (service) => {
      const { repo, oids } = buildLarge();
      const v = await viewOf(service, repo);
      const r = await commitTree(service, v, oids.root100k!);
      fits(ReadTreeResult, r.result);
      expect({ state: r.state, entries: root(r.result!).entries.length, completeness: root(r.result!).completeness }).toEqual({ state: "succeeded", entries: 100_000, completeness: { state: "complete" } });
      const sub = await commitTree(service, v, oids.sub99999!, "d");
      fits(ReadTreeResult, sub.result);
      expect({ state: sub.state, folders: sub.result!.folders.map((f) => [f.entries.length, f.completeness.state]) }).toEqual({ state: "succeeded", folders: [[1, "complete"], [99_999, "complete"]] });
    }),
  LARGE_TIMEOUT_MS);

  caseTest(TASK, "the bound order: 100,000 below one entry gives FILE_TREE_RETAINED_RECORDS, 100,001 gives STATUS_LISTING_RECORDS, 32 MiB gives STATUS_LISTING_BYTES, 8 MiB gives COMMIT_CHANGES_RESULT_BYTES", SHELL, () =>
    withService("t021-bounds", async (service) => {
      const { repo, oids } = buildLarge();
      const v = await viewOf(service, repo);
      // A subfolder through a folder request and through a reveal that stops there.
      const top = (await commitTree(service, v, oids.sub100k!)).result!;
      const sub = await readTree(service, v, entryAt(top, root(top), "d"));
      fits(ReadTreeResult, sub.result);
      expect({ state: sub.state, code: sub.code, folder: { entries: sub.result!.folders[0]!.entries, completeness: sub.result!.folders[0]!.completeness } }).toEqual({ state: "limited", code: "OUTPUT_LIMIT", folder: { entries: [], completeness: limited("FILE_TREE_RETAINED_RECORDS") } });
      const through = await commitTree(service, v, oids.sub100k!, `d/${"f000001".padEnd(21, "x")}`);
      fits(ReadTreeResult, through.result);
      const stopped = through.result!.folders[1]!;
      expect({ completeness: stopped.completeness, revealed: through.result!.revealed }).toEqual({ completeness: limited("FILE_TREE_RETAINED_RECORDS"), revealed: { state: "limited", folderId: stopped.folderId } });
      for (const [label, reason] of [["root100001", "STATUS_LISTING_RECORDS"], ["rootBytes", "STATUS_LISTING_BYTES"], ["rootResult", "COMMIT_CHANGES_RESULT_BYTES"]] as const) {
        // A reveal through a limited root stops at the root.
        const r = await commitTree(service, v, oids[label]!, "f000001/x");
        fits(ReadTreeResult, r.result);
        expect({ label, state: r.state, folders: r.result!.folders.length, completeness: root(r.result!).completeness, entries: root(r.result!).entries.length, revealed: r.result!.revealed }).toEqual({
          label,
          state: "limited",
          folders: 1,
          completeness: limited(reason),
          entries: 0,
          revealed: { state: "limited", folderId: root(r.result!).folderId },
        });
      }
    }),
  LARGE_TIMEOUT_MS);
});

describe("generation and lifetime (contract Δ8)", () => {
  caseTest(TASK, "REPOSITORY_CHANGED only for readTree {viewId, oid}; UNKNOWN_TARGET for a commit outside the view, a released view, and a dropped treeId", SHELL, () =>
    withService("t021-lifetime", async (service) => {
      const built = buildKinds("t021-lifetime");
      const v = await viewOf(service, built.repo);
      const from = service.runner.calls.length;
      expect((await readTree(service, v, { viewId: v.viewId, oid: built.oids.tip! }, v.repositoryGeneration + 1)).code).toBe("REPOSITORY_CHANGED");
      expect((await commitTree(service, v, "f".repeat(40))).code).toBe("UNKNOWN_TARGET");
      expect(calls(service, from)).toEqual([]);
      const first = (await commitTree(service, v, built.oids.tip!)).result!;
      const fileAt = entryAt(first, root(first), "a.txt");
      const folderAt = entryAt(first, root(first), "alpha");
      // A retained tree checks no generation.
      expect((await readTree(service, v, folderAt, v.repositoryGeneration + 1)).state).toBe("succeeded");
      expect((await readFile(service, v, fileAt, v.repositoryGeneration + 1)).state).toBe("succeeded");
      const blamed = await service.request("readBlame", { source: fileAt, options: OFF }, { repositoryId: v.repositoryId, repositoryGeneration: v.repositoryGeneration + 1 });
      expect(blamed.state).toBe("succeeded");
      // A record that is not a folder, and a folder record for the file read.
      expect((await readTree(service, v, fileAt)).code).toBe("UNKNOWN_TARGET");
      expect((await readFile(service, v, folderAt)).code).toBe("UNKNOWN_TARGET");
      // A new tree of the view drops the old one.
      await commitTree(service, v, built.oids.tip!);
      for (const r of [await readTree(service, v, folderAt), await readFile(service, v, fileAt), await readBlame(service, v, fileAt)]) expect(r.code).toBe("UNKNOWN_TARGET");
      // A view release drops the tree of that view.
      const second = (await commitTree(service, v, built.oids.tip!)).result!;
      await service.request("closeHistory", { viewId: v.viewId }, { repositoryId: v.repositoryId });
      expect((await readFile(service, v, entryAt(second, root(second), "a.txt"))).code).toBe("UNKNOWN_TARGET");
      expect((await commitTree(service, v, built.oids.tip!)).code).toBe("UNKNOWN_TARGET");
    }),
  TIMEOUT_MS);
});

// ---- readTreeFile ----

describe("readTreeFile (FR-026, data-model §6)", () => {
  caseTest(TASK, "content equals cat-file blob by SHA-256; the size equals cat-file --batch-check; a link shows its target; a submodule reads nothing", SHELL, () =>
    withService("t021-content", async (service) => {
      const built = buildKinds("t021-content");
      const v = await viewOf(service, built.repo);
      const tree = (await commitTree(service, v, built.oids.tip!)).result!;
      for (const name of ["a.txt", "run.sh", "lnk", "B.txt"]) {
        const from = service.runner.calls.length;
        const r = await readFile(service, v, entryAt(tree, root(tree), name));
        fits(ReadTreeFileResult, r.result);
        const stored = git(built.repo, ["cat-file", "blob", `${built.oids.tip}:${name}`]);
        const oid = text(built.repo, ["rev-parse", `${built.oids.tip}:${name}`]).trim();
        const content = Buffer.from(r.result!.content!, "base64");
        expect({ name, state: r.state, commit: r.result!.commit, path: r.result!.pathBytes, sha: sha256(content) }).toEqual({ name, state: "succeeded", commit: built.oids.tip!, path: b64(name), sha: sha256(stored) });
        const size = calls(service, from).filter(isSize);
        expect(size.map((c) => [...c.arguments])).toEqual([[...READ2, "cat-file", "--batch-check"]]);
        expect(Buffer.from(size[0]!.input!).toString()).toBe(`${oid}\n`);
        expect(git(built.repo, ["cat-file", "--batch-check"], { input: Buffer.from(`${oid}\n`) }).toString()).toBe(`${oid} blob ${content.length}\n`);
        expect(calls(service, from).filter(isBlob).map((c) => [...c.arguments])).toEqual([[...READ2, "cat-file", "blob", oid]]);
        // A link skips the binary step.
        expect({ name, numstat: calls(service, from).some((c) => c.arguments.includes("--numstat")) }).toEqual({ name, numstat: name !== "lnk" });
      }
      expect(Buffer.from((await readFile(service, v, entryAt(tree, root(tree), "lnk"))).result!.content!, "base64").toString()).toBe("a.txt");
      const from = service.runner.calls.length;
      const sub = await readFile(service, v, entryAt(tree, root(tree), "lib"));
      fits(ReadTreeFileResult, sub.result);
      expect({ state: sub.state, result: sub.result }).toEqual({ state: "succeeded", result: { commit: built.oids.tip!, pathBytes: b64("lib"), kind: "submodule", reason: "submodule", oid: "1".repeat(40) } });
      const binary = await readFile(service, v, entryAt(tree, root(tree), "bin.dat"));
      expect(binary.result!.reason).toBe("binary");
      expect(calls(service, from).filter(isBlob)).toEqual([]);
    }),
  TIMEOUT_MS);

  caseTest(TASK, "the 4 MiB size refuses with no content read, and the line bound gives lines", SHELL, () =>
    withService("t021-file-bounds", async (service) => {
      const bounds = buildPatchBounds(gitPath(), "t021-file-bounds");
      const v = await viewOf(service, bounds.repo);
      for (const [label, path, reason] of [["bytes", "wide.txt", "size"], ["hugelines", "huge-lines.txt", "lines"]] as const) {
        const tree = (await commitTree(service, v, bounds.oids[label]!)).result!;
        const from = service.runner.calls.length;
        const r = await readFile(service, v, entryAt(tree, root(tree), path));
        fits(ReadTreeFileResult, r.result);
        expect({ label, state: r.state, reason: r.result!.reason, content: r.result!.content }).toEqual({ label, state: "succeeded", reason, content: undefined });
        if (reason === "size") expect(calls(service, from).filter(isBlob)).toEqual([]);
      }
    }),
  TIMEOUT_MS);

  caseTest(TASK, "stored bytes: no smudge filter runs, and autocrlf, ident, and working-tree-encoding change nothing; the binary attribute follows Git's own numstat", SHELL, () =>
    withService("t021-stored", async (service) => {
      const marker = canary(fixturePath("t021-stored"), "smudge");
      const attrs = "* filter=canary\nident.txt ident\nenc.txt working-tree-encoding=UTF-16LE\nmarked.txt binary\n";
      const built = importSteps("t021-stored", [{ label: "tip", files: { ".gitattributes": file(attrs), "crlf.txt": file("one\ntwo\n"), "ident.txt": file("$Id$\n"), "enc.txt": file("é\n"), "marked.txt": file("text\n") } }], [["core.autocrlf", "true"]]);
      writeFileSync(join(built.repo, ".gitattributes"), attrs);
      const v = await viewOf(service, built.repo);
      // The filter program comes after the view opens: the History view read is gated, and the tree reads are not.
      git(built.repo, ["config", "filter.canary.smudge", marker.command]);
      git(built.repo, ["config", "filter.canary.clean", "cat"]);
      const listed = await commitTree(service, v, built.oids.tip!);
      expect({ state: listed.state, code: listed.code }).toEqual({ state: "succeeded", code: undefined });
      const tree = listed.result!;
      for (const name of ["crlf.txt", "ident.txt", "enc.txt"]) {
        const r = await readFile(service, v, entryAt(tree, root(tree), name));
        expect({ name, content: r.result!.content }).toEqual({ name, content: b64(git(built.repo, ["cat-file", "blob", `${built.oids.tip}:${name}`])) });
      }
      const marked = await readFile(service, v, entryAt(tree, root(tree), "marked.txt"));
      const numstat = gitExit(gitPath(), FIXTURE_ROOT, built.repo, blameNumstatArgs(EMPTY_TREE.sha1, built.oids.tip!, "sha1", "marked.txt")).stdout.toString("latin1");
      expect({ reason: marked.result!.reason ?? null }).toEqual({ reason: numstat.startsWith("-\t-\t") ? "binary" : null });
      expect(existsSync(marker.log)).toBe(false);
      // The canary is live: Git's own filtered read runs it.
      gitExit(gitPath(), FIXTURE_ROOT, built.repo, ["cat-file", "--filters", `${built.oids.tip}:crlf.txt`]);
      expect(existsSync(marker.log)).toBe(true);
    }),
  TIMEOUT_MS);

  caseTest(TASK, "a non-UTF-8 entry path gives readTreeFile reason path and BlameTreeFile BLAME_UNAVAILABLE path, each with no Git process", SHELL, () =>
    withService("t021-bad-path", async (service) => {
      const repo = fixturePath("t021-bad-path/repo");
      rmSync(repo, { recursive: true, force: true });
      mkdirSync(repo, { recursive: true });
      git(repo, ["init", "-q", "-b", "main"]);
      const stream = Buffer.concat([Buffer.from("commit refs/heads/main\ncommitter F <f@x.invalid> 1767225600 +0000\ndata 2\nc1\nM 100644 inline bad"), Buffer.from([0xff]), Buffer.from(".txt\ndata 2\nx\n\n")]);
      runGit(gitPath(), FIXTURE_ROOT, repo, ["fast-import", "--quiet"], { input: stream });
      const v = await viewOf(service, repo);
      const tree = (await commitTree(service, v, text(repo, ["rev-parse", "main"]).trim())).result!;
      const at = { treeId: tree.treeId, folderId: root(tree).folderId, record: 0 };
      const from = service.runner.calls.length;
      const r = await readFile(service, v, at);
      fits(ReadTreeFileResult, r.result);
      expect({ state: r.state, reason: r.result!.reason }).toEqual({ state: "succeeded", reason: "path" });
      const blamed = await readBlame(service, v, at);
      fits(ReadBlameResult, blamed.result);
      expect({ state: blamed.state, code: blamed.code, result: blamed.result }).toEqual({ state: "failed", code: "BLAME_UNAVAILABLE", result: { reason: "path" } });
      expect(steps(service, from)).toEqual([]);
    }),
  TIMEOUT_MS);
});

// ---- Missing objects (001 §7, contract Δ3) ----

describe("missing objects", () => {
  caseTest(TASK, "blobless clone: the listing shows; a missing blob gives OBJECT_MISSING with no cat-file blob, also for BlameTreeFile with no ls-tree -l", SHELL, () =>
    withService("t021-blobless", async (service) => {
      const source = buildHistory(gitPath(), "t021-blobless-source");
      const repo = buildPartialClone(gitPath(), source, "t021-blobless");
      const v = await viewOf(service, repo);
      const tree = await commitTree(service, v, source.oids.root!);
      fits(ReadTreeResult, tree.result);
      expect(tree.state).toBe("succeeded");
      expectListing(root(tree.result!), lsTreeOracle(source.repo, source.oids.root!), { clone: "blob:none" });
      const at = entryAt(tree.result!, root(tree.result!), "a.txt");
      const from = service.runner.calls.length;
      const r = await readFile(service, v, at);
      fits(ReadTreeFileResult, r.result);
      expect({ state: r.state, code: r.code, result: r.result }).toEqual({ state: "failed", code: "OBJECT_MISSING", result: { remedy: { text: OBJECT_MISSING_REMEDY } } as TreeFile });
      const blamed = await readBlame(service, v, at);
      fits(ReadBlameResult, blamed.result);
      expect({ state: blamed.state, code: blamed.code, result: blamed.result }).toEqual({ state: "failed", code: "OBJECT_MISSING", result: { remedy: { text: OBJECT_MISSING_REMEDY } } });
      expect(calls(service, from).filter(isBlob)).toEqual([]);
      expect(calls(service, from).filter((c) => isLsTree(c) && c.arguments.includes("-l"))).toEqual([]);
      expect((service.runner.calls as Call[]).filter((c) => c.contextKind === "registeredOperation").every((c) => c.arguments[0] === "--no-lazy-fetch")).toBe(true);
      // No fetch: the blob is still absent from the clone, and no call names `fetch`.
      expect(stillMissing(repo, text(source.repo, ["rev-parse", `${source.oids.root}:a.txt`]).trim())).toBe(true);
      expect((service.runner.calls as Call[]).filter((c) => c.arguments.includes("fetch"))).toEqual([]);
    }),
  TIMEOUT_MS);

  caseTest(TASK, "treeless clone: readTree of an old commit gives OBJECT_MISSING with the remedy and fetches nothing", SHELL, () =>
    withService("t021-treeless", async (service) => {
      const source = buildHistory(gitPath(), "t021-treeless-source");
      const repo = buildPartialClone(gitPath(), source, "t021-treeless", "tree:0");
      const v = await viewOf(service, repo);
      const r = await commitTree(service, v, source.oids.root!);
      fits(ReadTreeResult, r.result);
      expect({ state: r.state, code: r.code, result: r.result }).toEqual({ state: "failed", code: "OBJECT_MISSING", result: { remedy: { text: OBJECT_MISSING_REMEDY } } as Tree });
      expect((service.runner.calls as Call[]).filter((c) => c.contextKind === "registeredOperation").every((c) => c.arguments[0] === "--no-lazy-fetch")).toBe(true);
      // No fetch: the root tree is still absent from the clone, and no call names `fetch`.
      expect(stillMissing(repo, text(source.repo, ["rev-parse", `${source.oids.root}^{tree}`]).trim())).toBe(true);
      expect((service.runner.calls as Call[]).filter((c) => c.arguments.includes("fetch"))).toEqual([]);
    }),
  TIMEOUT_MS);

  caseTest(TASK, "without a promisor remote: a removed tree gives GIT_FAILED from the ls-tree exit; a removed blob gives GIT_FAILED from the missing line, with no cat-file blob", SHELL, () =>
    withService("t021-no-promisor", async (service) => {
      const loose = buildLoose("t021-no-promisor");
      const v = await viewOf(service, loose.repo);
      const tree = (await commitTree(service, v, loose.commit)).result!;
      removeLoose(loose.repo, loose.folder);
      removeLoose(loose.repo, loose.blob);
      const folder = await readTree(service, v, entryAt(tree, root(tree), "d"));
      expect({ state: folder.state, code: folder.code }).toEqual({ state: "failed", code: "GIT_FAILED" });
      const lists = (service.runner.calls as Call[]).filter(isLsTree);
      expect((lists.at(-1) as { exit?: { exitCode: number | null } }).exit?.exitCode).toBeGreaterThan(0);
      const at = entryAt(tree, root(tree), "top.txt");
      const from = service.runner.calls.length;
      for (const r of [await readFile(service, v, at), await readBlame(service, v, at)]) expect({ state: r.state, code: r.code }).toEqual({ state: "failed", code: "GIT_FAILED" });
      expect(calls(service, from).filter(isSize).length).toBe(2);
      expect(calls(service, from).filter(isBlob)).toEqual([]);
    }),
  TIMEOUT_MS);
});

// ---- Blame from the tree (data-model §7) ----

describe("BlameTreeFile (FR-027)", () => {
  caseTest(TASK, "BlameTreeFile equals the 005 blame of the same commit and path, and runs no ls-tree -l", SHELL, () =>
    withService("t021-blame", async (service) => {
      const built = buildHistory(gitPath(), "t021-blame");
      const v = await viewOf(service, built.repo);
      const changes = await service.request<{ changesId: string; files: { fileId: number; pathBytes: string }[] }>("readCommitChanges", { viewId: v.viewId, oid: built.oids.normal!, parent: 0 }, envelope(v));
      const strip = (r: ServiceResponse<Record<string, unknown>>) => ({ state: r.state, code: r.code, result: r.result === undefined ? undefined : { ...r.result, blameId: undefined } });
      const tree = (await commitTree(service, v, built.oids.normal!)).result!;
      for (const name of ["a.txt", "lnk", "lib"]) {
        const file = changes.result!.files.find((f) => f.pathBytes === b64(name));
        const old = file === undefined ? null : strip(await readBlame(service, v, { changesId: changes.result!.changesId, fileId: file.fileId }));
        const from = service.runner.calls.length;
        const fromTree = await readBlame(service, v, entryAt(tree, root(tree), name));
        fits(ReadBlameResult, fromTree.result);
        if (name === "lnk") console.log(`OBSERVATION T021: BlameTreeFile on a link state=${fromTree.state} code=${fromTree.code ?? "none"} reason=${(fromTree.result?.reason as string | undefined) ?? "none"}`);
        expect(calls(service, from).filter((c) => isLsTree(c) && c.arguments.includes("-l"))).toEqual([]);
        if (name === "lib") {
          expect({ code: fromTree.code, result: fromTree.result }).toEqual({ code: "BLAME_UNAVAILABLE", result: { reason: "submodule" } });
          expect(steps(service, from)).toEqual([]);
        } else expect({ name, ...strip(fromTree) }).toEqual({ name, ...old! });
      }
      // The kept result of a tree source reruns the 005 steps (contract Δ3).
      const fromTree = (await readBlame(service, v, entryAt(tree, root(tree), "a.txt"))).result!;
      const from = service.runner.calls.length;
      expect((await readBlame(service, v, { blameId: fromTree.blameId })).state).toBe("succeeded");
      expect(calls(service, from).some((c) => isLsTree(c) && c.arguments.includes("--full-tree"))).toBe(true);
      expect(calls(service, from).some(isBlame)).toBe(true);
    }),
  TIMEOUT_MS);
});

// ---- Cancel, deadline, and logs (FR-030, FR-037) ----

describe("Cancel, deadline, and logs", () => {
  caseTest(TASK, "Cancel and the deadline of readTree and readTreeFile leave no process; each call has the 30 s request deadline; the log holds no file content", SHELL, () =>
    withService("t021-cancel", async (service) => {
      const big = "line of content t021-secret\n".repeat(40_000);
      const built = importSteps("t021-cancel", [{ label: "tip", files: { "big.txt": file(big), "d/in.txt": file("t021-secret inner\n") } }]);
      const v = await viewOf(service, built.repo);
      const tree = (await commitTree(service, v, built.oids.tip!)).result!;
      // Deadline: the first matching process gets a 1 ms deadline (`inject.deadlineMs`).
      for (const [what, match, send] of [
        ["readTree", isLsTree, () => commitTree(service, v, built.oids.tip!, "d/in.txt")],
        ["readTreeFile", isBlob, async () => {
          const fresh = (await commitTree(service, v, built.oids.tip!)).result!;
          return readFile(service, v, entryAt(fresh, root(fresh), "big.txt"));
        }],
      ] as const) {
        // The tree read before the content read runs no `cat-file blob`, so the armed deadline waits for the content step.
        shortDeadline(service, match as (c: Call) => boolean).arm();
        const r = await (send as () => Promise<ServiceResponse<unknown>>)();
        await waitFor("no live process", () => service.runner.liveRecorded() === 0, RESPONSE_WAIT_MS);
        expect({ what, state: r.state, code: r.code }).toEqual({ what, state: "failed", code: "DEADLINE" });
      }
      // Cancel: the paused stdout keeps the content read alive.
      const resume = service.runner.pauseStdout((c: Call) => isBlob(c));
      try {
        const fresh = (await commitTree(service, v, built.oids.tip!)).result!;
        const request = service.send("readTreeFile", entryAt(fresh, root(fresh), "big.txt"), envelope(v));
        await waitFor("content process", () => (service.runner.calls as (Call & { exit?: unknown })[]).some((c) => isBlob(c) && c.exit === undefined), 60_000);
        await service.cancel(await service.operationId(request));
        const response = await service.response(request);
        await waitFor("no live process", () => service.runner.liveRecorded() === 0, RESPONSE_WAIT_MS);
        expect(response.state).toBe("canceled");
      } finally {
        resume();
      }
      const ours = (service.runner.calls as Call[]).filter((c) => c.contextKind === "registeredOperation" && (isLsTree(c) || isSize(c) || isBlob(c) || c.arguments.includes("--numstat")));
      expect(ours.length).toBeGreaterThan(0);
      expect(ours.every((c) => c.limits?.deadlineMs === GIT_PROCESS_DEADLINE_MS)).toBe(true);
      const again = (await commitTree(service, v, built.oids.tip!)).result!;
      expect((await readFile(service, v, entryAt(again, root(again), "big.txt"))).state).toBe("succeeded");
      const logged = JSON.stringify(service.log());
      expect(logged.includes("t021-secret")).toBe(false);
      expect(logged.includes(b64(big).slice(0, 40))).toBe(false);
      // Cancel of readTree: the paused stdout keeps the listing of 100,000 entries alive. This view releases the first one.
      const large = buildLarge();
      const lv = await viewOf(service, large.repo);
      const resumeList = service.runner.pauseStdout((c: Call) => isLsTree(c));
      try {
        const request = service.send("readTree", { viewId: lv.viewId, oid: large.oids.root100k! }, envelope(lv));
        await waitFor("listing process", () => (service.runner.calls as (Call & { exit?: unknown })[]).some((c) => isLsTree(c) && c.exit === undefined), 60_000);
        await service.cancel(await service.operationId(request));
        const response = await service.response(request);
        await waitFor("no live process", () => service.runner.liveRecorded() === 0, RESPONSE_WAIT_MS);
        expect(response.state).toBe("canceled");
      } finally {
        resumeList();
      }
    }),
  LARGE_TIMEOUT_MS);

  caseTest(TASK, "the 30 s request deadline of readTree and readTreeFile ends a held read with DEADLINE and no live process", SHELL, async () => {
    // The test runs the timer of the request deadline (`readDeadlineMs` seam), so only the request deadline can end the read, and each step before it takes any time.
    const REQUEST_DEADLINE_MS = 2_000;
    const service = await openService({ git: gitPath(), name: "t021-request-deadline", watchHints: false, readDeadlineMs: REQUEST_DEADLINE_MS, environment: serviceEnv({ GIT_CONFIG_NOSYSTEM: "1" }) });
    const timers = heldTimers(REQUEST_DEADLINE_MS);
    try {
      const built = importSteps("t021-request-deadline", [{ label: "tip", files: { "a.txt": file("a\n") } }]);
      const v = await viewOf(service, built.repo);
      const tree = (await commitTree(service, v, built.oids.tip!)).result!;
      const at = entryAt(tree, root(tree), "a.txt");
      for (const [what, match, send] of [
        ["readTreeFile", isBlob, () => readFile(service, v, at)],
        ["readTree", isLsTree, () => commitTree(service, v, built.oids.tip!)],
      ] as const) {
        const resume = service.runner.pauseStdout(once(match as (c: Call) => boolean));
        try {
          const from = service.runner.calls.length;
          const reply = (send as () => Promise<ServiceResponse<unknown>>)();
          await waitFor("held process", () => service.runner.calls.slice(from).some((c) => match(c as unknown as Call) && c.exit === undefined), RESPONSE_WAIT_MS);
          expect(timers.fire()).toBeGreaterThan(0);
          const r = await reply;
          await waitFor("no live process", () => service.runner.liveRecorded() === 0, RESPONSE_WAIT_MS);
          expect({ what, state: r.state, code: r.code }).toEqual({ what, state: "failed", code: "DEADLINE" });
        } finally {
          resume();
        }
      }
    } finally {
      timers.restore();
      await service.dispose();
    }
  }, TIMEOUT_MS);
});

// ---- WP3 review fixes (contract Δ3 "Path names", Δ8, Δ9) ----

// Tree entry names that Git for Windows reads as a separator, a parent, or a disk path. One text file `other` sits beside them.
function buildNames(name: string): { repo: string; commit: string; names: string[] } {
  const repo = fixturePath(`${name}/repo`);
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  const hash = (data: Uint8Array) => git(repo, ["hash-object", "-w", "--stdin"], { input: data }).toString().trim();
  const plain = hash(Buffer.from("one\n"));
  const binary = hash(Uint8Array.from([0x61, 0, 0x62, 0x0a]));
  // `C:\nonexist_zz9\x` and `\\.\C:\nonexist_zz9\x` name no file, so the old code hands Git an absent local path and no network path.
  const names = ["sub\\b", "x\\..\\other", "..", ".", "C:other", `${repo.replaceAll("/", "\\")}\\other`, "C:\\nonexist_zz9\\x", "\\\\.\\C:\\nonexist_zz9\\x"];
  const mktree = (lines: string[]) => git(repo, ["mktree", "-z"], { input: Buffer.from(lines.map((l) => `${l}\0`).join("")) }).toString().trim();
  const commitOf = (tree: string, label: string) => git(repo, ["commit-tree", tree, "-m", label], { env: IDENT_ENV }).toString().trim();
  // HEAD names a plain tree, so the workspace reads see no odd name. The odd tree is a branch row of the view.
  git(repo, ["update-ref", "refs/heads/main", commitOf(mktree([`100644 blob ${plain}\tother`]), "plain")]);
  const commit = commitOf(mktree([`100644 blob ${plain}\tother`, ...names.map((n) => `100644 blob ${binary}\t${n}`)]), "names");
  git(repo, ["update-ref", "refs/heads/names", commit]);
  return { repo, commit, names };
}

describe("WP3 review fixes", () => {
  caseTest(TASK, "a name with \\, a drive prefix, an absolute name, ., or .. gives readTreeFile reason path and BlameTreeFile BLAME_UNAVAILABLE path, with no Git process", SHELL, () =>
    withService("t021-names", async (service) => {
      const built = buildNames("t021-names");
      const v = await viewOf(service, built.repo);
      const tree = (await commitTree(service, v, built.commit)).result!;
      expect(root(tree).entries.length).toBe(built.names.length + 1);
      // Only a native Windows route reads `\` and a drive prefix as path syntax. POSIX keeps them as name bytes.
      const refused = process.platform === "win32" ? built.names : [".", ".."];
      for (const name of refused) {
        const at = entryAt(tree, root(tree), name);
        const from = service.runner.calls.length;
        const r = await readFile(service, v, at);
        fits(ReadTreeFileResult, r.result);
        const blamed = await readBlame(service, v, at);
        fits(ReadBlameResult, blamed.result);
        expect({ name, file: [r.state, r.result?.reason, r.result?.content], blame: [blamed.state, blamed.code, blamed.result], steps: steps(service, from) }).toEqual({
          name,
          file: ["succeeded", "path", undefined],
          blame: ["failed", "BLAME_UNAVAILABLE", { reason: "path" }],
          steps: [],
        });
      }
      // The plain file beside them still reads.
      expect((await readFile(service, v, entryAt(tree, root(tree), "other"))).result!.content).toBe(b64("one\n"));
      // The 005 History diff and the 005 blame source of the same changed paths take the Windows rule (contract Δ3 "Path names").
      const changes = await service.request<{ changesId: string; files: { fileId: number; pathBytes: string }[] }>("readCommitChanges", { viewId: v.viewId, oid: built.commit, parent: 0 }, envelope(v));
      expect(changes.state).toBe("succeeded");
      for (const name of process.platform === "win32" ? built.names : []) {
        const changed = changes.result!.files.find((f) => f.pathBytes === b64(name));
        expect({ name, listed: changed !== undefined }).toEqual({ name, listed: true });
        const at = { changesId: changes.result!.changesId, fileId: changed!.fileId };
        const from = service.runner.calls.length;
        const diff = await service.request<Record<string, unknown>>("readCommitFile", at, envelope(v));
        const blamed = await readBlame(service, v, at);
        expect({ name, diff: [diff.state, diff.code, diff.result], blame: [blamed.state, blamed.code, blamed.result], reads: calls(service, from).filter((c) => ["diff", "blame", "cat-file", "ls-tree"].some((s) => c.arguments.includes(s))) }).toEqual({
          name,
          diff: ["failed", "UNSUPPORTED_COMPARISON", { reason: "path" }],
          blame: ["failed", "BLAME_UNAVAILABLE", { reason: "path" }],
          reads: [],
        });
      }
    }),
  TIMEOUT_MS);

  caseTest(TASK, "an empty --numstat output for an existing entry gives MALFORMED_GIT_OUTPUT for readTreeFile and BlameTreeFile", SHELL, () =>
    withService("t021-empty-numstat", async (service) => {
      const built = buildKinds("t021-empty-numstat");
      const v = await viewOf(service, built.repo);
      const tree = (await commitTree(service, v, built.oids.tip!)).result!;
      const at = entryAt(tree, root(tree), "a.txt");
      service.runner.inject.stdout = (call) => (call.arguments.includes("--numstat") ? new Uint8Array() : undefined);
      try {
        const r = await readFile(service, v, at);
        const blamed = await readBlame(service, v, at);
        expect({ file: [r.state, r.code], blame: [blamed.state, blamed.code] }).toEqual({ file: ["failed", "MALFORMED_GIT_OUTPUT"], blame: ["failed", "MALFORMED_GIT_OUTPUT"] });
      } finally {
        service.runner.inject.stdout = undefined;
      }
    }),
  TIMEOUT_MS);

  caseTest(TASK, "a view release during the readTree listing gives UNKNOWN_TARGET and keeps no tree", SHELL, () =>
    withService("t021-release-during", async (service) => {
      const built = buildKinds("t021-release-during");
      const v = await viewOf(service, built.repo);
      const resume = service.runner.pauseStdout(once(isLsTree));
      let request: string;
      try {
        request = service.send("readTree", { viewId: v.viewId, oid: built.oids.tip! }, envelope(v));
        await waitFor("listing process", () => (service.runner.calls as (Call & { exit?: unknown })[]).some((c) => isLsTree(c) && c.exit === undefined), 60_000);
        expect((await service.request("closeHistory", { viewId: v.viewId }, { repositoryId: v.repositoryId })).state).toBe("succeeded");
      } finally {
        resume();
      }
      const r = await service.response<Tree>(request);
      expect({ state: r.state, code: r.code }).toEqual({ state: "failed", code: "UNKNOWN_TARGET" });
    }),
  TIMEOUT_MS);

  caseTest(TASK, "a nonzero cat-file --batch-check exit gives GIT_FAILED; a non-blob type line gives MALFORMED_GIT_OUTPUT", SHELL, () =>
    withService("t021-size-step", async (service) => {
      const built = buildKinds("t021-size-step");
      const v = await viewOf(service, built.repo);
      const tree = (await commitTree(service, v, built.oids.tip!)).result!;
      const at = entryAt(tree, root(tree), "a.txt");
      const oid = text(built.repo, ["rev-parse", `${built.oids.tip}:a.txt`]).trim();
      service.runner.inject.exit = (call) => (call.arguments.includes("--batch-check") ? 1 : undefined);
      try {
        for (const r of [await readFile(service, v, at), await readBlame(service, v, at)]) expect({ state: r.state, code: r.code }).toEqual({ state: "failed", code: "GIT_FAILED" });
      } finally {
        service.runner.inject.exit = undefined;
      }
      // The true size, so only the type decides.
      const size = text(built.repo, ["cat-file", "-s", oid]).trim();
      service.runner.inject.stdout = (call) => (call.arguments.includes("--batch-check") ? Buffer.from(`${oid} tree ${size}\n`) : undefined);
      try {
        for (const r of [await readFile(service, v, at), await readBlame(service, v, at)]) expect({ state: r.state, code: r.code }).toEqual({ state: "failed", code: "MALFORMED_GIT_OUTPUT" });
      } finally {
        service.runner.inject.stdout = undefined;
      }
    }),
  TIMEOUT_MS);

  caseTest(TASK, "a new readTree supersedes the unfinished one; a new readTreeFile supersedes the unfinished one; folder reads do not cancel each other", SHELL, () =>
    withService("t021-supersede", async (service) => {
      const built = buildKinds("t021-supersede");
      const v = await viewOf(service, built.repo);
      const live = (match: (c: Call) => boolean) => (service.runner.calls as (Call & { exit?: unknown })[]).some((c) => match(c) && c.exit === undefined);
      // readTree.
      let resume = service.runner.pauseStdout(once(isLsTree));
      try {
        const older = service.send("readTree", { viewId: v.viewId, oid: built.oids.tip! }, envelope(v));
        await waitFor("held listing", () => live(isLsTree), 60_000);
        expect((await commitTree(service, v, built.oids.tip!)).state).toBe("succeeded");
        expect((await service.response(older)).state).toBe("canceled");
      } finally {
        resume();
      }
      const tree = (await commitTree(service, v, built.oids.tip!)).result!;
      // readTreeFile.
      resume = service.runner.pauseStdout(once(isBlob));
      try {
        const older = service.send("readTreeFile", entryAt(tree, root(tree), "a.txt"), envelope(v));
        await waitFor("held content read", () => live(isBlob), 60_000);
        expect((await readFile(service, v, entryAt(tree, root(tree), "B.txt"))).state).toBe("succeeded");
        expect((await service.response(older)).state).toBe("canceled");
      } finally {
        resume();
      }
      // Two folder reads of one tree.
      resume = service.runner.pauseStdout(once(isLsTree));
      try {
        const first = service.send("readTree", entryAt(tree, root(tree), "Zeta"), envelope(v));
        await waitFor("held folder listing", () => live(isLsTree), 60_000);
        expect((await readTree(service, v, entryAt(tree, root(tree), "alpha"))).state).toBe("succeeded");
        resume();
        expect((await service.response(first)).state).toBe("succeeded");
      } finally {
        resume();
      }
    }),
  TIMEOUT_MS);

  caseTest(TASK, "a new readTree drops the old tree even when it fails; a folder record as BlameTreeFile gives no-history; a submodule readTreeFile runs no Git process", SHELL, () =>
    withService("t021-drop-on-fail", async (service) => {
      const built = buildKinds("t021-drop-on-fail");
      const v = await viewOf(service, built.repo);
      const tree = (await commitTree(service, v, built.oids.tip!)).result!;
      let from = service.runner.calls.length;
      const folder = await readBlame(service, v, entryAt(tree, root(tree), "alpha"));
      fits(ReadBlameResult, folder.result);
      expect({ state: folder.state, code: folder.code, result: folder.result, steps: steps(service, from) }).toEqual({ state: "failed", code: "BLAME_UNAVAILABLE", result: { reason: "no-history" }, steps: [] });
      from = service.runner.calls.length;
      const sub = await readFile(service, v, entryAt(tree, root(tree), "lib"));
      expect({ reason: sub.result?.reason, calls: calls(service, from) }).toEqual({ reason: "submodule", calls: [] });
      service.runner.inject.exit = (call) => (call.arguments.includes("ls-tree") ? 128 : undefined);
      try {
        expect((await commitTree(service, v, built.oids.tip!)).state).toBe("failed");
      } finally {
        service.runner.inject.exit = undefined;
      }
      for (const r of [await readFile(service, v, entryAt(tree, root(tree), "a.txt")), await readTree(service, v, entryAt(tree, root(tree), "alpha"))]) expect(r.code).toBe("UNKNOWN_TARGET");
    }),
  TIMEOUT_MS);
});
