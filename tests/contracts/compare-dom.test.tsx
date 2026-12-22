// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { READ_DEADLINE_MS } from "../../src/contracts/limits";
import { CompareChanges } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";
import { describedBy } from "./commit-fake";
import { A, B, C, groups, historyList, keyMenu, menu, menuWorld, option, rightClick, selectRow, short, stashRowWorld } from "./commit-menu-fake";
import { stubLayout } from "./history-fake";
import { answer, button, buttons, click, createWorld, expectChromiumFocus, history, hoverTooltip, itemLabel, menuItem, mountWorkbench, oid, press, settle, succeeded, text, unmountAll, type Call, type World } from "./sync-fake";

// tasks.md T027 (feature 016, WP5). Stories US4 and US5. Spec FR-030 to FR-038, FR-036a. Plan D6, D9. Contract Δ3, Δ5.
// Each `readCompareChanges` answer passes the `CompareChanges` schema before the test sends it.

printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/ComparisonPane.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/CommitActions.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/HistoryList.tsx", import.meta.dir);
printOrigin("../../src/frontend/branches/BranchActions.tsx", import.meta.dir);
printOrigin("../../src/frontend/state/history-view.ts", import.meta.dir);
// The PatchView double shows whether the diff got the 012 hunk and line actions. Pierre needs the Vite build (T160).
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({
  default: (props: Record<string, unknown>) => (
    <pre data-slot="patch-double" data-hunk-action={String(props.hunkAction !== undefined)} data-lines={String(props.onLines !== undefined)}>
      {props.patch as string}
    </pre>
  ),
}));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
const clipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, "clipboard");
afterEach(async () => {
  await unmountAll();
  if (clipboard) Object.defineProperty(globalThis.navigator, "clipboard", clipboard);
  else delete (globalThis.navigator as { clipboard?: unknown }).clipboard;
});

// ---- Plan D9 texts ----

const MARK = "Mark for comparison";
const UNMARK = "Clear comparison mark";
const MARK_BADGE = "Marked for comparison";
const CMP_MARKED = (id: string) => `Compare with marked commit (${short(id)})`;
const CMP_MARKED_NONE = "Compare with marked commit";
const CMP_NO_MARK = "No commit is marked.";
const CMP_SELF = "This commit is the marked commit.";
const CMP_WORKTREE = "Compare with working tree";
const CMP_BRANCH = (current: string) => `Compare with current branch (${current})`;
const CMP_HEAD = "Compare with HEAD";
const CMP_BRANCH_CURRENT = "This branch is the current branch.";
const CMP_BRANCH_UNBORN = "The current branch has no commit yet.";
const CMP_HEADER = (l: string, ls: string, r: string, rs: string) => `Comparing ${short(l)} ${ls} with ${short(r)} ${rs}`;
const CMP_HEADER_WT = (id: string, subject: string) => `Comparing ${short(id)} ${subject} with the working tree`;
const CMP_SWAP = "Swap sides";
const CMP_CLOSE = "Close comparison";
const CMP_UNTRACKED = "Untracked files are not shown.";
const CMP_SAME = "Both sides are the same commit.";
const CMP_READING = "Reading the comparison…";
const CMP_GROUP = "Compare";
const CMP_PANE = "Comparison";
const CMP_OUTPUT_LIMIT = "Git lists more than Arbareto reads for this comparison. Use Git in a terminal.";
const CMP_CANCELED = "The read stopped. Use Refresh to read the comparison again.";
const CMP_EMPTY = "The two sides have no changed file.";
const CMP_LIMIT = (n: string) => `This comparison holds more changed files than Arbareto shows. Arbareto shows the first ${n}.`;
// Texts of earlier features that the comparison reuses (mockup board M7).
const CONFLICTED_2 = "Resolve the 2 conflicted files first.";
const REMEDY = "This partial clone lacks objects that Git needs here. Arbareto never downloads objects. Download them in a terminal, for example with git backfill, then use Refresh.";
const READ_FAILED = "Arbareto cannot read the changed files: GIT_FAILED.";
const INVALID_FAILED = "Arbareto cannot read the changed files: INVALID_REQUEST.";
const UNKNOWN_FAILED = "Arbareto cannot read the changed files: UNKNOWN_TARGET.";
const CMP_GONE = (branch: string) => `${branch} no longer exists here. Select Close comparison.`;
const CHANGED_FILES = (n: number) => `Changed files (${n})`;

// ---- Fixtures ----

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const PATCH = "diff --git a/src/a.txt b/src/a.txt\n--- a/src/a.txt\n+++ b/src/a.txt\n@@ -1 +1 @@\n-old\n+new\n";
let seq = 0;
type Side = { oid: string; subject: string } | { workingTree: true };
/** A `readCompareChanges` result that passes the `CompareChanges` schema. */
function compared(left: { oid: string; subject: string }, right: Side, paths: string[], fields: Record<string, unknown> = {}) {
  const same = "oid" in right && right.oid === left.oid;
  const value = {
    changesId: fixtureId(0x1600 + ++seq),
    left,
    right,
    state: same ? "same-commit" : "listed",
    entries: paths.map((path, fileId) => ({ fileId, status: "modified", pathBytes: b64(path), kind: "file" })),
    completeness: { state: "complete" },
    ...fields,
  };
  return CompareChanges.parse(value);
}
const fileResult = (changesId: string, fileId: number) => ({ changesId, fileId, patchId: fixtureId(0x1700 + fileId), facts: {}, binary: false, patch: b64(PATCH), completeness: { state: "complete" } });
const failed = (code: string, result?: Record<string, unknown>) => ({ requestId: fixtureId(0x16ff), operationId: fixtureId(0x16fe), state: "failed", code, ...(result === undefined ? {} : { result }) });
const SB = { oid: B, subject: "Subject B" };
const SC = { oid: C, subject: "Subject C" };

const compareCalls = (double: { calls: Call[] }) => double.calls.filter((c) => c.operation === "readCompareChanges");
const payloadOf = (call: Call) => call.args[1] as Record<string, unknown>;
const pane = () => document.querySelector<HTMLElement>('[data-slot="comparison-pane"]');
const heading = () => text(pane()!.querySelector("h2")!);
const tree = () => pane()?.querySelector<HTMLElement>('[role="tree"]') ?? null;
const treeRows = () => [...(tree()?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])].map((r) => r.getAttribute("aria-label"));
const groupLabels = () => [...(menu()?.querySelectorAll('[data-slot="dropdown-menu-label"]') ?? [])].map((l) => text(l));
const reasonOf = (label: string) => describedBy(menuItem(label)) || null;

/** Opens the commit menu of `oid` and selects `label`. */
async function commitItem(target: string, label: string) {
  await keyMenu(target);
  await click(menuItem(label));
}
/** Marks B, then opens the comparison of B (left) and C (right). Returns the pending `readCompareChanges` call. */
async function openTwoCommits(world: World = menuWorld()) {
  const double = await mountWorkbench(workbench, world);
  await commitItem(B, MARK);
  await commitItem(C, CMP_MARKED(B));
  return { double, call: double.pending("readCompareChanges")! };
}
/** Answers the comparison with `result`, then the first file read. */
async function showListing(double: { pending(operation: string): Call | undefined }, call: Call, result: ReturnType<typeof compared>) {
  await answer(call, succeeded(result));
  const file = double.pending("readCommitFile");
  if (file !== undefined && result.entries.length > 0) await answer(file, succeeded(fileResult(result.changesId, (file.args[1] as { fileId: number }).fileId)));
}

// ---- Commit menu (FR-030, FR-032; plan D6 "Menu"; mockup board M5) ----

describe("the Compare group of the commit menu (FR-030)", () => {
  test("the group sits before Copy commit ID, with the 026 Find in files… group between them, has the label Compare, and its items have no key", async () => {
    await mountWorkbench(workbench, menuWorld());
    await keyMenu(B);
    const all = groups();
    const at = all.findIndex((g) => g.includes(MARK));
    expect(all[at]).toEqual([MARK, CMP_MARKED_NONE, CMP_WORKTREE]);
    // Feature 026 spec FR-002: Find in files… has its own group, just before Copy commit ID.
    expect(all[at + 1]).toEqual(["Find in files…"]);
    expect(all[at + 2]).toEqual(["Copy commit ID"]);
    expect(groupLabels()).toContain(CMP_GROUP);
    for (const label of all[at]!) expect(menuItem(label).getAttribute("aria-keyshortcuts")).toBeNull();
  });

  test("with no mark, Compare with marked commit has no short ID and states CMP_NO_MARK; the other items are available", async () => {
    await mountWorkbench(workbench, menuWorld());
    await keyMenu(B);
    expect(menuItem(CMP_MARKED_NONE).getAttribute("aria-disabled")).toBe("true");
    expect(reasonOf(CMP_MARKED_NONE)).toBe(CMP_NO_MARK);
    expect(reasonOf(MARK)).toBeNull();
    expect(reasonOf(CMP_WORKTREE)).toBeNull();
  });

  test("Mark shows the row mark with its name and tooltip; the marked row offers Clear comparison mark and CMP_SELF; Clear removes the mark", async () => {
    await mountWorkbench(workbench, menuWorld());
    await commitItem(B, MARK);
    const badge = option(B).querySelector<HTMLElement>('[data-slot="compare-mark"]');
    expect(badge).not.toBeNull();
    expect(option(B).getAttribute("aria-label")).toContain(MARK_BADGE);
    expect(option(C).querySelector('[data-slot="compare-mark"]')).toBeNull();
    await keyMenu(B);
    expect(groups().find((g) => g.includes(UNMARK))).toEqual([UNMARK, CMP_MARKED(B), CMP_WORKTREE]);
    expect(reasonOf(CMP_MARKED(B))).toBe(CMP_SELF);
    await click(menuItem(UNMARK));
    expect(option(B).querySelector('[data-slot="compare-mark"]')).toBeNull();
    expect(option(B).getAttribute("aria-label")).not.toContain(MARK_BADGE);
  });

  test("a mark on another row moves the mark: one commit per repository view", async () => {
    await mountWorkbench(workbench, menuWorld());
    await commitItem(B, MARK);
    await commitItem(C, MARK);
    expect(option(B).querySelector('[data-slot="compare-mark"]')).toBeNull();
    expect(option(C).querySelector('[data-slot="compare-mark"]')).not.toBeNull();
  });

  test("the Working directory and Commit index rows offer no Compare item", async () => {
    await mountWorkbench(workbench, menuWorld());
    for (const item of ["0", "1"]) {
      const row = historyList().querySelector<HTMLElement>(`[role="option"][data-item="${item}"]`)!;
      expect([A, B, C]).not.toContain(row.dataset.rowId!);
      await rightClick(row);
      expect(menu()).toBeNull();
      await click(row);
      await act(async () => historyList().focus());
      await press(historyList(), "F10", { shiftKey: true });
      expect(menu()).toBeNull();
    }
  });

  test("a stash row shows no Compare group (control mutation of T029)", async () => {
    const W0 = "e0e0e0e0e0e0".padEnd(40, "5");
    const world = stashRowWorld(W0, menuWorld());
    await mountWorkbench(workbench, world);
    await keyMenu(W0);
    expect(groups().flat()).not.toContain(MARK);
    expect(groups().flat()).not.toContain(CMP_WORKTREE);
    expect(groupLabels()).not.toContain(CMP_GROUP);
  });
});

// ---- Two commits (FR-033, FR-034, FR-036, FR-037; mockup board M7) ----

describe("the comparison of two commits (FR-033, FR-034)", () => {
  test("Compare with marked commit reads the marked commit on the left and the row on the right, with the History view ID", async () => {
    const { double, call } = await openTwoCommits();
    expect(payloadOf(call)).toEqual({ viewId: expect.any(String), left: { kind: "commit", oid: B }, right: { kind: "commit", oid: C } });
    const views = double.calls.filter((c) => c.operation === "openHistory");
    expect(views.length).toBeGreaterThan(0);
    // The History view ID: `readCommitChanges` of the selected row names the same view.
    const commitRead = double.calls.findLast((c) => c.operation === "readCommitChanges");
    if (commitRead !== undefined) expect(payloadOf(call).viewId).toBe(payloadOf(commitRead).viewId);
  });

  test("while the read runs, the pane states CMP_READING with Cancel and shows no file", async () => {
    await openTwoCommits();
    expect(pane()).not.toBeNull();
    expect(heading()).toBe(CMP_PANE);
    expect(text(pane()!)).toContain(CMP_READING);
    expect(buttons("Cancel", pane()!)).toHaveLength(1);
    expect(tree()).toBeNull();
  });

  test("the header names both sides with short IDs and Git subjects, and offers Swap sides and Close comparison", async () => {
    const { double, call } = await openTwoCommits();
    await showListing(double, call, compared(SB, SC, ["src/a.txt", "src/b.txt"]));
    expect(heading()).toBe(CMP_HEADER(B, "Subject B", C, "Subject C"));
    expect(buttons(CMP_SWAP, pane()!)).toHaveLength(1);
    expect(buttons(CMP_CLOSE, pane()!)).toHaveLength(1);
    expect(text(pane()!)).not.toContain(CMP_UNTRACKED);
  });

  test("the list follows 005: tree order, status, and the first file shows its diff through readCommitFile of the comparison listing", async () => {
    const { double, call } = await openTwoCommits();
    const result = compared(SB, SC, ["src/b.txt", "src/a.txt"]);
    await answer(call, succeeded(result));
    const file = double.pending("readCommitFile")!;
    expect(file.args[1]).toEqual({ changesId: result.changesId, fileId: 1 });
    await answer(file, succeeded(fileResult(result.changesId, 1)));
    // The diff view loads lazily.
    for (const end = performance.now() + READ_DEADLINE_MS; pane()!.querySelector('[data-slot="patch-double"]') === null && performance.now() < end; ) await settle();
    expect(treeRows()).toEqual(["src, 2", "a.txt, modified", "b.txt, modified"]);
    const list = pane()!.querySelector<HTMLElement>('[data-slot="changed-files"]')!;
    expect(text(document.getElementById(list.getAttribute("aria-labelledby")!)!)).toBe(CHANGED_FILES(2));
    expect(text(pane()!.querySelector('[data-slot="patch-double"]')!)).toContain("+new");
  });

  test("the comparison is read-only: no hunk action, no line selection, no Blame, no 012 row marks; Copy path stays (FR-036)", async () => {
    const copied: string[] = [];
    Object.defineProperty(globalThis.navigator, "clipboard", { configurable: true, value: { writeText: (value: string) => (copied.push(value), Promise.resolve()) } });
    const { double, call } = await openTwoCommits();
    await showListing(double, call, compared(SB, SC, ["src/a.txt"]));
    const patch = pane()!.querySelector<HTMLElement>('[data-slot="patch-double"]')!;
    expect(patch.dataset.hunkAction).toBe("false");
    expect(patch.dataset.lines).toBe("false");
    expect(buttons("Blame", pane()!)).toHaveLength(0);
    expect(tree()!.getAttribute("aria-multiselectable")).toBeNull();
    await click(button("Copy path", pane()!));
    expect(copied).toEqual(["src/a.txt"]);
  });

  test("the row menu of a file holds Copy path only (mockup board M7)", async () => {
    const copied: string[] = [];
    Object.defineProperty(globalThis.navigator, "clipboard", { configurable: true, value: { writeText: (value: string) => (copied.push(value), Promise.resolve()) } });
    const { double, call } = await openTwoCommits();
    await showListing(double, call, compared(SB, SC, ["src/a.txt"]));
    const row = [...tree()!.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((r) => r.getAttribute("aria-label") === "a.txt, modified")!;
    await rightClick(row);
    expect(groups()).toEqual([["Copy path"]]);
    await click(menuItem("Copy path"));
    expect(copied).toEqual(["src/a.txt"]);
  });

  test("R, S, Shift+R, and Shift+S on a row and S and R in the diff start no review", async () => {
    const { double, call } = await openTwoCommits();
    await showListing(double, call, compared(SB, SC, ["src/a.txt"]));
    const row = tree()!.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')!;
    await act(async () => row.focus());
    for (const [key, shiftKey] of [["r", false], ["s", false], ["R", true], ["S", true]] as const) await press(row, key, { shiftKey });
    const body = pane()!.querySelector<HTMLElement>('[data-slot="diff-body"]')!;
    await act(async () => body.focus());
    for (const key of ["s", "r"]) await press(body, key);
    expect(double.count("reviewWorkbench")).toBe(0);
  });

  test("F3, Alt+F3, and Shift+Alt+F3 in the pane send nothing and keep the comparison (FR-036)", async () => {
    const { double, call } = await openTwoCommits();
    await showListing(double, call, compared(SB, SC, ["src/a.txt"]));
    const before = double.calls.length;
    const body = pane()!.querySelector<HTMLElement>('[data-slot="diff-body"]')!;
    await act(async () => body.focus());
    for (const init of [{}, { altKey: true }, { altKey: true, shiftKey: true }]) await press(body, "F3", init);
    expect(double.calls.slice(before).map((c) => c.operation)).toEqual([]);
    expect(pane()).not.toBeNull();
  });

  test("an active path filter of the History list filters no file of the comparison", async () => {
    const double = await mountWorkbench(workbench, menuWorld());
    await click(option(C));
    const read = double.pending("readCommitChanges")!;
    const { viewId, oid: commit } = payloadOf(read);
    const files = [{ fileId: 0, status: "modified", pathBytes: b64("src/a.txt"), kind: "file" }];
    await answer(read, succeeded({ changesId: fixtureId(0x1800), viewId, oid: commit, parents: [A], base: { kind: "parent", index: 0, oid: A }, files, completeness: { state: "complete" } }));
    const row = document.querySelector<HTMLElement>('[data-slot="changed-files"] [role="treeitem"][aria-label^="a.txt"]')!;
    await act(async () => row.focus());
    await press(row, "f");
    expect(payloadOf(double.calls.findLast((c) => c.operation === "searchHistory")!).paths).toEqual(["src/a.txt"]);
    expect(document.querySelector('[data-slot="path-chip"]')).not.toBeNull();
    await commitItem(B, MARK);
    await commitItem(C, CMP_MARKED(B));
    const call = double.pending("readCompareChanges")!;
    expect(payloadOf(call)).toEqual({ viewId: expect.any(String), left: { kind: "commit", oid: B }, right: { kind: "commit", oid: C } });
    await showListing(double, call, compared(SB, SC, ["src/a.txt", "src/b.txt"]));
    expect(document.querySelector('[data-slot="path-chip"]')).not.toBeNull();
    expect(treeRows().filter((r) => r!.includes(".txt"))).toEqual(["a.txt, modified", "b.txt, modified"]);
  });

  test("the pane has no File tree tab, and H, F, and T do nothing (FR-036a)", async () => {
    const { double, call } = await openTwoCommits();
    await showListing(double, call, compared(SB, SC, ["src/a.txt"]));
    expect([...pane()!.querySelectorAll('[role="tab"]')].map((t) => text(t))).not.toContain("File tree");
    const before = double.calls.length;
    const row = tree()!.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')!;
    await act(async () => row.focus());
    for (const key of ["h", "f", "t"]) await press(row, key);
    expect(double.calls.slice(before).map((c) => c.operation)).toEqual([]);
    expect(pane()).not.toBeNull();
  });

  test("Swap sides reads again with the sides swapped", async () => {
    const { double, call } = await openTwoCommits();
    await showListing(double, call, compared(SB, SC, ["src/a.txt"]));
    await click(button(CMP_SWAP, pane()!));
    const next = double.pending("readCompareChanges")!;
    expect(next).not.toBe(call);
    expect(payloadOf(next)).toMatchObject({ left: { kind: "commit", oid: C }, right: { kind: "commit", oid: B } });
    await showListing(double, next, compared(SC, SB, ["src/a.txt"]));
    expect(heading()).toBe(CMP_HEADER(C, "Subject C", B, "Subject B"));
  });

  test("Close comparison ends it, and the selected commit reads its own changes again", async () => {
    const { double, call } = await openTwoCommits();
    await showListing(double, call, compared(SB, SC, ["src/a.txt"]));
    const reads = double.count("readCommitChanges");
    await click(button(CMP_CLOSE, pane()!));
    expect(pane()).toBeNull();
    expect(text(document.body)).toContain("Selected commit");
    expect(double.count("readCommitChanges")).toBeGreaterThan(reads);
  });

  test("selecting a History row ends the comparison, also the row that is already selected", async () => {
    const { double, call } = await openTwoCommits();
    await showListing(double, call, compared(SB, SC, ["src/a.txt"]));
    await selectRow(A);
    expect(pane()).toBeNull();
    await commitItem(A, CMP_MARKED(B));
    expect(pane()).not.toBeNull();
    // The commit menu selected A, so A is the selected row.
    await selectRow(A);
    expect(pane()).toBeNull();
  });

  test("Refresh reads the comparison again", async () => {
    const { double, call } = await openTwoCommits();
    await showListing(double, call, compared(SB, SC, ["src/a.txt"]));
    const before = compareCalls(double).length;
    await press(document.body, "F5");
    await settle();
    expect(compareCalls(double).length).toBeGreaterThan(before);
    expect(payloadOf(compareCalls(double).at(-1)!)).toMatchObject({ left: { kind: "commit", oid: B }, right: { kind: "commit", oid: C } });
  });

  test("the newest read wins: a Swap during a read shows only the newer result", async () => {
    const { double, call } = await openTwoCommits();
    await showListing(double, call, compared(SB, SC, ["src/a.txt"]));
    await click(button(CMP_SWAP, pane()!));
    const swapped = double.pending("readCompareChanges")!;
    await click(button(CMP_SWAP, pane()!));
    const back = double.pending("readCompareChanges")!;
    expect(back).not.toBe(swapped);
    await answer(swapped, succeeded(compared(SC, SB, ["stale.txt"])));
    expect(text(pane()!)).not.toContain("stale.txt");
    await showListing(double, back, compared(SB, SC, ["fresh.txt"]));
    expect(treeRows()).toEqual(["fresh.txt, modified"]);
  });
});

// ---- States (FR-035, FR-037, FR-038; contract Δ5; mockup board M7) ----

describe("the comparison states (FR-035, FR-037, FR-038)", () => {
  test("same commit: CMP_SAME and no file list", async () => {
    const { double, call } = await openTwoCommits();
    await showListing(double, call, compared(SB, SB, []));
    expect(text(pane()!)).toContain(CMP_SAME);
    expect(tree()).toBeNull();
    expect(text(pane()!)).not.toContain(CMP_EMPTY);
  });

  test("no changed file: CMP_EMPTY", async () => {
    const { double, call } = await openTwoCommits();
    await showListing(double, call, compared(SB, SC, []));
    expect(text(pane()!)).toContain(CMP_EMPTY);
    expect(tree()).toBeNull();
  });

  test("a list at its bound: CMP_LIMIT with the shown count, and the shown files", async () => {
    const { double, call } = await openTwoCommits();
    const result = compared(SB, SC, ["a.txt", "b.txt"], { completeness: { state: "limited", code: "OUTPUT_LIMIT", reason: "STATUS_LISTING_RECORDS", shown: 2 } });
    await answer(call, { ...succeeded(result), state: "limited", code: "OUTPUT_LIMIT" });
    expect(text(pane()!)).toContain(CMP_LIMIT("2"));
    expect(treeRows()).toEqual(["a.txt, modified", "b.txt, modified"]);
  });

  test("Cancel stops the read through its operation ID and states CMP_CANCELED", async () => {
    const { double, call } = await openTwoCommits();
    const operationId = fixtureId(0x16a1);
    await act(async () => (call.args[2] as (e: unknown) => void)({ requestId: fixtureId(0x16a0), operationId, state: "accepted", counters: {} }));
    await click(button("Cancel", pane()!));
    expect(double.calls.filter((c) => c.operation === "cancel").map((c) => c.args[0])).toEqual([{ operationId }]);
    await answer(call, { requestId: fixtureId(0x16a0), operationId, state: "canceled" });
    expect(text(pane()!)).toContain(CMP_CANCELED);
    expect(text(pane()!)).not.toContain(CMP_READING);
  });

  test("a missing object shows the service remedy (FR-038)", async () => {
    const { call } = await openTwoCommits();
    await answer(call, failed("OBJECT_MISSING", { remedy: { text: REMEDY } }));
    expect(text(pane()!)).toContain(REMEDY);
    expect(tree()).toBeNull();
  });

  test("a read failure shows the 005 failure form with its code", async () => {
    const { call } = await openTwoCommits();
    await answer(call, failed("GIT_FAILED"));
    expect(text(pane()!)).toContain(READ_FAILED);
    expect(heading()).toBe(CMP_PANE);
  });

  test("a cut Git output shows CMP_OUTPUT_LIMIT and no code", async () => {
    const { call } = await openTwoCommits();
    await answer(call, failed("OUTPUT_LIMIT"));
    expect(text(pane()!)).toContain(CMP_OUTPUT_LIMIT);
    expect(text(pane()!)).not.toContain("OUTPUT_LIMIT.");
  });

  test("a request defect keeps the 005 failure form with INVALID_REQUEST", async () => {
    const { call } = await openTwoCommits();
    await answer(call, failed("INVALID_REQUEST"));
    expect(text(pane()!)).toContain(INVALID_FAILED);
  });

  test("a read that needs trust shows the trust text and Trust…", async () => {
    const { call } = await openTwoCommits();
    await answer(call, failed("TRUST_REQUIRED"));
    expect(buttons("Trust…", pane()!)).toHaveLength(1);
    expect(tree()).toBeNull();
  });
});

describe("the working-tree comparison (FR-035, contract Δ5)", () => {
  async function openWorkingTree(world: World = menuWorld()) {
    const double = await mountWorkbench(workbench, world);
    await commitItem(B, CMP_WORKTREE);
    return { double, call: double.pending("readCompareChanges")! };
  }

  test("it reads the row against the working tree; the header uses CMP_HEADER_WT and states CMP_UNTRACKED; no Swap sides", async () => {
    const { double, call } = await openWorkingTree();
    expect(payloadOf(call)).toMatchObject({ left: { kind: "commit", oid: B }, right: { kind: "working-tree" } });
    await showListing(double, call, compared(SB, { workingTree: true }, ["src/a.txt"]));
    expect(heading()).toBe(CMP_HEADER_WT(B, "Subject B"));
    expect(text(pane()!)).toContain(CMP_UNTRACKED);
    expect(buttons(CMP_SWAP, pane()!)).toHaveLength(0);
    expect(buttons(CMP_CLOSE, pane()!)).toHaveLength(1);
  });

  test("a path that the service listed without a content check is an ordinary row (contract Δ3 batch split; G5 C2-diff: no mark)", async () => {
    const { double, call } = await openWorkingTree();
    await showListing(double, call, compared(SB, { workingTree: true }, ["fifo"]));
    expect(treeRows()).toEqual(["fifo, modified"]);
    const row = tree()!.querySelector('[role="treeitem"]')!;
    expect([...row.querySelectorAll("[data-slot]")].map((e) => e.getAttribute("data-slot"))).toEqual(["row-icon", "status-letter"]);
  });

  test("a clean working tree states CMP_UNTRACKED and CMP_EMPTY", async () => {
    const { double, call } = await openWorkingTree();
    await showListing(double, call, compared(SB, { workingTree: true }, []));
    expect(text(pane()!)).toContain(CMP_UNTRACKED);
    expect(text(pane()!)).toContain(CMP_EMPTY);
  });

  test("unmerged entries: CONFLICTED with the count gives the 004 conflicted text and no list", async () => {
    const { call } = await openWorkingTree();
    await answer(call, failed("CONFLICTED", { unmerged: 2 }));
    expect(text(pane()!)).toContain(CONFLICTED_2);
    expect(tree()).toBeNull();
  });

  test("a status change reads the comparison again; the History view stays", async () => {
    const { double, call } = await openWorkingTree();
    await showListing(double, call, compared(SB, { workingTree: true }, ["src/a.txt"]));
    const views = double.count("openHistory");
    const before = compareCalls(double).length;
    const reads = double.count("readWorkspace");
    // A focus return sends a status read. Each snapshot of the double has a new `snapshotId`.
    await act(async () => void window.dispatchEvent(new Event("blur")));
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await settle();
    await settle();
    expect(double.count("readWorkspace")).toBeGreaterThan(reads);
    expect(compareCalls(double).length).toBeGreaterThan(before);
    expect(double.count("openHistory")).toBe(views);
  });

  // T041: a status re-read keeps the listing and the selected path.
  const selectedRow = () => tree()?.querySelector('[role="treeitem"][aria-selected="true"]')?.getAttribute("aria-label") ?? null;
  async function statusChange() {
    await act(async () => void window.dispatchEvent(new Event("blur")));
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await settle();
    await settle();
  }
  const rowNamed = (label: string) => [...tree()!.querySelectorAll('[role="treeitem"]')].find((r) => r.getAttribute("aria-label") === label)!;
  /** Selects the fifth file, then sends `changes` status changes. Returns the list node from before the first change. */
  async function fifthSelected(changes = 1) {
    const opened = await openWorkingTree();
    await showListing(opened.double, opened.call, compared(SB, { workingTree: true }, ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt"]));
    await click(rowNamed("e.txt, modified"));
    const file = opened.double.pending("readCommitFile");
    if (file !== undefined) await answer(file, succeeded(fileResult(payloadOf(file).changesId as string, 4)));
    expect(selectedRow()).toBe("e.txt, modified");
    const list = tree();
    expect(list).not.toBeNull();
    for (let i = 0; i < changes; i++) {
      const before = compareCalls(opened.double).length;
      await statusChange();
      expect(compareCalls(opened.double).length).toBeGreaterThan(before);
    }
    return { double: opened.double, list };
  }
  const SHIFTED = ["0.txt", "a.txt", "b.txt", "c.txt", "d.txt", "e.txt"];

  test("a status change keeps the list and the selected file while it reads, then selects the same path bytes in the new listing (T041)", async () => {
    const { double, list } = await fifthSelected();
    expect(tree() === list).toBe(true);
    expect(selectedRow()).toBe("e.txt, modified");
    const result = compared(SB, { workingTree: true }, SHIFTED);
    await answer(double.pending("readCompareChanges"), succeeded(result));
    expect(payloadOf(double.pending("readCommitFile")!)).toEqual({ changesId: result.changesId, fileId: 5 });
    expect(tree() === list).toBe(true);
    expect(selectedRow()).toBe("e.txt, modified");
  });

  test("during the re-read, CMP_READING with Cancel shows above the kept list; Cancel ends in CMP_CANCELED with the focus on Close comparison (T041)", async () => {
    const { double, list } = await fifthSelected();
    expect(tree() === list).toBe(true);
    const status = pane()!.querySelector('[role="status"]');
    expect(text(status!)).toContain(CMP_READING);
    const call = double.pending("readCompareChanges")!;
    const operationId = fixtureId(0x16a5);
    await act(async () => (call.args[2] as (e: unknown) => void)({ requestId: fixtureId(0x16a4), operationId, state: "accepted", counters: {} }));
    const cancel = button("Cancel", status!);
    await act(async () => cancel.focus());
    await click(cancel);
    expect(double.calls.filter((c) => c.operation === "cancel").map((c) => c.args[0])).toContainEqual({ operationId });
    await answer(call, { requestId: fixtureId(0x16a4), operationId, state: "canceled" });
    expect(text(pane()!)).toContain(CMP_CANCELED);
    expect(text(pane()!)).not.toContain(CMP_READING);
    expect(tree()).toBeNull();
    expect(document.activeElement === button(CMP_CLOSE, pane()!)).toBe(true);
  });

  test("a second status change during the re-read keeps the list and the selected file (T041)", async () => {
    const { double, list } = await fifthSelected(2);
    expect(tree() === list).toBe(true);
    expect(selectedRow()).toBe("e.txt, modified");
    const result = compared(SB, { workingTree: true }, SHIFTED);
    await answer(double.pending("readCompareChanges"), succeeded(result));
    expect(payloadOf(double.pending("readCommitFile")!)).toEqual({ changesId: result.changesId, fileId: 5 });
    expect(tree() === list).toBe(true);
  });

  test("a file selected during the re-read is the selected file of the new listing (T041)", async () => {
    const { double } = await fifthSelected();
    await click(rowNamed("b.txt, modified"));
    const result = compared(SB, { workingTree: true }, SHIFTED);
    await answer(double.pending("readCompareChanges"), succeeded(result));
    expect(payloadOf(double.pending("readCommitFile")!)).toEqual({ changesId: result.changesId, fileId: 2 });
    expect(selectedRow()).toBe("b.txt, modified");
  });

  test("a status change selects the first file in tree order when the selected path is gone (T041)", async () => {
    const { double } = await fifthSelected();
    const result = compared(SB, { workingTree: true }, ["c.txt", "b.txt"]);
    await answer(double.pending("readCompareChanges"), succeeded(result));
    expect(payloadOf(double.pending("readCommitFile")!)).toEqual({ changesId: result.changesId, fileId: 1 });
    expect(selectedRow()).toBe("b.txt, modified");
    // The diff of the gone file does not stay under the name of another file.
    expect(shownDiff()).toBeNull();
    expect(text(pane()!)).toContain(READING_DIFF);
  });

  const READING_DIFF = "Arbareto reads the diff.";
  const shownDiff = () => pane()!.querySelector('[data-slot="patch-double"]');
  /** A mark on the diff node. A remount loses it, and with it the scroll position. */
  const sameDiff = (node: Element | null) => node !== null && shownDiff() === node;
  /** The live region of the diff header. */
  const readingLine = () => pane()!.querySelector('[data-slot="diff-header"] [role="status"]');

  test("a status change keeps the diff node from the listing read to the file read, and a new patch replaces its text in place (T041)", async () => {
    const { double } = await fifthSelected();
    const node = shownDiff();
    expect(sameDiff(node)).toBe(true);
    // The live region is there, and empty, before its text comes.
    const line = readingLine();
    expect(line?.textContent).toBe("");
    const result = compared(SB, { workingTree: true }, SHIFTED);
    await answer(double.pending("readCompareChanges"), succeeded(result));
    expect(sameDiff(node)).toBe(true);
    // The line marks the old diff as old. It is in the header, so the diff does not move.
    expect(readingLine() === line).toBe(true);
    expect(text(line!)).toBe(READING_DIFF);
    expect(text(pane()!).split(READING_DIFF)).toHaveLength(2);
    const announced = line!.firstChild;
    // A second status change drops the file read. The shown diff still stays.
    await statusChange();
    expect(sameDiff(node)).toBe(true);
    const next = compared(SB, { workingTree: true }, SHIFTED);
    await answer(double.pending("readCompareChanges"), succeeded(next));
    expect(sameDiff(node)).toBe(true);
    const file = double.pending("readCommitFile")!;
    expect(payloadOf(file)).toEqual({ changesId: next.changesId, fileId: 5 });
    // The same text node means one announcement for both status changes.
    expect(readingLine() === line && line!.firstChild === announced).toBe(true);
    await answer(file, succeeded({ ...fileResult(next.changesId, 5), patch: b64(PATCH.replace("+new", "+newer")) }));
    expect(sameDiff(node)).toBe(true);
    expect(node!.textContent).toContain("+newer");
    expect(readingLine() === line).toBe(true);
    expect(line!.textContent).toBe("");
  });

  test("a failed file read after a status change replaces the kept diff with the failure (T041)", async () => {
    const { double } = await fifthSelected();
    const result = compared(SB, { workingTree: true }, SHIFTED);
    await answer(double.pending("readCompareChanges"), succeeded(result));
    await answer(double.pending("readCommitFile"), failed("GIT_FAILED"));
    expect(shownDiff()).toBeNull();
    expect(text(pane()!)).toContain("Arbareto cannot read the diff: GIT_FAILED.");
    expect(text(pane()!)).not.toContain(READING_DIFF);
  });

  test("a pick of another file after a status change shows no diff of the earlier file (T041)", async () => {
    const { double } = await fifthSelected();
    await answer(double.pending("readCompareChanges"), succeeded(compared(SB, { workingTree: true }, SHIFTED)));
    await click(rowNamed("b.txt, modified"));
    expect(shownDiff()).toBeNull();
    expect(text(pane()!)).toContain(READING_DIFF);
  });
});

// ---- Branch menu (FR-031; mockup board M6) ----

type Entry = Record<string, unknown>;
const local = (name: string, fields: Entry = {}): Entry => ({ ref: `refs/heads/${name}`, kind: "local", name, invalidUtf8: false, oid: oid(4), upstream: null, tracking: null, heldBy: null, current: false, localName: null, upstreamPresent: null, ...fields });
const remote = (name: string, fields: Entry = {}): Entry => ({ ref: `refs/remotes/${name}`, kind: "remote", name, invalidUtf8: false, oid: oid(9), upstream: null, tracking: null, heldBy: null, current: false, localName: null, upstreamPresent: null, ...fields });

function branchWorld(fields: Partial<World> = {}, current = true): World {
  const world = createWorld({
    branches: [
      { name: "feature", objectId: oid(4), upstream: null, upstreamObjectId: null, track: { state: "none" }, current: false },
      { name: "main", objectId: oid(1), upstream: null, upstreamObjectId: null, track: { state: "none" }, current },
    ],
    remotes: [{ name: "origin/feature", objectId: oid(2) }],
    ...fields,
  });
  world.answers.readBranches = () => succeeded({ entries: [local("feature"), local("main", { oid: oid(1), current }), remote("origin/feature", { localName: "feature", oid: oid(2) })] });
  return world;
}
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
async function sidebarRow(name: string): Promise<HTMLElement> {
  const toggle = document.querySelector<HTMLElement>('button[aria-label="Show references"]');
  if (toggle !== null && toggle.getAttribute("aria-expanded") !== "true") await click(toggle);
  await type(document.querySelector<HTMLInputElement>('input[aria-label="Filter references"]')!, name);
  const found = [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].filter((e) => (e.getAttribute("aria-label") ?? "").startsWith(`${name},`));
  if (found.length !== 1) throw new Error(`expected one sidebar row "${name}", found ${found.length}`);
  return found[0]!;
}
async function branchMenu(name: string) {
  await act(async () => void (await sidebarRow(name)).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  await settle();
}
const branchGroups = () => [...document.querySelectorAll('[data-slot="dropdown-menu-content"] [data-slot="dropdown-menu-group"]')].map((g) => [...g.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(itemLabel));

describe("the branch menu item (FR-031)", () => {
  test("a local branch: the item follows Add worktree for this branch and comes before Rename, with no key", async () => {
    await mountWorkbench(workbench, branchWorld());
    await branchMenu("feature");
    // Feature 017 plan D1: G30 follows Rename…, and G20 follows Delete….
    expect(branchGroups()[1]).toEqual(["Create branch here…", "Add worktree for this branch…", CMP_BRANCH("main"), "Rename…", "Set upstream…", "Delete…", "Delete branches merged into feature…"]);
    expect(menuItem(CMP_BRANCH("main")).getAttribute("aria-keyshortcuts")).toBeNull();
    expect(reasonOf(CMP_BRANCH("main"))).toBeNull();
  });

  test("a remote-tracking branch: the item comes before Delete remote branch", async () => {
    await mountWorkbench(workbench, branchWorld());
    await branchMenu("origin/feature");
    // Feature 017 plan D1: G20 follows X1.
    expect(branchGroups()[1]).toEqual(["Create branch here…", "Add worktree for this branch…", CMP_BRANCH("main"), "Delete remote branch…", "Delete branches merged into origin/feature…"]);
  });

  test("the current branch: unavailable with CMP_BRANCH_CURRENT", async () => {
    await mountWorkbench(workbench, branchWorld());
    await branchMenu("main");
    expect(menuItem(CMP_BRANCH("main")).getAttribute("aria-disabled")).toBe("true");
    expect(reasonOf(CMP_BRANCH("main"))).toBe(CMP_BRANCH_CURRENT);
  });

  test("a detached HEAD: the item reads Compare with HEAD", async () => {
    await mountWorkbench(workbench, branchWorld({ head: { state: "detached", oid: oid(1) } }, false));
    await branchMenu("feature");
    expect(reasonOf(CMP_HEAD)).toBeNull();
  });

  test("an unborn HEAD: unavailable with CMP_BRANCH_UNBORN", async () => {
    await mountWorkbench(workbench, branchWorld({ head: { state: "unborn", target: "refs/heads/main" }, oids: [] }, false));
    await branchMenu("feature");
    expect(reasonOf(CMP_BRANCH("main"))).toBe(CMP_BRANCH_UNBORN);
  });

  test("the comparison wins over an older branch click that still reads", async () => {
    const world = branchWorld({ oids: [1, 2, 3, 4].map(oid) });
    await mountWorkbench(workbench, world);
    let release = () => {};
    world.answers.readHistoryRows = (args) => {
      const rows = history(world, "readHistoryRows", args);
      return "oid" in (args[1] as { at: object }).at ? new Promise((resolve) => (release = () => resolve(rows))) : rows;
    };
    await click(await sidebarRow("feature"));
    delete world.answers.readHistoryRows;
    await branchMenu("feature");
    await click(menuItem(CMP_BRANCH("main")));
    expect(pane()).not.toBeNull();
    await act(async () => release());
    for (let i = 0; i < 3; i++) await settle();
    expect(pane()).not.toBeNull();
  });

  test("the item opens the comparison of HEAD and the branch ref with no History row selected; no Swap sides; Refresh sends the ref again", async () => {
    const double = await mountWorkbench(workbench, branchWorld());
    expect(document.querySelector('[data-history-list] [role="option"][aria-selected="true"]')).toBeNull();
    await branchMenu("feature");
    await click(menuItem(CMP_BRANCH("main")));
    const call = double.pending("readCompareChanges")!;
    expect(payloadOf(call)).toMatchObject({ left: { kind: "head" }, right: { kind: "branch", ref: "refs/heads/feature" } });
    expect(pane()).not.toBeNull();
    await showListing(double, call, compared({ oid: oid(1), subject: "Head subject" }, { oid: oid(4), subject: "Feature subject" }, ["a.txt"]));
    expect(heading()).toBe(CMP_HEADER(oid(1), "Head subject", oid(4), "Feature subject"));
    expect(buttons(CMP_SWAP, pane()!)).toHaveLength(0);
    await press(document.body, "F5");
    await settle();
    const again = compareCalls(double).at(-1)!;
    expect(payloadOf(again)).toMatchObject({ left: { kind: "head" }, right: { kind: "branch", ref: "refs/heads/feature" } });
    // Spec Edge Cases: the branch tip moved from commit 4 to commit 5 between the two reads.
    await showListing(double, again, compared({ oid: oid(1), subject: "Head subject" }, { oid: oid(5), subject: "Moved subject" }, ["a.txt"]));
    expect(heading()).toBe(CMP_HEADER(oid(1), "Head subject", oid(5), "Moved subject"));
  });
});

// Plan.md D9 CMP_GONE and contract Δ3 (2026-12-12): only `branch-missing` of a branch side names the branch.
describe("a branch side that no longer exists (CMP_GONE)", () => {
  async function openBranch(name: string) {
    const double = await mountWorkbench(workbench, branchWorld());
    await branchMenu(name);
    await click(menuItem(CMP_BRANCH("main")));
    return double.pending("readCompareChanges")!;
  }

  test("branch-missing of the branch side shows CMP_GONE with the short branch name, and Close comparison stays", async () => {
    await answer(await openBranch("feature"), failed("UNKNOWN_TARGET", { side: "right", cause: "branch-missing" }));
    expect(text(pane()!)).toContain(CMP_GONE("feature"));
    expect(text(pane()!)).not.toContain(UNKNOWN_FAILED);
    expect(heading()).toBe(CMP_PANE);
    expect(buttons(CMP_CLOSE, pane()!)).toHaveLength(1);
  });

  test("a remote-tracking branch keeps its remote in the name", async () => {
    await answer(await openBranch("origin/feature"), failed("UNKNOWN_TARGET", { side: "right", cause: "branch-missing" }));
    expect(text(pane()!)).toContain(CMP_GONE("origin/feature"));
  });

  test("another cause of the branch side keeps the 005 code form", async () => {
    await answer(await openBranch("feature"), failed("UNKNOWN_TARGET", { side: "right", cause: "commit-missing" }));
    expect(text(pane()!)).toContain(UNKNOWN_FAILED);
    expect(text(pane()!)).not.toContain("no longer exists here");
  });

  test("branch-missing on a side that names no branch keeps the 005 code form", async () => {
    await answer(await openBranch("feature"), failed("UNKNOWN_TARGET", { side: "left", cause: "branch-missing" }));
    expect(text(pane()!)).toContain(UNKNOWN_FAILED);
  });

  test("UNKNOWN_TARGET without a side keeps the 005 code form", async () => {
    const { call } = await openTwoCommits();
    await answer(call, failed("UNKNOWN_TARGET"));
    expect(text(pane()!)).toContain(UNKNOWN_FAILED);
  });
});

// ---- T027 cases added after WP5 review: badge tooltip, focus, submodule sides, constrained profile ----

describe("the row mark tooltip and the focus rules (FR-032, FR-033)", () => {
  test("the row mark shows the tooltip MARK_BADGE", async () => {
    await mountWorkbench(workbench, menuWorld());
    await commitItem(B, MARK);
    const badge = option(B).querySelector<HTMLElement>('[data-slot="compare-mark"]')!;
    expect(await hoverTooltip(badge)).toEqual([MARK_BADGE]);
  });

  test("Close comparison moves the focus to the History list, not to the page", async () => {
    const { double, call } = await openTwoCommits();
    await showListing(double, call, compared(SB, SC, ["src/a.txt"]));
    const close = button(CMP_CLOSE, pane()!);
    await act(async () => close.focus());
    await click(close);
    expect(pane()).toBeNull();
    expect(document.activeElement).toBe(document.querySelector("[data-history-list]"));
    expectChromiumFocus(document.activeElement);
  });

  test("Cancel moves the focus to Close comparison, which stays after the read stops", async () => {
    const { call } = await openTwoCommits();
    const operationId = fixtureId(0x16a3);
    await act(async () => (call.args[2] as (e: unknown) => void)({ requestId: fixtureId(0x16a2), operationId, state: "accepted", counters: {} }));
    const cancel = button("Cancel", pane()!);
    await act(async () => cancel.focus());
    await click(cancel);
    await answer(call, { requestId: fixtureId(0x16a2), operationId, state: "canceled" });
    expect(text(pane()!)).toContain(CMP_CANCELED);
    expect(document.activeElement).toBe(button(CMP_CLOSE, pane()!));
    expectChromiumFocus(document.activeElement);
  });
});

describe("a submodule row of a comparison (research.md R7 C2 rule 5; decision 2026-12-11: Open submodule stays)", () => {
  const OLD = "a".repeat(40);
  const NEW = "b".repeat(40);
  const gitlink = (path: string) => ({ fileId: 0, status: "modified", pathBytes: b64(path), kind: "submodule" });
  const change = (path: string) => ({ pathBytes: b64(path), path, kind: "submodule", old: OLD, new: NEW, state: { state: "commits", added: 0, removed: 0, addedCommits: [], removedCommits: [] }, limited: false });
  const sourceOf = (double: { calls: Call[] }) => (double.calls.findLast((c) => c.operation === "readSubmoduleChange")!.args[1] as { source: unknown }).source;
  const subWorld = () => {
    const world = menuWorld();
    world.answers.readSubmoduleChange = () => succeeded(change("lib"));
    return world;
  };

  test("two commits: readSubmoduleChange names the right commit of the comparison listing; the preview offers Open submodule", async () => {
    const { double, call } = await openTwoCommits(subWorld());
    const listing = compared(SB, SC, [], { entries: [gitlink("lib")] });
    await showListing(double, call, listing);
    await settle();
    expect(sourceOf(double)).toMatchObject({ kind: "commit", viewId: payloadOf(call).viewId, oid: C, parent: 0, record: 0 });
    expect(buttons("Open submodule", pane()!)).toHaveLength(1);
  });

  test("the working tree: readSubmoduleChange names the left commit", async () => {
    const double = await mountWorkbench(workbench, subWorld());
    await commitItem(B, CMP_WORKTREE);
    const call = double.pending("readCompareChanges")!;
    await showListing(double, call, compared(SB, { workingTree: true }, [], { entries: [gitlink("lib")] }));
    await settle();
    expect(sourceOf(double)).toMatchObject({ kind: "commit", oid: B, parent: 0, record: 0 });
  });
});

describe("the constrained window profile (FR-036a)", () => {
  const happy = (window as unknown as { happyDOM: { setInnerWidth(n: number): void; setInnerHeight(n: number): void } }).happyDOM;
  let size = { width: 0, height: 0 };
  beforeEach(() => {
    size = { width: window.innerWidth, height: window.innerHeight };
    // Below NARROW_WIDTH (layout/profiles.ts), so `chooseProfile` gives "constrained".
    happy.setInnerWidth(900);
    happy.setInnerHeight(700);
  });
  afterEach(() => {
    happy.setInnerWidth(size.width);
    happy.setInnerHeight(size.height);
  });

  test("the comparison shows in one Changes tab with the file list and the diff; there is no File tree or Commit tab", async () => {
    const { double, call } = await openTwoCommits();
    await showListing(double, call, compared(SB, SC, ["src/a.txt"]));
    const tabs = [...pane()!.querySelectorAll('[role="tab"]')].map((t) => text(t));
    expect(tabs).toEqual(["Changes"]);
    expect(treeRows()).toEqual(["src, 1", "a.txt, modified"]);
    expect(pane()!.querySelector('[data-slot="patch-double"]')).not.toBeNull();
  });
});

describe("the comparison and the 026 working file share the details pane", () => {
  test("a comparison closes the shown working file, and a working-file match closes the comparison", async () => {
    const double = await mountWorkbench(workbench, menuWorld());
    await selectRow("working-directory");
    await press(document.querySelector<HTMLElement>("[data-history-list]")!, "F", { key: "F", ctrlKey: true, shiftKey: true });
    await answer(double.pending("searchFiles"), succeeded({ installationId: fixtureId(0x77), fixed: "pass", regex: "pass" }));
    const field = document.querySelector<HTMLInputElement>('[data-slot="search-view"] input[aria-label="Text to find"]')!;
    await type(field, "login(");
    await press(field, "Enter");
    const call = double.pending("searchFiles")!;
    const scope = (call.args[1] as { scope: object }).scope;
    expect(scope).toEqual({ kind: "workingTree" });
    const found = [{ pathBytes: b64("a.ts"), pathText: "a.ts", matches: [{ line: 1, column: 1, lineBytes: b64("login(a)"), shortened: false }] }];
    await answer(call, succeeded({ searchId: fixtureId(0x5001), scope, groups: found, matchCount: 1, fileCount: 1, state: { kind: "complete" }, stderrText: null }));
    const working = () => document.querySelector('[data-slot="working-file"]');
    await press(field, "F3");
    expect(working()).not.toBeNull();
    await commitItem(B, CMP_WORKTREE);
    expect(pane()).not.toBeNull();
    expect(working()).toBeNull();
    await press(field, "F3");
    expect(working()).not.toBeNull();
    expect(pane()).toBeNull();
    // The working file ended the comparison, so Back to History shows no comparison again.
    await click(document.querySelector<HTMLElement>('[data-slot="search-view"] button[aria-label="Back to History"]')!);
    expect(working()).toBeNull();
    expect(pane()).toBeNull();
  });
});
