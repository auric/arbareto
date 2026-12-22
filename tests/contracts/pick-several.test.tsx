// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { statusBar } from "./commit-fake";
import { A, B, C, groups, historyList, keyMenu, menu, menuName, menuWorld, option, pickPlan, popover, refused, reviewed, reviews, rightClick, selectRow, short, TOKEN, TOKEN_2 } from "./commit-menu-fake";
import { stubLayout } from "./history-fake";
import { UNCHECKED } from "../../src/frontend/sync/conflict-texts";
import { answer, button, click, itemLabel, menuItem, mountWorkbench, press, settle, succeeded, text, unmountAll } from "./sync-fake";

// Feature 017 T040 and T042. Spec FR-050 to FR-057. Plan D1, D7, D12 G40 to G46. Contract Δ3.

printOrigin("../../src/frontend/history/CommitActions.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/commit-texts.ts", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

const clipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, "clipboard");
let copied: string[] = [];
let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
beforeEach(() => {
  copied = [];
  Object.defineProperty(globalThis.navigator, "clipboard", { configurable: true, value: { writeText: (value: string) => (copied.push(value), Promise.resolve()) } });
});
afterAll(() => {
  restoreLayout();
  if (clipboard) Object.defineProperty(globalThis.navigator, "clipboard", clipboard);
  else delete (globalThis.navigator as { clipboard?: unknown }).clipboard;
});
afterEach(unmountAll);

const LINE = 'Add a "cherry picked from" line';
const PICK_2 = "Cherry-pick 2 commits…";
const reasonOf = (item: Element) => text(item.querySelector('[data-slot="menu-reason"]') ?? document.createElement("i"));
const checkbox = () => popover()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
const several = (fields: Record<string, unknown> = {}) => pickPlan({ commits: [C, B], parents: [], ...fields });

/** Selects rows B and C. The focus row is C. */
async function selectTwo(world = menuWorld()) {
  const double = await mountWorkbench(workbench, world);
  await selectRow(B);
  await press(historyList(), "ArrowDown", { shiftKey: true });
  await settle();
  return double;
}
async function openPick() {
  const double = await selectTwo();
  await press(historyList(), "F10", { shiftKey: true });
  await click(menuItem(PICK_2));
  return double;
}

describe("the menu of several selected commits (FR-051, FR-057)", () => {
  test("only Cherry-pick and Copy commit IDs act; every other item says Select one commit.", async () => {
    await selectTwo();
    await press(historyList(), "F10", { shiftKey: true });
    expect(menuName()).toBe("Actions for 2 commits");
    const items = [...menu()!.querySelectorAll('[role="menuitem"]')];
    const free = items.filter((i) => i.getAttribute("aria-disabled") !== "true").map(itemLabel);
    expect(free).toEqual([PICK_2, "Copy commit IDs"]);
    const rest = items.filter((i) => i.getAttribute("aria-disabled") === "true");
    expect(rest.length).toBeGreaterThan(5);
    expect([...new Set(rest.map(reasonOf))]).toEqual(["Select one commit."]);
    expect(rest.map(itemLabel)).toContain("Rebase current branch (main) interactively onto here…");
  });

  test("a right-click on a selected row keeps the selection, and Copy gives the full IDs in row order", async () => {
    await selectTwo();
    await rightClick(option(B));
    await click(menuItem("Copy commit IDs"));
    expect(copied).toEqual([`${B}\n${C}`]);
  });

  test("a right-click on another row gives the menu of that one commit", async () => {
    await selectTwo();
    await rightClick(option(A));
    expect(menuName()).toBe(`Actions for commit ${short(A)}`);
    expect(groups().flat()).toContain("Cherry-pick commit…");
  });

  test("a detached HEAD keeps its own reason on Cherry-pick, and Copy still acts", async () => {
    await selectTwo(menuWorld({ head: { state: "detached", oid: A } }));
    await press(historyList(), "F10", { shiftKey: true });
    expect(reasonOf(menuItem(PICK_2))).toBe("HEAD is detached. Switch to a branch first.");
    expect(menuItem("Copy commit IDs").getAttribute("aria-disabled")).not.toBe("true");
  });
});

describe("the path refusals of one commit (contract Δ3)", () => {
  for (const [item, name, kind] of [["Cherry-pick commit…", "Cherry-pick", "cherry-pick"], ["Revert commit…", "Revert", "revert"]] as const) {
    test(`${name} names no switch, no Discard, and no code`, async () => {
      const double = await mountWorkbench(workbench, menuWorld());
      for (const [reason, line] of [
        ["limit", "This commit is too large for the check of the review."],
        ["unreadable", `Arbareto cannot read a path that the ${kind} writes, so ${name} is unavailable.`],
        ["path", `A path that the ${kind} writes starts with a colon, so ${name} is unavailable.`],
      ] as const) {
        await keyMenu(B);
        await click(menuItem(item));
        await answer(double.pending("reviewWorkbench"), refused("WORKBENCH_UNAVAILABLE", { reason }));
        expect(text(popover()!.querySelector('[role="alert"]')!)).toBe(line);
        await click(button("Cancel", popover()!));
      }
    });
  }

  test("the parent list shows a control character of a subject", async () => {
    const double = await mountWorkbench(workbench, menuWorld());
    await keyMenu(B);
    await click(menuItem("Cherry-pick commit…"));
    await answer(double.pending("reviewWorkbench"), refused("WORKBENCH_UNAVAILABLE", { reason: "mainline-needed", parents: [{ oid: A, subject: "a\u202eb" }, { oid: C, subject: "c" }] }));
    expect(text(popover()!)).toContain(`Parent 1: ${short(A)} a\\u{202E}b`);
  });
});

describe("the cherry-pick of several commits (FR-052 to FR-055)", () => {
  test("a refresh with the menu open keeps the commits that the menu names", async () => {
    const world = menuWorld();
    const double = await selectTwo(world);
    await press(historyList(), "F10", { shiftKey: true });
    // A new commit moves each row down.
    const tip = "9".repeat(40);
    world.oids = [tip, ...world.oids];
    world.refsDigest = "e".repeat(64);
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "F5", code: "F5", bubbles: true, cancelable: true })));
    await settle();
    expect(menuName()).toBe("Actions for 2 commits");
    await click(menuItem(PICK_2));
    expect(reviews(double).at(-1)).toEqual({ action: "cherry-pick", commits: [C, B], mainline: null, recordOrigin: false });
  });

  // Control: drop `toReversed()` in CommitActions.tsx; the order test must fail.
  test("the review gets the oldest commit first, and shows the count, the order, and the branch; nothing runs before the confirmation", async () => {
    const double = await openPick();
    expect(reviews(double)).toEqual([{ action: "cherry-pick", commits: [C, B], mainline: null, recordOrigin: false }]);
    await answer(double.pending("reviewWorkbench"), reviewed("cherry-pick", several({ ignoredReplaced: 1200, laterUnchecked: true })));
    const p = popover()!;
    expect(text(p)).toContain("Cherry-pick 2 commits to main?");
    expect(text(p)).toContain(`Git applies the commits oldest first: ${short(C)}, ${short(B)}.`);
    expect(text(p)).toContain("Git replaces 1,200 ignored files with files of the picked commits.");
    expect(text(p)).toContain(UNCHECKED);
    expect(document.activeElement).toBe(button("Cancel", p));
    expect(double.count("runWorkbench")).toBe(0);
    await click(button("Cherry-pick", p));
    expect(double.pending("runWorkbench")!.args[1]).toEqual({ workbenchToken: TOKEN, start: true });
    await answer(double.pending("runWorkbench"), succeeded({ action: "cherry-pick", head: { state: "branch", target: "refs/heads/main", oid: B }, refs: [], operationState: "normal", unmerged: 0 }));
    expect(statusBar()).toContain("Cherry-picked 2 commits.");
  });

  test("a stop without a conflicted file names Skip commit, because Continue refuses an empty commit", async () => {
    const double = await openPick();
    await answer(double.pending("reviewWorkbench"), reviewed("cherry-pick", several()));
    await click(button("Cherry-pick", popover()!));
    await answer(double.pending("runWorkbench"), { requestId: "r", operationId: "o", state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", result: { action: "cherry-pick", head: { state: "branch", target: "refs/heads/main", oid: B }, refs: [], operationState: "cherry-picking", unmerged: 0, outputTail: "empty" } });
    expect(statusBar()).toContain("The cherry-pick stopped. Read the Git output, then select an action in the Notices band. If the commit makes no change, select Skip commit.");
  });

  test("the origin check box starts unchecked, and a change drops the token and reviews again", async () => {
    const double = await openPick();
    await answer(double.pending("reviewWorkbench"), reviewed("cherry-pick", several()));
    expect(text(checkbox().closest("label")!)).toBe(LINE);
    expect(checkbox().checked).toBe(false);
    await act(async () => checkbox().click());
    await settle();
    expect(reviews(double).at(-1)).toEqual({ action: "cherry-pick", commits: [C, B], mainline: null, recordOrigin: true });
    expect(button("Cherry-pick", popover()!).getAttribute("aria-disabled")).toBe("true");
    await answer(double.pending("reviewWorkbench"), reviewed("cherry-pick", several(), TOKEN_2));
    expect(checkbox().checked).toBe(true);
    await click(button("Cherry-pick", popover()!));
    expect(double.pending("runWorkbench")!.args[1]).toEqual({ workbenchToken: TOKEN_2, start: true });
  });

  test("a cherry-pick of one commit has the check box, and a revert has none", async () => {
    const double = await mountWorkbench(workbench, menuWorld());
    await keyMenu(B);
    await click(menuItem("Cherry-pick commit…"));
    await answer(double.pending("reviewWorkbench"), reviewed("cherry-pick", pickPlan({ ignoredReplaced: 1 })));
    expect(checkbox().checked).toBe(false);
    expect(text(popover()!)).toContain("Git replaces 1 ignored file with a file of the picked commit.");
    expect(text(popover()!)).not.toContain(UNCHECKED);
    await click(button("Cancel", popover()!));
    await keyMenu(B);
    await click(menuItem("Revert commit…"));
    await answer(double.pending("reviewWorkbench"), reviewed("revert-commit", pickPlan({ ignoredReplaced: 2 }, "revert-commit")));
    expect(checkbox()).toBeNull();
    expect(text(popover()!)).toContain("Git replaces 2 ignored files with files of the reverted commit.");
  });

  for (const [name, code, result, line] of [
    ["a merge commit", "WORKBENCH_UNAVAILABLE", { reason: "merge-in-selection" }, "A merge commit cannot be in a selection of several commits. Cherry-pick it alone."],
    ["a commit of the branch", "WORKBENCH_UNAVAILABLE", { reason: "already-on-branch", commit: C }, `${short(C)} is already on this branch.`],
    ["a wrong order", "INVALID_REQUEST", undefined, "A selected commit comes after its descendant. Select the commits again."],
    ["a review limit", "WORKBENCH_UNAVAILABLE", { reason: "limit" }, "These commits are too large for the check of the review. Select fewer commits."],
    ["an unreadable path", "WORKBENCH_UNAVAILABLE", { reason: "unreadable" }, "Arbareto cannot read a path that the cherry-pick writes, so Cherry-pick is unavailable."],
    ["a path with a colon", "WORKBENCH_UNAVAILABLE", { reason: "path" }, "A path that the cherry-pick writes starts with a colon, so Cherry-pick is unavailable."],
    ["local changes", "WORKBENCH_UNAVAILABLE", { reason: "dirty-tree" }, "Commit or stash your changes first. Git cherry-picks only onto a clean working tree."],
    ["untracked files", "UNTRACKED_IN_WAY", { reason: "untracked-in-way", paths: ["a\u202eb.txt"], more: 1 }, "Git would overwrite these untracked files: a\\u{202E}b.txt, and 1 more. Move or delete them first."],
  ] as const) {
    test(`${name} refuses with its text and offers only Cancel`, async () => {
      const double = await openPick();
      const response = refused(code, result as Record<string, unknown>);
      if (result === undefined) delete (response as { result?: unknown }).result;
      await answer(double.pending("reviewWorkbench"), response);
      expect(text(popover()!.querySelector('[role="alert"]')!)).toBe(line);
      expect([...popover()!.querySelectorAll("button")].map((b) => text(b))).toEqual(["Cancel"]);
      expect(double.count("runWorkbench")).toBe(0);
    });
  }
});
