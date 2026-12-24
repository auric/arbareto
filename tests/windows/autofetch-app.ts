// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 packaged runs (tasks.md T007, T008, T041 to T046, T051): the shared steps of the app-folder copy.
// The app is the copy in `ARBARETO_APP_DIR` (stash-app.ts `appCopy`), never the installed app. Each start has its own `ARBARETO_PROFILE_ROOT` under the fixture root.
// The cases send no OS input. They use UI Automation patterns and the WebView2 CDP endpoint, as stash-packaged.test.ts does.
// Production has no clock seam: the first attempt comes one interval after the repository became active, and the interval is at least BACKGROUND_MINUTES_MIN (5 minutes).

import { afterAll, afterEach } from "bun:test";
import { dlopen, FFIType, JSCallback, ptr, read, toArrayBuffer, type Pointer } from "bun:ffi";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { BACKGROUND_MINUTES_MIN } from "../../src/contracts/limits";
import { fixtureDir } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { connectPage, freePort, watchIpc, type Cdp, type IpcLog } from "./cdp";
import { appEnv, descendants, findInstalledApp, HISTORY_VIEW, HOOK_LIMIT_MS, PROBE_TIMEOUT_MS, processRecords, readAppFolder, SETTLED, spawnOwned, startInstalledApp, WAIT_MS, waitExit, type AppEnv, type InstalledApp, type OwnedProcess, type ProcessRecord } from "./installed-app";
import type { Poller } from "./process-poller";
import { withProbe } from "./probe-window";
import { appCopy } from "./stash-app";
import { close, ControlType, find, invoke, MAX_CALL_MS, MAX_WAIT_MS, setValue, type Element } from "./uia";

export const js = (value: unknown) => JSON.stringify(value);
export const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
// An open, its reads, or a user action with its review.
export const ACTION_WAIT_MS = 30_000;
// One interval at the minimum, plus the gate reads, one fetch, and the 003 5-minute fetch limit is not reached by the local remotes.
export const ATTEMPT_MS = BACKGROUND_MINUTES_MIN * 60_000 + 2 * 60_000;
// The start: 6 UIA steps and the CDP connect. The end: the Job end and the process audit.
export const START_MS = 8 * STEP_MS + ACTION_WAIT_MS + PROBE_TIMEOUT_MS;
export const END_MS = HOOK_LIMIT_MS;
export const OPEN_FOLDER = "Open folder… (Ctrl+O)";

// ---- plan.md "Texts" (Status line), word for word ----

export const LINE = {
  running: (remote: string) => `Fetching ${remote} in the background…`,
  stopped: "Background fetch stopped for another Git action.",
  trust: "Background fetch skipped. This repository needs a trust approval. Select Fetch to approve.",
  helper: (value: string) => `Background fetch skipped. The credential helper ${value} can open a sign-in window.`,
  sshProgram: (remote: string) => `Background fetch skipped ${remote}. A custom SSH program can ask for input.`,
  putty: (remote: string) => `Background fetch skipped ${remote}. PuTTY can ask for a key passphrase.`,
  offline: "Background fetch paused. Windows reports no internet connection.",
};

// ---- Gate (the 015 app-copy form of stash-packaged.test.ts) ----

export interface Gate {
  installed: InstalledApp | null;
  reason: string | null;
}

export function appGate(task: string): Gate {
  if (process.platform !== "win32") return { installed: null, reason: "the app copy exists only on Windows" };
  const missing = process.env.ARBARETO_APP_DIR ? null : "missing capability app-folder: set ARBARETO_APP_DIR to the copied app folder (012 research.md R7 T041)";
  const discovery = missing === null ? findInstalledApp(readAppFolder) : { skip: missing };
  const installed = "app" in discovery ? appCopy(discovery.app) : null;
  if (installed !== null) console.log(`APP ${task}: exe=${installed.exe} sha256=${installed.sha256}`);
  const others = installed === null ? [] : processRecords().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
  const reason =
    installed === null ? (discovery as { skip: string }).skip : GIT === null ? "Git executable absent" : others.length > 0 ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}` : null;
  if (reason !== null) console.log(`SKIP ${task} app: ${reason}`);
  return { installed, reason };
}

// ---- Profile and environment ----

// src-tauri/src/settings.rs: `<root>/config/settings.json`. Data-model §1 keys `backgroundFetch`, `backgroundFetchMinutes`, `backgroundFetchRemotes`; data-model §10 `sshClient` and `plinkPath`.
export function writeSettings(profileRoot: string, values: Record<string, unknown>): void {
  const file = join(profileRoot, "config", "settings.json");
  const settings = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : {};
  mkdirSync(join(profileRoot, "config"), { recursive: true });
  writeFileSync(file, JSON.stringify({ ...settings, ...values }));
}

export const backgroundOn = (remotes: "default" | "all" = "default") => ({ backgroundFetch: true, backgroundFetchMinutes: BACKGROUND_MINUTES_MIN, backgroundFetchRemotes: remotes });

// Inherited values that select a program or an agent, or that set a value of the `background` policy. The app gets none of them.
const SCRUBBED = ["GIT_ASKPASS", "SSH_ASKPASS", "SSH_ASKPASS_REQUIRE", "GCM_INTERACTIVE", "GIT_SSH", "GIT_SSH_COMMAND", "GIT_SSH_VARIANT", "GIT_PROXY_COMMAND", "SSH_AUTH_SOCK", "DISPLAY"];

// A marker program in `GIT_ASKPASS` and `SSH_ASKPASS`. Git for Windows and its OpenSSH start a `#!/bin/sh` script. A prompt writes one line to `marker`.
export function promptMarker(env: AppEnv, dir: string): string {
  mkdirSync(dir, { recursive: true });
  const marker = join(dir, "prompt-marker");
  const script = join(dir, "askpass.sh");
  writeFileSync(script, `#!/bin/sh\necho "$0 $*" >> '${marker.replaceAll("\\", "/")}'\nexit 1\n`);
  for (const key of Object.keys(env.env)) if (SCRUBBED.includes(key.toUpperCase())) delete env.env[key];
  env.env.GIT_ASKPASS = script;
  env.env.SSH_ASKPASS = script;
  return marker;
}

// The owned global configuration of `appEnv`, with extra lines after the fixture identity.
export function appendGlobal(env: AppEnv, text: string): void {
  writeFileSync(env.set.GIT_CONFIG_GLOBAL, readFileSync(env.set.GIT_CONFIG_GLOBAL, "utf8") + text);
}

// Git Credential Manager of the Git installation under test: `<prefix>/bin` beside the exec path `<prefix>/libexec/git-core`. Null: the capability `gcm` is absent.
export function gcmPath(git: string): string | null {
  const proc = Bun.spawnSync([git, "--exec-path"], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  if (proc.exitCode !== 0) return null;
  const exe = resolve(proc.stdout.toString().trim(), "..", "..", "bin", "git-credential-manager.exe");
  return existsSync(exe) ? exe : null;
}

// ---- Page taps ----

// Feature 027 contract Δ1: the shell emits `background-fetch` to the main window. The tap listens as @tauri-apps/api `listen` does (tauri 2.13.0 `plugin:event|listen`, target `Any`).
// It also records each change of the background line (BackgroundFetchStatus.tsx `data-slot=background-line`) and each renderer long task.
const TAP = `(async () => {
  if (window.__af027) return true;
  const af = { events: [], lines: [], long: [] };
  window.__af027 = af;
  const I = window.__TAURI_INTERNALS__;
  await I.invoke('plugin:event|listen', { event: 'background-fetch', target: { kind: 'Any' }, handler: I.transformCallback((e) => af.events.push({ t: performance.now(), wall: Date.now(), payload: e.payload })) });
  new PerformanceObserver((list) => { for (const e of list.getEntries()) af.long.push({ start: e.startTime, duration: e.duration }); }).observe({ type: 'longtask' });
  const line = () => { const s = document.querySelector('[data-slot=background-line] [role=status]'); return s === null ? null : { text: s.textContent.trim(), outcome: s.getAttribute('data-outcome') }; };
  let last = JSON.stringify(line());
  new MutationObserver(() => { const v = line(); const k = JSON.stringify(v); if (k !== last) { last = k; af.lines.push({ t: performance.now(), line: v }); } }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-outcome'] });
  return true;
})()`;

// Data-model §4.
export type BackgroundEvent = {
  repositoryId: string;
  at: string;
  outcome: "running" | "fetched" | "failed" | "stopped" | "skipped" | "paused";
  remote?: string;
  changed?: number;
  exitCode?: number;
  reason?: string;
  value?: string;
  failures?: { remote: string; exitCode?: number; output: string }[];
  skipped?: { remote: string; reason: string; value?: string }[];
};
export type Tapped = { t: number; wall: number; payload: BackgroundEvent };
export type LineChange = { t: number; line: { text: string; outcome: string | null } | null };

export const tapped = (c: Cdp) => c.evaluate<Tapped[]>("window.__af027.events");
export const lineChanges = (c: Cdp) => c.evaluate<LineChange[]>("window.__af027.lines");
export const longTasks = (c: Cdp) => c.evaluate<{ start: number; duration: number }[]>("window.__af027.long");
export const LINE_NOW = `(() => { const s = document.querySelector('[data-slot=background-line] [role=status]'); return s === null ? null : { text: s.textContent.trim(), outcome: s.getAttribute('data-outcome') }; })()`;

export async function until<T>(c: Cdp, what: string, expression: string, done: (value: T) => boolean, ms = MAX_WAIT_MS): Promise<T> {
  const value = await c.poll<T>(expression, done, ms);
  if (!done(value)) throw new Error(`${what} did not happen within ${ms} ms: ${js(value)}`);
  return value;
}

// The first tapped event at index `from` or later that `done` accepts.
const EVENT_POLL_MS = 250;
export async function waitEvent(c: Cdp, what: string, from: number, done: (e: BackgroundEvent) => boolean, ms = ATTEMPT_MS): Promise<Tapped & { index: number }> {
  for (const end = performance.now() + ms; ; await Bun.sleep(EVENT_POLL_MS)) {
    const list = await tapped(c);
    const index = list.findIndex((e, i) => i >= from && done(e.payload));
    if (index !== -1) {
      console.log(`EVENT ${what}: ${js(list[index]!.payload)}`);
      return { ...list[index]!, index };
    }
    if (performance.now() >= end) throw new Error(`${what}: no matching background event within ${ms} ms: ${js(list.slice(from).map((e) => e.payload))}`);
  }
}
// The end of an attempt: the first event other than `running`.
export const isEnd = (e: BackgroundEvent) => e.outcome !== "running";

// ---- Renderer requests through the page bridge form (contract §1 "Renderer request body") ----

const snake = (operation: string) => operation.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);

// One request with the session of the page. Contract §2: `currentSession` first.
export function appRequest<R>(c: Cdp, operation: string, payload: object, target: object = {}): Promise<{ state: string; code?: string; result?: R }> {
  return c.evaluate(`(async () => {
    const I = window.__TAURI_INTERNALS__;
    const enc = new TextEncoder();
    const send = (command, operation, envelope) => I.invoke(command, enc.encode(JSON.stringify({ version: 1, ...envelope, requestId: crypto.randomUUID(), operation })));
    const session = await send('current_session', 'currentSession', { payload: {} });
    return send(${js(snake(operation))}, ${js(operation)}, { sessionId: session.result.sessionId, ...${js(target)}, payload: ${js(payload)} });
  })()`);
}

// Feature 018 data-model §1 `CommandRecord`. `startedAt` is `Date.now()` of the service (src/git-service/command-log.ts).
export type CommandRecord = { sequence: number; startedAt: number; arguments: string[]; policy: string; end: string; exitCode: number | null; durationMs: number | null; repository: string | null };
// `networkFacts`: the time of the last network facts request of the background gate.
type LogRead = { records: CommandRecord[]; networkFacts?: { startedAt: number; durationMs: number } };
export async function readLog(c: Cdp): Promise<LogRead> {
  const reply = await appRequest<LogRead>(c, "readCommandLog", { after: 0 });
  if (reply.state !== "succeeded") throw new Error(`readCommandLog: ${js(reply)}`);
  return { ...reply.result!, records: reply.result!.records.toSorted((a, b) => a.sequence - b.sequence) };
}
export const commandLog = async (c: Cdp): Promise<CommandRecord[]> => (await readLog(c)).records;

// ---- Command lines (CommandLineToArgvW) and the Git subcommand ----

const { ptr: P, i32, u32, i64 } = FFIType;
const open = () => ({
  user32: dlopen("user32.dll", {
    EnumWindows: { args: [P, i64], returns: i32 },
    GetWindowThreadProcessId: { args: [P, P], returns: u32 },
    IsWindowVisible: { args: [P], returns: i32 },
    IsIconic: { args: [P], returns: i32 },
    ShowWindowAsync: { args: [P, i32], returns: i32 },
    GetWindowLongPtrW: { args: [P, i32], returns: i64 },
  }).symbols,
  shell32: dlopen("shell32.dll", { CommandLineToArgvW: { args: [P, P], returns: P } }).symbols,
  kernel32: dlopen("kernel32.dll", { LocalFree: { args: [P], returns: P }, lstrlenW: { args: [P], returns: i32 } }).symbols,
});
let dlls: ReturnType<typeof open> | undefined;
// The DLLs exist only on Windows, so the import of this file must not open them.
const win = () => (dlls ??= open());

export function argvOf(commandLine: string): string[] {
  const text = new Uint8Array(Buffer.from(`${commandLine}\0`, "utf16le"));
  const count = new Int32Array(1);
  const argv = win().shell32.CommandLineToArgvW(ptr(text), ptr(count));
  if (argv === null || argv === 0) throw new Error(`CommandLineToArgvW refused ${js(commandLine)}`);
  try {
    return Array.from({ length: count[0]! }, (_, i) => {
      const item = read.ptr(argv, i * 8) as Pointer;
      return Buffer.from(toArrayBuffer(item, 0, win().kernel32.lstrlenW(item) * 2)).toString("utf16le");
    });
  } finally {
    win().kernel32.LocalFree(argv);
  }
}

// git(1) "SYNOPSIS": global options come before the command; `-c` and `-C` take the next argument.
export function subcommandOf(argv: readonly string[]): string | null {
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "-c" || a === "-C") i++;
    else if (!a.startsWith("-")) return a;
  }
  return null;
}
// Contract Δ5: only the background argv carries `-c credential.interactive=never` before `fetch`.
export const backgroundFetchArgv = (argv: readonly string[]) => subcommandOf(argv) === "fetch" && argv.some((a, i) => a === "credential.interactive=never" && argv[i - 1] === "-c");
export const recordArgv = (r: ProcessRecord) => (r.commandLine === null ? [] : argvOf(r.commandLine));

// A process of the app tree. `base` holds the records before the samples, so a short Git process still finds its service parent.
export const inTree = (rootPid: number, base: ProcessRecord[], more: ProcessRecord[], r: ProcessRecord) => descendants(rootPid, [...base, ...more]).some((d) => d.pid === r.pid && d.created === r.created);

// The processes of `poller` that the owned Job held when the test read their sample. A sample holds no ancestor chain of other images, so the Job is the tree oracle.
// shortcut: a process that ends before the read is missed, so the list is a lower bound; a Job completion port would give every member.
export function jobMembers(poller: Poller, app: OwnedProcess): { stop(): ProcessRecord[]; seen(): number } {
  const found: ProcessRecord[] = [];
  const all: ProcessRecord[] = [];
  let read = 0;
  const same = (a: ProcessRecord, b: ProcessRecord) => a.pid === b.pid && a.created === b.created;
  const check = () => {
    const samples = poller.samples();
    for (; read < samples.length; read++) {
      for (const r of samples[read]!.records) {
        if (all.some((a) => same(a, r))) continue;
        all.push(r);
        if (app.holds(r.pid)) found.push(r);
      }
    }
  };
  const timer = setInterval(check, 10);
  return {
    stop() {
      clearInterval(timer);
      check();
      return found;
    },
    seen: () => all.length,
  };
}

// ---- Top-level windows (EnumWindows, GetWindowThreadProcessId, IsWindowVisible) ----

// `tool`: WS_EX_TOOLWINDOW (winuser.h 0x80) in GWL_EXSTYLE. tao gives its hidden-purpose "Tao Thread Event Target" window this style.
export type TopWindow = { hwnd: string; pid: number; visible: boolean; tool: boolean };
const GWL_EXSTYLE = -20;
const WS_EX_TOOLWINDOW = 0x80n;
export function topWindows(): TopWindow[] {
  const { user32 } = win();
  const found: TopWindow[] = [];
  const pid = new Uint32Array(1);
  const callback = new JSCallback(
    (hwnd: Pointer) => {
      user32.GetWindowThreadProcessId(hwnd, ptr(pid));
      found.push({ hwnd: String(hwnd), pid: pid[0]!, visible: user32.IsWindowVisible(hwnd) !== 0, tool: (BigInt(user32.GetWindowLongPtrW(hwnd, GWL_EXSTYLE)) & WS_EX_TOOLWINDOW) !== 0n });
      return 1;
    },
    { args: [P, i64], returns: i32 },
  );
  try {
    if (user32.EnumWindows(callback.ptr, 0n) === 0) throw new Error("EnumWindows failed");
  } finally {
    callback.close();
  }
  return found;
}

// winuser.h `ShowWindow` commands. ShowWindowAsync posts the command, so a window of another process gets no cross-thread wait.
export const SW_MINIMIZE = 6;
export const SW_RESTORE = 9;
export function showWindow(hwnd: string, command: number): void {
  if (win().user32.ShowWindowAsync(Number(hwnd) as unknown as Pointer, command) === 0) throw new Error(`ShowWindowAsync(${hwnd}, ${command}) failed`);
}
// The OS window state that src-tauri/src/network.rs `window` reads: IsWindowVisible and IsIconic.
export function windowState(hwnd: string): { visible: boolean; minimized: boolean } {
  const h = Number(hwnd) as unknown as Pointer;
  return { visible: win().user32.IsWindowVisible(h) !== 0, minimized: win().user32.IsIconic(h) !== 0 };
}

const WINDOW_POLL_MS = 100;
// New visible top-level windows of the processes that `owned` accepts, from the call to `stop`. The windows of the start stay out.
export function watchWindows(owned: (pid: number) => boolean): { stop(): TopWindow[] } {
  const before = new Set(topWindows().map((w) => w.hwnd));
  const seen = new Map<string, TopWindow>();
  const poll = () => {
    for (const w of topWindows()) if (w.visible && !before.has(w.hwnd) && owned(w.pid)) seen.set(w.hwnd, w);
  };
  const timer = setInterval(poll, WINDOW_POLL_MS);
  return {
    stop() {
      clearInterval(timer);
      poll();
      return [...seen.values()];
    },
  };
}

// The control of the window check: an owned WPF window off screen must show up in the enumeration of its process.
const PROBE_TITLE = "T027 window probe";
const PROBE = `
Add-Type -AssemblyName PresentationFramework
$w = New-Object Windows.Window
$w.Title = '${PROBE_TITLE}'
$w.ShowActivated = $false
$w.ShowInTaskbar = $false
$w.WindowStartupLocation = 'Manual'
$w.Left = -20000
$w.Top = -20000
$w.Width = 200
$w.Height = 100
$w.Show()
[Windows.Threading.Dispatcher]::Run()
`;
export async function windowCheckControl(task: string): Promise<void> {
  await withProbe(PROBE, async (probe) => {
    const watch = watchWindows((pid) => pid === probe.pid);
    let found: TopWindow[] = [];
    for (const end = performance.now() + PROBE_TIMEOUT_MS; found.length === 0 && performance.now() < end; await Bun.sleep(WINDOW_POLL_MS)) found = topWindows().filter((w) => w.pid === probe.pid && w.visible);
    const fresh = watch.stop();
    console.log(`OBSERVATION ${task}: window check control: probe PID ${probe.pid}, visible windows ${found.length}, new windows seen by the watch ${fresh.length}`);
    if (found.length === 0 || fresh.length === 0) throw new Error("the window enumeration did not see the probe window");
  });
}

// ---- Network profile ----

// Microsoft Learn `NetworkInformation.GetInternetConnectionProfile`. Windows PowerShell 5.1 loads WinRT types; PowerShell 7 does not.
const PROFILE_SCRIPT = `[void][Windows.Networking.Connectivity.NetworkInformation,Windows.Networking.Connectivity,ContentType=WindowsRuntime]; if ($null -eq [Windows.Networking.Connectivity.NetworkInformation]::GetInternetConnectionProfile()) { 'null' } else { 'profile' }`;
export function connectionProfile(): "null" | "profile" {
  const powershell = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const proc = Bun.spawnSync([powershell, "-NoProfile", "-NonInteractive", "-Command", PROFILE_SCRIPT], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: PROBE_TIMEOUT_MS });
  const out = proc.stdout.toString().trim();
  if (proc.exitCode !== 0 || (out !== "null" && out !== "profile")) throw new Error(`the profile read exited ${proc.exitCode}: ${JSON.stringify(out)} ${proc.stderr.toString()}`);
  return out;
}

// ---- App sessions ----

export interface Session {
  app: OwnedProcess;
  c: Cdp;
  ipc: IpcLog;
  env: AppEnv;
  marker: string;
  label: string;
}

export interface StartOptions {
  // Data-model §1 and §10 values for the settings file before the start.
  settings?: Record<string, unknown>;
  // Changes of the environment or the owned global file before the start.
  prepare?: (env: AppEnv, dir: string) => void;
  // A second instance next to a running one. `startInstalledApp` refuses it, so the start uses `spawnOwned` with the same app-copy file.
  second?: boolean;
}

async function use<T>(element: Promise<Element>, body: (element: Element) => T): Promise<T> {
  const found = await element;
  try {
    return body(found);
  } finally {
    found.release();
  }
}
export const uia = <T>(pid: number, name: string, type: number | undefined, body: (element: Element) => T) => use(find(pid, name, MAX_WAIT_MS, type), body);

// Registers the end of every owned app and socket. Call it once in the `describe` body, before `useFixtureRoot`.
export function useApps(task: string) {
  const owned = new Set<OwnedProcess>();
  const sockets = new Set<Cdp>();
  const stopAll = async () => {
    for (const c of sockets) c.close();
    sockets.clear();
    for (const app of owned) {
      owned.delete(app);
      app.stop();
      if ((await waitExit(app)) === null) throw new Error(`the app PID ${app.pid} did not exit within ${WAIT_MS} ms of the end`);
    }
  };
  afterEach(stopAll, END_MS);
  afterAll(async () => {
    await stopAll();
    close();
  }, END_MS);

  let starts = 0;
  async function start(installed: InstalledApp, label: string, folder: string, options: StartOptions = {}): Promise<Session> {
    const dir = fixtureDir(`${label}-${++starts}-app`);
    const env = appEnv(dir, false);
    const marker = promptMarker(env, join(dir, "prompt"));
    options.prepare?.(env, dir);
    if (options.settings !== undefined) writeSettings(env.set.ARBARETO_PROFILE_ROOT, options.settings);
    const port = freePort();
    env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    const app = options.second ? spawnOwned([installed.exe], env.set.ARBARETO_PROFILE_ROOT, env.env) : startInstalledApp(installed, env);
    owned.add(app);
    console.log(`STARTED ${task}: ${app.pid} ${label} port=${port} profile=${env.set.ARBARETO_PROFILE_ROOT}`);
    await uia(app.pid, "Select Git", ControlType.Button, invoke);
    const c = await connectPage(port, MAX_WAIT_MS);
    sockets.add(c);
    await c.evaluate(TAP);
    const ipc = await watchIpc(c);
    await uia(app.pid, "Use this Git", undefined, invoke);
    const s = { app, c, ipc, env, marker, label };
    await openFolder(task, s, folder);
    return s;
  }
  async function end(s: Session): Promise<void> {
    s.c.close();
    sockets.delete(s.c);
    s.app.stop();
    owned.delete(s.app);
    if ((await waitExit(s.app)) === null) throw new Error(`the app PID ${s.app.pid} did not exit within ${WAIT_MS} ms of the end`);
  }
  return { start, end };
}

// Opens `folder` (a fixture repository) and waits for the History view and a complete status read.
export async function openFolder(task: string, s: Pick<Session, "app" | "c">, folder: string): Promise<void> {
  await uia(s.app.pid, OPEN_FOLDER, undefined, invoke);
  await uia(s.app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, folder));
  await uia(s.app.pid, "Select Folder", ControlType.Button, invoke);
  try {
    await until<string | null>(s.c, "the open repository", `document.querySelector('button[aria-keyshortcuts="Control+R"]')?.getAttribute('aria-label') ?? null`, (v) => v !== null && v.startsWith(`${basename(folder)}, `), ACTION_WAIT_MS);
  } catch (error) {
    for (const r of descendants(s.app.pid)) console.log(`CHILD ${task}: ${r.pid} ${r.name} ${js(r.commandLine?.slice(0, 400) ?? null)}`);
    throw error;
  }
  if (await s.c.evaluate<boolean>(`document.querySelector('[data-view="history"]')?.hidden !== false`)) await uia(s.app.pid, HISTORY_VIEW, ControlType.Button, invoke);
  await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
  console.log(`OBSERVATION ${task}: opened ${folder}; document.hasFocus() ${await s.c.evaluate<boolean>("document.hasFocus()")}`);
}

// The marker lines of the prompt program, or [] when no program asked.
export const prompts = (marker: string): string[] => (existsSync(marker) ? readFileSync(marker, "utf8").split("\n").filter((l) => l !== "") : []);
