// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T007: `reviewWorkbench` and `runWorkbench` with action `reset` (feature 010 contract Δ3, data-model §2 to §6, plan.md D4, SC-001, SC-002, SC-007).
// The oracle is Git's own `reset --<mode>` on a copy. Fresh Git reads decide every expectation, never message text.
// Control: build the Hard candidates from `diff-tree HEAD <target>`; the P4b case must fail. With `diff-index --cached`, the P17 cases and the dirty limit case must fail.

import { expect } from "bun:test";
import { existsSync, lstatSync, rmSync } from "node:fs";
import { DISCARD_CHECK_PATHS } from "../../src/contracts/limits";
import { printOrigin } from "../origin";
import { removeTree, useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { dstMode } from "./git-oracle";
import { fc, fiModes, gitOut, gitPaths, gitRun, importStream, markers, refMap, type GitHost } from "./remote-fixtures";
import type { RecordedCall } from "./bun-runner";
import { caseTest, keepConfigs, siblingDeadline, type RegistrationResult, type Service, type ServiceResponse } from "./service-harness";
import { gitExe, hostFor, native, refreshIndex, register, repoShape, subcommandOf, TIMEOUT_MS, until, withSync as syncService } from "./sync-harness";
import { hookEvents, logHooks } from "./workbench-fixtures";

// FR-005: each case keeps the bytes of every configuration file of the repositories that it registers.
const withSync = (name: string, body: (service: Service) => Promise<void>, options?: Parameters<typeof syncService>[2]) => syncService(name, (service) => keepConfigs(service, body), options);

for (const module of ["commit-actions", "workbench-review", "switch"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T007";
const SIBLING_TIMEOUT_MS = 60_000;
const SHELL = ["shell-double"] as const;
const L = "--no-lazy-fetch";
const MAIN = "refs/heads/main";
const MODES = ["soft", "mixed", "hard"] as const;
type Mode = (typeof MODES)[number];
const SUCCEEDED = { state: "succeeded", code: undefined };
const WITH_EFFECTS = { state: "failed-with-effects", code: "FAILED_WITH_EFFECTS" };
const outcome = (r: { state: string; code?: string }) => ({ state: r.state, code: r.code });
const refusal = (r: ServiceResponse<unknown>) => ({ ...outcome(r), result: r.result });
const unavailable = (reason: string) => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason } });

interface ResetPlan {
  target: string;
  mode: Mode;
  branch: string;
  from: string;
  leave: number;
  gain: number;
  reflogOnly: number;
  forceNote: { trackingRef: string } | null;
  trackedChanges: number;
  ignoredReplaced: number;
}
interface Reviewed {
  action: string;
  plan: ResetPlan;
  workbenchToken: string;
}
interface ResetRun {
  action: string;
  mode: Mode;
  head: { state: string; target?: string; oid?: string };
  refs: { ref: string }[];
  trackedChanges: number;
  outputTail?: string;
}

const RESET = (target: string, mode: Mode) => ({ action: "reset", target, mode });
const review = (service: Service, r: RegistrationResult, payload: object) => service.request<Reviewed>("reviewWorkbench", payload, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
const sendRun = (service: Service, r: RegistrationResult, token: string) => service.send("runWorkbench", { workbenchToken: token, start: true }, { repositoryId: r.repositoryId });

async function reviewed(service: Service, r: RegistrationResult, payload: object): Promise<Reviewed> {
  const response = await review(service, r, payload);
  expect({ ...outcome(response), result: response.state === "succeeded" ? "result" : response.result }).toEqual({ ...SUCCEEDED, result: "result" });
  expect(typeof response.result!.workbenchToken).toBe("string");
  return response.result!;
}

const run = async (service: Service, r: RegistrationResult, payload: object) => service.response<ResetRun>(sendRun(service, r, (await reviewed(service, r, payload)).workbenchToken));
const steps = (service: Service, from = 0) => service.runner.calls.slice(from).filter((c) => c.environmentPolicy === "integrate").map((c) => [...c.arguments]);
const isReset = (call: { arguments: readonly string[] }) => call.arguments[1] === "reset";
// SC-010b: the `conflicted` read and the `detachCommit` read of the review.
const isIndexRead = (call: { arguments: readonly string[] }) => call.arguments.includes("ls-files") && call.arguments.includes("--stage");
const isDetachOf = (oid: string) => (call: { arguments: readonly string[]; input?: Uint8Array }) => call.arguments.includes("cat-file") && call.input !== undefined && Buffer.from(call.input).toString("latin1") === `info ${oid}^{commit}\0`;
// The most calls that ran at once. A call runs from `at` to its exit.
const peak = (calls: readonly RecordedCall[]) => Math.max(...calls.map((c) => calls.filter((d) => d.at <= c.at && c.at < d.at + (d.durationMs ?? Infinity)).length));

// SC-001: HEAD, every ref, the index entries, every working byte, and the markers.
const stateOf = (h: GitHost, repo: string) => ({ ...repoShape(h, repo), refs: refMap(h, repo), headOid: gitRun(h, repo, ["rev-parse", "--verify", "-q", "HEAD"], { allowExit: [0, 1] }).stdout.toString("utf8").trim() });
const count = (h: GitHost, repo: string, args: string[]) => Number(gitOut(h, repo, ["rev-list", "--count", ...args]).trim());
// The tracked records of `status --porcelain=v2 -z --untracked-files=no`. Header lines start with `#`; a rename record holds a second path field.
function trackedRecords(h: GitHost, repo: string): number {
  const fields = gitOut(h, repo, ["status", "--porcelain=v2", "-z", "--untracked-files=no", "--ignore-submodules=dirty"]).split("\0").filter((f) => f !== "");
  let n = 0;
  for (let i = 0; i < fields.length; i++) {
    if (fields[i]!.startsWith("#")) continue;
    n++;
    if (fields[i]!.startsWith("2 ")) i++;
  }
  return n;
}

function initRepo(h: GitHost, path: string): string {
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", path]);
  for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) gitRun(h, path, ["config", key, value]);
  return path;
}

interface Fixture {
  repo: string;
  // Commit labels of the construction.
  c: Record<"base" | "m2" | "m3" | "m4" | "other", string>;
}

// base → m2 → m3 → m4 on main, and `other` from base. m2 writes the in-the-way paths and m3 deletes them again.
// `extra` adds commits after the five marks, from mark 6 on.
function build(h: GitHost, name: string, extra: Buffer[] = []): Fixture {
  const repo = initRepo(h, `${h.root}/${name}`);
  const marks = importStream(h, repo, [
    fc({ mark: 1, message: "base\n", files: { "a.txt": "a\n", "b.txt": "b\n", "p.txt": "p\n", ".gitignore": "*.log\n" } }),
    fc({ mark: 2, message: "m2\n", from: 1, files: { "a.txt": "a2\n", "new.txt": "new target\n", "d/f.txt": "f target\n", dirfile: "dirfile target\n", "build.log": "log target\n" } }),
    fiModes({ mark: 3, message: "m3\n", from: 2, entries: { "new.txt": null, "d/f.txt": null, dirfile: null, "build.log": null, "c.txt": ["100644", "c\n"] } }),
    fc({ mark: 4, message: "m4\n", from: 3, files: { "a.txt": "a4\n", "e.txt": "e\n" } }),
    fc({ mark: 5, ref: "refs/heads/other", message: "other\n", from: 1, files: { "o.txt": "o\n" } }),
    ...extra,
  ]);
  gitRun(h, repo, ["reset", "-q", "--hard", "main"]);
  return { repo, c: { base: marks.get(1)!, m2: marks.get(2)!, m3: marks.get(3)!, m4: marks.get(4)!, other: marks.get(5)! } };
}

// A staged new file (P4d, P4e), an unstaged edit, and an unrelated untracked file.
function dirty(h: GitHost, repo: string): void {
  h.write(`${repo}/staged.txt`, "staged\n");
  gitRun(h, repo, ["add", "--", "staged.txt"]);
  h.write(`${repo}/a.txt`, "a unstaged\n");
  h.write(`${repo}/notes.txt`, "notes\n");
}

async function approved(service: Service, repo: string): Promise<RegistrationResult> {
  const r = await register(service, repo);
  const trust = await service.readTrust(r.repositoryId);
  if (trust.result!.approvalRequired.workbench) expect((await service.approveTrust(r.repositoryId, "reset")).state).toBe("succeeded");
  return r;
}

describeGit("reset current branch to here (T007)", () => {
  let copies = 0;
  const copyOf = (h: GitHost, repo: string) => {
    const to = `${h.root}/copy-${++copies}`;
    h.copy(repo, to);
    return refreshIndex(h, to);
  };

  caseTest(TASK, "SC-001: each mode two commits back on a tree with a staged new file and an unstaged edit equals Git's own reset on a copy; each count equals rev-list --count", SHELL, async () => {
    const h = hostFor("t007-modes");
    for (const mode of MODES) {
      const f = build(h, `modes-${mode}`);
      dirty(h, f.repo);
      const o = copyOf(h, f.repo);
      await withSync(`t007-modes-${mode}`, async (service) => {
        const r = await approved(service, f.repo);
        const rv = await reviewed(service, r, RESET(f.c.m2, mode));
        expect(rv.plan).toEqual({
          target: f.c.m2,
          mode,
          branch: MAIN,
          from: f.c.m4,
          leave: count(h, f.repo, [`${f.c.m2}..HEAD`]),
          gain: count(h, f.repo, [`HEAD..${f.c.m2}`]),
          reflogOnly: count(h, f.repo, ["HEAD", "--not", f.c.m2, "--exclude=main", "--branches", "--tags", "--remotes"]),
          forceNote: null,
          trackedChanges: trackedRecords(h, f.repo),
          ignoredReplaced: 0,
        });
        expect([rv.plan.leave, rv.plan.gain, rv.plan.reflogOnly, rv.plan.trackedChanges]).toEqual([2, 0, 2, 2]);
        const from = service.runner.calls.length;
        const response = await service.response<ResetRun>(sendRun(service, r, rv.workbenchToken));
        expect({ mode, ...outcome(response) }).toEqual({ mode, ...SUCCEEDED });
        expect(steps(service, from)).toEqual([[L, "reset", "--quiet", "--no-recurse-submodules", `--${mode}`, f.c.m2, "--"]]);
        gitRun(h, o, ["reset", "--quiet", "--no-recurse-submodules", `--${mode}`, f.c.m2, "--"]);
        expect(response.result).toEqual({ action: "reset", mode, head: { state: "branch", target: MAIN, oid: f.c.m2 }, refs: [{ ref: MAIN }], trackedChanges: trackedRecords(h, o) });
      });
      expect({ mode, state: stateOf(h, f.repo) }).toEqual({ mode, state: stateOf(h, o) });
      // Git-reset(1) and research.md R2 P4d, P4e: Mixed keeps the staged new file as an untracked file; Hard deletes it. Unrelated untracked files stay.
      expect({ mode, staged: existsSync(native(`${f.repo}/staged.txt`)), notes: h.read(`${f.repo}/notes.txt`)?.toString() }).toEqual({ mode, staged: mode !== "hard", notes: "notes\n" });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "SC-001 and FR-042: a target outside the branch history and a tracking ref that holds a commit that leaves give the counts of rev-list --count and the force note", SHELL, async () => {
    const h = hostFor("t007-outside");
    const f = build(h, "outside");
    const bare = `${h.root}/remote.git`;
    gitRun(h, h.root, ["init", "-q", "--bare", "--", bare]);
    gitRun(h, f.repo, ["config", "remote.origin.url", native(bare)]);
    gitRun(h, f.repo, ["config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"]);
    gitRun(h, f.repo, ["config", "branch.main.remote", "origin"]);
    gitRun(h, f.repo, ["config", "branch.main.merge", MAIN]);
    gitRun(h, f.repo, ["update-ref", "refs/remotes/origin/main", f.c.m3]);
    const o = copyOf(h, f.repo);
    await withSync("t007-outside", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, RESET(f.c.other, "mixed"));
      const counts = {
        leave: count(h, f.repo, [`${f.c.other}..HEAD`]),
        gain: count(h, f.repo, [`HEAD..${f.c.other}`]),
        reflogOnly: count(h, f.repo, ["HEAD", "--not", f.c.other, "--exclude=main", "--branches", "--tags", "--remotes"]),
      };
      expect(counts).toEqual({ leave: 3, gain: 1, reflogOnly: 1 });
      expect(rv.plan).toEqual({ target: f.c.other, mode: "mixed", branch: MAIN, from: f.c.m4, ...counts, forceNote: { trackingRef: "refs/remotes/origin/main" }, trackedChanges: 0, ignoredReplaced: 0 });
      expect(outcome(await service.response<ResetRun>(sendRun(service, r, rv.workbenchToken)))).toEqual(SUCCEEDED);
    });
    gitRun(h, o, ["reset", "--quiet", "--mixed", f.c.other, "--"]);
    expect(stateOf(h, f.repo)).toEqual(stateOf(h, o));
  }, TIMEOUT_MS);

  // UX18: "Undo last commit…" is Soft to the first parent. Nothing that the user staged, edited, or left untracked may go away.
  // Control: send Mixed; the index comparison must fail.
  caseTest(TASK, "UX18: Soft to the first parent keeps every index entry and every working byte, for a plain HEAD and for a merge HEAD", SHELL, async () => {
    const h = hostFor("t007-undo");
    for (const merge of [false, true]) {
      const f = build(h, `undo-${merge}`);
      if (merge) gitRun(h, f.repo, ["-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "merge", "-q", "--no-edit", "--no-ff", "other"]);
      // a.txt is staged with one text and edited again, b.txt is only edited, and staged.txt is new.
      h.write(`${f.repo}/a.txt`, "a staged\n");
      h.write(`${f.repo}/staged.txt`, "staged\n");
      gitRun(h, f.repo, ["add", "--", "a.txt", "staged.txt"]);
      h.write(`${f.repo}/a.txt`, "a unstaged\n");
      h.write(`${f.repo}/b.txt`, "b unstaged\n");
      h.write(`${f.repo}/notes.txt`, "notes\n");
      const undone = gitOut(h, f.repo, ["rev-parse", "HEAD"]).trim();
      const parent = gitOut(h, f.repo, ["rev-parse", "HEAD^1"]).trim();
      const index = () => gitOut(h, f.repo, ["ls-files", "-z", "--stage"]);
      const files = () => ["a.txt", "b.txt", "c.txt", "e.txt", "p.txt", "staged.txt", "notes.txt", ...(merge ? ["o.txt"] : [])].map((path) => [path, h.read(`${f.repo}/${path}`)?.toString()]);
      const before = { index: index(), files: files() };
      await withSync(`t007-undo-${merge}`, async (service) => {
        const r = await approved(service, f.repo);
        const rv = await reviewed(service, r, RESET(parent, "soft"));
        expect({ from: rv.plan.from, leave: rv.plan.leave, gain: rv.plan.gain }).toEqual({ from: undone, leave: merge ? 2 : 1, gain: 0 });
        expect(outcome(await service.response<ResetRun>(sendRun(service, r, rv.workbenchToken)))).toEqual(SUCCEEDED);
      });
      expect(gitOut(h, f.repo, ["rev-parse", "HEAD"]).trim()).toBe(parent);
      expect({ index: index(), files: files() }).toEqual(before);
      // The changes of the undone commit are staged, with the staged changes of the user.
      const staged = gitOut(h, f.repo, ["diff", "--cached", "--name-only", "-z", "HEAD"]).split("\0").filter((path) => path !== "");
      expect(staged.sort()).toEqual(merge ? ["a.txt", "o.txt", "staged.txt"] : ["a.txt", "e.txt", "staged.txt"]);
      expect(gitOut(h, f.repo, ["show", ":a.txt"])).toBe("a staged\n");
      expect(gitOut(h, f.repo, ["cat-file", "-t", undone]).trim()).toBe("commit");
    }
  }, TIMEOUT_MS);

  // A tracking ref makes the second review stage four reads: three counts and the force note count.
  function tracked(h: GitHost, name: string): Fixture {
    const f = build(h, name);
    const bare = `${h.root}/${name}-remote.git`;
    gitRun(h, h.root, ["init", "-q", "--bare", "--", bare]);
    for (const [key, value] of [["remote.origin.url", native(bare)], ["remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"], ["branch.main.remote", "origin"], ["branch.main.merge", MAIN]]) gitRun(h, f.repo, ["config", key!, value!]);
    gitRun(h, f.repo, ["update-ref", "refs/remotes/origin/main", f.c.m3]);
    return f;
  }

  caseTest(TASK, "SC-010b: the review reads of one stage run in parallel, at most 4 at once", SHELL, async () => {
    const h = hostFor("t007-parallel");
    const f = tracked(h, "parallel");
    const isDetach = isDetachOf(f.c.other);
    await withSync("t007-parallel", async (service) => {
      const r = await approved(service, f.repo);
      const release = service.runner.holdStart(isIndexRead);
      let requestId = "";
      try {
        requestId = service.send("reviewWorkbench", RESET(f.c.other, "mixed"), { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
        const operationId = await service.operationId(requestId);
        await until(() => service.runner.calls.some((c) => c.operationId === operationId && isDetach(c)), "detachCommit read while the conflicted read waits");
      } finally {
        release();
      }
      const response = await service.response<Reviewed>(requestId);
      expect({ ...outcome(response), forceNote: response.result?.plan.forceNote }).toEqual({ ...SUCCEEDED, forceNote: { trackingRef: "refs/remotes/origin/main" } });
      const most = peak(service.runner.calls.filter((c) => c.operationId === response.operationId));
      console.log(`OBSERVATION SC-010b: reset review peak=${most}`);
      expect(most).toBeLessThanOrEqual(4);
    });
  }, TIMEOUT_MS);

  // Serial reads never start the detachCommit read while the conflicted read waits, so this case ends at SIBLING_TIMEOUT_MS.
  caseTest(TASK, "SC-010b: a deadline of one stage-1 review read gives DEADLINE, every read ends before the reply, and no count read starts", SHELL, async () => {
    const h = hostFor("t007-deadline");
    const f = tracked(h, "deadline");
    const isDetach = isDetachOf(f.c.other);
    await withSync("t007-deadline", async (service) => {
      const r = await approved(service, f.repo);
      const from = service.runner.calls.length;
      const stop = siblingDeadline(service, isDetach, isIndexRead);
      const late = await review(service, r, RESET(f.c.other, "mixed")).finally(stop);
      const own = service.runner.calls.slice(from).filter((c) => c.operationId === late.operationId);
      const endOf = (c: RecordedCall | undefined) => c?.exit?.deadline ?? (c?.exit?.exitCode === null ? "closed" : String(c?.exit?.exitCode));
      expect({ ...outcome(late), exits: [own.find(isDetach), own.find(isIndexRead)].map(endOf), running: own.filter((c) => c.exit === undefined && c.refused === undefined).length, counts: own.filter((c) => c.arguments.includes("rev-list")).length }).toEqual({ state: "failed", code: "DEADLINE", exits: ["deadline", "closed"], running: 0, counts: 0 });
      expect(steps(service)).toEqual([]);
    });
  }, SIBLING_TIMEOUT_MS);

  caseTest(TASK, "SC-001: each mode with the target at the branch tip, on a clean and a dirty tree, equals Git's own reset on a copy, and the branch ref does not move", SHELL, async () => {
    const h = hostFor("t007-tip");
    for (const tree of ["clean", "dirty"] as const) {
      for (const mode of MODES) {
        const f = build(h, `tip-${tree}-${mode}`);
        if (tree === "dirty") dirty(h, f.repo);
        const o = copyOf(h, f.repo);
        await withSync(`t007-tip-${tree}-${mode}`, async (service) => {
          const r = await approved(service, f.repo);
          const rv = await reviewed(service, r, RESET(f.c.m4, mode));
          expect({ tree, mode, counts: [rv.plan.leave, rv.plan.gain, rv.plan.reflogOnly, rv.plan.forceNote] }).toEqual({ tree, mode, counts: [0, 0, 0, null] });
          const response = await service.response<ResetRun>(sendRun(service, r, rv.workbenchToken));
          expect({ tree, mode, ...outcome(response), refs: response.result?.refs }).toEqual({ tree, mode, ...SUCCEEDED, refs: [] });
        });
        gitRun(h, o, ["reset", "--quiet", "--no-recurse-submodules", `--${mode}`, f.c.m4, "--"]);
        expect({ tree, mode, state: stateOf(h, f.repo) }).toEqual({ tree, mode, state: stateOf(h, o) });
      }
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-041 and data-model §6: detached, unborn, CONFLICTED, an operation in progress, and UNKNOWN_TARGET refuse; no step starts and every byte stays", SHELL, async () => {
    const h = hostFor("t007-refusals");
    const detached = build(h, "detached");
    gitRun(h, detached.repo, ["checkout", "-q", "--detach", "main"]);
    const unborn = build(h, "unborn");
    gitRun(h, unborn.repo, ["checkout", "-q", "--orphan", "fresh"]);
    const conflicted = build(h, "conflicted");
    // Unmerged index entries without a marker (git-update-index(1) `--index-info`).
    const blob = gitOut(h, conflicted.repo, ["rev-parse", "HEAD:a.txt"]).trim();
    gitRun(h, conflicted.repo, ["update-index", "--index-info"], { input: Buffer.from(`0 ${"0".repeat(40)}\ta.txt\n100644 ${blob} 1\ta.txt\n100644 ${blob} 2\ta.txt\n100644 ${blob} 3\ta.txt\n`) });
    const merging = build(h, "merging", [fc({ mark: 6, ref: "refs/heads/topic", message: "topic\n", from: 4, files: { "a.txt": "a topic\n" } }), fc({ mark: 7, message: "m5\n", from: 4, files: { "a.txt": "a main\n" } })]);
    gitRun(h, merging.repo, ["reset", "-q", "--hard", "main"]);
    gitRun(h, merging.repo, ["merge", "--no-edit", "topic"], { allowExit: [1] });
    const missing = build(h, "missing");
    const cases: [string, string, (c: Fixture["c"]) => string, { state: string; code: string; result: unknown }][] = [
      ["detached", detached.repo, (c) => c.m2, unavailable("detached")],
      ["unborn", unborn.repo, (c) => c.m2, unavailable("unborn")],
      ["conflicted", conflicted.repo, (c) => c.m2, { state: "failed", code: "CONFLICTED", result: { unmerged: 1 } }],
      ["merging", merging.repo, (c) => c.m2, { state: "failed", code: "OPERATION_IN_PROGRESS", result: undefined }],
      // SC-010b: the parallel reads keep the order of the outcomes, so CONFLICTED comes before UNKNOWN_TARGET.
      ["conflicted missing commit", conflicted.repo, () => "0123456789abcdef0123456789abcdef01234567", { state: "failed", code: "CONFLICTED", result: { unmerged: 1 } }],
      ["missing commit", missing.repo, () => "0123456789abcdef0123456789abcdef01234567", { state: "failed", code: "UNKNOWN_TARGET", result: undefined }],
      ["tree object", missing.repo, (c) => gitOut(h, missing.repo, ["rev-parse", `${c.m2}^{tree}`]).trim(), { state: "failed", code: "UNKNOWN_TARGET", result: undefined }],
    ];
    const fixtures: Record<string, Fixture> = { detached, unborn, conflicted, "conflicted missing commit": conflicted, merging, "missing commit": missing, "tree object": missing };
    for (const [name, repo, target, expected] of cases) {
      const before = stateOf(h, repo);
      await withSync(`t007-refusal-${name.replaceAll(" ", "-")}`, async (service) => {
        const r = await approved(service, repo);
        for (const mode of MODES) {
          const from = service.runner.calls.length;
          expect({ name, mode, ...refusal(await review(service, r, RESET(target(fixtures[name]!.c), mode))) }).toEqual({ name, mode, ...expected });
          expect({ name, mode, steps: steps(service, from) }).toEqual({ name, mode, steps: [] });
        }
      });
      expect({ name, state: stateOf(h, repo) }).toEqual({ name, state: before });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-043 and SC-002: Hard with an untracked file at a target path, an untracked file where the target has a folder, an index-removed path (P4b), or an untracked folder where the target has a file refuses with UNTRACKED_IN_WAY; every byte stays", SHELL, async () => {
    const h = hostFor("t007-in-the-way");
    const cases: [string, (f: Fixture) => void, (f: Fixture) => string, string[]][] = [
      ["P4 file", (f) => h.write(`${f.repo}/new.txt`, "new local\n"), (f) => f.c.m2, ["new.txt"]],
      ["P4 file in place of a folder", (f) => h.write(`${f.repo}/d`, "d local\n"), (f) => f.c.m2, ["d"]],
      [
        "P4b index-removed path",
        (f) => {
          gitRun(h, f.repo, ["rm", "-q", "--cached", "--", "p.txt"]);
          h.write(`${f.repo}/p.txt`, "p edited\n");
        },
        (f) => f.c.m3,
        ["p.txt"],
      ],
      ["folder in place of a file", (f) => h.write(`${f.repo}/dirfile/inner.txt`, "inner\n"), (f) => f.c.m2, ["dirfile"]],
    ];
    for (const [name, prepare, target, paths] of cases) {
      const f = build(h, `way-${paths[0]}`);
      prepare(f);
      const before = stateOf(h, f.repo);
      await withSync(`t007-way-${paths[0]}`, async (service) => {
        const r = await approved(service, f.repo);
        const from = service.runner.calls.length;
        expect({ name, ...refusal(await review(service, r, RESET(target(f), "hard"))) }).toEqual({ name, state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths, more: 0 } });
        expect({ name, steps: steps(service, from) }).toEqual({ name, steps: [] });
        // Soft and Mixed leave the working files, so no path is in their way.
        for (const mode of ["soft", "mixed"] as const) expect({ name, mode, ...outcome(await review(service, r, RESET(target(f), mode))) }).toEqual({ name, mode, ...SUCCEEDED });
      });
      expect({ name, state: stateOf(h, f.repo) }).toEqual({ name, state: before });
    }
  }, TIMEOUT_MS);

  // A nested repository with one commit.
  const nest = (h: GitHost, dir: string) => {
    gitRun(h, h.root, ["init", "-q", "--", dir]);
    h.write(`${dir}/n.txt`, "n\n");
    gitRun(h, dir, ["add", "--", "n.txt"]);
    gitRun(h, dir, ["commit", "-q", "-m", "nested"]);
  };
  const tipOf = (h: GitHost, f: Fixture) => gitOut(h, f.repo, ["rev-parse", "HEAD"]).trim();

  // Research.md R2 P17: the index equals the target at each path, so only the working files show the change.
  caseTest(TASK, "FR-043 and SC-002: where the index equals the target, Hard with an untracked folder in place of a file, an untracked file in place of a folder, or a nested repository in place of a file refuses with UNTRACKED_IN_WAY; Git's own reset --hard on a copy loses those bytes; every byte stays", SHELL, async () => {
    const h = hostFor("t007-index-equal");
    const folder = [fc({ mark: 6, message: "m5\n", from: 4, files: { "k/k.txt": "k\n" } })];
    const cases: [string, (f: Fixture) => void, (f: Fixture) => string, string[], (copy: string) => boolean, Buffer[]][] = [
      [
        "folder in place of a file",
        (f) => {
          rmSync(native(`${f.repo}/p.txt`));
          h.write(`${f.repo}/p.txt/keep.txt`, "keep\n");
        },
        (f) => f.c.m2,
        ["p.txt"],
        (o) => !existsSync(native(`${o}/p.txt/keep.txt`)),
        [],
      ],
      [
        "file in place of a folder",
        (f) => {
          rmSync(native(`${f.repo}/k`), { recursive: true });
          h.write(`${f.repo}/k`, "k local\n");
        },
        (f) => tipOf(h, f),
        ["k"],
        (o) => lstatSync(native(`${o}/k`)).isDirectory(),
        folder,
      ],
      [
        "nested repository in place of a file",
        (f) => {
          rmSync(native(`${f.repo}/p.txt`));
          nest(h, `${f.repo}/p.txt`);
        },
        (f) => f.c.m2,
        ["p.txt"],
        (o) => !existsSync(native(`${o}/p.txt/.git`)),
        [],
      ],
    ];
    for (const [name, prepare, target, paths, lost, extra] of cases) {
      const f = build(h, `equal-${name.replaceAll(" ", "-")}`, extra);
      prepare(f);
      const t = target(f);
      const near = (p: string) => paths.some((w) => p === w || p.startsWith(`${w}/`));
      expect({ name, cached: gitOut(h, f.repo, ["diff-index", "--cached", "-R", "--name-only", t, "--"]).split("\n").filter(near) }).toEqual({ name, cached: [] });
      const o = copyOf(h, f.repo);
      gitRun(h, o, ["reset", "--quiet", "--no-recurse-submodules", "--hard", t, "--"]);
      expect({ name, lost: lost(o) }).toEqual({ name, lost: true });
      const before = stateOf(h, f.repo);
      await withSync(`t007-equal-${paths[0]}`, async (service) => {
        const r = await approved(service, f.repo);
        const from = service.runner.calls.length;
        expect({ name, ...refusal(await review(service, r, RESET(t, "hard"))) }).toEqual({ name, state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths, more: 0 } });
        expect({ name, steps: steps(service, from) }).toEqual({ name, steps: [] });
        for (const mode of ["soft", "mixed"] as const) expect({ name, mode, ...outcome(await review(service, r, RESET(t, mode))) }).toEqual({ name, mode, ...SUCCEEDED });
      });
      expect({ name, state: stateOf(h, f.repo) }).toEqual({ name, state: before });
    }
  }, TIMEOUT_MS);

  // Research.md R2 P19: diff-index does not look at the working file of an assume-unchanged entry, but `reset --hard` does. Git keeps the bytes of a skip-worktree entry.
  caseTest(TASK, "FR-043 and SC-002: an assume-unchanged entry with an untracked folder in place of its file, or an untracked file in place of its folder, refuses Hard with UNTRACKED_IN_WAY, and Git's own reset --hard on a copy loses those bytes; a skip-worktree entry in the same shape reviews, and Hard keeps the bytes as Git's own reset on a copy", SHELL, async () => {
    const h = hostFor("t007-assumed");
    const folder = [fc({ mark: 6, message: "m5\n", from: 4, files: { "k/k.txt": "k\n" } })];
    const shapes: [string, string, (f: Fixture) => void, (f: Fixture) => string, string, (dir: string) => boolean, Buffer[]][] = [
      [
        "folder in place of a file",
        "p.txt",
        (f) => {
          rmSync(native(`${f.repo}/p.txt`));
          h.write(`${f.repo}/p.txt/keep.txt`, "keep\n");
        },
        (f) => f.c.m2,
        "p.txt",
        (dir) => h.read(`${dir}/p.txt/keep.txt`)?.toString() === "keep\n",
        [],
      ],
      [
        "file in place of a folder",
        "k/k.txt",
        (f) => {
          rmSync(native(`${f.repo}/k`), { recursive: true });
          h.write(`${f.repo}/k`, "k local\n");
        },
        (f) => tipOf(h, f),
        "k",
        (dir) => lstatSync(native(`${dir}/k`)).isFile() && h.read(`${dir}/k`)?.toString() === "k local\n",
        folder,
      ],
    ];
    for (const flag of ["--assume-unchanged", "--skip-worktree"] as const) {
      for (const [name, entry, prepare, target, way, kept, extra] of shapes) {
        const f = build(h, `bit${flag}-${way}`, extra);
        gitRun(h, f.repo, ["update-index", flag, "--", entry]);
        prepare(f);
        const t = target(f);
        const o = copyOf(h, f.repo);
        gitRun(h, o, ["reset", "--quiet", "--no-recurse-submodules", "--hard", t, "--"]);
        expect({ flag, name, kept: kept(o) }).toEqual({ flag, name, kept: flag === "--skip-worktree" });
        const before = stateOf(h, f.repo);
        await withSync(`t007-bit${flag}-${way}`, async (service) => {
          const r = await approved(service, f.repo);
          const from = service.runner.calls.length;
          if (flag === "--assume-unchanged") {
            expect({ flag, name, ...refusal(await review(service, r, RESET(t, "hard"))) }).toEqual({ flag, name, state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths: [way], more: 0 } });
            expect({ flag, name, steps: steps(service, from) }).toEqual({ flag, name, steps: [] });
          } else expect({ flag, name, ...outcome(await run(service, r, RESET(t, "hard"))) }).toEqual({ flag, name, ...SUCCEEDED });
        });
        if (flag === "--assume-unchanged") expect({ flag, name, state: stateOf(h, f.repo) }).toEqual({ flag, name, state: before });
        else expect({ flag, name, state: stateOf(h, f.repo), kept: kept(f.repo) }).toEqual({ flag, name, state: stateOf(h, o), kept: true });
      }
    }
  }, TIMEOUT_MS);

  // Research.md R2 P18: Git prints a nested repository below an ignored folder as a record that ends with `/`.
  caseTest(TASK, "FR-043 and FR-044: an ignored folder in the way that holds a nested repository refuses Hard with UNTRACKED_IN_WAY and the repository folder, for a .git folder at the top or deeper and for a .git file; Git's own reset --hard on a copy deletes it; every byte stays", SHELL, async () => {
    const h = hostFor("t007-nested");
    const layouts: [string, (repo: string) => void, string[], string][] = [
      ["top", (repo) => nest(h, `${repo}/build.log`), ["build.log"], "build.log/.git"],
      [
        "deep",
        (repo) => {
          h.write(`${repo}/build.log/plain.txt`, "plain\n");
          nest(h, `${repo}/build.log/sub`);
        },
        ["build.log/sub"],
        "build.log/sub/.git",
      ],
      [
        "gitdir-file",
        (repo) => {
          gitRun(h, h.root, ["init", "-q", `--separate-git-dir=${native(`${h.root}/separate.git`)}`, "--", `${repo}/build.log`]);
          h.write(`${repo}/build.log/n.txt`, "n\n");
          gitRun(h, `${repo}/build.log`, ["add", "--", "n.txt"]);
          gitRun(h, `${repo}/build.log`, ["commit", "-q", "-m", "nested"]);
        },
        ["build.log"],
        "build.log/.git",
      ],
    ];
    for (const [layout, prepare, paths, mark] of layouts) {
      const f = build(h, `nested-${layout}`);
      prepare(f.repo);
      const o = copyOf(h, f.repo);
      gitRun(h, o, ["reset", "--quiet", "--no-recurse-submodules", "--hard", f.c.m2, "--"]);
      expect({ layout, lost: existsSync(native(`${o}/${mark}`)) }).toEqual({ layout, lost: false });
      const before = stateOf(h, f.repo);
      await withSync(`t007-nested-${layout}`, async (service) => {
        const r = await approved(service, f.repo);
        const from = service.runner.calls.length;
        expect({ layout, ...refusal(await review(service, r, RESET(f.c.m2, "hard"))) }).toEqual({ layout, state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths, more: 0 } });
        expect({ layout, steps: steps(service, from) }).toEqual({ layout, steps: [] });
      });
      expect({ layout, state: stateOf(h, f.repo), mark: existsSync(native(`${f.repo}/${mark}`)) }).toEqual({ layout, state: before, mark: true });
    }
  }, TIMEOUT_MS);

  // A nested repository at `<name>/mod` with the commits s1, s2, and s3 of `s.txt`, made before the fixture. Main then records the gitlink `mod` at s1 (mark 6) and at s3 (mark 7).
  const withGitlink = (h: GitHost, name: string): { f: Fixture; s: string[] } => {
    const dir = `${h.root}/${name}/mod`;
    gitRun(h, h.root, ["init", "-q", "--", dir]);
    const s = ["1", "2", "3"].map((v) => {
      h.write(`${dir}/s.txt`, `${v}\n`);
      gitRun(h, dir, ["add", "--", "s.txt"]);
      gitRun(h, dir, ["commit", "-q", "-m", `s${v}`]);
      return gitOut(h, dir, ["rev-parse", "HEAD"]).trim();
    });
    const f = build(h, name, [fiModes({ mark: 6, message: "s1\n", from: 4, entries: { mod: ["160000", s[0]!] } }), fiModes({ mark: 7, message: "s3\n", from: 6, entries: { mod: ["160000", s[2]!] } })]);
    return { f, s };
  };
  // The nested repository keeps its own `.git` files, which hold stat data. The state leaves them out and names the nested HEAD.
  const outside = (h: GitHost, repo: string) => {
    const s = stateOf(h, repo);
    return { ...s, files: Object.fromEntries(Object.entries(s.files).filter(([path]) => !path.startsWith("mod/.git/"))), mod: gitOut(h, `${repo}/mod`, ["rev-parse", "HEAD"]).trim() };
  };

  // Git's entry.c `checkout_entry_ca` keeps a folder at a path where the target records a gitlink, and replaces any other entry there. The probes P10a, QD, and P10c of 004 T182 ran Git's own reset.
  caseTest("T182", "FR-043 and 004 FR-011: Hard with a target that records another gitlink (P10a) or with a dirty submodule (QD) runs as Git's own reset --hard on a copy and keeps the submodule folder; an untracked file at the gitlink path (P10c) still refuses with UNTRACKED_IN_WAY, also with ignore = all in .gitmodules", SHELL, async () => {
    const h = hostFor("t182-gitlink");
    const cases: [string, (f: Fixture) => void, (f: Fixture) => string, string, string | null][] = [
      // Repository configuration only. The candidate parser needs full object IDs.
      ["P10a", (f) => gitRun(h, f.repo, ["config", "core.abbrev", "12"]), (f) => gitOut(h, f.repo, ["rev-parse", "HEAD~1"]).trim(), "3\n", "160000"],
      [
        "QD",
        (f) => {
          h.write(`${f.repo}/mod/s.txt`, "local\n");
          h.write(`${f.repo}/a.txt`, "a local\n");
        },
        (f) => tipOf(h, f),
        "local\n",
        null,
      ],
    ];
    // The product argv of `resetCandidatesArgs`.
    const candidates = (repo: string, t: string) => gitOut(h, repo, ["diff-index", "-R", "-z", "--no-renames", "--raw", "--ignore-submodules=dirty", t, "--"]);
    for (const [probe, prepare, target, kept, mode] of cases) {
      const { f, s } = withGitlink(h, `gitlink-${probe}`);
      prepare(f);
      const t = target(f);
      // Precondition: the Hard candidate listing names `mod` as a gitlink of the target. `dirty` drops the QD record, which holds dirty content only.
      expect({ probe, mode: dstMode(candidates(f.repo, t), "mod") }).toEqual({ probe, mode });
      if (probe === "P10a") {
        const fields = candidates(f.repo, t).split("\0");
        expect({ abbrev: gitOut(h, f.repo, ["config", "--local", "core.abbrev"]).trim(), dst: fields[fields.indexOf("mod") - 1]!.split(" ")[3] }).toEqual({ abbrev: "12", dst: s[0] });
      }
      const o = copyOf(h, f.repo);
      gitRun(h, o, ["reset", "--quiet", "--no-recurse-submodules", "--hard", t, "--"]);
      await withSync(`t182-${probe}`, async (service) => {
        const r = await approved(service, f.repo);
        const response = await review(service, r, RESET(t, "hard"));
        expect({ probe, ...outcome(response), result: response.state === "succeeded" ? "result" : response.result }).toEqual({ probe, ...SUCCEEDED, result: "result" });
        const ran = await service.response<ResetRun>(sendRun(service, r, response.result!.workbenchToken));
        expect({ probe, ...outcome(ran), head: ran.result?.head.oid }).toEqual({ probe, ...SUCCEEDED, head: t });
      });
      expect({ probe, state: outside(h, f.repo) }).toEqual({ probe, state: outside(h, o) });
      expect({ probe, mod: outside(h, f.repo).mod, s: h.read(`${f.repo}/mod/s.txt`)?.toString() }).toEqual({ probe, mod: s[2], s: kept });
    }
    // P10c: Git's own reset --hard replaces an untracked file at the gitlink path by an empty folder. Without `--ignore-submodules`, `ignore = all` in `.gitmodules` drops the record (diff.c `is_submodule_ignored`).
    for (const ignore of [false, true]) {
      const { f } = withGitlink(h, ignore ? "gitlink-P10c-ignore" : "gitlink-P10c");
      if (ignore) {
        h.write(`${f.repo}/.gitmodules`, '[submodule "mod"]\n\tpath = mod\n\turl = ./mod\n\tignore = all\n');
        gitRun(h, f.repo, ["add", "--", ".gitmodules"]);
        gitRun(h, f.repo, ["commit", "-q", "-m", "gitmodules"]);
      }
      gitRun(h, f.repo, ["rm", "-q", "--cached", "--", "mod"]);
      removeTree(native(`${f.repo}/mod`));
      h.write(`${f.repo}/mod`, "untracked\n");
      const t = tipOf(h, f);
      expect({ ignore, mode: dstMode(candidates(f.repo, t), "mod") }).toEqual({ ignore, mode: "160000" });
      const o = copyOf(h, f.repo);
      gitRun(h, o, ["reset", "--quiet", "--no-recurse-submodules", "--hard", t, "--"]);
      expect({ ignore, lost: lstatSync(native(`${o}/mod`)).isDirectory() }).toEqual({ ignore, lost: true });
      const before = stateOf(h, f.repo);
      await withSync(`t182-P10c-${ignore}`, async (service) => {
        const r = await approved(service, f.repo);
        const from = service.runner.calls.length;
        expect({ ignore, ...refusal(await review(service, r, RESET(t, "hard"))) }).toEqual({ ignore, state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths: ["mod"], more: 0 } });
        expect({ ignore, steps: steps(service, from) }).toEqual({ ignore, steps: [] });
      });
      expect({ ignore, state: stateOf(h, f.repo) }).toEqual({ ignore, state: before });
    }
  }, TIMEOUT_MS);

  // Research.md R2 P17: the working-file listing names each changed tracked file. A tracked file never counts as in the way, but it counts against the bound.
  caseTest(TASK, "FR-043: Hard at the tip with more than DISCARD_CHECK_PATHS changed tracked files refuses with limit; every byte stays", SHELL, async () => {
    const h = hostFor("t007-dirty-limit");
    const names = Array.from({ length: DISCARD_CHECK_PATHS + 1 }, (_, i) => `t${String(i).padStart(5, "0")}.txt`);
    const f = build(h, "dirty-limit", [fc({ mark: 6, message: "wide\n", from: 4, files: Object.fromEntries(names.map((n) => [n, "t\n"])) })]);
    for (const n of names) h.write(`${f.repo}/${n}`, "t local\n");
    const before = stateOf(h, f.repo);
    await withSync("t007-dirty-limit", async (service) => {
      const r = await approved(service, f.repo);
      const from = service.runner.calls.length;
      expect(refusal(await review(service, r, RESET(tipOf(h, f), "hard")))).toEqual(unavailable("limit"));
      expect(steps(service, from)).toEqual([]);
    });
    expect(stateOf(h, f.repo)).toEqual(before);
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-043: 101 untracked files in the way list the first 100 paths with more 1, and more than DISCARD_CHECK_PATHS candidates refuse with limit; every byte stays", SHELL, async () => {
    const h = hostFor("t007-bounds");
    const names = Array.from({ length: 101 }, (_, i) => `w${String(i).padStart(3, "0")}.txt`);
    const many = build(h, "many", [fc({ mark: 6, ref: "refs/heads/wide", message: "wide\n", from: 4, files: Object.fromEntries(names.map((n) => [n, `${n} target\n`])) })]);
    for (const n of names) h.write(`${many.repo}/${n}`, `${n} local\n`);
    const huge = build(h, "huge", [fc({ mark: 6, ref: "refs/heads/huge", message: "huge\n", from: 4, files: Object.fromEntries(Array.from({ length: 20_001 }, (_, i) => [`f${String(i).padStart(5, "0")}.txt`, "x\n"])) })]);
    const wide = gitOut(h, many.repo, ["rev-parse", "wide"]).trim();
    const big = gitOut(h, huge.repo, ["rev-parse", "huge"]).trim();
    expect(gitOut(h, huge.repo, ["diff-index", "-R", "--name-only", big, "--"]).split("\n").filter((l) => l !== "").length).toBe(20_001);
    const states = [stateOf(h, many.repo), stateOf(h, huge.repo)];
    await withSync("t007-bounds-many", async (service) => {
      const r = await approved(service, many.repo);
      expect(refusal(await review(service, r, RESET(wide, "hard")))).toEqual({ state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths: names.slice(0, 100), more: 1 } });
    });
    await withSync("t007-bounds-huge", async (service) => {
      const r = await approved(service, huge.repo);
      const from = service.runner.calls.length;
      expect(refusal(await review(service, r, RESET(big, "hard")))).toEqual(unavailable("limit"));
      expect(steps(service, from)).toEqual([]);
    });
    expect([stateOf(h, many.repo), stateOf(h, huge.repo)]).toEqual(states);
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-043 and P4c: an ignored file in the way does not refuse; the review counts it, and Hard replaces it as Git's own reset --hard on a copy", SHELL, async () => {
    const h = hostFor("t007-ignored");
    const f = build(h, "ignored");
    h.write(`${f.repo}/build.log`, "log local\n");
    const o = copyOf(h, f.repo);
    await withSync("t007-ignored", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, RESET(f.c.m2, "hard"));
      expect(rv.plan.ignoredReplaced).toBe(1);
      for (const mode of ["soft", "mixed"] as const) expect((await reviewed(service, r, RESET(f.c.m2, mode))).plan.ignoredReplaced).toBe(0);
      expect(outcome(await service.response<ResetRun>(sendRun(service, r, rv.workbenchToken)))).toEqual(SUCCEEDED);
    });
    gitRun(h, o, ["reset", "--quiet", "--hard", f.c.m2, "--"]);
    expect(stateOf(h, f.repo)).toEqual(stateOf(h, o));
    expect(h.read(`${f.repo}/build.log`)?.toString()).toBe("log target\n");
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-044 and P4c: an ignored folder where the target has a file counts each ignored file in it, as git ls-files --others --ignored lists them, and Hard replaces it as Git's own reset --hard on a copy", SHELL, async () => {
    const h = hostFor("t007-ignored-folder");
    const f = build(h, "ignored-folder");
    for (const name of ["x.txt", "y.txt", "z/w.txt"]) h.write(`${f.repo}/build.log/${name}`, `${name} local\n`);
    const o = copyOf(h, f.repo);
    const listed = gitOut(h, o, ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--", "build.log"]).split("\0").filter((p) => p !== "");
    expect(listed.sort()).toEqual(["build.log/x.txt", "build.log/y.txt", "build.log/z/w.txt"]);
    await withSync("t007-ignored-folder", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, RESET(f.c.m2, "hard"));
      expect(rv.plan.ignoredReplaced).toBe(listed.length);
      expect(outcome(await service.response<ResetRun>(sendRun(service, r, rv.workbenchToken)))).toEqual(SUCCEEDED);
    });
    gitRun(h, o, ["reset", "--quiet", "--hard", f.c.m2, "--"]);
    expect(stateOf(h, f.repo)).toEqual(stateOf(h, o));
    expect(h.read(`${f.repo}/build.log`)?.toString()).toBe("log target\n");
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-003: a new untracked file in the way after the Hard review gives STALE_REVIEW; a moved branch gives STALE_REVIEW; the 60 s expiry gives APPROVAL_EXPIRED; no step starts", SHELL, async () => {
    const h = hostFor("t007-stale");
    const f = build(h, "stale");
    await withSync("t007-stale", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, RESET(f.c.m2, "hard"));
      h.write(`${f.repo}/new.txt`, "new local\n");
      const before = stateOf(h, f.repo);
      const from = service.runner.calls.length;
      expect(outcome(await service.response(sendRun(service, r, rv.workbenchToken)))).toEqual({ state: "failed", code: "STALE_REVIEW" });
      expect(steps(service, from)).toEqual([]);
      expect(stateOf(h, f.repo)).toEqual(before);
      rmSync(native(`${f.repo}/new.txt`));
      const mixed = await reviewed(service, r, RESET(f.c.m2, "mixed"));
      gitRun(h, f.repo, ["update-ref", MAIN, f.c.m3]);
      expect(outcome(await service.response(sendRun(service, r, mixed.workbenchToken)))).toEqual({ state: "failed", code: "STALE_REVIEW" });
      expect(steps(service, from)).toEqual([]);
    });
    const g = build(h, "expired");
    let clock = 0;
    await withSync("t007-expired", async (service) => {
      const r = await approved(service, g.repo);
      const rv = await reviewed(service, r, RESET(g.c.m2, "soft"));
      clock += 60_001;
      const from = service.runner.calls.length;
      expect(outcome(await service.response(sendRun(service, r, rv.workbenchToken)))).toEqual({ state: "rejected", code: "APPROVAL_EXPIRED" });
      expect(service.runner.calls.length).toBe(from);
    }, { approvalClock: () => clock });
  }, TIMEOUT_MS);

  caseTest("T183", "git-status(1) and gitcli(7): with status.showStash=true, a stash push by another writer between the Hard review and the run gives no STALE_REVIEW, and the run equals Git's own reset --hard on a copy", SHELL, async () => {
    const h = hostFor("t183-show-stash");
    const f = build(h, "show-stash");
    gitRun(h, f.repo, ["config", "status.showStash", "true"]);
    const stash = (n: number) => {
      h.write(`${f.repo}/a.txt`, `a stashed ${n}\n`);
      gitRun(h, f.repo, ["stash", "push", "-q"]);
    };
    stash(1);
    stash(2);
    const status = (...args: string[]) => gitOut(h, f.repo, ["status", "--porcelain=v2", "-z", "--untracked-files=no", "--ignore-submodules=dirty", ...args]);
    expect([status(), status("--no-show-stash")]).toEqual(["# stash 2\0", ""]);
    await withSync("t183-show-stash", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, RESET(f.c.m2, "hard"));
      stash(3);
      expect([status(), status("--no-show-stash")]).toEqual(["# stash 3\0", ""]);
      const o = copyOf(h, f.repo);
      const from = service.runner.calls.length;
      expect(outcome(await service.response(sendRun(service, r, rv.workbenchToken)))).toEqual(SUCCEEDED);
      expect(steps(service, from)).toEqual([[L, "reset", "--quiet", "--no-recurse-submodules", "--hard", f.c.m2, "--"]]);
      gitRun(h, o, ["reset", "--quiet", "--no-recurse-submodules", "--hard", f.c.m2, "--"]);
      expect(stateOf(h, f.repo)).toEqual(stateOf(h, o));
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-007: Cancel before the step starts no step and changes nothing; a step killed while index.lock exists gives failed-with-effects", SHELL, async () => {
    const h = hostFor("t007-cancel");
    const f = build(h, "cancel");
    const before = stateOf(h, f.repo);
    await withSync("t007-cancel", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, RESET(f.c.m2, "hard"));
      const release = service.runner.holdStart(isReset);
      const requestId = sendRun(service, r, rv.workbenchToken);
      const operationId = await service.operationId(requestId);
      await until(() => service.runner.calls.some((c) => c.operationId === operationId && isReset(c)), "held reset");
      await service.cancel(operationId);
      release();
      const response = await service.response<ResetRun>(requestId);
      expect(outcome(response)).toEqual({ state: "canceled", code: "CANCELED" });
      expect(response.result!.head).toEqual({ state: "branch", target: MAIN, oid: f.c.m4 });
    });
    expect(stateOf(h, f.repo)).toEqual(before);

    const k = build(h, "killed");
    const lock = native(gitPaths(h, k.repo, ["index.lock"])[0]!);
    const started = `${h.root}/killed.started`;
    const stop = `${h.root}/killed.release`;
    // The hook runs in the process tree of `git reset`, so the kill ends it with the lock in place. It waits at most 30 seconds.
    h.write(`${k.repo}/.git/hooks/reference-transaction`, `#!/bin/sh\n[ "$1" = prepared ] || exit 0\n: > '${lock}'\n: > '${started}'\ni=0\nwhile [ ! -f '${stop}' ] && [ $i -lt 300 ]; do sleep 0.1; i=$((i+1)); done\nexit 0\n`);
    try {
      await withSync("t007-killed", async (service) => {
        const r = await approved(service, k.repo);
        const requestId = sendRun(service, r, (await reviewed(service, r, RESET(k.c.m2, "soft"))).workbenchToken);
        await until(() => existsSync(native(started)), "reference-transaction hook start", 30_000);
        await service.cancel(await service.operationId(requestId));
        const response = await service.response<ResetRun>(requestId);
        expect(steps(service).length).toBe(1);
        expect(service.runner.calls.filter(isReset).map((c) => c.exit?.exitCode)).toEqual([null]);
        expect(outcome(response)).toEqual(WITH_EFFECTS);
        expect(markers(h, k.repo)).toContain("index.lock");
      });
    } finally {
      h.write(stop, "");
      rmSync(lock, { force: true });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "SC-007 and FR-004: hooks run only after the workbench approval, with the event set of research.md R2 P3 and the log of Git's own reset on a copy", SHELL, async () => {
    const h = hostFor("t007-hooks");
    const P3: Record<Mode, string[]> = { soft: ["reference-transaction"], mixed: ["post-index-change", "reference-transaction"], hard: ["post-index-change", "reference-transaction"] };
    for (const mode of MODES) {
      const f = build(h, `hooks-${mode}`);
      const o = copyOf(h, f.repo);
      const [log, oracleLog] = [`${h.root}/hooks-${mode}.log`, `${h.root}/hooks-${mode}-oracle.log`];
      logHooks(gitPaths(h, f.repo, ["hooks"])[0]!, log);
      logHooks(gitPaths(h, o, ["hooks"])[0]!, oracleLog);
      await withSync(`t007-hooks-${mode}`, async (service) => {
        const r = await register(service, f.repo);
        expect((await service.readTrust(r.repositoryId)).result!.approvalRequired.workbench).toBe(true);
        const from = service.runner.calls.length;
        expect({ mode, ...refusal(await review(service, r, RESET(f.c.m2, mode))) }).toEqual({ mode, state: "failed", code: "TRUST_REQUIRED", result: { trustGate: "repository" } });
        expect({ mode, steps: steps(service, from), log: existsSync(native(log)) }).toEqual({ mode, steps: [], log: false });
        expect((await service.approveTrust(r.repositoryId, "reset")).state).toBe("succeeded");
        expect({ mode, ...outcome(await run(service, r, RESET(f.c.m2, mode))) }).toEqual({ mode, ...SUCCEEDED });
      });
      gitRun(h, o, ["reset", "--quiet", "--no-recurse-submodules", `--${mode}`, f.c.m2, "--"]);
      expect({ mode, events: hookEvents(native(log)) }).toEqual({ mode, events: P3[mode] });
      expect({ mode, log: h.read(log)?.toString() }).toEqual({ mode, log: h.read(oracleLog)?.toString() });
    }
  }, TIMEOUT_MS);

  // ---- T026: the serial read waves of one Hard run ----

  // The Git processes of each wave of a Hard run with a tracking ref and an ignored file in the way. No wave starts before every process of the wave above it ended.
  const HARD_WAVES = [
    ["config", "rev-parse"],
    ["rev-parse", "symbolic-ref"],
    ["cat-file", "ls-files", "remote", "status"],
    // `ls-files` lists the assume-unchanged files. It takes the place of the ended `status`.
    ["for-each-ref", "ls-files", "rev-list", "rev-list"],
    ["for-each-ref"],
    ["rev-list"],
    // The in-the-way check runs alone and last. After it comes only the observation of the frame.
    ["diff-index", "ls-files"],
    ["ls-files"],
    ["check-ignore"],
    ["for-each-ref", "ls-files", "rev-parse", "symbolic-ref"],
    ["reset"],
    ["diff-index", "for-each-ref", "ls-files", "rev-parse", "status", "symbolic-ref"],
  ];

  // Holds each process at its start until every process of its wave waits. A read that became serial never comes to its wave, so `until` throws.
  async function inWaves(service: Service, send: () => string, waves: readonly string[][]): Promise<{ requestId: string; seen: string[][] }> {
    const known = new Set<object>();
    const next = () => {
      const waiting: { arguments: readonly string[] }[] = [];
      const release = service.runner.holdStart((call) => {
        if (known.has(call)) return false;
        known.add(call);
        waiting.push(call);
        return true;
      });
      return { waiting, release };
    };
    const seen: string[][] = [];
    let wave = next();
    try {
      const requestId = send();
      for (const [i, expected] of waves.entries()) {
        const { waiting, release } = wave;
        await until(() => waiting.length >= expected.length, `wave ${i + 1} ${expected.join(" ")}`, 15_000);
        seen.push(waiting.map((c) => subcommandOf(c.arguments)!).sort());
        wave = next();
        release();
      }
      return { requestId, seen };
    } finally {
      wave.release();
    }
  }

  // Control: await `trackingRefOf` before the counts, or await `indexMatches` or `trackedChanges` after the result reads; the case must fail.
  caseTest("T026", "SC-010d: one Hard run takes 29 Git processes in 12 serial waves, and the in-the-way check is the last review read", SHELL, async () => {
    const h = hostFor("t026-waves");
    const f = tracked(h, "waves");
    h.write(`${f.repo}/build.log`, "log local\n");
    await withSync("t026-waves", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, RESET(f.c.m2, "hard"));
      expect({ forceNote: rv.plan.forceNote, ignored: rv.plan.ignoredReplaced }).toEqual({ forceNote: { trackingRef: "refs/remotes/origin/main" }, ignored: 1 });
      const { requestId, seen } = await inWaves(service, () => sendRun(service, r, rv.workbenchToken), HARD_WAVES);
      const response = await service.response<ResetRun>(requestId);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(seen).toEqual(HARD_WAVES);
      expect(service.runner.calls.filter((c) => c.operationId === response.operationId).length).toBe(HARD_WAVES.flat().length);
    });
  }, TIMEOUT_MS);

  // Control: await `trackedStatus` before the counts; the case must fail.
  caseTest("T026", "SC-010b and SC-010d: every count of the Hard review starts while the status read waits, at most 4 reads run at once, and no in-the-way read starts before the status read ends", SHELL, async () => {
    const h = hostFor("t026-status");
    const f = tracked(h, "status");
    const isCount = (c: RecordedCall) => c.arguments.includes("rev-list");
    const isCheck = (c: RecordedCall) => c.arguments.includes("diff-index");
    await withSync("t026-status", async (service) => {
      const r = await approved(service, f.repo);
      const release = service.runner.holdStart((c) => c.arguments.includes("status"));
      let requestId = "";
      const own = (operationId: string) => service.runner.calls.filter((c) => c.operationId === operationId);
      try {
        requestId = service.send("reviewWorkbench", RESET(f.c.m2, "hard"), { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
        const operationId = await service.operationId(requestId);
        await until(() => own(operationId).filter((c) => isCount(c) && c.exit !== undefined).length === 3, "three counts while the status read waits", 15_000);
        expect(own(operationId).some(isCheck)).toBe(false);
      } finally {
        release();
      }
      const response = await service.response<Reviewed>(requestId);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(own(response.operationId!).some(isCheck)).toBe(true);
      expect(peak(own(response.operationId!))).toBeLessThanOrEqual(4);
    });
  }, TIMEOUT_MS);

  // Each change comes after the Hard review, and only the named read of the run shows it.
  const LATE: [string, (h: GitHost, repo: string) => void, (h: GitHost, repo: string) => void, { state: string; code: string }][] = [
    ["status, a tracked edit", () => {}, (h, repo) => h.write(`${repo}/a.txt`, "a local\n"), { state: "failed", code: "STALE_REVIEW" }],
    [
      "ls-files --stage, an unmerged entry",
      () => {},
      (h, repo) => {
        const blob = gitOut(h, repo, ["rev-parse", "HEAD:a.txt"]).trim();
        gitRun(h, repo, ["update-index", "--index-info"], { input: Buffer.from(`0 ${"0".repeat(40)}\ta.txt\n100644 ${blob} 1\ta.txt\n100644 ${blob} 2\ta.txt\n100644 ${blob} 3\ta.txt\n`) });
      },
      { state: "failed", code: "CONFLICTED" },
    ],
    ["diff-index, an untracked file", () => {}, (h, repo) => h.write(`${repo}/new.txt`, "new local\n"), { state: "failed", code: "STALE_REVIEW" }],
    [
      "ls-files -v, a folder at an assume-unchanged entry",
      (h, repo) => gitRun(h, repo, ["update-index", "--assume-unchanged", "--", "p.txt"]),
      (h, repo) => {
        rmSync(native(`${repo}/p.txt`));
        h.write(`${repo}/p.txt/keep.txt`, "keep\n");
      },
      { state: "failed", code: "STALE_REVIEW" },
    ],
    ["check-ignore, an ignored file", () => {}, (h, repo) => h.write(`${repo}/build.log`, "log local\n"), { state: "failed", code: "STALE_REVIEW" }],
    ["ls-files --others --ignored, a nested repository in an ignored folder", (h, repo) => h.write(`${repo}/build.log/x.txt`, "x\n"), (h, repo) => nest(h, `${repo}/build.log/n`), { state: "failed", code: "STALE_REVIEW" }],
  ];
  // Control: give the named read a fixed clean answer; its case must fail.
  for (const [name, prepare, change, expected] of LATE) {
    caseTest("T026", `FR-003 and FR-043: a Hard run reads again before the reset (${name} after the review): it refuses, no reset starts, and every byte stays`, SHELL, async () => {
      const h = hostFor("t026-late");
      const f = build(h, "late");
      prepare(h, f.repo);
      await withSync("t026-late", async (service) => {
        const r = await approved(service, f.repo);
        const rv = await reviewed(service, r, RESET(f.c.m2, "hard"));
        change(h, f.repo);
        const before = stateOf(h, f.repo);
        const from = service.runner.calls.length;
        expect(outcome(await service.response(sendRun(service, r, rv.workbenchToken)))).toEqual(expected);
        expect(steps(service, from)).toEqual([]);
        expect(stateOf(h, f.repo)).toEqual(before);
      });
    }, TIMEOUT_MS);
  }

  // Control: skip `trackedChanges` for every Hard run; the case must fail.
  caseTest("T026", "data-model §4: a hook that changes a tracked file after a Hard reset gives failed-with-effects, because the tracked files differ from the target", SHELL, async () => {
    const h = hostFor("t026-dirty");
    const f = build(h, "dirty-after");
    h.write(`${f.repo}/.git/hooks/post-index-change`, "#!/bin/sh\nprintf 'hook\\n' >> b.txt\n");
    await withSync("t026-dirty", async (service) => {
      const r = await approved(service, f.repo);
      const response = await run(service, r, RESET(f.c.m2, "hard"));
      expect({ ...outcome(response), trackedChanges: response.result?.trackedChanges }).toEqual({ ...WITH_EFFECTS, trackedChanges: 1 });
    });
  }, TIMEOUT_MS);

  // Control: leave the `indexMatches` end out of `firstEnd`; the cause must become GIT_FAILED.
  caseTest("T026", "001 contract §5: the index comparison after a Hard reset at its deadline, with the status read ended by the Job close, leaves the outcome unknown with DEADLINE", SHELL, async () => {
    const h = hostFor("t026-deadline");
    const f = build(h, "result-deadline");
    await withSync("t026-deadline", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, RESET(f.c.m2, "hard"));
      const after = (match: (c: { arguments: readonly string[] }) => boolean) => (c: { arguments: readonly string[] }) => service.runner.calls.some((x) => isReset(x) && x.exit !== undefined) && match(c);
      const stop = siblingDeadline(service, after((c) => c.arguments.includes("diff-index")), after((c) => c.arguments.includes("status")));
      const response = await service.response<ResetRun>(sendRun(service, r, rv.workbenchToken)).finally(stop);
      const entry = service.log().find((e) => (e as { operationId?: string }).operationId === response.operationId) as { cause?: string } | undefined;
      expect({ ...outcome(response), cause: entry?.cause }).toEqual({ state: "unknown", code: "STATE_UNKNOWN", cause: "DEADLINE" });
      expect(steps(service).length).toBe(1);
    });
  }, SIBLING_TIMEOUT_MS);
});
