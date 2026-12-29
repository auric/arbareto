// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T040 (History part): the budgets B1 to B4 and B9 of plan.md "Budgets" (spec SC-007) in the packaged app-folder copy (`ARBARETO_APP_DIR`). `Local: Windows`, `Local: package`.
// B1 runs on H200KP and B2 and B3 on H1MP, each with and without a commit-graph. A case without its cached fixture skips and names the missing capability (history-path-fixtures.ts `pathCase`).
// The cached repositories stay untouched: each case opens a copy below the fixture root.
// Git's own time is the wall time of the service argv (`historySearchArgs`) with the view start points on stdin. The final count must equal its output.
// "Cold" is the first search of a new app session, and the first Git run on a new copy. A cold run after a reboot (002 SC-006) is unverified.
// The B1 to B3 memory base is the complete History of a session before its first search. Each search target has its own session (plan.md "Budget rules", user decisions 2026-12-11, 2026-12-16, 2026-12-17).
// The one-commit base of 002 SC-002 (a session on a one-commit repository with the same working files) stays as a record only.
// The shared steps, the CPU record, and the memory sampler are in path-tree-perf.ts.

import { describe, expect, test } from "bun:test";
import { cpSync, existsSync } from "node:fs";
import { basename, dirname } from "node:path";
import { historySearchArgs } from "../../src/git-service/commands";
import { fixturePath, FIXTURE_ROOT, ownedGit } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { startPoints, type LargeSpec } from "../git/history-fixtures";
import { H1MP, H200KP, pathFixture } from "../git/history-path-fixtures";
import { printOrigin } from "../origin";
import { MOD } from "./cdp";
import { descendants, processRecords, SETTLED } from "./installed-app";
import { median, mib, splitText } from "./perf-memory";
import { hasCommitGraph } from "./perf-fixtures";
import { baseWindow, caseTimeout, cpuRecord, focusOn, gitRun, held, historyList, ipcOf, ipcQuiet, js, MEMORY_RUNS, MIB, packaged, peak, plateau, press, probing, r1, record, RUNS, snapshot, startSampler, STEP_LIMIT_MS, TASK, timed, until, WINDOW_MS, type Held, type Session } from "./path-tree-perf";

for (const source of ["../../src/git-service/commands.ts", "../../src/frontend/history/HistoryList.tsx", "../../src/frontend/history/HistoryFilter.tsx", "../../src/frontend/state/history-view.ts"]) printOrigin(source, import.meta.dir);

// ---- Budgets (plan.md "Budgets", fixed 2026-11-26) ----

// B1, B2: Git's own time plus max(10%, 500 ms) (002 SC-006).
const b1 = (gitMs: number) => gitMs + Math.max(0.1 * gitMs, 500);
// B1, B2 memory and B3: the 002 SC-002 search checkpoint.
const SEARCH_BYTES = 128 * MIB;
// B4: 002 SC-010.
const B4_STOP_MS = 1_000;
const B4_GONE_MS = 5_000;
const CANCEL_RUNS = 5;
// A bound of the test step, not a budget.
const SEARCH_LIMIT_MS = 15 * 60_000;
const FULL_LOAD_LIMIT_MS = 10 * 60_000;

// ---- Page expressions (HistoryList.tsx, HistoryFilter.tsx `countText`) ----

const fmt = new Intl.NumberFormat("en-US");
const finalText = (n: number) => `${fmt.format(n)} ${n === 1 ? "match" : "matches"}, search complete`;
const COUNT = `((${historyList})?.parentElement?.querySelector('span[role=status].num')?.textContent ?? null)`;
const CHIP = `document.querySelector('[data-slot=path-chip] [role=note]')`;
const PATH_PROGRESS = `([...((${historyList})?.parentElement?.querySelectorAll('p') ?? [])].find((p) => p.firstElementChild?.textContent === 'Searching the history of the selected files…') ?? null)`;
const CANCEL = `(${PATH_PROGRESS})?.querySelector('button')`;
const treeItem = (label: string) => `document.querySelector(${js(`[data-section=changedFiles] [role=treeitem][aria-label="${label}"]`)})`;
// diff-tree(1) `--name-status` letters of the fixture commits and the CommitChanges.tsx status words.
const STATUS: Record<string, string> = { M: "modified", A: "added" };

describe.skipIf(process.platform !== "win32")("T040 packaged History path budgets", () => {
  const { reason, session, end, toCommit } = packaged();
  const g = (repo: string, args: string[], input?: string) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, input === undefined ? {} : { input: Buffer.from(input) }).toString("utf8");

  // ---- Fixtures ----

  type World = { repo: string; top: string; input: string; first: string; target: string; path: string; status: string };
  const worlds = new Map<string, World>();
  // A copy of the cached fixture. The target is the newest commit without a merge. It changes one file.
  function world(spec: LargeSpec, graph: boolean): World {
    const name = `${spec.name}-${graph ? "graph" : "no-graph"}`;
    const known = worlds.get(name);
    if (known !== undefined) return known;
    const repo = fixturePath(name);
    if (existsSync(repo)) throw new Error(`copy target exists: ${repo}`);
    cpSync(pathFixture(GIT!, spec, graph).repo, repo, { recursive: true });
    ownedGit(GIT!, FIXTURE_ROOT, repo, ["update-index", "-q", "--refresh"], { allowExit: [0, 1] });
    expect({ name, graph: hasCommitGraph(GIT!, repo) }).toEqual({ name, graph });
    const input = startPoints(GIT!, FIXTURE_ROOT, repo).map((oid) => `${oid}\n`).join("");
    const newest = (more: string[]) => g(repo, ["rev-list", "--date-order", "-n", "1", ...more, "--stdin"], input).trim();
    const target = newest(["--no-merges"]);
    const records = g(repo, ["diff-tree", "-r", "-z", "--no-commit-id", "--name-status", target]).split("\0").filter((x) => x !== "");
    if (records.length !== 2 || STATUS[records[0]!] === undefined) throw new Error(`${name}: the target ${target} does not change exactly one file: ${js(records)}`);
    const w = { repo, top: g(repo, ["rev-parse", "--show-toplevel"]).trim(), input, first: newest([]), target, path: records[1]!, status: STATUS[records[0]!]! };
    console.log(`OBSERVATION ${TASK}: ${name}: the copy of the cached fixture; target ${target} changes ${w.path} (${w.status})`);
    worlds.set(name, w);
    return w;
  }
  // `pathFixture` refuses a cached build that does not match its manifest. It builds only a fixture that ARBARETO_HISTORY_FIXTURES names.
  const checked = new Map<string, string | null>();
  function missing(spec: LargeSpec): string | null {
    if (reason !== null) return reason;
    if (checked.has(spec.name)) return checked.get(spec.name)!;
    let why: string | null = null;
    try {
      for (const graph of [false, true]) pathFixture(GIT!, spec, graph);
    } catch (e) {
      why = `missing capability history-fixture-${spec.name.toLowerCase()}: ${(e as Error).message}`;
      console.log(`SKIP ${TASK} ${spec.name}: ${why} (unverified)`);
    }
    checked.set(spec.name, why);
    return why;
  }

  // Git's own time of the path search: run 0 on the new copy, then RUNS counted runs.
  function oracle(w: World, path: string, label: string): { count: number; cold: number; warm: number } {
    const args = historySearchArgs(null, [path]);
    const runs = Array.from({ length: RUNS + 1 }, () => gitRun(w.repo, args, Buffer.from(w.input)));
    const count = runs[0]!.out.toString("utf8").split("\n").filter((l) => l !== "").length;
    const warm = median(runs.slice(1).map((r) => r.ms));
    console.log(`OBSERVATION ${TASK}: ${label}: Git's own time of ${js(args)} -- ${count} commits; run 0 ${r1(runs[0]!.ms)} ms, runs 1 to ${RUNS} ${js(runs.slice(1).map((r) => r1(r.ms)))} ms, median ${r1(warm)} ms`);
    return { count, cold: runs[0]!.ms, warm };
  }

  // The 002 SC-002 one-commit base, a record only: the Arbareto bytes of a session on the same working files with a one-commit history.
  const bases = new Map<string, number>();
  async function base(spec: LargeSpec, w: World): Promise<number> {
    const known = bases.get(spec.name);
    if (known !== undefined) return known;
    const repo = fixturePath(`${spec.name}-base`);
    cpSync(w.repo, repo, { recursive: true, filter: (from) => basename(from) !== ".git" });
    g(repo, ["init", "-q", "-b", "main"]);
    g(repo, ["add", "-A"]);
    g(repo, ["commit", "-q", "--no-verify", "-m", "base"]);
    const s = await session(`${spec.name}-base`, repo, g(repo, ["rev-parse", "--show-toplevel"]).trim(), g(repo, ["rev-parse", "HEAD"]).trim());
    const sampler = startSampler(s.app.pid);
    try {
      const { bytes, kinds } = await baseWindow(sampler);
      console.log(`OBSERVATION ${TASK}: ${spec.name} memory base (one-commit repository, record only): Arbareto ${mib(bytes)} MiB, median of ${WINDOW_MS / 1000} s; split MiB: ${splitText(kinds)}`);
      bases.set(spec.name, bytes);
      return bytes;
    } finally {
      await sampler.stop();
      await end(s);
    }
  }

  // Selects the target commit and focuses its file row.
  async function toFile(s: Session, w: World): Promise<void> {
    await toCommit(s, w.target);
    const profile = await s.c.evaluate<string | null>(`document.querySelector('[data-profile]')?.dataset.profile ?? null`);
    if (profile !== "wide" && profile !== "narrow") throw new Error(`layout profile ${js(profile)}: the case needs the wide or narrow profile (profiles.ts)`);
    await focusOn(s.c, treeItem(`${basename(w.path)}, ${w.status}`), `the file row ${w.path}`);
    await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v);
  }
  type Reply = { state: string; code?: string; result?: { matches?: number; startCount?: number } };
  const reply = async (s: Session, command: string, n: number) => ipcOf(s).body<Reply>((await ipcOf(s).wait(command, n, STEP_LIMIT_MS))[n - 1]!);

  // ---- B1, B2, B3, B9 ----

  for (const spec of [H200KP, H1MP]) {
    const skip = missing(spec);
    for (const graph of [false, true]) {
      const tag = `${spec.name} ${graph ? "with" : "without"} a commit-graph`;
      const id = spec === H200KP ? "B1" : "B2";
      test.skipIf(skip !== null)(
        `${id}${spec === H1MP ? ", B3" : ""}, B9 on ${tag}: F and H give the final count within Git's own time plus max(10%, 500 ms), cold and warm (median of ${RUNS}); the view adds at most 128 MiB; the SC-005 input targets hold`,
        async () => {
          const w = world(spec, graph);
          const folder = dirname(w.path);
          const targets = [
            { label: `${id} F on ${w.path}`, key: "f", row: treeItem(`${basename(w.path)}, ${w.status}`), path: w.path, timeBudget: true },
            { label: `${id} H on ${w.path}`, key: "h", row: treeItem(`${basename(w.path)}, ${w.status}`), path: w.path, timeBudget: true },
            // Plan.md B3: a root-folder filter. The folder row name is "<path>, <changed file count>" (CommitChanges.tsx).
            ...(spec === H1MP ? [{ label: `B3 F on the folder ${folder}`, key: "f", row: treeItem(`${folder}, 1`), path: folder, timeBudget: false }] : []),
          ];
          const git = new Map([...new Set(targets.map((t) => t.path))].map((path) => [path, oracle(w, path, `${tag}, ${path}`)]));
          const oneCommit = await base(spec, w);
          const failures: string[] = [];
          // The cold time: the first search of a session on the demand-loaded History (plan.md D6). This search also completes the History load.
          const coldTarget = targets.find((t) => t.timeBudget)!;
          const coldSession = await session(`${spec.name}-${graph}-cold`, w.repo, w.top, w.first);
          try {
            const open = await reply(coldSession, "open_history", 1);
            expect({ state: open.state, startCount: open.result?.startCount }).toEqual({ state: "succeeded", startCount: w.input.split("\n").length - 1 });
            await toFile(coldSession, w);
            await ipcQuiet(ipcOf(coldSession), "the loaded History");
            const o = git.get(coldTarget.path)!;
            await focusOn(coldSession.c, coldTarget.row, `the row of ${coldTarget.path}`);
            const cpu = cpuRecord(coldSession.app.pid);
            const [ms] = await timed(coldSession.c, `${coldTarget.key}-cold`, [`${COUNT} === ${js(finalText(o.count))}`], () => press(coldSession.c, coldTarget.key), SEARCH_LIMIT_MS);
            const r = await reply(coldSession, "search_history", 1);
            if (r.state !== "succeeded" || r.result?.matches !== o.count) throw new Error(`${coldTarget.label} cold: the search gave ${js(r)}, Git lists ${o.count} commits`);
            cpu(`${tag}, ${coldTarget.label}, cold`);
            console.log(`OBSERVATION ${TASK}: ${tag}, ${coldTarget.label}: cold (the first search of the session) ${r1(ms!)} ms, budget ${r1(b1(o.cold))} ms (Git run 0 ${r1(o.cold)} ms)`);
            if (ms! > b1(o.cold)) failures.push(`${tag}, ${coldTarget.label}: cold ${r1(ms!)} ms`);
          } finally {
            await end(coldSession);
          }
          for (const t of targets) {
            const s = await session(`${spec.name}-${graph}-${t.key}`, w.repo, w.top, w.first);
            const sampler = startSampler(s.app.pid);
            try {
              const open = await reply(s, "open_history", 1);
              expect({ state: open.state, startCount: open.result?.startCount }).toEqual({ state: "succeeded", startCount: w.input.split("\n").length - 1 });
              await toFile(s, w);
              await ipcQuiet(ipcOf(s), "the loaded History");
              const { bytes: demandBytes, kinds: demandKinds } = await baseWindow(sampler);
              console.log(`OBSERVATION ${TASK}: ${tag}, ${t.label}: memory of the demand-loaded History of its own session before its first search (record only): Arbareto ${mib(demandBytes)} MiB, median of ${WINDOW_MS / 1000} s; split MiB: ${splitText(demandKinds)}`);
              // User decision 2026-12-16 (plan.md "Budgets"): the B1 to B3 memory base is the complete History in the same session. User decision 2026-12-17: each target has its own session.
              await focusOn(s.c, historyList, "the History list");
              const loads = ipcOf(s).finished("load_history").length;
              const from = performance.now();
              await press(s.c, "End");
              for (let n = loads + 1; ; n++) {
                const left = FULL_LOAD_LIMIT_MS - (performance.now() - from);
                if (left <= 0) throw new Error(`${tag}: the History did not complete within ${FULL_LOAD_LIMIT_MS} ms of End`);
                const r = await ipcOf(s).body<{ state: string; result?: { complete?: boolean; rows?: number } }>((await ipcOf(s).wait("load_history", n, left))[n - 1]!);
                if (r.state !== "succeeded") throw new Error(`${tag}: load_history reply ${n} after End: ${js(r)}`);
                if (r.result?.complete === true) break;
              }
              // End selects the last row after the complete reply (history-view.ts end()). A selection key before that select cancels it (019 T050), so the case waits for it.
              await until<boolean>(s.c, "the selected last commit after End", `(() => { const o = (${historyList})?.querySelector('[role=option][aria-selected=true]'); const n = o?.getAttribute('aria-setsize'); return n != null && n !== '-1' && o.getAttribute('aria-posinset') === n; })()`, (v) => v);
              await toFile(s, w);
              await ipcQuiet(ipcOf(s), "the complete History");
              const sent = ipcOf(s).calls().length;
              const { bytes: baseBytes, kinds } = await baseWindow(sampler);
              console.log(`OBSERVATION ${TASK}: ${tag}, ${t.label}: memory base (the complete History of its own session before its first search): Arbareto ${mib(baseBytes)} MiB, median of ${WINDOW_MS / 1000} s; ${ipcOf(s).calls().length - sent} IPC calls in the window; split MiB: ${splitText(kinds)}`);
              console.log(`RECORD ${TASK}: ${tag}, ${t.label}: the full History load (End to the complete list) added ${mib(baseBytes - demandBytes)} MiB to Arbareto (no budget); service ${mib(kinds.service - demandKinds.service)} MiB, renderer ${mib(kinds.wvRenderer - demandKinds.wvRenderer)} MiB`);
              const o = git.get(t.path)!;
              const done = `${COUNT} === ${js(finalText(o.count))}`;
              const series: number[] = [];
              let grown = 0;
              for (let run = 0; run <= RUNS + 1; run++) {
                const probe = run === RUNS + 1;
                await focusOn(s.c, t.row, `the row of ${t.path}`);
                const searches = ipcOf(s).finished("search_history").length;
                const cpu = cpuRecord(s.app.pid);
                const from = Date.now();
                let ms = 0;
                if (probe) {
                  const inputs = await probing(s.c, `${tag}, ${t.label}`, () => press(s.c, t.key), () => until<string | null>(s.c, "the final count", COUNT, (v) => v === finalText(o.count), SEARCH_LIMIT_MS));
                  if (!inputs.pass) failures.push(`B9 ${tag}, ${t.label}`);
                } else [ms] = await timed(s.c, `${t.key}-${run}`, [done], () => press(s.c, t.key), SEARCH_LIMIT_MS);
                const to = Date.now();
                const r = await reply(s, "search_history", searches + 1);
                if (r.state !== "succeeded" || r.result?.matches !== o.count) throw new Error(`${t.label} run ${run}: the search gave ${js(r)}, Git lists ${o.count} commits`);
                cpu(`${tag}, ${t.label}, run ${run}`);
                const p = await peak(sampler, from, to);
                grown = Math.max(grown, p.bytes - baseBytes);
                console.log(`OBSERVATION ${TASK}: memory ${tag}, ${t.label}, run ${run}: peak Arbareto ${mib(p.bytes)} MiB, minus the base of its own session ${mib(p.bytes - baseBytes)} MiB, minus the one-commit base ${mib(p.bytes - oneCommit)} MiB (record only); Git apart, peak ${mib(p.git)} MiB; split MiB: ${p.split}`);
                if (!probe && run > 0) series.push(ms);
                await press(s.c, "h", MOD.Ctrl | MOD.Shift);
                await until<boolean>(s.c, "the cleared path filter", `${CHIP} === null && ${COUNT} === null && ${SETTLED}`, (v) => v);
              }
              const m = record(`${tag}, ${t.label}: the key to the final count`, series, t.timeBudget ? b1(o.warm) : undefined);
              if (t.timeBudget && m > b1(o.warm)) failures.push(`${tag}, ${t.label}: warm median ${r1(m)} ms`);
              console.log(`OBSERVATION ${TASK}: ${tag}, ${t.label}: the most the view added ${mib(grown)} MiB, budget ${mib(SEARCH_BYTES)} MiB`);
              if (grown > SEARCH_BYTES) failures.push(`${tag}, ${t.label}: memory ${mib(grown)} MiB`);
              // T069: the untimed memory runs, apart from the timed series, because a forced garbage collection changes timing.
              const runs: Held[] = [];
              for (let run = 1; run <= MEMORY_RUNS; run++) {
                await focusOn(s.c, t.row, `the row of ${t.path}`);
                const searches = ipcOf(s).finished("search_history").length;
                await press(s.c, t.key);
                await until<string | null>(s.c, "the final count", COUNT, (v) => v === finalText(o.count), SEARCH_LIMIT_MS);
                const r = await reply(s, "search_history", searches + 1);
                if (r.state !== "succeeded" || r.result?.matches !== o.count) throw new Error(`${t.label} memory run ${run}: the search gave ${js(r)}, Git lists ${o.count} commits`);
                runs.push(await held(s.c, sampler, `${tag}, ${t.label}, memory run ${run}`));
                await press(s.c, "h", MOD.Ctrl | MOD.Shift);
                await until<boolean>(s.c, "the cleared path filter", `${CHIP} === null && ${COUNT} === null && ${SETTLED}`, (v) => v);
              }
              if (runs.length > 0) plateau(`${tag}, ${t.label}`, runs);
              if (MEMORY_RUNS > 0) await snapshot(s.c, `${tag}, ${t.label}, after the searches`);
            } finally {
              await sampler.stop();
              await end(s);
            }
          }
          expect(failures).toEqual([]);
        },
        caseTimeout(spec === H1MP ? 240 : 60),
      );
    }
  }

  // ---- B4: Cancel during the path walk (002 SC-010) ----

  test.skipIf(missing(H200KP) !== null)(
    `B4 on ${H200KP.name} without a commit-graph: Cancel during the path walk ends the search within 1 s, and no Git process of the search runs 5 s later (${CANCEL_RUNS} runs)`,
    async () => {
      const w = world(H200KP, false);
      const s = await session("cancel", w.repo, w.top, w.first);
      const failures: string[] = [];
      try {
        await toFile(s, w);
        const row = treeItem(`${basename(w.path)}, ${w.status}`);
        for (let run = 0; run < CANCEL_RUNS; run++) {
          await focusOn(s.c, row, "the file row");
          const searches = ipcOf(s).finished("search_history").length;
          await press(s.c, "f");
          await focusOn(s.c, CANCEL, "the path search Cancel button");
          const during = descendants(s.app.pid).filter((r) => /^git/i.test(r.name));
          // The stop is the arrival of the search reply, read on the test clock: an upper bound.
          const sent = performance.now();
          const [shown] = await timed(s.c, `cancel-${run}`, [`!(${PATH_PROGRESS}) && ${CHIP} === null`], () => press(s.c, "Enter"));
          await ipcOf(s).wait("search_history", searches + 1, STEP_LIMIT_MS);
          const stopped = performance.now() - sent;
          const r = await reply(s, "search_history", searches + 1);
          // A search that finished before Cancel is no valid run.
          if (r.state !== "canceled") throw new Error(`run ${run}: the search ended as ${js(r)} before Cancel; the run is not valid`);
          await Bun.sleep(B4_GONE_MS);
          const records = processRecords();
          const left = during.filter((p) => records.some((x) => x.pid === p.pid && x.created === p.created));
          console.log(`OBSERVATION ${TASK}: B4 run ${run}: Cancel to the canceled reply at most ${r1(stopped)} ms, budget ${B4_STOP_MS} ms; Cancel to the full history frame ${r1(shown!)} ms; Git processes at Cancel ${js(during.map((p) => `${p.pid} ${p.name}`))}, alive ${B4_GONE_MS / 1000} s later ${js(left.map((p) => `${p.pid} ${p.name}`))}`);
          if (stopped > B4_STOP_MS) failures.push(`run ${run}: stop ${r1(stopped)} ms`);
          if (left.length > 0) failures.push(`run ${run}: ${left.length} Git processes alive`);
          await until<boolean>(s.c, "a settled full history", `${COUNT} === null && ${SETTLED}`, (v) => v);
        }
        expect(failures).toEqual([]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(20),
  );
});
