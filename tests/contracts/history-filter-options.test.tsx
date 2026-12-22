// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T033: the Filter options popover, the chips, the merge mark, and the selected-branches items.
// Spec FR-030 to FR-037, FR-040 to FR-043, FR-050 to FR-053, plan.md D7 to D9, D12, and "Texts". Row i is commit `oid(i)`.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import { ListFilterIcon, ListMinusIcon, ListPlusIcon } from "@hugeicons/core-free-icons";
import { HISTORY_DATE_MAX_SECONDS } from "../../src/contracts/limits";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { oid, stubLayout, type FakeOptions } from "./history-fake";
import { hoverTooltip, keyboardFocus, tooltipText } from "./sync-fake";

printOrigin("../../src/frontend/history/FilterOptions.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/HistoryList.tsx", import.meta.dir);
printOrigin("../../src/frontend/state/history-view.ts", import.meta.dir);
printOrigin("../../src/frontend/refs/ReferencesSidebar.tsx", import.meta.dir);
registerDom();
const { button, click, mountNav, press, settle, text, type, unmountAll } = await import("./history-nav-fake");
const { dateBounds } = await import("../../src/frontend/state/history-view");
const { fullRef, showBranchHistoryItem, shownHistoryItems } = await import("../../src/frontend/refs/ReferencesSidebar");

let restore: () => void = () => {};
beforeAll(() => void (restore = stubLayout(800)));
afterAll(() => restore());
afterEach(unmountAll);

const BASE: FakeOptions = { total: 10, loaded: 10, matches: () => true };
const popup = () => document.querySelector<HTMLElement>('[data-slot="filter-options"]');
const input = (label: string) => {
  const target = [...(popup()?.querySelectorAll("label") ?? [])].find((l) => text(l) === label)!;
  return document.getElementById(target.getAttribute("for")!) as HTMLInputElement;
};
const chip = (host: HTMLElement, slot: string) => host.querySelector<HTMLElement>(`[data-slot="${slot}"]`);
const filterBox = (host: HTMLElement) => host.querySelector<HTMLInputElement>('input[aria-label="Filter commit messages"]')!;

describe("FR-030 to FR-033: the Filter options popover", () => {
  test("the popover holds the four fields, and Apply sends them with the date bounds", async () => {
    const { fake, host } = await mountNav(BASE);
    await click(button(host, "Filter options")!);
    expect([...popup()!.querySelectorAll("label")].map(text)).toEqual(["Author", "Committer", "Committed on or after", "Committed on or before"]);
    expect(document.activeElement).toBe(input("Author"));
    expect([input("Committed on or after").type, input("Committed on or before").type]).toEqual(["date", "date"]);
    await type(input("Author"), "Ann");
    await type(input("Committed on or after"), "2026-01-01");
    await click(button(popup()!, "Apply")!);
    const sent = fake.of("searchHistory").at(-1)!;
    expect(sent).toMatchObject({ author: "Ann" });
    expect(sent.text).toBeUndefined();
    expect(typeof sent.since).toBe("number");
    // Plan.md D12: a started search closes the popover.
    expect(popup()).toBeNull();
  });

  test("UX10: Apply sends the text of the box; a removed chip starts no search with typed text and keeps that text", async () => {
    const { fake, view, host } = await mountNav(BASE);
    await type(filterBox(host), "Com");
    await click(button(host, "Filter options")!);
    await type(input("Author"), "Ann");
    await click(button(popup()!, "Apply")!);
    expect(fake.of("searchHistory").at(-1)).toMatchObject({ text: "Com", author: "Ann" });
    await type(filterBox(host), "Commit");
    const sent = fake.of("searchHistory").length;
    await click(chip(host, "author-chip")!.querySelector("button")!);
    expect(chip(host, "author-chip")).toBeNull();
    expect([filterBox(host).value, view.getState().search]).toEqual(["Commit", null]);
    expect(fake.of("searchHistory")).toHaveLength(sent);
  });

  test("a removed chip keeps the other chips and the applied text", async () => {
    const { fake, view, host } = await mountNav(BASE);
    await act(async () => void (await view.search("Com", "filter", { author: "Ann", committer: "Bo" })));
    await settle();
    await click(chip(host, "author-chip")!.querySelector("button")!);
    expect(fake.of("searchHistory").at(-1)).toMatchObject({ text: "Com", committer: "Bo" });
    expect(fake.of("searchHistory").at(-1)).not.toHaveProperty("author");
    await type(filterBox(host), "Comm");
    const sent = fake.of("searchHistory").length;
    await click(chip(host, "committer-chip")!.querySelector("button")!);
    expect([filterBox(host).value, view.getState().search, fake.of("searchHistory").length]).toEqual(["Comm", null, sent]);
  });

  test("UX20f: the tooltip of a text field opens beside the popover, not over the label above the field", async () => {
    const { host } = await mountNav(BASE);
    await click(button(host, "Filter options")!);
    for (const label of ["Author", "Committer"]) {
      await keyboardFocus(input(label));
      expect(tooltipText()).toBe("Matches the name and the email address.");
      // happy-dom has no layout, so this reads the side that the tooltip asks for.
      expect(document.querySelector('[data-slot="tooltip-content"]')?.getAttribute("data-side")).toBe("left");
    }
  });

  test("Enter in a field applies, and Clear empties the fields", async () => {
    const { fake, host } = await mountNav(BASE);
    await click(button(host, "Filter options")!);
    await type(input("Committer"), "Bob");
    await click(button(popup()!, "Clear")!);
    expect(input("Committer").value).toBe("");
    await type(input("Committer"), "Bob");
    await press(input("Committer"), "Enter");
    expect(fake.of("searchHistory").at(-1)).toMatchObject({ committer: "Bob" });
  });

  test("a start after the end refuses under the field and keeps the popover", async () => {
    const { fake, host } = await mountNav(BASE);
    await click(button(host, "Filter options")!);
    await type(input("Committed on or after"), "2026-02-01");
    await type(input("Committed on or before"), "2026-01-01");
    await click(button(popup()!, "Apply")!);
    expect(fake.of("searchHistory")).toEqual([]);
    expect(popup()).not.toBeNull();
    expect(input("Committed on or after").getAttribute("aria-invalid")).toBe("true");
    expect(text(document.getElementById(input("Committed on or after").getAttribute("aria-describedby")!))).toBe("The start date is after the end date.");
  });

  test("a date outside 1970 to 9999 refuses with the bounds text", async () => {
    const { fake, host } = await mountNav(BASE);
    await click(button(host, "Filter options")!);
    await type(input("Committed on or after"), "1969-12-31");
    await click(button(popup()!, "Apply")!);
    expect(fake.of("searchHistory")).toEqual([]);
    expect(text(document.getElementById(input("Committed on or after").getAttribute("aria-describedby")!))).toBe("The date must lie between 1970-01-01 and 9999-12-31.");
  });

  test("DATE_FILTER_UNSUPPORTED states its text under the date fields", async () => {
    const { host } = await mountNav({ ...BASE, searchResponse: () => ({ requestId: "r", state: "rejected", code: "DATE_FILTER_UNSUPPORTED" }) });
    await click(button(host, "Filter options")!);
    await type(input("Committed on or before"), "2026-01-01");
    await click(button(popup()!, "Apply")!);
    expect(popup()).not.toBeNull();
    expect(text(document.getElementById(input("Committed on or before").getAttribute("aria-describedby")!))).toBe("Git on this computer does not give exact date filters. Arbareto cannot filter by date.");
  });

  test.each([
    ["Author", "a"],
    ["Committed on or before", "2026-01-01"],
  ])("WSL_UNSUPPORTED after a %s search states the WSL text in the popover and in the list notes", async (field, value) => {
    const { host } = await mountNav({ ...BASE, searchResponse: () => ({ requestId: "r", state: "failed", code: "WSL_UNSUPPORTED" }) });
    await click(button(host, "Filter options")!);
    await type(input(field), value);
    await click(button(popup()!, "Apply")!);
    expect(popup()).not.toBeNull();
    expect(text(document.getElementById(input("Committed on or before").getAttribute("aria-describedby")!))).toBe("Filter options are not available for WSL repositories yet.");
    for (const label of ["Author", "Committer", "Committed on or after"]) expect(text(document.getElementById(input(label).getAttribute("aria-describedby") ?? "")!)).toBe("Filter options are not available for WSL repositories yet.");
    expect(text(host)).toContain("Filter options are not available for WSL repositories yet.");
    // T054: the list status region announces the refusal, so the popover note needs no live region. The open popover hides no part of the page.
    const status = [...host.querySelectorAll('[role="status"]')].find((s) => text(s) === "Filter options are not available for WSL repositories yet.")!;
    expect(status).toBeDefined();
    expect(status.closest('[aria-hidden="true"], [inert], [hidden]')).toBeNull();
    expect(text(host)).not.toContain("Search is not available here.");
  });

  test("the end of 9999-12-31 clamps to the contract bound in a zone west of UTC", () => {
    // Bun applies a changed TZ at once. The restore sets the zone of the process start, because a removed TZ may keep the last zone.
    const zone = process.env.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    process.env.TZ = "Pacific/Honolulu";
    try {
      expect(new Date(0).getTimezoneOffset()).toBe(600);
      expect(dateBounds(undefined, "9999-12-31")).toEqual({ until: HISTORY_DATE_MAX_SECONDS });
      expect(dateBounds("9999-12-31", undefined)).toEqual({ since: expect.any(Number) });
    } finally {
      process.env.TZ = zone;
    }
  });

  // Plan.md D12: only the search of Apply closes the popover. A stopped or removed search ends that wait.
  const textSearch = async (fake: { release(): void }, host: HTMLElement) => {
    await type(filterBox(host), "Commit");
    await press(filterBox(host), "Enter");
    await act(async () => fake.release());
    await settle();
  };

  test("a canceled Apply search keeps the popover open after a later 002 search", async () => {
    const { fake, view, host } = await mountNav({ ...BASE, hold: { search: true } });
    await click(button(host, "Filter options")!);
    await type(input("Author"), "Ann");
    await click(button(popup()!, "Apply")!);
    expect(view.getState().search?.state).toBe("running");
    // A pointer click on the load row Cancel is an outside press, which closes the popover. The store call stops the search without it.
    await act(async () => view.cancelSearch());
    await settle();
    expect(view.getState().search).toMatchObject({ state: "stopped", fields: { author: "Ann" } });
    expect(popup()).not.toBeNull();
    await textSearch(fake, host);
    expect(view.getState().search).toMatchObject({ text: "Commit", state: "finished" });
    expect(popup()).not.toBeNull();
  });

  test("an Apply that removes the search keeps the popover open after a later 002 search", async () => {
    const { fake, view, host } = await mountNav({ ...BASE, hold: { search: true } });
    await click(button(host, "Filter options")!);
    await type(input("Author"), "Ann");
    await click(button(popup()!, "Apply")!);
    await click(button(popup()!, "Clear")!);
    await click(button(popup()!, "Apply")!);
    expect(view.getState().search).toBeNull();
    expect(popup()).not.toBeNull();
    await textSearch(fake, host);
    expect(view.getState().search).toMatchObject({ text: "Commit", state: "finished" });
    expect(popup()).not.toBeNull();
  });

  test("Apply after a stopped search closes the popover when its search finishes", async () => {
    const { view, host } = await mountNav(BASE);
    await act(async () => void (await view.search("Commit", "filter", { author: "Ann" })));
    await settle();
    await type(filterBox(host), "C");
    await type(filterBox(host), "");
    expect(view.getState().search?.state).toBe("stopped");
    await click(button(host, "Filter options")!);
    await click(button(popup()!, "Apply")!);
    expect(view.getState().search).toMatchObject({ state: "finished", fields: { author: "Ann" } });
    expect(popup()).toBeNull();
  });
});

describe("FR-036 and FR-037: text and fields together", () => {
  test("a text edit keeps the fields, and Enter with an empty text sends a fields-only search", async () => {
    const { fake, view, host } = await mountNav(BASE);
    await act(async () => void (await view.search("Commit", "filter", { author: "Ann" })));
    await settle();
    expect(fake.of("searchHistory").at(-1)).toMatchObject({ text: "Commit", author: "Ann" });
    // The store started the search, so the box is empty. A changed text needs a value change.
    await type(filterBox(host), "C");
    await type(filterBox(host), "");
    expect(view.getState().search).toMatchObject({ state: "stopped", fields: { author: "Ann" } });
    expect(chip(host, "author-chip")).not.toBeNull();
    await press(filterBox(host), "Enter");
    const sent = fake.of("searchHistory").at(-1)!;
    expect(sent).toMatchObject({ author: "Ann" });
    expect(sent.text).toBeUndefined();
  });

  test("with a feature 014 path filter, a text edit runs the search with the paths and the fields", async () => {
    const { fake, view, host } = await mountNav(BASE);
    await act(async () => void (await view.setPaths(["a.txt"])));
    await act(async () => void (await view.search("Commit", "filter", { author: "Ann" })));
    await settle();
    expect(fake.of("searchHistory").at(-1)).toMatchObject({ text: "Commit", author: "Ann", paths: ["a.txt"] });
    await type(filterBox(host), "C");
    await type(filterBox(host), "");
    const sent = fake.of("searchHistory").at(-1)!;
    expect(sent).toMatchObject({ author: "Ann", paths: ["a.txt"] });
    expect(sent.text).toBeUndefined();
    expect(view.getState().filterPaths).toEqual(["a.txt"]);
  });

  test("each field chip names its clear button and runs the search again without the field", async () => {
    const { fake, view, host } = await mountNav(BASE);
    await act(async () => void (await view.search("Commit", "filter", { author: "Ann", committer: "Bob", from: "2026-01-01", to: "2026-02-01" })));
    await settle();
    expect(text(chip(host, "author-chip"))).toBe("Author: Ann");
    expect(text(chip(host, "committer-chip"))).toBe("Committer: Bob");
    expect(text(chip(host, "date-chip"))).toBe("Committed: 2026-01-01 to 2026-02-01");
    await click(button(chip(host, "date-chip")!, "Clear date filter")!);
    const sent = fake.of("searchHistory").at(-1)!;
    expect(sent).toMatchObject({ text: "Commit", author: "Ann", committer: "Bob" });
    expect([sent.since, sent.until]).toEqual([undefined, undefined]);
    await click(button(chip(host, "committer-chip")!, "Clear committer filter")!);
    await click(button(chip(host, "author-chip")!, "Clear author filter")!);
    expect(fake.of("searchHistory").at(-1)).toEqual(expect.not.objectContaining({ author: expect.anything() }));
    expect(chip(host, "author-chip")).toBeNull();
  });

  test("no match with active fields states the 019 text", async () => {
    const { view, host } = await mountNav({ ...BASE, matches: () => false });
    await act(async () => void (await view.search("", "filter", { author: "Nobody" })));
    await settle();
    expect(text(host)).toContain("No commit matches the filter.");
  });
});

describe("FR-040 to FR-043: First parent only", () => {
  test("the chip names Show all parents, and a merge row states its parent count", async () => {
    const merge = [oid(1), oid(7)];
    const { fake, view, host } = await mountNav({ ...BASE, text: (i) => (i === 0 ? { parents: merge } : {}) });
    const row = () => host.querySelector<HTMLElement>('[role="option"][data-item="2"]')!;
    expect(row().querySelector('[data-slot="merge-mark"]')).toBeNull();
    await act(async () => void (await view.setFirstParent(true)));
    await settle();
    expect(fake.of("openHistory").at(-1)).toMatchObject({ firstParent: true });
    expect(text(chip(host, "first-parent-chip"))).toBe("First parent only");
    expect(text(row().querySelector('[data-slot="merge-mark"]'))).toBe("2");
    expect(row().getAttribute("aria-label")).toContain("Merge: 2 parents");
    await click(button(chip(host, "first-parent-chip")!, "Show all parents")!);
    expect(fake.of("openHistory").at(-1)).toEqual(expect.not.objectContaining({ firstParent: true }));
    expect(chip(host, "first-parent-chip")).toBeNull();
  });
});

describe("FR-050 to FR-053: selected branches", () => {
  test("the chip names one ref, counts more, and lists missing refs in its tooltip", async () => {
    const { fake, view, host } = await mountNav({ ...BASE, missingRefs: (refs) => refs.filter((r) => r === "refs/heads/gone") });
    await act(async () => void (await view.setRefs(["refs/heads/feature/login"])));
    await settle();
    expect(fake.of("openHistory").at(-1)).toMatchObject({ scope: "selected", refs: ["refs/heads/feature/login"] });
    expect(text(chip(host, "scope-chip"))).toContain("Branches: feature/login");
    await act(async () => void (await view.setRefs(["refs/heads/feature/login", "refs/heads/gone"])));
    await settle();
    const scope = chip(host, "scope-chip")!;
    expect(text(scope.querySelector(".truncate"))).toBe("Branches: 2");
    expect(await hoverTooltip(scope.querySelector(".truncate")!)).toEqual(["feature/login", "gone (missing)"]);
    await click(button(scope, "Show all branches")!);
    expect(fake.of("openHistory").at(-1)).toMatchObject({ scope: "all" });
    expect(chip(host, "scope-chip")).toBeNull();
  });

  test("no existing selected ref empties the list with its text and action", async () => {
    const { fake, view, host } = await mountNav({ ...BASE, missingRefs: (refs) => [...refs] });
    await act(async () => void (await view.setRefs(["refs/heads/gone"])));
    await settle();
    expect(text(host)).toContain("None of the selected branches exists.");
    const actions = [...host.querySelectorAll<HTMLButtonElement>("button")].filter((b) => text(b) === "Show all branches");
    expect(actions).toHaveLength(1);
    await click(actions[0]!);
    expect(fake.of("openHistory").at(-1)).toMatchObject({ scope: "all" });
  });

  test("a repository open selects all branches and drops the refs (decision 2026-12-11)", async () => {
    const { fake, view } = await mountNav(BASE);
    await act(async () => void (await view.setRefs(["refs/heads/main"])));
    await act(async () => void (await view.open("selected", false)));
    expect(fake.of("openHistory").at(-1)).toMatchObject({ scope: "all" });
    expect(view.getState().refs).toEqual([]);
  });

  test("the sidebar items follow FR-051", () => {
    const runs: (readonly string[])[] = [];
    const history = (selected: readonly string[] | null) => ({ selected, setRefs: (refs: readonly string[]) => void runs.push(refs) });
    const close = () => {};
    const labels = (items: { label: string }[]) => items.map((i) => i.label);
    expect(labels(shownHistoryItems("refs/heads/a", "Show only this branch's history", history(null), close))).toEqual(["Show only this branch's history"]);
    expect(labels(shownHistoryItems("refs/heads/a", null, history(null), close))).toEqual([]);
    const add = shownHistoryItems("refs/tags/v1", "Show only this tag's history", history(["refs/heads/a"]), close);
    expect(labels(add)).toEqual(["Show only this tag's history", "Add to shown history"]);
    add[1]!.onSelect!();
    const remove = shownHistoryItems("refs/heads/a", null, history(["refs/heads/a", "refs/heads/b"]), close);
    expect(labels(remove)).toEqual(["Remove from shown history"]);
    remove[0]!.onSelect!();
    expect(runs).toEqual([
      ["refs/heads/a", "refs/tags/v1"],
      ["refs/heads/b"],
    ]);
    // Plan.md D12 "Menu icons" (user decision 2026-12-14).
    expect([...add, ...remove].map((i) => i.icon)).toEqual([ListFilterIcon, ListPlusIcon, ListMinusIcon]);
    expect(showBranchHistoryItem(() => {}).icon).toBe(ListFilterIcon);
    expect(fullRef({ kind: "remote", name: "origin/main", invalidUtf8: false })).toBe("refs/remotes/origin/main");
    expect(fullRef({ kind: "tag", name: "v1", invalidUtf8: false })).toBe("refs/tags/v1");
    expect(fullRef({ kind: "branch", name: "x", invalidUtf8: true })).toBeNull();
  });
});
