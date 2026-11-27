// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 T047: the four History file actions and the hunks and lines in both directions in a repository of the distro of `ARBARETO_WSL_DISTRO` (spec US4, FR-043, SC-011; plan.md D9, D13). `Local: WSL`, alone.
// The harness is `workbench-wsl-harness.ts`. Each fixture is one `fast-import` stream of the distro Git, so the 100755 entries are exact.
// Oracle (plan.md D13): the distro Git's own command on a `cp -a` copy in the same distro. Digests come from `sha256sum`, and modes, owners, and link counts from GNU `find -printf`, inside the distro.
// Control: give the action 2 oracle `checkout C` in place of `checkout P`; the byte comparison must fail.

import { describe, expect } from "bun:test";
import { PROFILE_TEXTS } from "../../src/git-service/hunk-publish";
import { printOrigin } from "../origin";
import { b64, idOf, lines, sha256, SUCCEEDED_RUN, type HistoryAction, type Listed, type Reviewed, type RunResult, type Shown } from "../git/history-revert-harness";
import { historyGitVersion } from "../git/history-revert-facts";
import { readOk } from "../git/hunk-harness";
import { fiModes, gitOut, gitRun, importStream } from "../git/remote-fixtures";
import type { Service, ServiceResponse } from "../git/service-harness";
import { ANY_EXIT } from "../git/sync-harness";
import { sh } from "./fixtures";
import { hostOf, nul, open, type Repo, request, useWorkbenchWsl, W, withWsl } from "./workbench-wsl-harness";
import { wslExec, type WslHost } from "./wsl-host";

for (const module of ["history-revert", "revert", "workbench-review", "commit-changes", "wsl-files"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
printOrigin("./history-revert-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

// ---- The distro fixtures ----

type Entry = string | [mode: string, content: string];
type Tree = Record<string, Entry | null>;
interface Step {
  side?: boolean;
  files: Tree;
}
interface Fixture {
  r: Repo;
  oids: string[];
}

let builds = 0;
let versionShown = false;
const git = (r: Repo, args: string[], allowExit = [0]) => gitRun(r.h, r.dir, args, { allowExit });
const owned = (r: Repo, path: string) => {
  if (!path.startsWith(`${r.w.folder}/`)) throw new Error(`outside the owned folder: ${path}`);
  return path;
};

// The first step is P on main. A `side` step continues `side` from P, or from the last side step. HEAD is main, checked out by `reset --hard`.
function build(w: WslHost, name: string, steps: Step[], config: [string, string][] = []): Fixture {
  const h = hostOf(w);
  if (!versionShown) {
    console.log(`T047 distro Git ${historyGitVersion(h)}@${w.distro}`);
    versionShown = true;
  }
  const r: Repo = { w, h, dir: `${h.root}/t047-${name}-${++builds}` };
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", owned(r, r.dir)]);
  for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"], ...config]) git(r, ["config", key!, value!]);
  let main: number | undefined;
  let side: number | undefined;
  const stream = steps.map((step, i) => {
    const mark = i + 1;
    const from = step.side ? (side ?? 1) : main;
    if (step.side) side = mark;
    else main = mark;
    const entries = Object.fromEntries(Object.entries(step.files).map(([path, e]) => [path, e === null ? null : typeof e === "string" ? (["100644", e] as [string, string]) : e]));
    return fiModes({ mark, ref: step.side ? "refs/heads/side" : "refs/heads/main", message: `step ${mark}\n`, ...(from === undefined ? {} : { from }), entries });
  });
  const marks = importStream(h, r.dir, stream);
  git(r, ["reset", "-q", "--hard", "main"]);
  return { r, oids: steps.map((_, i) => marks.get(i + 1)!) };
}

// Bytes into one working file, with `cat` inside the distro. An existing file keeps its mode.
function put(r: Repo, path: string, content: string): void {
  sh(r.w, 'mkdir -p -- "$(dirname -- "$1")" && cat > "$1"', [owned(r, `${r.dir}/${path}`)], { input: Buffer.from(content) });
}
const stage = (r: Repo, ...paths: string[]) => git(r, ["--literal-pathspecs", "add", "-A", "--", ...paths]);

// `cp -a` gives new inodes and change times, so the copy refreshes its index stat data (git-update-index(1) `--refresh`).
function copyOf(r: Repo): Repo {
  const copy = { ...r, dir: owned(r, `${r.dir}-oracle-${++builds}`) };
  r.h.copy(r.dir, copy.dir);
  git(copy, ["update-index", "-q", "--refresh"], ANY_EXIT);
  return copy;
}

// The index entries and the SHA-256 of every working file, both from inside the distro.
const visible = (r: Repo) => ({ index: gitOut(r.h, r.dir, ["ls-files", "--stage", "-z"]), files: r.h.digests(r.dir) });
// SC-011: GNU find `%m %U %G %n` gives the mode bits, the owner, the group, and the link count of each working file and folder.
function stats(r: Repo): Record<string, string> {
  const fields = nul(Buffer.from(sh(r.w, 'cd -- "$1" && find . -path ./.git -prune -o -mindepth 1 -printf "%P\\0%m %U %G %n\\0"', [owned(r, r.dir)]).bytes).toString("utf8"));
  const out: Record<string, string> = {};
  for (let i = 0; i + 1 < fields.length; i += 2) out[fields[i]!] = fields[i + 1]!;
  return out;
}
const entryOf = (r: Repo, path: string) => gitOut(r.h, r.dir, ["ls-files", "--stage", "-z", "--", path]);
const digestOf = (r: Repo, path: string) => r.h.digests(r.dir)[path] ?? "absent";

// Git's own commands on a copy. Each command must exit 0.
function oracle(r: Repo, ...commands: string[][]): { copy: Repo; visible: ReturnType<typeof visible> } {
  const copy = copyOf(r);
  for (const c of commands) git(copy, c);
  return { copy, visible: visible(copy) };
}

// The dirty-fixture oracle of plan.md D13: one copy commits the index state, one copy the working state. Each runs `command`.
function dirtyOracle(r: Repo, command: string[], path: string): { index: string; working: string } {
  const indexCopy = copyOf(r);
  git(indexCopy, ["commit", "-q", "--no-verify", "--allow-empty", "-m", "index state"]);
  git(indexCopy, ["checkout", "-q", "--", "."]);
  git(indexCopy, command);
  const workCopy = copyOf(r);
  git(workCopy, ["add", "-A"]);
  git(workCopy, ["commit", "-q", "--no-verify", "--allow-empty", "-m", "working state"]);
  git(workCopy, command);
  return { index: entryOf(indexCopy, path), working: digestOf(workCopy, path) };
}

// One program as root in the distro, for a file of another distro user. False without root access.
const asRoot = (w: WslHost, program: string[]) => wslExec(["--distribution", w.distro, "--user", "root", "--cd", "/", "--exec", ...program]).exitCode === 0;

// ---- Service steps, each with the WSL response wait ----

interface Viewed {
  repositoryId: string;
  generation: number;
  viewId: string;
}

async function openView(s: Service, repositoryId: string, generation: number): Promise<string> {
  const opened = await request<{ viewId: string }>(s, "openHistory", { scope: "all" }, { repositoryId, repositoryGeneration: generation });
  expect({ state: opened.state, code: opened.code }).toEqual({ state: "succeeded", code: undefined });
  const loaded = await request(s, "loadHistory", { viewId: opened.result!.viewId, need: { end: true } }, { repositoryId });
  expect({ state: loaded.state, code: loaded.code }).toEqual({ state: "succeeded", code: undefined });
  return opened.result!.viewId;
}

async function viewOf(s: Service, r: Repo): Promise<Viewed> {
  const { repositoryId, generation } = await open(s, r.w, r.dir);
  return { repositoryId, generation, viewId: await openView(s, repositoryId, generation) };
}

// A run moves the repository generation, and a new generation needs a new History view.
async function listingOf(s: Service, v: Viewed, oid: string): Promise<Listed> {
  const read = await readOk(s, v.repositoryId);
  if (read.generation !== v.generation) {
    v.generation = read.generation;
    v.viewId = await openView(s, v.repositoryId, v.generation);
  }
  const res = await request<Listed>(s, "readCommitChanges", { viewId: v.viewId, oid, parent: 0 }, { repositoryId: v.repositoryId, repositoryGeneration: v.generation });
  expect({ state: res.state, code: res.code }).toEqual({ state: "succeeded", code: undefined });
  return res.result!;
}

async function shownOf(s: Service, v: Viewed, l: Listed, path: string): Promise<Shown> {
  const res = await request<Shown>(s, "readCommitFile", { changesId: l.changesId, fileId: idOf(l, path) }, { repositoryId: v.repositoryId, repositoryGeneration: v.generation });
  expect({ state: res.state, code: res.code }).toEqual({ state: "succeeded", code: undefined });
  return res.result!;
}

// The 1-based ordinals of the body lines of hunk `k` that equal `texts` (004 data-model §6).
function ordinals(patch: string, k: number, texts: string[]): number[] {
  const hunks = Buffer.from(patch, "base64").toString("latin1").split(/\n(?=@@ )/).slice(1);
  return hunks[k]!.split("\n").slice(1).flatMap((l, i) => (texts.includes(l) ? [i + 1] : []));
}

type Line = { hunk: number; pick?: string[] };
async function reviewOf(s: Service, v: Viewed, action: HistoryAction, oid: string, paths: string[], line?: Line): Promise<ServiceResponse<Reviewed>> {
  const l = await listingOf(s, v, oid);
  const read = await readOk(s, v.repositoryId);
  let payload: Record<string, unknown> = { action, snapshotId: read.snapshotId, changesId: l.changesId, fileIds: paths.map((p) => idOf(l, p)) };
  if (line !== undefined) {
    const shown = await shownOf(s, v, l, paths[0]!);
    payload = { action, snapshotId: read.snapshotId, changesId: l.changesId, fileId: idOf(l, paths[0]!), patchId: shown.patchId, hunk: line.hunk, ...(line.pick === undefined ? {} : { lines: ordinals(shown.patch!, line.hunk, line.pick) }) };
  }
  return request<Reviewed>(s, "reviewWorkbench", payload, { repositoryId: v.repositoryId, repositoryGeneration: read.generation });
}

async function act(s: Service, v: Viewed, action: HistoryAction, oid: string, paths: string[], line?: Line): Promise<{ reviewed: Reviewed; ran: ServiceResponse<RunResult> }> {
  const reviewed = await reviewOf(s, v, action, oid, paths, line);
  expect({ action, paths, state: reviewed.state, code: reviewed.code, result: reviewed.state === "succeeded" ? "plan" : reviewed.result }).toEqual({ action, paths, state: "succeeded", code: undefined, result: "plan" });
  const ran = await request<RunResult>(s, "runWorkbench", { workbenchToken: reviewed.result!.workbenchToken, start: true }, { repositoryId: v.repositoryId });
  return { reviewed: reviewed.result!, ran };
}

// One review that must refuse. The index, every working byte, and every stat stay.
async function refused(s: Service, v: Viewed, r: Repo, action: HistoryAction, oid: string, paths: string[], line?: Line) {
  const before = { visible: visible(r), stats: stats(r) };
  const res = await reviewOf(s, v, action, oid, paths, line);
  expect({ action, visible: visible(r), stats: stats(r) }).toEqual({ action, ...before });
  return { state: res.state, code: res.code, result: res.result as unknown };
}

const ran = (res: ServiceResponse<RunResult>) => ({ state: res.state, code: res.code, result: res.result });
const succeeded = (action: string, reverted: number, extra: Partial<RunResult> = {}) => ({ state: "succeeded", code: undefined, result: SUCCEEDED_RUN(action, reverted, extra) });
const deletes = (s: Service, from: number) => s.runner.frames.slice(from).filter((f) => f.type === "fileDelete").map((f) => (f as { mode?: unknown }).mode);
const unavailable = (reason: string, path?: string) => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: path === undefined ? { reason } : { reason, files: [{ path: b64(path), reason }], more: 0 } });

// ---- The fixture texts (tests/git/history-revert-*.test.ts, history-pick-*.test.ts, history-reset-commit.test.ts) ----

const BASE = lines(20);
const C5 = lines(20, { 5: "c five" });
const RUN_P = `#!/bin/sh\n${lines(12)}`;
const RUN_C = `#!/bin/sh\n${lines(12, { 3: "c three" })}`;
const X = (content: string): Entry => ["100755", content];
const ATTRIBUTES = "crlf.txt text eol=crlf\nident.txt ident\n";
const P3_EDITS = { 5: "c5", 6: "c6", 7: "c7", 15: "c15" };

describe("T047 the History actions in the distro equal the distro Git's own commands on a copy (spec US4, SC-011)", () => {
  W("action 1 (T016 a, b, f, g, h, h2, binary, eol=crlf, ident): the index and the working bytes equal git revert --no-commit; the 0755 file keeps its mode, owner, and link count; the added file goes through the WSL delete", async (w) => {
    const { r, oids } = build(w, "a1", [
      { files: { ".gitattributes": ATTRIBUTES, "f.txt": BASE, "b.txt": BASE, "run.sh": X(RUN_P), "deep/er/g.txt": "gone\n", "h.txt": "a\nb\nc\nd\ne\nf\ng\nh", "h2.txt": "a\nb", "b.bin": "\u0000\u0001\u0002\u0003\u0000", "crlf.txt": "a\nb\nc\n", "ident.txt": `$Id$\n${BASE}`, "keep.txt": "k\n" } },
      { files: { "f.txt": C5, "b.txt": C5, "run.sh": X(RUN_C), "deep/er/g.txt": null, "added.txt": "new\n", "h.txt": "a\nB\nc\nd\ne\nf\ng\nh", "h2.txt": "a\nb\n", "b.bin": "\u0000\u0009\u0009\u0003\u0000", "crlf.txt": "a\nB\nc\n", "ident.txt": `$Id$\n${C5}` } },
      { files: { "b.txt": lines(20, { 5: "c five", 15: "later" }), "h.txt": "a\nB\nc\nd\ne\nf\ng\nH" } },
    ]);
    const c = oids[1]!;
    const paths = ["f.txt", "b.txt", "run.sh", "deep/er/g.txt", "added.txt", "h.txt", "h2.txt", "b.bin", "crlf.txt", "ident.txt"];
    const expected = oracle(r, ["revert", "--no-commit", c]);
    const before = stats(r);
    expect(before["run.sh"]!.split(" ")[0]).toBe("755");
    await withWsl(w, "t047-a1", async (s) => {
      const v = await viewOf(s, r);
      const from = s.runner.frames.length;
      const { reviewed, ran: done } = await act(s, v, "history-revert-files", c, paths);
      expect(reviewed.plan).toMatchObject({ commit: c, outside: false, parent: null, count: paths.length, unchanged: 0 });
      expect(ran(done)).toEqual(succeeded("history-revert-files", paths.length, { foldersCreated: [b64("deep"), b64("deep/er")] }));
      // Contract Δ6: the delete of the added file is one `fileDelete` `permanent`, which the shell runs as the `wslFiles` mode `delete`.
      expect(deletes(s, from)).toEqual(["permanent"]);
    });
    expect(visible(r)).toEqual(expected.visible);
    expect(stats(r)).toEqual(stats(expected.copy));
    expect(stats(r)["run.sh"]).toBe(before["run.sh"]);
  });

  W("action 1 (T016 c, d): a later change at the change refuses overlap, as Git's revert conflicts; a staged and an unstaged edit far from the change equal the two-copy oracle", async (w) => {
    const conflict = build(w, "a1c", [{ files: { "f.txt": BASE } }, { files: { "f.txt": C5 } }, { files: { "f.txt": lines(20, { 5: "later five" }) } }]);
    const copy = copyOf(conflict.r);
    expect(git(copy, ["revert", "--no-commit", conflict.oids[1]!], [1]).exitCode).toBe(1);
    expect(gitOut(copy.h, copy.dir, ["ls-files", "--unmerged"]).length).toBeGreaterThan(0);
    const dirty = build(w, "a1d", [{ files: { "f.txt": X(lines(30)) } }, { files: { "f.txt": X(lines(30, { 15: "c fifteen" })) } }]);
    put(dirty.r, "f.txt", lines(30, { 15: "c fifteen", 2: "staged two" }));
    stage(dirty.r, "f.txt");
    put(dirty.r, "f.txt", lines(30, { 15: "c fifteen", 2: "staged two", 28: "unstaged" }));
    const expected = dirtyOracle(dirty.r, ["revert", "--no-commit", dirty.oids[1]!], "f.txt");
    const before = stats(dirty.r);
    await withWsl(w, "t047-a1cd", async (s) => {
      const v = await viewOf(s, conflict.r);
      expect(await refused(s, v, conflict.r, "history-revert-files", conflict.oids[1]!, ["f.txt"])).toEqual(unavailable("overlap", "f.txt"));
      const d = await viewOf(s, dirty.r);
      expect(ran((await act(s, d, "history-revert-files", dirty.oids[1]!, ["f.txt"])).ran)).toEqual(succeeded("history-revert-files", 1));
    });
    expect({ index: entryOf(dirty.r, "f.txt"), working: digestOf(dirty.r, "f.txt") }).toEqual(expected);
    expect(digestOf(dirty.r, "f.txt")).toBe(sha256(lines(30, { 2: "staged two", 28: "unstaged" })));
    expect(stats(dirty.r)).toEqual(before);
  });

  W("action 2 (T017): M, D, A, R, binary, CRLF, and a missing folder equal git checkout P and git restore --source=P; the 0755 file keeps its mode; the added file goes through the WSL delete", async (w) => {
    const { r, oids } = build(w, "a2", [
      { files: { ".gitattributes": ATTRIBUTES, "m.txt": BASE, "d.txt": "gone\n", "old.txt": lines(12), "deep/er/f.txt": "deep\n", "b.bin": "\u0000\u0001\u0002\u0000\u0003", "crlf.txt": "a\nb\n", "run.sh": X(RUN_P), "keep.txt": "k\n" } },
      { files: { "m.txt": C5, "d.txt": null, "a.txt": "added\n", "old.txt": null, "new.txt": lines(12, { 3: "c three" }), "deep/er/f.txt": null, "b.bin": "\u0000\u0009\u0000", "crlf.txt": "a\nB\n", "run.sh": X(RUN_C) } },
      { files: { "m.txt": lines(20, { 5: "c five", 15: "later" }) } },
    ]);
    const [p, c] = [oids[0]!, oids[1]!];
    put(r, "m.txt", lines(20, { 5: "c five", 15: "later", 1: "staged" }));
    stage(r, "m.txt");
    const expected = oracle(r, ["checkout", p, "--", "m.txt", "d.txt", "deep/er/f.txt", "b.bin", "crlf.txt", "run.sh"], ["restore", `--source=${p}`, "--staged", "--worktree", "--", "a.txt", "old.txt", "new.txt"]);
    const before = stats(r);
    const paths = ["m.txt", "d.txt", "a.txt", "new.txt", "deep/er/f.txt", "b.bin", "crlf.txt", "run.sh"];
    await withWsl(w, "t047-a2", async (s) => {
      const v = await viewOf(s, r);
      const from = s.runner.frames.length;
      const { reviewed, ran: done } = await act(s, v, "history-reset-files", c, paths);
      expect(reviewed.plan).toMatchObject({ count: paths.length, added: 1, renamed: 1, local: { count: 1, paths: [b64("m.txt")] }, later: { count: 1, paths: [b64("m.txt")] } });
      expect(ran(done)).toEqual(succeeded("history-reset-files", paths.length, { foldersCreated: [b64("deep"), b64("deep/er")] }));
      expect(deletes(s, from)).toEqual(["permanent"]);
    });
    expect(visible(r)).toEqual(expected.visible);
    expect(stats(r)).toEqual(stats(expected.copy));
    expect(stats(r)["run.sh"]).toBe(before["run.sh"]);
  });

  W("action 1 lines (T018 i, ii, iii, ix): hunk 0 of a 0755 file equals git apply -R --index; line 6 alone equals the stated sub-hunk; both hunks equal git revert; a repeat refuses nothing-to-revert", async (w) => {
    const steps: Step[] = [{ files: { "f.txt": X(BASE), "keep.txt": "k\n" } }, { files: { "f.txt": X(lines(20, P3_EDITS)) } }];
    const { r, oids } = build(w, "l1", steps);
    const one = build(w, "l1-iii", steps);
    const c = oids[1]!;
    const whole = oracle(r, ["revert", "--no-commit", c]);
    // The 004 `unstage` sub-hunk of "-line 6" and "+c6" in the replaced block 5 to 7 (tests/git/history-revert-lines.test.ts iii).
    const sub = "diff --git a/f.txt b/f.txt\n--- a/f.txt\n+++ b/f.txt\n@@ -2,9 +2,9 @@\n line 2\n line 3\n line 4\n-line 6\n c5\n+c6\n c7\n line 8\n line 9\n line 10\n";
    const subCopy = copyOf(one.r);
    gitRun(subCopy.h, subCopy.dir, ["apply", "-R", "--index"], { input: Buffer.from(sub) });
    const before = stats(r);
    await withWsl(w, "t047-l1", async (s) => {
      const v = await viewOf(s, r);
      const shown = await shownOf(s, v, await listingOf(s, v, c), "f.txt");
      const [header, ...hunks] = Buffer.from(shown.patch!, "base64").toString("latin1").split(/\n(?=@@ )/);
      const first = copyOf(r);
      gitRun(first.h, first.dir, ["apply", "-R", "--index"], { input: Buffer.from(`${header}\n${hunks[0]}\n`) });
      const a = await act(s, v, "history-revert-lines", c, ["f.txt"], { hunk: 0 });
      expect(a.reviewed.plan).toMatchObject({ commit: c, fileBytes: b64("f.txt"), lines: null, outside: false });
      expect(ran(a.ran)).toEqual(succeeded("history-revert-lines", 1));
      expect({ visible: visible(r), stats: stats(r) }).toEqual({ visible: visible(first), stats: before });
      expect(ran((await act(s, v, "history-revert-lines", c, ["f.txt"], { hunk: 1 })).ran)).toEqual(succeeded("history-revert-lines", 1));
      expect({ visible: visible(r), stats: stats(r) }).toEqual({ visible: whole.visible, stats: before });
      expect(await refused(s, v, r, "history-revert-lines", c, ["f.txt"], { hunk: 0 })).toEqual(unavailable("nothing-to-revert"));
      const u = await viewOf(s, one.r);
      const oneBefore = stats(one.r);
      const b = await act(s, u, "history-revert-lines", one.oids[1]!, ["f.txt"], { hunk: 0, pick: ["-line 6", "+c6"] });
      expect({ plan: b.reviewed.plan.lines, ran: ran(b.ran) }).toEqual({ plan: 2, ran: succeeded("history-revert-lines", 1) });
      expect({ visible: visible(one.r), stats: stats(one.r) }).toEqual({ visible: visible(subCopy), stats: oneBefore });
    });
  });

  W("action 3 (T059 a, b, f, g, h, h2, binary, renamed, a 0755 file): the index and the working bytes equal git cherry-pick --no-commit; the 0755 file keeps its mode; the deleted file goes through the WSL delete", async (w) => {
    const { r, oids } = build(w, "a3", [
      { files: { "f.txt": BASE, "b.txt": BASE, "run.sh": X(RUN_P), "g.txt": "gone\n", "h.txt": "a\nb\nc\nd\ne\nf\ng\nh", "h2.txt": "a\nb", "b.bin": "\u0000\u0001\u0000", "old.txt": lines(12), "keep.txt": "k\n" } },
      { side: true, files: { "f.txt": C5, "b.txt": C5, "run.sh": X(RUN_C), "deep/f.txt": "new\n", "g.txt": null, "h.txt": "a\nB\nc\nd\ne\nf\ng\nh", "h2.txt": "a\nb\n", "b.bin": "\u0000\u0002\u0000", "old.txt": null, "new.txt": lines(12, { 3: "c3" }) } },
      { files: { "b.txt": lines(20, { 15: "main" }), "h.txt": "a\nb\nc\nd\ne\nf\ng\nH", "old.txt": lines(12, { 10: "main ten" }) } },
    ]);
    const c = oids[1]!;
    const paths = ["f.txt", "b.txt", "run.sh", "deep/f.txt", "g.txt", "h.txt", "h2.txt", "b.bin", "new.txt"];
    const expected = oracle(r, ["cherry-pick", "--no-commit", c]);
    const before = stats(r);
    await withWsl(w, "t047-a3", async (s) => {
      const v = await viewOf(s, r);
      const from = s.runner.frames.length;
      const { reviewed, ran: done } = await act(s, v, "history-cherry-pick-files", c, paths);
      expect(reviewed.plan).toMatchObject({ commit: c, outside: true, added: 1, deleted: 1, renamed: 1, unchanged: 0 });
      expect(ran(done)).toEqual(succeeded("history-cherry-pick-files", paths.length, { foldersCreated: [b64("deep")] }));
      expect(deletes(s, from)).toEqual(["permanent"]);
    });
    expect(visible(r)).toEqual(expected.visible);
    expect(stats(r)).toEqual(stats(expected.copy));
    expect(stats(r)["run.sh"]).toBe(before["run.sh"]);
  });

  W("action 3 (T059 overlap, dirty): a HEAD change at the change refuses overlap; a staged and an unstaged edit far from the change equal the two-copy oracle", async (w) => {
    const conflict = build(w, "a3c", [{ files: { "f.txt": BASE } }, { side: true, files: { "f.txt": C5 } }, { files: { "f.txt": lines(20, { 5: "main five" }) } }]);
    const dirty = build(w, "a3d", [{ files: { "f.txt": X(lines(30)) } }, { side: true, files: { "f.txt": X(lines(30, { 15: "c fifteen" })) } }]);
    put(dirty.r, "f.txt", lines(30, { 2: "staged" }));
    stage(dirty.r, "f.txt");
    put(dirty.r, "f.txt", lines(30, { 2: "staged", 28: "unstaged" }));
    const expected = dirtyOracle(dirty.r, ["cherry-pick", "--no-commit", dirty.oids[1]!], "f.txt");
    const before = stats(dirty.r);
    await withWsl(w, "t047-a3cd", async (s) => {
      const v = await viewOf(s, conflict.r);
      expect(await refused(s, v, conflict.r, "history-cherry-pick-files", conflict.oids[1]!, ["f.txt"])).toEqual(unavailable("overlap", "f.txt"));
      const d = await viewOf(s, dirty.r);
      expect(ran((await act(s, d, "history-cherry-pick-files", dirty.oids[1]!, ["f.txt"])).ran)).toEqual(succeeded("history-cherry-pick-files", 1));
    });
    expect({ index: entryOf(dirty.r, "f.txt"), working: digestOf(dirty.r, "f.txt") }).toEqual(expected);
    expect(stats(dirty.r)).toEqual(before);
  });

  W("action 4 (T060): M, A, D, and R rows, binary, CRLF, and a 0755 file equal git checkout C and git restore --source=C; the old path of R stays; the D row goes through the WSL delete", async (w) => {
    const { r, oids } = build(w, "a4", [
      { files: { ".gitattributes": ATTRIBUTES, "m.txt": BASE, "d.txt": "d\n", "old.txt": lines(12), "b.bin": "\u0000\u0001", "crlf.txt": "a\nb\n", "run.sh": X(RUN_P), "keep.txt": "k\n" } },
      { side: true, files: { "m.txt": lines(20, { 5: "c" }), "deep/a.txt": "a\n", "d.txt": null, "old.txt": null, "new.txt": lines(12, { 3: "c3" }), "b.bin": "\u0000\u0002", "crlf.txt": "a\nB\n", "run.sh": X(RUN_C) } },
      { files: { "m.txt": lines(20, { 15: "main" }), "b.bin": "\u0000\u0003" } },
    ]);
    const c = oids[1]!;
    put(r, "m.txt", lines(20, { 15: "main", 1: "local" }));
    const expected = oracle(r, ["checkout", c, "--", "m.txt", "deep/a.txt", "new.txt", "b.bin", "crlf.txt", "run.sh"], ["restore", `--source=${c}`, "--staged", "--worktree", "--", "d.txt"]);
    const before = stats(r);
    const paths = ["m.txt", "deep/a.txt", "d.txt", "new.txt", "b.bin", "crlf.txt", "run.sh"];
    await withWsl(w, "t047-a4", async (s) => {
      const v = await viewOf(s, r);
      const from = s.runner.frames.length;
      const { reviewed, ran: done } = await act(s, v, "history-reset-to-commit-files", c, paths);
      expect(reviewed.plan).toMatchObject({ count: paths.length, deleted: 1, renamed: 1, unchanged: 0, local: { count: 1, paths: [b64("m.txt")] }, outside: true });
      expect(ran(done)).toEqual(succeeded("history-reset-to-commit-files", paths.length, { foldersCreated: [b64("deep")] }));
      expect(deletes(s, from)).toEqual(["permanent"]);
    });
    expect(visible(r)).toEqual(expected.visible);
    expect(stats(r)).toEqual(stats(expected.copy));
    expect({ run: stats(r)["run.sh"], old: digestOf(r, "old.txt") }).toEqual({ run: before["run.sh"], old: sha256(lines(12)) });
  });

  W("action 3 lines (T061): hunk 0 of a 0755 file equals git apply --index of the hunk; then hunk 1 equals git cherry-pick --no-commit; line 6 alone equals the stated sub-hunk", async (w) => {
    const steps: Step[] = [{ files: { "f.txt": X(BASE), "keep.txt": "k\n" } }, { side: true, files: { "f.txt": X(lines(20, P3_EDITS)) } }];
    const { r, oids } = build(w, "l3", steps);
    const one = build(w, "l3-line", steps);
    const c = oids[1]!;
    const whole = oracle(r, ["cherry-pick", "--no-commit", c]);
    // The 004 `stage` sub-hunk of "-line 6" and "+c6" (tests/git/history-pick-lines.test.ts).
    const sub = "diff --git a/f.txt b/f.txt\n--- a/f.txt\n+++ b/f.txt\n@@ -2,9 +2,9 @@\n line 2\n line 3\n line 4\n line 5\n-line 6\n line 7\n+c6\n line 8\n line 9\n line 10\n";
    const subCopy = copyOf(one.r);
    gitRun(subCopy.h, subCopy.dir, ["apply", "--index"], { input: Buffer.from(sub) });
    const before = stats(r);
    await withWsl(w, "t047-l3", async (s) => {
      const v = await viewOf(s, r);
      const shown = await shownOf(s, v, await listingOf(s, v, c), "f.txt");
      const [header, ...hunks] = Buffer.from(shown.patch!, "base64").toString("latin1").split(/\n(?=@@ )/);
      const first = copyOf(r);
      gitRun(first.h, first.dir, ["apply", "--index"], { input: Buffer.from(`${header}\n${hunks[0]}\n`) });
      const a = await act(s, v, "history-cherry-pick-lines", c, ["f.txt"], { hunk: 0 });
      expect(a.reviewed.plan).toMatchObject({ outside: true, lines: null, fileBytes: b64("f.txt") });
      expect(ran(a.ran)).toEqual(succeeded("history-cherry-pick-lines", 1));
      expect({ visible: visible(r), stats: stats(r) }).toEqual({ visible: visible(first), stats: before });
      expect(ran((await act(s, v, "history-cherry-pick-lines", c, ["f.txt"], { hunk: 1 })).ran)).toEqual(succeeded("history-cherry-pick-lines", 1));
      expect({ index: visible(r).index, file: digestOf(r, "f.txt"), stats: stats(r) }).toEqual({ index: whole.visible.index, file: whole.visible.files["f.txt"], stats: before });
      const u = await viewOf(s, one.r);
      const oneBefore = stats(one.r);
      const b = await act(s, u, "history-cherry-pick-lines", one.oids[1]!, ["f.txt"], { hunk: 0, pick: ["-line 6", "+c6"] });
      expect({ plan: b.reviewed.plan.lines, ran: ran(b.ran) }).toEqual({ plan: 2, ran: succeeded("history-cherry-pick-lines", 1) });
      expect({ visible: visible(one.r), stats: stats(one.r) }).toEqual({ visible: visible(subCopy), stats: oneBefore });
    });
  });

  W("a file of another distro user refuses action 1, action 2, and revert lines at the review with owner (spec US4 scenario 2), and nothing changes", async (w) => {
    const { r, oids } = build(w, "owner", [{ files: { "f.txt": BASE, "keep.txt": "k\n" } }, { files: { "f.txt": C5 } }]);
    if (!asRoot(w, ["/usr/bin/chown", "0", "--", `${owned(r, r.dir)}/f.txt`])) {
      console.log("SKIP second-distro-user: no root access for a file of another distro user (unverified)");
      return;
    }
    expect(stats(r)["f.txt"]!.split(" ")[1]).toBe("0");
    const c = oids[1]!;
    await withWsl(w, "t047-owner", async (s) => {
      const v = await viewOf(s, r);
      expect({
        revert: await refused(s, v, r, "history-revert-files", c, ["f.txt"]),
        reset: await refused(s, v, r, "history-reset-files", c, ["f.txt"]),
        lines: await refused(s, v, r, "history-revert-lines", c, ["f.txt"], { hunk: 0 }),
      }).toEqual({ revert: unavailable("owner", "f.txt"), reset: unavailable("owner", "f.txt"), lines: unavailable("owner") });
    });
  });

  W("core.sharedRepository refuses every action with shared-repository, with nothing staged (spec US4 scenario 3, FR-037), and nothing changes", async (w) => {
    const { r, oids } = build(w, "shared", [{ files: { "f.txt": BASE, "g.txt": BASE, "keep.txt": "k\n" } }, { files: { "f.txt": C5 } }, { side: true, files: { "g.txt": C5 } }], [["core.sharedRepository", "group"]]);
    const [mainC, sideC] = [oids[1]!, oids[2]!];
    const shared = { state: "failed", code: "UNSUPPORTED_HUNK_PROFILE", result: { reason: "shared-repository", remedy: { text: PROFILE_TEXTS["shared-repository"] } } };
    await withWsl(w, "t047-shared", async (s) => {
      const v = await viewOf(s, r);
      expect({
        revert: await refused(s, v, r, "history-revert-files", mainC, ["f.txt"]),
        reset: await refused(s, v, r, "history-reset-files", mainC, ["f.txt"]),
        revertLines: await refused(s, v, r, "history-revert-lines", mainC, ["f.txt"], { hunk: 0 }),
        pick: await refused(s, v, r, "history-cherry-pick-files", sideC, ["g.txt"]),
        resetToCommit: await refused(s, v, r, "history-reset-to-commit-files", sideC, ["g.txt"]),
        pickLines: await refused(s, v, r, "history-cherry-pick-lines", sideC, ["g.txt"], { hunk: 0 }),
      }).toEqual({ revert: shared, reset: shared, revertLines: shared, pick: shared, resetToCommit: shared, pickLines: shared });
    });
  });
});
