// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T032 (file list part): the sticky file, the rename notice, and the paths that F and H take (spec FR-005, FR-006, FR-017, FR-020, FR-021, plan.md D4 and D9).

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, useState, type ReactNode } from "react";
import type { BridgeResponse, OnProgress } from "../../src/frontend/bridge";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { contractChecked, fixtureId } from "./bridge-contract";
import { createFake, oid as fakeOid, stubLayout, TARGET } from "./history-fake";
import { latinKeyCode } from "./key-codes";

printOrigin("../../src/frontend/history/CommitChanges.tsx", import.meta.dir);
registerDom();
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre data-slot="patch-double">{patch}</pre> }));
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));

const { createRoot } = await import("react-dom/client");
const { CommitChanges, HISTORY_PANES, inFilter, stickyFile } = await import("../../src/frontend/history/CommitChanges");
const { createHistoryView, createInspection } = await import("../../src/frontend/state/history-view");
const { createCommitTree } = await import("../../src/frontend/state/commit-tree");
type Props = import("../../src/frontend/history/CommitChanges").CommitChangesProps;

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
const key = async (element: Element, k: string, init: KeyboardEventInit = {}) => {
  await act(async () => void element.dispatchEvent(new KeyboardEvent("keydown", { key: k, keyCode: latinKeyCode(k), bubbles: true, cancelable: true, ...init })));
  await settle();
};

const b64 = (s: string | number[]) => Buffer.from(typeof s === "string" ? Buffer.from(s, "utf8") : Uint8Array.from(s)).toString("base64");
const P1 = "1".repeat(40);
type Call = { operation: string; payload: Record<string, unknown>; resolve(response: BridgeResponse): void };
type Spec = { path: string | number[]; status?: string; old?: string | number[] };
let seq = 0;
// The Workbench passes `revert` whenever a repository is open. The row marks need it.
const REVERT: Props["revert"] = { reason: null, quiet: false, review: async () => null, run: async () => null, onStatus: () => {} };

async function mount(files: Spec[], filterPaths: string[] = []) {
  const fake = createFake({ total: 10, loaded: 10 });
  const view = createHistoryView(fake.bridge, TARGET);
  await act(async () => void (await view.open("all", false)));
  await act(async () => view.select(fakeOid(2), 2, "full"));
  const calls: Call[] = [];
  const call = (operation: string) => (_target: unknown, payload: Record<string, unknown>, onProgress?: OnProgress) =>
    new Promise<BridgeResponse>((resolve) => {
      calls.push({ operation, payload, resolve });
      queueMicrotask(() => onProgress?.({ requestId: "r", operationId: fixtureId(0x3000 + ++seq), state: "accepted", counters: {} } as never));
    });
  const bridge = contractChecked({ readCommitChanges: call("readCommitChanges"), readCommitFile: call("readCommitFile"), readBlame: call("readBlame"), readCompareChanges: call("readCompareChanges"), readTree: call("readTree"), readTreeFile: call("readTreeFile"), cancel: () => Promise.resolve({ requestId: null, state: "succeeded" } as BridgeResponse) });
  const inspection = createInspection(bridge, TARGET);
  const tree = createCommitTree(bridge, TARGET);
  const statuses: string[] = [];
  const paths: [string[], string][] = [];
  function Host() {
    const [panes, setPanes] = useState(HISTORY_PANES);
    const pathTools: Props["paths"] = { filterPaths, tree, onStatus: (t) => void statuses.push(t), onPaths: (p, tool) => void paths.push([p, tool]) };
    return <CommitChanges inspection={inspection} view={view} oid={fakeOid(2)} profile="wide" panes={panes} onPanes={(next) => setPanes((p) => ({ ...p, ...next }))} onTrust={async () => true} onBlame={() => {}} paths={pathTools} revert={REVERT} />;
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<Host />));
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await settle();
  const listing = {
    changesId: fixtureId(0x5000 + ++seq),
    viewId: view.getState().view!.viewId,
    oid: fakeOid(2),
    parents: [P1],
    base: { kind: "parent", index: 0, oid: P1 },
    files: files.map((f, i) => ({ fileId: i, status: f.status ?? "modified", ...(f.old === undefined ? {} : { score: 90, oldPathBytes: b64(f.old) }), pathBytes: b64(f.path), kind: "file" })),
    completeness: { state: "complete" },
  };
  await act(async () => calls.find((c) => c.operation === "readCommitChanges")!.resolve({ requestId: "r", state: "succeeded", result: listing } as BridgeResponse));
  await settle();
  const selected = () => calls.filter((c) => c.operation === "readCommitFile").at(-1)?.payload.fileId;
  return { host, calls, statuses, paths, selected };
}
const row = (host: Element, label: string) => [...host.querySelectorAll<HTMLElement>('[data-slot="changed-files"] [role="treeitem"]')].find((e) => (e.getAttribute("aria-label") ?? "").startsWith(label))!;

describe("the in-filter rule (spec FR-020)", () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  test("a path equals a filter path or lies below it; a shared name prefix is not below", () => {
    expect(inFilter(enc("src/a.ts"), [enc("src/a.ts")])).toBe(true);
    expect(inFilter(enc("src/a.ts"), [enc("src")])).toBe(true);
    expect(inFilter(enc("srcx/a.ts"), [enc("src")])).toBe(false);
    expect(inFilter(enc("src"), [enc("src/a.ts")])).toBe(false);
  });
});

describe("the sticky file (spec FR-020)", () => {
  const FILES: Spec[] = [{ path: "docs/security.md" }, { path: "src/login.ts", status: "renamed", old: "src/auth.ts" }, { path: "src/routes.ts" }];
  test("without a filter, the first file in tree order shows; with a filter, the first file in the filter shows", async () => {
    expect((await mount(FILES)).selected()).toBe(0);
    for (const unmount of unmounts.splice(0)) await unmount();
    expect((await mount(FILES, ["src/routes.ts"])).selected()).toBe(2);
  });

  test("a file below a filtered folder and a renamed file by its old path count as in the filter", async () => {
    expect((await mount(FILES, ["src"])).selected()).toBe(1);
    for (const unmount of unmounts.splice(0)) await unmount();
    expect((await mount(FILES, ["src/auth.ts"])).selected()).toBe(1);
  });

  test("with no file in the filter, the 005 first-file rule applies", async () => {
    expect((await mount(FILES, ["other.txt"])).selected()).toBe(0);
    expect(stickyFile([], ["a"])).toBeNull();
  });
});

describe("the rename notice (spec FR-021)", () => {
  test("Renamed from <old> and Add <old> to the filter, which adds the old path", async () => {
    const m = await mount([{ path: "src/login.ts", status: "renamed", old: "src/auth.ts" }], ["src/login.ts"]);
    expect(text(m.host)).toContain("Renamed from src/auth.ts");
    const add = [...m.host.querySelectorAll("button")].find((b) => text(b) === "Add src/auth.ts to the filter")!;
    expect(add.getAttribute("aria-disabled")).toBeNull();
    await act(async () => add.click());
    expect(m.paths).toEqual([[["src/login.ts", "src/auth.ts"], "filterFiles"]]);
  });

  test("no notice when the old path is in the filter too; at 32 paths the button states the limit", async () => {
    const both = await mount([{ path: "src/login.ts", status: "renamed", old: "src/auth.ts" }], ["src"]);
    expect(text(both.host)).not.toContain("Renamed from");
    for (const unmount of unmounts.splice(0)) await unmount();
    const full = Array.from({ length: 31 }, (_, i) => `f${i}.txt`);
    const m = await mount([{ path: "src/login.ts", status: "renamed", old: "src/auth.ts" }], ["src/login.ts", ...full]);
    const add = [...m.host.querySelectorAll("button")].find((b) => text(b) === "Add src/auth.ts to the filter")!;
    expect(add.getAttribute("aria-disabled")).toBe("true");
    expect(text(document.getElementById(add.getAttribute("aria-describedby")!))).toBe("A filter holds at most 32 paths.");
    await act(async () => add.click());
    expect(m.paths).toEqual([]);
  });

  test("a filter of 16,384 bytes plus the old path states the byte limit; the button adds nothing (review T042 finding 2)", async () => {
    // 12 + 4 × 4,093 = 16,384 bytes, the bound itself. The old path adds 11 more.
    const long = Array.from({ length: 4 }, (_, i) => `${i}${"x".repeat(4092)}`);
    const m = await mount([{ path: "src/login.ts", status: "renamed", old: "src/auth.ts" }], ["src/login.ts", ...long]);
    const add = [...m.host.querySelectorAll("button")].find((b) => text(b) === "Add src/auth.ts to the filter")!;
    expect(add.getAttribute("aria-disabled")).toBe("true");
    expect(text(document.getElementById(add.getAttribute("aria-describedby")!))).toBe("A filter holds at most 16,384 bytes of paths and 4,096 bytes per path.");
    await act(async () => add.click());
    expect(m.paths).toEqual([]);
  });
});

describe("the paths of F and H (spec FR-005, FR-006, FR-017)", () => {
  test("H takes the focused row with the old path of a rename; F takes the marked rows; repeats count once", async () => {
    const m = await mount([{ path: "a.txt" }, { path: "src/login.ts", status: "renamed", old: "a.txt" }, { path: "z.txt" }]);
    await key(row(m.host, "login.ts"), "h");
    expect(m.paths.at(-1)).toEqual([["src/login.ts", "a.txt"], "fileHistory"]);
    await act(async () => row(m.host, "a.txt").click());
    await act(async () => row(m.host, "login.ts").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })));
    await settle();
    await key(row(m.host, "login.ts"), "f");
    // The marked set keeps the tree order: the folder src comes first (005 spec FR-015).
    expect(m.paths.at(-1)).toEqual([["src/login.ts", "a.txt"], "filterFiles"]);
  });

  test("a row path that is not valid UTF-8 refuses H, F, and T with the path text and sends nothing", async () => {
    const m = await mount([{ path: [0x62, 0xff, 0x2e, 0x74] }]);
    const target = m.host.querySelector<HTMLElement>('[data-slot="changed-files"] [role="treeitem"]')!;
    for (const k of ["h", "f", "t"]) await key(target, k);
    expect(m.statuses).toEqual(Array(3).fill("This path name is not supported."));
    expect(m.paths).toEqual([]);
    expect(m.calls.filter((c) => c.operation === "readTree").length).toBe(0);
  });

  test("33 distinct paths refuse F with the limit text", async () => {
    const files = Array.from({ length: 33 }, (_, i) => ({ path: `f${String(i).padStart(2, "0")}.txt` }));
    const m = await mount(files);
    const all = [...m.host.querySelectorAll<HTMLElement>('[data-slot="changed-files"] [role="treeitem"]')];
    await act(async () => all[0]!.click());
    await act(async () => all.at(-1)!.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true })));
    await settle();
    await key(all.at(-1)!, "f");
    expect(m.statuses).toEqual(["A filter holds at most 32 paths."]);
    expect(m.paths).toEqual([]);
  });
});
