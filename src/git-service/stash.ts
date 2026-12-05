// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 contract Δ3 `readStashes`, the stash views of `readCommitChanges`, and the `stash-push` and `stash-drop` actions (plan.md D3 to D5, D8, D11, data-model §1 to §9).
// `switch.ts` imports this module too, so its functions are used only inside handlers.

import { HISTORY_PARENTS_PER_COMMIT, STASH_LISTING_BYTES, STATUS_LISTING_BYTES, STATUS_LISTING_RECORDS, WINDOWS_COMMAND_LINE_UNITS } from "../contracts/limits";
import { refExists } from "./branch-ops";
import { createCollector, firstEnd, isDeadlineStop, stepUnits } from "./git-runner";
import { isStop, observePolicy, stepOf, type Fact, type Failure, type ObserveContext, type Stop } from "./hunk-publish";
import { encodedBytes } from "./read-steps";
import { unavailable, type Refused } from "./ref-facts";
import type { Head } from "./snapshot";
import { inTheWayCheck, stashOf, stashValue } from "./switch";
import { observe } from "./sync-integrate";
import { refKey } from "./sync-review";
import { resetCandidatesArgs, stashCreateArgs, stashDropArgs, stashListArgs, stashStatusArgs } from "./workbench-commands";
import { parseStashList, statusCounts, type StashRecord } from "./workbench-parsers";
import { conclude, killed, registerWorkbenchAction, type StepEnd, type WorkbenchRun } from "./workbench-review";

const STASH = "refs/stash";
const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
const EMPTY = { value: { entries: [] as StashRecord[], complete: true } };

export type StashViews = { working: string; staged: string; untracked: string };
type List = { entries: StashRecord[]; complete: boolean };

// Plan.md D3 steps 1 and 2. A failed log read with an absent `refs/stash` gives the empty list.
export async function stashList(ctx: ObserveContext): Promise<Fact<List>> {
  const exists = await refExists(ctx, STASH);
  if (!("value" in exists)) return exists;
  if (!exists.value) return EMPTY;
  const out = createCollector({ maxBytes: STASH_LISTING_BYTES });
  const step = await stepOf(ctx, stashListArgs(), out);
  if (!("exit" in step)) return step;
  // Contract §5: a reached bound stops the process, so its exit status proves nothing.
  if (out.limited) return { code: "OUTPUT_LIMIT", reason: "STASH_LISTING_BYTES" };
  if (step.exit.exitCode !== 0) {
    const again = await refExists(ctx, STASH);
    if (!("value" in again)) return again;
    return again.value ? { code: "GIT_FAILED" } : EMPTY;
  }
  const parsed = parseStashList(out.take(), ctx.workspace.objectFormat);
  return parsed === null ? { code: "MALFORMED_GIT_OUTPUT" } : { value: parsed };
}

// The commit of each part (data-model §3). Only an entry with 2 or more parents has parts.
const PARTS = { working: (e: StashRecord) => e.oid, staged: (e: StashRecord) => e.parents[1], untracked: (e: StashRecord) => e.parents[2] } as const;

export function createStashes() {
  const served = new Map<string, StashRecord[]>();
  const views = new Map<string, StashViews>();
  const viewsOf = (repositoryId: string): StashViews => {
    let v = views.get(repositoryId);
    if (v === undefined) views.set(repositoryId, (v = { working: crypto.randomUUID(), staged: crypto.randomUUID(), untracked: crypto.randomUUID() }));
    return v;
  };
  return {
    // Contract Δ2: `readStashes` takes the `reads` trust gate before the first Git process. Only a succeeded read replaces the served list (data-model §4).
    async readStashes(ctx: ObserveContext): Promise<Fact<List & { views: StashViews }>> {
      const policy = await observePolicy(ctx, null);
      if (!("listing" in policy)) return policy;
      if (policy.gate !== null) return { code: policy.gate };
      const list = await stashList(ctx);
      if (!("value" in list)) return list;
      if (list.value.entries.some((e) => e.parents.length > HISTORY_PARENTS_PER_COMMIT)) return { code: "OUTPUT_LIMIT", reason: "HISTORY_PARENTS_PER_COMMIT" };
      const value = { ...list.value, views: viewsOf(ctx.workspace.repositoryId) };
      // JSON escapes can make the result larger than the Git output.
      if (encodedBytes(value) > STASH_LISTING_BYTES) return { code: "OUTPUT_LIMIT", reason: "STASH_LISTING_BYTES" };
      served.set(ctx.workspace.repositoryId, list.value.entries);
      return { value };
    },

    // Plan.md D5 second resolver. Null for another view, a wrong part, or an OID outside the last served list.
    commitTarget(repositoryId: string, viewId: string, oid: string): { parents: string[]; shallow: false; noReplace: true } | null {
      const v = views.get(repositoryId);
      const part = v === undefined ? undefined : (Object.keys(PARTS) as (keyof typeof PARTS)[]).find((p) => v[p] === viewId);
      if (part === undefined) return null;
      const holders = (served.get(repositoryId) ?? []).filter((e) => e.parents.length >= 2 && PARTS[part](e) === oid);
      if (holders.length === 0) return null;
      if (part === "untracked") return { parents: [], shallow: false, noReplace: true };
      // Crafted entries can hold one index commit under two parent-1 commits.
      const bases = new Set(holders.map((e) => e.parents[0]!));
      return bases.size === 1 ? { parents: [...bases], shallow: false, noReplace: true } : null;
    },

    isView: (viewId: string) => [...views.values()].some((v) => v.working === viewId || v.staged === viewId || v.untracked === viewId),

    release(repositoryId: string): void {
      served.delete(repositoryId);
      views.delete(repositoryId);
    },
  };
}

// ---- Stash create (plan.md D4, D11) ----

type Counts = NonNullable<ReturnType<typeof statusCounts>>;

// Plan.md D4 step 2. `digest` covers the status bytes, which hold no ignored file.
async function pushStatus(ctx: ObserveContext, untracked: boolean): Promise<Fact<{ digest: string; counts: Counts }>> {
  const out = createCollector({ maxBytes: STATUS_LISTING_BYTES, maxRecords: STATUS_LISTING_RECORDS, separator: 0 });
  const step = await stepOf(ctx, stashStatusArgs(untracked), out);
  if (!("exit" in step)) return step;
  if (out.limited) return { code: "OUTPUT_LIMIT" };
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const bytes = out.take();
  const counts = statusCounts(bytes, ctx.workspace.objectFormat, untracked);
  return counts === null ? { code: "MALFORMED_GIT_OUTPUT" } : { value: { digest: sha256(bytes), counts } };
}

// Data-model §6 `stash-push`: P, the status digest, and the count of ignored files that Git replaces.
interface PushBound {
  stash: string | null;
  digest: string;
  ignoredReplaced: number;
}

registerWorkbenchAction<"stash-push", PushBound>("stash-push", {
  async observe(ctx, p, { head }) {
    if (head.state === "unborn") return unavailable("unborn");
    const status = await pushStatus(ctx, p.includeUntracked);
    if (!("value" in status)) return status;
    const n = status.value.counts;
    if (n.unmerged > 0) return { refused: "CONFLICTED", result: { unmerged: n.unmerged } };
    const submodules = n.submodules > 0;
    // Plan.md D4 step 4: `builtin/stash.c` `check_changes` skips the out-of-scope records. Git stops before its reset, so nothing is replaced (O-20).
    if (n.records - n.outOfScope + (p.includeUntracked ? n.untracked : 0) === 0) return unavailable("nothing-to-stash", { plan: { submodules, ignoredReplaced: 0 } });
    if (p.staged && n.staged === 0) return unavailable("nothing-staged");
    if (stepUnits(ctx, "integrate", stashCreateArgs(p)) > WINDOWS_COMMAND_LINE_UNITS) return unavailable("message-size");
    const way = await inTheWayCheck(ctx, [resetCandidatesArgs(head.oid, ctx.workspace.objectFormat)], true);
    if (!("value" in way)) return way;
    // Plan.md O-21 (T040): `--staged` runs `apply -R` and no `reset --hard`, so Git keeps an ignored file in the way.
    const ignoredReplaced = p.staged ? 0 : way.value.ignored;
    const stash = await stashValue(ctx);
    if (!("value" in stash)) return stash;
    return { bound: { stash: stash.value, digest: status.value.digest, ignoredReplaced }, plan: { submodules, ignoredReplaced } };
  },

  started: () => "stash-push",

  async run(r, p, b) {
    const { q } = r;
    // The run observation refuses an unborn HEAD before this step.
    const head = r.common.head as Exclude<Head, { state: "unborn" }>;
    const end = await r.step(stashCreateArgs(p), "stash-push");
    const settled = await r.reconcile([end]);
    if (settled === null) return r.unknown({ code: "GIT_FAILED" }, { action: "stash-push" });
    const [observed, seen, status] = await Promise.all([observe(q, killed([end])), stashOf(q, b.stash, head.oid), pushStatus(q, p.includeUntracked)]);
    // 001 contract §5 "Deadline outcomes": a read at its deadline closes the Job of the other reads.
    if (!("value" in observed) || !("value" in seen) || !("value" in status)) return r.unknown(firstEnd([observed, seen, status].map((f) => ("value" in f ? null : f)), isDeadlineStop)!, { action: "stash-push" });
    const o = observed.value;
    const stored = seen.value;
    const workingUnchanged = status.value.digest === b.digest;
    const exited = end.exit?.exitCode === 0;
    // Data-model §9: another writer changed `refs/stash`, so the result names its current value.
    const created = stored === "changed" ? (o.refs.get(refKey(STASH)) ?? null) : stored;
    const result = { action: "stash-push", created, workingUnchanged, remaining: { submodules: status.value.counts.submodules } };
    conclude(
      r,
      {
        done: stored !== null && (exited || stored === "changed"),
        intended: stored !== "changed" && !o.lock,
        changed: stored !== null || o.lock || !workingUnchanged,
        canceled: settled.canceled,
        failed: exited ? null : end,
      },
      result,
    );
  },
});

// ---- Removal binding (plan.md D8): Drop, Pop, and Create branch ----

// Plan.md D6 step 1: the reviewed OID exactly once in a fresh list.
function entryOf(list: List, oid: string): { value: StashRecord } | Refused {
  const found = list.entries.filter((e) => e.oid === oid);
  if (found.length > 1) return unavailable("stash-duplicate");
  if (found.length === 0) return list.complete ? { refused: "UNKNOWN_TARGET", result: { reason: "absent" } } : unavailable("limit");
  return { value: found[0]! };
}

// Plan.md D8 steps 1 and 2. `stale`: the step 1 list does not hold the OID exactly once, so no step runs.
async function dropStep(r: WorkbenchRun, oid: string): Promise<{ before: StashRecord[]; end: StepEnd } | { stale: true } | Failure | Stop> {
  const list = await stashList(r.ctx);
  if (!("value" in list)) return list;
  const entry = entryOf(list.value, oid);
  if (!("value" in entry)) return { stale: true };
  await r.ctx.stashCheckpoint?.("before-drop");
  return { before: list.value.entries, end: await r.step(stashDropArgs(entry.value.position), "stash-drop") };
}

// The multiset difference `a` minus `b` in the order of `a` (`gone`), and the other items of `a` (`rest`).
function minus(a: readonly string[], b: readonly string[]): { gone: string[]; rest: string[] } {
  const left = new Map<string, number>();
  for (const x of b) left.set(x, (left.get(x) ?? 0) + 1);
  const gone: string[] = [];
  const rest: string[] = [];
  for (const x of a) {
    const n = left.get(x) ?? 0;
    if (n === 0) gone.push(x);
    else {
      left.set(x, n - 1);
      rest.push(x);
    }
  }
  return { gone, rest };
}

// Plan.md D8 steps 3 and 4 after `r.reconcile`. `exact`: Git removed only `oid`, and the other entries keep their order. Entries that another writer added do not count.
async function removal(r: WorkbenchRun, before: readonly StashRecord[], oid: string): Promise<Fact<{ removed: { oid: string; command: string | null }[]; exact: boolean }>> {
  const after = await stashList(r.q);
  if (!("value" in after)) return after;
  const [was, now] = [before.map((e) => e.oid), after.value.entries.map((e) => e.oid)];
  const { gone, rest } = minus(was, now);
  // Data-model §8: the `git stash store` remedy of each removed entry. It is null for a WSL Git (O-17).
  const removed = gone.map((x) => ({ oid: x, command: r.remedy("& {git} --no-lazy-fetch -C {root} stash store {oid}", { oid: { kind: "commitId", text: x } }) }));
  return { value: { removed, exact: gone.length === 1 && gone[0] === oid && Bun.deepEquals(rest, minus(now, was).rest) } };
}

registerWorkbenchAction<"stash-drop", { oid: string }>("stash-drop", {
  async observe(ctx, p) {
    const list = await stashList(ctx);
    if (!("value" in list)) return list;
    const entry = entryOf(list.value, p.stash);
    if (!("value" in entry)) return entry;
    // Research.md R7: Git refuses `stash drop` of an entry with one parent (U-7 (a)).
    if (entry.value.parents.length < 2) return unavailable("not-stash-like");
    return { bound: { oid: p.stash }, plan: { selector: entry.value.selector, message: entry.value.message } };
  },

  started: () => "stash-drop",

  async run(r, p) {
    const none = { action: "stash-drop", removed: [], reviewedRemoved: false };
    const s = await dropStep(r, p.stash);
    const settled = await r.reconcile("end" in s ? [s.end] : []);
    if (settled === null) return r.unknown({ code: "GIT_FAILED" }, { action: "stash-drop" });
    if (!("end" in s)) {
      if (settled.canceled || (isStop(s) && s.stop === "canceled")) return r.finish({ type: "no-effects", observed: "canceled" }, none);
      // Plan.md D8 step 1: the list changed after the run observation.
      if ("stale" in s) return r.finish({ type: "no-effects", observed: "failed", code: "STALE_REVIEW" }, { action: "stash-drop", reason: "stash-changed" });
      return r.finish({ type: "no-effects", observed: "failed", ...(isStop(s) ? { code: "DEADLINE" } : s) }, none);
    }
    const [observed, seen] = await Promise.all([observe(r.q, killed([s.end])), removal(r, s.before, p.stash)]);
    // 001 contract §5 "Deadline outcomes": a read at its deadline closes the Job of the other read.
    if (!("value" in observed) || !("value" in seen)) return r.unknown(firstEnd([observed, seen].map((f) => ("value" in f ? null : f)), isDeadlineStop)!, { action: "stash-drop" });
    const { removed, exact } = seen.value;
    const exited = s.end.exit?.exitCode === 0;
    const result = { action: "stash-drop", removed, reviewedRemoved: removed.some((x) => x.oid === p.stash) };
    // Plan.md D8 step 4 and data-model §9: after an exit 0 step, any removal other than [OID] is failed-with-effects.
    conclude(r, { done: exited && exact, intended: !observed.value.lock, changed: exited || removed.length > 0 || observed.value.lock, canceled: settled.canceled, failed: exited ? null : s.end }, result);
  },
});
