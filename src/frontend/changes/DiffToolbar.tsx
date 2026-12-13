// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { ArrowDown01Icon, FileViewIcon, PilcrowIcon, RotateLeft01Icon, TextFontIcon, UnfoldLessIcon, UnfoldMoreIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { createContext, useContext, useId, useState, type KeyboardEvent, type ReactNode } from "react";
import type { DiffView } from "../../contracts/diff-view";
import { DIFF_WHITESPACE, isDefaultView } from "../../contracts/diff-view-values";
import { DIFF_CONTEXT_DEFAULT, DIFF_CONTEXT_MAX } from "../../contracts/limits";
import { MENU_CONTENT } from "../app/RepositoryMenu";
import { Button } from "../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { DEFAULT_PREFERENCES, type DiffViewPreference } from "../state/preferences";

// Feature 016 plan.md D9 texts (approved 2026-12-11).
const COUNT = new Intl.NumberFormat("en-US");
export const VIEW_TEXT = {
  toolbar: "Diff view options",
  whitespace: "Whitespace",
  modes: { all: "Show all whitespace", eol: "Ignore whitespace at line end", change: "Ignore whitespace changes", "ignore-all": "Ignore all whitespace" } satisfies Record<DiffView["whitespace"], string>,
  fewer: "Fewer context lines",
  more: "More context lines",
  count: (n: number) => (n === 1 ? "1 context line" : `${COUNT.format(n)} context lines`),
  min: "0 context lines is the minimum.",
  max: `${COUNT.format(DIFF_CONTEXT_MAX)} context lines is the maximum.`,
  entire: "Show entire file",
  entireOn: "Entire file",
  words: "Word diff",
  wordsTip: "Show changed words in the line. Rows show no line numbers.",
  defaultView: "Default view",
  defaultTip: "Show all whitespace, 3 context lines, and no word diff.",
  defaultOn: "The default view is on.",
  empty: "No changes remain when whitespace is ignored.",
  block: "Hunk and line actions need the default view.",
  blockStage: "Stage hunk is unavailable.",
  blockUnstage: "Unstage hunk is unavailable.",
  removed: "removed:",
  added: "added:",
} as const;

/** Data-model §2: the stored view and its setter. Null: the mount has no toolbar. */
export const DiffViewContext = createContext<{ value: DiffViewPreference; set(next: DiffViewPreference): void } | null>(null);

/** Plan.md D5: the applied view of a shown result blocks hunk and line actions. An absent `view` is the default view. */
export const viewBlocks = (view: DiffView | undefined): boolean => view !== undefined && !isDefaultView(view);

const isDefaultPreference = (p: DiffViewPreference) => p.whitespace === "all" && p.context === DIFF_CONTEXT_DEFAULT && !p.entireFile && !p.words;

const SIZE = { height: "var(--h-row-button)" } as const;

type ItemProps = { index: number; active: number; onActive(index: number): void };
const roving = ({ index, active, onActive }: ItemProps) => ({ "data-toolbar-item": "", tabIndex: index === active ? 0 : -1, onFocus: () => onActive(index) });

function ToolButton({ icon, label, note, pressed, reason, onClick, item }: { icon: IconSvgElement; label: string; note?: string; pressed?: boolean; reason?: string | null; onClick(): void; item: ItemProps }) {
  const reasonId = useId();
  const blocked = reason !== undefined && reason !== null;
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={<Button variant="ghost" size="icon-sm" disabled={blocked} focusableWhenDisabled style={{ ...SIZE, width: "var(--h-row-button)" }} {...roving(item)} />}
          aria-label={label}
          aria-pressed={pressed}
          aria-describedby={blocked ? reasonId : undefined}
          onClick={() => !blocked && onClick()}
        >
          <HugeiconsIcon icon={icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size)" />
        </TooltipTrigger>
        <TooltipContent className="flex-col items-start">
          <span>{label}</span>
          {note === undefined ? null : <span>{note}</span>}
          {blocked ? <span>{reason}</span> : null}
        </TooltipContent>
      </Tooltip>
      {blocked ? (
        <span id={reasonId} hidden>
          {reason}
        </span>
      ) : null}
    </>
  );
}

/** Plan.md D5 and mockup board M2: the way out of a blocked hunk action. Unavailable with DEFAULT_VIEW_ON while the view is the default. */
export function DefaultViewButton({ item }: { item?: ItemProps }) {
  const context = useContext(DiffViewContext);
  const reasonId = useId();
  if (context === null) return null;
  const on = isDefaultPreference(context.value);
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={<Button variant="outline" size="sm" disabled={on} focusableWhenDisabled style={SIZE} {...(item === undefined ? {} : roving(item))} />}
          aria-describedby={on ? reasonId : undefined}
          onClick={() => !on && context.set(DEFAULT_PREFERENCES.diffView)}
        >
          <HugeiconsIcon icon={RotateLeft01Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size)" />
          {VIEW_TEXT.defaultView}
        </TooltipTrigger>
        <TooltipContent className="flex-col items-start">
          <span>{VIEW_TEXT.defaultTip}</span>
          {on ? <span>{VIEW_TEXT.defaultOn}</span> : null}
        </TooltipContent>
      </Tooltip>
      {on ? (
        <span id={reasonId} hidden>
          {VIEW_TEXT.defaultOn}
        </span>
      ) : null}
    </>
  );
}

const Separator = () => <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-divider" />;

/** Plan.md D4: the view options in the diff header. One Tab stop with roving focus. Without a `DiffViewContext`, it renders nothing. */
export function DiffToolbar() {
  const context = useContext(DiffViewContext);
  const [active, setActive] = useState(0);
  if (context === null) return null;
  const { value, set } = context;
  const item = (index: number): ItemProps => ({ index, active, onActive: setActive });
  // Mockup answer 2: Fewer or More while Entire file is on turns Entire file off, and the stored count steps by 1.
  const step = (by: 1 | -1) => set({ ...value, entireFile: false, context: Math.min(DIFF_CONTEXT_MAX, Math.max(0, value.context + by)) });
  const mode = VIEW_TEXT.modes[value.whitespace];
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, (i: number, n: number) => number> = { ArrowRight: (i, n) => (i + 1) % n, ArrowLeft: (i, n) => (i - 1 + n) % n, Home: () => 0, End: (_, n) => n - 1 };
    const move = keys[event.key];
    if (move === undefined) return;
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-toolbar-item]")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    items[move(at, items.length)]?.focus();
  };
  return (
    <div role="toolbar" aria-label={VIEW_TEXT.toolbar} data-slot="diff-toolbar" className="flex shrink-0 items-center gap-1 border-b border-divider px-2" onKeyDown={onKeyDown}>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger
            render={<DropdownMenuTrigger render={<Button variant={value.whitespace === "all" ? "ghost" : "outline"} size="sm" style={SIZE} className="gap-1 px-1" {...roving(item(0))} />} />}
            aria-label={value.whitespace === "all" ? VIEW_TEXT.whitespace : `${VIEW_TEXT.whitespace}: ${mode}`}
          >
            <HugeiconsIcon icon={PilcrowIcon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size)" />
            {value.whitespace === "all" ? null : <span className="truncate">{mode}</span>}
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden="true" className="size-3" />
          </TooltipTrigger>
          <TooltipContent>{`${VIEW_TEXT.whitespace}: ${mode}`}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent className={MENU_CONTENT} aria-label={VIEW_TEXT.whitespace}>
          <DropdownMenuRadioGroup value={value.whitespace} onValueChange={(next) => set({ ...value, whitespace: next as DiffView["whitespace"] })}>
            {DIFF_WHITESPACE.map((w) => (
              <DropdownMenuRadioItem key={w} value={w}>
                {VIEW_TEXT.modes[w]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Separator />
      <ToolButton icon={UnfoldLessIcon} label={VIEW_TEXT.fewer} reason={!value.entireFile && value.context === 0 ? VIEW_TEXT.min : null} onClick={() => step(-1)} item={item(1)} />
      <span data-slot="context-count" className="num shrink-0 px-1 text-muted-text">
        {value.entireFile ? VIEW_TEXT.entireOn : VIEW_TEXT.count(value.context)}
      </span>
      <ToolButton icon={UnfoldMoreIcon} label={VIEW_TEXT.more} reason={!value.entireFile && value.context === DIFF_CONTEXT_MAX ? VIEW_TEXT.max : null} onClick={() => step(1)} item={item(2)} />
      <Separator />
      <ToolButton icon={FileViewIcon} label={VIEW_TEXT.entire} pressed={value.entireFile} onClick={() => set({ ...value, entireFile: !value.entireFile })} item={item(3)} />
      <ToolButton icon={TextFontIcon} label={VIEW_TEXT.words} note={VIEW_TEXT.wordsTip} pressed={value.words} onClick={() => set({ ...value, words: !value.words })} item={item(4)} />
      <Separator />
      <DefaultViewButton item={item(5)} />
    </div>
  );
}

/** Mockup board M3: WS_EMPTY under a whitespace mode. The caller keeps the 005 rename or mode statement above it. */
export function WhitespaceOnly(): ReactNode {
  return (
    <p role="status" className="p-2 text-muted-text">
      {VIEW_TEXT.empty}
    </p>
  );
}
