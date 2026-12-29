// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { KEYS, WINDOW_KEYS, type KeyScope, type ScopedAction, type WindowKey } from "./shortcuts";

// UX19: the rows of Help > Keyboard shortcuts. shortcut-list.test.ts fails when a key of `KEYS` or `WINDOW_KEYS` has no row.

/** Keys that a list handles itself, so neither table holds them. */
export const LIST_KEYS = {
  deleteEntry: { aria: "Delete", text: "Del" },
  extendUp: { aria: "Shift+ArrowUp", text: "Shift+Up" },
  extendDown: { aria: "Shift+ArrowDown", text: "Shift+Down" },
  keepFocused: { aria: "Escape", text: "Esc" },
  // Feature 023 plan.md D12 "Keys": `ACTION_TEXTS` and rebase/TodoList.tsx.
  rebasePick: { aria: "P", text: "P" },
  rebaseReword: { aria: "R", text: "R" },
  rebaseEdit: { aria: "E", text: "E" },
  rebaseSquash: { aria: "S", text: "S" },
  rebaseFixup: { aria: "F", text: "F" },
  rebaseFixupMessage: { aria: "C", text: "C" },
  rebaseDrop: { aria: "D", text: "D" },
  rebaseUp: { aria: "Alt+ArrowUp", text: "Alt+Up" },
  rebaseDown: { aria: "Alt+ArrowDown", text: "Alt+Down" },
} as const;
const ALL_KEYS: Record<KeyName, { text: string }> = { ...WINDOW_KEYS, ...KEYS, ...LIST_KEYS };
export type KeyName = ScopedAction | WindowKey | keyof typeof LIST_KEYS;
export const keyText = (name: KeyName) => ALL_KEYS[name].text;

/** `also` names the scopes outside the group that the text states. */
export type ShortcutRow = { keys: readonly KeyName[]; text: string; also?: readonly KeyScope[] };
export type ShortcutGroup = { title: string; note?: string; scopes: readonly KeyScope[]; rows: readonly ShortcutRow[] };
const row = (keys: KeyName | readonly KeyName[], text: string, also?: readonly KeyScope[]): ShortcutRow => ({ keys: typeof keys === "string" ? [keys] : keys, text, also });

/** The keys whose action depends on the focus. Null: the key has no action there. */
export const PLACES: readonly { place: string; scopes: readonly KeyScope[]; s: string | null; r: string | null }[] = [
  { place: "Commit: file lists", scopes: ["fileList", "changesList", "stagedList"], s: null, r: "Revert file" },
  { place: "Commit: diff", scopes: ["diff"], s: "Stage lines or hunk", r: "Revert lines or hunk" },
  { place: "History: changed files", scopes: ["commitFileList"], s: "Cherry-pick the change", r: "Revert the change" },
  { place: "History: diff", scopes: ["diff"], s: "Cherry-pick lines or hunk", r: "Revert lines or hunk" },
  // The list handles its keys itself, so it has no scope.
  { place: "Rebase: commit list", scopes: [], s: "Squash", r: "Reword" },
];

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    title: "Everywhere",
    note: "While you type in a text field, Ctrl+O, Ctrl+R and the Ctrl+arrow keys do not run these actions.",
    scopes: [],
    rows: [
      row("refresh", "Refresh"),
      row(["nextSection", "previousSection"], "Go to the next or the previous part of the window"),
      row(["menuBar", "menuBarAlt"], "Go to the menu bar"),
      row("openFolder", "Open folder…"),
      row("openSwitcher", "Recent repositories"),
      row("fetch", "Fetch"),
      row("pull", "Pull, with the action of the Pull button"),
      row("push", "Push"),
      row("focusFilter", "Go to the filter of the view"),
      row("toggleScope", "Current branch only, on or off"),
    ],
  },
  {
    title: "References: branches",
    scopes: ["localBranchRow", "remoteBranchRow"],
    rows: [
      row("switch", "Switch"),
      row("merge", "Merge into current branch…"),
      row("rebase", "Rebase current branch onto this branch…"),
      row("createBranch", "Create branch here…"),
      row("rename", "Rename… (local branches only)"),
      row("delete", "Delete…"),
    ],
  },
  {
    title: "References: tags, worktrees, stashes, submodules",
    scopes: ["submoduleRow"],
    rows: [row("deleteEntry", "Delete tag…, Remove worktree… or Drop stash…"), row("openSubmodule", "Open the submodule")],
  },
  {
    title: "History: commit list",
    scopes: ["historyRow"],
    rows: [
      row(["extendUp", "extendDown"], "Select several commits, for Cherry-pick"),
      row("keepFocused", "Keep only the focused commit selected"),
      row("goToCommit", "Go to commit, from each part of the History view while the commit list shows", ["historyView"]),
      row(["back", "forward"], "Back or Forward, also from the commit details and the changed files", ["commitDetails", "commitFileList"]),
      row("createBranch", "Create branch here…"),
      row(["findNext", "findPrevious"], "Next or previous match, after you type text in the list"),
      row(["nextMatch", "previousMatch"], "Next or previous match of the filter"),
      row("findInFiles", "Find in files…, also from the files and the diff"),
      row("clearPaths", "Show all files"),
    ],
  },
  {
    title: "History: changed files",
    scopes: ["commitFileList"],
    rows: [
      row("cherryPickChange", "Cherry-pick this commit's change…"),
      row("resetToCommit", "Reset file to the version in this commit…"),
      row("revertCommitChange", "Revert this commit's change…"),
      row("resetToParent", "Reset file to the version before this commit…"),
      row("blame", "Blame"),
      row("showInTree", "Show in File tree"),
      row("filterFiles", "Filter file in grid"),
      row("fileHistory", "File history"),
      row("renameFile", "Rename / move…"),
      row("saveAs", "Save as…"),
      row("difftool", "Open with difftool"),
      row("difftoolParentWorking", "Open with difftool: Parent → working file"),
      row("difftoolCommitWorking", "Open with difftool: This commit → working file"),
      row("openVersion", "Open this version"),
      row("openVersionWith", "Open this version with…"),
      row("editFile", "Edit working file"),
      row("openFile", "Open working file"),
      row("openFileWith", "Open working file with…"),
    ],
  },
  {
    title: "History: diff",
    scopes: ["diff"],
    rows: [
      row("stageLines", "Cherry-pick the selected lines or hunk…"),
      row("revertLines", "Revert the selected lines or hunk…"),
      row(["nextHunk", "previousHunk"], "Next or previous hunk"),
      row("difftool", "Open with difftool"),
    ],
  },
  { title: "History: results of Find in files", scopes: ["fileSearchResults"], rows: [row("showMatchDiff", "Show diff"), row("blameMatch", "Blame")] },
  {
    title: "Rebase: commit list",
    scopes: [],
    rows: [
      row("rebasePick", "Pick"),
      row("rebaseReword", "Reword"),
      row("rebaseEdit", "Edit"),
      row("rebaseSquash", "Squash"),
      row("rebaseFixup", "Fixup"),
      row("rebaseFixupMessage", "Fixup, use message"),
      row("rebaseDrop", "Drop"),
      row("rebaseUp", "Move the commit up"),
      row("rebaseDown", "Move the commit down"),
    ],
  },
  {
    title: "Commit: file lists",
    scopes: ["fileList", "changesList", "stagedList"],
    rows: [
      row("stageEntry", "Stage the file. In the Staged list, unstage it. Conflicted: mark it resolved"),
      row("revertFiles", "Revert file…"),
      row("deleteFiles", "Delete… (not in the Staged list)"),
      row("deletePermanently", "Delete permanently… (not in the Staged list)"),
      row("difftool", "Open with difftool"),
      row("editFile", "Edit file"),
      row("openFile", "Open file"),
      row("openFileWith", "Open file with…"),
    ],
  },
  {
    title: "Commit: diff",
    scopes: ["diff"],
    rows: [
      row("stageLines", "Stage the selected lines or hunk"),
      row("unstageLines", "Unstage the selected lines or hunk"),
      row("revertLines", "Revert the selected lines or hunk…"),
      row(["nextHunk", "previousHunk"], "Next or previous hunk"),
      row("difftool", "Open with difftool"),
    ],
  },
  {
    title: "Commit message, panels, settings, ignore editor",
    scopes: ["message", "panel", "settingsView", "ignoreEditor"],
    rows: [
      row("primary", "Commit, from the message field"),
      row("commitAndPush", "Commit and push, from the message field"),
      row("primary", "Run the main button of the open panel"),
      row("save", "Save, in Settings and in the ignore editor"),
      row("closeEditor", "Close the ignore editor"),
    ],
  },
];
