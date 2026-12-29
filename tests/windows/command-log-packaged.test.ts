// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 T055 smoke part: the Git command log panel by keyboard in the packaged app-folder copy (`ARBARETO_APP_DIR`). Spec FR-004 to FR-006; plan.md D4, "Texts" "Command log". `Local: package`.
// This file does not cover the T2 cut line. The DOM tests in tests/contracts/command-log-panel.test.tsx cover the cut line.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the pointer.
// The oracle of each record is `readCommandLog`. The commit argv comes from src/git-service/commands.ts `commitArgs` with no options.
// 018 plan.md gives no focus target after Close. 004 plan.md "Docked panel": Escape or Cancel restores the earlier focus. 001 plan.md "Keyboard and focus" Menu bar row: the focus returns to the control that had it before the menu bar. So Escape and Close return the focus to the History list.
// The clipboard belongs to the user. Ctrl+C goes to a CDP spy on `navigator.clipboard.writeText`, so the OS clipboard does not change.
// The 1,000-record case runs on a copy of the perf fixture M. Control of both Save as… cases: CommandLogPanel.tsx `save` drops the first row, and the saved file differs from the shown rows.
// Control: Clear does not send `clearCommandLog` (CommandLogPanel.tsx `clear` resolves `succeeded` without the bridge call). The panel still empties, and the `readCommandLog` step after Clear turns red.

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COMMAND_LOG_RECORDS, SAVE_TEXT_FILE_BYTES, SAVE_TEXT_FILE_NAME } from "../../src/contracts/command-log";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { sha256 } from "../git/git-oracle";
import { printOrigin } from "../origin";
import { appGate, appRequest, commandLog, js, longTasks, START_MS, uia, until, useApps, ACTION_WAIT_MS, END_MS, type Session } from "./autofetch-app";
import { keyEvents, MOD, type Cdp } from "./cdp";
import { COMMIT_VIEW, HISTORY_VIEW, SETTLED } from "./installed-app";
import { closeApp, readEnded, STORE_MS, typeInto } from "./packaged-access";
import { caseTimeout, filterField, MIB, PAGE, press as pressLocal, probing, r1, RUNS, STEP_LIMIT_MS, timed } from "./path-tree-perf";
import { copyPerfFixture, ensurePerfFixture, PERF_M } from "./perf-fixtures";
import { ControlType, expand, invoke, readValue, replaceText } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts", "./autofetch-app.ts"]) printOrigin(helper, import.meta.dir);
for (const source of ["../../src/frontend/tools/CommandLogPanel.tsx", "../../src/frontend/components/docked-panel.tsx", "../../src/git-service/command-log.ts", "../../src/git-service/commands.ts"]) printOrigin(source, import.meta.dir);

const TASK = "018-T055";
const KEY_WAIT_MS = 10_000;
const CASE_MS = START_MS + 600_000;
const WALK = 12;
// The 1,000-record case. Windows Sandbox gives no valid times, so a run there prints them and checks no budget (`ARBARETO_TEST_SANDBOX=1`).
const IN_SANDBOX = process.env.ARBARETO_TEST_SANDBOX === "1";
// 018 plan.md "Budgets" names a limit and no statistic. The accepted reading of 022 T029 applies: each counted run meets the limit, and the cold run takes at most 2 times the limit.
const PAINT_MS = 100;
const COLD = 2;
// 001 SC-005: no single interface task runs for more than 500 ms.
const TASK_MAX_MS = 500;
const REFRESHES = 20;
// Windows Sandbox runs of remotes-access-packaged.test.ts T027 gave about 130 records in 11 to 28 s, the app start included. So 1,000 records need at most about 4 minutes at that rate.
const FILL_MS = 20 * 60_000;
// Task T055 note 2026-12-11: a saved text of 2 to 8 MiB. The rows also hold the times and the repository path, so the file is larger than these argument bytes.
const SAVE_FILL_BYTES = 2.25 * MIB;
const PASSWORD = "fake-password-018";
const REDACTED = "http://<redacted>@127.0.0.1:1/r.git";
const CLONE = "document.querySelector('[data-slot=clone-panel]')";
// The control ID of the File name field in the Windows Save as dialog.
const FILE_NAME_CONTROL = 1001;

// ---- App texts (plan.md "Texts" "Command log") ----

const MENU_ITEM = "Git command log";
const TITLE = "Git command log";
const CLEAR = "Clear";
const CLOSE = "Close";
const SAVE_AS = "Save as…";
const COPY_ALL = "Copy all";

// commands.ts `commitArgs()`: the message comes on stdin.
const COMMIT_ARGV = ["--no-lazy-fetch", "commit", "--quiet", "--file=-"];
const COMMIT_LINE = `git ${COMMIT_ARGV.join(" ")}`;
const MESSAGE = "Command log subject";

async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  for (const params of keyEvents(name, modifiers, { typed: true })) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: ${name} mods=${modifiers}`);
}
// cdp.ts has no `c` key. Ctrl+C without `commands`, so Chromium runs no native copy.
async function ctrlC(c: Cdp): Promise<void> {
  const ctrl = { key: "Control", code: "ControlLeft", windowsVirtualKeyCode: 0x11 };
  const key = { key: "c", code: "KeyC", windowsVirtualKeyCode: 0x43 };
  for (const params of [
    { type: "rawKeyDown", ...ctrl, modifiers: MOD.Ctrl },
    { type: "rawKeyDown", ...key, modifiers: MOD.Ctrl },
    { type: "keyUp", ...key, modifiers: MOD.Ctrl },
    { type: "keyUp", ...ctrl, modifiers: 0 },
  ])
    await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: c mods=${MOD.Ctrl}`);
}

const PANEL = `[...document.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent === ${js(TITLE)})`;
const LIST = `(${PANEL})?.querySelector('[role=listbox][aria-label=${js(TITLE)}]')`;
const panelButton = (text: string) => `[...((${PANEL})?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === ${js(text)} || b.getAttribute('aria-label') === ${js(text)})`;
const row = (sequence: number) => `(${LIST})?.querySelector('[role=option][data-sequence="${sequence}"]')`;
const cells = (expression: string) => `[...((${expression})?.children ?? [])].map((e) => e.textContent)`;
const ACTIVE_SEQUENCE = `(() => { const a = document.activeElement; return a?.getAttribute('role') === 'option' && (${LIST})?.contains(a) ? Number(a.dataset.sequence) : null; })()`;
const SHOWN_SEQUENCES = `[...((${LIST})?.querySelectorAll('[role=option]') ?? [])].map((o) => Number(o.dataset.sequence))`;
const TAB_STOPS = `[...((${LIST})?.querySelectorAll('[role=option]') ?? [])].filter((o) => o.tabIndex === 0).map((o) => Number(o.dataset.sequence))`;
const ALL_ROWS = `(${LIST})?.querySelectorAll('[role=option]').length === ${COMMAND_LOG_RECORDS}`;
// True from the second frame with all rows: the first frame runs its callbacks before its paint. path-tree-perf.ts `arm` calls the check once on the closed panel, which resets the mark.
const ALL_ROWS_PAINTED = `((ok) => { const seen = window.__rowsSeen === true; window.__rowsSeen = ok; return ok && seen; })(${ALL_ROWS})`;
const ROWS_TEXT = `[...(${LIST}).querySelectorAll('[role=option]')].map((o) => [...o.children].map((e) => e.textContent).join('\\t')).join('\\n')`;
const HISTORY_LIST = `document.querySelector('[data-history-list]')`;
const ON_HISTORY_LIST = `!!document.activeElement?.hasAttribute('data-history-list')`;
const FIELD = `document.querySelector('textarea[aria-label="Commit message"]')`;
const ACTIVE_TEXT = `(document.activeElement?.textContent ?? '').trim()`;
// The focused item of an open menu, or null, and the item under the mouse pointer. A pointer on an item can move the focus.
const MENU_FOCUS = `(() => { const text = (e) => e?.textContent.trim() ?? null; const a = document.activeElement; return { item: a?.closest('[role=menu]') ? text(a.closest('[role^=menuitem]')) : null, hovered: text([...document.querySelectorAll('[role=menu] [role^=menuitem]')].find((e) => e.matches(':hover'))) }; })()`;
const MENUBAR_ITEM = `!!document.activeElement?.closest('[role=menubar]')`;
const SPY = `(() => { window.__copied = []; Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: (t) => { window.__copied.push(t); return Promise.resolve(); } }); return true; })()`;

async function focusOn(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} shows`, `!!(${expression})`, (v) => v, ACTION_WAIT_MS);
  await c.evaluate(`(${expression}).focus(); true`);
  await until<boolean>(c, `${what} has focus`, `document.activeElement === (${expression})`, (v) => v, KEY_WAIT_MS);
}

// The profile files outside `webview2` (src-tauri/src/profile.rs `Folders::under`). WebView2 adds its own files there at any time.
const profileFiles = (root: string) =>
  readdirSync(root, { withFileTypes: true })
    .filter((e) => e.name !== "webview2")
    .flatMap((e) => [e.name, ...(e.isDirectory() ? readdirSync(join(root, e.name), { recursive: true, encoding: "utf8" }).map((f) => join(e.name, f)) : [])])
    .sort();

describe.skipIf(process.platform !== "win32")("018 T055 packaged Git command log smoke", () => {
  // Bun 1.5.0 runs `afterAll` hooks in declaration order. `useApps` must come before the fixture root removal.
  const apps = useApps(TASK);
  useFixtureRoot();
  const gate = appGate(TASK);
  const reason = gate.reason ?? (GIT === null ? "Git executable absent" : null);
  if (reason !== null) console.log(`SKIP ${TASK} app: ${reason}`);
  const g = (cwd: string, args: string[]) => ownedGit(GIT!, FIXTURE_ROOT, cwd, args).toString("utf8");
  // The opener: the History list, one Tab stop with `aria-activedescendant`. F10 moves the focus to the menu bar, and the menu bar keeps the control before it.
  const toMenuItem = async (c: Cdp): Promise<void> => {
    await focusOn(c, HISTORY_LIST, "the History list");
    await press(c, "F10");
    await until<boolean>(c, "the focus on the menu bar", MENUBAR_ITEM, (v) => v);
    for (let i = 0; i < WALK && (await c.evaluate<string>(ACTIVE_TEXT)) !== "View"; i++) await press(c, "ArrowRight");
    await until<string>(c, "the focus on View", ACTIVE_TEXT, (v) => v === "View");
    await press(c, "ArrowDown");
    // Base UI can move the focus in a later animation frame, so each key waits for the move of the key before it.
    type Focus = { item: string | null; hovered: string | null };
    let at = await until<Focus>(c, "the focus on an item of View", MENU_FOCUS, (v) => v.item !== null);
    for (let i = 0; i < WALK && at.item !== MENU_ITEM; i++) {
      const before = at.item;
      await press(c, "ArrowDown");
      at = await until<Focus>(c, `the move of the focus from ${before}`, MENU_FOCUS, (v) => v.item !== null && v.item !== before);
    }
    expect(at.item).toBe(MENU_ITEM);
  };
  const openPanel = async (c: Cdp): Promise<void> => {
    await toMenuItem(c);
    await press(c, "Enter");
    await until<boolean>(c, "the open panel", `!!(${LIST})`, (v) => v, ACTION_WAIT_MS);
  };

  // Save as… through the native dialog into a new folder. `shown` is the row text of the page at the click, because the panel reads new records every second.
  // `ms` runs from the UI Automation call on Save to the done text, so it is an upper bound.
  async function saveAs(s: Session, folder: string): Promise<{ shown: string; saved: Buffer; ms: number }> {
    const c = s.c;
    const target = join(realpathSync.native(fixtureDir(folder)), "saved-log.txt");
    await c.evaluate(`(addEventListener('click', () => { window.__savedRows = ${ROWS_TEXT}; }, { capture: true, once: true }), true)`);
    await focusOn(c, panelButton(SAVE_AS), SAVE_AS);
    await press(c, "Enter");
    // The dialog writes the suggested name first. It shows the name without the extension when Windows hides file extensions.
    const suggested = [SAVE_TEXT_FILE_NAME, SAVE_TEXT_FILE_NAME.replace(/\.txt$/, "")];
    for (const end = performance.now() + ACTION_WAIT_MS; !(await uia(s.app.pid, "File name:", ControlType.Edit, (field) => suggested.includes(readValue(field)))); await Bun.sleep(50))
      if (performance.now() >= end) throw new Error(`the Save as dialog does not suggest ${SAVE_TEXT_FILE_NAME}`);
    await uia(s.app.pid, "File name:", ControlType.Edit, (field) => {
      replaceText(field, FILE_NAME_CONTROL, target);
      expect(readValue(field)).toBe(target);
    });
    const started = await uia(s.app.pid, "Save", ControlType.Button, (button) => {
      const now = performance.now();
      invoke(button);
      return now;
    });
    await until<string | null>(c, "the saved text", `(${PANEL})?.querySelector('[role=status]')?.textContent ?? null`, (v) => v === `Saved the Git command log to ${target}.`, ACTION_WAIT_MS);
    const ms = performance.now() - started;
    return { shown: await c.evaluate<string>("window.__savedRows"), saved: readFileSync(target), ms };
  }

  test.skipIf(reason !== null)(
    "View > Git command log by keyboard shows the commit argv; one Tab stop with roving focus; Ctrl+C copies the shown row; Escape and Close return the focus; Clear drops every older record",
    async () => {
      const root = fixtureDir("command-log");
      const repo = join(root, "repo");
      g(root, ["init", "-q", "-b", "main", repo]);
      writeFileSync(join(repo, "a.txt"), "a1\n");
      g(repo, ["add", "--", "a.txt"]);
      g(repo, ["commit", "-q", "--no-verify", "-m", "c1"]);
      writeFileSync(join(repo, "b.txt"), "b\n");
      g(repo, ["add", "--", "b.txt"]);
      const head = g(repo, ["rev-parse", "HEAD"]).trim();

      const s = await apps.start(gate.installed!, "command-log", repo);
      const c = s.c;
      const globalBefore = sha256(readFileSync(s.env.set.GIT_CONFIG_GLOBAL));

      // One Git action in the app: Ctrl+Enter in the Commit view commits the staged file.
      const lastBefore = Math.max(0, ...(await commandLog(c)).map((r) => r.sequence));
      await uia(s.app.pid, COMMIT_VIEW, ControlType.Button, invoke);
      await focusOn(c, FIELD, "the message editor");
      await c.send("Input.insertText", { text: MESSAGE });
      await press(c, "Enter", MOD.Ctrl);
      const end = performance.now() + ACTION_WAIT_MS;
      while (g(repo, ["rev-parse", "HEAD"]).trim() === head && performance.now() < end) await Bun.sleep(100);
      expect(g(repo, ["log", "-1", "--format=%P%x00%s"])).toBe(`${head}\0${MESSAGE}\n`);
      let commit = null as Awaited<ReturnType<typeof commandLog>>[number] | null;
      for (const stop = performance.now() + ACTION_WAIT_MS; commit === null && performance.now() < stop; await Bun.sleep(200))
        commit = (await commandLog(c)).find((r) => r.sequence > lastBefore && js(r.arguments) === js(COMMIT_ARGV) && r.end !== "running") ?? null;
      expect(commit).not.toBeNull();
      expect({ end: commit!.end, exitCode: commit!.exitCode }).toEqual({ end: "exited", exitCode: 0 });

      await uia(s.app.pid, HISTORY_VIEW, ControlType.Button, invoke);
      await until<boolean>(c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
      await openPanel(c);
      // The commit row shows the service argv as one command line (plan.md D3).
      await until<boolean>(c, "the commit row", `!!(${row(commit!.sequence)})`, (v) => v, ACTION_WAIT_MS);
      const commitCells = await c.evaluate<string[]>(cells(row(commit!.sequence)));
      expect(commitCells.slice(1)).toEqual([commit!.repository ?? "", COMMIT_LINE, "0", "Exited", `${commit!.durationMs!.toLocaleString("en-US")} ms`]);

      // One Tab stop: Tab from Close lands on the only option with tabindex 0. ArrowDown moves it; Tab leaves the list; Shift+Tab comes back to it.
      expect((await c.evaluate<number[]>(TAB_STOPS)).length).toBe(1);
      await focusOn(c, panelButton(CLOSE), "Close");
      await press(c, "Tab");
      const first = await until<number | null>(c, "the focus on the list", ACTIVE_SEQUENCE, (v) => v !== null);
      expect(await c.evaluate<number[]>(TAB_STOPS)).toEqual([first!]);
      const shown = await c.evaluate<number[]>(SHOWN_SEQUENCES);
      expect(shown.length).toBeGreaterThan(1);
      const next = shown[shown.indexOf(first!) + 1]!;
      await press(c, "ArrowDown");
      await until<number | null>(c, "the focus on the next row", ACTIVE_SEQUENCE, (v) => v === next);
      await until<string>(c, "one tab stop on the next row", `JSON.stringify(${TAB_STOPS})`, (v) => v === js([next]));
      await press(c, "Tab");
      await until<number | null>(c, "the focus out of the list", ACTIVE_SEQUENCE, (v) => v === null);
      await press(c, "Tab", MOD.Shift);
      await until<number | null>(c, "the focus back on the roving row", ACTIVE_SEQUENCE, (v) => v === next);

      // Ctrl+C on the commit row copies its shown cells joined by tabs (spec FR-006).
      await press(c, "Home");
      for (let i = 0; i < shown.length && (await c.evaluate<number | null>(ACTIVE_SEQUENCE)) !== commit!.sequence; i++) await press(c, "ArrowDown");
      await until<number | null>(c, "the focus on the commit row", ACTIVE_SEQUENCE, (v) => v === commit!.sequence);
      await c.evaluate(SPY);
      await ctrlC(c);
      const copied = await until<string[]>(c, "the copied row", "window.__copied", (v) => v.length > 0);
      expect(copied).toEqual([(await c.evaluate<string[]>(cells(row(commit!.sequence)))).join("\t")]);
      console.log(`OBSERVATION ${TASK}: Ctrl+C went to a CDP spy on navigator.clipboard.writeText. The OS clipboard was not read or changed.`);

      // Close returns the focus to the History list.
      await focusOn(c, panelButton(CLOSE), CLOSE);
      await press(c, "Enter");
      await until<boolean>(c, "the closed panel", `!(${PANEL})`, (v) => v);
      await until<boolean>(c, "the focus on the History list after Close", ON_HISTORY_LIST, (v) => v);

      // Clear: no row and no `readCommandLog` record at or below the last sequence before Clear. Background reads can add newer records.
      await openPanel(c);
      await until<boolean>(c, "the rows", `(${SHOWN_SEQUENCES}).length > 0`, (v) => v, ACTION_WAIT_MS);
      const lastBeforeClear = Math.max(...(await commandLog(c)).map((r) => r.sequence));
      await focusOn(c, panelButton(CLEAR), CLEAR);
      await press(c, "Enter");
      await until<number[]>(c, "the cleared rows", SHOWN_SEQUENCES, (v) => v.every((n) => n > lastBeforeClear));
      const after = await commandLog(c);
      expect(after.filter((r) => r.sequence <= lastBeforeClear).map((r) => r.sequence)).toEqual([]);
      // 018 plan.md D4 note 2026-12-15: Clear moves the focus to the list.
      await until<boolean>(c, "the focus on the list after Clear", `document.activeElement === (${LIST})`, (v) => v, KEY_WAIT_MS);

      // Escape closes the panel, and the focus returns to the History list.
      await press(c, "Escape");
      await until<boolean>(c, "the closed panel", `!(${PANEL})`, (v) => v);
      await until<boolean>(c, "the focus on the History list after Escape", ON_HISTORY_LIST, (v) => v);

      expect(sha256(readFileSync(s.env.set.GIT_CONFIG_GLOBAL))).toBe(globalBefore);
    },
    CASE_MS + END_MS,
  );

  test.skipIf(reason !== null)(
    `SC-002 and SC-003 with ${COMMAND_LOG_RECORDS} records: the first paint takes at most ${PAINT_MS} ms, and a status refresh with the panel open meets the 001 SC-005 targets; Save as… writes the shown rows; the profile folder gets no new file`,
    async () => {
      const repo = copyPerfFixture(GIT!, ensurePerfFixture(GIT!, PERF_M), "command-log-m");
      const s = await apps.start(gate.installed!, "command-log-records", repo);
      const c = s.c;
      expect(await c.evaluate<boolean>(PAGE)).toBe(true);
      const refresh = async (): Promise<void> => {
        const reads = s.ipc.finished("read_workspace").length;
        await press(c, "F5");
        await s.ipc.wait("read_workspace", reads + 1, STEP_LIMIT_MS);
        await until<boolean>(c, "a complete status read", SETTLED, (v) => v, STEP_LIMIT_MS);
      };

      // Real records only: each Refresh runs its Git reads. A first sequence above 1 means that the ring is full.
      const started = performance.now();
      let log = await commandLog(c);
      for (let count = 1; log.length < COMMAND_LOG_RECORDS || log[0]!.sequence === 1; count++) {
        if (performance.now() - started > FILL_MS) throw new Error(`the ring holds ${log.length} records after ${count - 1} refreshes and ${FILL_MS} ms`);
        await refresh();
        log = await commandLog(c);
      }
      expect({ records: log.length, first: log[0]!.sequence, last: log.at(-1)!.sequence }).toEqual({ records: COMMAND_LOG_RECORDS, first: log[0]!.sequence, last: log[0]!.sequence + COMMAND_LOG_RECORDS - 1 });
      console.log(`RECORD ${TASK}: ${log.at(-1)!.sequence} Git calls in ${Math.round(performance.now() - started)} ms`);
      const profile = s.env.set.ARBARETO_PROFILE_ROOT;
      const filesBefore = profileFiles(profile);

      const failures: string[] = [];
      const paints: number[] = [];
      for (let run = 0; run <= RUNS; run++) {
        await toMenuItem(c);
        const [paint] = await timed(c, `panel open run ${run}`, [ALL_ROWS_PAINTED], () => press(c, "Enter"));
        paints.push(paint!);
        if (run === RUNS) break;
        await focusOn(c, panelButton(CLOSE), CLOSE);
        await press(c, "Enter");
        await until<boolean>(c, "the closed panel", `!(${PANEL})`, (v) => v);
        await until<boolean>(c, "the focus on the History list after Close", ON_HISTORY_LIST, (v) => v);
      }
      const [cold, ...warm] = paints as [number, ...number[]];
      console.log(`RECORD ${TASK}: first paint of ${COMMAND_LOG_RECORDS} records: cold ${r1(cold)} ms, warm ${js(warm.map(r1))} ms; budget ${PAINT_MS} ms`);
      if (Math.max(...warm) > PAINT_MS || cold > COLD * PAINT_MS) failures.push(`first paint: cold ${r1(cold)} ms, slowest warm run ${r1(Math.max(...warm))} ms`);

      // The first filter text costs one style and layout pass per session (path-tree-perf.ts `session`). It must not fall into the probe.
      await focusOn(c, filterField, "the History filter");
      await pressLocal(c, "x");
      await until<string>(c, "the x in the History filter", `${filterField}.value`, (v) => v === "x");
      await press(c, "Escape");
      await until<string>(c, "the empty History filter", `${filterField}.value`, (v) => v === "");
      const from = await c.evaluate<number>("performance.now()");
      const sequence = Math.max(...(await commandLog(c)).map((r) => r.sequence));
      const inputs = await probing(c, `status refresh with the panel open, ${REFRESHES} refreshes`, async () => {}, async () => {
        for (let i = 0; i < REFRESHES; i++) await refresh();
      });
      const longest = Math.max(0, ...(await longTasks(c)).filter((t) => t.start >= from).map((t) => t.duration));
      console.log(`RECORD ${TASK}: status refresh with the panel open: inputs ${inputs.pass ? "inside" : "outside"} the 001 SC-005 targets, longest main-thread task ${r1(longest)} ms; limit ${TASK_MAX_MS} ms`);
      if (!inputs.pass) failures.push("status refresh: the inputs miss the 001 SC-005 targets");
      if (longest > TASK_MAX_MS) failures.push(`status refresh: a main-thread task of ${r1(longest)} ms`);
      // The panel stayed open and followed the refreshes.
      await until<boolean>(c, "the records of the refreshes in the open panel", `(${SHOWN_SEQUENCES})[0] > ${sequence} && ${ALL_ROWS}`, (v) => v, ACTION_WAIT_MS);

      const { shown, saved, ms } = await saveAs(s, "command-log-saved");
      console.log(`RECORD ${TASK}: Save as wrote ${saved.length} bytes, at most ${Math.round(ms)} ms from Save to the done text`);
      // A command cell can hold a line feed only as a visible escape (plan.md D3), so one line is one record.
      expect({ lines: shown.split("\n").length, sha256: sha256(saved) }).toEqual({ lines: COMMAND_LOG_RECORDS, sha256: sha256(Buffer.from(shown, "utf8")) });

      await apps.end(s);
      expect(profileFiles(profile)).toEqual(filesBefore);
      if (IN_SANDBOX) console.log(`RECORD ${TASK}: Windows Sandbox: the budgets are not checked; missed ${js(failures)}`);
      else expect(failures).toEqual([]);
    },
    caseTimeout(60),
  );

  test.skipIf(reason !== null)(
    "SC-002 and the save size: after a clone with a password in its URL, the records, the panel, Copy all, the saved file of 2 to 8 MiB, and the profile folder hold no password; the saved bytes are the shown text",
    async () => {
      const root = fixtureDir("command-log-secret");
      const repo = join(root, "repo");
      g(root, ["init", "-q", "-b", "main", repo]);
      g(repo, ["commit", "-q", "--no-verify", "--allow-empty", "-m", "c1"]);
      const s = await apps.start(gate.installed!, "command-log-secret", repo);
      const c = s.c;
      const resultOf = async (command: string) => (await s.ipc.body<{ result: Record<string, string> }>(s.ipc.finished(command).at(-1)!)).result;
      const { repositoryId } = await resultOf("choose_repository");
      // The service refuses a search with BUSY while the first history load runs.
      await s.ipc.wait("open_history", 1, ACTION_WAIT_MS);
      await s.ipc.wait("load_history", 1, ACTION_WAIT_MS);
      const { viewId } = await resultOf("open_history");

      // Real records with long arguments: each path search of the History view runs `git rev-list … -- <paths>`. No such path exists, so Git finds nothing.
      // A Cyrillic letter is 1 UTF-16 unit and 2 UTF-8 bytes. The four paths and the fixed arguments stay below `COMMAND_ARGUMENTS_UNITS`, so the log cuts nothing.
      const paths = ["а", "б", "в", "г"].map((letter) => letter.repeat(900));
      const bytes = (rows: Awaited<ReturnType<typeof commandLog>>) => rows.reduce((n, r) => n + Buffer.byteLength(r.arguments.join(" ")), 0);
      const started = performance.now();
      while (bytes(await commandLog(c)) < SAVE_FILL_BYTES) {
        if (performance.now() - started > FILL_MS) throw new Error(`the log holds ${bytes(await commandLog(c))} argument bytes after ${FILL_MS} ms`);
        const reply = await appRequest(c, "searchHistory", { viewId, paths }, { repositoryId });
        expect({ state: reply.state, code: reply.code }).toEqual({ state: "succeeded", code: undefined });
      }

      // The clone comes last, so its record stays in the ring. Port 1 of this computer is closed, so no case needs a network.
      await uia(s.app.pid, "Repository", ControlType.MenuItem, expand);
      await uia(s.app.pid, "Clone…", ControlType.MenuItem, invoke);
      await focusOn(c, `${CLONE}?.querySelector('input[name=url]')`, "the Remote URL field");
      await typeInto(c, `${CLONE}.querySelector('input[name=destination]')`, join(root, "clone"));
      await typeInto(c, `${CLONE}.querySelector('input[name=url]')`, `http://user:${PASSWORD}@127.0.0.1:1/r.git`);
      await until<string | null>(c, "the available Clone button", `${CLONE}.querySelector('button[type=submit]')?.getAttribute('aria-disabled') ?? null`, (v) => v !== "true", ACTION_WAIT_MS);
      await press(c, "Enter");
      await until<boolean>(c, "the failed clone", `!!${CLONE}?.querySelector('[role=alert]')`, (v) => v, ACTION_WAIT_MS);
      await focusOn(c, `${CLONE}.querySelector('button[aria-label="Close clone panel"]')`, "Close clone panel");
      await press(c, "Enter");
      await until<boolean>(c, "the closed clone panel", `${CLONE} === null`, (v) => v);

      await openPanel(c);
      // The redacted URL proves that the search covers the clone record.
      await until<boolean>(c, "the clone row", `((${LIST})?.textContent ?? '').includes(${js(REDACTED)})`, (v) => v, ACTION_WAIT_MS);
      const records = js(await commandLog(c));
      const panel = await c.evaluate<string>(`(${PANEL}).outerHTML`);
      await c.evaluate(SPY);
      await focusOn(c, panelButton(COPY_ALL), COPY_ALL);
      await press(c, "Enter");
      const [copied] = await until<string[]>(c, "the copied log", "window.__copied", (v) => v.length > 0);
      const { shown, saved, ms } = await saveAs(s, "command-log-secret-saved");
      console.log(`RECORD ${TASK}: Save as wrote ${saved.length} bytes, at most ${Math.round(ms)} ms from Save to the done text`);
      expect({ inRange: saved.length >= 2 * MIB && saved.length <= SAVE_TEXT_FILE_BYTES, sha256: sha256(saved) }).toEqual({ inRange: true, sha256: sha256(Buffer.from(shown, "utf8")) });

      await Bun.sleep(STORE_MS);
      await closeApp(apps, s);
      const texts = { records, copied: copied!, saved: saved.toString("utf8") };
      expect(Object.entries(texts).filter(([, text]) => !text.includes(REDACTED)).map(([name]) => name)).toEqual([]);
      expect(Object.entries({ ...texts, panel }).filter(([, text]) => text.includes(PASSWORD)).map(([name]) => name)).toEqual([]);
      const profile = s.env.set.ARBARETO_PROFILE_ROOT;
      const files = readdirSync(profile, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
      expect(files.length).toBeGreaterThan(0);
      const hits: string[] = [];
      for (const f of files) {
        const content = await readEnded(f);
        if (content.includes(PASSWORD) || content.includes(Buffer.from(PASSWORD, "utf16le"))) hits.push(f);
      }
      expect(hits).toEqual([]);
    },
    caseTimeout(40),
  );
});
