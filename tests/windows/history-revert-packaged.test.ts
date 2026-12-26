// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 T045: the History file and line actions in the packaged app-folder copy (`ARBARETO_APP_DIR`, research.md R7 T041). Spec FR-004, FR-022a, FR-029 to FR-033, FR-041, FR-045, SC-009, SC-012; plan.md D10 to D13; constitution VI. `Local: Windows`, `Local: package`.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the pointer.
// A right-click is the UIA ShowContextMenu call, which Chromium sends to the page as a `contextmenu` event (uia.ts `showContextMenu`).
// Dark and Light are the System theme under the CDP `prefers-color-scheme` emulation. Forced colors is the CDP `forced-colors` emulation.
// The case "SC-012 in a Windows contrast theme" uses a real contrast theme without emulation. It runs only when the OS reports the theme as on.
// Each expected text is a plan.md D11 text. Each expected byte, mode, and index entry comes from Git's own command on a copy (plan.md D13).
// The IME case records the constitution VI evidence for a non-editable focus: CDP `Input.imeSetComposition` on the History file row starts no composition, and the keys arrive with `isComposing` false. It prints the WebView2 version and the key fields as `OBSERVATION T045` lines.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { sha256 } from "../git/git-oracle";
import { processEntries } from "../git/win32";
import { printOrigin } from "../origin";
import { assertTextScale, connectPage, freePort, INSIDE_WINDOW, keyEvents, MOD, watchIpc, type Cdp, type IpcLog, type KeyEvent } from "./cdp";
import { decodePng, formatMeasurement, measure, THRESHOLD } from "./contrast";
import { appEnv, descendants, findInstalledApp, HISTORY_VIEW, HOOK_LIMIT_MS, PROBE_TIMEOUT_MS, readAppFolder, selectGit, SETTLED, startInstalledApp, WAIT_MS, waitExit, windowsTextSize, type OwnedProcess } from "./installed-app";
import { close, contrastThemeOn, ControlType, find, findAll, findLiveRegions, foregroundSkip, hasKeyboardFocus, invoke, MAX_CALL_MS, MAX_WAIT_MS, readText, setValue, showContextMenu, waitFocus, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts", "./contrast.ts"]) printOrigin(helper, import.meta.dir);
// The package under test holds these sources. The `ORIGIN` line of `findInstalledApp` names the app-folder binary and its SHA-256.
for (const source of ["../../src/frontend/history/CommitChanges.tsx", "../../src/frontend/history/history-revert-text.ts", "../../src/frontend/keyboard/shortcuts.ts", "../../src/frontend/changes/RevertConfirm.tsx"]) printOrigin(source, import.meta.dir);

const TASK = "T045";
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const caseTimeout = (steps: number) => steps * STEP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS;
const KEY_WAIT_MS = 10_000;
// A review, a run, and its reconcile reads.
const ACTION_WAIT_MS = 30_000;
// The holder process prints its line after one PowerShell start.
const HOLD_MS = 30_000;
const WALK = 40;
// Spec SC-012: the Windows text sizes of the check.
const SCALES = [150, 225] as const;

// ---- App texts (plan.md D11; src/frontend/history/history-revert-text.ts) ----

const OPEN_FOLDER = "Open folder… (Ctrl+O)";
const NO_UNDO = "You cannot undo this.";
const MORE_ACTIONS = "More actions";
// 001 plan.md "History graph design": a short ID is the first 12 hex digits.
const short = (oid: string) => oid.slice(0, 12);
const ITEM = { revert: "Revert this commit's change…", pick: "Cherry-pick this commit's change…", resetParent: "Reset file to the version before this commit…", resetCommit: "Reset file to the version in this commit…" };
const tool = (label: string, keys: string | null = null) => ({ label, danger: null, keys });
// 013 spec FR-049 and plan.md D11 groups 1 to 4 replace the 012 "Copy path" group (012 plan.md D10). 014 spec FR-031 adds T, F, and H after "Find file…". 026 spec FR-002 puts "Find in files…" directly after "Find file…".
// The labels and keys mirror tests/contracts/history-revert-menus.test.tsx `TOOLS_013` and `TOOL_KEYS_013` (src/frontend/history/file-menu.ts `historyFileMenu`).
const FIRST_ITEM = "Open with difftool";
// Plan.md D10 destructive group order and D12 keys (`KEYS` of src/frontend/keyboard/shortcuts.ts).
const ROW_MENU = [
  [tool(FIRST_ITEM, "F3"), tool("Edit working file", "F4"), tool("Open working file", "Shift+F4"), tool("Open working file with…", "Control+Shift+F4"), tool("Open this version", "Control+F3"), tool("Open this version with…", "Control+Shift+F3"), tool("Save as…", "Control+S")],
  [tool("Show in Explorer"), tool("Copy path(s)"), tool("Blame", "B"), tool("Find file…", "Control+F"), tool("Find in files…", "Control+Shift+F"), tool("Show in File tree", "T"), tool("Filter file in grid", "F"), tool("File history", "H")],
  [tool("Rename / move…", "F2"), tool("Stop tracking")],
  [tool("Sort and group by")],
  [
    { label: ITEM.revert, danger: "true", keys: "R" },
    { label: ITEM.pick, danger: "true", keys: "S" },
    { label: ITEM.resetParent, danger: "true", keys: "Shift+R" },
    { label: ITEM.resetCommit, danger: "true", keys: "Shift+S" },
  ],
];
const HUNK_MENU = [[{ label: "Revert hunk…", danger: "true", keys: "R" }, { label: "Cherry-pick hunk…", danger: "true", keys: "S" }]];
// 008 plan.md D11 `REVERT_PARTIAL` with the sharing-violation reason (src/frontend/changes/revert-text.ts `outcomeLine`).
const partialText = (file: string) => `Arbareto removed the changes from the index. It did not change ${file}, because another program has it open.`;

// ---- The fixture (plan.md D13 oracles) ----

// Two 20-line files. A change at line 5 and at line 15 gives two hunks with three context lines.
const base = (prefix: string) => Array.from({ length: 20 }, (_, i) => `${prefix}${i + 1}\n`).join("");
const changed = (prefix: string) => base(prefix).replace(`${prefix}5\n`, `${prefix.toUpperCase()}5\n`).replace(`${prefix}15\n`, `${prefix.toUpperCase()}15\n`);
const FILES = ["f.txt", "g.txt"];
// Shift+Down from no selection selects the first change row of the first hunk (`hunk-mapping.ts` `stepRange`). The next Shift+Down adds the added row.
const SELECTED = 2;

function firstHunk(diff: string): string {
  const lines = diff.split("\n");
  const starts = lines.flatMap((l, i) => (l.startsWith("@@ ") ? [i] : []));
  if (starts.length !== 2) throw new Error(`the fixture diff has ${starts.length} hunks, not 2`);
  return `${lines.slice(0, starts[1]).join("\n")}\n`;
}

// ---- CDP keys ----

// `cdp.ts` has no Menu key. winuser.h VK_APPS is 0x5D.
const MENU_KEY: KeyEvent[] = [
  { type: "rawKeyDown", key: "ContextMenu", code: "ContextMenu", windowsVirtualKeyCode: 0x5d, modifiers: 0 },
  { type: "keyUp", key: "ContextMenu", code: "ContextMenu", windowsVirtualKeyCode: 0x5d, modifiers: 0 },
];
async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  const events = name === "ContextMenu" ? MENU_KEY : keyEvents(name, modifiers, { typed: true });
  for (const params of events) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: ${name} mods=${modifiers}`);
}
async function hold(c: Cdp, name: string, modifiers: number, repeats: number): Promise<void> {
  const events = keyEvents(name, modifiers);
  const down = events.find((e) => e.key.toLowerCase() === name && e.type !== "keyUp")!;
  for (const e of events.slice(0, events.indexOf(down))) await c.send("Input.dispatchKeyEvent", e);
  await c.send("Input.dispatchKeyEvent", down);
  for (let i = 0; i < repeats; i++) await c.send("Input.dispatchKeyEvent", { ...down, autoRepeat: true });
  for (const e of events.slice(events.indexOf(down) + 1)) await c.send("Input.dispatchKeyEvent", e);
  console.log(`KEY ${TASK}: held ${name} mods=${modifiers} repeats=${repeats}`);
}

const js = (value: unknown) => JSON.stringify(value);
const settle = (c: Cdp) => c.evaluate(`Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))).then(() => new Promise((done) => requestAnimationFrame(() => done(true))))`);

const open = (selector: string) => `[...document.querySelectorAll(${js(selector)})].filter((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))`;
const DIALOG = `${open("[role=alertdialog]")}[0]`;
const dialogTitle = `(${DIALOG})?.querySelector('[data-slot=dialog-title]')?.textContent ?? null`;
const MENU = `${open("[role=menu]")}[0]`;
const nothingOpen = `${open("[role=menu]")}.length === 0 && ${open("[role=alertdialog]")}.length === 0`;
const GROUPS = `[...((${MENU})?.querySelectorAll('[data-slot=dropdown-menu-group]') ?? [])].map((g) => [...g.querySelectorAll('[role=menuitem]')].map((i) => ({ label: i.querySelector('[data-slot=menu-label]')?.textContent ?? null, danger: i.getAttribute('data-danger'), keys: i.getAttribute('aria-keyshortcuts') })))`;
const FOCUSED_ITEM = `document.activeElement?.closest('[role=menuitem]')?.querySelector('[data-slot=menu-label]')?.textContent ?? null`;
const statusTexts = `[...(document.querySelector('[data-slot=status-region] footer')?.querySelectorAll('[role=status]') ?? [])].map((e) => e.textContent.trim())`;
const historyList = `document.querySelector('[data-history-list]')`;
const selectedRow = `(document.querySelector('[data-history-list] [role=option][aria-selected=true]')?.dataset.rowId ?? null)`;
const headRow = `(document.querySelector('[data-history-list] [role=option] .badge')?.closest('[role=option]')?.dataset.rowId ?? null)`;
// CommitChanges.tsx `rowName`: "<name>, <status word>".
const fileRow = (path: string, status: string) => `document.querySelector(${js(`[data-section=changedFiles] [role=treeitem][aria-label="${path}, ${status}"]`)})`;
const diffBody = `document.querySelector('[data-section=historyDiff] [data-slot=diff-body]')`;
const ACTIVE = `(() => { const a = document.activeElement; return { label: a?.getAttribute('aria-label') ?? null, text: a?.textContent?.trim().slice(0, 80) ?? null, slot: a?.dataset?.slot ?? null, dialog: a?.closest('[role=alertdialog]') !== null, guard: a?.hasAttribute('data-base-ui-focus-guard') === true }; })()`;
type Active = { label: string | null; text: string | null; slot: string | null; dialog: boolean; guard: boolean };

const FACTS = `(() => {
  const text = (e) => (e?.textContent ?? '').trim().slice(0, 300);
  const a = document.activeElement;
  return { active: a === null ? null : (a.getAttribute('aria-label') ?? a.tagName + ' ' + text(a).slice(0, 60)), status: text(document.querySelector('[data-slot=status-region] footer')), menus: [...document.querySelectorAll('[role=menu]')].map(text), dialogs: [...document.querySelectorAll('[role=alertdialog]')].map(text), selected: ${selectedRow} };
})()`;
async function until<T>(c: Cdp, what: string, expression: string, done: (value: T) => boolean, ms = KEY_WAIT_MS): Promise<T> {
  const value = await c.poll<T>(expression, done, ms);
  if (!done(value)) throw new Error(`${what} did not happen within ${ms} ms: ${js(value)} ${js(await c.evaluate<unknown>(FACTS).catch((e) => String(e)))}`);
  return value;
}
const active = (c: Cdp) => c.poll<Active>(ACTIVE, (a) => !a.guard, KEY_WAIT_MS);
async function keyTo(c: Cdp, key: string, what: string, done: (a: Active) => boolean): Promise<void> {
  for (let i = 0; i < WALK; i++) {
    if (done(await active(c))) return;
    await press(c, key);
  }
  if (done(await active(c))) return;
  throw new Error(`${what}: ${WALK} presses of ${key} did not reach it, the focus is on ${js(await active(c))}`);
}
async function focusOn(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} shows`, `!!(${expression})`, (v) => v, ACTION_WAIT_MS);
  await c.evaluate(`(${expression}).focus(); true`);
  await until<boolean>(c, `${what} has focus`, `document.activeElement === (${expression})`, (v) => v);
}

// ---- Accessibility, focus, and contrast through CDP (SC-012, the 008 T047 method) ----

const NAMED_ROLES = ["button", "menuitem", "treeitem", "list"];
async function unnamed(c: Cdp, root: string): Promise<string[]> {
  await c.send("Accessibility.enable");
  const handle = (await c.send("Runtime.evaluate", { expression: root, returnByValue: false })) as { result: { objectId?: string } };
  const objectId = handle.result.objectId;
  if (objectId === undefined) throw new Error(`no element for ${root}`);
  const missing: string[] = [];
  for (const role of NAMED_ROLES) {
    const { nodes } = (await c.send("Accessibility.queryAXTree", { objectId, role })) as { nodes: { name?: { value?: string }; ignored?: boolean }[] };
    for (const node of nodes) if (!node.ignored && (node.name?.value ?? "").trim() === "") missing.push(role);
  }
  return missing;
}
const FOCUS_STYLE = `(() => { const s = getComputedStyle(document.activeElement); return { outline: s.outlineStyle, width: s.outlineWidth, shadow: s.boxShadow }; })()`;
const focusVisible = (s: { outline: string; width: string; shadow: string }) => (s.outline !== "none" && Number.parseFloat(s.width) > 0) || s.shadow !== "none";
type Scheme = "dark" | "light" | "forced" | "windows-contrast";
async function emulate(c: Cdp, scheme: Exclude<Scheme, "windows-contrast">): Promise<void> {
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
// GetFocusedElement gives the system focus, which exists only in the foreground window. An agent session never owns the foreground.
// Chromium `AXPlatformNodeWin` sets HasKeyboardFocus on the element with the DOM focus, with no window focus check.
async function uiaFocusOnCancel(processId: number, what: string, other: string): Promise<void> {
  const foreground = foregroundSkip(processId);
  if (foreground === null) {
    await waitFocus(processId, "Cancel", MAX_WAIT_MS);
    return;
  }
  const left = (end: number) => Math.max(0, Math.min(MAX_WAIT_MS, Math.ceil(end - performance.now())));
  let seen: unknown = null;
  for (const end = performance.now() + MAX_WAIT_MS; ; await Bun.sleep(50)) {
    const buttons: Element[] = [];
    try {
      buttons.push(...(await findAll(processId, "Cancel", left(end), ControlType.Button)));
      buttons.push(...(await findAll(processId, other, left(end), ControlType.Button)));
      seen = buttons.map((b) => ({ name: b.name, hasKeyboardFocus: hasKeyboardFocus(b) }));
      if (js(seen) === js([{ name: "Cancel", hasKeyboardFocus: true }, { name: other, hasKeyboardFocus: false }])) break;
    } finally {
      for (const b of buttons) b.release();
    }
    if (performance.now() >= end) throw new Error(`${what}: no UIA HasKeyboardFocus on Cancel alone after ${MAX_WAIT_MS} ms: ${js(seen)}`);
  }
  console.log(`OBSERVATION ${TASK}: ${what}: UIA HasKeyboardFocus on Cancel (provider focus, the DOM focus source); system focus unverified: ${foreground}`);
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

// ---- A holder process (008 research.md R15 probe W8 (b)) ----

function system32(...parts: string[]): string {
  const root = process.env.SystemRoot;
  if (!root) throw new Error("SystemRoot is not set");
  return join(root, "System32", ...parts);
}
// Read access with read and write sharing, but no delete sharing: the replace fails with STATUS_SHARING_VIOLATION.
async function holdOpen(path: string): Promise<{ release(): Promise<void> }> {
  const script = "$f = [System.IO.File]::Open($env:T045_HOLD, 'Open', 'Read', 'ReadWrite'); [Console]::Out.WriteLine('HELD'); [Console]::Out.Flush(); [void][Console]::In.ReadLine(); $f.Close()";
  const proc = Bun.spawn([system32("WindowsPowerShell", "v1.0", "powershell.exe"), "-NoProfile", "-NonInteractive", "-Command", script], { env: { ...process.env, T045_HOLD: path }, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  const release = async () => {
    proc.stdin.end();
    if ((await Promise.race([proc.exited, Bun.sleep(HOLD_MS).then(() => null)])) === null) {
      proc.kill();
      await proc.exited;
    }
  };
  const reader = proc.stdout.getReader();
  let text = "";
  for (const end = performance.now() + HOLD_MS; !text.includes("HELD"); ) {
    const chunk = await Promise.race([reader.read(), Bun.sleep(Math.max(0, end - performance.now())).then(() => null)]);
    if (chunk === null || chunk.done) {
      proc.kill();
      await proc.exited;
      throw new Error(`the holder of ${path} did not start within ${HOLD_MS} ms: ${js(text)}`);
    }
    text += new TextDecoder().decode(chunk.value);
  }
  reader.releaseLock();
  console.log(`HOLD ${TASK}: pid=${proc.pid}`);
  return { release };
}

// ---- The run reply (data-model §9) ----

type RunReply = { state: string; code?: string; result?: { counts: Record<string, number>; files: { outcome: string; code?: string; reason?: string }[] } };
async function runReply(ipc: IpcLog, n: number): Promise<RunReply> {
  const calls = await ipc.wait("run_workbench", n, ACTION_WAIT_MS);
  const reply = await ipc.body<RunReply>(calls[n - 1]!);
  console.log(`RUN_REPLY ${TASK}: state=${reply.state} code=${reply.code ?? "-"} counts=${js(reply.result?.counts)} files=${js(reply.result?.files)}`);
  return reply;
}
const outcomes = (reply: RunReply) => (reply.result?.files ?? []).map((f) => ({ outcome: f.outcome, code: f.code, reason: f.reason }));

describe.skipIf(process.platform !== "win32")("T045 packaged History revert", () => {
  // Bun 1.5.0 runs `afterAll` hooks in declaration order. This hook must come before the fixture root removal.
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
    installed === null ? (discovery as { skip: string }).skip : GIT === null ? "Git executable absent" : others.length > 0 ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}` : null;
  if (reason !== null) console.log(`SKIP ${TASK} app: ${reason}`);

  const g = (repo: string, args: string[], input?: string, env: Record<string, string> = {}) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, { env, ...(input === undefined ? {} : { input: Buffer.from(input) }) }).toString("utf8");
  const rev = (repo: string, name: string) => g(repo, ["rev-parse", "--verify", "--end-of-options", `${name}^{commit}`]).trim();
  const state = (repo: string) => ({ index: g(repo, ["ls-files", "--stage", "-z"]), files: Object.fromEntries(FILES.map((p) => [p, sha256(readFileSync(join(repo, p)))])) });

  type State = ReturnType<typeof state>;
  type World = { repo: string; p0: string; c1: string; t1: string };
  let builds = 0;
  // main: p0 (f.txt, g.txt) then c1 (f.txt at lines 5 and 15). topic: t1 on p0 (g.txt at lines 5 and 15). HEAD is main at c1.
  function build(name: string): World {
    const repo = join(fixtureDir(`${name}-${++builds}`), "repo");
    mkdirSync(repo, { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) g(repo, ["config", key, value]);
    let day = 0;
    const commit = (files: Record<string, string>, message: string) => {
      for (const [path, text] of Object.entries(files)) writeFileSync(join(repo, path), text);
      g(repo, ["add", "--", ...Object.keys(files)]);
      const date = `2026-01-0${++day}T00:00:00+0000`;
      g(repo, ["commit", "-q", "--no-verify", "-m", message], undefined, { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      return rev(repo, "HEAD");
    };
    const p0 = commit({ "f.txt": base("f"), "g.txt": base("g") }, "p0");
    const c1 = commit({ "f.txt": changed("f") }, "c1");
    g(repo, ["switch", "-q", "-c", "topic", p0]);
    const t1 = commit({ "g.txt": changed("g") }, "t1");
    g(repo, ["switch", "-q", "main"]);
    return { repo, p0, c1, t1 };
  }
  // Plan.md D13: Git's own command on a copy. A copy gets new stat data, so the refresh restores the stat data of a fresh checkout.
  function oracle(w: World, run: (copy: string) => void) {
    const copy = join(fixtureDir(`oracle-${++builds}`), "repo");
    cpSync(w.repo, copy, { recursive: true });
    g(copy, ["update-index", "-q", "--refresh"]);
    run(copy);
    return state(copy);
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
    await selectGit(app.pid);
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
    await until<boolean>(c, "the History rows", `document.querySelector('[data-view="history"]')?.hidden === false && ${headRow} === ${js(w.c1)}`, (v) => v, ACTION_WAIT_MS);
    return { app, c, ipc, w };
  }
  async function end(s: Session): Promise<void> {
    s.c.close();
    sockets.delete(s.c);
    s.app.stop();
    owned.delete(s.app);
    expect(await waitExit(s.app)).not.toBeNull();
  }

  // Selects the commit `oid` by keyboard, then focuses its file row. Plan.md D10 (T029): the keys wait for a complete status read.
  async function toFile(s: Session, oid: string, path: string, status = "modified"): Promise<void> {
    await focusOn(s.c, historyList, "the History list");
    await press(s.c, "Home");
    for (let i = 0; i < WALK && (await s.c.evaluate<string | null>(selectedRow)) !== oid; i++) await press(s.c, "ArrowDown");
    await until<string | null>(s.c, `the selected commit ${short(oid)}`, selectedRow, (v) => v === oid);
    // Workbench.tsx `data-profile`. CommitDetails.tsx: the constrained profile shows Changed files only on the Changes tab, and the tab opens on Commit.
    const profile = await s.c.evaluate<string | null>(`document.querySelector('[data-profile]')?.dataset.profile ?? null`);
    if (profile === "constrained") {
      const tab = (name: string) => `[...document.querySelectorAll('[data-section=commitDetails] [role=tab]')].find((e) => e.textContent.trim() === ${js(name)})`;
      await focusOn(s.c, tab("Commit"), "the Commit tab");
      await press(s.c, "ArrowRight");
      await until<boolean>(s.c, "the focus on the Changes tab", `document.activeElement === (${tab("Changes")})`, (v) => v);
      // Base UI Tabs.List `activateOnFocus` is false by default, so the focus alone does not select the tab.
      await press(s.c, "Enter");
      await until<boolean>(s.c, "the shown Changes panel", `(() => { const t = ${tab("Changes")}; const p = document.getElementById(t.getAttribute('aria-controls')); return t.getAttribute('aria-selected') === 'true' && p?.hidden === false && !p.inert; })()`, (v) => v);
    } else if (profile !== "wide" && profile !== "narrow") throw new Error(`unknown layout profile ${js(profile)}: profiles.ts \`Profile\` is wide, narrow, or constrained`);
    await focusOn(s.c, fileRow(path, status), `the file row ${path}`);
    await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
  }
  // Enter selects the file and shows its diff. Alt+Down steps to the first hunk; Shift+Down selects lines.
  async function toDiff(s: Session, oid: string, path: string): Promise<void> {
    await toFile(s, oid, path);
    await press(s.c, "Enter");
    await focusOn(s.c, diffBody, "the diff body");
    await until<boolean>(s.c, "the hunk buttons", `document.querySelectorAll(${js(`[data-section=historyDiff] button[aria-label="${MORE_ACTIONS}"]`)}).length === 2`, (v) => v, ACTION_WAIT_MS);
  }
  async function confirmOpen(s: Session, title: string, button: string): Promise<void> {
    await until<string | null>(s.c, `the confirmation ${title}`, dialogTitle, (v) => v === title, ACTION_WAIT_MS);
    await until<Active>(s.c, "the first focus on Cancel", ACTIVE, (a) => a.dialog && a.text === "Cancel");
    expect(await s.c.evaluate<string[]>(`[...(${DIALOG}).querySelectorAll('button')].map((b) => b.textContent.trim())`)).toEqual(["Cancel", button]);
    expect(await s.c.evaluate<boolean>(`[...(${DIALOG}).querySelectorAll('span')].some((e) => e.textContent === ${js(NO_UNDO)})`)).toBe(true);
  }
  async function closedWithoutRun(s: Session, what: string, before: State): Promise<void> {
    await until<boolean>(s.c, `the closed dialog after ${what}`, `${open("[role=alertdialog]")}.length === 0`, (v) => v);
    await settle(s.c);
    expect({ what, runs: s.ipc.finished("run_workbench").length + s.ipc.pending("run_workbench").length, state: state(s.w.repo) }).toEqual({ what, runs: 0, state: before });
  }
  async function confirmRun(s: Session, button: string, done: string, expected: State): Promise<void> {
    await keyTo(s.c, "Tab", `the ${button} button`, (a) => a.dialog && a.text === button);
    expect(focusVisible(await s.c.poll(FOCUS_STYLE, focusVisible, KEY_WAIT_MS))).toBe(true);
    await press(s.c, "Enter");
    const reply = await runReply(s.ipc, 1);
    expect({ state: reply.state, failed: outcomes(reply) }).toEqual({ state: "succeeded", failed: [] });
    expect(state(s.w.repo)).toEqual(expected);
    await until<string[]>(s.c, `the outcome ${done}`, statusTexts, (v) => v.includes(done), ACTION_WAIT_MS);
    await waitStatus(s.app.pid, done);
  }

  // ---- The four file actions by key: the modal focus, Enter right after the open, Escape, a held key, then the run ----

  type FileCase = { name: string; key: string; mods: number; commit: (w: World) => string; path: string; title: (c: string) => string; button: string; done: (c: string) => string; oracle: (w: World) => (copy: string) => void };
  const FILE_CASES: FileCase[] = [
    { name: "R reverts the change", key: "r", mods: 0, commit: (w) => w.c1, path: "f.txt", title: (c) => `Revert the change of ${c} in f.txt?`, button: "Revert change", done: (c) => `Arbareto reverted the change of ${c} in f.txt.`, oracle: (w) => (copy) => void g(copy, ["revert", "--no-commit", w.c1]) },
    { name: "Shift+R resets to the parent", key: "r", mods: MOD.Shift, commit: (w) => w.c1, path: "f.txt", title: (c) => `Reset f.txt to the version before ${c}?`, button: "Reset file", done: (c) => `Arbareto reset f.txt to the version before ${c}.`, oracle: (w) => (copy) => void g(copy, ["checkout", w.p0, "--", "f.txt"]) },
    { name: "S cherry-picks the change", key: "s", mods: 0, commit: (w) => w.t1, path: "g.txt", title: (c) => `Cherry-pick the change of ${c} to g.txt?`, button: "Cherry-pick change", done: (c) => `Arbareto applied the change of ${c} to g.txt.`, oracle: (w) => (copy) => void g(copy, ["cherry-pick", "--no-commit", w.t1]) },
    { name: "Shift+S resets to this commit", key: "s", mods: MOD.Shift, commit: (w) => w.t1, path: "g.txt", title: (c) => `Reset g.txt to the version in ${c}?`, button: "Reset file", done: (c) => `Arbareto reset g.txt to the version in ${c}.`, oracle: (w) => (copy) => void g(copy, ["checkout", w.t1, "--", "g.txt"]) },
  ];
  for (const fc of FILE_CASES) {
    test.skipIf(reason !== null)(
      `FR-045, SC-012: ${fc.name}: the modal opens with Cancel focused for CDP and UI Automation; Enter right after the open, Escape, and a held key change nothing; Tab and Enter run it, and the bytes and the index equal Git on a copy`,
      async () => {
        const w = build(`keys-${fc.key}${fc.mods}`);
        const before = state(w.repo);
        const expected = oracle(w, fc.oracle(w));
        expect(expected).not.toEqual(before);
        const s = await session(`keys-${fc.key}${fc.mods}`, w);
        const c = short(fc.commit(w));
        try {
          await toFile(s, fc.commit(w), fc.path);
          await press(s.c, fc.key, fc.mods);
          await confirmOpen(s, fc.title(c), fc.button);
          expect(await unnamed(s.c, DIALOG)).toEqual([]);
          await uiaFocusOnCancel(s.app.pid, fc.name, fc.button);
          // Enter right after the open activates Cancel (plan.md D10 "Dialogs").
          await press(s.c, "Enter");
          await closedWithoutRun(s, "Enter", before);
          await until<Active>(s.c, "the focus back on the row", ACTIVE, (a) => a.label === `${fc.path}, modified`);
          await press(s.c, fc.key, fc.mods);
          await confirmOpen(s, fc.title(c), fc.button);
          await press(s.c, "Escape");
          await closedWithoutRun(s, "Escape", before);
          // A held key opens at most one modal (spec FR-045).
          await until<Active>(s.c, "the focus back on the row", ACTIVE, (a) => a.label === `${fc.path}, modified`);
          await hold(s.c, fc.key, fc.mods, 5);
          await confirmOpen(s, fc.title(c), fc.button);
          await settle(s.c);
          expect(await s.c.evaluate<number>(`${open("[role=alertdialog]")}.length`)).toBe(1);
          await confirmRun(s, fc.button, fc.done(c), expected);
        } finally {
          await end(s);
        }
      },
      caseTimeout(60),
    );
  }

  // ---- Hunk and line actions in both directions ----

  type LineCase = { name: string; key: string; commit: (w: World) => string; path: string; lines: boolean; title: (c: string) => string; button: string; done: (c: string) => string; oracle: (w: World) => (copy: string) => void };
  const hunkOracle = (from: (w: World) => string, to: (w: World) => string, path: string, reverse: boolean) => (w: World) => (copy: string) =>
    void g(copy, ["apply", ...(reverse ? ["-R"] : []), "--index", "-"], firstHunk(g(copy, ["diff", "--no-ext-diff", "--no-color", "--no-textconv", "-U3", from(w), to(w), "--", path])));
  const LINE_CASES: LineCase[] = [
    { name: "R reverts the first hunk", key: "r", commit: (w) => w.c1, path: "f.txt", lines: false, title: (c) => `Revert this hunk of ${c} in f.txt?`, button: "Revert hunk", done: (c) => `Arbareto reverted a hunk of ${c} in f.txt.`, oracle: hunkOracle((w) => w.p0, (w) => w.c1, "f.txt", true) },
    { name: "R reverts 2 selected lines", key: "r", commit: (w) => w.c1, path: "f.txt", lines: true, title: (c) => `Revert 2 lines of ${c} in f.txt?`, button: "Revert lines", done: (c) => `Arbareto reverted 2 lines of ${c} in f.txt.`, oracle: hunkOracle((w) => w.p0, (w) => w.c1, "f.txt", true) },
    { name: "S cherry-picks the first hunk", key: "s", commit: (w) => w.t1, path: "g.txt", lines: false, title: (c) => `Cherry-pick this hunk of ${c} to g.txt?`, button: "Cherry-pick hunk", done: (c) => `Arbareto applied a hunk of ${c} to g.txt.`, oracle: hunkOracle((w) => w.p0, (w) => w.t1, "g.txt", false) },
    { name: "S cherry-picks 2 selected lines", key: "s", commit: (w) => w.t1, path: "g.txt", lines: true, title: (c) => `Cherry-pick 2 lines of ${c} to g.txt?`, button: "Cherry-pick lines", done: (c) => `Arbareto applied 2 lines of ${c} to g.txt.`, oracle: hunkOracle((w) => w.p0, (w) => w.t1, "g.txt", false) },
  ];
  for (const lc of LINE_CASES) {
    test.skipIf(reason !== null)(
      `FR-029 to FR-033: ${lc.name} in the History diff; the modal has Cancel focused, and the bytes and the index equal git apply on a copy`,
      async () => {
        const w = build(`lines-${lc.key}-${lc.lines}`);
        const before = state(w.repo);
        const expected = oracle(w, lc.oracle(w));
        expect(expected).not.toEqual(before);
        const s = await session(`lines-${lc.key}-${lc.lines}`, w);
        const c = short(lc.commit(w));
        try {
          await toDiff(s, lc.commit(w), lc.path);
          if (lc.lines) for (let i = 0; i < SELECTED; i++) await press(s.c, "ArrowDown", MOD.Shift);
          else await press(s.c, "ArrowDown", MOD.Alt);
          await press(s.c, lc.key);
          await confirmOpen(s, lc.title(c), lc.button);
          await uiaFocusOnCancel(s.app.pid, lc.name, lc.button);
          await press(s.c, "Enter");
          await closedWithoutRun(s, "Enter", before);
          await until<Active>(s.c, "the focus back on the diff body", ACTIVE, (a) => a.slot === "diff-body");
          await press(s.c, lc.key);
          await confirmOpen(s, lc.title(c), lc.button);
          await confirmRun(s, lc.button, lc.done(c), expected);
        } finally {
          await end(s);
        }
      },
      caseTimeout(50),
    );
  }

  // ---- Menus: right-click, Shift+F10, the Menu key, and the hunk menu ----

  test.skipIf(reason !== null)(
    "FR-022a, plan.md D10 and D12: a right-click, Shift+F10, and the Menu key open the row menu with the 013 and 014 tool groups, then the four actions with their keys; a key open focuses the first item; Escape returns the focus; the revert item opens the modal with Cancel focused; the hunk menu holds the revert and cherry-pick items",
    async () => {
      const w = build("menus");
      const before = state(w.repo);
      const s = await session("menus", w);
      const row = fileRow("f.txt", "modified");
      try {
        await toFile(s, w.c1, "f.txt");
        const check = async (how: string, byKey: boolean) => {
          const groups = await until<unknown[]>(s.c, `the row menu by ${how}`, GROUPS, (v) => v.length > 0);
          console.log(`MENU ${TASK}: ${how} ${js(groups)}`);
          expect({ how, groups }).toEqual({ how, groups: ROW_MENU });
          expect(await unnamed(s.c, MENU)).toEqual([]);
          if (byKey) await until<string | null>(s.c, "the focus on the first item", FOCUSED_ITEM, (v) => v === FIRST_ITEM);
          await press(s.c, "Escape");
          await until<boolean>(s.c, `the closed menu and the focus on the row after ${how}`, `${nothingOpen} && document.activeElement === (${row})`, (v) => v);
        };
        await press(s.c, "F10", MOD.Shift);
        await check("Shift+F10", true);
        await press(s.c, "ContextMenu");
        await check("the Menu key", true);
        await uia(s.app.pid, "f.txt, modified", ControlType.TreeItem, (e) => expect(showContextMenu(e)).toBe(0));
        await check("a right-click", false);
        // The revert item of a key-opened menu: Down from the first item, then Enter.
        await press(s.c, "F10", MOD.Shift);
        await until<string | null>(s.c, "the focus on the first item", FOCUSED_ITEM, (v) => v === FIRST_ITEM);
        // As tests/windows/commit-menu-packaged.test.ts `toItem`: Down until the item has the focus.
        for (let i = 0; i < ROW_MENU.flat().length && (await s.c.evaluate<string | null>(FOCUSED_ITEM)) !== ITEM.revert; i++) await press(s.c, "ArrowDown");
        await until<string | null>(s.c, `the focus on ${ITEM.revert}`, FOCUSED_ITEM, (v) => v === ITEM.revert);
        await press(s.c, "Enter");
        await confirmOpen(s, `Revert the change of ${short(w.c1)} in f.txt?`, "Revert change");
        await press(s.c, "Escape");
        await closedWithoutRun(s, "Escape", before);
        // The hunk menu of the first hunk.
        await focusOn(s.c, row, "the file row f.txt");
        await press(s.c, "Enter");
        const more = `document.querySelector(${js(`[data-section=historyDiff] button[aria-label="${MORE_ACTIONS}"]`)})`;
        await focusOn(s.c, more, "the first hunk More actions button");
        await press(s.c, "Enter");
        const hunk = await until<unknown[]>(s.c, "the hunk menu", GROUPS, (v) => v.length > 0);
        console.log(`MENU ${TASK}: hunk ${js(hunk)}`);
        expect(hunk).toEqual(HUNK_MENU);
        expect(await unnamed(s.c, MENU)).toEqual([]);
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the closed hunk menu", nothingOpen, (v) => v);
        expect(state(w.repo)).toEqual(before);
      } finally {
        await end(s);
      }
    },
    caseTimeout(50),
  );

  // ---- A file in use (008 FR-041 text) ----

  test.skipIf(reason !== null)(
    "FR-041: R on a file that another process holds without delete sharing publishes the index part, keeps the working bytes, and gives the 008 partial text with the sharing-violation reason",
    async () => {
      const w = build("held");
      const before = state(w.repo);
      // Plan.md D8: the run publishes the index part first, then writes the working files. So the index equals `git revert --no-commit` and the file keeps its bytes.
      const expected = { index: oracle(w, (copy) => void g(copy, ["revert", "--no-commit", w.c1])).index, files: before.files };
      const s = await session("held", w);
      let held: { release(): Promise<void> } | null = null;
      try {
        await toFile(s, w.c1, "f.txt");
        await press(s.c, "r");
        await confirmOpen(s, `Revert the change of ${short(w.c1)} in f.txt?`, "Revert change");
        held = await holdOpen(join(w.repo, "f.txt"));
        await keyTo(s.c, "Tab", "the Revert change button", (a) => a.dialog && a.text === "Revert change");
        await press(s.c, "Enter");
        const reply = await runReply(s.ipc, 1);
        expect({ state: reply.state, files: outcomes(reply) }).toEqual({ state: "failed-with-effects", files: [{ outcome: "unstaged-only", code: "error", reason: "sharing-violation" }] });
        // history-revert-text.ts `historyFilesOutcome`: the count line, and the file line in the shown details.
        await until<string[]>(s.c, "the count line", statusTexts, (v) => v.includes("1 file unstaged only."), ACTION_WAIT_MS);
        await until<boolean>(s.c, "the sharing-violation line", `(document.querySelector('[data-slot=status-region]')?.textContent ?? '').includes(${js(partialText("f.txt"))})`, (v) => v, ACTION_WAIT_MS);
        expect(state(w.repo)).toEqual(expected);
      } finally {
        await held?.release();
        await end(s);
      }
    },
    caseTimeout(40),
  );

  // ---- Tasks.md T076: the Rust `fileDelete` gate of a revert run (plan.md D13 mutation 8) ----

  test.skipIf(reason !== null)(
    "R on an added file deletes it through the shell fileDelete gate under the revert-files marker; the index and the working files equal git revert --no-commit on a copy",
    async () => {
      const w = build("added");
      // c2 on main adds n.txt. Data-model §5: action 1 of an added file deletes it with `fileDelete` `permanent` (research.md R4.4).
      writeFileSync(join(w.repo, "n.txt"), base("n"));
      g(w.repo, ["add", "--", "n.txt"]);
      g(w.repo, ["commit", "-q", "--no-verify", "-m", "c2"], undefined, { GIT_AUTHOR_DATE: "2026-01-09T00:00:00+0000", GIT_COMMITTER_DATE: "2026-01-09T00:00:00+0000" });
      const c2 = rev(w.repo, "HEAD");
      const added = (repo: string) => ({ ...state(repo), added: existsSync(join(repo, "n.txt")) });
      const before = added(w.repo);
      const copy = join(fixtureDir(`oracle-${++builds}`), "repo");
      cpSync(w.repo, copy, { recursive: true });
      g(copy, ["update-index", "-q", "--refresh"]);
      g(copy, ["revert", "--no-commit", c2]);
      const expected = added(copy);
      expect({ before: before.added, expected: expected.added }).toEqual({ before: true, expected: false });
      const s = await session("added", { ...w, c1: c2 });
      try {
        await toFile(s, c2, "n.txt", "added");
        await press(s.c, "r");
        await confirmOpen(s, `Revert the change of ${short(c2)} in n.txt?`, "Revert change");
        await keyTo(s.c, "Tab", "the Revert change button", (a) => a.dialog && a.text === "Revert change");
        await press(s.c, "Enter");
        const reply = await runReply(s.ipc, 1);
        // Data-model §9: `files` lists only the files that are not reverted.
        expect({ state: reply.state, files: outcomes(reply) }).toEqual({ state: "succeeded", files: [] });
        expect(added(w.repo)).toEqual(expected);
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  // ---- Data-model §10: the marks after a Refresh ----

  test.skipIf(reason !== null)(
    "the marked files stay marked after F5; Shift+Down extends the range from its start, and the confirmation counts every marked file",
    async () => {
      const w = build("refresh-marks");
      const names = [1, 2, 3, 4, 5].map((i) => `r${i}.txt`);
      for (const name of names) writeFileSync(join(w.repo, name), base("r"));
      g(w.repo, ["add", "--", ...names]);
      g(w.repo, ["commit", "-q", "--no-verify", "-m", "c2"], undefined, { GIT_AUTHOR_DATE: "2026-01-09T00:00:00+0000", GIT_COMMITTER_DATE: "2026-01-09T00:00:00+0000" });
      const c2 = rev(w.repo, "HEAD");
      const before = state(w.repo);
      const s = await session("refresh-marks", { ...w, c1: c2 });
      const marked = `[...document.querySelectorAll('[data-section=changedFiles] [role=treeitem][aria-selected=true]')].map((r) => r.getAttribute('aria-label').split(', ')[0])`;
      const marks = (n: number) => until<string[]>(s.c, `the ${n} marked files`, marked, (v) => js(v) === js(names.slice(0, n)));
      try {
        await toFile(s, c2, names[0]!, "added");
        await press(s.c, "Enter");
        await marks(1);
        for (const n of [2, 3]) {
          await press(s.c, "ArrowDown", MOD.Shift);
          await marks(n);
        }
        const listings = s.ipc.finished("read_commit_changes").length;
        await press(s.c, "F5");
        // A `REPOSITORY_CHANGED` reply gives a second request.
        for (let n = listings + 1, end = performance.now() + ACTION_WAIT_MS; ; n++) {
          const call = (await s.ipc.wait("read_commit_changes", n, Math.max(0, end - performance.now())))[n - 1]!;
          const reply = await s.ipc.body<{ state: string; result?: { oid?: string } }>(call);
          if (reply.state === "succeeded" && reply.result?.oid === c2) break;
        }
        await settle(s.c);
        await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
        await marks(3);
        await press(s.c, "ArrowDown", MOD.Shift);
        await marks(4);
        await press(s.c, "r");
        await confirmOpen(s, `Revert the change of ${short(c2)} in 4 files?`, "Revert change");
        await press(s.c, "Escape");
        await closedWithoutRun(s, "Escape", before);
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  // ---- SC-012: themes, forced colors, and the text sizes ----

  // SC-012 checks of the open History revert modal in one scheme: names, focus style, contrast, the danger border in forced colors, and the Tab cycle.
  async function modalChecks(s: Session, scheme: Scheme): Promise<void> {
    const danger = `(${DIALOG}).querySelector('button[data-danger=true]')`;
    expect({ scheme, unnamed: await unnamed(s.c, DIALOG) }).toEqual({ scheme, unnamed: [] });
    const cancelFocus = await s.c.poll<{ outline: string; width: string; shadow: string }>(FOCUS_STYLE, focusVisible, KEY_WAIT_MS);
    await contrast(s.c, scheme, [
      ["title", `(${DIALOG}).querySelector('[data-slot=dialog-title]')`],
      ["body", `(${DIALOG}).querySelector('[data-slot=dialog-description]')`],
      ["no-undo", `[...(${DIALOG}).querySelectorAll('span')].find((e) => e.textContent === ${js(NO_UNDO)})`],
      ["cancel", `[...(${DIALOG}).querySelectorAll('button')].find((b) => b.textContent.trim() === 'Cancel')`],
      ["danger", danger],
    ]);
    if (scheme === "forced" || scheme === "windows-contrast") {
      const border = await s.c.evaluate<{ style: string; width: number }>(`(() => { const st = getComputedStyle(${danger}); return { style: st.borderTopStyle, width: Number.parseFloat(st.borderTopWidth) }; })()`);
      expect({ style: border.style !== "none", width: border.width > 0 }).toEqual({ style: true, width: true });
    }
    await keyTo(s.c, "Tab", "the danger button", (a) => a.dialog && a.text === "Revert change");
    const dangerFocus = await s.c.poll<{ outline: string; width: string; shadow: string }>(FOCUS_STYLE, focusVisible, KEY_WAIT_MS);
    // WAI-ARIA APG "Dialog (Modal) Pattern": Tab stays in the dialog and comes back to Cancel. The path list is a Tab stop too (research.md R7, 901325be).
    await press(s.c, "Tab");
    const afterDanger = await active(s.c);
    console.log(`OBSERVATION ${TASK}: ${scheme} Tab after the danger button: ${js(afterDanger)}`);
    expect({ scheme, inDialog: afterDanger.dialog }).toEqual({ scheme, inDialog: true });
    await keyTo(s.c, "Tab", "Cancel again", (a) => a.dialog && a.text === "Cancel");
    expect({ scheme, cancel: focusVisible(cancelFocus), danger: focusVisible(dangerFocus) }).toEqual({ scheme, cancel: true, danger: true });
  }

  test.skipIf(reason !== null)(
    "SC-012: in Dark, Light, and forced colors the History revert modal keeps its texts at 4.5:1, visible focus, named controls, and a danger button with a border; Escape changes nothing",
    async () => {
      const w = build("themes");
      const before = state(w.repo);
      const s = await session("themes", w);
      try {
        await toFile(s, w.c1, "f.txt");
        await press(s.c, "r");
        await confirmOpen(s, `Revert the change of ${short(w.c1)} in f.txt?`, "Revert change");
        for (const scheme of ["dark", "light", "forced"] as const) {
          await emulate(s.c, scheme);
          await modalChecks(s, scheme);
        }
        await emulate(s.c, "dark");
        await press(s.c, "Escape");
        await closedWithoutRun(s, "Escape", before);
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  // SC-012 in a real Windows contrast theme, without the CDP emulation. The user turns the theme on before the run (tasks.md T045).
  const contrastOn = process.platform === "win32" && reason === null ? contrastThemeOn() : null;
  if (process.platform === "win32" && reason === null) console.log(`OBSERVATION ${TASK}: contrast theme ${contrastOn === null ? "unknown" : contrastOn ? "on" : "off"} (source: user32 SystemParametersInfoW SPI_GETHIGHCONTRAST, HIGHCONTRASTW.dwFlags HCF_HIGHCONTRASTON)`);
  const contrastReason = reason ?? (contrastOn === true ? null : contrastOn === null ? "contrast theme state unknown: SystemParametersInfoW(SPI_GETHIGHCONTRAST) returned 0" : "missing capability contrast-theme: no Windows contrast theme is on (turn one on in Settings > Accessibility > Contrast themes and run again)");
  if (contrastReason !== null && reason === null) console.log(`SKIP ${TASK} contrast theme: ${contrastReason} (unverified)`);
  test.skipIf(contrastReason !== null)(
    "SC-012 in a Windows contrast theme: without emulation, forced-colors is active, and the History revert modal keeps its names, visible focus, 4.5:1 texts, a danger button with a border, and the Tab cycle; Escape changes nothing",
    async () => {
      const w = build("contrast-theme");
      const before = state(w.repo);
      const s = await session("contrast-theme", w);
      try {
        await toFile(s, w.c1, "f.txt");
        await press(s.c, "r");
        await confirmOpen(s, `Revert the change of ${short(w.c1)} in f.txt?`, "Revert change");
        // CDP Emulation.setEmulatedMedia: an empty feature list clears every emulated media feature.
        await s.c.send("Emulation.setEmulatedMedia", { features: [] });
        await settle(s.c);
        const forced = await s.c.evaluate<boolean>("matchMedia('(forced-colors: active)').matches");
        console.log(`OBSERVATION ${TASK}: windows-contrast matchMedia (forced-colors: active) ${forced}`);
        expect(forced).toBe(true);
        await modalChecks(s, "windows-contrast");
        await press(s.c, "Escape");
        await closedWithoutRun(s, "Escape", before);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  // Spec SC-012: the text size is a user setting, so the case runs at the current size only.
  const scale = process.platform === "win32" && reason === null ? windowsTextSize() : null;
  if (scale !== null) console.log(`OBSERVATION ${TASK}: text scale ${scale}%`);
  for (const size of SCALES) {
    const scaleReason = reason ?? (scale === size ? null : `missing capability text-scale-${size}: the current text size is ${scale}% (set Settings > Accessibility > Text size to ${size}% and run again)`);
    if (scaleReason !== null && reason === null) console.log(`SKIP ${TASK} text scale ${size}%: ${scaleReason} (unverified)`);
    test.skipIf(scaleReason !== null)(
      `SC-012 at text size ${size}%: the History revert modal and the row menu lie inside the window, each keyboard-highlighted menu item shows inside the menu and the window, the modal has no horizontal overflow, and Tab reaches the danger button`,
      async () => {
        const w = build(`scale-${size}`);
        const s = await session(`scale-${size}`, w);
        try {
          await assertTextScale(s.c, `${TASK} SC-012 ${size}%`, size);
          await toFile(s, w.c1, "f.txt");
          await press(s.c, "r");
          await confirmOpen(s, `Revert the change of ${short(w.c1)} in f.txt?`, "Revert change");
          const modal = await s.c.evaluate<unknown>(`(() => { ${INSIDE_WINDOW} const d = ${DIALOG}; return { dialog: inside(d.getBoundingClientRect()), overflow: d.scrollWidth > d.clientWidth, buttons: [...d.querySelectorAll('button')].map((b) => ({ text: b.textContent.trim(), inside: inside(b.getBoundingClientRect()) })) }; })()`);
          console.log(`GEOMETRY ${TASK}: ${size}% modal ${js(modal)}`);
          expect(modal).toEqual({ dialog: true, overflow: false, buttons: [{ text: "Cancel", inside: true }, { text: "Revert change", inside: true }] });
          await keyTo(s.c, "Tab", "the danger button", (a) => a.dialog && a.text === "Revert change");
          await press(s.c, "Escape");
          await until<boolean>(s.c, "the closed dialog", nothingOpen, (v) => v);
          await focusOn(s.c, fileRow("f.txt", "modified"), "the file row f.txt");
          await press(s.c, "F10", MOD.Shift);
          await until<boolean>(s.c, "the row menu", `!!(${MENU})`, (v) => v);
          // Spec SC-012 "usable", 004 plan.md D16: a menu taller than the space beside its row scrolls. Each item must lie in the popup and the window when the keyboard highlights it.
          // Chromium ScrollIntoView rounds the scroll offset to whole device pixels (paint_layer_scrollable_area.cc, ToRoundedVector2d), so an item edge can pass the popup edge by at most 0.5 device pixel.
          const geometry = `(() => { ${INSIDE_WINDOW} const box = (e) => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right }; }; const half = 0.5 / devicePixelRatio; const m = ${MENU}; const p = box(m); const r = box(document.activeElement.closest('[role=menuitem]')); return { menu: inside(p), item: inside(r) && p.top - r.top <= half && r.bottom - p.bottom <= half, dpr: devicePixelRatio, popup: p, itemRect: r, row: box(${fileRow("f.txt", "modified")}), innerHeight, side: m.getAttribute('data-side'), scrollHeight: m.scrollHeight, clientHeight: m.clientHeight, scrollTop: m.scrollTop }; })()`;
          const highlighted = `(${MENU})?.querySelector('[role=menuitem][data-highlighted]')?.querySelector('[data-slot=menu-label]')?.textContent ?? null`;
          const outside: string[] = [];
          await until<string | null>(s.c, "the focus on the first item", FOCUSED_ITEM, (v) => v === FIRST_ITEM);
          for (const [index, { label }] of ROW_MENU.flat().entries()) {
            // Base UI 1.9.0: a key-opened menu focuses its first item but highlights no item. The first ArrowDown highlights the first item.
            if (index > 0 || (await s.c.evaluate<string | null>(highlighted)) !== label) await press(s.c, "ArrowDown");
            await until<string | null>(s.c, `the focus and highlight on ${label}`, `(${FOCUSED_ITEM}) === (${highlighted}) ? ${FOCUSED_ITEM} : null`, (v) => v === label);
            await settle(s.c);
            const g = await s.c.evaluate<{ menu: boolean; item: boolean }>(geometry);
            console.log(`GEOMETRY ${TASK}: ${size}% menu item ${js(label)} ${js(g)}`);
            if (!g.menu || !g.item) outside.push(label);
          }
          expect({ size, outside }).toEqual({ size, outside: [] });
          await press(s.c, "Escape");
        } finally {
          await end(s);
        }
      },
      caseTimeout(30),
    );
  }

  // ---- Constitution VI, non-editable focus: no IME composition on the History file row (spec FR-045; research.md R7) ----

  // Each composition and key event in the capture phase, with the fields that `scopedAction` reads.
  const ARM_IME = `(() => { window.__t045 = []; if (!window.__t045Armed) { window.__t045Armed = true; for (const type of ['keydown', 'keyup', 'compositionstart', 'compositionupdate', 'compositionend', 'beforeinput', 'input']) window.addEventListener(type, (e) => window.__t045.push({ type: e.type, key: e.key ?? null, keyCode: e.keyCode ?? null, isComposing: e.isComposing ?? null, data: e.data ?? null, target: e.target?.getAttribute?.('aria-label') ?? e.target?.tagName ?? null }), true); } return true; })()`;
  type ImeEvent = { type: string; key: string | null; keyCode: number | null; isComposing: boolean | null; data: string | null; target: string | null };
  const imeEvents = (c: Cdp) => c.evaluate<ImeEvent[]>("window.__t045.splice(0)");
  // The last field: the key opens a confirmation on the "ime" fixture. The forward actions of commit c1 are unavailable there.
  const IME_KEYS: [string, number, string, boolean][] = [
    ["r", 0, "R", true],
    ["r", MOD.Shift, "Shift+R", true],
    ["s", 0, "S", false],
    ["s", MOD.Shift, "Shift+S", false],
  ];

  test.skipIf(reason !== null)(
    "FR-045, constitution VI: CDP Input.imeSetComposition on the History file row starts no composition, and R, Shift+R, S, and Shift+S arrive with isComposing false",
    async () => {
      const w = build("ime");
      const before = state(w.repo);
      const s = await session("ime", w);
      const row = "f.txt, modified";
      try {
        await toFile(s, w.c1, "f.txt");
        const version = String(((await s.c.send("Browser.getVersion")) as { product?: string }).product);
        console.log(`OBSERVATION ${TASK}: versions: WebView2 ${version}, Bun ${Bun.version}`);
        await s.c.evaluate(ARM_IME);
        const record: Record<string, { composition: string[]; keydowns: Omit<ImeEvent, "type" | "data">[] }> = {};
        for (const [key, mods, name, confirms] of IME_KEYS) {
          await until<boolean>(s.c, "the focus on the row", `document.activeElement?.getAttribute('aria-label') === ${js(row)}`, (v) => v);
          await imeEvents(s.c);
          await s.c.send("Input.imeSetComposition", { text: "ｒ", selectionStart: 1, selectionEnd: 1 });
          await settle(s.c);
          const started = await imeEvents(s.c);
          for (const params of keyEvents(key, mods)) await s.c.send("Input.dispatchKeyEvent", params);
          await settle(s.c);
          const during = await imeEvents(s.c);
          await s.c.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
          await settle(s.c);
          const events = [...started, ...during, ...(await imeEvents(s.c))];
          const downs = events.filter((e) => e.type === "keydown" && e.key !== "Shift");
          record[name] = { composition: events.filter((e) => e.type.startsWith("composition")).map((e) => e.type), keydowns: downs.map(({ key, keyCode, isComposing, target }) => ({ key, keyCode, isComposing, target })) };
          console.log(`OBSERVATION ${TASK}: ${name} with Input.imeSetComposition on ${js(row)}: composition events ${js(record[name]!.composition)}; ${downs.map((e) => `keydown key=${js(e.key)} keyCode=${e.keyCode} isComposing=${e.isComposing} target=${js(e.target)}`).join("; ") || "no keydown"}`);
          // The plain key acts on the row. Close its confirmation before the next key.
          if (confirms) {
            await until<boolean>(s.c, `the confirmation after ${name}`, `${open("[role=alertdialog]")}.length === 1`, (v) => v, ACTION_WAIT_MS);
            await press(s.c, "Escape");
          }
          await closedWithoutRun(s, `after ${name}`, before);
        }

        // Constitution VI, non-editable focus: no composition starts, and the keys arrive at the row with `isComposing` false.
        expect(record).toEqual(Object.fromEntries(IME_KEYS.map(([key, , name]) => [name, { composition: [], keydowns: [{ key, keyCode: key.toUpperCase().charCodeAt(0), isComposing: false, target: row }] }])));
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );
});
