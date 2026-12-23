// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T039 (File tree part): the File tree tab in the packaged app-folder copy (`ARBARETO_APP_DIR`, 012 research.md R7 T041). Spec FR-022 to FR-031, SC-008. `Local: Windows`, `Local: package`.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the pointer. A right-click is the UIA ShowContextMenu call.
// Each expected listing is `git ls-tree -z`, and each expected content is `git cat-file blob`, on the fixture. Each expected text is a plan.md D9 text.
// The IME record of T for the History file row is in history-path-packaged.test.ts.
// The contrast case uses the CDP `forced-colors` emulation. It is not a Windows contrast theme, so the case prints "Windows contrast theme: unverified".

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { assertTextScale, connectPage, freePort, INSIDE_WINDOW, keyEvents, MOD, watchIpc, type Cdp, type IpcLog, type KeyEvent } from "./cdp";
import { decodePng, formatMeasurement, measure, THRESHOLD } from "./contrast";
import { appEnv, descendants, findInstalledApp, HISTORY_VIEW, HOOK_LIMIT_MS, PROBE_TIMEOUT_MS, processRecords, readAppFolder, SETTLED, START_WAIT_MS, startInstalledApp, WAIT_MS, waitExit, windowsTextSize, type OwnedProcess } from "./installed-app";
import { appCopy } from "./stash-app";
import { close, ControlType, find, findWithin, findLiveRegions, invoke, MAX_CALL_MS, MAX_WAIT_MS, readText, setValue, showContextMenu, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts", "./contrast.ts"]) printOrigin(helper, import.meta.dir);
for (const source of ["../../src/frontend/history/TreeBrowser.tsx", "../../src/frontend/history/TreeFileView.tsx", "../../src/frontend/history/CommitChanges.tsx", "../../src/frontend/state/commit-tree.ts"]) printOrigin(source, import.meta.dir);

const TASK = "T039";
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const caseTimeout = (steps: number) => steps * STEP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS;
const KEY_WAIT_MS = 10_000;
const ACTION_WAIT_MS = 30_000;
const WALK = 40;
const SCALES = [150, 225] as const;

const OPEN_FOLDER = "Open folder… (Ctrl+O)";
const SHOW_IN_TREE = "Show in File tree";
// Plan.md D9 "Path missing".
const missing = (path: string) => `${path} is not in this commit.`;

const lines = (prefix: string, upper = 0) => Array.from({ length: 20 }, (_, i) => `${i + 1 === upper ? prefix.toUpperCase() : prefix}${i + 1}\n`).join("");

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
const FOCUSED_ITEM = `document.activeElement?.closest('[role=menuitem]')?.querySelector('[data-slot=menu-label]')?.textContent ?? null`;
const historyList = `document.querySelector('[data-history-list]')`;
const selectedRow = `(document.querySelector('[data-history-list] [role=option][aria-selected=true]')?.dataset.rowId ?? null)`;
const headRow = `(document.querySelector('[data-history-list] [role=option] .badge')?.closest('[role=option]')?.dataset.rowId ?? null)`;
const fileRow = (name: string, status: string) => `document.querySelector(${js(`[data-section=changedFiles] [role=treeitem][aria-label="${name}, ${status}"]`)})`;
const treeItem = (label: string) => `document.querySelector(${js(`[data-slot=file-tree] [role=tree] [role=treeitem][aria-label="${label}"]`)})`;
const ROOT_LABELS = `[...document.querySelectorAll('[data-slot=file-tree] [role=tree] [role=treeitem][aria-level="1"]')].map((e) => e.getAttribute('aria-label'))`;
const SELECTED_TAB = `document.querySelector('[role=tablist][aria-label="Files of the commit"] [role=tab][aria-selected=true]')?.textContent ?? null`;
const changedTab = `[...document.querySelectorAll('[role=tablist][aria-label="Files of the commit"] [role=tab]')].find((t) => t.textContent.startsWith('Changed files'))`;
// Spec FR-028: the keys move the focus. The selection is not part of the key rule.
const ACTIVE_TREE_ITEM = `(() => { const a = document.activeElement; return a?.getAttribute('role') === 'treeitem' && a.closest('[data-slot=file-tree]') ? { label: a.getAttribute('aria-label'), level: a.getAttribute('aria-level'), expanded: a.getAttribute('aria-expanded') } : null; })()`;
type TreeFocus = { label: string | null; level: string | null; expanded: string | null } | null;
const CONTENT_LINES = `[...(document.querySelector('[data-slot=tree-file] [role=region][aria-label="File content"]')?.querySelectorAll('.select-text') ?? [])].map((e) => e.textContent)`;
const treeNote = (text: string) => `[...document.querySelectorAll('[data-slot=file-tree] p')].find((p) => p.textContent === ${js(text)}) ?? null`;

const FACTS = `(() => {
  const text = (e) => (e?.textContent ?? '').trim().slice(0, 300);
  const a = document.activeElement;
  return { active: a === null ? null : (a.getAttribute('aria-label') ?? a.tagName + ' ' + text(a).slice(0, 60)), status: text(document.querySelector('[data-slot=status-region] footer')), menus: [...document.querySelectorAll('[role=menu]')].map(text), tab: ${SELECTED_TAB}, tree: text(document.querySelector('[data-slot=file-tree]')).slice(0, 200), selected: ${selectedRow} };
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
const focusIs = (c: Cdp, what: string, expected: NonNullable<TreeFocus>) => until<TreeFocus>(c, what, ACTIVE_TREE_ITEM, (v) => js(v) === js(expected));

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

// Polls the polite live regions until one reads `text` (tests/windows/uia.test.ts `waitStatus`).
async function waitStatus(processId: number, text: string, ms = ACTION_WAIT_MS): Promise<void> {
  const seen = new Set<string>();
  for (const end = performance.now() + ms; performance.now() < end; await Bun.sleep(50)) {
    for (const region of await findLiveRegions(processId, Math.max(0, Math.min(MAX_WAIT_MS, Math.ceil(end - performance.now()))))) {
      try {
        seen.add(readText(region));
      } finally {
        region.release();
      }
    }
    if (seen.has(text)) return;
  }
  throw new Error(`no status region reads ${js(text)} after ${ms} ms: ${js([...seen])}`);
}

describe.skipIf(process.platform !== "win32")("T039 packaged File tree", () => {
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
  const installed = "app" in discovery ? appCopy(discovery.app) : null;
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
  const rootNames = (repo: string, oid: string) => g(repo, ["ls-tree", "-z", "--name-only", oid]).split("\0").filter((n) => n !== "");
  const blobLines = (repo: string, spec: string) => g(repo, ["cat-file", "blob", spec]).split("\n").slice(0, -1);

  type World = { repo: string; p0: string; c1: string; c2: string };
  let builds = 0;
  // One branch. p0 adds 0.txt and a.txt. c1 adds dir/b.txt. c2 changes a.txt and dir/b.txt.
  function build(name: string): World {
    const repo = join(fixtureDir(`${name}-${++builds}`), "repo");
    mkdirSync(join(repo, "dir"), { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) g(repo, ["config", key, value]);
    let day = 0;
    const commit = (files: Record<string, string>, message: string) => {
      for (const [path, text] of Object.entries(files)) writeFileSync(join(repo, path), text);
      g(repo, ["add", "--", ...Object.keys(files)]);
      const date = `2026-01-0${++day}T00:00:00+0000`;
      g(repo, ["commit", "-q", "--no-verify", "-m", message], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      return rev(repo, "HEAD");
    };
    const p0 = commit({ "0.txt": lines("z"), "a.txt": lines("a") }, "p0");
    const c1 = commit({ "dir/b.txt": lines("b") }, "c1");
    const c2 = commit({ "a.txt": lines("a", 5), "dir/b.txt": lines("b", 7) }, "c2");
    return { repo, p0, c1, c2 };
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

  type Session = { app: OwnedProcess; c: Cdp; ipc: IpcLog; w: World };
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
    await use(findWithin(app.pid, "Select Git", ControlType.Button, START_WAIT_MS), invoke);
    const c = await connectPage(port, MAX_WAIT_MS);
    sockets.add(c);
    const ipc = await watchIpc(c);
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
    await until<boolean>(c, "the History rows", `document.querySelector('[data-view="history"]')?.hidden === false && ${headRow} === ${js(w.c2)}`, (v) => v, ACTION_WAIT_MS);
    return { app, c, ipc, w };
  }
  async function end(s: Session): Promise<void> {
    s.c.close();
    sockets.delete(s.c);
    s.app.stop();
    owned.delete(s.app);
    expect(await waitExit(s.app)).not.toBeNull();
  }

  // `home` false: Down from the selected commit, so the walk passes no Working directory or Index row.
  async function toCommit(s: Session, oid: string, home = true): Promise<void> {
    await focusOn(s.c, historyList, "the History list");
    if (home) await press(s.c, "Home");
    // Each step waits for the new selection, so a late state update never lets the walk pass the commit.
    for (let i = 0, at = await s.c.evaluate<string | null>(selectedRow); i < WALK && at !== oid; i++) {
      await press(s.c, "ArrowDown");
      const before = at;
      at = await s.c.poll<string | null>(selectedRow, (v) => v !== before, KEY_WAIT_MS);
    }
    await until<string | null>(s.c, `the selected commit ${oid}`, selectedRow, (v) => v === oid);
  }
  // The 012 T045 `toFile` steps for the constrained layout profile.
  async function toFile(s: Session, oid: string, name: string, status = "modified"): Promise<void> {
    await toCommit(s, oid);
    const profile = await s.c.evaluate<string | null>(`document.querySelector('[data-profile]')?.dataset.profile ?? null`);
    if (profile === "constrained") {
      const tab = (label: string) => `[...document.querySelectorAll('[data-section=commitDetails] [role=tab]')].find((e) => e.textContent.trim() === ${js(label)})`;
      await focusOn(s.c, tab("Commit"), "the Commit tab");
      await press(s.c, "ArrowRight");
      await until<boolean>(s.c, "the focus on the Changes tab", `document.activeElement === (${tab("Changes")})`, (v) => v);
      await press(s.c, "Enter");
      await until<boolean>(s.c, "the shown Changes panel", `(() => { const t = ${tab("Changes")}; const p = document.getElementById(t.getAttribute('aria-controls')); return t.getAttribute('aria-selected') === 'true' && p?.hidden === false && !p.inert; })()`, (v) => v);
    } else if (profile !== "wide" && profile !== "narrow") throw new Error(`unknown layout profile ${js(profile)}: profiles.ts \`Profile\` is wide, narrow, or constrained`);
    await focusOn(s.c, fileRow(name, status), `the file row ${name}`);
    await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
  }
  // Spec FR-023, FR-024: the File tree tab shows, the root lists `ls-tree` of the commit, and b.txt has the focus and the selection below an expanded dir.
  async function revealed(s: Session, oid: string): Promise<void> {
    await until<string | null>(s.c, "the File tree tab", SELECTED_TAB, (v) => v === "File tree", ACTION_WAIT_MS);
    await focusIs(s.c, "the focus on the revealed b.txt", { label: "b.txt", level: "2", expanded: null });
    expect(await s.c.evaluate<string | null>(`document.activeElement.getAttribute('aria-selected')`)).toBe("true");
    expect(await s.c.evaluate<string | null>(`(${treeItem("dir")})?.getAttribute('aria-expanded') ?? null`)).toBe("true");
    const expected = rootNames(s.w.repo, oid);
    const root = await s.c.evaluate<string[]>(ROOT_LABELS);
    expect([...root].sort()).toEqual([...expected].sort());
  }
  async function backToList(s: Session): Promise<void> {
    await focusOn(s.c, changedTab, "the Changed files tab");
    await press(s.c, "Enter");
    await until<string | null>(s.c, "the Changed files tab", SELECTED_TAB, (v) => v?.startsWith("Changed files") === true);
  }

  test.skipIf(reason !== null)("FR-023, FR-024, FR-026: T on dir/b.txt opens the File tree, reveals and focuses b.txt, lists ls-tree at the root, and shows the content of cat-file", async () => {
    const w = build("t-key");
    const s = await session("t-key", w);
    try {
      await toFile(s, w.c2, "b.txt");
      await press(s.c, "t");
      await revealed(s, w.c2);
      const content = await until<string[]>(s.c, "the content of b.txt", CONTENT_LINES, (v) => v.length > 0, ACTION_WAIT_MS);
      expect(content).toEqual(blobLines(w.repo, `${w.c2}:dir/b.txt`));
    } finally {
      await end(s);
    }
  }, caseTimeout(30));

  test.skipIf(reason !== null)("after an outside commit and F5, the open file of the File tree stays open, and its focus and its scroll position stay", async () => {
    const built = build("t-refresh");
    // The file is longer than any window, so its view scrolls.
    const long = Array.from({ length: 400 }, (_, i) => `long ${i + 1}\n`).join("");
    const next = (path: string, text: string, day: number) => {
      writeFileSync(join(built.repo, path), text);
      const date = `2026-01-0${day}T00:00:00+0000`;
      g(built.repo, ["add", "--", path]);
      g(built.repo, ["commit", "-q", "--no-verify", "-m", `day ${day}`], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      return rev(built.repo, "HEAD");
    };
    const w = { ...built, c2: next("dir/b.txt", long, 4) };
    const s = await session("t-refresh", w);
    try {
      await toFile(s, w.c2, "b.txt");
      await press(s.c, "t");
      await revealed(s, w.c2);
      const region = `document.querySelector('[data-slot=tree-file] [role=region][aria-label="File content"]')`;
      await until<boolean>(s.c, "the scrollable content of b.txt", `(${region})?.scrollHeight > (${region})?.clientHeight + 1000`, (v) => v, ACTION_WAIT_MS);
      await focusOn(s.c, region, "the file content");
      await s.c.evaluate(`(${region}).scrollTop = 1000; true`);
      await settle(s.c);
      type View = { tab: string | null; commit: string | null; file: string | null; focused: boolean; top: number; lines: string[] };
      const VIEW = `({ tab: ${SELECTED_TAB}, commit: ${selectedRow}, file: document.querySelector('[data-slot=tree-file] span')?.textContent ?? null, focused: !!(${region}) && document.activeElement === (${region}), top: (${region})?.scrollTop ?? -1, lines: ${CONTENT_LINES} })`;
      const before = await s.c.evaluate<View>(VIEW);
      expect({ tab: before.tab, commit: before.commit, focused: before.focused, scrolled: before.top > 0, lines: before.lines.length > 0 }).toEqual({ tab: "File tree", commit: w.c2, focused: true, scrolled: true, lines: true });
      expect(before.file).toContain("b.txt");
      const tip = next("a.txt", "outside\n", 5);
      await press(s.c, "F5");
      await until<string | null>(s.c, "the outside commit in History", headRow, (v) => v === tip, ACTION_WAIT_MS);
      await until<boolean>(s.c, "a complete status read", `${SETTLED} && document.querySelector('[data-slot=tree-file][aria-busy]') === null`, (v) => v, ACTION_WAIT_MS);
      await settle(s.c);
      expect(await s.c.evaluate<View>(VIEW)).toEqual(before);
    } finally {
      await end(s);
    }
  }, caseTimeout(30));

  test.skipIf(reason !== null)("FR-031: Show in File tree from the row menu by right-click, Shift+F10, and the Menu key reveals b.txt", async () => {
    const w = build("t-menu");
    const s = await session("t-menu", w);
    try {
      for (const how of ["Shift+F10", "the Menu key", "a right-click"]) {
        await toFile(s, w.c2, "b.txt");
        if (how === "Shift+F10") await press(s.c, "F10", MOD.Shift);
        else if (how === "the Menu key") await press(s.c, "ContextMenu");
        else await uia(s.app.pid, "b.txt, modified", ControlType.TreeItem, (e) => expect(showContextMenu(e)).toBe(0));
        await until<boolean>(s.c, `the row menu by ${how}`, `!!(${MENU})`, (v) => v);
        for (let i = 0; i < 30 && (await s.c.evaluate<string | null>(FOCUSED_ITEM)) !== SHOW_IN_TREE; i++) await press(s.c, "ArrowDown");
        await until<string | null>(s.c, `the focus on ${SHOW_IN_TREE} after ${how}`, FOCUSED_ITEM, (v) => v === SHOW_IN_TREE);
        await press(s.c, "Enter");
        await until<boolean>(s.c, "the closed menu", nothingOpen, (v) => v);
        await revealed(s, w.c2);
        await backToList(s);
      }
    } finally {
      await end(s);
    }
  }, caseTimeout(60));

  test.skipIf(reason !== null)("FR-028: the File tree keys: Left to the parent, Left collapses, Right expands, Right to the child, Home, End, Down, and Up move the focus and the selection", async () => {
    const w = build("keys");
    const s = await session("keys", w);
    try {
      await toFile(s, w.c2, "b.txt");
      await press(s.c, "t");
      await revealed(s, w.c2);
      await press(s.c, "ArrowLeft");
      await focusIs(s.c, "Left to dir", { label: "dir", level: "1", expanded: "true" });
      await press(s.c, "ArrowLeft");
      await focusIs(s.c, "Left collapses dir", { label: "dir", level: "1", expanded: "false" });
      expect(await s.c.evaluate<boolean>(`${treeItem("b.txt")} === null`)).toBe(true);
      await press(s.c, "ArrowRight");
      await focusIs(s.c, "Right expands dir", { label: "dir", level: "1", expanded: "true" });
      await press(s.c, "ArrowRight");
      await focusIs(s.c, "Right to b.txt", { label: "b.txt", level: "2", expanded: null });
      // The service lists folders first (data-model §4.1), so dir is the first row and the last root file is the last row.
      const rows = await s.c.evaluate<string[]>(`[...document.querySelectorAll('[data-slot=file-tree] [role=tree] [role=treeitem]')].map((e) => e.getAttribute('aria-label'))`);
      console.log(`TREE ${TASK}: rows ${js(rows)}`);
      await press(s.c, "Home");
      await focusIs(s.c, "Home", { label: rows[0]!, level: "1", expanded: "true" });
      await press(s.c, "End");
      await focusIs(s.c, "End", { label: rows.at(-1)!, level: "1", expanded: null });
      await press(s.c, "ArrowUp");
      await focusIs(s.c, "Up", { label: rows.at(-2)!, level: rows.at(-2) === "b.txt" ? "2" : "1", expanded: null });
      await press(s.c, "ArrowDown");
      await focusIs(s.c, "Down", { label: rows.at(-1)!, level: "1", expanded: null });
      expect(rows[0]).toBe("dir");
    } finally {
      await end(s);
    }
  }, caseTimeout(40));

  test.skipIf(reason !== null)("FR-027: Blame of the tree file b.txt runs readBlame with the tree source and shows the Blame view", async () => {
    const w = build("blame");
    const s = await session("blame", w);
    try {
      await toFile(s, w.c2, "b.txt");
      await press(s.c, "t");
      await revealed(s, w.c2);
      const blame = `[...(document.querySelector('[data-slot=tree-file]')?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Blame') ?? null`;
      await until<boolean>(s.c, "the Blame button", `!!(${blame}) && (${blame}).getAttribute('aria-disabled') === null`, (v) => v, ACTION_WAIT_MS);
      await focusOn(s.c, blame, "the Blame button");
      await press(s.c, "Enter");
      const calls = await s.ipc.wait("read_blame", 1, ACTION_WAIT_MS);
      const reply = await s.ipc.body<{ state: string; code?: string }>(calls[0]!);
      console.log(`BLAME ${TASK}: state=${reply.state} code=${reply.code ?? "-"}`);
      expect(reply.state).toBe("succeeded");
      await until<boolean>(s.c, "the Blame view", `!!document.querySelector('[data-slot=blame-view]')`, (v) => v, ACTION_WAIT_MS);
    } finally {
      await end(s);
    }
  }, caseTimeout(30));

  // Spec FR-025, plan.md D9 "Path missing": the tree of p0 has no dir/b.txt.
  async function missingNotice(s: Session): Promise<string> {
    await toFile(s, s.w.c2, "b.txt");
    await press(s.c, "t");
    await revealed(s, s.w.c2);
    // Each step waits for its reveal: a new commit while a tree load runs has no current path to reveal.
    await toCommit(s, s.w.c1, false);
    await until<string | null>(s.c, "the revealed b.txt in c1", `(${treeItem("b.txt")})?.getAttribute('aria-selected') ?? null`, (v) => v === "true", ACTION_WAIT_MS);
    await toCommit(s, s.w.p0, false);
    const text = missing("dir/b.txt");
    await until<boolean>(s.c, "the Path missing notice", `!!(${treeNote(text)})`, (v) => v, ACTION_WAIT_MS);
    expect([...(await s.c.evaluate<string[]>(ROOT_LABELS))].sort()).toEqual(rootNames(s.w.repo, s.w.p0).sort());
    return text;
  }

  test.skipIf(reason !== null)("FR-025: with the File tree shown, a commit without dir/b.txt loads its tree and shows the Path missing notice", async () => {
    const w = build("missing");
    const s = await session("missing", w);
    try {
      await missingNotice(s);
    } finally {
      await end(s);
    }
  }, caseTimeout(30));

  // Expected red on app copy c2: the File tree notices are not in a live region there.
  test.skipIf(reason !== null)("SC-008: the Path missing notice reaches a polite UIA live region", async () => {
    const w = build("missing-live");
    const s = await session("missing-live", w);
    try {
      await waitStatus(s.app.pid, await missingNotice(s));
    } finally {
      await end(s);
    }
  }, caseTimeout(30));

  test.skipIf(reason !== null)("SC-008: in Dark, Light, and forced colors the selected tree row and the content text keep 4.5:1", async () => {
    const w = build("contrast");
    const s = await session("contrast", w);
    try {
      await toFile(s, w.c2, "b.txt");
      await press(s.c, "t");
      await revealed(s, w.c2);
      await until<string[]>(s.c, "the content", CONTENT_LINES, (v) => v.length > 0, ACTION_WAIT_MS);
      for (const scheme of ["dark", "light", "forced"] as const) {
        await emulate(s.c, scheme);
        await contrast(s.c, scheme, [
          ["selected row", `[...(${treeItem("b.txt")}).querySelectorAll('span')].find((e) => e.textContent === 'b.txt')`],
          ["content", `document.querySelector('[data-slot=tree-file] [role=region][aria-label="File content"] .select-text')`],
        ]);
      }
      console.log(`OBSERVATION ${TASK}: Windows contrast theme: unverified (the forced-colors case is the CDP emulation)`);
    } finally {
      await end(s);
    }
  }, caseTimeout(30));

  const size = process.platform === "win32" && reason === null ? windowsTextSize() : null;
  if (size !== null) console.log(`OBSERVATION ${TASK}: text scale ${size}%`);
  for (const target of SCALES) {
    const scaleReason = reason ?? (size === target ? null : `missing capability text-scale-${target}: the current text size is ${size}% (set Settings > Accessibility > Text size to ${target}% and run again)`);
    if (scaleReason !== null && reason === null) console.log(`SKIP ${TASK} text scale ${target}%: ${scaleReason} (unverified)`);
    test.skipIf(scaleReason !== null)(`SC-008 at text size ${target}%: the tabs, the focused tree row, and the Blame button lie inside the window`, async () => {
      const w = build(`scale-${target}`);
      const s = await session(`scale-${target}`, w);
      try {
        await assertTextScale(s.c, `${TASK} file tree SC-008 ${target}%`, target);
        await toFile(s, w.c2, "b.txt");
        await press(s.c, "t");
        await revealed(s, w.c2);
        const blame = `[...(document.querySelector('[data-slot=tree-file]')?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Blame')`;
        await until<boolean>(s.c, "the Blame button", `!!(${blame})`, (v) => v, ACTION_WAIT_MS);
        const geometry = await s.c.evaluate<unknown>(
          `(() => { ${INSIDE_WINDOW} const lies = (e) => inside(e.getBoundingClientRect()); return { tabs: [...document.querySelectorAll('[role=tablist][aria-label="Files of the commit"] [role=tab]')].map(lies), row: lies(document.activeElement), blame: lies(${blame}) }; })()`,
        );
        console.log(`GEOMETRY ${TASK}: ${target}% ${js(geometry)}`);
        expect(geometry).toEqual({ tabs: [true, true], row: true, blame: true });
      } finally {
        await end(s);
      }
    }, caseTimeout(30));
  }
});
