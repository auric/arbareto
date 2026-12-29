// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Type-only imports keep zod out of the renderer bundle.
import type { z } from "zod";
import type { DiffView } from "../../contracts/diff-view";
import { DEFAULT_VIEW, isDefaultView } from "../../contracts/diff-view-values";
import type { BisectState, ChangeEntry, ReadEntriesResult, ReadStashesResult, RefsResult, WorkspaceSnapshot } from "../../contracts/envelope";
import type { BridgeResponse, OnProgress } from "../bridge";
import { isObject } from "../lib/utils";
import { nextRequestSeq, sameHead } from "./history-view";

// Contract §2, §5 "Pending reads", §8, and §11 "Change polling". plan.md "Freshness and reconciliation". Feature 002 contract Δ3 and Δ8.

type Head = WorkspaceSnapshot["head"];
type Check = "full" | "changes";
type Followed = () => void;
type Target = { repositoryId: string; repositoryGeneration: number };

export type Registration = { repositoryId: string; generation: number; worktreeKey: string };

/** The bridge operations that this module calls. `createBridge` in `bridge.ts` provides them. */
export type RequestBridge = {
  restoreWorkspace(onProgress?: OnProgress): Promise<BridgeResponse>;
  readWorkspace(target: { repositoryId: string }, payload: { refresh: boolean; check: Check }, onProgress?: OnProgress): Promise<BridgeResponse>;
  readEntries(target: Target, payload: { snapshotId: string; cursor: string }): Promise<BridgeResponse>;
  readRefs(target: Target): Promise<BridgeResponse>;
  readStashes(target: Target): Promise<BridgeResponse>;
  readBisect(target: Target): Promise<BridgeResponse>;
  readComparison(target: Target & { selectionId: string }, payload: { snapshotId: string; entryId: string; view?: DiffView }): Promise<BridgeResponse>;
  cancel(payload: { operationId: string }): Promise<BridgeResponse>;
};
export type Clock = {
  setInterval(run: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
};
export type FocusSource = { hasFocus(): boolean; subscribe(listener: (focused: boolean) => void): () => void };
/** The feature 002 history view. Its `openHistory` request goes through `track`, so it counts as a read of the workspace. `openedSeq` gives `HistoryState.openedSeq`. */
export type HistoryParticipant = { open(): unknown; refresh(): unknown; openedSeq(): number };

// The T331 `ReadComparisonResult` type is on another branch. These are the only fields that this module reads.
type ComparisonHunk = { hunkId: string; digest: string };
type ComparisonFields = { comparisonId: string; snapshotId: string; hunks: readonly ComparisonHunk[] };

/** Feature 015 data-model §2: a `readStashes` list. */
export type StashListResult = Extract<z.infer<typeof ReadStashesResult>, { entries: unknown }>;

export type Selection = { entryId: string; category: ChangeEntry["category"]; pathBytes: string };
export type ShownComparison = BridgeResponse & { entryId: string };
export type Capability = { comparisonId: string; snapshotId: string; repositoryGeneration: number };

export type RequestState = {
  repository: Registration | null;
  workspace: WorkspaceSnapshot | null;
  entries: readonly ChangeEntry[];
  /** The newest `readWorkspace`, `readEntries`, or `restoreWorkspace` response without a snapshot. */
  readFailure: BridgeResponse | null;
  /** The newest `readRefs` list. */
  refs: RefsResult | null;
  /** The newest `readRefs` refusal. A later list clears it. */
  refsFailure: BridgeResponse | null;
  /** Feature 015 plan.md D3: the newest succeeded `readStashes` list of the repository. A failed, limited, or canceled read keeps it. */
  stashes: StashListResult | null;
  /** The code of the newest failed `readStashes`, or the `OUTPUT_LIMIT` reason. A later list clears it. */
  stashesFailure: string | null;
  /** Feature 024 plan.md D3: the newest `readBisect` state, or null while the bisect fact is `none` and before the first state. A failed read gives `UNREAD`. */
  bisect: BisectState | null;
  /** True while a `readBisect` runs (plan.md D6 "Loading"). */
  bisectReading: boolean;
  selection: Selection | null;
  comparison: ShownComparison | null;
  selectedHunk: string | null;
  capability: Capability | null;
  /** True after a `service-session` event until a `refresh: true` read succeeds, and while the recovery state is not `ready`. */
  blocked: boolean;
  /** True after a `service-session` event until a `refresh: true` read succeeds. It blocks as State unknown before any `recoveryState` (plan.md "State unknown"). */
  sessionBlocked: boolean;
  /** The Refreshing marker. Only a user Refresh sets it. */
  refreshing: boolean;
  /** Each repository open and user Refresh adds 1. The History-ready mark counts it. */
  historyEpoch: number;
  /** The `nextRequestSeq()` value when the request of `refs` was sent. */
  refsSeq: number;
  /** The HEAD of the newest `readWorkspace` result, and the `nextRequestSeq()` value when its request was sent. */
  headRead: { head: Head; seq: number } | null;
  /** True while the reconcile read of `mutationEnded` runs. Its result carries the generation that the next review names (contract §8). */
  reconciling: boolean;
};

const POLL_MS = 1000;
// Contract §5 "Concurrent reads": 2 per workspace.
const WORKSPACE_READ_SLOTS = 2;
// Contract §8 and §9: the codes that end a hunk or file approval without a Git change by this request.
const APPROVAL_ENDED = new Set(["APPROVAL_EXPIRED", "UNKNOWN_TARGET", "STALE_SELECTION", "REPOSITORY_CHANGED"]);
const APPROVAL_OPERATIONS = new Set(["applyHunk", "applyFile"]);

const INITIAL: RequestState = {
  repository: null,
  workspace: null,
  entries: [],
  readFailure: null,
  refs: null,
  refsFailure: null,
  stashes: null,
  stashesFailure: null,
  bisect: null,
  bisectReading: false,
  selection: null,
  comparison: null,
  selectedHunk: null,
  capability: null,
  blocked: false,
  sessionBlocked: false,
  refreshing: false,
  historyEpoch: 0,
  refsSeq: 0,
  headRead: null,
  reconciling: false,
};

// Contract §3: a `WorkspaceSnapshot` has `snapshotId`, and a `WorkspaceRefusal` has none.
const isSnapshot = (value: unknown): value is WorkspaceSnapshot => isObject(value) && typeof value.snapshotId === "string";
// Contract §3: a `RefList` has `refs`, and a `RefsRefusal` has none.
const isRefList = (value: unknown): value is RefsResult => isObject(value) && Array.isArray(value.refs);
// Feature 015 data-model §2: a `StashList` has `entries`, and a `StashListLimited` has none.
const isStashList = (value: unknown): value is StashListResult => isObject(value) && Array.isArray(value.entries) && typeof value.complete === "boolean" && isObject(value.views);
// Feature 024 contract Δ2: a `BisectState` has `state`, and a `BisectLimited` has none.
const isBisectState = (value: unknown): value is BisectState => isObject(value) && typeof value.state === "string";
// Data-model §3 rule 1: a read that gives no state shows `unknown`. The bar then offers Refresh and Stop.
const UNREAD: BisectState = { state: "unknown", bad: null, good: [], skip: [], head: null, rangeCount: null, ancestorsOk: false, mergeBase: null, firstBad: null, subject: null, possible: null, headMarked: false };
/** The marks that History shows as labels. The service sorts `good` and `skip`. */
const marksOf = (bisect: BisectState | null) => JSON.stringify(bisect === null ? [null, [], []] : [bisect.bad, bisect.good, bisect.skip]);
const isEntriesPage = (value: unknown): value is ReadEntriesResult => isObject(value) && Array.isArray(value.entries);
export const isRegistration = (value: unknown): value is Registration => isObject(value) && typeof value.repositoryId === "string" && typeof value.generation === "number";
const comparisonFields = (value: unknown): ComparisonFields | null =>
  isObject(value) && typeof value.comparisonId === "string" && typeof value.snapshotId === "string" && Array.isArray(value.hunks) ? (value as ComparisonFields) : null;

/** The distro of a WSL workspace, else null (data-model §2 `location`). */
export function wslDistro(workspace: WorkspaceSnapshot | null): string | null {
  return workspace?.location.kind === "wsl" ? workspace.location.distro : null;
}

export const browserClock: Clock = {
  setInterval: (run, ms) => globalThis.setInterval(run, ms),
  clearInterval: (id) => globalThis.clearInterval(id as number),
  setTimeout: (run, ms) => globalThis.setTimeout(run, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as number),
};
const browserFocus: FocusSource = {
  hasFocus: () => document.hasFocus(),
  subscribe(listener) {
    const focus = () => listener(true);
    const blur = () => listener(false);
    window.addEventListener("focus", focus);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("focus", focus);
      window.removeEventListener("blur", blur);
    };
  },
};

/** One request store for the open workspace. Responses bind to `repositoryGeneration` and `selectionId`. */
export function createRequests({ bridge, clock = browserClock, focus = browserFocus, history }: { bridge: RequestBridge; clock?: Clock; focus?: FocusSource; history?: HistoryParticipant }) {
  let state = INITIAL;
  const listeners = new Set<() => void>();
  // A patch without a changed field keeps the state object and notifies no listener (T385).
  const set = (patch: Partial<RequestState>) => {
    if ((Object.keys(patch) as (keyof RequestState)[]).every((key) => Object.is(patch[key], state[key]))) return;
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  // A new open, service session, or dispose drops every response of the earlier epoch.
  let epoch = 0;
  let repository: Registration | null = null;
  let generation = 0;
  let observedHead: Head | null = null;
  let sessionBlocked = false;
  let pendingReads = 0;
  // The waiters of `readsSettled`. `reset` drops them: a newer open or service session replaces their requests.
  let settled: (() => void)[] = [];
  let userReads = 0;
  let fullDue = false;
  let paging: { snapshot: WorkspaceSnapshot; entries: ChangeEntry[] } | null = null;
  let latestSelectionId: string | null = null;
  // Feature 016 data-model §1: an absent `view` is the default view, so the default sends none.
  let view: DiffView = DEFAULT_VIEW;
  // The request facts of the shown comparison.
  type ComparisonRequest = { selectionId: string; generation: number; snapshotId: string; entryId: string };
  let shown: ComparisonRequest | null = null;
  // The newest comparison request. It is pending while its selectionId is `latestSelectionId` and not that of `shown`.
  let latest: ComparisonRequest | null = null;
  let reconciling: object | null = null;
  // The end of the newest reconcile read. `reset` replaces it: a new service session can leave the old read without a reply.
  let reconciled: Promise<unknown> = Promise.resolve();
  // The waits of `review` for the workspace reads. `reset` ends them, so an interrupted review settles.
  let reviewWaits: (() => void)[] = [];
  // Feature 027 FR-026: a `backgroundFetch` end event during a reconcile read. One full read follows that read.
  let backgroundDue = false;
  let historyInFlight = 0;
  // `waiters`: the `onFollowed` calls that this read must make. A newer refs read of the same epoch takes them.
  let latestRefs: { waiters: Followed[] } | null = null;
  let latestStashes: object | null = null;
  let latestBisect: object | null = null;
  // The bisect marks that the newest History view can show as labels, or null before the first known marks (feature 024 FR-022).
  let labelMarks: string | null = null;
  let comparisonsInFlight = 0;
  // Contract §11 "Change polling": the WSL poll timer, a poll that fell due during another read, and the running poll.
  let pollTimer: unknown = null;
  let pollDue = false;
  // Contract §11 "Change polling": the workbench runs that hold the change polls. No change poll starts while one holds them.
  let runs = 0;
  // The revert runs among them. Feature 008 spec FR-036: their temporary files must not show, so no focus return read runs either on Windows.
  let reverts = 0;
  // The reconcile read of each `run` response. `mutationEnded` with the same response sends no second read.
  const runReads = new WeakMap<BridgeResponse, Promise<string | null>>();
  let poll: { operationId: string | null; cancel: boolean } | null = null;
  let focused = false;
  let interval: unknown = null;
  let unsubscribe: (() => void) | null = null;

  const wsl = () => wslDistro(state.workspace) !== null;
  const reads = () => pendingReads + historyInFlight + comparisonsInFlight;
  const blocked = (workspace = state.workspace) => sessionBlocked || (workspace !== null && workspace.recoveryState !== "ready");

  function capability(next: RequestState): Capability | null {
    const result = comparisonFields(next.comparison?.result);
    const workspace = next.workspace;
    // A pending comparison read or a pending reconciling read never keeps a capability (contract §8).
    // Feature 008 contract Δ8: a pending read of the shown entry in the shown snapshot keeps it. An entry ID names one entry of one snapshot, so the scope is the same.
    const rereads = shown !== null && latest !== null && latest.selectionId === latestSelectionId && latest.entryId === shown.entryId && latest.snapshotId === shown.snapshotId && latest.generation === shown.generation;
    if (!result || !workspace || !shown || (shown.selectionId !== latestSelectionId && !rereads) || next.comparison?.state !== "succeeded" || reconciling !== null || blocked(workspace)) return null;
    if (shown.snapshotId !== workspace.snapshotId || shown.generation !== workspace.generation || result.snapshotId !== workspace.snapshotId) return null;
    const kept = state.capability;
    if (kept?.comparisonId === result.comparisonId && kept.snapshotId === workspace.snapshotId && kept.repositoryGeneration === workspace.generation) return kept;
    return { comparisonId: result.comparisonId, snapshotId: workspace.snapshotId, repositoryGeneration: workspace.generation };
  }
  const update = (patch: Partial<RequestState>) => {
    const next = { ...state, ...patch };
    set({ ...patch, blocked: blocked(next.workspace), sessionBlocked, capability: capability(next), reconciling: reconciling !== null });
  };

  /**
   * `onEnd` runs once when this read ends with any result, also after a newer open drops it. It gets the snapshot ID of the reply, or null.
   * `onFollowed` runs once after the replies of the `readRefs` and `readStashes` that this read starts, or at the read end when it starts none. A newer `readRefs` before the `readRefs` reply takes the wait.
   */
  function readWorkspace(refresh: boolean, check: Check, isPoll = false, onEnd?: (snapshotId: string | null) => void, onFollowed?: Followed) {
    if (!repository) return void (onEnd?.(null), onFollowed?.());
    if (!isPoll) userRead();
    const e = epoch;
    const token = {};
    const seq = nextRequestSeq();
    const own: typeof poll = isPoll ? (poll = { operationId: null, cancel: false }) : null;
    pendingReads++;
    if (refresh) userReads++;
    if (refresh) set({ refreshing: true });
    if (check === "full") fullDue = false;
    // The accepted event carries the `operationId` that `cancel` names (contract §2).
    const onProgress: OnProgress | undefined = own
      ? (event) => {
          if (e !== epoch || own.operationId !== null) return;
          own.operationId = event.operationId;
          if (own.cancel) void bridge.cancel({ operationId: own.operationId });
        }
      : undefined;
    void bridge.readWorkspace({ repositoryId: repository.repositoryId }, { refresh, check }, onProgress).then((response) => {
      if (e !== epoch) return void (onEnd?.(null), onFollowed?.());
      pendingReads--;
      if (refresh) userReads--;
      if (refresh && userReads === 0) set({ refreshing: false });
      if (own && poll === own) poll = null;
      // Data-model "WSL start and poll transitions": a poll that the renderer canceled ends without a shown result.
      if (!(own?.cancel && response.state === "canceled")) onWorkspace(response, refresh, token, own !== null, seq, onFollowed);
      else onFollowed?.();
      if (backgroundDue && reconciling === null) {
        backgroundDue = false;
        readWorkspace(false, "full");
      }
      // `onWorkspace` can start a follow-up read, and `readEnded` can start a poll. So the count is checked between them.
      if (pendingReads === 0) for (const resolve of settled.splice(0)) resolve();
      if (own) armPoll();
      readEnded();
      onEnd?.(isSnapshot(response.result) ? response.result.snapshotId : null);
    });
    return token;
  }

  // Contract §11 "Change polling": a user read that finds both workspace read slots busy cancels a running poll.
  function userRead() {
    if (!poll || poll.cancel || reads() < WORKSPACE_READ_SLOTS) return;
    poll.cancel = true;
    if (poll.operationId !== null) void bridge.cancel({ operationId: poll.operationId });
  }

  // A poll starts 1 second after the previous poll ends. Another read end arms the timer only when none runs.
  function armPoll() {
    if (pollTimer !== null || !repository || !focused || !wsl()) return;
    pollTimer = clock.setTimeout(() => {
      pollTimer = null;
      if (!repository || !focused || !wsl()) return;
      if (reads() > 0 || paging !== null || runs > 0) pollDue = true;
      else readWorkspace(false, "full", true);
    }, POLL_MS);
  }

  // A poll never starts beside another read of the workspace. A poll that fell due starts when the last read ends.
  function readEnded() {
    if (reads() > 0 || paging !== null || runs > 0 || !repository) return;
    if (pollDue && focused && wsl()) {
      pollDue = false;
      readWorkspace(false, "full", true);
    } else if (poll === null) armPoll();
  }

  function onWorkspace(response: BridgeResponse, refresh: boolean, token: object, isPoll: boolean, seq: number, onFollowed?: Followed) {
    const result = response.result;
    if (reconciling === token) reconciling = null;
    if (!isSnapshot(result)) {
      update({ readFailure: response });
      onFollowed?.();
      return;
    }
    // Contract §8 "Service restart": only a succeeded `refresh: true` read releases the block. The epoch check above drops replies sent before a restart, so a reply of an older generation also releases it.
    if (refresh && response.state === "succeeded" && result.recoveryState === "ready") sessionBlocked = false;
    if (result.generation < generation) {
      update({});
      onFollowed?.();
      return;
    }
    generation = result.generation;
    const headChanged = observedHead !== null && !sameHead(observedHead, result.head);
    observedHead = result.head;
    // The "References changed" notice reads only `head` and whether `seq` is above `openedSeq`. An equal head above it changes neither.
    const headKept = state.headRead !== null && sameHead(state.headRead.head, result.head) && state.headRead.seq > (history?.openedSeq() ?? 0);
    if (!headKept && (state.headRead === null || seq > state.headRead.seq)) set({ headRead: { head: result.head, seq } });
    // plan.md Refresh row: `readRefs` follows each full status result. A WSL poll result sends none.
    // A changed HEAD sends one, so the feature 002 "References changed" notice can show (contract Δ8).
    if (headChanged || (result.readKind === "full" && !(isPoll && result.location.kind === "wsl"))) requestRefs(onFollowed);
    else onFollowed?.();
    // Feature 024 plan.md D3. A `retained` reply repeats the fact of the kept full read (contract §3), so it reads no new state.
    if (result.bisect !== "active" && result.bisect !== "unknown") clearBisect();
    else if (result.readKind === "full" || (state.bisect === null && latestBisect === null)) requestBisect();
    const known = result.snapshotId === state.workspace?.snapshotId || result.snapshotId === paging?.snapshot.snapshotId;
    if (known) {
      // Contract §8 "Equal full read": the snapshot fields are those of the known snapshot, so the entries stay. The summary fields are fresh.
      // An equal read can follow a working-file change that no entry shows, so a full read reads the shown comparison again.
      // A `retained` reply keeps the state object, so a no-change poll notifies no listener.
      // A `retained` reply carries the current `recoveryState` (contract §3).
      // shortcut: an unfocused window sends no poll, so a shown `refreshing` stays until focus return or Refresh; add a read at Refresh end if that matters.
      if (result.readKind !== "full") {
        if (paging?.snapshot.snapshotId === result.snapshotId) paging.snapshot = { ...paging.snapshot, recoveryState: result.recoveryState };
        const workspace = state.workspace;
        if (workspace?.snapshotId === result.snapshotId && workspace.recoveryState !== result.recoveryState) return void update({ workspace: { ...workspace, recoveryState: result.recoveryState }, readFailure: null });
        return void update({ readFailure: null });
      }
      if (paging?.snapshot.snapshotId === result.snapshotId) paging.snapshot = result;
      if (state.workspace?.snapshotId !== result.snapshotId) return void update({ readFailure: null });
      update({ workspace: result, readFailure: null });
      if (state.selection) requestComparison(state.selection.entryId);
      return;
    }
    // Contract §3: a `retained` reply holds no entries page, so the entries of an unknown snapshot need a full read.
    if (result.readKind !== "full") return void readWorkspace(false, "full");
    paging = null;
    if (result.cursor === null) {
      commit(result, result.entries, {});
      return;
    }
    // A change invalidates the approval before the replacement view arrives (contract §8).
    paging = { snapshot: result, entries: [...result.entries] };
    shown = null;
    update({ readFailure: null });
    fetchPage(paging, result.cursor);
  }

  function fetchPage(page: NonNullable<typeof paging>, cursor: string) {
    if (!repository) return;
    const e = epoch;
    const target = { repositoryId: repository.repositoryId, repositoryGeneration: page.snapshot.generation };
    void bridge.readEntries(target, { snapshotId: page.snapshot.snapshotId, cursor }).then((response) => {
      if (e !== epoch || paging !== page) return;
      if (response.state === "succeeded" && isEntriesPage(response.result)) {
        page.entries.push(...response.result.entries);
        if (response.result.cursor !== null) return fetchPage(page, response.result.cursor);
        paging = null;
        commit(page.snapshot, page.entries, {});
      } else {
        paging = null;
        if (response.code === "UNKNOWN_TARGET" || response.code === "REPOSITORY_CHANGED") readWorkspace(false, "full");
        else update({ readFailure: response });
      }
      readEnded();
    });
  }

  function commit(workspace: WorkspaceSnapshot, entries: readonly ChangeEntry[], patch: Partial<RequestState>) {
    const previous = state.selection;
    const found = previous ? entries.find((e) => e.category === previous.category && e.pathBytes === previous.pathBytes) : undefined;
    const selection = previous && found ? { ...previous, entryId: found.entryId } : null;
    // plan.md "Required visible states", Loading: the earlier comparison of the same category and `pathBytes` stays shown until the new one arrives.
    const comparison = selection && state.comparison?.entryId === previous!.entryId ? { ...state.comparison, entryId: selection.entryId } : null;
    shown = null;
    if (!selection) latestSelectionId = null;
    update({ ...patch, workspace, entries, selection, comparison, readFailure: null, ...(selection ? {} : { selectedHunk: null }) });
    if (selection) requestComparison(selection.entryId);
  }

  function requestComparison(entryId: string) {
    const workspace = state.workspace;
    if (!repository || !workspace) return;
    const e = epoch;
    const selectionId = crypto.randomUUID();
    latestSelectionId = selectionId;
    const request = { selectionId, generation: workspace.generation, snapshotId: workspace.snapshotId, entryId };
    latest = request;
    update({});
    userRead();
    comparisonsInFlight++;
    const target = { repositoryId: repository.repositoryId, repositoryGeneration: request.generation, selectionId };
    void bridge.readComparison(target, { snapshotId: request.snapshotId, entryId, ...(isDefaultView(view) ? {} : { view }) }).then((response) => {
      if (e !== epoch) return;
      comparisonsInFlight--;
      onComparison(response, request, entryId);
      readEnded();
    });
  }

  function onComparison(response: BridgeResponse, request: NonNullable<typeof shown>, entryId: string) {
    // Contract §5: a newer `readComparison` supersedes this one. A superseded response, `canceled` included, shows nothing.
    if (request.selectionId !== latestSelectionId) return;
    shown = request;
    const previous = comparisonFields(state.comparison?.result);
    const next = comparisonFields(response.result);
    // Contract §8: the hunk selection returns only with a hunk of the same canonical digest.
    const digest = previous?.hunks.find((h) => h.hunkId === state.selectedHunk)?.digest;
    const selectedHunk = digest === undefined ? null : (next?.hunks.find((h) => h.digest === digest)?.hunkId ?? null);
    update({ comparison: { ...response, entryId }, selectedHunk });
  }

  /** An `openHistory` request of the history view. It takes a read slot (feature 002 contract Δ3), so the poll rules count it. */
  function track<T>(request: Promise<T>): Promise<T> {
    if (!repository) return request;
    userRead();
    const e = epoch;
    historyInFlight++;
    return request.finally(() => {
      if (e !== epoch) return;
      historyInFlight--;
      readEnded();
    });
  }

  function requestRefs(onFollowed?: Followed) {
    if (!repository) return void onFollowed?.();
    const e = epoch;
    const token = { waiters: latestRefs?.waiters.splice(0) ?? [] };
    if (onFollowed) token.waiters.push(onFollowed);
    latestRefs = token;
    const followed = () => token.waiters.splice(0).forEach((waiter) => waiter());
    const seq = nextRequestSeq();
    void bridge.readRefs({ repositoryId: repository.repositoryId, repositoryGeneration: generation }).then((response) => {
      // Contract §5 "Pending reads": a newer `readRefs` supersedes this one.
      if (e !== epoch || latestRefs !== token) return followed();
      // The stash read of this response ends its waits, also when a newer refs read starts before it ends.
      const waiters = token.waiters.splice(0);
      onRefs(response, seq, () => waiters.forEach((waiter) => waiter()));
    });
  }

  function onRefs(response: BridgeResponse, seq: number, onFollowed?: Followed) {
    const list = response.result;
    if (!isRefList(list)) {
      set({ refsFailure: response });
      onFollowed?.();
      return;
    }
    set({ refs: list, refsSeq: seq, refsFailure: null });
    // Feature 015 plan.md D3: only the exact ref `refs/stash` gives the kind `stash`. A drop of the last entry removes it, so a non-empty list also reads again.
    // A refused open read (TRUST_REQUIRED) loads no list, so the read repeats until one list loads.
    if (state.stashes === null || state.stashes.entries.length > 0 || list.refs.some((ref) => ref.kind === "stash")) requestStashes(onFollowed);
    else onFollowed?.();
  }

  // Feature 015 contract Δ3 and Δ8 `readStashes`. It takes no workspace read slot of this store, so the poll rules do not count it.
  function requestStashes(onFollowed?: Followed) {
    if (!repository) return void onFollowed?.();
    const e = epoch;
    const token = {};
    latestStashes = token;
    void bridge.readStashes({ repositoryId: repository.repositoryId, repositoryGeneration: generation }).then((response) => {
      // Contract §5 "Pending reads": a newer `readStashes` supersedes this one.
      if (e === epoch && latestStashes === token) onStashes(response);
      onFollowed?.();
    });
  }

  function onStashes(response: BridgeResponse) {
    const result = response.result;
    const list = response.state === "succeeded" && isStashList(result) ? result : null;
    if (list !== null) return void set({ stashes: list, stashesFailure: null });
    // Decisions gap 6: a canceled read shows nothing, and every other failure keeps the last list.
    if (response.state === "canceled") return;
    const reason = response.code === "OUTPUT_LIMIT" && isObject(result) && typeof result.reason === "string" ? result.reason : null;
    set({ stashesFailure: reason ?? response.code ?? response.state });
  }

  // Feature 024 contract Δ2 `readBisect`. It takes no workspace read slot of this store, as `readStashes`.
  function requestBisect() {
    if (!repository) return;
    const e = epoch;
    const token = {};
    latestBisect = token;
    set({ bisectReading: true });
    void bridge.readBisect({ repositoryId: repository.repositoryId, repositoryGeneration: generation }).then((response) => {
      // Contract §5 "Pending reads": a newer `readBisect` or the fact `none` supersedes this one.
      if (e !== epoch || latestBisect !== token) return;
      latestBisect = null;
      // A canceled read shows nothing, as for `readStashes`.
      if (response.state === "canceled") return void set({ bisectReading: false });
      const bisect = response.state === "succeeded" && isBisectState(response.result) ? response.result : UNREAD;
      set({ bisect, bisectReading: false });
      onMarks(bisect);
    });
  }

  /** Feature 024 US2 scenario 3: `refsDigest` excludes the bisect refs, so changed marks open a new History view. The state `unknown` holds no known marks. */
  function onMarks(bisect: BisectState | null) {
    if (bisect?.state === "unknown") return;
    const before = labelMarks;
    labelMarks = marksOf(bisect);
    if (before !== null && before !== labelMarks) history?.refresh();
  }

  function clearBisect() {
    latestBisect = null;
    set({ bisect: null, bisectReading: false });
    onMarks(null);
  }

  // The Windows interval poll. A WSL workspace polls through `armPoll` instead (contract §11 "Change polling").
  // Without a snapshot, the location is unknown, and contract §11 forbids `changes` for WSL.
  function tick() {
    if (!repository || !focused || pendingReads > 0 || paging !== null || (!focusRead() && (runs > 0 || wsl()))) return;
    readWorkspace(false, fullDue || state.workspace === null ? "full" : "changes");
  }

  // Contract §3: a focus return sends a full read, also during a workbench run. `tick` sends one at a time, and a full read clears `fullDue`.
  const focusRead = () => fullDue && runs > 0 && reverts === 0;

  function onFocus(next: boolean) {
    const returned = next && !focused;
    focused = next;
    if (!next) pollDue = false;
    if (!returned || !repository) return;
    fullDue = true;
    if (wsl() && !focusRead()) readWorkspace(false, "full");
    else tick();
  }

  function watch() {
    if (interval === null) interval = clock.setInterval(tick, POLL_MS);
    if (unsubscribe === null) unsubscribe = focus.subscribe(onFocus);
    focused = focus.hasFocus();
  }

  /** Feature 002 contract Δ8: after a service restart no view resumes, so `openView` is false then. */
  function start(registration: Registration, openView: boolean) {
    repository = registration;
    generation = registration.generation;
    observedHead = null;
    watch();
    readWorkspace(false, "full");
    requestStashes();
    if (openView) history?.open();
  }

  /** Resolves when no workspace read is in flight. Only a workspace read reply and `start` move the generation of `target`. */
  const readsSettled = (): Promise<void> => (pendingReads === 0 ? Promise.resolve() : new Promise((resolve) => void settled.push(resolve)));

  /** A wait of `review` for `read`. `reset` also ends it. */
  const reviewWait = (read: Promise<unknown>) =>
    new Promise<void>((resolve) => {
      const end = () => {
        reviewWaits = reviewWaits.filter((w) => w !== end);
        resolve();
      };
      reviewWaits.push(end);
      void read.then(end);
    });

  /** Reads the workspace in full to reconcile after a mutation (contract §3). Resolves with the snapshot ID of the reconcile read, or null. The caller shows the completion notice. */
  function mutationEnded(operation: string, response: BridgeResponse): Promise<string | null> {
    const started = runReads.get(response);
    if (started !== undefined) return started;
    if (APPROVAL_OPERATIONS.has(operation) && response.code !== undefined && APPROVAL_ENDED.has(response.code) && state.selection) requestComparison(state.selection.entryId);
    // Contract §9: an expired submodule token starts no Git process. The Submodules group answers it with a new `reviewSubmodules`, which a read would race.
    if (operation === "updateSubmodules" && response.state === "rejected" && response.code === "APPROVAL_EXPIRED") {
      update({});
      return Promise.resolve(null);
    }
    const read = new Promise<string | null>((resolve) => {
      reconciling = readWorkspace(false, "full", false, resolve) ?? null;
      update({});
    });
    reconciled = read;
    return read;
  }

  function reset() {
    epoch++;
    repository = null;
    pendingReads = 0;
    settled = [];
    reconciled = Promise.resolve();
    for (const end of reviewWaits.splice(0)) end();
    userReads = 0;
    paging = null;
    shown = null;
    reconciling = null;
    backgroundDue = false;
    latestRefs = null;
    latestStashes = null;
    latestBisect = null;
    labelMarks = null;
    historyInFlight = 0;
    comparisonsInFlight = 0;
    if (pollTimer !== null) clock.clearTimeout(pollTimer);
    pollTimer = null;
    pollDue = false;
    poll = null;
    runs = 0;
    reverts = 0;
    latest = null;
  }

  return {
    state: () => state,
    /** The repository and the newest generation of the open workspace (contract §2), or null. */
    target: () => (repository === null ? null : { repositoryId: repository.repositoryId, repositoryGeneration: generation }),
    track,
    readsSettled,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    /** A repository open. It shows no selected row (FR-034), and the history view opens beside the first full read. */
    open(registration: Registration) {
      reset();
      latestSelectionId = null;
      sessionBlocked = false;
      state = { ...INITIAL, historyEpoch: state.historyEpoch + 1 };
      set({ repository: registration });
      start(registration, true);
    },

    /**
     * The user Refresh action: F5, the header Refresh button, or the State unknown Refresh. `read` resolves with the snapshot ID of its workspace read, or null.
     * `followed` resolves after the replies of the `readRefs` and `readStashes` that the read starts. The service runs 2 reads per workspace, and at most 1 of them is a background read (contract §5). A read sent after `followed` cannot delay the stash list (feature 015 plan.md budget B7).
     */
    refresh(): { read: Promise<string | null>; followed: Promise<void> } {
      if (!repository) return { read: Promise.resolve(null), followed: Promise.resolve() };
      // plan.md Refresh row: F5 requests `readWorkspace` with `refresh: true` and a new history view together.
      let ended: (snapshotId: string | null) => void = () => {};
      const read = new Promise<string | null>((resolve) => void (ended = resolve));
      const followed = new Promise<void>((resolve) => void readWorkspace(true, "full", false, ended, resolve));
      history?.refresh();
      set({ historyEpoch: state.historyEpoch + 1 });
      return { read, followed };
    },

    selectEntry(entryId: string) {
      const entry = state.entries.find((e) => e.entryId === entryId);
      if (!entry) return;
      const same = state.selection?.entryId === entryId;
      update({ selection: { entryId, category: entry.category, pathBytes: entry.pathBytes }, selectedHunk: same ? state.selectedHunk : null });
      requestComparison(entryId);
    },

    /** Feature 004 spec FR-101: a filter hid the selected row. The diff shows its empty state, and a pending comparison read shows nothing. */
    clearSelection() {
      shown = null;
      latestSelectionId = null;
      update({ selection: null, comparison: null, selectedHunk: null });
    },

    /** Feature 016 plan.md D4: a new view reads the selected entry again. The newer `readComparison` supersedes the older one (contract §5). */
    setView(next: DiffView) {
      view = next;
      if (!state.selection) return;
      // Mockup board M3: the old rows go away at once, so no stale rows show while the new read runs.
      update({ comparison: null, selectedHunk: null });
      requestComparison(state.selection.entryId);
    },

    selectHunk(hunkId: string | null) {
      const hunks = comparisonFields(state.comparison?.result)?.hunks ?? [];
      if (hunkId === null || hunks.some((h) => h.hunkId === hunkId)) set({ selectedHunk: hunkId });
    },

    /** Contract §11 "Change polling": sends one `runWorkbench` and holds the change polls. Its end starts the reconcile read before the polls resume. `revert` marks a run of feature 008 or 012. */
    async run(send: (onProgress: OnProgress) => Promise<BridgeResponse>, onProgress?: OnProgress, revert = false): Promise<BridgeResponse> {
      const e = epoch;
      let held = false;
      const hold = (next: boolean) => {
        if (next === held || e !== epoch) return;
        held = next;
        runs += next ? 1 : -1;
        if (revert) reverts += next ? 1 : -1;
        if (!next) readEnded();
      };
      hold(true);
      try {
        const response = await send((event) => {
          // A merge tool, or a process with the stall flag (contract §6), can wait for a person for hours. The polls run meanwhile.
          hold(event.phase !== "mergetool" && event.stalled !== true);
          onProgress?.(event);
        });
        // An own bisect action gives its new marks, and its caller opens the new History view.
        const own = isObject(response.result) ? response.result.bisect : null;
        if (e === epoch && isBisectState(own) && own.state !== "unknown") labelMarks = marksOf(own);
        if (e === epoch) runReads.set(response, mutationEnded("runWorkbench", response));
        return response;
      } catch (error) {
        if (e === epoch) readWorkspace(false, "full");
        throw error;
      } finally {
        hold(false);
      }
    },

    mutationEnded,

    /**
     * A repository review (003 plan.md D12): it waits for the reconcile read of the last mutation and names the newest generation.
     * Contract §9: REPOSITORY_CHANGED sends one new request with the current generation, after the workspace reads end.
     */
    async review(target: { repositoryId: string; repositoryGeneration: number }, send: (target: { repositoryId: string; repositoryGeneration: number }) => Promise<BridgeResponse>): Promise<BridgeResponse> {
      const opened = epoch;
      // Contract §8: a reset during either wait drops the review. `target` names a repository that no longer shows.
      const dropped = (): BridgeResponse => ({ requestId: crypto.randomUUID(), state: "rejected", code: "UNKNOWN_TARGET" });
      await reviewWait(reconciled);
      if (opened !== epoch) return dropped();
      const named = () => (repository?.repositoryId === target.repositoryId ? { ...target, repositoryGeneration: generation } : target);
      const response = await send(named());
      if (response.code !== "REPOSITORY_CHANGED") return response;
      await reviewWait(readsSettled());
      return opened === epoch ? send(named()) : dropped();
    },

    /** Feature 024 plan.md D6: the Refresh of the bisect bar in the state `unknown`. */
    refreshBisect() {
      requestBisect();
    },

    /** Feature 027 FR-026: the full workspace read after a `backgroundFetch` end event. It never replaces the `reconciling` handle. During a reconcile read, it runs once after that read ends. */
    backgroundFetched() {
      if (reconciling === null) readWorkspace(false, "full");
      else backgroundDue = true;
    },

    /** The read after a trust approval is a full read (contract §3). */
    trustApproved(): Promise<void> {
      return new Promise((resolve) => void readWorkspace(false, "full", false, () => resolve()));
    },

    /** Contract §8 "Service restart": run `restoreWorkspace` again and block mutations until a `refresh: true` read succeeds. */
    serviceSession() {
      const shownKey = repository?.worktreeKey ?? null;
      reset();
      sessionBlocked = true;
      const e = epoch;
      update({ repository: null, workspace: null, entries: [], comparison: null, selectedHunk: null, refreshing: false, stashes: null, stashesFailure: null, bisect: null, bisectReading: false });
      void bridge.restoreWorkspace().then((response) => {
        if (e !== epoch) return;
        if (response.state !== "succeeded" || !isRegistration(response.result)) return update({ readFailure: response });
        set({ repository: response.result });
        // The stale view of the same worktree stays until Refresh. Another worktree gets its own view.
        start(response.result, response.result.worktreeKey !== shownKey);
      });
    },

    dispose() {
      reset();
      if (interval !== null) clock.clearInterval(interval);
      interval = null;
      unsubscribe?.();
      unsubscribe = null;
      listeners.clear();
    },
  };
}

export type Requests = ReturnType<typeof createRequests>;
