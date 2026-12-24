// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { Fragment, useId, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactElement, type ReactNode } from "react";
import { useRemeasure } from "../layout/fonts";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { TextTooltip } from "./text-tooltip";

// Feature 004 plan.md D15 "Switcher popover": the pattern of the 001 `RepositorySwitcher`, spec FR-008 and FR-086.

// A list above this size renders only the rows near the visible area, as the 001 changes list does.
const VIRTUAL_MIN = 200;
// 001 RecentList loading text.
const LOADING_TEXT = "Loading…";
const fmt = new Intl.NumberFormat("en-US");

type Footer = { label: string; icon?: IconSvgElement; keys?: { aria: string; text: string }; note?: string; onPick(): void };

export type SwitcherPopoverProps<T> = {
  open: boolean;
  onOpenChange(open: boolean): void;
  /** The trigger button. It carries the accessible name. */
  trigger: ReactElement;
  /** The visible content of the trigger. */
  children: ReactNode;
  /** An array shows one line per item. */
  tooltip: string | readonly string[];
  filterLabel: string;
  listLabel: string;
  /** The row height in DIPs (`metrics(...).row`). */
  rowHeight: number;
  /** The height of an item row in DIPs, for items of more than one line. Footer rows keep `rowHeight`. */
  itemHeight?: number;
  /** The group heading height in DIPs (`metrics(...).subgroupHeading`, 26 in the compact density at 100% text, plan D16 "Geometry"). */
  headingHeight: number;
  /** Null while the list loads. */
  items: readonly T[] | null;
  /** The visible state of a failed read. It replaces the list. */
  failure?: ReactNode;
  itemKey(item: T): string;
  /** The text that the filter matches. */
  itemText(item: T): string;
  /** The accessible name of an option. The default is `itemText`. */
  itemLabel?(item: T): string;
  /** The heading of the item's group. A heading row with the group count shows before the first shown item of each group. The option names must state the group too, because the heading is no option. */
  itemGroup?(item: T): string;
  /** `active` is true for the option that `aria-activedescendant` names, the keyboard focus of the list. */
  renderItem(item: T, active: boolean): ReactNode;
  /** The `aria-describedby` value of an option, such as an open branch card (feature 005 spec FR-066). */
  itemDescribedBy?(item: T): string | undefined;
  /** Escape in the filter field. True: the caller handled it, such as an open branch card, so the popover stays open. */
  onEscape?(): boolean;
  onPick(item: T): void;
  /** The last options, such as "New branch…" with the key Ctrl+B. The filter never hides them. `note` is a Muted state on the option line. */
  footer?: Footer | readonly Footer[];
  /** The Delete key on the active item. It acts only with a collapsed caret at the end of the filter text, where Delete has no text effect (001 switcher rule). */
  onItemDelete?(item: T): void;
  emptyText: string;
  noMatchText: string;
};

/** The 001 switcher rule: a literal substring match without regard to letter case. */
export const matches = (text: string, query: string) => text.toLowerCase().includes(query.toLowerCase());

export function SwitcherPopover<T>({ open, onOpenChange, trigger, children, tooltip, ...list }: SwitcherPopoverProps<T>) {
  return (
    <Popover open={open} onOpenChange={(next) => onOpenChange(next)}>
      <TextTooltip text={tooltip}>
        <PopoverTrigger render={trigger}>{children}</PopoverTrigger>
      </TextTooltip>
      {/* Plan D16 "Geometry": 380 DIPs wide, opened below the button and aligned to its end. 001 plan.md "Dialog sizes": at most 60% of the client height. */}
      <PopoverContent align="end" className="max-h-[min(60vh,calc(100vh-32px))] w-[min(380px,calc(100vw-32px))]">
        {open ? <SwitcherList {...list} /> : null}
      </PopoverContent>
    </Popover>
  );
}

function SwitcherList<T>({ rowHeight, itemHeight, headingHeight, filterLabel, listLabel, items, failure, itemKey, itemText, itemLabel = itemText, itemGroup, renderItem, itemDescribedBy, onEscape, onPick, footer, onItemDelete, emptyText, noMatchText }: Omit<SwitcherPopoverProps<T>, "open" | "onOpenChange" | "trigger" | "children" | "tooltip">) {
  const ids = { list: useId(), option: useId() };
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const shown = (items ?? []).filter((item) => matches(itemText(item), query));
  const footers: readonly Footer[] = footer === undefined ? [] : "label" in footer ? [footer] : footer;
  const count = shown.length + footers.length;
  const active = Math.min(activeIndex, Math.max(0, count - 1));
  const optionId = (index: number) => `${ids.option}-${index}`;
  // The group counts of the read. The filter never changes them.
  const totals = new Map<string, number>();
  if (itemGroup !== undefined) {
    for (const item of items ?? []) {
      const name = itemGroup(item);
      totals.set(name, (totals.get(name) ?? 0) + 1);
    }
  }
  // The rows: an option index, or a group heading. `groupAt` holds the group heading of each row, or null.
  const rows: (number | { heading: string })[] = [];
  const rowAt: number[] = [];
  const groupAt: (string | null)[] = [];
  // A virtual list holds only some options, so each option states its set as the full list gives it: its group run, else the options outside a group.
  const setSizes: number[] = [];
  const setAt: { set: number; pos: number }[] = [];
  let outside = -1;
  let group: string | undefined;
  for (let index = 0; index < count; index++) {
    const next = index < shown.length ? itemGroup?.(shown[index]!) : undefined;
    if (next !== undefined && next !== group) {
      rows.push({ heading: next });
      groupAt.push(next);
      setSizes.push(0);
    }
    if (next === undefined && outside < 0) outside = setSizes.push(0) - 1;
    const set = next === undefined ? outside : setSizes.length - 1;
    setAt.push({ set, pos: ++setSizes[set]! });
    group = next;
    rowAt.push(rows.length);
    rows.push(index);
    groupAt.push(next ?? null);
  }
  const rowOf = (index: number) => rowAt[index] ?? -1;
  const virtual = rows.length > VIRTUAL_MIN;
  const virtualizer = useVirtualizer({
    count: rows.length,
    enabled: virtual,
    getScrollElement: () => scroller.current,
    estimateSize: (at) => {
      const r = rows[at];
      return typeof r !== "number" ? headingHeight : r < shown.length ? (itemHeight ?? rowHeight) : rowHeight;
    },
    overscan: 8,
    useFlushSync: false,
    // The active option stays mounted, so `aria-activedescendant` names an element.
    rangeExtractor: (range) => {
      const indexes = defaultRangeExtractor(range);
      const at = rowOf(active);
      return at < 0 || indexes.includes(at) ? indexes : [...indexes, at].sort((a, b) => a - b);
    },
  });
  useRemeasure(virtualizer, `${rowHeight} ${itemHeight} ${headingHeight}`);

  function pick(index: number) {
    if (index < shown.length) onPick(shown[index]!);
    else footers[index - shown.length]?.onPick();
  }
  function onKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    // During an IME composition every key goes to the IME.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && onEscape?.() === true) {
      event.preventDefault();
      event.stopPropagation();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = Math.max(0, Math.min(count - 1, active + (event.key === "ArrowDown" ? 1 : -1)));
      setActiveIndex(next);
      if (virtual) virtualizer.scrollToIndex(rowOf(next));
    } else if (event.key === "Enter" && count > 0) {
      event.preventDefault();
      pick(active);
    } else if (event.key === "Delete" && onItemDelete !== undefined && active < shown.length) {
      const input = event.currentTarget;
      const end = input.value.length;
      if (input.selectionStart !== end || input.selectionEnd !== end) return;
      event.preventDefault();
      onItemDelete(shown[active]!);
    }
  }

  const row = (at: number, style?: CSSProperties) => {
    const r = rows[at]!;
    if (typeof r === "number") return option(r, style);
    // The group element carries the heading and the count as its name, so the heading row stays out of the accessibility tree.
    return (
      <div key={`heading:${r.heading}`} data-slot="list-heading" role="presentation" aria-hidden="true" className="flex items-center gap-2 px-2 text-muted-text" style={{ height: headingHeight, ...style }}>
        <span className="font-semibold text-text">{r.heading}</span>{" "}
        <span data-slot="list-count" className="num text-muted-text">
          {fmt.format(totals.get(r.heading) ?? 0)}
        </span>
      </div>
    );
  };
  const option = (index: number, style?: CSSProperties) => {
    const item = index < shown.length ? shown[index]! : null;
    const end = item === null ? footers[index - shown.length]! : null;
    return (
      <div
        key={end === null ? itemKey(item!) : `footer:${end.label}`}
        id={optionId(index)}
        role="option"
        aria-selected={index === active}
        aria-posinset={setAt[index]!.pos}
        aria-setsize={setSizes[setAt[index]!.set]}
        aria-label={end === null ? itemLabel(item!) : end.keys === undefined ? (end.note === undefined ? undefined : `${end.label}, ${end.note}`) : `${end.label} (${end.keys.text})`}
        aria-keyshortcuts={end === null ? (onItemDelete === undefined ? undefined : "Delete") : end.keys?.aria}
        aria-describedby={end === null ? itemDescribedBy?.(item!) : undefined}
        className={`list-row flex min-w-0 items-center gap-2 px-2 ${index === active ? "bg-hover-fill" : ""}`}
        style={end === null && itemHeight !== undefined ? { height: itemHeight, ...style } : style}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          setActiveIndex(index);
          pick(index);
        }}
      >
        {end !== null ? (
          <>
            {end.icon === undefined ? null : <HugeiconsIcon icon={end.icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0" />}
            {end.label}
            {end.note === undefined ? null : (
              <span data-slot="option-note" className="ml-auto pl-4 whitespace-nowrap text-muted-text">
                {end.note}
              </span>
            )}
            {end.keys === undefined ? null : (
              <span data-slot="option-key" aria-hidden="true" className="ml-auto pl-4 whitespace-nowrap text-muted-text">
                {end.keys.text}
              </span>
            )}
          </>
        ) : (
          renderItem(item!, index === active)
        )}
      </div>
    );
  };

  // Consecutive rows of one group go into one `group` element named "<heading>, <n>". A static group element keeps the absolute rows on the list's own box.
  const grouped = (shownRows: [number, CSSProperties | undefined][]) => {
    const out: ReactNode[] = [];
    let run: ReactNode[] = [];
    let runGroup: string | null = null;
    const flush = () => {
      if (run.length === 0) return;
      out.push(
        runGroup === null ? (
          <Fragment key={`rows:${out.length}`}>{run}</Fragment>
        ) : (
          <div key={`group:${runGroup}`} role="group" aria-label={`${runGroup}, ${fmt.format(totals.get(runGroup) ?? 0)}`}>
            {run}
          </div>
        ),
      );
      run = [];
    };
    for (const [at, style] of shownRows) {
      if ((groupAt[at] ?? null) !== runGroup) {
        flush();
        runGroup = groupAt[at] ?? null;
      }
      run.push(row(at, style));
    }
    flush();
    return out;
  };

  return (
    <div className="flex min-h-0 flex-col gap-2">
      {/* Base UI focuses the first tabbable element of the popup, so the filter field has the first focus. */}
      <div className="relative flex shrink-0 items-center">
        <HugeiconsIcon icon={Search01Icon} strokeWidth={2} aria-hidden="true" className="pointer-events-none absolute left-2 size-(--icon-size) text-muted-text" />
        <input
          role="combobox"
          aria-label={filterLabel}
          aria-expanded="true"
          aria-controls={ids.list}
          aria-autocomplete="list"
          spellCheck={false}
          autoComplete="off"
          aria-activedescendant={count === 0 ? undefined : optionId(active)}
          placeholder={filterLabel}
          className="h-(--h-button) w-full rounded-sm border border-control-border bg-surface pr-2 pl-8"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      {failure ?? (
        <>
          {items === null ? <p className="px-2 text-muted-text">{LOADING_TEXT}</p> : items.length === 0 ? <p className="px-2 text-muted-text">{emptyText}</p> : shown.length === 0 ? <p className="px-2 text-muted-text">{noMatchText}</p> : null}
          <div ref={scroller} id={ids.list} role="listbox" aria-label={listLabel} className="min-h-0 overflow-y-auto">
            {virtual ? (
              <div role="presentation" className="relative" style={{ height: virtualizer.getTotalSize() }}>
                {grouped(virtualizer.getVirtualItems().map((v) => [v.index, { position: "absolute", top: 0, left: 0, right: 0, transform: `translateY(${v.start}px)` }]))}
              </div>
            ) : (
              grouped(rows.map((_, at) => [at, undefined]))
            )}
          </div>
        </>
      )}
    </div>
  );
}
