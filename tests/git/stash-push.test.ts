// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T040 and T082: `reviewWorkbench` and `runWorkbench` with action `stash-push` (SC-001, spec US1, FR-011 to FR-013, FR-037, FR-038, plan.md D4, D11, data-model §6 to §9).
// The oracle is Git's own `git stash push` on a copy. Fresh Git reads decide every expectation, never message text.

import { expect } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { MERGE_MESSAGE_BYTES } from "../../src/contracts/limits";
import { printOrigin } from "../origin";
import type { RecordedCall } from "./bun-runner";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { fc, fiModes, gitOut, gitRun, importStream, markers, stageEntries, type GitHost } from "./remote-fixtures";
import { caseTest, keepConfigs, once, type RegistrationResult, type Service, type ServiceResponse } from "./service-harness";
import { ANY_EXIT, hostFor, native, refreshIndex, register, TIMEOUT_MS, until, withSync as syncService } from "./sync-harness";

// FR-037: each case keeps the bytes of every configuration file of the repositories that it registers.
const withSync = (name: string, body: (service: Service) => Promise<void>) => syncService(name, (service) => keepConfigs(service, body));

for (const module of ["stash", "workbench-review", "switch", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T040";
const T082 = "T082";
const T046 = "T046";
const T083 = "T083";
const SHELL = ["shell-double"] as const;
const L = "--no-lazy-fetch";
const SUCCEEDED = { state: "succeeded", code: undefined };
const WITH_EFFECTS = { state: "failed-with-effects", code: "FAILED_WITH_EFFECTS" };
const outcome = (r: { state: string; code?: string }) => ({ state: r.state, code: r.code });
const refusal = (r: ServiceResponse<unknown>) => ({ ...outcome(r), result: r.result });
const unavailable = (reason: string, extra: object = {}) => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason, ...extra } });
const inTheWay = (paths: string[]) => ({ state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths, more: 0 } });
const nothing = (submodules: boolean) => unavailable("nothing-to-stash", { plan: { submodules, ignoredReplaced: 0 } });

interface Options {
  message: string | null;
  includeUntracked: boolean;
  keepIndex: boolean;
  staged: boolean;
}
interface Plan {
  submodules: boolean;
  ignoredReplaced: number;
}
interface Reviewed {
  action: string;
  plan: Plan;
  workbenchToken: string;
}
interface PushRun {
  action: string;
  created: string | null;
  selector: string | null;
  workingUnchanged: boolean;
  remaining: { submodules: number };
  outputTail?: string;
}

// US1.1 to US1.4: the defaults, Include untracked files, Keep staged changes, and Stash staged changes only (FR-012).
const DEFAULT: Options = { message: null, includeUntracked: false, keepIndex: false, staged: false };
const OPTION_SETS: Record<"default" | "untracked" | "keep" | "staged", Options> = {
  default: DEFAULT,
  untracked: { ...DEFAULT, includeUntracked: true },
  keep: { ...DEFAULT, keepIndex: true },
  staged: { ...DEFAULT, staged: true },
};
const SETS = Object.entries(OPTION_SETS);
const PUSH = (o: Options = DEFAULT) => ({ action: "stash-push", ...o });
// Plan.md D4 step argv. git(1) `-c` sets a value for this command only.
const flags = (o: Options) => ["--quiet", ...(o.includeUntracked ? ["--include-untracked"] : []), o.keepIndex ? "--keep-index" : "--no-keep-index", ...(o.staged ? ["--staged"] : []), ...(o.message === null ? [] : [`--message=${o.message}`])];
const stepArgs = (o: Options) => [L, "-c", "submodule.recurse=false", "stash", "push", ...flags(o)];
const oraclePush = (h: GitHost, repo: string, o: Options, allowExit = [0]) => gitRun(h, repo, ["stash", "push", ...flags(o)], { allowExit });

const review = (service: Service, r: RegistrationResult, payload: object) => service.request<Reviewed>("reviewWorkbench", payload, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
// `carried` holds the `message` of a 0.1.8 run (contract Δ3 "Run input").
const sendRun = (service: Service, r: RegistrationResult, token: string, carried: object = {}) => service.send("runWorkbench", { workbenchToken: token, start: true, ...carried }, { repositoryId: r.repositoryId });
const runToken = (service: Service, r: RegistrationResult, token: string, carried: object = {}) => service.response<PushRun>(sendRun(service, r, token, carried));

async function reviewed(service: Service, r: RegistrationResult, payload: object): Promise<Reviewed> {
  const response = await review(service, r, payload);
  expect({ ...outcome(response), result: response.state === "succeeded" ? "result" : response.result }).toEqual({ ...SUCCEEDED, result: "result" });
  expect(typeof response.result!.workbenchToken).toBe("string");
  return response.result!;
}

const steps = (service: Service, from = 0) => service.runner.calls.slice(from).filter((c) => c.environmentPolicy === "integrate").map((c) => [...c.arguments]);
const pushExits = (service: Service, from = 0) => service.runner.calls.slice(from).filter((c) => c.environmentPolicy === "integrate").map((c) => c.exit?.exitCode);

async function approved(service: Service, repo: string): Promise<RegistrationResult> {
  const r = await register(service, repo);
  const trust = await service.readTrust(r.repositoryId);
  if (trust.result!.approvalRequired.workbench) expect((await service.approveTrust(r.repositoryId, "stash")).state).toBe("succeeded");
  return r;
}

const stashOid = (h: GitHost, repo: string) => gitRun(h, repo, ["rev-parse", "--verify", "-q", "refs/stash"], { allowExit: [0, 1] }).stdout.toString("utf8").trim();
const subHead = (h: GitHost, repo: string) => gitOut(h, `${repo}/sub`, ["rev-parse", "HEAD"]).trim();

// Plan.md D15: HEAD, the index, the SHA-256 of each working file, the untracked files, and the stash reflog.
// `nested: false` leaves out the files below a nested `.git` folder: Git keeps its own submodule bookkeeping there.
function stateOf(h: GitHost, repo: string, nested = true) {
  const files = Object.entries(h.digests(repo)).filter(([path]) => nested || !path.includes("/.git/"));
  return {
    head: gitRun(h, repo, ["symbolic-ref", "-q", "HEAD"], { allowExit: [0, 1] }).stdout.toString("utf8").trim(),
    oid: gitRun(h, repo, ["rev-parse", "--verify", "-q", "HEAD"], { allowExit: [0, 1] }).stdout.toString("utf8").trim(),
    index: stageEntries(h, repo),
    files: Object.fromEntries(files),
    untracked: gitOut(h, repo, ["ls-files", "-z", "--others", "--exclude-standard"]),
    stash: stashOid(h, repo) === "" ? "" : gitOut(h, repo, ["log", "-g", "-z", "--format=%H%x00%gd%x00%gs", "refs/stash", "--"]),
    markers: markers(h, repo),
  };
}

function initRepo(h: GitHost, path: string): string {
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", path]);
  for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) gitRun(h, path, ["config", key, value]);
  return path;
}

let builds = 0;
// One commit H. `build.log` and `other.log` are tracked although `.gitignore` names `*.log`.
function build(h: GitHost, name: string): string {
  const repo = initRepo(h, `${h.root}/${name}-${++builds}`);
  importStream(h, repo, [fc({ mark: 1, message: "base\n", files: { ".gitignore": "*.log\n", "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n", "build.log": "L\n", "other.log": "O\n" } })]);
  gitRun(h, repo, ["reset", "-q", "--hard", "main"]);
  return repo;
}

// A superproject whose HEAD records the submodule `sub` at s1, with the checkout at s2. A plain clone and `submodule init` need no `protocol.file.allow`.
function buildSuper(h: GitHost, name: string): { repo: string; s1: string; s2: string } {
  const sub = initRepo(h, `${h.root}/${name}-sub-${++builds}`);
  const s = importStream(h, sub, [fc({ mark: 1, message: "s1\n", files: { "s.txt": "1\n" } }), fc({ mark: 2, message: "s2\n", from: 1, files: { "s.txt": "2\n" } })]);
  const repo = initRepo(h, `${h.root}/${name}-${builds}`);
  const gitmodules = `[submodule "sub"]\n\tpath = sub\n\turl = ${sub}\n`;
  importStream(h, repo, [fiModes({ mark: 1, message: "c1\n", entries: { ".gitmodules": ["100644", gitmodules], sub: ["160000", s.get(1)!], "f.txt": ["100644", "f\n"] } })]);
  gitRun(h, repo, ["reset", "-q", "--hard", "main"]);
  gitRun(h, h.root, ["clone", "-q", "--no-checkout", "--", sub, `${repo}/sub`]);
  gitRun(h, `${repo}/sub`, ["checkout", "-q", "--detach", s.get(2)!]);
  gitRun(h, repo, ["submodule", "init"]);
  return { repo, s1: s.get(1)!, s2: s.get(2)! };
}

let copies = 0;
const copyOf = (h: GitHost, repo: string) => {
  const to = `${h.root}/copy-${++copies}`;
  h.copy(repo, to);
  return refreshIndex(h, to);
};

// US1.1 to US1.4: a staged change in `a.txt`, unstaged changes in `b.txt` and `c.txt`, and the untracked file `u.txt`.
function dirty(h: GitHost, repo: string): void {
  stagedChange(h, repo);
  h.write(`${repo}/b.txt`, "b local\n");
  h.write(`${repo}/c.txt`, "c local\n");
  h.write(`${repo}/u.txt`, "u\n");
}

function stagedChange(h: GitHost, repo: string): void {
  h.write(`${repo}/a.txt`, "a staged\n");
  gitRun(h, repo, ["add", "--", "a.txt"]);
}

// The tracked file `build.log` leaves the index, and an ignored file of the same name takes its place.
function ignoredInWay(h: GitHost, repo: string): void {
  gitRun(h, repo, ["rm", "-q", "--cached", "--", "build.log"]);
  h.write(`${repo}/build.log`, "local\n");
}

// A nested repository with one commit.
function nest(h: GitHost, dir: string): void {
  gitRun(h, h.root, ["init", "-q", "--", dir]);
  h.write(`${dir}/n.txt`, "n\n");
  gitRun(h, dir, ["add", "--", "n.txt"]);
  gitRun(h, dir, ["commit", "-q", "-m", "nested"]);
}

describeGit("stash push (T040)", () => {
  caseTest(TASK, "SC-001 and US1.1 to US1.4: each option set equals Git's own stash push on a copy; the plan holds no submodule and no ignored file", SHELL, async () => {
    const h = hostFor("t040-options");
    for (const [name, o] of SETS) {
      const repo = build(h, `options-${name}`);
      dirty(h, repo);
      const c = copyOf(h, repo);
      oraclePush(h, c, o);
      await withSync(`t040-options-${name}`, async (service) => {
        const r = await approved(service, repo);
        const reads = service.runner.calls.length;
        const rv = await reviewed(service, r, PUSH(o));
        expect({ name, plan: rv.plan }).toEqual({ name, plan: { submodules: false, ignoredReplaced: 0 } });
        // Plan.md D4 step 2: one status read, with the untracked files only for Include untracked files.
        const status = service.runner.calls.slice(reads).filter((c) => c.arguments.includes("status")).map((c) => [...c.arguments]);
        expect({ name, status }).toEqual({ name, status: [[L, "--no-optional-locks", "--literal-pathspecs", "status", "--porcelain=v2", "-z", `--untracked-files=${o.includeUntracked ? "normal" : "no"}`, "--ignore-submodules=dirty", "--no-show-stash"]] });
        const from = service.runner.calls.length;
        const response = await runToken(service, r, rv.workbenchToken);
        expect({ name, ...outcome(response), result: response.result }).toEqual({ name, ...SUCCEEDED, result: { action: "stash-push", created: stashOid(h, c), selector: "stash@{0}", workingUnchanged: false, remaining: { submodules: 0 } } });
        expect({ name, steps: steps(service, from) }).toEqual({ name, steps: [stepArgs(o)] });
      });
      expect({ name, state: stateOf(h, repo) }).toEqual({ name, state: stateOf(h, c) });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "US1.5 and US1.6: a clean tree gives nothing-to-stash with the push plan for each option set; untracked files alone count only with Include untracked files; an unborn branch gives unborn; Git's own push stores nothing; no step starts and every byte stays", SHELL, async () => {
    const h = hostFor("t040-nothing");
    const clean = build(h, "clean");
    const untracked = build(h, "untracked-only");
    h.write(`${untracked}/u.txt`, "u\n");
    const unborn = build(h, "unborn");
    gitRun(h, unborn, ["checkout", "-q", "--orphan", "fresh"]);
    // Git exits 0 and stores no entry when nothing is in scope. It refuses a push on an unborn branch.
    for (const [repo, exit] of [[clean, "zero"], [untracked, "zero"], [unborn, "non-zero"]] as const) {
      const c = copyOf(h, repo);
      const git = oraclePush(h, c, DEFAULT, ANY_EXIT);
      expect({ repo, exit: git.exitCode === 0 ? "zero" : "non-zero", entry: stashOid(h, c) }).toEqual({ repo, exit, entry: "" });
    }
    const expected: Record<string, (set: string) => object> = {
      clean: () => nothing(false),
      "untracked-only": (set) => (set === "untracked" ? SUCCEEDED : nothing(false)),
      unborn: () => unavailable("unborn"),
    };
    for (const [name, repo] of [["clean", clean], ["untracked-only", untracked], ["unborn", unborn]] as const) {
      const before = stateOf(h, repo);
      await withSync(`t040-nothing-${name}`, async (service) => {
        const r = await approved(service, repo);
        const from = service.runner.calls.length;
        for (const [set, o] of SETS) {
          const response = await review(service, r, PUSH(o));
          const got: object = response.state === "succeeded" ? outcome(response) : refusal(response);
          expect({ name, set, got }).toEqual({ name, set, got: expected[name]!(set) });
        }
        expect({ name, steps: steps(service, from) }).toEqual({ name, steps: [] });
      });
      expect({ name, state: stateOf(h, repo) }).toEqual({ name, state: before });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-037 and O-20: a gitlink-only tree refuses with nothing-to-stash and the push plan with submodules true and ignoredReplaced 0 for each option set; Git's own push exits 0 and stores no entry; no step starts and every byte stays", SHELL, async () => {
    const h = hostFor("t040-gitlink-only");
    const f = buildSuper(h, "gitlink-only");
    const c = copyOf(h, f.repo);
    expect({ exit: oraclePush(h, c, DEFAULT).exitCode, entry: stashOid(h, c) }).toEqual({ exit: 0, entry: "" });
    const before = stateOf(h, f.repo);
    await withSync("t040-gitlink-only", async (service) => {
      const r = await approved(service, f.repo);
      const from = service.runner.calls.length;
      for (const [set, o] of SETS) expect({ set, ...refusal(await review(service, r, PUSH(o))) }).toEqual({ set, ...nothing(true) });
      expect(steps(service, from)).toEqual([]);
    });
    expect(stateOf(h, f.repo)).toEqual(before);
    expect(subHead(h, f.repo)).toBe(f.s2);
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-037 and plan.md D15 control mutation 8: a gitlink change plus one tracked file change gives submodules true, creates an entry with exit 0, and keeps the submodule change, as Git's own stash push on a copy", SHELL, async () => {
    const h = hostFor("t040-gitlink-file");
    const f = buildSuper(h, "gitlink-file");
    h.write(`${f.repo}/f.txt`, "f local\n");
    const c = copyOf(h, f.repo);
    expect(oraclePush(h, c, DEFAULT).exitCode).toBe(0);
    expect(stashOid(h, c)).not.toBe("");
    await withSync("t040-gitlink-file", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, PUSH());
      expect(rv.plan).toEqual({ submodules: true, ignoredReplaced: 0 });
      const from = service.runner.calls.length;
      const response = await runToken(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({ ...SUCCEEDED, result: { action: "stash-push", created: stashOid(h, c), selector: "stash@{0}", workingUnchanged: false, remaining: { submodules: 1 } } });
      expect(pushExits(service, from)).toEqual([0]);
    });
    expect(stateOf(h, f.repo, false)).toEqual(stateOf(h, c, false));
    expect(subHead(h, f.repo)).toBe(f.s2);
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-037, plan.md D11 and D15 control mutation 11: with submodule.recurse=true, Keep staged changes keeps the submodule checkout, as Git's own push with -c submodule.recurse=false on a copy; Git's own push without it moves the checkout (research.md R4c)", SHELL, async () => {
    const h = hostFor("t040-recurse");
    const f = buildSuper(h, "recurse");
    gitRun(h, f.repo, ["config", "submodule.recurse", "true"]);
    h.write(`${f.repo}/f.txt`, "f local\n");
    const [c, moved] = [copyOf(h, f.repo), copyOf(h, f.repo)];
    gitRun(h, c, ["-c", "submodule.recurse=false", "stash", "push", ...flags(OPTION_SETS.keep)]);
    gitRun(h, moved, ["stash", "push", ...flags(OPTION_SETS.keep)]);
    expect({ override: subHead(h, c), plain: subHead(h, moved) }).toEqual({ override: f.s2, plain: f.s1 });
    await withSync("t040-recurse", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, PUSH(OPTION_SETS.keep));
      expect(rv.plan).toEqual({ submodules: true, ignoredReplaced: 0 });
      const from = service.runner.calls.length;
      const response = await runToken(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({ ...SUCCEEDED, result: { action: "stash-push", created: stashOid(h, c), selector: "stash@{0}", workingUnchanged: false, remaining: { submodules: 1 } } });
      expect(steps(service, from)).toEqual([stepArgs(OPTION_SETS.keep)]);
    });
    expect(subHead(h, f.repo)).toBe(f.s2);
    expect(stateOf(h, f.repo, false)).toEqual(stateOf(h, c, false));
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-038 and O-16: an ignored file in the place of a tracked file gives ignoredReplaced 1 for each option set without Stash staged changes only, and the push replaces it as Git's own stash push on a copy; an ignored file added after the review gives STALE_REVIEW stash-changed and no step", SHELL, async () => {
    const h = hostFor("t040-ignored");
    const repo = build(h, "ignored");
    ignoredInWay(h, repo);
    const c = copyOf(h, repo);
    oraclePush(h, c, DEFAULT);
    expect(h.read(`${c}/build.log`)?.toString()).toBe("L\n");
    await withSync("t040-ignored", async (service) => {
      const r = await approved(service, repo);
      for (const set of ["untracked", "keep"] as const) expect({ set, plan: (await reviewed(service, r, PUSH(OPTION_SETS[set]))).plan }).toEqual({ set, plan: { submodules: false, ignoredReplaced: 1 } });
      const rv = await reviewed(service, r, PUSH());
      expect(rv.plan).toEqual({ submodules: false, ignoredReplaced: 1 });
      expect(outcome(await runToken(service, r, rv.workbenchToken))).toEqual(SUCCEEDED);
    });
    expect(stateOf(h, repo)).toEqual(stateOf(h, c));

    // `other.log` leaves the index and the folder, so a file there later is an ignored file in the way that the status digest does not show.
    const late = build(h, "ignored-late");
    ignoredInWay(h, late);
    gitRun(h, late, ["rm", "-q", "--", "other.log"]);
    await withSync("t040-ignored-late", async (service) => {
      const r = await approved(service, late);
      const rv = await reviewed(service, r, PUSH());
      expect(rv.plan).toEqual({ submodules: false, ignoredReplaced: 1 });
      h.write(`${late}/other.log`, "late\n");
      const before = stateOf(h, late);
      const from = service.runner.calls.length;
      expect(refusal(await runToken(service, r, rv.workbenchToken))).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "stash-push", reason: "stash-changed" } });
      expect(steps(service, from)).toEqual([]);
      expect(stateOf(h, late)).toEqual(before);
    });
  }, TIMEOUT_MS);

  // Plan.md O-21 record: `--staged` runs `apply -R` and no `reset --hard` (`builtin/stash.c` `do_push_stash`). Git refuses to create the path where the ignored file is.
  caseTest(TASK, "plan.md O-21: with Stash staged changes only, Git's own push keeps an ignored file in the place of a tracked file and fails after it stores an entry; the plan gives ignoredReplaced 0, and the run equals Git's push on a copy with failed-with-effects and workingUnchanged", SHELL, async () => {
    const h = hostFor("t040-o21");
    const repo = build(h, "o21");
    ignoredInWay(h, repo);
    const c = copyOf(h, repo);
    const git = oraclePush(h, c, OPTION_SETS.staged, ANY_EXIT);
    expect({ failed: git.exitCode !== 0, entry: stashOid(h, c) !== "", bytes: h.read(`${c}/build.log`)?.toString() }).toEqual({ failed: true, entry: true, bytes: "local\n" });
    await withSync("t040-o21", async (service) => {
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, PUSH(OPTION_SETS.staged));
      expect(rv.plan).toEqual({ submodules: false, ignoredReplaced: 0 });
      const response = await runToken(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({ ...WITH_EFFECTS, result: { action: "stash-push", created: stashOid(h, c), selector: "stash@{0}", workingUnchanged: true, remaining: { submodules: 0 }, outputTail: expect.any(String) } });
    });
    expect(stateOf(h, repo)).toEqual(stateOf(h, c));
  }, TIMEOUT_MS);

  caseTest(TASK, "research.md R1 and spec edge: a staged and an unstaged change in one file make Stash staged changes only fail after Git stores an entry; the run gives failed-with-effects with the entry and workingUnchanged, as Git's own push on a copy", SHELL, async () => {
    const h = hostFor("t040-staged-failed");
    const repo = build(h, "staged-failed");
    stagedChange(h, repo);
    h.write(`${repo}/a.txt`, "a local\n");
    const c = copyOf(h, repo);
    const git = oraclePush(h, c, OPTION_SETS.staged, ANY_EXIT);
    expect({ failed: git.exitCode !== 0, entry: stashOid(h, c) !== "" }).toEqual({ failed: true, entry: true });
    await withSync("t040-staged-failed", async (service) => {
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, PUSH(OPTION_SETS.staged));
      expect(rv.plan).toEqual({ submodules: false, ignoredReplaced: 0 });
      const from = service.runner.calls.length;
      const response = await runToken(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({ ...WITH_EFFECTS, result: { action: "stash-push", created: stashOid(h, c), selector: "stash@{0}", workingUnchanged: true, remaining: { submodules: 0 }, outputTail: expect.any(String) } });
      expect(pushExits(service, from)).toEqual([git.exitCode]);
    });
    expect(stateOf(h, repo)).toEqual(stateOf(h, c));
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-013: an untracked folder in place of a tracked file and a nested repository in an ignored folder in place of a tracked file refuse with UNTRACKED_IN_WAY for each option set; no step starts and every byte stays; Git's own push deletes the untracked folder on a copy", SHELL, async () => {
    const h = hostFor("t040-in-the-way");
    const folder = (repo: string) => {
      rmSync(native(`${repo}/b.txt`));
      h.write(`${repo}/b.txt/keep.txt`, "keep\n");
    };
    const cases: [string, (repo: string) => void, string[]][] = [
      ["untracked folder in place of a tracked file", folder, ["b.txt"]],
      [
        "nested repository in an ignored folder",
        (repo) => {
          gitRun(h, repo, ["rm", "-q", "--", "build.log"]);
          nest(h, `${repo}/build.log`);
        },
        ["build.log"],
      ],
    ];
    for (const [name, prepare, paths] of cases) {
      const repo = build(h, "way");
      // A staged change, so Stash staged changes only reaches the check too.
      stagedChange(h, repo);
      prepare(repo);
      const before = stateOf(h, repo);
      await withSync(`t040-way-${paths[0]}`, async (service) => {
        const r = await approved(service, repo);
        const from = service.runner.calls.length;
        for (const [set, o] of SETS) expect({ name, set, ...refusal(await review(service, r, PUSH(o))) }).toEqual({ name, set, ...inTheWay(paths) });
        expect({ name, steps: steps(service, from) }).toEqual({ name, steps: [] });
      });
      expect({ name, state: stateOf(h, repo) }).toEqual({ name, state: before });
    }
    // Spec edge: without Include untracked files, Git's own push deletes the untracked folder, and the entry does not hold it.
    const lost = build(h, "way-lost");
    folder(lost);
    const c = copyOf(h, lost);
    oraclePush(h, c, DEFAULT);
    expect(existsSync(native(`${c}/b.txt/keep.txt`))).toBe(false);
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-013 and research.md R4b: an untracked nested repository in place of a tracked file refuses with UNTRACKED_IN_WAY for each option set, Include untracked files included, alone and with a staged change; alone, Stash staged changes only gives nothing-staged; Git's own push -u deletes it on a copy; no step starts and every byte stays", SHELL, async () => {
    const h = hostFor("t040-r4b");
    const replace = (repo: string) => {
      rmSync(native(`${repo}/b.txt`));
      nest(h, `${repo}/b.txt`);
    };
    const alone = build(h, "r4b-alone");
    replace(alone);
    const withStaged = build(h, "r4b-staged");
    stagedChange(h, withStaged);
    replace(withStaged);
    // R4b: Git's own push with Include untracked files deletes the nested repository and stores none of it.
    const c = copyOf(h, alone);
    oraclePush(h, c, OPTION_SETS.untracked);
    expect(existsSync(native(`${c}/b.txt/.git`))).toBe(false);
    // Git stores no entry for `--staged` without a staged change.
    const s = copyOf(h, alone);
    oraclePush(h, s, OPTION_SETS.staged, ANY_EXIT);
    expect(stashOid(h, s)).toBe("");
    for (const [name, repo] of [["with a staged change", withStaged], ["alone", alone]] as const) {
      const before = stateOf(h, repo);
      await withSync(`t040-r4b-${name.replaceAll(" ", "-")}`, async (service) => {
        const r = await approved(service, repo);
        const from = service.runner.calls.length;
        for (const [set, o] of SETS) {
          const expected = name === "alone" && set === "staged" ? unavailable("nothing-staged") : inTheWay(["b.txt"]);
          expect({ name, set, ...refusal(await review(service, r, PUSH(o))) }).toEqual({ name, set, ...expected });
        }
        expect({ name, steps: steps(service, from) }).toEqual({ name, steps: [] });
      });
      expect({ name, state: stateOf(h, repo) }).toEqual({ name, state: before });
    }
  }, TIMEOUT_MS);

  // Research.md R9: on Windows the `MergeMessage` bound refuses before the `message-size` command-line bound. An escaped `"` takes 2 units, the most of any character.
  caseTest(TASK, "plan.md D4 and research.md R9: a message with LF, a message with a leading -, and MERGE_MESSAGE_BYTES of the widest argv character each stay one message, as Git's own stash push --message on a copy; one more byte gives INVALID_REQUEST before any process", SHELL, async () => {
    const h = hostFor("t040-message");
    const messages = ["line1\nline2", "-x --include-untracked", '"'.repeat(MERGE_MESSAGE_BYTES)];
    for (const [i, message] of messages.entries()) {
      const repo = build(h, `message-${i}`);
      h.write(`${repo}/b.txt`, "b local\n");
      const o = { ...DEFAULT, message };
      const c = copyOf(h, repo);
      oraclePush(h, c, o);
      await withSync(`t040-message-${i}`, async (service) => {
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, PUSH(o));
        const from = service.runner.calls.length;
        expect({ i, ...outcome(await runToken(service, r, rv.workbenchToken)) }).toEqual({ i, ...SUCCEEDED });
        expect({ i, steps: steps(service, from) }).toEqual({ i, steps: [stepArgs(o)] });
      });
      expect({ i, state: stateOf(h, repo) }).toEqual({ i, state: stateOf(h, c) });
    }
    // R9: Git turns LF into a space, and the leading `-` text stays message text without a third parent.
    const [lf, dash] = [build(h, "message-lf"), build(h, "message-dash")];
    for (const repo of [lf, dash]) h.write(`${repo}/b.txt`, "b local\n");
    oraclePush(h, lf, { ...DEFAULT, message: messages[0]! });
    oraclePush(h, dash, { ...DEFAULT, message: messages[1]! });
    expect(gitOut(h, lf, ["log", "-g", "-1", "--format=%gs", "refs/stash", "--"])).toBe("On main: line1 line2\n");
    expect(gitOut(h, dash, ["log", "-g", "-1", "--format=%gs%x00%P", "refs/stash", "--"]).split("\0").map((v, k) => (k === 1 ? v.trim().split(" ").length : v))).toEqual(["On main: -x --include-untracked", 2]);
    const longer = build(h, "message-longer");
    h.write(`${longer}/b.txt`, "b local\n");
    await withSync("t040-message-longer", async (service) => {
      const r = await approved(service, longer);
      const from = service.runner.calls.length;
      const response = await review(service, r, PUSH({ ...DEFAULT, message: "m".repeat(MERGE_MESSAGE_BYTES + 1) }));
      expect({ ...outcome(response), calls: service.runner.calls.length - from }).toEqual({ state: "rejected", code: "INVALID_REQUEST", calls: 0 });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-013: unmerged index entries give CONFLICTED for each option set; Stash staged changes only with unstaged changes alone gives nothing-staged; Git's own push stores no entry for either on a copy; no step starts and every byte stays", SHELL, async () => {
    const h = hostFor("t040-refusals");
    const conflicted = build(h, "conflicted");
    // Unmerged index entries without a marker (git-update-index(1) `--index-info`).
    const blob = gitOut(h, conflicted, ["rev-parse", "HEAD:a.txt"]).trim();
    gitRun(h, conflicted, ["update-index", "--index-info"], { input: Buffer.from(`0 ${"0".repeat(40)}\ta.txt\n100644 ${blob} 1\ta.txt\n100644 ${blob} 2\ta.txt\n100644 ${blob} 3\ta.txt\n`) });
    const unstaged = build(h, "unstaged");
    h.write(`${unstaged}/b.txt`, "b local\n");
    for (const [repo, o] of [[conflicted, DEFAULT], [unstaged, OPTION_SETS.staged]] as const) {
      const c = copyOf(h, repo);
      oraclePush(h, c, o, ANY_EXIT);
      expect({ repo, entry: stashOid(h, c) }).toEqual({ repo, entry: "" });
    }
    for (const [name, repo] of [["conflicted", conflicted], ["unstaged", unstaged]] as const) {
      const before = stateOf(h, repo);
      await withSync(`t040-refusal-${name}`, async (service) => {
        const r = await approved(service, repo);
        const from = service.runner.calls.length;
        const sets = name === "conflicted" ? SETS : SETS.filter(([set]) => set === "staged");
        for (const [set, o] of sets) {
          const expected = name === "conflicted" ? { state: "failed", code: "CONFLICTED", result: { unmerged: 1 } } : unavailable("nothing-staged");
          expect({ name, set, ...refusal(await review(service, r, PUSH(o))) }).toEqual({ name, set, ...expected });
        }
        expect({ name, steps: steps(service, from) }).toEqual({ name, steps: [] });
      });
      expect({ name, state: stateOf(h, repo) }).toEqual({ name, state: before });
    }
  }, TIMEOUT_MS);
});

// Research.md R4e P2 and P3: the folder of the gitlink `sub` replaced by a file, or deleted.
const GITLINK_FOLDER: [string, (h: GitHost, repo: string) => void][] = [
  [
    "replaced-by-file",
    (h, repo) => {
      rmSync(native(`${repo}/sub`), { recursive: true, force: true });
      h.write(`${repo}/sub`, "file\n");
    },
  ],
  ["deleted", (_h, repo) => rmSync(native(`${repo}/sub`), { recursive: true, force: true })],
];

describeGit("stash push with gitlink paths (T082)", () => {
  caseTest(T082, "FR-013, FR-037, research.md R4e P2, P3 and plan.md D15 control mutation 20: a gitlink folder replaced by a file and a deleted gitlink folder, alone, give nothing-to-stash with the plan submodules false for each option set; Git's own push exits 0 and stores no entry on a copy; no step starts and every byte stays", SHELL, async () => {
    const h = hostFor("t082-folder-alone");
    for (const [name, change] of GITLINK_FOLDER) {
      const f = buildSuper(h, `folder-${name}`);
      change(h, f.repo);
      for (const [set, o] of SETS) {
        const c = copyOf(h, f.repo);
        expect({ name, set, exit: oraclePush(h, c, o, ANY_EXIT).exitCode, entry: stashOid(h, c) }).toEqual({ name, set, exit: 0, entry: "" });
      }
      const before = stateOf(h, f.repo);
      await withSync(`t082-folder-alone-${name}`, async (service) => {
        const r = await approved(service, f.repo);
        const from = service.runner.calls.length;
        for (const [set, o] of SETS) expect({ name, set, ...refusal(await review(service, r, PUSH(o))) }).toEqual({ name, set, ...nothing(false) });
        expect({ name, steps: steps(service, from) }).toEqual({ name, steps: [] });
      });
      expect({ name, state: stateOf(h, f.repo) }).toEqual({ name, state: before });
    }
  }, TIMEOUT_MS);

  caseTest(T082, "FR-037 and research.md R4e P2b, P3b: a gitlink folder replaced by a file or deleted, plus one file change, gives the plan submodules false; the run creates an entry with exit 0, as Git's own stash push on a copy", SHELL, async () => {
    const h = hostFor("t082-folder-file");
    for (const [name, change] of GITLINK_FOLDER) {
      const f = buildSuper(h, `folder-file-${name}`);
      change(h, f.repo);
      h.write(`${f.repo}/f.txt`, "f local\n");
      const c = copyOf(h, f.repo);
      expect({ name, exit: oraclePush(h, c, DEFAULT, ANY_EXIT).exitCode, entry: stashOid(h, c) !== "" }).toEqual({ name, exit: 0, entry: true });
      await withSync(`t082-folder-file-${name}`, async (service) => {
        const r = await approved(service, f.repo);
        const rv = await reviewed(service, r, PUSH());
        expect({ name, plan: rv.plan }).toEqual({ name, plan: { submodules: false, ignoredReplaced: 0 } });
        const from = service.runner.calls.length;
        const response = await runToken(service, r, rv.workbenchToken);
        expect({ name, ...outcome(response), result: response.result }).toEqual({ name, ...SUCCEEDED, result: { action: "stash-push", created: stashOid(h, c), selector: "stash@{0}", workingUnchanged: false, remaining: { submodules: 0 } } });
        expect({ name, exits: pushExits(service, from) }).toEqual({ name, exits: [0] });
      });
      expect({ name, state: stateOf(h, f.repo) }).toEqual({ name, state: stateOf(h, c) });
    }
  }, TIMEOUT_MS);

  caseTest(T082, "FR-013, FR-037 and research.md R4e P11: a staged gitlink alone gives nothing-to-stash with the plan submodules true for each option set; Git's own push exits 0 and stores no entry on a copy; no step starts and every byte stays", SHELL, async () => {
    const h = hostFor("t082-staged-gitlink");
    const f = buildSuper(h, "staged-gitlink");
    gitRun(h, f.repo, ["add", "--", "sub"]);
    for (const [set, o] of SETS) {
      const c = copyOf(h, f.repo);
      expect({ set, exit: oraclePush(h, c, o, ANY_EXIT).exitCode, entry: stashOid(h, c) }).toEqual({ set, exit: 0, entry: "" });
    }
    const before = stateOf(h, f.repo);
    await withSync("t082-staged-gitlink", async (service) => {
      const r = await approved(service, f.repo);
      const from = service.runner.calls.length;
      for (const [set, o] of SETS) expect({ set, ...refusal(await review(service, r, PUSH(o))) }).toEqual({ set, ...nothing(true) });
      expect(steps(service, from)).toEqual([]);
    });
    expect(stateOf(h, f.repo)).toEqual(before);
    expect(subHead(h, f.repo)).toBe(f.s2);
  }, TIMEOUT_MS);

  caseTest(T082, "FR-013, FR-037, research.md R4e P8 and plan.md D15 control mutation 21: with Stash staged changes only, a staged gitlink plus an unstaged file change gives the plan submodules true and ignoredReplaced 0; the run exits 0, creates the entry, gives remaining.submodules 1, and keeps the submodule checkout, as Git's own push on a copy", SHELL, async () => {
    const h = hostFor("t082-p8");
    const f = buildSuper(h, "p8");
    gitRun(h, f.repo, ["add", "--", "sub"]);
    h.write(`${f.repo}/f.txt`, "f local\n");
    const c = copyOf(h, f.repo);
    expect({ exit: oraclePush(h, c, OPTION_SETS.staged, ANY_EXIT).exitCode, entry: stashOid(h, c) !== "", sub: subHead(h, c) }).toEqual({ exit: 0, entry: true, sub: f.s2 });
    await withSync("t082-p8", async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, PUSH(OPTION_SETS.staged));
      expect(rv.plan).toEqual({ submodules: true, ignoredReplaced: 0 });
      const from = service.runner.calls.length;
      const response = await runToken(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({ ...SUCCEEDED, result: { action: "stash-push", created: stashOid(h, c), selector: "stash@{0}", workingUnchanged: false, remaining: { submodules: 1 } } });
      expect(pushExits(service, from)).toEqual([0]);
    });
    expect(stateOf(h, f.repo, false)).toEqual(stateOf(h, c, false));
    expect(subHead(h, f.repo)).toBe(f.s2);
  }, TIMEOUT_MS);

  // Plan.md D15 and research.md R4e QD: `--ignore-submodules=dirty` hides the dirty submodule from the status and candidate reads. The staged file change gives every option set an entry.
  caseTest(T046, "FR-037 and research.md R4e QD: a submodule at its recorded commit with a modified tracked file, plus one tracked file change, gives the plan submodules false for each option set; the run equals Git's own stash push on a copy, and the submodule checkout and its changed file stay", SHELL, async () => {
    const h = hostFor("t046-qd");
    for (const [name, o] of SETS) await qdPush(h, `t046-qd-${name}`, name, o);
  }, TIMEOUT_MS);

  // Plan.md D4 step 2: without `--no-show-stash`, the `# stash <n>` header of `status.showStash` changes with the push, so the status digest differs.
  caseTest(T083, "plan.md D4 step 2 and git-status(1) --no-show-stash: with status.showStash=true in the repository, Keep staged changes on the research.md R4e QD fixture gives workingUnchanged true; the run equals Git's own stash push on a copy", SHELL, () => qdPush(hostFor("t083-qd-show"), "t083-qd-show", "keep", OPTION_SETS.keep, true), TIMEOUT_MS);
});

// The calls of the run operation before its first step. The step names the run operation.
function beforeStep(service: Service, from: number) {
  const calls = service.runner.calls.slice(from);
  const at = calls.findIndex((c) => c.environmentPolicy === "integrate");
  expect(at).toBeGreaterThan(-1);
  return calls.slice(0, at).filter((c) => c.operationId === calls[at]!.operationId);
}

describeGit("stash push run frame (T104)", () => {
  // Plan.md D15 control mutation 62 (remove `observeBefore: false` from `stash-push`) turns this case red.
  caseTest("T104", "plan.md D2: no for-each-ref process runs between the run observation and the push step; the run observation reads the status again; the outcome equals Git's own stash push on a copy", SHELL, async () => {
    const h = hostFor("t104-push");
    const repo = build(h, "t104-push");
    dirty(h, repo);
    const c = copyOf(h, repo);
    oraclePush(h, c, DEFAULT);
    await withSync("t104-push", async (service) => {
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, PUSH());
      const from = service.runner.calls.length;
      const response = await runToken(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({ ...SUCCEEDED, result: { action: "stash-push", created: stashOid(h, c), selector: "stash@{0}", workingUnchanged: false, remaining: { submodules: 0 } } });
      const before = beforeStep(service, from);
      expect({ status: before.some((c) => c.arguments.includes("status")), refs: before.filter((c) => c.arguments.includes("for-each-ref")).length }).toEqual({ status: true, refs: 0 });
    });
    expect(stateOf(h, repo)).toEqual(stateOf(h, c));
  }, TIMEOUT_MS);
});

// Plan.md D4 (0.1.8, user decision 2026-12-11): the selector of the new entry comes from the `stashOf` reflog read (`stashHeadsArgs`).
const isHeadsRead = (c: RecordedCall) => c.arguments.includes("--format=%H%x00%gD%x00%gd");
// Plan.md D4 step argv: only the push step passes `-c submodule.recurse=false`.
const isPushStep = (c: { arguments: readonly string[] }) => c.arguments.includes("submodule.recurse=false") && c.arguments.includes("push");

describeGit("stash push selector from the push outcome (0.1.8)", () => {
  caseTest("T040", "plan.md D4: with an older entry, a branch and a tag named stash, and log.date=iso, the result selector equals the first `git stash list --format=%gd` line; one heads read runs after the step", SHELL, async () => {
    const h = hostFor("sel-push");
    const repo = build(h, "sel-push");
    gitRun(h, repo, ["config", "log.date", "iso"]);
    gitRun(h, repo, ["branch", "stash"]);
    gitRun(h, repo, ["tag", "stash"]);
    h.write(`${repo}/b.txt`, "older\n");
    gitRun(h, repo, ["stash", "push", "--quiet"]);
    dirty(h, repo);
    await withSync("sel-push", async (service) => {
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, PUSH());
      const from = service.runner.calls.length;
      const response = await runToken(service, r, rv.workbenchToken);
      const oracle = gitOut(h, repo, ["stash", "list", "--format=%gd"]).split("\n")[0];
      expect({ ...outcome(response), created: response.result!.created, selector: response.result!.selector }).toEqual({ ...SUCCEEDED, created: stashOid(h, repo), selector: oracle });
      expect(oracle).toBe("stash@{0}");
      const after = service.runner.calls.slice(from).slice(service.runner.calls.slice(from).findIndex(isPushStep) + 1);
      expect(after.filter(isHeadsRead).length).toBe(1);
    });
  }, TIMEOUT_MS);

  // Plan.md D4 and data-model §9: control mutation (drop the second-record check of `stashOf`) turns both cases red.
  // `older: false` covers the "exactly one record" check (P null). `older: true` covers "second record is P" with an older entry P.
  for (const older of [false, true]) {
    caseTest("T040", `plan.md D4 and data-model §9 (older entry ${older}): another writer pushes an entry after the push step and before the outcome reads; the result names the current refs/stash value with no selector, and the reviewed run's entry is stash@{1}`, SHELL, async () => {
      const label = `sel-race-${older}`;
      const h = hostFor(label);
      const repo = build(h, label);
      if (older) {
        h.write(`${repo}/c.txt`, "older\n");
        gitRun(h, repo, ["stash", "push", "--quiet"]);
      }
      dirty(h, repo);
      await withSync(label, async (service) => {
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, PUSH());
        let outside: string | null = null;
        // This exit barrier holds no call. At the push step exit, an outside `git stash push` stores another entry.
        const release = service.runner.holdExit((call) => {
          if (outside === null && isPushStep(call)) {
            h.write(`${repo}/b.txt`, "outside\n");
            gitRun(h, repo, ["stash", "push", "--quiet"]);
            outside = stashOid(h, repo);
          }
          return false;
        });
        const response = await runToken(service, r, rv.workbenchToken).finally(release);
        const list = gitOut(h, repo, ["log", "-g", "-z", "--format=%H%x00%gd", "refs/stash", "--"]).split("\0").slice(0, -1);
        expect(outside).not.toBeNull();
        expect({ state: response.state, code: response.code, created: response.result!.created, selector: response.result!.selector }).toEqual({ state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS", created: outside, selector: null });
        expect({ count: list.length / 2, first: list.slice(0, 2), second: list[3] }).toEqual({ count: older ? 3 : 2, first: [outside!, "stash@{0}"], second: "stash@{1}" });
      });
    }, TIMEOUT_MS);
  }
});

// T124: `stashOf` reads the value and parent 1 of `refs/stash` in one process, beside the reflog read (plan.md D4).
const namesStash = (c: { arguments: readonly string[] }) => c.arguments.includes("refs/stash");

describeGit("stash push outcome reads of refs/stash (T124)", () => {
  // Runs the reviewed Stash. `atPush` runs at the exit of the push step, before the outcome reads.
  async function runWith(service: Service, repo: string, atPush: () => void): Promise<{ response: ServiceResponse<PushRun>; after: RecordedCall[] }> {
    const r = await approved(service, repo);
    const rv = await reviewed(service, r, PUSH());
    const from = service.runner.calls.length;
    let done = false;
    const release = service.runner.holdExit((call) => {
      if (!done && isPushStep(call)) {
        done = true;
        atPush();
      }
      return false;
    });
    const response = await runToken(service, r, rv.workbenchToken).finally(release);
    expect(done).toBe(true);
    const own = service.runner.calls.slice(from);
    return { response, after: own.slice(own.findIndex(isPushStep) + 1) };
  }

  caseTest("T124", "plan.md D4: after a push that stored an entry, with and without an older entry, one value read and one reflog read name refs/stash, and no cat-file process runs; the result equals Git's own stash push on a copy", SHELL, async () => {
    for (const older of [false, true]) {
      const h = hostFor(`t124-count-${older}`);
      const repo = build(h, `t124-count-${older}`);
      if (older) {
        h.write(`${repo}/c.txt`, "older\n");
        gitRun(h, repo, ["stash", "push", "--quiet"]);
      }
      dirty(h, repo);
      const c = copyOf(h, repo);
      oraclePush(h, c, DEFAULT);
      await withSync(`t124-count-${older}`, async (service) => {
        const { response, after } = await runWith(service, repo, () => {});
        expect({ older, ...outcome(response), created: response.result!.created }).toEqual({ older, ...SUCCEEDED, created: stashOid(h, c) });
        expect({ older, stash: after.filter(namesStash).map((x) => x.arguments[3]!), objects: after.filter((x) => x.arguments.includes("cat-file")).length }).toEqual({ older, stash: ["for-each-ref", "log"], objects: 0 });
      });
    }
  }, TIMEOUT_MS);

  // Control mutation (drop the parent check of `stashOf`) turns this case red.
  caseTest("T124", "plan.md D4 and data-model §9: at the push step exit, another writer replaces the new entry with one whose parent 1 is not HEAD; the result names the current refs/stash value with no selector", SHELL, async () => {
    const h = hostFor("t124-parent");
    const repo = build(h, "t124-parent");
    const commit = (...parents: string[]) => gitOut(h, repo, ["commit-tree", ...parents.flatMap((p) => ["-p", p]), "-m", "outside", "HEAD^{tree}"]).trim();
    const head = gitOut(h, repo, ["rev-parse", "HEAD"]).trim();
    const outside = commit(commit(head), head);
    dirty(h, repo);
    await withSync("t124-parent", async (service) => {
      const { response } = await runWith(service, repo, () => {
        gitRun(h, repo, ["stash", "clear"]);
        gitRun(h, repo, ["stash", "store", "-m", "outside", outside]);
      });
      expect({ ...outcome(response), created: response.result!.created, selector: response.result!.selector }).toEqual({ state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS", created: outside, selector: null });
    });
    expect(stashOid(h, repo)).toBe(outside);
  }, TIMEOUT_MS);

  // git-for-each-ref(1) omits a broken ref with exit 0. Control mutation (an absent record means no stash) turns this case red.
  caseTest("T124", "plan.md D4: a broken refs/stash at the outcome reads gives an unknown outcome, never a result without an entry", SHELL, async () => {
    const h = hostFor("t124-broken");
    const repo = build(h, "t124-broken");
    dirty(h, repo);
    await withSync("t124-broken", async (service) => {
      const { response } = await runWith(service, repo, () => h.write(`${repo}/.git/refs/stash`, "broken\n"));
      expect({ ...outcome(response), result: response.result }).toEqual({ state: "unknown", code: "STATE_UNKNOWN", result: { action: "stash-push" } as PushRun });
    });
  }, TIMEOUT_MS);

  // git-for-each-ref(1) `%(parent)` reads the commit, so a missing object ends the read. The value then comes from `stashValue`, and the parent fault decides only at the parent check.
  caseTest("T124", "plan.md D4: a push step that exits 1 on a refs/stash value whose object is missing gives failed with created null; another writer's value whose object is missing gives an unknown outcome", SHELL, async () => {
    for (const older of [true, false]) {
      const h = hostFor(`t124-missing-${older}`);
      const repo = build(h, `t124-missing-${older}`);
      const missing = "1234567890123456789012345678901234567890";
      if (older) {
        h.write(`${repo}/c.txt`, "older\n");
        gitRun(h, repo, ["stash", "push", "--quiet"]);
      }
      const value = stashOid(h, repo);
      dirty(h, repo);
      await withSync(`t124-missing-${older}`, async (service) => {
        service.runner.inject.exit = (c) => (older && isPushStep(c) ? 1 : undefined);
        const drop = () => (older ? rmSync(native(`${repo}/.git/objects/${value.slice(0, 2)}/${value.slice(2)}`), { force: true }) : h.write(`${repo}/.git/refs/stash`, `${missing}\n`));
        const { response } = await runWith(service, repo, drop).finally(() => void (service.runner.inject.exit = undefined));
        expect({ older, ...outcome(response), created: response.result?.created }).toEqual(older ? { older, state: "failed", code: "GIT_FAILED", created: null } : { older, state: "unknown", code: "STATE_UNKNOWN", created: undefined });
      });
    }
  }, TIMEOUT_MS);

  // 7,000 parents give more than HISTORY_COMMIT_OBJECT_BYTES in the `%(parent)` field.
  caseTest("T124", "plan.md D4: with a refs/stash commit above HISTORY_COMMIT_OBJECT_BYTES, a push step that exits 1 on that value gives failed with created null; as another writer's new entry it gives an unknown outcome", SHELL, async () => {
    for (const older of [true, false]) {
      const h = hostFor(`t124-limit-${older}`);
      const repo = build(h, `t124-limit-${older}`);
      const head = gitOut(h, repo, ["rev-parse", "HEAD"]).trim();
      const tree = gitOut(h, repo, ["rev-parse", "HEAD^{tree}"]).trim();
      const raw = `tree ${tree}\n${`parent ${head}\n`.repeat(7_000)}author a <a@a> 1700000000 +0000\ncommitter a <a@a> 1700000000 +0000\n\nlarge\n`;
      const large = gitRun(h, repo, ["hash-object", "-t", "commit", "-w", "--stdin"], { input: Buffer.from(raw) }).stdout.toString("utf8").trim();
      const store = () => void gitRun(h, repo, ["update-ref", "--create-reflog", "-m", "large", "refs/stash", large]);
      if (older) store();
      dirty(h, repo);
      await withSync(`t124-limit-${older}`, async (service) => {
        service.runner.inject.exit = (c) => (isPushStep(c) ? 1 : undefined);
        const { response, after } = await runWith(service, repo, older ? () => {} : store).finally(() => void (service.runner.inject.exit = undefined));
        expect({ older, ...outcome(response), created: response.result?.created }).toEqual(older ? { older, state: "failed", code: "GIT_FAILED", created: null } : { older, state: "unknown", code: "STATE_UNKNOWN", created: undefined });
        expect(after.filter(namesStash).length).toBeGreaterThan(1);
      });
    }
  }, TIMEOUT_MS);

  // gitrevisions(7): an absent `refs/stash` also resolves to `refs/tags/refs/stash` and `refs/heads/refs/stash`. Control mutation (`cat-file --batch-command` as the value read) turns this case red.
  caseTest("T124", "plan.md D4: with no refs/stash and a branch refs/heads/refs/stash whose commit has HEAD as parent 1, a push step that exits 1 gives failed with created null, not that commit", SHELL, async () => {
    const h = hostFor("t124-exact");
    const repo = build(h, "t124-exact");
    gitRun(h, repo, ["branch", "refs/stash", gitOut(h, repo, ["commit-tree", "-p", "HEAD", "-m", "branch", "HEAD^{tree}"]).trim()]);
    dirty(h, repo);
    await withSync("t124-exact", async (service) => {
      service.runner.inject.exit = (c) => (isPushStep(c) ? 1 : undefined);
      const { response } = await runWith(service, repo, () => {}).finally(() => void (service.runner.inject.exit = undefined));
      expect({ ...outcome(response), created: response.result!.created, workingUnchanged: response.result!.workingUnchanged }).toEqual({ state: "failed", code: "GIT_FAILED", created: null, workingUnchanged: true });
    });
  }, TIMEOUT_MS);
});

// Plan.md D4 wave reads: the step 2 status read, the step 6 listing (`resetCandidatesArgs`), and the step 7 value read (`show-ref --exists refs/stash` first).
const WAVE = {
  status: (args: string) => args.includes("status\0--porcelain=v2"),
  listing: (args: string) => args.includes("diff-index\0-R\0-z"),
  value: (args: string) => args.endsWith("show-ref\0--exists\0refs/stash"),
};

describeGit("stash push read wave (T102)", () => {
  caseTest("T102", "plan.md D4: the status read, the step 6 listing, and the step 7 value read exist at the exit of the refs/stash.lock read; the plan equals today's plan", SHELL, async () => {
    const h = hostFor("t102-wave");
    const repo = build(h, "t102-wave");
    dirty(h, repo);
    await withSync("t102-wave", async (service) => {
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      // This exit barrier holds no call. At the lock read exit, it records which wave reads the review requested.
      const atExit: Record<keyof typeof WAVE, boolean>[] = [];
      const release = service.runner.holdExit((call) => {
        if (call.arguments.at(-1) === "refs/stash.lock" && call.arguments.includes("--git-path")) {
          const requested = service.runner.calls.slice(from).filter((c) => c.operationId === call.operationId).map((c) => c.arguments.join("\0"));
          atExit.push({ status: requested.some(WAVE.status), listing: requested.some(WAVE.listing), value: requested.some(WAVE.value) });
        }
        return false;
      });
      const rv = await reviewed(service, r, PUSH()).finally(release);
      expect({ atExit, plan: rv.plan }).toEqual({ atExit: [{ status: true, listing: true, value: true }], plan: { submodules: false, ignoredReplaced: 0 } });
    });
  }, TIMEOUT_MS);
});

// T107: the trust listings (`config list --show-scope`) and the reads of each `--git-path` name of one observation.
function factsOf(calls: readonly RecordedCall[]): { listings: number; gitPaths: Record<string, number> } {
  const gitPaths: Record<string, number> = {};
  for (const c of calls) for (const [k, a] of c.arguments.entries()) if (a === "--git-path") gitPaths[c.arguments[k + 1]!] = (gitPaths[c.arguments[k + 1]!] ?? 0) + 1;
  return { listings: calls.filter((c) => c.arguments.join("\0").includes("config\0list\0--show-scope")).length, gitPaths };
}

describeGit("stash push trust and --git-path reads per observation (T107)", () => {
  caseTest("T107", "SC-009b and SC-009c: one stash-push review and one run, grouped by operation ID; the review, the run observation, and the outcome reads each run at most one trust listing and read each --git-path name once", SHELL, async () => {
    const h = hostFor("t107-push");
    const repo = build(h, "t107-push");
    dirty(h, repo);
    await withSync("t107-push", async (service) => {
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      const rv = await reviewed(service, r, PUSH());
      const response = await runToken(service, r, rv.workbenchToken);
      expect(outcome(response)).toEqual(SUCCEEDED);
      const groups = new Map<string, RecordedCall[]>();
      for (const c of service.runner.calls.slice(from)) groups.set(c.operationId, [...(groups.get(c.operationId) ?? []), c]);
      // The run operation holds the step. Its calls before the step are the run observation, and the calls after it are the outcome reads.
      const observations: Record<string, ReturnType<typeof factsOf>> = {};
      for (const [operationId, calls] of groups) {
        const at = calls.findIndex((c) => c.environmentPolicy === "integrate");
        if (at === -1) observations[`review ${operationId}`] = factsOf(calls);
        else Object.assign(observations, { [`run ${operationId}`]: factsOf(calls.slice(0, at)), [`outcome ${operationId}`]: factsOf(calls.slice(at + 1)) });
      }
      for (const [name, o] of Object.entries(observations)) console.log(`OBSERVATION T107: ${name.split(" ")[0]} listings=${o.listings} gitPaths=${JSON.stringify(o.gitPaths)}`);
      expect(Object.keys(observations).map((k) => k.split(" ")[0]).toSorted()).toEqual(["outcome", "review", "run"]);
      for (const [name, o] of Object.entries(observations)) expect({ name, listings: o.listings <= 1, repeats: Object.entries(o.gitPaths).filter(([, n]) => n > 1) }).toEqual({ name, listings: true, repeats: [] });
    });
  }, TIMEOUT_MS);
});

// Research.md R4e QD: the submodule at its recorded commit with a modified tracked file, plus one staged file change.
async function qdPush(h: GitHost, label: string, name: string, o: Options, showStash = false): Promise<void> {
  const f = buildSuper(h, `qd-${name}`);
  gitRun(h, `${f.repo}/sub`, ["checkout", "-q", "--detach", f.s1]);
  h.write(`${f.repo}/sub/s.txt`, "local\n");
  h.write(`${f.repo}/f.txt`, "f local\n");
  gitRun(h, f.repo, ["add", "--", "f.txt"]);
  if (showStash) gitRun(h, f.repo, ["config", "status.showStash", "true"]);
  const c = copyOf(h, f.repo);
  expect({ name, exit: oraclePush(h, c, o, ANY_EXIT).exitCode, entry: stashOid(h, c) !== "" }).toEqual({ name, exit: 0, entry: true });
  await withSync(label, async (service) => {
    const r = await approved(service, f.repo);
    const rv = await reviewed(service, r, PUSH(o));
    expect({ name, plan: rv.plan }).toEqual({ name, plan: { submodules: false, ignoredReplaced: 0 } });
    const from = service.runner.calls.length;
    const response = await runToken(service, r, rv.workbenchToken);
    // Keep staged changes leaves the staged change in the index and the file, so the status bytes stay.
    expect({ name, ...outcome(response), result: response.result }).toEqual({ name, ...SUCCEEDED, result: { action: "stash-push", created: stashOid(h, c), selector: "stash@{0}", workingUnchanged: name === "keep", remaining: { submodules: 0 } } });
    expect({ name, steps: steps(service, from) }).toEqual({ name, steps: [stepArgs(o)] });
  });
  expect({ name, state: stateOf(h, f.repo, false) }).toEqual({ name, state: stateOf(h, c, false) });
  expect({ name, sub: subHead(h, f.repo), file: h.read(`${f.repo}/sub/s.txt`)?.toString() }).toEqual({ name, sub: f.s1, file: "local\n" });
}

// ---- 0.1.8 run input (T115, contract Δ3 `runWorkbench` "Run input", user decision 2026-12-11, option A) ----

// The phases of the progress events of one request, in order.
const phasesOf = (service: Service, requestId: string) => (service.progress as { requestId?: string; phase?: string }[]).filter((p) => p.requestId === requestId).map((p) => p.phase);

describeGit("stash push run input (T115)", () => {
  caseTest("T115", "contract Δ3 Run input rules 1 and 3: an open review with message null, then a run that carries a message, stores the entry with that message, as Git's own stash push --message on a copy; only the run operation starts Git processes after the review", SHELL, async () => {
    const h = hostFor("t115-message");
    const repo = build(h, "t115-message");
    dirty(h, repo);
    const o = { ...DEFAULT, message: "carried text" };
    const c = copyOf(h, repo);
    oraclePush(h, c, o);
    await withSync("t115-message", async (service) => {
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, PUSH());
      const from = service.runner.calls.length;
      const response = await runToken(service, r, rv.workbenchToken, { message: "carried text" });
      expect({ ...outcome(response), result: response.result }).toEqual({ ...SUCCEEDED, result: { action: "stash-push", created: stashOid(h, c), selector: "stash@{0}", workingUnchanged: false, remaining: { submodules: 0 } } });
      expect(steps(service, from)).toEqual([stepArgs(o)]);
      expect([...new Set(service.runner.calls.slice(from).map((call) => call.operationId))]).toEqual([response.operationId!]);
    });
    expect(gitOut(h, repo, ["log", "-g", "-1", "--format=%gs", "refs/stash", "--"])).toBe("On main: carried text\n");
    expect(stateOf(h, repo)).toEqual(stateOf(h, c));
  }, TIMEOUT_MS);

  // Plan.md D15 control mutations 69 and 82 turn this case red.
  caseTest("T115", "contract Δ3 Run input rules 3 and 7: a reviewed message and a run that carries message null store Git's default subject; on one token, a LOCKED run that carries a message starts no step and leaves the token unused, and a later run without a field stores the reviewed message", SHELL, async () => {
    const h = hostFor("t115-cleared");
    const cleared = build(h, "t115-cleared");
    dirty(h, cleared);
    const c = copyOf(h, cleared);
    oraclePush(h, c, DEFAULT);
    const reviewedText = { ...DEFAULT, message: "reviewed" };
    const locked = build(h, "t115-locked");
    dirty(h, locked);
    const l = copyOf(h, locked);
    oraclePush(h, l, reviewedText);
    await withSync("t115-cleared", async (service) => {
      const r = await approved(service, cleared);
      const rv = await reviewed(service, r, PUSH(reviewedText));
      const from = service.runner.calls.length;
      expect(outcome(await runToken(service, r, rv.workbenchToken, { message: null }))).toEqual(SUCCEEDED);
      expect(steps(service, from)).toEqual([stepArgs(DEFAULT)]);
    });
    expect(stateOf(h, cleared)).toEqual(stateOf(h, c));
    await withSync("t115-locked", async (service) => {
      const r = await approved(service, locked);
      const rv = await reviewed(service, r, PUSH(reviewedText));
      const lock = `${locked}/.git/refs/stash.lock`;
      h.write(lock, "");
      const before = stateOf(h, locked);
      const from = service.runner.calls.length;
      const refused = await runToken(service, r, rv.workbenchToken, { message: "other" });
      expect({ ...outcome(refused), keys: Object.keys(refused.result ?? {}).toSorted() }).toEqual({ state: "failed", code: "LOCKED", keys: ["path", "remedy"] });
      expect(steps(service, from)).toEqual([]);
      expect(stateOf(h, locked)).toEqual(before);
      rmSync(native(lock));
      const response = await runToken(service, r, rv.workbenchToken);
      expect({ ...outcome(response), created: response.result?.created }).toEqual({ ...SUCCEEDED, created: stashOid(h, l) });
    });
    expect(gitOut(h, locked, ["log", "-g", "-1", "--format=%gs", "refs/stash", "--"])).toBe("On main: reviewed\n");
    expect(stateOf(h, locked)).toEqual(stateOf(h, l));
  }, TIMEOUT_MS);

  // Plan.md D15 control mutation 70 turns this case red.
  caseTest("T115", "contract Δ3 Run input rule 7: nothing-to-stash at the run with a carried message gives STALE_REVIEW stash-changed, not the typed reason; no step starts and every byte stays", SHELL, async () => {
    const h = hostFor("t115-nothing");
    const repo = build(h, "t115-nothing");
    h.write(`${repo}/b.txt`, "b local\n");
    await withSync("t115-nothing", async (service) => {
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, PUSH());
      gitRun(h, repo, ["checkout", "--", "b.txt"]);
      const before = stateOf(h, repo);
      const from = service.runner.calls.length;
      expect(refusal(await runToken(service, r, rv.workbenchToken, { message: "carried" }))).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "stash-push", reason: "stash-changed" } });
      expect(steps(service, from)).toEqual([]);
      expect(stateOf(h, repo)).toEqual(before);
    });
  }, TIMEOUT_MS);

  // Plan.md D15 control mutation 79 (consume the token after `handler.run`) turns this case red: the refresh read then ends the token, and the repeat gets UNKNOWN_TARGET.
  caseTest("T115", "contract Δ3 Run input rule 8: a stale run with a carried message sends no stash-push phase; at the held push step a second run gets the repeat answer, and a refresh read at the push step ends no consumed token, so a later repeat also gets the repeat answer", SHELL, async () => {
    const h = hostFor("t115-progress");
    const repo = build(h, "t115-progress");
    dirty(h, repo);
    await withSync("t115-progress", async (service) => {
      const r = await approved(service, repo);
      const stale = await reviewed(service, r, PUSH());
      h.write(`${repo}/other.log`, "changed\n");
      const staleId = sendRun(service, r, stale.workbenchToken, { message: "carried" });
      expect(refusal(await service.response<PushRun>(staleId))).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "stash-push", reason: "stash-changed" } });
      expect(phasesOf(service, staleId)).not.toContain("stash-push");
      const rv = await reviewed(service, r, PUSH());
      const release = service.runner.holdStart(once(isPushStep));
      const first = sendRun(service, r, rv.workbenchToken, { message: "carried" });
      let second = "";
      let read = "";
      try {
        await until(() => service.runner.calls.some(isPushStep), "held push step");
        second = sendRun(service, r, rv.workbenchToken, { message: "ignored" });
        // Contract §8 "Token invalidation": the refresh ends every unused token at its receipt.
        read = service.send("readWorkspace", { refresh: true, check: "full" }, { repositoryId: r.repositoryId });
      } finally {
        release();
      }
      const response = await service.response<PushRun>(first);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(phasesOf(service, first)).toContain("stash-push");
      expect((await service.response(second)).operationId).toBe(response.operationId);
      await service.response(read);
      const calls = service.runner.calls.length;
      const repeat = await service.response<{ state: string }>(sendRun(service, r, rv.workbenchToken, { message: "ignored" }));
      expect({ ...outcome(repeat), operationId: repeat.operationId, view: repeat.result?.state, calls: service.runner.calls.length - calls }).toEqual({ ...SUCCEEDED, operationId: response.operationId, view: "succeeded", calls: 0 });
    });
    expect(gitOut(h, repo, ["log", "-g", "-1", "--format=%gs", "refs/stash", "--"])).toBe("On main: carried\n");
  }, TIMEOUT_MS);
});
