// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Archive02Icon, ArrowDown01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
// Type-only imports keep zod out of the renderer bundle.
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { z } from "zod";
import { useRemeasure } from "../layout/fonts";
import type { ReadStashesResult } from "../../contracts/envelope";
import { relativeDate } from "../blame/blame-time";
import { TERMINAL_STATES } from "../../contracts/errors";
import { unknownReadText } from "../app/RepositoryStates";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { LOCAL_DATE } from "../history/CommitDetails";
import { GROUP } from "./texts";

// Feature 015 spec FR-001, FR-002, FR-034, plan.md D10 "Stashes group", M5, M7, M9: the sidebar Stashes group.
// Plan.md D10 (T108): plain rows up to this count, as `ReferencesSidebar.tsx` does. TanStack Virtual takes larger lists.
const VIRTUAL_MIN = 200;
// The sidebar scroll element: the References scroller, or the constrained References section. Exactly one ancestor carries the mark.
const SCROLL_MARK = "[data-references-scroll]";

export type StashEntry = Extract<z.infer<typeof ReadStashesResult>, { entries: unknown }>["entries"][number];
/** The last `readStashes` result that the group shows (data-model §10), or the code of a failed read (`OUTPUT_LIMIT` gives its reason). Task T059 fills it (plan.md D3). */
export type StashList = { entries: StashEntry[]; complete: boolean } | { failure: string };
/** The three stash view IDs of the `readStashes` result (plan.md D5). */
export type StashViews = Extract<z.infer<typeof ReadStashesResult>, { entries: unknown }>["views"];

export type StashesGroupProps = {
  /** Null until the first `readStashes` result. */
  list: StashList | null;
  rowHeight: number;
  /** Selection follows focus. Task T058 docks the details of the entry. */
  onSelect?(entry: StashEntry): void;
  /** Shift+F10, the ContextMenu key, or a right click. Task T057 opens the row menu. */
  onMenu?(entry: StashEntry, anchor: Element, byKey: boolean): void;
  /** Delete. Task T057 starts the Drop review. */
  onDrop?(entry: StashEntry): void;
};

const absoluteDate = (seconds: number) => LOCAL_DATE.format(seconds * 1000);
/** Plan.md "Texts" N10, G-1 to G-3. `failure` is the `OUTPUT_LIMIT` reason, else the code, else the response state (`requests.ts` `onStashes`). */
// Contract §2 `Response.code` is optional, so a response state without a code is an unknown form (G-3). G-1 shows only a code or a reason.
const failureText = (failure: string) =>
  failure === "STASH_LISTING_BYTES" ? GROUP.listingBytes : failure === "HISTORY_PARENTS_PER_COMMIT" ? GROUP.parentsLimit : (TERMINAL_STATES as readonly string[]).includes(failure) ? unknownReadText("The stash list") : GROUP.readFailed(failure);

/** The row of an entry: the same OID at the same position, else the first row with the OID, else -1. */
export function rowOf(entries: StashEntry[], shown: { oid: string; position: number }): number {
  const exact = entries.findIndex((e) => e.oid === shown.oid && e.position === shown.position);
  return exact >= 0 ? exact : entries.findIndex((e) => e.oid === shown.oid);
}

/** The row of the selected entry: `rowOf`, else the old position within the list. */
function indexOf(entries: StashEntry[], active: { oid: string; position: number } | null): number {
  if (active === null) return 0;
  const same = rowOf(entries, active);
  return same >= 0 ? same : Math.min(active.position, Math.max(0, entries.length - 1));
}

export function StashesGroup({ list, rowHeight, onSelect, onMenu, onDrop }: StashesGroupProps) {
  const ids = { heading: useId(), row: useId() };
  const [expanded, setExpanded] = useState(true);
  // An OID can show more than once (data-model §2), so the selection keeps the OID and the position. A refresh can move the entry.
  const [active, setActive] = useState<{ oid: string; position: number } | null>(null);
  const entries = list !== null && "entries" in list ? list.entries : [];
  const at = indexOf(entries, active);
  const rowId = (index: number) => `${ids.row}-${index}`;
  const now = Date.now();
  const listbox = useRef<HTMLDivElement>(null);
  // The listbox offset inside the scroll element (TanStack Virtual `scrollMargin`).
  const [margin, setMargin] = useState(0);
  const virtual = expanded && entries.length > VIRTUAL_MIN;
  const scrollElement = () => listbox.current?.closest<HTMLElement>(SCROLL_MARK) ?? null;

  const virtualizer = useVirtualizer({
    count: entries.length,
    enabled: virtual,
    getScrollElement: scrollElement,
    scrollMargin: margin,
    estimateSize: () => rowHeight,
    getItemKey: (i) => entries[i]!.position,
    overscan: 8,
    // React 19 refuses a flushSync from a layout effect.
    useFlushSync: false,
    // `aria-activedescendant` must name a mounted option.
    rangeExtractor: (range) => {
      const shownRange = defaultRangeExtractor(range);
      return shownRange.includes(at) ? shownRange : [...shownRange, at].sort((a, b) => a - b);
    },
  });
  useRemeasure(virtualizer, rowHeight);

  function measure() {
    const element = scrollElement();
    if (element === null || listbox.current === null) return;
    const next = listbox.current.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop;
    if (next !== margin) setMargin(next);
  }
  // The groups above this list change height without a render of this group. Their resize moves the list inside the scroll element.
  // Those groups swap and mount their elements, so each render observes the current ones.
  useLayoutEffect(() => {
    if (!virtual) return;
    measure();
    const element = scrollElement();
    if (element === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    for (let node: Element | null = listbox.current; node !== null && node !== element; node = node.parentElement) for (let above = node.previousElementSibling; above !== null; above = above.previousElementSibling) observer.observe(above);
    return () => observer.disconnect();
  });

  function select(index: number) {
    const entry = entries[index];
    if (entry === undefined) return;
    setActive({ oid: entry.oid, position: entry.position });
    onSelect?.(entry);
  }
  // A key move scrolls the target row in at once, as `ReferencesSidebar.tsx` does.
  function selectByKey(index: number) {
    select(index);
    if (virtual) virtualizer.scrollToIndex(index);
  }
  function openMenu(index: number, byKey: boolean) {
    const anchor = document.getElementById(rowId(index));
    const entry = entries[index];
    if (anchor !== null && entry !== undefined) onMenu?.(entry, anchor, byKey);
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.ctrlKey || event.altKey || event.metaKey || event.nativeEvent.isComposing || entries.length === 0) return;
    // Windows sends Shift+F10 and the Menu key to the focused element.
    if ((event.key === "F10" && event.shiftKey) || event.key === "ContextMenu") {
      event.preventDefault();
      return openMenu(at, true);
    }
    if (event.shiftKey) return;
    // M5: Enter does nothing. The menu holds the actions.
    const moves: Record<string, () => void> = {
      ArrowDown: () => selectByKey(Math.min(entries.length - 1, at + 1)),
      ArrowUp: () => selectByKey(Math.max(0, at - 1)),
      Home: () => selectByKey(0),
      End: () => selectByKey(entries.length - 1),
      Delete: () => onDrop?.(entries[at]!),
    };
    const move = moves[event.key];
    if (move === undefined) return;
    event.preventDefault();
    move();
  }

  const rowView = (index: number, place?: CSSProperties) => {
    const entry = entries[index]!;
    const date = absoluteDate(entry.time);
    const name = GROUP.rowName(entry.selector, entry.message, entry.oid, date);
    return (
      // An OID can show more than once (data-model §2). The position is unique.
      <Tooltip key={entry.position}>
        <TooltipTrigger
          id={rowId(index)}
          render={
            <div
              role="option"
              aria-selected={index === at}
              aria-label={name}
              // A virtual list mounts a window of its options, so each option states its place in the whole list.
              aria-posinset={virtual ? index + 1 : undefined}
              aria-setsize={virtual ? entries.length : undefined}
              className={`list-row flex min-w-0 items-center gap-1 pr-2 pl-4 ${index === at ? "bg-hover-fill" : ""}`}
              style={{ height: rowHeight, ...place }}
              onClick={() => select(index)}
              onContextMenu={(event) => {
                event.preventDefault();
                select(index);
                openMenu(index, false);
              }}
            />
          }
        >
          <HugeiconsIcon icon={Archive02Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0 text-muted-text" />
          <span className="min-w-0 truncate font-mono">{entry.selector}</span>
          {/* The message comes first. With a larger text, a date without room wraps to the clipped second line. The tooltip and the option name hold it. */}
          <span className="flex h-(--leading-ui) min-w-[min(40%,var(--larger))] flex-1 flex-wrap content-start gap-x-1 overflow-hidden">
            <span className="min-w-0 flex-1 basis-[min(8em,var(--larger))] truncate">{entry.message}</span>
            <span className="shrink-0 text-muted-text">{relativeDate(entry.time, now)}</span>
          </span>
        </TooltipTrigger>
        <TooltipContent>
          <span className="block">{entry.message}</span>
          <span className="block font-mono">{entry.oid}</span>
          <span className="block">{date}</span>
        </TooltipContent>
      </Tooltip>
    );
  };

  const count = list === null || !("entries" in list) ? null : list.entries.length;
  return (
    <div data-slot="stashes-group" className="flex flex-col px-1">
      <button
        id={ids.heading}
        type="button"
        aria-expanded={expanded}
        aria-label={count === null ? GROUP.heading : `${GROUP.heading}, ${count}`}
        className="list-row flex min-w-0 items-center gap-1 bg-surface pr-2 pl-1 font-semibold"
        style={{ height: rowHeight }}
        onClick={() => setExpanded((x) => !x)}
      >
        <HugeiconsIcon icon={expanded ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0" />
        <span aria-hidden="true">{GROUP.heading}</span>
        {count === null ? null : (
          <span aria-hidden="true" className="num ml-auto shrink-0 font-normal text-muted-text">
            {count.toLocaleString("en-US")}
          </span>
        )}
      </button>
      {!expanded || list === null ? null : !("entries" in list) ? (
        <p role="alert" className="px-2">
          {failureText(list.failure)}
        </p>
      ) : entries.length === 0 ? (
        <p className="px-2 text-muted-text">{GROUP.empty}</p>
      ) : (
        <>
          <div ref={listbox} role="listbox" aria-labelledby={ids.heading} tabIndex={0} aria-activedescendant={rowId(at)} className="flex flex-col" onKeyDown={onKeyDown}>
            {virtual ? (
              <div role="presentation" className="relative" style={{ height: virtualizer.getTotalSize() }}>
                {virtualizer.getVirtualItems().map((item) => rowView(item.index, { position: "absolute", top: 0, left: 0, right: 0, transform: `translateY(${item.start - margin}px)` }))}
              </div>
            ) : (
              entries.map((_, index) => rowView(index))
            )}
          </div>
          {list.complete ? null : <p className="px-2 text-muted-text">{GROUP.limit}</p>}
        </>
      )}
    </div>
  );
}
