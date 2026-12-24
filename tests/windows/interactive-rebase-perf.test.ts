// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 023 T049: the budgets B1 to B4 of plan.md "Budgets" in the packaged app-folder copy (`ARBARETO_APP_DIR`). `Local: package`.
// Fixtures: 200 commits on one root commit for B1 to B3, and 20 commits on one root commit for B4. No hooks, so no trust prompt shows.
// B1: the Enter key on the menu item to the first frame with row 1 of 200. Cold is the first open of a new app session, one sample for each session. A cold run after a reboot is unverified.
// B2: the Alt+Down keydown to the first frame with the row at its new position.
// B3: the `pointermove` event to the first frame with the drop line at the new row boundary.
// B4: the exit of the `git rebase` process to the first frame with the step in the band. The exit time is the Trace2 `atexit` record of that process (Git api-trace2). The test-owned global configuration sets `trace2.eventTarget`. Git writes the record just before the exit, so the measured time is an upper bound. It compares the wall clocks of Git and the page.
// Each run records the main-thread tasks above 50 ms, the CPU seconds, and the memory of the process tree.
// Control: a wait of 500 ms in the editor open (useRebase.tsx `read`) must fail B1.

import { describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { MOD } from "./cdp";
import { caseTimeout, focusOn, historyList, js, packaged, press, selectedRow, startSampler, STEP_LIMIT_MS, timed, until, type Session } from "./path-tree-perf";
import { buttonIn, holds, judge, menuTo, NOTHING_OPEN, series, toButton } from "./perf-page";

for (const source of ["./perf-page.ts", "./path-tree-perf.ts", "../../src/frontend/rebase/useRebase.tsx", "../../src/frontend/rebase/RebaseEditor.tsx", "../../src/frontend/rebase/TodoList.tsx", "../../src/frontend/rebase/texts.ts"]) printOrigin(source, import.meta.dir);

const ROWS = 200;
const COLD_SESSIONS = 5;
const WARM_OPENS = 20;
const MOVES = 40;
const STOPS = 20;
const B1_COLD_MS = 400;
const B1_WARM_MS = 250;
const B2_MS = 50;
const B3_MS = 33;
const B4_MS = 300;

const MENU_NAME = (oid: string) => `Actions for commit ${oid.slice(0, 12)}`;
const ITEM = "Rebase current branch (main) interactively onto here…";
const TODO = `document.querySelector('[data-slot=todo-list]')`;
const firstOf = (count: number) => `${TODO}?.querySelector('[data-oid][aria-posinset="1"][aria-setsize="${count}"]') != null`;
const BAND = `document.querySelector('[data-slot=notice-band] [data-slot=conflict-row]')`;
const LINE = `document.querySelector('[data-slot=drop-line]')`;

// The exit times of the `git rebase` processes with a complete Trace2 file, by file name. Each process has its own file in a target folder.
function rebaseExits(folder: string): Map<string, number> {
  const exits = new Map<string, number>();
  for (const name of readdirSync(folder)) {
    const events = readFileSync(join(folder, name), "utf8").split("\n").filter((l) => l.endsWith("}")).map((l) => JSON.parse(l) as { event: string; name?: string; time: string });
    const exit = events.find((e) => e.event === "atexit");
    if (exit === undefined || !events.some((e) => e.event === "cmd_name" && e.name === "rebase")) continue;
    // The time has microseconds: YYYY-MM-DDTHH:MM:SS.ffffffZ.
    exits.set(name, Date.parse(`${exit.time.slice(0, 23)}Z`) + Number(exit.time.slice(23, 26)) / 1_000);
  }
  return exits;
}

describe.skipIf(process.platform !== "win32")("023 T049 packaged interactive rebase budgets", () => {
  const { reason, session, end } = packaged();
  const g = (repo: string, args: string[], input?: string) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, input === undefined ? {} : { input: Buffer.from(input) }).toString("utf8").trim();

  type World = { repo: string; top: string; root: string; head: string; first: string };
  let builds = 0;
  function build(commits: number): World {
    const repo = join(fixtureDir(`f023-perf-${++builds}`), "repo");
    mkdirSync(repo, { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    const stream = Array.from({ length: commits + 1 }, (_, k) => {
      const message = `commit ${k}`;
      return `commit refs/heads/main\ncommitter Arbareto Fixture <fixture@arbareto.invalid> ${1_577_836_800 + k} +0000\ndata ${message.length}\n${message}\nM 100644 inline f${k}.txt\ndata 2\nx\n\n`;
    }).join("");
    g(repo, ["fast-import", "--quiet"], stream);
    g(repo, ["reset", "-q", "--hard", "main"]);
    const oids = g(repo, ["rev-list", "--reverse", "main"]).split("\n");
    return { repo, top: g(repo, ["rev-parse", "--show-toplevel"]), root: oids[0]!, head: oids.at(-1)!, first: oids[1]! };
  }

  // This case starts no app. It proves the B4 clock source with the selected Git.
  test.skipIf(GIT === null)(
    "Trace2 gives one `atexit` record for one `git rebase` run, between the start and the end of the process",
    () => {
      const w = build(3);
      const folder = fixtureDir("f023-trace-proof");
      const before = Date.now();
      ownedGit(GIT!, FIXTURE_ROOT, w.repo, ["-c", "sequence.editor=true", "rebase", "-i", w.root], { env: { GIT_TRACE2_EVENT: folder } });
      const exits = [...rebaseExits(folder).values()];
      expect({ count: exits.length, inside: exits.every((t) => t >= before && t <= Date.now() + 1), rows: g(w.repo, ["rev-list", "--count", `${w.root}..main`]) }).toEqual({ count: 1, inside: true, rows: "3" });
    },
    60_000,
  );

  // The menu item of the root commit has the focus. Enter opens the editor.
  async function atItem(s: Session, w: World): Promise<void> {
    await focusOn(s.c, historyList, "the History list");
    if ((await s.c.evaluate<string | null>(selectedRow)) !== w.root) await press(s.c, "End");
    await until<string | null>(s.c, "the selected root commit", selectedRow, (v) => v === w.root);
    await menuTo(s.c, MENU_NAME(w.root), ITEM);
  }
  async function closeEditor(s: Session): Promise<void> {
    await press(s.c, "Escape");
    await holds(s.c, "the closed editor", `${TODO} === null && ${NOTHING_OPEN}`);
  }

  test.skipIf(reason !== null)(
    `B1, B2, B3: with ${ROWS} commits the editor opens within ${B1_COLD_MS} ms cold (p95 of ${COLD_SESSIONS} app sessions) and ${B1_WARM_MS} ms warm (p95 of ${WARM_OPENS}); Alt+Down paints within ${B2_MS} ms and the drop line within ${B3_MS} ms (p95 of ${MOVES})`,
    async () => {
      const w = build(ROWS);
      const failures: string[] = [];
      const cold: number[] = [];
      for (let k = 0; k < COLD_SESSIONS; k++) {
        const s = await session(`f023-b1-${k}`, w.repo, w.top, w.head);
        const sampler = startSampler(s.app.pid);
        try {
          await series(s, sampler, `023 B1 cold open ${k}`, async () => {
            await atItem(s, w);
            const [ms] = await timed(s.c, `023 B1 cold ${k}`, [firstOf(ROWS)], () => press(s.c, "Enter"));
            cold.push(ms!);
          });
          if (k < COLD_SESSIONS - 1) continue;

          const warm = await series(s, sampler, "023 B1 warm opens", async () => {
            const runs: number[] = [];
            for (let run = 0; run < WARM_OPENS; run++) {
              await closeEditor(s);
              await atItem(s, w);
              const [ms] = await timed(s.c, `023 B1 warm ${run}`, [firstOf(ROWS)], () => press(s.c, "Enter"));
              runs.push(ms!);
            }
            return runs;
          });
          judge(failures, "023 B1 warm", warm.value, { p95: B1_WARM_MS });

          const keys = await series(s, sampler, "023 B2 Alt+Down", async () => {
            await focusOn(s.c, TODO, "the todo list");
            await press(s.c, "Home");
            await holds(s.c, "the active first row", `${TODO}.querySelector('[aria-selected=true]')?.dataset.oid === ${js(w.first)}`);
            const runs: number[] = [];
            for (let at = 2; at <= MOVES + 1; at++) {
              const [ms] = await timed(s.c, `023 B2 to ${at}`, [`${TODO}?.querySelector('[data-oid="${w.first}"]')?.getAttribute('aria-posinset') === '${at}'`], () => press(s.c, "ArrowDown", MOD.Alt));
              runs.push(ms!);
            }
            return runs;
          });
          judge(failures, "023 B2", keys.value, { p95: B2_MS });

          const drag = await series(s, sampler, "023 B3 drag", async () => {
            // The rows between two row heights from each list edge, so no move scrolls the list.
            const box = await s.c.evaluate<{ x: number; y: number; origin: number; height: number; from: number; to: number }>(`(() => {
              const list = ${TODO}, area = list.getBoundingClientRect();
              const row = [...list.querySelectorAll('[data-oid]')].find((r) => r.getBoundingClientRect().top >= area.top + r.offsetHeight);
              const handle = row.querySelector('[data-slot=todo-handle]').getBoundingClientRect(), height = row.offsetHeight, origin = area.top - list.scrollTop;
              return { x: handle.left + handle.width / 2, y: handle.top + handle.height / 2, origin, height, from: Math.ceil((area.top + 2 * height - origin) / height), to: Math.floor((area.bottom - 2 * height - origin) / height) };
            })()`);
            if (box.to - box.from < 2) throw new Error(`the todo list is too small for a drag: ${js(box)}`);
            const mouse = (type: string, y: number, buttons: number) => s.c.send("Input.dispatchMouseEvent", { type, x: box.x, y, button: "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 });
            await mouse("mouseMoved", box.y, 0);
            await mouse("mousePressed", box.y, 1);
            const runs: number[] = [];
            const path = Array.from({ length: box.to - box.from + 1 }, (_, i) => box.from + i);
            const turn = [...path, ...path.slice(1, -1).toReversed()];
            // The first move shows the line. It is the warm-up.
            for (let run = 0; run <= MOVES; run++) {
              const at = turn[run % turn.length]!;
              const boundary = `Math.round((${LINE}.getBoundingClientRect().top - ${TODO}.getBoundingClientRect().top + ${TODO}.scrollTop) / ${box.height})`;
              const [ms] = await timed(s.c, `023 B3 to ${at}`, [`${LINE} !== null && ${boundary} === ${at}`], async () => void (await mouse("mouseMoved", box.origin + (at + 0.25) * box.height, 1)), undefined, "pointermove");
              runs.push(ms!);
            }
            await press(s.c, "Escape");
            await holds(s.c, "the canceled drag", `${LINE} === null`);
            await mouse("mouseReleased", box.y, 0);
            return runs;
          });
          judge(failures, "023 B3", drag.value.slice(1), { p95: B3_MS });
        } finally {
          await sampler.stop();
          await end(s);
        }
      }
      judge(failures, "023 B1 cold", cold, { p95: B1_COLD_MS });
      expect(failures).toEqual([]);
    },
    caseTimeout(40),
  );

  test.skipIf(reason !== null)(
    `B4: the band shows each of ${STOPS} edit stops within ${B4_MS} ms after the exit of git rebase (p95)`,
    async () => {
      const w = build(STOPS);
      const folder = fixtureDir("f023-trace");
      const s = await session("f023-b4", w.repo, w.top, w.head, true, { prepare: (env) => appendFileSync(env.set.GIT_CONFIG_GLOBAL, `[trace2]\n\teventTarget = "${folder.replaceAll("\\", "/")}"\n`) });
      const sampler = startSampler(s.app.pid);
      const failures: string[] = [];
      try {
        await atItem(s, w);
        await press(s.c, "Enter");
        await holds(s.c, "the todo list with the focus", `${firstOf(STOPS)} && document.activeElement === ${TODO}`);
        await press(s.c, "Home");
        for (let i = 0; i < STOPS; i++) {
          await press(s.c, "e");
          await press(s.c, "ArrowDown");
        }
        await until<number>(s.c, "the edit rows", `${TODO}.querySelectorAll('[data-action=edit]').length`, (v) => v === STOPS);
        const { value } = await series(s, sampler, "023 B4", async () => {
          const runs: number[] = [];
          for (let n = 1; n <= STOPS; n++) {
            if (n > 1) await toButton(s.c, buttonIn(BAND, "Continue"), "Continue");
            const known = new Set(rebaseExits(folder).keys());
            const [ms] = await timed(s.c, `023 B4 stop ${n}`, [`(${BAND}?.textContent ?? '').includes(${js(`Step ${n} of ${STOPS}.`)})`], () => press(s.c, "Enter", n === 1 ? MOD.Ctrl : 0), STEP_LIMIT_MS);
            const shown = await s.c.evaluate<number>(`Date.now() - (performance.now() - (window.__t040.value.start + ${ms}))`);
            const exits = [...rebaseExits(folder)].filter(([name]) => !known.has(name));
            if (exits.length !== 1) throw new Error(`stop ${n}: ${exits.length} git rebase processes ended in this step, not 1`);
            runs.push(shown - exits[0]![1]);
          }
          return runs;
        });
        judge(failures, "023 B4", value, { p95: B4_MS });
        expect(failures).toEqual([]);
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(15),
  );
});
