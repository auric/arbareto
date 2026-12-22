// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T044: Cancel, a deadline, and a failed read at each point of the stash runs and of the plan.md D6 read wave (plan.md D6, D7, D8, D12, data-model §9, §11, FR-030).
// Seams: `holdStart` on one call (pattern `tests/git/switch.test.ts:632`), `stashCheckpoint`, `inject.exit`, and `siblingDeadline`. Fresh Git reads decide every expectation, never message text.

import { describe, expect } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { RunWorkbenchResult } from "../../src/contracts/envelope";
import { LOCKED_REMEDY } from "../../src/git-service/index-lock";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { git, gitPath, gitPathOf, gitText, until, withService } from "./hunk-harness";
import { caseTest, deadlineAfterExit, endOf, siblingDeadline, type Capability, type RegistrationResult, type Service, type ServiceResponse } from "./service-harness";
import { approved, committed, copyOf, outcome, refusal, review, reviewed, stashOids, stateOf, steps, WITH_EFFECTS } from "./stash-harness";

for (const module of ["stash", "workbench-review", "session", "sync-review"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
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
const checkoutArgs = (start: string) => ["--no-lazy-fetch", "--no-replace-objects", "checkout", "--no-recurse-submodules", "-b", NAME, `${start}^{commit}`, "--"];

type Call = { operationId: string; arguments: readonly string[] };
const has = (call: Call, ...words: string[]) => call.arguments.join("\0").includes(words.join("\0"));
const isPush = (c: Call) => has(c, "stash", "push");
const isApply = (c: Call) => has(c, "stash", "apply");
const isDrop = (c: Call) => has(c, "stash", "drop");
const isCheckout = (c: Call) => has(c, "checkout", "--no-recurse-submodules", "-b");
const isReflogRead = (c: Call) => has(c, "log", "-g");
// Plan.md D6 step 7 argv (`stashApplyStatusArgs`).
const isApplyStatus = (c: Call) => has(c, "status", "--porcelain=v2", "-z", "--no-show-stash", "--untracked-files=all", "--ignore-submodules=dirty");
// The general observation of a run (`sync-integrate.ts` `observe`). The run observation also reads HEAD and the index, and no refs listing.
const isRefsRead = (c: Call) => has(c, "for-each-ref", "--format=%(refname)%00%(objectname)%00%(symref)");
const isUntrackedListing = (c: Call) => has(c, "ls-tree", "-r", "-z", "--full-tree");

interface StashRun {
  action: string;
  head?: unknown;
  stash: { oid: string; state: string };
  changed: { count: number; paths: string[] };
  removed?: { oid: string; command: string | null; state?: string }[];
  reviewedRemoved?: boolean;
  locks?: unknown;
  outputTail?: string;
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

  // Contract Δ8 (T122): a Cancel or a deadline of a read right before the first step gives no result. The second index read and the second status read are these reads.
  const RUNS: [string, (stash: string) => object][] = [["pop", POP], ["apply", APPLY], ["branch", BRANCH]];

  caseTest(TASK, "plan.md D12 and contract Δ8: a Cancel while the index read or the status read before the first step of Pop, Apply, and Create branch waits gives canceled with no result; no step starts; HEAD, the refs, and every byte stay", SHELL, () =>
    withService({ name: "t044-pre-cancel" }, async (service) => {
      for (const [name, payload] of RUNS) {
        for (const at of [isIndexRead, isApplyStatus]) {
          const { repo, w } = withEntry("t044-pre-cancel");
          const before = full(repo);
          const r = await approved(service, repo);
          const rv = await reviewed(service, r, payload(w));
          const from = service.runner.calls.length;
          const response = await heldRun(service, r, rv.workbenchToken, at, 2, cancel(service), true);
          expect({ name, ...outcome(response) }).toEqual({ name, ...CANCELED });
          expect({ name, steps: steps(service, from) }).toEqual({ name, steps: [] });
          expect({ name, state: full(repo), lock: lockOf(repo) }).toEqual({ name, state: before, lock: false });
        }
      }
    }),
    TIMEOUT_MS,
  );

  caseTest("T122", "contract Δ8: the status read before the first step of Pop, Apply, and Create branch at its deadline gives DEADLINE with no result; no step starts; HEAD, the refs, and every byte stay", SHELL, () =>
    withService({ name: "t122-deadline" }, async (service) => {
      for (const [name, payload] of RUNS) {
        const { repo, w } = withEntry("t122-deadline");
        const before = full(repo);
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, payload(w));
        const from = service.runner.calls.length;
        const release = deadlineAfterExit(service, nth(isApplyStatus, 2).match, nth(isIndexRead, 2).match);
        const response = await ended(service, sendRun(service, r, rv.workbenchToken), true).finally(release);
        expect({ name, exits: service.runner.calls.slice(from).filter(isApplyStatus).map(endOf), ...outcome(response) }).toEqual({ name, exits: ["0", "deadline"], ...DEADLINE });
        expect({ name, steps: steps(service, from) }).toEqual({ name, steps: [] });
        expect({ name, state: full(repo), lock: lockOf(repo) }).toEqual({ name, state: before, lock: false });
      }
    }),
    TIMEOUT_MS,
  );

  // Plan.md D6 step 8: the status digest alone detects a file staged after the review, so no read can end after the status read.
  // Git's `stash apply --index` resets the index before it refuses. Control mutation (start the status read beside the read before it) turns this case red.
  caseTest("T122", "plan.md D6 step 8: a file staged and edited again while the read before the status read waits gives STALE_REVIEW for Pop, Apply, and Create branch with the staged state; no step starts, and the index keeps the staged version", SHELL, () =>
    withService({ name: "t122-staged" }, async (service) => {
      const lost: Record<string, unknown> = {};
      for (const [name, payload] of RUNS) {
        const repo = committed(`t122-staged-${name}-${++builds}`, { "f.txt": "f\n", "s.txt": "s\n", "t.txt": "t\n" });
        write(repo, "s.txt", "s staged\n");
        git(repo, ["add", "--", "s.txt"]);
        git(repo, ["stash", "push", "--quiet", "-m", "entry"]);
        const w = stashOids(repo)[0]!;
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, payload(w));
        const from = service.runner.calls.length;
        let after: ReturnType<typeof full> | null = null;
        // The last read before the status read: the refs listing of the Create branch frame, else the second index read.
        const [match, n] = name === "branch" ? [isRefsRead, 1] as const : [isIndexRead, 2] as const;
        const response = await heldRun(service, r, rv.workbenchToken, match, n, async (operationId) => {
          const own = service.runner.calls.filter((c) => c.operationId === operationId);
          await until(() => own.filter((c) => c.exit === undefined).length <= 1, "other reads");
          write(repo, "t.txt", "t staged\n");
          git(repo, ["add", "--", "t.txt"]);
          write(repo, "t.txt", "t edited\n");
          after = full(repo);
        });
        lost[name] = { ...refusal(response), steps: steps(service, from).length, staged: gitText(repo, ["show", ":t.txt"]), same: Bun.deepEquals(full(repo), after) };
      }
      const kept = (action: string) => ({ state: "failed", code: "STALE_REVIEW", result: { action, reason: "stash-changed" }, steps: 0, staged: "t staged\n", same: true });
      expect(lost).toEqual({ pop: kept("stash-pop"), apply: kept("stash-apply"), branch: kept("stash-branch") });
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
  // T103: the status read and the `log -g` read start together in wave A (plan.md D6).
  caseTest(TASK, "001 contract §5: the step 7 status read of wave A at its deadline, with the log -g read ended by the Job close, gives DEADLINE at the review; no step starts", SHELL, () =>
    withService({ name: "t044-wave-deadline" }, async (service) => {
      const { repo, w } = withEntry("t044-wave-deadline");
      const before = stateOf(repo);
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      const release = siblingDeadline(service, isApplyStatus, isReflogRead);
      const response = await review(service, r, APPLY(w)).finally(release);
      const exits = service.runner.calls.slice(from).filter((c) => isApplyStatus(c) || isReflogRead(c)).map(({ exit }) => exit?.deadline ?? (exit?.exitCode === null ? "closed" : String(exit?.exitCode)));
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

// Plan.md D4 wave reads of Push, and plan.md D6 wave B reads.
const isLockRead = (c: Call) => c.arguments.at(-1) === "refs/stash.lock" && c.arguments.includes("--git-path");
const isValueRead = (c: Call) => c.arguments.join("\0").endsWith("rev-parse\0--verify\0-q\0refs/stash");
const isStashCheck = (c: Call) => c.arguments.join("\0").endsWith("show-ref\0--exists\0refs/stash");
const isPushStatus = (c: Call) => has(c, "status", "--porcelain=v2") && !isApplyStatus(c);
const isPushListing = (c: Call) => has(c, "diff-index", "-R", "-z");
const isTreeRead = (c: Call) => has(c, "cat-file", "--batch-command", "-Z");
const isWalk = (c: Call) => has(c, "rev-list", "--objects", "--no-object-names", "--missing=print");
// `assumedArgs`. Without parent 3, only the Create branch in-the-way check runs it in wave B.
const isAssumedRead = (c: Call) => c.arguments.join("\0").endsWith("ls-files\0-z\0-v");
const isIndexRead = (c: Call) => c.arguments.join("\0").endsWith("ls-files\0--stage\0-z");
const isNameRead = (c: Call) => c.arguments.join("\0").endsWith(`show-ref\0--exists\0refs/heads/${NAME}`);
const DEADLINE = { state: "failed", code: "DEADLINE" };

// H holds `f.txt` and `t.txt`. The entry stores a change of `t.txt` and has no parent 3.
function withTrackedEntry(name: string): { repo: string; w: string; h: string } {
  const repo = committed(`${name}-${++builds}`, { "f.txt": "f\n", "t.txt": "t\n" });
  write(repo, "t.txt", "t stash\n");
  git(repo, ["stash", "push", "--quiet", "-m", "entry"]);
  return { repo, w: stashOids(repo)[0]!, h: gitText(repo, ["rev-parse", "HEAD"]).trim() };
}

// Cancels when the held read waits and every other read of the operation that `done` names has exited.
const cancelAfter = (service: Service, done: ((c: Call) => boolean)[]) => async (operationId: string) => {
  const own = () => service.runner.calls.filter((c) => c.operationId === operationId);
  await until(() => done.every((m) => own().some((c) => m(c) && c.exit !== undefined)), "wave reads");
  await cancel(service)(operationId);
};

describe("wave deadlines and Cancel (T102, T103)", () => {
  // 001 contract §5 "Deadline outcomes": a deadline closes the Job of the other reads, so it decides before the LOCKED check (plan.md D4).
  caseTest("T102", "plan.md D4 and 001 contract §5: refs/stash.lock plus the step 7 value read at its deadline gives DEADLINE, not LOCKED; the lock read exited before the deadline; no step starts and every byte stays", SHELL, () =>
    withService({ name: "t102-lock-deadline" }, async (service) => {
      const { repo } = withEntry("t102-lock-deadline");
      write(repo, "f.txt", "local\n");
      const r = await approved(service, repo);
      writeFileSync(gitPathOf(repo, "refs/stash.lock"), "");
      const before = stateOf(repo);
      const from = service.runner.calls.length;
      const release = deadlineAfterExit(service, isValueRead, isLockRead);
      const response = await review(service, r, PUSH).finally(release);
      const own = service.runner.calls.slice(from);
      const exits = [own.find(isLockRead), own.find(isValueRead)].map(endOf);
      expect({ exits, ...outcome(response) }).toEqual({ exits: ["0", "deadline"], ...DEADLINE });
      expect(steps(service, from)).toEqual([]);
      expect({ state: stateOf(repo), lock: lockOf(repo) }).toEqual({ state: before, lock: false });
    }),
    TIMEOUT_MS,
  );

  // The walk and the tree read run in one `objectsCheck` wave. The tree read that the Job close ends gives GIT_FAILED, so only the deadline-first rule gives DEADLINE.
  caseTest("T103", "plan.md D6 wave B and 001 contract §5: the step 3 walk at its deadline, with the tree read ended by the Job close, gives DEADLINE at the review; no step starts and every byte stays", SHELL, () =>
    withService({ name: "t103-walk-deadline" }, async (service) => {
      const { repo, w } = withEntry("t103-walk-deadline");
      const before = stateOf(repo);
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      const release = siblingDeadline(service, isWalk, isTreeRead);
      const response = await review(service, r, APPLY(w)).finally(release);
      const own = service.runner.calls.slice(from);
      console.log(`OBSERVATION T103: walk deadline ends=${own.map((c) => `${c.arguments.slice(3, 6).join(" ")}:${endOf(c)}`).join(", ")}`);
      expect({ exits: [own.find(isTreeRead), own.find(isWalk)].map(endOf), ...outcome(response) }).toEqual({ exits: ["closed", "deadline"], ...DEADLINE });
      expect(steps(service, from)).toEqual([]);
      expect(stateOf(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  // The checkout in-the-way check runs in wave B after `objectsCheck`, and Create branch checks its result last (plan.md D7).
  caseTest("T103", "plan.md D7 wave B and 001 contract §5: the ls-files -v read of the Create branch checkout in-the-way check at its deadline, with the tree read ended by the Job close, gives DEADLINE at the review; no step starts and every byte stays", SHELL, () =>
    withService({ name: "t103-way-deadline" }, async (service) => {
      const { repo, w } = withTrackedEntry("t103-way-deadline");
      const before = full(repo);
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      const release = siblingDeadline(service, isAssumedRead, isTreeRead);
      const response = await review(service, r, BRANCH(w)).finally(release);
      const own = service.runner.calls.slice(from);
      expect({ exits: [own.find(isTreeRead), own.find(isAssumedRead)].map(endOf), ...outcome(response) }).toEqual({ exits: ["closed", "deadline"], ...DEADLINE });
      expect(steps(service, from)).toEqual([]);
      expect(full(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  // Contract Δ8: a stop of the run observation ends the run before any step with no result.
  caseTest("T102", "plan.md D4 and D12: a Cancel while the step 6 listing of the Push run observation waits, after the lock, status, and value reads exited, gives canceled with no result; no stash push process starts and every byte stays", SHELL, () =>
    withService({ name: "t102-wave-cancel" }, async (service) => {
      const repo = committed(`t102-wave-cancel-${++builds}`, { "f.txt": "f\n" });
      write(repo, "f.txt", "local\n");
      const before = stateOf(repo);
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, PUSH);
      const from = service.runner.calls.length;
      const response = await heldRun(service, r, rv.workbenchToken, isPushListing, 1, cancelAfter(service, [isLockRead, isPushStatus, isStashCheck]), true);
      expect(outcome(response)).toEqual(CANCELED);
      expect(steps(service, from)).toEqual([]);
      expect({ state: stateOf(repo), lock: lockOf(repo) }).toEqual({ state: before, lock: false });
    }),
    TIMEOUT_MS,
  );

  caseTest("T103", "plan.md D7 wave A and D12: a Cancel while the log -g read of the Create branch run observation waits, after the lock, name, ref, index, and status reads exited, gives canceled with no result; no checkout starts; HEAD, the refs, every byte, and the list stay", SHELL, () =>
    withService({ name: "t103-wave-cancel" }, async (service) => {
      const { repo, w } = withEntry("t103-wave-cancel");
      const before = full(repo);
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, BRANCH(w));
      const from = service.runner.calls.length;
      const response = await heldRun(service, r, rv.workbenchToken, isReflogRead, 1, cancelAfter(service, [isLockRead, isNameRead, isStashCheck, isIndexRead, isApplyStatus]), true);
      expect(outcome(response)).toEqual(CANCELED);
      expect(steps(service, from)).toEqual([]);
      expect({ state: full(repo), lock: lockOf(repo) }).toEqual({ state: before, lock: false });
    }),
    TIMEOUT_MS,
  );
});

// ---- T091: Cancel during the drop step (plan.md D8 step 4, D12, data-model §8, §9) ----

const T091 = "T091";
const HOOK_MS = 60_000;
// Plan.md D12: a killed ref transaction can leave these files-backend locks (Git 2.55 and 2.56 probes, 2026-12-06).
const REF_LOCKS = ["refs/stash.lock", "logs/refs/stash.lock", "packed-refs.lock"];
// Git's own path of `name`, in the form of the service read (`gitPathArgs`).
const gitPathText = (repo: string, name: string) => gitText(repo, ["rev-parse", "--path-format=absolute", "--git-path", name]).trimEnd();
const stashRef = (repo: string) => gitText(repo, ["rev-parse", "--verify", "-q", "refs/stash"], { allowExit: [0, 1] }).trim();
// git-log(1) `-z`: each record ends with NUL.
const records = (repo: string) => gitText(repo, ["log", "-g", "-z", "--format=%H", "refs/stash", "--"]).split("\0").length - 1;
const locksOf = (repo: string) => ["index.lock", ...REF_LOCKS].filter((name) => existsSync(gitPathOf(repo, name)));
const subjectOf = (repo: string) => gitText(repo, ["log", "-g", "-z", "--format=%gs", "refs/stash", "--"]).split("\0")[0]!;
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// Data-model §8 `ref-kept`: the delete with the old value, then the store with the step-1 subject. The service quotes each value (contract §4 "Quoting rule").
function refKeptItem(r: RegistrationResult, oid: string, subject: string) {
  const head = `& '${gitPath()}' --no-lazy-fetch -C '${r.worktreeRoot.replace(/[\\/]+$/, "")}'`;
  return { oid, command: `${head} update-ref -d refs/stash '${oid}'; ${head} stash store -m '${subject.replaceAll("'", "''")}' '${oid}'`, state: "ref-kept" };
}

// A `reference-transaction` hook that writes each phase (`$1`) and sleeps in phase `at`. MSYS `/proc/<pid>/winpid` gives the Windows PID of the sleep.
function sleepAt(repo: string, at: string) {
  const dir = dirname(repo);
  const [phases, pidFile] = [join(dir, "phases.txt"), join(dir, "sleep.pid")];
  const sh = (path: string) => `'${path.replaceAll("\\", "/")}'`;
  const hook = gitPathOf(repo, "hooks/reference-transaction");
  mkdirSync(dirname(hook), { recursive: true });
  writeFileSync(hook, `#!/bin/sh\necho "$1" >> ${sh(phases)}\nif [ "$1" = "${at}" ]; then\n  sleep 600 &\n  cat "/proc/$!/winpid" > ${sh(`${pidFile}.tmp`)} && mv ${sh(`${pidFile}.tmp`)} ${sh(pidFile)}\n  wait\nfi\nexit 0\n`);
  const pid = () => (existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8").trim()) : null);
  return {
    phases: () => (existsSync(phases) ? readFileSync(phases, "utf8").split("\n").filter((l) => l !== "") : []),
    pid,
    // The hook ends with no sleep, and a sleep that the Job close missed ends by its PID.
    end: () => {
      writeFileSync(hook, "#!/bin/sh\nexit 0\n");
      const p = pid();
      if (p !== null && alive(p)) process.kill(p);
    },
  };
}

// Starts the reviewed Drop, waits until the hook sleeps, and cancels. The sleep must end with the Job.
async function cancelInHook(service: Service, r: RegistrationResult, token: string, hook: ReturnType<typeof sleepAt>): Promise<ServiceResponse<StashRun>> {
  const requestId = sendRun(service, r, token);
  const operationId = await service.operationId(requestId);
  await until(() => hook.pid() !== null, "hook sleep", HOOK_MS);
  await cancel(service)(operationId);
  const response = await ended(service, requestId);
  await until(() => !alive(hook.pid()!), "sleep end", 5_000);
  return response;
}

const PS = Bun.which("pwsh") ?? Bun.which("powershell");

describe("Cancel during the drop step (T091, plan.md D8 step 4, D12, data-model §8, §9)", () => {
  // Git 2.56 `do_drop_stash`: step 1 rewrites the reflog with no hook. Step 2 deletes `refs/stash` in a transaction, so the hook runs `preparing` first.
  caseTest(T091, "data-model §8 ref-kept: a Cancel while the reference-transaction hook of the last-entry drop sleeps in preparing gives failed-with-effects; refs/stash keeps W with no record and no lock; the removed item offers update-ref -d with the old value, then stash store -m with the subject, which gives back the pre-drop list", SHELL, () =>
    withService({ name: "t091-preparing" }, async (service) => {
      const { repo, w } = withEntry("t091-preparing");
      const pre = stateOf(repo).stash;
      const subject = subjectOf(repo);
      const hook = sleepAt(repo, "preparing");
      try {
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, DROP(w));
        const response = await cancelInHook(service, r, rv.workbenchToken, hook);
        console.log(`OBSERVATION ${T091}: preparing phases=${hook.phases().join(",")} state=${response.state} removed=${JSON.stringify(response.result?.removed)} reviewedRemoved=${response.result?.reviewedRemoved} locks=${JSON.stringify(response.result?.locks ?? null)}`);
        expect({ phases: hook.phases(), ...outcome(response), result: response.result as unknown }).toEqual({ phases: ["preparing"], ...WITH_EFFECTS, result: { action: "stash-drop", removed: [refKeptItem(r, w, subject)], reviewedRemoved: true, outputTail: "" } });
        expect({ ref: stashRef(repo), records: records(repo), locks: locksOf(repo) }).toEqual({ ref: w, records: 0, locks: [] });
        hook.end();
        const ran = Bun.spawnSync([PS!, "-NoProfile", "-NonInteractive", "-Command", response.result!.removed![0]!.command!]);
        expect({ exit: ran.exitCode, list: stateOf(repo).stash }).toEqual({ exit: 0, list: pre });
      } finally {
        hook.end();
      }
    }),
    TIMEOUT_MS,
  );

  // The WSL probe of 2026-12-06 saw `preparing`, `aborted`, and `prepared`; the hook sleeps at `prepared` with the ref locks held.
  caseTest(T091, "plan.md D12: a Cancel while the hook sleeps in prepared gives failed-with-effects, never canceled; the result names each ref lock that Git left with the 001 remedy; the next Stash review refuses LOCKED with the refs/stash.lock path", SHELL, () =>
    withService({ name: "t091-prepared" }, async (service) => {
      const { repo, w } = withEntry("t091-prepared");
      const subject = subjectOf(repo);
      const hook = sleepAt(repo, "prepared");
      try {
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, DROP(w));
        const response = await cancelInHook(service, r, rv.workbenchToken, hook);
        const left = REF_LOCKS.filter((name) => existsSync(gitPathOf(repo, name)));
        console.log(`OBSERVATION ${T091}: prepared phases=${hook.phases().join(",")} state=${response.state} removed=${JSON.stringify(response.result?.removed)} reviewedRemoved=${response.result?.reviewedRemoved} locks=${JSON.stringify(response.result?.locks ?? null)} left=${left.join(",")}`);
        expect({ last: hook.phases().at(-1), left: left.includes("refs/stash.lock"), ref: stashRef(repo), records: records(repo) }).toEqual({ last: "prepared", left: true, ref: w, records: 0 });
        expect({ ...outcome(response), result: response.result as unknown }).toEqual({
          ...WITH_EFFECTS,
          result: { action: "stash-drop", removed: [refKeptItem(r, w, subject)], reviewedRemoved: true, locks: left.map((name) => ({ path: gitPathText(repo, name), remedy: { text: LOCKED_REMEDY } })), outputTail: "" },
        });
        write(repo, "f.txt", "local\n");
        expect(refusal(await review(service, r, PUSH))).toEqual({ state: "failed", code: "LOCKED", result: { path: gitPathText(repo, "refs/stash.lock"), remedy: { text: LOCKED_REMEDY } } });
      } finally {
        hook.end();
      }
    }),
    TIMEOUT_MS,
  );

  // Built from documented Git steps: git-reflog(1) `delete --rewrite` without `--updateref` drops the top record and keeps `refs/stash` at W.
  caseTest(T091, "data-model §8 ref-kept-listed: refs/stash still equals the removed W while the list holds another entry; the removed item offers no command, because update-ref -d would delete every entry", SHELL, () =>
    withService({ name: "t091-guard" }, async (service) => {
      const { repo, w } = withEntry("t091-guard", true);
      const older = stashOids(repo)[1]!;
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, DROP(w));
      const response = await heldRun(service, r, rv.workbenchToken, isDrop, 1, async (operationId) => {
        git(repo, ["reflog", "delete", "--rewrite", "refs/stash@{0}"]);
        expect({ ref: stashRef(repo), list: stashOids(repo) }).toEqual({ ref: w, list: [older] });
        await cancel(service)(operationId);
      });
      console.log(`OBSERVATION ${T091}: guard state=${response.state} removed=${JSON.stringify(response.result?.removed)}`);
      expect({ ...outcome(response), result: response.result as unknown }).toEqual({ ...WITH_EFFECTS, result: { action: "stash-drop", removed: [{ oid: w, command: null, state: "ref-kept-listed" }], reviewedRemoved: true, outputTail: "" } });
      expect({ ref: stashRef(repo), list: stashOids(repo), locks: locksOf(repo) }).toEqual({ ref: w, list: [older], locks: [] });
    }),
    TIMEOUT_MS,
  );

  // Git shares `refs/` among worktrees (gitrepository-layout(5)), so `--git-path` of a linked worktree names the common lock.
  caseTest(T091, "contract Δ3: in a linked worktree, a refs/stash.lock refuses the Stash review and the reviewed Drop at its run start with LOCKED and the lock path that --git-path resolves; no step starts", SHELL, () =>
    withService({ name: "t091-linked" }, async (service) => {
      const { repo, w } = withEntry("t091-linked");
      const linked = join(dirname(repo), "linked");
      git(repo, ["worktree", "add", "-q", "--detach", linked]);
      const path = gitPathText(linked, "refs/stash.lock");
      expect(path).toBe(gitPathText(repo, "refs/stash.lock"));
      const locked = { state: "failed", code: "LOCKED", result: { path, remedy: { text: LOCKED_REMEDY } } };
      const r = await approved(service, linked);
      const rv = await reviewed(service, r, DROP(w));
      writeFileSync(path, "");
      const before = stateOf(repo);
      const from = service.runner.calls.length;
      expect(refusal(await ended(service, sendRun(service, r, rv.workbenchToken)))).toEqual(locked);
      write(linked, "f.txt", "local\n");
      expect(refusal(await review(service, r, PUSH))).toEqual(locked);
      expect({ steps: steps(service, from), list: stateOf(repo).stash }).toEqual({ steps: [], list: before.stash });
    }),
    TIMEOUT_MS,
  );

  // git-reflog(1) `delete --rewrite --updateref` of the only record is the first step of `stash drop` (`builtin/stash.c` `do_drop_stash`).
  caseTest(T091, "contract §4 quoting rule: a ref-kept entry whose subject holds a double quote gets no command", SHELL, () =>
    withService({ name: "t091-quote" }, async (service) => {
      const repo = committed(`t091-quote-${++builds}`, { "f.txt": "f\n" });
      write(repo, "f.txt", "quoted\n");
      git(repo, ["stash", "push", "--quiet", "-m", 'say "hi"']);
      const [w] = stashOids(repo) as [string];
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, DROP(w));
      const response = await heldRun(service, r, rv.workbenchToken, isDrop, 1, async (operationId) => {
        git(repo, ["reflog", "delete", "--rewrite", "--updateref", "refs/stash@{0}"]);
        expect({ ref: stashRef(repo), records: records(repo) }).toEqual({ ref: w, records: 0 });
        await cancel(service)(operationId);
      });
      expect({ ...outcome(response), result: response.result as unknown }).toEqual({ ...WITH_EFFECTS, result: { action: "stash-drop", removed: [{ oid: w, command: null, state: "ref-kept" }], reviewedRemoved: true, outputTail: "" } });
    }),
    TIMEOUT_MS,
  );

  // T092: the hook stops Git between the reflog rewrite and the ref delete, so the fresh reads equal the `preparing` case. The exit code does not decide.
  caseTest("T092", "data-model §8 ref-kept: a reference-transaction hook that rejects the last-entry drop in prepared gives failed-with-effects with refs/stash still at W and no record; the removed item offers the two-step remedy; with the hook still rejecting, the command changes nothing; after the hook exits 0, the command gives back the pre-drop list", SHELL, () =>
    withService({ name: "t092-hook" }, async (service) => {
      const { repo, w } = withEntry("t092-hook");
      const pre = stateOf(repo).stash;
      const subject = subjectOf(repo);
      const hook = gitPathOf(repo, "hooks/reference-transaction");
      mkdirSync(dirname(hook), { recursive: true });
      writeFileSync(hook, '#!/bin/sh\nif [ "$1" = prepared ]; then exit 1; fi\nexit 0\n');
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, DROP(w));
      const response = await ended(service, sendRun(service, r, rv.workbenchToken));
      expect({ ...outcome(response), removed: response.result?.removed, reviewedRemoved: response.result?.reviewedRemoved }).toEqual({ ...WITH_EFFECTS, removed: [refKeptItem(r, w, subject)], reviewedRemoved: true });
      expect({ ref: stashRef(repo), records: records(repo) }).toEqual({ ref: w, records: 0 });
      const command = response.result!.removed![0]!.command!;
      Bun.spawnSync([PS!, "-NoProfile", "-NonInteractive", "-Command", command]);
      expect({ ref: stashRef(repo), records: records(repo) }).toEqual({ ref: w, records: 0 });
      writeFileSync(hook, "#!/bin/sh\nexit 0\n");
      const ran = Bun.spawnSync([PS!, "-NoProfile", "-NonInteractive", "-Command", command]);
      expect({ exit: ran.exitCode, list: stateOf(repo).stash }).toEqual({ exit: 0, list: pre });
    }),
    TIMEOUT_MS,
  );
});
