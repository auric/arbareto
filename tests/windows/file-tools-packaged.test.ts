// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 013 packaged tests on an app-folder copy (`ARBARETO_APP_DIR`). T066 (probe P7, research.md R7) sends the probe P7 keys through CDP `Input.dispatchKeyEvent` only. T068 adds its cases to this file.
// T066 sends no OS input and does not activate a window. A CDP key does not prove the native key path (research.md R7 P7; T068).
// T068 drives the page through CDP and the native dialogs through UI Automation. It sends no OS input and never moves the pointer. A right-click is the UIA ShowContextMenu call.
// The T068 diff tools are `sh` stubs without a window in the owned global configuration, so no tool window can take the foreground.
// Each expected text is a plan.md D12 text. Each expected byte and index entry comes from Git on the fixture.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { dlopen, FFIType, ptr } from "bun:ffi";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { release } from "node:os";
import { basename, isAbsolute, join, relative } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { processCreationTime, processEntries, terminateRecorded } from "../git/win32";
import { printOrigin } from "../origin";
import { assertTextScale, connectPage, freePort, INSIDE_WINDOW, keyEvents, MOD, watchIpc, type Cdp, type IpcLog, type KeyEvent } from "./cdp";
import { decodePng, formatMeasurement, measure, THRESHOLD } from "./contrast";
import { appEnv, COMMIT_VIEW, descendants, findInstalledApp, HISTORY_VIEW, HOOK_LIMIT_MS, powershellJson, PROBE_TIMEOUT_MS, processRecords, readAppFolder, selectGit, SETTLED, startInstalledApp, WAIT_MS, waitExit, windowsTextSize, type OwnedProcess } from "./installed-app";
import { waitEnded, type Member } from "./merge-tool-fixture";
import { close, closeWindow, ControlType, find, findWindow, invoke, MAX_CALL_MS, MAX_WAIT_MS, readValue, replaceText, setValue, showContextMenu, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./installed-app.ts", "./uia.ts", "./contrast.ts", "./merge-tool-fixture.ts", "../git/win32.ts"]) printOrigin(helper, import.meta.dir);
for (const source of ["../../src/frontend/history/file-menu.ts", "../../src/frontend/history/file-tools-text.ts", "../../src/frontend/keyboard/shortcuts.ts", "../../src/frontend/history/RenameDialog.tsx"]) printOrigin(source, import.meta.dir);

const js = JSON.stringify;
const CONNECT_MS = 60_000;
const KEY_WAIT_MS = 2_000;

// The probe P7 keys: the label, the `KEYS` name of cdp.ts, and the CDP modifier bits.
const T066_KEYS: [string, string, number][] = [
  ["F3", "F3", 0],
  ["Shift+F3", "F3", MOD.Shift],
  ["Alt+F3", "F3", MOD.Alt],
  ["Shift+Alt+F3", "F3", MOD.Shift | MOD.Alt],
  ["Ctrl+F3", "F3", MOD.Ctrl],
  ["Ctrl+Shift+F3", "F3", MOD.Ctrl | MOD.Shift],
  ["F4", "F4", 0],
  ["Shift+F4", "F4", MOD.Shift],
  ["Ctrl+Shift+F4", "F4", MOD.Ctrl | MOD.Shift],
  ["Ctrl+S", "s", MOD.Ctrl],
  ["F2", "F2", 0],
  ["B", "b", 0],
];
// The DOM `key` of each `KEYS` name above.
const DOM_KEY: Record<string, string> = { F2: "F2", F3: "F3", F4: "F4", s: "s", b: "b" };

// winnt.h `IMAGE_FILE_MACHINE_*` values.
const MACHINE: Record<number, string> = { 0x014c: "i386", 0x8664: "amd64", 0xaa64: "arm64" };
// The OS machine from `IsWow64Process2` (Microsoft Learn). `GetCurrentProcess` returns the pseudo handle -1.
function osMachine(): string {
  const lib = dlopen("kernel32.dll", {
    GetCurrentProcess: { args: [], returns: FFIType.u64 },
    IsWow64Process2: { args: [FFIType.u64, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
  });
  try {
    const processMachine = new Uint16Array(1);
    const nativeMachine = new Uint16Array(1);
    if (lib.symbols.IsWow64Process2(lib.symbols.GetCurrentProcess(), ptr(processMachine), ptr(nativeMachine)) === 0) throw new Error("IsWow64Process2 failed");
    const n = nativeMachine[0]!;
    return MACHINE[n] ?? `0x${n.toString(16).padStart(4, "0")}`;
  } finally {
    lib.close();
  }
}

type Down = { key: string; ctrl: boolean; shift: boolean; alt: boolean; meta: boolean; repeat: boolean };

describe.skipIf(process.platform !== "win32")("T066 packaged file-tool keys through CDP", () => {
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
  useFixtureRoot();

  const discovery = findInstalledApp(readAppFolder);
  const installed = "app" in discovery ? discovery.app : null;
  const others = installed === null ? [] : processEntries().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
  const reason =
    installed === null
      ? (discovery as { skip: string }).skip
      : process.env.ARBARETO_LIVE_INPUT !== undefined
        ? "ARBARETO_LIVE_INPUT is set; T066 sends CDP input only"
        : others.length > 0
          ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}`
          : null;
  if (reason !== null) console.log(`SKIP T066: ${reason}`);

  test.skipIf(reason !== null)(
    "T066: each probe P7 key reaches the page as one keydown with the sent key and modifier flags",
    async () => {
      const appVersion = powershellJson(`ConvertTo-Json -Compress -InputObject (Get-Item -LiteralPath '${installed!.exe.replaceAll("'", "''")}').VersionInfo.ProductVersion`);
      const env = appEnv(fixtureDir("t066-app"), false);
      delete env.env.ARBARETO_LIVE_INPUT;
      const port = freePort();
      env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
      const app = startInstalledApp(installed!, env);
      owned.add(app);
      console.log(`STARTED T066: ${app.pid} port=${port} profile=${env.set.ARBARETO_PROFILE_ROOT}`);
      const c = await connectPage(port, CONNECT_MS);
      sockets.add(c);
      const version = (await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(WAIT_MS) })).json()) as Record<string, string>;
      expect(await c.poll<string>("document.readyState", (s) => s === "complete", PROBE_TIMEOUT_MS)).toBe("complete");
      await c.evaluate(
        "window.__t066 = []; window.__t066h = (e) => window.__t066.push({ key: e.key, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, meta: e.metaKey, repeat: e.repeat }); window.addEventListener('keydown', window.__t066h, true); true",
      );
      const observed: { label: string; downs: Down[] }[] = [];
      const expected: { label: string; downs: Down[] }[] = [];
      for (const [label, name, bits] of T066_KEYS) {
        const key = DOM_KEY[name]!;
        await c.evaluate("window.__t066.length = 0; true");
        // Chromium `InputHandler::DispatchKeyEvent` builds an OS event only with `nativeVirtualKeyCode`, so the browser pre-handle step runs (research.md R8 T066).
        for (const e of keyEvents(name, bits)) await c.send("Input.dispatchKeyEvent", { ...e, nativeVirtualKeyCode: e.windowsVirtualKeyCode });
        const seen = await c.poll<Down[]>("window.__t066.slice()", (a) => a.some((e) => e.key === key), KEY_WAIT_MS);
        const downs = seen.filter((e) => e.key === key);
        console.log(`OBSERVATION T066: ${label}: ${downs.length === 0 ? `not received (keydown events ${js(seen)})` : `keydown ${js(downs)}`}`);
        observed.push({ label, downs });
        expected.push({ label, downs: [{ key, ctrl: (bits & MOD.Ctrl) !== 0, shift: (bits & MOD.Shift) !== 0, alt: (bits & MOD.Alt) !== 0, meta: false, repeat: false }] });
      }
      await c.evaluate("window.removeEventListener('keydown', window.__t066h, true); delete window.__t066h; delete window.__t066; true");
      console.log(`OBSERVATION T066: versions: app ${js(appVersion)}, WebView2 ${js(version.Browser)}, Windows ${release()}, Bun ${Bun.version}, process.arch ${process.arch}, OS machine ${osMachine()} (IsWow64Process2)`);
      expect(observed).toEqual(expected);
    },
    CONNECT_MS + 2 * PROBE_TIMEOUT_MS + T066_KEYS.length * (KEY_WAIT_MS + WAIT_MS),
  );
});

// ---- T068 ----

const T068 = "T068";
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const caseTimeout = (steps: number) => steps * STEP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS;
const ACTION_WAIT_MS = 30_000;
const WALK = 40;
// Spec SC-004: the diff tool is gone 5 s after Close and after the app close.
const GONE_MS = 5_000;
const SCALES = [150, 225] as const;

// Plan.md D12 texts (src/frontend/history/file-tools-text.ts).
const OPEN_FOLDER = "Open folder… (Ctrl+O)";
const TRUST = "Trust";
const DANGEROUS_WORKING = "Windows marks this file type as unsafe to open. Use Edit or Show in Explorer.";
const DANGEROUS_VERSION = "Windows marks this file type as unsafe to open. Use Save as… to get a copy.";
const IN_REPOSITORY = "Save as does not write into this repository. Use Reset file to the version in this commit.";
const ONE_TOOL = "1 diff tool open";
// Plan.md D11 "History commit file list" for a changed text file of a one-parent commit, then the 012 destructive group.
const HISTORY_MENU = [
  [
    { label: "Open with difftool", keys: "F3" },
    { label: "Edit working file", keys: "F4" },
    { label: "Open working file", keys: "Shift+F4" },
    { label: "Open working file with…", keys: "Control+Shift+F4" },
    { label: "Open this version", keys: "Control+F3" },
    { label: "Open this version with…", keys: "Control+Shift+F3" },
    { label: "Save as…", keys: "Control+S" },
  ],
  [
    { label: "Show in Explorer", keys: null },
    { label: "Copy path(s)", keys: null },
    { label: "Blame", keys: "B" },
    { label: "Find file…", keys: "Control+F" },
    // Feature 026 spec FR-002: Find in files… follows Find file….
    { label: "Find in files…", keys: "Control+Shift+F" },
    { label: "Show in File tree", keys: "T" },
    { label: "Filter file in grid", keys: "F" },
    { label: "File history", keys: "H" },
  ],
  [
    { label: "Rename / move…", keys: "F2" },
    { label: "Stop tracking", keys: null },
  ],
  [{ label: "Sort and group by", keys: null }],
  [
    { label: "Revert this commit's change…", keys: "R" },
    { label: "Cherry-pick this commit's change…", keys: "S" },
    { label: "Reset file to the version before this commit…", keys: "Shift+R" },
    { label: "Reset file to the version in this commit…", keys: "Shift+S" },
  ],
];

// The stub diff tool. It writes its Windows PID (MSYS `/proc/<pid>/winpid`) to `<dir>/<msys pid>`. `save` writes REMOTE, the working file of the working variants. `sleep` waits, so only a Job end stops it.
const STUB = `#!/bin/sh
dir="$1"; mode="$2"; shift 2
case "$mode" in save) printf 'saved by the stub\\n' > "$2" ;; esac
cat /proc/$$/winpid > "$dir/$$.tmp" && mv "$dir/$$.tmp" "$dir/$$"
case "$mode" in sleep) sleep 120 ;; esac
exit 0
`;
const slashed = (path: string) => path.replaceAll("\\", "/");

const MENU_KEY: KeyEvent[] = [
  { type: "rawKeyDown", key: "ContextMenu", code: "ContextMenu", windowsVirtualKeyCode: 0x5d, modifiers: 0 },
  { type: "keyUp", key: "ContextMenu", code: "ContextMenu", windowsVirtualKeyCode: 0x5d, modifiers: 0 },
];
async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  const events = name === "ContextMenu" ? MENU_KEY : keyEvents(name, modifiers, { typed: true });
  for (const params of events) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${T068}: ${name} mods=${modifiers}`);
}
const settle = (c: Cdp) => c.evaluate(`Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))).then(() => new Promise((done) => requestAnimationFrame(() => done(true))))`);
const openOf = (selector: string) => `[...document.querySelectorAll(${js(selector)})].filter((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))`;
const MENU = `${openOf("[role=menu]")}[0]`;
const nothingOpen = `${openOf("[role=menu]")}.length === 0 && ${openOf("[role=dialog],[role=alertdialog]")}.length === 0`;
const GROUPS = `[...((${MENU})?.querySelectorAll('[data-slot=dropdown-menu-group]') ?? [])].map((g) => [...g.querySelectorAll('[role=menuitem]')].map((i) => ({ label: i.querySelector('[data-slot=menu-label]')?.textContent ?? null, keys: i.getAttribute('aria-keyshortcuts') })))`;
const FOCUSED_ITEM = `document.activeElement?.closest('[role=menuitem],[role=menuitemradio]')?.querySelector('[data-slot=menu-label]')?.textContent ?? document.activeElement?.closest('[role=menuitemradio]')?.textContent ?? null`;
const statusTexts = `[...(document.querySelector('[data-slot=status-region] footer')?.querySelectorAll('[role=status]') ?? [])].map((e) => e.textContent.trim())`;
const CLOSE_TOOLS = `[...(document.querySelector('[data-slot=status-region] footer')?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Close') ?? null`;
// Workbench.tsx: the count span and Close share one parent span.
const toolsOpen = `(${CLOSE_TOOLS})?.parentElement?.querySelector('span')?.textContent ?? null`;
const historyList = `document.querySelector('[data-history-list]')`;
const selectedRow = `(document.querySelector('[data-history-list] [role=option][aria-selected=true]')?.dataset.rowId ?? null)`;
const headRow = `(document.querySelector('[data-history-list] [role=option] .badge')?.closest('[role=option]')?.dataset.rowId ?? null)`;
const fileRow = (name: string, status: string) => `document.querySelector(${js(`[data-section=changedFiles] [role=treeitem][aria-label="${name}, ${status}"]`)})`;
const commitRow = (section: "workingChanges" | "staged", path: string) => `document.querySelector(${js(`[data-section=${section}] [role=treeitem][data-entry-id][aria-label="${path}"]`)})`;
const HISTORY_DIFF = `document.querySelector('[data-section=historyDiff] [data-slot=diff-body]')`;
const COMPARISON_DIFF = `document.querySelector('[data-section=comparison] [data-slot=diff-body]')`;
const FACTS = `(() => {
  const text = (e) => (e?.textContent ?? '').trim().slice(0, 300);
  const a = document.activeElement;
  return { active: a === null ? null : (a.getAttribute('aria-label') ?? a.tagName + ' ' + text(a).slice(0, 60)), status: text(document.querySelector('[data-slot=status-region] footer')), menus: [...document.querySelectorAll('[role=menu]')].map(text), dialogs: [...document.querySelectorAll('[role=dialog],[role=alertdialog]')].map(text), selected: ${selectedRow} };
})()`;
async function until<T>(c: Cdp, what: string, expression: string, done: (value: T) => boolean, ms = 10_000): Promise<T> {
  const value = await c.poll<T>(expression, done, ms);
  if (!done(value)) throw new Error(`${what} did not happen within ${ms} ms: ${js(value)} ${js(await c.evaluate<unknown>(FACTS).catch((e) => String(e)))}`);
  return value;
}
async function focusOn(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} shows`, `!!(${expression})`, (v) => v, ACTION_WAIT_MS);
  await c.evaluate(`(${expression}).focus(); true`);
  await until<boolean>(c, `${what} has focus`, `document.activeElement === (${expression})`, (v) => v);
}
async function toItem(c: Cdp, label: string): Promise<void> {
  for (let i = 0; i < 30 && (await c.evaluate<string | null>(FOCUSED_ITEM)) !== label; i++) await press(c, "ArrowDown");
  await until<string | null>(c, `the focus on ${label}`, FOCUSED_ITEM, (v) => v === label);
}

// ---- Contrast through CDP (SC-012, the 012 T045 method) ----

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
  console.log(`CAPTURE_PNG ${T068}: ${file}`);
  const image = decodePng(new Uint8Array(png));
  for (const [pair, expression] of targets) {
    const r = await c.evaluate<{ x: number; y: number; width: number; height: number; dpr: number } | null>(`(() => { const e = ${expression}; if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height, dpr: devicePixelRatio }; })()`);
    if (r === null) throw new Error(`no element for ${pair}`);
    const x = Math.max(0, Math.round(r.x * r.dpr));
    const y = Math.max(0, Math.round(r.y * r.dpr));
    const box = { x, y, width: Math.min(image.width - x, Math.floor(r.width * r.dpr)), height: Math.min(image.height - y, Math.floor(r.height * r.dpr)) };
    const m = measure(image, { pair: `${scheme} ${pair}`, kind: "text", box });
    console.log(`CONTRAST ${T068}: ${formatMeasurement(m)}`);
    expect({ scheme, pair, pass: m.ratio >= THRESHOLD.text }).toEqual({ scheme, pair, pass: true });
  }
}

// ---- IME record (constitution 4.1.0 VI) ----

const ARM_IME = `(() => { window.__t068 = []; if (!window.__t068Armed) { window.__t068Armed = true; for (const type of ['keydown', 'compositionstart', 'compositionupdate', 'compositionend']) window.addEventListener(type, (e) => window.__t068.push({ type: e.type, key: e.key ?? null, ctrl: e.ctrlKey ?? null, shift: e.shiftKey ?? null, alt: e.altKey ?? null, isComposing: e.isComposing ?? null }), true); } return true; })()`;
type ImeEvent = { type: string; key: string | null; ctrl: boolean | null; shift: boolean | null; alt: boolean | null; isComposing: boolean | null };
const imeEvents = (c: Cdp) => c.evaluate<ImeEvent[]>("window.__t068.splice(0)");
// Plan D11 keys: the label, the `KEYS` name of cdp.ts, the CDP modifier bits, and the DOM `key`.
type D11Key = [string, string, number, string];
const COMMIT_FILE_KEYS: D11Key[] = [
  ["F3", "F3", 0, "F3"],
  ["Alt+F3", "F3", MOD.Alt, "F3"],
  ["Shift+Alt+F3", "F3", MOD.Shift | MOD.Alt, "F3"],
  ["Ctrl+F3", "F3", MOD.Ctrl, "F3"],
  ["Ctrl+Shift+F3", "F3", MOD.Ctrl | MOD.Shift, "F3"],
  ["F4", "F4", 0, "F4"],
  ["Shift+F4", "F4", MOD.Shift, "F4"],
  ["Ctrl+Shift+F4", "F4", MOD.Ctrl | MOD.Shift, "F4"],
  ["Ctrl+S", "s", MOD.Ctrl, "s"],
  ["F2", "F2", 0, "F2"],
  ["B", "b", 0, "b"],
];
const LIST_KEYS: D11Key[] = [
  ["F3", "F3", 0, "F3"],
  ["F4", "F4", 0, "F4"],
  ["Shift+F4", "F4", MOD.Shift, "F4"],
  ["Ctrl+Shift+F4", "F4", MOD.Ctrl | MOD.Shift, "F4"],
];

describe.skipIf(process.platform !== "win32")("T068 packaged file tools", () => {
  const owned = new Set<OwnedProcess>();
  const sockets = new Set<Cdp>();
  const tools: Member[] = [];
  const stopOwned = async () => {
    for (const c of sockets) c.close();
    sockets.clear();
    for (const app of owned) {
      owned.delete(app);
      app.stop();
      if ((await waitExit(app)) === null) throw new Error(`the app PID ${app.pid} did not exit within ${WAIT_MS} ms of the end`);
    }
    // The fixture root holds the stub, so its removal needs every stub process gone.
    for (const m of await waitEnded(tools.splice(0), WAIT_MS)) {
      console.log(`LEFT ${T068}: stub PID ${m.pid} still runs`);
      terminateRecorded(m.pid, m.created!);
    }
  };
  afterEach(stopOwned, 3 * WAIT_MS + PROBE_TIMEOUT_MS);
  afterAll(async () => {
    await stopOwned();
    close();
  }, 3 * WAIT_MS + PROBE_TIMEOUT_MS);
  useFixtureRoot();

  const discovery = findInstalledApp(readAppFolder);
  const installed = "app" in discovery ? discovery.app : null;
  if (installed !== null) console.log(`APP ${T068}: exe=${installed.exe} sha256=${installed.sha256}`);
  const others = installed === null ? [] : processEntries().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
  const reason =
    installed === null
      ? (discovery as { skip: string }).skip
      : GIT === null
        ? "Git executable absent"
        : process.env.ARBARETO_LIVE_INPUT !== undefined
          ? "ARBARETO_LIVE_INPUT is set; T068 sends CDP input only"
          : others.length > 0
            ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}`
            : null;
  if (reason !== null) console.log(`SKIP ${T068} app: ${reason}`);

  const g = (repo: string, args: string[], env: Record<string, string> = {}) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, { env }).toString("utf8");
  const rev = (repo: string, name: string) => g(repo, ["rev-parse", "--verify", "--end-of-options", `${name}^{commit}`]).trim();
  const lines = (prefix: string, upper = 0) => Array.from({ length: 20 }, (_, i) => `${i + 1 === upper ? prefix.toUpperCase() : prefix}${i + 1}\n`).join("");

  type World = { repo: string; p0: string; c1: string; stubDir: string };
  let builds = 0;
  // p0 adds a.txt, gone.txt, wd.txt, st.txt, run.bat, and dir/b.txt. c1 changes a.txt and run.bat and deletes gone.txt. HEAD is main at c1.
  // `dirty`: the working tree deletes wd.txt, and the index and the working tree delete st.txt.
  function build(name: string, dirty = false): World {
    const root = fixtureDir(`${name}-${++builds}`);
    const repo = join(root, "repo");
    mkdirSync(join(repo, "dir"), { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) g(repo, ["config", key, value]);
    let day = 0;
    const commit = (files: Record<string, string>, message: string, remove: string[] = []) => {
      for (const [path, text] of Object.entries(files)) writeFileSync(join(repo, path), text);
      if (Object.keys(files).length > 0) g(repo, ["add", "--", ...Object.keys(files)]);
      if (remove.length > 0) g(repo, ["rm", "-q", "--", ...remove]);
      const date = `2026-01-0${++day}T00:00:00+0000`;
      g(repo, ["commit", "-q", "--no-verify", "-m", message], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      return rev(repo, "HEAD");
    };
    // The batch file only exits. AssocIsDangerous refuses its type before any launch (plan.md D5).
    const p0 = commit({ "a.txt": lines("a"), "gone.txt": lines("g"), "wd.txt": lines("w"), "st.txt": lines("s"), "run.bat": "@exit /b 0\r\n", "dir/b.txt": lines("b") }, "p0");
    const c1 = commit({ "a.txt": lines("a", 5), "run.bat": "@exit /b 1\r\n" }, "c1", ["gone.txt"]);
    if (dirty) {
      g(repo, ["rm", "-q", "--", "st.txt"]);
      rmSync(join(repo, "wd.txt"));
    }
    const stubDir = join(root, "stub");
    mkdirSync(join(stubDir, "ready"), { recursive: true });
    writeFileSync(join(stubDir, "stub.sh"), STUB);
    return { repo, p0, c1, stubDir };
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

  type Session = { app: OwnedProcess; c: Cdp; ipc: IpcLog; w: World; profile: string };
  let starts = 0;
  // `mode`: the stub mode of the diff tool `arb` in the owned global configuration. A global value is no repository program, so no trust prompt runs for it.
  async function session(label: string, w: World, mode: "log" | "save" | "sleep" = "log"): Promise<Session> {
    if (!isAbsolute(w.repo) || relative(FIXTURE_ROOT, w.repo).startsWith("..")) throw new Error(`the repository is outside the fixture root: ${js(w.repo)}`);
    const top = g(w.repo, ["rev-parse", "--show-toplevel"]).trim();
    const env = appEnv(fixtureDir(`${label}-${++starts}-app`), false);
    g(w.repo, ["config", "--file", env.set.GIT_CONFIG_GLOBAL, "diff.tool", "arb"]);
    g(w.repo, ["config", "--file", env.set.GIT_CONFIG_GLOBAL, "difftool.arb.cmd", `sh '${slashed(join(w.stubDir, "stub.sh"))}' '${slashed(join(w.stubDir, "ready"))}' ${mode} "$LOCAL" "$REMOTE"`]);
    // Only a path with the attribute `filter=hold` runs it. The filter of a global configuration asks for no trust.
    g(w.repo, ["config", "--file", env.set.GIT_CONFIG_GLOBAL, "filter.hold.smudge", `sh '${slashed(join(w.stubDir, "stub.sh"))}' '${slashed(join(w.stubDir, "ready"))}' sleep`]);
    const port = freePort();
    env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    const app = startInstalledApp(installed!, env);
    owned.add(app);
    console.log(`STARTED ${T068}: ${app.pid} ${label} port=${port} profile=${env.set.ARBARETO_PROFILE_ROOT}`);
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
      for (const r of descendants(app.pid)) console.log(`CHILD ${T068}: ${r.pid} ${r.name} ${js(r.commandLine?.slice(0, 400) ?? null)}`);
      throw error;
    }
    await toView(app.pid, c, "history");
    await until<boolean>(c, "the History rows", `${headRow} === ${js(w.c1)}`, (v) => v, ACTION_WAIT_MS);
    return { app, c, ipc, w, profile: env.set.ARBARETO_PROFILE_ROOT };
  }
  async function toView(pid: number, c: Cdp, view: "history" | "commit"): Promise<void> {
    if (await c.evaluate<boolean>(`document.querySelector('[data-view="${view}"]')?.hidden !== false`)) await uia(pid, view === "history" ? HISTORY_VIEW : COMMIT_VIEW, ControlType.Button, invoke);
    await until<boolean>(c, `the ${view} view`, `document.querySelector('[data-view="${view}"]')?.hidden === false`, (v) => v, ACTION_WAIT_MS);
  }
  async function end(s: Session): Promise<void> {
    s.c.close();
    sockets.delete(s.c);
    s.app.stop();
    owned.delete(s.app);
    expect(await waitExit(s.app)).not.toBeNull();
  }
  // The 012 T045 `toFile` steps.
  async function toFile(s: Session, oid: string, name: string, status = "modified"): Promise<void> {
    await focusOn(s.c, historyList, "the History list");
    await press(s.c, "Home");
    // Each step waits for the new selection, so a late state update never lets the walk pass the commit.
    for (let i = 0, at = await s.c.evaluate<string | null>(selectedRow); i < WALK && at !== oid; i++) {
      await press(s.c, "ArrowDown");
      const before = at;
      at = await s.c.poll<string | null>(selectedRow, (v) => v !== before, 10_000);
    }
    await until<string | null>(s.c, `the selected commit ${oid}`, selectedRow, (v) => v === oid);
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
  // The stub records: its Windows PID, then its descendants, each with its creation time.
  async function stubStarted(w: World, n: number): Promise<Member[]> {
    const dir = join(w.stubDir, "ready");
    for (const end = performance.now() + ACTION_WAIT_MS; performance.now() < end; await Bun.sleep(50)) {
      const names = readdirSync(dir).filter((f) => /^\d+$/.test(f));
      if (names.length < n) continue;
      const pids = names.map((f) => Number(readFileSync(join(dir, f), "utf8").trim()));
      const members: Member[] = [];
      for (const pid of pids) for (const r of [{ pid, name: "sh" }, ...descendants(pid)]) members.push({ pid: r.pid, name: r.name, created: processCreationTime(r.pid) });
      tools.push(...members.filter((m) => m.created !== null));
      return members;
    }
    throw new Error(`${n} stub start records did not show within ${ACTION_WAIT_MS} ms`);
  }
  type Reply = { state: string; code?: string; result?: { reason?: string; removed?: number } };
  async function replyOf(s: Session, command: string, n: number): Promise<Reply> {
    const calls = await s.ipc.wait(command, n, ACTION_WAIT_MS);
    const reply = await s.ipc.body<Reply>(calls[n - 1]!);
    console.log(`REPLY ${T068}: ${command} #${n} state=${reply.state} code=${reply.code ?? "-"} reason=${reply.result?.reason ?? "-"}`);
    return reply;
  }
  // Plan.md D4: the trust action `open` asks before `shellOpen` while the repository is untrusted. One approval covers the repository.
  async function openReply(s: Session, n: number): Promise<{ reply: Reply; n: number }> {
    const first = await replyOf(s, "open_file", n);
    if (first.code !== "TRUST_REQUIRED") return { reply: first, n };
    await uia(s.app.pid, TRUST, ControlType.Button, invoke);
    return { reply: await replyOf(s, "open_file", n + 1), n: n + 1 };
  }
  const noShellChild = (s: Session) => descendants(s.app.pid).filter((r) => r.name.toLowerCase() === "cmd.exe");

  // ---- SC-004: the diff tool lifetime ----

  test.skipIf(reason !== null)(
    "SC-004: F3 starts the stub diff tool below the app; Close ends it within 5 s; a second F3 ends within 5 s of the app close",
    async () => {
      const w = build("lifetime");
      const s = await session("lifetime", w, "sleep");
      try {
        await toFile(s, w.c1, "a.txt");
        await press(s.c, "F3");
        const first = await stubStarted(w, 1);
        console.log(`STUB ${T068}: ${js(first.map((m) => ({ pid: m.pid, name: m.name })))}`);
        const parents = new Map(processRecords().map((r) => [r.pid, r]));
        const chain: string[] = [];
        for (let pid: number | undefined = first[0]!.pid, i = 0; pid !== undefined && i < 16; i++, pid = parents.get(pid)?.parent) chain.push(`${pid} ${parents.get(pid)?.name ?? "?"}`);
        console.log(`STUB ${T068}: parent chain ${js(chain)}; app PID ${s.app.pid}`);
        await until<string | null>(s.c, "the open tool count", toolsOpen, (v) => v === ONE_TOOL, ACTION_WAIT_MS);
        await focusOn(s.c, CLOSE_TOOLS, "the Close button");
        await press(s.c, "Enter");
        expect((await waitEnded(first, GONE_MS)).map((m) => m.pid)).toEqual([]);
        await until<string | null>(s.c, "no open tool", toolsOpen, (v) => v === null, ACTION_WAIT_MS);
        await toFile(s, w.c1, "a.txt");
        await press(s.c, "F3");
        const second = (await stubStarted(w, 2)).filter((m) => !first.some((f) => f.pid === m.pid));
        await until<string | null>(s.c, "the open tool count", toolsOpen, (v) => v === ONE_TOOL, ACTION_WAIT_MS);
        // The window close of a user, not the owned Job end of `stop`.
        const title = await s.c.evaluate<string>("document.title");
        await use(findWindow(s.app.pid, title, MAX_WAIT_MS), closeWindow);
        // Spec FR-019 (src-tauri/src/close.rs `tools_prompt`): with a diff tool open, the close asks first.
        await uia(s.app.pid, "Close tools and exit", ControlType.Button, invoke);
        expect(await waitExit(s.app)).not.toBeNull();
        expect((await waitEnded(second, GONE_MS)).map((m) => m.pid)).toEqual([]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  test.skipIf(reason !== null)("FR-015: Alt+F3 (Parent → working file) runs the save stub; its write to a.txt shows in the Commit view after the refresh", async () => {
    const w = build("save");
    const s = await session("save", w, "save");
    try {
      await toFile(s, w.c1, "a.txt");
      await press(s.c, "F3", MOD.Alt);
      await stubStarted(w, 1);
      await replyOf(s, "open_difftool", 1);
      expect(readFileSync(join(w.repo, "a.txt"), "utf8")).toBe("saved by the stub\n");
      expect(g(w.repo, ["diff", "--name-only", "-z"])).toBe("a.txt\0");
      await toView(s.app.pid, s.c, "commit");
      await press(s.c, "F5");
      await until<boolean>(s.c, "the a.txt row in the Commit view", `!!(${commitRow("workingChanges", "a.txt")})`, (v) => v, ACTION_WAIT_MS);
    } finally {
      await end(s);
    }
  }, caseTimeout(30));

  // ---- SC-005: a batch file starts nothing ----

  test.skipIf(reason !== null)("SC-005: Open (Shift+F4) and Open this version (Ctrl+F3) on run.bat refuse with the dangerous texts and start no cmd.exe", async () => {
    const w = build("bat");
    const s = await session("bat", w);
    try {
      await toFile(s, w.c1, "run.bat");
      await press(s.c, "F4", MOD.Shift);
      const working = await openReply(s, 1);
      expect({ code: working.reply.code, reason: working.reply.result?.reason }).toEqual({ code: "WORKBENCH_UNAVAILABLE", reason: "dangerous" });
      await until<string[]>(s.c, "the dangerous text", statusTexts, (v) => v.includes(DANGEROUS_WORKING), ACTION_WAIT_MS);
      await toFile(s, w.c1, "run.bat");
      await press(s.c, "F3", MOD.Ctrl);
      const version = await openReply(s, working.n + 1);
      expect({ code: version.reply.code, reason: version.reply.result?.reason }).toEqual({ code: "WORKBENCH_UNAVAILABLE", reason: "dangerous" });
      await until<string[]>(s.c, "the dangerous version text", statusTexts, (v) => v.includes(DANGEROUS_VERSION), ACTION_WAIT_MS);
      expect(noShellChild(s)).toEqual([]);
    } finally {
      await end(s);
    }
  }, caseTimeout(30));

  // ---- Spec FR-052, constitution 4.1.0 VI: every plan D11 key on each non-editable focus ----

  test.skipIf(reason !== null)(
    "FR-052, constitution VI: on the History file list, the History diff, the comparison, the changes list, and the staged list, Input.imeSetComposition starts no composition and each D11 key arrives with isComposing false",
    async () => {
      const w = build("ime", true);
      const s = await session("ime", w);
      try {
        const version = String(((await s.c.send("Browser.getVersion")) as { product?: string }).product);
        console.log(`OBSERVATION ${T068}: versions: WebView2 ${version}, Bun ${Bun.version}`);
        // The deleted files make each key end in a refusal or in the log stub: no key opens a program. One trust approval first.
        await toFile(s, w.c1, "gone.txt", "deleted");
        await press(s.c, "F4", MOD.Shift);
        const pre = await openReply(s, 1);
        expect(pre.reply.result?.reason).toBe("absent");
        type Row = { composition: string[]; downs: Omit<ImeEvent, "type">[] };
        const record: Record<string, Row> = {};
        const expected: Record<string, Row> = {};
        const probe = async (focus: string, keys: D11Key[], refocus: () => Promise<void>) => {
          for (const [label, name, bits, key] of keys) {
            await refocus();
            await s.c.evaluate(ARM_IME);
            await imeEvents(s.c);
            await s.c.send("Input.imeSetComposition", { text: "ｆ", selectionStart: 1, selectionEnd: 1 });
            await settle(s.c);
            const started = await imeEvents(s.c);
            for (const e of keyEvents(name, bits)) await s.c.send("Input.dispatchKeyEvent", e);
            await settle(s.c);
            const during = await imeEvents(s.c);
            await s.c.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
            await settle(s.c);
            const events = [...started, ...during, ...(await imeEvents(s.c))];
            const id = `${focus} ${label}`;
            record[id] = { composition: events.filter((e) => e.type.startsWith("composition")).map((e) => e.type), downs: events.filter((e) => e.type === "keydown" && e.key === key).map(({ key, ctrl, shift, alt, isComposing }) => ({ key, ctrl, shift, alt, isComposing })) };
            expected[id] = { composition: [], downs: [{ key, ctrl: (bits & MOD.Ctrl) !== 0, shift: (bits & MOD.Shift) !== 0, alt: (bits & MOD.Alt) !== 0, isComposing: false }] };
            console.log(`OBSERVATION ${T068}: ${id}: composition events ${js(record[id]!.composition)}; ${record[id]!.downs.map((d) => `keydown ${js(d)}`).join("; ") || "no keydown"}`);
            // A key may open the rename dialog, a menu, or the Blame view. Escape closes a dialog or a menu. Back closes the Blame view.
            for (let i = 0; i < 3 && !(await s.c.evaluate<boolean>(nothingOpen)); i++) await press(s.c, "Escape");
            if (await s.c.evaluate<boolean>(`!!document.querySelector('[data-slot=blame-view]')`)) {
              await focusOn(s.c, `[...document.querySelectorAll('[data-slot=blame-view] button')].find((b) => b.getAttribute('aria-label') === 'Back' || b.textContent.trim() === 'Back') ?? null`, "the Blame Back button");
              await press(s.c, "Enter");
              await until<boolean>(s.c, "the closed Blame view", `!document.querySelector('[data-slot=blame-view]')`, (v) => v);
            }
          }
        };
        await probe("commitFileList", COMMIT_FILE_KEYS, () => toFile(s, w.c1, "gone.txt", "deleted"));
        await probe("diff (History)", [["F3", "F3", 0, "F3"]], async () => {
          await toFile(s, w.c1, "gone.txt", "deleted");
          await press(s.c, "Enter");
          await focusOn(s.c, HISTORY_DIFF, "the History diff body");
        });
        await toView(s.app.pid, s.c, "commit");
        await probe("diff (comparison)", [["F3", "F3", 0, "F3"]], async () => {
          await focusOn(s.c, commitRow("workingChanges", "wd.txt"), "the wd.txt row");
          await press(s.c, "Enter");
          await focusOn(s.c, COMPARISON_DIFF, "the comparison diff body");
        });
        await probe("changesList", LIST_KEYS, () => focusOn(s.c, commitRow("workingChanges", "wd.txt"), "the wd.txt row"));
        await probe("stagedList", LIST_KEYS, () => focusOn(s.c, commitRow("staged", "st.txt"), "the st.txt row"));
        console.log(`OBSERVATION ${T068}: engine source for a non-editable focus: 012 research.md R7 (Chromium ui/base/ime/win/tsf_bridge.cc, TEXT_INPUT_TYPE_NONE)`);
        expect(noShellChild(s)).toEqual([]);
        expect(record).toEqual(expected);
      } finally {
        await end(s);
      }
    },
    caseTimeout(200),
  );

  // ---- Save as into a junction (spec FR-031 to FR-034, SC-007) ----

  // `mklink /J` needs no administrator rights. `rmdir` on a junction removes the link only.
  const junction = (link: string, target: string) => {
    const r = Bun.spawnSync(["cmd.exe", "/d", "/c", "mklink", "/J", link, target], { stdout: "pipe", stderr: "pipe" });
    if (r.exitCode !== 0) throw new Error(`mklink /J exited ${r.exitCode}`);
  };
  const unlink = (link: string) => void Bun.spawnSync(["cmd.exe", "/d", "/c", "rmdir", link], { stdout: "ignore", stderr: "ignore" });
  // The control ID of the File name field in the Windows Save as dialog.
  const FILE_NAME_CONTROL = 1001;
  // Ends with the Save button. The result is the number of the `save_files` call.
  async function startSaveAs(s: Session, path: string): Promise<number> {
    const n = s.ipc.finished("save_files").length + 1;
    await toFile(s, s.w.c1, "a.txt");
    await press(s.c, "s", MOD.Ctrl);
    // The dialog writes the suggested name first. It shows the name without the extension when Windows hides file extensions.
    for (const end = performance.now() + MAX_WAIT_MS; !(await uia(s.app.pid, "File name:", ControlType.Edit, (field) => ["a", "a.txt"].includes(readValue(field)))); await Bun.sleep(50)) if (performance.now() >= end) throw new Error("the Save as dialog does not suggest a.txt");
    await uia(s.app.pid, "File name:", ControlType.Edit, (field) => {
      replaceText(field, FILE_NAME_CONTROL, path);
      expect(readValue(field)).toBe(path);
    });
    await uia(s.app.pid, "Save", ControlType.Button, invoke);
    return n;
  }
  const saveAs = async (s: Session, path: string): Promise<Reply> => replyOf(s, "save_files", await startSaveAs(s, path));

  test.skipIf(reason !== null)("SC-007: Save as through a junction into the worktree refuses in-repository; through a junction outside the repository it saves the bytes of cat-file", async () => {
    const w = build("junction");
    const outside = fixtureDir("junction-outside");
    const inLink = join(fixtureDir("junction-links"), "into-repo");
    const outLink = join(fixtureDir("junction-links"), "outside");
    junction(inLink, join(w.repo, "dir"));
    junction(outLink, outside);
    const s = await session("junction", w);
    try {
      const refused = await saveAs(s, join(inLink, "copy.txt"));
      expect({ code: refused.code, reason: refused.result?.reason }).toEqual({ code: "WORKBENCH_UNAVAILABLE", reason: "in-repository" });
      await until<string[]>(s.c, "the in-repository text", statusTexts, (v) => v.includes(IN_REPOSITORY), ACTION_WAIT_MS);
      expect(existsSync(join(w.repo, "dir", "copy.txt"))).toBe(false);
      const saved = await saveAs(s, join(outLink, "copy.txt"));
      expect(saved.state).toBe("succeeded");
      expect(readFileSync(join(outside, "copy.txt"), "latin1")).toBe(ownedGit(GIT!, FIXTURE_ROOT, w.repo, ["cat-file", "blob", `${w.c1}:a.txt`]).toString("latin1"));
    } finally {
      await end(s);
      unlink(inLink);
      unlink(outLink);
    }
  }, caseTimeout(40));

  // The filter `hold` keeps Git in the version read, so Cancel always meets a running save.
  test.skipIf(reason !== null)("T116, US3 scenario 5: Cancel during Save as, then during Save 2 files, ends canceled; no target file, no written file, and no spool file stays", async () => {
    const w = build("save-cancel");
    for (const name of ["a.txt", "wd.txt"]) writeFileSync(join(w.repo, name), `second ${name}\n`);
    g(w.repo, ["commit", "-q", "--no-verify", "-am", "c2"]);
    w.c1 = rev(w.repo, "HEAD");
    const hold = (name: string) => writeFileSync(join(w.repo, ".gitattributes"), `${name} filter=hold\n`);
    hold("a.txt");
    const target = fixtureDir("save-cancel-target");
    const s = await session("save-cancel", w);
    // src-tauri/src/process_requests.rs `REVISIONS`: the spool files of a session are below this folder.
    const spooled = () => readdirSync(join(s.profile, "data", "revisions"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length;
    const cancelHeld = async (n: number, held: Member[], removed: number) => {
      const cancel = `[...(document.querySelector('[data-slot=status-region] footer')?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Cancel') ?? null`;
      await until<boolean>(s.c, "Cancel in the status bar", `(${cancel}) !== null`, (v) => v, ACTION_WAIT_MS);
      expect(spooled()).toBe(1);
      await focusOn(s.c, cancel, "Cancel");
      await press(s.c, "Enter");
      const reply = await replyOf(s, "save_files", n);
      expect({ state: reply.state, code: reply.code, removed: reply.result?.removed }).toEqual({ state: "canceled", code: "CANCELED", removed });
      expect(readdirSync(target)).toEqual([]);
      expect(spooled()).toBe(0);
      expect((await waitEnded(held, GONE_MS)).map((m) => m.pid)).toEqual([]);
    };
    try {
      const one = await startSaveAs(s, join(target, "copy.txt"));
      const first = await stubStarted(w, 1);
      expect(readdirSync(target)).toEqual([]);
      await cancelHeld(one, first, 0);

      // The first file is complete in the chosen folder while Git holds the second one, so Cancel must remove it.
      hold("wd.txt");
      const two = s.ipc.finished("save_files").length + 1;
      await toFile(s, w.c1, "a.txt");
      await press(s.c, "ArrowDown", MOD.Shift);
      await until<number>(s.c, "two marked files", `document.querySelectorAll('[data-section=changedFiles] [role=treeitem][aria-selected=true]').length`, (v) => v === 2);
      await press(s.c, "s", MOD.Ctrl);
      await uia(s.app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, target));
      await uia(s.app.pid, "Select Folder", ControlType.Button, invoke);
      const second = (await stubStarted(w, 2)).filter((m) => !first.some((f) => f.pid === m.pid));
      expect(readdirSync(target)).toEqual(["a.txt"]);
      await cancelHeld(two, second, 1);
    } finally {
      await end(s);
    }
  }, caseTimeout(50));

  // ---- Rename (spec FR-035 to FR-040) ----

  test.skipIf(reason !== null)("FR-035: F2 opens Rename / move; renamed.txt as the new path moves the file and the index as git mv does", async () => {
    const w = build("rename");
    // Plan.md D14: Git's own command on a copy. A copy gets new stat data, so the refresh restores the stat data of a fresh checkout.
    const copy = join(fixtureDir("rename-oracle"), "repo");
    cpSync(w.repo, copy, { recursive: true });
    g(copy, ["update-index", "-q", "--refresh"]);
    const s = await session("rename", w);
    try {
      await toFile(s, w.c1, "a.txt");
      await press(s.c, "F2");
      const field = `document.querySelector('[role=dialog] input')`;
      await until<string | null>(s.c, "the rename dialog", `(() => { const d = ${openOf("[role=dialog]")}[0]; return d ? d.querySelector('[data-slot=dialog-title]')?.textContent ?? null : null; })()`, (v) => v === "Rename / move", ACTION_WAIT_MS);
      await until<boolean>(s.c, "the focus in the New path field", `document.activeElement === (${field}) && (${field}).value === 'a.txt'`, (v) => v);
      await s.c.evaluate(`(${field}).select(); true`);
      await s.c.send("Input.insertText", { text: "renamed.txt" });
      await until<string>(s.c, "the new path", `(${field}).value`, (v) => v === "renamed.txt");
      await press(s.c, "Enter");
      await until<string[]>(s.c, "the renamed text", statusTexts, (v) => v.includes("Arbareto renamed a.txt to renamed.txt."), ACTION_WAIT_MS);
      g(copy, ["mv", "--", "a.txt", "renamed.txt"]);
      const facts = (repo: string) => ({ index: g(repo, ["ls-files", "--stage", "-z"]), status: g(repo, ["status", "--porcelain=v2", "-z", "--untracked-files=all"]) });
      expect(facts(w.repo)).toEqual(facts(copy));
    } finally {
      await end(s);
    }
  }, caseTimeout(30));

  // ---- Menus: right-click, Shift+F10, and the Menu key (spec FR-049, FR-051, SC-012) ----

  test.skipIf(reason !== null)("FR-049, FR-051: a right-click, Shift+F10, and the Menu key open the plan D11 History row menu; Escape returns the focus", async () => {
    const w = build("menus");
    const s = await session("menus", w);
    const row = fileRow("a.txt", "modified");
    try {
      await toFile(s, w.c1, "a.txt");
      for (const how of ["Shift+F10", "the Menu key", "a right-click"]) {
        if (how === "Shift+F10") await press(s.c, "F10", MOD.Shift);
        else if (how === "the Menu key") await press(s.c, "ContextMenu");
        else await uia(s.app.pid, "a.txt, modified", ControlType.TreeItem, (e) => expect(showContextMenu(e)).toBe(0));
        const groups = await until<unknown[]>(s.c, `the row menu by ${how}`, GROUPS, (v) => v.length > 0);
        console.log(`MENU ${T068}: ${how} ${js(groups)}`);
        expect({ how, groups }).toEqual({ how, groups: HISTORY_MENU });
        await press(s.c, "Escape");
        await until<boolean>(s.c, `the closed menu and the focus on the row after ${how}`, `${nothingOpen} && document.activeElement === (${row})`, (v) => v);
      }
    } finally {
      await end(s);
    }
  }, caseTimeout(30));

  // Expected red on app copy c2: the menu of a folder row fails while the list groups by extension or by status.
  for (const group of ["Extension, tree", "Status, tree"]) {
    test.skipIf(reason !== null)(`FR-049: with Sort and group by ${group}, Shift+F10 on a folder row opens its menu, and the page keeps the History list`, async () => {
      const w = build(`folder-${group.split(",")[0]!.toLowerCase()}`);
      const s = await session(`folder-${group.split(",")[0]!.toLowerCase()}`, w);
      try {
        await toFile(s, w.c1, "a.txt");
        await press(s.c, "F10", MOD.Shift);
        await until<boolean>(s.c, "the row menu", `!!(${MENU})`, (v) => v);
        await toItem(s.c, "Sort and group by");
        await press(s.c, "ArrowRight");
        const radio = `[...document.querySelectorAll('[role=menuitemradio]')].find((e) => e.textContent.trim() === ${js(group)}) ?? null`;
        await focusOn(s.c, radio, `the ${group} choice`);
        await press(s.c, "Enter");
        await until<boolean>(s.c, "the closed menu", nothingOpen, (v) => v);
        const folder = `document.querySelector('[data-section=changedFiles] [role=treeitem][aria-expanded]')`;
        await focusOn(s.c, folder, "a folder row");
        const label = await s.c.evaluate<string | null>(`(${folder}).getAttribute('aria-label')`);
        console.log(`FOLDER ${T068}: ${group}: ${js(label)}`);
        await press(s.c, "F10", MOD.Shift);
        await until<boolean>(s.c, `the folder row menu with ${group}`, `!!(${MENU}) && !!(${historyList})`, (v) => v);
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the closed menu and the History list", `${nothingOpen} && !!(${historyList})`, (v) => v);
      } finally {
        await end(s);
      }
    }, caseTimeout(30));
  }

  test.skipIf(reason !== null)("SC-012: in Dark, Light, and forced colors the History row menu items keep 4.5:1", async () => {
    const w = build("contrast");
    const s = await session("contrast", w);
    try {
      await toFile(s, w.c1, "a.txt");
      await press(s.c, "F10", MOD.Shift);
      await until<boolean>(s.c, "the row menu", `!!(${MENU})`, (v) => v);
      for (const scheme of ["dark", "light", "forced"] as const) {
        await emulate(s.c, scheme);
        await contrast(s.c, scheme, [
          ["first item", `(${MENU}).querySelector('[role=menuitem] [data-slot=menu-label]')`],
          ["save item", `[...(${MENU}).querySelectorAll('[data-slot=menu-label]')].find((e) => e.textContent === 'Save as…')`],
        ]);
      }
      console.log(`OBSERVATION ${T068}: Windows contrast theme: unverified (the forced-colors case is the CDP emulation)`);
      await press(s.c, "Escape");
    } finally {
      await end(s);
    }
  }, caseTimeout(20));

  const size = process.platform === "win32" && reason === null ? windowsTextSize() : null;
  if (size !== null) console.log(`OBSERVATION ${T068}: text scale ${size}%`);
  for (const target of SCALES) {
    const scaleReason = reason ?? (size === target ? null : `missing capability text-scale-${target}: the current text size is ${size}% (set Settings > Accessibility > Text size to ${target}% and run again)`);
    if (scaleReason !== null && reason === null) console.log(`SKIP ${T068} text scale ${target}%: ${scaleReason} (unverified)`);
    test.skipIf(scaleReason !== null)(`SC-012 at text size ${target}%: each keyboard-highlighted item of the History row menu lies inside the window`, async () => {
      const w = build(`scale-${target}`);
      const s = await session(`scale-${target}`, w);
      try {
        await assertTextScale(s.c, `${T068} SC-012 ${target}%`, target);
        await toFile(s, w.c1, "a.txt");
        await press(s.c, "F10", MOD.Shift);
        await until<boolean>(s.c, "the row menu", `!!(${MENU})`, (v) => v);
        const outside: string[] = [];
        for (const { label } of HISTORY_MENU.flat()) {
          await toItem(s.c, label);
          await settle(s.c);
          if (!(await s.c.evaluate<boolean>(`(() => { ${INSIDE_WINDOW} return inside(document.activeElement.closest('[role=menuitem]').getBoundingClientRect()); })()`))) outside.push(label);
        }
        expect({ target, outside }).toEqual({ target, outside: [] });
        await press(s.c, "Escape");
      } finally {
        await end(s);
      }
    }, caseTimeout(40));
  }

  // ---- Parts that agents do not run ----

  // T067 registers a test-only HKCU association. Agents never write the registry on the reference PC.
  test.skip("T067 parts: Open and Edit reach the stub through the T067 association; Open this version copies survive a second app start and go after the next start", () => {});
  // Research.md R7 P11: the case opens a file below a OneDrive placeholder folder. Agents never touch the user's OneDrive.
  test.skip("P11: Open on a file below a OneDrive placeholder folder prints the shellOpen reply", () => {});
  // The real-input part needs the user: agents never set ARBARETO_LIVE_INPUT and never send OS input.
  test.skip("Real OS input: each D11 key as OS keyboard input on each focus; a held F3 starts one action", () => {});
});
