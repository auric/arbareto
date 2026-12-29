// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 004 contract Δ3 `reviewWorkbench` and `runWorkbench`, data-model §2, and plan.md D2.
// Each action module registers its reads and steps with `registerWorkbenchAction`. A token is one use, and `runWorkbench` consumes it only after validation.

import type { MutationStarted, ProcessContext } from "../contracts/channel";
import type { Phase, Response, ServiceRequest } from "../contracts/envelope";
import { TERMINAL_STATES, type ErrorCode } from "../contracts/errors";
import { APPROVAL_LIFETIME_MS, DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, SUBMODULE_UPDATE_CEILING_MS } from "../contracts/limits";
import type { OperationEvent } from "../contracts/outcome";
import { buildRemedyCommand, type RemedyValue } from "../contracts/remedy-command";
import { hasUrlUserInfo, type StallRemedy } from "../contracts/submodules";
import type { SubmoduleReviewer } from "./submodule-review";
import type { CommitChanges } from "./commit-changes";
import type { ComparisonReader } from "./comparison";
import type { Exclusion } from "./exclusion";
import { createCollector, PROCESS_LIMITS, RunnerRefusal, type FileMoveRequest, type FileMoveResult, type FileToolsRunner, type GitExit, type KeyFilesRequest, type KeyFilesResult, type SyncRunner } from "./git-runner";
import { captureHead, sharedListing, type HistoryReaderOptions, type ReadHistoryTarget } from "./history";
import { enterReconciling, isStop, settled, type Failure, type PublishContext, type Stop } from "./hunk-publish";
import { reviewIgnoreSave, runIgnoreSave, type IgnoreSaveBound } from "./ignore";
import type { OperationRegistry } from "./operations";
import { contextOf } from "./read-steps";
import type { Workspace } from "./registration";
import type { Head, OperationState, ReadInstallation } from "./snapshot";
import { trackStall } from "./stall";
import type { WorkspaceReader } from "./status";
import { stepStderr } from "./submodule-update";
import { runMarked, STEP_REMEDY_TEXT } from "./sync";
import { observe, type Observed } from "./sync-integrate";
import { heldElsewhere, readWorktrees, refTarget, revCount, unavailable, unresolvedRefusal, type Refused } from "./ref-facts";
import { readWave, type ReviewOutcome } from "./sync-review";
import { controlledHook, type ListingOutcome, type Trust, type TrustListing } from "./trust";
import { processEnd } from "./wsl-files";

export type WorkbenchPayload = Extract<ServiceRequest, { operation: "reviewWorkbench" }>["payload"];
export type WorkbenchAction = WorkbenchPayload["action"];
export type PayloadOf<A extends WorkbenchAction> = Extract<WorkbenchPayload, { action: A }>;
type RunRequest = Extract<ServiceRequest, { operation: "runWorkbench" }>;

// Feature 008 plan.md D13: the in-process observer of a revert run. `path` holds the base64 path bytes. Production passes none.
// `before-index`: right before `publishIndex` (plan.md D7), with the first path of the index part. `checkout-index`: after plan.md D5a step 2, with the first path of the batch.
export interface RevertCheckpoint {
  step: "before-index" | "checkout-index" | "before-write";
  path: string;
  operationId: string;
}

// The context of a handler. Its reader also maps an entry of a shown snapshot and reads the workspace. Its runner also sends the `wslFiles` walks.
// Feature 008 plan.md D3: `comparisons` gives `revert-lines` the retained comparison.
// Feature 012 data-model §3: `commits` gives the History actions the retained listing entry and the retained patch.
export type WorkbenchContext = PublishContext & {
  reader: Pick<WorkspaceReader, "operationState" | "entry" | "readWorkspace" | "selection" | "bisectFiles" | "worktreeMarkers">;
  comparisons: Pick<ComparisonReader, "get">;
  commits: Pick<CommitChanges, "entry" | "shown" | "listing">;
  revertCheckpoint?: (checkpoint: RevertCheckpoint) => Promise<void> | void;
  // Feature 015 plan.md D8: the in-process observer right before a stash removal step. Production passes none.
  stashCheckpoint?: (step: "before-drop") => Promise<void> | void;
  // Feature 025 plan.md D4 to D6: the 004 row facts, the active fact, and the 001 FR-050 program list of the submodule rows.
  submodules: Pick<SubmoduleReviewer, "observe">;
  // Feature 025 plan.md D7: the value that the run of `token` kept, or undefined for another repository, an unknown token, or no kept value.
  kept(token: string): unknown;
  // Feature 025 plan.md D4: the in-process observer right before the fresh check of each Git step. Production passes none.
  submoduleManageCheckpoint?: (step: number) => Promise<void> | void;
  // Feature 023 plan.md D5: `<launch directory>/rebase-plans`. Without it, `interactive-rebase` gets SERVICE_UNAVAILABLE.
  rebasePlans?: string;
  // Feature 023 plan.md D15: the in-process observer between the run's observe and Git's start. Production passes none.
  rebaseCheckpoint?: (step: "before-git") => Promise<void> | void;
};

// Contract Δ3 "Every review reads": the HEAD capture, the operation markers, and the trust listing.
export interface Common {
  head: Head;
  operationState: OperationState;
  listing: TrustListing;
}

// `token: false`: the review gives the plan and issues no token (feature 010 plan.md D3 open review).
export type Observation<B> = { bound: B; plan: Record<string, unknown>; token?: false } | Refused | Failure | Stop;

// One `integrate` step. `exit` is null when no process started or the runner refused it.
export interface StepEnd {
  exit: GitExit | null;
  canceled: boolean;
  refused: ErrorCode | null;
  outputTail: string;
}

export interface StepOptions {
  context?: ProcessContext;
  counters?: Record<string, number>;
  // Feature 025 plan.md D3: the submodule path of a clone step. The step runs under the policy `network` and reports Git's percent with phase `update`.
  network?: string;
  // Feature 023 plan.md D13: the plan of a `rebase` policy step.
  rebasePlan?: string;
  // Feature 022 contract Δ3 `remote-prune`: the `update-ref --stdin -z` commands.
  input?: Uint8Array;
}

// The step helpers of one `runWorkbench` operation. `q` reads with a signal that never aborts (contract §8).
export interface WorkbenchRun {
  ctx: WorkbenchContext;
  q: WorkbenchContext;
  common: Common;
  // The refs, HEAD, index, and markers right before the first step.
  before: Observed;
  // A step after a Cancel starts no process and ends `canceled`. `context` defaults to the registered workspace; contract Δ6 `worktreeAdd` and `globalConfig` pass their binding.
  step(args: string[], phase: Phase, options?: StepOptions): Promise<StepEnd>;
  // A progress event for a step without a Git process. Feature 005 contract Δ2: `delete-files` carries its counters.
  progress(phase: Phase, counters?: Record<string, number>): void;
  // Enters `reconciling` after the steps. Null: a WSL step gave no process-end fact, so the outcome stays unknown.
  reconcile(ends: readonly StepEnd[]): Promise<{ canceled: boolean } | null>;
  // Feature 015 contract Δ8: ends the run before any step with no result, as a stop of the run observation does.
  refuse(f: Failure | Stop): void;
  finish(event: OperationEvent, result: unknown): void;
  // Feature 025 plan.md D7: keeps a value with the consumed token of this run until the workspace release.
  keep(value: unknown): void;
  unknown(f: Failure | Stop, result: unknown): void;
  // Contract §4 "Quoting rule": the remedy command, or null for a WSL Git or no selected Git.
  remedy(template: string, values: Record<string, RemedyValue>): string | null;
  // Feature 013 contract Δ4: the shell passes `fileMove` only under a `started` `rename-file` marker.
  fileMove(request: FileMoveRequest): Promise<FileMoveResult>;
  // Feature 022 contract Δ5: the shell passes `keyFiles` only under a `started` `remote-change` marker.
  keyFiles(request: KeyFilesRequest): Promise<KeyFilesResult>;
}

// Feature 015 T121: an `alone` handler reads no `Common` fact. Its `observe` starts with the HEAD capture and the operation-state read.
export type WorkbenchHandler<A extends WorkbenchAction, B> = HandlerSteps<A, B> &
  ({ alone?: false; observe(ctx: WorkbenchContext, payload: PayloadOf<A>, common: Common): Promise<Observation<B>> } | { alone: true; observe(ctx: WorkbenchContext, payload: PayloadOf<A>): Promise<Observation<B>> });

interface HandlerSteps<A extends WorkbenchAction, B> {
  // Contract Δ3 refusals from the payload and the retained comparisons alone. They come before any Git process.
  precheck?(payload: PayloadOf<A>, w: Workspace, sources: Pick<WorkbenchContext, "comparisons" | "commits">): Refused | null;
  // Contract Δ6: the `action` of the `started` frame.
  started(payload: PayloadOf<A>): NonNullable<MutationStarted["action"]>;
  // False: the frame skips the `before` read after the run observation, and the run reads no `before`. The run observation of contract Δ3 `runWorkbench` step 2 stays.
  // Feature 005 plan.md D2: an action that runs no repository Git process before its reconcile read, because the run observation reads the index.
  // Feature 015 plan.md D2: `stash-push` and `stash-drop`, because their outcomes compare only fresh reads with the bound.
  // Feature 015 T122: `stash-apply` and `stash-pop`, because they compare only the index, and read it themselves.
  observeBefore?: false;
  run(r: WorkbenchRun, payload: PayloadOf<A>, bound: B): Promise<void>;
}

const handlers = new Map<string, WorkbenchHandler<WorkbenchAction, unknown>>();

// The dispatcher of contract Δ3. An action without a handler gets SERVICE_UNAVAILABLE. The result puts the earlier handler back.
export function registerWorkbenchAction<A extends WorkbenchAction, B>(action: A, handler: WorkbenchHandler<A, B>): () => void {
  const earlier = handlers.get(action);
  handlers.set(action, handler as unknown as WorkbenchHandler<WorkbenchAction, unknown>);
  return () => void (earlier === undefined ? handlers.delete(action) : handlers.set(action, earlier));
}

// Contract Δ3 "Common refusals": these actions also run while an operation is in progress. `worktree-remove` checks its own worktree.
// Feature 005 contract Δ3: `ignore-save` keeps the exception of the 004 action `ignore`, because Save changes no Git state (spec FR-046).
const IN_PROGRESS_ALLOWED: ReadonlySet<string> = new Set(["choose-side", "mergetool", "config-save", "worktree-prune", "worktree-remove", "ignore-save"]);

// Contract Δ7 "Mutation trust": `config-save` runs no repository program, so it needs no class. `mergetool` takes the class `mergetool`.
// Every other action takes the class `workbench`.
// Feature 005 contract Δ7: `delete` and `ignore-save` run no repository program either. Feature 008 contract Δ7: neither do the revert actions.
// Feature 012 contract Δ2: a History action holds the 008 marker of its writes. The file actions can delete, and the line actions never delete.
export const HISTORY_MARKERS = {
  "history-revert-files": "revert-files",
  "history-reset-files": "revert-files",
  "history-cherry-pick-files": "revert-files",
  "history-reset-to-commit-files": "revert-files",
  "history-revert-lines": "revert-lines",
  "history-cherry-pick-lines": "revert-lines",
} as const satisfies Partial<Record<WorkbenchAction, NonNullable<MutationStarted["action"]>>>;
export type HistoryAction = keyof typeof HISTORY_MARKERS;
// Feature 012 contract Δ3: the History actions join the 008 frame, its stale reasons, and its fact refusals.
const REVERT_ACTIONS = ["revert-lines", "revert-files", "revert-unstaged", ...(Object.keys(HISTORY_MARKERS) as HistoryAction[])] as const;
const REVERTS: ReadonlySet<string> = new Set(REVERT_ACTIONS);
// Feature 013 contract Δ2: `rename-file` and `stop-tracking` run no repository program either.
// Feature 017 research.md P2: Git runs no hook for an upstream write.
const CLASSLESS: ReadonlySet<string> = new Set(["config-save", "delete", "ignore-save", ...REVERT_ACTIONS, "rename-file", "stop-tracking", "set-upstream", "unset-upstream", "submodule-leftovers"]);
// Feature 025 contract Δ7: `submodule-leftovers` starts no Git step.
// Feature 022 research.md R6: `git remote rename` and `git remote remove` run the `reference-transaction` hook. The other remote changes start no hook.
const HOOKED_REMOTE_CHANGES: ReadonlySet<string> = new Set(["rename", "remove"]);
const classOf = (p: { action: string; change?: { kind: string } }): "workbench" | "mergetool" | null => {
  if (p.action === "remote-change") return HOOKED_REMOTE_CHANGES.has(p.change?.kind ?? "") ? "workbench" : null;
  return CLASSLESS.has(p.action) ? null : p.action === "mergetool" ? "mergetool" : "workbench";
};
// Plan.md O-20: the result of a trust refusal by the trust listing of this repository.
const REPOSITORY_GATE = { trustGate: "repository" } as const;
// Feature 005 contract Δ9 `STALE_REVIEW` reasons of each action.
// Feature 008 contract Δ9: `revert-changed`.
// Feature 015 contract Δ9 and plan.md D2: `stash-changed`.
const STASH_ACTIONS: readonly WorkbenchAction[] = ["stash-push", "stash-apply", "stash-pop", "stash-drop", "stash-branch"];
// Feature 024 contract Δ3 and spec FR-004: any difference of a bisect bound gives `bisect-changed`, a HEAD change too.
const BISECT_ACTIONS: readonly WorkbenchAction[] = ["bisect-start", "bisect-mark", "bisect-next", "bisect-stop"];
// Feature 025 contract Δ1.
const SUBMODULE_MANAGE: ReadonlySet<string> = new Set(["submodule-add", "submodule-sync", "submodule-init", "submodule-remove", "submodule-leftovers"]);
const STALE_REASONS: Readonly<Record<string, string>> = {
  delete: "files-changed",
  "ignore-save": "ignore-changed",
  ...Object.fromEntries(REVERT_ACTIONS.map((a) => [a, "revert-changed"])),
  ...Object.fromEntries(STASH_ACTIONS.map((a) => [a, "stash-changed"])),
  ...Object.fromEntries(BISECT_ACTIONS.map((a) => [a, "bisect-changed"])),
  "interactive-rebase": "range-changed",
  // Feature 022 data-model §5.
  "remote-change": "stale-remote",
  "remote-prune": "prune-stale",
  // Feature 017 contract Δ6.
  "delete-tag": "tag-changed",
};
// The observation refusals of each feature 005 and 008 action that name a changed bound fact (contract Δ3 review refusals). Another refusal passes through.
// Feature 008 data-model §2: the reviewed revert passed every file, support, and profile refusal, so such a refusal at the run is a changed bound fact.
// It also keeps the run result in RunWorkbenchResult, which has no form for a review refusal value.
const REVERT_FACTS: readonly ErrorCode[] = ["STALE_SELECTION", "WORKBENCH_UNAVAILABLE", "UNSUPPORTED_COMPARISON", "UNSUPPORTED_HUNK_PROFILE"];
// Feature 013: `rename-file` and `stop-tracking` take the 008 review refusals, so LOCKED keeps its guidance at the run.
// Feature 022 contract `RemoteChangeRun`: a run-time bound-token change gives `stale-remote`. The `remote-prune` plan refusals keep `prune-stale`. Spec FR-013: OPERATION_IN_PROGRESS passes through.
const FACT_REFUSALS: Readonly<Record<string, readonly ErrorCode[]>> = { delete: ["STALE_SELECTION"], "ignore-save": ["STALE_REVIEW"], "remote-change": ["STALE_REVIEW", "WORKBENCH_UNAVAILABLE"], "remote-prune": ["UNKNOWN_TARGET", "INVALID_REQUEST"], ...Object.fromEntries([...REVERT_ACTIONS, "rename-file", "stop-tracking"].map((a) => [a, REVERT_FACTS])) };
// Feature 015 contract Δ3 "Run input" (0.1.8): the field that a run of the action can carry, and the WORKBENCH_UNAVAILABLE reasons that this field alone can cause.
// Any other action takes no field. `reserved-name` comes from the precheck, so it never reaches `staleOf`.
type RunInput = { field: "message" | "name"; reasons: readonly string[] };
const RUN_INPUT: Readonly<Record<string, RunInput>> = {
  "stash-push": { field: "message", reasons: ["message-size"] },
  "stash-branch": { field: "name", reasons: ["invalid-name", "name-exists"] },
};

// Contract §8: a step whose process was ended can leave `index.lock`, so the reconciliation read checks it.
export const killed = (ends: readonly StepEnd[]): boolean => ends.some((end) => end.exit === null || end.exit.exitCode === null);

// Data-model §7 rows after the steps. `done`: every step ran and exited 0. `failed`: the step that stopped the action.
export function conclude(r: WorkbenchRun, f: { done: boolean; intended: boolean; changed: boolean; canceled: boolean; failed: StepEnd | null }, result: Record<string, unknown>): void {
  const tail = !f.done && f.failed !== null ? { outputTail: f.failed.outputTail } : {};
  if (f.done) return r.finish(f.intended ? { type: "intended-effects-confirmed" } : { type: "differing-effects" }, result);
  if (f.changed) return r.finish({ type: "failed-with-effects" }, { ...result, ...tail });
  if (f.canceled) return r.finish({ type: "no-effects", observed: "canceled" }, result);
  const end = f.failed;
  // Undefined takes the recorded DEADLINE cause.
  const code: ErrorCode | undefined = end?.refused ?? (end?.exit?.deadline !== undefined ? undefined : end?.exit?.diagnosticLimit ? "OUTPUT_LIMIT" : "GIT_FAILED");
  r.finish({ type: "no-effects", observed: "failed", ...(code === undefined ? {} : { code }) }, { ...result, ...tail });
}

// ---- Feature 005 ignore Save (contract Δ3 `ignore-save`, Δ6 `fileReplace`, plan.md D10) ----

registerWorkbenchAction<"ignore-save", IgnoreSaveBound>("ignore-save", {
  // Contract Δ3: the editor text holds LF line ends only, so a CR byte gives INVALID_REQUEST before any Git process.
  precheck: (p) => (Buffer.from(p.text, "base64").includes(0x0d) ? { refused: "INVALID_REQUEST" } : null),
  async observe(ctx, p) {
    const review = await reviewIgnoreSave(ctx, { target: p.target, text: new Uint8Array(Buffer.from(p.text, "base64")), expected: p.expected, lineEnding: p.lineEnding });
    if (isStop(review)) return review;
    if ("code" in review) return review.reason !== undefined ? { refused: review.code, result: { reason: review.reason } } : { code: review.code };
    return review;
  },
  started: (p) => (p.target === "gitignore" ? "ignore-save-gitignore" : "ignore-save-exclude"),
  observeBefore: false,
  async run(r, _p, bound) {
    const { ctx, q } = r;
    r.progress("ignore-save");
    // Contract §11: an `interrupted` WSL reply waits for the process-end fact before the fresh read.
    const outcome = await runIgnoreSave(
      { runner: ctx.runner, operationId: ctx.operationId, signal: ctx.signal, workspace: ctx.workspace, replacer: ctx.runner },
      bound,
      (interrupted) => r.reconcile(interrupted ? [{ exit: null, canceled: ctx.signal.aborted, refused: null, outputTail: "" }] : []),
      () => q.reader.readWorkspace({ operationId: q.operationId, signal: q.signal, installation: q.installation, workspace: q.workspace, refresh: false }),
    );
    if (outcome.event.type === "reconciliation-read-failed") return r.unknown({ code: outcome.event.code }, outcome.result);
    r.finish(outcome.event, outcome.result);
  },
});

// ---- Tokens (data-model §2) ----

interface Issued {
  repositoryId: string;
  generation: number;
  // Null after the run that consumed the token ends. Only a repeat run reads a consumed token, and it needs `repositoryId` and `consumed` alone.
  payload: WorkbenchPayload | null;
  head: Head;
  operationState: OperationState;
  trust: { fingerprint: string; required: boolean };
  bound: unknown;
  // `noTree` of the review context. A later run of the token gets the same set.
  noTree: ReadonlySet<string>;
  issuedAt: number;
  consumed: string | null;
  kept?: unknown;
  // The accepted run that validates the token. Until it consumes the token or ends, a second run gets its repeat answer (contract §2).
  running: string | null;
}

type Accepted = { ok: true; entry: Issued } | { ok: false; code: "UNKNOWN_TARGET" | "APPROVAL_EXPIRED" } | { ok: false; consumed: string };

type Full = { common: Common; bound: unknown; plan: Record<string, unknown>; token?: false };

export interface WorkbenchOptions extends Pick<HistoryReaderOptions, "listingTuple"> {
  runner: PublishContext["runner"] & Pick<FileToolsRunner, "fileMove"> & Pick<SyncRunner, "keyFiles">;
  trust: Trust;
  reader: WorkbenchContext["reader"];
  comparisons: WorkbenchContext["comparisons"];
  commits: WorkbenchContext["commits"];
  registry: OperationRegistry;
  exclusion: Exclusion;
  respond: (response: Response) => unknown;
  // Test seam only. Production uses the monotonic `performance.now()` for the 60 s lifetime.
  now?: () => number;
  // Test seam only. Production never sets it.
  revertCheckpoint?: WorkbenchContext["revertCheckpoint"];
  // Test seam only. Production never sets it.
  stashCheckpoint?: WorkbenchContext["stashCheckpoint"];
  submodules: WorkbenchContext["submodules"];
  // Test seam only. Production never sets it.
  submoduleManageCheckpoint?: WorkbenchContext["submoduleManageCheckpoint"];
  rebasePlans?: string;
  // Test seam only. Production never sets it.
  rebaseCheckpoint?: WorkbenchContext["rebaseCheckpoint"];
}

export function createWorkbench(o: WorkbenchOptions) {
  const { registry } = o;
  const now = o.now ?? (() => performance.now());
  const sources = {
    reader: o.reader,
    comparisons: o.comparisons,
    commits: o.commits,
    submodules: o.submodules,
    ...(o.revertCheckpoint === undefined ? {} : { revertCheckpoint: o.revertCheckpoint }),
    ...(o.stashCheckpoint === undefined ? {} : { stashCheckpoint: o.stashCheckpoint }),
    ...(o.submoduleManageCheckpoint === undefined ? {} : { submoduleManageCheckpoint: o.submoduleManageCheckpoint }),
    ...(o.rebasePlans === undefined ? {} : { rebasePlans: o.rebasePlans }),
    ...(o.rebaseCheckpoint === undefined ? {} : { rebaseCheckpoint: o.rebaseCheckpoint }),
  };
  const tokens = new Map<string, Issued>();
  const keptFor = (repositoryId: string) => (token: string): unknown => {
    const e = tokens.get(token);
    return e?.repositoryId === repositoryId ? e.kept : undefined;
  };

  // Contract §2: a run that ends before the consumption releases the token. Its terminal response comes before the `finally` of `execute`.
  // The registry removes only records that sent their terminal response, so a missing record ended too.
  const ended = (operationId: string): boolean => {
    const state = registry.get(operationId)?.state;
    return state === undefined || (TERMINAL_STATES as readonly string[]).includes(state);
  };

  // Contract §9 acceptance order: a consumed token answers the repeat before any other check. So does a token in use by another run.
  function accept(token: string, self: string | null = null): Accepted {
    const e = tokens.get(token);
    if (e === undefined) return { ok: false, code: "UNKNOWN_TARGET" };
    const holder = e.consumed ?? (e.running !== null && !ended(e.running) ? e.running : null);
    if (holder !== null && holder !== self) return { ok: false, consumed: holder };
    if (now() - e.issuedAt > APPROVAL_LIFETIME_MS) return { ok: false, code: "APPROVAL_EXPIRED" };
    return { ok: true, entry: e };
  }

  // The class flag of an action in a listing. An action without a class needs no approval.
  // Feature 023 plan.md D13: a Reword step runs `pre-commit`, which the class `workbench` does not list.
  const required = (payload: WorkbenchPayload, listing: Pick<TrustListing, "approvalRequired" | "hooks">): boolean => {
    const cls = classOf(payload);
    return cls !== null && (listing.approvalRequired[cls] || (payload.action === "interactive-rebase" && controlledHook(listing, "pre-commit")));
  };

  // Contract Δ3 reads. `list` gives the trust listing: shared or own for a review, own for `runWorkbench`.
  async function observeAll(ctx: WorkbenchContext, payload: WorkbenchPayload, list: () => Promise<ListingOutcome>): Promise<Full | Refused | Failure | Stop> {
    const handler = handlers.get(payload.action)!;
    const listed = await settled(ctx.signal, list());
    if (!("ok" in listed)) return listed;
    if (!listed.ok) return "stop" in listed ? { stop: listed.stop } : { code: listed.code };
    const cls = classOf(payload);
    const gate = cls === null ? null : ctx.trust.gate(ctx.workspace, { approvalRequired: { [cls]: required(payload, listed.listing) }, inputLimited: listed.listing.inputLimited }, ctx.installation, cls);
    // Plan.md O-20: a trust refusal names its gate. `worktrees.ts` gives the gate `target`.
    if (gate !== null) return { refused: gate, result: { ...REPOSITORY_GATE } };
    const capture = () => settled(ctx.signal, captureHead(ctx.runner, ctx));
    const markers = () => settled(ctx.signal, ctx.reader.operationState(ctx, false));
    // Feature 015 T121: each result of the wave decides only at its own step below, and a deadline decides first (`readWave`).
    // A rejection of the observation decides at its own step too. A HEAD, state, or deadline result comes first.
    const wave = handler.alone ? await readWave([capture(), markers(), handler.observe(ctx, payload).catch((rejected: unknown) => ({ rejected }))]) : null;
    if (wave !== null && isStop(wave)) return wave;
    const head = wave === null ? await capture() : wave[0];
    if (isStop(head) || "code" in head) return head;
    if ("failed" in head) return { code: head.failed };
    const state = wave === null ? await markers() : wave[1];
    if (typeof state === "object") return "refused" in state ? { code: state.refused } : state;
    if (state === "canceled" || state === "deadline") return { stop: state };
    // Feature 003 plan.md D7: `unknown` is an unreadable marker or `rebase-apply/applying`, so no operation kind is known.
    if (state === "unknown" && !IN_PROGRESS_ALLOWED.has(payload.action)) return unavailable("unknown-operation");
    if (state !== "normal" && !IN_PROGRESS_ALLOWED.has(payload.action)) return { refused: "OPERATION_IN_PROGRESS" };
    const common: Common = { head, operationState: state, listing: listed.listing };
    const observed = handler.alone ? wave![2] : await handler.observe(ctx, payload, common);
    if ("rejected" in observed) throw observed.rejected;
    return "bound" in observed ? { common, bound: observed.bound, plan: observed.plan, ...(observed.token === false ? { token: false as const } : {}) } : observed;
  }

  // Data-model §2: a trust difference gives TRUST_REQUIRED or TRUST_CHANGED, and any other difference STALE_REVIEW. A trust code keeps its gate (plan.md O-20).
  // Feature 005 contract Δ3: a bound fact of `delete` or `ignore-save` that changed gives STALE_REVIEW with the reason of its action.
  // Feature 015 contract Δ3 "Run input" rule 6: `carried` is true when the run carries a field.
  function staleOf(e: Issued, payload: WorkbenchPayload, again: Full | Refused | Failure | Stop, generation: number, carried: boolean): { code: ErrorCode; result?: unknown } | Stop | null {
    const action = payload.action;
    if (isStop(again) || "code" in again) return again;
    // Feature 025 spec FR-005: a changed fact of a submodule action gives STALE_SELECTION.
    const manage = SUBMODULE_MANAGE.has(action);
    const factsChanged = manage
      ? { code: "STALE_SELECTION" as const, result: { action } }
      : Object.hasOwn(STALE_REASONS, action)
        ? { code: "STALE_REVIEW" as const, result: { action, reason: STALE_REASONS[action] } }
        : { code: "STALE_REVIEW" as const };
    if ("refused" in again) {
      if (again.refused === "TRUST_REQUIRED" || again.refused === "TRUST_CHANGED") return { code: again.refused, result: again.result };
      // Feature 015 contract Δ3: a stash lock at the run start gives LOCKED, as the review does.
      // Feature 023 plan.md D4: so does COMMIT_ENCODING_UNSUPPORTED, because the range did not change.
      if (again.refused === "CONFLICTED" || again.refused === "LOCKED" || again.refused === "COMMIT_ENCODING_UNSUPPORTED") return { code: again.refused, result: again.result };
      const reason = again.result?.reason;
      if (carried && again.refused === "WORKBENCH_UNAVAILABLE" && typeof reason === "string" && Object.hasOwn(RUN_INPUT, action) && RUN_INPUT[action]!.reasons.includes(reason)) return { code: again.refused, result: again.result };
      if (Object.hasOwn(FACT_REFUSALS, action)) return FACT_REFUSALS[action]!.includes(again.refused) ? factsChanged : { code: again.refused, ...(again.result === undefined ? {} : { result: again.result }) };
      return factsChanged;
    }
    if ((e.trust.required || required(payload, again.common.listing)) && again.common.listing.fingerprint !== e.trust.fingerprint) return { code: "TRUST_CHANGED", result: REPOSITORY_GATE };
    // Feature 015 plan.md D2: each stash bound holds its exact facts, and a concurrent stash push rewrites the index. So a stash run compares no generation.
    // Feature 022 spec FR-009: `remote-change` refuses only when a bound token differs. So it compares no generation and no HEAD.
    const same = action === "remote-change" || ((STASH_ACTIONS.includes(action) || generation === e.generation) && Bun.deepEquals({ head: e.head, state: e.operationState }, { head: again.common.head, state: again.common.operationState }, true));
    // Feature 008 contract Δ3 `runWorkbench`: any difference of the frame's observation gives `revert-changed`. The 005 contract names no reason for a HEAD change.
    // Feature 015 contract Δ8: a HEAD or operation-state change of a stash action gives `stash-changed`.
    // Feature 023 plan.md D4: a HEAD change changes the range, so it gives `range-changed`.
    if (!same) return REVERTS.has(action) || STASH_ACTIONS.includes(action) || BISECT_ACTIONS.includes(action) || manage || action === "interactive-rebase" ? factsChanged : { code: "STALE_REVIEW" };
    return Bun.deepEquals(e.bound, again.bound, true) ? null : factsChanged;
  }

  // `payload` is the run payload. `carried` is true when it holds a carried field (feature 015 contract Δ3 "Run input").
  async function execute(w: Workspace, installation: ReadInstallation, operationId: string, signal: AbortSignal, token: string, e: Issued, payload: WorkbenchPayload, carried: boolean): Promise<void> {
    const handler = handlers.get(payload.action)!;
    const context: WorkbenchContext = { noTree: new Set(e.noTree), runner: o.runner, trust: o.trust, ...sources, kept: keptFor(w.repositoryId), operationId, signal, workspace: w, installation };
    await runMarked(o, { operationId, kind: "workbench", action: handler.started(payload), workspace: w }, context, async ({ ctx, q, refuse, resolved }) => {
      let lastDescendants = 0;
      const remedy = (template: string, values: Record<string, RemedyValue>): string | null => {
        const git = installation.selectedPath;
        if (git === null || w.wsl !== undefined) return null;
        return buildRemedyCommand(template, { git: { kind: "gitPath", text: git, form: "windows" }, root: { kind: "worktreeRoot", text: w.worktreeRoot, form: "windows" }, ...values }).command;
      };
      // Feature 003 contract Δ3 "Remedies": the stall notice keeps the step command. Each item after `--no-lazy-fetch` is one quoted value.
      const stallRemedy = (args: readonly string[]): StallRemedy => {
        const words = args.slice(1);
        const command = remedy(`& {git} --no-lazy-fetch -C {root} ${words.map((_, i) => `{a${i}}`).join(" ")}`, Object.fromEntries(words.map((text, i) => [`a${i}`, { kind: "argument", text }])));
        return command === null ? { text: STEP_REMEDY_TEXT } : { command, text: STEP_REMEDY_TEXT };
      };

      const runOf = (common: Common, before: Observed | null): WorkbenchRun => ({
        ctx,
        q,
        common,
        get before(): Observed {
          if (before === null) throw new Error(`${payload.action} reads no observation before its run`);
          return before;
        },
        // Plan.md D2: each step runs under the policy `integrate` with the 003 limits and the 15 s stall notice.
        // Contract Δ6: only the `mergetool` action has the phase `mergetool`. Its step runs under the policy `mergetool` with the ceiling alone, so it gets no stall notice.
        async step(args, phase, options = {}) {
          if (signal.aborted) return { exit: null, canceled: true, refused: null, outputTail: "" };
          const tool = phase === "mergetool";
          const path = options.network;
          let counters = options.counters;
          const report = () => {
            const state = registry.get(operationId)?.state;
            if (state === "running" || state === "cancel-requested") registry.progress(operationId, phase, counters, undefined, path);
          };
          report();
          const stdout = createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM });
          // Feature 003 contract Δ2 percent rule: only Git's own counter gives a percent.
          const stderr = stepStderr(w.repositoryId, path === undefined ? () => {} : (percent) => ((counters = { percent }), report()));
          // Feature 025 plan.md D3: a clone step argument holds the URL, so its notice names no command.
          // Feature 022 spec FR-003 and 001 contract §7: an argument with URL user information keeps the command out of the operation view.
          const stall = trackStall(registry, operationId, report, () => (path !== undefined || args.some(hasUrlUserInfo) ? { text: STEP_REMEDY_TEXT } : stallRemedy(args)));
          let exit: GitExit | null = null;
          let refused: ErrorCode | null = null;
          const planId = options.rebasePlan;
          const policy = planId !== undefined ? "rebase" : tool ? "mergetool" : path === undefined ? "integrate" : "network";
          try {
            exit = await o.runner.run({ operationId, context: options.context ?? contextOf(w), arguments: args, environmentPolicy: policy, ...(planId === undefined ? {} : { planId }), limits: tool ? { ceilingMs: SUBMODULE_UPDATE_CEILING_MS } : PROCESS_LIMITS.network, ...(options.input === undefined ? {} : { input: options.input }), stdout, stderr, signal, onActivity: stall.onActivity });
            lastDescendants = exit.activeDescendants ?? 0;
          } catch (error) {
            if (!signal.aborted && !(error instanceof RunnerRefusal)) throw error;
            if (!signal.aborted) refused = (error as RunnerRefusal).code;
          } finally {
            stall.end();
          }
          return { exit, canceled: signal.aborted && (exit === null || exit.exitCode === null), refused, outputTail: stderr.outputTail() };
        },
        progress(phase, counters) {
          registry.progress(operationId, phase, counters);
        },
        async reconcile(ends) {
          const canceled = enterReconciling(registry, operationId, ends.some((end) => end.exit?.deadline !== undefined), lastDescendants);
          // Contract §11 and 001 §12: after a stopped WSL process, Linux Git can still write. No read decides before the process-end fact.
          const ended = w.wsl === undefined || ends.every((end) => end.exit !== null && end.exit.exitCode !== null) || (await processEnd(q)) === "fact";
          return ended ? { canceled } : null;
        },
        finish(event, result) {
          registry.apply(operationId, event, result);
          resolved();
        },
        keep: (value) => void (e.kept = value),
        unknown(f, result) {
          registry.apply(operationId, "code" in f ? { type: "reconciliation-read-failed", code: f.code } : { type: "reconciliation-read-deadline" }, result, "code" in f ? f.code : "DEADLINE");
        },
        remedy,
        refuse,
        fileMove: (request) => o.runner.fileMove(request),
        keyFiles: (request) => o.runner.keyFiles(request),
      });

      // Feature 015 contract Δ3 "Run input" rule 5: the precheck of a carried field refuses before any Git process.
      const early = carried ? (handler.precheck?.(payload, w, sources) ?? null) : null;
      if (early !== null) return refuse({ code: early.refused, ...(early.result === undefined ? {} : { result: early.result }) });
      // Contract Δ3 `runWorkbench` step 2: every bound value again, from an own trust listing.
      const again = await observeAll(ctx, payload, () => o.trust.listTrust({ operationId, signal, workspace: w }));
      const stale = staleOf(e, payload, again, w.generation, carried);
      if (stale !== null) return refuse(stale);
      const later = accept(token, operationId);
      if (!later.ok) return refuse({ code: "code" in later ? later.code : "UNKNOWN_TARGET" });
      e.consumed = operationId;
      // The run uses its own observation. A consumed token keeps no bound facts (up to MULTI_FILE_ACTION_FILES file plans).
      e.bound = null;
      const full = again as Full;
      if (handler.observeBefore === false) return void (await handler.run(runOf(full.common, null), payload, full.bound));
      const before = await observe(ctx, false);
      if (!("value" in before)) return refuse(before);
      await handler.run(runOf(full.common, before.value), payload, full.bound);
    });
  }

  return {
    handles: (action: string): boolean => handlers.has(action),

    // Contract §8 "Token invalidation": a refresh read and a workspace release end every unused token of the repository.
    invalidate(repositoryId: string): void {
      for (const [key, e] of tokens) if (e.consumed === null && e.repositoryId === repositoryId) tokens.delete(key);
    },

    // Contract §6 "Registration reuse and release": a released `repositoryId` is never issued again, so no request reaches a consumed token of it.
    release(repositoryId: string): void {
      for (const [key, e] of tokens) if (e.repositoryId === repositoryId) tokens.delete(key);
    },

    // Contract Δ3 refusals from the payload and the retained comparisons alone. The caller answers them before it schedules any Git process.
    precheck: (payload: WorkbenchPayload, w: Workspace): Refused | null => handlers.get(payload.action)?.precheck?.(payload, w, sources) ?? null,

    // Contract Δ3 `reviewWorkbench`. A refusal issues no token.
    async review(t: ReadHistoryTarget, payload: WorkbenchPayload): Promise<ReviewOutcome> {
      const noTree = new Set<string>();
      const ctx: WorkbenchContext = { noTree, runner: o.runner, trust: o.trust, ...sources, kept: keptFor(t.workspace.repositoryId), operationId: t.operationId, signal: t.signal, workspace: t.workspace, installation: t.installation };
      const observed = await observeAll(ctx, payload, () => sharedListing({ trust: o.trust, listingTuple: o.listingTuple }, t));
      if (isStop(observed)) return { result: observed.stop };
      if ("code" in observed) return { result: "failed", code: observed.code };
      if ("refused" in observed) return { result: "failed", code: observed.refused, ...(observed.result === undefined ? {} : { value: observed.result }) };
      if (observed.token === false) return { result: "succeeded", value: { action: payload.action, plan: observed.plan } };
      const at = now();
      for (const [key, old] of tokens) if (old.consumed === null && at - old.issuedAt > APPROVAL_LIFETIME_MS) tokens.delete(key);
      const workbenchToken = crypto.randomUUID();
      const { head, operationState, listing } = observed.common;
      tokens.set(workbenchToken, {
        repositoryId: t.workspace.repositoryId,
        generation: t.generation,
        payload,
        head,
        operationState,
        trust: { fingerprint: listing.fingerprint, required: required(payload, listing) },
        bound: observed.bound,
        noTree,
        issuedAt: at,
        consumed: null,
        running: null,
      });
      return { result: "succeeded", value: { action: payload.action, plan: observed.plan, workbenchToken } };
    },

    // Contract Δ3 `runWorkbench`. `installation` is the Git of the workspace.
    run(request: RunRequest, w: Workspace, installation: ReadInstallation): void {
      const token = request.payload.workbenchToken;
      // Contract §2: a consumed token answers a repeat with its operation, without an accepted event or a process.
      const peek = accept(token);
      if (!peek.ok && "consumed" in peek && tokens.get(token)!.repositoryId === request.repositoryId) {
        return void o.respond({ requestId: request.requestId, operationId: peek.consumed, state: "succeeded", result: registry.get(peek.consumed) });
      }
      // Feature 015 contract Δ3 "Run input" rule 2: only an accepted token of this repository gets the field check. A refusal starts no operation, and the token stays unused.
      const { message, name } = request.payload;
      const field = message !== undefined ? "message" : name !== undefined ? "name" : null;
      if (peek.ok && peek.entry.repositoryId === request.repositoryId) {
        const reviewed = peek.entry.payload!;
        const fits = field === null ? !(reviewed.action === "stash-branch" && reviewed.name === null) : RUN_INPUT[reviewed.action]?.field === field;
        if (!fits) return void o.respond({ requestId: request.requestId, state: "rejected", code: "INVALID_REQUEST" });
      }
      const { operationId, signal } = registry.start("runWorkbench", request.requestId);
      const accepted = accept(token);
      if (!accepted.ok) return void registry.apply(operationId, { type: "invalid-approval", code: "code" in accepted ? accepted.code : "UNKNOWN_TARGET" });
      const e = accepted.entry;
      // An accepted token is neither consumed nor running, so it keeps its payload. Rule 3: the run payload is a local value, and `e.payload` keeps the reviewed payload.
      const reviewed = e.payload!;
      const payload: WorkbenchPayload = reviewed.action === "stash-push" && message !== undefined ? { ...reviewed, message } : reviewed.action === "stash-branch" && name !== undefined ? { ...reviewed, name } : reviewed;
      if (e.repositoryId !== request.repositoryId) return void registry.apply(operationId, { type: "invalid-approval", code: "UNKNOWN_TARGET" });
      // Contract Δ7 "Mutation trust": the reviewed listing decides before any process.
      const cls = classOf(payload);
      const gate = cls === null ? null : o.trust.gate(w, { approvalRequired: { [cls]: e.trust.required }, inputLimited: false }, installation, cls);
      if (gate !== null) return void registry.apply(operationId, { type: "invalid-approval", code: gate }, REPOSITORY_GATE);
      // Contract §2: the token is in use before the first await. A run that ends before the consumption leaves it to a later run (data-model §2).
      e.running = operationId;
      void execute(w, installation, operationId, signal, token, e, payload, field !== null).finally(() => {
        // A later run can hold or consume the token before this `finally` runs.
        if (e.consumed === null) {
          if (e.running === operationId) e.running = null;
        } else if (e.consumed === operationId) e.payload = null;
      });
    },
  };
}

export type Workbench = ReturnType<typeof createWorkbench>;
