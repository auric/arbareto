// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 T055 smoke part: the Git command log panel by keyboard in the packaged app-folder copy (`ARBARETO_APP_DIR`). Spec FR-004 to FR-006; plan.md D4, "Texts" "Command log". `Local: package`.
// This file does not cover the 1,000-record paint budget, Save as…, or the T2 cut line. The DOM tests in tests/contracts/command-log-panel.test.tsx cover the cut line.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the pointer.
// The oracle of each record is `readCommandLog`. The commit argv comes from src/git-service/commands.ts `commitArgs` with no options.
// 018 plan.md gives no focus target after Close. 004 plan.md "Docked panel": Escape or Cancel restores the earlier focus. 001 plan.md "Keyboard and focus" Menu bar row: the focus returns to the control that had it before the menu bar. So Escape and Close return the focus to the History list.
// The clipboard belongs to the user. Ctrl+C goes to a CDP spy on `navigator.clipboard.writeText`, so the OS clipboard does not change.
// Control: Clear does not send `clearCommandLog` (CommandLogPanel.tsx `clear` resolves `succeeded` without the bridge call). The panel still empties, and the `readCommandLog` step after Clear turns red.

import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { sha256 } from "../git/git-oracle";
import { printOrigin } from "../origin";
import { appGate, commandLog, js, START_MS, uia, until, useApps, ACTION_WAIT_MS, END_MS } from "./autofetch-app";
import { keyEvents, MOD, type Cdp } from "./cdp";
import { COMMIT_VIEW, HISTORY_VIEW, SETTLED } from "./installed-app";
import { ControlType, invoke } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts", "./autofetch-app.ts"]) printOrigin(helper, import.meta.dir);
for (const source of ["../../src/frontend/tools/CommandLogPanel.tsx", "../../src/frontend/components/docked-panel.tsx", "../../src/git-service/command-log.ts", "../../src/git-service/commands.ts"]) printOrigin(source, import.meta.dir);

const TASK = "018-T055";
const KEY_WAIT_MS = 10_000;
const CASE_MS = START_MS + 600_000;
const WALK = 12;

// ---- App texts (plan.md "Texts" "Command log") ----

const MENU_ITEM = "Git command log";
const TITLE = "Git command log";
const CLEAR = "Clear";
const CLOSE = "Close";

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
const HISTORY_LIST = `document.querySelector('[data-history-list]')`;
const ON_HISTORY_LIST = `!!document.activeElement?.hasAttribute('data-history-list')`;
const FIELD = `document.querySelector('textarea[aria-label="Commit message"]')`;
const ACTIVE_TEXT = `(document.activeElement?.textContent ?? '').trim()`;
const MENUBAR_ITEM = `!!document.activeElement?.closest('[role=menubar]')`;
const SPY = `(() => { window.__copied = []; Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: (t) => { window.__copied.push(t); return Promise.resolve(); } }); return true; })()`;

async function focusOn(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} shows`, `!!(${expression})`, (v) => v, ACTION_WAIT_MS);
  await c.evaluate(`(${expression}).focus(); true`);
  await until<boolean>(c, `${what} has focus`, `document.activeElement === (${expression})`, (v) => v, KEY_WAIT_MS);
}

describe.skipIf(process.platform !== "win32")("018 T055 packaged Git command log smoke", () => {
  // Bun 1.4.5 runs `afterAll` hooks in declaration order. `useApps` must come before the fixture root removal.
  const apps = useApps(TASK);
  useFixtureRoot();
  const gate = appGate(TASK);
  const reason = gate.reason ?? (GIT === null ? "Git executable absent" : null);
  if (reason !== null) console.log(`SKIP ${TASK} app: ${reason}`);
  const g = (cwd: string, args: string[]) => ownedGit(GIT!, FIXTURE_ROOT, cwd, args).toString("utf8");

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

      // The opener: the History list, one Tab stop with `aria-activedescendant`. F10 moves the focus to the menu bar, and the menu bar keeps the control before it.
      await uia(s.app.pid, HISTORY_VIEW, ControlType.Button, invoke);
      await until<boolean>(c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
      const openPanel = async (): Promise<void> => {
        await focusOn(c, HISTORY_LIST, "the History list");
        await press(c, "F10");
        await until<boolean>(c, "the focus on the menu bar", MENUBAR_ITEM, (v) => v);
        for (let i = 0; i < WALK && (await c.evaluate<string>(ACTIVE_TEXT)) !== "View"; i++) await press(c, "ArrowRight");
        await until<string>(c, "the focus on View", ACTIVE_TEXT, (v) => v === "View");
        await press(c, "ArrowDown");
        for (let i = 0; i < WALK && (await c.evaluate<string>(ACTIVE_TEXT)) !== MENU_ITEM; i++) await press(c, "ArrowDown");
        await until<string>(c, `the focus on ${MENU_ITEM}`, ACTIVE_TEXT, (v) => v === MENU_ITEM);
        await press(c, "Enter");
        await until<boolean>(c, "the open panel", `!!(${LIST})`, (v) => v, ACTION_WAIT_MS);
      };

      await openPanel();
      // The commit row shows the service argv as one command line (plan.md D3).
      await until<boolean>(c, "the commit row", `!!(${row(commit!.sequence)})`, (v) => v, ACTION_WAIT_MS);
      const commitCells = await c.evaluate<string[]>(cells(row(commit!.sequence)));
      expect(commitCells.slice(1)).toEqual([commit!.repository ?? "", COMMIT_LINE, "0", "Exited", `${commit!.durationMs} ms`]);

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

      // Escape closes the panel, and the focus returns to the History list.
      await press(c, "Escape");
      await until<boolean>(c, "the closed panel", `!(${PANEL})`, (v) => v);
      await until<boolean>(c, "the focus on the History list after Escape", ON_HISTORY_LIST, (v) => v);

      // Clear: no row and no `readCommandLog` record at or below the last sequence before Clear. Background reads can add newer records.
      await openPanel();
      await until<boolean>(c, "the rows", `(${SHOWN_SEQUENCES}).length > 0`, (v) => v, ACTION_WAIT_MS);
      const lastBeforeClear = Math.max(...(await commandLog(c)).map((r) => r.sequence));
      await focusOn(c, panelButton(CLEAR), CLEAR);
      await press(c, "Enter");
      await until<number[]>(c, "the cleared rows", SHOWN_SEQUENCES, (v) => v.every((n) => n > lastBeforeClear));
      console.log(`OBSERVATION ${TASK}: focus after Clear ${js(await c.evaluate<unknown>(`(() => { const a = document.activeElement; return a === document.body ? 'body' : (a?.getAttribute('aria-label') ?? (a?.tagName + ' ' + (a?.textContent ?? '').trim().slice(0, 40))); })()`))}`);
      const after = await commandLog(c);
      expect(after.filter((r) => r.sequence <= lastBeforeClear).map((r) => r.sequence)).toEqual([]);

      // Close returns the focus to the History list.
      await focusOn(c, panelButton(CLOSE), CLOSE);
      await press(c, "Enter");
      await until<boolean>(c, "the closed panel", `!(${PANEL})`, (v) => v);
      await until<boolean>(c, "the focus on the History list after Close", ON_HISTORY_LIST, (v) => v);

      expect(sha256(readFileSync(s.env.set.GIT_CONFIG_GLOBAL))).toBe(globalBefore);
    },
    CASE_MS + END_MS,
  );
});
