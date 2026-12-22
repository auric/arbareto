// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { ArrowDown01Icon, ArrowRight01Icon, CubeIcon, File01Icon, FileLinkIcon, FileScriptIcon, Folder01Icon, InformationCircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { memo, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { useRemeasure, useTextRow } from "../layout/fonts";
import { unknownReadText } from "../app/RepositoryStates";
import { WarningIcon } from "../app/NoticeBand";
import { entryKey, nameOf, noteKey, type CommitTree, type CommitTreeState, type TreeEntry, type TreeFailure, type TreeKind, type TreeNotice } from "../state/commit-tree";

// Feature 014 plan.md D5 "File tree" and D9 texts, spec FR-023 to FR-025, FR-028, FR-029. The roving focus follows `FileTree` of `CommitChanges.tsx`.

export const TREE_LIMIT = "This folder is too large for Arbareto to show.";
/** Plan.md D9 "Loading": the tree and the content pane while their read is pending. */
export const TREE_LOADING = "Loading…";
const NOTICE: Record<TreeNotice["kind"], (path: string) => string> = {
  missing: (path) => `${path} is not in this commit.`,
  stopped: (path) => `${path} is in a folder that is too large for Arbareto to show.`,
  revealLimit: (path) => `${path} has more than 64 folder levels. Arbareto cannot reveal it.`,
  reloaded: () => "The tree of this commit is no longer loaded. Arbareto loaded it again.",
};
/** Plan.md D9 "Entry kinds": the kind after the name. A folder and a file show none. */
export const KIND_TEXT: Partial<Record<TreeKind, string>> = { executable: "executable file", link: "link", submodule: "submodule" };
const KIND_ICON = { folder: Folder01Icon, file: File01Icon, executable: FileScriptIcon, link: FileLinkIcon, submodule: CubeIcon } as const;
const ROW_HEIGHT = 26;
const VIRTUAL_MIN = 200;
/** The 005 changed-files failure text (plan.md D5). */
export const readFailureText = (what: string, failure: TreeFailure) => failure.remedy?.text ?? (failure.code === null ? unknownReadText(what) : `Arbareto cannot read ${what.toLowerCase()}: ${failure.code}.`);

/** Plan.md C4: an entry row has no key. `rowKey` and `rowIndex` build the key on demand. */
export type TreeRow =
  | { kind: "entry"; folderId: string; depth: number; entry: TreeEntry; expanded: boolean; pos: number; size: number }
  | { kind: "note"; key: string; depth: number; text: string };

export const rowKey = (row: TreeRow) => (row.kind === "note" ? row.key : entryKey(row.folderId, row.entry.record));

/** The index of the row with this key, or -1. */
export function rowIndex(rows: readonly TreeRow[], key: string | null): number {
  if (key === null) return -1;
  const at = key.lastIndexOf(":");
  const folderId = key.slice(0, at);
  const record = Number(key.slice(at + 1));
  // Only a key that `entryKey` can give matches an entry row.
  const entry = at >= 0 && String(record) === key.slice(at + 1);
  return rows.findIndex((r) => (r.kind === "note" ? r.key === key : entry && r.entry.record === record && r.folderId === folderId));
}

/** The shown rows: each folder in the order of the service, which lists folders first, then `compareNames` (data-model §4.1). */
export function treeRows(state: Pick<CommitTreeState, "tree" | "folders" | "children" | "expanded" | "folderFailures">): TreeRow[] {
  const rows: TreeRow[] = [];
  if (state.tree === null) return rows;
  const walk = (folderId: string, depth: number) => {
    const folder = state.folders.get(folderId);
    if (folder === undefined) return;
    if (folder.limited) return void rows.push({ kind: "note", key: noteKey(folderId), depth, text: TREE_LIMIT });
    const size = folder.entries.length;
    folder.entries.forEach((entry, i) => {
      const key = entry.kind === "folder" ? entryKey(folderId, entry.record) : null;
      const expanded = key !== null && state.expanded.has(key);
      rows.push({ kind: "entry", folderId, depth, entry, expanded, pos: i + 1, size });
      if (key === null || !expanded) return;
      const child = state.children.get(key);
      const failure = state.folderFailures.get(key);
      if (child !== undefined) walk(child, depth + 1);
      else if (failure !== undefined) rows.push({ kind: "note", key: noteKey(key), depth: depth + 1, text: readFailureText("The folder", failure) });
    });
  };
  walk(state.tree.root, 0);
  return rows;
}

function Note({ warning = false, children }: { warning?: boolean; children: ReactNode }) {
  return (
    <p className={`flex shrink-0 items-start gap-2 p-2 ${warning ? "bg-warning-fill" : ""}`}>
      {warning ? <WarningIcon /> : <HugeiconsIcon icon={InformationCircleIcon} size="1em" strokeWidth={2} aria-hidden="true" className="mt-0.5 shrink-0 text-muted-text" />}
      <span className="min-w-0 break-all">{children}</span>
    </p>
  );
}

/** The File tree tab panel content: the D9 notice, the failure state, and one WAI-ARIA tree with one Tab stop (spec FR-028). */
export function TreeBrowser({ tree }: { tree: CommitTree }) {
  const state = useSyncExternalStore(tree.subscribe, tree.getState, tree.getState);
  const rows = useMemo(() => treeRows(state), [state.tree, state.folders, state.children, state.expanded, state.folderFailures]);
  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-busy={state.status === "loading" || undefined}>
      {/* The live region stays mounted, so a screen reader speaks each new text. */}
      <div role="status" className="flex shrink-0 flex-col">
        {state.notice === null ? null : <Note warning={state.notice.kind !== "reloaded"}>{NOTICE[state.notice.kind](state.notice.path)}</Note>}
        {state.status === "failed" && state.failure !== null ? <p className="p-2">{readFailureText("The changed files", state.failure)}</p> : null}
      </div>
      {state.tree === null ? state.status === "loading" ? <p className="p-2 text-muted-text">{TREE_LOADING}</p> : null : <Tree tree={tree} rows={rows} selectedKey={state.selection?.key ?? null} focus={state.focus} />}
    </div>
  );
}

type TreeProps = { tree: CommitTree; rows: readonly TreeRow[]; selectedKey: string | null; focus: CommitTreeState["focus"] };

function Tree({ tree, rows, selectedKey, focus }: TreeProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const elements = useRef(new Map<string, HTMLElement>());
  const toFocus = useRef<string | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const indexOf = (key: string | null) => rowIndex(rows, key);
  const selectedIndex = useMemo(() => rowIndex(rows, selectedKey), [rows, selectedKey]);
  const activeAt = useMemo(() => rowIndex(rows, activeKey), [rows, activeKey]);
  const focusIndex = useMemo(() => rowIndex(rows, focus?.key ?? null), [rows, focus]);
  // The Tab stop: the last focused row, else the selected entry, else the first row.
  const activeIndex = activeAt >= 0 ? activeAt : selectedIndex >= 0 ? selectedIndex : rows.length > 0 ? 0 : -1;
  const virtual = rows.length > VIRTUAL_MIN;
  const height = useTextRow(ROW_HEIGHT);
  // No `getItemKey`: the virtualizer calls it for every row. Rows have a fixed height, so index keys are exact.
  const virtualizer = useVirtualizer({
    count: rows.length,
    enabled: virtual,
    getScrollElement: () => scroller.current,
    estimateSize: () => height,
    overscan: 8,
    // The focused row stays mounted.
    rangeExtractor: (range) => {
      const shown = defaultRangeExtractor(range);
      return activeIndex < 0 || shown.includes(activeIndex) ? shown : [...shown, activeIndex].sort((a, b) => a - b);
    },
  });
  useRemeasure(virtualizer, height);
  function focusKey(key: string, i = indexOf(key)) {
    if (i < 0) return;
    setActiveKey(key);
    const element = elements.current.get(key);
    if (element) return element.focus();
    toFocus.current = key;
    if (virtual) virtualizer.scrollToIndex(i);
  }
  // Spec FR-024: a reveal scrolls to the entry and focuses it, without motion.
  useLayoutEffect(() => {
    if (focus === null || focusIndex < 0 || !tree.takeFocus(focus.seq)) return;
    focusKey(focus.key, focusIndex);
  });
  useLayoutEffect(() => {
    const key = toFocus.current;
    const element = key === null ? undefined : elements.current.get(key);
    if (!element) return;
    toFocus.current = null;
    element.focus();
  });

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
    const item = (event.target as HTMLElement).closest<HTMLElement>('[role="treeitem"]');
    const at = indexOf(item?.dataset.key ?? null);
    if (at < 0) return;
    const row = rows[at]!;
    const folder = row.kind === "entry" && row.entry.kind === "folder";
    if (event.key === "Enter") {
      if (row.kind !== "entry") return;
      event.preventDefault();
      return folder ? void tree.toggle(rowKey(row)) : tree.select(rowKey(row));
    }
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      if (!folder && event.key === "ArrowRight") return;
      event.preventDefault();
      if (event.key === "ArrowRight") return row.kind === "entry" && !row.expanded ? void tree.toggle(rowKey(row), true) : focusKey(rowKey(rows[at + 1] ?? row));
      if (row.kind === "entry" && row.expanded) return void tree.toggle(rowKey(row), false);
      // ArrowLeft on a child moves to its parent row.
      for (let i = at - 1; i >= 0; i--) if (rows[i]!.depth < row.depth) return focusKey(rowKey(rows[i]!));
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
    const index = Math.min(rows.length - 1, Math.max(0, to));
    const target = rows[index]!;
    const key = rowKey(target);
    focusKey(key, index);
    // The content shows at once, without motion.
    if (target.kind === "entry") tree.select(key);
  }

  const [events] = useState<RowEvents>(() => ({
    ref: (key, element) => void (element ? elements.current.set(key, element) : elements.current.delete(key)),
    focus: (row) => setActiveKey(rowKey(row)),
    click: (row) => {
      const key = rowKey(row);
      setActiveKey(key);
      if (row.kind !== "entry") return;
      tree.select(key);
      if (row.entry.kind === "folder") void tree.toggle(key);
    },
  }));
  const items = virtual ? virtualizer.getVirtualItems() : rows.map((_, index) => ({ index, start: index * height }));
  return (
    <div ref={scroller} role="tree" aria-label="File tree" className="relative min-h-(--h-row) flex-1 overflow-y-auto px-1" onKeyDown={onKeyDown}>
      <div role="presentation" className="relative" style={{ height: virtual ? virtualizer.getTotalSize() : rows.length * height }}>
        {items.map((item) => {
          const row = rows[item.index]!;
          const key = rowKey(row);
          return <Row key={key} row={row} selected={key === selectedKey} tabStop={item.index === activeIndex} top={item.start} height={height} events={events} />;
        })}
      </div>
    </div>
  );
}

type RowEvents = { ref(key: string, element: HTMLElement | null): void; focus(row: TreeRow): void; click(row: TreeRow): void };

const Row = memo(function Row({ row, selected, tabStop, top, height, events }: { row: TreeRow; selected: boolean; tabStop: boolean; top: number; height: number; events: RowEvents }) {
  // Feature 005 plan.md D15: 26 px rows, 8 px plus 16 px per level.
  const style: CSSProperties = { position: "absolute", top: 0, left: 0, right: 0, height, transform: `translateY(${top}px)`, paddingLeft: 8 + 16 * row.depth };
  const key = rowKey(row);
  const common = {
    ref: (element: HTMLElement | null) => events.ref(key, element),
    role: "treeitem",
    "data-key": key,
    tabIndex: tabStop ? 0 : -1,
    "aria-level": row.depth + 1,
    className: "list-row flex items-center gap-1 pr-1",
    style,
    onFocus: () => events.focus(row),
    onClick: () => events.click(row),
  } as const;
  if (row.kind === "note")
    return (
      <div {...common} aria-selected={false} className={`${common.className} text-muted-text`}>
        <span className="min-w-0 truncate">{row.text}</span>
      </div>
    );
  const { entry } = row;
  const name = nameOf(entry);
  const kind = KIND_TEXT[entry.kind];
  const folder = entry.kind === "folder";
  return (
    <div {...common} aria-posinset={row.pos} aria-setsize={row.size} aria-selected={selected} aria-expanded={folder ? row.expanded : undefined} aria-label={kind === undefined ? name : `${name}, ${kind}`}>
      {folder ? <HugeiconsIcon icon={row.expanded ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0" /> : <span aria-hidden="true" className="size-(--icon-size) shrink-0" />}
      <HugeiconsIcon icon={KIND_ICON[entry.kind]} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0" />
      <span aria-hidden="true" className="min-w-0 truncate">
        {name}
      </span>
      {kind === undefined ? null : (
        <span aria-hidden="true" className="ml-auto shrink-0 text-muted-text">
          {kind}
        </span>
      )}
    </div>
  );
});
