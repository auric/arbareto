// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 024 T071: the budgets of SC-007 and plan.md "Budgets" on fixture M in the packaged app-folder copy (`ARBARETO_APP_DIR`). `Local: package`, on a quiet PC.
// Each run marks HEAD as good with the Good button. The time runs from the key event to the first frame with the new bar text and no busy mark.
// The first run after the app start is the cold run and the warm-up run. RUNS counted warm runs follow. One more run holds the input probe.
// The steps, the CPU record, and the memory sampler are in path-tree-perf.ts, so their log lines name T040.
// Control on a changed app build: a delay of 2 s in `readBisect` (src/git-service/bisect.ts); the run must fail both SC-007 budgets.

import { describe, expect, test } from "bun:test";
import { FIXTURE_ROOT, ownedGit } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { SETTLED } from "./installed-app";
import { caseTimeout, cpuRecord, focusOn, ipcOf, packaged, peak, press, probing, r1, record, RUNS, startSampler, timed, until } from "./path-tree-perf";
import { copyPerfFixture, ensurePerfFixture, PERF_M } from "./perf-fixtures";
import { mib } from "./perf-memory";

for (const source of ["../../src/git-service/bisect.ts", "../../src/frontend/history/BisectBar.tsx", "./path-tree-perf.ts"]) printOrigin(source, import.meta.dir);

const TASK = "T071";
// Spec SC-007. plan.md "Budgets": a cold time gets 2 times the warm budget.
const MARK_MS = 1_000;
const READ_MS = 150;
const COLD = 2;
// The cold run, the counted runs, and the probe run each halve the range.
const RANGE = 2 ** (RUNS + 2);

const BAR = "document.querySelector('section[aria-label=\"Bisect\"]')";
const BAR_TEXT = "((" + BAR + ")?.querySelector('p[role=status]')?.textContent ?? null)";
const IDLE_TEXT = "(!!(" + BAR + ") && !(" + BAR + ").hasAttribute('aria-busy') ? " + BAR_TEXT + " : null)";
const GOOD = "[...((" + BAR + ")?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Good')";

describe.skipIf(process.platform !== "win32")("T071 packaged bisect budgets", () => {
  const { reason, session, end } = packaged();
  if (reason !== null) console.log("SKIP " + TASK + " app: " + reason + " (unverified)");

  test.skipIf(reason !== null)(
    "SC-007 on M: Mark button to updated bar at most 1 s and readBisect at most 150 ms (medians of 10 warm runs); the cold run at most 2 times each; the input targets of 001 SC-005 hold",
    async () => {
      const repo = copyPerfFixture(GIT!, ensurePerfFixture(GIT!, PERF_M), "t071-m");
      const g = (args: string[]) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, { timeoutMs: 300_000 }).toString("utf8").trim();
      // Fixture M holds staged and unstaged changes. `git bisect start` refuses them.
      g(["reset", "-q", "--hard"]);
      const tip = g(["rev-parse", "HEAD"]);
      const root = g(["rev-list", "--max-parents=0", "--max-count=1", "HEAD"]);
      g(["bisect", "start", tip, root]);
      const range = Number(g(["rev-list", "--count", tip, "^" + root]));
      if (range < RANGE) throw new Error("the range of " + range + " commits holds less than " + (RUNS + 2) + " marks (it needs " + RANGE + ")");
      const s = await session("t071-m", repo, g(["rev-parse", "--show-toplevel"]), tip);
      const sampler = startSampler(s.app.pid);
      try {
        const ready = async () => {
          await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v);
          await until<boolean>(s.c, "the available Good button", "!!(" + GOOD + ") && !(" + GOOD + ").disabled && (" + GOOD + ").getAttribute('aria-disabled') !== 'true'", (v) => v);
          await focusOn(s.c, GOOD, "the Good button");
          return (await s.c.evaluate<string | null>(IDLE_TEXT))!;
        };
        const updated = (before: string) => "(() => { const t = " + IDLE_TEXT + "; return t !== null && t !== " + JSON.stringify(before) + "; })()";
        const reads = () => ipcOf(s).calls().filter((x) => x.command === "read_bisect" && x.end !== null).map((x) => (x.end! - x.sent) * 1000);
        const marks: number[] = [];
        const readTimes: number[][] = [];
        for (let i = 0; i <= RUNS; i++) {
          const before = await ready();
          const [from, seen, cpu] = [Date.now(), reads().length, cpuRecord(s.app.pid)];
          marks.push((await timed(s.c, "mark " + i, [updated(before)], () => press(s.c, "Enter")))[0]!);
          readTimes.push(reads().slice(seen));
          cpu("mark " + i);
          const top = await peak(sampler, from, Date.now());
          console.log("OBSERVATION " + TASK + ": run " + i + ": mark " + r1(marks[i]!) + " ms, readBisect " + JSON.stringify(readTimes[i]!.map(r1)) + " ms, peak Arbareto " + mib(top.bytes) + " MiB, Git " + mib(top.git) + " MiB; " + top.split);
          expect({ i, reads: readTimes[i]!.length > 0 }).toEqual({ i, reads: true });
        }
        const before = await ready();
        const input = await probing(s.c, "mark on M", () => press(s.c, "Enter"), () => until<boolean>(s.c, "the updated bar", updated(before), (v) => v));
        const mark = record("SC-007 mark to updated bar", marks.slice(1), MARK_MS);
        const read = record("SC-007 readBisect", readTimes.slice(1).flat(), READ_MS);
        const coldRead = Math.max(...readTimes[0]!);
        console.log("OBSERVATION " + TASK + ": range " + range + " commits; cold mark " + r1(marks[0]!) + " ms, cold readBisect " + r1(coldRead) + " ms");
        expect({ mark: mark <= MARK_MS, read: read <= READ_MS, coldMark: marks[0]! <= COLD * MARK_MS, coldRead: coldRead <= COLD * READ_MS, input: input.pass }).toEqual({ mark: true, read: true, coldMark: true, coldRead: true, input: true });
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(40),
  );
});
