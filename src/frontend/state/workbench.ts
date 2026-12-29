// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Type-only imports keep zod out of the renderer bundle.
import type { ReactNode } from "react";
import type { z } from "zod";
import type { IgnoreFile, PreviewIgnoreResult, ReadBranchesResult, WorkspaceSnapshot } from "../../contracts/envelope";
import type { BridgeResponse, createBridge } from "../bridge";
import type { Layout } from "../changes/file-tree";
import type { HistoryAction } from "../history/history-revert-text";
import { staleText } from "../integrate/texts";
import type { RemoteRow, RemoteStart } from "../settings/remote-texts";
import { RUNNING_REASON } from "../components/running-tooltip";
import { trackOperation, type StatusOperation } from "../status/OperationStatus";
import { leftRepository } from "../trust/ask";

// Feature 004 plan.md D15 "State" and "Views", data-model §1 and §14, contract Δ8.

export type View = "history" | "commit" | "settings";
type BranchList = Extract<z.infer<typeof ReadBranchesResult>, { entries: unknown }>;
export type BranchEntry = BranchList["entries"][number];
type Target = { repositoryId: string; repositoryGeneration: number };
/** The newest `readBranches` result of one repository generation. `code` is the response code or state of a failed read. Null `entries` with a null `code` is a `succeeded` read with a result of unknown form. */
export type Branches = { repositoryId: string; repositoryGeneration: number; entries: BranchEntry[] | null; code: string | null };
/** Feature 022 plan.md D14: the newest `listRemotes` result of the open repository. A failed read or a result of unknown form gives a null `view`. */
export type Remotes = { repositoryId: string; view: { rows: RemoteRow[] } | null };
/** Contract Δ3 `reviewCommit` with `amend`: the HEAD commit and its message at the check, and the text that the editor shows while the box is checked. */
export type Amend = { headOid: string; message: string; text: string };
/** Feature 020 data-model §1 `author` and `authorText`: the applied author, and the text of the open author field or null. `edited` marks a field text that the user changed after the prefill. */
export type AuthorState = { applied: { name: string; email: string } | null; field: string | null; edited?: true };
/** Feature 020 data-model §4 `loadedText`: the template text that went into the editor last, with its path and scope. */
/** `draft` false: the text went only into the amend text, so the draft shows no template note. */
export type LoadedTemplate = { text: string; path: string; scope: string; draft?: boolean };
/** Feature 020 data-model §1 `fixup`. `branch` is the `branchState` of HEAD at the choice: the target holds only for that branch state. */
export type FixupTarget = { kind: "fixup" | "squash"; oid: string; shortId: string; subject: string; branch: string };
/** The full ref that HEAD names, or the commit of a detached HEAD. Null for an unborn branch, which contains no commit. */
export const branchState = (head: WorkspaceSnapshot["head"]): string | null => (head.state === "unborn" ? null : head.state === "detached" ? head.oid : head.target);
/** Data-model §14: the Commit view state of one worktree for the window session. The Commit view unmounts the tray, so the feature 020 `author`, `loaded`, and `fixup` live here. `amend` and `fixup` exclude each other. */
/** `notice`: a text of a commit that ended after its tray unmounted or showed another worktree. The next tray of the worktree shows it. `checking`: the `choose` result of the Amend check that loads. A later choice makes it false. */
export type CommitViewState = { layout: Layout; untrackedOpen: boolean; amend: Amend | null; author: AuthorState; loaded: LoadedTemplate | null; fixup: FixupTarget | null; notice: ReactNode; checking: (() => boolean) | null };
const COMMIT_VIEW: CommitViewState = { layout: "tree", untrackedOpen: false, amend: null, author: { applied: null, field: null }, loaded: null, fixup: null, notice: null, checking: null };
// Feature 012 spec FR-042, plan D10: these runs change no ref and no commit, so History keeps its view, listing, marks, and diff.
const KEEPS_HISTORY: ReadonlySet<string> = new Set<HistoryAction>(["history-revert-files", "history-reset-files", "history-cherry-pick-files", "history-reset-to-commit-files", "history-revert-lines", "history-cherry-pick-lines"]);
/** Feature 005 data-model §9: one parent of the open submodule. `entryId` is the recent entry that was current before the open, or null. */
export type Parent = { entryId: string | null; name: string; path: string };
export type WorkbenchState = {
  /** Per worktree key: the shown view, the view that Settings returns to, and the Settings page that the view opens on. Feature 022 plan.md D16: `start` is the sidebar item that the page "Remotes" starts, and each `setView` with a start takes a new `round`. */
  views: Readonly<Record<string, { view: View; before: View; page?: string; start?: RemoteStart | null; round?: number; request?: number }>>;
  branches: Branches | null;
  remotes: Remotes | null;
  commit: Readonly<Record<string, CommitViewState>>;
  /** Feature 005 data-model §9: the parent chain of the window session, at most 8 entries. */
  parents: readonly Parent[];
};

export type WorkbenchDeps = {
  bridge: Pick<ReturnType<typeof createBridge>, "readBranches" | "listRemotes">;
  /** The repository and its newest generation, or null. */
  target(): Target | null;
  /** The 001 reconcile read after a mutation outcome (`Requests.mutationEnded`). It also starts `readRefs`. */
  mutationEnded(operation: string, response: BridgeResponse): Promise<string | null>;
  /** Opens a new 002 view. The view keeps the selected commit by its OID. */
  refreshHistory(): void;
};

/** One store per window. It holds the renderer state of feature 004 by the 001 latest-wins and generation rules. */
export function createWorkbench({ bridge, target, mutationEnded, refreshHistory }: WorkbenchDeps) {
  let state: WorkbenchState = { views: {}, branches: null, remotes: null, commit: {}, parents: [] };
  // The number of the last mode choice of each worktree.
  const choices = new Map<string, number>();
  const listeners = new Set<() => void>();
  const set = (next: Partial<WorkbenchState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  let branchSeq = 0;
  // The sequence number of the newest `readBranches` that has its answer, also a dropped one.
  let branchAnswered = 0;
  let remoteSeq = 0;
  // The newest `listRemotes` without the background flag that has no answer.
  let userRemotes: { repositoryId: string } | null = null;
  let rounds = 0;
  let requests = 0;
  const shown = (key: string) => state.views[key] ?? { view: "history" as View, before: "history" as View };

  /** `page` names the Settings page to open on, such as "Editor and tools" (spec FR-093). Without it, Settings opens on its first page. `start` also applies while Settings shows; a later `setView` drops it. */
  function setView(key: string, view: View, options: { page?: string; start?: RemoteStart } = {}) {
    const current = shown(key);
    if (current.view === view && options.start === undefined) {
      // Feature 022 plan.md D16: a page switches an open Settings view to that page and keeps its start and round.
      if (view === "settings" && options.page !== undefined) set({ views: { ...state.views, [key]: { ...current, page: options.page, request: ++requests } } });
      return;
    }
    const before = view !== "settings" || current.view === "settings" ? current.before : current.view;
    const start = options.start === undefined ? {} : { start: options.start, round: ++rounds };
    set({ views: { ...state.views, [key]: { view, before, ...(options.page === undefined ? {} : { page: options.page }), ...start, request: ++requests } } });
  }

  function readBranches(retried = false) {
    const t = target();
    if (t === null) return;
    const seq = ++branchSeq;
    void bridge.readBranches(t).then((response) => {
      if (seq === branchSeq) branchAnswered = seq;
      const now = target();
      // Latest wins, and a response for another repository is dropped.
      if (seq !== branchSeq || now === null || now.repositoryId !== t.repositoryId) return;
      // Contract §2: a read that waited ends with its older generation. One new read per request uses the newer generation, and its answer always shows.
      if (!retried && (response.repositoryGeneration ?? t.repositoryGeneration) < now.repositoryGeneration) return readBranches(true);
      const result = response.result as Partial<BranchList> | undefined;
      const entries = response.state === "succeeded" && Array.isArray(result?.entries) ? result.entries : null;
      set({ branches: { ...t, entries, code: entries === null && response.state !== "succeeded" ? (response.code ?? response.state) : null } });
    });
  }

  function readRemotes(background: { background?: true }, retried = false) {
    const t = target();
    if (t === null) return;
    const seq = ++remoteSeq;
    // Contract §5: a newer `listRemotes` cancels an older one. So a read that replaces a user read is a user read.
    const flag = userRemotes?.repositoryId === t.repositoryId ? {} : background;
    const mine = { repositoryId: t.repositoryId };
    if (flag.background === undefined) userRemotes = mine;
    void bridge.listRemotes({ ...t, ...flag }).then((response) => {
      if (userRemotes === mine) userRemotes = null;
      const now = target();
      // Latest wins, and a response for another repository is dropped. A working-tree change does not drop it (plan.md D14).
      if (seq !== remoteSeq || now === null || now.repositoryId !== t.repositoryId) return;
      // Contract §5: a newer `listRemotes` read of the same repository cancels this one. The newer read gives the view.
      if (response.state === "canceled") return;
      // Contract §2: the service refuses a request of an older generation. One new read per request uses the newer generation.
      if (response.code === "REPOSITORY_CHANGED") return void (!retried && now.repositoryGeneration > t.repositoryGeneration && readRemotes(flag, true));
      const result = response.result as { rows?: unknown } | undefined;
      const view = response.state === "succeeded" && Array.isArray(result?.rows) ? (result as { rows: RemoteRow[] }) : null;
      set({ remotes: { repositoryId: t.repositoryId, view } });
    });
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getState: () => state,
    view: (key: string) => shown(key).view,
    /** The Settings page of the last `setView`, or undefined. */
    settingsPage: (key: string) => shown(key).page,
    /** Feature 022 plan.md D16: the sidebar item that the page "Remotes" has not taken yet, or null. */
    settingsStart: (key: string) => shown(key).start ?? null,
    /** Changes with each `setView` that gives a start. */
    settingsRound: (key: string) => shown(key).round ?? 0,
    /** Changes with each `setView` that changes the view or switches the Settings page. */
    settingsRequest: (key: string) => shown(key).request ?? 0,
    clearSettingsStart(key: string) {
      const current = state.views[key];
      if (current?.start == null) return;
      set({ views: { ...state.views, [key]: { ...current, start: null } } });
    },
    setView,
    /** Feature 015: the view, and the view that Settings returns to, for `restoreView`. */
    place: (key: string): { view: View; before: View } => ({ view: shown(key).view, before: shown(key).before }),
    restoreView(key: string, place: { view: View; before: View; page?: string }) {
      set({ views: { ...state.views, [key]: { ...place, request: ++requests } } });
    },
    /** Spec FR-068: Close returns to the view before Settings. */
    closeSettings(key: string) {
      if (shown(key).view === "settings") setView(key, shown(key).before);
    },
    readBranches: () => readBranches(),
    /** Contract §5 "Concurrent reads": only a Refresh asks for a background read, before the submodule list. */
    readRemotes: (background: { background?: true } = {}) => readRemotes(background),
    /** Feature 022 plan.md D14: a `listRemotes` view that the page "Remotes" read. */
    acceptRemotes(repositoryId: string, view: { rows: RemoteRow[] }) {
      if (target()?.repositoryId !== repositoryId) return;
      // Contract §5: the page read cancels each older store read. A store read that is not canceled started later, so its answer is newer.
      set({ remotes: { repositoryId, view } });
    },
    /** True while the newest `readBranches` has no answer. */
    branchesPending: () => branchAnswered !== branchSeq,
    /** Feature 005 data-model §9 "Transitions": Open submodule pushes, Open parent repository pops, and every other open clears. */
    setParents: (parents: readonly Parent[]) => set({ parents }),
    /** Feature 020 data-model §1: a new user choice of the commit mode (Amend or Commit). The result is true until a later choice, also after the tray unmounts. */
    choose(key: string): () => boolean {
      const mine = (choices.get(key) ?? 0) + 1;
      choices.set(key, mine);
      return () => choices.get(key) === mine;
    },
    commitView: (key: string): CommitViewState => state.commit[key] ?? COMMIT_VIEW,
    setCommitView(key: string, patch: Partial<CommitViewState>) {
      const before = state.commit[key] ?? COMMIT_VIEW;
      // A cleared target is no choice, because the end of a commit also clears it. Remove calls `choose`.
      if (patch.fixup != null || (patch.amend !== undefined && patch.amend !== before.amend)) choices.set(key, (choices.get(key) ?? 0) + 1);
      set({ commit: { ...state.commit, [key]: { ...before, ...patch } } });
    },
    /** Contract Δ8: the reads after a `runWorkbench` or `applyFiles` outcome. The new view shows no refs-changed notice (002 FR-005 change). `action` is the reviewed workbench action, when the caller knows it. Resolves with the snapshot ID of the reconcile read, or null. */
    ended(operation: "runWorkbench" | "applyFiles", response: BridgeResponse, action?: string): Promise<string | null> {
      if (action === undefined || !KEEPS_HISTORY.has(action)) refreshHistory();
      const reconciled = mutationEnded(operation, response);
      readBranches();
      return reconciled;
    },
  };
}

export type Workbench = ReturnType<typeof createWorkbench>;

// ---- Feature 005 plan.md D8 to D10 and D15 "State": the ignore editor ----

export type IgnoreTarget = "gitignore" | "exclude";
type Loaded = Pick<IgnoreFile, "target" | "file" | "state" | "text" | "expected" | "lineEnding" | "lineCounts">;
export type LineEnding = "lf" | "crlf";
type PreviewResult = Extract<z.infer<typeof PreviewIgnoreResult>, { preview: unknown }>["preview"];
/** `invalid`: the text fails `isWellFormed()` (plan D9). `trust`: the read gate refused (contract Δ7). The renderer reason `no-snapshot`: no target or status snapshot (plan D15). */
export type IgnorePreview =
  | { state: "idle" }
  | { state: "updating" }
  | { state: "shown"; result: PreviewResult }
  | { state: "unavailable"; reason: string }
  | { state: "failed"; code: string }
  | { state: "trust" }
  | { state: "invalid" };
/** `refusal` names the open refusal reason, or `code:<code>` for a failed read. A programmatic selection takes a new `seq`. `lineEnding` is the "Line endings" choice, null before a choice for a `mixed` file (plan D8). */
export type IgnoreEditorState = {
  target: IgnoreTarget;
  loaded: Loaded | null;
  refusal: string | null;
  text: string;
  selection: { start: number; end: number; seq: number };
  preview: IgnorePreview;
  stale: boolean;
  notice: string | null;
  saving: boolean;
  lineEnding: LineEnding | null;
};
export type IgnoreState = { editor: IgnoreEditorState | null; discard: { file: string; then: () => void } | null };

// Plan D15 "Ignore editor texts".
export const IGNORE_FILE: Record<IgnoreTarget, string> = { gitignore: ".gitignore", exclude: "info/exclude" };
export const IGNORE_CHANGED = (target: IgnoreTarget) => `${IGNORE_FILE[target]} changed on disk after Arbareto loaded it. Arbareto did not save your text.`;
export const SAVE_TEXTS = (target: IgnoreTarget): [string, string, string] => [`Save ${IGNORE_FILE[target]}`, `Saving ${IGNORE_FILE[target]}`, `Save ${IGNORE_FILE[target]} details`];
const SAVE_REFUSAL: Record<string, string> = {
  "ignore-size": "The text is larger than 1 MiB. Arbareto did not save it.",
  "ignore-nul": "The text holds a NUL character. Arbareto did not save it.",
};
// Contract Δ5 "Preview pause (renderer)".
export const PREVIEW_PAUSE_MS = 400;

export type IgnoreEditorDeps = {
  bridge: Pick<ReturnType<typeof createBridge>, "readIgnoreFile" | "previewIgnore" | "reviewWorkbench" | "runWorkbench" | "cancel">;
  target(): Target | null;
  /** The snapshot ID of the shown `readWorkspace` read, or null. */
  snapshotId(): string | null;
  onOperation(op: StatusOperation): void;
  /** Contract Δ8: the reads after a `runWorkbench` outcome. */
  ended(response: BridgeResponse): void;
};

const encoder = new TextEncoder();
/** Contract Δ1: the editor text crosses as base64 of its UTF-8 bytes. */
function base64(text: string): string {
  const bytes = encoder.encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
const reasonOf = (response: BridgeResponse) => (response.result as { reason?: unknown } | undefined)?.reason;
/** Contract Δ3 and Δ6: only `ignore-changed` or the run outcome `stale` states that the file changed. A plain STALE_REVIEW does not. */
const fileChanged = (response: BridgeResponse) => (response.code === "STALE_REVIEW" && reasonOf(response) === "ignore-changed") || (response.result as { outcome?: unknown } | undefined)?.outcome === "stale";
/** Git dir.c `trim_trailing_spaces`: drops the trailing U+0020 run unless a backslash quotes it. A final lone backslash keeps the line. */
export function trimTrailingSpaces(line: string): string {
  let lastSpace = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === " ") {
      if (lastSpace < 0) lastSpace = i;
    } else if (c === "\\") {
      if (++i === line.length) return line;
      lastSpace = -1;
    } else lastSpace = -1;
  }
  return lastSpace < 0 ? line : line.slice(0, lastSpace);
}
const TRUST = new Set(["TRUST_REQUIRED", "TRUST_CHANGED"]);
// Plan D8: `none` takes LF, because `encodeIgnore` writes LF for it. A `mixed` file gets no form.
const preselect = (form: IgnoreFile["lineEnding"]): LineEnding | null => (form === "mixed" ? null : form === "crlf" ? "crlf" : "lf");
/** Plan D8: each request carries the selected form. The service decides from the bytes on disk, which a save can change. */
const formField = (e: IgnoreEditorState): { lineEnding?: LineEnding } => (e.lineEnding === null ? {} : { lineEnding: e.lineEnding });

/** One store per window: the docked ignore editor and its discard modal (spec FR-034 to FR-046). */
export function createIgnoreEditor(deps: IgnoreEditorDeps) {
  let state: IgnoreState = { editor: null, discard: null };
  const listeners = new Set<() => void>();
  const set = (next: Partial<IgnoreState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  const patch = (next: Partial<IgnoreEditorState>) => void (state.editor !== null && set({ editor: { ...state.editor, ...next } }));
  let seq = 0;
  let readSeq = 0;
  // The 001 latest-wins rule of the preview: a new edit drops the running preview and cancels its operation.
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: { operationId: string | null } | null = null;
  const stopPreview = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (running?.operationId) void deps.bridge.cancel({ operationId: running.operationId });
    running = null;
  };
  const dirty = () => state.editor?.loaded != null && state.editor.text !== state.editor.loaded.text;

  async function load(target: IgnoreTarget, line?: string) {
    stopPreview();
    const t = deps.target();
    const mine = ++readSeq;
    set({ editor: { target, loaded: null, refusal: null, text: "", selection: { start: 0, end: 0, seq: ++seq }, preview: { state: "idle" }, stale: false, notice: null, saving: false, lineEnding: null } });
    if (t === null) return;
    const response = await deps.bridge.readIgnoreFile(t, { target });
    if (mine !== readSeq || state.editor?.target !== target) return;
    const result = response.result as (Partial<IgnoreFile> & { reason?: unknown }) | undefined;
    if (response.state === "succeeded" && typeof result?.text === "string" && typeof result.file === "string" && result.expected !== undefined && result.state !== undefined && result.lineEnding !== undefined) {
      const loaded = { target, file: result.file, state: result.state, text: result.text, expected: result.expected, lineEnding: result.lineEnding, lineCounts: result.lineCounts };
      patch({ loaded, text: loaded.text, lineEnding: preselect(loaded.lineEnding), selection: { start: loaded.text.length, end: loaded.text.length, seq: ++seq } });
      if (line !== undefined) addLine(line);
      return;
    }
    const reason = reasonOf(response);
    patch({ refusal: response.code === "WORKBENCH_UNAVAILABLE" && typeof reason === "string" ? reason : `code:${response.code ?? response.state}` });
  }

  /** Spec FR-034 and plan D8: a line of the text equal to `line` by Git's trailing-space rule adds nothing and is selected. Otherwise a LF first when the text does not end with one, then the line and LF. */
  function addLine(line: string) {
    const e = state.editor;
    if (e === null) return;
    for (let at = 0; at <= e.text.length; ) {
      const end = e.text.indexOf("\n", at);
      const stop = end < 0 ? e.text.length : end;
      if (trimTrailingSpaces(e.text.slice(at, stop)) === line) return patch({ selection: { start: at, end: stop, seq: ++seq } });
      if (end < 0) break;
      at = end + 1;
    }
    const base = e.text === "" || e.text.endsWith("\n") ? e.text : `${e.text}\n`;
    edit(`${base}${line}\n`, { start: base.length, end: base.length + line.length });
  }

  function edit(text: string, selection?: { start: number; end: number }) {
    const e = state.editor;
    if (e === null || e.loaded === null) return;
    stopPreview();
    const valid = text.isWellFormed();
    const preview: IgnorePreview = !valid ? { state: "invalid" } : e.preview.state === "invalid" ? { state: "idle" } : e.preview;
    patch({ text, preview, ...(selection === undefined ? {} : { selection: { ...selection, seq: ++seq } }) });
    if (valid) timer = setTimeout(() => void runPreview(), PREVIEW_PAUSE_MS);
  }

  async function runPreview() {
    timer = null;
    const e = state.editor;
    const t = deps.target();
    const snapshotId = deps.snapshotId();
    if (e === null) return;
    if (t === null || snapshotId === null) return patch({ preview: { state: "unavailable", reason: "no-snapshot" } });
    const mine = { operationId: null as string | null };
    running = mine;
    patch({ preview: { state: "updating" } });
    const response = await deps.bridge.previewIgnore(t, { target: e.target, text: base64(e.text), snapshotId, ...formField(e) }, (event) => void (mine.operationId = event.operationId));
    if (running !== mine) return;
    running = null;
    const result = response.result as { preview?: PreviewResult; unavailable?: { reason?: unknown } } | undefined;
    if (response.state === "succeeded" && result?.preview !== undefined) patch({ preview: { state: "shown", result: result.preview } });
    else if (response.state === "succeeded" && typeof result?.unavailable?.reason === "string") patch({ preview: { state: "unavailable", reason: result.unavailable.reason } });
    else if (TRUST.has(response.code ?? "")) patch({ preview: { state: "trust" } });
    else patch({ preview: { state: "failed", code: response.code ?? response.state } });
  }

  /** Spec FR-044: unsaved text asks "Discard changes to <file>?" before `then`. */
  function guard(then: () => void) {
    const e = state.editor;
    if (e === null || !dirty()) return then();
    set({ discard: { file: IGNORE_FILE[e.target], then } });
  }

  function refused(response: BridgeResponse) {
    const reason = reasonOf(response);
    if (fileChanged(response)) return patch({ saving: false, stale: true });
    const known = response.code === "WORKBENCH_UNAVAILABLE" && typeof reason === "string" ? SAVE_REFUSAL[reason] : undefined;
    patch({ saving: false, notice: known ?? (response.code === "BUSY" ? RUNNING_REASON : staleText(response) ?? `Save did not complete: ${response.code ?? response.state}.`) });
  }

  async function save() {
    const e = state.editor;
    const t = deps.target();
    if (e === null || e.loaded === null || e.saving || e.lineEnding === null || t === null || !e.text.isWellFormed()) return;
    const text = e.text;
    const form = e.lineEnding;
    const open = readSeq;
    patch({ saving: true, notice: null, stale: false });
    const review = await deps.bridge.reviewWorkbench(t, { action: "ignore-save", target: e.target, text: base64(text), expected: e.loaded.expected, ...formField(e) });
    if (leftRepository(deps.target(), t)) return;
    // The user closed, discarded, or reloaded the text during the review.
    if (readSeq !== open) return void (state.editor?.loaded === e.loaded && patch({ saving: false }));
    const reviewed = (review.result ?? {}) as { action?: unknown; workbenchToken?: unknown; plan?: { size: number; sha256: string } };
    const token = reviewed.workbenchToken;
    const plan = reviewed.plan;
    if (review.state !== "succeeded" || reviewed.action !== "ignore-save" || typeof token !== "string" || plan === undefined) return refused(review);
    const texts = SAVE_TEXTS(e.target);
    const report = (op: StatusOperation) => deps.onOperation({ ...op, texts, ...(op.response?.state === "succeeded" ? { outcome: `Saved ${IGNORE_FILE[e.target]}.` } : op.response !== null && fileChanged(op.response) ? { outcome: IGNORE_CHANGED(e.target) } : {}) });
    const response = await trackOperation("runWorkbench", undefined, (onProgress) => deps.bridge.runWorkbench({ repositoryId: t.repositoryId }, { workbenchToken: token, start: true }, onProgress), report);
    deps.ended(response);
    if (leftRepository(deps.target(), t)) return;
    const now = state.editor;
    if (now === null || now.target !== e.target || now.loaded === null) return;
    if (response.state === "succeeded") return patch({ saving: false, loaded: { ...now.loaded, state: "file", text, expected: { size: plan.size, sha256: plan.sha256 }, lineEnding: form, lineCounts: undefined } });
    refused(response);
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getState: () => state,
    /** A row item or a Repository menu item. A row action for the open file adds its line; another file asks first (spec FR-044). */
    open(target: IgnoreTarget, line?: string) {
      const e = state.editor;
      if (e !== null && e.target === target && e.loaded !== null) return void (line === undefined || addLine(line));
      guard(() => void load(target, line));
    },
    edit: (text: string) => edit(text),
    setLineEnding: (lineEnding: LineEnding) => patch({ lineEnding }),
    guard,
    keepEditing: () => set({ discard: null }),
    discard() {
      const then = state.discard?.then;
      readSeq++;
      set({ discard: null, editor: state.editor === null || state.editor.loaded === null ? state.editor : { ...state.editor, text: state.editor.loaded.text } });
      then?.();
    },
    close: () =>
      guard(() => {
        stopPreview();
        readSeq++;
        set({ editor: null });
      }),
    /** Plan D15 "Stale save": Reload asks first with unsaved text. */
    reload: () => guard(() => void (state.editor === null ? undefined : load(state.editor.target))),
    save: () => void save(),
    /** Another repository closes the editor without a question. */
    reset() {
      stopPreview();
      readSeq++;
      set({ editor: null, discard: null });
    },
  };
}
export type IgnoreEditor = ReturnType<typeof createIgnoreEditor>;
