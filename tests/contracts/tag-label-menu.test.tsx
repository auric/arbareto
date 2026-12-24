// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T010: the tag menu of a tag label in the History list (spec FR-001). `tag-menu.test.tsx` holds the items and texts of the menu itself.

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { answer, button, click, history, itemLabel, mountWorkbench, oid, press, refList, settle, succeeded, text, unmountAll } from "./sync-fake";
import { alertDialog, choiceReviewed, contextMenu, deletePlan, deleteReviewed, footer, openMenuItems, popover, remoteReviewed, reviews, sidebarRow, syncRefused, tagWorld } from "./tag-fake";

printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/HistoryList.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(unmountAll);

const CHANGED = "References changed. History still shows the references from when it opened.";
const TAG_ITEMS = ["Push tag…", "Delete tag…", "Delete tag on remote…", "Copy tag name"];

/** `tagWorld` with tag labels on row 0. `v1.0` is annotated, and `main` is also a branch name. Each read uses the newest `names`. */
function labelWorld(names = ["v1.0", "main"]) {
  const world = tagWorld();
  world.answers.readHistoryRows = (args) => {
    const response = history(world, "readHistoryRows", args) as { result: { rows?: { index: number; labels: unknown[] }[] } };
    for (const row of response.result.rows ?? []) if (row.index === 0) row.labels.push(...names.map((name) => ({ kind: "tag", name, invalidUtf8: false })));
    return response;
  };
  world.answers.readBranches = () => succeeded({ entries: [{ ref: "refs/heads/main", kind: "local", name: "main", invalidUtf8: false, oid: oid(1), upstream: null, tracking: null, heldBy: null, current: true, localName: null, upstreamPresent: null }] });
  const readRefs = world.answers.readRefs!;
  world.answers.readRefs = (args) => {
    const response = readRefs(args) as { result: ReturnType<typeof refList> };
    const v2 = response.result.refs.at(-1)!; // lightweight `v2.0`
    return { ...response, result: { ...response.result, refs: [...response.result.refs, { ...v2, name: "main" }] } };
  };
  return world;
}
const list = () => document.querySelector<HTMLElement>("[data-history-list]")!;
const row0 = () => list().querySelector<HTMLElement>(`[data-row-id="${oid(1)}"]`)!;
const chip = (kind: string, name: string) => [...row0().querySelectorAll<HTMLElement>(`.chip[data-kind="${kind}"]`)].find((c) => text(c.querySelector("[data-chip-name]")!) === name)!;
const menuName = () => document.querySelector('[data-slot="dropdown-menu-content"]')?.getAttribute("aria-label") ?? null;
const labels = () => openMenuItems().map(itemLabel);
const live = () => text(list().parentElement!.querySelector('p[role="status"]')!);
/** Base UI alone returns the focus to the control that had it before. These cases start on the filter field. */
const focusElsewhere = () => act(async () => document.querySelector<HTMLInputElement>('[data-section="historyList"] input')!.focus());
async function focusRow0() {
  await click(row0());
  await act(async () => list().focus());
}

describe("017 FR-001: the tag menu of a History tag label", () => {
  test("a right-click opens the tag menu of the sidebar on each tag label, the branch menu on a branch label of the same name, and the commit menu on the rest of the row", async () => {
    await mountWorkbench(workbench, labelWorld());
    for (const name of ["v1.0", "main"]) {
      await contextMenu(chip("tag", name));
      expect(menuName()).toBe(`Actions for tag ${name}`);
      expect(labels().slice(0, 4)).toEqual(TAG_ITEMS);
      await press(document.activeElement!, "Escape");
      await settle();
      expect(menuName()).toBeNull();
    }
    await contextMenu(chip("branch", "main"));
    expect(menuName()).toBe("Actions for main");
    expect(labels()).not.toContain("Push tag…");
    await press(document.activeElement!, "Escape");
    await settle();
    await contextMenu(row0());
    expect(menuName()).toBe(`Actions for commit ${oid(1).slice(0, 12)}`);
  });

  for (const [name, key, init] of [
    ["Shift+F10", "F10", { shiftKey: true }],
    ["the Menu key", "ContextMenu", {}],
  ] as const)
    test(`${name} opens the tag menu of the active label with the focus on its first item, and Escape gives the focus back to the list`, async () => {
      await mountWorkbench(workbench, labelWorld());
      await focusRow0();
      await press(list(), "ArrowRight");
      expect(live()).toContain("main, branch label 1 of 3.");
      await press(list(), "ArrowRight");
      expect(live()).toContain("v1.0, tag label 2 of 3.");
      await press(list(), key, init);
      await settle();
      expect(menuName()).toBe("Actions for tag v1.0");
      expect(document.activeElement === openMenuItems()[0]).toBe(true);
      await press(document.activeElement!, "Escape");
      await settle();
      expect(menuName()).toBeNull();
      expect(document.activeElement === list()).toBe(true);
    });

  test("Delete tag… reviews the full ref of the label, and Cancel closes the confirmation with the focus on the list", async () => {
    const double = await mountWorkbench(workbench, labelWorld());
    await contextMenu(chip("tag", "v1.0"));
    await click(openMenuItems()[1]!);
    expect(reviews(double, "reviewWorkbench")).toEqual([{ action: "delete-tag", ref: "refs/tags/v1.0" }]);
    await answer(double.pending("reviewWorkbench"), deleteReviewed(deletePlan(2)));
    await click(button("Cancel", alertDialog()!));
    expect(alertDialog()).toBeNull();
    await settle();
    expect(document.activeElement === list()).toBe(true);
    expect(double.count("runWorkbench")).toBe(0);
  });

  test("Del on the active tag label opens the delete confirmation of the sidebar, and Del elsewhere starts nothing", async () => {
    const double = await mountWorkbench(workbench, labelWorld());
    const idle = () => expect([reviews(double, "reviewWorkbench"), double.count("reviewSync"), menuName(), alertDialog()]).toEqual([[], 0, null, null]);
    await focusRow0();
    // The commit row, then the branch label.
    await press(list(), "Delete");
    idle();
    await press(list(), "ArrowRight");
    expect(live()).toContain("main, branch label");
    await press(list(), "Delete");
    idle();
    await press(list(), "ArrowRight");
    expect(live()).toContain("v1.0, tag label");
    // A modifier and the filter field keep their own meaning.
    await press(list(), "Delete", { shiftKey: true });
    const field = document.querySelector<HTMLInputElement>('[data-section="historyList"] input')!;
    await act(async () => field.focus());
    await press(field, "Delete");
    idle();
    await act(async () => list().focus());
    await press(list(), "Delete");
    expect(reviews(double, "reviewWorkbench")).toEqual([{ action: "delete-tag", ref: "refs/tags/v1.0" }]);
    await answer(double.pending("reviewWorkbench"), deleteReviewed(deletePlan(2)));
    expect(text(alertDialog()!)).toContain("Delete tag v1.0?");
  });

  test("Escape in the menu of a branch, remote-tracking, or tag label gives the focus back to the list", async () => {
    const world = labelWorld();
    world.remoteLabels = true;
    world.remotes = [{ name: "origin/main", objectId: oid(1) }];
    const base = { invalidUtf8: false, oid: oid(1), upstream: null, tracking: null, heldBy: null, upstreamPresent: null };
    world.answers.readBranches = () =>
      succeeded({ entries: [{ ...base, ref: "refs/heads/main", kind: "local", name: "main", current: true, localName: null }, { ...base, ref: "refs/remotes/origin/main", kind: "remote", name: "origin/main", current: false, localName: "main" }] });
    await mountWorkbench(workbench, world);
    await focusRow0();
    for (const name of ["Actions for main", "Actions for origin/main", "Actions for tag v1.0"]) {
      await press(list(), "ArrowRight");
      await press(list(), "F10", { shiftKey: true });
      await settle();
      expect(menuName()).toBe(name);
      await press(document.activeElement!, "Escape");
      await settle();
      expect(menuName()).toBeNull();
      expect({ name, list: document.activeElement === list() }).toEqual({ name, list: true });
    }
  });

  test("a tag that moved or left since History opened opens no menu, and the status bar states that the references changed", async () => {
    for (const commit of [oid(2), null]) {
      const world = labelWorld();
      const readRefs = world.answers.readRefs!;
      world.answers.readRefs = (args) => {
        const { result } = readRefs(args) as { result: { refs: { name: string }[] } };
        const refs = result.refs.flatMap((r) => (r.name !== "v1.0" ? [r] : commit === null ? [] : [{ ...r, peeledId: commit, commitId: commit }]));
        return succeeded({ ...result, refs });
      };
      const double = await mountWorkbench(workbench, world);
      await contextMenu(chip("tag", "v1.0"));
      expect(menuName()).toBeNull();
      expect(text(footer())).toContain(CHANGED);
      expect(double.count("reviewWorkbench")).toBe(0);
      // The other label of the row still works.
      await contextMenu(chip("tag", "main"));
      expect(menuName()).toBe("Actions for tag main");
      await unmountAll();
    }
  });

  test("a tag label inside the +n overflow opens its menu by key, and the +n chip keeps the commit menu", async () => {
    const rect = HTMLElement.prototype.getBoundingClientRect;
    const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      return this.classList.contains("chip-measure") ? ({ width: 100, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0 } as DOMRect) : rect.call(this);
    };
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 420 });
    try {
      await mountWorkbench(workbench, labelWorld());
      const plus = [...row0().querySelectorAll<HTMLElement>(".chip:not([data-kind])")].find((c) => text(c) === "+2")!;
      expect(chip("tag", "v1.0")).toBeUndefined();
      await contextMenu(plus);
      expect(menuName()).toBe(`Actions for commit ${oid(1).slice(0, 12)}`);
      await press(document.activeElement!, "Escape");
      await settle();
      await focusRow0();
      for (let i = 0; i < 3; i++) await press(list(), "ArrowRight");
      expect(plus.hasAttribute("data-label-active")).toBe(true);
      await press(list(), "F10", { shiftKey: true });
      expect(menuName()).toBe("Actions for tag main");
      expect(labels().slice(0, 4)).toEqual(TAG_ITEMS);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = rect;
      if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    }
  });

  test("Show only this tag's history keeps the focus on the list when the reload removes the label", async () => {
    const double = await mountWorkbench(workbench, labelWorld());
    const opened = double.count("openHistory");
    const label = chip("tag", "v1.0");
    await focusElsewhere();
    await contextMenu(label);
    await click(openMenuItems().find((i) => itemLabel(i) === "Show only this tag's history")!);
    expect(double.count("openHistory")).toBeGreaterThan(opened);
    expect(label.isConnected).toBe(false);
    expect(document.activeElement === list()).toBe(true);
  });

  test("after a refresh, the active label is the same tag, and a tag that left gives no active label, so Del starts nothing", async () => {
    const names = ["v1.0"];
    const double = await mountWorkbench(workbench, labelWorld(names));
    await focusRow0();
    await press(list(), "ArrowRight");
    await press(list(), "ArrowRight");
    expect(live()).toContain("v1.0, tag label 2 of 2.");
    const refresh = async (next: string[]) => {
      names.splice(0, names.length, ...next);
      const opened = double.count("openHistory");
      await press(list(), "F5");
      await settle();
      await settle();
      expect(double.count("openHistory")).toBeGreaterThan(opened);
      expect(next.every((name) => chip("tag", name) !== undefined)).toBe(true);
    };
    await refresh(["v0.9", "v1.0"]);
    expect(live()).toContain("v1.0, tag label 3 of 3.");
    await refresh(["v0.9"]);
    expect(live()).not.toContain("label");
    await press(list(), "Delete");
    expect(double.count("reviewWorkbench")).toBe(0);
    // Right starts at the first label again.
    await press(list(), "ArrowRight");
    expect(live()).toContain("main, branch label 1 of 2.");
  });

  for (const [label, operation] of [
    ["Push tag…", "reviewSync"],
    ["Delete tag…", "reviewWorkbench"],
    ["Delete tag on remote…", "reviewSync"],
  ] as const)
    test(`${label}: a refused review leaves the focus on the list, and on the row for a sidebar tag`, async () => {
      const double = await mountWorkbench(workbench, labelWorld());
      const ended: boolean[] = [];
      const row = await sidebarRow("v1.0");
      for (const [anchor, back] of [
        [chip("tag", "v1.0"), list()],
        [row, row],
      ] as const) {
        await focusElsewhere();
        await contextMenu(anchor);
        await click(openMenuItems().find((i) => itemLabel(i) === label)!);
        await answer(double.pending(operation), syncRefused("REPOSITORY_LOST"));
        expect([menuName(), alertDialog(), popover()]).toEqual([null, null, null]);
        ended.push(document.activeElement === back);
      }
      expect(ended).toEqual([true, true]);
    }, 30_000);

  for (const [label, operation, reviewedAnswers, confirm] of [
    ["Push tag…", "reviewSync", [choiceReviewed("push-tag", ["origin"], "origin"), remoteReviewed("push-tag", "origin")], "Push"],
    ["Delete tag…", "reviewWorkbench", [deleteReviewed(deletePlan(2))], "Delete tag"],
    ["Delete tag on remote…", "reviewSync", [choiceReviewed("delete-remote-tag", ["origin"], "origin"), remoteReviewed("delete-remote-tag", "origin")], "Delete on remote"],
  ] as const)
    test(`${label}: Escape, Cancel, and success give the focus back to the list`, async () => {
      const double = await mountWorkbench(workbench, labelWorld());
      const shown = () => alertDialog() ?? popover();
      const ended: Record<string, boolean> = {};
      for (const [way, close] of [
        ["escape", () => press(document.activeElement!, "Escape")],
        ["cancel", () => click(button("Cancel", shown()!))],
        ["success", () => click([...shown()!.querySelectorAll("button")].find((b) => text(b).startsWith(confirm))!)],
      ] as const) {
        await focusElsewhere();
        await contextMenu(chip("tag", "v1.0"));
        await click(openMenuItems().find((i) => itemLabel(i) === label)!);
        for (const response of reviewedAnswers) await answer(double.pending(operation), response);
        expect(shown()!.contains(document.activeElement)).toBe(true);
        await close();
        await settle();
        ended[way] = shown() === null && document.activeElement === list();
      }
      expect(double.count("runWorkbench") + double.count("sync")).toBe(1);
      expect(ended).toEqual({ escape: true, cancel: true, success: true });
    }, 30_000);
});
