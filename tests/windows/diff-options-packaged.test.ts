// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 016 T031: the diff view options and the comparison pane of the packaged app-folder copy (`ARBARETO_APP_DIR`, 012 research.md R7 T041). Spec US1 to US5, plan.md D4 to D6, D9. `Local: Windows`, `Local: package`.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the OS pointer. A pointer step is CDP `Input.dispatchMouseEvent`, and a right-click is UIA ShowContextMenu.
// Each expected diff is `git show` with the same `-U<n>` or whitespace option. Pierre renders the rows in the shadow root of its host (`data-line-type`).
// Control mutation: `src/frontend/changes/DiffToolbar.tsx` `step` uses `value.context` in place of `value.context + by`. The case must turn red.
// Control mutations for app builds: `DiffToolbar.tsx` `viewBlocks` returns `false` (the S, U, and R cases), and `BranchActions.tsx` `onCompare` swaps `left` and `right` (the comparison case).
// The forced-colors case is the CDP emulation. A real Windows contrast theme stays unverified.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { repositoryDigest } from "../git/history-fixtures";
import { printOrigin } from "../origin";
import { assertTextScale, connectPage, freePort, INSIDE_WINDOW, keyEvents, MOD, showReferences, type Cdp, type KeyEvent } from "./cdp";
import { decodePng, formatMeasurement, measure, THRESHOLD } from "./contrast";
import { appEnv, COMMIT_VIEW, descendants, findInstalledApp, HISTORY_VIEW, HOOK_LIMIT_MS, PROBE_TIMEOUT_MS, processRecords, readAppFolder, readUninstallEntry, selectGit, SETTLED, startInstalledApp, WAIT_MS, waitExit, windowsTextSize, type OwnedProcess } from "./installed-app";
import { appCopy } from "./stash-app";
import { close, ControlType, find, invoke, MAX_CALL_MS, MAX_WAIT_MS, setValue, showContextMenu, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts", "./contrast.ts"]) printOrigin(helper, import.meta.dir);
for (const source of ["../../src/frontend/changes/DiffToolbar.tsx", "../../src/frontend/changes/HunkControls.tsx", "../../src/frontend/history/CommitChanges.tsx", "../../src/frontend/history/CommitActions.tsx", "../../src/frontend/history/ComparisonPane.tsx", "../../src/frontend/branches/BranchActions.tsx"]) printOrigin(source, import.meta.dir);

const TASK = "T031";
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const caseTimeout = (steps: number) => steps * STEP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS;
const KEY_WAIT_MS = 10_000;
const ACTION_WAIT_MS = 30_000;
const WALK = 30;
const SCALES = [150, 225] as const;

// ---- App texts (plan.md D9; src/frontend/changes/DiffToolbar.tsx `VIEW_TEXT`) ----

const OPEN_FOLDER = "Open folder… (Ctrl+O)";
const TOOLBAR = "Diff view options";
const WHITESPACE = "Whitespace";
const IGNORE_ALL = "Ignore all whitespace";
// The roving order of the toolbar items (plan.md D4).
const ITEMS = [WHITESPACE, "Fewer context lines", "More context lines", "Show entire file", "Word diff", "Default view"];
// The whitespace modes and their Git options (plan.md D1).
const MODES: readonly [text: string, options: string[]][] = [["Ignore whitespace at line end", ["--ignore-space-at-eol"]], ["Ignore whitespace changes", ["--ignore-space-change"]], [IGNORE_ALL, ["--ignore-all-space"]], ["Show all whitespace", []]];
const VIEW_BLOCK = "Hunk and line actions need the default view.";
const COMPARE_GROUP = "Compare";
const MARK = "Mark for comparison";
const MARKED = "Marked for comparison";
const COMPARE_WORKTREE = "Compare with working tree";
const short = (oid: string) => oid.slice(0, 12);
const count = (n: number) => (n === 1 ? "1 context line" : `${n} context lines`);
const hunks = (n: number) => `${n} ${n === 1 ? "hunk" : "hunks"}`;

// ---- CDP keys ----

// `cdp.ts` has no End, U, or Menu key. winuser.h VK_END is 0x23, VK_U is 0x55, and VK_APPS is 0x5D.
const tap = (key: string, code: string, vk: number): KeyEvent[] => (["rawKeyDown", "keyUp"] as const).map((type) => ({ type, key, code, windowsVirtualKeyCode: vk, modifiers: 0 }));
const LOCAL_KEYS: Record<string, KeyEvent[]> = { End: tap("End", "End", 0x23), u: tap("u", "KeyU", 0x55), ContextMenu: tap("ContextMenu", "ContextMenu", 0x5d) };
async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  for (const params of LOCAL_KEYS[name] ?? keyEvents(name, modifiers, { typed: true })) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: ${name} mods=${modifiers}`);
}

const js = (value: unknown) => JSON.stringify(value);
const open = (selector: string) => `[...document.querySelectorAll(${js(selector)})].filter((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))`;
const historyList = `document.querySelector('[data-history-list]')`;
const selectedRow = `(document.querySelector('[data-history-list] [role=option][aria-selected=true]')?.dataset.rowId ?? null)`;
const headRow = `(document.querySelector('[data-history-list] [role=option] .badge')?.closest('[role=option]')?.dataset.rowId ?? null)`;
const toolbarIn = (section: "historyDiff" | "comparison") => `document.querySelector(${js(`[data-section=${section}] [role=toolbar][aria-label="${TOOLBAR}"]`)})`;
const toolbar = toolbarIn("historyDiff");
const item = (i: number, bar = toolbar) => `(${bar})?.querySelectorAll('[data-toolbar-item]')[${i}]`;
const pressed = (i: number) => `(${item(i)})?.getAttribute('aria-pressed') ?? null`;
const ACTIVE_NAME = `(document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent.trim() ?? null)`;
const COUNT_TEXT = `((${toolbar})?.querySelector('[data-slot=context-count]')?.textContent ?? null)`;
const HUNK_TEXT = `(document.querySelector('[data-section=historyDiff] [data-slot=diff-header] > span.num')?.textContent ?? null)`;
const MENU = `${open("[role=menu]")}[0]`;
const menuName = `(${MENU})?.getAttribute('aria-label') ?? null`;
const menuItem = (label: string) => `[...((${MENU})?.querySelectorAll('[role=menuitem]') ?? [])].find((i) => i.querySelector('[data-slot=menu-label]')?.textContent === ${js(label)})`;
const radioItem = (label: string) => `[...((${MENU})?.querySelectorAll('[role=menuitemradio]') ?? [])].find((e) => e.textContent.trim() === ${js(label)})`;
// The Compare group: each item label, and the text of its unavailable reason.
const compareGroup = `(() => { const g = [...((${MENU})?.querySelectorAll('[data-slot=dropdown-menu-group]') ?? [])].find((e) => e.querySelector('[data-slot=dropdown-menu-label]')?.textContent === ${js(COMPARE_GROUP)}); return g === undefined ? null : [...g.querySelectorAll('[role=menuitem]')].map((i) => [i.querySelector('[data-slot=menu-label]')?.textContent ?? null, i.getAttribute('aria-disabled') === 'true' ? (document.getElementById(i.getAttribute('aria-describedby') ?? '')?.textContent ?? '') : null]); })()`;
const rowById = (oid: string) => `document.querySelector('[data-history-list] [role=option][data-row-id="${oid}"]')`;
const PANE = `document.querySelector('[data-slot=comparison-pane]')`;
const PANE_TITLE = `((${PANE})?.querySelector('h2')?.textContent ?? null)`;
const paneButton = (text: string) => `[...((${PANE})?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === ${js(text)})`;
const PANE_FILES = `[...((${PANE})?.querySelectorAll('[data-section=changedFiles] [role=treeitem]') ?? [])].map((e) => e.getAttribute('aria-label')).sort()`;
const diffBody = (section: "historyDiff" | "comparison") => `document.querySelector('[data-section=${section}] [data-slot=diff-body]')`;
// HunkControls.tsx `ReasonLine`: the shown parts of the line, without the hidden descriptions.
const REASON_LINE = `[...(document.querySelector('[data-section=comparison] [data-slot=reason-line]')?.childNodes ?? [])].filter((n) => n.nodeType === 3 || !n.hidden).map((n) => n.textContent).join('')`;
const statusTexts = `[...(document.querySelector('[data-slot=status-region] footer')?.querySelectorAll('[role=status]') ?? [])].map((e) => e.textContent.trim())`;
const OPEN_DIALOGS = `${open("[role=alertdialog],[role=dialog]")}.length`;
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

// The page waits for the end of every running animation, then for one frame.
const settle = (c: Cdp) => c.evaluate(`Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))).then(() => new Promise((done) => requestAnimationFrame(() => done(true))))`);
// A real click through CDP. The pointer first leaves the last control, so its tooltip closes.
async function click(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} shows`, `!!(${expression})`, (v) => v, ACTION_WAIT_MS);
  await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  await settle(c);
  const at = await until<{ x: number; y: number; hit: boolean } | null>(c, `${what} at its point`, `(() => { const e = ${expression}; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2; return { x, y, hit: e.contains(document.elementFromPoint(x, y)) }; })()`, (v) => v?.hit === true);
  await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at!.x, y: at!.y });
  for (const type of ["mousePressed", "mouseReleased"]) await c.send("Input.dispatchMouseEvent", { type, x: at!.x, y: at!.y, button: "left", clickCount: 1 });
  console.log(`CLICK ${TASK}: ${what}`);
}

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

describe.skipIf(process.platform !== "win32")("T031 packaged diff view options and comparisons", () => {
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
  const installed = "app" in discovery ? appCopy(discovery.app) : null;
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

  // T031: the installed app is not the app under test. Its uninstall entry and its `arbareto.exe` keep their state.
  const installedState = () => ({ entry: readUninstallEntry(), app: findInstalledApp(readUninstallEntry) });
  const installedBefore = reason === null ? installedState() : null;
  afterAll(() => {
    if (installedBefore === null) return;
    const after = installedState();
    console.log(`INSTALLED ${TASK}: before=${js(installedBefore)} after=${js(after)}`);
    expect(after).toEqual(installedBefore);
  }, HOOK_LIMIT_MS);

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

  // `c1` is the HEAD commit: `session` waits for its row.
  type World = { repo: string; p0: string; c1: string };
  let builds = 0;
  // p0 adds w.txt with 20 lines. c1 changes the text of line 5 and only the inner whitespace of line 14. Lines 6 to 13 stay, so 3 context lines give two hunks and 4 give one.
  // T043: 1,000 lines. c1 changes each 40th line, so 3 context lines give 25 hunks.
  const LONG = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [(i + 1) * 40, `LINE ${(i + 1) * 40}`]));
  // Another case gives its own edited lines and line count.
  function build(name: string, edits: Record<number, string> = { 5: "LINE 5", 14: "line  14" }, length = 20): World {
    const repo = join(fixtureDir(`${name}-${++builds}`), "repo");
    mkdirSync(repo, { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"]] as const) g(repo, ["config", key, value]);
    const text = (edit: boolean) => Array.from({ length }, (_, i) => (edit ? edits[i + 1] : undefined) ?? `line ${i + 1}`).join("\n") + "\n";
    let day = 0;
    const commit = (edit: boolean, message: string) => {
      writeFileSync(join(repo, "w.txt"), text(edit));
      g(repo, ["add", "--", "w.txt"]);
      const date = `2026-01-0${++day}T00:00:00+0000`;
      g(repo, ["commit", "-q", "--no-verify", "-m", message], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      return rev(repo, "HEAD");
    };
    return { repo, p0: commit(false, "p0"), c1: commit(true, "c1") };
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

  async function toCommit(s: Session, oid: string): Promise<void> {
    await focusOn(s.c, historyList, "the History list");
    // The Working directory and Index rows come before the commit rows.
    await press(s.c, "Home");
    for (let i = 0; i < WALK && (await s.c.evaluate<string | null>(selectedRow)) !== oid; i++) await press(s.c, "ArrowDown");
    await until<string | null>(s.c, `the selected ${short(oid)}`, selectedRow, (v) => v === oid);
  }
  // The constrained profile shows the diff in the Changes tab (CommitDetails.tsx).
  async function toDiff(s: Session, oid: string): Promise<void> {
    await toCommit(s, oid);
    if ((await s.c.evaluate<string | null>(`document.querySelector('[data-profile]')?.dataset.profile ?? null`)) === "constrained") {
      const tab = (name: string) => `[...document.querySelectorAll('[data-section=commitDetails] [role=tab]')].find((e) => e.textContent.trim() === ${js(name)})`;
      await focusOn(s.c, tab("Commit"), "the Commit tab");
      await press(s.c, "ArrowRight");
      await until<boolean>(s.c, "the focus on the Changes tab", `document.activeElement === (${tab("Changes")})`, (v) => v);
      await press(s.c, "Enter");
    }
    await until<string | null>(s.c, "the context count", COUNT_TEXT, (v) => v === count(3), ACTION_WAIT_MS);
  }
  // Runs toolbar item `i` of `bar` by pointer, or by the roving focus and Enter.
  type By = "pointer" | "keyboard";
  async function useItem(s: Session, by: By, i: number, bar = toolbar): Promise<void> {
    if (by === "pointer") return click(s.c, item(i, bar), `the toolbar item ${ITEMS[i]}`);
    await focusOn(s.c, `[...((${bar})?.querySelectorAll('[data-toolbar-item]') ?? [])].find((e) => e.tabIndex === 0)`, "the Tab stop of the toolbar");
    await press(s.c, "Home");
    for (let n = 0; n < i; n++) await press(s.c, "ArrowRight");
    await until<boolean>(s.c, `the focus on ${ITEMS[i]}`, `document.activeElement === (${item(i, bar)})`, (v) => v);
    await press(s.c, "Enter");
  }
  async function chooseMode(s: Session, by: By, label: string): Promise<void> {
    await useItem(s, by, 0);
    await until<string | null>(s.c, "the Whitespace menu", menuName, (v) => v === WHITESPACE);
    if (by === "pointer") await click(s.c, radioItem(label), label);
    else {
      for (let i = 0; i < 6 && !(await s.c.evaluate<boolean>(`!!(${radioItem(label)}) && document.activeElement === (${radioItem(label)})`)); i++) await press(s.c, "ArrowDown");
      await until<boolean>(s.c, `the focus on ${label}`, `document.activeElement === (${radioItem(label)})`, (v) => v);
      await press(s.c, "Enter");
    }
    if (await s.c.evaluate<boolean>(`!!(${MENU})`)) await press(s.c, "Escape");
    await until<boolean>(s.c, "the closed Whitespace menu", `!(${MENU})`, (v) => v);
  }

  test.skipIf(reason !== null)(
    "US1 to US3, D4: the toolbar walk by keyboard; More and Fewer change the context lines and the diff equals git show -U4 and -U3; the Whitespace menu by keyboard applies Ignore all whitespace and the diff equals git show -w",
    async () => {
      const w = build("options");
      const s = await session("options", w);
      try {
        await toDiff(s, w.c1);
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

  // ---- Each option by pointer and by keyboard (US1 to US3) ----

  for (const by of ["pointer", "keyboard"] as const) {
    test.skipIf(reason !== null)(
      `US1 to US3 by ${by}: each whitespace mode, More, Fewer, Show entire file, Word diff, and Default view apply, and each diff equals git show with the same option`,
      async () => {
        // Each edit is one hunk at 3 context lines: a text change, a space at the line end, a wider space, and a new space inside a word.
        const w = build(`each-${by}`, { 5: "LINE 5", 20: "line 20 ", 35: "line  35", 50: "li ne 50" }, 60);
        const s = await session(`each-${by}`, w);
        try {
          expect([[], ...MODES.map(([, options]) => options)].map((options) => oracle(w.repo, w.c1, ["-U3", ...options]).hunks)).toEqual([4, 3, 2, 1, 4]);
          await toDiff(s, w.c1);
          await diffEquals(s, "the default view", ["-U3"]);
          for (const [mode, options] of MODES) {
            await chooseMode(s, by, mode);
            await until<string | null>(s.c, "the Whitespace button name", `(${item(0)})?.getAttribute('aria-label') ?? null`, (v) => v === (options.length === 0 ? WHITESPACE : `${WHITESPACE}: ${mode}`));
            await diffEquals(s, `${mode} by ${by}`, ["-U3", ...options]);
          }
          await useItem(s, by, 2);
          await until<string | null>(s.c, "4 context lines", COUNT_TEXT, (v) => v === count(4));
          await diffEquals(s, `More by ${by}`, ["-U4"]);
          await useItem(s, by, 1);
          await until<string | null>(s.c, "3 context lines", COUNT_TEXT, (v) => v === count(3));
          await diffEquals(s, `Fewer by ${by}`, ["-U3"]);
          await useItem(s, by, 3);
          await until<string | null>(s.c, "the pressed Show entire file", pressed(3), (v) => v === "true");
          await until<string | null>(s.c, "the count text of the entire file", COUNT_TEXT, (v) => v === "Entire file");
          await diffEquals(s, `Show entire file by ${by}`, ["-U60"]);
          await useItem(s, by, 3);
          await until<string | null>(s.c, "the released Show entire file", pressed(3), (v) => v === "false");
          await useItem(s, by, 4);
          await until<string | null>(s.c, "the pressed Word diff", pressed(4), (v) => v === "true");
          await useItem(s, by, 5);
          await until<unknown>(s.c, "the default view", `[${pressed(3)}, ${pressed(4)}, ${COUNT_TEXT}, (${item(5)})?.getAttribute('aria-disabled')]`, (v) => js(v) === js(["false", "false", count(3), "true"]));
          await diffEquals(s, `Default view by ${by}`, ["-U3"]);
        } finally {
          await end(s);
        }
      },
      caseTimeout(60),
    );
  }

  // ---- S, U, and R in a non-default view (plan.md D5, D9 VIEW_BLOCK_S, _U, _R, _HS, _HR) ----

  test.skipIf(reason !== null)(
    "D5: in a non-default view S, R, and U in the Commit view and S and R in History show the action and the reason, open no dialog, and change no file of the repository",
    async () => {
      const w = build("block");
      writeFileSync(join(w.repo, "s.txt"), "staged\n");
      g(w.repo, ["add", "--", "s.txt"]);
      const edited = g(w.repo, ["show", "HEAD:w.txt"]).replace("line 9\n", "LINE 9\n");
      writeFileSync(join(w.repo, "w.txt"), edited);
      const before = repositoryDigest(w.repo);
      const s = await session("block", w);
      try {
        await uia(s.app.pid, COMMIT_VIEW, ControlType.Button, invoke);
        const bar = toolbarIn("comparison");
        const row = (list: "changes" | "staged", path: string) => `[...document.querySelectorAll('[data-file-tree=${list}] [role=treeitem]')].find((e) => e.getAttribute('aria-label') === ${js(path)})`;
        const keysOn = async (list: "changes" | "staged", path: string, keys: [key: string, lead: string][]) => {
          await focusOn(s.c, row(list, path), `the ${list} row ${path}`);
          await press(s.c, "Enter");
          await until<string | null>(s.c, `the selected ${path}`, `(${row(list, path)})?.getAttribute('aria-selected') ?? null`, (v) => v === "true");
          if (list === "changes") await useItem(s, "keyboard", 2, bar);
          await until<string | null>(s.c, "4 context lines", `((${bar})?.querySelector('[data-slot=context-count]')?.textContent ?? null)`, (v) => v === count(4));
          // The reason line holds VIEW_BLOCK only after the read with the new view.
          await until<string>(s.c, "the view reason", REASON_LINE, (v) => v.includes(VIEW_BLOCK.slice(0, -1)), ACTION_WAIT_MS);
          for (const [key, lead] of keys) {
            await focusOn(s.c, diffBody("comparison"), "the diff body");
            await press(s.c, key);
            await until<string>(s.c, `the reason of ${key}`, REASON_LINE, (v) => v.startsWith(`${lead} ${VIEW_BLOCK.slice(0, -1)}`));
            await settle(s.c);
            expect({ key, dialogs: await s.c.evaluate<number>(OPEN_DIALOGS) }).toEqual({ key, dialogs: 0 });
          }
        };
        await keysOn("changes", "w.txt", [["s", "Stage hunk is unavailable."], ["r", "Revert hunk is unavailable."]]);
        await keysOn("staged", "s.txt", [["u", "Unstage hunk is unavailable."]]);

        // The view options are one profile preference, so History shows the same view.
        await uia(s.app.pid, HISTORY_VIEW, ControlType.Button, invoke);
        await toCommit(s, w.c1);
        await until<string | null>(s.c, "4 context lines in History", COUNT_TEXT, (v) => v === count(4), ACTION_WAIT_MS);
        await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
        for (const [key, lead] of [["s", "Cherry-pick hunk is unavailable."], ["r", "Revert hunk is unavailable."]] as const) {
          await focusOn(s.c, diffBody("historyDiff"), "the History diff body");
          await press(s.c, key);
          await until<string[]>(s.c, `the status text of ${key}`, statusTexts, (v) => v.includes(`${lead} ${VIEW_BLOCK}`));
          expect({ key, dialogs: await s.c.evaluate<number>(OPEN_DIALOGS) }).toEqual({ key, dialogs: 0 });
        }
      } finally {
        await end(s);
      }
      // Spec SC-004: the index and every working byte.
      expect(repositoryDigest(w.repo)).toBe(before);
    },
    caseTimeout(50),
  );

  // ---- The commit menu group, the branch item, and the comparison pane (US4, US5) ----

  // main: p0 - c1. `topic` adds t.txt to p0. `same` is c1. The working tree changes a.txt again and holds an untracked file.
  function buildCompare(name: string): World & { topic: string } {
    const repo = join(fixtureDir(`${name}-${++builds}`), "repo");
    mkdirSync(repo, { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"]] as const) g(repo, ["config", key, value]);
    let day = 0;
    const commit = (files: Record<string, string | null>, message: string) => {
      for (const [path, text] of Object.entries(files)) {
        if (text === null) g(repo, ["rm", "-q", "--", path]);
        else {
          writeFileSync(join(repo, path), text);
          g(repo, ["add", "--", path]);
        }
      }
      const date = `2026-01-0${++day}T00:00:00+0000`;
      g(repo, ["commit", "-q", "--no-verify", "-m", message], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      return rev(repo, "HEAD");
    };
    const p0 = commit({ "a.txt": "one\ntwo\nthree\n", "d.txt": "delete me\n" }, "p0");
    g(repo, ["switch", "-q", "-c", "topic"]);
    const topic = commit({ "t.txt": "topic\n" }, "topic work");
    g(repo, ["switch", "-q", "main"]);
    const c1 = commit({ "a.txt": "one\nTWO\nthree\n", "d.txt": null, "n.txt": "new file\n" }, "c1");
    g(repo, ["branch", "same"]);
    writeFileSync(join(repo, "a.txt"), "one\nTWO\nTHREE\n");
    writeFileSync(join(repo, "u.txt"), "untracked\n");
    return { repo, p0, c1, topic };
  }
  const WORDS: Record<string, string> = { M: "modified", A: "added", D: "deleted" };
  // The Git oracle of the changed files: `git diff --name-status -z`. `--no-optional-locks` keeps the index (git(1)).
  const listing = (repo: string, sides: string[]) => {
    const f = g(repo, ["--no-optional-locks", "diff", "--name-status", "-z", "-M", "-l1000", ...sides, "--"]).split("\0").slice(0, -1);
    return Array.from({ length: f.length / 2 }, (_, i) => `${f[2 * i + 1]}, ${WORDS[f[2 * i]!]}`).sort();
  };
  async function shows(s: Session, title: string, files: string[] | null): Promise<void> {
    await until<string | null>(s.c, `the header ${title}`, PANE_TITLE, (v) => v === title, ACTION_WAIT_MS);
    if (files === null) return;
    expect({ title, files: await until<string[]>(s.c, `the files of ${title}`, PANE_FILES, (v) => js(v) === js(files), ACTION_WAIT_MS) }).toEqual({ title, files });
    console.log(`COMPARE ${TASK}: ${title}: ${js(files)}`);
  }
  async function menuByKey(s: Session, oid: string, key: "F10" | "ContextMenu" = "F10"): Promise<void> {
    await toCommit(s, oid);
    await press(s.c, key, key === "F10" ? MOD.Shift : 0);
    await until<string | null>(s.c, `the commit menu by ${key}`, menuName, (v) => v === `Actions for commit ${short(oid)}`);
  }
  async function choose(s: Session, label: string): Promise<void> {
    for (let i = 0; i < WALK && !(await s.c.evaluate<boolean>(`!!(${menuItem(label)}) && document.activeElement === (${menuItem(label)})`)); i++) await press(s.c, "ArrowDown");
    await until<boolean>(s.c, `the focus on ${label}`, `document.activeElement === (${menuItem(label)})`, (v) => v);
    await press(s.c, "Enter");
  }
  async function branchCompare(s: Session, branch: string): Promise<void> {
    const row = `[...document.querySelectorAll('[role=treeitem]')].find((e) => (e.getAttribute('aria-label') ?? '').startsWith(${js(`${branch}, local branch`)}))`;
    await focusOn(s.c, row, `the row ${branch}`);
    await press(s.c, "F10", MOD.Shift);
    await until<string | null>(s.c, `the menu of ${branch}`, menuName, (v) => v === `Actions for ${branch}`);
    await choose(s, "Compare with current branch (main)");
  }

  test.skipIf(reason !== null)(
    "US4, US5: the Compare group opens by right-click, Shift+F10, and the Menu key; the pane shows the marked commit, the swapped sides, the branch, the same commit, and the working tree; each file list equals Git",
    async () => {
      const w = buildCompare("compare");
      const before = repositoryDigest(w.repo);
      const s = await session("compare", w);
      try {
        const groupIs = (marked: [string, string | null][]) => until<unknown>(s.c, "the Compare group", compareGroup, (v) => js(v) === js([...marked, [COMPARE_WORKTREE, null]]));
        const unmarked: [string, string | null][] = [[MARK, null], ["Compare with marked commit", "No commit is marked."]];
        for (const key of ["F10", "ContextMenu"] as const) {
          await menuByKey(s, w.p0, key);
          await groupIs(unmarked);
          await press(s.c, "Escape");
          await until<boolean>(s.c, "the closed commit menu", `!(${MENU})`, (v) => v);
        }
        await toCommit(s, w.p0);
        const name = await s.c.evaluate<string>(`(${rowById(w.p0)}).getAttribute('aria-label')`);
        await uia(s.app.pid, name, undefined, (row) => expect(showContextMenu(row)).toBe(0));
        await until<string | null>(s.c, "the right-click menu", menuName, (v) => v === `Actions for commit ${short(w.p0)}`);
        await groupIs(unmarked);
        await click(s.c, menuItem(MARK), MARK);
        await until<boolean>(s.c, "the mark on the row", `((${rowById(w.p0)})?.getAttribute('aria-label') ?? '').endsWith(${js(`, ${MARKED}`)})`, (v) => v);

        // Plan.md D6: the marked commit is the left side.
        const marked = `Compare with marked commit (${short(w.p0)})`;
        await menuByKey(s, w.c1);
        await groupIs([[MARK, null], [marked, null]]);
        await choose(s, marked);
        await shows(s, `Comparing ${short(w.p0)} p0 with ${short(w.c1)} c1`, listing(w.repo, [w.p0, w.c1]));
        await click(s.c, paneButton("Swap sides"), "Swap sides");
        await shows(s, `Comparing ${short(w.c1)} c1 with ${short(w.p0)} p0`, listing(w.repo, [w.c1, w.p0]));
        await click(s.c, paneButton("Close comparison"), "Close comparison");
        await until<boolean>(s.c, "the closed comparison", `${PANE} === null`, (v) => v);

        // The branch item: HEAD is the left side, and "Swap sides" does not show (plan.md D6, mockup answer 3).
        await showReferences(s.c, ACTION_WAIT_MS);
        await branchCompare(s, "topic");
        await shows(s, `Comparing ${short(w.c1)} c1 with ${short(w.topic)} topic work`, listing(w.repo, [w.c1, w.topic]));
        expect(await s.c.evaluate<boolean>(`!!(${paneButton("Swap sides")})`)).toBe(false);
        await branchCompare(s, "same");
        await shows(s, `Comparing ${short(w.c1)} c1 with ${short(w.c1)} c1`, null);
        await until<boolean>(s.c, "the same-commit text", `[...${PANE}.querySelectorAll('p')].some((p) => p.textContent === 'Both sides are the same commit.')`, (v) => v);

        await menuByKey(s, w.p0);
        await choose(s, COMPARE_WORKTREE);
        const files = listing(w.repo, [w.p0]);
        expect(files).toEqual(["a.txt, modified", "d.txt, deleted", "n.txt, added"]);
        await shows(s, `Comparing ${short(w.p0)} p0 with the working tree`, files);
        await until<boolean>(s.c, "the untracked note", `[...${PANE}.querySelectorAll('p')].some((p) => p.textContent.trim() === 'Untracked files are not shown.')`, (v) => v);
      } finally {
        await end(s);
      }
      expect(repositoryDigest(w.repo)).toBe(before);
    },
    caseTimeout(80),
  );

  // ---- SC-008: contrast and text size ----

  test.skipIf(reason !== null)("SC-008: in Dark, Light, and forced colors the toolbar texts and the comparison header and note keep 4.5:1", async () => {
    const w = build("contrast");
    const s = await session("contrast", w);
    try {
      await toDiff(s, w.c1);
      await chooseMode(s, "keyboard", IGNORE_ALL);
      await until<string | null>(s.c, "the mode name", `(${item(0)})?.getAttribute('aria-label') ?? null`, (v) => v === `${WHITESPACE}: ${IGNORE_ALL}`);
      const schemes = ["dark", "light", "forced"] as const;
      for (const scheme of schemes) {
        await emulate(s.c, scheme);
        await contrast(s.c, scheme, [["whitespace mode", `(${item(0)})?.querySelector('span')`], ["context count", `(${toolbar})?.querySelector('[data-slot=context-count]')`], ["Default view", item(5)]]);
      }
      await menuByKey(s, w.p0);
      await choose(s, COMPARE_WORKTREE);
      await until<string | null>(s.c, "the comparison header", PANE_TITLE, (v) => v === `Comparing ${short(w.p0)} p0 with the working tree`, ACTION_WAIT_MS);
      for (const scheme of schemes) {
        await emulate(s.c, scheme);
        await contrast(s.c, scheme, [["comparison header", `${PANE}?.querySelector('h2')`], ["untracked note", `[...(${PANE}?.querySelectorAll('p') ?? [])].find((p) => p.textContent.trim() === 'Untracked files are not shown.')`], ["Close comparison", paneButton("Close comparison")]]);
      }
      console.log(`OBSERVATION ${TASK}: Windows contrast theme: unverified (the forced-colors case is the CDP emulation)`);
    } finally {
      await end(s);
    }
  }, caseTimeout(40));

  const size = process.platform === "win32" && reason === null ? windowsTextSize() : null;
  if (size !== null) console.log(`OBSERVATION ${TASK}: text scale ${size}%`);
  for (const target of SCALES) {
    const scaleReason = reason ?? (size === target ? null : `missing capability text-scale-${target}: the current text size is ${size}% (set Settings > Accessibility > Text size to ${target}% and run again)`);
    if (scaleReason !== null && reason === null) console.log(`SKIP ${TASK} text scale ${target}%: ${scaleReason} (unverified)`);
    test.skipIf(scaleReason !== null)(`SC-008 at text size ${target}%: every toolbar item and the buttons of the comparison pane lie inside the window`, async () => {
      const w = buildCompare(`scale-${target}`);
      const s = await session(`scale-${target}`, w);
      try {
        await assertTextScale(s.c, `${TASK} diff options SC-008 ${target}%`, target);
        await toDiff(s, w.c1);
        const inside = (elements: string) => s.c.evaluate<boolean[]>(`(() => { ${INSIDE_WINDOW} return [...${elements}].map((e) => { e.scrollIntoView({ block: 'nearest' }); return inside(e.getBoundingClientRect()); }); })()`);
        expect({ target, toolbar: await inside(`${toolbar}.querySelectorAll('[data-toolbar-item]')`) }).toEqual({ target, toolbar: ITEMS.map(() => true) });
        await menuByKey(s, w.p0);
        await choose(s, MARK);
        await menuByKey(s, w.c1);
        await choose(s, `Compare with marked commit (${short(w.p0)})`);
        await shows(s, `Comparing ${short(w.p0)} p0 with ${short(w.c1)} c1`, null);
        expect({ target, pane: await inside(`[${paneButton("Swap sides")}, ${paneButton("Close comparison")}]`) }).toEqual({ target, pane: [true, true] });
      } finally {
        await end(s);
      }
    }, caseTimeout(40));
  }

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
      const w = build("keep-line", LONG, 1000);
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
