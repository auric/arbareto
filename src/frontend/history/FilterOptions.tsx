// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { FilterHorizontalIcon } from "@hugeicons/core-free-icons";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { WarningIcon } from "../app/NoticeBand";
import { IconButton } from "../components/icon-button";
import { Button } from "../components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import type { SearchFields, SearchState } from "../state/history-view";
import { NAV } from "./nav-texts";

// Feature 019 plan.md D7 and D12, spec FR-030 to FR-036. A non-modal popover beside the 002 filter box.

type Field = keyof SearchFields;
const FIELDS: { key: Field; label: string; type: "text" | "date" }[] = [
  { key: "author", label: NAV.author, type: "text" },
  { key: "committer", label: NAV.committer, type: "text" },
  { key: "from", label: NAV.from, type: "date" },
  { key: "to", label: NAV.to, type: "date" },
];

/** Plan.md D12: the field under which a refusal of `search` shows, or null. `refused` gives its text. */
function refusalField(search: SearchState | null): Field | "dates" | "all" | null {
  if (search?.state !== "refused") return null;
  if (search.field !== undefined) return search.field;
  if (search.code === "UNSUPPORTED_FILTER_TEXT" && (search.reason === "date-range" || search.reason === "date-bounds")) return "from";
  // WSL_UNSUPPORTED applies to all fields: the note below the fields describes each field.
  if (search.code === "WSL_UNSUPPORTED") return "all";
  return search.code === "DATE_FILTER_UNSUPPORTED" ? "dates" : null;
}

export type FilterOptionsProps = {
  search: SearchState | null;
  /** The reason why the filter is unavailable, or null. */
  unavailable: string | null;
  /** The refusal text of the shown search (HistoryList). */
  refusal: ReactNode;
  onApply(fields: SearchFields): void;
};

/** The Filter options button and popover. Enter in a field or Apply starts the search. Clear empties the four fields. */
export function FilterOptions({ search, unavailable, refusal, onApply }: FilterOptionsProps) {
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState<SearchFields>({});
  // True from Apply until the search starts or the renderer refuses it.
  const [applied, setApplied] = useState(false);
  // The search at Apply. The store can start the new search after the first render.
  const appliedFrom = useRef<SearchState | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const ids = { title: useId(), refusal: useId(), field: useId() };
  const at = refusalField(search);

  // Plan.md D12: a refusal shows under its field. The date probe (contract Δ4) can refuse after the `accepted` event, so only a finished search closes the popover.
  useEffect(() => {
    if (!applied) return;
    if (search?.state === "finished") {
      setApplied(false);
      setOpen(false);
    } else if (search?.state === "refused" || search?.state === "failed") setApplied(false);
    else if (search !== appliedFrom.current && (search === null || search.state === "stopped")) setApplied(false);
  }, [applied, search]);

  function change(next: boolean) {
    if (next) setFields(search?.fields ?? {});
    setApplied(false);
    setOpen(next);
  }
  function apply() {
    appliedFrom.current = search;
    setApplied(true);
    onApply(fields);
  }

  const note = (key: Field | "dates" | "all") =>
    at === key ? (
      <p className="flex items-start gap-2">
        <WarningIcon />
        <span id={`${ids.refusal}-${key}`}>{refusal}</span>
      </p>
    ) : null;

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={change}>
      <IconButton ref={button} icon={FilterHorizontalIcon} label={NAV.filterOptions} aria-expanded={open} aria-haspopup="dialog" disabled={unavailable !== null} onClick={() => change(!open)} />
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner anchor={button} side="bottom" align="end" sideOffset={4} className="isolate z-50">
          <PopoverPrimitive.Popup
            data-slot="filter-options"
            aria-labelledby={ids.title}
            initialFocus={first}
            finalFocus={button}
            className="flex w-[min(300px,calc(100vw-32px))] flex-col gap-2 rounded-lg bg-popover p-3 text-xs text-popover-foreground ring-1 ring-control-border outline-hidden"
          >
            <PopoverPrimitive.Title id={ids.title} className="font-semibold">
              {NAV.filterOptions}
            </PopoverPrimitive.Title>
            {FIELDS.map(({ key, label, type }, index) => {
              const input = (
                <input
                  ref={index === 0 ? first : undefined}
                  id={`${ids.field}-${key}`}
                  type={type}
                  spellCheck={false}
                  autoComplete="off"
                  aria-invalid={at === key || undefined}
                  aria-describedby={at === key ? `${ids.refusal}-${key}` : at === "all" || (at === "dates" && type === "date") ? `${ids.refusal}-${at}` : undefined}
                  className="h-(--h-button) rounded-sm border border-control-border bg-surface px-2"
                  value={fields[key] ?? ""}
                  onChange={(event) => setFields((f) => ({ ...f, [key]: event.target.value }))}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.key !== "Enter") return;
                    event.preventDefault();
                    apply();
                  }}
                />
              );
              return (
                <div key={key} className="flex flex-col gap-1">
                  <label htmlFor={`${ids.field}-${key}`}>{label}</label>
                  {type === "text" ? (
                    <Tooltip>
                      <TooltipTrigger render={input} />
                      {/* Each label sits above its field, and the popover sits at the right end of the heading. */}
                      <TooltipContent side="left">{NAV.fieldTip}</TooltipContent>
                    </Tooltip>
                  ) : (
                    input
                  )}
                  {note(key)}
                </div>
              );
            })}
            {note("dates")}
            {note("all")}
            <div className="flex items-center justify-end gap-2">
              <Button variant="outline" onClick={() => setFields({})}>
                {NAV.clear}
              </Button>
              <Button onClick={apply}>{NAV.apply}</Button>
            </div>
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
