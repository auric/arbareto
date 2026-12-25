// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 026 T035 to T037 in the packaged app-folder copy (`ARBARETO_APP_DIR`), the parts that file-search-packaged.test.ts does not hold:
// Ctrl+Shift+F and its composition record on each focus scope of plan.md D7a; the record of B, D, F3, and Shift+F3 on the results list (constitution VI);
// the row menu by right click, Shift+F10, and the Menu key; names and contrast in dark, light, and forced colors and in both densities;
// the full IME rule for Enter and Escape in "Text to find" (T036). `Local: package`. The cases send CDP input and UI Automation patterns, and no OS input.
// Controls on a changed app build: SearchView.tsx drops `isComposing` from the Enter handler of the field, and then from `onEscape`. Each one turns the T036 case red.

import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureDir, fixtureGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { ACTION_WAIT_MS, appGate, END_MS, js, START_MS, STEP_MS, until, useApps, type Session } from "./autofetch-app";
import { holdIpc, MOD } from "./cdp";
import { contrast, DENSITIES, density, duringComposition, emulate, focusOn, focusShows, menuWays, noComposition, press, SCHEMES, selectCommit, settle, unnamed } from "./packaged-access";

for (const helper of ["./autofetch-app.ts", "./packaged-access.ts", "../../src/frontend/history/SearchView.tsx", "../../src/frontend/keyboard/shortcuts.ts"]) printOrigin(helper, import.meta.dir);

const TASK = "026-T035";
const gate = appGate(TASK);
const kase = gate.reason === null ? test : test.skip;

// ---- App texts (plan.md D7) and page expressions ----

const LIST = "document.querySelector('[data-history-list]')";
const VIEW = "document.querySelector('[data-slot=search-view]')";
const SHOWN = "(!!(" + VIEW + ") && !(" + VIEW + ").closest('[hidden]'))";
const HEADING = "(" + VIEW + ").querySelector('h2')";
const FIELD = "(" + VIEW + ")?.querySelector('input[aria-label=\"Text to find\"]')";
const SEARCH = "(" + VIEW + ")?.querySelector('button[aria-keyshortcuts=\"Enter\"]')";
const READY = "!!(" + SEARCH + ") && !(" + SEARCH + ").disabled && (" + SEARCH + ").getAttribute('aria-disabled') !== 'true'";
const STATUS = "[...((" + VIEW + ")?.querySelectorAll('[role=status] p') ?? [])].map((p) => p.textContent)";
const TREE = "document.querySelector('[data-slot=file-search-results]')";
const STOP = "(" + TREE + ")?.querySelector('[role=treeitem][tabindex=\"0\"]')";
const SELECTED = "((" + TREE + ")?.querySelector('[role=treeitem][aria-selected=true]')?.getAttribute('aria-label') ?? null)";
const IN_TREE = "(" + TREE + ")?.contains(document.activeElement)";
const CHANGED = "document.querySelector('[data-slot=\"changed-files\"] [role=\"treeitem\"][tabindex=\"0\"]')";
const DIFF = "document.querySelector('[data-slot=\"history-diff\"] [data-slot=\"diff-body\"]')";
const CHANGES_TAB = "[...document.querySelectorAll('[data-section=commitDetails] [role=tab]')].find((e) => e.textContent.trim() === 'Changes')";
const TREE_TAB = "[...document.querySelectorAll('[role=tablist][aria-label=\"Files of the commit\"] [role=tab]')].find((e) => e.textContent === 'File tree')";
const TREE_ROW = "document.querySelector('[data-slot=\"file-tree\"] [role=\"treeitem\"][tabindex=\"0\"]')";
const TREE_CONTENT = "document.querySelector('[data-slot=\"tree-content\"]')";
const has = (e: string) => "document.activeElement === (" + e + ")";

const g = (repo: string, args: string[]) => fixtureGit(GIT!, repo, args).trim();
// c1 changes a.txt to three lines with the needle on lines 1 and 3.
function build(name: string): { repo: string; c1: string; summary: string } {
  const repo = fixtureDir(name);
  g(repo, ["init", "-q", "-b", "main"]);
  for (const [text, message] of [["one\n", "c0"], ["needle one\ntwo\nneedle three\n", "c1"]] as const) {
    writeFileSync(join(repo, "a.txt"), text);
    g(repo, ["add", "--", "a.txt"]);
    g(repo, ["commit", "-q", "--no-verify", "-m", message]);
  }
  const c1 = g(repo, ["rev-parse", "HEAD"]);
  expect(g(repo, ["grep", "-n", "-F", "-e", "needle", c1])).toBe(c1 + ":a.txt:1:needle one\n" + c1 + ":a.txt:3:needle three");
  return { repo, c1, summary: "2 matches in 1 file in commit " + c1.slice(0, 12) + ". Binary files are not searched." };
}
const inField = (s: Session, what: string) => until<boolean>(s.c, "the focus in Text to find " + what, SHOWN + " && " + has(FIELD), (v) => v, ACTION_WAIT_MS);
const summaryShows = (s: Session, text: string) => until<string[]>(s.c, "the status " + text, STATUS, (v) => js(v) === js([text]), ACTION_WAIT_MS);
async function open(s: Session, c1: string): Promise<void> {
  await selectCommit(s.c, c1);
  await press(s.c, "f", MOD.Ctrl | MOD.Shift);
  await inField(s, "after the open");
}
async function search(s: Session, summary: string): Promise<void> {
  await s.c.send("Input.insertText", { text: "needle" });
  // The search ignores Enter until the probe of the Git text matching ends (plan.md D4).
  await until<boolean>(s.c, "the available Search button", READY, (v) => v, ACTION_WAIT_MS);
  await press(s.c, "Enter");
  await summaryShows(s, summary);
}

describe("026 T035 Find in files, access", () => {
  const apps = useApps(TASK);
  useFixtureRoot();

  kase(
    "T035, T037: Ctrl+Shift+F reaches the page and opens the search from each D7a scope; no scope and no results-list key starts a composition; the row menu opens by right click, Shift+F10, and the Menu key; names and 4.5:1 texts hold in each scheme and density",
    async () => {
      const w = build("scopes");
      const s = await apps.start(gate.installed!, "scopes", w.repo);
      await selectCommit(s.c, w.c1);
      const scopes: [string, string, (() => Promise<unknown>)?][] = [
        ["the History list", LIST],
        // Only the constrained profile has these tabs (005 FR-005). Its Commit tab hides the next four scopes.
        ["Changed files", CHANGED, () => s.c.evaluate("(" + CHANGES_TAB + ")?.click(); true")],
        ["the History diff body", DIFF],
        ["the File tree", TREE_ROW, () => s.c.evaluate("(" + TREE_TAB + ").click(); true")],
        ["the File tree content", TREE_CONTENT, () => s.c.evaluate("(" + TREE_ROW + ").click(); true")],
      ];
      for (const [what, element, before] of scopes) {
        if (before !== undefined) {
          if (what === "the File tree content") await until<boolean>(s.c, "the File tree row", "!!(" + TREE_ROW + ")", (v) => v, ACTION_WAIT_MS);
          await before();
        }
        await focusOn(s.c, element, what);
        await noComposition(TASK, s.c, "Ctrl+Shift+F on " + what, has(element), "f", MOD.Ctrl | MOD.Shift);
        await inField(s, "from " + what);
        // Tab leaves the field. Escape outside the field returns to the History list.
        await press(s.c, "Tab", MOD.Shift);
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the focused History list after " + what, "!" + SHOWN + " && " + has(LIST), (v) => v, ACTION_WAIT_MS);
      }

      await open(s, w.c1);
      await search(s, w.summary);
      await focusOn(s.c, STOP, "the results list");
      await press(s.c, "ArrowDown");
      await until<string | null>(s.c, "the first match", SELECTED, (v) => v === "1:1 needle one");
      await noComposition(TASK, s.c, "F3 in the results list", IN_TREE, "F3");
      await until<string | null>(s.c, "the second match", SELECTED, (v) => v === "3:1 needle three");
      await noComposition(TASK, s.c, "Shift+F3 in the results list", IN_TREE, "F3", MOD.Shift);
      await until<string | null>(s.c, "the first match again", SELECTED, (v) => v === "1:1 needle one");
      await menuWays(s.c, "a.txt", ["Show diff", "Blame", "Copy path", "Copy line"], STOP, STOP, () => focusOn(s.c, STOP, "the match row"));

      for (const d of DENSITIES) {
        await density(s, d);
        await focusOn(s.c, STOP, "the match row");
        for (const scheme of SCHEMES) {
          await emulate(s.c, scheme);
          expect({ d, scheme, focus: await focusShows(s.c), unnamed: await unnamed(s.c, VIEW) }).toEqual({ d, scheme, focus: true, unnamed: [] });
          await contrast(TASK, s.c, scheme, [
            [d + " heading", HEADING],
            [d + " summary", "(" + VIEW + ").querySelector('[role=status] p')"],
            [d + " file row", "(" + TREE + ").querySelector('[aria-level=\"1\"] span')"],
            [d + " focused match line", "(" + STOP + ").querySelectorAll('span')[1]"],
            [d + " other match number", "(" + TREE + ").querySelector('[aria-level=\"2\"][tabindex=\"-1\"] span')"],
          ]);
        }
      }

      await noComposition(TASK, s.c, "Ctrl+Shift+F in the results list", IN_TREE, "f", MOD.Ctrl | MOD.Shift);
      await inField(s, "from the results list");
      await focusOn(s.c, STOP, "the match row");
      await noComposition(TASK, s.c, "B in the results list", IN_TREE, "b");
      await until<boolean>(s.c, "the blame view", "!!document.querySelector('[data-slot=blame-view]')", (v) => v, ACTION_WAIT_MS);
      await press(s.c, "Escape");
      await until<boolean>(s.c, "the search view after Back", SHOWN, (v) => v, ACTION_WAIT_MS);
      await focusOn(s.c, STOP, "the match row");
      await noComposition(TASK, s.c, "D in the results list", IN_TREE, "d");
      await until<string | null>(s.c, "a.txt in Changed files", "document.querySelector('[data-slot=\"changed-files\"] [role=treeitem][aria-selected=true]')?.getAttribute('aria-label') ?? null", (v) => v === "a.txt, modified", ACTION_WAIT_MS);
      await apps.end(s);
    },
    START_MS + 160 * STEP_MS + END_MS,
  );

  kase(
    "T036, constitution VI: Enter during a composition in Text to find starts no search, and Escape during a composition does not cancel a running search; without a composition both keys act",
    async () => {
      const w = build("ime");
      const s = await apps.start(gate.installed!, "ime", w.repo);
      await open(s, w.c1);
      const searches = () => s.ipc.calls().filter((x) => x.command === "search_files").length;
      // `ready` waits for the Search button, so an unguarded Enter would start the search.
      await until<boolean>(s.c, "the ended probe", "!" + STATUS + ".includes('Checking how this Git searches text…')", (v) => v, ACTION_WAIT_MS);
      const probes = searches();
      await duringComposition(TASK, s.c, "Text to find", FIELD, "needle", "Enter", 0, READY);
      expect({ searches: searches(), status: await s.c.evaluate<string[]>(STATUS) }).toEqual({ searches: probes, status: [] });
      await s.c.send("Input.insertText", { text: "needle" });
      await press(s.c, "Enter");
      await summaryShows(s, w.summary);
      expect(searches()).toBe(probes + 1);

      // The held request keeps the search running until the release. An Escape that cancels sends one `cancel` call after the accepted event (`latestRead` in history-view.ts).
      // A short search can end before that call arrives. So the call is the proof, and the end status is only a record.
      const cancels = () => s.ipc.calls().filter((x) => x.command === "cancel").length;
      for (const composing of [true, false]) {
        const before = cancels();
        const replies = s.ipc.finished("cancel").length;
        const hold = await holdIpc(s.c, s.ipc, "search_files", ACTION_WAIT_MS, () => press(s.c, "Enter"));
        try {
          await summaryShows(s, "Searching…");
          if (composing) await duringComposition(TASK, s.c, "Text to find while a search runs", FIELD, "other", "Escape");
          else await press(s.c, "Escape");
          await settle(s.c);
        } finally {
          await hold.release();
        }
        if (!composing) await s.ipc.wait("cancel", replies + 1, ACTION_WAIT_MS);
        const ended = await until<string[]>(s.c, "the end of the search", STATUS, (v) => js(v) === js([w.summary]) || js(v) === js(["Search canceled."]), ACTION_WAIT_MS);
        console.log("OBSERVATION " + TASK + " Escape with composing " + composing + ": " + js(ended));
        expect({ composing, cancels: cancels() - before }).toEqual({ composing, cancels: composing ? 0 : 1 });
        if (composing) {
          expect(ended).toEqual([w.summary]);
          await s.c.send("Input.insertText", { text: "needle" });
          await until<string>(s.c, "the text for the next search", "(" + FIELD + ").value", (v) => v === "needle");
        }
      }
      await apps.end(s);
    },
    START_MS + 50 * STEP_MS + END_MS,
  );
});
