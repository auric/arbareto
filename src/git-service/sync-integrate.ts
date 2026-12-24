// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 003 contract Δ3 `sync` steps of `pull`, `integrate`, `abort`, `continue`, and `skip`, data-model §6 to §8, and plan.md D6 and D7.
// Cancel is never rollback. Each outcome comes from exit codes, porcelain fields, the markers, and the refs, HEAD, and index reads around each step.

import type { ErrorCode, SyncUnavailableReason } from "../contracts/errors";
import { DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, HISTORY_COMMIT_OBJECT_BYTES } from "../contracts/limits";
import type { OperationEvent } from "../contracts/outcome";
import { batchCommandArgs } from "./commands";
import { createCollector, firstEnd, isDeadlineStop, type Collector } from "./git-runner";
import { captureHead } from "./history";
import { HEADER_BYTES, parseCommitObjects } from "./history-parser";
import { isStop, settled, stepOf, type Fact, type Failure, type ObserveContext, type Stop } from "./hunk-publish";
import { asks } from "./in-the-way";
import type { Head, OperationState } from "./snapshot";
import { abortArgs, aheadBehindArgs, continueArgs, fastForwardArgs, mergeArgs, mergeMessageArgs, quitArgs, rebaseArgs, rewordArgs, skipArgs, type IntegrationKind } from "./sync-commands";
import { decidePull, parseAheadBehind, type FetchUpdate, type ModeSource, type PullDecision } from "./sync-parsers";
import { missingMessages, notedReword, noteReword, openOffers, rebaseFacts, removePlan, runningPlans, settleOffers, type PlanMeta, type RebaseFacts } from "./rebase-state";
import { copyRefs, gitPathExists, gitPathOf, indexState, listRefs, pullCheck, refKey, sequencerMarker, stopCommit, todoDigest, todoFacts, type IndexState, type RefListing, type SyncBinding, type SyncContext } from "./sync-review";
import { ancestorArgs, mergeMessageInput } from "./workbench-commands";
import type { changes, FetchRemote, fetchObserved, FetchStep, fetchVerdict, notStarted, Remedy, StepEnd } from "./sync";
import type { ConfigEntry } from "./trust";

type Refs = RefListing;
// Feature 010 contract Δ2: Abort of a cherry-pick or a revert runs in its own phase.
export type StepPhase = "sync-fetch" | "sync-merge" | "sync-rebase" | "sync-push" | "sync-continue" | "sync-cherry-pick" | "sync-revert";

// The step helpers of one `sync` operation (`sync.ts` `execute`). `q` reads with a signal that never aborts (contract §8).
export interface SyncSteps {
  ctx: ObserveContext & { rebasePlans?: string };
  q: SyncContext;
  binding: SyncBinding;
  entries: readonly ConfigEntry[];
  refuse(ending: { code: ErrorCode; reason?: Failure["reason"]; result?: unknown } | Stop): void;
  finish(event: OperationEvent, result: unknown): void;
  unknown(f: Failure | Stop, result: unknown): void;
  // Enters `reconciling`. True: the operation passed `cancel-requested`.
  enter(deadline: boolean): boolean;
  // Feature 023 plan.md D9: `rebasePlan` selects the `rebase` policy of an own rebase.
  step(args: string[], phase: StepPhase, counters: Record<string, number>, remedy: Remedy, stdout: Collector, policy: "remote" | "integrate", rebasePlan?: string): Promise<StepEnd>;
  remedyOf(template: string, values: Record<string, string>, userInfo: boolean): Remedy;
  processEnded(ends: readonly StepEnd[]): Promise<boolean>;
  keepTarget(kind: "remote", target: string): void;
  // Contract Δ3: the fetch of a pull uses the fetch step and the fetch verdict of `fetch`.
  fetchStep(remote: FetchRemote, counters: Record<string, number>, entries: readonly ConfigEntry[]): Promise<FetchStep>;
  fetchRemedy(entries: readonly ConfigEntry[], remote: string): Remedy;
  notStarted: typeof notStarted;
  fetchVerdict: typeof fetchVerdict;
  fetchObserved: typeof fetchObserved;
  changes: typeof changes;
}

export const INTEGRATIONS: readonly string[] = ["pull", "integrate", "abort", "continue", "skip"];

const HEADS = "refs/heads/";
const REMOTES = "refs/remotes/";
const exact = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// Data-model §7.
type Integration =
  // `review-required`: Git would replace files of the user, so the pull stopped before its integrate step. The review of `integrate` asks or refuses.
  | { state: "none" | "up-to-date" | "mode-required" | "review-required" | "done" }
  | { state: "stopped"; operation: IntegrationKind; unmerged: number; outputTail?: string }
  | { state: "refused"; outputTail: string };

export interface Observed {
  refs: Refs;
  head: Head;
  index: IndexState;
  state: OperationState;
  // Contract §8: a killed Git can leave its `index.lock`, and then the working files can hold a partial checkout.
  lock: boolean;
}

const headFact = (h: Awaited<ReturnType<typeof captureHead>> | Stop | Failure): Fact<Head> => (isStop(h) ? h : "code" in h ? h : "failed" in h ? { code: h.failed } : { value: h });

// Contract Δ3 `sync` step 7: the refs listing, HEAD, the index, the markers, and the unmerged count. Feature 004 `runWorkbench` reconciles with it too.
export async function observe(q: ObserveContext, killed: boolean): Promise<Fact<Observed>> {
  const [refs, head, index] = await Promise.all([listRefs(q), settled(q.signal, captureHead(q.runner, q)).then(headFact), indexState(q)]);
  // 001 contract §5 "Deadline outcomes": a read at its deadline closes the Job of the other reads.
  if (!("value" in refs) || !("value" in head) || !("value" in index)) return firstEnd([refs, head, index].map((f) => ("value" in f ? null : f)), isDeadlineStop)!;
  const state = await settled(q.signal, q.reader.operationState(q, index.value.unmerged > 0));
  if (typeof state === "object") return "refused" in state ? { code: state.refused } : state;
  if (state === "canceled" || state === "deadline") return { stop: "deadline" };
  const lock = killed ? await gitPathExists(q, "index.lock") : { value: false };
  if (!("value" in lock)) return lock;
  return { value: { refs: refs.value, head: head.value, index: index.value, state, lock: lock.value } };
}

// The parents of one commit from `cat-file --batch-command -Z`.
export async function parentsOf(q: ObserveContext, oid: string): Promise<Fact<string[]>> {
  const out = createCollector({ maxBytes: HISTORY_COMMIT_OBJECT_BYTES + HEADER_BYTES + 2 });
  const step = await stepOf(q, batchCommandArgs(), out, new TextEncoder().encode(`contents ${oid}\0`));
  if (!("exit" in step)) return step;
  if (out.limited || step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const parsed = parseCommitObjects(out.take(), [oid], q.workspace.objectFormat).objects[0];
  return parsed === undefined ? { code: "MALFORMED_GIT_OUTPUT" } : { value: parsed.parents };
}

// Plan.md D6 step 3 and D8: `rev-list --left-right --count <a>...<b>` with the 30 s read deadline.
export async function count(ctx: ObserveContext, a: string, b: string): Promise<Fact<{ ahead: number; behind: number }>> {
  const out = createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM });
  const step = await stepOf(ctx, aheadBehindArgs(a, b, ctx.workspace.objectFormat), out);
  if (!("exit" in step)) return step;
  if (out.limited || step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const counts = parseAheadBehind(out.take());
  return counts === null ? { code: "MALFORMED_GIT_OUTPUT" } : { value: counts };
}

// Plan.md D6 step 6. True: the observed HEAD is the result that the decision expects.
async function integrated(q: ObserveContext, d: Extract<PullDecision, { kind: "fast-forward" | "merge" | "rebase" }>, head: Head, branch: string, u: string): Promise<Fact<boolean>> {
  if (head.state !== "branch" || head.target !== `${HEADS}${branch}`) return { value: false };
  if (d.kind === "fast-forward") return { value: head.oid === u };
  if (d.kind === "rebase") {
    const counted = await count(q, head.oid, u);
    return "value" in counted ? { value: counted.value.behind === 0 } : counted;
  }
  if (head.oid === u && d.ff !== "--no-ff") return { value: true };
  const parents = await parentsOf(q, head.oid);
  return "value" in parents ? { value: parents.value.length > 1 && parents.value.includes(u) } : parents;
}

// The `-m` item of a preview. Git's own merge writes the `fmt-merge-msg` text without its final LF into MERGE_MSG, and `-m` keeps a final LF.
export const previewItem = (preview: string): string => (preview.endsWith("\n") ? preview.slice(0, -1) : preview);

// O-3 and feature 004 plan.md D5: the `fmt-merge-msg` preview of the line that `git merge <short name>` builds (builtin/merge.c `merge_name`).
// `limited`: the preview holds more than `maxBytes` bytes.
export async function mergePreview(ctx: ObserveContext, ref: string, oid: string, maxBytes: number): Promise<Fact<string> | { limited: true }> {
  const out = createCollector({ maxBytes });
  const step = await stepOf(ctx, mergeMessageArgs(), out, new TextEncoder().encode(mergeMessageInput(ref, oid, ctx.workspace.objectFormat)));
  if (!("exit" in step)) return step;
  // More bytes than the bound came, also when the runner then ended Git.
  if (out.limited) return { limited: true };
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  try {
    const text = exact.decode(out.take());
    return previewItem(text) === "" || text.includes("\0") ? { code: "MALFORMED_GIT_OUTPUT" } : { value: text };
  } catch {
    return { code: "MALFORMED_GIT_OUTPUT" };
  }
}

// The `-m` item. Null: the upstream is no remote-tracking ref, so D5 does not apply and Git writes its own default message.
async function mergeMessage(ctx: ObserveContext, ref: string, oid: string): Promise<Fact<string | null>> {
  if (!ref.startsWith(REMOTES)) return { value: null };
  const preview = await mergePreview(ctx, ref, oid, DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
  if ("limited" in preview) return { code: "GIT_FAILED" };
  return "value" in preview ? { value: previewItem(preview.value) } : preview;
}

// The integrate step of a decision (plan.md D6 step 5).
function integrateStep(d: Extract<PullDecision, { kind: "fast-forward" | "merge" | "rebase" }>, ref: string, message: string | null, guard: boolean): { args: string[]; phase: StepPhase } {
  if (d.kind === "fast-forward") return { args: fastForwardArgs(ref, guard), phase: "sync-merge" };
  if (d.kind === "merge") return { args: mergeArgs(ref, d.ff, message, guard), phase: "sync-merge" };
  return { args: rebaseArgs(ref, d.rebaseMerges), phase: "sync-rebase" };
}

// The contract Δ3 remedy of a step. The options are constants, so only the ref and the merge message are remedy values.
// The quoting rule refuses the LF of a merge message, so that remedy is text only (contract §4 "Quoting rule").
export function stepRemedy(s: Pick<SyncSteps, "remedyOf">, args: readonly string[], ref?: string): Remedy {
  const at = args.indexOf("-m");
  const words = (ref === undefined ? args.slice(1) : args.slice(1, -1)).map((word, i) => (at > 0 && i === at) ? "{message}" : word);
  const values = { ...(ref === undefined ? {} : { ref }), ...(at > 0 ? { message: args[at + 1]! } : {}) };
  return s.remedyOf(`& {git} --no-lazy-fetch -C {root} ${words.join(" ")}${ref === undefined ? "" : " {ref}"}`, values, false);
}

// Data-model §7: the state after an integrate process. Null: Git was stopped, and no merge or rebase is in progress.
function integrationOf(end: StepEnd, o: Observed): Integration | null {
  if (o.state === "merging" || o.state === "rebasing" || o.state === "cherry-picking" || o.state === "reverting") return { state: "stopped", operation: o.state, unmerged: o.index.unmerged };
  const exitCode = end.exit?.exitCode ?? null;
  if (exitCode === 0) return { state: "done" };
  return exitCode === null ? null : { state: "refused", outputTail: end.outputTail };
}

// Contract Δ3 `sync` for `pull` and `integrate`, plan.md D6.
async function runPull(s: SyncSteps): Promise<void> {
  const { ctx, q, binding: b } = s;
  const signal = ctx.signal;
  const payload = b.payload as Extract<SyncBinding["payload"], { action: "pull" | "integrate" }>;
  const action = payload.action;
  const mode = payload.mode ?? null;
  const head = b.head as Extract<Head, { state: "branch" }>;
  const branch = head.target.slice(HEADS.length);
  const upstream = b.upstream!;
  const remote = b.remotes[0]!;

  const listed = await listRefs(ctx);
  if (!("value" in listed)) return s.refuse(listed);
  const before = listed.value;
  const ends: StepEnd[] = [];
  let fetch: { remotes: FetchRemote[]; observed: ReturnType<SyncSteps["changes"]> } | undefined;
  let all: FetchUpdate[] = [];
  let fetchFailure: { code?: ErrorCode; remedy?: Remedy; stopped: boolean; failedRemote: boolean } | null = null;

  // ---- The D3 fetch of a pull ----
  if (action === "pull") {
    const r = s.notStarted(remote);
    const step = await s.fetchStep(r, {}, s.entries);
    if (step.end === null) {
      if (step.putty !== null) return s.refuse({ code: "PUTTY_UNAVAILABLE", result: { reason: step.putty.reason, program: step.putty.program, path: step.putty.path } });
      if (step.refused !== null) return s.refuse({ code: step.refused });
      return s.refuse({ stop: "canceled" });
    }
    ends.push(step.end);
    fetch = { remotes: [r], observed: [] };
    all = step.all;
    const v = s.fetchVerdict([r], { malformed: new Set(step.malformed ? [remote] : []), limit: step.limit, putty: null, refused: step.refused }, signal.aborted);
    if (v.failed) {
      const remedy = v.failedRemote === undefined || v.stopped ? undefined : s.fetchRemedy(s.entries, remote);
      fetchFailure = { ...(v.code === undefined ? {} : { code: v.code }), ...(remedy === undefined ? {} : { remedy }), stopped: v.stopped, failedRemote: v.failedRemote !== undefined };
    }
  }

  // ---- Plan.md D6 steps 2 to 5 ----
  let fetched = before;
  let counts: { ahead: number; behind: number } | undefined;
  let decision: PullDecision | null = null;
  // Why no integrate step started: a refusal reason, a read failure code, or a cancel.
  let stop: { reason?: SyncUnavailableReason; code?: ErrorCode; canceled?: true } | null = null;
  let integrateEnd: StepEnd | null = null;
  let review = false;
  let indexBefore: IndexState | null = null;
  let remedy: Remedy | undefined;
  const fail = (f: Failure | Stop) => {
    stop = !isStop(f) ? { code: f.code } : f.stop === "canceled" ? { canceled: true } : { code: "DEADLINE" };
  };
  if (fetchFailure === null) {
    const afterFetch = action === "pull" ? await listRefs(ctx) : { value: before };
    const current = action === "pull" ? headFact(await settled(signal, captureHead(ctx.runner, ctx))) : { value: b.head };
    if (!("value" in afterFetch)) fail(afterFetch);
    else if (!("value" in current)) fail(current);
    else {
      fetched = afterFetch.value;
      const u = fetched.oids.get(refKey(upstream.ref));
      // Another process moved HEAD during the fetch, so the bound counts are stale.
      if (!Bun.deepEquals(current.value, b.head, true)) stop = { code: "STALE_REVIEW" };
      else if (u === undefined) stop = { reason: "upstream-gone" };
      else {
        const counted = await count(ctx, head.oid, u);
        if (!("value" in counted)) fail(counted);
        else {
          counts = counted.value;
          decision = decidePull({ ...counts, branch, mode, config: s.entries });
          if (decision.kind === "refused") stop = { reason: decision.reason };
          else if (decision.kind !== "up-to-date" && decision.kind !== "mode-required") {
            // The review of `integrate` ran the check again at the start of this run.
            const { ahead } = counts;
            const d = decision;
            const check = (now: boolean) => (action === "pull" && now ? pullCheck(ctx, d, ahead, head.oid, { ref: upstream.ref, oid: u }, branch, s.entries) : null);
            const [index, message, early] = await Promise.all([indexState(ctx), d.kind === "merge" ? mergeMessage(ctx, upstream.ref, u) : { value: null }, check(ahead === 0)]);
            // `git merge-tree` can meet its deadline and leave an answer. That deadline closes the Job of a read beside it.
            const way = early ?? ("value" in index && "value" in message ? await check(ahead > 0) : null);
            // 001 contract §5 "Deadline outcomes": a read at its deadline closes the Job of the other read.
            if (!("value" in index) || !("value" in message)) fail(firstEnd([index, message, way !== null && !("refused" in way) ? way : null].map((f) => (f === null || "value" in f ? null : f)), isDeadlineStop)!);
            else if (way !== null && !("value" in way) && !("refused" in way)) fail(way);
            else if (signal.aborted) stop = { canceled: true };
            else if (way !== null && ("refused" in way || asks(way.value))) review = true;
            else {
              indexBefore = index.value;
              const { args, phase } = integrateStep(decision, upstream.ref, message.value, b.ignoredReplaced === undefined && b.laterUnchecked === undefined);
              remedy = stepRemedy(s, args, upstream.ref);
              integrateEnd = await s.step(args, phase, {}, remedy, createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM }), "integrate");
              ends.push(integrateEnd);
            }
          }
        }
      }
    }
  }

  // ---- Plan.md D6 step 6 and data-model §8 ----
  const deadline = ends.some((e) => e.exit?.deadline !== undefined);
  const canceled = s.enter(deadline);
  const modeSource: ModeSource | null | undefined = decision === null || decision.kind === "refused" ? undefined : "source" in decision ? decision.source : null;
  const resultOf = (integration: Integration | null, extra: { reason?: SyncUnavailableReason; remedy?: Remedy } = {}) => ({
    action,
    ...(fetch === undefined ? {} : { fetch }),
    ...(counts === undefined ? {} : { counts }),
    ...(integration === null ? {} : { integration }),
    ...(modeSource === undefined ? {} : { modeSource }),
    ...extra,
  });
  if (!(await s.processEnded(ends))) return s.unknown({ code: "GIT_FAILED" }, resultOf(null));
  const killed = integrateEnd !== null && (integrateEnd.exit === null || integrateEnd.exit.exitCode === null);
  const read = await observe(q, killed);
  if (!("value" in read)) return s.unknown(read, resultOf(null));
  const o = read.value;

  if (fetch !== undefined) fetch.observed = s.fetchObserved(before, all, fetchFailure === null ? fetched : o.refs);
  const fetchChanged = s.changes(before, fetchFailure === null ? fetched : o.refs).length > 0;
  // Changes after the fetch: refs, HEAD, the operation state, the index, and a left lock.
  const later = s.changes(fetchFailure === null ? fetched : o.refs, o.refs);
  const moved = later.length > 0 || !Bun.deepEquals(o.head, b.head, true) || o.state !== b.operationState || o.lock || (indexBefore !== null && o.index.fingerprint !== indexBefore.fingerprint);
  const changed = fetchChanged || moved;

  if (fetchFailure !== null) {
    if (fetchFailure.failedRemote) s.keepTarget("remote", remote);
    const result = resultOf({ state: "none" }, fetchFailure.remedy === undefined ? {} : { remedy: fetchFailure.remedy });
    if (changed) return s.finish({ type: "failed-with-effects" }, result);
    if (fetchFailure.stopped) return s.finish({ type: "no-effects", observed: "canceled" }, result);
    return s.finish({ type: "no-effects", observed: "failed", ...(fetchFailure.code === undefined ? {} : { code: fetchFailure.code }) }, result);
  }

  if (integrateEnd === null) {
    const halted = stop as { reason?: SyncUnavailableReason; code?: ErrorCode; canceled?: true } | null;
    if (halted === null && decision !== null && (review || decision.kind === "up-to-date" || decision.kind === "mode-required")) {
      return s.finish(moved || (fetch?.observed.length ?? 0) > 0 ? { type: "differing-effects" } : { type: "intended-effects-confirmed" }, resultOf({ state: review ? "review-required" : (decision.kind as "up-to-date" | "mode-required") }));
    }
    const reason = halted?.reason;
    // Contract Δ9 `SYNC_UNAVAILABLE`: no process starts after the fetch. SyncResult holds no field for the reason (contract gap), so it goes beside the fields.
    const result = resultOf({ state: "none" }, reason === undefined ? {} : { reason });
    if (changed) return s.finish({ type: "failed-with-effects" }, result);
    if (halted?.canceled || (canceled && halted === null)) return s.finish({ type: "no-effects", observed: "canceled" }, result);
    const code: ErrorCode = reason !== undefined ? "SYNC_UNAVAILABLE" : (halted?.code ?? "GIT_FAILED");
    return s.finish({ type: "no-effects", observed: "failed", code }, result);
  }

  const integration = integrationOf(integrateEnd, o);
  const exitCode = integrateEnd.exit?.exitCode ?? null;
  const failedRemedy = integration?.state === "refused" || integrateEnd.exit?.deadline !== undefined ? { remedy: remedy! } : {};
  if (integration?.state === "done" && o.state === "normal") {
    const d = decision as Extract<PullDecision, { kind: "fast-forward" | "merge" | "rebase" }>;
    const check = await integrated(q, d, o.head, branch, fetched.oids.get(refKey(upstream.ref))!);
    if (!("value" in check)) return s.unknown(check, resultOf(integration));
    // The integration moves only the current branch.
    const expected = copyRefs(fetched);
    if (o.head.state === "branch") expected.oids.set(refKey(o.head.target), o.head.oid);
    const unexpected = !check.value || s.changes(expected, o.refs).length > 0 || (fetch?.observed.length ?? 0) > 0;
    return s.finish(unexpected ? { type: "differing-effects" } : { type: "intended-effects-confirmed" }, resultOf(integration));
  }
  if (integration?.state === "stopped" || changed) return s.finish({ type: "failed-with-effects" }, resultOf(integration, failedRemedy));
  if (canceled) return s.finish({ type: "no-effects", observed: "canceled" }, resultOf(integration));
  const code: ErrorCode | undefined = integrateEnd.refused ?? (integrateEnd.exit?.deadline !== undefined ? undefined : exitCode !== null && exitCode !== 0 ? "GIT_FAILED" : integrateEnd.exit?.diagnosticLimit ? "OUTPUT_LIMIT" : "GIT_FAILED");
  return s.finish({ type: "no-effects", observed: "failed", ...(code === undefined ? {} : { code }) }, resultOf(integration, failedRemedy));
}

// The Abort phase of each kind. Skip runs in a rebase and in a cherry-pick sequence.
const ABORT_PHASES: Record<IntegrationKind, StepPhase> = { merging: "sync-merge", rebasing: "sync-rebase", "cherry-picking": "sync-cherry-pick", reverting: "sync-revert" };

// Feature 017 contract Δ4: an Abort of a sequence can move HEAD only back, and any other Abort of a pick, a revert, or a merge keeps it. `--quit` keeps it too.
// Git exits 0 and does not rewind when HEAD moved after the review (sequencer.c `sequencer_rollback`), so the exit code does not decide.
async function returned(q: ObserveContext, b: SyncBinding, head: Head): Promise<Fact<boolean>> {
  if (Bun.deepEquals(head, b.head, true)) return { value: true };
  if (b.sequence === undefined || head.state === "unborn" || b.head.state === "unborn" || !Bun.deepEquals({ ...head, oid: b.head.oid }, b.head, true)) return { value: false };
  const step = await stepOf(q, ancestorArgs(head.oid, b.head.oid, q.workspace.objectFormat), createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM }));
  if (!("exit" in step)) return step;
  // git-merge-base(1) `--is-ancestor`: exit 0 true, exit 1 false.
  return step.exit.exitCode === 0 ? { value: true } : step.exit.exitCode === 1 ? { value: false } : { code: "GIT_FAILED" };
}

// Contract Δ3 `sync` for `abort`, `continue`, and `skip`, plan.md D7. The kind comes from the bound 001 markers.
async function runConflictAction(s: SyncSteps): Promise<void> {
  const { ctx, q, binding: b } = s;
  const action = b.payload.action as "abort" | "continue" | "skip";
  const kind = b.operationState as IntegrationKind;
  const [listed, index, before] = await Promise.all([listRefs(ctx), indexState(ctx), action === "abort" ? { value: null } : stopCommit(ctx, kind)]);
  // 001 contract §5 "Deadline outcomes": a read at its deadline closes the Job of the other read.
  if (!("value" in listed) || !("value" in index) || !("value" in before)) return s.refuse(firstEnd([listed, index, before].map((f) => ("value" in f ? null : f)), isDeadlineStop)!);
  if (ctx.signal.aborted) return s.refuse({ stop: "canceled" });
  const quit = b.quit === true;
  const args = quit ? quitArgs(kind === "rebasing") : action === "abort" ? abortArgs(kind) : action === "continue" ? continueArgs(kind) : skipArgs(kind as "rebasing" | "cherry-picking");
  const phase: StepPhase = quit && kind !== "rebasing" ? "sync-cherry-pick" : action === "continue" ? "sync-continue" : ABORT_PHASES[kind];
  const remedy = stepRemedy(s, args);
  // Spec FR-044: Abort needs no plan, so a plan that the shell or the wrapper refuses cannot stop it.
  const run = (argv: string[]) => s.step(argv, phase, {}, remedy, createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM }), "integrate", action === "abort" ? undefined : b.plan?.id);
  const ends: StepEnd[] = [];
  // Feature 023 plan.md D9: Git's own `--continue` drops the typed message of a Reword whose amend failed. While HEAD does not move, the message is not delivered.
  // Skip drops the row of a Reword without a commit.
  const noted = action !== "abort" && b.plan !== undefined && ctx.rebasePlans !== undefined && "oid" in b.head ? await notedReword(ctx, ctx.rebasePlans, b.plan.id, b.head.oid, action === "continue" ? "reword" : "uncommitted") : { value: null };
  if (!("value" in noted)) return s.refuse(noted);
  let waits = action === "continue" && noted.value !== null;
  const opened = action !== "abort" && b.plan !== undefined && ctx.rebasePlans !== undefined ? await openOffers(ctx.rebasePlans, b.plan.id, action === "skip" ? noted.value : null, b.plan.distroFolder) : { value: null };
  if (!("value" in opened)) return s.refuse(opened);
  if (waits) {
    ends.push(await run(rewordArgs()));
    const head = await settled(q.signal, captureHead(q.runner, q)).then(headFact);
    waits = ctx.signal.aborted || !("value" in head) || Bun.deepEquals(head.value, b.head, true) || typeof ends[0]!.exit?.exitCode !== "number";
    if (!waits) {
      await settleOffers(ctx.rebasePlans!, b.plan!.id, null);
      await openOffers(ctx.rebasePlans!, b.plan!.id, null, b.plan!.distroFolder);
    }
  }
  if (!waits) ends.push(await run(args));
  const end = ends.at(-1)!;

  const canceled = s.enter(end.exit?.deadline !== undefined);
  if (!(await s.processEnded(ends))) return s.unknown({ code: "GIT_FAILED" }, { action });
  const killed = end.exit === null || end.exit.exitCode === null;
  const read = await observe(q, killed);
  if (!("value" in read)) return s.unknown(read, { action });
  const o = read.value;
  // sequencer.c `sequencer_rollback`: after an outside move of HEAD, Abort drops the sequence, exits 0, and keeps HEAD, the index, and CHERRY_PICK_HEAD.
  const sequencer = b.sequence && o.state === "cherry-picking" ? await sequencerMarker(q) : { value: true };
  if (!("value" in sequencer)) return s.unknown(sequencer, { action });
  const plans = ctx.rebasePlans;
  // Feature 023 plan.md D8: Continue and Skip of an own rebase give the 023 outcome in place of `integration`.
  const own = b.plan !== undefined && action !== "abort" ? await ownOutcome(q, b, b.plan, o, plans, end) : null;
  // Feature 023 plan.md D5 "Removal": the rebase of the plan ended, and this operation holds the repository. An `unknown` state keeps the plan.
  if (b.plan !== undefined && plans !== undefined && o.state === "normal") await removePlan(plans, b.plan.id, q);
  if (own !== null && !("value" in own)) return s.unknown(own, { action });
  const ended = own === null ? integrationOf(end, o) : null;
  // A rebase Abort returns to the branch that the rebase started from.
  const back = action === "abort" && kind !== "rebasing" && ended?.state === "done" ? await returned(q, b, o.head) : { value: true };
  if (!("value" in back)) return s.unknown(back, { action });
  // FR-073: Git's text goes with each Abort that did not end the operation, and with a stop that no unmerged path explains.
  const integration: Integration | null = !back.value
    ? { state: "refused", outputTail: end.outputTail }
    : ended?.state === "stopped" && end.outputTail !== "" && (action === "abort" || ended.unmerged === 0)
      ? { ...ended, outputTail: end.outputTail }
      : ended;
  // Unmerged paths without a marker (`conflicted`) belong to no operation. An `unknown` state gives neither field.
  const left = o.state === "unknown" ? null : o.state !== "normal" && o.state !== "conflicted";
  // A merge has no next commit, and an ended operation has no stop.
  const after = action === "abort" || kind === "merging" || left !== true ? null : await stopCommit(q, o.state);
  if (after !== null && !("value" in after)) return s.unknown(after, { action });
  const todo = after === null || b.todo === undefined ? null : await todoDigest(q, o.state);
  if (todo !== null && !("value" in todo)) return s.unknown(todo, { action });
  const advanced = after !== null && (after.value !== before.value || (todo !== null && todo.value !== b.todo));
  // sequencer.c `sequencer_rollback` drops the sequence only when HEAD is not the commit that the sequence left. Without an exit code and an operation, no field names the end.
  const abortEnd = action !== "abort" || integration === null || integration.state === "done" ? null : !back.value || (end.exit?.exitCode === 0 && sequencer.value !== true) ? "head-moved" : left === null ? null : left ? "operation-left" : "no-operation-left";
  const result = { action, ...(integration === null ? {} : { integration }), ...own?.value, ...(after === null ? {} : { stopCommits: { before: before.value, after: after.value, ...(advanced ? { advanced } : {}) } }), ...(abortEnd === null ? {} : { abortEnd }) };
  const changed = s.changes(listed.value, o.refs).length > 0 || !Bun.deepEquals(o.head, b.head, true) || o.state !== b.operationState || o.index.fingerprint !== index.value.fingerprint || o.lock || sequencer.value !== true || !back.value || advanced;
  // Data-model §8: Git exited 0 and no merge or rebase remains. Only the branch of the final HEAD may move.
  // Plan.md D8: no outcome of an own rebase reads the `rebase` exit code.
  if (own !== null ? own.value.outcome !== "stopped" : integration?.state === "done" && o.state === "normal") {
    const expected = copyRefs(listed.value);
    if (b.autostash !== undefined) expected.oids.set("refs/stash", b.autostash);
    if (!quit && o.head.state === "branch" && o.refs.oids.has(refKey(o.head.target))) expected.oids.set(refKey(o.head.target), o.refs.oids.get(refKey(o.head.target))!);
    return s.finish(s.changes(expected, o.refs).length > 0 || (quit && o.index.fingerprint !== index.value.fingerprint) ? { type: "differing-effects" } : { type: "intended-effects-confirmed" }, result);
  }
  if (changed) return s.finish({ type: "failed-with-effects" }, result);
  if (canceled) return s.finish({ type: "no-effects", observed: "canceled" }, result);
  const code: ErrorCode | undefined = end.refused ?? (end.exit?.deadline !== undefined ? undefined : end.exit?.diagnosticLimit ? "OUTPUT_LIMIT" : "GIT_FAILED");
  return s.finish({ type: "no-effects", observed: "failed", ...(code === undefined ? {} : { code }) }, result);
}

type Missing = { messagesMaybeMissing?: string[] };
type OwnOutcome = ({ outcome: "done"; oldTip: string; newTip: string } & Missing) | ({ outcome: "unchanged"; tip: string } & Missing) | { outcome: "stopped"; rebase: RebaseFacts; outputTail?: string };

// Plan.md D8 "Continue and Skip of an own rebase". The first row that matches decides. The old tip comes from the plan `meta.json`.
async function ownOutcome(q: ObserveContext, b: SyncBinding, plan: PlanMeta & { id: string }, o: Observed, plans: string | undefined, end: StepEnd): Promise<Fact<OwnOutcome>> {
  if (o.state === "rebasing") {
    const todo = await todoFacts(q, "rebase-merge/git-rebase-todo");
    if (!("value" in todo)) return todo;
    // An equal todo is the stop from before this run, which its own run noted.
    if (plans !== undefined && "oid" in o.head && !("digest" in todo.value && todo.value.digest === b.todo)) {
      const noted = await noteReword(q, plans, plan.id, o.head.oid);
      if (!("value" in noted)) return noted;
    }
    const dir = await gitPathOf(q, "rebase-merge");
    if (!("value" in dir)) return dir;
    if (plans !== undefined) await settleOffers(plans, plan.id, dir.value);
    const facts = await rebaseFacts(q, o.index.unmerged, plans, "oid" in o.head ? o.head.oid : null);
    if (!("value" in facts)) return facts;
    const { planId: _id, ...rebase } = facts.value;
    return { value: { outcome: "stopped", rebase, ...(end.outputTail === "" ? {} : { outputTail: end.outputTail }) } };
  }
  const tip = o.refs.oids.get(refKey(plan.branch));
  if (o.state !== "normal" || tip === undefined) return { code: "GIT_FAILED" };
  if (plans !== undefined) await settleOffers(plans, plan.id, null);
  const missing = plans === undefined ? { value: {} } : await missingMessages(plans, plan.id, null, null);
  if (!("value" in missing)) return missing;
  return { value: { ...(tip === plan.oldTip ? { outcome: "unchanged", tip } : { outcome: "done", oldTip: plan.oldTip, newTip: tip }), ...missing.value } };
}

export function runIntegration(s: SyncSteps): Promise<void> {
  const action = s.binding.payload.action;
  return action === "pull" || action === "integrate" ? runPull(s) : runConflictAction(s).finally(() => runningPlans.delete(s.binding.plan?.id ?? ""));
}
