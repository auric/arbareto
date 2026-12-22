// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T032 (File tree tab part): the tab strip, T, the reveal on a new commit, and the FR-030 recovery (spec FR-022, FR-024, FR-025, FR-030, FR-032, plan.md D5).

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, useState, type ReactNode } from "react";
import { ReadTreeFileResult, ReadTreeResult } from "../../src/contracts/envelope";
import type { BridgeResponse, OnProgress } from "../../src/frontend/bridge";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { contractChecked, fixtureId } from "./bridge-contract";
import { createFake, oid as fakeOid, stubLayout, TARGET } from "./history-fake";
import { latinKeyCode } from "./key-codes";

printOrigin("../../src/frontend/history/CommitChanges.tsx", import.meta.dir);
printOrigin("../../src/frontend/state/commit-tree.ts", import.meta.dir);
registerDom();
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre data-slot="patch-double">{patch}</pre> }));
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));

const { createRoot } = await import("react-dom/client");
const { CommitChanges, HISTORY_PANES } = await import("../../src/frontend/history/CommitChanges");
const { createHistoryView, createInspection } = await import("../../src/frontend/state/history-view");
const { createCommitTree } = await import("../../src/frontend/state/commit-tree");
const { filterTarget } = await import("../../src/frontend/keyboard/shortcuts");
type Props = import("../../src/frontend/history/CommitChanges").CommitChangesProps;
type HistoryView = import("../../src/frontend/state/history-view").HistoryView;

const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
});
let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
const text = (element: Element | null) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
const key = async (element: Element, k: string) => {
  await act(async () => void element.dispatchEvent(new KeyboardEvent("keydown", { key: k, keyCode: latinKeyCode(k), bubbles: true, cancelable: true })));
  await settle();
};

// ---- The bridge double: every call waits until the test answers it ----

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const P1 = "1".repeat(40);
type Call = { operation: string; payload: Record<string, unknown>; resolve(response: BridgeResponse): void };
function double() {
  const calls: Call[] = [];
  let n = 0;
  const call = (operation: string) => (_target: unknown, payload: Record<string, unknown>, onProgress?: OnProgress) =>
    new Promise<BridgeResponse>((resolve) => {
      const operationId = fixtureId(0x3000 + ++n);
      calls.push({ operation, payload, resolve });
      queueMicrotask(() => onProgress?.({ requestId: "r", operationId, state: "accepted", counters: {} } as never));
    });
  const bridge = contractChecked({
    readCommitChanges: call("readCommitChanges"),
    readCommitFile: call("readCommitFile"),
    readCompareChanges: call("readCompareChanges"),
    readBlame: call("readBlame"),
    readTree: call("readTree"),
    readTreeFile: call("readTreeFile"),
    cancel: () => Promise.resolve({ requestId: null, state: "succeeded" } as BridgeResponse),
  });
  const of = (operation: string) => calls.filter((c) => c.operation === operation);
  return { bridge, calls, of, last: (operation: string) => of(operation).at(-1)! };
}
const ok = (result: unknown): BridgeResponse => ({ requestId: crypto.randomUUID(), state: "succeeded", result }) as BridgeResponse;
const failed = (code: string, state = "failed"): BridgeResponse => ({ requestId: crypto.randomUUID(), state, code }) as BridgeResponse;
async function answer(call: Call, response: BridgeResponse) {
  await act(async () => call.resolve(response));
  await settle();
}

let seq = 0;
const changes = (viewId: string, oid: string, files: { path: string; status?: string; old?: string }[]) => ({
  changesId: fixtureId(0x5000 + ++seq),
  viewId,
  oid,
  parents: [P1],
  base: { kind: "parent", index: 0, oid: P1 },
  files: files.map((f, i) => ({ fileId: i, status: f.status ?? "modified", ...(f.old === undefined ? {} : { score: 90, oldPathBytes: b64(f.old) }), pathBytes: b64(f.path), kind: "file" })),
  completeness: { state: "complete" },
});
// A tree result: the root holds `src`, and `src` holds `app.ts` when the reveal lists it.
function treeResult(oid: string, reveal: boolean, treeId = fixtureId(0x4000 + ++seq)) {
  const root = fixtureId(0x6000 + ++seq);
  const src = fixtureId(0x6000 + ++seq);
  const folders = [
    { folderId: root, pathBytes: "", entries: [{ record: 0, kind: "folder", nameBytes: b64("src") }, { record: 1, kind: "file", nameBytes: b64("README.md") }], completeness: { state: "complete" } },
    ...(reveal ? [{ folderId: src, pathBytes: b64("src"), entries: [{ record: 0, kind: "file", nameBytes: b64("app.ts") }], completeness: { state: "complete" } }] : []),
  ];
  const value = { treeId, oid, folders, ...(reveal ? { revealed: { folderId: src, record: 0 } } : {}) };
  expect(ReadTreeResult.safeParse(value).success).toBe(true);
  return value;
}
const TREE_LIMIT = "This folder is too large for Arbareto to show.";
// A reveal that stops at a `limited` root (data-model §5).
function limitedRoot(oid: string): BridgeResponse {
  const root = fixtureId(0x6000 + ++seq);
  const value = { treeId: fixtureId(0x4000 + ++seq), oid, folders: [{ folderId: root, pathBytes: "", entries: [], completeness: { state: "limited", code: "OUTPUT_LIMIT", reason: "STATUS_LISTING_RECORDS", shown: 0 } }], revealed: { state: "limited", folderId: root } };
  expect(ReadTreeResult.safeParse(value).success).toBe(true);
  return { requestId: crypto.randomUUID(), state: "limited", code: "OUTPUT_LIMIT", result: value } as BridgeResponse;
}
const fileText = (oid: string) => {
  const value = { commit: oid, pathBytes: b64("src/app.ts"), kind: "file", content: b64("x\n"), lines: 1 };
  expect(ReadTreeFileResult.safeParse(value).success).toBe(true);
  return value;
};

async function mount(oid = fakeOid(2), profile: "wide" | "constrained" = "wide") {
  const fake = createFake({ total: 10, loaded: 10 });
  const view: HistoryView = createHistoryView(fake.bridge, TARGET);
  await act(async () => void (await view.open("all", false)));
  const rowOf = (o: string) => Array.from({ length: 10 }, (_, i) => fakeOid(i)).indexOf(o);
  await act(async () => view.select(oid, rowOf(oid), "full"));
  const d = double();
  const inspection = createInspection(d.bridge, TARGET);
  const tree = createCommitTree(d.bridge, TARGET);
  const statuses: string[] = [];
  const paths: [string[], string][] = [];
  // `o` null: the Working directory row, which shows no CommitChanges (Workbench `panelOf`).
  function Host({ o }: { o: string | null }) {
    const [panes, setPanes] = useState(HISTORY_PANES);
    if (o === null) return null;
    const pathTools: Props["paths"] = { filterPaths: [], tree, onStatus: (t) => void statuses.push(t), onPaths: (p, tool) => void paths.push([p, tool]) };
    return <CommitChanges inspection={inspection} view={view} oid={o} profile={profile} panes={panes} onPanes={(next) => setPanes((p) => ({ ...p, ...next }))} onTrust={async () => true} onBlame={() => {}} paths={pathTools} />;
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<Host o={oid} />));
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await settle();
  const viewId = view.getState().view!.viewId;
  const select = async (o: string) => {
    await act(async () => view.select(o, rowOf(o), "full"));
    await act(async () => root.render(<Host o={o} />));
    await settle();
  };
  const show = async (o: string | null) => {
    await act(async () => root.render(<Host o={o} />));
    await settle();
  };
  return { host, view, viewId, d, tree, statuses, paths, select, show };
}
const tabs = (host: Element) => [...host.querySelectorAll<HTMLElement>('[role="tab"]')];
const fileRow = (host: Element, label: string) => [...host.querySelectorAll<HTMLElement>('[data-slot="changed-files"] [role="treeitem"]')].find((e) => (e.getAttribute("aria-label") ?? "").startsWith(label))!;
const liveRegion = (host: Element) => host.querySelector('[data-slot="file-tree"] [role="status"]');
const treeItems = (host: Element) => [...host.querySelectorAll<HTMLElement>('[data-slot="file-tree"] [role="treeitem"]')].map((e) => e.getAttribute("aria-label") ?? text(e));
const LISTING = [{ path: "src/app.ts" }, { path: "old.ts", status: "deleted" }];
async function listed(m: Awaited<ReturnType<typeof mount>>, oid = fakeOid(2)) {
  await answer(m.d.last("readCommitChanges"), ok(changes(m.viewId, oid, LISTING)));
}

describe("the tab strip and T (spec FR-022, FR-024)", () => {
  test("the strip shows Changed files (<n>) and File tree; one Tab stop; the File tree tab loads the tree of the commit", async () => {
    const m = await mount();
    await listed(m);
    expect(tabs(m.host).map(text)).toEqual(["Changed files (2)", "File tree"]);
    expect(tabs(m.host).map((t) => t.getAttribute("aria-selected"))).toEqual(["true", "false"]);
    expect(tabs(m.host).map((t) => t.tabIndex)).toEqual([0, -1]);
    await key(tabs(m.host)[0]!, "ArrowRight");
    expect(tabs(m.host).map((t) => t.getAttribute("aria-selected"))).toEqual(["false", "true"]);
    expect(document.activeElement).toBe(tabs(m.host)[1]!);
    expect(m.d.of("readTree").map((c) => c.payload)).toEqual([{ viewId: m.viewId, oid: fakeOid(2) }]);
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), false)));
    expect(treeItems(m.host)).toEqual(["src", "README.md"]);
    expect(m.host.querySelector('[data-slot="changed-files"]')).toBeNull();
  });

  test("T on a file row switches the tab and reveals the path; T on a deleted row refuses with the D9 text and reads nothing", async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "old.ts"), "t");
    expect(m.statuses).toEqual(["This file is not in this commit."]);
    expect(m.d.of("readTree").length).toBe(0);
    await key(fileRow(m.host, "app.ts"), "t");
    expect(m.d.of("readTree").map((c) => c.payload)).toEqual([{ viewId: m.viewId, oid: fakeOid(2), reveal: "src/app.ts" }]);
    expect(tabs(m.host)[1]!.getAttribute("aria-selected")).toBe("true");
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    expect(treeItems(m.host)).toEqual(["src", "app.ts", "README.md"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("app.ts");
  });

  test("T, F, and H do nothing inside the File tree; Ctrl+F there keeps the History filter target", async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "app.ts"), "t");
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    const reads = m.d.calls.length;
    for (const k of ["t", "f", "h"]) await key(document.activeElement!, k);
    expect(m.d.calls.length).toBe(reads);
    expect(m.paths).toEqual([]);
    expect(filterTarget("history", document.activeElement)).toBe("history");
  });

  test("a new commit while the File tree shows loads its tree with the current path as reveal; the History list keeps the focus", async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "app.ts"), "t");
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    await answer(m.d.last("readTreeFile"), ok(fileText(fakeOid(2))));
    // The History list stand-in: ArrowDown there selects the next commit (plan.md D5: only T moves the focus).
    const list = document.body.appendChild(document.createElement("div"));
    unmounts.push(async () => list.remove());
    list.tabIndex = 0;
    await act(async () => list.focus());
    await m.select(fakeOid(3));
    expect(m.d.last("readTree").payload).toEqual({ viewId: m.viewId, oid: fakeOid(3), reveal: "src/app.ts" });
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(3), true)));
    expect(m.host.querySelector('[role="treeitem"][aria-selected="true"]')?.getAttribute("aria-label")).toBe("app.ts");
    expect(document.activeElement).toBe(list);
  });

  test("a new commit whose root is too large shows the Tree limit text; the History list keeps the focus (tasks.md T073)", async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "app.ts"), "t");
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    await answer(m.d.last("readTreeFile"), ok(fileText(fakeOid(2))));
    const list = document.body.appendChild(document.createElement("div"));
    unmounts.push(async () => list.remove());
    list.tabIndex = 0;
    await act(async () => list.focus());
    await m.select(fakeOid(3));
    await answer(m.d.last("readTree"), limitedRoot(fakeOid(3)));
    expect(treeItems(m.host)).toEqual([TREE_LIMIT]);
    expect(document.activeElement).toBe(list);
  });

  test("T on a commit whose root is too large moves the focus to the Tree limit row (spec FR-024, tasks.md T073)", async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "app.ts"), "t");
    await answer(m.d.last("readTree"), limitedRoot(fakeOid(2)));
    expect(treeItems(m.host)).toEqual([TREE_LIMIT]);
    expect(document.activeElement?.getAttribute("aria-label") ?? text(document.activeElement)).toBe(TREE_LIMIT);
  });

  test("the tabs name their panel; Home and End move between the tabs", async () => {
    const m = await mount();
    await listed(m);
    const panel = () => m.host.querySelector<HTMLElement>('[role="tabpanel"]')!;
    const nameOf = (element: HTMLElement) => text(document.getElementById(element.getAttribute("aria-labelledby")!));
    expect(panel().dataset.slot).toBe("changed-files");
    expect(nameOf(panel())).toBe("Changed files (2)");
    expect(tabs(m.host)[0]!.getAttribute("aria-controls")).toBe(panel().id);
    await key(tabs(m.host)[0]!, "End");
    expect(panel().dataset.slot).toBe("file-tree");
    expect(nameOf(panel())).toBe("File tree");
    expect(tabs(m.host)[1]!.getAttribute("aria-controls")).toBe(panel().id);
    expect(tabs(m.host)[0]!.hasAttribute("aria-controls")).toBe(false);
    await key(tabs(m.host)[1]!, "Home");
    expect(panel().dataset.slot).toBe("changed-files");
    expect(document.activeElement).toBe(tabs(m.host)[0]!);
  });

  test("the File tree that mounts again on the same commit after the Working directory row keeps the focus where it is (plan.md D5)", async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "app.ts"), "t");
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    await answer(m.d.last("readTreeFile"), ok(fileText(fakeOid(2))));
    expect(document.activeElement?.getAttribute("aria-label")).toBe("app.ts");
    const list = document.body.appendChild(document.createElement("div"));
    unmounts.push(async () => list.remove());
    list.tabIndex = 0;
    await act(async () => list.focus());
    await m.show(null);
    await m.show(fakeOid(2));
    expect(treeItems(m.host)).toEqual(["src", "app.ts", "README.md"]);
    expect(document.activeElement).toBe(list);
  });

  test("after T, Home and End on the tabs keep the focus on the File tree tab (spec FR-028)", async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "app.ts"), "t");
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    await answer(m.d.last("readTreeFile"), ok(fileText(fakeOid(2))));
    await key(tabs(m.host)[1]!, "Home");
    expect(document.activeElement).toBe(tabs(m.host)[0]!);
    await key(tabs(m.host)[0]!, "End");
    expect(treeItems(m.host)).toEqual(["src", "app.ts", "README.md"]);
    expect(document.activeElement).toBe(tabs(m.host)[1]!);
  });

  test("two commit steps with no reply between keep the path: the last readTree reveals it and an absent reveal shows Path missing (spec FR-025)", async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "app.ts"), "t");
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    await answer(m.d.last("readTreeFile"), ok(fileText(fakeOid(2))));
    await m.select(fakeOid(3));
    await m.select(fakeOid(4));
    expect(m.d.of("readTree").map((c) => c.payload).slice(1)).toEqual([
      { viewId: m.viewId, oid: fakeOid(3), reveal: "src/app.ts" },
      { viewId: m.viewId, oid: fakeOid(4), reveal: "src/app.ts" },
    ]);
    await answer(m.d.last("readTree"), ok({ ...treeResult(fakeOid(4), false), revealed: "absent" }));
    expect(text(liveRegion(m.host))).toBe("src/app.ts is not in this commit.");
  });

  test("a failed readTree keeps the path: the next commit step reveals it (spec FR-025)", async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "app.ts"), "t");
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    await answer(m.d.last("readTreeFile"), ok(fileText(fakeOid(2))));
    await m.select(fakeOid(3));
    await answer(m.d.last("readTree"), failed("UNKNOWN_TARGET", "rejected"));
    expect(text(m.host)).toContain("Arbareto cannot read the changed files: UNKNOWN_TARGET.");
    await m.select(fakeOid(4));
    expect(m.d.last("readTree").payload).toEqual({ viewId: m.viewId, oid: fakeOid(4), reveal: "src/app.ts" });
  });

  test("after an absent commit, the next commit that holds the T path reveals and selects it; the History list keeps the focus (spec FR-025, tasks.md T074)", async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "app.ts"), "t");
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    await answer(m.d.last("readTreeFile"), ok(fileText(fakeOid(2))));
    const list = document.body.appendChild(document.createElement("div"));
    unmounts.push(async () => list.remove());
    list.tabIndex = 0;
    await act(async () => list.focus());
    await m.select(fakeOid(3));
    expect(m.d.last("readTree").payload).toEqual({ viewId: m.viewId, oid: fakeOid(3), reveal: "src/app.ts" });
    await answer(m.d.last("readTree"), ok({ ...treeResult(fakeOid(3), false), revealed: "absent" }));
    expect(treeItems(m.host)).toEqual(["src", "README.md"]);
    expect(text(liveRegion(m.host))).toBe("src/app.ts is not in this commit.");
    expect(document.activeElement).toBe(list);
    await m.select(fakeOid(4));
    expect(m.d.last("readTree").payload).toEqual({ viewId: m.viewId, oid: fakeOid(4), reveal: "src/app.ts" });
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(4), true)));
    expect(m.host.querySelector('[role="treeitem"][aria-selected="true"]')?.getAttribute("aria-label")).toBe("app.ts");
    expect(document.activeElement).toBe(list);
  });

  test("a closed File tree tab ends the T path: after an absent commit, the tab that opens again reveals nothing (tasks.md T074)", async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "app.ts"), "t");
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    await answer(m.d.last("readTreeFile"), ok(fileText(fakeOid(2))));
    await m.select(fakeOid(3));
    await answer(m.d.last("readTree"), ok({ ...treeResult(fakeOid(3), false), revealed: "absent" }));
    await key(tabs(m.host)[1]!, "Home");
    expect(m.tree.getState().tab).toBe("changed");
    await m.select(fakeOid(4));
    await listed(m, fakeOid(4));
    const reads = m.d.of("readTree").length;
    await key(tabs(m.host)[0]!, "End");
    expect(m.d.of("readTree").length).toBe(reads + 1);
    expect(m.d.last("readTree").payload).toEqual({ viewId: m.viewId, oid: fakeOid(4) });
  });

  test("a tree selection after T becomes the reveal target: after an absent commit, the next commit that holds it reveals and selects it (tasks.md T074)", async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "app.ts"), "t");
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    await answer(m.d.last("readTreeFile"), ok(fileText(fakeOid(2))));
    const readme = [...m.host.querySelectorAll<HTMLElement>('[data-slot="file-tree"] [role="treeitem"]')].find((e) => e.getAttribute("aria-label") === "README.md")!;
    await act(async () => readme.click());
    await settle();
    await m.select(fakeOid(3));
    expect(m.d.last("readTree").payload).toEqual({ viewId: m.viewId, oid: fakeOid(3), reveal: "README.md" });
    await answer(m.d.last("readTree"), ok({ ...treeResult(fakeOid(3), false), revealed: "absent" }));
    expect(text(liveRegion(m.host))).toBe("README.md is not in this commit.");
    await m.select(fakeOid(4));
    expect(m.d.last("readTree").payload).toEqual({ viewId: m.viewId, oid: fakeOid(4), reveal: "README.md" });
    const tree = treeResult(fakeOid(4), false);
    const withReadme = { ...tree, revealed: { folderId: tree.folders[0]!.folderId, record: 1 } };
    expect(ReadTreeResult.safeParse(withReadme).success).toBe(true);
    await answer(m.d.last("readTree"), ok(withReadme));
    expect(m.host.querySelector('[role="treeitem"][aria-selected="true"]')?.getAttribute("aria-label")).toBe("README.md");
  });

  test("a closed File tree tab ends a target from the tree selection: the tab that opens again on the next commit reveals nothing (tasks.md T074)", async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "app.ts"), "t");
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    await answer(m.d.last("readTreeFile"), ok(fileText(fakeOid(2))));
    const readme = [...m.host.querySelectorAll<HTMLElement>('[data-slot="file-tree"] [role="treeitem"]')].find((e) => e.getAttribute("aria-label") === "README.md")!;
    await act(async () => readme.click());
    await settle();
    await key(tabs(m.host)[1]!, "Home");
    expect(m.tree.getState().tab).toBe("changed");
    await m.select(fakeOid(3));
    await listed(m, fakeOid(3));
    const reads = m.d.of("readTree").length;
    await key(tabs(m.host)[0]!, "End");
    expect(m.d.of("readTree").length).toBe(reads + 1);
    expect(m.d.last("readTree").payload).toEqual({ viewId: m.viewId, oid: fakeOid(3) });
  });

  test("a Reveal limit result ends the reveal target: the next commit step sends no reveal (tasks.md T074)", async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "app.ts"), "t");
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    await answer(m.d.last("readTreeFile"), ok(fileText(fakeOid(2))));
    // A commit step sends no `focus`, so only the reveal-limit rule ends the target here.
    await m.select(fakeOid(3));
    expect(m.d.last("readTree").payload).toEqual({ viewId: m.viewId, oid: fakeOid(3), reveal: "src/app.ts" });
    const limit = { requestId: crypto.randomUUID(), state: "failed", code: "OUTPUT_LIMIT", result: { reason: "FILE_TREE_REVEAL_DEPTH" } } as BridgeResponse;
    await answer(m.d.last("readTree"), limit);
    expect(m.d.last("readTree").payload).toEqual({ viewId: m.viewId, oid: fakeOid(3) });
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(3), false)));
    expect(text(m.host)).toContain("src/app.ts has more than 64 folder levels. Arbareto cannot reveal it.");
    await m.select(fakeOid(4));
    expect(m.d.last("readTree").payload).toEqual({ viewId: m.viewId, oid: fakeOid(4) });
  });

  test("an absent T reveal keeps the T path after the tree fails: the next commit step reveals it (tasks.md T074)", async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "app.ts"), "t");
    await answer(m.d.last("readTree"), ok({ ...treeResult(fakeOid(2), false), revealed: "absent" }));
    // The folder read of src fails with UNKNOWN_TARGET twice: first the reload, then the failure state.
    const src = () => `${m.tree.getState().tree!.root}:0`;
    await act(async () => void m.tree.toggle(src()));
    await answer(m.d.last("readTree"), failed("UNKNOWN_TARGET", "rejected"));
    // Plan.md D5: the reload reveals the current path, which is the T path here.
    expect(m.d.last("readTree").payload).toEqual({ viewId: m.viewId, oid: fakeOid(2), reveal: "src/app.ts" });
    await answer(m.d.last("readTree"), ok({ ...treeResult(fakeOid(2), false), revealed: "absent" }));
    await act(async () => void m.tree.toggle(src()));
    await answer(m.d.last("readTree"), failed("UNKNOWN_TARGET", "rejected"));
    expect(text(liveRegion(m.host))).toContain("Arbareto cannot read the changed files: UNKNOWN_TARGET.");
    await m.select(fakeOid(3));
    expect(m.d.last("readTree").payload).toEqual({ viewId: m.viewId, oid: fakeOid(3), reveal: "src/app.ts" });
  });

  test("a reset during a load keeps no path: the next load reveals nothing", async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "app.ts"), "t");
    expect(m.d.last("readTree").payload).toEqual({ viewId: m.viewId, oid: fakeOid(2), reveal: "src/app.ts" });
    await act(async () => m.tree.reset());
    await act(async () => m.tree.setTab("tree"));
    await settle();
    expect(m.d.of("readTree").length).toBe(2);
    expect(m.d.last("readTree").payload).toEqual({ viewId: m.viewId, oid: fakeOid(2) });
  });

  test("the File tree and the content pane show Loading… while their read is pending", async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "app.ts"), "t");
    const treeSlot = () => m.host.querySelector('[data-slot="file-tree"]');
    const content = () => m.host.querySelector('[data-slot="tree-file"]');
    expect(text(treeSlot())).toContain("Loading…");
    expect(treeItems(m.host)).toEqual([]);
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    expect(treeItems(m.host)).toEqual(["src", "app.ts", "README.md"]);
    expect(text(treeSlot())).not.toContain("Loading…");
    expect(text(content())).toContain("Loading…");
    await answer(m.d.last("readTreeFile"), ok(fileText(fakeOid(2))));
    expect(text(content())).not.toContain("Loading…");
    expect(content()!.querySelector('[aria-label="File content"]')).not.toBeNull();
  });
});

describe("the constrained window profile (spec Assumptions, 005 FR-005)", () => {
  test("the tab strip, T, and the File tree stay usable", async () => {
    const m = await mount(fakeOid(2), "constrained");
    await listed(m);
    expect(tabs(m.host).map(text)).toEqual(["Changed files (2)", "File tree"]);
    await key(fileRow(m.host, "app.ts"), "t");
    expect(m.d.last("readTree").payload).toEqual({ viewId: m.viewId, oid: fakeOid(2), reveal: "src/app.ts" });
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    expect(treeItems(m.host)).toEqual(["src", "app.ts", "README.md"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("app.ts");
  });
});

describe("the FR-030 recovery (plan.md D5)", () => {
  const opened = async () => {
    const m = await mount();
    await listed(m);
    await key(fileRow(m.host, "app.ts"), "t");
    return m;
  };

  test("REPOSITORY_CHANGED sends one new readTree with the reveal; a second one shows the failure state and reads no more", async () => {
    const m = await opened();
    await answer(m.d.last("readTree"), failed("REPOSITORY_CHANGED", "rejected"));
    expect(m.d.of("readTree").map((c) => c.payload)).toEqual([
      { viewId: m.viewId, oid: fakeOid(2), reveal: "src/app.ts" },
      { viewId: m.viewId, oid: fakeOid(2), reveal: "src/app.ts" },
    ]);
    await answer(m.d.last("readTree"), failed("REPOSITORY_CHANGED", "rejected"));
    expect(m.d.of("readTree").length).toBe(2);
    expect(text(m.host)).toContain("Arbareto cannot read the changed files: REPOSITORY_CHANGED.");
  });

  test("UNKNOWN_TARGET from readTree {viewId, oid} shows the failure state and reads no more", async () => {
    const m = await opened();
    await answer(m.d.last("readTree"), failed("UNKNOWN_TARGET", "rejected"));
    expect(m.d.of("readTree").length).toBe(1);
    expect(text(m.host)).toContain("Arbareto cannot read the changed files: UNKNOWN_TARGET.");
  });

  test("UNKNOWN_TARGET on readTreeFile with no readTree pending reloads with the reveal and shows Tree reloaded; a second UNKNOWN_TARGET after the reload shows the failure state and reads nothing", async () => {
    const m = await opened();
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    await answer(m.d.last("readTreeFile"), failed("UNKNOWN_TARGET", "rejected"));
    expect(m.d.of("readTree").map((c) => c.payload).at(-1)).toEqual({ viewId: m.viewId, oid: fakeOid(2), reveal: "src/app.ts" });
    // Review T042 finding 3: one polite live region holds the notice and the failure line. It exists before the texts.
    expect(liveRegion(m.host)).not.toBeNull();
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    expect(text(liveRegion(m.host))).toBe("The tree of this commit is no longer loaded. Arbareto loaded it again.");
    expect(treeItems(m.host)).toEqual(["src", "app.ts", "README.md"]);
    const reads = m.d.calls.length;
    await answer(m.d.last("readTreeFile"), failed("UNKNOWN_TARGET", "rejected"));
    expect(m.d.calls.length).toBe(reads);
    expect(m.d.of("readTree").length).toBe(2);
    expect(text(liveRegion(m.host))).toContain("Arbareto cannot read the changed files: UNKNOWN_TARGET.");
  });

  test("a reload whose reveal is absent shows Path missing; a second UNKNOWN_TARGET then shows the failure state and reads nothing (review T042 finding 4)", async () => {
    const m = await opened();
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    await answer(m.d.last("readTreeFile"), failed("UNKNOWN_TARGET", "rejected"));
    const absent = { ...treeResult(fakeOid(2), false), revealed: "absent" };
    expect(ReadTreeResult.safeParse(absent).success).toBe(true);
    await answer(m.d.last("readTree"), ok(absent));
    expect(text(liveRegion(m.host))).toBe("src/app.ts is not in this commit.");
    const readme = [...m.host.querySelectorAll<HTMLElement>('[data-slot="file-tree"] [role="treeitem"]')].find((e) => e.getAttribute("aria-label") === "README.md")!;
    await act(async () => readme.click());
    await settle();
    const reads = m.d.calls.length;
    await answer(m.d.last("readTreeFile"), failed("UNKNOWN_TARGET", "rejected"));
    expect(m.d.calls.length).toBe(reads);
    expect(m.d.of("readTree").length).toBe(2);
    expect(text(liveRegion(m.host))).toContain("Arbareto cannot read the changed files: UNKNOWN_TARGET.");
    expect(text(m.host)).not.toContain("Loading…");
  });

  test("a reload whose reveal passes the depth limit shows Reveal limit; a second UNKNOWN_TARGET then shows the failure state and sends no third readTree (tasks.md T058)", async () => {
    const m = await opened();
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), true)));
    await answer(m.d.last("readTreeFile"), failed("UNKNOWN_TARGET", "rejected"));
    await answer(m.d.last("readTree"), { requestId: crypto.randomUUID(), state: "failed", code: "OUTPUT_LIMIT", result: { reason: "FILE_TREE_REVEAL_DEPTH" } } as BridgeResponse);
    expect(m.d.last("readTree").payload).toEqual({ viewId: m.viewId, oid: fakeOid(2) });
    await answer(m.d.last("readTree"), ok(treeResult(fakeOid(2), false)));
    expect(text(liveRegion(m.host))).toBe("src/app.ts has more than 64 folder levels. Arbareto cannot reveal it.");
    await act(async () => void m.tree.toggle(`${m.tree.getState().tree!.root}:0`));
    const reads = m.d.calls.length;
    await answer(m.d.last("readTree"), failed("UNKNOWN_TARGET", "rejected"));
    expect(m.d.calls.length).toBe(reads);
    expect(text(liveRegion(m.host))).toContain("Arbareto cannot read the changed files: UNKNOWN_TARGET.");
  });

  test("late responses of an older readTree and of a read on an older tree change nothing and show no text", async () => {
    const m = await opened();
    const first = m.d.last("readTree");
    await m.select(fakeOid(3));
    const second = m.d.last("readTree");
    expect(second).not.toBe(first);
    expect([first.payload, second.payload]).toEqual([{ viewId: m.viewId, oid: fakeOid(2), reveal: "src/app.ts" }, { viewId: m.viewId, oid: fakeOid(3), reveal: "src/app.ts" }]);
    await answer(first, ok(treeResult(fakeOid(2), true)));
    expect(treeItems(m.host)).toEqual([]);
    await answer(second, ok(treeResult(fakeOid(3), true)));
    expect(treeItems(m.host)).toEqual(["src", "app.ts", "README.md"]);
    const content = m.d.last("readTreeFile");
    await m.select(fakeOid(4));
    const reads = m.d.calls.length;
    await answer(content, failed("UNKNOWN_TARGET", "rejected"));
    await answer(first, failed("UNKNOWN_TARGET", "rejected"));
    expect(m.d.calls.length).toBe(reads);
    expect(text(m.host)).not.toContain("Arbareto loaded it again.");
    expect(text(m.host)).not.toContain("UNKNOWN_TARGET");
  });
});
