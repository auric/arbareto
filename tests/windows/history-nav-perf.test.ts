// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T042 and T043: the budgets B1 to B5 of plan.md "Budgets" (spec SC-008), the SC-010 input targets, and the responsiveness under slow Git, in the packaged app-folder copy (`ARBARETO_APP_DIR`). `Local: Windows`, `Local: package`.
// The method, the CPU record, and the memory sampler are in path-tree-perf.ts. Its own lines carry the task label T040.
// B1 to B4 run on H200K. The B5 bounds of the first-parent view and of the selected scope, and the slow `rev-parse`, run on H1M. A case without its cached fixture skips and names the missing capability.
// The cached repositories stay untouched: each case opens a copy below the fixture root. "Cold" is the first run of a new app session. A cold run after a reboot is unverified.
// The slow `rev-parse` is Git's own `:/<text>` search without a match: it reads every commit (gitrevisions(7)). No wrapper delays Git. H1M makes it slow: the search of H200K took 841 ms on a fast PC, and H1M has 5 times the commits.
// Control mutation for an app build: `src/git-service/history-view.ts` find gets a 5 s wait before its first page. The B1 case and the T043 find case must turn red.

import { describe, expect, test } from "bun:test";
import { cpSync, existsSync } from "node:fs";
import { basename } from "node:path";
import { historyLoadArgs, historySearchArgs, resolveRevisionArgs } from "../../src/git-service/commands";
import { fixturePath, FIXTURE_ROOT, ownedGit } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { H1M, H200K, largeFixture, startPoints, type LargeSpec } from "../git/history-fixtures";
import { printOrigin } from "../origin";
import { MOD, showReferences, type Cdp } from "./cdp";
import { EVENT_THRESHOLD_MS, keyDurations } from "./event-timing";
import { descendants, processRecords, SETTLED } from "./installed-app";
import { median, mib, splitText } from "./perf-memory";
import { baseWindow, caseTimeout, focusOn, gitRun, historyList, ipcOf, ipcQuiet, js, measured, MIB, packaged, press, r1, recordFor, RUNS, selectedRow, startSampler, STEP_LIMIT_MS, timed, until, type Sampler, type Session } from "./path-tree-perf";

for (const source of ["../../src/git-service/commands.ts", "../../src/git-service/history-view.ts", "../../src/frontend/history/HistoryList.tsx", "../../src/frontend/history/GoToCommit.tsx", "../../src/frontend/history/FilterOptions.tsx", "../../src/frontend/state/history-view.ts"]) printOrigin(source, import.meta.dir);

const TASK = "T042";
const T043 = "T043";

// ---- Budgets (plan.md "Budgets", approved 2026-12-11) ----

const B1_FIND_MS = 3_000;
const B1_CANCEL_MS = 500;
const B2_GO_TO_MS = 500;
// 002 SC-006: Git's own time plus 10% or 500 ms, the larger one.
const b3 = (gitMs: number) => gitMs + Math.max(0.1 * gitMs, 500);
const B5_FIND_BYTES = 16 * MIB;
// 002 SC-002: after the first load step, and after End or a return to the top.
const FIRST_STEP_BYTES = 16 * MIB;
const FULL_BYTES = 128 * MIB;
// 001 SC-005.
const INPUT_P95_MS = 100;
const INPUT_MAX_MS = 500;
// 002 SC-010.
const GONE_MS = 5_000;
const CANCEL_RUNS = 5;
// Bounds of the test steps, not budgets.
const FULL_LOAD_LIMIT_MS = 10 * 60_000;
const SEARCH_LIMIT_MS = 15 * 60_000;
const PROBE_INTERVAL_MS = 100;
// A shorter Git run gives no time for the probe keys and Cancel.
const SLOW_GIT_MS = 1_000;

// ---- Page expressions ----

const fmt = new Intl.NumberFormat("en-US");
const finalText = (n: number) => `${fmt.format(n)} ${n === 1 ? "match" : "matches"}, search complete`;
const COUNT = `((${historyList})?.parentElement?.querySelector('span[role=status].num')?.textContent ?? null)`;
const FIND = `(() => { const f = document.querySelector('[data-slot=find]'); return f === null ? null : [...f.children].map((e) => e.textContent); })()`;
const NONE = 'No loaded row starts with "x".';
const SEARCHING = "Searching loaded rows. Press Esc to stop.";
const findIs = (value: string[] | null) => `JSON.stringify(${FIND}) === ${js(js(value))}`;
const shown = (selector: string) => `([...document.querySelectorAll(${js(selector)})].find((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style')) ?? null)`;
// The View menu gives the focus back only after it leaves the page. A focus that the test sets before that is lost.
async function closeMenu(s: Session): Promise<void> {
  if (await s.c.evaluate<boolean>(`!!(${MENU})`)) await press(s.c, "Escape");
  await until<boolean>(s.c, "the focus outside the View menu", `document.activeElement !== document.body && document.activeElement?.closest('[role=menu],[role=menubar]') === null`, (v) => v);
}
const GO_TO = shown("[data-slot=go-to-commit]");
const GO_TO_FIELD = `(${GO_TO})?.querySelector('input')`;
const RESOLVING = `((${GO_TO})?.querySelector('p[role=status]') ?? null)`;
const FILTER_OPTIONS = shown("[data-slot=filter-options]");
const buttonNamed = (label: string) => `document.querySelector(${js(`button[aria-label="${label}"]`)})`;
const chipText = (slot: string) => `(document.querySelector('[data-slot=${slot}-chip] span.truncate')?.textContent ?? null)`;
const rowCount = `document.querySelectorAll('[data-history-list] [role=option][data-row-id]').length`;
const MENU = shown("[role=menu]");

const p95 = (xs: number[]) => xs.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(0.95 * xs.length) - 1)]!;

// SC-010 inputs without a focus change: path-tree-perf.ts `probing` moves the focus, which ends a find search and closes the Go to popover.
async function probeInPlace(c: Cdp, label: string, key: () => Promise<void>, trigger: () => Promise<void>, finish: () => Promise<unknown>): Promise<boolean> {
  await c.evaluate("(window.__t040Keys = [], window.__t040Events = [], true)");
  await trigger();
  let finished = false;
  const running = finish().finally(() => void (finished = true));
  running.catch(() => {});
  while (!finished) {
    await key();
    await Bun.sleep(PROBE_INTERVAL_MS);
  }
  await running;
  const { durations } = await keyDurations(c, "__t040");
  if (durations.length === 0) throw new Error(`${label}: no probe input`);
  const ms = durations.map((d) => d ?? EVENT_THRESHOLD_MS);
  const r = { p95: p95(ms), max: Math.max(...ms) };
  console.log(`OBSERVATION ${TASK}: SC-010 ${label}: ${ms.length} inputs, p95 at most ${r.p95} ms, max at most ${r.max} ms, budgets p95 ${INPUT_P95_MS} ms, max ${INPUT_MAX_MS} ms`);
  return r.p95 <= INPUT_P95_MS && r.max <= INPUT_MAX_MS;
}
// winuser.h VK_SHIFT is 0x10. A modifier key gives no character, so it keeps the find text (HistoryList.tsx `NO_CHARACTER_KEYS`).
const shiftKey = async (c: Cdp) => {
  for (const type of ["rawKeyDown", "keyUp"] as const) await c.send("Input.dispatchKeyEvent", { type, key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 0x10, modifiers: type === "keyUp" ? 0 : MOD.Shift });
};

describe.skipIf(process.platform !== "win32")("T042, T043 packaged History navigation budgets", () => {
  const { reason, session, end } = packaged();
  const g = (repo: string, args: string[], input?: string) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, input === undefined ? {} : { input: Buffer.from(input) }).toString("utf8");

  type World = { repo: string; top: string; input: string; first: string };
  const worlds = new Map<string, World>();
  function world(spec: LargeSpec): World {
    const known = worlds.get(spec.name);
    if (known !== undefined) return known;
    const repo = fixturePath(spec.name);
    if (existsSync(repo)) throw new Error(`copy target exists: ${repo}`);
    cpSync(largeFixture(GIT!, spec, true).repo, repo, { recursive: true });
    ownedGit(GIT!, FIXTURE_ROOT, repo, ["update-index", "-q", "--refresh"], { allowExit: [0, 1] });
    const input = startPoints(GIT!, FIXTURE_ROOT, repo).map((oid) => `${oid}\n`).join("");
    const w = { repo, top: g(repo, ["rev-parse", "--show-toplevel"]).trim(), input, first: g(repo, ["rev-list", "--date-order", "-n", "1", "--stdin"], input).trim() };
    worlds.set(spec.name, w);
    return w;
  }
  const checked = new Map<string, string | null>();
  function missing(spec: LargeSpec): string | null {
    if (reason !== null) return reason;
    if (checked.has(spec.name)) return checked.get(spec.name)!;
    let why: string | null = null;
    try {
      largeFixture(GIT!, spec, true);
    } catch (e) {
      why = `missing capability history-fixture-${spec.name.toLowerCase()}: ${(e as Error).message}`;
      console.log(`SKIP ${TASK} ${spec.name}: ${why} (unverified)`);
    }
    checked.set(spec.name, why);
    return why;
  }

  type Reply = { state: string; code?: string; result?: { matches?: number; complete?: boolean; rows?: number } };
  const reply = async (s: Session, command: string, n: number, ms = STEP_LIMIT_MS) => ipcOf(s).body<Reply>((await ipcOf(s).wait(command, n, ms))[n - 1]!);
  // End loads the complete History (history-path-perf.test.ts). It returns the loaded row count.
  async function loadAll(s: Session): Promise<number> {
    await focusOn(s.c, historyList, "the History list");
    const loads = ipcOf(s).finished("load_history").length;
    const from = performance.now();
    await press(s.c, "End");
    for (let n = loads + 1; ; n++) {
      const left = FULL_LOAD_LIMIT_MS - (performance.now() - from);
      if (left <= 0) throw new Error(`the History did not complete within ${FULL_LOAD_LIMIT_MS} ms of End`);
      const r = await reply(s, "load_history", n, left);
      if (r.state !== "succeeded") throw new Error(`load_history reply ${n} after End: ${js(r)}`);
      if (r.result?.complete === true) break;
    }
    const size = await until<string | null>(s.c, "the selected last commit after End", `(() => { const o = (${historyList})?.querySelector('[role=option][aria-selected=true]'); const n = o?.getAttribute('aria-setsize'); return n != null && n !== '-1' && o.getAttribute('aria-posinset') === n ? n : null; })()`, (v) => v !== null);
    return Number(size);
  }
  // No loaded subject starts with "x", so each find visits every loaded row (FR-062, case ignored).
  function noMatch(w: World): void {
    const subjects = gitRun(w.repo, ["--no-optional-locks", "log", "--stdin", "--no-walk=unsorted", "--format=%s"], gitRun(w.repo, ["--no-optional-locks", "rev-list", "--stdin"], Buffer.from(w.input)).out).out.toString("utf8");
    expect({ subjectsWithX: subjects.split("\n").filter((l) => /^x/i.test(l)).length }).toEqual({ subjectsWithX: 0 });
  }
  const clearFind = async (s: Session) => {
    await press(s.c, "Escape");
    await until<string[] | null>(s.c, "the cleared find text", FIND, (v) => v === null);
  };
  const goHome = async (s: Session) => {
    await focusOn(s.c, historyList, "the History list");
    await press(s.c, "Home");
    await ipcQuiet(ipcOf(s), "Home");
  };

  // ---- B1, B5, and T043: find by typing ----

  test.skipIf(missing(H200K) !== null)(
    `B1, B5, SC-010 on H200K: a find with no match over all loaded rows ends within ${B1_FIND_MS} ms (median of ${RUNS}) and adds at most 16 MiB; the input targets hold`,
    async () => {
      const w = world(H200K);
      noMatch(w);
      const s = await session("find", w.repo, w.top, w.first);
      const sampler = startSampler(s.app.pid);
      const failures: string[] = [];
      try {
        const rows = await loadAll(s);
        expect(rows).toBeGreaterThanOrEqual(H200K.commits);
        await goHome(s);
        const base = await baseWindow(sampler);
        console.log(`OBSERVATION ${TASK}: B1 base: ${rows} loaded rows, Arbareto ${mib(base.bytes)} MiB; split MiB: ${splitText(base.kinds)}`);
        const series: number[] = [];
        for (let run = 0; run <= RUNS; run++) {
          const { value, grown } = await measured(TASK, s, sampler, `B1 find run ${run}`, base.bytes, () => timed(s.c, `find-${run}`, [findIs(["Find: x", NONE])], () => press(s.c, "x")));
          if (run === 0) console.log(`OBSERVATION ${TASK}: B1 cold (the first find of the session): ${r1(value[0]!)} ms, no budget`);
          else series.push(value[0]!);
          if (grown > B5_FIND_BYTES) failures.push(`B5 find run ${run}: ${mib(grown)} MiB`);
          await clearFind(s);
        }
        if (recordFor(TASK, `B1 find with no match over ${rows} loaded rows`, series, B1_FIND_MS) > B1_FIND_MS) failures.push("B1");
        if (!(await probeInPlace(s.c, "find with no match", () => shiftKey(s.c), () => press(s.c, "x"), () => until<string[] | null>(s.c, "the find result", FIND, (v) => v?.[1] === NONE)))) failures.push("SC-010 find");
        expect(failures).toEqual([]);
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(30),
  );

  test.skipIf(missing(H200K) !== null)(
    `B1 Cancel, FR-065, T043 on H200K: Escape stops a running find within ${B1_CANCEL_MS} ms and keeps the find text (${CANCEL_RUNS} runs)`,
    async () => {
      const w = world(H200K);
      noMatch(w);
      const s = await session("find-cancel", w.repo, w.top, w.first);
      const times: number[] = [];
      try {
        await loadAll(s);
        await goHome(s);
        const before = await s.c.evaluate<string | null>(selectedRow);
        for (let run = 0; run < CANCEL_RUNS; run++) {
          const finds = ipcOf(s).finished("find_history_row").length;
          await press(s.c, "x");
          const at = await until<string[] | null>(s.c, "the running or ended find", FIND, (v) => v?.[1] === SEARCHING || v?.[1] === NONE);
          if (at?.[1] === NONE) throw new Error(`run ${run}: the find ended before Escape; the run is not valid`);
          const [ms] = await timed(s.c, `find-cancel-${run}`, [findIs(["Find: x"])], () => press(s.c, "Escape"));
          const r = await reply(s, "find_history_row", finds + 1);
          if (r.state !== "canceled") throw new Error(`run ${run}: the find ended as ${js(r)}; the run is not valid`);
          times.push(ms!);
          expect(await s.c.evaluate<string | null>(selectedRow)).toBe(before);
          await clearFind(s);
        }
        console.log(`OBSERVATION ${T043}: find Cancel by Escape: ${js(times.map(r1))} ms, budget ${B1_CANCEL_MS} ms`);
        expect(times.filter((ms) => ms > B1_CANCEL_MS)).toEqual([]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(20),
  );

  // ---- B2: Go to of a loaded commit ----

  async function openGoTo(s: Session, text: string): Promise<void> {
    if (!(await s.c.evaluate<boolean>(`!!(${GO_TO})`))) {
      await focusOn(s.c, "document.querySelector('[data-go-to-commit]')", "the Go to commit button");
      await press(s.c, "Enter");
    }
    await focusOn(s.c, GO_TO_FIELD, "the Go to field");
    await s.c.evaluate(`((${GO_TO_FIELD}).select(), true)`);
    await s.c.send("Input.insertText", { text });
    await until<string>(s.c, "the Go to text", `(${GO_TO_FIELD}).value`, (v) => v === text);
  }

  test.skipIf(missing(H200K) !== null)(
    `B2 on H200K: Go to of a loaded commit selects it within Git's own rev-parse time plus ${B2_GO_TO_MS} ms after Enter (median of ${RUNS})`,
    async () => {
      const w = world(H200K);
      const all = g(w.repo, ["--no-optional-locks", "rev-list", "--date-order", "--stdin"], w.input).split("\n").filter((l) => l !== "");
      const targets = [all[Math.floor(all.length / 2)]!, all[Math.floor(all.length / 4)]!];
      const s = await session("go-to", w.repo, w.top, w.first);
      const sampler = startSampler(s.app.pid);
      try {
        await loadAll(s);
        await goHome(s);
        const base = await baseWindow(sampler);
        const own: number[] = [];
        const series: number[] = [];
        for (let run = 0; run <= RUNS; run++) {
          const target = targets[run % 2]!;
          // Contract Δ3: step 1 resolves the text, and step 2 peels the exact ID.
          const git = gitRun(w.repo, resolveRevisionArgs(target)).ms + gitRun(w.repo, resolveRevisionArgs(`${target}^{commit}`)).ms;
          await openGoTo(s, target);
          const { value } = await measured(TASK, s, sampler, `B2 Go to run ${run}`, base.bytes, () => timed(s.c, `go-to-${run}`, [`${selectedRow} === ${js(target)}`], () => press(s.c, "Enter")));
          if (run === 0) console.log(`OBSERVATION ${TASK}: B2 cold (the first Go to of the session): ${r1(value[0]!)} ms, Git ${r1(git)} ms`);
          else {
            own.push(git);
            series.push(value[0]!);
          }
          await until<boolean>(s.c, "the closed Go to popover", `!(${GO_TO})`, (v) => v);
        }
        const budget = median(own) + B2_GO_TO_MS;
        console.log(`OBSERVATION ${TASK}: B2 Git's own rev-parse time: ${js(own.map(r1))} ms, median ${r1(median(own))} ms`);
        expect(recordFor(TASK, "B2 Go to of a loaded commit", series, budget)).toBeLessThanOrEqual(budget);
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(20),
  );

  // ---- B3: the author search ----

  test.skipIf(missing(H200K) !== null)(
    `B3, SC-010 on H200K: an author search gives the final count within Git's own time plus max(10%, 500 ms), cold and warm (median of ${RUNS}); the input targets hold`,
    async () => {
      const w = world(H200K);
      const args = historySearchArgs(null, null, { author: "fixture" });
      const git = Array.from({ length: RUNS + 1 }, () => gitRun(w.repo, args, Buffer.from(w.input)));
      const count = git[0]!.out.toString("utf8").split("\n").filter((l) => l !== "").length;
      const warm = median(git.slice(1).map((r) => r.ms));
      console.log(`OBSERVATION ${TASK}: B3 Git's own time of ${js(args)}: ${count} commits; run 0 ${r1(git[0]!.ms)} ms, median of ${RUNS} ${r1(warm)} ms`);
      const s = await session("author", w.repo, w.top, w.first);
      const sampler = startSampler(s.app.pid);
      const failures: string[] = [];
      try {
        const base = await baseWindow(sampler);
        const series: number[] = [];
        for (let run = 0; run <= RUNS + 1; run++) {
          const probe = run === RUNS + 1;
          const searches = ipcOf(s).finished("search_history").length;
          await focusOn(s.c, buttonNamed("Filter options"), "the Filter options button");
          await press(s.c, "Enter");
          await until<boolean>(s.c, "the Author field with focus", `document.activeElement?.tagName === 'INPUT' && !!(${FILTER_OPTIONS})?.contains(document.activeElement)`, (v) => v);
          await s.c.send("Input.insertText", { text: "fixture" });
          const done = `${COUNT} === ${js(finalText(count))}`;
          if (probe) {
            if (!(await probeInPlace(s.c, "author search", () => shiftKey(s.c), () => press(s.c, "Enter"), () => until<boolean>(s.c, "the final count", done, (v) => v, SEARCH_LIMIT_MS)))) failures.push("SC-010 author search");
          } else {
            const { value } = await measured(TASK, s, sampler, `B3 author search run ${run}`, base.bytes, () => timed(s.c, `author-${run}`, [done], () => press(s.c, "Enter"), SEARCH_LIMIT_MS));
            const ms = value[0]!;
            if (run === 0) {
              console.log(`OBSERVATION ${TASK}: B3 cold (the first search of the session): ${r1(ms)} ms, budget ${r1(b3(git[0]!.ms))} ms`);
              if (ms > b3(git[0]!.ms)) failures.push("B3 cold");
            } else series.push(ms);
          }
          const r = await reply(s, "search_history", searches + 1);
          if (r.state !== "succeeded" || r.result?.matches !== count) throw new Error(`run ${run}: the search gave ${js(r)}, Git lists ${count} commits`);
          await until<boolean>(s.c, "the closed Filter options popover", `!(${FILTER_OPTIONS})`, (v) => v);
          await focusOn(s.c, buttonNamed("Clear author filter"), "the author chip clear button");
          await press(s.c, "Enter");
          await until<boolean>(s.c, "the cleared author filter", `${chipText("author")} === null && ${COUNT} === null && ${SETTLED}`, (v) => v);
        }
        if (recordFor(TASK, "B3 author search", series, b3(warm)) > b3(warm)) failures.push("B3 warm");
        expect(failures).toEqual([]);
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(30),
  );

  // ---- B4: the first rows of the first-parent view ----

  async function firstParentOn(s: Session): Promise<void> {
    await focusOn(s.c, `[...document.querySelectorAll('[role=menubar] [role=menuitem]')].find((e) => e.textContent.trim() === 'View')`, "the View menu");
    await press(s.c, "Enter");
    await focusOn(s.c, `[...document.querySelectorAll('[role=menuitemcheckbox]')].find((e) => e.textContent.trim() === 'First parent only')`, "the First parent only item");
  }
  // The new view answers `open_history` and its first `load_history`, then its chip and rows show.
  async function newView(s: Session, chip: string, slot: string, act: () => Promise<void>): Promise<number> {
    const [opens, loads] = ["open_history", "load_history"].map((command) => ipcOf(s).finished(command).length);
    const from = performance.now();
    await act();
    for (const [command, n] of [["open_history", opens! + 1], ["load_history", loads! + 1]] as const) {
      const r = await reply(s, command, n);
      if (r.state !== "succeeded") throw new Error(`${command} of the ${chip} view: ${js(r)}`);
    }
    await until<boolean>(s.c, `the first rows of the ${chip} view`, `${chipText(slot)} === ${js(chip)} && ${rowCount} > 0`, (v) => v);
    return performance.now() - from;
  }

  test.skipIf(missing(H200K) !== null)(
    `B4 on H200K: the first rows of the first-parent view, recorded beside Git's own time (${RUNS} runs, no fixed target)`,
    async () => {
      const w = world(H200K);
      const git = Array.from({ length: RUNS + 1 }, () => gitRun(w.repo, historyLoadArgs(true), Buffer.from(w.input)).ms);
      console.log(`OBSERVATION ${TASK}: B4 Git's own time of the complete ${js(historyLoadArgs(true))}: run 0 ${r1(git[0]!)} ms, median of ${RUNS} ${r1(median(git.slice(1)))} ms`);
      const s = await session("first-parent", w.repo, w.top, w.first);
      const sampler = startSampler(s.app.pid);
      try {
        const base = await baseWindow(sampler);
        const series: number[] = [];
        for (let run = 0; run <= RUNS; run++) {
          await firstParentOn(s);
          // The test clock and the CDP poll are in this time, so it is an upper bound.
          const { value } = await measured(TASK, s, sampler, `B4 first-parent run ${run}`, base.bytes, () => newView(s, "First parent only", "first-parent", () => press(s.c, "Enter")));
          if (run === 0) console.log(`OBSERVATION ${TASK}: B4 cold (the first first-parent view of the session): at most ${r1(value)} ms`);
          else series.push(value);
          await closeMenu(s);
          await focusOn(s.c, buttonNamed("Show all parents"), "the first-parent chip clear button");
          await press(s.c, "Enter");
          await until<boolean>(s.c, "the view with all parents", `${chipText("first-parent")} === null && ${rowCount} > 0 && ${SETTLED}`, (v) => v);
          await ipcQuiet(ipcOf(s), "the view with all parents");
        }
        recordFor(TASK, "B4 the first rows of the first-parent view, at most", series);
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(20),
  );

  // ---- B5: the memory bounds on 1,000,000 commits (002 SC-002) ----

  for (const view of ["first-parent", "selected scope"] as const) {
    test.skipIf(missing(H1M) !== null)(
      `B5 on H1M: the ${view} view adds at most 16 MiB after its first load step and at most 128 MiB after End and after a return to the top`,
      async () => {
        const w = world(H1M);
        const branch = "line-1";
        const start = async (label: string, repo: string, top: string, first: string) => {
          const s = await session(label, repo, top, first);
          if (view === "first-parent") {
            await firstParentOn(s);
            await newView(s, "First parent only", "first-parent", () => press(s.c, "Enter"));
            await closeMenu(s);
          } else {
            await showReferences(s.c, STEP_LIMIT_MS);
            await focusOn(s.c, `[...document.querySelectorAll('[role=treeitem]')].find((e) => (e.getAttribute('aria-label') ?? '').startsWith('${branch}, local branch'))`, `the row ${branch}`);
            await press(s.c, "F10", MOD.Shift);
            await until<string | null>(s.c, "the branch menu", `(${MENU})?.getAttribute('aria-label') ?? null`, (v) => v === `Actions for ${branch}`);
            await focusOn(s.c, `[...(${MENU}).querySelectorAll('[role=menuitem]')].find((e) => e.querySelector('[data-slot=menu-label]')?.textContent === "Show only this branch's history")`, "the scope item");
            await newView(s, `Branches: ${branch}`, "scope", () => press(s.c, "Enter"));
          }
          await ipcQuiet(ipcOf(s), "the first load step");
          return s;
        };
        // 002 SC-002: the base is the same worktree with a one-commit history.
        const one = fixturePath(`${H1M.name}-${view === "first-parent" ? "fp" : "scope"}-base`);
        cpSync(w.repo, one, { recursive: true, filter: (from) => basename(from) !== ".git" });
        g(one, ["init", "-q", "-b", "main"]);
        g(one, ["add", "-A"]);
        g(one, ["commit", "-q", "--no-verify", "--allow-empty", "-m", "base"]);
        g(one, ["branch", branch]);
        const windowOf = async (s: Session, sampler: Sampler, label: string) => {
          const x = await baseWindow(sampler);
          console.log(`OBSERVATION ${TASK}: B5 ${view}, ${label}: Arbareto ${mib(x.bytes)} MiB; split MiB: ${splitText(x.kinds)}`);
          return x.bytes;
        };
        const b = await start("b5-base", one, g(one, ["rev-parse", "--show-toplevel"]).trim(), g(one, ["rev-parse", "HEAD"]).trim());
        const bSampler = startSampler(b.app.pid);
        let base: number;
        try {
          base = await windowOf(b, bSampler, "one-commit base");
        } finally {
          await bSampler.stop();
          await end(b);
        }
        const s = await start("b5", w.repo, w.top, w.first);
        const sampler = startSampler(s.app.pid);
        const failures: string[] = [];
        const check = (label: string, bytes: number, budget: number) => {
          console.log(`OBSERVATION ${TASK}: B5 ${view}, ${label}: added ${mib(bytes - base)} MiB, budget ${mib(budget)} MiB`);
          if (bytes - base > budget) failures.push(label);
        };
        try {
          expect(descendants(s.app.pid).filter((r) => /^git/i.test(r.name)).map((r) => `${r.pid} ${r.name}`)).toEqual([]);
          check("after the first load step", await windowOf(s, sampler, "after the first load step"), FIRST_STEP_BYTES);
          const { value: rows, grown } = await measured(TASK, s, sampler, `B5 ${view} End`, base, () => loadAll(s));
          console.log(`OBSERVATION ${TASK}: B5 ${view}: ${rows} loaded rows, peak during End ${mib(grown)} MiB above the base (record only)`);
          check("after End", await windowOf(s, sampler, "after End"), FULL_BYTES);
          await goHome(s);
          check("after the return to the top", await windowOf(s, sampler, "after the return to the top"), FULL_BYTES);
          expect(failures).toEqual([]);
        } finally {
          await sampler.stop();
          await end(s);
        }
      },
      caseTimeout(60),
    );
  }

  // ---- T043: a slow rev-parse ----

  test.skipIf(missing(H1M) !== null)(
    `T043, SC-010 on H1M: a slow rev-parse shows Resolving…, the Go to field keeps the input targets, and Cancel ends it within ${INPUT_MAX_MS} ms with no Git process ${GONE_MS / 1000} s later (${CANCEL_RUNS} runs)`,
    async () => {
      const w = world(H1M);
      const text = `:/no such subject ${crypto.randomUUID()}`;
      const started = performance.now();
      const out = ownedGit(GIT!, FIXTURE_ROOT, w.repo, resolveRevisionArgs(text), { allowExit: [1] });
      const git = performance.now() - started;
      expect(out.byteLength).toBe(0);
      console.log(`OBSERVATION ${T043}: Git's own time of rev-parse ":/<no match>": ${r1(git)} ms`);
      if (git < SLOW_GIT_MS) throw new Error(`Git's own time ${r1(git)} ms is below ${SLOW_GIT_MS} ms; the run is not valid`);
      const s = await session("slow-rev-parse", w.repo, w.top, w.first);
      const failures: string[] = [];
      try {
        await openGoTo(s, text);
        const before = ipcOf(s).finished("resolve_revision").length;
        // A typed key changes the text only. The running resolve keeps its own text (GoToCommit.tsx `run`).
        const pass = await probeInPlace(s.c, "slow rev-parse", () => press(s.c, "x"), async () => {
          await press(s.c, "Enter");
          await until<boolean>(s.c, "Resolving…", `(${RESOLVING})?.querySelector('span')?.textContent === 'Resolving…'`, (v) => v);
        }, () => ipcOf(s).wait("resolve_revision", before + 1, STEP_LIMIT_MS));
        if (!pass) failures.push("SC-010 slow rev-parse");
        const refused = await reply(s, "resolve_revision", before + 1);
        expect({ code: refused.code }).toEqual({ code: "REVISION_NOT_RESOLVED" });
        for (let run = 0; run < CANCEL_RUNS; run++) {
          await openGoTo(s, text);
          const n = ipcOf(s).finished("resolve_revision").length;
          await press(s.c, "Enter");
          await focusOn(s.c, `(${RESOLVING})?.querySelector('button')`, "the Cancel button");
          const during = descendants(s.app.pid).filter((r) => /^git/i.test(r.name));
          const [ms] = await timed(s.c, `resolve-cancel-${run}`, [`${RESOLVING} === null`], () => press(s.c, "Enter"));
          const r = await reply(s, "resolve_revision", n + 1);
          if (r.state !== "canceled") throw new Error(`run ${run}: the resolve ended as ${js(r)} before Cancel; the run is not valid`);
          await Bun.sleep(GONE_MS);
          const records = processRecords();
          const left = during.filter((p) => records.some((x) => x.pid === p.pid && x.created === p.created));
          console.log(`OBSERVATION ${T043}: resolve Cancel run ${run}: ${r1(ms!)} ms, budget ${INPUT_MAX_MS} ms; Git processes at Cancel ${js(during.map((p) => `${p.pid} ${p.name}`))}, alive ${GONE_MS / 1000} s later ${js(left.map((p) => `${p.pid} ${p.name}`))}`);
          if (ms! > INPUT_MAX_MS) failures.push(`run ${run}: Cancel ${r1(ms!)} ms`);
          if (left.length > 0) failures.push(`run ${run}: ${left.length} Git processes alive`);
        }
        expect(failures).toEqual([]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(15),
  );
});
