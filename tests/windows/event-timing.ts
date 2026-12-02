// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The flush-key method of 012 T080 for the SC-005 input windows (W3C Event Timing), shared by the packaged perf files.
// Chromium 158 (branch 8127) `WindowPerformance` reports the Event Timing entries in dispatch order (012 research.md R6).
// An observer gets only a duration of at least 16 ms, and Chromium rounds each duration to 8 ms.
// So after the entry of a later key arrives, a key without an entry took less than 16 ms. The checks use 16 ms as its upper bound.

import type { Cdp } from "./cdp";

export const EVENT_THRESHOLD_MS = 16;
// The flush key: its listener blocks the page for FLUSH_BLOCK_MS, so its own entry passes the threshold. No product shortcut uses F24.
const FLUSH = { key: "F24", code: "F24", windowsVirtualKeyCode: 0x87, modifiers: 0 };
const FLUSH_BLOCK_MS = 50;
const FLUSH_WAIT_MS = 10_000;

// Page statements for the globals `<name>Events` and `<name>Flush`. Put them before every other keydown listener of the page.
// The flush listener stops the F24 event, so no key log, `arm` step, or product listener sees it.
export const eventTimingPage = (name: string) => `
  window.${name}Events = [];
  window.${name}Flush = null;
  addEventListener('keydown', (e) => {
    if (e.key !== ${JSON.stringify(FLUSH.key)}) return;
    e.stopImmediatePropagation();
    window.${name}Flush = e.timeStamp;
    for (const end = performance.now() + ${FLUSH_BLOCK_MS}; performance.now() < end; );
  }, { capture: true });
  new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.name === 'keydown') window.${name}Events.push({ start: e.startTime, duration: e.duration }); }).observe({ type: 'event', durationThreshold: ${EVENT_THRESHOLD_MS} });`;

export type KeyDurations = { keys: number[]; durations: (number | null)[]; late: number };

// The Event Timing duration of each key in `keys` (an array of `timeStamp` values), after the entry of one flush key.
// Null: the key has no entry, so it took less than 16 ms. `late` counts the keys whose entry arrived only after the frame wait.
// A missing flush entry fails: then no rule bounds a key without an entry.
export async function keyDurations(c: Cdp, name: string, keys = `window.${name}Keys`): Promise<KeyDurations> {
  // Two frames and 50 ms: the last logged key and F24 fall in different animation frames, so no key shares the presentation time of F24.
  await c.evaluate("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => done(true), 50))))");
  const before = await c.evaluate<number>(`(window.${name}Flush = null, (${keys}).filter((k) => window.${name}Events.some((e) => e.start === k)).length)`);
  await c.send("Input.dispatchKeyEvent", { ...FLUSH, type: "rawKeyDown" });
  await c.send("Input.dispatchKeyEvent", { ...FLUSH, type: "keyUp" });
  const flushed = `window.${name}Flush !== null && window.${name}Events.some((e) => e.start === window.${name}Flush)`;
  if (!(await c.poll<boolean>(flushed, (v) => v, FLUSH_WAIT_MS))) throw new Error(`the Event Timing entry of the flush key did not happen within ${FLUSH_WAIT_MS} ms`);
  const r = await c.evaluate<{ keys: number[]; events: { start: number; duration: number }[] }>(`({ keys: ${keys}, events: window.${name}Events })`);
  const durations = r.keys.map((k) => r.events.find((e) => e.start === k)?.duration ?? null);
  return { keys: r.keys, durations, late: durations.filter((d) => d !== null).length - before };
}
