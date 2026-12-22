// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { SearchResult, WorkingFile } from "../../contracts/envelope";
import type { UnsupportedFilterTextReason } from "../../contracts/errors";
import { filterText } from "../../contracts/filter-text";
import { FILTER_TEXT_BYTES } from "../../contracts/limits";
import type { BridgeResponse, createBridge } from "../bridge";
import { latestRead } from "./history-view";

// Feature 026 data-model §7, plan.md D3 to D5, contract Δ1 to Δ3. The service holds no search state. This store holds one result.

export type FileSearchBridge = Pick<ReturnType<typeof createBridge>, "searchFiles" | "readWorkingFile" | "cancel">;
export type SearchScope = { kind: "commit"; viewId: string; oid: string } | { kind: "workingTree" };
/** Data-model §7: the options keep their values for the window session. */
export type SearchOptions = { matchCase: boolean; regex: boolean; includeUntracked: boolean };
/** `code` null: a `succeeded` response with a result of unknown form (feature 004 plan.md D15 "Malformed result"). */
type Failure = { code: string | null };
/** Contract Δ3: the probe answer. `unsupported`: the service refused with SEARCH_UNSUPPORTED reason `matching` or with WSL_UNSUPPORTED (`wsl`). */
export type ProbeState = { state: "running" } | { state: "done"; fixed: "pass" | "fail"; regex: "pass" | "fail" } | { state: "unsupported"; reason: "matching" | "wsl" } | ({ state: "failed" } & Failure);
export type SearchRun =
  | { state: "idle" }
  | { state: "running" }
  | { state: "done"; result: SearchResult }
  | { state: "canceled" }
  | { state: "refused"; reason: UnsupportedFilterTextReason; found: string | null }
  | { state: "unsupported"; reason: "matching" | "regex" | "wsl" }
  | ({ state: "failed"; stderrText: string | null } & Failure);
export type MatchRef = { group: number; match: number };
export type WorkingRead = MatchRef &
  ({ state: "loading" } | { state: "path" } | { state: "loaded"; result: WorkingFile } | { state: "changed"; reason: "size" | "digest" } | ({ state: "failed" } & Failure));
export type FileSearchState = {
  open: boolean;
  /** Counts the `open` calls, so the view moves the focus to the text field at each one. */
  opened: number;
  scope: SearchScope;
  text: string;
  options: SearchOptions;
  probe: ProbeState | null;
  run: SearchRun;
  selected: MatchRef | null;
  working: WorkingRead | null;
};
export type FileSearch = ReturnType<typeof createFileSearch>;

const START: FileSearchState = {
  open: false,
  opened: 0,
  scope: { kind: "workingTree" },
  text: "",
  options: { matchCase: false, regex: false, includeUntracked: false },
  probe: null,
  run: { state: "idle" },
  selected: null,
  working: null,
};

const isResult = (r: unknown): r is SearchResult => {
  const v = r as Partial<SearchResult> | undefined;
  return typeof v?.searchId === "string" && Array.isArray(v.groups) && typeof v.matchCount === "number" && typeof v.fileCount === "number" && typeof v.state?.kind === "string";
};
const failureCode = (response: BridgeResponse) => (response.state === "succeeded" ? null : (response.code ?? response.state));

/**
 * The 026 search view state of one repository. `readsSettled` resolves when no workspace read is in flight (requests.ts). `viewId` gives the current History view.
 * `onCommitMatch` opens the File tree target of a selected commit match (plan.md D5).
 */
export function createFileSearch(
  bridge: FileSearchBridge,
  target: () => { repositoryId: string; repositoryGeneration: number },
  readsSettled: () => Promise<void> = () => Promise.resolve(),
  viewId: () => string | null = () => null,
  onCommitMatch: (oid: string, ref: MatchRef) => void = () => {},
) {
  let state: FileSearchState = START;
  let epoch = 0;
  const listeners = new Set<() => void>();
  const set = (next: Partial<FileSearchState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  const searchRead = latestRead((payload) => bridge.cancel(payload));
  const workingRead = latestRead((payload) => bridge.cancel(payload));

  /** Feature 001 contract §9 rule: REPOSITORY_CHANGED sends one new request with the current generation, after the workspace reads settle. */
  async function once(send: () => Promise<BridgeResponse | null>, still: () => boolean): Promise<BridgeResponse | null> {
    let response = await send();
    if (response?.code === "REPOSITORY_CHANGED") {
      await readsSettled();
      if (!still()) return null;
      response = await send();
    }
    return response;
  }

  // Plan.md D4: the view asks for the probe answer when it opens.
  async function probe() {
    const mine = ++epoch;
    set({ probe: { state: "running" } });
    const response = await once(
      () => bridge.searchFiles(target(), { probeOnly: true }),
      () => mine === epoch,
    );
    if (response === null || mine !== epoch) return;
    const r = response.result as { fixed?: unknown; regex?: unknown; reason?: unknown } | undefined;
    if (response.state === "succeeded" && (r?.fixed === "pass" || r?.fixed === "fail") && (r.regex === "pass" || r.regex === "fail")) set({ probe: { state: "done", fixed: r.fixed, regex: r.regex } });
    else if (response.code === "SEARCH_UNSUPPORTED" && r?.reason === "matching") set({ probe: { state: "unsupported", reason: "matching" } });
    else if (response.code === "WSL_UNSUPPORTED") set({ probe: { state: "unsupported", reason: "wsl" } });
    else set({ probe: { state: "failed", code: failureCode(response) } });
  }

  async function search() {
    const { scope, text, options, probe: answer } = state;
    if (answer?.state === "running" || answer?.state === "unsupported" || (answer?.state === "done" && answer.fixed === "fail")) return;
    // Data-model §5: a failed regex probe makes the toggle unavailable, so a kept regex option does not apply.
    const mode = options.regex && !(answer?.state === "done" && answer.regex === "fail") ? "regex" : "fixed";
    // Data-model §1: the renderer runs the 002 `filter-text.ts` checks first. Regex mode keeps `\E` (spec FR-010).
    const checked = filterText(text, FILTER_TEXT_BYTES, mode === "fixed");
    if (checked.kind === "none") return;
    workingRead.drop();
    if (checked.kind === "refused") {
      searchRead.drop();
      return set({ run: { state: "refused", reason: checked.reason, found: checked.found }, selected: null, working: null });
    }
    const running: SearchRun = { state: "running" };
    set({ run: running, selected: null, working: null });
    // A refresh or a scope change opens a new History view (002 contract Δ8). The commit scope names the current one.
    const sent: SearchScope = scope.kind === "commit" ? { ...scope, viewId: viewId() ?? scope.viewId } : scope;
    const payload = { scope: sent, text, mode, matchCase: options.matchCase, includeUntracked: scope.kind === "workingTree" && options.includeUntracked } as const;
    const response = await once(
      () => searchRead.run((onProgress) => bridge.searchFiles(target(), payload, onProgress)),
      () => state.run === running,
    );
    // Data-model §7: a late response of an older search changes nothing.
    if (response === null || state.run !== running) return;
    const r = response.result as { reason?: unknown; stderrText?: unknown } | undefined;
    if (response.state === "succeeded" && isResult(response.result)) return set({ run: { state: "done", result: response.result } });
    if (response.state === "canceled") return set({ run: { state: "canceled" } });
    if (response.code === "UNSUPPORTED_FILTER_TEXT" && typeof r?.reason === "string") return set({ run: { state: "refused", reason: r.reason as UnsupportedFilterTextReason, found: null } });
    if (response.code === "SEARCH_UNSUPPORTED" && (r?.reason === "matching" || r?.reason === "regex")) return set({ run: { state: "unsupported", reason: r.reason } });
    if (response.code === "WSL_UNSUPPORTED") return set({ run: { state: "unsupported", reason: "wsl" } });
    set({ run: { state: "failed", code: failureCode(response), stderrText: typeof r?.stderrText === "string" ? r.stderrText : null } });
  }

  /** Plan.md D5: a working-tree match reads the working file. A commit match opens its File tree target. */
  async function select(ref: MatchRef | null) {
    if (state.run.state !== "done" || ref === null) {
      workingRead.drop();
      return set({ selected: null, working: null });
    }
    const result = state.run.result;
    const group = result.groups[ref.group];
    const match = group?.matches[ref.match];
    if (group === undefined || match === undefined) return;
    // The file can change after its read, so an open working-tree match reads it again.
    const open = state.selected?.group === ref.group && state.selected.match === ref.match;
    if (open && (state.working === null || state.working.state === "loading" || state.working.state === "path")) return;
    if (result.scope.kind !== "workingTree") {
      set({ selected: ref });
      return onCommitMatch(result.scope.oid, ref);
    }
    // Data-model §2: a path that is not valid UTF-8 cannot open a target (001 path reason).
    if (group.pathText === null) {
      workingRead.drop();
      return set({ selected: ref, working: { ...ref, state: "path" } });
    }
    // A new read of an open match keeps its content on the screen. The new object marks this read as the current one.
    const loading: WorkingRead = open && state.working?.state === "loaded" ? { ...state.working } : { ...ref, state: "loading" };
    set({ selected: ref, working: loading });
    const payload = { pathBytes: group.pathBytes, line: match.line, expectedLineBytes: match.lineBytes, shortened: match.shortened };
    const response = await once(
      () => workingRead.run((onProgress) => bridge.readWorkingFile(target(), payload, onProgress)),
      () => state.working === loading,
    );
    if (response === null || state.working !== loading) return;
    const r = response.result as (Partial<WorkingFile> & { reason?: unknown }) | undefined;
    if (response.code === "WORKTREE_CHANGING" && (r?.reason === "size" || r?.reason === "digest")) return set({ working: { ...ref, state: "changed", reason: r.reason } });
    if (response.state === "succeeded" && typeof r?.state === "string" && typeof r.pathBytes === "string") return set({ working: { ...ref, state: "loaded", result: r as WorkingFile } });
    set({ working: { ...ref, state: "failed", code: failureCode(response) } });
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Plan.md D7a: Ctrl+Shift+F and the menu items open the view for `scope`. The last result stays until a new search replaces it (plan.md D5). */
    open(scope: SearchScope) {
      set({ open: true, opened: state.opened + 1, scope });
      if (state.probe === null || state.probe.state === "failed") void probe();
    },
    close: () => set({ open: false }),
    setText: (text: string) => set({ text }),
    setScope: (scope: SearchScope) => set({ scope }),
    setOptions: (next: Partial<SearchOptions>) => set({ options: { ...state.options, ...next } }),
    search,
    /** Spec FR-017: Cancel stops the running search. Its `canceled` response sets the state. */
    cancel: () => searchRead.stop(),
    select,
    /** Plan.md D7a: F3 and Shift+F3 select the next and the previous match row in Git's order. They stop at the first and the last match. */
    step(direction: "next" | "previous") {
      if (state.run.state !== "done") return;
      const all = state.run.result.groups.flatMap((g, group) => g.matches.map((_, match) => ({ group, match })));
      const at = state.selected === null ? -1 : all.findIndex((r) => r.group === state.selected!.group && r.match === state.selected!.match);
      const next = all[at === -1 ? (direction === "next" ? 0 : all.length - 1) : direction === "next" ? at + 1 : at - 1];
      if (next !== undefined) void select(next);
    },
    /** A repository change or a service restart: every retained ID and the probe answer are void. */
    reset() {
      epoch++;
      searchRead.drop();
      workingRead.drop();
      state = { ...START, options: state.options };
      for (const listener of listeners) listener();
    },
  };
}
