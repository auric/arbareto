// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 013 T069: the file tool budgets B1 to B8 (plan.md "Budgets", spec SC-010, FR-058) in the packaged app-folder copy (`ARBARETO_APP_DIR`). `Local: package`.
// The method is the 008 method (plan.md "Budgets" statistic): one app session per action, run 0 is the cold run, runs 1 to RUNS give the warm median, and one more run probes the 001 SC-005 input targets.
// B1 and B8 also bound every run, the cold run included. A median never includes the cold run. A miss is a product finding, not a reason to change a budget.
// Page timing: the `timeStamp` of the first keydown after `arm` to the first animation frame whose page holds the check (the 012 T046 method).
// Wall timing: `Date.now()` before the CDP or UIA call to an OS or IPC record on the same system clock. The call latency makes each wall time an upper bound.
// The cases drive the page through CDP and the native dialogs through UIA. They send no OS input and never move the pointer.
// The diff tool is the `sh` stub of file-tools-packaged.test.ts without a window. Open and Open this version act on `.bat` files, which `AssocIsDangerous` refuses before `ShellExecuteExW` (open_file.rs `run`), so no handler starts.
// Edit has no dangerous check, so it would start a real editor. No case sends Edit.
// Tasks.md T107: B1 is the first status render after the key, which is the spec FR-063 busy line. T103: the Save as case records the B6 split from the 018 command log.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { closeSync, cpSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { processCreationTime, terminateRecorded } from "../git/win32";
import { printOrigin } from "../origin";
import { FILE_TOOL_TEXT, saving } from "../../src/frontend/history/file-tools-text";
import { blobFilterProofArgs } from "../../src/git-service/commands";
import { appRequest } from "./autofetch-app";
import { connectPage, freePort, heapAfterGc, keyEvents, MOD, watchIpc, type Cdp, type IpcCall, type IpcLog } from "./cdp";
import { EVENT_THRESHOLD_MS, eventTimingPage, keyDurations } from "./event-timing";
import { appEnv, descendants, findInstalledApp, HISTORY_VIEW, powershellJson, PROBE_TIMEOUT_MS, processRecords, readAppFolder, SETTLED, startInstalledApp, WAIT_MS, waitExit, type OwnedProcess } from "./installed-app";
import { waitEnded, type Member } from "./merge-tool-fixture";
import { cpuRecord, gitRun } from "./path-tree-perf";
import { fullWindow, growth, median, mib, perfMemory, RETAIN_MS } from "./perf-memory";
import { close, ControlType, find, invoke, MAX_CALL_MS, MAX_WAIT_MS, setValue, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./event-timing.ts", "./installed-app.ts", "./uia.ts", "./perf-memory.ts", "./merge-tool-fixture.ts", "../git/win32.ts", "./autofetch-app.ts", "./path-tree-perf.ts"]) printOrigin(helper, import.meta.dir);
for (const source of ["../../src/frontend/app/Workbench.tsx", "../../src/frontend/history/file-tools-text.ts", "../../src/git-service/file-tools.ts", "../../src/git-service/commands.ts", "../../src-tauri/src/open_file.rs"]) printOrigin(source, import.meta.dir);

const TASK = "T069";
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const caseTimeout = (perRunMs: number) => 40 * STEP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS + (RUNS + 2) * perRunMs;
// Plan.md "Budgets": the warm median of 10 runs.
const RUNS = 10;
const STEP_LIMIT_MS = 60_000;
const ACTION_WAIT_MS = 120_000;
const WALK = 40;
const MIB = 1024 * 1024;
// The 001 probe interval during a workload (001 plan.md "Responsiveness metrics").
const PROBE_INTERVAL_MS = 100;

// ---- Budgets (plan.md "Budgets", fixed 2026-11-26) ----

const B1_BUSY_MS = 100;
const B2_TOOL_START_MS = 500;
const B3_EQUALITY_MS = 300;
const B4_SHELL_MS = 300;
const B5_VERSION_1_MIB_MS = 1_000;
const B5_VERSION_512_MIB_MS = 30_000;
const B6_SAVE_MS = 20_000;
const B7_REFRESH_MS = 1_500;
const B8_GONE_MS = 5_000;
const B8_SERVICE_BYTES = 64 * MIB;
// 001 SC-005 (spec FR-058).
const INPUT_P95_MS = 100;
const INPUT_MAX_MS = 500;
// src/contracts/limits.ts `REVISION_FILE_BYTES`: the copy stops above this size, so the B5 file has exactly this size.
const LARGE_BYTES = 512 * MIB;
// B6: 1,000 files with 100 MiB in total.
const SAVE_FILES = 1_000;
const SAVE_FILE_BYTES = Math.ceil((100 * MIB) / SAVE_FILES);
// Plan.md "0.1.8 speed and memory" 3a: the Git oracle runs the same `cat-file --filters --path` argv 50 times.
const ORACLE_RUNS = 50;
// The 018 command log keeps COMMAND_LOG_RECORDS (1,000) records, and one save adds more. A read every 2 s keeps each record of the save.
const LOG_POLL_MS = 2_000;

// ---- App texts ----

const OPEN_FOLDER = "Open folder… (Ctrl+O)";
const TRUST = "Trust";
const SERVICE_EXE = "arbareto-git.exe";
// src/frontend/history/file-tools-text.ts.
const NO_DIFFERENCE = "The versions are equal. Git opens no diff tool.";
const DANGEROUS_WORKING = "Windows marks this file type as unsafe to open. Use Edit or Show in Explorer.";
const DANGEROUS_VERSION = "Windows marks this file type as unsafe to open. Use Save as… to get a copy.";
const ONE_TOOL = "1 diff tool open";
const STOP_ITEM = "Stop tracking";
// src/frontend/history/HistoryView.tsx `specialParts`.
const CLEAN_LABEL = "Working directory, Working tree clean | Index, 0 staged";
// src/frontend/history/HistoryFilter.tsx `FILTER_LABEL`: the probe field. It searches on Enter only.
const PROBE_FIELD = "Filter commit messages";

// The stub diff tool of file-tools-packaged.test.ts in its `sleep` mode: it writes its Windows PID to `<dir>/<msys pid>`, then waits until the Job ends it.
const STUB = `#!/bin/sh
dir="$1"; shift
cat /proc/$$/winpid > "$dir/$$.tmp" && mv "$dir/$$.tmp" "$dir/$$"
sleep 120
exit 0
`;
const slashed = (path: string) => path.replaceAll("\\", "/");
const js = (value: unknown) => JSON.stringify(value);
const r1 = (x: number) => Math.round(x * 10) / 10;
// FILETIME: 100 ns units since 1601-01-01 UTC.
const fileTimeMs = (t: bigint) => Number((t - 116_444_736_000_000_000n) / 10_000n);

async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  for (const params of keyEvents(name, modifiers, { typed: true })) await c.send("Input.dispatchKeyEvent", params);
}
// The probe key types one `x` (cdp.ts `KEYS` holds no letter with a text).
async function typeX(c: Cdp): Promise<void> {
  await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: "x", code: "KeyX", windowsVirtualKeyCode: 0x58, modifiers: 0, text: "x", unmodifiedText: "x" });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: "x", code: "KeyX", windowsVirtualKeyCode: 0x58, modifiers: 0 });
}
async function shiftDown(c: Cdp, n: number): Promise<void> {
  for (let i = 0; i < n; i++) await press(c, "ArrowDown", MOD.Shift);
}

// ---- Page expressions ----

const footer = `document.querySelector('[data-slot=status-region] footer')`;
const statusTexts = `[...((${footer})?.querySelectorAll('[role=status]') ?? [])].map((e) => e.textContent.trim())`;
// A status cell that renders after `arm`, so a text equal to the one of the run before still needs a new render (the 010 T018 method).
const statusShown = (text: string) => `[...((${footer})?.querySelectorAll('[role=status]') ?? [])].some((e) => e.textContent.trim() === ${js(text)} && window.__t069.changed.has(e))`;
// Tasks.md T107: B1 holds only on the exact busy text of the action (spec FR-063). The first match goes to `matched`.
const busyShown = (text: string) => `(() => { const e = [...((${footer})?.querySelectorAll('[role=status]') ?? [])].find((e) => e.textContent.trim() === ${js(text)} && window.__t069.changed.has(e)); if (e === undefined) return false; window.__t069.matched ??= e.textContent.trim(); return true; })()`;
const CLOSE_TOOLS = `[...((${footer})?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Close') ?? null`;
const toolsOpen = `(${CLOSE_TOOLS})?.parentElement?.querySelector('span')?.textContent ?? null`;
const historyList = `document.querySelector('[data-history-list]')`;
const selectedRow = `(document.querySelector('[data-history-list] [role=option][aria-selected=true]')?.dataset.rowId ?? null)`;
const headRow = `(document.querySelector('[data-history-list] [role=option] .badge')?.closest('[role=option]')?.dataset.rowId ?? null)`;
const fileRow = (name: string, status: string) => `document.querySelector(${js(`[data-section=changedFiles] [role=treeitem][aria-label="${name}, ${status}"]`)})`;
const firstFile = `document.querySelector('[data-section=changedFiles] [role=treeitem]')`;
const openOf = (selector: string) => `[...document.querySelectorAll(${js(selector)})].filter((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))`;
const MENU = `${openOf("[role=menu]")}[0]`;
const FOCUSED_ITEM = `document.activeElement?.closest('[role=menuitem]')?.querySelector('[data-slot=menu-label]')?.textContent ?? null`;
const renameDialog = `(() => { const d = ${openOf("[role=dialog]")}[0]; return !!d && d.querySelector('[data-slot=dialog-title]')?.textContent === 'Rename / move'; })()`;
const renameField = `document.querySelector('[role=dialog] input')`;
// HistoryView.tsx: the Working directory and Index rows hold the status counts.
const working = `['working-directory', 'index'].map((id) => document.querySelector('[data-history-list] [role=option][data-row-id="' + id + '"]')?.getAttribute('aria-label') ?? '').join(' | ')`;
const filterField = `document.querySelector('input[aria-label=${js(PROBE_FIELD)}]')`;
const FACTS = `(() => {
  const text = (e) => (e?.textContent ?? '').trim().slice(0, 300);
  const a = document.activeElement;
  return { active: a === null ? null : (a.getAttribute('aria-label') ?? a.tagName + ' ' + text(a).slice(0, 60)), status: text(${footer}), menus: [...document.querySelectorAll('[role=menu]')].map(text), dialogs: [...document.querySelectorAll('[role=dialog],[role=alertdialog]')].map(text), selected: ${selectedRow}, working: ${working} };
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

// ---- Page timing (the 012 T046 `arm`, with the 010 T018 status observer) ----

const PAGE = `(() => {
  if (window.__t069 !== undefined) return true;
  ${eventTimingPage("__t069")}
  window.__t069Keys = [];
  addEventListener('keydown', (e) => { if (e.target?.getAttribute?.('aria-label') === ${js(PROBE_FIELD)}) window.__t069Keys.push(e.timeStamp); }, { capture: true });
  window.__t069 = {
    changed: new Set(),
    observer: null,
    arm(checks, limit) {
      const armed = performance.now();
      let start = null;
      const onInput = (e) => { if (start === null) start = e.timeStamp; };
      addEventListener('keydown', onInput, { capture: true });
      this.changed = new Set();
      this.matched = null;
      this.observer?.disconnect();
      const region = document.querySelector('[data-slot=status-region]');
      this.observer = new MutationObserver((records) => { const add = (e) => { if (e) this.changed.add(e); }; for (const r of records) { add((r.target.nodeType === 1 ? r.target : r.target.parentElement)?.closest('[role=status]')); for (const n of r.addedNodes) { if (n.nodeType !== 1) continue; add(n.closest('[role=status]')); n.querySelectorAll('[role=status]').forEach(add); } } });
      if (region !== null) this.observer.observe(region, { subtree: true, childList: true, characterData: true });
      const done = checks.map(() => null);
      this.value = null;
      const end = (ok, why) => {
        removeEventListener('keydown', onInput, { capture: true });
        this.observer?.disconnect();
        const times = done.map((t) => (t === null || start === null ? null : t - start));
        const valid = ok && start >= armed && times.every((t) => t !== null && t >= 0);
        this.value = { ok: valid, why: valid ? null : why ?? 'the event time lies before arm or after a check', times };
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
async function arm(c: Cdp, checks: string[], limit = STEP_LIMIT_MS): Promise<void> {
  for (const check of checks) new Function(`return (${check});`);
  await c.evaluate(`window.__t069.arm([${checks.map((check) => `() => (${check})`).join(", ")}], ${limit})`);
}
async function armed(c: Cdp, limit = STEP_LIMIT_MS): Promise<number[]> {
  const r = (await until<{ ok: boolean; why: string | null; times: (number | null)[] } | null>(c, "the timed step", "window.__t069.value", (v) => v !== null, limit + 5_000))!;
  if (!r.ok) throw new Error(`a timed step is not valid: ${js(r)} ${js(await c.evaluate<unknown>(FACTS))}`);
  return r.times as number[];
}
async function busyRecord(c: Cdp, action: string, run: number, ms: number): Promise<void> {
  console.log(`OBSERVATION ${TASK}: ${action} run ${run}: B1 ${r1(ms)} ms on the busy text ${js(await c.evaluate<string | null>("window.__t069.matched"))}`);
}

// ---- 001 SC-005 inputs (W3C Event Timing, event-timing.ts) ----

type Inputs = { p95: number; max: number };
// 001 plan.md "Responsiveness metrics": the nearest-rank p95.
const p95 = (xs: number[]) => xs.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(0.95 * xs.length) - 1)]!;
// `trigger` starts the action. Then a probe key goes to the History filter every PROBE_INTERVAL_MS until `finish` resolves.
// A modal dialog makes the filter inert. A probe key goes only while the filter holds the focus.
async function probing(c: Cdp, label: string, trigger: () => Promise<void>, finish: () => Promise<unknown>): Promise<Inputs> {
  await c.evaluate("(window.__t069Keys = [], window.__t069Events = [], true)");
  await trigger();
  let finished = false;
  const ending = finish();
  ending.then(
    () => void (finished = true),
    () => void (finished = true),
  );
  while (!finished) {
    if (await c.evaluate<boolean>(`(${filterField}?.focus(), document.activeElement === ${filterField})`)) await typeX(c);
    await Bun.sleep(PROBE_INTERVAL_MS);
  }
  await ending;
  if (await c.evaluate<boolean>(`(${filterField}?.value.length ?? 0) > 0`)) {
    await focusOn(c, filterField, "the History filter");
    await press(c, "Escape");
  }
  const { durations: measured, late } = await keyDurations(c, "__t069");
  if (measured.length === 0) throw new Error(`${label}: no probe input reached the History filter`);
  const durations = measured.map((d) => d ?? EVENT_THRESHOLD_MS);
  const r = { p95: p95(durations), max: Math.max(...durations) };
  console.log(`OBSERVATION ${TASK}: SC-005 ${label}: ${durations.length} inputs, ${measured.filter((d) => d === null).length} below ${EVENT_THRESHOLD_MS} ms (null), ${late} late, p95 at most ${r.p95} ms, max at most ${r.max} ms`);
  return r;
}

// ---- Records: CPU seconds and process-tree private bytes (no budget; tests/windows/commit-menu-perf.test.ts:334-349) ----

type ProcessUsage = { pid: number; name: string; privateBytes: number; type: string | null };
type Usage = { cpu: number; privateBytes: number; processes: number; list: ProcessUsage[] };
// The tree rule of tests/windows/measure-ram-split.ps1: a child starts after its parent. Get-Process gives TotalProcessorTime and PrivateMemorySize64.
function usage(rootPid: number): Usage {
  return powershellJson(`$all = Get-CimInstance Win32_Process
$tree = [System.Collections.Generic.List[object]]::new(); $root = $all | Where-Object ProcessId -eq ${rootPid}
if ($root) { $tree.Add($root) }
for ($i = 0; $i -lt $tree.Count; $i++) { $p = $tree[$i]; $all | Where-Object { $_.ParentProcessId -eq $p.ProcessId -and $_.ProcessId -ne $p.ProcessId -and $_.CreationDate -ge $p.CreationDate } | ForEach-Object { $tree.Add($_) } }
$cpu = 0.0; $bytes = [int64]0; $list = [System.Collections.Generic.List[object]]::new()
foreach ($p in $tree) {
  $gp = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
  if ($gp) {
    $cpu += $gp.TotalProcessorTime.TotalSeconds; $bytes += [int64]$gp.PrivateMemorySize64
    $type = $null
    if ($p.Name -eq 'msedgewebview2.exe') { $type = if ("$($p.CommandLine)" -match '(?:^|\\s)--type=([^\\s"]+)') { $Matches[1] } else { 'none' } }
    $list.Add([ordered]@{ pid = [int]$p.ProcessId; name = $p.Name; privateBytes = [int64]$gp.PrivateMemorySize64; type = $type })
  }
}
ConvertTo-Json -Compress -Depth 4 -InputObject ([ordered]@{ cpu = $cpu; privateBytes = $bytes; processes = $tree.Count; list = @($list) })`) as Usage;
}
const processLine = (u: Usage) => u.list.map((p) => `${p.pid} ${p.name}${p.type === null ? "" : `(${p.type})`} ${p.privateBytes}`).join("; ");

// ---- The 018 command log (contract Δ1 `readCommandLog`; src/contracts/command-log.ts) ----

type CommandRecord = { sequence: number; startedAt: number; arguments: string[]; hiddenArguments: number; hiddenCharacters: number[]; end: string; exitCode: number | null; durationMs: number | null };
type LogPage = { records: CommandRecord[]; cut: boolean; firstSequence: number; lastSequence: number };
async function readLog(c: Cdp, after: number): Promise<LogPage> {
  const reply = await appRequest<LogPage>(c, "readCommandLog", { after });
  if (reply.state !== "succeeded") throw new Error(`readCommandLog: ${js(reply)}`);
  const page = reply.result!;
  if (page.cut) throw new Error(`readCommandLog after ${after} is cut: ${js({ first: page.firstSequence, last: page.lastSequence, records: page.records.length })}`);
  return page;
}
// Every record after `after`, read again while it runs. A record leaves the ring only after COMMAND_LOG_RECORDS newer records, so a drop throws.
function commandRecords(c: Cdp, after: number): { end: () => Promise<CommandRecord[]> } {
  const seen = new Map<number, CommandRecord>();
  let cursor = after;
  const read = async () => {
    const page = await readLog(c, cursor);
    if (page.firstSequence > cursor + 1 && page.firstSequence <= page.lastSequence) throw new Error(`the command log dropped records ${cursor + 1} to ${page.firstSequence - 1}`);
    for (const r of page.records) seen.set(r.sequence, r);
    const open = [...seen.values()].filter((r) => r.end === "running").map((r) => r.sequence);
    cursor = open.length > 0 ? Math.min(...open) - 1 : page.lastSequence;
  };
  let stop = false;
  let failure: unknown = null;
  const loop = (async () => {
    while (!stop) {
      await Bun.sleep(LOG_POLL_MS);
      if (!stop) await read();
    }
  })().catch((e: unknown) => void (failure = e));
  return {
    end: async () => {
      stop = true;
      await loop;
      if (failure !== null) throw failure;
      await read();
      return [...seen.values()].toSorted((a, b) => a.sequence - b.sequence);
    },
  };
}

const { startSampler, samplesWriter, memoryLine } = perfMemory(TASK);

// ---- The series: run 0 cold, runs 1 to RUNS warm, run RUNS + 1 the SC-005 probe ----

type Measure = { name: string; budget: number; every: boolean };
type RunResult = Record<string, number>;
// `once(run, probe)` returns the measures of a timed run, or the SC-005 inputs of the probe run.
async function series(action: string, rootPid: number, measures: Measure[], once: (run: number, probe: boolean) => Promise<RunResult | Inputs>): Promise<string[]> {
  const failures: string[] = [];
  const runs: RunResult[] = [];
  for (let run = 0; run <= RUNS + 1; run++) {
    const probe = run === RUNS + 1;
    console.log(`STEP ${TASK} ${action} run ${run}${probe ? " (SC-005 probe)" : ""} ${new Date().toISOString()}`);
    const before = usage(rootPid);
    const r = await once(run, probe);
    const after = usage(rootPid);
    console.log(`RECORD ${TASK}: ${action} run ${run}: CPU ${(after.cpu - before.cpu).toFixed(2)} s; private bytes before ${before.privateBytes} after ${after.privateBytes} (${before.processes} -> ${after.processes} processes); after: ${processLine(after)}`);
    if (probe) {
      const inputs = r as Inputs;
      if (inputs.p95 > INPUT_P95_MS || inputs.max > INPUT_MAX_MS) failures.push(`${action}: SC-005 ${js(inputs)}`);
      continue;
    }
    const values = r as RunResult;
    console.log(`OBSERVATION ${TASK}: ${action} run ${run} (${run === 0 ? "cold" : "warm"}): ${measures.map((m) => `${m.name} ${r1(values[m.name]!)}`).join(", ")}`);
    runs.push(values);
    for (const m of measures) if (m.every && values[m.name]! > m.budget) failures.push(`${action} run ${run}: ${m.name} ${r1(values[m.name]!)} > ${m.budget}`);
  }
  for (const m of measures) {
    const warm = runs.slice(1).map((v) => v[m.name]!);
    const med = median(warm);
    console.log(`OBSERVATION ${TASK}: ${action}: ${m.name}: cold ${r1(runs[0]![m.name]!)}, warm ${js(warm.map(r1))}, median ${r1(med)}, budget ${m.budget}${m.every ? " (also every run)" : ""}`);
    if (med > m.budget) failures.push(`${action}: ${m.name} median ${r1(med)} > ${m.budget}`);
  }
  return failures;
}

describe.skipIf(process.platform !== "win32")("T069 packaged file tool budgets", () => {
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
      console.log(`STOPPED ${TASK}: ${app.pid}`);
    }
    // The fixture root holds the stub, so its removal needs every stub process gone.
    for (const m of await waitEnded(tools.splice(0), WAIT_MS)) {
      console.log(`LEFT ${TASK}: PID ${m.pid} ${m.name} still runs`);
      terminateRecorded(m.pid, m.created!);
    }
  };
  afterEach(stopOwned, 3 * WAIT_MS + PROBE_TIMEOUT_MS);
  afterAll(async () => {
    await stopOwned();
    close();
  }, 3 * WAIT_MS + PROBE_TIMEOUT_MS);
  useFixtureRoot();

  const appDir = process.env.ARBARETO_APP_DIR ? null : "missing capability app-folder: set ARBARETO_APP_DIR to the copied app folder (research.md R7 T041)";
  const discovery = appDir === null ? findInstalledApp(readAppFolder) : { skip: appDir };
  const installed = "app" in discovery ? discovery.app : null;
  const others = installed === null ? [] : processRecords().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
  const reason =
    installed === null
      ? (discovery as { skip: string }).skip
      : GIT === null
        ? "Git executable absent"
        : process.env.ARBARETO_LIVE_INPUT !== undefined
          ? "ARBARETO_LIVE_INPUT is set; T069 sends CDP input only"
          : others.length > 0
            ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}`
            : null;
  if (reason !== null) console.log(`SKIP ${TASK} app: ${reason}`);

  const g = (repo: string, args: string[], env: Record<string, string> = {}) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, { env }).toString("utf8");
  const rev = (repo: string, name: string) => g(repo, ["rev-parse", "--verify", "--end-of-options", `${name}^{commit}`]).trim();

  // ---- Fixtures ----

  type World = { repo: string; cx: string | null; c1: string; stubDir: string };
  let builds = 0;
  // p0 adds a.txt and run.bat. c1 changes both and adds `extra`. HEAD is main at c1, and the worktree is clean.
  // With `alone`, the commit cx between p0 and c1 adds `extra`, so c1 lists a.txt and run.bat only.
  // An `extra` value is a byte count: the file holds that many bytes of repeated text with its name in front, so each blob differs.
  function build(name: string, extra: Record<string, number> = {}, alone = false): World {
    const root = fixtureDir(`${name}-${++builds}`);
    const repo = join(root, "repo");
    mkdirSync(repo, { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) g(repo, ["config", key, value]);
    const built = performance.now();
    const lines = (prefix: string, upper = 0) => Array.from({ length: 20 }, (_, i) => `${i + 1 === upper ? prefix.toUpperCase() : prefix}${i + 1}\n`).join("");
    let day = 0;
    const commit = (files: Record<string, string>, message: string) => {
      for (const [path, text] of Object.entries(files)) writeFileSync(join(repo, path), text);
      g(repo, ["add", "-A"]);
      const date = `2026-01-0${++day}T00:00:00+0000`;
      g(repo, ["commit", "-q", "--no-verify", "-m", message], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      return rev(repo, "HEAD");
    };
    commit({ "a.txt": lines("a"), "run.bat": "@exit /b 0\r\n" }, "p0");
    const block = Buffer.alloc(MIB, "0123456789abcdef file tool perf line\r\n");
    for (const [path, size] of Object.entries(extra)) {
      const fd = openSync(join(repo, path), "w");
      try {
        const head = Buffer.from(`${path}\r\n`);
        writeSync(fd, head, 0, Math.min(head.length, size), 0);
        for (let at = head.length; at < size; at += MIB) writeSync(fd, block, 0, Math.min(MIB, size - at), at);
      } finally {
        closeSync(fd);
      }
    }
    const cx = alone ? commit({}, "cx") : null;
    const c1 = commit({ "a.txt": lines("a", 5), "run.bat": "@exit /b 1\r\n" }, "c1");
    const stubDir = join(root, "stub");
    mkdirSync(join(stubDir, "ready"), { recursive: true });
    writeFileSync(join(stubDir, "stub.sh"), STUB);
    console.log(`OBSERVATION ${TASK}: fixture ${name}: ${Object.keys(extra).length + 2} files in c1, built in ${((performance.now() - built) / 1000).toFixed(1)} s`);
    return { repo, cx, c1, stubDir };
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
  // The diff tool `arb` is the stub in the owned global configuration. A global value is no repository program, so no trust prompt runs for it.
  async function session(label: string, w: World): Promise<Session> {
    if (!isAbsolute(w.repo) || relative(FIXTURE_ROOT, w.repo).startsWith("..")) throw new Error(`the repository is outside the fixture root: ${js(w.repo)}`);
    const left = processRecords().filter((r) => r.name.toLowerCase() === installed!.mainBinaryName.toLowerCase());
    if (left.length > 0) throw new Error(`another-instance: ${installed!.mainBinaryName} runs as PID ${left.map((r) => r.pid).join(", ")}`);
    const top = g(w.repo, ["rev-parse", "--show-toplevel"]).trim();
    const env = appEnv(fixtureDir(`${label}-${++starts}-app`), false);
    g(w.repo, ["config", "--file", env.set.GIT_CONFIG_GLOBAL, "diff.tool", "arb"]);
    g(w.repo, ["config", "--file", env.set.GIT_CONFIG_GLOBAL, "difftool.arb.cmd", `sh '${slashed(join(w.stubDir, "stub.sh"))}' '${slashed(join(w.stubDir, "ready"))}' "$LOCAL" "$REMOTE"`]);
    const port = freePort();
    env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    const app = startInstalledApp(installed!, env);
    owned.add(app);
    console.log(`STARTED ${TASK}: ${app.pid} ${label} port=${port} profile=${env.set.ARBARETO_PROFILE_ROOT}`);
    await uia(app.pid, "Select Git", ControlType.Button, invoke);
    const c = await connectPage(port, MAX_WAIT_MS);
    sockets.add(c);
    const ipc = await watchIpc(c);
    await uia(app.pid, "Use this Git", undefined, invoke);
    await uia(app.pid, OPEN_FOLDER, undefined, invoke);
    await uia(app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, w.repo));
    await uia(app.pid, "Select Folder", ControlType.Button, invoke);
    await until<string | null>(c, "the open repository", `document.querySelector('button[aria-keyshortcuts="Control+R"]')?.getAttribute('aria-label') ?? null`, (v) => v === `${basename(top)}, ${top}`, ACTION_WAIT_MS);
    expect(await c.evaluate<boolean>(PAGE)).toBe(true);
    if (await c.evaluate<boolean>(`document.querySelector('[data-view="history"]')?.hidden !== false`)) await uia(app.pid, HISTORY_VIEW, ControlType.Button, invoke);
    await until<boolean>(c, "the History rows", `document.querySelector('[data-view="history"]')?.hidden === false && ${headRow} === ${js(w.c1)}`, (v) => v, ACTION_WAIT_MS);
    // The first non-empty filter text costs one style and layout pass per session (012 research.md R7 "T046 harness faults"). It must not fall into an SC-005 window.
    await focusOn(c, filterField, "the History filter");
    await typeX(c);
    await until<string>(c, "the x in the History filter", `${filterField}.value`, (v) => v === "x");
    await press(c, "Escape");
    await until<string>(c, "the empty History filter", `${filterField}.value`, (v) => v === "");
    return { app, c, ipc, w };
  }
  async function end(s: Session): Promise<void> {
    s.c.close();
    sockets.delete(s.c);
    s.app.stop();
    owned.delete(s.app);
    expect(await waitExit(s.app)).not.toBeNull();
  }
  // The file-tools-packaged.test.ts `toFile` steps for the wide and narrow layout profiles.
  async function toFile(s: Session, name: string, status = "modified", oid = s.w.c1): Promise<void> {
    await focusOn(s.c, historyList, "the History list");
    await press(s.c, "Home");
    for (let i = 0, at = await s.c.evaluate<string | null>(selectedRow); i < WALK && at !== oid; i++) {
      await press(s.c, "ArrowDown");
      const before = at;
      at = await s.c.poll<string | null>(selectedRow, (v) => v !== before, 10_000);
    }
    await until<string | null>(s.c, `the selected commit ${oid}`, selectedRow, (v) => v === oid);
    const profile = await s.c.evaluate<string | null>(`document.querySelector('[data-profile]')?.dataset.profile ?? null`);
    if (profile !== "wide" && profile !== "narrow") throw new Error(`layout profile ${js(profile)}: T069 needs the wide or narrow profile (profiles.ts \`Profile\`)`);
    await focusOn(s.c, fileRow(name, status), `the file row ${name}`);
    await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
  }
  type Reply = { state: string; code?: string; result?: { reason?: string; saved?: number } };
  async function replyOf(s: Session, command: string, n: number): Promise<Reply> {
    const calls = await s.ipc.wait(command, n, ACTION_WAIT_MS);
    return s.ipc.body<Reply>(calls[n - 1]!);
  }
  // The renderer receives the reply at the CDP `loadingFinished` time: `wallTime` of the request plus the monotonic duration.
  function replyWall(s: Session, call: IpcCall): number {
    const t = s.ipc.calls().findLast((x) => x.requestId === call.requestId);
    if (t === undefined || t.end === null) throw new Error(`no timing for ${call.command}`);
    return (t.wall + (t.end - t.sent)) * 1000;
  }
  // Plan.md D4: the trust action `open` asks while the repository is untrusted, and one approval covers the repository.
  // The priming press uses another action than the measured one, so run 0 stays the first run of its action after the app start.
  async function trustByOpen(s: Session, version: "working" | "revision"): Promise<void> {
    await toFile(s, "run.bat");
    const n = s.ipc.finished("open_file").length + 1;
    if (version === "working") await press(s.c, "F4", MOD.Shift);
    else await press(s.c, "F3", MOD.Ctrl);
    const first = await replyOf(s, "open_file", n);
    if (first.code === "TRUST_REQUIRED") {
      await uia(s.app.pid, TRUST, ControlType.Button, invoke);
      await replyOf(s, "open_file", n + 1);
    }
    console.log(`OBSERVATION ${TASK}: trust priming by ${version === "working" ? "Shift+F4" : "Ctrl+F3"} on run.bat: first reply ${first.code ?? first.state}`);
  }

  // ---- B1, B2, B8: F3 starts the diff tool; Close ends every process within 5 s ----

  test.skipIf(reason !== null)(
    `SC-010 B1, B2, B8: F3 shows the busy state within 100 ms and starts the Git process within 500 ms; Close ends every tool process within 5 s (median of ${RUNS}, B1 and B8 every run)`,
    async () => {
      const w = build("difftool");
      const s = await session("difftool", w);
      const ready = join(w.stubDir, "ready");
      try {
        const failures = await series("F3 difftool", s.app.pid, [
          { name: "B1 key to busy (ms)", budget: B1_BUSY_MS, every: true },
          { name: "B2 key to Git start (ms, upper bound)", budget: B2_TOOL_START_MS, every: false },
          { name: "B8 Close to every process gone (ms, upper bound)", budget: B8_GONE_MS, every: true },
        ], async (run, probe) => {
          await toFile(s, "a.txt");
          await until<string | null>(s.c, "no open tool", toolsOpen, (v) => v === null);
          let keyWall = 0;
          let inputs: Inputs | null = null;
          let busy = 0;
          if (probe) inputs = await probing(s.c, "F3", () => press(s.c, "F3"), () => until<string | null>(s.c, "the open tool count", toolsOpen, (v) => v === ONE_TOOL, ACTION_WAIT_MS));
          else {
            await arm(s.c, [busyShown(FILE_TOOL_TEXT.openingDifftool)]);
            keyWall = Date.now();
            await press(s.c, "F3");
            [busy] = await armed(s.c);
            await busyRecord(s.c, "F3 difftool", run, busy);
          }
          // The stub record. MSYS `sh` forks new Windows processes, so the Windows parent of the stub can be gone, and no parent walk reaches the app.
          let stub: number | undefined;
          for (const stop = performance.now() + ACTION_WAIT_MS; stub === undefined && performance.now() < stop; await Bun.sleep(20)) {
            const name = readdirSync(ready).find((f) => /^\d+$/.test(f));
            if (name !== undefined) stub = Number(readFileSync(join(ready, name), "utf8").trim());
          }
          if (stub === undefined) throw new Error(`no stub record within ${ACTION_WAIT_MS} ms`);
          for (const f of readdirSync(ready)) rmSync(join(ready, f));
          // The Git process that the app started: a git.exe child of an app process whose argv holds the `--tool=arb` item of commands.ts `difftoolArgs`.
          const records = processRecords();
          const app = new Set([s.app.pid, ...descendants(s.app.pid, records).filter((r) => [installed!.mainBinaryName.toLowerCase(), SERVICE_EXE].includes(r.name.toLowerCase())).map((r) => r.pid)]);
          const gits = records.filter((r) => r.name.toLowerCase() === "git.exe" && app.has(r.parent) && (r.commandLine ?? "").split(" ").includes("--tool=arb"));
          if (gits.length !== 1) throw new Error(`${gits.length} difftool Git processes below the app: ${js(gits.map((r) => `${r.pid} ${r.commandLine}`))}`);
          const git = gits[0]!;
          const tree = [git, ...descendants(git.pid, records)];
          if (!tree.some((r) => r.pid === stub)) tree.push(...records.filter((r) => r.pid === stub), ...descendants(stub, records));
          const members: Member[] = tree.map((r) => ({ pid: r.pid, name: r.name, created: processCreationTime(r.pid) }));
          tools.push(...members.filter((m) => m.created !== null));
          const created = members[0]!.created;
          if (created === null) throw new Error(`the Git process ${git.pid} ended before its record`);
          console.log(`TREE ${TASK}: ${js(members.map((m) => `${m.pid} ${m.name}`))}; stub ${stub}`);
          await until<string | null>(s.c, "the open tool count", toolsOpen, (v) => v === ONE_TOOL, ACTION_WAIT_MS);
          await focusOn(s.c, CLOSE_TOOLS, "the Close button");
          const closeWall = Date.now();
          await press(s.c, "Enter");
          const left = await waitEnded(members, B8_GONE_MS + WAIT_MS);
          const gone = Date.now() - closeWall;
          if (left.length > 0) throw new Error(`${left.length} tool processes still run ${gone} ms after Close: ${js(left.map((m) => `${m.pid} ${m.name}`))}`);
          await until<string | null>(s.c, "no open tool after Close", toolsOpen, (v) => v === null, ACTION_WAIT_MS);
          if (inputs !== null) return inputs;
          return { "B1 key to busy (ms)": busy, "B2 key to Git start (ms, upper bound)": fileTimeMs(created) - keyWall, "B8 Close to every process gone (ms, upper bound)": gone };
        });
        expect(failures).toEqual([]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(4 * STEP_LIMIT_MS),
  );

  // ---- B1, B3: the equality check of a working variant on a 1 MiB file ----

  test.skipIf(reason !== null)(
    `SC-010 B1, B3: Shift+Alt+F3 on a 1 MiB file equal to the working file gives the equal text within 300 ms (median of ${RUNS}, B1 every run)`,
    async () => {
      const w = build("equality", { "mid.txt": MIB });
      // A new modification time makes the index stat data stale, so `git diff --quiet` reads and hashes the working file (git-update-index(1) "racy" and stat checks).
      const file = join(w.repo, "mid.txt");
      writeFileSync(file, readFileSync(file));
      const later = new Date(Date.now() + 60_000);
      utimesSync(file, later, later);
      const s = await session("equality", w);
      try {
        const failures = await series("Shift+Alt+F3 equality", s.app.pid, [
          { name: "B1 key to busy (ms)", budget: B1_BUSY_MS, every: true },
          { name: "B3 key to the equal text (ms)", budget: B3_EQUALITY_MS, every: false },
        ], async (run, probe) => {
          await toFile(s, "mid.txt", "added");
          const n = s.ipc.finished("open_difftool").length + 1;
          const shown = statusShown(NO_DIFFERENCE);
          let r: RunResult | Inputs;
          // Check 0 is the busy line, check 1 the equal text.
          await arm(s.c, [busyShown(FILE_TOOL_TEXT.openingDifftool), shown]);
          if (probe) r = await probing(s.c, "Shift+Alt+F3", () => press(s.c, "F3", MOD.Shift | MOD.Alt), () => until<boolean>(s.c, "the equal text", "window.__t069.value !== null", (v) => v, ACTION_WAIT_MS));
          else {
            await press(s.c, "F3", MOD.Shift | MOD.Alt);
            const [busy, t] = await armed(s.c);
            await busyRecord(s.c, "Shift+Alt+F3 equality", run, busy!);
            r = { "B1 key to busy (ms)": busy!, "B3 key to the equal text (ms)": t! };
          }
          const reply = await replyOf(s, "open_difftool", n);
          expect({ code: reply.code, reason: reply.result?.reason }).toEqual({ code: "WORKBENCH_UNAVAILABLE", reason: "no-difference" });
          return r;
        });
        expect(failures).toEqual([]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(3 * STEP_LIMIT_MS),
  );

  // ---- B1, B4: Open (Shift+F4) to the shell call ----

  test.skipIf(reason !== null)(
    `SC-010 B1, B4: Shift+F4 on run.bat reaches the shell decision within 300 ms (median of ${RUNS}, B1 every run)`,
    async () => {
      const w = build("open");
      const s = await session("open", w);
      try {
        await trustByOpen(s, "revision");
        const failures = await series("Shift+F4 open", s.app.pid, [
          { name: "B1 key to busy (ms)", budget: B1_BUSY_MS, every: true },
          { name: "B4 key to the shell refusal text (ms, upper bound)", budget: B4_SHELL_MS, every: false },
        ], async (run, probe) => {
          await toFile(s, "run.bat");
          const n = s.ipc.finished("open_file").length + 1;
          // Check 0 is the busy line, check 1 the refusal.
          await arm(s.c, [busyShown(FILE_TOOL_TEXT.openingFile), statusShown(DANGEROUS_WORKING)]);
          let r: RunResult | Inputs;
          if (probe) r = await probing(s.c, "Shift+F4", () => press(s.c, "F4", MOD.Shift), () => until<boolean>(s.c, "the dangerous text", "window.__t069.value !== null", (v) => v, ACTION_WAIT_MS));
          else {
            await press(s.c, "F4", MOD.Shift);
            const [busy, t] = await armed(s.c);
            await busyRecord(s.c, "Shift+F4 open", run, busy!);
            r = { "B1 key to busy (ms)": busy!, "B4 key to the shell refusal text (ms, upper bound)": t! };
          }
          const reply = await replyOf(s, "open_file", n);
          expect({ code: reply.code, reason: reply.result?.reason }).toEqual({ code: "WORKBENCH_UNAVAILABLE", reason: "dangerous" });
          return r;
        });
        expect(failures).toEqual([]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(3 * STEP_LIMIT_MS),
  );

  // ---- B1, B5, B8 memory: Open this version (Ctrl+F3) of 1 MiB and 512 MiB ----

  for (const size of [MIB, LARGE_BYTES]) {
    const large = size === LARGE_BYTES;
    const budget = large ? B5_VERSION_512_MIB_MS : B5_VERSION_1_MIB_MS;
    test.skipIf(reason !== null)(
      `SC-010 B1, B5${large ? ", B8 memory" : ""}: Ctrl+F3 on a ${mib(size)} MiB .bat copies the version and reaches the shell decision within ${budget / 1000} s${large ? " with at most 64 MiB more service memory" : ""} (median of ${RUNS}, B1${large ? " and B8" : ""} every run)`,
      async () => {
        const name = large ? "huge.bat" : "mid.bat";
        const w = build(large ? "version-512" : "version-1", { [name]: size });
        const s = await session(large ? "version-512" : "version-1", w);
        const services = descendants(s.app.pid).filter((r) => r.name.toLowerCase() === SERVICE_EXE);
        if (services.length !== 1) throw new Error(`the app has ${services.length} ${SERVICE_EXE} processes`);
        const sampler = large ? startSampler(services[0]!.pid) : null;
        const writeSamples = samplesWriter(`t069-version-${mib(size)}`);
        try {
          await trustByOpen(s, "working");
          if (sampler !== null) await fullWindow(sampler);
          const measures: Measure[] = [
            { name: "B1 key to busy (ms)", budget: B1_BUSY_MS, every: true },
            { name: "B5 key to the version refusal text (ms, upper bound)", budget, every: false },
          ];
          if (large) measures.push({ name: "B8 service memory growth (bytes)", budget: B8_SERVICE_BYTES, every: true });
          const failures = await series(`Ctrl+F3 ${mib(size)} MiB`, s.app.pid, measures, async (run, probe) => {
            await toFile(s, name, "added");
            const n = s.ipc.finished("open_file").length + 1;
            // Check 0 is the busy line, check 1 the refusal.
            await arm(s.c, [busyShown(FILE_TOOL_TEXT.copyingVersion), statusShown(DANGEROUS_VERSION)], ACTION_WAIT_MS);
            const from = Date.now();
            let r: RunResult | Inputs;
            if (probe) r = await probing(s.c, `Ctrl+F3 ${mib(size)} MiB`, () => press(s.c, "F3", MOD.Ctrl), () => until<boolean>(s.c, "the dangerous version text", "window.__t069.value !== null", (v) => v, ACTION_WAIT_MS));
            else {
              await press(s.c, "F3", MOD.Ctrl);
              const [busy, t] = await armed(s.c, ACTION_WAIT_MS);
              await busyRecord(s.c, `Ctrl+F3 ${mib(size)} MiB`, run, busy!);
              r = { "B1 key to busy (ms)": busy!, "B5 key to the version refusal text (ms, upper bound)": t! };
            }
            const to = Date.now();
            const reply = await replyOf(s, "open_file", n);
            expect({ code: reply.code, reason: reply.result?.reason }).toEqual({ code: "WORKBENCH_UNAVAILABLE", reason: "dangerous" });
            if (sampler === null || probe) return r;
            const grown = await growth(sampler, from, to);
            writeSamples(sampler, run, "key", from, to, grown);
            console.log(memoryLine(`B8 Ctrl+F3 512 MiB, service tree`, run, grown, B8_SERVICE_BYTES));
            return { ...(r as RunResult), "B8 service memory growth (bytes)": grown.growth };
          });
          expect(failures).toEqual([]);
        } finally {
          await sampler?.stop();
          await end(s);
        }
      },
      caseTimeout(large ? 2 * ACTION_WAIT_MS + RETAIN_MS : 3 * STEP_LIMIT_MS),
    );
  }

  // ---- B1, B6: Save as of 1,000 files with 100 MiB ----

  test.skipIf(reason !== null)(
    `SC-010 B1, B6: Ctrl+S on ${SAVE_FILES} files with 100 MiB shows the busy line within 100 ms and saves within 20 s (median of ${RUNS}, B1 every run); the Git read time, the hand-off time, and the dialog time are records`,
    async () => {
      const width = String(SAVE_FILES - 1).length;
      const names = Array.from({ length: SAVE_FILES }, (_, i) => `${String(i).padStart(width, "0")}.bin`);
      const w = build("save", Object.fromEntries(names.map((n) => [n, SAVE_FILE_BYTES])), true);
      const s = await session("save", w);
      // Plan.md "0.1.8 speed and memory" 3a: the split of each timed run. The read time is the sum of the `cat-file` record durations of the save.
      const splits: { total: number; read: number; handoff: number }[] = [];
      let logged: string[] | null = null;
      try {
        await trustByOpen(s, "working");
        const failures = await series(`Ctrl+S ${SAVE_FILES} files`, s.app.pid, [
          { name: "B1 key to busy (ms)", budget: B1_BUSY_MS, every: true },
          { name: "B6 Select Folder to the save reply (ms, upper bound)", budget: B6_SAVE_MS, every: false },
        ], async (run, probe) => {
          // Home, Enter marks the first row, and Shift+Down extends the range (the 012 T046 `target` steps). Commit cx holds only these files.
          await toFile(s, names[0]!, "added", w.cx!);
          await press(s.c, "Home");
          await press(s.c, "Enter");
          await shiftDown(s.c, SAVE_FILES - 1);
          await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v);
          const n = s.ipc.finished("save_files").length + 1;
          const folder = fixtureDir(`save-run-${run}`);
          // Tasks.md T107: B1 is the busy line, which shows before the dialog opens (plan.md D12 "Busy line").
          await arm(s.c, [busyShown(saving(SAVE_FILES))]);
          const keyWall = Date.now();
          await press(s.c, "s", MOD.Ctrl);
          const button = await find(s.app.pid, "Select Folder", MAX_WAIT_MS, ControlType.Button);
          const dialog = Date.now() - keyWall;
          button.release();
          const [busy] = await armed(s.c);
          await busyRecord(s.c, "Save as", run, busy!);
          // User decision 2026-12-11 (plan.md "Budgets"): the dialog time is a record, not a budget. It holds the UIA search.
          console.log(`RECORD ${TASK}: Save as run ${run}: key to the UIA "Select Folder" button ${dialog} ms (upper bound; no budget)`);
          await uia(s.app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, folder));
          const log = probe ? null : commandRecords(s.c, (await readLog(s.c, Number.MAX_SAFE_INTEGER)).lastSequence);
          const cpu = probe ? null : cpuRecord(s.app.pid);
          const selectWall = Date.now();
          let inputs: Inputs | null = null;
          if (probe) inputs = await probing(s.c, "Save as", () => uia(s.app.pid, "Select Folder", ControlType.Button, invoke), () => replyOf(s, "save_files", n));
          else await uia(s.app.pid, "Select Folder", ControlType.Button, invoke);
          const call = (await s.ipc.wait("save_files", n, ACTION_WAIT_MS))[n - 1]!;
          cpu?.(`${TASK} Save as run ${run}, Select Folder to the reply`);
          const total = replyWall(s, call) - selectWall;
          if (log !== null) {
            const reads = (await log.end()).filter((r) => r.arguments.includes("cat-file") && r.arguments.includes("--filters"));
            const bad = reads.filter((r) => r.end !== "exited" || r.exitCode !== 0 || r.durationMs === null || r.hiddenArguments !== 0);
            if (reads.length !== SAVE_FILES || bad.length > 0) throw new Error(`the save logged ${reads.length} cat-file records, ${bad.length} not exited 0: ${js(bad.slice(0, 3))}`);
            const read = reads.reduce((sum, r) => sum + r.durationMs!, 0);
            const first = reads[0]!;
            const last = reads.at(-1)!;
            // `startedAt` is the service `Date.now()` and `durationMs` its rounded monotonic time, so each sum is exact to about 1 ms for each record.
            const span = last.startedAt + last.durationMs! - first.startedAt;
            const split = { total, read, handoff: span - read };
            splits.push(split);
            logged ??= first.arguments;
            console.log(`RECORD ${TASK}: Save as run ${run}: B6 ${r1(total)} ms; Git read (sum of ${reads.length} cat-file durations) ${read} ms = ${r1((100 * read) / total)}% of B6; hand-off (first read start to last read end, minus the read sum) ${split.handoff} ms; Select Folder to the first read ${first.startedAt - selectWall} ms; last read end to the reply ${r1(replyWall(s, call) - (last.startedAt + last.durationMs!))} ms`);
          }
          const reply = await s.ipc.body<Reply>(call);
          expect({ state: reply.state, saved: reply.result?.saved }).toEqual({ state: "succeeded", saved: SAVE_FILES });
          const saved = readdirSync(folder);
          const bytes = saved.reduce((sum, f) => sum + statSync(join(folder, f)).size, 0);
          expect({ files: saved.length, bytes }).toEqual({ files: SAVE_FILES, bytes: SAVE_FILES * SAVE_FILE_BYTES });
          rmSync(folder, { recursive: true });
          const heap = await heapAfterGc(s.c);
          console.log(`RECORD ${TASK}: Save as run ${run}: renderer heap after a forced garbage collection: used ${heap.usedSize} bytes, total ${heap.totalSize} bytes`);
          return inputs ?? { "B1 key to busy (ms)": busy!, "B6 Select Folder to the save reply (ms, upper bound)": total };
        });
        const warm = splits.slice(1);
        const read = median(warm.map((x) => x.read));
        const b6 = median(warm.map((x) => x.total));
        console.log(`RECORD ${TASK}: Save as split, warm median of ${warm.length}: B6 ${r1(b6)} ms; Git read ${r1(read)} ms (${r1((100 * read) / b6)}% of the B6 median); hand-off ${r1(median(warm.map((x) => x.handoff)))} ms`);
        // The oracle: the argv of commands.ts for the first file, equal to the logged argv of the save.
        const oid = g(w.repo, ["rev-parse", "--verify", "--end-of-options", `${w.cx!}:${names[0]!}`]).trim();
        const argv = blobFilterProofArgs(names[0]!, oid, g(w.repo, ["rev-parse", "--show-object-format"]).trim() as "sha1" | "sha256");
        expect(argv).toEqual(logged!);
        const times = Array.from({ length: ORACLE_RUNS }, () => gitRun(w.repo, argv).ms).toSorted((a, b) => a - b);
        console.log(`RECORD ${TASK}: Git oracle, ${ORACLE_RUNS} runs of ${js(argv)} from the test process: p10 ${r1(times[4]!)}, median ${r1(median(times))}, p90 ${r1(times[44]!)} ms; ${SAVE_FILES} x median ${r1(SAVE_FILES * median(times))} ms`);
        expect(failures).toEqual([]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(SAVE_FILES * 30 + 2 * ACTION_WAIT_MS),
  );

  // ---- B1, B7: Rename (F2) and Stop tracking to the refreshed Changes ----

  // HistoryView.tsx `specialParts` of the Git status after the action: a record with an index change is staged, every other record is a working change.
  function labelAfter(w: World, act: (copy: string) => void): string {
    const copy = join(fixtureDir(`oracle-${++builds}`), "repo");
    cpSync(w.repo, copy, { recursive: true });
    act(copy);
    const records = g(copy, ["status", "--porcelain=v2", "-z", "--untracked-files=all"]).split("\0").filter((x) => x !== "");
    let staged = 0;
    let changes = 0;
    for (let i = 0; i < records.length; i++) {
      const r = records[i]!;
      if (r.startsWith("? ")) changes++;
      else if (r.startsWith("1 ") || r.startsWith("2 ")) {
        if (r[2] !== ".") staged++;
        if (r[3] !== ".") changes++;
        // A `2` record carries its original path in the next NUL field.
        if (r.startsWith("2 ")) i++;
      } else throw new Error(`a status record outside the oracle cases: ${js(r)}`);
    }
    return `Working directory, ${changes === 0 ? "Working tree clean" : `${changes} ${changes === 1 ? "working change" : "working changes"}`} | Index, ${staged} staged`;
  }
  // The external restore, then F5 until the clean row (the 012 T046 rule).
  async function restore(s: Session): Promise<void> {
    g(s.w.repo, ["reset", "-q", "--hard", "HEAD"]);
    await focusOn(s.c, historyList, "the History list");
    await press(s.c, "F5");
    await until<boolean>(s.c, "the clean working row", `(${working}) === ${js(CLEAN_LABEL)} && ${SETTLED}`, (v) => v, ACTION_WAIT_MS);
  }

  test.skipIf(reason !== null)(
    `SC-010 B1, B7: F2 shows the rename dialog within 100 ms; the rename gives the refreshed Changes within 1.5 s (median of ${RUNS}, B1 every run)`,
    async () => {
      const w = build("rename");
      const after = labelAfter(w, (copy) => void g(copy, ["mv", "--", "a.txt", "renamed.txt"]));
      console.log(`OBSERVATION ${TASK}: rename label after the run ${js(after)}`);
      const s = await session("rename", w);
      try {
        await until<string>(s.c, "the clean working row", working, (v) => v === CLEAN_LABEL);
        const failures = await series("F2 rename", s.app.pid, [
          { name: "B1 F2 to the dialog (ms)", budget: B1_BUSY_MS, every: true },
          { name: "B7 Enter to the refreshed Changes (ms)", budget: B7_REFRESH_MS, every: false },
        ], async (_run, probe) => {
          await toFile(s, "a.txt");
          await arm(s.c, [renameDialog]);
          await press(s.c, "F2");
          const [dialog] = await armed(s.c);
          await until<boolean>(s.c, "the focus in the New path field", `document.activeElement === (${renameField}) && (${renameField}).value === 'a.txt'`, (v) => v);
          await s.c.evaluate(`(${renameField}).select(); true`);
          await s.c.send("Input.insertText", { text: "renamed.txt" });
          await until<string>(s.c, "the new path", `(${renameField}).value`, (v) => v === "renamed.txt");
          const refreshed = `(${working}) === ${js(after)}`;
          let r: RunResult | Inputs;
          await arm(s.c, [refreshed]);
          if (probe) r = await probing(s.c, "rename", () => press(s.c, "Enter"), () => until<boolean>(s.c, "the refreshed Changes", "window.__t069.value !== null", (v) => v, ACTION_WAIT_MS));
          else {
            await press(s.c, "Enter");
            const [t] = await armed(s.c);
            r = { "B1 F2 to the dialog (ms)": dialog!, "B7 Enter to the refreshed Changes (ms)": t! };
          }
          await armed(s.c);
          expect(g(w.repo, ["diff", "--cached", "--name-status", "-z", "-M"])).toBe("R100\0a.txt\0renamed.txt\0");
          await restore(s);
          return r;
        });
        expect(failures).toEqual([]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(4 * STEP_LIMIT_MS),
  );

  test.skipIf(reason !== null)(
    `SC-010 B1, B7: the Stop tracking menu item shows the busy state within 100 ms and gives the refreshed Changes within 1.5 s (median of ${RUNS}, B1 every run)`,
    async () => {
      const w = build("stop");
      const after = labelAfter(w, (copy) => void g(copy, ["rm", "-q", "--cached", "--", "a.txt"]));
      console.log(`OBSERVATION ${TASK}: stop tracking label after the run ${js(after)}`);
      const s = await session("stop", w);
      try {
        await until<string>(s.c, "the clean working row", working, (v) => v === CLEAN_LABEL);
        const failures = await series("Stop tracking", s.app.pid, [
          { name: "B1 menu item to busy (ms)", budget: B1_BUSY_MS, every: true },
          { name: "B7 menu item to the refreshed Changes (ms)", budget: B7_REFRESH_MS, every: false },
        ], async (run, probe) => {
          await toFile(s, "a.txt");
          await press(s.c, "F10", MOD.Shift);
          await until<boolean>(s.c, "the row menu", `!!(${MENU})`, (v) => v);
          for (let i = 0; i < 30 && (await s.c.evaluate<string | null>(FOCUSED_ITEM)) !== STOP_ITEM; i++) await press(s.c, "ArrowDown");
          await until<string | null>(s.c, `the focus on ${STOP_ITEM}`, FOCUSED_ITEM, (v) => v === STOP_ITEM);
          const refreshed = `(${working}) === ${js(after)}`;
          // Check 0 is the busy line, which holds the menu label (Workbench.tsx `fileMutation`). Check 1 is the result.
          await arm(s.c, [busyShown(STOP_ITEM), refreshed]);
          let r: RunResult | Inputs;
          if (probe) r = await probing(s.c, "Stop tracking", () => press(s.c, "Enter"), () => until<boolean>(s.c, "the refreshed Changes", "window.__t069.value !== null", (v) => v, ACTION_WAIT_MS));
          else {
            await press(s.c, "Enter");
            const [busy, t] = await armed(s.c);
            await busyRecord(s.c, "Stop tracking", run, busy!);
            r = { "B1 menu item to busy (ms)": busy!, "B7 menu item to the refreshed Changes (ms)": t! };
          }
          await armed(s.c);
          expect(g(w.repo, ["diff", "--cached", "--name-status", "-z"])).toBe("D\0a.txt\0");
          await restore(s);
          return r;
        });
        expect(failures).toEqual([]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(4 * STEP_LIMIT_MS),
  );

  // ---- Parts that this file does not run ----

  // Plan.md "Budgets" B2 and B3 WSL values (2 s and 1 s). A WSL run needs a distro fixture and runs alone (`Local: WSL`).
  test.skip("SC-010 B2, B3 WSL: the tool start within 2 s and the equality check within 1 s in a WSL repository", () => {});
  // Edit and Open with… reach a real handler or the Open with dialog on this PC. The T067 association exists only in Windows Sandbox.
  test.skip("SC-010 B4 Edit and Open with…: the key to the shell call", () => {});
});

