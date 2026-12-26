// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Archive02Icon, GitCommitIcon, RefreshIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Component, createContext, lazy, memo, Suspense, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type CSSProperties, type FocusEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from "react";
import type { ChangeEntry, Comparison as ComparisonResult, Environment, RecoveryStatement, RegistrationResult, RevertFilesPlan, WorkspaceSnapshot } from "../../contracts/envelope";
import type { ErrorCode } from "../../contracts/errors";
import type { BridgeResponse, createBridge, OnProgress } from "../bridge";
import { ChangesPane as ChangesList, type FileAction, type FileActionResult } from "../changes/ChangesPane";
import { ComparisonView as Comparison, resultOf, showsDiff, type LineState } from "../changes/ComparisonView";
import { deleteBlock, fileActions } from "../changes/file-actions";
import { conflictedRows, countsText } from "../changes/file-tree";
import { FileControls, FileFailure, NO_FILE, gitlinkReason, runFileAction } from "../changes/FileControls";
import { changeOf, EXTRA_ID, extraEntries, indexGitlink, STAGE_UNCHANGED, SubmodulePreview, useSubmoduleChangeRead, useSubmoduleWork, workOf, type ChangeRead, type SubmoduleReader, type WorkRead } from "../changes/SubmodulePreview";
import { BLOCKED_TEXT, HunkButton, HunkControls, IN_APP_STATES, operationBlock, ReasonLine, STALE_TEXT, type Blocked, type Eligibility, type ReasonPart, type RevertRequest, type StagingTarget } from "../changes/HunkControls";
import { RevertConfirm } from "../changes/RevertConfirm";
import { actionName, REVERT_CHECKING, REVERT_HUNK_LABEL, REVERT_PROGRESS, REVERT_RECONCILING, REVERT_UNAVAILABLE, revertFilesOutcome, revertFilesRefusal, revertLinesLabel, revertLinesOutcome, revertUnstagedRefusal, reviewRefusal, type RevertLinesPlan, type RevertUnstagedPlan } from "../changes/revert-text";
import { CommitTray } from "../commit/CommitTray";
import { WorkingSummary } from "../commit/WorkingSummary";
import { IconButton } from "../components/icon-button";
import { TextTooltip } from "../components/text-tooltip";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "../components/ui/dialog";
import {
  Menubar,
  MenubarCheckboxItem,
  MenubarContent,
  MenubarGroup,
  MenubarItem,
  MenubarLabel,
  MenubarMenu,
  MenubarRadioGroup,
  MenubarRadioItem,
  MenubarSeparator,
  MenubarSub,
  MenubarSubContent,
  MenubarSubTrigger,
  MenubarTrigger,
} from "../components/ui/menubar";
import { CommitChanges, HISTORY_PANES, type DiffTarget, type FileTools, type HistoryRevert, type PathTools } from "../history/CommitChanges";
import { commitDifftoolReason } from "../history/file-menu";
import { difftoolsOpen, difftoolText, FILE_TOOL_TEXT, openFileText, renameText, reviewRefusal as toolRefusal, saveText, saving, stopText } from "../history/file-tools-text";
import { runningText, unavailableText } from "../history/history-revert-text";
import { DETAILS_WIDTH, ViewCommitDetails } from "../history/CommitDetails";
import { ComparisonPane } from "../history/ComparisonPane";
import { DiffViewContext } from "../changes/DiffToolbar";
import { HistoryList, SHOW_ALL_FILES, SHOW_ALL_FILES_KEYS, type HistoryListProps } from "../history/HistoryList";
import { branchName, INDEX_ROW, WORKING_ROW } from "../history/HistoryView";
import { createShortcutHandler, filterTarget, findInFilesTarget, isEditable, nextSection, scopedAction, type Panel, type Section } from "../keyboard/shortcuts";
import { isObject } from "../lib/utils";
import {
  chooseProfile,
  clampPanes,
  dockBounds,
  historyFit,
  metrics,
  overflowScroll,
  paneBounds,
  reservedBandRows,
  sidebarBounds,
  statusAreaHeight,
  workAreaHeight,
  type Density,
  type Profile,
  type Size,
} from "../layout/profiles";
import { Splitter } from "../layout/Splitter";
import { LOADING as REFS_LOADING, ReferencesSidebar, refusalText as refsRefusalText, type ReferencesSidebarProps } from "../refs/ReferencesSidebar";
import type { RemoteAction } from "../settings/remote-texts";
import { createHistoryView, createInspection, refsChanged, type CompareRequest, type HistoryBridge, type HistoryView as HistoryStore } from "../state/history-view";
import { bytesOf, createCommitTree, sameBytes } from "../state/commit-tree";
import { browserClock, createRequests, isRegistration, wslDistro, type Clock, type RequestBridge, type Requests, type RequestState } from "../state/requests";
import { setFontDensity, useFontChanges } from "../layout/fonts";
import { metrics as densityMetrics } from "../layout/profiles";
import { appliedView, darkPaletteAttribute, DEFAULT_PREFERENCES, readHistoryOrder, readPreferences, storePanes, writeHistoryOrder, writePreferences, type DarkPalette, type Panes, type Preferences, type Theme } from "../state/preferences";
import { createDrafts } from "../state/drafts";
import { createSpellEngine, type Spelling } from "../spelling/engine";
import { createSpellingStore } from "../spelling/store";
import { createDraftStore } from "../state/draft-store";
import { identityText, OperationStatus, SYNC_NAMES, trackOperation, type StatusOperation, type StatusRegionHandle } from "../status/OperationStatus";
import { SubmoduleNotice, submoduleNoticeCount } from "../submodules/SubmoduleNotice";
import { useSubmoduleManage } from "../submodules/manage";
import { nestedUninitialized, notInitializedText, openSubmoduleReason, SubmodulesGroup, useSubmoduleUpdate } from "../submodules/SubmodulesGroup";
import { DiscardConfirm, IgnoreEditor } from "../ignore/IgnoreEditor";
import { ParentButton } from "./ParentButton";
import { FILE_TOOL_TRUST, needsTrust, reviewWithTrust, type AskTrust } from "../trust/ask";
import { isTrustReport, READS_TRUST_TEXT, ReadsTrustNotice, SaveFailedNotice, showsChip, stoppedText, trustBeforeReview, TrustChip, trustFailureCode, COMMIT_TRUST_TEXT, type TrustReport } from "../trust/TrustChip";
import type { TrustAction } from "../../contracts/channel";
import { blockingText, hasRecoveryRow, NoticeBand, REFS_CHANGED } from "./NoticeBand";
import { MENU_CONTENT, MenuKey, RepositoryMenu } from "./RepositoryMenu";
import { openToolText, TOOLS_PAGE } from "../tools/open-tools";
import { UpdateNotice } from "./UpdateNotice";
import { headPullRequest, usePullRequests } from "../tools/pull-request";
import { codeText, COPY_FAILED_TEXT, failureText, CopyFailed, ErrorState, LimitedOutput, Loading, RepositoryRefused, scopeLine, SETTING_NOT_SAVED_TEXT, StartPage, unknownReadText, WSL_START_CANCELED_TEXT, WslStarting, wslStartingText } from "./RepositoryStates";
import { folderName, RepositorySwitcher } from "./RepositorySwitcher";
import { GIT_NOT_SAVED_TEXT, gitSaveFailed, hasMarkers, RecoveryMarkers, unsupportedGitText } from "../boot/BootView";
import { COUNTS_TOOLTIP, isTrackingList, trackingLabels, type TrackingEntry, type TrackLabel } from "../state/tracking";
import { ConflictConfirm, ConflictRow, type ConflictRowProps } from "../sync/ConflictActions";
import { ForcePushConfirm } from "../sync/ForcePushConfirm";
import { PullModeChoice } from "../sync/PullModeChoice";
import { pullAction, type DefaultPullAction } from "../sync/PullSplitButton";
import { PushNoticeRow } from "../sync/PushNoticeRow";
import { PushPanel } from "../sync/PushPanel";
import { CloneDialog } from "../clone/CloneDialog";
import { ConnectNoticeRow } from "../settings/ConnectTerminal";
import type { KeyProposal } from "../settings/SettingsDialog";
import { actionReason, quietReason, RUNNING_REASON, syncReasons, SyncToolbar } from "../sync/SyncToolbar";
import { useSync } from "../sync/useSync";
import { suppressPageMenu } from "../components/action-menu";
import { DockRegion } from "../components/docked-panel";
import { RECONCILING_REASON } from "../components/running-tooltip";
import { IntegratePanel, type IntegrateRequest } from "../integrate/IntegratePanel";
import { endsStep, missingText, stopKey, stopOutput, type StopOutput } from "../rebase/texts";
import { useRebase } from "../rebase/useRebase";
import { ResolveView } from "../resolve/ResolveView";
import { Segmented } from "../components/segmented";
import { createIgnoreEditor, createWorkbench, type FixupTarget, type IgnoreEditor as IgnoreStore, type IgnoreTarget, type Parent, type View, type Workbench as WorkbenchStore } from "../state/workbench";
import { BranchButton } from "../branches/BranchButton";
import { useWorktreeActions } from "../worktrees/WorktreeActions";
import { WorktreeButton } from "../worktrees/WorktreeButton";
import { WorktreesGroup } from "../worktrees/WorktreesGroup";
import { StashDetails } from "../stash/StashDetails";
import { rowOf, StashesGroup, type StashList, type StashViews } from "../stash/StashesGroup";
import { StashPanel } from "../stash/StashPanel";
import { CommandLogPanel } from "../tools/CommandLogPanel";
import { useStashActions } from "../stash/StashActions";
import { STASH_BUTTON } from "../stash/texts";
import { W } from "../worktrees/texts";
import { useBranchActions } from "../branches/BranchActions";
import { ReplaceConfirm } from "../branches/ReplaceConfirm";
import { BisectBar } from "../history/BisectBar";
import { useTagActions } from "../tags/TagActions";
import { useCommitActions } from "../history/CommitActions";
import { CommitView } from "../views/CommitView";
import { HistoryView as HistoryFrame, HistoryListSlot } from "../views/HistoryView";
import { TARGET_TEXT, WorkingFilePane, type MatchAction } from "../history/SearchView";
import { createFileSearch, type MatchRef, type SearchScope } from "../state/file-search";
import { shortRef } from "../refs/ReferencesSidebar";

// plan.md "Chosen layout: one view", "Chosen layout, sizes, and DPI", "Dock region", "Keyboard and focus", and "Required visible states".

type Bridge = ReturnType<typeof createBridge>;
export type WorkbenchBridge = RequestBridge &
  HistoryBridge &
  Pick<
    Bridge,
    | "chooseRepository"
    | "readRebaseRange"
    | "searchFiles"
    | "readWorkingFile"
    | "readTrust"
    | "readCommitIdentity"
    | "readEarlierMessages"
    | "readCommitTemplate"
    | "readFixupTarget"
    | "approveTrust"
    | "revokeTrust"
    | "getEnvironment"
    | "dismissRecoveryMarker"
    | "listRecentRepositories"
    | "openRecentRepository"
    | "removeRecentRepository"
    | "applyHunk"
    | "applyFile"
    | "reviewCommit"
    | "commit"
    | "getOperation"
    | "reviewSubmodules"
    | "updateSubmodules"
    | "readTracking"
    | "reviewSync"
    | "sync"
    | "readSyncSettings"
    | "listRemotes"
    | "readDictionary"
    | "listDictionaries"
    | "downloadDictionary"
    | "importDictionary"
    | "removeDictionary"
    | "setSpelling"
    | "openLicenceLink"
    | "openReleaseLink"
    | "setDefaultPullAction"
    | "clone"
    | "connectInTerminal"
    | "setSshClient"
    | "chooseSyncPath"
    | "clearSyncPath"
    | "launchPuttygen"
    | "chooseCloneParent"
    | "readBranches"
    | "readWorktrees"
    | "applyFiles"
    | "reviewWorkbench"
    | "runWorkbench"
    | "openWorktree"
    | "revealPath"
    | "openDifftool"
    | "openFile"
    | "saveFiles"
    | "cancel"
    | "readGitSettings"
    | "setSwitchChoice"
    | "chooseWorktreeFolder"
    | "readCommitChanges"
    | "readCompareChanges"
    | "readCommitFile"
    | "readBlame"
    | "readTree"
    | "readTreeFile"
    | "readIgnoreFile"
    | "previewIgnore"
    | "openSubmodule"
    | "readSubmoduleChange"
    | "readSubmoduleWork"
    | "readCommandLog"
    | "clearCommandLog"
    | "saveTextFile"
    | "openTerminal"
    | "openRepositoryFolder"
    | "reviewPullRequest"
    | "openPullRequest"
    | "readToolSettings"
    | "setTerminal"
    | "setFonts"
    | "setUpdateCheck"
    | "checkForUpdate"
    | "readUpdateStatus"
    | "setBackgroundTarget"
    | "setBackgroundFetch"
  >;
/** The hunk and file staging facts that the workbench gives the changes pane and the comparison view (T145, T202). */
export type Staging = {
  bridge: Pick<Bridge, "applyHunk" | "applyFile" | "applyFiles" | "reviewWorkbench" | "runWorkbench" | "revealPath" | "cancel">;
  /** The repository and the generation of the current capability, or null. */
  target: StagingTarget | null;
  blocked: Blocked;
  /** Feature 023 plan.md D10: the block of the reverts at an Edit stop. */
  revertBlocked: Blocked;
  trust: TrustReport | null;
  eligibility: Eligibility | undefined;
  /** The description ID of the file button. Its text is a part of the T145 reason line. */
  fileReasonId: string;
  /** The file-action reason and the Stage key reason for the reason line. */
  reasons: ReasonPart[];
  onFileReason(text: string | null, quiet?: boolean): void;
  onPaneReason(text: string | null, quiet?: boolean): void;
  onOperation(op: StatusOperation): void;
  onEnded(operation: "applyHunk" | "applyFile", response: BridgeResponse): void;
  /** A file action that did not succeed, by the file `category:pathBytes`. */
  onFileFailed(file: string, response: BridgeResponse): void;
  /** The last failed file action. The comparison of that file shows its output below the heading. */
  fileFailure: { file: string; response: BridgeResponse } | null;
  /** A successful hunk action: the file as `category:pathBytes`, the ordinal of the acted hunk, and the patch that it replaced. */
  onHunkSucceeded(file: string, ordinal: number, patch: string): void;
  anchor: { file: string; ordinal: number; patch: string } | null;
  /** `runWorkbench` for a revert run: a focus return on Windows sends no read during it (feature 008 spec FR-036). */
  runRevert: Bridge["runWorkbench"];
  stepRef: RefObject<((direction: "next" | "previous") => void) | null>;
  /** A new object after each stage bar button success. */
  toolbarSuccess: { entryId: string } | null;
  onToolbarSuccess(entryId: string): void;
};
/** The props that the workbench gives each injected view. */
export type WorkbenchPaneProps = {
  state: RequestState;
  requests: Requests;
  density: Density;
  profile: Profile;
  textScale: number;
  menuOpen: boolean;
  modalOpen: boolean;
  /** Feeds the second live element of the status bar. Null clears it. */
  onStatus(text: string | null): void;
  /** The history list region minimum of `historyFit`. */
  historyListMin?: number;
  /** The height of the taller list heading in the file band (`clampPanes`). */
  onListHeading?(height: number): void;
  /** The selected history row: `WORKING_ROW`, `INDEX_ROW`, a commit OID, or null. */
  selected: string | null;
  /** The feature 002 history view of the open repository. */
  history: HistoryStore;
  /** The filter text box. Ctrl+F focuses it (feature 002 plan.md D6). */
  filterRef: RefObject<HTMLInputElement | null>;
  /** The Filter files field of the Commit view. Ctrl+F focuses it (feature 004 plan.md D15 keyboard map). */
  filesFilterRef?: RefObject<HTMLInputElement | null>;
  /** Docks the panel of a history row. It starts no Git read. */
  onSelectRow(id: string): void;
  /** Feature 015 FR-009: each history row activation, also of the selected row. */
  onActivateRow?(): void;
  /** Absent in a mount without staging controls. */
  staging?: Staging;
  /** Feature 003 FR-019: the count label of each local branch by name. */
  tracking?: ReadonlyMap<string, TrackLabel>;
  /** The feature 004 store (plan.md D15 "State"). */
  workbench: WorkbenchStore;
  /** Feature 004 spec FR-072: Trust… of a read that needs trust. */
  onTrustReads?(): void;
  /** Feature 004 plan.md D12 "Ask": the resolve actions ask at their first use. */
  askTrust?: AskTrust;
  /** The feature 004 branch actions (spec FR-014): the history labels and Create branch here on a history row. */
  branches?: ReturnType<typeof useBranchActions>;
  /** Feature 017 spec FR-001: the tag menu and the Del key of a History tag label. */
  onTagLabel?: HistoryListProps["onLabelMenu"];
  /** Feature 010: the History commit menu. */
  commitMenu?: ReturnType<typeof useCommitActions>;
  /** Feature 016 spec FR-032: the commit that is marked for comparison, or null. */
  marked?: string | null;
  /** The dock shows the details of a stash entry. */
  stashShown?: boolean;
  /** Feature 005 plan.md P8: the ignore editor, Blame, and Open submodule of the Commit view row menu. */
  commitActions?: CommitActions;
  /** Feature 005 plan.md D19: the preview reads, the work state of the shown snapshot, the change of the selected row, and the selected row with only local edits. */
  submodules?: SubmodulePane;
  /** Feature 013 plan.md D11: the diff tool and Open calls of the Commit view rows and the comparison body. */
  fileTools?: WorkbenchFileTools;
};
type ToolBridge = Bridge;
/** Feature 013 data-model §1 payloads. Each call asks trust once and states its end in the status bar (plan.md D4, D12). */
export type WorkbenchFileTools = {
  difftool(payload: Parameters<ToolBridge["openDifftool"]>[0]): void;
  open(payload: Parameters<ToolBridge["openFile"]>[0], label: string): void;
};
// Feature 013 plan.md D11 "Commit view rows".
const COMMIT_OPEN_LABEL = { edit: "Edit file", open: "Open file", openWith: "Open file with…" } as const;
/** `current` is "pending" while an earlier result of the same row stands in for `change` (feature 005 plan.md D20 "Preview equality"). */
export type SubmodulePane = { reader: SubmoduleReader; work: WorkRead | null; change: ChangeRead | null; current: ChangeRead | null; extra: string | null; selectExtra(pathBytes: string | null): void };
export type CommitActions = {
  ignore: IgnoreStore;
  onBlame(entry: ChangeEntry): void;
  /** The `blameLineRef` of the shown comparison. */
  blameLine: RefObject<(() => number) | null>;
  onOpenSubmodule(path: string): void;
  submoduleReason(pathBytes: string): string | null;
};
export type WorkbenchProps = {
  bridge: WorkbenchBridge;
  ChangesPane: ComponentType<WorkbenchPaneProps>;
  ComparisonView: ComponentType<WorkbenchPaneProps>;
  HistoryView: ComponentType<WorkbenchPaneProps>;
  /** The `getEnvironment` result of the passed boot checks. */
  environment?: Environment | null;
  /** The `restoreWorkspace` response of the page start (contract §2). */
  restored?: Promise<BridgeResponse>;
  /** Gives each progress event of that restore to `listener`, starting with the latest one. */
  restoreProgress?(listener: OnProgress): void;
  /** Adds 1 after each `service-session` event (contract §2). */
  session?: number;
  /** Runs `chooseGit` and reads the environment again. It resolves with the `chooseGit` response. */
  onSelectGit?(): Promise<BridgeResponse>;
  /** The start view chose a Git that the shell could not save. */
  gitSaveFailed?: boolean;
  /** Each `getEnvironment` response that the workbench reads again. */
  onEnvironment?(response: BridgeResponse): void;
  /** The Windows text scale factor (plan.md "Windows text size"). */
  textScale?: number;
  /** The draft memory (plan.md "Stored drafts"). The default stores a copy in IndexedDB. */
  drafts?: ReturnType<typeof createDrafts>;
  /** Feature 006 plan.md D15: the spelling store and engine of the window session. The default starts module workers. */
  spelling?: Spelling;
  /** The timers of the change poll. The default uses the browser timers. */
  clock?: Clock;
  /** Feature 027 data-model §4: the latest `background-fetch` event of the bridge, or null. */
  backgroundFetch?: unknown;
};

// plan.md "Required visible states", No file-action decision.
export const NO_DECISION = "This entry has no file-action decision";
export const NO_DECISION_PENDING = "Its comparison is still loading.";
// Feature 005 plan.md D11 and D15 "Submodules" texts.
const PARENT_LOST = "Open the parent repository with Open repository.";
// `active` is the feature 025 contract Δ7 fact of the list row (spec "Changed earlier specs", 005 FR-048).
const SUBMODULE_REASON: Record<string, (path: string, active: boolean | null | undefined) => string> = {
  "submodule-not-initialized": (_, active) => notInitializedText(active),
  "not-submodule": (path) => `Git lists no submodule at ${path}.`,
  path: () => "The submodule path holds a link, so Arbareto cannot open it.",
};
function submoduleRefusal(response: BridgeResponse, path: string, active: boolean | null | undefined): string {
  if (response.code === "BUSY") return "A Git operation is running in this repository. Wait for its result, then open the submodule.";
  const reason = (response.result as { reason?: unknown } | undefined)?.reason;
  const known = response.code === "SUBMODULE_UNAVAILABLE" && typeof reason === "string" ? SUBMODULE_REASON[reason] : undefined;
  return known?.(path, active) ?? `Open submodule did not complete: ${response.code ?? response.state}.`;
}
// plan.md "Required visible states", No selection.
export const DOCK_HINT = "Select the Working directory row to commit, or a commit to see its details.";
const NO_REPOSITORY = "No repository open";
// Feature 003 data-model §10: the Pull main part waits for `readSyncSettings`.
const SETTINGS_LOADING = "The default pull action is still loading…";
type SyncSettingsState = { action: DefaultPullAction | null; reason: string | null };
function settingsOf(response: BridgeResponse): SyncSettingsState {
  const action = isObject(response.result) ? response.result.defaultPullAction : undefined;
  if (response.state === "succeeded" && typeof action === "string") return { action: action as DefaultPullAction, reason: null };
  return { action: null, reason: response.state === "succeeded" ? unknownReadText("The default pull action") : `The default pull action did not load: ${response.code ?? response.state}.` };
}
// Plan.md D12 "Settings panel": a proposal is the last `remote.<name>.puttykeyfile` entry with a value (git-config(1): the last value wins).
function keyProposals(report: TrustReport | undefined): KeyProposal[] {
  const proposals = new Map<string, string>();
  for (const entry of report?.entries ?? []) {
    if (entry.value === undefined || !entry.key.startsWith("remote.") || !entry.key.endsWith(".puttykeyfile")) continue;
    const remote = entry.key.slice("remote.".length, -".puttykeyfile".length);
    if (remote !== "") proposals.set(remote, entry.value);
  }
  return [...proposals].map(([remote, path]) => ({ remote, path }));
}

// Feature 004 plan.md D15 top bar: the History and Commit segmented control.
const VIEW_OPTIONS = [
  { value: "history", label: "History", tooltip: "Show the History view." },
  { value: "commit", label: "Commit", tooltip: "Show the Commit view." },
] as const;

// plan.md "Dark palettes".
const DARK_PALETTES: { value: DarkPalette; label: string }[] = [
  { value: "graphite", label: "Graphite" },
  { value: "ink", label: "Ink" },
  { value: "warm", label: "Warm dark" },
];
const paletteLabel = (palette: DarkPalette) => DARK_PALETTES.find((p) => p.value === palette)!.label;
const DENSITIES: { value: Density; label: string }[] = [
  { value: "comfortable", label: "Comfortable" },
  { value: "compact", label: "Compact" },
];
function storedPreferences(): Preferences {
  return typeof localStorage === "undefined" ? DEFAULT_PREFERENCES : readPreferences(localStorage);
}

function clientSize(): Size {
  return typeof window === "undefined" ? { width: 1280, height: 800 } : { width: window.innerWidth, height: window.innerHeight };
}

function useClientSize(): Size {
  const [size, setSize] = useState(clientSize);
  useEffect(() => {
    const onResize = () => setSize(clientSize());
    window.addEventListener("resize", onResize, { passive: true });
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return size;
}

/** plan.md "Status and fallback texts": the toolbar branch text. */
// plan.md "Header layout": the WSL badge is 160 DIPs wide, times the text-size factor.
const WSL_BADGE_DIPS = 160;

/** "WSL: " stays whole, and a distro name that does not fit gets an end ellipsis. The full label stays the accessible name. */
function WslBadge({ distro, textScale }: { distro: string; textScale: number }) {
  return (
    <span data-slot="wsl-badge" className="badge badge-wsl shrink-0" style={{ width: WSL_BADGE_DIPS * textScale }}>
      <span className="sr-only">WSL: {distro}</span>
      <span aria-hidden="true" className="shrink-0 whitespace-pre">
        {"WSL: "}
      </span>
      <span aria-hidden="true" className="min-w-0 truncate">
        {distro}
      </span>
    </span>
  );
}

/** Feature 003 FR-019 to FR-022: the counts of the current branch. The hidden text repeats the tooltip, so a screen reader hears the last-fetch statement. */
function TrackingCount({ label, upstream }: { label: TrackLabel; upstream: string | null }) {
  if (label === null) return <span data-slot="tracking-count" className="num shrink-0" />;
  const full = `${label.label}${upstream ? `, ${shortRef(upstream)}` : ""}. ${COUNTS_TOOLTIP}`;
  return (
    <TextTooltip text={full}>
      <span data-slot="tracking-count" className="num shrink-0">
        <span aria-hidden="true">{label.text}</span>
        <span className="sr-only">{full}</span>
      </span>
    </TextTooltip>
  );
}

// plan.md "Measurements and budgets": a ready frame needs a complete read with `recoveryState` `ready`.
const completeRead = (workspace: WorkspaceSnapshot | null) => workspace !== null && workspace.completeness.state === "complete" && workspace.recoveryState === "ready";
const responseCode = (response: BridgeResponse) => (response.code ?? response.state) as ErrorCode;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const utf8Base64 = (text: string) => btoa(Array.from(new TextEncoder().encode(text), (b) => String.fromCharCode(b)).join(""));

/** The shown `Comparison` of the selected entry, and the staging target when the current capability binds that comparison (contract §8). */
function shownComparison(state: RequestState, staging: Staging | undefined) {
  const entryId = state.selection?.entryId;
  const entry = entryId === undefined ? null : (state.entries.find((e) => e.entryId === entryId) ?? null);
  const result = entry !== null && state.comparison?.entryId === entry.entryId ? resultOf(state.comparison) : null;
  const comparison = result !== null && "patch" in result ? (result as ComparisonResult) : null;
  const target = comparison !== null && staging?.target && state.capability?.comparisonId === comparison.comparisonId ? staging.target : null;
  return { entry, comparison, target };
}

/** The refusal reason of a file action without a `Comparison`: the typed code of the comparison read (contract §3, §9). */
function noDecisionText(state: RequestState): string {
  // Until the new read ends, `state.comparison` can hold the read of the previous selection.
  const response = state.comparison?.entryId === state.selection?.entryId ? state.comparison : null;
  const completeness = (response?.result as { completeness?: { code?: string } } | undefined)?.completeness;
  const code = completeness?.code ?? response?.code ?? response?.state;
  return code === undefined ? NO_DECISION_PENDING : `${NO_DECISION}: ${code}`;
}

/** Feature 008 plan.md D12: a revert review with REVERT_CHECKING. A refusal opens the status area with its reason lines. */
function trackRevertReview(staging: Staging, label: string, files: number, send: Parameters<typeof trackOperation>[2], refusal: (response: BridgeResponse) => string[], heading = REVERT_UNAVAILABLE(label)) {
  const texts: [string, string, string] = [label, "Reverting", label];
  const ended = (response: BridgeResponse): Partial<StatusOperation> => {
    if (response.state === "succeeded" || response.state === "canceled") return response.state === "succeeded" ? { outcome: "" } : {};
    return { texts: [label, "Reverting", heading], outcome: heading, lines: refusal(response), opens: true };
  };
  return trackOperation("runWorkbench", undefined, send, (op) => staging.onOperation({ ...op, texts, ...(op.response === null ? { running: REVERT_CHECKING(files) } : ended(op.response)) }));
}
/** Feature 008 plan.md D12: a revert run with REVERT_PROGRESS and REVERT_RECONCILING. `outcome` gives the result line and the lines of the status area. `text` replaces REVERT_PROGRESS (feature 012 forward and reset runs). */
async function trackRevertRun(staging: Staging, ended: (operation: "runWorkbench", response: BridgeResponse) => void, repositoryId: string, token: string, label: string, outcome: (response: BridgeResponse) => { text: string; lines: string[] } | undefined, text: string | null = null) {
  const report = (op: StatusOperation) => {
    const counters = op.progress?.phase === "revert-files" ? op.progress.counters : {};
    const running =
      op.progress?.state === "reconciling" ? { running: REVERT_RECONCILING } : text !== null ? { running: text } : counters.fileIndex === undefined || counters.fileCount === undefined ? {} : { running: REVERT_PROGRESS(counters.fileIndex, counters.fileCount) };
    const result = op.response === null ? undefined : outcome(op.response);
    staging.onOperation({ ...op, texts: [label, "Reverting", label], ...running, ...(result === undefined ? {} : { outcome: result.text, ...(result.lines.length === 0 ? {} : { lines: result.lines, opens: true }) }) });
  };
  const response = await trackOperation("runWorkbench", undefined, (onProgress) => staging.runRevert({ repositoryId }, { workbenchToken: token, start: true }, onProgress), report);
  ended("runWorkbench", response);
  return response;
}
/** Plan D19 "Rows": the selected row with only local edits while the Changes list shows it and no status entry is selected, else null. */
function shownExtra(submodules: SubmodulePane | undefined, state: RequestState) {
  if (submodules === undefined || submodules.extra === null || state.selection !== null) return null;
  return extraEntries(workOf(submodules.work), state.entries).find((e) => e.pathBytes === submodules.extra) ?? null;
}
// Feature 005 spec FR-069: a gitlink row of the Changes or Staged list. A Conflicted row keeps the resolve view.
const isSubmoduleRow = (entry: ChangeEntry | null): entry is ChangeEntry => entry !== null && entry.category !== "conflicted" && entry.submodule?.startsWith("S") === true;

/** The T133 changes pane on the T132 request state, with the T202 file controls in its stage bar. */
export function ChangesPaneMount({ state, requests, profile, density, textScale, menuOpen, modalOpen, onStatus, staging, workbench, onTrustReads, filesFilterRef, commitActions, submodules, fileTools, onListHeading }: WorkbenchPaneProps) {
  const workspace = state.workspace;
  const key = state.repository?.worktreeKey ?? "";
  const view = useSyncExternalStore(
    (listener) => workbench?.subscribe(listener) ?? (() => {}),
    () => workbench?.commitView(key) ?? null,
  );
  const failureCode = state.readFailure === null ? null : responseCode(state.readFailure);
  // Contract §7: the read gate gives TRUST_REQUIRED or TRUST_CHANGED before any status read.
  const failure =
    failureCode === null ? null : needsTrust(state.readFailure!) && onTrustReads !== undefined ? (
      <ReadsTrustNotice onTrust={onTrustReads} />
    ) : (
      <ErrorState code={failureCode} result={state.readFailure!.result} onRefresh={requests.refresh} />
    );
  if (workspace === null) return failure ?? <Loading hasContent={false} refreshing={false} />;
  const extra = shownExtra(submodules, state);
  const selection = extra !== null ? { entryId: `${EXTRA_ID}${extra.pathBytes}`, comparisonId: null } : state.selection === null ? null : { entryId: state.selection.entryId, comparisonId: state.capability?.comparisonId ?? null };
  // Plan D19 "Rows": a row with only local edits has no status entry, so its selection stays in the Workbench and sends no comparison read.
  const onSelect = (entryId: string) => {
    if (!entryId.startsWith(EXTRA_ID)) {
      submodules?.selectExtra(null);
      return requests.selectEntry(entryId);
    }
    requests.clearSelection();
    submodules?.selectExtra(entryId.slice(EXTRA_ID.length));
  };
  const shown = shownComparison(state, staging);
  const fileProps = (s: Staging, comparison: ComparisonResult, category: ChangeEntry["category"]) => ({
    bridge: s.bridge,
    target: shown.target,
    comparison,
    category,
    entry: shown.entry ?? undefined,
    preview: submodules?.current,
    blocked: s.blocked,
    trust: s.trust,
    eligibility: s.eligibility,
    onRefresh: (response: BridgeResponse) => s.onEnded("applyFile", response),
    onFailed: (response: BridgeResponse) => s.onFileFailed(`${category}:${shown.entry!.pathBytes}`, response),
    onOperation: s.onOperation,
  });
  // The Space key acts only on the shown comparison that the pane names. Without a `Comparison`, no file-action decision exists.
  const onFileAction = async (action: FileAction): Promise<FileActionResult> => {
    const label = action.direction === "unstage" ? "Unstage file" : action.direction === "resolve" ? "Mark resolved" : "Stage file";
    if (staging !== undefined && shown.entry !== null && shown.comparison?.comparisonId === action.comparisonId) return runFileAction(fileProps(staging, shown.comparison, shown.entry.category));
    return { state: "refused", text: `${label} is unavailable: ${noDecisionText(state)}` };
  };
  const controls = staging !== undefined && shown.entry !== null && shown.comparison !== null ? fileProps(staging, shown.comparison, shown.entry.category) : null;
  // Feature 004 plan.md D8 and D15: the multi-file, ignore, and reveal actions bind the shown read.
  const running = staging?.blocked === "busy" || staging?.blocked === "running";
  const conflicts = state.entries.filter((e) => e.category === "conflicted").length;
  const repository = state.repository === null ? null : { repositoryId: state.repository.repositoryId, repositoryGeneration: workspace.generation };
  const files =
    staging === undefined || workbench === undefined || workbench === null
      ? undefined
      : {
          actions: fileActions({
            bridge: staging.bridge,
            target: state.repository === null ? null : { repositoryId: state.repository.repositoryId, repositoryGeneration: workspace.generation },
            snapshotId: workspace.snapshotId,
            entries: state.entries,
            onOperation: staging.onOperation,
            ended: workbench.ended,
            onStatus,
          }),
          reason: running ? RUNNING_REASON : staging.blocked !== null ? BLOCKED_TEXT[staging.blocked] : null,
          running,
          quiet: staging.blocked === "operation",
          cut: workspace.cut === "untracked",
          // Feature 005 plan.md D6: the 004 common refusals, then the 001 blocks of the shown read.
          deleteBlock: deleteBlock(workspace.operationState, conflicts) ?? (staging.blocked !== null && staging.blocked !== "operation" && staging.blocked !== "conflicted" ? BLOCKED_TEXT[staging.blocked] : null),
          wsl: workspace.location.kind === "wsl",
          snapshotId: workspace.snapshotId,
          unborn: workspace.head.state === "unborn",
          // Feature 008 contract Δ3 `revert-files`: the review binds the shown read.
          revert: {
            review: async (entryIds: string[], label: string) => {
              if (repository === null) return null;
              onStatus(null);
              const payload = { action: "revert-files" as const, snapshotId: workspace.snapshotId, entryIds };
              const response = await trackRevertReview(staging, label, entryIds.length, (onProgress) => staging.bridge.reviewWorkbench(repository, payload, onProgress), revertFilesRefusal);
              const result = response.result as { action?: unknown; workbenchToken?: unknown; plan?: RevertFilesPlan } | undefined;
              return response.state === "succeeded" && result?.action === "revert-files" && typeof result.workbenchToken === "string" && result.plan !== undefined ? { token: result.workbenchToken, plan: result.plan } : null;
            },
            // Contract Δ3 `revert-unstaged`: the service takes the entries from the snapshot.
            reviewUnstaged: async (label: string, count: number) => {
              if (repository === null) return null;
              onStatus(null);
              const payload = { action: "revert-unstaged" as const, snapshotId: workspace.snapshotId };
              const response = await trackRevertReview(staging, label, count, (onProgress) => staging.bridge.reviewWorkbench(repository, payload, onProgress), revertUnstagedRefusal);
              const result = response.result as { action?: unknown; workbenchToken?: unknown; plan?: RevertUnstagedPlan } | undefined;
              return response.state === "succeeded" && result?.action === "revert-unstaged" && typeof result.workbenchToken === "string" && result.plan !== undefined ? { token: result.workbenchToken, plan: result.plan } : null;
            },
            run: async (token: string, label: string, entryIds: string[], unstaged: boolean) => {
              if (repository === null) return false;
              const byId = new Map(state.entries.map((e) => [e.entryId, e]));
              const response = await trackRevertRun(staging, workbench.ended, repository.repositoryId, token, label, (r) => revertFilesOutcome(r, byId, entryIds, unstaged));
              return response.state === "succeeded";
            },
          },
          ...(fileTools === undefined || repository === null
            ? {}
            : {
                onDifftool: (entryIds: string[], list: "unstaged" | "staged") => fileTools.difftool({ repositoryId: repository.repositoryId, source: { snapshotId: workspace.snapshotId, entryIds, list } }),
                onOpenFile: (entryId: string, verb: "open" | "openWith" | "edit") => fileTools.open({ repositoryId: repository.repositoryId, source: { entryId }, version: "working", verb }, COMMIT_OPEN_LABEL[verb]),
              }),
          ...(commitActions === undefined
            ? {}
            : {
                onIgnore: (target: IgnoreTarget, line: string) => commitActions.ignore.open(target, line),
                onBlame: commitActions.onBlame,
                onOpenSubmodule: commitActions.onOpenSubmodule,
                submoduleReason: commitActions.submoduleReason,
              }),
        };
  return (
    <div className="flex h-full min-h-0 flex-col">
      {failure}
      <LimitedOutput completeness={workspace.completeness} />
      <ChangesList
        entries={state.entries}
        selection={selection}
        onSelect={onSelect}
        onClearSelection={() => {
          submodules?.selectExtra(null);
          requests.clearSelection();
        }}
        filterRef={filesFilterRef}
        onFileAction={onFileAction}
        onReason={staging?.onPaneReason}
        onStatus={onStatus}
        menuOpen={menuOpen}
        modalOpen={modalOpen}
        fileActionRunning={staging?.blocked === "busy"}
        operationRunning={staging?.blocked === "busy" || staging?.blocked === "running"}
        toolbarSuccess={staging?.toolbarSuccess ?? null}
        complete={workspace.completeness.state === "complete"}
        sideBySide={profile !== "wide"}
        onListHeading={onListHeading}
        rowHeight={densityMetrics(density, textScale).row}
        layout={view?.layout}
        onLayout={view === null ? undefined : (layout) => workbench.setCommitView(key, { layout })}
        untrackedOpen={view?.untrackedOpen}
        onUntrackedOpen={view === null ? undefined : (untrackedOpen) => workbench.setCommitView(key, { untrackedOpen })}
        files={files}
        submodules={submodules === undefined ? undefined : { work: workOf(submodules.work), change: changeOf(submodules.change) }}
        stageBar={
          staging === undefined ? undefined : controls === null ? (
            <FileControls idle={{ category: shown.entry?.category, reason: extra !== null ? STAGE_UNCHANGED : shown.entry === null ? NO_FILE : noDecisionText(state) }} onReason={staging.onFileReason} />
          ) : (
            <FileControls
              {...controls}
              // The reason line gets the text one render after the button. Before that, no element holds the ID.
              reasonId={staging.reasons.some((p) => p.id === staging.fileReasonId && p.text !== null) ? staging.fileReasonId : undefined}
              onReason={staging.onFileReason}
              onSuccess={() => staging.onToolbarSuccess(shown.entry!.entryId)}
            />
          )
        }
      />
    </div>
  );
}

// The Pierre worker pool. The Workbench mounts one keeper at the first diff of either view, because Pierre ends the pool when its last provider unmounts.
// The keeper sits outside the comparison view: a new parent above the view remounts it and drops its focus (T125).
const PatchPool = lazy(() => import("../changes/PatchPool"));

/** The T134 comparison view of the selected entry, with the T145 hunk controls in its heading. */
export function ComparisonViewMount({ state, requests, staging, workbench, onStatus, askTrust, submodules, fileTools, commitActions }: WorkbenchPaneProps) {
  const { entry, target, comparison } = shownComparison(state, staging);
  const response = entry !== null && state.comparison?.entryId === entry.entryId ? state.comparison : null;
  const file = entry === null ? null : `${entry.category}:${entry.pathBytes}`;
  const anchor = staging?.anchor?.file === file ? staging.anchor : null;
  // A refusal of a hunk's own button shows in the reason line of the hunk controls until the comparison changes.
  const [hunkNotice, setHunkNotice] = useState<{ comparisonId: string; text: string } | null>(null);
  const hunkNoticeId = useId();
  // Feature 008 plan.md D12: the reviewed plan of a revert, its token, and the control that opened the review.
  const [revert, setRevert] = useState<{ token: string; plan: RevertLinesPlan; label: string; opener: HTMLElement | null; snapshotId: string; patch: string; ordinal: number; clearLines?: () => void } | null>(null);
  // Data-model §10: only a new snapshot or a new patch closes the open confirmation. Each comparison read has a new comparisonId.
  if (revert !== null && (revert.snapshotId !== comparison?.snapshotId || revert.patch !== comparison.patch)) setRevert(null);
  // Spec FR-016: porcelain v2 gives a file with a worktree letter other than `.` an unstaged entry.
  const unstagedToo = entry?.category === "staged" && state.entries.some((e) => e.category === "unstaged" && e.pathBytes === entry.pathBytes);
  const reviewing = useRef(false);
  const reviewRevert = async ({ comparison, hunkId, lines, opener }: RevertRequest, lineState?: LineState) => {
    const ordinal = comparison.hunks.find((h) => h.hunkId === hunkId)?.ordinal;
    if (staging === undefined || entry === null || target === null || ordinal === undefined || reviewing.current) return;
    const label = actionName(lines === null ? REVERT_HUNK_LABEL : revertLinesLabel(lines.length));
    const payload = { action: "revert-lines" as const, snapshotId: comparison.snapshotId, comparisonId: comparison.comparisonId, hunkId, ...(lines === null ? {} : { lines }) };
    onStatus(null);
    reviewing.current = true;
    let response: BridgeResponse;
    try {
      response = await trackRevertReview(staging, label, 1, (onProgress) => staging.bridge.reviewWorkbench(target, payload, onProgress), (r) => [reviewRefusal(r, entry.path, lines !== null)]);
    } finally {
      reviewing.current = false;
    }
    const result = response.result as { action?: unknown; workbenchToken?: unknown; plan?: RevertLinesPlan } | undefined;
    if (response.state === "succeeded" && result?.action === "revert-lines" && typeof result.workbenchToken === "string" && result.plan !== undefined) setRevert({ token: result.workbenchToken, plan: result.plan, label, opener, snapshotId: comparison.snapshotId, patch: comparison.patch, ordinal, clearLines: lineState?.clear });
  };
  const runRevert = async () => {
    if (revert === null || staging === undefined || target === null) return;
    const { token, plan, label, patch, ordinal, clearLines } = revert;
    setRevert(null);
    const ended = (operation: "runWorkbench", response: BridgeResponse) => {
      // plan.md "Task flow and command placement": a successful revert anchors the next patch, as a hunk action does.
      // Data-model §14: a later patch with the same text must not bring the reverted line selection back.
      // Spec US4 scenario 4: a staged revert that published the index changed the patch too.
      const published = response.state === "failed-with-effects" && (response.result as { index?: unknown } | undefined)?.index === "published";
      if (response.state === "succeeded" || published) {
        clearLines?.();
        staging.onHunkSucceeded(file!, ordinal, patch);
      }
      workbench.ended(operation, response);
    };
    await trackRevertRun(staging, ended, target.repositoryId, token, label, (r) => {
      const text = revertLinesOutcome(r, plan);
      return text === undefined ? undefined : { text, lines: [] };
    });
  };
  const controls =
    staging === undefined || entry === null
      ? undefined
      : (comparison: ComparisonResult, displayFailed: boolean, lines?: LineState) => (
          <HunkControls
            key={comparison.comparisonId}
            bridge={staging.bridge}
            target={target}
            comparison={comparison}
            category={entry.category}
            selectedHunk={state.selectedHunk}
            // plan.md "Task flow and command placement": the surviving hunk with the same ordinal, or the last hunk when fewer remain.
            anchoredHunk={anchor !== null && anchor.patch !== comparison.patch ? (comparison.hunks[Math.min(anchor.ordinal, comparison.hunks.length - 1)]?.hunkId ?? null) : null}
            onSelectHunk={requests.selectHunk}
            blocked={staging.blocked}
            revertBlocked={staging.revertBlocked}
            trust={staging.trust}
            eligibility={staging.eligibility}
            displayFailed={displayFailed}
            reasons={[...staging.reasons, { id: hunkNoticeId, text: hunkNotice?.comparisonId === comparison.comparisonId ? hunkNotice.text : null }]}
            onOperation={staging.onOperation}
            onEnded={(response, ordinal) => {
              if (response.state === "succeeded") staging.onHunkSucceeded(file!, ordinal, comparison.patch);
              staging.onEnded("applyHunk", response);
            }}
            stepRef={staging.stepRef}
            lines={lines}
            onRevert={(request) => void reviewRevert(request, lines)}
            onRevertRefused={onStatus}
            unstagedToo={unstagedToo}
          />
        );
  // Spec FR-037: the Stage hunk or Unstage hunk button on each hunk.
  const hunkAction =
    staging === undefined || entry === null
      ? undefined
      : (comparison: ComparisonResult, displayFailed: boolean, index: number, lines: LineState) => (
          <HunkButton
            bridge={staging.bridge}
            target={target}
            comparison={comparison}
            category={entry.category}
            selectedHunk={state.selectedHunk}
            anchoredHunk={null}
            onSelectHunk={requests.selectHunk}
            blocked={staging.blocked}
            revertBlocked={staging.revertBlocked}
            trust={staging.trust}
            eligibility={staging.eligibility}
            displayFailed={displayFailed}
            onOperation={staging.onOperation}
            onEnded={(response, ordinal) => {
              if (response.state === "succeeded") staging.onHunkSucceeded(file!, ordinal, comparison.patch);
              setHunkNotice(response.code === "STALE_SELECTION" ? { comparisonId: comparison.comparisonId, text: STALE_TEXT } : null);
              staging.onEnded("applyHunk", response);
            }}
            index={index}
            lines={lines}
            onRevert={(request) => void reviewRevert(request, lines)}
            unstagedToo={unstagedToo}
          />
        );
  const failed = staging?.fileFailure?.file === file ? staging.fileFailure.response : null;
  const diff = (
    <Comparison
      entry={entry}
      response={response}
      selectedHunk={state.selectedHunk}
      onRefresh={requests.refresh}
      onLinesDropped={() => requests.selectHunk(null)}
      controls={controls}
      hunkAction={hunkAction}
      anchor={anchor}
      blameLineRef={commitActions?.blameLine}
      notice={failed === null ? undefined : <FileFailure response={failed} />}
    />
  );
  // Feature 005 plan.md D19: the preview replaces the diff of a submodule row and the limitation text.
  const snapshotId = state.workspace?.snapshotId;
  const extra = shownExtra(submodules, state);
  const work = submodules === undefined ? undefined : { read: submodules.work, snapshotId };
  // The preview has no comparison heading, so it holds the reason line of the stage controls.
  // The line keeps its height without a reason, so the list below it does not move (as in the hunk controls).
  const reasonLine = staging === undefined ? undefined : <ReasonLine parts={staging.reasons} />;
  // Spec FR-074: only a gitlink of the index has a Working tree row. A staged gitlink deletion has none.
  // Feature 004 plan.md D15 "P2 regions": the resolve view replaces the diff of a selected Conflicted entry.
  const view =
    extra !== null ? (
      <SubmodulePreview path={extra.path} pathBytes={extra.pathBytes} change={null} work={work} reader={submodules!.reader} reasonLine={reasonLine} />
    ) : submodules !== undefined && isSubmoduleRow(entry) ? (
      <SubmodulePreview path={entry.path} pathBytes={entry.pathBytes} change={submodules.change ?? "pending"} work={indexGitlink(entry) ? work : undefined} reader={submodules.reader} reasonLine={reasonLine} />
    ) : entry?.category === "conflicted" && staging !== undefined && state.workspace !== null ? (
      <ResolveView
        entry={entry}
        snapshotId={state.workspace.snapshotId}
        comparison={comparison}
        bridge={staging.bridge}
        target={staging.target}
        liveTarget={requests.target}
        blocked={staging.blocked}
        trust={staging.trust}
        eligibility={staging.eligibility}
        askTrust={askTrust}
        onOperation={staging.onOperation}
        onEnded={(response) => workbench.ended("runWorkbench", response)}
        onFileEnded={(response) => staging.onEnded("applyFile", response)}
        onStatus={onStatus}
        onOpenSettings={() => workbench.setView(state.repository?.worktreeKey ?? "", "settings", { page: "Editor and tools" })}
        // The Mark resolved item states the file-action decision visibly. The file part stays hidden, as the description of the stage bar button.
        reasonLine={<ReasonLine parts={staging.reasons.map((p) => (p.id === staging.fileReasonId ? { ...p, quiet: true } : p))} />}
      />
    ) : (
      diff
    );
  // Feature 013 plan.md D11: F3 in the comparison body opens the diff tool for the shown entry. A held key starts one tool.
  const onDiffKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (fileTools === undefined || entry === null || state.workspace === null || state.repository === null || isEditable(target) || target.closest('[data-slot="diff-body"]') === null) return;
    if (scopedAction(event.nativeEvent, "diff") !== "difftool") return;
    event.preventDefault();
    if (event.repeat) return;
    const list = entry.category === "staged" ? "staged" : "unstaged";
    const why = commitDifftoolReason(entry, list);
    if (why !== null) return onStatus(why);
    fileTools.difftool({ repositoryId: state.repository.repositoryId, source: { snapshotId: state.workspace.snapshotId, entryIds: [entry.entryId], list } });
  };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1" data-file-tools={fileTools === undefined ? undefined : ""} onKeyDown={onDiffKey}>
        {view}
      </div>
      {revert === null ? null : (
        <RevertConfirm plan={revert.plan} onConfirm={() => void runRevert()} onCancel={() => setRevert(null)} finalFocus={() => (revert.opener?.isConnected ? revert.opener : null)} />
      )}
    </div>
  );
}

/** The feature 002 history list with the Working directory and Index rows (plan.md D6). */
export function HistoryViewMount({ state, history, density, textScale, onSelectRow, onActivateRow, filterRef, tracking, branches, onTagLabel, commitMenu, submodules, marked = null, stashShown }: WorkbenchPaneProps) {
  // Plan D19 "Rows": the Working directory count adds the rows with only local edits.
  const complete = state.workspace?.completeness.state === "complete" ? state.entries : null;
  const work = workOf(submodules?.work ?? null);
  const entries = useMemo(() => {
    const extras = complete === null ? [] : extraEntries(work, complete);
    return complete === null || extras.length === 0 ? complete : [...complete, ...extras];
  }, [complete, work]);
  const onScope = useLatest((scope: Parameters<HistoryListProps["onScope"]>[0]) => void history.setScope(scope));
  const onLabelMenu = useLatest((...[label, commit, action, anchor, byKey]: Parameters<NonNullable<HistoryListProps["onLabelMenu"]>>) =>
    label.kind === "tag" ? onTagLabel?.(label, commit, action, anchor, byKey) : branches?.onRef(label.kind as "branch" | "remote", label.name, "menu", anchor, byKey),
  );
  const onCreateBranch = useLatest((oid: string, anchor: HTMLElement) => branches?.create(oid, anchor));
  const onCommitMenu = useLatest((oid: string, anchor: HTMLElement, byKey: boolean, parents: readonly string[], pointerX?: number) => commitMenu?.openMenu(oid, anchor, byKey, parents, pointerX));
  return (
    <HistoryListMemo
      unread={state.readFailure !== null && needsTrust(state.readFailure) ? READS_TRUST_TEXT : null}
      view={history}
      entries={entries}
      density={density}
      textScale={textScale}
      onSelect={onSelectRow}
      onActivate={onActivateRow}
      onScope={onScope}
      filterRef={filterRef}
      tracking={tracking}
      onLabelMenu={branches === undefined ? undefined : onLabelMenu}
      onCreateBranch={branches === undefined ? undefined : onCreateBranch}
      onCommitMenu={commitMenu === undefined ? undefined : onCommitMenu}
      bar={HISTORY_BAR}
      marked={marked}
      stashShown={stashShown}
    />
  );
}
// A running operation renders the Workbench. These regions read no operation state, so they render only on their own prop changes (spec SC-009).
const HistoryListMemo = memo(HistoryList);
const ReferencesSidebarMemo = memo(ReferencesSidebar);
const IgnoreEditorMemo = memo(IgnoreEditor);
// The sidebar groups after the references read operation state. A context feeds them, so the memo sidebar can skip its render.
const SidebarAfter = createContext<ReactNode>(null);
const SidebarAfterSlot = () => useContext(SidebarAfter);
const SIDEBAR_AFTER = <SidebarAfterSlot />;
// Feature 024 plan.md D6: the bisect bar reads operation state. A context feeds it, so the memo history list can skip its render.
const HistoryBar = createContext<ReactNode>(null);
const HistoryBarSlot = () => useContext(HistoryBar);
const HISTORY_BAR = <HistoryBarSlot />;

/** A callback with a fixed identity that calls the newest `run`. Call it only from events and effects. */
function useLatest<A extends unknown[], R>(run: (...args: A) => R): (...args: A) => R {
  const latest = useRef(run);
  latest.current = run;
  const [stable] = useState(() => (...args: A) => latest.current(...args));
  return stable;
}

/** plan.md "Status area": the Git version at the right end of the status bar, outside every live region, and the "Unqualified platform" label when it applies. */
export function GitSegment({ version, distro, scope }: { version: string; distro: string | null; scope: Environment["platformScope"] | undefined }) {
  return (
    <span data-slot="git-version" className="flex shrink-0 items-center gap-2 text-muted-text">
      {distro === null ? `Git ${version}` : `Git ${version} (WSL: ${distro})`}
      {scope === "other" ? <span className="badge border-control-border">Unqualified platform</span> : null}
    </span>
  );
}


/** The docked panel of a history row. */
const panelOf = (selected: string | null): Panel | null => (selected === null ? null : selected === WORKING_ROW || selected === INDEX_ROW ? "commit" : "details");

// plan.md "Keyboard and focus", Pane navigation: each section element carries its name.
const SECTION_SELECTOR = "[data-section]";
const TABBABLE = 'input:not([disabled]), button:not([disabled], [aria-disabled="true"]), textarea, [tabindex="0"]:not([disabled], [aria-disabled="true"]), [role="option"][tabindex="0"]';
// Plan D15 "F6 order per view": the Tab-stop row of a file list.
const FILE_TAB_STOP = '[data-file-tree] [role="treeitem"][tabindex="0"]';

// The About dialog and the notices load on first open (plan.md "Startup chunk budget").
const AboutMount = lazy(() => import("../about/AboutMount"));
const ShortcutsDialog = lazy(() => import("../about/ShortcutsDialog"));
// The Settings view and its pages load on first open (plan.md "Startup chunk budget").
const SettingsView = lazy(() => import("../settings/SettingsView").then((m) => ({ default: m.SettingsView })));

// plan.md "Required visible states", About failed. `NOTICES_MISSING` comes from `AboutMount`. Any other failure, such as a chunk that did not load, is `LOAD_FAILED`.

/** Shows the load failure of a Help dialog in a dialog, so the window never goes blank. */
class HelpBoundary extends Component<{ name: string; onClose(): void; children: ReactNode }, { code: string | null }> {
  state = { code: null as string | null };
  static getDerivedStateFromError(error: unknown) {
    return { code: (error as { code?: unknown } | null)?.code === "NOTICES_MISSING" ? "NOTICES_MISSING" : "LOAD_FAILED" };
  }
  render() {
    if (this.state.code === null) return this.props.children;
    return (
      <Dialog open onOpenChange={(open) => !open && this.props.onClose()}>
        <DialogContent showCloseButton={false} className="flex flex-col gap-2">
          <DialogTitle>{this.props.name}</DialogTitle>
          <p role="alert">
            {codeText(`${this.props.name} did not load: `, this.state.code)}
          </p>
          <Button variant="outline" className="self-end" onClick={this.props.onClose}>
            Close
          </Button>
        </DialogContent>
      </Dialog>
    );
  }
}

export function Workbench({ bridge: shell, ChangesPane, ComparisonView, HistoryView, environment: given = null, restored, restoreProgress, session = 0, onSelectGit, gitSaveFailed: startGitUnsaved = false, onEnvironment, textScale = 1, drafts: givenDrafts, spelling: givenSpelling, clock, backgroundFetch = null }: WorkbenchProps) {
  // plan.md "Required visible states", Recovery statement: the statement stays until the next `refresh: true` read or another repository.
  const [recovery, setRecovery] = useState<{ repositoryId: string; statement: RecoveryStatement } | null>(null);
  // Contract §11 "Distro start": a registration, restore, or marker dismissal in phase `wsl-starting`, until its response. No event marks the probe end.
  // Contract §11 defines Cancel only for a registration or restore, so a dismissal start has no Cancel.
  const [starting, setStarting] = useState<{ distro: string; operationId: string; cancelable: boolean } | null>(null);
  // The operation that the WslStarting Cancel canceled.
  const canceledStart = useRef<string | null>(null);
  const onStart: OnProgress = (event) => {
    if (event.phase === "wsl-starting" && event.distro !== undefined) setStarting({ distro: event.distro, operationId: event.operationId, cancelable: true });
  };
  const endStart = (response: BridgeResponse) => {
    setStarting((current) => (current !== null && current.operationId === response.operationId ? null : current));
    if (response.state === "canceled" && response.operationId !== undefined && response.operationId === canceledStart.current) setNotice(WSL_START_CANCELED_TEXT);
    return response;
  };
  // Feature 026 plan.md D5: the File tree target of a selected commit match. The store calls it.
  const commitMatch = useRef<(oid: string, ref: MatchRef) => void>(() => {});
  const [{ bridge, requests, historyView, store, inspection, stashInspections, ignore, commitTree, fileSearch, actionBridge }] = useState(() => {
    // Every `runWorkbench` of the window goes through `Requests.run`, which holds the change polls (001 contract §11).
    // A prototype keeps every other method, also of a Proxy bridge, where a spread copies none.
    const bridge: WorkbenchBridge = Object.assign(Object.create(shell) as WorkbenchBridge, {
      runWorkbench: ((target, payload, onProgress) => requests.run((report) => shell.runWorkbench(target, payload, report), onProgress)) as WorkbenchBridge["runWorkbench"],
    });
    // The two stores refer to each other: the requests open the view, and the view's `openHistory` counts as a workspace read.
    let view: HistoryStore | null = null;
    const requests = createRequests({
      clock,
      history: { open: () => void view!.open(view!.getState().scope, false), refresh: () => void view!.refresh(), openedSeq: () => view!.getState().openedSeq },
      bridge: {
        restoreWorkspace: () => bridge.restoreWorkspace(onStart).then(endStart),
        readEntries: (target, payload) => bridge.readEntries(target, payload),
        readRefs: (target) => bridge.readRefs(target),
        readStashes: (target) => bridge.readStashes(target),
        readBisect: (target) => bridge.readBisect(target),
        readComparison: (target, payload) => bridge.readComparison(target, payload),
        cancel: (payload) => bridge.cancel(payload),
        // Contract §3: only a `refresh: true` read carries `recovery`.
        readWorkspace: (target, payload, onProgress) =>
          bridge.readWorkspace(target, payload, onProgress).then((response) => {
            const statement = (response.result as Partial<WorkspaceSnapshot> | undefined)?.recovery;
            // An answer for an earlier repository must not remove the row of the open one: the service states a recovery only once.
            if (payload.refresh && target.repositoryId === requests.target()?.repositoryId) setRecovery(statement === undefined ? null : { repositoryId: target.repositoryId, statement });
            return response;
          }),
      },
    });
    view = createHistoryView(
      {
        openHistory: (target, payload, onProgress) => requests.track(bridge.openHistory(target, payload, onProgress)),
        loadHistory: (target, payload, onProgress) => bridge.loadHistory(target, payload, onProgress),
        readHistoryRows: (target, payload, onProgress) => bridge.readHistoryRows(target, payload, onProgress),
        searchHistory: (target, payload, onProgress) => bridge.searchHistory(target, payload, onProgress),
        closeHistory: (target, payload, onProgress) => bridge.closeHistory(target, payload, onProgress),
        resolveRevision: (target, payload, onProgress) => bridge.resolveRevision(target, payload, onProgress),
        findHistoryRow: (target, payload, onProgress) => bridge.findHistoryRow(target, payload, onProgress),
        cancel: (payload) => bridge.cancel(payload),
      },
      // The view opens only while a repository is open (`createRequests` `history.open`).
      () => requests.target()!,
      undefined,
      requests.readsSettled,
    );
    const store = createWorkbench({
      bridge: { readBranches: (target, onProgress) => requests.review(target, (t) => bridge.readBranches(t, onProgress)), listRemotes: (target, onProgress) => bridge.listRemotes(target, onProgress) },
      target: requests.target,
      mutationEnded: requests.mutationEnded,
      refreshHistory: () => void view!.refresh(),
    });
    // Feature 005 plan.md D15 "State": the commit changes, the selected file, the parent index, and the blame.
    const newInspection = (ended?: (viewId: string) => boolean, listAgain?: () => void) =>
      createInspection(
        {
          readCommitChanges: (target, payload, onProgress) => bridge.readCommitChanges(target, payload, onProgress),
          readCommitFile: (target, payload, onProgress) => bridge.readCommitFile(target, payload, onProgress),
          readBlame: (target, payload, onProgress) => bridge.readBlame(target, payload, onProgress),
          readCompareChanges: (target, payload, onProgress) => bridge.readCompareChanges(target, payload, onProgress),
          cancel: (payload) => bridge.cancel(payload),
        },
        () => requests.target()!,
        requests.readsSettled,
        ended,
        listAgain,
      );
    const inspection = newInspection((viewId) => {
      const now = view.getState();
      return now.openFailure === null && now.view?.viewId !== viewId;
    }, () => void view.placeAgain());
    // Feature 015 data-model §10: one inspection per stash view.
    const stashInspections = { working: newInspection(), staged: newInspection(), untracked: newInspection() };
    // Feature 005 plan.md D15 "State": the ignore editor of the Commit view.
    const ignore = createIgnoreEditor({
      bridge: {
        readIgnoreFile: (target, payload, onProgress) => bridge.readIgnoreFile(target, payload, onProgress),
        previewIgnore: (target, payload, onProgress) => bridge.previewIgnore(target, payload, onProgress),
        reviewWorkbench: (target, payload, onProgress) => bridge.reviewWorkbench(target, payload, onProgress),
        runWorkbench: (target, payload, onProgress) => bridge.runWorkbench(target, payload, onProgress),
        cancel: (payload) => bridge.cancel(payload),
      },
      target: requests.target,
      snapshotId: () => requests.state().workspace?.snapshotId ?? null,
      onOperation: (op) => reportOperation.current(op),
      ended: (response) => store.ended("runWorkbench", response),
    });
    // Feature 014 plan.md D5: the File tree of the selected commit.
    const commitTree = createCommitTree(
      {
        readTree: (target, payload, onProgress) => bridge.readTree(target, payload, onProgress),
        readTreeFile: (target, payload, onProgress) => bridge.readTreeFile(target, payload, onProgress),
        cancel: (payload) => bridge.cancel(payload),
      },
      () => requests.target()!,
      requests.readsSettled,
    );
    // Feature 026 data-model §7: the search view of the open repository.
    const fileSearch = createFileSearch(
      {
        searchFiles: (target, payload, onProgress) => bridge.searchFiles(target, payload, onProgress),
        readWorkingFile: (target, payload, onProgress) => bridge.readWorkingFile(target, payload, onProgress),
        cancel: (payload) => bridge.cancel(payload),
      },
      () => requests.target()!,
      requests.readsSettled,
      () => view.getState().view?.viewId ?? null,
      (oid, ref) => commitMatch.current(oid, ref),
    );
    // The repository-level action surfaces get this bridge. Its reviews, and the reads that no new generation starts again, go through `Requests.review` (003 plan.md D12, contract §9).
    const actionBridge: WorkbenchBridge = Object.assign(Object.create(bridge) as WorkbenchBridge, {
      reviewWorkbench: ((target, payload, onProgress) => requests.review(target, (t) => bridge.reviewWorkbench(t, payload, onProgress))) as WorkbenchBridge["reviewWorkbench"],
      reviewSync: ((target, payload, onProgress) => requests.review(target, (t) => bridge.reviewSync(t, payload, onProgress))) as WorkbenchBridge["reviewSync"],
      readWorktrees: ((target, onProgress) => requests.review(target, (t) => bridge.readWorktrees(t, onProgress))) as WorkbenchBridge["readWorktrees"],
      readCommitIdentity: ((target, onProgress) => requests.review(target, (t) => bridge.readCommitIdentity(t, onProgress))) as WorkbenchBridge["readCommitIdentity"],
      readCommitTemplate: ((target, payload, onProgress) => requests.review(target, (t) => bridge.readCommitTemplate(t, payload, onProgress))) as WorkbenchBridge["readCommitTemplate"],
    });
    return { bridge, requests, historyView: view, store, inspection, stashInspections, ignore, commitTree, fileSearch, actionBridge };
  });
  const reportOperation = useRef<(op: StatusOperation) => void>(() => {});
  // The latest environment: the given one, or a later read after a dismissal or a `service-session` event.
  const [environment, setEnvironment] = useState(given);
  useEffect(() => setEnvironment(given), [given]);
  async function readEnvironment() {
    const response = await bridge.getEnvironment();
    if (response.state === "succeeded") setEnvironment(response.result as Environment);
    onEnvironment?.(response);
  }
  // Contract §6 "Dismissal": the outcome stays unknown, and the next environment read shows the remaining markers.
  // The start state of a dismissal ends with the response of that dismissal.
  async function dismissMarker(markerId: string) {
    let operationId: string | null = null;
    await bridge.dismissRecoveryMarker({ markerId }, (event) => {
      if (event.phase !== "wsl-starting" || event.distro === undefined) return;
      operationId = event.operationId;
      setStarting({ distro: event.distro, operationId, cancelable: false });
    });
    setStarting((current) => (current !== null && current.operationId === operationId ? null : current));
    await readEnvironment();
  }
  const state = useSyncExternalStore(requests.subscribe, requests.state, requests.state);
  // Each History row page makes a new state object. Only these values render the Workbench.
  const historySelected = useSyncExternalStore(historyView.subscribe, () => historyView.getState().selection !== null, () => historyView.getState().selection !== null);
  const openedSeq = useSyncExternalStore(historyView.subscribe, () => historyView.getState().openedSeq, () => historyView.getState().openedSeq);
  const historyOpened = useSyncExternalStore(historyView.subscribe, () => historyView.getState().view, () => historyView.getState().view);
  const historyScope = useSyncExternalStore(historyView.subscribe, () => historyView.getState().scope, () => historyView.getState().scope);
  // Feature 019 FR-040 and FR-051: a new view sets these values. Page arrivals keep them.
  const historyRefs = useSyncExternalStore(historyView.subscribe, () => historyView.getState().refs, () => historyView.getState().refs);
  const historyFirstParent = useSyncExternalStore(historyView.subscribe, () => historyView.getState().firstParent, () => historyView.getState().firstParent);
  // Feature 014: the array changes only when the path filter changes, so page arrivals skip this render.
  const historyPaths = useSyncExternalStore(historyView.subscribe, () => historyView.getState().filterPaths, () => historyView.getState().filterPaths);
  const historyWindowReady = useSyncExternalStore(historyView.subscribe, historyView.windowReady, historyView.windowReady);
  const blameOpen = useSyncExternalStore(inspection.subscribe, () => inspection.getState().blame !== null, () => inspection.getState().blame !== null);
  const historyPatchShown = () => {
    const file = inspection.getState().file;
    return file?.state === "loaded" && file.result.patch !== null;
  };
  const lineOid = useSyncExternalStore(inspection.subscribe, inspection.lineCommit, inspection.lineCommit);
  const searchOpen = useSyncExternalStore(fileSearch.subscribe, () => fileSearch.getState().open, () => fileSearch.getState().open);
  const workingFileShown = useSyncExternalStore(fileSearch.subscribe, () => fileSearch.getState().working !== null, () => fileSearch.getState().working !== null);
  // Feature 026 spec FR-003: the selected commit, or the working tree for the Working directory and Index rows.
  const selectedId = useSyncExternalStore(historyView.subscribe, () => historyView.getState().selection?.id ?? null, () => historyView.getState().selection?.id ?? null);
  const searchScope: SearchScope | null =
    selectedId === null || historyOpened === null ? null
    : selectedId === WORKING_ROW || selectedId === INDEX_ROW ? { kind: "workingTree" }
    : { kind: "commit", viewId: historyOpened.viewId, oid: selectedId };
  // @pierre/diffs 1.5.1 WorkerPoolContext.js: the providers share one worker pool, and the last provider that unmounts ends it.
  // From the first diff of either view on, one hidden provider keeps the pool for the session.
  const historyPatch = useSyncExternalStore(inspection.subscribe, historyPatchShown, historyPatchShown);
  const [keepPool, setKeepPool] = useState(false);
  if (!keepPool && (historyPatch || showsDiff(resultOf(state.comparison)))) setKeepPool(true);
  // Data-model §14: the view of each worktree for the window session. Without a repository, the empty key holds the view.
  const viewKey = state.repository?.worktreeKey ?? "";
  const repositoryId = state.repository?.repositoryId ?? null;
  // True for a callback of an earlier render after another repository opened. That repository shows none of its texts (001 plan.md "Closing").
  // A start without a repository and a service session, which has none for a moment, keep theirs.
  const leftRepository = (home = repositoryId) => {
    const now = requests.state().repository?.repositoryId;
    return home !== null && now !== undefined && now !== home;
  };
  const view: View = useSyncExternalStore(store.subscribe, () => store.view(viewKey), () => store.view(viewKey));
  const commitState = useSyncExternalStore(store.subscribe, () => store.commitView(viewKey), () => store.commitView(viewKey));
  const parents = useSyncExternalStore(store.subscribe, () => store.getState().parents, () => store.getState().parents);
  const remotes = useSyncExternalStore(store.subscribe, () => store.getState().remotes, () => store.getState().remotes);
  const remoteStart = useSyncExternalStore(store.subscribe, () => store.settingsStart(viewKey), () => store.settingsStart(viewKey));
  const settingsRequest = useSyncExternalStore(store.subscribe, () => store.settingsRequest(viewKey), () => store.settingsRequest(viewKey));
  const ignoreState = useSyncExternalStore(ignore.subscribe, ignore.getState, ignore.getState);
  // Feature 005 plan.md D19 and contract Δ3 `readSubmoduleWork`: a committed snapshot object is a complete `readWorkspace` result.
  const readWork = useLatest((t: { repositoryId: string; repositoryGeneration: number; snapshotId: string }, page: number = 0) => bridge.readSubmoduleWork({ repositoryId: t.repositoryId, repositoryGeneration: t.repositoryGeneration }, { snapshotId: t.snapshotId, page }));
  const submoduleWork: WorkRead | null = useSubmoduleWork(readWork, state.repository?.repositoryId ?? null, state.workspace);
  const [extraRow, setExtraRow] = useState<string | null>(null);
  // A status entry selection, such as Resolve conflicts or Back from Blame, ends the selection of a row with only local edits.
  useEffect(() => {
    if (state.selection !== null) setExtraRow(null);
  }, [state.selection]);
  const openSubmoduleLatest = useLatest((path: string) => openSubmodule(path));
  const submoduleReasonLatest = useLatest((pathBytes: string) => openSubmoduleReason(submoduleUpdate.rows, pathBytes, parents.length));
  const submoduleActiveLatest = useLatest((pathBytes: string) => submoduleUpdate.rows?.find((r) => r.pathBytes === pathBytes)?.active ?? null);
  const submoduleReader = useMemo<SubmoduleReader>(
    () => ({
      read: (source, onProgress) => {
        const { repository, workspace: shown } = requests.state();
        if (repository === null) return Promise.resolve({ requestId: crypto.randomUUID(), state: "rejected", code: "UNKNOWN_TARGET" } as BridgeResponse);
        return bridge.readSubmoduleChange({ repositoryId: repository.repositoryId, repositoryGeneration: shown?.generation ?? repository.generation }, { source }, onProgress);
      },
      cancel: (operationId) => void bridge.cancel({ operationId }),
      open: openSubmoduleLatest,
      reason: submoduleReasonLatest,
      active: submoduleActiveLatest,
    }),
    [bridge, requests],
  );
  const selectedSubmodule = useMemo(() => {
    const id = state.selection?.entryId;
    const found = id === undefined ? null : (state.entries.find((e) => e.entryId === id) ?? null);
    return isSubmoduleRow(found) ? found : null;
  }, [state.selection?.entryId, state.entries]);
  // The service runs one `readSubmoduleChange` per window, so only the shown view sends its source.
  const submoduleSource = selectedSubmodule === null || state.workspace === null || view !== "commit" ? null : { kind: "workspace" as const, snapshotId: state.workspace.snapshotId, entryId: selectedSubmodule.entryId };
  // Feature 005 plan.md D20 "Preview equality": another ID sends both reads again, one time per selected entry ID. An entry ID names one entry of one snapshot.
  const [retried, setRetried] = useState<string | null>(null);
  const retryKey = selectedSubmodule?.entryId ?? null;
  if (retried !== null && retried !== retryKey) setRetried(null);
  const { read: submoduleChange, fresh: submoduleFresh } = useSubmoduleChangeRead(submoduleReader, submoduleSource, selectedSubmodule === null ? null : `${selectedSubmodule.category}:${selectedSubmodule.pathBytes}`, retryKey !== null && retried === retryKey ? 1 : 0);
  const submoduleCurrent: ChangeRead | null = submoduleFresh ? submoduleChange : "pending";
  const gitlinkComparison = (() => {
    const shown = shownComparison(state, undefined).comparison;
    return shown !== null && shown.gitlink !== undefined && state.capability?.comparisonId === shown.comparisonId ? shown : null;
  })();
  const gitlinkStale = gitlinkComparison !== null && gitlinkReason(gitlinkComparison, submoduleCurrent) === "stale";
  useEffect(() => {
    if (!gitlinkStale || retryKey === null || retried === retryKey) return;
    setRetried(retryKey);
    requests.selectEntry(retryKey);
  }, [gitlinkStale, retryKey]);
  const filterRef = useRef<HTMLInputElement>(null);
  const filesFilterRef = useRef<HTMLInputElement>(null);
  // Feature 005 plan.md D15 keyboard map: Ctrl+F focuses Filter files while the focus is in Changed files or in the History diff.
  const historyFilesRef = useRef<HTMLInputElement>(null);
  // The details width and the Changed files width and layout stay while the blame view replaces the dock content.
  // Feature 013 data-model §10: the order and the layout stay like the other preferences.
  const [historyPanes, setHistoryPanes] = useState(() => {
    const { key, layout } = typeof localStorage === "undefined" ? { key: "path" as const, layout: "tree" as const } : readHistoryOrder(localStorage);
    return { details: DETAILS_WIDTH, ...HISTORY_PANES, order: key, layout };
  });
  const [detailsTab, setDetailsTab] = useState("commit");
  const [preferences, setPreferences] = useState(storedPreferences);
  const client = useClientSize();
  const profile: Profile = chooseProfile(client, textScale, preferences.density);
  const m = metrics(preferences.density, textScale);
  useFontChanges();
  // A drag shows its live sizes here and stores them once, at its end. plan.md "Dock region": one remembered height for each panel.
  const [dragPanes, setDragPanes] = useState<Partial<Panes>>({});
  const panes = { ...preferences.panes, ...dragPanes };
  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [switcherInstant, setSwitcherInstant] = useState(false);
  // A refused `chooseRepository` or `restoreWorkspace`. The workspace stays unchanged.
  const [refusal, setRefusal] = useState<BridgeResponse | null>(null);
  const [restoring, setRestoring] = useState(restored !== undefined);
  const [trust, setTrust] = useState<{ report: TrustReport } | null>(null);
  const [trustRead, setTrustRead] = useState(0);
  // Feature 004 spec FR-069 and FR-072: the action that Not now blocked. The registration asks no second time.
  const [declined, setDeclined] = useState<TrustAction | null>(null);
  const declinedNow = useRef(declined);
  declinedNow.current = declined;
  // A trust failure or a copy failure. It shows in the first live element of the status bar until the next notice or repository.
  const [notice, setNotice] = useState<ReactNode>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [gitUnsaved, setGitUnsaved] = useState(startGitUnsaved);
  const [paneStatus, showPaneStatus] = useState<{ text: string; conflicted?: string } | null>(null);
  // `conflicted` names the file of a text that asks for Mark resolved.
  const setPaneStatus = (text: string | null, conflicted?: string) => {
    if (!leftRepository()) showPaneStatus(text === null ? null : { text, conflicted });
  };
  // Feature 018 plan.md D5: the PROGRAM_MISSING text that offers "Terminal settings" while the pane status shows it.
  const [programMissing, setProgramMissing] = useState<string | null>(null);
  // Feature 013 SC-010 busy state (B1): a file tool request from its key to the clear point of plan.md D12 "Busy line".
  const [busyLine, setBusyLine] = useState<{ text: string } | null>(null);
  // Feature 013 data-model §10: the open diff tools of each running `openDifftool` by operation ID.
  const [difftools, setDifftools] = useState<Readonly<Record<string, number>>>({});
  // Feature 013 plan.md D7 and D12 note of 2026-12-11: the saves that run without the status operation.
  const [detachedSaves, setDetachedSaves] = useState(0);
  // The selected history row. A repository open clears it (FR-034), and a refresh keeps a commit while the new page holds it.
  const [row, setRow] = useState<{ repository: RequestState["repository"]; id: string | null; epoch: number }>({ repository: state.repository, id: null, epoch: 0 });
  // Feature 003 plan.md D12: the clone panel replaces the main area until it closes. The settings panel is the 004 Settings view (plan.md D15, O-7).
  const [mainPanel, setMainPanel] = useState<"clone" | null>(null);
  // Feature 004 plan.md D15 "Docked panel": the Merge or Rebase panel of one worktree. The WP12 branch menu calls `openIntegrate`.
  const [integrate, setIntegrate] = useState<{ key: string; request: IntegrateRequest; opener: Element | null } | null>(null);
  const openIntegrate = (request: IntegrateRequest, opener: Element | null) => {
    worktrees.closeAdd();
    submoduleManage.closeAdd();
    branches.closePanel();
    setStash(null);
    setCommandLog(null);
    setIntegrate({ key: viewKey, request, opener });
    rebase.yieldDock(() => setIntegrate(null));
  };
  // Feature 015 plan.md D10 and M4: the Stash panel of one worktree. `opened` remounts the panel, so each open starts cleared (FR-011).
  const [stash, setStash] = useState<{ key: string; opener: Element | null; opened: number; from: { view: View; before: View; page?: string }; request: number } | null>(null);
  const settingsPage = useRef<string | null>(null);
  const onSettingsPage = useCallback((page: string | null) => void (settingsPage.current = page), []);
  const openStash = (opener: Element | null) => {
    worktrees.closeAdd();
    submoduleManage.closeAdd();
    branches.closePanel();
    setIntegrate(null);
    setCommandLog(null);
    const kept = stash !== null && stash.key === viewKey && store.settingsRequest(viewKey) === stash.request ? stash.from : null;
    const from = kept ?? { ...store.place(viewKey), ...(view === "settings" && settingsPage.current !== null ? { page: settingsPage.current } : {}) };
    store.setView(viewKey, "history");
    setStash((s) => ({ key: viewKey, opener, opened: (s?.opened ?? 0) + 1, from, request: store.settingsRequest(viewKey) }));
    rebase.yieldDock(() => setStash(null));
  };
  const closeStash = () => {
    setStash(null);
    // An equal request count: the user chose no view since the panel opened.
    if (stash !== null && stash.from.view !== "history" && store.settingsRequest(stash.key) === stash.request) store.restoreView(stash.key, stash.from);
  };
  // Feature 018 plan.md D4: the session-wide Git command log takes the dock. It reads only while it is mounted.
  const [commandLog, setCommandLog] = useState<{ opener: Element | null } | null>(null);
  const openCommandLog = () => {
    worktrees.closeAdd();
    submoduleManage.closeAdd();
    branches.closePanel();
    setIntegrate(null);
    setStash(null);
    store.setView(viewKey, "history");
    setCommandLog({ opener: beforeMenu.current });
    rebase.yieldDock(() => setCommandLog(null));
  };
  // Feature 015 plan.md D3, D5, decisions gap 6: the last list stays after a failed read. A failure shows only while no list has loaded.
  const stashFailure = state.stashes === null ? state.stashesFailure : null;
  const stashList = useMemo<StashList | null>(() => state.stashes ?? (stashFailure === null ? null : { failure: stashFailure }), [state.stashes, stashFailure]);
  const stashViews: StashViews | null = state.stashes?.views ?? null;
  // Feature 015 FR-009 and U-2: the selected stash entry docks its details until a History row activation or another repository.
  // An OID can show more than once (data-model §2), so the selection keeps the OID and the position, as the Stashes group does.
  const [stashShown, setStashShown] = useState<{ repository: RequestState["repository"]; oid: string; position: number } | null>(null);
  // Feature 016 spec FR-032 and FR-033: the mark and the shown comparison belong to one repository view. Neither is stored.
  const [compareMark, setCompareMark] = useState<{ repository: RequestState["repository"]; oid: string } | null>(null);
  const compareMarked = compareMark !== null && compareMark.repository === state.repository ? compareMark.oid : null;
  const [comparison, setComparison] = useState<{ repository: RequestState["repository"]; request: CompareRequest } | null>(null);
  const compareShown = comparison !== null && comparison.repository === state.repository ? comparison.request : null;
  // The 026 working file and the 016 comparison share the details pane. Each one that opens closes the other.
  const workingWanted = searchOpen && workingFileShown;
  const [workingSeen, setWorkingSeen] = useState(workingWanted);
  if (workingSeen !== workingWanted) {
    setWorkingSeen(workingWanted);
    if (workingWanted) setComparison(null);
  }
  // The view menu and the repository menu call it.
  const openSettings = () => {
    menuTarget.current = '[data-view="settings"] h2';
    setMainPanel(null);
    store.setView(viewKey, "settings");
  };
  const openTool = async (operation: "openTerminal" | "openRepositoryFolder", target: { repositoryId: string }) => {
    setPaneStatus(null);
    const response = await bridge[operation](target);
    const refused = openToolText(operation, response);
    if (refused === null) return;
    setPaneStatus(refused);
    if (response.code === "PROGRAM_MISSING") setProgramMissing(refused);
  };
  // Feature 003 FR-034 and data-model §11: the `sync` with a kept connect target that the connect row offers, with its repository.
  const [connect, setConnect] = useState<{ repositoryId: string; operationId: string; name: string } | null>(null);
  // Feature 003 FR-004, FR-013, FR-040, and contract Δ8: the reads after each `sync` outcome. A new view keeps the selected commit and shows no refs-changed notice.
  const sync = useSync({
    bridge: actionBridge,
    askTrust,
    target: requests.target,
    repositoryId: state.repository?.repositoryId ?? null,
    worktreeKey: viewKey,
    headTarget: state.workspace === null ? undefined : state.workspace.head.state === "detached" ? null : state.workspace.head.target,
    headOid: state.workspace === null ? undefined : state.workspace.head.state === "unborn" ? null : state.workspace.head.oid,
    operationState: state.workspace?.operationState,
    rebaseBranch: state.workspace?.rebase?.branch,
    onOperation: (op) => {
      setOperation(op);
      const response = op.response;
      // Each of these ends with other conflicted files or with none. A refused one changes nothing.
      const ends = op.sync?.action === "abort" || op.sync?.action === "continue" || op.sync?.action === "skip";
      if (ends && response !== null && ["succeeded", "completed-with-effects", "failed-with-effects"].includes(response.state)) showPaneStatus((p) => (p?.conflicted === undefined ? p : null));
      const id = state.repository?.repositoryId;
      if (response === null) return setConnect(null);
      if (isObject(response.result) && response.result.connectTarget === true && op.sync !== undefined && response.operationId !== undefined && id !== undefined) {
        setConnect({ repositoryId: id, operationId: response.operationId, name: SYNC_NAMES[op.sync.action] });
      }
    },
    onRefused: (text) => setNotice(text),
    onEnded: (response) => {
      void historyView.refresh();
      onEnded("sync", response);
      readTracking();
    },
  });
  const pushNoticeShown = sync.notice !== null;
  const [aboutOpen, setAboutOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const modalOpen = sync.confirm !== null || sync.conflictConfirm !== null || sync.replaceConfirm !== null || aboutOpen || shortcutsOpen;
  const switcher = useRef<HTMLDivElement>(null);
  const menubar = useRef<HTMLDivElement>(null);
  const beforeMenu = useRef<HTMLElement | null>(null);
  // The control that the chosen menu item gives the focus, as a selector.
  const menuTarget = useRef<string | null>(null);
  const sections = useRef<HTMLDivElement>(null);
  const lastFocus = useRef(new Map<Section, HTMLElement>());
  const [drafts] = useState(() => givenDrafts ?? createDrafts(createDraftStore()));
  const [[spelling, ownsSpelling]] = useState<[Spelling, boolean]>(() => {
    if (givenSpelling !== undefined) return [givenSpelling, false];
    const store = createSpellingStore();
    return [{ store, engine: createSpellEngine(store, { bridge }) }, true];
  });
  // main.tsx mounts a new Workbench after an environment failure, so an engine that this one made ends its workers here.
  useEffect(() => (ownsSpelling ? () => spelling.engine.dispose() : undefined), [spelling, ownsSpelling]);
  // The latest mutation of this repository for the status region (T138). Another repository clears it.
  const [operation, showOperation] = useState<StatusOperation | null>(null);
  // The repository that was open at the start of each running operation. A caller can report through a later render.
  const operationHomes = useRef(new Map<string, string | null>());
  const [rebaseOutput, setRebaseOutput] = useState<StopOutput | null>(null);
  const setOperation = (op: StatusOperation) => {
    const homes = operationHomes.current;
    const home = homes.get(op.requestId) ?? repositoryId;
    if (op.response === null) homes.set(op.requestId, home);
    else homes.delete(op.requestId);
    if (leftRepository(home)) return;
    showOperation(op);
    // Feature 023 spec FR-042: each ended step of a rebase replaces the output of the last stop.
    if (op.response !== null && home !== null && endsStep(op.response.result)) setRebaseOutput(stopOutput(home, op.response.result));
  };
  reportOperation.current = setOperation;
  // A progress callback reads the shown operation here, not from the render that started the request.
  const shownOperation = useRef(operation);
  shownOperation.current = operation;
  // Git documents no exit status for a missing identity (contract §9), so a second read names what Git lacks.
  // Only the identity check gives a GIT_FAILED with `outputTail` and without `remedy`. After the handoff, a GIT_FAILED carries a remedy.
  // The HEAD commit at the start of the running commit. The service refuses a commit after a HEAD move, so a created commit has this one as its parent, and an own Amend replaces it.
  const commitFrom = useRef<string | null>(null);
  const onCommitOperation = (op: StatusOperation) => {
    setOperation(op);
    if (op.response === null && op.progress === null) {
      const head = requests.state().workspace?.head;
      commitFrom.current = head === undefined || head.state === "unborn" ? null : head.oid;
    }
    const result = op.response?.result as { outputTail?: unknown; remedy?: unknown } | undefined;
    const target = leftRepository() ? null : requests.target();
    // 002 FR-005: an own commit opens a new view, as a sync does. Contract §9: the other states state no effect. A review refusal reports no operation.
    if (target !== null && op.response !== null && ["succeeded", "completed-with-effects", "failed-with-effects", "unknown"].includes(op.response.state)) {
      const created = (op.response.result as { commitOid?: unknown } | undefined)?.commitOid;
      void historyView.refresh(commitFrom.current !== null && typeof created === "string" ? { from: commitFrom.current, to: created, amend: commitState.amend !== null } : undefined);
    }
    if (op.response?.state !== "failed" || op.response.code !== "GIT_FAILED" || result?.outputTail === undefined || result.remedy !== undefined || target === null) return;
    void requests.review(target, (t) => bridge.readCommitIdentity(t)).then((response) => {
      const identity = identityText(response);
      if (identity !== null) showOperation((shown) => (shown?.requestId === op.requestId ? { ...shown, identity } : shown));
    });
  };
  // Feature 003 data-model §1: the newest `readTracking` entries of the open repository.
  // `code` is the response code or state of a failed read, null after a success.
  const [tracking, setTracking] = useState<{ repositoryId: string; entries: TrackingEntry[] | null; failure: string | null } | null>(null);
  const trackingSeq = useRef(0);
  const [syncSettings, setSyncSettings] = useState<SyncSettingsState>({ action: null, reason: SETTINGS_LOADING });
  const [anchor, setAnchor] = useState<Staging["anchor"]>(null);
  // `quiet`: the text stays the hidden description of its control (spec FR-105).
  const [fileReason, setFileReason] = useState<{ text: string | null; quiet: boolean }>({ text: null, quiet: false });
  const [paneReason, setPaneReason] = useState<{ text: string | null; quiet: boolean }>({ text: null, quiet: false });
  const [toolbarSuccess, setToolbarSuccess] = useState<{ entryId: string } | null>(null);
  const [fileFailure, setFileFailure] = useState<Staging["fileFailure"]>(null);
  const fileReasonId = useId();
  const paneReasonId = useId();
  const helpTrigger = useRef<HTMLButtonElement>(null);
  const stepRef = useRef<((direction: "next" | "previous") => void) | null>(null);
  const messageField = useRef<HTMLTextAreaElement | null>(null);
  const commitButton = useRef<HTMLButtonElement | null>(null);
  const commitPanelRef = useRef<HTMLDivElement>(null);
  const comparisonPane = useRef<HTMLDivElement>(null);
  const statusRegion = useRef<StatusRegionHandle>(null);
  const bandRef = useRef<HTMLDivElement>(null);
  const noticeButton = useRef<HTMLButtonElement | null>(null);
  // React detaches a ref before it removes the node, so the focus test sees the button that leaves.
  const bandFocusLost = useRef(false);
  const [bindNoticeButton] = useState(() => (element: HTMLButtonElement) => {
    noticeButton.current = element;
    return () => {
      if (document.activeElement === element) bandFocusLost.current = true;
      noticeButton.current = null;
    };
  });
  // plan.md "Notice band": a band control that leaves with focus moves focus to the band heading.
  const [bindBandControl] = useState(() => (element: HTMLButtonElement) => () => {
    if (document.activeElement === element) bandFocusLost.current = true;
  });
  const repositoryTrigger = useRef<HTMLButtonElement>(null);
  const referencesSection = useRef<HTMLDivElement>(null);
  // The constrained references section starts collapsed. The toggle state lasts for the window session (001 plan.md "References sidebar").
  const [referencesShown, setReferencesShown] = useState(false);
  // Feature 004 plan D20 "Place": the slot of the "Keys in the tree" panel, outside the constrained profile only.
  const [hintsSlot, setHintsSlot] = useState<HTMLElement | null>(null);
  // Plan D20 "Keyboard": a switch across the constrained boundary removes content that can hold the focus. The value names the focus target.
  const focusLost = useRef<"toggle" | "references" | "details" | "history" | null>(null);
  // The profile of the last React commit. Only a change across the constrained boundary remounts the commit details content.
  const renderedProfile = useRef(profile);
  const commitDetailsBox = useRef<HTMLDivElement>(null);
  const wideReferences = useRef<HTMLDivElement>(null);
  const wideSplitter = useRef<HTMLDivElement>(null);
  const dockSplitter = useRef<HTMLDivElement>(null);
  const historySection = useRef<HTMLElement>(null);
  const referencesToggle = useRef<HTMLButtonElement>(null);
  // The opener of the submodule update. The Submodules group keeps the focused control.
  const reviewOpener = useRef<"notice" | "menu" | "group">("notice");
  // After an approval, `approvalRead` waits until the read that `trustApproved` starts ends with any result,
  // so the commit review names the snapshot after the approval (contract §3).
  const approvalRead = useRef<((approved: boolean) => void) | null>(null);
  const approving = useRef(false);
  // The approval resolves after the commit that follows the read end, so the tray reads the props of that render.
  const [approvalEnds, setApprovalEnds] = useState(0);
  useEffect(() => {
    approvalRead.current?.(true);
    approvalRead.current = null;
  }, [approvalEnds]);

  // An empty repository after Refresh selects no commit, so the dock shows its hint.
  const kept = row.repository === state.repository && historySelected ? row.id : null;
  // The row epoch whose details read returned. The Details-ready mark waits for it.
  const [detailsRead, setDetailsRead] = useState(-1);
  // Feature 026 plan.md D5: the "Show diff" target of a search match. Its use, another row, or another repository drops it.
  const [diffTarget, setDiffTarget] = useState<DiffTarget | null>(null);
  if (row.repository !== state.repository) {
    setRow({ repository: state.repository, id: null, epoch: row.epoch });
    setDiffTarget(null);
  }
  const panel = panelOf(kept);
  // A row selection docks its panel at once (plan.md "Change the docked panel"). The history list reports each new selection once.
  // Feature 016 spec FR-033: a History row selection ends the comparison, also the selection of the selected row.
  const onSelectRow = useLatest((id: string) => {
    setDiffTarget((t) => (t?.oid === id ? t : null));
    setStashShown(null);
    setComparison(null);
    setRow((r) => (r.repository === state.repository && r.id === id ? r : { repository: state.repository, id, epoch: r.epoch + 1 }));
  });
  const onActivateRow = useLatest(() => {
    setStashShown(null);
    setComparison(null);
  });
  // Spec FR-033: the comparison opens in the History details pane. The branch menu of the Commit view toolbar opens it too.
  const openComparison = (request: CompareRequest) => {
    historyView.takeTurn();
    setStashShown(null);
    inspection.closeBlame();
    if (fileSearch.getState().working !== null) void fileSearch.select(null);
    setComparison({ repository: state.repository, request });
    store.setView(viewKey, "history");
  };
  // An entry that left the current list shows no details.
  const stashEntry = stashShown !== null && stashShown.repository === state.repository && state.stashes !== null ? (state.stashes.entries[rowOf(state.stashes.entries, stashShown)] ?? null) : null;
  // A Refresh also lists the submodule rows again after its read (spec FR-077).
  // Feature 015 plan.md budget B7: the remotes read and the submodule list go out after the stash read of the Refresh.
  const refresh = useLatest(() => {
    const id = state.repository?.repositoryId;
    const { read, followed } = requests.refresh();
    submoduleUpdate.refreshed(read, followed);
    void followed.then(() => {
      if (requests.state().repository?.repositoryId !== id) return;
      store.readRemotes({ background: true });
      worktrees.refresh();
    });
  });
  const selectCommit = useLatest((oid: string) => historyView.goToOid(oid));
  const noCommit = useLatest((name: string) => historyView.noCommit(name));
  const showBranchHistory = useLatest(() => void historyView.setScope("current"));
  const trustReads = useLatest(() => void approveTrust("read"));
  const referencesElement = useLatest(() => referencesSection.current);
  // Feature 022 FR-025, plan.md D16: a sidebar item opens the Settings page "Remotes". An item of one remote also gives the page its start.
  const onRemoteAction = useLatest((action: RemoteAction, remote: string | null) => {
    setMainPanel(null);
    store.setView(viewKey, "settings", remote === null ? { page: "Remotes" } : { page: "Remotes", start: { action, remote } });
  });
  const onBranchAction = useLatest((...[entry, action, anchor, byKey]: Parameters<NonNullable<ReferencesSidebarProps["onBranchAction"]>>) => branches.onRef(entry.kind as "branch" | "remote", entry.name, action, anchor, byKey));

  const statusStop = operation !== null || starting !== null;
  // Plan.md D15 F6 order: each view has its own order.
  // Feature 015 plan.md D5: the stash details dock in place of the panel of the History row, so they take the details order. A 016 comparison does too.
  const sectionPanel: Panel | null = view === "commit" ? "commit" : view === "settings" ? "settings" : stashEntry !== null || compareShown !== null ? "details" : panel;
  const live = useRef({ requests, menuOpen, modalOpen, switcherOpen, repository: state.repository, panel: sectionPanel, statusStop, starting: starting !== null, view });
  live.current = { requests, menuOpen, modalOpen, switcherOpen, repository: state.repository, panel: sectionPanel, statusStop, starting: starting !== null, view };

  useEffect(() => {
    window.addEventListener("contextmenu", suppressPageMenu);
    return () => window.removeEventListener("contextmenu", suppressPageMenu);
  }, []);

  useEffect(
    () => () => {
      // The view closes first, while the requests still name its repository.
      historyView.close();
      requests.dispose();
    },
    [requests, historyView],
  );

  /** Feature 005 data-model §9: `parents` is the parent chain after this open. Every other open clears it. */
  function registered(response: BridgeResponse, parents: readonly Parent[] = []) {
    // Contract §3: a canceled dialog, or no stored last repository, keeps the workspace.
    if (response.state === "canceled") return;
    if (response.state === "succeeded" && isRegistration(response.result)) {
      store.setParents(parents);
      setRefusal(null);
      setSaveFailed(false);
      setGitUnsaved(gitSaveFailed(response));
      setRecovery(null);
      requests.open(response.result);
    } else setRefusal(response);
  }

  useEffect(() => restoreProgress?.(onStart), [restoreProgress]);
  useEffect(() => {
    if (restored === undefined) return;
    let current = true;
    void restored.then((response) => {
      if (!current) return;
      setRestoring(false);
      endStart(response);
      // A repository that the user opened during the restore wins.
      if (requests.state().repository !== null) return;
      registered(response);
      // This registration follows the choice in the start view, so it does not end its notice.
      if (startGitUnsaved) setGitUnsaved(true);
    });
    return () => void (current = false);
  }, [restored, requests]);

  // Contract §2: after each `service-session` event, the page runs `restoreWorkspace` again.
  const firstSession = useRef(session);
  useEffect(() => {
    if (session === firstSession.current) return;
    // Feature 002 contract Δ8: after a service restart no view resumes. Refresh opens a new one.
    historyView.markStale();
    requests.serviceSession();
    void readEnvironment();
  }, [session, requests]);

  // Feature 004 plan.md D12: the trust read feeds the status bar chip and the inline reasons. It never prompts.
  useEffect(() => {
    setTrust(null);
    setNotice(null);
    showPaneStatus(null);
    // A service session also passes here: `requests.serviceSession` clears the repository first (requests.ts `serviceSession`).
    setDeclined(null);
    inspection.reset();
    commitTree.reset();
    fileSearch.reset();
    for (const stashInspection of Object.values(stashInspections)) stashInspection.reset();
    ignore.reset();
  }, [repositoryId]);
  useEffect(() => {
    if (repositoryId === null) return;
    let current = true;
    void bridge.readTrust({ repositoryId }).then((response) => {
      if (!current) return;
      // 004 plan.md D15: a `limited` read carries the full report with `inputLimited`, so the chip shows "Not trusted".
      if ((response.state !== "succeeded" && response.state !== "limited") || !isTrustReport(response.result)) return setNotice(failureText("Trust review", response, trustFailureCode(response)));
      setTrust({ report: response.result });
    });
    return () => void (current = false);
  }, [bridge, repositoryId, trustRead]);

  // plan.md "Required visible states", Succeeded: the outcome text stays until another repository opens. A service session keeps it.
  // A sync that runs, or that failed while another repository was open, shows when its repository opens again.
  useEffect(() => {
    showOperation(sync.takeKept());
    setAnchor(null);
    setFileFailure(null);
    approvalRead.current?.(false);
    approvalRead.current = null;
  }, [repositoryId]);

  // Feature 027 contract Δ1: one `setBackgroundTarget` for each change of the active repository. A service session clears the repository first.
  const backgroundTarget = useRef<string | null>(null);
  useEffect(() => {
    if (backgroundTarget.current === repositoryId) return;
    backgroundTarget.current = repositoryId;
    void bridge.setBackgroundTarget({ repositoryId });
  }, [bridge, repositoryId]);
  // Feature 027 data-model §4: the status line shows only a result of the open repository.
  const background = repositoryId !== null && isObject(backgroundFetch) && backgroundFetch.repositoryId === repositoryId ? backgroundFetch : null;
  // Feature 027 FR-026: a `backgroundFetch` event that changed references runs the reads of a user Fetch end (003 contract Δ8).
  // Orchestrator default 2026-12-14: every `failed` end runs them too, because another remote of the attempt can have updated references.
  // The full workspace read sends `readRefs`, which the References sidebar needs.
  // The effect runs once per event, so a return to a repository does not repeat the reads of its old event.
  useEffect(() => {
    if (!isObject(backgroundFetch) || backgroundFetch.repositoryId !== backgroundTarget.current) return;
    const changed = backgroundFetch.outcome === "fetched" && typeof backgroundFetch.changed === "number" && backgroundFetch.changed > 0;
    if (!changed && backgroundFetch.outcome !== "failed") return;
    void historyView.refresh();
    requests.backgroundFetched();
    readTracking();
  }, [backgroundFetch]);

  // Feature 003 plan.md D8: one `readTracking`. Only the newest response counts.
  function readTracking() {
    const target = requests.target();
    if (target === null) return;
    const seq = ++trackingSeq.current;
    void requests.review(target, (t) => bridge.readTracking(t)).then((response) => {
      if (seq !== trackingSeq.current) return;
      const list = response.state === "succeeded" && isTrackingList(response.result) ? response.result : null;
      const failure = list !== null ? null : response.state === "succeeded" ? unknownReadText("Counts") : `Counts did not load: ${response.code ?? response.state}.`;
      setTracking({ repositoryId: target.repositoryId, entries: list?.entries ?? null, failure });
    });
  }
  // Plan.md D8 triggers: each new `readRefs.refsDigest` and each focus return. Each sync outcome runs one too.
  const refsDigest = state.refs?.refsDigest ?? null;
  // `refsDigest` covers only `refname NUL objectname`, so a new `%(upstream)` of a local branch keeps it (FR-020, FR-021).
  const upstreams = useMemo(() => JSON.stringify(state.refs?.refs.map((r) => (r.kind === "branch" ? r.upstream : null)) ?? null), [state.refs]);
  useEffect(() => {
    if (refsDigest !== null) readTracking();
  }, [repositoryId, refsDigest, upstreams]);
  // Feature 022 plan.md D14: the sidebar remotes read follows the first refs list and each list with other remote-tracking ref names.
  const remoteNames = useMemo(() => (state.refs === null ? null : JSON.stringify(state.refs.refs.flatMap((r) => (r.kind === "remote" ? [r.name] : [])))), [state.refs]);
  useEffect(() => {
    if (remoteNames !== null) store.readRemotes();
  }, [repositoryId, remoteNames]);
  useEffect(() => {
    if (repositoryId === null) return;
    // `git switch` in another worktree changes no ref, so no `refsDigest` reports it.
    const onFocus = () => {
      readTracking();
      void requests.readsSettled().then(() => worktrees.refresh());
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [repositoryId]);
  // Data-model §10: the shell keeps the default pull action.
  useEffect(() => {
    if (repositoryId === null) return;
    let current = true;
    const read = bridge.readSyncSettings();
    // Feature 006 data-model §8: the same result carries the spelling selection.
    spelling.store.settings(read);
    void read.then((response) => void (current && setSyncSettings(settingsOf(response))));
    return () => void (current = false);
  }, [bridge, repositoryId, spelling]);
  async function setDefaultPullAction(action: DefaultPullAction) {
    const response = await bridge.setDefaultPullAction({ action });
    if (response.state === "succeeded") setSyncSettings(settingsOf(response));
    else setNotice(response.code === "SETTINGS_NOT_SAVED" ? SETTING_NOT_SAVED_TEXT : codeText("Set default action did not complete: ", response.code ?? response.state));
  }

  // plan.md "Stored drafts": after each registration result, the page reads the stored draft of that worktree.
  const worktreeKey = state.repository?.worktreeKey ?? null;
  useEffect(() => {
    if (worktreeKey !== null) void drafts.restore(worktreeKey);
  }, [drafts, worktreeKey]);

  // index.css: an absent `data-theme` means System, and an absent `data-density` means Compact.
  useEffect(() => {
    const root = document.documentElement;
    if (preferences.theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", preferences.theme);
    if (preferences.density === "compact") root.removeAttribute("data-density");
    else root.setAttribute("data-density", preferences.density);
    setFontDensity(preferences.density);
    const palette = darkPaletteAttribute(preferences.darkPalette);
    if (palette === null) root.removeAttribute("data-dark-palette");
    else root.setAttribute("data-dark-palette", palette);
  }, [preferences.theme, preferences.density, preferences.darkPalette]);

  const savePreferences = (next: Preferences) => {
    setPreferences(next);
    if (typeof localStorage !== "undefined") writePreferences(localStorage, next);
  };
  // Feature 016 data-model §2: one stored view for all diff views. Each change reads the shown diffs again (plan.md D4).
  const latestPreferences = useRef(preferences);
  latestPreferences.current = preferences;
  const diffViewContext = useMemo(() => ({ value: preferences.diffView, set: (diffView: Preferences["diffView"]) => savePreferences({ ...latestPreferences.current, diffView }) }), [preferences.diffView]);
  useEffect(() => {
    const view = appliedView(preferences.diffView);
    requests.setView(view);
    inspection.setView(view);
    for (const stashInspection of Object.values(stashInspections)) stashInspection.setView(view);
  }, [preferences.diffView]);
  const resize = (key: keyof Panes) => (value: number) => setDragPanes((l) => ({ ...l, [key]: value }));
  const keepPane = (key: keyof Panes) => (value: number) => {
    setDragPanes({});
    setPreferences(storePanes(typeof localStorage === "undefined" ? null : localStorage, preferences, profile, { [key]: value }));
  };

  const workspace = state.workspace;
  const loading = workspace === null || state.entries.length < workspace.entryCount;
  const currentHead = workspace?.head ?? null;
  const headRef = currentHead !== null && currentHead.state !== "detached" ? currentHead.target : null;
  const pushBranch = headRef === null ? null : branchName(headRef);
  const path = workspace?.identity.worktreeRoot ?? null;
  // plan.md "Header layout": status texts and the window title name the repository by its last folder name.
  useEffect(() => {
    document.title = path === null ? "Arbareto" : `${folderName(path)} - Arbareto`;
  }, [path]);

  // plan.md "Marker and frame source": one mark in the next frame after each ready state commits.
  const marked = useRef({ history: 0, commit: null as string | null, details: -1, refs: null as object | null });
  const readReady = completeRead(state.workspace) && !state.refreshing;
  // plan.md D7: the History-ready frame shows the visible rows with their text and cells.
  const historyReady = historyWindowReady && readReady;
  // The push panel hides the commit panel in the Commit view.
  const commitShown = view === "commit" && (sync.panel === null || pushBranch === null);
  const detailsShown = panel === "details" && kept !== null && detailsRead === row.epoch;
  const marks: [boolean, () => boolean, () => void, string][] = [
    [historyReady, () => marked.current.history !== state.historyEpoch, () => void (marked.current.history = state.historyEpoch), "arbareto:history-painted"],
    [commitShown && readReady && !loading, () => marked.current.commit !== viewKey, () => void (marked.current.commit = viewKey), "arbareto:commit-panel-ready"],
    [detailsShown, () => marked.current.details !== row.epoch, () => void (marked.current.details = row.epoch), "arbareto:details-ready"],
    [historyReady && state.refs !== null, () => marked.current.refs !== state.refs, () => void (marked.current.refs = state.refs), "arbareto:refs-ready"],
  ];
  const due = marks.filter(([ready, open]) => ready && open());
  useEffect(() => {
    if (!commitShown) marked.current.commit = null;
    if (due.length === 0) return;
    const frame = requestAnimationFrame(() => {
      for (const [, open, done, name] of due) {
        if (!open()) continue;
        done();
        performance.mark(name);
      }
    });
    return () => cancelAnimationFrame(frame);
  });

  // plan.md "Overflow": a newly shown band row or stall notice scrolls into view inside its own region. The focused control stays visible, and focus never moves.
  const seen = useRef(new WeakSet<Element>());
  useLayoutEffect(() => {
    const areaContent = sections.current?.querySelector<HTMLElement>('section[data-slot="status-area"] > div[tabindex="0"]') ?? null;
    const regions: [HTMLElement | null, Element[]][] = [
      [bandRef.current, [...(bandRef.current?.querySelectorAll(":scope > section > div > *") ?? [])]],
      [areaContent, [...(areaContent?.querySelectorAll('[data-slot="stall-notice"]') ?? [])]],
    ];
    for (const [region, rows] of regions) {
      const added = rows.filter((row) => !seen.current.has(row));
      for (const row of rows) seen.current.add(row);
      const row = added.at(-1);
      if (!region || !row) continue;
      const top = region.getBoundingClientRect().top - region.scrollTop;
      const box = (e: Element) => ({ top: e.getBoundingClientRect().top - top, height: e.getBoundingClientRect().height });
      const active = document.activeElement;
      region.scrollTop = overflowScroll({ scrollTop: region.scrollTop, viewportHeight: region.clientHeight, target: box(row), focused: active !== null && region.contains(active) ? box(active) : null });
    }
  });

  // plan.md "Keyboard and focus", Pane navigation: F6 moves through the visible sections in the T346 order.
  function moveSection(direction: "next" | "previous", from?: Section) {
    const root = sections.current;
    if (!root) return;
    const present = new Map<Section, HTMLElement>();
    for (const element of root.querySelectorAll<HTMLElement>(SECTION_SELECTOR)) if (!element.closest("[hidden]")) present.set(element.dataset.section as Section, element);
    // plan.md "Notice band": a band without rows renders no heading and is no F6 stop. The recovery row counts too.
    if (!bandRef.current?.querySelector("h2")) present.delete("noticeHeading");
    // plan.md "Status area": an empty status region is no F6 stop.
    if (!live.current.statusStop) present.delete("statusRegion");
    const sectionOf = (node: Element | null) => node?.closest<HTMLElement>(SECTION_SELECTOR)?.dataset.section as Section | undefined;
    let current = from ?? sectionOf(document.activeElement) ?? "header";
    const order: Section[] = ["header", "noticeHeading", "references", "historyList", "conflicted", "workingChanges", "staged", "comparison", "ignorePreview", "composer", "commitDetails", "changedFiles", "historyDiff", "scopeBar", "pageList", "pageContent", "statusRegion"];
    const hidden = order.filter((s) => !present.has(s));
    // Plan D15 "F6 order per view": a section that takes no focus is skipped. One pass over the order bounds the loop.
    for (let step = 0; step < order.length; step++) {
      const target = nextSection({ panel: live.current.panel ?? "details", hidden, bandRows: present.has("noticeHeading") ? 1 : 0, status: { text: present.has("statusRegion"), toggle: false, cancel: false } }, current, direction);
      if (target === null) return;
      const element = present.get(target)!;
      const remembered = lastFocus.current.get(target);
      let focus: HTMLElement | null;
      if (target === "statusRegion") {
        // The WSL start Cancel, else the T138 entry rule: the area heading once after it opens, then the last target.
        focus = (live.current.starting ? root.querySelector<HTMLElement>('[data-slot="status-area"] button') : null) ?? statusRegion.current?.entry() ?? null;
      } else if (remembered?.isConnected && element.contains(remembered) && !remembered.closest("[hidden]")) focus = remembered;
      else if (target === "noticeHeading") focus = element.querySelector<HTMLElement>("h2");
      // A nested section, such as Changed files inside the commit details, is its own stop.
      else {
        const own = (selector: string) => [...element.querySelectorAll<HTMLElement>(selector)].find((e) => sectionOf(e) === target && !e.closest("[hidden]"));
        focus = own(FILE_TAB_STOP) ?? own(TABBABLE) ?? null;
      }
      (focus ?? element).focus();
      if (sectionOf(document.activeElement) === target) return;
      current = target;
    }
  }
  // plan.md "Notice band": when a band row with focus leaves, focus moves to the band heading while the band keeps a row, else to the next F6 stop.
  useLayoutEffect(() => {
    if (!bandFocusLost.current) return;
    bandFocusLost.current = false;
    const heading = bandRef.current?.querySelector<HTMLElement>("h2");
    if (heading) heading.focus();
    else moveSection("next", "noticeHeading");
  });
  // Plan D20 "Keyboard": React keeps the section element and removes its content before it detaches a ref.
  // So this check reads the old DOM during render.
  const focused = document.activeElement;
  if (profile === "constrained" && (wideReferences.current?.contains(focused) || wideSplitter.current?.contains(focused))) focusLost.current = "toggle";
  else if (profile === "constrained" && dockSplitter.current?.contains(focused)) focusLost.current = "history";
  else if (profile !== "constrained" && referencesSection.current?.contains(focused)) focusLost.current = "references";
  else if ((profile === "constrained") !== (renderedProfile.current === "constrained") && commitDetailsBox.current?.contains(focused)) focusLost.current = "details";
  // Plan D20 "Keyboard": focus moves to the Show references toggle, the references section box, the commit details box, or the History section.
  useLayoutEffect(() => {
    renderedProfile.current = profile;
    const target = focusLost.current;
    if (target === null) return;
    focusLost.current = null;
    // The flag can outlive its render, so a live focus stays where it is.
    const active = document.activeElement;
    const lost = active === null || active === document.body || !active.isConnected;
    if (!lost) return;
    if (target === "details") commitDetailsBox.current?.focus();
    else if (target === "history") historySection.current?.focus();
    else if (target === "references") wideReferences.current?.focus();
    else if (profile === "constrained") referencesToggle.current?.focus();
  });
  const onSectionFocus = (event: FocusEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const section = target.closest<HTMLElement>(SECTION_SELECTOR)?.dataset.section as Section | undefined;
    // Plan D15 "F6 order per view": a click on empty space focuses the section box. The box never counts as the last focus.
    if (section && target.dataset.section === undefined) lastFocus.current.set(section, target);
    if (!menubar.current?.contains(target) && !target.closest('[role="menu"]')) lastOutside.current = target;
  };

  // Contract `openWorktree`: UNKNOWN_TARGET comes before the 001 registration flow, so it takes the plan D15 worktree text.
  const openedWorktree = (response: BridgeResponse) => (responseCode(response) === "UNKNOWN_TARGET" ? setNotice(W.unknownTarget) : registered(response));

  // Feature 005 spec FR-044: unsaved ignore editor text asks first. Then a changed list of the rebase editor asks.
  const leaveGuard = (go: () => void) => ignore.guard(() => rebase.guard(go));
  function openRepository() {
    leaveGuard(() => void bridge.chooseRepository(onStart).then((response) => registered(endStart(response))));
  }

  // Feature 005 plan.md D11: the parent is the recent entry that is current before the open, else `entryId: null`.
  function openSubmodule(path: string) {
    leaveGuard(async () => {
      const { repository, workspace: w } = requests.state();
      if (repository === null || w === null) return;
      const recent = await bridge.listRecentRepositories();
      const list = (recent.result as { entries?: { entryId: string; path: string; current: boolean }[] } | undefined)?.entries;
      const current = recent.state === "succeeded" && Array.isArray(list) ? list.find((e) => e.current === true) : undefined;
      const parentPath = current?.path ?? w.identity.worktreeRoot;
      const parent: Parent = { entryId: current?.entryId ?? null, name: folderName(parentPath), path: parentPath };
      const chain = store.getState().parents;
      const response = await bridge.openSubmodule({ repositoryId: repository.repositoryId, path });
      if (response.state === "succeeded" && isRegistration(response.result)) return registered(response, [...chain, parent]);
      setNotice(submoduleRefusal(response, path, submoduleUpdate.rows?.find((r) => r.path === path)?.active));
    });
  }
  // Feature 005 spec FR-051: one click opens the parent entry. A missing entry clears the chain.
  function openParent() {
    leaveGuard(async () => {
      const chain = store.getState().parents;
      const top = chain.at(-1);
      if (top === undefined) return;
      const lost = () => {
        setNotice(PARENT_LOST);
        store.setParents([]);
      };
      if (top.entryId === null) return lost();
      const response = await bridge.openRecentRepository({ entryId: top.entryId });
      if (response.state === "succeeded" && isRegistration(response.result)) return registered(response, chain.slice(0, -1));
      if (response.code === "UNKNOWN_TARGET" || response.code === "REPOSITORY_UNAVAILABLE") return lost();
      registered(response);
    });
  }
  // Feature 005 spec FR-054: Blame of a Commit view row opens in History. Escape and Back return to that row.
  const blameReturn = useRef<{ pathBytes: string; category: ChangeEntry["category"] } | null>(null);
  const focusReturn = useRef<{ pathBytes: string; category: ChangeEntry["category"] } | null>(null);
  const blameLine = useRef<(() => number) | null>(null);
  function blameEntry(entry: ChangeEntry) {
    const { workspace: w, selection } = requests.state();
    if (w === null || w.head.state === "unborn") return;
    inspection.openBlame({ source: { snapshotId: w.snapshotId, entryId: entry.entryId }, path: entry.path, oid: w.head.oid }, selection?.entryId === entry.entryId ? blameLine.current?.() : undefined);
    blameReturn.current = { pathBytes: entry.pathBytes, category: entry.category };
    store.setView(viewKey, "history");
  }
  function blameBack() {
    const back = blameReturn.current;
    blameReturn.current = null;
    if (back === null) {
      // Plan.md D15 "Blame keys": Back returns to the selected History row, so the list shows it again.
      historyView.revealSelection();
      return;
    }
    const entry = requests.state().entries.find((e) => e.pathBytes === back.pathBytes && e.category === back.category);
    if (entry !== undefined) requests.selectEntry(entry.entryId);
    focusReturn.current = back;
    store.setView(viewKey, "commit");
  }
  // Feature 026 plan.md D7a: Ctrl+Shift+F and the two "Find in files…" items open the search view. It replaces an open blame view.
  function openFind(scope: SearchScope | null) {
    if (scope === null) return;
    blameReturn.current = null;
    inspection.closeBlame();
    fileSearch.open(scope);
    store.setView(viewKey, "history");
  }
  const findSelected = useRef(() => {});
  findSelected.current = () => openFind(searchScope);

  // Feature 026 plan.md D5: the targets of a search match.
  function matchOf(ref: MatchRef) {
    const run = fileSearch.getState().run;
    const group = run.state === "done" ? run.result.groups[ref.group] : undefined;
    const match = group?.matches[ref.match];
    return run.state !== "done" || group === undefined || match === undefined ? null : { scope: run.result.scope, group, line: match.line };
  }
  /** Shows the commit `oid` in the History details. It gives the History view that reads `oid`, or null when the shown list cannot select it. */
  async function detailsOf(oid: string): Promise<string | null> {
    // Feature 019 FR-014: a commit that the shown list does not hold gets the Go to commit notice.
    if (historyView.readView(oid, false) === null && (await historyView.goToOid(oid)) !== "found") return null;
    // An already selected row reports no selection, so the comparison and the stash details end here too.
    setStashShown(null);
    setComparison(null);
    setDetailsTab("changes");
    return historyView.readView(oid, false);
  }
  commitMatch.current = (oid, ref) =>
    void (async () => {
      const m = matchOf(ref);
      if (m === null) return;
      // Data-model §2: a path that is not valid UTF-8 opens no target.
      if (m.group.pathText === null) return setPaneStatus(TARGET_TEXT.path);
      const viewId = await detailsOf(oid);
      if (viewId === null || fileSearch.getState().selected !== ref) return;
      void commitTree.open(viewId, oid, bytesOf(m.group.pathBytes), { line: m.line });
      commitTree.setTab("tree");
    })();
  /** The tree entry of `path` in `oid` is selected, so Blame has its `BlameTreeFile` source. */
  const treeShows = (oid: string, path: Uint8Array) => {
    const t = commitTree.getState();
    return t.commit?.oid === oid && t.status === "loaded" && t.selection !== null && t.selection.kind !== "folder" && sameBytes(t.selection.pathBytes, path);
  };
  async function openMatch(action: MatchAction, ref: MatchRef) {
    const m = matchOf(ref);
    if (m === null || m.group.pathText === null) return;
    if (m.scope.kind === "workingTree") {
      // Plan.md D5: D opens the Commit view row of the path. The SearchView reasons refuse B first.
      if (action !== "showMatchDiff") return;
      const entry = requests.state().entries.find((e) => e.pathBytes === m.group.pathBytes);
      // A status read that is absent or not complete cannot hold the path.
      if (entry === undefined) return setPaneStatus(diffReason(m.scope, m.group.pathBytes) ?? TARGET_TEXT.incomplete);
      requests.selectEntry(entry.entryId);
      focusReturn.current = { pathBytes: entry.pathBytes, category: entry.category };
      return store.setView(viewKey, "commit");
    }
    const oid = m.scope.oid;
    const viewId = await detailsOf(oid);
    if (viewId === null) return;
    if (action === "showMatchDiff") {
      commitTree.setTab("changed");
      const target: DiffTarget = { oid, pathBytes: m.group.pathBytes, line: m.line, onAbsent: (complete) => setPaneStatus(complete ? TARGET_TEXT.notChanged : TARGET_TEXT.limited), onUsed: () => setDiffTarget((t) => (t === target ? null : t)) };
      return setDiffTarget(target);
    }
    const path = bytesOf(m.group.pathBytes);
    if (!treeShows(oid, path)) {
      await commitTree.open(viewId, oid, path, { line: m.line });
      commitTree.setTab("tree");
    }
    // The user can leave the search view during the reads.
    const searchLeft = !fileSearch.getState().open || live.current.view !== "history";
    if (searchLeft || !treeShows(oid, path)) return;
    blameReturn.current = null;
    commitTree.blame(inspection, m.line);
  }
  /** Plan.md D5 and D7: Show diff is unavailable when a listing or status read lacks the path. A limited one gives its own reason. An unread listing decides when D runs. */
  function diffReason(scope: SearchScope, pathBytes: string): string | null {
    if (scope.kind === "workingTree") {
      const w = requests.state().workspace;
      if (w === null || requests.state().entries.some((e) => e.pathBytes === pathBytes)) return null;
      return w.completeness.state === "complete" ? TARGET_TEXT.noWorking : TARGET_TEXT.incomplete;
    }
    const c = inspection.getState().changes;
    if (c?.state !== "loaded" || c.oid !== scope.oid || c.result.files.some((f) => f.pathBytes === pathBytes)) return null;
    return c.result.completeness.state === "complete" ? TARGET_TEXT.notChanged : TARGET_TEXT.limited;
  }
  const searchTargets = { onOpen: (action: MatchAction, ref: MatchRef) => void openMatch(action, ref), diffReason, onStatus: setPaneStatus, history: historyView };
  const searchField = () => sections.current?.querySelector<HTMLInputElement>('[data-slot="search-view"] input[aria-label="Text to find"]');

  // The History list slot moves focus in its own effect, so this parent effect runs after it.
  useEffect(() => {
    const back = focusReturn.current;
    if (back === null || view !== "commit") return;
    focusReturn.current = null;
    const entry = state.entries.find((e) => e.pathBytes === back.pathBytes && e.category === back.category);
    if (entry !== undefined) sections.current?.querySelector<HTMLElement>(`[data-file-tree] [role="treeitem"][data-entry-id="${entry.entryId}"]`)?.focus();
  });

  // One page-level shortcut handler (plan.md "Keyboard and focus"). The switcher popup counts as a menu.
  useEffect(() => {
    const handle = createShortcutHandler();
    const onKey = (event: KeyboardEvent) => {
      const { menuOpen, modalOpen, switcherOpen } = live.current;
      // The commit tray handles Ctrl+Enter.
      // Feature 014 spec FR-033: Ctrl+Shift+H acts only while the focus is in the History view.
      const action = handle(event, { messageField: null, comparisonPane: comparisonPane.current, modalOpen, menuOpen: menuOpen !== null || switcherOpen, commitEnabled: false, historyFocused: live.current.view === "history" && live.current.repository !== null && document.activeElement?.closest('[data-view="history"]') != null });
      if (!action) return;
      if (action.type === "selectHunk") return void stepRef.current?.(action.direction);
      if (action.type === "focusMenuBar") menubar.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
      else if (action.type === "refresh") refresh();
      else if (action.type === "openFolder") void openRepository();
      else if (action.type === "openSwitcher") {
        setSwitcherInstant(true);
        setSwitcherOpen(true);
      }
      else if (action.type === "focusSection") moveSection(action.direction);
      else if (action.type === "focusFilter") {
        const target = filterTarget(live.current.view, document.activeElement);
        // Feature 005 plan.md D15: the blame view hides the History list, so its filter takes no focus then.
        if (target === "history" || target === "historyFiles") {
          // Feature 026 plan.md D7a: while the search view shows, Ctrl+F focuses its text field.
          if (inspection.getState().blame) return;
          if (target === "history" && fileSearch.getState().open) searchField()?.focus();
          else (target === "historyFiles" ? historyFilesRef : filterRef).current?.focus();
        }
        else if (target === "files") filesFilterRef.current?.focus();
        else sections.current?.querySelector<HTMLElement>('[data-view="settings"] input[aria-label="Find a setting"]')?.focus();
      }
      else if (action.type === "match") {
        // Feature 026 plan.md D7a: while the search view shows, F3 and Shift+F3 move between its match rows.
        if (inspection.getState().blame) return;
        if (live.current.view === "history" && fileSearch.getState().open) fileSearch.step(action.direction);
        else void historyView.match(action.direction);
      }
      else if (action.type === "findInFiles") {
        const target = findInFilesTarget(document.activeElement);
        if (target === "field") searchField()?.focus();
        else if (target === "open") findSelected.current();
      }
      else if (action.type === "sync") runSync.current(action.control);
      else if (action.type === "toggleScope" && live.current.repository !== null) void historyView.setScope(historyView.getState().scope === "current" ? "all" : "current");
      else if (action.type === "clearPaths") void historyView.clearPaths();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
    };
  }, []);

  const focusSwitcher = () => switcher.current?.querySelector<HTMLElement>("button")?.focus();
  // plan.md "Required visible states", Starting WSL distro: Cancel returns focus to the repository switcher.
  const cancelStart = (payload: { operationId: string }) => {
    canceledStart.current = payload.operationId;
    focusSwitcher();
    return bridge.cancel(payload);
  };

  // Spec FR-069: an action asks at its first use. After Not now, no action asks again. The chip and Trust… still ask.
  function askTrust(action: TrustAction): Promise<boolean> {
    return declinedNow.current !== null ? Promise.resolve(false) : approveTrust(action);
  }
  // Feature 004 plan.md D12 "Ask": the shell shows the native task dialog. Not now ends `canceled` and stores nothing.
  // True after an approval and the full read that follows it.
  async function approveTrust(action: TrustAction): Promise<boolean> {
    if (repositoryId === null || approving.current) return false;
    // One ask at a time, until the full read after the approval ends. A second ask in that time returns false.
    approving.current = true;
    const end = (approved: boolean) => ((approving.current = false), approved);
    const response = await bridge.approveTrust({ repositoryId }, { action });
    if (requests.state().repository?.repositoryId !== repositoryId) return end(false);
    if (response.state === "canceled") {
      setDeclined(action);
      return end(false);
    }
    const result = response.result as { trustId?: unknown; saveFailed?: unknown } | undefined;
    if (response.state !== "succeeded" || typeof result?.trustId !== "string") {
      setNotice(failureText("Trust approval", response, responseCode(response)));
      return end(false);
    }
    setDeclined(null);
    setSaveFailed(result.saveFailed === true);
    setTrustRead((n) => n + 1);
    return new Promise<boolean>((resolve) => {
      // A waiting caller never stays unsettled.
      approvalRead.current?.(false);
      approvalRead.current = (approved) => resolve(end(approved));
      void requests.trustApproved().then(() => setApprovalEnds((n) => n + 1));
    });
  }

  // A canceled selection keeps the current Git and shows nothing (contract §3 `chooseGit`).
  async function selectGit() {
    const response = await onSelectGit?.();
    if (response?.state === "succeeded") setGitUnsaved(gitSaveFailed(response));
    if (response !== undefined && response.state !== "succeeded" && response.state !== "canceled") setNotice(unsupportedGitText(response.code, response.result) ?? codeText("Select Git did not complete: ", responseCode(response)));
  }

  // Feature 004 plan D13: one click reviews the shown snapshot and starts the update. The review names the snapshot of the shown read (contract §12).
  const submoduleUpdate = useSubmoduleUpdate({
    bridge,
    repositoryId,
    current: () => {
      const { repository, workspace: w } = requests.state();
      return repository === null || w === null ? null : { target: { repositoryId: repository.repositoryId, repositoryGeneration: w.generation }, snapshotId: w.snapshotId };
    },
    onOperation: (op) => {
      setOperation(op);
      if (op.response !== null) return onEnded("updateSubmodules", op.response);
    },
    snapshotId: workspace?.snapshotId ?? null,
    onReviewFailed: (code) => setNotice(codeText("Submodule review did not complete: ", code)),
    // A host line or a refusal never waits unseen. Only the History view shows the sidebar, so the group takes focus there.
    // The constrained profile mounts the group only while the references section is expanded.
    onAttention: () => {
      setReferencesShown(true);
      if (store.view(viewKey) !== "history") store.setView(viewKey, "history");
    },
  });
  const updateSubmodules = (from: "notice" | "menu" | "group") => {
    reviewOpener.current = from;
    submoduleUpdate.update();
  };
  // A declined Run confirmation returns focus to the opener, else to the nearest surviving logical control.
  // A gone notice button gives the band heading while the band keeps a row (plan.md "Notice band"), else the repository menu, which holds the same action.
  const submoduleOpener = () => {
    if (reviewOpener.current === "notice") {
      const target = noticeButton.current?.isConnected ? noticeButton.current : bandRef.current?.querySelector<HTMLElement>("h2");
      if (target) return target;
    }
    if (reviewOpener.current === "group") {
      const target = document.querySelector<HTMLElement>("[data-submodules-update]");
      if (target) return target;
    }
    return repositoryTrigger.current;
  };

  // Spec FR-074: the status bar states the result. A new trust read gives the new trust state and trust ID.
  async function stopTrusting(trustId: string) {
    if (repositoryId === null) return;
    const response = await bridge.revokeTrust({ repositoryId }, { trustId });
    if (requests.state().repository?.repositoryId !== repositoryId) return;
    setNotice(stoppedText(response));
    setTrustRead((n) => n + 1);
  }

  // Focus returns to the control that had it before the menu bar (plan.md "Keyboard and focus", Menu bar row).
  // The last focused control outside the menu bar and its menus. React focus events of the portal menus also reach the workbench handlers.
  const lastOutside = useRef<HTMLElement | null>(null);
  const onMenubarFocus = (event: FocusEvent<HTMLDivElement>) => {
    if (!menubar.current?.contains(event.target as Node)) return;
    if (escapeClose.current) {
      escapeClose.current = false;
      if (beforeMenu.current?.isConnected) return beforeMenu.current.focus();
    }
    const from = event.relatedTarget as HTMLElement | null;
    if (from === null || (!menubar.current?.contains(from) && !from.closest('[data-slot="menubar-content"]'))) beforeMenu.current = from ?? lastOutside.current;
  };
  // Base UI puts the focus on the returned element after the panel took it at its open.
  const finalFocus = () => {
    const target = (menuTarget.current === null ? null : document.querySelector<HTMLElement>(menuTarget.current)) ?? (beforeMenu.current?.isConnected ? beforeMenu.current : null);
    if (target === null) return true;
    // The focus does not pass the menu trigger, so `onMenubarFocus` does not end the mark.
    escapeClose.current = false;
    return target;
  };
  // An Escape that closes a menu marks the focus return. When Base UI focuses the menu trigger, `onMenubarFocus` moves focus back.
  const escapeClose = useRef(false);
  const onMenuOpen = (name: string) => (open: boolean, details?: { reason?: string }) => {
    escapeClose.current = !open && details?.reason === "escape-key";
    if (open) menuTarget.current = null;
    setMenuOpen((current) => (open ? name : current === name ? null : current));
  };

  // The clone panel and Settings give the focus back to their opener. A menu item and the start page are gone by then, and the focus is on the page body.
  const [panelEnd, setPanelEnd] = useState<{ cloned: boolean } | null>(null);
  useEffect(() => {
    const lost = () => document.activeElement === document.body;
    if (panelEnd === null || !lost()) return;
    if (panelEnd.cloned) focusSwitcher();
    else if (beforeMenu.current?.isConnected) beforeMenu.current.focus();
    if (lost()) repositoryTrigger.current?.focus();
  }, [panelEnd]);

  const distro = wslDistro(workspace);
  const wslGit = workspace?.location.kind === "wsl" ? workspace.location.git : null;
  // plan.md "Notice band": the blocking row, then the submodule row.
  let conflicted = 0;
  let working = 0;
  let staged = 0;
  for (const e of state.entries) {
    if (e.category === "conflicted") conflicted++;
    else if (e.category === "staged") staged++;
    else working++;
  }
  const blockingRow = workspace !== null && blockingText(workspace.operationState, conflicted) !== null;
  const [nestedAdds, setNestedAdds] = useState<readonly { repositoryId: string; path: string }[]>([]);
  const submodules = workspace === null ? 0 : submoduleNoticeCount(workspace, state.entries, submoduleWork) + nestedUninitialized(submoduleUpdate.rows, nestedAdds.flatMap((a) => (a.repositoryId === repositoryId ? [a.path] : [])));
  // Feature 002 contract Δ8: a newer `readRefs.refsDigest` or `readWorkspace.head` than the view.
  // A read sent before the view opened can be older than the view, so it never shows the notice.
  const refsNotice = refsChanged(historyOpened, state.refsSeq > openedSeq ? (state.refs?.refsDigest ?? null) : null, state.headRead !== null && state.headRead.seq > openedSeq ? state.headRead.head : null);
  const connectShown = connect !== null && connect.repositoryId === state.repository?.repositoryId;
  const recoveryShown = recovery !== null && recovery.repositoryId === state.repository?.repositoryId && hasRecoveryRow(recovery.statement);
  // plan.md "Overflow": the band reserves at most two rows and scrolls inside them. The conflict row replaces the blocking row.
  const shownOutput = rebaseOutput !== null && workspace?.rebase?.kind === "stopped" && rebaseOutput.repositoryId === state.repository?.repositoryId && rebaseOutput.stop === stopKey(workspace.rebase) ? rebaseOutput.tail : undefined;
  // Once the band showed the output, a read without this stop ends it. A later equal stop of another Git tool shows no old output.
  const [outputSeen, setOutputSeen] = useState<StopOutput | null>(null);
  if (shownOutput !== undefined && outputSeen !== rebaseOutput) setOutputSeen(rebaseOutput);
  if (rebaseOutput !== null && shownOutput === undefined && outputSeen === rebaseOutput && workspace !== null) setRebaseOutput(null);
  const noticeRows = [blockingRow, shownOutput !== undefined, submodules > 0, refsNotice, pushNoticeShown, sync.modeChoice, connectShown, recoveryShown].filter(Boolean).length;
  // A message that may be missing needs a third row in the narrow layout.
  const missingShown = workspace?.operationState === "rebasing" && missingText(workspace.rebase?.messagesMaybeMissing) !== null;
  const bandRows = workspace === null ? 0 : missingShown ? 3 : Math.min(noticeRows, 2);
  // plan.md "Icons": the Commit tooltip holds both counts, and Commit has no key.
  const commitLabel = `Commit: ${plural(working, "working change", "working changes")}, ${staged} staged`;

  // Sizes in DIPs. Each pane scrolls inside its own bounds (plan.md "Section minima" and "Constrained sizes").
  // `workAreaHeight` subtracts the header row reserve, not the live header rows.
  const workArea = profile === "constrained" ? client.height : workAreaHeight(client, textScale, preferences.density);
  const tray = paneBounds("tray", { width: client.width, available: workArea, density: preferences.density, textScale });
  const band = paneBounds("fileBand", { width: client.width, available: workArea, density: preferences.density, textScale });
  // The status area is an empty slot until T138, so it takes no rows here.
  const fit = { client, textScale, density: preferences.density, bandRows, statusArea: 0 };
  const [listHeading, setListHeading] = useState(0);
  const remembered = { ...fit, tray: panes.tray ?? tray.default };
  const clamped = clampPanes({ ...remembered, conflicts: conflicted > 0, listHeading });
  const history = historyFit({ ...fit, referencesShown });
  const content = workArea - reservedBandRows(bandRows) * m.bandRow;
  const detailsBounds = dockBounds({ width: client.width, available: content, density: preferences.density, textScale });
  const resizable = profile !== "constrained";
  // Feature 004 plan.md D15: the commit workspace lives in the Commit view, so every History dock content takes the details height.
  const dockHeight = Math.min(Math.max(panes.detailsDock ?? detailsBounds.default, detailsBounds.min), detailsBounds.max);
  const sideBounds = profile === "constrained" ? null : sidebarBounds(profile, client.width);
  const sideWidth = sideBounds === null ? 0 : Math.min(Math.max(panes.sidebar, sideBounds.min), sideBounds.max);
  const markers = environment !== null && hasMarkers(environment);
  // The work area scrolls only when the constrained pane minima do not fit, or below the recovery markers, which no floor reserves.
  const scrolls = markers || (view === "commit" ? clamped.scrolls === true : history.scrolls);
  // The flexible row keeps a minimum height only while the work area scrolls. Otherwise it absorbs a shortfall, so the fixed panes stay in view.
  // The recovery markers first take the spare height of the diff above its profile minimum. So the Commit button stays in view.
  const diffMin = Math.min(clamped.comparison, profile === "wide" ? m.wideComparisonMin : profile === "narrow" ? m.narrowComparisonMin : m.reducedPaneMin);
  const flexible = `minmax(${scrolls ? diffMin : 0}px, 1fr)`;
  const statusAreaMax = statusAreaHeight({ content: Number.POSITIVE_INFINITY, client, textScale, density: preferences.density, bandRows });

  // The states that block mutations (plan.md "Required visible states": Busy, State unknown, Conflicted/unfinished operation, Limited output).
  const running = operation !== null && operation.response === null;
  // Feature 013 plan.md D7: other Git actions and the repository switch wait during a save, also during a save without the status operation. The status bar and Cancel stay on `running`.
  const waiting = running || detachedSaves > 0;
  // 005 SC-009: the sidebar reads the busy state through a getter, so a run does not render it.
  const operationRunning = useLatest(() => waiting);
  // Spec FR-103 and SC-017: the dock names the conflicted count only in the states of the conflict row, and only from a complete read. Feature 010 plan.md D6 adds a cherry-pick and a revert.
  const conflictCount = loading || !IN_APP_STATES.includes(workspace.operationState) ? 0 : conflicted;
  // Data-model 001 §2: `refreshing` and `reconciling` end without a user action, so they are not State unknown (plan.md "State unknown").
  // A restarted service session stays State unknown until Refresh (plan.md "State unknown").
  const recoveryState = workspace?.recoveryState;
  const stateBlocked: Blocked = state.blocked ? (!state.sessionBlocked && (recoveryState === "refreshing" || recoveryState === "reconciling") ? recoveryState : "unknown") : workspace !== null ? operationBlock(workspace.operationState) : null;
  const blocked: Blocked = running ? (operation.kind === "applyFile" ? "busy" : "running") : waiting ? "running" : stateBlocked;
  const blockedReason = blocked === null ? null : BLOCKED_TEXT[blocked];
  const readBlocked: Blocked = loading ? "loading" : workspace.completeness.state !== "complete" ? "incomplete" : null;
  const stagingBlocked: Blocked = blocked ?? readBlocked;
  // Feature 023 spec FR-043: the service allows Stage and Unstage only at this stop of a rebase.
  const editStop = workspace?.operationState === "rebasing" && workspace.rebase?.kind === "edit";
  const onEnded = (kind: "applyHunk" | "applyFile" | "commit" | "updateSubmodules" | "sync", response: BridgeResponse) => requests.mutationEnded(kind, response);
  const shownTracking = tracking !== null && tracking.repositoryId === repositoryId ? tracking : null;
  const entries = shownTracking?.entries ?? null;
  const trackingFailure = shownTracking?.failure ?? null;
  const labels = useMemo(() => trackingLabels(entries, state.refs), [entries, state.refs]);
  // Plan.md D8: the toolbar uses the `*` entry of the checked-out branch.
  const currentEntry = currentHead !== null && currentHead.state === "branch" ? (entries?.find((e) => e.current && `refs/heads/${e.name}` === currentHead.target && e.objectId === currentHead.oid) ?? null) : null;
  const currentLabel = currentEntry === null ? null : (labels.get(currentEntry.name) ?? null);
  // The reason that blocks every sync action: a running mutation, an unknown state, or the reconcile read after a mutation.
  // The sync controls show the running and the reconcile reason only in the tooltip (plan.md D12).
  const stateReconciling = stateBlocked === "reconciling";
  const stateSyncBlock = waiting ? BLOCKED_TEXT.running : stateReconciling ? RECONCILING_REASON : state.blocked ? BLOCKED_TEXT.unknown : null;
  const syncBlock = stateSyncBlock ?? (state.reconciling ? RECONCILING_REASON : null);
  // A running mutation or a state-unknown read comes first, so the reconcile reason then is no quiet reason.
  const reconciling = !waiting && (stateReconciling || (state.reconciling && stateSyncBlock === null));
  const quietSync = quietReason(waiting, reconciling);
  // FR-026: the notice offers Push only when the newest counts prove that the branch has every commit of the push destination.
  const pushReady = currentEntry !== null && currentLabel !== null && currentEntry.upstream === sync.notice?.trackingRef && currentEntry.track.state === "counts" && currentEntry.track.behind === 0;
  const pushNotice = sync.notice?.kind === "pulled" && !pushReady ? { ...sync.notice, kind: "rejected" as const } : sync.notice;
  const upstreamState = currentEntry === null ? null : currentEntry.upstream === null ? "none" : "set";
  const reasons = syncReasons(currentHead, workspace?.operationState ?? null, upstreamState, syncBlock);
  // Commit and push waits for its own reconcile read before the push review, so the read does not block it.
  const commitPushReason = syncReasons(currentHead, workspace?.operationState ?? null, upstreamState, stateSyncBlock).commitPushReason;
  const runSync = useRef<(control: "fetch" | "pull" | "push") => void>(() => {});
  runSync.current = (control) => {
    if (state.repository === null) return;
    if (control === "fetch" && reasons.fetchReason === null) sync.run({ action: "fetch" });
    if (control === "push" && reasons.pushReason === null) sync.run({ action: "push" });
    const main = syncSettings.action;
    if (control === "pull" && main !== null && actionReason(reasons, main) === null) sync.run(pullAction(main).payload);
  };
  // Plan D15 running rule: a running mutation blocks the 004 actions with the 003 running reason.
  const mutationReason = waiting ? RUNNING_REASON : blockedReason;
  // 003 plan D12: the menus show the running and the reconcile reason only in the tooltip.
  const quietMutation = waiting || stateBlocked === "reconciling";
  // Feature 019 spec FR-051: the sidebar and branch menu items of the selected-branches scope.
  const shownRefs = historyScope === "selected" ? historyRefs : null;
  const shownHistory = useMemo(() => ({ selected: shownRefs, setRefs: (refs: readonly string[]) => void historyView.setRefs(refs) }), [shownRefs, historyView]);
  // Feature 023 plan.md D12: the interactive rebase editor takes the dock. The other openers ask through `yieldDock`.
  const rebase = useRebase({
    bridge: actionBridge,
    askTrust,
    target: requests.target,
    worktreeKey,
    snapshotId: workspace?.snapshotId ?? null,
    generation: workspace?.generation ?? 0,
    branch: currentHead?.state === "branch" ? currentHead.target : null,
    blockedReason: mutationReason,
    operationRunning: quietMutation,
    rowHeight: m.row,
    textScale,
    onOperation: setOperation,
    onEnded: (response) => store.ended("runWorkbench", response),
  });
  const openRebase = (oid: string, opener: Element | null) => {
    // The menu opens on the selected row, so its page holds the subject.
    const { selection } = historyView.getState();
    const found = selection === null || selection.index === null ? undefined : historyView.row(selection.index);
    const title = found?.oid === oid ? (found.subject ?? "") : "";
    rebase.guard(() => {
      worktrees.closeAdd();
      submoduleManage.closeAdd();
      branches.closePanel();
      setIntegrate(null);
      setStash(null);
      setCommandLog(null);
      rebase.open({ oid, title, opener });
    });
  };

  // Feature 018 plan.md D6. The full text stays in the tooltip when the status bar cuts it.
  const pullRequests = usePullRequests({
    bridge,
    repositoryId,
    onNotice: (text) => {
      if (!leftRepository())
        setNotice(
          text === null ? null : (
            <TextTooltip text={text}>
              <span className="select-text">{text}</span>
            </TextTooltip>
          ),
        );
    },
    onRefusal: setPaneStatus,
  });
  const headPull = headPullRequest(currentHead, branchName, pullRequests);
  const branches = useBranchActions({
    bridge: actionBridge,
    askTrust,
    target: requests.target,
    repositoryId,
    refsDigest,
    onOperation: setOperation,
    workbench: store,
    head: currentHead,
    blockedReason: mutationReason,
    blockedRunning: quietMutation,
    onNotice: setNotice,
    onRefusal: setPaneStatus,
    onMerge: (entry, opener) => openIntegrate({ action: "merge", ref: entry.ref, name: entry.name }, opener),
    onRebase: (entry, opener) => openIntegrate({ action: "rebase", ref: entry.ref, name: entry.name }, opener),
    onAddWorktree: (selection, opener) => worktrees.startAdd(opener, selection),
    onOpenWorktree: (path) => void (repositoryId === null ? undefined : leaveGuard(() => void bridge.openWorktree({ repositoryId, path }).then(openedWorktree))),
    push: { reason: quietSync ?? reasons.pushReason, quiet: quietSync !== null, run: () => runSync.current("push") },
    onShowBranchHistory: () => void historyView.setScope("current"),
    shownHistory,
    sync,
    // Feature 017 plan.md D5 and D6: a branch panel takes the dock from the other docked panels.
    onPanel: () => {
      worktrees.closeAdd();
      setStash(null);
      setIntegrate(null);
      setCommandLog(null);
      submoduleManage.closeAdd();
      rebase.yieldDock(() => branches.closePanel());
    },
    onCompare: openComparison,
    pullRequests,
  });
  // Feature 017 plan.md D1 to D4: the tag menu of a sidebar tag row or a History tag label, and its actions. Spec FR-017: only a running mutation blocks them.
  const tagActions = useTagActions({ bridge: actionBridge, askTrust, target: requests.target, repositoryId, running: waiting, onOperation: setOperation, onNotice: setNotice, workbench: store, sync, shownHistory });
  const onTagAction = useLatest(tagActions.onTag);
  // A label can be older than the references. It acts only while its tag still gives the commit of its row.
  const onTagLabel: NonNullable<HistoryListProps["onLabelMenu"]> = (label, commit, action, anchor, byKey) => {
    if (state.refs === null) return setNotice(state.refsFailure === null ? REFS_LOADING : refsRefusalText(state.refsFailure));
    const entry = state.refs.refs.find((r) => r.kind === "tag" && r.name === label.name && r.invalidUtf8 === label.invalidUtf8 && r.commitId === commit);
    if (entry === undefined) return setNotice(REFS_CHANGED);
    tagActions.onTag(entry, action, anchor, byKey);
  };
  // Feature 015 plan.md D10: the stash row menu, the popovers, the Drop dialog, and the outcomes.
  const stashActions = useStashActions({
    bridge: actionBridge,
    askTrust,
    target: requests.target,
    repositoryId,
    list: stashList,
    blockedReason: mutationReason,
    blockedRunning: quietMutation,
    onOperation: setOperation,
    onNotice: setNotice,
    workbench: store,
  });
  // Feature 024 spec FR-005 and FR-006: staged and unstaged entries are tracked changes. With a conflicted entry, the review refuses with `CONFLICTED` first, as `bisect.ts` does.
  const trackedChanges = !state.entries.some((e) => e.category === "conflicted") && state.entries.some((e) => e.category === "staged" || e.category === "unstaged");
  const operationState = workspace?.operationState ?? "normal";
  // Feature 010 plan.md D1 and D13: the History commit menu. It blocks with the reason of the 004 actions.
  const commitMenu = useCommitActions({
    bridge: actionBridge,
    askTrust,
    target: requests.target,
    repositoryId,
    head: currentHead,
    blockedReason: mutationReason,
    blockedRunning: quietMutation,
    onOperation: setOperation,
    onNotice: setNotice,
    workbench: store,
    branches,
    stashGroup: stashActions.historyGroup,
    fixup: {
      read: (oid) => {
        const target = requests.target();
        return target === null ? null : bridge.readFixupTarget(target, { oid });
      },
      operationState,
      amendEdited: commitState.amend !== null && commitState.amend.text !== commitState.amend.message,
      subjectOf: (oid) => {
        const at = historyView.getState().selection?.index ?? null;
        const row = at === null ? undefined : historyView.row(at);
        return row?.oid === oid ? (row.subject ?? "") : "";
      },
      onTarget: openFixup,
    },
    bisect: { fact: workspace?.bisect ?? null, state: state.bisect, reading: state.bisectReading, trackedChanges, operationState },
    findInFiles: (oid) => {
      const viewId = historyView.getState().view?.viewId;
      if (viewId !== undefined) openFind({ kind: "commit", viewId, oid });
    },
    picked: () => historyView.getState().picked,
    compare: { marked: compareMarked, onMark: (oid) => setCompareMark(oid === null ? null : { repository: state.repository, oid }), onCompare: openComparison },
    rebaseOnto: openRebase,
  });
  // Feature 024 plan.md D6: the bar shows while the fact is not `none`, from the first `readBisect` state on.
  const bisectState = workspace === null || workspace.bisect === "none" ? null : state.bisect;
  const bisectBar =
    bisectState === null ? null : (
      <BisectBar
        bisect={bisectState}
        busy={state.bisectReading}
        running={waiting}
        trackedChanges={trackedChanges}
        operationState={operationState}
        onMark={(mark) => bisectState.head !== null && commitMenu.bisect.mark(bisectState.head, mark)}
        onNext={commitMenu.bisect.next}
        onSelect={(oid) => void selectCommit(oid)}
        onRefresh={requests.refreshBisect}
        onStop={() => commitMenu.bisect.stop(document.activeElement)}
      />
    );
  // Feature 004 WP21 (spec FR-049 to FR-057): the worktree button, the sidebar Worktrees group, and the Add worktree panel.
  const worktrees = useWorktreeActions({
    bridge: actionBridge,
    askTrust,
    target: requests.target,
    repositoryId,
    refsDigest,
    workbench: store,
    worktreeRoot: path,
    start: panel === "details" && kept !== null ? kept : currentHead === null || currentHead.state === "unborn" ? null : currentHead.oid,
    blockedReason: mutationReason,
    blockedRunning: quietMutation,
    running: waiting,
    onOperation: setOperation,
    onNotice: setNotice,
    onOpen: (worktree) => void (repositoryId === null ? undefined : leaveGuard(() => void bridge.openWorktree({ repositoryId, path: worktree }).then(openedWorktree))),
    onDock: () => {
      setIntegrate(null);
      setStash(null);
      setCommandLog(null);
      submoduleManage.closeAdd();
      branches.closePanel();
      store.setView(viewKey, "history");
      rebase.yieldDock(() => worktrees.closeAdd());
    },
  });
  // Feature 025 plan.md D1 to D6: Add submodule, Synchronize submodule URLs, Initialize submodule, and Remove submodule.
  const submoduleManage = useSubmoduleManage({
    bridge: actionBridge,
    askTrust,
    target: requests.target,
    repositoryId,
    blockedReason: mutationReason,
    running: waiting,
    onOperation: setOperation,
    // Feature 025 spec FR-006: the reconcile read after each run lists the submodule rows again.
    onEnded: (response) => submoduleUpdate.refreshed(store.ended("runWorkbench", response)),
    onNested: (added) => setNestedAdds((list) => [...list, added]),
    onDock: () => {
      setIntegrate(null);
      setStash(null);
      setCommandLog(null);
      worktrees.closeAdd();
      branches.closePanel();
      store.setView(viewKey, "history");
      rebase.yieldDock(() => submoduleManage.closeAdd());
    },
    onCancel: () => statusRegion.current?.requestCancel(),
  });
  const trackingCount =
    // Feature 004 plan "Top bar row": on a detached HEAD, the branch button and the sync reason line state it.
    currentHead === null || currentHead.state === "detached" ? null : trackingFailure !== null ? (
      <span data-slot="tracking-count" className="shrink-0 text-muted-text">
        {trackingFailure}
      </span>
    ) : (
      <TrackingCount label={currentLabel} upstream={currentEntry?.upstream ?? null} />
    );
  const staging: Staging = {
    bridge,
    target: state.repository !== null && state.capability !== null ? { repositoryId: state.repository.repositoryId, repositoryGeneration: state.capability.repositoryGeneration } : null,
    blocked: editStop && blocked === "operation" ? readBlocked : stagingBlocked,
    revertBlocked: stagingBlocked,
    trust: trust?.report ?? null,
    eligibility: workspace?.hunkEligibility,
    fileReasonId,
    reasons: [
      { id: fileReasonId, ...fileReason },
      { id: paneReasonId, ...paneReason },
    ],
    onFileReason: (text, quiet = false) => setFileReason({ text, quiet }),
    onPaneReason: (text, quiet = false) => setPaneReason({ text, quiet }),
    onOperation: (op) => {
      // A new file action replaces the output of the last failed one.
      if (op.kind === "applyFile" && op.response === null && op.progress === null) setFileFailure(null);
      // The status text of the resolve view asks for this action on this file.
      if (op.direction === "resolve" && (op.response?.state === "succeeded" || op.response?.state === "completed-with-effects")) showPaneStatus((p) => (p?.conflicted !== undefined && p.conflicted === op.pathBytes ? null : p));
      setOperation(op);
    },
    onEnded,
    onFileFailed: (file, response) => setFileFailure({ file, response }),
    fileFailure,
    onHunkSucceeded: (file, ordinal, patch) => {
      // plan.md: a successful hunk action clears the hunk selection and selects no other hunk.
      setAnchor({ file, ordinal, patch });
      requests.selectHunk(null);
    },
    anchor,
    runRevert: (target, payload, onProgress) => requests.run((report) => shell.runWorkbench(target, payload, report), onProgress, true),
    stepRef,
    toolbarSuccess,
    onToolbarSuccess: (entryId) => setToolbarSuccess({ entryId }),
  };
  // Feature 012 plan.md D10: the History revert actions bind the shown status read (research.md R6, T029).
  // Without a read, or while a status page or the reconcile read is not complete, the 008 busy reason blocks them and no review starts.
  const historyRepository = state.repository === null || workspace === null ? null : { repositoryId: state.repository.repositoryId, repositoryGeneration: workspace.generation };
  const historyRevert: HistoryRevert | undefined =
    state.repository === null
      ? undefined
      : {
          reason: waiting ? RUNNING_REASON : workspace === null ? BLOCKED_TEXT.loading : stagingBlocked !== null ? BLOCKED_TEXT[stagingBlocked] : deleteBlock(workspace.operationState, conflicted),
          quiet: waiting,
          review: async (payload, label, files, refusal) => {
            if (historyRepository === null || workspace === null) return null;
            setPaneStatus(null);
            const full = { ...payload, snapshotId: workspace.snapshotId } as Parameters<Staging["bridge"]["reviewWorkbench"]>[1];
            const response = await trackRevertReview(staging, label, files, (onProgress) => bridge.reviewWorkbench(historyRepository, full, onProgress), refusal, unavailableText(payload.action));
            const result = response.result as { action?: unknown; workbenchToken?: unknown; plan?: unknown } | undefined;
            return response.state === "succeeded" && result?.action === payload.action && typeof result.workbenchToken === "string" && result.plan !== undefined ? { token: result.workbenchToken, plan: result.plan } : null;
          },
          run: async (action, token, label, outcome) =>
            historyRepository === null ? null : trackRevertRun(staging, (operation, response) => store.ended(operation, response, action), historyRepository.repositoryId, token, label, outcome, runningText(action)),
          onStatus: setPaneStatus,
        };
  const onHistoryPanes = (next: Partial<typeof historyPanes>) => {
    setHistoryPanes((p) => ({ ...p, ...next }));
    if (next.layout === undefined && next.order === undefined) return;
    if (typeof localStorage !== "undefined") writeHistoryOrder(localStorage, { key: next.order ?? historyPanes.order, layout: next.layout ?? historyPanes.layout });
  };
  /**
   * Feature 013 plan.md D12 "Busy line": `request` shows `text` until its first `clear` call or its end.
   * `clear` removes only this line, so the end of another action, or a diff tool response hours later, keeps a later line.
   */
  const busy =
    (text: string, request: (clear: () => void) => Promise<BridgeResponse>) =>
    async (): Promise<BridgeResponse> => {
      const line = { text };
      const clear = () => setBusyLine((shown) => (shown === line ? null : shown));
      setBusyLine(line);
      try {
        return await request(clear);
      } finally {
        clear();
      }
    };
  // Feature 013 plan.md D3: any `openDifftool` end starts a fresh status read. The tools may have changed working files.
  const fileTools: WorkbenchFileTools = {
    difftool: async (payload) => {
      setPaneStatus(null);
      let operationId: string | null = null;
      const response = await reviewWithTrust(
        busy(FILE_TOOL_TEXT.openingDifftool, (clear) =>
          bridge.openDifftool(payload, (event) => {
            if (event.phase === "difftool") clear();
            const open = event.phase === "difftool" ? event.counters?.open : undefined;
            if (open === undefined || event.operationId === undefined) return;
            const id = event.operationId;
            operationId = id;
            // The service starts every child before the first one ends, so `open` reaches 0 only after the last tool.
            setDifftools(({ [id]: _, ...rest }) => (open === 0 ? rest : { ...rest, [id]: open }));
          }),
        ),
        FILE_TOOL_TRUST.openDifftool,
        askTrust,
      );
      if (operationId !== null) {
        const id: string = operationId;
        setDifftools(({ [id]: _, ...rest }) => rest);
      }
      refresh();
      const text = difftoolText(response, "Open with difftool");
      if (text !== null) setPaneStatus(text);
    },
    open: async (payload, label) => {
      setPaneStatus(null);
      const response = await reviewWithTrust(busy(payload.version === "revision" ? FILE_TOOL_TEXT.copyingVersion : FILE_TOOL_TEXT.openingFile, () => bridge.openFile(payload)), FILE_TOOL_TRUST.openFile, askTrust);
      const text = openFileText(response, label, payload.version);
      if (text !== null) setPaneStatus(text);
    },
  };
  const toolRepository = state.repository?.repositoryId ?? null;
  const VERSION_LABEL = { working: { edit: "Edit working file", open: "Open working file", openWith: "Open working file with…" }, revision: { edit: "Open this version", open: "Open this version", openWith: "Open this version with…" } } as const;
  /** Feature 013 plan.md D8 and D9: a review, then the run, then the fresh read of `ended`. */
  async function fileMutation(payload: Parameters<ToolBridge["reviewWorkbench"]>[1], label: string, refusal: (response: BridgeResponse) => string, outcome: (response: BridgeResponse) => string): Promise<string | null> {
    if (historyRepository === null || staging === undefined) return null;
    setPaneStatus(null);
    // Plan.md D12 "Busy line": the line clears before `trackOperation` reports the start of the run.
    const review = await busy(label, () => bridge.reviewWorkbench(historyRepository, payload))();
    const result = review.result as { action?: unknown; workbenchToken?: unknown } | undefined;
    if (review.state !== "succeeded" || result?.action !== payload.action || typeof result.workbenchToken !== "string") return refusal(review);
    const token = result.workbenchToken;
    const response = await trackOperation("runWorkbench", undefined, (onProgress) => bridge.runWorkbench({ repositoryId: historyRepository.repositoryId }, { workbenchToken: token, start: true }, onProgress), (op) =>
      staging.onOperation({ ...op, texts: [label, label, label], ...(op.response === null ? {} : { outcome: outcome(op.response) }) }),
    );
    store.ended("runWorkbench", response, payload.action);
    return null;
  }
  const historyTools: FileTools | undefined =
    toolRepository === null || workspace === null
      ? undefined
      : {
          wsl: workspace.location.kind === "wsl",
          root: workspace.identity.worktreeRoot,
          block: historyRevert?.reason ?? null,
          quiet: historyRevert?.quiet ?? false,
          difftool: (source, variant) => fileTools.difftool({ repositoryId: toolRepository, source, variant }),
          open: (source, version, verb) => fileTools.open({ repositoryId: toolRepository, source, version, verb }, VERSION_LABEL[version][verb]),
          save: async (changesId, fileIds, path) => {
            // Tasks.md T108: the status bar holds one operation, so Save starts nothing while one runs (004 plan.md D15 running rule).
            if (waiting) return;
            setPaneStatus(null);
            setNotice(null);
            const name = path === null ? undefined : path.slice(path.lastIndexOf("/") + 1);
            const label = fileIds.length > 1 ? `Save ${fileIds.length.toLocaleString("en-US")} files…` : "Save as…";
            const text = saving(fileIds.length);
            const texts: [string, string, string] = [actionName(label), text, actionName(label)];
            // Plan.md D7 and D12 "Busy line": the shell forwards the request only after its dialog returns, so the first progress event ends the busy line and starts the status operation with Cancel.
            const held: { op: StatusOperation | null } = { op: null };
            const response = await reviewWithTrust(
              busy(text, async (clear) => {
                const start: StatusOperation = { requestId: crypto.randomUUID(), kind: "runWorkbench", texts, running: text, progress: null, response: null };
                // Plan.md D12 note of 2026-12-11: the first event decides. An operation that holds the status bar keeps it, and this save runs without Cancel.
                let free: boolean | undefined;
                let r: BridgeResponse;
                try {
                  r = await bridge.saveFiles({ repositoryId: toolRepository, changesId, fileIds, ...(name ? { defaultName: name } : {}) }, (event) => {
                    if (free === undefined) {
                      free = shownOperation.current?.response !== null;
                      if (!free) setDetachedSaves((n) => n + 1);
                    }
                    if (!free) return;
                    clear();
                    held.op = { ...(held.op ?? start), progress: event };
                    staging.onOperation(held.op);
                  });
                } finally {
                  if (free === false) setDetachedSaves((n) => n - 1);
                }
                // The service checks trust after `accepted`. The trust prompt runs without the operation, and a second request starts its own.
                if (held.op !== null && needsTrust(r)) {
                  held.op = null;
                  showOperation(null);
                }
                return r;
              }),
              FILE_TOOL_TRUST.saveFiles,
              askTrust,
            );
            let shown: ReturnType<typeof saveText> = null;
            try {
              shown = saveText(response, label, path);
            } catch (error) {
              // The status operation must end. Without a result text, it shows the 001 failure text of `response`.
              if (held.op === null) throw error;
            }
            if (held.op !== null) return staging.onOperation({ ...held.op, response, ...(shown === null ? {} : { outcome: shown.text, ...(shown.paths === undefined ? {} : { lines: shown.paths, opens: true }) }) });
            if (shown === null) return;
            // Another operation can hold the status bar (plan.md D12 note of 2026-12-11), so the text goes to the pane status without the list.
            // Only the `exists` text has `paths`. Plan.md D7: the pane status then shows its text without a list.
            if (shown.paths === undefined || shownOperation.current?.response === null) return setPaneStatus(shown.paths === undefined ? shown.text : FILE_TOOL_TEXT.existsNoList);
            // Plan D12 `exists` (board 14 d): the status bar holds one line, so the status area shows the text and the list.
            staging.onOperation({ requestId: crypto.randomUUID(), kind: "runWorkbench", texts: [label, label, label], outcome: shown.text, lines: shown.paths, opens: true, progress: null, response });
          },
          reveal: async (source, path, folder) => {
            setPaneStatus(null);
            const response = await bridge.revealPath({ repositoryId: toolRepository, source, ...(folder === undefined ? {} : { folder }) });
            if (response.state === "succeeded") return;
            // The 005 texts of `fileActions().reveal`. The service already retried once with the parent folder (plan.md D10).
            const reason = (response.result as { reason?: unknown } | undefined)?.reason;
            setPaneStatus(response.code === "UNKNOWN_TARGET" && reason === "absent" ? `${path} does not exist. Select Refresh (F5).` : `Show in Explorer did not complete: ${response.code ?? response.state}`);
          },
          rename: (source, from, to) =>
            fileMutation(
              { action: "rename-file", snapshotId: workspace.snapshotId, ...source, to: utf8Base64(to) },
              "Rename / move",
              (r) => toolRefusal(r, "Rename / move", to),
              (r) => renameText(r, "Rename / move", from, to),
            ),
          stopTracking: (source, path) =>
            void fileMutation(
              { action: "stop-tracking", snapshotId: workspace.snapshotId, ...source },
              "Stop tracking",
              (r) => toolRefusal(r, "Stop tracking"),
              (r) => stopText(r, "Stop tracking", path),
            ).then((refusal) => refusal !== null && setPaneStatus(refusal)),
          onStatus: setPaneStatus,
        };
  // Feature 014: the path filter, the File tree, and the T, F, and H keys of the History file list.
  const pathTools: PathTools | undefined =
    state.repository === null
      ? undefined
      : {
          filterPaths: historyPaths,
          tree: commitTree,
          onStatus: setPaneStatus,
          onPaths: (paths, tool) => {
            setPaneStatus(null);
            void historyView.setPaths(paths);
            // Spec FR-017: H moves the focus to the History list. F keeps it (spec FR-006).
            if (tool === "fileHistory") sections.current?.querySelector<HTMLElement>("[data-history-list]")?.focus();
          },
          historyList: () => sections.current?.querySelector<HTMLElement>("[data-history-list]") ?? null,
        };
  const pane: WorkbenchPaneProps = {
    fileTools,
    state,
    requests,
    density: preferences.density,
    profile,
    textScale,
    menuOpen: menuOpen !== null,
    modalOpen,
    onStatus: setPaneStatus,
    historyListMin: history.listMin,
    onListHeading: setListHeading,
    selected: kept,
    onSelectRow,
    onActivateRow,
    staging,
    history: historyView,
    filterRef,
    filesFilterRef,
    tracking: labels,
    workbench: store,
    branches,
    onTagLabel,
    commitMenu,
    marked: compareMarked,
    stashShown: stashEntry !== null,
    onTrustReads: () => void approveTrust("read"),
    askTrust,
    commitActions: {
      ignore,
      onBlame: blameEntry,
      blameLine,
      onOpenSubmodule: openSubmodule,
      submoduleReason: (pathBytes) => openSubmoduleReason(submoduleUpdate.rows, pathBytes, parents.length),
    },
    submodules: { reader: submoduleReader, work: submoduleWork, change: submoduleChange, current: submoduleCurrent, extra: extraRow, selectExtra: setExtraRow },
  };
  // Feature 004 plan.md D16 "Geometry": the Commit view holds the commit workspace without the references sidebar.
  // The narrow profile starts at 960 DIPs, so the lists always fit beside the diff there.
  const commitProfile = profile === "constrained" ? "constrained" : "wide";
  const laneBounds = paneBounds("fileLane", { width: client.width, available: workArea, density: preferences.density, textScale });
  const lane = Math.min(Math.max(panes.fileLane, laneBounds.min), laneBounds.max);
  const trayHeight = clamped.tray;
  const bandHeight = clamped.fileBand ?? band.default;
  const grid: CSSProperties =
    commitProfile === "wide"
      ? {
          gridTemplateColumns: `${lane}px ${m.splitter}px minmax(0, 1fr)`,
          gridTemplateRows: `${flexible} ${m.splitter}px ${trayHeight}px`,
          gridTemplateAreas: '"lane laneSplit comparison" "lane laneSplit traySplit" "lane laneSplit tray"',
        }
      : {
          gridTemplateColumns: "minmax(0, 1fr)",
          gridTemplateRows: `${bandHeight}px 0 ${flexible} 0 ${trayHeight}px`,
          gridTemplateAreas: '"lane" "laneSplit" "comparison" "traySplit" "tray"',
        };

  // plan.md "Status area": the status bar text is the live region, so a start shows there too.
  // Spec FR-048: the Commit view states the counts of a fully loaded status read.
  const showCounts = view === "commit" && workspace !== null && !loading;
  const cut = workspace?.cut === "untracked";
  // One pass over the entries per snapshot. A progress event re-renders the workbench with the same entries.
  const counts = useMemo(() => (showCounts ? countsText(state.entries, cut) : null), [showCounts, state.entries, cut]);
  const statusText = starting !== null ? wslStartingText(starting.distro) : busyLine !== null ? busyLine.text : state.refreshing ? "Refreshing…" : state.blocked && stateBlocked !== "reconciling" ? "State unknown" : (notice ?? (state.repository === null && !restoring ? NO_REPOSITORY : counts));
  const gitVersion = wslGit?.version ?? environment?.detectedVersion ?? null;

  const pushPanel = sync.panel !== null && pushBranch !== null ? <PushPanel branch={pushBranch} plan={sync.panel} onPush={sync.push} onCancel={sync.closePanel} onFocusLost={() => repositoryTrigger.current?.focus()} /> : null;
  // Feature 004 spec FR-029 and plan.md D15 "Commit view layout": the lists on the left, the diff on the right, and the message editor below the diff.
  const commitPanel = (
    <div ref={commitPanelRef} hidden={pushPanel !== null} className="flex h-full min-h-0 flex-col">
      <div className="grid min-h-0 flex-1" style={grid}>
        <div data-section="workingChanges" tabIndex={-1} className="min-h-0 overflow-auto" style={{ gridArea: "lane" }}>
          <ChangesPane {...pane} profile={commitProfile} />
        </div>
        <Splitter
          label={commitProfile === "wide" ? "Resize file lane" : "Resize file band"}
          orientation={commitProfile === "wide" ? "vertical" : "horizontal"}
          value={commitProfile === "wide" ? lane : bandHeight}
          min={commitProfile === "wide" ? laneBounds.min : band.min}
          max={commitProfile === "wide" ? laneBounds.max : band.max}
          onChange={resize(commitProfile === "wide" ? "fileLane" : "fileBand")}
          onCommit={keepPane(commitProfile === "wide" ? "fileLane" : "fileBand")}
          className={resizable ? "[grid-area:laneSplit]" : "hidden"}
        />
        <div ref={comparisonPane} data-section="comparison" tabIndex={-1} className="min-h-0 overflow-auto" style={{ gridArea: "comparison" }}>
          {/* Feature 005 plan.md D15 "Ignore editor": the editor takes the diff region. */}
          <div hidden={ignoreState.editor !== null} className="h-full min-h-0">
            <ComparisonView {...pane} />
          </div>
          {ignoreState.editor === null ? null : <IgnoreEditorMemo store={ignore} onTrust={trustReads} />}
        </div>
        <div className="[grid-area:traySplit]">
          <Splitter label="Resize commit tray" orientation="horizontal" value={trayHeight} min={tray.min} max={tray.max} reverse onChange={resize("tray")} onCommit={keepPane("tray")} className={resizable ? undefined : "hidden"} />
        </div>
        <div data-section="composer" tabIndex={-1} className="min-h-0 overflow-auto border-t border-divider p-2" style={{ gridArea: "tray" }}>
          <CommitTray
            bridge={actionBridge}
            target={state.repository !== null && workspace !== null ? { repositoryId: state.repository.repositoryId, repositoryGeneration: workspace.generation } : null}
            snapshotId={workspace?.snapshotId ?? null}
            worktreeKey={worktreeKey}
            drafts={drafts}
            head={workspace?.head ?? null}
            staged={staged}
            // Plan.md D15 "Limited status": a cut inside the untracked records keeps Commit available, because its review reads the staged scope.
            status={loading ? "loading" : workspace.completeness.state !== "complete" && workspace.cut !== "untracked" ? "incomplete" : null}
            blocked={blocked}
            requestTrust={(report) => {
              setTrust({ report });
              return askTrust("commit");
            }}
            trustReason={declined !== null && trust !== null && trustBeforeReview(trust.report) ? COMMIT_TRUST_TEXT : null}
            onOperation={onCommitOperation}
            onEnded={(response) => onEnded("commit", response)}
            fieldRef={messageField}
            commitRef={commitButton}
            onPush={(expectBranch) => sync.run({ action: "push", expectBranch })}
            pushReason={commitPushReason}
            operationState={workspace?.operationState}
            editStop={editStop}
            amend={{ value: commitState.amend, onChange: (amend) => store.setCommitView(viewKey, { amend }) }}
            session={{ value: commitState, read: store.commitView, onChange: (key, patch) => store.setCommitView(key, patch), choose: store.choose }}
            spelling={spelling}
          />
        </div>
      </div>
    </div>
  );

  // The Commit view shows the push panel and the commit workspace. The dock of the hidden History view then holds neither.
  const inCommitView = view === "commit";
  // Plan.md D15 and O-11: the Working directory and Index rows dock a summary. Enter or a double-click on the row opens the Commit view.
  // 001 FR-005: the switch hides the focused History view, so focus moves to the Changes Tab-stop row, else to Filter files.
  // Focus that is already in the shown Commit view stays, such as the push panel focus.
  const focusCommitEntry = () => {
    const active = document.activeElement;
    if (active?.closest('[data-view="commit"]') && !active.closest("[hidden]")) return;
    (sections.current?.querySelector<HTMLElement>('[data-file-tree="changes"] [role="treeitem"][tabindex="0"]') ?? filesFilterRef.current)?.focus();
  };
  const commitEntryPending = useRef<(() => void) | null>(null);
  const openCommitView = () => {
    if (inCommitView) return focusCommitEntry();
    commitEntryPending.current = focusCommitEntry;
    store.setView(viewKey, "commit");
  };
  // Feature 020 plan.md D8 "Focus": the message editor for a squash, Commit for a fixup. The push panel would hide the commit workspace.
  function openFixup(fixup: FixupTarget) {
    store.setCommitView(viewKey, { fixup, amend: null, notice: null });
    sync.closePanel();
    commitEntryPending.current = () => (fixup.kind === "squash" ? messageField : commitButton).current?.focus();
    store.setView(viewKey, "commit");
  }
  useLayoutEffect(() => {
    if (commitEntryPending.current === null || !inCommitView) return;
    const focus = commitEntryPending.current;
    commitEntryPending.current = null;
    focus();
  });
  // Feature 004 spec FR-106: the first Conflicted row in tree order gets the selection, its resolve view, and the focus.
  // From History, the focus effect above moves the focus after the view switch.
  const resolveConflicts = () => {
    const first = conflictedRows(requests.state().entries)[0];
    if (first?.kind !== "file") return;
    if (requests.state().selection?.entryId !== first.entry.entryId) requests.selectEntry(first.entry.entryId);
    if (inCommitView) return sections.current?.querySelector<HTMLElement>(`[data-file-tree="conflicted"] [role="treeitem"][data-entry-id="${first.entry.entryId}"]`)?.focus();
    focusReturn.current = { pathBytes: first.entry.pathBytes, category: first.entry.category };
    store.setView(viewKey, "commit");
  };
  const onHistoryKey = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Enter" || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || isEditable(event.target as HTMLElement)) return;
    const list = (event.target as HTMLElement).closest<HTMLElement>("[data-history-list]");
    const active = list === null ? null : document.getElementById(list.getAttribute("aria-activedescendant") ?? "");
    const id = active?.dataset.rowId;
    if (id === WORKING_ROW || id === INDEX_ROW) openCommitView();
  };
  const onHistoryDoubleClick = (event: ReactMouseEvent<HTMLElement>) => {
    const id = (event.target as HTMLElement).closest<HTMLElement>("[data-row-id]")?.dataset.rowId;
    if (id === WORKING_ROW || id === INDEX_ROW) openCommitView();
  };
  // Plan D15 "Docked panel": a docked panel takes its content height, at most 60% of the work area.
  const integrateDocked = integrate !== null && integrate.key === viewKey && headRef !== null;
  const stashDocked = stash !== null && stash.key === viewKey;
  // Plan.md D4: no read while the log is not shown. The Settings view, the clone panel, and the Commit view hide the dock without an unmount.
  const historyShown = view === "history" && mainPanel === null;
  const commandLogShown = commandLog !== null && historyShown;
  const docked = integrateDocked || stashDocked || worktrees.addPanel !== null || submoduleManage.addPanel !== null || commandLogShown || branches.panel !== null || rebase.panel !== null;
  const dockedMax = 0.6 * workArea;
  const stashDetailsShown = !inCommitView && pushPanel === null && stashEntry !== null;
  // Feature 026 plan.md D5: a working-tree match shows the "Working file" pane in the dock. The 014 content renderer shows its lines (task T033).
  const workingPane = searchOpen && workingFileShown && !blameOpen && !inCommitView && pushPanel === null;
  // Feature 016 spec FR-033 and FR-036a: the comparison takes the details pane, also with no History row selected.
  const comparisonShown = !inCommitView && pushPanel === null && !blameOpen && compareShown !== null;
  const dock = (
    <DockRegion
      panel={
        rebase.panel !== null ? (
          rebase.panel
        ) : branches.panel !== null ? (
          branches.panel
        ) : stashDocked && !integrateDocked ? (
          <StashPanel
            key={stash.opened}
            liveTarget={requests.target}
            askTrust={askTrust}
            bridge={actionBridge}
            target={state.repository !== null && workspace !== null ? { repositoryId: state.repository.repositoryId, repositoryGeneration: workspace.generation } : null}
            blockedReason={mutationReason}
            operationRunning={waiting}
            onOperation={setOperation}
            onEnded={(response) => store.ended("runWorkbench", response)}
            opener={stash.opener}
            onClose={closeStash}
          />
        ) : !integrateDocked ? (
          (worktrees.addPanel ?? submoduleManage.addPanel ?? (!commandLogShown ? null : <CommandLogPanel bridge={bridge} clock={clock ?? browserClock} opener={commandLog.opener} onClose={() => setCommandLog(null)} />))
        ) : (
          <IntegratePanel
            askTrust={askTrust}
            request={integrate.request}
            branch={headRef}
            liveTarget={requests.target}
            bridge={actionBridge}
            target={state.repository !== null && workspace !== null ? { repositoryId: state.repository.repositoryId, repositoryGeneration: workspace.generation } : null}
            blockedReason={mutationReason}
            operationRunning={waiting}
            onOperation={setOperation}
            onEnded={(response) => store.ended("runWorkbench", response)}
            opener={integrate.opener}
            onClose={() => setIntegrate((open) => (open?.key === viewKey ? null : open))}
          />
        )
      }
    >
      {inCommitView ? null : pushPanel}
      {inCommitView || panel !== "commit" || pushPanel !== null || blameOpen || stashDetailsShown || workingPane || comparisonShown ? null : <WorkingSummary working={working} staged={staged} conflicted={conflictCount} onOpen={openCommitView} onResolve={resolveConflicts} />}
      {/* Feature 005 plan.md D15 "Blame view": the dock shows the commit details of the selected blame line. */}
      {workingPane ? (
        <div data-section="commitDetails" tabIndex={-1} className="flex h-full min-h-0 flex-col">
          <WorkingFilePane search={fileSearch} />
        </div>
      ) : blameOpen ? (
        lineOid === null || pushPanel !== null ? null : (
          <div data-section="commitDetails" tabIndex={-1} className="h-full min-h-0">
            <ViewCommitDetails view={historyView} oid={lineOid} />
          </div>
        )
      ) : comparisonShown ? (
        <div data-section="commitDetails" tabIndex={-1} className="h-full min-h-0">
          <ComparisonPane
            inspection={inspection}
            view={historyView}
            request={compareShown}
            statusKey={workspace?.snapshotId ?? null}
            profile={profile}
            panes={historyPanes}
            onPanes={onHistoryPanes}
            submodules={submoduleReader}
            onTrust={() => approveTrust("read")}
            onSwap={() => {
              const { left, right } = compareShown;
              if (left.kind === "commit" && right.kind === "commit") setComparison({ repository: state.repository, request: { left: right, right: left } });
            }}
            onClose={() => {
              // The Close button unmounts with the pane, so the focus goes to the History list first.
              sections.current?.querySelector<HTMLElement>("[data-history-list]")?.focus();
              setComparison(null);
            }}
          />
        </div>
      ) : stashDetailsShown && stashEntry !== null && stashViews !== null ? (
        <StashDetails
          key={`${stashShown?.position}:${stashEntry.oid}`}
          entry={stashEntry}
          views={stashViews}
          inspections={stashInspections}
          shown={historyShown}
          profile={profile}
          panes={historyPanes}
          onPanes={onHistoryPanes}
          tools={historyTools === undefined ? undefined : { ...historyTools, stash: true }}
          onTrust={() => approveTrust("read")}
          onCommit={(oid) =>
            void selectCommit(oid).then((target) => {
              // The link leaves with the details, so the focus goes to the History list.
              if (target === "found" && (document.activeElement === document.body || document.activeElement?.closest('[data-slot="stash-details"]') != null)) sections.current?.querySelector<HTMLElement>("[data-history-list]")?.focus();
            })
          }
          onBlame={(request, line) => {
            blameReturn.current = null;
            inspection.openBlame(request, line);
          }}
        />
      ) : panel === "details" && kept !== null && pushPanel === null ? (
        <div ref={commitDetailsBox} data-section="commitDetails" tabIndex={-1} className="h-full min-h-0">
          <ViewCommitDetails
            view={historyView}
            oid={kept}
            onRead={() => setDetailsRead(row.epoch)}
            profile={profile}
            width={historyPanes.details}
            onWidth={(details) => setHistoryPanes((p) => ({ ...p, details }))}
            tab={detailsTab}
            onTab={setDetailsTab}
            changes={
              <CommitChanges
                inspection={inspection}
                view={historyView}
                oid={kept}
                profile={profile}
                filterRef={historyFilesRef}
                panes={historyPanes}
                onPanes={onHistoryPanes}
                onTrust={() => approveTrust("read")}
                shown={historyShown}
                submodules={view === "history" ? submoduleReader : undefined}
                revert={historyRevert}
                tools={historyTools}
                paths={pathTools}
                onFindInFiles={historyOpened === null ? undefined : () => openFind({ kind: "commit", viewId: historyOpened.viewId, oid: kept })}
                diffTarget={diffTarget}
                onBlame={(request, line) => {
                  blameReturn.current = null;
                  inspection.openBlame(request, line);
                }}
              />
            }
          />
        </div>
      ) : null}
      {panel === null && pushPanel === null && !blameOpen && !stashDetailsShown && !workingPane && !comparisonShown ? <p className="p-2 text-muted-text">{DOCK_HINT}</p> : null}
    </DockRegion>
  );

  // Feature 004 plan D15 "P2 regions": the Submodules group sits in the sidebar below the references.
  const submodulesGroup =
    workspace === null ? null : (
      <div className="flex max-h-[40%] min-h-0 shrink-0 flex-col border-t border-divider" onFocusCapture={() => void (reviewOpener.current = "group")}>
        <SubmodulesGroup
          update={submoduleUpdate}
          repository={state.repository?.worktreeKey ?? ""}
          runningReason={waiting ? RUNNING_REASON : null}
          blockedReason={stateBlocked === null ? null : BLOCKED_TEXT[stateBlocked]}
          onCancel={() => statusRegion.current?.requestCancel()}
          onTrustReads={() => void approveTrust("read")}
          onOpen={openSubmodule}
          onRefused={setNotice}
          chain={parents.length}
          scrollElement={profile === "constrained" ? referencesElement : undefined}
          hintsSlot={profile === "constrained" ? null : hintsSlot}
          hintsOpen={preferences.keyHintsOpen}
          onHintsOpen={(open) => savePreferences({ ...preferences, keyHintsOpen: open })}
          hintsMin={m.reducedPaneMin}
          manage={{
            onAdd: (opener) => submoduleManage.startAdd(opener),
            onInit: submoduleManage.startInit,
            onSync: (row) => submoduleManage.startSync(row.path, row),
            onRemove: submoduleManage.startRemove,
            lines: submoduleManage.lines,
          }}
        />
      </div>
    );
  // 001 plan.md "References sidebar": the constrained section collapses to its heading row, so the group scrolls with the references there.
  const constrained = profile === "constrained";
  // 005 plan.md D3 "Layout" (012 T088): the open constrained Changes tab gets the height below the history list minimum, so the diff has a definite height.
  // 012 T090: the list then shrinks toward one row while the Dock is below `changesDockMin`. CSS `min-height` wins over `max-height`.
  // 001 plan.md "Constrained sizes" (012 T089): with the Commit tab, the Dock keeps its content height until the list reaches that minimum.
  // 012 T092: the blame view shows the details of the selected blame line in the Dock, so the T089 rule applies there too.
  const detailsInDock = constrained && !docked && pushPanel === null && (blameOpen ? lineOid !== null : stashDetailsShown || comparisonShown || (panel === "details" && kept !== null));
  // Feature 015: the stash details hold lists and a diff, so they take the height of an open Changes tab.
  const changesOpen = detailsInDock && !blameOpen && (stashDetailsShown || comparisonShown || detailsTab === "changes");
  const listFloor = m.paneHeading + history.listMin;
  const refsSidebar = (
    <SidebarAfter
      value={
        state.repository === null ? null : (
          <>
            <WorktreesGroup actions={worktrees} rowHeight={m.row} />
            {constrained ? submodulesGroup : null}
            <StashesGroup list={stashList} rowHeight={m.row} onSelect={(entry) => (historyView.takeTurn(), setComparison(null), setDiffTarget(null), setStashShown({ repository: state.repository, oid: entry.oid, position: entry.position }))} onMenu={stashActions.openMenu} onDrop={(entry) => stashActions.drop(entry, null)} />
          </>
        )
      }
    >
      <ReferencesSidebarMemo
        refs={state.refs}
        failure={state.refsFailure}
        rowHeight={m.row}
        onSelectCommit={selectCommit}
        onNoCommit={noCommit}
        onRefresh={refresh}
        collapsible={profile === "constrained"}
        scrollElement={constrained ? referencesElement : undefined}
        expanded={constrained ? referencesShown : undefined}
        onExpandedChange={constrained ? setReferencesShown : undefined}
        toggleRef={referencesToggle}
        repository={state.repository?.worktreeKey ?? ""}
        onShowBranchHistory={showBranchHistory}
        shownHistory={shownHistory}
        tracking={labels}
        onBranchAction={onBranchAction}
        onTagAction={onTagAction}
        branches={branches.entries}
        remotes={remotes !== null && remotes.repositoryId === repositoryId ? remotes.view : null}
        operationRunning={operationRunning}
        onRemoteAction={onRemoteAction}
        after={SIDEBAR_AFTER}
      />
    </SidebarAfter>
  );
  // Outside the constrained profile, the Submodules group scrolls inside its own region.
  const sidebar =
    submodulesGroup === null || constrained ? (
      refsSidebar
    ) : (
      <div className="flex h-full min-h-0 flex-col">
        {/* Plan D20 "Height": the group wrapper cap of 40% resolves against this inner column. */}
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1">{refsSidebar}</div>
          {submodulesGroup}
        </div>
        <div ref={setHintsSlot} data-slot="key-hints-slot" className="shrink-0" />
      </div>
    );

  const workbench =
    profile === "constrained" ? (
      <div className="flex min-h-0 flex-1 flex-col">
        {/* plan.md "References sidebar": expanded, the section takes the reduced pane minimum and no more height. */}
        {/* plan.md "Section minima": its content keeps its own height and scrolls inside the section, so every group stays reachable. */}
        <div ref={referencesSection} data-section="references" tabIndex={-1} data-references-scroll="" className="shrink-0 overflow-y-auto border-b border-divider" style={{ height: "auto", maxHeight: m.reducedPaneMin }}>
          {/* A block wrapper of content height. The sidebar height then resolves to its content, not to the section height. */}
          <div>{sidebar}</div>
        </div>
        {/* Plan D20 "Keyboard": each null holds the slot of a wide splitter. So React keeps the History and Dock sections across the switch. */}
        {null}
        <div className="flex min-h-0 flex-1 flex-col">
          <section ref={historySection} aria-label="History" data-section="historyList" tabIndex={-1} className={`flex min-h-0 flex-col ${docked ? "overflow-hidden" : ""}`} style={changesOpen ? { flex: "0 0 auto", height: listFloor, maxHeight: `calc(100% - ${m.changesDockMin}px)`, minHeight: m.paneHeading + m.row } : { flex: "1 1 0", minHeight: detailsInDock ? listFloor : docked ? `min(${m.paneHeading + m.row}px, max(0px, 100% - ${m.dockedPanelMin}px))` : undefined }} onKeyDown={onHistoryKey} onDoubleClick={onHistoryDoubleClick}>
            <HistoryListSlot inspection={inspection} onSelectCommit={(oid) => historyView.goToOid(oid)} onBack={blameBack} fileSearch={fileSearch} current={searchScope} targets={searchTargets}>
              <HistoryBar value={bisectBar}>
                <HistoryView {...pane} />
              </HistoryBar>
            </HistoryListSlot>
          </section>
          {null}
          <section aria-label="Dock" className={`flex min-h-0 flex-col border-t border-divider ${docked ? "overflow-y-auto" : ""}`} style={{ flex: changesOpen ? "1 1 0" : detailsInDock || docked ? "0 1 auto" : "0 0 auto", minHeight: m.constrainedDockMin, maxHeight: docked ? dockedMax : undefined }}>
            {dock}
          </section>
        </div>
      </div>
    ) : (
      <div className="grid min-h-0 flex-1" style={{ gridTemplateColumns: `${sideWidth}px ${m.splitter}px minmax(0, 1fr)` }}>
        <div ref={wideReferences} data-section="references" tabIndex={-1} className="min-h-0 border-r border-divider">
          {sidebar}
        </div>
        <Splitter ref={wideSplitter} label="Resize references sidebar" orientation="vertical" value={sideWidth} min={sideBounds!.min} max={sideBounds!.max} onChange={resize("sidebar")} onCommit={keepPane("sidebar")} />
        <div className="flex min-h-0 flex-col">
          <section
            ref={historySection}
            aria-label="History"
            data-section="historyList"
            tabIndex={-1}
            className="flex min-h-0 flex-col"
            style={{ flex: "1 1 0", minHeight: m.historyListMin }}
            onKeyDown={onHistoryKey}
            onDoubleClick={onHistoryDoubleClick}
          >
            <HistoryListSlot inspection={inspection} onSelectCommit={(oid) => historyView.goToOid(oid)} onBack={blameBack} fileSearch={fileSearch} current={searchScope} targets={searchTargets}>
              <HistoryBar value={bisectBar}>
                <HistoryView {...pane} />
              </HistoryBar>
            </HistoryListSlot>
          </section>
          {/* The dock splitter sets the height of the dock content. A docked panel takes its own height, so the splitter hides.
              012 T096: no budget knows the recovery markers or a second header row. The list takes the rest, so it shrinks to its minimum before the Dock gives up the splitter value. */}
          <Splitter
            ref={dockSplitter}
            label="Resize dock"
            orientation="horizontal"
            value={dockHeight}
            min={detailsBounds.min}
            max={detailsBounds.max}
            reverse
            onChange={resize("detailsDock")}
            onCommit={keepPane("detailsDock")}
            className={docked ? "hidden" : undefined}
          />
          <section aria-label="Dock" className={`flex min-h-0 flex-col ${docked ? "border-t border-divider" : ""}`} style={docked ? { flex: "0 0 auto", maxHeight: dockedMax } : { flex: "0 1 auto", height: dockHeight, minHeight: detailsBounds.min }}>
            {dock}
          </section>
        </div>
      </div>
    );

  return (
    <CopyFailed value={() => setNotice(COPY_FAILED_TEXT)}>
      <DiffViewContext value={diffViewContext}>
      <div ref={sections} data-profile={profile} className="flex h-dvh flex-col overflow-clip bg-canvas text-text" onFocus={onSectionFocus}>
        {markers ? (
          <div data-slot="recovery-markers" className="max-h-[40dvh] shrink-0 overflow-y-auto border-b border-divider p-2">
            <RecoveryMarkers environment={environment} onDismissMarker={(markerId) => void dismissMarker(markerId)} />
          </div>
        ) : null}
        {/* Feature 004 plan.md D15 "Top bar row": one row while the controls fit at their text widths. Otherwise the last controls wrap. */}
        <header data-section="header" tabIndex={-1} className="flex flex-wrap items-center gap-x-2 border-b border-divider px-2" style={{ minHeight: "var(--h-header)" }}>
          <div ref={switcher} className="flex min-w-[160px] shrink items-center gap-2" style={{ order: 1, minHeight: "var(--h-header)" }}>
            {parents.length === 0 ? null : <ParentButton parent={parents.at(-1)!} onOpen={openParent} />}
            <RepositorySwitcher
              bridge={bridge}
              worktreeRoot={path}
              busy={waiting}
              open={switcherOpen}
              instant={switcherInstant}
              onOpenChange={(open, instant = false) => {
                setSwitcherInstant(instant);
                setSwitcherOpen(open);
              }}
              onOpenFolder={() => void openRepository()}
              onOpened={registered}
              guard={leaveGuard}
            />
          </div>
          {distro === null ? null : (
            <span className="flex shrink-0 items-center" style={{ order: 2 }}>
              <WslBadge distro={distro} textScale={textScale} />
            </span>
          )}
          {workspace === null ? null : (
            <BranchButton head={workspace.head} operationState={workspace.operationState} counts={currentLabel} tracking={labels} actions={branches} blockedReason={mutationReason} rowHeight={m.row} headingHeight={m.subgroupHeading} />
          )}
          {workspace === null ? null : <WorktreeButton actions={worktrees} worktreeRoot={path} rowHeight={m.row} itemHeight={m.row + m.helpLine} headingHeight={m.subgroupHeading} />}
          {state.repository === null ? null : (
            // The 004 design standard: the Fetch, Pull, and Push group follows the branch. Feature 004 adds its branch and worktree buttons before it.
            // Plan.md D15 "Top bar row": the group grows only after the branch button reaches its text width, so its reason line takes the rest.
            <span className="flex items-center" style={{ order: 4, flexGrow: 1 }}>
              <SyncToolbar
                reasons={reasons}
                defaultAction={syncSettings.action}
                settingsReason={syncSettings.reason}
                count={trackingCount}
                running={running ? { action: operation.kind === "sync" ? (operation.sync?.action ?? null) : null, cancelRequested: operation.progress?.state === "cancel-requested" } : null}
                reconciling={reconciling}
                onRun={sync.run}
                onCancel={() => statusRegion.current?.requestCancel()}
                onSetDefault={(action) => void setDefaultPullAction(action)}
              />
            </span>
          )}
          {state.repository === null ? null : (
            // Spec FR-033: the view switch has no key.
            <span className="flex shrink-0 items-center" style={{ order: 5 }}>
              <Segmented label="Views" options={VIEW_OPTIONS} value={view === "settings" ? null : view} onChange={(next) => store.setView(viewKey, next)} />
            </span>
          )}
          <div ref={menubar} className="flex items-center" style={{ order: 6, minHeight: "var(--h-header)" }} onFocus={onMenubarFocus}>
            <Menubar className="h-auto border-0 p-0">
              <RepositoryMenu
                key={repositoryId}
                triggerRef={repositoryTrigger}
                onOpenRepository={() => void openRepository()}
                onOpenRecent={() => {
                  setSwitcherInstant(false);
                  setSwitcherOpen(true);
                }}
                onSelectGit={() => void selectGit()}
                onClone={() => {
                  // The URL field, or Cancel while a clone runs.
                  menuTarget.current = '[data-slot="clone-panel"] form :is(input, button:not([data-browse])):not(:disabled)';
                  setMainPanel("clone");
                }}
                onOpenSettings={openSettings}
                onUpdateSubmodules={workspace === null ? undefined : () => updateSubmodules("menu")}
                updateSubmodulesReason={blockedReason}
                onAddSubmodule={workspace === null ? undefined : () => submoduleManage.startAdd(repositoryTrigger.current)}
                onSyncSubmodules={workspace === null ? undefined : () => submoduleManage.startSync(null)}
                onEditIgnore={
                  workspace === null
                    ? undefined
                    : (target) => {
                        store.setView(viewKey, "commit");
                        ignore.open(target);
                      }
                }
                onOpenTerminal={repositoryId === null ? undefined : () => void openTool("openTerminal", { repositoryId })}
                onOpenInExplorer={repositoryId === null ? undefined : () => void openTool("openRepositoryFolder", { repositoryId })}
                pullRequest={headPull}
                onOpenChange={(open, details) => {
                  onMenuOpen("repository")(open, details);
                  if (open) headPull?.check();
                }}
                finalFocus={finalFocus}
              />
              <MenubarMenu onOpenChange={onMenuOpen("view")}>
                <MenubarTrigger>View</MenubarTrigger>
                <MenubarContent finalFocus={finalFocus} className={MENU_CONTENT}>
                  {/* plan.md "Dark palettes": Theme ▸ System, Light, and Dark ▸ palettes. Exactly one of the three theme entries shows as checked. */}
                  <MenubarSub>
                    <MenubarSubTrigger>Theme</MenubarSubTrigger>
                    <MenubarSubContent className={MENU_CONTENT}>
                      <MenubarRadioGroup value={preferences.theme === "dark" ? "" : preferences.theme} onValueChange={(theme) => savePreferences({ ...preferences, theme: theme as Theme })}>
                        <MenubarRadioItem value="system">System (dark: {paletteLabel(preferences.darkPalette)})</MenubarRadioItem>
                        <MenubarRadioItem value="light">Light</MenubarRadioItem>
                      </MenubarRadioGroup>
                      <MenubarSub>
                        <MenubarSubTrigger data-checked={preferences.theme === "dark" ? "true" : undefined} className="relative pl-7.5">
                          {preferences.theme === "dark" ? (
                            <span aria-hidden="true" className="pointer-events-none absolute left-2 flex size-4 items-center justify-center">
                              <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} className="size-4" />
                            </span>
                          ) : null}
                          Dark
                          {preferences.theme === "dark" ? <span className="sr-only">, {paletteLabel(preferences.darkPalette)}</span> : null}
                        </MenubarSubTrigger>
                        <MenubarSubContent className={MENU_CONTENT}>
                          {/* A palette choice selects the Dark theme and that palette in one step. */}
                          <MenubarRadioGroup value={preferences.darkPalette}>
                            {DARK_PALETTES.map((p) => (
                              <MenubarRadioItem key={p.value} value={p.value} onClick={() => savePreferences({ ...preferences, theme: "dark", darkPalette: p.value })}>
                                {p.label}
                              </MenubarRadioItem>
                            ))}
                          </MenubarRadioGroup>
                        </MenubarSubContent>
                      </MenubarSub>
                    </MenubarSubContent>
                  </MenubarSub>
                  <MenubarSeparator />
                  <MenubarRadioGroup value={preferences.density} onValueChange={(density) => savePreferences({ ...preferences, density: density as Density })}>
                    <MenubarLabel>Density</MenubarLabel>
                    {DENSITIES.map((d) => (
                      <MenubarRadioItem key={d.value} value={d.value}>
                        {d.label}
                      </MenubarRadioItem>
                    ))}
                  </MenubarRadioGroup>
                  <MenubarSeparator />
                  {/* Feature 002 plan.md D6 "Branch scope": the approved mockup canvas puts it after Density. */}
                  <MenubarCheckboxItem
                    aria-keyshortcuts="Control+Shift+B"
                    checked={historyScope === "current"}
                    disabled={state.repository === null}
                    onCheckedChange={(checked) => void historyView.setScope(checked ? "current" : "all")}
                  >
                    Current branch only<MenuKey>Ctrl+Shift+B</MenuKey>
                  </MenubarCheckboxItem>
                  {/* Feature 014 spec FR-008 and board 16: below "Current branch only". */}
                  <MenubarItem aria-keyshortcuts={SHOW_ALL_FILES_KEYS.aria} disabled={historyPaths.length === 0} onClick={() => void historyView.clearPaths()}>
                    {SHOW_ALL_FILES}
                    <MenuKey>{SHOW_ALL_FILES_KEYS.text}</MenuKey>
                  </MenubarItem>
                  {/* Feature 019 spec FR-040. */}
                  <MenubarCheckboxItem checked={historyFirstParent} disabled={state.repository === null} onCheckedChange={(checked) => void historyView.setFirstParent(checked)}>
                    First parent only
                  </MenubarCheckboxItem>
                  <MenubarSeparator />
                  <MenubarItem
                    onClick={() => {
                      setDragPanes({});
                      savePreferences({ ...preferences, panes: DEFAULT_PREFERENCES.panes });
                    }}
                  >
                    Reset pane sizes
                  </MenubarItem>
                  <MenubarSeparator />
                  {/* Feature 018 plan.md D4. The dock exists only with an open repository. */}
                  <MenubarItem disabled={state.repository === null} onClick={openCommandLog}>
                    Git command log
                  </MenubarItem>
                  <MenubarSeparator />
                  {/* Feature 004 plan.md D15: View ▸ Settings… opens the Settings view. */}
                  <MenubarItem onClick={openSettings}>Settings…</MenubarItem>
                </MenubarContent>
              </MenubarMenu>
              <MenubarMenu onOpenChange={onMenuOpen("help")}>
                <MenubarTrigger ref={helpTrigger}>Help</MenubarTrigger>
                <MenubarContent finalFocus={finalFocus} className={MENU_CONTENT}>
                  <MenubarGroup>
                    <MenubarLabel className="whitespace-normal">{scopeLine(environment?.buildIdentity.channel)}</MenubarLabel>
                  </MenubarGroup>
                  <MenubarSeparator />
                  <MenubarItem onClick={() => setShortcutsOpen(true)}>Keyboard shortcuts</MenubarItem>
                  <MenubarItem disabled={environment === null} onClick={() => setAboutOpen(true)}>
                    About Arbareto
                  </MenubarItem>
                </MenubarContent>
              </MenubarMenu>
            </Menubar>
          </div>
          <span className="flex items-center gap-1" style={{ order: 7, minHeight: "var(--h-header)" }}>
            <IconButton icon={RefreshIcon} label="Refresh" keys={{ aria: "F5", text: "F5" }} disabled={!state.repository} onClick={refresh} />
            {/* Feature 015 plan.md D10 and M2: the Stash button sits between Refresh and Commit. */}
            <IconButton icon={Archive02Icon} label={STASH_BUTTON} disabled={!state.repository} onClick={(event) => openStash(event.currentTarget)} />
            {/* Feature 004 plan.md D15 top bar: the Commit icon opens the Commit view and focuses Working changes. */}
            <IconButton
              icon={GitCommitIcon}
              label={commitLabel}
              disabled={!state.repository}
              onClick={openCommitView}
            />
            {state.repository === null ? null : (
              <span aria-hidden="true" className="num text-muted-text">
                {working + staged}
              </span>
            )}
          </span>
        </header>

        <main className={`flex min-h-0 flex-1 flex-col ${scrolls ? "overflow-y-auto" : "overflow-clip"}`}>
          {/* plan.md "Overflow": the band shows at most its reserved rows, two or three, and scrolls inside them. */}
          <div ref={bandRef} data-slot="notice-band" data-section="noticeHeading" tabIndex={-1} className="shrink-0 overflow-y-auto" style={{ maxHeight: (missingShown ? 3 : 2) * m.bandRow }}>
            {workspace === null ? null : (
              <NoticeBand
                operationState={workspace.operationState}
                conflicted={conflicted}
                recovery={recovery !== null && recovery.repositoryId === state.repository?.repositoryId ? recovery.statement : undefined}
                pushRow={
                  pushNotice !== null ? (
                    <PushNoticeRow notice={pushNotice} {...sync.noticeActions} reason={reasons.pullReason} fetchReason={reasons.fetchReason} running={waiting} reconciling={reconciling} bindControl={bindBandControl} />
                  ) : undefined
                }
                pullModeRow={sync.modeChoice ? <PullModeChoice onChoose={sync.chooseMode} onCancel={sync.cancelMode} reason={syncBlock} running={waiting} reconciling={reconciling} bindControl={bindBandControl} /> : undefined}
                conflictRow={
                  IN_APP_STATES.includes(workspace.operationState) || workspace.operationState === "sequencer-active" ? (
                    // A new operation state or HEAD is a new stop, so the row forgets the refusals of the last stop.
                    <ConflictRow
                      key={`${workspace.operationState}:${workspace.head.state === "unborn" ? "" : workspace.head.oid}:${workspace.rebase === undefined ? "" : stopKey(workspace.rebase)}`}
                      operationState={workspace.operationState as ConflictRowProps["operationState"]}
                      sequence={workspace.sequence}
                      conflicted={conflicted}
                      reason={syncBlock}
                      running={waiting}
                      reconciling={reconciling}
                      loading={loading}
                      rebase={workspace.rebase}
                      // The rule of `sync-review.ts` ignores submodules, as `git rebase --continue` does.
                      unstaged={state.entries.some((e) => e.category === "unstaged" && !isSubmoduleRow(e))}
                      output={shownOutput}
                      onAction={sync.conflictAction}
                      onResolve={resolveConflicts}
                      bindControl={bindBandControl}
                    />
                  ) : undefined
                }
                connectRow={
                  connectShown ? (
                    <ConnectNoticeRow
                      name={connect.name}
                      connect={() => bridge.connectInTerminal({ repositoryId: connect.repositoryId }, { operationId: connect.operationId })}
                      onDismiss={() => setConnect(null)}
                      bindControl={bindBandControl}
                    />
                  ) : undefined
                }
                submoduleRow={submodules > 0 ? <SubmoduleNotice count={submodules} onUpdate={() => updateSubmodules("notice")} buttonRef={bindNoticeButton} blockedReason={blockedReason} /> : undefined}
                refsChanged={
                  refsNotice ? (
                    <Button ref={bindBandControl} variant="outline" size="sm" onClick={refresh}>
                      Refresh
                    </Button>
                  ) : undefined
                }
              />
            )}
          </div>
          {/* The Windows shell checks a destination by the 001 Windows rules or the §11 WSL route, and both use the backslash separator (contract Δ3 `clone`). */}
          {mainPanel === "clone" ? (
            <CloneDialog
              bridge={bridge}
              separator={"\\"}
              guard={leaveGuard}
              onOpened={(response) => {
                setMainPanel(null);
                registered(response);
                setPanelEnd({ cloned: true });
              }}
              onClose={() => {
                setMainPanel(null);
                setPanelEnd({ cloned: false });
              }}
            />
          ) : null}
          {mainPanel === null && view === "settings" ? (
            <Suspense fallback={null}>
              <SettingsView
                bridge={actionBridge}
                channel={environment?.buildIdentity.channel}
                target={state.repository !== null && workspace !== null ? { repositoryId: state.repository.repositoryId, repositoryGeneration: workspace.generation } : null}
                wslDistro={workspace?.location.kind === "wsl" ? workspace.location.distro : null}
                spelling={spelling.store}
                repository={worktreeKey === null ? null : { worktreeKey, proposals: keyProposals(trust?.report) }}
                operationRunning={waiting}
                onOperation={setOperation}
                onEnded={(response) => {
                  store.ended("runWorkbench", response);
                  store.readRemotes();
                }}
                askTrust={askTrust}
                onSettings={(response) => setSyncSettings(settingsOf(response))}
                page={store.settingsPage(viewKey)}
                remoteStart={remoteStart}
                onRemoteStarted={() => store.clearSettingsStart(viewKey)}
                remoteRound={store.settingsRound(viewKey)}
                pageRequest={settingsRequest}
                onPage={onSettingsPage}
                onRemotesRead={store.acceptRemotes}
                onClose={() => {
                  store.closeSettings(viewKey);
                  setPanelEnd({ cloned: false });
                }}
              />
            </Suspense>
          ) : null}
          <div hidden={mainPanel !== null || view === "settings"} className="contents">
            {refusal === null ? null : <RepositoryRefused code={responseCode(refusal)} result={refusal.result as RegistrationResult | undefined} onOpenRepository={() => void openRepository()} />}
            {saveFailed ? <SaveFailedNotice /> : null}
            {gitUnsaved ? <p role="status">{GIT_NOT_SAVED_TEXT}</p> : null}
            {state.repository === null ? (
              restoring ? (
                <Loading hasContent={false} refreshing={false} />
              ) : (
                <div className="min-h-0 flex-1 overflow-y-auto">
                  <StartPage bridge={bridge} busy={false} guard={leaveGuard} channel={environment?.buildIdentity.channel} onOpenFolder={() => void openRepository()} onOpened={registered} onClone={() => setMainPanel("clone")} />
                </div>
              )
            ) : (
              <>
                <HistoryFrame active={view === "history"} onNavigate={(direction) => void (direction === "back" ? historyView.back() : historyView.forward())}>
                  {workbench}
                </HistoryFrame>
                {inCommitView ? (
                  <CommitView>
                    {pushPanel}
                    {commitPanel}
                  </CommitView>
                ) : null}
              </>
            )}
          </div>
          {/* plan.md "Status area": T138 fills this slot. */}
          <div data-slot="status-area" data-section={starting === null ? undefined : "statusRegion"} tabIndex={starting === null ? undefined : -1} className="shrink-0 overflow-y-auto" style={{ maxHeight: statusAreaMax }}>
            {starting === null ? null : <WslStarting name={starting.distro} operationId={starting.operationId} cancel={starting.cancelable ? cancelStart : undefined} />}
          </div>
        </main>

        <div data-section="statusRegion" tabIndex={-1} className="contents">
          <OperationStatus
            ref={statusRegion}
            bridge={bridge}
            operation={operation}
            worktreeRoot={path ?? ""}
            head={workspace?.head ?? null}
            trusted={trust?.report.trustId !== undefined}
            panel={inCommitView ? "commit" : (panel ?? "details")}
            commitPanel={commitPanelRef}
            modalOpen={modalOpen}
            refusal={paneStatus?.text ?? null}
            onFocusMessageField={() => messageField.current?.focus()}
            onClearMessage={() => worktreeKey !== null && void drafts.clear(worktreeKey)}
            onRefresh={refresh}
            onOpenGitSettings={() => {
              setMainPanel(null);
              store.setView(viewKey, "settings", { page: "User" });
            }}
            declinedFocus={submoduleOpener}
            areaMaxHeight={statusAreaMax}
            notice={statusText}
            background={background}
          >
            <UpdateNotice bridge={bridge} />
            {paneStatus === null || paneStatus.text !== programMissing ? null : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setPaneStatus(null);
                  setMainPanel(null);
                  store.setView(viewKey, "settings", { page: TOOLS_PAGE });
                }}
              >
                Terminal settings
              </Button>
            )}
            {trust === null || state.repository === null || !showsChip(trust.report) ? null : (
              <TrustChip report={trust.report} running={running} onTrust={() => void approveTrust("repository")} onStop={(trustId) => void stopTrusting(trustId)} />
            )}
            {Object.keys(difftools).length === 0 ? null : (
              // Feature 013 plan.md D12 (board 13): the open diff tools and Close. Close cancels each `openDifftool`.
              <span className="flex items-center gap-1">
                <span>{difftoolsOpen(Object.values(difftools).reduce((a, b) => a + b, 0))}</span>
                <Button variant="outline" size="sm" onClick={() => Object.keys(difftools).forEach((operationId) => void bridge.cancel({ operationId }))}>
                  Close
                </Button>
              </span>
            )}
            {gitVersion === null ? null : <GitSegment version={gitVersion} distro={wslGit === null ? null : distro} scope={environment?.platformScope} />}
          </OperationStatus>
        </div>
        {sync.confirm === null ? null : (
          <ForcePushConfirm plan={sync.confirm.plan} branch={sync.confirm.branch} onConfirm={sync.confirmForce} onCancel={sync.cancelForce} />
        )}
        {sync.conflictConfirm === null ? null : (
          <ConflictConfirm action={sync.conflictConfirm.action} plan={sync.conflictConfirm.plan} rebase={workspace?.rebase} onConfirm={sync.confirmConflict} onCancel={sync.cancelConflict} />
        )}
        {sync.replaceConfirm === null ? null : (
          <ReplaceConfirm title={SYNC_NAMES.integrate} name={sync.replaceConfirm.name} plan={sync.replaceConfirm.plan} button={SYNC_NAMES.integrate} onConfirm={sync.confirmReplace} onCancel={sync.cancelReplace} />
        )}
        {shortcutsOpen ? (
          <HelpBoundary name="Keyboard shortcuts" onClose={() => setShortcutsOpen(false)}>
            <Suspense fallback={null}>
              <ShortcutsDialog client={client} finalFocus={helpTrigger} onClose={() => setShortcutsOpen(false)} />
            </Suspense>
          </HelpBoundary>
        ) : null}
        {aboutOpen && environment !== null ? (
          <HelpBoundary name="About Arbareto" onClose={() => setAboutOpen(false)}>
            <Suspense fallback={null}>
              <AboutMount
              open
              scope={environment.platformScope}
              build={environment.buildIdentity}
              client={client}
              finalFocus={helpTrigger}
              bridge={bridge}
              onClose={() => setAboutOpen(false)}
            />
            </Suspense>
          </HelpBoundary>
        ) : null}
        {branches.overlays}
        {tagActions.overlays}
        {commitMenu.overlays}
        {stashActions.overlays}
        {worktrees.overlays}
        {submoduleManage.overlays}
        {rebase.overlays}
        {ignoreState.discard === null ? null : <DiscardConfirm file={ignoreState.discard.file} onKeep={ignore.keepEditing} onDiscard={ignore.discard} />}
        {keepPool ? (
          <Suspense fallback={null}>
            <PatchPool>{null}</PatchPool>
          </Suspense>
        ) : null}
      </div>
      </DiffViewContext>
    </CopyFailed>
  );
}
