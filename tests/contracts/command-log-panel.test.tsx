// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 T021: the Git command log panel (spec FR-004 to FR-007, plan.md D3 and D4, plan.md "Texts").
// The tests drive the Workbench through View > Git command log. The bridge double answers `readCommandLog`, `clearCommandLog`, and `saveTextFile`.
// The panel takes its timers from the Workbench `clock` prop. The test clock fires the 1 s interval by hand (user decision 2026-12-11).
// The 001 change poll (`requests.ts` POLL_MS) also takes a 1,000 ms interval of that clock, so the interval counts are relative to the count at mount.
// The tests pin no `after` value of the poll reads.
// Texts T1 and T2 and the D4 notes: approved by the user 2026-12-12 (text pack 3, section 3).
// Control mutation (for T022): keep the poll interval after Close. The "only while open" case turns red.
// Control mutation (T1): count `text.length` in place of the UTF-8 bytes. The 8 MiB case sends and turns red.
// Control mutation (T2): show the cut line only for the read that has `cut: true`. The "stays after an uncut read" case turns red.
// Control mutation (Clear focus): remove the focus move in `clear`. The "focus to the empty list" case turns red.
// Control mutation (Clear focus on an action): test only Clear and the list in `clear`. The Copy, Copy all, and Save as… cases turn red.
// Control mutation (focused listbox): remove the listbox branch of `onKeyDown`. The "ArrowDown on the focused list" case turns red.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { SAVE_TEXT_FILE_BYTES, SAVE_TEXT_FILE_NAME } from "../../src/contracts/command-log";
import type { Clock } from "../../src/frontend/state/requests";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { button, click, createWorld, expectChromiumFocus, itemLabel, mountWorkbench, press, settle, succeeded, text, unmountAll, type World } from "./sync-fake";

printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/tools/CommandLogPanel.tsx", import.meta.dir);
registerDom();
// T064: the panel builds its time format at import. A fixed 12-hour default locale makes the locale format differ from HH:MM:SS on every PC.
const NativeFormat = Intl.DateTimeFormat;
Intl.DateTimeFormat = class extends NativeFormat {
  constructor(locale?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    super(locale ?? "en-US", options);
  }
} as typeof Intl.DateTimeFormat;
const workbench = await import("../../src/frontend/app/Workbench");
const logPanel = await import("../../src/frontend/tools/CommandLogPanel");
Intl.DateTimeFormat = NativeFormat;

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());

const original = Object.getOwnPropertyDescriptor(globalThis.navigator, "clipboard");
let copied: string[] = [];
beforeEach(() => {
  copied = [];
  scripted = [];
  Object.defineProperty(globalThis.navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => void copied.push(value) } });
});
afterEach(async () => {
  await unmountAll();
  if (original) Object.defineProperty(globalThis.navigator, "clipboard", original);
  else delete (globalThis.navigator as { clipboard?: unknown }).clipboard;
});

// ---- Records (data-model §1) ----

type LogRecord = {
  sequence: number;
  startedAt: number;
  repository: string | null;
  wslDistro: string | null;
  script: "matchingProbe" | "submoduleWork" | "grepProbe" | null;
  arguments: string[];
  hiddenArguments: number;
  hiddenCharacters: number[];
  policy: string;
  end: string;
  exitCode: number | null;
  durationMs: number | null;
};
const record = (sequence: number, args: string[], fields: Partial<LogRecord> = {}): LogRecord => ({
  sequence,
  startedAt: 1_765_000_000_000 + sequence * 1_000,
  repository: "C:\\work\\repo",
  wslDistro: null,
  script: null,
  arguments: args,
  hiddenArguments: 0,
  hiddenCharacters: args.map(() => 0),
  policy: "read",
  end: "exited",
  exitCode: 0,
  durationMs: 12,
  ...fields,
});
// A `readCommandLog` result: the records above `after`, newest first (contract Δ1).
function logResult(records: LogRecord[], after: number, firstSequence = records.length === 0 ? 1 : Math.min(...records.map((r) => r.sequence))) {
  const lastSequence = records.reduce((n, r) => Math.max(n, r.sequence), firstSequence - 1);
  return succeeded({ records: records.filter((r) => r.sequence > after).sort((a, b) => b.sequence - a.sequence), cut: false, firstSequence, lastSequence });
}
// A cut result (contract Δ1): the ring holds `firstSequence` to `lastSequence`, and only `kept` (newest first) fit.
const cutResult = (kept: LogRecord[], firstSequence: number, lastSequence: number) => succeeded({ records: [...kept].sort((a, b) => b.sequence - a.sequence), cut: true, firstSequence, lastSequence });

// ---- The test clock ----

type Interval = { run: () => void; ms: number };
function manualClock() {
  const intervals = new Map<number, Interval>();
  let next = 1;
  const clock: Clock = {
    setInterval: (run, ms) => (intervals.set(next, { run, ms }), next++),
    clearInterval: (id) => void intervals.delete(id as number),
    setTimeout: (run, ms) => setTimeout(run, ms),
    clearTimeout: (id) => clearTimeout(id as number),
  };
  return {
    clock,
    /** The live intervals of `ms`. */
    live: (ms: number) => [...intervals.values()].filter((i) => i.ms === ms),
    /** Runs each live interval of `ms` once. */
    async fire(ms: number) {
      await act(async () => {
        for (const i of [...intervals.values()].filter((i) => i.ms === ms)) i.run();
      });
      await settle();
    },
  };
}

// ---- Panel helpers ----

let records: LogRecord[] = [];
// Answers the next reads in order, then falls back to `records`.
let scripted: ((after: number) => unknown)[] = [];
function world(): World {
  return createWorld({
    answers: {
      readCommandLog: (args) => {
        const after = (args[0] as { after: number }).after;
        return (scripted.shift() ?? ((a: number) => logResult(records, a)))(after);
      },
      clearCommandLog: () => ((records = []), succeeded({ cleared: true })),
    },
  });
}

async function mount() {
  const time = manualClock();
  const double = await mountWorkbench(workbench, world(), workbench.HistoryViewMount, { clock: time.clock });
  return { double, time };
}

function menuItem(label: string): HTMLElement {
  const menubar = document.querySelector('[role="menubar"]')!;
  const found = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]')].filter((e) => !menubar.contains(e) && itemLabel(e) === label);
  expect(found.map(text)).toHaveLength(1);
  return found[0]!;
}

async function openPanel() {
  const menubar = document.querySelector('[role="menubar"]')!;
  const view = [...menubar.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter((e) => text(e) === "View");
  expect(view).toHaveLength(1);
  await act(async () => view[0]!.focus());
  await click(view[0]!);
  await click(menuItem("Git command log"));
}

/** The panel: the section that its "Git command log" heading names. */
function panel(): HTMLElement | null {
  return [...document.querySelectorAll<HTMLElement>("section[aria-labelledby]")].find((s) => text(document.getElementById(s.getAttribute("aria-labelledby")!)!) === "Git command log") ?? null;
}
const list = () => panel()!.querySelector<HTMLElement>('[role="listbox"]')!;
const rows = () => [...list().querySelectorAll<HTMLElement>('[role="option"]')];
const rowOf = (sequence: number) => rows().find((r) => r.dataset.sequence === String(sequence));
/** The option that has the keyboard focus: the focused option, or the active descendant of the focused list. */
function active(): HTMLElement | null {
  const focused = document.activeElement as HTMLElement | null;
  if (focused?.getAttribute("role") === "option") return focused;
  const id = focused?.getAttribute("aria-activedescendant");
  return id ? document.getElementById(id) : null;
}
const selected = () => rows().filter((r) => r.getAttribute("aria-selected") === "true");
const reads = (double: Awaited<ReturnType<typeof mount>>["double"]) => double.calls.filter((c) => c.operation === "readCommandLog");

// ---- Tests ----

describe("T021 View menu and rows (FR-004, FR-007, plan.md D3)", () => {
  beforeEach(() => void (records = []));

  test("View > Git command log opens the panel below the main view and reads the log once", async () => {
    records = [record(1, ["status"])];
    const { double } = await mount();
    expect(panel()).toBeNull();
    expect(reads(double)).toHaveLength(0);
    await openPanel();
    expect(panel()).not.toBeNull();
    expect(reads(double)).toHaveLength(1);
    expect(reads(double)[0]!.args[0]).toMatchObject({ after: expect.any(Number) });
  });

  test("T064: the time cell and the copied time use the medium time format of the locale", async () => {
    records = [record(1, ["status"])];
    await mount();
    await openPanel();
    const time = new Intl.DateTimeFormat("en-US", { timeStyle: "medium" }).format(records[0]!.startedAt);
    expect(time).toMatch(/^\d{1,2}:\d\d:\d\d\s[AP]M$/);
    expect(rows()[0]!.children[0]!.textContent).toBe(time);
    await click(button("Copy all", panel()!));
    expect(copied.at(-1)!.split("\t")[0]).toBe(time);
  });

  test("rows list the records newest first with the repository, command, exit code, end, and duration", async () => {
    records = [record(1, ["status", "--porcelain=v2"]), record(2, ["fetch", "origin"], { exitCode: 128, durationMs: 340, policy: "remote" })];
    await mount();
    await openPanel();
    expect(rows().map((r) => r.dataset.sequence)).toEqual(["2", "1"]);
    const newest = text(rows()[0]!);
    for (const part of ["C:\\work\\repo", "git fetch origin", "128", "Exited", "340 ms"]) expect(newest).toContain(part);
    for (const label of ["Time", "Repository", "Command", "Exit code", "End", "Duration"]) expect(text(panel()!)).toContain(label);
  });

  test("a running record shows Running and no exit code; unknown and notStarted show their typed texts", async () => {
    records = [
      record(1, ["status"], { end: "running", exitCode: null, durationMs: null }),
      record(2, ["log"], { end: "unknown", exitCode: null }),
      record(3, ["clone"], { end: "notStarted", exitCode: null, durationMs: 0 }),
      record(4, ["push"], { end: "jobClosed", exitCode: null }),
    ];
    await mount();
    await openPanel();
    expect(text(rowOf(1)!)).toContain("Running");
    expect(text(rowOf(1)!)).not.toMatch(/\bExited\b/);
    expect(text(rowOf(2)!)).toContain("Unknown");
    expect(text(rowOf(3)!)).toContain("Not started");
    expect(text(rowOf(4)!)).toContain("Job closed");
  });

  test("the command line follows plan.md D3: WSL and script prefixes, quotes, doubled quotes, and control escapes", async () => {
    records = [
      record(1, ["status"], { wslDistro: "Ubuntu-26.04" }),
      record(2, ["a"], { script: "submoduleWork" }),
      record(3, ["commit", "", "a b", "say \"hi\"", "it's"]),
      record(4, ["log", "a\u0001b", "c\u0085d"]),
    ];
    await mount();
    await openPanel();
    expect(text(rowOf(1)!)).toContain("git (WSL Ubuntu-26.04) status");
    expect(text(rowOf(2)!)).toContain("script submoduleWork a");
    expect(rowOf(3)!.textContent).toContain('git commit "" "a b" "say ""hi""" "it\'s"');
    expect(rowOf(4)!.textContent).toContain("git log a\\u{01}b c\\u{85}d");
  });

  // Without the doubled run, the last backslash escapes the closing quote, and the next argument joins this one.
  // Control mutation: drop the last `replace` of `argument`.
  test("a backslash run at the end of a quoted argument doubles, in the row and in the copied text; an unquoted argument stays", async () => {
    records = [record(1, ["add", "C:\\a b\\", "x y\\\\", "C:\\c\\", "next"])];
    const line = 'git add "C:\\a b\\\\" "x y\\\\\\\\" C:\\c\\ next';
    await mount();
    await openPanel();
    expect(rowOf(1)!.textContent).toContain(line);
    await click(button("Copy all", panel()!));
    expect(copied.at(-1)!.split("\t")[2]).toBe(line);
  });

  // Control mutation: keep every shown row in `merge`.
  test("a row that left the ring leaves the list and the copied text at the next read", async () => {
    records = [record(1, ["one"]), record(2, ["two"]), record(3, ["three"])];
    const { time } = await mount();
    await openPanel();
    expect(rows().map((r) => r.dataset.sequence)).toEqual(["3", "2", "1"]);
    records = [record(3, ["three"]), record(4, ["four"])];
    await time.fire(1_000);
    expect(rows().map((r) => r.dataset.sequence)).toEqual(["4", "3"]);
    await click(button("Copy all", panel()!));
    expect(copied.at(-1)!.split("\n").map((l) => l.split("\t")[2])).toEqual(["git four", "git three"]);
  });

  test("cut arguments show the hidden character and argument counts", async () => {
    records = [record(1, ["add", "x".repeat(1_024)], { hiddenCharacters: [0, 37], hiddenArguments: 5 })];
    await mount();
    await openPanel();
    expect(text(rowOf(1)!)).toContain("… 37 more characters");
    expect(text(rowOf(1)!)).toContain("… 5 more arguments");
  });

  test("an empty log shows the empty text and the redaction note", async () => {
    await mount();
    await openPanel();
    expect(rows()).toHaveLength(0);
    expect(text(panel()!)).toContain("No Git commands ran in this session.");
    expect(text(panel()!)).toContain("Arbareto removes user names and passwords from URLs.");
  });
});

describe("T021 the 1 s poll only while open (FR-005, plan.md D4, user decision 2026-12-11)", () => {
  beforeEach(() => void (records = []));

  test("no read runs before the panel opens; each 1 s tick reads while it is open; Close stops the reads", async () => {
    records = [record(1, ["status"])];
    const { double, time } = await mount();
    const base = time.live(1_000).length;
    await time.fire(1_000);
    expect(reads(double)).toHaveLength(0);
    await openPanel();
    expect(reads(double)).toHaveLength(1);
    expect(time.live(1_000)).toHaveLength(base + 1);
    await time.fire(1_000);
    expect(reads(double)).toHaveLength(2);
    await time.fire(1_000);
    expect(reads(double)).toHaveLength(3);
    await click(button("Close", panel()!));
    expect(panel()).toBeNull();
    expect(time.live(1_000)).toHaveLength(base);
    await time.fire(1_000);
    expect(reads(double)).toHaveLength(3);
  });

  test("a poll adds a new record without moving the focus or the selection", async () => {
    records = [record(1, ["status"]), record(2, ["log"])];
    const { time } = await mount();
    await openPanel();
    await click(rowOf(1)!);
    expect(selected().map((r) => r.dataset.sequence)).toEqual(["1"]);
    expect(active()?.dataset.sequence).toBe("1");
    records.push(record(3, ["fetch"]));
    await time.fire(1_000);
    expect(rows().map((r) => r.dataset.sequence)).toEqual(["3", "2", "1"]);
    expect(selected().map((r) => r.dataset.sequence)).toEqual(["1"]);
    expect(active()?.dataset.sequence).toBe("1");
  });

  test("a poll replaces a running row by its sequence", async () => {
    records = [record(1, ["status"], { end: "running", exitCode: null, durationMs: null })];
    const { time } = await mount();
    await openPanel();
    records = [record(1, ["status"], { end: "exited", exitCode: 0, durationMs: 15 })];
    await time.fire(1_000);
    expect(rows()).toHaveLength(1);
    expect(text(rowOf(1)!)).toContain("Exited");
    expect(text(rowOf(1)!)).toContain("15 ms");
  });
});

describe("T021 keyboard, Copy, Copy all, Save as…, Clear, and Close (FR-005, FR-006, plan.md D4)", () => {
  beforeEach(() => void (records = []));

  test("the list is one Tab stop with roving focus", async () => {
    records = [record(1, ["status"]), record(2, ["log"]), record(3, ["fetch"])];
    await mount();
    await openPanel();
    const stops = [list(), ...rows()].filter((e) => e.tabIndex >= 0);
    expect(stops).toHaveLength(1);
    await act(async () => stops[0]!.focus());
    const first = active()?.dataset.sequence;
    expect(first).toBe("3");
    await press(document.activeElement!, "ArrowDown");
    expect(active()?.dataset.sequence).toBe("2");
    expect([list(), ...rows()].filter((e) => e.tabIndex >= 0)).toHaveLength(1);
  });

  test("Copy copies the selected row, Enter and Ctrl+C copy the focused row, and Copy all copies every row as shown", async () => {
    records = [record(1, ["status"]), record(2, ["log", "a b"])];
    await mount();
    await openPanel();
    await click(rowOf(1)!);
    await click(button("Copy", panel()!));
    expect(copied).toHaveLength(1);
    expect(copied[0]).toContain("git status");
    expect(copied[0]).not.toContain("git log");
    await press(document.activeElement!, "Enter");
    await press(document.activeElement!, "c", { ctrlKey: true });
    expect(copied.slice(1)).toEqual([copied[0]!, copied[0]!]);
    await click(button("Copy all", panel()!));
    const all = copied.at(-1)!;
    expect(all.indexOf('git log "a b"')).toBeGreaterThanOrEqual(0);
    expect(all.indexOf('git log "a b"')).toBeLessThan(all.indexOf("git status"));
  });

  test("Save as… sends the Copy all text with the fixed suggested name and shows the saved path", async () => {
    records = [record(1, ["status"]), record(2, ["log"])];
    const { double } = await mount();
    await openPanel();
    await click(button("Copy all", panel()!));
    await click(button("Save as…", panel()!));
    const save = double.pending("saveTextFile");
    expect(save?.args[0]).toEqual({ text: copied.at(-1)!, suggestedName: "git-command-log.txt" });
    await act(async () => save!.resolve(succeeded({ result: "saved", path: "C:\\work\\git-command-log.txt" })));
    await settle();
    expect(text()).toContain("Saved the Git command log to C:\\work\\git-command-log.txt.");
  });

  test("a failed save shows the Windows error, and a canceled save shows nothing", async () => {
    records = [record(1, ["status"])];
    const { double } = await mount();
    await openPanel();
    await click(button("Save as…", panel()!));
    await act(async () => double.pending("saveTextFile")!.resolve(succeeded({ result: "failed", code: 5 })));
    await settle();
    expect(text()).toContain("Arbareto could not save the file. Windows error 5.");
    await click(button("Save as…", panel()!));
    await act(async () => double.pending("saveTextFile")!.resolve(succeeded({ result: "canceled" })));
    await settle();
    expect(text()).not.toContain("Saved the Git command log");
    // The bridge gives this answer while another native picker is open.
    await click(button("Save as…", panel()!));
    await act(async () => double.pending("saveTextFile")!.resolve({ requestId: null, state: "canceled" }));
    await settle();
    expect(text()).not.toContain("Arbareto could not save the file.");
  });

  test("Clear empties the rows without a confirmation", async () => {
    records = [record(1, ["status"]), record(2, ["log"])];
    const { double } = await mount();
    await openPanel();
    await click(button("Clear", panel()!));
    expect(double.count("clearCommandLog")).toBe(1);
    expect(document.querySelector('[role="alertdialog"], [role="dialog"]')).toBeNull();
    expect(rows()).toHaveLength(0);
    expect(text(panel()!)).toContain("No Git commands ran in this session.");
  });

  test("Clear with the focus on Clear moves the focus to the empty list, and Escape then closes the panel (plan.md D4 note 2026-12-15)", async () => {
    records = [record(1, ["status"])];
    await mount();
    await openPanel();
    const clear = button("Clear", panel()!);
    await act(async () => clear.focus());
    await click(clear);
    expect(clear.hasAttribute("disabled") || clear.getAttribute("aria-disabled") === "true").toBe(true);
    expect(rows()).toHaveLength(0);
    expect(document.activeElement).toBe(list());
    expectChromiumFocus(document.activeElement);
    expect(list().tabIndex).toBe(-1);
    await press(document.activeElement!, "Escape");
    expect(panel()).toBeNull();
  });

  for (const label of ["Copy", "Copy all", "Save as…"]) {
    test(`Clear with the focus on ${label} moves the focus to the empty list, and Escape then closes the panel`, async () => {
      records = [record(1, ["status"])];
      await mount();
      await openPanel();
      await click(rowOf(1)!);
      const action = button(label, panel()!);
      await act(async () => action.focus());
      expect(document.activeElement).toBe(action);
      await act(async () => button("Clear", panel()!).click());
      await settle();
      expect(rows()).toHaveLength(0);
      expect(document.activeElement).toBe(list());
      await press(document.activeElement!, "Escape");
      expect(panel()).toBeNull();
    });
  }

  test("after Clear, ArrowDown on the focused list with new rows focuses and selects the first row, and Ctrl+C on the list copies nothing", async () => {
    records = [record(1, ["status"])];
    const { time } = await mount();
    await openPanel();
    const clear = button("Clear", panel()!);
    await act(async () => clear.focus());
    await click(clear);
    expect(document.activeElement).toBe(list());
    records = [record(2, ["log"]), record(3, ["fetch"])];
    await time.fire(1000);
    expect(rows()).toHaveLength(2);
    expect(document.activeElement).toBe(list());
    await press(list(), "c", { ctrlKey: true });
    await press(list(), "Enter");
    expect(copied).toEqual([]);
    await press(list(), "ArrowDown");
    expect(active()?.dataset.sequence).toBe("3");
    expect(selected().map((r) => r.dataset.sequence)).toEqual(["3"]);
    expect([list(), ...rows()].filter((e) => e.tabIndex >= 0)).toEqual([rowOf(3)!]);
  });

  test("Close removes the panel and Escape closes it too", async () => {
    records = [record(1, ["status"])];
    await mount();
    await openPanel();
    await click(button("Close", panel()!));
    expect(panel()).toBeNull();
    await openPanel();
    await act(async () => list().focus());
    await press(document.activeElement!, "Escape");
    expect(panel()).toBeNull();
  });
});

describe("T021 cut results and the 8 MiB Save as bound (plan.md D4 notes, texts T1 and T2, approved 2026-12-12)", () => {
  beforeEach(() => void (records = []));

  const T1 = "Arbareto could not save the file. The text is larger than 8 MiB.";
  const ring = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => record(from + i, ["log", `-${from + i}`]));
  /** The element that shows `value`, outside the list. */
  const lineOf = (value: string) => [...panel()!.querySelectorAll<HTMLElement>("p, div, span")].find((e) => e.children.length === 0 && text(e) === value) ?? null;

  test("the panel bound and name equal the contract values", () => {
    expect(logPanel.SAVE_TEXT_BYTES).toBe(SAVE_TEXT_FILE_BYTES);
    expect(logPanel.SAVE_TEXT_NAME).toBe(SAVE_TEXT_FILE_NAME);
  });

  test("a cut read shows T2 with {n} = lowest returned sequence - max(after + 1, firstSequence) below the list; it is no Tab stop and describes the list", async () => {
    // The ring holds 3 to 12. Only 9 to 12 fit, so 3 to 8 are not included: n = 9 - max(0 + 1, 3) = 6.
    scripted = [(after) => (expect(after).toBe(0), cutResult(ring(9, 12), 3, 12))];
    await mount();
    await openPanel();
    expect(rows().map((r) => r.dataset.sequence)).toEqual(["12", "11", "10", "9"]);
    const line = lineOf("… 6 older records are not included.");
    expect(line).not.toBeNull();
    expect(list().contains(line)).toBe(false);
    expect(line!.hasAttribute("tabindex")).toBe(false);
    expect(line!.matches('a[href], button, input, select, textarea, [tabindex]')).toBe(false);
    expect(line!.compareDocumentPosition(list()) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(line!.id).not.toBe("");
    expect((list().getAttribute("aria-describedby") ?? "").split(" ")).toContain(line!.id);
    expect([list(), ...rows()].filter((e) => e.tabIndex >= 0)).toHaveLength(1);
    expect(text(panel()!)).not.toContain("No Git commands ran in this session.");
  });

  test("a cut read with no returned record counts up to lastSequence, uses the singular for 1, and hides the empty text", async () => {
    scripted = [() => cutResult([], 5, 7)];
    await mount();
    await openPanel();
    expect(rows()).toHaveLength(0);
    expect(lineOf("… 3 older records are not included.")).not.toBeNull();
    expect(text(panel()!)).not.toContain("No Git commands ran in this session.");
    await click(button("Close", panel()!));
    scripted = [() => cutResult([record(2, ["status"])], 1, 2)];
    await openPanel();
    expect(lineOf("… 1 older record is not included.")).not.toBeNull();
  });

  test("a cut poll read counts from after + 1 when that is above firstSequence", async () => {
    // Rows 1 to 4 show. The poll asks above 4. The ring holds 1 to 10, and only 9 and 10 fit: n = 9 - max(4 + 1, 1) = 4.
    records = ring(1, 4);
    const { time } = await mount();
    await openPanel();
    expect(rows()).toHaveLength(4);
    expect(text(panel()!)).not.toContain("older record");
    scripted = [(after) => (expect(after).toBe(4), cutResult(ring(9, 10), 1, 10))];
    await time.fire(1_000);
    expect(rows().map((r) => r.dataset.sequence)).toEqual(["10", "9", "4", "3", "2", "1"]);
    expect(lineOf("… 4 older records are not included.")).not.toBeNull();
  });

  test("the cut line stays after an uncut read, and Clear removes it", async () => {
    scripted = [() => cutResult(ring(9, 12), 3, 12)];
    records = ring(3, 12);
    const { time } = await mount();
    await openPanel();
    expect(lineOf("… 6 older records are not included.")).not.toBeNull();
    // The next read asks above 12 and gets no cut.
    await time.fire(1_000);
    expect(lineOf("… 6 older records are not included.")).not.toBeNull();
    await click(button("Clear", panel()!));
    expect(text(panel()!)).not.toContain("older record");
    expect(text(panel()!)).toContain("No Git commands ran in this session.");
  });

  test("Copy all and Save as… end with the T2 line", async () => {
    scripted = [() => cutResult(ring(9, 12), 3, 12)];
    const { double } = await mount();
    await openPanel();
    await click(button("Copy all", panel()!));
    const all = copied.at(-1)!;
    expect(all.endsWith("\n… 6 older records are not included.")).toBe(true);
    expect(all.indexOf("git log -12")).toBeLessThan(all.indexOf("git log -9"));
    await click(button("Save as…", panel()!));
    expect(double.pending("saveTextFile")?.args[0]).toEqual({ text: all, suggestedName: "git-command-log.txt" });
  });

  // U+20AC takes 3 UTF-8 bytes and 1 UTF-16 unit. A row of 4 × 1,024 of them holds 12,288 bytes of arguments.
  const heavy = (count: number) => Array.from({ length: count }, (_, i) => record(i + 1, Array.from({ length: 4 }, () => "€".repeat(1_024))));

  test("Save as… of a text above 8 MiB UTF-8 bytes sends nothing and shows T1, although its UTF-16 length is below 8 MiB", async () => {
    records = heavy(700);
    const { double } = await mount();
    await openPanel();
    await click(button("Copy all", panel()!));
    const all = copied.at(-1)!;
    expect(new TextEncoder().encode(all).length > SAVE_TEXT_FILE_BYTES).toBe(true);
    expect(all.length < SAVE_TEXT_FILE_BYTES).toBe(true);
    await click(button("Save as…", panel()!));
    expect(double.count("saveTextFile")).toBe(0);
    expect(lineOf(T1)).not.toBeNull();
  }, 60_000);

  test("Save as… of a text at most 8 MiB UTF-8 bytes sends it", async () => {
    records = heavy(650);
    const { double } = await mount();
    await openPanel();
    await click(button("Save as…", panel()!));
    const sent = (double.pending("saveTextFile")?.args[0] as { text: string } | undefined)?.text ?? "";
    const bytes = new TextEncoder().encode(sent).length;
    expect(bytes > 7 * 1024 * 1024 && bytes <= SAVE_TEXT_FILE_BYTES).toBe(true);
    expect(lineOf(T1)).toBeNull();
  }, 60_000);
});

describe("T021 no read while closed (plan.md D4, user decision 2026-12-11)", () => {
  beforeEach(() => void (records = []));

  test("Escape stops the 1 s reads, and a reopen reads once and starts one interval", async () => {
    records = [record(1, ["status"])];
    const { double, time } = await mount();
    const base = time.live(1_000).length;
    await openPanel();
    await act(async () => list().focus());
    await press(document.activeElement!, "Escape");
    expect(panel()).toBeNull();
    expect(time.live(1_000)).toHaveLength(base);
    await time.fire(1_000);
    expect(reads(double)).toHaveLength(1);
    await openPanel();
    expect(reads(double)).toHaveLength(2);
    expect(time.live(1_000)).toHaveLength(base + 1);
  });
});
