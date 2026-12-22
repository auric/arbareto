// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T032: the keys and buttons of plan.md D11 in `src/frontend/views/HistoryView.tsx` and `HistoryList.tsx`, and find by typing (plan.md D10).
// Spec FR-020 to FR-023 and FR-060 to FR-065. Row i is commit `oid(i)`. The subjects repeat "Alpha", "Beta", "Fix one", "Fix two", "Gamma".

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { BridgeResponse } from "../../src/frontend/bridge";
import { KEYS } from "../../src/frontend/keyboard/shortcuts";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { oid, stubLayout, type FakeOptions } from "./history-fake";
import { keyboardFocus, tooltipText } from "./sync-fake";

printOrigin("../../src/frontend/history/HistoryList.tsx", import.meta.dir);
printOrigin("../../src/frontend/views/HistoryView.tsx", import.meta.dir);
registerDom();
const { button, click, mountNav, press, selected, settle, text, unmountAll } = await import("./history-nav-fake");

let restore: () => void = () => {};
beforeAll(() => void (restore = stubLayout(800)));
afterAll(() => restore());
afterEach(unmountAll);

const SUBJECTS = ["Alpha", "Beta", "Fix one", "Fix two", "Gamma"];
const BASE: FakeOptions = { total: 10, loaded: 10, text: (i) => ({ subject: SUBJECTS[i % 5]! }) };
const entries = (view: { getState(): { navigation: { entries: readonly { oid: string; step: boolean }[] } } }) => view.getState().navigation.entries.map((e) => [e.oid, e.step] as const);
const find = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-slot="find"]');
const mouse = async (target: HTMLElement, buttonIndex: number, type = "mousedown") => {
  const event = new MouseEvent(type, { button: buttonIndex, bubbles: true, cancelable: true });
  await act(async () => void target.dispatchEvent(event));
  await settle();
  return event;
};

describe("FR-023: Back and Forward keys and pointer buttons", () => {
  test("Alt+Left and Alt+Right call preventDefault and move in the list, the details, and the changed-file list", async () => {
    const { view, list, details, files } = await mountNav(BASE);
    view.select(oid(1), 1);
    view.select(oid(2), 2);
    list.focus();
    const back = await press(list, "ArrowLeft", { altKey: true });
    expect(back.defaultPrevented).toBe(true);
    expect(selected(view)).toBe(oid(1));
    const forward = await press(details, "ArrowRight", { altKey: true });
    expect(forward.defaultPrevented).toBe(true);
    expect(selected(view)).toBe(oid(2));
    await press(files, "ArrowLeft", { altKey: true });
    expect(selected(view)).toBe(oid(1));
    // FR-021: Back and Forward add no entry.
    expect(entries(view)).toEqual([
      [oid(1), false],
      [oid(2), false],
    ]);
  });

  test("the keys call preventDefault at the list ends too", async () => {
    const { view, list } = await mountNav(BASE);
    view.select(oid(1), 1);
    expect((await press(list, "ArrowLeft", { altKey: true })).defaultPrevented).toBe(true);
    expect((await press(list, "ArrowRight", { altKey: true })).defaultPrevented).toBe(true);
    expect(selected(view)).toBe(oid(1));
  });

  test("the Blame list keeps its Alt+Left", async () => {
    const { view, blame } = await mountNav(BASE);
    view.select(oid(1), 1);
    view.select(oid(2), 2);
    const event = await press(blame, "ArrowLeft", { altKey: true });
    expect(event.defaultPrevented).toBe(false);
    expect(selected(view)).toBe(oid(2));
  });

  test("mouse buttons 3 and 4 run Back and Forward over the History view", async () => {
    const { view, list, details } = await mountNav(BASE);
    view.select(oid(1), 1);
    view.select(oid(2), 2);
    expect((await mouse(list, 3)).defaultPrevented).toBe(true);
    expect(selected(view)).toBe(oid(1));
    expect((await mouse(details, 4)).defaultPrevented).toBe(true);
    expect(selected(view)).toBe(oid(2));
    expect((await mouse(list, 0)).defaultPrevented).toBe(false);
  });

  test("mouse buttons 3 and 4 also cancel mouseup, where Chromium starts the page navigation, and act once (T059)", async () => {
    const { view, list } = await mountNav(BASE);
    for (const i of [1, 2, 3]) view.select(oid(i), i);
    await mouse(list, 3);
    expect((await mouse(list, 3, "mouseup")).defaultPrevented).toBe(true);
    expect(selected(view)).toBe(oid(2));
    expect((await mouse(list, 4, "mouseup")).defaultPrevented).toBe(true);
    expect(selected(view)).toBe(oid(2));
    expect((await mouse(list, 0, "mouseup")).defaultPrevented).toBe(false);
  });

  test("Enter on Back at the list start keeps focus on the unavailable button (T058)", async () => {
    const { view, host } = await mountNav(BASE);
    await act(async () => {
      view.select(oid(1), 1);
      view.select(oid(2), 2);
    });
    const back = button(host, "Back")!;
    back.focus();
    await click(back);
    expect(back.getAttribute("aria-disabled")).toBe("true");
    // Chromium moves focus to the body when the focused button gets the native `disabled`. happy-dom does not, so the test reads the attribute.
    expect(back.disabled).toBe(false);
    expect(document.activeElement).toBe(back);
    await click(back);
    expect(selected(view)).toBe(oid(1));
  });

  test("a Refresh during the load of Back keeps the focus on the list and on the Back button (track 41)", async () => {
    for (const from of ["list", "Back"] as const) {
      const { fake, view, list, host } = await mountNav({ ...BASE, total: 5000, hold: { load: true } });
      await act(async () => {
        view.select(oid(4000), 4000);
        view.select(oid(1), 1);
      });
      const target = from === "list" ? list : button(host, "Back")!;
      target.focus();
      if (from === "list") await press(list, "ArrowLeft", { altKey: true });
      else await click(target);
      expect(fake.held()).toBe(1);
      await act(async () => void view.refresh());
      for (let i = 0; i < 10 && (fake.held() > 0 || selected(view) !== oid(4000)); i++) {
        await act(async () => fake.release());
        await settle();
      }
      expect(selected(view)).toBe(oid(4000));
      expect(target.isConnected).toBe(true);
      expect(document.activeElement).toBe(target);
      await unmountAll();
    }
  });

  test("the Back and Forward buttons name their keys and are unavailable at their ends", async () => {
    const { view, host } = await mountNav(BASE);
    const back = button(host, "Back")!;
    const forward = button(host, "Forward")!;
    expect(back.getAttribute("aria-keyshortcuts")).toBe("Alt+ArrowLeft");
    expect(forward.getAttribute("aria-keyshortcuts")).toBe("Alt+ArrowRight");
    const unavailable = () => [back, forward].map((b) => b.getAttribute("aria-disabled") === "true");
    expect(unavailable()).toEqual([true, true]);
    await act(async () => {
      view.select(oid(1), 1);
      view.select(oid(2), 2);
    });
    expect(unavailable()).toEqual([false, true]);
    await click(back);
    expect(selected(view)).toBe(oid(1));
    expect(unavailable()).toEqual([true, false]);
    await keyboardFocus(forward);
    expect(tooltipText()).toBe("Forward (Alt+Right)");
  });
});

describe("the History keys work from an unavailable Back or Forward button (T058)", () => {
  test("Ctrl+Shift+G opens Go to, and Alt+Left and Alt+Right move", async () => {
    const { view, host } = await mountNav(BASE);
    await act(async () => {
      for (const i of [1, 2]) view.select(oid(i), i);
    });
    const [back, forward] = [button(host, "Back")!, button(host, "Forward")!];
    forward.focus();
    expect(forward.getAttribute("aria-disabled")).toBe("true");
    expect((await press(forward, "ArrowLeft", { altKey: true })).defaultPrevented).toBe(true);
    expect(selected(view)).toBe(oid(1));
    back.focus();
    expect(back.getAttribute("aria-disabled")).toBe("true");
    await press(back, "ArrowRight", { altKey: true });
    expect(selected(view)).toBe(oid(2));
    forward.focus();
    await press(forward, "G", { ctrlKey: true, shiftKey: true });
    expect(document.querySelector('[data-slot="go-to-commit"]')).not.toBeNull();
  });

  test("mouse buttons 3 and 4 inside the Go to popover move once and cancel the page navigation (T059)", async () => {
    const { view, host } = await mountNav(BASE);
    await act(async () => {
      for (const i of [1, 2, 3]) view.select(oid(i), i);
    });
    await click(button(host, "Go to commit")!);
    const field = document.querySelector<HTMLElement>('[data-slot="go-to-commit"] input')!;
    expect(host.contains(field)).toBe(false);
    expect((await mouse(field, 3)).defaultPrevented).toBe(true);
    expect((await mouse(field, 3, "mouseup")).defaultPrevented).toBe(true);
    expect(selected(view)).toBe(oid(2));
  });
});

describe("FR-021: the source of a list selection", () => {
  test("arrow keys replace a step entry, and a click and End add user entries", async () => {
    const { view, host, list } = await mountNav(BASE);
    list.focus();
    // Item 0 is the Working directory row and item 1 the Index row. They add no entry (FR-020).
    await press(list, "ArrowDown");
    expect(entries(view)).toEqual([]);
    await press(list, "ArrowDown");
    expect(entries(view)).toEqual([[oid(0), true]]);
    await press(list, "ArrowDown");
    expect(entries(view)).toEqual([[oid(1), true]]);
    await click(host.querySelector<HTMLElement>('[role="option"][data-item="7"]')!);
    expect(entries(view)).toEqual([
      [oid(1), true],
      [oid(5), false],
    ]);
    await press(list, "End");
    expect(entries(view).at(-1)).toEqual([oid(9), false]);
  });

  test("Enter is a user selection, and Page Up and Home to the Working directory row add no entry", async () => {
    const { view, host, list } = await mountNav(BASE);
    await click(host.querySelector<HTMLElement>('[role="option"][data-item="7"]')!);
    // A store selection moves the active row and adds no entry.
    await act(async () => view.select(oid(2), 2, undefined, true, "store"));
    await press(list, "Enter");
    expect(entries(view)).toEqual([
      [oid(5), false],
      [oid(2), false],
    ]);
    await press(list, "ArrowDown");
    await press(list, "PageUp");
    await press(list, "Home");
    expect(entries(view)).toEqual([
      [oid(5), false],
      [oid(2), false],
      [oid(3), true],
    ]);
  });
});

describe("the newest key wins when its row or the last row still loads (T050)", () => {
  /** Holds the page reads and the End read. The first page is loaded, and the active row moves to a row near its end. */
  async function held() {
    const m = await mountNav({ total: 1000, loaded: 1000 });
    m.list.focus();
    const queue: { end: boolean; go(): void }[] = [];
    const read = m.fake.bridge.readHistoryRows;
    m.fake.bridge.readHistoryRows = async (target, payload) => {
      const end = "end" in payload.at;
      if (end || payload.text === "rows") await new Promise<void>((resolve) => queue.push({ end, go: resolve }));
      return read(target, payload);
    };
    const release = async (end: boolean) => {
      const at = queue.findIndex((q) => q.end === end);
      expect(at).toBeGreaterThanOrEqual(0);
      await act(async () => queue.splice(at, 1)[0]!.go());
      await settle();
    };
    const toUnloaded = async () => {
      const before = selected(m.view);
      await press(m.list, "PageDown");
      expect(selected(m.view)).toBe(before);
    };
    while (m.view.row(Number(m.list.getAttribute("aria-activedescendant")!.split("-").at(-1)) - 2 + 33) !== undefined || selected(m.view) === null) await press(m.list, "PageDown");
    return { ...m, release, toUnloaded };
  }

  test("Page Down to a row that is not loaded cancels the select of an earlier End", async () => {
    const { view, list, release, toUnloaded } = await held();
    await press(list, "End");
    await toUnloaded();
    const before = selected(view);
    await release(true);
    expect(selected(view)).toBe(before);
    await release(false);
    expect(selected(view)).not.toBe(before);
    expect(selected(view)).not.toBe(oid(999));
  });

  test("End wins over an earlier Page Down whose row loads during the End read", async () => {
    const { view, list, release, toUnloaded } = await held();
    await toUnloaded();
    await press(list, "End");
    await release(false);
    await release(true);
    expect(selected(view)).toBe(oid(999));
  });
});

describe("FR-060 to FR-065: find by typing", () => {
  test("a character finds from the selected row, and Alt+Down and Alt+Up move with wrap texts", async () => {
    const { fake, view, host, list } = await mountNav(BASE);
    list.focus();
    const typed = await press(list, "f");
    expect(typed.defaultPrevented).toBe(true);
    expect(fake.of("findHistoryRow").at(-1)).toMatchObject({ mode: "full", prefix: "f", from: 0, direction: "down" });
    expect(selected(view)).toBe(oid(2));
    expect(text(find(host))).toBe("Find: f");
    await press(list, "ArrowDown", { altKey: true });
    expect(fake.of("findHistoryRow").at(-1)).toMatchObject({ prefix: "f", from: 3, direction: "down" });
    expect(selected(view)).toBe(oid(3));
    view.select(oid(9), 9);
    await press(list, "ArrowDown", { altKey: true });
    // Contract Δ5: `from` lies below the loaded row count, so the step past the end starts at row 0.
    expect(fake.of("findHistoryRow").at(-1)).toMatchObject({ from: 0, direction: "down" });
    expect(selected(view)).toBe(oid(2));
    expect(text(find(host))).toContain("Find: f");
    expect(text(find(host))).toContain("Search continued from the top.");
    await press(list, "ArrowUp", { altKey: true });
    expect(fake.of("findHistoryRow").at(-1)).toMatchObject({ from: 1, direction: "up" });
    expect(selected(view)).toBe(oid(8));
    expect(text(find(host))).toContain("Search continued from the bottom.");
  });

  test("the live region of the find text exists before the first character and follows the text (T056)", async () => {
    const { host, list } = await mountNav(BASE);
    const live = host.querySelector<HTMLElement>('[data-slot="find-live"]')!;
    expect(live.getAttribute("aria-live")).toBe("polite");
    expect(text(live)).toBe("");
    list.focus();
    await press(list, "z");
    expect(host.querySelector('[data-slot="find-live"]')).toBe(live);
    expect(text(live)).toBe('Find: z No loaded row starts with "z".');
    // One live region only, so a screen reader announces the text once.
    expect(find(host)!.closest("[aria-live]")).toBeNull();
    await press(list, "Escape");
    expect(text(live)).toBe("");
  });

  test("a match is a user entry", async () => {
    const { view, list } = await mountNav(BASE);
    list.focus();
    await press(list, "g");
    expect(entries(view)).toEqual([[oid(4), false]]);
  });

  test("Space counts only after a first character, and Backspace removes the last character", async () => {
    const { fake, host, list } = await mountNav(BASE);
    list.focus();
    await press(list, " ");
    expect(fake.of("findHistoryRow")).toEqual([]);
    expect(find(host)).toBeNull();
    for (const key of ["f", "i", "x", " "]) await press(list, key);
    expect(fake.of("findHistoryRow").at(-1)).toMatchObject({ prefix: "fix " });
    expect(text(find(host))).toBe("Find: fix");
    await press(list, "Backspace");
    expect(fake.of("findHistoryRow").at(-1)).toMatchObject({ prefix: "fix" });
    await press(list, "Backspace");
    await press(list, "Backspace");
    await press(list, "Backspace");
    expect(find(host)).toBeNull();
  });

  test("no match keeps the selection and states the text", async () => {
    const { view, host, list } = await mountNav(BASE);
    view.select(oid(3), 3);
    list.focus();
    await press(list, "z");
    expect(selected(view)).toBe(oid(3));
    expect(text(find(host))).toContain("Find: z");
    expect(text(find(host))).toContain('No loaded row starts with "z".');
    // User decision 2026-12-14: a complete result adds no 002 text.
    expect(text(find(host))).not.toContain("More commits exist.");
  });

  test("no match in an incomplete view adds the 002 text (user decision 2026-12-14)", async () => {
    const { host, list } = await mountNav({ ...BASE, total: 20, hold: { load: true } });
    list.focus();
    await press(list, "z");
    expect(text(find(host))).toContain('No loaded row starts with "z". More commits exist.');
    expect(text(find(host))).not.toContain("not loaded yet");
  });

  test("no match in a view at the history limit adds no 002 text, like the heading (user decision 2026-12-14)", async () => {
    const limited: BridgeResponse = { requestId: "r", state: "limited", code: "OUTPUT_LIMIT", result: { rows: 10, complete: false, reason: "HISTORY_VIEW_COMMITS" } };
    const { view, host, list } = await mountNav({ ...BASE, total: 1000, loadResponse: () => limited });
    await settle();
    expect(view.getState().limit).toEqual({ reason: "HISTORY_VIEW_COMMITS" });
    expect(text(host)).toContain("10 commits loaded.");
    expect(text(host)).not.toContain("More commits exist.");
    list.focus();
    await press(list, "z");
    expect(text(find(host))).toContain('No loaded row starts with "z".');
    expect(text(find(host))).not.toContain("More commits exist.");
  });

  test("no match in filter mode with a running search adds no 002 text, like the heading (user decision 2026-12-14)", async () => {
    const { view, host, list } = await mountNav({ ...BASE, total: 20, matches: () => true, hold: { search: true, load: true } });
    void view.search("Commit", "filter");
    await settle();
    expect(view.filterMode()).toBe(true);
    expect(view.getState().search?.state).not.toBe("finished");
    expect(text(host)).not.toContain("More commits exist.");
    list.focus();
    await press(list, "z");
    expect(text(find(host))).toContain('No loaded row starts with "z".');
    expect(text(find(host))).not.toContain("More commits exist.");
  });

  test("Escape cancels a running find and keeps the text, then clears the text and keeps the selection", async () => {
    const { fake, view, host, list } = await mountNav({ ...BASE, holdFind: true });
    view.select(oid(1), 1);
    list.focus();
    await press(list, "f");
    expect(text(find(host))).toContain("Searching loaded rows. Press Esc to stop.");
    const first = await press(list, "Escape");
    expect(first.defaultPrevented).toBe(true);
    expect(fake.of("cancel").length).toBeGreaterThan(0);
    expect(text(find(host))).toBe("Find: f");
    await press(list, "Escape");
    expect(find(host)).toBeNull();
    expect(selected(view)).toBe(oid(1));
    // FR-063: with an empty find text, Escape keeps its 002 meaning, so the list does not take it.
    expect((await press(list, "Escape")).defaultPrevented).toBe(false);
  });

  test("a new character cancels the running find and starts a new one", async () => {
    const { fake, list } = await mountNav({ ...BASE, holdFind: true });
    list.focus();
    await press(list, "f");
    await press(list, "i");
    expect(fake.of("findHistoryRow").map((p) => p.prefix)).toEqual(["f", "fi"]);
    expect(fake.of("cancel").length).toBeGreaterThan(0);
  });

  test("another key, a pointer selection, and focus leave clear the text; Shift keeps it", async () => {
    const { view, host, list } = await mountNav(BASE);
    list.focus();
    await press(list, "f");
    await press(list, "Shift", { shiftKey: true });
    expect(find(host)).not.toBeNull();
    await press(list, "ArrowDown");
    expect(find(host)).toBeNull();
    // The arrow key keeps its 002 meaning.
    expect(selected(view)).toBe(oid(3));
    await press(list, "f");
    await click(host.querySelector<HTMLElement>('[role="option"][data-item="6"]')!);
    expect(find(host)).toBeNull();
    await press(list, "f");
    await act(async () => list.blur());
    await settle();
    expect(find(host)).toBeNull();
  });

  test("Alt+Down and Alt+Up without find text start no find", async () => {
    const { fake, list } = await mountNav(BASE);
    list.focus();
    await press(list, "ArrowDown", { altKey: true });
    await press(list, "ArrowUp", { altKey: true });
    expect(fake.of("findHistoryRow")).toEqual([]);
  });

  test("no 002 to 015 single-letter key of the History list changes meaning", () => {
    const keys = Object.entries(KEYS).filter(([, k]) => (k.scopes as readonly string[]).includes("historyRow"));
    expect(keys.map(([action, k]) => [action, k.aria])).toEqual([
      ["createBranch", "Control+B"],
      ["back", "Alt+ArrowLeft"],
      ["forward", "Alt+ArrowRight"],
      ["findNext", "Alt+ArrowDown"],
      ["findPrevious", "Alt+ArrowUp"],
    ]);
  });
});
