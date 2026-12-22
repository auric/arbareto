// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// plan.md "Keyboard and focus". Only Ctrl+Enter and Ctrl+Shift+Enter in the message field commit, and the page handler maps no single-letter key or Space.

/** The docked panel below the history list (plan.md "Dock region"), or the feature 004 Settings view (plan.md D15 F6 order). */
export type Panel = "commit" | "details" | "settings";
export type Section =
  | "header"
  | "noticeHeading"
  | "references"
  | "historyList"
  // Feature 004 plan.md D15 "Conflict guidance": the Conflicted section before Changes, while it shows.
  | "conflicted"
  | "workingChanges"
  | "staged"
  | "comparison"
  // Feature 005 plan.md D15 "F6 order": the ignore editor preview after the editor.
  | "ignorePreview"
  | "composer"
  | "commitDetails"
  // Feature 005 plan.md D15 "F6 order": the History dock regions after the commit details.
  | "changedFiles"
  | "historyDiff"
  | "scopeBar"
  | "pageList"
  | "pageContent"
  | "statusRegion";

export type ShortcutAction =
  | { type: "refresh" }
  | { type: "openFolder" }
  | { type: "openSwitcher" }
  | { type: "focusSection"; direction: "next" | "previous" }
  | { type: "focusMenuBar" }
  | { type: "selectHunk"; direction: "next" | "previous" }
  | { type: "commit" }
  // Feature 002 plan.md D6 "Shortcuts".
  | { type: "focusFilter" }
  | { type: "match"; direction: "next" | "previous" }
  | { type: "toggleScope" }
  // Feature 003 plan.md D12: Fetch, the Pull main part, and Push.
  | { type: "sync"; control: "fetch" | "pull" | "push" }
  // Feature 014 spec FR-033: Show all files.
  | { type: "clearPaths" }
  // Feature 026 plan.md D7a.
  | { type: "findInFiles" };

export type ShortcutContext = {
  messageField: object | null;
  comparisonPane: object | null;
  modalOpen: boolean;
  menuOpen: boolean;
  commitEnabled: boolean;
  /** Feature 014 spec FR-033: the focus is in the History view. Ctrl+Shift+H acts only then. */
  historyFocused?: boolean;
};

export type ShortcutEvent = Pick<KeyboardEvent, "type" | "key" | "code" | "keyCode" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey" | "repeat" | "isComposing" | "getModifierState" | "preventDefault"> & {
  composedPath(): readonly unknown[];
};

type Target = { tagName?: string; type?: string; isContentEditable?: boolean; closest?(selector: string): unknown };

// HTML input types that take no typed text.
const NON_TEXT_INPUTS = new Set(["button", "submit", "reset", "checkbox", "radio", "image", "file", "color", "range", "hidden"]);

export function isEditable(target: Target | undefined): boolean {
  if (!target) return false;
  if (target.isContentEditable === true) return true;
  const tag = target.tagName?.toUpperCase();
  if (tag === "TEXTAREA") return true;
  return tag === "INPUT" && !NON_TEXT_INPUTS.has((target.type ?? "text").toLowerCase());
}

// Plan D15 keyboard map (T126): a letter shortcut matches `keyCode`, the Windows virtual key, as Blink does (`editing_behavior.cc`).
// VK_A to VK_Z are 65 to 90 on every Windows layout, also where `key` is Cyrillic. `code` is not used: AZERTY keeps VK_A on the A label.
const letterOf = (e: { keyCode: number }) => (e.keyCode >= 65 && e.keyCode <= 90 ? String.fromCharCode(e.keyCode) : null);
const VK_OEM_PERIOD = 190;

/** The `aria-keyshortcuts` form of a key event, or null for a character key that is no letter and no period. A letter and the period match by `keyCode`, so Caps Lock and the layout do not count. */
function chordOf(event: Pick<KeyboardEvent, "key" | "keyCode" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">): string | null {
  const key = event.key === " " ? "Space" : (letterOf(event) ?? (event.keyCode === VK_OEM_PERIOD ? "." : event.key.length === 1 ? null : event.key));
  return key === null ? null : [event.ctrlKey && "Control", event.shiftKey && "Shift", event.altKey && "Alt", event.metaKey && "Meta", key].filter(Boolean).join("+");
}

/** The keys that the page handler takes in the whole window. `KEYS` holds the keys of one region. Help > Keyboard shortcuts lists both (shortcut-list.ts). */
export const WINDOW_KEYS = {
  refresh: { aria: "F5", text: "F5" },
  nextSection: { aria: "F6", text: "F6" },
  previousSection: { aria: "Shift+F6", text: "Shift+F6" },
  menuBar: { aria: "F10", text: "F10" },
  // A press and release of Alt alone.
  menuBarAlt: { aria: "Alt", text: "Alt" },
  openFolder: { aria: "Control+O", text: "Ctrl+O" },
  openSwitcher: { aria: "Control+R", text: "Ctrl+R" },
  "fetch": { aria: "Control+Shift+ArrowDown", text: "Ctrl+Shift+Down" },
  pull: { aria: "Control+ArrowDown", text: "Ctrl+Down" },
  push: { aria: "Control+ArrowUp", text: "Ctrl+Up" },
  focusFilter: { aria: "Control+F", text: "Ctrl+F" },
  toggleScope: { aria: "Control+Shift+B", text: "Ctrl+Shift+B" },
  nextMatch: { aria: "F3", text: "F3" },
  previousMatch: { aria: "Shift+F3", text: "Shift+F3" },
  findInFiles: { aria: "Control+Shift+F", text: "Ctrl+Shift+F" },
  clearPaths: { aria: "Control+Shift+H", text: "Ctrl+Shift+H" },
} as const;
export type WindowKey = keyof typeof WINDOW_KEYS;
const WINDOW_BY_CHORD = new Map(Object.entries(WINDOW_KEYS).map(([name, k]) => [k.aria as string, name as WindowKey]));

/** One handler per page. It keeps the lone-Alt state between events. */
export function createShortcutHandler() {
  let altArmed = false;

  function resolve(e: ShortcutEvent, context: ShortcutContext): ShortcutAction | null {
    if (e.isComposing || e.getModifierState("AltGraph")) {
      altArmed = false;
      return null;
    }
    if (e.type === "keyup") {
      const lone = altArmed && e.key === "Alt";
      altArmed = false;
      return lone && !context.modalOpen ? { type: "focusMenuBar" } : null;
    }
    if (e.type !== "keydown") return null;
    if (e.key === "Alt") {
      if (!e.repeat) altArmed = e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey;
      return null;
    }
    altArmed = false;
    if (e.repeat) return null;

    const path = e.composedPath();
    const target = path[0] as Target | undefined;
    const editable = isEditable(target);
    const inMessage = context.messageField !== null && target === context.messageField;
    const blocked = context.modalOpen || context.menuOpen;
    const chord = chordOf(e);
    const name = chord === null ? undefined : WINDOW_BY_CHORD.get(chord);

    if (name === "menuBar") return context.modalOpen ? null : { type: "focusMenuBar" };
    if (blocked) return null;
    if (chord === KEYS.primary.aria) return inMessage && context.commitEnabled ? { type: "commit" } : null;
    // These keys type no text, so they work in text fields too. The 001 accelerator handler turns off the WebView2 find keys.
    switch (name) {
      case "refresh":
        return { type: "refresh" };
      case "nextSection":
      case "previousSection":
        return { type: "focusSection", direction: name === "nextSection" ? "next" : "previous" };
      // Feature 013 plan.md D11: outside a text field, F3 and Shift+F3 in a file list or a diff body belong to the region handler.
      case "nextMatch":
      case "previousMatch":
        return !editable && target?.closest?.(FILE_TOOL_SCOPE) ? null : { type: "match", direction: name === "nextMatch" ? "next" : "previous" };
      case "focusFilter":
      case "toggleScope":
        return { type: name };
      // Feature 014 spec FR-033: also in an editable field of the History view. The `isComposing` return above covers an IME composition.
      case "clearPaths":
        return context.historyFocused === true ? { type: "clearPaths" } : null;
    }
    if (editable) return null;
    switch (name) {
      case "findInFiles":
      case "openFolder":
      case "openSwitcher":
        return { type: name };
      case "fetch":
      case "pull":
      case "push":
        return { type: "sync", control: name };
    }
    if ((chord === KEYS.previousHunk.aria || chord === KEYS.nextHunk.aria) && context.comparisonPane !== null && path.includes(context.comparisonPane)) {
      return { type: "selectHunk", direction: chord === KEYS.previousHunk.aria ? "previous" : "next" };
    }
    return null;
  }

  return (event: ShortcutEvent, context: ShortcutContext): ShortcutAction | null => {
    const action = resolve(event, context);
    if (action) event.preventDefault();
    return action;
  };
}

/** Feature 026 spec FR-001 and plan.md D7a: the non-editable focus scopes where Ctrl+Shift+F opens the search view. The scope of the search follows FR-003. */
export const FIND_IN_FILES_SCOPE = '[data-history-list], [data-slot="changed-files"] [role="treeitem"], [data-slot="file-tree"] [role="treeitem"], [data-slot="tree-content"], [data-slot="history-diff"] [data-slot="diff-body"]';
export const FIND_IN_FILES_KEYS = WINDOW_KEYS.findInFiles;
export const FILE_SEARCH_RESULTS = '[data-slot="file-search-results"]';

/** Ctrl+Shift+F: `field` in the results list, `open` in a D7a History scope, null elsewhere. */
export function findInFilesTarget(focused: { closest(selector: string): unknown } | null): "open" | "field" | null {
  if (focused?.closest(FILE_SEARCH_RESULTS)) return "field";
  return focused?.closest(FIND_IN_FILES_SCOPE) ? "open" : null;
}

/** Feature 005 plan.md D15: the History regions where Ctrl+F focuses Filter files. */
export const HISTORY_FILES_SCOPE = '[data-slot="changed-files"], [data-slot="history-diff"]';
/** Feature 013 plan.md D11: the file lists and diff bodies where F3 opens the diff tool. `data-file-tools` marks only a region with a 013 handler (spec FR-021). */
export const FILE_TOOL_SCOPE = '[data-file-tools] [role="tree"], [data-file-tools] [data-slot="diff-body"], [data-file-tree]';

/** Feature 004 and 005 plan.md D15 keyboard map, Ctrl+F: the filter of the active view. History keeps the 002 history filter outside Changed files and the diff. Settings has "Find a setting". */
export function filterTarget(view: "history" | "commit" | "settings", focused: { closest(selector: string): unknown } | null = null): "history" | "historyFiles" | "files" | "settings" {
  if (view === "history") return focused?.closest(HISTORY_FILES_SCOPE) ? "historyFiles" : "history";
  return view === "commit" ? "files" : "settings";
}

// Feature 004 plan.md D15 keyboard map. A region calls `scopedAction` from its own key handler, so each key acts only there (spec FR-087).

/** The focused region of a scoped key. */
// Feature 005 plan.md D15 adds the Changes list, the Submodules group row, and the ignore editor panel. Feature 008 plan.md D12 adds the Staged list. Feature 012 plan.md D10 adds the History file list.
// Feature 019 plan.md D11 adds the History view and the commit details.
// Feature 026 plan.md D7a adds the search results list.
export type KeyScope = "localBranchRow" | "remoteBranchRow" | "historyRow" | "diff" | "fileList" | "message" | "panel" | "settingsView" | "changesList" | "submoduleRow" | "ignoreEditor" | "stagedList" | "commitFileList" | "historyView" | "commitDetails" | "fileSearchResults";
export type ScopedAction =
  | "switch"
  | "merge"
  | "rebase"
  | "createBranch"
  | "rename"
  | "delete"
  | "stageLines"
  | "unstageLines"
  | "stageEntry"
  | "previousHunk"
  | "nextHunk"
  | "primary"
  | "commitAndPush"
  | "save"
  | "deleteFiles"
  | "deletePermanently"
  | "openSubmodule"
  | "closeEditor"
  | "revertLines"
  | "revertFiles"
  | "revertCommitChange"
  | "resetToParent"
  | "cherryPickChange"
  | "resetToCommit"
  // Feature 013 plan.md D11.
  | "difftool"
  | "difftoolParentWorking"
  | "difftoolCommitWorking"
  | "openVersion"
  | "openVersionWith"
  | "editFile"
  | "openFile"
  | "openFileWith"
  | "saveAs"
  | "renameFile"
  | "blame"
  // Feature 014 spec FR-031, FR-032.
  | "showInTree"
  | "filterFiles"
  | "fileHistory"
  // Feature 019 plan.md D11.
  | "goToCommit"
  | "back"
  | "forward"
  | "findNext"
  | "findPrevious"
  // Feature 026 plan.md D7a.
  | "blameMatch"
  | "showMatchDiff";
const BRANCH_ROWS: readonly KeyScope[] = ["localBranchRow", "remoteBranchRow"];
/** Feature 019 spec FR-023: the regions of Back and Forward. */
const HISTORY_NAV: readonly KeyScope[] = ["historyRow", "commitDetails", "commitFileList"];
/** `aria` is the `aria-keyshortcuts` value, `text` is the visible key text. */
export const KEYS: Record<ScopedAction, { aria: string; text: string; scopes: readonly KeyScope[] }> = {
  switch: { aria: "Control+.", text: "Ctrl+.", scopes: BRANCH_ROWS },
  merge: { aria: "Control+M", text: "Ctrl+M", scopes: BRANCH_ROWS },
  rebase: { aria: "Control+Shift+E", text: "Ctrl+Shift+E", scopes: BRANCH_ROWS },
  createBranch: { aria: "Control+B", text: "Ctrl+B", scopes: [...BRANCH_ROWS, "historyRow"] },
  rename: { aria: "F2", text: "F2", scopes: ["localBranchRow"] },
  // Feature 011 plan.md D1: Del on a remote-tracking row starts the remote branch delete.
  delete: { aria: "Delete", text: "Del", scopes: BRANCH_ROWS },
  stageLines: { aria: "S", text: "S", scopes: ["diff"] },
  unstageLines: { aria: "U", text: "U", scopes: ["diff"] },
  stageEntry: { aria: "Space", text: "Space", scopes: ["fileList"] },
  previousHunk: { aria: "Alt+ArrowUp", text: "Alt+Up", scopes: ["diff"] },
  nextHunk: { aria: "Alt+ArrowDown", text: "Alt+Down", scopes: ["diff"] },
  primary: { aria: "Control+Enter", text: "Ctrl+Enter", scopes: ["message", "panel"] },
  commitAndPush: { aria: "Control+Shift+Enter", text: "Ctrl+Shift+Enter", scopes: ["message"] },
  save: { aria: "Control+S", text: "Ctrl+S", scopes: ["settingsView", "ignoreEditor"] },
  deleteFiles: { aria: "Delete", text: "Del", scopes: ["changesList"] },
  deletePermanently: { aria: "Shift+Delete", text: "Shift+Del", scopes: ["changesList"] },
  openSubmodule: { aria: "Enter", text: "Enter", scopes: ["submoduleRow"] },
  closeEditor: { aria: "Escape", text: "Esc", scopes: ["ignoreEditor"] },
  // Feature 008 plan.md D12.
  revertLines: { aria: "R", text: "R", scopes: ["diff"] },
  revertFiles: { aria: "R", text: "R", scopes: ["changesList", "stagedList"] },
  // Feature 012 plan.md D10: the History file list. In the History diff, S reuses `stageLines` and R reuses `revertLines`. BY_KEY keeps one action per scope and key.
  revertCommitChange: { aria: "R", text: "R", scopes: ["commitFileList"] },
  resetToParent: { aria: "Shift+R", text: "Shift+R", scopes: ["commitFileList"] },
  cherryPickChange: { aria: "S", text: "S", scopes: ["commitFileList"] },
  resetToCommit: { aria: "Shift+S", text: "Shift+S", scopes: ["commitFileList"] },
  // Feature 013 plan.md D11. Shift+F3 stays free: the 002 match keys use it.
  difftool: { aria: "F3", text: "F3", scopes: ["commitFileList", "diff", "changesList", "stagedList"] },
  difftoolParentWorking: { aria: "Alt+F3", text: "Alt+F3", scopes: ["commitFileList"] },
  difftoolCommitWorking: { aria: "Shift+Alt+F3", text: "Shift+Alt+F3", scopes: ["commitFileList"] },
  openVersion: { aria: "Control+F3", text: "Ctrl+F3", scopes: ["commitFileList"] },
  openVersionWith: { aria: "Control+Shift+F3", text: "Ctrl+Shift+F3", scopes: ["commitFileList"] },
  editFile: { aria: "F4", text: "F4", scopes: ["commitFileList", "changesList", "stagedList"] },
  openFile: { aria: "Shift+F4", text: "Shift+F4", scopes: ["commitFileList", "changesList", "stagedList"] },
  openFileWith: { aria: "Control+Shift+F4", text: "Ctrl+Shift+F4", scopes: ["commitFileList", "changesList", "stagedList"] },
  saveAs: { aria: "Control+S", text: "Ctrl+S", scopes: ["commitFileList"] },
  renameFile: { aria: "F2", text: "F2", scopes: ["commitFileList"] },
  blame: { aria: "B", text: "B", scopes: ["commitFileList"] },
  // Feature 014 spec FR-031, FR-032: T, F, and H act only in the History file list.
  showInTree: { aria: "T", text: "T", scopes: ["commitFileList"] },
  filterFiles: { aria: "F", text: "F", scopes: ["commitFileList"] },
  fileHistory: { aria: "H", text: "H", scopes: ["commitFileList"] },
  // Feature 019 plan.md D11. The Blame list keeps its own Alt+Left (feature 005 plan.md D15 "Blame keys").
  goToCommit: { aria: "Control+Shift+G", text: "Ctrl+Shift+G", scopes: ["historyView"] },
  back: { aria: "Alt+ArrowLeft", text: "Alt+Left", scopes: HISTORY_NAV },
  forward: { aria: "Alt+ArrowRight", text: "Alt+Right", scopes: HISTORY_NAV },
  findNext: { aria: "Alt+ArrowDown", text: "Alt+Down", scopes: ["historyRow"] },
  findPrevious: { aria: "Alt+ArrowUp", text: "Alt+Up", scopes: ["historyRow"] },
  // Feature 026 plan.md D7a.
  blameMatch: { aria: "B", text: "B", scopes: ["fileSearchResults"] },
  showMatchDiff: { aria: "D", text: "D", scopes: ["fileSearchResults"] },
};
const BY_KEY = new Map(Object.entries(KEYS).flatMap(([action, k]) => k.scopes.map((scope) => [`${scope} ${k.aria}`, action as ScopedAction] as const)));

// The browser KeyboardEvent, not the React event: React events carry no `isComposing`.
export type ScopedKeyEvent = Pick<KeyboardEvent, "key" | "keyCode" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey" | "isComposing">;

/** The D15 action of a key in `scope`, or null. */
export function scopedAction(event: ScopedKeyEvent, scope: KeyScope): ScopedAction | null {
  if (event.isComposing) return null;
  const chord = chordOf(event);
  return chord === null ? null : (BY_KEY.get(`${scope} ${chord}`) ?? null);
}

export type SectionState = {
  panel: Panel;
  hidden: readonly Section[];
  bandRows: number;
  status: { text: boolean; toggle: boolean; cancel: boolean };
};

const ORDERS: Record<Panel, readonly Section[]> = {
  commit: ["header", "noticeHeading", "references", "historyList", "conflicted", "workingChanges", "staged", "comparison", "ignorePreview", "composer", "statusRegion"],
  details: ["header", "noticeHeading", "references", "historyList", "commitDetails", "changedFiles", "historyDiff", "statusRegion"],
  settings: ["header", "noticeHeading", "scopeBar", "pageList", "pageContent", "statusRegion"],
};

/** The F6 order. It is the same in every profile. */
export function sectionOrder(panel: Panel): readonly Section[] {
  return ORDERS[panel];
}

function isStop(state: SectionState, section: Section): boolean {
  if (state.hidden.includes(section)) return false;
  if (section === "noticeHeading") return state.bandRows > 0;
  if (section === "statusRegion") return state.status.text || state.status.toggle || state.status.cancel;
  return true;
}

/** The next visible F6 stop after `current`, with wrap. Null when no section is a stop. */
export function nextSection(state: SectionState, current: Section, direction: "next" | "previous"): Section | null {
  const order = sectionOrder(state.panel);
  const step = direction === "next" ? 1 : -1;
  const index = order.indexOf(current);
  const start = index >= 0 ? index : direction === "next" ? -1 : order.length;
  for (let i = 1; i <= order.length; i++) {
    const section = order[(((start + step * i) % order.length) + order.length) % order.length]!;
    if (isStop(state, section)) return section;
  }
  return null;
}

/** The focus target when a focused band control disappears. */
export function bandFocusFallback(state: SectionState): Section | null {
  return state.bandRows > 0 ? "noticeHeading" : nextSection(state, "noticeHeading", "next");
}
