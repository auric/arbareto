// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { z } from "zod";
import type { Blame, CommitChanges, CommitFile, CompareChanges, Head as HeadSchema, HistoryViewRow, LoadHistoryResult, OpenHistoryResult, ReadHistoryRowsResult, SearchHistoryResult } from "../../contracts/envelope";
import { COMPARE_UNKNOWN_CAUSES, type BlameUnavailableReason, type CompareUnknownCause } from "../../contracts/errors";
import { filterText } from "../../contracts/filter-text";
import type { DiffView } from "../../contracts/diff-view";
import { DEFAULT_VIEW, isDefaultView } from "../../contracts/diff-view-values";
import { FILTER_TEXT_BYTES, HISTORY_DATE_MAX_SECONDS, HISTORY_LOAD_MARGIN, HISTORY_RENDERER_CACHE_BYTES, HISTORY_ROWS_PER_REQUEST, PICK_COMMITS } from "../../contracts/limits";
import type { BridgeResponse, createBridge } from "../bridge";
import { bytesOf } from "./commit-tree";
import * as nav from "./navigation";

// Feature 002 plan.md D5 and D6, data-model §6 and §8, contract Δ3 and Δ8. The service holds the view. This store holds O(visible + cache) only.

export type HistoryBridge = Pick<ReturnType<typeof createBridge>, "openHistory" | "loadHistory" | "readHistoryRows" | "searchHistory" | "closeHistory" | "resolveRevision" | "findHistoryRow" | "cancel">;
export type ViewRow = z.infer<typeof HistoryViewRow>;
export type Head = z.infer<typeof HeadSchema>;
type Opened = Extract<z.infer<typeof OpenHistoryResult>, { viewId: string }>;
type Rows = z.infer<typeof ReadHistoryRowsResult>;
type Found = Extract<Rows, { target: "found" }>;
type Refusal = { reason?: string; remedy?: Remedy; field?: "author" | "committer" };
export type Remedy = { text: string; command: string | null };
export type Scope = "all" | "current" | "selected";
/** Feature 019 plan.md D4: the origin of a selection. Only `step` and `user` add a navigation entry. `store` marks the selections that the store makes. */
export type SelectSource = "step" | "user" | "back" | "forward" | "store";
/** Feature 019 data-model §2. An absent or empty field is inactive. `from` and `to` are local days in the `YYYY-MM-DD` form. */
export type SearchFields = { author?: string; committer?: string; from?: string; to?: string };
/** Feature 019 data-model §6: the FR-014 and FR-024 notice. `running`: the search has not reached the commit yet. `pickLimit`: feature 017 FR-054 refused a larger selection. `noCommit`: the reference `name` peels to a tree or a blob. */
export type NavNotice = { kind: "missing"; oid: string; causes: ("scope" | "firstParent" | "filter")[]; limit: boolean } | { kind: "running" } | { kind: "pickLimit" } | { kind: "noCommit"; name: string };
/** Feature 019 data-model §6: the `resolveRevision` outcome. A refusal with `code` null is a `succeeded` response with a result of unknown form. */
export type Resolved = { state: "resolved"; oid: string } | { state: "refused"; code: string | null; reason?: string } | { state: "canceled" };
export type HistoryMode = "filter" | "highlight";
/** Feature 019 data-model §4: the outcome of one find. `wrapped`: the search passed the end of the list. A failure with `code` null is a `succeeded` response with a result of unknown form. */
export type FindOutcome = { state: "found"; wrapped: boolean } | { state: "none"; complete: boolean } | { state: "canceled" } | { state: "failed"; code: string | null };

/** data-model §8: a page holds 128 rows. */
export const PAGE_ROWS = 128;

export type SearchState = {
  text: string;
  /** Feature 019: the active filter fields of this search. */
  fields: SearchFields;
  mode: HistoryMode;
  /** data-model §6. */
  state: "running" | "finished" | "stopped" | "refused" | "failed";
  /** The `operationId` of the search request, from its accepted event (contract Δ2). */
  searchId: string | null;
  /** The progress counter while the search runs. The final count after `finished` (spec FR-039). */
  matches: number;
  settled: number;
  shallow: boolean;
  /** Absent on `failed`: a `succeeded` response with a result of unknown form (feature 004 plan.md D15 "Malformed result"). */
  code?: string;
  reason?: string;
  /** `filter-text.ts` names the refused characters. Feature 019 contract Δ6 (decision 2026-12-11): the renderer reason `date-bounds` marks a date outside 1970-01-01 to 9999-12-31. */
  found?: string | null;
  /** Feature 019 contract Δ2: the field of an author or committer refusal. */
  field?: "author" | "committer";
  remedy?: Remedy;
};

/** The selected list item: `WORKING_ROW`, `INDEX_ROW`, or a commit OID. `index` is the row index in the list of `mode`. */
export type Selection = { id: string; index: number | null; mode: "full" | "filter" };

/** Feature 017 FR-050: a selected commit row. `index` is its row index in the shown list. */
export type Picked = { oid: string; index: number };

export type HistoryState = {
  scope: Scope;
  /** Feature 019 data-model §1: the selected full ref names, only with the `selected` scope. */
  refs: readonly string[];
  firstParent: boolean;
  /** Feature 019 data-model §3. It stays through every reopen with `keep` and clears on a repository open or close (FR-026). */
  navigation: nav.Navigation;
  /** Feature 019 FR-014 and FR-024. The next selection clears it. */
  notice: NavNotice | null;
  /** Counts the `goToOid` calls that found their commit, also the selected one. The list then docks the commit, as a row click does. */
  arrivals: number;
  view: Opened | null;
  /** The `nextRequestSeq()` value when the `openHistory` response arrived. Only reads sent later can be newer than the view (contract Δ8). */
  openedSeq: number;
  opening: boolean;
  /** The view kept the selection, and no later selection action or reveal request came. The list then keeps its place when it is the same list (spec FR-008). */
  refreshed: boolean;
  /** A new view keeps the selected commit: `reading` until its row in the shown list is known, `failed` when the row read failed. Each selection clears it. */
  place: { state: "reading" } | { state: "failed"; code: string } | null;
  /** The own commit that this view came after: `to` is the child of `from`, or replaces it with `amend`. */
  own: OwnCommit | null;
  /** `code` null: a `succeeded` response with a result of unknown form (feature 004 plan.md D15 "Malformed result"). */
  openFailure: { code: string | null; reason?: string; remedy?: Remedy } | null;
  /** The rows that the view holds (contract Δ3 `rowCount`). */
  viewRows: number;
  complete: boolean;
  /** The most lanes so far. It never shrinks during a view (spec FR-016). */
  lanes: number;
  load: { kind: "scroll" | "end" | "oid"; rows: number; operationId: string | null } | null;
  /** plan.md D6: after a Cancel or a `DEADLINE`, no scroll load starts until the more-rows row shows again. */
  halted: boolean;
  /** An `OUTPUT_LIMIT` end of a load. The rows stay, and no load starts. */
  limit: { reason: string } | null;
  /** The remedy of a `DEADLINE` load. */
  deadline: Remedy | null;
  /** A load failure that no other rule handles. It halts loads like a Cancel (plan.md D6). */
  loadFailure: { code: string; reason?: string } | null;
  stale: { code: string; reason?: string } | null;
  search: SearchState | null;
  /** Spec FR-038: the last match move found no earlier or later match. */
  matchEnd: "first" | "last" | null;
  /** A match move waits for the search to reach its target (spec FR-037). */
  waiting: boolean;
  selection: Selection | null;
  /** Feature 017 FR-050 and FR-054: every selected commit in row order, 2 to `PICK_COMMITS` rows with the row of `selection`. Empty while one row or no row is selected. */
  picked: readonly Picked[];
  /** The view ID at the last `select()`. A new view sets it to null and keeps the selection until `readAt` finds the row (contract Δ3 `commitTarget`). */
  selectedIn: string | null;
  /** The list that `selection.index` belongs to, or null without an index. */
  selectedList: string | null;
  /** The stopped, refused, or failed search of the text in the box, while another search or no search shows. */
  ended: SearchState | null;
  /** The new active row of the list. `seq` changes with each request. The list scrolls it into view, unless `still` is true. */
  reveal: { item: number; seq: number; still?: boolean } | null;
  /** Changes with each cache change. */
  version: number;
  /** Feature 014 data-model §3: the path filter. Kept on Refresh and a scope switch. */
  filterPaths: readonly string[];
  /** Feature 014 spec FR-018: F or H moved the selection from `oid` to the next or the last match. */
  moved: { oid: string; to: "next" | "last"; several: boolean } | null;
};

type Page = { rows: ViewRow[]; bytes: number; settled: boolean };
/** A details read: the row of a `found` target, another contract Δ3 target, a canceled read, a failure code, or a view that ended. */
/** A failed `code` null: a `succeeded` response with a result of unknown form (feature 004 plan.md D15 "Malformed result"). */
export type Details = { state: "found"; row: ViewRow } | { state: "none" | "unknown" | "canceled" | "ended" } | { state: "failed"; code: string | null };

export type OwnCommit = { from: string; to: string; amend: boolean };

const NONE_PICKED: readonly Picked[] = [];

const INITIAL: Omit<HistoryState, "scope" | "refs" | "firstParent" | "navigation" | "arrivals"> = {
  notice: null,
  view: null,
  openedSeq: 0,
  opening: false,
  refreshed: false,
  place: null,
  own: null,
  openFailure: null,
  viewRows: 0,
  complete: false,
  lanes: 1,
  load: null,
  halted: false,
  limit: null,
  deadline: null,
  loadFailure: null,
  stale: null,
  search: null,
  matchEnd: null,
  waiting: false,
  selection: null,
  picked: NONE_PICKED,
  selectedIn: null,
  selectedList: null,
  ended: null,
  reveal: null,
  version: 0,
  filterPaths: [],
  moved: null,
};

/** The two rows above the commits (spec FR-013). */
export const SPECIAL_ROWS = 2;

/** Contract Δ8: the view keeps its rows and states its reason. */
const STALE_CODES = new Set(["HISTORY_CHANGED", "OBJECT_MISSING", "MALFORMED_GIT_OUTPUT", "GIT_FAILED", "REPOSITORY_UNAVAILABLE", "UNKNOWN_TARGET", "STATE_UNKNOWN", "SERVICE_UNAVAILABLE"]);
export const sameHead = (a: Head, b: Head) => a.state === b.state && (a as { target?: string }).target === (b as { target?: string }).target && (a as { oid?: string }).oid === (b as { oid?: string }).oid;

/** Contract Δ8: a newer `readRefs.refsDigest` or `readWorkspace.head` than the view shows the "References changed" notice. */
let requestSeq = 0;
/** Orders the read sends of `requests.ts` against the `openHistory` arrivals. WebView2 rounds `performance.now()`, so equal clock stamps cannot order them. */
export const nextRequestSeq = () => ++requestSeq;

export function refsChanged(view: Pick<Opened, "refsDigest" | "head"> | null, refsDigest: string | null, head: Head | null): boolean {
  if (view === null) return false;
  return (refsDigest !== null && refsDigest !== view.refsDigest) || (head !== null && !sameHead(head, view.head));
}

// ---- Feature 019 plan.md D7 and data-model §2: filter fields ----

/** Seconds of local 00:00:00 of a day. ECMA-262 LocalTime uses the OS time zone. The seconds part is zero, so the value is an integer. */
export const localDayStart = (y: number, m: number, d: number) => new Date(y, m - 1, d, 0, 0, 0).getTime() / 1000;
/** Seconds of local 23:59:59 of a day. */
export const localDayEnd = (y: number, m: number, d: number) => new Date(y, m - 1, d, 23, 59, 59).getTime() / 1000;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
/** A calendar day from 1970-01-01 to 9999-12-31 in the `type="date"` value form, or null. */
function dayOf(text: string): [number, number, number] | null {
  const m = DAY.exec(text);
  if (m === null) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // The `Date` constructor rolls an invalid day over, so a changed field marks an invalid day.
  const date = new Date(y, mo - 1, d);
  return y >= 1970 && date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d ? [y, mo, d] : null;
}

/** FR-033: the `since` and `until` payload of the date fields, or the refusal. `order`: the start is after the end. `range`: a day is not a valid day from 1970-01-01 to 9999-12-31. */
export function dateBounds(from?: string, to?: string): { since?: number; until?: number } | { refused: "order" | "range" } {
  const start = from === undefined ? undefined : dayOf(from);
  const end = to === undefined ? undefined : dayOf(to);
  if (start === null || end === null) return { refused: "range" };
  if (from !== undefined && to !== undefined && from > to) return { refused: "order" };
  // Git stores no commit time below 0, so a start before the epoch in the local time zone becomes 0 (FR-033).
  // Decision 2026-12-11: west of UTC, 9999-12-31 23:59:59 local lies above the contract Δ2 bound, so the end clamps to it.
  const since = start === undefined ? undefined : Math.max(0, localDayStart(...start));
  const until = end === undefined ? undefined : Math.min(HISTORY_DATE_MAX_SECONDS, localDayEnd(...end));
  return { ...(since === undefined ? {} : { since }), ...(until === undefined ? {} : { until }) };
}

/** The fields without empty values. */
function activeFields(fields: SearchFields): SearchFields {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== "")) as SearchFields;
}
const sameFields = (a: SearchFields, b: SearchFields) => a.author === b.author && a.committer === b.committer && a.from === b.from && a.to === b.to;

export type HistoryView = ReturnType<typeof createHistoryView>;

/** One history view of one repository. `target` gives the repository of each request. `readsSettled` resolves when no workspace read is in flight (requests.ts). */
export function createHistoryView(bridge: HistoryBridge, target: () => { repositoryId: string; repositoryGeneration: number }, cacheLimit = HISTORY_RENDERER_CACHE_BYTES, readsSettled: () => Promise<void> = () => Promise.resolve()) {
  let state: HistoryState = { ...INITIAL, scope: "all", refs: [], firstParent: false, navigation: nav.EMPTY_NAVIGATION, arrivals: 0 };
  const listeners = new Set<() => void>();
  // The text that the user typed or that a search did not apply, else null. It is outside `state`, so a typed character does not render the list.
  let draft: string | null = null;
  // The filter that waits for its start: for the end of a load, or for an open view.
  let requested: Pick<SearchState, "text" | "mode" | "fields"> | null = null;
  /** The filter that the service gets or has. */
  const wanted = () => requested ?? (state.search?.state === "running" || state.search?.state === "finished" ? state.search : null);
  const boxText = () => draft ?? wanted()?.text ?? "";
  const setDraft = (text: string) => {
    draft = text === "" ? null : text;
    if (state.ended !== null) set({ ended: null });
    else for (const listener of listeners) listener();
  };
  /** The search that explains the draft, or null. */
  const reason = () => [state.search, state.ended].find((s) => s !== null && s.text === draft && s.state !== "running" && s.state !== "finished") ?? null;
  /** No list is fixed: the open or the start of a filter still runs. */
  const unsettled = () =>
    state.opening || state.openFailure !== null || (requested !== null ? requested.mode === "filter" && state.view !== null && state.stale === null : state.search?.state === "running" && state.search.mode === "filter" && state.search.searchId === null);
  let waits: { ready(): boolean; resolve(): void }[] = [];
  /** Resolves at the first state change that makes `ready` true. */
  const until = (ready: () => boolean) => new Promise<void>((resolve) => waits.push({ ready, resolve }));
  const releaseWaits = () => {
    if (waits.length === 0) return;
    const over = waits.filter((w) => w.ready());
    waits = waits.filter((w) => !over.includes(w));
    for (const wait of over) wait.resolve();
  };
  // LRU order: Map insertion order, oldest first.
  const pages = new Map<number, Page>();
  let cacheBytes = 0;
  let cacheKey = "";
  let visible = { first: 0, last: -1 };
  // True after the list reported its first window.
  let shown = false;
  let moreShown = false;
  // The row n of the last `demand`.
  let needed = 0;
  // A newer view or a newer search makes older responses void.
  let epoch = 0;
  let searchSeq = 0;
  // The `searchSeq` of a running search whose cancel waits for its operation ID (T069).
  let searchCancel = 0;
  let revealSeq = 0;
  // The code of the last failed `readAt` since the search for the kept row started.
  let rowFailure: string | null = null;
  // One `placeAgain` runs at a time.
  let lookingAgain = false;
  let reading = false;
  // True when a pump came while a row read was in flight. Plan.md D6: the latest request wins.
  let pumpMissed = false;
  let loading: Promise<BridgeResponse | null> | null = null;
  // The newest selection action wins (019 T050 and T057). An older action that still waits for its reads selects nothing.
  let turn = 0;
  // The turn also owns the match wait, so the note of an overtaken match ends here.
  const takeTurn = () => {
    const mine = ++turn;
    if (state.waiting) set({ waiting: false });
    return mine;
  };
  let cancelWanted = false;
  // The Cancel presses of the load row.
  let userStops = 0;
  // Feature 017: the list that `state.picked` belongs to, and the row index where its range starts.
  let pickedList = "";
  let noticeList = "";
  let anchor = 0;

  const set = (next: Partial<HistoryState>) => {
    state = { ...state, ...next };
    // Feature 017: a row index is valid in one list only, so a list change ends the multi-selection.
    if (state.picked.length > 0 && pickedList !== listNow()) state = { ...state, picked: NONE_PICKED };
    // The FR-014 notice speaks of the list that showed at its start.
    if (next.notice != null) noticeList = listNow();
    if (state.notice?.kind === "missing" && noticeList !== listNow()) state = { ...state, notice: null };
    for (const listener of listeners) listener();
    releaseWaits();
  };
  const repository = () => ({ repositoryId: target().repositoryId });
  /** Contract Δ3: a `searchId` is valid only while its search runs and after it finished. A cancel, a failure, or a `limited` end ends it. */
  const liveSearch = () => {
    const search = state.search;
    return search !== null && search.searchId !== null && (search.state === "running" || search.state === "finished") ? search : null;
  };
  const filterMode = () => liveSearch()?.mode === "filter";
  /** A row index is valid only in the list that it came from: one view, or one search of one view. */
  const listOf = (mode: Selection["mode"]) => `${state.view?.viewId}:${mode === "filter" ? `filter:${state.search?.searchId}` : "full"}`;
  const listNow = () => listOf(filterMode() ? "filter" : "full");
  /** The index of the selected commit in the shown list, or null. */
  const selectedIndex = () => (state.selection !== null && state.selectedList === listNow() ? state.selection.index : null);
  const searching = () => state.search?.state === "running";
  /** Feature 014 spec FR-012: no row of a path search is known until Git ends its walk. */
  const pathWalk = () => searching() && state.filterPaths.length > 0;
  /** The commit rows of the shown list. Filter mode lists the matches (contract gap: filter rows count by match). */
  const listRows = () => (filterMode() ? (pathWalk() ? 0 : state.search!.matches) : state.viewRows);
  /** Contract Δ3: the read target of the shown list. */
  const listComplete = () => (filterMode() ? state.search!.state === "finished" : state.complete || state.limit !== null);

  function rowsState(result: { rowCount: number; complete: boolean; lanes: number }): Partial<HistoryState> {
    return { viewRows: Math.max(state.viewRows, result.rowCount), complete: state.complete || result.complete, lanes: Math.max(state.lanes, result.lanes) };
  }

  /** Contract Δ3: `UNKNOWN_TARGET` of a read with `searchId` can name the ended search, not the view. Only a read without `searchId` makes the view stale then. */
  function readFailed(response: BridgeResponse, withSearch: boolean) {
    if (!(withSearch && response.code === "UNKNOWN_TARGET")) stale(response);
  }

  function stale(response: BridgeResponse): boolean {
    const code = response.code ?? (response.state === "unknown" ? "STATE_UNKNOWN" : undefined);
    // Contract Δ8 condition 4: a `failed` OUTPUT_LIMIT marks the view stale. A `limited` one does not.
    if (code === undefined || !(STALE_CODES.has(code) || (code === "OUTPUT_LIMIT" && response.state === "failed"))) return false;
    set({ stale: { code, reason: (response.result as Refusal | undefined)?.reason }, load: null });
    return true;
  }

  function select(id: string, index: number | null, mode: Selection["mode"] = filterMode() ? "filter" : "full", reveal: boolean | "still" = true, source: SelectSource = "user", picked?: readonly Picked[]) {
    const item = id === "working-directory" ? 0 : id === "index" ? 1 : index === null ? null : SPECIAL_ROWS + index;
    // Feature 019 FR-020 and FR-021: the Working directory and Index rows are no entries.
    const entry = item !== 0 && item !== 1 && (source === "user" || source === "step");
    if (source !== "store") takeTurn();
    const navigation = entry ? nav.select(state.navigation, id, source === "step") : state.navigation;
    const old = state.selection;
    // A store selection of the same row, as after a highlight search, keeps the multi-selection.
    const rows = picked ?? (source === "store" && old?.id === id && old.index === index && old.mode === mode ? state.picked : NONE_PICKED);
    set({ selection: { id, index, mode }, picked: rows, selectedIn: state.view?.viewId ?? null, selectedList: index === null ? null : listOf(mode), matchEnd: null, moved: null, place: null, refreshed: source === "store" && state.refreshed, notice: source === "store" && state.notice?.kind === "missing" ? state.notice : null, navigation, ...(reveal !== false && item !== null ? { reveal: { item, seq: ++revealSeq, ...(reveal === "still" ? { still: true } : {}) } } : {}) });
  }

  /** Selects the first row of a read. False when another list shows now, because its index is not valid there. The store also selects a row of the full list behind a filter, without a scroll. */
  function selectFound(found: { rows: ViewRow[]; list: string; mode: Selection["mode"] }, source: SelectSource = "user"): boolean {
    const shown = found.list === listNow();
    if (!shown && (source !== "store" || found.list !== listOf("full"))) return false;
    select(found.rows[0]!.oid, found.rows[0]!.index, found.mode, shown, source);
    return true;
  }

  // ---- Feature 017 FR-050 and FR-054: multi-select ----

  // The label kind `stash` marks the commit of refs/stash. FR-050 does not name it, so it joins no selection.
  const isStash = (r: ViewRow) => r.labels.some((l) => l.kind === "stash");

  /** The rows `first` to `first + count - 1` of the shown list, or null. The cache gives them, else one read of the rows that the service holds. No load starts. */
  function cachedRows(first: number, count: number): ViewRow[] | null {
    const rows = Array.from({ length: count }, (_, i) => row(first + i));
    return rows.every((r) => r !== undefined) ? rows : null;
  }
  async function readSpan(first: number, count: number): Promise<ViewRow[] | null> {
    const found = await readAt({ row: first }, undefined, "none", count);
    return found?.target === "found" && found.rows.length === count ? found.rows : null;
  }

  type PickRun = { turn: number; list: string; last: Promise<void> };
  // The multi-select actions that share one turn, until the last one ends.
  let picking: PickRun | null = null;
  const pickWaits = () => picking !== null && picking.turn === turn && picking.list === listNow();

  /**
   * `toggle`: Ctrl+click. `range`: Shift+click, Shift+Up, and Shift+Down, from the anchor to `index`. The row must be loaded. A refused action changes no selection.
   * `step` is the direction of Shift+Up and Shift+Down, which step over a stash row. An action that comes during the read of an older one applies after it.
   */
  function pick(index: number, how: "toggle" | "range", step: -1 | 0 | 1 = 0): Promise<void> {
    const target = cachedRows(index, 1)?.[0];
    if (target === undefined || (isStash(target) && step === 0)) return Promise.resolve();
    const older = pickWaits() ? picking : null;
    const run = older ?? { turn: takeTurn(), list: listNow(), last: Promise.resolve() };
    const next = () => pickStep(run, target, how, step);
    const last = older === null ? next() : run.last.then(next);
    run.last = last;
    picking = run;
    void last.then(() => {
      if (picking === run && run.last === last) picking = null;
    });
    return last;
  }

  async function pickStep(run: PickRun, target: ViewRow, how: "toggle" | "range", step: -1 | 0 | 1) {
    const wins = () => run.turn === turn && run.list === listNow();
    if (!wins()) return;
    if (isStash(target)) {
      // The window can end at the stash row, so the row after it can be outside the cache.
      const over = target.index + step;
      const rows = over < 0 || over >= listRows() ? null : (cachedRows(over, 1) ?? (await readSpan(over, 1)));
      if (rows === null || !wins() || isStash(rows[0]!)) return;
      target = rows[0]!;
    }
    const index = target.index;
    const selection = state.selection;
    const at = selectedIndex();
    const focus = at === null ? null : { oid: selection!.id, index: at };
    const range = how === "range";
    const start = range && state.picked.length > 0 ? anchor : (focus?.index ?? null);
    const refuse = () => set({ notice: { kind: "pickLimit" } });
    if (range && start !== null && Math.abs(index - start) >= PICK_COMMITS) return refuse();
    let held = state.picked;
    if (start !== null && (range || held.length === 0)) {
      const first = range ? Math.min(start, index) : start;
      const count = range ? Math.abs(index - start) + 1 : 1;
      const rows = cachedRows(first, count) ?? (await readSpan(first, count));
      if (rows === null || !wins()) return;
      // A stash row is no anchor.
      held = isStash(rows[start - first]!) ? [] : rows.filter((r) => !isStash(r)).map((r) => ({ oid: r.oid, index: r.index }));
    }
    const added = { oid: target.oid, index };
    const show = (rows: readonly Picked[], to: Picked, from: number) => {
      // The shown row proves each commit.
      if (rows.some((p) => (cachedRows(p.index, 1)?.[0]?.oid ?? p.oid) !== p.oid)) return;
      [pickedList, anchor] = [run.list, from];
      // A removed row stays under the pointer, so the focus moves without a scroll.
      select(to.oid, to.index, undefined, to.index === index ? true : "still", step === 0 ? "user" : "step", rows.length > 1 ? rows : NONE_PICKED);
      run.turn = turn;
    };
    if (held.length === 0) return show([], added, index);
    if (range) return show(held, added, start!);
    if (!held.some((p) => p.index === index)) return held.length >= PICK_COMMITS ? refuse() : show([...held, added].sort((a, b) => a.index - b.index), added, index);
    const rest = held.filter((p) => p.index !== index);
    // The last selected row stays selected.
    if (rest.length === 0) return;
    const next = focus !== null && focus.index !== index ? focus : rest.reduce((a, b) => (Math.abs(b.index - index) < Math.abs(a.index - index) ? b : a));
    show(rest, next, next.index);
  }

  /** Escape and a plain move to a row that is not loaded: only the focus row stays selected, and a waiting action ends. False without both. */
  function clearPicked(): boolean {
    if (state.picked.length === 0 && !pickWaits()) return false;
    takeTurn();
    set({ picked: NONE_PICKED, notice: null });
    return true;
  }

  // ---- Row reads ----

  async function readAt(at: { row: number } | { oid: string } | { match: "next" | "previous"; from: number } | { end: true }, mode: "full" | "filter" = filterMode() ? "filter" : "full", text: "none" | "rows" | "details" = "rows", count = 1) {
    const view = state.view;
    if (view === null) return null;
    const live = liveSearch();
    const list = listOf(mode);
    // The search ended before the read, so its list is gone. The contract refuses the read.
    if (live === null && (mode === "filter" || "match" in at)) return null;
    // `at: {match}` needs the search. Highlight rows carry `match`.
    const withSearch = live !== null && (mode === "filter" || live.mode === "highlight" || "match" in at);
    const response = await bridge.readHistoryRows(repository(), { viewId: view.viewId, mode, ...(withSearch ? { searchId: live.searchId! } : {}), at, count, text });
    if (view !== state.view) return null;
    if (response.state !== "succeeded") {
      rowFailure = response.code ?? response.state;
      readFailed(response, withSearch);
      return null;
    }
    const result = response.result as Rows;
    if ("target" in result) set(rowsState(result));
    return "target" in result ? { ...result, list, mode } : null;
  }

  function evict() {
    for (const [page, entry] of pages) {
      if (cacheBytes <= cacheLimit) return;
      if (page * PAGE_ROWS <= visible.last && (page + 1) * PAGE_ROWS > visible.first) continue;
      pages.delete(page);
      cacheBytes -= entry.bytes;
    }
  }

  function store(found: Found) {
    // The result `bytes` covers all its rows. Each page takes its share.
    const share = found.rows.length === 0 ? 0 : found.bytes / found.rows.length;
    const byPage = new Map<number, ViewRow[]>();
    for (const row of found.rows) {
      const page = Math.floor(row.index / PAGE_ROWS);
      byPage.set(page, [...(byPage.get(page) ?? []), row]);
    }
    for (const [page, rows] of byPage) {
      // A page keeps only the rows from its first row on, without a gap.
      const start = page * PAGE_ROWS;
      const contiguous: ViewRow[] = [];
      for (const row of rows) if (row.index === start + contiguous.length) contiguous.push(row);
      if (contiguous.length === 0) continue;
      const old = pages.get(page);
      if (old !== undefined) cacheBytes -= old.bytes;
      pages.delete(page);
      const settled = contiguous.every((r) => r.cell !== null && r.match !== null);
      pages.set(page, { rows: contiguous, bytes: share * contiguous.length, settled });
      cacheBytes += share * contiguous.length;
    }
    evict();
  }

  /** The cache holds the rows of one list: the view, the mode, and the search. */
  const keyNow = () => {
    const live = liveSearch();
    return `${state.view?.viewId}:${live?.mode === "filter" ? "filter" : "full"}:${live?.searchId ?? ""}`;
  };

  /** One row read in flight per view. The newest window wins: a read starts for it when the previous one ends. */
  function pump() {
    const view = state.view;
    if (reading) return void (pumpMissed = true);
    if (view === null || state.stale !== null) return;
    const live = liveSearch();
    const mode = live?.mode === "filter" ? "filter" : "full";
    const searchId = live === null ? null : live.searchId;
    const key = keyNow();
    if (key !== cacheKey) {
      pages.clear();
      cacheBytes = 0;
      cacheKey = key;
    }
    const total = listRows();
    const last = Math.min(visible.last, total - 1);
    if (last < visible.first) return;
    const missing: number[] = [];
    for (let page = Math.floor(visible.first / PAGE_ROWS); page <= Math.floor(last / PAGE_ROWS); page++) {
      const entry = pages.get(page);
      const expected = Math.min(PAGE_ROWS, total - page * PAGE_ROWS);
      if (entry === undefined || entry.rows.length < expected) missing.push(page);
      else {
        // The visible pages are the newest in LRU order.
        pages.delete(page);
        pages.set(page, entry);
      }
    }
    if (missing.length === 0) return;
    const first = missing[0]!;
    const count = Math.min(HISTORY_ROWS_PER_REQUEST, (missing.at(-1)! - first + 1) * PAGE_ROWS, total - first * PAGE_ROWS);
    reading = true;
    pumpMissed = false;
    void textRead(() => bridge.readHistoryRows(repository(), { viewId: view.viewId, mode, ...(searchId !== null ? { searchId } : {}), at: { row: first * PAGE_ROWS }, count, text: "rows" })).then(
      (response) => {
        reading = false;
        if (view !== state.view) return pump();
        const result = response.result as Rows | undefined;
        if (response.state === "succeeded" && result !== undefined && "target" in result) {
          if (result.target === "found" && key === cacheKey) store(result);
          set({ ...rowsState(result), version: state.version + 1 });
          // A read that fills its first page up to its own `count` makes progress. Another read follows only then or after a request from outside the read, so a short result cannot loop.
          // A load can end during the read, so `listRows()` can be larger now than at the send.
          if (keyNow() !== key || pumpMissed || pages.get(first)?.rows.length === Math.min(PAGE_ROWS, count)) pump();
          return;
        }
        // A newer text read of the view cancels this one (contract Δ3).
        if (response.state === "canceled") return pump();
        readFailed(response, searchId !== null);
        // Only a request from outside this read starts another one, so a repeating failure cannot loop. A stale view refuses in `pump`.
        if (keyNow() !== key || pumpMissed) pump();
      },
    );
  }

  // Contract Δ3: a newer text read cancels an unfinished one of the same view. Page reads and details reads take turns, so they never cancel each other.
  let textQueue: Promise<unknown> = Promise.resolve();
  function textRead(run: () => Promise<BridgeResponse>): Promise<BridgeResponse> {
    const next = textQueue.then(run);
    textQueue = next.catch(() => {});
    return next;
  }

  /** plan.md D7 History-ready frame: every visible commit row has its text and its cell. A known empty list is ready. */
  function windowReady(): boolean {
    if (state.view === null || !shown) return false;
    const last = Math.min(visible.last, listRows() - 1);
    if (last < visible.first) return listComplete();
    for (let i = visible.first; i <= last; i++) {
      const r = row(i);
      if (r === undefined || r.cell === null || (r.subject === undefined && r.textLimit !== true)) return false;
    }
    return true;
  }

  /** The cached row of list index `i`, or undefined while it is not loaded. The cache can still hold the list before a filter, until the page read in flight ends. */
  function row(i: number): ViewRow | undefined {
    if (cacheKey !== keyNow()) return undefined;
    return pages.get(Math.floor(i / PAGE_ROWS))?.rows[i % PAGE_ROWS];
  }

  // ---- Loads ----

  function runLoad(need: { row: number } | { oid: string } | { end: true }, kind: "scroll" | "end" | "oid"): Promise<BridgeResponse | null> {
    const view = state.view!;
    cancelWanted = false;
    set({ load: { kind, rows: state.viewRows, operationId: null }, deadline: null, loadFailure: null });
    const done = bridge
      .loadHistory(repository(), { viewId: view.viewId, need }, (event) => {
        if (view !== state.view || state.load === null) return;
        // Contract Δ3: the `history-load` progress `rows` counts the rows that the view serves.
        const rows = event.counters.rows;
        set({ load: { ...state.load, operationId: event.operationId, rows: rows ?? state.load.rows }, ...(rows === undefined ? {} : { viewRows: Math.max(state.viewRows, rows) }) });
        if (cancelWanted) cancelLoad();
        else pump();
      })
      .then((response) => {
        if (view !== state.view) return null;
        loading = null;
        const result = response.result as (z.infer<typeof LoadHistoryResult> & Refusal) | undefined;
        const viewRows = Math.max(state.viewRows, typeof result?.rows === "number" ? result.rows : 0);
        if (response.state === "succeeded") set({ load: null, viewRows, complete: result?.complete === true });
        else if (response.state === "canceled") set({ load: null, viewRows, halted: true });
        else if (response.code === "DEADLINE") set({ load: null, viewRows, halted: true, deadline: result?.remedy ?? null });
        else if (response.state === "limited" && response.code === "OUTPUT_LIMIT") set({ load: null, viewRows, limit: { reason: result?.reason ?? "" } });
        else if (!stale(response)) set({ load: null, viewRows, halted: true, loadFailure: { code: response.code ?? response.state, reason: result?.reason } });
        pump();
        return response;
      });
    loading = done;
    return done;
  }

  /** Cancels the running load. Its rows and the selection stay (spec FR-009). */
  function cancelLoad() {
    const operationId = state.load?.operationId;
    if (operationId === undefined) return;
    if (operationId === null) cancelWanted = true;
    else void bridge.cancel({ operationId });
  }

  /** The load Cancel of the user. It also stops a search that waits for this load (T069). Internal paths call `cancelLoad`. */
  function stopLoad() {
    userStops++;
    const dropped = requested;
    stopSearch();
    cancelLoad();
    if (dropped === null || state.filterPaths.length === 0 || liveSearch() !== null) return;
    // Feature 014 spec FR-012: a stopped path filter leaves no chip.
    if (dropped.text !== "") draft ??= dropped.text;
    set({ filterPaths: [], moved: null, version: state.version + 1 });
    void toFull();
  }

  /** plan.md D6: End and a search first cancel a running load and wait for its terminal response. */
  async function settleLoad() {
    if (loading === null) return;
    const running = loading;
    cancelLoad();
    await running;
  }

  /** plan.md D6: one load runs at a time. A scroll load is canceled first. An End or OID load that runs keeps its turn, and `own` is false after the wait for it. Null when the view ended. */
  async function nextLoad(need: { oid: string } | { end: true }, kind: "end" | "oid"): Promise<{ own: boolean; response: BridgeResponse | null } | null> {
    const view = state.view;
    while (state.view === view && state.load?.kind === "scroll" && loading !== null) await settleLoad();
    if (view === null || state.view !== view) return null;
    const own = state.load === null;
    return { own, response: await (own ? runLoad(need, kind) : loading) };
  }

  /** `first` and `last` are the commit rows of the window. `more` is true while the more-rows row shows. `need` is the plan.md D6 row n. */
  function demand(first: number, last: number, more: boolean, need: number) {
    if (more && !moreShown && state.halted) set({ halted: false });
    moreShown = more;
    needed = need;
    visible = { first, last };
    shown = true;
    pump();
    if (state.view === null || filterMode() || state.complete || state.load !== null || searching() || state.stale !== null || state.limit !== null || state.halted) return;
    // plan.md D6: a load starts when fewer than M loaded rows lie below row n.
    if (state.viewRows - 1 - need < HISTORY_LOAD_MARGIN) void runLoad({ row: Math.max(0, need) }, "scroll");
  }

  /** Clears a halt and a load failure, then demands the last window again (plan.md D6). */
  function retry() {
    set({ halted: false, loadFailure: null });
    demand(visible.first, visible.last, moreShown, needed);
  }

  /** Spec FR-009: End loads to the last commit, then selects it. A later selection action cancels only the select, not the load (user decision 2026-12-17). */
  async function end() {
    if (state.view === null) return;
    if (filterMode()) {
      if (state.search!.matches > 0) {
        const mine = takeTurn();
        const found = await readAt({ end: true }, "filter", "none");
        if (found?.target === "found" && mine === turn) selectFound(found);
      }
      return;
    }
    const view = state.view;
    const mine = takeTurn();
    for (let own = false; !own && !state.complete && state.stale === null && state.limit === null && !searching(); ) {
      const load = await nextLoad({ end: true }, "end");
      if (load?.response?.state !== "succeeded" || state.view !== view || mine !== turn) return;
      own = load.own;
    }
    const found = await readAt({ end: true }, "full", "none");
    if (found?.target === "found" && mine === turn) selectFound(found);
  }

  // ---- Views ----

  /** Spec FR-008: the checkout commit when the view holds it, else the first commit row. */
  async function selectFallback() {
    const kept = state.selection;
    const head = state.view?.head;
    const checkout = head === undefined || head.state === "unborn" ? null : await readAt({ oid: head.oid }, "full", "none");
    if (state.selection !== kept) return;
    if (checkout?.target === "found") return void selectFound(checkout, "store");
    const first = await readAt({ row: 0 }, "full", "none");
    if (state.selection !== kept) return;
    if (first?.target === "found") selectFound(first, "store");
    // Contract Δ3 `none`: the view holds no commit row, so no commit stays selected.
    else if (first?.target === "none") set({ selection: null });
  }

  /** Opens a new view. Refresh and a scope switch keep the selected commit (spec FR-008, FR-049) and the filter text and mode. `keep` false is a repository open. */
  async function open(scope: Scope, keep = true, refs: readonly string[] = state.refs, firstParent = state.firstParent, own: OwnCommit | null = null) {
    // Decision 2026-12-11: refs are facts of one repository, so a repository open selects all branches.
    if (!keep) {
      [scope, refs] = ["all", []];
      takeTurn();
      draft = requested = null;
    }
    const oid = keep && state.selection !== null && state.selection.index !== null ? state.selection.id : null;
    // A search that did not start yet or still applies runs again. An ended one stays with its text.
    if (keep) requested = wanted();
    const ended = keep && requested === null ? state.search : null;
    const filterPaths = keep ? state.filterPaths : [];
    if (searching() && state.search!.searchId !== null) void bridge.cancel({ operationId: state.search!.searchId });
    const mine = ++epoch;
    searchSeq++;
    pages.clear();
    cacheBytes = 0;
    loading = null;
    // Spec FR-034: a repository open shows no selected row.
    const options = scope === "selected" ? { scope, refs: [...refs], ...(firstParent ? { firstParent } : {}) } : { scope, ...(firstParent ? { firstParent } : {}) };
    // An open that this one overtakes showed no rows, so its own commit still counts.
    const before = keep && state.opening ? state.own : null;
    if (own === null) own = before;
    else if (before?.to === own.from) own = { from: before.from, to: own.to, amend: before.amend && own.amend };
    set({ ...INITIAL, own, scope, refs: scope === "selected" ? refs : [], firstParent, filterPaths, navigation: keep ? state.navigation : nav.EMPTY_NAVIGATION, opening: true, refreshed: keep, place: oid === null ? null : { state: "reading" }, ended: reason(), selection: keep ? state.selection : null, selectedList: null, version: state.version + 1 });
    rowFailure = null;
    // A select() during the open replaces this object. The newer selection of the user then stays.
    const kept = state.selection;
    let response = await bridge.openHistory(target(), options);
    // Feature 001 contract §9 rule, kept by plan.md P7: REPOSITORY_CHANGED sends one new request with the current generation.
    // A workspace read in flight can hold a newer generation, so the request waits for its reply.
    if (mine === epoch && response.code === "REPOSITORY_CHANGED") {
      await readsSettled();
      if (mine === epoch) response = await bridge.openHistory(target(), options);
    }
    if (mine !== epoch) return;
    const result = response.result as (Opened & Refusal) | undefined;
    if (response.state !== "succeeded" || result?.viewId === undefined) {
      set({ opening: false, place: null, openFailure: { code: response.state === "succeeded" ? null : (response.code ?? response.state), reason: result?.reason, remedy: result?.remedy } });
      return;
    }
    // Contract Δ3: an empty repository gives a view with `startCount` 0. It has no commit to load.
    // Feature 014 spec FR-014: Refresh and a scope switch run a path search again.
    const again = requested !== null || state.filterPaths.length > 0;
    // A running search blocks scroll loads from the first render of the new view: the filter sends only `searchHistory` (plan.md D6).
    const { text, mode, fields } = requested ?? { text: "", mode: "filter" as const, fields: {} };
    set({ view: result, openedSeq: nextRequestSeq(), opening: false, complete: result.startCount === 0, ...(again ? { search: { text, fields, mode, state: "running", searchId: null, matches: 0, settled: 0, shallow: false } } : { search: state.search ?? ended ?? state.ended, ended: null }) });
    if (again) {
      await runSearch(text, mode, fields, oid, kept);
      // Plan.md D3 "Selection": the panes read only after a select() in this view. A search end without one keeps the commit by the FR-008 rule.
      if (mine !== epoch) return;
      if (oid === null || searching() || requested !== null || state.selectedIn === state.view?.viewId) return set({ place: null });
    } else if (oid === null) return pump();
    // Contract Δ3: a finished search and an empty repository give a complete view.
    const loaded = state.complete ? null : await runLoad({ oid }, "oid");
    if (mine !== epoch) return;
    // Feature 002 contract: the loaded rows stay after a `limited` `OUTPUT_LIMIT` end, so the read finds a kept commit that they hold. A `failed` one marks the view stale (contract Δ8 condition 4).
    if (loaded === null || loaded.state === "succeeded" || (loaded.state === "limited" && loaded.code === "OUTPUT_LIMIT")) {
      const found = await readAt({ oid }, "full", "none");
      if (state.selection !== kept) return;
      if (found?.target === "found") return void selectFound(found, "store");
    }
    if (state.selection !== kept) return;
    await selectFallback();
    if (mine === epoch) endPlace();
  }

  /** The search for the kept row ended. Without a selection, the list states a failed read. A stale view has its own note. */
  function endPlace() {
    if (state.place?.state === "reading") set({ place: state.selection === null || state.stale !== null || rowFailure === null ? null : { state: "failed", code: rowFailure } });
  }

  /** Looks for the kept commit while its row in the shown list is not known. Only a running search shows rows before `open` looks for the commit. */
  async function placeAgain() {
    if (lookingAgain || state.view === null || state.selection === null || state.selection.index === null || selectedIndex() !== null || (state.place?.state === "reading" && !searching())) return;
    // An ended view gives no row, so this does the Refresh of its note.
    if (state.stale !== null) return open(state.scope, true, state.refs, state.firstParent);
    lookingAgain = true;
    const view = state.view;
    rowFailure = null;
    set({ place: { state: "reading" } });
    await goToOid(state.selection.id);
    lookingAgain = false;
    if (view === state.view) endPlace();
  }

  // ---- Search ----

  /** `kept` is the selection when the caller read `keepOid`. An empty `text` sends no text (feature 019 FR-036). */
  async function runSearch(text: string, mode: HistoryMode, fields: SearchFields, keepOid: string | null, kept: Selection | null) {
    requested = { text, mode, fields };
    for (const listener of listeners) listener();
    const view = state.view;
    // The next open runs it.
    if (view === null || state.stale !== null) return;
    const before = searchSeq;
    await settleLoad();
    // A stop in the wait ends this search before its request (T069).
    if (view !== state.view || before !== searchSeq) return;
    const mine = ++searchSeq;
    mode = requested.mode;
    requested = null;
    if (draft === text) draft = null;
    set({ search: { text, fields, mode, state: "running", searchId: null, matches: 0, settled: 0, shallow: false }, ended: reason(), matchEnd: null, version: state.version + 1 });
    const paths = state.filterPaths;
    const dates = dateBounds(fields.from, fields.to);
    const payload = {
      viewId: view.viewId,
      ...(text === "" ? {} : { text }),
      ...(paths.length === 0 ? {} : { paths: [...paths] }),
      ...(fields.author === undefined ? {} : { author: fields.author }),
      ...(fields.committer === undefined ? {} : { committer: fields.committer }),
      ...("refused" in dates ? {} : dates),
    };
    const response = await bridge.searchHistory(repository(), payload, (event) => {
      if (searchCancel === mine) {
        searchCancel = 0;
        void bridge.cancel({ operationId: event.operationId });
      }
      if (mine !== searchSeq || state.search === null) return;
      set({ search: { ...state.search, searchId: event.operationId, matches: event.counters.matches ?? state.search.matches, settled: event.counters.settled ?? state.search.settled } });
      // Rows that were not settled can be settled now.
      for (const [page, entry] of pages) if (!entry.settled) (pages.delete(page), (cacheBytes -= entry.bytes));
      pump();
    });
    if (mine !== searchSeq || state.search === null) return;
    const result = response.result as (z.infer<typeof SearchHistoryResult> & Refusal) | undefined;
    const search = state.search;
    if (response.state === "succeeded" && result !== undefined && "matches" in result) {
      for (const [page, entry] of pages) if (!entry.settled) (pages.delete(page), (cacheBytes -= entry.bytes));
      // Contract Δ3: a finished search loaded the view to its end. Its result holds no row count, so `countRows` reads it.
      set({ search: { ...search, state: "finished", matches: result.matches, shallow: result.shallow }, complete: true, version: state.version + 1 });
      pump();
      const counted = countRows(view);
      await keepSelection(keepOid ?? (state.selection?.index !== null ? (state.selection?.id ?? null) : null), kept);
      return counted;
    }
    if (response.state === "canceled") return endSearch({ ...search, state: "stopped" });
    if (stale(response)) return endSearch({ ...search, state: "stopped" });
    const refused = response.code === "UNSUPPORTED_FILTER_TEXT" || response.code === "SEARCH_UNSUPPORTED" || response.code === "OUTPUT_LIMIT" || response.code === "DATE_FILTER_UNSUPPORTED" || response.code === "WSL_UNSUPPORTED";
    await endSearch({ ...search, state: refused ? "refused" : "failed", code: response.state === "succeeded" ? undefined : (response.code ?? response.state), reason: result?.reason, remedy: result?.remedy, ...(result?.field === undefined ? {} : { field: result.field }) });
  }

  /** The row count of the full list. The read names no search, so the end of the search does not end it. */
  async function countRows(view: Opened) {
    const response = await bridge.readHistoryRows(repository(), { viewId: view.viewId, mode: "full", at: { row: 0 }, count: 1, text: "none" });
    if (view !== state.view) return;
    if (response.state !== "succeeded") return readFailed(response, false);
    const result = response.result as Rows;
    if ("target" in result) set({ ...rowsState(result), version: state.version + 1 });
    pump();
  }

  /** Contract Δ3: an ended search ends its `searchId`. The full list returns with the selected commit. */
  async function endSearch(next: SearchState) {
    const wasFilter = filterMode();
    if (next.text !== "") draft ??= next.text;
    set({ search: next, waiting: false, version: state.version + 1 });
    pump();
    if (wasFilter) await toFull();
  }

  /** Maps a selection of the filter list to its row in the full list. */
  async function toFull() {
    const selection = state.selection;
    if (selection === null || selection.index === null || selection.mode === "full") return;
    const found = await readAt({ oid: selection.id }, "full", "none");
    if (found?.target === "found" && state.selection?.id === selection.id) selectFound(found, "store");
  }

  /** Spec FR-042: keep the selected commit. In filter mode, a commit that does not match moves to the next match, else to the last match. A select() after the caller read `kept` wins, and its commit is the kept one when another list shows. */
  async function keepSelection(oid: string | null, kept: Selection | null): Promise<void> {
    const newer = () => {
      const now = state.selection;
      return now === null || now.index === null || selectedIndex() !== null ? undefined : keepSelection(now.id, now);
    };
    if (oid === null || state.search === null) return;
    if (state.search.mode === "highlight") {
      const found = await readAt({ oid }, "full", "none");
      if (found?.target === "found" && state.selection === kept) selectFound(found, "store");
      return;
    }
    const match = await readAt({ oid }, "filter", "none");
    if (state.selection !== kept) return newer();
    if (match?.target === "found") return void selectFound(match, "store");
    const full = await readAt({ oid }, "full", "none");
    const from = full?.target === "found" ? full.rows[0]!.index + 1 : 0;
    const next = await readAt({ match: "next", from }, "full", "none");
    const targetOid = next?.target === "found" ? next.rows[0]!.oid : null;
    const found = targetOid === null ? await readAt({ end: true }, "filter", "none") : await readAt({ oid: targetOid }, "filter", "none");
    if (state.selection !== kept) return newer();
    if (found?.target !== "found") return;
    if (!selectFound(found, "store")) return;
    // Feature 014 spec FR-018 and FR-019: a path filter states the move.
    if (state.filterPaths.length > 0) set({ moved: { oid, to: targetOid === null ? "last" : "next", several: state.filterPaths.length > 1 } });
  }

  /** Spec FR-029: only Enter starts a search. The renderer runs the `filter-text.ts` checks and the feature 019 date checks first. `fields` defaults to the fields of the current search. */
  async function search(text: string, mode: HistoryMode, fields: SearchFields = (requested ?? state.search)?.fields ?? {}): Promise<void> {
    const checked = filterText(text, FILTER_TEXT_BYTES);
    const active = activeFields(fields);
    // Feature 014 spec FR-009 and feature 019 FR-036: empty text with a path filter or with fields is a search.
    if (checked.kind === "none" && Object.keys(active).length === 0 && state.filterPaths.length === 0) return clearSearch();
    if (checked.kind === "none") text = "";
    if (requested === null && state.search?.text === text && sameFields(state.search.fields, active) && state.search.state !== "stopped" && state.search.state !== "failed") {
      if (wanted() !== null && draft === text) setDraft("");
      return setMode(mode);
    }
    stopSearch();
    const refuse = (refusal: Pick<SearchState, "reason" | "found">) =>
      set({ search: { text, fields: active, mode, state: "refused", searchId: null, matches: 0, settled: 0, shallow: false, code: "UNSUPPORTED_FILTER_TEXT", ...refusal }, version: state.version + 1 });
    if (checked.kind === "refused") return refuse({ reason: checked.reason, found: checked.found });
    const dates = dateBounds(active.from, active.to);
    // Feature 019 FR-033: the contract Δ6 reason `date-range` for a start after the end, before any Git process.
    if ("refused" in dates) return refuse({ reason: dates.refused === "order" ? "date-range" : "date-bounds" });
    const oid = state.selection !== null && state.selection.index !== null ? state.selection.id : null;
    await runSearch(checked.kind === "search" ? checked.text : "", mode, active, oid, state.selection);
  }

  /** Feature 014 spec FR-006, FR-017: F and H set the path filter and search at once in filter mode, with the message text and the feature 019 fields of the live search. */
  async function setPaths(paths: readonly string[]) {
    const live = wanted();
    const text = live?.text ?? "";
    stopSearch();
    set({ filterPaths: [...new Set(paths)], search: null, ended: reason(), version: state.version + 1 });
    const oid = state.selection !== null && state.selection.index !== null ? state.selection.id : null;
    await runSearch(text, "filter", live?.fields ?? {}, oid, state.selection);
  }

  /** Feature 014 spec FR-008, FR-009: the chip, "Show all files", and Ctrl+Shift+H. A message text and the feature 019 fields stay as a search. */
  async function clearPaths() {
    if (state.filterPaths.length === 0) return;
    const live = wanted();
    set({ filterPaths: [], moved: null });
    if (live === null || (live.text === "" && Object.keys(live.fields).length === 0)) return clearSearch();
    stopSearch();
    set({ search: null, ended: reason(), version: state.version + 1 });
    await search(live.text, live.mode, live.fields);
  }

  /** Feature 014 spec FR-012: Cancel during the path walk stops the walk and clears the path filter. The full history shows. */
  async function cancelPaths() {
    if (!pathWalk()) return;
    const stopped: SearchState = { ...state.search!, state: "stopped" };
    stopSearch();
    if (stopped.text !== "") draft ??= stopped.text;
    set({ filterPaths: [], moved: null, search: null, ended: stopped.text === draft ? stopped : reason(), matchEnd: null, waiting: false, version: state.version + 1 });
    pump();
    await toFull();
  }

  /** Spec FR-030: the running search stops, and no count shows as final. */
  function stopSearch() {
    cancelSearch();
    searchSeq++;
    if (requested === null) return;
    requested = null;
    for (const listener of listeners) listener();
    releaseWaits();
  }

  /** A changed text, a cleared text, and Escape: the full history returns with the selection kept. With a path filter, the path-only search stays (feature 014 spec FR-009). */
  async function clearSearch(): Promise<void> {
    const had = state.search;
    if (state.filterPaths.length > 0) {
      if (requested === null && had !== null && had.text === "" && Object.keys(had.fields).length === 0 && (had.state === "running" || had.state === "finished")) return;
      stopSearch();
      set({ search: null, ended: reason(), version: state.version + 1 });
      return search("", had?.mode ?? "filter");
    }
    stopSearch();
    // A filter that did not start yet can leave the selection on a row of the list before it.
    if (had === null) return toFull();
    set({ search: null, ended: reason(), matchEnd: null, waiting: false, version: state.version + 1 });
    pump();
    await toFull();
  }

  /** Feature 019 FR-036: a changed filter text with active fields stops the search and keeps the fields, so Enter runs them with the new text. With a path filter, the search with the paths and the fields runs at once. Without fields, it is `clearSearch`. */
  async function editText() {
    const waits = requested !== null;
    const had: SearchState | null = requested === null ? state.search : { ...requested, state: "stopped", searchId: null, matches: 0, settled: 0, shallow: false };
    if (had === null || Object.keys(had.fields).length === 0) return clearSearch();
    if (state.filterPaths.length > 0) {
      if (!waits && had.text === "" && (had.state === "running" || had.state === "finished")) return;
      stopSearch();
      set({ search: null, version: state.version + 1 });
      return search("", had.mode, had.fields);
    }
    if (!waits && had.state === "stopped" && had.text === "") return;
    stopSearch();
    await endSearch({ ...had, text: "", state: "stopped" });
  }

  /** Spec FR-041: a mode switch with unchanged text sends no new search. */
  async function setMode(mode: HistoryMode) {
    if (requested !== null) {
      requested = { ...requested, mode };
      return releaseWaits();
    }
    const search = state.search;
    if (search === null || search.mode === mode) return;
    const oid = state.selection !== null && state.selection.index !== null ? state.selection.id : null;
    set({ search: { ...search, mode }, matchEnd: null, version: state.version + 1 });
    pump();
    if (search.state === "finished") await keepSelection(oid, state.selection);
  }

  type MatchRun = { turn: number; view: HistoryState["view"]; last: Promise<void> };
  let matching: MatchRun | null = null;

  /** Spec FR-037, FR-038: Next match and Previous match. Fast presses share one turn and run in order, so each press moves once. */
  function match(direction: "next" | "previous"): Promise<void> {
    if (matching === null || matching.turn !== turn || matching.view !== state.view) matching = { turn: takeTurn(), view: state.view, last: Promise.resolve() };
    const run = matching;
    const step = () => matchStep(direction, run);
    return (run.last = run.last.then(step, step));
  }

  /** One match move. A target that is not loaded waits for the search with progress and Cancel. */
  async function matchStep(direction: "next" | "previous", run: MatchRun) {
    const wins = () => run.turn === turn && run.view === state.view;
    const move = (found: Parameters<typeof selectFound>[0]) => {
      if (selectFound(found)) run.turn = turn;
    };
    // `takeTurn` ended the wait of an overtaken run.
    const waited = () => {
      if (wins()) set({ waiting: false });
      return wins();
    };
    if (!wins()) return;
    const search = liveSearch();
    if (search === null) return;
    const selection = state.selection;
    const end = direction === "next" ? "last" : "first";
    const index = selectedIndex();
    if (search.mode === "filter" && (index !== null || selection === null || selection.index === null)) {
      const to = direction === "next" ? (index ?? -1) + 1 : (index ?? 0) - 1;
      if (to < 0) return set({ matchEnd: "first" });
      if (to >= search.matches && search.state === "finished") return set({ matchEnd: "last" });
      set({ waiting: searching() });
      const found = await readAt({ row: to }, "filter", "none");
      if (!waited()) return;
      if (found?.target === "found") move(found);
      else if (found?.target === "none") set({ matchEnd: end });
      return;
    }
    // Contract Δ3: `from` is a view row. A selection from another list maps to its view row by OID first.
    let row = selection?.index ?? null;
    if (selection !== null && row !== null && state.selectedList !== listOf("full")) {
      const full = await readAt({ oid: selection.id }, "full", "none");
      if (full?.target !== "found" || !wins()) return;
      row = full.rows[0]!.index;
    }
    const from = direction === "next" ? (row === null ? 0 : row + 1) : row === null ? -1 : row - 1;
    if (from < 0) return set({ matchEnd: "first" });
    set({ waiting: searching() });
    const found = await readAt({ match: direction, from }, "full", "none");
    if (found?.target !== "found" || search.mode === "highlight") {
      if (!waited()) return;
      if (found?.target === "found") move(found);
      else if (found?.target === "none") set({ matchEnd: end });
      return;
    }
    // A filter list with a selection from the full list: the match position comes from its OID.
    const oid = found.rows[0]!.oid;
    const position = await readAt({ oid }, "filter", "none");
    if (!waited()) return;
    if (position?.target === "found") move(position);
  }

  /** Cancels the running search. The loaded rows stay (contract Δ3). Before the first progress event, the cancel waits for the operation ID. */
  function cancelSearch() {
    if (!searching()) return;
    if (state.search!.searchId !== null) void bridge.cancel({ operationId: state.search!.searchId });
    else searchCancel = searchSeq;
  }

  /** Plan.md D3 "Selection": the view that reads `oid`, or null. The selection reads only after a select() in this view, because the view holds its row only then. With `others`, another commit reads at once. */
  function readView(oid: string, others: boolean): string | null {
    const viewId = state.view?.viewId ?? null;
    if (state.selection?.id !== oid) return others ? viewId : null;
    return state.selectedIn === viewId ? viewId : null;
  }

  /** The view did not open, it ended, or it did not find the selected commit. The list shows the text. No listing arrives before another request. */
  const viewFailed = () => state.openFailure !== null || state.stale !== null || state.place?.state === "failed";

  /** Selects a commit of the shown list by OID, as a details link or a reference does. It gives the contract Δ3 target, or null without a result or after a later selection action. */
  async function selectOid(oid: string, source: SelectSource = "user", mine = takeTurn()): Promise<"found" | "none" | "unknown" | null> {
    const found = await readAt({ oid }, filterMode() ? "filter" : "full", "none");
    if (mine !== turn) return null;
    if (found?.target === "found") return selectFound(found, source) ? "found" : null;
    return found?.target ?? null;
  }

  /** Feature 005 spec FR-056: selects a commit, and first loads the full list up to it when the view has not loaded it, as `open` does. */
  async function revealOid(oid: string, source: SelectSource = "user", mine = takeTurn()): Promise<"found" | "none" | "unknown" | null> {
    const target = await selectOid(oid, source, mine);
    if (target !== "unknown" || state.view === null || filterMode() || state.stale !== null || state.limit !== null || searching()) return target;
    const view = state.view;
    const load = await nextLoad({ oid }, "oid");
    if (load === null || state.view !== view || mine !== turn) return null;
    const loaded = load.response;
    if (loaded?.state !== "succeeded" && !(loaded?.state === "limited" && loaded.code === "OUTPUT_LIMIT")) return target;
    if (!load.own) return revealOid(oid, source, mine);
    const found = await readAt({ oid }, "full", "none");
    if (mine !== turn) return null;
    if (found?.target === "found") return selectFound(found, source) ? "found" : null;
    return found?.target ?? null;
  }

  // ---- Feature 019 plan.md D3 and D4: Go to commit, Back, and Forward ----

  let resolving: { operationId: string | null; cancel: boolean } | null = null;

  /** Contract Δ3 `resolveRevision` of the unchanged text (FR-012). A stale view refuses with its 002 code and sends no request (FR-013). */
  async function resolve(text: string): Promise<Resolved> {
    if (state.stale !== null) return { state: "refused", code: state.stale.code, reason: state.stale.reason };
    const mine: { operationId: string | null; cancel: boolean } = { operationId: null, cancel: false };
    resolving = mine;
    const myTurn = takeTurn();
    const response = await bridge.resolveRevision(repository(), { text }, (event) => {
      mine.operationId = event.operationId;
      if (mine.cancel) void bridge.cancel({ operationId: event.operationId });
    });
    if (resolving === mine) resolving = null;
    if (mine.cancel || myTurn !== turn) return { state: "canceled" };
    const result = response.result as { oid?: string; reason?: string } | undefined;
    if (response.state === "succeeded") return typeof result?.oid === "string" ? { state: "resolved", oid: result.oid } : { state: "refused", code: null };
    if (response.state === "canceled") return { state: "canceled" };
    return { state: "refused", code: response.code ?? response.state, reason: result?.reason };
  }

  /** The Cancel of the "Resolving…" state. Before the first progress event, the cancel waits for the operation ID. */
  function cancelResolve() {
    if (resolving === null) return;
    resolving.cancel = true;
    if (resolving.operationId !== null) void bridge.cancel({ operationId: resolving.operationId });
  }

  /** FR-014: the notice of a target that the shown list does not hold, or null when no notice applies. */
  function noticeFor(oid: string, target: "none" | "unknown"): NavNotice | null {
    if (target === "unknown" && searching()) return { kind: "running" };
    // A canceled or failed load leaves the list incomplete. Its target stays unknown, and no notice shows.
    if (target === "unknown" && !listComplete()) return null;
    const limit = !filterMode() && state.limit?.reason === "HISTORY_VIEW_COMMITS";
    const causes: ("scope" | "firstParent" | "filter")[] = [];
    if (state.scope !== "all") causes.push("scope");
    if (state.firstParent) causes.push("firstParent");
    if (filterMode()) causes.push("filter");
    return { kind: "missing", oid, causes: limit ? [] : causes, limit };
  }

  /** FR-013, FR-014, FR-024, FR-025: selects a resolved commit or a navigation target, else shows the notice and keeps the selection. A stale view selects nothing. */
  async function goToOid(oid: string, source: "user" | "back" | "forward" = "user"): Promise<"found" | "none" | "unknown" | null> {
    const mine = takeTurn();
    let list: string;
    let target: "found" | "none" | "unknown" | null;
    // A refresh or a filter can start before or during the reads. The target then goes to the new list, after its search.
    for (let moved = false; ; moved = true) {
      while (mine === turn && unsettled()) {
        moved = true;
        await until(() => !unsettled());
      }
      list = listNow();
      const seq = searchSeq;
      const searched = searching();
      const stops = userStops;
      if (mine !== turn || state.view === null || state.stale !== null) return null;
      target = await revealOid(oid, source, mine);
      if (target === "found" || mine !== turn) break;
      if (moved && target === "unknown" && searching()) await until(() => !searching());
      // A search that ended or gave up during the reads blocked or canceled the load. A Cancel of the user ends the click.
      else if (listNow() === list && !(target === "unknown" && !searching() && stops === userStops && (searched || seq !== searchSeq))) break;
    }
    if (target === "found") set({ arrivals: state.arrivals + 1 });
    if (target === "found" || target === null || mine !== turn) return target;
    const notice = noticeFor(oid, target);
    if (notice !== null) set({ notice });
    // The search blocks the load of the target, so its end finishes the click.
    if (notice?.kind !== "running") return target;
    await until(() => mine !== turn || !searching());
    // The notice promises this click, so it ends with the wait.
    if (state.notice === notice) set({ notice: null });
    return mine === turn ? goToOid(oid, source) : null;
  }

  /** Selects nothing and states that the reference `name` names no commit. It ends an older selection action that still reads. */
  function noCommit(name: string) {
    takeTurn();
    set({ notice: { kind: "noCommit", name } });
  }

  /** FR-021, FR-024: Back and Forward move the position and add no entry, also when the list does not hold the target. */
  async function move(direction: "back" | "forward"): Promise<"found" | "none" | "unknown" | null> {
    if (state.stale !== null) return null;
    const navigation = direction === "back" ? nav.back(state.navigation) : nav.forward(state.navigation);
    if (navigation === state.navigation) return null;
    set({ navigation });
    return goToOid(nav.current(navigation)!, direction);
  }

  /** FR-014 notice actions: apply the named change, then run Go to again with the same commit ID (plan.md D3). */
  async function applyNotice(cause: "scope" | "firstParent" | "filter"): Promise<"found" | "none" | "unknown" | null> {
    const notice = state.notice;
    if (notice?.kind !== "missing" || !notice.causes.includes(cause)) return null;
    const mine = takeTurn();
    if (cause === "scope") await open("all", true, [], state.firstParent);
    else if (cause === "firstParent") await open(state.scope, true, state.refs, false);
    else {
      // Default chosen 2026-12-14 at the merge of 014 and 019: Clear filter also clears the feature 014 path filter.
      set({ filterPaths: [], moved: null });
      setDraft("");
      await clearSearch();
    }
    return mine === turn ? goToOid(notice.oid) : null;
  }

  // ---- Feature 019 plan.md D10 and contract Δ5: find by typing ----

  let finding: { operationId: string | null; cancel: boolean } | null = null;

  /**
   * FR-061 and FR-062: `step` 0 starts at the selected row, 1 at the row after it, and -1 at the row before it. Without a selected row of the shown list, the search starts at the first row, or at the last row for -1.
   * A match is a user selection (FR-021). `onSearching` runs on each progress event of the running find. A newer find or `cancelFind` gives `canceled`. A view that ended gives null.
   */
  async function find(prefix: string, step: 0 | 1 | -1, onSearching?: () => void): Promise<FindOutcome | null> {
    const view = state.view;
    if (view === null || state.stale !== null) return null;
    const mode: "full" | "filter" = filterMode() ? "filter" : "full";
    const live = liveSearch();
    const rows = listRows();
    if (rows === 0) return { state: "none", complete: listComplete() };
    const at = selectedIndex();
    const start = at === null ? (step === -1 ? rows - 1 : 0) : at + step;
    // Contract Δ5: `from` lies below the loaded row count. A step past an end starts at the other end, so the search passed the end.
    const passed = start < 0 || start >= rows;
    const from = start < 0 ? rows - 1 : start >= rows ? 0 : start;
    cancelFind();
    const myTurn = takeTurn();
    const mine: { operationId: string | null; cancel: boolean } = { operationId: null, cancel: false };
    finding = mine;
    const payload = { viewId: view.viewId, mode, ...(mode === "filter" ? { searchId: live!.searchId! } : {}), prefix, from, direction: step === -1 ? ("up" as const) : ("down" as const) };
    const response = await bridge.findHistoryRow(repository(), payload, (event) => {
      if (mine.operationId === null) {
        mine.operationId = event.operationId;
        if (mine.cancel) return void bridge.cancel({ operationId: event.operationId });
      }
      if (event.state === "running" && finding === mine) onSearching?.();
    });
    if (finding === mine) finding = null;
    if (view !== state.view) return null;
    if (mine.cancel || myTurn !== turn || response.state === "canceled") return { state: "canceled" };
    const result = response.result as { target?: string; row?: number; wrapped?: boolean; complete?: boolean } | undefined;
    if (response.state === "succeeded" && result?.target === "found" && typeof result.row === "number") {
      const found = await readAt({ row: result.row }, mode, "none");
      if (view !== state.view) return null;
      if (myTurn !== turn) return { state: "canceled" };
      if (found?.target !== "found") return { state: "failed", code: null };
      if (!selectFound(found)) return { state: "canceled" };
      return { state: "found", wrapped: passed || result.wrapped === true };
    }
    if (response.state === "succeeded" && result?.target === "none" && typeof result.complete === "boolean") return { state: "none", complete: result.complete };
    stale(response);
    return { state: "failed", code: response.state === "succeeded" ? null : (response.code ?? response.state) };
  }

  /** FR-065: Escape and a newer find cancel the running find. */
  function cancelFind() {
    if (finding === null) return;
    finding.cancel = true;
    if (finding.operationId !== null) void bridge.cancel({ operationId: finding.operationId });
    finding = null;
  }

  /** Spec FR-017: the body loads only when the details pane shows the commit. It gives the response state, and the row of a `found` target. */
  async function readDetails(oid: string): Promise<Details> {
    const view = state.view;
    if (view === null) return { state: "ended" };
    const response = await textRead(() => bridge.readHistoryRows(repository(), { viewId: view.viewId, mode: "full", at: { oid }, count: 1, text: "details" }));
    if (view !== state.view) return { state: "ended" };
    const result = response.result as Rows | undefined;
    if (response.state === "succeeded" && result !== undefined && "target" in result) {
      set(rowsState(result));
      return result.target === "found" ? { state: "found", row: result.rows[0]! } : { state: result.target };
    }
    if (response.state === "canceled") return { state: "canceled" };
    stale(response);
    return { state: "failed", code: response.state === "succeeded" ? null : (response.code ?? response.state) };
  }

  /** Contract Δ8: after a service restart no view resumes. */
  function markStale(code = "UNKNOWN_TARGET") {
    if (state.view !== null) set({ stale: { code }, load: null });
  }

  function close() {
    const view = state.view;
    takeTurn();
    draft = null;
    stopSearch();
    cancelFind();
    epoch++;
    // After a service session the requests name no repository, and contract Δ8 already ended the view.
    const current = target() as ReturnType<typeof target> | null;
    if (view !== null && current !== null) void bridge.closeHistory({ repositoryId: current.repositoryId }, { viewId: view.viewId });
    pages.clear();
    cacheBytes = 0;
    // Feature 019 FR-026: a repository close clears the navigation list. Decision 2026-12-11: it also selects all branches. `firstParent` stays for the window session (data-model §1).
    set({ ...INITIAL, scope: "all", refs: [], firstParent: state.firstParent, navigation: nav.EMPTY_NAVIGATION });
  }

  /** Removes fields of the search. Typed text stays in the box and starts no search (002 FR-029). A stopped search stays stopped. */
  async function dropFields(keys: readonly (keyof SearchFields)[]) {
    const had: SearchState | typeof requested = requested ?? state.search;
    if (had === null) return;
    const fields = Object.fromEntries(Object.entries(had.fields).filter(([key]) => !keys.includes(key as keyof SearchFields))) as SearchFields;
    if (!("state" in had) || had.state !== "stopped" || (had.text === "" && Object.keys(fields).length === 0)) return search(had.text, had.mode, fields);
    set({ search: { ...state.search!, fields }, version: state.version + 1 });
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    open,
    /** After an own Amend, a selected `from` becomes `to`. A load up to `from` would walk the full history. */
    refresh: (own?: OwnCommit) => {
      if (own?.amend && state.selection?.id === own.from) state = { ...state, selection: { ...state.selection, id: own.to } };
      return open(state.scope, true, state.refs, state.firstParent, own ?? null);
    },
    /** `setRefs` selects the `selected` scope, because it needs the refs. */
    setScope: (scope: Scope) => (scope === state.scope || scope === "selected" ? Promise.resolve() : open(scope, true, [])),
    /** Feature 019 data-model §1: the selected refs in the order of the user. An empty list selects all branches (FR-052). */
    setRefs: (refs: readonly string[]) =>
      refs.length === 0 ? (state.scope === "all" ? Promise.resolve() : open("all")) : state.scope === "selected" && refs.length === state.refs.length && refs.every((r, i) => r === state.refs[i]) ? Promise.resolve() : open("selected", true, refs),
    /** Feature 019 FR-043: a switch starts a new view and keeps the selection and the search. */
    setFirstParent: (on: boolean) => (on === state.firstParent ? Promise.resolve() : open(state.scope, true, state.refs, on)),
    demand,
    retry,
    placeAgain,
    end,
    stopLoad,
    row,
    windowReady,
    listRows,
    listComplete,
    filterMode,
    select,
    selectedIndex,
    /** The list that a row index belongs to. */
    listNow,
    /** The list shows the selected row again. */
    revealSelection: () => {
      const s = state.selection;
      if (s !== null) set({ refreshed: false });
      if (s !== null && (s.index === null || selectedIndex() !== null)) select(s.id, s.index, s.mode, true, "store");
    },
    pick,
    clearPicked,
    /** A selection action takes the turn. `hasTurn` is false after a later action of any kind. */
    takeTurn,
    hasTurn: (mine: number) => mine === turn,
    /** The text of the filter box: the draft, else the applied filter. */
    filterText: boxText,
    search: (text: string, mode: HistoryMode, fields?: SearchFields) => {
      setDraft(text);
      return search(text, mode, fields);
    },
    clearSearch: () => {
      setDraft("");
      return clearSearch();
    },
    dropFields,
    setPaths,
    clearPaths,
    editText: (text: string) => {
      setDraft(text);
      return editText();
    },
    setMode,
    match,
    cancelSearch,
    cancelPaths,
    resolve,
    cancelResolve,
    goToOid,
    noCommit,
    back: () => move("back"),
    forward: () => move("forward"),
    applyNotice,
    find,
    cancelFind,
    readView,
    viewFailed,
    readDetails,
    markStale,
    close,
    /** The renderer cache in bytes, for the T038 bound check. */
    cacheBytes: () => cacheBytes,
    cachedPages: () => [...pages.keys()],
  };
}

// ---- Feature 005 plan.md D3, D12, and D15 "State": the commit changes, the selected file, the parent index, and the blame ----

export type InspectionBridge = Pick<ReturnType<typeof createBridge>, "readCommitChanges" | "readCommitFile" | "readBlame" | "readCompareChanges" | "cancel">;
type ProgressHandler = NonNullable<Parameters<InspectionBridge["readBlame"]>[2]>;
type ProgressEvent = Parameters<ProgressHandler>[0];
export type BlameOptions = { ignoreWhitespace: boolean; detectMoves: boolean; detectCopies: boolean; ignoreList: boolean };
// Feature 014 data-model §7: `{treeId, folderId, record}` is the `BlameTreeFile` source.
export type BlameSource = { changesId: string; fileId: number } | { snapshotId: string; entryId: string } | { blameId: string; line: number } | { blameId: string } | { treeId: string; folderId: string; record: number };
/** A blame to run: the source, and the path and commit that the heading names until the result arrives. */
export type BlameRequest = { source: BlameSource; path: string; oid: string };
/** `code` null: a `succeeded` response with a result of unknown form (feature 004 plan.md D15 "Malformed result"). */
type Failure = { code: string | null; remedy?: { text: string } };
type ChangesKey = { viewId: string; oid: string; parent: number };
// `previous`: a new view (Refresh) keeps the shown listing of the same commit and parent until the new one arrives (002 FR-008).
export type ChangesRead = ChangesKey & ({ state: "loading"; previous?: CommitChanges } | { state: "loaded"; result: CommitChanges } | ({ state: "failed"; trust: boolean } & Failure));
// `reason` is the `UNSUPPORTED_COMPARISON` reason (contract Δ3 `readCommitFile`).
// `submodule`: feature 005 plan.md D19 shows the submodule preview, so the row sends no `readCommitFile`.
// `previous`: 016 T041. A status re-read of a comparison keeps the shown diff of the same path until the new one arrives.
type LoadedFile = { changesId: string; fileId: number; state: "loaded"; result: CommitFile };
export type FileRead = LoadedFile | ({ changesId: string; fileId: number } & ({ state: "loading"; previous?: LoadedFile } | { state: "submodule" } | ({ state: "failed"; reason?: string } & Failure)));
export type BlameRun =
  | { state: "running"; operationId: string | null; blamed?: number; total?: number }
  | { state: "done"; result: Blame }
  | { state: "refused"; reason: BlameUnavailableReason; path?: string }
  | ({ state: "failed"; outputTail?: string } & Failure)
  | { state: "stopped" };
/** `ignoreList` is the effective list state of the last result, null before the first one (spec FR-059). `line` is the selected line. */
export type BlameState = { request: BlameRequest; options: BlameOptions; line: number; ignoreList: Blame["ignoreList"] | null; run: BlameRun };
/** The listing that shows: the loaded one, or the previous one during a new read. */
export const shownChanges = (c: ChangesRead | null): CommitChanges | null => (c?.state === "loaded" ? c.result : c?.state === "loading" ? (c.previous ?? null) : null);
/** Feature 016 contract Δ3: the two sides of a comparison, as the renderer sends them. */
export type CompareRequest = Pick<Parameters<InspectionBridge["readCompareChanges"]>[1], "left" | "right">;
// `canceled`: Cancel stopped the read, and only Refresh reads again (plan.md D9 CMP_CANCELED). `conflicted`: contract Δ5.
// `unknown`: the failed side and check of an UNKNOWN_TARGET (contract Δ3).
export type CompareUnknown = { side: "left" | "right"; cause: CompareUnknownCause };
export type CompareRead = { viewId: string; request: CompareRequest } & (
  // `previous`: 016 T041. A status re-read of the same comparison keeps the shown listing until the new one arrives.
  | { state: "loading"; previous?: z.infer<typeof CompareChanges> }
  | { state: "loaded"; result: z.infer<typeof CompareChanges> }
  | { state: "canceled" }
  | { state: "conflicted"; unmerged: number }
  | ({ state: "failed"; trust: boolean; unknown?: CompareUnknown } & Failure)
);
export type InspectionState = { changes: ChangesRead | null; compare: CompareRead | null; file: FileRead | null; blame: BlameState | null };
export type Inspection = ReturnType<typeof createInspection>;

/** Spec FR-057 and FR-059: the toggles start off, and the ignore list starts on. */
export const BLAME_START: BlameOptions = { ignoreWhitespace: false, detectMoves: false, detectCopies: false, ignoreList: true };
const TRUST_CODES = new Set(["TRUST_REQUIRED", "TRUST_CHANGED"]);
const nameUtf8 = new TextDecoder("utf-8", { ignoreBOM: true });
const contentUtf8 = new TextDecoder("utf-8");
/** The display text of a path or a name in base64 bytes. A leading U+FEFF is part of the name (014 T076). Bytes that are not valid UTF-8 show as replacement characters. */
export const textOf = (base64: string) => nameUtf8.decode(bytesOf(base64));
/** The display text of file content or a blame author. A leading U+FEFF is a byte order mark, and it does not show. */
export const contentText = (base64: string) => contentUtf8.decode(bytesOf(base64));

/** The group of the final line `line` (1-based). The groups cover the lines 1 to N in order (contract `Blame`). */
export function groupAt(blame: Pick<Blame, "groups">, line: number): Blame["groups"][number] | undefined {
  const groups = blame.groups;
  let low = 0;
  let high = groups.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const g = groups[mid]!;
    if (line < g.finalStart) high = mid - 1;
    else if (line >= g.finalStart + g.count) low = mid + 1;
    else return g;
  }
  return undefined;
}

/** The 001 latest-wins rule of one read kind: a new read supersedes the older one, cancels it, and its response shows nothing. */
export function latestRead(cancel: InspectionBridge["cancel"]) {
  type Read = { operationId: string | null; dropped: boolean; stop: boolean };
  let current: Read | null = null;
  const end = (read: Read) => {
    if (read.operationId !== null) void cancel({ operationId: read.operationId });
  };
  const drop = () => {
    if (current === null) return;
    current.dropped = true;
    end(current);
    current = null;
  };
  return {
    drop,
    /** Cancels the running read. Its `canceled` response still arrives. */
    stop() {
      if (current === null) return;
      current.stop = true;
      end(current);
    },
    async run(send: (onProgress: ProgressHandler) => Promise<BridgeResponse>, onEvent?: (event: ProgressEvent) => void): Promise<BridgeResponse | null> {
      drop();
      const mine: Read = { operationId: null, dropped: false, stop: false };
      current = mine;
      // Contract §2: the accepted event carries the `operationId` that `cancel` names. A read dropped or stopped before it ends here.
      const response = await send((event) => {
        if (mine.operationId === null) {
          mine.operationId = event.operationId;
          if (mine.dropped || mine.stop) return end(mine);
        }
        if (!mine.dropped) onEvent?.(event);
      });
      if (mine.dropped) return null;
      current = null;
      return response;
    },
  };
}

const failureOf = (response: BridgeResponse): Failure => {
  const remedy = (response.result as { remedy?: { text?: unknown } } | undefined)?.remedy;
  return { code: response.state === "succeeded" ? null : (response.code ?? response.state), ...(response.code === "OBJECT_MISSING" && typeof remedy?.text === "string" ? { remedy: { text: remedy.text } } : {}) };
};

/** The History inspection of one repository: the changes of the selected commit, its shown file, and the blame view. `readsSettled` resolves when no workspace read is in flight (requests.ts). `listAgain`: a file waits for the listing of the new view. */
export function createInspection(bridge: InspectionBridge, target: () => { repositoryId: string; repositoryGeneration: number }, readsSettled: () => Promise<void> = () => Promise.resolve(), ended: (viewId: string) => boolean = () => false, listAgain: () => void = () => {}) {
  let state: InspectionState = { changes: null, compare: null, file: null, blame: null };
  const listeners = new Set<() => void>();
  const set = (next: Partial<InspectionState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  const setBlame = (next: Partial<BlameState>) => {
    if (state.blame !== null) set({ blame: { ...state.blame, ...next } });
  };
  const changesRead = latestRead((payload) => bridge.cancel(payload));
  const fileRead = latestRead((payload) => bridge.cancel(payload));
  const blameRead = latestRead((payload) => bridge.cancel(payload));
  // Feature 016 data-model §1: an absent `view` is the default view, so the default sends none.
  let view: DiffView = DEFAULT_VIEW;

  /** 016 T041: the file that the previous listing shows stays selected when the new listing has its path bytes. A listing ID ends with its view, so the diff needs a new read. */
  function keptFile(previous: { changesId: string; files: CommitChanges["files"] } | undefined, files: CommitChanges["files"]): { fileId: number; previous?: LoadedFile } | null {
    const f = state.file;
    const pathBytes = f !== null && f.changesId === previous?.changesId ? previous.files[f.fileId]?.pathBytes : undefined;
    const entry = pathBytes === undefined ? undefined : files.find((e) => e.pathBytes === pathBytes);
    return entry === undefined ? null : { fileId: entry.fileId, previous: f?.state === "loaded" ? f : f?.state === "loading" ? f.previous : undefined };
  }

  /** Plan.md D3 "Selection": a commit row and a parent index give one listing. The same key reads again only after a failure or with `again`. */
  async function readChanges(viewId: string, oid: string, parent: number, again = false) {
    const c = state.changes;
    if (!again && c !== null && c.viewId === viewId && c.oid === oid && c.parent === parent && c.state !== "failed") return;
    fileRead.drop();
    const key = { viewId, oid, parent };
    const previous = c !== null && c.oid === oid && c.parent === parent ? (shownChanges(c) ?? undefined) : undefined;
    const loading: ChangesRead = { ...key, state: "loading", ...(previous === undefined ? {} : { previous }) };
    set(previous === undefined ? { changes: loading, compare: null, file: null } : { changes: loading });
    const send = () => changesRead.run((onProgress) => bridge.readCommitChanges(target(), key, onProgress));
    let response = await send();
    // Feature 001 contract §9 rule: REPOSITORY_CHANGED sends one new request with the current generation.
    // A workspace read in flight can hold a newer generation, so the request waits for its reply. A newer read or `reset` during the wait wins.
    if (response?.code === "REPOSITORY_CHANGED") {
      await readsSettled();
      if (state.changes !== loading) return;
      response = await send();
    }
    if (response === null) return;
    const result = response.result as CommitChanges | undefined;
    // Contract Δ3: a cut listing replies `limited` with `OUTPUT_LIMIT`, and its result holds the shown files.
    if ((response.state === "succeeded" || response.state === "limited") && Array.isArray(result?.files) && Array.isArray(result.parents) && result.base !== undefined) {
      const kept = keptFile(previous, result.files);
      set({ changes: { ...key, state: "loaded", result } });
      if (kept !== null) void selectFile(kept.fileId, false, kept.previous);
    } else set({ changes: { ...key, state: "failed", trust: TRUST_CODES.has(response.code ?? ""), ...failureOf(response) } });
  }

  /**
   * Feature 016 contract Δ3: the comparison of two sides. The service keeps one listing per view, so a comparison and a commit listing share the read slot.
   * The service resolves each branch at each read, so a new read sends the request again.
   */
  async function readCompare(viewId: string, request: CompareRequest) {
    fileRead.drop();
    const c = state.compare;
    const same = c !== null && c.viewId === viewId && c.request === request;
    const previous = !same ? undefined : c.state === "loaded" ? c.result : c.state === "loading" ? c.previous : undefined;
    const loading: CompareRead = { viewId, request, state: "loading", ...(previous === undefined ? {} : { previous }) };
    set(previous === undefined ? { compare: loading, changes: null, file: null } : { compare: loading, changes: null });
    const send = () => changesRead.run((onProgress) => bridge.readCompareChanges(target(), { viewId, ...request }, onProgress));
    let response = await send();
    // Feature 001 contract §9 rule, as `readChanges`.
    if (response?.code === "REPOSITORY_CHANGED") {
      await readsSettled();
      if (state.compare !== loading) return;
      response = await send();
    }
    if (response === null || state.compare !== loading) return;
    const result = response.result as (z.infer<typeof CompareChanges> & { unmerged?: unknown; side?: unknown; cause?: unknown }) | undefined;
    const key = { viewId, request };
    // Contract Δ3: a cut listing replies `limited` with `OUTPUT_LIMIT`, and its result holds the shown entries.
    if ((response.state === "succeeded" || response.state === "limited") && Array.isArray(result?.entries) && result.left !== undefined && result.right !== undefined) {
      const kept = keptFile(previous && { changesId: previous.changesId, files: previous.entries }, result.entries);
      set({ compare: { ...key, state: "loaded", result } });
      if (kept !== null) void selectFile(kept.fileId, false, kept.previous);
    }
    else if (response.state === "canceled") set({ compare: { ...key, state: "canceled" } });
    else if (response.code === "CONFLICTED" && typeof result?.unmerged === "number") set({ compare: { ...key, state: "conflicted", unmerged: result.unmerged } });
    else {
      const { side, cause } = result ?? {};
      const unknown: { unknown?: CompareUnknown } = response.code === "UNKNOWN_TARGET" && (side === "left" || side === "right") && COMPARE_UNKNOWN_CAUSES.includes(cause as CompareUnknownCause) ? { unknown: { side, cause: cause as CompareUnknownCause } } : {};
      set({ compare: { ...key, state: "failed", trust: TRUST_CODES.has(response.code ?? ""), ...failureOf(response), ...unknown } });
    }
  }

  /** The shown listing: the comparison, else the commit listing. The schemas give `entries[i].fileId === i` and `files[i].fileId === i`. */
  function shownListing(): { changesId: string; files: CommitChanges["files"] } | null {
    const c = state.compare;
    if (c !== null) return c.state === "loaded" ? { changesId: c.result.changesId, files: c.result.entries } : null;
    const shown = shownChanges(state.changes);
    return shown === null ? null : { changesId: shown.changesId, files: shown.files };
  }

  /** The shown listing ended with its view, so its `changesId` is void. The new listing is pending. */
  const listingEnded = () => state.changes !== null && (state.changes.state === "loading" || ended(state.changes.viewId));

  /** Spec FR-007: a file of the listing shows its diff. Null clears the selection (004 FR-101). */
  async function selectFile(fileId: number | null, again = false, previous?: LoadedFile) {
    const c = shownListing();
    if (fileId === null || c === null) {
      fileRead.drop();
      return set({ file: null });
    }
    const changesId = c.changesId;
    const f = state.file;
    if (!again && f !== null && f.changesId === changesId && f.fileId === fileId && f.state !== "failed") return;
    if (c.files[fileId]?.kind === "submodule") {
      fileRead.drop();
      return set({ file: { changesId, fileId, state: "submodule" } });
    }
    set({ file: { changesId, fileId, state: "loading", ...(previous === undefined ? {} : { previous }) } });
    // The new listing selects this path and reads it.
    if (listingEnded()) {
      fileRead.drop();
      return listAgain();
    }
    const response = await fileRead.run((onProgress) => bridge.readCommitFile(target(), { changesId, fileId, ...(isDefaultView(view) ? {} : { view }) }, onProgress));
    if (response === null || (response.code === "UNKNOWN_TARGET" && listingEnded())) return;
    const result = response.result as CommitFile | undefined;
    if ((response.state === "succeeded" || response.state === "limited") && typeof result?.fileId === "number" && result.facts !== undefined) set({ file: { changesId, fileId, state: "loaded", result } });
    else {
      const reason = (result as { reason?: unknown } | undefined)?.reason;
      set({ file: { changesId, fileId, state: "failed", ...failureOf(response), ...(response.code === "UNSUPPORTED_COMPARISON" && typeof reason === "string" ? { reason } : {}) } });
    }
  }

  async function runBlame(keepLine: boolean) {
    const blame = state.blame;
    if (blame === null) return;
    const { source } = blame.request;
    setBlame({ run: { state: "running", operationId: null } });
    const response = await blameRead.run(
      (onProgress) => bridge.readBlame(target(), { source, options: blame.options }, onProgress),
      (event) => {
        if (state.blame?.run.state !== "running") return;
        // Spec FR-063: `blamed` and `total` without an ignore list, no counters with one.
        setBlame({ run: { state: "running", operationId: event.operationId, blamed: event.counters.blamed, total: event.counters.total } });
      },
    );
    if (response === null || state.blame === null) return;
    const result = response.result as (Blame & { reason?: BlameUnavailableReason; path?: string; outputTail?: string }) | undefined;
    if (response.state === "succeeded" && Array.isArray(result?.groups) && Array.isArray(result.commits) && typeof result.lines === "number") {
      const line = result.focusLine ?? (keepLine ? Math.min(Math.max(1, state.blame.line), Math.max(1, result.lines)) : 1);
      return setBlame({ run: { state: "done", result }, line, ignoreList: result.ignoreList });
    }
    if (response.state === "canceled") return setBlame({ run: { state: "stopped" } });
    if (response.code === "BLAME_UNAVAILABLE" && typeof result?.reason === "string") return setBlame({ run: { state: "refused", reason: result.reason, ...(typeof result.path === "string" ? { path: result.path } : {}) } });
    setBlame({ run: { state: "failed", ...failureOf(response), ...(typeof result?.outputTail === "string" ? { outputTail: result.outputTail } : {}) } });
  }

  /** The `previous` of the selected line's commit (git-blame(1) porcelain), or null. */
  function previousOf(): { blameId: string; line: number; oid: string; path: string } | null {
    const blame = state.blame;
    if (blame?.run.state !== "done") return null;
    const result = blame.run.result;
    const group = groupAt(result, blame.line);
    const previous = group === undefined ? null : (result.commits[group.commit]?.previous ?? null);
    return previous === null ? null : { blameId: result.blameId, line: blame.line, oid: previous.oid, path: textOf(previous.pathBytes) };
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    readChanges,
    listingEnded,
    listAgain,
    readCompare,
    /** Plan.md D9 CMP_READING: Cancel stops the running comparison read. Its `canceled` response gives CMP_CANCELED. */
    cancelCompare: () => changesRead.stop(),
    /** Close comparison. The comparison replaced the listing of the view, so the next commit listing reads again. */
    closeCompare() {
      if (state.compare === null) return;
      changesRead.drop();
      fileRead.drop();
      set({ compare: null, file: null });
    },
    selectFile: (fileId: number | null) => selectFile(fileId),
    /** Feature 016 plan.md D4: a new view reads the shown file again. The newer read cancels the older one (spec FR-018). */
    setView(next: DiffView) {
      view = next;
      const f = state.file;
      if (f !== null && f.state !== "submodule") void selectFile(f.fileId, true);
    },
    previousOf,
    /** Plan.md D15 "Blame view": the blame view opens with the options of spec FR-057 and FR-059. Feature 026 spec FR-022: a search match opens it at its line. */
    openBlame(request: BlameRequest, line = 1) {
      set({ blame: { request, options: BLAME_START, line, ignoreList: null, run: { state: "running", operationId: null } } });
      void runBlame(true);
    },
    /** The commit of the selected line, or null without a result. */
    lineCommit(): string | null {
      const blame = state.blame;
      if (blame?.run.state !== "done") return null;
      const group = groupAt(blame.run.result, blame.line);
      return group === undefined ? null : (blame.run.result.commits[group.commit]?.oid ?? null);
    },
    selectLine: (line: number) => setBlame({ line }),
    /** Spec FR-057 and FR-059: a changed option runs the blame of the same source again. */
    setBlameOptions(next: Partial<BlameOptions>) {
      const blame = state.blame;
      if (blame === null) return;
      // Plan.md D12: an option change sends `{blameId}` of the shown result. Without a result, the request keeps its source.
      const shown = blame.run.state === "done" ? blame.run.result : null;
      const request = shown === null ? blame.request : { source: { blameId: shown.blameId }, path: textOf(shown.pathBytes), oid: shown.commit };
      setBlame({ request, options: { ...blame.options, ...next } });
      void runBlame(true);
    },
    /** Spec FR-056: "Blame before this commit" of the selected line. A line without `previous` does nothing. */
    blameBefore() {
      const previous = previousOf();
      if (previous === null) return;
      setBlame({ request: { source: { blameId: previous.blameId, line: previous.line }, path: previous.path, oid: previous.oid }, line: 1 });
      void runBlame(false);
    },
    cancelBlame: () => blameRead.stop(),
    closeBlame() {
      blameRead.drop();
      set({ blame: null });
    },
    /** A repository change or a service restart: every retained ID is void. */
    reset() {
      changesRead.drop();
      fileRead.drop();
      blameRead.drop();
      set({ changes: null, compare: null, file: null, blame: null });
    },
  };
}
