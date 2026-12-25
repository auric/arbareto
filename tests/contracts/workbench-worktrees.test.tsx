// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { answer, button, click, createWorld, hoverTooltip, itemLabel, keyboardFocus, mountWorkbench, oid, press, REGISTRATION, settle, sizeSwitcherList, snapshot, succeeded, text, tooltipText, unmountAll, type World } from "./sync-fake";
import { fixtureId } from "./bridge-contract";

// tasks.md T064 (feature 004, WP21). Story US5. Spec FR-049 to FR-057. Plan D10, D15. Data-model §8. Contract Δ3, Δ9.

printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/worktrees/WorktreeActions.tsx", import.meta.dir);
printOrigin("../../src/frontend/worktrees/texts.ts", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(async () => unmountAll());

const TOKEN = fixtureId(0x600);
type Entry = Record<string, unknown>;
// Data-model §8 records in Git's order. Only the first is main.
const wt = (path: string, fields: Entry = {}): Entry => ({ path, invalidUtf8: false, head: oid(1), branch: null, bare: false, detached: false, headUnresolved: false, locked: null, prunable: null, main: false, current: false, ...fields });
const MAIN = wt("C:/repo", { branch: "refs/heads/main", main: true });
const SIGNUP = wt("C:/wt/repo-signup", { branch: "refs/heads/signup", current: true });
const HOTFIX = wt("C:/wt/repo-hotfix", { branch: "refs/heads/fix/crash", head: oid(4) });
const LOCKED = wt("C:/wt/repo-locked", { branch: "refs/heads/locked", locked: { reason: "on a USB disk" } });
const GONE = wt("C:/wt/repo-gone", { head: oid(5), detached: true, prunable: { reason: "gitdir file points to non-existent location" } });
const ALL = [MAIN, SIGNUP, HOTFIX, LOCKED, GONE];

// Data-model §1 entries for the existing-branch list of Add worktree.
const local = (name: string, fields: Entry = {}): Entry => ({ ref: `refs/heads/${name}`, kind: "local", name, invalidUtf8: false, oid: oid(4), upstream: null, tracking: null, heldBy: null, current: false, localName: null, ...fields });
const BRANCHES = [local("@"), local("fix/crash", { heldBy: "C:/wt/repo-hotfix" }), local("login"), local("main", { heldBy: "C:/repo" }), local("signup", { current: true })];

type Plan = Record<string, unknown>;
const removePlan = (fields: Plan = {}): Plan => ({ worktree: "C:/wt/repo-hotfix", branch: "refs/heads/fix/crash", head: oid(4), tracked: 0, untracked: 0, force: false, deleteBranch: null, submodules: false, ...fields });
const reviewed = (action: string, plan: Plan) => succeeded({ action, plan, workbenchToken: TOKEN });
const refused = (code: string, result: Record<string, unknown> = {}) => ({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "failed", code, repositoryGeneration: 1, result });
const NOT_NOW = { requestId: fixtureId(0x602), state: "canceled" };
const APPROVED = { trustId: fixtureId(0x601), persistence: "stored", saveFailed: false };
const CLASSES = { reads: false, commit: false, sync: false, workbench: true, mergetool: false };
const NONE = { names: [], more: 0 };
// Contract §3 `readTrust`, data-model §10.
const trustReport = (state: string) => ({ generation: 1, state, persistence: "stored", ...(state === "approved" ? { trustId: fixtureId(0x601) } : {}), approvalRequired: CLASSES, entries: [], hooks: [], programs: { hooks: NONE, filters: NONE, monitors: NONE, mergeDrivers: NONE, mergeTools: NONE, signing: NONE, other: NONE, connection: NONE } });
const worktreeRun = (action: string) => succeeded({ action, head: { state: "branch", target: "refs/heads/signup", oid: oid(1) }, refs: [] });

function worktreeWorld(entries: Entry[] = ALL, review: (payload: Record<string, unknown>) => unknown = () => reviewed("worktree-remove", removePlan()), fields: Partial<World> = {}): World {
  const world = createWorld({ head: { state: "branch", target: "refs/heads/signup", oid: oid(1) }, ...fields });
  world.answers.readWorktrees = () => succeeded({ entries });
  world.answers.readBranches = () => succeeded({ entries: BRANCHES });
  world.answers.reviewWorkbench = (args) => review(args[1] as Record<string, unknown>);
  world.answers.runWorkbench = () => worktreeRun("worktree-remove");
  // Plan D12 "Ask": the shell task dialog ends Not now unless a test approves.
  world.answers.approveTrust = () => NOT_NOW;
  return world;
}

type Double = Awaited<ReturnType<typeof mountWorkbench>>;
const worktreeButton = () => document.querySelector<HTMLElement>('header [data-slot="worktree-button"]');
const options = () => [...document.querySelectorAll<HTMLElement>('[role="listbox"][aria-label="Worktrees"] [role="option"]')];
const filterField = () => document.querySelector<HTMLInputElement>('input[aria-label="Filter worktrees"]')!;
const reviews = (double: Double) => double.calls.filter((c) => c.operation === "reviewWorkbench").map((c) => c.args[1] as Record<string, unknown>);
const opened = (double: Double) => double.calls.filter((c) => c.operation === "openWorktree").map((c) => c.args[0] as Record<string, unknown>);
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const groupRows = () => [...document.querySelectorAll<HTMLElement>('[data-slot="worktrees-group"] [role="option"]')];
const addPanel = () => [...document.querySelectorAll<HTMLElement>("section")].find((s) => s.querySelector("h2")?.textContent === "Add worktree") ?? null;
const checkbox = (label: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((c) => text(c.closest("label") ?? c).startsWith(label)) ?? null;
const radio = (label: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) => text(r.closest("label") ?? r).startsWith(label)) ?? null;
const folderField = (panel: HTMLElement) => document.getElementById([...panel.querySelectorAll("label")].find((l) => text(l) === "Folder")!.htmlFor) as HTMLInputElement;
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-content"] [role="menuitem"]')];
const menuItem = (label: string) => menuItems().find((i) => itemLabel(i) === label) ?? null;
const reasonOf = (item: HTMLElement) => text(item.querySelector('[data-slot="menu-reason"]') ?? document.createElement("span"));

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
async function check(input: HTMLInputElement) {
  await click(input);
}
async function openList() {
  await click(worktreeButton()!);
}
async function contextMenu(element: Element) {
  await act(async () => void element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  await settle();
}
async function doubleClick(element: Element) {
  await act(async () => void element.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true })));
  await settle();
}
/** The sidebar row whose accessible name starts with `name`. The constrained profile shows the references first. */
async function groupRow(name: string): Promise<HTMLElement> {
  const toggle = document.querySelector<HTMLElement>('button[aria-label="Show references"]');
  if (toggle !== null && toggle.getAttribute("aria-expanded") !== "true") await click(toggle);
  const found = groupRows().filter((r) => (r.getAttribute("aria-label") ?? "").startsWith(`${name},`));
  if (found.length !== 1) throw new Error(`expected one Worktrees row "${name}", found ${found.length}`);
  return found[0]!;
}
async function rowMenu(name: string) {
  const row = await groupRow(name);
  // The press of a right-click moves the focus to the list, and happy-dom sends no press.
  await act(async () => row.closest<HTMLElement>('[role="listbox"]')!.focus());
  await contextMenu(row);
}

describe("worktree button and list (FR-049)", () => {
  test("the button shows the current worktree folder name and the worktree count", async () => {
    await mountWorkbench(workbench, worktreeWorld());
    const b = worktreeButton();
    expect(b).not.toBeNull();
    expect(text(b!)).toContain("repo-signup");
    expect(text(b!)).toContain("5");
    expect(b!.getAttribute("aria-label")).toBe("repo-signup, 5 worktrees");
  });

  test("the list gives the filter the first focus and shows each record with its branch, states, and marks", async () => {
    await mountWorkbench(workbench, worktreeWorld());
    await openList();
    expect(document.activeElement).toBe(filterField());
    const rows = options();
    // Five records, then Add worktree… and Prune missing worktrees.
    expect(rows).toHaveLength(7);
    expect(text(rows[0]!)).toContain("repo");
    expect(text(rows[0]!)).toContain("C:/repo");
    expect(text(rows[0]!)).toContain("Main worktree");
    expect(text(rows[1]!)).toContain("signup");
    expect(text(rows[1]!)).toContain("Current");
    expect(text(rows[2]!)).toContain("fix/crash");
    expect(text(rows[3]!)).toContain("Locked: on a USB disk");
    expect(text(rows[4]!)).toContain(`Detached at ${oid(5).slice(0, 12)}`);
    expect(text(rows[4]!)).toContain("Folder missing");
    expect(rows[1]!.getAttribute("aria-label")).toBe("repo-signup, signup, C:/wt/repo-signup, Current");
    expect(itemLabel(rows[5]!)).toBe("Add worktree…");
    expect(itemLabel(rows[6]!)).toStartWith("Prune missing worktrees");
  });

  test("a record whose HEAD Git cannot resolve shows HEAD unknown, never Detached at", async () => {
    const unresolved = wt("C:/wt/repo-long", { head: null, headUnresolved: true });
    await mountWorkbench(workbench, worktreeWorld([MAIN, SIGNUP, unresolved]));
    await openList();
    const row = options()[2]!;
    expect(text(row)).toContain("HEAD unknown");
    expect(text(row)).not.toContain("Detached at");
    expect(row.getAttribute("aria-label")).toBe("repo-long, HEAD unknown, C:/wt/repo-long");
  });

  test("the filter is a literal substring match without regard to case, and Enter opens the first match", async () => {
    const double = await mountWorkbench(workbench, worktreeWorld());
    await openList();
    await type(filterField(), "HOTFIX");
    expect(options().map((o) => o.getAttribute("aria-label")).slice(0, 1)).toEqual(["repo-hotfix, fix/crash, C:/wt/repo-hotfix"]);
    expect(options()).toHaveLength(3);
    await press(filterField(), "Enter");
    expect(opened(double)).toEqual([{ repositoryId: fixtureId(1), path: "C:/wt/repo-hotfix" }]);
  });

  test("a filter without a match states it, and the actions stay", async () => {
    await mountWorkbench(workbench, worktreeWorld());
    await openList();
    await type(filterField(), "x.y");
    expect(text(document.body)).toContain("No worktree matches the filter.");
    expect(options()).toHaveLength(2);
  });

  test("the no-match text shows in the list area before the actions, and Add and Prune show their icons (T110, the Worktrees board)", async () => {
    await mountWorkbench(workbench, worktreeWorld());
    await openList();
    await type(filterField(), "x.y");
    const note = [...document.querySelectorAll("p")].find((p) => text(p) === "No worktree matches the filter.")!;
    expect(note.compareDocumentPosition(options()[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const o of options()) expect(o.querySelector("svg")).not.toBeNull();
  });

  test("each record shows two lines, the folder and the branch, then the path, and its tooltip gives the full option name (T110, plan D15 Rows)", async () => {
    await mountWorkbench(workbench, worktreeWorld());
    await openList();
    const rows = options();
    for (const [index, entry] of ALL.entries()) {
      const lines = rows[index]!.querySelector<HTMLElement>('[data-slot="worktree-lines"]')!;
      expect(rows[index]!.querySelector("[title]")).toBeNull();
      if (index === 0) expect(await hoverTooltip(lines.parentElement!)).toEqual([rows[index]!.getAttribute("aria-label")!]);
      expect(lines.children).toHaveLength(2);
      expect(text(lines.children[1]!)).toBe(entry.path as string);
      // The compact row (26) and one more line (18), as the density table gives them.
      expect(rows[index]!.style.height).toBe("44px");
    }
    expect(rows[5]!.style.height).toBe("");
  });

  test('in a list row, the folder name and the branch get their width first, and the marks shrink first but each keeps "…" (T116, T118, plan D15 Rows)', async () => {
    await mountWorkbench(workbench, worktreeWorld());
    await openList();
    const row = options()[3]!;
    const lines = row.querySelector<HTMLElement>('[data-slot="worktree-lines"]')!;
    // The lines get their first-line width before the marks and never pass the row. The path line adds no width.
    // T118: the marks column keeps its minimum, so each cut mark keeps its first character and "…".
    expect(lines.parentElement!.className.split(/\s+/)).toEqual(expect.arrayContaining(["grid", "grid-cols-[minmax(0,max-content)_minmax(min-content,1fr)]"]));
    expect(lines.children[1]!.className.split(/\s+/)).toEqual(expect.arrayContaining(["w-0", "min-w-full", "truncate"]));
    // The path line spans both columns, so it takes the full row width below the marks.
    expect(lines.className).toBe("contents");
    expect(lines.children[1]!.className.split(/\s+/)).toEqual(expect.arrayContaining(["col-span-2", "row-start-2"]));
    for (const part of lines.children[0]!.querySelectorAll("span")) expect(part.className).not.toContain("shrink-[");
    const chip = row.querySelector<HTMLElement>(".chip")!;
    const marks = chip.parentElement!;
    expect(lines.compareDocumentPosition(marks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(marks.className.split(/\s+/)).not.toContain("min-w-0");
    expect(chip.className.split(/\s+/)).toEqual(expect.arrayContaining(["grid", "grid-cols-[minmax(auto,max-content)]"]));
    const [shown, floor] = [...chip.children] as HTMLElement[];
    expect([text(shown!), shown!.className.split(/\s+/).includes("truncate")]).toEqual(["Locked: on a USB disk", true]);
    expect([text(floor!), floor!.getAttribute("aria-hidden"), floor!.className.split(/\s+/).includes("invisible")]).toEqual(["L…", "true", true]);
    expect(row.querySelector("[title]")).toBeNull();
    expect(await hoverTooltip(lines.parentElement!)).toEqual([row.getAttribute("aria-label")!]);
    expect(row.getAttribute("aria-label")).toContain("Locked: on a USB disk");
  });

  test("a pick of the current worktree opens nothing", async () => {
    const double = await mountWorkbench(workbench, worktreeWorld());
    await openList();
    await type(filterField(), "signup");
    await press(filterField(), "Enter");
    expect(opened(double)).toHaveLength(0);
  });

  test("a failed read shows its code and no worktree", async () => {
    const world = worktreeWorld();
    world.answers.readWorktrees = () => refused("UNSUPPORTED_REPOSITORY");
    await mountWorkbench(workbench, world);
    await openList();
    expect(text(document.body)).toContain("Arbareto cannot read the worktrees: UNSUPPORTED_REPOSITORY.");
    expect(options()).toHaveLength(0);
  });

  test("a succeeded read without entries shows the unknown-form text, not its state", async () => {
    const world = worktreeWorld();
    world.answers.readWorktrees = () => succeeded({});
    await mountWorkbench(workbench, world);
    await openList();
    expect(text(document.body)).toContain("Worktree list did not complete: the result has an unknown form.");
    expect(text(document.body)).not.toContain("succeeded");
    expect(options()).toHaveLength(0);
  });

  test("Delete on the active record removes it only with the caret at the end of the filter, and the main worktree states why not", async () => {
    const double = await mountWorkbench(workbench, worktreeWorld());
    await openList();
    await press(filterField(), "Delete");
    expect(text(document.body)).toContain("You cannot remove the main worktree.");
    expect(reviews(double)).toHaveLength(0);
    await press(filterField(), "ArrowDown");
    await press(filterField(), "ArrowDown");
    await press(filterField(), "Delete");
    expect(reviews(double)).toEqual([{ action: "worktree-remove", worktree: "C:/wt/repo-hotfix", force: false, deleteBranch: false }]);
  });
});

describe("sidebar Worktrees group (FR-050, FR-051)", () => {
  test("it lists the same worktrees, and a double-click opens one that is not current", async () => {
    const double = await mountWorkbench(workbench, worktreeWorld());
    const row = await groupRow("repo-hotfix");
    expect(groupRows()).toHaveLength(5);
    await doubleClick(row);
    expect(opened(double)).toEqual([{ repositoryId: fixtureId(1), path: "C:/wt/repo-hotfix" }]);
    await doubleClick(await groupRow("repo-signup"));
    expect(opened(double)).toHaveLength(1);
  });

  test("the group header writes the count with a thousands separator, as the worktree button does", async () => {
    const many = Array.from({ length: 1000 }, (_, i) => (i === 0 ? MAIN : wt(`C:/wt/repo-${String(i).padStart(4, "0")}`, { branch: `refs/heads/b${i}`, current: i === 1 })));
    await mountWorkbench(workbench, worktreeWorld(many));
    await groupRow("repo");
    const header = document.querySelector<HTMLElement>('[data-slot="worktrees-group"] > button[aria-expanded]')!;
    expect(text(header.querySelector(".num")!)).toBe("1,000");
  });

  test("an Open that ends UNKNOWN_TARGET shows the D15 worktree text, not the raw code", async () => {
    const world = worktreeWorld();
    world.answers.openWorktree = () => refused("UNKNOWN_TARGET");
    const double = await mountWorkbench(workbench, world);
    await doubleClick(await groupRow("repo-hotfix"));
    expect(opened(double)).toHaveLength(1);
    expect(text(document.body)).toContain("Arbareto cannot match this worktree with a fresh worktree list.");
    expect(text(document.body)).not.toContain("UNKNOWN_TARGET");
  });

  test("each row shows one line with the folder name and the marks, and a long mark shrinks inside the sidebar (T110, plan D15 Rows)", async () => {
    await mountWorkbench(workbench, worktreeWorld());
    const row = await groupRow("repo-locked");
    expect(text(row)).toContain("repo-locked");
    expect(text(row)).toContain("Locked: on a USB disk");
    expect(text(row)).not.toContain("C:/wt/repo-locked");
    for (const part of row.querySelectorAll(":scope > span")) expect(part.classList.contains("shrink-0") && part.textContent !== "").toBe(false);
    expect(row.querySelector(".chip > .truncate")).not.toBeNull();
  });

  test("each row has the tooltip with its full accessible name, so a cut branch text stays readable", async () => {
    await mountWorkbench(workbench, worktreeWorld());
    const row = await groupRow("repo");
    expect(row.getAttribute("data-slot")).toBe("tooltip-trigger");
    // Base UI opens a tooltip on mouse enter after its 600 ms open delay (TooltipTrigger OPEN_DELAY).
    await act(async () => {
      row.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
      row.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      row.dispatchEvent(new MouseEvent("mouseenter"));
      row.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    });
    await act(async () => void (await new Promise((done) => setTimeout(done, 700))));
    await settle();
    expect(tooltipText()).toBe(row.getAttribute("aria-label"));
    expect(tooltipText()).toBe("repo, main, C:/repo, Main worktree");
  });

  test("the group is one Tab stop, and Enter opens the active row", async () => {
    const double = await mountWorkbench(workbench, worktreeWorld());
    await groupRow("repo");
    const list = document.querySelector<HTMLElement>('[data-slot="worktrees-group"] [role="listbox"]')!;
    expect(list.tabIndex).toBe(0);
    expect(groupRows().every((r) => r.tabIndex === -1 || !r.hasAttribute("tabindex"))).toBe(true);
    list.focus();
    await press(list, "ArrowDown");
    await press(list, "ArrowDown");
    await press(list, "Enter");
    expect(opened(double)).toEqual([{ repositoryId: fixtureId(1), path: "C:/wt/repo-hotfix" }]);
  });

  for (const [name, init] of [
    ["Shift+F10", { key: "F10", shiftKey: true }],
    ["the Menu key", { key: "ContextMenu" }],
  ] as const)
    test(`${name} on the active row moves the focus to the first menu item, so the focus outline shows (D16)`, async () => {
      await mountWorkbench(workbench, worktreeWorld());
      await groupRow("repo");
      const list = document.querySelector<HTMLElement>('[data-slot="worktrees-group"] [role="listbox"]')!;
      await act(async () => list.focus());
      await press(list, init.key, init);
      expect(menuItems().length).toBeGreaterThan(0);
      expect(document.activeElement).toBe(menuItems()[0]!);
    });
});

describe("the draft of each worktree across Open (FR-051, 001 FR-034, T104)", () => {
  test("a draft in worktree A survives Open of worktree B and Open of A again through the 001 registration flow", async () => {
    // Each Open answers with the registration of that worktree. The current worktree follows the last Open.
    const keys: Record<string, string> = { "C:/wt/repo-signup": REGISTRATION.worktreeKey, "C:/wt/repo-hotfix": "b".repeat(64) };
    let current = "C:/wt/repo-signup";
    const world = worktreeWorld();
    world.answers.readWorktrees = () => succeeded({ entries: ALL.map((e) => ({ ...e, current: e.path === current })) });
    world.answers.openWorktree = (args) => {
      current = (args[0] as { path: string }).path;
      return succeeded({ ...REGISTRATION, worktreeKey: keys[current]! });
    };
    const double = await mountWorkbench(workbench, world);
    const views = () => document.querySelector<HTMLElement>('header nav[aria-label="Views"]')!;
    const message = async () => {
      if (document.querySelector('section[aria-label="Commit view"]') === null) await click(button("Commit", views()));
      return document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Commit message"]')!;
    };
    const write = async (field: HTMLTextAreaElement, value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await settle();
    };
    const openFromList = async (name: string) => {
      await openList();
      await click(options().find((o) => (o.getAttribute("aria-label") ?? "").startsWith(`${name},`))!);
    };
    await write(await message(), "Fix the login form");
    await openFromList("repo-hotfix");
    expect(opened(double).at(-1)).toEqual({ repositoryId: fixtureId(1), path: "C:/wt/repo-hotfix" });
    expect((await message()).value).toBe("");
    await write(await message(), "Hotfix draft");
    await openFromList("repo-signup");
    expect(opened(double).at(-1)).toEqual({ repositoryId: fixtureId(1), path: "C:/wt/repo-signup" });
    expect((await message()).value).toBe("Fix the login form");
    await openFromList("repo-hotfix");
    expect((await message()).value).toBe("Hotfix draft");
  });
});

describe("virtual worktree list (FR-086, SC-007, T100)", () => {
  test("more than 200 worktrees create only the options near the view, the arrow keys reach the last option, and each option states its position and set size", async () => {
    const restore = sizeSwitcherList(300);
    try {
      const many = Array.from({ length: 250 }, (_, i) => (i === 0 ? MAIN : wt(`C:/wt/repo-${String(i).padStart(3, "0")}`, { branch: `refs/heads/b${i}`, current: i === 1 })));
      await mountWorkbench(workbench, worktreeWorld(many));
      await openList();
      const shown = () => [...document.querySelectorAll<HTMLElement>('[data-slot="popover-content"] [role="listbox"] [role="option"]')];
      const bounded = () => expect(shown().length).toBeLessThan(60);
      bounded();
      const field = filterField();
      const active = () => document.getElementById(field.getAttribute("aria-activedescendant") ?? "");
      const place = (o: Element | null) => [o?.getAttribute("aria-label")?.split(",")[0], o?.getAttribute("aria-posinset"), o?.getAttribute("aria-setsize")];
      // 250 records, Add worktree…, and Prune missing worktrees make 252 options in one set.
      expect(place(active())).toEqual(["repo", "1", "252"]);
      for (let i = 0; i < 251; i++) await act(async () => void field.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })));
      await settle();
      expect(active()?.getAttribute("aria-posinset")).toBe("252");
      expect(active()?.getAttribute("aria-setsize")).toBe("252");
      expect(active()?.textContent).toContain("Prune");
      bounded();
      await press(field, "ArrowUp");
      await press(field, "ArrowUp");
      expect(place(active())).toEqual(["repo-249", "250", "252"]);
      bounded();
    } finally {
      restore();
    }
    // The case presses 251 keys over 252 options in happy-dom and takes 2 to 5 s in parallel runs, near the 5 s Bun default.
  }, 30_000);
});

describe("Remove (FR-054 to FR-056)", () => {
  test("Remove is unavailable with its reason for the main, the current, a locked, and a prunable worktree", async () => {
    const double = await mountWorkbench(workbench, worktreeWorld());
    const cases: [string, string][] = [
      ["repo", "You cannot remove the main worktree."],
      ["repo-signup", "You cannot remove the open worktree. Open another worktree first."],
      ["repo-locked", "The worktree is locked. Git removes a locked worktree only after git worktree unlock."],
      ["repo-gone", "The worktree folder is missing. Use Prune to remove its record."],
    ];
    for (const [name, reason] of cases) {
      await rowMenu(name);
      const item = menuItem("Remove worktree…");
      expect(item).not.toBeNull();
      expect(reasonOf(item!)).toBe(reason);
      expect(item!.getAttribute("aria-keyshortcuts")).toBe("Delete");
      await click(item!);
      await press(document.activeElement ?? document.body, "Escape");
    }
    expect(reviews(double)).toHaveLength(0);
  });

  test("the confirmation names the folder, gives Cancel the first focus, and Remove runs the reviewed token", async () => {
    const double = await mountWorkbench(workbench, worktreeWorld());
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    const d = dialog();
    expect(d).not.toBeNull();
    expect(text(d!)).toContain("Remove worktree C:/wt/repo-hotfix?");
    expect(text(d!)).toContain("The folder is deleted. The commits stay in the repository.");
    expect(document.activeElement).toBe(button("Cancel", d!));
    const names = [...d!.querySelectorAll("button")].map((b) => text(b));
    expect(names.indexOf("Cancel")).toBeLessThan(names.indexOf("Remove worktree"));
    await click(button("Remove worktree", d!));
    const runs = double.calls.filter((c) => c.operation === "runWorkbench");
    expect(runs.map((c) => c.args[1])).toEqual([{ workbenchToken: TOKEN, start: true }]);
    expect(text(document.body)).toContain("Removed the worktree C:/wt/repo-hotfix.");
  });

  test("uncommitted changes show both counts, and Remove waits for Delete my uncommitted changes too", async () => {
    const double = await mountWorkbench(
      workbench,
      worktreeWorld(ALL, (p) =>
        p.force === true ? reviewed("worktree-remove", removePlan({ tracked: 3, untracked: 1, force: true })) : refused("WORKBENCH_UNAVAILABLE", { reason: "dirty-tree", plan: removePlan({ tracked: 3, untracked: 1 }) }),
      ),
    );
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    const d = dialog()!;
    expect(text(d)).toContain("3 uncommitted changes and 1 untracked file.");
    expect(text(d)).toContain("They are in no commit and no stash. Removing deletes them for good.");
    // T110, the Worktrees board: a Removed-fill notice with an icon and bold counts. The check box label uses Text.
    const notice = d.querySelector<HTMLElement>('[data-slot="remove-notice"]')!;
    expect(notice.classList.contains("bg-removed-fill")).toBe(true);
    expect(notice.querySelector("svg")).not.toBeNull();
    expect(text(notice.querySelector("strong")!)).toBe("3 uncommitted changes and 1 untracked file.");
    expect(checkbox("Delete my uncommitted changes too", d)!.closest("label")!.querySelector(".danger-text")).toBeNull();
    const remove = button("Remove worktree and changes", d);
    expect(remove.hasAttribute("disabled") || remove.getAttribute("aria-disabled") === "true").toBe(true);
    await click(remove);
    expect(double.count("runWorkbench")).toBe(0);
    await check(checkbox("Delete my uncommitted changes too", d)!);
    expect(reviews(double).at(-1)).toEqual({ action: "worktree-remove", worktree: "C:/wt/repo-hotfix", force: true, deleteBranch: false });
    const ready = button("Remove worktree and changes", dialog()!);
    expect(ready.hasAttribute("disabled") || ready.getAttribute("aria-disabled") === "true").toBe(false);
    await click(ready);
    expect(double.count("runWorkbench")).toBe(1);
  });

  test("submodules without changes need the force box, with their own text and label", async () => {
    const double = await mountWorkbench(
      workbench,
      worktreeWorld(ALL, (p) =>
        p.force === true ? reviewed("worktree-remove", removePlan({ submodules: true, force: true })) : refused("WORKBENCH_UNAVAILABLE", { reason: "dirty-tree", plan: removePlan({ submodules: true }) }),
      ),
    );
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    const d = dialog()!;
    expect(text(d)).toContain("This worktree has submodules. Git removes it only with its force option.");
    expect(text(d)).not.toContain("uncommitted change");
    expect(checkbox("Delete my uncommitted changes too", d)).toBeNull();
    // The remove needs force for its submodules only, so the button names them (plan D15).
    expect(isOff(button("Remove worktree and submodules", d))).toBe(true);
    expect([...d.querySelectorAll("button")].map((x) => text(x))).not.toContain("Remove worktree");
    await click(button("Remove worktree and submodules", d));
    expect(double.count("runWorkbench")).toBe(0);
    await check(checkbox("Delete the worktree with its submodules too", d)!);
    expect(reviews(double).at(-1)).toEqual({ action: "worktree-remove", worktree: "C:/wt/repo-hotfix", force: true, deleteBranch: false });
    await click(button("Remove worktree and submodules", dialog()!));
    expect(double.count("runWorkbench")).toBe(1);
  });

  test("while a worktree run runs, Remove, Prune, and Open start nothing and show no running reason in the status bar (plan D15 running rule)", async () => {
    const world = worktreeWorld();
    // The run waits for the test, so an operation runs.
    world.answers.runWorkbench = undefined;
    const double = await mountWorkbench(workbench, world);
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    await click(button("Remove worktree", dialog()!));
    expect(double.count("runWorkbench")).toBe(1);
    const before = reviews(double).length;
    const footer = () => text(document.querySelector("footer")!);
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    await press(document.activeElement ?? document.body, "Escape");
    await openList();
    await click(options().find((o) => itemLabel(o).startsWith("Prune missing worktrees"))!);
    await press(document.activeElement ?? document.body, "Escape");
    await doubleClick(await groupRow("repo-hotfix"));
    expect(reviews(double)).toHaveLength(before);
    expect(opened(double)).toHaveLength(0);
    expect(footer()).not.toContain("A Git operation is running.");
  });

  test("submodules with changes show both facts and the changes label", async () => {
    await mountWorkbench(workbench, worktreeWorld(ALL, () => refused("WORKBENCH_UNAVAILABLE", { reason: "dirty-tree", plan: removePlan({ tracked: 2, untracked: 0, submodules: true }) })));
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    const d = dialog()!;
    expect(text(d)).toContain("2 uncommitted changes and 0 untracked files.");
    expect(text(d)).toContain("This worktree has submodules. Git removes it only with its force option.");
    expect(checkbox("Delete my uncommitted changes too", d)).not.toBeNull();
    expect(isOff(button("Remove worktree and changes", d))).toBe(true);
  });

  test("a clean plan without submodules shows no force box", async () => {
    await mountWorkbench(workbench, worktreeWorld());
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    const d = dialog()!;
    expect(text(d)).not.toContain("submodules");
    expect([...d.querySelectorAll('input[type="checkbox"]')]).toHaveLength(1);
    expect(isOff(button("Remove worktree", d))).toBe(false);
  });

  test("a succeeded review with a token and no plan names the unknown form, and Remove stays unavailable (plan D15 Malformed result)", async () => {
    const double = await mountWorkbench(workbench, worktreeWorld(ALL, () => succeeded({ action: "worktree-remove", workbenchToken: TOKEN })));
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    const d = dialog()!;
    expect(text(d.querySelector('[role="alert"]')!)).toBe("Remove worktree did not complete: the result has an unknown form.");
    const remove = button("Remove worktree", d);
    expect(isOff(remove)).toBe(true);
    await click(remove);
    expect(double.count("runWorkbench")).toBe(0);
  });

  test("Also delete the branch states the commits that only this branch holds and the reflog fact", async () => {
    const facts = { ref: "refs/heads/fix/crash", oid: oid(4), onlyHere: 2, reflogKeeps: false };
    const double = await mountWorkbench(workbench, worktreeWorld(ALL, (p) => reviewed("worktree-remove", removePlan({ deleteBranch: p.deleteBranch === true ? facts : null }))));
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    await check(checkbox("Also delete the branch", dialog()!)!);
    expect(reviews(double).at(-1)).toEqual({ action: "worktree-remove", worktree: "C:/wt/repo-hotfix", force: false, deleteBranch: true });
    const d = dialog()!;
    expect(text(d)).toContain("fix/crash has 2 commits that no other branch has. Deleting the branch loses them.");
    expect(text(d)).toContain(`No reflog keeps commit ${oid(4).slice(0, 12)} after the delete.`);
    await click(button("Remove worktree", d));
    expect(text(document.body)).toContain("Removed the worktree C:/wt/repo-hotfix and deleted fix/crash.");
  });

  const STALE = "The repository changed before the action started. Arbareto changed nothing. Try again.";
  const PRECIOUS = { ref: "refs/heads/precious", oid: oid(7), onlyHere: 1, reflogKeeps: false };

  test("a worktree that a terminal switched to another branch refuses Remove, never offers its branch, and reads the list again", async () => {
    const moved = wt("C:/wt/repo-hotfix", { branch: "refs/heads/precious", head: oid(7) });
    const world = worktreeWorld(ALL, (p) => reviewed("worktree-remove", removePlan({ branch: "refs/heads/precious", head: oid(7), deleteBranch: p.deleteBranch === true ? PRECIOUS : null })));
    const double = await mountWorkbench(workbench, world);
    await rowMenu("repo-hotfix");
    world.answers.readWorktrees = () => succeeded({ entries: [MAIN, SIGNUP, moved] });
    const before = double.count("readWorktrees");
    await click(menuItem("Remove worktree…")!);
    expect(dialog()).toBeNull();
    expect(text(document.querySelector("footer")!)).toContain(STALE);
    expect(document.activeElement).toBe((await groupRow("repo-hotfix")).closest('[role="listbox"]'));
    expect(double.count("readWorktrees")).toBe(before + 1);
    expect(double.count("runWorkbench")).toBe(0);
    // The fresh row names the branch, so the next dialog and its delete name the same one.
    expect((await groupRow("repo-hotfix")).getAttribute("aria-label")).toContain("precious");
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    await check(checkbox("Also delete the branch", dialog()!)!);
    expect(text(dialog()!)).toContain("precious has 1 commit that no other branch has. Deleting the branch loses them.");
    await click(button("Remove worktree", dialog()!));
    expect(text(document.body)).toContain("Removed the worktree C:/wt/repo-hotfix and deleted precious.");
  });

  test("a switch between the open dialog and the branch check box refuses, and no commit count of the other branch shows", async () => {
    let branch = "refs/heads/fix/crash";
    const double = await mountWorkbench(workbench, worktreeWorld(ALL, (p) => reviewed("worktree-remove", removePlan({ branch, deleteBranch: p.deleteBranch === true ? PRECIOUS : null }))));
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    expect(isOff(button("Remove worktree", dialog()!))).toBe(false);
    branch = "refs/heads/precious";
    await check(checkbox("Also delete the branch", dialog()!)!);
    expect(dialog()).toBeNull();
    expect(text(document.querySelector("footer")!)).toContain(STALE);
    expect(document.activeElement).toBe((await groupRow("repo-hotfix")).closest('[role="listbox"]'));
    expect(double.count("runWorkbench")).toBe(0);
  });

  test("a detached worktree that moved to another commit refuses Remove", async () => {
    const detached = wt("C:/wt/repo-detached", { head: oid(6), detached: true });
    const double = await mountWorkbench(workbench, worktreeWorld([MAIN, SIGNUP, detached], () => reviewed("worktree-remove", removePlan({ worktree: "C:/wt/repo-detached", branch: null, head: oid(7) }))));
    await rowMenu("repo-detached");
    await click(menuItem("Remove worktree…")!);
    expect(dialog()).toBeNull();
    expect(text(document.querySelector("footer")!)).toContain(STALE);
    expect(double.count("runWorkbench")).toBe(0);
  });

  const DETACHED = wt("C:/wt/repo-detached", { head: oid(6), detached: true });
  const ownPlan = (fields: Plan = {}) => removePlan({ worktree: "C:/wt/repo-detached", branch: null, head: oid(6), ...fields });

  test("the commits that only this worktree holds and its operation show, and Remove waits for the check box", async () => {
    const plan = ownPlan({ ownCommits: 2, operation: "rebasing" });
    const double = await mountWorkbench(workbench, worktreeWorld([MAIN, SIGNUP, DETACHED], (p) => (p.force === true ? reviewed("worktree-remove", plan) : refused("WORKBENCH_UNAVAILABLE", { reason: "dirty-tree", plan }))));
    await rowMenu("repo-detached");
    await click(menuItem("Remove worktree…")!);
    const d = dialog()!;
    expect(text(d)).toContain("A rebase is in progress.");
    expect(text(d.querySelector('[data-slot="remove-notice"]')!)).toBe("Only this worktree holds 2 commits.Removing the worktree loses them.");
    expect(d.querySelector('[role="alert"]')).toBeNull();
    expect(text(d)).toContain("The folder is deleted.");
    expect(text(d)).not.toContain("The commits stay in the repository.");
    expect(isOff(button("Remove worktree and commits", d))).toBe(true);
    await click(button("Remove worktree and commits", d));
    expect(double.count("runWorkbench")).toBe(0);
    await check(checkbox("Delete these commits too", d)!);
    await click(button("Remove worktree and commits", dialog()!));
    expect(double.count("runWorkbench")).toBe(1);
  });

  test("a bisect without own commits shows, and Remove needs no check box", async () => {
    await mountWorkbench(workbench, worktreeWorld([MAIN, SIGNUP, DETACHED], () => reviewed("worktree-remove", ownPlan({ bisect: "active" }))));
    await rowMenu("repo-detached");
    await click(menuItem("Remove worktree…")!);
    expect(text(dialog()!)).toContain("A bisect is in progress.");
    expect(text(dialog()!)).toContain("The commits stay in the repository.");
    expect(dialog()!.querySelector('input[type="checkbox"]')).toBeNull();
    expect(isOff(button("Remove worktree", dialog()!))).toBe(false);
  });

  test("a check box for changes gives no approval for commits that a later review finds", async () => {
    const double = await mountWorkbench(
      workbench,
      worktreeWorld([MAIN, SIGNUP, DETACHED], (p) => (p.force === true ? reviewed("worktree-remove", ownPlan({ ownCommits: 1 })) : refused("WORKBENCH_UNAVAILABLE", { reason: "dirty-tree", plan: ownPlan({ tracked: 1 }) }))),
    );
    await rowMenu("repo-detached");
    await click(menuItem("Remove worktree…")!);
    await check(checkbox("Delete my uncommitted changes too", dialog()!)!);
    const d = dialog()!;
    expect(text(d)).toContain("Only this worktree holds 1 commit.Removing the worktree loses it.");
    expect(checkbox("Delete this commit too", d)!.checked).toBe(false);
    await click(button("Remove worktree and commits", d));
    expect(double.count("runWorkbench")).toBe(0);
    await check(checkbox("Delete this commit too", d)!);
    await click(button("Remove worktree and commits", dialog()!));
    expect(double.count("runWorkbench")).toBe(1);
  });

  // `git switch` in another worktree changes no ref, so `refsDigest` stays the same.
  test("F5 and a focus return read the worktrees again with the same refs", async () => {
    const world = worktreeWorld();
    // Feature 015 plan.md budget B7: the read of a Refresh waits for the `readStashes` reply.
    world.answers.readStashes = () => succeeded({ entries: [], complete: true, views: { working: fixtureId(0x1501), staged: fixtureId(0x1502), untracked: fixtureId(0x1503) } });
    const double = await mountWorkbench(workbench, world);
    for (const [branch, act_] of [
      ["precious", () => press(document.body, "F5")],
      ["release", () => act(async () => void window.dispatchEvent(new Event("focus")))],
    ] as const) {
      world.answers.readWorktrees = () => succeeded({ entries: [MAIN, SIGNUP, wt("C:/wt/repo-hotfix", { branch: `refs/heads/${branch}` })] });
      const before = double.count("readWorktrees");
      await act_();
      for (let i = 0; i < 20 && double.count("readWorktrees") === before; i++) await settle();
      await settle();
      expect(double.count("readWorktrees")).toBe(before + 1);
      expect((await groupRow("repo-hotfix")).getAttribute("aria-label")).toContain(branch);
    }
  });

  test("a detached worktree offers no branch delete", async () => {
    const detached = wt("C:/wt/repo-detached", { head: oid(6), detached: true });
    await mountWorkbench(workbench, worktreeWorld([MAIN, SIGNUP, detached], () => reviewed("worktree-remove", removePlan({ worktree: "C:/wt/repo-detached", branch: null, head: oid(6) }))));
    await rowMenu("repo-detached");
    await click(menuItem("Remove worktree…")!);
    expect(checkbox("Also delete the branch", dialog()!)).toBeNull();
  });

  test("a trust refusal tells the user to trust the worktree in that worktree", async () => {
    const double = await mountWorkbench(workbench, worktreeWorld(ALL, () => refused("TRUST_REQUIRED")));
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    expect(text(dialog()!)).toContain("To trust the worktree C:/wt/repo-hotfix, open it and trust it there.");
    // Not now keeps the first refusal.
    expect(double.count("approveTrust")).toBe(1);
    expect(reviews(double)).toHaveLength(1);
  });

  test("other-worktree and current-branch refusals of the branch delete show their texts", async () => {
    let reason = "other-worktree";
    await mountWorkbench(workbench, worktreeWorld(ALL, (p) => (p.deleteBranch === true ? refused("WORKBENCH_UNAVAILABLE", reason === "other-worktree" ? { reason, worktree: "C:/wt/other" } : { reason }) : reviewed("worktree-remove", removePlan()))));
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    await check(checkbox("Also delete the branch", dialog()!)!);
    expect(text(dialog()!)).toContain("The worktree C:/wt/other holds this branch. Open that worktree, or remove it first.");
    expect(buttons("Remove worktree", dialog()!)).toHaveLength(1);
    expect(isOff(button("Remove worktree", dialog()!))).toBe(true);
    reason = "current-branch";
    await check(checkbox("Also delete the branch", dialog()!)!);
    await check(checkbox("Also delete the branch", dialog()!)!);
    expect(text(dialog()!)).toContain("You cannot delete the current branch. Switch to another branch first.");
  });
});

const buttons = (label: string, from: ParentNode) => [...from.querySelectorAll<HTMLElement>("button")].filter((b) => (b.getAttribute("aria-label") ?? text(b)) === label);
const isOff = (b: HTMLElement) => b.hasAttribute("disabled") || b.getAttribute("aria-disabled") === "true";

describe("the ask of the worktree actions (FR-069, plan D12 \"Ask\", O-20)", () => {
  /** A world whose reviews answer `answers` in turn. An approval makes `readTrust` approved. */
  function askWorld(answers: unknown[]) {
    const queue = [...answers];
    const world = worktreeWorld(ALL, () => queue.shift() ?? refused("STALE_REVIEW"));
    world.answers.readTrust = () => succeeded(trustReport("untrusted"));
    world.answers.approveTrust = () => {
      world.answers.readTrust = () => succeeded(trustReport("approved"));
      return succeeded(APPROVED);
    };
    return world;
  }
  const approvals = (double: Double) => double.calls.filter((c) => c.operation === "approveTrust").map((c) => c.args);
  /** The ask chain spans several bridge answers. The wait stops after 100 settles (3 s), and the assertions after it decide. */
  async function until(check: () => boolean) {
    for (let i = 0; i < 100 && !check(); i++) await settle();
    await settle();
  }
  const reviewsDone = (double: Double, n: number) => () => double.calls.filter((c) => c.operation === "reviewWorkbench" && c.done).length === n;

  test("a Remove review that needs trust asks for this repository with the worktree action, then reviews once more and runs the new token", async () => {
    const double = await mountWorkbench(workbench, askWorld([refused("TRUST_REQUIRED"), reviewed("worktree-remove", removePlan())]));
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    await until(reviewsDone(double, 2));
    expect(approvals(double)).toEqual([[{ repositoryId: fixtureId(1) }, { action: "worktree" }]]);
    expect(reviews(double)).toHaveLength(2);
    expect(reviews(double)[1]).toEqual({ action: "worktree-remove", worktree: "C:/wt/repo-hotfix", force: false, deleteBranch: false });
    expect(text(dialog()!)).not.toContain("To trust the worktree");
    await click(button("Remove worktree", dialog()!));
    await until(() => double.count("runWorkbench") === 1);
    expect(double.calls.filter((c) => c.operation === "runWorkbench").map((c) => c.args[1])).toEqual([{ workbenchToken: TOKEN, start: true }]);
  });

  test("a trust refusal of the Remove review after Cancel asks nothing", async () => {
    const world = askWorld([]);
    world.answers.reviewWorkbench = undefined;
    const double = await mountWorkbench(workbench, world);
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    const call = double.pending("reviewWorkbench")!;
    await click(button("Cancel", dialog()!));
    await answer(call, refused("TRUST_REQUIRED"));
    expect(approvals(double)).toEqual([]);
  });

  test("a repeated Remove refusal after the approval keeps the text that names this repository and the target worktree", async () => {
    const double = await mountWorkbench(workbench, askWorld([refused("TRUST_REQUIRED"), refused("TRUST_REQUIRED")]));
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    await until(reviewsDone(double, 2));
    expect(approvals(double)).toHaveLength(1);
    expect(reviews(double)).toHaveLength(2);
    expect(text(dialog()!)).toContain("To trust the worktree C:/wt/repo-hotfix, open it and trust it there.");
    expect(double.count("runWorkbench")).toBe(0);
  });

  test("an Add review that ends TRUST_CHANGED asks, then reviews once more and runs", async () => {
    const world = askWorld([refused("TRUST_CHANGED"), reviewed("worktree-add", { branch: { new: "feat/login", start: oid(1) }, path: "C:\\repo-login", destination: "absent" })]);
    world.answers.runWorkbench = () => worktreeRun("worktree-add");
    const double = await mountWorkbench(workbench, world);
    await openList();
    await click(options().find((o) => itemLabel(o) === "Add worktree…")!);
    await type(addPanel()!.querySelector<HTMLInputElement>('input[aria-label="New branch name"]')!, "feat/login");
    await click(button("Add worktree (Ctrl+Enter)", addPanel()!));
    await until(() => double.count("runWorkbench") === 1);
    expect(approvals(double)).toEqual([[{ repositoryId: fixtureId(1) }, { action: "worktree" }]]);
    expect(reviews(double)).toHaveLength(2);
    expect(double.count("runWorkbench")).toBe(1);
  });

  test("a refusal of the target worktree gate asks nothing for this repository and shows only the O-20 text", async () => {
    const double = await mountWorkbench(workbench, askWorld([refused("TRUST_REQUIRED", { trustGate: "target" })]));
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    await until(() => text(dialog()!).includes("To trust the worktree"));
    expect(approvals(double)).toEqual([]);
    expect(reviews(double)).toHaveLength(1);
    expect(text(dialog()!)).toContain("To trust the worktree C:/wt/repo-hotfix, open it and trust it there.");
    expect(text(dialog()!)).not.toContain("Trust the repository first");
    expect(double.count("runWorkbench")).toBe(0);
  });

  test.each([
    ["target", "To trust the worktree C:/wt/repo-hotfix, open it and trust it there."],
    ["repository", "Remove worktree did not complete: TRUST_CHANGED."],
  ])("a Remove run refusal of the %s gate asks nothing and shows %p", async (gate, shown) => {
    const world = worktreeWorld();
    world.answers.runWorkbench = () => refused("TRUST_CHANGED", { trustGate: gate });
    const double = await mountWorkbench(workbench, world);
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    await click(button("Remove worktree", dialog()!));
    await until(() => text(document.body).includes(shown));
    expect(double.count("runWorkbench")).toBe(1);
    expect(text(document.body)).toContain(shown);
    expect(approvals(double)).toEqual([]);
  });

  test("a stale Remove review and a stale Remove run state the change, without a code (010 T025)", async () => {
    const shown = "The repository changed before the action started. Arbareto changed nothing. Try again.";
    await mountWorkbench(workbench, askWorld([refused("REPOSITORY_CHANGED")]));
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    await until(() => text(dialog()!).includes(shown));
    expect(text(dialog()!)).toContain(shown);
    await unmountAll();
    const world = worktreeWorld();
    world.answers.runWorkbench = () => refused("STALE_REVIEW");
    await mountWorkbench(workbench, world);
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    await click(button("Remove worktree", dialog()!));
    await until(() => text(document.body).includes(shown));
    expect(text(document.body)).toContain(shown);
    expect(text(document.body)).not.toContain("STALE_REVIEW");
  });

  test("a refusal of the repository gate asks for this repository and, after Not now, names only this repository", async () => {
    const world = askWorld([refused("TRUST_REQUIRED", { trustGate: "repository" })]);
    world.answers.approveTrust = () => NOT_NOW;
    const double = await mountWorkbench(workbench, world);
    await rowMenu("repo-hotfix");
    await click(menuItem("Remove worktree…")!);
    await until(() => text(dialog()!).includes("Trust the repository first"));
    expect(approvals(double)).toEqual([[{ repositoryId: fixtureId(1) }, { action: "worktree" }]]);
    expect(text(dialog()!)).toContain("This action uses programs or settings of this repository. Trust the repository first with the trust chip in the status bar.");
    expect(text(dialog()!)).not.toContain("To trust the worktree");
  });

  test("Prune asks once and shows the trust text after Not now", async () => {
    const world = askWorld([refused("TRUST_REQUIRED")]);
    world.answers.approveTrust = () => NOT_NOW;
    const double = await mountWorkbench(workbench, world);
    await openList();
    await click(options().at(-1)!);
    await until(() => text(document.body).includes("Trust the repository first"));
    expect(approvals(double)).toEqual([[{ repositoryId: fixtureId(1) }, { action: "worktree" }]]);
    expect(reviews(double)).toHaveLength(1);
    expect(text(document.body)).toContain("Trust the repository first with the trust chip in the status bar.");
  });
});

describe("Prune missing worktrees (FR-057)", () => {
  test("without a prunable record it states No worktree is missing and starts nothing", async () => {
    const double = await mountWorkbench(workbench, worktreeWorld([MAIN, SIGNUP, HOTFIX]));
    await openList();
    const prune = options().at(-1)!;
    expect(text(prune)).toContain("No worktree is missing");
    await click(prune);
    expect(reviews(double)).toHaveLength(0);
    await rowMenu("repo");
    expect(reasonOf(menuItem("Prune missing worktrees")!)).toBe("No worktree is missing");
  });

  test("with a prunable record it reviews and runs Git's worktree prune", async () => {
    const world = worktreeWorld(ALL, () => reviewed("worktree-prune", { prunable: [{ path: "C:/wt/repo-gone", reason: "gitdir file points to non-existent location" }] }));
    world.answers.runWorkbench = () => worktreeRun("worktree-prune");
    const double = await mountWorkbench(workbench, world);
    await openList();
    await click(options().at(-1)!);
    expect(reviews(double)).toEqual([{ action: "worktree-prune" }]);
    expect(double.count("runWorkbench")).toBe(1);
    expect(text(document.body)).toContain("Removed the records of 1 missing worktree.");
  });

  test("a second Prune during the review states the wait and sends nothing, and the refusal replaces the text", async () => {
    const world = worktreeWorld(ALL, () => refused("GIT_FAILED"));
    const { reviewWorkbench } = world.answers;
    delete world.answers.reviewWorkbench;
    const double = await mountWorkbench(workbench, world);
    const prune = async () => {
      await rowMenu("repo-hotfix");
      await click(menuItem("Prune missing worktrees")!);
    };
    await prune();
    const call = double.pending("reviewWorkbench")!;
    expect(text(document.body)).not.toContain("Arbareto reads the Git facts.");
    await prune();
    expect(double.count("reviewWorkbench")).toBe(1);
    expect(text(document.body)).toContain("Arbareto reads the Git facts.");
    world.answers.reviewWorkbench = reviewWorkbench;
    await answer(call, refused("GIT_FAILED"));
    expect(text(document.body)).not.toContain("Arbareto reads the Git facts.");
    expect(double.count("runWorkbench")).toBe(0);
  });
});

// 001 tasks.md T411 and 003 plan D12: the reconcile reason follows the running reason rule.
describe("the quiet reconcile reason (001 T411, 003 plan D12)", () => {
  test("T411: a read with recoveryState reconciling makes Open, Remove, and Prune unavailable without a visible reason line; the description holds it", async () => {
    const world = worktreeWorld();
    world.answers.readWorkspace = () => succeeded({ ...snapshot(world), recoveryState: "reconciling" });
    await mountWorkbench(workbench, world);
    await rowMenu("repo-hotfix");
    for (const label of ["Open", "Remove worktree…", "Prune missing worktrees"]) {
      const item = menuItem(label)!;
      expect(item.getAttribute("aria-disabled")).toBe("true");
      const reason = document.getElementById(item.getAttribute("aria-describedby")!)!;
      expect(text(reason)).toBe("The status read after the last operation is still running.");
      expect(reason.hidden).toBe(true);
    }
  });
});

describe("Add worktree (FR-052, FR-053)", () => {
  async function openAdd(world: World = worktreeWorld()) {
    const double = await mountWorkbench(workbench, world);
    await openList();
    await click(options().find((o) => itemLabel(o) === "Add worktree…")!);
    return double;
  }

  test("the docked panel offers a new branch from the selected commit, a folder suggestion, and Switch to it after creating", async () => {
    await openAdd();
    const panel = addPanel();
    expect(panel).not.toBeNull();
    expect(panel!.closest('section[aria-label="Dock"]')).not.toBeNull();
    expect(radio("New branch", panel!)!.checked).toBe(true);
    expect(text(panel!)).toContain(`Starts at commit ${oid(1).slice(0, 12)}.`);
    expect(checkbox("Switch to it after creating", panel!)).not.toBeNull();
    const name = panel!.querySelector<HTMLInputElement>('input[aria-label="New branch name"]')!;
    await type(name, "feat/login");
    const folder = folderField(panel!);
    expect(folder.value).toBe("C:\\repo-login");
    await type(folder, "D:\\work\\login");
    await type(name, "feat/other");
    expect(folder.value).toBe("D:\\work\\login");
  });

  test("Add reviews the new branch and the folder, runs the token, and opens the worktree when the box is checked", async () => {
    const world = worktreeWorld(ALL, () => reviewed("worktree-add", { branch: { new: "feat/login", start: oid(1) }, path: "C:\\repo-login", destination: "absent" }));
    world.answers.runWorkbench = () => worktreeRun("worktree-add");
    const double = await openAdd(world);
    const panel = addPanel()!;
    await type(panel.querySelector<HTMLInputElement>('input[aria-label="New branch name"]')!, "feat/login");
    await check(checkbox("Switch to it after creating", panel)!);
    await click(button("Add worktree (Ctrl+Enter)", panel));
    expect(reviews(double)).toEqual([{ action: "worktree-add", branch: { new: "feat/login", start: oid(1) }, path: "C:\\repo-login" }]);
    expect(double.count("runWorkbench")).toBe(1);
    expect(opened(double)).toEqual([{ repositoryId: fixtureId(1), path: "C:\\repo-login" }]);
    expect(addPanel()).toBeNull();
  });

  test("the existing-branch list leaves out held branches and states why, and @ is refused before any request", async () => {
    const double = await openAdd();
    const panel = addPanel()!;
    await check(radio("Existing branch", panel)!);
    const select = panel.querySelector<HTMLSelectElement>('select[aria-label="Branch"]')!;
    expect([...select.options].map((o) => o.textContent)).toEqual(["@", "login"]);
    expect(text(panel)).toContain("Branches checked out in another worktree are not listed. Git allows each branch in one worktree only.");
    await act(async () => {
      select.value = "refs/heads/@";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
    expect(text(addPanel()!)).toContain("Git reads @ as HEAD. Use another branch name.");
    await click(button("Add worktree (Ctrl+Enter)", addPanel()!));
    expect(reviews(double)).toHaveLength(0);
  });

  const addRefusal = async (response: unknown, expected: string) => {
    const double = await openAdd(worktreeWorld(ALL, () => response));
    const panel = addPanel()!;
    await type(panel.querySelector<HTMLInputElement>('input[aria-label="New branch name"]')!, "feat/login");
    await click(button("Add worktree (Ctrl+Enter)", panel));
    expect(text(addPanel()!)).toContain(expected);
    expect(double.count("runWorkbench")).toBe(0);
  };

  test("REPOSITORY_UNAVAILABLE names the folder that Arbareto cannot read", () => addRefusal(refused("REPOSITORY_UNAVAILABLE", { path: "C:\\repo-login" }), "Arbareto cannot read the folder C:\\repo-login."));
  test("DESTINATION_NOT_EMPTY states the destination fact", () => addRefusal(refused("DESTINATION_NOT_EMPTY", { reason: "not-empty" }), "The folder is not empty. Select a new or empty folder."));
  test("other-worktree names the worktree that holds the branch", () =>
    addRefusal(refused("WORKBENCH_UNAVAILABLE", { reason: "other-worktree", worktree: "C:/wt/repo-hotfix" }), "The worktree C:/wt/repo-hotfix holds this branch. Open that worktree, or remove it first."));
  test("current-branch states that this worktree holds the branch", () => addRefusal(refused("WORKBENCH_UNAVAILABLE", { reason: "current-branch" }), "This worktree holds the branch. Git allows each branch in one worktree only."));
  // T128: the add texts of the D3 Track rule do not offer Check out the commit only.
  test("no-tracking-refspec of an add states the add text", async () => {
    await addRefusal(refused("WORKBENCH_UNAVAILABLE", { reason: "no-tracking-refspec" }), "No refspec of a remote maps this branch, so Git cannot set up tracking.");
    expect(text(addPanel()!)).not.toContain("Check out the commit only.");
  });
  test("several-tracking-remotes of an add names the remotes", async () => {
    await addRefusal(refused("WORKBENCH_UNAVAILABLE", { reason: "several-tracking-remotes", remotes: ["origin", "team"] }), "The refspecs of origin, team map this branch, so Git cannot set up tracking.");
    expect(text(addPanel()!)).not.toContain("Check out the commit only.");
  });
  test("a trust refusal points to the trust chip", () => addRefusal(refused("TRUST_REQUIRED"), "This action uses programs or settings of this repository. Trust the repository first with the trust chip in the status bar."));

  // T094 (spec FR-052, plan D14 and D15, contract Δ3 `chooseWorktreeFolder`).
  const browse = (panel: HTMLElement) => [...panel.querySelectorAll("button")].find((b) => text(b) === "Browse…") ?? null;
  async function browseWith(response: unknown) {
    const double = await openAdd();
    const panel = addPanel()!;
    await type(panel.querySelector<HTMLInputElement>('input[aria-label="New branch name"]')!, "feat/login");
    await click(browse(panel)!);
    const call = double.pending("chooseWorktreeFolder");
    expect(call?.args[0]).toEqual({ repositoryId: fixtureId(1) });
    await answer(call, response);
    return { double, panel: addPanel()! };
  }

  test("Browse… follows the Folder field as one Tab stop with its tooltip", async () => {
    await openAdd();
    const panel = addPanel()!;
    const button = browse(panel)!;
    expect(button).not.toBeNull();
    expect(button.tabIndex).toBe(0);
    const focusable = [...panel.querySelectorAll<HTMLElement>("input, select, button")].filter((e) => e.tabIndex >= 0);
    expect(focusable[focusable.indexOf(folderField(panel)) + 1]).toBe(button);
    await keyboardFocus(button);
    expect(tooltipText()).toBe("Select the parent folder in the folder picker.");
  });

  test("a chosen parent sets the folder to the parent and the suggested name, and the suggestion then stays", async () => {
    const { panel } = await browseWith(succeeded({ path: "D:\\work\\" }));
    const folder = folderField(panel);
    expect(folder.value).toBe("D:\\work\\repo-login");
    expect(document.activeElement).toBe(folder);
    await type(panel.querySelector<HTMLInputElement>('input[aria-label="New branch name"]')!, "feat/other");
    expect(folder.value).toBe("D:\\work\\repo-login");
    await type(folder, "D:\\work\\mine");
    expect(folder.value).toBe("D:\\work\\mine");
  });

  test("Browse before a branch name keeps the parent, and the folder follows the name until an edit (spec FR-052, plan D15)", async () => {
    const double = await openAdd();
    const panel = addPanel()!;
    const folder = folderField(panel);
    await click(browse(panel)!);
    await answer(double.pending("chooseWorktreeFolder"), succeeded({ path: "D:\\work\\" }));
    expect(folder.value).toBe("");
    const name = panel.querySelector<HTMLInputElement>('input[aria-label="New branch name"]')!;
    await type(name, "feat/login");
    expect(folder.value).toBe("D:\\work\\repo-login");
    await type(name, "feat/other");
    expect(folder.value).toBe("D:\\work\\repo-other");
    await type(folder, "D:\\work\\mine");
    await type(name, "feat/third");
    expect(folder.value).toBe("D:\\work\\mine");
  });

  test("a WSL parent keeps its UNC form", async () => {
    const { panel } = await browseWith(succeeded({ path: "\\\\wsl.localhost\\Ubuntu\\home\\u" }));
    expect(folderField(panel).value).toBe("\\\\wsl.localhost\\Ubuntu\\home\\u\\repo-login");
  });

  test("Cancel changes nothing, and the suggestion still follows the branch name", async () => {
    const { double, panel } = await browseWith({ requestId: fixtureId(0x603), state: "canceled", code: "CANCELED" });
    const folder = folderField(panel);
    expect(folder.value).toBe("C:\\repo-login");
    expect(document.activeElement).toBe(folder);
    expect(panel.querySelector('[role="alert"]')).toBeNull();
    await type(panel.querySelector<HTMLInputElement>('input[aria-label="New branch name"]')!, "feat/other");
    expect(folder.value).toBe("C:\\repo-other");
    expect(reviews(double)).toHaveLength(0);
  });

  const browseRefusal = async (code: string, expected: string) => {
    const { panel } = await browseWith({ requestId: fixtureId(0x604), state: "rejected", code });
    expect(folderField(panel).value).toBe("C:\\repo-login");
    expect(text(panel.querySelector('[role="alert"]')!)).toBe(expected);
  };
  test("a folder of the other route states the 001 mixed-location text", () => browseRefusal("UNSUPPORTED_REPOSITORY", "The worktree and its Git directories must all lie inside one WSL distro, or all on Windows."));
  test("a failed picker states that Browse can run again", () => browseRefusal("PICKER_FAILED", "The folder picker failed. Select Browse… again."));
  test("another code is no folder", () => browseRefusal("SERVICE_UNAVAILABLE", "Arbareto cannot use the folder picker: SERVICE_UNAVAILABLE."));
  test("a succeeded picker without a path names the unknown form, not the state (plan D15)", async () => {
    const { panel } = await browseWith(succeeded({}));
    expect(folderField(panel).value).toBe("C:\\repo-login");
    expect(text(panel.querySelector('[role="alert"]')!)).toBe("Browse did not complete: the result has an unknown form.");
  });

  test("a branch refresh during the review of a new branch does not stop the add", async () => {
    const world = worktreeWorld(ALL, () => reviewed("worktree-add", { branch: { new: "feat/login", start: oid(1) }, path: "C:\\repo-login", destination: "absent" }));
    world.answers.runWorkbench = () => worktreeRun("worktree-add");
    const double = await openAdd(world);
    await type(addPanel()!.querySelector<HTMLInputElement>('input[aria-label="New branch name"]')!, "feat/login");
    const { reviewWorkbench } = world.answers;
    delete world.answers.reviewWorkbench;
    await click(button("Add worktree (Ctrl+Enter)", addPanel()!));
    const call = double.pending("reviewWorkbench")!;
    // The first free branch is not a part of the new-branch form.
    world.answers.readBranches = () => succeeded({ entries: BRANCHES.filter((b) => b.name !== "@") });
    world.refsDigest = "e".repeat(64);
    const reads = double.count("readBranches");
    await press(window, "F5");
    world.answers.reviewWorkbench = reviewWorkbench;
    if (double.count("readBranches") === reads) throw new Error("no branch read");
    await answer(call, reviewWorkbench!(call.args));
    expect(double.count("runWorkbench")).toBe(1);
  });

  for (const [opener, openPanel] of [
    ["the worktree list", async () => {
      await openList();
      await click(options().find((o) => itemLabel(o) === "Add worktree…")!);
    }],
    ["a Worktrees row menu", async () => {
      await rowMenu("repo-hotfix");
      await click(menuItem("Add worktree…")!);
    }],
  ] as const)
    test(`from ${opener}, the panel takes the focus on its first field, and Escape closes it`, async () => {
      await mountWorkbench(workbench, worktreeWorld());
      await openPanel();
      expect(document.activeElement === radio("New branch", addPanel()!)).toBe(true);
      await press(document.activeElement!, "Escape");
      expect(addPanel() === null).toBe(true);
    });

  test("Escape restores the earlier dock content", async () => {
    await openAdd();
    const panel = addPanel()!;
    await press(panel.querySelector("input")!, "Escape");
    expect(addPanel()).toBeNull();
  });
});

// T128 (spec FR-014, FR-052, plan D15 "Worktree texts", D16 "Branch menu groups", contract Δ3 `track`).
describe("Add worktree for this branch in the branch menu (FR-014, FR-052)", () => {
  const remote = (name: string, fields: Entry = {}): Entry => ({ ref: `refs/remotes/${name}`, kind: "remote", name, invalidUtf8: false, oid: oid(9), upstream: null, tracking: null, heldBy: null, current: false, localName: null, ...fields });
  const ENTRIES = [...BRANCHES, remote("origin/feat", { localName: "feat" }), remote("origin/login", { localName: "login" })];
  const pendingReview = () => new Promise(() => {});
  function menuWorld(): World {
    const world = worktreeWorld(ALL, pendingReview, {
      branches: [
        { name: "login", objectId: oid(4), upstream: null, upstreamObjectId: null, track: { state: "none" }, current: false },
        { name: "signup", objectId: oid(1), upstream: null, upstreamObjectId: null, track: { state: "none" }, current: true },
      ],
      remotes: [
        { name: "origin/feat", objectId: oid(9) },
        { name: "origin/login", objectId: oid(9) },
      ],
    });
    world.answers.readBranches = () => succeeded({ entries: ENTRIES });
    return world;
  }
  /** A sidebar reference row by the start of its accessible name. The filter opens the folders on its path. */
  async function sidebarRow(name: string): Promise<HTMLElement> {
    const toggle = document.querySelector<HTMLElement>('button[aria-label="Show references"]');
    if (toggle !== null && toggle.getAttribute("aria-expanded") !== "true") await click(toggle);
    await type(document.querySelector<HTMLInputElement>('input[aria-label="Filter references"]')!, name);
    const found = [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].filter((e) => (e.getAttribute("aria-label") ?? "").startsWith(`${name},`));
    if (found.length !== 1) throw new Error(`expected one sidebar row "${name}", found ${found.length}`);
    return found[0]!;
  }
  async function addFor(name: string) {
    const double = await mountWorkbench(workbench, menuWorld());
    await contextMenu(await sidebarRow(name));
    await click(menuItem("Add worktree for this branch…")!);
    return { double, panel: addPanel()! };
  }
  const nameField = (panel: HTMLElement) => panel.querySelector<HTMLInputElement>('input[aria-label="New branch name"]')!;
  const branchSelect = (panel: HTMLElement) => panel.querySelector<HTMLSelectElement>('select[aria-label="Branch"]')!;

  test("a local branch opens Existing branch with that branch selected, and Add sends it", async () => {
    const { double, panel } = await addFor("login");
    expect(panel).not.toBeNull();
    expect(radio("Existing branch", panel)!.checked).toBe(true);
    expect(branchSelect(panel).value).toBe("refs/heads/login");
    expect(folderField(panel).value).toBe("C:\\repo-login");
    await click(button("Add worktree (Ctrl+Enter)", panel));
    expect(reviews(double)).toEqual([{ action: "worktree-add", branch: { existing: "refs/heads/login" }, path: "C:\\repo-login" }]);
  });

  test("a remote branch opens New branch with its localName, the fixed remote start and the D15 note, and Add sends track", async () => {
    const { double, panel } = await addFor("origin/feat");
    expect(radio("New branch", panel)!.checked).toBe(true);
    expect(nameField(panel).value).toBe("feat");
    expect(text(panel)).toContain("Starts at origin/feat. The new branch tracks it.");
    expect(text(panel)).not.toContain("Starts at commit");
    expect(folderField(panel).value).toBe("C:\\repo-feat");
    await click(button("Add worktree (Ctrl+Enter)", panel));
    expect(reviews(double)).toEqual([{ action: "worktree-add", branch: { track: { ref: "refs/remotes/origin/feat", name: "feat" } }, path: "C:\\repo-feat" }]);
  });

  test("an edited name keeps the remote start and the track form", async () => {
    const { double, panel } = await addFor("origin/feat");
    await type(nameField(panel), "feat/mine");
    await click(button("Add worktree (Ctrl+Enter)", panel));
    expect(reviews(double)[0]!.branch).toEqual({ track: { ref: "refs/remotes/origin/feat", name: "feat/mine" } });
  });

  test("a remote branch whose local name exists acts as the local branch item", async () => {
    const { double, panel } = await addFor("origin/login");
    expect(radio("Existing branch", panel)!.checked).toBe(true);
    expect(branchSelect(panel).value).toBe("refs/heads/login");
    await click(button("Add worktree (Ctrl+Enter)", panel));
    expect(reviews(double)[0]!.branch).toEqual({ existing: "refs/heads/login" });
  });

  test("a menu branch that another worktree holds at the panel read stays unselected, states the held reason, and Add does nothing", async () => {
    const world = menuWorld();
    const double = await mountWorkbench(workbench, world);
    await contextMenu(await sidebarRow("login"));
    world.answers.readBranches = () => succeeded({ entries: ENTRIES.map((e) => (e.ref === "refs/heads/login" ? { ...e, heldBy: "C:/wt/repo-login" } : e)) });
    await click(menuItem("Add worktree for this branch…")!);
    const panel = addPanel()!;
    expect(radio("Existing branch", panel)!.checked).toBe(true);
    expect(branchSelect(panel).value).toBe("");
    expect(folderField(panel).value).toBe("");
    expect(text(panel)).toContain("The worktree C:/wt/repo-login holds this branch. Open that worktree, or remove it first.");
    await click(button("Add worktree (Ctrl+Enter)", panel));
    expect(reviews(double)).toHaveLength(0);
  });

  test("a menu branch that the panel read no longer lists stays unselected, states that it no longer exists, and Add does nothing", async () => {
    const world = menuWorld();
    const double = await mountWorkbench(workbench, world);
    await contextMenu(await sidebarRow("login"));
    world.answers.readBranches = () => succeeded({ entries: ENTRIES.filter((e) => e.ref !== "refs/heads/login") });
    await click(menuItem("Add worktree for this branch…")!);
    const panel = addPanel()!;
    expect(branchSelect(panel).value).toBe("");
    expect(text(panel)).toContain("Branch login no longer exists. Select another branch.");
    expect(text(panel)).not.toContain("Every local branch is checked out in a worktree.");
    await click(button("Add worktree (Ctrl+Enter)", panel));
    expect(reviews(double)).toHaveLength(0);
  });

  const description = (e: Element) => (e.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id !== "").map((id) => text(document.getElementById(id)!)).join(" ");
  test("the start note describes the New branch name field", async () => {
    const { panel } = await addFor("origin/feat");
    expect(description(nameField(panel))).toContain("Starts at origin/feat. The new branch tracks it.");
    await press(panel.querySelector("input")!, "Escape");
    await openList();
    await click(options().find((o) => itemLabel(o) === "Add worktree…")!);
    expect(description(nameField(addPanel()!))).toContain(`Starts at commit ${oid(1).slice(0, 12)}.`);
  });

  test("the current branch item states its reason and opens no panel", async () => {
    const double = await mountWorkbench(workbench, menuWorld());
    await contextMenu(await sidebarRow("signup"));
    const item = menuItem("Add worktree for this branch…")!;
    expect(reasonOf(item)).toBe("This worktree holds the branch. Git allows each branch in one worktree only.");
    await click(item);
    expect(addPanel()).toBeNull();
    expect(reviews(double)).toHaveLength(0);
  });

  test("the panel of the worktree button keeps New branch and the selected commit", async () => {
    await mountWorkbench(workbench, menuWorld());
    await openList();
    await click(options().find((o) => itemLabel(o) === "Add worktree…")!);
    const panel = addPanel()!;
    expect(radio("New branch", panel)!.checked).toBe(true);
    expect(nameField(panel).value).toBe("");
    expect(text(panel)).toContain(`Starts at commit ${oid(1).slice(0, 12)}.`);
  });
});
