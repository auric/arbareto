// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { ChangeEntry, CommitChanges } from "../../contracts/envelope";
import { DIFFTOOL_FILES_PER_ACTION, SAVE_FILES_PER_ACTION } from "../../contracts/limits";
import { NO_HISTORY } from "../changes/file-actions";
import { LIMITATION_TEXT } from "../changes/limitation-text";
import { blockedBy } from "../changes/revert-text";
import { RUNNING_REASON } from "../components/running-tooltip";
import { KEYS } from "../keyboard/shortcuts";
import { FILE_TOOL_TEXT as T } from "./file-tools-text";

// Feature 013 plan.md D11 "History commit file list", "Commit view rows", and "Stash entry rows". Spec FR-049, FR-054, FR-062.
// The reasons come only from the typed listing facts: status, kind, the listing base, the row kind, the set size, and the mutation block.

type Entry = CommitChanges["files"][number];
export type FileTool =
  | "difftool"
  | "difftool-parent-commit"
  | "difftool-parent-working"
  | "difftool-commit-working"
  | "edit"
  | "open"
  | "open-with"
  | "open-version"
  | "open-version-with"
  | "save"
  | "reveal"
  | "copy-paths"
  | "copy-relative"
  | "copy-full"
  | "copy-wsl"
  | "blame"
  | "find"
  | "rename"
  | "stop-tracking"
  | "sort"
  | "show-in-tree"
  | "filter-files"
  | "file-history";
export type SortChoice = `${"path" | "extension" | "status"} ${"tree" | "flat"}`;
export type ToolItem = {
  tool: FileTool;
  label: string;
  keys?: { aria: string; text: string };
  /** The unavailable reason, or null. */
  reason: string | null;
  /** The reason is the mutation block of the input (004 plan.md D15 running rule). */
  blocked?: true;
  /** A submenu. */
  items?: ToolItem[];
  /** The radio choices of Sort and group by. */
  radio?: { value: SortChoice; label: string }[];
};
export type HistoryMenuInput = {
  row: { kind: "folder" } | { kind: "file"; entry: Entry };
  /** The target set in tree order: the marked rows when the row is one of 2 or more marked rows, else the row. Empty for a folder. */
  set: readonly Entry[];
  base: CommitChanges["base"]["kind"];
  /** The parent count of the commit and the index of the compared parent. */
  parents: number;
  parent: number;
  wsl: boolean;
  /** The 001 reason that blocks a mutation: a running operation, an unfinished operation, or unmerged entries. */
  block: string | null;
  /** A status operation runs. Save as reads only, so this is its only block (tasks.md T108). */
  running: boolean;
  /** Feature 014 spec FR-031: the reasons of T, F, and H, the same as their keys give. Absent without the 014 path tools. */
  paths?: { showInTree: string | null; filterFiles: string | null; fileHistory: string | null };
};

const SORT: { value: SortChoice; label: string }[] = [
  { value: "path tree", label: "Path, tree" },
  { value: "path flat", label: "Path, flat" },
  { value: "extension tree", label: "Extension, tree" },
  { value: "extension flat", label: "Extension, flat" },
  { value: "status tree", label: "Status, tree" },
  { value: "status flat", label: "Status, flat" },
];
const KIND_LIMIT = (e: Pick<Entry, "kind" | "status">): string | null =>
  e.kind === "submodule" ? LIMITATION_TEXT.submodule : e.kind === "link" ? LIMITATION_TEXT.symlink : e.status === "type-changed" ? LIMITATION_TEXT.type : null;
const VERSION_LIMIT = (e: Entry): string | null => (e.status === "deleted" ? T.deleted : e.kind === "submodule" ? LIMITATION_TEXT.submodule : e.kind === "link" ? LIMITATION_TEXT.symlink : null);

// `ignoreBOM` keeps a leading U+FEFF, which is part of the name.
const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const count = new Intl.NumberFormat("en-US");
/** The path as strict UTF-8, or null. */
export function utf8Path(pathBytes: string): string | null {
  try {
    return strict.decode(Uint8Array.from(atob(pathBytes), (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** The reason of the first refusing row of `set`. Several rows name the refusing path. */
function setReason(set: readonly Entry[], of: (e: Entry) => string | null): string | null {
  for (const e of set) {
    const why = of(e);
    if (why !== null) return set.length > 1 ? blockedBy(utf8Path(e.pathBytes) ?? "", why) : why;
  }
  return null;
}

function group1(input: HistoryMenuInput, variants: boolean, keys: boolean): ToolItem[] {
  const { row, set, base } = input;
  const folder = row.kind === "folder" ? T.folder : null;
  const k = (key: keyof typeof KEYS) => (keys ? { keys: KEYS[key] } : {});
  const shallow = base === "shallow" ? T.shallow : null;
  const many = set.length > DIFFTOOL_FILES_PER_ACTION ? T.difftoolLimit : null;
  const variant = (of: (e: Entry) => string | null) => folder ?? many ?? setReason(set, (e) => KIND_LIMIT(e) ?? of(e));
  const parentCommit = variant(() => shallow);
  const name = input.parents > 1 ? `Parent ${input.parent + 1} → this commit` : "Parent → this commit";
  const children: ToolItem[] = [
    { tool: "difftool-parent-commit", label: name, ...k("difftool"), reason: parentCommit },
    { tool: "difftool-parent-working", label: "Parent → working file", ...k("difftoolParentWorking"), reason: variant((e) => shallow ?? (e.status === "added" ? T.added : null)) },
    { tool: "difftool-commit-working", label: "This commit → working file", ...k("difftoolCommitWorking"), reason: variant((e) => (e.status === "deleted" ? T.deleted : null)) },
  ];
  // A click on the item runs the first variant, so the item keeps its submenu while any variant is available.
  const top = children.every((c) => c.reason !== null) ? parentCommit : null;
  const version = folder ?? (row.kind === "file" ? VERSION_LIMIT(row.entry) : null);
  const saveLimit = folder ?? (set.length > SAVE_FILES_PER_ACTION ? T.saveLimit : setReason(set, VERSION_LIMIT));
  const saveBlocked = saveLimit === null && input.running;
  return [
    { tool: "difftool", label: "Open with difftool", ...k("difftool"), reason: variants ? top : parentCommit, ...(variants ? { items: children } : {}) },
    { tool: "edit", label: "Edit working file", ...k("editFile"), reason: folder },
    { tool: "open", label: "Open working file", ...k("openFile"), reason: folder },
    { tool: "open-with", label: "Open working file with…", ...k("openFileWith"), reason: folder },
    { tool: "open-version", label: "Open this version", ...k("openVersion"), reason: version },
    { tool: "open-version-with", label: "Open this version with…", ...k("openVersionWith"), reason: version },
    { tool: "save", label: set.length > 1 ? `Save ${count.format(set.length)} files…` : "Save as…", ...k("saveAs"), reason: saveBlocked ? RUNNING_REASON : saveLimit, ...(saveBlocked ? { blocked: true as const } : {}) },
  ];
}

/** Plan D11 groups 1 to 4 of a History row. The caller adds the 012 destructive group. */
export function historyFileMenu(input: HistoryMenuInput): ToolItem[][] {
  const { row, set, block, wsl } = input;
  const folder = row.kind === "folder" ? T.folder : null;
  const entry = row.kind === "file" ? row.entry : null;
  // A folder row copies its own path; the caller checks it.
  const badPath = set.some((e) => utf8Path(e.pathBytes) === null) ? T.path : null;
  const copies: ToolItem[] = [
    { tool: "copy-relative", label: "Copy relative path(s)", reason: badPath },
    { tool: "copy-full", label: "Copy full path(s)", reason: badPath },
    ...(wsl ? [{ tool: "copy-wsl" as const, label: "Copy WSL path(s)", reason: badPath }] : []),
  ];
  const own = entry === null ? null : entry.kind === "submodule" ? LIMITATION_TEXT.submodule : null;
  const one = set.length > 1 ? T.oneFile : null;
  const renameLimit = entry === null ? null : (own ?? one ?? (entry.kind === "link" ? LIMITATION_TEXT.symlink : null));
  const stopLimit = own ?? one;
  return [
    group1(input, true, true),
    [
      { tool: "reveal", label: "Show in Explorer", reason: null },
      { tool: "copy-paths", label: "Copy path(s)", reason: null, items: copies },
      { tool: "blame", label: "Blame", keys: KEYS.blame, reason: folder ?? own },
      { tool: "find", label: "Find file…", keys: { aria: "Control+F", text: "Ctrl+F" }, reason: null },
      // Feature 014 spec FR-031 and plan.md D9 "Menu items": T, F, H after "Find file…", the Git Extensions order.
      ...(input.paths === undefined
        ? []
        : [
            { tool: "show-in-tree" as const, label: "Show in File tree", keys: KEYS.showInTree, reason: input.paths.showInTree },
            { tool: "filter-files" as const, label: set.length > 1 ? `Filter ${count.format(set.length)} files in grid` : "Filter file in grid", keys: KEYS.filterFiles, reason: input.paths.filterFiles },
            { tool: "file-history" as const, label: "File history", keys: KEYS.fileHistory, reason: input.paths.fileHistory },
          ]),
    ],
    [
      { tool: "rename", label: "Rename / move…", keys: KEYS.renameFile, reason: folder ?? renameLimit ?? block, ...(folder === null && renameLimit === null && block !== null ? { blocked: true as const } : {}) },
      { tool: "stop-tracking", label: "Stop tracking", reason: folder ?? stopLimit ?? block, ...(folder === null && stopLimit === null && block !== null ? { blocked: true as const } : {}) },
    ],
    [{ tool: "sort", label: "Sort and group by", reason: null, radio: SORT }],
  ];
}

/** Spec FR-062 and board 15 e: the row menu of a file of a stash entry part. No variants, no keys, and no 012 item. */
export function stashFileMenu(input: HistoryMenuInput): ToolItem[][] {
  return [
    group1(input, false, false),
    [{ tool: "reveal", label: "Show in Explorer", reason: null }],
    [
      { tool: "rename", label: "Rename / move…", reason: T.stashReadOnly },
      { tool: "stop-tracking", label: "Stop tracking", reason: T.stashReadOnly },
    ],
  ];
}

/** Plan D11 "Commit view rows": the four items that close group 1. Spec FR-014 refusals for Open with difftool from the status record. */
export function commitViewTools(entry: ChangeEntry, list: "unstaged" | "staged"): ToolItem[] {
  return [
    { tool: "difftool", label: "Open with difftool", keys: KEYS.difftool, reason: commitDifftoolReason(entry, list) },
    { tool: "edit", label: "Edit file", keys: KEYS.editFile, reason: null },
    { tool: "open", label: "Open file", keys: KEYS.openFile, reason: null },
    { tool: "open-with", label: "Open file with…", keys: KEYS.openFileWith, reason: null },
  ];
}

// Porcelain v2: the modes are `<mH> <mI> <mW>`, and X describes HEAD to index, Y index to worktree.
const LINK_MODE = "120000";
export function commitDifftoolReason(entry: ChangeEntry, list: "unstaged" | "staged"): string | null {
  if (entry.category === "untracked") return NO_HISTORY;
  if (entry.category === "conflicted") return LIMITATION_TEXT.state;
  if (entry.submodule?.startsWith("S") === true) return LIMITATION_TEXT.submodule;
  const sides = list === "staged" ? entry.modes?.slice(0, 2) : entry.modes?.slice(1, 3);
  if (sides?.includes(LINK_MODE) === true) return LIMITATION_TEXT.symlink;
  if (entry.xy?.[list === "staged" ? 0 : 1] === "T") return LIMITATION_TEXT.type;
  return null;
}
