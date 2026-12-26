// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T040: the shared steps of history-path-perf.test.ts and file-tree-perf.test.ts (plan.md "Budgets" B1 to B6, B8 to B10). `Local: Windows`, `Local: package`.
// The method is the 012 T046 method (history-revert-perf.test.ts): one warm-up run, the median of RUNS counted runs, then one probe run for the 001 SC-005 input targets.
// Page timing: the `timeStamp` of the key event to the first animation frame whose page holds the result.
// The cases send no OS input. They drive the page through CDP and the native dialogs through UI Automation.
// CPU: Get-Process `TotalProcessorTime` of each process of the app tree before and after each run (commit-menu-perf.test.ts). It is not the WPR trace of plan.md "Budgets", and it misses each Git process that ended before the read.
// Memory: tests/windows/measure-ram-split.ps1 every 100 ms (plan.md "Budgets"). The budgets sum shell, service, and WebView2. Git stays apart.

import { afterAll, afterEach, expect } from "bun:test";
import { basename, isAbsolute, join, relative } from "node:path";
import { fixtureDir, FIXTURE_ROOT, FIXED_TIMESTAMPS, fixtureEnv, ownedPath, useFixtureRoot } from "../git/fixture-root";
import { fixtureGitPath, GIT } from "../git/git-binary";
import { processEntries } from "../git/win32";
import { printOrigin } from "../origin";
import { connectPage, freePort, heapAfterGc, heapByConstructor, keyEvents, MOD, watchIpc, type Cdp, type HeapUsage, type IpcLog, type KeyEvent } from "./cdp";
import { EVENT_THRESHOLD_MS, eventTimingPage, keyDurations } from "./event-timing";
import { appEnv, descendants, findInstalledApp, HISTORY_VIEW, HOOK_LIMIT_MS, PROBE_TIMEOUT_MS, powershellJson, readAppFolder, selectGit, startInstalledApp, WAIT_MS, waitExit, type AppEnv, type OwnedProcess } from "./installed-app";
import { KINDS, median, mib, splitText, type Kind, type Sample } from "./perf-memory";
import { close, ControlType, findWithin, invoke, MAX_CALL_MS, MAX_WAIT_MS, setValue, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./event-timing.ts", "./installed-app.ts", "./uia.ts", "./perf-memory.ts"]) printOrigin(helper, import.meta.dir);
const SAMPLER = printOrigin("./measure-ram-split.ps1", import.meta.dir);

export const TASK = "T040";
export const RUNS = 10;
export const MIB = 1024 * 1024;
export const STEP_LIMIT_MS = 60_000;
export const OPEN_WAIT_MS = 120_000;
export const caseTimeout = (minutes: number) => minutes * 60_000 + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS + 20 * (MAX_WAIT_MS + MAX_CALL_MS);
// 001 SC-005, through 002 FR-052 (plan.md B9).
const INPUT_P95_MS = 100;
const INPUT_MAX_MS = 500;
const PROBE_INTERVAL_MS = 100;
// Plan.md "Budgets": the private bytes every 100 ms.
const SAMPLE_MS = 100;
// SC-007 memory windows of perf-memory.ts `WINDOW_MS`.
export const WINDOW_MS = 5_000;
const SAMPLE_WAIT_MS = 60_000;
// T069: the untimed memory runs after each timed series, with the held value of each run and one heap snapshot for each case. 0 skips them. T071 sets 30.
export const MEMORY_RUNS = (() => {
  const text = process.env.ARBARETO_T069_MEMORY_RUNS ?? "0";
  if (!/^(0|[1-9][0-9]{0,2})$/.test(text)) throw new Error(`ARBARETO_T069_MEMORY_RUNS must be an integer from 0 to 999: ${JSON.stringify(text)}`);
  return Number(text);
})();
const SNAPSHOT_MS = 300_000;
// The constructor rows of one snapshot record. The record also prints the total of all rows.
const SNAPSHOT_ROWS = 40;

export const js = (value: unknown) => JSON.stringify(value);
export const r1 = (x: number) => Math.round(x * 10) / 10;
export const step = (name: string) => console.log(`STEP ${TASK} ${name} ${new Date().toISOString()}`);

// ---- Keys (cdp.ts has no H, T, x, or End key; winuser.h VK_H 0x48, VK_T 0x54, VK_X 0x58, VK_END 0x23) ----

const LOCAL_KEYS: Record<string, { key: string; code: string; vk: number; text?: string }> = { h: { key: "h", code: "KeyH", vk: 0x48 }, t: { key: "t", code: "KeyT", vk: 0x54 }, x: { key: "x", code: "KeyX", vk: 0x58, text: "x" }, End: { key: "End", code: "End", vk: 0x23 } };
const HELD = [
  { bit: MOD.Ctrl, key: "Control", code: "ControlLeft", vk: 0x11 },
  { bit: MOD.Shift, key: "Shift", code: "ShiftLeft", vk: 0x10 },
];
export async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  const k = LOCAL_KEYS[name];
  let events: KeyEvent[];
  if (k === undefined) events = keyEvents(name, modifiers, { typed: true });
  else {
    const held = HELD.filter((m) => modifiers & m.bit);
    const typed = k.text !== undefined && modifiers === 0;
    const event = (type: KeyEvent["type"], m: { key: string; code: string; vk: number }, bits: number): KeyEvent => ({ type, key: m.key, code: m.code, windowsVirtualKeyCode: m.vk, modifiers: bits });
    events = [...held.map((m) => event("rawKeyDown", m, modifiers)), { ...event(typed ? "keyDown" : "rawKeyDown", k, modifiers), ...(typed ? { text: k.text, unmodifiedText: k.text } : {}) }, event("keyUp", k, modifiers), ...held.toReversed().map((m) => event("keyUp", m, 0))];
  }
  for (const params of events) await c.send("Input.dispatchKeyEvent", params);
}

// ---- Page expressions ----

export const historyList = `document.querySelector('[data-history-list]')`;
export const selectedRow = `(document.querySelector('[data-history-list] [role=option][aria-selected=true]')?.dataset.rowId ?? null)`;
export const filterField = `document.querySelector('input[aria-label="Filter commit messages"]')`;
const FACTS = `(() => {
  const text = (e) => (e?.textContent ?? '').trim().slice(0, 300);
  const a = document.activeElement;
  return { active: a === null ? null : (a.getAttribute('aria-label') ?? a.tagName + ' ' + text(a).slice(0, 60)), status: text(document.querySelector('[data-slot=status-region] footer')), selected: ${selectedRow}, tree: text(document.querySelector('[data-slot=file-tree]')).slice(0, 200) };
})()`;
export async function until<T>(c: Cdp, what: string, expression: string, done: (value: T) => boolean, ms = STEP_LIMIT_MS): Promise<T> {
  const value = await c.poll<T>(expression, done, ms);
  if (!done(value)) throw new Error(`${what} did not happen within ${ms} ms: ${js(value)} ${js(await c.evaluate<unknown>(FACTS).catch((e) => String(e)))}`);
  return value;
}
export async function focusOn(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} shows`, `!!(${expression})`, (v) => v);
  await c.evaluate(`(${expression}).focus(); true`);
  await until<boolean>(c, `${what} has focus`, `document.activeElement === (${expression})`, (v) => v);
}

// ---- Page timing (history-revert-perf.test.ts `PAGE` and `timed`) ----

export const PAGE = `(() => {
  if (window.__t040 !== undefined) return true;
  ${eventTimingPage("__t040")}
  window.__t040Keys = [];
  addEventListener('keydown', (e) => window.__t040Keys.push(e.timeStamp), { capture: true });
  window.__t040 = {
    arm(checks, limit, input) {
      const armed = performance.now();
      let start = null;
      const onInput = (e) => { if (start === null) start = e.timeStamp; };
      addEventListener(input, onInput, { capture: true });
      const done = checks.map(() => null);
      this.value = null;
      const end = (ok, why) => {
        removeEventListener(input, onInput, { capture: true });
        const times = done.map((t) => (t === null || start === null ? null : t - start));
        const valid = ok && start >= armed && times.every((t) => t !== null && t >= 0);
        this.value = { ok: valid, why: valid ? null : why ?? 'the event time lies before arm or after a check', start, times };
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
// `input` is the event that starts the time.
export async function timed(c: Cdp, name: string, checks: string[], act: () => Promise<void>, limit = STEP_LIMIT_MS, input: "keydown" | "contextmenu" | "pointermove" = "keydown"): Promise<number[]> {
  step(name);
  await c.evaluate(`window.__t040.arm([${checks.map((check) => `() => (${check})`).join(", ")}], ${limit}, ${js(input)})`);
  await act();
  const r = (await until<{ ok: boolean; why: string | null; times: (number | null)[] } | null>(c, "the timed step", "window.__t040.value", (v) => v !== null, limit + 5_000))!;
  if (!r.ok) throw new Error(`a timed step is not valid: ${js(r)} ${js(await c.evaluate<unknown>(FACTS))}`);
  return r.times as number[];
}
export function record(what: string, runs: number[], budget?: number): number {
  if (runs.length === 0) throw new Error(`${what}: no counted run`);
  const m = median(runs);
  console.log(`OBSERVATION ${TASK}: ${what}: ${runs.length} counted runs ${js(runs.map(r1))} ms, median ${m.toFixed(1)} ms${budget === undefined ? "" : `, budget ${budget.toFixed(1)} ms`}`);
  return m;
}

// ---- B9: the 001 SC-005 inputs (W3C Event Timing, event-timing.ts) ----

export const p95 = (xs: number[]) => xs.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(0.95 * xs.length) - 1)]!;
// `trigger` starts the search or the tree read. Then a probe key goes to the History filter field every 100 ms until `finish` resolves. The field searches on Enter only.
// `field` names another probe field. The caller clears its text.
export async function probing(c: Cdp, label: string, trigger: () => Promise<void>, finish: () => Promise<unknown>, field = filterField): Promise<{ label: string; pass: boolean }> {
  await c.evaluate("(window.__t040Keys = [], window.__t040Events = [], true)");
  await trigger();
  let finished = false;
  const running = finish().finally(() => void (finished = true));
  running.catch(() => {});
  while (!finished) {
    if (!(await c.evaluate<boolean>(`document.activeElement === ${field}`))) await c.evaluate(`${field}?.focus(); true`);
    await press(c, "x");
    await Bun.sleep(PROBE_INTERVAL_MS);
  }
  await running;
  const { durations: measured, late } = await keyDurations(c, "__t040");
  if (measured.length === 0) throw new Error(`${label}: no probe input`);
  const durations = measured.map((d) => d ?? EVENT_THRESHOLD_MS);
  const r = { p95: p95(durations), max: Math.max(...durations) };
  console.log(`OBSERVATION ${TASK}: B9 SC-005 ${label}: ${durations.length} inputs, ${measured.filter((d) => d === null).length} below ${EVENT_THRESHOLD_MS} ms (null), ${late} late, p95 at most ${r.p95} ms, max at most ${r.max} ms, budgets p95 ${INPUT_P95_MS} ms, max ${INPUT_MAX_MS} ms`);
  // The probe keys stay in the filter field. Escape clears only its text (HistoryFilter.tsx).
  if (field === filterField && (await c.evaluate<number>(`${filterField}?.value.length ?? 0`)) > 0) {
    await focusOn(c, filterField, "the History filter");
    await press(c, "Escape");
    await until<string>(c, "the empty History filter", `${filterField}.value`, (v) => v === "");
  }
  return { label, pass: r.p95 <= INPUT_P95_MS && r.max <= INPUT_MAX_MS };
}

// ---- UI stalls (W3C Long Tasks: a main-thread task above 50 ms) ----

// Drains the long tasks since the last call. The first call starts the observer.
export const stalls = (c: Cdp) => c.evaluate<number[]>(`(() => {
  if (window.__t040Long === undefined) {
    window.__t040LongTasks = [];
    window.__t040Long = new PerformanceObserver((list) => window.__t040LongTasks.push(...list.getEntries().map((e) => e.duration)));
    window.__t040Long.observe({ entryTypes: ['longtask'] });
    return [];
  }
  window.__t040LongTasks.push(...window.__t040Long.takeRecords().map((e) => e.duration));
  return window.__t040LongTasks.splice(0);
})()`);

// ---- Memory: private bytes every 100 ms ----

export interface Sampler {
  samples: Sample[];
  stop(): Promise<void>;
}
export function startSampler(rootPid: number): Sampler {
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
// Plan.md "Budgets": the Arbareto processes are the shell, the service, and the WebView2 processes.
export const arbareto = (s: Sample) => s.shell + s.service + s.wvBrowser + s.wvRenderer + s.wvGpu + s.wvOther;
async function sampleAfter(s: Sampler, timeMs: number): Promise<void> {
  for (const end = performance.now() + SAMPLE_WAIT_MS; performance.now() < end; await Bun.sleep(SAMPLE_MS)) if (s.samples.some((x) => x.timeMs > timeMs)) return;
  throw new Error(`no memory sample after ${timeMs} within ${SAMPLE_WAIT_MS} ms`);
}
// The medians of the WINDOW_MS window that ends at `endMs`: the Arbareto bytes, and each process kind apart (the split).
export type Window = { bytes: number; kinds: Record<Kind, number> };
async function windowAt(s: Sampler, endMs: number): Promise<Window> {
  await sampleAfter(s, endMs);
  if (!s.samples.some((x) => x.timeMs <= endMs - WINDOW_MS)) throw new Error(`less than ${WINDOW_MS} ms of memory samples before ${endMs}`);
  const inside = s.samples.filter((x) => x.timeMs > endMs - WINDOW_MS && x.timeMs <= endMs);
  return { bytes: median(inside.map(arbareto)), kinds: Object.fromEntries(KINDS.map((k) => [k, median(inside.map((x) => x[k]))])) as Record<Kind, number> };
}
// The median Arbareto bytes of the WINDOW_MS window that ends at `endMs`. It waits for the first sample after `endMs`.
export async function windowMedian(s: Sampler, endMs: number): Promise<number> {
  return (await windowAt(s, endMs)).bytes;
}
// A base: the medians of a full WINDOW_MS window that ends at least WINDOW_MS from now. The sampler can start late.
export async function baseWindow(s: Sampler): Promise<Window> {
  await sampleAfter(s, 0);
  await sampleAfter(s, Math.max(s.samples[0]!.timeMs, Date.now()) + WINDOW_MS);
  return windowAt(s, s.samples.at(-1)!.timeMs);
}
// The peak Arbareto sample from `fromMs` to the first sample after `toMs`, with its Git bytes apart. `service` and `shell` are the peaks of each kind alone.
export async function peak(s: Sampler, fromMs: number, toMs: number): Promise<{ bytes: number; git: number; service: number; shell: number; split: string }> {
  await sampleAfter(s, toMs);
  const last = s.samples.find((x) => x.timeMs > toMs)!.timeMs;
  const inside = s.samples.filter((x) => x.timeMs >= fromMs && x.timeMs <= last);
  const top = inside.reduce((a, b) => (arbareto(b) > arbareto(a) ? b : a));
  const most = (k: Kind) => Math.max(...inside.map((x) => x[k]));
  return { bytes: arbareto(top), git: most("git"), service: most("service"), shell: most("shell"), split: splitText(top) };
}
// Plan.md "Budget rules" (user decision 2026-12-14): the held value after a forced garbage collection applies to the renderer only.
// Only the renderer has a forced collection in the packaged build (CDP). The window starts after the collection.
export type Held = { window: Window; heap: HeapUsage };
export async function held(c: Cdp, s: Sampler, label: string): Promise<Held> {
  // The sampler can start late. Without a first sample, the window can hold less than WINDOW_MS of samples.
  await sampleAfter(s, 0);
  const heap = await heapAfterGc(c);
  const window = await windowAt(s, Date.now() + WINDOW_MS);
  console.log(`OBSERVATION ${TASK}: held ${label}: after a forced garbage collection, renderer ${mib(window.kinds.wvRenderer)} MiB (median of ${WINDOW_MS / 1000} s), V8 heap used ${mib(heap.usedSize)} MiB of ${mib(heap.totalSize)} MiB; Arbareto ${mib(window.bytes)} MiB; split MiB: ${splitText(window.kinds)}`);
  return { window, heap };
}
// The held renderer values of the MEMORY_RUNS untimed runs. A plateau shows as equal values in the late runs. The record gives no verdict.
export function plateau(label: string, runs: Held[]): void {
  console.log(`OBSERVATION ${TASK}: plateau ${label}: ${runs.length} memory runs, held renderer MiB ${js(runs.map((h) => Number(mib(h.window.kinds.wvRenderer))))}, V8 heap used MiB ${js(runs.map((h) => Number(mib(h.heap.usedSize))))}`);
}
// One heap snapshot of the page, summed by constructor (cdp.ts `heapByConstructor`).
export async function snapshot(c: Cdp, label: string): Promise<void> {
  const sums = await heapByConstructor(c, SNAPSHOT_MS);
  const total = sums.reduce((a, x) => a + x.selfSize, 0);
  const rows = sums.slice(0, SNAPSHOT_ROWS).map((x) => `${x.name} ${x.count} ${mib(x.selfSize)}`);
  console.log(`OBSERVATION ${TASK}: heap snapshot ${label}: self size ${mib(total)} MiB in ${sums.length} constructors; the largest ${rows.length} (name, count, MiB): ${js(rows)}`);
}
// The IPC calls are quiet when no call that `watchIpc` saw waits for its reply.
export async function ipcQuiet(ipc: IpcLog, what: string): Promise<void> {
  const busy = () => [...new Set(ipc.calls().map((x) => x.command))].flatMap((command) => ipc.pending(command).map(() => command));
  for (const end = performance.now() + STEP_LIMIT_MS; busy().length > 0; await Bun.sleep(SAMPLE_MS)) if (performance.now() >= end) throw new Error(`${what}: IPC calls without a reply after ${STEP_LIMIT_MS} ms: ${js(busy())}`);
}

// ---- CPU: TotalProcessorTime of each process of the app tree ----

type Cpu = Record<string, { name: string; cpu: number }>;
function cpuTree(rootPid: number): Cpu {
  const list = powershellJson(`$all = Get-CimInstance Win32_Process
$tree = [System.Collections.Generic.List[object]]::new(); $root = $all | Where-Object ProcessId -eq ${rootPid}
if ($root) { $tree.Add($root) }
for ($i = 0; $i -lt $tree.Count; $i++) { $p = $tree[$i]; $all | Where-Object { $_.ParentProcessId -eq $p.ProcessId -and $_.ProcessId -ne $p.ProcessId -and $_.CreationDate -ge $p.CreationDate } | ForEach-Object { $tree.Add($_) } }
$list = [System.Collections.Generic.List[object]]::new()
foreach ($p in $tree) { $gp = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue; if ($gp) { $list.Add([ordered]@{ pid = [int]$p.ProcessId; name = $p.Name; cpu = $gp.TotalProcessorTime.TotalSeconds }) } }
ConvertTo-Json -Compress -Depth 3 -InputObject @($list)`) as { pid: number; name: string; cpu: number }[];
  return Object.fromEntries(list.map((p) => [`${p.pid}`, { name: p.name, cpu: p.cpu }]));
}
// Starts a CPU record. The result prints the CPU seconds of each process in the run, Git apart, and returns their sum.
export function cpuRecord(rootPid: number): (what: string) => number {
  const before = cpuTree(rootPid);
  return (what) => {
    const after = cpuTree(rootPid);
    const rows = Object.entries(after).map(([pid, p]) => ({ pid, name: p.name, s: p.cpu - (before[pid]?.cpu ?? 0) }));
    const git = rows.filter((p) => /^git/i.test(p.name));
    const app = rows.filter((p) => !/^git/i.test(p.name));
    console.log(`OBSERVATION ${TASK}: CPU ${what}: Arbareto ${app.reduce((a, p) => a + p.s, 0).toFixed(3)} s (${app.map((p) => `${p.pid} ${p.name} ${p.s.toFixed(3)}`).join("; ")}); Git apart: ${git.length === 0 ? "no Git process alive at the read (unverified)" : git.map((p) => `${p.pid} ${p.name} ${p.s.toFixed(3)}`).join("; ")}`);
    return rows.reduce((a, p) => a + p.s, 0);
  };
}

// ---- One measured step for the files that give their own task label (016 T032, 019 T042) ----

// The median of the counted runs. Without a budget, the record names no target.
export function recordFor(task: string, what: string, runs: number[], budget?: number): number {
  if (runs.length === 0) throw new Error(`${what}: no counted run`);
  const m = median(runs);
  console.log(`OBSERVATION ${task}: ${what}: ${runs.length} counted runs ${js(runs.map(r1))} ms, median ${r1(m)} ms${budget === undefined ? ", no fixed target" : `, budget ${r1(budget)} ms`}`);
  return m;
}
// The CPU record of `body`, its peak memory with each Git process apart, and the peak above `base`.
export async function measured<T>(task: string, s: Session, sampler: Sampler, label: string, base: number, body: () => Promise<T>): Promise<{ value: T; grown: number }> {
  const cpu = cpuRecord(s.app.pid);
  const from = Date.now();
  const value = await body();
  const to = Date.now();
  cpu(`${task} ${label}`);
  const p = await peak(sampler, from, to);
  console.log(`OBSERVATION ${task}: memory ${label}: peak Arbareto ${mib(p.bytes)} MiB, minus the base ${mib(p.bytes - base)} MiB; Git apart, peak ${mib(p.git)} MiB; split MiB: ${p.split}`);
  return { value, grown: p.bytes - base };
}

// ---- Git's own time ----

// The wall time of one Git process with `fixtureEnv`, from spawn to exit, and its stdout.
export function gitRun(repo: string, args: string[], input?: Uint8Array): { ms: number; out: Buffer } {
  const started = performance.now();
  const proc = Bun.spawnSync([fixtureGitPath(GIT!), ...args], { cwd: ownedPath(FIXTURE_ROOT, relative(FIXTURE_ROOT, repo)), env: fixtureEnv(FIXED_TIMESTAMPS), stdin: input ?? "ignore", stdout: "pipe", stderr: "pipe", maxBuffer: 256 * MIB });
  const ms = performance.now() - started;
  if (proc.exitCode !== 0) throw new Error(`git ${args.join(" ")} exited ${proc.exitCode}: ${proc.stderr.toString()}`);
  return { ms, out: proc.stdout };
}

// ---- The packaged app ----

// `ipc` is null when the session runs without the CDP `Network` domain.
export type Session = { app: OwnedProcess; c: Cdp; ipc: IpcLog | null };
export function ipcOf(s: Session): IpcLog {
  if (s.ipc === null) throw new Error("the session runs without the CDP Network domain");
  return s.ipc;
}
// T069 instrument control: one `Network.enable` with these bounds, and no `Network` domain in a case that reads no IPC call. The cases read only small bodies.
const NETWORK_BUFFERS = { maxTotalBufferSize: 16 * MIB, maxResourceBufferSize: 2 * MIB };

// The describe-level hooks, the skip reason, and the session steps (history-revert-perf.test.ts).
export function packaged() {
  const owned = new Set<OwnedProcess>();
  const sockets = new Set<Cdp>();
  const stopOwned = async () => {
    for (const c of sockets) c.close();
    sockets.clear();
    for (const app of owned) {
      owned.delete(app);
      app.stop();
      if ((await waitExit(app)) === null) throw new Error(`the app PID ${app.pid} did not exit within ${WAIT_MS} ms of the end`);
      console.log(`STOPPED ${TASK}: ${app.pid}`);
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
  const others = installed === null ? [] : processEntries().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
  const reason =
    installed === null ? (discovery as { skip: string }).skip
    : GIT === null ? "Git executable absent"
    : process.env.ARBARETO_LIVE_INPUT !== undefined ? "ARBARETO_LIVE_INPUT is set; T040 sends CDP input only"
    : others.length > 0 ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}`
    : null;
  if (reason !== null) console.log(`SKIP ${TASK} app: ${reason}`);

  const uia = async <T>(pid: number, name: string, type: number | undefined, body: (element: Element) => T, ms = MAX_WAIT_MS): Promise<T> => {
    const found = await findWithin(pid, name, type, ms);
    try {
      return body(found);
    } finally {
      found.release();
    }
  };
  let starts = 0;
  // Opens `repo` in History and waits for the row of `first`, the newest commit. `network` false starts no CDP `Network` domain.
  // `prepare` changes the test-owned environment before the start. `onPage` runs before the repository opens.
  // `historyLimit` is the exact text of a History that refuses the repository. It replaces the row, and no filter warm-up runs.
  async function session(label: string, repo: string, top: string, first: string, network = true, hooks: { prepare?: (env: AppEnv) => void; onPage?: (c: Cdp, pid: number) => Promise<unknown>; historyLimit?: string } = {}): Promise<Session> {
    if (!isAbsolute(repo) || relative(FIXTURE_ROOT, repo).startsWith("..")) throw new Error(`the repository is outside the fixture root: ${repo}`);
    const left = processEntries().filter((r) => r.name.toLowerCase() === installed!.mainBinaryName.toLowerCase());
    if (left.length > 0) throw new Error(`another-instance: ${installed!.mainBinaryName} runs as PID ${left.map((r) => r.pid).join(", ")}`);
    const env = appEnv(fixtureDir(`${label}-${++starts}-app`), false);
    hooks.prepare?.(env);
    const port = freePort();
    env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    const app = startInstalledApp(installed!, env);
    owned.add(app);
    console.log(`STARTED ${TASK}: ${app.pid} ${label} port=${port} profile=${env.set.ARBARETO_PROFILE_ROOT}`);
    await selectGit(app.pid);
    const c = await connectPage(port, MAX_WAIT_MS);
    sockets.add(c);
    const ipc = network ? await watchIpc(c, undefined, NETWORK_BUFFERS) : null;
    console.log(`OBSERVATION ${TASK}: ${label}: the CDP Network domain is ${network ? `on, buffers ${js(NETWORK_BUFFERS)}` : "off"}`);
    await uia(app.pid, "Use this Git", undefined, invoke);
    await hooks.onPage?.(c, app.pid);
    await uia(app.pid, "Open folder… (Ctrl+O)", undefined, invoke);
    await uia(app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, repo));
    await uia(app.pid, "Select Folder", ControlType.Button, invoke);
    try {
      await until<string | null>(c, "the open repository", `document.querySelector('button[aria-keyshortcuts="Control+R"]')?.getAttribute('aria-label') ?? null`, (v) => v === `${basename(top)}, ${top}`, OPEN_WAIT_MS);
    } catch (e) {
      throw new Error(`${(e as Error).message} tree=${js(descendants(app.pid).map((r) => `${r.pid} ${r.name}`))}`);
    }
    expect(await c.evaluate<boolean>(PAGE)).toBe(true);
    if (await c.evaluate<boolean>(`document.querySelector('[data-view="history"]')?.hidden !== false`)) await uia(app.pid, HISTORY_VIEW, ControlType.Button, invoke);
    const limit = hooks.historyLimit;
    const history = limit === undefined ? `!!document.querySelector('[data-history-list] [role=option][data-row-id="${first}"]')` : `[...document.querySelectorAll('[data-view="history"] span')].some((e) => e.textContent === ${js(limit)})`;
    try {
      await until<boolean>(c, limit === undefined ? "the History rows" : "the History limit text", `document.querySelector('[data-view="history"]')?.hidden === false && ${history}`, (v) => v, OPEN_WAIT_MS);
    } catch (e) {
      console.log(`DIAGNOSIS ${TASK}: ${label}: the visible page text: ${js(await c.evaluate<string>("document.body.innerText.slice(0, 4000)").catch(String))}`);
      throw e;
    }
    if (limit !== undefined) return { app, c, ipc };
    // The first non-empty filter text costs one style and layout pass per session (012 research.md R7 "T046 harness faults"). It must not fall into an SC-005 window.
    await focusOn(c, filterField, "the History filter");
    await press(c, "x");
    await until<string>(c, "the x in the History filter", `${filterField}.value`, (v) => v === "x");
    await press(c, "Escape");
    await until<string>(c, "the empty History filter", `${filterField}.value`, (v) => v === "");
    return { app, c, ipc };
  }
  async function end(s: Session): Promise<void> {
    s.c.close();
    sockets.delete(s.c);
    s.app.stop();
    owned.delete(s.app);
    expect(await waitExit(s.app)).not.toBeNull();
  }
  // Selects the commit `oid` by keyboard: Home, then Down until the row. Each step waits for its selection.
  async function toCommit(s: Session, oid: string): Promise<void> {
    await focusOn(s.c, historyList, "the History list");
    await press(s.c, "Home");
    for (let i = 0, at = await s.c.evaluate<string | null>(selectedRow); i < 40 && at !== oid; i++) {
      await press(s.c, "ArrowDown");
      const before = at;
      at = await s.c.poll<string | null>(selectedRow, (v) => v !== before, 10_000);
    }
    await until<string | null>(s.c, `the selected commit ${oid}`, selectedRow, (v) => v === oid);
  }
  return { reason, session, end, toCommit };
}
