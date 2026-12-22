// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T039 and T042: the History multi-select of spec FR-050 and FR-054, its reset rules, and the `picked` list that the commit menu reads.
// Row i is commit `oid(i)`.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import { PICK_COMMITS } from "../../src/contracts/limits";
import type { BridgeResponse } from "../../src/frontend/bridge";
import type { ViewRow } from "../../src/frontend/state/history-view";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { createFake, oid, stubLayout, TARGET, type FakeOptions } from "./history-fake";

printOrigin("../../src/frontend/history/HistoryList.tsx", import.meta.dir);
printOrigin("../../src/frontend/state/history-view.ts", import.meta.dir);
registerDom();
const { press, settle } = await import("./history-nav-fake");
const { createRoot } = await import("react-dom/client");
const { HistoryList } = await import("../../src/frontend/history/HistoryList");
const { createHistoryView } = await import("../../src/frontend/state/history-view");

let restore: () => void = () => {};
beforeAll(() => void (restore = stubLayout(400)));
afterAll(() => restore());
const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
});

const LIMIT = "A selection holds at most 100 commits. The selection did not change.";
const STASH = [{ kind: "stash" as const, name: "stash", invalidUtf8: false }];

async function mount(options: Partial<FakeOptions> = {}, cacheLimit?: number) {
  const fake = createFake({ total: 40, loaded: 40, ...options });
  const reads: { at: unknown; count: number; answer(change?: (rows: ViewRow[]) => ViewRow[]): void }[] = [];
  const control = { hold: false };
  // With `hold`, a read of several rows without text waits for `answer`.
  const bridge: typeof fake.bridge = {
    ...fake.bridge,
    readHistoryRows: async (target, payload) => {
      const response = await fake.bridge.readHistoryRows(target, payload);
      if (!control.hold || payload.text !== "none") return response;
      return new Promise<BridgeResponse>((resolve) => reads.push({ at: payload.at, count: payload.count, answer: (change = (rows) => rows) => resolve({ ...response, result: { ...(response.result as object), rows: change((response.result as { rows: ViewRow[] }).rows) } }) }));
    },
  };
  const view = createHistoryView(bridge, TARGET, cacheLimit);
  const shown: string[] = [];
  const menus: string[] = [];
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<HistoryList view={view} entries={[]} density="compact" onSelect={(id) => void shown.push(id)} onScope={() => {}} onCommitMenu={(id) => void menus.push(id)} />));
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await act(async () => void (await view.open("all", false)));
  await settle();
  const list = host.querySelector<HTMLElement>("[data-history-list]")!;
  const option = (item: number) => list.querySelector<HTMLElement>(`[data-item="${item}"]`)!;
  const mouse = async (element: HTMLElement, init: MouseEventInit = {}, type = "click") => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
    await act(async () => void element.dispatchEvent(event));
    await settle();
    return event;
  };
  const run = async (action: () => unknown) => {
    await act(async () => void action());
    await settle();
  };
  return {
    fake, view, host, list, shown, menus, reads, control, option, mouse, run,
    /** A click on commit row i. */
    click: (i: number, init: MouseEventInit = {}) => mouse(option(i + 2), init),
    menu: (i: number) => mouse(option(i + 2), {}, "contextmenu"),
    scroll: (row: number) => run(() => view.select(oid(row), row, undefined, true, "store")),
    wheel: (row: number) => run(() => {
        list.scrollTop = row * parseFloat(list.querySelector<HTMLElement>("[data-item]")!.style.height);
        list.dispatchEvent(new Event("scroll"));
      }),
    picked: () => view.getState().picked.map((p) => p.index),
    focus: () => view.getState().selection?.index ?? view.getState().selection?.id ?? null,
    /** The shown selected list items, as commit row indexes. */
    marked: () => [...list.querySelectorAll<HTMLElement>('[aria-selected="true"]')].map((o) => Number(o.dataset.item) - 2),
    status: () => host.querySelector<HTMLElement>('p[role="status"]')!.textContent ?? "",
  };
}
const CTRL = { ctrlKey: true };
const SHIFT = { shiftKey: true };

describe("FR-050: pointer", () => {
  test("Ctrl+click adds rows in row order, moves the focus row, and announces the count", async () => {
    const m = await mount();
    await m.click(5);
    await m.click(9, CTRL);
    await m.click(2, CTRL);
    expect(m.view.getState().picked).toEqual([2, 5, 9].map((i) => ({ oid: oid(i), index: i })));
    expect(m.marked()).toEqual([2, 5, 9]);
    expect(m.focus()).toBe(2);
    expect(m.shown.at(-1)).toBe(oid(2));
    expect(m.status()).toContain("3 commits selected.");
    expect(m.list.getAttribute("aria-multiselectable")).toBe("true");
    expect(m.list.tabIndex).toBe(0);
    expect(m.list.querySelectorAll("[tabindex]")).toHaveLength(0);
    // A plain click selects one row.
    await m.click(4);
    expect([m.picked(), m.marked(), m.focus()]).toEqual([[], [4], 4]);
    expect(m.status()).not.toContain("selected.");
  });

  test("Ctrl+click on a selected row removes it, and the last row stays", async () => {
    const m = await mount();
    await m.click(5);
    await m.click(9, CTRL);
    await m.click(12, CTRL);
    // Not the focus row: the focus row stays.
    await m.click(5, CTRL);
    expect([m.picked(), m.focus()]).toEqual([[9, 12], 12]);
    // The focus row: the nearest selected row takes the focus.
    await m.click(12, CTRL);
    expect([m.picked(), m.marked(), m.focus()]).toEqual([[], [9], 9]);
    await m.click(9, CTRL);
    expect([m.picked(), m.marked(), m.focus()]).toEqual([[], [9], 9]);
  });

  test("Shift+click selects from the anchor, and the next range keeps the anchor", async () => {
    const m = await mount();
    await m.click(6);
    await m.click(9, SHIFT);
    expect([m.picked(), m.focus()]).toEqual([[6, 7, 8, 9], 9]);
    await m.click(4, SHIFT);
    expect([m.picked(), m.focus()]).toEqual([[4, 5, 6], 4]);
    // A Ctrl+click moves the anchor.
    await m.click(10, CTRL);
    await m.click(11, SHIFT);
    expect(m.picked()).toEqual([10, 11]);
  });

  test("Ctrl and Shift stop the native text selection, and a plain press does not", async () => {
    const m = await mount();
    expect((await m.mouse(m.option(5), CTRL, "mousedown")).defaultPrevented).toBe(true);
    expect((await m.mouse(m.option(5), SHIFT, "mousedown")).defaultPrevented).toBe(true);
    expect((await m.mouse(m.option(5), {}, "mousedown")).defaultPrevented).toBe(false);
  });

  test("a right-click inside the selection keeps it, and one outside replaces it", async () => {
    const m = await mount();
    await m.click(3);
    await m.click(6, SHIFT);
    await m.menu(4);
    expect([m.picked(), m.focus(), m.menus]).toEqual([[3, 4, 5, 6], 6, [oid(4)]]);
    await m.menu(9);
    expect([m.picked(), m.focus(), m.menus.at(-1)]).toEqual([[], 9, oid(9)]);
  });
});

describe("FR-050: keys", () => {
  test("Shift+Down and Shift+Up grow and shrink the range, and a plain arrow ends it", async () => {
    const m = await mount();
    await m.click(5);
    expect((await press(m.list, "ArrowDown", SHIFT)).defaultPrevented).toBe(true);
    await press(m.list, "ArrowDown", SHIFT);
    expect([m.picked(), m.focus()]).toEqual([[5, 6, 7], 7]);
    await press(m.list, "ArrowUp", SHIFT);
    expect([m.picked(), m.focus()]).toEqual([[5, 6], 6]);
    await press(m.list, "ArrowUp", SHIFT);
    await press(m.list, "ArrowUp", SHIFT);
    expect([m.picked(), m.focus()]).toEqual([[4, 5], 4]);
    await press(m.list, "ArrowDown");
    expect([m.picked(), m.focus()]).toEqual([[], 5]);
  });

  test("Escape keeps only the focus row, after the find text and before the page", async () => {
    const m = await mount();
    await m.click(5);
    await m.click(7, SHIFT);
    expect((await press(m.list, "Escape")).defaultPrevented).toBe(true);
    expect([m.picked(), m.marked(), m.focus()]).toEqual([[], [7], 7]);
    expect((await press(m.list, "Escape")).defaultPrevented).toBe(false);
  });

  test("Ctrl+A selects no row", async () => {
    const m = await mount();
    await m.click(5);
    await press(m.list, "a", CTRL);
    expect(m.marked()).toEqual([5]);
  });
});

describe("FR-050: rows that join no selection", () => {
  test("the Working directory and Commit index rows", async () => {
    const m = await mount();
    await m.click(0);
    await m.click(2, SHIFT);
    for (const item of [0, 1]) for (const init of [CTRL, SHIFT]) await m.mouse(m.option(item), init);
    expect([m.picked(), m.focus()]).toEqual([[0, 1, 2], 2]);
    await m.click(0);
    await press(m.list, "ArrowUp", SHIFT);
    expect([m.picked(), m.focus()]).toEqual([[], 0]);
    // A special focus row starts no range.
    await m.mouse(m.option(0));
    await m.click(3, SHIFT);
    expect([m.picked(), m.marked(), m.focus()]).toEqual([[], [3], 3]);
    await m.mouse(m.option(1));
    await m.click(4, CTRL);
    expect([m.picked(), m.marked(), m.focus()]).toEqual([[], [4], 4]);
  });

  test("the more-rows row", async () => {
    const m = await mount({ total: 5000, loaded: 5, hold: { load: true } });
    await m.click(3);
    const more = m.list.querySelector<HTMLElement>("[data-more]")!;
    await m.mouse(more, CTRL);
    await m.mouse(more, SHIFT);
    await m.click(4);
    await press(m.list, "ArrowDown", SHIFT);
    expect([m.picked(), m.focus()]).toEqual([[], 4]);
  });

  test("a stash row", async () => {
    const m = await mount({ labels: (i) => (i === 5 ? STASH : []) });
    await m.click(3);
    await m.click(5, CTRL);
    await m.click(5, SHIFT);
    expect([m.picked(), m.focus()]).toEqual([[], 3]);
    // A range leaves it out.
    await m.click(7, SHIFT);
    expect(m.picked()).toEqual([3, 4, 6, 7]);
    // It is no anchor and no first member.
    await m.click(5);
    await m.click(7, SHIFT);
    expect([m.picked(), m.focus()]).toEqual([[], 7]);
    await m.click(5);
    await m.click(8, CTRL);
    expect([m.picked(), m.focus()]).toEqual([[], 8]);
  });
});

describe("Shift+Up and Shift+Down step over a stash row", () => {
  const down = (m: Awaited<ReturnType<typeof mount>>) => press(m.list, "ArrowDown", SHIFT);
  const up = (m: Awaited<ReturnType<typeof mount>>) => press(m.list, "ArrowUp", SHIFT);

  test("in both directions, to grow and to shrink", async () => {
    const m = await mount({ labels: (i) => (i === 5 ? STASH : []) });
    await m.click(3);
    for (let n = 0; n < 4; n++) await down(m);
    expect([m.picked(), m.focus()]).toEqual([[3, 4, 6, 7, 8], 8]);
    for (let n = 0; n < 3; n++) await up(m);
    expect([m.picked(), m.focus()]).toEqual([[3, 4], 4]);
    await m.click(7);
    for (let n = 0; n < 2; n++) await up(m);
    expect([m.picked(), m.focus()]).toEqual([[4, 6, 7], 4]);
  });

  test("a stash at the first or the last row ends the move", async () => {
    const m = await mount({ total: 10, loaded: 10, labels: (i) => (i === 0 || i === 9 ? STASH : []) });
    await m.click(7);
    for (let n = 0; n < 3; n++) await down(m);
    expect([m.picked(), m.focus()]).toEqual([[7, 8], 8]);
    await m.click(2);
    for (let n = 0; n < 3; n++) await up(m);
    expect([m.picked(), m.focus()]).toEqual([[1, 2], 1]);
    // From the Commit index row, the first commit row that can join.
    await m.mouse(m.option(1));
    await down(m);
    expect([m.picked(), m.focus()]).toEqual([[], 1]);
  });

  test("a stash at the end of the cached rows: one read gives the row after it", async () => {
    const m = await mount({ total: 2000, loaded: 2000, labels: (i) => (i === 127 ? STASH : []) }, 1);
    await m.scroll(126);
    expect(m.view.row(128)).toBeUndefined();
    const loads = m.fake.of("loadHistory").length;
    await down(m);
    expect([m.picked(), m.focus()]).toEqual([[126, 128], 128]);
    expect(m.fake.of("loadHistory").length).toBe(loads);
  });

  test("a stash as the last loaded row: the set stays, and the next press after the load goes on", async () => {
    const m = await mount({ total: 5000, loaded: 6, hold: { load: true }, labels: (i) => (i === 5 ? STASH : []) });
    await m.click(3);
    await down(m);
    await down(m);
    expect([m.picked(), m.focus()]).toEqual([[3, 4], 4]);
    await m.run(() => m.fake.release());
    await down(m);
    expect([m.picked(), m.focus()]).toEqual([[3, 4, 6], 6]);
  });
});

describe("FR-054: the cap", () => {
  test("a range over the cap changes nothing, sends no request, and states the limit", async () => {
    const m = await mount({ total: 20_000, loaded: 20_000 });
    await m.click(1);
    await m.click(3, SHIFT);
    await m.wheel(10_000);
    const row = Number(m.list.querySelector<HTMLElement>("[data-row-id]")!.dataset.item) - 2;
    expect(row).toBeGreaterThan(9000);
    const before = m.fake.calls.length;
    await m.click(row, SHIFT);
    expect(m.fake.calls.length).toBe(before);
    expect([m.picked(), m.focus()]).toEqual([[1, 2, 3], 3]);
    expect(m.host.querySelector('[data-slot="nav-notice"]')!.textContent).toContain(LIMIT);
    expect(m.status()).toContain(LIMIT);
    // The next selection clears the notice.
    await m.click(row);
    expect(m.host.querySelector('[data-slot="nav-notice"]')).toBeNull();
  });

  test("a range of 100 rows passes, and row 101 is refused by Shift and by Ctrl", async () => {
    const m = await mount({ total: 500, loaded: 500 });
    await m.scroll(100);
    // Only a loaded row joins, so the window goes to the end of the range first.
    await m.wheel(195);
    await m.run(() => m.view.pick(100 + PICK_COMMITS - 1, "range"));
    expect(m.picked()).toHaveLength(PICK_COMMITS);
    for (const how of ["range", "toggle"] as const) {
      await m.run(() => m.view.pick(100 + PICK_COMMITS, how));
      expect([m.picked().length, m.focus()]).toEqual([PICK_COMMITS, 199]);
      expect(m.view.getState().notice).toEqual({ kind: "pickLimit" });
    }
  });
});

describe("a range over rows that left the cache", () => {
  const far = async () => {
    // A cache of one page: the wheel drops the page of the anchor.
    const m = await mount({ total: 2000, loaded: 2000 }, 1);
    await m.scroll(120);
    await m.wheel(190);
    expect(m.view.cachedPages()).toEqual([1]);
    return m;
  };

  test("one bounded read gives the whole range, and no load starts", async () => {
    const m = await far();
    const [reads, loads] = [m.fake.of("readHistoryRows").length, m.fake.of("loadHistory").length];
    await m.click(195, SHIFT);
    expect(m.picked()).toEqual(Array.from({ length: 76 }, (_, i) => 120 + i));
    expect(m.fake.of("readHistoryRows").slice(reads).filter((p) => p.text === "none")).toMatchObject([{ at: { row: 120 }, count: 76 }]);
    expect(m.fake.of("loadHistory").length).toBe(loads);
  });

  test("a later action wins over the waiting range", async () => {
    const m = await far();
    m.control.hold = true;
    await m.click(195, SHIFT);
    expect([m.reads.length, m.picked()]).toEqual([1, []]);
    await m.click(192);
    await m.run(() => m.reads[0]!.answer());
    expect([m.picked(), m.focus()]).toEqual([[], 192]);
  });

  test("Escape stops the first range that waits", async () => {
    const m = await far();
    m.control.hold = true;
    await m.click(195, SHIFT);
    expect((await press(m.list, "Escape")).defaultPrevented).toBe(true);
    await m.run(() => m.reads[0]!.answer());
    expect([m.picked(), m.focus()]).toEqual([[], 120]);
    // Nothing waits now, so the key is free.
    expect((await press(m.list, "Escape")).defaultPrevented).toBe(false);
  });

  test("a waiting read does not hold the new list after Refresh", async () => {
    const m = await far();
    m.control.hold = true;
    await m.click(195, SHIFT);
    m.control.hold = false;
    await m.run(() => m.view.refresh());
    expect((await press(m.list, "Escape")).defaultPrevented).toBe(false);
    // Refresh keeps the scroll offset (spec FR-005), so row 118 needs a scroll.
    await m.wheel(110);
    // The waiting read of the old view has no answer yet.
    await m.click(118, CTRL);
    expect([m.picked(), m.focus()]).toEqual([[118, 120], 118]);
  });

  test("a second Ctrl+click during the read of the first one applies after it", async () => {
    const m = await far();
    m.control.hold = true;
    await m.click(191, CTRL);
    await m.click(193, CTRL);
    expect([m.reads.length, m.picked()]).toEqual([1, []]);
    await m.run(() => m.reads[0]!.answer());
    expect([m.picked(), m.focus()]).toEqual([[120, 191, 193], 193]);
  });

  test("a plain click drops every waiting Ctrl+click", async () => {
    const m = await far();
    m.control.hold = true;
    await m.click(191, CTRL);
    await m.click(193, CTRL);
    await m.click(195);
    await m.run(() => m.reads[0]!.answer());
    expect([m.picked(), m.focus()]).toEqual([[], 195]);
  });

  test("the removal of the focus row moves the focus without a scroll", async () => {
    const m = await mount({ total: 500, loaded: 500 });
    await m.click(3);
    await m.wheel(100);
    const top = m.list.scrollTop;
    await m.click(102, CTRL);
    await m.click(102, CTRL);
    expect([m.picked(), m.focus(), m.shown.at(-1)]).toEqual([[], 3, oid(3)]);
    expect(m.list.scrollTop).toBe(top);
    expect(m.option(104)).not.toBeNull();
    // The keys go on from the focus row.
    await press(m.list, "ArrowDown");
    expect(m.focus()).toBe(4);
  });

  test("a list change ends the waiting range", async () => {
    const m = await far();
    m.control.hold = true;
    await m.click(195, SHIFT);
    m.control.hold = false;
    await m.run(() => m.view.refresh());
    await m.run(() => m.reads[0]!.answer());
    expect(m.picked()).toEqual([]);
  });
});

describe("two filters of one view are two lists", () => {
  // Filter A lists every second commit, and filter B lists every third one.
  const filtered = async (cacheLimit?: number) => {
    const rule = { every: 2 };
    const m = await mount({ total: 3000, loaded: 3000, matches: (i) => i % rule.every === 0 }, cacheLimit);
    await m.run(() => m.view.search("a", "filter"));
    const second = () => {
      rule.every = 3;
      return m.view.search("b", "filter");
    };
    return { ...m, second };
  };

  test("a read of filter A gives no row to filter B", async () => {
    const m = await filtered(1);
    await m.run(() => m.view.select(oid(240), 120, "filter", true, "store"));
    await m.wheel(190);
    m.control.hold = true;
    await m.click(192, CTRL);
    expect(m.reads).toHaveLength(1);
    m.control.hold = false;
    await m.run(m.second);
    // The cache of B does not hold row 192, so no shown row can prove the commit.
    await m.wheel(500);
    expect(m.view.row(192)).toBeUndefined();
    await m.run(() => m.reads[0]!.answer());
    expect(m.picked()).toEqual([]);
  });

  test("the focus row and the cached rows of filter A start no selection in filter B", async () => {
    const m = await filtered();
    await m.click(4);
    m.control.hold = true;
    // The start of B still waits for the row of the kept commit, so the focus row holds its index of A.
    await m.run(m.second);
    expect(m.focus()).toBe(4);
    m.control.hold = false;
    await m.click(6, CTRL);
    // Commit 8 is the kept focus row. No other commit stands in for it.
    expect(m.picked()).toEqual([]);
    expect(m.view.getState().selection).toMatchObject({ id: oid(18), index: 6 });
  });
});

describe("a row that another commit takes", () => {
  test("a read that names another commit than the shown row selects nothing", async () => {
    const m = await mount({ total: 2000, loaded: 2000 }, 1);
    await m.scroll(120);
    await m.wheel(190);
    m.control.hold = true;
    await m.click(195, SHIFT);
    await m.run(() => m.reads[0]!.answer((rows) => rows.map((r) => (r.index === 192 ? { ...r, oid: oid(999) } : r))));
    expect([m.picked(), m.focus()]).toEqual([[], 120]);
  });
});

describe("reset rules", () => {
  const three = async (options: Partial<FakeOptions> = {}) => {
    const m = await mount(options);
    await m.click(2);
    await m.click(5);
    await m.click(7, SHIFT);
    expect(m.picked()).toEqual([5, 6, 7]);
    return m;
  };

  test("a find, Go to, Back, and End select one row", async () => {
    for (const action of [
      (m: Awaited<ReturnType<typeof three>>) => m.view.find("Commit 9", 0),
      (m: Awaited<ReturnType<typeof three>>) => m.view.goToOid(oid(11)),
      (m: Awaited<ReturnType<typeof three>>) => m.view.back(),
      (m: Awaited<ReturnType<typeof three>>) => m.view.end(),
    ]) {
      const m = await three();
      await m.run(() => action(m));
      expect(m.picked()).toEqual([]);
      expect(m.marked().length).toBeLessThanOrEqual(1);
      expect(m.focus()).not.toBe(7);
    }
  });

  test("a find or Go to without a result keeps the selection", async () => {
    const m = await three({ total: 40 });
    await m.run(() => m.view.find("zzz", 0));
    await m.run(() => m.view.goToOid(oid(999)));
    expect(m.picked()).toEqual([5, 6, 7]);
  });

  test("Refresh, a scope change, and a first-parent change keep only the focus row, at once", async () => {
    for (const action of ["refresh", "scope", "firstParent", "open"] as const) {
      const m = await three();
      let during: number[] = [-1];
      await m.run(() => {
        void (action === "refresh" ? m.view.refresh() : action === "scope" ? m.view.setScope("current") : action === "firstParent" ? m.view.setFirstParent(true) : m.view.open("all", false));
        during = m.picked();
      });
      expect(during).toEqual([]);
      // 002 FR-034: a repository open shows no selected row.
      expect([m.picked(), m.focus()]).toEqual([[], action === "open" ? null : 7]);
    }
  });

  test("a repository close empties it", async () => {
    const m = await three();
    await m.run(() => m.view.close());
    expect([m.picked(), m.view.getState().selection]).toEqual([[], null]);
  });

  test("a filter ends it when the list changes, and the end of the filter does not bring it back", async () => {
    const m = await three({ matches: (i) => i % 7 === 0, hold: { search: true } });
    await m.run(() => m.view.search("x", "filter"));
    expect(m.view.filterMode()).toBe(true);
    expect(m.picked()).toEqual([]);
    await m.run(() => m.view.clearSearch());
    expect(m.picked()).toEqual([]);
  });

  test("a highlight search shows the same list, so it keeps the selection. A match move selects one row", async () => {
    const m = await three({ matches: (i) => i % 7 === 0 });
    await m.run(() => m.view.search("x", "highlight"));
    expect(m.view.getState().search?.state).toBe("finished");
    expect(m.picked()).toEqual([5, 6, 7]);
    await m.run(() => m.view.match("next"));
    expect([m.picked(), m.focus()]).toEqual([[], 14]);
  });

  test("a plain move to a row that is not loaded ends it at once", async () => {
    const m = await mount({ total: 2000, loaded: 2000 }, 1);
    await m.click(1);
    await m.click(3, SHIFT);
    await m.wheel(1000);
    expect(m.view.row(4)).toBeUndefined();
    let during: number[] = [-1];
    await m.run(() => {
      m.list.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      during = m.picked();
    });
    expect(during).toEqual([]);
  });
});
