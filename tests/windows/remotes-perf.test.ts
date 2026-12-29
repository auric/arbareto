// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 022 T029: SC-008 and the budgets B1 to B11 of plan.md "Budgets" in the packaged app-folder copy (`ARBARETO_APP_DIR`). `Local: package`, on a quiet PC.
// The fixture is a copy of M with 20 remotes and 10,000 remote-tracking branches. All remotes are one local bare repository, so no step uses the network.
// SC-008 names a limit and no statistic. Accepted reading (main session, 2026-12-24): every counted run must meet the limit.
// "Cold" has the meaning of 024 plan.md "Budgets": the first run of each workload after the app start.
// The time runs from the key event to the first frame that shows the result. One extra run of each workload holds the input probe, the CPU record, and the memory samples.
// The steps, the CPU record, and the memory sampler are in path-tree-perf.ts, so their log lines name T040.
// Control on a changed app build: a delay of 1 s in `listRemotes` (src/git-service/remotes.ts); B1 must fail.

import { describe, expect, test } from "bun:test";
import { cpus } from "node:os";
import { join } from "node:path";
import { FIXTURE_ROOT, fixtureDir, ownedGit } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { commandLog } from "./autofetch-app";
import { MOD, type Cdp } from "./cdp";
import { EVENT_THRESHOLD_MS, keyDurations } from "./event-timing";
import { SETTLED } from "./installed-app";
import { openSettings } from "./packaged-access";
import { caseTimeout, cpuRecord, focusOn, ipcOf, js, MIB, packaged, press, r1, record, RUNS, startSampler, STEP_LIMIT_MS, timed, until } from "./path-tree-perf";
import { copyPerfFixture, ensurePerfFixture, PERF_M } from "./perf-fixtures";
import { mib } from "./perf-memory";
import { summarize } from "./sync-harness";

for (const source of ["../../src/git-service/remotes.ts", "../../src/frontend/settings/RemotesPage.tsx", "./path-tree-perf.ts"]) printOrigin(source, import.meta.dir);

const TASK = "T029";
const REMOTES = 20;
const BRANCHES = 500;
// History refuses more than 10,000 references (src/frontend/history/HistoryList.tsx `limitText`). The fixture holds 10,000 remote-tracking branches and the local branches of M.
const HISTORY_LIMIT = "History not shown. This repository has more than 10,000 references. Arbareto reads at most 10,000 references.";
// plan.md "Budgets" B1 to B10.
const OPEN_MS = 200;
const CHANGE_MS = 300;
const COLD = 2;
const INPUT_P95_MS = 100;
const INPUT_MAX_MS = 500;
const TASK_MAX_MS = 500;
const ACTIVE_BYTES = 1024 * MIB;
const IDLE_BYTES = 500 * MIB;
const IDLE_CPU = 0.01;
// 001 plan.md "Idle memory": 30 seconds settling, then 60 seconds of samples.
const SETTLE_MS = 30_000;
const IDLE_MS = 60_000;
const PROBE_INTERVAL_MS = 100;
// One Git step of the fixture setup.
const GIT_STEP_MS = 300_000;

const PAGE = "document.querySelector('[data-slot=remotes-page]')";
const LIST = "(" + PAGE + ")?.querySelector('[role=listbox]')";
const FORM = "document.querySelector('[data-slot=remote-form]')";
const TAB = "[...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.trim() === 'Remotes')";
// The pages list activates a tab on focus, so the tab before "Remotes" shows its own page.
const TAB_BEFORE = "(() => { const tabs = [...document.querySelectorAll('[role=tab]')]; return tabs[tabs.indexOf(" + TAB + ") - 1]; })()";
const name = (i: number) => "r" + String(i).padStart(2, "0");
const row = (remote: string) => "(" + PAGE + ")?.querySelector('[data-remote=" + js(remote) + "]')";
const button = (scope: string, text: string) => "[...((" + scope + ")?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === " + js(text) + ")";
const tool = (text: string) => button("(" + PAGE + ")?.querySelector('[role=toolbar]')", text);
const field = (label: string) => "([...((" + FORM + ")?.querySelectorAll('label') ?? [])].find((l) => l.firstChild?.textContent === " + js(label) + ")?.querySelector('input') ?? null)";
const MENU = "[...document.querySelectorAll('[role=menu]')].find((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))";
const DIALOG = "document.querySelector('[role=alertdialog]')";
const SHOWN = "(" + PAGE + ")?.querySelectorAll('[data-remote]').length >= " + REMOTES;

describe.skipIf(process.platform !== "win32")("T029 packaged Remotes budgets", () => {
  const { reason, session, end } = packaged();
  if (reason !== null) console.log("SKIP " + TASK + " app: " + reason + " (unverified)");

  const type = async (c: Cdp, label: string, text: string) => {
    await focusOn(c, field(label), "the " + label + " field");
    await c.evaluate("(" + field(label) + ").select(); true");
    await c.send("Input.insertText", { text });
    await until<string | null>(c, "the " + label + " text", "(" + field(label) + ")?.value ?? null", (v) => v === text);
  };
  const ready = async (c: Cdp, label: string) => {
    await until<boolean>(c, "a complete status read", SETTLED, (v) => v);
    await until<boolean>(c, label + " available", "!!(" + tool(label) + ") && (" + tool(label) + ").getAttribute('aria-disabled') !== 'true'", (v) => v);
  };
  const select = async (c: Cdp, remote: string) => {
    await c.evaluate("(" + row(remote) + ").click(); true");
    await until<string | null>(c, "the selected row " + remote, "(" + row(remote) + ")?.getAttribute('aria-selected') ?? null", (v) => v === "true");
  };
  const openForm = async (c: Cdp, label: string, first: string) => {
    await ready(c, label);
    await focusOn(c, tool(label), label);
    await press(c, "Enter");
    await until<boolean>(c, "the " + first + " field", "!!(" + field(first) + ")", (v) => v);
  };

  test.skipIf(reason !== null)(
    "SC-008 and B1 to B11: 20 remotes and 10,000 remote-tracking branches on M; the page within 200 ms, Add, Change URL, and the default push remote within 300 ms, a cold run within 2 times; input, stalls, memory, and idle CPU in budget",
    async () => {
      const repo = copyPerfFixture(GIT!, ensurePerfFixture(GIT!, PERF_M), "t029-m");
      const g = (cwd: string, args: string[], input?: string) => ownedGit(GIT!, FIXTURE_ROOT, cwd, args, { timeoutMs: GIT_STEP_MS, ...(input === undefined ? {} : { input: Buffer.from(input) }) }).toString("utf8").trim();
      const remoteDir = fixtureDir("t029-remote");
      const bare = join(remoteDir, "r.git");
      g(remoteDir, ["init", "-q", "--bare", "-b", "main", bare]);
      const tip = g(repo, ["rev-parse", "HEAD"]);
      const others = g(repo, ["remote"]);
      expect(others).toBe("");
      for (let i = 1; i <= REMOTES; i++) g(repo, ["remote", "add", name(i), bare]);
      g(repo, ["update-ref", "--stdin"], Array.from({ length: REMOTES * BRANCHES }, (_, n) => "create refs/remotes/" + name(1 + Math.floor(n / BRANCHES)) + "/b" + (n % BRANCHES) + " " + tip + "\n").join(""));
      g(repo, ["pack-refs", "--all"]);
      const s = await session("t029-m", repo, g(repo, ["rev-parse", "--show-toplevel"]), tip, true, { historyLimit: HISTORY_LIMIT });
      const c = s.c;
      const sampler = startSampler(s.app.pid);
      try {
        await c.evaluate("(() => { window.__t029 = []; new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__t029.push(e.duration); }).observe({ type: 'longtask' }); return true; })()");
        // B11: the sidebar read, a record only.
        const sidebar = ipcOf(s).calls().filter((x) => x.command === "list_remotes" && x.end !== null);
        for (const call of sidebar) console.log("OBSERVATION " + TASK + ": B11 listRemotes " + r1((call.end! - call.sent) * 1000) + " ms, " + Buffer.byteLength(js(await ipcOf(s).body(call))) + " bytes");
        const git = (await commandLog(c)).filter((r) => r.arguments.some((a) => a === "remote" || a.startsWith("refs/remotes") || a === "config"));
        console.log("OBSERVATION " + TASK + ": B11 Git processes of the configuration and remote reads " + git.length + ": " + js(git.map((r) => [r.arguments.slice(0, 4), r.durationMs])));

        await openSettings(s, "Remotes", PAGE);
        // The first page open above is a UI Automation step without a key time. The cold time of B1 comes from a second app start below.
        await until<boolean>(c, "the 20 rows", SHOWN, (v) => v);

        type Workload = { label: string; budget: number | null; prepare(i: number): Promise<void>; key: string; shown(i: number): string; after?(i: number): Promise<void> };
        const leave = async () => {
          await focusOn(c, TAB_BEFORE, "the page before Remotes");
          await until<boolean>(c, "the closed Remotes page", "!(" + PAGE + ")", (v) => v);
        };
        const open: Workload = { label: "B1 page open", budget: OPEN_MS, prepare: leave, key: "ArrowDown", shown: () => SHOWN };
        let marked = false;
        const changes: Workload[] = [
          { label: "B2 Add", budget: CHANGE_MS, prepare: async (i) => { await openForm(c, "Add remote", "Name"); await type(c, "Name", "add" + i); await type(c, "URL", bare); }, key: "Enter", shown: (i) => "!!(" + row("add" + i) + ") && !(" + FORM + ")" },
          { label: "B2 Change URL", budget: CHANGE_MS, prepare: async (i) => { await select(c, name(1)); await openForm(c, "Change URL…", "URL"); await type(c, "URL", bare + "-" + i); }, key: "Enter", shown: (i) => "(" + row(name(1)) + ")?.textContent.includes(" + js(bare + "-" + i) + ") === true" },
          {
            label: "B2 default push remote", budget: CHANGE_MS,
            prepare: async () => {
              await ready(c, "Remove…");
              await select(c, name(2));
              await focusOn(c, LIST, "the remote list");
              await press(c, "F10", MOD.Shift);
              const item = "[...((" + MENU + ")?.querySelectorAll('[role=menuitem]') ?? [])].find((e) => " + js(["Use as default push remote", "Stop using as default push remote"]) + ".includes(e.querySelector('[data-slot=menu-label]')?.textContent))";
              await focusOn(c, item, "the default push remote item");
              marked = await c.evaluate<boolean>("!!(" + row(name(2)) + ")?.querySelector('[data-slot=push-default]')");
            },
            key: "Enter", shown: () => "!!(" + row(name(2)) + ")?.querySelector('[data-slot=push-default]') === " + !marked,
          },
          // B4: Rename and the Prune check are recorded only.
          { label: "B4 Rename", budget: null, prepare: async (i) => { await select(c, i === 0 ? name(3) : "ren" + (i - 1)); await openForm(c, "Rename…", "New name"); await type(c, "New name", "ren" + i); }, key: "Enter", shown: (i) => "!!(" + row("ren" + i) + ")" },
          { label: "B4 Prune check", budget: null, prepare: async () => { await select(c, name(4)); await ready(c, "Prune…"); await focusOn(c, tool("Prune…"), "Prune…"); }, key: "Enter", shown: () => "!!(" + DIALOG + ")", after: async () => { await press(c, "Escape"); await until<boolean>(c, "the closed dialog", "!(" + DIALOG + ")", (v) => v); } },
        ];

        const misses: string[] = [];
        const over = (what: string, ok: boolean) => void (ok || misses.push(what));
        const at = async (w: Workload, i: number) => {
          await w.prepare(i);
          const ms = (await timed(c, w.label + " " + i, [w.shown(i)], () => press(c, w.key)))[0]!;
          await w.after?.(i);
          return ms;
        };
        for (const w of [open, ...changes]) {
          // Run 0 is the cold run of a change and the warm-up run. The page opened before, so run 0 of B1 is only a warm-up run.
          const first = await at(w, 0);
          const runs: number[] = [];
          for (let i = 1; i <= RUNS; i++) runs.push(await at(w, i));
          record(w.label, runs, w.budget ?? undefined);
          console.log("OBSERVATION " + TASK + ": " + w.label + " run 0: " + r1(first) + " ms");
          if (w.budget !== null) over(w.label, Math.max(...runs) <= w.budget);
          if (w.budget !== null && w !== open) over("B3 cold " + w.label, first <= COLD * w.budget);

          // The probe run: B5, B6, B7, and B10. The key "x" has no action on the page. In a focused form field it would type, so the list or the page takes the focus.
          await w.prepare(RUNS + 1);
          await c.evaluate("(window.__t040Keys = [], window.__t040Events = [], window.__t029 = [], true)");
          const [from, cpu] = [Date.now(), cpuRecord(s.app.pid)];
          await press(c, w.key);
          for (const stop = performance.now() + STEP_LIMIT_MS; ; await Bun.sleep(PROBE_INTERVAL_MS)) {
            await c.evaluate("(document.activeElement instanceof HTMLInputElement && document.activeElement.blur(), true)");
            await press(c, "x");
            if (await c.evaluate<boolean>(w.shown(RUNS + 1))) break;
            if (performance.now() >= stop) throw new Error(w.label + ": the probe run did not end within " + STEP_LIMIT_MS + " ms");
          }
          cpu(w.label);
          const { durations } = await keyDurations(c, "__t040");
          const input = summarize(durations.map((d) => d ?? EVENT_THRESHOLD_MS));
          const longest = Math.max(0, ...(await c.evaluate<number[]>("window.__t029")));
          const ended = Date.now();
          await until<boolean>(c, "a memory sample", "true", () => sampler.samples.some((x) => x.timeMs > ended));
          const bytes = Math.max(...sampler.samples.filter((x) => x.timeMs >= from).map((x) => x.totalPrivateBytes));
          await w.after?.(RUNS + 1);
          console.log("OBSERVATION " + TASK + ": " + w.label + " probe run: " + input.n + " inputs, p95 at most " + input.p95 + " ms, max at most " + input.max + " ms; longest renderer task " + r1(longest) + " ms; peak private bytes " + mib(bytes) + " MiB");
          over("B5 input " + w.label, input.p95 <= INPUT_P95_MS && input.max <= INPUT_MAX_MS);
          over("B6 long task " + w.label, longest <= TASK_MAX_MS);
          over("B7 active memory " + w.label, bytes <= ACTIVE_BYTES);
        }

        // B8 and B9: the idle page.
        await until<boolean>(c, "a complete status read", SETTLED, (v) => v);
        await Bun.sleep(SETTLE_MS);
        const [idleFrom, idleCpu] = [Date.now(), cpuRecord(s.app.pid)];
        await Bun.sleep(IDLE_MS);
        const [idleTo, seconds] = [Date.now(), idleCpu("idle")];
        const idle = summarize(sampler.samples.filter((x) => x.timeMs >= idleFrom && x.timeMs <= idleTo).map((x) => x.totalPrivateBytes));
        const share = seconds / ((idleTo - idleFrom) / 1000) / cpus().length;
        console.log("OBSERVATION " + TASK + ": idle: " + idle.n + " samples, p95 " + mib(idle.p95) + " MiB, mean CPU " + (share * 100).toFixed(2) + "% of " + cpus().length + " logical processors");
        over("B8 idle memory", idle.n > 0 && idle.p95 <= IDLE_BYTES);
        over("B9 idle CPU", share <= IDLE_CPU);

        // B3 for B1: the first page open of a new app start by a key step.
        await end(s);
        const cold = await session("t029-cold", repo, g(repo, ["rev-parse", "--show-toplevel"]), tip, true, { historyLimit: HISTORY_LIMIT });
        await openSettings(cold, "SSH", "document.querySelector('[role=tabpanel]')");
        await focusOn(cold.c, TAB_BEFORE, "the page before Remotes");
        const first = (await timed(cold.c, "B1 cold", [SHOWN], () => press(cold.c, "ArrowDown")))[0]!;
        console.log("OBSERVATION " + TASK + ": B3 cold B1 page open: " + r1(first) + " ms, budget " + COLD * OPEN_MS + " ms");
        over("B3 cold B1 page open", first <= COLD * OPEN_MS);
        await end(cold);
        expect(misses).toEqual([]);
      } finally {
        await sampler.stop();
      }
    },
    caseTimeout(60),
  );
});
