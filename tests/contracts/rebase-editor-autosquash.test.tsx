// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { expect, test } from "bun:test";
import { dialog, field, list, mount, off, order, range, reasons, rows, slot, slotText, type } from "./rebase-editor-fake";
import { button, click, press, text } from "./sync-fake";

const { listChanged } = await import("../../src/frontend/rebase/editor-state");

// tasks.md T033 (feature 023). Spec FR-017, FR-018, FR-022.

const AUTO = order([1, "pick"], [3, "fixup"], [2, "pick"]);
const SORTED = ["1:pick", "3:fixup", "2:pick"];
const PICKS = ["1:pick", "2:pick", "3:pick"];
const config = (value: boolean) => ({ value, scope: "global" as const, file: "C:/sample/.gitconfig" });
const toggle = () => document.querySelector('[role="switch"]')!;
const note = () => document.getElementById(toggle().getAttribute("aria-describedby")!)!.textContent;

test("a true rebase.autoSquash starts with Git's order: the summary shows, Reset list is off, and Close does not ask", async () => {
  const m = await mount(range({ autoSquash: config(true), autosquashOrder: AUTO }, 3));
  expect(rows()).toEqual(SORTED);
  expect(toggle().getAttribute("aria-checked")).toBe("true");
  expect(note()).toBe("Move fixup!, squash!, and amend! commits after their targets. From rebase.autoSquash in global (C:/sample/.gitconfig).");
  expect(slotText("rebase-summary")).toBe("The rebase rewrites 3 commits of topic. It drops 0, folds 1, rewords 0, and stops 0 times to edit. The reflog keeps the old commits.");
  expect(off(button("Reset list"))).toBe(true);
  expect(reasons()).toEqual([]);
  await click(button("Close"));
  expect(m.events).toEqual(["close"]);
});

test("Reset list returns to the autosquash order of the opening", async () => {
  await mount(range({ autoSquash: config(true), autosquashOrder: AUTO }, 3));
  await click(toggle());
  expect(rows()).toEqual(PICKS);
  expect(slot("rebase-summary")).toBeNull();
  expect(off(button("Reset list"))).toBe(false);
  await click(button("Reset list"));
  await click(button("Discard"));
  expect(rows()).toEqual(SORTED);
  expect(toggle().getAttribute("aria-checked")).toBe("true");
  expect(off(button("Reset list"))).toBe(true);
});

test("without the setting, the list starts in commit order and the switch applies and removes the order", async () => {
  await mount(range({ autosquashOrder: AUTO }, 3));
  expect(rows()).toEqual(PICKS);
  expect(note()).toEndWith("rebase.autoSquash is not set, so Autosquash starts off.");
  await click(toggle());
  expect(rows()).toEqual(SORTED);
  // The switch built this list, so no edit is lost.
  await click(toggle());
  expect(dialog()).toBeNull();
  expect(rows()).toEqual(PICKS);
});

test("the switch asks first on an edited list", async () => {
  await mount(range({ autosquashOrder: AUTO }, 3));
  await press(list(), "e");
  await click(toggle());
  expect(rows()).toEqual(["1:edit", "2:pick", "3:pick"]);
  expect(text(dialog()!)).toBe("Discard your changes to the list?Git builds the list again. Your changes are lost.CancelDiscard");
  await click(button("Cancel"));
  expect(rows()[0]).toBe("1:edit");
  expect(toggle().getAttribute("aria-checked")).toBe("false");
  await click(toggle());
  await click(button("Discard"));
  expect(rows()).toEqual(SORTED);
});

test("Reset list and the switch drop typed messages after the confirmation", async () => {
  const m = await mount(range({ autosquashOrder: AUTO }, 3));
  for (const change of [() => click(button("Reset list")), () => click(toggle())]) {
    await press(list(), "r");
    await type("Typed\n");
    await change();
    await click(button("Discard"));
    expect(listChanged(m.saved.current!)).toBe(toggle().getAttribute("aria-checked") === "true");
    await press(list(), "r");
    expect(field()!.value).toBe("Title 1\n\nBody 1\n");
    await press(list(), "p");
  }
});

test("without an order from Git, the switch is off and unavailable with its reason", async () => {
  await mount(range({ autoSquash: config(true), autosquashOrder: null }, 3));
  expect(rows()).toEqual(PICKS);
  expect(off(toggle())).toBe(true);
  expect(note()).toBe("Git cannot sort these commits with autosquash, so Autosquash is not available.");
  await click(toggle());
  expect(toggle().getAttribute("aria-checked")).toBe("false");
});
