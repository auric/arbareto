// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { RANGE_REFUSALS, RebaseRange, type WorkspaceSnapshot } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";
import { describedBy } from "./commit-fake";
import { A, B, C, groups, keyMenu, menuWorld, refused, reviewed, reviews, rightClick, short, TOKEN } from "./commit-menu-fake";
import { stubLayout } from "./history-fake";
import { answer, button, click, itemLabel, menuItem, mountWorkbench, oid, press, settle, snapshot, succeeded, text, unmountAll, warmWorkbench, type World } from "./sync-fake";

// Feature 023 tasks.md T019 and T020, the wiring: the menu item, the dock, the start, and the results. Spec FR-001 to FR-003, FR-022 to FR-024, FR-047.

for (const file of ["app/Workbench.tsx", "rebase/useRebase.tsx", "rebase/texts.ts", "history/CommitActions.tsx", "status/OperationStatus.tsx"]) printOrigin(`../../src/frontend/${file}`, import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");
const { RANGE_REFUSAL_TEXTS, reviewRefusalText } = await import("../../src/frontend/rebase/texts");
await warmWorkbench(workbench);
let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(unmountAll);

const ITEM = "Rebase current branch (main) interactively onto here…";
const QUESTION = "Discard your changes to the list?";
const STALE = "The branch changed after you opened the editor. The rebase did not start. Reload the list.";
const X = "e5f6a1b2c3d4".padEnd(40, "5");
const Y = "f6a1b2c3d4e5".padEnd(40, "6");
const commit = (id: string, title: string) => ({ oid: id, parents: [oid(7)], title, author: { name: "N", email: "n@example.invalid" }, message: `${title}\n`, messageCut: false, invalidUtf8: false });
const range = (over: Partial<RebaseRange> = {}) =>
  RebaseRange.parse({
    head: { branch: "refs/heads/main", oid: A },
    base: B,
    commits: [commit(X, "First"), commit(Y, "Second")],
    merges: 0,
    published: { count: 0, ids: [] },
    forceNote: null,
    otherBranches: [],
    clean: true,
    autoSquash: null,
    autosquashOrder: [X, Y].map((id) => ({ oid: id, action: "pick" })),
    digest: "a".repeat(64),
    ...over,
  });
const branchEntry = (name: string, current: boolean) => ({ ref: `refs/heads/${name}`, kind: "local", name, invalidUtf8: false, oid: A, upstream: null, tracking: null, heldBy: null, current, localName: null });
function world(fields: Partial<World> = {}): World {
  const w = menuWorld(fields);
  w.answers.readRebaseRange = () => succeeded(range());
  w.answers.readWorktrees = () => succeeded({ entries: [] });
  w.answers.reviewWorkbench = undefined;
  w.answers.runWorkbench = undefined;
  return w;
}
const editor = () => [...document.querySelectorAll("h2")].find((h) => text(h).startsWith("Interactive rebase of "))?.closest("section") ?? null;
const list = () => document.querySelector<HTMLElement>('[role="listbox"][aria-label="Commits to rebase"]')!;
const rows = () => [...list().querySelectorAll<HTMLElement>('[role="option"]')].map((o) => `${o.dataset.oid!.slice(0, 2)}:${o.dataset.action}`);
const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const status = () => text(document.querySelector("footer")!);
const startButton = () => button("Start rebase (Ctrl+Enter)");
const plan = { branch: "refs/heads/main", head: A, base: B, rebaseMerges: false, counts: { pick: 1, reword: 0, edit: 0, squash: 0, fixup: 0, "fixup-c": 0, drop: 1 } };
const facts = { kind: "stopped", stopped: { oid: X, title: "First" }, step: { n: 1, m: 2 }, own: true, planPresent: true, branch: "refs/heads/main" } as NonNullable<WorkspaceSnapshot["rebase"]>;

async function open(w = world()) {
  const double = await mountWorkbench(workbench, w);
  await keyMenu(B);
  await click(menuItem(ITEM));
  return double;
}
/** Sets the first row to Drop, so the list has a change. */
async function edit() {
  await act(async () => list().focus());
  await press(list(), "D");
  expect(rows()).toEqual(["e5:drop", "f6:pick"]);
}
async function openEdited(w = world()) {
  const double = await open(w);
  await edit();
  return double;
}
async function start(double: Awaited<ReturnType<typeof open>>) {
  await click(startButton());
  await answer(double.pending("reviewWorkbench"), reviewed("interactive-rebase", plan));
}
const ran = (outcome: string, fields: Record<string, unknown>, state = "succeeded") => ({ ...succeeded({ action: "interactive-rebase", outcome, ...fields }), state });

describe("the commit menu item (FR-001, FR-002)", () => {
  test("the item follows Reset, has no key, and opens the editor with the commit as the base", async () => {
    const double = await mountWorkbench(workbench, world());
    await rightClick(document.querySelector(`[data-row-id="${B}"]`)!);
    expect(groups()[2]).toEqual(["Reset current branch (main) to here…", ITEM]);
    expect(describedBy(menuItem(ITEM))).toBe("");
    expect(menuItem(ITEM).hasAttribute("aria-keyshortcuts")).toBe(false);
    await click(menuItem(ITEM));
    expect(double.calls.filter((c) => c.operation === "readRebaseRange").map((c) => c.args[1])).toEqual([{ base: B }]);
    expect(text(editor()!.querySelector("h2")!)).toBe(`Interactive rebase of main onto ${short(B)} Commit 1`);
    expect(rows()).toEqual(["e5:pick", "f6:pick"]);
  });

  test("the item states at-head, detached, and unborn", async () => {
    await mountWorkbench(workbench, world());
    await keyMenu(A);
    expect(describedBy(menuItem(ITEM))).toBe("No commits come after this commit.");
    await unmountAll();
    await mountWorkbench(workbench, world({ head: { state: "detached", oid: A }, branches: [] }));
    await keyMenu(B);
    expect(describedBy(menuItem("Rebase current branch interactively onto here…"))).toBe("HEAD is detached. Switch to a branch first.");
    await unmountAll();
    await mountWorkbench(workbench, world({ head: { state: "unborn", target: "refs/heads/main" }, branches: [] }));
    await keyMenu(B);
    expect(describedBy(menuItem(ITEM))).toBe("The current branch has no commit yet.");
  });

  test("a refused range read shows its text", async () => {
    for (const reason of RANGE_REFUSALS) {
      const w = world();
      w.answers.readRebaseRange = () => refused("WORKBENCH_UNAVAILABLE", { reason });
      await open(w);
      expect(text(editor()!.querySelector('[role="alert"]')!)).toBe(RANGE_REFUSAL_TEXTS[reason]);
      await unmountAll();
    }
  });
});

describe("the dock", () => {
  const menubar = async (name: string, label: string) => {
    const trigger = [...document.querySelectorAll<HTMLElement>('[role="menubar"] [role="menuitem"]')].find((e) => text(e) === name)!;
    await act(async () => trigger.focus());
    await click(trigger);
    await click([...document.querySelectorAll<HTMLElement>('[data-slot="menubar-content"] [role="menuitem"]')].find((e) => itemLabel(e) === label)!);
  };
  const branchMenu = async (label: string) => {
    const toggle = document.querySelector<HTMLElement>('button[aria-label="Show references"]');
    if (toggle !== null && toggle.getAttribute("aria-expanded") !== "true") await click(toggle);
    await rightClick([...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((e) => (e.getAttribute("aria-label") ?? "").startsWith("topic"))!);
    await click(menuItem(label));
  };
  const OPENERS: [title: string, run: () => Promise<void>][] = [
    ["Git command log", () => menubar("View", "Git command log")],
    ["Add submodule", () => menubar("Repository", "Add submodule…")],
    ["Stash changes", () => click(button("Stash changes"))],
    ["Upstream of topic", () => branchMenu("Set upstream…")],
    ["Merge topic into main", () => branchMenu("Merge into current branch (main)…")],
    [
      "Add worktree",
      async () => {
        await click(document.querySelector<HTMLElement>('header [data-slot="worktree-button"]')!);
        await click([...document.querySelectorAll<HTMLElement>('[role="listbox"][aria-label="Worktrees"] [role="option"]')].find((o) => itemLabel(o) === "Add worktree…")!);
      },
    ],
  ];
  const titles = () => [...document.querySelectorAll<HTMLElement>('section[aria-label="Dock"] h2')].filter((h) => h.closest("[hidden]") === null).map((h) => text(h));
  const dockWorld = () => {
    const track = { state: "none" } as const;
    const w = world({ branches: [{ name: "main", objectId: A, upstream: null, upstreamObjectId: null, track, current: true }, { name: "topic", objectId: B, upstream: null, upstreamObjectId: null, track, current: false }] });
    w.answers.readBranches = () => succeeded({ entries: [branchEntry("main", true), branchEntry("topic", false)] });
    return w;
  };

  for (const [title, run] of OPENERS) {
    test(`"${title}" asks before it replaces a changed list, and Cancel keeps the list`, async () => {
      await openEdited(dockWorld());
      await run();
      expect(text(dialog()!)).toContain(QUESTION);
      expect(document.activeElement).toBe(button("Cancel", dialog()!));
      await click(button("Cancel", dialog()!));
      expect(dialog()).toBeNull();
      expect(rows()).toEqual(["e5:drop", "f6:pick"]);
      expect(titles()).not.toContain(title);
      await run();
      await click(button("Discard", dialog()!));
      expect(editor()).toBeNull();
      expect(titles()).toContain(title);
    });

    test(`"${title}" replaces an unchanged list at once, and the editor replaces "${title}"`, async () => {
      await open(dockWorld());
      await run();
      expect(dialog()).toBeNull();
      expect(editor()).toBeNull();
      expect(titles()).toContain(title);
      await keyMenu(B);
      await click(menuItem(ITEM));
      expect(editor()).not.toBeNull();
      expect(titles()).not.toContain(title);
    });
  }

  test("a panel that Cancel refused does not show after the editor closes", async () => {
    await openEdited(dockWorld());
    await click(button("Stash changes"));
    await click(button("Cancel", dialog()!));
    await click(button("Close interactive rebase panel", editor()!));
    await click(button("Discard", dialog()!));
    expect(titles()).toEqual(["Selected commit"]);
  });

  test("a second base asks first", async () => {
    const double = await openEdited();
    await keyMenu(C);
    await click(menuItem(ITEM));
    expect(dialog()).not.toBeNull();
    expect(double.count("readRebaseRange")).toBe(1);
    await click(button("Discard", dialog()!));
    expect(double.calls.findLast((c) => c.operation === "readRebaseRange")!.args[1]).toEqual({ base: C });
    expect(dialog()).toBeNull();
  });

  test("the Commit view hides the dock and keeps the changed list", async () => {
    await openEdited();
    const views = document.querySelector<HTMLElement>('header nav[aria-label="Views"]')!;
    await click(button("Commit", views));
    expect(dialog()).toBeNull();
    await click(button("History", views));
    expect(rows()).toEqual(["e5:drop", "f6:pick"]);
  });
});

describe("another repository", () => {
  const other = () => succeeded({ repositoryId: fixtureId(77), generation: 1, worktreeKey: "b".repeat(64) });

  test("Open folder asks first. Cancel opens nothing, and Discard opens the folder", async () => {
    const double = await openEdited();
    await press(document.body, "o", { ctrlKey: true });
    expect(text(dialog()!)).toContain(QUESTION);
    await click(button("Cancel", dialog()!));
    expect(double.count("chooseRepository")).toBe(0);
    await press(document.body, "o", { ctrlKey: true });
    await click(button("Discard", dialog()!));
    expect(double.count("chooseRepository")).toBe(1);
  });

  test("a question, a range, and a review of the old repository show and start nothing in the new one", async () => {
    const w = world();
    w.answers.chooseRepository = undefined;
    const double = await open(w);
    // The folder dialog opens first, so its answer can arrive during a later question.
    await press(document.body, "o", { ctrlKey: true });
    await edit();
    await click(startButton());
    await keyMenu(C);
    await click(menuItem(ITEM));
    expect(dialog()).not.toBeNull();
    await answer(double.pending("chooseRepository"), other());
    expect(dialog()).toBeNull();
    expect(editor()).toBeNull();
    const before = status();
    await answer(double.pending("reviewWorkbench"), reviewed("interactive-rebase", plan));
    expect(double.count("runWorkbench")).toBe(0);
    expect(editor()).toBeNull();
    expect(status()).toBe(before);
  });

  test("a result of the old repository shows nothing in the new one", async () => {
    const w = world();
    w.answers.chooseRepository = undefined;
    const double = await open(w);
    await press(document.body, "o", { ctrlKey: true });
    await edit();
    await start(double);
    await answer(double.pending("chooseRepository"), other());
    await answer(double.pending("runWorkbench"), ran("done", { oldTip: A, newTip: C }));
    expect(status()).not.toContain("Rebased");
    expect(editor()).toBeNull();
  });

  test("a late range of the old repository opens no editor", async () => {
    const w = world();
    w.answers.chooseRepository = undefined;
    w.answers.readRebaseRange = undefined;
    const double = await open(w);
    const late = double.pending("readRebaseRange");
    await press(document.body, "o", { ctrlKey: true });
    await answer(double.pending("chooseRepository"), other());
    await answer(late, succeeded(range()));
    expect(editor()).toBeNull();
  });
});

describe("the start and its result (FR-022, FR-024, FR-047)", () => {
  test("Start reviews the list and runs its token at once", async () => {
    const double = await openEdited();
    await start(double);
    expect(reviews(double)).toEqual([{ action: "interactive-rebase", base: B, digest: "a".repeat(64), rows: [{ oid: X, action: "drop" }, { oid: Y, action: "pick" }], messages: [], rebaseMerges: false, confirmPublished: false }]);
    expect(double.pending("runWorkbench")!.args[1]).toEqual({ workbenchToken: TOKEN, start: true });
    expect(status()).toContain("Rebasing in repo…");
    expect(startButton().getAttribute("aria-disabled")).toBe("true");
  });

  test("each outcome shows its text, and the panel closes when the rebase started", async () => {
    const cases: [ReturnType<typeof ran>, string][] = [
      [ran("done", { oldTip: A, newTip: C }), `Rebased main. It moved from ${short(A)} to ${short(C)}. The reflog keeps the old commits.`],
      [ran("unchanged", { tip: A }), `The rebase ended. main still points at ${short(A)}.`],
      // The result holds no count of the conflicted files. The band reads it from the status.
      [ran("stopped", { rebase: { ...facts, kind: "conflict" } }, "failed-with-effects"), "A rebase is in progress. Step 1 of 2."],
      [ran("stopped", { rebase: facts, outputTail: "hook says no" }, "failed-with-effects"), `Git stopped the rebase at ${short(X)} First. Step 1 of 2. Git gives the reason only in its output.`],
    ];
    for (const [response, line] of cases) {
      const double = await openEdited();
      await start(double);
      await answer(double.pending("runWorkbench"), response);
      expect(status()).toContain(line);
      expect(editor()).toBeNull();
      expect(dialog()).toBeNull();
      await unmountAll();
    }
  });

  test("a rebase that did not start keeps the list and shows the output of Git", async () => {
    const double = await openEdited();
    await start(double);
    await answer(double.pending("runWorkbench"), ran("not-started", { outputTail: "pre-rebase refused" }, "failed"));
    const LINE = "Git stopped before the rebase started. The branch did not move.";
    expect(status()).toContain(LINE);
    expect(text(document.querySelector('[data-slot="status-area"] h2')!)).toBe("Git output");
    expect(text(document.querySelector('[data-slot="status-area"] pre')!)).toBe("pre-rebase refused");
    expect(rows()).toEqual(["e5:drop", "f6:pick"]);
    expect(text(editor()!)).toContain(LINE);
  });

  test("a stale review and a stale run show the banner and keep the list", async () => {
    for (const at of ["reviewWorkbench", "runWorkbench"] as const) {
      const w = world();
      const double = await openEdited(w);
      if (at === "runWorkbench") await start(double);
      else await click(startButton());
      w.answers.readRebaseRange = () => succeeded(range({ digest: "b".repeat(64) }));
      await answer(double.pending(at), refused("STALE_REVIEW", { action: "interactive-rebase", reason: "range-changed" }));
      expect(text(document.querySelector('[data-slot="rebase-stale"]')!)).toContain(STALE);
      expect(rows()).toEqual(["e5:drop", "f6:pick"]);
      expect(double.count("runWorkbench")).toBe(at === "runWorkbench" ? 1 : 0);
      // Reload asks, and then the new range clears the banner.
      await click(button("Reload"));
      await click(button("Discard", dialog()!));
      expect(document.querySelector('[data-slot="rebase-stale"]')).toBeNull();
      expect(rows()).toEqual(["e5:pick", "f6:pick"]);
      await unmountAll();
    }
  });

  test("a refused review shows its text in the panel and starts nothing", async () => {
    const double = await openEdited();
    await click(startButton());
    await answer(double.pending("reviewWorkbench"), refused("WORKBENCH_UNAVAILABLE", { reason: "dirty-tree" }));
    expect(text(editor()!)).toContain("Commit or stash your changes first.");
    expect(double.count("runWorkbench")).toBe(0);
    expect(startButton().getAttribute("aria-disabled")).not.toBe("true");
  });

  test("each data-model §6 reason has its text", () => {
    const payload = { action: "interactive-rebase" as const, base: B, digest: "a".repeat(64), rows: [{ oid: X, action: "squash" as const }, { oid: Y, action: "reword" as const }], messages: [{ oid: Y, text: " \n" }], rebaseMerges: false, confirmPublished: false };
    const of = (reason: string) => reviewRefusalText(refused("WORKBENCH_UNAVAILABLE", { reason }) as never, payload);
    for (const reason of RANGE_REFUSALS) expect(of(reason)).toBe(RANGE_REFUSAL_TEXTS[reason]);
    expect(of("fold-first")).toBe(`A squash or a fixup needs an earlier commit. Change the action of ${short(X)}.`);
    expect(of("message-empty")).toBe(`The message of ${short(Y)} is empty.`);
    expect(of("message-cut")).toStartWith("Arbareto cannot edit this message.");
    expect(of("merges-present")).toBe("Select Rebase merges first.");
    expect(of("merges-rules")).toStartWith("Keep the merge commits. Only Pick, Reword, Edit, and Drop are available.");
    expect(of("published-unconfirmed")).toBe("Select Rewrite published commits first.");
    expect(of("dirty-tree")).toBe("Commit or stash your changes first.");
    expect(of("nothing-to-change")).toBe("Nothing to change.");
    // No approved text: the reason itself shows.
    for (const reason of ["rows-mismatch", "message-keys"]) expect(of(reason)).toEndWith(reason);
    expect(reviewRefusalText(refused("OPERATION_IN_PROGRESS") as never, payload)).toBe(RANGE_REFUSAL_TEXTS.OPERATION_IN_PROGRESS);
  });

  test("the user can leave the editor during the review, and nothing starts then", async () => {
    const double = await openEdited();
    await click(startButton());
    await keyMenu(C);
    await click(menuItem(ITEM));
    await click(button("Discard", dialog()!));
    await answer(double.pending("reviewWorkbench"), reviewed("interactive-rebase", plan));
    expect(double.count("runWorkbench")).toBe(0);
  });
});

describe("a new status read", () => {
  test("it reads the range again. Another range replaces an unchanged list and never a changed one", async () => {
    let next = range();
    const w = world();
    w.answers.readRebaseRange = () => succeeded(next);
    const double = await open(w);
    next = range({ commits: [commit(Y, "Second")], autosquashOrder: [{ oid: Y, action: "pick" }], digest: "b".repeat(64) });
    await press(document.body, "F5");
    await settle();
    expect(double.count("readRebaseRange")).toBeGreaterThan(1);
    expect(rows()).toEqual(["f6:pick"]);
    next = range();
    await press(document.body, "F5");
    await settle();
    await edit();
    next = range({ digest: "c".repeat(64) });
    await press(document.body, "F5");
    await settle();
    expect(rows()).toEqual(["e5:drop", "f6:pick"]);
    expect(text(document.querySelector('[data-slot="rebase-stale"]')!)).toContain(STALE);
  });

  test("a working-file change turns Start off, and a failed read keeps the list", async () => {
    const w = world();
    await openEdited(w);
    w.answers.readRebaseRange = () => succeeded(range({ clean: false }));
    await press(document.body, "F5");
    await settle();
    expect(text(document.querySelector('[data-slot="rebase-reasons"]')!)).toBe("Commit or stash your changes first.");
    w.answers.readRebaseRange = () => refused("BUSY");
    await press(document.body, "F5");
    await settle();
    expect(rows()).toEqual(["e5:drop", "f6:pick"]);
    expect(document.querySelector('[data-slot="rebase-stale"]')).toBeNull();
    // The branch moved to the base: the range is gone, and the changed list stays behind the banner.
    w.answers.readRebaseRange = () => refused("WORKBENCH_UNAVAILABLE", { reason: "at-head" });
    await press(document.body, "F5");
    await settle();
    expect(rows()).toEqual(["e5:drop", "f6:pick"]);
    expect(document.querySelector('[data-slot="rebase-stale"]')).not.toBeNull();
  });
});
