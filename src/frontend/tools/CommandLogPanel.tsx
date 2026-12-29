// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 T022: the Git command log panel (spec FR-004 to FR-007, plan.md D3 and D4, plan.md "Texts" "Command log").

import { memo, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { CommandRecord } from "../../contracts/command-log";
import type { createBridge } from "../bridge";
import { useCopy } from "../app/RepositoryStates";
import { DockedPanel } from "../components/docked-panel";
import { Button } from "../components/ui/button";
import { textWidth } from "../layout/fonts";
import type { Clock } from "../state/requests";

// Contract Δ3 `SAVE_TEXT_FILE_BYTES` and `SAVE_TEXT_FILE_NAME`. `contracts/command-log.ts` loads zod, so the renderer keeps its own copy. The DOM test pins both.
export const SAVE_TEXT_BYTES = 8 * 1024 * 1024;
export const SAVE_TEXT_NAME = "git-command-log.txt";
// Plan.md D4: the panel reads every 1 s while it is open.
const POLL_MS = 1_000;

const count = new Intl.NumberFormat("en-US");
const TEXTS = {
  title: "Git command log",
  columns: ["Time", "Repository", "Command", "Exit code", "End", "Duration"],
  ends: { running: "Running", exited: "Exited", canceled: "Canceled", deadline: "Deadline", stopped: "Stopped", jobClosed: "Job closed", notStarted: "Not started", unknown: "Unknown" } satisfies Record<CommandRecord["end"], string>,
  duration: (n: number) => `${count.format(n)} ms`,
  copy: "Copy",
  copyAll: "Copy all",
  saveAs: "Save as…",
  clear: "Clear",
  close: "Close",
  empty: "No Git commands ran in this session.",
  note: "Arbareto removes user names and passwords from URLs. It cannot find every secret. Check the text before you share it. The quoting follows Windows rules.",
  moreCharacters: (n: number) => `… ${count.format(n)} more characters`,
  moreArguments: (n: number) => `… ${count.format(n)} more arguments`,
  saved: (path: string) => `Saved the Git command log to ${path}.`,
  saveFailed: (code: number) => `Arbareto could not save the file. Windows error ${code}.`,
  // Gap: no plan text for a failure without a Windows error code. The first sentence of "Save failed" stays true.
  saveFailedBare: "Arbareto could not save the file.",
  tooLarge: "Arbareto could not save the file. The text is larger than 8 MiB.",
  cut: (n: number) => (n === 1 ? "… 1 older record is not included." : `… ${count.format(n)} older records are not included.`),
};

// Plan.md D3: U+0000 to U+001F, U+007F, and U+0080 to U+009F.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const NEEDS_QUOTES = /[ \t"']/;
const escapeControls = (value: string) => value.replace(CONTROL, (c) => `\\u{${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}}`);

/** Plan.md D3: one argument. Quotes follow `CommandLineToArgvW`: each `"` doubles, and a backslash run before a `"` doubles. */
function argument(raw: string, hidden: number): string {
  const value = escapeControls(raw) + (hidden > 0 ? TEXTS.moreCharacters(hidden) : "");
  if (raw !== "" && hidden === 0 && !NEEDS_QUOTES.test(raw)) return value;
  return `"${value.replace(/(\\*)"/g, '$1$1""').replace(/(\\+)$/, "$1$1")}"`;
}

/** Plan.md D3: the command as one line. */
export function commandLine(r: CommandRecord): string {
  const program = (r.script === null ? "git" : `script ${r.script}`) + (r.wslDistro === null ? "" : ` (WSL ${r.wslDistro})`);
  const parts = [program, ...r.arguments.map((a, i) => argument(a, r.hiddenCharacters[i] ?? 0))];
  if (r.hiddenArguments > 0) parts.push(TEXTS.moreArguments(r.hiddenArguments));
  return parts.join(" ");
}

const TIME = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" });
/** The shown cells of one row. Copy, Copy all, and Save as… join them with tabs, so the copied text equals the shown text (FR-006). */
const cellsOf = (r: CommandRecord) => [TIME.format(r.startedAt), r.repository ?? "", commandLine(r), r.exitCode === null ? "" : String(r.exitCode), TEXTS.ends[r.end], r.durationMs === null ? "" : TEXTS.duration(r.durationMs)];
const rowText = (r: CommandRecord) => cellsOf(r).join("\t");

// One grid for the head and the rows. The command takes the rest and wraps, so no text is cut.
const GRID = { gridTemplateColumns: `${textWidth(96, 14)} minmax(0, 14rem) minmax(0, 1fr) ${textWidth(80, 10)} ${textWidth(96, 14)} ${textWidth(96, 14)}` };

type Log = { rows: CommandRecord[]; first: number; last: number; cut: boolean };
type ReadResult = { records: CommandRecord[]; cut: boolean; firstSequence: number; lastSequence: number };

/** Plan.md D4: `after` is the lowest running sequence minus 1, else the last sequence. */
function afterOf(log: Log | null): number {
  if (log === null) return 0;
  let low = Infinity;
  for (const r of log.rows) if (r.end === "running" && r.sequence < low) low = r.sequence;
  return low === Infinity ? log.last : low - 1;
}

/** Replaces rows by sequence and drops rows that left the ring. Rows stay newest first. */
function merge(log: Log | null, result: ReadResult): Log {
  const bySequence = new Map<number, CommandRecord>();
  for (const r of log?.rows ?? []) if (r.sequence >= result.firstSequence) bySequence.set(r.sequence, r);
  // A row that has ended does not change, so it keeps its object and its memoized render.
  for (const r of result.records) {
    const shown = bySequence.get(r.sequence);
    if (shown === undefined || shown.end === "running") bySequence.set(r.sequence, r);
  }
  const rows = [...bySequence.values()].sort((a, b) => b.sequence - a.sequence);
  return { rows, first: result.firstSequence, last: result.lastSequence, cut: (log?.cut ?? false) || result.cut };
}

/**
 * Plan.md D4 `{n}` (note 2026-12-12): the ring holds `first` to `last` without gaps, so each sequence in it without a row is a record that the text leaves out.
 * It equals the D4 count when the cut read overlaps no shown row. A shown row that the cut read did not return counts as included.
 */
const missingOf = (log: Log | null) => (log === null || !log.cut ? 0 : Math.max(0, log.last - log.first + 1 - log.rows.length));

export type CommandLogPanelProps = {
  bridge: Pick<ReturnType<typeof createBridge>, "readCommandLog" | "clearCommandLog" | "saveTextFile">;
  clock: Clock;
  opener?: Element | null;
  onClose(): void;
};

export function CommandLogPanel({ bridge, clock, opener, onClose }: CommandLogPanelProps) {
  const cutId = useId();
  const copy = useCopy();
  const [log, setLog] = useState<Log | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const latest = useRef(log);
  latest.current = log;
  // A Clear makes earlier reads stale. `busy` keeps one read in flight.
  const sync = useRef({ generation: 0, busy: false, clearing: false });

  useEffect(() => {
    let alive = true;
    const read = () => {
      const s = sync.current;
      if (s.busy || s.clearing) return;
      s.busy = true;
      const generation = s.generation;
      void bridge
        .readCommandLog({ after: afterOf(latest.current) })
        .then((response) => {
          // Gap: plan.md "Texts" has no text for a failed read. The panel keeps its rows.
          if (!alive || generation !== s.generation || response.state !== "succeeded") return;
          const next = merge(latest.current, response.result as ReadResult);
          latest.current = next;
          setLog(next);
        })
        .finally(() => void (s.busy = false));
    };
    read();
    const id = clock.setInterval(read, POLL_MS);
    return () => {
      alive = false;
      clock.clearInterval(id);
    };
  }, [bridge, clock]);

  const rows = log?.rows ?? [];
  const missing = missingOf(log);
  const cutLine = missing > 0 ? TEXTS.cut(missing) : null;
  const shown = rows.find((r) => r.sequence === active) ?? null;
  const focusSequence = shown?.sequence ?? rows[0]?.sequence ?? null;
  const allText = () => [...rows.map(rowText), ...(cutLine === null ? [] : [cutLine])].join("\n");
  const nothing = rows.length === 0 && cutLine === null;

  // The row focus handler sets `active`, so the selection follows the focus.
  const focusRow = (sequence: number) => listRef.current?.querySelector<HTMLElement>(`[data-sequence="${sequence}"]`)?.focus();
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = rows.findIndex((r) => r.sequence === focusSequence);
    if (index < 0) return;
    const plain = !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey;
    // The listbox itself holds the focus only after Clear. No row is selected, so a move key enters the first row and no key copies.
    if (event.target === listRef.current) {
      if (plain && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        focusRow(rows[0]!.sequence);
      }
      return;
    }
    const step = (to: number) => {
      event.preventDefault();
      focusRow(rows[Math.max(0, Math.min(rows.length - 1, to))]!.sequence);
    };
    if (plain && event.key === "ArrowDown") step(index + 1);
    else if (plain && event.key === "ArrowUp") step(index - 1);
    else if (plain && event.key === "Home") step(0);
    else if (plain && event.key === "End") step(rows.length - 1);
    else if ((plain && event.key === "Enter") || (event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey && event.key.toLowerCase() === "c")) {
      event.preventDefault();
      copy(rowText(rows[index]!));
    }
  };

  const save = () => {
    const text = allText();
    // Plan.md D4: count the exact UTF-8 bytes. Above the bound, nothing goes to the shell.
    if (new TextEncoder().encode(text).length > SAVE_TEXT_BYTES) return setMessage(TEXTS.tooLarge);
    setMessage(null);
    setSaving(true);
    void bridge
      .saveTextFile({ text, suggestedName: SAVE_TEXT_NAME })
      .then((response) => {
        const r = response.result as { result?: string; path?: string; code?: number | null } | undefined;
        if (response.state === "succeeded" && r?.result === "saved" && typeof r.path === "string") setMessage(TEXTS.saved(r.path));
        else if (response.state === "canceled" || (response.state === "succeeded" && r?.result === "canceled")) setMessage(null);
        else setMessage(response.state === "succeeded" && typeof r?.code === "number" ? TEXTS.saveFailed(r.code) : TEXTS.saveFailedBare);
      })
      .finally(() => setSaving(false));
  };
  const clear = () => {
    const s = sync.current;
    s.generation++;
    s.clearing = true;
    void bridge
      .clearCommandLog()
      .then((response) => {
        if (response.state !== "succeeded") return;
        s.generation++;
        // 018 plan.md D4 note 2026-12-15: the empty panel disables Clear and drops every row. Chromium then moves the focus to `body`, out of reach of Escape.
        const focus = document.activeElement;
        if (focus !== null && (actionsRef.current?.contains(focus) || listRef.current?.contains(focus))) listRef.current?.focus();
        // The ring is empty, and the counter stays: the next record gets `last + 1`.
        const last = latest.current?.last ?? 0;
        const next: Log = { rows: [], first: last + 1, last, cut: false };
        latest.current = next;
        setLog(next);
        setActive(null);
      })
      .finally(() => void (s.clearing = false));
  };

  const actions = (
    <div ref={actionsRef} className="contents">
      <Button variant="outline" size="sm" disabled={shown === null} onClick={() => shown !== null && copy(rowText(shown))}>
        {TEXTS.copy}
      </Button>
      <Button variant="outline" size="sm" disabled={nothing} onClick={() => copy(allText())}>
        {TEXTS.copyAll}
      </Button>
      <Button variant="outline" size="sm" disabled={nothing || saving} onClick={save}>
        {TEXTS.saveAs}
      </Button>
      <Button variant="outline" size="sm" disabled={nothing} onClick={clear}>
        {TEXTS.clear}
      </Button>
    </div>
  );

  return (
    <DockedPanel title={TEXTS.title} closeLabel={TEXTS.close} actions={actions} opener={opener} onClose={onClose}>
      <div className="grid shrink-0 gap-2 [overflow-wrap:anywhere] border-b border-divider px-2 font-semibold text-muted-text" style={GRID}>
        {TEXTS.columns.map((c) => (
          <span key={c}>{c}</span>
        ))}
      </div>
      {log !== null && nothing ? <p className="shrink-0">{TEXTS.empty}</p> : null}
      {/* The rows scroll here, so the save outcome and the note below stay visible. */}
      <div className="min-h-0 flex-1 overflow-auto">
        <div ref={listRef} role="listbox" tabIndex={-1} aria-label={TEXTS.title} aria-describedby={cutLine === null ? undefined : cutId} onKeyDown={onKeyDown}>
          {rows.map((r) => (
            <Row key={r.sequence} record={r} selected={r.sequence === shown?.sequence} tabStop={r.sequence === focusSequence} onPick={setActive} />
          ))}
        </div>
        {cutLine === null ? null : (
          <p id={cutId} className="px-2 text-muted-text">
            {cutLine}
          </p>
        )}
      </div>
      <p role="status" className="shrink-0 empty:hidden">
        {message}
      </p>
      <p className="shrink-0 text-muted-text">{TEXTS.note}</p>
    </DockedPanel>
  );
}

type RowProps = { record: CommandRecord; selected: boolean; tabStop: boolean; onPick(sequence: number): void };

const Row = memo(function Row({ record, selected, tabStop, onPick }: RowProps) {
  const cells = cellsOf(record);
  return (
    <div
      role="option"
      data-sequence={record.sequence}
      aria-selected={selected}
      tabIndex={tabStop ? 0 : -1}
      className="list-row grid items-start gap-2 px-2 [overflow-wrap:anywhere] select-text"
      style={GRID}
      onFocus={() => onPick(record.sequence)}
      onClick={(event) => event.currentTarget.focus()}
    >
      <span className="num">{cells[0]}</span>
      <span>{cells[1]}</span>
      <span className="font-mono whitespace-pre-wrap">{cells[2]}</span>
      <span className="num">{cells[3]}</span>
      <span>{cells[4]}</span>
      <span className="num">{cells[5]}</span>
    </div>
  );
});
