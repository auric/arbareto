// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T044: Cancel, a deadline, and a failed read at each point of the stash runs and of the plan.md D6 read wave (plan.md D6, D7, D8, D12, data-model §9, §11, FR-030).
// Seams: `holdStart` on one call (pattern `tests/git/switch.test.ts:632`), `stashCheckpoint`, `inject.exit`, and `siblingDeadline`. Fresh Git reads decide every expectation, never message text.

import { describe, expect } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { RunWorkbenchResult } from "../../src/contracts/envelope";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { git, gitPathOf, gitText, until, withService } from "./hunk-harness";
import { caseTest, siblingDeadline, type Capability, type RegistrationResult, type Service, type ServiceResponse } from "./service-harness";
import { approved, committed, copyOf, outcome, refusal, review, reviewed, stashOids, stateOf, steps, WITH_EFFECTS } from "./stash-harness";

for (const module of ["stash", "workbench-review", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T044";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 300_000;
const CANCELED = { state: "canceled", code: "CANCELED" };
const GIT_FAILED = { state: "failed", code: "GIT_FAILED" };
const PUSH = { action: "stash-push", message: null, includeUntracked: false, keepIndex: false, staged: false };
const APPLY = (stash: string) => ({ action: "stash-apply", stash, restoreIndex: true });
const POP = (stash: string) => ({ action: "stash-pop", stash, restoreIndex: true });
const DROP = (stash: string) => ({ action: "stash-drop", stash });
const NAME = "nb";
const BRANCH = (stash: string) => ({ action: "stash-branch", stash, name: NAME });
// Plan.md D6 and D7 step argv. git(1) `-c` sets a value for this command only.
const applyArgs = (oid: string) => ["--no-lazy-fetch", "--no-replace-objects", "-c", "submodule.recurse=false", "stash", "apply", "--quiet", "--index", oid];
const checkoutArgs = (start: string) => ["--no-lazy-fetch", "--no-replace-objects", "checkout", "--no-recurse-submodules", "-b", NAME, start, "--"];

type Call = { operationId: string; arguments: readonly string[] };
const has = (call: Call, ...words: string[]) => call.arguments.join("\0").includes(words.join("\0"));
const isPush = (c: Call) => has(c, "stash", "push");
const isApply = (c: Call) => has(c, "stash", "apply");
const isDrop = (c: Call) => has(c, "stash", "drop");
const isCheckout = (c: Call) => has(c, "checkout", "--no-recurse-submodules", "-b");
const isReflogRead = (c: Call) => has(c, "log", "-g");
// Plan.md D6 step 7 argv (`stashApplyStatusArgs`).
const isApplyStatus = (c: Call) => has(c, "status", "--porcelain=v2", "-z", "--no-show-stash", "--untracked-files=all", "--ignore-submodules=dirty");
const isUntrackedListing = (c: Call) => has(c, "ls-tree", "-r", "-z", "--full-tree");

interface StashRun {
  action: string;
  head?: unknown;
  stash: { oid: string; state: string };
  changed: { count: number; paths: string[] };
  removed?: { oid: string; command: string | null }[];
}

const write = (repo: string, path: string, text: string) => {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
};
const lockOf = (repo: string) => existsSync(gitPathOf(repo, "index.lock"));
const symbolic = (repo: string) => gitText(repo, ["symbolic-ref", "-q", "HEAD"], { allowExit: [0, 1] }).trim();
const full = (repo: string) => ({ ...stateOf(repo), symbolic: symbolic(repo), refs: gitText(repo, ["for-each-ref", "--format=%(refname) %(objectname)"]) });

let builds = 0;
// H holds `f.txt` and `t.txt`. The entry W stores a change of `t.txt` and the untracked file `u.txt`, so parent 3 exists.
function withEntry(name: string, older = false): { repo: string; w: string; h: string } {
  const repo = committed(`${name}-${++builds}`, { "f.txt": "f\n", "t.txt": "t\n" });
  if (older) {
    write(repo, "f.txt", "older\n");
    git(repo, ["stash", "push", "--quiet", "-m", "older"]);
  }
  write(repo, "t.txt", "t stash\n");
  write(repo, "u.txt", "u\n");
  git(repo, ["stash", "push", "--quiet", "--include-untracked", "-m", "entry"]);
  return { repo, w: stashOids(repo)[0]!, h: gitText(repo, ["rev-parse", "HEAD"]).trim() };
}

// A copy with a fresh index stat cache, so Git reads the same facts as in the original.
function copy(repo: string): string {
  const c = copyOf(repo);
  git(c, ["update-index", "-q", "--refresh"], { allowExit: [0, 1] });
  return c;
}

// Matches only the `n`th distinct call that `match` accepts. The double checks the same call object more than once.
function nth(match: (call: Call) => boolean, n = 1) {
  const seen = new Set<Call>();
  let target: Call | null = null;
  return {
    match: (call: Call) => {
      if (target !== null) return call === target;
      if (!match(call)) return false;
      seen.add(call);
      if (seen.size === n) target = call;
      return target === call;
    },
    held: () => target,
  };
}

// The calls of operations that start after this point. Only the next run starts then.
function later(service: Service): (call: Call) => boolean {
  const known = new Set(service.runner.calls.map((c) => c.operationId));
  return (call) => !known.has(call.operationId);
}

const sendRun = (service: Service, r: RegistrationResult, token: string) => service.send("runWorkbench", { workbenchToken: token, start: true }, { repositoryId: r.repositoryId });

// Every run result must parse as the contract result (as `stash-harness.ts` `run`).
// `bare`: a stop of the run observation ends the run before any step with no result (contract Δ8, 004 contract Δ3 `runWorkbench` step 2).
async function ended(service: Service, requestId: string, bare = false): Promise<ServiceResponse<StashRun>> {
  const response = await service.response<StashRun>(requestId);
  if (bare) expect(response.result).toBeUndefined();
  else expect(RunWorkbenchResult.safeParse(response.result).success).toBe(true);
  return response;
}

// Starts the run and holds the `n`th call of the run that `match` accepts. `between` runs while the call waits, then the call goes on.
async function heldRun(service: Service, r: RegistrationResult, token: string, match: (call: Call) => boolean, n: number, between: (operationId: string) => Promise<unknown> | unknown, bare = false): Promise<ServiceResponse<StashRun>> {
  const fresh = later(service);
  const hold = nth((c) => fresh(c) && match(c), n);
  const release = service.runner.holdStart(hold.match);
  const requestId = sendRun(service, r, token);
  try {
    const operationId = await service.operationId(requestId);
    await until(() => hold.held() !== null, "held call");
    await between(operationId);
  } finally {
    release();
  }
  return ended(service, requestId, bare);
}

const cancel = (service: Service) => async (operationId: string) => expect((await service.cancel(operationId)).state).toBe("succeeded");

// The `n`th call of the next run that `match` accepts exits with `code` and starts no process. The returned function ends the seam.
function failNth(service: Service, match: (call: Call) => boolean, n: number, code = 128): { failed: () => boolean; end: () => void } {
  const fresh = later(service);
  const pick = nth((c) => fresh(c) && match(c), n);
  let args: readonly string[] | null = null;
  const release = service.runner.holdStart((c) => {
    if (args === null && pick.match(c)) args = c.arguments;
    return false;
  });
  service.runner.inject.exit = (c) => (args !== null && c.arguments === args ? code : undefined);
  return {
    failed: () => args !== null,
    end: () => {
      release();
      service.runner.inject.exit = undefined;
    },
  };
}

describe("Cancel before each step (T044, plan.md D12)", () => {
  // Plan.md D12: `r.step` after a Cancel starts no process. The held step is the first step of each action.
  // Data-model §11: "Apply or Pop: Cancel before the apply step --> kept-failed-apply".
  caseTest(TASK, "plan.md D12, FR-030 and data-model §11: Cancel while the first step of Push, Apply, Pop, and Drop waits gives canceled, starts no later step, and keeps every byte, the list, and no index.lock; Apply and Pop give kept-failed-apply", SHELL, () =>
    withService({ name: "t044-cancel-first" }, async (service) => {
      const kept = (w: string) => ({ oid: w, state: "kept-failed-apply" });
      const cases = [
        { name: "push", at: isPush, payload: () => PUSH, prepare: (repo: string) => write(repo, "f.txt", "local\n"), stash: () => undefined },
        { name: "apply", at: isApply, payload: (w: string) => APPLY(w), prepare: () => {}, stash: kept },
        { name: "pop", at: isApply, payload: (w: string) => POP(w), prepare: () => {}, stash: kept },
        { name: "drop", at: isDrop, payload: (w: string) => DROP(w), prepare: () => {}, stash: () => undefined },
      ];
      for (const c of cases) {
        const { repo, w } = withEntry(`t044-cancel-${c.name}`, true);
        c.prepare(repo);
        const before = stateOf(repo);
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, c.payload(w));
        const from = service.runner.calls.length;
        const response = await heldRun(service, r, rv.workbenchToken, c.at, 1, cancel(service));
        expect({ name: c.name, ...outcome(response), stash: response.result?.stash }).toEqual({ name: c.name, ...CANCELED, stash: c.stash(w) });
        // Pop: no drop step after the canceled apply.
        expect({ name: c.name, later: steps(service, from).filter((args) => !c.at({ operationId: "", arguments: args })) }).toEqual({ name: c.name, later: [] });
        expect({ name: c.name, state: stateOf(repo), lock: lockOf(repo) }).toEqual({ name: c.name, state: before, lock: false });
      }
    }),
    TIMEOUT_MS,
  );

  // Data-model §11: "Create branch: switch failed, or Cancel before the switch --> kept-failed-checkout".
  caseTest(TASK, "data-model §11: Cancel while the Create branch checkout waits gives canceled with kept-failed-checkout; no apply and no drop step starts; HEAD, the refs, every byte, and the list stay", SHELL, () =>
    withService({ name: "t044-cancel-checkout" }, async (service) => {
      const { repo, w } = withEntry("t044-cancel-checkout");
      const before = full(repo);
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, BRANCH(w));
      const from = service.runner.calls.length;
      const response = await heldRun(service, r, rv.workbenchToken, isCheckout, 1, cancel(service));
      expect({ ...outcome(response), stash: response.result?.stash }).toEqual({ ...CANCELED, stash: { oid: w, state: "kept-failed-checkout" } });
      expect(steps(service, from).filter((args) => !isCheckout({ operationId: "", arguments: args }))).toEqual([]);
      expect({ state: full(repo), lock: lockOf(repo) }).toEqual({ state: before, lock: false });
    }),
    TIMEOUT_MS,
  );

  // Data-model §9 Create branch "any step failed after the switch" and §11 "Cancel between the switch and the apply --> kept-failed-apply".
  caseTest(TASK, "data-model §9 and §11: Cancel while the Create branch apply waits gives failed-with-effects with kept-failed-apply; HEAD is the new branch at H; no drop step starts; the state equals the checkout alone on a copy", SHELL, () =>
    withService({ name: "t044-cancel-branch-apply" }, async (service) => {
      const { repo, w, h } = withEntry("t044-cancel-branch-apply");
      const c = copy(repo);
      git(c, checkoutArgs(h));
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, BRANCH(w));
      const from = service.runner.calls.length;
      const response = await heldRun(service, r, rv.workbenchToken, isApply, 1, cancel(service));
      expect({ ...outcome(response), head: response.result?.head, stash: response.result?.stash, removed: response.result?.removed }).toEqual({
        ...WITH_EFFECTS,
        head: { state: "branch", target: `refs/heads/${NAME}`, oid: h },
        stash: { oid: w, state: "kept-failed-apply" },
        removed: [],
      });
      expect(steps(service, from).filter((args) => isDrop({ operationId: "", arguments: args }))).toEqual([]);
      expect({ state: full(repo), lock: lockOf(repo) }).toEqual({ state: full(c), lock: false });
    }),
    TIMEOUT_MS,
  );
});

describe("Cancel before the drop (T044, plan.md D8, D12, data-model §9 (f))", () => {
  // Data-model §9 (f) and §11: "Cancel before the drop --> kept-not-found". The run reports the applied changes.
  caseTest(TASK, "plan.md D12 and data-model §9 (f): a Cancel at the before-drop seam of Pop and Create branch starts no drop, keeps the entry as kept-not-found, reports the applied changes, and equals the apply steps on a copy", SHELL, async () => {
    let atDrop: (() => Promise<unknown>) | null = null;
    let seams = 0;
    await withService(
      {
        name: "t044-cancel-seam",
        stashCheckpoint: async () => {
          seams++;
          await atDrop?.();
        },
      },
      async (service) => {
        for (const action of ["stash-pop", "stash-branch"] as const) {
          const { repo, w, h } = withEntry(`t044-seam-${action}`);
          const c = copy(repo);
          if (action === "stash-branch") git(c, checkoutArgs(h));
          git(c, applyArgs(w));
          const r = await approved(service, repo);
          const rv = await reviewed(service, r, action === "stash-pop" ? POP(w) : BRANCH(w));
          const from = service.runner.calls.length;
          seams = 0;
          const requestId = sendRun(service, r, rv.workbenchToken);
          const operationId = await service.operationId(requestId);
          atDrop = cancel(service).bind(null, operationId);
          const response = await ended(service, requestId);
          atDrop = null;
          expect({ action, seams, ...outcome(response), stash: response.result?.stash, removed: response.result?.removed, changed: response.result?.changed.count }).toEqual({
            action,
            seams: 1,
            ...WITH_EFFECTS,
            stash: { oid: w, state: "kept-not-found" },
            removed: [],
            changed: 2,
          });
          expect({ action, steps: steps(service, from) }).toEqual({ action, steps: action === "stash-pop" ? [applyArgs(w)] : [checkoutArgs(h), applyArgs(w)] });
          expect({ action, state: full(repo), lock: lockOf(repo) }).toEqual({ action, state: full(c), lock: false });
          expect({ action, list: stashOids(repo) }).toEqual({ action, list: [w] });
        }
      },
    );
  }, TIMEOUT_MS);

  // Plan.md D8 step 1: the second `log -g` read of the Pop run is the fresh list read before the drop.
  caseTest(TASK, "plan.md D8 step 1 and data-model §9 (f): a Cancel while the Pop list read before the drop waits starts no drop and keeps the entry as kept-not-found, as the apply on a copy", SHELL, () =>
    withService({ name: "t044-cancel-pop-read" }, async (service) => {
      const { repo, w } = withEntry("t044-cancel-pop-read");
      const c = copy(repo);
      git(c, applyArgs(w));
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, POP(w));
      const from = service.runner.calls.length;
      const response = await heldRun(service, r, rv.workbenchToken, isReflogRead, 2, cancel(service));
      expect({ ...outcome(response), stash: response.result?.stash, removed: response.result?.removed }).toEqual({ ...WITH_EFFECTS, stash: { oid: w, state: "kept-not-found" }, removed: [] });
      expect(steps(service, from)).toEqual([applyArgs(w)]);
      expect({ state: full(repo), lock: lockOf(repo) }).toEqual({ state: full(c), lock: false });
    }),
    TIMEOUT_MS,
  );
});

describe("Drop run, plan.md D8 step 1 (T044, T047 note)", () => {
  // The second `log -g` read of the Drop run is the D8 step 1 list read. The first one is the run observation.
  caseTest(TASK, "plan.md D8 step 1: another writer drops or stores the reviewed entry again while the Drop list read waits; the run gives STALE_REVIEW stash-changed and no step starts", SHELL, () =>
    withService({ name: "t044-drop-stale" }, async (service) => {
      const writers: [string, (repo: string, target: string) => void][] = [
        ["dropped", (repo) => git(repo, ["stash", "drop", "--quiet", "refs/stash@{1}"])],
        // Data-model §2: `stash store` of an entry below `stash@{0}` writes a second record of it.
        ["duplicate", (repo, target) => git(repo, ["stash", "store", "-m", "again", target])],
      ];
      for (const [name, writer] of writers) {
        const { repo, w: top } = withEntry(`t044-drop-${name}`, true);
        const target = stashOids(repo)[1]!;
        expect(target).not.toBe(top);
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, DROP(target));
        const from = service.runner.calls.length;
        let after: ReturnType<typeof stateOf> | null = null;
        const response = await heldRun(service, r, rv.workbenchToken, isReflogRead, 2, () => {
          writer(repo, target);
          after = stateOf(repo);
        });
        expect({ name, ...refusal(response) }).toEqual({ name, state: "failed", code: "STALE_REVIEW", result: { action: "stash-drop", reason: "stash-changed" } });
        expect({ name, steps: steps(service, from) }).toEqual({ name, steps: [] });
        expect({ name, state: stateOf(repo) } as object).toEqual({ name, state: after as unknown });
      }
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "plan.md D8 step 1 and D12: a Cancel while the Drop list read waits gives canceled; no step starts and the list stays", SHELL, () =>
    withService({ name: "t044-drop-cancel" }, async (service) => {
      const { repo, w } = withEntry("t044-drop-cancel", true);
      const before = stateOf(repo);
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, DROP(w));
      const from = service.runner.calls.length;
      const response = await heldRun(service, r, rv.workbenchToken, isReflogRead, 2, cancel(service));
      expect(outcome(response)).toEqual(CANCELED);
      expect(steps(service, from)).toEqual([]);
      expect({ state: stateOf(repo), lock: lockOf(repo) }).toEqual({ state: before, lock: false });
    }),
    TIMEOUT_MS,
  );

  // Plan.md D3 steps 1 and 2: a failed log read with an existing `refs/stash` gives GIT_FAILED.
  caseTest(TASK, "plan.md D3 and D8 step 1: a Drop list read before the step that exits 128 gives GIT_FAILED; no step starts and the list stays", SHELL, () =>
    withService({ name: "t044-drop-failed" }, async (service) => {
      const { repo, w } = withEntry("t044-drop-failed", true);
      const before = stateOf(repo);
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, DROP(w));
      const from = service.runner.calls.length;
      const seam = failNth(service, isReflogRead, 2);
      let response: ServiceResponse<StashRun>;
      try {
        response = await ended(service, sendRun(service, r, rv.workbenchToken));
      } finally {
        seam.end();
      }
      expect({ failed: seam.failed(), ...outcome(response) }).toEqual({ failed: true, ...GIT_FAILED });
      expect(steps(service, from)).toEqual([]);
      expect(stateOf(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );
});

describe("Apply run, the status read before the step (T044, plan.md D6 step 7)", () => {
  // The second D6 step 7 status read of the run is the read before the steps. The first one is the run observation.
  caseTest(TASK, "plan.md D6 step 1 and step 7: a tracked edit while the status read before the apply waits gives STALE_REVIEW stash-changed; no step starts and the edit stays", SHELL, () =>
    withService({ name: "t044-pre-stale" }, async (service) => {
      const { repo, w } = withEntry("t044-pre-stale");
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, APPLY(w));
      const from = service.runner.calls.length;
      let after: ReturnType<typeof stateOf> | null = null;
      const response = await heldRun(service, r, rv.workbenchToken, isApplyStatus, 2, () => {
        write(repo, "f.txt", "edit\n");
        after = stateOf(repo);
      });
      expect(refusal(response)).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "stash-apply", reason: "stash-changed" } });
      expect(steps(service, from)).toEqual([]);
      expect(stateOf(repo)).toEqual(after as unknown as ReturnType<typeof stateOf>);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "plan.md D12: a Cancel while the status read before the apply waits gives canceled; no step starts and every byte stays", SHELL, () =>
    withService({ name: "t044-pre-cancel" }, async (service) => {
      const { repo, w } = withEntry("t044-pre-cancel");
      const before = stateOf(repo);
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, POP(w));
      const from = service.runner.calls.length;
      const response = await heldRun(service, r, rv.workbenchToken, isApplyStatus, 2, cancel(service));
      expect(outcome(response)).toEqual(CANCELED);
      expect(steps(service, from)).toEqual([]);
      expect({ state: stateOf(repo), lock: lockOf(repo) }).toEqual({ state: before, lock: false });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "plan.md D6 step 7: a status read before the apply that exits 128 gives GIT_FAILED; no step starts and every byte stays", SHELL, () =>
    withService({ name: "t044-pre-failed" }, async (service) => {
      const { repo, w } = withEntry("t044-pre-failed");
      const before = stateOf(repo);
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, APPLY(w));
      const from = service.runner.calls.length;
      const seam = failNth(service, isApplyStatus, 2);
      let response: ServiceResponse<StashRun>;
      try {
        response = await ended(service, sendRun(service, r, rv.workbenchToken));
      } finally {
        seam.end();
      }
      expect({ failed: seam.failed(), ...outcome(response) }).toEqual({ failed: true, ...GIT_FAILED });
      expect(steps(service, from)).toEqual([]);
      expect(stateOf(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );
});

describe("the plan.md D6 read wave (T044, WP5 gap 2)", () => {
  // `applyFacts` runs the step 3c listings and the step 7 status read in one wave. The run observation runs the same wave.
  caseTest(TASK, "plan.md D12 and contract Δ8: a Cancel while the parent-3 listing of the run observation waits gives canceled with no result; no step starts and every byte stays", SHELL, () =>
    withService({ name: "t044-wave-cancel" }, async (service) => {
      const { repo, w } = withEntry("t044-wave-cancel");
      const before = stateOf(repo);
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, APPLY(w));
      const from = service.runner.calls.length;
      const response = await heldRun(service, r, rv.workbenchToken, isUntrackedListing, 1, cancel(service), true);
      expect(outcome(response)).toEqual(CANCELED);
      expect(steps(service, from)).toEqual([]);
      expect({ state: stateOf(repo), lock: lockOf(repo) }).toEqual({ state: before, lock: false });
    }),
    TIMEOUT_MS,
  );

  // 001 contract §5 "Deadline outcomes": the deadline closes the Job of the other reads, so DEADLINE decides, also over a read that comes first in the wave.
  caseTest(TASK, "001 contract §5: the step 7 status read of the wave at its deadline, with the L1 listing ended by the Job close, gives DEADLINE at the review; no step starts", SHELL, () =>
    withService({ name: "t044-wave-deadline" }, async (service) => {
      const { repo, w, h } = withEntry("t044-wave-deadline");
      const before = stateOf(repo);
      const r = await approved(service, repo);
      const isL1 = (c: Call) => has(c, "diff-tree", "-r", "-z", "--no-renames", "--raw", "--ignore-submodules=dirty", h, w);
      const from = service.runner.calls.length;
      const release = siblingDeadline(service, isApplyStatus, isL1);
      const response = await review(service, r, APPLY(w)).finally(release);
      const exits = service.runner.calls.slice(from).filter((c) => isApplyStatus(c) || isL1(c)).map(({ exit }) => exit?.deadline ?? (exit?.exitCode === null ? "closed" : String(exit?.exitCode)));
      console.log(`OBSERVATION T044: wave exits=${exits.join(",")} state=${response.state} code=${response.code}`);
      expect({ exits: exits.toSorted(), ...outcome(response) }).toEqual({ exits: ["closed", "deadline"], state: "failed", code: "DEADLINE" });
      expect(steps(service, from)).toEqual([]);
      expect(stateOf(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "plan.md D6 step 5: a parent-3 listing of the wave that exits 128 gives GIT_FAILED at the review; no step starts", SHELL, () =>
    withService({ name: "t044-wave-failed" }, async (service) => {
      const { repo, w } = withEntry("t044-wave-failed");
      const before = stateOf(repo);
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      let failed = 0;
      service.runner.inject.exit = (c) => (isUntrackedListing({ operationId: "", arguments: c.arguments }) ? (failed++, 128) : undefined);
      let response: ServiceResponse<unknown>;
      try {
        response = await review(service, r, APPLY(w));
      } finally {
        service.runner.inject.exit = undefined;
      }
      expect({ failed: failed > 0, ...outcome(response) }).toEqual({ failed: true, ...GIT_FAILED });
      expect(steps(service, from)).toEqual([]);
      expect(stateOf(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );
});
