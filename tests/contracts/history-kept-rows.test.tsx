// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// 002 FR-008 (2026-12-24): after a Refresh, the rows of the ended listing stay until the new listing arrives. An action on such a row waits for it.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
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
const { BLOCKED_TEXT } = await import("../../src/frontend/changes/HunkControls");
const { StashDetails } = await import("../../src/frontend/stash/StashDetails");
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
  const open: { gate: Promise<void> | null; refuse: boolean; rowsFail: string | null } = { gate: null, refuse: false, rowsFail: null };
  const view = createHistoryView(
    {
      ...fake.bridge,
      openHistory: async (...args) => {
        await open.gate;
        return open.refuse ? ({ requestId: "r", state: "failed", code: "GIT_FAILED" } as BridgeResponse) : fake.bridge.openHistory(...args);
      },
      readHistoryRows: async (...args) => (open.rowsFail !== null ? ({ requestId: "r", state: "failed", code: open.rowsFail } as BridgeResponse) : fake.bridge.readHistoryRows(...args)),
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
  const revert: Props["revert"] = { reason: null, quiet: false, review: async (payload) => (reviews.push(payload), { token: fixtureId(0x5a00 + reviews.length), plan: { commit: fakeOid(2), base: P1, parent: null, outside: false, count: 1, paths: [b64("b.txt")], fileBytes: b64("a.txt"), lines: 1, added: 0, deleted: 0, renamed: 0, unchanged: 0 } }), run: async () => null, onStatus };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const subs: Call[] = [];
  const submodules: Props["submodules"] = { read: (source) => new Promise((resolve) => void subs.push({ operation: "readSubmoduleChange", payload: source, resolve })), cancel: () => {}, open: () => {}, reason: () => null };
  const show = async (oid: string, diffTarget: Props["diffTarget"] = null, shown = true) => {
    await act(async () => root.render(<CommitChanges inspection={inspection} view={view} oid={oid} profile="wide" panes={HISTORY_PANES} onPanes={() => {}} onTrust={async () => true} onBlame={(request, line) => void sent.push(["blame", request.source, line])} tools={tools} revert={revert} submodules={submodules} diffTarget={diffTarget} shown={shown} paths={{ filterPaths: [], tree, onStatus, onPaths: log("paths") }} />));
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
  return { host, view, tree, inspection, open, sent, statuses, reviews, pending, list, diff, refresh, subs, show, fake };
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
    // The marks change during the wait.
    await act(async () => void row(m, "b.txt").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })));
    expect(["a.txt", "b.txt", "c.txt"].map((name) => row(m, name).getAttribute("aria-selected"))).toEqual(["true", "true", "true"]);
    expect(m.sent).toEqual([]);
    const changesId = await m.list(["0.txt", "a.txt", "b.txt", "c.txt"]);
    expect(m.sent).toEqual([["difftool", { changesId, fileIds: [1, 3] }, "parent-commit"]]);
  });

  test("the last review press wins while both wait", async () => {
    await m.refresh();
    await key(row(m, "b.txt"), "r");
    await key(row(m, "c.txt"), "r");
    const changesId = await m.list(["a.txt", "b.txt", "c.txt"]);
    expect(m.reviews).toEqual([{ action: "history-revert-files", changesId, fileIds: [2] }]);
  });

  test("T on folders reveals the one of the last press", async () => {
    await m.refresh();
    await m.list(["docs/x.txt", "src/y.txt"]);
    await m.refresh();
    await key(row(m, "src"), "t");
    await key(row(m, "docs"), "t");
    await m.list(["docs/x.txt", "src/y.txt"]);
    expect(m.pending("readTree").payload.reveal).toBe("docs");
  });

  test("T on a folder, on another one, and on the first one again reveals the first one", async () => {
    await m.refresh();
    await m.list(["docs/x.txt", "src/y.txt"]);
    await m.refresh();
    for (const name of ["src", "docs", "src"]) await key(row(m, name), "t");
    await m.list(["docs/x.txt", "src/y.txt"]);
    expect(m.pending("readTree").payload.reveal).toBe("src");
  });

  test("another view over History drops the action", async () => {
    await m.refresh();
    await key(row(m, "b.txt"), "F3");
    await key(row(m, "b.txt"), "b");
    await key(row(m, "b.txt"), "r");
    await m.show(fakeOid(2), null, false);
    await m.list(["a.txt", "b.txt"]);
    await m.show(fakeOid(2));
    expect([m.sent, m.reviews, m.statuses]).toEqual([[], [], []]);
  });

  for (const [name, code, failed] of [
    ["a failed search for the kept commit", "DEADLINE", (state) => state.place?.state === "failed"],
    ["a view that ended", "GIT_FAILED", (state) => state.stale !== null],
  ] as [string, string, (state: ReturnType<Mounted["view"]["getState"]>) => boolean][]) {
    test(`${name}: the action drops, and a later Refresh does not run it`, async () => {
      m.open.rowsFail = code;
      let go = () => {};
      m.open.gate = new Promise((resolve) => (go = resolve));
      await m.refresh();
      await key(row(m, "b.txt"), "F3");
      await act(async () => go());
      await settle();
      expect(failed(m.view.getState())).toBe(true);
      m.open.rowsFail = null;
      await m.refresh();
      await m.list(["a.txt", "b.txt"]);
      expect(m.sent).toEqual([]);
    });

    test(`${name}: a later press starts the read again`, async () => {
      m.open.rowsFail = code;
      await m.refresh();
      expect(failed(m.view.getState())).toBe(true);
      m.open.rowsFail = null;
      await key(row(m, "b.txt"), "F3");
      const changesId = await m.list(["a.txt", "b.txt"]);
      expect(m.sent).toEqual([["difftool", { changesId, fileIds: [1] }, "parent-commit"]]);
    });
  }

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

  for (const [name, cancel] of [
    ["Cancel", async () => act(async () => button("Cancel").click())],
    ["Escape", async () => key(document.querySelector('[role="dialog"] input')!, "Escape")],
  ] as const)
    test(`${name} closes the Rename dialog during the wait, and nothing runs`, async () => {
      await key(row(m, "b.txt"), "F2");
      await m.refresh();
      await act(async () => button("Rename").click());
      await cancel();
      await settle();
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      await m.list(["a.txt", "b.txt"]);
      expect(m.sent).toEqual([]);
    });

  test("a failed listing keeps the Rename dialog open with the text of the read", async () => {
    await key(row(m, "b.txt"), "F2");
    await m.refresh();
    await act(async () => button("Rename").click());
    await act(async () => m.pending("readCommitChanges").resolve({ requestId: "r", state: "failed", code: "GIT_FAILED" } as BridgeResponse));
    await settle();
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe("Arbareto cannot read the changed files: GIT_FAILED.");
    await act(async () => button("Cancel").click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(m.sent).toEqual([]);
  });
});

describe("the diff line of a Show diff (026 spec US3-3)", () => {
  const hunks = (path: string) => `diff --git a/${path} b/${path}\nindex 1111111..2222222 100644\n--- a/${path}\n+++ b/${path}\n@@ -1,2 +1,2 @@\n-old\n+new\n same\n@@ -50,2 +50,2 @@\n-old2\n+new2\n same2\n`;
  const wordHunk = (n: number) => ({ oldStart: n, oldCount: 2, newStart: n, newCount: 2, rows: [[{ kind: "removed", bytes: b64("old") }, { kind: "added", bytes: b64("new") }], [{ kind: "same", bytes: b64("same") }]] });
  /** Answers the pending diff read of `path` with two hunks at the lines 1 and 50. */
  const answer = async (path: string, words = false) => {
    const { payload, resolve } = m.pending("readCommitFile");
    await act(async () => resolve(succeeded({ ...payload, patchId: fixtureId(0x7800 + ++seq), facts: {}, binary: false, patch: b64(words ? `words ${path}` : hunks(path)), ...(words ? { words: [wordHunk(1), wordHunk(50)] } : {}), completeness: { state: "complete" } })));
    await settle();
  };
  const click = async (name: string) => {
    await act(async () => void row(m, name).click());
    await settle();
  };
  const wordDiff = async (words: boolean) => {
    await act(async () => void m.inspection.setView({ whitespace: "all", context: 3, words } as never));
    await settle();
  };
  let used = 0;
  beforeEach(() => void (used = 0));
  const showDiff = (path: string) => m.show(fakeOid(2), { oid: fakeOid(2), pathBytes: b64(path), line: 50, onAbsent: () => {}, onUsed: () => void used++ });
  const other = async () => {
    await act(async () => m.view.select(fakeOid(3), 3, "full"));
    await m.show(fakeOid(3));
  };
  /** The hunk that R reviews in the shown diff, else the status text. */
  const reviewed = async () => {
    await key(body(m), "r");
    return m.reviews.at(-1)?.hunk ?? m.statuses.at(-1);
  };
  const NO_HUNK = "No hunk is selected.";

  test("it selects the hunk of its own file, and the target is used once", async () => {
    await showDiff("b.txt");
    await answer("b.txt");
    expect([await reviewed(), used]).toEqual([1, 1]);
  });

  // Control: drop the `oid` compare of `diffLine` in `CommitChanges`, and this case turns red.
  test("another commit before the diff arrives: no hunk of its file is selected", async () => {
    await showDiff("b.txt");
    await other();
    // The first shown file has the path of the target, so only the commit tells them apart.
    await m.list(["b.txt"]);
    await answer("b.txt");
    expect(await reviewed()).toBe(NO_HUNK);
  });

  // Control: also drop `diffLine` while a listing loads in `CommitChanges`, and this case turns red.
  test("a Refresh before the diff arrives: the diff still goes to the line of the same path", async () => {
    await showDiff("b.txt");
    await m.refresh();
    await m.show(fakeOid(2));
    await m.list(["0.txt", "a.txt", "b.txt"]);
    expect(m.pending("readCommitFile").payload.fileId).toBe(2);
    await answer("b.txt");
    expect(await reviewed()).toBe(1);
  });

  // Control: drop the `pathBytes` compare of `diffLine` in `CommitChanges`, and this case turns red.
  test("another file before the diff arrives: a later click on the file selects no hunk", async () => {
    await showDiff("b.txt");
    await click("c.txt");
    await answer("c.txt");
    await click("b.txt");
    await answer("b.txt");
    expect(await reviewed()).toBe(NO_HUNK);
  });

  // Control: drop the `words` ranges of the line effect in `CommitDiff`, and this case turns red.
  test("in Word diff it goes to the hunk of the line, and no later line diff selects a hunk", async () => {
    await wordDiff(true);
    await answer("a.txt", true);
    // `stubLayout` gives this box no scroll range.
    const box = m.host.querySelector('[data-slot="word-rows"]')!;
    Object.defineProperty(box, "scrollTop", { value: 0, writable: true });
    // The second hunk starts 1000 px below the top of the box.
    const real = Element.prototype.getBoundingClientRect;
    const rect = spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.matches('[data-slot="word-hunk"]:nth-child(2)') ? new DOMRect(0, 1000, 100, 40) : real.call(this);
    });
    try {
      await showDiff("a.txt");
      expect(box.scrollTop).toBe(1000);
    } finally {
      rect.mockRestore();
    }
    await wordDiff(false);
    await answer("a.txt");
    expect(await reviewed()).toBe(NO_HUNK);
  });

  // Control: drop `onLineUsed` in `CommitDiff`, and this case turns red.
  test("the File tree tab and back: the used line selects no hunk again", async () => {
    await showDiff("b.txt");
    await answer("b.txt");
    await act(async () => m.tree.setTab("tree"));
    await settle();
    await act(async () => m.tree.setTab("changed"));
    await settle();
    expect(await reviewed()).toBe(NO_HUNK);
  });
});

describe("other uses of the ended listing", () => {
  test("Show diff of a search match waits, so an absent file is judged by the new listing", async () => {
    await m.refresh();
    const absent: boolean[] = [];
    await m.show(fakeOid(2), { oid: fakeOid(2), pathBytes: b64("d.txt"), line: 1, onAbsent: (complete) => void absent.push(complete), onUsed: () => {} });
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

  test("lines pressed after a file action win, and the file action does not run", async () => {
    await m.refresh();
    await pickLines();
    await key(row(m, "b.txt"), "r");
    await key(body(m), "s");
    await m.list(["a.txt", "b.txt"]);
    await m.diff("a.txt");
    expect(m.reviews.map((r) => r.action)).toEqual(["history-cherry-pick-lines"]);
  });

  test("an open confirmation is never replaced, from the diff or from the list", async () => {
    await m.refresh();
    await pickLines();
    await m.list(["a.txt", "b.txt"]);
    await key(row(m, "b.txt"), "r");
    const dialog = () => document.querySelector('[role="alertdialog"]')!.textContent;
    const first = dialog();
    await key(body(m), "s");
    await m.diff("a.txt");
    await key(body(m), "s");
    await key(row(m, "a.txt"), "r");
    expect(m.reviews).toHaveLength(1);
    expect(dialog()).toBe(first);
  });

  test("another blob in the new diff refuses the lines", async () => {
    await m.refresh();
    await pickLines();
    await key(body(m), "r");
    await m.list(["a.txt"]);
    await m.diff("a.txt", "3333333");
    expect([m.reviews, m.statuses]).toEqual([[], [BLOCKED_TEXT.stale]]);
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

describe("Stash details", () => {
  const person = { name: "A", email: "a@example.invalid", nameTruncated: false };
  const entry = { position: 0, selector: "stash@{0}", oid: fakeOid(5), parents: [P1, fakeOid(6)], message: "m", author: person, time: 1_700_000_000 } as unknown as Parameters<typeof StashDetails>[0]["entry"];
  /** The working part and the staged part each list `a.txt`. A second `working` view ID is a refresh. */
  async function stash() {
    const calls: Call[] = [];
    const call = (operation: string) => (_target: unknown, payload: Record<string, unknown>) => new Promise<BridgeResponse>((resolve) => void calls.push({ operation, payload, resolve }));
    const bridge = { readCommitChanges: call("readCommitChanges"), readCommitFile: call("readCommitFile"), cancel: async () => succeeded({}) } as unknown as Parameters<typeof createInspection>[0];
    const inspections = { working: createInspection(bridge, TARGET), staged: createInspection(bridge, TARGET), untracked: createInspection(bridge, TARGET) };
    const blames: unknown[] = [];
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    unmounts.push(async () => {
      await act(async () => root.unmount());
      host.remove();
    });
    const show = async (working: number, shown = true) => {
      await act(async () => root.render(<StashDetails entry={entry} views={{ working: fixtureId(working), staged: fixtureId(0x902), untracked: null } as never} inspections={inspections} profile="wide" panes={HISTORY_PANES} onPanes={() => {}} onTrust={async () => true} onCommit={() => {}} onBlame={(request) => void blames.push(request.source)} shown={shown} />));
      await settle();
    };
    const answered = new Set<Call>();
    const serve = async () => {
      for (let round = 0; round < 3; round++) {
        for (const c of calls.filter((c) => !answered.has(c))) {
          answered.add(c);
          const { payload } = c;
          await act(async () => c.resolve(succeeded(c.operation === "readCommitChanges" ? { changesId: fixtureId(0x9100 + ++seq), viewId: payload.viewId, oid: payload.oid, parents: [P1], base: { kind: "parent", index: 0, oid: P1 }, files: [{ fileId: 0, status: "modified", pathBytes: b64("a.txt"), kind: "file" }], completeness: { state: "complete" } } : { ...payload, patchId: fixtureId(0x9500 + ++seq), facts: {}, binary: false, patch: b64(patchOf("a.txt")), completeness: { state: "complete" } })));
        }
        await settle();
      }
    };
    await show(0x901);
    await serve();
    await show(0x903);
    await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Blame")!.click());
    expect(blames).toEqual([]);
    return { host, blames, show, serve };
  }

  test("a waiting Blame runs once on its part", async () => {
    const s = await stash();
    await s.serve();
    expect(s.blames).toHaveLength(1);
  });

  test("a waiting Blame never runs on another part that takes the diff", async () => {
    const s = await stash();
    await act(async () => s.host.querySelectorAll<HTMLElement>('[role="treeitem"]')[0]!.focus());
    await s.serve();
    expect(s.blames).toEqual([]);
  });

  test("another view over the stash drops a waiting Blame", async () => {
    const s = await stash();
    await s.show(0x903, false);
    await s.serve();
    expect(s.blames).toEqual([]);
  });
});
