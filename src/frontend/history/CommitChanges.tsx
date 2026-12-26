// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { ArrowDown01Icon, ArrowRight01Icon, ArrowTurnBackwardIcon, ArrowUp01Icon, CherryIcon, Copy01Icon, CubeIcon, File01Icon, Folder01Icon, InformationCircleIcon, ListIcon, ListTreeIcon, MoreHorizontalIcon, Search01Icon, Undo03Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { lazy, memo, Suspense, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from "react";
import { useRemeasure, useTextRow } from "../layout/fonts";
import type { CommitChanges as Changes, CommitFile } from "../../contracts/envelope";
import { MULTI_FILE_ACTION_FILES } from "../../contracts/limits";
import type { BridgeResponse } from "../bridge";
import { compareStringKeys, treeStringKey } from "../../contracts/tree-order";
import { LimitedOutput, unknownReadText, useCopy } from "../app/RepositoryStates";
import { WarningIcon } from "../app/NoticeBand";
import { ActionMenu, type ActionGroup, type ActionItem } from "../components/action-menu";
import { ITEM_FIND } from "./commit-texts";
import { IconButton } from "../components/icon-button";
import { TextTooltip } from "../components/text-tooltip";
import { matches } from "../components/switcher-popover";
import { Button } from "../components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { FIND_IN_FILES_KEYS, isEditable, KEYS, scopedAction, type ScopedAction } from "../keyboard/shortcuts";
import { FILE_LANE, type Profile } from "../layout/profiles";
import { Splitter } from "../layout/Splitter";
import { DiffToolbar, viewBlocks, VIEW_TEXT, WhitespaceOnly } from "../changes/DiffToolbar";
import { WordRows } from "../changes/WordRows";
import { SubmodulePreview, useSubmoduleChange, type ChangeRead, type SubmoduleReader } from "../changes/SubmodulePreview";
import { markIds } from "../changes/file-tree";
import { changeRows, decodePatch, firstChange, patchRows, pickLines, rowOf, singularPatch, stepRange, type LineRange, type Patch } from "../changes/hunk-mapping";
import { useLineKeeper, wordChange } from "../changes/line-keeper";
import { LIMITATION_TEXT } from "../changes/limitation-text";
import { AlertConfirm } from "../changes/RevertConfirm";
import { BLOCKED_TEXT } from "../changes/HunkControls";
import { actionName, blockedBy, LINE_REVERT_TEXT, MORE_ACTIONS, REVERT_UNAVAILABLE } from "../changes/revert-text";
import { APPROVED, fileItem, filesConfirm, folderReason, historyFilesOutcome, historyLinesOutcome, historyRefusal, hunkItem, linesConfirm, linesStatusReason, listingOf, type ConfirmTexts, type FileAction, type FilesPlan, type HistoryAction, type LinesAction, type LinesPlan, type Listing } from "./history-revert-text";
import type { BlameRequest, ChangesRead, HistoryView, Inspection } from "../state/history-view";
import { HISTORY_FILTER_PATH_BYTES, HISTORY_FILTER_PATHS, REPO_PATH_BYTES } from "../../contracts/limits";
import { repoPathRefusal } from "../../contracts/repo-path";
import { bytesOf, strictText, type CommitTree } from "../state/commit-tree";
import { readingLine as blameLineOf } from "./reading-line";
import { TreeBrowser } from "./TreeBrowser";
import { TreeFileView } from "./TreeFileView";
import { shownChanges, textOf } from "../state/history-view";
import { READS_TRUST_TEXT } from "../trust/TrustChip";
import { linuxPathOf } from "../../contracts/wsl-route";
import { historyFileMenu, stashFileMenu, utf8Path, type FileTool, type HistoryMenuInput, type SortChoice, type ToolItem } from "./file-menu";
import { FILE_TOOL_TEXT } from "./file-tools-text";
import { RenameDialog } from "./RenameDialog";
import { TARGET_TEXT } from "./SearchView";

// Feature 005 plan.md D3 (layout, selection, parent picker, texts, diff header) and D15 "History view" and "Changed files keys".
// Spec FR-005 to FR-014, FR-017, FR-068.

const PatchView = lazy(() => import("../changes/PatchView"));
// The Pierre worker pool. It mounts with the first History diff and stays while this region stays.
const PatchPool = lazy(() => import("../changes/PatchPool"));

type Entry = Changes["files"][number];
export type ChangeRow =
  | { kind: "file"; key: string; depth: number; entry: Entry; flat: boolean; pos: number; size: number }
  | { kind: "folder"; key: string; depth: number; name: string; path: string; count: number; expanded: boolean; pos: number; size: number; group?: true; /** The folder path bytes, base64. A group row has none. */ pathBytes?: string };

export const FILTER_FILES = "Filter files";
export const NO_FILE_MATCH = "No file matches the filter.";
const ROOT_TEXT = "Compared with an empty tree. This is a root commit.";
const SHALLOW_TEXT = "Arbareto cannot show the changes. The parent of this commit is not in this shallow clone.";
const READING_FILES = "Arbareto reads the changed files.";
const READING_DIFF = "Arbareto reads the diff.";
const BINARY_TEXT = "Binary file. Arbareto does not show its changes.";
// Contract Δ3 `readCommitFile`: UNSUPPORTED_COMPARISON with the reason `path`.
const PATH_TEXT = "This path name is not supported.";
// Feature 014 plan.md D9 texts.
const NOT_IN_COMMIT = "This file is not in this commit.";
const PATH_LIMIT = `A filter holds at most ${HISTORY_FILTER_PATHS} paths.`;
const GROUP_ROW = "This row is a group, not a path.";
const BYTES_LIMIT = `A filter holds at most ${HISTORY_FILTER_PATH_BYTES.toLocaleString("en-US")} bytes of paths and ${REPO_PATH_BYTES.toLocaleString("en-US")} bytes per path.`;
const utf8Length = (path: string) => encoder.encode(path).length;
/** Feature 014 contract Δ3 `searchHistory` reason `length`: the UTF-8 bytes of each path and of all paths. */
const filterBytesReason = (paths: readonly string[]): { reason: string } | null =>
  paths.some((p) => repoPathRefusal(p) === "length") || paths.reduce((sum, p) => sum + utf8Length(p), 0) > HISTORY_FILTER_PATH_BYTES ? { reason: BYTES_LIMIT } : null;
const TREE_TAB = "File tree";
/** Feature 014 spec FR-020: a path is in the filter when it equals a filter path or lies below it. */
export function inFilter(path: Uint8Array, filters: readonly Uint8Array[]): boolean {
  return filters.some((f) => (path.length === f.length || (path.length > f.length && path[f.length] === 0x2f)) && f.every((b, i) => path[i] === b));
}
const encoder = new TextEncoder();
/** Feature 014 spec FR-020: the first file in tree order whose path or old path is in the filter, or null. */
export function stickyFile(sorted: readonly Entry[], paths: readonly string[]): Entry | null {
  if (paths.length === 0) return null;
  const filters = paths.map((p) => encoder.encode(p));
  return sorted.find((e) => inFilter(bytesOf(e.pathBytes), filters) || (e.oldPathBytes !== undefined && inFilter(bytesOf(e.oldPathBytes), filters))) ?? null;
}
const noSubscribe = () => () => {};
const STATUS_WORD: Record<Entry["status"], string> = { added: "added", deleted: "deleted", modified: "modified", renamed: "renamed", "type-changed": "type changed" };
const STATUS_LETTER: Record<Entry["status"], string> = { added: "A", deleted: "D", modified: "M", renamed: "R", "type-changed": "T" };
// 004 plan.md D16: M in Warning text, A in Added text, D in Removed text, R and T in Text. The letter is text, so color is never the only cue.
const LETTER_COLOR: Record<Entry["status"], string> = { added: "text-added", deleted: "text-removed", modified: "text-warning", renamed: "text-text", "type-changed": "text-text" };
const KIND_WORD = { file: "file", link: "symbolic link", submodule: "submodule" } as const;
const count = new Intl.NumberFormat("en-US");
// 001 plan.md "History graph design": a short ID is the first 12 hex digits.
const shortId = (oid: string) => oid.slice(0, 12);
const limitText = (n: number) => `This commit changes more files than Arbareto shows. Arbareto shows the first ${count.format(n)}.`;
const emptyText = (parent: number | null) => (parent === null ? "This commit changes no file." : `This commit changes no file compared with parent ${parent + 1}.`);
export const failureText = (what: string, code: string | null) => (code === null ? unknownReadText(what) : `Arbareto cannot read ${what.toLowerCase()}: ${code}.`);
const ROW_HEIGHT = 26;
const VIRTUAL_MIN = 200;
const SLASH = "/";

// ---- Rows ----

/** Spec FR-015 to FR-017: the listing in tree order. A submodule sorts as a folder. One key per entry, built once per listing. */
export function treeOrder(files: readonly Entry[]): Entry[] {
  return files
    .map((entry) => ({ entry, key: treeStringKey(atob(entry.pathBytes), entry.kind === "submodule") }))
    .sort((a, b) => compareStringKeys(a.key, b.key))
    .map((k) => k.entry);
}

type Folder = { name: string; children: Map<string, Folder | Entry>; count: number; shown: number };
const isFolder = (node: Folder | Entry): node is Folder => "children" in node;
const display = (binary: string) => textOf(btoa(binary));

export type OrderKey = "path" | "extension" | "status";
/** Feature 013 data-model §10: the text after the last "." of the last component, when that "." is not its first character; else empty. */
export function extensionOf(pathBytes: string): string {
  const binary = atob(pathBytes);
  const name = binary.slice(binary.lastIndexOf(SLASH) + 1);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : display(name.slice(dot + 1));
}
const groupOf: Record<Exclude<OrderKey, "path">, (entry: Entry) => string> = { extension: (e) => extensionOf(e.pathBytes), status: (e) => STATUS_WORD[e.status] };

/**
 * The shown rows of `sorted` (tree order). A folder with one folder child joins it, as "docs/drafts". `keep` hides the rejected files and the folders without a kept file.
 * Feature 013 plan.md D10: `order` extension or status sorts by the group value, then in tree order. The tree layout puts each group under a group row. Files with no extension stay above the groups.
 */
export function commitRows(sorted: readonly Entry[], layout: "tree" | "flat", collapsed: ReadonlySet<string>, keep?: (entry: Entry, path: string) => boolean, order: OrderKey = "path"): ChangeRow[] {
  const out: ChangeRow[] = [];
  const kept = (entry: Entry) => keep === undefined || keep(entry, textOf(entry.pathBytes));
  const fileRow = (entry: Entry, depth: number, pos: number, size: number): ChangeRow => ({ kind: "file", key: entry.pathBytes, depth, entry, flat: layout === "flat", pos, size });
  const group = order === "path" ? null : groupOf[order];
  const groups = new Map<string, Entry[]>();
  if (group !== null)
    for (const entry of sorted) {
      const value = group(entry);
      const files = groups.get(value);
      if (files === undefined) groups.set(value, [entry]);
      else files.push(entry);
    }
  const values = [...groups.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  if (layout === "flat") {
    const shown = (group === null ? sorted : values.flatMap((v) => groups.get(v)!)).filter(kept);
    shown.forEach((entry, i) => out.push(fileRow(entry, 0, i + 1, shown.length)));
    return out;
  }
  if (group === null) return treeRows(sorted, 0, "", out, kept, collapsed, fileRow);
  const named = values.filter((v) => v !== "" && groups.get(v)!.some(kept));
  if (groups.has("")) treeRows(groups.get("")!, 0, "", out, kept, collapsed, fileRow);
  named.forEach((value, i) => {
    const files = groups.get(value)!;
    const key = `g:${value}`;
    const expanded = !collapsed.has(key);
    out.push({ kind: "folder", key, depth: 0, name: value, path: value, count: files.length, expanded, pos: i + 1, size: named.length, group: true });
    if (expanded) treeRows(files, 1, `${key}/`, out, kept, collapsed, fileRow);
  });
  return out;
}

function treeRows(sorted: readonly Entry[], base: number, scope: string, out: ChangeRow[], kept: (entry: Entry) => boolean, collapsed: ReadonlySet<string>, fileRow: (entry: Entry, depth: number, pos: number, size: number) => ChangeRow): ChangeRow[] {
  const root: Folder = { name: "", children: new Map(), count: 0, shown: 0 };
  for (const entry of sorted) {
    const parts = atob(entry.pathBytes).split(SLASH);
    const k = kept(entry) ? 1 : 0;
    let node = root;
    node.count++;
    node.shown += k;
    for (let j = 0; j < parts.length - 1; j++) {
      const part = parts[j]!;
      let next = node.children.get(`d${part}`) as Folder | undefined;
      if (next === undefined) node.children.set(`d${part}`, (next = { name: part, children: new Map(), count: 0, shown: 0 }));
      next.count++;
      next.shown += k;
      node = next;
    }
    node.children.set(`f${entry.fileId}`, entry);
  }
  const walk = (folder: Folder, prefix: string, depth: number) => {
    const children = [...folder.children.values()].filter((child) => (isFolder(child) ? child.shown > 0 : kept(child)));
    children.forEach((child, i) => {
      if (!isFolder(child)) return void out.push(fileRow(child, depth, i + 1, children.length));
      let node = child;
      let name = node.name;
      while (node.children.size === 1) {
        const only = node.children.values().next().value!;
        if (!isFolder(only)) break;
        node = only;
        name += SLASH + node.name;
      }
      const path = prefix + name;
      const key = `${scope}d:${btoa(path)}`;
      const expanded = !collapsed.has(key);
      out.push({ kind: "folder", key, depth, name: display(name), path: display(path), count: node.count, expanded, pos: i + 1, size: children.length, pathBytes: btoa(path) });
      if (expanded) walk(node, path + SLASH, depth + 1);
    });
  };
  walk(root, "", base);
  return out;
}

type FileRow = Extract<ChangeRow, { kind: "file" }>;
/** The file name and, in a flat row, the folder part. A tree row shows the folder through its parents. Only shown rows decode (spec FR-068). */
function fileNames(row: FileRow): { name: string; folder: string } {
  const binary = atob(row.entry.pathBytes);
  const cut = binary.lastIndexOf(SLASH);
  return { name: display(binary.slice(cut + 1)), folder: !row.flat || cut < 0 ? "" : display(binary.slice(0, cut + 1)) };
}

/** Plan.md D3 "File row name". */
function rowName(row: FileRow, name: string): string {
  const e = row.entry;
  const kind = e.kind === "submodule" ? ", submodule" : "";
  const renamed = e.oldPathBytes === undefined ? "" : `, renamed from ${textOf(e.oldPathBytes)}`;
  return `${name}${kind}, ${STATUS_WORD[e.status]}${renamed}`;
}

// ---- The region ----

export type CommitChangesProps = {
  inspection: Inspection;
  view: HistoryView;
  /** The selected commit. */
  oid: string;
  profile: Profile;
  /** Trust… of a read that needs trust. It resolves true after an approval. */
  onTrust(): Promise<boolean>;
  /** Blame of the shown file (spec FR-053). */
  /** `line` is the line that the user reads in the version of `request`. */
  onBlame(request: BlameRequest, line?: number): void;
  /** Ctrl+F focuses it while the focus is in Changed files or in the diff (plan.md D15 keyboard map). */
  filterRef?: RefObject<HTMLInputElement | null>;
  /** The Changed files width and layout. The Workbench keeps them, so they survive the blame view. */
  panes: HistoryPanes;
  onPanes(next: Partial<HistoryPanes>): void;
  /** Feature 005 plan.md D19: the preview reads and Open submodule of a submodule row. */
  submodules?: SubmoduleReader;
  /** Feature 012 plan.md D10: the file, hunk, and line actions. Without it, the list has no marks and no row menu, and the diff has no hunk action. */
  revert?: HistoryRevert;
  /** Feature 013 plan.md D11: the file tools of the row menu, the keys, and F3 in the diff body. */
  tools?: FileTools;
  /** Feature 014: the path filter, the File tree tab, and the T, F, and H keys. Without it, the list has none of them. */
  paths?: PathTools;
  /** Feature 026 spec FR-002: "Find in files…" in the row menu opens the search view for this commit. */
  onFindInFiles?(): void;
  /** False while another view covers History, which stays mounted. A waiting action then drops. */
  shown?: boolean;
  /** Feature 026 plan.md D5: Show diff of a search match. It selects the file of `pathBytes` once: `onUsed` drops the target. Without that file in the listing, `onAbsent` runs with the listing completeness. */
  diffTarget?: DiffTarget | null;
};
export type DiffTarget = { oid: string; pathBytes: string; line: number; onAbsent(complete: boolean): void; onUsed(): void };
/** Feature 026 spec FR-024: the diff scrolls to the new-side `line` when a hunk holds it. */
export type DiffLine = { oid: string; pathBytes: string; line: number };
/** Feature 013 data-model §1. The renderer sends listing IDs, never a path. `path` gives only the result texts. */
export type FileTools = {
  /** Spec FR-062: a stash entry part. The menu has no variants, no keys, and read-only Rename and Stop tracking. */
  stash?: boolean;
  wsl: boolean;
  /** The `identity.worktreeRoot` of the shown status read, for Copy full path(s). */
  root: string;
  /** The 001 reason that blocks Rename and Stop tracking, or null. */
  block: string | null;
  /** 004 plan.md D15 running rule: the block reason shows only in the tooltip, and a key shows no status. */
  quiet: boolean;
  difftool(source: { changesId: string; fileIds: number[] }, variant: "parent-commit" | "parent-working" | "commit-working"): void;
  open(source: { changesId: string; fileId: number }, version: "working" | "revision", verb: "open" | "openWith" | "edit"): void;
  save(changesId: string, fileIds: number[], path: string | null): void;
  /** `path` names the row in the absent text. `folder`: the base64 path bytes of a folder row, a proper prefix of the file path (005 contract Δ3). */
  reveal(source: { changesId: string; fileId: number }, path: string, folder?: string): void;
  /** Runs the review, then the run. The answer is the refusal text for the dialog, or null. */
  rename(source: { changesId: string; fileId: number }, from: string, to: string): Promise<string | null>;
  stopTracking(source: { changesId: string; fileId: number }, path: string): void;
  onStatus(text: string): void;
};
export type PathTool = "showInTree" | "filterFiles" | "fileHistory";
const PATH_TOOL = { "show-in-tree": "showInTree", "filter-files": "filterFiles", "file-history": "fileHistory" } as const satisfies Record<string, PathTool>;
export type PathTools = {
  filterPaths: readonly string[];
  /** F and H, and "Add <old> to the filter": the new path filter. `history` moves the focus to the History list (spec FR-017). */
  onPaths(paths: string[], tool: "filterFiles" | "fileHistory"): void;
  tree: CommitTree;
  /** A refusal that sends nothing. */
  onStatus(text: string): void;
  /** The History list. A closing row menu returns the focus there after "File history" (spec FR-017). */
  historyList?(): HTMLElement | null;
};
/** Feature 012 data-model §1 payloads without `snapshotId`. The Workbench adds the current snapshot. */
export type HistoryReviewPayload = { action: FileAction; changesId: string; fileIds: number[] } | { action: LinesAction; changesId: string; fileId: number; patchId: string; hunk: number; lines?: number[] };
export type HistoryRevert = {
  /** The reason that blocks every action: a running operation, an unfinished operation, unmerged entries, or a status read that is not current (spec FR-002, research.md R6). */
  reason: string | null;
  /** Plan D15 running rule: the reason shows only in the tooltip, and a key shows no status. */
  quiet: boolean;
  review(payload: HistoryReviewPayload, label: string, files: number, refusal: (response: BridgeResponse) => string[]): Promise<{ token: string; plan: unknown } | null>;
  run(action: HistoryAction, token: string, label: string, outcome: (response: BridgeResponse) => { text: string; lines: string[] } | undefined): Promise<BridgeResponse | null>;
  /** A refusal that sends nothing, such as a folder row or no selected hunk. */
  onStatus(text: string): void;
};
// Spec FR-022 order: revert (R), cherry-pick (S), reset to the parent (Shift+R), reset to this commit (Shift+S).
const FILE_ACTIONS: readonly FileAction[] = ["history-revert-files", "history-cherry-pick-files", "history-reset-files", "history-reset-to-commit-files"];
const ACTION_KEY: Record<FileAction, ScopedAction> = { "history-revert-files": "revertCommitChange", "history-cherry-pick-files": "cherryPickChange", "history-reset-files": "resetToParent", "history-reset-to-commit-files": "resetToCommit" };
const KEY_ACTION = new Map(Object.entries(ACTION_KEY).map(([action, key]) => [key, action as FileAction]));
const ACTION_ICON = { "history-revert-files": Undo03Icon, "history-cherry-pick-files": CherryIcon, "history-reset-files": ArrowTurnBackwardIcon, "history-reset-to-commit-files": ArrowTurnBackwardIcon } as const;
// Feature 005 plan.md D15 "Commit view row menu" width. An unavailable reason wraps below its label.
const ROW_MENU_WIDTH = 300;
/** `ids` and `anchor` are file IDs of the listing `result`. */
type Marks = { result: Changes; ids: ReadonlySet<number>; anchor: number | null };
type Confirm = { action: HistoryAction; texts: ConfirmTexts; token: string; label: string; anchor: HTMLElement; changesId: string; outcome(response: BridgeResponse): { text: string; lines: string[] } | undefined; done?: () => void };
/** Feature 013 data-model §10: `layout` and `order` form `HistoryPanes.order`. */
export type HistoryPanes = { width: number; layout: "tree" | "flat"; order: OrderKey };
// Plan.md D15 "History view": the Changed files region is 288 px wide.
export const HISTORY_PANES: HistoryPanes = { width: 288, layout: "tree", order: "path" };

/** Feature 015 plan.md D5: the view ID source of the parts. History passes its view, and a stash part passes a constant. */
export type ViewSource = Pick<HistoryView, "subscribe" | "readView"> & Partial<Pick<HistoryView, "viewFailed">>;
const neverFails = () => false;

/** Feature 015 plan.md D5: the listing read and the 012 confirm slot that the list part and the diff part share. One instance serves one listing. */
export function useCommitChanges(inspection: Inspection, view: ViewSource, oid: string, submodules?: SubmoduleReader, filterPaths: readonly string[] = []) {
  const readView = () => view.readView(oid, false);
  const viewId = useSyncExternalStore(view.subscribe, readView, readView);
  const state = useSyncExternalStore(inspection.subscribe, inspection.getState, inspection.getState);
  const [parent, setParent] = useState({ oid, index: 0 });
  const index = parent.oid === oid ? parent.index : 0;
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (viewId !== null) void inspection.readChanges(viewId, oid, index, attempt > 0);
  }, [inspection, viewId, oid, index, attempt]);
  // During a Refresh, the listing of the ended view stays until the new view has read the commit (002 FR-008).
  const read = state.changes !== null && state.changes.oid === oid && state.changes.parent === index && (state.changes.viewId === viewId || shownChanges(state.changes) !== null) ? state.changes : null;
  const result = shownChanges(read);
  const ended = useSyncExternalStore(view.subscribe, inspection.listingEnded, inspection.listingEnded);
  const viewFailed = view.viewFailed ?? neverFails;
  const failed = useSyncExternalStore(view.subscribe, viewFailed, viewFailed);
  const sorted = useMemo(() => (result === null ? [] : treeOrder(result.files)), [result]);
  const file = state.file !== null && result !== null && state.file.changesId === result.changesId ? state.file : null;
  // The single 012 confirm slot and review lock of the listing: a file action and a line action never run at once.
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  if (confirm !== null && confirm.changesId !== result?.changesId) setConfirm(null);
  const reviewing = useRef(false);
  // The last review press that waits for a new listing, in the list or in the diff.
  const heldReview = useRef<object | null>(null);
  const listRef = useRef<HTMLElement>(null);
  // The diff sets it while it shows: the blame line of `CommitDiff`.
  const readingLine = useRef<(() => number) | null>(null);
  const listing = useMemo<Listing>(() => listingOf(sorted), [sorted]);
  // The list state lives here, so it survives a profile change that remounts the parts.
  const [collapsed, setCollapsed] = useState<{ id: string | null; keys: ReadonlySet<string> }>({ id: null, keys: new Set() });
  const [query, setQuery] = useState("");
  // Data-model §10: the marks stay in a new listing of the same commit and parent. Another commit, another parent, or a failed read clears them.
  const [marked, setMarked] = useState<Marks | null>(null);
  if (marked !== null && marked.result !== result) setMarked(result === null ? null : carryMarks(marked, result, listing, index));
  const [menu, setMenu] = useState<{ key: string; anchor: HTMLElement; byKey: boolean } | null>(null);

  // Spec FR-007: the first file in tree order shows its diff. Feature 014 spec FR-020: a path filter selects the sticky file first.
  useEffect(() => {
    if (result !== null && file === null) void inspection.selectFile((stickyFile(sorted, filterPaths) ?? sorted[0])?.fileId ?? null);
  }, [result]);

  const selected = file === null ? null : (sorted.find((e) => e.fileId === file.fileId) ?? null);
  // Contract Δ3 `readSubmoduleChange`: `record` is the `fileId` of the retained listing of this view, commit, and parent.
  const source = selected?.kind === "submodule" && result !== null ? { kind: "commit" as const, viewId: result.viewId, oid: result.oid, parent: index, record: selected.fileId } : null;
  const submoduleRead = useSubmoduleChange(submodules, source, null);
  // As `selectFile`: an UNKNOWN_TARGET of the ended listing is no result. The new listing reads again.
  const change = ended && submoduleRead !== null && submoduleRead !== "pending" && submoduleRead.code === "UNKNOWN_TARGET" ? "pending" : submoduleRead;
  return { inspection, read, result, sorted, file, selected, listing, index, setParent: (i: number) => setParent({ oid, index: i }), retry: () => setAttempt((n) => n + 1), confirm, setConfirm, reviewing, heldReview, listRef, readingLine, collapsed, setCollapsed, query, setQuery, marked, setMarked, menu, setMenu, change, submodules, viewId, ended, failed };
}
export type CommitChangesModel = ReturnType<typeof useCommitChanges>;

/** The entry with the same path bytes. `byPath` also holds the old path of a rename. */
const entryNow = (listing: Listing, pathBytes: string): Entry | undefined => {
  const now = listing.byPath.get(pathBytes);
  return now?.pathBytes === pathBytes ? now : undefined;
};
/** The marks in a new listing, by path bytes. A path that the new listing does not hold drops. Null: another commit or parent. */
function carryMarks({ result: old, ids, anchor }: Marks, result: Changes, listing: Listing, parent: number): Marks | null {
  if (old.oid !== result.oid || old.parents[parent] !== result.parents[parent]) return null;
  // The contract gives `files[i].fileId === i`.
  const idNow = (id: number) => entryNow(listing, old.files[id]!.pathBytes)?.fileId ?? null;
  return { result, ids: new Set([...ids].flatMap((id) => idNow(id) ?? [])), anchor: anchor === null ? null : idNow(anchor) };
}
type FailedRead = Extract<ChangesRead, { state: "failed" }>;
const readFailureText = (read: FailedRead) => (read.trust ? READS_TRUST_TEXT : read.remedy?.text ?? failureText("The changed files", read.code));
/** A limited listing does not prove that the commit leaves the file unchanged. */
const goneText = (result: Changes) => (result.completeness.state === "limited" ? limitText(result.completeness.shown) : TARGET_TEXT.notChanged);
/**
 * 002 FR-008: the listing ID of a kept row is void. An action on that row waits here for the new listing. It then runs once on the entries with the same path bytes.
 * `api` gives the functions of the last render. Another commit, parent, or repository shows no kept rows, so the action drops. It also drops after a failed read. The text of that read shows.
 * `drop` gets the text of a failed listing read, else null. Only the last press of a `review` action runs, because one confirmation shows at a time.
 * The returned function answers true when the action waits.
 */
function useHeld<A>(model: CommitChangesModel, api: A, onStatus: ((text: string) => void) | undefined, waits = model.ended) {
  const { inspection, read, result, listing, failed, heldReview } = model;
  const held = useRef(new Map<string, { oid: string; paths: string[]; review: boolean; run(api: A, entries: Entry[]): void; drop?(api: A, text: string | null): void }>());
  useEffect(() => {
    if (held.current.size === 0 || (result !== null && !failed && waits)) return;
    const actions = [...held.current.values()];
    held.current.clear();
    for (const action of actions) {
      const { oid, paths, review, run, drop } = action;
      if (review && heldReview.current !== action) continue;
      if (result === null || failed || result.oid !== oid) {
        drop?.(api, read?.state === "failed" ? readFailureText(read) : null);
        continue;
      }
      const entries = paths.flatMap((path) => entryNow(listing, path) ?? []);
      if (entries.length === paths.length) run(api, entries);
      else onStatus?.(goneText(result));
    }
  });
  return (name: string, entries: readonly Entry[], run: (api: A, entries: Entry[]) => void, { wait = inspection.listingEnded(), review = false, drop }: { wait?: boolean; review?: boolean; drop?(api: A, text: string | null): void } = {}): boolean => {
    if (!wait || result === null) return false;
    const paths = entries.map((e) => e.pathBytes);
    const action = { oid: result.oid, paths, review, run, drop };
    const key = [name, ...paths].join("\n");
    // A second press during the wait replaces the first one. A deleted key goes to the end, so the actions run in the order of the last presses.
    held.current.delete(key);
    held.current.set(key, action);
    if (review) heldReview.current = action;
    inspection.listAgain();
    return true;
  };
}

/** The Changed files and diff regions of the selected commit (spec FR-005). Wide and narrow: side by side with a splitter. Constrained: the list above the diff. */
export function CommitChanges({ inspection, view, oid, profile, onTrust, onBlame, filterRef, panes, onPanes, submodules, revert, tools, paths, onFindInFiles, diffTarget = null, shown = true }: CommitChangesProps) {
  const listed = useCommitChanges(inspection, view, oid, submodules, paths?.filterPaths);
  const model = shown ? listed : { ...listed, failed: true };
  const [diffLine, setDiffLine] = useState<DiffLine | null>(null);
  // Another commit or another file drops the line. A Refresh gives a new listing of the same commit, so the line stays.
  if (diffLine !== null && (diffLine.oid !== oid || (model.selected !== null && model.selected.pathBytes !== diffLine.pathBytes))) setDiffLine(null);
  useEffect(() => {
    const { result, sorted } = model;
    if (diffTarget === null || diffTarget.oid !== oid || result === null || model.ended) return;
    diffTarget.onUsed();
    const entry = sorted.find((e) => e.pathBytes === diffTarget.pathBytes);
    // A limited listing does not prove that the commit leaves the file unchanged.
    if (entry === undefined) return void diffTarget.onAbsent(result.completeness.state === "complete");
    if (model.file?.fileId !== entry.fileId) void inspection.selectFile(entry.fileId);
    setDiffLine({ oid, pathBytes: entry.pathBytes, line: diffTarget.line });
  }, [diffTarget, model.result, model.ended, oid]);
  const tree = paths?.tree;
  const tab = useSyncExternalStore(tree?.subscribe ?? noSubscribe, () => tree?.getState().tab ?? "changed", () => tree?.getState().tab ?? "changed");
  const { viewId } = model;
  // Feature 014 spec FR-025: while the File tree tab shows, a new selected commit loads its tree and reveals the current path.
  useEffect(() => {
    if (tree === undefined || tab !== "tree" || viewId === null) return;
    const shown = tree.getState().commit;
    if (shown?.viewId !== viewId || shown.oid !== oid) void tree.open(viewId, oid);
  }, [tree, tab, viewId, oid]);
  const { confirm, setConfirm, listRef } = model;
  async function runConfirm(chosen: Confirm) {
    setConfirm(null);
    const response = await revert?.run(chosen.action, chosen.token, chosen.label, chosen.outcome);
    // Spec FR-042 and plan D10: History keeps the commit, the listing, the marks, and the diff. A success clears the line selection.
    if (response?.state === "succeeded") chosen.done?.();
  }
  const list = <ChangedFilesList model={model} profile={profile} onTrust={onTrust} onBlame={onBlame} filterRef={filterRef} panes={panes} onPanes={onPanes} revert={revert} tools={tools} paths={paths} onFindInFiles={onFindInFiles} />;
  const diff = tree !== undefined && tab === "tree" ? <TreeFileView tree={tree} inspection={inspection} /> : <ChangesDiff model={model} onBlame={onBlame} revert={revert} tools={tools} line={diffLine} onLineUsed={() => setDiffLine(null)} />;
  // A run can replace the anchor row. The focus then goes to the tree's Tab stop, never to the body.
  const treeStop = () => {
    const tree = listRef.current?.querySelector<HTMLElement>('[role="tree"]') ?? null;
    return tree?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]') ?? tree ?? listRef.current;
  };
  const overlays = confirm === null ? null : <HistoryConfirm texts={confirm.texts} finalFocus={() => (confirm.anchor.isConnected ? confirm.anchor : treeStop())} onCancel={() => setConfirm(null)} onConfirm={() => void runConfirm(confirm)} />;
  if (profile === "constrained")
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {list}
        {diff}
        {overlays}
      </div>
    );
  return (
    <>
      {list}
      <Splitter label="Resize changed files" orientation="vertical" value={panes.width} min={FILE_LANE.min} max={FILE_LANE.max} onChange={(next) => onPanes({ width: next })} />
      {diff}
      {overlays}
    </>
  );
}

export type ChangedFilesListProps = Pick<CommitChangesProps, "profile" | "onTrust" | "filterRef" | "panes" | "onPanes" | "revert" | "tools" | "paths"> & {
  /** Feature 013 plan.md D10: Blame (B) of a row. */
  onBlame?: CommitChangesProps["onBlame"];
  model: CommitChangesModel;
  /** Feature 015 board 03: a stash part heading, then the count as a muted number. Without it, the heading is "Changed files (n)". */
  heading?: string;
  /** Feature 015 board 03: false hides the Filter files field and the layout buttons. */
  controls?: boolean;
  /** False keeps the list out of the F6 order. The stash details make only the active list an F6 stop. */
  section?: boolean;
  onFindInFiles?(): void;
};

/** Feature 015 plan.md D5: the Changed files section with its 012 marks and row menu. Without `revert`, the list has no marks. Without `revert` and `tools`, it has no row menu. Feature 014: without `paths`, it has no path filter, File tree, or T, F, and H keys. */
export function ChangedFilesList({ model, profile, onTrust, onBlame, filterRef, panes, onPanes, revert, tools, paths, heading: part, controls = true, section = true, onFindInFiles }: ChangedFilesListProps) {
  const { inspection, read, result, sorted, file, listing, index, reviewing, setConfirm, listRef, collapsed, setCollapsed, query, setQuery, marked, setMarked, menu, setMenu } = model;
  const { width, layout, order } = panes;
  const setLayout = (next: "tree" | "flat") => onPanes({ layout: next });
  // A Refresh gives the same listing a new ID, so the folder state belongs to the commit and the parent.
  const folderId = result === null ? null : `${result.oid}:${index}`;
  const keys = collapsed.id === folderId ? collapsed.keys : EMPTY;
  const keep = query === "" ? undefined : (_: Entry, path: string) => matches(path, query);
  const rows = useMemo(() => commitRows(sorted, layout, keys, keep, order), [sorted, layout, keys, query, order]);
  const [renaming, setRenaming] = useState<{ entry: Entry; anchor: HTMLElement; waiting: boolean } | null>(null);
  // The final focus of a closing row menu: an element, `false` for a dialog that takes the focus, or null for the anchor.
  const focusAfter = useRef<HTMLElement | false | null>(null);
  const marks = marked !== null && marked.result === result ? marked : null;
  const copy = useCopy();

  const toggle = (key: string, open?: boolean) =>
    setCollapsed(({ id, keys: current }) => {
      const next = new Set(id === folderId ? current : EMPTY);
      if (open ?? next.has(key)) next.delete(key);
      else next.add(key);
      return { id: folderId, keys: next };
    });
  const onQuery = (next: string) => {
    setQuery(next);
    // Spec FR-101: a row that the filter hides leaves the marks.
    if (marks !== null && next !== "") setMarked({ ...marks, ids: new Set([...marks.ids].filter((id) => { const e = listing.byId.get(id); return e !== undefined && matches(textOf(e.pathBytes), next); })) });
    // 004 FR-101: a row that the filter hides leaves the selection. No other file gets selected.
    const shown = sorted.find((e) => e.fileId === file?.fileId);
    if (next !== "" && shown !== undefined && !matches(textOf(shown.pathBytes), next)) void inspection.selectFile(null);
  };

  const parents = result?.parents ?? [];
  const total = result === null || result.base.kind === "shallow" ? null : count.format(result.files.length);
  const heading = part ?? (total === null ? "Changed files" : `Changed files (${total})`);
  const headingId = useId();
  const noMatch = query !== "" && sorted.length > 0 && rows.length === 0;

  // Spec FR-022a: the marks apply only when the target row is one of 2 or more marked rows. The set keeps the tree order.
  const targetSet = (entry: Entry): Entry[] => (marks !== null && marks.ids.size > 1 && marks.ids.has(entry.fileId) ? sorted.filter((e) => marks.ids.has(e.fileId)) : [entry]);
  const setOf = (row: ChangeRow): Entry[] => (row.kind === "file" ? targetSet(row.entry) : []);
  // The marks can change during the wait, so a waiting action keeps the set of its press.
  const hold = useHeld(model, { startFile, runTool, onPathTool, renameTo, renaming }, (tools ?? revert ?? paths)?.onStatus);
  const rowNow = (row: ChangeRow, entries: Entry[]): ChangeRow => (row.kind === "file" ? { ...row, entry: entries.find((e) => e.pathBytes === row.entry.pathBytes)! } : row);
  /** Plan D12 unavailable states. The renderer refuses submodule, link, and type rows from the listing (plan D7). */
  function fileReason(action: FileAction, row: ChangeRow, set = setOf(row)): string | null {
    if (row.kind === "folder") return folderReason(action);
    if (revert === undefined) return null;
    if (revert.reason !== null) return revert.reason;
    if (set.length > MULTI_FILE_ACTION_FILES) return APPROVED.limit;
    const first = set.find((e) => rowLimit(e) !== null);
    if (first === undefined) return null;
    return set.length > 1 ? blockedBy(textOf(first.pathBytes), rowLimit(first)!) : LIMITATION_TEXT[rowLimit(first)!];
  }
  async function startFile(action: FileAction, row: ChangeRow, anchor: HTMLElement, set = setOf(row)): Promise<void> {
    if (revert === undefined || result === null || reviewing.current || model.confirm !== null) return;
    const why = fileReason(action, row, set);
    if (why !== null) return void (why === revert.reason && revert.quiet ? undefined : revert.onStatus(why));
    if (row.kind !== "file" || hold(action, set, (now, entries) => void now.startFile(action, rowNow(row, entries), anchor, entries), { review: true })) return;
    model.heldReview.current = null;
    const fileIds = set.map((e) => e.fileId);
    const label = actionName(fileItem(action, set.length));
    const only = set.length === 1 ? set[0]! : null;
    const changesId = result.changesId;
    reviewing.current = true;
    let review: Awaited<ReturnType<HistoryRevert["review"]>>;
    try {
      review = await revert.review({ action, changesId, fileIds }, label, set.length, (response) => historyRefusal(action, response, listing, only));
    } finally {
      reviewing.current = false;
    }
    if (review === null) return;
    const plan = review.plan as FilesPlan;
    // Spec FR-027 and board 3: a rename row names both paths.
    const display = (path: string) => {
      const e = listing.byPath.get(path);
      return e?.oldPathBytes === undefined ? textOf(path) : `${textOf(e.pathBytes)}, renamed from ${textOf(e.oldPathBytes)}`;
    };
    setConfirm({ action, texts: filesConfirm(action, plan, display), token: review.token, label, anchor, changesId, outcome: (response) => historyFilesOutcome(action, response, plan.commit, fileIds, listing) });
  }
  /** Feature 013 plan.md D11 groups 1 to 4 from the typed listing facts. */
  function toolGroups(row: ChangeRow, set = setOf(row)): ToolItem[][] {
    if (tools === undefined || result === null || (row.kind === "folder" && row.group)) return [];
    const input: HistoryMenuInput = {
      row: row.kind === "file" ? { kind: "file", entry: row.entry } : { kind: "folder" },
      set,
      base: result.base.kind,
      parents: result.parents.length,
      parent: index,
      wsl: tools.wsl,
      block: tools.block,
      running: tools.quiet,
    };
    if (tools.stash) return stashFileMenu(input);
    // Feature 014 spec FR-031: the T, F, and H items take the same reasons as their keys.
    const reason = (tool: PathTool) => {
      const plan = pathPlan(tool, row);
      return "reason" in plan ? plan.reason : null;
    };
    return historyFileMenu(paths === undefined ? input : { ...input, paths: { showInTree: reason("showInTree"), filterFiles: reason("filterFiles"), fileHistory: reason("fileHistory") } });
  }
  /** Feature 013 plan.md D10 and D11: one tool of a row, from the menu or a key. An unavailable tool shows its reason. */
  function runTool(tool: FileTool, row: ChangeRow, anchor: HTMLElement, set = setOf(row)): void {
    if (tools === undefined || result === null) return;
    const item = toolGroups(row, set)
      .flat()
      .flatMap((i) => [i, ...(i.items ?? [])])
      .find((i) => i.tool === tool);
    if (item === undefined) return;
    if (item.reason !== null) return void (item.blocked === true && tools.quiet ? undefined : tools.onStatus(item.reason));
    // Copy, Find file, F, and H need no listing ID. The Rename dialog waits when it sends.
    const free = tool.startsWith("copy-") || tool === "find" || tool === "filter-files" || tool === "file-history" || tool === "rename";
    if (!free && hold(row.kind === "folder" ? `${tool}\n${row.key}` : tool, set, (now, entries) => now.runTool(tool, rowNow(row, entries), anchor, entries))) return;
    if (tool === "show-in-tree" || tool === "filter-files" || tool === "file-history") {
      // The closing menu sets the final focus: H gives it to the History list (spec FR-017). T focuses the tree when the reveal ends (spec FR-024). F keeps it on the row (spec FR-006).
      if (tool === "file-history") focusAfter.current = paths?.historyList?.() ?? false;
      else if (tool === "show-in-tree") focusAfter.current = false;
      return onPathTool(PATH_TOOL[tool], row);
    }
    const changesId = result.changesId;
    if (row.kind === "folder") {
      // A folder row reveals the folder through a file below it (005 contract Δ3 `revealPath` `folder`), and copies its own path.
      const folder = row.pathBytes!;
      const prefix = `${atob(folder)}${SLASH}`;
      const below = sorted.find((e) => atob(e.pathBytes).startsWith(prefix));
      if (tool === "reveal" && below === undefined) return tools.onStatus(goneText(result));
      if (tool === "reveal") tools.reveal({ changesId, fileId: below!.fileId }, row.path, folder);
      if (tool.startsWith("copy-")) copyPaths(tool, [row.path]);
      if (tool === "find") focusAfter.current = filterRef?.current ?? null;
      return;
    }
    const entry = row.entry;
    const fileIds = set.map((e) => e.fileId);
    const source = { changesId, fileId: entry.fileId };
    switch (tool) {
      case "difftool":
      case "difftool-parent-commit":
        return tools.difftool({ changesId, fileIds }, "parent-commit");
      case "difftool-parent-working":
        return tools.difftool({ changesId, fileIds }, "parent-working");
      case "difftool-commit-working":
        return tools.difftool({ changesId, fileIds }, "commit-working");
      case "edit":
        return tools.open(source, "working", "edit");
      case "open":
        return tools.open(source, "working", "open");
      case "open-with":
        return tools.open(source, "working", "openWith");
      case "open-version":
        return tools.open(source, "revision", "open");
      case "open-version-with":
        return tools.open(source, "revision", "openWith");
      case "save":
        return tools.save(changesId, fileIds, set.length === 1 ? textOf(entry.pathBytes) : null);
      case "reveal":
        return tools.reveal(source, textOf(entry.pathBytes));
      case "copy-relative":
      case "copy-full":
      case "copy-wsl":
        return copyPaths(tool, set.map((e) => utf8Path(e.pathBytes)!));
      case "blame": {
        // 005 plan.md D12 "Sources": a deleted row blames its old path at the chosen parent.
        const at = entry.status === "deleted" && result.base.kind === "parent" ? result.base.oid : result.oid;
        return onBlame?.({ source, path: textOf(entry.pathBytes), oid: at }, entry.fileId === model.selected?.fileId ? model.readingLine.current?.() : undefined);
      }
      case "find":
        focusAfter.current = filterRef?.current ?? null;
        return;
      case "rename":
        focusAfter.current = false;
        return setRenaming({ entry, anchor, waiting: false });
      case "stop-tracking":
        return tools.stopTracking(source, textOf(entry.pathBytes));
    }
  }
  /** The dialog can outlive its listing, so the send finds the file again. Null closes the dialog, and a canceled wait answers nothing. */
  function renameTo(entry: Entry, to: string): Promise<string | null> {
    return new Promise((resolve) => {
      if (tools === undefined || result === null) return resolve(read?.state === "failed" ? readFailureText(read) : null);
      const setWaiting = (waiting: boolean) => setRenaming((r) => r && { ...r, waiting });
      const waits = hold(
        "rename",
        [],
        (now) => {
          if (now.renaming?.waiting !== true) return;
          setWaiting(false);
          resolve(now.renameTo(entry, to));
        },
        {
          drop: (now, text) => {
            if (now.renaming?.waiting !== true) return;
            setWaiting(false);
            resolve(text);
          },
        },
      );
      if (waits) return setWaiting(true);
      const now = entryNow(listing, entry.pathBytes);
      resolve(now === undefined ? goneText(result) : tools.rename({ changesId: result.changesId, fileId: now.fileId }, textOf(now.pathBytes), to));
    });
  }
  /** Plan D10: distinct paths joined with a line feed. */
  function copyPaths(tool: FileTool, rowPaths: string[]) {
    const root = tools!.root;
    const linux = tool === "copy-wsl" ? linuxPathOf(root) : null;
    if (tool === "copy-wsl" && linux === null) return tools!.onStatus(FILE_TOOL_TEXT.path);
    const shown = rowPaths.map((path) => (tool === "copy-relative" ? path : tool === "copy-wsl" ? `${linux}/${path}` : `${root}\\${path.replaceAll("/", "\\")}`));
    copy([...new Set(shown)].join("\n"));
  }
  const toAction = (row: ChangeRow, anchor: HTMLElement) => (item: ToolItem): ActionItem => ({
    label: item.label,
    keys: item.keys,
    reason: item.reason,
    running: item.blocked === true && tools?.quiet === true,
    keyTip: true,
    ...(item.items === undefined ? {} : { items: item.items.map(toAction(row, anchor)) }),
    ...(item.radio === undefined
      ? {}
      : {
          radio: {
            value: `${order} ${layout}`,
            options: item.radio,
            onChange: (value: string) => {
              const [key, next] = (value as SortChoice).split(" ") as [OrderKey, "tree" | "flat"];
              onPanes({ order: key, layout: next });
            },
          },
        }),
    ...(item.radio !== undefined || item.tool === "copy-paths" ? { clickOpens: true, onSelect: () => {} } : { onSelect: () => runTool(item.tool, row, anchor) }),
  });
  function menuGroups(row: ChangeRow, anchor: HTMLElement): ActionGroup[] {
    // Spec FR-022a: without file tools (the status read still loads), the row keeps the 012 Copy path item.
    const rowPaths = row.kind === "file" ? targetSet(row.entry).map((e) => textOf(e.pathBytes)).join("\n") : row.path;
    // Feature 026 spec FR-002: "Find in files…" follows "Find file…" in the 013 group 2. Without file tools, it joins the 012 Copy path group.
    // `false` keeps the focus off the row: the search view takes it.
    const find: ActionItem[] = onFindInFiles === undefined ? [] : [{ label: ITEM_FIND, icon: Search01Icon, keys: FIND_IN_FILES_KEYS, onSelect: () => ((focusAfter.current = false), onFindInFiles()) }];
    const action = toAction(row, anchor);
    const groups: ActionGroup[] = tools === undefined && !(row.kind === "folder" && row.group) ? [[{ label: APPROVED.copyPath, icon: Copy01Icon, onSelect: () => copy(rowPaths) }, ...find]] : toolGroups(row).map((group) => group.flatMap((item) => (item.tool === "find" ? [action(item), ...find] : [action(item)])));
    if (revert === undefined) return groups;
    const set = row.kind === "file" ? targetSet(row.entry) : [];
    const destructive: ActionItem[] = FILE_ACTIONS.map((action) => {
      const reason = fileReason(action, row);
      return { label: fileItem(action, Math.max(1, set.length)), icon: ACTION_ICON[action], danger: true, keys: KEYS[ACTION_KEY[action]], reason, running: reason !== null && revert?.quiet === true && reason === revert.reason, onSelect: () => void startFile(action, row, anchor) };
    });
    return [...groups, destructive];
  }
  const menuRow = menu === null ? null : (rows.find((r) => r.key === menu.key) ?? null);
  const menuSet = menuRow?.kind === "file" ? targetSet(menuRow.entry).length : 0;
  const menuLabel = menuRow === null ? "" : menuRow.kind === "folder" ? menuRow.path : menuSet > 1 ? `${count.format(menuSet)} files` : textOf(menuRow.entry.pathBytes);
  const onTool = tools === undefined || tools.stash ? undefined : (tool: FileTool, row: ChangeRow, element: HTMLElement) => runTool(tool, row, element);
  const treeActions: TreeActions | undefined =
    revert === undefined
      ? tools === undefined
        ? undefined
        : {
            marks: null,
            onMenu: (row, anchor, byKey) => {
              focusAfter.current = null;
              setMenu({ key: row.key, anchor, byKey });
            },
          }
      : {
          marks: marks?.ids ?? null,
          onTool,
          onMark: (entry, mode, visible, held = false) => {
            const next = markIds(marks, file?.fileId ?? null, entry.fileId, mode, visible);
            setMarked({ result: result!, ...next });
            if (!held && next.ids.has(entry.fileId) && file?.fileId !== entry.fileId) void inspection.selectFile(entry.fileId);
          },
          onRangeEnd: (entry) => {
            // A refresh gives new file IDs.
            const now = entryNow(listing, entry.pathBytes);
            if (now !== undefined) void inspection.selectFile(now.fileId);
          },
          onAction: (action, row, element) => void startFile(action, row, element),
          onMenu: (row, anchor, byKey) => {
            focusAfter.current = null;
            setMenu({ key: row.key, anchor, byKey });
          },
        };

  // Feature 014 spec FR-005, FR-006, FR-017, FR-024: T, F, and H on a row. A refusal sends nothing.
  const tab = useSyncExternalStore(paths?.tree.subscribe ?? noSubscribe, () => paths?.tree.getState().tab ?? "changed", () => paths?.tree.getState().tab ?? "changed");
  /** One plan for the key and the menu item, so both refuse alike (spec FR-032: an unavailable item states its reason). */
  function pathPlan(tool: PathTool, row: ChangeRow): { reason: string } | { reveal: Uint8Array } | { paths: string[] } {
    if (row.kind === "folder" && row.pathBytes === undefined) return { reason: GROUP_ROW };
    if (tool === "showInTree") {
      if (row.kind === "file" && row.entry.status === "deleted") return { reason: NOT_IN_COMMIT };
      const bytes = bytesOf(row.kind === "file" ? row.entry.pathBytes : row.pathBytes!);
      return strictText(bytes) === null ? { reason: PATH_TEXT } : { reveal: bytes };
    }
    // Spec FR-006: F takes the marked rows, H only the focused row. A renamed row adds its old path.
    const entries = row.kind === "folder" ? [] : tool === "filterFiles" ? targetSet(row.entry) : [row.entry];
    const raw = row.kind === "folder" ? [bytesOf(row.pathBytes!)] : entries.flatMap((e) => [bytesOf(e.pathBytes), ...(e.oldPathBytes === undefined ? [] : [bytesOf(e.oldPathBytes)])]);
    const wanted = raw.map(strictText);
    if (wanted.some((p) => p === null)) return { reason: PATH_TEXT };
    const distinct = [...new Set(wanted as string[])];
    return distinct.length > HISTORY_FILTER_PATHS ? { reason: PATH_LIMIT } : (filterBytesReason(distinct) ?? { paths: distinct });
  }
  function onPathTool(tool: PathTool, row: ChangeRow): void {
    if (paths === undefined || result === null) return;
    const plan = pathPlan(tool, row);
    if ("reason" in plan) return paths.onStatus(plan.reason);
    if ("reveal" in plan) {
      if (hold(`${tool}\n${row.key}`, row.kind === "file" ? [row.entry] : [], (now, entries) => now.onPathTool(tool, rowNow(row, entries)))) return;
      paths.tree.setTab("tree");
      return void paths.tree.open(result.viewId, result.oid, plan.reveal, { focus: true });
    }
    if (tool !== "showInTree") paths.onPaths(plan.paths, tool);
  }
  // Spec FR-021: the first rename whose new path is in the filter and whose old path is not.
  const renamed = useMemo(() => {
    if (paths === undefined || paths.filterPaths.length === 0) return null;
    const filters = paths.filterPaths.map((p) => encoder.encode(p));
    return sorted.find((e) => e.oldPathBytes !== undefined && inFilter(bytesOf(e.pathBytes), filters) && !inFilter(bytesOf(e.oldPathBytes), filters)) ?? null;
  }, [sorted, paths?.filterPaths]);
  const renameNotice =
    renamed === null || paths === undefined ? null : (
      <RenameNotice
        old={textOf(renamed.oldPathBytes!)}
        reason={strictText(bytesOf(renamed.oldPathBytes!)) === null ? PATH_TEXT : paths.filterPaths.length >= HISTORY_FILTER_PATHS ? PATH_LIMIT : (filterBytesReason([...paths.filterPaths, strictText(bytesOf(renamed.oldPathBytes!))!])?.reason ?? null)}
        onAdd={() => paths.onPaths([...paths.filterPaths, strictText(bytesOf(renamed.oldPathBytes!))!], "filterFiles")}
      />
    );
  const tabs =
    paths === undefined ? null : (
      <FileTabs
        id={headingId}
        tab={tab}
        changed={heading}
        onTab={(next) => {
          paths.tree.setTab(next);
          if (next === "tree" && result !== null && paths.tree.getState().commit?.oid !== result.oid) void paths.tree.open(result.viewId, result.oid);
        }}
      />
    );
  if (paths !== undefined && tab === "tree")
    return (
      // Feature 014 spec FR-032: Ctrl+F in the File tree keeps its History action, so this region is no `changed-files` slot.
      <section role="tabpanel" id={`${headingId}-panel`} aria-labelledby={`${headingId}-tree`} data-slot="file-tree" data-section={section ? "changedFiles" : undefined} tabIndex={-1} className={`flex min-h-0 flex-col ${profile === "constrained" ? "max-h-[50%] shrink-0 border-b border-divider" : "shrink-0"}`} style={profile === "constrained" ? undefined : { width }}>
        <div className="flex shrink-0 items-center gap-1 border-b border-divider pr-2" style={{ minHeight: "var(--h-pane-heading)" }}>
          {tabs}
        </div>
        <TreeBrowser tree={paths.tree} />
      </section>
    );

  return (
    <>
      <section
        ref={listRef}
        {...(tabs === null ? { "aria-labelledby": headingId } : { role: "tabpanel", id: `${headingId}-panel`, "aria-labelledby": `${headingId}-changed` })}
        data-slot="changed-files"
        data-file-tools={onTool === undefined ? undefined : ""}
        data-section={section ? "changedFiles" : undefined}
        tabIndex={-1}
        className={`flex min-h-0 flex-col ${profile === "constrained" ? "max-h-[50%] shrink-0 border-b border-divider" : "shrink-0"}`}
        style={profile === "constrained" ? undefined : { width }}
      >
        <div className="flex shrink-0 items-center gap-1 border-b border-divider px-2" style={{ minHeight: "var(--h-pane-heading)" }}>
          {tabs ?? (
            <h3 id={headingId} className="min-w-0 flex-1 truncate font-semibold">
              {heading}
              {part === undefined || total === null ? null : <span className="num font-normal text-muted-text"> {total}</span>}
            </h3>
          )}
          {controls ? (
            <>
              <IconButton icon={ListTreeIcon} label="Tree layout" aria-pressed={layout === "tree"} onClick={() => setLayout("tree")} />
              <IconButton icon={ListIcon} label="Flat layout" aria-pressed={layout === "flat"} onClick={() => setLayout("flat")} />
            </>
          ) : null}
        </div>
        {parents.length >= 2 ? (
          // Spec FR-008: each parent in Git order, from the history read. Parent 1 starts selected.
          <div role="radiogroup" aria-label="Compare with" className="flex shrink-0 flex-wrap items-center gap-x-3 border-b border-divider" style={{ padding: "6px 8px" }}>
            <span aria-hidden="true" className="text-muted-text">
              Compare with
            </span>
            {parents.map((p, i) => (
              <label key={p} className="flex items-center gap-1" style={{ minHeight: 24 }}>
                <input type="radio" name={`${headingId}-parent`} checked={i === index} onChange={() => model.setParent(i)} />
                <span>
                  Parent {i + 1} <span className="font-mono">{shortId(p)}</span>
                </span>
              </label>
            ))}
          </div>
        ) : null}
        {controls ? (
          <div className="relative flex shrink-0 items-center p-2">
            <HugeiconsIcon icon={Search01Icon} strokeWidth={2} aria-hidden="true" className="pointer-events-none absolute left-4 size-(--icon-size) text-muted-text" />
            <Tooltip>
              <TooltipTrigger
                render={
                  <input
                    ref={filterRef}
                    type="text"
                    aria-label={FILTER_FILES}
                    aria-keyshortcuts="Control+F"
                    placeholder={FILTER_FILES}
                    spellCheck={false}
                    autoComplete="off"
                    className="h-(--h-button) w-full rounded-sm border border-control-border bg-surface pr-2 pl-8"
                    value={query}
                    onChange={(event) => onQuery(event.target.value)}
                  />
                }
              />
              <TooltipContent>{`${FILTER_FILES} (Ctrl+F)`}</TooltipContent>
            </Tooltip>
          </div>
        ) : null}
        <p role="status" className="shrink-0 px-2 text-muted-text">
          {noMatch ? NO_FILE_MATCH : null}
        </p>
        <ListNotes read={read} result={result} root={part === undefined} onTrust={async () => (await onTrust()) && model.retry()} />
        {renameNotice}
        {result === null || result.files.length === 0 ? null : (
          <FileTree
            label={heading}
            rows={rows}
            selectedId={file?.fileId ?? null}
            onSelect={(entry) => {
              setMarked(null);
              void inspection.selectFile(entry.fileId);
            }}
            onToggle={toggle}
            actions={treeActions}
            onPathTool={paths === undefined ? undefined : onPathTool}
          />
        )}
      </section>
      {menu === null || menuRow === null ? null : (
        <ActionMenu label={menuLabel} groups={menuGroups(menuRow, menu.anchor)} open anchor={menu.anchor} byKey={menu.byKey} onOpenChange={(open) => !open && setMenu(null)} finalFocus={() => focusAfter.current ?? menu.anchor} width={ROW_MENU_WIDTH} />
      )}
      {renaming === null || tools === undefined || (result === null && read?.state !== "failed") ? null : (
        <RenameDialog
          from={textOf(renaming.entry.pathBytes)}
          waiting={renaming.waiting}
          finalFocus={() => (renaming.anchor.isConnected ? renaming.anchor : null)}
          onCancel={() => setRenaming(null)}
          onRename={async (to) => {
            const refusal = await renameTo(renaming.entry, to);
            if (refusal === null) setRenaming(null);
            return refusal;
          }}
        />
      )}
    </>
  );
}

export type ChangesDiffProps = Pick<CommitChangesProps, "onBlame" | "revert" | "tools"> & { model: CommitChangesModel; line?: DiffLine | null; onLineUsed?(): void };

/** Feature 015 plan.md D5: the diff region of the selected file. Without `revert`, the diff has no hunk action and no line selection. */
export function ChangesDiff({ model, onBlame, revert, tools, line = null, onLineUsed }: ChangesDiffProps) {
  const { result, file, selected, listing, reviewing, setConfirm, change, submodules, index } = model;
  const shown = file?.state === "loading" ? (file.previous ?? file) : file;
  // The hunk and line actions also need the new diff.
  const hold = useHeld(model, { difftool, blame, linesAgain }, (tools ?? revert)?.onStatus, model.ended || file?.state === "loading");
  // Feature 013 plan.md D11: F3 in the diff body opens Parent → this commit for the shown file. A stash part has no keys.
  const onDifftool =
    tools === undefined || tools.stash || result === null || selected === null
      ? undefined
      : () => difftool(selected);
  function difftool(entry: Entry): void {
    if (tools === undefined || result === null) return;
    const item = historyFileMenu({ row: { kind: "file", entry }, set: [entry], base: result.base.kind, parents: result.parents.length, parent: index, wsl: tools.wsl, block: tools.block, running: tools.quiet })[0]![0]!;
    if (item.reason !== null) return tools.onStatus(item.reason);
    if (hold("difftool", [entry], (now, [e]) => now.difftool(e!))) return;
    tools.difftool({ changesId: result.changesId, fileIds: [entry.fileId] }, "parent-commit");
  }
  function blame(entry: Entry, line: number): void {
    if (result === null || hold("blame", [entry], (now, [e]) => now.blame(e!, line))) return;
    // Plan.md D12 "Sources": a deleted row blames its old path at the chosen parent.
    const oid = entry.status === "deleted" && result.base.kind === "parent" ? result.base.oid : result.oid;
    onBlame({ source: { changesId: result.changesId, fileId: entry.fileId }, path: textOf(entry.pathBytes), oid }, line);
  }
  /** The hunk and the lines are positions in `patch`. Git names both blobs in its `index` line, so an equal patch has the same content. */
  function linesAgain(action: LinesAction, request: Parameters<LineActions["start"]>[1], entry: Entry, patch: string | null): void {
    if (revert === undefined || selected?.fileId !== entry.fileId || file?.state !== "loaded") return;
    if (revert.reason !== null) return revert.quiet ? undefined : revert.onStatus(revert.reason);
    if (file.result.patch !== patch) return revert.onStatus(BLOCKED_TEXT.stale);
    void startLines(action, request);
  }
  async function startLines(action: LinesAction, request: { hunk: number; lines: number[] | null; opener: HTMLElement; clear(): void }) {
    if (revert === undefined || result === null || selected === null || shown?.state !== "loaded" || reviewing.current || model.confirm !== null) return;
    const { patch } = shown.result;
    if (hold(action, [selected], (now, [e]) => now.linesAgain(action, request, e!, patch), { wait: model.inspection.listingEnded() || file?.state === "loading", review: true })) return;
    model.heldReview.current = null;
    const label = actionName(hunkItem(action, request.lines === null ? null : request.lines.length));
    const changesId = result.changesId;
    const payload: HistoryReviewPayload = { action, changesId, fileId: selected.fileId, patchId: shown.result.patchId, hunk: request.hunk, ...(request.lines === null ? {} : { lines: request.lines }) };
    reviewing.current = true;
    let review: Awaited<ReturnType<HistoryRevert["review"]>>;
    try {
      review = await revert.review(payload, label, 1, (response) => historyRefusal(action, response, listing, selected));
    } finally {
      reviewing.current = false;
    }
    if (review === null) return;
    const plan = review.plan as LinesPlan;
    setConfirm({ action, texts: linesConfirm(action, plan), token: review.token, label, anchor: request.opener, changesId, outcome: (response) => {
      const text = historyLinesOutcome(action, response, plan);
      return text === undefined ? undefined : { text, lines: [] };
    }, done: request.clear });
  }
  return (
    <CommitDiff
      entry={selected}
      file={shown}
      change={change}
      submodules={submodules}
      lineActions={revert === undefined || selected === null ? undefined : { reason: revert.reason, quiet: revert.quiet, onStatus: revert.onStatus, start: (action, request) => void startLines(action, request) }}
      onDifftool={onDifftool}
      line={line}
      onLineUsed={onLineUsed}
      readingLine={model.readingLine}
      onBlame={(line) => selected !== null && blame(selected, line)}
    />
  );
}
const EMPTY: ReadonlySet<string> = new Set();
// Feature 001 support reasons of a listing row that every action refuses (spec FR-037).
const rowLimit = (e: Entry): "submodule" | "symlink" | "type" | null => (e.kind === "submodule" ? "submodule" : e.kind === "link" ? "symlink" : e.status === "type-changed" ? "type" : null);

/** Plan D10 "Dialogs": the 008 alert dialog with the 012 parent line, path lists, and notices. */
function HistoryConfirm({ texts, onConfirm, onCancel, finalFocus }: { texts: ConfirmTexts; onConfirm(): void; onCancel(): void; finalFocus(): HTMLElement | null }) {
  return (
    <AlertConfirm title={texts.title} body={texts.body} paths={null} more={null} notices={texts.notices} button={texts.button} onConfirm={onConfirm} onCancel={onCancel} finalFocus={finalFocus}>
      {texts.parent === null ? null : <p>{texts.parent}</p>}
      {texts.lists.map((list, i) => (
        <div key={i} className="flex flex-col gap-2">
          {list.heading === null ? null : <p className="font-semibold">{list.heading}</p>}
          {/* A scrolled region needs a Tab stop and a name, so a keyboard user can scroll it. The first list has no heading: the title names its files. */}
          <ul tabIndex={0} aria-label={list.heading ?? texts.title} className="max-h-[360px] overflow-y-auto overscroll-contain rounded-sm border border-divider bg-canvas px-2 py-1.5 font-mono leading-[calc(18px+var(--grow))] select-text">
            {list.paths.map((path, j) => (
              <li key={j} className="break-all">
                {path}
              </li>
            ))}
          </ul>
          {list.more === null ? null : <p>{list.more}</p>}
        </div>
      ))}
    </AlertConfirm>
  );
}

export function Note({ warning = false, children }: { warning?: boolean; children: ReactNode }) {
  return (
    <p className={`flex shrink-0 items-start gap-2 p-2 ${warning ? "bg-warning-fill" : ""}`}>
      {warning ? <WarningIcon /> : <HugeiconsIcon icon={InformationCircleIcon} size="1em" strokeWidth={2} aria-hidden="true" className="mt-0.5 shrink-0 text-muted-text" />}
      <span>{children}</span>
    </p>
  );
}

/** Plan.md D3 texts above the tree: loading, failure, trust, root, shallow, limit, and the empty list. */
function ListNotes({ read, result, root, onTrust }: { read: ReturnType<Inspection["getState"]>["changes"]; result: Changes | null; root: boolean; onTrust(): void }) {
  if (read === null || (read.state === "loading" && result === null)) return <p className="shrink-0 px-2 text-muted-text">{READING_FILES}</p>;
  if (read.state === "failed") {
    if (read.trust)
      return (
        <div className="flex shrink-0 flex-col items-start gap-2 p-2">
          <p>{READS_TRUST_TEXT}</p>
          <Button variant="outline" size="sm" onClick={onTrust}>
            Trust…
          </Button>
        </div>
      );
    return <p className="shrink-0 p-2">{readFailureText(read)}</p>;
  }
  const r = result!;
  if (r.base.kind === "shallow") return <Note warning>{SHALLOW_TEXT}</Note>;
  return (
    <>
      {/* Feature 015 plan.md D5: the stash untracked part compares parent 3 with the empty tree, and parent 3 is no root commit. */}
      {r.base.kind === "empty-tree" && root ? <Note>{ROOT_TEXT}</Note> : null}
      {r.completeness.state === "limited" ? <Note warning>{limitText(r.completeness.shown)}</Note> : null}
      {r.files.length === 0 ? <p className="shrink-0 px-2 text-muted-text">{emptyText(r.base.kind === "parent" ? r.base.index : null)}</p> : null}
    </>
  );
}

// ---- The tree ----

/** Feature 012 plan.md D10: the marks, the four keys, and the row menu of the list. Feature 013 plan.md D11 adds the file tool keys. A stash part has only the menu. */
type TreeActions = {
  marks: ReadonlySet<number> | null;
  /** `held`: a repeated key marks the row and reads nothing. `onRangeEnd` then names the last row (plan.md, T101). */
  onMark?(entry: Entry, mode: "toggle" | "range", visible: readonly number[], held?: boolean): void;
  onRangeEnd?(entry: Entry): void;
  onAction?(action: FileAction, row: ChangeRow, element: HTMLElement): void;
  onTool?(tool: FileTool, row: ChangeRow, element: HTMLElement): void;
  onMenu(row: ChangeRow, anchor: HTMLElement, byKey: boolean): void;
};
// Feature 013 plan.md D11: the `commitFileList` keys of the file tools.
const TOOL_KEY: Partial<Record<ScopedAction, FileTool>> = {
  difftool: "difftool-parent-commit",
  difftoolParentWorking: "difftool-parent-working",
  difftoolCommitWorking: "difftool-commit-working",
  openVersion: "open-version",
  openVersionWith: "open-version-with",
  editFile: "edit",
  openFile: "open",
  openFileWith: "open-with",
  saveAs: "save",
  renameFile: "rename",
  blame: "blame",
};
/** `onRowMenu`: the row menu of a list without `actions` (feature 016 board M7: Copy path only). */
type FileTreeProps = { label: string; rows: readonly ChangeRow[]; selectedId: number | null; onSelect(entry: Entry): void; onToggle(key: string, open?: boolean): void; actions?: TreeActions; onPathTool?(tool: PathTool, row: ChangeRow): void; onRowMenu?: TreeActions["onMenu"] };

/** One WAI-ARIA tree with one Tab stop and roving focus. TanStack Virtual renders only the rows near the view (spec FR-068). */
export function FileTree({ label, rows, selectedId, onSelect, onToggle, actions, onPathTool, onRowMenu }: FileTreeProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const elements = useRef(new Map<string, HTMLElement>());
  const toFocus = useRef<string | null>(null);
  // The last row of a held keyboard range, until the range ends.
  const held = useRef<Entry | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const keyIndex = useMemo(() => new Map(rows.map((r, i) => [r.key, i])), [rows]);
  const indexOf = (key: string | null) => (key === null ? -1 : (keyIndex.get(key) ?? -1));
  const selectedIndex = useMemo(() => rows.findIndex((r) => r.kind === "file" && r.entry.fileId === selectedId), [rows, selectedId]);
  const visible = useMemo(() => rows.flatMap((r) => (r.kind === "file" ? [r.entry.fileId] : [])), [rows]);
  const marks = actions?.marks ?? null;
  // The Tab stop: the last focused row, else the selected file, else the first row.
  const activeIndex = indexOf(activeKey) >= 0 ? indexOf(activeKey) : selectedIndex >= 0 ? selectedIndex : rows.length > 0 ? 0 : -1;
  const virtual = rows.length > VIRTUAL_MIN;
  const height = useTextRow(ROW_HEIGHT);
  const virtualizer = useVirtualizer({
    count: rows.length,
    enabled: virtual,
    getScrollElement: () => scroller.current,
    estimateSize: () => height,
    getItemKey: (i) => rows[i]!.key,
    overscan: 8,
    // The focused row stays mounted.
    rangeExtractor: (range) => {
      const shown = defaultRangeExtractor(range);
      return activeIndex < 0 || shown.includes(activeIndex) ? shown : [...shown, activeIndex].sort((a, b) => a - b);
    },
  });
  useRemeasure(virtualizer, height);
  function focusKey(key: string) {
    const i = indexOf(key);
    if (i < 0) return;
    setActiveKey(key);
    const element = elements.current.get(key);
    if (element) return element.focus();
    toFocus.current = key;
    if (virtual) virtualizer.scrollToIndex(i);
  }
  useLayoutEffect(() => {
    const key = toFocus.current;
    const element = key === null ? undefined : elements.current.get(key);
    if (!element) return;
    toFocus.current = null;
    element.focus();
  });

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const item = (event.target as HTMLElement).closest<HTMLElement>('[role="treeitem"]');
    const at = indexOf(item?.dataset.key ?? null);
    if (at < 0) return;
    const row = rows[at]!;
    // Feature 012 spec FR-045: the keys act on the row itself, before the Shift return. A held key opens at most one review.
    const key = (actions !== undefined || onPathTool !== undefined) && item !== null && event.target === item ? scopedAction(event.nativeEvent, "commitFileList") : null;
    // Feature 014 spec FR-032: T, F, and H act only on a row of this list.
    if (onPathTool !== undefined && (key === "showInTree" || key === "filterFiles" || key === "fileHistory")) {
      event.preventDefault();
      if (!event.repeat) onPathTool(key, row);
      return;
    }
    const action = key === null || actions?.onAction === undefined ? undefined : KEY_ACTION.get(key);
    if (action !== undefined) {
      event.preventDefault();
      if (!event.repeat) actions!.onAction!(action, row, item!);
      return;
    }
    const tool = key === null || actions?.onTool === undefined ? undefined : TOOL_KEY[key];
    if (tool !== undefined) {
      event.preventDefault();
      if (!event.repeat) actions!.onTool!(tool, row, item!);
      return;
    }
    const openMenu = actions?.onMenu ?? onRowMenu;
    if (openMenu !== undefined && item !== null && ((event.key === "F10" && event.shiftKey && !event.ctrlKey && !event.altKey) || (event.key === "ContextMenu" && !event.shiftKey))) {
      event.preventDefault();
      return openMenu(row, item, true);
    }
    // Plan D10: Shift+Up and Shift+Down extend the marks.
    const range = actions?.onMark !== undefined && event.shiftKey && (event.key === "ArrowDown" || event.key === "ArrowUp");
    if (event.ctrlKey || event.altKey || event.metaKey || (event.shiftKey && !range)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      return row.kind === "folder" ? onToggle(row.key) : onSelect(row.entry);
    }
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      if (row.kind === "file" && event.key === "ArrowRight") return;
      event.preventDefault();
      if (event.key === "ArrowRight") return row.kind === "folder" && !row.expanded ? onToggle(row.key, true) : focusKey(rows[at + 1]?.key ?? row.key);
      if (row.kind === "folder" && row.expanded) return onToggle(row.key, false);
      // ArrowLeft on a child moves to its parent row.
      for (let i = at - 1; i >= 0; i--) if (rows[i]!.depth < row.depth) return focusKey(rows[i]!.key);
      return;
    }
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 0) / height));
    const to =
      event.key === "ArrowDown" ? at + 1
      : event.key === "ArrowUp" ? at - 1
      : event.key === "Home" ? 0
      : event.key === "End" ? rows.length - 1
      : event.key === "PageDown" ? at + page
      : event.key === "PageUp" ? at - page
      : null;
    if (to === null) return;
    event.preventDefault();
    const target = rows[Math.min(rows.length - 1, Math.max(0, to))]!;
    focusKey(target.key);
    // Spec FR-007: the diff shows at once, without motion.
    if (target.kind !== "file") return;
    held.current = range && event.repeat ? target.entry : null;
    if (range) actions!.onMark!(target.entry, "range", visible, event.repeat);
    else onSelect(target.entry);
  }

  const latest = useRef({ onSelect, onToggle, actions, visible, onRowMenu });
  latest.current = { onSelect, onToggle, actions, visible, onRowMenu };
  const [endRange] = useState(() => () => {
    const entry = held.current;
    held.current = null;
    if (entry !== null) latest.current.actions?.onRangeEnd?.(entry);
  });
  // A window without the focus and an unmounted list get no keyup.
  useEffect(() => {
    window.addEventListener("blur", endRange);
    return () => {
      window.removeEventListener("blur", endRange);
      endRange();
    };
  }, [endRange]);
  const [events] = useState<RowEvents>(() => ({
    ref: (key, element) => void (element ? elements.current.set(key, element) : elements.current.delete(key)),
    focus: (row) => setActiveKey(row.key),
    click: (row, event) => {
      setActiveKey(row.key);
      const { actions: a, visible: v } = latest.current;
      if (row.kind === "folder") return latest.current.onToggle(row.key);
      held.current = null;
      // Spec FR-046 and 004 FR-034: Ctrl+click toggles a mark, Shift+click marks a range.
      if (a?.onMark !== undefined && (event.ctrlKey || event.metaKey)) return a.onMark(row.entry, "toggle", v);
      if (a?.onMark !== undefined && event.shiftKey) return a.onMark(row.entry, "range", v);
      latest.current.onSelect(row.entry);
    },
    menu: (row, event) => {
      const open = latest.current.actions?.onMenu ?? latest.current.onRowMenu;
      if (open === undefined) return;
      event.preventDefault();
      setActiveKey(row.key);
      open(row, event.currentTarget, false);
    },
  }));
  const items = virtual ? virtualizer.getVirtualItems() : rows.map((_, index) => ({ index, start: index * height }));
  return (
    <div ref={scroller} role="tree" aria-label={label} aria-multiselectable={actions?.onMark === undefined ? undefined : true} className="relative min-h-(--h-row) flex-1 overflow-y-auto px-1" onKeyDown={onKeyDown} onKeyUp={(event) => (event.key === "Shift" || event.key === "ArrowDown" || event.key === "ArrowUp") && endRange()} onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && endRange()}>
      <div role="presentation" className="relative" style={{ height: virtual ? virtualizer.getTotalSize() : rows.length * height }}>
        {items.map((item) => {
          const row = rows[item.index]!;
          const selected = row.kind === "file" && (marks !== null && marks.size > 0 ? marks.has(row.entry.fileId) : row.entry.fileId === selectedId);
          return <Row key={row.key} row={row} selected={selected} tabStop={item.index === activeIndex} top={item.start} height={height} events={events} />;
        })}
      </div>
    </div>
  );
}

type RowEvents = { ref(key: string, element: HTMLElement | null): void; focus(row: ChangeRow): void; click(row: ChangeRow, event: ReactMouseEvent<HTMLElement>): void; menu(row: ChangeRow, event: ReactMouseEvent<HTMLElement>): void };

const Row = memo(function Row({ row, selected, tabStop, top, height, events }: { row: ChangeRow; selected: boolean; tabStop: boolean; top: number; height: number; events: RowEvents }) {
  // Plan.md D15: 26 px rows, 8 px plus 16 px per level.
  const style: CSSProperties = { position: "absolute", top: 0, left: 0, right: 0, height, transform: `translateY(${top}px)`, paddingLeft: 8 + 16 * row.depth };
  const common = {
    ref: (element: HTMLElement | null) => events.ref(row.key, element),
    role: "treeitem",
    "data-key": row.key,
    tabIndex: tabStop ? 0 : -1,
    "aria-level": row.depth + 1,
    "aria-posinset": row.pos,
    "aria-setsize": row.size,
    className: "list-row flex items-center gap-1 pr-1",
    style,
    onFocus: () => events.focus(row),
    onClick: (event: ReactMouseEvent<HTMLElement>) => events.click(row, event),
    onContextMenu: (event: ReactMouseEvent<HTMLElement>) => events.menu(row, event),
  } as const;
  if (row.kind === "folder")
    return (
      <div {...common} aria-expanded={row.expanded} aria-label={`${row.path}, ${count.format(row.count)}`}>
        <HugeiconsIcon icon={row.expanded ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0" />
        <HugeiconsIcon icon={Folder01Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0" />
        <span aria-hidden="true" className="min-w-0 truncate">
          {row.name}
        </span>
        <span aria-hidden="true" className="num ml-auto text-muted-text">
          {count.format(row.count)}
        </span>
      </div>
    );
  const status = row.entry.status;
  const submodule = row.entry.kind === "submodule";
  const { name, folder } = fileNames(row);
  return (
    <div {...common} aria-selected={selected} aria-label={rowName(row, name)}>
      <HugeiconsIcon icon={submodule ? CubeIcon : File01Icon} strokeWidth={2} aria-hidden="true" data-slot="row-icon" className={submodule ? "size-(--icon-size) shrink-0 text-muted-text" : "size-(--icon-size) shrink-0"} />
      <span aria-hidden="true" className="flex min-w-0 flex-1 whitespace-nowrap">
        {folder === "" ? null : <span className="min-w-0 shrink-[1000] truncate text-muted-text">{folder}</span>}
        <span className="min-w-0 truncate">{name}</span>
      </span>
      <span aria-hidden="true" data-slot="status-letter" className={`w-[max(16px,1.2em)] shrink-0 text-center ${LETTER_COLOR[status]}`}>
        {STATUS_LETTER[status]}
      </span>
    </div>
  );
});

/** Feature 014 plan.md D9 "Tabs": one Tab stop. Left, Right, Home, and End move between the tabs and show them at once. */
function FileTabs({ id: base, tab, changed, onTab }: { id: string; tab: "changed" | "tree"; changed: string; onTab(tab: "changed" | "tree"): void }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const tabs = [
    ["changed", changed],
    ["tree", TREE_TAB],
  ] as const;
  return (
    <div role="tablist" aria-label="Files of the commit" className="flex min-w-0 flex-1 self-stretch">
      {tabs.map(([id, label]) => (
        <button
          key={id}
          ref={(element) => void (refs.current[id] = element)}
          id={`${base}-${id}`}
          type="button"
          role="tab"
          aria-selected={tab === id}
          // Only the shown panel exists in the DOM.
          aria-controls={tab === id ? `${base}-panel` : undefined}
          tabIndex={tab === id ? 0 : -1}
          className={`min-w-0 truncate px-2 ${tab === id ? "font-semibold shadow-[inset_0_-2px_0_var(--color-accent-role)]" : "text-muted-text"}`}
          onClick={() => onTab(id)}
          onKeyDown={(event) => {
            const next = event.key === "Home" ? "changed" : event.key === "End" ? "tree" : event.key === "ArrowLeft" || event.key === "ArrowRight" ? (id === "changed" ? "tree" : "changed") : null;
            if (next === null) return;
            event.preventDefault();
            onTab(next);
            refs.current[next]?.focus();
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Feature 014 spec FR-021: "Renamed from <old>" and "Add <old> to the filter". An unavailable button states its reason. */
function RenameNotice({ old, reason, onAdd }: { old: string; reason: string | null; onAdd(): void }) {
  const reasonId = useId();
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 p-2">
      <span className="min-w-0 break-all">{`Renamed from ${old}`}</span>
      <Button variant="outline" size="sm" aria-disabled={reason !== null || undefined} aria-describedby={reason === null ? undefined : reasonId} onClick={() => reason === null && onAdd()}>
        {`Add ${old} to the filter`}
      </Button>
      {reason === null ? null : (
        <span id={reasonId} className="text-muted-text">
          {reason}
        </span>
      )}
    </div>
  );
}

// ---- The diff ----

type FileRead = ReturnType<Inspection["getState"]>["file"];
type PierreHunk = NonNullable<Parameters<typeof import("../changes/PatchView").default>[0]["anchor"]>;

/** Plan.md D3 "Diff facts", one fact row each. */
function Facts({ result }: { result: CommitFile }) {
  // Plan D19: a submodule row shows the preview, not a fact row.
  const { rename, mode, typeChange } = result.facts;
  const facts: ReactNode[] = [];
  if (rename) facts.push(`Renamed from ${textOf(rename.oldPath)} (${rename.score}% similar).`);
  if (mode)
    facts.push(
      <>
        Mode <code>{mode.old}</code> → <code>{mode.new}</code>.
      </>,
    );
  if (result.binary) facts.push(BINARY_TEXT);
  if (typeChange) facts.push(`Type changed from ${KIND_WORD[typeChange.old]} to ${KIND_WORD[typeChange.new]}.`);
  return (
    <>
      {facts.map((fact, i) => (
        <Note key={i}>{fact}</Note>
      ))}
    </>
  );
}

/** Feature 012 plan.md D10 "History diff": the hunk and line actions of the shown file. */
type LineActions = {
  reason: string | null;
  quiet: boolean;
  onStatus(text: string): void;
  start(action: LinesAction, request: { hunk: number; lines: number[] | null; opener: HTMLElement; clear(): void }): void;
};
const LINE_KEYS: Record<LinesAction, ScopedAction> = { "history-revert-lines": "revertLines", "history-cherry-pick-lines": "stageLines" };
const LINE_ICONS = { "history-revert-lines": Undo03Icon, "history-cherry-pick-lines": CherryIcon } as const;
const MAPPING_FAILED = failureText("The diff", "DISPLAY_MAPPING_FAILED");
/** The hunk indexes that the line selection touches. */
function touchedHunks(rows: Patch, range: LineRange): ReadonlySet<number> {
  const a = rowOf(rows.rows, range.start, range.side);
  const b = rowOf(rows.rows, range.end, range.endSide ?? range.side);
  return a < 0 || b < 0 ? new Set() : new Set(rows.rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.hunk));
}

/**
 * The diff of the selected file: the 32 px header, the fact rows, and `PatchView`. Feature 012 adds the hunk actions and the line selection (spec FR-029, FR-030).
 * Without `onBlame`, the header has no Blame button (feature 016 spec FR-036).
 * `reading` true: `file` is the old diff, and a new read runs (016 T041). Absent: the header has no reading line.
 */
export function CommitDiff({ entry, file, change, submodules, onBlame, lineActions, onDifftool, line = null, onLineUsed, reading, readingLine }: { entry: Entry | null; file: FileRead; change: ChangeRead | null; submodules: SubmoduleReader | undefined; onBlame?(line: number): void; lineActions?: LineActions; onDifftool?(): void; line?: DiffLine | null; onLineUsed?(): void; reading?: boolean; readingLine?: RefObject<(() => number) | null> }) {
  const copy = useCopy();
  const result = file?.state === "loaded" ? file.result : null;
  // Contract Δ2: the `words` form sends the porcelain word diff as `patch`, so the line view gets none.
  const patch = useMemo(() => (result?.patch == null || result.words !== undefined ? null : decodePatch(result.patch)), [result]);
  // Plan.md D5: the applied view of the shown result blocks the 012 hunk and line actions.
  const viewBlocked = viewBlocks(result?.view);
  const [pool, setPool] = useState(false);
  if (!pool && patch !== null) setPool(true);
  // Pierre hunks give the anchor of Previous hunk and Next hunk. A patch that Pierre cannot parse gives no hunk steps.
  // They stand in the same render as the patch, so a returned hunk selection is no hunk step for `PatchView`.
  const hunks = useMemo((): readonly PierreHunk[] | null => {
    if (patch === null) return null;
    try {
      return singularPatch(patch).hunks;
    } catch {
      return null;
    }
  }, [patch]);
  const [step, setStep] = useState<{ patch: string | null; index: number | null; line?: number }>({ patch, index: null });
  // Contract Δ2: the `words` form has hunks without a line patch.
  const words = result?.words;
  const stepKey = words === undefined ? patch : result!.patch;
  const at = step.patch === stepKey ? step.index : null;
  const atLine = step.patch === stepKey ? (step.line ?? null) : null;
  const total = words !== undefined ? words.length : (hunks?.length ?? 0);
  // Feature 026 plan.md D5: the hunk header range `+start,count` holds the new-side line. Without such a hunk, the diff does not move.
  useEffect(() => {
    const ranges = words?.map((h) => [h.newStart, h.newCount] as const) ?? hunks?.map((h) => [h.additionStart, h.additionCount] as const);
    if (line === null || entry?.pathBytes !== line.pathBytes || ranges === undefined) return;
    onLineUsed?.();
    const index = ranges.findIndex(([start, count]) => line.line >= start && line.line < start + count);
    if (index >= 0) setStep({ patch: stepKey, index, line: line.line });
  }, [line, entry, words, hunks]);
  const move = (direction: 1 | -1) => total > 0 && setStep({ patch: stepKey, index: Math.min(total - 1, Math.max(0, (at ?? (direction === 1 ? -1 : total)) + direction)) });
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const action = scopedAction(event.nativeEvent, "diff");
    if (action !== "previousHunk" && action !== "nextHunk") return;
    event.preventDefault();
    move(action === "nextHunk" ? 1 : -1);
  };
  const path = entry === null ? null : textOf(entry.pathBytes);
  const anchor = at === null ? null : (hunks?.[at] ?? null);
  // Data-model §10: the line selection belongs to the shown patch. A new patch clears it.
  const rows = useMemo(() => (patch === null || lineActions === undefined ? null : patchRows(patch)), [patch, lineActions === undefined]);
  const [lineSel, setLineSel] = useState<{ patch: string | null; range: LineRange | null }>({ patch, range: null });
  const range = lineSel.patch === patch ? lineSel.range : null;
  const onLines = (next: LineRange | null) => setLineSel({ patch, range: next });
  const region = useRef<HTMLElement>(null);
  function blameAt(): number {
    const body = region.current?.querySelector('[data-slot="diff-body"]') ?? null;
    // Contract Δ3 `readBlame`: a deleted file blames the parent. Every other file, also a renamed one, blames the commit.
    return blameLineOf(body, { words: result?.words, rows: patch === null ? null : patchRows(patch).rows, range, hunk: at, old: entry?.status === "deleted", starts: hunks ?? [] });
  }
  useImperativeHandle(readingLine, () => blameAt);
  const keeper = useLineKeeper(file === null ? null : `${file.changesId}:${file.fileId}`, () => (at === null ? null : atLine !== null ? { side: "additions", lineNumber: atLine } : words !== undefined ? wordChange(words[at]!) : patch === null ? null : firstChange(patchRows(patch).rows, at)));
  const loaded = file?.state === "loaded" ? file.result : null;
  /** Spec FR-032 and FR-062: the reason that blocks every hunk and line action of this file, or null. */
  function linesBlock(action: LinesAction): string | null {
    if (lineActions === undefined || entry === null) return null;
    if (viewBlocked) return VIEW_TEXT.block;
    if (lineActions.reason !== null) return lineActions.reason;
    const status = linesStatusReason(action, entry.status);
    if (status !== null) return status;
    const limit = rowLimit(entry);
    if (limit !== null) return LIMITATION_TEXT[limit];
    if (loaded?.binary === true) return LIMITATION_TEXT.binary;
    if (loaded?.facts.mode !== undefined) return LIMITATION_TEXT.mode;
    if (loaded?.facts.typeChange !== undefined) return LIMITATION_TEXT.type;
    return rows === null ? MAPPING_FAILED : null;
  }
  // Plan D10: revert lines take the Unstage rule, forward lines the Stage rule. The status rows are refused above.
  const pickOf = (action: LinesAction) => (rows === null || range === null ? null : pickLines(rows, range, action === "history-revert-lines" ? "unstage" : "stage", "modified"));
  const pickReason = (pick: ReturnType<typeof pickOf>) => (pick === null ? MAPPING_FAILED : pick.ok ? null : LINE_REVERT_TEXT[pick.reason as keyof typeof LINE_REVERT_TEXT]);
  const clear = () => onLines(null);
  function startKey(action: LinesAction, opener: HTMLElement) {
    if (lineActions === undefined) return;
    // Plan.md D9 VIEW_BLOCK_HS and VIEW_BLOCK_HR (mockup board M2): S or R names its action before VIEW_BLOCK.
    if (viewBlocked && entry !== null) return lineActions.onStatus(`${REVERT_UNAVAILABLE(actionName(hunkItem(action, rows === null || range === null ? null : (changeRows(rows, range)?.length ?? 0))))} ${VIEW_TEXT.block}`);
    const why = linesBlock(action);
    if (why !== null) return void (why === lineActions.reason && lineActions.quiet ? undefined : lineActions.onStatus(why));
    // Spec FR-029: the selected lines, else the selected hunk, else "No hunk is selected."
    if (range !== null) {
      const pick = pickOf(action);
      if (pick === null || !pick.ok) return lineActions.onStatus(pickReason(pick)!);
      return lineActions.start(action, { hunk: pick.hunk, lines: pick.lines, opener, clear });
    }
    if (at === null) return lineActions.onStatus(APPROVED.noHunk);
    lineActions.start(action, { hunk: at, lines: null, opener, clear });
  }
  const onBodyKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isEditable(event.target as HTMLElement)) return;
    const key = scopedAction(event.nativeEvent, "diff");
    if (key === "difftool" && onDifftool !== undefined) {
      event.preventDefault();
      if (!event.repeat) onDifftool();
      return;
    }
    if (lineActions === undefined || (rows === null && !viewBlocked)) return;
    // Plan D10: S reuses `stageLines` and R reuses `revertLines` of scope diff.
    if (key === "revertLines" || key === "stageLines") {
      event.preventDefault();
      if (!event.repeat) startKey(key === "revertLines" ? "history-revert-lines" : "history-cherry-pick-lines", event.currentTarget);
      return;
    }
    if (rows === null || viewBlocked || !event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    event.preventDefault();
    onLines(stepRange(rows, range, event.key === "ArrowDown" ? "next" : "previous", at ?? 0));
  };
  /** Spec FR-030: the "More actions" items of hunk `index`: the revert items, then the cherry-pick items. */
  function hunkItems(index: number, opener: RefObject<HTMLElement | null>): ActionItem[] {
    const touched = rows !== null && range !== null && touchedHunks(rows, range).has(index);
    const items: ActionItem[] = [];
    for (const action of ["history-revert-lines", "history-cherry-pick-lines"] as const) {
      const block = linesBlock(action);
      const running = block !== null && lineActions?.quiet === true && block === lineActions.reason;
      const base = { icon: LINE_ICONS[action], danger: true, keys: KEYS[LINE_KEYS[action]], running };
      const start = (hunk: number, lines: number[] | null) => lineActions?.start(action, { hunk, lines, opener: opener.current ?? document.body, clear });
      items.push({ ...base, label: hunkItem(action, null), reason: block, onSelect: () => start(index, null) });
      if (!touched) continue;
      const changed = changeRows(rows!, range!);
      // 012 T073 (user decision 2026-12-01): a selection of context lines only gets no line item.
      if (changed?.length === 0) continue;
      const pick = pickOf(action);
      items.push({ ...base, label: hunkItem(action, changed?.length ?? 0), reason: block ?? pickReason(pick), onSelect: () => pick?.ok === true && start(pick.hunk, pick.lines) });
    }
    return items;
  }
  const body =
    file === null || entry === null || file.state === "submodule" ? null
    : file.state === "loading" ? <p className="p-2 text-muted-text">{READING_DIFF}</p>
    : file.state === "failed" ? <p className="p-2">{file.remedy?.text ?? (file.reason === "path" ? PATH_TEXT : failureText("The diff", file.code))}</p>
    : (
      <>
        <Facts result={file.result} />
        {file.result.completeness.state === "limited" && file.result.completeness.code === "OUTPUT_LIMIT" ? <LimitedOutput completeness={file.result.completeness} /> : null}
        {file.result.remedy ? <p className="p-2">{file.result.remedy.text}</p> : null}
        {/* Feature 016 contract Δ2: the `whitespace-only` state and the `words` form replace the line diff. */}
        {file.result.whitespaceOnly === true ? <WhitespaceOnly /> : null}
        {file.result.patch === null ? null : file.result.words !== undefined ? (
          <div tabIndex={0} role="group" aria-label="Diff" data-slot="diff-body" className="flex min-h-0 flex-1 flex-col" onKeyDown={onBodyKeyDown}>
            <WordRows words={file.result.words} keeper={keeper} selected={at} />
          </div>
        ) : patch === null ? (
          <p className="p-2">{failureText("The diff", "DISPLAY_MAPPING_FAILED")}</p>
        ) : (
          <div tabIndex={0} role="group" aria-label="Diff" data-slot="diff-body" className="flex min-h-0 flex-1 flex-col" onKeyDown={onBodyKeyDown}>
            <Suspense fallback={<p className="p-2 text-muted-text">{READING_DIFF}</p>}>
              {lineActions === undefined ? (
                <PatchView patch={patch} selected={null} anchor={anchor} line={atLine} keeper={keeper} />
              ) : (
                // Plan D10: the stepped hunk is the selected hunk of R and S.
                <PatchView patch={patch} selected={anchor} anchor={anchor} line={atLine} keeper={keeper} lines={range} onLines={viewBlocked ? undefined : onLines} hunkAction={(index) => <HunkMenu items={(opener) => hunkItems(index, opener)} />} />
              )}
            </Suspense>
          </div>
        )}
      </>
    );
  // Spec FR-010 and FR-069: a submodule row shows the preview without the Working tree row.
  if (entry?.kind === "submodule" && path !== null)
    return (
      <section aria-label="Diff of the selected file" data-slot="history-diff" data-section="historyDiff" tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col">
        <SubmodulePreview path={path} pathBytes={entry.pathBytes} change={change ?? "pending"} reader={submodules} />
      </section>
    );
  return (
    <section ref={region} aria-label="Diff of the selected file" data-slot="history-diff" data-section="historyDiff" data-file-tools={onDifftool === undefined ? undefined : ""} tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      {path === null ? null : (
        // The zero basis of the path keeps it out of the wrap decision. Only the controls wrap, and only when they do not fit.
        <div data-slot="diff-header" className="flex shrink-0 flex-wrap items-center gap-x-2 border-b border-divider px-2" style={{ minHeight: "var(--h-pane-heading)" }}>
          <TextTooltip text={path}>
            <span className="min-w-0 flex-1 basis-0 truncate font-mono font-semibold">{path}</span>
          </TextTooltip>
          {/* The zero basis and the negative margin keep the line out of the wrap decision, so the diff does not move. The region stays mounted for one polite announcement. */}
          {reading === undefined ? null : (
            <TextTooltip text={READING_DIFF} disabled={!reading}>
              <span role="status" className={`-ml-2 min-w-0 max-w-max basis-0 truncate text-muted-text ${reading ? "grow-3" : ""}`}>
                {reading ? <span className="ml-2">{READING_DIFF}</span> : null}
              </span>
            </TextTooltip>
          )}
          {total > 0 ? <span className="num shrink-0 text-muted-text">{`${total} ${total === 1 ? "hunk" : "hunks"}`}</span> : null}
          <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1">
            <IconButton icon={Copy01Icon} label="Copy path" onClick={() => copy(path)} />
            {total > 0 ? (
              <>
                <IconButton icon={ArrowUp01Icon} label="Previous hunk" keys={KEYS.previousHunk} onClick={() => move(-1)} />
                <IconButton icon={ArrowDown01Icon} label="Next hunk" keys={KEYS.nextHunk} onClick={() => move(1)} />
              </>
            ) : null}
            {onBlame === undefined ? null : (
              <Button variant="outline" size="sm" onClick={() => onBlame(blameAt())}>
                Blame
              </Button>
            )}
            {/* Plan.md D4: the toolbar sits in the diff header. Mockup board M3: the options do not apply to a binary file. */}
            {result?.binary === true ? null : <DiffToolbar />}
          </span>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        {pool ? (
          <Suspense fallback={null}>
            <PatchPool>{body}</PatchPool>
          </Suspense>
        ) : (
          body
        )}
      </div>
    </section>
  );
}

/** Spec FR-030: the "More actions" button of one hunk with its destructive group. */
function HunkMenu({ items }: { items(opener: RefObject<HTMLElement | null>): ActionItem[] }) {
  const [open, setOpen] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  return (
    <Tooltip>
      <ActionMenu
        label={MORE_ACTIONS}
        groups={[items(more)]}
        open={open}
        onOpenChange={setOpen}
        trigger={
          <TooltipTrigger render={<Button ref={more} variant="ghost" size="icon-sm" aria-label={MORE_ACTIONS} style={{ width: "var(--h-row-button)", height: "var(--h-row-button)" }} />}>
            <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size)" />
          </TooltipTrigger>
        }
      />
      <TooltipContent>{MORE_ACTIONS}</TooltipContent>
    </Tooltip>
  );
}
