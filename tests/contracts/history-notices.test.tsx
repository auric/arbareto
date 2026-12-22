// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T039: the "References changed" notice, Refresh, stale views, and the branch scope (plan.md D6, contract Δ8). Spec FR-005 to FR-008, FR-049, SC-012.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import type { RefEntry, RefsResult } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { createFake, oid, stubLayout, TARGET, viewIdOf, type FakeOptions } from "./history-fake";

printOrigin("../../src/frontend/history/HistoryList.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/NoticeBand.tsx", import.meta.dir);
printOrigin("../../src/frontend/refs/ReferencesSidebar.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { HistoryList, CHIP_TEXT } = await import("../../src/frontend/history/HistoryList");
const { createHistoryView, refsChanged } = await import("../../src/frontend/state/history-view");
const { NoticeBand } = await import("../../src/frontend/app/NoticeBand");
const { ReferencesSidebar, SHOW_BRANCH_HISTORY } = await import("../../src/frontend/refs/ReferencesSidebar");

let restore: () => void = () => {};
beforeAll(() => void (restore = stubLayout(800)));
afterAll(() => restore());

const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
});
async function show(node: ReactNode): Promise<HTMLElement> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(node));
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  return host;
}
const settle = () =>
  act(async () => {
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
const text = (element: Element | null) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
const button = (host: ParentNode, name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => text(b) === name || b.getAttribute("aria-label") === name);

async function mount(options: FakeOptions) {
  const fake = createFake(options);
  // `setHead`: the head of the next views.
  let head: object | null = null;
  const openHistory: typeof fake.bridge.openHistory = async (...args) => {
    const response = await fake.bridge.openHistory(...args);
    return head === null ? response : { ...response, result: { ...(response.result as object), head } };
  };
  // `failRows`: the state and code of the next reads that locate a row.
  let rowsFailure: { state: "rejected" | "failed"; code: string } | null = null;
  // `holdRows`: the reads that locate a row wait for it.
  let rowsHold: Promise<void> | null = null;
  let locates = 0;
  const readHistoryRows: typeof fake.bridge.readHistoryRows = async (...args) => (args[1].text === "none" && (locates++, await rowsHold), rowsFailure !== null && args[1].text === "none" ? ({ requestId: "r", ...rowsFailure } as never) : fake.bridge.readHistoryRows(...args));
  const view = createHistoryView({ ...fake.bridge, openHistory, readHistoryRows }, TARGET);
  const scopes: string[] = [];
  const host = await show(<HistoryList view={view} entries={[]} density="compact" onSelect={() => {}} onScope={(scope) => void scopes.push(scope)} />);
  await act(async () => void (await view.open("all", false)));
  await settle();
  const list = host.querySelector<HTMLElement>('[role="listbox"]')!;
  return { fake, view, host, list, scopes, setHead: (next: object) => void (head = next), failRows: (next: typeof rowsFailure) => void (rowsFailure = next), holdRows: (next: typeof rowsHold) => void (rowsHold = next), locates: () => locates };
}
async function run(step: () => Promise<unknown> | unknown) {
  await act(async () => void (await step()));
  await settle();
}

describe("feature 004 plan D15: a succeeded result of unknown form", () => {
  test("openHistory without a viewId names the unknown form, not the state", async () => {
    const fake = createFake({ total: 10, loaded: 10 });
    const view = createHistoryView({ ...fake.bridge, openHistory: async () => ({ requestId: "r", state: "succeeded" as const, result: {} }) } as typeof fake.bridge, TARGET);
    const host = await show(<HistoryList view={view} entries={[]} density="compact" onSelect={() => {}} onScope={() => {}} />);
    await run(() => view.open("all", false));
    expect(view.getState().openFailure).toMatchObject({ code: null });
    expect(text(host)).toContain("The history did not load: the result has an unknown form.");
    expect(text(host)).not.toContain("succeeded");
  });
});

describe("contract Δ8: References changed", () => {
  test("a newer refsDigest or workspace HEAD shows the notice, and the view keeps its rows and labels", async () => {
    const { view, fake, host } = await mount({ total: 10, loaded: 10 });
    const opened = view.getState().view!;
    expect(refsChanged(opened, opened.refsDigest, opened.head)).toBe(false);
    expect(refsChanged(opened, "b".repeat(64), opened.head)).toBe(true);
    expect(refsChanged(opened, opened.refsDigest, { state: "detached", oid: oid(3) })).toBe(true);
    expect(refsChanged(null, "b".repeat(64), null)).toBe(false);
    const before = [...host.querySelectorAll('[role="option"]')].map((o) => o.getAttribute("aria-label"));
    let refreshed = 0;
    const band = await show(<NoticeBand operationState="normal" conflicted={0} refsChanged={<button onClick={() => void refreshed++}>Refresh</button>} />);
    expect(text(band)).toContain("References changed. History still shows the references from when it opened.");
    await act(async () => button(band, "Refresh")!.click());
    expect(refreshed).toBe(1);
    expect([...host.querySelectorAll('[role="option"]')].map((o) => o.getAttribute("aria-label"))).toEqual(before);
    expect(fake.of("openHistory")).toHaveLength(1);
    expect(await show(<NoticeBand operationState="normal" conflicted={0} />).then((h) => h.childElementCount)).toBe(0);
  });

  test("Refresh keeps the selected commit through loadHistory need {oid}, with progress and Cancel", async () => {
    const { view, fake, host, list } = await mount({ total: 1_000_000, hold: { load: true } });
    await run(() => fake.release());
    await act(async () => list.focus());
    for (let i = 0; i < 4; i++) await act(async () => void list.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    await settle();
    expect(view.getState().selection?.id).toBe(oid(2));
    void view.refresh();
    await settle();
    expect(fake.of("openHistory")).toHaveLength(2);
    expect(fake.of("loadHistory").at(-1)).toEqual({ viewId: viewIdOf(2), need: { oid: oid(2) } });
    expect(text(host)).toContain("Loading commits up to the selected commit…");
    expect(button(host, "Cancel")).toBeDefined();
    await run(() => fake.release());
    expect(view.getState().selection?.id).toBe(oid(2));
  });

  test("Refresh keeps the scroll offset without a selected row, and when the selected row is out of view", async () => {
    const { view, list } = await mount({ total: 20_000 });
    const scroll = async (top: number) => {
      await act(async () => {
        list.scrollTop = top;
        list.dispatchEvent(new Event("scroll"));
      });
      await settle();
    };
    // The second offset is after the first load.
    for (const top of [1_000 * 22, 6_000 * 22]) {
      await scroll(top);
      if (list.scrollTop !== top) await scroll(top);
      if (list.scrollTop !== top) await scroll(top);
      expect(list.scrollTop).toBe(top);
      await run(() => view.refresh());
      expect(list.scrollTop).toBe(top);
    }
    await run(() => view.select(oid(3), 3));
    await scroll(1_000 * 22);
    await run(() => view.refresh());
    expect(view.getState().selection?.id).toBe(oid(3));
    expect(list.scrollTop).toBe(1_000 * 22);
  });

  test("a Refresh of a hidden list keeps the scroll offset for the time when it shows", async () => {
    const { view, list } = await mount({ total: 1_000 });
    await act(async () => {
      list.scrollTop = 100 * 22;
      list.dispatchEvent(new Event("scroll"));
    });
    await run(() => view.select(oid(105), 105));
    expect(list.scrollTop).toBe(100 * 22);
    Object.defineProperty(list, "clientHeight", { configurable: true, value: 0 });
    await run(() => view.refresh());
    delete (list as unknown as Record<string, unknown>).clientHeight;
    // happy-dom reports no resize, so a store selection of the same row renders the list.
    await run(() => view.select(oid(105), 105, "full", false, "store"));
    expect(list.scrollTop).toBe(100 * 22);
  });

  describe("the kept scroll offset", () => {
    const scrollTo = async (list: HTMLElement, top: number) => {
      await act(async () => {
        list.scrollTop = top;
        list.dispatchEvent(new Event("scroll"));
      });
      await settle();
      expect(list.scrollTop).toBe(top);
    };
    const away = async (options: Partial<FakeOptions> = {}) => {
      const m = await mount({ total: 1_000, ...options });
      await run(() => m.view.select(oid(3), 3));
      await scrollTo(m.list, 500 * 22);
      return m;
    };
    const hide = (list: HTMLElement) => Object.defineProperty(list, "clientHeight", { configurable: true, value: 0 });
    const unhide = (list: HTMLElement) => delete (list as unknown as Record<string, unknown>).clientHeight;
    const shownRow = (host: HTMLElement) => host.querySelector('[role="option"][aria-selected="true"]')?.getAttribute("data-row-id") ?? null;

    test("Back from Blame shows the selected row after a refresh of the hidden list", async () => {
      const { view, list, host } = await away();
      hide(list);
      await run(() => view.refresh());
      unhide(list);
      await run(() => view.revealSelection());
      expect(shownRow(host)).toBe(oid(3));
    });

    test("Back from Blame during a refresh shows the selected row", async () => {
      const { view, list, host } = await away();
      hide(list);
      await act(async () => {
        const refreshed = view.refresh();
        unhide(list);
        view.revealSelection();
        await refreshed;
      });
      await settle();
      expect(shownRow(host)).toBe(oid(3));
    });

    test("Go to the selected commit shows its row during a refresh, and while the list is hidden", async () => {
      const { view, list, host } = await away();
      await act(async () => void (await Promise.all([view.refresh(), view.goToOid(oid(3))])));
      await settle();
      expect(shownRow(host)).toBe(oid(3));
      await scrollTo(list, 500 * 22);
      hide(list);
      await run(() => view.refresh());
      await run(() => view.goToOid(oid(3)));
      unhide(list);
      // happy-dom reports no resize, so a store selection of the same row renders the list.
      await run(() => view.select(oid(3), 3, "full", false, "store"));
      expect(shownRow(host)).toBe(oid(3));
    });

    test("scope current: the offset stays on the same branch, and another branch starts at the top", async () => {
      const head = { state: "branch" as const, target: "refs/heads/main", oid: oid(0) };
      const m = await mount({ total: 1_000, head });
      await run(() => m.view.setScope("current"));
      await scrollTo(m.list, 500 * 22);
      await run(() => m.view.refresh());
      expect(m.list.scrollTop).toBe(500 * 22);
      m.setHead({ ...head, target: "refs/heads/topic" });
      await run(() => m.view.refresh());
      expect(m.list.scrollTop).toBe(0);
    });

    // 019 T051.
    for (const key of ["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Enter"])
      test(`${key} before the rows of a refresh arrive moves no selection`, async () => {
        const options: FakeOptions = { total: 1_000, hold: { load: false } };
        const { view, fake, list } = await mount(options);
        await run(() => view.select(oid(500), 500));
        await act(async () => list.focus());
        const press = (name: string) => act(async () => void list.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));
        options.hold!.load = true;
        await act(async () => {
          void view.refresh();
        });
        await press(key);
        expect(view.getState().selection?.id).toBe(oid(500));
        await settle();
        // The view is open, and its load up to the selected commit still runs.
        await press(key);
        expect(view.getState().selection?.id).toBe(oid(500));
        await run(() => fake.release());
        expect(view.getState().selection?.id).toBe(oid(500));
        await press("ArrowDown");
        await settle();
        expect(view.getState().selection?.id).toBe(oid(501));
      });

    const arrow = async (list: HTMLElement, name = "ArrowDown") => {
      await act(async () => void list.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));
      await settle();
    };

    test("no selected row, a refresh under the file search, then Back: the keys work and the offset stays", async () => {
      const { view, list } = await mount({ total: 1_000 });
      await scrollTo(list, 500 * 22);
      hide(list);
      await run(() => view.refresh());
      await run(() => view.revealSelection());
      unhide(list);
      // happy-dom reports no resize. `retry` renders the list and demands its window.
      await run(() => view.retry());
      expect(list.scrollTop).toBe(500 * 22);
      await act(async () => list.focus());
      await arrow(list);
      expect(view.getState().selection?.id).toBe("index");
    });

    for (const failure of [{ state: "rejected", code: "BUSY" }, { state: "failed", code: "DEADLINE" }] as const)
      test(`a ${failure.code} of the row read of the kept place: the first key shows the kept commit, the next one steps`, async () => {
        const m = await mount({ total: 1_000 });
        await run(() => m.view.select(oid(500), 500));
        await act(async () => m.list.focus());
        m.failRows(failure);
        await run(() => m.view.refresh());
        m.failRows(null);
        await arrow(m.list);
        expect(m.view.selectedIndex()).toBe(500);
        await arrow(m.list);
        expect(m.view.getState().selection?.id).toBe(oid(501));
      });

    // The fake lists the replacement commit oid(503) at row 503, so the old row number names another commit.
    const amend = { from: oid(500), to: oid(503), amend: true };
    for (const [key, shiftKey, expected] of [["ArrowDown", false, 504], ["ArrowUp", false, 502], ["Enter", false, 503], ["ArrowDown", true, 504]] as const)
      test(`${shiftKey ? "Shift+" : ""}${key} between the load and the row read waits; the next one starts at the new row`, async () => {
        const m = await mount({ total: 1_000 });
        await run(() => m.view.select(oid(500), 500));
        await act(async () => m.list.focus());
        const press = () => run(() => void m.list.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true })));
        let release = () => {};
        m.holdRows(new Promise((resolve) => (release = resolve)));
        void m.view.refresh(amend);
        await settle();
        expect([m.view.getState().opening, m.view.getState().load]).toEqual([false, null]);
        await press();
        expect(m.view.getState().selection?.id).toBe(oid(503));
        expect(m.view.getState().picked).toEqual([]);
        m.holdRows(null);
        await run(release);
        expect(m.view.selectedIndex()).toBe(503);
        await press();
        expect(m.view.getState().selection?.id).toBe(oid(expected));
      });

    test("after a BUSY row read, the list states it with Refresh, and a move key reads again and shows the new row", async () => {
      const m = await mount({ total: 1_000 });
      await run(() => m.view.select(oid(500), 500));
      await act(async () => m.list.focus());
      m.failRows({ state: "rejected", code: "BUSY" });
      await run(() => m.view.refresh(amend));
      const failure = "Arbareto cannot continue this history list: BUSY.";
      expect(text(m.host)).toContain(failure);
      expect(button(m.host, "Refresh")).toBeDefined();
      await arrow(m.list);
      expect(m.view.getState().selection?.id).toBe(oid(503));
      expect(text(m.host)).toContain(failure);
      m.failRows(null);
      await arrow(m.list);
      expect(m.view.selectedIndex()).toBe(503);
      expect(text(m.host)).not.toContain(failure);
      await arrow(m.list);
      expect(m.view.getState().selection?.id).toBe(oid(504));
    });

    test("after a failed load and a failed row read, each move key only looks for the kept commit", async () => {
      const options: FakeOptions = { total: 1_000 };
      const m = await mount(options);
      await run(() => m.view.select(oid(500), 500));
      await act(async () => m.list.focus());
      options.loadResponse = () => ({ requestId: "r", state: "rejected", code: "BUSY" }) as never;
      m.failRows({ state: "rejected", code: "BUSY" });
      await run(() => m.view.refresh(amend));
      await arrow(m.list);
      m.failRows(null);
      for (const key of ["ArrowDown", "ArrowDown", "PageDown", "Enter"]) {
        await arrow(m.list, key);
        expect(m.view.getState().selection?.id).toBe(oid(503));
      }
      delete options.loadResponse;
      await arrow(m.list);
      expect(m.view.selectedIndex()).toBe(503);
      await arrow(m.list);
      expect(m.view.getState().selection?.id).toBe(oid(504));
    });

    test("during a running filter search of a refresh, a move key shows the kept commit, and the next one steps from it", async () => {
      const options: FakeOptions = { total: 1_000, loaded: 1_000, matches: () => true, hold: { search: false } };
      const m = await mount(options);
      await run(() => m.view.search("Commit", "filter"));
      await run(() => m.view.select(oid(500), 500));
      await act(async () => m.list.focus());
      options.hold!.search = true;
      void m.view.refresh(amend);
      await settle();
      expect(m.view.getState().search?.state).toBe("running");
      await arrow(m.list);
      expect(m.view.selectedIndex()).toBe(503);
      await run(() => m.fake.release());
      expect(m.view.selectedIndex()).toBe(503);
      await arrow(m.list);
      expect(m.view.getState().selection?.id).toBe(oid(504));
    });

    test("a held move key during a running filter search has at most one read of the kept commit", async () => {
      const options: FakeOptions = { total: 1_000, loaded: 1_000, matches: () => true, hold: { search: false } };
      const m = await mount(options);
      await run(() => m.view.search("Commit", "filter"));
      await run(() => m.view.select(oid(500), 500));
      await act(async () => m.list.focus());
      options.hold!.search = true;
      void m.view.refresh(amend);
      await settle();
      let release = () => {};
      m.holdRows(new Promise((resolve) => (release = resolve)));
      const reads = m.locates();
      for (let i = 0; i < 30; i++) await arrow(m.list);
      expect(m.locates()).toBe(reads + 1);
      m.holdRows(null);
      await run(release);
      expect(m.view.selectedIndex()).toBe(503);
    });

    test("a move key in an ended view without the row of the kept commit opens a new view, as Refresh does", async () => {
      const m = await mount({ total: 1_000 });
      await run(() => m.view.select(oid(500), 500));
      await act(async () => m.list.focus());
      m.failRows({ state: "rejected", code: "UNKNOWN_TARGET" });
      await run(() => m.view.refresh(amend));
      expect(m.view.getState().stale?.code).toBe("UNKNOWN_TARGET");
      m.failRows(null);
      const opens = m.fake.of("openHistory").length;
      await arrow(m.list);
      expect(m.fake.of("openHistory")).toHaveLength(opens + 1);
      expect(m.view.getState().stale).toBeNull();
      expect(m.view.selectedIndex()).toBe(503);
    });

    test("a kept commit that is gone after a BUSY row read: the first key states it, the next one starts at the top", async () => {
      const m = await mount({ total: 1_000 });
      await run(() => m.view.select(oid(500), 500));
      await act(async () => m.list.focus());
      m.failRows({ state: "rejected", code: "BUSY" });
      m.fake.setTotal(400);
      await run(() => m.view.refresh());
      m.failRows(null);
      await arrow(m.list);
      expect(m.view.getState().notice).toMatchObject({ kind: "missing", oid: oid(500) });
      expect(m.view.getState().selection?.id).toBe(oid(500));
      await arrow(m.list);
      expect(m.view.getState().selection?.id).toBe("index");
    });

    test("a view that opens empty frees the keys", async () => {
      const m = await mount({ total: 1_000 });
      await run(() => m.view.select(oid(500), 500));
      await act(async () => m.list.focus());
      m.fake.setTotal(0);
      await run(() => m.view.refresh());
      await arrow(m.list, "ArrowUp");
      expect(["working-directory", "index"]).toContain(m.view.getState().selection?.id ?? "");
    });

    test("scope current on a detached HEAD: an own commit keeps the offset, and a move from outside starts at the top", async () => {
      const detached = (n: number) => ({ state: "detached" as const, oid: oid(n) });
      const m = await mount({ total: 1_000, head: detached(0) });
      await run(() => m.view.setScope("current"));
      await scrollTo(m.list, 500 * 22);
      m.setHead(detached(5_000));
      await run(() => m.view.refresh({ from: oid(0), to: oid(5_000), amend: false }));
      expect(m.list.scrollTop).toBe(500 * 22);
      await run(() => m.view.refresh());
      expect(m.list.scrollTop).toBe(500 * 22);
      // The view starts from another commit than the parent of the own commit.
      m.setHead(detached(5_002));
      await run(() => m.view.refresh({ from: oid(5_001), to: oid(5_002), amend: false }));
      expect(m.list.scrollTop).toBe(0);
      await scrollTo(m.list, 500 * 22);
      m.setHead(detached(5_003));
      await run(() => m.view.refresh());
      expect(m.list.scrollTop).toBe(0);
    });

    test("an own Amend of the selected HEAD commit that is out of view does not scroll", async () => {
      const m = await mount({ total: 1_000 });
      await run(() => m.view.select(oid(0), 0));
      await scrollTo(m.list, 500 * 22);
      // The fake lists the replacement commit oid(1) at row 1, so the offset moves with it by one row of 26 px.
      await run(() => m.view.refresh({ from: oid(0), to: oid(1), amend: true }));
      expect(m.view.getState().selection?.id).toBe(oid(1));
      expect(m.list.scrollTop).toBe(500 * 22 + 26);
    });

    test("scope all: the offset stays after a branch switch", async () => {
      const m = await mount({ total: 1_000 });
      await scrollTo(m.list, 500 * 22);
      m.setHead({ state: "branch", target: "refs/heads/topic", oid: oid(0) });
      await run(() => m.view.refresh());
      expect(m.list.scrollTop).toBe(500 * 22);
    });

    test("another filter, another scope, and another repository start at the top", async () => {
      const m = await mount({ total: 1_000 });
      const filters: (() => Promise<unknown>)[] = [() => Promise.all([m.view.refresh(), m.view.search("Commit", "filter")]), () => m.view.setScope("current"), () => m.view.open("all", false)];
      for (const change of filters) {
        await scrollTo(m.list, 500 * 22);
        await run(change);
        expect(m.list.scrollTop).toBe(0);
        await run(() => m.view.clearSearch());
      }
    });
  });

  test("Refresh without the selected commit selects the checkout commit", async () => {
    const { view, fake } = await mount({ total: 50, loaded: 50 });
    await run(() => view.select(oid(40), 40));
    fake.setTotal(10);
    await run(() => view.refresh());
    expect(fake.of("loadHistory").at(-1)).toEqual({ viewId: viewIdOf(2), need: { oid: oid(40) } });
    expect(view.getState().selection?.id).toBe(oid(0));
  });

  test("Cancel of the Refresh load selects the checkout commit when it is loaded, else the first commit row", async () => {
    for (const [head, expected] of [
      [{ state: "branch" as const, target: "refs/heads/main", oid: oid(1) }, oid(1)],
      [{ state: "detached" as const, oid: oid(900) }, oid(0)],
    ] as const) {
      const { view, fake, host } = await mount({ total: 1_000, loaded: 3, head, hold: { load: true } });
      await run(() => fake.release());
      await run(() => view.select(oid(2), 2));
      void view.refresh();
      await settle();
      await act(async () => button(host, "Cancel")!.click());
      await settle();
      expect(view.getState().selection?.id).toBe(expected);
    }
  });

  test("a stale view keeps its rows, states its typed reason, and offers Refresh", async () => {
    let n = 0;
    const { view, fake, host, list } = await mount({ total: 1_000_000, loadResponse: () => (++n === 2 ? { requestId: "r", state: "failed", code: "HISTORY_CHANGED", result: { rows: 2077, complete: false, reason: "order" } } : null) });
    const rows = host.querySelectorAll('[role="option"]').length;
    await act(async () => {
      list.scrollTop = list.scrollHeight;
      list.dispatchEvent(new Event("scroll"));
    });
    await settle();
    expect(view.getState().stale).toEqual({ code: "HISTORY_CHANGED", reason: "order" });
    expect(text(host)).toContain("History changed: Git listed the commits in a different order. The shown rows stay, but no more rows load. Refresh to start a new history list.");
    expect(host.querySelectorAll('[role="option"]').length).toBeGreaterThanOrEqual(rows - 1);
    await act(async () => button(host, "Refresh")!.click());
    await settle();
    expect(fake.of("openHistory")).toHaveLength(2);
    expect(view.getState().stale).toBeNull();
  });

  test("a service restart marks the view stale", async () => {
    const { view, host } = await mount({ total: 10, loaded: 10 });
    await run(() => view.markStale());
    expect(text(host)).toContain("The Git service restarted, so this history list ended.");
    expect(button(host, "Refresh")).toBeDefined();
  });
});

describe("spec FR-049: the branch scope", () => {
  test("the scope has no tabs and defaults to all branches; the current-branch scope shows the removable chip", async () => {
    const { view, fake, host, scopes } = await mount({ total: 10, loaded: 10 });
    expect(fake.of("openHistory")[0]).toEqual({ scope: "all" });
    expect(document.querySelector('[role="tab"], [role="tablist"]')).toBeNull();
    expect(host.querySelector('[data-slot="scope-chip"]')).toBeNull();
    await run(() => view.setScope("current"));
    expect(fake.of("openHistory")[1]).toEqual({ scope: "current" });
    const chip = host.querySelector('[data-slot="scope-chip"]')!;
    expect(text(chip)).toContain(CHIP_TEXT);
    const remove = button(chip, "Show all branches")!;
    // A native button: Enter and Space activate it.
    expect(remove.tagName).toBe("BUTTON");
    expect(remove.getAttribute("aria-keyshortcuts")).toBe("Control+Shift+B");
    await act(async () => remove.click());
    expect(scopes).toEqual(["all"]);
  });

  test("a scope switch opens a new view and keeps the selected commit through need {oid}", async () => {
    const { view, fake } = await mount({ total: 50, loaded: 50 });
    await run(() => view.select(oid(7), 7));
    await run(() => view.setScope("current"));
    expect(fake.of("loadHistory").at(-1)).toEqual({ viewId: viewIdOf(2), need: { oid: oid(7) } });
    expect(view.getState().selection).toMatchObject({ id: oid(7), index: 7 });
  });

  test("with an active filter, a scope switch sends only searchHistory and keeps the mode", async () => {
    const { view, fake } = await mount({ total: 50, loaded: 50, matches: (i) => i % 10 === 0 });
    await run(() => view.search("Commit", "highlight"));
    const loads = fake.of("loadHistory").length;
    await run(() => view.setScope("current"));
    expect(fake.of("loadHistory")).toHaveLength(loads);
    expect(fake.of("searchHistory").at(-1)).toEqual({ viewId: viewIdOf(2), text: "Commit" });
    expect(view.getState().search).toMatchObject({ mode: "highlight", state: "finished" });
  });

  test("an empty repository and an unborn current branch show the empty state, and the filter is unavailable with its reason", async () => {
    for (const head of [{ state: "branch" as const, target: "refs/heads/main", oid: oid(0) }, { state: "unborn" as const, target: "refs/heads/main" }]) {
      const { host, fake } = await mount({ total: 0, startCount: 0, head });
      expect(text(host)).toContain("No commits yet");
      expect(text(host)).toContain("The filter needs at least one commit.");
      expect(host.querySelector<HTMLInputElement>('input[aria-label="Filter commit messages"]')!.disabled).toBe(true);
      expect(fake.of("loadHistory")).toHaveLength(0);
    }
  });
});

describe("spec FR-049: the branch context menu", () => {
  const entry = (name: string, commitId: string): RefEntry => ({
    kind: "branch",
    name,
    invalidUtf8: false,
    objectId: commitId,
    objectType: "commit",
    peeledId: null,
    peeledType: null,
    symref: null,
    upstream: null,
    upstreamPresent: false,
    commitId,
  });
  const REFS: RefsResult = { generation: 1, refs: [entry("feature", oid(1)), entry("main", oid(0))], refsDigest: "a".repeat(64), current: { name: "main", objectId: oid(0) }, completeness: { state: "complete" } };
  const row = (host: HTMLElement, start: string) => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((i) => i.getAttribute("aria-label")!.startsWith(start))!;
  const menuItem = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => text(i).startsWith(SHOW_BRANCH_HISTORY));

  async function sidebar() {
    const calls: number[] = [];
    const host = await show(<ReferencesSidebar refs={REFS} failure={null} onSelectCommit={async () => "found" as const} onRefresh={() => {}} repository="menu-repository" onShowBranchHistory={() => void calls.push(1)} />);
    return { host, calls };
  }

  test("only the current branch opens the menu, and its item selects the current-branch scope", async () => {
    const { host, calls } = await sidebar();
    await act(async () => void row(host, "feature,").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    await settle();
    expect(menuItem()).toBeUndefined();
    expect(row(host, "main,").getAttribute("aria-haspopup")).toBe("menu");
    await act(async () => void row(host, "main,").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    await settle();
    expect(menuItem()).toBeDefined();
    // Feature 019 plan.md D12 "Menu icons" (user decision 2026-12-14).
    expect(menuItem()!.querySelector('[data-slot="menu-icon"] svg')).not.toBeNull();
    await act(async () => menuItem()!.click());
    await settle();
    expect(calls).toEqual([1]);
  });

  for (const [name, init] of [
    ["Shift+F10", { key: "F10", shiftKey: true }],
    ["the Menu key", { key: "ContextMenu" }],
  ] as const)
    test(`${name} opens the menu, and the item works from the keyboard`, async () => {
      const { host, calls } = await sidebar();
      const main = row(host, "main,");
      await act(async () => main.focus());
      await act(async () => void main.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })));
      await settle();
      const item = menuItem()!;
      expect(item).toBeDefined();
      await act(async () => item.focus());
      await act(async () => void item.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
      await settle();
      expect(calls).toEqual([1]);
    });
});
