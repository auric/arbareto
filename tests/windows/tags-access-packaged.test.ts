// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T045 in the packaged app-folder copy (`ARBARETO_APP_DIR`), the parts that tags-branches-packaged.test.ts does not hold:
// the tag menu of a sidebar row and of a History label by right click, Shift+F10, and the Menu key; Del on the History label; the dialog focus.
// Names, visible focus, and contrast in dark, light, and forced colors and in both densities. The IME record of the multi-select keys (constitution VI).
// `Local: package`. The cases send CDP input and UI Automation patterns, and no OS input.
// The text size cases run only when Windows has that text size (Settings > Accessibility > Text size).
// Control on a changed app build: HistoryList.tsx `onKeyDown` drops the Delete branch of the active tag label. The first case must fail at the delete dialog.

import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureDir, fixtureGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { ACTION_WAIT_MS, appGate, END_MS, js, START_MS, STEP_MS, until, useApps, type Session } from "./autofetch-app";
import { assertTextScale, INSIDE_WINDOW, MOD, showReferences } from "./cdp";
import { SETTLED, windowsTextSize } from "./installed-app";
import { chooseItem, contrast, DENSITIES, density, emulate, focusOn, focusShows, keyboardWalk, menuItem, menuWays, noComposition, openMenu, press, rightClick, SCHEMES, selectCommit, settle, unnamed } from "./packaged-access";

for (const helper of ["./autofetch-app.ts", "./packaged-access.ts", "../../src/frontend/history/HistoryList.tsx", "../../src/frontend/tags/TagMenu.tsx"]) printOrigin(helper, import.meta.dir);

const TASK = "017-T045";
const gate = appGate(TASK);
const kase = gate.reason === null ? test : test.skip;

// ---- App texts (src/frontend/tags/TagMenu.tsx `TAG_TEXTS`, tags/texts.ts) and page expressions ----

const MENU = "Actions for tag v1";
const ITEMS = ["Push tag…", "Delete tag…", "Delete tag on remote…", "Copy tag name"];
const LIST = "document.querySelector('[data-history-list]')";
const CHIP = "[...document.querySelectorAll('[data-history-list] .chip[data-kind=tag]')].find((e) => e.querySelector('[data-chip-name]')?.textContent === 'v1')";
const ACTIVE = CHIP + "?.hasAttribute('data-label-active') === true";
const DIALOG = "[...document.querySelectorAll('[role=alertdialog],[role=dialog]')].find((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style') && document.getElementById(e.getAttribute('aria-labelledby') ?? '')?.textContent.trim() === 'Delete tag v1?')";
const button = (text: string) => "[...((" + DIALOG + ")?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === " + js(text) + ")";
const REFS = "[...document.querySelectorAll('[role=tree]')].find((t) => document.getElementById(t.getAttribute('aria-labelledby') ?? '')?.textContent.trim() === 'References')";
const treeRow = (match: string) => "[...((" + REFS + ")?.querySelectorAll('[role=treeitem]') ?? [])].find((e) => (e.getAttribute('aria-label') ?? '')" + match + ")";
const TAG_ROW = treeRow(" === 'v1, tag'");
const BRANCH_ROW = treeRow(".startsWith('feature, local branch')");
const PICKED = "[...document.querySelectorAll('[data-history-list] [role=option][aria-selected=true]')].map((e) => e.dataset.rowId)";
const STATUS = "[...(document.querySelector('[data-slot=status-region] footer')?.querySelectorAll('[role=status]') ?? [])].map((e) => e.textContent.trim())";

const g = (repo: string, args: string[]) => fixtureGit(GIT!, repo, args).trim();
// main: c1, then c2 with the tag v1.
function build(name: string): { repo: string; c1: string; c2: string } {
  const repo = fixtureDir(name);
  g(repo, ["init", "-q", "-b", "main"]);
  const commit = (text: string) => {
    writeFileSync(join(repo, "a.txt"), text + "\n");
    g(repo, ["add", "--", "a.txt"]);
    g(repo, ["commit", "-q", "--no-verify", "-m", text]);
    return g(repo, ["rev-parse", "HEAD"]);
  };
  const c1 = commit("c1");
  const c2 = commit("c2");
  g(repo, ["tag", "v1"]);
  // Push tag… is unavailable without a remote.
  g(repo, ["remote", "add", "origin", "../" + name + "-origin.git"]);
  return { repo, c1, c2 };
}

describe("017 T045 tag labels and tag rows, access", () => {
  const apps = useApps(TASK);
  useFixtureRoot();

  // Right makes the next label of the selected row active (004 plan.md D15 "History labels").
  async function toLabel(s: Session): Promise<void> {
    await focusOn(s.c, LIST, "the History list");
    for (let i = 0; i < 4 && !(await s.c.evaluate<boolean>(ACTIVE)); i++) {
      await press(s.c, "ArrowRight");
      if (await s.c.poll<boolean>(ACTIVE, (v) => v, 500)) break;
    }
    await until<boolean>(s.c, "the active v1 label", ACTIVE, (v) => v);
  }
  async function deleteDialog(s: Session): Promise<void> {
    await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
    await toLabel(s);
    await press(s.c, "Delete");
    await until<boolean>(s.c, "the delete dialog with Cancel focused", "!!(" + DIALOG + ") && document.activeElement === (" + button("Cancel") + ")", (v) => v, ACTION_WAIT_MS);
    expect(await focusShows(s.c)).toBe(true);
  }
  const closed = (s: Session) => until<boolean>(s.c, "the closed dialog with the focus in the History list", "!(" + DIALOG + ") && document.activeElement === (" + LIST + ")", (v) => v, ACTION_WAIT_MS);

  kase(
    "the tag menu opens by right click, Shift+F10, and the Menu key on the sidebar row and on the History label; Del on the label asks with Cancel focused and then deletes the tag; the focus returns",
    async () => {
      const w = build("menus");
      const s = await apps.start(gate.installed!, "menus", w.repo);
      await showReferences(s.c, ACTION_WAIT_MS);
      const group = treeRow(".startsWith('Tags, ')");
      await focusOn(s.c, group, "the Tags group");
      if ((await s.c.evaluate<string | null>("(" + group + ").getAttribute('aria-expanded')")) !== "true") await press(s.c, "ArrowRight");
      await menuWays(s.c, MENU, ITEMS, TAG_ROW, TAG_ROW, () => focusOn(s.c, TAG_ROW, "the v1 row"));
      await selectCommit(s.c, w.c2);
      await menuWays(s.c, MENU, ITEMS, CHIP, LIST, () => toLabel(s));

      // The item of the label menu and the Del key open the same dialog.
      await toLabel(s);
      await press(s.c, "F10", MOD.Shift);
      await chooseItem(s.c, MENU, "Delete tag…");
      await until<boolean>(s.c, "the dialog of the item with Cancel focused", "!!(" + DIALOG + ") && document.activeElement === (" + button("Cancel") + ")", (v) => v, ACTION_WAIT_MS);
      await press(s.c, "Escape");
      await closed(s);
      await deleteDialog(s);
      await press(s.c, "Enter");
      await closed(s);
      expect(g(w.repo, ["tag", "--list"])).toBe("v1");
      await deleteDialog(s);
      await press(s.c, "Tab");
      await until<boolean>(s.c, "the focus on Delete tag", "document.activeElement === (" + button("Delete tag") + ")", (v) => v);
      await press(s.c, "Enter");
      await until<string[]>(s.c, "the outcome", STATUS, (v) => v.includes("Deleted tag v1."), ACTION_WAIT_MS);
      expect(g(w.repo, ["tag", "--list"])).toBe("");
      await until<boolean>(s.c, "the row without the label and the focus in the History list", "!(" + CHIP + ") && document.activeElement === (" + LIST + ")", (v) => v, ACTION_WAIT_MS);
      await apps.end(s);
    },
    START_MS + 60 * STEP_MS + END_MS,
  );

  kase(
    "names, visible focus, and 4.5:1 texts of the tag label, its menu, and the delete dialog in dark, light, and forced colors and in both densities; the multi-select keys start no composition",
    async () => {
      const w = build("access");
      const s = await apps.start(gate.installed!, "access", w.repo);
      await selectCommit(s.c, w.c2);
      const inList = "document.activeElement === " + LIST;
      await noComposition(TASK, s.c, "Shift+Down in the History list", inList, "ArrowDown", MOD.Shift);
      await until<string[]>(s.c, "two selected commits", PICKED, (v) => js(v) === js([w.c2, w.c1]));
      await noComposition(TASK, s.c, "Shift+Up in the History list", inList, "ArrowUp", MOD.Shift);
      await until<string[]>(s.c, "one selected commit", PICKED, (v) => js(v) === js([w.c2]));
      await press(s.c, "ArrowDown", MOD.Shift);
      await until<string[]>(s.c, "two selected commits again", PICKED, (v) => v.length === 2);
      await noComposition(TASK, s.c, "Escape in the History list", inList, "Escape");
      await until<string[]>(s.c, "the cleared selection", PICKED, (v) => v.length === 1);

      for (const d of DENSITIES) {
        await density(s, d);
        await selectCommit(s.c, w.c2);
        for (const scheme of SCHEMES) {
          await emulate(s.c, scheme);
          await toLabel(s);
          await contrast(TASK, s.c, scheme, [[d + " active tag label", "(" + CHIP + ").querySelector('[data-chip-name]')"]]);
          await press(s.c, "F10", MOD.Shift);
          await until<boolean>(s.c, "the tag menu", "document.activeElement === " + menuItem(MENU, ITEMS[0]!), (v) => v, ACTION_WAIT_MS);
          expect({ d, scheme, unnamed: await unnamed(s.c, openMenu(MENU)) }).toEqual({ d, scheme, unnamed: [] });
          await contrast(TASK, s.c, scheme, [["focused item", ITEMS[0]!], ["danger item", ITEMS[1]!], ["plain item", ITEMS[3]!]].map(([name, label]) => [d + " " + name!, "(" + menuItem(MENU, label!) + ").querySelector('[data-slot=menu-label]')"]));
          await press(s.c, "Escape");
          await until<boolean>(s.c, "the closed menu", "document.querySelector('[role=menu]') === null", (v) => v);
          await deleteDialog(s);
          expect({ d, scheme, unnamed: await unnamed(s.c, DIALOG) }).toEqual({ d, scheme, unnamed: [] });
          await contrast(TASK, s.c, scheme, [
            [d + " dialog title", "document.getElementById((" + DIALOG + ").getAttribute('aria-labelledby'))"],
            [d + " confirm button", button("Delete tag")],
          ]);
          await keyboardWalk(s.c, button("Cancel"), button("Delete tag"), d + " dialog " + scheme);
          await press(s.c, "Escape");
          await closed(s);
        }
      }
      expect(g(w.repo, ["tag", "--list"])).toBe("v1");
      await apps.end(s);
    },
    START_MS + 200 * STEP_MS + END_MS,
  );

  // Opens the menu `name` by each way. Down reaches every item, and each focused item lies inside the window and the visible box of the menu. The menu can scroll.
  // Chromium ScrollIntoView rounds to whole device pixels, so an item edge can pass the menu edge by at most 0.5 device pixel (stash-packaged.test.ts).
  async function menuInside(s: Session, name: string, labels: readonly string[], at: string, back: string, ready: () => Promise<void>): Promise<void> {
    for (const way of ["Shift+F10", "Menu key", "right click"]) {
      await ready();
      await s.c.evaluate("(" + at + ").scrollIntoView({ block: 'nearest' }); true");
      if (way === "right click") await rightClick(s.c, at);
      else if (way === "Menu key") await press(s.c, "ContextMenu");
      else await press(s.c, "F10", MOD.Shift);
      const menu = openMenu(name);
      await until<boolean>(s.c, name + " by " + way + " with the focus", "(" + menu + ")?.contains(document.activeElement) === true", (v) => v, ACTION_WAIT_MS);
      await settle(s.c);
      const shown = await s.c.evaluate<{ inside: boolean; items: string[] }>("(() => { " + INSIDE_WINDOW + " const m = " + menu + "; return { inside: inside(m.getBoundingClientRect()), items: [...m.querySelectorAll('[role^=menuitem] [data-slot=menu-label]')].map((e) => e.textContent) }; })()");
      expect(shown.items).toEqual(expect.arrayContaining([...labels]));
      // A right click focuses the menu and no item. A key focuses the first item, and the first Down stays on it.
      const reached: { label: string | null; inside: boolean }[] = [];
      for (let i = 0; i <= shown.items.length; i++) {
        await settle(s.c);
        reached.push(await s.c.evaluate("(() => { " + INSIDE_WINDOW + " const e = document.activeElement.closest('[role^=menuitem]'); if (e === null) return { label: null, inside: false }; const half = 0.5 / devicePixelRatio; const m = (" + menu + ").getBoundingClientRect(); const r = e.getBoundingClientRect(); return { label: e.querySelector('[data-slot=menu-label]')?.textContent ?? null, inside: inside(r) && m.top - r.top <= half && r.bottom - m.bottom <= half }; })()"));
        await press(s.c, "ArrowDown");
      }
      console.log("GEOMETRY " + TASK + ": " + name + " by " + way + " " + js({ shown, reached }));
      expect({ way, menu: shown.inside, missing: shown.items.filter((l) => !reached.some((r) => r.label === l && r.inside)), outside: reached.filter((r) => r.label !== null && !r.inside) }).toEqual({ way, menu: true, missing: [], outside: [] });
      await press(s.c, "Escape");
      await until<boolean>(s.c, "the closed menu with the focus back after " + way, "document.querySelector('[role=menu]') === null && document.activeElement === (" + back + ")", (v) => v);
    }
  }
  // Del on `at` opens the delete dialog at its title with Cancel focused. Both buttons are visible, and Escape gives the focus back.
  async function dialogInside(s: Session, back: string, ready: () => Promise<void>): Promise<void> {
    await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
    await ready();
    await press(s.c, "Delete");
    await until<boolean>(s.c, "the delete dialog with Cancel focused", "!!(" + DIALOG + ") && document.activeElement === (" + button("Cancel") + ")", (v) => v, ACTION_WAIT_MS);
    await settle(s.c);
    const geometry = "(() => { " + INSIDE_WINDOW + " const d = " + DIALOG + "; return { dialog: inside(d.getBoundingClientRect()), scrollTop: d.scrollTop, wide: d.scrollWidth > d.clientWidth, title: inside(document.getElementById(d.getAttribute('aria-labelledby')).getBoundingClientRect()), buttons: [...d.querySelectorAll('button')].map((b) => ({ text: b.textContent.trim(), inside: inside(b.getBoundingClientRect()) })) }; })()";
    expect(await s.c.evaluate<unknown>(geometry)).toEqual({ dialog: true, scrollTop: 0, wide: false, title: true, buttons: ["Cancel", "Delete tag"].map((text) => ({ text, inside: true })) });
    expect(await focusShows(s.c)).toBe(true);
    await press(s.c, "Tab");
    await until<boolean>(s.c, "the focus on Delete tag", "document.activeElement === (" + button("Delete tag") + ")", (v) => v);
    await press(s.c, "Escape");
    await until<boolean>(s.c, "the closed dialog with the focus back", "!(" + DIALOG + ") && document.activeElement === (" + back + ")", (v) => v, ACTION_WAIT_MS);
  }

  const size = gate.reason === null ? windowsTextSize() : null;
  for (const target of [150, 225]) {
    const reason = gate.reason ?? (size === target ? null : "missing capability text-scale-" + target + ": the current text size is " + size + "% (set Settings > Accessibility > Text size to " + target + "% and run again)");
    if (gate.reason === null && reason !== null) console.log("SKIP " + TASK + " text size " + target + "%: " + reason + " (unverified)");
    (reason === null ? test : test.skip)(
      "at text size " + target + "%: the menus of the tag label, the tag row, and the branch row open by right click, Shift+F10, and the Menu key, and every item is reachable inside the window; Del opens the whole delete dialog",
      async () => {
        const w = build("scale-" + target);
        g(w.repo, ["branch", "feature"]);
        // The row of c2 has the labels of HEAD, main, and feature. On c1, v1 is the only label, so no large text folds it into "+n".
        g(w.repo, ["tag", "-f", "v1", w.c1]);
        const s = await apps.start(gate.installed!, "scale-" + target, w.repo);
        await assertTextScale(s.c, TASK + " " + target + "%", target);
        await selectCommit(s.c, w.c1);
        await menuInside(s, MENU, ITEMS, CHIP, LIST, () => toLabel(s));
        await dialogInside(s, LIST, () => toLabel(s));

        await showReferences(s.c, ACTION_WAIT_MS);
        // A row that is not current opens a menu only after `readBranches`.
        await until<string | null>(s.c, "the feature row with its menu", "(" + BRANCH_ROW + ")?.getAttribute('aria-haspopup') ?? null", (v) => v === "menu", ACTION_WAIT_MS);
        await menuInside(s, "Actions for feature", ["Set upstream…"], BRANCH_ROW, BRANCH_ROW, () => focusOn(s.c, BRANCH_ROW, "the feature row"));
        const group = treeRow(".startsWith('Tags, ')");
        await focusOn(s.c, group, "the Tags group");
        if ((await s.c.evaluate<string | null>("(" + group + ").getAttribute('aria-expanded')")) !== "true") await press(s.c, "ArrowRight");
        const toRow = () => focusOn(s.c, TAG_ROW, "the v1 row");
        await menuInside(s, MENU, ITEMS, TAG_ROW, TAG_ROW, toRow);
        await dialogInside(s, TAG_ROW, toRow);
        expect(g(w.repo, ["tag", "--list"])).toBe("v1");
        await apps.end(s);
      },
      START_MS + 200 * STEP_MS + END_MS,
    );
  }
});
