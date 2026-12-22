// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { type ReactNode } from "react";
import { BisectState, type WorkspaceSnapshot } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { A, B, C, historyList, menuWorld, option, reviewed, reviews, short } from "./commit-menu-fake";
import { stubLayout } from "./history-fake";
import { answer, button, click, history, mountWorkbench, snapshot, succeeded, text, unmountAll, type World } from "./sync-fake";

// tasks.md T065 (feature 024, WP5, main-session decision 2026-12-11). Spec FR-012, FR-020, FR-023. Plan.md D3, D6.
// Control (prepared, not run): in `requests.ts` `onWorkspace`, call `requestBisect()` for every fact. The "fact none" case must turn red.

printOrigin("../../src/frontend/state/requests.ts", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/BisectBar.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(async () => await unmountAll());

/** A `readBisect` state over the history A, B, C: A is bad, C is good, and HEAD is B. */
const state = (fields: Partial<BisectState> = {}): BisectState =>
  BisectState.parse({ state: "testing", bad: A, good: [C], skip: [], head: B, rangeCount: 2, ancestorsOk: true, mergeBase: null, firstBad: null, subject: null, possible: null, headMarked: false, ...fields });

/** A world whose workspace reads give `fact`. Each later read takes the fact of `world.fact`. */
function bisectWorld(fact: WorkspaceSnapshot["bisect"], bisect: () => unknown): World & { fact: WorkspaceSnapshot["bisect"] } {
  const world = Object.assign(menuWorld(), { fact });
  world.answers.readWorkspace = () => succeeded({ ...snapshot(world), bisect: world.fact });
  world.answers.readBisect = bisect;
  world.answers.reviewWorkbench = (args) => reviewed(String((args[1] as { action: string }).action), {});
  return world;
}

const bar = () => document.querySelector<HTMLElement>('section[aria-label="Bisect"]');
const reads = (double: { count(operation: string): number }) => double.count("readBisect");

describe("the bisect bar in History (plan.md D3, D6)", () => {
  test("fact none: no readBisect runs, and no bar shows", async () => {
    const double = await mountWorkbench(workbench, bisectWorld("none", () => succeeded(state())));
    expect(reads(double)).toBe(0);
    expect(bar()).toBeNull();
  });

  test("fact active: readBisect names the repository and generation, and the bar shows above the list, inside the History section", async () => {
    const double = await mountWorkbench(workbench, bisectWorld("active", () => succeeded(state())));
    expect(reads(double)).toBeGreaterThan(0);
    const call = double.calls.find((c) => c.operation === "readBisect")!;
    expect(Object.keys(call.args[0] as object).toSorted()).toEqual(["repositoryGeneration", "repositoryId"]);
    expect(text(bar()!)).toContain(`Bisect: test the current commit ${short(B)}. 1 commit left.`);
    expect(bar()!.closest('section[aria-label="History"]')).not.toBeNull();
    // Plan.md D6: the bar sits above the list and never scrolls with it.
    expect(bar()!.compareDocumentPosition(historyList()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(historyList().contains(bar())).toBe(false);
  });

  test("the result state shows the subject from readBisect (decision 2026-12-11)", async () => {
    await mountWorkbench(workbench, bisectWorld("active", () => succeeded(state({ state: "result", good: [B], rangeCount: 1, firstBad: A, head: A, headMarked: true, subject: "Round tab stops" }))));
    expect(text(bar()!)).toContain(`First bad commit: ${short(A)} Round tab stops`);
  });

  test("a failed readBisect shows the unknown state; Refresh reads again", async () => {
    const double = await mountWorkbench(workbench, bisectWorld("active", () => ({ requestId: crypto.randomUUID(), state: "failed", code: "GIT_FAILED" })));
    expect(text(bar()!)).toContain("Arbareto cannot read the bisect state.");
    const before = reads(double);
    await click(button("Refresh", bar()!));
    expect(reads(double)).toBe(before + 1);
  });

  test("Good in the bar runs bisect-mark for HEAD; the fresh read with the fact none removes the bar", async () => {
    const world = bisectWorld("active", () => succeeded(state()));
    const double = await mountWorkbench(workbench, world);
    await click(button("Good", bar()!));
    // Tasks.md T095: the bar sends the HEAD that it shows as `expectHead`.
    expect(reviews(double)).toContainEqual({ action: "bisect-mark", commit: B, mark: "good", expectHead: B });
    expect(double.count("runWorkbench")).toBe(1);
    world.fact = "none";
    const before = reads(double);
    await answer(double.pending("runWorkbench"), succeeded({ action: "bisect-mark", head: world.head, refs: [], bisect: state({ state: "none", bad: null, good: [], head: B, rangeCount: null }) }));
    expect(bar()).toBeNull();
    expect(reads(double)).toBe(before);
  });

  // Tasks.md T097. A mark that ends the bisect moves neither HEAD nor `refsDigest`, so only the outcome opens the new view.
  // Control: remove the `refreshHistory` call of `ended` in `state/workbench.ts`; this case must fail.
  test("a mark that ends the bisect without a HEAD move opens a new History view with the new labels, without F5", async () => {
    let ended = false;
    const world = bisectWorld("active", () => succeeded(ended ? state({ state: "result", good: [C, B], rangeCount: 1, firstBad: A, headMarked: true, subject: "Commit 0" }) : state()));
    // The labels belong to the view that `openHistory` captured.
    let captured: Record<string, "bad" | "good"> = {};
    world.answers.openHistory = (args) => ((captured = { [A]: "bad", [C]: "good", ...(ended ? { [B]: "good" } : {}) }), history(world, "openHistory", args));
    world.answers.readHistoryRows = (args) => {
      const response = history(world, "readHistoryRows", args) as { result: { rows?: { oid: string; labels: unknown[] }[] } };
      for (const row of response.result.rows ?? []) if (captured[row.oid] !== undefined) row.labels.push({ kind: `bisect-${captured[row.oid]}`, name: captured[row.oid], invalidUtf8: false });
      return response;
    };
    const double = await mountWorkbench(workbench, world);
    expect([A, B, C].map((oid) => /good|bad/.exec(text(option(oid)))?.[0])).toEqual(["bad", undefined, "good"]);
    const before = double.count("openHistory");
    await click(button("Good", bar()!));
    ended = true;
    await answer(double.pending("runWorkbench"), succeeded({ action: "bisect-mark", head: world.head, refs: [], bisect: state({ state: "result", good: [C, B], rangeCount: 1, firstBad: A, headMarked: true, subject: "Commit 0" }) }));
    expect(double.count("openHistory")).toBe(before + 1);
    expect([A, B, C].map((oid) => /good|bad/.exec(text(option(oid)))?.[0])).toEqual(["bad", "good", "good"]);
    expect(text(document.body)).not.toContain("References changed.");
  });

  // Tasks.md T095 (text approved by the user 2026-12-21). Control: remove the `bisect-changed` case in `bisectRefusal`; this case must fail.
  test("a bar mark that the review refuses with STALE_REVIEW bisect-changed shows the approved text, not the code, and runs nothing", async () => {
    const world = bisectWorld("active", () => succeeded(state()));
    world.answers.reviewWorkbench = () => ({ requestId: crypto.randomUUID(), state: "failed", code: "STALE_REVIEW", result: { reason: "bisect-changed" } });
    const double = await mountWorkbench(workbench, world);
    await click(button("Bad", bar()!));
    expect(reviews(double)).toContainEqual({ action: "bisect-mark", commit: B, mark: "bad", expectHead: B });
    expect(text(document.body)).toContain("The current commit changed outside Arbareto. Arbareto marked nothing. Check the bisect bar, then mark again.");
    expect(text(document.body)).not.toContain("STALE_REVIEW");
    expect(double.count("runWorkbench")).toBe(0);
  });

  test("a bar mark that the run refuses with bisect-changed shows the same text in the status bar", async () => {
    const double = await mountWorkbench(workbench, bisectWorld("active", () => succeeded(state())));
    await click(button("Bad", bar()!));
    await answer(double.pending("runWorkbench"), { requestId: crypto.randomUUID(), state: "failed", code: "STALE_REVIEW", result: { action: "bisect-mark", reason: "bisect-changed" } });
    expect(text(document.body)).toContain("The current commit changed outside Arbareto. Arbareto marked nothing. Check the bisect bar, then mark again.");
    expect(text(document.body)).not.toContain("The repository changed before the action started.");
  });
});
