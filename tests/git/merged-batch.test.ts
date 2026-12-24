// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T026: `reviewWorkbench` and `runWorkbench` with `delete-merged-branches` (plan.md D5, research.md R5, data-model §3, spec FR-030 to FR-039).
// The oracle is a second build of the same fixture with Git's own `update-ref -d` and `config --remove-section`.
// Progress control: emit the G34a frame before the steps of each branch; the moved and Cancel cases must fail.

import { expect } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { sha256 } from "./git-oracle";
import { caseTest, type RegistrationResult, type Service, type ServiceResponse } from "./service-harness";
import { gitExe, native, TIMEOUT_MS, until, withSync } from "./sync-harness";
import { buildWorkbench, repoOf, wb, type WbFixture } from "./workbench-fixtures";

for (const module of ["merged-branches", "branch-ops", "workbench-review", "session"]) {
  printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
}
useFixtureRoot();

const TASK = "T026";
const SHELL = ["shell-double"] as const;
const SUCCEEDED = { state: "succeeded", code: undefined };
const outcome = (r: { state: string; code?: string }) => ({ state: r.state, code: r.code });
const MAIN = "refs/heads/main";

interface Row {
  ref: string;
  oid: string;
  available: boolean;
  reason: string | null;
  worktree: string | null;
  checked: boolean;
  defaultOf: string | null;
}
interface Reviewed {
  action: string;
  plan: { target: string; targetOid: string; rows: Row[] };
  workbenchToken?: string;
}
interface BatchRun {
  action: string;
  deleted: string[];
  failed: { ref: string; reason: string } | null;
  untouched: string[];
}

let builds = 0;
// The `branches` fixture plus merged branches into `main`: `m1` (base, with a `branch.m1` section), `m2` and `m-wt` (second), and `m-def` (second, upstream `origin/main`).
// `refs/remotes/origin/HEAD` names `refs/remotes/origin/main`. Another worktree holds `m-wt`.
function build(): WbFixture {
  const f = buildWorkbench(gitExe(), "branches", `t026-merged-${++builds}`);
  git(f, ["branch", "m1", f.oids.base!]);
  git(f, ["branch", "m2", f.oids.second!]);
  git(f, ["branch", "m-wt", f.oids.second!]);
  git(f, ["branch", "m-def", f.oids.second!]);
  git(f, ["update-ref", "refs/remotes/origin/main", f.oids.main!]);
  git(f, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
  for (const [key, value] of [["branch.m-def.remote", "origin"], ["branch.m-def.merge", "refs/heads/main"], ["branch.m1.remote", "origin"], ["branch.m1.merge", "refs/heads/m1"]]) git(f, ["config", key!, value!]);
  git(f, ["worktree", "add", "-q", "--", join(f.root, "wt-merged"), "m-wt"]);
  return f;
}
const git = (f: WbFixture, args: string[], allowExit: number[] = [0]) => wb(repoOf(f), args, { allowExit }).stdout.toString("utf8");
const oid = (f: WbFixture, rev: string) => git(f, ["rev-parse", "--verify", "-q", rev]).trim();
const stateOf = (f: WbFixture) => ({ refs: git(f, ["for-each-ref", "--format=%(refname) %(objectname)"]), config: sha256(readFileSync(f.configs.local!)), head: git(f, ["symbolic-ref", "-q", "HEAD"]) });

const review = (service: Service, r: RegistrationResult, payload: object): Promise<ServiceResponse<unknown>> => service.request("reviewWorkbench", payload, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
const sendRun = (service: Service, r: RegistrationResult, token: string) => service.send("runWorkbench", { workbenchToken: token, start: true }, { repositoryId: r.repositoryId });
const steps = (service: Service, from = 0) => service.runner.calls.slice(from).filter((c) => c.environmentPolicy === "integrate").map((c) => [...c.arguments]);
const deleteOf = (ref: string) => (call: { arguments: readonly string[] }) => call.arguments[1] === "update-ref" && call.arguments.includes(ref);
// Plan.md D5 G34a: the counted frames of the batch phase.
const counted = (service: Service) => (service.progress as { phase?: string; counters?: Record<string, number> }[]).filter((p) => p.phase === "delete-merged-branches").map((p) => p.counters);

async function open(service: Service, dir: string): Promise<RegistrationResult> {
  const r = await service.register(native(dir));
  const trust = await service.readTrust(r.repositoryId);
  if (trust.result!.approvalRequired.workbench) expect((await service.approveTrust(r.repositoryId)).state).toBe("succeeded");
  return r;
}

async function reviewed(service: Service, r: RegistrationResult, payload: object): Promise<Reviewed> {
  const response = await review(service, r, payload);
  expect({ ...outcome(response), result: response.state === "succeeded" ? "result" : response.result }).toEqual({ ...SUCCEEDED, result: "result" });
  return response.result as Reviewed;
}

const BATCH = ["refs/heads/m1", "refs/heads/m2", "refs/heads/merged"];
const payload = (branches?: string[]) => ({ action: "delete-merged-branches", target: MAIN, ...(branches === undefined ? {} : { branches }) });

caseTest(TASK, "FR-031 and FR-032: the open review lists the merged branches without the current branch and the target; a worktree branch is unavailable and the default-branch row starts unchecked", SHELL, async () => {
  const f = build();
  const before = stateOf(f);
  await withSync("t026-open", async (service) => {
    const r = await open(service, f.repo);
    const from = service.runner.calls.length;
    const rv = await reviewed(service, r, payload());
    expect(rv.workbenchToken).toBeUndefined();
    const row = (name: string, extra: Partial<Row> = {}): Row => ({ ref: `refs/heads/${name}`, oid: oid(f, `refs/heads/${name}`), available: true, reason: null, worktree: null, checked: true, defaultOf: null, ...extra });
    expect(rv.plan).toEqual({
      target: MAIN,
      targetOid: f.oids.main!,
      rows: [
        row("m-def", { checked: false, defaultOf: "origin" }),
        row("m-wt", { available: false, reason: "other-worktree", worktree: expect.any(String) as unknown as string, checked: false }),
        row("m1"),
        row("m2"),
        row("merged"),
      ],
    });
    expect(steps(service, from)).toEqual([]);
  });
  expect(stateOf(f)).toEqual(before);
}, TIMEOUT_MS);

caseTest(TASK, "FR-035 and FR-036: Delete removes the checked branches in list order with their sections and equals Git's own steps on a copy", SHELL, async () => {
  const f = build();
  const o = build();
  await withSync("t026-delete", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, payload(BATCH));
    const from = service.runner.calls.length;
    const response = await service.response<BatchRun>(sendRun(service, r, rv.workbenchToken!));
    expect({ ...outcome(response), result: response.result }).toEqual({ ...SUCCEEDED, result: { action: "delete-merged-branches", deleted: BATCH, failed: null, untouched: [] } });
    expect(steps(service, from).map((a) => a.slice(1, 3).concat(a.slice(-2)))).toEqual([
      ["update-ref", "--no-deref", "refs/heads/m1", f.oids.base!],
      ["config", "--local", "--remove-section", "branch.m1"],
      ["update-ref", "--no-deref", "refs/heads/m2", f.oids.second!],
      ["update-ref", "--no-deref", "refs/heads/merged", f.oids.second!],
    ]);
    expect(counted(service)).toEqual([1, 2, 3].map((i) => ({ branchIndex: i, branchCount: 3 })));
  });
  for (const ref of BATCH) git(o, ["update-ref", "--no-deref", "-d", ref, oid(o, ref)]);
  git(o, ["config", "--local", "--remove-section", "branch.m1"]);
  expect(stateOf(f)).toEqual(stateOf(o));
}, TIMEOUT_MS);

caseTest(TASK, "FR-035: a target that is not HEAD and moved forward one commit after the review gives STALE_REVIEW before any delete", SHELL, async () => {
  const f = build();
  const target = "refs/heads/feature/a/b";
  await withSync("t026-target-moved", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, { ...payload(BATCH), target });
    // The new commit keeps HEAD and every listed row, so only the bound target object ID changes.
    const tip = oid(f, target);
    const forward = git(f, ["commit-tree", "-p", tip, "-m", "forward", `${tip}^{tree}`]).trim();
    git(f, ["update-ref", target, forward, tip]);
    const before = stateOf(f);
    const from = service.runner.calls.length;
    expect(outcome(await service.response(sendRun(service, r, rv.workbenchToken!)))).toEqual({ state: "failed", code: "STALE_REVIEW" });
    expect(steps(service, from)).toEqual([]);
    expect(stateOf(f)).toEqual(before);
  });
}, TIMEOUT_MS);

caseTest(TASK, "FR-035: a checked branch that gains an unmerged commit after the review gives STALE_REVIEW before any delete", SHELL, async () => {
  const f = build();
  await withSync("t026-branch-moved", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, payload(BATCH));
    // The target and HEAD stay. Only the checked branch `m2` leaves the merged rows.
    const tip = oid(f, "refs/heads/m2");
    const forward = git(f, ["commit-tree", "-p", tip, "-m", "unmerged", `${tip}^{tree}`]).trim();
    git(f, ["update-ref", "refs/heads/m2", forward, tip]);
    const before = stateOf(f);
    const from = service.runner.calls.length;
    expect(outcome(await service.response(sendRun(service, r, rv.workbenchToken!)))).toEqual({ state: "failed", code: "STALE_REVIEW" });
    expect(steps(service, from)).toEqual([]);
    expect(stateOf(f)).toEqual(before);
    expect(oid(f, "refs/heads/m2")).toBe(forward);
  });
}, TIMEOUT_MS);

caseTest(TASK, "FR-039: a section step that fails after its ref delete lists the branch as deleted and as failed", SHELL, async () => {
  const f = build();
  await withSync("t026-section-failed", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, payload(BATCH));
    // Git takes `config.lock` for the section step alone, so the `m1` ref delete runs and the section step fails.
    const lock = `${f.configs.local!}.lock`;
    writeFileSync(lock, "");
    let response: ServiceResponse<BatchRun>;
    try {
      response = await service.response<BatchRun>(sendRun(service, r, rv.workbenchToken!));
    } finally {
      rmSync(lock, { force: true });
    }
    expect({ ...outcome(response), result: { ...response.result!, outputTail: undefined } }).toEqual({
      state: "failed-with-effects",
      code: "FAILED_WITH_EFFECTS",
      result: { action: "delete-merged-branches", deleted: ["refs/heads/m1"], failed: { ref: "refs/heads/m1", reason: "step-failed" }, untouched: ["refs/heads/m2", "refs/heads/merged"], outputTail: undefined },
    });
    expect(git(f, ["config", "--local", "--get", "branch.m1.merge"]).trim()).toBe("refs/heads/m1");
  });
}, TIMEOUT_MS);

caseTest(TASK, "FR-036: a branch that moved during the run stops the batch; the outcome lists the deleted, the failed, and the untouched branches", SHELL, async () => {
  const f = build();
  await withSync("t026-moved", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, payload(BATCH));
    const held = deleteOf("refs/heads/m2");
    const release = service.runner.holdStart(held);
    const requestId = sendRun(service, r, rv.workbenchToken!);
    try {
      await until(() => service.runner.calls.some(held), "held m2 delete");
      git(f, ["update-ref", "refs/heads/m2", f.oids.base!]);
    } finally {
      release();
    }
    const response = await service.response<BatchRun>(requestId);
    expect({ ...outcome(response), result: { ...response.result!, outputTail: undefined } }).toEqual({
      state: "failed-with-effects",
      code: "FAILED_WITH_EFFECTS",
      result: { action: "delete-merged-branches", deleted: ["refs/heads/m1"], failed: { ref: "refs/heads/m2", reason: "moved" }, untouched: ["refs/heads/merged"], outputTail: undefined },
    });
    expect(oid(f, "refs/heads/m2")).toBe(f.oids.base!);
    expect(oid(f, "refs/heads/merged")).toBe(f.oids.second!);
    expect(counted(service)).toEqual([{ branchIndex: 1, branchCount: 3 }]);
  });
}, TIMEOUT_MS);

caseTest(TASK, "FR-039: Cancel stops the run after the current branch step; the fresh read gives the deleted and the untouched branches", SHELL, async () => {
  const f = build();
  await withSync("t026-cancel", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, payload(BATCH));
    const held = deleteOf("refs/heads/m2");
    const release = service.runner.holdStart(held);
    const requestId = sendRun(service, r, rv.workbenchToken!);
    try {
      await until(() => service.runner.calls.some(held), "held m2 delete");
      await service.cancel(await service.operationId(requestId));
    } finally {
      release();
    }
    const response = await service.response<BatchRun>(requestId);
    expect({ ...outcome(response), result: { ...response.result!, outputTail: undefined } }).toEqual({
      state: "failed-with-effects",
      code: "FAILED_WITH_EFFECTS",
      result: { action: "delete-merged-branches", deleted: ["refs/heads/m1"], failed: null, untouched: ["refs/heads/m2", "refs/heads/merged"], outputTail: undefined },
    });
    expect(steps(service).filter((a) => a[1] === "update-ref").map((a) => a.at(-2))).toEqual(["refs/heads/m1", "refs/heads/m2"]);
    expect(counted(service)).toEqual([{ branchIndex: 1, branchCount: 3 }]);
  });
}, TIMEOUT_MS);

caseTest(TASK, "plan.md D5: a checked branch that is no available row gives STALE_REVIEW at the review", SHELL, async () => {
  const f = build();
  await withSync("t026-unavailable", async (service) => {
    const r = await open(service, f.repo);
    for (const ref of ["refs/heads/m-wt", "refs/heads/unmerged"]) expect({ ref, ...outcome(await review(service, r, payload([ref]))) }).toEqual({ ref, state: "failed", code: "STALE_REVIEW" });
  });
}, TIMEOUT_MS);

caseTest(TASK, "FR-033: more than 1,000 merged branches refuse with limit", SHELL, async () => {
  const f = build();
  const input = Array.from({ length: 1000 }, (_, i) => `create refs/heads/bulk-${String(i).padStart(4, "0")} ${f.oids.base}\n`).join("");
  wb(repoOf(f), ["update-ref", "--stdin"], { input: Buffer.from(input) });
  await withSync("t026-limit", async (service) => {
    const r = await open(service, f.repo);
    const response = await review(service, r, payload());
    expect({ ...outcome(response), result: response.result }).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "limit" } });
  });
}, TIMEOUT_MS);

// Spec FR-038 and research.md R5: each delete runs `update-ref`, which runs the `reference-transaction` hook (githooks(5)). No step contacts a remote.
caseTest(TASK, "FR-038: the reference-transaction hook of a batch delete runs only after workbench approval and gets the delete line; before it the review refuses with TRUST_REQUIRED, runs no step, and the hook log stays empty", SHELL, async () => {
  const f = build();
  const ref = "refs/heads/m2";
  const tip = oid(f, ref);
  const log = join(f.root, "reference-transaction.log").replaceAll("\\", "/");
  const hooks = git(f, ["rev-parse", "--path-format=absolute", "--git-path", "hooks"]).trim();
  writeFileSync(join(hooks, "reference-transaction"), `#!/bin/sh\ncat >> '${log}'\necho "$1" >> '${log}'\n`, { mode: 0o755 });
  const before = stateOf(f);
  await withSync("t026-hook", async (service) => {
    const r = await service.register(native(f.repo));
    expect((await service.readTrust(r.repositoryId)).result!.approvalRequired.workbench).toBe(true);
    const from = service.runner.calls.length;
    for (const p of [payload(), payload([ref])]) {
      const refused = await review(service, r, p);
      expect({ ...outcome(refused), result: refused.result }).toEqual({ state: "failed", code: "TRUST_REQUIRED", result: { trustGate: "repository" } });
    }
    expect(steps(service, from)).toEqual([]);
    expect(existsSync(log)).toBe(false);
    expect(stateOf(f)).toEqual(before);
    expect((await service.approveTrust(r.repositoryId)).state).toBe("succeeded");
    const rv = await reviewed(service, r, payload([ref]));
    const response = await service.response<BatchRun>(sendRun(service, r, rv.workbenchToken!));
    expect({ ...outcome(response), deleted: response.result!.deleted }).toEqual({ ...SUCCEEDED, deleted: [ref] });
  });
  expect(readFileSync(log, "utf8")).toContain(`${tip} ${"0".repeat(tip.length)} ${ref}\ncommitted\n`);
}, TIMEOUT_MS);

// 100 more branches. `main` holds `bulk-000` to `bulk-059`. `bulk-060` to `bulk-099` are on the tip of `unmerged`.
function bulk(): WbFixture {
  const f = build();
  const input = Array.from({ length: 100 }, (_, i) => `create refs/heads/bulk-${String(i).padStart(3, "0")} ${i < 60 ? f.oids.base : f.oids.unmerged}\n`).join("");
  wb(repoOf(f), ["update-ref", "--stdin"], { input: Buffer.from(input) });
  return f;
}
const bulkRefs = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `refs/heads/bulk-${String(from + i).padStart(3, "0")}`);

caseTest(TASK, "FR-031 and FR-035: of 100 branches the review lists the 60 merged ones, as git branch --merged gives them; Delete removes these 60 in list order and keeps every other ref", SHELL, async () => {
  const f = bulk();
  await withSync("t026-bulk", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, payload());
    // git-branch(1) `--merged`: the oracle. The review leaves out the target, which is the current branch.
    const merged = git(f, ["branch", "--merged", "main", "--format=%(refname)"]).split("\n").filter((ref) => ref !== "" && ref !== MAIN);
    expect(rv.plan.rows.map((row) => row.ref)).toEqual(merged);
    const chosen = merged.filter((ref) => ref.startsWith("refs/heads/bulk-"));
    expect(chosen).toEqual(bulkRefs(0, 60));
    const before = stateOf(f);
    const run = await reviewed(service, r, payload(chosen));
    const response = await service.response<BatchRun>(sendRun(service, r, run.workbenchToken!));
    expect({ ...outcome(response), result: response.result }).toEqual({ ...SUCCEEDED, result: { action: "delete-merged-branches", deleted: chosen, failed: null, untouched: [] } });
    expect(stateOf(f)).toEqual({ ...before, refs: before.refs.split("\n").filter((line) => !chosen.includes(line.split(" ")[0]!)).join("\n") });
  });
}, TIMEOUT_MS);

caseTest(TASK, "FR-039: Cancel after branch 3 of 10 gives 3 deleted and 7 untouched branches from the fresh read, and claims no rollback", SHELL, async () => {
  const f = bulk();
  const chosen = bulkRefs(0, 10);
  await withSync("t026-cancel-ten", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, payload(chosen));
    const held = deleteOf(chosen[3]!);
    const release = service.runner.holdStart(held);
    const requestId = sendRun(service, r, rv.workbenchToken!);
    try {
      await until(() => service.runner.calls.some(held), "held delete of branch 4");
      await service.cancel(await service.operationId(requestId));
    } finally {
      release();
    }
    const response = await service.response<BatchRun>(requestId);
    expect({ ...outcome(response), result: { ...response.result!, outputTail: undefined } }).toEqual({
      state: "failed-with-effects",
      code: "FAILED_WITH_EFFECTS",
      result: { action: "delete-merged-branches", deleted: chosen.slice(0, 3), failed: null, untouched: chosen.slice(3), outputTail: undefined },
    });
    expect(git(f, ["for-each-ref", "--format=%(refname)", ...chosen]).trim().split("\n")).toEqual(chosen.slice(3));
  });
}, TIMEOUT_MS);

caseTest(TASK, "FR-037: a branch that main holds only by a squash merge is not listed, and a checked squash-merged branch gives STALE_REVIEW", SHELL, async () => {
  const f = build();
  const ref = "refs/heads/feature/a/b";
  git(f, ["merge", "-q", "--squash", ref]);
  git(f, ["commit", "-q", "-m", "squash"]);
  // The oracle: `main` has the content of the branch and does not hold its commit.
  expect(git(f, ["diff", "--name-only", ref, MAIN])).toBe("");
  wb(repoOf(f), ["merge-base", "--is-ancestor", ref, MAIN], { allowExit: [1] });
  await withSync("t026-squash", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, payload());
    expect(rv.plan.rows.map((row) => row.ref)).toEqual(["m-def", "m-wt", "m1", "m2", "merged"].map((name) => `refs/heads/${name}`));
    expect(outcome(await review(service, r, payload([ref])))).toEqual({ state: "failed", code: "STALE_REVIEW" });
  });
}, TIMEOUT_MS);

caseTest(TASK, "FR-032: without refs/remotes/origin/HEAD the row with the upstream origin/main starts checked and names no default branch", SHELL, async () => {
  const f = build();
  git(f, ["symbolic-ref", "-d", "refs/remotes/origin/HEAD"]);
  await withSync("t026-no-default", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, payload());
    expect(rv.plan.rows.find((row) => row.ref === "refs/heads/m-def")).toEqual({ ref: "refs/heads/m-def", oid: f.oids.second!, available: true, reason: null, worktree: null, checked: true, defaultOf: null });
  });
}, TIMEOUT_MS);
