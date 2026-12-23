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
  const bridge = contractChecked({ readCommitChanges: call("readCommitChanges"), readCommitFile: call("readCommitFile"), readBlame: call("readBlame"), readCompareChanges: call("readCompareChanges"), readTree: call("readTree"), readTreeFile: call("readTreeFile"), cancel: (payload: Record<string, unknown>) => (calls.push({ operation: "cancel", payload, resolve: () => {} }), Promise.resolve({ requestId: null, state: "succeeded" } as BridgeResponse)) });
  const inspection = createInspection(bridge, TARGET);
  const tree = createCommitTree(bridge, TARGET);
  const statuses: string[] = [];
  const paths: [string[], string][] = [];
  let show: (next: Partial<Pick<Props, "profile" | "oid">>) => void = () => {};
  function Host() {
    const [at, setAt] = useState<Pick<Props, "profile" | "oid">>({ profile: "wide", oid: fakeOid(2) });
    show = (next) => setAt((a) => ({ ...a, ...next }));
    const [panes, setPanes] = useState(HISTORY_PANES);
    const pathTools: Props["paths"] = { filterPaths, tree, onStatus: (t) => void statuses.push(t), onPaths: (p, tool) => void paths.push([p, tool]) };
    return <CommitChanges inspection={inspection} view={view} {...at} panes={panes} onPanes={(next) => setPanes((p) => ({ ...p, ...next }))} onTrust={async () => true} onBlame={() => {}} paths={pathTools} revert={REVERT} />;
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<Host />));
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await settle();
  const listingOf = (files: Spec[]) => ({
    changesId: fixtureId(0x5000 + ++seq),
    viewId: view.getState().view!.viewId,
    oid: fakeOid(2),
    parents: [P1],
    base: { kind: "parent", index: 0, oid: P1 },
    files: files.map((f, i) => ({ fileId: i, status: f.status ?? "modified", ...(f.old === undefined ? {} : { score: 90, oldPathBytes: b64(f.old) }), pathBytes: b64(f.path), kind: "file" })),
    completeness: { state: "complete" },
  });
  const list = async (next: Spec[]) => {
    await act(async () => calls.filter((c) => c.operation === "readCommitChanges").at(-1)!.resolve({ requestId: "r", state: "succeeded", result: listingOf(next) } as BridgeResponse));
    await settle();
  };
  await list(files);
  /** A Refresh of the same commit: the new listing has a new ID. */
  const refresh = async (next: Spec[]) => {
    await act(async () => void inspection.readChanges(view.getState().view!.viewId, fakeOid(2), 0, true));
    await list(next);
  };
  const selected = () => calls.filter((c) => c.operation === "readCommitFile").at(-1)?.payload.fileId;
  return { host, calls, statuses, paths, selected, inspection, refresh, show: (next: Parameters<typeof show>[0]) => act(async () => show(next)), select: (n: number) => act(async () => (view.select(fakeOid(n), n, "full"), show({ oid: fakeOid(n) }))) };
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

describe("one preview read per held keyboard range (012 plan.md, T101)", () => {
  const NAMES = Array.from({ length: 200 }, (_, i) => `f${String(i).padStart(3, "0")}.txt`);
  type Mounted = Awaited<ReturnType<typeof mount>>;
  const reads = (m: Mounted) => m.calls.filter((c) => c.operation === "readCommitFile").map((c) => c.payload.fileId);
  const cancels = (m: Mounted) => m.calls.filter((c) => c.operation === "cancel").length;
  const press = (type: "keydown" | "keyup", k: string, init: KeyboardEventInit = {}) => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent(type, { key: k, keyCode: latinKeyCode(k), bubbles: true, cancelable: true, ...init })));
  const answer = async (m: Mounted) => {
    const read = m.calls.filter((c) => c.operation === "readCommitFile").at(-1)!;
    const { changesId, fileId } = read.payload as { changesId: string; fileId: number };
    const name = NAMES[fileId]!;
    const patch = `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n-old\n+new\n`;
    await act(async () => read.resolve({ requestId: "r", state: "succeeded", result: { changesId, fileId, facts: {}, binary: false, patch: b64(patch), completeness: { state: "complete" } } } as BridgeResponse));
    await settle();
  };
  /** Row 0 shows its diff and has the focus. */
  const ready = async () => {
    const m = await mount(NAMES.map((path) => ({ path })));
    await answer(m);
    await act(async () => row(m.host, NAMES[0]!).focus());
    expect(reads(m)).toEqual([0]);
    return m;
  };
  const focused = () => document.activeElement?.getAttribute("aria-label") ?? "";
  /** One press and `rows - 1` repeats. The focus and the mark follow each key at once. */
  const hold = async (rows: number) => {
    for (let i = 1; i <= rows; i++) {
      await press("keydown", "ArrowDown", { shiftKey: true, repeat: i > 1 });
      expect(focused().startsWith(NAMES[i]!)).toBe(true);
      expect(document.activeElement?.getAttribute("aria-selected")).toBe("true");
    }
    await settle();
  };

  for (const [name, k, init] of [["the arrow key", "ArrowDown", { shiftKey: true }], ["Shift", "Shift", {}]] as const)
    test(`a held key over 200 rows reads the first and the last row; the keyup of ${name} ends the range`, async () => {
      const m = await ready();
      await hold(199);
      expect(reads(m)).toEqual([0, 1]);
      expect(cancels(m)).toBe(0);
      await press("keyup", k, init);
      await settle();
      expect(reads(m)).toEqual([0, 1, 199]);
      // The read of the first press was still in flight.
      expect(cancels(m)).toBe(1);
      await answer(m);
      expect(m.host.querySelector('[data-slot="patch-double"]')?.textContent ?? "").toContain(NAMES[199]!);
      // The keyup of the other key sends nothing.
      await press("keyup", k === "Shift" ? "ArrowDown" : "Shift");
      await settle();
      expect(reads(m)).toEqual([0, 1, 199]);
      expect(cancels(m)).toBe(1);
    }, 30_000);

  test("a window blur ends the range, so a lost keyup still loads the last row", async () => {
    const m = await ready();
    await hold(5);
    await act(async () => void window.dispatchEvent(new Event("blur")));
    await settle();
    expect(reads(m)).toEqual([0, 1, 5]);
    await press("keyup", "ArrowDown", { shiftKey: true });
    await settle();
    expect(reads(m)).toEqual([0, 1, 5]);
  });

  test("the focus that leaves the list ends the range", async () => {
    const m = await ready();
    await hold(5);
    await act(async () => m.host.querySelector<HTMLElement>('input[aria-label="Filter files"]')!.focus());
    await settle();
    expect(reads(m)).toEqual([0, 1, 5]);
  });

  test("a keyup without a held move sends nothing, and each single press previews at once", async () => {
    const m = await ready();
    await press("keyup", "ArrowDown", { shiftKey: true });
    await press("keyup", "Shift");
    await settle();
    expect(reads(m)).toEqual([0]);
    for (const i of [1, 2]) {
      await press("keydown", "ArrowDown", { shiftKey: true });
      expect(reads(m).at(-1)).toBe(i);
      await press("keyup", "ArrowDown", { shiftKey: true });
    }
    await settle();
    expect(reads(m)).toEqual([0, 1, 2]);
  });

  test("a profile change during the hold ends the range before the list unmounts", async () => {
    const m = await ready();
    await hold(5);
    await m.show({ profile: "constrained" });
    await settle();
    expect(reads(m)).toEqual([0, 1, 5]);
    expect(m.inspection.getState().file?.fileId).toBe(5);
  });

  test("a commit change during the hold drops the read of the old commit and never shows it", async () => {
    const m = await ready();
    await hold(5);
    await m.select(3);
    await settle();
    expect(m.calls.filter((c) => c.operation === "readCommitChanges").at(-1)!.payload.oid).toBe(fakeOid(3));
    // The old read got its cancel. Its late answer changes nothing.
    expect(reads(m)).toEqual([0, 1, 5]);
    expect(cancels(m)).toBe(2);
    expect(m.inspection.getState().file).toBeNull();
    await answer(m);
    expect(m.inspection.getState().file).toBeNull();
    expect(m.host.querySelector('[data-slot="patch-double"]') === null).toBe(true);
  });

  test("a refresh before the keyup: the focused path loads from the new listing", async () => {
    const m = await ready();
    await hold(5);
    await m.refresh([{ path: "a.txt" }, ...NAMES.slice(0, -1).map((path) => ({ path }))]);
    expect(focused().startsWith(NAMES[5]!)).toBe(true);
    await press("keyup", "ArrowDown", { shiftKey: true });
    await settle();
    expect(reads(m).at(-1)).toBe(6);
    expect(m.inspection.getState().file?.fileId).toBe(6);
  });

  test("a refresh before the keyup that drops the path loads nothing, also when a rename holds it as the old path", async () => {
    const m = await ready();
    await hold(5);
    await m.refresh([...NAMES.filter((n) => n !== NAMES[5]).map((path) => ({ path })), { path: "z.txt", status: "renamed", old: NAMES[5]! }]);
    const before = reads(m);
    // The focus can fall to the page body, so the blur of the window ends the range.
    await act(async () => void window.dispatchEvent(new Event("blur")));
    await settle();
    expect(reads(m)).toEqual(before);
  });

  test("a Shift+click during the hold replaces the pending row", async () => {
    const m = await ready();
    await hold(5);
    await act(async () => void row(m.host, NAMES[8]!).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true })));
    await press("keyup", "ArrowDown", { shiftKey: true });
    await settle();
    expect(reads(m)).toEqual([0, 1, 8]);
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
