// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The time from the process start to the first view, over several starts of the package. Each start prints one START line.
// The bound is far above a slow start, so a red start is a hang or another first view. The line then names the last step and the processes.

import { afterAll, describe, expect, test } from "bun:test";
import { dlopen, FFIType, ptr } from "bun:ffi";
import { cpus, freemem } from "node:os";
import { fixtureDir, useFixtureRoot } from "../git/fixture-root";
import { printOrigin } from "../origin";
import { connectPage, freePort, type Cdp } from "./cdp";
import { appEnv, findInstalledApp, HOOK_LIMIT_MS, PROBE_TIMEOUT_MS, processRecords, readAppFolder, startInstalledApp, WAIT_MS, waitExit, type OwnedProcess } from "./installed-app";
import { close, ControlType, find, mapWindows, MAX_WAIT_MS, UiaError } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts"]) printOrigin(helper, import.meta.dir);

const STARTS = 20;
const FIRST_VIEW_MS = 60_000;
const POLL_MS = 50;
const SERVICE = "arbareto-git.exe";

const P = FFIType.ptr;
const load = () => ({
  kernel32: dlopen("kernel32.dll", { CreateToolhelp32Snapshot: { args: [FFIType.u32, FFIType.u32], returns: FFIType.i64 }, Process32FirstW: { args: [FFIType.i64, P], returns: FFIType.i32 }, Process32NextW: { args: [FFIType.i64, P], returns: FFIType.i32 }, CloseHandle: { args: [FFIType.i64], returns: FFIType.i32 } }).symbols,
});
let win: ReturnType<typeof load> | undefined;

// tlhelp32.h `PROCESSENTRY32W` on x64: 568 bytes, the process ID at 8, the parent ID at 32, and the name at 44.
function children(pid: number): string[] {
  const { kernel32 } = (win ??= load());
  const snapshot = kernel32.CreateToolhelp32Snapshot(0x2, 0);
  if (Number(snapshot) === -1) throw new Error("CreateToolhelp32Snapshot failed");
  const entry = Buffer.alloc(568);
  entry.writeUInt32LE(568, 0);
  const names: string[] = [];
  try {
    for (let more = kernel32.Process32FirstW(snapshot, ptr(entry)); more !== 0; more = kernel32.Process32NextW(snapshot, ptr(entry))) {
      if (entry.readUInt32LE(32) === pid) names.push(entry.subarray(44, 564).toString("utf16le").split("\0")[0]!);
    }
  } finally {
    kernel32.CloseHandle(snapshot);
  }
  return names;
}
const cpuTimes = () => cpus().reduce((sum, { times }) => ({ busy: sum.busy + times.user + times.sys + times.irq, all: sum.all + times.user + times.sys + times.irq + times.idle }), { busy: 0, all: 0 });

describe.skipIf(process.platform !== "win32")("packaged app start", () => {
  let owned: OwnedProcess | undefined;
  afterAll(async () => {
    owned?.stop();
    if (owned !== undefined) await waitExit(owned);
    close();
  }, HOOK_LIMIT_MS);
  useFixtureRoot();

  const discovery = findInstalledApp(readAppFolder);
  if ("skip" in discovery) console.log(`SKIP installed app: ${discovery.skip}`);

  for (let n = 1; n <= STARTS; n++) {
    test.skipIf("skip" in discovery)(
      `start ${n} shows the first view with Select Git`,
      async () => {
        const probeStart = performance.now();
        const records = processRecords();
        const probeMs = Math.round(performance.now() - probeStart);
        const env = appEnv(fixtureDir(`start-${n}`), false);
        const port = freePort();
        env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
        const wall = Date.now();
        const cpu = cpuTimes();
        const freeMb = Math.round(freemem() / 2 ** 20);
        const t0 = performance.now();
        const app = (owned = startInstalledApp((discovery as Extract<typeof discovery, { app: unknown }>).app, env, records));
        const now = () => Math.round(performance.now() - t0);
        // Milliseconds after the process start. The view needs an environment reply of the service, so it also proves the handshake.
        const at: Record<string, number | null> = { service: null, target: null, view: null };
        // Each change of the window titles and of the DOM text.
        const titles: [number, string][] = [];
        const dom: [number, string][] = [];
        const change = (log: [number, string][], value: string) => void (log.at(-1)?.[1] !== value && log.push([now(), value]));
        let c: Cdp | undefined;
        let list = "none";
        try {
          for (const end = t0 + FIRST_VIEW_MS; at.view === null && performance.now() < end; await Bun.sleep(POLL_MS)) {
            if (at.service === null && children(app.pid).includes(SERVICE)) at.service = now();
            try {
              change(titles, JSON.stringify(mapWindows(app.pid, (w) => w.name)));
            } catch (error) {
              // A window can close between the search and the read.
              if (!(error instanceof UiaError)) throw error;
            }
            if (c === undefined) {
              // A CDP request with no reply must not hold the loop.
              const targets = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1_000) }).then(async (r) => (await r.json()) as { type: string; url: string }[], String);
              list = typeof targets === "string" ? targets : JSON.stringify(targets.map((t) => `${t.type} ${t.url}`));
              if (typeof targets !== "string" && targets.some((t) => t.type === "page")) {
                at.target ??= now();
                c = await connectPage(port, 1_000).catch(() => undefined);
              }
            }
            if (c !== undefined) change(dom, await c.evaluate<string>("document.readyState + ': ' + (document.body?.innerText ?? '').slice(0, 160)").catch(String));
            try {
              (await find(app.pid, "Select Git", 0, ControlType.Button)).release();
              at.view = now();
            } catch (error) {
              if (!(error instanceof UiaError && error.code === "TIMEOUT")) throw error;
            }
          }
          const after = cpuTimes();
          const bootMark = c === undefined ? null : await c.evaluate<number>("performance.timeOrigin + (performance.getEntriesByName('arbareto:boot-view')[0]?.startTime ?? NaN)").then((v) => Math.round(v - wall), String);
          console.log(`START ${n}: ${JSON.stringify({ at: new Date(wall).toISOString(), pid: app.pid, ...at, bootMark, probeMs, cpuPercent: Math.round((100 * (after.busy - cpu.busy)) / (after.all - cpu.all)), freeMb, children: children(app.pid), exited: await Promise.race([app.exited, Promise.resolve("no")]), titles, dom, list, ...app.accounting() })}`);
          expect(at.view).not.toBeNull();
        } finally {
          c?.close();
          app.stop();
          expect(await waitExit(app)).not.toBeNull();
        }
      },
      FIRST_VIEW_MS + 2 * PROBE_TIMEOUT_MS + 2 * MAX_WAIT_MS + 2 * WAIT_MS,
    );
  }
});
