// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 016 T033 (spec SC-009): the view options, the service block, the word diff, and the comparisons in a repository of the distro of `ARBARETO_WSL_DISTRO`. `Local: WSL`, alone.
// The service runs on the `tests/git/bun-runner.ts` shell double, which runs the real wrapper of `src/contracts/wsl-process.json`.
// The fixtures follow T014 (diff-view), T015 (view-block), T016 (word-diff), and T021 (compare-changes) of `tests/git`.
// Oracles: the distro Git. Porcelain `git diff` refreshes the index (research.md R7), so it runs only on a copy.
// Control: replace `-M` with `--no-renames` in `workingOracle`. The FR-035 case must fail on `r-new.txt`.
// Source control: `src/git-service/diff-view.ts` sends `--ignore-all-space` for the mode `change`. The Commit view modes case must fail.

import { describe, expect } from "bun:test";
import type { DiffView } from "../../src/contracts/diff-view";
import { ReadCommitFileResult, ReadCompareChangesResult, ReadComparisonResult } from "../../src/contracts/envelope";
import { OBJECT_MISSING_REMEDY } from "../../src/git-service/status";
import { printOrigin } from "../origin";
import { lines } from "../git/history-revert-harness";
import { fits, waitFor } from "../git/history-view-harness";
import { approve, readOk } from "../git/hunk-harness";
import { gitRun } from "../git/remote-fixtures";
import { once, type Service, type ServiceResponse } from "../git/service-harness";
import { sh } from "./fixtures";
import { canary, hostOf, indexDigest, open, out, type Repo, request, RESPONSE_MS, state, useWorkbenchWsl, W, withWsl } from "./workbench-wsl-harness";
import type { WslHost } from "./wsl-host";

for (const module of ["diff-view", "comparison", "commit-changes", "compare-changes", "word-diff-parser", "commands"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
printOrigin("./diff-options-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

// FR-006: this text is in the fixture files, so a log line with file content shows it.
const MARK = "f016-wsl-fixture-text";
const READ = ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs"];
const PATCH = ["-p", "--no-textconv", "--no-ext-diff", "--no-relative", "--src-prefix=a/", "--dst-prefix=b/", "--ignore-submodules=dirty"];
const WS: Record<DiffView["whitespace"], string[]> = { all: [], eol: ["--ignore-space-at-eol"], change: ["-b"], "ignore-all": ["-w"] };
const MODES = Object.keys(WS) as DiffView["whitespace"][];
const WORDS = ["--word-diff=porcelain", "--word-diff-regex=[^[:space:]]+"];
const STATUS: Record<string, string> = { A: "added", D: "deleted", M: "modified", R: "renamed", T: "type-changed" };
const BINARY = new Uint8Array([0, 1, 2, 3, 0, 5, 6, 7]);
const GITLINKS = ["1".repeat(40), "2".repeat(40)] as const;
const view = (whitespace: DiffView["whitespace"], context = 3, words = false): DiffView => ({ whitespace, context, words });
const viewArgs = (v: DiffView) => [...WS[v.whitespace], `-U${v.context}`, ...(v.words ? WORDS : [])];
const b64 = (bytes: Uint8Array | string) => Buffer.from(bytes).toString("base64");
const plain = (text: string | null | undefined) => Buffer.from(text ?? "", "base64").toString("utf8");

type Files = Record<string, string | Uint8Array | null>;
type Category = "staged" | "unstaged" | "untracked";
type Side = { kind: "commit"; oid: string } | { kind: "branch"; ref: string } | { kind: "head" } | { kind: "working-tree" };
type Segment = { kind: "same" | "removed" | "added"; text: string };
type Hunk = { oldStart: number; oldCount: number; newStart: number; newCount: number; rows: Segment[][] };
type Call = { arguments: readonly string[]; environmentPolicy?: string };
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
  state: string;
  entries: (Entry & { fileId: number })[];
  completeness: { state: string };
  remedy?: { text: string };
  side?: string;
  cause?: string;
}
interface FileRead {
  patchId: string;
  patch: string | null;
  words?: Hunk[];
  whitespaceOnly?: boolean;
  view?: DiffView;
  facts: { rename?: unknown; mode?: unknown; submodule?: unknown };
}
interface Read {
  comparisonId: string;
  patch: string;
  hunks: { hunkId: string; digest: string; oldStart: number; oldCount: number }[];
  words?: Hunk[];
  whitespaceOnly?: boolean;
  support?: string;
  view?: DiffView;
}
interface Opened {
  repositoryId: string;
  generation: number;
}

// ---- The distro fixtures ----

let builds = 0;
function init(w: WslHost, name: string, config: [string, string][] = []): Repo {
  const h = hostOf(w);
  const r: Repo = { w, h, dir: `${h.root}/t033-${name}-${++builds}` };
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", r.dir]);
  for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"], ...config] as const) out(r, ["config", key, value]);
  return r;
}
function put(r: Repo, files: Files): void {
  for (const [path, content] of Object.entries(files)) if (content !== null) r.h.write(`${r.dir}/${path}`, content);
  const gone = Object.keys(files).filter((path) => files[path] === null);
  if (gone.length > 0) sh(r.w, 'rm -f -- "$@"', gone, { cwd: r.dir });
}
const head = (r: Repo) => out(r, ["rev-parse", "HEAD"]).trim();
// The commit of the index as it is.
const commitIndex = (r: Repo, message: string) => (out(r, ["commit", "-q", "--no-verify", "--allow-empty", "-m", message]), head(r));
function commit(r: Repo, files: Files, message = "c"): string {
  put(r, files);
  out(r, ["add", "-A"]);
  return commitIndex(r, message);
}
const gitlink = (r: Repo, path: string, oid: string) => out(r, ["update-index", "--add", "--cacheinfo", `160000,${oid},${path}`]);
const linkBlob = (r: Repo, target: string) => out(r, ["hash-object", "-w", "--stdin"], { input: Buffer.from(target) }).trim();
// A nested repository at `path` with one commit per content.
function nested(r: Repo, path: string, contents: string[]): string[] {
  const sub: Repo = { ...r, dir: `${r.dir}/${path}` };
  gitRun(r.h, r.dir, ["init", "-q", "-b", "main", "--", path]);
  return contents.map((c) => commit(sub, { "f.txt": c }));
}
// A fixed past modification time that differs from the index stat data, also for a link itself.
// The paths go through stdin: 2,000 paths pass the Windows command-line limit of `wsl.exe`.
const nulList = (paths: string[]) => Buffer.from(paths.map((path) => `${path}\0`).join(""));
const stale = (r: Repo, ...paths: string[]) => void sh(r.w, "xargs -0 touch -h -d @1000000000 --", [], { cwd: r.dir, input: nulList(paths) });
function copyOf(r: Repo): Repo {
  const dir = `${r.dir}-copy-${++builds}`;
  r.h.copy(r.dir, dir);
  return { ...r, dir };
}
// The index bytes and modification time stay, and a `post-index-change` hook never runs. Call after the fixture commands.
function watchIndex(r: Repo): () => void {
  const marker = `${r.dir}/.git/post-index-change.marker`;
  r.h.write(`${r.dir}/.git/hooks/post-index-change`, `#!/bin/sh\necho "$*" >> '${marker}'\n`);
  const facts = () => ({ sha256: indexDigest(r), mtime: sh(r.w, 'stat -c %y -- "$1"', [".git/index"], { cwd: r.dir }).stdout.trim(), hook: r.h.read(marker) });
  const before = facts();
  expect(before.mtime).not.toBe("");
  return () => expect(facts()).toEqual({ ...before, hook: null });
}

// ---- Oracles ----

// diff-format(5) raw `-z` records as data-model §1 entries.
function rawEntries(raw: string): Entry[] {
  const parts = raw.split("\0").slice(0, -1);
  const entries: Entry[] = [];
  for (let i = 0; i < parts.length; ) {
    const [modeA, modeB, , , status] = parts[i]!.slice(1).split(" ") as [string, string, string, string, string];
    const two = status.startsWith("R");
    const paths = parts.slice(i + 1, i + (two ? 3 : 2));
    const kind = [modeA, modeB].includes("160000") ? "submodule" : [modeA, modeB].includes("120000") ? "link" : "file";
    entries.push({ status: STATUS[status[0]!]!, ...(two ? { score: Number(status.slice(1)) } : {}), pathBytes: b64(paths.at(-1)!), ...(two ? { oldPathBytes: b64(paths[0]!) } : {}), kind });
    i += two ? 3 : 2;
  }
  return entries;
}
const treeOracle = (r: Repo, left: string, right: string) => rawEntries(out(r, [...READ, "diff-tree", "-r", "-z", "--raw", "-M", "-l1000", left, right]));
// Spec FR-035 "Git's own comparison". The copy runs no hook and no monitor, so it cannot touch the files of the original.
const workingOracle = (copy: Repo, left: string) =>
  rawEntries(out(copy, ["-c", "core.fsmonitor=false", "-c", `core.hooksPath=${copy.dir}/.git/no-hooks`, "diff", "--raw", "-z", "-M", "-l1000", "--no-abbrev", "--ignore-submodules=dirty", left, "--"]));
function patchOracle(r: Repo, category: Category, path: string, v: DiffView): string {
  if (category === "untracked") return out(r, [...READ.slice(1), "diff", "--no-index", "--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/", ...viewArgs(v), "--", "/dev/null", path], { allowExit: [1] });
  return out(r, [...READ, ...(category === "staged" ? ["diff-index", "--cached", ...PATCH, ...viewArgs(v), "HEAD"] : ["diff-files", ...PATCH, ...viewArgs(v)]), "--", path]);
}
const commitOracle = (r: Repo, from: string, to: string, path: string, v: DiffView) => out(r, [...READ, "diff-tree", ...PATCH, ...viewArgs(v), "-M", "-l1000", from, to, "--", path]);

// ---- Service steps, each with the WSL response wait ----

const quiet = (s: Service) => expect(JSON.stringify(s.log()).includes(MARK)).toBe(false);
async function opened(s: Service, r: Repo): Promise<Opened> {
  const { repositoryId } = await open(s, r.w, r.dir);
  return { repositoryId, generation: (await readOk(s, repositoryId)).generation };
}
const envelope = (o: Opened) => ({ repositoryId: o.repositoryId, repositoryGeneration: o.generation });

async function readRow(s: Service, repositoryId: string, path: string, category: Category, v?: DiffView) {
  const read = await readOk(s, repositoryId);
  const entry = read.entries.find((e) => e.path === path && e.category === category);
  expect({ path, category, listed: entry !== undefined }).toEqual({ path, category, listed: true });
  const response = await s.response<Read>(s.send("readComparison", { snapshotId: read.snapshotId, entryId: entry!.entryId, ...(v === undefined ? {} : { view: v }) }, { repositoryId, repositoryGeneration: read.generation, selectionId: crypto.randomUUID() }), RESPONSE_MS);
  if (response.result !== undefined) fits(ReadComparisonResult, response.result);
  return { read, response };
}
async function rowOk(s: Service, repositoryId: string, path: string, category: Category, v?: DiffView): Promise<Read> {
  const { response } = await readRow(s, repositoryId, path, category, v);
  expect({ path, category, v, state: response.state, code: response.code }).toEqual({ path, category, v, state: "succeeded", code: undefined });
  return response.result!;
}

interface Listing {
  changesId: string;
  files: { fileId: number; pathBytes: string }[];
}
const idOf = (l: Listing, path: string) => l.files.find((f) => f.pathBytes === b64(path))!.fileId;
async function historyOf(s: Service, o: Opened): Promise<string> {
  const response = await request<{ viewId: string }>(s, "openHistory", { scope: "all" }, envelope(o));
  expect({ state: response.state, code: response.code }).toEqual({ state: "succeeded", code: undefined });
  expect((await request(s, "loadHistory", { viewId: response.result!.viewId, need: { end: true } }, { repositoryId: o.repositoryId })).state).toBe("succeeded");
  return response.result!.viewId;
}
async function listingOf(s: Service, o: Opened, viewId: string, oid: string): Promise<Listing> {
  const response = await request<Listing>(s, "readCommitChanges", { viewId, oid, parent: 0 }, envelope(o));
  expect({ state: response.state, code: response.code }).toEqual({ state: "succeeded", code: undefined });
  return response.result!;
}
async function readFile(s: Service, o: Opened, changesId: string, fileId: number, v?: DiffView): Promise<ServiceResponse<FileRead>> {
  const response = await request<FileRead>(s, "readCommitFile", { changesId, fileId, ...(v === undefined ? {} : { view: v }) }, envelope(o));
  if (response.result !== undefined) fits(ReadCommitFileResult, response.result);
  return response;
}
async function fileOk(s: Service, o: Opened, changesId: string, fileId: number, v: DiffView): Promise<FileRead> {
  const response = await readFile(s, o, changesId, fileId, v);
  expect({ fileId, v, state: response.state, code: response.code }).toEqual({ fileId, v, state: "succeeded", code: undefined });
  return response.result!;
}

async function compare(s: Service, o: Opened, left: Side, right: Side, viewId: string = crypto.randomUUID()) {
  const response = await request<Compared>(s, "readCompareChanges", { viewId, left, right }, envelope(o));
  if (response.result !== undefined) fits(ReadCompareChangesResult, response.result);
  quiet(s);
  return response;
}
async function listed(s: Service, o: Opened, left: Side, right: Side): Promise<Compared> {
  const response = await compare(s, o, left, right);
  expect({ state: response.state, code: response.code }).toEqual({ state: "succeeded", code: undefined });
  return response.result!;
}
const HEAD: Side = { kind: "head" };
const WORKING: Side = { kind: "working-tree" };
const at = (oid: string): Side => ({ kind: "commit", oid });
const withoutIds = (entries: Compared["entries"]) => entries.map(({ fileId: _id, ...rest }) => rest);
const pathsOf = (entries: Compared["entries"]) => entries.map((e) => plain(e.pathBytes));
const callsSince = (s: Service, from: number) => s.runner.calls.slice(from) as Call[];
const isDiffIndex = (c: Call) => c.arguments.includes("diff-index");
const isStep2 = (c: Call) => isDiffIndex(c) && c.arguments.includes("--numstat") && !c.arguments.includes("-M");
const isStep3 = (c: Call) => isDiffIndex(c) && c.arguments.includes("-p") && !c.arguments.includes("-M");
const isReadOfCompare = (c: Call) => isDiffIndex(c) || c.arguments.includes("diff-tree") || c.arguments.includes("for-each-ref") || c.arguments.includes("cat-file");
const pathArgs = (c: Call) => c.arguments.slice(c.arguments.indexOf("--") + 1);

// The working-tree listing against HEAD equals Git's own comparison on a copy. The index of `r` stays.
async function workingListing(s: Service, r: Repo, o?: Opened): Promise<{ result: Compared; calls: Call[]; o: Opened }> {
  const unchanged = watchIndex(r);
  const copy = copyOf(r);
  const target = o ?? (await opened(s, r));
  const before = s.runner.calls.length;
  const result = await listed(s, target, HEAD, WORKING);
  const calls = callsSince(s, before);
  expect(withoutIds(result.entries)).toEqual(workingOracle(copy, head(copy)));
  // Contract Δ3 C2: each step is a wrapper `read` run, which cannot name a private index.
  expect(calls.filter(isDiffIndex).map((c) => c.environmentPolicy)).toEqual(calls.filter(isDiffIndex).map(() => "read"));
  expect(calls.some(isDiffIndex)).toBe(true);
  unchanged();
  return { result, calls, o: target };
}

// ---- T014: the view options ----

describe("T033 view options in the distro (T014 fixtures)", () => {
  W("Commit view: each whitespace mode and context count equals the distro Git; whitespace-only, binary, and submodule rows keep their states", (w) =>
    withWsl(w, "t033-modes", async (s) => {
      const r = init(w, "modes");
      // Line 15 loses its whitespace, so only `-w` ignores the change (git-diff(1)).
      const base = lines(30, { 1: MARK, 10: "alpha beta", 15: "jo in", 20: "gamma  delta", 25: "tail" });
      put(r, { "a.txt": base, "s.txt": base, "ws.txt": `${MARK}\na b \nline3\n`, "bin.dat": BINARY });
      out(r, ["add", "-A"]);
      gitlink(r, "lib", GITLINKS[0]);
      commitIndex(r, "base");
      put(r, { "s.txt": lines(30, { 1: MARK, 10: "alpha  beta ", 15: "join", 25: "TAIL" }) });
      out(r, ["add", "--", "s.txt"]);
      gitlink(r, "lib", GITLINKS[1]);
      put(r, {
        "a.txt": lines(30, { 1: MARK, 5: "changed five", 10: "alpha beta  ", 15: "join", 20: "gamma delta", 25: "tail" }),
        "u.txt": `${MARK}\nx  y\n z\n`,
        "ws.txt": `${MARK}\na  b\nline3\n`,
        "bin.dat": new Uint8Array([0, 1, 2, 4, 0, 5, 6, 7]),
      });
      const { repositoryId } = await open(s, w, r.dir);
      await approve(s, repositoryId);
      const rows = [["a.txt", "unstaged"], ["s.txt", "staged"], ["u.txt", "untracked"]] as const;
      const unchanged = watchIndex(r);
      for (const [path, category] of rows) {
        for (const v of [...MODES.map((mode) => view(mode)), ...[0, 1, 10, 20_000].map((context) => view("all", context))]) {
          const got = await rowOk(s, repositoryId, path, category, v);
          expect({ path, view: got.view, patch: plain(got.patch) }).toEqual({ path, view: v, patch: patchOracle(r, category, path, v) });
        }
        const without = await rowOk(s, repositoryId, path, category);
        const byDefault = await rowOk(s, repositoryId, path, category, view("all"));
        expect({ path, view: without.view, patch: byDefault.patch, hunks: byDefault.hunks.map((h) => h.digest) }).toEqual({ path, view: view("all"), patch: without.patch, hunks: without.hunks.map((h) => h.digest) });
      }
      for (const mode of MODES) {
        const empty = mode === "change" || mode === "ignore-all";
        const ws = await rowOk(s, repositoryId, "ws.txt", "unstaged", view(mode));
        expect({ mode, whitespaceOnly: ws.whitespaceOnly, hunks: ws.hunks.length }).toEqual({ mode, whitespaceOnly: empty ? true : undefined, hunks: empty ? 0 : 1 });
        for (const [path, category, support] of [["bin.dat", "unstaged", "binary"], ["lib", "staged", "submodule"]] as const) {
          const got = await rowOk(s, repositoryId, path, category, view(mode, 0, true));
          expect({ mode, support: got.support, hunks: got.hunks, words: got.words }).toEqual({ mode, support, hunks: [], words: undefined });
        }
      }
      unchanged();
      quiet(s);
    }),
  );

  W("Commit view: the entire file of 400 and 19,990 lines is one hunk; 20,000 lines with one modified line give the 001 limit", (w) =>
    withWsl(w, "t033-entire", async (s) => {
      const r = init(w, "entire");
      const sizes = [400, 19_990, 20_000];
      commit(r, Object.fromEntries(sizes.map((n) => [`n${n}.txt`, lines(n, { 1: MARK })])));
      put(r, Object.fromEntries(sizes.map((n) => [`n${n}.txt`, lines(n, { 1: MARK, [n / 2]: "changed" })])));
      const { repositoryId } = await open(s, w, r.dir);
      await approve(s, repositoryId);
      for (const n of sizes) {
        const { response } = await readRow(s, repositoryId, `n${n}.txt`, "unstaged", view("all", 20_000));
        if (n < 20_000) expect({ n, state: response.state, hunks: response.result!.hunks.map((h) => [h.oldStart, h.oldCount]) }).toEqual({ n, state: "succeeded", hunks: [[1, n]] });
        else expect({ n, state: response.state, code: response.code }).toEqual({ n, state: "limited", code: "OUTPUT_LIMIT" });
      }
      quiet(s);
    }),
  );

  W("History: a commit, a rename, a mode change, a stash, and a submodule row equal diff-tree of the distro Git with each mode", (w) =>
    withWsl(w, "t033-history", async (s) => {
      const r = init(w, "history");
      const body = lines(30, { 1: MARK, 12: "one two" });
      const p = commit(r, { "c.txt": body, "w.txt": `${MARK}\na b \n`, "r.txt": body, "m.sh": `${MARK}\nx\n` });
      out(r, ["mv", "r.txt", "r2.txt"]);
      put(r, { "c.txt": lines(30, { 1: MARK, 12: "one  TWO", 20: "x" }), "w.txt": `${MARK}\na  b\n`, "r2.txt": lines(30, { 1: MARK, 12: "one  two " }), "m.sh": `${MARK}\nx \n` });
      out(r, ["add", "-A"]);
      out(r, ["update-index", "--chmod=+x", "m.sh"]);
      const c = commitIndex(r, "change");
      out(r, ["reset", "-q", "--hard"]);
      put(r, { "c.txt": lines(30, { 1: MARK, 12: "one  TWO ", 20: "y" }) });
      out(r, ["stash", "push", "-q"]);
      const [stash, stashBase] = out(r, ["rev-list", "--parents", "-n", "1", "refs/stash"]).trim().split(" ") as [string, string];
      gitlink(r, "lib", GITLINKS[0]);
      commitIndex(r, "link");
      gitlink(r, "lib", GITLINKS[1]);
      const moved = commitIndex(r, "moved link");
      const o = await opened(s, r);
      const viewId = await historyOf(s, o);
      // The service keeps one commit listing per view (005 contract Δ5). The case reads each listing before the next one.
      const l = await listingOf(s, o, viewId, c);
      const stashes = await request<{ views: { working: string } }>(s, "readStashes", {}, envelope(o));
      expect(stashes.state).toBe("succeeded");
      const stashed = await listingOf(s, o, stashes.result!.views.working, stash);
      for (const mode of MODES) {
        const v = view(mode);
        const empty = mode === "change" || mode === "ignore-all";
        const got = await fileOk(s, o, l.changesId, idOf(l, "c.txt"), v);
        expect({ mode, view: got.view, patch: plain(got.patch) }).toEqual({ mode, view: v, patch: commitOracle(r, p, c, "c.txt", v) });
        const fromStash = await fileOk(s, o, stashed.changesId, idOf(stashed, "c.txt"), v);
        expect({ mode, patch: plain(fromStash.patch) }).toEqual({ mode, patch: commitOracle(r, stashBase, stash, "c.txt", v) });
        const ws = await fileOk(s, o, l.changesId, idOf(l, "w.txt"), v);
        expect({ mode, ws: ws.whitespaceOnly, noPatch: ws.patch === null }).toEqual({ mode, ws: empty ? true : undefined, noPatch: empty });
        const renamed = await fileOk(s, o, l.changesId, idOf(l, "r2.txt"), v);
        expect({ mode, ws: renamed.whitespaceOnly, rename: renamed.facts.rename !== undefined }).toEqual({ mode, ws: empty ? true : undefined, rename: true });
        // m.sh changes only a line end, so --ignore-space-at-eol also leaves no hunk (git-diff(1)).
        const chmod = await fileOk(s, o, l.changesId, idOf(l, "m.sh"), v);
        expect({ mode, ws: chmod.whitespaceOnly, facts: chmod.facts.mode }).toEqual({ mode, ws: mode !== "all" ? true : undefined, facts: { old: "100644", new: "100755" } });
      }
      const links = await listingOf(s, o, viewId, moved);
      for (const mode of MODES) {
        const link = await fileOk(s, o, links.changesId, idOf(links, "lib"), view(mode, 0, true));
        expect({ mode, link: link.facts.submodule, patch: link.patch, words: link.words, ws: link.whitespaceOnly }).toEqual({ mode, link: { old: GITLINKS[0], new: GITLINKS[1] }, patch: null, words: undefined, ws: undefined });
      }
      quiet(s);
    }),
  );
});

// ---- T015: the service block ----

describe("T033 the service block in the distro (T015 fixtures)", () => {
  W("each hunk and line action refuses with view-options on each non-default view, starts no process, and changes no byte", (w) =>
    withWsl(w, "t033-block", async (s) => {
      const r = init(w, "block");
      commit(r, { "f.txt": lines(40), "s.txt": lines(40), "h.txt": lines(40) });
      const c = commit(r, { "h.txt": lines(40, { 5: "five", 30: "thirty" }) });
      put(r, { "s.txt": lines(40, { 5: "staged five", 30: "staged thirty" }) });
      out(r, ["add", "--", "s.txt"]);
      put(r, { "f.txt": lines(40, { 5: "five", 30: "thirty" }) });
      const o = await opened(s, r);
      await approve(s, o.repositoryId);
      const refused = { code: "UNSUPPORTED_COMPARISON", result: { reason: "view-options" } };
      const facts = () => ({ ...state(r), raw: indexDigest(r) });
      const before = facts();
      const blocked = async (where: object, send: () => Promise<ServiceResponse<unknown>>) => {
        const calls = s.runner.calls.length;
        const response = await send();
        expect({ where, code: response.code, result: response.result, calls: s.runner.calls.length - calls }).toEqual({ where, ...refused, calls: 0 });
      };
      const fresh = { repositoryId: o.repositoryId, generation: (await readOk(s, o.repositoryId)).generation };
      const viewId = await historyOf(s, fresh);
      const l = await listingOf(s, fresh, viewId, c);
      for (const v of [view("eol"), view("all", 2), view("all", 20_000), view("all", 3, true)]) {
        for (const [path, category, direction] of [["f.txt", "unstaged", "stage"], ["s.txt", "staged", "unstage"]] as const) {
          const { read, response } = await readRow(s, o.repositoryId, path, category, v);
          const { comparisonId, hunks } = response.result!;
          const target = { comparisonId, hunkId: hunks[0]!.hunkId, snapshotId: read.snapshotId };
          const env = { repositoryId: o.repositoryId, repositoryGeneration: read.generation };
          for (const extra of [{}, { lines: [1] }]) {
            await blocked({ v, path, extra, action: "applyHunk" }, () => request(s, "applyHunk", { ...target, direction, ...extra }, env));
            await blocked({ v, path, extra, action: "revert-lines" }, () => request(s, "reviewWorkbench", { action: "revert-lines", ...target, ...extra }, env));
          }
        }
        const shown = await fileOk(s, fresh, l.changesId, idOf(l, "h.txt"), v);
        const read = await readOk(s, o.repositoryId);
        for (const action of ["history-revert-lines", "history-cherry-pick-lines"])
          for (const extra of [{}, { lines: [1] }])
            await blocked({ v, action, extra }, () => request(s, "reviewWorkbench", { action, changesId: l.changesId, fileId: idOf(l, "h.txt"), patchId: shown.patchId, hunk: 0, snapshotId: read.snapshotId, ...extra }, { repositoryId: o.repositoryId, repositoryGeneration: read.generation }));
      }
      expect(facts()).toEqual(before);
    }),
  );
});

// ---- T016: the word diff ----

describe("T033 word diff in the distro (T016 fixtures)", () => {
  W("word rows equal the porcelain bytes of the distro Git: joined and split lines, CRLF, Unicode, an attribute wordRegex, and a last line without LF", (w) =>
    withWsl(w, "t033-words", async (s) => {
      const r = init(w, "words");
      const wv = view("all", 3, true);
      const files = (n: 0 | 1 | 2): Files => ({
        "w.txt": ["one two three\nfour five\nremoved line\n", "one TWO three\nfour five six\nadded line\n", "one TWO 3\nfour five six\nadded line\n"][n]!,
        "split.txt": ["alpha beta gamma delta\n", "alpha beta\ngamma DELTA\n", "alpha beta gamma DELTA\n"][n]!,
        "crlf.txt": ["alpha beta\r\ngamma\r\n", "alpha BETA\r\ngamma\r\n", "alpha BETA\r\nGAMMA\r\n"][n]!,
        "uni.txt": ["Привіт світ\nzz\n", "Привіт дім\nzz\n", "Привіт сад\nzz\n"][n]!,
        "x.txt": ["twX here\n", "twY here\n", "twZ here\n"][n]!,
        "end.txt": ["a b\nlast x", "a b\nlast y", "a b\nlast z"][n]!,
      });
      const paths = Object.keys(files(0));
      const p = commit(r, files(0));
      r.h.write(`${r.dir}/.git/info/attributes`, "x.txt diff=chars\n");
      out(r, ["config", "diff.chars.wordRegex", "."]);
      const c = commit(r, files(1));
      const o = await opened(s, r);
      await approve(s, o.repositoryId);
      const seen: Record<string, Segment[][][]> = {};
      const viewId = await historyOf(s, o);
      const l = await listingOf(s, o, viewId, c);
      for (const path of paths) {
        const got = await fileOk(s, o, l.changesId, idOf(l, path), wv);
        expect({ path, patch: plain(got.patch) }).toEqual({ path, patch: commitOracle(r, p, c, path, wv) });
        seen[path] = got.words!.map((h) => h.rows);
      }
      const same = (text: string): Segment => ({ kind: "same", text });
      const changed = (from: string, to: string): Segment[] => [{ kind: "removed", text: from }, { kind: "added", text: to }];
      expect(seen["w.txt"]).toEqual([[[same("one "), ...changed("two", "TWO"), same(" three")], [same("four five "), ...changed("removed", "six")], [{ kind: "added", text: "added" }, same(" line")]]]);
      expect(seen["crlf.txt"]![0]![0]).toEqual([same("alpha "), ...changed("beta", "BETA"), same("\r")]);
      expect(seen["uni.txt"]![0]![0]).toEqual([same("Привіт "), ...changed("світ", "дім")]);
      // research.md P5: the attribute wordRegex does not replace the default segments.
      expect(seen["x.txt"]).toEqual([[[...changed("twX", "twY"), same(" here")]]]);
      expect(seen["end.txt"]![0]!.at(-1)).toEqual([same("last "), ...changed("x", "y")]);
      // The staged, unstaged, and combined forms.
      put(r, files(2));
      out(r, ["add", "-A"]);
      put(r, files(0));
      for (const path of paths)
        for (const [category, v] of [["staged", wv], ["unstaged", wv], ["unstaged", view("change", 3, true)]] as const) {
          const got = await rowOk(s, o.repositoryId, path, category, v);
          expect({ path, category, v, patch: plain(got.patch), rows: got.words!.length > 0 }).toEqual({ path, category, v, patch: patchOracle(r, category, path, v), rows: true });
        }
    }),
  );
});

// ---- T021: the comparisons ----

describe("T033 comparisons in the distro (T021 fixtures)", () => {
  W("two commits and two branches equal diff-tree of the distro Git in both orders; a missing branch and a missing commit name their side", (w) =>
    withWsl(w, "t033-commits", async (s) => {
      const r = init(w, "commits");
      put(r, { "a.txt": `${MARK}\none\n`, "gone.txt": "gone\n", "r-old.txt": lines(40, { 1: MARK }), "tc.txt": "target\n", "m.sh": "x\n", "sub\\b": "backslash\n", "c\nd.txt": `${MARK}\n` });
      out(r, ["add", "-A"]);
      gitlink(r, "lib", GITLINKS[0]);
      const first = commitIndex(r, "first");
      put(r, { "a.txt": `${MARK}\ntwo\n`, "gone.txt": null, "new.txt": "new\n", "c\nd.txt": `${MARK}\nchanged\n` });
      out(r, ["mv", "r-old.txt", "r-new.txt"]);
      out(r, ["add", "-A", "--", ".", ":(exclude)lib"]);
      out(r, ["update-index", "--chmod=+x", "m.sh"]);
      out(r, ["update-index", "--cacheinfo", `120000,${linkBlob(r, "target\n")},tc.txt`]);
      gitlink(r, "lib", GITLINKS[1]);
      const second = commitIndex(r, "second");
      out(r, ["update-ref", "refs/heads/feature/x", first]);
      out(r, ["update-ref", "refs/remotes/origin/r", second]);
      const o = await opened(s, r);
      for (const [left, right] of [[first, second], [second, first]] as const) {
        const result = await listed(s, o, at(left), at(right));
        expect({ state: result.state, entries: withoutIds(result.entries) }).toEqual({ state: "listed", entries: treeOracle(r, left, right) });
        expect(new Set(result.entries.map((e) => e.status))).toEqual(new Set(["added", "deleted", "modified", "renamed", "type-changed"]));
        expect({ left: result.left.oid, right: result.right }).toEqual({ left, right: { oid: right, subject: right === first ? "first" : "second" } });
      }
      const branches = await listed(s, o, { kind: "branch", ref: "refs/heads/feature/x" }, { kind: "branch", ref: "refs/remotes/origin/r" });
      expect(withoutIds(branches.entries)).toEqual(treeOracle(r, first, second));
      const same = await listed(s, o, HEAD, at(second));
      expect({ state: same.state, entries: same.entries }).toEqual({ state: "same-commit", entries: [] });
      for (const [side, cause] of [[{ kind: "branch", ref: "refs/heads/feature" }, "branch-missing"], [at("1".repeat(40)), "commit-missing"]] as const) {
        const response = await compare(s, o, HEAD, side);
        expect({ state: response.state, code: response.code, side: response.result?.side, cause: response.result?.cause }).toEqual({ state: "failed", code: "UNKNOWN_TARGET", side: "right", cause });
      }
      // A partial clone never fetches the commit (`--no-lazy-fetch`), so the read names the 005 FR-011 remedy.
      out(r, ["config", "uploadpack.allowFilter", "true"]);
      const clone: Repo = { ...r, dir: `${r.dir}-clone` };
      gitRun(r.h, r.h.root, ["clone", "-q", "--no-local", "--filter=blob:none", "--no-checkout", `file://${r.dir}`, clone.dir]);
      const later = commitIndex(r, "later");
      const { repositoryId, generation } = await open(s, w, clone.dir);
      const missing = await compare(s, { repositoryId, generation }, at(later), at(second));
      expect({ state: missing.state, code: missing.code, remedy: missing.result?.remedy }).toEqual({ state: "failed", code: "OBJECT_MISSING", remedy: { text: OBJECT_MISSING_REMEDY } });
      expect(gitRun(clone.h, clone.dir, [...READ, "cat-file", "-e", later], { allowExit: [1, 128] }).exitCode).not.toBe(0);
    }),
  );

  W("every FR-035 row of the working tree equals Git's own comparison on a copy; no gitlink reaches step 2 or 3", (w) =>
    withWsl(w, "t033-working", async (s) => {
      const r = init(w, "working", [["core.symlinks", "false"], ["core.bigFileThreshold", "1k"]]);
      nested(r, "subd", [`${MARK}\n`]);
      const [n1, n2] = nested(r, "subn", [`${MARK}\n`, `${MARK}\nnew\n`]);
      const [s1, s2] = nested(r, "subs", [`${MARK}\n`, `${MARK}\nnew\n`]);
      const checkout = (sub: string, oid: string) => gitRun(r.h, `${r.dir}/${sub}`, ["checkout", "-q", oid]);
      checkout("subn", n1!);
      checkout("subs", s1!);
      const body = lines(20, { 1: MARK });
      const same = ["s.txt", "u.txt", "d1.txt", "d2.txt", "au.txt", "sw.txt", "st.txt"];
      put(r, { ...Object.fromEntries(same.map((path) => [path, body])), "r-old.txt": lines(40, { 1: MARK }), "tc.txt": "target\n", "sb.bin": BINARY, "big.txt": `${MARK}\n${"x".repeat(4096)}\n`, ln: "link-target" });
      out(r, ["add", "-A"]);
      out(r, ["update-index", "--add", "--cacheinfo", `120000,${linkBlob(r, "link-target")},ln`]);
      const base = commitIndex(r, "base");
      put(r, { "s.txt": lines(20, { 1: MARK, 5: "staged" }) });
      out(r, ["add", "--", "s.txt"]);
      out(r, ["rm", "-q", "--cached", "d2.txt"]);
      out(r, ["mv", "r-old.txt", "r-new.txt"]);
      out(r, ["update-index", "--cacheinfo", `120000,${linkBlob(r, "target\n")},tc.txt`]);
      put(r, { "u.txt": lines(20, { 1: MARK, 6: "unstaged" }), "d1.txt": null, "ita.txt": `${MARK}\nita\n` });
      out(r, ["add", "-N", "ita.txt"]);
      out(r, ["update-index", "--assume-unchanged", "au.txt"]);
      out(r, ["update-index", "--skip-worktree", "sw.txt"]);
      put(r, { "au.txt": lines(20, { 1: MARK, 7: "hidden" }), "sw.txt": lines(20, { 1: MARK, 8: "hidden" }), "un.txt": `${MARK}\nuntracked\n`, "subd/dirty.txt": `${MARK}\n` });
      checkout("subn", n2!);
      // research.md R7 gitlink 7c: a staged new commit with the old commit checked out gives the zero working ID.
      gitlink(r, "subs", s2!);
      stale(r, "st.txt", "sb.bin", "big.txt", "ln");
      const { result, calls } = await workingListing(s, r);
      expect({ left: result.left, right: result.right, completeness: result.completeness }).toEqual({ left: { oid: base, subject: "base" }, right: { workingTree: true }, completeness: { state: "complete" } });
      expect(pathsOf(result.entries)).toContain("r-new.txt");
      expect(calls.filter((c) => isStep2(c) || isStep3(c)).flatMap(pathArgs).filter((path) => ["subd", "subn", "subs"].includes(path))).toEqual([]);
    }),
  );

  W("2,000 stat-dirty files and CRLF conversion equal Git's own comparison", (w) =>
    withWsl(w, "t033-stale", async (s) => {
      const many = init(w, "many");
      const files = Array.from({ length: 2_000 }, (_, i) => `many/a-long-folder-name-for-the-command-line/file-${String(i).padStart(5, "0")}-padding.txt`);
      sh(w, `mkdir -p many/a-long-folder-name-for-the-command-line && xargs -0 sh -c 'm=$0; for p; do printf "%s\\n%s\\n" "$m" "$p" > "$p"; done' "$1"`, [MARK], { cwd: many.dir, input: nulList(files) });
      commit(many, {});
      put(many, { [files[7]!]: `${MARK}\nchanged\n`, [files[1_999]!]: `${MARK}\nchanged\n` });
      stale(many, ...files);
      const listing = await workingListing(s, many);
      expect(pathsOf(listing.result.entries)).toEqual([files[7]!, files[1_999]!]);
      expect(listing.calls.filter(isStep2).flatMap(pathArgs).sort()).toEqual([...files].sort());

      // Case A: a CRLF blob. Case B: an LF commit with a CRLF index entry. z.txt: an LF blob with a CRLF working file.
      const crlf = init(w, "crlf");
      commit(crlf, { "a.txt": `${MARK}\r\nline\r\n`, "b.txt": `${MARK}\nline\n`, "z.txt": `${MARK}\nzz\n` });
      put(crlf, { "b.txt": `${MARK}\r\nline\r\n` });
      out(crlf, ["add", "--", "b.txt"]);
      put(crlf, { "z.txt": `${MARK}\r\nzz\r\n` });
      out(crlf, ["config", "core.autocrlf", "true"]);
      stale(crlf, "a.txt", "b.txt", "z.txt");
      expect(pathsOf((await workingListing(s, crlf)).result.entries)).toEqual(["b.txt"]);
    }),
  );

  W("paths with LF equal Git's own comparison; a stat-only link drops and a changed target stays; a FIFO and an unreadable file stay listed and do not fail the listing", (w) =>
    withWsl(w, "t033-kinds", async (s) => {
      const links = init(w, "links");
      sh(w, "ln -s t1 l1; ln -s t2 l2", [], { cwd: links.dir });
      commit(links, { t1: `${MARK}\n` });
      sh(w, "ln -sfn t3 l2", [], { cwd: links.dir });
      stale(links, "l1", "l2");
      expect(pathsOf((await workingListing(s, links)).result.entries)).toEqual(["l2"]);

      const lf = init(w, "lf");
      commit(lf, { "c\nd.txt": `${MARK}\n`, "e\nf.txt": `${MARK}\n`, "g\nh.bin": BINARY, "i\nj.bin": BINARY });
      put(lf, { "e\nf.txt": `${MARK}\nchanged\n`, "g\nh.bin": new Uint8Array([0, 1, 2, 3, 0, 5, 6, 9]) });
      stale(lf, "c\nd.txt", "e\nf.txt", "g\nh.bin", "i\nj.bin");
      const quoted = await workingListing(s, lf);
      expect(pathsOf(quoted.result.entries)).toEqual(["e\nf.txt", "g\nh.bin"]);
      expect(quoted.calls.filter(isStep3).flatMap(pathArgs).sort()).toEqual(["g\nh.bin", "i\nj.bin"]);

      // Git cannot compare p.txt or r.txt, so the porcelain oracle also fails on them (compare-changes.test.ts decision 1).
      const odd = init(w, "odd");
      commit(odd, { "ch.txt": `${MARK}\n`, "ok.txt": `${MARK}\n`, "p.txt": `${MARK}\n`, "r.txt": `${MARK}\n` });
      put(odd, { "ch.txt": `${MARK}\nchanged\n` });
      stale(odd, "ch.txt", "ok.txt", "r.txt");
      const o = await opened(s, odd);
      sh(w, "rm p.txt && mkfifo p.txt && chmod 000 r.txt", [], { cwd: odd.dir });
      const unchanged = watchIndex(odd);
      expect(pathsOf((await listed(s, o, HEAD, WORKING)).entries)).toEqual(["ch.txt", "p.txt", "r.txt"]);
      unchanged();
    }),
    ["non-root-user"],
  );

  W("a split index, a sparse index, and an approved command core.fsmonitor give no refusal; the monitor sees no GIT_INDEX_FILE", (w) =>
    withWsl(w, "t033-forms", async (s) => {
      const make = (name: string) => {
        const r = init(w, name);
        commit(r, { "in/a.txt": `${MARK}\na\n`, "in/b.txt": `${MARK}\nb\n`, "out/c.txt": `${MARK}\nc\n` });
        return r;
      };
      const change = (r: Repo) => (put(r, { "in/a.txt": `${MARK}\nchanged\n` }), stale(r, "in/a.txt", "in/b.txt"));
      const split = make("split");
      out(split, ["update-index", "--split-index"]);
      const sparse = make("sparse");
      out(sparse, ["sparse-checkout", "init", "--cone", "--sparse-index"]);
      out(sparse, ["sparse-checkout", "set", "in"]);
      const shared = () => sh(w, "sha256sum .git/sharedindex.*", [], { cwd: split.dir }).stdout;
      const before = shared();
      for (const r of [split, sparse]) {
        change(r);
        expect(pathsOf((await workingListing(s, r)).result.entries)).toEqual(["in/a.txt"]);
      }
      expect(shared()).toBe(before);

      const monitored = make("monitor");
      const seen = `${monitored.dir}-canary/index-file`;
      const c = canary(monitored, `${monitored.dir}-canary`, "fsmonitor", `printf '%s\\n' "\${GIT_INDEX_FILE-unset}" >> '${seen}'\n`);
      out(monitored, ["config", "core.fsmonitor", c.command]);
      change(monitored);
      const { repositoryId } = await open(s, w, monitored.dir);
      expect((await s.readTrust(repositoryId)).state).toBe("succeeded");
      expect((await s.approveTrust(repositoryId, "read")).state).toBe("succeeded");
      const o = { repositoryId, generation: (await readOk(s, repositoryId)).generation };
      monitored.h.write(seen, "");
      const listing = await workingListing(s, monitored, o);
      expect(pathsOf(listing.result.entries)).toEqual(["in/a.txt"]);
      expect(monitored.h.read(seen)!.toString("utf8")).toBe("unset\n".repeat(listing.calls.filter(isDiffIndex).length));
    }),
  );

  W("an unapproved clean filter or core.fsmonitor gives TRUST_REQUIRED, and unmerged entries give CONFLICTED, both without a Git read", (w) =>
    withWsl(w, "t033-refusals", async (s) => {
      for (const key of ["filter.fx.clean", "core.fsmonitor"]) {
        const r = init(w, `trust-${key.split(".")[0]}`);
        commit(r, { ".gitattributes": "*.txt filter=fx\n", "a.txt": `${MARK}\na\n` });
        put(r, { "a.txt": `${MARK}\nchanged\n` });
        const o = await opened(s, r);
        const c = canary(r, `${r.dir}-canary`, "program");
        out(r, ["config", key, c.command]);
        const before = s.runner.calls.length;
        const response = await compare(s, o, HEAD, WORKING);
        expect({ key, state: response.state, code: response.code }).toEqual({ key, state: "failed", code: "TRUST_REQUIRED" });
        expect(callsSince(s, before).filter(isReadOfCompare)).toEqual([]);
        expect(r.h.read(c.log)).toBeNull();
      }
      const r = init(w, "conflict");
      const both = (text: string): Files => ({ "x.txt": `${MARK}\n${text}\n`, "y.txt": `${MARK}\n${text}\n` });
      commit(r, both("base"));
      out(r, ["checkout", "-q", "-b", "side"]);
      commit(r, both("side"));
      out(r, ["checkout", "-q", "main"]);
      commit(r, both("main"));
      out(r, ["merge", "-q", "--no-edit", "side"], { allowExit: [1] });
      const o = await opened(s, r);
      const before = s.runner.calls.length;
      const response = await compare(s, o, HEAD, WORKING);
      expect({ state: response.state, code: response.code, result: response.result as unknown }).toEqual({ state: "failed", code: "CONFLICTED", result: { unmerged: 2 } });
      expect(callsSince(s, before)).toEqual([]);
    }),
  );

  W("a candidate deleted before step 2 stays listed; Cancel in step 2 starts no step 3", (w) =>
    withWsl(w, "t033-during", async (s) => {
      const r = init(w, "during");
      commit(r, { "tx.txt": `${MARK}\ntext\n`, "em.txt": "", "bn.bin": BINARY, "keep.txt": `${MARK}\n`, "sb.bin": BINARY });
      stale(r, "tx.txt", "em.txt", "bn.bin", "keep.txt", "sb.bin");
      const unchanged = watchIndex(r);
      const o = await opened(s, r);
      const from = s.runner.calls.length;
      const release = s.runner.pauseStdout(once(isStep2));
      try {
        const sent = s.send("readCompareChanges", { viewId: crypto.randomUUID(), left: HEAD, right: WORKING }, envelope(o));
        await waitFor("step 2 call", () => callsSince(s, from).some(isStep2), 120_000);
        await s.cancel(await s.operationId(sent));
        expect((await s.response(sent, 120_000)).state).toBe("canceled");
      } finally {
        release();
      }
      expect(callsSince(s, from).filter(isStep3)).toEqual([]);
      let done = false;
      s.runner.inject.refuse = (call) => {
        if (!done && isStep2(call)) {
          done = true;
          put(r, { "tx.txt": null, "em.txt": null, "bn.bin": null });
        }
        return undefined;
      };
      try {
        expect(pathsOf((await listed(s, o, HEAD, WORKING)).entries)).toEqual(["bn.bin", "em.txt", "tx.txt"]);
      } finally {
        s.runner.inject.refuse = undefined;
      }
      unchanged();
    }),
  );

  W("a file of each listing equals Git's own patch with each view; a gitlink opens on the submodule HEAD; a reverted file gives REPOSITORY_CHANGED", (w) =>
    withWsl(w, "t033-files", async (s) => {
      const r = init(w, "files");
      const [n1, n2] = nested(r, "subn", [`${MARK}\n`, `${MARK}\nnew\n`]);
      gitRun(r.h, `${r.dir}/subn`, ["checkout", "-q", n1!]);
      const p = commit(r, { "a.txt": lines(30, { 1: MARK, 10: "alpha beta", 20: "gamma delta" }), ".gitmodules": '[submodule "subn"]\n\tpath = subn\n\turl = ./subn\n' });
      const c = commit(r, { "a.txt": lines(30, { 1: MARK, 5: "five", 10: "alpha  beta", 20: "gamma delta  " }) });
      put(r, { "a.txt": lines(30, { 1: MARK, 5: "five", 10: "alpha  beta", 15: "fifteen", 20: "gamma delta", 25: "tail  " }) });
      gitRun(r.h, `${r.dir}/subn`, ["checkout", "-q", n2!]);
      const o = await opened(s, r);
      const unchanged = watchIndex(r);
      const views = [...MODES.map((mode) => view(mode)), view("all", 1), view("all", 3, true)];
      // The service keeps one comparison listing per repository. The case reads each listing before the next one.
      const commits = await listed(s, o, at(p), at(c));
      for (const v of views) expect({ v, patch: plain((await fileOk(s, o, commits.changesId, 0, v)).patch) }).toEqual({ v, patch: commitOracle(r, p, c, "a.txt", v) });
      const viewId = crypto.randomUUID();
      const working = (await compare(s, o, HEAD, WORKING, viewId)).result!;
      expect(pathsOf(working.entries)).toEqual(["a.txt", "subn"]);
      for (const v of views) {
        const want = out(r, [...READ, "diff-index", ...PATCH, ...viewArgs(v), "-M", "-l1000", c, "--", "a.txt"]);
        expect({ v, patch: plain((await fileOk(s, o, working.changesId, 0, v)).patch) }).toEqual({ v, patch: want });
      }
      const sub = await request<{ old: string | null; new: string | null }>(s, "readSubmoduleChange", { source: { kind: "commit", viewId, oid: c, parent: 0, record: 1 } }, envelope(o));
      expect({ state: sub.state, old: sub.result?.old, new: sub.result?.new }).toEqual({ state: "succeeded", old: n1!, new: n2! });
      put(r, { "a.txt": lines(30, { 1: MARK, 5: "five", 10: "alpha  beta", 20: "gamma delta  " }) });
      stale(r, "a.txt");
      const reverted = await readFile(s, o, working.changesId, 0);
      expect({ state: reverted.state, code: reverted.code }).toEqual({ state: "failed", code: "REPOSITORY_CHANGED" });
      unchanged();
      quiet(s);
    }),
  );
});
