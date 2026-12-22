// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T031: the Go to commit popover and the notice of `src/frontend/history/GoToCommit.tsx` and `HistoryList.tsx`.
// Spec FR-010 to FR-015 and FR-024, plan.md D3, D11, D12, and "Texts". The rows come from the T038 fake bridge: row i is commit `oid(i)`.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { BridgeResponse } from "../../src/frontend/bridge";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { createFake, oid, stubLayout, TARGET } from "./history-fake";
import { keyboardFocus, tooltipText } from "./sync-fake";

printOrigin("../../src/frontend/history/GoToCommit.tsx", import.meta.dir);
printOrigin("../../src/frontend/views/HistoryView.tsx", import.meta.dir);
registerDom();
const { button, click, mountNav, press, selected, settle, text, type, unmountAll } = await import("./history-nav-fake");
const { createHistoryView, createInspection } = await import("../../src/frontend/state/history-view");
const { createRoot } = await import("react-dom/client");
const { BlameView } = await import("../../src/frontend/blame/BlameView");

let restore: () => void = () => {};
beforeAll(() => void (restore = stubLayout(800)));
afterAll(() => restore());
afterEach(unmountAll);

const popup = () => document.querySelector<HTMLElement>('[data-slot="go-to-commit"]');
const field = () => popup()?.querySelector<HTMLInputElement>("input") ?? null;
const rejected = (code: string, result: Record<string, unknown> = {}): BridgeResponse => ({ requestId: "r", state: "rejected", code: code as BridgeResponse["code"], result });
const notes = (host: HTMLElement) => text(host);
// The scope chip of the heading also has a Show all branches button.
const noticeButton = (host: HTMLElement, name: string) => {
  const notice = host.querySelector('[data-slot="nav-notice"]');
  return notice === null ? null : button(notice, name);
};

async function openPopover(host: HTMLElement) {
  await click(button(host, "Go to commit")!);
  expect(popup()).not.toBeNull();
}
async function goTo(value: string) {
  await type(field()!, value);
  await press(field()!, "Enter");
}

describe("FR-010: the heading button and Ctrl+Shift+G", () => {
  test("the button names Go to commit and its key", async () => {
    const { host } = await mountNav({ total: 10, loaded: 10 });
    const go = button(host, "Go to commit")!;
    expect(go.getAttribute("aria-keyshortcuts")).toBe("Control+Shift+G");
    await keyboardFocus(go);
    expect(tooltipText()).toBe("Go to commit (Ctrl+Shift+G)");
  });

  test("Ctrl+Shift+G in the list and in the details opens the popover with focus in the field", async () => {
    const { list, details } = await mountNav({ total: 10, loaded: 10 });
    list.focus();
    const event = await press(list, "G", { ctrlKey: true, shiftKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(popup()).not.toBeNull();
    expect(document.activeElement).toBe(field());
    expect(text(popup()!.querySelector("label"))).toBe("Commit ID or reference");
    await press(field()!, "Escape");
    expect(popup()).toBeNull();
    details.focus();
    await press(details, "G", { ctrlKey: true, shiftKey: true });
    expect(document.activeElement).toBe(field());
  });

  test("Ctrl+Shift+G in an editable field does nothing", async () => {
    const { host } = await mountNav({ total: 10, loaded: 10 });
    const filter = host.querySelector<HTMLInputElement>('input[aria-label="Filter commit messages"]')!;
    filter.focus();
    const event = await press(filter, "G", { ctrlKey: true, shiftKey: true });
    expect(event.defaultPrevented).toBe(false);
    expect(popup()).toBeNull();
  });

  test("Escape closes the popover and returns focus to the button", async () => {
    const { host } = await mountNav({ total: 10, loaded: 10 });
    await openPopover(host);
    await press(field()!, "Escape");
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(button(host, "Go to commit"));
  });
});

describe("FR-011 to FR-013, FR-015: Enter resolves the text", () => {
  test("a found commit is selected, the popover closes, and the commit is one navigation entry", async () => {
    const { fake, view, host } = await mountNav({ total: 10, loaded: 10 });
    await openPopover(host);
    await goTo("5");
    expect(fake.of("resolveRevision")).toEqual([{ text: "5" }]);
    expect(selected(view)).toBe(oid(5));
    expect(popup()).toBeNull();
    expect(view.getState().navigation.entries.map((e) => e.oid)).toEqual([oid(5)]);
  });

  test("the text goes to Git unchanged, and a refusal keeps the popover and the text", async () => {
    const { fake, view, host } = await mountNav({ total: 10, loaded: 10 });
    await openPopover(host);
    await goTo(" 5 ");
    expect(fake.of("resolveRevision")).toEqual([{ text: " 5 " }]);
    expect(text(popup()!.querySelector('[role="alert"]'))).toBe('Git did not resolve " 5 " to a commit.');
    expect(field()!.value).toBe(" 5 ");
    expect(field()!.getAttribute("aria-invalid")).toBe("true");
    expect(selected(view)).toBeNull();
  });

  test("Enter with an empty field sends no request", async () => {
    const { fake, host } = await mountNav({ total: 10, loaded: 10 });
    await openPopover(host);
    await press(field()!, "Enter");
    expect(fake.of("resolveRevision")).toEqual([]);
    expect(text(popup()!.querySelector('[role="alert"]'))).toBe("Type a commit ID or a reference.");
  });

  test.each([
    ["line-break", "The text has a line break. Remove it."],
    ["nul", "The text has a NUL character. Remove it."],
    ["length", "The text is longer than 1,024 bytes."],
  ])("the INVALID_REVISION_TEXT reason %s has its text", async (reason, message) => {
    const { host } = await mountNav({ total: 10, loaded: 10, resolve: () => rejected("INVALID_REVISION_TEXT", { reason }) });
    await openPopover(host);
    await goTo("x");
    expect(text(popup()!.querySelector('[role="alert"]'))).toBe(message);
    expect(field()!.value).toBe("x");
  });

  test("MALFORMED_GIT_OUTPUT has its text", async () => {
    const { host } = await mountNav({ total: 10, loaded: 10, resolve: () => rejected("MALFORMED_GIT_OUTPUT") });
    await openPopover(host);
    await goTo("HEAD~2");
    expect(text(popup()!.querySelector('[role="alert"]'))).toBe("Git gave output that Arbareto cannot read: MALFORMED_GIT_OUTPUT.");
  });

  test("Cancel in Resolving… wins over a read that still succeeds: no selection, no navigation entry, the popover stays (T053)", async () => {
    const { fake, view, host } = await mountNav({ total: 10, loaded: 10 });
    const original = fake.bridge.resolveRevision;
    let release = () => {};
    fake.bridge.resolveRevision = (...args) => new Promise((resolve) => (release = () => resolve(original(...args))));
    await openPopover(host);
    await goTo("5");
    expect(text(popup()!.querySelector('[role="status"]'))).toContain("Resolving");
    await click(button(popup()!, "Cancel")!);
    release();
    await settle();
    expect(selected(view)).toBeNull();
    expect(view.getState().navigation.entries).toEqual([]);
    expect(popup()).not.toBeNull();
    expect(popup()!.querySelector('[role="status"]')).toBeNull();
    expect(popup()!.querySelector('[role="alert"]')).toBeNull();
    expect(field()!.value).toBe("5");
  });
});

describe("FR-014 and FR-024: the notice and its actions", () => {
  test("a commit outside the current-branch scope keeps the selection and offers Show all branches", async () => {
    const { fake, view, host } = await mountNav({ total: 10, loaded: 10 });
    view.select(oid(2), 2);
    await view.setScope("current");
    await settle();
    await openPopover(host);
    await goTo("c");
    expect(selected(view)).toBe(oid(2));
    expect(notes(host)).toContain(`Commit ${oid(12).slice(0, 12)} is not in the shown history.`);
    // Without `live`, the visible text is the accessible copy.
    expect(host.querySelector('[data-slot="nav-notice"] span[aria-hidden]')).toBeNull();
    expect(noticeButton(host, "Show all parents")).toBeNull();
    expect(noticeButton(host, "Clear filter")).toBeNull();
    const opens = fake.of("openHistory").length;
    await click(noticeButton(host, "Show all branches")!);
    expect(fake.of("openHistory").slice(opens)).toEqual([{ scope: "all" }]);
    // Plan.md D3: after the change, Go to runs again with the same commit ID.
    expect(fake.of("readHistoryRows").at(-1)).toMatchObject({ at: { oid: oid(12) } });
  });

  test("First parent only and filter mode offer their actions, and no action runs by itself", async () => {
    const { fake, view, host } = await mountNav({ total: 10, loaded: 10, matches: (i) => i % 2 === 0 });
    await view.setFirstParent(true);
    await view.search("Commit", "filter");
    await settle();
    const opens = fake.of("openHistory").length;
    await openPopover(host);
    await goTo("c");
    expect(noticeButton(host, "Show all parents")).not.toBeNull();
    expect(noticeButton(host, "Clear filter")).not.toBeNull();
    expect(noticeButton(host, "Show all branches")).toBeNull();
    expect(fake.of("openHistory")).toHaveLength(opens);
  });

  test("a view stopped at its commit limit states the limit and offers no action", async () => {
    const limited: BridgeResponse = { requestId: "r", state: "limited", code: "OUTPUT_LIMIT", result: { rows: 10, complete: false, reason: "HISTORY_VIEW_COMMITS" } };
    const { view, host } = await mountNav({ total: 1000, loaded: 10, loadResponse: () => limited });
    await view.setScope("current");
    await settle();
    await openPopover(host);
    await goTo("1f4");
    expect(notes(host)).toContain(`The history stopped at its limit before commit ${oid(500).slice(0, 12)}.`);
    expect(noticeButton(host, "Show all branches")).toBeNull();
  });

  test("filter mode with a running search states that the search still runs", async () => {
    const { view, host } = await mountNav({ total: 20, loaded: 10, matches: () => true, hold: { search: true, load: true } });
    void view.search("Commit", "filter");
    await settle();
    await openPopover(host);
    await goTo("f");
    expect(notes(host)).toContain("The filter search is still running. Arbareto goes to the commit when it ends.");
  });

  test("the next selection clears the notice", async () => {
    const { view, host } = await mountNav({ total: 10, loaded: 10 });
    await view.setScope("current");
    await settle();
    await openPopover(host);
    await goTo("c");
    expect(notes(host)).toContain("is not in the shown history.");
    await click(host.querySelector<HTMLElement>('[role="option"][data-item="3"]')!);
    expect(notes(host)).not.toContain("is not in the shown history.");
  });
});

// Track 27 UX8: each click that names a commit gives a selection or a notice.
describe("UX8: a named commit that the list cannot select gives a notice", () => {
  test("a running highlight search states that the search still runs", async () => {
    const { view, host } = await mountNav({ total: 20, loaded: 10, matches: () => true, hold: { search: true, load: true } });
    void view.search("Commit", "highlight");
    await settle();
    await act(async () => void view.goToOid(oid(15)));
    await settle();
    expect(notes(host)).toContain("The filter search is still running. Arbareto goes to the commit when it ends.");
  });

  test("a reference that names no commit gives its notice, keeps the selection, and a later selection clears it", async () => {
    const { view, host } = await mountNav({ total: 10, loaded: 10 });
    view.select(oid(2), 2);
    await act(async () => view.noCommit("docs-tree"));
    expect(notes(host)).toContain('Git did not resolve "docs-tree" to a commit.');
    expect(host.querySelectorAll('[data-slot="nav-notice"] button')).toHaveLength(0);
    expect(selected(view)).toBe(oid(2));
    await act(async () => view.select(oid(3), 3));
    expect(host.querySelector('[data-slot="nav-notice"]')).toBeNull();
  });

  test("a reference that names no commit ends an older click that still reads", async () => {
    const { view } = await mountNav({ total: 10, loaded: 10 });
    await act(async () => {
      const older = view.goToOid(oid(5));
      view.noCommit("docs-tree");
      expect(await older).toBeNull();
    });
    expect(selected(view)).toBeNull();
    expect(view.getState().notice).toEqual({ kind: "noCommit", name: "docs-tree" });
  });
});

// The view opens again on a refresh, so a click can come when no view is open.
describe("a click during a refresh", () => {
  /** A view whose next opens wait. `release` ends the oldest one. */
  async function held(options: Parameters<typeof createFake>[0]) {
    const fake = createFake(options);
    const waits: (() => void)[] = [];
    let hold = false;
    const open: typeof fake.bridge.openHistory = async (...args) => {
      if (hold) await new Promise<void>((resolve) => waits.push(resolve));
      return fake.bridge.openHistory(...args);
    };
    const view = createHistoryView({ ...fake.bridge, openHistory: open }, TARGET);
    await view.open("all", false);
    view.select(oid(2), 2);
    hold = true;
    return { fake, view, release: () => waits.shift()!(), stop: () => void (hold = false) };
  }

  test("runs when the view is open, and the newest click wins", async () => {
    const { view, release } = await held({ total: 40, loaded: 10 });
    void view.refresh();
    const older = view.goToOid(oid(5));
    const newer = view.goToOid(oid(35));
    release();
    expect(await Promise.all([older, newer])).toEqual([null, "found"]);
    await settle();
    expect(selected(view)).toBe(oid(35));
  });

  test("a refresh that starts during the load of the click keeps the target", async () => {
    const { fake, view, release } = await held({ total: 40, loaded: 10, hold: { load: true } });
    const click = view.goToOid(oid(35));
    await settle();
    expect(fake.of("loadHistory")).toHaveLength(1);
    void view.refresh();
    fake.release();
    release();
    for (let i = 0; i < 10 && view.getState().arrivals === 0; i++) {
      await settle();
      fake.release();
    }
    expect(await click).toBe("found");
    expect(selected(view)).toBe(oid(35));
  });

  test("a target that the new view does not hold gives the notice", async () => {
    const { view, release } = await held({ total: 10, loaded: 10 });
    void view.refresh();
    const click = view.goToOid("f".repeat(40));
    release();
    expect(await click).toBe("none");
    expect(view.getState().notice).toMatchObject({ kind: "missing", oid: "f".repeat(40) });
  });

  test("a click during a refresh with a filter selects no row of another list: a hidden commit gives a notice, a match gives its filter row", async () => {
    for (const [target, index] of [[5, null], [50, 5]] as const) {
      const { view, release } = await held({ total: 100, loaded: 100, matches: (i) => i % 10 === 0 });
      await view.search("Commit", "filter");
      void view.refresh();
      const click = view.goToOid(oid(target));
      release();
      const found = await click;
      for (let i = 0; i < 3; i++) await settle();
      expect(view.filterMode()).toBe(true);
      if (index === null) {
        expect(found).not.toBe("found");
        expect(view.getState().notice).not.toBeNull();
        expect(selected(view)).not.toBe(oid(target));
      } else {
        expect(found).toBe("found");
        expect(view.getState().selection).toEqual({ id: oid(target), index, mode: "filter" });
      }
    }
  });

  test("a click waits for the filter of the refresh to start, so it reads no row of the full list", async () => {
    const { fake, view, release } = await held({ total: 100, loaded: 100, matches: (i) => i % 10 === 0, hold: { accepted: true, search: true } });
    const search = view.search("Commit", "filter");
    await settle();
    fake.accept();
    fake.release();
    await search;
    void view.refresh();
    const click = view.goToOid(oid(5));
    release();
    await settle();
    expect(selected(view)).not.toBe(oid(5));
    fake.accept();
    fake.release();
    expect(await click).toBe("none");
    await settle();
    expect(view.getState().notice).toMatchObject({ kind: "missing", oid: oid(5), causes: ["filter"] });
  });

  test("a filter that starts during the read of a click moves the click to the filter list", async () => {
    const { view, stop } = await held({ total: 100, loaded: 100, matches: (i) => i % 10 === 0 });
    stop();
    const click = view.goToOid(oid(5));
    const search = view.search("Commit", "filter");
    expect(await click).not.toBe("found");
    await search;
    expect(selected(view)).not.toBe(oid(5));
    expect(view.getState().notice).not.toBeNull();
  });

  test("the notice of a commit that the filter hides ends with the filter mode", async () => {
    for (const end of [(v: ReturnType<typeof createHistoryView>) => v.editText(""), (v: ReturnType<typeof createHistoryView>) => v.setMode("highlight")]) {
      const { view } = await held({ total: 100, loaded: 100, matches: (i) => i % 10 === 0 });
      await view.search("Commit", "filter");
      await view.goToOid(oid(50));
      await view.goToOid(oid(5));
      expect(view.getState().notice).toMatchObject({ kind: "missing", causes: ["filter"] });
      await end(view);
      expect(view.getState().notice).toBeNull();
    }
  });

  test("Enter or a path filter during the read of a click: the end of the search leaves a selected row", async () => {
    for (const start of [(v: ReturnType<typeof createHistoryView>) => v.search("Commit", "filter"), (v: ReturnType<typeof createHistoryView>) => v.setPaths(["a.txt"])]) {
      const { view } = await held({ total: 100, loaded: 100, matches: (i) => i % 10 === 0 });
      const search = start(view);
      // The click finds its row before the filter list shows.
      view.select(oid(5), 5, "full");
      await search;
      await settle();
      expect(view.filterMode()).toBe(true);
      expect(view.selectedIndex()).toBe(1);
      expect(selected(view)).toBe(oid(10));
    }
  });

  test("a click during a highlight search ends with its commit after the search ends or is canceled", async () => {
    for (const cancel of [true, false]) {
      const { fake, view } = await held({ total: 100, loaded: 10, matches: () => true, hold: { search: true } });
      void view.search("Commit", "highlight");
      await settle();
      const click = view.goToOid(oid(50));
      await settle();
      expect(view.getState().notice).toEqual({ kind: "running" });
      if (cancel) view.cancelSearch();
      else fake.release();
      expect(await click).toBe("found");
      expect(selected(view)).toBe(oid(50));
      expect(view.getState().notice).toBeNull();
    }
  });

  test("the notice of a running search ends when the click ends without its commit", async () => {
    // Next match, a canceled load, and a second click that finds its commit.
    for (const end of ["match", "load"] as const) {
      const fake = createFake({ total: 1000, loaded: 10, matches: () => false, hold: { search: true, load: true } });
      const view = createHistoryView(fake.bridge, TARGET);
      await view.open("all", false);
      void view.search("Commit", "highlight");
      await settle();
      const click = view.goToOid(oid(500));
      await settle();
      expect(view.getState().notice).toEqual({ kind: "running" });
      if (end === "match") void view.match("next");
      else {
        view.cancelSearch();
        for (let i = 0; i < 3; i++) await settle();
        expect(view.getState().load).not.toBeNull();
        view.stopLoad();
      }
      expect(await click).not.toBe("found");
      expect([end, view.getState().notice]).toEqual([end, null]);
      view.close();
    }
  });

  test("a path filter that ends before its search starts leaves the selected row in the full list", async () => {
    const { view } = await held({ total: 100, loaded: 100, matches: (i) => i % 10 === 0 });
    await view.setPaths(["a.txt"]);
    expect(await view.goToOid(oid(20))).toBe("found");
    void view.setPaths(["b.txt"]);
    void view.clearPaths();
    for (let i = 0; i < 5; i++) await settle();
    expect([view.filterMode(), view.selectedIndex()]).toEqual([false, 20]);
  });

  test("a refresh with a search and no selected commit keeps the rows of the list", async () => {
    const ways: Record<string, (v: ReturnType<typeof createHistoryView>) => unknown> = {
      refresh: (v) => v.refresh(),
      scope: (v) => v.setScope("current"),
      "first parent": (v) => v.setFirstParent(true),
      "refresh, then a cleared search": (v) => v.refresh().then(() => v.clearSearch()),
      "refresh, then a search cleared during the count": (v) => {
        const stop = v.subscribe(() => {
          if (v.getState().opening || v.getState().search?.state !== "finished") return;
          stop();
          void v.clearSearch();
        });
        return v.refresh();
      },
      "refresh, then the other mode": (v) => v.refresh().then(() => v.setMode("highlight")),
    };
    for (const [name, change] of Object.entries(ways)) {
      for (const mode of ["highlight", "filter"] as const) {
        for (const selected of [null, "index"]) {
          for (const matches of [() => false, (i: number) => i % 10 === 0]) {
            const view = createHistoryView(createFake({ total: 100, loaded: 15, matches }).bridge, TARGET);
            await view.open("all", false);
            view.demand(0, 12, false, 12);
            if (selected !== null) view.select(selected, null);
            await view.search("Commit", mode);
            await change(view);
            for (let i = 0; i < 5; i++) await settle();
            const rows = view.filterMode() ? view.getState().search!.matches : 100;
            expect([name, mode, selected, view.listRows(), view.row(0) !== undefined]).toEqual([name, mode, selected, rows, rows > 0]);
            view.close();
          }
        }
      }
    }
  });

  test("a search in a repository without commits ends with one read of the row count", async () => {
    const fake = createFake({ total: 0, matches: () => true });
    const view = createHistoryView(fake.bridge, TARGET);
    await view.open("all", false);
    view.demand(0, 12, false, 12);
    await view.search("Commit", "highlight");
    await view.refresh();
    for (let i = 0; i < 5; i++) await settle();
    expect([view.listRows(), view.getState().search?.state, view.getState().stale]).toEqual([0, "finished", null]);
    expect(fake.of("readHistoryRows").length).toBeLessThanOrEqual(2);
  });

  test("a filter that starts during a page read shows no row of the old list", async () => {
    const fake = createFake({ total: 1000, loaded: 1000, matches: (i) => i % 10 === 0 });
    let hold = false;
    const waits: (() => void)[] = [];
    const readHistoryRows: typeof fake.bridge.readHistoryRows = async (...args) => {
      if (hold && args[1].text === "rows") await new Promise<void>((resolve) => waits.push(resolve));
      return fake.bridge.readHistoryRows(...args);
    };
    const view = createHistoryView({ ...fake.bridge, readHistoryRows }, TARGET);
    await view.open("all", false);
    view.demand(0, 12, false, 12);
    for (let i = 0; i < 3; i++) await settle();
    expect(view.row(1)?.oid).toBe(oid(1));
    hold = true;
    view.demand(600, 612, false, 612);
    await settle();
    expect(waits).toHaveLength(1);
    await view.search("Commit", "filter");
    expect([view.filterMode(), view.row(1)?.oid]).toEqual([true, undefined]);
    view.demand(0, 9, false, 9);
    hold = false;
    waits[0]!();
    for (let i = 0; i < 5; i++) await settle();
    expect(view.row(1)?.oid).toBe(oid(10));
  });

  test("Cancel on the load row during the wait of a path filter clears the path filter", async () => {
    const fake = createFake({ total: 1000, loaded: 15, matches: (i) => i % 10 === 0, hold: { load: true } });
    const view = createHistoryView(fake.bridge, TARGET);
    await view.open("all", false);
    view.demand(0, 12, false, 12);
    expect(view.getState().load).not.toBeNull();
    const filter = view.setPaths(["a.txt"]);
    view.stopLoad();
    await filter;
    for (let i = 0; i < 3; i++) await settle();
    expect([view.filterMode(), view.getState().filterPaths, fake.of("searchHistory").length]).toEqual([false, [], 0]);
  });

  test("a repository switch and a close drop the target", async () => {
    const { view, release, stop } = await held({ total: 10, loaded: 10 });
    void view.refresh();
    const click = view.goToOid(oid(5));
    stop();
    await view.open("all", false);
    release();
    expect(await click).toBeNull();
    expect(selected(view)).not.toBe(oid(5));
    const second = await held({ total: 10, loaded: 10 });
    void second.view.refresh();
    const dropped = second.view.goToOid(oid(5));
    second.view.close();
    expect(await dropped).toBeNull();
  });

  test("a failed refresh keeps the target for the next open", async () => {
    let fail = false;
    const fake = createFake({ total: 10, loaded: 10 });
    const view = createHistoryView({ ...fake.bridge, openHistory: async (...args) => (fail ? rejected("BUSY") : fake.bridge.openHistory(...args)) }, TARGET);
    await view.open("all", false);
    fail = true;
    const refresh = view.refresh();
    const click = view.goToOid(oid(5));
    await refresh;
    expect(view.getState().openFailure).not.toBeNull();
    fail = false;
    await view.refresh();
    expect(await click).toBe("found");
    expect(selected(view)).toBe(oid(5));
  });
});

// Blame and the search pane hide the list and its rows above it.
describe("a view that hides the list shows the load of a click", () => {
  async function shown(options: Parameters<typeof createFake>[0]) {
    const fake = createFake(options);
    const view = createHistoryView(fake.bridge, TARGET);
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(async () => void (await view.open("all", false)));
    const inspection = createInspection({ readBlame: () => new Promise(() => {}), cancel: async () => ({}) } as never, TARGET);
    void inspection.openBlame({ source: { changesId: oid(1), fileId: 0 } as never, path: "a.txt", oid: oid(1) });
    await act(async () => root.render(<BlameView inspection={inspection} history={view} onBack={() => {}} onSelectCommit={(o) => void view.goToOid(o)} />));
    return { fake, view, host, done: async () => (await act(async () => root.unmount()), host.remove()) };
  }

  test("progress with Cancel, then nothing after the load", async () => {
    const { fake, view, host, done } = await shown({ total: 40, loaded: 10, hold: { load: true } });
    await act(async () => void view.goToOid(oid(35)));
    await settle();
    expect(text(host)).toContain("Loading commits up to the selected commit…");
    expect([...host.querySelectorAll('p[role="status"]')].map(text).join(" ")).toContain("Loading commits up to the selected commit…");
    // The first Cancel stops the blame that still runs.
    await click([...host.querySelectorAll("p")].find((p) => text(p).startsWith("Loading commits"))!.querySelector("button")!);
    expect(fake.of("cancel")).toHaveLength(1);
    await settle();
    expect(text(host)).not.toContain("Loading commits");
    await done();
  });

  test("a failed load gives its text with Retry", async () => {
    const { view, host, done } = await shown({ total: 40, loaded: 10, loadResponse: () => rejected("BUSY") });
    await act(async () => void (await view.goToOid(oid(35))));
    await settle();
    expect(text(host)).toContain("Loading more commits stopped: BUSY.");
    // No list is visible, so nothing can scroll.
    expect(text(host)).not.toContain("Scroll to the end");
    expect(button(host, "Retry")).not.toBeNull();
    await done();
  });
});
