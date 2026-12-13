// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T041 (spec US4, FR-035, SC-009): the `searchHistory` path filter in a repository of the distro of `ARBARETO_WSL_DISTRO`. `Local: WSL`, alone.
// The service runs on the `tests/git/bun-runner.ts` shell double, which runs the real wrapper of `src/contracts/wsl-process.json`. The distro Git builds each T014 fixture with `fast-import`.
// Oracle: the distro Git `rev-list` with the contract Δ3 global options and pathspec, in the same repository. The fixtures hold no tag object and no stash, so `--branches --remotes --tags HEAD` names the view start points.
// T051 step 1 found no product source that passes a `GIT_*_PATHSPECS` value into the distro, so this file holds no T051 case.
// Control: drop `--literal-pathspecs` from `oracleSet`; the `a*b[1].txt` and `:(glob)x` comparisons must fail.

import { describe, expect } from "bun:test";
import { OBJECT_MISSING_REMEDY } from "../../src/git-service/status";
import { printOrigin } from "../origin";
import { pathGitVersion, pathStream, type PathCommit } from "../git/history-path-facts";
import { allFilterRows, allRows, type Searched } from "../git/history-view-harness";
import { gitOut, gitRun, importStream } from "../git/remote-fixtures";
import type { Service } from "../git/service-harness";
import { hostOf, open, type Repo, request, useWorkbenchWsl, W, withWsl } from "./workbench-wsl-harness";
import type { WslHost } from "./wsl-host";

for (const module of ["history-view", "history-search", "commands"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
printOrigin("./history-path-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

// ---- The T014 fixtures (tests/git/history-path.test.ts) ----

const RENAMES: PathCommit[] = [
  { mark: 1, time: 100, label: "add-f", changes: [["f.txt", "one\ntwo\nthree\nfour\n"]] },
  { mark: 2, time: 200, label: "edit-f", from: 1, changes: [["f.txt", "one\ntwo\nthree\nfour\nfive\n"]] },
  { mark: 3, time: 300, label: "other", from: 2, changes: [["o.txt", "o\n"]] },
  { mark: 4, time: 400, label: "rename", from: 3, changes: [["f.txt", null], ["g.txt", "one\ntwo\nthree\nfour\nfive\n"]] },
  { mark: 5, time: 500, label: "edit-g", from: 4, changes: [["g.txt", "one\ntwo\nthree\nfour\nfive\nsix\n"]] },
];
const SPECIAL: PathCommit[] = [
  { mark: 1, time: 100, label: "readme", changes: [["readme.txt", "r\n"]] },
  { mark: 2, ref: "refs/heads/special", time: 200, label: "lower", from: 1, changes: [["a.txt", "a\n"]] },
  { mark: 3, ref: "refs/heads/special", time: 300, label: "upper", from: 2, changes: [["A.txt", "A\n"]] },
  { mark: 4, ref: "refs/heads/special", time: 400, label: "star", from: 3, changes: [["a*b[1].txt", "s\n"]] },
  { mark: 5, ref: "refs/heads/special", time: 500, label: "glob-target", from: 4, changes: [["ab1.txt", "g\n"]] },
  { mark: 6, ref: "refs/heads/special", time: 600, label: "magic", from: 5, changes: [[":(glob)x", "m\n"]] },
  { mark: 7, ref: "refs/heads/special", time: 700, label: "magic-target", from: 6, changes: [["x", "x\n"]] },
  { mark: 8, ref: "refs/heads/special", time: 800, label: "dash", from: 7, changes: [["-x", "d\n"]] },
  { mark: 9, ref: "refs/heads/special", time: 900, label: "lower-2", from: 8, changes: [["a.txt", "a2\n"]] },
];
const FOLDERS: PathCommit[] = [
  { mark: 1, time: 100, label: "dir-a", changes: [["dir/a.txt", "a\n"], ["top.txt", "t\n"]] },
  { mark: 2, time: 200, label: "dir-sub", from: 1, changes: [["dir/sub/b.txt", "b\n"]] },
  { mark: 3, time: 300, label: "top", from: 2, changes: [["top.txt", "t2\n"]] },
  { mark: 4, time: 400, label: "dir2", from: 3, changes: [["dir2/x.txt", "x\n"]] },
  { mark: 5, time: 500, label: "dir-a-2", from: 4, changes: [["dir/a.txt", "a2\n"]] },
];
const SUBMODULE: PathCommit[] = [
  { mark: 1, time: 100, label: "readme", changes: [["readme.txt", "r\n"]] },
  { mark: 2, time: 200, label: "add-sub", from: 1, changes: [["sub", { gitlink: "1".repeat(40) }]] },
  { mark: 3, time: 300, label: "readme-2", from: 2, changes: [["readme.txt", "r2\n"]] },
  { mark: 4, time: 400, label: "move-sub", from: 3, changes: [["sub", { gitlink: "2".repeat(40) }]] },
];
const MERGES: PathCommit[] = [
  { mark: 1, time: 100, label: "root", changes: [["p", "0\n"], ["q", "0\n"]] },
  { mark: 2, time: 200, label: "a", from: 1, changes: [["q", "a\n"]] },
  { mark: 3, ref: "refs/heads/side", time: 300, label: "b", from: 1, changes: [["p", "b\n"]] },
  { mark: 4, time: 400, label: "merge", from: 2, merge: [3], changes: [["p", "merged\n"]] },
  { mark: 5, time: 500, label: "late", from: 4, changes: [["late", "l\n"]] },
];
const MERGE_CASES: [string[], string[]][] = [
  [["p"], ["merge", "b", "root"]],
  [["q"], ["a", "root"]],
  [["late"], ["late"]],
];
// Contract Δ3 "Path names": the WSL route keeps `repoPathRefusal` only, so `sub\b` is one Linux file name beside the folder file `sub/b`.
const BACKSLASH: PathCommit[] = [
  { mark: 1, time: 100, label: "both", changes: [["sub\\b", "backslash 1\n"], ["sub/b", "slash 1\n"]] },
  { mark: 2, time: 200, label: "slash", from: 1, changes: [["sub/b", "slash 2\n"]] },
  { mark: 3, time: 300, label: "backslash", from: 2, changes: [["sub\\b", "backslash 2\n"]] },
];

let builds = 0;
let versionShown = false;
interface Built {
  r: Repo;
  oid: (label: string) => string;
}

function build(w: WslHost, name: string, commits: readonly PathCommit[]): Built {
  const h = hostOf(w);
  if (!versionShown) {
    console.log(`T041 distro Git ${pathGitVersion(h)}@${w.distro}`);
    versionShown = true;
  }
  const r: Repo = { w, h, dir: `${h.root}/t041-${name}-${++builds}` };
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", r.dir]);
  const marks = importStream(h, r.dir, [pathStream(commits)]);
  gitRun(h, r.dir, ["reset", "-q", "--hard", "main"]);
  return { r, oid: (label) => marks.get(commits.find((c) => c.label === label)!.mark)! };
}

// A clone in the distro from a `file://` URL. `extra` holds the depth or filter options.
function cloneOf(source: Repo, name: string, extra: string[]): Repo {
  const dir = `${source.h.root}/t041-${name}-${++builds}`;
  gitRun(source.h, source.h.root, ["clone", "-q", "--no-local", ...extra, `file://${source.dir}`, dir]);
  return { ...source, dir };
}

const lines = (text: string) => text.split("\n").filter((l) => l !== "");
// Contract Δ3 `searchHistory` command in the distro. `--no-lazy-fetch` keeps a partial clone unchanged.
function oracleSet(r: Repo, paths: readonly string[], text?: string): string[] {
  const encoding = text === undefined ? [] : ["-c", "i18n.logOutputEncoding=UTF-8"];
  const grep = text === undefined ? [] : ["--fixed-strings", "--regexp-ignore-case", `--grep=${text}`];
  const args = ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs", ...encoding, "rev-list", "--date-order", ...grep, "--branches", "--remotes", "--tags", "HEAD", ...(paths.length === 0 ? [] : ["--", ...paths])];
  return lines(gitOut(r.h, r.dir, args, { env: { LC_ALL: "C.UTF-8" } })).toSorted();
}
const isShallow = (r: Repo) => gitOut(r.h, r.dir, ["rev-parse", "--is-shallow-repository"]).trim() === "true";

// ---- Service steps ----

interface Viewed {
  repositoryId: string;
  viewId: string;
  rows: number;
}
async function viewOf(s: Service, r: Repo): Promise<Viewed> {
  const { repositoryId, generation } = await open(s, r.w, r.dir);
  const opened = await request<{ viewId: string }>(s, "openHistory", { scope: "all" }, { repositoryId, repositoryGeneration: generation });
  expect({ state: opened.state, code: opened.code }).toEqual({ state: "succeeded", code: undefined });
  const loaded = await request<{ rows: number; complete: boolean }>(s, "loadHistory", { viewId: opened.result!.viewId, need: { end: true } }, { repositoryId });
  expect({ state: loaded.state, complete: loaded.result?.complete }).toEqual({ state: "succeeded", complete: true });
  return { repositoryId, viewId: opened.result!.viewId, rows: loaded.result!.rows };
}

// SC-009: the match count and the filter rows equal the distro set. The filter rows keep the view order.
async function check(s: Service, v: Viewed, r: Repo, paths: readonly string[], text?: string): Promise<string[]> {
  const label = `${JSON.stringify(paths)}${text === undefined ? "" : ` text ${text}`}`;
  const expected = oracleSet(r, paths, text);
  const sent = s.send("searchHistory", { viewId: v.viewId, ...(paths.length === 0 ? {} : { paths }), ...(text === undefined ? {} : { text }) }, { repositoryId: v.repositoryId });
  const searchId = await s.operationId(sent);
  const done = await s.response<Searched>(sent, 300_000);
  expect({ label, state: done.state, code: done.code, result: done.result }).toEqual({ label, state: "succeeded", code: undefined, result: { matches: expected.length, shallow: isShallow(r) } });
  const got = (await allFilterRows(s, v.repositoryId, v.viewId, searchId, expected.length)).map((row) => row.oid);
  const view = (await allRows(s, v.repositoryId, v.viewId, v.rows)).map((row) => row.oid);
  expect({ label, set: got.toSorted(), order: got }).toEqual({ label, set: expected, order: view.filter((oid) => expected.includes(oid)) });
  return got;
}

describe("the path filter against the distro Git (SC-009)", () => {
  W("each T014 fixture: the filter rows equal the distro rev-list with the same paths and flags", (w) =>
    withWsl(w, "t041-sets", async (s) => {
      const renames = build(w, "renames", RENAMES);
      const rv = await viewOf(s, renames.r);
      for (const paths of [["g.txt"], ["f.txt"], ["f.txt", "g.txt"]]) await check(s, rv, renames.r, paths);
      await check(s, rv, renames.r, ["g.txt"], "EDIT");
      // Letter case, a glob, a pathspec magic, and an option name stay literal (contract Δ3 `--literal-pathspecs`).
      const special = build(w, "special", SPECIAL);
      const sv = await viewOf(s, special.r);
      for (const paths of [["A.txt"], ["a.txt"], ["a*b[1].txt"], [":(glob)x"], ["-x"], ["A.txt", "-x"]]) await check(s, sv, special.r, paths);
      const folders = build(w, "folders", FOLDERS);
      const fv = await viewOf(s, folders.r);
      for (const paths of [["dir"], ["dir/sub"], ["dir2"]]) await check(s, fv, folders.r, paths);
      const submodule = build(w, "submodule", SUBMODULE);
      await check(s, await viewOf(s, submodule.r), submodule.r, ["sub"]);
      const merges = build(w, "merges", MERGES);
      const mv = await viewOf(s, merges.r);
      for (const [paths, labels] of MERGE_CASES) {
        const found = await check(s, mv, merges.r, paths);
        expect({ paths, found: found.toSorted() }).toEqual({ paths, found: labels.map(merges.oid).toSorted() });
      }
      const backslash = build(w, "backslash", BACKSLASH);
      const found = await check(s, await viewOf(s, backslash.r), backslash.r, ["sub\\b"]);
      expect(found.toSorted()).toEqual(["both", "backslash"].map(backslash.oid).toSorted());
    }),
  );

  W("a shallow clone: the filter rows equal the distro rev-list in the clone, and the result states the shallow scope", (w) =>
    withWsl(w, "t041-shallow", async (s) => {
      const source = build(w, "shallow-source", MERGES);
      const clone = cloneOf(source.r, "shallow", ["--depth=2", "--single-branch", "--branch", "main"]);
      expect(isShallow(clone)).toBe(true);
      const v = await viewOf(s, clone);
      for (const paths of [["p"], ["q"], ["late"]]) await check(s, v, clone, paths);
    }),
  );

  W("a treeless clone: the path search ends with OBJECT_MISSING and the remedy, fetches nothing, and the view stays fresh", (w) =>
    withWsl(w, "t041-treeless", async (s) => {
      const source = build(w, "treeless-source", MERGES);
      gitRun(source.r.h, source.r.dir, ["config", "uploadpack.allowFilter", "true"]);
      const clone = cloneOf(source.r, "treeless", ["--filter=tree:0", "--no-checkout"]);
      const rootTree = gitOut(source.r.h, source.r.dir, ["rev-parse", `${source.oid("root")}^{tree}`]).trim();
      const v = await viewOf(s, clone);
      const from = s.runner.calls.length;
      const response = await request<Searched>(s, "searchHistory", { viewId: v.viewId, paths: ["p"] }, { repositoryId: v.repositoryId });
      expect({ state: response.state, code: response.code, result: response.result }).toEqual({ state: "failed", code: "OBJECT_MISSING", result: { reason: "object-missing", remedy: { text: OBJECT_MISSING_REMEDY, command: null } } });
      const calls = s.runner.calls.slice(from);
      expect(calls.filter((c) => c.arguments.includes("rev-list")).map((c) => [c.environmentPolicy, c.arguments[0]])).toEqual([["search", "--no-lazy-fetch"]]);
      expect(calls.filter((c) => c.environmentPolicy === "network" || c.environmentPolicy === "remote" || c.arguments.includes("fetch"))).toEqual([]);
      // The root tree is still absent from the clone (git-cat-file(1) `-e` exits nonzero for a missing object).
      expect(gitRun(clone.h, clone.dir, ["--no-lazy-fetch", "cat-file", "-e", rootTree], { allowExit: [0, 1, 128] }).exitCode).not.toBe(0);
      // Data-model §2: the view takes a load and a text search, each equal to the distro Git.
      const loaded = await request<{ rows: number; complete: boolean }>(s, "loadHistory", { viewId: v.viewId, need: { end: true } }, { repositoryId: v.repositoryId });
      const all = lines(gitOut(clone.h, clone.dir, ["--no-lazy-fetch", "rev-list", "--branches", "--remotes", "--tags", "HEAD"]));
      expect({ state: loaded.state, result: loaded.result }).toEqual({ state: "succeeded", result: { rows: all.length, complete: true } });
      await check(s, v, clone, [], "merge");
    }),
  );
});
