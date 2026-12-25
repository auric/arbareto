// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T038 and T041: History navigation in the packaged app-folder copy (`ARBARETO_APP_DIR`, 012 research.md R7 T041). Spec FR-010 to FR-065. `Local: Windows`, `Local: package`.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the pointer.
// Each expected row set is `git rev-list` with the plan.md D5 and D8 options. Each expected text is a plan.md "Texts" line.
// Control mutation: `src/frontend/views/HistoryView.tsx` `onNavigate?.(action)` becomes `onNavigate?.("back")`. The Go to and Back/Forward case must turn red.
// Control mutations for app builds: in `src/frontend/state/history-view.ts`, `localDayEnd` gets the hour 22 (the date case), and `setRefs([ref])` of `ReferencesSidebar.tsx` gets `[]` (the sidebar scope case).
// The T041 case prints `OBSERVATION T041` with the WebView2 version. 012 research.md R7 cites the engine source: Chromium `ui/base/ime/win/tsf_bridge.cc` disables the TSF context for `TEXT_INPUT_TYPE_NONE`.
// SC-012: `session` takes the digest of every repository file before the app starts, and `end` compares it after the app exits.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { release } from "node:os";
import { basename, isAbsolute, join, relative } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { repositoryDigest } from "../git/history-fixtures";
import { processEntries } from "../git/win32";
import { printOrigin } from "../origin";
import { connectPage, freePort, keyEvents, MOD, showReferences, type Cdp, type KeyEvent } from "./cdp";
import { appEnv, descendants, findInstalledApp, HISTORY_VIEW, HOOK_LIMIT_MS, powershellJson, PROBE_TIMEOUT_MS, readAppFolder, selectGit, startInstalledApp, WAIT_MS, waitExit, type OwnedProcess } from "./installed-app";
import { close, ControlType, expand, find, invoke, MAX_CALL_MS, MAX_WAIT_MS, setValue, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts"]) printOrigin(helper, import.meta.dir);
for (const source of ["../../src/frontend/history/HistoryList.tsx", "../../src/frontend/history/GoToCommit.tsx", "../../src/frontend/history/FilterOptions.tsx", "../../src/frontend/views/HistoryView.tsx", "../../src/frontend/refs/ReferencesSidebar.tsx", "../../src/frontend/state/history-view.ts"]) printOrigin(source, import.meta.dir);

const TASK = "T038";
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const caseTimeout = (steps: number) => steps * STEP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS;
const KEY_WAIT_MS = 10_000;
const ACTION_WAIT_MS = 30_000;
const WALK = 20;

// ---- App texts (plan.md "Texts"; src/frontend/history/nav-texts.ts) ----

const OPEN_FOLDER = "Open folder… (Ctrl+O)";
const GO_TO_FIELD = "Commit ID or reference";
const FILTER_OPTIONS = "Filter options";
const CLEAR_AUTHOR = "Clear author filter";
const FIRST_PARENT = "First parent only";
const COMMITTED_FROM = "Committed on or after";
const COMMITTED_TO = "Committed on or before";
const CLEAR_DATE = "Clear date filter";
const SHOW_BRANCH = "Show only this branch's history";
const SHOW_TAG = "Show only this tag's history";
const SHOW_ALL = "Show all branches";
const FROM_TOP = "Search continued from the top.";

// ---- CDP keys ----

// `cdp.ts` has no G, I, or X key. winuser.h VK_G is 0x47, VK_I is 0x49, VK_X is 0x58. The event order is the one of `keyEvents`.
const LOCAL_KEYS: Record<string, { key: string; code: string; vk: number }> = { g: { key: "g", code: "KeyG", vk: 0x47 }, i: { key: "i", code: "KeyI", vk: 0x49 }, x: { key: "x", code: "KeyX", vk: 0x58 } };
const HELD = [
  { bit: MOD.Alt, key: "Alt", code: "AltLeft", vk: 0x12 },
  { bit: MOD.Ctrl, key: "Control", code: "ControlLeft", vk: 0x11 },
  { bit: MOD.Shift, key: "Shift", code: "ShiftLeft", vk: 0x10 },
];
function eventsOf(name: string, modifiers = 0): KeyEvent[] {
  const k = LOCAL_KEYS[name];
  if (k === undefined) return keyEvents(name, modifiers, { typed: true });
  const held = HELD.filter((m) => modifiers & m.bit);
  const event = (type: KeyEvent["type"], m: { key: string; code: string; vk: number }, bits: number): KeyEvent => ({ type, key: m.key, code: m.code, windowsVirtualKeyCode: m.vk, modifiers: bits });
  return [...held.map((m) => event("rawKeyDown", m, modifiers)), event("rawKeyDown", k, modifiers), event("keyUp", k, modifiers), ...held.toReversed().map((m) => event("keyUp", m, 0))];
}
async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  for (const params of eventsOf(name, modifiers)) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: ${name} mods=${modifiers}`);
}

const js = (value: unknown) => JSON.stringify(value);
const open = (selector: string) => `[...document.querySelectorAll(${js(selector)})].filter((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))`;
const historyList = `document.querySelector('[data-history-list]')`;
const selectedRow = `(document.querySelector('[data-history-list] [role=option][aria-selected=true]')?.dataset.rowId ?? null)`;
const headRow = `(document.querySelector('[data-history-list] [role=option] .badge')?.closest('[role=option]')?.dataset.rowId ?? null)`;
const commitRows = `[...document.querySelectorAll('[data-history-list] [role=option]')].map((e) => e.dataset.rowId).filter((id) => /^[0-9a-f]{40}$/.test(id ?? ''))`;
const goToPopup = `${open("[data-slot=go-to-commit]")}[0]`;
const filterPopup = `${open("[data-slot=filter-options]")}[0]`;
const chipText = (slot: string) => `(document.querySelector('[data-slot=${slot}-chip] span.truncate')?.textContent ?? null)`;
const FIND = `(() => { const f = document.querySelector('[data-slot=find]'); return f === null ? null : [...f.children].map((e) => e.textContent); })()`;
const buttonNamed = (label: string) => `document.querySelector(${js(`button[aria-label="${label}"]`)})`;
const fieldOf = (label: string) => `document.getElementById([...((${filterPopup})?.querySelectorAll('label') ?? [])].find((l) => l.textContent === ${js(label)})?.htmlFor ?? '')`;
const MENU = `${open("[role=menu]")}[0]`;
const menuItem = (label: string) => `[...((${MENU})?.querySelectorAll('[role=menuitem]') ?? [])].find((i) => i.querySelector('[data-slot=menu-label]')?.textContent === ${js(label)})`;
// src/frontend/refs/ReferencesSidebar.tsx: an entry row name starts with the name and the noun.
const refRow = (name: string, noun: "tag" | "local branch") => `[...document.querySelectorAll('[role=treeitem]')].find((e) => (e.getAttribute('aria-label') ?? '').startsWith(${js(`${name}, ${noun}`)}))`;
// The page waits for the end of every running animation, then for one frame.
const settle = (c: Cdp) => c.evaluate(`Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))).then(() => new Promise((done) => requestAnimationFrame(() => done(true))))`);
// Each composition and key event in the capture phase, with the fields that the find keys read.
const ARM_IME = `(() => { window.__t041 = []; for (const type of ['keydown', 'compositionstart', 'compositionupdate', 'compositionend']) window.addEventListener(type, (e) => window.__t041.push({ type: e.type, key: e.key ?? null, isComposing: e.isComposing ?? null, inList: e.target?.closest?.('[data-history-list]') != null }), true); return true; })()`;

const FACTS = `(() => {
  const text = (e) => (e?.textContent ?? '').trim().slice(0, 300);
  const a = document.activeElement;
  return { active: a === null ? null : (a.getAttribute('aria-label') ?? a.tagName + ' ' + text(a).slice(0, 60)), status: text(document.querySelector('[data-slot=status-region] footer')), selected: ${selectedRow}, find: ${FIND} };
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

describe.skipIf(process.platform !== "win32")("T038 packaged History navigation smoke", () => {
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

  const discovery = findInstalledApp(readAppFolder);
  const installed = "app" in discovery ? discovery.app : null;
  if (installed !== null) console.log(`APP ${TASK}: exe=${installed.exe} sha256=${installed.sha256}`);
  const others = installed === null ? [] : processEntries().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
  const reason =
    installed === null
      ? (discovery as { skip: string }).skip
      : GIT === null
        ? "Git executable absent"
        : process.env.ARBARETO_LIVE_INPUT !== undefined
          ? "ARBARETO_LIVE_INPUT is set; T038 sends CDP input only"
          : others.length > 0
            ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}`
            : null;
  if (reason !== null) console.log(`SKIP ${TASK} app: ${reason}`);

  const g = (repo: string, args: string[], env: Record<string, string> = {}) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, { env }).toString("utf8");
  const rev = (repo: string, name: string) => g(repo, ["rev-parse", "--verify", "--end-of-options", `${name}^{commit}`]).trim();
  const revList = (repo: string, args: string[]) => g(repo, ["rev-list", "--date-order", ...args, "HEAD"]).split("\n").filter((l) => l !== "");

  // `a4` is the HEAD commit: `session` waits for its row.
  type Shown = { repo: string; a4: string };
  type World = Shown & { a1: string; s1: string; a2: string; m: string; a3: string };
  let builds = 0;
  // main: a1 (Alice) - a2 "fix one" (Alice, tag v1.0) - m (merge of side) - a3 (Bob) - a4 "fix two" (Alice). side: a1 - s1 "fix side" (Bob). The side branch is deleted after the merge.
  function build(name: string): World {
    const repo = join(fixtureDir(`${name}-${++builds}`), "repo");
    mkdirSync(repo, { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"]] as const) g(repo, ["config", key, value]);
    let day = 0;
    const dated = (who: "Alice" | "Bob") => {
      const date = `2026-01-0${++day}T00:00:00+0000`;
      return { GIT_AUTHOR_NAME: who, GIT_AUTHOR_EMAIL: `${who.toLowerCase()}@example.org`, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
    };
    const commit = (file: string, message: string, who: "Alice" | "Bob") => {
      writeFileSync(join(repo, file), `${message}\n`);
      g(repo, ["add", "--", file]);
      g(repo, ["commit", "-q", "--no-verify", "-m", message], dated(who));
      return rev(repo, "HEAD");
    };
    const a1 = commit("a.txt", "alpha", "Alice");
    g(repo, ["switch", "-q", "-c", "side"]);
    const s1 = commit("s.txt", "fix side", "Bob");
    g(repo, ["switch", "-q", "main"]);
    const a2 = commit("b.txt", "fix one", "Alice");
    g(repo, ["tag", "-a", "-m", "v1.0", "v1.0"], dated("Alice"));
    g(repo, ["merge", "-q", "--no-ff", "--no-verify", "-m", "merge side", "side"], dated("Alice"));
    const m = rev(repo, "HEAD");
    g(repo, ["branch", "-q", "-D", "side"]);
    const a3 = commit("c.txt", "bravo", "Bob");
    const a4 = commit("d.txt", "fix two", "Alice");
    return { repo, a1, s1, a2, m, a3, a4 };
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

  type Session = { app: OwnedProcess; c: Cdp; w: Shown; digest: string };
  let starts = 0;
  async function session(label: string, w: Shown): Promise<Session> {
    if (!isAbsolute(w.repo) || relative(FIXTURE_ROOT, w.repo).startsWith("..")) throw new Error(`the repository is outside the fixture root: ${js(w.repo)}`);
    const top = g(w.repo, ["rev-parse", "--show-toplevel"]).trim();
    const env = appEnv(fixtureDir(`${label}-${++starts}-app`), false);
    const digest = repositoryDigest(w.repo);
    const port = freePort();
    env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    const app = startInstalledApp(installed!, env);
    owned.add(app);
    console.log(`STARTED ${TASK}: ${app.pid} ${label} port=${port} profile=${env.set.ARBARETO_PROFILE_ROOT}`);
    await selectGit(app.pid);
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
    await until<boolean>(c, "the History rows", `document.querySelector('[data-view="history"]')?.hidden === false && ${headRow} === ${js(w.a4)}`, (v) => v, ACTION_WAIT_MS);
    return { app, c, w, digest };
  }
  async function end(s: Session): Promise<void> {
    s.c.close();
    sockets.delete(s.c);
    s.app.stop();
    owned.delete(s.app);
    expect(await waitExit(s.app)).not.toBeNull();
    // Spec SC-012: every file of the worktree and of `.git` keeps its bytes.
    expect({ repository: repositoryDigest(s.w.repo) }).toEqual({ repository: s.digest });
    console.log(`SC-012 ${TASK}: repository sha256=${s.digest} before and after`);
  }

  // Selects `oid` by keyboard: Home, then Down. Each step is a `step` selection, so it enters the navigation list (plan.md D4).
  async function selectRow(s: Session, oid: string): Promise<void> {
    await focusOn(s.c, historyList, "the History list");
    await press(s.c, "Home");
    for (let i = 0, at = await s.c.evaluate<string | null>(selectedRow); i < WALK && at !== oid; i++) {
      await press(s.c, "ArrowDown");
      const before = at;
      at = await s.c.poll<string | null>(selectedRow, (v) => v !== before, KEY_WAIT_MS);
    }
    await until<string | null>(s.c, `the selected row ${oid}`, selectedRow, (v) => v === oid);
  }
  async function rowsEqual(s: Session, what: string, expected: string[]): Promise<void> {
    const rows = await until<string[]>(s.c, `the rows of ${what}`, commitRows, (v) => js(v) === js(expected), ACTION_WAIT_MS);
    console.log(`ROWS ${TASK}: ${what}: ${rows.length} rows`);
    expect({ what, rows }).toEqual({ what, rows: expected });
  }

  test.skipIf(reason !== null)(
    "FR-010 to FR-026: Ctrl+Shift+G resolves the annotated tag v1.0 and selects its commit; Alt+Left and Alt+Right step Back and Forward with no page navigation; the Back button by Enter",
    async () => {
      const w = build("go-to");
      const s = await session("go-to", w);
      try {
        const mark = crypto.randomUUID();
        await s.c.evaluate(`(window.__t038Mark = ${js(mark)}, true)`);
        await selectRow(s, w.a3);
        // Plan.md D11: Ctrl+Shift+G acts in the History view outside editable fields. The popover focuses its field (GoToCommit.tsx `initialFocus`).
        await press(s.c, "g", MOD.Ctrl | MOD.Shift);
        await until<boolean>(s.c, "the Go to popover with its field focused", `!!(${goToPopup}) && document.activeElement?.closest('label')?.textContent === ${js(GO_TO_FIELD)}`, (v) => v);
        await s.c.send("Input.insertText", { text: "v1.0" });
        await press(s.c, "Enter");
        // Plan.md D2: the oracle is `rev-parse --verify v1.0^{commit}`.
        const target = rev(w.repo, "v1.0");
        expect(target).toBe(w.a2);
        await until<string | null>(s.c, "the Go to selection", selectedRow, (v) => v === target, ACTION_WAIT_MS);
        await until<boolean>(s.c, "the closed Go to popover with the focus on its button", `!(${goToPopup}) && document.activeElement === (${buttonNamed("Go to commit")})`, (v) => v);
        await focusOn(s.c, historyList, "the History list");
        await press(s.c, "ArrowLeft", MOD.Alt);
        await until<string | null>(s.c, "Back by Alt+Left", selectedRow, (v) => v === w.a3);
        await press(s.c, "ArrowRight", MOD.Alt);
        await until<string | null>(s.c, "Forward by Alt+Right", selectedRow, (v) => v === target);
        await focusOn(s.c, buttonNamed("Back"), "the Back button");
        expect(await s.c.evaluate<string | null>(`document.activeElement.getAttribute('aria-keyshortcuts')`)).toBe("Alt+ArrowLeft");
        await press(s.c, "Enter");
        await until<string | null>(s.c, "Back by the button", selectedRow, (v) => v === w.a3);
        // Plan.md D11: each handler calls `preventDefault`, so WebView2 starts no page navigation.
        expect(await s.c.evaluate<string | null>(`window.__t038Mark ?? null`)).toBe(mark);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  test.skipIf(reason !== null)(
    "FR-031, FR-040: Filter options by author equal rev-list --author; the chip clears it; First parent only equals rev-list --first-parent",
    async () => {
      const w = build("filter");
      const s = await session("filter", w);
      try {
        await rowsEqual(s, "all commits", revList(w.repo, []));
        await focusOn(s.c, buttonNamed(FILTER_OPTIONS), "the Filter options button");
        await press(s.c, "Enter");
        await until<boolean>(s.c, "the Filter options popover with Author focused", `!!(${filterPopup}) && document.activeElement?.tagName === 'INPUT' && document.querySelector('label[for="' + document.activeElement.id + '"]')?.textContent === 'Author'`, (v) => v);
        await s.c.send("Input.insertText", { text: "bob" });
        await press(s.c, "Enter");
        await until<string | null>(s.c, "the author chip", chipText("author"), (v) => v === "Author: bob", ACTION_WAIT_MS);
        // Plan.md D5 and `historySearchArgs`: `--fixed-strings --regexp-ignore-case --author=<text>`.
        const byBob = revList(w.repo, ["--fixed-strings", "--regexp-ignore-case", "--author=bob"]);
        expect([...byBob].sort()).toEqual([w.s1, w.a3].sort());
        await rowsEqual(s, "author bob", byBob);
        await until<boolean>(s.c, "the closed Filter options popover with the focus on its button", `!(${filterPopup}) && document.activeElement === (${buttonNamed(FILTER_OPTIONS)})`, (v) => v, ACTION_WAIT_MS);
        await focusOn(s.c, buttonNamed(CLEAR_AUTHOR), "the author chip clear button");
        await press(s.c, "Enter");
        await until<string | null>(s.c, "the cleared author chip", chipText("author"), (v) => v === null, ACTION_WAIT_MS);
        await rowsEqual(s, "cleared author", revList(w.repo, []));

        // The View menu checkbox of src/frontend/app/Workbench.tsx (as remote-delete-packaged.test.ts opens the View menu).
        await uia(s.app.pid, "View", ControlType.MenuItem, expand);
        const item = `[...document.querySelectorAll('[role="menuitemcheckbox"]')].find((e) => e.textContent.trim() === ${js(FIRST_PARENT)})`;
        await focusOn(s.c, item, "the First parent only item");
        await press(s.c, "Enter");
        await until<boolean>(s.c, "the applied first-parent view", `document.querySelector('[role=menu]') !== null ? (${item})?.getAttribute('aria-checked') === 'true' : ${chipText("first-parent")} === ${js(FIRST_PARENT)}`, (v) => v);
        if (await s.c.evaluate<boolean>(`document.querySelector('[role=menu]') !== null`)) await press(s.c, "Escape");
        await until<string | null>(s.c, "the first-parent chip", chipText("first-parent"), (v) => v === FIRST_PARENT, ACTION_WAIT_MS);
        const firstParent = revList(w.repo, ["--first-parent"]);
        expect(firstParent.includes(w.s1)).toBe(false);
        await rowsEqual(s, "first parent only", firstParent);
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  test.skipIf(reason !== null)(
    "FR-060 to FR-063: typing finds the next subject that starts with the text; Alt+Down steps and wraps with the plan text; Escape clears the text and keeps the selection",
    async () => {
      const w = build("find");
      const s = await session("find", w);
      try {
        // Date order: a4 "fix two", a3 "bravo", m "merge side", a2 "fix one", s1 "fix side", a1 "alpha".
        await rowsEqual(s, "all commits", [w.a4, w.a3, w.m, w.a2, w.s1, w.a1]);
        await selectRow(s, w.a3);
        for (const key of ["f", "i", "x"]) await press(s.c, key);
        await until<string[] | null>(s.c, "the find text", FIND, (v) => v?.[0] === "Find: fix");
        await until<string | null>(s.c, "the first match from the selected row", selectedRow, (v) => v === w.a2);
        await press(s.c, "ArrowDown", MOD.Alt);
        await until<string | null>(s.c, "the next match", selectedRow, (v) => v === w.s1);
        await press(s.c, "ArrowDown", MOD.Alt);
        await until<string | null>(s.c, "the wrapped match", selectedRow, (v) => v === w.a4);
        expect(await until<string[] | null>(s.c, "the wrap note", FIND, (v) => v?.[1] === FROM_TOP)).toEqual(["Find: fix", FROM_TOP]);
        await press(s.c, "Escape");
        await until<string[] | null>(s.c, "the cleared find text", FIND, (v) => v === null);
        expect(await s.c.evaluate<string | null>(selectedRow)).toBe(w.a4);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  // Spec FR-033: whole days in the operating system time zone, both ends inclusive. `bun test` runs in UTC, so .NET gives the seconds of the system zone.
  const localSeconds = (y: number, mo: number, d: number, h: number, mi: number, s: number) => {
    const value = powershellJson(`ConvertTo-Json -Compress -InputObject ([System.DateTimeOffset]::new([System.DateTime]::new(${[y, mo, d, h, mi, s].join(", ")}, [System.DateTimeKind]::Local)).ToUnixTimeSeconds())`);
    if (!Number.isSafeInteger(value)) throw new Error(`no local seconds: ${js(value)}`);
    return value as number;
  };

  test.skipIf(reason !== null)(
    "FR-033, FR-034: Committed on or after and on or before take whole local days with both ends inclusive and equal rev-list --since-as-filter --until; the chip clears both",
    async () => {
      const from = localSeconds(2026, 3, 10, 0, 0, 0);
      const to = localSeconds(2026, 3, 11, 23, 59, 59);
      const repo = join(fixtureDir(`dates-${++builds}`), "repo");
      mkdirSync(repo, { recursive: true });
      g(repo, ["init", "-q", "-b", "main"]);
      const oids = [from - 1, from, to, to + 1].map((seconds) => {
        const date = `@${seconds} +0000`;
        g(repo, ["commit", "-q", "--no-verify", "--allow-empty", "-m", `at ${seconds}`], { GIT_AUTHOR_NAME: "Alice", GIT_AUTHOR_EMAIL: "alice@example.org", GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
        return rev(repo, "HEAD");
      });
      const s = await session("dates", { repo, a4: oids[3]! });
      try {
        expect({ pageZone: await s.c.evaluate<number>("new Date(2026, 2, 10).getTime() / 1000") }).toEqual({ pageZone: from });
        await rowsEqual(s, "all commits", revList(repo, []));
        await focusOn(s.c, buttonNamed(FILTER_OPTIONS), "the Filter options button");
        await press(s.c, "Enter");
        // Chromium edits a date field by its locale parts, so the case sets the value and sends the `input` event. Enter is a real key.
        for (const [label, value] of [[COMMITTED_FROM, "2026-03-10"], [COMMITTED_TO, "2026-03-11"]] as const) {
          await focusOn(s.c, fieldOf(label), `the field ${label}`);
          await s.c.evaluate(`(() => { const e = ${fieldOf(label)}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${js(value)}); e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
          await until<string | null>(s.c, `the value of ${label}`, `(${fieldOf(label)})?.value ?? null`, (v) => v === value);
        }
        await press(s.c, "Enter");
        await until<string | null>(s.c, "the date chip", chipText("date"), (v) => v === "Committed: 2026-03-10 to 2026-03-11", ACTION_WAIT_MS);
        const oracle = revList(repo, [`--since-as-filter=@${from} +0000`, `--until=@${to} +0000`]);
        expect(oracle).toEqual([oids[2]!, oids[1]!]);
        await rowsEqual(s, "the two local days", oracle);
        await until<boolean>(s.c, "the closed Filter options popover with the focus on its button", `!(${filterPopup}) && document.activeElement === (${buttonNamed(FILTER_OPTIONS)})`, (v) => v, ACTION_WAIT_MS);
        await focusOn(s.c, buttonNamed(CLEAR_DATE), "the date chip clear button");
        await press(s.c, "Enter");
        await until<string | null>(s.c, "the cleared date chip", chipText("date"), (v) => v === null, ACTION_WAIT_MS);
        await rowsEqual(s, "cleared dates", revList(repo, []));
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  test.skipIf(reason !== null)(
    "FR-050, FR-051: Show only this branch's history and Show only this tag's history of the sidebar menus equal rev-list of that reference; Show all branches restores the list",
    async () => {
      const w = build("scope");
      // `topic` leaves main at s1, so its rows differ from the rows of main and of v1.0.
      g(w.repo, ["branch", "topic", w.s1]);
      const s = await session("scope", w);
      const all = revList(w.repo, ["--branches", "--tags"]);
      const only = (ref: string) => g(w.repo, ["rev-list", "--date-order", ref]).split("\n").filter((l) => l !== "");
      try {
        await rowsEqual(s, "all branches", all);
        await showReferences(s.c, ACTION_WAIT_MS);
        // ReferencesSidebar.tsx `defaultExpansion`: Tags starts closed. Right opens it.
        await focusOn(s.c, `[...document.querySelectorAll('[role=treeitem]')].find((e) => (e.getAttribute('aria-label') ?? '').startsWith('Tags, '))`, "the Tags group");
        await press(s.c, "ArrowRight");
        for (const [name, noun, menu, label, ref, expected] of [
          ["topic", "local branch", "Actions for topic", SHOW_BRANCH, "refs/heads/topic", [w.s1, w.a1]],
          ["v1.0", "tag", "Actions for tag v1.0", SHOW_TAG, "refs/tags/v1.0", [w.a2, w.a1]],
        ] as const) {
          // ReferencesSidebar.tsx sets `aria-haspopup="menu"` on a branch row that is not current only when the `readBranches` entries hold it. Before that, Shift+F10 opens no menu.
          await until<string | null>(s.c, `the row ${name} with its menu`, `(${refRow(name, noun)})?.getAttribute('aria-haspopup') ?? null`, (v) => v === "menu", ACTION_WAIT_MS);
          await focusOn(s.c, refRow(name, noun), `the row ${name}`);
          await press(s.c, "F10", MOD.Shift);
          await until<string | null>(s.c, menu, `(${MENU})?.getAttribute('aria-label') ?? null`, (v) => v === menu);
          for (let i = 0; i < WALK && !(await s.c.evaluate<boolean>(`document.activeElement === (${menuItem(label)})`)); i++) await press(s.c, "ArrowDown");
          await until<boolean>(s.c, `the focus on ${label}`, `document.activeElement === (${menuItem(label)})`, (v) => v);
          await press(s.c, "Enter");
          await until<string | null>(s.c, `the scope chip of ${name}`, chipText("scope"), (v) => v === `Branches: ${name}`, ACTION_WAIT_MS);
          expect(only(ref)).toEqual([...expected]);
          await rowsEqual(s, `only ${ref}`, only(ref));
        }
        await focusOn(s.c, buttonNamed(SHOW_ALL), "the scope chip clear button");
        await press(s.c, "Enter");
        await until<string | null>(s.c, "the cleared scope chip", chipText("scope"), (v) => v === null, ACTION_WAIT_MS);
        await rowsEqual(s, "all branches again", all);
      } finally {
        await end(s);
      }
    },
    caseTimeout(50),
  );

  test.skipIf(reason !== null)(
    "T041, constitution VI: CDP Input.imeSetComposition with focus in the History list starts no composition, and the find keys arrive with isComposing false",
    async () => {
      const w = build("ime");
      const s = await session("ime", w);
      try {
        await selectRow(s, w.a3);
        await s.c.evaluate(ARM_IME);
        for (const key of ["f", "i", "x"]) {
          await s.c.send("Input.imeSetComposition", { text: "ｆ", selectionStart: 1, selectionEnd: 1 });
          await settle(s.c);
          await press(s.c, key);
          await settle(s.c);
        }
        await s.c.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
        await settle(s.c);
        const events = await s.c.evaluate<{ type: string; key: string | null; isComposing: boolean | null; inList: boolean }[]>("window.__t041.splice(0)");
        const version = String(((await s.c.send("Browser.getVersion")) as { product?: string }).product);
        console.log(`OBSERVATION T041: WebView2 ${version}, app sha256 ${installed!.sha256}: ${js(events)}`);
        expect(events).toEqual(["f", "i", "x"].map((key) => ({ type: "keydown", key, isComposing: false, inList: true })));
        await until<string[] | null>(s.c, "the find text", FIND, (v) => v?.[0] === "Find: fix");
        await until<string | null>(s.c, "the first match", selectedRow, (v) => v === w.a2);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  // CDP input enters the page after the WebView2 host, so this case proves the page side of T040 and T059. The delivery of an OS key or OS mouse button needs the attended check.
  test.skipIf(reason !== null)(
    "T040, T058, T059, T061: the navigation keys and the mouse buttons 3 and 4 reach the page, step the selection once, and start no page navigation, also from the Filter options popover; Enter on Back keeps the focus at the first position; the Author tooltip covers no label",
    async () => {
      const w = build("mouse");
      const s = await session("mouse", w);
      try {
        // FR-021: a walk by Up, Down, or Home is one entry of the Back list, and each click is an entry.
        for (const oid of [w.a4, w.a3, w.m]) {
          const at = await s.c.evaluate<{ x: number; y: number }>(`(() => { const r = document.querySelector('[data-history-list] [data-row-id="${oid}"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
          for (const type of ["mousePressed", "mouseReleased"]) await s.c.send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
          await until<string | null>(s.c, `the clicked row ${oid}`, selectedRow, (v) => v === oid);
        }
        const filter = buttonNamed(FILTER_OPTIONS);
        await focusOn(s.c, filter, FILTER_OPTIONS);
        await press(s.c, "Enter");
        const author = fieldOf("Author");
        await until<boolean>(s.c, "the focused Author field", `!!(${author}) && document.activeElement === (${author})`, (v) => v);
        // T061: an open tooltip and each label, in the real layout.
        const tip = `${open("[data-slot=tooltip-content]")}[0]`;
        await until<string | null>(s.c, "the Author tooltip", `(${tip})?.textContent.trim() ?? null`, (v) => v !== null && v.includes("Matches the name and the email address."));
        await settle(s.c);
        const covered = await s.c.evaluate<string[]>(`(() => { const t = (${tip}).getBoundingClientRect(); return [...(${filterPopup}).querySelectorAll('label')].filter((l) => { const b = l.getBoundingClientRect(); return b.left < t.right && b.right > t.left && b.top < t.bottom && b.bottom > t.top; }).map((l) => l.textContent); })()`);
        expect(covered).toEqual([]);

        // The key presses above are user activation, so each pushed entry is a real target of a page navigation. `popstate` shows one.
        await s.c.evaluate(`(window.__pops = [], window.addEventListener('popstate', () => window.__pops.push(history.state)), history.pushState(1, ''), history.pushState(2, ''), history.back(), true)`);
        await until<unknown[]>(s.c, "the middle entry of the page history", "window.__pops", (v) => js(v) === "[1]");
        await s.c.evaluate(`(() => { window.__in = []; for (const type of ['keydown', 'mousedown', 'mouseup']) window.addEventListener(type, (e) => { if (['Control', 'Shift', 'Alt'].includes(e.key)) return; window.__in.push(e); }, true); return true; })()`);
        const mouse = async (button: "back" | "forward", element: string) => {
          const at = await s.c.evaluate<{ x: number; y: number }>(`(() => { const r = (${element}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
          for (const type of ["mousePressed", "mouseReleased"]) await s.c.send("Input.dispatchMouseEvent", { type, ...at, button, clickCount: 1 });
        };
        const input = () => s.c.evaluate<unknown[]>("window.__in.splice(0).map((e) => [e.type, e.key ?? e.button, e.ctrlKey, e.shiftKey, e.altKey, e.defaultPrevented])");
        const buttonEvents = (n: 3 | 4) => ["mousedown", "mouseup"].map((type) => [type, n, false, false, false, true]);

        // T059: React sends an event of the popover portal to the History view handler twice. The selection steps once: m to a3, not to a4.
        await mouse("back", `(${filterPopup}).querySelector('label')`);
        await until<string | null>(s.c, "one step back from the popover", selectedRow, (v) => v === w.a3);
        await settle(s.c);
        expect({ row: await s.c.evaluate<string | null>(selectedRow), events: await input() }).toEqual({ row: w.a3, events: buttonEvents(3) });
        // The first Escape closes an open tooltip only.
        if (await s.c.evaluate<boolean>(`!!(${tip})`)) {
          await press(s.c, "Escape");
          await until<boolean>(s.c, "the closed tooltip", `!(${tip})`, (v) => v);
        }
        if (await s.c.evaluate<boolean>(`!!(${filterPopup})`)) await press(s.c, "Escape");
        // Each popover returns the focus to its button after it closes.
        await until<boolean>(s.c, "the closed Filter options with the focus on its button", `!(${filterPopup}) && document.activeElement === (${filter})`, (v) => v);
        await focusOn(s.c, historyList, "the History list");
        await input();
        await mouse("forward", historyList);
        await until<string | null>(s.c, "forward by button 4", selectedRow, (v) => v === w.m);
        expect(await input()).toEqual(buttonEvents(4));
        await mouse("back", historyList);
        await until<string | null>(s.c, "back by button 3", selectedRow, (v) => v === w.a3);
        expect(await input()).toEqual(buttonEvents(3));

        // T040: Alt+Up and Alt+Down have no action on the History list, so only their delivery counts.
        const keys: [string, number][] = [["ArrowLeft", MOD.Alt], ["ArrowRight", MOD.Alt], ["ArrowUp", MOD.Alt], ["ArrowDown", MOD.Alt], ["g", MOD.Ctrl | MOD.Shift]];
        for (const [key, modifiers] of keys) await press(s.c, key, modifiers);
        await until<boolean>(s.c, "the Go to popover", `!!(${goToPopup})`, (v) => v);
        const delivered = (await input()) as [string, string, boolean, boolean, boolean, boolean][];
        const version = String(((await s.c.send("Browser.getVersion")) as { product?: string }).product);
        console.log(`OBSERVATION T040: app sha256 ${installed!.sha256}, WebView2 ${version}, Windows ${release()}: ${js(delivered)}`);
        expect(delivered.map((e) => e.slice(0, 5))).toEqual(keys.map(([key, m]) => ["keydown", key, (m & MOD.Ctrl) !== 0, (m & MOD.Shift) !== 0, (m & MOD.Alt) !== 0]));
        expect(delivered.filter((e) => ["ArrowLeft", "ArrowRight", "g"].includes(e[1])).map((e) => e[5])).toEqual([true, true, true]);
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the closed Go to popover with the focus on its button", `!(${goToPopup}) && document.activeElement === (${buttonNamed("Go to commit")})`, (v) => v);
        expect(await s.c.evaluate<unknown[]>("window.__pops")).toEqual([1]);

        // T058: the last Enter disables Back, and the button keeps the focus.
        const back = buttonNamed("Back");
        const usable = `(${back}).getAttribute('aria-disabled') !== 'true' && !(${back}).disabled`;
        await focusOn(s.c, back, "Back");
        let steps = 0;
        for (; steps < WALK && (await s.c.evaluate<boolean>(usable)); steps++) {
          const before = await s.c.evaluate<string | null>(selectedRow);
          await press(s.c, "Enter");
          await until<boolean>(s.c, "a step back", `${selectedRow} !== ${js(before)} || !(${usable})`, (v) => v);
        }
        await settle(s.c);
        expect({ stepped: steps > 0, usable: await s.c.evaluate<boolean>(usable), focused: await s.c.evaluate<boolean>(`document.activeElement === (${back})`) }).toEqual({ stepped: true, usable: false, focused: true });

        // Control: button 3 outside the History view does navigate. Without it, the unchanged page history above proves nothing.
        await mouse("back", `document.querySelector('[data-slot=status-region] footer')`);
        await until<unknown[]>(s.c, "the control navigation by button 3 outside the History view (without it, CDP cannot settle T059)", "window.__pops", (v) => v.length === 2);
      } finally {
        await end(s);
      }
    },
    caseTimeout(60),
  );
});
