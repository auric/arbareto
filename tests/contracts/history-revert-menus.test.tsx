// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { pierre, PatchDouble } from "./revert-fake";
import { stubLayout } from "./history-fake";
import { warmWorkbench } from "./sync-fake";
import type { Mounted, MountOptions } from "./history-revert-fake";

// tasks.md T032 (feature 012, WP5). Spec FR-002, FR-005, FR-022, FR-022a, FR-028, FR-030, FR-032, FR-037, FR-044, FR-045, FR-046, FR-061, FR-062, FR-065. Plan D10, D11, D12.

printOrigin("../../src/frontend/history/CommitChanges.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/history-revert-text.ts", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);

mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children?: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: PatchDouble }));
registerDom();
const H = await import("./history-revert-fake");
await warmWorkbench(await import("../../src/frontend/app/Workbench"));
const { mountHistory, row, key, clickWith, menu, menuItems, historyDiff, snapshot } = H;

const clipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, "clipboard");
const copied: string[] = [];
let restoreLayout: () => void = () => {};
beforeAll(() => {
  restoreLayout = stubLayout(800);
  Object.defineProperty(globalThis.navigator, "clipboard", { configurable: true, value: { writeText: (value: string) => (copied.push(value), Promise.resolve()) } });
});
afterAll(() => {
  restoreLayout();
  if (clipboard) Object.defineProperty(globalThis.navigator, "clipboard", clipboard);
  else delete (globalThis.navigator as { clipboard?: unknown }).clipboard;
});
const mounts: Mounted[] = [];
afterEach(async () => {
  for (const m of mounts.splice(0)) await m.unmount();
  copied.length = 0;
  await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
});
async function mounted(options: MountOptions = {}) {
  const m = await mountHistory(options);
  mounts.push(m);
  return m;
}
const rightClick = async (element: HTMLElement) => {
  await act(async () => void element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  await H.settle();
};
/** Each menu item as [label, key, reason]. The label is the first text span; the reason is the Muted span. */
const shownItems = () =>
  menuItems().map((item) => [item.querySelector('[data-slot="menu-label"]')?.textContent ?? "", item.getAttribute("aria-keyshortcuts") ?? "", item.querySelector('[data-slot="menu-reason"]')?.textContent ?? null]);
const disabled = (item: HTMLElement) => item.getAttribute("aria-disabled") === "true" || item.hasAttribute("data-disabled");
const labels = () => shownItems().map(([label]) => label);
const select = async (label: string) => clickWith(menuItems().find((i) => i.textContent?.startsWith(label))!);
const closeMenu = async () => key(menu()!, "Escape");

// Feature 026 spec FR-002.
const FIND = "Find in files…";
const DESTRUCTIVE_ONE = ["Revert this commit's change…", "Cherry-pick this commit's change…", "Reset file to the version before this commit…", "Reset file to the version in this commit…"];
// Feature 013 T060: the 013 groups 1 to 4 (plan.md D11) replace the 012 "Copy path" group. The destructive group stays last.
// Feature 014 spec FR-031: T, F, and H close group 2. Feature 026 spec FR-002: Find in files… follows Find file….
const TOOLS_013 = ["Open with difftool", "Edit working file", "Open working file", "Open working file with…", "Open this version", "Open this version with…", "Save as…", "Show in Explorer", "Copy path(s)", "Blame", "Find file…", FIND, "Show in File tree", "Filter file in grid", "File history", "Rename / move…", "Stop tracking", "Sort and group by"];
const TOOL_KEYS_013 = ["F3", "F4", "Shift+F4", "Control+Shift+F4", "Control+F3", "Control+Shift+F3", "Control+S", "", "", "B", "Control+F", "Control+Shift+F", "T", "F", "H", "F2", "", ""];
/** Copy path(s) ▸ Copy relative path(s). */
async function copyRelative() {
  const parent = menuItems().find((i) => i.textContent?.startsWith("Copy path(s)"))!;
  await act(async () => parent.focus());
  await key(parent, "ArrowRight");
  await clickWith([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.startsWith("Copy relative path(s)"))!);
}

describe("the row menu (spec FR-022, FR-046)", () => {
  test("a right click, Shift+F10, and the Menu key open the menu: the 013 groups with the 014 and 026 items, then the four destructive items in the FR-022 order", async () => {
    await mounted();
    await rightClick(row("a.txt"));
    expect(menu()).not.toBeNull();
    expect(labels()).toEqual([...TOOLS_013, ...DESTRUCTIVE_ONE]);
    expect(shownItems().map(([, k]) => k)).toEqual([...TOOL_KEYS_013, "R", "S", "Shift+R", "Shift+S"]);
    // Five groups: the 013 groups 1 to 4 and the destructive group.
    expect(menu()!.querySelectorAll('[role="group"]')).toHaveLength(5);
    await closeMenu();
    await key(row("a.txt"), "F10", { shiftKey: true });
    expect(labels()).toEqual([...TOOLS_013, ...DESTRUCTIVE_ONE]);
    await closeMenu();
    await key(row("a.txt"), "ContextMenu");
    expect(labels()).toEqual([...TOOLS_013, ...DESTRUCTIVE_ONE]);
    // The case mounts the Workbench and opens three menus: 2 s of work, and 10.8 s on a busy computer, above the 5 s Bun default.
  }, 30_000);

  test("Copy relative path(s) copies the row path; a rename row copies its new path", async () => {
    await mounted({ files: [{ path: "src/a.txt" }, { path: "docs/new.md", status: "renamed", oldPath: "docs/old.md" }] });
    await rightClick(row("new.md"));
    await copyRelative();
    expect(copied).toEqual(["docs/new.md"]);
  });

  test("on a marked row, Copy relative path(s) joins the marked paths with a line feed in tree order, and the labels count the set", async () => {
    await mounted();
    await clickWith(row("b.txt"));
    await clickWith(row("c.txt"), { ctrlKey: true });
    await rightClick(row("b.txt"));
    expect(labels()).toEqual([...TOOLS_013.map((l) => (l === "Save as…" ? "Save 2 files…" : l === "Filter file in grid" ? "Filter 2 files in grid" : l)), "Revert this commit's change in 2 files…", "Cherry-pick this commit's change to 2 files…", "Reset 2 files to the version before this commit…", "Reset 2 files to the version in this commit…"]);
    await copyRelative();
    expect(copied).toEqual(["docs/c.txt\nsrc/b.txt"]);
  });

  test("an unmarked row while 2 other rows are marked: Copy relative path(s) and the destructive items act on that row alone", async () => {
    const m = await mounted();
    await clickWith(row("b.txt"));
    await clickWith(row("c.txt"), { ctrlKey: true });
    await rightClick(row("a.txt"));
    expect(labels()).toEqual([...TOOLS_013, ...DESTRUCTIVE_ONE]);
    await copyRelative();
    expect(copied).toEqual(["src/a.txt"]);
    await rightClick(row("a.txt"));
    await select("Reset file to the version in this commit");
    expect(m.sent("reviewWorkbench").map((c) => (c.args[1] as { fileIds: number[] }).fileIds)).toEqual([[0]]);
  });

  test("a folder row with marks elsewhere: Copy relative path(s) copies only the folder path, and the destructive items show the FR-045 folder reasons", async () => {
    const m = await mounted();
    await clickWith(row("b.txt"));
    await clickWith(row("c.txt"), { ctrlKey: true });
    await rightClick(row("src"));
    expect(shownItems().slice(-4)).toEqual([
      ["Revert this commit's change…", "R", "Arbareto does not revert a folder. Select its files."],
      ["Cherry-pick this commit's change…", "S", "Arbareto does not cherry-pick a folder. Select its files."],
      ["Reset file to the version before this commit…", "Shift+R", "Arbareto does not reset a folder. Select its files."],
      ["Reset file to the version in this commit…", "Shift+S", "Arbareto does not reset a folder. Select its files."],
    ]);
    for (const item of menuItems().slice(-4)) expect(disabled(item)).toBe(true);
    await copyRelative();
    expect(copied).toEqual(["src"]);
    expect(m.sent("reviewWorkbench")).toHaveLength(0);
  });
});

describe("unavailable reasons (spec FR-002, FR-037, plan D12)", () => {
  const reasons = () => shownItems().slice(-4).map(([, , reason]) => reason);
  test("an unfinished operation", async () => {
    await mounted({ workspace: snapshot({ operationState: "merging" }) });
    await rightClick(row("a.txt"));
    expect(new Set(reasons())).toEqual(new Set(["A merge, a rebase, a cherry-pick, or a revert is in progress. Finish it with Mark resolved and the actions in the Notices band."]));
  });

  test("a submodule row, a link row, and a type change row", async () => {
    await mounted({ files: [{ path: "vendor/lib", kind: "submodule" }, { path: "src/link", kind: "link" }, { path: "src/t.txt", status: "type-changed" }] });
    for (const [name, text] of [
      ["lib", "This entry is a submodule or a nested repository."],
      ["link", "This entry is a symbolic link."],
      ["t.txt", "This change alters the file type, or the path is not a regular file."],
    ] as const) {
      await rightClick(row(name));
      expect(reasons()).toEqual([text, text, text, text]);
      await closeMenu();
    }
  });
});

describe("the hunk More actions group (spec FR-030, FR-032, FR-062)", () => {
  const moreItems = async (hunk = 0) => {
    const trigger = historyDiff().querySelector<HTMLElement>(`[data-hunk="${hunk}"] button[aria-label="More actions"]`)!;
    expect(trigger).not.toBeNull();
    await clickWith(trigger);
    return shownItems();
  };
  test("the revert items, then the cherry-pick items; with lines in the hunk, the line items too", async () => {
    const m = await mounted();
    await clickWith(row("a.txt"));
    await m.serve();
    expect((await moreItems()).map(([label, k]) => [label, k])).toEqual([
      ["Revert hunk…", "R"],
      ["Cherry-pick hunk…", "S"],
    ]);
    await closeMenu();
    await act(async () => pierre.onLines?.({ start: 2, side: "deletions", end: 3, endSide: "additions" }));
    expect((await moreItems()).map(([label]) => label)).toEqual(["Revert hunk…", "Revert 3 lines…", "Cherry-pick hunk…", "Cherry-pick 3 lines…"]);
    await closeMenu();
    await act(async () => pierre.onLines?.({ start: 2, side: "additions", end: 2 }));
    expect((await moreItems()).map(([label]) => label)).toEqual(["Revert hunk…", "Revert line…", "Cherry-pick hunk…", "Cherry-pick line…"]);
    // T073 (user decision 2026-12-01): a selection of context lines only hides the line items.
    await closeMenu();
    await act(async () => pierre.onLines?.({ start: 4, side: "additions", end: 5 }));
    expect((await moreItems()).map(([label]) => label)).toEqual(["Revert hunk…", "Cherry-pick hunk…"]);
  });

  for (const [status, revertText, pickText] of [
    ["added", "Arbareto does not revert lines of a file that this commit added. Revert the whole file.", "Arbareto does not cherry-pick lines of a file that this commit added. Cherry-pick the whole file."],
    ["deleted", "Arbareto does not revert lines of a file that this commit deleted. Revert the whole file.", "Arbareto does not cherry-pick lines of a file that this commit deleted. Cherry-pick the whole file."],
    ["renamed", "Arbareto does not revert lines of a file that this commit renamed. Revert the whole file.", "Arbareto does not cherry-pick lines of a file that this commit renamed. Cherry-pick the whole file."],
  ] as const) {
    test(`a ${status} file: the hunk items of both directions show disabled with their reason`, async () => {
      await mounted({ files: [{ path: "src/a.txt", status, ...(status === "renamed" ? { oldPath: "src/old.txt" } : {}) }] });
      expect(await moreItems()).toEqual([
        ["Revert hunk…", "R", revertText],
        ["Cherry-pick hunk…", "S", pickText],
      ]);
      for (const item of menuItems()) expect(disabled(item)).toBe(true);
    });
  }

  test("each item has an accessible name without its key, a key in aria-keyshortcuts, and a hidden key column (spec FR-044)", async () => {
    await mounted();
    await rightClick(row("a.txt"));
    // Feature 013 T060: the first destructive item follows the 013 groups.
    const item = menuItems().find((i) => i.textContent?.startsWith("Revert this commit's change"))!;
    expect(item.getAttribute("aria-keyshortcuts")).toBe("R");
    expect(item.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });
});

describe("no revert item outside History (spec FR-005)", () => {
  test("the commit details show no file action", async () => {
    await mounted();
    const details = document.querySelector<HTMLElement>('[data-section="commitDetails"]')!;
    expect(details.textContent).not.toContain("Revert this commit's change");
    expect(details.textContent).not.toContain("Cherry-pick hunk");
  });
});
