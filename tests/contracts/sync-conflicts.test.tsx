// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { ReviewWorkbenchResult, RunWorkbenchResult, type ChangeEntry } from "../../src/contracts/envelope";
import { dockBounds, metrics, workAreaHeight } from "../../src/frontend/layout/profiles";
import { DEFAULT_PREFERENCES } from "../../src/frontend/state/preferences";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { fixtureId } from "./bridge-contract";
import { answer, button, buttons, click, createWorld, keyboardFocus, mountWorkbench, oid, press, REGISTRATION, settle, snapshot, succeeded, text, tooltipText, unmountAll, type World } from "./sync-fake";

// tasks.md T068 (feature 003). Spec FR-030, FR-042 to FR-045. Plan D7, D12. Data-model §7, §8. Contract Δ3 `reviewSync` and `sync` abort, continue, skip.

printOrigin("../../src/frontend/sync/ConflictActions.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/NoticeBand.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/status/OperationStatus.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(unmountAll);

const TOKEN = fixtureId(101);
const TOKEN_2 = fixtureId(102);

const OUTSIDE = "Arbareto blocks changes until you finish it outside Arbareto and select Refresh (F5).";
// These snapshots hold no stop facts (feature 023 data-model §7), so Skip does not tell if the commit stays.
const SKIP_TOOLTIP = "Skip can leave the current commit out of the rebased branch.";
const RESTORE = (kind: string) => `Git returns the branch, the index, and the working files to their state before the ${kind}.`;
const MERGE_LIMIT = "Git can fail to restore uncommitted changes from before the merge.";
const DISCARD = "Git discards the index and working-file changes of this step.";
const EXEC_TEXT = "This rebase holds exec lines, and Git runs them as shell commands. Arbareto does not run them. Read the todo list, then continue in a terminal.";
const EXEC_COMMAND = "& 'C:\\Program Files\\Git\\cmd\\git.exe' --no-lazy-fetch -C 'C:\\repo' rebase --continue";
const NO_SKIP = "Skip is unavailable: Git names no commit at this rebase stop.";
const END = "End cherry-pick or revert";
const status = () => text(document.querySelector("footer")!);
const UNKNOWN = "Arbareto cannot identify the Git operation in progress.";

const conflicted = (path: string): ChangeEntry => ({ entryId: crypto.randomUUID(), category: "conflicted", path, pathBytes: Buffer.from(path).toString("base64") }) as ChangeEntry;
/** Mark resolved stages the file, so the status read gives a staged row. */
const resolvedFile = (path: string): ChangeEntry => ({ ...conflicted(path), category: "staged" }) as ChangeEntry;
const described = () => text(document.getElementById(dialog()!.getAttribute("aria-describedby")!)!);
/** False when the button stops the key, so the browser gives no click. */
const enter = (target: Element, repeat: boolean) => target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true, repeat }));
const band = () => document.querySelector('[data-slot="notice-band"]')!;
const row = () => band().querySelector('[data-slot="conflict-row"]');
const actions = () => [...(row()?.querySelectorAll<HTMLElement>("button") ?? [])].map((b) => b.getAttribute("aria-label") ?? text(b)).filter((b) => b !== "Copy command");
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"], [role="alertdialog"]');
const refused = (reason: string, fields: Record<string, unknown> = {}) => ({ requestId: "r", state: "failed", code: "SYNC_UNAVAILABLE", result: { reason, ...fields } });
// A rebase in progress detaches HEAD.
const DETACHED: World["head"] = { state: "detached", oid: oid(1) };

async function open(operationState: World["operationState"], entries: ChangeEntry[] = []) {
  const w = createWorld({ operationState, entries, ...(operationState === "rebasing" ? { head: DETACHED } : {}) });
  const double = await mountWorkbench(workbench, w);
  return { double, w };
}

describe("conflict row (FR-030)", () => {
  test("a merge in progress shows at once with its kind, Resolve conflicts and Abort while a file is unmerged, no Skip, and no 001 outside text", async () => {
    await open("merging", [conflicted("a.txt")]);
    expect(row()).not.toBeNull();
    expect(text(band())).toContain("A merge is in progress, with 1 conflicted file.");
    expect(text(band())).not.toContain(OUTSIDE);
    // Feature 004 FR-102 amends FR-030: Resolve conflicts takes the place of Continue while files are unmerged.
    expect(actions()).toEqual(["Resolve conflicts", "Abort merge…"]);
    expect(button("Abort merge…", row()!).querySelector("svg")).not.toBeNull();
  });

  test("a rebase in progress offers Abort, Continue, and Skip, and the Skip tooltip states that it leaves the commit out (FR-044)", async () => {
    await open("rebasing");
    expect(text(band())).toContain("A rebase is in progress.");
    expect(text(band())).not.toContain(OUTSIDE);
    expect(actions()).toEqual(["Abort rebase…", "Continue", "Skip…"]);
    await keyboardFocus(button("Skip…", row()!));
    expect(tooltipText()).toBe(SKIP_TOOLTIP);
  });

  // Feature 004 FR-102 amends FR-043: Continue does not show while the unmerged count is above 0. The band sentence states the count.
  test("while the unmerged count is above 0, Continue does not show, the sentence states the count, and Resolve conflicts sends no review", async () => {
    for (const [entries, sentence] of [
      [[conflicted("a.txt")], "A rebase is in progress, with 1 conflicted file."],
      [[conflicted("a.txt"), conflicted("b.txt")], "A rebase is in progress, with 2 conflicted files."],
    ] as const) {
      const { double } = await open("rebasing", [...entries]);
      expect(buttons("Continue", row()!)).toHaveLength(0);
      expect(text(row()!)).toContain(sentence);
      await click(button("Resolve conflicts", row()!));
      expect(double.count("reviewSync")).toBe(0);
      await unmountAll();
    }
  });

  test("a state that Git's markers do not establish offers no action", async () => {
    await open("unknown");
    expect(row()).toBeNull();
    expect(text(band())).toContain(UNKNOWN);
    for (const label of ["Abort…", "Abort merge…", "Abort rebase…"]) expect(buttons(label)).toHaveLength(0);
    expect(buttons("Continue")).toHaveLength(0);
  });
});

describe("Abort (FR-042)", () => {
  for (const kind of ["merge", "rebase"] as const) {
    test(`Abort of a ${kind} opens a confirmation that states what Git restores, with Cancel focused`, async () => {
      const { double } = await open(kind === "merge" ? "merging" : "rebasing");
      await click(button(`Abort ${kind}…`, row()!));
      const review = double.pending("reviewSync")!;
      expect(review.args[1]).toEqual({ action: "abort" });
      await answer(review, succeeded({ action: "abort", plan: { remotes: [], operationState: kind === "merge" ? "merging" : "rebasing" }, syncReviewToken: TOKEN }));
      const d = dialog()!;
      expect(d).not.toBeNull();
      expect(text(d)).toContain(`Abort the ${kind}?`);
      expect(text(d)).toContain(RESTORE(kind));
      if (kind === "merge") expect(text(d)).toContain(MERGE_LIMIT);
      else expect(text(d)).not.toContain(MERGE_LIMIT);
      expect(document.activeElement).toBe(button("Cancel", d));
      expect([...d.querySelectorAll("button")].map((b) => text(b))).toEqual(["Cancel", `Abort ${kind}`]);
      await click(button("Cancel", d));
      expect(dialog()).toBeNull();
      expect(double.count("sync")).toBe(0);
      await click(button(`Abort ${kind}…`, row()!));
      await answer(double.pending("reviewSync"), succeeded({ action: "abort", plan: { remotes: [], operationState: kind === "merge" ? "merging" : "rebasing" }, syncReviewToken: TOKEN_2 }));
      await click(button(`Abort ${kind}`, dialog()!));
      expect(double.pending("sync")!.args[1]).toEqual({ syncReviewToken: TOKEN_2, start: true });
    });
  }

  test("an abort review without the operation kind starts nothing and opens no confirmation", async () => {
    const { double } = await open("merging");
    await click(button("Abort merge…", row()!));
    await answer(double.pending("reviewSync"), succeeded({ action: "abort", plan: { remotes: [] }, syncReviewToken: TOKEN }));
    expect(dialog()).toBeNull();
    expect(double.count("sync")).toBe(0);
  });
});

describe("Continue (FR-043, FR-045)", () => {
  test("Continue starts after its review without a confirmation, and a rebase that stops again shows the row again", async () => {
    const { double, w } = await open("rebasing");
    await click(button("Continue", row()!));
    const review = double.pending("reviewSync")!;
    expect(review.args[1]).toEqual({ action: "continue" });
    await answer(review, succeeded({ action: "continue", plan: { remotes: [], operationState: "rebasing" }, syncReviewToken: TOKEN }));
    expect(dialog()).toBeNull();
    const start = double.pending("sync")!;
    expect(start.args[1]).toEqual({ syncReviewToken: TOKEN, start: true });
    w.entries = [conflicted("c.txt")];
    await answer(start, { requestId: "r", operationId: "o", state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", result: { action: "continue", integration: { state: "stopped", operation: "rebasing", unmerged: 1 } } });
    await settle();
    expect(row()).not.toBeNull();
    expect(text(band())).toContain("A rebase is in progress, with 1 conflicted file.");
    expect(actions()).toEqual(["Resolve conflicts", "Abort rebase…", "Skip…"]);
  });

  test("Continue does not start when the review names another kind of operation than the row", async () => {
    const { double } = await open("rebasing");
    await click(button("Continue", row()!));
    await answer(double.pending("reviewSync")!, succeeded({ action: "continue", plan: { remotes: [], operationState: "merging" }, syncReviewToken: TOKEN }));
    expect(double.count("sync")).toBe(0);
    expect(status()).toContain("The repository changed before the action started. Arbareto changed nothing. Try again.");
  });

  test("rebase-exec shows its reason and the terminal command, and offers Abort only", async () => {
    const { double } = await open("rebasing");
    await click(button("Continue", row()!));
    await answer(double.pending("reviewSync"), refused("rebase-exec", { remedy: { text: EXEC_TEXT, command: EXEC_COMMAND } }));
    expect(text(row()!)).toContain(EXEC_TEXT);
    expect(text(row()!)).toContain(EXEC_COMMAND);
    expect(buttons("Copy command", row()!)).toHaveLength(1);
    expect(actions()).toEqual(["Abort rebase…"]);
    expect(button("Abort rebase…", row()!).getAttribute("aria-disabled")).not.toBe("true");
  });

  // Feature 023 tasks.md T061, spec FR-044, plan.md:333. Staging can clear `unstaged-changes`, so Continue stays.
  test("unstaged-changes states its text, and Continue stays available and reviews again", async () => {
    const { double } = await open("rebasing");
    const cont = button("Continue", row()!);
    cont.focus();
    await click(cont);
    await answer(double.pending("reviewSync"), refused("unstaged-changes"));
    expect(document.activeElement).toBe(cont);
    expect(text(row()!)).toContain("Stage or revert the changes first.");
    expect(text(row()!)).not.toContain("unstaged-changes");
    expect(text(document.querySelector("footer")!)).toContain("Stage or revert the changes first.");
    expect(text(document.querySelector("footer")!)).not.toContain("unstaged-changes");
    expect(actions()).toEqual(["Abort rebase…", "Continue", "Skip…"]);
    expect(button("Continue", row()!)).toBe(cont);
    expect(cont.getAttribute("aria-disabled")).not.toBe("true");
    expect(double.pending("reviewSync")).toBeUndefined();
    await click(button("Continue", row()!));
    const review = double.pending("reviewSync")!;
    expect(review.args[1]).toEqual({ action: "continue" });
    await answer(review, succeeded({ action: "continue", plan: { remotes: [], operationState: "rebasing" }, syncReviewToken: TOKEN }));
    const start = double.pending("sync")!;
    expect(start.args[1]).toEqual({ syncReviewToken: TOKEN, start: true });
    await answer(start, { requestId: "r", operationId: "o", state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", result: { action: "continue", integration: { state: "stopped", operation: "rebasing", unmerged: 0 } } });
    await settle();
    expect(button("Continue", row()!)).toBe(cont);
    expect(text(row()!)).not.toContain("Stage or revert the changes first.");
  });

  test("a Continue review replaces only the Continue refusal, so a no-skip-commit refusal of Skip stays", async () => {
    const { double } = await open("rebasing");
    await click(button("Skip…", row()!));
    await answer(double.pending("reviewSync"), refused("no-skip-commit"));
    expect(actions()).toEqual(["Abort rebase…", "Continue"]);
    expect(text(row()!)).toContain(NO_SKIP);
    await click(button("Continue", row()!));
    await answer(double.pending("reviewSync"), refused("unstaged-changes"));
    expect(actions()).toEqual(["Abort rebase…", "Continue"]);
    expect(text(row()!)).toContain(NO_SKIP);
    expect(text(row()!)).toContain("Stage or revert the changes first.");
    await click(button("Continue", row()!));
    await answer(double.pending("reviewSync"), succeeded({ action: "continue", plan: { remotes: [], operationState: "rebasing" }, syncReviewToken: TOKEN }));
    await answer(double.pending("sync"), { requestId: "r", operationId: "o", state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", result: { action: "continue", integration: { state: "stopped", operation: "rebasing", unmerged: 0 } } });
    await settle();
    expect(actions()).toEqual(["Abort rebase…", "Continue"]);
    expect(text(row()!)).toContain(NO_SKIP);
    expect(text(row()!)).not.toContain("Stage or revert the changes first.");
  });

  test("rebase-plan-missing states its text, and Abort stays", async () => {
    const { double } = await open("rebasing");
    await click(button("Continue", row()!));
    await answer(double.pending("reviewSync"), refused("rebase-plan-missing"));
    expect(text(row()!)).toContain("Arbareto lost the prepared messages of this rebase. Abort it, or continue in a terminal.");
    expect(text(row()!)).not.toContain("rebase-plan-missing");
    expect(text(document.querySelector("footer")!)).toContain("Arbareto lost the prepared messages of this rebase. Abort it, or continue in a terminal.");
    expect(text(document.querySelector("footer")!)).not.toContain("rebase-plan-missing");
    expect(actions()).toEqual(["Abort rebase…", "Skip…"]);
  });

  test("unknown-operation shows its reason and offers no action", async () => {
    const { double } = await open("merging");
    await click(button("Continue", row()!));
    await answer(double.pending("reviewSync"), refused("unknown-operation"));
    expect(text(row()!)).toContain(UNKNOWN);
    expect(actions()).toEqual([]);
  });
});

describe("Skip (FR-044)", () => {
  const skipReview = (subject: string | null) => succeeded({ action: "skip", plan: { remotes: [], operationState: "rebasing", skippedCommit: { objectId: oid(77), subject } }, syncReviewToken: TOKEN });

  test("Skip opens a confirmation that names the short ID and subject of the skipped commit and the discarded changes, with Cancel focused", async () => {
    const { double } = await open("rebasing");
    await click(button("Skip…", row()!));
    const review = double.pending("reviewSync")!;
    expect(review.args[1]).toEqual({ action: "skip" });
    await answer(review, skipReview("Fix parser"));
    const d = dialog()!;
    expect(text(d)).toContain(`Skip can leave commit ${oid(77).slice(0, 12)} out of the rebased branch.`);
    expect(text(d)).toContain("Fix parser");
    expect(text(d)).toContain(DISCARD);
    expect(document.activeElement).toBe(button("Cancel", d));
    expect([...d.querySelectorAll("button")].map((b) => text(b))).toEqual(["Cancel", "Skip step"]);
    await click(button("Skip step", d));
    expect(double.pending("sync")!.args[1]).toEqual({ syncReviewToken: TOKEN, start: true });
  });

  test("a null subject shows the ID only", async () => {
    const { double } = await open("rebasing");
    await click(button("Skip…", row()!));
    await answer(double.pending("reviewSync"), skipReview(null));
    const d = dialog()!;
    expect(text(d)).toContain(oid(77).slice(0, 12));
    expect(d.querySelectorAll("li")).toHaveLength(1);
    expect(text(d.querySelector("li")!)).toBe(oid(77).slice(0, 12));
    await press(d, "Escape");
    expect(dialog()).toBeNull();
    expect(double.count("sync")).toBe(0);
  });

  test("a skip review without the skipped commit starts nothing", async () => {
    const { double } = await open("rebasing");
    await click(button("Skip…", row()!));
    await answer(double.pending("reviewSync"), succeeded({ action: "skip", plan: { remotes: [], operationState: "rebasing" }, syncReviewToken: TOKEN }));
    expect(dialog()).toBeNull();
    expect(double.count("sync")).toBe(0);
  });

  test("no-skip-commit shows its reason and offers no Skip", async () => {
    const { double } = await open("rebasing");
    await click(button("Skip…", row()!));
    await answer(double.pending("reviewSync"), refused("no-skip-commit"));
    expect(text(row()!)).toContain(NO_SKIP);
    expect(actions()).toEqual(["Abort rebase…", "Continue"]);
  });

  test("rebase-exec on Skip offers Abort only", async () => {
    const { double } = await open("rebasing");
    await click(button("Skip…", row()!));
    await answer(double.pending("reviewSync"), refused("rebase-exec", { remedy: { text: EXEC_TEXT, command: null } }));
    expect(text(row()!)).toContain(EXEC_TEXT);
    expect(actions()).toEqual(["Abort rebase…"]);
  });
});

// plan.md "Overflow": the band reserves one layout row for each shown notice row, at most two. The history list takes the rest.
describe("band rows", () => {
  // A wide window has the dock splitter. The history list has no inline height: it is the flexible box beside the Dock height (012 T096).
  const SIZE = { width: 1600, height: 1000 };
  const DENSITY = DEFAULT_PREFERENCES.density;
  const CAP = 2 * metrics(DENSITY, 1).bandRow;
  type SizedWindow = { happyDOM: { setInnerWidth(width: number): void; setInnerHeight(height: number): void } };
  const happy = () => (window as unknown as SizedWindow).happyDOM;
  let before = { width: 0, height: 0 };
  beforeEach(() => {
    before = { width: window.innerWidth, height: window.innerHeight };
    happy().setInnerWidth(SIZE.width);
    happy().setInnerHeight(SIZE.height);
  });
  afterEach(() => {
    happy().setInnerWidth(before.width);
    happy().setInnerHeight(before.height);
  });
  const splitter = () => document.querySelector<HTMLElement>('[role="separator"][aria-label="Resize dock"]')!;
  /** An absent value throws, so no comparison can pass with NaN on both sides. */
  const number = (name: string, value: string | null, unit: string) => {
    if (value === null || !/^\d+(\.\d+)?$/.test(value.slice(0, value.length - unit.length)) || !value.endsWith(unit)) throw new Error(`${name}: ${JSON.stringify(value)}`);
    return Number.parseFloat(value);
  };
  const layout = () => ({
    cap: number("band maxHeight", document.querySelector<HTMLElement>('[data-slot="notice-band"]')!.style.maxHeight, "px"),
    dock: number("Dock height", document.querySelector<HTMLElement>('section[aria-label="Dock"]')!.style.height, "px"),
    splitter: number("splitter aria-valuenow", splitter().getAttribute("aria-valuenow"), ""),
    list: document.querySelector<HTMLElement>('[data-section="historyList"]')!.style.flex,
  });
  const expected = (dock: number) => ({ cap: CAP, dock, splitter: Math.round(dock), list: "1 1 0px" });
  const connectFailure = (action: string) => ({ requestId: fixtureId(201), operationId: fixtureId(202), state: "failed", code: "GIT_FAILED", result: { action, connectTarget: true } });
  async function failFetchWithConnect(double: Awaited<ReturnType<typeof mountWorkbench>>) {
    await click(button("Fetch", document.querySelector("header")!));
    await answer(double.pending("reviewSync"), succeeded({ action: "fetch", plan: { remotes: ["origin"] }, syncReviewToken: TOKEN }));
    await answer(double.pending("sync"), connectFailure("fetch"));
  }

  // 012 T096: one shown row reserves the band cap of two rows.
  test("the connect row joins the conflict row inside the two reserved rows", async () => {
    const { double } = await open("merging", [conflicted("a.txt")]);
    // Without a remembered height, the Dock takes its share of the work area less the two reserved rows.
    const dock = dockBounds({ width: SIZE.width, available: workAreaHeight(SIZE, 1, DENSITY) - CAP, density: DENSITY, textScale: 1 }).default;
    expect(layout()).toEqual(expected(dock));
    await failFetchWithConnect(double);
    expect(buttons("Connect in a terminal", band())).toHaveLength(1);
    expect(row()).not.toBeNull();
    expect(layout()).toEqual(expected(dock));
  });

  test("a third row scrolls inside the two reserved rows", async () => {
    const double = await mountWorkbench(workbench, createWorld());
    // The key stores the Dock height. A remembered height does not follow the work area, so no notice row changes it.
    await press(splitter(), "ArrowUp");
    const { dock } = layout();
    expect(layout()).toEqual(expected(dock));
    await click(document.querySelector<HTMLElement>('button[data-slot="pull-main"]')!);
    await answer(double.pending("reviewSync"), succeeded({ action: "pull", plan: { remotes: ["origin"], mode: null }, syncReviewToken: TOKEN }));
    await answer(double.pending("sync"), succeeded({ action: "pull", counts: { ahead: 2, behind: 3 }, integration: { state: "mode-required" }, modeSource: null }));
    expect(text(band())).toContain("Choose Rebase or Merge for this pull.");
    expect(layout()).toEqual(expected(dock));
    await click(button("Push"));
    await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin"], destination: { remote: "origin", ref: "refs/heads/main", trackingRef: "refs/remotes/origin/main", url: "u", setUpstream: false, upstreamRebase: false, source: "push-default-branch" } }, syncReviewToken: TOKEN_2 }));
    await answer(double.pending("sync"), { requestId: fixtureId(203), operationId: fixtureId(204), state: "failed", code: "PUSH_REJECTED", result: { action: "push", push: { status: "rejected", oldObjectId: oid(9), newObjectId: oid(9), reasonText: "fetch first", lease: false, upstreamWritten: false, upstreamNotSet: false, outputTail: "" } } });
    expect(text(band())).toContain("Push rejected.");
    expect(layout()).toEqual(expected(dock));
    await failFetchWithConnect(double);
    expect(text(band())).toContain("Push rejected.");
    expect(text(band())).toContain("Choose Rebase or Merge for this pull.");
    expect(buttons("Connect in a terminal", band())).toHaveLength(1);
    expect(layout()).toEqual(expected(dock));
  });
});

describe("Continue while the status read loads", () => {
  test("Continue is unavailable with the loading reason until every entry page arrives", async () => {
    const { ConflictRow } = await import("../../src/frontend/sync/ConflictActions");
    const { BLOCKED_TEXT } = await import("../../src/frontend/changes/HunkControls");
    const { createRoot } = await import("react-dom/client");
    const { act } = await import("react");
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    let reviews = 0;
    await act(async () => root.render(<ConflictRow operationState="rebasing" conflicted={0} reason={null} loading onAction={async () => (reviews++, null)} onResolve={() => {}} />));
    const cont = button("Continue", host);
    expect(cont.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(cont.getAttribute("aria-describedby")!)?.textContent).toBe(BLOCKED_TEXT.loading);
    await act(async () => cont.click());
    expect(reviews).toBe(0);
    await act(async () => root.unmount());
    host.remove();
  });
});

// tasks.md T014 (feature 010, WP5). Spec FR-060 to FR-063. Plan D6, D11 "Band". Data-model §5.
describe("a stopped cherry-pick or revert (feature 010 FR-060 to FR-063)", () => {
  const KINDS = [
    { state: "cherry-picking", kind: "cherry-pick", noun: "A cherry-pick", abort: "Abort cherry-pick…", button: "Abort cherry-pick", nothing: "The cherry-pick makes no change. Select Abort to end it.", trust: "cherry-pick" },
    { state: "reverting", kind: "revert", noun: "A revert", abort: "Abort revert…", button: "Abort revert", nothing: "The revert makes no change. Select Abort to end it.", trust: "revert" },
  ] as const;
  const SEQUENCE = "A cherry-pick or revert sequence is in progress. Finish it in a terminal.";

  for (const k of KINDS) {
    test(`${k.state} shows the conflict row with Resolve conflicts and ${k.abort} while a file is unmerged, and no Skip`, async () => {
      await open(k.state, [conflicted("a.txt")]);
      expect(row()).not.toBeNull();
      expect(text(band())).toContain(`${k.noun} is in progress, with 1 conflicted file.`);
      expect(text(band())).not.toContain(OUTSIDE);
      expect(actions()).toEqual(["Resolve conflicts", k.abort]);
    });

    test(`${k.state}: Continue shows after the last Mark resolved`, async () => {
      const { w } = await open(k.state, [conflicted("a.txt")]);
      w.entries = [];
      await press(document.body, "F5");
      await settle();
      expect(text(band())).toContain(`${k.noun} is in progress.`);
      expect(actions()).toEqual([k.abort, "Continue"]);
    });

    test(`${k.state}: ${k.abort} opens its confirmation with Cancel focused and the kind texts`, async () => {
      const { double } = await open(k.state);
      await click(button(k.abort, row()!));
      expect(double.pending("reviewSync")!.args[1]).toEqual({ action: "abort" });
      await answer(double.pending("reviewSync"), succeeded({ action: "abort", plan: { remotes: [], operationState: k.state }, syncReviewToken: TOKEN }));
      const d = dialog()!;
      expect(text(d)).toContain(`Abort the ${k.kind}?`);
      expect(text(d)).toContain(RESTORE(k.kind));
      expect(text(d)).not.toContain(MERGE_LIMIT);
      expect(document.activeElement).toBe(button("Cancel", d));
      await click(button(k.button, d));
      expect(double.pending("sync")!.args[1]).toEqual({ syncReviewToken: TOKEN, start: true });
    });

    test(`${k.state}: a nothing-to-commit refusal of Continue states its text and keeps Abort`, async () => {
      const { double } = await open(k.state);
      await click(button("Continue", row()!));
      await answer(double.pending("reviewSync"), refused("nothing-to-commit"));
      expect(text(row()!)).toContain(k.nothing);
      expect(text(row()!)).not.toContain("nothing-to-commit");
      expect(actions()).toEqual([k.abort]);
    });

    test(`${k.state}: a sequence refusal states its text`, async () => {
      const { double } = await open(k.state);
      await click(button(k.abort, row()!));
      await answer(double.pending("reviewSync"), refused("sequence"));
      expect(text(row()!)).toContain(SEQUENCE);
      expect(text(row()!)).not.toContain("is unavailable");
      // Feature 023 tasks.md T061: the status bar states the same text.
      expect(text(document.querySelector("footer")!)).toContain(SEQUENCE);
      expect(text(document.querySelector("footer")!)).not.toContain("SYNC_UNAVAILABLE");
    });

    test(`${k.state}: Abort and Continue ask trust with the ${k.trust} action`, async () => {
      for (const action of ["abort", "continue"] as const) {
        const { double } = await open(k.state);
        await click(button(action === "abort" ? k.abort : "Continue", row()!));
        await answer(double.pending("reviewSync"), { requestId: "r", state: "rejected", code: "TRUST_REQUIRED" });
        expect(double.pending("approveTrust")!.args[1]).toEqual({ action: k.trust });
        await unmountAll();
      }
    });

    test(`${k.state}: Mark resolved stays available, and Amend last commit is blocked with the operation reason`, async () => {
      const { operationBlock, BLOCKED_TEXT } = await import("../../src/frontend/changes/HunkControls");
      const { amendReason } = await import("../../src/frontend/commit/CommitTray");
      expect(operationBlock(k.state)).toBe("operation");
      expect(BLOCKED_TEXT.operation).toBe("A merge, a rebase, a cherry-pick, or a revert is in progress. Finish it with Mark resolved and the actions in the Notices band.");
      expect(amendReason({ state: "branch", target: "refs/heads/main", oid: oid(1) }, k.state)).toBe(BLOCKED_TEXT.operation);
    });
  }

  test("a rebase still asks trust with the pull action", async () => {
    const { double } = await open("rebasing");
    await click(button("Continue", row()!));
    await answer(double.pending("reviewSync"), { requestId: "r", state: "rejected", code: "TRUST_REQUIRED" });
    expect(double.pending("approveTrust")!.args[1]).toEqual({ action: "pull" });
  });

  test("sequencer-active offers only the end of the sequence, without the 001 outside text (feature 017 FR-062)", async () => {
    await open("sequencer-active");
    expect(text(row()!)).toContain("A cherry-pick or revert sequence is in progress.");
    expect(text(band())).not.toContain(OUTSIDE);
    expect(actions()).toEqual([END]);
    await keyboardFocus(button(END, row()!));
    expect(tooltipText()).toBe("Commits already made stay. Git does not apply the remaining commits.");
  });

  // Control: show the general rebase row for `rebase.autostash`; this test must fail.
  test("a rebase that stopped before its start offers only Abort rebase, which runs at once and names the stash list", async () => {
    const w = createWorld({ operationState: "rebasing", head: DETACHED });
    const rebase = { kind: "stopped", stopped: null, step: null, own: false, planPresent: false, autostash: oid(9) };
    w.answers.readWorkspace = () => succeeded({ ...snapshot(w), ...(w.operationState === "rebasing" ? { rebase } : {}) });
    const double = await mountWorkbench(workbench, w);
    expect(text(row()!)).toContain("Git stopped before the rebase started. The branch did not move. Abort rebase puts your changes into the stash list.");
    expect(text(row()!)).not.toContain("Skip");
    expect(actions()).toEqual(["Abort rebase"]);
    await click(button("Abort rebase", row()!));
    expect(double.pending("reviewSync")!.args[1]).toEqual({ action: "abort", quit: true });
    await answer(double.pending("reviewSync"), succeeded({ action: "abort", plan: { remotes: [], operationState: "rebasing", quit: true }, syncReviewToken: TOKEN }));
    expect(dialog()).toBeNull();
    expect(status()).not.toContain("cherry-pick");
    w.operationState = "normal";
    await answer(double.pending("sync"), succeeded({ action: "abort", integration: { state: "done" } }));
    await settle();
    expect(row()).toBeNull();
    expect(status()).toContain("Git stopped before the rebase started. The branch did not move. Your changes are in the stash list.");
  });

  test("the end of the sequence asks for `quit`, runs at once, and states that the commits stay", async () => {
    const { double, w } = await open("sequencer-active");
    await click(button(END, row()!));
    expect(double.pending("reviewSync")!.args[1]).toEqual({ action: "abort", quit: true });
    await answer(double.pending("reviewSync"), succeeded({ action: "abort", plan: { remotes: [], quit: true }, syncReviewToken: TOKEN }));
    expect(double.pending("sync")!.args[1]).toEqual({ syncReviewToken: TOKEN, start: true });
    expect(status()).toContain("Ending cherry-pick or revert");
    w.operationState = "normal";
    await answer(double.pending("sync"), succeeded({ action: "abort", integration: { state: "done" } }));
    await settle();
    expect(row()).toBeNull();
    expect(status()).toContain("The operation ended. Commits already made stay.");
  });

  test("the end of the sequence asks trust with the cherry-pick action, because `git cherry-pick --quit` runs (contract Δ4)", async () => {
    const { double } = await open("sequencer-active");
    await click(button(END, row()!));
    await answer(double.pending("reviewSync"), { requestId: "r", state: "rejected", code: "TRUST_REQUIRED" });
    expect(double.pending("approveTrust")!.args[1]).toEqual({ action: "cherry-pick" });
  });

  // Control: accept a plan without `quit`; an Abort would then start without its confirmation.
  test("a review that names no `quit` starts nothing, and a sequence that is over shows the shared stale text", async () => {
    const { double } = await open("sequencer-active");
    await click(button(END, row()!));
    await answer(double.pending("reviewSync"), succeeded({ action: "abort", plan: { remotes: [], operationState: "cherry-picking" }, syncReviewToken: TOKEN }));
    expect(double.count("sync")).toBe(0);
    expect(dialog()).toBeNull();
    await click(button(END, row()!));
    await answer(double.pending("reviewSync"), refused("no-operation"));
    expect(status()).toContain("The repository changed before the action started. Arbareto changed nothing. Try again.");
    expect(status()).not.toContain("SYNC_UNAVAILABLE");
    expect(actions()).toEqual([END]);
  });

  // Spec FR-063: the resolve tools of 004 FR-089 to FR-097 send the requests of a merge. Plan D6: the review gives no theirs name in these states.
  // Control: hide Open in merge tool while the review plan names cherry-picking or reverting; both pick cases must fail.
  describe("the resolve tools of a conflicted file (FR-063)", () => {
    const PATH = "src/app.ts";
    const B64 = Buffer.from(PATH).toString("base64");
    const NAMES = { ours: { oid: oid(1), refs: ["refs/heads/main"] }, theirs: null };
    const file = (): ChangeEntry => ({ entryId: fixtureId(30), category: "conflicted", path: PATH, pathBytes: B64, xy: "UU", modes: ["100644", "100644", "100644", "100644"], oids: [oid(5), oid(6), oid(7)] }) as ChangeEntry;
    const plan = (operation: string) => ({ path: B64, kind: { xy: "UU", text: "Both modified" }, stages: [1, 2, 3].map((stage) => ({ stage, mode: "100644", oid: oid(4 + stage) })), names: NAMES, operation });
    const tools = (operation: World["operationState"]): Record<string, (args: unknown[]) => unknown> => ({
      readComparison: (args) => {
        const p = args[1] as { snapshotId: string; entryId: string };
        const comparison = { comparisonId: crypto.randomUUID(), snapshotId: p.snapshotId, entryId: p.entryId, scope: "index-to-worktree", completeness: { state: "complete" }, patch: Buffer.from("diff --cc src/app.ts\n").toString("base64"), hunks: [], support: "state", fileAction: "resolve", remedy: null, fileChange: null };
        return { ...succeeded(comparison), entryId: p.entryId };
      },
      reviewWorkbench: (args) => {
        const p = args[1] as { action: "choose-side" | "mergetool"; side?: "ours" | "theirs" };
        const shown = p.action === "mergetool" ? { ...plan(operation), tool: { name: "vscode", scope: "global", origin: "file:C:/Users/me/.gitconfig" } } : { ...plan(operation), side: p.side };
        return succeeded(ReviewWorkbenchResult.parse({ action: p.action, plan: shown, workbenchToken: TOKEN }));
      },
      runWorkbench: () => succeeded(RunWorkbenchResult.parse({ action: "choose-side", staged: false, operationState: operation })),
    });

    /** The review and the run that each tool click sends, without the random snapshot ID. */
    async function sent(operation: World["operationState"]) {
      const entry = file();
      const w = createWorld({ operationState: operation, entries: [entry], ...(operation === "rebasing" ? { head: DETACHED } : {}) });
      Object.assign(w.answers, tools(operation));
      const double = await mountWorkbench(workbench, w);
      await click(button("Commit", document.querySelector('header nav[aria-label="Views"]')!));
      await click(document.querySelector<HTMLElement>(`[role="treeitem"][data-entry-id="${entry.entryId}"]`)!);
      await settle();
      const view = () => document.querySelector(`[data-section="comparison"] section[aria-label="Resolve ${PATH}"]`)!;
      const out: unknown[] = [];
      for (const [label, confirm] of [["Choose ours (main)", "Choose ours"], ["Choose theirs", "Choose theirs"], ["Open in merge tool", null]] as const) {
        const from = double.calls.length;
        await click(button(label, view()));
        if (confirm !== null) await click(button(confirm, dialog()!));
        await settle();
        const own = double.calls.slice(from);
        for (const kind of ["reviewWorkbench", "runWorkbench"]) {
          const call = own.find((c) => c.operation === kind);
          const payload = call?.args[1] as Record<string, unknown> | undefined;
          out.push({ label, kind, target: call?.args[0], payload: payload === undefined ? undefined : { ...payload, ...("snapshotId" in payload ? { snapshotId: typeof payload.snapshotId } : {}) } });
        }
        await settle();
      }
      await unmountAll();
      return out;
    }

    const target = { repositoryId: REGISTRATION.repositoryId, repositoryGeneration: 1 };
    const MERGE = [
      { label: "Choose ours (main)", kind: "reviewWorkbench", target, payload: { action: "choose-side", snapshotId: "string", entryId: fixtureId(30), side: "ours" } },
      { label: "Choose ours (main)", kind: "runWorkbench", target: { repositoryId: REGISTRATION.repositoryId }, payload: { workbenchToken: TOKEN, start: true } },
      { label: "Choose theirs", kind: "reviewWorkbench", target, payload: { action: "choose-side", snapshotId: "string", entryId: fixtureId(30), side: "theirs" } },
      { label: "Choose theirs", kind: "runWorkbench", target: { repositoryId: REGISTRATION.repositoryId }, payload: { workbenchToken: TOKEN, start: true } },
      { label: "Open in merge tool", kind: "reviewWorkbench", target, payload: { action: "mergetool", snapshotId: "string", entryId: fixtureId(30) } },
      { label: "Open in merge tool", kind: "runWorkbench", target: { repositoryId: REGISTRATION.repositoryId }, payload: { workbenchToken: TOKEN, start: true } },
    ];

    test("during a merge, Choose ours, Choose theirs, and Open in merge tool each send their review and then the run of its token", async () => {
      expect(await sent("merging")).toEqual(MERGE);
    });

    for (const k of KINDS) {
      test(`${k.state}: Choose ours, Choose theirs, and Open in merge tool send the same requests as during a merge`, async () => {
        expect(await sent(k.state)).toEqual(MERGE);
      });
    }
  });
});

describe("conflict row while an operation runs (plan D12)", () => {
  const RUNNING = "A Git operation is running. Its progress and Cancel are in the status bar.";
  const describedText = (control: Element) => document.getElementById(control.getAttribute("aria-describedby") ?? "")?.textContent ?? null;
  const visuallyHidden = (control: Element) => document.getElementById(control.getAttribute("aria-describedby")!)!.classList.contains("sr-only");

  test("while a fetch runs, the actions stay disabled and focusable, and the running reason is only in the tooltip and a hidden description", async () => {
    const { double } = await open("rebasing");
    await click(button("Fetch"));
    await answer(double.pending("reviewSync"), succeeded({ action: "fetch", plan: { remotes: ["origin"] }, syncReviewToken: TOKEN }));
    const sync = double.pending("sync")!;
    await act(async () => (sync.args[2] as (e: unknown) => void)({ requestId: "r", operationId: fixtureId(0x211), state: "running", phase: "sync-fetch", counters: {} }));
    await settle();
    expect(text(row()!)).not.toContain("A Git operation is running. Wait for its result, or select Cancel.");
    for (const label of ["Abort rebase…", "Continue", "Skip…"]) {
      const control = button(label, row()!);
      expect(control.getAttribute("aria-disabled")).toBe("true");
      expect(control.tabIndex).toBe(0);
      expect(describedText(control)).toBe(RUNNING);
      expect(visuallyHidden(control)).toBe(true);
      await keyboardFocus(control);
      expect(tooltipText()).toContain(RUNNING);
    }
    await keyboardFocus(button("Skip…", row()!));
    expect(tooltipText()).toContain(SKIP_TOOLTIP);
  });

  // Feature 004 FR-102: Resolve conflicts opens a view, so a running operation does not block it.
  test("while a fetch runs with an unmerged file, Resolve conflicts stays available, and Abort and Skip keep the quiet running reason", async () => {
    const { double } = await open("rebasing", [conflicted("a.txt")]);
    await click(button("Fetch"));
    await answer(double.pending("reviewSync"), succeeded({ action: "fetch", plan: { remotes: ["origin"] }, syncReviewToken: TOKEN }));
    const sync = double.pending("sync")!;
    await act(async () => (sync.args[2] as (e: unknown) => void)({ requestId: "r", operationId: fixtureId(0x212), state: "running", phase: "sync-fetch", counters: {} }));
    await settle();
    expect(actions()).toEqual(["Resolve conflicts", "Abort rebase…", "Skip…"]);
    expect(button("Resolve conflicts", row()!).getAttribute("aria-disabled")).not.toBe("true");
    for (const label of ["Abort rebase…", "Skip…"]) {
      const control = button(label, row()!);
      expect(control.getAttribute("aria-disabled")).toBe("true");
      expect(describedText(control)).toBe(RUNNING);
      expect(visuallyHidden(control)).toBe(true);
    }
  });

  test("a reason other than a running operation stays visible", async () => {
    const { ConflictRow } = await import("../../src/frontend/sync/ConflictActions");
    const { BLOCKED_TEXT } = await import("../../src/frontend/changes/HunkControls");
    const { createRoot } = await import("react-dom/client");
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(async () => root.render(<ConflictRow operationState="rebasing" conflicted={0} reason={BLOCKED_TEXT.unknown} onAction={async () => null} onResolve={() => {}} />));
    for (const label of ["Abort rebase…", "Continue", "Skip…"]) {
      const control = button(label, host);
      expect(describedText(control)).toBe(BLOCKED_TEXT.unknown);
      expect(visuallyHidden(control)).toBe(false);
    }
    await act(async () => root.unmount());
    host.remove();
  });
});

// Mockup board 7 (feature 010): the last Mark resolved removes its row button, and the focus goes to Continue.
describe("the focus after the last conflicted file is resolved", () => {
  for (const kind of ["merging", "rebasing", "cherry-picking", "reverting"] as const) {
    test(`a ${kind} row moves the lost focus to Continue`, async () => {
      const { ConflictRow } = await import("../../src/frontend/sync/ConflictActions");
      const { createRoot } = await import("react-dom/client");
      const host = document.body.appendChild(document.createElement("div"));
      const root = createRoot(host);
      const view = (conflicted: number) => (
        <>
          <ConflictRow operationState={kind} conflicted={conflicted} reason={null} onAction={async () => null} onResolve={() => {}} />
          {conflicted > 0 ? <button type="button">Mark resolved a.txt</button> : null}
        </>
      );
      await act(async () => root.render(view(1)));
      await act(async () => button("Mark resolved a.txt", host).focus());
      await act(async () => root.render(view(0)));
      expect(document.activeElement).toBe(button("Continue", host));
      await act(async () => root.unmount());
      host.remove();
    });
  }

  test("a focus outside the row stays where it is", async () => {
    const { ConflictRow } = await import("../../src/frontend/sync/ConflictActions");
    const { createRoot } = await import("react-dom/client");
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const view = (conflicted: number) => (
      <>
        <ConflictRow operationState="cherry-picking" conflicted={conflicted} reason={null} onAction={async () => null} onResolve={() => {}} />
        <input aria-label="Commit message" />
      </>
    );
    await act(async () => root.render(view(1)));
    const field = host.querySelector("input")!;
    await act(async () => field.focus());
    await act(async () => root.render(view(0)));
    expect(document.activeElement).toBe(field);
    await act(async () => root.unmount());
    host.remove();
  });
});

// tasks.md T041 (feature 017). Spec FR-060 to FR-062. Plan D8, D12 G47, G47a, G48. Contract Δ4 `sequence` and `skippedCommit`.
describe("a stopped cherry-pick of several commits (feature 017 FR-060 to FR-062)", () => {
  const G47A = "Skip leaves the current commit out. Git goes on with the next commit.";
  const G48 = "Git returns the branch to its commit before the cherry-pick started. All commits since the start leave the branch.";
  const CHANGED = "The repository changed before the action started. Arbareto changed nothing. Try again.";
  const footer = () => text(document.querySelector("footer")!);
  const review = (action: "abort" | "continue" | "skip", token = TOKEN, commit = { objectId: oid(77), subject: "Fix parser" as string | null }) =>
    succeeded({ action, plan: { remotes: [], operationState: "cherry-picking", sequence: true, ...(action === "skip" ? { skippedCommit: commit } : {}) }, syncReviewToken: token });
  const stopped = (action: "abort" | "skip", unmerged: number, facts: object = {}) => ({ requestId: "r", operationId: "o", state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", result: { action, integration: { state: "stopped", operation: "cherry-picking", unmerged }, ...facts } });
  const STALE = { requestId: "r", state: "failed", code: "STALE_REVIEW" };

  async function openSequence(entries: ChangeEntry[] = []) {
    const w = createWorld({ operationState: "cherry-picking", sequence: true, entries });
    return { w, double: await mountWorkbench(workbench, w) };
  }

  test("the row shows Resolve conflicts or Continue, then Abort and Skip commit with the tooltip G47a", async () => {
    const { w } = await openSequence([conflicted("a.txt")]);
    expect(actions()).toEqual(["Resolve conflicts", "Abort cherry-pick…", "Skip commit"]);
    await keyboardFocus(button("Skip commit", row()!));
    expect(tooltipText()).toBe(G47A);
    w.entries = [];
    await press(document.body, "F5");
    await settle();
    expect(actions()).toEqual(["Abort cherry-pick…", "Continue", "Skip commit"]);
  });

  test("Skip commit runs at once, and the next stop at the same HEAD shows its own conflict count and keeps the focus", async () => {
    const { double, w } = await openSequence([conflicted("a.txt")]);
    const skip = button("Skip commit", row()!);
    await keyboardFocus(skip);
    await click(skip);
    expect(double.pending("reviewSync")!.args[1]).toEqual({ action: "skip" });
    await answer(double.pending("reviewSync"), review("skip"));
    expect(dialog()).toBeNull();
    expect(double.pending("sync")!.args[1]).toEqual({ syncReviewToken: TOKEN, start: true });
    w.entries = [conflicted("b.txt"), conflicted("c.txt")];
    await answer(double.pending("sync"), stopped("skip", 2, { stopCommits: { before: oid(77), after: oid(78) } }));
    await settle();
    expect(footer()).toContain("The commit was skipped. Git stopped again at the next commit.");
    expect(footer()).not.toContain("FAILED_WITH_EFFECTS");
    expect(text(band())).toContain("A cherry-pick is in progress, with 2 conflicted files.");
    expect(actions()).toEqual(["Resolve conflicts", "Abort cherry-pick…", "Skip commit"]);
    expect(document.activeElement).toBe(button("Skip commit", row()!));
  });

  test("a next stop at another HEAD and the end of the sequence never leave the focus on the page body", async () => {
    const { double, w } = await openSequence([conflicted("a.txt")]);
    await keyboardFocus(button("Skip commit", row()!));
    await click(button("Skip commit", row()!));
    await answer(double.pending("reviewSync"), review("skip"));
    w.head = { state: "branch", target: "refs/heads/main", oid: oid(5) };
    await answer(double.pending("sync"), stopped("skip", 1));
    await settle();
    expect(row()).not.toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    await keyboardFocus(button("Skip commit", row()!));
    await click(button("Skip commit", row()!));
    await answer(double.pending("reviewSync"), review("skip", TOKEN_2));
    Object.assign(w, { operationState: "normal", sequence: undefined, entries: [] });
    await answer(double.pending("sync"), succeeded({ action: "skip", integration: { state: "done" } }));
    await settle();
    expect(row()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });

  test("a commit without a change offers Skip commit, and after the Skip the next stop offers Continue again", async () => {
    const { double } = await openSequence();
    await click(button("Continue", row()!));
    await answer(double.pending("reviewSync"), refused("nothing-to-commit"));
    expect(text(row()!)).toContain("This commit makes no change. Select Skip commit to go on.");
    expect(text(row()!)).not.toContain("Select Abort");
    expect(actions()).toEqual(["Abort cherry-pick…", "Skip commit"]);
    await click(button("Skip commit", row()!));
    await answer(double.pending("reviewSync"), review("skip"));
    await answer(double.pending("sync"), stopped("skip", 0));
    await settle();
    expect(actions()).toEqual(["Abort cherry-pick…", "Continue", "Skip commit"]);
  });

  test("a stale Skip reviews again and asks with the commit of the new review, with Cancel focused and no code", async () => {
    const { double } = await openSequence([conflicted("a.txt")]);
    await click(button("Skip commit", row()!));
    await answer(double.pending("reviewSync"), review("skip"));
    await answer(double.pending("sync"), STALE);
    await settle();
    expect(double.count("reviewSync")).toBe(2);
    expect(double.pending("reviewSync")!.args[1]).toEqual({ action: "skip" });
    expect(footer()).toContain(CHANGED);
    expect(footer()).not.toContain("STALE_REVIEW");
    await answer(double.pending("reviewSync"), review("skip", TOKEN_2, { objectId: "8".repeat(40), subject: "Other commit" }));
    const d = dialog()!;
    expect(text(d)).toContain("Skip this commit?");
    expect(text(d)).toContain(G47A);
    expect(text(d)).toContain("8".repeat(12));
    expect(text(d)).toContain("Other commit");
    expect(text(d)).not.toContain(oid(77).slice(0, 12));
    expect(text(d)).not.toContain("rebased");
    expect(text(d)).toContain(DISCARD);
    expect(document.activeElement).toBe(button("Cancel", d));
    expect(double.count("sync")).toBe(1);
    await click(button("Skip commit", d));
    expect(double.pending("sync")!.args[1]).toEqual({ syncReviewToken: TOKEN_2, start: true });
  });

  test("Abort asks with G48, a stale Abort asks again, and the end keeps the focus off the page body", async () => {
    const { double, w } = await openSequence();
    await keyboardFocus(button("Abort cherry-pick…", row()!));
    await click(button("Abort cherry-pick…", row()!));
    await answer(double.pending("reviewSync"), review("abort"));
    expect(text(dialog()!)).toContain(G48);
    expect(text(dialog()!)).not.toContain(RESTORE("cherry-pick"));
    expect(document.activeElement).toBe(button("Cancel", dialog()!));
    await click(button("Abort cherry-pick", dialog()!));
    await answer(double.pending("sync"), STALE);
    await settle();
    expect(footer()).toContain(CHANGED);
    await answer(double.pending("reviewSync"), review("abort", TOKEN_2));
    expect(text(dialog()!)).toContain(G48);
    expect(document.activeElement).toBe(button("Cancel", dialog()!));
    await click(button("Abort cherry-pick", dialog()!));
    expect(double.pending("sync")!.args[1]).toEqual({ syncReviewToken: TOKEN_2, start: true });
    Object.assign(w, { operationState: "normal", sequence: undefined });
    await answer(double.pending("sync"), succeeded({ action: "abort", integration: { state: "done" } }));
    await settle();
    expect(row()).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });

  test("an Abort that leaves the cherry-pick stopped shows the row of the new state and no success", async () => {
    const { double, w } = await openSequence([conflicted("a.txt")]);
    await click(button("Abort cherry-pick…", row()!));
    await answer(double.pending("reviewSync"), review("abort"));
    await click(button("Abort cherry-pick", dialog()!));
    w.sequence = undefined;
    await answer(double.pending("sync"), stopped("abort", 1));
    await settle();
    expect(text(band())).toContain("A cherry-pick is in progress, with 1 conflicted file.");
    expect(actions()).toEqual(["Resolve conflicts", "Abort cherry-pick…"]);
    expect(footer()).toContain("Git did not abort.");
    expect(footer()).not.toContain("FAILED_WITH_EFFECTS");
    expect(footer()).not.toContain("Abort completed");
  });

  test("another repository after the start gets no second review of a stale Skip", async () => {
    const { useSync } = await import("../../src/frontend/sync/useSync");
    const { createRoot } = await import("react-dom/client");
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    const reviews: string[] = [];
    let id = "one";
    let hook!: ReturnType<typeof useSync>;
    const bridge = {
      reviewSync: async (t: { repositoryId: string }) => (reviews.push(t.repositoryId), review("skip")),
      sync: async () => ((id = "two"), STALE),
    };
    const Probe = () => {
      hook = useSync({ bridge: bridge as never, target: () => ({ repositoryId: id, repositoryGeneration: 1 }), repositoryId: "one", worktreeKey: "one", headTarget: undefined, headOid: undefined, onOperation: () => {}, onRefused: () => {}, onEnded: () => {}, operationState: "cherry-picking" });
      return null;
    };
    await act(async () => root.render(<Probe />));
    await act(async () => void (await hook.conflictAction("skip")));
    expect(reviews).toEqual(["one"]);
    await act(async () => root.unmount());
  });

  // Control: remove the `onKeyDown` of the band buttons.
  test("a held Enter runs Skip commit, Continue, and Abort once", async () => {
    await openSequence();
    for (const name of ["Skip commit", "Continue", "Abort cherry-pick…"]) {
      expect([name, enter(button(name, row()!), false), enter(button(name, row()!), true)]).toEqual([name, true, false]);
    }
  });

  // Control: drop `losesFit` in useSync.ts. The bridge double of the window refuses such a plan, so the hook runs alone.
  test.each([{ discards: 5 }, { discards: { count: 1 } }, { discards: { count: "1", paths: ["a"] } }, { ignoredReplaced: "2" }, { laterUnchecked: false }])("a review with the malformed field %j starts nothing and asks nothing", async (fields) => {
    const { useSync } = await import("../../src/frontend/sync/useSync");
    const { createRoot } = await import("react-dom/client");
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    let started = 0;
    const lines: unknown[] = [];
    let hook!: ReturnType<typeof useSync>;
    const bridge = { reviewSync: async () => skipPlan(fields), sync: async () => (started++, STALE) };
    const Probe = () => {
      hook = useSync({ bridge: bridge as never, target: () => ({ repositoryId: "one", repositoryGeneration: 1 }), repositoryId: "one", worktreeKey: "one", headTarget: undefined, headOid: undefined, onOperation: () => {}, onRefused: (line: unknown) => void lines.push(line), onEnded: () => {}, operationState: "cherry-picking" });
      return null;
    };
    await act(async () => root.render(<Probe />));
    await act(async () => void (await hook.conflictAction("skip")));
    expect([started, hook.conflictConfirm, lines.length]).toEqual([0, null, 1]);
    await act(async () => root.unmount());
  });

  // Spec FR-061: a discard is never silent. Control: drop `loses` in useSync.ts; each of these tests must fail.
  const DISCARDS = "Git discards your changes in these files:";
  const skipPlan = (fields: object, token = TOKEN) => succeeded({ action: "skip", plan: { remotes: [], operationState: "cherry-picking", sequence: true, skippedCommit: { objectId: oid(77), subject: "Fix parser" }, ...fields }, syncReviewToken: token });

  test("Skip after a solved conflict asks and names each file, with Cancel focused; Cancel starts nothing", async () => {
    // Contract Δ4: `discards` names each resolved file.
    const files = [resolvedFile("src/solved.ts"), resolvedFile("a\nb\u202e.txt")];
    const { double } = await openSequence(files);
    await click(button("Skip commit", row()!));
    await answer(double.pending("reviewSync"), skipPlan({ skippedCommit: { objectId: oid(77), subject: "Fix\u202e parser" }, discards: { count: files.length, paths: files.map((f) => f.path) } }));
    expect(text(dialog()!)).toContain("Fix\\u{202E} parser");
    expect(described()).toContain(DISCARDS);
    expect(described()).not.toContain("src/solved.ts");
    expect(double.count("sync")).toBe(0);
    const d = dialog()!;
    expect(text(d)).toContain("Skip this commit and discard your changes?");
    expect(text(d)).toContain(DISCARDS);
    expect([...d.querySelectorAll("li")].map((li) => text(li)).slice(1)).toEqual(["src/solved.ts", "a\\u{0A}b\\u{202E}.txt"]);
    expect(text(d)).not.toContain("more");
    expect([...d.querySelectorAll("button")].map((b) => text(b))).toEqual(["Cancel", "Skip commit"]);
    expect(document.activeElement).toBe(button("Cancel", d));
    await click(button("Cancel", d));
    expect(double.count("sync")).toBe(0);
    await click(button("Skip commit", row()!));
    await answer(double.pending("reviewSync"), skipPlan({ discards: { count: 1, paths: ["src/solved.ts"] } }, TOKEN_2));
    await click(button("Skip commit", dialog()!));
    expect(double.pending("sync")!.args[1]).toEqual({ syncReviewToken: TOKEN_2, start: true });
  });

  test("Skip that only replaces ignored files also asks", async () => {
    const { double } = await openSequence();
    await click(button("Skip commit", row()!));
    await answer(double.pending("reviewSync"), skipPlan({ ignoredReplaced: 3 }));
    expect(double.count("sync")).toBe(0);
    expect(text(dialog()!)).toContain("Git replaces 3 ignored files with tracked files.");
    expect(text(dialog()!)).not.toContain(DISCARDS);
  });

  for (const [action, state, label] of [
    ["abort", "merging", "Abort merge…"],
    ["abort", "rebasing", "Abort rebase…"],
    ["abort", "cherry-picking", "Abort cherry-pick…"],
    ["abort", "reverting", "Abort revert…"],
    ["skip", "rebasing", "Skip…"],
  ] as const) {
    test(`${action} of ${state} lists the discarded files and the count of the hidden ones`, async () => {
      const { double } = await open(state);
      await click(button(label, row()!));
      const paths = Array.from({ length: 100 }, (_, i) => `f${i}.txt`);
      await answer(double.pending("reviewSync"), succeeded({ action, plan: { remotes: [], operationState: state, discards: { count: 1103, paths }, ignoredReplaced: 1, ...(action === "skip" ? { skippedCommit: { objectId: oid(77), subject: null } } : {}) }, syncReviewToken: TOKEN }));
      const d = dialog()!;
      expect(text(d)).toContain(DISCARDS);
      expect(text(d)).toContain("f99.txt");
      expect(text(d)).toContain("and 1,003 more");
      expect(described()).toContain("Git replaces 1 ignored file with a tracked file.");
      expect(described()).toContain(DISCARDS);
      const kind = { merging: "merge", rebasing: "rebase", "cherry-picking": "cherry-pick", reverting: "revert" }[state];
      const title = action === "skip" ? "Skip this step and discard your changes?" : `Abort the ${kind} and discard your changes?`;
      expect(text(document.getElementById(d.getAttribute("aria-labelledby")!)!)).toBe(title);
      if (action === "abort") expect(described()).toContain(RESTORE(kind));
      expect(double.count("sync")).toBe(0);
    });
  }

  for (const [action, label] of [["skip", "Skip commit"], ["abort", "Abort cherry-pick…"]] as const) {
    test(`${action} with untracked files in the way names them, and the action stays`, async () => {
      const { double } = await openSequence();
      await click(button(label, row()!));
      await answer(double.pending("reviewSync"), { requestId: "r", state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths: ["new.txt", "b\u0007.txt"], more: 2 } });
      expect(footer()).toContain("Git would overwrite these untracked files: new.txt, b\\u{07}.txt, and 2 more. Move or delete them first.");
      expect(footer()).not.toContain("UNTRACKED_IN_WAY");
      expect(buttons(label, row()!)).toHaveLength(1);
      expect(double.count("sync")).toBe(0);
    });
  }

  // Contract Δ4 `stopCommits`: only a proven move of Git says that the commit was skipped.
  const STOPPED = "The cherry-pick stopped. Read the Git output, then select an action in the Notices band. If the commit makes no change, select Skip commit.";
  const SKIPPED = "The commit was skipped. Git stopped again at the next commit.";
  const SAME = "Git did not go on. It stopped at the same commit.";
  const [X, Y] = [oid(77), oid(78)];
  const outcome = async (action: string, plan: object, state: string, result: object, code = "FAILED_WITH_EFFECTS") => {
    const { conflictOutcome } = await import("../../src/frontend/sync/conflict-texts");
    return conflictOutcome(action, plan as never, { requestId: "r", state, code, result } as never).outcome;
  };
  test.each([
    ["skip", 0, { before: X, after: Y, advanced: true }, SKIPPED],
    ["skip", 2, { before: X, after: X, advanced: true }, SKIPPED],
    ["skip", 2, { before: X, after: X }, SAME],
    ["skip", 0, { before: X, after: null, advanced: true }, STOPPED],
    ["skip", 0, undefined, STOPPED],
    // The general text then gives the conflict count.
    ["skip", 2, undefined, undefined],
    ["continue", 0, { before: X, after: X }, SAME],
    ["continue", 0, { before: X, after: Y, advanced: true }, STOPPED],
    ["continue", 0, { before: X, after: X, advanced: true }, STOPPED],
    ["continue", 2, { before: X, after: X }, undefined],
  ] as const)("%s of a sequence with %d conflicts and stopCommits %j says only what Git proved", async (action, unmerged, stopCommits, line) => {
    expect(await outcome(action, { operationState: "cherry-picking", sequence: true }, "failed-with-effects", { integration: { state: "stopped", operation: "cherry-picking", unmerged }, stopCommits })).toBe(line);
  });

  const REBASE_STOP = "The rebase stopped. Read the Git output, then select Continue or Abort in the Notices band.";
  test.each([
    ["skip", "rebasing", "failed-with-effects", { integration: { state: "stopped", operation: "rebasing", unmerged: 0 }, stopCommits: { before: X, after: Y, advanced: true } }, REBASE_STOP],
    ["continue", "rebasing", "failed", { integration: { state: "stopped", operation: "rebasing", unmerged: 0 }, stopCommits: { before: X, after: X } }, SAME],
    ["continue", "merging", "failed", { integration: { state: "stopped", operation: "merging", unmerged: 0 } }, "The merge stopped. Read the Git output, then select Continue or Abort in the Notices band."],
    ["skip", "rebasing", "failed-with-effects", { integration: { state: "refused", outputTail: "x" } }, "Git reported an error. Check the history."],
  ] as const)("%s of %s that ends %s with %j shows a sentence", async (action, operationState, state, result, line) => {
    expect(await outcome(action, { operationState }, state, result, state === "failed" ? "GIT_FAILED" : undefined)).toBe(line);
  });
  test("a step that Git never ran keeps its code", async () => {
    expect(await outcome("continue", { operationState: "merging" }, "failed", { integration: { state: "stopped", operation: "merging", unmerged: 0 } }, "PROCESS_OWNERSHIP_FAILED")).toBeUndefined();
  });

  const LEFT = { state: "stopped", operation: "cherry-picking", unmerged: 0, outputTail: "x" };
  const GONE = { state: "refused", outputTail: "x" };
  test.each([
    ["cherry-picking", LEFT, "head-moved", "HEAD moved outside Arbareto, so Git did not return the branch to its old commit. Check the history."],
    ["merging", GONE, "head-moved", "HEAD moved outside Arbareto, so Git did not return the branch to its old commit. Check the history."],
    ["cherry-picking", LEFT, "operation-left", "Git did not abort. Git's message:"],
    ["merging", GONE, "no-operation-left", "Git reported an error, but no operation is in progress. Check the history."],
    ["rebasing", GONE, "no-operation-left", "Git reported an error, but no operation is in progress. Check the history."],
    ["cherry-picking", GONE, undefined, "Git did not return the branch to its old commit. Check the history."],
  ] as const)("an Abort of %s with %j and abortEnd %s names its true end", async (operationState, integration, abortEnd, line) => {
    expect(await outcome("abort", { operationState }, "failed-with-effects", { integration, abortEnd })).toBe(line);
  });

  // Contract Δ4 `laterUnchecked` and `ignoredReplaced`: a loss that the review could not rule out is never silent.
  const UNCHECKED = "Arbareto could not check all files. Git can delete files that it does not track. This includes nested repositories and submodules.";
  const COUNTED = "Git replaces 2 ignored files with tracked files.";
  test.each([
    ["continue", "rebasing", { laterUnchecked: true }, "Continue", "Continue the rebase?", "Continue", [UNCHECKED]],
    ["continue", "cherry-picking", { sequence: true, ignoredReplaced: 2 }, "Continue", "Continue the cherry-pick?", "Continue", [COUNTED]],
    ["skip", "cherry-picking", { sequence: true, laterUnchecked: true }, "Skip commit", "Skip this commit?", "Skip commit", [UNCHECKED]],
    ["skip", "cherry-picking", { sequence: true, laterUnchecked: true, ignoredReplaced: 2 }, "Skip commit", "Skip this commit?", "Skip commit", [COUNTED, UNCHECKED]],
    ["abort", "rebasing", { laterUnchecked: true }, "Abort rebase…", "Abort the rebase?", "Abort rebase", [UNCHECKED]],
    ["abort", "merging", { laterUnchecked: true }, "Abort merge…", "Abort the merge?", "Abort merge", [UNCHECKED]],
  ] as const)("%s of %s with %j asks first and starts only after the confirmation", async (action, state, fields, label, title, confirm, lines) => {
    const { double } = "sequence" in fields ? await openSequence() : await open(state);
    const plan = { remotes: [], operationState: state, ...(action === "skip" ? { skippedCommit: { objectId: X, subject: null } } : {}), ...fields };
    for (const token of [TOKEN, TOKEN_2]) {
      await click(button(label, row()!));
      await answer(double.pending("reviewSync"), succeeded({ action, plan, syncReviewToken: token }));
      expect(text(dialog()!)).toContain(title);
      for (const line of [COUNTED, UNCHECKED]) expect(described().includes(line)).toBe((lines as readonly string[]).includes(line));
      expect(document.activeElement).toBe(button("Cancel", dialog()!));
      expect(double.count("sync")).toBe(0);
      if (token === TOKEN) await click(button("Cancel", dialog()!));
    }
    expect(double.count("sync")).toBe(0);
    await click(button(confirm, dialog()!));
    expect(double.pending("sync")!.args[1]).toEqual({ syncReviewToken: TOKEN_2, start: true });
  });

  // No refusal of a review shows a code when a true sentence exists.
  test.each([
    ["skip", "OUTPUT_LIMIT", {}, "Skip is unavailable: Git lists more than Arbareto reads for its check. Finish the operation in a terminal."],
    ["abort", "OUTPUT_LIMIT", {}, "Abort is unavailable: Git lists more than Arbareto reads for its check. Finish the operation in a terminal."],
    ["skip", "UNSUPPORTED_REPOSITORY", {}, "Skip is unavailable: Arbareto cannot check the files of this repository. Finish the operation in a terminal."],
    ["continue", "CONFLICTED", { unmerged: 2 }, "Resolve the 2 conflicted files first."],
    // Feature 023 T067.
    ["continue", "COMMIT_ENCODING_UNSUPPORTED", {}, "Continue did not start. Arbareto supports only commit messages in UTF-8."],
    ["skip", "COMMIT_ENCODING_UNSUPPORTED", {}, "Skip did not start. Arbareto supports only commit messages in UTF-8."],
    ["continue", "SYNC_UNAVAILABLE", { reason: "nothing-to-commit" }, "Continue is unavailable: there is no change to commit."],
    ["skip", "SYNC_UNAVAILABLE", { reason: "no-skip-commit" }, "Skip is unavailable: Git names no commit at this stop."],
    ["skip", "SYNC_UNAVAILABLE", { reason: "no-operation" }, CHANGED],
    ["skip", "SYNC_UNAVAILABLE", { reason: "not-rebasing" }, CHANGED],
    ["abort", "SYNC_UNAVAILABLE", { reason: "unknown-operation" }, "Arbareto cannot tell which operation is in progress. Finish it in a terminal."],
    ["continue", "SYNC_UNAVAILABLE", { reason: "rebase-exec", remedy: { text: "Read the todo list.", command: null } }, "Read the todo list."],
  ] as const)("a refused %s review with %s %j shows a sentence in the status bar", async (action, code, result, line) => {
    const { double } = await open("rebasing");
    await click(button(action === "skip" ? "Skip…" : action === "abort" ? "Abort rebase…" : "Continue", row()!));
    await answer(double.pending("reviewSync"), { requestId: "r", state: "failed", code, ...(Object.keys(result).length === 0 ? {} : { result }) });
    expect(footer()).toContain(line);
    expect(footer()).not.toContain(code);
    expect(double.count("sync")).toBe(0);
  });

  test("a stop after Continue names no code and does not say that a commit was skipped", async () => {
    const { double } = await openSequence();
    await click(button("Continue", row()!));
    await answer(double.pending("reviewSync"), review("continue"));
    await answer(double.pending("sync"), { ...stopped("skip", 0), result: { action: "continue", integration: { state: "stopped", operation: "cherry-picking", unmerged: 0, outputTail: "hook failed" } } });
    await settle();
    expect(text(document.body)).toContain(STOPPED);
    expect(text(document.body)).toContain("hook failed");
    expect(text(document.body)).not.toContain("FAILED_WITH_EFFECTS");
    expect(text(document.body)).not.toContain("was skipped");
  });

  test("an Abort that Git did not finish shows Git's message, and an Abort that kept another HEAD says so", async () => {
    for (const [integration, line] of [
      [{ state: "stopped", operation: "cherry-picking", unmerged: 0, outputTail: "error: locked" }, "Git did not abort. Git's message:"],
      [{ state: "refused", outputTail: "warning: moved" }, "Git did not return the branch to its old commit. Check the history."],
    ] as const) {
      const { double } = await openSequence();
      await click(button("Abort cherry-pick…", row()!));
      await answer(double.pending("reviewSync"), review("abort"));
      await click(button("Abort cherry-pick", dialog()!));
      await answer(double.pending("sync"), { ...stopped("abort", 0), result: { action: "abort", integration } });
      await settle();
      expect(text(document.body)).toContain(line);
      expect(text(document.body)).toContain(integration.outputTail);
      expect(text(document.body)).not.toContain("FAILED_WITH_EFFECTS");
      await unmountAll();
    }
  });

  test("no-skip-commit names no rebase, and Skip asks trust with the cherry-pick action", async () => {
    const { double } = await openSequence();
    await click(button("Skip commit", row()!));
    await answer(double.pending("reviewSync"), refused("no-skip-commit"));
    expect(text(row()!)).toContain("Skip is unavailable: Git names no commit at this stop.");
    expect(actions()).toEqual(["Abort cherry-pick…", "Continue"]);
    await unmountAll();
    const second = await openSequence();
    await click(button("Skip commit", row()!));
    await answer(second.double.pending("reviewSync"), { requestId: "r", state: "rejected", code: "TRUST_REQUIRED" });
    expect(second.double.pending("approveTrust")!.args[1]).toEqual({ action: "cherry-pick" });
  });

  // The rebase, revert, and single cherry-pick forms show the shared stale text and send no second review.
  for (const [state, label, confirm] of [
    ["rebasing", "Abort rebase…", "Abort rebase"],
    ["reverting", "Abort revert…", "Abort revert"],
    ["cherry-picking", "Abort cherry-pick…", "Abort cherry-pick"],
  ] as const) {
    test(`${state} without a sequence: a stale Abort shows the shared text and asks no second time`, async () => {
      const { double } = await open(state);
      await click(button(label, row()!));
      await answer(double.pending("reviewSync"), succeeded({ action: "abort", plan: { remotes: [], operationState: state }, syncReviewToken: TOKEN }));
      await click(button(confirm, dialog()!));
      await answer(double.pending("sync"), STALE);
      await settle();
      expect(double.count("reviewSync")).toBe(1);
      expect(dialog()).toBeNull();
      expect(footer()).toContain(CHANGED);
    });
  }
});
