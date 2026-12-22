// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T031 (menu part) and T032 (merge and root rows): the T, F, and H items of the History file-list row menu in the Workbench.
// Spec FR-005, FR-006, FR-017, FR-024, FR-031, FR-032. Plan.md D9 "Menu items".

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { PatchDouble } from "./revert-fake";
import { stubLayout } from "./history-fake";
import type { Mounted, MountOptions } from "./history-revert-fake";

printOrigin("../../src/frontend/history/CommitChanges.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/file-menu.ts", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);

mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children?: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: PatchDouble }));
registerDom();
const { mountHistory, row, key, clickWith, menu, statusBar, settle, succeeded, b64, HEAD } = await import("./history-revert-fake");
const { fixtureId } = await import("./bridge-contract");
const { ReadTreeFileResult, ReadTreeResult } = await import("../../src/contracts/envelope");
const { shortId } = await import("../../src/frontend/history/CommitDetails");
const { windowsPathspecRefusal } = await import("../../src/contracts/pathspec-name");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
const mounts: Mounted[] = [];
afterEach(async () => {
  for (const m of mounts.splice(0)) await m.unmount();
  await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
});
async function mounted(options: MountOptions = {}) {
  const m = await mountHistory(options);
  mounts.push(m);
  // The file list sits in the Changes tab. Base UI makes a hidden tab panel inert, so focus checks need the tab shown.
  await clickWith([...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === "Changes")!);
  return m;
}
const rightClick = async (element: HTMLElement) => {
  await act(async () => void element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  await settle();
};
const labelOf = (item: Element) => item.querySelector('[data-slot="menu-label"]')?.textContent ?? item.textContent ?? "";
const groups = () => [...(menu()?.querySelectorAll('[role="group"]') ?? [])].map((g) => [...g.querySelectorAll('[role="menuitem"]')].map(labelOf));
const item = (label: string) => {
  const found = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => labelOf(i) === label);
  if (found === undefined) throw new Error(`no menu item "${label}"`);
  return found;
};
/** The reason of an item, or null when it is available. */
const reasonOf = (label: string) => {
  const it = item(label);
  if (it.getAttribute("aria-disabled") !== "true") return null;
  return document.getElementById(it.getAttribute("aria-describedby") ?? "")?.textContent ?? "";
};
const ITEMS = ["Show in File tree", "Filter file in grid", "File history"];
const reasons = (labels = ITEMS) => labels.map(reasonOf);
const searches = (m: Mounted) => m.sent("searchHistory").map((c) => (c.args[1] as { paths?: string[] }).paths);
const ctrlClick = (element: HTMLElement) => clickWith(element, { ctrlKey: true });

describe("the items and their slots (spec FR-031, plan.md D9)", () => {
  test("T, F, and H close the 013 group 2 after Find file… and the 026 Find in files…, with their keys", async () => {
    await mounted();
    await rightClick(row("a.txt"));
    expect(groups()[1]).toEqual(["Show in Explorer", "Copy path(s)", "Blame", "Find file…", "Find in files…", ...ITEMS]);
    expect(ITEMS.map((label) => item(label).getAttribute("aria-keyshortcuts"))).toEqual(["T", "F", "H"]);
    expect(reasons()).toEqual([null, null, null]);
  });

  test("with 2 marked rows, F reads Filter 2 files in grid", async () => {
    await mounted();
    await clickWith(row("a.txt"));
    await ctrlClick(row("b.txt"));
    await rightClick(row("b.txt"));
    expect(groups()[1]!.slice(5)).toEqual(["Show in File tree", "Filter 2 files in grid", "File history"]);
  });
});

describe("the reasons are the reasons of the keys (spec FR-005, FR-024, FR-032)", () => {
  test("a deleted row: T states This file is not in this commit.; F and H stay available; the T key states the same and reads nothing", async () => {
    const m = await mounted({ files: [{ path: "src/a.txt" }, { path: "src/gone.txt", status: "deleted" }] });
    await rightClick(row("gone.txt"));
    expect(reasons()).toEqual(["This file is not in this commit.", null, null]);
    await key(menu()!, "Escape");
    await act(async () => row("gone.txt").focus());
    await key(row("gone.txt"), "t");
    expect(statusBar()).toContain("This file is not in this commit.");
    expect(m.sent("readTree")).toEqual([]);
  });

  test("a row path that is not valid UTF-8: all three state This path name is not supported.", async () => {
    await mounted({ files: [{ path: "src/a.txt" }, { path: "bad", bytes: [0x62, 0xff, 0x2e, 0x74] }] });
    await rightClick(row("b�.t"));
    expect(reasons()).toEqual(Array(3).fill("This path name is not supported."));
  });

  test("a row path that windowsPathspecRefusal refuses keeps T, F, and H available: the renderer has no host-OS fact", async () => {
    const m = await mounted({ files: [{ path: "src/a.txt" }, { path: "c:x.txt" }] });
    expect(windowsPathspecRefusal("c:x.txt")).toBe(true);
    await rightClick(row("c:x.txt"));
    expect(reasons()).toEqual([null, null, null]);
    await clickWith(item("Filter file in grid"));
    expect(searches(m).at(-1)).toEqual(["c:x.txt"]);
  });

  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `f${String(i).padStart(2, "0")}.txt` }));
  const markAll = async (first: string, last: string) => {
    await clickWith(row(first));
    await clickWith(row(last), { shiftKey: true });
    await rightClick(row(last));
  };

  test("33 distinct paths from 33 marked rows: F states the limit", async () => {
    await mounted({ files: many(33) });
    await markAll("f00.txt", "f32.txt");
    expect(reasonOf("Filter 33 files in grid")).toBe("A filter holds at most 32 paths.");
  });

  test("32 marked rows with one renamed row: a new old path gives 33 and refuses; an old path equal to another row path gives 32 and stays available", async () => {
    const renamedNew = [...many(31), { path: "f31.txt", status: "renamed" as const, oldPath: "elsewhere.txt" }];
    await mounted({ files: renamedNew });
    await markAll("f00.txt", "f31.txt");
    expect(reasonOf("Filter 32 files in grid")).toBe("A filter holds at most 32 paths.");
    for (const m of mounts.splice(0)) await m.unmount();
    await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    const renamedRepeat = [...many(31), { path: "f31.txt", status: "renamed" as const, oldPath: "f00.txt" }];
    const m = await mounted({ files: renamedRepeat });
    await markAll("f00.txt", "f31.txt");
    expect(reasonOf("Filter 32 files in grid")).toBeNull();
    await clickWith(item("Filter 32 files in grid"));
    expect(searches(m).at(-1)!.length).toBe(32);
  });
});

describe("the filter byte bounds (contract Δ3 `searchHistory` reason `length`; review T042 finding 2)", () => {
  test("5 marked rows with 3,997-byte paths (19,985 bytes in all): F states the byte limit and sends nothing", async () => {
    const LIMIT = "A filter holds at most 16,384 bytes of paths and 4,096 bytes per path.";
    const folder = "d".repeat(3990);
    const m = await mounted({ files: Array.from({ length: 5 }, (_, i) => ({ path: `${folder}/f${i}.txt` })) });
    await clickWith(row("f0.txt"));
    await clickWith(row("f4.txt"), { shiftKey: true });
    await rightClick(row("f4.txt"));
    expect(reasonOf("Filter 5 files in grid")).toBe(LIMIT);
    await key(menu()!, "Escape");
    await act(async () => row("f4.txt").focus());
    await key(row("f4.txt"), "f");
    expect(statusBar()).toContain(LIMIT);
    expect(m.sent("searchHistory")).toEqual([]);
  });

  test("one row with a 4,099-byte path: F states the byte limit and sends nothing", async () => {
    const LIMIT = "A filter holds at most 16,384 bytes of paths and 4,096 bytes per path.";
    const m = await mounted({ files: [{ path: "src/a.txt" }, { path: `${"d".repeat(4090)}/long.txt` }] });
    await rightClick(row("long.txt"));
    expect(reasonOf("Filter file in grid")).toBe(LIMIT);
    await key(menu()!, "Escape");
    await act(async () => row("long.txt").focus());
    await key(row("long.txt"), "f");
    expect(statusBar()).toContain(LIMIT);
    expect(m.sent("searchHistory")).toEqual([]);
  });
});

describe("folder and group rows in the extension order (spec FR-005, FR-032; review T042 finding 1)", () => {
  test("a folder in a group: a right click and Shift+F10 open the menu; T, F, and H take the folder path; H on a group row states its reason and sends nothing", async () => {
    localStorage.setItem("arbareto.history-order.v1", JSON.stringify({ key: "extension", layout: "tree" }));
    try {
      const m = await mounted({ files: [{ path: "src/a.ts" }, { path: "src/b.ts" }, { path: "docs/c.md" }] });
      await rightClick(row("src"));
      expect(reasons()).toEqual([null, null, null]);
      await key(menu()!, "Escape");
      await act(async () => row("src").focus());
      await key(row("src"), "F10", { shiftKey: true });
      expect(reasons()).toEqual([null, null, null]);
      await key(menu()!, "Escape");
      await act(async () => row("src").focus());
      await key(row("src"), "f");
      expect(searches(m).at(-1)).toEqual(["src"]);
      const sent = m.sent("searchHistory").length;
      await act(async () => row("ts").focus());
      await key(row("ts"), "h");
      expect(statusBar()).toContain("This row is a group, not a path.");
      expect(m.sent("searchHistory").length).toBe(sent);
      await act(async () => row("src").focus());
      await key(row("src"), "h");
      expect(searches(m).at(-1)).toEqual(["src"]);
      await act(async () => row("src").focus());
      await key(row("src"), "t");
      expect(m.sent("readTree").map((c) => c.args[1])).toEqual([{ viewId: expect.any(String), oid: HEAD, reveal: "src" }]);
    } finally {
      localStorage.removeItem("arbareto.history-order.v1");
    }
  });
});

describe("the items act as the keys do (spec FR-006, FR-017, FR-024)", () => {
  test("File history sets the row path plus the old path of a rename and moves the focus to the History list", async () => {
    const m = await mounted({ files: [{ path: "src/a.txt" }, { path: "src/login.ts", status: "renamed", oldPath: "src/auth.ts" }] });
    await rightClick(row("login.ts"));
    await clickWith(item("File history"));
    expect(searches(m).at(-1)).toEqual(["src/login.ts", "src/auth.ts"]);
    expect(document.activeElement?.closest("[data-history-list]")).not.toBeNull();
  });

  test("Filter file in grid keeps the focus on the row", async () => {
    const m = await mounted();
    await rightClick(row("a.txt"));
    await clickWith(item("Filter file in grid"));
    expect(searches(m).at(-1)).toEqual(["src/a.txt"]);
    expect(document.activeElement).toBe(row("a.txt"));
  });

  test("Show in File tree switches the tab and reveals the path", async () => {
    const m = await mounted();
    await rightClick(row("a.txt"));
    await clickWith(item("Show in File tree"));
    expect(m.sent("readTree").map((c) => c.args[1])).toEqual([{ viewId: expect.any(String), oid: HEAD, reveal: "src/a.txt" }]);
    expect(document.querySelector('[role="tablist"][aria-label="Files of the commit"] [role="tab"][aria-selected="true"]')?.textContent).toBe("File tree");
  });
});

// Feature 026 spec FR-001: the 014 File tree is a Ctrl+Shift+F scope. FR-003: the search scope is the selected commit.
describe("026 Ctrl+Shift+F in the File tree (026 spec FR-001, FR-003)", () => {
  async function shownTree() {
    const m = await mounted();
    await rightClick(row("a.txt"));
    await clickWith(item("Show in File tree"));
    const [root, src] = [fixtureId(0x6001), fixtureId(0x6002)];
    const tree = {
      treeId: fixtureId(0x4001),
      oid: HEAD,
      folders: [
        { folderId: root, pathBytes: "", entries: [{ record: 0, kind: "folder", nameBytes: b64("src") }], completeness: { state: "complete" } },
        { folderId: src, pathBytes: b64("src"), entries: [{ record: 0, kind: "file", nameBytes: b64("a.txt") }], completeness: { state: "complete" } },
      ],
      revealed: { folderId: src, record: 0 },
    };
    await m.answer(m.pending("readTree"), succeeded(ReadTreeResult.parse(tree)));
    return m;
  }
  async function findInFilesAt(m: Mounted, target: HTMLElement) {
    await act(async () => target.focus());
    await key(target, "F", { ctrlKey: true, shiftKey: true });
    expect(m.pending("searchFiles")?.args[1]).toEqual({ probeOnly: true });
    expect(document.querySelector('[data-slot="search-view"] h2')?.textContent).toBe(`Find in files: ${shortId(HEAD)}`);
  }

  test("Ctrl+Shift+F on a File tree row opens the search view for the selected commit", async () => {
    const m = await shownTree();
    await findInFilesAt(m, document.querySelector<HTMLElement>('[data-slot="file-tree"] [role="treeitem"]')!);
  });

  test("Ctrl+Shift+F in the File tree content opens the search view for the selected commit", async () => {
    const m = await shownTree();
    await m.answer(m.pending("readTreeFile"), succeeded(ReadTreeFileResult.parse({ commit: HEAD, pathBytes: b64("src/a.txt"), kind: "file", content: b64("x\n"), lines: 1 })));
    await findInFilesAt(m, document.querySelector<HTMLElement>('[data-slot="tree-content"]')!);
  });
});

describe("merge and root commit rows (spec FR-006, FR-017)", () => {
  test("a merge commit: H and F take the row path, as on a one-parent commit", async () => {
    const m = await mounted({ parents: ["2".repeat(40), "3".repeat(40)] });
    await act(async () => row("a.txt").focus());
    await key(row("a.txt"), "h");
    await act(async () => row("b.txt").focus());
    await key(row("b.txt"), "f");
    expect(searches(m)).toEqual([["src/a.txt"], ["src/b.txt"]]);
  });

  test("a root commit (empty-tree base): H and F take the row path", async () => {
    const m = await mounted({ parents: [], files: [{ path: "src/a.txt", status: "added" }, { path: "src/b.txt", status: "added" }] });
    await act(async () => row("a.txt").focus());
    await key(row("a.txt"), "h");
    await act(async () => row("b.txt").focus());
    await key(row("b.txt"), "f");
    expect(searches(m)).toEqual([["src/a.txt"], ["src/b.txt"]]);
  });
});

describe("Show all files in the View menu (spec FR-008, FR-033, plan.md D9 Clear)", () => {
  const SHOW_ALL = "Show all files";
  const chip = () => document.querySelector<HTMLElement>('[data-slot="path-chip"]');
  async function openView() {
    const trigger = [...document.querySelectorAll<HTMLElement>('[role="menubar"] [role="menuitem"]')].find((e) => e.textContent === "View")!;
    await act(async () => trigger.focus());
    await clickWith(trigger);
  }
  const viewItems = () => [...(menu()?.querySelectorAll<HTMLElement>(':is([role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"])') ?? [])];
  const viewItem = (label: string) => {
    const found = viewItems().filter((i) => i.textContent?.startsWith(label));
    if (found.length !== 1) throw new Error(`expected one View item "${label}", found ${found.length}`);
    return found[0]!;
  };
  async function filterA(m: Mounted) {
    await act(async () => row("a.txt").focus());
    await key(row("a.txt"), "f");
    expect(searches(m)).toEqual([["src/a.txt"]]);
    expect(chip()).not.toBeNull();
  }

  test("without a path filter: the item sits right below Current branch only, disabled, a plain item with Ctrl+Shift+H", async () => {
    await mounted();
    expect(chip()).toBeNull();
    await openView();
    const items = viewItems();
    const show = viewItem(SHOW_ALL);
    expect(items.indexOf(show)).toBe(items.indexOf(viewItem("Current branch only")) + 1);
    expect(show.getAttribute("aria-disabled")).toBe("true");
    expect(show.getAttribute("role")).toBe("menuitem");
    expect(show.hasAttribute("aria-checked")).toBe(false);
    expect(show.getAttribute("aria-keyshortcuts")).toBe("Control+Shift+H");
    expect(show.querySelector('[aria-hidden="true"]')?.textContent).toBe("Ctrl+Shift+H");
    expect(show.textContent).toBe(`${SHOW_ALL}Ctrl+Shift+H`);
  });

  test("with a path filter: the item is enabled, still unchecked; a click clears the filter and disables it again", async () => {
    const m = await mounted();
    await filterA(m);
    await openView();
    const show = viewItem(SHOW_ALL);
    expect(show.getAttribute("aria-disabled")).not.toBe("true");
    expect(show.hasAttribute("aria-checked")).toBe(false);
    await clickWith(show);
    expect(chip()).toBeNull();
    // A clear without message text ends the search; it starts no new path walk.
    expect(searches(m)).toEqual([["src/a.txt"]]);
    await openView();
    expect(viewItem(SHOW_ALL).getAttribute("aria-disabled")).toBe("true");
  });

  test("First parent only is an unchecked checkbox; a click opens the first-parent view and checks it, and the next click ends it (019 spec FR-040)", async () => {
    const m = await mounted();
    const views = () => m.sent("openHistory").map((c) => (c.args[1] as { firstParent?: boolean }).firstParent);
    const box = () => viewItem("First parent only");
    const before = views().length;
    await openView();
    expect(box().getAttribute("role")).toBe("menuitemcheckbox");
    expect(box().getAttribute("aria-checked")).toBe("false");
    await clickWith(box());
    expect(views().slice(before)).toEqual([true]);
    expect(box().getAttribute("aria-checked")).toBe("true");
    await clickWith(box());
    expect(views().slice(before)).toEqual([true, undefined]);
  });

  test("keyboard: Arrow Down from Current branch only reaches the item and Enter clears the filter", async () => {
    const m = await mounted();
    await filterA(m);
    await openView();
    const current = viewItem("Current branch only");
    await act(async () => current.focus());
    await key(current, "ArrowDown");
    const show = viewItem(SHOW_ALL);
    expect(document.activeElement).toBe(show);
    await key(show, "Enter");
    expect(chip()).toBeNull();
  });

  test("keyboard: Ctrl+Shift+H in the History view clears the filter; outside the History view it does nothing", async () => {
    const m = await mounted();
    await filterA(m);
    const outside = document.querySelector<HTMLElement>('[role="menubar"] [role="menuitem"]')!;
    expect(outside.closest('[data-view="history"]')).toBeNull();
    await act(async () => outside.focus());
    await key(outside, "H", { ctrlKey: true, shiftKey: true });
    expect(chip()).not.toBeNull();
    await act(async () => row("a.txt").focus());
    expect(row("a.txt").closest('[data-view="history"]')).not.toBeNull();
    await key(row("a.txt"), "H", { ctrlKey: true, shiftKey: true });
    expect(chip()).toBeNull();
  });
});
