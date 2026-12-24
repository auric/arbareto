// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T021: `reviewWorkbench` and `runWorkbench` with action `switch` (contract Δ3, data-model §2 and §3, plan.md D3, quickstart Q5 to Q8).
// The oracle is a second build of the same fixture with Git's own commands. Fresh Git reads decide every expectation, never message text.

import { expect, spyOn } from "bun:test";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { STATUS_LISTING_BYTES, WINDOWS_COMMAND_LINE_UNITS } from "../../src/contracts/limits";
import { syncRefsArgs } from "../../src/git-service/sync-commands";
import { trackedStatusArgs } from "../../src/git-service/workbench-commands";
import { localNameOf } from "../../src/git-service/workbench-parsers";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { dstMode, sha256, workingFileDigests } from "./git-oracle";
import { caseTest, deadlineAfterExit, endOf, siblingDeadline, type RegistrationResult, type Service, type ServiceResponse } from "./service-harness";
import { gitExe, native, TIMEOUT_MS, until, withSync } from "./sync-harness";
import { buildWorkbench, hookEvents, logHooks, repoOf, wb, type WbFixture, type WbFixtureName } from "./workbench-fixtures";

for (const module of ["switch", "workbench-review", "session"]) {
  printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
}
useFixtureRoot();

const TASK = "T021";
const SHELL = ["shell-double"] as const;
const TARGET = "refs/heads/target";
const MESSAGE = "Arbareto: switch to target";
const SUCCEEDED = { state: "succeeded", code: undefined };
const WITH_EFFECTS = { state: "failed-with-effects", code: "FAILED_WITH_EFFECTS" };
const outcome = (r: { state: string; code?: string }) => ({ state: r.state, code: r.code });
const unavailable = (reason: string, extra: object = {}) => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason, ...extra } });
const refusalOf = (r: ServiceResponse<unknown>) => ({ ...outcome(r), result: r.result });

interface Reviewed {
  action: string;
  plan: Record<string, unknown>;
  workbenchToken: string;
}

interface SwitchResult {
  action: string;
  head: { state: string; target?: string; oid?: string };
  stash: { oid: string | null; state: string } | null;
  conflicted: number;
  remedy?: { text: string; command: string | null };
  outputTail?: string;
}

let builds = 0;
// A byte copy of one template build per fixture. Two builds of a fixture are equal (T001).
// A template with a fixture env, an extra config file, or its own path in a file outside `.git/objects` gets a new build per call.
const templates = new Map<WbFixtureName, WbFixture | null>();
function holdsRoot(root: string): boolean {
  const forms = [root, root.replaceAll("\\", "/")].map((p) => Buffer.from(p).toString("latin1").toLowerCase());
  return readdirSync(root, { recursive: true, withFileTypes: true }).some((e) => {
    const path = join(e.parentPath, e.name);
    if (!e.isFile() || relative(root, path).replaceAll("\\", "/").includes(".git/objects/")) return false;
    const text = readFileSync(path, "latin1").toLowerCase();
    return forms.some((form) => text.includes(form));
  });
}
function build(fixture: WbFixtureName): WbFixture {
  if (!templates.has(fixture)) {
    const t = buildWorkbench(gitExe(), fixture, `t021-${fixture}-template`);
    const plain = Object.keys(t.env).length === 0 && Object.keys(t.configs).every((label) => label === "local" || label === "global") && !holdsRoot(t.root);
    templates.set(fixture, plain ? t : null);
  }
  const t = templates.get(fixture);
  const folder = `t021-${fixture}-${++builds}`;
  if (!t) return buildWorkbench(gitExe(), fixture, folder);
  const root = fixtureDir(folder);
  cpSync(t.root, root, { recursive: true });
  const repo = join(root, relative(t.root, t.repo));
  const f: WbFixture = { ...t, root, repo, configs: { ...t.configs, local: join(repo, ".git", "config") } };
  // A copy gets new file times. The refresh restores the index stat cache, as `tests/git/stash-apply.test.ts` `copy` does.
  wb(repoOf(f), ["update-index", "-q", "--refresh"], { allowExit: [0, 1] });
  return f;
}
const git = (f: WbFixture, args: string[], allowExit: number[] = [0], dir = f.repo) => wb(repoOf(f, dir), args, { allowExit }).stdout.toString("utf8");
const oid = (f: WbFixture, rev: string, dir = f.repo) => git(f, ["rev-parse", "--verify", "-q", rev], [0], dir).trim();

// SC-001: HEAD, the index, every working byte, the stash list, every ref, and the local configuration bytes.
function stateOf(f: WbFixture, dir = f.repo) {
  return {
    head: git(f, ["symbolic-ref", "-q", "HEAD"], [0, 1], dir).trim(),
    oid: git(f, ["rev-parse", "--verify", "-q", "HEAD"], [0, 1], dir).trim(),
    index: git(f, ["ls-files", "-s", "-z"], [0], dir),
    files: workingFileDigests(dir),
    stash: git(f, ["stash", "list", "--format=%H"], [0], dir),
    refs: git(f, ["for-each-ref", "--format=%(refname) %(objectname)"], [0], dir),
    config: sha256(readFileSync(f.configs.local!)),
  };
}

const put = (f: WbFixture, path: string, content: string) => writeFileSync(join(f.repo, path), content);

// The fixtures run no repository program, so approval is needed only if the trust listing says so.
async function open(service: Service, dir: string): Promise<RegistrationResult> {
  const r = await service.register(native(dir));
  const trust = await service.readTrust(r.repositoryId);
  if (trust.result!.approvalRequired.sync) expect((await service.approveTrust(r.repositoryId)).state).toBe("succeeded");
  return r;
}

const review = (service: Service, r: RegistrationResult, payload: object): Promise<ServiceResponse<unknown>> => service.request("reviewWorkbench", payload, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
const sendRun = (service: Service, r: RegistrationResult, token: string) => service.send("runWorkbench", { workbenchToken: token, start: true }, { repositoryId: r.repositoryId });

async function reviewed(service: Service, r: RegistrationResult, payload: object): Promise<Reviewed> {
  const response = await review(service, r, payload);
  expect({ ...outcome(response), result: response.state === "succeeded" ? "result" : response.result }).toEqual({ ...SUCCEEDED, result: "result" });
  const result = response.result as Reviewed;
  expect(typeof result.workbenchToken).toBe("string");
  return result;
}

async function run(service: Service, r: RegistrationResult, payload: object): Promise<ServiceResponse<SwitchResult>> {
  return service.response<SwitchResult>(sendRun(service, r, (await reviewed(service, r, payload)).workbenchToken));
}

const switchTo = (choice: string, target: object = { ref: TARGET }) => ({ action: "switch", target, choice });
// The step arguments of the `integrate` policy (plan.md D2), in call order.
const steps = (service: Service, from = 0) => service.runner.calls.slice(from).filter((c) => c.environmentPolicy === "integrate").map((c) => [...c.arguments]);
// The step words after the global options. Feature 015 plan.md D3: the drop step has `--no-replace-objects`.
const commandOf = (a: readonly string[]) => a.slice(a[1] === "--no-replace-objects" ? 2 : 1);
const subcommands = (service: Service, from = 0) => steps(service, from).map((a) => commandOf(a).slice(0, commandOf(a)[0] === "stash" ? 2 : 1).join(" "));
const isStep = (call: { arguments: readonly string[] }, ...words: string[]) => words.every((w, i) => commandOf(call.arguments)[i] === w);

caseTest(TASK, "FR-009, FR-010, and SC-001: a clean review has no default choice and gives a token that runWorkbench uses at once; the result equals Git's own checkout on a copy", SHELL, async () => {
  const f = build("switch-clean");
  const o = build("switch-clean");
  await withSync("t021-clean", async (service) => {
    const r = await open(service, f.repo);
    // FR-010: the payload names the choice. A review without it is refused, so no choice is a default.
    expect(outcome(await review(service, r, { action: "switch", target: { ref: TARGET } }))).toEqual({ state: "rejected", code: "INVALID_REQUEST" });
    const rv = await reviewed(service, r, switchTo("keep"));
    expect(rv).toEqual({ action: "switch", plan: { target: { local: TARGET }, trackedChanges: 0, trackedDigest: expect.any(String), unreachable: null, heldBy: null, choice: "keep", inTheWay: null }, workbenchToken: rv.workbenchToken });
    const from = service.runner.calls.length;
    const response = await service.response<SwitchResult>(sendRun(service, r, rv.workbenchToken));
    expect(outcome(response)).toEqual(SUCCEEDED);
    expect(response.result).toMatchObject({ action: "switch", head: { state: "branch", target: TARGET, oid: f.oids.target }, stash: null, conflicted: 0 });
    expect(steps(service, from)).toEqual([["--no-lazy-fetch", "checkout", "--no-guess", "--no-recurse-submodules", "--no-overwrite-ignore", "target", "--"]]);
    // Contract §2: a consumed token answers a repeat with its operation, and no process starts.
    const calls = service.runner.calls.length;
    const repeat = await service.response<{ operationId: string; state: string }>(sendRun(service, r, rv.workbenchToken));
    expect({ ...outcome(repeat), operationId: repeat.operationId, view: repeat.result?.state }).toEqual({ ...SUCCEEDED, operationId: response.operationId, view: "succeeded" });
    expect(service.runner.calls.length).toBe(calls);
    // Plan.md D3: a switch to the current branch has no effect but the choice, so it refuses.
    expect(refusalOf(await review(service, r, switchTo("discard")))).toEqual(unavailable("same-branch"));
  });
  git(o, ["checkout", "-q", "--no-guess", "target", "--"]);
  expect(stateOf(f)).toEqual(stateOf(o));
  expect(stateOf(f).config).toBe(f.digests.local!);
}, TIMEOUT_MS);

// T386: contract §6 "Registration reuse and release". The released `repositoryId` gets UNKNOWN_TARGET before any token check, so the release frees the consumed token.
caseTest("T386", "T386: a release frees the consumed workbench token, and a runWorkbench with that token then gets UNKNOWN_TARGET and starts no process", SHELL, async () => {
  const f = build("switch-clean");
  const o = build("switch-clean");
  await withSync("t386-release", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, switchTo("keep"));
    expect(outcome(await service.response<SwitchResult>(sendRun(service, r, rv.workbenchToken)))).toEqual(SUCCEEDED);
    const spy = spyOn(Map.prototype, "delete");
    let deleted: unknown[] = [];
    try {
      // Another common directory releases the first workspace.
      await open(service, o.repo);
    } finally {
      // `mockRestore` clears the recorded calls.
      deleted = spy.mock.calls.map((c) => c[0]);
      spy.mockRestore();
    }
    expect(deleted.includes(rv.workbenchToken)).toBe(true);
    const calls = service.runner.calls.length;
    expect(outcome(await service.response(sendRun(service, r, rv.workbenchToken)))).toEqual({ state: "rejected", code: "UNKNOWN_TARGET" });
    expect(service.runner.calls.length).toBe(calls);
  });
}, TIMEOUT_MS);

// Feature 015 T115 (0.1.8): plan.md D15 control mutation 67 (drop the action check of the carried field) turns this case red.
caseTest("T115", "015 contract Δ3 Run input rules 2 and 9: a switch token with a carried field (a message or a name) gives INVALID_REQUEST with no operation and no Git process; the same token then runs as Git's own checkout", SHELL, async () => {
  const f = build("switch-clean");
  const o = build("switch-clean");
  await withSync("t115-switch-field", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, switchTo("keep"));
    for (const carried of [{ message: "m" }, { message: null }, { name: "nb" }]) {
      const calls = service.runner.calls.length;
      const refused = await service.response(service.send("runWorkbench", { workbenchToken: rv.workbenchToken, start: true, ...carried }, { repositoryId: r.repositoryId }));
      expect({ carried, ...outcome(refused), operationId: refused.operationId, calls: service.runner.calls.length - calls }).toEqual({ carried, state: "rejected", code: "INVALID_REQUEST", operationId: undefined, calls: 0 });
    }
    const response = await service.response<SwitchResult>(sendRun(service, r, rv.workbenchToken));
    expect(outcome(response)).toEqual(SUCCEEDED);
    expect(response.result).toMatchObject({ action: "switch", head: { state: "branch", target: TARGET, oid: f.oids.target }, stash: null, conflicted: 0 });
  });
  git(o, ["checkout", "-q", "--no-guess", "target", "--"]);
  expect(stateOf(f)).toEqual(stateOf(o));
}, TIMEOUT_MS);

caseTest(TASK, "SC-001 and SC-002: a dirty tree with Keep changes, Stash and reapply, and Discard changes equals Git's own commands on a copy, and untracked files stay", SHELL, async () => {
  const oracle: Record<string, string[][]> = {
    keep: [["checkout", "-q", "--no-guess", "target", "--"]],
    stash: [["stash", "push", "--quiet", "-m", MESSAGE], ["checkout", "-q", "--no-guess", "target", "--"], ["stash", "apply", "--index"], ["stash", "drop", "--quiet"]],
    discard: [["stash", "push", "--quiet", "-m", MESSAGE], ["checkout", "-q", "--no-guess", "target", "--"], ["stash", "drop", "--quiet"]],
  };
  const expectedSteps: Record<string, string[]> = { keep: ["checkout"], stash: ["stash push", "checkout", "stash apply", "stash drop"], discard: ["stash push", "checkout", "stash drop"] };
  for (const choice of ["keep", "stash", "discard"]) {
    const f = build("switch-dirty");
    const o = build("switch-dirty");
    const notes = readFileSync(join(f.repo, "notes.txt"));
    const seen = { stash: null as string | null };
    await withSync(`t021-dirty-${choice}`, async (service) => {
      const r = await open(service, f.repo);
      const rv = await reviewed(service, r, switchTo(choice));
      expect(rv.plan).toEqual({ target: { local: TARGET }, trackedChanges: 4, trackedDigest: expect.any(String), unreachable: null, heldBy: null, choice, inTheWay: null });
      const from = service.runner.calls.length;
      const response = await service.response<SwitchResult>(sendRun(service, r, rv.workbenchToken));
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(subcommands(service, from)).toEqual(expectedSteps[choice]!);
      expect(response.result!.head).toEqual({ state: "branch", target: TARGET, oid: f.oids.target });
      const stashed = response.result!.stash?.oid ?? null;
      seen.stash = stashed;
      expect(response.result!.stash?.state ?? null).toBe(choice === "keep" ? null : "dropped");
      // FR-012: the reapply names S by its object ID, and the drop removes the entry at its reflog position.
      if (choice === "stash") expect(steps(service, from)[2]).toEqual(["--no-lazy-fetch", "stash", "apply", "--index", stashed!]);
      if (choice !== "keep") expect(steps(service, from).at(-1)).toEqual(["--no-lazy-fetch", "--no-replace-objects", "stash", "drop", "--quiet", "refs/stash@{0}"]);
    });
    for (const args of oracle[choice]!) {
      git(o, args);
      if (args[1] === "push") expect(seen.stash).toBe(oid(o, "refs/stash"));
    }
    expect(stateOf(f)).toEqual(stateOf(o));
    expect(readFileSync(join(f.repo, "notes.txt"))).toEqual(notes);
  }
}, TIMEOUT_MS);

caseTest(TASK, "FR-011: other changed files with the same count give another trackedDigest, and the Discard review of the first files does not run", SHELL, async () => {
  const f = build("switch-clean");
  const [first, second] = git(f, ["ls-files"]).trim().split("\n") as [string, string];
  const kept = readFileSync(join(f.repo, first));
  await withSync("t021-same-count", async (service) => {
    const r = await open(service, f.repo);
    writeFileSync(join(f.repo, first), "first\n");
    const shown = await reviewed(service, r, switchTo("discard"));
    const again = await reviewed(service, r, switchTo("discard"));
    writeFileSync(join(f.repo, first), kept);
    writeFileSync(join(f.repo, second), "second\n");
    const later = await reviewed(service, r, switchTo("discard"));
    expect([shown, again, later].map((rv) => rv.plan.trackedChanges)).toEqual([1, 1, 1]);
    expect(again.plan.trackedDigest).toBe(shown.plan.trackedDigest);
    expect(later.plan.trackedDigest).not.toBe(shown.plan.trackedDigest);
    expect(outcome(await service.response(sendRun(service, r, again.workbenchToken)))).toEqual({ state: "failed", code: "STALE_REVIEW" });
    expect(readFileSync(join(f.repo, second), "utf8")).toBe("second\n");
  });
}, TIMEOUT_MS);

caseTest(TASK, "research.md R21 F3: Keep changes with a conflicting change fails as Git refuses, and HEAD, the index, and every working byte stay unchanged", SHELL, async () => {
  const f = build("switch-conflict");
  const before = stateOf(f);
  await withSync("t021-keep-conflict", async (service) => {
    const r = await open(service, f.repo);
    const response = await run(service, r, switchTo("keep"));
    expect(outcome(response)).toEqual({ state: "failed", code: "GIT_FAILED" });
    expect(response.result).toMatchObject({ action: "switch", head: { state: "branch", target: "refs/heads/main", oid: f.oids.base }, stash: null, conflicted: 0 });
    expect(typeof response.result!.outputTail).toBe("string");
  });
  expect(stateOf(f)).toEqual(before);
}, TIMEOUT_MS);

caseTest(TASK, "FR-012: Stash and reapply with a reapply conflict keeps the stash, names its commit ID, shows the unmerged entry, and equals Git's own commands on a copy", SHELL, async () => {
  const f = build("switch-conflict");
  const o = build("switch-conflict");
  let result: SwitchResult | undefined;
  await withSync("t021-reapply-conflict", async (service) => {
    const r = await open(service, f.repo);
    const from = service.runner.calls.length;
    const response = await run(service, r, switchTo("stash"));
    expect(outcome(response)).toEqual(WITH_EFFECTS);
    result = response.result!;
    expect(subcommands(service, from)).toEqual(["stash push", "checkout", "stash apply"]);
  });
  git(o, ["stash", "push", "--quiet", "-m", MESSAGE]);
  git(o, ["checkout", "-q", "--no-guess", "target", "--"]);
  git(o, ["stash", "apply", "--index", oid(o, "refs/stash")], [1]);
  expect(result).toMatchObject({ head: { state: "branch", target: TARGET, oid: f.oids.target }, stash: { oid: oid(o, "refs/stash"), state: "kept-conflicts" }, conflicted: 1 });
  expect(result!.remedy).toBeUndefined();
  expect(oid(f, "refs/stash")).toBe(result!.stash!.oid!);
  expect(git(f, ["ls-files", "-z", "--unmerged"]).split("\0").filter((l) => l !== "").map((l) => l.split("\t")[1])).toEqual(["a.txt", "a.txt", "a.txt"]);
  expect(stateOf(f)).toEqual(stateOf(o));
}, TIMEOUT_MS);

// The Stash review refuses an untracked file in the way, so the file appears while the checkout step waits. Git's checkout then refuses it.
caseTest(TASK, "FR-012: a failed checkout after the stash reapplies nothing; the stash stays with its commit ID and Git's own command to apply it", SHELL, async () => {
  const f = build("switch-clean");
  const o = build("switch-clean");
  for (const x of [f, o]) put(x, "b.txt", "b changed\n");
  let result: SwitchResult | undefined;
  let root = "";
  await withSync("t021-checkout-fails", async (service) => {
    const r = await open(service, f.repo);
    root = r.worktreeRoot;
    const rv = await reviewed(service, r, switchTo("stash"));
    const from = service.runner.calls.length;
    const release = service.runner.holdStart((call) => isStep(call, "checkout"));
    const requestId = sendRun(service, r, rv.workbenchToken);
    try {
      await until(() => service.runner.calls.some((c) => isStep(c, "checkout")), "held checkout");
      put(f, "new.txt", "new local\n");
    } finally {
      release();
    }
    const response = await service.response<SwitchResult>(requestId);
    expect(outcome(response)).toEqual(WITH_EFFECTS);
    result = response.result!;
    expect(subcommands(service, from)).toEqual(["stash push", "checkout"]);
  });
  git(o, ["stash", "push", "--quiet", "-m", MESSAGE]);
  put(o, "new.txt", "new local\n");
  git(o, ["checkout", "-q", "--no-guess", "target", "--"], [1]);
  const stash = oid(o, "refs/stash");
  expect(result).toMatchObject({ head: { state: "branch", target: "refs/heads/main", oid: f.oids.base }, stash: { oid: stash, state: "kept-failed-checkout" }, conflicted: 0 });
  expect(result!.remedy!.command).toBe(`& '${gitExe()}' --no-lazy-fetch -C '${root.replace(/[\\/]+$/, "")}' stash apply '${stash}'`);
  expect(readFileSync(join(f.repo, "new.txt"), "utf8")).toBe("new local\n");
  expect(stateOf(f)).toEqual(stateOf(o));
}, TIMEOUT_MS);

caseTest(TASK, "FR-011 and SC-002: Discard with an untracked file or folder in the way refuses with UNTRACKED_IN_WAY before any Git step, and every untracked byte stays; an ignored file in the way is replaceable", SHELL, async () => {
  for (const [fixture, paths] of [["switch-untracked", ["new.txt"]], ["switch-folder", ["dirfile"]]] as const) {
    const f = build(fixture);
    put(f, "b.txt", "b changed\n");
    const before = stateOf(f);
    await withSync(`t021-in-the-way-${fixture}`, async (service) => {
      const r = await open(service, f.repo);
      const from = service.runner.calls.length;
      const response = await review(service, r, switchTo("discard"));
      expect({ ...outcome(response), result: response.result }).toEqual({ state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths, more: 0 } });
      expect(steps(service, from)).toEqual([]);
    });
    expect(stateOf(f)).toEqual(before);
  }
  const f = build("switch-ignored");
  const o = build("switch-ignored");
  for (const x of [f, o]) put(x, "b.txt", "b changed\n");
  await withSync("t021-in-the-way-ignored", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, switchTo("discard"));
    expect(rv.plan.inTheWay).toBeNull();
    expect(outcome(await service.response(sendRun(service, r, rv.workbenchToken)))).toEqual(SUCCEEDED);
  });
  for (const args of [["stash", "push", "--quiet", "-m", MESSAGE], ["checkout", "-q", "--no-guess", "target", "--"], ["stash", "drop", "--quiet"]]) git(o, args);
  expect(stateOf(f)).toEqual(stateOf(o));
}, TIMEOUT_MS);

// Shares `path` between `main` (HEAD) and the target: each gets a commit that adds the same blob. Then `reset --hard` writes it to the working tree.
function shared(f: WbFixture, path: string): void {
  const r = repoOf(f);
  const blob = wb(r, ["hash-object", "-w", "--stdin"], { input: "shared\n" }).stdout.toString("utf8").trim();
  const env = { GIT_INDEX_FILE: join(f.root, "shared-index") };
  for (const ref of ["refs/heads/main", TARGET]) {
    wb(r, ["read-tree", ref], { env });
    wb(r, ["update-index", "--add", "--cacheinfo", `100644,${blob},${path}`], { env });
    const tree = wb(r, ["write-tree"], { env }).stdout.toString("utf8").trim();
    wb(r, ["update-ref", ref, wb(r, ["commit-tree", "-p", ref, "-m", "shared", tree]).stdout.toString("utf8").trim()]);
  }
  wb(r, ["reset", "-q", "--hard"]);
}

// 010 research.md R2 P17: `stash push` rolls the working tree back to HEAD (git-stash(1)) and stashes no untracked file.
caseTest(TASK, "FR-011 and SC-002: Stash and Discard with an untracked folder in place of a tracked file or an untracked file in place of a tracked folder, at a path that HEAD and the target share, refuse with UNTRACKED_IN_WAY; Git's own stash push on a copy loses those bytes; every byte stays", SHELL, async () => {
  const cases: [string, (f: WbFixture) => void, string[], (copy: WbFixture) => boolean][] = [
    [
      "folder in place of a file",
      (f) => {
        rmSync(join(f.repo, "c.txt"));
        mkdirSync(join(f.repo, "c.txt"));
        put(f, "c.txt/keep.txt", "keep\n");
      },
      ["c.txt"],
      (o) => !existsSync(join(o.repo, "c.txt", "keep.txt")),
    ],
    [
      "file in place of a folder",
      (f) => {
        shared(f, "k/k.txt");
        rmSync(join(f.repo, "k"), { recursive: true });
        put(f, "k", "k local\n");
      },
      ["k"],
      (o) => lstatSync(join(o.repo, "k")).isDirectory(),
    ],
  ];
  for (const [name, prepare, paths, lost] of cases) {
    const o = build("switch-clean");
    prepare(o);
    put(o, "b.txt", "b changed\n");
    git(o, ["stash", "push", "--quiet", "-m", MESSAGE]);
    // The stash commit has HEAD and the index commit as parents, and no third parent with untracked files (git-stash(1)).
    expect({ name, parents: git(o, ["rev-list", "--parents", "-n", "1", "refs/stash"]).trim().split(" ").length, lost: lost(o) }).toEqual({ name, parents: 3, lost: true });
    for (const choice of ["stash", "discard"]) {
      const f = build("switch-clean");
      prepare(f);
      put(f, "b.txt", "b changed\n");
      const before = stateOf(f);
      await withSync(`t021-head-way-${paths[0]}-${choice}`, async (service) => {
        const r = await open(service, f.repo);
        const from = service.runner.calls.length;
        expect({ name, choice, ...refusalOf(await review(service, r, switchTo(choice))) }).toEqual({ name, choice, state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths, more: 0 } });
        expect({ name, choice, steps: steps(service, from) }).toEqual({ name, choice, steps: [] });
        // Keep runs only the checkout, which does not write this path.
        expect({ name, ...outcome(await review(service, r, switchTo("keep"))) }).toEqual({ name, ...SUCCEEDED });
      });
      expect({ name, choice, state: stateOf(f) }).toEqual({ name, choice, state: before });
    }
  }
}, TIMEOUT_MS);

// 010 research.md R2 P19: the rollback of `stash push` rewrites an assume-unchanged entry whose file the user replaced. Git keeps the bytes of a skip-worktree entry.
caseTest(TASK, "FR-011 and SC-002: Stash and Discard with an assume-unchanged entry and an untracked folder in place of its file, or an untracked file in place of its folder, refuse with UNTRACKED_IN_WAY, and Git's own commands on a copy lose those bytes; with a skip-worktree entry in the same shape, Discard runs as Git's own commands and keeps the bytes", SHELL, async () => {
  const shapes: [string, string, (f: WbFixture) => void, string, (f: WbFixture) => boolean][] = [
    [
      "folder in place of a file",
      "c.txt",
      (f) => {
        rmSync(join(f.repo, "c.txt"));
        mkdirSync(join(f.repo, "c.txt"));
        put(f, "c.txt/keep.txt", "keep\n");
      },
      "c.txt",
      (f) => existsSync(join(f.repo, "c.txt", "keep.txt")) && readFileSync(join(f.repo, "c.txt", "keep.txt"), "utf8") === "keep\n",
    ],
    [
      "file in place of a folder",
      "k/k.txt",
      (f) => {
        rmSync(join(f.repo, "k"), { recursive: true });
        put(f, "k", "k local\n");
      },
      "k",
      (f) => lstatSync(join(f.repo, "k")).isFile() && readFileSync(join(f.repo, "k"), "utf8") === "k local\n",
    ],
  ];
  const DISCARD = [["stash", "push", "--quiet", "-m", MESSAGE], ["checkout", "-q", "--no-guess", "target", "--"], ["stash", "drop", "--quiet"]];
  for (const flag of ["--assume-unchanged", "--skip-worktree"] as const) {
    for (const [name, entry, prepare, way, kept] of shapes) {
      const setup = (x: WbFixture) => {
        if (entry === "k/k.txt") shared(x, entry);
        git(x, ["update-index", flag, "--", entry]);
        prepare(x);
        put(x, "b.txt", "b changed\n");
      };
      const o = build("switch-clean");
      setup(o);
      for (const args of DISCARD) git(o, args);
      expect({ flag, name, kept: kept(o) }).toEqual({ flag, name, kept: flag === "--skip-worktree" });
      if (flag === "--assume-unchanged") {
        for (const choice of ["stash", "discard"]) {
          const f = build("switch-clean");
          setup(f);
          const before = stateOf(f);
          await withSync(`t021-assumed-${way}-${choice}`, async (service) => {
            const r = await open(service, f.repo);
            const from = service.runner.calls.length;
            expect({ name, choice, ...refusalOf(await review(service, r, switchTo(choice))) }).toEqual({ name, choice, state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths: [way], more: 0 } });
            expect({ name, choice, steps: steps(service, from) }).toEqual({ name, choice, steps: [] });
          });
          expect({ name, choice, state: stateOf(f) }).toEqual({ name, choice, state: before });
        }
      } else {
        const f = build("switch-clean");
        setup(f);
        await withSync(`t021-skip-${way}`, async (service) => {
          const r = await open(service, f.repo);
          expect({ name, ...outcome(await run(service, r, switchTo("discard"))) }).toEqual({ name, ...SUCCEEDED });
        });
        expect({ name, state: stateOf(f), kept: kept(f) }).toEqual({ name, state: stateOf(o), kept: true });
      }
    }
  }
}, TIMEOUT_MS);

// A nested repository at `mod` with the commits s1, s2, and s3 of `s.txt`. `main` records s1 and the target records s3 as the gitlink `mod`. The checkout stays at commit `at`.
function gitlink(f: WbFixture, at: number): string[] {
  const r = repoOf(f);
  wb(r, ["init", "-q", "--", "mod"]);
  const n = repoOf(f, join(f.repo, "mod"));
  const s = ["1", "2", "3"].map((v) => {
    put(f, "mod/s.txt", `${v}\n`);
    wb(n, ["add", "--", "s.txt"]);
    wb(n, ["commit", "-q", "-m", `s${v}`]);
    return oid(f, "HEAD", n.dir);
  });
  const env = { GIT_INDEX_FILE: join(f.root, "gitlink-index") };
  for (const [ref, commit] of [["refs/heads/main", s[0]!], [TARGET, s[2]!]] as const) {
    wb(r, ["read-tree", ref], { env });
    wb(r, ["update-index", "--add", "--cacheinfo", `160000,${commit},mod`], { env });
    const tree = wb(r, ["write-tree"], { env }).stdout.toString("utf8").trim();
    wb(r, ["update-ref", ref, wb(r, ["commit-tree", "-p", ref, "-m", "gitlink", tree]).stdout.toString("utf8").trim()]);
  }
  wb(r, ["reset", "-q", "--no-recurse-submodules", "--hard"]);
  wb(n, ["checkout", "-q", "--detach", s[at]!]);
  return s;
}

// Git's entry.c `checkout_entry_ca` keeps a folder at a path where the target records a gitlink. The probes P9b and P9c of 004 T182 ran Git's own commands.
caseTest("T182", "FR-011: Stash and Discard with a changed gitlink (P9b) or with a target that records another gitlink (P9c) review without UNTRACKED_IN_WAY and equal Git's own commands on a copy; the submodule checkout stays", SHELL, async () => {
  const oracle: Record<string, string[][]> = {
    stash: [["stash", "push", "--quiet", "-m", MESSAGE], ["checkout", "-q", "--no-guess", "--no-recurse-submodules", "target", "--"], ["stash", "apply", "--index"], ["stash", "drop", "--quiet"]],
    discard: [["stash", "push", "--quiet", "-m", MESSAGE], ["checkout", "-q", "--no-guess", "--no-recurse-submodules", "target", "--"], ["stash", "drop", "--quiet"]],
  };
  // The nested repository keeps its own `.git` files, which hold stat data. The state leaves them out and names the nested HEAD.
  const outside = (f: WbFixture) => {
    const s = stateOf(f);
    return { ...s, files: Object.fromEntries(Object.entries(s.files).filter(([path]) => !path.startsWith("mod/.git/"))), mod: oid(f, "HEAD", join(f.repo, "mod")) };
  };
  for (const [probe, at] of [["P9b", 1], ["P9c", 0]] as const) {
    for (const choice of ["stash", "discard"]) {
      const f = build("switch-clean");
      const o = build("switch-clean");
      const s = gitlink(f, at);
      gitlink(o, at);
      for (const x of [f, o]) put(x, "b.txt", "b changed\n");
      // Precondition: the candidate listings name `mod` as a gitlink of the target. P9b also changes the checkout.
      const modes = [["diff-tree", "-r", "-z", "--no-renames", "--raw", "--ignore-submodules=dirty", "HEAD", "target"], ["diff-index", "-R", "-z", "--no-renames", "--raw", "--ignore-submodules=dirty", "HEAD", "--"]].map((args) => dstMode(git(f, args), "mod"));
      expect({ probe, modes }).toEqual({ probe, modes: ["160000", probe === "P9b" ? "160000" : null] });
      await withSync(`t182-${probe}-${choice}`, async (service) => {
        const r = await open(service, f.repo);
        const response = await review(service, r, switchTo(choice));
        expect({ probe, choice, ...outcome(response), result: response.state === "succeeded" ? "result" : response.result }).toEqual({ probe, choice, ...SUCCEEDED, result: "result" });
        const ran = await service.response<SwitchResult>(sendRun(service, r, (response.result as Reviewed).workbenchToken));
        expect({ probe, choice, ...outcome(ran), head: ran.result?.head, stash: ran.result?.stash?.state }).toEqual({ probe, choice, ...SUCCEEDED, head: { state: "branch", target: TARGET, oid: oid(f, TARGET) }, stash: "dropped" });
      });
      for (const args of oracle[choice]!) git(o, args);
      expect({ probe, choice, state: outside(f) }).toEqual({ probe, choice, state: outside(o) });
      expect({ probe, choice, mod: outside(f).mod, s: readFileSync(join(f.repo, "mod", "s.txt"), "utf8") }).toEqual({ probe, choice, mod: s[at], s: `${at + 1}\n` });
    }
  }
}, TIMEOUT_MS);

// Git's own `stash push` replaces an untracked file at a removed gitlink path by an empty folder. Without `--ignore-submodules`, `ignore = all` in `.gitmodules` drops both records (diff.c `is_submodule_ignored`).
caseTest("T182", "FR-011: Stash and Discard with ignore = all in .gitmodules, the gitlink mod removed from the index, and an untracked file mod refuse with UNTRACKED_IN_WAY; every byte stays", SHELL, async () => {
  for (const choice of ["stash", "discard"]) {
    const f = build("switch-clean");
    gitlink(f, 0);
    put(f, ".gitmodules", '[submodule "mod"]\n\tpath = mod\n\turl = ./mod\n\tignore = all\n');
    git(f, ["add", "--", ".gitmodules"]);
    git(f, ["commit", "-q", "-m", "gitmodules"]);
    git(f, ["rm", "-q", "--cached", "--", "mod"]);
    rmSync(join(f.repo, "mod"), { recursive: true, force: true });
    put(f, "mod", "untracked\n");
    put(f, "b.txt", "b changed\n");
    // Precondition: the product argv of both candidate listings name `mod`.
    const listings = [["diff-tree", "-r", "-z", "--no-renames", "--raw", "--ignore-submodules=dirty", "HEAD", "target"], ["diff-index", "-R", "-z", "--no-renames", "--raw", "--ignore-submodules=dirty", "HEAD", "--"]].map((args) => git(f, args).split("\0").includes("mod"));
    expect({ choice, listings }).toEqual({ choice, listings: [true, true] });
    const before = stateOf(f);
    await withSync(`t182-ignore-all-${choice}`, async (service) => {
      const r = await open(service, f.repo);
      const from = service.runner.calls.length;
      expect({ choice, ...refusalOf(await review(service, r, switchTo(choice))) }).toEqual({ choice, state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths: ["mod"], more: 0 } });
      expect({ choice, steps: steps(service, from) }).toEqual({ choice, steps: [] });
    });
    expect({ choice, state: stateOf(f) }).toEqual({ choice, state: before });
  }
}, TIMEOUT_MS);

// 010 research.md R2 P18: the listing runs for each ignored folder in the way, to find a nested repository.
caseTest(TASK, "FR-011: Discard with an ignored folder in the way reviews as replaceable after one ls-files --others --ignored read; an output above STATUS_LISTING_BYTES refuses with OUTPUT_LIMIT", SHELL, async () => {
  const f = build("switch-clean");
  put(f, "b.txt", "b changed\n");
  mkdirSync(join(f.repo, "build.log", "z"), { recursive: true });
  for (const name of ["x.txt", "y.txt", "z/w.txt"]) put(f, `build.log/${name}`, `${name} local\n`);
  const isIgnoredList = (args: readonly string[]) => args.includes("ls-files") && args.includes("--others") && args.includes("--ignored");
  await withSync("t021-in-the-way-ignored-folder", async (service) => {
    const r = await open(service, f.repo);
    const from = service.runner.calls.length;
    const response = await review(service, r, switchTo("discard"));
    expect({ ...outcome(response), inTheWay: (response.result as Reviewed | undefined)?.plan?.inTheWay }).toEqual({ ...SUCCEEDED, inTheWay: null });
    expect(service.runner.calls.slice(from).filter((c) => isIgnoredList(c.arguments)).length).toBe(1);
    service.runner.inject.stdout = (call) => (isIgnoredList(call.arguments) ? new Uint8Array(STATUS_LISTING_BYTES + 1) : undefined);
    const limited = await review(service, r, switchTo("discard"));
    service.runner.inject.stdout = undefined;
    expect(outcome(limited)).toEqual({ state: "failed", code: "OUTPUT_LIMIT" });
  });
}, TIMEOUT_MS);

// A nested repository with one commit.
function nest(f: WbFixture, dir: string): void {
  mkdirSync(dir, { recursive: true });
  const r = repoOf(f, dir);
  wb(r, ["init", "-q"]);
  writeFileSync(join(dir, "n.txt"), "n\n");
  wb(r, ["add", "--", "n.txt"]);
  wb(r, ["commit", "-q", "-m", "nested"]);
}

caseTest(TASK, "FR-011 and 010 research.md R2 P18: Discard and Stash with an ignored folder in the way that holds a nested repository refuse with UNTRACKED_IN_WAY and the repository folder; Git's own stash push and checkout on a copy delete it; every byte stays", SHELL, async () => {
  const layouts: [string, (f: WbFixture) => void, string[], string][] = [
    ["top", (f) => nest(f, join(f.repo, "build.log")), ["build.log"], "build.log/.git"],
    [
      "deep",
      (f) => {
        mkdirSync(join(f.repo, "build.log"));
        put(f, "build.log/plain.txt", "plain\n");
        nest(f, join(f.repo, "build.log", "sub"));
      },
      ["build.log/sub"],
      "build.log/sub/.git",
    ],
  ];
  for (const [layout, prepare, paths, mark] of layouts) {
    const o = build("switch-clean");
    prepare(o);
    put(o, "b.txt", "b changed\n");
    git(o, ["stash", "push", "--quiet", "-m", MESSAGE]);
    git(o, ["checkout", "-q", "--no-guess", "target", "--"]);
    expect({ layout, kept: existsSync(join(o.repo, mark)) }).toEqual({ layout, kept: false });
    for (const choice of ["stash", "discard"]) {
      const f = build("switch-clean");
      prepare(f);
      put(f, "b.txt", "b changed\n");
      const before = stateOf(f);
      await withSync(`t021-nested-${layout}-${choice}`, async (service) => {
        const r = await open(service, f.repo);
        const from = service.runner.calls.length;
        expect({ layout, choice, ...refusalOf(await review(service, r, switchTo(choice))) }).toEqual({ layout, choice, state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths, more: 0 } });
        expect({ layout, choice, steps: steps(service, from) }).toEqual({ layout, choice, steps: [] });
      });
      expect({ layout, choice, state: stateOf(f), mark: existsSync(join(f.repo, mark)) }).toEqual({ layout, choice, state: before, mark: true });
    }
  }
}, TIMEOUT_MS);

// Contract §2: the token is in use from the accepted run on. The held process starts keep the first run in its validation.
caseTest(TASK, "contract §2: a second runWorkbench with the token of a run that still validates gets the repeat answer with that operation, and only the first run starts a step", SHELL, async () => {
  const f = build("switch-clean");
  await withSync("t021-repeat-validating", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, switchTo("keep"));
    const from = service.runner.calls.length;
    const release = service.runner.holdStart();
    const first = sendRun(service, r, rv.workbenchToken);
    const repeat = await service.response<unknown>(sendRun(service, r, rv.workbenchToken), 10_000).finally(release);
    const response = await service.response<SwitchResult>(first);
    expect(outcome(response)).toEqual(SUCCEEDED);
    expect({ ...outcome(repeat), operationId: repeat.operationId }).toEqual({ ...SUCCEEDED, operationId: response.operationId });
    expect(steps(service, from)).toEqual([["--no-lazy-fetch", "checkout", "--no-guess", "--no-recurse-submodules", "--no-overwrite-ignore", "target", "--"]]);
  });
}, TIMEOUT_MS);

// Contract §6 "Process fields": the UTF-16 units of the shell command line with its null. The program is quoted. The arguments hold no space, tab, or quote.
function unitsOf(program: string, args: readonly string[]): number {
  if (args.some((a) => a === "" || /[ \t"]/.test(a))) throw new Error("an argument needs quoting");
  return args.reduce((n, a) => n + 1 + a.length, program.length + 3);
}

// Contract Δ3 `switch`: the in-the-way `ls-files` read of the Discard entries.
const STAGES = ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs", "ls-files", "-z", "--stage", "--"];

// Adds files to `target` and an untracked file at each of their paths, so that one `ls-files` batch of every entry has exactly the bound under `program`.
// In `switch-clean`, `a.txt` is the one other entry. Each `<repo>\<path>` stays under the 260-unit MAX_PATH of Git for Windows without `core.longpaths`.
function fillStagesBatch(f: WbFixture, program: string): void {
  const budget = WINDOWS_COMMAND_LINE_UNITS - unitsOf(program, [...STAGES, "a.txt"]);
  const longest = 259 - f.repo.length - 1;
  const count = Math.ceil(budget / (longest + 1));
  const base = Math.floor(budget / count) - 1;
  const extra = budget - count * (base + 1);
  const paths = Array.from({ length: count }, (_, i) => `${i}`.padEnd(base + (i < extra ? 1 : 0), "x"));
  const r = repoOf(f);
  const blob = wb(r, ["hash-object", "-w", "--stdin"], { input: "target\n" }).stdout.toString("utf8").trim();
  const env = { GIT_INDEX_FILE: join(f.root, "fill-index") };
  wb(r, ["read-tree", TARGET], { env });
  wb(r, ["update-index", "--add", "--index-info"], { env, input: paths.map((p) => `100644 ${blob}\t${p}\n`).join("") });
  const tree = wb(r, ["write-tree"], { env }).stdout.toString("utf8").trim();
  wb(r, ["update-ref", TARGET, wb(r, ["commit-tree", "-p", TARGET, "-m", "fill", tree]).stdout.toString("utf8").trim()]);
  for (const p of paths) put(f, p, "untracked\n");
}

// Contract §6 "Process fields": the shell starts `executablePath`, and the command-line bound counts that program.
// The added entries fill one `ls-files` batch to the bound under `selectedPath`. Under `executablePath`, that batch is too long.
caseTest(TASK, "contract §6: a Discard ls-files batch that fits only under the selected Git path splits under the executable path, and the shell refuses no call", SHELL, async () => {
  const f = build("switch-clean");
  await withSync("t021-batch-units", async (service) => {
    const env = await service.request<{ selectedPath: string; executablePath: string }>("getEnvironment", {});
    const { selectedPath, executablePath } = env.result!;
    expect(executablePath.length).toBeGreaterThan(selectedPath.length);
    fillStagesBatch(f, selectedPath);
    const r = await open(service, f.repo);
    const from = service.runner.calls.length;
    const response = await review(service, r, switchTo("discard"));
    const calls = service.runner.calls.slice(from);
    expect(calls.filter((c) => c.refused !== undefined).map((c) => c.refused)).toEqual([]);
    expect({ ...outcome(response), reason: (response.result as { reason?: string } | undefined)?.reason }).toEqual({ state: "failed", code: "UNTRACKED_IN_WAY", reason: "untracked-in-way" });
    const batches = calls.filter((c) => c.arguments[3] === "ls-files" && c.arguments.includes("--stage")).map((c) => [...c.arguments]);
    const paths = batches.flatMap((args) => args.slice(args.indexOf("--") + 1));
    expect(unitsOf(selectedPath, [...STAGES, ...paths])).toBe(WINDOWS_COMMAND_LINE_UNITS);
    expect(batches.map((args) => unitsOf(executablePath, args) <= WINDOWS_COMMAND_LINE_UNITS)).toEqual([true, true]);
  });
}, TIMEOUT_MS);

caseTest(TASK, "plan.md D3 stash protocol: nothing to stash runs as Keep changes and creates no stash", SHELL, async () => {
  const f = build("switch-clean");
  await withSync("t021-nothing-to-stash", async (service) => {
    const r = await open(service, f.repo);
    const from = service.runner.calls.length;
    const response = await run(service, r, switchTo("stash"));
    expect(outcome(response)).toEqual(SUCCEEDED);
    expect(response.result!.stash).toBeNull();
    expect(subcommands(service, from)).toEqual(["stash push", "checkout"]);
  });
  expect(git(f, ["stash", "list", "--format=%H"])).toBe("");
  expect(stateOf(f).head).toBe(TARGET);
}, TIMEOUT_MS);

// 015 T105: `stashOf` starts the `refs/stash` value read and the reflog read together (015 plan.md D4).
// 015 plan.md D4 (0.1.8): the `stashOf` reflog read is `stashHeadsArgs`.
const isReflogRead = (call: { arguments: readonly string[] }) => call.arguments.includes("--format=%H%x00%gD%x00%gd");
const isStashCheck = (call: { arguments: readonly string[] }) => call.arguments.join("\0").endsWith("show-ref\0--exists\0refs/stash");
// 015 T124: the `stashOf` value read. `show-ref --exists` follows only when it gives no record.
const isStashTip = (call: { arguments: readonly string[] }) => call.arguments.includes("--format=%(refname)%00%(objectname)%00%(parent)");

caseTest("T105", "015 plan.md D4: the stashOf log -g refs/stash request exists at the exit of the stashOf value read after the push step; Stash and reapply still succeeds", SHELL, async () => {
  const f = build("switch-dirty");
  await withSync("t105-parallel", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, switchTo("stash"));
    const from = service.runner.calls.length;
    const atExit: boolean[] = [];
    // This exit barrier holds no call. It records at the value read exit after the push step.
    const release = service.runner.holdExit((call) => {
      const own = service.runner.calls.slice(from).filter((c) => c.operationId === call.operationId);
      const push = own.findIndex((c) => isStep(c, "stash", "push"));
      if (isStashTip(call) && push > -1 && atExit.length === 0) atExit.push(own.slice(push).some(isReflogRead));
      return false;
    });
    const response = await service.response<SwitchResult>(sendRun(service, r, rv.workbenchToken)).finally(release);
    expect({ ...outcome(response), state: response.result!.stash?.state, atExit }).toEqual({ ...SUCCEEDED, state: "dropped", atExit: [true] });
  });
}, TIMEOUT_MS);

// 015 plan.md D15 control mutation 63 (check the reflog before "value equals P") turns this case red.
caseTest("T105", "015 plan.md D4: with no refs/stash before and after the push, a reflog read that exits 128 decides nothing; the switch runs as Keep changes and creates no stash", SHELL, async () => {
  const f = build("switch-clean");
  await withSync("t105-no-ref", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, switchTo("stash"));
    const from = service.runner.calls.length;
    service.runner.inject.exit = (c) => (isReflogRead(c) ? 128 : undefined);
    const response = await service.response<SwitchResult>(sendRun(service, r, rv.workbenchToken)).finally(() => void (service.runner.inject.exit = undefined));
    expect({ ...outcome(response), stash: response.result!.stash, steps: subcommands(service, from), reflog: service.runner.calls.slice(from).filter(isReflogRead).map((c) => c.exit?.exitCode) }).toEqual({ ...SUCCEEDED, stash: null, steps: ["stash push", "checkout"], reflog: [128] });
  });
  expect(git(f, ["stash", "list", "--format=%H"])).toBe("");
  expect(stateOf(f).head).toBe(TARGET);
}, TIMEOUT_MS);

// gitrevisions(7): an absent `refs/stash` also resolves to `refs/heads/refs/stash`, so a reapply of that commit would write foreign changes.
caseTest("T124", "015 plan.md D4: with no refs/stash and a branch refs/heads/refs/stash whose commit has HEAD as parent 1, a clean Stash and reapply runs as Keep changes; no apply and no drop step starts", SHELL, async () => {
  const f = build("switch-clean");
  const foreign = git(f, ["commit-tree", "-p", "HEAD", "-m", "branch", "HEAD^{tree}"]).trim();
  git(f, ["branch", "refs/stash", foreign]);
  await withSync("t124-exact", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, switchTo("stash"));
    const from = service.runner.calls.length;
    const response = await service.response<SwitchResult>(sendRun(service, r, rv.workbenchToken));
    expect({ ...outcome(response), stash: response.result!.stash, steps: subcommands(service, from) }).toEqual({ ...SUCCEEDED, stash: null, steps: ["stash push", "checkout"] });
  });
  expect(stateOf(f).head).toBe(TARGET);
}, TIMEOUT_MS);

// `refs/stash` is one ref for every linked worktree (git-worktree(1) "REFS"). A push of nothing exits 0, so an entry of another worktree at the same HEAD passes each `stashOf` check.
// Research.md R4e (015): `git stash` skips a gitlink record, so the tracked count alone does not prove that the push stores an entry. Control mutation (use the count of every record) turns the gitlink row red.
caseTest("T124", "plan.md D3 stash protocol: our push stores nothing or fails, and a linked worktree at the same HEAD stashes at the push step exit; Stash and Discard stop before the checkout, start no apply and no drop step, and keep the foreign entry", SHELL, async () => {
  const cases: [string, (f: WbFixture) => void, number | null][] = [
    ["clean", () => {}, null],
    ["untracked files only", (f) => put(f, "local-only.txt", "local\n"), null],
    ["a staged gitlink only", (f) => {
      mkdirSync(join(f.repo, "link"));
      git(f, ["update-index", "--add", "--cacheinfo", `160000,${oid(f, "HEAD")},link`]);
    }, null],
    ["a push that fails", (f) => put(f, "b.txt", "b changed\n"), 1],
  ];
  const seen: object[] = [];
  const expected: object[] = [];
  for (const [name, prepare, exit] of cases) {
    for (const choice of ["stash", "discard"]) {
      const f = build("switch-clean");
      const linked = join(f.root, "linked");
      git(f, ["worktree", "add", "-q", "--detach", linked, "HEAD"]);
      prepare(f);
      const before = stateOf(f);
      let foreign = "";
      await withSync("t124-foreign", async (service) => {
        const r = await open(service, f.repo);
        const rv = await reviewed(service, r, switchTo(choice));
        const from = service.runner.calls.length;
        service.runner.inject.exit = (c) => (exit !== null && isStep(c, "stash", "push") ? exit : undefined);
        const release = service.runner.holdExit((call) => {
          if (foreign === "" && isStep(call, "stash", "push")) {
            writeFileSync(join(linked, "a.txt"), "foreign\n");
            git(f, ["stash", "push", "--quiet", "-m", "foreign"], [0], linked);
            foreign = oid(f, "refs/stash");
          }
          return false;
        });
        const response = await service.response<SwitchResult>(sendRun(service, r, rv.workbenchToken)).finally(() => {
          release();
          service.runner.inject.exit = undefined;
        });
        const now = stateOf(f);
        seen.push({ name, choice, ...outcome(response), stash: response.result?.stash, steps: subcommands(service, from), list: now.stash.trim(), head: now.head, index: now.index, files: now.files });
        expected.push({ name, choice, ...WITH_EFFECTS, stash: { oid: foreign, state: "kept-stash-changed" }, steps: ["stash push"], list: foreign, head: before.head, index: before.index, files: before.files });
      });
    }
  }
  expect(seen).toEqual(expected);
}, TIMEOUT_MS);

// git-stash(1): only `--include-untracked` and `--all` add a third parent, and our push has neither. Control mutation (skip the parent count) turns this case red.
caseTest("T124", "plan.md D3 stash protocol: a `git stash push -u` in the same worktree before our push step gives an entry with three parents; Stash and Discard stop before the checkout, start no apply and no drop step, and keep the entry with its untracked file", SHELL, async () => {
  for (const choice of ["stash", "discard"]) {
    const f = build("switch-clean");
    put(f, "b.txt", "b changed\n");
    put(f, "local-only.txt", "local\n");
    const head = oid(f, "HEAD");
    let foreign = "";
    await withSync(`t124-untracked-${choice}`, async (service) => {
      const r = await open(service, f.repo);
      const rv = await reviewed(service, r, switchTo(choice));
      const from = service.runner.calls.length;
      const release = service.runner.holdStart((call) => {
        if (foreign === "" && isStep(call, "stash", "push")) {
          git(f, ["stash", "push", "--quiet", "-u", "-m", "foreign"]);
          foreign = oid(f, "refs/stash");
        }
        return false;
      });
      const response = await service.response<SwitchResult>(sendRun(service, r, rv.workbenchToken)).finally(release);
      expect({ choice, ...outcome(response), stash: response.result?.stash, steps: subcommands(service, from) }).toEqual({ choice, ...WITH_EFFECTS, stash: { oid: foreign, state: "kept-stash-changed" }, steps: ["stash push"] });
      expect({ choice, list: git(f, ["stash", "list", "--format=%H"]).trim(), untracked: git(f, ["show", `${foreign}^3:local-only.txt`]), head: oid(f, "HEAD") }).toEqual({ choice, list: foreign, untracked: "local\n", head });
    });
  }
}, TIMEOUT_MS);

// 001 contract §5 "Deadline outcomes": the reflog read starts after the ref check exit, so only the deadline-first rule of `stashOf` stops the switch.
caseTest("T105", "015 plan.md D4 and 001 contract §5: with no refs/stash before and after the push, the stashOf reflog read at its deadline after the ref check exited stops the switch before the checkout; HEAD, the index bytes, and every working byte stay", SHELL, async () => {
  const f = build("switch-clean");
  const indexBytes = () => sha256(readFileSync(git(f, ["rev-parse", "--path-format=absolute", "--git-path", "index"]).trimEnd()));
  const before = { ...stateOf(f), indexBytes: indexBytes() };
  await withSync("t105-deadline", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, switchTo("stash"));
    const from = service.runner.calls.length;
    const pushed = (operationId: string) => service.runner.calls.some((c) => c.operationId === operationId && isStep(c, "stash", "push"));
    const afterPush = (match: (call: { arguments: readonly string[] }) => boolean) => (call: { operationId: string; arguments: readonly string[] }) => match(call) && pushed(call.operationId);
    const release = deadlineAfterExit(service, afterPush(isReflogRead), afterPush(isStashCheck));
    const response = await service.response<SwitchResult>(sendRun(service, r, rv.workbenchToken)).finally(release);
    const own = service.runner.calls.slice(from).filter((c) => c.operationId === response.operationId);
    const afterStep = own.slice(own.findIndex((c) => isStep(c, "stash", "push")));
    const exits = [afterStep.find(isStashCheck), afterStep.find(isReflogRead)].map(endOf);
    console.log(`OBSERVATION T105: stashOf deadline exits=${exits.join(",")} state=${response.state} code=${response.code} result=${JSON.stringify(response.result)}`);
    const view = (await service.getOperation(response.operationId!)).result as { reason?: string };
    expect({ exits, ...outcome(response), reason: view.reason, stash: response.result?.stash, steps: subcommands(service, from) }).toEqual({ exits: ["2", "deadline"], state: "failed", code: "DEADLINE", reason: "deadline", stash: null, steps: ["stash push"] });
  });
  expect({ ...stateOf(f), indexBytes: indexBytes() }).toEqual(before);
}, TIMEOUT_MS);

caseTest("T105", "015 plan.md D4 and 001 contract §5: after a push that stashed, the stashOf reflog read at its deadline gives failed-with-effects with reason deadline; no checkout starts", SHELL, async () => {
  const f = build("switch-dirty");
  await withSync("t105-deadline-dirty", async (service) => {
    // The value read has a record, so no ref check runs.
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, switchTo("stash"));
    const from = service.runner.calls.length;
    const pushed = (operationId: string) => service.runner.calls.some((c) => c.operationId === operationId && isStep(c, "stash", "push"));
    const afterPush = (match: (call: { arguments: readonly string[] }) => boolean) => (call: { operationId: string; arguments: readonly string[] }) => match(call) && pushed(call.operationId);
    const release = deadlineAfterExit(service, afterPush(isReflogRead), afterPush(isStashTip));
    const response = await service.response<SwitchResult>(sendRun(service, r, rv.workbenchToken)).finally(release);
    const view = (await service.getOperation(response.operationId!)).result as { reason?: string };
    expect({ ...outcome(response), reason: view.reason, steps: subcommands(service, from) }).toEqual({ state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", reason: "deadline", steps: ["stash push"] });
  });
}, TIMEOUT_MS);

caseTest(TASK, "plan.md D3 stash protocol: another stash after the push stops the switch before the checkout, and the result names refs/stash", SHELL, async () => {
  const f = build("switch-dirty");
  await withSync("t021-stash-changed", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, switchTo("stash"));
    const pushed = (operationId: string) => service.runner.calls.some((c) => c.operationId === operationId && isStep(c, "stash", "push"));
    const release = service.runner.holdStart((call) => call.arguments.includes("refs/stash") && pushed(call.operationId));
    const requestId = sendRun(service, r, rv.workbenchToken);
    const operationId = await service.operationId(requestId);
    await until(() => service.runner.calls.some((c) => c.operationId === operationId && c.arguments.includes("refs/stash") && pushed(operationId) && c.exit === undefined), "held refs/stash read");
    put(f, "a.txt", "external\n");
    git(f, ["stash", "push", "--quiet", "-m", "external"]);
    const external = oid(f, "refs/stash");
    release();
    const response = await service.response<SwitchResult>(requestId);
    expect(outcome(response)).toEqual(WITH_EFFECTS);
    expect(response.result).toMatchObject({ head: { state: "branch", target: "refs/heads/main", oid: f.oids.base }, stash: { oid: external, state: "kept-stash-changed" } });
    expect(subcommands(service).filter((s) => s === "checkout")).toEqual([]);
  });
  expect(git(f, ["stash", "list", "--format=%H"]).trim().split("\n")).toHaveLength(2);
}, TIMEOUT_MS);

caseTest(TASK, "plan.md D3 drop step: with two earlier stashes and a stash pushed before the reapply, the reapply takes S by its object ID and the drop removes exactly the entry S", SHELL, async () => {
  const f = build("switch-dirty");
  const o = build("switch-dirty");
  for (const x of [f, o]) {
    for (const n of [1, 2]) {
      put(x, "a.txt", `early ${n}\n`);
      git(x, ["stash", "push", "--quiet", "-m", `early ${n}`, "--", "a.txt"]);
    }
  }
  const early = git(f, ["stash", "list", "--format=%H"]).trim().split("\n");
  let stash = "";
  let external = "";
  await withSync("t021-two-earlier", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, switchTo("stash"));
    const release = service.runner.holdStart((call) => isStep(call, "stash", "apply"));
    const requestId = sendRun(service, r, rv.workbenchToken);
    await until(() => service.runner.calls.some((c) => isStep(c, "stash", "apply")), "held stash apply");
    put(f, "a.txt", "external\n");
    git(f, ["stash", "push", "--quiet", "-m", "external", "--", "a.txt"]);
    external = oid(f, "refs/stash");
    release();
    const response = await service.response<SwitchResult>(requestId);
    // The external stash is an observed effect that the switch did not intend (data-model §7).
    expect(outcome(response)).toEqual({ state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS" });
    stash = response.result!.stash!.oid!;
    expect(response.result!.stash).toEqual({ oid: stash, state: "dropped" });
    expect(steps(service).filter((a) => commandOf(a)[0] === "stash").slice(1)).toEqual([["--no-lazy-fetch", "stash", "apply", "--index", stash], ["--no-lazy-fetch", "--no-replace-objects", "stash", "drop", "--quiet", "refs/stash@{1}"]]);
  });
  expect(git(f, ["stash", "list", "--format=%H"]).trim().split("\n")).toEqual([external, ...early]);
  git(o, ["stash", "push", "--quiet", "-m", MESSAGE]);
  expect(oid(o, "refs/stash")).toBe(stash);
  git(o, ["checkout", "-q", "--no-guess", "target", "--"]);
  put(o, "a.txt", "external\n");
  git(o, ["stash", "push", "--quiet", "-m", "external", "--", "a.txt"]);
  git(o, ["stash", "apply", "--index", stash]);
  git(o, ["stash", "drop", "--quiet", "stash@{1}"]);
  expect(stateOf(f)).toEqual(stateOf(o));
}, TIMEOUT_MS);

caseTest("T033", "015 research.md R2: with a skipped reflog record above S, the drop takes the position from %gD and removes exactly the entry S", SHELL, async () => {
  const f = build("switch-dirty");
  const external: string[] = [];
  await withSync("t033-skipped-record", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, switchTo("stash"));
    const release = service.runner.holdStart((call) => isStep(call, "stash", "apply"));
    const requestId = sendRun(service, r, rv.workbenchToken);
    await until(() => service.runner.calls.some((c) => isStep(c, "stash", "apply")), "held stash apply");
    for (const n of [1, 2]) {
      put(f, "a.txt", `external ${n}\n`);
      git(f, ["stash", "push", "--quiet", "-m", `external ${n}`, "--", "a.txt"]);
      external.push(oid(f, "refs/stash"));
    }
    // Research.md R2 case 1: without its W object, `log -g` skips the record of external 1.
    rmSync(git(f, ["rev-parse", "--path-format=absolute", "--git-path", `objects/${external[0]!.slice(0, 2)}/${external[0]!.slice(2)}`]).trim());
    release();
    const response = await service.response<SwitchResult>(requestId);
    expect(outcome(response)).toEqual({ state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS" });
    const stash = response.result!.stash!.oid!;
    expect(response.result!.stash).toEqual({ oid: stash, state: "dropped" });
    expect(steps(service).filter((a) => commandOf(a)[0] === "stash").slice(1)).toEqual([["--no-lazy-fetch", "stash", "apply", "--index", stash], ["--no-lazy-fetch", "--no-replace-objects", "stash", "drop", "--quiet", "refs/stash@{2}"]]);
  });
  expect(git(f, ["log", "-g", "-z", "--format=%H%x00%gD", "refs/stash", "--"])).toBe(`${external[1]}\0refs/stash@{0}\0`);
}, TIMEOUT_MS);

caseTest(TASK, "FR-013 and research.md R21 F8: a remote branch with one, zero, and two mapping refspecs; zero refuses with no-tracking-refspec, and the other new branches and their branch.<name> keys equal Git's own checkout --track on a copy", SHELL, async () => {
  for (const [ref, mapped, name, remotes] of [["refs/remotes/one/topic", "topic", "topic", 1], ["refs/remotes/zero/topic", null, "typed-zero", 0], ["refs/remotes/two/x/topic", null, "typed-two", 1]] as const) {
    const f = build("switch-clean");
    const o = build("switch-clean");
    const config = git(f, ["config", "list", "--local", "-z"]).split("\0").filter((e) => e !== "").map((e) => ({ key: e.slice(0, e.indexOf("\n")), value: e.slice(e.indexOf("\n") + 1) }));
    // Research.md R2: the default name comes from the one mapping refspec. Zero or several give an empty field.
    expect(localNameOf(ref, config, "sha1")).toBe(mapped);
    const before = stateOf(f);
    await withSync(`t021-track-${name}`, async (service) => {
      const r = await open(service, f.repo);
      const from = service.runner.calls.length;
      if (remotes === 0) {
        expect(refusalOf(await review(service, r, switchTo("keep", { track: { ref, name } })))).toEqual(unavailable("no-tracking-refspec"));
        expect(steps(service, from)).toEqual([]);
        return;
      }
      expect(outcome(await run(service, r, switchTo("keep", { track: { ref, name } })))).toEqual(SUCCEEDED);
      expect(steps(service, from)).toEqual([["--no-lazy-fetch", "checkout", "--no-guess", "--no-recurse-submodules", "--no-overwrite-ignore", "-b", name, "--track=direct", ref, "--"]]);
    });
    const own = wb(repoOf(o), ["checkout", "-q", "-b", name, "--track", ref.slice("refs/remotes/".length), "--"], { allowExit: "any" });
    if (remotes === 0) {
      // branch.c `create_branch`: Git writes the start tree, then exits 128 at the tracking setup. The refusal keeps every byte.
      expect(own.exitCode).toBe(128);
      expect(stateOf(o)).not.toEqual(before);
      expect(stateOf(f)).toEqual(before);
      continue;
    }
    expect(own.exitCode).toBe(0);
    expect(stateOf(f)).toEqual(stateOf(o));
    expect(readFileSync(f.configs.local!)).toEqual(readFileSync(o.configs.local!));
  }
}, TIMEOUT_MS);

caseTest(TASK, "plan.md D3 Track rule: a fetched remote whose refspecs no longer map the ref gives no-tracking-refspec, two remotes that map it give several-tracking-remotes, and Check out the commit only stays possible", SHELL, async () => {
  const f = build("switch-clean");
  // A real remote: a bare repository with branch `topic`, fetched by the default refspec, then narrowed to `main`.
  const bare = join(f.root, "remote.git");
  wb(repoOf(f, f.root), ["init", "-q", "--bare", "--", bare]);
  git(f, ["push", "-q", "--", bare, "refs/heads/target:refs/heads/topic", "refs/heads/main:refs/heads/main"]);
  git(f, ["remote", "add", "--", "real", bare]);
  git(f, ["fetch", "-q", "real"]);
  const ref = "refs/remotes/real/topic";
  expect(oid(f, ref)).toBe(f.oids.target!);
  git(f, ["config", "--replace-all", "remote.real.fetch", "+refs/heads/main:refs/remotes/real/main"]);
  const before = stateOf(f);
  await withSync("t021-track-real", async (service) => {
    const r = await open(service, f.repo);
    const from = service.runner.calls.length;
    expect(refusalOf(await review(service, r, switchTo("keep", { track: { ref, name: "topic-real" } })))).toEqual(unavailable("no-tracking-refspec"));
    git(f, ["config", "--replace-all", "remote.real.fetch", "+refs/heads/*:refs/remotes/real/*"]);
    git(f, ["config", "remote.mirror.url", bare]);
    git(f, ["config", "remote.mirror.fetch", "+refs/heads/topic:refs/remotes/real/topic"]);
    expect(refusalOf(await review(service, r, switchTo("keep", { track: { ref, name: "topic-real" } })))).toEqual(unavailable("several-tracking-remotes", { remotes: ["real", "mirror"] }));
    expect(steps(service, from)).toEqual([]);
    expect({ ...stateOf(f), config: before.config }).toEqual(before);
    // FR-013: the commit-only checkout needs no tracking.
    const detached = await run(service, r, switchTo("keep", { detach: f.oids.target! }));
    expect(outcome(detached)).toEqual(SUCCEEDED);
    expect(detached.result!.head).toEqual({ state: "detached", oid: f.oids.target! });
  });
}, TIMEOUT_MS);

caseTest(TASK, "FR-013 and plan.md D4: a taken track name gives name-exists with the branch to switch to; the track name @ and the branches refs/heads/@ and refs/heads/-f refuse before any Git process", SHELL, async () => {
  const f = build("switch-clean");
  git(f, ["update-ref", "refs/heads/@", f.oids.target!]);
  git(f, ["update-ref", "refs/heads/-f", f.oids.target!]);
  const before = stateOf(f);
  await withSync("t021-names", async (service) => {
    const r = await open(service, f.repo);
    let from = service.runner.calls.length;
    const taken = await review(service, r, switchTo("keep", { track: { ref: "refs/remotes/one/topic", name: "target" } }));
    expect({ ...outcome(taken), result: taken.result }).toEqual(unavailable("name-exists", { ref: TARGET }));
    expect(steps(service, from)).toEqual([]);
    for (const [target, reason] of [[{ track: { ref: "refs/remotes/one/topic", name: "@" } }, "reserved-name"], [{ ref: "refs/heads/@" }, "reserved-name"], [{ ref: "refs/heads/-f" }, "invalid-name"]] as const) {
      from = service.runner.calls.length;
      const response = await review(service, r, switchTo("keep", target));
      expect({ ...outcome(response), result: response.result }).toEqual(unavailable(reason));
      expect(service.runner.calls.length).toBe(from);
    }
  });
  expect(stateOf(f)).toEqual(before);
}, TIMEOUT_MS);

caseTest(TASK, "FR-013: a branch that another worktree holds gives other-worktree with that worktree path; the switch away from a detached commit that no ref holds names that commit", SHELL, async () => {
  const f = build("branches");
  const records = git(f, ["worktree", "list", "--porcelain", "-z"]).split("\0\0").filter((r) => r !== "").map((r) => r.split("\0"));
  const holder = records.find((r) => r.includes("branch refs/heads/wt-held"))!;
  await withSync("t021-worktrees", async (service) => {
    const r = await open(service, f.repo);
    const response = await review(service, r, switchTo("keep", { ref: "refs/heads/wt-held" }));
    expect({ ...outcome(response), result: response.result }).toEqual(unavailable("other-worktree", { worktree: holder[0]!.slice("worktree ".length) }));
    const detached = await open(service, join(f.root, "wt-detached"));
    expect((await reviewed(service, detached, switchTo("keep", { ref: "refs/heads/merged" }))).plan.unreachable).toBe(f.oids.unreachable!);
  });
  const c = build("switch-clean");
  git(c, ["checkout", "-q", "--detach", "main"]);
  await withSync("t021-reachable-detached", async (service) => {
    const r = await open(service, c.repo);
    expect((await reviewed(service, r, switchTo("keep"))).plan.unreachable).toBeNull();
  });
}, TIMEOUT_MS);

caseTest(TASK, "data-model §2: a moved target or a new tracked change after the review gives STALE_REVIEW, and no step starts", SHELL, async () => {
  for (const change of ["target", "tracked"] as const) {
    const f = build("switch-clean");
    await withSync(`t021-stale-${change}`, async (service) => {
      const r = await open(service, f.repo);
      const rv = await reviewed(service, r, switchTo("keep"));
      if (change === "target") git(f, ["update-ref", TARGET, f.oids.base!]);
      else put(f, "a.txt", "a changed\n");
      const before = stateOf(f);
      const from = service.runner.calls.length;
      const response = await service.response(sendRun(service, r, rv.workbenchToken));
      expect(outcome(response)).toEqual({ state: "failed", code: "STALE_REVIEW" });
      expect(steps(service, from)).toEqual([]);
      expect(stateOf(f)).toEqual(before);
      // Data-model §2: a refused validation consumes no token, so the reviewed state makes the same token valid again.
      if (change === "target") git(f, ["update-ref", TARGET, f.oids.target!]);
      else git(f, ["checkout", "--", "a.txt"]);
      expect(outcome(await service.response(sendRun(service, r, rv.workbenchToken)))).toEqual(SUCCEEDED);
    });
  }
  // Contract §5 "Approval lifetime": a token older than 60 s gives APPROVAL_EXPIRED, and no step starts.
  const f = build("switch-clean");
  let clock = 0;
  await withSync("t021-expired", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, switchTo("keep"));
    clock += 60_001;
    const from = service.runner.calls.length;
    expect(outcome(await service.response(sendRun(service, r, rv.workbenchToken)))).toEqual({ state: "rejected", code: "APPROVAL_EXPIRED" });
    expect(service.runner.calls.length).toBe(from);
  }, { approvalClock: () => clock });
}, TIMEOUT_MS);

caseTest(TASK, "contract Δ3 common refusals: a merge in progress gives OPERATION_IN_PROGRESS, and an unmerged entry without a marker gives CONFLICTED with the count; no step starts", SHELL, async () => {
  const merging = build("conflict-merge");
  await withSync("t021-in-progress", async (service) => {
    const r = await open(service, merging.repo);
    expect(refusalOf(await review(service, r, switchTo("keep", { ref: "refs/heads/topic" })))).toEqual({ state: "failed", code: "OPERATION_IN_PROGRESS", result: undefined });
    expect(steps(service)).toEqual([]);
  });
  const f = build("switch-conflict");
  await withSync("t021-conflicted", async (service) => {
    const r = await open(service, f.repo);
    expect(outcome(await run(service, r, switchTo("stash")))).toEqual(WITH_EFFECTS);
    const from = service.runner.calls.length;
    expect(refusalOf(await review(service, r, switchTo("keep", { ref: "refs/heads/main" })))).toEqual({ state: "failed", code: "CONFLICTED", result: { unmerged: 1 } });
    expect(steps(service, from)).toEqual([]);
  });
}, TIMEOUT_MS);

caseTest(TASK, "contract Δ8: Cancel at each step of Stash and reapply starts no later step, and the result states the observed HEAD and stash", SHELL, async () => {
  const cases = [
    { at: ["stash", "push"], state: { state: "canceled", code: "CANCELED" }, head: "refs/heads/main", stash: null, later: [] },
    { at: ["checkout"], state: WITH_EFFECTS, head: "refs/heads/main", stash: "kept-failed-checkout", later: ["stash apply", "stash drop"] },
    { at: ["stash", "apply"], state: WITH_EFFECTS, head: TARGET, stash: "kept-failed-apply", later: ["stash drop"] },
    { at: ["stash", "drop"], state: WITH_EFFECTS, head: TARGET, stash: "kept-not-found", later: [] },
  ];
  for (const c of cases) {
    const f = build("switch-dirty");
    await withSync(`t021-cancel-${c.at.join("-")}`, async (service) => {
      const r = await open(service, f.repo);
      const rv = await reviewed(service, r, switchTo("stash"));
      const release = service.runner.holdStart((call) => isStep(call, ...c.at));
      const requestId = sendRun(service, r, rv.workbenchToken);
      const operationId = await service.operationId(requestId);
      await until(() => service.runner.calls.some((call) => call.operationId === operationId && isStep(call, ...c.at)), `held ${c.at.join(" ")}`);
      await service.cancel(operationId);
      release();
      const response = await service.response<SwitchResult>(requestId);
      expect({ at: c.at, ...outcome(response) }).toEqual({ at: c.at, ...c.state });
      const head = { state: "branch", target: c.head, oid: oid(f, "HEAD") };
      expect(response.result!.head).toEqual(head);
      expect(c.head).toBe(stateOf(f).head);
      expect(response.result!.stash).toEqual(c.stash === null ? null : { oid: oid(f, "refs/stash"), state: c.stash });
      const ran = subcommands(service);
      for (const later of c.later) expect({ at: c.at, later, ran: ran.includes(later) }).toEqual({ at: c.at, later, ran: false });
    });
  }
}, TIMEOUT_MS);

caseTest(TASK, "git-status(1): with status.showStash=true the `# stash` header is no tracked change, so a clean Keep switch reviews and runs as Git's own checkout", SHELL, async () => {
  const f = build("switch-clean");
  const o = build("switch-clean");
  for (const x of [f, o]) {
    git(x, ["config", "status.showStash", "true"]);
    put(x, "b.txt", "b stashed\n");
    git(x, ["stash", "push", "-q"]);
  }
  expect(git(f, ["status", "--porcelain=v2", "-z", "--untracked-files=no", "--ignore-submodules=dirty"])).toBe("# stash 1\0");
  await withSync("t021-show-stash", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, switchTo("keep"));
    expect(rv.plan.trackedChanges).toBe(0);
    expect(outcome(await service.response<SwitchResult>(sendRun(service, r, rv.workbenchToken)))).toEqual(SUCCEEDED);
  });
  git(o, ["checkout", "--no-guess", "--no-recurse-submodules", "target", "--"]);
  expect(stateOf(f)).toEqual(stateOf(o));
}, TIMEOUT_MS);

// T183: a drop of stash@{1} keeps `refs/stash`, so only the `# stash <n>` header of the status read changes.
caseTest("T183", "git-status(1) and gitcli(7): with status.showStash=true, a drop of stash@{1} by another writer between the review and the run gives no STALE_REVIEW, and the run equals Git's own checkout", SHELL, async () => {
  const f = build("switch-clean");
  const o = build("switch-clean");
  for (const x of [f, o]) {
    git(x, ["config", "status.showStash", "true"]);
    for (const n of [1, 2]) {
      put(x, "b.txt", `b stashed ${n}\n`);
      git(x, ["stash", "push", "-q"]);
    }
  }
  const status = (...args: string[]) => git(f, ["status", "--porcelain=v2", "-z", "--untracked-files=no", "--ignore-submodules=dirty", ...args]);
  expect([status(), status("--no-show-stash")]).toEqual(["# stash 2\0", ""]);
  await withSync("t183-drop-stash", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, switchTo("keep"));
    const top = oid(f, "refs/stash");
    git(f, ["stash", "drop", "-q", "stash@{1}"]);
    expect([oid(f, "refs/stash"), status(), status("--no-show-stash")]).toEqual([top, "# stash 1\0", ""]);
    const from = service.runner.calls.length;
    expect(outcome(await service.response<SwitchResult>(sendRun(service, r, rv.workbenchToken)))).toEqual(SUCCEEDED);
    expect(steps(service, from)).toEqual([["--no-lazy-fetch", "checkout", "--no-guess", "--no-recurse-submodules", "--no-overwrite-ignore", "target", "--"]]);
  });
  git(o, ["stash", "drop", "-q", "stash@{1}"]);
  git(o, ["checkout", "--no-guess", "--no-recurse-submodules", "target", "--"]);
  expect(stateOf(f)).toEqual(stateOf(o));
}, TIMEOUT_MS);

// T034: one code for a vanished target ref. The exact refs listing decides, as for the merge and rebase source (contract Δ3).
caseTest("T034", "a missing switch, track, rename, or delete target gives UNKNOWN_TARGET before any token, and a target that vanishes after the review gives STALE_REVIEW and no step", SHELL, async () => {
  const f = build("switch-clean");
  await withSync("t034-vanished", async (service) => {
    const r = await open(service, f.repo);
    for (const payload of [
      switchTo("keep", { ref: "refs/heads/missing" }),
      switchTo("keep", { track: { ref: "refs/remotes/one/missing", name: "missing" } }),
      { action: "rename-branch", ref: "refs/heads/missing", name: "renamed" },
      { action: "delete-branch", ref: "refs/heads/missing" },
    ]) {
      const response = await review(service, r, payload);
      expect({ payload, ...outcome(response), result: response.result }).toEqual({ payload, state: "failed", code: "UNKNOWN_TARGET", result: undefined });
    }
    const rv = await reviewed(service, r, switchTo("keep"));
    git(f, ["update-ref", "-d", TARGET]);
    const from = service.runner.calls.length;
    expect(outcome(await service.response(sendRun(service, r, rv.workbenchToken)))).toEqual({ state: "failed", code: "STALE_REVIEW" });
    expect(steps(service, from)).toEqual([]);
  });
}, TIMEOUT_MS);

// T034 and plan.md D2: a workbench step takes the 003 stall notice. The remedy names the step command (feature 003 contract Δ3 "Remedies").
caseTest("T034", "a stalled checkout step reports stalled with the step command as its remedy, and the flag clears when the step ends", SHELL, async () => {
  const f = build("switch-clean");
  await withSync("t034-stall", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, switchTo("keep"));
    const checkout = (call: { arguments: readonly string[] }) => isStep(call, "checkout");
    service.runner.inject.stall = checkout;
    const release = service.runner.holdStart(checkout);
    const requestId = sendRun(service, r, rv.workbenchToken);
    const events = () => (service.progress as { requestId?: string; phase?: string; stalled?: boolean }[]).filter((p) => p.requestId === requestId);
    await until(() => events().some((p) => p.stalled === true), "stalled event");
    const view = (await service.getOperation(await service.operationId(requestId))).result as { stalled?: boolean; stallRemedy?: { command?: string; text: string } };
    expect({ stalled: view.stalled, text: view.stallRemedy?.text }).toEqual({ stalled: true, text: "This command runs the step in a terminal, where Git and SSH can ask for input. Then use the action again." });
    expect(view.stallRemedy?.command).toMatch(/^& '.+' --no-lazy-fetch -C '.+' 'checkout' '--no-guess' '--no-recurse-submodules' '--no-overwrite-ignore' 'target' '--'$/);
    release();
    expect(outcome(await service.response(requestId))).toEqual(SUCCEEDED);
    expect(events().filter((p) => p.phase === "switch-checkout").map((p) => p.stalled)).toEqual([false, true, false]);
  });
}, TIMEOUT_MS);

// T034: a switch target that names an annotated tag binds its peeled commit (git-for-each-ref(1) `*` fields, gitrevisions(7) `^{commit}`).
caseTest("T034", "a track target and a detach target that name an annotated tag switch to its peeled commit as Git's own checkout does, and a target that peels to no commit gives UNKNOWN_TARGET", SHELL, async () => {
  // `git update-ref` refuses a non-commit value under refs/heads/ ("trying to write non-commit object"), so the tag value sits under refs/remotes/.
  const prepare = (x: WbFixture) => {
    git(x, ["tag", "-a", "-m", "annotated", "anno", "target"]);
    git(x, ["update-ref", "refs/remotes/one/anno", "refs/tags/anno"]);
    git(x, ["update-ref", "refs/remotes/one/tree", "target^{tree}"]);
  };
  const f = build("switch-clean");
  const o = build("switch-clean");
  prepare(f);
  prepare(o);
  const commit = oid(f, "target");
  const tag = oid(f, "refs/tags/anno");
  expect(tag).not.toBe(commit);
  await withSync("t034-peel", async (service) => {
    const r = await open(service, f.repo);
    for (const target of [{ track: { ref: "refs/remotes/one/tree", name: "tree" } }, { detach: oid(f, "target^{tree}") }]) {
      const response = await review(service, r, switchTo("keep", target));
      expect({ target, ...outcome(response) }).toEqual({ target, state: "failed", code: "UNKNOWN_TARGET" });
    }
    const tracked = await run(service, r, switchTo("keep", { track: { ref: "refs/remotes/one/anno", name: "anno" } }));
    expect({ ...outcome(tracked), head: tracked.result!.head }).toEqual({ ...SUCCEEDED, head: { state: "branch", target: "refs/heads/anno", oid: commit } });
    const detached = await run(service, r, switchTo("keep", { detach: tag }));
    expect({ ...outcome(detached), head: detached.result!.head }).toEqual({ ...SUCCEEDED, head: { state: "detached", oid: commit } });
  });
  git(o, ["checkout", "-q", "--no-guess", "-b", "anno", "--track=direct", "refs/remotes/one/anno", "--"]);
  const branch = (x: WbFixture) => ({ anno: oid(x, "refs/heads/anno"), config: git(x, ["config", "--get-regexp", "^branch\\.anno\\."]) });
  expect(branch(f)).toEqual(branch(o));
  expect(branch(f).anno).toBe(commit);
}, TIMEOUT_MS);

// ---- Feature 010 plan.md D2: Check out this commit (T023) ----
// The payload is `{ detach: <oid> }`. The oracle is the 004 SC-001 oracle: a second build with Git's own commands.
// Control: send a branch target in place of `detach`; the detached-HEAD assertion must fail.

const detach = (f: WbFixture, choice: string) => switchTo(choice, { detach: f.oids.target! });
const DETACH = (oid: string) => ["checkout", "-q", "--no-recurse-submodules", "--detach", oid, "--"];

caseTest("T023", "010 FR-020 and SC-005: Check out this commit on a clean tree and with Keep, Stash, and Discard on a dirty tree gives a detached HEAD and equals Git's own commands on a copy", SHELL, async () => {
  for (const [fixture, choice] of [["switch-clean", "keep"], ["switch-dirty", "keep"], ["switch-dirty", "stash"], ["switch-dirty", "discard"]] as const) {
    const f = build(fixture);
    const o = build(fixture);
    const target = f.oids.target!;
    const message = `Arbareto: switch to ${target}`;
    const oracle: Record<string, string[][]> = {
      keep: [DETACH(target)],
      stash: [["stash", "push", "--quiet", "-m", message], DETACH(target), ["stash", "apply", "--index"], ["stash", "drop", "--quiet"]],
      discard: [["stash", "push", "--quiet", "-m", message], DETACH(target), ["stash", "drop", "--quiet"]],
    };
    await withSync(`t023-${fixture}-${choice}`, async (service) => {
      const r = await open(service, f.repo);
      const rv = await reviewed(service, r, detach(f, choice));
      expect({ fixture, choice, plan: rv.plan }).toEqual({ fixture, choice, plan: { target: { detach: target }, trackedChanges: fixture === "switch-clean" ? 0 : 4, trackedDigest: expect.any(String), unreachable: null, heldBy: null, choice, inTheWay: null } });
      const from = service.runner.calls.length;
      const response = await service.response<SwitchResult>(sendRun(service, r, rv.workbenchToken));
      expect({ fixture, choice, ...outcome(response), head: response.result!.head }).toEqual({ fixture, choice, ...SUCCEEDED, head: { state: "detached", oid: target } });
      expect({ fixture, choice, checkout: steps(service, from).filter((a) => a[1] === "checkout") }).toEqual({ fixture, choice, checkout: [["--no-lazy-fetch", "checkout", "--no-recurse-submodules", "--no-overwrite-ignore", "--detach", `${target}^{commit}`, "--"]] });
    });
    for (const args of oracle[choice]!) git(o, args);
    expect({ fixture, choice, state: stateOf(f) }).toEqual({ fixture, choice, state: stateOf(o) });
    expect(stateOf(f).head).toBe("");
  }
}, TIMEOUT_MS);

caseTest("T023", "010 FR-020: from a detached commit that no ref holds the plan names it; an untracked file in the way refuses Discard with UNTRACKED_IN_WAY, and Keep fails as Git's own checkout; every untracked byte stays", SHELL, async () => {
  const f = build("switch-clean");
  const unreachable = git(f, ["commit-tree", "-p", f.oids.base!, "-m", "unreachable", `${f.oids.base}^{tree}`]).trim();
  git(f, ["checkout", "-q", "--detach", unreachable]);
  await withSync("t023-unreachable", async (service) => {
    const r = await open(service, f.repo);
    expect((await reviewed(service, r, detach(f, "keep"))).plan.unreachable).toBe(unreachable);
  });
  const u = build("switch-untracked");
  const o = build("switch-untracked");
  for (const x of [u, o]) put(x, "b.txt", "b changed\n");
  const before = stateOf(u);
  await withSync("t023-in-the-way", async (service) => {
    const r = await open(service, u.repo);
    const from = service.runner.calls.length;
    expect(refusalOf(await review(service, r, detach(u, "discard")))).toEqual({ state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths: ["new.txt"], more: 0 } });
    expect(steps(service, from)).toEqual([]);
    const keep = await run(service, r, detach(u, "keep"));
    expect({ ...outcome(keep), head: keep.result!.head }).toEqual({ state: "failed", code: "GIT_FAILED", head: { state: "branch", target: "refs/heads/main", oid: u.oids.base } });
  });
  expect(wb(repoOf(o), DETACH(u.oids.target!), { allowExit: [1] }).exitCode).toBe(1);
  expect(stateOf(u)).toEqual(before);
  expect(stateOf(u)).toEqual(stateOf(o));
  expect(readFileSync(join(u.repo, "new.txt"), "utf8")).toBe("new local\n");
}, TIMEOUT_MS);

caseTest("T023", "010 SC-007: the hooks of a detached checkout run only after the workbench approval, with the event set of research.md R2 P3b and the log of Git's own checkout on a copy", SHELL, async () => {
  const f = build("switch-clean");
  const o = build("switch-clean");
  const [log, oracleLog] = [join(f.root, "hooks.log"), join(o.root, "hooks-oracle.log")];
  logHooks(join(f.repo, ".git", "hooks"), log);
  logHooks(join(o.repo, ".git", "hooks"), oracleLog);
  await withSync("t023-hooks", async (service) => {
    const r = await service.register(native(f.repo));
    expect((await service.readTrust(r.repositoryId)).result!.approvalRequired.workbench).toBe(true);
    expect(refusalOf(await review(service, r, detach(f, "keep")))).toEqual({ state: "failed", code: "TRUST_REQUIRED", result: { trustGate: "repository" } });
    expect({ steps: steps(service), log: existsSync(log) }).toEqual({ steps: [], log: false });
    expect((await service.approveTrust(r.repositoryId, "switch")).state).toBe("succeeded");
    const response = await run(service, r, detach(f, "keep"));
    expect({ ...outcome(response), head: response.result!.head }).toEqual({ ...SUCCEEDED, head: { state: "detached", oid: f.oids.target! } });
  });
  git(o, DETACH(o.oids.target!));
  expect(hookEvents(log)).toEqual(["post-checkout", "post-index-change", "reference-transaction"]);
  expect(readFileSync(log, "utf8")).toBe(readFileSync(oracleLog, "utf8"));
  expect(stateOf(f)).toEqual(stateOf(o));
}, TIMEOUT_MS);

// T399, 001 contract §5 "Deadline outcomes": a reconciliation read at its deadline closes the operation Job, so the sibling read ends with `exitCode` null and no `deadline`.
// 001 contract §8: a reconciliation read deadline gives `unknown`, and the session log cause is DEADLINE (§9).
caseTest("T399", "T399: a switch reconciliation gives unknown with the cause DEADLINE when the tracked status read expires and the Job close ends the refs listing first", SHELL, async () => {
  const f = build("switch-clean");
  await withSync("t399-switch", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, switchTo("keep"));
    const isArgs = (args: readonly string[]) => (call: { arguments: readonly string[] }) => call.arguments.length === args.length && call.arguments.every((a, i) => a === args[i]);
    // Only a read after the checkout step matches, so the reads before the step stay out.
    const afterStep = (match: (call: { arguments: readonly string[] }) => boolean) => (call: { operationId: string; arguments: readonly string[] }) =>
      match(call) && service.runner.calls.some((c) => c.operationId === call.operationId && c.environmentPolicy === "integrate");
    const [status, refs] = [isArgs(trackedStatusArgs()), isArgs(syncRefsArgs())];
    const from = service.runner.calls.length;
    const release = siblingDeadline(service, afterStep(status), afterStep(refs));
    const response = await service.response<SwitchResult>(sendRun(service, r, rv.workbenchToken)).finally(release);
    const own = service.runner.calls.slice(from).filter((c) => c.operationId === response.operationId);
    const reconciliation = own.slice(own.findIndex((c) => c.environmentPolicy === "integrate") + 1);
    const exits = [reconciliation.find(status), reconciliation.find(refs)].map(endOf);
    const entry = service.log().find((e) => (e as { operationId?: string }).operationId === response.operationId) as { cause?: string } | undefined;
    console.log(`OBSERVATION T399: switch exits=${exits.join(",")} state=${response.state} code=${response.code} cause=${entry?.cause}`);
    expect({ exits, ...outcome(response), cause: entry?.cause, steps: subcommands(service, from) }).toEqual({ exits: ["deadline", "closed"], state: "unknown", code: "STATE_UNKNOWN", cause: "DEADLINE", steps: ["checkout"] });
  });
}, 120_000);
