// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T034: `reviewWorkbench` and `runWorkbench` with the widened `cherry-pick` (feature 017 contract Δ3, data-model §5, plan.md D7, research.md R6, FR-052 to FR-056, SC-006).
// The oracle is Git's own `cherry-pick [-x] <oldest> … <newest>` on a copy. No message text decides.
// Control: send the commits newest first; the order case must fail.
// In-the-way control: skip the check of the picked paths; the untracked and ignored cases must fail.

import { expect } from "bun:test";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { printOrigin } from "../origin";
import { historyLoadArgs } from "../../src/git-service/commands";
import { useFixtureRoot } from "./fixture-root";
import { fiCommit, type FiCommit } from "./fixtures";
import { describeGit } from "./git-binary";
import { fc, gitOut, gitPaths, gitRun, importStream, markers, refMap, type GitHost } from "./remote-fixtures";
import { caseTest, keepConfigs, type RegistrationResult, type Service, type ServiceResponse } from "./service-harness";
import { ANY_EXIT, hostFor, INTEGRATE_ENV, native, refreshIndex, register, repoShape, TIMEOUT_MS, until, withSync as syncService } from "./sync-harness";
import { hookEvents, logHooks } from "./workbench-fixtures";

const withSync = (name: string, body: (service: Service) => Promise<void>) => syncService(name, (service) => keepConfigs(service, body));

for (const module of ["commit-actions", "workbench-commands"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T034";
const SHELL = ["shell-double"] as const;
const L = "--no-lazy-fetch";
const MAIN = "refs/heads/main";
const SUCCEEDED = { state: "succeeded", code: undefined };
const WITH_EFFECTS = { state: "failed-with-effects", code: "FAILED_WITH_EFFECTS" };
const outcome = (r: { state: string; code?: string }) => ({ state: r.state, code: r.code });
const refusal = (r: ServiceResponse<unknown>) => ({ ...outcome(r), result: r.result });
// The schema rejects the payload before any read.
const INVALID = { state: "rejected", code: "INVALID_REQUEST", result: undefined };
// The review refuses the payload after its reads.
const UNORDERED = { state: "failed", code: "INVALID_REQUEST", result: undefined };
const unavailable = (reason: string, extra: object = {}) => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason, ...extra } });

interface Reviewed {
  plan: { commits: string[]; parents: unknown[]; mainline: number | null; branch: string; ignoredReplaced?: number };
  workbenchToken: string;
}
interface PickRun {
  action: string;
  head: { state: string; target?: string; oid?: string };
  refs: { ref: string }[];
  operationState: string;
  unmerged: number;
}

const PICK = (commits: string[], recordOrigin = false) => ({ action: "cherry-pick", commits, mainline: null, recordOrigin });
const review = (service: Service, r: RegistrationResult, payload: object) => service.request<Reviewed>("reviewWorkbench", payload, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
const sendRun = (service: Service, r: RegistrationResult, token: string) => service.send("runWorkbench", { workbenchToken: token, start: true }, { repositoryId: r.repositoryId });
const steps = (service: Service, from = 0) => service.runner.calls.slice(from).filter((c) => c.environmentPolicy === "integrate").map((c) => [...c.arguments]);
const own = (commits: string[], recordOrigin = false) => ["cherry-pick", ...(recordOrigin ? ["-x"] : []), ...commits];
const stateOf = (h: GitHost, repo: string) => ({ ...repoShape(h, repo), refs: refMap(h, repo), headOid: gitRun(h, repo, ["rev-parse", "--verify", "-q", "HEAD"], { allowExit: [0, 1] }).stdout.toString("utf8").trim() });

async function reviewed(service: Service, r: RegistrationResult, payload: object): Promise<Reviewed> {
  const response = await review(service, r, payload);
  expect({ payload, ...outcome(response), result: response.state === "succeeded" ? "result" : response.result }).toEqual({ payload, ...SUCCEEDED, result: "result" });
  return response.result!;
}

async function approved(service: Service, repo: string): Promise<RegistrationResult> {
  const r = await register(service, repo);
  if ((await service.readTrust(r.repositoryId)).result!.approvalRequired.workbench) expect((await service.approveTrust(r.repositoryId, "cherry-pick")).state).toBe("succeeded");
  return r;
}

interface Fixture {
  repo: string;
  base: string;
  // topic commits oldest first: t1 adds t.txt, t2 and t3 edit it, so another order stops.
  topic: string[];
  m1: string;
  merge: string;
  // ten: ten commits, each adds its own file.
  ten: string[];
}

// A later topic commit has an older commit time, so the commit times alone give the wrong order.
const skewed = (c: Omit<FiCommit, "time">): Buffer => fiCommit({ ...c, time: 1_700_000_000 - c.mark * 100 });

// main: base → m1. topic: t1 → t2 → t3. side: s1, then the merge of x1. ten: n1 … n10. `bulk` holds `bulk` commits.
function build(h: GitHost, name: string, bulk = 0): Fixture {
  const repo = `${h.root}/${name}`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
  for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) gitRun(h, repo, ["config", key, value]);
  const marks = importStream(h, repo, [
    fc({ mark: 1, message: "base\n", files: { "a.txt": "a\n" } }),
    fc({ mark: 2, message: "m1\n", from: 1, files: { "b.txt": "b\n" } }),
    skewed({ mark: 3, ref: "refs/heads/topic", message: "t1\n", from: 1, files: { "t.txt": "1\n" } }),
    skewed({ mark: 4, ref: "refs/heads/topic", message: "t2\n", from: 3, files: { "t.txt": "1\n2\n" } }),
    skewed({ mark: 5, ref: "refs/heads/topic", message: "t3\n", from: 4, files: { "t.txt": "1\n2\n3\n" } }),
    fc({ mark: 6, ref: "refs/heads/side", message: "s1\n", from: 1, files: { "s.txt": "s\n" } }),
    fc({ mark: 7, ref: "refs/heads/xbr", message: "x1\n", from: 1, files: { "x.txt": "x\n" } }),
    fc({ mark: 8, ref: "refs/heads/side", message: "merge x1\n", from: 6, merge: [7], files: { "x.txt": "x\n" } }),
    ...Array.from({ length: 10 }, (_, i) => fc({ mark: 10 + i, ref: "refs/heads/ten", message: `n${i + 1}\n`, from: i === 0 ? 1 : 9 + i, files: { [`n${i + 1}.txt`]: `${i + 1}\n` } })),
    ...Array.from({ length: bulk }, (_, i) => fc({ mark: 100 + i, ref: "refs/heads/bulk", message: `k${i}\n`, from: i === 0 ? 1 : 99 + i, files: { [`k${i}.txt`]: `${i}\n` } })),
  ]);
  gitRun(h, repo, ["reset", "-q", "--hard", "main"]);
  return { repo, base: marks.get(1)!, topic: [3, 4, 5].map((m) => marks.get(m)!), m1: marks.get(2)!, merge: marks.get(8)!, ten: Array.from({ length: 10 }, (_, i) => marks.get(10 + i)!) };
}

describeGit("cherry-pick of several commits (T034)", () => {
  let copies = 0;
  const copyOf = (h: GitHost, repo: string) => {
    const to = `${h.root}/copy-${++copies}`;
    h.copy(repo, to);
    return refreshIndex(h, to);
  };

  // The service runs the pick; Git's own command runs on a copy; both states must be equal.
  async function oracle(h: GitHost, name: string, commits: (f: Fixture) => string[], recordOrigin: boolean): Promise<void> {
    const f = build(h, name);
    const o = copyOf(h, f.repo);
    const old = gitOut(h, f.repo, ["rev-parse", "HEAD"]).trim();
    const picked = commits(f);
    await withSync(`t034-${name}`, async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, PICK(picked, recordOrigin));
      // Research.md D-2: only a single commit names its parents.
      const parents = picked.length === 1 ? [{ oid: f.base, subject: "base" }] : [];
      expect({ name, plan: rv.plan }).toEqual({ name, plan: { commits: picked, parents, mainline: null, branch: MAIN } });
      const from = service.runner.calls.length;
      const response = await service.response<PickRun>(sendRun(service, r, rv.workbenchToken));
      expect({ name, steps: steps(service, from) }).toEqual({ name, steps: [[L, ...own(picked, recordOrigin)]] });
      expect({ name, ...outcome(response) }).toEqual({ name, ...SUCCEEDED });
      const now = gitOut(h, f.repo, ["rev-parse", "HEAD"]).trim();
      expect({ name, result: response.result }).toEqual({ name, result: { action: "cherry-pick", head: { state: "branch", target: MAIN, oid: now }, refs: [{ ref: MAIN }], operationState: "normal", unmerged: 0 } });
      expect({ name, count: gitOut(h, f.repo, ["rev-list", "--count", `${old}..HEAD`]).trim() }).toEqual({ name, count: String(picked.length) });
    });
    gitRun(h, o, own(picked, recordOrigin), { env: INTEGRATE_ENV });
    expect({ name, state: stateOf(h, f.repo) }).toEqual({ name, state: stateOf(h, o) });
    if (recordOrigin) expect({ name, message: gitOut(h, f.repo, ["log", "-1", "--format=%B"]) }).toEqual({ name, message: gitOut(h, o, ["log", "-1", "--format=%B"]) });
  }

  caseTest(TASK, "SC-006 and FR-053: three clean commits picked oldest first equal Git's own cherry-pick on a copy", SHELL, () => oracle(hostFor("t034-three"), "three", (f) => f.topic, false), TIMEOUT_MS);

  caseTest(TASK, "FR-053: the reverse row order of the History walk gives the step order under clock skew, and Git applies the commits in that order", SHELL, async () => {
    const h = hostFor("t034-order");
    await oracle(h, "order", (f) => {
      // The app's own History walk shows no parent before its child (git-rev-list(1) `--date-order`), so the renderer sends the reverse rows.
      const rows = gitOut(h, f.repo, historyLoadArgs(), { input: Buffer.from("topic\n^main\n") }).trim().split("\n").map((line) => line.split(" ")[0]!);
      expect(gitOut(h, f.repo, ["rev-list", "--no-walk=sorted", ...f.topic]).trim().split("\n")).toEqual(f.topic);
      expect(rows).toEqual([...f.topic].reverse());
      return [...rows].reverse();
    }, false);
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-055: -x on one commit and on three commits equals Git's own cherry-pick -x on a copy", SHELL, async () => {
    const h = hostFor("t034-x");
    await oracle(h, "x-one", (f) => [f.topic[0]!], true);
    await oracle(h, "x-three", (f) => f.topic, true);
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-052 and FR-054: a merge commit in a selection, a commit on the branch, 101 commits, no commit, a duplicate, a moved branch, and a dirty tree refuse before any step; every byte stays", SHELL, async () => {
    const h = hostFor("t034-refusals");
    const f = build(h, "refusals", 200);
    const bulk = gitOut(h, f.repo, ["rev-list", "--reverse", "bulk", "^main"]).trim().split("\n");
    expect(bulk.length).toBe(200);
    const before = stateOf(h, f.repo);
    await withSync("t034-refusals", async (service) => {
      const r = await approved(service, f.repo);
      const cases: [string, string[], { state: string; code: string; result: unknown }][] = [
        ["merge last", [f.topic[0]!, f.merge], unavailable("merge-in-selection")],
        ["merge first", [f.merge, f.topic[0]!], unavailable("merge-in-selection")],
        ["on the branch", [f.topic[0]!, f.m1], unavailable("already-on-branch", { commit: f.m1 })],
        ["an old commit of the branch", [f.topic[0]!, f.base], unavailable("already-on-branch", { commit: f.base })],
        ["101 commits", bulk.slice(0, 101), unavailable("limit")],
        ["no commit", [], INVALID],
        ["duplicate", [f.topic[0]!, f.topic[0]!], INVALID],
        // Git's ancestry decides the order: a commit after its descendant refuses.
        ["newest first", [...f.topic].reverse(), UNORDERED],
        ["a parent after an unrelated commit and its child", [f.topic[1]!, f.ten[0]!, f.topic[0]!], UNORDERED],
        ["a parent after its child, before an unrelated commit", [f.topic[1]!, f.topic[0]!, f.ten[0]!], UNORDERED],
        ["an ancestor after its descendant, with a gap", [f.topic[2]!, f.topic[0]!], UNORDERED],
        ["an old commit of the branch after a gap", [f.topic[0]!, f.topic[2]!, f.base], unavailable("already-on-branch", { commit: f.base })],
        ["a parent and its child after their descendant", [f.topic[2]!, f.topic[0]!, f.topic[1]!], UNORDERED],
      ];
      for (const [name, commits, want] of cases) expect({ name, ...refusal(await review(service, r, PICK(commits))) }).toEqual({ name, ...want });
      // The reads take all commits at once, so their number does not grow with the selection: 100 adjacent commits, and 100 commits with a gap between each two.
      for (const commits of [bulk.slice(0, 100), bulk.filter((_, i) => i % 2 === 0)]) {
        const from = service.runner.calls.length;
        expect({ picked: commits.length, ...outcome(await review(service, r, PICK(commits))) }).toEqual({ picked: 100, ...SUCCEEDED });
        expect(service.runner.calls.length - from).toBeLessThan(20);
      }
      expect(steps(service)).toEqual([]);
    });
    expect(stateOf(h, f.repo)).toEqual(before);
    // A branch move between the review and the run gives STALE_REVIEW, and no step starts.
    await withSync("t034-stale", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, PICK(f.topic));
      gitRun(h, f.repo, ["commit", "-q", "--allow-empty", "-m", "external"]);
      const moved = stateOf(h, f.repo);
      expect(outcome(await service.response(sendRun(service, r, rv.workbenchToken)))).toEqual({ state: "failed", code: "STALE_REVIEW" });
      expect(steps(service)).toEqual([]);
      expect(stateOf(h, f.repo)).toEqual(moved);
    });
    gitRun(h, f.repo, ["reset", "-q", "--hard", "main@{1}"]);
    h.write(`${f.repo}/a.txt`, "a edited\n");
    const dirty = stateOf(h, f.repo);
    await withSync("t034-dirty", async (service) => {
      const r = await approved(service, f.repo);
      expect(refusal(await review(service, r, PICK(f.topic)))).toEqual(unavailable("dirty-tree"));
      expect(steps(service)).toEqual([]);
    });
    expect(stateOf(h, f.repo)).toEqual(dirty);
  }, TIMEOUT_MS);

  // git-fast-import(1) `filedelete` before the blank line that ends the commit.
  const without = (commit: Buffer, path: string) => Buffer.concat([commit.subarray(0, -1), Buffer.from(`D ${path}\n\n`)]);

  // main is `way`: its last commit del deletes gone.txt. drop deletes only.txt, which main never had. root is a second history.
  function wayFixture(h: GitHost, name: string) {
    const f = build(h, name);
    const marks = importStream(h, f.repo, [
      fc({ mark: 1, ref: "refs/heads/way", message: "way base\n", files: { "a.txt": "a\n", "gone.txt": "gone\n" } }),
      without(fc({ mark: 2, ref: "refs/heads/way", message: "del\n", from: 1 }), "gone.txt"),
      fc({ mark: 3, ref: "refs/heads/drop", message: "drop base\n", files: { "a.txt": "a\n", "only.txt": "o\n" } }),
      without(fc({ mark: 4, ref: "refs/heads/drop", message: "drop\n", from: 3, files: { "d/new.txt": "n\n" } }), "only.txt"),
      fc({ mark: 5, ref: "refs/heads/root", message: "root\n", files: { "root.txt": "r\n" } }),
    ]);
    gitRun(h, f.repo, ["reset", "-q", "--hard", "way"]);
    return { ...f, del: marks.get(2)!, drop: marks.get(4)!, root: marks.get(5)! };
  }
  const REVERT = (commit: string) => ({ action: "revert-commit", commit, mainline: null });

  caseTest(TASK, "010 FR-043: an untracked file or folder at a path that the first picked commit or the revert writes refuses the review with UNTRACKED_IN_WAY, and no other untracked file does", SHELL, async () => {
    const h = hostFor("t034-way");
    const f = wayFixture(h, "way");
    const inWay = (...paths: string[]) => ({ state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths, more: 0 } });
    const merge = (mainline: number) => ({ ...PICK([f.merge]), mainline });
    const cases: [string, Record<string, string>, object, ReturnType<typeof inWay> | null][] = [
      ["the first of three commits", { "n1.txt": "mine\n" }, PICK(f.ten.slice(0, 3)), inWay("n1.txt")],
      // Git stops at the third commit and keeps the file.
      ["the last of three commits", { "n3.txt": "mine\n" }, PICK(f.ten.slice(0, 3)), null],
      ["a folder at a file path", { "n1.txt/x": "mine\n" }, PICK(f.ten.slice(0, 3)), inWay("n1.txt")],
      ["a file at a folder path", { d: "mine\n" }, PICK([f.drop]), inWay("d")],
      ["one commit", { "n1.txt": "mine\n" }, PICK([f.ten[0]!]), inWay("n1.txt")],
      ["a root commit", { "root.txt": "mine\n" }, PICK([f.root]), inWay("root.txt")],
      ["mainline 1 brings x.txt", { "x.txt": "mine\n" }, merge(1), inWay("x.txt")],
      ["mainline 2 brings s.txt", { "x.txt": "mine\n" }, merge(2), null],
      ["the revert of a delete", { "gone.txt": "mine\n" }, REVERT(f.del), inWay("gone.txt")],
      ["a path that no commit names", { "z.txt": "mine\n" }, PICK(f.ten.slice(0, 3)), null],
      // Git writes nothing at only.txt, because both sides have no such file.
      ["a path that the commit deletes", { "only.txt": "mine\n" }, PICK([f.drop]), null],
    ];
    await withSync("t034-way", async (service) => {
      const r = await approved(service, f.repo);
      for (const [name, files, payload, want] of cases) {
        for (const [path, text] of Object.entries(files)) h.write(`${f.repo}/${path}`, text);
        const response = await review(service, r, payload);
        expect({ name, ...(want === null ? outcome(response) : refusal(response)) }).toEqual({ name, ...(want ?? SUCCEEDED) });
        for (const path of Object.keys(files)) rmSync(native(`${f.repo}/${path.split("/")[0]!}`), { recursive: true });
      }
      expect(steps(service)).toEqual([]);
      // An untracked file that comes after the review gives STALE_REVIEW.
      const rv = await reviewed(service, r, PICK(f.ten.slice(0, 3)));
      h.write(`${f.repo}/n1.txt`, "mine\n");
      const before = stateOf(h, f.repo);
      expect(outcome(await service.response(sendRun(service, r, rv.workbenchToken)))).toEqual({ state: "failed", code: "STALE_REVIEW" });
      expect(steps(service)).toEqual([]);
      expect(stateOf(h, f.repo)).toEqual(before);
      rmSync(native(`${f.repo}/n1.txt`));
      // Git replaces an empty folder.
      mkdirSync(native(`${f.repo}/n1.txt`));
      const empty = await reviewed(service, r, PICK(f.ten.slice(0, 1)));
      expect(empty.plan.ignoredReplaced).toBeUndefined();
      expect(outcome(await service.response(sendRun(service, r, empty.workbenchToken)))).toEqual(SUCCEEDED);
      // The deleted path does not stop Git either.
      h.write(`${f.repo}/only.txt`, "mine\n");
      const kept = await reviewed(service, r, PICK([f.drop]));
      expect(outcome(await service.response(sendRun(service, r, kept.workbenchToken)))).toEqual(SUCCEEDED);
      expect(h.read(`${f.repo}/only.txt`)?.toString()).toBe("mine\n");
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "010 FR-044: the review counts the ignored files that one pick, several picks, or a revert replaces, and Git replaces them", SHELL, async () => {
    const h = hostFor("t034-ignored");
    const cases: [string, string[], (f: ReturnType<typeof wayFixture>) => object, number | undefined][] = [
      ["one", ["n1.txt"], (f) => PICK([f.ten[0]!]), 1],
      ["several", ["n2.txt", "n3.txt"], (f) => PICK(f.ten.slice(0, 3)), 2],
      ["revert", ["gone.txt"], (f) => REVERT(f.del), 1],
      ["none", ["z.txt"], (f) => PICK([f.ten[0]!]), undefined],
    ];
    for (const [name, paths, payload, want] of cases) {
      const f = wayFixture(h, `ignored-${name}`);
      h.write(`${gitPaths(h, f.repo, ["info/exclude"])[0]!}`, `${paths.join("\n")}\n`);
      for (const path of paths) h.write(`${f.repo}/${path}`, "mine\n");
      await withSync(`t034-ignored-${name}`, async (service) => {
        const r = await approved(service, f.repo);
        const rv = await reviewed(service, r, payload(f));
        expect({ name, ignoredReplaced: rv.plan.ignoredReplaced }).toEqual({ name, ignoredReplaced: want });
        expect({ name, ...outcome(await service.response(sendRun(service, r, rv.workbenchToken))) }).toEqual({ name, ...SUCCEEDED });
      });
      for (const path of paths) expect({ name, path, mine: h.read(`${f.repo}/${path}`)?.toString() === "mine\n" }).toEqual({ name, path, mine: want === undefined });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "SC-007: the hooks run only after the workbench approval, and the hook log equals Git's own cherry-pick of three commits on a copy", SHELL, async () => {
    const h = hostFor("t034-hooks");
    const f = build(h, "hooks");
    const o = copyOf(h, f.repo);
    const [log, oracleLog] = [`${h.root}/hooks.log`, `${h.root}/hooks-oracle.log`];
    logHooks(gitPaths(h, f.repo, ["hooks"])[0]!, log);
    logHooks(gitPaths(h, o, ["hooks"])[0]!, oracleLog);
    await withSync("t034-hooks", async (service) => {
      const r = await register(service, f.repo);
      expect((await service.readTrust(r.repositoryId)).result!.approvalRequired.workbench).toBe(true);
      expect(refusal(await review(service, r, PICK(f.topic)))).toEqual({ state: "failed", code: "TRUST_REQUIRED", result: { trustGate: "repository" } });
      expect({ steps: steps(service), log: existsSync(native(log)) }).toEqual({ steps: [], log: false });
      expect((await service.approveTrust(r.repositoryId, "cherry-pick")).state).toBe("succeeded");
      const rv = await reviewed(service, r, PICK(f.topic));
      expect(outcome(await service.response(sendRun(service, r, rv.workbenchToken)))).toEqual(SUCCEEDED);
    });
    gitRun(h, o, own(f.topic), { env: INTEGRATE_ENV });
    expect(hookEvents(native(log)).length).toBeGreaterThan(0);
    expect(h.read(log)?.toString()).toEqual(h.read(oracleLog)?.toString());
    expect(stateOf(h, f.repo)).toEqual(stateOf(h, o));
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-056: Cancel during a ten-commit pick gives failed-with-effects, and the fresh reads report Git's actual state with no rollback", SHELL, async () => {
    const h = hostFor("t034-cancel");
    const f = build(h, "cancel");
    const old = gitOut(h, f.repo, ["rev-parse", "HEAD"]).trim();
    const [count, started, stop] = [`${h.root}/cancel.count`, `${h.root}/cancel.started`, `${h.root}/cancel.release`];
    // The hook runs in the process tree of `git cherry-pick`. After the third commit it waits at most 30 seconds.
    h.write(`${gitPaths(h, f.repo, ["hooks"])[0]!}/post-commit`, `#!/bin/sh\necho x >> '${count}'\n[ "$(wc -l < '${count}')" -eq 3 ] || exit 0\n: > '${started}'\ni=0\nwhile [ ! -f '${stop}' ] && [ $i -lt 300 ]; do sleep 0.1; i=$((i+1)); done\nexit 0\n`);
    try {
      await withSync("t034-cancel", async (service) => {
        const r = await approved(service, f.repo);
        const rv = await reviewed(service, r, PICK(f.ten));
        const requestId = sendRun(service, r, rv.workbenchToken);
        await until(() => existsSync(native(started)), "third post-commit hook", 30_000);
        await service.cancel(await service.operationId(requestId));
        const response = await service.response<PickRun>(requestId);
        expect(outcome(response)).toEqual(WITH_EFFECTS);
        const now = gitOut(h, f.repo, ["rev-parse", "HEAD"]).trim();
        const marks = markers(h, f.repo);
        const state = marks.includes("CHERRY_PICK_HEAD") ? "cherry-picking" : marks.includes("sequencer") ? "sequencer-active" : "normal";
        const res = response.result!;
        expect({ head: res.head, refs: res.refs, operationState: res.operationState }).toEqual({ head: { state: "branch", target: MAIN, oid: now }, refs: [{ ref: MAIN }], operationState: state });
        // Git keeps the commits that it made. No step returns the branch to the old HEAD.
        expect(now).not.toBe(old);
        expect(Number(gitOut(h, f.repo, ["rev-list", "--count", `${old}..HEAD`]).trim())).toBeGreaterThanOrEqual(3);
        expect(steps(service).length).toBe(1);
      });
    } finally {
      h.write(stop, "");
      gitRun(h, f.repo, ["cherry-pick", "--quit"], { allowExit: ANY_EXIT });
      rmSync(native(`${h.root}/cancel.count`), { force: true });
    }
  }, TIMEOUT_MS);
});
