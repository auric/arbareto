// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 016 T032: the budgets B1 to B7 of plan.md "Budgets" in the packaged app-folder copy (`ARBARETO_APP_DIR`). `Local: Windows`, `Local: package`.
// The method, the CPU record, and the memory sampler are in path-tree-perf.ts. Its own lines carry the task label T040.
// "Cold" is the first read of a new app session, and "warm" is the median of RUNS later reads. A cold run after a reboot is unverified.
// B2 uses 19,990 lines. A changed file of 20,000 lines passes the 001 row bound and shows the limit (diff-view.test.ts "entire file").
// B7 needs the 001 SC-015 capture tools and Git Extensions 7.2.1, so it is a named skip.
// Control mutations for an app build: `readCommitFile` of `src/git-service/commit-changes.ts` waits 1 s first, and the case B1, B2, B3 must turn red.
// `src/git-service/compare-changes.ts` waits 5 s before its first Git read, and the B4 and B5 cases must turn red.

import { describe, expect, test } from "bun:test";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { MOD } from "./cdp";
import { median, mib, splitText } from "./perf-memory";
import { copyPerfFixture, ensurePerfFixture, PERF_L } from "./perf-fixtures";
import { baseWindow, caseTimeout, focusOn, gitRun, js, measured, packaged, press, probing, r1, recordFor, RUNS, startSampler, selectedRow, STEP_LIMIT_MS, timed, until, type Sampler, type Session } from "./path-tree-perf";

for (const source of ["../../src/frontend/changes/DiffToolbar.tsx", "../../src/frontend/changes/WordRows.tsx", "../../src/frontend/history/ComparisonPane.tsx", "../../src/git-service/compare-changes.ts"]) printOrigin(source, import.meta.dir);

const TASK = "T032";

// ---- Budgets (plan.md "Budgets", approved 2026-12-11) ----

const B1_MS = 150;
const B2_COLD_MS = 400;
const B2_WARM_MS = 250;
const B3_MS = 300;
const B4_MS = 300;
const B5_ADDED_MS = 150;
const B5_DIRTY_MS = 2_500;
// B6, 001 SC-005: `probing` checks the inputs. No interface task takes longer.
const TASK_MS = 500;

const BIG_LINES = 19_990;
const WORD_LINES = 5_000;
const WIDE_FILES = 1_000;
const DIRTY_FILES = 2_000;

// ---- Page expressions (DiffToolbar.tsx, ComparisonPane.tsx) ----

const toolbar = `document.querySelector('[data-section=historyDiff] [role=toolbar][aria-label="Diff view options"]')`;
// The roving order of the toolbar: Whitespace, Fewer, More, Show entire file, Word diff, Default view.
const item = (i: number) => `(${toolbar})?.querySelectorAll('[data-toolbar-item]')[${i}]`;
const MENU = `([...document.querySelectorAll('[role=menu]')].find((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style')) ?? null)`;
const menuItem = (label: string) => `[...((${MENU})?.querySelectorAll('[role=menuitem]') ?? [])].find((i) => i.querySelector('[data-slot=menu-label]')?.textContent === ${js(label)})`;
// The rows that Pierre renders in the shadow root of its host (diff-options-packaged.test.ts `ROWS`).
const ROWS = `(() => {
  const body = document.querySelector('[data-section=historyDiff] [data-slot=diff-body]');
  const root = [...(body?.querySelectorAll('*') ?? [])].map((e) => e.shadowRoot).find((r) => r?.querySelector('[data-line-type]')) ?? null;
  if (root === null) return null;
  const types = [...root.querySelectorAll('[data-line][data-line-type]')].filter((e) => !e.hasAttribute('data-column-number')).map((e) => e.getAttribute('data-line-type'));
  return { context: types.filter((t) => t === 'context').length, added: types.filter((t) => t === 'change-addition').length, removed: types.filter((t) => t === 'change-deletion').length };
})()`;
type Rows = { context: number; added: number; removed: number };
const DIFF_FILE = `(document.querySelector('[data-section=historyDiff] [data-slot=diff-header] span.font-mono')?.textContent ?? null)`;
const rowsAre = (rows: Rows) => `JSON.stringify(${ROWS}) === ${js(js(rows))}`;
const WORD_ROWS = `document.querySelectorAll('[data-section=historyDiff] [data-slot=word-row]').length`;
const PANE = `document.querySelector('[data-slot=comparison-pane]')`;
const paneSays = (text: string) => `[...((${PANE})?.querySelectorAll('p') ?? [])].some((p) => p.textContent === ${js(text)})`;
const EMPTY = "The two sides have no changed file.";
const closeButton = `[...((${PANE})?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Close comparison')`;

describe.skipIf(process.platform !== "win32")("T032 packaged diff view option budgets", () => {
  const { reason, session, end, toCommit } = packaged();
  const g = (repo: string, args: string[]) => ownedGit(GIT!, FIXTURE_ROOT, repo, args).toString("utf8");
  const head = (repo: string) => g(repo, ["rev-parse", "HEAD"]).trim();
  const top = (repo: string) => g(repo, ["rev-parse", "--show-toplevel"]).trim();
  function repository(name: string): { repo: string; commit(files: Record<string, string>, message: string): string } {
    const repo = join(fixtureDir(name), "repo");
    mkdirSync(repo, { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"]] as const) g(repo, ["config", key, value]);
    return {
      repo,
      commit(files, message) {
        for (const [path, text] of Object.entries(files)) {
          mkdirSync(dirname(join(repo, path)), { recursive: true });
          writeFileSync(join(repo, path), text);
        }
        g(repo, ["add", "-A"]);
        g(repo, ["commit", "-q", "--no-verify", "-m", message]);
        return head(repo);
      },
    };
  }
  const numbered = (n: number, edit: (line: number) => string | null = () => null) => Array.from({ length: n }, (_, i) => edit(i + 1) ?? `const value${i + 1} = ${i + 1};`).join("\n") + "\n";
  // The Git oracle: the row kinds of `git show` with `options`.
  const oracle = (repo: string, oid: string, options: string[]): Rows => {
    const lines = g(repo, ["show", "--format=", "--no-color", "--no-ext-diff", ...options, oid]).split("\n");
    const body = lines.slice(lines.findIndex((l) => l.startsWith("@@ ")));
    const count = (c: string) => body.filter((l) => l.startsWith(c)).length;
    return { context: count(" "), added: count("+"), removed: count("-") };
  };

  // B6: the 001 SC-005 inputs, and each interface task above 50 ms (W3C Long Tasks API) during the read.
  async function b6(s: Session, label: string, trigger: () => Promise<void>, finish: () => Promise<unknown>, failures: string[]): Promise<void> {
    await s.c.evaluate(`(window.__t032Tasks = [], window.__t032Observer ??= new PerformanceObserver((list) => window.__t032Tasks.push(...list.getEntries().map((e) => e.duration))), window.__t032Observer.observe({ type: 'longtask' }), true)`);
    const { pass } = await probing(s.c, `${TASK} ${label}`, trigger, finish);
    const tasks = await s.c.evaluate<number[]>("window.__t032Tasks.splice(0)");
    await s.c.evaluate("(window.__t032Observer.disconnect(), true)");
    console.log(`OBSERVATION ${TASK}: B6 ${label}: ${tasks.length} long tasks, longest ${r1(Math.max(0, ...tasks))} ms, budget ${TASK_MS} ms`);
    if (!pass) failures.push(`B6 inputs ${label}`);
    if (tasks.some((ms) => ms > TASK_MS)) failures.push(`B6 long task ${label}`);
  }
  // One series: the cold run, RUNS warm runs, then one B6 run. `prepare` puts the focus on the control that Enter runs. `reset` restores the state before it.
  async function series(s: Session, sampler: Sampler, label: string, done: string, prepare: () => Promise<void>, reset: () => Promise<void>, budgets: { cold?: number; warm: number }, failures: string[]): Promise<void> {
    const base = await baseWindow(sampler);
    console.log(`OBSERVATION ${TASK}: ${label} base: Arbareto ${mib(base.bytes)} MiB; split MiB: ${splitText(base.kinds)}`);
    const warm: number[] = [];
    for (let run = 0; run <= RUNS; run++) {
      await prepare();
      const { value } = await measured(TASK, s, sampler, `${label} run ${run}`, base.bytes, () => timed(s.c, `${label}-${run}`, [done], () => press(s.c, "Enter")));
      if (run > 0) warm.push(value[0]!);
      else {
        console.log(`OBSERVATION ${TASK}: ${label} cold (the first read of the session): ${r1(value[0]!)} ms, budget ${r1(budgets.cold ?? budgets.warm)} ms`);
        if (value[0]! > (budgets.cold ?? budgets.warm)) failures.push(`${label} cold`);
      }
      await reset();
    }
    if (recordFor(TASK, `${label} warm`, warm, budgets.warm) > budgets.warm) failures.push(`${label} warm`);
    await prepare();
    await b6(s, label, () => press(s.c, "Enter"), () => until<boolean>(s.c, `the result of ${label}`, done, (v) => v), failures);
    await reset();
  }

  // ---- B1, B2, B3: the view options in the History diff ----

  test.skipIf(reason !== null)(
    `B1, B2, B3, B6: an option change shows the new diff within ${B1_MS} ms; the entire file of ${BIG_LINES} lines within ${B2_COLD_MS} ms cold and ${B2_WARM_MS} ms warm; the word diff of ${WORD_LINES} changed lines within ${B3_MS} ms`,
    async () => {
      const { repo, commit } = repository("t032-views");
      commit({ "c8.ts": numbered(300), "big.txt": numbered(BIG_LINES), "words.txt": numbered(WORD_LINES) }, "base");
      // The 005 `perf/c8.ts` shape: 300 lines with the changed lines 100 and 200. Line 250 changes only its whitespace.
      const c8 = commit({ "c8.ts": numbered(300, (n) => (n === 100 || n === 200 ? `changed ${n}` : n === 250 ? "const  value250 = 250;" : null)) }, "c8");
      const big = commit({ "big.txt": numbered(BIG_LINES, (n) => (n === BIG_LINES / 2 ? `changed ${n}` : null)) }, "big");
      const words = commit({ "words.txt": numbered(WORD_LINES, (n) => `const value${n} = other${n};`) }, "words");
      const plain = { c8: oracle(repo, c8, ["-U3"]), big: oracle(repo, big, ["-U3"]) };
      const failures: string[] = [];
      const run = async (label: string, oid: string, body: (s: Session, sampler: Sampler) => Promise<void>) => {
        const s = await session(label, repo, top(repo), head(repo));
        const sampler = startSampler(s.app.pid);
        try {
          await toCommit(s, oid);
          await body(s, sampler);
        } finally {
          await sampler.stop();
          await end(s);
        }
      };
      // "Default view" stays focusable, and it sets every option at once.
      const defaultView = (s: Session, shown: string) => async () => {
        if (await s.c.evaluate<boolean>(`${MENU} !== null`)) await press(s.c, "Escape");
        await focusOn(s.c, item(5), "Default view");
        await press(s.c, "Enter");
        await until<boolean>(s.c, "the default view", shown, (v) => v);
      };
      const onItem = (s: Session, i: number) => () => focusOn(s.c, item(i), `the toolbar item ${i}`);

      await run("b1", c8, async (s, sampler) => {
        await until<boolean>(s.c, "the default diff", rowsAre(plain.c8), (v) => v);
        await series(s, sampler, "B1 More context lines", rowsAre(oracle(repo, c8, ["-U4"])), onItem(s, 2), defaultView(s, rowsAre(plain.c8)), { warm: B1_MS }, failures);
        const ignoreAll = `[...((${MENU})?.querySelectorAll('[role=menuitemradio]') ?? [])].find((e) => e.textContent.trim() === 'Ignore all whitespace')`;
        await series(s, sampler, "B1 Ignore all whitespace", rowsAre(oracle(repo, c8, ["-U3", "--ignore-all-space"])), async () => {
          await focusOn(s.c, item(0), "the Whitespace button");
          await press(s.c, "Enter");
          await focusOn(s.c, ignoreAll, "Ignore all whitespace");
        }, defaultView(s, rowsAre(plain.c8)), { warm: B1_MS }, failures);
      });
      await run("b2", big, async (s, sampler) => {
        await until<boolean>(s.c, "the default diff", rowsAre(plain.big), (v) => v);
        // The default view shows 6 context rows. More rows show only with the entire file.
        await series(s, sampler, "B2 Show entire file", `(${ROWS}?.context ?? 0) > ${plain.big.context}`, onItem(s, 3), defaultView(s, rowsAre(plain.big)), { cold: B2_COLD_MS, warm: B2_WARM_MS }, failures);
      });
      await run("b3", words, async (s, sampler) => {
        // Git lists all 5,000 removed lines first, and Pierre renders only the rows near the top, so no added line shows.
        await until<{ commit: string | null; file: string | null; rows: Rows | null }>(s.c, `the default diff of words.txt in ${words}`, `({ commit: ${selectedRow}, file: ${DIFF_FILE}, rows: ${ROWS} })`, (v) => v.commit === words && v.file === "words.txt" && (v.rows?.removed ?? 0) > 0);
        await series(s, sampler, "B3 Word diff", `${WORD_ROWS} === ${WORD_LINES}`, onItem(s, 4), defaultView(s, `${WORD_ROWS} === 0 && (${ROWS}?.removed ?? 0) > 0`), { warm: B3_MS }, failures);
      });
      expect(failures).toEqual([]);
    },
    caseTimeout(60),
  );

  // ---- B4 and B5: the comparison listings ----

  // Shift+F10 on `oid`, then the focus on the menu item `label`. Enter then starts the comparison.
  const compareItem = (s: Session, oid: string, label: string) => async () => {
    await toCommit(s, oid);
    await press(s.c, "F10", MOD.Shift);
    await focusOn(s.c, menuItem(label), label);
    await until<boolean>(s.c, `the available item ${label}`, `(${menuItem(label)})?.getAttribute('aria-disabled') !== 'true'`, (v) => v);
  };
  const closePane = (s: Session) => async () => {
    await focusOn(s.c, closeButton, "Close comparison");
    await press(s.c, "Enter");
    await until<boolean>(s.c, "the closed comparison", `${PANE} === null`, (v) => v);
  };

  test.skipIf(reason !== null)(
    `B4, B6: the two-commit listing of ${WIDE_FILES} changed files shows within ${B4_MS} ms`,
    async () => {
      const { repo, commit } = repository("t032-wide");
      const files = (text: string) => Object.fromEntries(Array.from({ length: WIDE_FILES }, (_, i) => [`w/f${String(i).padStart(4, "0")}.txt`, `${text} ${i}\n`]));
      const left = commit(files("base"), "base");
      const right = commit(files("changed"), "changed");
      const listed = g(repo, ["diff-tree", "-r", "-z", "--raw", "-M", "-l1000", left, right]).split("\0").filter((x) => x.startsWith(":")).length;
      expect(listed).toBe(WIDE_FILES);
      const s = await session("b4", repo, top(repo), right);
      const sampler = startSampler(s.app.pid);
      const failures: string[] = [];
      try {
        await compareItem(s, left, "Mark for comparison")();
        await press(s.c, "Enter");
        const done = `(${PANE})?.querySelector('h3')?.textContent === 'Changed files (1,000)' && !!(${PANE}).querySelector('[data-section=changedFiles] [role=treeitem]')`;
        await series(s, sampler, "B4 two-commit listing", done, compareItem(s, right, `Compare with marked commit (${left.slice(0, 12)})`), closePane(s), { warm: B4_MS }, failures);
        expect(failures).toEqual([]);
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(20),
  );

  async function worktree(label: string, repo: string, budget: number, failures: string[]): Promise<void> {
    const oid = head(repo);
    const s = await session(label, repo, top(repo), oid);
    const sampler = startSampler(s.app.pid);
    try {
      await series(s, sampler, `B5 ${label}`, paneSays(EMPTY), compareItem(s, oid, "Compare with working tree"), closePane(s), { warm: budget }, failures);
    } finally {
      await sampler.stop();
      await end(s);
    }
  }
  // Spec FR-035: the porcelain command. It refreshes the stat data of the index even with `--no-optional-locks` (research.md R7).
  const raw = (repo: string) => gitRun(repo, ["--no-optional-locks", "diff", "--raw", "-z", "-M", "-l1000", "--no-abbrev", "--ignore-submodules=dirty", head(repo), "--"]);

  test.skipIf(reason !== null)(
    `B5, B6 on a clean ${PERF_L.name}: the working-tree listing shows within Git's own git diff --raw time plus ${B5_ADDED_MS} ms`,
    async () => {
      const repo = copyPerfFixture(GIT!, ensurePerfFixture(GIT!, PERF_L), "t032-l");
      // The fixture holds staged, unstaged, and untracked files. This is the copy below the fixture root.
      g(repo, ["reset", "-q", "--hard"]);
      g(repo, ["clean", "-q", "-fd"]);
      expect(g(repo, ["status", "--porcelain"])).toBe("");
      const own = Array.from({ length: RUNS + 1 }, () => raw(repo));
      expect(own[0]!.out.byteLength).toBe(0);
      const git = median(own.slice(1).map((r) => r.ms));
      console.log(`OBSERVATION ${TASK}: B5 Git's own git diff --raw on the clean ${PERF_L.name}: median of ${RUNS} ${r1(git)} ms`);
      const failures: string[] = [];
      await worktree(`clean ${PERF_L.name}`, repo, git + B5_ADDED_MS, failures);
      expect(failures).toEqual([]);
    },
    caseTimeout(30),
  );

  test.skipIf(reason !== null)(
    `B5, B6 with ${DIRTY_FILES} stat-dirty files: the working-tree listing drops every record within ${B5_DIRTY_MS} ms`,
    async () => {
      const { repo, commit } = repository("t032-dirty");
      const paths = Array.from({ length: DIRTY_FILES }, (_, i) => `many/file-${String(i).padStart(5, "0")}.txt`);
      const oid = commit(Object.fromEntries(paths.map((path, i) => [path, `line ${i}\n`])), "many");
      // Another modification time and the same bytes: Git must compare the content.
      const makeStale = (time: string) => {
        for (const path of paths) utimesSync(join(repo, path), new Date(time), new Date(time));
        expect(candidates()).toBe(DIRTY_FILES);
      };
      const candidates = () => g(repo, ["--no-optional-locks", "diff-files", "-z", "--raw"]).split("\0").filter((x) => x.startsWith(":")).length;
      makeStale("2020-01-01T00:00:00Z");
      expect({ oid, records: raw(repo).out.byteLength }).toEqual({ oid: head(repo), records: 0 });
      // The oracle refreshed the index, so the files become stale again.
      makeStale("2021-01-01T00:00:00Z");
      const failures: string[] = [];
      await worktree("stat-dirty", repo, B5_DIRTY_MS, failures);
      // Each measured read had all candidates.
      expect(candidates()).toBe(DIRTY_FILES);
      expect(failures).toEqual([]);
    },
    caseTimeout(20),
  );

  // B7: 001 plan.md "Matched-condition comparisons" takes both apps from DXGI capture with injected input, and `ratio.ts` evaluates the runs.
  // No tool in this repository drives Git Extensions 7.2.1. The 001 capture tools wait for their qualification (001 T165, T240, T242, T244).
  console.log(`SKIP ${TASK} B7: missing capability git-extensions-capture (unverified; 001 T165, T240, T242, and T244 are open)`);
  test.skip("B7: the median time ratio to Git Extensions 7.2.1 for a whitespace-mode change and a two-commit comparison is at most 1.0 (SKIP: git-extensions-capture)", () => {});
});
