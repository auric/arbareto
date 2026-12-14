// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T010: the tag menu shell of `src/frontend/tags/TagMenu.tsx` on a References sidebar tag row (spec FR-001, FR-002; plan.md D1, D12 G1 to G4, G4a, G56; board B1).

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import type { RefEntry, RefsResult } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";

printOrigin("../../src/frontend/tags/TagMenu.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { ReferencesSidebar } = await import("../../src/frontend/refs/ReferencesSidebar");
const { useTagMenu } = await import("../../src/frontend/tags/TagMenu");

// plan.md D12 texts, written out so that a changed text turns the test red.
const G1 = "Push tag…";
const G2 = "Delete tag…";
const G3 = "Delete tag on remote…";
const G4 = "Copy tag name";
const G56 = "A Git operation is running. Its progress and Cancel are in the status bar.";

const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
});
async function show(node: ReactNode) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(node));
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  return host;
}
const text = (element: Element | null | undefined) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });

const written: string[] = [];
const original = Object.getOwnPropertyDescriptor(globalThis.navigator, "clipboard");
beforeAll(() => Object.defineProperty(globalThis.navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => void written.push(value) } }));
afterAll(() => {
  if (original) Object.defineProperty(globalThis.navigator, "clipboard", original);
  else delete (globalThis.navigator as { clipboard?: unknown }).clipboard;
});

const A = "a".repeat(40);
const B = "b".repeat(40);
const ref = (kind: RefEntry["kind"], name: string, fields: Partial<RefEntry> = {}): RefEntry => ({
  kind,
  name,
  invalidUtf8: false,
  objectId: A,
  objectType: "commit",
  peeledId: null,
  peeledType: null,
  symref: null,
  upstream: null,
  upstreamPresent: false,
  commitId: A,
  ...fields,
});
const REFS: RefsResult = {
  generation: 1,
  refs: [ref("branch", "main"), ref("tag", "v1.0", { objectId: B, objectType: "tag", peeledId: A, peeledType: "commit" }), ref("tag", "v2.0"), ref("tag", "v3.0", { invalidUtf8: true })],
  current: { name: "main", objectId: A },
  refsDigest: "0".repeat(64),
  completeness: { state: "complete" },
};

let repositories = 0;
// The repository key stays fixed per mount: a new key resets the sidebar expansion.
function Harness({ repository, running, actions, notices, withTags }: { repository: string; running: boolean; actions: string[]; notices: string[]; withTags: boolean }) {
  const tags = useTagMenu({ running, onAction: (entry, action) => void actions.push(`${action} ${entry.name}`), onNotice: (t) => void notices.push(t) });
  return (
    <>
      <ReferencesSidebar refs={REFS} failure={null} onSelectCommit={async () => "found" as const} onRefresh={() => {}} repository={repository} onTagAction={withTags ? tags.onTag : undefined} />
      {tags.menu}
    </>
  );
}
async function mount({ running = false, withTags = true } = {}) {
  const actions: string[] = [];
  const notices: string[] = [];
  const host = await show(<Harness repository={`tag-menu-${++repositories}`} running={running} actions={actions} notices={notices} withTags={withTags} />);
  // plan.md "References sidebar": the Tags group starts closed.
  const group = [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((i) => (i.getAttribute("aria-label") ?? "").startsWith("Tags,"))!;
  await act(async () => group.click());
  return { host, actions, notices };
}
const row = (host: HTMLElement, start: string) => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((i) => (i.getAttribute("aria-label") ?? "").startsWith(start))!;
const OPEN = '[data-slot="dropdown-menu-content"]:not([data-closed])';
const menu = () => document.querySelector<HTMLElement>(OPEN);
const items = () => [...document.querySelectorAll<HTMLElement>(`${OPEN} [role="menuitem"]`)];
const label = (item: HTMLElement) => text(item.querySelector('[data-slot="menu-label"]'));
const describedText = (element: Element) =>
  (element.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => text(document.getElementById(id)))
    .join(" ");
async function keyDown(target: HTMLElement, init: KeyboardEventInit) {
  await act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { code: init.key, bubbles: true, cancelable: true, ...init })));
  await settle();
}
async function rightClick(target: HTMLElement) {
  await act(async () => void target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  await settle();
}

describe("017 T010 tag menu", () => {
  test("a right-click on a tag row opens the menu G1 to G4 in FR-001 order, named G4a, with both delete items in the danger style", async () => {
    const { host } = await mount();
    const tag = row(host, "v1.0,");
    expect(tag.getAttribute("aria-haspopup")).toBe("menu");
    await rightClick(tag);
    expect(menu()?.getAttribute("aria-label")).toBe("Actions for tag v1.0");
    expect(items().map(label)).toEqual([G1, G2, G3, G4]);
    expect(items().map((i) => i.getAttribute("data-danger") === "true")).toEqual([false, true, true, false]);
    // Board B1: a separator before G4.
    expect([...menu()!.querySelectorAll('[data-slot="dropdown-menu-group"]')].map((g) => [...g.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(label))).toEqual([[G1, G2, G3], [G4]]);
    expect(items()[1]!.getAttribute("aria-keyshortcuts")).toBe("Delete");
    expect(items().every((i) => i.getAttribute("aria-disabled") !== "true")).toBe(true);
  });

  for (const [name, init] of [
    ["Shift+F10", { key: "F10", shiftKey: true }],
    ["the Menu key", { key: "ContextMenu" }],
  ] as const)
    test(`${name} on a focused tag row opens the menu and focuses G1 (spec FR-001)`, async () => {
      const { host } = await mount();
      const tag = row(host, "v2.0,");
      await act(async () => tag.focus());
      await keyDown(tag, init);
      expect(menu()?.getAttribute("aria-label")).toBe("Actions for tag v2.0");
      expect(document.activeElement === items()[0]).toBe(true);
    });

  test("G1, G2, and G3 start their action on the tag and close the menu", async () => {
    const { host, actions } = await mount();
    for (const index of [0, 1, 2]) {
      await rightClick(row(host, "v1.0,"));
      await act(async () => items()[index]!.click());
      await settle();
      expect(menu()).toBeNull();
    }
    expect(actions).toEqual(["push v1.0", "delete v1.0", "deleteRemote v1.0"]);
  });

  test("G4 copies the short tag name (spec FR-002)", async () => {
    const { host, actions } = await mount();
    written.length = 0;
    await rightClick(row(host, "v1.0,"));
    await act(async () => items()[3]!.click());
    await settle();
    expect(written).toEqual(["v1.0"]);
    expect(actions).toEqual([]);
  });

  test("Del on a focused tag row starts the delete; Del on a branch row does not", async () => {
    const { host, actions } = await mount();
    const tag = row(host, "v2.0,");
    await act(async () => tag.focus());
    await keyDown(tag, { key: "Delete" });
    const branch = row(host, "main,");
    await act(async () => branch.focus());
    await keyDown(branch, { key: "Delete" });
    expect(actions).toEqual(["delete v2.0"]);
  });

  test("while another Git action runs, G1 to G3 stay focusable with G56 only in the description, G4 stays available, and Del gives G56 in the status bar", async () => {
    const { host, actions, notices } = await mount({ running: true });
    const tag = row(host, "v1.0,");
    await act(async () => tag.focus());
    await keyDown(tag, { key: "F10", shiftKey: true });
    const [push, del, remote, copy] = items();
    for (const item of [push!, del!, remote!]) {
      expect(item.getAttribute("aria-disabled")).toBe("true");
      expect(describedText(item)).toBe(G56);
      expect(item.querySelector<HTMLElement>('[data-slot="menu-reason"]')!.hidden).toBe(true);
    }
    expect(copy!.getAttribute("aria-disabled")).not.toBe("true");
    // Spec FR-001: an unavailable item takes the focus.
    expect(document.activeElement === push).toBe(true);
    await act(async () => del!.click());
    await settle();
    expect(actions).toEqual([]);
    await keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    expect(menu()).toBeNull();
    await act(async () => tag.focus());
    await keyDown(tag, { key: "Delete" });
    expect(notices).toEqual([G56]);
    expect(actions).toEqual([]);
  });

  test("a tag name that is not valid UTF-8 opens the menu with G1 to G4 unavailable with G4b in view, and Del gives G4b in the status bar", async () => {
    const G4b = "The tag name is not valid UTF-8, so Arbareto cannot use it.";
    const { host, actions, notices } = await mount();
    const tag = row(host, "v3.0,");
    expect(tag.getAttribute("aria-haspopup")).toBe("menu");
    await act(async () => tag.focus());
    await keyDown(tag, { key: "F10", shiftKey: true });
    expect(items().map(label)).toEqual([G1, G2, G3, G4]);
    for (const item of items()) {
      expect(item.getAttribute("aria-disabled")).toBe("true");
      expect(describedText(item)).toBe(G4b);
      expect(item.querySelector<HTMLElement>('[data-slot="menu-reason"]')!.hidden).toBe(false);
    }
    written.length = 0;
    await act(async () => items()[3]!.click());
    await settle();
    expect(written).toEqual([]);
    expect(actions).toEqual([]);
    await keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    await act(async () => tag.focus());
    await keyDown(tag, { key: "Delete" });
    expect(notices).toEqual([G4b]);
    expect(actions).toEqual([]);
  });

  test("without onTagAction, a tag row opens no menu and Del does nothing", async () => {
    const { host, actions } = await mount({ withTags: false });
    const tag = row(host, "v1.0,");
    expect(tag.hasAttribute("aria-haspopup")).toBe(false);
    await rightClick(tag);
    await act(async () => tag.focus());
    await keyDown(tag, { key: "Delete" });
    expect(menu()).toBeNull();
    expect(actions).toEqual([]);
  });
});
