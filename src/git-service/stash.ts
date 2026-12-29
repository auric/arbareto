// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 contract Δ3 `readStashes`, the stash views of `readCommitChanges`, and the `stash-push`, `stash-apply`, `stash-pop`, `stash-drop`, and `stash-branch` actions (plan.md D3 to D8, D11, data-model §1 to §9).
// This module and `switch.ts` import each other, also through `commit-actions.ts`. So their functions are used only inside handlers.

import { DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, HISTORY_PARENTS_PER_COMMIT, STASH_LISTING_BYTES, STATUS_LISTING_BYTES, STATUS_LISTING_RECORDS, WINDOWS_COMMAND_LINE_UNITS } from "../contracts/limits";
import { nameRefusal, newName, refExists } from "./branch-ops";
import { EMPTY_TREE, isObjectId, type ObjectFormat } from "./commands";
import { conflicted } from "./commit-actions";
import { createCollector, firstEnd, isDeadlineStop, stepUnits } from "./git-runner";
import { captureHead, sharedListing, type HistoryReaderOptions } from "./history";
import { failureOf, isStop, lingeringText, settled, stepOf, type Fact, type Failure, type ObserveContext, type Stop } from "./hunk-publish";
import { clashes, hiddenRefusal, ignoredPlan, inTheWayCheck, namedListing, NONE_IGNORED, outsideCheck, replacedBy, type Ignored } from "./in-the-way";
import { LOCKED_REMEDY } from "./index-lock";
import { encodedBytes, latin1 } from "./read-steps";
import { unavailable, type Refused } from "./ref-facts";
import type { Head } from "./snapshot";
import { stashOf, stashValue } from "./switch";
import { assumedOf, GITLINK, IN_THE_WAY_PATHS, INDEX_TAGS, leadingFolders, pathFacts, rawRecords, sortFacts, type RawRecord } from "./switch-check";
import { changedRefs } from "./sync";
import { observe, type Observed } from "./sync-integrate";
import { gitPathFound, hiddenChanges, indexState, readWave, refKey, writtenTree } from "./sync-review";
import { assumedArgs, changedPathsArgs, createSwitchArgs, resetCandidatesArgs, stashApplyOidArgs, stashApplyStatusArgs, stashCreateArgs, stashDropArgs, stashIndexArgs, stashIndexCommitArgs, stashIndexTreeArgs, stashListArgs, stashObjectsArgs, stashStatusArgs, stashTreesArgs, stashUntrackedArgs } from "./workbench-commands";
import { parseStashList, statusCounts, statusRecords, type StashRecord, type StatusRecord } from "./workbench-parsers";
import { conclude, killed, registerWorkbenchAction, type Observation, type PayloadOf, type StepEnd, type WorkbenchContext, type WorkbenchRun } from "./workbench-review";

const STASH = "refs/stash";
const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
const MALFORMED = { code: "MALFORMED_GIT_OUTPUT" } as const;
const EMPTY = { value: { entries: [] as StashRecord[], complete: true } };

export type StashViews = { working: string; staged: string; untracked: string };
type List = { entries: StashRecord[]; complete: boolean };
// Data-model §8 removal remedy item.
type Removed = { oid: string; command: string | null; state?: "ref-kept" | "ref-kept-listed" };
type Lock = { path: string; remedy: { text: string } };

// Git 2.55 and 2.56 (probes 2026-12-06): a killed ref transaction of `stash drop` can leave these files-backend locks (plan.md D12).
const REF_LOCKS = ["refs/stash.lock", "logs/refs/stash.lock", "packed-refs.lock"];

// Contract Δ3: `refs/stash.lock` blocks every stash write of Git, so each review and run start refuses it (the `revert.ts` `lockRefusal` form).
async function lockRefusal(ctx: WorkbenchContext): Promise<Refused | Failure | Stop | null> {
  const lock = await gitPathFound(ctx, REF_LOCKS[0]!);
  if (!("value" in lock)) return lock;
  if (lock.value === null) return null;
  const w = ctx.workspace;
  const count = await ctx.runner.lingeringCount(ctx.operationId, w.commonDirectory).catch(() => null);
  return { refused: "LOCKED", result: { path: lock.value, remedy: { text: `${LOCKED_REMEDY}${lingeringText(typeof count === "number" ? count : null, ctx.trust.currentTrustId(w) !== undefined)}` } } };
}

// Data-model §8 `locks`: the ref locks after a killed drop step. The shared `observe` checks only `index.lock`.
async function refLocks(q: ObserveContext, ends: readonly StepEnd[]): Promise<Fact<Lock[]>> {
  if (!killed(ends)) return { value: [] };
  const found = await Promise.all(REF_LOCKS.map((name) => gitPathFound(q, name)));
  const failed = firstEnd(found.map((f) => ("value" in f ? null : f)), isDeadlineStop);
  if (failed !== null) return failed;
  return { value: found.flatMap((f) => ("value" in f && f.value !== null ? [{ path: f.value, remedy: { text: LOCKED_REMEDY } }] : [])) };
}

// Plan.md D3 steps 1 and 2 run in parallel. An absent `refs/stash` gives the empty list for each exit code of the log read. A stop of either step ends the read.
export async function stashList(ctx: ObserveContext): Promise<Fact<List>> {
  const out = createCollector({ maxBytes: STASH_LISTING_BYTES });
  const [exists, step] = await Promise.all([refExists(ctx, STASH), stepOf(ctx, stashListArgs(), out)]);
  // 001 contract §5 "Deadline outcomes": a step at its deadline closes the Job of the other step.
  if (!("value" in exists) || !("exit" in step)) return firstEnd(["value" in exists ? null : exists, "exit" in step ? null : step], isDeadlineStop)!;
  if (!exists.value) return EMPTY;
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

export function createStashes({ listingTuple }: Pick<HistoryReaderOptions, "listingTuple">) {
  const served = new Map<string, StashRecord[]>();
  const views = new Map<string, StashViews>();
  const viewsOf = (repositoryId: string): StashViews => {
    let v = views.get(repositoryId);
    if (v === undefined) views.set(repositoryId, (v = { working: crypto.randomUUID(), staged: crypto.randomUUID(), untracked: crypto.randomUUID() }));
    return v;
  };
  return {
    // Contract Δ2: `readStashes` takes the `reads` trust gate before the first list process. Only a succeeded read replaces the served list (data-model §4).
    // Contract Δ7: the listing is the 001 §7 "Shared listing" of the request generation, else an own listing.
    async readStashes(ctx: ObserveContext & { generation: number }): Promise<Fact<List & { views: StashViews }>> {
      const listed = await sharedListing({ trust: ctx.trust, listingTuple }, ctx);
      if (!listed.ok) return "stop" in listed ? { stop: listed.stop } : failureOf(listed.code);
      const gate = ctx.trust.gate(ctx.workspace, listed.listing, ctx.installation, "reads");
      if (gate !== null) return { code: gate };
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

async function statusBytes(ctx: ObserveContext, args: string[]): Promise<Fact<Uint8Array>> {
  const out = createCollector({ maxBytes: STATUS_LISTING_BYTES, maxRecords: STATUS_LISTING_RECORDS, separator: 0 });
  const step = await stepOf(ctx, args, out);
  if (!("exit" in step)) return step;
  if (out.limited) return { code: "OUTPUT_LIMIT" };
  return step.exit.exitCode === 0 ? { value: out.take() } : { code: "GIT_FAILED" };
}

// Plan.md D4 step 2. `digest` covers the status bytes, which hold no ignored file.
async function pushStatus(ctx: ObserveContext, untracked: boolean): Promise<Fact<{ digest: string; counts: Counts }>> {
  const bytes = await statusBytes(ctx, stashStatusArgs(untracked));
  if (!("value" in bytes)) return bytes;
  const counts = statusCounts(bytes.value, ctx.workspace.objectFormat, untracked);
  return counts === null ? MALFORMED : { value: { digest: sha256(bytes.value), counts } };
}

// Data-model §6 `stash-push`: P, the status digest, and the ignored files that Git replaces.
interface PushBound {
  stash: string | null;
  digest: string;
  ignoredReplaced: Ignored;
}

registerWorkbenchAction<"stash-push", PushBound>("stash-push", {
  async observe(ctx, p, { head }) {
    // Plan.md D4: each read result decides only at its own step. The step 6 listing needs a HEAD commit.
    const way = head.state === "unborn" ? null : inTheWayCheck(ctx, [resetCandidatesArgs(head.oid, ctx.workspace.objectFormat)], true);
    const reads = await readWave([lockRefusal(ctx), pushStatus(ctx, p.includeUntracked), way, stashValue(ctx), p.staged ? { value: [] } : hiddenChanges(ctx)]);
    if (isStop(reads)) return reads;
    const [locked, status, listed, stash, hidden] = reads;
    if (locked !== null) return locked;
    if (head.state === "unborn" || listed === null) return unavailable("unborn");
    if (!("value" in status)) return status;
    const n = status.value.counts;
    if (n.unmerged > 0) return { refused: "CONFLICTED", result: { unmerged: n.unmerged } };
    const submodules = n.submodules > 0;
    // Plan.md D4 step 4: `builtin/stash.c` `check_changes` skips the out-of-scope records. Git stops before its reset, so nothing is replaced (O-20).
    if (n.records - n.outOfScope + (p.includeUntracked ? n.untracked : 0) === 0) return unavailable("nothing-to-stash", { plan: { submodules, ignoredReplaced: 0 } });
    if (p.staged && n.staged === 0) return unavailable("nothing-staged");
    if (!("value" in hidden)) return hidden;
    if (hidden.value.length > 0) return hiddenRefusal(hidden.value);
    if (stepUnits(ctx, "integrate", stashCreateArgs(p)) > WINDOWS_COMMAND_LINE_UNITS) return unavailable("message-size");
    if (!("value" in listed)) return listed;
    // Plan.md O-21 (T040): `--staged` runs `apply -R` and no `reset --hard`, so Git keeps an ignored file in the way.
    const ignoredReplaced = p.staged ? NONE_IGNORED : listed.value;
    if (!("value" in stash)) return stash;
    return { bound: { stash: stash.value, digest: status.value.digest, ignoredReplaced }, plan: { submodules, ignoredReplaced: ignoredReplaced.ignored } };
  },

  started: () => "stash-push",
  observeBefore: false,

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
    const created = stored === "changed" ? (o.refs.oids.get(refKey(STASH)) ?? null) : (stored?.oid ?? null);
    // Plan.md D4 (0.1.8): only a proven new entry has a selector.
    const selector = stored === "changed" ? null : (stored?.selector ?? null);
    const result = { action: "stash-push", created, selector, workingUnchanged, remaining: { submodules: status.value.counts.submodules } };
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

// The multiset difference `a` minus `b` in the order of `a` (`gone`), the other items of `a` (`rest`), and the index in `a` of the last `rest` item (`last`, -1 for none).
function minus(a: readonly string[], b: readonly string[]): { gone: string[]; rest: string[]; last: number } {
  const left = new Map<string, number>();
  for (const x of b) left.set(x, (left.get(x) ?? 0) + 1);
  const gone: string[] = [];
  const rest: string[] = [];
  let last = -1;
  for (const [k, x] of a.entries()) {
    const n = left.get(x) ?? 0;
    if (n === 0) gone.push(x);
    else {
      left.set(x, n - 1);
      rest.push(x);
      last = k;
    }
  }
  return { gone, rest, last };
}

// Plan.md D8 steps 3 and 4 after `r.reconcile`. `exact`: Git removed only `oid`, and the other entries keep their order. Entries that another writer added do not count.
// `cut`: the drop step did not exit (`killed`). `observed`: the `observe` read of the same run.
async function removal(r: WorkbenchRun, before: readonly StashRecord[], oid: string, cut: boolean, observed: Promise<Fact<Observed>>): Promise<Fact<{ removed: Removed[]; exact: boolean }>> {
  const after = await stashList(r.q);
  if (!("value" in after)) return after;
  const [was, now] = [before.map((e) => e.oid), after.value.entries.map((e) => e.oid)];
  const { gone, rest, last } = minus(was, now);
  const kept = minus(now, was);
  const ordered = Bun.deepEquals(rest, kept.rest);
  // Plan.md D8 step 3: an incomplete after list holds only the newest records (D3). It proves every gone entry when it holds the oldest step-1 entry or a record below the step-1 entries.
  const all = after.value.complete || gone.length === 0 || (ordered && rest.length > 0 && (last === was.length - 1 || kept.last < now.length - 1));
  // Else only the gone entries above the oldest listed step-1 entry are proven, and the outcome needs a listed reviewed entry.
  if (!all && (!ordered || !rest.includes(oid))) return { code: "OUTPUT_LIMIT", reason: "REFLOG_SCAN_ENTRIES" };
  const named = all ? gone : gone.slice(0, last + 1 - rest.length);
  // Data-model §8 ref-kept: `stash store` of the current `refs/stash` value writes no record, because the ref does not change.
  const ref = named.length === 0 ? { value: null } : cut ? await stashValue(r.q) : await observed.then((o) => ("value" in o ? { value: o.value.refs.oids.get(refKey(STASH)) ?? null } : o));
  if (!("value" in ref)) return ref;
  const empty = after.value.complete && now.length === 0;
  // Data-model §8: the `git stash store` remedy of each removed entry. It is null for a WSL Git (O-17).
  const removed = named.map((x): Removed => {
    const at = { oid: { kind: "commitId", text: x } } as const;
    if (x !== ref.value) return { oid: x, command: r.remedy("& {git} --no-lazy-fetch -C {root} stash store {oid}", at) };
    // A delete also removes the records of the other entries.
    if (!empty) return { oid: x, command: null, state: "ref-kept-listed" };
    const e = before.find((b) => b.oid === x)!;
    const command = e.invalidUtf8 ? null : r.remedy("& {git} --no-lazy-fetch -C {root} update-ref -d refs/stash {oid}; & {git} --no-lazy-fetch -C {root} stash store -m {subject} {oid}", { ...at, subject: { kind: "argument", text: e.message } });
    return { oid: x, command, state: "ref-kept" };
  });
  return { value: { removed, exact: named.length === 1 && named[0] === oid && ordered } };
}

registerWorkbenchAction<"stash-drop", { oid: string }>("stash-drop", {
  alone: true,
  async observe(ctx, p) {
    const locked = await lockRefusal(ctx);
    if (locked !== null) return locked;
    const list = await stashList(ctx);
    if (!("value" in list)) return list;
    const entry = entryOf(list.value, p.stash);
    if (!("value" in entry)) return entry;
    // Research.md R7: Git refuses `stash drop` of an entry with one parent (U-7 (a)).
    if (entry.value.parents.length < 2) return unavailable("not-stash-like");
    return { bound: { oid: p.stash }, plan: { selector: entry.value.selector, message: entry.value.message } };
  },

  started: () => "stash-drop",
  observeBefore: false,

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
    const observing = observe(r.q, killed([s.end]));
    const [observed, seen, locks] = await Promise.all([observing, removal(r, s.before, p.stash, killed([s.end]), observing), refLocks(r.q, [s.end])]);
    // 001 contract §5 "Deadline outcomes": a read at its deadline closes the Job of the other reads.
    if (!("value" in observed) || !("value" in seen) || !("value" in locks)) return r.unknown(firstEnd([observed, seen, locks].map((f) => ("value" in f ? null : f)), isDeadlineStop)!, { action: "stash-drop" });
    const { removed, exact } = seen.value;
    const exited = s.end.exit?.exitCode === 0;
    const result = { action: "stash-drop", removed, reviewedRemoved: removed.some((x) => x.oid === p.stash), ...(locks.value.length > 0 ? { locks: locks.value } : {}) };
    // Plan.md D8 step 4 and data-model §9: after an exit 0 step, any removal other than [OID] is failed-with-effects.
    conclude(r, { done: exited && exact, intended: !observed.value.lock, changed: exited || removed.length > 0 || observed.value.lock || locks.value.length > 0, canceled: settled.canceled, failed: exited ? null : s.end }, result);
  },
});

// ---- Apply, Pop, and Create branch (plan.md D6, D7, D8, D11) ----

type ApplyAction = "stash-apply" | "stash-pop";
// Data-model §6 `stash-apply` and `stash-pop`.
interface ApplyBound {
  oid: string;
  restoreIndex: boolean;
  digest: string;
  ignoredReplaced: Ignored;
}
// Data-model §6 `stash-branch`. `start` is parent 1 of `oid` (plan.md D7), so it adds no fact to the bound.
// 0.1.8 (T116): no `name`. The run checks the name of its own payload again, so a nameless review binds the same facts.
interface BranchBound {
  oid: string;
  start: string;
  digest: string;
  ignoredReplaced: Ignored;
}

const MISSING: Refused = { refused: "UNKNOWN_TARGET", result: { reason: "missing-object" } };

// Plan.md D6 step 7. `digest` covers the untracked files that the apply restores.
async function applyStatus(ctx: ObserveContext): Promise<Fact<{ digest: string; records: StatusRecord[] }>> {
  const bytes = await statusBytes(ctx, stashApplyStatusArgs());
  if (!("value" in bytes)) return bytes;
  const records = statusRecords(bytes.value, ctx.workspace.objectFormat, true);
  return records === null ? MALFORMED : { value: { digest: sha256(bytes.value), records } };
}

// Plan.md D6 step 3 (FR-032). `parts` holds W, H, I, and U when it exists. Research.md R3: the tree check misses a missing blob, so the object walk runs too.
// The tree answers decide before the walk result. The value is the tree object ID of each part.
async function objectsCheck(ctx: ObserveContext, parts: readonly string[]): Promise<Fact<string[]> | Refused> {
  const reads = await readWave([treesOf(ctx, parts), walkOf(ctx, parts)]);
  if (isStop(reads)) return reads;
  const [trees, walk] = reads;
  if (!("value" in trees)) return trees;
  return "value" in walk ? trees : walk;
}

async function treesOf(ctx: ObserveContext, parts: readonly string[]): Promise<Fact<string[]> | Refused> {
  const of = ctx.workspace.objectFormat;
  const out = createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM });
  const step = await stepOf(ctx, stashTreesArgs(), out, new TextEncoder().encode(parts.map((part) => `info ${part}^{tree}\0`).join("")));
  if (!("exit" in step)) return step;
  if (out.limited || step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const answers = latin1(out.take()).split("\0");
  if (answers.pop() !== "" || answers.length !== parts.length) return MALFORMED;
  const trees: string[] = [];
  for (const [i, answer] of answers.entries()) {
    // git-cat-file(1): a name that does not resolve gives `<name> missing`.
    if (answer === `${parts[i]}^{tree} missing`) return MISSING;
    const m = /^([0-9a-f]+) tree (?:0|[1-9][0-9]*)$/.exec(answer);
    if (m === null || !isObjectId(m[1]!, of)) return MALFORMED;
    trees.push(m[1]!);
  }
  return { value: trees };
}

async function walkOf(ctx: ObserveContext, parts: readonly string[]): Promise<Fact<null> | Refused> {
  const of = ctx.workspace.objectFormat;
  const [w, h, ...rest] = parts as [string, string, ...string[]];
  const listed = createCollector({ maxBytes: STATUS_LISTING_BYTES, maxRecords: STATUS_LISTING_RECORDS, separator: 0x0a });
  const walk = await stepOf(ctx, stashObjectsArgs([w, ...rest], h, of), listed);
  if (!("exit" in walk)) return walk;
  if (listed.limited) return unavailable("limit");
  if (walk.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const text = latin1(listed.take());
  if (text !== "" && !text.endsWith("\n")) return MALFORMED;
  let missing = false;
  for (const line of text === "" ? [] : text.slice(0, -1).split("\n")) {
    const mark = line.startsWith("?");
    if (!isObjectId(mark ? line.slice(1) : line, of)) return MALFORMED;
    missing ||= mark;
  }
  return missing ? MISSING : { value: null };
}

// One bounded `-z` listing. The record bound counts NUL-ended fields, so a `--raw` record counts twice. `records: false` keeps the byte bound only.
async function listing(ctx: ObserveContext, args: string[], records = true): Promise<Fact<Uint8Array> | Refused> {
  const out = createCollector({ maxBytes: STATUS_LISTING_BYTES, ...(records ? { maxRecords: STATUS_LISTING_RECORDS, separator: 0 } : {}) });
  const step = await stepOf(ctx, args, out);
  if (!("exit" in step)) return step;
  if (out.limited) return unavailable("limit");
  return step.exit.exitCode === 0 ? { value: out.take() } : { code: "GIT_FAILED" };
}

// git-ls-tree(1) with `-z`: `<mode> SP <type> SP <object> TAB <path>` NUL. `-r` gives no `tree` record. A `commit` record is a gitlink, so it names no blob.
function untrackedRecords(stdout: Uint8Array, of: ObjectFormat): { blob: string | null; path: string }[] | null {
  const raw = latin1(stdout);
  if (raw === "") return [];
  if (!raw.endsWith("\0")) return null;
  const out: { blob: string | null; path: string }[] = [];
  for (const record of raw.slice(0, -1).split("\0")) {
    const m = /^[0-7]{6} (blob|commit) ([0-9a-f]+)\t([^]+)$/.exec(record);
    if (m === null || !isObjectId(m[2]!, of)) return null;
    out.push({ blob: m[1] === "blob" ? m[2]! : null, path: m[3]! });
  }
  return out;
}

// Plan.md D6 step 3 listings: L1 H to W, L2 the index against H (Apply and Pop), L3 the index commit (with `--index`), L4 the Create branch checkout, L5 the records of U.
interface Listings {
  hw: RawRecord[];
  ix: RawRecord[];
  ic: RawRecord[];
  co: RawRecord[];
  ut: { blob: string | null; path: string }[];
}

// Plan.md D6 step 3c (research.md R18 M1): the blobs that H reaches and Git reads. The walk of step 3b leaves out each object that H reaches.
// Mode `000000` names no object, and a gitlink names a commit of another repository.
function blobsOf(l: Listings): string[] {
  const b = new Set<string>();
  const side = (mode: string, oid: string) => {
    if (mode !== "000000" && mode !== GITLINK) b.add(oid);
  };
  const changed = new Set(l.hw.map((x) => x.path));
  const added = new Set(l.hw.filter((x) => x.status === "A").flatMap((x) => leadingFolders(x.path)));
  for (const x of l.hw) {
    side(x.srcMode, x.src);
    side(x.dstMode, x.dst);
  }
  for (const x of l.ix) if (changed.has(x.path)) side(x.dstMode, x.dst);
  // Directory rename detection reads the H blob of a path that the branch deleted from a folder where W adds a file (merge-ort.c `collect_rename_info`).
  for (const x of l.ix) if (x.status === "D" && leadingFolders(x.path).some((f) => added.has(f))) side(x.srcMode, x.src);
  for (const x of l.ic) {
    side(x.srcMode, x.src);
    side(x.dstMode, x.dst);
  }
  for (const x of l.co) side(x.dstMode, x.dst);
  for (const x of l.ut) if (x.blob !== null) b.add(x.blob);
  return [...b];
}

// git-cat-file(1) `--batch-command -Z` `info`: `<oid> missing`, or `<oid> SP <type> SP <size>`. Each answer ends with NUL.
async function blobsCheck(ctx: ObserveContext, oids: readonly string[]): Promise<Fact<null> | Refused> {
  if (oids.length === 0) return { value: null };
  const out = createCollector({ maxBytes: STATUS_LISTING_BYTES });
  const step = await stepOf(ctx, stashTreesArgs(), out, new TextEncoder().encode(oids.map((x) => `info ${x}\0`).join("")));
  if (!("exit" in step)) return step;
  if (out.limited) return unavailable("limit");
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const answers = latin1(out.take()).split("\0");
  if (answers.pop() !== "" || answers.length !== oids.length) return MALFORMED;
  for (const [i, answer] of answers.entries()) {
    if (answer === `${oids[i]} missing`) return MISSING;
    if (!answer.startsWith(`${oids[i]} blob `) || !/^(?:0|[1-9][0-9]*)$/.test(answer.slice(oids[i]!.length + 6))) return MALFORMED;
  }
  return { value: null };
}

// Plan.md D6 step 5 (FR-014, research.md R18 M2). Git restores U with `checkout-index` without `-f` after its tracked step, also after a conflict or a refused merge.
// So an entry at a candidate is in the way unless the step removes it (R). A path that the step writes (E) is in the way of a path of U, and a written file is in the way of a leading folder.
// `seen` holds the step 7 status paths. `flagged` holds the index paths with the assume-unchanged or skip-worktree bit. Paths stay byte strings until the facts request.
async function untrackedCheck(ctx: ObserveContext, l: Listings, create: boolean, seen: ReadonlySet<string>, flagged: ReadonlySet<string>): Promise<Fact<null> | Refused> {
  const candidates = new Set<string>();
  const writes = new Set<string>();
  for (const { path } of l.ut) {
    for (const folder of leadingFolders(path)) candidates.add(folder);
    candidates.add(path);
    writes.add(path);
  }
  if (candidates.size === 0) return { value: null };
  const paths = [...candidates];
  const known = await pathFacts(ctx, paths);
  if (!("value" in known)) return known;
  const sorted = sortFacts({ paths, writes }, known.value.facts);
  if (sorted === "unknown") return unavailable("unreadable");
  const hw = new Map(l.hw.map((x) => [x.path, x.status]));
  const ix = new Set(l.ix.map((x) => x.path));
  const co = new Map(l.co.map((x) => [x.path, x.status]));
  // Apply and Pop: the merge result equals W where the index and the working file equal H. Create branch: the checkout leaves the index at H.
  // Research.md R18 M2-i: status shows no edit of a file with either bit, but Git's merge checks the file and refuses, so R never holds such a path.
  const removed = (p: string) => !flagged.has(p) && (create ? hw.get(p) === "D" || (co.get(p) === "D" && !hw.has(p)) : hw.get(p) === "D" && !ix.has(p) && !seen.has(p));
  const written = new Map([...l.hw, ...l.co.filter((x) => !hw.has(x.path))].filter((x) => x.status !== "D").map((x) => [x.path, x.dstMode]));
  const below = new Set([...written.keys()].flatMap(leadingFolders));
  const entries = new Set(sorted.entries);
  // Research.md R18 M2-g known limit: a folder at a path of U stays in the way, also when the step empties it.
  const folders = new Set(sorted.folders);
  const found = paths.filter((p) => (entries.has(p) && !removed(p)) || folders.has(p) || (writes.has(p) ? written.has(p) || below.has(p) : (written.get(p) ?? GITLINK) !== GITLINK));
  if (found.length === 0) return { value: null };
  return { refused: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths: found.slice(0, IN_THE_WAY_PATHS).map((p) => known.value.texts.get(p)!), more: Math.max(0, found.length - IN_THE_WAY_PATHS) } };
}

// Plan.md D6 step 9 (FR-038): Git's merge refuses an untracked file in the way. With no word, it replaces an ignored file and deletes a submodule or a nested repository.
// `seen` holds the step 7 status paths. A tracked file without a status record is no local file, so it costs no read. Status leaves out a changed submodule, so a gitlink stays a candidate.
// `sparse` holds the index paths with the skip-worktree bit. Status shows no edit there.
async function replacedCount(ctx: ObserveContext, l: Listings, written: readonly RawRecord[], seen: ReadonlySet<string>, sparse: ReadonlySet<string>): Promise<Fact<Ignored> | Refused> {
  const outside = await outsideCheck(ctx, [...new Set([...l.hw, ...written].map((x) => x.path))].filter((path) => sparse.has(path)));
  if (!("value" in outside)) return outside;
  // The index mode of each path. The Create branch checkout starts from a clean index.
  const index = new Map([...l.ix.map((x) => [x.path, x.dstMode] as const), ...l.co.map((x) => [x.path, x.srcMode] as const)]);
  const clean = (x: RawRecord) => {
    const mode = index.get(x.path) ?? x.srcMode;
    return mode !== "000000" && mode !== GITLINK && !seen.has(x.path);
  };
  return replacedBy(ctx, [...written, ...l.co].filter((x) => x.status !== "D" && !clean(x)), "ask");
}

const isStaged = (x: StatusRecord) => (x.kind === "1" || x.kind === "2") && x.record[2] !== ".";

async function treePaths(ctx: ObserveContext, commit: string): Promise<Fact<string[]> | Refused> {
  const tree = await listing(ctx, stashUntrackedArgs(commit, ctx.workspace.objectFormat));
  if (!("value" in tree)) return tree;
  const held = untrackedRecords(tree.value, ctx.workspace.objectFormat);
  return held === null ? MALFORMED : { value: held.map((x) => x.path) };
}

// True: the merge of W and the other side can write a path that `hw` does not name. `hw` and `ix`: the changes of W and of the other side since H. `ours` and `w`: all paths of the two sides.
// `moved`: Git moves an added file into the new folder when the other side renamed its folder. merge-ort.c `dirs_removed`: only a folder that the other side empties can have a new name.
// `clash`: the other name of a file that `clashes`, and with `sparse` the skip-worktree path to which the other side renamed a file.
type Paths = () => Promise<Fact<readonly string[]> | Refused>;
async function otherPaths(hw: readonly RawRecord[], ix: readonly RawRecord[], ours: Paths, w: Paths, sparse: boolean): Promise<Fact<{ moved: boolean; clash: boolean }> | Refused> {
  const emptied = async (adds: readonly RawRecord[], other: readonly RawRecord[], kept: Paths): Promise<Fact<boolean> | Refused> => {
    if (!other.some((x) => x.status === "A")) return { value: false };
    const gone = new Set(other.filter((x) => x.status === "D").flatMap((x) => leadingFolders(x.path)));
    const both = adds.filter((x) => x.status === "A").flatMap((x) => leadingFolders(x.path)).filter((folder) => gone.has(folder));
    if (both.length === 0) return { value: false };
    const paths = await kept();
    if (!("value" in paths)) return paths;
    const there = new Set(paths.value.flatMap(leadingFolders));
    return { value: both.some((folder) => !there.has(folder)) };
  };
  let moved = await emptied(hw, ix, ours);
  if ("value" in moved && !moved.value) moved = await emptied(ix, hw, w);
  if (!("value" in moved)) return moved;
  const modes = (records: readonly RawRecord[]) => new Map(records.filter((x) => x.status !== "D").map((x) => [x.path, x.dstMode]));
  const [mine, theirs] = [modes(ix), modes(hw)];
  return { value: { moved: moved.value, clash: clashes(theirs, mine) || clashes(mine, theirs) || (sparse && ix.some((x) => x.status === "D" && theirs.has(x.path))) } };
}

// Feature 004 plan.md D3: true when the reapply of Switch with stash can write a path that no local change names. W does not exist at the review, so no read gives that path.
export async function reapplyMoves(ctx: ObserveContext, from: string, target: string): Promise<Fact<boolean>> {
  const of = ctx.workspace.objectFormat;
  // A bound of these reads must not refuse a switch that Git can do.
  const asked = (f: Exclude<Fact<boolean>, { value: boolean }> | Refused): Fact<boolean> => ("refused" in f ? { value: true } : f);
  const reads = await listings(ctx, [changedPathsArgs(from, target, of), resetCandidatesArgs(from, of), assumedArgs()]);
  if (!("value" in reads)) return asked(reads);
  const [ix, files] = reads.value.slice(0, 2).map((x) => rawRecords(x!, of)) as [RawRecord[] | "malformed", RawRecord[] | "malformed"];
  const sparse = assumedOf(reads.value[2]!, "sS");
  if (ix === "malformed" || files === "malformed" || sparse === "malformed") return MALFORMED;
  // `diff-index -R` gives the working file as the old side.
  const hw = files.map((x): RawRecord => ({ path: x.path, status: x.status === "A" ? "D" : x.status === "D" ? "A" : x.status, srcMode: x.dstMode, src: x.dst, dstMode: x.srcMode, dst: x.src }));
  const stashed = async (): Promise<Fact<string[]> | Refused> => {
    const head = await treePaths(ctx, from);
    if (!("value" in head)) return head;
    const changed = new Set(hw.map((x) => x.path));
    return { value: [...head.value.filter((path) => !changed.has(path)), ...hw.filter((x) => x.status !== "D").map((x) => x.path)] };
  };
  const other = await otherPaths(hw, ix, () => treePaths(ctx, target), stashed, sparse.length > 0);
  return "value" in other ? { value: other.value.moved || other.value.clash } : asked(other);
}

// Plan.md D6 step 9: the files that the merge of Apply and Pop writes. Without `otherPaths`, an entry costs no merge, and L1 holds each written path.
// `git merge-tree` reads HEAD, and Git's merge reads the index. No read gives the tree of the index, so a staged change refuses here. `sure`: false when no read gives all paths, and L1 is the answer.
async function writtenFiles(ctx: ObserveContext, l: Listings, [w, h]: readonly [string, string], tags: Uint8Array, staged: boolean): Promise<Fact<{ records: readonly RawRecord[]; sure: boolean }> | Refused> {
  const of = ctx.workspace.objectFormat;
  const other = await otherPaths(l.hw, l.ix, async () => ({ value: assumedOf(tags, INDEX_TAGS) as string[] }), () => treePaths(ctx, w), assumedOf(tags, "sS").length > 0);
  if (!("value" in other)) return other;
  const { moved, clash } = other.value;
  const unknown = { value: { records: l.hw, sure: false } };
  if (!moved && !clash) return { value: { records: l.hw, sure: true } };
  if (staged) return moved ? unavailable("dirty-tree") : unknown;
  const head = await settled(ctx.signal, captureHead(ctx.runner, ctx));
  if (isStop(head) || "code" in head) return head;
  if ("failed" in head) return { code: head.failed };
  if (head.state === "unborn") return { code: "GIT_FAILED" };
  const step = await writtenTree(ctx, h, w, { ours: head.oid, noReplace: true });
  if (!("value" in step)) return step;
  if (step.value === null) return unknown;
  // Git 2.55 and 2.56 `builtin/stash.c` `do_apply_stash`.
  const named = await namedListing(ctx, changedPathsArgs(head.oid, step.value.tree, of, true), [head.oid, h, w], async () => ({ value: { [head.oid]: "Updated upstream", [w]: "Stashed changes" } }));
  if (!("value" in named)) return named;
  const records = rawRecords(named.value.listing, of);
  return records === "malformed" ? MALFORMED : { value: { records, sure: named.value.sure } };
}

// Plan.md D6 step 8 (FR-015; Git 2.56 `builtin/stash.c` `do_apply_stash`). `trees` holds the trees of W, H, and I.
// If the I tree differs from the H tree and the index tree, `--index` resets the index to HEAD first.
// The merge then refuses an index tree other than HEAD. Git does not restore the index.
// A status record of kind `1` or `2` with `X` other than `.` is a staged change. Step 4 refuses unmerged entries first.
async function stagedCheck(ctx: ObserveContext, records: readonly StatusRecord[], trees: readonly string[], i: string): Promise<Fact<null> | Refused> {
  const staged = records.some(isStaged);
  if (!staged || trees[1] === trees[2]) return { value: null };
  const step = await stepOf(ctx, stashIndexTreeArgs(i, ctx.workspace.objectFormat), createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM }));
  if (!("exit" in step)) return step;
  // git-diff-index(1) `--quiet` implies `--exit-code`: 0 without a difference, 1 with one.
  return step.exit.exitCode === 0 ? { value: null } : step.exit.exitCode === 1 ? unavailable("staged-changes") : { code: "GIT_FAILED" };
}

// Plan.md D6 and D7: `index` is true when the apply step passes `--index`. `base` is the commit or the empty tree that the Create branch checkout starts from, and `name` is the new branch; both are null for Apply and Pop.
type ApplyStep = { index: boolean; base: string | null; name: string | null };

const bytesOf = (x: Fact<Uint8Array> | Refused | null) => (x !== null && "value" in x ? x.value : null);

// The listings of one read wave. 001 contract §5 "Deadline outcomes": a read at its deadline closes the Job of the other reads, so it decides first. Then the first failure in order decides.
async function listings(ctx: ObserveContext, wave: readonly (string[] | null)[]): Promise<Fact<(Uint8Array | null)[]> | Refused> {
  const reads = await Promise.all(wave.map((args, n) => (args === null ? null : listing(ctx, args, n < 5))));
  return firstEnd(reads.map((x) => (x === null || "value" in x ? null : x)), isDeadlineStop) ?? { value: reads.map(bytesOf) };
}

// Plan.md D6 steps 1 to 5 and 7 to 9. Create branch takes steps 1 to 5, 7, and 9 (plan.md D7). Wave A starts every read at once.
// Wave B starts when steps 1 and 2 pass (T121). Its listings also wait for step 4, and its checkout check for step 7. Every read of both waves ends before the checks.
// A read result decides only at its own step, and a deadline decides first (plan.md D4). The checks keep this order: LOCKED, name, step 1, step 2, trees, walk, step 4, listings, parse, blob check, status failure, step 5, step 8, step 9.
// `way` is the Create branch checkout in-the-way result. Its caller checks it after `local-changes`, so it runs only without a tracked record. `replaced` is the step 9 result, which decides last.
async function applyFacts(ctx: WorkbenchContext, oid: string, step: ApplyStep): Promise<Fact<{ entry: StashRecord; digest: string; records: StatusRecord[]; way: Fact<Ignored> | Refused | null; replaced: Fact<Ignored> | Refused }> | Refused> {
  const [listed, indexed, statused] = [stashList(ctx), conflicted(ctx), applyStatus(ctx)];
  const of = ctx.workspace.objectFormat;
  const create = step.base !== null;
  const waveB = async () => {
    const list = await listed;
    if (!("value" in list)) return list;
    const entry = entryOf(list.value, oid);
    if (!("value" in entry)) return entry;
    const e = entry.value;
    // Plan.md D3 "Parts": Git's `assert_stash_like` needs parents 1 and 2. Git ignores parents beyond 3.
    if (e.parents.length < 2) return unavailable("not-stash-like");
    const parts = [e.oid, ...e.parents.slice(0, 3)];
    const [w, h, i, u] = parts as [string, string, string, string | undefined];
    const checkout = step.base === null ? null : changedPathsArgs(step.base, h, of, true);
    // `--raw` gives a `U` record for an unmerged path, so the listings start only without an unmerged entry.
    // The last read gives the index tags of steps 5 and 9 (`ls-files -v`, as `inTheWayCheck`). It lists every index entry, so only the byte bound applies.
    const wave = [changedPathsArgs(h, w, of, true), create ? null : stashIndexArgs(h, of), step.index ? stashIndexCommitArgs(i, of) : null, checkout, u === undefined ? null : stashUntrackedArgs(u, of), assumedArgs()];
    const second = await readWave([
      objectsCheck(ctx, parts),
      indexed.then((index) => listings(ctx, "value" in index ? wave : [])),
      checkout === null ? null : statused.then((status) => ("value" in status && !tracked(status.value.records) ? inTheWayCheck(ctx, [checkout]) : null)),
    ]);
    return isStop(second) ? second : { e, i, second };
  };
  const first = await readWave([lockRefusal(ctx), step.name === null ? null : newName(ctx, step.name), indexed, statused, waveB()]);
  if (isStop(first)) return first;
  const [locked, fresh, index, status, later] = first;
  if (locked !== null) return locked;
  if (fresh !== null && !("value" in fresh)) return fresh;
  if (!("second" in later)) return later;
  const { e, i, second: [objects, reads, way] } = later;
  if (!("value" in objects)) return objects;
  if (!("value" in index)) return index;
  if (!("value" in reads)) return reads;
  const raw = reads.value.slice(0, 4).map((x) => rawRecords(x ?? new Uint8Array(), of));
  const ut = untrackedRecords(reads.value[4] ?? new Uint8Array(), of);
  // git-ls-files(1) `-v`: a lowercase tag marks the assume-unchanged bit, and `S` the skip-worktree bit.
  const flagged = assumedOf(reads.value[5] ?? new Uint8Array(), "hsmS");
  const sparse = assumedOf(reads.value[5] ?? new Uint8Array(), "sS");
  if (raw.includes("malformed") || ut === null || flagged === "malformed" || sparse === "malformed") return MALFORMED;
  const [hw, ix, ic, co] = raw as RawRecord[][];
  const l: Listings = { hw: hw!, ix: ix!, ic: ic!, co: co!, ut };
  const blobs = await blobsCheck(ctx, blobsOf(l));
  if (!("value" in blobs)) return blobs;
  if (!("value" in status)) return status;
  const seen = new Set(status.value.records.map((x) => x.path));
  const restore = await untrackedCheck(ctx, l, create, seen, new Set(flagged));
  if (!("value" in restore)) return restore;
  // Create branch refuses each tracked record (D7). Its checkout leaves the index at H, so its apply never takes this path.
  if (step.index && !create) {
    const staged = await stagedCheck(ctx, status.value.records, objects.value, i);
    if (!("value" in staged)) return staged;
  }
  // Without a Create branch checkout check, the review refuses already.
  const written = create ? { value: { records: l.hw, sure: true } } : await writtenFiles(ctx, l, [e.oid, e.parents[0]!], reads.value[5] ?? new Uint8Array(), status.value.records.some(isStaged));
  if (isStop(written)) return written;
  const counted = create && (way === null || !("value" in way)) ? { value: NONE_IGNORED } : "value" in written ? await replacedCount(ctx, l, written.value.records, seen, new Set(sparse)) : written;
  const replaced = "value" in counted && "value" in written && !written.value.sure ? { value: { ...counted.value, unchecked: true as const } } : counted;
  return { value: { entry: e, ...status.value, way, replaced } };
}

// Plan.md O-14: `localChanges` is `parseWorktreeStatus(bytes).tracked > 0`, the records that are no `?` record.
const tracked = (records: readonly StatusRecord[]) => records.some((x) => x.kind !== "?");

async function applyObserve(ctx: WorkbenchContext, p: PayloadOf<ApplyAction>): Promise<Observation<ApplyBound>> {
  const facts = await applyFacts(ctx, p.stash, { index: p.restoreIndex, base: null, name: null });
  if (!("value" in facts)) return facts;
  const { entry: e, digest, records, replaced } = facts.value;
  if (!("value" in replaced)) return replaced;
  return { bound: { oid: e.oid, restoreIndex: p.restoreIndex, digest, ignoredReplaced: replaced.value }, plan: { selector: e.selector, message: e.message, localChanges: tracked(records), ...ignoredPlan(replaced.value) } };
}

// Data-model §8 `changed` and `conflicted`: the paths whose status record differs between the reads around the steps, and the paths of unmerged records.
function changedPaths(before: readonly StatusRecord[], after: readonly StatusRecord[]): { changed: string[]; conflicted: string[] } {
  const was = new Map(before.map((x) => [x.path, x.record]));
  const now = new Set(after.map((x) => x.path));
  return {
    changed: [...after.filter((x) => was.get(x.path) !== x.record), ...before.filter((x) => !now.has(x.path))].map((x) => x.path),
    conflicted: after.filter((x) => x.kind === "u").map((x) => x.path),
  };
}

// Contract Δ5 "In-the-way paths in a result": the count and the first IN_THE_WAY_PATHS paths as UTF-8 display text.
const shown = (paths: readonly string[]) => ({ count: paths.length, paths: paths.slice(0, IN_THE_WAY_PATHS).map((path) => Buffer.from(path, "latin1").toString("utf8")) });

const NOTHING_REMOVED = { value: { removed: [] as Removed[], exact: false } };

async function applyRun(r: WorkbenchRun, p: PayloadOf<ApplyAction | "stash-branch">, b: ApplyBound | BranchBound): Promise<void> {
  const { action } = p;
  const name = p.action === "stash-branch" ? p.name : null;
  // Contract Δ3 "Run input" rule 2: `run()` refuses a `stash-branch` run without a name before this step.
  if ("start" in b && name === null) throw new Error("stash-branch run without a branch name");
  const branch = "start" in b ? { ...b, name: name! } : null;
  // Pop and Create branch remove the entry (plan.md D8).
  const remove = action !== "stash-apply";
  const index: Fact<{ fingerprint: string }> = branch === null ? await indexState(r.ctx) : { value: r.before.index };
  if (!("value" in index)) return r.refuse(index);
  // Plan.md D6 step 8: only this digest detects a file staged after the review, and Git's `--index` apply loses its staged version. So no read runs beside or after it.
  // The records also give `changed`.
  const pre = await applyStatus(r.ctx);
  if (isStop(pre)) return r.refuse(pre);
  if (!("value" in pre) || pre.value.digest !== b.digest) {
    const settled = await r.reconcile([]);
    if (settled === null) return r.unknown({ code: "GIT_FAILED" }, { action });
    if (settled.canceled) return r.finish({ type: "no-effects", observed: "canceled" }, { action });
    if ("value" in pre) return r.finish({ type: "no-effects", observed: "failed", code: "STALE_REVIEW" }, { action, reason: "stash-changed" });
    return r.finish({ type: "no-effects", observed: "failed", ...pre }, { action });
  }
  const of = r.ctx.workspace.objectFormat;
  const ends: StepEnd[] = [];
  // Plan.md D7: Create branch first runs the 004 checkout of the new branch at H, without replace refs (research.md R18 G3). A failed checkout starts no apply.
  const checkout = branch === null ? null : await r.step(createSwitchArgs(branch.name, branch.start, of, true), "branch");
  if (checkout !== null) ends.push(checkout);
  const switched = checkout === null || checkout.exit?.exitCode === 0;
  const end = switched ? await r.step(stashApplyOidArgs(p.stash, of, "start" in b || b.restoreIndex), "stash-apply") : null;
  if (end !== null) ends.push(end);
  const exited = end?.exit?.exitCode === 0;
  // Spec FR-017 and FR-024: the removal runs only after an apply with exit 0 and a fresh index read with no unmerged entry.
  let gate: Fact<unknown> | null = null;
  let drop: Awaited<ReturnType<typeof dropStep>> | null = null;
  if (remove && exited) {
    const index = await indexState(r.q);
    gate = index;
    if ("value" in index && index.value.unmerged === 0) {
      drop = await dropStep(r, p.stash);
      if ("end" in drop) ends.push(drop.end);
    }
  }
  const settled = await r.reconcile(ends);
  if (settled === null) return r.unknown({ code: "GIT_FAILED" }, { action });
  // A failed read before the drop leaves no fact about the list. A Cancel there keeps the entry (004 data-model §3, `kept-not-found`).
  const broken = gate !== null && !("value" in gate) ? gate : drop !== null && !("end" in drop) && !("stale" in drop) && !(isStop(drop) && drop.stop === "canceled") ? drop : null;
  if (broken !== null) return r.unknown(broken as Failure | Stop, { action });
  const ran = drop !== null && "end" in drop ? drop : null;
  const observing = observe(r.q, killed(ends));
  const [observed, status, seen, locks] = await Promise.all([observing, applyStatus(r.q), ran === null ? NOTHING_REMOVED : removal(r, ran.before, p.stash, killed([ran.end]), observing), refLocks(r.q, ran === null ? [] : [ran.end])]);
  // 001 contract §5 "Deadline outcomes": a read at its deadline closes the Job of the other reads.
  if (!("value" in observed) || !("value" in status) || !("value" in seen) || !("value" in locks)) return r.unknown(firstEnd([observed, status, seen, locks].map((f) => ("value" in f ? null : f)), isDeadlineStop)!, { action });
  const o = observed.value;
  const { removed, exact } = seen.value;
  const unmerged = o.index.unmerged > 0;
  const stale = drop !== null && "stale" in drop;
  const dropExited = ran?.end.exit?.exitCode === 0;
  const dropped = removed.some((x) => x.oid === p.stash);
  const refs = branch === null ? [] : changedRefs(r.before.refs, o.refs);
  // Create branch: a new branch or a moved HEAD is an effect, also when the apply failed (004 `switch.ts` outcome).
  const moved = branch !== null && (refs.length > 0 || !Bun.deepEquals(o.head, r.before.head, true));
  // Plan.md D8 step 4: a drop with exit 0 removed an entry, also when no read saw which (the position-0 race).
  const changed = o.lock || locks.value.length > 0 || status.value.digest !== b.digest || o.index.fingerprint !== index.value.fingerprint || removed.length > 0 || dropExited || moved;
  const locked = locks.value.length > 0 ? { locks: locks.value } : {};
  // Data-model §9 and 004 data-model §3: a drop that did not finish keeps the entry as `kept-not-found`.
  const state = dropped ? "dropped" : unmerged ? "kept-conflicts" : !switched ? "kept-failed-checkout" : !exited ? "kept-failed-apply" : !remove ? "kept" : stale || dropExited ? "kept-stash-changed" : "kept-not-found";
  const paths = changedPaths(pre.value.records, status.value.records);
  const stash = { oid: p.stash, state };
  const applied = exited && !unmerged;
  // Data-model §9 Pop and Create branch: the list changed before the drop, or another named entry left and the reviewed entry stays. An empty removal is failed-with-effects (D8 step 4).
  const differing = remove && applied && (stale || (dropExited && !dropped && removed.length > 0));
  const failed = !switched ? checkout : !exited ? end : ran !== null && !dropExited ? ran.end : null;
  const done = remove ? differing || (applied && dropExited && exact) : applied;
  if (branch !== null) {
    // Plan.md D7: HEAD is the new branch at H.
    const onBranch = Bun.deepEquals(o.head, { state: "branch", target: `refs/heads/${branch.name}`, oid: branch.start }, true);
    const result = { action, head: o.head, refs, stash, changed: shown(paths.changed), conflicted: shown(paths.conflicted), removed, ...locked };
    return conclude(r, { done, intended: !differing && !o.lock && onBranch, changed, canceled: settled.canceled, failed }, result);
  }
  // Spec FR-019 and plan.md D6: Git exited non-zero and changed nothing.
  const retryWithoutIndex = p.action !== "stash-branch" && p.restoreIndex && end !== null && end.exit !== null && end.exit.exitCode !== null && end.exit.exitCode !== 0 && !changed;
  const result = { action, stash, changed: shown(paths.changed), conflicted: shown(paths.conflicted), retryWithoutIndex, ...(action === "stash-pop" ? { removed, ...locked } : {}) };
  conclude(r, { done, intended: !differing && !o.lock, changed, canceled: settled.canceled, failed }, result);
}

for (const action of ["stash-apply", "stash-pop"] as const) {
  registerWorkbenchAction<ApplyAction, ApplyBound>(action, { alone: true, observe: (ctx, p) => applyObserve(ctx, p), started: () => action, observeBefore: false, run: applyRun });
}

registerWorkbenchAction<"stash-branch", BranchBound>("stash-branch", {
  precheck: (p) => (p.name === null ? null : nameRefusal(p.name)),
  async observe(ctx, p, { head }) {
    // Research.md R18 G1: with no HEAD commit, Git's checkout starts from the empty tree (builtin/checkout.c `merge_working_tree`).
    const base = head.state === "unborn" ? EMPTY_TREE[ctx.workspace.objectFormat] : head.oid;
    const facts = await applyFacts(ctx, p.stash, { index: true, base, name: p.name });
    if (!("value" in facts)) return facts;
    const { entry: e, digest, records, way, replaced } = facts.value;
    // Plan.md D7 (U-5): a tracked record refuses, by the rule of `localChanges`.
    if (tracked(records)) return unavailable("local-changes");
    const start = e.parents[0]!;
    // Plan.md D7: the in-the-way check of the 004 Discard switch for the checkout from `base` to H. Without a tracked record, `applyFacts` ran it.
    if (!("value" in way!)) return way!;
    if (!("value" in replaced)) return replaced;
    return { bound: { oid: e.oid, start, digest, ignoredReplaced: replaced.value }, plan: { selector: e.selector, message: e.message, start, ...ignoredPlan(replaced.value) } };
  },
  started: () => "stash-branch",
  run: applyRun,
});
