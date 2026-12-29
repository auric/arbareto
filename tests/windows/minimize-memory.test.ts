// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The minimized-state memory measurement of one app copy (memory study 2026-12, 001 tasks.md T432). `Local: package`. A measurement only: no budget applies.
// The case fails only on a harness error. It writes the samples and the phase summaries as JSON into ARBARETO_MEMORY_OUT_DIR.
// Phases: idle (30 s settle, then 60 s), minimized (5, 10, 30, and 60 s), and restored (5 and 30 s). Each sample holds the private bytes and the private working set of each process kind (measure-ram-split.ps1).
// The restore time runs from the UI Automation restore call to the first animation frame callback after it. It compares two wall clocks: Bun and the page `timeOrigin`.
// The case drives the app through UI Automation patterns and the WebView2 CDP endpoint. Minimize and restore use the UIA Window pattern.
// Packaged-run safety:
// - Never touch %LOCALAPPDATA%\Arbareto. The case runs only an app copy named by ARBARETO_APP_DIR. Without it, the case skips.
// - Never set ARBARETO_LIVE_INPUT. Send no OS input.
// - The dry-run ORIGIN line must name the ARBARETO_APP_DIR copy. The case refuses any other executable.
// - Each start uses a new profile folder below the fixture root (appEnv sets ARBARETO_PROFILE_ROOT).
// - The case enables no CDP `Network` domain, so no inspector buffer adds renderer memory.

import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { arch, release } from "node:os";
import { basename, isAbsolute, join, relative } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { processEntries } from "../git/win32";
import { printOrigin } from "../origin";
import { connectPage, freePort, type Cdp } from "./cdp";
import { appEnv, descendants, findInstalledApp, HOOK_LIMIT_MS, PROBE_TIMEOUT_MS, readAppFolder, selectGit, SETTLED, startInstalledApp, WAIT_MS, waitExit, type OwnedProcess } from "./installed-app";
import { KINDS, median, perfMemory, type Kind, type Sample } from "./perf-memory";
import { copyPerfFixture, ensurePerfFixture, PERF_M } from "./perf-fixtures";
import { close, ControlType, find, findWindow, invoke, MAX_CALL_MS, MAX_WAIT_MS, setValue, setWindowVisualState, windowVisualState, WindowVisualState, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./installed-app.ts", "./uia.ts", "./perf-memory.ts", "./perf-fixtures.ts"]) printOrigin(helper, import.meta.dir);

const TASK = "T432";
// 001 tasks.md T169 idle method: settle for 30 s, then sample for 60 s.
const SETTLE_MS = 30_000;
const IDLE_MS = 60_000;
const MINIMIZED_POINTS_MS = [5_000, 10_000, 30_000, 60_000];
const RESTORED_POINTS_MS = [5_000, 30_000];
// The length of the window that ends at each point. Its median is the point value (perf-memory.ts WINDOW_MS).
const POINT_WINDOW_MS = 5_000;
// The wait for one sample after a mark. A longer wait is a harness error.
const SAMPLE_WAIT_MS = 60_000;
const OPEN_WAIT_MS = 300_000;
const STEP_LIMIT_MS = 60_000;
const FRAME_WAIT_MS = 30_000;
const STATE_WAIT_MS = 10_000;
// The page stops its frame recorder after this many frames.
const MAX_FRAMES = 2_000;
const OPEN_FOLDER = "Open folder… (Ctrl+O)";

type MemorySample = Sample & { totalWorkingSetPrivate: number; workingSetPrivate: Record<Kind, number> };
type Mark = { name: string; timeMs: number; visibility: string };
const GROUPS = { tauri: ["shell"], service: ["service"], webView2: ["wvBrowser", "wvRenderer", "wvGpu", "wvOther"], git: ["git"], other: ["other"], total: [...KINDS] } as const satisfies Record<string, readonly Kind[]>;

const js = (value: unknown) => JSON.stringify(value);
const wall = () => performance.timeOrigin + performance.now();
// 001 plan.md "Responsiveness metrics": the nearest-rank p95.
const p95 = (xs: number[]) => xs.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(0.95 * xs.length) - 1)]!;

function groupsOf(bytes: Record<Kind, number>): Record<keyof typeof GROUPS, number> {
  return Object.fromEntries(Object.entries(GROUPS).map(([g, kinds]) => [g, kinds.reduce((sum, k) => sum + bytes[k], 0)])) as Record<keyof typeof GROUPS, number>;
}
// The median, p95, and max of each group and kind over the samples in (fromMs, toMs].
function summary(samples: MemorySample[], name: string, fromMs: number, toMs: number) {
  const inside = samples.filter((x) => x.timeMs > fromMs && x.timeMs <= toMs);
  if (inside.length === 0) throw new Error(`no memory sample in the ${name} window (${fromMs}, ${toMs}]`);
  const stats = (rows: Record<string, number>[]) =>
    Object.fromEntries(Object.keys(rows[0]!).map((k) => [k, { median: median(rows.map((r) => r[k]!)), p95: p95(rows.map((r) => r[k]!)), max: Math.max(...rows.map((r) => r[k]!)) }]));
  const split = (x: Record<Kind, number>) => ({ ...groupsOf(x), ...Object.fromEntries(KINDS.map((k) => [k, x[k]])) });
  return {
    name,
    fromMs,
    toMs,
    samples: inside.length,
    privateBytes: stats(inside.map((x) => split(x))),
    workingSetPrivate: stats(inside.map((x) => split(x.workingSetPrivate))),
  };
}

describe.skipIf(process.platform !== "win32")("T432 packaged minimized-state memory", () => {
  // Bun 1.5.0 runs `afterAll` hooks in declaration order. This hook must come before the fixture root removal.
  const owned = new Set<OwnedProcess>();
  const sockets = new Set<Cdp>();
  afterAll(() => {
    for (const c of sockets) c.close();
    for (const app of owned) app.stop();
    close();
  }, HOOK_LIMIT_MS);
  useFixtureRoot();

  // Windows paths ignore case. Callers fold both sides.
  const under = (root: string, path: string) => !relative(root, path).startsWith("..") && !isAbsolute(relative(root, path));
  const appDir = process.env.ARBARETO_APP_DIR;
  const outDir = process.env.ARBARETO_MEMORY_OUT_DIR;
  // Without ARBARETO_APP_DIR, `readAppFolder` names the installed app. This case never reads that entry.
  const discovery = appDir ? findInstalledApp(readAppFolder) : { skip: "ARBARETO_APP_DIR unset" };
  const installed = "app" in discovery ? discovery.app : null;
  if (installed !== null && appDir) {
    const folder = realpathSync.native(appDir);
    if (!under(folder.toLowerCase(), installed.exe.toLowerCase())) throw new Error(`the app ${installed.exe} is outside ARBARETO_APP_DIR ${folder}`);
  }
  const appData = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "Arbareto") : null;
  const outBad =
    !outDir ? "ARBARETO_MEMORY_OUT_DIR unset"
    : !isAbsolute(outDir) ? `ARBARETO_MEMORY_OUT_DIR is not absolute: ${outDir}`
    : appData !== null && under(appData.toLowerCase(), outDir.toLowerCase()) ? `ARBARETO_MEMORY_OUT_DIR is inside ${appData}`
    : null;
  const others = installed === null ? [] : processEntries().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
  const reason =
    installed === null ? (discovery as { skip: string }).skip
    : outBad !== null ? outBad
    : GIT === null ? "Git executable absent"
    : others.length > 0 ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}`
    : null;
  if (reason !== null) console.log(`SKIP installed app: ${reason}`);

  const { startSampler } = perfMemory(TASK);

  async function use<T>(element: Promise<Element>, body: (element: Element) => T): Promise<T> {
    const found = await element;
    try {
      return body(found);
    } finally {
      found.release();
    }
  }
  const uia = <T>(pid: number, name: string, type: number | undefined, body: (element: Element) => T) => use(find(pid, name, MAX_WAIT_MS, type), body);
  async function until<T>(c: Cdp, what: string, expression: string, done: (value: T) => boolean, ms = STEP_LIMIT_MS): Promise<T> {
    const value = await c.poll<T>(expression, done, ms);
    if (!done(value)) throw new Error(`${what} did not happen within ${ms} ms: ${js(value)}`);
    return value;
  }

  // SetWindowVisualState returns before the window has its new state.
  async function windowState(win: Element, state: number): Promise<void> {
    let last = windowVisualState(win);
    for (const end = performance.now() + STATE_WAIT_MS; last !== state && performance.now() < end; last = windowVisualState(win)) await Bun.sleep(10);
    if (last !== state) throw new Error(`the window did not reach the state ${state} within ${STATE_WAIT_MS} ms; last state ${last} (0 normal, 1 maximized, 2 minimized)`);
  }

  test.skipIf(reason !== null)(
    "records the private bytes and private working set per process kind at idle, minimized, and restored",
    async () => {
      const repo = copyPerfFixture(GIT!, ensurePerfFixture(GIT!, PERF_M), "t426-m");
      if (!under(FIXTURE_ROOT, repo)) throw new Error(`the repository is outside the fixture root: ${repo}`);
      const top = ownedGit(GIT!, FIXTURE_ROOT, repo, ["rev-parse", "--show-toplevel"]).toString("utf8").trim();
      const env = appEnv(fixtureDir("t426-app"), false);
      const port = freePort();
      env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
      const app = startInstalledApp(installed!, env);
      owned.add(app);
      console.log(`STARTED ${TASK}: ${app.pid} port=${port} profile=${env.set.ARBARETO_PROFILE_ROOT}`);
      const sampler = startSampler(app.pid);
      let sampling = true;
      const stopSampler = async () => {
        if (!sampling) return;
        sampling = false;
        await sampler.stop();
      };
      let win: Element | null = null;
      try {
        await selectGit(app.pid);
        await uia(app.pid, "Use this Git", undefined, invoke);
        const c = await connectPage(port, MAX_WAIT_MS);
        sockets.add(c);
        await uia(app.pid, OPEN_FOLDER, undefined, invoke);
        await uia(app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, repo));
        await uia(app.pid, "Select Folder", ControlType.Button, invoke);
        try {
          await until<string | null>(c, "the open repository", `document.querySelector('button[aria-keyshortcuts="Control+R"]')?.getAttribute('aria-label') ?? null`, (v) => v === `${basename(top)}, ${top}`, OPEN_WAIT_MS);
        } catch (e) {
          const tree = descendants(app.pid).map((r) => `${r.pid} ${r.name} ${(r.commandLine ?? "").slice(0, 160)}`);
          throw new Error(`${(e as Error).message} tree=${js(tree)}`);
        }
        await until<boolean>(c, "the settled status", SETTLED, (v) => v);

        const marks: Mark[] = [];
        const mark = async (name: string) => {
          const m = { name, timeMs: Date.now(), visibility: await c.evaluate<string>("document.visibilityState") };
          marks.push(m);
          console.log(`MARK ${TASK}: ${js(m)}`);
          return m.timeMs;
        };
        const settled = await mark("settled");
        await Bun.sleep(SETTLE_MS);
        const idleStart = await mark("idle-start");
        await Bun.sleep(IDLE_MS);
        const idleEnd = await mark("idle-end");

        // no-network.test.ts: the page title is the window title.
        const title = await c.evaluate<string>("document.title");
        win = await findWindow(app.pid, title, MAX_WAIT_MS);
        setWindowVisualState(win, WindowVisualState.Minimized);
        await windowState(win, WindowVisualState.Minimized);
        const minimized = await mark("minimized");
        for (const at of MINIMIZED_POINTS_MS) {
          await Bun.sleep(Math.max(0, minimized + at - Date.now()));
          await mark(`minimized-${at / 1000}s`);
        }

        // A recorder of the frame times from now on. rAF need not run while minimized, so the case never awaits a frame in one CDP call.
        expect(
          await c.evaluate<boolean>(`(() => {
            const r = (window.__t426 = { frames: [], visible: null, stop: false });
            document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && r.visible === null) r.visible = performance.timeOrigin + performance.now(); });
            const step = () => { r.frames.push(performance.timeOrigin + performance.now()); if (!r.stop && r.frames.length < ${MAX_FRAMES}) requestAnimationFrame(step); };
            requestAnimationFrame(step);
            return true;
          })()`),
        ).toBe(true);
        const restoreWall = wall();
        setWindowVisualState(win, WindowVisualState.Normal);
        await windowState(win, WindowVisualState.Normal);
        const restored = await mark("restored");
        const first = await until<number | null>(c, "the first frame after the restore", `window.__t426.frames.find((t) => t >= ${restoreWall}) ?? null`, (v) => v !== null, FRAME_WAIT_MS);
        const page = await c.evaluate<{ framesBefore: number; visible: number | null }>(`(() => { const r = window.__t426; r.stop = true; return { framesBefore: r.frames.filter((t) => t < ${restoreWall}).length, visible: r.visible }; })()`);
        const restore = { restoreCallWall: restoreWall, firstFrameWall: first!, restoreToFrameMs: first! - restoreWall, visibleToFrameMs: page.visible === null ? null : first! - page.visible, framesBeforeRestore: page.framesBefore };
        console.log(`OBSERVATION ${TASK}: restore ${js(restore)}`);
        for (const at of RESTORED_POINTS_MS) {
          await Bun.sleep(Math.max(0, restored + at - Date.now()));
          await mark(`restored-${at / 1000}s`);
        }
        const last = marks.at(-1)!.timeMs;
        for (const end = Date.now() + SAMPLE_WAIT_MS; !sampler.samples.some((x) => x.timeMs > last); await Bun.sleep(100)) {
          if (Date.now() >= end) throw new Error(`no memory sample after ${last} within ${SAMPLE_WAIT_MS} ms`);
        }
        await stopSampler();

        const samples = sampler.samples as MemorySample[];
        if (!samples.every((x) => x.workingSetPrivate !== undefined && typeof x.totalWorkingSetPrivate === "number")) throw new Error("a sample has no private working set; measure-ram-split.ps1 is older than T432");
        const at = (name: string) => marks.find((m) => m.name === name)!.timeMs;
        const phases = [
          summary(samples, "idle", idleStart, idleEnd),
          ...MINIMIZED_POINTS_MS.map((ms) => summary(samples, `minimized-${ms / 1000}s`, at(`minimized-${ms / 1000}s`) - POINT_WINDOW_MS, at(`minimized-${ms / 1000}s`))),
          ...RESTORED_POINTS_MS.map((ms) => summary(samples, `restored-${ms / 1000}s`, at(`restored-${ms / 1000}s`) - POINT_WINDOW_MS, at(`restored-${ms / 1000}s`))),
        ];
        for (const p of phases) console.log(`OBSERVATION ${TASK}: ${p.name} median MiB private bytes ${js(Object.fromEntries(Object.entries(p.privateBytes).map(([k, v]) => [k, (v.median / 2 ** 20).toFixed(1)])))} private working set ${js(Object.fromEntries(Object.entries(p.workingSetPrivate).map(([k, v]) => [k, (v.median / 2 ** 20).toFixed(1)])))}`);

        // Constitution VI: the evidence names the OS build and the WebView2 version.
        const browser = await c.send("Browser.getVersion");
        const result = { task: TASK, app: { exe: installed!.exe, sha256: installed!.sha256 }, os: { release: release(), arch: arch() }, webView2: browser.product, reducedMotion: c.reducedMotion, repo: { fixture: PERF_M.name, top }, settledMs: settled, minimizedMs: minimized, restore, marks, phases, samples };
        mkdirSync(outDir!, { recursive: true });
        const path = join(outDir!, `minimize-memory-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
        writeFileSync(path, `${JSON.stringify(result)}\n`, { flag: "wx" });
        console.log(`OBSERVATION ${TASK}: results in ${path}`);
      } finally {
        win?.release();
        await stopSampler().catch((e) => console.log(`SAMPLER_STOP ${TASK}: ${(e as Error).message}`));
        app.stop();
        owned.delete(app);
        await waitExit(app);
      }
    },
    OPEN_WAIT_MS + SETTLE_MS + IDLE_MS + Math.max(...MINIMIZED_POINTS_MS) + Math.max(...RESTORED_POINTS_MS) + FRAME_WAIT_MS + 2 * SAMPLE_WAIT_MS + 20 * (MAX_WAIT_MS + MAX_CALL_MS) + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS + 30 * 60_000,
  );
});
