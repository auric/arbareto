// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { expect, test } from "bun:test";
import { checkbox, commit, dialog, focused, id, list, live, mount, off, option, order, range, reasons, rows, slotText } from "./rebase-editor-fake";
import { button, click, press, text } from "./sync-fake";

// tasks.md T041 (feature 023). Spec FR-019.

const START = "Start rebase (Ctrl+Enter)";
const box = () => checkbox("Rebase merges");
const toggle = () => document.querySelector('[role="switch"]')!;
const merged = (over: Parameters<typeof range>[0] = {}) => range({ commits: [commit(1), commit(2, { parents: [id(8), id(9)] }), commit(3)], merges: 1, ...over }, 3);

test("a range with merges states the count and keeps Start off until Rebase merges", async () => {
  const m = await mount(merged());
  expect(slotText("rebase-facts")).toBe("The range holds 1 merge commit. Select Rebase merges to keep it.");
  await press(list(), "d");
  expect(reasons()).toEqual(["Select Rebase merges first."]);
  expect(box().checked).toBe(false);
  await click(box());
  // The edits fit the mode, so they stay.
  expect(dialog()).toBeNull();
  expect(rows()).toEqual(["1:drop", "2:pick", "3:pick"]);
  expect(reasons()).toEqual([]);
  expect(slotText("rebase-facts")).toBe("");
  await click(button(START));
  expect(m.started[0]).toMatchObject({ rebaseMerges: true, rows: order([1, "drop"], [2, "pick"], [3, "pick"]) });
});

test("in the mode, merge rows are fixed, no row moves, and only four actions apply", async () => {
  await mount(merged());
  await click(box());
  await click(option(1));
  list().focus();
  expect(document.querySelector('[data-slot="todo-handle"]')).toBeNull();
  expect(option(2).querySelector('[data-slot="todo-action"]')).toBeNull();
  expect(option(2).getAttribute("aria-description")).toBe("Merge commit. Its action stays Pick.");
  expect(text(list().nextElementSibling!)).toBe("P, R, E, and D set the action.");
  await press(list(), "ArrowDown", { altKey: true });
  expect(rows()).toEqual(["1:pick", "2:pick", "3:pick"]);
  expect(focused()).toBe(1);
  for (const key of ["s", "f", "c"]) await press(list(), key);
  expect(rows()[0]).toBe("1:pick");
  expect(live()).toBe("Keep the merge commits. Only Pick, Reword, Edit, and Drop are available. Commits do not move.");
  await press(list(), "r");
  expect(rows()[0]).toBe("1:reword");
  await press(list(), "ArrowDown");
  await press(list(), "d");
  expect(rows()[1]).toBe("2:pick");
  await press(list(), "F10", { shiftKey: true });
  expect(document.querySelector('[role="menu"]')).toBeNull();
  await click(option(3).querySelector('[data-slot="todo-action"]')!);
  expect([...document.querySelectorAll('[role="menuitemradio"]')].map((i) => i.getAttribute("aria-label"))).toEqual(["Pick", "Reword", "Edit", "Drop"]);
});

test("the mode turns Autosquash off, and an edit that does not fit asks first", async () => {
  await mount(merged({ autoSquash: { value: true, scope: "local", file: ".git/config" }, autosquashOrder: order([1, "pick"], [3, "fixup"], [2, "pick"]) }));
  expect(toggle().getAttribute("aria-checked")).toBe("true");
  await press(list(), "e");
  await click(box());
  expect(text(dialog()!)).toContain("Git builds the list again. Your changes are lost.");
  await click(button("Cancel"));
  expect(box().checked).toBe(false);
  expect(rows()).toEqual(["1:edit", "3:fixup", "2:pick"]);
  await click(box());
  await click(button("Discard"));
  expect(box().checked).toBe(true);
  expect(rows()).toEqual(["1:pick", "2:pick", "3:pick"]);
  expect(toggle().getAttribute("aria-checked")).toBe("false");
  expect(off(toggle())).toBe(true);
  expect(document.getElementById(toggle().getAttribute("aria-describedby")!)!.textContent).toBe("Autosquash is off with Rebase merges.");
  await click(box());
  expect(off(toggle())).toBe(false);
});

test("while the rebase runs, both check boxes are off and keep their value", async () => {
  await mount(merged({ published: { count: 1, ids: [id(1)] } }), { running: true });
  for (const label of ["Rebase merges", "Rewrite published commits"]) {
    expect(off(checkbox(label))).toBe(true);
    await click(checkbox(label));
    expect(checkbox(label).checked).toBe(false);
  }
});
