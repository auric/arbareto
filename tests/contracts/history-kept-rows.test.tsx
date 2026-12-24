// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// 002 FR-008 (2026-12-24): after a Refresh, the rows of the ended listing stay until the new listing arrives. An action on such a row waits for it.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import type { BridgeResponse, OnProgress } from "../../src/frontend/bridge";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { contractChecked, fixtureId } from "./bridge-contract";
import { createFake, oid as fakeOid, stubLayout, TARGET } from "./history-fake";
import { latinKeyCode } from "./key-codes";

printOrigin("../../src/frontend/history/CommitChanges.tsx", import.meta.dir);
registerDom();
const pierre: { onLines?: (range: unknown) => void } = {};
mock.module("../../src/frontend/changes/PatchView", () => ({ default: (props: { patch: string; onLines?(range: unknown): void }) => ((pierre.onLines = props.onLines), (<pre>{props.patch}</pre>)) }));
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));

const { createRoot } = await import("react-dom/client");
const { CommitChanges, HISTORY_PANES } = await import("../../src/frontend/history/CommitChanges");
const { createHistoryView, createInspection } = await import("../../src/frontend/state/history-view");
const { createCommitTree } = await import("../../src/frontend/state/commit-tree");
const { revertReason } = await import("../../src/frontend/changes/revert-text");
type Props = import("../../src/frontend/history/CommitChanges").CommitChangesProps;
type Call = { operation: string; payload: Record<string, unknown>; resolve(response: BridgeResponse): void };

const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
});
let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
const settle = () =>
  act(async () => {
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
const key = async (element: Element, k: string, init: KeyboardEventInit = {}) => {
  await act(async () => void element.dispatchEvent(new KeyboardEvent("keydown", { key: k, code: k, keyCode: latinKeyCode(k), bubbles: true, cancelable: true, ...init })));
  await settle();
};
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const P1 = "1".repeat(40);
const GONE = "This commit does not change this file.";
const patchOf = (path: string, blob = "2222222") => `diff --git a/${path} b/${path}\nindex 1111111..${blob} 100644\n--- a/${path}\n+++ b/${path}\n@@ -1,2 +1,2 @@\n-old\n+new\n same\n`;
const succeeded = (result: unknown) => ({ requestId: "r", state: "succeeded", result }) as BridgeResponse;
let seq = 0;

/** Three files. The Workbench wiring of `ended` and `listAgain` is the same. `open` holds or refuses the next `openHistory`. */
async function mounted() {
  const fake = createFake({ total: 10, loaded: 10 });
  const open: { gate: Promise<void> | null; refuse: boolean } = { gate: null, refuse: false };
  const view = createHistoryView(
    {
      ...fake.bridge,
      openHistory: async (...args) => {
        await open.gate;
        return open.refuse ? ({ requestId: "r", state: "failed", code: "GIT_FAILED" } as BridgeResponse) : fake.bridge.openHistory(...args);
      },
    },
    TARGET,
  );
  await act(async () => void (await view.open("all", false)));
  await act(async () => view.select(fakeOid(2), 2, "full"));
  const calls: Call[] = [];
  const call = (operation: string) => (_target: unknown, payload: Record<string, unknown>, onProgress?: OnProgress) =>
    new Promise<BridgeResponse>((resolve) => {
      calls.push({ operation, payload, resolve });
      queueMicrotask(() => onProgress?.({ requestId: "r", operationId: fixtureId(0x3000 + ++seq), state: "accepted", counters: {} } as never));
    });
  const bridge = contractChecked({ readCommitChanges: call("readCommitChanges"), readCommitFile: call("readCommitFile"), readBlame: call("readBlame"), readCompareChanges: call("readCompareChanges"), readTree: call("readTree"), readTreeFile: call("readTreeFile"), cancel: () => Promise.resolve({ requestId: null, state: "succeeded" } as BridgeResponse) });
  const inspection = createInspection(
    bridge,
    TARGET,
    undefined,
    (viewId) => view.getState().openFailure === null && view.getState().view?.viewId !== viewId,
    () => void view.placeAgain(),
  );
  const tree = createCommitTree(bridge, TARGET);
  const sent: unknown[][] = [];
  const statuses: string[] = [];
  const onStatus = (text: string) => void statuses.push(text);
  const log = (name: string) => (...args: unknown[]) => void sent.push([name, ...args]);
  const tools = { wsl: false, root: "R", block: null, quiet: false, difftool: log("difftool"), open: log("open"), save: log("save"), reveal: log("reveal"), stopTracking: log("stopTracking"), rename: async (...args: unknown[]) => (log("rename")(...args), null), onStatus } as unknown as Props["tools"];
  const reviews: Record<string, unknown>[] = [];
  const revert: Props["revert"] = { reason: null, quiet: false, review: async (payload) => (reviews.push(payload), null), run: async () => null, onStatus };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const subs: Call[] = [];
  const submodules: Props["submodules"] = { read: (source) => new Promise((resolve) => void subs.push({ operation: "readSubmoduleChange", payload: source, resolve })), cancel: () => {}, open: () => {}, reason: () => null };
  const show = async (oid: string, diffTarget: Props["diffTarget"] = null) => {
    await act(async () => root.render(<CommitChanges inspection={inspection} view={view} oid={oid} profile="wide" panes={HISTORY_PANES} onPanes={() => {}} onTrust={async () => true} onBlame={(request, line) => void sent.push(["blame", request.source, line])} tools={tools} revert={revert} submodules={submodules} diffTarget={diffTarget} paths={{ filterPaths: [], tree, onStatus, onPaths: log("paths") }} />));
    await settle();
  };
  await show(fakeOid(2));
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const pending = (operation: string) => calls.filter((c) => c.operation === operation).at(-1)!;
  /** Answers the pending listing. It gives the new `changesId`. */
  const list = async (paths: string[]) => {
    const { payload, resolve } = pending("readCommitChanges");
    const changesId = fixtureId(0x5000 + ++seq);
    await act(async () => resolve(succeeded({ changesId, viewId: payload.viewId, oid: payload.oid, parents: [P1], base: { kind: "parent", index: 0, oid: P1 }, files: paths.map((p, fileId) => ({ fileId, status: "modified", pathBytes: b64(p), kind: p.startsWith("sub") ? "submodule" : "file" })), completeness: { state: "complete" } })));
    await settle();
    return changesId;
  };
  const diff = async (path: string, blob?: string) => {
    const { payload, resolve } = pending("readCommitFile");
    const patchId = fixtureId(0x7000 + ++seq);
    await act(async () => resolve(succeeded({ ...payload, patchId, facts: {}, binary: false, patch: b64(patchOf(path, blob)), completeness: { state: "complete" } })));
    await settle();
    return patchId;
  };
  const refresh = async () => {
    await act(async () => void view.refresh());
    await settle();
  };
  await list(["a.txt", "b.txt", "c.txt"]);
  await diff("a.txt");
  return { host, view, inspection, open, sent, statuses, reviews, pending, list, diff, refresh, subs, show, fake };
}
type Mounted = Awaited<ReturnType<typeof mounted>>;
const row = (m: Mounted, name: string) => [...m.host.querySelectorAll<HTMLElement>('[data-slot="changed-files"] [role="treeitem"]')].find((e) => e.getAttribute("aria-label")!.startsWith(name))!;
const body = (m: Mounted) => m.host.querySelector<HTMLElement>('[data-slot="diff-body"]')!;
const button = (text: string) => [...document.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === text)!;
const pickLines = () => act(async () => pierre.onLines?.({ start: 1, side: "deletions", end: 1, endSide: "additions" }));

let m: Mounted;
beforeEach(async () => void (m = await mounted()));

describe("a file action on a kept row", () => {
  test("F3 waits for the new listing, finds the file by its path, and runs once after two presses", async () => {
    await m.refresh();
    expect(m.pending("readCommitChanges").payload.viewId).toBe(m.view.getState().view!.viewId);
    await key(row(m, "b.txt"), "F3");
    await key(row(m, "b.txt"), "F3");
    expect(m.sent).toEqual([]);
    const changesId = await m.list(["0.txt", "a.txt", "b.txt"]);
    expect(m.sent).toEqual([["difftool", { changesId, fileIds: [2] }, "parent-commit"]]);
    await key(row(m, "a.txt"), "F3");
    expect(m.sent.slice(1)).toEqual([["difftool", { changesId, fileIds: [1] }, "parent-commit"]]);
  });

  test("F3 also waits while the new view opens, and T, B, and R wait", async () => {
    let go = () => {};
    m.open.gate = new Promise((resolve) => (go = resolve));
    await m.refresh();
    expect(m.view.getState().view).toBeNull();
    await key(row(m, "b.txt"), "F3");
    await key(row(m, "b.txt"), "b");
    await key(row(m, "b.txt"), "r");
    await key(row(m, "b.txt"), "t");
    expect([m.sent, m.reviews, m.pending("readTree")]).toEqual([[], [], undefined] as never);
    await act(async () => go());
    await settle();
    expect([m.sent, m.reviews, m.pending("readTree")]).toEqual([[], [], undefined] as never);
    const changesId = await m.list(["0.txt", "a.txt", "b.txt"]);
    expect(m.sent).toEqual([
      ["difftool", { changesId, fileIds: [2] }, "parent-commit"],
      ["blame", { changesId, fileId: 2 }, undefined],
    ]);
    expect(m.reviews).toEqual([{ action: "history-revert-files", changesId, fileIds: [2] }]);
    expect(m.pending("readTree").payload).toMatchObject({ viewId: m.view.getState().view!.viewId, reveal: "b.txt" });
  });

  test("the marked rows of the press stay the set of the action", async () => {
    await key(row(m, "a.txt"), " ", { ctrlKey: true });
    await act(async () => void row(m, "c.txt").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })));
    await m.refresh();
    await key(row(m, "c.txt"), "F3");
    const changesId = await m.list(["0.txt", "a.txt", "b.txt", "c.txt"]);
    expect(m.sent).toEqual([["difftool", { changesId, fileIds: [1, 3] }, "parent-commit"]]);
  });

  test("a file that the new listing does not have runs nothing and shows the refusal", async () => {
    await m.refresh();
    await key(row(m, "b.txt"), "F3");
    await key(row(m, "b.txt"), "s");
    await m.list(["a.txt", "c.txt"]);
    expect([m.sent, m.reviews, m.statuses]).toEqual([[], [], [GONE, GONE]]);
  });

  test("another commit during the wait drops the action", async () => {
    await m.refresh();
    await key(row(m, "b.txt"), "F3");
    await act(async () => m.view.select(fakeOid(3), 3, "full"));
    await m.show(fakeOid(3));
    await m.list(["a.txt", "b.txt"]);
    await act(async () => m.view.select(fakeOid(2), 2, "full"));
    await m.show(fakeOid(2));
    await m.list(["a.txt", "b.txt"]);
    expect([m.sent, m.statuses]).toEqual([[], []]);
  });

  test("another repository during the wait drops the action, also when it shows the same commit", async () => {
    await m.refresh();
    await key(row(m, "b.txt"), "F3");
    await act(async () => {
      m.inspection.reset();
      void m.inspection.readChanges(m.view.getState().view!.viewId, fakeOid(2), 0);
    });
    await m.list(["a.txt", "b.txt"]);
    expect([m.sent, m.statuses]).toEqual([[], []]);
  });

  test("a failed listing shows its own text and drops the action", async () => {
    await m.refresh();
    await key(row(m, "b.txt"), "F3");
    await act(async () => m.pending("readCommitChanges").resolve({ requestId: "r", state: "failed", code: "GIT_FAILED" } as BridgeResponse));
    await settle();
    expect(m.host.textContent).toContain("GIT_FAILED");
    await m.refresh();
    await m.list(["a.txt", "b.txt"]);
    expect([m.sent, m.statuses]).toEqual([[], []]);
  });

  test("a view that does not open drops the action", async () => {
    let go = () => {};
    m.open.gate = new Promise((resolve) => (go = resolve));
    m.open.refuse = true;
    await m.refresh();
    await key(row(m, "b.txt"), "F3");
    await act(async () => go());
    await settle();
    expect(m.view.getState().openFailure).not.toBeNull();
    m.open.refuse = false;
    await m.refresh();
    await m.list(["a.txt", "b.txt"]);
    expect(m.sent).toEqual([]);
  });

  test("the Rename dialog sends the file of the current listing, and it waits during a refresh", async () => {
    await key(row(m, "b.txt"), "F2");
    await m.refresh();
    await act(async () => button("Rename").click());
    expect(m.sent).toEqual([]);
    const changesId = await m.list(["0.txt", "a.txt", "b.txt"]);
    expect(m.sent).toEqual([["rename", { changesId, fileId: 2 }, "b.txt", "b.txt"]]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe("other uses of the ended listing", () => {
  test("Show diff of a search match waits, so an absent file is judged by the new listing", async () => {
    await m.refresh();
    const absent: boolean[] = [];
    await m.show(fakeOid(2), { seq: 1, oid: fakeOid(2), pathBytes: b64("d.txt"), line: 1, onAbsent: (complete) => void absent.push(complete) });
    expect(absent).toEqual([]);
    await m.list(["a.txt", "d.txt"]);
    expect([absent, m.pending("readCommitFile").payload.fileId]).toEqual([[], 1]);
  });

  test("a submodule row shows no UNKNOWN_TARGET of the ended listing", async () => {
    await m.refresh();
    await m.list(["a.txt", "sub"]);
    await m.refresh();
    await act(async () => row(m, "sub").click());
    await settle();
    await act(async () => m.subs.at(-1)!.resolve({ requestId: "r", state: "rejected", code: "UNKNOWN_TARGET" } as BridgeResponse));
    await settle();
    expect(m.host.querySelector('[data-slot="submodule-preview"]')).not.toBeNull();
    expect(m.host.textContent).not.toContain("UNKNOWN_TARGET");
    await m.list(["a.txt", "sub"]);
    expect(m.subs.at(-1)!.payload.viewId).toBe(m.view.getState().view!.viewId);
  });
});

describe("an action of the kept diff", () => {
  test("F3 and Blame wait and find the file again", async () => {
    await m.refresh();
    await key(body(m), "F3");
    await act(async () => button("Blame").click());
    expect(m.sent).toEqual([]);
    const changesId = await m.list(["0.txt", "a.txt"]);
    await m.diff("a.txt");
    expect(m.sent).toEqual([
      ["difftool", { changesId, fileIds: [1] }, "parent-commit"],
      ["blame", { changesId, fileId: 1 }, expect.any(Number)],
    ]);
  });

  test("the lines wait for the new diff and run once on its patch", async () => {
    await m.refresh();
    await pickLines();
    await key(body(m), "r");
    await key(body(m), "r");
    const changesId = await m.list(["0.txt", "a.txt"]);
    expect(m.reviews).toEqual([]);
    // The listing is current, but the kept diff still shows.
    await key(body(m), "r");
    const patchId = await m.diff("a.txt");
    expect(m.reviews).toEqual([expect.objectContaining({ action: "history-revert-lines", changesId, fileId: 1, patchId, hunk: 0 })]);
    expect(m.statuses).toEqual([]);
  });

  test("another blob in the new diff refuses the lines", async () => {
    await m.refresh();
    await pickLines();
    await key(body(m), "r");
    await m.list(["a.txt"]);
    await m.diff("a.txt", "3333333");
    expect([m.reviews, m.statuses]).toEqual([[], [revertReason("stale", "a.txt", true)!]]);
  });

  test("a file that is gone refuses the lines", async () => {
    await m.refresh();
    await pickLines();
    await key(body(m), "r");
    await m.list(["b.txt"]);
    await m.diff("b.txt");
    expect([m.reviews, m.statuses]).toEqual([[], [GONE]]);
  });

  test("another file of the new listing drops the lines", async () => {
    await m.refresh();
    await pickLines();
    await key(body(m), "r");
    await m.list(["a.txt", "b.txt"]);
    await act(async () => row(m, "b.txt").click());
    await m.diff("b.txt");
    expect([m.reviews, m.statuses]).toEqual([[], []]);
  });
});
