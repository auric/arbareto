// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T029: the Merged branches panel of `src/frontend/branches/MergedBranchesPanel.tsx` (spec FR-030 to FR-039; plan.md D5, D12 G31 to G36, G31a, G31b, G33a to G33e, G34a, G34b, G35a; board B3).

import { afterEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { ProgressEvent, ReviewWorkbenchResult, RunWorkbenchResult } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { contractChecked, fixtureId } from "./bridge-contract";
import type { MergedBranchesPanelProps } from "../../src/frontend/branches/MergedBranchesPanel";
import type { StatusOperation } from "../../src/frontend/status/OperationStatus";
import { answer, button, buttons, click, oid, settle, text, type Call } from "./sync-fake";

printOrigin("../../src/frontend/branches/MergedBranchesPanel.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { MergedBranchesPanel, deleteProgress } = await import("../../src/frontend/branches/MergedBranchesPanel");

// plan.md D12 texts, written out so that a changed text turns the test red.
const G31 = "Branches merged into main";
const G31b = "Reading merged branches…";
const G32 = "Default branch of origin. Not checked.";
const G33a = "Check at least one branch.";
const G33b = "No branch is merged into main.";
const G33c = "More than 1,000 branches are merged. Delete some in Git first.";
const G33e = "The remote branches stay.";
const G33d = "Delete branches";
const OPEN = "Delete… (Ctrl+Enter)";
const WORKTREE = "The worktree sample-wt holds this branch. Open that worktree, or remove it first.";

const TARGET = { repositoryId: fixtureId(1), repositoryGeneration: 1 };
const TOKEN = fixtureId(10);
const MAIN = { ref: "refs/heads/main", name: "main" };
type Row = { ref: string; oid: string; available: boolean; reason: string | null; worktree: string | null; checked: boolean; defaultOf: string | null };
const row = (name: string, n: number, fields: Partial<Row> = {}): Row => ({ ref: `refs/heads/${name}`, oid: oid(n), available: true, reason: null, worktree: null, checked: true, defaultOf: null, ...fields });
const ROWS = [
  row("feature/login-form", 2),
  row("fix/typo-readme", 3),
  row("chore/deps", 4),
  row("feature/search", 5),
  row("stable", 6, { checked: false, defaultOf: "origin" }),
  row("feature/wt-demo", 7, { available: false, checked: false, reason: "other-worktree", worktree: "sample-wt" }),
];
const CHECKED = ROWS.slice(0, 4).map((r) => r.ref);

function reviewed(rows: Row[], fields: { targetOid?: string; token?: boolean } = {}) {
  const result = ReviewWorkbenchResult.parse({ action: "delete-merged-branches", plan: { target: MAIN.ref, targetOid: fields.targetOid ?? oid(1), rows }, ...(fields.token ? { workbenchToken: TOKEN } : {}) });
  return { requestId: fixtureId(20), operationId: fixtureId(21), state: "succeeded", repositoryGeneration: 1, result };
}
function refused(code: string, result?: Record<string, unknown>) {
  return { requestId: fixtureId(20), state: code === "WORKBENCH_UNAVAILABLE" ? "failed" : "rejected", code, ...(result === undefined ? {} : { result }) };
}
function ran(state: string, deleted: string[], failed: { ref: string; reason: "moved" | "step-failed" } | null, untouched: string[]) {
  const result = RunWorkbenchResult.parse({ action: "delete-merged-branches", deleted, failed, untouched });
  const code = state === "failed-with-effects" ? "FAILED_WITH_EFFECTS" : state === "canceled" ? "CANCELED" : undefined;
  return { requestId: fixtureId(22), operationId: fixtureId(23), state, ...(code === undefined ? {} : { code }), repositoryGeneration: 1, result };
}
const progress = (phase: string, counters: Record<string, number>) => ProgressEvent.parse({ requestId: fixtureId(22), operationId: fixtureId(23), state: "running", phase, counters });

function createDouble() {
  const calls: Call[] = [];
  const make =
    (operation: string) =>
    (...args: unknown[]) =>
      new Promise((resolve) => {
        const call: Call = { operation, args, done: false, resolve: (r) => void ((call.done = true), resolve(r)) };
        calls.push(call);
      });
  const bridge = contractChecked({ reviewWorkbench: make("reviewWorkbench"), runWorkbench: make("runWorkbench") }) as unknown as MergedBranchesPanelProps["bridge"];
  const of = (operation: string) => calls.filter((c) => c.operation === operation);
  return { bridge, of, pending: (operation: string) => of(operation).find((c) => !c.done) };
}
type Double = ReturnType<typeof createDouble>;
const payloads = (d: Double) => d.of("reviewWorkbench").map((c) => c.args[1]);

const roots: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of roots.splice(0)) await unmount();
});
async function mount(askTrust?: MergedBranchesPanelProps["askTrust"]) {
  const double = createDouble();
  const ops: StatusOperation[] = [];
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <MergedBranchesPanel
        branch={MAIN}
        bridge={double.bridge}
        target={() => TARGET}
        readKey="digest-1"
        blockedReason={null}
        operationRunning={false}
        onOperation={(op) => ops.push(op)}
        onEnded={() => {}}
        onClose={() => {}}
        askTrust={askTrust}
      />,
    ),
  );
  roots.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await settle();
  return { double, ops };
}
const panel = () => document.querySelector('[data-slot="merged-panel"]')!;
const boxes = () => [...panel().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
const reasonOf = (b: HTMLElement) => text(document.getElementById(b.getAttribute("aria-describedby") ?? "") ?? undefined);
const dialog = () => document.querySelector('[role="alertdialog"], [role="dialog"]');

/** Opens the panel with `rows`, checks only `keep`, and confirms the dialog. Returns the run call. */
async function confirmRun(rows: Row[], keep: string[]) {
  const m = await mount();
  await answer(m.double.pending("reviewWorkbench"), reviewed(rows));
  for (const box of boxes()) if (box.checked && !keep.includes(rows[boxes().indexOf(box)]!.ref)) await click(box);
  await click(button(OPEN));
  await answer(m.double.pending("reviewWorkbench"), reviewed(rows, { token: true }));
  await click(button(G33d));
  return m;
}

describe("Merged branches panel (T029, FR-030 to FR-039)", () => {
  test("the open review sends the target alone, and the panel states G31 and G31b", async () => {
    const { double } = await mount();
    expect(payloads(double)).toEqual([{ action: "delete-merged-branches", target: MAIN.ref }]);
    expect(text(document.querySelector("h2")!)).toBe(G31);
    expect(text(panel())).toContain(G31b);
    expect(document.activeElement).toBe(panel());
  });

  test("a trust refusal asks for the workbench action branch (plan D9)", async () => {
    const asked: string[] = [];
    const { double } = await mount(async (action) => (asked.push(action), false));
    await answer(double.pending("reviewWorkbench"), refused("TRUST_REQUIRED", { trustGate: "repository" }));
    expect(asked).toEqual(["branch"]);
  });

  test("a trust refusal after the panel closed asks nothing", async () => {
    const asked: string[] = [];
    const { double } = await mount(async (action) => (asked.push(action), false));
    for (const unmount of roots.splice(0)) await unmount();
    await answer(double.pending("reviewWorkbench"), refused("TRUST_REQUIRED", { trustGate: "repository" }));
    expect(asked).toEqual([]);
  });

  test("rows start as the plan checks them; the default row states G32; the worktree row is unavailable with the 004 reason (FR-031, FR-032)", async () => {
    const { double } = await mount();
    await answer(double.pending("reviewWorkbench"), reviewed(ROWS));
    expect(boxes().map((b) => b.checked)).toEqual([true, true, true, true, false, false]);
    // An unavailable row stays focusable, so the keyboard reaches its reason.
    expect(boxes().map((b) => b.getAttribute("aria-disabled"))).toEqual([null, null, null, null, null, "true"]);
    expect(document.activeElement).toBe(boxes()[0]!);
    await click(boxes()[5]!);
    expect(boxes()[5]!.checked).toBe(false);
    expect(reasonOf(boxes()[4]!)).toBe(G32);
    expect(reasonOf(boxes()[5]!)).toBe(WORKTREE);
    // Keyboard first: one Tab stop for the list.
    expect(boxes().map((b) => b.tabIndex)).toEqual([0, -1, -1, -1, -1, -1]);
    expect(buttons("Close")).toHaveLength(1);
    expect(buttons("Close merged branches panel")).toHaveLength(1);
  });

  test("no checked row: Delete is unavailable with G33a (FR-034)", async () => {
    const { double } = await mount();
    await answer(double.pending("reviewWorkbench"), reviewed(ROWS.slice(0, 2)));
    for (const box of boxes()) await click(box);
    expect(reasonOf(button(OPEN))).toBe(G33a);
  });

  test("no merged branch states G33b, and the limit refusal states G33c (FR-033)", async () => {
    const first = await mount();
    await answer(first.double.pending("reviewWorkbench"), reviewed([]));
    expect(text(panel())).toContain(G33b);
    for (const unmount of roots.splice(0)) await unmount();
    const second = await mount();
    await answer(second.double.pending("reviewWorkbench"), refused("WORKBENCH_UNAVAILABLE", { reason: "limit" }));
    expect(text(panel())).toContain(G33c);
    expect(reasonOf(button(OPEN))).toBe(G33c);
  });

  test("Delete… reviews the checked rows in list order, and the alert dialog names the count and each branch with Cancel focused (FR-034, G33e)", async () => {
    const { double } = await mount();
    await answer(double.pending("reviewWorkbench"), reviewed(ROWS));
    await click(button(OPEN));
    expect(payloads(double)[1]).toEqual({ action: "delete-merged-branches", target: MAIN.ref, branches: CHECKED });
    await answer(double.pending("reviewWorkbench"), reviewed(ROWS, { token: true }));
    expect(text(dialog()!)).toContain("Delete 4 branches?");
    expect(text(dialog()!)).toContain(G33e);
    expect([...dialog()!.querySelectorAll("li")].map((li) => text(li))).toEqual(["feature/login-form", "fix/typo-readme", "chore/deps", "feature/search"]);
    expect(text(document.activeElement!)).toBe("Cancel");
    await click(button("Cancel"));
    expect(dialog()).toBeNull();
    expect(double.of("runWorkbench")).toHaveLength(0);
  });

  test("the run shows G34a from the last counted event, then G34 (FR-036, plan D5)", async () => {
    const { double, ops } = await confirmRun(ROWS, CHECKED);
    const run = double.pending("runWorkbench")!;
    expect(run.args[1]).toEqual({ workbenchToken: TOKEN, start: true });
    const onProgress = run.args[2] as (event: unknown) => void;
    await act(async () => onProgress(progress("delete-merged-branches", { branchIndex: 2, branchCount: 4 })));
    expect(ops.at(-1)!.running).toBe("Deleting branches: 2 of 4");
    // Each Git step sends a `branch` event without counters. The last counted event stays.
    await act(async () => onProgress(progress("branch", {})));
    expect(ops.at(-1)!.running).toBe("Deleting branches: 2 of 4");
    await answer(run, ran("succeeded", CHECKED, null, []));
    expect(ops.at(-1)!.outcome).toBe("Deleted 4 branches.");
    expect(ops.at(-1)!.texts).toEqual(["Delete branches", "Deleting branches", "Delete branches details"]);
    expect(text(panel())).toContain("Deleted 4 branches.");
  });

  test("deleteProgress reads only the delete-merged-branches phase", () => {
    expect(deleteProgress(progress("delete-merged-branches", { branchIndex: 1, branchCount: 3 }))).toEqual({ i: 1, n: 3 });
    expect(deleteProgress(progress("branch", {}))).toBeNull();
    expect(deleteProgress(null)).toBeNull();
  });

  test("a count of 1 takes the singular form in the dialog and the outcome (D12 note)", async () => {
    const { double, ops } = await mount();
    await answer(double.pending("reviewWorkbench"), reviewed([row("fix/typo-readme", 3)]));
    await click(button(OPEN));
    await answer(double.pending("reviewWorkbench"), reviewed([row("fix/typo-readme", 3)], { token: true }));
    expect(text(dialog()!)).toContain("Delete 1 branch?");
    await click(button(G33d));
    await answer(double.pending("runWorkbench"), ran("succeeded", ["refs/heads/fix/typo-readme"], null, []));
    expect(ops.at(-1)!.outcome).toBe("Deleted 1 branch.");
  });

  test("a stop at a failed branch states G35 and lists Deleted, Failed, and Untouched (FR-036, G34b)", async () => {
    const { double } = await confirmRun(ROWS, CHECKED);
    await answer(double.pending("runWorkbench"), ran("failed-with-effects", [CHECKED[0]!], { ref: CHECKED[1]!, reason: "moved" }, CHECKED.slice(2)));
    expect(text(panel())).toContain("Stopped at fix/typo-readme: it moved after the review. 2 branches stay.");
    const lists = [...panel().querySelectorAll("section")].map((s) => [text(s.querySelector("h3")!), ...[...s.querySelectorAll("li")].map((li) => text(li))]);
    expect(lists).toEqual([["Deleted", "feature/login-form"], ["Failed", "fix/typo-readme"], ["Untouched", "chore/deps", "feature/search"]]);
  });

  test("a stop with one untouched branch takes the singular form", async () => {
    const { double } = await confirmRun(ROWS, CHECKED.slice(0, 3));
    await answer(double.pending("runWorkbench"), ran("failed-with-effects", [CHECKED[0]!], { ref: CHECKED[1]!, reason: "step-failed" }, [CHECKED[2]!]));
    expect(text(panel())).toContain("Stopped at fix/typo-readme: Git could not delete it. 1 branch stays.");
  });

  test("Cancel in the status bar gives G35a from the fresh lists, with no rollback claim (FR-039)", async () => {
    const { double, ops } = await confirmRun(ROWS, CHECKED);
    await answer(double.pending("runWorkbench"), ran("failed-with-effects", CHECKED.slice(0, 3), null, [CHECKED[3]!]));
    expect(ops.at(-1)!.outcome).toBe("Stopped. Git deleted 3 branches. 1 branch stays.");
  });

  test("Cancel after one delete gives G35a with the singular forms", async () => {
    const { double } = await confirmRun(ROWS, CHECKED.slice(0, 2));
    await answer(double.pending("runWorkbench"), ran("failed-with-effects", [CHECKED[0]!], null, [CHECKED[1]!]));
    expect(text(panel())).toContain("Stopped. Git deleted 1 branch. 1 branch stays.");
  });

  test("Cancel before the first delete gives G35a from a canceled run", async () => {
    const { double } = await confirmRun(ROWS, CHECKED.slice(0, 2));
    await answer(double.pending("runWorkbench"), ran("canceled", [], null, CHECKED.slice(0, 2)));
    expect(text(panel())).toContain("Stopped. Git deleted 0 branches. 2 branches stay.");
  });

  test("an ended run without its lists states its code, never that it did not start", async () => {
    const { double } = await confirmRun(ROWS, CHECKED);
    await answer(double.pending("runWorkbench"), { requestId: fixtureId(22), operationId: fixtureId(23), state: "unknown", code: "STATE_UNKNOWN", repositoryGeneration: 1 });
    expect(text(panel())).toContain("Delete branches did not complete: STATE_UNKNOWN.");
  });

  test("a stale run whose fresh rows name no move states the change, without the code (T054)", async () => {
    const { double, ops } = await confirmRun(ROWS, CHECKED);
    await answer(double.pending("runWorkbench"), { requestId: fixtureId(22), operationId: fixtureId(23), state: "failed", code: "STALE_REVIEW", repositoryGeneration: 1 });
    await answer(double.pending("reviewWorkbench"), reviewed(ROWS));
    expect(text(panel())).toContain("The repository changed before the action started. Arbareto changed nothing. Try again.");
    // The status bar gives the general text of a response without its own outcome (status-area.test.tsx).
    expect(ops.at(-1)!.outcome).toBeUndefined();
  });

  test("a target moved before the dialog gives G36 and no dialog (FR-035)", async () => {
    const { double } = await mount();
    await answer(double.pending("reviewWorkbench"), reviewed(ROWS));
    await click(button(OPEN));
    await answer(double.pending("reviewWorkbench"), reviewed(ROWS, { token: true, targetOid: oid(9) }));
    expect(dialog()).toBeNull();
    expect(text(panel())).toContain("main moved after the review. Git deleted nothing.");
  });

  test("a checked branch moved before the dialog gives G36 with its name", async () => {
    const { double } = await mount();
    await answer(double.pending("reviewWorkbench"), reviewed(ROWS));
    await click(button(OPEN));
    await answer(double.pending("reviewWorkbench"), reviewed([ROWS[0]!, row("fix/typo-readme", 8), ...ROWS.slice(2)], { token: true }));
    expect(dialog()).toBeNull();
    expect(text(panel())).toContain("fix/typo-readme moved after the review. Git deleted nothing.");
  });

  test("a STALE_REVIEW run reads the rows again and names the moved target (FR-035)", async () => {
    const { double } = await confirmRun(ROWS, CHECKED);
    await answer(double.pending("runWorkbench"), refused("STALE_REVIEW"));
    expect(payloads(double).at(-1)).toEqual({ action: "delete-merged-branches", target: MAIN.ref });
    await answer(double.pending("reviewWorkbench"), reviewed(ROWS, { targetOid: oid(9) }));
    expect(text(panel())).toContain("main moved after the review. Git deleted nothing.");
  });
});
