// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T041: the budgets B1 to B3 of plan.md "Performance Goals" in the packaged app-folder copy (`ARBARETO_APP_DIR`). `Local: package`.
// Fixture: a copy of the 001 moderate fixture M (perf-fixtures.ts).
// B1 starts at the Enter key on the Earlier messages button. It ends at the first frame with the listed messages.
// B2 starts at the first frame that holds the message field of the opened workspace. It ends at the first frame with the template text. CommitTray.tsx reads the template only at workspace open, so each run is a new app session.
// B3 is the 010 menu budget (010 plan.md D9 SC-010a) with both fixup items present. The first open of a session is the cold run, with 2 times the p95 budget.
// Control: a wait of 500 ms in `readEarlierMessages` must fail B1.

import { describe, expect, test } from "bun:test";
import { appendFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { MOD } from "./cdp";
import { COMMIT_VIEW, HISTORY_VIEW } from "./installed-app";
import { caseTimeout, cpuRecord, focusOn, historyList, js, packaged, peak, press, selectedRow, startSampler, timed, until, type Sampler, type Session } from "./path-tree-perf";
import { holds, judge, MENU_LABEL, menuItem, NOTHING_OPEN, series, showView, toButton } from "./perf-page";
import { mib } from "./perf-memory";
import { copyPerfFixture, ensurePerfFixture, PERF_M } from "./perf-fixtures";

for (const source of ["./perf-page.ts", "./path-tree-perf.ts", "./perf-fixtures.ts", "../../src/frontend/commit/CommitTray.tsx", "../../src/frontend/commit/EarlierMessages.tsx", "../../src/frontend/history/CommitActions.tsx"]) printOrigin(source, import.meta.dir);

const SAMPLES = 20;
const B1_MS = 300;
const B2_MS = 150;
const B3 = { p95: 100, max: 500 };
const B3_COLD_MS = 2 * B3.p95;
// src/frontend/commit/texts.ts, src/frontend/history/commit-texts.ts.
const EARLIER = `document.querySelector('button[aria-label="Earlier messages"]')`;
const LIST = `document.querySelector('[role=listbox][aria-label="Your recent messages"]')`;
const FIELD = `document.querySelector('textarea[aria-label="Commit message"]')`;
const FIXUPS = ["Create fixup commit", "Create squash commit"];
const MENU_NAME = (oid: string) => `Actions for commit ${oid.slice(0, 12)}`;
const TEMPLATE = "Template subject\n\nTemplate body.\n";

describe.skipIf(process.platform !== "win32")("020 T041 packaged commit options budgets", () => {
  const { reason, session, end } = packaged();
  const g = (repo: string, args: string[]) => ownedGit(GIT!, FIXTURE_ROOT, repo, args).toString("utf8").trim();
  let built: { repo: string; top: string; head: string } | null = null;
  function world() {
    if (built !== null) return built;
    const repo = copyPerfFixture(GIT!, ensurePerfFixture(GIT!, PERF_M), "f020-perf");
    built = { repo, top: g(repo, ["rev-parse", "--show-toplevel"]), head: g(repo, ["rev-parse", "HEAD"]) };
    // The picker lists the commits of the current identity.
    g(repo, ["commit", "-q", "--no-verify", "--allow-empty", "-m", "Own message"]);
    built.head = g(repo, ["rev-parse", "HEAD"]);
    return built;
  }

  test.skipIf(reason !== null)(
    `B1, B3: on fixture M the Earlier messages list shows within ${B1_MS} ms (p95 of ${SAMPLES}); the History menu with the fixup items opens within the 010 menu budget`,
    async () => {
      const w = world();
      const s = await session("f020-b1", w.repo, w.top, w.head);
      const sampler = startSampler(s.app.pid);
      const failures: string[] = [];
      try {
        const menus = await series(s, sampler, "020 B3", async () => {
          await focusOn(s.c, historyList, "the History list");
          await press(s.c, "Home");
          const runs: number[] = [];
          for (let run = 0, at: string | null = null; run <= SAMPLES; run++) {
            do {
              const before: string | null = at;
              if (run > 0 || before !== null) await press(s.c, "ArrowDown");
              at = await until<string | null>(s.c, "the next row", selectedRow, (v) => v !== before);
            } while (!/^[0-9a-f]{40,64}$/.test(at ?? ""));
            const [ms] = await timed(s.c, `020 B3 run ${run}`, [`${MENU_LABEL} === ${js(MENU_NAME(at!))} && ${FIXUPS.map((label) => `!!(${menuItem(label)})`).join(" && ")}`], () => press(s.c, "F10", MOD.Shift));
            runs.push(ms!);
            await press(s.c, "Escape");
            await holds(s.c, "the closed menu and the focus on the list", `${NOTHING_OPEN} && document.activeElement === ${historyList}`);
          }
          return runs;
        });
        judge(failures, "020 B3 cold", menus.value.slice(0, 1), { max: B3_COLD_MS });
        judge(failures, "020 B3", menus.value.slice(1), B3);

        await showView(s, COMMIT_VIEW, "commit");
        const lists = await series(s, sampler, "020 B1", async () => {
          const runs: number[] = [];
          for (let run = 0; run < SAMPLES; run++) {
            await toButton(s.c, EARLIER, "Earlier messages");
            const [ms] = await timed(s.c, `020 B1 run ${run}`, [`(${LIST}?.querySelectorAll('[role=option]').length ?? 0) > 0`], () => press(s.c, "Enter"));
            runs.push(ms!);
            if (run === 0) console.log(`OBSERVATION PERF: 020 B1 lists ${await s.c.evaluate<number>(`${LIST}.querySelectorAll('[role=option]').length`)} messages`);
            await press(s.c, "Escape");
            await holds(s.c, "the closed list", `${LIST} === null && ${NOTHING_OPEN}`);
          }
          return runs;
        });
        judge(failures, "020 B1", lists.value, { p95: B1_MS });
        await showView(s, HISTORY_VIEW, "history");
        expect(failures).toEqual([]);
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(20),
  );

  test.skipIf(reason !== null)(
    `B2: a template of the global settings is in the editor within ${B2_MS} ms after the commit workspace shows (p95 of ${SAMPLES} app sessions)`,
    async () => {
      const w = world();
      const template = join(fixtureDir("f020-template"), "template.txt");
      writeFileSync(template, TEMPLATE);
      const failures: string[] = [];
      const runs: number[] = [];
      for (let run = 0; run < SAMPLES; run++) {
        let sampler: Sampler | null = null;
        let cpu: ((what: string) => void) | null = null;
        let from = 0;
        let s: Session | null = null;
        try {
          s = await session(`f020-b2-${run}`, w.repo, w.top, w.head, false, {
            prepare: (env) => appendFileSync(env.set.GIT_CONFIG_GLOBAL, `[commit]\n\ttemplate = "${template.replaceAll("\\", "/")}"\n`),
            onPage: async (c, pid) => {
              sampler = startSampler(pid);
              cpu = cpuRecord(pid);
              from = Date.now();
              await c.evaluate(`(() => {
                const r = (window.__f020 = { shown: null, text: null });
                const step = () => {
                  const field = ${FIELD};
                  const now = performance.now();
                  if (field !== null && r.shown === null) r.shown = now;
                  if (field?.value === ${js(TEMPLATE)}) return void (r.text = now);
                  requestAnimationFrame(step);
                };
                requestAnimationFrame(step);
                return true;
              })()`);
            },
          });
          await showView(s, COMMIT_VIEW, "commit");
          const r = await until<{ shown: number | null; text: number | null }>(s.c, `the template of ${basename(template)}`, "window.__f020", (v) => v.text !== null);
          runs.push(r.text! - r.shown!);
          const p = await peak(sampler!, from, Date.now());
          (cpu as ((what: string) => void) | null)?.(`020 B2 run ${run}, from the start screen to the template`);
          console.log(`OBSERVATION PERF: 020 B2 run ${run}: peak Arbareto ${mib(p.bytes)} MiB, Git apart ${mib(p.git)} MiB`);
        } finally {
          await (sampler as Sampler | null)?.stop();
          if (s !== null) await end(s);
        }
      }
      judge(failures, "020 B2", runs, { p95: B2_MS });
      expect(failures).toEqual([]);
    },
    caseTimeout(60),
  );
});
