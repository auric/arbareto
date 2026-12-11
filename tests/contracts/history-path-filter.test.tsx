// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T032 (path filter part): the chip, the searching state, AND with the message text, the no-match texts, and the moved selection (spec FR-006 to FR-019, plan.md D9).

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { createFake, oid, stubLayout, TARGET, type FakeOptions } from "./history-fake";
import { keyboardFocus, tooltipText } from "./sync-fake";

printOrigin("../../src/frontend/history/HistoryList.tsx", import.meta.dir);
printOrigin("../../src/frontend/state/history-view.ts", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { HistoryList } = await import("../../src/frontend/history/HistoryList");
const { createHistoryView } = await import("../../src/frontend/state/history-view");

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
  const view = createHistoryView(fake.bridge, TARGET);
  const host = await show(<HistoryList view={view} entries={[]} density="compact" profile="wide" onSelect={() => {}} onScope={(scope) => void view.setScope(scope)} />);
  await act(async () => void (await view.open("all", false)));
  await settle();
  const input = host.querySelector<HTMLInputElement>('input[aria-label="Filter commit messages"]')!;
  return { fake, view, host, input };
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
const options = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('[role="option"]')];
const chip = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-slot="path-chip"]');
const searches = (fake: ReturnType<typeof createFake>) => fake.of("searchHistory").map(({ viewId: _, ...rest }) => rest);
const setPaths = async (view: ReturnType<typeof createHistoryView>, paths: string[]) => {
  await act(async () => void view.setPaths(paths));
  await settle();
};

describe("the chip and Show all files (spec FR-008)", () => {
  test("one path shows File: <path>; its clear button is Show all files (Ctrl+Shift+H) and clears the filter", async () => {
    const { host, view, fake } = await mount({ total: 20, loaded: 20, matches: (i) => i % 4 === 0 });
    expect(chip(host)).toBeNull();
    await setPaths(view, ["src/login.ts"]);
    expect(text(chip(host))).toBe("File: src/login.ts");
    const clear = chip(host)!.querySelector<HTMLButtonElement>("button")!;
    expect(clear.getAttribute("aria-label")).toBe("Show all files");
    expect(clear.getAttribute("aria-keyshortcuts")).toBe("Control+Shift+H");
    await keyboardFocus(clear);
    expect(tooltipText()).toBe("Show all files (Ctrl+Shift+H)");
    await act(async () => clear.click());
    await settle();
    expect(chip(host)).toBeNull();
    expect(view.getState().filterPaths).toEqual([]);
    expect(view.getState().search).toBeNull();
    expect(searches(fake)).toEqual([{ paths: ["src/login.ts"] }]);
  });

  test("several paths show Files: <n> with a tooltip that lists every path; repeats count once", async () => {
    const { host, view } = await mount({ total: 20, loaded: 20, matches: () => true });
    await setPaths(view, ["src/login.ts", "src/session.ts", "test/login.test.ts", "src/login.ts"]);
    expect(text(chip(host))).toBe("Files: 3");
    const label = chip(host)!.querySelector<HTMLElement>("[tabindex='0']")!;
    await keyboardFocus(label);
    expect(tooltipText()).toBe("src/login.tssrc/session.tstest/login.test.ts");
    expect(label.getAttribute("aria-label")).toBe("Files: src/login.ts, src/session.ts, test/login.test.ts");
    // ARIA 1.2: a generic element takes no aria-label, so the name needs a role.
    expect(label.getAttribute("role")).toBe("note");
  });

  test("clearPaths (Ctrl+Shift+H and the View menu item) keeps a message text as a text-only search; without paths it does nothing", async () => {
    const { view, fake, input } = await mount({ total: 20, loaded: 20, matches: () => true });
    await act(async () => void view.clearPaths());
    expect(fake.of("searchHistory").length).toBe(0);
    await type(input, "login");
    await key(input, "Enter");
    await setPaths(view, ["a.txt"]);
    expect(searches(fake).at(-1)).toEqual({ text: "login", paths: ["a.txt"] });
    await act(async () => void view.clearPaths());
    await settle();
    expect(searches(fake).at(-1)).toEqual({ text: "login" });
    expect(view.getState().search?.state).toBe("finished");
  });
});

describe("the search (spec FR-009, FR-012 to FR-014)", () => {
  test("Enter runs one search with the text AND the paths; a text clear leaves the path-only search", async () => {
    const { view, fake, input } = await mount({ total: 20, loaded: 20, matches: (i) => i % 2 === 0 });
    await setPaths(view, ["a.txt", "b/c.txt"]);
    await type(input, "fix");
    await key(input, "Enter");
    expect(searches(fake).slice(-1)).toEqual([{ text: "fix", paths: ["a.txt", "b/c.txt"] }]);
    await type(input, "");
    expect(searches(fake).at(-1)).toEqual({ paths: ["a.txt", "b/c.txt"] });
    expect(view.getState().filterPaths).toEqual(["a.txt", "b/c.txt"]);
  });

  test("Refresh and a scope switch keep the paths and search again", async () => {
    const { view, fake } = await mount({ total: 20, loaded: 20, matches: () => true });
    await setPaths(view, ["a.txt"]);
    await act(async () => void view.refresh());
    await settle();
    await act(async () => void view.setScope("current"));
    await settle();
    expect(searches(fake)).toEqual([{ paths: ["a.txt"] }, { paths: ["a.txt"] }, { paths: ["a.txt"] }]);
    expect(view.getState().filterPaths).toEqual(["a.txt"]);
  });

  test("F or H while the view opens keeps the filter: the opened view runs the path search", async () => {
    const { view, fake } = await mount({ total: 20, loaded: 20, matches: () => true });
    let opening: Promise<void> = Promise.resolve();
    await act(async () => {
      opening = view.refresh();
      void view.setPaths(["a.txt"]);
    });
    await act(async () => void (await opening));
    await settle();
    expect(view.getState().filterPaths).toEqual(["a.txt"]);
    expect(searches(fake)).toEqual([{ paths: ["a.txt"] }]);
    expect(view.getState().search?.state).toBe("finished");
  });

  test("highlight mode works with a path filter", async () => {
    const { view, host } = await mount({ total: 8, loaded: 8, matches: (i) => i === 3 });
    await setPaths(view, ["a.txt"]);
    await act(async () => void view.setMode("highlight"));
    await settle();
    expect(view.getState().search?.mode).toBe("highlight");
    expect(options(host).length).toBe(2 + 8);
    expect(host.querySelectorAll('[data-slot="match-mark"]').length).toBe(1);
  });

  test("searching: the D9 text, Cancel, no count, no no-match text, and only the Working directory and Index rows", async () => {
    const { view, host, fake } = await mount({ total: 20, loaded: 20, matches: () => false, hold: { search: true } });
    await setPaths(view, ["src/login.ts"]);
    expect(text(host)).toContain("Searching the history of the selected files…");
    const cancel = [...host.querySelectorAll("button")].find((b) => text(b) === "Cancel")!;
    expect(cancel).toBeDefined();
    expect(host.querySelector('[role="status"].num')).toBeNull();
    expect(text(host)).not.toContain("No commit changes");
    expect(text(host)).not.toContain("match");
    expect(options(host).map((o) => o.dataset.item)).toEqual(["0", "1"]);
    // Spec FR-012 (default, awaiting the user): Cancel stops the walk and clears the path filter, so the chip and the list agree.
    await act(async () => cancel.click());
    await settle();
    expect(fake.of("cancel").length).toBe(1);
    expect(view.getState().filterPaths).toEqual([]);
    expect(view.getState().search).toBeNull();
    expect(chip(host)).toBeNull();
    expect(text(host)).not.toContain("Searching the history of the selected files…");
    expect(options(host).length).toBe(2 + 20);
  });

  test("FR-013: the path-only and the text no-match texts with 0 matches, search complete", async () => {
    const { view, host, input } = await mount({ total: 20, loaded: 20, matches: () => false });
    await setPaths(view, ["src/legacy.ts"]);
    expect(text(host)).toContain("No commit changes the selected files.");
    expect(text(host.querySelector('[role="status"].num'))).toBe("0 matches, search complete");
    expect(text(host)).not.toContain("No commit message contains the text");
    await type(input, "retry");
    await key(input, "Enter");
    expect(text(host)).toContain("No commit changes the selected files with a message that contains the text.");
  });

  test("a path filter shows no line that names the paths; the text line stays", async () => {
    const { view, host, input } = await mount({ total: 20, loaded: 20, matches: (i) => i < 3 });
    await setPaths(view, ["src/login.ts"]);
    expect(text(host)).not.toContain("Only commits whose message contains");
    expect(text(host)).toContain("A dashed line skips commits that do not match.");
    await type(input, "login");
    await key(input, "Enter");
    expect(text(host)).toContain('Only commits whose message contains "login" show.');
  });

  test("the service refusal of reason path shows the D9 path text (spec FR-005)", async () => {
    const { view, host } = await mount({ total: 4, loaded: 4, searchResponse: () => ({ requestId: "r", state: "rejected", code: "UNSUPPORTED_FILTER_TEXT", result: { reason: "path" } }) as never });
    await setPaths(view, ["x\\..\\other"]);
    expect(text(host)).toContain("This path name is not supported.");
  });

  test("another repository view has no path filter and no chip", async () => {
    const { view, host } = await mount({ total: 4, loaded: 4, matches: () => true });
    await setPaths(view, ["a.txt"]);
    await act(async () => view.close());
    await act(async () => void view.open("all", false));
    await settle();
    expect(view.getState().filterPaths).toEqual([]);
    expect(chip(host)).toBeNull();
  });
});

describe("the moved selection (spec FR-018, FR-019)", () => {
  test("a selected commit outside the set moves to the next match, and the notice names its short ID", async () => {
    const { view, host } = await mount({ total: 20, loaded: 20, matches: (i) => i === 2 || i === 9 });
    await act(async () => view.select(oid(5), 5, "full"));
    await setPaths(view, ["src/login.ts"]);
    expect(view.getState().selection?.id).toBe(oid(9));
    expect(text(host)).toContain(`${oid(5).slice(0, 12)} is not in the simplified history of this file. Arbareto selected the next commit that changes it.`);
  });

  test("with no later match, the selection moves to the last match; several paths say these files", async () => {
    const { view, host } = await mount({ total: 20, loaded: 20, matches: (i) => i === 2 || i === 9 });
    await act(async () => view.select(oid(15), 15, "full"));
    await setPaths(view, ["a.txt", "b.txt"]);
    expect(view.getState().selection?.id).toBe(oid(9));
    expect(text(host)).toContain(`${oid(15).slice(0, 12)} is not in the simplified history of these files. Arbareto selected the last commit that changes it.`);
  });

  test("a selected commit in the set stays, and no notice shows", async () => {
    const { view, host } = await mount({ total: 20, loaded: 20, matches: (i) => i === 2 || i === 9 });
    await act(async () => view.select(oid(9), 9, "full"));
    await setPaths(view, ["a.txt"]);
    expect(view.getState().selection?.id).toBe(oid(9));
    expect(text(host)).not.toContain("is not in the simplified history");
  });
});
