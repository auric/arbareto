// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 T046: the History revert budgets B1 to B8 (plan.md "Budgets", spec SC-010, FR-048) in the packaged app-folder copy (`ARBARETO_APP_DIR`, research.md R7 T041). `Local: Windows`, `Local: package`.
// The method is the 008 method (008 research.md R12, tests/windows/revert-perf.test.ts): one warm-up run, then the median of RUNS counted runs, then one probe run for the 001 SC-005 input targets.
// The budgets were fixed on 2026-11-26, before any measurement (tasks.md T043). A miss is a product finding, not a reason to change a budget.
// Page timing: the time from the `timeStamp` of the key event to the first animation frame whose page holds the result. It leaves out the OS input path and the compositor.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the pointer.

import { afterAll, describe, expect, test } from "bun:test";
import { closeSync, mkdirSync, openSync, writeFileSync, writeSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { connectPage, freePort, MOD, watchIpc, type Cdp, type IpcCall, type IpcLog, type IpcTiming } from "./cdp";
import { appEnv, descendants, findInstalledApp, HISTORY_VIEW, PROBE_TIMEOUT_MS, processRecords, readAppFolder, SETTLED, startInstalledApp, WAIT_MS, waitExit, type OwnedProcess } from "./installed-app";
import { close, ControlType, find, invoke, MAX_CALL_MS, MAX_WAIT_MS, setValue, type Element } from "./uia";

// tests/windows/measure-ram-split.ps1 gives the total of scripts/windows/measure-ram.ps1 -Json and the bytes of each process kind.
const SAMPLER = printOrigin("./measure-ram-split.ps1", import.meta.dir);
for (const helper of ["./cdp.ts", "./installed-app.ts", "./uia.ts"]) printOrigin(helper, import.meta.dir);
for (const source of ["../../src/frontend/history/CommitChanges.tsx", "../../src/frontend/history/history-revert-text.ts"]) printOrigin(source, import.meta.dir);

const TASK = "T046";
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const caseTimeout = (steps: number, extraMs = 0) => steps * STEP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS + extraMs;
// "Warm, median of 10 runs" (008 research.md R12): one warm-up run, then the counted runs.
const RUNS = 10;
const STEP_LIMIT_MS = 60_000;
const IDLE_POLL_MS = 10;
const OPEN_WAIT_MS = 120_000;
const SAMPLE_MS = 250;
// The 008 memory method: the baseline and the retained value are medians of 5 s windows; the retained window ends 30 s after the run end.
const RETAIN_MS = 30_000;
const WINDOW_MS = 5_000;
const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
// The Event Timing API reports no entry below its 16 ms minimum `durationThreshold`, so such an input counts as 16 ms.
const EVENT_THRESHOLD_MS = 16;
// The 001 probe interval during a workload (001 plan.md "Responsiveness metrics").
const PROBE_INTERVAL_MS = 100;
// A bound of the test step, not a budget. It lies above B4 at the limit.
const LIMIT_RUN_MS = 15 * 60_000;

// ---- Budgets (plan.md "Budgets", fixed 2026-11-26) ----

const B1_BUSY_MS = 100;
const B2_CONFIRM_1_MS = 500;
const B2_CONFIRM_1000_MS = 3_000;
const b3Merge = (merged: number) => 500 + 80 * merged;
// B3 applies only when the run merges files.
const b4Run = (files: number, merged: number) => 2_000 + 28 * files + (merged > 0 ? b3Merge(merged) : 0);
const B5_REFRESH_MS = 1_500;
const B6_STOP_MS = 1_000;
const B6_OUTCOME_MS = 5_000;
const B7_PEAK_BYTES = 320 * MIB;
const B7_RETAINED_BYTES = 32 * MIB;
// 008 research.md Decision A: the first revert after the app start (run 0) has its own bound. The values are those of 008 revert-perf.test.ts `LIMIT_FIRST_PEAK_BYTES` and `LIMIT_FIRST_RETAINED_BYTES` (008 research.md R15 T089).
const B7_FIRST_PEAK_BYTES = 400 * MIB;
const B7_FIRST_RETAINED_BYTES = 164 * MIB;
const B8_MS = 30_000;
const B8_SERVICE_BYTES = 64 * MIB;
// 001 SC-005: the input targets during every review and run (spec FR-048).
const INPUT_P95_MS = 100;
const INPUT_MAX_MS = 500;
// src/contracts/limits.ts `MULTI_FILE_ACTION_FILES`.
const LIMIT_FILES = 10_000;

// ---- App texts ----

const OPEN_FOLDER = "Open folder… (Ctrl+O)";
const NO_UNDO = "You cannot undo this.";
const UNAVAILABLE = " is unavailable.";
// src/frontend/changes/revert-text.ts `REVERT_CHECKING` and `REVERT_RECONCILING`.
const CHECKING = "Checking ";
const RECONCILING = "Checking the result…";
// src/frontend/history/HistoryFilter.tsx `FILTER_LABEL`: the probe field. It searches on Enter only.
const PROBE_FIELD = "Filter commit messages";
// src/frontend/history/HistoryView.tsx `WORKING_ROW` and `INDEX_ROW`.
const WORKING_ROW = "working-directory";
const INDEX_ROW = "index";
const SERVICE_EXE = "arbareto-git.exe";
const short = (oid: string) => oid.slice(0, 12);

// ---- CDP keys (as tests/windows/revert-perf.test.ts) ----

const KEYS: Record<string, { key: string; code: string; vk: number; text?: string }> = {
  Enter: { key: "Enter", code: "Enter", vk: 0x0d, text: "\r" },
  Home: { key: "Home", code: "Home", vk: 0x24 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", vk: 0x28 },
  F5: { key: "F5", code: "F5", vk: 0x74 },
  r: { key: "r", code: "KeyR", vk: 0x52, text: "r" },
  s: { key: "s", code: "KeyS", vk: 0x53, text: "s" },
  x: { key: "x", code: "KeyX", vk: 0x58, text: "x" },
};
const SHIFT = { key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 0x10 };
async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  const k = KEYS[name];
  if (k === undefined) throw new Error(`no key ${JSON.stringify(name)}`);
  const shift = (modifiers & MOD.Shift) !== 0;
  const typed = k.text !== undefined && modifiers === 0;
  if (shift) await c.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...SHIFT, modifiers });
  await c.send("Input.dispatchKeyEvent", { type: typed ? "keyDown" : "rawKeyDown", key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, modifiers, ...(typed ? { text: k.text, unmodifiedText: k.text } : {}) });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, modifiers });
  if (shift) await c.send("Input.dispatchKeyEvent", { type: "keyUp", ...SHIFT, modifiers: 0 });
}
// Shift held, then `n` Shift+Down presses: plan.md D10 range marks from the selected row.
async function shiftDown(c: Cdp, n: number): Promise<void> {
  await c.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...SHIFT, modifiers: MOD.Shift });
  for (let i = 0; i < n; i++) {
    await c.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 0x28, modifiers: MOD.Shift });
    await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 0x28, modifiers: MOD.Shift });
  }
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", ...SHIFT, modifiers: 0 });
}

const js = (value: unknown) => JSON.stringify(value);
const FACTS = `(() => {
  const text = (e) => (e?.textContent ?? '').trim().slice(0, 300);
  const a = document.activeElement;
  return { active: a === null ? null : (a.getAttribute('aria-label') ?? a.tagName + ' ' + text(a).slice(0, 60)), footer: text(document.querySelector('[data-slot=status-region] footer')), dialogs: [...document.querySelectorAll('[role=alertdialog]')].map(text), marked: document.querySelectorAll('[data-section=changedFiles] [role=treeitem][aria-selected=true]').length, working: document.querySelector('[data-history-list] [role=option][data-row-id=working-directory]')?.getAttribute('aria-label') ?? null, rows: [...document.querySelectorAll('[data-history-list] [role=option]')].map((r) => (r.dataset.rowId ?? '').slice(0, 12)) };
})()`;
async function until<T>(c: Cdp, what: string, expression: string, done: (value: T) => boolean, ms = STEP_LIMIT_MS): Promise<T> {
  const value = await c.poll<T>(expression, done, ms);
  if (!done(value)) throw new Error(`${what} did not happen within ${ms} ms: ${js(value)} ${js(await c.evaluate<unknown>(FACTS).catch((e) => String(e)))}`);
  return value;
}
async function focusOn(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} shows`, `!!(${expression})`, (v) => v);
  await c.evaluate(`(${expression}).focus(); true`);
  await until<boolean>(c, `${what} has focus`, `document.activeElement === (${expression})`, (v) => v);
}

// ---- Page timing (the T061 helpers of tests/windows/inspection-perf.test.ts, as revert-perf.test.ts) ----

const PAGE = `(() => {
  if (window.__t046 !== undefined) return true;
  window.__t046Keys = [];
  window.__t046Events = [];
  addEventListener('keydown', (e) => window.__t046Keys.push(e.timeStamp), { capture: true });
  new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.name === 'keydown') window.__t046Events.push({ start: e.startTime, duration: e.duration }); }).observe({ type: 'event', durationThreshold: ${EVENT_THRESHOLD_MS} });
  window.__t046 = {
    arm(checks, limit) {
      const armed = performance.now();
      let start = null;
      const onInput = (e) => { if (start === null) start = e.timeStamp; };
      addEventListener('keydown', onInput, { capture: true });
      const done = checks.map(() => null);
      this.value = null;
      const end = (ok, why) => {
        removeEventListener('keydown', onInput, { capture: true });
        const times = done.map((t) => (t === null || start === null ? null : t - start));
        const valid = ok && start >= armed && times.every((t) => t !== null && t >= 0);
        this.value = { ok: valid, why: valid ? null : why ?? 'the event time lies before arm or after a check', armed, start, times };
      };
      const held = checks.findIndex((check) => check());
      if (held >= 0) { end(false, 'check ' + held + ' held before the event'); return true; }
      const step = () => {
        const now = performance.now();
        if (start !== null) checks.forEach((check, i) => { if (done[i] === null && check()) done[i] = now; });
        if (start !== null && done.every((t) => t !== null)) return end(true);
        if (start !== null && now - start > limit) return end(false, 'a check did not hold within the limit');
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
      return true;
    },
  };
  return true;
})()`;
const step = (name: string) => console.log(`STEP ${name} ${new Date().toISOString()}`);
async function timed(c: Cdp, name: string, checks: string[], act: () => Promise<void>, limit = STEP_LIMIT_MS): Promise<number[]> {
  step(name);
  await c.evaluate(`window.__t046.arm([${checks.map((check) => `() => (${check})`).join(", ")}], ${limit})`);
  await act();
  const r = (await until<{ ok: boolean; why: string | null; start: number | null; times: (number | null)[] } | null>(c, "the timed step", "window.__t046.value", (v) => v !== null, limit + 5_000))!;
  if (!r.ok) throw new Error(`a timed step is not valid: ${js(r)} ${js(await c.evaluate<unknown>(FACTS))}`);
  return r.times as number[];
}
const median = (xs: number[]) => {
  const s = xs.toSorted((a, b) => a - b);
  return s.length % 2 === 1 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
// 001 plan.md "Responsiveness metrics": the nearest-rank p95.
const p95 = (xs: number[]) => xs.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(0.95 * xs.length) - 1)]!;
function record(what: string, runs: number[], budget?: number): number {
  if (runs.length === 0) throw new Error(`${what}: no counted run`);
  const m = median(runs);
  console.log(`OBSERVATION ${TASK}: ${what}: ${runs.length} counted runs ${js(runs.map((x) => Math.round(x * 10) / 10))} ms, median ${m.toFixed(1)} ms${budget === undefined ? "" : `, budget ${budget} ms`}`);
  return m;
}

// ---- 001 SC-005 inputs (W3C Event Timing) ----

async function closeWindow(c: Cdp, label: string): Promise<{ p95: number; max: number }> {
  await c.evaluate("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => done(true), 50))))");
  const { keys, events } = await c.evaluate<{ keys: number[]; events: { start: number; duration: number }[] }>("({ keys: window.__t046Keys, events: window.__t046Events })");
  const durations = keys.map((k) => events.find((e) => e.start === k)?.duration ?? EVENT_THRESHOLD_MS);
  if (durations.length === 0) throw new Error(`${label}: no probe input`);
  const r = { p95: p95(durations), max: Math.max(...durations) };
  console.log(`OBSERVATION ${TASK}: SC-005 ${label}: ${durations.length} inputs, p95 ${r.p95} ms, max ${r.max} ms`);
  return r;
}
// `trigger` starts the review or the run. Then a probe key goes to the History filter field every 100 ms until `finish` resolves.
async function probing(c: Cdp, label: string, trigger: () => Promise<void>, finish: () => Promise<unknown>): Promise<{ p95: number; max: number }> {
  await c.evaluate("(window.__t046Keys = [], window.__t046Events = [], true)");
  await trigger();
  let finished = false;
  const running = finish();
  running.then(
    () => void (finished = true),
    () => void (finished = true),
  );
  const field = `document.querySelector('input[aria-label=${js(PROBE_FIELD)}]')`;
  while (!finished) {
    if (!(await c.evaluate<boolean>(`document.activeElement === ${field} || !!document.querySelector('[role=alertdialog]')`))) await c.evaluate(`${field}?.focus(); true`);
    await press(c, "x");
    await Bun.sleep(PROBE_INTERVAL_MS);
  }
  await running;
  return closeWindow(c, label);
}

// ---- Memory (the 008 T048 method: scripts/windows/measure-ram.ps1 -Json through measure-ram-split.ps1) ----

type Sample = { timeMs: number; totalPrivateBytes: number };
interface Sampler {
  samples: Sample[];
  stop(): Promise<void>;
}
function startSampler(rootPid: number): Sampler {
  const ps = join(process.env.SystemRoot!, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const proc = Bun.spawn([ps, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SAMPLER, "-RootPid", String(rootPid), "-IntervalMs", String(SAMPLE_MS)], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const samples: Sample[] = [];
  const reading = (async () => {
    const decoder = new TextDecoder();
    let rest = "";
    for await (const chunk of proc.stdout) {
      rest += decoder.decode(chunk, { stream: true });
      for (let i = rest.indexOf("\n"); i >= 0; i = rest.indexOf("\n")) {
        const line = rest.slice(0, i).trim();
        rest = rest.slice(i + 1);
        if (line !== "") samples.push(JSON.parse(line) as Sample);
      }
    }
  })();
  return {
    samples,
    async stop() {
      proc.kill();
      await proc.exited;
      await reading;
    },
  };
}
async function sampleAfter(s: Sampler, timeMs: number): Promise<Sample> {
  for (const end = Date.now() + STEP_LIMIT_MS; Date.now() < end; await Bun.sleep(SAMPLE_MS / 2)) {
    const found = s.samples.find((x) => x.timeMs > timeMs);
    if (found !== undefined) return found;
  }
  throw new Error(`no memory sample after ${timeMs} within ${STEP_LIMIT_MS} ms`);
}
function windowTotals(samples: Sample[], endMs: number, what: string): number[] {
  if (!samples.some((x) => x.timeMs <= endMs - WINDOW_MS)) throw new Error(`less than ${WINDOW_MS} ms of memory samples before ${what} at ${endMs}`);
  return samples.filter((x) => x.timeMs > endMs - WINDOW_MS && x.timeMs <= endMs).map((x) => x.totalPrivateBytes);
}
// Growth: the peak up to the first sample after `to`, minus the median of the 5 s window before `from`. Retained: the median of the 5 s window RETAIN_MS after `to`, minus that baseline.
async function growth(s: Sampler, from: number, to: number): Promise<{ growth: number; retained: number }> {
  const after = await sampleAfter(s, to);
  const before = s.samples.filter((x) => x.timeMs <= from).at(-1);
  if (before === undefined) throw new Error("no memory sample before the run");
  const peak = s.samples.filter((x) => x.timeMs > from && x.timeMs <= after.timeMs).reduce((a, b) => (b.totalPrivateBytes > a.totalPrivateBytes ? b : a));
  const later = await sampleAfter(s, to + RETAIN_MS);
  const base = median(windowTotals(s.samples, before.timeMs, "the run start"));
  return { growth: peak.totalPrivateBytes - base, retained: median(windowTotals(s.samples, later.timeMs, "the retained point")) - base };
}
async function fullWindow(s: Sampler): Promise<void> {
  const first = await sampleAfter(s, 0);
  await sampleAfter(s, first.timeMs + WINDOW_MS);
}
const mib = (n: number) => (n / MIB).toFixed(1);

type RunReply = { state: string; code?: string; result?: { counts?: Record<string, number>; files?: { outcome: string; code?: string; reason?: string }[] } };

describe.skipIf(process.platform !== "win32")("T046 packaged History revert budgets", () => {
  const owned = new Set<OwnedProcess>();
  const sockets = new Set<Cdp>();
  afterAll(() => {
    for (const c of sockets) c.close();
    for (const app of owned) app.stop();
    close();
  });
  useFixtureRoot();
  console.log(`OBSERVATION ${TASK}: the fixtures go below ${FIXTURE_ROOT}`);

  // The installed 0.1.5 package does not hold feature 012, so the cases run only on an app-folder copy (tasks.md T049).
  const appDir = process.env.ARBARETO_APP_DIR ? null : "missing capability app-folder: set ARBARETO_APP_DIR to the copied app folder (research.md R7 T041)";
  const discovery = appDir === null ? findInstalledApp(readAppFolder) : { skip: appDir };
  const installed = "app" in discovery ? discovery.app : null;
  const others = installed === null ? [] : processRecords().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
  const reason = installed === null ? (discovery as { skip: string }).skip : GIT === null ? "Git executable absent" : others.length > 0 ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}` : null;
  if (reason !== null) console.log(`SKIP ${TASK} app: ${reason}`);

  const g = (repo: string, args: string[], env: Record<string, string> = {}) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, { env }).toString("utf8");
  const rev = (repo: string, name: string) => g(repo, ["rev-parse", "--verify", "--end-of-options", `${name}^{commit}`]).trim();

  // ---- Fixtures ----

  type World = { repo: string; c: string; t: string; paths: { revert: string[]; pick: string[] } };
  const lines = (name: string, edit: (i: number) => boolean) => Array.from({ length: 20 }, (_, i) => `${name} ${edit(i + 1) ? "EDIT" : "line"} ${i + 1}\n`).join("");
  let day = 0;
  function commit(repo: string, files: Record<string, string | Uint8Array>, message: string): string {
    for (const [path, data] of Object.entries(files)) writeFileSync(join(repo, path), data);
    const date = `2026-02-${String(++day % 28 || 28).padStart(2, "0")}T00:00:00+0000`;
    g(repo, ["add", "-A"]);
    g(repo, ["commit", "-q", "--no-verify", "-m", message], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
    return rev(repo, "HEAD");
  }
  // `n` files `a*.txt` that c (main, HEAD) changes at line 5, and `n` files `b*.txt` that t (topic, on p) changes at line 5.
  // With `merged`, a later commit on main changes line 15 of every file, so each review and run merges (B3).
  function build(name: string, n: number, merged: boolean): World {
    const repo = join(fixtureDir(name), "repo");
    mkdirSync(repo, { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) g(repo, ["config", key, value]);
    const built = performance.now();
    const width = String(n - 1).length;
    const revert = Array.from({ length: n }, (_, i) => `a${String(i).padStart(width, "0")}.txt`);
    const pick = revert.map((p) => `b${p.slice(1)}`);
    const all = [...revert, ...pick];
    const p = commit(repo, Object.fromEntries(all.map((f) => [f, lines(f, () => false)])), "p");
    const c = commit(repo, Object.fromEntries(revert.map((f) => [f, lines(f, (i) => i === 5)])), "c");
    g(repo, ["switch", "-q", "-c", "topic", p]);
    const t = commit(repo, Object.fromEntries(pick.map((f) => [f, lines(f, (i) => i === 5)])), "t");
    g(repo, ["switch", "-q", "main"]);
    if (merged) commit(repo, Object.fromEntries(all.map((f) => [f, lines(f, (i) => (f.startsWith("a") && i === 5) || i === 15)])), "later");
    console.log(`OBSERVATION ${TASK}: fixture ${name} with ${n} files per action, merged ${merged}, built in ${((performance.now() - built) / 1000).toFixed(1)} s`);
    return { repo, c, t, paths: { revert, pick } };
  }
  // The external restore before the next run: HEAD, the index, and the working files.
  const restore = (w: World) => void g(w.repo, ["reset", "-q", "--hard", "HEAD"]);

  async function use<T>(element: Promise<Element>, body: (element: Element) => T): Promise<T> {
    const found = await element;
    try {
      return body(found);
    } finally {
      found.release();
    }
  }
  const uia = <T>(pid: number, name: string, type: number | undefined, body: (element: Element) => T) => use(find(pid, name, MAX_WAIT_MS, type), body);

  type Session = { app: OwnedProcess; c: Cdp; ipc: IpcLog };
  let starts = 0;
  async function session(label: string, repo: string, head: string): Promise<Session> {
    if (!isAbsolute(repo) || relative(FIXTURE_ROOT, repo).startsWith("..")) throw new Error(`the repository is outside the fixture root: ${repo}`);
    const top = g(repo, ["rev-parse", "--show-toplevel"]).trim();
    const env = appEnv(fixtureDir(`${label}-${++starts}-app`), false);
    const port = freePort();
    env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    const app = startInstalledApp(installed!, env);
    owned.add(app);
    console.log(`STARTED ${TASK}: ${app.pid} ${label} port=${port}`);
    await uia(app.pid, "Select Git", ControlType.Button, invoke);
    await uia(app.pid, "Use this Git", undefined, invoke);
    const c = await connectPage(port, MAX_WAIT_MS);
    sockets.add(c);
    const ipc = await watchIpc(c);
    // CDP `Network.enable` keeps response bodies in a bounded buffer. A 10,000-file reply outgrows the default (revert-perf.test.ts).
    await c.send("Network.enable", { maxTotalBufferSize: 512 * MIB, maxResourceBufferSize: 256 * MIB });
    await uia(app.pid, OPEN_FOLDER, undefined, invoke);
    await uia(app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, repo));
    await uia(app.pid, "Select Folder", ControlType.Button, invoke);
    try {
      await until<string | null>(c, "the open repository", `document.querySelector('button[aria-keyshortcuts="Control+R"]')?.getAttribute('aria-label') ?? null`, (v) => v === `${basename(top)}, ${top}`, OPEN_WAIT_MS);
    } catch (e) {
      throw new Error(`${(e as Error).message} tree=${js(descendants(app.pid).map((r) => `${r.pid} ${r.name}`))}`);
    }
    expect(await c.evaluate<string>("document.visibilityState")).toBe("visible");
    expect(await c.evaluate<boolean>(PAGE)).toBe(true);
    if (await c.evaluate<boolean>(`document.querySelector('[data-view="history"]')?.hidden !== false`)) await uia(app.pid, HISTORY_VIEW, ControlType.Button, invoke);
    await until<boolean>(c, "the History rows", `document.querySelector('[data-view="history"]')?.hidden === false && !!document.querySelector('[data-history-list] [role=option][data-row-id="${head}"]')`, (v) => v, OPEN_WAIT_MS);
    return { app, c, ipc };
  }
  async function end(s: Session): Promise<void> {
    s.c.close();
    sockets.delete(s.c);
    s.app.stop();
    owned.delete(s.app);
    expect(await waitExit(s.app)).not.toBeNull();
  }

  // ---- Page expressions ----

  const footer = `document.querySelector('[data-slot=status-region] footer')`;
  const statusText = `(${footer}?.querySelector('span[role=status][tabindex="-1"]')?.textContent ?? '')`;
  const cancelButton = `[...(${footer}?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Cancel')`;
  const dialog = `[...document.querySelectorAll('[role=alertdialog]')].find((d) => d.textContent.includes(${js(NO_UNDO)}))`;
  const danger = `(${dialog})?.querySelector('button[data-danger=true]')`;
  const refused = `[...(${footer}?.querySelectorAll('[role=status]') ?? [])].some((s) => s.textContent.includes(${js(UNAVAILABLE)}))`;
  // B1: the review checking line, or the review result when it renders in the same frame.
  const busy = `${statusText}.startsWith(${js(CHECKING)}) || !!(${dialog}) || ${refused}`;
  const reviewed = `!!(${dialog}) || ${refused}`;
  const ended = `!(${cancelButton}) && ${statusText} !== ''`;
  // B5 "refreshed Changes": the Working directory and Index rows of History hold the status counts (HistoryView.tsx `specialParts`).
  const working = `[${js(WORKING_ROW)}, ${js(INDEX_ROW)}].map((id) => document.querySelector('[data-history-list] [role=option][data-row-id="' + id + '"]')?.getAttribute('aria-label') ?? '').join(' | ')`;
  const selectedRow = `(document.querySelector('[data-history-list] [role=option][aria-selected=true]')?.dataset.rowId ?? null)`;
  const fileRows = `document.querySelectorAll('[data-section=changedFiles] [role=treeitem]')`;
  const firstFile = `document.querySelector('[data-section=changedFiles] [role=treeitem]')`;
  const marked = `document.querySelectorAll('[data-section=changedFiles] [role=treeitem][aria-selected=true]').length`;

  // F5 after an external restore. A key during an incomplete read gives the busy reason, so the wait also needs SETTLED (plan.md D10, T029).
  // F5 also reopens History. history-view.ts `open()` ends with a `text: "none"` read of the kept commit, then selects it. A "none" row has no `subject` and no `textLimit` (contract Δ3).
  // Contract §1 "Renderer request body": the `payload` of the JSON request of a call (as revert-perf.test.ts).
  async function payloadOf<T>(s: Session, call: IpcCall): Promise<T | undefined> {
    const { postData, base64Encoded } = (await s.c.send("Network.getRequestPostData", { requestId: call.requestId })) as { postData: string; base64Encoded?: boolean };
    return (JSON.parse(Buffer.from(postData, base64Encoded ? "base64" : "utf8").toString("utf8")) as { payload?: T }).payload;
  }
  async function refreshed(s: Session, label: string): Promise<void> {
    const kept = await s.c.evaluate<string | null>(selectedRow);
    if (kept === null || kept === WORKING_ROW || kept === INDEX_ROW) throw new Error(`F5 needs a selected commit to wait for the History reopen: ${kept}`);
    const calls = s.ipc.calls();
    let next = calls.length;
    const rowReads = s.ipc.finished("read_history_rows").length;
    await press(s.c, "F5");
    // requests.ts `refresh`: only F5 sends `readWorkspace` with `refresh: true`. A change poll reply does not end this wait.
    let f5: IpcTiming | undefined;
    for (const end = performance.now() + STEP_LIMIT_MS; f5?.end == null; await Bun.sleep(IDLE_POLL_MS)) {
      for (; f5 === undefined && next < calls.length; next++) if (calls[next]!.command === "read_workspace" && (await payloadOf<{ refresh?: unknown }>(s, calls[next]!))?.refresh === true) f5 = calls[next];
      if (performance.now() >= end) throw new Error(`F5 ${label}: no refresh read_workspace reply within ${STEP_LIMIT_MS} ms`);
    }
    const end = performance.now() + STEP_LIMIT_MS;
    for (let n = rowReads + 1; ; n++) {
      const call = (await s.ipc.wait("read_history_rows", n, Math.max(0, end - performance.now())))[n - 1]!;
      const reply = await s.ipc.body<{ result?: { target?: string; rows?: Record<string, unknown>[] } }>(call);
      const row = reply.result?.target === "found" && reply.result.rows?.length === 1 ? reply.result.rows[0]! : null;
      if (row !== null && row.oid === kept && !("subject" in row) && !("textLimit" in row)) break;
    }
    await until<boolean>(s.c, `the refreshed state ${label}`, `(${working}) === ${js(label)} && ${selectedRow} === ${js(kept)} && ${SETTLED}`, (v) => v);
  }
  // Selects commit `oid` by keyboard, then marks its first `n` file rows: Home, Enter selects the first row, Shift+Down extends the range.
  async function target(s: Session, oid: string, n: number): Promise<void> {
    await focusOn(s.c, `document.querySelector('[data-history-list]')`, "the History list");
    if ((await s.c.evaluate<string | null>(selectedRow)) !== oid) {
      // Each press waits for its own selection change. A walk that passes the row starts again from Home, at most 5 times.
      let now: string | null = null;
      const walks: string[][] = [];
      for (let attempt = 0; attempt < 5 && now !== oid; attempt++) {
        await press(s.c, "Home");
        now = await until<string | null>(s.c, "the first row selected", selectedRow, (v) => v === WORKING_ROW);
        const seen: (string | null)[] = [now];
        for (let i = 0; i < 40 && now !== oid; i++) {
          await press(s.c, "ArrowDown");
          const was = now;
          now = await s.c.poll<string | null>(selectedRow, (v) => v !== was, 5_000);
          if (now === was) break;
          seen.push(now);
        }
        walks.push(seen.map((x) => (x ?? "none").slice(0, 12)));
      }
      if (walks.length > 1) console.log(`OBSERVATION ${TASK}: the History walk to ${short(oid)} took ${walks.length} attempts: ${js(walks)}`);
      await until<string | null>(s.c, `the selected commit ${short(oid)}`, selectedRow, (v) => v === oid);
    }
    await until<number>(s.c, "the file rows", `${fileRows}.length`, (v) => v > 0);
    await focusOn(s.c, firstFile, "the first file row");
    await press(s.c, "Home");
    await press(s.c, "Enter");
    if (n > 1) {
      await shiftDown(s.c, n - 1);
      // The list is virtual, so the marks count only the rows in the DOM. The modal title names the full count.
    }
    await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v);
  }
  type Run = { busy: number; confirm: number; end: number; refresh: number; reply: RunReply; confirmAt: number; endAt: number };
  // The key, then the danger button. The modal title names the target count (plan.md D11).
  async function runOnce(s: Session, key: string, mods: number, title: string, probe: boolean, clean: string, limit = STEP_LIMIT_MS): Promise<Run & { inputs?: { review: { p95: number; max: number }; run: { p95: number; max: number } } }> {
    const runs = s.ipc.finished("run_workbench").length;
    let busyMs = 0;
    let confirmMs = 0;
    let review: { p95: number; max: number } | undefined;
    if (probe) review = await probing(s.c, "a review", () => press(s.c, key, mods), () => until<boolean>(s.c, "the review", reviewed, (v) => v, limit));
    else [busyMs, confirmMs] = await timed(s.c, `${key}${mods}-to-review`, [busy, reviewed], () => press(s.c, key, mods), limit);
    if (!(await s.c.evaluate<boolean>(`!!(${dialog})`))) {
      const review = s.ipc.finished("review_workbench").at(-1);
      const body = review === undefined ? null : await s.ipc.body<{ state?: string; code?: string; result?: unknown }>(review).catch((e) => String(e));
      const details = await s.c.evaluate<string>(`(document.querySelector('[data-slot=status-region]')?.textContent ?? '').slice(0, 1500)`);
      throw new Error(`the review refused: ${js(await s.c.evaluate<unknown>(FACTS))} details=${js(details)} review=${js(body).slice(0, 2000)}`);
    }
    const shownTitle = await s.c.evaluate<string | null>(`(${dialog}).querySelector('[data-slot=dialog-title]')?.textContent ?? null`);
    if (shownTitle !== title) throw new Error(`the dialog title is ${js(shownTitle)}, not ${js(title)}`);
    await focusOn(s.c, danger, "the danger button");
    const confirmAt = Date.now();
    let endMs = 0;
    let refreshMs = 0;
    let run: { p95: number; max: number } | undefined;
    if (probe) run = await probing(s.c, "a run", () => press(s.c, "Enter"), () => until<boolean>(s.c, "the run", ended, (v) => v, limit));
    else [endMs, refreshMs] = await timed(s.c, "confirm-to-end", [ended, `(${working}) !== ${js(clean)}`], () => press(s.c, "Enter"), limit);
    const endAt = Date.now();
    const calls = await s.ipc.wait("run_workbench", runs + 1, limit);
    const reply = await s.ipc.body<RunReply>(calls[runs]!);
    if (reply.state !== "succeeded") throw new Error(`${title}: the run gave ${js({ state: reply.state, code: reply.code, counts: reply.result?.counts, files: reply.result?.files?.slice(0, 5) })}`);
    return { busy: busyMs, confirm: confirmMs, end: endMs, refresh: refreshMs, reply, confirmAt, endAt, ...(review && run ? { inputs: { review, run } } : {}) };
  }
  const fmt = new Intl.NumberFormat("en-US");
  const inputsOk = (x: { p95: number; max: number }) => x.p95 <= INPUT_P95_MS && x.max <= INPUT_MAX_MS;

  // ---- Actions 1 and 3 at 1, 100, 1,000, and 10,000 files, and with merges (B1 to B5, SC-005) ----

  type Action = { name: string; key: string; commit: (w: World) => string; files: (w: World) => string[]; title: (c: string, n: number, w: World) => string };
  const ACTIONS: Action[] = [
    { name: "action 1 (R)", key: "r", commit: (w) => w.c, files: (w) => w.paths.revert, title: (c, n, w) => (n === 1 ? `Revert the change of ${c} in ${w.paths.revert[0]}?` : `Revert the change of ${c} in ${fmt.format(n)} files?`) },
    { name: "action 3 (S)", key: "s", commit: (w) => w.t, files: (w) => w.paths.pick, title: (c, n, w) => `Cherry-pick the change of ${c} to ${n === 1 ? w.paths.pick[0] : `${fmt.format(n)} files`}?` },
  ];
  const SIZES: { n: number; merged: boolean }[] = [
    { n: 1, merged: false },
    { n: 100, merged: false },
    { n: 100, merged: true },
    { n: 1_000, merged: false },
  ];
  for (const size of SIZES) {
    test.skipIf(reason !== null)(
      `SC-010 B1 to B5, FR-048: actions 1 and 3 on ${fmt.format(size.n)} ${size.merged ? "merged " : ""}files: busy within 100 ms, ${size.n === 1 ? "the confirmation within 500 ms, " : size.n === 1_000 ? "the confirmation within 3 s, " : ""}the run within ${size.merged ? "B4 plus B3" : "B4"}${size.n === 1 ? ", the refreshed Changes within 1.5 s" : ""}, and the SC-005 input targets (median of ${RUNS})`,
      async () => {
        const w = build(`perf-${size.n}-${size.merged ? "merged" : "clean"}`, size.n, size.merged);
        const head = rev(w.repo, "HEAD");
        const s = await session(`perf-${size.n}`, w.repo, head);
        const failures: string[] = [];
        try {
          const clean = await until<string>(s.c, "the working row", working, (v) => v.startsWith("Working directory, Working tree clean | Index, ") && !v.includes("Loading…"));
          for (const a of ACTIONS) {
            const merged = size.merged ? size.n : 0;
            const series = { busy: [] as number[], confirm: [] as number[], end: [] as number[], refresh: [] as number[] };
            for (let run = 0; run <= RUNS + 1; run++) {
              step(`${a.key}-${size.n}-run-${run}`);
              const probe = run === RUNS + 1;
              await target(s, a.commit(w), size.n);
              const r = await runOnce(s, a.key, 0, a.title(short(a.commit(w)), size.n, w), probe, clean);
              if (r.inputs) {
                if (!inputsOk(r.inputs.review) || !inputsOk(r.inputs.run)) failures.push(`${a.name}: SC-005 ${js(r.inputs)}`);
              } else if (run > 0) {
                series.busy.push(r.busy);
                series.confirm.push(r.confirm);
                series.end.push(r.end);
                series.refresh.push(r.refresh);
              }
              restore(w);
              await refreshed(s, clean);
            }
            const what = `${a.name}, ${fmt.format(size.n)} ${size.merged ? "merged " : ""}files`;
            const m = {
              busy: record(`B1 ${what}: the key to the busy state`, series.busy, B1_BUSY_MS),
              confirm: record(`B2 ${what}: the key to the confirmation`, series.confirm, size.n === 1 ? B2_CONFIRM_1_MS : size.n === 1_000 ? B2_CONFIRM_1000_MS : size.merged ? b3Merge(merged) : undefined),
              end: record(`B4 ${what}: the danger button to the end`, series.end, b4Run(size.n, merged)),
              refresh: record(`B5 ${what}: the danger button to the refreshed working row`, series.refresh, size.n === 1 ? B5_REFRESH_MS : undefined),
            };
            if (m.busy > B1_BUSY_MS) failures.push(`${what}: B1 ${m.busy.toFixed(1)} ms`);
            if (size.n === 1 && m.confirm > B2_CONFIRM_1_MS) failures.push(`${what}: B2 ${m.confirm.toFixed(1)} ms`);
            if (size.n === 1_000 && m.confirm > B2_CONFIRM_1000_MS) failures.push(`${what}: B2 ${m.confirm.toFixed(1)} ms`);
            if (size.merged && m.confirm > b3Merge(merged)) failures.push(`${what}: B3 confirmation ${m.confirm.toFixed(1)} ms`);
            if (m.end > b4Run(size.n, merged)) failures.push(`${what}: B4 ${m.end.toFixed(1)} ms`);
            if (size.n === 1 && m.refresh > B5_REFRESH_MS) failures.push(`${what}: B5 ${m.refresh.toFixed(1)} ms`);
          }
          expect(failures).toEqual([]);
        } finally {
          await end(s);
        }
      },
      caseTimeout(60, 2 * (RUNS + 2) * (4 * STEP_LIMIT_MS + size.n * 50)),
    );
  }

  // ---- The limit: 10,000 files, memory (B7), and Cancel (B6) ----

  test.skipIf(reason !== null)(
    `SC-010 B4, B6, B7: actions 1 and 3 on ${fmt.format(LIMIT_FILES)} files end within B4, the process tree rises by at most 320 MiB and keeps at most 32 MiB 30 s after each run (the first run: 400 MiB and 164 MiB), and Cancel shows ${js(RECONCILING)} within 1 s and the outcome within 5 s (median of ${RUNS})`,
    async () => {
      const w = build("perf-limit", LIMIT_FILES, false);
      const head = rev(w.repo, "HEAD");
      const s = await session("perf-limit", w.repo, head);
      const sampler = startSampler(s.app.pid);
      const failures: string[] = [];
      try {
        await fullWindow(sampler);
        const clean = await until<string>(s.c, "the working row", working, (v) => v.startsWith("Working directory, Working tree clean | Index, ") && !v.includes("Loading…"));
        for (const a of ACTIONS) {
          const title = a.title(short(a.commit(w)), LIMIT_FILES, w);
          const ends: number[] = [];
          for (let run = 0; run <= RUNS + 1; run++) {
            step(`${a.key}-limit-run-${run}`);
            const probe = run === RUNS + 1;
            await target(s, a.commit(w), LIMIT_FILES);
            const r = await runOnce(s, a.key, 0, title, probe, clean, LIMIT_RUN_MS);
            const grown = await growth(sampler, r.confirmAt, r.endAt);
            // The first revert of this app session is run 0 of the first action.
            const first = run === 0 && a === ACTIONS[0];
            const peak = first ? B7_FIRST_PEAK_BYTES : B7_PEAK_BYTES;
            const retained = first ? B7_FIRST_RETAINED_BYTES : B7_RETAINED_BYTES;
            console.log(`OBSERVATION ${TASK}: B7 ${a.name} run ${run}: growth ${mib(grown.growth)} MiB (budget ${mib(peak)} MiB), retained ${mib(grown.retained)} MiB (budget ${mib(retained)} MiB)`);
            if (r.inputs) {
              if (!inputsOk(r.inputs.review) || !inputsOk(r.inputs.run)) failures.push(`${a.name} limit: SC-005 ${js(r.inputs)}`);
            } else {
              if (grown.growth > peak || grown.retained > retained) failures.push(`${a.name} limit run ${run}: B7 growth ${mib(grown.growth)} MiB, retained ${mib(grown.retained)} MiB`);
              if (run > 0) ends.push(r.end);
            }
            restore(w);
            await refreshed(s, clean);
          }
          const m = record(`B4 ${a.name}, ${fmt.format(LIMIT_FILES)} files: the danger button to the end`, ends, b4Run(LIMIT_FILES, 0));
          if (m > b4Run(LIMIT_FILES, 0)) failures.push(`${a.name} limit: B4 ${m.toFixed(1)} ms`);

          // B6: Cancel while the run writes. The run shows Cancel in the status bar (plan.md D10 `trackRevertRun`).
          const stopped = `${statusText} === ${js(RECONCILING)} || ${ended}`;
          const toStop: number[] = [];
          const toEnd: number[] = [];
          for (let run = 0; run <= RUNS; run++) {
            step(`${a.key}-limit-cancel-${run}`);
            const runs = s.ipc.finished("run_workbench").length;
            await target(s, a.commit(w), LIMIT_FILES);
            await press(s.c, a.key);
            await until<boolean>(s.c, "the review", reviewed, (v) => v, LIMIT_RUN_MS);
            await focusOn(s.c, danger, "the danger button");
            await press(s.c, "Enter");
            await until<boolean>(s.c, "the Cancel button", `!!(${cancelButton})`, (v) => v);
            await focusOn(s.c, cancelButton, "Cancel");
            const [stopMs, endMs] = await timed(s.c, "cancel-to-stop-and-end", [stopped, ended], () => press(s.c, "Enter"));
            const calls = await s.ipc.wait("run_workbench", runs + 1, LIMIT_RUN_MS);
            const reply = await s.ipc.body<RunReply>(calls[runs]!);
            console.log(`OBSERVATION ${TASK}: B6 ${a.name} Cancel run ${run}: stop ${stopMs!.toFixed(1)} ms, outcome ${endMs!.toFixed(1)} ms, state ${reply.state}, counts ${js(reply.result?.counts)}`);
            if (run > 0) {
              toStop.push(stopMs!);
              toEnd.push(endMs!);
            }
            restore(w);
            await refreshed(s, clean);
          }
          const stop = record(`B6 ${a.name}: Cancel to ${js(RECONCILING)} or the outcome`, toStop, B6_STOP_MS);
          record(`B6 ${a.name}: Cancel to the outcome, budget for every run, max ${Math.max(...toEnd).toFixed(1)} ms`, toEnd, B6_OUTCOME_MS);
          if (stop > B6_STOP_MS) failures.push(`${a.name}: B6 stop ${stop.toFixed(1)} ms`);
          if (Math.max(...toEnd) > B6_OUTCOME_MS) failures.push(`${a.name}: B6 outcome max ${Math.max(...toEnd).toFixed(1)} ms`);
        }
        expect(failures).toEqual([]);
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(120, 2 * (2 * RUNS + 4) * (LIMIT_RUN_MS / 3 + 3 * STEP_LIMIT_MS)),
  );

  // ---- B8: one 1 GiB reset for actions 2 and 4 ----

  test.skipIf(reason !== null)(
    `SC-010 B8: Shift+R and Shift+S reset one 1 GiB file within 30 s with at most 64 MiB more service memory (median of ${RUNS})`,
    async () => {
      const repo = join(fixtureDir("perf-gib"), "repo");
      mkdirSync(repo, { recursive: true });
      g(repo, ["init", "-q", "-b", "main"]);
      for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"]] as const) g(repo, ["config", key, value]);
      // A 1 GiB file of equal 1 MiB blocks. Each version inverts one other block, so Git sees NUL bytes and three distinct blobs (as revert-perf.test.ts).
      const block = new Uint8Array(MIB);
      crypto.getRandomValues(block.subarray(0, 65_536));
      for (let i = 65_536; i < MIB; i += 65_536) block.set(block.subarray(0, 65_536), i);
      const path = "huge.bin";
      const write = (version: number) => {
        const fd = openSync(join(repo, path), "w");
        try {
          for (let i = 0; i < GIB / MIB; i++) writeSync(fd, i === version ? block.map((b) => b ^ 0xff) : block, 0, MIB, i * MIB);
        } finally {
          closeSync(fd);
        }
      };
      const built = performance.now();
      write(0);
      g(repo, ["add", "--", path]);
      g(repo, ["commit", "-q", "--no-verify", "-m", "p"]);
      const p = rev(repo, "HEAD");
      write(1);
      const c = commit(repo, {}, "c");
      g(repo, ["switch", "-q", "-c", "topic", p]);
      write(2);
      const t = commit(repo, {}, "t");
      g(repo, ["switch", "-q", "main"]);
      console.log(`OBSERVATION ${TASK}: the 1 GiB repository took ${((performance.now() - built) / 1000).toFixed(1)} s to build`);
      const w: World = { repo, c, t, paths: { revert: [path], pick: [path] } };
      const s = await session("perf-gib", repo, c);
      const failures: string[] = [];
      try {
        const services = descendants(s.app.pid).filter((r) => r.name.toLowerCase() === SERVICE_EXE);
        if (services.length !== 1) throw new Error(`the app has ${services.length} ${SERVICE_EXE} processes`);
        const sampler = startSampler(services[0]!.pid);
        try {
          await fullWindow(sampler);
          const clean = await until<string>(s.c, "the working row", working, (v) => v.startsWith("Working directory, Working tree clean | Index, ") && !v.includes("Loading…"));
          const RESETS = [
            { name: "action 2 (Shift+R)", key: "r", commit: c, title: `Reset ${path} to the version before ${short(c)}?` },
            { name: "action 4 (Shift+S)", key: "s", commit: t, title: `Reset ${path} to the version in ${short(t)}?` },
          ];
          for (const a of RESETS) {
            const ends: number[] = [];
            for (let run = 0; run <= RUNS + 1; run++) {
              step(`gib-${a.key}-run-${run}`);
              const probe = run === RUNS + 1;
              await target(s, a.commit, 1);
              const r = await runOnce(s, a.key, MOD.Shift, a.title, probe, clean);
              const grown = await growth(sampler, r.confirmAt, r.endAt);
              console.log(`OBSERVATION ${TASK}: B8 ${a.name} run ${run}: service growth ${mib(grown.growth)} MiB${probe ? "" : `, ${(1024 / (r.end / 1000)).toFixed(1)} MiB/s`}`);
              if (r.inputs) {
                if (!inputsOk(r.inputs.review) || !inputsOk(r.inputs.run)) failures.push(`${a.name}: SC-005 ${js(r.inputs)}`);
              } else {
                if (grown.growth > B8_SERVICE_BYTES) failures.push(`${a.name} run ${run}: B8 service growth ${mib(grown.growth)} MiB`);
                if (run > 0) ends.push(r.end);
              }
              restore(w);
              await refreshed(s, clean);
            }
            const m = record(`B8 ${a.name}: the danger button to the end`, ends, B8_MS);
            if (m > B8_MS) failures.push(`${a.name}: B8 ${m.toFixed(1)} ms`);
          }
          expect(failures).toEqual([]);
        } finally {
          await sampler.stop();
        }
      } finally {
        await end(s);
      }
    },
    caseTimeout(60, 2 * (RUNS + 3) * 3 * STEP_LIMIT_MS + 10 * 60_000),
  );
});
