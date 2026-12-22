// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { button, buttons, click, createWorld, menuItem, mountWorkbench, press, settle, text, unmountAll } from "./sync-fake";

// UX19: Help > Keyboard shortcuts, a dialog like About.
printOrigin("../../src/frontend/about/ShortcutsDialog.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");
// The dialog is a lazy chunk. Its load must not count against a case.
await import("../../src/frontend/about/ShortcutsDialog");
const { SHORTCUT_GROUPS } = await import("../../src/frontend/keyboard/shortcut-list");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(unmountAll);

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const help = () => [...document.querySelectorAll<HTMLElement>('[role="menubar"] [role="menuitem"]')].find((e) => text(e) === "Help")!;
const labelOf = (element: Element) => text(document.getElementById(element.getAttribute("aria-labelledby")!)!);
async function open(props: Parameters<typeof mountWorkbench>[3] = {}) {
  const double = await mountWorkbench(workbench, createWorld(), undefined, props);
  await click(help());
  await click(menuItem("Keyboard shortcuts"));
  // The dialog loads lazily and takes the focus one frame after its mount.
  for (let i = 0; i < 40 && dialog()?.contains(document.activeElement) !== true; i++) await settle();
  return { double, d: dialog()! };
}

describe("Keyboard shortcuts dialog", () => {
  test("it has a name, and one scroll region with the first focus", async () => {
    const { d } = await open();
    expect(labelOf(d)).toBe("Keyboard shortcuts");
    const region = d.querySelector<HTMLElement>('[role="region"]')!;
    expect(region.tabIndex).toBe(0);
    expect(document.activeElement).toBe(region);
  });

  test("each group is a named table with one row header per row", async () => {
    const { d } = await open();
    const tables = [...d.querySelectorAll("table")];
    expect(tables.map(labelOf)).toEqual(["S and R depend on the place", ...SHORTCUT_GROUPS.map((g) => g.title)]);
    for (const row of d.querySelectorAll("tbody tr")) expect(row.querySelectorAll('th[scope="row"]')).toHaveLength(1);
    const cells = [...d.querySelectorAll("tbody tr")].map((r) => [...r.children].map((c) => text(c)));
    expect(cells).toContainEqual(["Commit: diff", "Stage lines or hunk", "Revert lines or hunk"]);
    expect(cells).toContainEqual(["U", "Unstage the selected lines or hunk"]);
    expect(cells).toContainEqual(["Ctrl+Shift+Enter", "Commit and push, from the message field"]);
    expect(cells).toContainEqual(["F6, Shift+F6", "Go to the next or the previous part of the window"]);
  });

  test("it opens without a repository and without the environment facts", async () => {
    const { double, d } = await open({ environment: null, restored: Promise.resolve({ requestId: null, state: "canceled" }) } as never);
    expect(document.querySelector('footer [role="status"]')?.textContent).toBe("No repository open");
    expect(double.calls.filter((c) => c.operation === "readWorkspace")).toHaveLength(0);
    expect(labelOf(d)).toBe("Keyboard shortcuts");
  });

  test("a window key does not act while it is open", async () => {
    const { double } = await open();
    const before = double.calls.length;
    await press(document.activeElement!, "F5");
    await press(document.activeElement!, "o", { ctrlKey: true });
    const focused = document.activeElement;
    await press(focused!, "F10");
    expect(document.activeElement).toBe(focused);
    expect(double.calls.slice(before).map((c) => c.operation)).toEqual([]);
    await press(document.activeElement!, "Escape");
    await press(document.body, "F5");
    expect(double.calls.length).toBeGreaterThan(before);
  });

  for (const close of ["Escape", "the Close button"] as const) {
    test(`${close} closes it, and the focus returns to the Help menu button`, async () => {
      const { d } = await open();
      if (close === "Escape") await press(document.activeElement!, "Escape");
      else await click(button("Close", d));
      await settle();
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(help());
    });
  }
});
