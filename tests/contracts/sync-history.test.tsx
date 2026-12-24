// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { answer, button, click, createWorld, menuItem, mountWorkbench, oid, press, settle, succeeded, text, unmountAll } from "./sync-fake";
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
  async function staged(before: () => Promise<unknown> = async () => {}, head?: ReturnType<typeof createWorld>["head"]) {
    const world = createWorld({ oids, ...(head === undefined ? {} : { head }), entries: [{ entryId: "e1", category: "staged", path: "a.ts", pathBytes: "YS50cw==" }] as never });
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
      await answer(double.pending("reviewCommit"), succeeded({ ...commitReviewed(token), head: world.head }));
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

  const selected = () => [...document.querySelectorAll<HTMLElement>('section[aria-label="History"] [role="option"][aria-selected="true"]')].map((o) => o.dataset.rowId!);
  async function amend(t: Awaited<ReturnType<typeof staged>>) {
    const reviewed = succeeded({ ...commitReviewed(fixtureId(0x107)), amend: { headOid: oids[0]!, message: "Old text", upstream: null, rewritesUpstream: false } });
    await click([...document.querySelectorAll<HTMLElement>('input[type="checkbox"]')].find((b) => text((b.closest("label") ?? b.parentElement)!).includes("Amend"))!);
    await answer(t.double.pending("reviewCommit"), reviewed);
    await click(button(COMMIT));
    await answer(t.double.pending("reviewCommit"), reviewed);
    expect((t.double.pending("commit")!.args[1] as { amend?: boolean }).amend).toBe(true);
    t.world.oids = t.world.oids.slice(1);
    t.moveHead(900);
  }
  const loads = (t: Awaited<ReturnType<typeof staged>>) => t.double.calls.filter((c) => c.operation === "loadHistory").map((c) => (c.args[1] as { need: unknown }).need);

  test("Amend with the old HEAD commit selected selects the new commit and never asks for the old one", async () => {
    const t = await staged(() => click(option(oids[0]!)!));
    const before = loads(t).length;
    await amend(t);
    await answer(t.double.pending("commit"), succeeded({ commitOid: oid(900) }));
    await settle();
    await view("History");
    expect(t.double.count("openHistory")).toBe(t.opens + 1);
    expect(selected()).toEqual([oid(900)]);
    expect(loads(t).slice(before)).toContainEqual({ oid: oid(900) });
    expect(loads(t).slice(before)).not.toContainEqual({ oid: oids[0]! });
    expect(option(oids[0]!)).toBeNull();
    expect(text()).not.toContain(REFS_CHANGED);
  });

  test("Amend with another commit selected keeps that commit", async () => {
    const t = await staged(() => click(option(oids[2]!)!));
    await amend(t);
    await answer(t.double.pending("commit"), succeeded({ commitOid: oid(900) }));
    await settle();
    await view("History");
    expect(selected()).toEqual([oids[2]!]);
  });

  for (const kind of ["fixup", "squash"] as const)
    test(`a ${kind} commit shows the new top row and keeps the selected target`, async () => {
      const t = await staged(async () => {
        await click(option(oids[2]!)!);
        await act(async () => void option(oids[2]!)!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })));
        await settle();
        await settle();
        await click(menuItem(kind === "fixup" ? "Create fixup commit" : "Create squash commit"));
      });
      await t.start(COMMIT);
      expect((t.double.pending("commit")!.args[1] as { options?: unknown }).options).toEqual({ fixup: { kind, oid: oids[2]! } });
      t.moveHead(900);
      await answer(t.double.pending("commit"), succeeded({ commitOid: oid(900) }));
      await settle();
      await view("History");
      expect(t.double.count("openHistory")).toBe(t.opens + 1);
      expect(selected()).toEqual([oids[2]!]);
      expect(option(oid(900))).not.toBeNull();
      expect(text()).not.toContain(REFS_CHANGED);
    });

  for (const [state, code] of [["completed-with-effects", "COMPLETED_WITH_EFFECTS"], ["failed-with-effects", "FAILED_WITH_EFFECTS"], ["unknown", "STATE_UNKNOWN"]] as const)
    test(`a ${state} commit opens one new view and keeps the selected row`, async () => {
      const t = await staged(() => click(option(oids[2]!)!));
      await t.start(COMMIT);
      t.moveHead(900);
      await answer(t.double.pending("commit"), { requestId: "r", operationId: fixtureId(0x212), state, code, result: {} });
      await settle();
      await view("History");
      expect(t.double.count("openHistory")).toBe(t.opens + 1);
      expect(selected()).toEqual([oids[2]!]);
      expect(text()).not.toContain(REFS_CHANGED);
    });

  test("an own commit on a detached HEAD keeps the offset in the scope current", async () => {
    const t = await staged(async () => {
      await press(list(), "B", { ctrlKey: true, shiftKey: true });
      await settle();
      await scroll(100 * ROW);
    }, { state: "detached", oid: oids[0]! });
    expect(t.double.calls.findLast((c) => c.operation === "openHistory")!.args[1]).toMatchObject({ scope: "current" });
    await t.start(COMMIT);
    t.moveHead(900);
    t.world.head = { state: "detached", oid: oid(900) };
    await answer(t.double.pending("commit"), succeeded({ commitOid: oid(900) }));
    await settle();
    await view("History");
    expect(option(oid(900))).toBeNull();
    expect(list().scrollTop).toBe(100 * ROW);
  });

  /** The listing and file answers of a commit with three files. Each listing has its own ID. */
  function inspected() {
    const files = ["a.ts", "b.ts", "c.ts"].map((path, fileId) => ({ fileId, status: "modified", pathBytes: Buffer.from(path).toString("base64"), kind: "file" }));
    let listing = 0;
    const changes = (args: unknown[]) => {
      const { viewId, oid: of } = args[1] as { viewId: string; oid: string };
      return succeeded({ changesId: fixtureId(0x5000 + ++listing), viewId, oid: of, parents: [oid(7)], base: { kind: "parent", index: 0, oid: oid(7) }, files, completeness: { state: "complete" } });
    };
    const file = (args: unknown[]) => {
      const { changesId, fileId } = args[1] as { changesId: string; fileId: number };
      const name = files[fileId]!.pathBytes;
      const path = Buffer.from(name, "base64").toString();
      return succeeded({ changesId, fileId, patchId: fixtureId(0x6000 + listing), facts: {}, binary: false, patch: Buffer.from(`diff --git a/${path} b/${path}\nindex 1..2 100644\n--- a/${path}\n+++ b/${path}\n@@ -1,2 +1,3 @@\n a\n+n\n b\n`).toString("base64"), completeness: { state: "complete" } });
    };
    return { changes, file, listed: () => listing };
  }

  for (const clicks of [false, true]) test(`the open file of the selected commit, its diff, and the focus stay through the refresh of an own commit${clicks ? ", also with file clicks before the new view opens" : ""}`, async () => {
    const t = await staged();
    const { changes, file, listed } = inspected();
    t.world.answers.readCommitChanges = changes;
    t.world.answers.readCommitFile = file;
    await t.start(COMMIT);
    await view("History");
    await click(option(oids[5]!)!);
    await settle();
    // The narrow window shows the details in tabs.
    await click([...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((e) => text(e) === "Changes")!);
    const tree = () => [...document.querySelectorAll<HTMLElement>('[data-slot="changed-files"] [role="treeitem"]')];
    await click(tree()[2]!);
    await settle();
    const row = tree()[2]!;
    await act(async () => row.focus());
    const shown = () => [row.isConnected, row.getAttribute("aria-selected"), document.activeElement === row, document.querySelector("pre")?.textContent?.includes("c.ts")];
    expect(shown()).toEqual([true, "true", true, true]);
    for (const operation of ["openHistory", "readCommitChanges", "readCommitFile"]) t.world.answers[operation] = undefined;
    t.moveHead(900);
    await answer(t.double.pending("commit"), succeeded({ commitOid: oid(900) }));
    expect(shown()).toEqual([true, "true", true, true]);
    // A click before the new view opens waits for the new listing. It sends no ended ID and shows no failure.
    if (clicks) {
      const reads = t.double.count("readCommitFile");
      await click(tree()[1]!);
      expect(t.double.count("readCommitFile")).toBe(reads);
      expect(document.body.textContent).not.toContain("UNKNOWN_TARGET");
      await click(row);
      expect(t.double.count("readCommitFile")).toBe(reads);
      await act(async () => row.focus());
    }
    // A click shows "Reading the diff" until the new listing has the file.
    const diff = () => (clicks ? [...shown().slice(0, 3), true] : shown());
    const { history } = await import("./sync-fake");
    await answer(t.double.pending("openHistory"), history(t.world, "openHistory", [null, { scope: "all" }]));
    await settle();
    expect(diff()).toEqual([true, "true", true, true]);
    const changed = t.double.pending("readCommitChanges")!;
    await answer(changed, changes(changed.args));
    expect(diff()).toEqual([true, "true", true, true]);
    const read = t.double.pending("readCommitFile")!;
    // The old listing ended with its view, so the read names the new listing.
    expect(read.args[1]).toEqual({ changesId: fixtureId(0x5000 + listed()), fileId: 2 });
    await answer(read, file(read.args));
    expect(shown()).toEqual([true, "true", true, true]);
  });

  test("after a BUSY row read of a refresh, the list states it; a file click reads the row again and shows the file", async () => {
    const t = await staged();
    const { changes, file, listed } = inspected();
    t.world.answers.readCommitChanges = changes;
    t.world.answers.readCommitFile = file;
    await t.start(COMMIT);
    await view("History");
    await click(option(oids[5]!)!);
    await settle();
    await click([...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((e) => text(e) === "Changes")!);
    const tree = () => [...document.querySelectorAll<HTMLElement>('[data-slot="changed-files"] [role="treeitem"]')];
    const { history } = await import("./sync-fake");
    const rows = (args: unknown[]) => history(t.world, "readHistoryRows", args as never);
    t.world.answers.readHistoryRows = (args: unknown[]) => ((args[1] as { text: string }).text === "none" ? { requestId: "r", state: "rejected", code: "BUSY" } : rows(args));
    t.moveHead(900);
    await answer(t.double.pending("commit"), succeeded({ commitOid: oid(900) }));
    await settle();
    const failure = "Arbareto cannot continue this history list: BUSY.";
    expect(text()).toContain(failure);
    const before = listed();
    await click(tree()[2]!);
    await settle();
    expect(listed()).toBe(before);
    expect(text()).toContain(failure);
    t.world.answers.readHistoryRows = rows;
    await click(tree()[1]!);
    await settle();
    expect(listed()).toBe(before + 1);
    expect(tree()[1]!.getAttribute("aria-selected")).toBe("true");
    expect(document.querySelector("pre")?.textContent).toContain("b.ts");
    expect(text()).not.toContain(failure);
  });
});
