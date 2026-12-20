// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { HistoryIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { unknownReadText } from "../app/RepositoryStates";
import type { BridgeResponse } from "../bridge";
import { IconButton } from "../components/icon-button";
import { Button } from "../components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { REVIEW_PENDING } from "../history/commit-texts";
import { isObject } from "../lib/utils";
import { EARLIER_BUTTON, EARLIER_EMPTY, EARLIER_HEADING, EARLIER_PARTIAL, EARLIER_UNBORN, earlierExcluded, earlierFailed, earlierNoIdentity } from "./texts";

// Feature 020 spec FR-017 to FR-021, plan.md D8 and "UI states", data-model §3. Mockup board M2.

type Entry = { oid: string; text: string };
type Shown = { kind: "loading" } | { kind: "text"; text: string } | { kind: "list"; entries: Entry[]; partial: boolean; excluded: number };

/** Feature 004 FR-047: the summary line ends at the first LF. */
const summaryOf = (text: string) => {
  const end = text.indexOf("\n");
  return end < 0 ? text : text.slice(0, end);
};

// Contract Δ5 `ReadEarlierMessagesResult`. The renderer bundle holds no zod, so this check reads the fields that the picker uses.
function shownOf(response: BridgeResponse): Shown {
  if (response.state !== "succeeded") return { kind: "text", text: earlierFailed(response.code ?? response.state) };
  const r = response.result;
  const malformed: Shown = { kind: "text", text: unknownReadText(EARLIER_BUTTON) };
  if (!isObject(r) || typeof r.partial !== "boolean" || typeof r.excluded !== "number" || !Array.isArray(r.entries)) return malformed;
  if (r.state === "unborn") return { kind: "text", text: EARLIER_UNBORN };
  if (r.state === "noIdentity") return Array.isArray(r.keys) && typeof r.keys[0] === "string" ? { kind: "text", text: earlierNoIdentity(r.keys[0]) } : malformed;
  if (r.state !== "listed" || !r.entries.every((e) => isObject(e) && typeof e.oid === "string" && typeof e.text === "string")) return malformed;
  return { kind: "list", entries: r.entries as Entry[], partial: r.partial, excluded: r.excluded };
}

export type EarlierMessagesProps = {
  /** The unavailable reason, or null. The tooltip then names the button and the reason (plan.md D8 layout answers). */
  reason: string | null;
  /** One `readEarlierMessages` call. Each open reads again (data-model §3). */
  read(): Promise<BridgeResponse>;
  /** The data-model §5 insert rule. True: a confirmation opens and takes the focus. */
  onPick(text: string): boolean;
  /** The message editor. The picker returns the focus to it (plan.md D8 "Focus"). */
  field: RefObject<HTMLTextAreaElement | null>;
};

/** The Earlier messages icon button and its picker popover. The list is one Tab stop: the arrow keys move the active row, Enter picks it. */
export function EarlierMessages({ reason, read, onPick, field }: EarlierMessagesProps) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<Shown>({ kind: "loading" });
  const [active, setActive] = useState(0);
  const run = useRef(0);
  const handoff = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const base = useId();
  const entries = shown.kind === "list" ? shown.entries : [];
  const listed = entries.length > 0;

  useEffect(() => {
    if (open && listed) list.current?.focus();
  }, [open, listed]);

  function openChange(next: boolean) {
    if (next && reason !== null) return;
    setOpen(next);
    if (!next) return;
    handoff.current = false;
    const n = ++run.current;
    setShown({ kind: "loading" });
    setActive(0);
    void read().then((response) => {
      if (run.current === n) setShown(shownOf(response));
    });
  }

  function pick(entry: Entry) {
    handoff.current = onPick(entry.text);
    setOpen(false);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const last = entries.length - 1;
    const next = { ArrowDown: Math.min(active + 1, last), ArrowUp: Math.max(active - 1, 0), Home: 0, End: last }[event.key];
    if (next !== undefined) {
      event.preventDefault();
      setActive(next);
      document.getElementById(`${base}-${next}`)?.scrollIntoView?.({ block: "nearest" });
    } else if (event.key === "Enter" && entries[active] !== undefined) {
      event.preventDefault();
      pick(entries[active]);
    }
  }

  if (reason !== null) return <IconButton icon={HistoryIcon} label={EARLIER_BUTTON} note={reason} disabled focusableWhenDisabled />;
  const selected = entries[active];
  return (
    <Tooltip>
      <Popover open={open} onOpenChange={openChange}>
        <PopoverTrigger
          render={<TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label={EARLIER_BUTTON} style={{ width: "var(--h-row-button)", height: "var(--h-row-button)" }} />} />}
        >
          <HugeiconsIcon icon={HistoryIcon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size)" />
        </PopoverTrigger>
        <PopoverContent align="end" finalFocus={() => (handoff.current ? false : field.current)} className="max-h-(--available-height) w-[min(640px,calc(100vw-32px))] gap-2">
          <PopoverTitle className="font-semibold">{EARLIER_HEADING}</PopoverTitle>
          {shown.kind === "loading" ? <p role="status">{REVIEW_PENDING}</p> : null}
          {shown.kind === "text" ? <p role="status">{shown.text}</p> : null}
          {shown.kind === "list" && !listed ? <p role="status">{EARLIER_EMPTY}</p> : null}
          {listed ? (
            <div className="grid min-h-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2">
              <div
                ref={list}
                role="listbox"
                aria-label={EARLIER_HEADING}
                tabIndex={0}
                aria-activedescendant={`${base}-${active}`}
                onKeyDown={onKeyDown}
                className="max-h-[280px] overflow-y-auto rounded-sm border border-divider focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden"
              >
                {entries.map((entry, i) => (
                  <div
                    key={entry.oid}
                    id={`${base}-${i}`}
                    role="option"
                    aria-selected={i === active}
                    aria-describedby={i === active ? `${base}-preview` : undefined}
                    className={`cursor-default px-2 py-0.5 font-mono [overflow-wrap:anywhere] ${i === active ? "bg-accent text-accent-foreground" : ""}`}
                    onPointerMove={() => setActive(i)}
                    onClick={() => pick(entry)}
                  >
                    {summaryOf(entry.text)}
                  </div>
                ))}
              </div>
              {/* FR-018: the preview holds the full text of the active row. */}
              <pre id={`${base}-preview`} className="max-h-[280px] overflow-auto rounded-sm border border-divider bg-canvas px-2 py-1 font-mono whitespace-pre-wrap [overflow-wrap:anywhere] select-text">
                {selected?.text}
              </pre>
            </div>
          ) : null}
          {shown.kind === "list" && shown.partial ? <p>{EARLIER_PARTIAL}</p> : null}
          {shown.kind === "list" && shown.excluded > 0 ? <p>{earlierExcluded(shown.excluded)}</p> : null}
        </PopoverContent>
      </Popover>
      <TooltipContent>{EARLIER_BUTTON}</TooltipContent>
    </Tooltip>
  );
}
