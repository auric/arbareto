// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import type { WorkspaceSnapshot } from "../../src/contracts/envelope";
import { metrics } from "../../src/frontend/layout/profiles";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";
import { describedBy, entry, openCommitView } from "./commit-fake";
import { stubLayout } from "./history-fake";
import { hunkRow, PatchDouble, shownDiff } from "./revert-fake";
import { answer, button, click, createWorld, keyboardFocus, menuItem, mountWorkbench, oid, press, settle, snapshot, succeeded, text, tooltipText, unmountAll, warmWorkbench, type World } from "./sync-fake";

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
      // 003 plan.md D7: Git names no commit at a break or after a failed exec line, so Skip has no commit to leave out.
      expect(actions()).toEqual(stop.stopped === null ? ["Abort rebase…", "Continue"] : entries.length === 0 ? ALL : ["Resolve conflicts", "Abort rebase…", "Skip…"]);
      expect(text(row()).includes("Skip is unavailable: Git names no commit at this rebase stop.")).toBe(stop.stopped === null);
      expect(row().querySelector("details")).toBeNull();
    });
  }
});

const ids = (n: number) => Array.from({ length: n }, (_, i) => oid(0xd0 + i));
const cut = (n: number) => ids(n).map((id) => id.slice(0, 12)).join(", ");
const MISSING: [number, string][] = [
  [1, `The new message of ${cut(1)} may be missing.`],
  [3, `The new messages of 3 commits may be missing: ${cut(3)}.`],
  [5, `The new messages of 5 commits may be missing: ${cut(3)} and 2 more.`],
];

describe("messages that may be missing (data-model §7 and §8)", () => {
  for (const [n, sentence] of MISSING) {
    test(`${n} at a stop`, async () => {
      await mountWorkbench(workbench, stopped(facts({ messagesMaybeMissing: ids(n) })).w);
      expect([...row().querySelectorAll("span")].filter((s) => text(s) === sentence)).toHaveLength(1);
    });
  }

  // The band scrolls inside its rows, so the line comes before every other line, and the band has one more row for it.
  for (const [width, height, textScale] of [
    [1280, 800, 1],
    [720, 480, 1],
    [720, 480, 2.25],
  ] as const) {
    test(`at ${width}x${height} and text scale ${textScale}, the line follows the buttons, and the band has three rows only with it`, async () => {
      const happy = (window as unknown as { happyDOM: { setInnerWidth(n: number): void; setInnerHeight(n: number): void } }).happyDOM;
      const before = [window.innerWidth, window.innerHeight] as const;
      happy.setInnerWidth(width);
      happy.setInnerHeight(height);
      try {
        const bandRow = metrics("compact", textScale).bandRow;
        for (const [fact, rows] of [[{ messagesMaybeMissing: ids(5) }, 3], [{}, 2]] as const) {
          // Without a named commit, the row also has the line about Skip.
          await mountWorkbench(workbench, stopped(facts({ stopped: null, ...fact })).w, undefined, { textScale });
          expect(text(row().querySelector('[role="group"]')!.nextElementSibling!) === MISSING[2]![1]).toBe(rows === 3);
          expect(document.querySelector<HTMLElement>('[data-slot="notice-band"]')!.style.maxHeight).toBe(`${rows * bandRow}px`);
          await unmountAll();
        }
      } finally {
        happy.setInnerWidth(before[0]);
        happy.setInnerHeight(before[1]);
      }
    });
  }

  test("an absent and an empty fact show nothing", async () => {
    for (const fact of [{}, { messagesMaybeMissing: [] }]) {
      await mountWorkbench(workbench, stopped(facts(fact)).w);
      expect(text(row())).not.toContain("may be missing");
      await unmountAll();
    }
  });

  test("the state after the rebase shows no line of the stop", async () => {
    const at = stopped(facts({ messagesMaybeMissing: ids(1) }));
    at.at.state = "merging";
    await mountWorkbench(workbench, at.w);
    expect(text(row())).not.toContain("may be missing");
  });
});

// `git rebase --skip` of Git 2.56 resets to HEAD and goes on. At an Edit stop, HEAD holds the commit already.
// At a conflict, HEAD does not hold it. A refused Reword keeps it, and a refused Pick, Squash, or Fixup does not.
describe("Skip tells the truth at each stop", () => {
  const TOKEN = fixtureId(0x2021);
  const cases: [Facts | undefined, tooltip: string, title: string, body: string, button: string][] = [
    [facts({ kind: "conflict" }), "Skip leaves the current commit out of the rebased branch.", "Skip this commit?", `Skip leaves commit ${SHORT} out of the rebased branch.`, "Skip commit"],
    [facts({ kind: "edit", kept: true }), "Skip keeps the current commit and discards the later changes of this step.", "Skip this step?", `Commit ${SHORT} stays in the rebased branch.`, "Skip step"],
    // The user split the commit with `git reset HEAD^`.
    [facts({ kind: "edit", kept: false }), "Skip can leave the current commit out of the rebased branch.", "Skip this step?", `Skip can leave commit ${SHORT} out of the rebased branch.`, "Skip step"],
    [facts({ kind: "edit" }), "Skip can leave the current commit out of the rebased branch.", "Skip this step?", `Skip can leave commit ${SHORT} out of the rebased branch.`, "Skip step"],
    // The user made a conflict at an Edit stop.
    [facts({ kind: "conflict", kept: true }), "Skip keeps the current commit and discards the later changes of this step.", "Skip this step?", `Commit ${SHORT} stays in the rebased branch.`, "Skip step"],
    [facts({ kind: "conflict", kept: false }), "Skip can leave the current commit out of the rebased branch.", "Skip this step?", `Skip can leave commit ${SHORT} out of the rebased branch.`, "Skip step"],
    [facts(), "Skip can leave the current commit out of the rebased branch.", "Skip this step?", `Skip can leave commit ${SHORT} out of the rebased branch.`, "Skip step"],
    // A failed fact read leaves the facts out, and other facts can name another stop.
    [undefined, "Skip can leave the current commit out of the rebased branch.", "Skip this step?", `Skip can leave commit ${SHORT} out of the rebased branch.`, "Skip step"],
    [facts({ kind: "edit", kept: true, stopped: { oid: oid(0xdef), title: "Other" } }), "Skip keeps the current commit and discards the later changes of this step.", "Skip this step?", `Skip can leave commit ${SHORT} out of the rebased branch.`, "Skip step"],
  ];
  for (const [stop, tooltip, title, body, name] of cases) {
    test(`${stop?.kind ?? "no facts"}, kept ${stop?.kept} ${stop?.stopped?.title ?? ""}`, async () => {
      const { w } = stopped(stop);
      w.answers.reviewSync = () => succeeded({ action: "skip", plan: { remotes: [], operationState: "rebasing", skippedCommit: { objectId: S, subject: "Add login" } }, syncReviewToken: TOKEN });
      w.answers.sync = undefined;
      const double = await mountWorkbench(workbench, w);
      await keyboardFocus(button("Skip…", row()));
      expect(tooltipText()).toBe(tooltip);
      await click(button("Skip…", row()));
      const d = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1)!;
      expect(text(d.querySelector("h2")!)).toBe(title);
      expect(text(d)).toContain(body);
      expect(text(d)).toContain("Git discards the index and working-file changes of this step.");
      await click(button(name, d));
      expect(double.pending("sync")!.args[1]).toEqual({ syncReviewToken: TOKEN, start: true });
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

  // Feature 017 T041: the held-Enter guard and the list of discarded files also apply to a rebase.
  test("a held Enter runs an action of a rebase stop once", async () => {
    await mountWorkbench(workbench, stopped(facts()).w);
    const enter = (target: Element, repeat: boolean) => target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true, repeat }));
    for (const name of ALL) expect([name, enter(button(name, row()), false), enter(button(name, row()), true)]).toEqual([name, true, false]);
  });

  test("Skip at each rebase stop keeps its own sentence, and names the discarded files", async () => {
    for (const [stop, title, body, confirm] of [
      [{ kind: "conflict" }, "Skip this commit and discard your changes?", `Skip leaves commit ${SHORT} out of the rebased branch.`, "Skip commit"],
      [{ kind: "edit", kept: true }, "Skip this step and discard your changes?", `Commit ${SHORT} stays in the rebased branch.`, "Skip step"],
      [{ kind: "edit", kept: false }, "Skip this step and discard your changes?", `Skip can leave commit ${SHORT} out of the rebased branch.`, "Skip step"],
      [{ kind: "stopped" }, "Skip this step and discard your changes?", `Skip can leave commit ${SHORT} out of the rebased branch.`, "Skip step"],
    ] as const) {
      const double = await mountWorkbench(workbench, stopped(facts(stop)).w);
      await click(button("Skip…", row()));
      await answer(double.pending("reviewSync"), succeeded({ action: "skip", plan: { remotes: [], operationState: "rebasing", skippedCommit: { objectId: S, subject: "Add\u202e login" }, discards: { count: 2, paths: ["a.txt"] } }, syncReviewToken: fixtureId(0x2022) }));
      const d = document.querySelector<HTMLElement>('[role="dialog"]')!;
      const of = (attribute: string) => text(document.getElementById(d.getAttribute(attribute)!)!);
      expect(of("aria-labelledby")).toBe(title);
      expect(of("aria-describedby")).toContain(body);
      expect(of("aria-describedby")).toContain("Add\\u{202E} login");
      expect(of("aria-describedby")).toContain("Git discards your changes in these files:");
      expect(text(d)).toContain("a.txt");
      expect(text(d)).toContain("and 1 more");
      button(confirm, d);
      await unmountAll();
    }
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

  test("the end names the messages that may be missing first, in one live element", async () => {
    const DONE = `Rebased main. It moved from ${oid(0xa).slice(0, 12)} to ${oid(0xb).slice(0, 12)}. The reflog keeps the old commits.`;
    const SAME = `The rebase ended. main still points at ${oid(0xa).slice(0, 12)}.`;
    const done = { outcome: "done", oldTip: oid(0xa), newTip: oid(0xb) };
    const cases: [first: Facts, result: Record<string, unknown>, line: string][] = [
      ...MISSING.map(([n, sentence]): [Facts, Record<string, unknown>, string] => [facts(), { ...done, messagesMaybeMissing: ids(n) }, `${sentence} Check the history. ${DONE}`]),
      [facts(), { outcome: "unchanged", tip: oid(0xa), messagesMaybeMissing: ids(1) }, `${MISSING[0]![1]} Check the history. ${SAME}`],
      [facts(), { ...done, messagesMaybeMissing: [] }, DONE],
      // Without a valid `head-name`, no text names the branch.
      [facts({ branch: undefined }), { ...done, messagesMaybeMissing: ids(1) }, `${MISSING[0]![1]} Check the history.`],
    ];
    for (const [first, result, line] of cases) {
      const double = await go(stopped(first));
      await answer(double.pending("sync"), ended(result));
      expect([...document.querySelectorAll('[role="status"], [role="alert"], [aria-live]')].map(text).filter((t) => t.includes("Rebased") || t.includes("rebase ended") || t.includes("may be missing"))).toEqual([line]);
      await unmountAll();
    }
  });

  test("a conflict stop and an Edit stop show no output (FR-042)", async () => {
    for (const kind of ["conflict", "edit"] as const) {
      const at = stopped(facts());
      const double = await go(at);
      const next = facts({ kind, step: { n: 5, m: 9 } });
      at.at.facts = next;
      await answer(double.pending("sync"), ended({ outcome: "stopped", rebase: next, outputTail: "CONFLICT" }, "failed-with-effects"));
      await settle();
      expect(text(row())).toContain("Step 5 of 9.");
      expect(row().querySelector("details")).toBeNull();
      await unmountAll();
    }
  });

  test("a saved .gitignore keeps the output of the stop", async () => {
    const at = stopped(facts(), [entry("untracked", "a.txt")]);
    at.w.answers.reviewSync = () => succeeded({ action: "continue", plan: { remotes: [], operationState: "rebasing" }, syncReviewToken: TOKEN });
    at.w.answers.sync = undefined;
    at.w.answers.readIgnoreFile = () => succeeded({ target: "gitignore", file: "C:\\repo\\.gitignore", state: "file", text: "x\n", lineEnding: "lf", bom: false, expected: { size: 2, sha256: "a".repeat(64) } });
    at.w.answers.reviewWorkbench = () => succeeded({ action: "ignore-save", plan: { target: "gitignore", file: "C:\\repo\\.gitignore", size: 9, sha256: "b".repeat(64) }, workbenchToken: TOKEN });
    at.w.answers.runWorkbench = () => succeeded({ action: "ignore-save", outcome: "replaced" });
    const double = await openCommitView(workbench, at.w);
    await click(button("Continue", row()));
    const next = facts({ step: { n: 5, m: 9 } });
    at.at.facts = next;
    await answer(double.pending("sync"), ended({ outcome: "stopped", rebase: next, outputTail: "hook refused" }, "failed-with-effects"));
    await settle();
    const target = [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((i) => i.getAttribute("aria-label")?.startsWith("a.txt"))!;
    await act(async () => void target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    await settle();
    await click(menuItem("Add to .gitignore…"));
    await click(button("Save", document.querySelector<HTMLElement>('[data-slot="ignore-editor"]')!));
    await settle();
    expect(status()).toContain("Saved .gitignore.");
    expect(text(row().querySelector("details pre")!)).toBe("hook refused");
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
