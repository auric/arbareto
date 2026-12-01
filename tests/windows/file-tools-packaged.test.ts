// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 013 packaged tests on an app-folder copy (`ARBARETO_APP_DIR`). T066 (probe P7, research.md R7) sends the plan.md D11 keys through CDP `Input.dispatchKeyEvent` only. T068 adds its cases to this file.
// T066 sends no OS input and does not activate a window. A CDP key does not prove the native key path (research.md R7 P7; T068).

import { afterEach, describe, expect, test } from "bun:test";
import { dlopen, FFIType, ptr } from "bun:ffi";
import { release } from "node:os";
import { fixtureDir, useFixtureRoot } from "../git/fixture-root";
import { printOrigin } from "../origin";
import { connectPage, freePort, keyEvents, MOD, type Cdp } from "./cdp";
import { appEnv, findInstalledApp, powershellJson, PROBE_TIMEOUT_MS, processRecords, readAppFolder, startInstalledApp, WAIT_MS, waitExit, type OwnedProcess } from "./installed-app";

for (const helper of ["./cdp.ts", "./installed-app.ts"]) printOrigin(helper, import.meta.dir);

const js = JSON.stringify;
const CONNECT_MS = 60_000;
const KEY_WAIT_MS = 2_000;

// The plan.md D11 keys of probe P7: the label, the `KEYS` name of cdp.ts, and the CDP modifier bits.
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
  afterEach(stopOwned, 2 * WAIT_MS + PROBE_TIMEOUT_MS);
  useFixtureRoot();

  // The installed 0.1.5 package does not hold feature 013, so the cases run only on an app-folder copy.
  const appDir = process.env.ARBARETO_APP_DIR ? null : "missing capability app-folder: set ARBARETO_APP_DIR to the copied app folder (research.md R7 T041)";
  const discovery = appDir === null ? findInstalledApp(readAppFolder) : { skip: appDir };
  const installed = "app" in discovery ? discovery.app : null;
  const others = installed === null ? [] : processRecords().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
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
    "T066: each plan D11 key reaches the page as one keydown with the sent key and modifier flags",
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
