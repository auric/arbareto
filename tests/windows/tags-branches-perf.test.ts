// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T046: the budgets SC-008a to SC-008f of plan.md D10 in the packaged app-folder copy (`ARBARETO_APP_DIR`). `Local: package`.
// SC-008a to SC-008d and SC-008f use fixture M-T: the 001 fixture M with the refs of tags-fixture.ts `addPerfMT` (017 T044).
// SC-008e needs the 001 large fixture L (perf-fixtures.ts).
// SC-008a: half of the opens use Shift+F10 and half use a CDP right click. The time starts at the `keydown` or the `contextmenu` event.
// SC-008b and SC-008d: the end is the first frame with an available confirm button. SC-008c and SC-008f: the end is the first frame with the outcome text.
// The warm-up run counts for the every-run bound, never for the median (plan.md D10).
// Control: a wait of 1 s in `reviewWorkbench` must fail SC-008b.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { MOD, showReferences, type Cdp } from "./cdp";
import { SETTLED } from "./installed-app";
import { caseTimeout, focusOn, historyList, js, packaged, press, RUNS, startSampler, STEP_LIMIT_MS, timed, until } from "./path-tree-perf";
import { buttonIn, FOCUS_LABEL, holds, judge, MENU_LABEL, menuTo, NOTHING_OPEN, outcomeShown, panel, series, titled, usable } from "./perf-page";
import { buildPerfRepo, copyPerfFixture, ensurePerfFixture, PERF_L, PERF_M } from "./perf-fixtures";
import { addPerfMT, MT_REMOTE, PERF_MT } from "./tags-fixture";

for (const source of ["./perf-page.ts", "./path-tree-perf.ts", "./perf-fixtures.ts", "./tags-fixture.ts", "../../src/frontend/tags/TagActions.tsx", "../../src/frontend/branches/MergedBranchesPanel.tsx", "../../src/frontend/refs/ReferencesSidebar.tsx", "../../src/frontend/history/HistoryList.tsx"]) printOrigin(source, import.meta.dir);

// ---- Budgets (plan.md D10, approved by the user 2026-12-11) ----

const OPENS = 40;
const KEYS = 40;
const A = { p95: 100, max: 500 };
const B = { median: 500, max: 1_000 };
const C = { median: 500 };
const D_OPEN = { median: 1_000 };
const D_DELETE = { median: 5_000 };
const E = { p95: 100 };
const F = { median: 1_500 };

// ---- Fixture M-T (tags-fixture.ts) ----

const { branches: BRANCHES, merged: MERGED_BRANCHES } = PERF_MT;
const BATCH = 100;
const REMOTE = MT_REMOTE;
const pad = (n: number) => String(n).padStart(4, "0");
const merged = (i: number) => `merged/b${pad(i + 1)}`;
const tag = (i: number) => `a${pad(i + 1)}`;

// ---- App texts (src/frontend/tags/texts.ts, tags/TagMenu.tsx, branches/texts.ts) ----

const TAG_MENU = (name: string) => `Actions for tag ${name}`;
const BRANCH_MENU = (name: string) => `Actions for ${name}`;
const MERGED = { item: "Delete branches merged into main…", title: "Branches merged into main", open: "Delete… (Ctrl+Enter)", confirmTitle: `Delete ${BATCH} branches?`, confirm: "Delete branches", deleted: `Deleted ${BATCH} branches.` };
const TREE = `[...document.querySelectorAll('[role=tree]')].find((t) => document.getElementById(t.getAttribute('aria-labelledby') ?? '')?.textContent.trim() === 'References')`;
const treeRow = (check: string) => `[...((${TREE})?.querySelectorAll('[role=treeitem]') ?? [])].find((e) => { const n = e.getAttribute('aria-label') ?? ''; return ${check}; })`;
const group = (label: string) => treeRow(`n.startsWith(${js(`${label}, `)}) && e.getAttribute('aria-level') === '1'`);
const tagRow = (name: string) => treeRow(`n === ${js(`${name}, tag`)}`);
const branchRow = (name: string) => treeRow(`n.startsWith(${js(`${name}, local branch`)})`);

// The sidebar shows the merged/ branches in one folder.
const MERGED_FOLDER = treeRow(`n.startsWith('merged, folder, ')`);

// Opens or closes one group or folder of the sidebar tree by keyboard.
async function expand(c: Cdp, row: string, what: string, open: boolean): Promise<void> {
  await focusOn(c, row, what);
  const state = `(${row}).getAttribute('aria-expanded')`;
  if ((await c.evaluate<string | null>(state)) !== `${open}`) await press(c, open ? "ArrowRight" : "ArrowLeft");
  await until<string | null>(c, `${what} ${open ? "open" : "closed"}`, state, (v) => v === `${open}`);
}
const expandGroup = (c: Cdp, label: string, open: boolean) => expand(c, group(label), `the ${label} group`, open);

describe.skipIf(process.platform !== "win32")("017 T046 tag and branch budgets", () => {
  const { reason, session, end } = packaged();
  const g = (repo: string, args: string[], input?: string) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, input === undefined ? {} : { input: Buffer.from(input) }).toString("utf8").trim();
  const refCount = (repo: string, prefix: string) => g(repo, ["for-each-ref", "--format=%(refname)", prefix]).split("\n").filter((l) => l !== "").length;

  type World = { repo: string; remote: string; top: string; newest: string };
  // A History row of each session: the newest commit of all branches.
  const newest = (repo: string) => g(repo, ["rev-list", "--all", "--max-count=1"]);
  function withRefs(name: string, repo: string, size = PERF_MT): World {
    const remote = join(fixtureDir(`${name}-remote`), "remote.git");
    addPerfMT(GIT!, FIXTURE_ROOT, repo, remote, size);
    g(repo, ["branch", "-q", `--set-upstream-to=refs/remotes/${MT_REMOTE}/main`, "main"]);
    return { repo, remote, top: g(repo, ["rev-parse", "--show-toplevel"]), newest: newest(repo) };
  }
  const buildMT = (name: string) => withRefs(name, copyPerfFixture(GIT!, ensurePerfFixture(GIT!, PERF_M), name));

  // This case starts no app and does not touch the fixture cache.
  test.skipIf(GIT === null)(
    "fixture: a small M-T has the branch and tag names of the cases, the upstream of main, and the newest commit on an open branch",
    () => {
      const dir = fixtureDir("f017-proof");
      const repo = join(dir, "repo");
      buildPerfRepo(GIT!, FIXTURE_ROOT, repo, { name: "f017", files: 60, commits: 5, refs: 3, largeText: false }, join(dir, "f017.fast-import"), false, false);
      const w = withRefs("f017-proof", repo, { branches: 12, merged: 7, tags: 6, annotated: 2 });
      const ref = (name: string) => g(repo, ["for-each-ref", "--format=%(refname) %(objecttype)", name]);
      expect({ merged: ref(`refs/heads/${merged(6)}`), tag: ref(`refs/tags/${tag(1)}`), upstream: g(repo, ["rev-parse", "--abbrev-ref", "main@{upstream}"]), newest: g(repo, ["for-each-ref", "--format=%(refname)", `--points-at=${w.newest}`]), remoteTags: refCount(w.remote, "refs/tags") }).toEqual({
        merged: `refs/heads/${merged(6)} commit`,
        tag: `refs/tags/${tag(1)} tag`,
        upstream: "origin/main",
        newest: "refs/heads/open/b0004",
        remoteTags: 0,
      });
    },
    120_000,
  );

  test.skipIf(reason !== null)(
    `SC-008a: the tag and branch menus open with p95 at most ${A.p95} ms and each at most ${A.max} ms (${OPENS} opens)`,
    async () => {
      const w = buildMT("f017-mt-a");
      const s = await session("f017-a", w.repo, w.top, w.newest);
      await showReferences(s.c, STEP_LIMIT_MS);
      const sampler = startSampler(s.app.pid);
      const failures: string[] = [];
      try {
        // The open samples of one group: the focus walks down one row for each open.
        const opens = async (label: string, noun: string, menu: (name: string) => string, runs: number[]) => {
          for (let k = 0; k <= OPENS / 2; k++) {
            const before = await s.c.evaluate<string | null>(FOCUS_LABEL);
            await press(s.c, "ArrowDown");
            const at = (await until<string | null>(s.c, `the next ${noun} row`, FOCUS_LABEL, (v) => v !== before && v !== null && v.includes(`, ${noun}`)))!;
            const name = menu(at.slice(0, at.indexOf(`, ${noun}`)));
            await until<string | null>(s.c, "the row menu", `document.activeElement.getAttribute('aria-haspopup')`, (v) => v === "menu");
            const shown = [`${MENU_LABEL} === ${js(name)}`];
            let ms: number;
            if (k % 2 === 0) [ms] = (await timed(s.c, `SC-008a ${label} key ${k}`, shown, () => press(s.c, "F10", MOD.Shift))) as [number];
            else {
              const point = await s.c.evaluate<{ x: number; y: number }>(`(() => { const b = document.activeElement.getBoundingClientRect(); return { x: b.left + Math.min(b.width, 60) / 2, y: b.top + b.height / 2 }; })()`);
              const click = async () => {
                for (const type of ["mousePressed", "mouseReleased"]) await s.c.send("Input.dispatchMouseEvent", { type, ...point, button: "right", clickCount: 1 });
              };
              [ms] = (await timed(s.c, `SC-008a ${label} right-click ${k}`, shown, click, undefined, "contextmenu")) as [number];
            }
            runs.push(ms);
            await press(s.c, "Escape");
            await holds(s.c, "the closed menu and the focus on its row", `${NOTHING_OPEN} && ${FOCUS_LABEL} === ${js(at)}`);
          }
        };
        const { value } = await series(s, sampler, "SC-008a", async () => {
          const branches: number[] = [];
          const tags: number[] = [];
          await expandGroup(s.c, "Branches", true);
          await expand(s.c, MERGED_FOLDER, "the merged folder", true);
          await opens("branch", "local branch", BRANCH_MENU, branches);
          // The tree is virtual. Home draws the Branches group again. With Branches closed, the Tags group is in the drawn part.
          await press(s.c, "Home");
          await holds(s.c, "the focus on the Branches group", `document.activeElement === (${group("Branches")})`);
          await expandGroup(s.c, "Branches", false);
          await expandGroup(s.c, "Tags", true);
          await opens("tag", "tag", TAG_MENU, tags);
          return { branches, tags };
        });
        judge(failures, "SC-008a warm-up", [value.branches[0]!, value.tags[0]!], { max: A.max });
        judge(failures, "SC-008a", [...value.branches.slice(1), ...value.tags.slice(1)], A);
        expect(failures).toEqual([]);
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(20),
  );

  test.skipIf(reason !== null)(
    `SC-008b, SC-008c, SC-008f: the tag confirmations open within ${B.median} ms; a local tag delete ends within ${C.median} ms; a tag push and a remote tag delete end within ${F.median} ms (median of ${RUNS})`,
    async () => {
      const w = buildMT("f017-mt-b");
      const tagsBefore = refCount(w.repo, "refs/tags");
      const s = await session("f017-b", w.repo, w.top, w.newest);
      await showReferences(s.c, STEP_LIMIT_MS);
      const sampler = startSampler(s.app.pid);
      const failures: string[] = [];
      try {
        await expandGroup(s.c, "Branches", false);
        await expandGroup(s.c, "Tags", true);
        const actions = [
          { what: "push", item: "Push tag…", title: (n: string) => `Push tag ${n} to`, button: "Push", done: (n: string) => `Pushed tag ${n} to ${REMOTE}.`, end: F },
          { what: "remote delete", item: "Delete tag on remote…", title: (n: string) => `Delete tag ${n} on ${REMOTE}?`, button: "Delete on remote", done: (n: string) => `Deleted tag ${n} on ${REMOTE}.`, end: F },
          { what: "local delete", item: "Delete tag…", title: (n: string) => `Delete tag ${n}?`, button: "Delete tag", done: (n: string) => `Deleted tag ${n}.`, end: C },
        ];
        const opened: number[][] = actions.map(() => []);
        const ended: number[][] = actions.map(() => []);
        await series(s, sampler, "SC-008b, SC-008c, SC-008f", async () => {
          for (let run = 0; run <= RUNS; run++) {
            const name = tag(run);
            for (const [i, a] of actions.entries()) {
              await focusOn(s.c, tagRow(name), `the row of ${name}`);
              await menuTo(s.c, TAG_MENU(name), a.item);
              const dialog = titled(a.title(name));
              const button = buttonIn(dialog, a.button);
              const [open] = await timed(s.c, `SC-008b ${a.what} run ${run}`, [usable(button)], () => press(s.c, "Enter"));
              await focusOn(s.c, button, a.button);
              const [done] = await timed(s.c, `${a.what} run ${run}`, [outcomeShown(a.done(name))], () => press(s.c, "Enter"));
              opened[i]!.push(open!);
              ended[i]!.push(done!);
              await holds(s.c, "the closed confirmation", `${NOTHING_OPEN} && ${SETTLED}`);
            }
          }
        });
        for (const [i, a] of actions.entries()) {
          judge(failures, `SC-008b ${a.what} warm-up`, opened[i]!.slice(0, 1), { max: B.max });
          judge(failures, `SC-008b ${a.what}`, opened[i]!.slice(1), B);
          judge(failures, `${a.end === C ? "SC-008c" : "SC-008f"} ${a.what}`, ended[i]!.slice(1), a.end);
        }
        expect({ local: refCount(w.repo, "refs/tags"), remote: refCount(w.remote, "refs/tags") }).toEqual({ local: tagsBefore - RUNS - 1, remote: 0 });
        expect(failures).toEqual([]);
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(30),
  );

  test.skipIf(reason !== null)(
    `SC-008d: with ${BRANCHES} branches the merged-branches panel opens within ${D_OPEN.median} ms, and the delete of ${BATCH} branches ends within ${D_DELETE.median} ms (median of ${RUNS})`,
    async () => {
      const w = buildMT("f017-mt-d");
      const batch = Array.from({ length: BATCH }, (_, i) => `refs/heads/${merged(i)}`);
      const restore = batch.map((ref) => `create ${ref} ${g(w.repo, ["rev-parse", ref])}\n`).join("");
      const s = await session("f017-d", w.repo, w.top, w.newest);
      await showReferences(s.c, STEP_LIMIT_MS);
      const sampler = startSampler(s.app.pid);
      const failures: string[] = [];
      const view = panel(MERGED.title);
      const boxes = `[...((${view})?.querySelectorAll('[data-slot=merged-panel] input[type=checkbox]') ?? [])]`;
      const checked = `${boxes}.filter((e) => e.checked).length`;
      const opens: number[] = [];
      const deletes: number[] = [];
      try {
        await expandGroup(s.c, "Branches", true);
        const total = await s.c.evaluate<string>(`(${group("Branches")}).getAttribute('aria-label')`);
        await series(s, sampler, "SC-008d", async () => {
          for (let run = 0; run <= RUNS; run++) {
            await focusOn(s.c, branchRow("main"), "the main row");
            await menuTo(s.c, BRANCH_MENU("main"), MERGED.item);
            const [open] = await timed(s.c, `SC-008d open run ${run}`, [`${checked} === ${MERGED_BRANCHES} && ${usable(buttonIn(view, MERGED.open))}`], () => press(s.c, "Enter"));
            opens.push(open!);
            // Every merged branch starts checked. The first rows by name stay checked.
            const keep = new Set(batch.map((ref) => ref.slice("refs/heads/".length)));
            // Each click renders the panel, so one call with all clicks can pass the reply limit of CDP.
            for (let left = 1; left > 0; ) left = await s.c.evaluate<number>(`(() => { const extra = ${boxes}.filter((e) => e.checked && !${js([...keep])}.includes(e.closest('label').querySelector('span span').textContent)); extra.slice(0, 50).forEach((e) => e.click()); return Math.max(0, extra.length - 50); })()`);
            await until<number>(s.c, `${BATCH} checked branches`, checked, (v) => v === BATCH);
            await holds(s.c, "the available Delete", usable(buttonIn(view, MERGED.open)));
            await press(s.c, "Enter", MOD.Ctrl);
            const dialog = titled(MERGED.confirmTitle);
            await holds(s.c, "the confirmation", usable(buttonIn(dialog, MERGED.confirm)));
            await focusOn(s.c, buttonIn(dialog, MERGED.confirm), MERGED.confirm);
            const [done] = await timed(s.c, `SC-008d delete run ${run}`, [`(${view})?.querySelector('[data-slot=merged-panel] [role=status] p')?.textContent === ${js(MERGED.deleted)}`], () => press(s.c, "Enter"));
            deletes.push(done!);
            expect(refCount(w.repo, "refs/heads")).toBe(BRANCHES - BATCH);
            // The next run needs the same branches again.
            g(w.repo, ["update-ref", "--stdin"], restore);
            await focusOn(s.c, buttonIn(view, "Close"), "Close");
            await press(s.c, "Enter");
            await holds(s.c, "the closed panel", `!(${view}) && ${NOTHING_OPEN}`);
            await focusOn(s.c, group("Branches"), "the Branches group");
            await press(s.c, "F5");
            await until<string | null>(s.c, "the restored branches", `${SETTLED} ? (${group("Branches")})?.getAttribute('aria-label') ?? null : null`, (v) => v === total);
          }
        });
        judge(failures, "SC-008d open, 1,000 branches", opens.slice(1), D_OPEN);
        judge(failures, `SC-008d delete of ${BATCH} branches`, deletes.slice(1), D_DELETE);
        expect(failures).toEqual([]);
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(30),
  );

  test.skipIf(reason !== null)(
    `SC-008e: on the 001 large fixture Shift+Down paints the longer selection with p95 at most ${E.p95} ms (${KEYS} keys)`,
    async () => {
      const repo = copyPerfFixture(GIT!, ensurePerfFixture(GIT!, PERF_L), "f017-l");
      const s = await session("f017-e", repo, g(repo, ["rev-parse", "--show-toplevel"]), newest(repo));
      const sampler = startSampler(s.app.pid);
      const failures: string[] = [];
      try {
        await focusOn(s.c, historyList, "the History list");
        await press(s.c, "Home");
        const row = `(document.getElementById(${historyList}.getAttribute('aria-activedescendant') ?? ''))`;
        // The rows above the first commit have no commit ID.
        for (let i = 0; i < 4 && !/^[0-9a-f]{40,64}$/.test((await s.c.evaluate<string | null>(`${row}?.dataset.rowId ?? null`)) ?? ""); i++) {
          const before = await s.c.evaluate<string | null>(`${row}?.dataset.rowId ?? null`);
          await press(s.c, "ArrowDown");
          await until<string | null>(s.c, "the next row", `${row}?.dataset.rowId ?? null`, (v) => v !== before);
        }
        const { value } = await series(s, sampler, "SC-008e", async () => {
          const runs: number[] = [];
          // Key k selects k + 1 commits. Key 0 is the warm-up.
          for (let k = 1; k <= KEYS + 1; k++) {
            const shown = `${row}?.getAttribute('aria-selected') === 'true' && [...document.querySelectorAll('[data-view="history"] [role=status]')].some((e) => e.textContent.includes(${js(`${k + 1} commits selected.`)}))`;
            const [ms] = await timed(s.c, `SC-008e key ${k}`, [shown], () => press(s.c, "ArrowDown", MOD.Shift));
            runs.push(ms!);
          }
          return runs;
        });
        judge(failures, "SC-008e", value.slice(1), E);
        expect(failures).toEqual([]);
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(60),
  );
});
