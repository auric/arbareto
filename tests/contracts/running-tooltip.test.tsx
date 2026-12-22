// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { hoverTooltip, settle } from "./sync-fake";

// Feature 003 plan.md D12 and feature 004 plan.md D15 running rule: the reason of a run shows only in the tooltip. A run start keeps the control, so it keeps the focus.
// Control mutation: `if (reason == null) return children;` in `RunningTooltip`.

printOrigin("../../src/frontend/components/running-tooltip.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { RunningTooltip, RUNNING_REASON } = await import("../../src/frontend/components/running-tooltip");
const { Button } = await import("../../src/frontend/components/ui/button");
const { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } = await import("../../src/frontend/components/ui/dropdown-menu");
const { DockedPanel } = await import("../../src/frontend/components/docked-panel");

let unmount = async () => {};
afterEach(() => unmount());
async function show(node: (reason: string | null) => ReactNode) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const draw = async (reason: string | null) => {
    await act(async () => root.render(node(reason)));
    await settle();
  };
  unmount = async () => {
    await act(async () => root.unmount());
    host.remove();
  };
  await draw(null);
  return draw;
}

const KINDS: [string, string, (reason: string | null) => ReactNode, string][] = [
  ["a button", "button", (reason) => <RunningTooltip reason={reason}><Button disabled={reason !== null} focusableWhenDisabled>Stage</Button></RunningTooltip>, "button"],
  ["a check box", "input", (reason) => <RunningTooltip reason={reason}><input type="checkbox" aria-disabled={reason !== null} readOnly /></RunningTooltip>, ""],
  [
    "a menu item",
    '[role="menuitem"]',
    (reason) => (
      <DropdownMenu open>
        <DropdownMenuTrigger>Pull</DropdownMenuTrigger>
        <DropdownMenuContent>
          <RunningTooltip reason={reason}><DropdownMenuItem disabled={reason !== null}>Merge</DropdownMenuItem></RunningTooltip>
        </DropdownMenuContent>
      </DropdownMenu>
    ),
    "dropdown-menu-item",
  ],
  ["the primary button of a docked panel", '[aria-keyshortcuts="Control+Enter"]', (reason) => <DockedPanel title="Merge" closeLabel="Close merge panel" primary={{ label: "Merge", reason, quiet: true, onRun() {} }} onClose={() => {}}>text</DockedPanel>, "button"],
];

describe("RunningTooltip", () => {
  test.each(KINDS)("%s keeps its element, its focus, and its slot when a run starts and ends", async (_, selector, node, slot) => {
    const draw = await show(node);
    const control = document.querySelector<HTMLElement>(selector)!;
    await act(async () => control.focus());
    expect(document.activeElement).toBe(control);
    for (const reason of [null, RUNNING_REASON, null]) {
      await draw(reason);
      expect(document.activeElement).toBe(control);
      expect(document.querySelector(selector)).toBe(control);
      // `index.css` finds the reduced-motion elements by their slot.
      expect(control.dataset.slot ?? "").toBe(slot);
    }
  });

  test("the tooltip shows the reason, and without a reason no tooltip opens", async () => {
    const draw = await show(KINDS[0]![2]);
    const control = document.querySelector<HTMLElement>("button")!;
    expect(await hoverTooltip(control)).toBeNull();
    await draw(RUNNING_REASON);
    expect(await hoverTooltip(control)).toEqual([RUNNING_REASON]);
  });
});
