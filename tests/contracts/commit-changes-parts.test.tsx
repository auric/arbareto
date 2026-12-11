// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T052: guards for the CommitChanges split (plan.md D5, user decision U-3 option A).
// History keeps its list, diff, 012 row menu, HistoryConfirm, and line actions. A stash part reads through a constant view ID and shows no 012 action.

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, useState, type ComponentType, type ReactNode } from "react";
import type { BridgeResponse, OnProgress } from "../../src/frontend/bridge";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { contractChecked, fixtureId } from "./bridge-contract";
import { createFake, oid as fakeOid, stubLayout, TARGET } from "./history-fake";

printOrigin("../../src/frontend/history/CommitChanges.tsx", import.meta.dir);
printOrigin("../../src/frontend/state/history-view.ts", import.meta.dir);
registerDom();

// The PatchView double shows whether the diff got the 012 hunk and line actions. Pierre needs the Vite build (T160).
mock.module("../../src/frontend/changes/PatchView", () => ({
  default: (props: Record<string, unknown>) => (
    <pre data-slot="patch-double" data-hunk-action={String(props.hunkAction !== undefined)} data-lines={String(props.onLines !== undefined)}>
      {props.patch as string}
    </pre>
  ),
}));
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));

const { createRoot } = await import("react-dom/client");
const changes = await import("../../src/frontend/history/CommitChanges");
const { CommitChanges, HISTORY_PANES } = changes;
const { createHistoryView, createInspection } = await import("../../src/frontend/state/history-view");
type Inspection = import("../../src/frontend/state/history-view").Inspection;
type HistoryRevert = import("../../src/frontend/history/CommitChanges").HistoryRevert;

/** The D5 parts. A missing export fails the case that needs it. */
function parts() {
  const p = changes as unknown as Record<string, unknown>;
  for (const name of ["useCommitChanges", "ChangedFilesList", "ChangesDiff"]) if (typeof p[name] !== "function") throw new Error(`CommitChanges.tsx exports no ${name}`);
  return p as unknown as { useCommitChanges(inspection: Inspection, view: { subscribe(listener: () => void): () => void; readView(oid: string, others: boolean): string | null }, oid: string): unknown; ChangedFilesList: ComponentType<Record<string, unknown>>; ChangesDiff: ComponentType<Record<string, unknown>> };
}

const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
});
let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());

let rerender: (node: ReactNode) => Promise<void> = async () => {};
async function show(node: ReactNode) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  rerender = async (next) => {
    await act(async () => root.render(next));
    await settle();
  };
  await act(async () => root.render(node));
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await settle();
  return host;
}
const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
const text = (element: Element) => (element.textContent ?? "").replace(/\s+/g, " ").trim();

// ---- The inspection bridge double (pattern inspection-history.test.tsx) ----

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const P1 = "1".repeat(40);
type Call = { operation: string; payload: Record<string, unknown>; resolve(response: BridgeResponse): void };
function inspectionDouble() {
  const calls: Call[] = [];
  let n = 0;
  const call = (operation: string) => (_target: unknown, payload: Record<string, unknown>, onProgress?: OnProgress) =>
    new Promise<BridgeResponse>((resolve) => {
      const operationId = fixtureId(0x3100 + ++n);
      calls.push({ operation, payload, resolve });
      queueMicrotask(() => onProgress?.({ requestId: "r", operationId, state: "accepted", counters: {} } as never));
    });
  const bridge = contractChecked({
    readCommitChanges: call("readCommitChanges"),
    readCommitFile: call("readCommitFile"),
    readBlame: call("readBlame"),
    cancel: () => Promise.resolve({ requestId: null, state: "succeeded" } as BridgeResponse),
  });
  const pending = (operation: string) => {
    const found = calls.filter((c) => c.operation === operation).at(-1);
    if (found === undefined) throw new Error(`no ${operation} call`);
    return found;
  };
  return { bridge, calls, pending };
}
const succeeded = (result: unknown): BridgeResponse => ({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "succeeded", repositoryGeneration: 1, result }) as BridgeResponse;
async function answer(call: Call, response: BridgeResponse) {
  await act(async () => call.resolve(response));
  await settle();
}
const PATCH = "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n+new\n";
let seq = 0;
function changesResult(viewId: string, oid: string, paths: string[]) {
  return {
    changesId: fixtureId(0x5100 + ++seq),
    viewId,
    oid,
    parents: [P1],
    base: { kind: "parent", index: 0, oid: P1 },
    files: paths.map((path, fileId) => ({ fileId, status: "modified", pathBytes: b64(path), kind: "file" })),
    completeness: { state: "complete" },
  };
}
const fileResult = (changesId: string, fileId: number) => ({ changesId, fileId, patchId: fixtureId(0x5900 + fileId), facts: {}, binary: false, patch: b64(PATCH), completeness: { state: "complete" } });

/** Answers the newest `readCommitChanges` with `paths`, then the first `readCommitFile`. Returns the `changesId`. */
async function serve(double: ReturnType<typeof inspectionDouble>, paths: string[]): Promise<string> {
  const call = double.pending("readCommitChanges");
  const result = changesResult(call.payload.viewId as string, call.payload.oid as string, paths);
  await answer(call, succeeded(result));
  await answer(double.pending("readCommitFile"), succeeded(fileResult(result.changesId, 0)));
  return result.changesId;
}

const treeItems = (host: ParentNode) => [...host.querySelectorAll<HTMLElement>('[data-slot="changed-files"] [role="treeitem"]')].map((e) => e.getAttribute("aria-label"));
const patch = (host: ParentNode) => host.querySelector<HTMLElement>('[data-slot="history-diff"] [data-slot="patch-double"]');
const menuLabels = () => [...document.querySelectorAll('[role="menu"] [role="menuitem"] [data-slot="menu-label"]')].map((e) => text(e));
async function rightClick(element: Element) {
  await act(async () => void element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })));
  await settle();
}
function row(host: ParentNode, label: string): HTMLElement {
  const found = [...host.querySelectorAll<HTMLElement>('[data-slot="changed-files"] [role="treeitem"]')].filter((e) => e.getAttribute("aria-label")?.startsWith(`${label}, `));
  if (found.length !== 1) throw new Error(`expected one row "${label}", found ${found.length}`);
  return found[0]!;
}

// ---- History (CommitChanges composes the parts) ----

async function mountHistory(revert?: HistoryRevert, paths = ["a.txt", "b.txt"]) {
  const fake = createFake({ total: 10, loaded: 10 });
  const view = createHistoryView(fake.bridge, TARGET);
  await act(async () => void (await view.open("all", false)));
  const oid = fakeOid(2);
  await act(async () => view.select(oid, 2, "full"));
  const double = inspectionDouble();
  const inspection = createInspection(double.bridge, TARGET);
  function WithPanes({ profile = "wide" }: { profile?: "wide" | "constrained" }) {
    const [panes, setPanes] = useState(HISTORY_PANES);
    return <CommitChanges inspection={inspection} view={view} oid={oid} profile={profile} onTrust={async () => true} onBlame={() => {}} panes={panes} onPanes={(next) => setPanes((p) => ({ ...p, ...next }))} revert={revert} />;
  }
  const host = await show(<WithPanes />);
  const changesId = await serve(double, paths);
  return { host, double, changesId, viewId: view.getState().view!.viewId, profile: (profile: "wide" | "constrained") => rerender(<WithPanes profile={profile} />) };
}

function revertStub() {
  const reviews: unknown[] = [];
  const revert: HistoryRevert = {
    reason: null,
    quiet: false,
    review: async (payload) => (reviews.push(payload), { token: fixtureId(0x5a00), plan: { commit: fakeOid(2), base: P1, parent: null, outside: false, count: 1, paths: [b64("a.txt")], added: 0, deleted: 0, renamed: 0, unchanged: 0 } }),
    run: async () => null,
    onStatus: () => {},
  };
  return { revert, reviews };
}

describe("History keeps the composed regions (plan.md D5, 005 and 012 guards)", () => {
  test("the list, the splitter, and the diff of the first file", async () => {
    const m = await mountHistory();
    expect(m.double.calls.filter((c) => c.operation === "readCommitChanges").map((c) => c.payload.viewId)).toEqual([m.viewId]);
    expect(text(m.host.querySelector('[data-slot="changed-files"] h3')!)).toBe("Changed files (2)");
    expect(treeItems(m.host)).toEqual(["a.txt, modified", "b.txt, modified"]);
    expect([...m.host.querySelectorAll('[role="separator"]')].map((s) => s.getAttribute("aria-label"))).toEqual(["Resize changed files"]);
    expect(patch(m.host)?.textContent).toBe(PATCH);
  });

  test("the 012 row menu and the hunk and line actions", async () => {
    const m = await mountHistory(revertStub().revert);
    expect(patch(m.host)?.getAttribute("data-hunk-action")).toBe("true");
    expect(patch(m.host)?.getAttribute("data-lines")).toBe("true");
    await rightClick(row(m.host, "a.txt"));
    // Feature 013 T060: the 013 tool groups replace "Copy path". This mount gives no file tools, so the destructive group stays alone.
    expect(menuLabels()).toEqual(["Revert this commit's change…", "Cherry-pick this commit's change…", "Reset file to the version before this commit…", "Reset file to the version in this commit…"]);
  });

  test("the filter text and the shown rows survive a profile change", async () => {
    const m = await mountHistory(revertStub().revert, ["src/a.txt", "src/b.txt", "docs/c.txt"]);
    const filter = () => m.host.querySelector<HTMLInputElement>('input[aria-label="Filter files"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(filter(), "a.txt");
      filter().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    const before = treeItems(m.host);
    expect(before).toEqual(["src, 2", "a.txt, modified"]);
    await m.profile("constrained");
    expect([filter().value, ...treeItems(m.host)]).toEqual(["a.txt", ...before]);
  });

  test("a row menu action reviews the listing and opens HistoryConfirm", async () => {
    const stub = revertStub();
    const m = await mountHistory(stub.revert);
    await rightClick(row(m.host, "a.txt"));
    const item = [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find((e) => text(e).startsWith("Revert this commit's change…"));
    if (item === undefined) throw new Error("no revert item");
    await act(async () => item.click());
    await settle();
    expect(stub.reviews).toEqual([{ action: "history-revert-files", changesId: m.changesId, fileIds: [0] }]);
    expect(document.querySelector('[role="alertdialog"]') !== null).toBe(true);
  });
});

// ---- Stash parts (U-3 option A: the parts read through a constant view ID) ----

const STASH_VIEW = fixtureId(0x5b01);
const OTHER_VIEW = fixtureId(0x5b02);
const W = "c".repeat(40);
const fixed = (viewId: string) => ({ subscribe: () => () => {}, readView: () => viewId });
const STASH_SOURCE = fixed(STASH_VIEW);
const OTHER_SOURCE = fixed(OTHER_VIEW);

function StashPart({ inspection, source, diff = true }: { inspection: Inspection; source: ReturnType<typeof fixed>; diff?: boolean }) {
  const { useCommitChanges, ChangedFilesList, ChangesDiff } = parts();
  const model = useCommitChanges(inspection, source, W);
  return (
    <>
      <ChangedFilesList model={model} profile="wide" onTrust={async () => true} panes={HISTORY_PANES} onPanes={() => {}} />
      {diff ? <ChangesDiff model={model} onBlame={() => {}} /> : null}
    </>
  );
}

describe("stash parts (plan.md D5)", () => {
  test("a list part and a diff part read through a constant view ID", async () => {
    parts();
    const double = inspectionDouble();
    const host = await show(<StashPart inspection={createInspection(double.bridge, TARGET)} source={STASH_SOURCE} />);
    const call = double.pending("readCommitChanges");
    expect({ viewId: call.payload.viewId, oid: call.payload.oid, parent: call.payload.parent }).toEqual({ viewId: STASH_VIEW, oid: W, parent: 0 });
    await serve(double, ["x.txt"]);
    expect(treeItems(host)).toEqual(["x.txt, modified"]);
    expect(patch(host)?.textContent).toBe(PATCH);
  });

  test("a stash part with no revert prop shows no 012 action", async () => {
    parts();
    const double = inspectionDouble();
    const host = await show(<StashPart inspection={createInspection(double.bridge, TARGET)} source={STASH_SOURCE} />);
    await serve(double, ["a.txt", "b.txt"]);
    expect(patch(host)?.getAttribute("data-hunk-action")).toBe("false");
    expect(patch(host)?.getAttribute("data-lines")).toBe("false");
    await rightClick(row(host, "a.txt"));
    expect(document.querySelector('[role="menu"]') === null).toBe(true);
    expect(document.querySelector('[role="alertdialog"]') === null).toBe(true);
  });

  test("two list parts with their own inspections stay readable at once", async () => {
    parts();
    const a = inspectionDouble();
    const b = inspectionDouble();
    const host = await show(
      <>
        <StashPart inspection={createInspection(a.bridge, TARGET)} source={STASH_SOURCE} diff={false} />
        <StashPart inspection={createInspection(b.bridge, TARGET)} source={OTHER_SOURCE} />
      </>,
    );
    expect([a.pending("readCommitChanges").payload.viewId, b.pending("readCommitChanges").payload.viewId]).toEqual([STASH_VIEW, OTHER_VIEW]);
    await answer(a.pending("readCommitChanges"), succeeded(changesResult(STASH_VIEW, W, ["a.txt"])));
    await serve(b, ["b.txt", "c.txt"]);
    expect(treeItems(host)).toEqual(["a.txt, modified", "b.txt, modified", "c.txt, modified"]);
    expect(host.querySelectorAll('[data-slot="history-diff"]').length).toBe(1);
  });
});
