// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T039 (history path part), T037 (Ctrl+Shift+H), and T053 part 2: the History path filter in the packaged app-folder copy (`ARBARETO_APP_DIR`, 012 research.md R7 T041). Spec FR-006, FR-017 to FR-021, FR-031 to FR-033, SC-008. `Local: Windows`, `Local: package`.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the pointer. A right-click is the UIA ShowContextMenu call.
// Each expected commit set is `git rev-list` on the fixture. Each expected text is a plan.md D9 text.
// The IME cases print `OBSERVATION T039` and `OBSERVATION T053` lines with the WebView2 version. The engine source for a non-editable focus is 012 research.md R7: Chromium `ui/base/ime/win/tsf_bridge.cc` disables the TSF context for `TEXT_INPUT_TYPE_NONE`.
// The contrast case uses the CDP `forced-colors` emulation. It is not a Windows contrast theme, so the case prints "Windows contrast theme: unverified".

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { assertTextScale, connectPage, freePort, INSIDE_WINDOW, keyEvents, MOD, type Cdp, type KeyEvent } from "./cdp";
import { decodePng, formatMeasurement, measure, THRESHOLD } from "./contrast";
import { appEnv, descendants, findInstalledApp, HISTORY_VIEW, HOOK_LIMIT_MS, PROBE_TIMEOUT_MS, processRecords, readAppFolder, SETTLED, startInstalledApp, WAIT_MS, waitExit, windowsTextSize, type OwnedProcess } from "./installed-app";
import { close, ControlType, find, invoke, MAX_CALL_MS, MAX_WAIT_MS, setValue, showContextMenu, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts", "./contrast.ts"]) printOrigin(helper, import.meta.dir);
for (const source of ["../../src/frontend/history/HistoryList.tsx", "../../src/frontend/history/CommitChanges.tsx", "../../src/frontend/history/file-menu.ts", "../../src/frontend/keyboard/shortcuts.ts"]) printOrigin(source, import.meta.dir);

const TASK = "T039";
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const caseTimeout = (steps: number) => steps * STEP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS;
const KEY_WAIT_MS = 10_000;
const ACTION_WAIT_MS = 30_000;
const WALK = 40;
const SCALES = [150, 225] as const;

// ---- App texts (plan.md D9; src/frontend/history/HistoryList.tsx, CommitChanges.tsx) ----

const OPEN_FOLDER = "Open folder… (Ctrl+O)";
const SHOW_ALL_FILES = "Show all files";
const FILTER_LABEL = "Filter commit messages";
// Plan.md D9 "Menu items": T, F, and H close the 013 group 2, after "Find file…". Feature 026 spec FR-002 puts "Find in files…" between them.
const GROUP_2_END = [
  { label: "Find file…", keys: "Control+F" },
  { label: "Show in File tree", keys: "T" },
  { label: "Filter file in grid", keys: "F" },
  { label: "File history", keys: "H" },
];

// ---- The fixture ----

const lines = (prefix: string, upper = 0) => Array.from({ length: 20 }, (_, i) => `${i + 1 === upper ? prefix.toUpperCase() : prefix}${i + 1}\n`).join("");

// ---- CDP keys ----

// `cdp.ts` has no Menu key. winuser.h VK_APPS is 0x5D.
const MENU_KEY: KeyEvent[] = [
  { type: "rawKeyDown", key: "ContextMenu", code: "ContextMenu", windowsVirtualKeyCode: 0x5d, modifiers: 0 },
  { type: "keyUp", key: "ContextMenu", code: "ContextMenu", windowsVirtualKeyCode: 0x5d, modifiers: 0 },
];
// `cdp.ts` has no H, T, or End key. winuser.h VK_H is 0x48, VK_T is 0x54, and VK_END is 0x23. The event order is the one of `keyEvents`.
const LOCAL_KEYS: Record<string, { key: string; code: string; vk: number }> = { h: { key: "h", code: "KeyH", vk: 0x48 }, t: { key: "t", code: "KeyT", vk: 0x54 }, End: { key: "End", code: "End", vk: 0x23 } };
const HELD = [
  { bit: MOD.Alt, key: "Alt", code: "AltLeft", vk: 0x12 },
  { bit: MOD.Ctrl, key: "Control", code: "ControlLeft", vk: 0x11 },
  { bit: MOD.Shift, key: "Shift", code: "ShiftLeft", vk: 0x10 },
];
function eventsOf(name: string, modifiers = 0, typed = false): KeyEvent[] {
  const k = LOCAL_KEYS[name];
  if (k === undefined) return keyEvents(name, modifiers, { typed });
  const held = HELD.filter((m) => modifiers & m.bit);
  const event = (type: KeyEvent["type"], m: { key: string; code: string; vk: number }, bits: number): KeyEvent => ({ type, key: m.key, code: m.code, windowsVirtualKeyCode: m.vk, modifiers: bits });
  return [...held.map((m) => event("rawKeyDown", m, modifiers)), event("rawKeyDown", k, modifiers), event("keyUp", k, modifiers), ...held.toReversed().map((m) => event("keyUp", m, 0))];
}
async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  const events = name === "ContextMenu" ? MENU_KEY : eventsOf(name, modifiers, true);
  for (const params of events) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: ${name} mods=${modifiers}`);
}

const js = (value: unknown) => JSON.stringify(value);
const settle = (c: Cdp) => c.evaluate(`Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))).then(() => new Promise((done) => requestAnimationFrame(() => done(true))))`);
const open = (selector: string) => `[...document.querySelectorAll(${js(selector)})].filter((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))`;
const MENU = `${open("[role=menu]")}[0]`;
const nothingOpen = `${open("[role=menu]")}.length === 0`;
const GROUPS = `[...((${MENU})?.querySelectorAll('[data-slot=dropdown-menu-group]') ?? [])].map((g) => [...g.querySelectorAll('[role=menuitem]')].map((i) => ({ label: i.querySelector('[data-slot=menu-label]')?.textContent ?? null, keys: i.getAttribute('aria-keyshortcuts') })))`;
const FOCUSED_ITEM = `document.activeElement?.closest('[role=menuitem]')?.querySelector('[data-slot=menu-label]')?.textContent ?? null`;
const historyList = `document.querySelector('[data-history-list]')`;
const selectedRow = `(document.querySelector('[data-history-list] [role=option][aria-selected=true]')?.dataset.rowId ?? null)`;
const headRow = `(document.querySelector('[data-history-list] [role=option] .badge')?.closest('[role=option]')?.dataset.rowId ?? null)`;
// The commit rows of the History list. The Working directory and Index rows have no object ID.
// The list draws only the rows near the shown part, so one pass scrolls from the top to the end. The position keeps a double row visible.
const commitRows = `(async () => {
  const list = ${historyList};
  const rows = new Map();
  const start = list.scrollTop;
  for (let top = 0; ; top += list.clientHeight / 2) {
    list.scrollTop = top;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    for (const e of list.querySelectorAll('[role=option]')) rows.set(e.getAttribute('aria-posinset'), e.dataset.rowId);
    if (top + list.clientHeight >= list.scrollHeight) break;
  }
  list.scrollTop = start;
  return [...rows.values()].filter((id) => /^[0-9a-f]{40}$/.test(id ?? ''));
})()`;
const CHIP = `document.querySelector('[data-slot=path-chip] [role=note]')`;
const chipLabel = `(${CHIP})?.getAttribute('aria-label') ?? null`;
// CommitChanges.tsx `rowName`: "<name>, <status word>".
const fileRow = (path: string, status: string) => `document.querySelector(${js(`[data-section=changedFiles] [role=treeitem][aria-label="${path}, ${status}"]`)})`;
const selectedFile = `document.querySelector('[data-section=changedFiles] [role=treeitem][aria-selected=true]')?.getAttribute('aria-label') ?? null`;
const inHistoryList = `!!document.activeElement?.closest('[data-history-list]')`;

const FACTS = `(() => {
  const text = (e) => (e?.textContent ?? '').trim().slice(0, 300);
  const a = document.activeElement;
  return { active: a === null ? null : (a.getAttribute('aria-label') ?? a.tagName + ' ' + text(a).slice(0, 60)), status: text(document.querySelector('[data-slot=status-region] footer')), menus: [...document.querySelectorAll('[role=menu]')].map(text), chip: ${chipLabel}, selected: ${selectedRow} };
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
const sameSet = (a: readonly string[], b: readonly string[]) => js([...a].sort()) === js([...b].sort());

// ---- Contrast through CDP (SC-008, the 012 T045 method) ----

type Scheme = "dark" | "light" | "forced";
async function emulate(c: Cdp, scheme: Scheme): Promise<void> {
  const features = scheme === "forced" ? [{ name: "forced-colors", value: "active" }] : [{ name: "prefers-color-scheme", value: scheme }, { name: "forced-colors", value: "none" }];
  await c.send("Emulation.setEmulatedMedia", { features });
  await settle(c);
}
async function contrast(c: Cdp, scheme: Scheme, targets: [string, string][]): Promise<void> {
  const shot = (await c.send("Page.captureScreenshot", { format: "png" })) as { data: string };
  const png = Buffer.from(shot.data, "base64");
  const file = join(fixtureDir("evidence"), `${scheme}-${crypto.randomUUID()}.png`);
  writeFileSync(file, png);
  console.log(`CAPTURE_PNG ${TASK}: ${file}`);
  const image = decodePng(new Uint8Array(png));
  for (const [pair, expression] of targets) {
    const r = await c.evaluate<{ x: number; y: number; width: number; height: number; dpr: number } | null>(`(() => { const e = ${expression}; if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height, dpr: devicePixelRatio }; })()`);
    if (r === null) throw new Error(`no element for ${pair}`);
    const x = Math.max(0, Math.round(r.x * r.dpr));
    const y = Math.max(0, Math.round(r.y * r.dpr));
    const box = { x, y, width: Math.min(image.width - x, Math.floor(r.width * r.dpr)), height: Math.min(image.height - y, Math.floor(r.height * r.dpr)) };
    const m = measure(image, { pair: `${scheme} ${pair}`, kind: "text", box });
    console.log(`CONTRAST ${TASK}: ${formatMeasurement(m)}`);
    expect({ scheme, pair, pass: m.ratio >= THRESHOLD.text }).toEqual({ scheme, pair, pass: true });
  }
}

// ---- IME record (constitution 4.1.0 VI) ----

// Each composition and key event in the capture phase, with the fields that the key handlers read.
const ARM_IME = `(() => { window.__t039 = []; if (!window.__t039Armed) { window.__t039Armed = true; for (const type of ['keydown', 'keyup', 'compositionstart', 'compositionupdate', 'compositionend']) window.addEventListener(type, (e) => window.__t039.push({ type: e.type, key: e.key ?? null, keyCode: e.keyCode ?? null, isComposing: e.isComposing ?? null, target: e.target?.getAttribute?.('aria-label') ?? e.target?.tagName ?? null }), true); } return true; })()`;
type ImeEvent = { type: string; key: string | null; keyCode: number | null; isComposing: boolean | null; target: string | null };
const imeEvents = (c: Cdp) => c.evaluate<ImeEvent[]>("window.__t039.splice(0)");

describe.skipIf(process.platform !== "win32")("T039 packaged History path filter", () => {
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

  // The installed 0.1.5 package does not hold feature 014, so the cases run only on an app-folder copy.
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
          ? "ARBARETO_LIVE_INPUT is set; T039 sends CDP input only"
          : others.length > 0
            ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}`
            : null;
  if (reason !== null) console.log(`SKIP ${TASK} app: ${reason}`);

  const g = (repo: string, args: string[], env: Record<string, string> = {}) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, { env }).toString("utf8");
  const rev = (repo: string, name: string) => g(repo, ["rev-parse", "--verify", "--end-of-options", `${name}^{commit}`]).trim();
  const revList = (repo: string, paths: string[] = []) => g(repo, ["rev-list", "HEAD", ...(paths.length === 0 ? [] : ["--", ...paths])]).split("\n").filter((l) => l !== "");

  type World = { repo: string; p0: string; c1: string; c2: string; c3: string; c4: string; c5: string };
  let builds = 0;
  // One branch. p0 adds 0.txt, a.txt, and old.txt. c1 changes 0.txt and a.txt. c2 adds dir/b.txt. c3 renames old.txt to new.txt. c4 changes new.txt. c5 changes a.txt.
  function build(name: string): World {
    const repo = join(fixtureDir(`${name}-${++builds}`), "repo");
    mkdirSync(join(repo, "dir"), { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) g(repo, ["config", key, value]);
    let day = 0;
    const commit = (files: Record<string, string>, message: string, move?: [string, string]) => {
      if (move) g(repo, ["mv", "--", ...move]);
      for (const [path, text] of Object.entries(files)) writeFileSync(join(repo, path), text);
      if (Object.keys(files).length > 0) g(repo, ["add", "--", ...Object.keys(files)]);
      const date = `2026-01-0${++day}T00:00:00+0000`;
      g(repo, ["commit", "-q", "--no-verify", "-m", message], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      return rev(repo, "HEAD");
    };
    const p0 = commit({ "0.txt": lines("z"), "a.txt": lines("a"), "old.txt": lines("o") }, "p0");
    const c1 = commit({ "0.txt": lines("z", 5), "a.txt": lines("a", 5) }, "c1");
    const c2 = commit({ "dir/b.txt": lines("b") }, "c2");
    const c3 = commit({}, "c3", ["old.txt", "new.txt"]);
    const c4 = commit({ "new.txt": lines("o", 9) }, "c4");
    const c5 = commit({ "a.txt": lines("a", 15) }, "c5");
    return { repo, p0, c1, c2, c3, c4, c5 };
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
    await until<boolean>(c, "the History rows", `document.querySelector('[data-view="history"]')?.hidden === false && ${headRow} === ${js(w.c5)}`, (v) => v, ACTION_WAIT_MS);
    return { app, c, w };
  }
  async function end(s: Session): Promise<void> {
    s.c.close();
    sockets.delete(s.c);
    s.app.stop();
    owned.delete(s.app);
    expect(await waitExit(s.app)).not.toBeNull();
  }

  // Selects the commit `oid` by keyboard and waits for its file list.
  async function toCommit(s: Session, oid: string): Promise<void> {
    await focusOn(s.c, historyList, "the History list");
    await press(s.c, "Home");
    // Each step waits for the new selection, so a late state update never lets the walk pass the commit.
    for (let i = 0, at = await s.c.evaluate<string | null>(selectedRow); i < WALK && at !== oid; i++) {
      await press(s.c, "ArrowDown");
      const before = at;
      at = await s.c.poll<string | null>(selectedRow, (v) => v !== before, KEY_WAIT_MS);
    }
    await until<string | null>(s.c, `the selected commit ${oid}`, selectedRow, (v) => v === oid);
  }
  // Then focuses the file row. The 012 T045 `toFile` steps for the constrained layout profile.
  async function toFile(s: Session, oid: string, path: string, status = "modified"): Promise<void> {
    await toCommit(s, oid);
    const profile = await s.c.evaluate<string | null>(`document.querySelector('[data-profile]')?.dataset.profile ?? null`);
    if (profile === "constrained") {
      const tab = (name: string) => `[...document.querySelectorAll('[data-section=commitDetails] [role=tab]')].find((e) => e.textContent.trim() === ${js(name)})`;
      await focusOn(s.c, tab("Commit"), "the Commit tab");
      await press(s.c, "ArrowRight");
      await until<boolean>(s.c, "the focus on the Changes tab", `document.activeElement === (${tab("Changes")})`, (v) => v);
      await press(s.c, "Enter");
      await until<boolean>(s.c, "the shown Changes panel", `(() => { const t = ${tab("Changes")}; const p = document.getElementById(t.getAttribute('aria-controls')); return t.getAttribute('aria-selected') === 'true' && p?.hidden === false && !p.inert; })()`, (v) => v);
    } else if (profile !== "wide" && profile !== "narrow") throw new Error(`unknown layout profile ${js(profile)}: profiles.ts \`Profile\` is wide, narrow, or constrained`);
    await focusOn(s.c, fileRow(path, status), `the file row ${path}`);
    await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
  }
  // The History list shows exactly the commits of `git rev-list HEAD -- <paths>`.
  async function rowsEqual(s: Session, what: string, paths: string[]): Promise<void> {
    const expected = revList(s.w.repo, paths);
    const rows = await until<string[]>(s.c, `the rows of ${what}`, commitRows, (v) => sameSet(v, expected), ACTION_WAIT_MS);
    console.log(`ROWS ${TASK}: ${what}: ${rows.length} rows, rev-list ${expected.length}`);
    expect({ what, rows: [...rows].sort() }).toEqual({ what, rows: [...expected].sort() });
  }

  // ---- H, F, the chip, and Ctrl+Shift+H (spec FR-006, FR-017, FR-033; T037) ----

  test.skipIf(reason !== null)(
    "FR-017, FR-033, T037: H on a file row sets the chip, the rows equal rev-list of the path, the focus moves to the History list, and the commit stays selected; Ctrl+Shift+H clears the filter",
    async () => {
      const w = build("h-key");
      const s = await session("h-key", w);
      try {
        await rowsEqual(s, "no path filter", []);
        await toFile(s, w.c5, "a.txt");
        await press(s.c, "h");
        await until<string | null>(s.c, "the chip", chipLabel, (v) => v === "File: a.txt");
        await rowsEqual(s, "H on a.txt", ["a.txt"]);
        expect(await s.c.evaluate<string>(`(${CHIP}).textContent`)).toBe("File: a.txt");
        await until<boolean>(s.c, "the focus in the History list", inHistoryList, (v) => v);
        expect(await s.c.evaluate<string | null>(selectedRow)).toBe(w.c5);
        await press(s.c, "h", MOD.Ctrl | MOD.Shift);
        await until<boolean>(s.c, "the cleared chip", `${CHIP} === null`, (v) => v);
        await rowsEqual(s, "Ctrl+Shift+H", []);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  test.skipIf(reason !== null)(
    "FR-006: F on a file row sets the filter and keeps the focus on the row; the chip button Show all files clears it through UI Automation",
    async () => {
      const w = build("f-key");
      const s = await session("f-key", w);
      try {
        await toFile(s, w.c5, "a.txt");
        await press(s.c, "f");
        await until<string | null>(s.c, "the chip", chipLabel, (v) => v === "File: a.txt");
        await rowsEqual(s, "F on a.txt", ["a.txt"]);
        expect(await s.c.evaluate<string | null>(`document.activeElement?.getAttribute('aria-label') ?? null`)).toBe("a.txt, modified");
        await uia(s.app.pid, SHOW_ALL_FILES, ControlType.Button, invoke);
        await until<boolean>(s.c, "the cleared chip", `${CHIP} === null`, (v) => v);
        await rowsEqual(s, "Show all files", []);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  // ---- The row menu: right-click, Shift+F10, and the Menu key (spec FR-031) ----

  test.skipIf(reason !== null)(
    "FR-031: a right-click, Shift+F10, and the Menu key open the row menu with T, F, and H after Find file…; File history from the menu sets the filter",
    async () => {
      const w = build("menus");
      const s = await session("menus", w);
      const row = fileRow("a.txt", "modified");
      try {
        await toFile(s, w.c5, "a.txt");
        const check = async (how: string) => {
          const groups = await until<{ label: string | null; keys: string | null }[][]>(s.c, `the row menu by ${how}`, GROUPS, (v) => v.length > 0);
          console.log(`MENU ${TASK}: ${how} ${js(groups)}`);
          expect({ how, end: groups[1]?.slice(-5) }).toEqual({ how, end: [GROUP_2_END[0], { label: "Find in files…", keys: "Control+Shift+F" }, ...GROUP_2_END.slice(1)] });
          await press(s.c, "Escape");
          await until<boolean>(s.c, `the closed menu and the focus on the row after ${how}`, `${nothingOpen} && document.activeElement === (${row})`, (v) => v);
        };
        await press(s.c, "F10", MOD.Shift);
        await check("Shift+F10");
        await press(s.c, "ContextMenu");
        await check("the Menu key");
        await uia(s.app.pid, "a.txt, modified", ControlType.TreeItem, (e) => expect(showContextMenu(e)).toBe(0));
        await check("a right-click");
        await press(s.c, "F10", MOD.Shift);
        await until<boolean>(s.c, "the key-opened menu", `!!(${MENU})`, (v) => v);
        for (let i = 0; i < 30 && (await s.c.evaluate<string | null>(FOCUSED_ITEM)) !== "File history"; i++) await press(s.c, "ArrowDown");
        await until<string | null>(s.c, "the focus on File history", FOCUSED_ITEM, (v) => v === "File history");
        await press(s.c, "Enter");
        await until<string | null>(s.c, "the chip", chipLabel, (v) => v === "File: a.txt");
        await rowsEqual(s, "File history from the menu", ["a.txt"]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  // ---- The sticky file and the rename notice (spec FR-019 to FR-021) ----

  test.skipIf(reason !== null)("FR-019: with the filter on a.txt, a commit that changes 0.txt and a.txt selects a.txt, not the first file", async () => {
    const w = build("sticky");
    const s = await session("sticky", w);
    try {
      await toFile(s, w.c5, "a.txt");
      await press(s.c, "h");
      await rowsEqual(s, "H on a.txt", ["a.txt"]);
      await toCommit(s, w.c1);
      await until<boolean>(s.c, "the file rows of c1", `!!(${fileRow("0.txt", "modified")}) && !!(${fileRow("a.txt", "modified")})`, (v) => v, ACTION_WAIT_MS);
      const selected = await until<string | null>(s.c, "a selected file row", selectedFile, (v) => v !== null);
      expect(selected).toBe("a.txt, modified");
    } finally {
      await end(s);
    }
  }, caseTimeout(30));

  test.skipIf(reason !== null)(
    "FR-021: H on new.txt, then the rename commit shows Renamed from old.txt; Add old.txt to the filter gives two paths and the rows of rev-list for both",
    async () => {
      const w = build("rename");
      const s = await session("rename", w);
      try {
        await toFile(s, w.c4, "new.txt");
        await press(s.c, "h");
        await until<string | null>(s.c, "the chip", chipLabel, (v) => v === "File: new.txt");
        await rowsEqual(s, "H on new.txt", ["new.txt"]);
        await toCommit(s, w.c3);
        const notice = `[...document.querySelectorAll('[data-section=changedFiles] span')].find((e) => e.textContent === 'Renamed from old.txt') ?? null`;
        const add = `[...document.querySelectorAll('[data-section=changedFiles] button')].find((b) => b.textContent.trim() === 'Add old.txt to the filter') ?? null`;
        await until<boolean>(s.c, "the rename notice", `!!(${notice}) && !!(${add})`, (v) => v, ACTION_WAIT_MS);
        expect(await s.c.evaluate<string | null>(`(${add}).getAttribute('aria-disabled')`)).toBeNull();
        await focusOn(s.c, add, "the Add old.txt button");
        await press(s.c, "Enter");
        const label = await until<string | null>(s.c, "the two-path chip", chipLabel, (v) => v?.startsWith("Files: ") === true);
        expect(label!.slice("Files: ".length).split(", ").sort()).toEqual(["new.txt", "old.txt"]);
        expect(await s.c.evaluate<string>(`(${CHIP}).textContent`)).toBe("Files: 2");
        await rowsEqual(s, "new.txt and old.txt", ["new.txt", "old.txt"]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  // ---- Constitution 4.1.0 VI, non-editable focus: H, F, and T on the History file row (spec FR-032) ----

  test.skipIf(reason !== null)(
    "FR-032, constitution VI: CDP Input.imeSetComposition on the History file row starts no composition, and F, H, and T arrive with isComposing false",
    async () => {
      const w = build("ime");
      const s = await session("ime", w);
      const label = "a.txt, modified";
      try {
        await toFile(s, w.c5, "a.txt");
        const version = String(((await s.c.send("Browser.getVersion")) as { product?: string }).product);
        console.log(`OBSERVATION ${TASK}: versions: WebView2 ${version}, Bun ${Bun.version}`);
        await s.c.evaluate(ARM_IME);
        const record: Record<string, { composition: string[]; keydowns: Omit<ImeEvent, "type">[] }> = {};
        // F keeps the focus on the row. H moves it to the History list. T ends on the File tree.
        for (const key of ["f", "h", "t"]) {
          await focusOn(s.c, fileRow("a.txt", "modified"), "the file row a.txt");
          await imeEvents(s.c);
          await s.c.send("Input.imeSetComposition", { text: "ｈ", selectionStart: 1, selectionEnd: 1 });
          await settle(s.c);
          const started = await imeEvents(s.c);
          for (const params of eventsOf(key)) await s.c.send("Input.dispatchKeyEvent", params);
          await settle(s.c);
          const during = await imeEvents(s.c);
          await s.c.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
          await settle(s.c);
          const events = [...started, ...during, ...(await imeEvents(s.c))];
          const downs = events.filter((e) => e.type === "keydown");
          record[key.toUpperCase()] = { composition: events.filter((e) => e.type.startsWith("composition")).map((e) => e.type), keydowns: downs.map(({ key, keyCode, isComposing, target }) => ({ key, keyCode, isComposing, target })) };
          console.log(`OBSERVATION ${TASK}: ${key.toUpperCase()} with Input.imeSetComposition on ${js(label)}: composition events ${js(record[key.toUpperCase()]!.composition)}; ${downs.map((e) => `keydown key=${js(e.key)} keyCode=${e.keyCode} isComposing=${e.isComposing} target=${js(e.target)}`).join("; ") || "no keydown"}`);
          if (key === "t") break;
          // The key acted: it set the path filter. Clear it for the next key.
          await until<string | null>(s.c, `the chip after ${key}`, chipLabel, (v) => v === "File: a.txt");
          await press(s.c, "h", MOD.Ctrl | MOD.Shift);
          await until<boolean>(s.c, "the cleared chip", `${CHIP} === null`, (v) => v);
          await rowsEqual(s, `Ctrl+Shift+H after ${key}`, []);
          await toFile(s, w.c5, "a.txt");
          await s.c.evaluate(ARM_IME);
        }
        expect(record).toEqual(Object.fromEntries(["f", "h", "t"].map((key) => [key.toUpperCase(), { composition: [], keydowns: [{ key, keyCode: key.toUpperCase().charCodeAt(0), isComposing: false, target: label }] }])));
      } finally {
        await end(s);
      }
    },
    caseTimeout(60),
  );

  // ---- T053 part 2: Ctrl+Shift+H in the editable message filter field during a composition (spec FR-033) ----

  test.skipIf(reason !== null)(
    "T053, FR-033, constitution VI: during a composition in the message filter field Ctrl+Shift+H keeps the path filter; after the composition ends it clears it",
    async () => {
      const w = build("t053");
      const s = await session("t053", w);
      const field = `document.querySelector(${js(`input[aria-label="${FILTER_LABEL}"]`)})`;
      try {
        await toFile(s, w.c5, "a.txt");
        await press(s.c, "f");
        await until<string | null>(s.c, "the chip", chipLabel, (v) => v === "File: a.txt");
        const version = String(((await s.c.send("Browser.getVersion")) as { product?: string }).product);
        await focusOn(s.c, field, "the message filter field");
        await s.c.evaluate(ARM_IME);
        await imeEvents(s.c);
        await s.c.send("Input.imeSetComposition", { text: "ｈ", selectionStart: 1, selectionEnd: 1 });
        await settle(s.c);
        for (const params of eventsOf("h", MOD.Ctrl | MOD.Shift)) await s.c.send("Input.dispatchKeyEvent", params);
        await settle(s.c);
        const during = await imeEvents(s.c);
        const chipDuring = await s.c.evaluate<string | null>(chipLabel);
        await s.c.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
        await settle(s.c);
        const ended = await imeEvents(s.c);
        for (const params of eventsOf("h", MOD.Ctrl | MOD.Shift)) await s.c.send("Input.dispatchKeyEvent", params);
        await settle(s.c);
        const after = await imeEvents(s.c);
        const line = (events: ImeEvent[]) => events.map((e) => (e.type === "keydown" ? `keydown key=${js(e.key)} isComposing=${e.isComposing}` : e.type)).join(", ");
        console.log(`OBSERVATION T053: WebView2 ${version}, app sha256 ${installed!.sha256}: during the composition: ${line(during)}; chip ${js(chipDuring)}; at the end: ${line(ended)}; after: ${line(after)}`);
        expect({ composed: during.some((e) => e.type === "compositionstart"), chipDuring }).toEqual({ composed: true, chipDuring: "File: a.txt" });
        await until<boolean>(s.c, "the cleared chip after the composition", `${CHIP} === null`, (v) => v);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  // ---- SC-008: contrast and text size ----

  test.skipIf(reason !== null)("SC-008: in Dark, Light, and forced colors the chip text keeps 4.5:1", async () => {
    const w = build("contrast");
    const s = await session("contrast", w);
    try {
      await toFile(s, w.c5, "a.txt");
      await press(s.c, "f");
      await until<string | null>(s.c, "the chip", chipLabel, (v) => v === "File: a.txt");
      for (const scheme of ["dark", "light", "forced"] as const) {
        await emulate(s.c, scheme);
        await contrast(s.c, scheme, [["chip", CHIP]]);
      }
      console.log(`OBSERVATION ${TASK}: Windows contrast theme: unverified (the forced-colors case is the CDP emulation)`);
    } finally {
      await end(s);
    }
  }, caseTimeout(20));

  const size = process.platform === "win32" && reason === null ? windowsTextSize() : null;
  if (size !== null) console.log(`OBSERVATION ${TASK}: text scale ${size}%`);
  for (const target of SCALES) {
    const scaleReason = reason ?? (size === target ? null : `missing capability text-scale-${target}: the current text size is ${size}% (set Settings > Accessibility > Text size to ${target}% and run again)`);
    if (scaleReason !== null && reason === null) console.log(`SKIP ${TASK} text scale ${target}%: ${scaleReason} (unverified)`);
    test.skipIf(scaleReason !== null)(`SC-008 at text size ${target}%: the chip, its clear button, and the T, F, and H items lie inside the window`, async () => {
      const w = build(`scale-${target}`);
      const s = await session(`scale-${target}`, w);
      try {
        await assertTextScale(s.c, `${TASK} history path SC-008 ${target}%`, target);
        await toFile(s, w.c5, "a.txt");
        await press(s.c, "f");
        await until<string | null>(s.c, "the chip", chipLabel, (v) => v === "File: a.txt");
        const chip = await s.c.evaluate<unknown>(`(() => { ${INSIDE_WINDOW} const p = document.querySelector('[data-slot=path-chip]'); return { chip: inside(p.getBoundingClientRect()), button: inside(p.querySelector('button').getBoundingClientRect()) }; })()`);
        expect(chip).toEqual({ chip: true, button: true });
        await press(s.c, "F10", MOD.Shift);
        await until<boolean>(s.c, "the row menu", `!!(${MENU})`, (v) => v);
        const outside: string[] = [];
        for (const { label } of GROUP_2_END.slice(1)) {
          for (let i = 0; i < 30 && (await s.c.evaluate<string | null>(FOCUSED_ITEM)) !== label; i++) await press(s.c, "ArrowDown");
          await until<string | null>(s.c, `the focus on ${label}`, FOCUSED_ITEM, (v) => v === label);
          await settle(s.c);
          if (!(await s.c.evaluate<boolean>(`(() => { ${INSIDE_WINDOW} return inside(document.activeElement.closest('[role=menuitem]').getBoundingClientRect()); })()`))) outside.push(label);
        }
        expect({ target, outside }).toEqual({ target, outside: [] });
        await press(s.c, "Escape");
      } finally {
        await end(s);
      }
    }, caseTimeout(30));
  }
});
