// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T013 and T014: the path filter of `searchHistory` through the in-process service (plan.md D1 to D3, D8; contract Δ3 `searchHistory`; data-model §1 and §2).
// Spec FR-003, FR-004, FR-010 to FR-016, FR-037, SC-001. The oracles run the test Git: `rev-list` with the same paths and flags, and the full `rev-list --parents` for the edges.

import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { SearchHistoryResult } from "../../src/contracts/envelope";
import { HISTORY_FILTER_PATH_BYTES, HISTORY_LOAD_MARGIN } from "../../src/contracts/limits";
import { SearchMerge } from "../../src/git-service/history-search";
import { HistoryTopology } from "../../src/git-service/history-topology";
import { OBJECT_MISSING_REMEDY } from "../../src/git-service/status";
import { printOrigin } from "../origin";
import { PERF_CACHE_ROOT } from "../windows/perf-fixtures";
import { FIXTURE_ROOT, fixtureDir, ownedGit, serviceEnv, useFixtureRoot } from "./fixture-root";
import { shallowCommits, startPoints } from "./history-fixtures";
import { IMPORT, isSubsequence, ORDER_BREAK, pathStream, type PathCommit } from "./history-path-facts";
import { H1MP, H200KP, HOT_EVERY, HOT_PATH, pathCase, pathFixture } from "./history-path-fixtures";
import {
  allFilterRows,
  commitGraphFiles,
  filterOracle,
  filterRows,
  fits,
  git,
  gitPath,
  gitText,
  isLoad,
  isProbe,
  load,
  markedRows,
  opened,
  oracle,
  rows,
  search,
  waitFor,
  wrongCells,
  wrongReduced,
  type Searched,
} from "./history-view-harness";
import { caseTest, openService, type Service, type ServiceResponse } from "./service-harness";

printOrigin("../../src/git-service/history-view.ts", import.meta.dir);
printOrigin("../../src/git-service/history-search.ts", import.meta.dir);
printOrigin("../../src/git-service/commands.ts", import.meta.dir);

const TASK = "T014";
const SHELL = ["shell-double"] as const;
const TIMEOUT_MS = 300_000;
const LARGE_TIMEOUT_MS = 30 * 60_000;
// 002 spec SC-010: a search cancel stops within 1 s, and no process of it remains after 5 s.
const CANCEL_MS = 1_000;
const END_MS = 5_000;
// Contract Δ5: the UTF-8 bytes of one filter path.
const PATH_BYTES = 4096;

useFixtureRoot();

async function withService(name: string, body: (service: Service) => Promise<void>, options: { historyViewCommits?: number; environment?: Record<string, string> } = {}): Promise<void> {
  const service = await openService({ git: gitPath(), name, watchHints: false, ...options });
  try {
    await body(service);
  } finally {
    await service.dispose();
  }
}

// A path search: `rev-list` without `--parents`, with `--` before the paths. A probe step names its own folder.
const isPathSearch = (call: { arguments: readonly string[]; script?: string }) => !isProbe(call) && call.arguments.includes("rev-list") && !call.arguments.includes("--parents") && call.arguments.includes("--");

// A repository with the imported commits and main checked out.
function buildRepo(name: string, commits: readonly PathCommit[], options: { graph?: boolean } = {}): { repo: string; oid: (label: string) => string } {
  const repo = fixtureDir(`${name}/repo`);
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, [...IMPORT, "--export-marks=.git/arbareto-marks"], { input: pathStream(commits) });
  const marksFile = join(repo, ".git", "arbareto-marks");
  const marks = new Map(readFileSync(marksFile, "utf8").trim().split("\n").map((l) => l.split(" ") as [string, string]));
  rmSync(marksFile);
  git(repo, ["reset", "-q", "--hard"]);
  if (options.graph === true) git(repo, ["commit-graph", "write", "--reachable"]);
  return { repo, oid: (label) => marks.get(`:${commits.find((c) => c.label === label)!.mark}`)! };
}

// Contract Δ3 command with the view start points: Git's own path-limited set.
function pathOracle(repo: string, paths: readonly string[], text?: string): string[] {
  const starts = startPoints(gitPath(), FIXTURE_ROOT, repo);
  const encoding = text === undefined ? [] : ["-c", "i18n.logOutputEncoding=UTF-8"];
  const grep = text === undefined ? [] : ["--fixed-strings", "--regexp-ignore-case", `--grep=${text}`];
  const args = ["--no-optional-locks", "--literal-pathspecs", ...encoding, "rev-list", "--date-order", ...grep, "--stdin", "--", ...paths];
  return gitText(repo, args, { input: Buffer.from(starts.map((s) => `${s}\n`).join("")), env: { LC_ALL: "C.UTF-8" } })
    .split("\n")
    .filter((l) => l !== "");
}

const payload = (viewId: string, paths: readonly string[], text?: string) => ({ viewId, paths, ...(text === undefined ? {} : { text }) });

// One registration per repository and service.
const registered = new WeakMap<Service, Map<string, { repositoryId: string; generation: number }>>();
async function registerOnce(service: Service, repo: string): Promise<{ repositoryId: string; generation: number }> {
  const known = registered.get(service) ?? new Map<string, { repositoryId: string; generation: number }>();
  registered.set(service, known);
  const found = known.get(repo);
  if (found !== undefined) return found;
  const { repositoryId, generation } = await service.register(repo);
  known.set(repo, { repositoryId, generation });
  return { repositoryId, generation };
}

async function startPathSearch(service: Service, repositoryId: string, viewId: string, paths: readonly string[], text?: string): Promise<{ request: string; searchId: string }> {
  const request = service.send("searchHistory", payload(viewId, paths, text), { repositoryId });
  return { request, searchId: await service.operationId(request) };
}

async function pathSearch(service: Service, repositoryId: string, viewId: string, paths: readonly string[], text?: string): Promise<ServiceResponse<Searched>> {
  const response = await service.request<Searched>("searchHistory", payload(viewId, paths, text), { repositoryId });
  if (response.result !== undefined) fits(SearchHistoryResult, response.result);
  return response;
}

// Data-model §2: a failed path walk ends only its search. The view takes a load and a text search, and its rows stay.
async function stillFresh(service: Service, repositoryId: string, viewId: string): Promise<void> {
  const loaded = await load(service, repositoryId, viewId, { end: true });
  expect({ state: loaded.state, result: loaded.result }).toEqual({ state: "succeeded", result: { rows: MERGES.length, complete: true } });
  const text = await search(service, repositoryId, viewId, "merge");
  expect({ state: text.state, result: text.result }).toEqual({ state: "succeeded", result: { matches: 1, shallow: false } });
  expect((await rows(service, repositoryId, viewId, { row: 0 }, 1)).result).toMatchObject({ target: "found" });
}

// SC-001: the filter rows equal Git's path-limited set in view order. Each cell and reduced edge equals the oracle over the full parents (002 FR-033).
// Highlight mode marks each view row by the same set (spec FR-014). No commit-graph file appears.
async function checkSearch(service: Service, repo: string, paths: readonly string[], text?: string): Promise<{ stream: string[]; view: string[] }> {
  const label = `${repo} ${JSON.stringify(paths)}${text === undefined ? "" : ` text ${text}`}`;
  const view = oracle(repo);
  const shallow = shallowCommits(gitPath(), FIXTURE_ROOT, repo);
  const stream = pathOracle(repo, paths, text);
  const expected = filterOracle(view, new Set(stream), shallow);
  expect({ label, set: expected.oids.toSorted() }).toEqual({ label, set: stream.toSorted() });
  const graphs = commitGraphFiles(repo);
  const { repositoryId, generation } = await registerOnce(service, repo);
  const opening = await opened(service, repositoryId, generation);
  const { request, searchId } = await startPathSearch(service, repositoryId, opening.viewId, paths, text);
  const done = await service.response<Searched>(request);
  expect({ label, state: done.state, result: done.result }).toEqual({ label, state: "succeeded", result: { matches: stream.length, shallow: shallow.size > 0 } });
  const got = await allFilterRows(service, repositoryId, opening.viewId, searchId, stream.length);
  expect({ label, oids: got.map((r) => r.oid), cells: wrongCells(got, expected.cells), reduced: wrongReduced(got, expected.reduced) }).toEqual({ label, oids: expected.oids, cells: [], reduced: [] });
  const marked = await markedRows(service, repositoryId, opening.viewId, searchId, { row: 0 }, view.length);
  expect({ label, marks: marked.result!.rows!.map((r) => r.match) }).toEqual({ label, marks: view.map((r) => stream.includes(r.oid)) });
  expect(commitGraphFiles(repo)).toEqual(graphs);
  return { stream, view: view.map((r) => r.oid) };
}

// git mv f.txt g.txt: a delete and an add of the same blob, between two edits.
const RENAMES: PathCommit[] = [
  { mark: 1, time: 100, label: "add-f", changes: [["f.txt", "one\ntwo\nthree\nfour\n"]] },
  { mark: 2, time: 200, label: "edit-f", from: 1, changes: [["f.txt", "one\ntwo\nthree\nfour\nfive\n"]] },
  { mark: 3, time: 300, label: "other", from: 2, changes: [["o.txt", "o\n"]] },
  { mark: 4, time: 400, label: "rename", from: 3, changes: [["f.txt", null], ["g.txt", "one\ntwo\nthree\nfour\nfive\n"]] },
  { mark: 5, time: 500, label: "edit-g", from: 4, changes: [["g.txt", "one\ntwo\nthree\nfour\nfive\nsix\n"]] },
];

// Names that a pathspec magic, a glob, an option, or letter case would change. They sit on branch `special`, which Windows never checks out.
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
const SPECIAL_PATHS = [["A.txt"], ["a.txt"], ["a*b[1].txt"], [":(glob)x"], ["-x"], ["A.txt", "-x"]];

// A folder, a subfolder, and a sibling whose name starts with the folder name. Content carries a canary for the log check (spec FR-037).
const CANARY = "arbareto-canary-content-7d3b";
const FOLDERS: PathCommit[] = [
  { mark: 1, time: 100, label: "dir-a", changes: [["dir/a.txt", `${CANARY}\n`], ["top.txt", "t\n"]] },
  { mark: 2, time: 200, label: "dir-sub", from: 1, changes: [["dir/sub/b.txt", "b\n"]] },
  { mark: 3, time: 300, label: "top", from: 2, changes: [["top.txt", "t2\n"]] },
  { mark: 4, time: 400, label: "dir2", from: 3, changes: [["dir2/x.txt", "x\n"]] },
  { mark: 5, time: 500, label: "dir-a-2", from: 4, changes: [["dir/a.txt", "a2\n"]] },
];

// A gitlink at `sub`. The submodule commits need not exist.
const SUBMODULE: PathCommit[] = [
  { mark: 1, time: 100, label: "readme", changes: [["readme.txt", "r\n"]] },
  { mark: 2, time: 200, label: "add-sub", from: 1, changes: [["sub", { gitlink: "1".repeat(40) }]] },
  { mark: 3, time: 300, label: "readme-2", from: 2, changes: [["readme.txt", "r2\n"]] },
  { mark: 4, time: 400, label: "move-sub", from: 3, changes: [["sub", { gitlink: "2".repeat(40) }]] },
];

// The merge M changes p against both parents, and keeps q of its first parent. The root adds p and q; `late` comes after the root.
const MERGES: PathCommit[] = [
  { mark: 1, time: 100, label: "root", changes: [["p", "0\n"], ["q", "0\n"]] },
  { mark: 2, time: 200, label: "a", from: 1, changes: [["q", "a\n"]] },
  { mark: 3, ref: "refs/heads/side", time: 300, label: "b", from: 1, changes: [["p", "b\n"]] },
  { mark: 4, time: 400, label: "merge", from: 2, merge: [3], changes: [["p", "merged\n"]] },
  { mark: 5, time: 500, label: "late", from: 4, changes: [["late", "l\n"]] },
];
// [paths, the labels of the expected set]: the merge in and out of the set, and the root in and out of the set.
const MERGE_CASES: [string[], string[]][] = [
  [["p"], ["merge", "b", "root"]],
  [["q"], ["a", "root"]],
  [["late"], ["late"]],
];

// A file with a non-UTF-8 name beside a UTF-8 sibling in one folder, on branch `raw`, which Windows never checks out (spec SC-001).
const RAW_NAME = Buffer.concat([Buffer.from("nu/"), Buffer.from([0xff, 0xfe]), Buffer.from(".txt")]);
const RAW: PathCommit[] = [
  { mark: 1, time: 100, label: "readme", changes: [["readme.txt", "r\n"]] },
  { mark: 2, ref: "refs/heads/raw", time: 200, label: "raw-1", from: 1, changes: [[RAW_NAME, "1\n"]] },
  { mark: 3, ref: "refs/heads/raw", time: 300, label: "ok-1", from: 2, changes: [["nu/ok.txt", "1\n"]] },
  { mark: 4, ref: "refs/heads/raw", time: 400, label: "raw-2", from: 3, changes: [[RAW_NAME, "2\n"]] },
  { mark: 5, ref: "refs/heads/raw", time: 500, label: "ok-2", from: 4, changes: [["nu/ok.txt", "2\n"]] },
];

// One line of `count` commits. Each changes `c`. The commits at `marks` also change `p`.
function chain(count: number, marks: readonly number[]): PathCommit[] {
  return Array.from({ length: count }, (_, i) => ({
    mark: i + 1,
    time: 1_767_225_600 + i,
    label: `c${i + 1}`,
    ...(i === 0 ? {} : { from: i }),
    changes: [["c", `${i + 1}\n`] as [string, string], ...(marks.includes(i + 1) ? [["p", `${i + 1}\n`] as [string, string]] : [])],
  }));
}

describe("the match set and the edges against Git (SC-001, FR-010, FR-011)", () => {
  caseTest(
    TASK,
    "each fixture, with and without a commit-graph: the filter rows equal rev-list with the same paths and flags, and each edge equals the oracle over the full parents",
    SHELL,
    () =>
      withService("t014-sets", async (service) => {
        for (const graph of [false, true]) {
          const tag = graph ? "cg" : "plain";
          // The order-break fixture (plan.md D8). An ordered merge would make this view stale.
          const broken = buildRepo(`t014-order-${tag}`, ORDER_BREAK, { graph });
          const { stream, view } = await checkSearch(service, broken.repo, ["p"]);
          console.log(`OBSERVATION ${TASK}: order-break ${tag}: the path stream is ${isSubsequence(stream, view) ? "" : "not "}a subsequence of the view order`);
          const renames = buildRepo(`t014-renames-${tag}`, RENAMES, { graph });
          for (const paths of [["g.txt"], ["f.txt"], ["f.txt", "g.txt"]]) await checkSearch(service, renames.repo, paths);
          // Text plus path: AND in one search (spec FR-009).
          await checkSearch(service, renames.repo, ["g.txt"], "EDIT");
          const special = buildRepo(`t014-special-${tag}`, SPECIAL, { graph });
          for (const paths of SPECIAL_PATHS) await checkSearch(service, special.repo, paths);
          const folders = buildRepo(`t014-folders-${tag}`, FOLDERS, { graph });
          for (const paths of [["dir"], ["dir/sub"], ["dir2"]]) await checkSearch(service, folders.repo, paths);
          const submodule = buildRepo(`t014-submodule-${tag}`, SUBMODULE, { graph });
          await checkSearch(service, submodule.repo, ["sub"]);
          const merges = buildRepo(`t014-merges-${tag}`, MERGES, { graph });
          for (const [paths, labels] of MERGE_CASES) {
            const { stream: found } = await checkSearch(service, merges.repo, paths);
            expect({ paths, found: found.toSorted() }).toEqual({ paths, found: labels.map(merges.oid).toSorted() });
          }
          const raw = buildRepo(`t014-raw-${tag}`, RAW, { graph });
          const { stream: folder } = await checkSearch(service, raw.repo, ["nu"]);
          expect(folder.toSorted()).toEqual(["raw-1", "ok-1", "raw-2", "ok-2"].map(raw.oid).toSorted());
          await checkSearch(service, raw.repo, ["nu/ok.txt"]);
        }
        // The service log holds no file content (spec FR-037).
        expect(JSON.stringify(service.log())).not.toContain(CANARY);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "an inherited GIT_ICASE_PATHSPECS or GIT_GLOB_PATHSPECS does not reach the path search, so A.txt and a*b[1].txt stay literal (T012)",
    SHELL,
    async () => {
      const special = buildRepo("t014-env", SPECIAL);
      for (const variable of ["GIT_ICASE_PATHSPECS", "GIT_GLOB_PATHSPECS"]) {
        await withService(`t014-env-${variable.toLowerCase()}`, async (service) => {
          for (const paths of [["A.txt"], ["a*b[1].txt"]]) await checkSearch(service, special.repo, paths);
        }, { environment: serviceEnv({ [variable]: "1" }) });
      }
    },
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "a shallow clone: the filter rows equal rev-list in the clone, and the result states the shallow scope (spec FR-016)",
    SHELL,
    () =>
      withService("t014-shallow", async (service) => {
        const source = buildRepo("t014-shallow-source", MERGES);
        const folder = fixtureDir("t014-shallow");
        git(folder, ["clone", "-q", "--no-local", "--depth=2", "--single-branch", "--branch", "main", pathToFileURL(source.repo).href, "repo"]);
        const repo = join(folder, "repo");
        expect(shallowCommits(gitPath(), FIXTURE_ROOT, repo).size).toBeGreaterThan(0);
        for (const paths of [["p"], ["q"], ["late"]]) await checkSearch(service, repo, paths);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "a treeless partial clone: the path search ends with OBJECT_MISSING and the remedy, and the view stays fresh for loads and a text search (spec FR-016, data-model §2)",
    SHELL,
    () =>
      withService("t014-treeless", async (service) => {
        const source = buildRepo("t014-treeless-source", MERGES);
        git(source.repo, ["config", "uploadpack.allowFilter", "true"]);
        const folder = fixtureDir("t014-treeless");
        git(folder, ["clone", "-q", "--no-local", "--filter=tree:0", "--no-checkout", pathToFileURL(source.repo).href, "repo"]);
        const repo = join(folder, "repo");
        const { repositoryId, generation } = await service.register(repo);
        const opening = await opened(service, repositoryId, generation);
        const response = await pathSearch(service, repositoryId, opening.viewId, ["p"]);
        expect({ state: response.state, code: response.code, result: response.result }).toEqual({ state: "failed", code: "OBJECT_MISSING", result: { reason: "object-missing", remedy: { text: OBJECT_MISSING_REMEDY, command: null } } });
        // One path search under policy `search`, and no fetch: `--no-lazy-fetch` holds, and no call takes a network policy.
        expect(service.runner.calls.filter(isPathSearch).map((c) => [c.environmentPolicy, c.arguments[0]])).toEqual([["search", "--no-lazy-fetch"]]);
        expect(service.runner.calls.filter((c) => c.environmentPolicy === "network" || c.environmentPolicy === "remote")).toEqual([]);
        await stillFresh(service, repositoryId, opening.viewId);
      }),
    TIMEOUT_MS,
  );
});

describe("a failed path walk without a promisor remote (contract Δ3, 001 §7)", () => {
  caseTest(
    TASK,
    "a nonzero exit of the path search in a repository without a promisor remote gives GIT_FAILED, and the view and the repository stay available",
    SHELL,
    () =>
      withService("t014-exit", async (service) => {
        const { repo } = buildRepo("t014-exit", MERGES);
        const { repositoryId, generation } = await service.register(repo);
        const opening = await opened(service, repositoryId, generation);
        service.runner.inject.exit = (call) => (isPathSearch(call) ? 128 : undefined);
        let response: ServiceResponse<Searched>;
        try {
          response = await pathSearch(service, repositoryId, opening.viewId, ["p"]);
        } finally {
          service.runner.inject.exit = undefined;
        }
        expect({ state: response.state, code: response.code, result: response.result }).toEqual({ state: "failed", code: "GIT_FAILED", result: {} });
        await stillFresh(service, repositoryId, opening.viewId);
        // No object is known to be missing, so the repository is not marked unavailable, and the same view finds the path commits.
        const again = await pathSearch(service, repositoryId, opening.viewId, ["p"]);
        expect({ state: again.state, result: again.result }).toEqual({ state: "succeeded", result: { matches: 3, shallow: false } });
      }),
    TIMEOUT_MS,
  );
});

describe("path checks and the probe skip (FR-003, FR-004, FR-014, contract Δ3)", () => {
  caseTest(
    TASK,
    "each refused path gives its reason, and no Git process starts",
    SHELL,
    () =>
      withService("t014-refused", async (service) => {
        const { repo } = buildRepo("t014-refused", FOLDERS);
        const { repositoryId, generation } = await service.register(repo);
        const opening = await opened(service, repositoryId, generation);
        const distinct = (n: number, bytes: number) => Array.from({ length: n }, (_, i) => String.fromCharCode(0x61 + i).repeat(bytes));
        const cases: [string[], string][] = [
          [[""], "path"],
          [["nu/\ud800"], "path"],
          [["\udc00a"], "path"],
          [["a\0b"], "path"],
          [["/a"], "path"],
          [["a/"], "path"],
          [["a//b"], "path"],
          [["."], "path"],
          [[".."], "path"],
          [["./a"], "path"],
          [["a/./b"], "path"],
          [["a/../b"], "path"],
          [["a/.."], "path"],
          // Contract Δ3 "Path names": Git for Windows reads these as path syntax. The device form names no file, so no network path reaches Git.
          ...(process.platform === "win32" ? ([[["x\\..\\other"], "path"], [["a:x"], "path"], [["dir", "\\\\.\\C:\\nonexist_zz9\\x"], "path"]] as [string[], string][]) : []),
          [["dir", "top.txt", "dir"], "path-repeat"],
          [["x".repeat(PATH_BYTES + 1)], "length"],
          [["é".repeat(PATH_BYTES / 2 + 1)], "length"],
          [[...distinct(4, PATH_BYTES), "z"], "length"],
        ];
        expect(4 * PATH_BYTES).toBe(HISTORY_FILTER_PATH_BYTES);
        for (const [paths, reason] of cases) {
          const calls = service.runner.calls.length;
          const response = await pathSearch(service, repositoryId, opening.viewId, paths);
          expect({ paths: paths.map((p) => p.slice(0, 12)), state: response.state, code: response.code, result: response.result, runs: service.runner.calls.length - calls }).toEqual({ paths: paths.map((p) => p.slice(0, 12)), state: "rejected", code: "UNSUPPORTED_FILTER_TEXT", result: { reason }, runs: 0 });
        }
        // The text checks run first and keep their 002 reasons.
        const both = await pathSearch(service, repositoryId, opening.viewId, ["dir"], "a\nb");
        expect({ state: both.state, code: both.code, result: both.result }).toEqual({ state: "rejected", code: "UNSUPPORTED_FILTER_TEXT", result: { reason: "line-break" } });
        // The bounds themselves pass: one path of 4,096 bytes, and four paths of 16,384 bytes together.
        for (const paths of [["x".repeat(PATH_BYTES)], distinct(4, PATH_BYTES)]) {
          const response = await pathSearch(service, repositoryId, opening.viewId, paths);
          expect({ state: response.state, result: response.result }).toEqual({ state: "succeeded", result: { matches: 0, shallow: false } });
        }
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "a path-only search runs no matching probe, and a search with text and paths runs it first (002 FR-025, contract Δ3)",
    SHELL,
    () =>
      withService("t014-probe", async (service) => {
        const { repo } = buildRepo("t014-probe", RENAMES);
        const { repositoryId, generation } = await service.register(repo);
        const opening = await opened(service, repositoryId, generation);
        const only = await pathSearch(service, repositoryId, opening.viewId, ["g.txt"]);
        expect({ state: only.state, probes: service.runner.calls.filter(isProbe).length }).toEqual({ state: "succeeded", probes: 0 });
        const searches = service.runner.calls.filter(isPathSearch);
        expect(searches.map((c) => c.environmentPolicy)).toEqual(["search"]);
        const withText = await pathSearch(service, repositoryId, opening.viewId, ["g.txt"], "edit");
        expect(withText.state).toBe("succeeded");
        expect(service.runner.calls.filter(isProbe).length).toBeGreaterThan(0);
      }),
    TIMEOUT_MS,
  );
});

describe("the unordered merge into the view (FR-012, FR-015, data-model §2)", () => {
  const fake = (n: number) => n.toString(16).padStart(40, "f");

  // Each case injects the path search stdout into a complete view of 5 commits. The bound is 10 rows.
  async function injected(name: string, stdout: (oid: (label: string) => string) => string[], expectation: { state: string; code: string | undefined; result: Searched }, stale: boolean): Promise<void> {
    await withService(
      name,
      async (service) => {
        const fixture = buildRepo(name, MERGES);
        const { repositoryId, generation } = await service.register(fixture.repo);
        const opening = await opened(service, repositoryId, generation);
        // The view holds its rows before the search, so a stale view must keep them.
        expect((await load(service, repositoryId, opening.viewId, { end: true })).result).toEqual({ rows: MERGES.length, complete: true });
        service.runner.inject.stdout = (call) => (isPathSearch(call) ? Buffer.from(stdout(fixture.oid).map((o) => `${o}\n`).join("")) : undefined);
        let response: ServiceResponse<Searched>;
        let searchId: string;
        try {
          const started = await startPathSearch(service, repositoryId, opening.viewId, ["p"]);
          searchId = started.searchId;
          response = await service.response<Searched>(started.request);
        } finally {
          service.runner.inject.stdout = undefined;
        }
        expect({ state: response.state, code: response.code, result: response.result }).toEqual(expectation);
        if (!stale) return;
        // Contract Δ8: a stale view keeps its rows and refuses loads and searches with its code, and no Git process starts.
        expect((await filterRows(service, repositoryId, opening.viewId, searchId, { row: 0 }, 1)).code).toBe("UNKNOWN_TARGET");
        const calls = service.runner.calls.length;
        const refusedLoad = await load(service, repositoryId, opening.viewId, { row: 0 });
        expect({ state: refusedLoad.state, code: refusedLoad.code }).toEqual({ state: "failed", code: expectation.code });
        const refusedSearch = await pathSearch(service, repositoryId, opening.viewId, ["p"]);
        expect({ state: refusedSearch.state, code: refusedSearch.code }).toEqual({ state: "failed", code: expectation.code });
        expect(service.runner.calls.length).toBe(calls);
        expect((await rows(service, repositoryId, opening.viewId, { row: 0 }, 1)).result).toMatchObject({ target: "found" });
      },
      { historyViewCommits: 10 },
    );
  }

  caseTest(TASK, "matches in reversed view order give the full set in view order (data-model §2 unordered mode)", SHELL, () =>
    injected("t014-reversed", (oid) => ["root", "b", "merge"].map(oid), { state: "succeeded", code: undefined, result: { matches: 3, shallow: false } }, false), TIMEOUT_MS);

  caseTest(TASK, "one flag more than HISTORY_VIEW_COMMITS fails with HISTORY_CHANGED reason order, and the view goes stale (spec FR-015)", SHELL, () =>
    injected("t014-bound", () => Array.from({ length: 11 }, (_, i) => fake(i)), { state: "failed", code: "HISTORY_CHANGED", result: { reason: "order" } }, true), TIMEOUT_MS);

  caseTest(TASK, "a repeated OID fails with MALFORMED_GIT_OUTPUT, and the view goes stale (spec FR-015)", SHELL, () =>
    injected("t014-repeat", (oid) => [oid("merge"), oid("b"), oid("merge")], { state: "failed", code: "MALFORMED_GIT_OUTPUT", result: {} }, true), TIMEOUT_MS);

  caseTest(TASK, "an OID without a row below served at the end check fails with HISTORY_CHANGED reason order, and the view goes stale", SHELL, () =>
    injected("t014-outside", (oid) => [oid("merge"), fake(1)], { state: "failed", code: "HISTORY_CHANGED", result: { reason: "order" } }, true), TIMEOUT_MS);

  caseTest(
    TASK,
    "before the stream ends no row is known and no count is final; after it, the end check waits for the load of the search",
    SHELL,
    () =>
      withService("t014-states", async (service) => {
        const marks = [1, 1500, 3000];
        const { repo, oid } = buildRepo("t014-states", chain(3000, marks));
        const { repositoryId, generation } = await service.register(repo);
        const opening = await opened(service, repositoryId, generation);
        const first = await load(service, repositoryId, opening.viewId, { row: 0 });
        expect(first.result).toEqual({ rows: 1 + 2 * HISTORY_LOAD_MARGIN, complete: false });

        // 1. The stream holds its first chunk, and the load of the search ends.
        const holdStream = service.runner.pauseStdout(isPathSearch);
        let searchId: string;
        let request: string;
        let streaming: { operationId: string; phase?: string; counters: Record<string, number> }[];
        try {
          ({ request, searchId } = await startPathSearch(service, repositoryId, opening.viewId, ["p"]));
          await waitFor("the load of the search", () => service.runner.calls.some((c) => isLoad(c) && c.operationId === searchId && c.exit !== undefined));
          const marked = await markedRows(service, repositoryId, opening.viewId, searchId, { row: 0 }, 8);
          expect(marked.result!.rows!.map((r) => r.match)).toEqual(Array(8).fill(null));
          expect(service.responses.some((r) => r.requestId === request)).toBe(false);
          streaming = (service.progress as typeof streaming).filter((e) => e.operationId === searchId && e.phase === "history-search");
        } finally {
          holdStream();
        }
        // Contract Δ3 "Progress": in unordered mode, `matches` and `settled` stay 0 until the stream ends.
        expect(streaming.length).toBeGreaterThan(0);
        expect(streaming.filter((e) => e.counters.matches !== 0 || e.counters.settled !== 0)).toEqual([]);
        const done = await service.response<Searched>(request);
        expect({ state: done.state, result: done.result }).toEqual({ state: "succeeded", result: { matches: 3, shallow: false } });
        const got = await allFilterRows(service, repositoryId, opening.viewId, searchId, 3);
        expect(got.map((r) => r.oid)).toEqual(marks.toReversed().map((m) => oid(`c${m}`)));

        // 2. The stream ends while the load of the next search holds its second chunk. The search ends only after the load.
        const fresh = await opened(service, repositoryId, generation);
        await load(service, repositoryId, fresh.viewId, { row: 0 });
        let chunks = 0;
        const holdLoad = service.runner.pauseStdout((call) => isLoad(call) && ++chunks > 1);
        try {
          const next = await startPathSearch(service, repositoryId, fresh.viewId, ["p"]);
          await waitFor("the path search exit", () => service.runner.calls.some((c) => isPathSearch(c) && c.operationId === next.searchId && c.exit !== undefined));
          expect(service.responses.some((r) => r.requestId === next.request)).toBe(false);
          // The stream ended, so each served row knows its state. Row 0 is commit 3000, which changes p.
          const top = await markedRows(service, repositoryId, fresh.viewId, next.searchId, { row: 0 }, 2);
          expect(top.result!.rows!.map((r) => r.match)).toEqual([true, false]);
          request = next.request;
        } finally {
          holdLoad();
        }
        expect((await service.response<Searched>(request)).result).toEqual({ matches: 3, shallow: false });
      }),
    TIMEOUT_MS,
  );
});

describe("bounds and lifecycle (002 SC-010, contract Δ3 and Δ8)", () => {
  caseTest(
    TASK,
    "a view stopped at the 002 commit bound: a path search ends limited with HISTORY_VIEW_COMMITS and starts no Git process",
    SHELL,
    () =>
      withService(
        "t014-limit",
        async (service) => {
          const { repo } = buildRepo("t014-limit", chain(20, [1, 20]));
          const { repositoryId, generation } = await service.register(repo);
          const opening = await opened(service, repositoryId, generation);
          const loaded = await load(service, repositoryId, opening.viewId, { end: true });
          expect(loaded.result).toEqual({ rows: 10, complete: false, reason: "HISTORY_VIEW_COMMITS" });
          const calls = service.runner.calls.length;
          const limited = await pathSearch(service, repositoryId, opening.viewId, ["p"]);
          expect({ state: limited.state, code: limited.code, result: limited.result, runs: service.runner.calls.length - calls }).toEqual({ state: "limited", code: "OUTPUT_LIMIT", result: { reason: "HISTORY_VIEW_COMMITS" }, runs: 0 });
        },
        { historyViewCommits: 10 },
      ),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    `Cancel stops a path search and its load within ${CANCEL_MS} ms, no process remains after ${END_MS} ms, and the loaded rows stay`,
    SHELL,
    () =>
      withService("t014-cancel", async (service) => {
        const { repo } = buildRepo("t014-cancel", chain(3000, [1, 3000]));
        const { repositoryId, generation } = await service.register(repo);
        const opening = await opened(service, repositoryId, generation);
        const release = service.runner.pauseStdout(isLoad);
        let response: ServiceResponse<Searched>;
        let searchId: string;
        let stopped: number;
        try {
          const started = await startPathSearch(service, repositoryId, opening.viewId, ["p"]);
          searchId = started.searchId;
          await waitFor("the path search and its load", () => service.runner.calls.some((c) => isPathSearch(c) && c.operationId === searchId) && service.runner.calls.some((c) => isLoad(c) && c.operationId === searchId));
          const start = performance.now();
          await service.cancel(searchId);
          response = await service.response<Searched>(started.request);
          stopped = performance.now() - start;
        } finally {
          release();
        }
        expect({ state: response.state, fast: stopped <= CANCEL_MS, matches: response.result?.matches }).toEqual({ state: "canceled", fast: true, matches: undefined });
        await waitFor("no process of the search", () => service.runner.liveRecorded() === 0, END_MS);
        expect((await filterRows(service, repositoryId, opening.viewId, searchId, { row: 0 }, 1)).code).toBe("UNKNOWN_TARGET");
        expect((await load(service, repositoryId, opening.viewId, { row: 0 })).state).toBe("succeeded");
      }),
    TIMEOUT_MS,
  );
});

describe("SearchMerge unordered mode (data-model §2)", () => {
  const oid = (n: number) => n.toString(16).padStart(40, "0");
  // A line of 4 rows: oid(1) is the newest, and oid(4) is the root.
  function line(): HistoryTopology {
    const topology = new HistoryTopology("sha1");
    topology.beginStep();
    expect(topology.push(new TextEncoder().encode(`${oid(1)} ${oid(2)}\n${oid(2)} ${oid(3)}\n${oid(3)} ${oid(4)}\n${oid(4)}\n`))).toBeNull();
    return topology;
  }

  test("matches in any order: nothing is known before the end, and the rows rise after it", () => {
    const merge = new SearchMerge(line(), () => false, 10, true);
    for (const n of [4, 1, 3]) merge.add(oid(n), 4);
    merge.advance(4);
    expect({ count: merge.count, known: merge.known, state: merge.stateOf(0), final: merge.final }).toEqual({ count: 0, known: 0, state: null, final: false });
    merge.endStream(4);
    expect({ count: merge.count, rows: [0, 1, 2].map((q) => merge.rowOf(q)), known: merge.known, final: merge.final, broken: merge.broken, malformed: merge.malformed }).toEqual({ count: 3, rows: [0, 2, 3], known: 4, final: true, broken: false, malformed: false });
  });

  test("a repeated OID sets malformed, one flag above the bound sets broken, and a flag without a row keeps the count non-final", () => {
    const repeat = new SearchMerge(line(), () => false, 10, true);
    repeat.add(oid(2), 4);
    repeat.add(oid(2), 4);
    expect({ malformed: repeat.malformed, broken: repeat.broken }).toEqual({ malformed: true, broken: false });
    const bound = new SearchMerge(line(), () => false, 2, true);
    for (const n of [1, 2, 3]) bound.add(oid(n), 4);
    expect({ malformed: bound.malformed, broken: bound.broken }).toEqual({ malformed: false, broken: true });
    const outside = new SearchMerge(line(), () => false, 10, true);
    outside.add(oid(9), 4);
    outside.endStream(4);
    expect({ waiting: outside.waiting, final: outside.final, count: outside.count }).toEqual({ waiting: 1, final: false, count: 0 });
  });
});

describe("large path fixtures (T013, research.md R6)", () => {
  for (const spec of [H200KP, H1MP]) {
    pathCase(
      "T013",
      `${spec.name}: ${spec.commits} commits, and Git's path-limited log of ${HOT_PATH} lists one commit in ${HOT_EVERY}`,
      spec,
      () => {
        for (const graph of [false, true]) {
          const fixture = pathFixture(gitPath(), spec, graph);
          const facts = fixture.manifest.facts;
          // The cached build lies outside the fixture root, so this read names the cache root as its owned root.
          const hot = Number(ownedGit(gitPath(), PERF_CACHE_ROOT, fixture.repo, ["--no-optional-locks", "--literal-pathspecs", "rev-list", "--count", "--all", "--", HOT_PATH]).toString().trim());
          expect({ commits: facts.commits, hot, recorded: facts.hotCommits, graph: facts.commitGraph }).toEqual({ commits: spec.commits, hot: spec.commits / HOT_EVERY, recorded: spec.commits / HOT_EVERY, graph });
          console.log(`OBSERVATION T013: ${spec.name} ${graph ? "commit-graph" : "no-commit-graph"}: ${facts.commits} commits, ${hot} change ${HOT_PATH}; ${fixture.reused ? "cached" : "built"}`);
        }
      },
      LARGE_TIMEOUT_MS,
    );
  }
});
