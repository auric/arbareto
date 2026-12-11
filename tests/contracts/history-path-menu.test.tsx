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
const { mountHistory, row, key, clickWith, menu, statusBar, settle, HEAD } = await import("./history-revert-fake");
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
  test("T, F, and H close the 013 group 2 after Find file…, with their keys", async () => {
    await mounted();
    await rightClick(row("a.txt"));
    expect(groups()[1]).toEqual(["Show in Explorer", "Copy path(s)", "Blame", "Find file…", ...ITEMS]);
    expect(ITEMS.map((label) => item(label).getAttribute("aria-keyshortcuts"))).toEqual(["T", "F", "H"]);
    expect(reasons()).toEqual([null, null, null]);
  });

  test("with 2 marked rows, F reads Filter 2 files in grid", async () => {
    await mounted();
    await clickWith(row("a.txt"));
    await ctrlClick(row("b.txt"));
    await rightClick(row("b.txt"));
    expect(groups()[1]!.slice(4)).toEqual(["Show in File tree", "Filter 2 files in grid", "File history"]);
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
