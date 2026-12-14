// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T031 to T033: the History frame, the list, and two dock regions over the T038 fake bridge.
// The caller runs `registerDom()` first and then loads this module with `await import(...)`, because it loads React DOM and Base UI (tests/dom.ts).

import { act } from "react";
import { createFake, TARGET, type FakeOptions } from "./history-fake";

const { createRoot } = await import("react-dom/client");
const { HistoryList } = await import("../../src/frontend/history/HistoryList");
const { HistoryView: HistoryFrame } = await import("../../src/frontend/views/HistoryView");
const { createHistoryView } = await import("../../src/frontend/state/history-view");

export const settle = () =>
  act(async () => {
    for (let i = 0; i < 30; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
export const text = (element: Element | null) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();

const unmounts: (() => Promise<void>)[] = [];
export async function unmountAll() {
  for (const unmount of unmounts.splice(0)) await unmount();
}

/** Mounts the History frame with the list, a commit details region, and a changed-file list, then opens the view. */
export async function mountNav(options: FakeOptions) {
  const fake = createFake(options);
  const view = createHistoryView(fake.bridge, TARGET);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <HistoryFrame active onNavigate={(direction) => void (direction === "back" ? view.back() : view.forward())}>
        <HistoryList view={view} entries={[]} density="compact" profile="wide" onSelect={() => {}} onScope={(scope) => void view.setScope(scope)} />
        <div data-section="commitDetails" tabIndex={-1}>
          <button type="button">Details link</button>
          <div data-slot="changed-files" tabIndex={0}>
            Changed files
          </div>
        </div>
        <div data-slot="blame-view" tabIndex={0}>
          Blame list
        </div>
      </HistoryFrame>,
    ),
  );
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await act(async () => void (await view.open("all", false)));
  await settle();
  const list = host.querySelector<HTMLElement>("[data-history-list]")!;
  const details = host.querySelector<HTMLElement>('[data-section="commitDetails"] button')!;
  const files = host.querySelector<HTMLElement>('[data-slot="changed-files"]')!;
  const blame = host.querySelector<HTMLElement>('[data-slot="blame-view"]')!;
  return { fake, view, host, list, details, files, blame };
}

/** A keydown with the US-layout `keyCode` of a letter. It returns the event, so a test reads `defaultPrevented`. */
export async function press(target: HTMLElement, key: string, init: KeyboardEventInit & { keyCode?: number } = {}) {
  const keyCode = init.keyCode ?? (/^[a-z]$/i.test(key) ? key.toUpperCase().charCodeAt(0) : 0);
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init, keyCode } as KeyboardEventInit);
  await act(async () => void target.dispatchEvent(event));
  await settle();
  return event;
}

export async function click(element: HTMLElement) {
  await act(async () => element.click());
  await settle();
}

export async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

export const button = (root: ParentNode, name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === name || text(b) === name) ?? null;
export const selected = (view: { getState(): { selection: { id: string } | null } }) => view.getState().selection?.id ?? null;
