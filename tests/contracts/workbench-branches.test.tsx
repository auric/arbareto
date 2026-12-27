// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { ListFilterIcon } from "@hugeicons/core-free-icons";
import { act, type ReactNode } from "react";
import { UNCHECKED } from "../../src/frontend/sync/conflict-texts";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { answer, button, buttons, click, createWorld, hoverTooltip, itemLabel, keyboardFocus, mountWorkbench, oid, press, refList, settings, settle, sizeSwitcherList, snapshot, succeeded, text, unmountAll, type World } from "./sync-fake";
import { fixtureId } from "./bridge-contract";
import { tagWorld } from "./tag-fake";

// tasks.md T040 (feature 004, WP12). Stories US1 and US2. Spec FR-007 to FR-020, SC-003, SC-014. Plan D3, D4, D15, D16. Data-model §1, §3, §4. Contract Δ3, Δ9, Δ14.

printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/branches/BranchButton.tsx", import.meta.dir);
printOrigin("../../src/frontend/branches/BranchActions.tsx", import.meta.dir);
printOrigin("../../src/frontend/branches/texts.ts", import.meta.dir);
printOrigin("../../src/frontend/refs/ReferencesSidebar.tsx", import.meta.dir);
printOrigin("../../src/frontend/tags/TagMenu.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");
const { refusalText } = await import("../../src/frontend/branches/texts");
const { metrics, workAreaHeight } = await import("../../src/frontend/layout/profiles");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
const clipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, "clipboard");
afterEach(async () => {
  await unmountAll();
  if (clipboard) Object.defineProperty(globalThis.navigator, "clipboard", clipboard);
  else delete (globalThis.navigator as { clipboard?: unknown }).clipboard;
});

const TOKEN = fixtureId(0x500);
type Entry = Record<string, unknown>;
// Data-model §1 entries. The service orders local entries first, each kind by `ref` bytes.
const local = (name: string, fields: Entry = {}): Entry => ({ ref: `refs/heads/${name}`, kind: "local", name, invalidUtf8: false, oid: oid(4), upstream: null, tracking: null, heldBy: null, current: false, localName: null, ...fields });
const remote = (name: string, fields: Entry = {}): Entry => ({ ref: `refs/remotes/${name}`, kind: "remote", name, invalidUtf8: false, oid: oid(9), upstream: null, tracking: null, heldBy: null, current: false, localName: null, ...fields });
const MAIN = local("main", { oid: oid(1), upstream: "refs/remotes/origin/main", current: true });
const LOGIN = local("login-form");
const SIGNUP = local("signup", { heldBy: "C:\\wt\\sample-signup", upstream: "refs/remotes/origin/signup" });
const ORIGIN_MAIN = remote("origin/main");
const ORIGIN_LOGIN = remote("origin/login-page", { localName: "login-page" });
const ENTRIES = [LOGIN, MAIN, SIGNUP, ORIGIN_LOGIN, ORIGIN_MAIN];

type Plan = Record<string, unknown>;
const switchPlan = (fields: Plan = {}): Plan => ({ target: { local: "refs/heads/login-form" }, trackedChanges: 0, trackedDigest: "a".repeat(64), unreachable: null, heldBy: null, choice: "keep", inTheWay: null, ...fields });
const reviewed = (action: string, plan: Plan) => succeeded({ action, plan, workbenchToken: TOKEN });
const switched = succeeded({ action: "switch", head: { state: "branch", target: "refs/heads/login-form", oid: oid(4) }, refs: [], stash: null, conflicted: 0 });

/** A world with the branches of `ENTRIES`. `review` answers each `reviewWorkbench` payload. */
function branchWorld(review: (payload: Record<string, unknown>) => unknown = (p) => reviewed("switch", switchPlan({ choice: p.choice })), fields: Partial<World> = {}): World {
  const world = createWorld({
    branches: [
      { name: "login-form", objectId: oid(4), upstream: null, upstreamObjectId: null, track: { state: "none" }, current: false },
      { name: "main", objectId: oid(1), upstream: "refs/remotes/origin/main", upstreamObjectId: oid(9), track: { state: "counts", ahead: 2, behind: 3 }, current: true },
      { name: "signup", objectId: oid(4), upstream: "refs/remotes/origin/signup", upstreamObjectId: oid(9), track: { state: "counts", ahead: 0, behind: 0 }, current: false },
    ],
    remotes: [
      { name: "origin/login-page", objectId: oid(9) },
      { name: "origin/main", objectId: oid(9) },
      { name: "origin/signup", objectId: oid(9) },
    ],
    ...fields,
  });
  world.answers.readBranches = () => succeeded({ entries: ENTRIES });
  world.answers.reviewWorkbench = (args) => review(args[1] as Record<string, unknown>);
  world.answers.runWorkbench = () => switched;
  return world;
}

const branchButton = () => document.querySelector<HTMLElement>('header [data-slot="branch-button"]');
const options = () => [...document.querySelectorAll<HTMLElement>('[role="listbox"][aria-label="Branches"] [role="option"]')];
const filterField = () => document.querySelector<HTMLInputElement>('input[aria-label="Find a branch"]')!;
const reviews = (double: { calls: { operation: string; args: unknown[] }[] }) => double.calls.filter((c) => c.operation === "reviewWorkbench").map((c) => c.args[1] as Record<string, unknown>);
const popup = () => document.querySelector<HTMLElement>('[data-slot="popover-content"]:not([data-closed])') ?? document.querySelector<HTMLElement>('[role="dialog"]');
const openMenuItems = () => [...document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-content"] [role="menuitem"]')];
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
async function openList() {
  await click(branchButton()!);
}
/** A sidebar row by the start of its accessible name. The filter opens the folders on its path. */
async function sidebarRow(name: string): Promise<HTMLElement> {
  const toggle = document.querySelector<HTMLElement>('button[aria-label="Show references"]');
  if (toggle !== null && toggle.getAttribute("aria-expanded") !== "true") await click(toggle);
  await type(document.querySelector<HTMLInputElement>('input[aria-label="Filter references"]')!, name);
  const found = [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].filter((e) => (e.getAttribute("aria-label") ?? "").startsWith(`${name},`));
  if (found.length !== 1) throw new Error(`expected one sidebar row "${name}", found ${found.length}`);
  return found[0]!;
}
async function contextMenu(element: Element) {
  await act(async () => void element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  await settle();
}
async function doubleClick(element: Element) {
  await act(async () => void element.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true })));
  await settle();
}
const radio = (label: string) => [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find((r) => text(r.closest("label") ?? r).startsWith(label));

describe("branch button (FR-007)", () => {
  test("it shows the current branch with the 003 counts", async () => {
    await mountWorkbench(workbench, branchWorld());
    const b = branchButton();
    expect(b).not.toBeNull();
    expect(text(b!)).toContain("main");
    expect(text(b!)).toContain("↑2 ↓3");
    expect(b!.getAttribute("aria-label")).toBe("main, 2 ahead, 3 behind");
  });

  test("a detached HEAD shows Detached at <short ID>", async () => {
    await mountWorkbench(workbench, branchWorld(undefined, { head: { state: "detached", oid: oid(1) } }));
    expect(text(branchButton()!)).toContain(`Detached at ${oid(1).slice(0, 12)}`);
  });

  test("during a merge it shows Merging, and the list states why the switch is unavailable", async () => {
    const double = await mountWorkbench(workbench, branchWorld(undefined, { operationState: "merging" }));
    expect(text(branchButton()!)).toContain("Merging");
    await openList();
    expect(text(popup()!)).toContain("A merge, a rebase, a cherry-pick, or a revert is in progress.");
    expect(options()).toHaveLength(0);
    expect(double.count("reviewWorkbench")).toBe(0);
  });

  test("during a merge, the inline sync reason line takes only the width that the branch button leaves (plan.md D15 Top bar row)", async () => {
    await mountWorkbench(workbench, branchWorld(undefined, { operationState: "merging" }));
    const group = document.querySelector<HTMLElement>('header [role="group"][aria-label="Remote sync"]')!;
    const line = [...group.querySelectorAll<HTMLElement>("span[id]")].find((e) => text(e).includes("A merge, a rebase, a cherry-pick, or a revert is in progress."));
    expect(line).toBeDefined();
    expect(text(line!)).toBe("Pull, Push: A merge, a rebase, a cherry-pick, or a revert is in progress. Finish it with Mark resolved and the actions in the Notices band.");
    expect(line!.hasAttribute("title")).toBe(false);
    expect(await hoverTooltip(line!)).toEqual(["Pull, Push: A merge, a rebase, a cherry-pick, or a revert is in progress. Finish it with Mark resolved and the actions in the Notices band."]);
    // `contain: inline-size` gives the reason no content width, so it never claims the width of the branch text. The control names stay whole.
    const [names, reason] = [...line!.children] as HTMLElement[];
    expect(text(names!)).toBe("Pull, Push:");
    expect(names!.className.split(" ")).toContain("shrink-0");
    expect(reason!.style.getPropertyValue("contain")).toBe("inline-size");
    expect(Number(reason!.style.flexGrow)).toBeGreaterThan(0);
    // The branch text counts in the width of the branch button: a zero flex basis gave it no width.
    expect(document.querySelector<HTMLElement>('header [data-slot="branch-text"]')!.style.flexBasis).toBe("auto");
    // T115: the button itself keeps its text width in one row too. A zero basis left it 18 DIPs at 960 DIPs. The header wraps instead.
    expect(branchButton()!.style.flexBasis).toBe("auto");
    expect(document.querySelector("header")!.className.split(/\s+/)).toContain("flex-wrap");
    // The branch button grows first, up to its text width. The sync group takes the rest.
    const wrapper = group.parentElement!;
    expect(Number(wrapper.style.flexGrow)).toBeGreaterThan(0);
    expect(Number(branchButton()!.style.flexGrow)).toBeGreaterThanOrEqual(1000 * Number(wrapper.style.flexGrow));
  });

  test("a narrow branch button keeps the branch name first: the counts shrink first and end with an ellipsis, and the hidden text and the accessible name hold the full text (T112)", async () => {
    await mountWorkbench(workbench, branchWorld());
    const b = branchButton()!;
    const counts = b.querySelector<HTMLElement>('[data-slot="branch-counts"]')!;
    expect(text(counts)).toBe("↑2 ↓3");
    // T115: a zero minimum let the counts vanish without an ellipsis. One em keeps the ellipsis while the branch name shrinks.
    expect(counts.className.split(/\s+/)).toEqual(expect.arrayContaining(["min-w-[1em]", "truncate", "shrink-[1000]"]));
    expect(counts.hasAttribute("title")).toBe(false);
    // 001 plan.md "Icons": the button tooltip gives the full counts on its second line.
    await keyboardFocus(b);
    expect([...document.querySelectorAll('[data-slot="tooltip-content"] > span')].map((s) => text(s))).toEqual(["Switch to another branch.", "2 ahead, 3 behind"]);
    await press(b, "Escape");
    const name = b.querySelector<HTMLElement>('[data-slot="branch-text"]')!;
    expect(name.compareDocumentPosition(counts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(b.getAttribute("aria-label")).toBe("main, 2 ahead, 3 behind");
    // Feature 005: the branch card and the hidden text hold the full name in place of the native title.
    expect(name.getAttribute("title")).toBeNull();
    expect(name.querySelector(".sr-only")!.textContent).toBe("main");
  });

  test("a rebase shows Rebasing", async () => {
    await mountWorkbench(workbench, branchWorld(undefined, { operationState: "rebasing" }));
    expect(text(branchButton()!)).toContain("Rebasing");
  });
});

describe("branch list (FR-008, FR-009, FR-013, SC-003)", () => {
  for (const [name, response, sentence] of [
    ["a failed readBranches names its code", { requestId: fixtureId(0x530), state: "failed", code: "GIT_FAILED" }, "Arbareto cannot read the branches: GIT_FAILED."],
    ["a succeeded readBranches of unknown form names the unknown form (plan D15)", succeeded({}), "The branches did not load: the result has an unknown form."],
  ] as const) {
    test(name, async () => {
      const world = branchWorld();
      world.answers.readBranches = () => response;
      await mountWorkbench(workbench, world);
      await openList();
      expect(text(popup()!)).toContain(sentence);
    });
  }

  test("the list shows local then remote branches, gives the filter the first focus, and ends with New branch… (Ctrl+B)", async () => {
    await mountWorkbench(workbench, branchWorld());
    await openList();
    expect(document.activeElement).toBe(filterField());
    const names = options().map((o) => o.getAttribute("aria-label") ?? text(o));
    expect(names.slice(0, 5).map((n) => n.split(",")[0])).toEqual(["login-form", "main", "signup", "origin/login-page", "origin/main"]);
    expect(options().at(-1)!.getAttribute("aria-label")).toBe("New branch… (Ctrl+B)");
    // The current branch is bold, without the word Current.
    const main = options()[1]!;
    expect(main.querySelector(".font-semibold")?.textContent).toBe("main");
    expect(text(main)).not.toContain("Current");
  });

  test("the option of the current branch states current after the branch name (plan D15 Branch list)", async () => {
    await mountWorkbench(workbench, branchWorld());
    await openList();
    const names = options().map((o) => o.getAttribute("aria-label"));
    expect(names[1]!.startsWith("main, current, local branch, 2 ahead, 3 behind")).toBe(true);
    expect(names.filter((n) => n?.includes(", current,"))).toHaveLength(1);
  });

  test("the group headings scale with the text size and the density, as the rows do, also in the virtual list (225% text)", async () => {
    const m = metrics("compact", 2.25);
    await mountWorkbench(workbench, branchWorld(), undefined, { textScale: 2.25 });
    await openList();
    const headings = [...document.querySelectorAll<HTMLElement>('[data-slot="list-heading"]')];
    expect(headings).toHaveLength(2);
    for (const heading of headings) expect(heading.style.height).toBe(`${m.subgroupHeading}px`);
    await unmountAll();
    // Above 200 rows the list is virtual. Its size estimate counts each heading at the heading height and each option at the row height.
    const many = Array.from({ length: 260 }, (_, i) => local(`topic/${String(i).padStart(3, "0")}`));
    const world = branchWorld();
    world.answers.readBranches = () => succeeded({ entries: [MAIN, ...many, ORIGIN_MAIN] });
    await mountWorkbench(workbench, world, undefined, { textScale: 2.25 });
    await openList();
    const total = document.querySelector<HTMLElement>('[role="listbox"][aria-label="Branches"] > [role="presentation"]')!;
    // Two headings, 262 branches, and New branch….
    expect(total.style.height).toBe(`${2 * m.subgroupHeading + 263 * m.row}px`);
  });

  test("the list follows the D16 geometry: search icon and placeholder, Muted group counts, the current mark, the key column, and 380 px aligned to the button's end (T088)", async () => {
    await mountWorkbench(workbench, branchWorld());
    await openList();
    const field = filterField();
    expect(field.getAttribute("placeholder")).toBe("Find a branch");
    const icon = field.parentElement!.querySelector("svg");
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
    // The headings: "Local branches <n>" and "Remote branches <n>" with the count in Muted text, and the groups named "<heading>, <n>".
    const headings = [...document.querySelectorAll<HTMLElement>('[data-slot="list-heading"]')];
    expect(headings.map(text)).toEqual(["Local branches 3", "Remote branches 2"]);
    for (const heading of headings) expect(heading.querySelector('[data-slot="list-count"]')?.className.split(/\s+/)).toContain("text-muted-text");
    const group = (name: string) => [...document.querySelectorAll<HTMLElement>(`[role="listbox"][aria-label="Branches"] [role="group"][aria-label="${name}"] [role="option"]`)].map((o) => (o.getAttribute("aria-label") ?? "").split(",")[0]);
    expect(group("Local branches, 3")).toEqual(["login-form", "main", "signup"]);
    expect(group("Remote branches, 2")).toEqual(["origin/login-page", "origin/main"]);
    // The current branch shows a check mark that assistive technology skips.
    const marks = options().map((o) => o.querySelector('[data-slot="current-mark"]'));
    expect(marks.map((m) => m?.querySelector("svg") !== null && m?.querySelector("svg") !== undefined)).toEqual([false, true, false, false, false, false]);
    expect(marks[1]!.getAttribute("aria-hidden")).toBe("true");
    // "New branch… (Ctrl+B)" shows its key in a right-aligned Muted column.
    const footer = options().at(-1)!;
    expect(footer.getAttribute("aria-keyshortcuts")).toBe("Control+B");
    const key = footer.querySelector<HTMLElement>('[data-slot="option-key"]')!;
    expect(text(key)).toBe("Ctrl+B");
    expect(key.getAttribute("aria-hidden")).toBe("true");
    expect(key.className.split(/\s+/)).toEqual(expect.arrayContaining(["ml-auto", "text-muted-text"]));
    expect(text(popup()!)).not.toContain("Manage branches");
    // The popover is 380 px wide and aligned to the end of the branch button.
    const content = document.querySelector<HTMLElement>('[data-slot="popover-content"]')!;
    expect(content.className).toContain("w-[min(380px,calc(100vw-32px))]");
    expect(content.getAttribute("data-align")).toBe("end");
  });

  test("No upstream shows in the list and in the accessible names, and never as visible sidebar text (FR-008, 003 FR-020)", async () => {
    await mountWorkbench(workbench, branchWorld());
    await openList();
    const login = options()[0]!;
    expect(text(login)).toContain("No upstream");
    expect(login.getAttribute("aria-label")).toContain("No upstream");
    await press(filterField(), "Escape");
    const row = await sidebarRow("login-form");
    expect(row.getAttribute("aria-label")).toContain("No upstream");
    expect(text(row)).not.toContain("No upstream");
  });

  // Feature 005 T011, spec FR-066: the Workbench passes the newest `readBranches` entries to the sidebar card.
  test("the branch card of a cut sidebar row names the other worktree that holds the branch", async () => {
    await mountWorkbench(workbench, branchWorld());
    const row = await sidebarRow("signup");
    const name = row.querySelector<HTMLElement>('[data-slot="ref-name"]')!;
    Object.defineProperty(name, "clientWidth", { configurable: true, value: 100 });
    Object.defineProperty(name, "scrollWidth", { configurable: true, value: 240 });
    await act(async () => row.focus());
    const card = document.querySelector<HTMLElement>('[data-slot="hover-card-content"]');
    expect(text(card!)).toContain("Checked out in C:\\wt\\sample-signup");
  });

  test("open, type, and Enter switch to the first match on a clean tree: three inputs (SC-003)", async () => {
    const double = await mountWorkbench(workbench, branchWorld());
    await openList();
    await type(filterField(), "LOG");
    expect(options().map((o) => (o.getAttribute("aria-label") ?? text(o)).split(",")[0])).toEqual(["login-form", "origin/login-page", "New branch… (Ctrl+B)"]);
    await press(filterField(), "Enter");
    await settle();
    expect(reviews(double)).toEqual([{ action: "switch", target: { ref: "refs/heads/login-form" }, choice: "keep" }]);
    expect(double.calls.find((c) => c.operation === "runWorkbench")?.args[1]).toEqual({ workbenchToken: TOKEN, start: true });
    // The confirmation never opened.
    expect(text(document.body)).not.toContain("Switch to login-form?");
  });

  test("a branch that another worktree holds offers Open <worktree> instead of a switch", async () => {
    const world = branchWorld();
    world.answers.openWorktree = () => succeeded({});
    const double = await mountWorkbench(workbench, world);
    await openList();
    const signup = options()[2]!;
    expect(text(signup)).toContain("Open C:\\wt\\sample-signup");
    await click(signup);
    expect(double.calls.find((c) => c.operation === "openWorktree")?.args[0]).toEqual({ repositoryId: fixtureId(1), path: "C:\\wt\\sample-signup" });
    expect(double.count("reviewWorkbench")).toBe(0);
  });

  test("in a held branch row, the branch name gets its width first, and the Open <worktree> note shrinks first (T116, plan D15 Rows)", async () => {
    await mountWorkbench(workbench, branchWorld());
    await openList();
    const signup = options()[2]!;
    expect(signup.querySelector("[title]")).toBeNull();
    const note = [...signup.querySelectorAll<HTMLElement>("span")].find((s) => s.textContent === "Open C:\\wt\\sample-signup")!;
    expect(await hoverTooltip(note)).toEqual(["Open C:\\wt\\sample-signup"]);
    // A zero basis: the note takes only the width that the name leaves, so the name never shrinks for it.
    expect(note.className.split(/\s+/)).toEqual(expect.arrayContaining(["flex-1", "min-w-0", "truncate"]));
    const name = [...signup.querySelectorAll("span")].find((s) => s.textContent === "signup")!;
    expect(name.className.split(/\s+/)).not.toContain("flex-1");
    expect(signup.getAttribute("aria-label")).toContain("Open C:\\wt\\sample-signup");
  });

  test("an Open <worktree> that ends UNKNOWN_TARGET shows the D15 worktree text, not the raw code", async () => {
    const world = branchWorld();
    world.answers.openWorktree = () => ({ requestId: fixtureId(0x5fe), state: "failed", code: "UNKNOWN_TARGET", result: {} });
    await mountWorkbench(workbench, world);
    await openList();
    await click(options()[2]!);
    expect(text(document.body)).toContain("Arbareto cannot match this worktree with a fresh worktree list.");
    expect(text(document.body)).not.toContain("UNKNOWN_TARGET");
  });

  test("a remote branch opens the panel with Create local branch and its refspec name, and Check out the commit only", async () => {
    const double = await mountWorkbench(workbench, branchWorld((p) => reviewed("switch", switchPlan({ target: p.target, choice: p.choice }))));
    await openList();
    await click(options()[3]!);
    expect(double.count("reviewWorkbench")).toBe(0);
    expect(text(popup()!)).toContain("Switch to origin/login-page?");
    expect(radio("Create local branch")?.checked).toBe(true);
    expect(document.querySelector<HTMLInputElement>('input[aria-label="Branch name"]')?.value).toBe("login-page");
    expect(radio("Check out the commit only")).toBeDefined();
    await click(radio("Check out the commit only")!);
    expect(text(popup()!)).toContain("No branch. New commits belong to no branch (detached HEAD).");
    await click(radio("Create local branch")!);
    await click(button("Create and switch"));
    expect(reviews(double)[0]).toEqual({ action: "switch", target: { track: { ref: "refs/remotes/origin/login-page", name: "login-page" } }, choice: "keep" });
  });

  test("Check out the commit only refuses when a read moved the branch after the panel opened", async () => {
    const world = branchWorld((p) => reviewed("switch", switchPlan({ target: p.target, choice: p.choice })));
    const double = await mountWorkbench(workbench, world);
    await doubleClick(await sidebarRow("origin/login-page"));
    await click(radio("Check out the commit only")!);
    world.answers.readBranches = () => succeeded({ entries: ENTRIES.map((e) => (e === ORIGIN_LOGIN ? { ...e, oid: oid(10) } : e)) });
    world.refsDigest = "e".repeat(64);
    const reads = double.count("readBranches");
    await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "F5", code: "F5", bubbles: true, cancelable: true })));
    await settle();
    expect(double.count("readBranches")).toBeGreaterThan(reads);
    await click(button("Switch"));
    expect(double.count("reviewWorkbench")).toBe(0);
    expect(popup()).toBeNull();
    expect(text(document.querySelector("footer")!)).toContain("The repository changed before the action started. Arbareto changed nothing. Try again.");
    expect(document.activeElement).toBe(await sidebarRow("origin/login-page"));
  });

  for (const trackedChanges of [0, 2])
    test(`Check out the commit only names the commit after the checkout, with ${trackedChanges} tracked changes`, async () => {
      const double = await mountWorkbench(workbench, branchWorld((p) => reviewed("switch", switchPlan({ target: p.target, choice: p.choice, trackedChanges }))));
      await doubleClick(await sidebarRow("origin/login-page"));
      await click(radio("Check out the commit only")!);
      await click(button("Switch"));
      if (trackedChanges > 0) {
        expect(text(popup()!)).toContain(`Check out commit ${oid(9).slice(0, 12)}?`);
        await click(button("Check out"));
      }
      expect(double.count("runWorkbench")).toBe(1);
      expect(text(document.querySelector("footer")!)).toContain(`Checked out ${oid(9).slice(0, 12)}. HEAD is detached.`);
      expect(text(document.querySelector("footer")!)).not.toContain("Switched to");
    });
});

describe("switch confirmation (FR-009 to FR-011)", () => {
  test("a double-click in the sidebar always opens Switch to <branch>? next to the row with Cancel focused, also on a clean tree", async () => {
    const double = await mountWorkbench(workbench, branchWorld());
    await doubleClick(await sidebarRow("login-form"));
    expect(text(popup()!)).toContain("Switch to login-form?");
    expect(text(document.activeElement!)).toBe("Cancel");
    expect(double.count("runWorkbench")).toBe(0);
    await click(button("Switch"));
    expect(double.count("runWorkbench")).toBe(1);
  });

  test("ignored files that Git replaces show their count before the switch runs, also on a clean tree", async () => {
    const world = branchWorld((p) => reviewed("switch", switchPlan({ choice: p.choice, ignoredReplaced: 2 })));
    world.answers.readSyncSettings = () => succeeded({ ...settings("pull"), switchChoice: "stash" });
    const double = await mountWorkbench(workbench, world);
    await openList();
    await click(options().find((row) => text(row).includes("login-form"))!);
    expect(double.count("runWorkbench")).toBe(0);
    expect(text(popup()!)).toContain("Git replaces 2 ignored files with the files of login-form.");
    await click(button("Switch"));
    expect(double.count("runWorkbench")).toBe(1);
  });

  test("a Keep switch shows the count of ignored files that Git replaces", async () => {
    const double = await mountWorkbench(workbench, branchWorld((p) => reviewed("switch", switchPlan({ choice: p.choice, ignoredReplaced: 1 }))));
    await doubleClick(await sidebarRow("login-form"));
    expect(reviews(double)[0]!.choice).toBe("keep");
    expect(double.count("runWorkbench")).toBe(0);
    expect(text(popup()!)).toContain("Git replaces 1 ignored file with the file of login-form.");
    await click(button("Switch"));
    expect(double.count("runWorkbench")).toBe(1);
  });

  test("a Discard switch whose new review finds a first replaced ignored file shows it and does not run", async () => {
    const double = await mountWorkbench(workbench, branchWorld((p) => reviewed("switch", switchPlan({ trackedChanges: 1, choice: p.choice, ...(p.choice === "keep" ? {} : { ignoredReplaced: 1 }) }))));
    await doubleClick(await sidebarRow("login-form"));
    expect(text(popup()!)).not.toContain("ignored file");
    await click(radio("Discard changes")!);
    await click(button("Discard and switch"));
    expect(double.count("runWorkbench")).toBe(0);
    expect(text(popup()!)).toContain("Git replaces 1 ignored file with the file of login-form.");
    await click(button("Discard and switch"));
    expect(double.count("runWorkbench")).toBe(1);
  });

  // Control: drop `laterUnchecked` in `confirmSwitch` (BranchActions.tsx).
  test("a stash switch whose reapply Arbareto could not check asks first, Cancel runs nothing, and the next confirm runs", async () => {
    const double = await mountWorkbench(workbench, branchWorld((p) => reviewed("switch", switchPlan({ trackedChanges: 1, choice: p.choice, ...(p.choice === "stash" ? { laterUnchecked: true } : {}) }))));
    const ask = async () => {
      await doubleClick(await sidebarRow("login-form"));
      await click(radio("Stash and reapply")!);
      await click(button("Switch", popup()!));
      expect(text(popup()!)).toContain(UNCHECKED);
      expect(double.count("runWorkbench")).toBe(0);
    };
    await ask();
    await click(button("Cancel", popup()!));
    expect(popup()).toBeNull();
    expect(double.count("runWorkbench")).toBe(0);
    await ask();
    await click(button("Switch", popup()!));
    expect(double.count("runWorkbench")).toBe(1);
  });

  test("tracked changes show the count and three choices, the stored switchChoice preselects, and Discard changes the button and states FR-011", async () => {
    const world = branchWorld((p) => reviewed("switch", switchPlan({ trackedChanges: 4, choice: p.choice })));
    world.answers.readSyncSettings = () => succeeded({ ...settings("pull"), switchChoice: "stash" });
    const double = await mountWorkbench(workbench, world);
    await doubleClick(await sidebarRow("login-form"));
    expect(reviews(double)[0]!.choice).toBe("stash");
    const shown = text(popup()!);
    expect(shown).toContain("You have 4 changes to tracked files.");
    expect(shown).toContain("Default");
    for (const label of ["Keep changes", "Stash and reapply", "Discard changes"]) expect(radio(label)).toBeDefined();
    expect(radio("Stash and reapply")!.checked).toBe(true);
    expect(radio("Discard changes")!.checked).toBe(false);
    expect(shown).not.toContain("Don't ask again");
    await click(radio("Discard changes")!);
    expect(buttons("Discard and switch")).toHaveLength(1);
    expect(text(popup()!)).toContain("Delete changes to tracked files. Untracked files stay. You cannot undo this.");
    await click(button("Discard and switch"));
    expect(reviews(double).at(-1)!.choice).toBe("discard");
    expect(double.count("runWorkbench")).toBe(1);
  });

  test("a preselected Stash and reapply that would lose a hidden edit shows its reason, and the other choices stay available", async () => {
    const world = branchWorld((p) => (p.choice === "stash" ? { requestId: fixtureId(0x5ff), state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "index-flag", files: [{ path: btoa("local.txt"), reason: "index-flag" }], more: 0 } } : reviewed("switch", switchPlan({ trackedChanges: 1, choice: p.choice }))));
    world.answers.readSyncSettings = () => succeeded({ ...settings("pull"), switchChoice: "stash" });
    const double = await mountWorkbench(workbench, world);
    await doubleClick(await sidebarRow("login-form"));
    expect(text(popup()!)).toContain("The stash would not keep your changes in local.txt");
    expect(radio("Stash and reapply")!.checked).toBe(true);
    await click(radio("Keep changes")!);
    expect(text(popup()!)).not.toContain("The stash would not keep");
    await click(button("Switch", popup()!));
    expect(reviews(double).at(-1)!.choice).toBe("keep");
    expect(double.count("runWorkbench")).toBe(1);
  });

  test("a submodule in the way refuses Keep on a clean tree, and the window names it", async () => {
    const world = branchWorld(() => ({ requestId: fixtureId(0x5ff), state: "rejected", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths: ["lib/sub"], more: 0 } }));
    const double = await mountWorkbench(workbench, world);
    await doubleClick(await sidebarRow("login-form"));
    expect(reviews(double)[0]!.choice).toBe("keep");
    expect(text(document.body)).toContain("Git would overwrite or delete these paths: lib/sub.");
    expect(double.count("runWorkbench")).toBe(0);
  });

  test("an untracked file in the way refuses Discard and names the file", async () => {
    const world = branchWorld((p) => (p.choice === "discard" ? { requestId: fixtureId(0x5ff), state: "rejected", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths: ["build/out.txt"], more: 0 } } : reviewed("switch", switchPlan({ trackedChanges: 1, choice: p.choice }))));
    const double = await mountWorkbench(workbench, world);
    await doubleClick(await sidebarRow("login-form"));
    await click(radio("Discard changes")!);
    await click(button("Discard and switch"));
    expect(text(popup()!)).toContain("build/out.txt");
    expect(double.count("runWorkbench")).toBe(0);
  });
});

describe("a changed review before the run (FR-011, data safety)", () => {
  test("a Discard switch whose new review finds other tracked changes shows the new plan and does not run", async () => {
    let tracked = 1;
    const double = await mountWorkbench(workbench, branchWorld((p) => reviewed("switch", switchPlan({ trackedChanges: tracked, choice: p.choice }))));
    await doubleClick(await sidebarRow("login-form"));
    expect(text(popup()!)).toContain("You have 1 change to tracked files.");
    await click(radio("Discard changes")!);
    tracked = 5;
    await click(button("Discard and switch"));
    expect(reviews(double).at(-1)!.choice).toBe("discard");
    expect(double.count("runWorkbench")).toBe(0);
    expect(text(popup()!)).toContain("You have 5 changes to tracked files.");
    expect(radio("Discard changes")!.checked).toBe(true);
    await click(button("Discard and switch"));
    expect(double.count("runWorkbench")).toBe(1);
  });

  test("a Discard switch whose new review finds other files with the same count does not run", async () => {
    let digest = "a".repeat(64);
    const double = await mountWorkbench(workbench, branchWorld((p) => reviewed("switch", switchPlan({ trackedChanges: 1, trackedDigest: digest, choice: p.choice }))));
    await doubleClick(await sidebarRow("login-form"));
    await click(radio("Discard changes")!);
    digest = "b".repeat(64);
    await click(button("Discard and switch"));
    expect(double.count("runWorkbench")).toBe(0);
    expect(text(popup()!)).toContain("The files changed after the status read. Arbareto changed nothing. Check the changes, then try again.");
  });

  test("a new review that finds an unreachable commit shows it before the run", async () => {
    let unreachable: string | null = null;
    const double = await mountWorkbench(workbench, branchWorld((p) => reviewed("switch", switchPlan({ trackedChanges: 2, unreachable, choice: p.choice }))));
    await doubleClick(await sidebarRow("login-form"));
    await click(radio("Discard changes")!);
    unreachable = oid(7);
    await click(button("Discard and switch"));
    expect(double.count("runWorkbench")).toBe(0);
    expect(text(popup()!)).toContain(`Commit ${oid(7).slice(0, 12)} is on no branch.`);
  });

  test("after a failed readSyncSettings, no choice shows the Default tag", async () => {
    const world = branchWorld((p) => reviewed("switch", switchPlan({ trackedChanges: 2, choice: p.choice })));
    world.answers.readSyncSettings = () => ({ requestId: fixtureId(0x520), state: "rejected", code: "SERVICE_UNAVAILABLE" });
    await mountWorkbench(workbench, world);
    await doubleClick(await sidebarRow("login-form"));
    expect(text(popup()!)).toContain("You have 2 changes to tracked files.");
    expect(text(popup()!)).not.toContain("Default");
  });
});

describe("keys during IME composition and the keyboard path to the history labels", () => {
  test("Ctrl+. during an IME composition does nothing on a branch row", async () => {
    const double = await mountWorkbench(workbench, branchWorld());
    const row = await sidebarRow("login-form");
    await act(async () => row.focus());
    await press(row, ".", { ctrlKey: true, isComposing: true });
    expect(double.count("reviewWorkbench")).toBe(0);
  });

  test("Enter during an IME composition in the branch name field creates and renames nothing", async () => {
    const double = await mountWorkbench(workbench, branchWorld());
    for (const item of ["Create branch here…", "Rename…"]) {
      await contextMenu(await sidebarRow("login-form"));
      await click(openMenuItems().find((i) => itemLabel(i) === item)!);
      const name = popup()!.querySelector<HTMLInputElement>('input:not([type="checkbox"])')!;
      await type(name, "topic");
      await press(name, "Enter", { isComposing: true });
      expect(double.count("reviewWorkbench")).toBe(0);
      await press(name, "Escape");
    }
  });

  test("ArrowDown and ArrowUp during an IME composition in the Upstream filter keep the selected row", async () => {
    await mountWorkbench(workbench, branchWorld((p) => succeeded({ action: "set-upstream", plan: { branch: p.branch, upstream: "", remote: null, merge: null, remoteMissing: false, chosen: null } })));
    await contextMenu(await sidebarRow("login-form"));
    await click(openMenuItems().find((i) => itemLabel(i) === "Set upstream…")!);
    const filter = document.querySelector<HTMLInputElement>('[data-slot="upstream-panel"] input[type="search"]')!;
    const row = () => filter.getAttribute("aria-activedescendant");
    const first = row();
    await press(filter, "ArrowDown", { isComposing: true });
    expect(row()).toBe(first);
    await press(filter, "ArrowDown");
    const second = row();
    expect(second === first).toBe(false);
    await press(filter, "ArrowUp", { isComposing: true });
    expect(row()).toBe(second);
  });

  test("Ctrl+B during an IME composition does nothing on a history row", async () => {
    await mountWorkbench(workbench, branchWorld());
    const row = document.querySelector('[data-slot="row-labels"] .chip[data-kind="branch"]')!.closest<HTMLElement>('[role="option"]')!;
    await click(row);
    const list = row.closest<HTMLElement>('[role="listbox"]')!;
    await press(list, "b", { ctrlKey: true, isComposing: true });
    expect(document.querySelector('input[aria-label="Branch name"]')).toBeNull();
    await press(list, "b", { ctrlKey: true });
    expect(document.querySelector('input[aria-label="Branch name"]')).not.toBeNull();
  });

  for (const [name, init] of [
    ["Shift+F10", { key: "F10", shiftKey: true }],
    ["the Menu key", { key: "ContextMenu" }],
  ] as const) {
    // Feature 010 plan.md R3: the key opens the branch menu only after Right makes a label active.
    test(`${name} on a history row opens the branch menu of its active branch label`, async () => {
      await mountWorkbench(workbench, branchWorld());
      const chip = document.querySelector<HTMLElement>('[data-slot="row-labels"] .chip[data-kind="branch"]')!;
      const row = chip.closest<HTMLElement>('[role="option"]')!;
      await click(row);
      await press(row.closest('[role="listbox"]')!, "ArrowRight");
      await press(row.closest('[role="listbox"]')!, init.key, init);
      expect(openMenuItems().map(itemLabel)[0]).toBe("Switch");
      expect(document.querySelector('[data-slot="dropdown-menu-content"]')!.getAttribute("aria-label")).toBe(`Actions for ${text(chip.querySelector("[data-chip-name]")!)}`);
    });

    test(`${name} on a sidebar branch row moves the focus to the first menu item, so the focus outline shows (D16)`, async () => {
      await mountWorkbench(workbench, branchWorld());
      const row = await sidebarRow("login-form");
      await act(async () => row.focus());
      await press(row, init.key, init);
      await settle();
      expect(document.activeElement).toBe(openMenuItems()[0]!);
    });

    test(`${name} on a history row moves the focus to the first menu item, so the focus outline shows (D16)`, async () => {
      await mountWorkbench(workbench, branchWorld());
      const row = document.querySelector('[data-slot="row-labels"] .chip[data-kind="branch"]')!.closest<HTMLElement>('[role="option"]')!;
      await click(row);
      await press(row.closest('[role="listbox"]')!, init.key, init);
      await settle();
      expect(document.activeElement).toBe(openMenuItems()[0]!);
    });
  }
});

describe("the menu of each label on a History row with several branch labels (FR-014, SC-014, T101)", () => {
  /** A world whose row 0 carries the labels `main` and `feature/login`, and whose row 1 carries `old`. */
  function labelsWorld(): World {
    const world = branchWorld();
    world.branches = [
      { name: "feature/login", objectId: oid(1), upstream: null, upstreamObjectId: null, track: { state: "none" }, current: false },
      { name: "main", objectId: oid(1), upstream: null, upstreamObjectId: null, track: { state: "none" }, current: true },
      { name: "old", objectId: oid(2), upstream: null, upstreamObjectId: null, track: { state: "none" }, current: false },
    ];
    world.answers.readBranches = () => succeeded({ entries: [local("feature/login", { oid: oid(1) }), local("main", { oid: oid(1), current: true }), local("old", { oid: oid(2) })] });
    return world;
  }
  const historyList = () => document.querySelector<HTMLElement>("[data-history-list]")!;
  const menuName = () => document.querySelector('[data-slot="dropdown-menu-content"]')?.getAttribute("aria-label") ?? null;
  const activeChip = () => [...document.querySelectorAll<HTMLElement>('[data-slot="row-labels"] .chip[data-label-active]')].map((c) => text(c.querySelector("[data-chip-name]")!));
  const status = () => text(historyList().parentElement!.querySelector('p[role="status"]')!);
  async function selectRow0() {
    const chip = [...document.querySelectorAll<HTMLElement>('[data-slot="row-labels"] .chip[data-kind="branch"]')].find((c) => text(c.querySelector("[data-chip-name]")!) === "main")!;
    await click(chip.closest<HTMLElement>('[role="option"]')!);
    await act(async () => historyList().focus());
  }

  // Feature 010 plan.md D1 and R3: no label is active until Right moves to one. Shift+F10 then opens the commit menu.
  test("Right and Left move the active label, and Shift+F10 opens the menu of the active label; the list stays one Tab stop", async () => {
    await mountWorkbench(workbench, labelsWorld());
    await selectRow0();
    const list = historyList();
    // The row orders its labels as Git lists them: `feature/login`, then `main`.
    const names = [...document.querySelectorAll<HTMLElement>('[data-row-id] [data-slot="row-labels"] .chip[data-kind="branch"]')].slice(0, 2).map((c) => text(c.querySelector("[data-chip-name]")!));
    expect(names).toEqual(["feature/login", "main"]);
    expect(activeChip()).toEqual([]);
    await press(list, "F10", { shiftKey: true });
    expect(menuName()).toBe(`Actions for commit ${oid(1).slice(0, 12)}`);
    await press(document.activeElement!, "Escape");
    await act(async () => list.focus());
    await press(list, "ArrowRight");
    expect(activeChip()).toEqual(["feature/login"]);
    expect(status()).toContain("feature/login, branch label 1 of 2.");
    await press(list, "ArrowRight");
    expect(activeChip()).toEqual(["main"]);
    expect(status()).toContain("main, branch label 2 of 2.");
    expect(document.activeElement).toBe(list);
    await press(list, "ContextMenu");
    expect(menuName()).toBe("Actions for main");
    await press(document.activeElement!, "Escape");
    await act(async () => list.focus());
    // Right stops at the last label. Left goes back to the first one, then to no label.
    await press(list, "ArrowRight");
    expect(activeChip()).toEqual(["main"]);
    await press(list, "ArrowLeft");
    expect(activeChip()).toEqual(["feature/login"]);
    await press(list, "F10", { shiftKey: true });
    expect(menuName()).toBe("Actions for feature/login");
    await press(document.activeElement!, "Escape");
    await act(async () => list.focus());
    await press(list, "ArrowLeft");
    expect(activeChip()).toEqual([]);
    expect(status()).toContain(`Commit ${oid(1).slice(0, 12)}.`);
    await press(list, "F10", { shiftKey: true });
    expect(menuName()).toBe(`Actions for commit ${oid(1).slice(0, 12)}`);
    // No label is a Tab stop.
    for (const chip of document.querySelectorAll('[data-slot="row-labels"] .chip')) expect(chip.hasAttribute("tabindex")).toBe(false);
  });

  // Two ref names with invalid UTF-8 can decode to one shown name.
  test("Right and Left pass two labels of one kind and one shown name", async () => {
    const world = labelsWorld();
    world.branches.splice(1, 0, { ...world.branches[0]! });
    await mountWorkbench(workbench, world);
    await selectRow0();
    const seen: (string | undefined)[] = [];
    for (const key of ["ArrowRight", "ArrowRight", "ArrowRight", "ArrowLeft", "ArrowLeft", "ArrowLeft"]) {
      await press(historyList(), key);
      seen.push(/label \d of \d/.exec(status())?.[0]);
    }
    expect(seen).toEqual(["label 1 of 3", "label 2 of 3", "label 3 of 3", "label 2 of 3", "label 1 of 3", undefined]);
  });

  test("a new selected row starts with no active label", async () => {
    await mountWorkbench(workbench, labelsWorld());
    await selectRow0();
    const list = historyList();
    await press(list, "ArrowRight");
    await press(list, "ArrowRight");
    expect(activeChip()).toEqual(["main"]);
    await press(list, "ArrowDown");
    expect(activeChip()).toEqual([]);
    await press(list, "ArrowUp");
    expect(activeChip()).toEqual([]);
    await press(list, "F10", { shiftKey: true });
    expect(menuName()).toBe(`Actions for commit ${oid(1).slice(0, 12)}`);
    await press(document.activeElement!, "Escape");
    await act(async () => list.focus());
    await press(list, "ArrowRight");
    await press(list, "F10", { shiftKey: true });
    expect(menuName()).toBe("Actions for feature/login");
  });
});

describe("virtual branch list (FR-086, SC-007, T100)", () => {
  // The case presses 253 keys over 252 options in happy-dom: about 2.3 s alone and up to 5 s in a loaded run, near the 5 s Bun default.
  test("more than 200 branches create only the options near the view, the arrow keys reach the last option, and each option states its position and set size", async () => {
    const restore = sizeSwitcherList(300);
    try {
      const names = Array.from({ length: 250 }, (_, i) => `b${String(i).padStart(3, "0")}`);
      const world = branchWorld();
      world.answers.readBranches = () => succeeded({ entries: [...names.map((n) => local(n)), ORIGIN_MAIN] });
      await mountWorkbench(workbench, world);
      await openList();
      const bounded = () => expect(options().length).toBeLessThan(60);
      bounded();
      const field = filterField();
      const active = () => document.getElementById(field.getAttribute("aria-activedescendant") ?? "");
      const place = (o: Element | null) => [o?.getAttribute("aria-label")?.split(",")[0], o?.getAttribute("aria-posinset"), o?.getAttribute("aria-setsize")];
      expect(place(active())).toEqual(["b000", "1", "250"]);
      // 250 local branches, 1 remote branch, and New branch… make 252 options.
      for (let i = 0; i < 251; i++) await act(async () => void field.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })));
      await settle();
      expect(place(active())).toEqual(["New branch… (Ctrl+B)", "1", "1"]);
      bounded();
      await press(field, "ArrowUp");
      expect(place(active())).toEqual(["origin/main", "1", "1"]);
      await press(field, "ArrowUp");
      expect(place(active())).toEqual(["b249", "250", "250"]);
      expect(active()!.closest('[role="group"]')?.getAttribute("aria-label")).toBe("Local branches, 250");
      bounded();
    } finally {
      restore();
    }
  }, 30_000);
});

describe("branch context menu (FR-014, FR-017, FR-020, 002 FR-049)", () => {
  test("a local branch menu holds the FR-014 items in order, each named by its label only, with its key", async () => {
    await mountWorkbench(workbench, branchWorld());
    await contextMenu(await sidebarRow("login-form"));
    const items = openMenuItems();
    expect(items.map(itemLabel)).toEqual(["Switch", "Merge into current branch (main)…", "Rebase current branch (main) onto login-form…", "Create branch here…", "Add worktree for this branch…", "Compare with current branch (main)", "Rename…", "Set upstream…", "Delete…", "Delete branches merged into login-form…", "Push", "Create pull request", "Copy branch name", "Show only this branch's history"]);
    expect(items.map((i) => i.getAttribute("aria-keyshortcuts"))).toEqual(["Control+.", "Control+M", "Control+Shift+E", "Control+B", null, null, "F2", null, "Delete", null, null, null, null, null]);
    for (const item of items) expect(item.hasAttribute("aria-label")).toBe(false);
    for (const key of document.querySelectorAll('[data-slot="dropdown-menu-content"] [data-slot$="shortcut"]')) expect(key.getAttribute("aria-hidden")).toBe("true");
    // Push on another branch stays focusable and states its reason.
    const push = items[10]!;
    expect(text(document.getElementById(push.getAttribute("aria-describedby")!)!)).toBe("Push sends the current branch only.");
  });

  test("the menu groups and icons follow D16, with a separator between groups (T089)", async () => {
    const groups = () =>
      [...document.querySelectorAll('[data-slot="dropdown-menu-content"] [data-slot="dropdown-menu-group"]')].map((g) => [...g.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(itemLabel));
    const separators = () => document.querySelectorAll('[data-slot="dropdown-menu-content"] [data-slot="dropdown-menu-separator"]').length;
    await mountWorkbench(workbench, branchWorld());
    await contextMenu(await sidebarRow("login-form"));
    expect(groups()).toEqual([
      ["Switch", "Merge into current branch (main)…", "Rebase current branch (main) onto login-form…"],
      // Feature 017 plan D1: G30 follows Rename…, and G20 follows Delete…. Feature 016 spec FR-031: the compare item follows Add worktree for this branch….
      ["Create branch here…", "Add worktree for this branch…", "Compare with current branch (main)", "Rename…", "Set upstream…", "Delete…", "Delete branches merged into login-form…"],
      // Feature 018 plan D6: Create pull request follows Push.
      ["Push", "Create pull request", "Copy branch name"],
      // Feature 019 FR-051 and plan.md D12 "Menu icons".
      ["Show only this branch's history"],
    ]);
    expect(separators()).toBe(3);
    for (const item of openMenuItems()) expect(item.querySelector('[data-slot="menu-icon"] svg')).not.toBeNull();
    // Push on another branch states its reason inside the item line.
    const push = openMenuItems().find((i) => itemLabel(i) === "Push")!;
    expect(push.contains(document.getElementById(push.getAttribute("aria-describedby")!))).toBe(true);
    await press(document.activeElement!, "Escape");
    await contextMenu(await sidebarRow("origin/login-page"));
    // Feature 011 plan D1: group 2 of a remote-tracking branch ends with Delete remote branch….
    expect(groups()).toEqual([["Switch", "Merge into current branch (main)…", "Rebase current branch (main) onto origin/login-page…"], ["Create branch here…", "Add worktree for this branch…", "Compare with current branch (main)", "Delete remote branch…", "Delete branches merged into origin/login-page…"], ["Copy branch name"], ["Show only this branch's history"]]);
  });

  test("a remote branch menu holds the FR-014 subset", async () => {
    await mountWorkbench(workbench, branchWorld());
    await contextMenu(await sidebarRow("origin/login-page"));
    expect(openMenuItems().map(itemLabel)).toEqual(["Switch", "Merge into current branch (main)…", "Rebase current branch (main) onto origin/login-page…", "Create branch here…", "Add worktree for this branch…", "Compare with current branch (main)", "Delete remote branch…", "Delete branches merged into origin/login-page…", "Copy branch name", "Show only this branch's history"]);
  });

  test("the current branch keeps Show only this branch's history, and its unavailable items state their reasons", async () => {
    await mountWorkbench(workbench, branchWorld());
    await contextMenu(await sidebarRow("main"));
    const items = openMenuItems();
    expect(items.map(itemLabel)).toContain("Show only this branch's history");
    // Feature 019 plan.md D12 "Menu icons" (user decision 2026-12-14): the 002 item shows list-filter.
    const only = items.find((i) => itemLabel(i) === "Show only this branch's history")!;
    const paths = (icon: unknown) => (icon as [string, Record<string, string>][]).map(([, attrs]) => attrs.d).filter(Boolean);
    expect([...only.querySelectorAll('[data-slot="menu-icon"] path')].map((p) => p.getAttribute("d"))).toEqual(paths(ListFilterIcon));
    const reason = (label: string) => {
      const item = items.find((i) => itemLabel(i) === label)!;
      const id = item.getAttribute("aria-describedby");
      return id === null ? null : text(document.getElementById(id)!);
    };
    expect(reason("Switch")).toBe("main is the current branch.");
    expect(reason("Delete…")).toBe("You cannot delete the current branch. Switch to another branch first.");
  });

  // Feature 019 plan.md D9 and FR-051 at the merge of features 017 and 019: the 017 tag menu keeps its G4a name and ends with the 019 group.
  test("a tag row menu holds the feature 017 items, then the feature 019 group with its icon", async () => {
    await mountWorkbench(workbench, tagWorld());
    await contextMenu(await sidebarRow("v1.0"));
    const menu = document.querySelector<HTMLElement>('[data-slot="dropdown-menu-content"]:not([data-closed])')!;
    expect(menu.getAttribute("aria-label")).toBe("Actions for tag v1.0");
    const groups = [...menu.querySelectorAll('[data-slot="dropdown-menu-group"]')].map((g) => [...g.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(itemLabel));
    expect(groups).toEqual([["Push tag…", "Delete tag…", "Delete tag on remote…"], ["Copy tag name"], ["Show only this tag's history"]]);
    const paths = (icon: unknown) => (icon as [string, Record<string, string>][]).map(([, attrs]) => attrs.d).filter(Boolean);
    const only = openMenuItems().at(-1)!;
    expect([...only.querySelectorAll('[data-slot="menu-icon"] path')].map((p) => p.getAttribute("d"))).toEqual(paths(ListFilterIcon));
  });

  test("Delete is unavailable for a branch that another worktree holds (FR-017)", async () => {
    await mountWorkbench(workbench, branchWorld());
    await contextMenu(await sidebarRow("signup"));
    const item = openMenuItems().find((i) => itemLabel(i) === "Delete…")!;
    expect(text(document.getElementById(item.getAttribute("aria-describedby")!)!)).toBe("The worktree C:\\wt\\sample-signup holds this branch. Open that worktree, or remove it first.");
  });

  test("Add worktree for this branch has the worktree icon and no key, and states the D15 reasons (FR-014, FR-052, T128)", async () => {
    const world = branchWorld();
    world.answers.readBranches = () => succeeded({ entries: [...ENTRIES, remote("origin/signup", { localName: "signup" })] });
    const double = await mountWorkbench(workbench, world);
    const reason = async (row: string) => {
      await contextMenu(await sidebarRow(row));
      const item = openMenuItems().find((i) => itemLabel(i) === "Add worktree for this branch…")!;
      expect(item.querySelector('[data-slot="menu-icon"] svg')).not.toBeNull();
      expect(item.getAttribute("aria-keyshortcuts")).toBeNull();
      const id = item.getAttribute("aria-describedby");
      const out = id === null ? null : text(document.getElementById(id)!);
      await press(document.activeElement!, "Escape");
      return out;
    };
    const held = "The worktree C:\\wt\\sample-signup holds this branch. Open that worktree, or remove it first.";
    expect(await reason("main")).toBe("This worktree holds the branch. Git allows each branch in one worktree only.");
    expect(await reason("signup")).toBe(held);
    expect(await reason("origin/main")).toBe("No refspec of exactly one remote maps this branch, so Git cannot set up tracking.");
    expect(await reason("origin/signup")).toBe(held);
    expect(await reason("login-form")).toBeNull();
    expect(await reason("origin/login-page")).toBeNull();
    expect(double.count("reviewWorkbench")).toBe(0);
  });

  test("Copy branch name writes the short name (FR-020)", async () => {
    const written: string[] = [];
    Object.defineProperty(globalThis.navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => void written.push(value) } });
    await mountWorkbench(workbench, branchWorld());
    await contextMenu(await sidebarRow("origin/login-page"));
    await click(openMenuItems().find((i) => itemLabel(i) === "Copy branch name")!);
    expect(written).toEqual(["origin/login-page"]);
  });

  test("Ctrl+. on a focused branch row starts the switch (D15 map)", async () => {
    const double = await mountWorkbench(workbench, branchWorld());
    const row = await sidebarRow("login-form");
    await act(async () => row.focus());
    await press(row, ".", { ctrlKey: true });
    expect(reviews(double)[0]).toEqual({ action: "switch", target: { ref: "refs/heads/login-form" }, choice: "keep" });
  });

  test("a branch label in the history opens the same menu", async () => {
    await mountWorkbench(workbench, branchWorld());
    const chip = document.querySelector('[data-slot="row-labels"] .chip[data-kind="branch"]');
    expect(chip).not.toBeNull();
    await contextMenu(chip!);
    expect(openMenuItems().map(itemLabel)[0]).toBe("Switch");
    expect(openMenuItems().map(itemLabel)).toContain("Add worktree for this branch…");
    expect(openMenuItems().map(itemLabel)).toContain("Show only this branch's history");
  });
});

describe("docked panel height (plan D15 \"Docked panel\", T090)", () => {
  test("a Merge panel docks at its content height, at most 60% of the work area, and only its content scrolls", async () => {
    await mountWorkbench(workbench, branchWorld(() => new Promise(() => {})));
    await contextMenu(await sidebarRow("login-form"));
    await click(openMenuItems().find((i) => itemLabel(i) === "Merge into current branch (main)…")!);
    const dock = document.querySelector<HTMLElement>('section[aria-label="Dock"]')!;
    const panel = dock.querySelector<HTMLElement>("section[aria-labelledby]")!;
    expect(panel).not.toBeNull();
    const profile = document.querySelector("[data-profile]")!.getAttribute("data-profile");
    const client = { width: window.innerWidth, height: window.innerHeight };
    const workArea = profile === "constrained" ? client.height : workAreaHeight(client, 1, "compact");
    // 001 plan.md "Constrained sizes": the Dock shrinks so that the history list keeps its heading and one row.
    expect(dock.style.flex).toBe(profile === "constrained" ? "0 1 auto" : "0 0 auto");
    expect(dock.style.maxHeight).toBe(`${0.6 * workArea}px`);
    // The panel takes its content height. Only its content scrolls, so the head and the foot stay visible.
    expect(panel.className.split(/\s+/)).not.toContain("h-full");
    const body = panel.querySelector<HTMLElement>('[data-slot="panel-body"]')!;
    expect(body.className.split(/\s+/)).toEqual(expect.arrayContaining(["min-h-[calc(1lh+24px)]", "overflow-auto"]));
    expect(body.className.split(/\s+/)).not.toContain("flex-1");
  });
});

describe("branch dialogs (FR-015 to FR-019)", () => {
  test("the delete confirmation states the count and the HEAD reflog sentence, with Cancel first", async () => {
    const double = await mountWorkbench(workbench, branchWorld(() => reviewed("delete-branch", { ref: "refs/heads/login-form", oid: oid(4), onlyHere: 2, reflogKeeps: true, heldBy: null, current: false })));
    const row = await sidebarRow("login-form");
    await act(async () => row.focus());
    await press(row, "Delete");
    await settle();
    expect(reviews(double)[0]).toEqual({ action: "delete-branch", ref: "refs/heads/login-form" });
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(text(dialog)).toContain("login-form has 2 commits that no other branch has. Deleting the branch loses them.");
    expect(text(dialog)).toContain(`Git's HEAD reflog keeps commit ${oid(4).slice(0, 12)} for a limited time.`);
    expect(text(document.activeElement!)).toBe("Cancel");
    await click(button("Cancel"));
    expect(double.count("runWorkbench")).toBe(0);
  });

  test("a branch that the others hold loses no commit, and no reflog keeps its tip", async () => {
    await mountWorkbench(workbench, branchWorld(() => reviewed("delete-branch", { ref: "refs/heads/login-form", oid: oid(4), onlyHere: 0, reflogKeeps: false, heldBy: null, current: false })));
    await contextMenu(await sidebarRow("login-form"));
    await click(openMenuItems().find((i) => itemLabel(i) === "Delete…")!);
    const dialog = text(document.querySelector('[role="dialog"]')!);
    expect(dialog).toContain("Deleting login-form loses no commit.");
    expect(dialog).toContain(`No reflog keeps commit ${oid(4).slice(0, 12)} after the delete.`);
  });

  test("New branch… takes a name, Switch to the new branch starts checked, and a refused name shows its reason", async () => {
    const double = await mountWorkbench(workbench, branchWorld(() => ({ requestId: fixtureId(0x5ff), state: "rejected", code: "WORKBENCH_UNAVAILABLE", result: { reason: "reserved-name" } })));
    await openList();
    await click(options().at(-1)!);
    const field = document.querySelector<HTMLInputElement>('input[aria-label="Branch name"]')!;
    expect(document.activeElement).toBe(field);
    expect(document.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
    await type(field, "@");
    await click(button("Create"));
    expect(reviews(double)[0]).toEqual({ action: "create-branch", name: "@", start: oid(1), switchTo: true });
    expect(text(popup()!)).toContain("Git reads @ as HEAD. Use another branch name.");
    expect(double.count("runWorkbench")).toBe(0);
  });

  test("a new branch asks before Git replaces ignored files, and Cancel has the first focus", async () => {
    const double = await mountWorkbench(workbench, branchWorld(() => reviewed("create-branch", { name: "topic", start: oid(1), switchTo: true, ignoredReplaced: 2 })));
    const create = async () => {
      await openList();
      await click(options().at(-1)!);
      await type(document.querySelector<HTMLInputElement>('input[aria-label="Branch name"]')!, "topic");
      await click(button("Create"));
      await settle();
      return document.querySelector<HTMLElement>('[role="dialog"]:has(.danger-button)')!;
    };
    const dialog = await create();
    expect(text(dialog)).toContain("Git replaces 2 ignored files with the files of topic.");
    expect(text(document.activeElement!)).toBe("Cancel");
    await click(button("Cancel", dialog));
    expect(double.count("runWorkbench")).toBe(0);
    await click(button("Create", await create()));
    expect(double.count("runWorkbench")).toBe(1);
  });

  test("a new branch with nothing in the way runs with no question", async () => {
    const double = await mountWorkbench(workbench, branchWorld(() => reviewed("create-branch", { name: "topic", start: oid(1), switchTo: true })));
    await openList();
    await click(options().at(-1)!);
    await type(document.querySelector<HTMLInputElement>('input[aria-label="Branch name"]')!, "topic");
    await click(button("Create"));
    expect(double.count("runWorkbench")).toBe(1);
  });

  test("F2 opens Rename with the current name", async () => {
    const double = await mountWorkbench(workbench, branchWorld(() => reviewed("rename-branch", { ref: "refs/heads/login-form", oid: oid(4), name: "login-ui" })));
    const row = await sidebarRow("login-form");
    await act(async () => row.focus());
    await press(row, "F2");
    const field = document.querySelector<HTMLInputElement>('input[aria-label="New name"]')!;
    expect(field.value).toBe("login-form");
    await type(field, "login-ui");
    await click(button("Rename"));
    expect(reviews(double)[0]).toEqual({ action: "rename-branch", ref: "refs/heads/login-form", name: "login-ui" });
    expect(double.count("runWorkbench")).toBe(1);
  });
});

describe("refusal texts (contract Δ9, plan D3, D4, D15)", () => {
  const refused = (code: string, result: Record<string, unknown>) => refusalText({ requestId: fixtureId(0x5ff), state: "rejected", code, result } as never, "login-form");
  test("each reason gives its D15 text", () => {
    expect(refused("UNTRACKED_IN_WAY", { reason: "untracked-in-way", paths: ["a.txt", "b/c.txt"], more: 3 })).toBe("Git would overwrite or delete these paths: a.txt, b/c.txt, and 3 more.");
    expect(refused("UNTRACKED_IN_WAY", { reason: "untracked-in-way", paths: ["a\u202eb.txt"], more: 0 })).toBe("Git would overwrite or delete these paths: a\\u{202E}b.txt.");
    expect(refused("WORKBENCH_UNAVAILABLE", { reason: "no-tracking-refspec" })).toBe("No refspec of a remote maps this branch, so Git cannot set up tracking. Check out the commit only.");
    expect(refused("WORKBENCH_UNAVAILABLE", { reason: "several-tracking-remotes", remotes: ["origin", "fork"] })).toBe("The refspecs of origin, fork map this branch, so Git cannot set up tracking. Check out the commit only.");
    expect(refused("WORKBENCH_UNAVAILABLE", { reason: "unreadable" })).toBe("Arbareto cannot read a path that the switch writes, so Discard is unavailable.");
    expect(refused("WORKBENCH_UNAVAILABLE", { reason: "limit" })).toBe("The switch has too many paths for the check of untracked files, so Discard is unavailable.");
    expect(refused("WORKBENCH_UNAVAILABLE", { reason: "path" })).toBe("A path that the switch writes starts with a colon, so Discard is unavailable.");
    expect(refused("WORKBENCH_UNAVAILABLE", { reason: "same-branch" })).toBe("login-form is the current branch.");
    expect(refused("WORKBENCH_UNAVAILABLE", { reason: "unborn" })).toBe("The current branch has no commit yet. Git can stash only after the first commit.");
    expect(refused("WORKBENCH_UNAVAILABLE", { reason: "reserved-name" })).toBe("Git reads @ as HEAD. Use another branch name.");
    expect(refused("WORKBENCH_UNAVAILABLE", { reason: "invalid-name" })).toBe("Git does not accept this branch name.");
    expect(refused("WORKBENCH_UNAVAILABLE", { reason: "config-in-include" })).toBe("An included configuration file sets branch.login-form. Git cannot remove that setting here, so delete the branch in a terminal.");
    expect(refused("WORKBENCH_UNAVAILABLE", { reason: "letter-case" })).toBe("Another branch has the name login-form in other letter case. Both share one file, so Git would remove both. Run git pack-refs --all in a terminal, then try again.");
    expect(refused("WORKBENCH_UNAVAILABLE", { reason: "current-branch" })).toBe("You cannot delete the current branch. Switch to another branch first.");
    expect(refused("WORKBENCH_UNAVAILABLE", { reason: "other-worktree", worktree: "C:\\wt\\x" })).toBe("The worktree C:\\wt\\x holds this branch. Open that worktree, or remove it first.");
    expect(refused("WORKBENCH_UNAVAILABLE", { reason: "other-worktree", worktree: "C:\\wt\\x", operation: "bisect" })).toBe("A bisect in the worktree C:\\wt\\x uses this branch. End the bisect first.");
    const hidden = (paths: string[], more = 0) => refused("WORKBENCH_UNAVAILABLE", { reason: "index-flag", files: paths.map((path) => ({ path: btoa(path), reason: "index-flag" })), more });
    expect(hidden(["app/local.json"])).toBe("The stash would not keep your changes in app/local.json, because Git marks this file assume-unchanged. Clear that mark first.");
    expect(hidden(["a", "b"], 3)).toBe("The stash would not keep your changes in a and 4 more files, because Git marks these files assume-unchanged. Clear that mark first.");
    expect(refused("WORKBENCH_UNAVAILABLE", { reason: "head-unresolved", worktree: "C:\\wt\\long" })).toBe("Git cannot read the HEAD of the worktree C:\\wt\\long, so Arbareto cannot tell which branch it holds. Fix or remove that worktree first.");
    expect(refused("WORKBENCH_UNAVAILABLE", { reason: "name-exists", ref: "refs/heads/login-form" })).toBe("The branch login-form exists. Use another name.");
    for (const code of ["STALE_REVIEW", "REPOSITORY_CHANGED"]) expect(refused(code, {})).toBe("The repository changed before the action started. Arbareto changed nothing. Try again.");
    // A run with effects never states that nothing changed.
    expect(refusalText({ requestId: fixtureId(0x5ff), state: "failed-with-effects", code: "STALE_REVIEW" } as never, "login-form")).toBe("The action did not start: STALE_REVIEW.");
    // Plan D15 "Malformed result": a succeeded review without a token never shows its state as a code.
    expect(refusalText({ requestId: fixtureId(0x5ff), state: "succeeded", result: {} } as never, "login-form")).toBe("The action did not complete: the result has an unknown form.");
    expect(refused("CONFLICTED", { unmerged: 1 })).toBe("Resolve the 1 conflicted file first.");
    expect(refused("CONFLICTED", { unmerged: 1200 })).toBe("Resolve the 1,200 conflicted files first.");
  });

  test("the delete confirmation states config-in-include and offers no Delete", async () => {
    await mountWorkbench(workbench, branchWorld(() => ({ requestId: fixtureId(0x5ff), state: "rejected", code: "WORKBENCH_UNAVAILABLE", result: { reason: "config-in-include" } })));
    await contextMenu(await sidebarRow("login-form"));
    await click(openMenuItems().find((i) => itemLabel(i) === "Delete…")!);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(text(dialog)).toContain("An included configuration file sets branch.login-form.");
    expect(buttons("Delete")).toHaveLength(0);
  });
});

describe("integration with the status bar and the panels (plan D15)", () => {
  const RUNNING = "A Git operation is running. Its progress and Cancel are in the status bar.";
  const footer = () => document.querySelector("footer")!;

  test("a switch run shows its progress and Cancel in the status bar, blocks the other mutations, and ends with its outcome", async () => {
    const world = branchWorld();
    world.answers.runWorkbench = undefined;
    const double = await mountWorkbench(workbench, world);
    await openList();
    await type(filterField(), "login-form");
    await press(filterField(), "Enter");
    await settle();
    const run = double.pending("runWorkbench")!;
    await act(async () => (run.args[2] as (e: unknown) => void)({ requestId: fixtureId(0x5ff), operationId: fixtureId(0x511), state: "running", phase: "switch-checkout", counters: {} }));
    await settle();
    expect(text(footer())).toContain("Switching in");
    expect(buttons("Cancel").filter((b) => footer().contains(b))).toHaveLength(1);
    expect(button("Fetch").getAttribute("aria-disabled")).toBe("true");
    await openList();
    expect(text(popup()!)).toContain(RUNNING);
    expect(options()).toHaveLength(0);
    await press(filterField(), "Escape");
    await click(buttons("Cancel").find((b) => footer().contains(b))!);
    expect(double.calls.find((c) => c.operation === "cancel")?.args[0]).toEqual({ operationId: fixtureId(0x511) });
    await answer(run, switched);
    expect(text(footer())).toContain("Switch completed");
    expect(text(footer())).toContain("Switched to login-form.");
    expect(buttons("Cancel").filter((b) => footer().contains(b))).toHaveLength(0);
    expect(button("Fetch").getAttribute("aria-disabled")).not.toBe("true");
  });

  test("a stale switch run states the change in both live texts, without a code (010 T025)", async () => {
    const world = branchWorld();
    world.answers.runWorkbench = () => ({ requestId: fixtureId(0x5ff), state: "failed", code: "STALE_REVIEW" });
    await mountWorkbench(workbench, world);
    await openList();
    await type(filterField(), "login-form");
    await press(filterField(), "Enter");
    await settle();
    expect(text(footer()).split("The repository changed before the action started. Arbareto changed nothing. Try again.")).toHaveLength(3);
    expect(text(document.body)).not.toContain("STALE_REVIEW");
  });

  test("Merge into current and Rebase current onto open the docked panels", async () => {
    const double = await mountWorkbench(workbench, branchWorld());
    await contextMenu(await sidebarRow("login-form"));
    await click(openMenuItems().find((i) => itemLabel(i) === "Merge into current branch (main)…")!);
    expect(text(document.querySelector('[data-slot="integrate-panel"]')!.closest("section")!)).toContain("Merge login-form into main");
    expect(reviews(double).at(-1)).toMatchObject({ action: "merge", ref: "refs/heads/login-form" });
    await press(document.activeElement!, "Escape");
    await contextMenu(await sidebarRow("login-form"));
    await click(openMenuItems().find((i) => itemLabel(i) === "Rebase current branch (main) onto login-form…")!);
    expect(text(document.querySelector('[data-slot="integrate-panel"]')!.closest("section")!)).toContain("Rebase main onto login-form");
    expect(reviews(double).at(-1)).toMatchObject({ action: "rebase", ref: "refs/heads/login-form" });
  });

  test("Escape on a panel that a branch menu item opened returns the focus to the branch row", async () => {
    await mountWorkbench(workbench, branchWorld());
    const row = await sidebarRow("login-form");
    await contextMenu(row);
    await click(openMenuItems().find((i) => itemLabel(i) === "Merge into current branch (main)…")!);
    const section = document.querySelector('[data-slot="integrate-panel"]')!.closest("section")!;
    expect(section.contains(document.activeElement)).toBe(true);
    await press(document.activeElement!, "Escape");
    expect(document.querySelector('[data-slot="integrate-panel"]')).toBeNull();
    expect(document.activeElement).toBe(row);
  });

  test("the branch name and filter fields have no spell check and no autocomplete", async () => {
    await mountWorkbench(workbench, branchWorld());
    await openList();
    const off = (input: HTMLInputElement) => [input.getAttribute("spellcheck"), input.getAttribute("autocomplete")];
    expect(off(filterField())).toEqual(["false", "off"]);
    await click(options()[3]!);
    expect(off(document.querySelector<HTMLInputElement>('input[aria-label="Branch name"]')!)).toEqual(["false", "off"]);
    await click(button("Cancel"));
    await openList();
    await click(options().at(-1)!);
    expect(off(document.querySelector<HTMLInputElement>('input[aria-label="Branch name"]')!)).toEqual(["false", "off"]);
  });

  test("name-exists offers a switch to the existing branch (plan D3)", async () => {
    const double = await mountWorkbench(
      workbench,
      branchWorld((p) => ("track" in (p.target as object) ? { requestId: fixtureId(0x5ff), state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "name-exists", ref: "refs/heads/login-form" } } : reviewed("switch", switchPlan({ target: p.target, choice: p.choice })))),
    );
    await openList();
    await click(options()[3]!);
    await click(button("Create and switch"));
    expect(text(popup()!)).toContain("The branch login-form exists. Use another name.");
    await click(button("Switch to login-form"));
    expect(reviews(double).at(-1)).toEqual({ action: "switch", target: { ref: "refs/heads/login-form" }, choice: "keep" });
    expect(double.count("runWorkbench")).toBe(1);
  });

  test("the list shows the headings Local branches and Remote branches", async () => {
    await mountWorkbench(workbench, branchWorld());
    await openList();
    const headings = () => [...document.querySelectorAll<HTMLElement>('[role="listbox"][aria-label="Branches"] [data-slot="list-heading"]')];
    expect(headings().map((h) => text(h))).toEqual(["Local branches 3", "Remote branches 2"]);
    expect(headings()[0]!.nextElementSibling?.getAttribute("aria-label")?.split(",")[0]).toBe("login-form");
    expect(headings()[1]!.nextElementSibling?.getAttribute("aria-label")?.split(",")[0]).toBe("origin/login-page");
    for (const h of headings()) expect(h.getAttribute("role")).not.toBe("option");
    await type(filterField(), "origin");
    // The counts keep the values of the read.
    expect(headings().map((h) => text(h))).toEqual(["Remote branches 2"]);
  });

  test("each new refs digest reads the branches again, and an unchanged digest does not", async () => {
    const world = branchWorld();
    const double = await mountWorkbench(workbench, world);
    const start = double.count("readBranches");
    await click(button("Refresh"));
    await settle();
    expect(double.count("readBranches")).toBe(start);
    world.refsDigest = "e".repeat(64);
    await click(button("Refresh"));
    await settle();
    expect(double.count("readBranches")).toBe(start + 1);
  });
});

// tasks.md T016 (feature 011, WP5). Story US2. Spec FR-010, FR-011, FR-016, SC-008. Plan D3, D13. Data-model §3 and §7.
describe("local Delete with the remote check box (feature 011 plan D3)", () => {
  const SYNC_TOKEN = fixtureId(0x301);
  const FEATURE = local("feature", { upstream: "refs/remotes/origin/feature" });
  const ORPHAN = local("orphan", { upstream: "refs/remotes/origin/orphan" });
  const ORIGIN_FEATURE = remote("origin/feature", { localName: "feature", oid: oid(2) });
  const DELETE_PLAN = { oid: oid(4), onlyHere: 0, reflogKeeps: true, heldBy: null, current: false };
  // The `ssh://` URL gives X7, not X7h (feature 011 plan D13).
  const DESTINATION = { remote: "origin", ref: "refs/heads/feature", trackingRef: "refs/remotes/origin/feature", url: "ssh://example.test/r.git", setUpstream: false, upstreamRebase: false, source: "tracking-ref" };
  const syncPlan = (count: number, reflogKeeps = true, url = DESTINATION.url) => ({
    remotes: ["origin"],
    destination: { ...DESTINATION, url },
    lease: { trackingRef: "refs/remotes/origin/feature", expect: oid(2), count, commits: Array.from({ length: count }, (_, i) => ({ objectId: oid(0x100 + i), subject: `Login change ${i + 1}` })) },
    local: { ref: "refs/heads/feature", oid: oid(4), reflogKeeps },
  });
  const syncReviewed = (count: number, reflogKeeps = true, url?: string) => succeeded({ action: "delete-remote-branch", plan: syncPlan(count, reflogKeeps, url), syncReviewToken: SYNC_TOKEN });
  const X9 = "Also delete the remote branch origin/feature";
  const X16 = "origin/feature is no longer the upstream of feature. Close this dialog, then try again.";
  const X7 = "Other people can lose work. The delete stops if origin/feature changed since the last fetch.";
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
  const box = () => [...dialog().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((b) => text(b.closest("label") ?? b) === X9) ?? null;
  const syncReviews = (double: { calls: { operation: string; args: unknown[] }[] }) => double.calls.filter((c) => c.operation === "reviewSync").map((c) => c.args[1]);
  const describedBy = (element: Element) => text(document.getElementById(element.getAttribute("aria-describedby") ?? "") ?? document.createElement("i"));

  function featureWorld(review: (payload: Record<string, unknown>) => unknown = (p) => reviewed("delete-branch", { ref: p.ref, ...DELETE_PLAN })) {
    const world = branchWorld(review);
    // The sidebar rows come from `readRefs`, the menus and dialogs from `readBranches`.
    world.branches.push(
      { name: "feature", objectId: oid(4), upstream: "refs/remotes/origin/feature", upstreamObjectId: oid(2), track: { state: "counts", ahead: 0, behind: 0 }, current: false },
      { name: "orphan", objectId: oid(4), upstream: "refs/remotes/origin/orphan", upstreamObjectId: null, track: { state: "gone" }, current: false },
    );
    world.remotes.push({ name: "origin/feature", objectId: oid(2) });
    world.answers.readBranches = () => succeeded({ entries: [FEATURE, LOGIN, MAIN, ORPHAN, ORIGIN_FEATURE, ORIGIN_MAIN] });
    return world;
  }
  async function openDelete(name = "feature", world = featureWorld()) {
    const double = await mountWorkbench(workbench, world);
    const row = await sidebarRow(name);
    await act(async () => row.focus());
    await press(row, "Delete");
    await settle();
    return double;
  }

  test("X9 shows only for a listed remote upstream, and not without a token", async () => {
    await openDelete();
    expect(box()).not.toBeNull();
    await unmountAll();
    await openDelete("orphan");
    expect(dialog()).not.toBeNull();
    expect(dialog().querySelector('input[type="checkbox"]')).toBeNull();
    await unmountAll();
    await openDelete("login-form");
    expect(dialog().querySelector('input[type="checkbox"]')).toBeNull();
    await unmountAll();
    await openDelete("feature", featureWorld(() => ({ requestId: fixtureId(0x5ff), state: "rejected", code: "WORKBENCH_UNAVAILABLE", result: { reason: "config-in-include" } })));
    expect(text(dialog())).toContain("An included configuration file sets branch.feature.");
    expect(dialog().querySelector('input[type="checkbox"]')).toBeNull();
  });

  test("X9 is unchecked by default, the 004 plan shows, and Delete runs the workbench token", async () => {
    const double = await openDelete();
    expect(box()!.checked).toBe(false);
    expect(text(dialog())).toContain("Deleting feature loses no commit.");
    expect(double.count("reviewSync")).toBe(0);
    expect(text(document.activeElement!)).toBe("Cancel");
    await click(button("Delete", dialog()));
    expect(double.calls.find((c) => c.operation === "runWorkbench")?.args[1]).toEqual({ workbenchToken: TOKEN, start: true });
    expect(double.count("sync")).toBe(0);
  });

  test("checking sends { ref, local } and shows X12; Delete stays visible, disabled, and focusable, with the reason under the check box", async () => {
    const double = await openDelete();
    await click(box()!);
    expect(syncReviews(double)).toEqual([{ action: "delete-remote-branch", ref: "refs/remotes/origin/feature", local: "refs/heads/feature" }]);
    const del = button("Delete", dialog());
    expect(del.getAttribute("aria-disabled")).toBe("true");
    expect(del.hasAttribute("disabled")).toBe(false);
    expect(describedBy(del)).toBe("Loading…");
    const reason = document.getElementById(del.getAttribute("aria-describedby")!)!;
    expect(box()!.compareDocumentPosition(reason) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(reason.compareDocumentPosition(del) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => del.focus());
    expect(document.activeElement).toBe(del);
    await click(del);
    expect(double.count("runWorkbench")).toBe(0);
    expect(double.count("sync")).toBe(0);
  });

  test("a refusal shows as an alert under the check box and keeps Delete disabled and focusable", async () => {
    const double = await openDelete();
    await click(box()!);
    await answer(double.pending("reviewSync"), { requestId: fixtureId(0x5ff), state: "rejected", code: "SYNC_UNAVAILABLE", result: { reason: "not-upstream" } });
    const alert = dialog().querySelector<HTMLElement>('[role="alert"]')!;
    expect(text(alert)).toBe(X16);
    expect(box()!.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const del = button("Delete", dialog());
    expect(del.getAttribute("aria-disabled")).toBe("true");
    expect(describedBy(del)).toBe(X16);
    await click(del);
    expect(double.count("runWorkbench")).toBe(0);
    expect(double.count("sync")).toBe(0);
  });

  test("checked and reviewed: X10, the list named X30, the reflog line, and X7; Delete sends sync and never runWorkbench", async () => {
    const double = await openDelete();
    await click(box()!);
    await answer(double.pending("reviewSync"), syncReviewed(4));
    const shown = text(dialog());
    expect(shown).toContain("feature and origin/feature have 4 commits that no other branch, tag, or remote-tracking branch has. The delete loses them.");
    const list = dialog().querySelector<HTMLElement>('ul[aria-label="Commits only on origin/feature"]')!;
    expect(list.querySelectorAll("li")).toHaveLength(4);
    expect(shown).toContain(`Git's HEAD reflog keeps commit ${oid(4).slice(0, 12)} for a limited time.`);
    expect(shown).toContain(X7);
    expect(shown).not.toContain("Deleting feature loses no commit.");
    await click(button("Delete", dialog()));
    expect(double.pending("sync")!.args[1]).toEqual({ syncReviewToken: SYNC_TOKEN, start: true });
    expect(double.count("runWorkbench")).toBe(0);
  });

  test("one commit takes the singular X10; a count of 0 states X11 with no list, and the no-reflog line", async () => {
    let double = await openDelete();
    await click(box()!);
    await answer(double.pending("reviewSync"), syncReviewed(1));
    expect(text(dialog())).toContain("feature and origin/feature have 1 commit that no other branch, tag, or remote-tracking branch has. The delete loses them.");
    await unmountAll();
    double = await openDelete();
    await click(box()!);
    await answer(double.pending("reviewSync"), syncReviewed(0, false));
    expect(text(dialog())).toContain("Deleting feature and origin/feature loses no commit.");
    expect(dialog().querySelector("ul")).toBeNull();
    expect(text(dialog())).toContain(`No reflog keeps commit ${oid(4).slice(0, 12)} after the delete.`);
  });

  test("unchecking restores the 004 plan and the workbench token, and a late review answer changes nothing", async () => {
    const double = await openDelete();
    await click(box()!);
    const review = double.pending("reviewSync")!;
    await click(box()!);
    expect(box()!.checked).toBe(false);
    await answer(review, syncReviewed(4));
    expect(text(dialog())).toContain("Deleting feature loses no commit.");
    expect(text(dialog())).not.toContain(X7);
    expect(button("Delete", dialog()).getAttribute("aria-disabled")).not.toBe("true");
    await click(button("Delete", dialog()));
    expect(double.calls.find((c) => c.operation === "runWorkbench")?.args[1]).toEqual({ workbenchToken: TOKEN, start: true });
    expect(double.count("sync")).toBe(0);
  });

  // Feature 011 T027, spec FR-006, plan D13: X7h for an `http://` or `https://` push URL, else X7. The plan URL is the redacted push URL.
  const X7H = `${X7} Over a dumb HTTP server, Git cannot check this.`;
  for (const [label, url, expected] of [
    ["an https:// URL", "https://example.test/r.git", X7H],
    ["an http:// URL", "http://example.test/r.git", X7H],
    ["an https:// URL with redacted user information", "https://<redacted>@example.test/r.git", X7H],
    ["a file path URL", "C:\\repos\\r.git", X7],
    ["an ssh:// URL", "ssh://example.test/r.git", X7],
    ["an scp URL", "git@example.test:r.git", X7],
  ] as const) {
    test(`T027: the checked plan with ${label} shows ${expected === X7H ? "X7h" : "X7"}`, async () => {
      const double = await openDelete();
      await click(box()!);
      await answer(double.pending("reviewSync"), syncReviewed(4, true, url));
      expect([...dialog().querySelectorAll("p")].map(text).filter((t) => t.startsWith("Other people can lose work."))).toEqual([expected]);
    });
  }
});

describe("branch row inputs before the readBranches answer (T176, plan D15 Branch list)", () => {
  const footerText = () => text(document.querySelector("footer")!);
  async function pressDelete(name: string) {
    const row = await sidebarRow(name);
    await act(async () => row.focus());
    await press(row, "Delete");
    await settle();
  }

  test("Delete states that the branches are still loading and starts no second read; after the answer, Delete starts the review", async () => {
    const world = branchWorld(() => reviewed("delete-branch", { ref: "refs/heads/login-form", oid: oid(4), onlyHere: 0, reflogKeeps: false, heldBy: null, current: false }));
    world.answers.readBranches = undefined;
    const double = await mountWorkbench(workbench, world);
    expect((await sidebarRow("login-form")).getAttribute("aria-haspopup")).toBeNull();
    const reads = double.count("readBranches");
    await pressDelete("login-form");
    expect(footerText()).toContain("The branches are still loading.");
    expect(reviews(double)).toEqual([]);
    expect(double.count("readBranches")).toBe(reads);
    await contextMenu(await sidebarRow("main"));
    expect(openMenuItems().map(itemLabel)).toEqual(["Show only this branch's history"]);
    await press(document.activeElement!, "Escape");
    world.answers.readBranches = () => succeeded({ entries: ENTRIES });
    for (const call of double.calls.filter((c) => c.operation === "readBranches" && !c.done)) await answer(call, succeeded({ entries: ENTRIES }));
    await pressDelete("login-form");
    expect(reviews(double)).toEqual([{ action: "delete-branch", ref: "refs/heads/login-form" }]);
  });

  // T180 (research.md R30): the store drops an older `readBranches` answer (src/frontend/state/workbench.ts `readBranches`).
  test("an older readBranches answer after a new refs digest keeps the entries unloaded; the row menu waits for the newest answer", async () => {
    const world = branchWorld();
    world.answers.readBranches = undefined;
    world.answers.readRefs = undefined;
    const double = await mountWorkbench(workbench, world);
    const branchReads = () => double.calls.filter((c) => c.operation === "readBranches");
    expect(branchReads().length).toBe(1);
    for (const call of double.calls.filter((c) => c.operation === "readRefs" && !c.done)) await answer(call, succeeded(refList(world)));
    expect(branchReads().map((c) => c.done)).toEqual([false, false]);
    await answer(branchReads()[0], succeeded({ entries: ENTRIES }));
    expect((await sidebarRow("login-form")).getAttribute("aria-haspopup")).toBeNull();
    await contextMenu(await sidebarRow("login-form"));
    expect(footerText()).toContain("The branches are still loading.");
    expect(openMenuItems()).toEqual([]);
    await answer(branchReads()[1], succeeded({ entries: ENTRIES }));
    expect((await sidebarRow("login-form")).getAttribute("aria-haspopup")).toBe("menu");
    await contextMenu(await sidebarRow("login-form"));
    expect(openMenuItems().map(itemLabel)).toContain("Delete…");
  });

  test("a row outside the newest entries: Delete and a right-click state it and read once; a press during that read states the load", async () => {
    const world = branchWorld(() => reviewed("delete-branch", { ref: "refs/heads/login-form", oid: oid(4), onlyHere: 0, reflogKeeps: false, heldBy: null, current: false }));
    world.answers.readBranches = () => succeeded({ entries: ENTRIES.filter((e) => e !== LOGIN) });
    const double = await mountWorkbench(workbench, world);
    expect((await sidebarRow("login-form")).getAttribute("aria-haspopup")).toBeNull();
    expect((await sidebarRow("signup")).getAttribute("aria-haspopup")).toBe("menu");
    const gone = "login-form is not in the branch list. Arbareto reads the list again.";
    const reads = double.count("readBranches");
    await contextMenu(await sidebarRow("login-form"));
    expect(openMenuItems()).toEqual([]);
    expect(footerText()).toContain(gone);
    expect(double.count("readBranches")).toBe(reads + 1);
    world.answers.readBranches = undefined;
    await pressDelete("login-form");
    expect(footerText()).toContain(gone);
    expect(double.count("readBranches")).toBe(reads + 2);
    await pressDelete("login-form");
    expect(footerText()).toContain("The branches are still loading.");
    expect(footerText()).not.toContain(gone);
    expect(double.count("readBranches")).toBe(reads + 2);
    expect(reviews(double)).toEqual([]);
    await answer(double.pending("readBranches"), succeeded({ entries: ENTRIES }));
    await pressDelete("login-form");
    expect(reviews(double)).toEqual([{ action: "delete-branch", ref: "refs/heads/login-form" }]);
  });

  test("after a failed readBranches, Delete states the failure text", async () => {
    const world = branchWorld();
    world.answers.readBranches = () => ({ requestId: fixtureId(0x531), state: "failed", code: "GIT_FAILED" });
    const double = await mountWorkbench(workbench, world);
    await pressDelete("login-form");
    expect(footerText()).toContain("Arbareto cannot read the branches: GIT_FAILED.");
    expect(reviews(double)).toEqual([]);
  });

  // T177: a held key repeats its press. Only a failed read starts a new read.
  test("two Delete presses during one pending read start no second readBranches", async () => {
    const world = branchWorld();
    world.answers.readBranches = undefined;
    const double = await mountWorkbench(workbench, world);
    const reads = double.count("readBranches");
    await pressDelete("login-form");
    await pressDelete("login-form");
    expect(double.count("readBranches")).toBe(reads);
    expect(footerText()).toContain("The branches are still loading.");
  });

  test("after a failed readBranches, each Delete press starts one new read", async () => {
    const world = branchWorld();
    world.answers.readBranches = () => ({ requestId: fixtureId(0x532), state: "failed", code: "GIT_FAILED" });
    const double = await mountWorkbench(workbench, world);
    const reads = double.count("readBranches");
    await pressDelete("login-form");
    expect(double.count("readBranches")).toBe(reads + 1);
    await pressDelete("login-form");
    expect(double.count("readBranches")).toBe(reads + 2);
  });

  test("after a failed readBranches, presses during the pending retry start no second retry; after its answer, Delete starts the review", async () => {
    const world = branchWorld(() => reviewed("delete-branch", { ref: "refs/heads/login-form", oid: oid(4), onlyHere: 0, reflogKeeps: false, heldBy: null, current: false }));
    world.answers.readBranches = () => ({ requestId: fixtureId(0x533), state: "failed", code: "GIT_FAILED" });
    const double = await mountWorkbench(workbench, world);
    const reads = double.count("readBranches");
    world.answers.readBranches = undefined;
    await pressDelete("login-form");
    expect(double.count("readBranches")).toBe(reads + 1);
    expect(footerText()).toContain("Arbareto cannot read the branches: GIT_FAILED.");
    await pressDelete("login-form");
    await pressDelete("login-form");
    expect(double.count("readBranches")).toBe(reads + 1);
    expect(footerText()).toContain("The branches are still loading.");
    expect(footerText()).not.toContain("Arbareto cannot read the branches");
    expect(reviews(double)).toEqual([]);
    world.answers.readBranches = () => succeeded({ entries: ENTRIES });
    for (const call of double.calls.filter((c) => c.operation === "readBranches" && !c.done)) await answer(call, succeeded({ entries: ENTRIES }));
    await pressDelete("login-form");
    expect(reviews(double)).toEqual([{ action: "delete-branch", ref: "refs/heads/login-form" }]);
  });
});

// Feature 017 T029 and T033 (plan D1, D5, D6): the menu items dock their panels and send the open review.
describe("017 branch panels (T029, T033)", () => {
  const upstreamPlan = { branch: "refs/heads/login-form", upstream: "", remote: null, merge: null, remoteMissing: false, chosen: null };
  const mergedPlan = { target: "refs/remotes/origin/main", targetOid: oid(9), rows: [] };
  const answers = (p: Record<string, unknown>) => succeeded({ action: p.action, plan: p.action === "set-upstream" ? upstreamPlan : mergedPlan });
  const section = (slot: string) => document.querySelector(`[data-slot="${slot}"]`)?.closest("section") ?? null;

  test("Set upstream… docks the Upstream panel with the focus inside it and the remote-tracking rows", async () => {
    const double = await mountWorkbench(workbench, branchWorld(answers));
    await contextMenu(await sidebarRow("login-form"));
    await click(openMenuItems().find((i) => itemLabel(i) === "Set upstream…")!);
    expect(reviews(double).at(-1)).toEqual({ action: "set-upstream", branch: "refs/heads/login-form", upstream: null });
    const panel = section("upstream-panel")!;
    expect(text(panel.querySelector("h2")!)).toBe("Upstream of login-form");
    expect(panel.contains(document.activeElement)).toBe(true);
    expect([...panel.querySelectorAll('[role="option"]')].map((o) => text(o.firstElementChild!))).toEqual(["origin/login-page", "origin/main"]);
  });

  test("Delete branches merged into … on a remote-tracking branch docks the Merged branches panel", async () => {
    const double = await mountWorkbench(workbench, branchWorld(answers));
    await contextMenu(await sidebarRow("origin/main"));
    await click(openMenuItems().find((i) => itemLabel(i) === "Delete branches merged into origin/main…")!);
    expect(reviews(double).at(-1)).toEqual({ action: "delete-merged-branches", target: "refs/remotes/origin/main" });
    const panel = section("merged-panel")!;
    expect(text(panel.querySelector("h2")!)).toBe("Branches merged into origin/main");
    expect(panel.contains(document.activeElement)).toBe(true);
    expect(text(panel)).toContain("No branch is merged into origin/main.");
  });

  // T052, plan D9. Control: drop `askTrust` from the panel props in BranchActions.tsx.
  test("the open review of the Merged branches panel that needs trust asks with the branch action, then reviews once more after the approval", async () => {
    let approved = false;
    const world = branchWorld((p) => (approved ? answers(p) : { requestId: fixtureId(0x7c2), state: "failed", code: "TRUST_REQUIRED", result: { trustGate: "repository" } }));
    const none = { names: [], more: 0 };
    const report = () => ({ generation: 1, state: approved ? "approved" : "untrusted", persistence: "stored", ...(approved ? { trustId: fixtureId(0x601) } : {}), approvalRequired: { reads: false, commit: false, sync: false, workbench: true, mergetool: false }, entries: [], hooks: [], programs: { hooks: none, filters: none, monitors: none, mergeDrivers: none, mergeTools: none, signing: none, other: none, connection: none } });
    world.answers.readTrust = () => succeeded(report());
    world.answers.approveTrust = () => {
      approved = true;
      return succeeded({ trustId: fixtureId(0x601), persistence: "stored", saveFailed: false });
    };
    const double = await mountWorkbench(workbench, world);
    await contextMenu(await sidebarRow("origin/main"));
    await click(openMenuItems().find((i) => itemLabel(i) === "Delete branches merged into origin/main…")!);
    // The ask chain spans several bridge answers. The assertions after the bounded wait decide.
    for (let i = 0; i < 100 && double.calls.filter((c) => c.operation === "reviewWorkbench" && c.done).length < 2; i++) await settle();
    await settle();
    expect(double.calls.filter((c) => c.operation === "approveTrust").map((c) => c.args)).toEqual([[{ repositoryId: fixtureId(1) }, { action: "branch" }]]);
    const payload = { action: "delete-merged-branches", target: "refs/remotes/origin/main" };
    expect(reviews(double)).toEqual([payload, payload]);
    expect(text(section("merged-panel")!)).toContain("No branch is merged into origin/main.");
  });

  // Feature 001 contract §9: REPOSITORY_CHANGED sends one new request with the current generation.
  test("an open review that gets REPOSITORY_CHANGED during a workspace read sends one new review with the generation of that read", async () => {
    let refused = 0;
    const changed = { requestId: fixtureId(0x7c1), state: "rejected", code: "REPOSITORY_CHANGED", repositoryGeneration: 2 };
    const world = branchWorld((p) => (p.action === "set-upstream" && ++refused === 1 ? changed : answers(p)));
    const double = await mountWorkbench(workbench, world);
    world.answers.readWorkspace = undefined;
    await click(button("Refresh"));
    const read = double.pending("readWorkspace");
    expect(read).toBeDefined();
    await contextMenu(await sidebarRow("login-form"));
    await click(openMenuItems().find((i) => itemLabel(i) === "Set upstream…")!);
    delete world.answers.readWorkspace;
    await answer(read, succeeded({ ...snapshot(world), generation: 2 }, { repositoryGeneration: 2 }));
    await settle();
    const sent = double.calls.filter((c) => c.operation === "reviewWorkbench").map((c) => c.args[0]);
    console.log("open reviews:", JSON.stringify(sent));
    expect(sent).toEqual([
      { repositoryId: fixtureId(1), repositoryGeneration: 1 },
      { repositoryId: fixtureId(1), repositoryGeneration: 2 },
    ]);
    const panel = section("upstream-panel")!;
    expect(text(panel)).not.toContain("REPOSITORY_CHANGED");
    expect([...panel.querySelectorAll('[role="option"]')].map((o) => text(o.firstElementChild!))).toEqual(["origin/login-page", "origin/main"]);
  });
});

// Features 004, 017, 018, and 025: the dock holds one panel. Each opener closes the panels of the other features.
// A panel of a higher dock rank hides a kept panel, so those pairs close the new panel and expect an empty dock.
describe("dock exclusivity (017 onPanel, 018 openCommandLog, 004 and 025 onDock)", () => {
  test("each opener closes the command log, the branch panel, the Add submodule panel, and the Add worktree panel", async () => {
    const world = branchWorld();
    world.answers.readWorktrees = () => succeeded({ entries: [] });
    // The Upstream panel review stays pending, so the panel shows no plan.
    world.answers.reviewWorkbench = undefined as never;
    await mountWorkbench(workbench, world);
    const TITLES = ["Git command log", "Add submodule", "Add worktree", "Upstream of login-form"];
    const docked = () => [...document.querySelectorAll<HTMLElement>('section[aria-label="Dock"] h2')].filter((h) => h.closest("[hidden]") === null).map(text).filter((t) => TITLES.includes(t));
    const menubar = async (name: string, label: string) => {
      const trigger = [...document.querySelectorAll<HTMLElement>('[role="menubar"] [role="menuitem"]')].find((e) => text(e) === name)!;
      await act(async () => trigger.focus());
      await click(trigger);
      await click([...document.querySelectorAll<HTMLElement>('[data-slot="menubar-content"] [role="menuitem"]')].find((e) => itemLabel(e) === label)!);
    };
    const log = () => menubar("View", "Git command log");
    const submodule = () => menubar("Repository", "Add submodule…");
    const branch = async () => {
      await contextMenu(await sidebarRow("login-form"));
      await click(openMenuItems().find((i) => itemLabel(i) === "Set upstream…")!);
    };
    const worktree = async () => {
      await click(document.querySelector<HTMLElement>('header [data-slot="worktree-button"]')!);
      await click([...document.querySelectorAll<HTMLElement>('[role="listbox"][aria-label="Worktrees"] [role="option"]')].find((o) => itemLabel(o) === "Add worktree…")!);
    };
    const close = async (title: string) => {
      const heading = [...document.querySelectorAll<HTMLElement>('section[aria-label="Dock"] h2')].find((h) => text(h) === title)!;
      await click(heading.closest("section")!.querySelector<HTMLElement>('button[aria-keyshortcuts="Escape"]')!);
    };
    await submodule();
    await log();
    expect(docked()).toEqual(["Git command log"]);
    await branch();
    expect(docked()).toEqual(["Upstream of login-form"]);
    await close("Upstream of login-form");
    expect(docked()).toEqual([]);
    await log();
    await submodule();
    expect(docked()).toEqual(["Add submodule"]);
    await close("Add submodule");
    expect(docked()).toEqual([]);
    await branch();
    await log();
    expect(docked()).toEqual(["Git command log"]);
    await branch();
    await submodule();
    expect(docked()).toEqual(["Add submodule"]);
    await branch();
    expect(docked()).toEqual(["Upstream of login-form"]);
    await close("Upstream of login-form");
    expect(docked()).toEqual([]);
    await log();
    await worktree();
    expect(docked()).toEqual(["Add worktree"]);
    await close("Add worktree");
    expect(docked()).toEqual([]);
    await branch();
    await worktree();
    expect(docked()).toEqual(["Add worktree"]);
  });
});

// Feature 010 spec FR-014. Each case compares by `===`, because a failing DOM `toBe` prints the whole tree.
describe("the focus after a popover or panel of a History branch label returns to the list", () => {
  const list = () => document.querySelector<HTMLElement>("[data-history-list]")!;
  const onList = () => document.activeElement === list();
  const chip = (name: string) => [...list().querySelectorAll<HTMLElement>(".chip[data-kind]")].find((c) => text(c.querySelector("[data-chip-name]")!) === name)!;
  const refusal = { requestId: fixtureId(0x5ff), state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "name-exists", ref: "refs/heads/login-form" } };
  const upstreamPlan = { branch: "refs/heads/login-form", upstream: "", remote: null, merge: null, remoteMissing: false, chosen: null };

  /** The labels `login-form`, `main`, and `origin/login-page` are on row 0. */
  async function mountLabels(review?: Parameters<typeof branchWorld>[0]) {
    const world = branchWorld(review, { remoteLabels: true });
    for (const b of world.branches) b.objectId = oid(1);
    for (const r of world.remotes) r.objectId = oid(1);
    const double = await mountWorkbench(workbench, world);
    return { world, double };
  }
  // Base UI alone returns the focus to the control that had it before. The filter field has it here, so only the rule gives the list.
  const focusElsewhere = () => act(async () => document.querySelector<HTMLInputElement>('[data-section="historyList"] input')!.focus());
  async function open(name: string, item: string) {
    await focusElsewhere();
    await contextMenu(chip(name));
    await click(openMenuItems().find((i) => itemLabel(i) === item)!);
  }

  for (const [name, item, confirm, fill, action] of [
    ["login-form", "Create branch here…", "Create", 'input[aria-label="Branch name"]', "create-branch"],
    ["login-form", "Rename…", "Rename", 'input[aria-label="New name"]', "rename-branch"],
    ["origin/login-page", "Switch", "Create and switch", null, "switch"],
  ] as const) {
    const submit = async () => {
      if (fill !== null) await type(document.querySelector<HTMLInputElement>(fill)!, "topic");
      await click(button(confirm));
    };
    test(`${item} of ${name}: Escape, Cancel, a refusal then Cancel, and success`, async () => {
      let refuse = true;
      const { double } = await mountLabels((p) => (refuse ? refusal : reviewed(action, p.action === "switch" ? switchPlan({ target: p.target, choice: p.choice }) : { name: "topic", start: oid(1), switchTo: true })));
      const ended: Record<string, boolean> = {};
      await open(name, item);
      await press(document.activeElement!, "Escape");
      ended.escape = popup() === null && onList();
      await open(name, item);
      await click(button("Cancel"));
      ended.cancel = popup() === null && onList();
      await open(name, item);
      await submit();
      expect(popup()!.querySelector('[role="alert"]')).not.toBeNull();
      await click(button("Cancel"));
      ended.refusal = popup() === null && onList();
      refuse = false;
      await open(name, item);
      await submit();
      expect(double.count("runWorkbench")).toBe(1);
      ended.success = popup() === null && onList();
      expect(ended).toEqual({ escape: true, cancel: true, refusal: true, success: true });
    }, 30_000);
  }

  for (const [name, item] of [["login-form", "Create branch here…"], ["login-form", "Rename…"], ["origin/login-page", "Switch"]] as const)
    test(`${item} of ${name}: Escape after a reload that removed the label`, async () => {
      const { world } = await mountLabels();
      await open(name, item);
      const label = chip(name);
      world.branches = world.branches.filter((b) => b.name !== name);
      world.remotes = world.remotes.filter((r) => r.name !== name);
      await press(window, "F5");
      expect(label.isConnected).toBe(false);
      await press(popup()!.querySelector("input")!, "Escape");
      expect(popup() === null && onList()).toBe(true);
    }, 30_000);

  test("the switch confirmation that follows the Switch popover of a remote-tracking label: Escape, Cancel, and success", async () => {
    const { double } = await mountLabels((p) => reviewed("switch", switchPlan({ target: p.target, choice: p.choice, trackedChanges: 2 })));
    const ended: Record<string, boolean> = {};
    for (const [way, close] of [
      ["escape", () => press(document.activeElement!, "Escape")],
      ["cancel", () => click(button("Cancel"))],
      ["success", () => click(button("Switch"))],
    ] as const) {
      await open("origin/login-page", "Switch");
      await click(button("Create and switch"));
      expect(text(popup()!)).toContain("Switch to login-page?");
      expect(popup()!.contains(document.activeElement)).toBe(true);
      await close();
      ended[way] = popup() === null && onList();
    }
    expect(double.count("runWorkbench")).toBe(1);
    expect(ended).toEqual({ escape: true, cancel: true, success: true });
  }, 30_000);

  for (const [name, item, cancel] of [
    ["login-form", "Merge into current branch (main)…", "Cancel"],
    ["login-form", "Rebase current branch (main) onto login-form…", "Cancel"],
    ["login-form", "Set upstream…", "Cancel"],
    ["login-form", "Delete branches merged into login-form…", "Close"],
    ["login-form", "Add worktree for this branch…", "Cancel"],
  ] as const)
    test(`${item}: Escape and ${cancel}, also after a refused review`, async () => {
      const { double } = await mountLabels(() => refusal);
      const ended: boolean[] = [];
      for (const close of [(foot: Element) => press(foot, "Escape"), click]) {
        expect(buttons(cancel)).toHaveLength(0);
        await open(name, item);
        expect(document.activeElement === document.body).toBe(false);
        await close(button(cancel));
        ended.push(buttons(cancel).length === 0 && onList());
      }
      expect(double.count("runWorkbench")).toBe(0);
      expect(ended).toEqual([true, true]);
    }, 30_000);

  test("Set upstream…: success closes the panel after the list lost the label", async () => {
    const { world } = await mountLabels((p) => succeeded({ action: "set-upstream", plan: upstreamPlan, ...(p.upstream === null ? {} : { workbenchToken: TOKEN }) }));
    world.answers.runWorkbench = () => {
      world.branches = world.branches.filter((b) => b.name !== "login-form");
      return succeeded({ action: "set-upstream", branch: "refs/heads/login-form", upstream: "refs/remotes/origin/login-page" });
    };
    await open("login-form", "Set upstream…");
    await click(button("Set upstream (Ctrl+Enter)"));
    await settle();
    expect(document.querySelector('[data-slot="upstream-panel"]')).toBeNull();
    expect(onList()).toBe(true);
  });

  for (const name of ["main", "login-form"])
    test(`Show only this branch's history on ${name} keeps the focus on the list when the reload removes the label`, async () => {
      const { double } = await mountLabels();
      const opened = double.count("openHistory");
      const label = chip(name);
      await focusElsewhere();
      await contextMenu(label);
      await click(openMenuItems().find((i) => itemLabel(i) === "Show only this branch's history")!);
      expect(double.count("openHistory")).toBeGreaterThan(opened);
      expect(label.isConnected).toBe(false);
      expect(onList()).toBe(true);
    });
});

// A closed or edited form must not run the review that it sent before.
describe("Cancel, Escape, or an edit during the review of a branch action runs nothing", () => {
  const LOGIN_REF = "refs/heads/login-form";
  const facts = { ahead: 2, behind: 2, fastForward: false, mergeFf: { value: "true", source: "default" } };
  const upstreamPlan = { branch: LOGIN_REF, upstream: "", remote: null, merge: null, remoteMissing: false, chosen: null };
  const rebase = { onto: { ref: LOGIN_REF, oid: oid(4) }, moved: 2, rewritten: 2, held: 0, forceNote: null, movedBranches: { refs: ["refs/heads/main"], more: 0 }, autostash: { value: false, source: "default" }, autosquash: false };
  const respond = (p: Record<string, unknown>) =>
    p.action === "switch" ? reviewed("switch", switchPlan({ target: p.target, choice: p.choice, trackedChanges: "track" in (p.target as object) || "detach" in (p.target as object) ? 0 : 4 }))
    : p.action === "merge" ? reviewed("merge", { source: { ref: LOGIN_REF, oid: oid(4) }, result: p.result, noFastForward: p.noFastForward, noCommit: p.noCommit, preview: "Merge branch 'login-form'\n", message: null, facts })
    : p.action === "rebase" ? reviewed("rebase", { ...rebase, autosquash: p.autosquash })
    : p.action === "set-upstream" ? succeeded({ action: p.action, plan: upstreamPlan, ...(p.upstream === null ? {} : { workbenchToken: TOKEN }) })
    : p.action === "worktree-add" ? reviewed("worktree-add", { branch: p.branch, path: p.path, destination: "absent" })
    : reviewed(p.action as string, { name: p.name, start: p.start ?? null, switchTo: p.switchTo ?? false });
  const field = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  const option = (label: string) => [...document.querySelectorAll("label")].find((l) => text(l).startsWith(label))!.querySelector("input")!;
  const fromMenu = async (row: string, item: string) => {
    await contextMenu(await sidebarRow(row));
    await click(openMenuItems().find((i) => itemLabel(i) === item)!);
  };

  type Flow = { name: string; open(): Promise<void>; confirm: string; edit(): Promise<void>; again?: string };
  const FLOWS: Flow[] = [
    {
      name: "Switch with Discard changes",
      open: async () => {
        await doubleClick(await sidebarRow("login-form"));
        await click(radio("Discard changes")!);
      },
      confirm: "Discard and switch",
      edit: () => click(radio("Stash and reapply")!),
      again: "Switch",
    },
    { name: "Switch of a remote-tracking branch", open: () => fromMenu("origin/login-page", "Switch"), confirm: "Create and switch", edit: () => click(radio("Check out the commit only")!), again: "Switch" },
    {
      name: "Create branch",
      open: async () => {
        await fromMenu("login-form", "Create branch here…");
        await type(field("Branch name"), "topic");
      },
      confirm: "Create",
      edit: () => type(field("Branch name"), "topic-2"),
    },
    {
      name: "Rename",
      open: async () => {
        await fromMenu("login-form", "Rename…");
        await type(field("New name"), "topic");
      },
      confirm: "Rename",
      edit: () => type(field("New name"), "topic-2"),
    },
    { name: "Merge", open: () => fromMenu("login-form", "Merge into current branch (main)…"), confirm: "Merge (Ctrl+Enter)", edit: () => click(option("No fast-forward")) },
    { name: "Rebase", open: () => fromMenu("login-form", "Rebase current branch (main) onto login-form…"), confirm: "Rebase (Ctrl+Enter)", edit: () => click(option("Autosquash")) },
    { name: "Set upstream", open: () => fromMenu("login-form", "Set upstream…"), confirm: "Set upstream (Ctrl+Enter)", edit: () => click([...document.querySelectorAll<HTMLElement>('[data-slot="upstream-panel"] [role="option"]')].at(-1)!) },
    {
      name: "Add worktree",
      open: async () => {
        await fromMenu("origin/login-page", "Add worktree for this branch…");
        await type(field("New branch name"), "topic");
      },
      confirm: "Add worktree (Ctrl+Enter)",
      edit: () => type(field("New branch name"), "topic-2"),
    },
  ];

  /** Opens the form and confirms it. The reply of that review waits. */
  async function hold(flow: Flow) {
    const world = branchWorld(respond);
    const double = await mountWorkbench(workbench, world);
    await flow.open();
    const { reviewWorkbench } = world.answers;
    delete world.answers.reviewWorkbench;
    await act(async () => button(flow.confirm).focus());
    await click(button(flow.confirm));
    const call = double.pending("reviewWorkbench")!;
    expect(call === undefined).toBe(false);
    world.answers.reviewWorkbench = reviewWorkbench;
    return { double, call, reply: respond(call.args[1] as Record<string, unknown>) };
  }

  for (const flow of FLOWS) {
    for (const [way, close] of [
      ["Cancel", () => click(button("Cancel"))],
      ["Escape", () => press(document.activeElement!, "Escape")],
    ] as const)
      test(`${flow.name}: ${way}`, async () => {
        const { double, call, reply } = await hold(flow);
        await close();
        expect(buttons(flow.confirm)).toHaveLength(0);
        await answer(call, reply);
        expect(double.count("runWorkbench")).toBe(0);
        expect(buttons("Cancel")).toHaveLength(0);
      }, 30_000);

    test(`${flow.name}: a trust refusal after Cancel asks nothing`, async () => {
      const { double, call } = await hold(flow);
      await click(button("Cancel"));
      await answer(call, { requestId: fixtureId(0x533), state: "rejected", code: "TRUST_REQUIRED" });
      expect(double.count("approveTrust")).toBe(0);
    }, 30_000);

    test(`${flow.name}: an edit runs nothing, and the next confirm runs the edited form`, async () => {
      const { double, call, reply } = await hold(flow);
      await flow.edit();
      await answer(call, reply);
      expect(double.count("runWorkbench")).toBe(0);
      await click(button(flow.again ?? flow.confirm));
      expect(double.count("runWorkbench")).toBe(1);
      const last = reviews(double).at(-1)!;
      expect(JSON.stringify(last) === JSON.stringify(call.args[1])).toBe(false);
    }, 30_000);
  }

  for (const name of ["Merge", "Rebase"])
    for (const closed of [false, true])
      test(`${name}: a trust refusal of the open review ${closed ? "after Cancel asks nothing" : "asks once"}`, async () => {
        const world = branchWorld();
        world.answers.reviewWorkbench = undefined;
        const double = await mountWorkbench(workbench, world);
        await FLOWS.find((f) => f.name === name)!.open();
        const call = double.pending("reviewWorkbench")!;
        if (closed) await click(button("Cancel"));
        await answer(call, { requestId: fixtureId(0x533), state: "rejected", code: "TRUST_REQUIRED" });
        expect(double.count("approveTrust")).toBe(closed ? 0 : 1);
      }, 30_000);

  test("Merge: an edit of the message runs nothing, and the next confirm sends the new message", async () => {
    const { double, call, reply } = await hold(FLOWS.find((f) => f.name === "Merge")!);
    const message = document.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(message, "Another message");
      message.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await answer(call, reply);
    expect(double.count("runWorkbench")).toBe(0);
    await click(button("Merge (Ctrl+Enter)"));
    expect(reviews(double).at(-1)!.message).toBe("Another message");
    expect(double.count("runWorkbench")).toBe(1);
  }, 30_000);

  // Control: drop `expectBranch` from the payload of IntegratePanel, and both cases turn red.
  for (const name of ["Merge", "Rebase"])
    test(`${name}: a branch switch outside Arbareto runs nothing and names the new branch, and the next confirm runs`, async () => {
      const flow = FLOWS.find((f) => f.name === name)!;
      let head = "refs/heads/main";
      const world = branchWorld((p) => (p.expectBranch === head ? respond(p) : { requestId: fixtureId(0x532), state: "failed", code: "STALE_REVIEW" }));
      const double = await mountWorkbench(workbench, world);
      await flow.open();
      const runs = () => double.count("runWorkbench");
      head = "refs/heads/login-page";
      await click(button(flow.confirm));
      expect(runs()).toBe(0);
      const panel = () => button(flow.confirm).closest("section")!;
      expect(text(panel())).toContain("The repository changed before the action started. Arbareto changed nothing.");
      world.head = { state: "branch", target: head, oid: oid(1) };
      world.branches = [...world.branches.map((b) => ({ ...b, current: false })), { name: "login-page", objectId: oid(1), upstream: null, upstreamObjectId: null, track: { state: "none" }, current: true }];
      await press(window, "F5");
      const title = text(panel().querySelector("h2")!);
      expect([title.includes("login-page"), title.includes("main")]).toEqual([true, false]);
      await click(button(flow.confirm));
      expect(runs()).toBe(1);
      expect(reviews(double).at(-1)!.expectBranch).toBe(head);
    }, 30_000);

  for (const name of ["Create branch", "Add worktree"])
    test(`${name}: after Cancel, the next action of the same kind runs before the old reply, and the old reply changes nothing`, async () => {
      const flow = FLOWS.find((f) => f.name === name)!;
      const { double, call, reply } = await hold(flow);
      await click(button("Cancel"));
      await flow.open();
      await flow.edit();
      const again = double.count("reviewWorkbench");
      await click(button(flow.confirm));
      expect(double.count("reviewWorkbench")).toBe(again + 1);
      expect(double.count("runWorkbench")).toBe(1);
      await answer(call, reply);
      expect(double.count("runWorkbench")).toBe(1);
    }, 30_000);

  test("the late reply of a canceled form does not free the run that started after it", async () => {
    const world = branchWorld(respond);
    delete world.answers.runWorkbench;
    const double = await mountWorkbench(workbench, world);
    const create = FLOWS.find((f) => f.name === "Create branch")!;
    await create.open();
    const { reviewWorkbench } = world.answers;
    delete world.answers.reviewWorkbench;
    await click(button("Create"));
    const call = double.pending("reviewWorkbench")!;
    world.answers.reviewWorkbench = reviewWorkbench;
    await click(button("Cancel"));
    await create.open();
    await click(button("Create"));
    expect(double.count("runWorkbench")).toBe(1);
    await answer(call, respond(call.args[1] as Record<string, unknown>));
    const sent = double.count("reviewWorkbench");
    // The run still goes on, so its block reason refuses the next action before a review.
    await contextMenu(await sidebarRow("login-form"));
    const rename = openMenuItems().find((i) => itemLabel(i) === "Rename…")!;
    expect(rename.getAttribute("aria-disabled")).toBe("true");
    await click(rename);
    expect(popup()?.querySelector('input[aria-label="New name"]') ?? null).toBeNull();
    expect({ reviews: double.count("reviewWorkbench"), runs: double.count("runWorkbench") }).toEqual({ reviews: sent, runs: 1 });
  }, 30_000);

  test("a run that starts beside another run shows its BUSY refusal, and its form stays", async () => {
    const world = branchWorld(respond);
    const double = await mountWorkbench(workbench, world);
    const add = FLOWS.find((f) => f.name === "Add worktree")!;
    await add.open();
    const { reviewWorkbench } = world.answers;
    delete world.answers.reviewWorkbench;
    await click(button(add.confirm));
    const call = double.pending("reviewWorkbench")!;
    world.answers.reviewWorkbench = reviewWorkbench;
    delete world.answers.runWorkbench;
    // The branch actions and the worktree actions are two hooks, so only the service sees both runs.
    const create = FLOWS.find((f) => f.name === "Create branch")!;
    await create.open();
    await click(button("Create"));
    expect(double.count("runWorkbench")).toBe(1);
    world.answers.runWorkbench = () => ({ requestId: fixtureId(0x5fe), state: "rejected", code: "BUSY" });
    await answer(call, respond(call.args[1] as Record<string, unknown>));
    expect(double.count("runWorkbench")).toBe(2);
    expect(buttons(add.confirm)).toHaveLength(1);
    expect(text(document.querySelector("footer")!)).toContain("Add worktree did not complete: BUSY.");
  }, 30_000);

  test("the late refusal of a canceled switch confirmation does not show in the confirmation of another branch", async () => {
    const world = branchWorld(respond);
    const { reviewWorkbench } = world.answers;
    delete world.answers.reviewWorkbench;
    const double = await mountWorkbench(workbench, world);
    await doubleClick(await sidebarRow("login-form"));
    const call = double.pending("reviewWorkbench")!;
    await click(button("Cancel"));
    world.answers.reviewWorkbench = reviewWorkbench;
    await doubleClick(await sidebarRow("signup"));
    expect(text(popup()!)).toContain("signup");
    const shown = text(popup()!);
    await answer(call, { requestId: fixtureId(0x5ff), state: "failed", code: "GIT_FAILED" });
    expect(text(popup()!)).toBe(shown);
  }, 30_000);

  test("the late reply of a canceled switch confirmation does not fill a new confirmation of the same branch", async () => {
    const world = branchWorld(respond);
    const { reviewWorkbench } = world.answers;
    delete world.answers.reviewWorkbench;
    const double = await mountWorkbench(workbench, world);
    const reply = (call: { args: unknown[] }) => respond(call.args[1] as Record<string, unknown>);
    await doubleClick(await sidebarRow("login-form"));
    const first = double.pending("reviewWorkbench")!;
    await click(button("Cancel"));
    await doubleClick(await sidebarRow("login-form"));
    const second = double.calls.filter((c) => c.operation === "reviewWorkbench").at(-1)!;
    expect(first === second).toBe(false);
    await answer(first, reply(first));
    expect(text(popup()!)).toContain("Loading…");
    await answer(second, reply(second));
    await click(radio("Discard changes")!);
    world.answers.reviewWorkbench = reviewWorkbench;
    await click(button("Discard and switch"));
    expect(double.count("runWorkbench")).toBe(1);
  }, 30_000);

  const WAITS = "Arbareto reads the Git facts.";
  const footer = () => text(document.querySelector("footer")!);
  test("a Confirm during the review of a switch without a dialog states the wait, and the end of that review clears the text", async () => {
    const world = branchWorld(respond);
    const double = await mountWorkbench(workbench, world);
    const { reviewWorkbench } = world.answers;
    delete world.answers.reviewWorkbench;
    await fromMenu("login-form", "Switch");
    const call = double.pending("reviewWorkbench")!;
    world.answers.reviewWorkbench = reviewWorkbench;
    const create = FLOWS.find((f) => f.name === "Create branch")!;
    await create.open();
    expect(footer()).not.toContain(WAITS);
    await click(button("Create"));
    expect(double.count("reviewWorkbench")).toBe(1);
    expect(footer()).toContain(WAITS);
    await answer(call, respond(call.args[1] as Record<string, unknown>));
    expect(footer()).not.toContain(WAITS);
  }, 30_000);

  // tasks.md T452: a form that the user opened during a review keeps its place, so no button changes its object below the pointer.
  const lease = { trackingRef: "refs/remotes/origin/login-page", expect: oid(9), count: 0, commits: [] };
  const destination = { remote: "origin", ref: "refs/heads/login-page", trackingRef: lease.trackingRef, url: "ssh://example.test/r.git", setUpstream: false, upstreamRebase: false, source: "tracking-ref" };
  for (const [name, row, item, operation, late] of [
    ["Delete", "login-form", "Delete…", "reviewWorkbench", reviewed("delete-branch", { ref: LOGIN_REF, oid: oid(4), onlyHere: 2, reflogKeeps: true, heldBy: null, current: false })],
    ["Delete that an included file refuses", "login-form", "Delete…", "reviewWorkbench", { requestId: fixtureId(0x5ff), state: "rejected", code: "WORKBENCH_UNAVAILABLE", result: { reason: "config-in-include" } }],
    ["Delete of a remote branch", "origin/login-page", "Delete remote branch…", "reviewSync", succeeded({ action: "delete-remote-branch", plan: { remotes: ["origin"], destination, lease }, syncReviewToken: fixtureId(0x301) })],
    ["Switch", "login-form", "Switch", "reviewWorkbench", reviewed("switch", switchPlan({ trackedChanges: 4 }))],
  ] as const) {
    test(`${name}: its late dialog does not replace the Create branch form that opened during the review (T452)`, async () => {
      const world = branchWorld(respond);
      world.answers.reviewWorkbench = undefined;
      world.answers.reviewSync = undefined;
      const double = await mountWorkbench(workbench, world);
      await fromMenu(row, item);
      const call = double.pending(operation)!;
      await FLOWS.find((f) => f.name === "Create branch")!.open();
      const shown = text(popup()!);
      await answer(call, late);
      expect(text(popup()!)).toBe(shown);
      expect(field("Branch name").value).toBe("topic");
      expect(buttons("Create")).toHaveLength(1);
      expect(double.count("runWorkbench") + double.count("sync")).toBe(0);
    }, 30_000);
  }

  test("a refusal after Cancel does not open the form again", async () => {
    const { double, call } = await hold(FLOWS[0]!);
    await click(button("Cancel"));
    await answer(call, { requestId: fixtureId(0x5ff), state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "name-exists", ref: LOGIN_REF } });
    expect(popup() === null).toBe(true);
    expect(double.count("runWorkbench")).toBe(0);
  });
});
