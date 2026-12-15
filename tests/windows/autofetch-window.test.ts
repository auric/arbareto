// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T060 (tasks.md, trunk 603c16b3):
// "Prove the shell window path of T055 and T037 in a packaged app copy. Minimize the window while an attempt is due: the attempt pauses `hidden`, shows no line, and starts no Git process.
// Restore the window: one `windowShown` reaches the service, and the attempt runs. Control mutation: send `windowShown` on every `Resized`; the case turns red."
// The case minimizes and restores the main window through ShowWindowAsync on its HWND. It sends no OS input.
// Oracles: CIM process records of the app tree, the `background-fetch` events, and the background line.
// After a `hidden` end the schedule arms no timer (background-fetch.ts `arm`), so only a `windowShown` can start the attempt after the restore.
// Gap: no packaged signal counts the `windowShown` frames. A second frame changes no observable state, so this case proves "at least one", not "exactly one".

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { BACKGROUND_MINUTES_MIN } from "../../src/contracts/limits";
import { fixtureDir, fixtureGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { ACTION_WAIT_MS, appGate, ATTEMPT_MS, backgroundFetchArgv, backgroundOn, END_MS, inTree, isEnd, js, LINE_NOW, lineChanges, recordArgv, showWindow, START_MS, SW_MINIMIZE, SW_RESTORE, tapped, topWindows, useApps, waitEvent, windowState } from "./autofetch-app";
import { PROBE_TIMEOUT_MS, processRecords } from "./installed-app";
import { seen, startPoller } from "./process-poller";

printOrigin("./autofetch-app.ts", import.meta.dir);

const TASK = "T060";
// The hidden time lasts this long past the due time, so the timer has fired while the window is minimized.
const PAST_DUE_MS = 60_000;
const STATE_WAIT_MS = 10_000;
const gate = appGate(TASK);
const kase = gate.reason === null ? test : test.skip;

async function waitState(hwnd: string, minimized: boolean): Promise<{ visible: boolean; minimized: boolean }> {
  for (const end = performance.now() + STATE_WAIT_MS; ; await Bun.sleep(50)) {
    const state = windowState(hwnd);
    if (state.minimized === minimized) return state;
    if (performance.now() >= end) throw new Error(`the window state did not become minimized=${minimized} within ${STATE_WAIT_MS} ms: ${js(state)}`);
  }
}

describe("T060: the shell window path in a packaged app copy", () => {
  const apps = useApps(TASK);
  useFixtureRoot();

  kase(
    "a minimized window pauses a due attempt without a line or a Git process; the restore runs it",
    async () => {
      const origin = fixtureDir("t060-origin.git");
      fixtureGit(GIT!, origin, ["init", "-q", "--bare", "-b", "main"]);
      const seed = fixtureDir("t060-seed");
      fixtureGit(GIT!, seed, ["init", "-q", "-b", "main"]);
      fixtureGit(GIT!, seed, ["commit", "-q", "--allow-empty", "-m", "one"]);
      fixtureGit(GIT!, seed, ["push", "-q", origin, "main"]);
      const parent = fixtureDir("t060");
      fixtureGit(GIT!, parent, ["clone", "-q", origin, "work"]);
      const repo = join(parent, "work");
      fixtureGit(GIT!, seed, ["commit", "-q", "--allow-empty", "-m", "two"]);
      fixtureGit(GIT!, seed, ["push", "-q", origin, "main"]);

      const poller = await startPoller("git.exe", START_MS + ATTEMPT_MS + PAST_DUE_MS + 2 * ACTION_WAIT_MS, PROBE_TIMEOUT_MS);
      try {
        const s = await apps.start(gate.installed!, "t060", repo, { settings: backgroundOn() });
        const base = processRecords();
        const fetches = () => seen(poller.samples(), (r, sample) => inTree(s.app.pid, base, sample.records, r) && backgroundFetchArgv(recordArgv(r)));
        // The main window is the one visible top-level window of the app PID without WS_EX_TOOLWINDOW.
        const mains = topWindows().filter((w) => w.pid === s.app.pid && w.visible && !w.tool);
        console.log(`OBSERVATION ${TASK}: visible top-level windows of the app PID ${js(topWindows().filter((w) => w.pid === s.app.pid && w.visible))}`);
        expect(mains).toHaveLength(1);
        const hwnd = mains[0]!.hwnd;
        // Contract Δ1: the schedule counts the interval from the `setBackgroundTarget` of the active repository.
        const target = s.ipc.calls().filter((c) => c.command === "set_background_target").at(-1);
        if (target === undefined) throw new Error(`no set_background_target call: ${js(s.ipc.calls().map((c) => c.command))}`);
        const due = target.wall * 1000 + BACKGROUND_MINUTES_MIN * 60_000;

        showWindow(hwnd, SW_MINIMIZE);
        const minimized = await waitState(hwnd, true);
        const minimizedAt = Date.now();
        if (minimizedAt >= due) throw new Error(`the minimize came ${minimizedAt - due} ms after the due time`);
        const events = (await tapped(s.c)).length;
        const lines = (await lineChanges(s.c)).length;
        const lineBefore = await s.c.evaluate(LINE_NOW);
        await Bun.sleep(due + PAST_DUE_MS - Date.now());

        const still = windowState(hwnd);
        const hiddenEvents = (await tapped(s.c)).slice(events).map((e) => e.payload);
        const hiddenLines = (await lineChanges(s.c)).slice(lines);
        const hiddenFetches = fetches();
        console.log(`OBSERVATION ${TASK}: minimized ${js(minimized)} at due-${due - minimizedAt} ms; at due+${PAST_DUE_MS} ms state ${js(still)}, events ${js(hiddenEvents)}, line changes ${js(hiddenLines)}, background fetch processes ${hiddenFetches.length}`);
        expect(still.minimized).toBe(true);
        expect(hiddenEvents).toEqual([]);
        expect(hiddenLines).toEqual([]);
        const lineAfter = await s.c.evaluate(LINE_NOW);
        console.log(`OBSERVATION ${TASK}: status line at the minimize ${js(lineBefore)}, at due+${PAST_DUE_MS} ms ${js(lineAfter)}`);
        expect(lineAfter).toEqual(lineBefore);
        expect(hiddenFetches).toEqual([]);

        showWindow(hwnd, SW_RESTORE);
        const restored = await waitState(hwnd, false);
        const restoredAt = Date.now();
        const running = await waitEvent(s.c, "the attempt after the restore", events, (e) => e.outcome === "running", ACTION_WAIT_MS);
        const end = await waitEvent(s.c, "the attempt end", events, isEnd, ACTION_WAIT_MS);
        const ran = fetches();
        console.log(`OBSERVATION ${TASK}: restored ${js(restored)}; running after ${running.wall - restoredAt} ms; end ${js(end.payload)}; background fetch processes seen ${ran.length} (CIM samples can miss a short process, so this count is recorded only)`);
        expect(running.wall - restoredAt).toBeGreaterThanOrEqual(0);
        expect(end.payload.outcome).toBe("fetched");
        await apps.end(s);
      } finally {
        poller.stop();
      }
    },
    START_MS + ATTEMPT_MS + PAST_DUE_MS + 2 * ACTION_WAIT_MS + END_MS,
  );
});
