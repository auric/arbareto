// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { answer, button, click, createWorld, mountWorkbench, oid, settle, succeeded, text, unmountAll } from "./sync-fake";
import { commitReviewed, fixtureId } from "./bridge-contract";

// tasks.md T057 (feature 003). Spec FR-013, FR-019, FR-020, FR-040. Contract Δ8.

printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/HistoryList.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(unmountAll);

const REFS_CHANGED = "References changed.";
const option = (id: string) => document.querySelector<HTMLElement>(`section[aria-label="History"] [role="option"][data-row-id="${id}"]`);
const ended = (action: string, extra: Record<string, unknown> = {}) => ({ requestId: "r", operationId: fixtureId(0x211), state: "succeeded", result: { action, ...extra } });

async function runToEnd(double: Awaited<ReturnType<typeof mountWorkbench>>, control: string, action: string, result: unknown, plan: Record<string, unknown> = {}) {
  await click(button(control));
  await answer(double.pending("reviewSync"), succeeded({ action, plan: { remotes: ["origin"], ...plan }, syncReviewToken: fixtureId(0x101) }));
  await answer(double.pending("sync"), result);
  await settle();
}

describe("history after a sync outcome (FR-013, FR-040)", () => {
  test("after a fetch outcome, the view opens again with the selected commit, keeps it, and shows no refs-changed notice", async () => {
    const world = createWorld();
    const double = await mountWorkbench(workbench, world);
    const selected = world.oids[1]!;
    await click(option(selected)!);
    expect(option(selected)!.getAttribute("aria-selected")).toBe("true");
    const opens = double.count("openHistory");
    // The fetch moves origin/main, so the refs digest changes.
    world.remotes = [{ name: "origin/main", objectId: oid(10) }];
    world.branches = world.branches.map((b) => ({ ...b, upstreamObjectId: oid(10) }));
    world.refsDigest = "e".repeat(64);
    await runToEnd(double, "Fetch", "fetch", ended("fetch", { fetch: { remotes: [{ name: "origin", state: "succeeded", updates: [{ flag: " ", oldObjectId: oid(9), newObjectId: oid(10), ref: "refs/remotes/origin/main" }], counts: { " ": 1 }, outputTail: "" }], observed: [] } }));
    expect(double.count("openHistory")).toBe(opens + 1);
    const loads = double.calls.filter((c) => c.operation === "loadHistory").map((c) => (c.args[1] as { need: unknown }).need);
    expect(loads.at(-1)).toEqual({ oid: selected });
    expect(option(selected)!.getAttribute("aria-selected")).toBe("true");
    expect(text()).not.toContain(REFS_CHANGED);
  });

  test("after a push outcome, the history opens again by the 002 rules", async () => {
    const world = createWorld();
    const double = await mountWorkbench(workbench, world);
    const opens = double.count("openHistory");
    const destination = { remote: "origin", ref: "refs/heads/main", trackingRef: "refs/remotes/origin/main", url: "u", setUpstream: false, source: "push-default-branch" };
    await runToEnd(double, "Push", "push", ended("push", { push: { status: "pushed", oldObjectId: oid(9), newObjectId: oid(1), reasonText: null, lease: false, upstreamWritten: false, outputTail: "" } }), { destination });
    expect(double.count("openHistory")).toBe(opens + 1);
  });
});

describe("history labels (FR-019, FR-020)", () => {
  test("a local branch label shows its counts, joined by branch name, with a text alternative", async () => {
    const world = createWorld();
    await mountWorkbench(workbench, world);
    const row = option(world.oids[0]!)!;
    const chip = row.querySelector('[data-kind="branch"]')!;
    expect(text(chip)).toContain("main");
    expect(text(chip)).toContain("↑2 ↓3");
    expect(row.getAttribute("aria-label")).toContain("main 2 ahead, 3 behind");
  });

  test("a label whose branch OID differs from the newest readRefs value shows no number", async () => {
    const world = createWorld();
    world.branches = world.branches.map((b) => ({ ...b, upstreamObjectId: oid(8) }));
    await mountWorkbench(workbench, world);
    const chip = option(world.oids[0]!)!.querySelector('[data-kind="branch"]')!;
    expect(text(chip)).toBe("main");
  });
});

// 002 FR-005, decision 2026-12-22.
describe("history after an own commit", () => {
  const ROW = 26;
  const REPORT = { generation: 1, programs: {}, state: "approved", persistence: "repository", approvalRequired: { reads: false, commit: false, sync: false }, entries: [], hooks: [], trustId: "trust-1" };
  const view = (name: string) => click(button(name, document.querySelector('header nav[aria-label="Views"]')!));
  const list = () => document.querySelector<HTMLElement>("[data-history-list]")!;
  const place = (id: string) => parseFloat(option(id)!.style.top) - list().scrollTop;
  const scroll = async (top: number) => {
    await act(async () => {
      list().scrollTop = top;
      list().dispatchEvent(new Event("scroll"));
    });
    await settle();
  };
  const oids = Array.from({ length: 200 }, (_, i) => oid(i + 1));

  /** Mounts a long history with a staged file. `before` runs in the History view, before the Commit view opens. */
  async function staged(before: () => Promise<unknown> = async () => {}) {
    const world = createWorld({ oids, entries: [{ entryId: "e1", category: "staged", path: "a.ts", pathBytes: "YS50cw==" }] as never });
    const double = await mountWorkbench(workbench, world);
    await before();
    await view("Commit");
    await act(async () => {
      const field = document.querySelector("textarea")!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Fix the parser");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const start = async (control: string, token: string | null = fixtureId(0x106)) => {
      await click(button(control));
      await answer(double.pending("readTrust"), succeeded(REPORT));
      await answer(double.pending("reviewCommit"), succeeded(commitReviewed(token)));
    };
    const moveHead = (n: number) => {
      world.oids = [oid(n), ...world.oids];
      world.head = { state: "branch", target: "refs/heads/main", oid: oid(n) };
      world.branches = world.branches.map((b) => ({ ...b, objectId: oid(n) }));
      world.refsDigest = "e".repeat(64);
    };
    return { world, double, start, moveHead, opens: double.count("openHistory") };
  }
  const COMMIT = "Commit (Ctrl+Enter)";

  test("a plain commit shows the new top row, keeps the other selected row, and shows no notice", async () => {
    const t = await staged(() => click(option(oids[2]!)!));
    await t.start(COMMIT);
    t.moveHead(900);
    await answer(t.double.pending("commit"), succeeded({ commitOid: oid(900) }));
    await settle();
    expect(t.double.count("openHistory")).toBe(t.opens + 1);
    await view("History");
    expect(place(oid(900))).toBe(2 * ROW);
    expect(option(oids[2]!)!.getAttribute("aria-selected")).toBe("true");
    expect(text()).not.toContain(REFS_CHANGED);
  });

  test("the user reads another commit while the commit runs: the row and the focus keep their place", async () => {
    const t = await staged(async () => {
      await scroll(100 * ROW);
      await click(option(oids[105]!)!);
    });
    await t.start(COMMIT);
    await view("History");
    await act(async () => list().focus());
    const before = place(oids[105]!);
    t.moveHead(900);
    await answer(t.double.pending("commit"), succeeded({ commitOid: oid(900) }));
    await settle();
    expect(t.double.count("openHistory")).toBe(t.opens + 1);
    expect(option(oids[105]!)!.getAttribute("aria-selected")).toBe("true");
    expect(place(oids[105]!)).toBe(before);
    expect(document.activeElement).toBe(list());
  });

  test("Commit and push opens one view for the commit and one for the push", async () => {
    const t = await staged();
    await t.start("Commit and push (Ctrl+Shift+Enter)");
    t.moveHead(900);
    await answer(t.double.pending("commit"), succeeded({ commitOid: oid(900) }));
    await settle();
    expect(t.double.count("openHistory")).toBe(t.opens + 1);
    await answer(t.double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin"], destination: { remote: "origin", ref: "refs/heads/main", trackingRef: "refs/remotes/origin/main", url: "u", setUpstream: false, source: "push-default-branch" } }, syncReviewToken: fixtureId(0x101) }));
    expect(t.double.count("openHistory")).toBe(t.opens + 1);
    await answer(t.double.pending("sync"), ended("push", { push: { status: "pushed", oldObjectId: oid(9), newObjectId: oid(900), reasonText: null, lease: false, upstreamWritten: false, outputTail: "" } }));
    await settle();
    expect(t.double.count("openHistory")).toBe(t.opens + 2);
  });

  test("a review refusal reads no history, and an outside change still shows the notice", async () => {
    const t = await staged();
    t.moveHead(901);
    // Contract §3: a succeeded review without a token starts no commit.
    await t.start(COMMIT, null);
    await settle();
    expect(t.double.count("commit")).toBe(0);
    expect(t.double.count("openHistory")).toBe(t.opens);
    await view("History");
    expect(option(oid(901))).toBeNull();
    expect(text()).toContain(REFS_CHANGED);
  });

  for (const [state, code] of [["failed", "GIT_FAILED"], ["rejected", "STALE_REVIEW"], ["canceled", undefined]] as const) {
    test(`a ${state} commit reads no history`, async () => {
      const t = await staged();
      await t.start(COMMIT);
      await answer(t.double.pending("commit"), { requestId: "r", operationId: fixtureId(0x212), state, ...(code === undefined ? {} : { code }), result: {} });
      await settle();
      expect(t.double.count("openHistory")).toBe(t.opens);
    });
  }
});
