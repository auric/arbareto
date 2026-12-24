// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 016 T031 smoke part: the diff view options in the History diff of the packaged app-folder copy (`ARBARETO_APP_DIR`, 012 research.md R7 T041). Spec US1 to US3, plan.md D4, D9. `Local: Windows`, `Local: package`.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the pointer.
// Each expected diff is `git show` with the same `-U<n>` or whitespace option. Pierre renders the rows in the shadow root of its host (`data-line-type`).
// Control mutation: `src/frontend/changes/DiffToolbar.tsx` `step` uses `value.context` in place of `value.context + by`. The case must turn red.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { connectPage, freePort, keyEvents, MOD, type Cdp, type KeyEvent } from "./cdp";
import { appEnv, descendants, findInstalledApp, HISTORY_VIEW, HOOK_LIMIT_MS, PROBE_TIMEOUT_MS, processRecords, readAppFolder, startInstalledApp, WAIT_MS, waitExit, type OwnedProcess } from "./installed-app";
import { close, ControlType, find, invoke, MAX_CALL_MS, MAX_WAIT_MS, setValue, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts"]) printOrigin(helper, import.meta.dir);
for (const source of ["../../src/frontend/changes/DiffToolbar.tsx", "../../src/frontend/history/CommitChanges.tsx"]) printOrigin(source, import.meta.dir);

const TASK = "T031";
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const caseTimeout = (steps: number) => steps * STEP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS;
const KEY_WAIT_MS = 10_000;
const ACTION_WAIT_MS = 30_000;

// ---- App texts (plan.md D9; src/frontend/changes/DiffToolbar.tsx `VIEW_TEXT`) ----

const OPEN_FOLDER = "Open folder… (Ctrl+O)";
const TOOLBAR = "Diff view options";
const WHITESPACE = "Whitespace";
const IGNORE_ALL = "Ignore all whitespace";
// The roving order of the toolbar items (plan.md D4).
const ITEMS = [WHITESPACE, "Fewer context lines", "More context lines", "Show entire file", "Word diff", "Default view"];
const count = (n: number) => (n === 1 ? "1 context line" : `${n} context lines`);
const hunks = (n: number) => `${n} ${n === 1 ? "hunk" : "hunks"}`;

// ---- CDP keys ----

// `cdp.ts` has no End key. winuser.h VK_END is 0x23.
const END: KeyEvent[] = [
  { type: "rawKeyDown", key: "End", code: "End", windowsVirtualKeyCode: 0x23, modifiers: 0 },
  { type: "keyUp", key: "End", code: "End", windowsVirtualKeyCode: 0x23, modifiers: 0 },
];
async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  for (const params of name === "End" ? END : keyEvents(name, modifiers, { typed: true })) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: ${name} mods=${modifiers}`);
}

const js = (value: unknown) => JSON.stringify(value);
const open = (selector: string) => `[...document.querySelectorAll(${js(selector)})].filter((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))`;
const historyList = `document.querySelector('[data-history-list]')`;
const selectedRow = `(document.querySelector('[data-history-list] [role=option][aria-selected=true]')?.dataset.rowId ?? null)`;
const headRow = `(document.querySelector('[data-history-list] [role=option] .badge')?.closest('[role=option]')?.dataset.rowId ?? null)`;
const toolbar = `document.querySelector(${js(`[data-section=historyDiff] [role=toolbar][aria-label="${TOOLBAR}"]`)})`;
const item = (i: number) => `(${toolbar})?.querySelectorAll('[data-toolbar-item]')[${i}]`;
const ACTIVE_NAME = `(document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent.trim() ?? null)`;
const COUNT_TEXT = `((${toolbar})?.querySelector('[data-slot=context-count]')?.textContent ?? null)`;
const HUNK_TEXT = `(document.querySelector('[data-section=historyDiff] [data-slot=diff-header] > span.num')?.textContent ?? null)`;
const MENU = `${open("[role=menu]")}[0]`;
// The rows that Pierre renders: one code cell per row carries `data-line` and `data-line-type`, its gutter cell carries `data-column-number`.
const ROWS = `(() => {
  const body = document.querySelector('[data-section=historyDiff] [data-slot=diff-body]');
  const root = [...(body?.querySelectorAll('*') ?? [])].map((e) => e.shadowRoot).find((r) => r?.querySelector('[data-line-type]')) ?? null;
  if (root === null) return null;
  const rows = [...root.querySelectorAll('[data-line][data-line-type]')].filter((e) => !e.hasAttribute('data-column-number'));
  const out = { context: 0, added: 0, removed: 0, other: 0 };
  for (const r of rows) { const t = r.getAttribute('data-line-type'); if (t === 'context') out.context++; else if (t === 'change-addition') out.added++; else if (t === 'change-deletion') out.removed++; else out.other++; }
  return out;
})()`;

const FACTS = `(() => {
  const text = (e) => (e?.textContent ?? '').trim().slice(0, 300);
  return { active: ${ACTIVE_NAME}, status: text(document.querySelector('[data-slot=status-region] footer')), count: ${COUNT_TEXT}, hunks: ${HUNK_TEXT}, menus: [...document.querySelectorAll('[role=menu]')].map(text) };
})()`;
async function until<T>(c: Cdp, what: string, expression: string, done: (value: T) => boolean, ms = KEY_WAIT_MS): Promise<T> {
  const value = await c.poll<T>(expression, done, ms);
  if (!done(value)) throw new Error(`${what} did not happen within ${ms} ms: ${js(value)} ${js(await c.evaluate<unknown>(FACTS).catch((e) => String(e)))}`);
  return value;
}
async function focusOn(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} shows`, `!!(${expression})`, (v) => v, ACTION_WAIT_MS);
  await c.evaluate(`(${expression}).focus(); true`);
  await until<boolean>(c, `${what} has focus`, `document.activeElement === (${expression})`, (v) => v);
}

describe.skipIf(process.platform !== "win32")("T031 packaged diff view options smoke", () => {
  const owned = new Set<OwnedProcess>();
  const sockets = new Set<Cdp>();
  const stopOwned = async () => {
    for (const c of sockets) c.close();
    sockets.clear();
    for (const app of owned) {
      owned.delete(app);
      app.stop();
      if ((await waitExit(app)) === null) throw new Error(`the app PID ${app.pid} did not exit within ${WAIT_MS} ms of the end`);
    }
  };
  afterEach(stopOwned, HOOK_LIMIT_MS);
  afterAll(async () => {
    await stopOwned();
    close();
  }, HOOK_LIMIT_MS);
  useFixtureRoot();

  // The installed package does not hold feature 016, so the cases run only on an app-folder copy.
  const appDir = process.env.ARBARETO_APP_DIR ? null : "missing capability app-folder: set ARBARETO_APP_DIR to the copied app folder (012 research.md R7 T041)";
  const discovery = appDir === null ? findInstalledApp(readAppFolder) : { skip: appDir };
  const installed = "app" in discovery ? discovery.app : null;
  if (installed !== null) console.log(`APP ${TASK}: exe=${installed.exe} sha256=${installed.sha256}`);
  const others = installed === null ? [] : processRecords().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
  const reason =
    installed === null
      ? (discovery as { skip: string }).skip
      : GIT === null
        ? "Git executable absent"
        : process.env.ARBARETO_LIVE_INPUT !== undefined
          ? "ARBARETO_LIVE_INPUT is set; T031 sends CDP input only"
          : others.length > 0
            ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}`
            : null;
  if (reason !== null) console.log(`SKIP ${TASK} app: ${reason}`);

  const g = (repo: string, args: string[], env: Record<string, string> = {}) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, { env }).toString("utf8");
  const rev = (repo: string, name: string) => g(repo, ["rev-parse", "--verify", "--end-of-options", `${name}^{commit}`]).trim();
  // The Git oracle: the hunk count and the row kinds of `git show` with `options`.
  const oracle = (repo: string, oid: string, options: string[]) => {
    const lines = g(repo, ["show", "--format=", "--no-color", "--no-ext-diff", ...options, oid, "--", "w.txt"]).split("\n");
    const body = lines.slice(lines.findIndex((l) => l.startsWith("@@ ")));
    return {
      hunks: body.filter((l) => l.startsWith("@@ ")).length,
      rows: { context: body.filter((l) => l.startsWith(" ")).length, added: body.filter((l) => l.startsWith("+")).length, removed: body.filter((l) => l.startsWith("-")).length, other: 0 },
    };
  };

  type World = { repo: string; c1: string };
  let builds = 0;
  // p0 adds w.txt with 20 lines. c1 changes the text of line 5 and only the inner whitespace of line 14. Lines 6 to 13 stay, so 3 context lines give two hunks and 4 give one.
  const SMALL = (edit: boolean) => Array.from({ length: 20 }, (_, i) => (edit && i + 1 === 5 ? "LINE 5" : edit && i + 1 === 14 ? "line  14" : `line ${i + 1}`));
  // T043: 1,000 lines. c1 changes each 40th line, so 3 context lines give 25 hunks.
  const LONG = (edit: boolean) => Array.from({ length: 1000 }, (_, i) => (edit && (i + 1) % 40 === 0 ? `LINE ${i + 1}` : `line ${i + 1}`));
  function build(name: string, lines = SMALL): World {
    const repo = join(fixtureDir(`${name}-${++builds}`), "repo");
    mkdirSync(repo, { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"]] as const) g(repo, ["config", key, value]);
    const text = (edit: boolean) => `${lines(edit).join("\n")}\n`;
    let day = 0;
    const commit = (edit: boolean, message: string) => {
      writeFileSync(join(repo, "w.txt"), text(edit));
      g(repo, ["add", "--", "w.txt"]);
      const date = `2026-01-0${++day}T00:00:00+0000`;
      g(repo, ["commit", "-q", "--no-verify", "-m", message], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      return rev(repo, "HEAD");
    };
    commit(false, "p0");
    return { repo, c1: commit(true, "c1") };
  }

  async function use<T>(element: Promise<Element>, body: (element: Element) => T): Promise<T> {
    const found = await element;
    try {
      return body(found);
    } finally {
      found.release();
    }
  }
  const uia = <T>(pid: number, name: string, type: number | undefined, body: (element: Element) => T) => use(find(pid, name, MAX_WAIT_MS, type), body);

  type Session = { app: OwnedProcess; c: Cdp; w: World };
  let starts = 0;
  async function session(label: string, w: World): Promise<Session> {
    if (!isAbsolute(w.repo) || relative(FIXTURE_ROOT, w.repo).startsWith("..")) throw new Error(`the repository is outside the fixture root: ${js(w.repo)}`);
    const top = g(w.repo, ["rev-parse", "--show-toplevel"]).trim();
    const env = appEnv(fixtureDir(`${label}-${++starts}-app`), false);
    const port = freePort();
    env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    const app = startInstalledApp(installed!, env);
    owned.add(app);
    console.log(`STARTED ${TASK}: ${app.pid} ${label} port=${port} profile=${env.set.ARBARETO_PROFILE_ROOT}`);
    await uia(app.pid, "Select Git", ControlType.Button, invoke);
    const c = await connectPage(port, MAX_WAIT_MS);
    sockets.add(c);
    await uia(app.pid, "Use this Git", undefined, invoke);
    await uia(app.pid, OPEN_FOLDER, undefined, invoke);
    await uia(app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, w.repo));
    await uia(app.pid, "Select Folder", ControlType.Button, invoke);
    try {
      await until<string | null>(c, "the open repository", `document.querySelector('button[aria-keyshortcuts="Control+R"]')?.getAttribute('aria-label') ?? null`, (v) => v === `${basename(top)}, ${top}`, ACTION_WAIT_MS);
    } catch (error) {
      for (const r of descendants(app.pid)) console.log(`CHILD ${TASK}: ${r.pid} ${r.name} ${js(r.commandLine?.slice(0, 400) ?? null)}`);
      throw error;
    }
    if (await c.evaluate<boolean>(`document.querySelector('[data-view="history"]')?.hidden !== false`)) await uia(app.pid, HISTORY_VIEW, ControlType.Button, invoke);
    await until<boolean>(c, "the History rows", `document.querySelector('[data-view="history"]')?.hidden === false && ${headRow} === ${js(w.c1)}`, (v) => v, ACTION_WAIT_MS);
    return { app, c, w };
  }
  async function end(s: Session): Promise<void> {
    s.c.close();
    sockets.delete(s.c);
    s.app.stop();
    owned.delete(s.app);
    expect(await waitExit(s.app)).not.toBeNull();
  }

  // The header hunk count and the Pierre rows equal the Git oracle of `options`.
  async function diffEquals(s: Session, what: string, options: string[]): Promise<void> {
    const want = oracle(s.w.repo, s.w.c1, options);
    await until<string | null>(s.c, `the hunk count of ${what}`, HUNK_TEXT, (v) => v === hunks(want.hunks), ACTION_WAIT_MS);
    const rows = await until<unknown>(s.c, `the rows of ${what}`, ROWS, (v) => js(v) === js(want.rows), ACTION_WAIT_MS);
    console.log(`DIFF ${TASK}: ${what}: ${hunks(want.hunks)} ${js(rows)}`);
  }

  test.skipIf(reason !== null)(
    "US1 to US3, D4: the toolbar walk by keyboard; More and Fewer change the context lines and the diff equals git show -U4 and -U3; the Whitespace menu by keyboard applies Ignore all whitespace and the diff equals git show -w",
    async () => {
      const w = build("options");
      const s = await session("options", w);
      try {
        await focusOn(s.c, historyList, "the History list");
        // The Working directory and Index rows come before the commit rows.
        await press(s.c, "Home");
        for (let i = 0; i < 4 && (await s.c.evaluate<string | null>(selectedRow)) !== w.c1; i++) await press(s.c, "ArrowDown");
        await until<string | null>(s.c, "the selected c1", selectedRow, (v) => v === w.c1);
        await until<string | null>(s.c, "the context count", COUNT_TEXT, (v) => v === count(3), ACTION_WAIT_MS);
        const three = oracle(w.repo, w.c1, ["-U3"]);
        expect(three.hunks).toBe(2);
        await diffEquals(s, "the default view", ["-U3"]);

        // Plan.md D4: one Tab stop with roving focus. Right wraps, Home and End go to the ends.
        await focusOn(s.c, item(0), "the Whitespace button");
        const walk: string[] = [await s.c.evaluate<string>(ACTIVE_NAME)];
        for (let i = 0; i < ITEMS.length; i++) {
          await press(s.c, "ArrowRight");
          walk.push(await until<string>(s.c, `the toolbar item ${i + 1}`, ACTIVE_NAME, (v) => v === ITEMS[(i + 1) % ITEMS.length]));
        }
        expect(walk).toEqual([...ITEMS, ITEMS[0]!]);
        await press(s.c, "End");
        await until<string>(s.c, "End on the toolbar", ACTIVE_NAME, (v) => v === ITEMS.at(-1)!);
        await press(s.c, "Home");
        await until<string>(s.c, "Home on the toolbar", ACTIVE_NAME, (v) => v === WHITESPACE);

        // More by Enter: 4 context lines join the two hunks (git show -U4).
        await press(s.c, "ArrowRight");
        await press(s.c, "ArrowRight");
        await until<string>(s.c, "the focus on More", ACTIVE_NAME, (v) => v === ITEMS[2]);
        await press(s.c, "Enter");
        await until<string | null>(s.c, "4 context lines", COUNT_TEXT, (v) => v === count(4), ACTION_WAIT_MS);
        expect(oracle(w.repo, w.c1, ["-U4"]).hunks).toBe(1);
        await diffEquals(s, "4 context lines", ["-U4"]);
        await press(s.c, "ArrowLeft");
        await until<string>(s.c, "the focus on Fewer", ACTIVE_NAME, (v) => v === ITEMS[1]);
        await press(s.c, "Enter");
        await until<string | null>(s.c, "3 context lines", COUNT_TEXT, (v) => v === count(3), ACTION_WAIT_MS);
        await diffEquals(s, "3 context lines again", ["-U3"]);

        // The Whitespace menu: Enter opens it, Down moves to the item, Enter applies it.
        await press(s.c, "Home");
        await until<string>(s.c, "the focus on Whitespace", ACTIVE_NAME, (v) => v === WHITESPACE);
        await press(s.c, "Enter");
        await until<string | null>(s.c, "the Whitespace menu", `(${MENU})?.getAttribute('aria-label') ?? null`, (v) => v === WHITESPACE);
        const radio = `[...((${MENU})?.querySelectorAll('[role=menuitemradio]') ?? [])].find((e) => e.textContent.trim() === ${js(IGNORE_ALL)})`;
        for (let i = 0; i < 6 && !(await s.c.evaluate<boolean>(`!!(${radio}) && document.activeElement === (${radio})`)); i++) await press(s.c, "ArrowDown");
        await until<boolean>(s.c, `the focus on ${IGNORE_ALL}`, `document.activeElement === (${radio})`, (v) => v);
        await press(s.c, "Enter");
        if (await s.c.evaluate<boolean>(`!!(${MENU})`)) await press(s.c, "Escape");
        await until<string | null>(s.c, "the Whitespace button name", `(${item(0)})?.getAttribute('aria-label') ?? null`, (v) => v === `${WHITESPACE}: ${IGNORE_ALL}`, ACTION_WAIT_MS);
        expect(oracle(w.repo, w.c1, ["-U3", "-w"]).hunks).toBe(1);
        await diffEquals(s, IGNORE_ALL, ["-U3", "-w"]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  // T043, plan.md D4 and the hunk steps. This case has never run. It needs a packaged build that holds T043.
  // Control mutation: `src/frontend/changes/line-keeper.ts` `enter` returns null. The case must turn red.
  test.skipIf(reason !== null)(
    "D4: the first changed line of the selected hunk keeps its place over More, Show entire file, and Word diff in a long diff; no frame shows the line at another place, and the History list and the window do not scroll",
    async () => {
      const LINE = 480;
      const PLACE = 40;
      // The place comes back after a write of `scrollTop`, which WebView2 rounds to device pixels.
      const near = (v: number | null) => v !== null && Math.abs(v - PLACE) <= 2;
      const BOX = `document.querySelector('[data-section=historyDiff] [data-slot=diff-body] .overflow-auto')`;
      const LINES = `[...(${BOX}?.querySelectorAll('*') ?? [])].map((e) => e.shadowRoot).find((r) => r?.querySelector('[data-line-type]'))`;
      const ROW = `(${LINES}?.querySelector('[data-line="${LINE}"][data-line-type="change-deletion"]') ?? [...(${BOX}?.querySelectorAll('[data-slot=word-row]') ?? [])].find((e) => e.textContent.includes('LINE') && e.textContent.includes('${LINE}')) ?? null)`;
      const TOP = `(() => { const row = ${ROW}; return row === null ? null : row.getBoundingClientRect().top - ${BOX}.getBoundingClientRect().top; })()`;
      const w = build("keep-line", LONG);
      expect(oracle(w.repo, w.c1, ["-U3"]).hunks).toBe(25);
      const s = await session("keep-line", w);
      try {
        await focusOn(s.c, historyList, "the History list");
        await press(s.c, "Home");
        for (let i = 0; i < 4 && (await s.c.evaluate<string | null>(selectedRow)) !== w.c1; i++) await press(s.c, "ArrowDown");
        await until<string | null>(s.c, "the selected c1", selectedRow, (v) => v === w.c1);
        await until<string | null>(s.c, "25 hunks", HUNK_TEXT, (v) => v === hunks(25), ACTION_WAIT_MS);
        const next = `[...document.querySelectorAll('[data-section=historyDiff] [data-slot=diff-header] button')].find((b) => b.getAttribute('aria-label') === 'Next hunk')`;
        await until<boolean>(s.c, "the Next hunk button", `!!(${next})`, (v) => v);
        for (let i = 0; i < LINE / 40; i++) await s.c.evaluate(`(${next}).click(); true`);
        // Each hunk step brings its hunk into view.
        await until<boolean>(s.c, `the row of line ${LINE} in view`, `(() => { const top = ${TOP}; return top !== null && top >= 0 && top < ${BOX}.clientHeight; })()`, (v) => v, ACTION_WAIT_MS);
        await until<number | null>(s.c, "the place of the row", `(() => { const top = ${TOP}; if (top !== null && Math.abs(top - ${PLACE}) > 1) ${BOX}.scrollTop += top - ${PLACE}; return top; })()`, near);
        const still = `({ list: ${historyList}.scrollTop, x: window.scrollX, y: window.scrollY })`;
        const before = await s.c.evaluate<unknown>(still);
        // One sample per frame, at most 1,200: the place of the row, and whether the region shows no row. Pierre 1.5.1 renders its old window in the first frame, so the region can be blank for 2 frames. The sample before the first frame is blank too.
        const SAMPLE = `(() => { const id = (window.__t043 = (window.__t043 ?? 0) + 1); const out = (window.__t043Out = []); const step = () => { if (window.__t043 !== id || out.length >= 1200) return; const box = ${BOX}; if (box) { const { top, bottom } = box.getBoundingClientRect(); const blank = ![...(${LINES}?.querySelectorAll('[data-line]') ?? box.querySelectorAll('[data-slot=word-row]'))].some((e) => { const r = e.getBoundingClientRect(); return r.bottom > top && r.top < bottom; }); out.push({ top: ${TOP}, blank }); } requestAnimationFrame(step); }; requestAnimationFrame(step); return true; })()`;
        // Item 2 is More, 3 is Show entire file, and 4 is Word diff. The word step runs without the entire file: its rows have no line numbers.
        for (const [what, index, options] of [["4 context lines", 2, ["-U4"]], ["the entire file", 3, ["-U20000"]], ["4 context lines again", 3, ["-U4"]], ["the word diff", 4, null], ["no word diff", 4, ["-U4"]]] as const) {
          await s.c.evaluate(SAMPLE);
          await s.c.evaluate(`(${item(index)}).click(); true`);
          if (options === null) await until<boolean>(s.c, what, `!!${BOX}?.querySelector('[data-slot=word-row]')`, (v) => v, ACTION_WAIT_MS);
          else await until<string | null>(s.c, what, HUNK_TEXT, (v) => v === hunks(oracle(w.repo, w.c1, [...options]).hunks), ACTION_WAIT_MS);
          await until<number | null>(s.c, `the place of the row with ${what}`, TOP, near, ACTION_WAIT_MS);
          const samples = await s.c.evaluate<{ top: number | null; blank: boolean }[]>("(window.__t043 = 0, window.__t043Out)");
          console.log(`KEEP ${TASK}: ${what}: ${js(samples.filter((x, i) => js(x) !== js(samples[i - 1])))}`);
          expect(samples.length).toBeGreaterThan(0);
          expect(samples.filter((x) => !x.blank && !near(x.top))).toEqual([]);
          expect(samples.filter((x) => x.blank).length).toBeLessThanOrEqual(3);
          expect(await s.c.evaluate<unknown>(still)).toEqual(before);
        }
      } finally {
        await end(s);
      }
    },
    caseTimeout(60),
  );
});
