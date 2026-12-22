// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import type { WorkspaceSnapshot } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";
import { describedBy, entry, openCommitView } from "./commit-fake";
import { stubLayout } from "./history-fake";
import { hunkRow, PatchDouble, shownDiff } from "./revert-fake";
import { answer, button, click, createWorld, keyboardFocus, mountWorkbench, oid, press, settle, snapshot, succeeded, text, tooltipText, unmountAll, warmWorkbench, type World } from "./sync-fake";

// Feature 023 tasks.md T029. Spec FR-040 to FR-044, plan.md D8 to D10, mockup boards M5 to M7.

for (const file of ["app/Workbench.tsx", "sync/ConflictActions.tsx", "rebase/texts.ts", "commit/CommitTray.tsx", "changes/HunkControls.tsx"]) printOrigin(`../../src/frontend/${file}`, import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: PatchDouble }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");
await warmWorkbench(workbench);
let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(unmountAll);

type Facts = NonNullable<WorkspaceSnapshot["rebase"]>;
const S = oid(0xabc);
const SHORT = S.slice(0, 12);
const facts = (over: Partial<Facts> = {}): Facts => ({ kind: "stopped", stopped: { oid: S, title: "Add login" }, step: { n: 4, m: 9 }, own: true, planPresent: true, branch: "refs/heads/main", ...over });
const UNSTAGED = "Stage or revert the changes first.";
const LOST = "Arbareto lost the prepared messages of this rebase. Abort it, or continue in a terminal.";
const AMEND = "Continue the rebase to amend the stopped commit with the staged changes.";
const ALL = ["Abort rebase…", "Continue", "Skip…"];

/** A stopped rebase. `at.facts` can change before the next status read. */
function stopped(first: Facts | undefined, entries: World["entries"] = []) {
  const at = { facts: first, state: "rebasing" as World["operationState"] };
  const w = createWorld({ operationState: "rebasing", entries, head: { state: "detached", oid: oid(1) } });
  w.answers.readWorkspace = () => succeeded({ ...snapshot(w), operationState: at.state, ...(at.facts === undefined ? {} : { rebase: at.facts }) });
  return { w, at };
}
const row = () => document.querySelector<HTMLElement>('[data-slot="notice-band"] [data-slot="conflict-row"]')!;
const actions = () => [...row().querySelectorAll<HTMLElement>("button")].map((b) => b.getAttribute("aria-label") ?? text(b));
const off = (element: Element) => element.getAttribute("aria-disabled") === "true";
const status = () => text(document.querySelector("footer")!);

describe("the band text of a stop (FR-040, FR-041)", () => {
  const cases: [string, Facts, World["entries"], string][] = [
    ["an Edit stop", facts({ kind: "edit" }), [], `Stopped to edit ${SHORT} Add login. Step 4 of 9.`],
    ["a stop with a commit", facts(), [], `Git stopped the rebase at ${SHORT} Add login. Step 4 of 9. Git gives the reason only in its output.`],
    ["a stop without a commit, such as a break", facts({ stopped: null }), [], "Git stopped the rebase. Step 4 of 9. Git gives the reason only in its output."],
    ["a stop without step facts", facts({ kind: "edit", step: null }), [], `Stopped to edit ${SHORT} Add login.`],
    ["a conflict", facts({ kind: "conflict" }), [entry("conflicted", "a.txt"), entry("conflicted", "b.txt")], "A rebase is in progress, with 2 conflicted files. Step 4 of 9."],
    ["a rebase that another tool started", facts({ kind: "edit", own: false, planPresent: false }), [], "A rebase is in progress."],
  ];
  for (const [name, stop, entries, sentence] of cases) {
    test(name, async () => {
      await mountWorkbench(workbench, stopped(stop, entries).w);
      expect(text(row().querySelector("span")!)).toBe(sentence);
      expect(actions()).toEqual(entries.length === 0 ? ALL : ["Resolve conflicts", "Abort rebase…", "Skip…"]);
      expect(row().querySelector("details")).toBeNull();
    });
  }
});

describe("Continue (FR-044)", () => {
  test("an unstaged change turns Continue off with its reason, also in a rebase of another tool", async () => {
    for (const own of [true, false]) {
      await mountWorkbench(workbench, stopped(facts({ own, planPresent: own }), [entry("unstaged", "a.txt")]).w);
      expect(off(button("Continue", row()))).toBe(true);
      expect(describedBy(button("Continue", row()))).toBe(UNSTAGED);
      expect(text(row()).split(UNSTAGED)).toHaveLength(2);
      expect(off(button("Skip…", row()))).toBe(false);
      await unmountAll();
    }
  });

  test("a staged, an untracked, and a submodule change keep Continue", async () => {
    await mountWorkbench(workbench, stopped(facts(), [entry("staged", "a.txt"), entry("untracked", "b.txt"), entry("unstaged", "sub", { submodule: "S.M." })]).w);
    expect(off(button("Continue", row()))).toBe(false);
    expect(text(row())).not.toContain(UNSTAGED);
  });

  test("without the prepared messages, only Abort stays", async () => {
    await mountWorkbench(workbench, stopped(facts({ planPresent: false })).w);
    expect(actions()).toEqual(["Abort rebase…"]);
    expect(text(row())).toContain(LOST);
  });
});

describe("the end of a step (FR-042, FR-047)", () => {
  const TOKEN = fixtureId(0x2020);
  const ended = (fields: Record<string, unknown>, state = "succeeded") => ({ ...succeeded({ action: "continue", ...fields }), state });
  async function go(at: ReturnType<typeof stopped>) {
    at.w.answers.reviewSync = () => succeeded({ action: "continue", plan: { remotes: [], operationState: "rebasing" }, syncReviewToken: TOKEN });
    at.w.answers.sync = undefined;
    const double = await mountWorkbench(workbench, at.w);
    await click(button("Continue", row()));
    return double;
  }

  test("Continue to the end states the old and the new tip", async () => {
    const double = await go(stopped(facts()));
    await answer(double.pending("sync"), ended({ outcome: "done", oldTip: oid(0xa), newTip: oid(0xb) }));
    expect(status()).toContain(`Rebased main. It moved from ${oid(0xa).slice(0, 12)} to ${oid(0xb).slice(0, 12)}. The reflog keeps the old commits.`);
  });

  test("Continue to an unchanged branch states it", async () => {
    const double = await go(stopped(facts()));
    await answer(double.pending("sync"), ended({ outcome: "unchanged", tip: oid(0xa) }));
    expect(status()).toContain(`The rebase ended. main still points at ${oid(0xa).slice(0, 12)}.`);
  });

  test("the next stop shows its text and the output of Git, which ends with that stop", async () => {
    const at = stopped(facts());
    const next = facts({ stopped: { oid: oid(0xdef), title: "Next" }, step: { n: 5, m: 9 } });
    const double = await go(at);
    at.at.facts = next;
    await answer(double.pending("sync"), ended({ outcome: "stopped", rebase: next, outputTail: "<b>hook</b> refused" }, "failed-with-effects"));
    await settle();
    const LINE = `Git stopped the rebase at ${oid(0xdef).slice(0, 12)} Next. Step 5 of 9. Git gives the reason only in its output.`;
    expect(status()).toContain(LINE);
    expect(text(row().querySelector("span")!)).toBe(LINE);
    const output = row().querySelector("details")!;
    expect(output.open).toBe(true);
    expect(text(output.querySelector("summary")!)).toBe("Git output");
    expect(output.querySelector("pre")!.textContent).toBe("<b>hook</b> refused");
    expect(output.querySelector("b")).toBeNull();
    // A refused Continue runs no step, so the output stays.
    at.w.answers.reviewSync = () => ({ requestId: "r", state: "failed", code: "SYNC_UNAVAILABLE", result: { reason: "unstaged-changes" } });
    await click(button("Continue", row()));
    expect(row().querySelector("details")).not.toBeNull();
    // Another tool moves the rebase on and stops at the same place again. The app did not run that step.
    at.at.facts = facts({ step: { n: 6, m: 9 } });
    await press(document.body, "F5");
    await settle();
    expect(row().querySelector("details")).toBeNull();
    at.at.facts = next;
    await press(document.body, "F5");
    await settle();
    expect(row().querySelector("details")).toBeNull();
  });
});

describe("the Commit view at an Edit stop (FR-043)", () => {
  const reason = (control: Element) => describedBy(control);
  const menuOf = async (label: string) => {
    const target = [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((i) => i.getAttribute("aria-label")?.startsWith("a.txt"))!;
    target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await settle();
    return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => text(i).startsWith(label))!;
  };

  test("Stage runs, a revert stays off, and Commit and Amend name Continue", async () => {
    await openCommitView(workbench, stopped(facts({ kind: "edit" }), [entry("unstaged", "a.txt"), entry("staged", "b.txt")]).w);
    expect(off(button("Stage all changes"))).toBe(false);
    expect(off(await menuOf("Revert"))).toBe(true);
    const commit = button("Commit (Ctrl+Enter)");
    expect(reason(commit)).toContain(AMEND);
    await keyboardFocus(commit);
    expect(tooltipText()).toBe(AMEND);
    const amend = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((i) => text(i.closest("label") ?? i).startsWith("Amend"))!;
    expect(off(amend)).toBe(true);
    expect(reason(amend)).toBe(AMEND);
  });

  test("an incomplete status read keeps Stage off", async () => {
    const { w } = stopped(facts({ kind: "edit" }), [entry("unstaged", "a.txt")]);
    const read = w.answers.readWorkspace!;
    w.answers.readWorkspace = (args) => {
      const response = read(args) as { result: object };
      return { ...response, result: { ...response.result, completeness: { state: "limited", code: "WORKTREE_CHANGING" } } };
    };
    await openCommitView(workbench, w);
    expect(off(button("Stage all changes"))).toBe(true);
    expect(describedBy(button("Stage all changes"))).not.toStartWith("A merge, a rebase");
  });

  test("a hunk can be staged and not reverted", async () => {
    const { world } = await shownDiff(workbench);
    expect(off(button("Stage hunk", hunkRow(0)))).toBe(false);
    for (const [kind, blocked] of [["edit", false], ["stopped", true]] as const) {
      world.answers.readWorkspace = () => succeeded({ ...snapshot(world), head: { state: "detached", oid: oid(1) }, operationState: "rebasing", rebase: facts({ kind }) });
      await press(document.body, "F5");
      await settle();
      expect([kind, off(button("Stage hunk", hunkRow(0)))]).toEqual([kind, blocked]);
      await click(button("More actions", hunkRow(0)));
      const revert = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => text(i).startsWith("Revert hunk…"))!;
      expect(off(revert)).toBe(true);
      expect(reason(revert)).toStartWith("A merge, a rebase, a cherry-pick, or a revert is in progress.");
      await click(button("More actions", hunkRow(0)));
    }
  });

  test("a stop of another kind keeps Stage off", async () => {
    await openCommitView(workbench, stopped(facts(), [entry("unstaged", "a.txt")]).w);
    expect(off(button("Stage all changes"))).toBe(true);
    expect(reason(button("Commit (Ctrl+Enter)"))).not.toContain(AMEND);
  });
});
