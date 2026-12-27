// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { BisectState, type ChangeEntry, type WorkspaceSnapshot } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { describedBy, statusBar } from "./commit-fake";
import { A, B, C, groups, historyList, keyMenu, menu, menuWorld, option, popover, radio, refused, reviewed, reviews, rightClick, stashRowWorld } from "./commit-menu-fake";
import { fixtureId } from "./bridge-contract";
import { stubLayout } from "./history-fake";
import { answer, button, click, menuItem, mountWorkbench, press, snapshot, succeeded, text, unmountAll, type World } from "./sync-fake";

// tasks.md T061 (feature 024, WP5). Story US1. Spec FR-005, FR-006, FR-010, FR-011, FR-013, FR-015, FR-030. Plan.md D7, D8, D11 "Menu", "Reasons", "Start confirmation", "Stop dialog", "Approved texts (late batch)".
// Not covered here: the `refreshing` reason of the start items and the `running` reason (no task defines the refresh signal of the menu yet).

printOrigin("../../src/frontend/history/CommitActions.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/bisect-texts.ts", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(async () => await unmountAll());

// Plan.md D11 "Menu", "Reasons", "Start confirmation", "Stop dialog", and "Approved texts (late batch)".
const START_BAD = "Start bisect: mark as bad…";
const START_GOOD = "Start bisect: mark as good…";
const MARK_BAD = "Mark as bad";
const MARK_GOOD = "Mark as good";
const SKIP = "Skip this commit";
const STOP = "Stop bisect…";
const COPY = "Copy commit ID";
// Feature 024 tasks.md T092: a stash row keeps this item.
const TAG = "Create tag here…";
// Feature 026 spec FR-002: its own group, just before Copy commit ID.
const FIND = "Find in files…";
// Feature 016 spec FR-030: the Compare group follows the Bisect group. No mark is set, so the second item has no short ID.
const COMPARE = ["Mark for comparison", "Compare with marked commit", "Compare with working tree"];
const ALREADY = "This commit already has a bisect mark.";
const BOTH = "Mark a good commit and a bad commit first.";
const NOT_MARKABLE = "The bisect cannot take more marks. See the bisect bar.";
const DIRTY = "You have changes to tracked files. Commit or stash them first.";
const STOP_DIRTY = "You have changes to tracked files. Git cannot check out the start commit.";
const UNBORN = "This branch has no commits.";
const REFRESHING = "Arbareto is reading the bisect state. Wait for the result.";
const OPERATIONS = [
  ["merging", "A merge is in progress. Finish or abort it first."],
  ["rebasing", "A rebase is in progress. Finish or abort it first."],
  ["cherry-picking", "A cherry-pick is in progress. Finish or abort it first."],
  ["reverting", "A revert is in progress. Finish or abort it first."],
  ["sequencer-active", "A cherry-pick or revert sequence is in progress. Finish or abort it first."],
  // Main-session decision 2026-12-11: the NoticeBand sentence alone.
  ["unknown", "Arbareto cannot identify the Git operation in progress."],
] as const;

/** A `readBisect` state over the history A, B, C: A is bad, C is good, and HEAD is B, the one commit left to test. It passes the contract refine. */
const state = (fields: Partial<BisectState> = {}): BisectState =>
  BisectState.parse({ state: "testing", bad: A, good: [C], skip: [], head: B, rangeCount: 2, ancestorsOk: true, mergeBase: null, firstBad: null, subject: null, possible: null, headMarked: false, ...fields });
const UNKNOWN_STATE: Partial<BisectState> = { state: "unknown", bad: null, good: [], rangeCount: null };

const unstaged = (path: string): ChangeEntry => ({ entryId: crypto.randomUUID(), category: "unstaged", path, pathBytes: Buffer.from(path).toString("base64") }) as ChangeEntry;

/** Contract Δ3 review plans. The run stays pending, so a test counts the runs. */
function reviewOf(args: unknown[]) {
  const p = args[1] as Record<string, unknown>;
  if (p.action === "bisect-stop") return reviewed("bisect-stop", { stay: p.stay });
  if (p.action === "bisect-next") return reviewed("bisect-next", {});
  return reviewed(String(p.action), { commit: p.commit, mark: p.mark });
}

/** A History world with the bisect fact `fact`. The frontend reads the state with `readBisect` (plan.md D3). */
function bisectWorld(fact: WorkspaceSnapshot["bisect"], bisect: BisectState | null, fields: Partial<World> = {}): World {
  const world = menuWorld(fields);
  world.answers.readWorkspace = () => succeeded({ ...snapshot(world), bisect: fact });
  world.answers.readBisect = bisect === null ? undefined : () => succeeded(bisect);
  world.answers.reviewWorkbench = reviewOf;
  return world;
}

const reason = (label: string) => describedBy(menuItem(label)) || null;
const unavailable = (label: string) => menuItem(label).getAttribute("aria-disabled") === "true";
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"], [role="alertdialog"]');
const runs = (double: { count(operation: string): number }) => double.count("runWorkbench");

describe("the Bisect group (spec FR-010, FR-011, plan.md D7)", () => {
  for (const [fact, bisect, items] of [
    ["none", null, [START_BAD, START_GOOD]],
    ["active", state(), [MARK_BAD, MARK_GOOD, SKIP, STOP]],
    ["unknown", state(UNKNOWN_STATE), [STOP]],
  ] as const) {
    test(`fact ${fact}: the group holds ${items.join(", ")} and comes before the Copy commit ID group, with the 016 Compare group and the 026 Find in files… group between them`, async () => {
      await mountWorkbench(workbench, bisectWorld(fact, bisect));
      await rightClick(option(B));
      const all = groups();
      const at = all.findIndex((g) => g.includes(items[0]!));
      expect(all[at]).toEqual([...items]);
      expect(all[at + 1]).toEqual(COMPARE);
      expect(all[at + 2]).toEqual([FIND]);
      expect(all[at + 3]).toEqual([COPY]);
      // Spec FR-011: the items get no new keys.
      for (const label of items) {
        expect(menuItem(label).hasAttribute("aria-keyshortcuts")).toBe(false);
        expect(menuItem(label).querySelector('[data-slot$="shortcut"]')).toBeNull();
      }
    });
  }

  test("fact none: no mark item and no Stop item show", async () => {
    await mountWorkbench(workbench, bisectWorld("none", null));
    await rightClick(option(B));
    for (const label of [MARK_BAD, MARK_GOOD, SKIP, STOP]) expect(groups().flat()).not.toContain(label);
  });

  test("fact active: no start item shows", async () => {
    await mountWorkbench(workbench, bisectWorld("active", state()));
    await rightClick(option(B));
    for (const label of [START_BAD, START_GOOD]) expect(groups().flat()).not.toContain(label);
  });

  test("a stash row shows no Bisect group and keeps Create tag here…; a commit row keeps the Bisect group (spec FR-011, tasks.md T092)", async () => {
    const W0 = "e0e0e0e0e0e0".padEnd(40, "5");
    await mountWorkbench(workbench, stashRowWorld(W0, bisectWorld("none", null)));
    await keyMenu(W0);
    expect([...(menu()?.querySelectorAll('[data-slot="dropdown-menu-label"]') ?? [])].map(text)).toContain("stash@{0}");
    expect(groups().flat()).toContain(TAG);
    for (const label of [START_BAD, START_GOOD]) expect(groups().flat()).not.toContain(label);
    await press(document.activeElement!, "Escape");
    expect(menu()).toBeNull();
    await rightClick(option(B));
    expect(groups()).toContainEqual([START_BAD, START_GOOD]);
  });
});

describe("availability reasons (spec FR-005, FR-006, FR-013, plan.md D7)", () => {
  test("testing: an unmarked commit has every item available", async () => {
    await mountWorkbench(workbench, bisectWorld("active", state()));
    await rightClick(option(B));
    for (const label of [MARK_BAD, MARK_GOOD, SKIP, STOP]) expect(reason(label)).toBeNull();
  });

  for (const marked of [A, C]) {
    test(`testing: the commit with the ${marked === A ? "bad" : "good"} mark has each mark item unavailable with already-marked, and Stop available`, async () => {
      await mountWorkbench(workbench, bisectWorld("active", state()));
      await rightClick(option(marked));
      for (const label of [MARK_BAD, MARK_GOOD, SKIP]) {
        expect(unavailable(label)).toBe(true);
        expect(reason(label)).toBe(ALREADY);
      }
      expect(reason(STOP)).toBeNull();
    });
  }

  test("waiting-good: Skip needs both marks; Mark as bad and Mark as good stay available", async () => {
    await mountWorkbench(workbench, bisectWorld("active", state({ state: "waiting-good", good: [], rangeCount: null })));
    await rightClick(option(B));
    expect(reason(SKIP)).toBe(BOTH);
    expect(reason(MARK_BAD)).toBeNull();
    expect(reason(MARK_GOOD)).toBeNull();
  });

  for (const bisect of [
    state({ state: "result", good: [B], rangeCount: 1, firstBad: A, head: A, headMarked: true, subject: "Commit 0" }),
    state({ state: "only-skipped", skip: [B], possible: [A, B].toSorted(), headMarked: true }),
    state({ state: "unsupported", reason: "path-filter" }),
    state({ state: "inconsistent", rangeCount: 0 }),
    state(UNKNOWN_STATE),
  ]) {
    test(`${bisect.state}: every mark item is unavailable with not-markable, and Stop stays available`, async () => {
      await mountWorkbench(workbench, bisectWorld("active", bisect));
      // Service order (bisect.ts `bisect-mark`): not-markable comes before already-marked.
      await rightClick(option(B));
      for (const label of [MARK_BAD, MARK_GOOD, SKIP]) expect(reason(label)).toBe(NOT_MARKABLE);
      expect(reason(STOP)).toBeNull();
    });
  }

  // Spec FR-015. The history rows stay, so the commit menu opens on an unborn HEAD.
  test("an unborn HEAD makes the start items unavailable with unborn", async () => {
    await mountWorkbench(workbench, bisectWorld("none", null, { head: { state: "unborn", target: "refs/heads/main" }, branches: [] }));
    await rightClick(option(B));
    for (const label of [START_BAD, START_GOOD]) expect(reason(label)).toBe(UNBORN);
  });

  test("tracked changes make the start items unavailable with dirty-tree", async () => {
    await mountWorkbench(workbench, bisectWorld("none", null, { entries: [unstaged("a.txt")] }));
    await rightClick(option(B));
    for (const label of [START_BAD, START_GOOD]) expect(reason(label)).toBe(DIRTY);
  });

  test("tracked changes make the mark items unavailable with dirty-tree; Stop stays available", async () => {
    await mountWorkbench(workbench, bisectWorld("active", state(), { entries: [unstaged("a.txt")] }));
    await rightClick(option(B));
    for (const label of [MARK_BAD, MARK_GOOD, SKIP]) expect(reason(label)).toBe(DIRTY);
    expect(reason(STOP)).toBeNull();
  });

  for (const [operationState, text] of OPERATIONS) {
    test(`${operationState}: every bisect item, Stop included, is unavailable with "${text}"`, async () => {
      for (const [fact, bisect, items] of [
        ["none", null, [START_BAD, START_GOOD]],
        ["active", state(), [MARK_BAD, MARK_GOOD, SKIP, STOP]],
      ] as const) {
        await mountWorkbench(workbench, bisectWorld(fact, bisect, { operationState }));
        await rightClick(option(B));
        for (const label of items) {
          expect(unavailable(label)).toBe(true);
          expect(reason(label)).toBe(text);
        }
        await unmountAll();
      }
    });
  }
});

describe("start confirmation (spec FR-010, plan.md D8)", () => {
  for (const [label, mark] of [
    [START_BAD, "bad"],
    [START_GOOD, "good"],
  ] as const) {
    test(`${label} opens the start confirmation at the row with Cancel focused; only Start bisect runs bisect-start with the full ID and the mark ${mark}`, async () => {
      const double = await mountWorkbench(workbench, bisectWorld("none", null));
      await rightClick(option(B));
      await click(menuItem(label));
      const pop = popover()!;
      expect(text(pop)).toContain("Start bisect?");
      expect(text(pop)).toContain("Git checks out commits to test. Your branches do not change. Use Stop bisect to return.");
      expect(document.activeElement).toBe(button("Cancel", pop));
      expect(runs(double)).toBe(0);
      await click(button("Start bisect", pop));
      expect(reviews(double)).toContainEqual({ action: "bisect-start", commit: B, mark });
      expect(runs(double)).toBe(1);
      // Plan.md D11 "Runs" (approved 2026-12-12).
      expect(statusBar()).toContain("Starting bisect in ");
    });
  }

  test("Escape closes the start confirmation, runs nothing, and returns the focus to the History list", async () => {
    const double = await mountWorkbench(workbench, bisectWorld("none", null));
    await keyMenu(B);
    await click(menuItem(START_BAD));
    await press(document.activeElement!, "Escape");
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(historyList());
    expect(runs(double)).toBe(0);
  });

  // Plan.md D4: a start that stops between its two steps leaves a session without a mark. The service gives `failed-with-effects` with the state `waiting-both`.
  // Control: remove the `outputTail !== ""` check in `bisectDone`; the Cancel case must fail.
  for (const [label, outputTail, line] of [
    ["a mark step that fails shows the output line", "error: cannot lock ref\n", "Git stopped. See the output."],
    ["a Cancel between the steps has no output, so the line names the effects and no output", "", "Start bisect did not complete and left effects: FAILED_WITH_EFFECTS"],
  ] as const) {
    test(`a start that leaves a session without a mark shows the bar with Stop: ${label}`, async () => {
      const world = bisectWorld("none", null);
      const double = await mountWorkbench(workbench, world);
      const bar = () => document.querySelector<HTMLElement>('section[aria-label="Bisect"]');
      await rightClick(option(B));
      await click(menuItem(START_BAD));
      await click(button("Start bisect", popover()!));
      expect(bar()).toBeNull();
      const waiting = state({ state: "waiting-both", bad: null, good: [], rangeCount: null });
      world.answers.readWorkspace = () => succeeded({ ...snapshot(world), bisect: "active" });
      world.answers.readBisect = () => succeeded(waiting);
      await answer(double.pending("runWorkbench"), { requestId: "r", state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", result: { action: "bisect-start", head: world.head, refs: [], bisect: waiting, outputTail } });
      expect(statusBar()).toContain(line);
      if (outputTail === "") expect(statusBar()).not.toContain("See the output");
      else expect(text(document.body)).toContain("error: cannot lock ref");
      expect(text(bar()!)).toContain("Bisect: mark a bad commit and a good commit.");
      expect(button("Stop bisect…", bar()!).getAttribute("aria-disabled")).not.toBe("true");
    });
  }
});

describe("marks (spec FR-011)", () => {
  for (const [label, mark] of [
    [MARK_BAD, "bad"],
    [MARK_GOOD, "good"],
    [SKIP, "skip"],
  ] as const) {
    test(`${label} runs at once without a confirmation: one run of bisect-mark with the full ID and the mark ${mark}`, async () => {
      const double = await mountWorkbench(workbench, bisectWorld("active", state()));
      await rightClick(option(B));
      await click(menuItem(label));
      expect(popover()).toBeNull();
      expect(dialog()).toBeNull();
      expect(reviews(double)).toContainEqual({ action: "bisect-mark", commit: B, mark });
      expect(runs(double)).toBe(1);
      // Plan.md D11 "Runs" (approved 2026-12-12): one run name for bad, good, and skip.
      expect(statusBar()).toContain("Marking commit in ");
      expect(statusBar()).not.toContain(`${label} in `);
    });
  }

  // Control: run at once with `unreachable` in the plan; both tests must fail.
  const LEAVES = `Commit ${B.slice(0, 12)} is on no branch. After the switch, only the reflog keeps it.`;
  const leaving = () => {
    const world = bisectWorld("active", state());
    world.answers.reviewWorkbench = (args) => {
      const response = reviewOf(args) as { result: { plan: object } };
      return { ...response, result: { ...response.result, plan: { ...response.result.plan, unreachable: B } } };
    };
    return world;
  };
  test("a mark that leaves a commit of the user on no branch asks first with the Switch text; Cancel runs nothing", async () => {
    const double = await mountWorkbench(workbench, leaving());
    await rightClick(option(B));
    await click(menuItem(MARK_GOOD));
    expect(text(popover()!)).toContain("Mark commit?");
    expect(text(popover()!)).toContain(LEAVES);
    await click(button("Cancel", popover()!));
    expect(popover()).toBeNull();
    expect(runs(double)).toBe(0);
    await click(button("Good", document.querySelector<HTMLElement>('section[aria-label="Bisect"]')!));
    await click(button("Mark commit", popover()!));
    expect(runs(double)).toBe(1);
    expect(popover()).toBeNull();
  });

  test("the late question of a mark does not replace the Stop dialog that opened during its review (T452)", async () => {
    const world = leaving();
    const respond = world.answers.reviewWorkbench as (args: unknown[]) => unknown;
    world.answers.reviewWorkbench = undefined;
    const double = await mountWorkbench(workbench, world);
    await rightClick(option(B));
    await click(menuItem(MARK_GOOD));
    const review = double.pending("reviewWorkbench")!;
    await rightClick(option(B));
    await click(menuItem(STOP));
    await answer(review, respond(review.args));
    expect(text(dialog()!)).toContain("Stop bisect?");
    expect(popover() === null).toBe(true);
    expect(runs(double)).toBe(0);
  });

  test("Check out next commit and Stop bisect ask with the same text", async () => {
    const double = await mountWorkbench(workbench, leaving());
    await click(button("Check out next commit", document.querySelector<HTMLElement>('section[aria-label="Bisect"]')!));
    expect(text(popover()!)).toContain(LEAVES);
    await click(button("Cancel", popover()!));
    await rightClick(option(B));
    await click(menuItem(STOP));
    await click(button("Stop bisect", dialog()!));
    expect(runs(double)).toBe(0);
    expect(dialog()).toBeNull();
    expect(text(popover()!)).toContain(LEAVES);
    await click(button("Stop bisect", popover()!));
    expect(runs(double)).toBe(1);
  });

  test("before the first readBisect state, the mark items are unavailable with refreshing (plan.md D11, approved 2026-12-12)", async () => {
    await mountWorkbench(workbench, bisectWorld("active", null));
    await rightClick(option(B));
    for (const label of [MARK_BAD, MARK_GOOD, SKIP]) {
      expect(unavailable(label)).toBe(true);
      expect(reason(label)).toBe(REFRESHING);
    }
  });

  test("Check out next commit in the bar runs bisect-next with its running text (plan.md D11 \"Runs\")", async () => {
    const double = await mountWorkbench(workbench, bisectWorld("active", state()));
    await click(button("Check out next commit", document.querySelector<HTMLElement>('section[aria-label="Bisect"]')!));
    expect(reviews(double)).toContainEqual({ action: "bisect-next" });
    expect(runs(double)).toBe(1);
    expect(statusBar()).toContain("Checking out next commit in ");
  });

  // Main-session decision 2026-12-12: the expiry text names the control the user selected, not the run name.
  const EXPIRED = (control: string) => `The review expired. Arbareto changed nothing. Select ${control} again.`;
  for (const label of [MARK_BAD, MARK_GOOD, SKIP]) {
    test(`an expired review from the menu item ${label} names ${label}`, async () => {
      const double = await mountWorkbench(workbench, bisectWorld("active", state()));
      await rightClick(option(B));
      await click(menuItem(label));
      await answer(double.pending("runWorkbench"), { requestId: "r", state: "rejected", code: "APPROVAL_EXPIRED" });
      expect(statusBar()).toContain(EXPIRED(label));
      expect(statusBar()).not.toContain(EXPIRED("Mark commit"));
    });
  }

  for (const [label, mark] of [
    ["Bad", "bad"],
    ["Good", "good"],
    ["Skip", "skip"],
  ] as const) {
    test(`an expired review from the bar button ${label} names ${label}`, async () => {
      const double = await mountWorkbench(workbench, bisectWorld("active", state()));
      await click(button(label, document.querySelector<HTMLElement>('section[aria-label="Bisect"]')!));
      expect(reviews(double)).toContainEqual({ action: "bisect-mark", commit: B, mark, expectHead: B });
      await answer(double.pending("runWorkbench"), { requestId: "r", state: "rejected", code: "APPROVAL_EXPIRED" });
      expect(statusBar()).toContain(EXPIRED(label));
      expect(statusBar()).not.toContain(EXPIRED("Mark commit"));
    });
  }

  test("the keyboard reaches the marks: Shift+F10 opens the menu, and Enter on Mark as good runs it", async () => {
    const double = await mountWorkbench(workbench, bisectWorld("active", state()));
    await keyMenu(B);
    expect(menu()).not.toBeNull();
    await act(async () => menuItem(MARK_GOOD).focus());
    await press(menuItem(MARK_GOOD), "Enter");
    expect(reviews(double)).toContainEqual({ action: "bisect-mark", commit: B, mark: "good" });
    expect(runs(double)).toBe(1);
  });
});

describe("a repository switch during a bisect review", () => {
  test("a switch to another repository and back drops the review", async () => {
    const world = bisectWorld("active", state());
    const double = await mountWorkbench(workbench, world);
    await rightClick(option(B));
    world.answers.reviewWorkbench = undefined;
    await click(menuItem(MARK_GOOD));
    const review = double.pending("reviewWorkbench")!;
    const first = double.calls.find((c) => c.operation === "readWorkspace")!.args[0] as { repositoryId: string };
    for (const repositoryId of [fixtureId(77), first.repositoryId]) {
      await click([...document.querySelectorAll<HTMLElement>('[role="menubar"] [role="menuitem"]')].find((e) => text(e) === "Repository")!);
      await click(menuItem("Open folder…"));
      await answer(double.pending("chooseRepository"), succeeded({ repositoryId, generation: 1, worktreeKey: "b".repeat(64) }));
    }
    await answer(review, reviewOf(review.args));
    expect(runs(double)).toBe(0);
  });
});

describe("Stop dialog (spec FR-005, FR-030, plan.md D8)", () => {
  test("Stop bisect… opens a modal dialog with the two choices, Return to the start preselected, and Cancel focused", async () => {
    const double = await mountWorkbench(workbench, bisectWorld("active", state()));
    await rightClick(option(B));
    await click(menuItem(STOP));
    const d = dialog()!;
    expect(d).not.toBeNull();
    expect(text(d)).toContain("Stop bisect?");
    expect(text(d)).toContain("Git removes the bisect marks and the bisect log.");
    expect(radio("Return to the start", d).checked).toBe(true);
    expect(text(radio("Return to the start", d).closest("label")!)).toContain("Git checks out the branch or commit where the bisect started.");
    expect(radio("Stay at the current commit", d).checked).toBe(false);
    expect(document.activeElement).toBe(button("Cancel", d));
    expect(runs(double)).toBe(0);
    // Plan.md D8, user decision 2026-12-11: a normal button, not a danger button.
    expect(button("Stop bisect", d).classList.contains("danger-button")).toBe(false);
    expect(button("Stop bisect", d).classList.contains("text-destructive")).toBe(false);
  });

  for (const [choice, stay] of [
    ["Return to the start", false],
    ["Stay at the current commit", true],
  ] as const) {
    test(`Stop bisect with "${choice}" runs bisect-stop with stay ${stay}`, async () => {
      const double = await mountWorkbench(workbench, bisectWorld("active", state()));
      await rightClick(option(B));
      await click(menuItem(STOP));
      await click(radio(choice, dialog()!));
      await click(button("Stop bisect", dialog()!));
      expect(reviews(double)).toContainEqual({ action: "bisect-stop", stay, expect: { head: B, bad: A } });
      expect(runs(double)).toBe(1);
      expect(statusBar()).toContain("Stopping bisect in ");
    });
  }

  test("another choice during the review runs nothing, and the next Stop bisect runs that choice", async () => {
    const world = bisectWorld("active", state());
    const double = await mountWorkbench(workbench, world);
    await rightClick(option(B));
    await click(menuItem(STOP));
    world.answers.reviewWorkbench = undefined;
    await click(button("Stop bisect", dialog()!));
    const review = double.pending("reviewWorkbench")!;
    world.answers.reviewWorkbench = reviewOf;
    await click(radio("Stay at the current commit", dialog()!));
    await answer(review, reviewOf(review.args));
    expect(runs(double)).toBe(0);
    await click(button("Stop bisect", dialog()!));
    expect(reviews(double).at(-1)).toEqual({ action: "bisect-stop", stay: true, expect: { head: B, bad: A } });
    expect(runs(double)).toBe(1);
  });

  test("Escape closes the Stop dialog and runs nothing", async () => {
    const double = await mountWorkbench(workbench, bisectWorld("active", state()));
    await keyMenu(B);
    await act(async () => menuItem(STOP).focus());
    await press(menuItem(STOP), "Enter");
    expect(dialog()).not.toBeNull();
    await press(document.activeElement!, "Escape");
    expect(dialog()).toBeNull();
    expect(runs(double)).toBe(0);
  });

  test("tracked changes make Return to the start unavailable with stop-dirty-tree; Stay at the current commit stays available", async () => {
    const world = bisectWorld("active", state(), { entries: [unstaged("a.txt")] });
    // Spec FR-005: the service review refuses only "Return to the start".
    world.answers.reviewWorkbench = (args) => ((args[1] as { stay?: boolean }).stay === false ? refused("WORKBENCH_UNAVAILABLE", { reason: "dirty-tree" }) : reviewOf(args));
    const double = await mountWorkbench(workbench, world);
    await rightClick(option(B));
    await click(menuItem(STOP));
    const d = dialog()!;
    expect(text(radio("Return to the start", d).closest("label")!)).toContain(STOP_DIRTY);
    expect(button("Stop bisect", d).getAttribute("aria-disabled")).toBe("true");
    await click(button("Stop bisect", d));
    expect(runs(double)).toBe(0);
    await click(radio("Stay at the current commit", d));
    expect(button("Stop bisect", d).getAttribute("aria-disabled") ?? "false").toBe("false");
    await click(button("Stop bisect", d));
    expect(reviews(double)).toContainEqual({ action: "bisect-stop", stay: true, expect: { head: B, bad: A } });
    expect(runs(double)).toBe(1);
  });

  test("another bisect than the shown one refuses Stop, closes the dialog, and says so in the status bar", async () => {
    const world = bisectWorld("active", state());
    world.answers.reviewWorkbench = () => refused("STALE_REVIEW", { reason: "bisect-changed" });
    const double = await mountWorkbench(workbench, world);
    await rightClick(option(B));
    await click(menuItem(STOP));
    await click(button("Stop bisect", dialog()!));
    expect(runs(double)).toBe(0);
    expect(dialog()).toBeNull();
    expect(statusBar()).toContain("The repository changed before the action started. Arbareto changed nothing. Try again.");
  });

  test("the fact unknown keeps Stop bisect…, and its dialog opens", async () => {
    await mountWorkbench(workbench, bisectWorld("unknown", state(UNKNOWN_STATE)));
    await rightClick(option(B));
    await click(menuItem(STOP));
    expect(dialog()).not.toBeNull();
  });
});
