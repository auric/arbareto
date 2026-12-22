// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T031: the Go to commit popover and the notice of `src/frontend/history/GoToCommit.tsx` and `HistoryList.tsx`.
// Spec FR-010 to FR-015 and FR-024, plan.md D3, D11, D12, and "Texts". The rows come from the T038 fake bridge: row i is commit `oid(i)`.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { BridgeResponse } from "../../src/frontend/bridge";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { oid, stubLayout } from "./history-fake";
import { keyboardFocus, tooltipText } from "./sync-fake";

printOrigin("../../src/frontend/history/GoToCommit.tsx", import.meta.dir);
printOrigin("../../src/frontend/views/HistoryView.tsx", import.meta.dir);
registerDom();
const { button, click, mountNav, press, selected, settle, text, type, unmountAll } = await import("./history-nav-fake");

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
    expect(notes(host)).toContain("The filter search is still running. Try again when it ends.");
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
    let target: unknown;
    await act(async () => void (target = await view.goToOid(oid(15))));
    await settle();
    expect(target).toBe("unknown");
    expect(notes(host)).toContain("The filter search is still running. Try again when it ends.");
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
