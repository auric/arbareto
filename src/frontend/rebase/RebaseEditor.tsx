// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Alert02Icon, ArrangeIcon, Loading03Icon, RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
// Type-only imports keep zod out of the renderer bundle.
import type { RebaseRange, RebaseRowAction } from "../../contracts/envelope";
import { PUBLIC_REQUEST_BYTES } from "../../contracts/limits";
import { countsOf, MERGES_ACTIONS, nothingToChange } from "../../contracts/rebase-todo";
import type { createBridge } from "../bridge";
import { DockedPanel } from "../components/docked-panel";
import { RunningTooltip } from "../components/running-tooltip";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "../components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuShortcut } from "../components/ui/dropdown-menu";
import { KEYS, scopedAction } from "../keyboard/shortcuts";
import { Splitter } from "../layout/Splitter";
import { shortRef } from "../refs/ReferencesSidebar";
import { actionReason, createFields, editorReducer, fitsMerges, isFixed, listChanged, listEdited, openEditor, paneOf, reviewEditor, type EditorEvent, type EditorState } from "./editor-state";
import { ACTION_TEXTS, ACTIONS, TEXTS } from "./texts";
import { ACTION_ICONS, TodoList, type MenuRequest } from "./TodoList";

// Feature 023 spec FR-010 to FR-024, plan.md D3 and D12 "Editor", mockup boards M2 to M4.

/** The `reviewWorkbench` payload of the start (data-model §3). */
export type StartPayload = Extract<Parameters<ReturnType<typeof createBridge>["reviewWorkbench"]>[1], { action: "interactive-rebase" }>;

/** The `readRebaseRange` state. `refused` holds the shown text, such as a `RANGE_REFUSAL_TEXTS` value. */
export type RangeState = { kind: "loading" } | { kind: "refused"; text: string } | { kind: "ready"; range: RebaseRange };

export type RebaseEditorProps = {
  /** The short name of the current branch, and the selected commit. */
  branch: string;
  base: { oid: string; title: string };
  /** A range with the same digest keeps the list. A range with another digest never replaces a changed list: the editor then shows the stale banner. */
  state: RangeState;
  /** True from Start to the result. */
  running: boolean;
  /** True after a `STALE_REVIEW` `range-changed` result, until the next range. */
  stale: boolean;
  /** The text of a start that failed for another reason, or null. */
  failure: string | null;
  /** The workbench reason that blocks every mutation, or null. */
  blockedReason: string | null;
  /** True while a mutation runs. The reason then shows only in the tooltip and the accessible description. */
  operationRunning: boolean;
  /** `metrics(density, textScale).row`. */
  rowHeight: number;
  /** The `repositoryGeneration` of the start request. The editor needs it for the exact request size. */
  generation: number;
  /** The Windows text size factor. */
  textScale: number;
  /** Start is the confirmation (FR-022). */
  onStart(payload: StartPayload): void;
  /** True while the list has changes that an unmount loses, and false after the unmount. The dock asks before it replaces the panel. */
  onEdited(edited: boolean): void;
  /** Reads the range again. The user already confirmed the discard. */
  onReload(): void;
  /** Removes the panel. The user already confirmed the discard. */
  onClose(): void;
  /** The control that opened the panel. */
  opener?: Element | null;
};

/** DIPs at text size 1. Below `SIDE_BY_SIDE` the message pane moves under the list. */
const SIDE_BY_SIDE = 850;
const LIST_MIN = 560;
const PANE_MIN = 260;
/** Approved board M2: at 225% the rows take two lines at every width. */
const STACKED_SCALE = 2.25;

/** The UTF-8 bytes of the request that `bridge.ts` `send` encodes. The session and request IDs are UUIDs. */
function requestBytes(payload: StartPayload, generation: number): number {
  // JSON takes at most 6 bytes for a UTF-16 unit. Each row and each message key takes less than 200 bytes.
  const most = 1_000 + (payload.rows.length + payload.messages.length) * 200 + payload.messages.reduce((sum, { text }) => sum + text.length * 6, 0);
  if (most <= PUBLIC_REQUEST_BYTES) return most;
  const id = "0".repeat(36);
  return new TextEncoder().encode(JSON.stringify({ version: 1, sessionId: id, repositoryId: id, repositoryGeneration: generation, payload, requestId: id, operation: "reviewWorkbench" })).length;
}

type Confirm = { event: EditorEvent; rebuilds: boolean; then?: "close" | "reload" };

const reduce = (state: EditorState | null, event: EditorEvent | { type: "open"; range: RebaseRange }) => (event.type === "open" ? openEditor(event.range) : state === null ? null : editorReducer(state, event));

/** The docked todo editor. */
export function RebaseEditor({ branch, base, state, running, stale: staleRun, failure, blockedReason, operationRunning, rowHeight, generation, textScale, onStart, onEdited, onReload, onClose, opener }: RebaseEditorProps) {
  const read = state.kind === "ready" ? state.range : null;
  const [editor, dispatch] = useReducer(reduce, read, (range) => (range === null ? null : openEditor(range)));
  const moved = read !== null && editor !== null && read.digest !== editor.range.digest;
  if (read !== null && (editor === null || (moved && !listChanged(editor)))) dispatch({ type: "open", range: read });
  // A new range never replaces a changed list without the confirmation.
  const stale = staleRun || (moved && editor !== null && listChanged(editor));
  const s = state.kind === "ready" ? editor : null;

  const range = s?.range ?? null;
  const byId = useMemo(() => new Map(range?.commits.map((commit) => [commit.oid, commit])), [range]);
  const fieldsOf = useMemo(() => createFields(byId), [byId]);
  const fields = useMemo(() => (s === null ? [] : fieldsOf(s)), [fieldsOf, s?.rows, s?.drafts, s?.seen]);
  const remade = useMemo(() => new Set(fields.filter((f) => f.remade).map((f) => s!.rows[f.group.head]!.oid)), [fields]);
  // The digest leaves out `clean`, so the newest read of the same range gives it.
  const clean = read !== null && !moved ? read.clean : (range?.clean ?? true);
  const review = useMemo(() => (s === null ? null : reviewEditor(s, clean, fields, byId)), [s, clean, fields, byId]);

  const edited = editor !== null && listChanged(editor);
  const report = useRef(onEdited);
  report.current = onEdited;
  useLayoutEffect(() => {
    if (!edited) return;
    report.current(true);
    return () => report.current(false);
  }, [edited]);

  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  // The count makes a new element, so a repeated text is announced again.
  const [said, announce] = useReducer((last: { n: number; text: string }, text: string) => ({ n: last.n + 1, text }), { n: 0, text: "" });
  const [composing, setComposing] = useState(false);
  const [width, setWidth] = useState(0);
  const [paneWidth, setPaneWidth] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const fieldRef = useCallback((element: HTMLTextAreaElement) => {
    field.current = element;
    return () => {
      field.current = null;
      // A field that leaves during a composition sends no end event, and its focus would fall to the body.
      setComposing(false);
      if (document.activeElement === element) list.current?.focus();
    };
  }, []);
  const closeButton = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  // The `DockedPanel` rule for the opener.
  const [home] = useState(() => (opener ?? document.activeElement) as HTMLElement | null);
  const ids = { reasons: useId(), autosquash: useId(), autosquashNote: useId(), message: useId(), messageNote: useId(), confirmBody: useId() };

  const phase = state.kind;
  const mounted = useRef(false);
  useLayoutEffect(() => {
    const at = document.activeElement;
    // A later phase takes the focus only when the replaced content held it.
    if (!mounted.current || at === null || at === document.body || at === closeButton.current) (phase === "ready" ? list.current : closeButton.current)?.focus();
    mounted.current = true;
  }, [phase]);
  useEffect(() => {
    const element = main.current;
    if (element === null) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [phase]);

  const payload = useMemo<StartPayload | null>(
    () => (s === null || review === null ? null : { action: "interactive-rebase", base: s.range.base, digest: s.range.digest, rows: [...s.rows], messages: review.messages, rebaseMerges: s.rebaseMerges, confirmPublished: s.confirmPublished }),
    [s, review],
  );
  const ready = useMemo(() => {
    const reasons = review?.reasons ?? [];
    return reasons.length > 0 || payload === null || requestBytes(payload, generation) <= PUBLIC_REQUEST_BYTES ? reasons : [TEXTS.requestSize];
  }, [review, payload, generation]);
  const reasons = running
    ? [TEXTS.running]
    : stale
      ? [TEXTS.stale]
      : blockedReason !== null
        ? [blockedReason]
        : composing
          ? [TEXTS.composing]
          : ready;
  const quiet = running || (!stale && blockedReason !== null && operationRunning);

  function start() {
    if (payload !== null && reasons.length === 0) onStart(payload);
  }

  function ask(next: Confirm, from = document.activeElement) {
    returnTo.current = from instanceof HTMLElement ? from : null;
    setConfirm(next);
  }
  function apply({ event, then }: Confirm) {
    if (then === "close") return onClose();
    dispatch(event);
    if (then === "reload") onReload();
  }
  function requestClose() {
    // `DockedPanel` gives the focus to the opener after a close request, also when the panel stays.
    const at = document.activeElement;
    // A dialog that opens inside the Escape event gets the same event at `document` and closes again, so it opens in the next task.
    if (edited) setTimeout(() => ask({ event: { type: "reset" }, rebuilds: false, then: "close" }, at));
    else onClose();
  }
  const discard = (next: Confirm, needed: boolean) => (needed ? ask(next) : apply(next));

  const live = useRef({ s, byId, running, fields });
  live.current = { s, byId, running, fields };
  /** Runs a list change and gives one announcement. It tells when the change makes a typed message again. */
  const change = useCallback((s: EditorState, event: EditorEvent, text: string) => {
    const { byId, fields } = live.current;
    const known = new Set(fields.filter((f) => f.remade).map((f) => f.draft));
    const again = createFields(byId)(editorReducer(s, event)).some((f) => f.remade && !known.has(f.draft));
    dispatch(event);
    announce(again ? `${text} ${TEXTS.messageRemade}` : text);
  }, []);
  const setAction = useCallback((oid: string, action: RebaseRowAction) => {
    const { s, byId, running } = live.current;
    if (s === null || running) return;
    const index = s.rows.findIndex((row) => row.oid === oid);
    const reason = actionReason(s, index, action, byId);
    if (reason !== null) return announce(reason);
    change(s, { type: "action", oid, action }, TEXTS.changed(oid, action));
  }, []);
  const move = useCallback((from: number, to: number) => {
    const { s, running } = live.current;
    if (s === null || running) return;
    if (s.rebaseMerges) return announce(TEXTS.rebaseMergesNote);
    change(s, { type: "move", from, to }, TEXTS.moved(s.rows[from]!.oid, to + 1, s.rows.length));
  }, []);
  const focusRow = useCallback((oid: string) => dispatch({ type: "focus", oid }), []);
  const openMenu = useCallback((request: MenuRequest) => {
    const { s, byId, running } = live.current;
    if (s === null || running) return;
    if (isFixed(s.rebaseMerges, byId.get(request.oid)!)) return announce(TEXTS.mergeRow);
    setMenu(request);
  }, []);
  const enter = useCallback(() => field.current?.focus(), []);

  const stacked = textScale >= STACKED_SCALE || (width > 0 && width < SIDE_BY_SIDE * textScale);
  const paneMax = Math.max(PANE_MIN, width - LIST_MIN * textScale);
  const pane = Math.min(Math.max(paneWidth ?? width / 2.6, PANE_MIN), paneMax);
  const shown = s === null ? null : paneOf(s, fields, byId);
  const text = shown?.kind === "field" ? (s!.drafts.get(shown.field.draft) ?? shown.field.prefill) : "";
  const invalid = shown?.kind === "field" ? (review?.marks.get(shown.field.oid) ?? null) : null;
  const noOrder = range?.autosquashOrder === null;
  const autosquashOff = running || s?.rebaseMerges === true || noOrder;

  return (
    <>
      {/* The capture phase takes Ctrl+Enter before the panel, which has no own primary action here. */}
      <div
        className="contents"
        onKeyDownCapture={(event) => {
          if (scopedAction(event.nativeEvent, "panel") !== "primary") return;
          event.preventDefault();
          if (!event.repeat) start();
        }}
      >
        <DockedPanel title={TEXTS.title(branch, base.oid, base.title)} icon={ArrangeIcon} closeLabel={TEXTS.closePanel} opener={opener} closeReason={running ? TEXTS.running : null} onClose={requestClose}>
          {state.kind === "loading" ? (
            <p role="status" className="flex items-center gap-1.5">
              <HugeiconsIcon icon={Loading03Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0 animate-spin text-muted-text motion-reduce:animate-none" />
              {TEXTS.loading}
            </p>
          ) : null}
          {state.kind === "refused" ? (
            <p role="alert" className="flex items-start gap-1.5">
              <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0 text-warning" />
              {state.text}
            </p>
          ) : null}
          {s === null || range === null || shown === null ? null : (
            <>
              {!stale ? null : (
                <div role="alert" data-slot="rebase-stale" className="flex shrink-0 flex-wrap items-center gap-2 border border-divider bg-warning-fill px-3 py-1.5">
                  <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0 text-warning" />
                  <span className="min-w-0 flex-1">{TEXTS.stale}</span>
                  <Button variant="outline" className="h-(--h-button)" disabled={running} focusableWhenDisabled onClick={() => discard({ event: { type: "reset" }, rebuilds: true, then: "reload" }, listChanged(s))}>
                    <HugeiconsIcon icon={RefreshIcon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size)" />
                    {TEXTS.reload}
                  </Button>
                </div>
              )}
              <div data-slot="rebase-options" className="flex shrink-0 flex-wrap items-start gap-x-5 gap-y-1.5">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={s.autosquash}
                    aria-labelledby={ids.autosquash}
                    aria-describedby={ids.autosquashNote}
                    aria-disabled={autosquashOff || undefined}
                    onClick={() => autosquashOff || discard({ event: { type: "autosquash", on: !s.autosquash }, rebuilds: true }, listEdited(s))}
                    className={`relative h-5 w-10 shrink-0 rounded-full border ${s.autosquash ? "border-accent-role bg-accent-role" : "border-control-border bg-canvas"}`}
                  >
                    <span aria-hidden="true" className={`absolute top-[3px] size-3 rounded-full ${s.autosquash ? `left-[23px] ${autosquashOff ? "bg-muted-text" : "bg-surface"}` : "left-[3px] bg-muted-text"} forced-colors:bg-[CanvasText]`} />
                  </button>
                  <span id={ids.autosquash}>{TEXTS.autosquash}</span>
                  <span id={ids.autosquashNote} className="min-w-0 text-muted-text [overflow-wrap:anywhere]">
                    {s.rebaseMerges ? TEXTS.autosquashMerges : noOrder ? TEXTS.autosquashNone : `${TEXTS.autosquashNote} ${TEXTS.autosquashSource(range.autoSquash)}`}
                  </span>
                </div>
                {range.merges === 0 ? null : (
                  <Check
                    label={TEXTS.rebaseMerges}
                    note={TEXTS.rebaseMergesNote}
                    checked={s.rebaseMerges}
                    off={running}
                    onChange={(on) => discard({ event: { type: "rebaseMerges", on }, rebuilds: true }, on && listEdited(s) && !fitsMerges(s))}
                  />
                )}
              </div>
              <div
                ref={main}
                data-slot="rebase-main"
                data-stacked={stacked || undefined}
                className={`flex min-w-0 ${stacked ? "flex-col gap-2" : ""}`}
                // The list and the pane share this height. Only a very low dock scrolls the panel body.
                style={{ flex: `0 1 calc(var(--h-row) * ${stacked ? 18 : 11})`, minHeight: `calc(var(--h-row) * ${stacked ? 11 : 6})` }}
              >
                <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1">
                  <TodoList
                    rows={s.rows}
                    byId={byId}
                    active={s.active}
                    marks={review!.marks}
                    remade={remade}
                    rebaseMerges={s.rebaseMerges}
                    off={running}
                    rowHeight={rowHeight}
                    stacked={stacked}
                    listRef={list}
                    onFocusRow={focusRow}
                    onMove={move}
                    onAction={setAction}
                    onMenu={openMenu}
                    onEnter={enter}
                  />
                  <p className="shrink-0 text-muted-text">{s.rebaseMerges ? TEXTS.keyHintMerges : TEXTS.keyHint}</p>
                </div>
                {stacked ? null : <Splitter label={TEXTS.resizePane} orientation="vertical" value={pane} min={PANE_MIN} max={paneMax} reverse onChange={setPaneWidth} />}
                <div data-slot="rebase-message" className={`flex min-h-0 min-w-0 flex-col gap-1.5 overflow-y-auto p-1 ${stacked ? "flex-1" : "shrink-0"}`} style={stacked ? undefined : { width: pane }}>
                  {shown.kind === "text" ? (
                    <p className="[overflow-wrap:anywhere]">{shown.text}</p>
                  ) : (
                    <>
                      <label htmlFor={ids.message} className="font-semibold">
                        {shown.field.group.squash ? TEXTS.messageGroup : TEXTS.messageOf(shown.field.oid)}
                      </label>
                      <textarea
                        key={shown.field.draft}
                        id={ids.message}
                        ref={fieldRef}
                        value={text}
                        readOnly={running}
                        spellCheck={false}
                        aria-describedby={ids.messageNote}
                        aria-invalid={invalid !== null}
                        aria-keyshortcuts={KEYS.primary.aria}
                        className="min-h-[calc(var(--h-row)*3)] flex-1 resize-none rounded-sm border border-control-border bg-surface px-2 py-1.5 font-mono aria-invalid:border-2 aria-invalid:border-removed"
                        onChange={(event) => dispatch({ type: "message", draft: shown.field.draft, text: event.target.value, prefill: shown.field.prefill })}
                        onFocus={() => shown.field.remade && dispatch({ type: "opened", draft: shown.field.draft })}
                        onCompositionStart={() => setComposing(true)}
                        onCompositionEnd={() => setComposing(false)}
                        onKeyDown={(event) => {
                          if (event.key !== "Escape") return;
                          // Escape then ends the composition. The panel must not take it as Close.
                          if (event.nativeEvent.isComposing || composing) return event.stopPropagation();
                          event.preventDefault();
                          list.current?.focus();
                        }}
                      />
                      <p id={ids.messageNote} className="text-muted-text">
                        {invalid === null ? null : <span className="block text-removed">{invalid}</span>}
                        {shown.field.remade ? <span className="block text-warning">{TEXTS.messageRemade}</span> : null}
                        {TEXTS.messageNote}
                      </p>
                      {shown.source === null ? null : <p className="[overflow-wrap:anywhere]">{TEXTS.messageSource(shown.source.oid, shown.source.title)}</p>}
                    </>
                  )}
                </div>
              </div>
              <div data-slot="rebase-facts" className="flex shrink-0 flex-col gap-1.5 empty:hidden">
                {range.merges === 0 || s.rebaseMerges ? null : <Warning>{TEXTS.merges(range.merges)}</Warning>}
                {range.published.count === 0 ? null : <Warning>{TEXTS.published(range.published.count)}</Warning>}
                {range.forceNote === null ? null : <Warning>{TEXTS.forceNote(shortRef(range.forceNote.tracking))}</Warning>}
                {range.published.count === 0 ? null : <Check label={TEXTS.confirmPublished} checked={s.confirmPublished} off={running} onChange={(on) => dispatch({ type: "confirmPublished", on })} />}
                {range.otherBranches.length === 0 ? null : (
                  <p className="[overflow-wrap:anywhere] select-text">
                    {TEXTS.otherBranches}
                    <span className="font-mono">{range.otherBranches.map(shortRef).join(", ")}</span>.
                  </p>
                )}
              </div>
              {nothingToChange(s.rows, range.commits) ? null : (
                <p data-slot="rebase-summary" className="shrink-0 font-semibold">
                  {TEXTS.summary(branch, countsOf(s.rows))}
                </p>
              )}
              {failure === null ? null : (
                <p role="alert" className="shrink-0 text-removed [overflow-wrap:anywhere]">
                  {failure}
                </p>
              )}
            </>
          )}
          {/* The foot stays visible when a low dock scrolls the body. The offset is the body padding. */}
          <div data-slot="rebase-foot" className="sticky -bottom-3 z-10 -mx-3 mt-auto -mb-3 flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-divider bg-canvas px-3 py-2">
            {s === null ? null : (
              <>
                <div id={ids.reasons} data-slot="rebase-reasons" className={quiet ? "sr-only" : "mr-auto flex min-w-0 flex-1 flex-col text-muted-text"}>
                  {reasons.map((reason) => (
                    <span key={reason}>{reason}</span>
                  ))}
                </div>
                <Button variant="outline" className="h-(--h-button)" disabled={running || !listChanged(s)} focusableWhenDisabled onClick={() => ask({ event: { type: "reset" }, rebuilds: false })}>
                  {TEXTS.reset}
                </Button>
              </>
            )}
            <Button ref={closeButton} variant="outline" className="h-(--h-button)" disabled={running} focusableWhenDisabled onClick={requestClose}>
              {TEXTS.close}
            </Button>
            {s === null ? null : (
              <RunningTooltip reason={quiet ? reasons[0] : null}>
                <Button className="h-(--h-button)" disabled={reasons.length > 0} focusableWhenDisabled aria-keyshortcuts={KEYS.primary.aria} aria-describedby={reasons.length === 0 ? undefined : ids.reasons} onClick={start}>
                  {`${TEXTS.start} (${KEYS.primary.text})`}
                </Button>
              </RunningTooltip>
            )}
          </div>
          <p role="status" data-slot="rebase-live" className="sr-only">
            <span key={said.n}>{said.text}</span>
          </p>
        </DockedPanel>
      </div>
      {/* The menu and the dialog stay outside the panel tree, so their Escape never reaches the panel. */}
      {s === null || menu === null || !byId.has(menu.oid) ? null : <ActionPicker request={menu} state={s} reasonOf={(action) => actionReason(s, s.rows.findIndex((row) => row.oid === menu.oid), action, byId)} onPick={(action) => setAction(menu.oid, action)} onClose={() => setMenu(null)} finalFocus={() => list.current} />}
      {confirm === null ? null : (
        <Dialog open onOpenChange={(next) => void (next || setConfirm(null))}>
          <DialogContent role="alertdialog" aria-describedby={ids.confirmBody} showCloseButton={false} initialFocus={cancel} finalFocus={() => (returnTo.current?.isConnected ? returnTo.current : (list.current ?? false))} className="flex flex-col gap-2 sm:max-w-lg">
            <DialogTitle>{TEXTS.discardTitle}</DialogTitle>
            <p id={ids.confirmBody}>{confirm.rebuilds ? TEXTS.rebuildBody : TEXTS.discardBody}</p>
            <div className="flex justify-end gap-2">
              <Button
                className="danger-button h-(--h-button)"
                onClick={() => {
                  // The dialog gives the focus back last, after the panel is gone.
                  if (confirm.then === "close") returnTo.current = home;
                  setConfirm(null);
                  apply(confirm);
                }}
              >
                {TEXTS.discard}
              </Button>
              <Button ref={cancel} variant="outline" className="h-(--h-button)" onClick={() => setConfirm(null)}>
                {TEXTS.cancel}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function Warning({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-warning">
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden="true" className="mt-px size-(--icon-size) shrink-0" />
      {children}
    </p>
  );
}

/** An unavailable check box keeps the focus, so a start by Ctrl+Enter from it loses nothing. */
function Check({ label, note, checked, off, onChange }: { label: string; note?: string; checked: boolean; off: boolean; onChange(on: boolean): void }) {
  const id = useId();
  return (
    <div className="flex flex-col">
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={checked} aria-disabled={off || undefined} aria-describedby={note === undefined ? undefined : id} onChange={(event) => off || onChange(event.target.checked)} />
        {label}
      </label>
      {note === undefined ? null : (
        <span id={id} className="pl-[22px] text-muted-text">
          {note}
        </span>
      )}
    </div>
  );
}

type ActionPickerProps = {
  request: MenuRequest;
  state: EditorState;
  reasonOf(action: RebaseRowAction): string | null;
  onPick(action: RebaseRowAction): void;
  onClose(): void;
  finalFocus(): HTMLElement | null;
};

/** The action menu of a row (board M2, variant 3). `ActionMenu` has no description line and no top-level radio items. */
function ActionPicker({ request, state, reasonOf, onPick, onClose, finalFocus }: ActionPickerProps) {
  const base = useId();
  const current = state.rows.find((row) => row.oid === request.oid)!.action;
  const offered = state.rebaseMerges ? ACTIONS.filter((action) => MERGES_ACTIONS.has(action)) : ACTIONS;
  // Base UI focuses the popup when no trigger opens the menu (components/action-menu.tsx).
  const focusCurrent = useCallback((element: HTMLDivElement | null) => {
    if (request.byKey) element?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]')?.focus();
  }, [request]);
  return (
    <DropdownMenu open onOpenChange={(next) => void (next || onClose())}>
      <DropdownMenuContent {...(request.byKey ? { "data-instant": "" } : {})} ref={focusCurrent} aria-label={TEXTS.actionMenu(request.oid)} anchor={request.anchor} sideOffset={2} finalFocus={finalFocus} className="w-[440px] max-w-[calc(100vw-32px)]">
        <DropdownMenuRadioGroup value={current} onValueChange={(value) => onPick(value as RebaseRowAction)}>
          {offered.map((action) => {
            const { label, note, key } = ACTION_TEXTS[action];
            const reason = action === current ? null : reasonOf(action);
            return (
              <DropdownMenuRadioItem key={action} value={action} closeOnClick disabled={reason !== null} aria-label={label} aria-describedby={`${base}-${action}`} aria-keyshortcuts={key}>
                <HugeiconsIcon icon={ACTION_ICONS[action]} strokeWidth={2} aria-hidden="true" className="size-4" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span>{label}</span>
                  <span id={`${base}-${action}`} className="text-muted-text">
                    {reason ?? note}
                  </span>
                </span>
                <DropdownMenuShortcut aria-hidden="true" className="ml-auto pl-4 text-xs tracking-normal text-muted-text">
                  {key}
                </DropdownMenuShortcut>
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
