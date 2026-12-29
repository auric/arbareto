// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Alert02Icon, AlertCircleIcon, ArrowDown01Icon, ArrowShrink02Icon, ArrowUpDoubleIcon, CheckmarkCircle02Icon, Delete02Icon, DragDropVerticalIcon, GitMergeIcon, Layers01Icon, PauseIcon, PencilEdit02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { memo, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { useRemeasure } from "../layout/fonts";
import type { RebaseRowAction } from "../../contracts/envelope";
import { groupsOf, type RebaseRow } from "../../contracts/rebase-todo";
import { IconButton } from "../components/icon-button";
import { TextTooltip } from "../components/text-tooltip";
import { shortId } from "../status/OperationStatus";
import { isFixed, type Commit, type CommitMap } from "./editor-state";
import { ACTION_TEXTS, ACTIONS, TEXTS } from "./texts";

// Feature 023 spec FR-010 to FR-012, plan.md D12 "Keys" and "Drag".

// Budget B2 is for a 200-row list, so this list is virtual before the house minimum of 200 rows.
const VIRTUAL_MIN = 50;

export const ACTION_ICONS: Record<RebaseRowAction, IconSvgElement> = {
  pick: CheckmarkCircle02Icon,
  reword: PencilEdit02Icon,
  edit: PauseIcon,
  squash: Layers01Icon,
  fixup: ArrowShrink02Icon,
  "fixup-c": ArrowUpDoubleIcon,
  drop: Delete02Icon,
};
// The keys match `keyCode`, as keyboard/shortcuts.ts does, so the layout and Caps Lock do not count.
const KEY_ACTIONS = new Map(ACTIONS.map((action) => [ACTION_TEXTS[action].key.charCodeAt(0), action]));

export type MenuRequest = { oid: string; anchor: Element; byKey: boolean };

export type TodoListProps = {
  rows: readonly RebaseRow[];
  byId: CommitMap;
  active: string;
  marks: ReadonlyMap<string, string>;
  /** The heads of the groups whose message Arbareto made again. */
  remade: ReadonlySet<string>;
  rebaseMerges: boolean;
  /** Every input is off while the rebase runs. */
  off: boolean;
  rowHeight: number;
  /** A row takes two lines. */
  stacked: boolean;
  listRef: RefObject<HTMLDivElement | null>;
  onFocusRow(oid: string): void;
  /** `to` is the index of the row after the move. */
  onMove(from: number, to: number): void;
  onAction(oid: string, action: RebaseRowAction): void;
  onMenu(request: MenuRequest): void;
  /** Enter on a row. */
  onEnter(): void;
};

type Drag = { oid: string; pointerId: number; at: number | null };

/** The todo list. The listbox is the only Tab stop, and `aria-activedescendant` names the active row, so a move never loses the focus. */
export const TodoList = memo(function TodoList({ rows, byId, active, marks, remade, rebaseMerges, off, rowHeight, stacked, listRef, onFocusRow, onMove, onAction, onMenu, onEnter }: TodoListProps) {
  const base = useId();
  const [held, setDrag] = useState<Drag | null>(null);
  // A new range can replace the rows during a drag. A row that is gone ends its drag.
  const drag = held !== null && rows.some((row) => row.oid === held.oid) ? held : null;
  const pointerY = useRef(0);
  const index = rows.findIndex((row) => row.oid === active);
  const height = stacked ? rowHeight * 2 : rowHeight;
  const virtual = rows.length > VIRTUAL_MIN;
  const folded = useMemo(() => new Set(groupsOf(rows).flatMap((group) => group.folds)), [rows]);
  const virtualizer = useVirtualizer({
    count: rows.length,
    enabled: virtual,
    getScrollElement: () => listRef.current,
    estimateSize: () => height,
    getItemKey: (i) => rows[i]!.oid,
    overscan: 8,
    // `aria-activedescendant` must name a mounted option.
    rangeExtractor: (range) => {
      const shown = defaultRangeExtractor(range);
      return shown.includes(index) ? shown : [...shown, index].sort((a, b) => a - b);
    },
  });
  useRemeasure(virtualizer, height);

  const rowId = (oid: string) => `${base}-${oid}`;
  // The rows have one fixed height, so the target offset needs no mounted row.
  function show(i: number) {
    const list = listRef.current;
    if (list === null) return;
    if (i * height < list.scrollTop) list.scrollTop = i * height;
    else if ((i + 1) * height > list.scrollTop + list.clientHeight) list.scrollTop = (i + 1) * height - list.clientHeight;
  }
  function openMenu(oid: string, byKey: boolean) {
    const anchor = document.getElementById(rowId(oid))?.querySelector('[data-slot="todo-action"]');
    if (anchor) onMenu({ oid, anchor, byKey });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey) return;
    if (drag !== null) {
      if (event.key === "Escape") {
        event.preventDefault();
        endDrag();
      }
      return;
    }
    const take = (run: () => void) => {
      event.preventDefault();
      run();
    };
    if ((event.key === "F10" && event.shiftKey && !event.altKey) || event.key === "ContextMenu") return take(() => openMenu(active, true));
    if (event.shiftKey) return;
    const step = { ArrowUp: index - 1, ArrowDown: index + 1 }[event.key];
    if (event.altKey) {
      if (step === undefined) return;
      return take(() => {
        if (off || step < 0 || step >= rows.length) return;
        onMove(index, step);
        if (!rebaseMerges) show(step);
      });
    }
    const to = step ?? { Home: 0, End: rows.length - 1 }[event.key];
    if (to !== undefined) {
      return take(() => {
        const next = Math.min(Math.max(to, 0), rows.length - 1);
        onFocusRow(rows[next]!.oid);
        show(next);
      });
    }
    if (event.key === "Enter") return take(onEnter);
    const action = KEY_ACTIONS.get(event.keyCode);
    if (action !== undefined && !off) take(() => onAction(active, action));
  }

  function dropAt(clientY: number): number {
    const list = listRef.current!;
    return Math.min(Math.max(Math.round((clientY - list.getBoundingClientRect().top + list.scrollTop) / height), 0), rows.length);
  }
  function follow() {
    if (drag === null) return;
    const at = dropAt(pointerY.current);
    if (at !== drag.at) setDrag({ ...drag, at });
  }
  function endDrag() {
    const list = listRef.current;
    const pointerId = held?.pointerId;
    setDrag(null);
    if (pointerId !== undefined && list?.hasPointerCapture(pointerId)) list.releasePointerCapture(pointerId);
  }
  function startDrag(oid: string, event: PointerEvent) {
    if (event.button !== 0 || off || rebaseMerges || held !== null) return;
    // The list takes the capture, because a scroll can unmount the dragged row.
    listRef.current!.setPointerCapture(event.pointerId);
    pointerY.current = event.clientY;
    onFocusRow(oid);
    setDrag({ oid, pointerId: event.pointerId, at: null });
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (drag === null || event.pointerId !== drag.pointerId) return;
    pointerY.current = event.clientY;
    const list = listRef.current!;
    const box = list.getBoundingClientRect();
    if (event.clientY < box.top + height / 2) list.scrollTop -= height;
    else if (event.clientY > box.bottom - height / 2) list.scrollTop += height;
    follow();
  }
  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (held === null || event.pointerId !== held.pointerId) return;
    endDrag();
    if (drag === null || drag.at === null || off) return;
    const from = rows.findIndex((row) => row.oid === drag.oid);
    const at = dropAt(event.clientY);
    const to = at > from ? at - 1 : at;
    if (to !== from) onMove(from, to);
  }

  // One set of row callbacks for every render, so a key press renders only the changed rows.
  const live = useRef({ onFocusRow, openMenu, startDrag });
  live.current = { onFocusRow, openMenu, startDrag };
  const [calls] = useState<RowCalls>(() => ({
    focus: (oid) => live.current.onFocusRow(oid),
    menu: (oid) => {
      live.current.onFocusRow(oid);
      live.current.openMenu(oid, false);
    },
    drag: (oid, event) => live.current.startDrag(oid, event),
  }));

  const rowView = (i: number, start?: number) => {
    const row = rows[i]!;
    return (
      <TodoRow
        key={row.oid}
        id={rowId(row.oid)}
        commit={byId.get(row.oid)!}
        action={row.action}
        active={i === index}
        folded={folded.has(i)}
        mark={marks.get(row.oid) ?? null}
        remade={remade.has(row.oid)}
        dragging={drag?.oid === row.oid}
        fixed={isFixed(rebaseMerges, byId.get(row.oid)!)}
        still={rebaseMerges}
        off={off}
        stacked={stacked}
        height={height}
        start={start}
        position={i + 1}
        count={rows.length}
        calls={calls}
      />
    );
  };

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label={TEXTS.list}
      aria-activedescendant={rowId(active)}
      aria-disabled={off || undefined}
      aria-keyshortcuts={rebaseMerges ? "P R E D" : "Alt+ArrowUp Alt+ArrowDown P R E S F C D"}
      tabIndex={0}
      data-slot="todo-list"
      className="group/todo relative min-h-0 flex-1 overflow-y-auto"
      // The active row draws the focus ring.
      style={{ outline: "none" }}
      onKeyDown={onKeyDown}
      // A press on a row button keeps the focus on the list.
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) return;
        event.preventDefault();
        event.currentTarget.focus();
      }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={endDrag}
      onLostPointerCapture={() => setDrag(null)}
      onScroll={follow}
    >
      <div role="presentation" className="relative" style={{ height: rows.length * height }}>
        {virtual ? virtualizer.getVirtualItems().map((item) => rowView(item.index, item.start)) : rows.map((_, i) => rowView(i))}
        {drag === null || drag.at === null ? null : (
          <div data-slot="drop-line" aria-hidden="true" className="pointer-events-none absolute inset-x-1 z-10 h-0.5 bg-accent-role forced-color-adjust-none forced-colors:bg-[Highlight]" style={{ top: Math.max(Math.min(drag.at, rows.length) * height - 1, 0) }} />
        )}
      </div>
    </div>
  );
});

type RowCalls = { focus(oid: string): void; menu(oid: string): void; drag(oid: string, event: PointerEvent): void };
type TodoRowProps = {
  id: string;
  commit: Commit;
  action: RebaseRowAction;
  active: boolean;
  folded: boolean;
  mark: string | null;
  remade: boolean;
  dragging: boolean;
  /** A merge row in Rebase merges mode. */
  fixed: boolean;
  /** The row has no drag handle. */
  still: boolean;
  off: boolean;
  stacked: boolean;
  height: number;
  start: number | undefined;
  position: number;
  count: number;
  calls: RowCalls;
};

const scaled = (dips: number) => `calc(${dips}px * var(--text-scale))`;
// The text columns also follow a chosen text size. The default fonts keep the scaled width.
const ACTION_WIDTH = `max(${scaled(184)}, 14em)`;
const AUTHOR_WIDTH = `max(${scaled(120)}, 9em)`;

const TodoRow = memo(function TodoRow({ id, commit, action, active, folded, mark, remade, dragging, fixed, still, off, stacked, height, start, position, count, calls }: TodoRowProps) {
  const { oid, title, author } = commit;
  const dropped = action === "drop" ? "line-through" : "";
  const place: CSSProperties = start === undefined ? { height } : { height, position: "absolute", top: 0, left: 0, right: 0, transform: `translateY(${start}px)` };
  const label = <span className="min-w-0 flex-1 truncate text-left">{ACTION_TEXTS[action].label}</span>;
  const box = "inline-flex min-w-0 flex-1 items-center gap-1 rounded-sm border px-1.5";
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      aria-label={TEXTS.rowName(action, oid, title, author.name)}
      aria-description={[mark, remade ? TEXTS.messageRemade : null, fixed ? TEXTS.mergeRow : null].filter((text) => text !== null).join(" ") || undefined}
      aria-posinset={position}
      aria-setsize={count}
      data-oid={oid}
      data-action={action}
      data-invalid={mark === null ? undefined : ""}
      className={`list-row flex flex-col justify-center pr-2 pl-1 ${active ? "group-focus-visible/todo:outline-2 group-focus-visible/todo:-outline-offset-2 group-focus-visible/todo:outline-accent-role forced-colors:outline-[HighlightText]" : ""} ${mark === null ? "" : "shadow-[inset_3px_0_0_var(--removed)]"} ${dragging ? "opacity-55" : ""}`}
      style={place}
      onClick={() => calls.focus(oid)}
      onContextMenu={(event) => {
        event.preventDefault();
        if (fixed || off) calls.focus(oid);
        else calls.menu(oid);
      }}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="flex shrink-0 justify-center" style={{ width: "var(--h-row-button)" }}>
          {still ? null : (
            <IconButton
              icon={DragDropVerticalIcon}
              label={TEXTS.move(oid)}
              tabIndex={-1}
              disabled={off}
              focusableWhenDisabled
              data-slot="todo-handle"
              className="cursor-grab touch-none"
              onPointerDown={(event) => calls.drag(oid, event)}
            />
          )}
        </span>
        {/* A folded row sits under its group head with an indent and a bracket, so a group never depends on color. */}
        <span className="relative flex shrink-0 items-center" style={{ width: ACTION_WIDTH, paddingLeft: folded ? scaled(16) : undefined }}>
          {folded ? <span data-slot="todo-bracket" aria-hidden="true" className="absolute top-0 bottom-1/2 rounded-bl-sm border-b-2 border-l-2 border-control-border forced-colors:border-current" style={{ left: scaled(4), width: scaled(9) }} /> : null}
          {fixed ? (
            <span className={`${box} border-dashed border-control-border text-muted-text`} style={{ height: "var(--h-row-button)" }}>
              <HugeiconsIcon icon={GitMergeIcon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0" />
              {label}
            </span>
          ) : (
            <button
              type="button"
              tabIndex={-1}
              data-slot="todo-action"
              aria-label={TEXTS.actionButton(oid, action)}
              aria-haspopup="menu"
              aria-disabled={off || undefined}
              className={`${box} border-control-border`}
              style={{ height: "var(--h-row-button)" }}
              onClick={(event) => {
                event.stopPropagation();
                if (off) calls.focus(oid);
                else calls.menu(oid);
              }}
            >
              <HugeiconsIcon icon={ACTION_ICONS[action]} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0" />
              {label}
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0" />
            </button>
          )}
        </span>
        <code className={`shrink-0 text-muted-text ${dropped}`}>{shortId(oid)}</code>
        {stacked ? null : <RowInfo title={title} author={author.name} dropped={dropped} mark={mark} remade={remade} />}
      </div>
      {stacked ? (
        <div className="flex min-w-0 items-center gap-1.5" style={{ paddingLeft: "calc(var(--h-row-button) + 6px)" }}>
          <RowInfo title={title} author={author.name} dropped={dropped} mark={mark} remade={remade} />
        </div>
      ) : null}
    </div>
  );
});

function RowInfo({ title, author, dropped, mark, remade }: { title: string; author: string; dropped: string; mark: string | null; remade: boolean }) {
  return (
    <>
      <TextTooltip text={title}>
        <span className={`min-w-0 flex-1 truncate ${dropped} ${dropped === "" ? "" : "text-muted-text"}`}>{title}</span>
      </TextTooltip>
      {remade ? (
        <TextTooltip text={TEXTS.messageRemade}>
          <span role="img" data-slot="todo-note" aria-label={TEXTS.messageRemade} className="shrink-0 text-warning">
            <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size)" />
          </span>
        </TextTooltip>
      ) : null}
      {mark === null ? null : (
        <TextTooltip text={mark}>
          <span role="img" aria-label={mark} className="shrink-0 text-removed">
            <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size)" />
          </span>
        </TextTooltip>
      )}
      <TextTooltip text={author}>
        <span className={`shrink-0 truncate text-muted-text ${dropped}`} style={{ width: AUTHOR_WIDTH }}>
          {author}
        </span>
      </TextTooltip>
    </>
  );
}
