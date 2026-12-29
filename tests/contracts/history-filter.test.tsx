// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T040: the message filter and filter mode of `src/frontend/history/HistoryFilter.tsx` and `HistoryList.tsx` (plan.md D4, D5, D6).
// Spec FR-025, FR-027 to FR-032, FR-034, FR-035, SC-009.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { SearchHistoryResult } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { createFake, oid, operationIdOf, stubLayout, stubListWidth, TARGET, viewIdOf, type FakeOptions } from "./history-fake";
import { keyboardFocus, tooltipText } from "./sync-fake";

printOrigin("../../src/frontend/history/HistoryFilter.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { HistoryList } = await import("../../src/frontend/history/HistoryList");
const { createHistoryView } = await import("../../src/frontend/state/history-view");
type HistoryViewStore = ReturnType<typeof createHistoryView>;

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

async function mount(options: FakeOptions) {
  const fake = createFake(options);
  let openHistory = fake.bridge.openHistory;
  const view = createHistoryView({ ...fake.bridge, openHistory: (...args) => openHistory(...args) }, TARGET);
  const host = await show(<HistoryList view={view} entries={[]} density="compact" onSelect={() => {}} onScope={() => {}} />);
  await act(async () => void (await view.open("all", false)));
  await settle();
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Filter commit messages"]')!;
  return { fake, view, host, input, gate: (next: typeof openHistory) => void (openHistory = next) };
}
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
async function key(target: HTMLElement, name: string) {
  await act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));
  await settle();
}
const commitNames = (host: HTMLElement) =>
  [...host.querySelectorAll<HTMLElement>('[role="option"]')].filter((o) => Number(o.dataset.item) >= 2 && !o.hasAttribute("data-more")).map((o) => o.getAttribute("aria-label")!);

describe("spec FR-027 to FR-031: the filter text", () => {
  test("the filter has its accessible name and the Ctrl+F shortcut; only Enter starts a search, and a pause starts none", async () => {
    const { fake, input } = await mount({ total: 100, loaded: 100, matches: (i) => i % 10 === 0 });
    expect(input.getAttribute("aria-keyshortcuts")).toBe("Control+F");
    // T065, plan.md D6 "Shortcuts": the house Tooltip names the box and the key.
    await keyboardFocus(input);
    expect(tooltipText()).toBe("Filter commit messages (Ctrl+F)");
    await type(input, "Commit");
    await new Promise((resolve) => setTimeout(resolve, 600));
    await settle();
    expect(fake.of("searchHistory")).toHaveLength(0);
    await key(input, "Enter");
    expect(fake.of("searchHistory")).toEqual([{ viewId: viewIdOf(1), text: "Commit" }]);
  });

  for (const [value, sentence] of [
    ["fix\\Eit", 'It holds a backslash followed by "E" (\\E).'],
    ["a\u0000b", "It holds a NUL character."],
    ["a\nb", "It holds a line break."],
    ["x".repeat(1025), "It is longer than 1,024 bytes in UTF-8."],
  ] as const)
    test(`the renderer refuses ${JSON.stringify(value.slice(0, 8))} before any request and names the character`, async () => {
      const { fake, input, host, view } = await mount({ total: 10, loaded: 10 });
      // A text box drops line breaks from a typed value, so the store takes the value as a paste can give it.
      if (value.includes(String.fromCharCode(10))) await act(async () => void (await view.search(value, "filter")));
      else {
        await type(input, value);
        await key(input, "Enter");
      }
      expect(fake.of("searchHistory")).toHaveLength(0);
      expect(text(host)).toContain(`Cannot search this text. ${sentence}`);
    });

  test("a changed text, a cleared text, Escape, and a repository close stop the running search, and the full history returns with the selection kept", async () => {
    for (const stop of ["changed", "cleared", "escape", "close"] as const) {
      const { fake, input, view, host } = await mount({ total: 100, loaded: 100, matches: (i) => i % 10 === 0, hold: { search: true } });
      await act(async () => view.select(oid(20), 20));
      await settle();
      await type(input, "Commit");
      await key(input, "Enter");
      expect(view.getState().search?.state).toBe("running");
      if (stop === "changed") await type(input, "Commit 2");
      else if (stop === "cleared") await type(input, "");
      else if (stop === "escape") await key(input, "Escape");
      else await act(async () => view.close());
      await settle();
      expect(fake.of("cancel").map((c) => c.operationId)).toEqual([operationIdOf(2)]);
      expect(view.getState().search).toBeNull();
      if (stop !== "close") {
        expect(view.getState().selection?.id).toBe(oid(20));
        expect(text(host)).not.toContain("so far, more can follow");
        expect(text(host)).not.toContain("search complete");
      }
    }
  });

  // T069, user decision 2026-11-14: a Cancel that the user selects always counts, also before the `accepted` event gives the ID.
  for (const stop of ["Cancel", "Escape", "cleared text"] as const)
    test(`T069: a search ${stop} before the first progress event sends one cancel with the ID of the accepted event`, async () => {
      const { fake, input, host, view } = await mount({ total: 100, loaded: 100, matches: (i) => i % 10 === 0, hold: { search: true, accepted: true } });
      await type(input, "Commit");
      await key(input, "Enter");
      expect(view.getState().search).toMatchObject({ state: "running", searchId: null });
      if (stop === "Cancel") {
        const cancel = [...host.querySelectorAll("button")].find((b) => text(b) === "Cancel")!;
        await act(async () => cancel.click());
        await settle();
      } else if (stop === "Escape") await key(input, "Escape");
      else await type(input, "");
      expect(fake.of("cancel")).toHaveLength(0);
      await act(async () => fake.accept());
      await settle();
      expect(fake.of("cancel").map((c) => c.operationId)).toEqual([operationIdOf(2)]);
      expect(fake.held()).toBe(0);
      if (stop === "Cancel") expect(view.getState().search?.state).toBe("stopped");
      else expect(view.getState().search).toBeNull();
    });

  // T069: Enter first cancels a running load and waits for its end (plan.md D6). A stop in that wait must also count.
  for (const stop of ["Escape", "cleared text"] as const)
    test(`T069: ${stop} while Enter waits for the running load to end starts no search`, async () => {
      const { fake, input, view } = await mount({ total: 1_000_000, hold: { load: true } });
      expect(view.getState().load).not.toBeNull();
      await type(input, "Commit");
      await act(async () => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        if (stop === "Escape") input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        else {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "");
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
      });
      await settle();
      expect(fake.of("searchHistory")).toHaveLength(0);
      // Only the cancel of the load that Enter ends.
      expect(fake.of("cancel").map((c) => c.operationId)).toEqual([operationIdOf(1)]);
      expect(view.getState().search).toBeNull();
    });

  test("T069: the visible load Cancel while Enter waits for that load ends the load and starts no search", async () => {
    const { fake, input, host, view } = await mount({ total: 1_000_000, hold: { load: true } });
    await type(input, "Commit");
    const cancel = [...host.querySelectorAll("button")].find((b) => text(b) === "Cancel")!;
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      cancel.click();
    });
    await settle();
    expect(fake.of("searchHistory")).toHaveLength(0);
    expect([...new Set(fake.of("cancel").map((c) => c.operationId))]).toEqual([operationIdOf(1)]);
    expect(view.getState().load).toBeNull();
    expect(view.getState().search).toBeNull();
  });

  test("T069, plan.md D6: Enter during a running load cancels the load itself and still starts its search", async () => {
    const { fake, input, view } = await mount({ total: 1_000_000, hold: { load: true } });
    await type(input, "Commit");
    await key(input, "Enter");
    expect(fake.of("cancel").map((c) => c.operationId)).toEqual([operationIdOf(1)]);
    expect(fake.of("searchHistory")).toEqual([{ viewId: viewIdOf(1), text: "Commit" }]);
    expect(view.getState().search?.state).toBe("finished");
  });
});

describe("spec FR-032 to FR-035: filter mode", () => {
  // Match 90 has no matching ancestor in the linear history of the fake, so it draws no edge.
  const skip = (i: number) =>
    i === 90
      ? { node: 0, color: 0, merge: false, limited: false, segments: [], marks: [] }
      : i % 10 === 0
      ? { node: 0, color: 0, merge: false, limited: false, segments: [{ shape: "line" as const, from: { lane: 0, at: "node" as const }, to: { lane: 0, at: "bottom" as const }, color: 0, skip: true as const }], marks: [] }
      : null;

  test("filter mode shows only the matches in history order, and a skip edge is dashed and has an accessible text", async () => {
    const { input, host, view } = await mount({ total: 100, loaded: 100, matches: (i) => i % 10 === 0, cell: skip });
    await type(input, "Commit");
    await key(input, "Enter");
    expect(view.getState().search).toMatchObject({ state: "finished", matches: 10, mode: "filter" });
    const names = commitNames(host);
    expect(names.map((n) => /Commit (\d+)/.exec(n)![1])).toEqual(["0", "10", "20", "30", "40", "50", "60", "70", "80", "90"]);
    // Data-model §7: match 90 has no matching ancestor in the linear history of the fake.
    expect(names.slice(0, -1).every((n) => n.includes("Skips commits that do not match"))).toBe(true);
    expect(names.at(-1)).toContain("No earlier matching commit");
    // Plan.md D4: only a limited row names its matching ancestors.
    expect(names.some((n) => n.includes("matching ancestor"))).toBe(false);
    const dashed = host.querySelector('[role="option"][data-item="2"] .skip-edge')!;
    expect(dashed.getAttribute("stroke-dasharray")).not.toBeNull();
    expect(text(host)).toContain('Only commits whose message contains "Commit" show.');
    expect(text(host)).toContain("10 matches, search complete");
  });

  test("a limited filter row states its reduced parents, the skip, and No earlier matching commit from reducedParents (plan.md D4, FR-016)", async () => {
    const limited = { node: 0, color: 0, merge: false, limited: true, segments: [], marks: [] };
    const { input, host } = await mount({ total: 100, loaded: 100, matches: (i) => i % 10 === 0, cell: () => limited });
    await type(input, "Commit");
    await key(input, "Enter");
    const names = commitNames(host);
    expect(names.length).toBe(10);
    expect(names[0]).toContain(`1 matching ancestor, ${oid(10).slice(0, 12)}`);
    expect(names[0]).toContain("Skips commits that do not match");
    expect(names[0]).not.toContain("No earlier matching commit");
    expect(names.at(-1)).toContain("No earlier matching commit");
    expect(names.at(-1)).not.toContain("matching ancestor");
    expect(text(host)).toContain("No earlier matching commit");
  });

  test("a limited filter row with more reduced parents than HISTORY_PARENTS_PER_COMMIT lists 64 IDs and states the full count and the rest (plan.md D4)", async () => {
    const limited = { node: 0, color: 0, merge: false, limited: true, segments: [], marks: [] };
    // `oid(k)` IDs share their first 12 digits, so these IDs differ in their short form.
    const id = (k: number) => k.toString(16).padStart(2, "0").repeat(20);
    const wide = Array.from({ length: 70 }, (_, k) => ({ oid: id(k + 1), skip: k > 0 }));
    const { input, host } = await mount({ total: 100, loaded: 100, matches: (i) => i === 0 || i > 70, cell: () => limited, reduced: (i) => (i === 0 ? wide : []) });
    await type(input, "Commit");
    await key(input, "Enter");
    const first = commitNames(host)[0]!;
    expect(first).toContain(`70 matching ancestors, ${id(1).slice(0, 12)}`);
    expect(first).toContain(`${id(64).slice(0, 12)}, 6 more matching ancestors`);
    expect(first).not.toContain(id(65).slice(0, 12));
    expect(first).toContain("Skips commits that do not match");
  });

  test("no match states that no commit message contains the text", async () => {
    const { input, host } = await mount({ total: 30, loaded: 30, matches: () => false });
    await type(input, "nothing");
    await key(input, "Enter");
    expect(text(host)).toContain("No commit message contains the text");
    expect(text(host)).toContain("0 matches, search complete");
  });

  test("a shallow view states the searched scope", async () => {
    const { input, host } = await mount({ total: 30, loaded: 30, matches: (i) => i === 3, shallow: true });
    await type(input, "Commit 3");
    await key(input, "Enter");
    expect(text(host)).toContain("The search covered only the commits that this shallow clone holds.");
  });

  test("Cancel of a running filter search ends its searchId: the full list returns, and the view does not go stale (contract Δ3)", async () => {
    const { input, host, view, fake } = await mount({ total: 1_000, loaded: 1_000, matches: (i) => i % 100 === 5, hold: { search: true } });
    await type(input, "Commit");
    await key(input, "Enter");
    expect(view.filterMode()).toBe(true);
    const reads = fake.of("readHistoryRows").length;
    const cancel = [...host.querySelectorAll("button")].find((b) => text(b) === "Cancel")!;
    await act(async () => cancel.click());
    await settle();
    expect(view.getState().search?.state).toBe("stopped");
    expect(view.getState().stale).toBeNull();
    expect(view.filterMode()).toBe(false);
    expect(commitNames(host)[0]).toContain("Commit 0,");
    expect(fake.of("readHistoryRows").slice(reads).every((p) => p.searchId === undefined)).toBe(true);
  });

  for (const [name, response] of [
    ["limited", { requestId: "r", state: "limited", code: "OUTPUT_LIMIT", result: { reason: "HISTORY_VIEW_COMMITS" } }],
    ["failed", { requestId: "r", state: "failed", code: "DEADLINE", result: { remedy: { text: "Write a commit-graph.", command: null } } }],
  ] as const)
    test(`a ${name} search ends its searchId, so the full list stays and the view does not go stale`, async () => {
      const { input, host, view, fake } = await mount({ total: 300, loaded: 300, matches: (i) => i % 10 === 5, searchResponse: () => response });
      await type(input, "Commit");
      await key(input, "Enter");
      expect(view.filterMode()).toBe(false);
      expect(view.getState().stale).toBeNull();
      expect(commitNames(host)[0]).toContain("Commit 0,");
      expect(fake.of("readHistoryRows").filter((p) => p.searchId !== undefined)).toHaveLength(0);
    });

  test("F3 in filter mode with a selection from the full list moves to the next match after it (contract Δ3 `from`)", async () => {
    const { input, view } = await mount({ total: 2_000, loaded: 2_000, matches: (i) => i % 100 === 5, hold: { search: true } });
    await act(async () => view.select(oid(1000), 1000, "full"));
    await type(input, "Commit");
    await key(input, "Enter");
    expect(view.filterMode()).toBe(true);
    expect(view.getState().selection).toMatchObject({ id: oid(1000), mode: "full" });
    await act(async () => void (await view.match("next")));
    await settle();
    expect(view.getState().selection).toMatchObject({ id: oid(1005), index: 10, mode: "filter" });
  });

  test("SEARCH_UNSUPPORTED shows its remedy", async () => {
    const remedy = { text: "Install the C.UTF-8 locale in Ubuntu-26.04, then press Enter again.", command: null };
    const { input, host, view } = await mount({ total: 30, loaded: 30, searchResponse: () => ({ requestId: "r", state: "failed", code: "SEARCH_UNSUPPORTED", result: { reason: "matching", remedy } }) });
    await type(input, "Виправлення");
    await key(input, "Enter");
    expect(view.getState().search?.state).toBe("refused");
    expect(text(host)).toContain(`Search is not available here. ${remedy.text}`);
  });

  test("a succeeded search of unknown form names the unknown form, not the state (feature 004 plan D15)", async () => {
    const { input, host, view } = await mount({ total: 30, loaded: 30, searchResponse: () => ({ requestId: "r", state: "succeeded", result: {} }) });
    await type(input, "fix");
    await key(input, "Enter");
    expect(view.getState().search?.state).toBe("failed");
    expect(text(host)).toContain("Search did not complete: the result has an unknown form.");
  });

  test("a service UNSUPPORTED_FILTER_TEXT refusal carries only its reason, and the reason names the character (contract Δ9)", async () => {
    expect(SearchHistoryResult.safeParse({ reason: "quote-end" }).success).toBe(true);
    expect(SearchHistoryResult.safeParse({ reason: "quote-end", found: "\\E" }).success).toBe(false);
    const { input, host, view } = await mount({ total: 30, loaded: 30, searchResponse: () => ({ requestId: "r", state: "rejected", code: "UNSUPPORTED_FILTER_TEXT", result: { reason: "quote-end" } }) });
    await type(input, "Commit");
    await key(input, "Enter");
    expect(view.getState().search).toMatchObject({ state: "refused", code: "UNSUPPORTED_FILTER_TEXT", reason: "quote-end" });
    expect(text(host)).toContain('Cannot search this text. It holds a backslash followed by "E" (\\E).');
  });
});

// 014 tasks.md T067. 001 plan.md "Windows text size": text never clips. The DOM harness has no layout, so the test checks the width rules.
describe("Windows text size (014 T067)", () => {
  test("the filter is 256 DIPs times --text-scale wide and can shrink; the name and tooltip keep the full text", async () => {
    const { input } = await mount({ total: 30, loaded: 30 });
    const classes = input.className.split(" ");
    expect(classes).toContain("w-[max(calc(256px*var(--text-scale)),19em)]");
    expect(classes).toContain("min-w-0");
    expect(classes.filter((c) => /^w-\d/.test(c))).toEqual([]);
    for (const wrapper of [input.parentElement!, input.parentElement!.parentElement!]) {
      expect(wrapper.className.split(" ")).toContain("min-w-0");
      expect(wrapper.className.split(" ")).not.toContain("shrink-0");
    }
    expect(input.getAttribute("aria-label")).toBe("Filter commit messages");
  });

  test("the author cap is 192 DIPs times --text-scale, and the option name holds the full author", async () => {
    const restoreWidth = stubListWidth(1000);
    const { host } = await mount({ total: 30, loaded: 30 }).finally(restoreWidth);
    const authors = [...host.querySelectorAll<HTMLElement>("[data-row-id] span")].filter((s) => s.textContent === "Ada");
    expect(authors.length).toBeGreaterThan(0);
    for (const author of authors) {
      expect(author.className.split(" ")).toContain("max-w-[max(calc(192px*var(--text-scale)),14em)]");
      expect(author.closest('[role="option"]')!.getAttribute("aria-label")).toContain("Ada");
    }
  });
});

// Track 27 UX10: the history view owns the text of the box.
describe("UX10: the box says what the list shows, or holds the text that the user types", () => {
  const BASE: FakeOptions = { total: 100, loaded: 100, matches: (i) => i % 10 === 0 };
  const applied = async (options: FakeOptions = BASE) => {
    const m = await mount(options);
    await type(m.input, "Commit");
    await key(m.input, "Enter");
    expect(m.view.getState().search).toMatchObject({ text: "Commit", state: "finished" });
    return m;
  };
  const run = async (action: () => unknown) => {
    await act(async () => void (await action()));
    await settle();
  };

  test("a search that the store starts shows its text", async () => {
    const { view, input } = await mount(BASE);
    await run(() => view.search("Commit", "filter"));
    expect(input.value).toBe("Commit");
  });

  test("a refresh and a scope switch keep typed text that has no search yet", async () => {
    const { view, input } = await mount(BASE);
    await type(input, "Com");
    await run(() => view.refresh());
    expect([input.value, view.getState().search]).toEqual(["Com", null]);
    await run(() => view.setScope("current"));
    expect([input.value, view.getState().search]).toEqual(["Com", null]);
  });

  test("a path filter and its end keep typed text that has no search yet", async () => {
    const { view, input } = await mount(BASE);
    await type(input, "Com");
    await run(() => view.setPaths(["a.txt"]));
    expect(input.value).toBe("Com");
    await run(() => view.clearPaths());
    expect(input.value).toBe("Com");
  });

  test("a typed character renders no list row again", async () => {
    const { view, input } = await mount(BASE);
    const before = view.getState();
    await type(input, "C");
    expect(input.value).toBe("C");
    expect(view.getState()).toBe(before);
  });

  for (const [name, open] of [["another repository", (view: HistoryViewStore) => view.open("all", false)], ["a repository close", (view: HistoryViewStore) => view.close()]] as const)
    test(`${name} empties the box, applied or not`, async () => {
      const first = await applied();
      await run(() => open(first.view));
      expect([first.input.value, first.view.getState().search]).toEqual(["", null]);
      const second = await mount(BASE);
      await type(second.input, "Com");
      await run(() => open(second.view));
      expect(second.input.value).toBe("");
    });

  test("Clear filter in the notice empties the box", async () => {
    const { view, input, host } = await applied();
    await run(() => view.goToOid(oid(5)));
    const clear = [...host.querySelectorAll<HTMLElement>('[data-slot="nav-notice"] button')].find((b) => text(b) === "Clear filter")!;
    await act(async () => clear.click());
    await settle();
    expect([input.value, view.getState().search, view.getState().selection?.id]).toEqual(["", null, oid(5)]);
  });

  test("Escape empties the box and shows the full history", async () => {
    const { view, input } = await applied();
    await key(input, "Escape");
    expect([input.value, view.getState().search]).toEqual(["", null]);
  });

  test("Back and Forward keep typed text that is not applied; without such text the box shows the applied filter", async () => {
    const { view, input } = await mount(BASE);
    await act(async () => (view.select(oid(10), 10), view.select(oid(20), 20)));
    await type(input, "Com");
    await run(() => view.back());
    expect([input.value, view.getState().search]).toEqual(["Com", null]);
    await type(input, "Commit");
    await key(input, "Enter");
    await run(() => view.forward());
    expect([input.value, view.getState().search?.text]).toEqual(["Commit", "Commit"]);
  });

  // The open of the new view waits until `open()`.
  const refreshing = async (first: (m: Awaited<ReturnType<typeof mount>>) => Promise<void>) => {
    const m = await mount(BASE);
    await first(m);
    const now = m.fake.bridge.openHistory;
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    m.gate(async (...args) => (await gate, now(...args)));
    await act(async () => void m.view.refresh());
    await settle();
    expect(m.view.getState().opening).toBe(true);
    return { ...m, open: () => run(open) };
  };

  test("Enter during a refresh runs the search when the view is open", async () => {
    const m = await refreshing(async () => {});
    await type(m.input, "Commit");
    await key(m.input, "Enter");
    await m.open();
    expect(m.view.getState().search).toMatchObject({ text: "Commit", state: "finished" });
    expect(m.input.value).toBe("Commit");
  });

  test("the newest filter action during a refresh wins over the older one and over the filter before the refresh", async () => {
    const m = await refreshing(async ({ input }) => {
      await type(input, "Commit");
      await key(input, "Enter");
    });
    await type(m.input, "Commit 1");
    await key(m.input, "Enter");
    await key(m.input, "Escape");
    await m.open();
    expect([m.input.value, m.view.getState().search]).toEqual(["", null]);
  });

  test("Escape and deleted text during a refresh empty the box at once", async () => {
    for (const empty of [(m: { input: HTMLInputElement }) => key(m.input, "Escape"), (m: { input: HTMLInputElement }) => type(m.input, "")]) {
      const m = await refreshing(async () => {});
      await type(m.input, "Commit");
      await key(m.input, "Enter");
      await empty(m);
      expect(m.input.value).toBe("");
      await m.open();
      expect([m.input.value, m.view.getState().search]).toEqual(["", null]);
    }
  });

  test("Back during a refresh does not empty the box of an applied filter", async () => {
    const m = await refreshing(async ({ input }) => {
      await type(input, "Commit");
      await key(input, "Enter");
    });
    await act(async () => void m.view.back());
    expect(m.input.value).toBe("Commit");
    await m.open();
    expect([m.input.value, m.view.getState().search?.text]).toEqual(["Commit", "Commit"]);
  });

  test("a repository switch drops an Enter that waits", async () => {
    const m = await refreshing(async () => {});
    await type(m.input, "Commit");
    await key(m.input, "Enter");
    await act(async () => void m.view.open("all", false));
    await settle();
    await m.open();
    expect([m.input.value, m.view.getState().search, m.view.getState().opening]).toEqual(["", null, false]);
  });

  // One table for the rule: the box shows the draft, else the applied filter, and the applied filter is the last one that the service got.
  type Step = [action: string, box: string, applied: string | null, shows?: string];
  const SEQUENCES: [name: string, options: Partial<FakeOptions>, steps: Step[]][] = [
    ["Enter during a load, Back, Forward", { hold: { load: true, cancel: true } }, [["type Commit", "Commit", null], ["enter", "Commit", null], ["back", "Commit", null], ["forward", "Commit", null], ["end load", "Commit", "Commit"], ["back", "Commit", "Commit"]]],
    ["Enter during a load, refresh", { hold: { load: true, cancel: true } }, [["type Commit", "Commit", null], ["enter", "Commit", null], ["refresh", "Commit", "Commit"], ["escape", "", null]]],
    ["Enter during a load, path filter", { hold: { load: true, cancel: true } }, [["type Commit", "Commit", null], ["enter", "Commit", null], ["path", "Commit", null], ["end load", "Commit", "Commit"]]],
    ["Cancel, refresh, path filter, Enter", { hold: { search: true } }, [["type Commit", "Commit", null], ["enter", "Commit", "Commit"], ["cancel", "Commit", null, "Search stopped"], ["refresh", "Commit", null, "Search stopped"], ["path", "Commit", ""], ["refresh", "Commit", ""], ["show all files", "Commit", null, "Search stopped"], ["enter", "Commit", "Commit"]]],
    ["a refused text keeps its reason", {}, [["type a\\Eb", "a\\Eb", null], ["enter", "a\\Eb", null, "\\E"], ["refresh", "a\\Eb", null, "\\E"], ["back", "a\\Eb", null, "\\E"], ["type Commit", "Commit", null], ["enter", "Commit", "Commit"]]],
    ["Blame and return, refresh, new text, refresh", {}, [["type Commit", "Commit", null], ["enter", "Commit", "Commit"], ["blame return", "Commit", "Commit"], ["refresh", "Commit", "Commit"], ["type Com", "Com", null], ["back", "Com", null], ["blame return", "Com", null], ["refresh", "Com", null], ["enter", "Com", "Com"]]],
    ["a chip", {}, [["author", "", ""], ["type Commit", "Commit", null, "Search stopped"], ["refresh", "Commit", null, "Search stopped"], ["enter", "Commit", "Commit"], ["type Com", "Com", null, "Search stopped"], ["remove chip", "Com", null], ["enter", "Com", "Com"]]],
  ];
  for (const [name, options, steps] of SEQUENCES)
    test(`box and applied filter: ${name}`, async () => {
      const m = await mount({ ...BASE, ...options, ...(options.hold?.load ? { loaded: 30 } : {}) });
      await act(async () => (m.view.select(oid(10), 10), m.view.select(oid(20), 20)));
      if (options.hold?.load) {
        await act(async () => void m.view.end());
        expect(m.view.getState().load).not.toBeNull();
      }
      const actions: Record<string, () => unknown> = {
        enter: () => key(m.input, "Enter"),
        escape: () => key(m.input, "Escape"),
        back: () => act(async () => void m.view.back()),
        forward: () => act(async () => void m.view.forward()),
        refresh: () => act(async () => void m.view.refresh()),
        cancel: () => act(async () => m.view.cancelSearch()),
        path: () => act(async () => void m.view.setPaths(["a.txt"])),
        "show all files": () => act(async () => void m.view.clearPaths()),
        "end load": () => act(async () => m.fake.release()),
        "blame return": () => act(async () => m.view.revealSelection()),
        author: () => act(async () => void m.view.search("", "filter", { author: "Ann" })),
        "remove chip": () => act(async () => void m.view.dropFields(["author"])),
      };
      for (const [action, box, applied, shows] of steps) {
        await (action.startsWith("type ") ? type(m.input, action.slice(5)) : actions[action]!());
        await settle();
        const search = m.view.getState().search;
        const live = search?.state === "running" || search?.state === "finished" ? search : null;
        expect({ action, box: m.input.value, applied: live?.text ?? null }).toEqual({ action, box, applied });
        if (live !== null) {
          const sent = m.fake.of("searchHistory").at(-1)!;
          expect({ action, viewId: sent.viewId, text: sent.text ?? "" }).toEqual({ action, viewId: m.view.getState().view!.viewId, text: live.text });
        }
        for (const reason of ["Search stopped", "\\E"]) expect({ action, reason, shown: text(m.host).includes(reason) }).toEqual({ action, reason, shown: shows === reason });
      }
    });

  test("a second filter does not mark a row by the index of the first one", async () => {
    let n = 0;
    const m = await mount({ ...BASE, matches: (i) => (n === 0 ? i % 10 === 0 : i % 5 === 0) });
    await type(m.input, "Commit");
    await key(m.input, "Enter");
    await run(() => m.view.goToOid(oid(30)));
    expect(m.view.selectedIndex()).toBe(3);
    n = 1;
    await type(m.input, "Commit ");
    const lists: (string | null)[] = [];
    m.view.subscribe(() => {
      const at = m.view.selectedIndex();
      if (at !== null) lists.push(`${m.view.getState().selection!.id}:${at}`);
    });
    await key(m.input, "Enter");
    expect(m.view.selectedIndex()).toBe(6);
    expect(new Set(lists)).toEqual(new Set([`${oid(30)}:30`, `${oid(30)}:6`]));
  });

  test("a refused text stays in the box", async () => {
    const { view, input } = await mount(BASE);
    await type(input, "a\\Eb");
    await key(input, "Enter");
    expect([input.value, view.getState().search?.state]).toEqual(["a\\Eb", "refused"]);
  });
});
