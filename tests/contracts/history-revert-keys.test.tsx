// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { pierre, PatchDouble } from "./revert-fake";
import { stubLayout } from "./history-fake";
import { warmWorkbench } from "./sync-fake";
import type { Mounted, MountOptions } from "./history-revert-fake";

// tasks.md T029 and T031 (feature 012, WP5). Spec FR-007, FR-022, FR-022a, FR-029, FR-045, FR-046, FR-062, FR-066, SC-009. Plan D10, D12. Research R6.

printOrigin("../../src/frontend/history/CommitChanges.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/keyboard/shortcuts.ts", import.meta.dir);
printOrigin("../../src/frontend/history/history-revert-text.ts", import.meta.dir);

mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children?: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: PatchDouble }));
registerDom();
const H = await import("./history-revert-fake");
await warmWorkbench(await import("../../src/frontend/app/Workbench"));
const { mountHistory, row, key, clickWith, marked, statusBar, historyBody, historyDiff, PATCH_ID } = H;

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
const mounts: Mounted[] = [];
afterEach(async () => {
  for (const m of mounts.splice(0)) await m.unmount();
});
async function mounted(options: MountOptions = {}) {
  const m = await mountHistory(options);
  mounts.push(m);
  return m;
}
const reviews = (m: Mounted) => m.sent("reviewWorkbench").map((c) => c.args[1] as Record<string, unknown>);
const focus = async (element: HTMLElement) => act(async () => element.focus());
const selectLines = async (range: unknown) => act(async () => pierre.onLines?.(range));
const nextHunk = async () => clickWith([...historyDiff().querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label") === "Next hunk")!);

describe("T029 probe: research.md R6, the History view and the current snapshotId", () => {
  test("R in History while the first status read runs: the 008 busy reason shows, and no review starts until the read ends", async () => {
    const m = await mounted({ workspace: "hold" });
    const a = row("a.txt");
    await focus(a);
    const event = await key(a, "r");
    expect(event.defaultPrevented).toBe(true);
    expect(reviews(m)).toHaveLength(0);
    expect(statusBar()).toContain("A status page is still loading.");
    await m.resolveWorkspace();
    await key(row("a.txt"), "r");
    expect(reviews(m)).toHaveLength(1);
    expect(reviews(m)[0]!.snapshotId).toBe(m.snapshot.snapshotId);
  });
});

describe("a waiting action and another view (002 FR-008)", () => {
  test("F3 on a kept row starts no tool after the user opens the Commit view", async () => {
    const m = await mounted();
    await key(document.body, "F5");
    await key(row("a.txt"), "F3");
    expect(m.sent("openDifftool")).toHaveLength(0);
    const calls = m.sent("readCommitChanges").length;
    await clickWith(document.querySelector<HTMLElement>('header button[aria-label^="Commit:"]')!);
    expect(row("a.txt").closest("[hidden]")).not.toBeNull();
    await m.serve();
    expect(m.sent("readCommitChanges").length).toBeGreaterThan(calls);
    expect(m.sent("openDifftool")).toHaveLength(0);
  });
});

describe("the four keys in the History file list (spec FR-022, FR-061, FR-066, FR-022a)", () => {
  for (const [name, k, init, action] of [
    ["R", "r", {}, "history-revert-files"],
    ["Shift+R", "R", { shiftKey: true }, "history-reset-files"],
    ["S", "s", {}, "history-cherry-pick-files"],
    ["Shift+S", "S", { shiftKey: true }, "history-reset-to-commit-files"],
  ] as const) {
    test(`${name} without marks opens the ${action} review of the focused row`, async () => {
      const m = await mounted();
      const b = row("b.txt");
      await focus(b);
      const event = await key(b, k, init);
      expect(event.defaultPrevented).toBe(true);
      expect(reviews(m)).toEqual([{ action, snapshotId: m.snapshot.snapshotId, changesId: m.changesId(), fileIds: [1] }]);
      expect(statusBar()).toContain("Checking 1 file…");
    });

    test(`${name} on a marked row acts on the marks in tree order`, async () => {
      const m = await mounted();
      await clickWith(row("b.txt"));
      await clickWith(row("c.txt"), { ctrlKey: true });
      expect(marked()).toEqual(["c.txt", "b.txt"]);
      await key(row("b.txt"), k, init);
      expect(reviews(m)[0]!.fileIds).toEqual([2, 1]);
    });
  }

  test("the focused row unmarked while 2 other rows are marked: each key acts on the focused row alone", async () => {
    const m = await mounted();
    await clickWith(row("b.txt"));
    await clickWith(row("c.txt"), { ctrlKey: true });
    await key(row("a.txt"), "s");
    expect(reviews(m)[0]!.fileIds).toEqual([0]);
  });

  test("exactly one marked row: the key acts on the focused row alone", async () => {
    const m = await mounted();
    await clickWith(row("b.txt"));
    await clickWith(row("c.txt"), { ctrlKey: true });
    await clickWith(row("b.txt"), { ctrlKey: true });
    expect(marked()).toEqual(["c.txt"]);
    await key(row("a.txt"), "R", { shiftKey: true });
    expect(reviews(m)[0]!.fileIds).toEqual([0]);
  });

  test("a held key opens at most one review (spec FR-007, SC-009)", async () => {
    const m = await mounted();
    for (const [k, init] of [["r", {}], ["R", { shiftKey: true }], ["s", {}], ["S", { shiftKey: true }]] as const) {
      const before = reviews(m).length;
      const event = await key(row("a.txt"), k, { ...init, repeat: true });
      expect(event.defaultPrevented).toBe(true);
      expect(reviews(m)).toHaveLength(before);
    }
  });

  test("a held key while the review runs sends no second review", async () => {
    const m = await mounted();
    await key(row("a.txt"), "r");
    await key(row("a.txt"), "r");
    expect(reviews(m)).toHaveLength(1);
  });

  test("an IME composition takes no key", async () => {
    const m = await mounted();
    for (const [k, init] of [["r", {}], ["R", { shiftKey: true }], ["s", {}], ["S", { shiftKey: true }]] as const) await key(row("a.txt"), k, { ...init, isComposing: true });
    expect(reviews(m)).toHaveLength(0);
  });

  test("a key in Filter files types text and starts no review", async () => {
    const m = await mounted();
    const field = document.querySelector<HTMLInputElement>('[data-slot="changed-files"] input[aria-label="Filter files"]')!;
    const event = await key(field, "r");
    expect(event.defaultPrevented).toBe(false);
    expect(reviews(m)).toHaveLength(0);
  });

  for (const [name, k, init, text] of [
    ["R", "r", {}, "Arbareto does not revert a folder. Select its files."],
    ["S", "s", {}, "Arbareto does not cherry-pick a folder. Select its files."],
    ["Shift+R", "R", { shiftKey: true }, "Arbareto does not reset a folder. Select its files."],
    ["Shift+S", "S", { shiftKey: true }, "Arbareto does not reset a folder. Select its files."],
  ] as const) {
    test(`${name} on a folder row changes nothing and shows its FR-045 reason`, async () => {
      const m = await mounted();
      await key(row("src"), k, init);
      expect(reviews(m)).toHaveLength(0);
      expect(statusBar()).toContain(text);
    });
  }
});

describe("multi-select (spec FR-046, 004 FR-034)", () => {
  test("Ctrl+click toggles, Shift+click marks a range, and a plain click clears the marks", async () => {
    await mounted();
    const tree = H.files();
    expect(tree.getAttribute("aria-multiselectable")).toBe("true");
    await clickWith(row("c.txt"));
    await clickWith(row("b.txt"), { shiftKey: true });
    expect(marked()).toEqual(["c.txt", "a.txt", "b.txt"]);
    await clickWith(row("a.txt"), { ctrlKey: true });
    expect(marked()).toEqual(["c.txt", "b.txt"]);
    await clickWith(row("a.txt"));
    expect(marked()).toEqual(["a.txt"]);
  });

  test("Shift+Down and Shift+Up extend the marks from the selected row", async () => {
    await mounted();
    await clickWith(row("c.txt"));
    await focus(row("c.txt"));
    await key(row("c.txt"), "ArrowDown", { shiftKey: true });
    // The src folder row sits between c.txt and a.txt.
    await key(row("src"), "ArrowDown", { shiftKey: true });
    expect(marked()).toEqual(["c.txt", "a.txt"]);
    await key(row("a.txt"), "ArrowUp", { shiftKey: true });
    await key(row("src"), "ArrowUp", { shiftKey: true });
    expect(marked()).toEqual(["c.txt"]);
  });
});

describe("the marks after a Refresh (data-model §10)", () => {
  const names = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `f${from + i}.txt`);
  // `list` is the live listing of the double. The reversed order gives each path a new file ID.
  async function range(from: number, to: number) {
    const list = names(1, 8).map((path) => ({ path }));
    const m = await mounted({ files: list });
    await clickWith(row(`f${from}.txt`));
    await clickWith(row(`f${to}.txt`), { shiftKey: true });
    expect(marked()).toEqual(names(from, to));
    const refresh = async () => {
      const before = m.changesId();
      list.reverse();
      await key(document.body, "F5");
      await m.answer(m.pending("readWorkspace"), H.succeeded(H.snapshot()));
      await m.serve();
      expect(m.changesId()).not.toBe(before);
    };
    const ids = (paths: string[]) => paths.map((path) => list.findIndex((f) => f.path === path));
    return { m, list, refresh, ids };
  }

  test("the marks stay, Shift+Down extends the range from its start, and R sends every marked path", async () => {
    const { m, refresh, ids } = await range(2, 4);
    await refresh();
    expect(marked()).toEqual(names(2, 4));
    await key(row("f4.txt"), "ArrowDown", { shiftKey: true });
    expect(marked()).toEqual(names(2, 5));
    await key(row("f5.txt"), "r");
    expect(reviews(m)).toHaveLength(1);
    expect(reviews(m)[0]).toMatchObject({ changesId: m.changesId(), fileIds: ids(names(2, 5)) });
  });

  test("Shift+Up shortens the range from its end", async () => {
    const { refresh } = await range(2, 6);
    await refresh();
    for (const at of [6, 5, 4]) await key(row(`f${at}.txt`), "ArrowUp", { shiftKey: true });
    expect(marked()).toEqual(names(2, 3));
  });

  test("another commit clears the marks, also after the way back", async () => {
    const { m } = await range(2, 4);
    for (const oid of [H.PARENT, H.HEAD]) {
      await clickWith(document.querySelector<HTMLElement>(`section[aria-label="History"] [role="option"][data-row-id="${oid}"]`)!);
      await m.serve();
      expect(marked()).toEqual(["f1.txt"]);
    }
  });

  test("a path that the new listing does not hold drops from the marks", async () => {
    const { m, list, refresh, ids } = await range(2, 4);
    list.splice(2, 1);
    await refresh();
    expect(marked()).toEqual(["f2.txt", "f4.txt"]);
    await key(row("f4.txt"), "r");
    expect(reviews(m)[0]!.fileIds).toEqual(ids(["f2.txt", "f4.txt"]));
  });

  test("without the range start, Shift+Down marks only its target row", async () => {
    const { list, refresh } = await range(2, 4);
    list.splice(1, 1);
    await refresh();
    expect(marked()).toEqual(["f3.txt", "f4.txt"]);
    await key(row("f4.txt"), "ArrowDown", { shiftKey: true });
    expect(marked()).toEqual(["f5.txt"]);
  });
});

describe("R and S in the History diff (spec FR-029, FR-062, FR-066)", () => {
  async function diffShown() {
    const m = await mounted();
    await clickWith(row("a.txt"));
    await m.serve();
    expect(historyBody()).not.toBeNull();
    return m;
  }

  test("R with a line selection opens history-revert-lines of exactly those lines", async () => {
    const m = await diffShown();
    await selectLines({ start: 2, side: "deletions", end: 3, endSide: "additions" });
    const event = await key(historyBody(), "r");
    expect(event.defaultPrevented).toBe(true);
    expect(reviews(m)).toEqual([{ action: "history-revert-lines", snapshotId: m.snapshot.snapshotId, changesId: m.changesId(), fileId: 0, patchId: PATCH_ID, hunk: 0, lines: [2, 3, 4] }]);
  });

  test("S with a line selection opens history-cherry-pick-lines of exactly those lines", async () => {
    const m = await diffShown();
    await selectLines({ start: 12, side: "additions", end: 12 });
    await key(historyBody(), "s");
    expect(reviews(m)).toEqual([{ action: "history-cherry-pick-lines", snapshotId: m.snapshot.snapshotId, changesId: m.changesId(), fileId: 0, patchId: PATCH_ID, hunk: 1, lines: [2] }]);
  });

  test("R and S with only a selected hunk open the review of that hunk", async () => {
    const m = await diffShown();
    await nextHunk();
    await nextHunk();
    await key(historyBody(), "r");
    await m.answer(m.pending("reviewWorkbench"), H.failed("WORKBENCH_UNAVAILABLE", { reason: "nothing-to-revert" }));
    await key(historyBody(), "s");
    expect(reviews(m).map((r) => [r.action, r.hunk, r.lines])).toEqual([
      ["history-revert-lines", 1, undefined],
      ["history-cherry-pick-lines", 1, undefined],
    ]);
  });

  test("without lines or a hunk, R and S send nothing and show No hunk is selected.", async () => {
    const m = await diffShown();
    await key(historyBody(), "r");
    expect(statusBar()).toContain("No hunk is selected.");
    await key(historyBody(), "s");
    expect(reviews(m)).toHaveLength(0);
    expect(statusBar()).toContain("No hunk is selected.");
  });

  test("a held R or S opens nothing, and an IME composition takes no key", async () => {
    const m = await diffShown();
    await nextHunk();
    await key(historyBody(), "r", { repeat: true });
    await key(historyBody(), "s", { isComposing: true });
    expect(reviews(m)).toHaveLength(0);
  });

  test("Shift+R and Shift+S act only in the file list: the diff ignores them", async () => {
    const m = await diffShown();
    await nextHunk();
    await key(historyBody(), "R", { shiftKey: true });
    await key(historyBody(), "S", { shiftKey: true });
    expect(reviews(m)).toHaveLength(0);
  });
});
