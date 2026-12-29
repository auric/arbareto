// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { click, hoverTooltip, press, settle } from "./sync-fake";

// Feature 003 plan.md D12 and feature 004 plan.md D15 running rule: the reason of a run shows only in the tooltip. A run start keeps the control, so it keeps the focus.
// Control mutation: `if (reason == null) return children;` in `RunningTooltip`.

printOrigin("../../src/frontend/components/running-tooltip.tsx", import.meta.dir);
printOrigin("../../src/frontend/components/text-tooltip.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { TextTooltip } = await import("../../src/frontend/components/text-tooltip");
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

  const tip = () => document.querySelector('[data-slot="tooltip-content"]')?.textContent ?? null;
  const wait = (ms: number) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
  const mouse = (element: Element, ...types: string[]) =>
    act(async () => {
      for (const type of types) element.dispatchEvent(type.startsWith("pointer") ? new PointerEvent(type, { pointerType: "mouse" }) : new MouseEvent(type, { bubbles: type !== "mouseenter" && type !== "mouseleave" }));
    });

  // Control mutation: render `TooltipContent` only with a reason.
  test("a tooltip that is open when its run ends does not open again at the next run", async () => {
    const draw = await show(KINDS[0]![2]);
    const control = document.querySelector<HTMLElement>("button")!;
    await draw(RUNNING_REASON);
    await mouse(control, "pointerenter", "mouseover", "mouseenter", "mousemove");
    await wait(700);
    expect(tip()).toBe(RUNNING_REASON);
    await draw(null);
    await wait(300);
    expect(tip()).toBeNull();
    await mouse(control, "pointerleave", "mouseout", "mouseleave");
    await draw(RUNNING_REASON);
    await wait(700);
    expect(tip()).toBeNull();
  });

  test("with the pointer on the control when a run starts, the next pointer move opens the tooltip", async () => {
    const draw = await show(KINDS[0]![2]);
    const control = document.querySelector<HTMLElement>("button")!;
    await mouse(control, "pointerenter", "mouseover", "mouseenter", "mousemove");
    await draw(RUNNING_REASON);
    await mouse(control, "mousemove");
    await wait(700);
    expect(tip()).toBe(RUNNING_REASON);
    await mouse(control, "pointerleave", "mouseout", "mouseleave");
    await wait(300);
    expect(tip()).toBeNull();
  });

  test("a menu item that starts a run closes its menu and leaves no tooltip, also when the menu opens again", async () => {
    let start = () => {};
    const draw = await show((reason) => (
      <DropdownMenu>
        <DropdownMenuTrigger>Pull</DropdownMenuTrigger>
        <DropdownMenuContent>
          <RunningTooltip reason={reason}><DropdownMenuItem disabled={reason !== null} onClick={() => start()}>Merge</DropdownMenuItem></RunningTooltip>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    let runs = 0;
    start = () => void (runs += 1);
    const trigger = document.querySelector<HTMLElement>('[data-slot="dropdown-menu-trigger"]')!;
    const item = () => document.querySelector<HTMLElement>('[role="menuitem"]');
    await click(trigger);
    await mouse(item()!, "pointerenter", "mouseover", "mouseenter", "mousemove");
    await click(item()!);
    await draw(RUNNING_REASON);
    await wait(700);
    expect(runs).toBe(1);
    expect(item()).toBeNull();
    expect(tip()).toBeNull();
    await click(trigger);
    await wait(700);
    expect(item()!.getAttribute("aria-disabled")).toBe("true");
    expect(tip()).toBeNull();
    await click(item()!);
    expect(runs).toBe(1);
  });

  test("a check box keeps its checked state when a run starts and ends", async () => {
    const draw = await show((reason) => <RunningTooltip reason={reason}><input type="checkbox" aria-disabled={reason !== null} /></RunningTooltip>);
    const box = document.querySelector<HTMLInputElement>("input")!;
    await click(box);
    for (const reason of [RUNNING_REASON, null]) {
      await draw(reason);
      expect(document.querySelector("input")).toBe(box);
      expect(box.checked).toBe(true);
    }
  });

  test("in a docked panel, the primary button names its reason, and Enter and Ctrl+Enter act only without a run", async () => {
    let runs = 0;
    const draw = await show((reason) => <DockedPanel title="Merge" closeLabel="Close merge panel" primary={{ label: "Merge", reason, quiet: true, onRun: () => void (runs += 1) }} onClose={() => {}}>text</DockedPanel>);
    const primary = document.querySelector<HTMLElement>('[aria-keyshortcuts="Control+Enter"]')!;
    await act(async () => primary.focus());
    // A browser turns Enter on a button into a click, unless the keydown is prevented.
    const enter = async () => {
      const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      await act(async () => void document.activeElement!.dispatchEvent(event));
      if (!event.defaultPrevented) await click(document.activeElement!);
    };
    await draw(RUNNING_REASON);
    expect(document.getElementById(primary.getAttribute("aria-describedby")!)?.textContent).toBe(RUNNING_REASON);
    await enter();
    await press(document.activeElement!, "Enter", { ctrlKey: true });
    expect(runs).toBe(0);
    await draw(null);
    expect(primary.hasAttribute("aria-describedby")).toBe(false);
    await enter();
    expect(runs).toBe(1);
    await press(document.activeElement!, "Enter", { ctrlKey: true });
    expect(runs).toBe(2);
  });
});

test("TextTooltip keeps the slot of its control, which index.css \"Motion\" names (track 41)", async () => {
  await show(() => (
    <>
      <TextTooltip text="Tip"><Button>Stage</Button></TextTooltip>
      <TextTooltip text="Tip"><span data-slot="own">Own</span></TextTooltip>
    </>
  ));
  expect(document.querySelector("button")!.dataset.slot).toBe("button");
  const own = document.querySelector<HTMLElement>('[data-slot="own"]')!;
  expect(await hoverTooltip(own)).toEqual(["Tip"]);
});
