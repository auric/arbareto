// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { expect, test } from "bun:test";
import { act } from "react";
import { commit, field, focused, id, list, live, mount, off, option, order, range, reasons, rows, short, slotText, type } from "./rebase-editor-fake";
import { button, click, press, text } from "./sync-fake";

// tasks.md T023 (feature 023). Spec FR-012 to FR-015, FR-063.

const START = "Start rebase (Ctrl+Enter)";
const NOTE = "Git removes comment lines from the message, as in its own editor.";
const label = () => text(document.querySelector(`label[for="${field()!.id}"]`)!);

test("Reword shows the full message. Enter moves the focus into the field, and Escape returns it to the row", async () => {
  const m = await mount();
  expect(slotText("rebase-message")).toBe("Set Reword or Squash to change a message.");
  await press(list(), "Enter");
  expect(focused()).toBe(1);
  await press(list(), "ArrowDown");
  await press(list(), "r");
  expect(label()).toBe(`Message of ${short(2)}`);
  expect(field()!.value).toBe("Title 2\n\nBody 2\n");
  expect(document.getElementById(field()!.getAttribute("aria-describedby")!)!.textContent).toBe(NOTE);
  await press(list(), "Enter");
  expect(document.activeElement).toBe(field());
  await type("New title\n");
  await press(field()!, "Escape");
  expect(focused()).toBe(2);
  expect(m.events).toEqual([]);
  await click(button(START));
  expect(m.started[0]!.messages).toEqual([{ oid: id(2), text: "New title\n" }]);
});

test("a squash group has one message field at every row, with the combined message, keyed by the group end", async () => {
  const m = await mount(range({ commits: [commit(1), commit(2), commit(3, { message: "fixup! Title 1\n" }), commit(4)] }, 4));
  await press(list(), "r");
  await press(list(), "ArrowDown");
  await press(list(), "s");
  await press(list(), "ArrowDown");
  await press(list(), "f");
  for (const n of [1, 2, 3]) {
    await click(option(n));
    expect(label()).toBe("Message of the combined commit");
    expect(field()!.value).toBe("Title 1\n\nBody 1\n\nTitle 2\n\nBody 2\n");
  }
  expect(option(1).querySelector('[data-slot="todo-bracket"]')).toBeNull();
  expect(option(3).querySelector('[data-slot="todo-bracket"]')).not.toBeNull();
  await click(button(START));
  expect(m.started[0]!.messages).toEqual([{ oid: id(3), text: "Title 1\n\nBody 1\n\nTitle 2\n\nBody 2\n" }]);
});

test("a typed group message stays when the group end changes, and a typed Reword message stays when the action changes back", async () => {
  const m = await mount();
  await press(list(), "ArrowDown");
  await press(list(), "s");
  await type("Together\n");
  await press(list(), "ArrowDown");
  await press(list(), "f");
  expect(field()!.value).toBe("Together\n");
  await click(button(START));
  expect(m.started[0]!.messages).toEqual([{ oid: id(3), text: "Together\n" }]);
  await press(list(), "End");
  await press(list(), "r");
  await type("Kept\n");
  await press(list(), "p");
  await press(list(), "r");
  expect(field()!.value).toBe("Kept\n");
});

test("a typed Reword message is part of the group message", async () => {
  const m = await mount();
  await press(list(), "r");
  await type("Better title\n");
  await press(list(), "ArrowDown");
  await press(list(), "s");
  expect(field()!.value).toBe("Better title\n\nTitle 2\n\nBody 2\n");
  await click(button(START));
  expect(m.started[0]!.messages).toEqual([{ oid: id(2), text: "Better title\n\nTitle 2\n\nBody 2\n" }]);
  // Without the Reword, Git uses the original message.
  await press(list(), "Home");
  await press(list(), "p");
  expect(field()!.value).toStartWith("Title 1\n");
});

test("a typed group message never moves to other commits, and comes back with the same group", async () => {
  const m = await mount();
  await press(list(), "ArrowDown");
  await press(list(), "s");
  await type("One and two\n");
  await press(list(), "p");
  await press(list(), "ArrowDown");
  await press(list(), "s");
  await press(list(), "ArrowUp");
  await press(list(), "d");
  const other = "Title 1\n\nBody 1\n\nTitle 3\n\nBody 3\n";
  await click(option(3));
  expect(field()!.value).toBe(other);
  await click(button(START));
  expect(m.started[0]!.messages).toEqual([{ oid: id(3), text: other }]);
  await press(list(), "f");
  await click(option(2));
  await press(list(), "s");
  expect(field()!.value).toBe("One and two\n");
  // "Fixup, use message" gives its message too, so the group is another one.
  await click(option(3));
  await press(list(), "c");
  expect(field()!.value).not.toBe("One and two\n");
});

test("a new range during a composition keeps the focus in the panel and Start available", async () => {
  const auto = (digest: string, ...rest: number[]) => range({ digest: digest.repeat(64), commits: [1, 2, ...rest].map((n) => commit(n)), autoSquash: { value: true, scope: "local", file: ".git/config" }, autosquashOrder: order([1, "pick"], [2, "squash"], ...rest.map((n) => [n, "squash"] as [number, "squash"])) });
  const m = await mount(auto("a"));
  await press(list(), "Enter");
  await act(async () => void field()!.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })));
  expect(reasons()).toEqual(["Text input is still composing."]);
  await m.update({ state: { kind: "ready", range: auto("b", 3) } });
  expect(focused()).toBe(1);
  expect(reasons()).toEqual([]);
});

test("the message field is read-only while the rebase runs", async () => {
  const m = await mount();
  await press(list(), "r");
  expect(field()!.readOnly).toBe(false);
  await m.update({ running: true });
  expect(field()!.readOnly).toBe(true);
});

test("a hidden typed message still counts as a change, so Close asks first", async () => {
  const m = await mount();
  await press(list(), "r");
  await type("Typed\n");
  await press(list(), "p");
  expect(rows()).toEqual(["1:pick", "2:pick", "3:pick", "4:pick", "5:pick"]);
  expect(off(button("Reset list"))).toBe(false);
  await click(button("Close"));
  expect(m.events).toEqual([]);
});

test("a message of only white space keeps Start off and marks the row and the field", async () => {
  await mount();
  await press(list(), "r");
  await type(" \n\t\n");
  const reason = `The message of ${short(1)} is empty.`;
  expect(reasons()).toEqual([reason]);
  expect(option(1).getAttribute("aria-description")).toBe(reason);
  expect(field()!.getAttribute("aria-invalid")).toBe("true");
  await type("x".repeat(64 * 1024 + 1));
  expect(reasons()).toEqual([`The message of ${short(1)} is longer than 64 KiB or holds a NUL character.`]);
});

test("a group without a Squash names the commit that gives the message", async () => {
  await mount();
  await press(list(), "ArrowDown");
  await press(list(), "f");
  expect(slotText("rebase-message")).toBe(`Git uses the message of ${short(1)} Title 1.`);
  await press(list(), "ArrowDown");
  await press(list(), "c");
  expect(slotText("rebase-message")).toBe(`Git uses the message of ${short(3)} Title 3.`);
  await press(list(), "Home");
  expect(slotText("rebase-message")).toBe(`Git uses the message of ${short(3)} Title 3.`);
});

test("a cut message takes no Reword and no Squash group, and the row and the menu show the reason", async () => {
  await mount(range({ commits: [commit(1), commit(2, { messageCut: true }), commit(3)] }, 3));
  const reason = "Arbareto cannot edit this message. It is above 64 KiB or holds a NUL character. Reword is not available, and no group with a Squash can hold this commit.";
  await press(list(), "ArrowDown");
  expect(slotText("rebase-message")).toBe(reason);
  for (const key of ["r", "s"]) {
    await press(list(), key);
    expect(option(2).dataset.action).toBe("pick");
    expect(live()).toBe(reason);
  }
  await press(list(), "ArrowDown");
  await press(list(), "s");
  expect(option(3).dataset.action).toBe("pick");
  await click(option(2).querySelector('[data-slot="todo-action"]')!);
  const reword = document.querySelector('[role="menuitemradio"][aria-label="Reword"]')!;
  expect(off(reword)).toBe(true);
  expect(document.getElementById(reword.getAttribute("aria-describedby")!)!.textContent).toBe(reason);
});

// The Commit view rule (commit-tray.test.tsx): neither the key event flag nor an open composition starts anything.
test("Ctrl+Enter in the field starts the rebase, but not during a composition", async () => {
  const m = await mount();
  await press(list(), "r");
  await press(list(), "Enter");
  const start = (init: KeyboardEventInit = {}) => press(field()!, "Enter", { ctrlKey: true, ...init });
  await start({ isComposing: true });
  expect(m.started).toEqual([]);
  await act(async () => void field()!.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })));
  await start();
  await press(field()!, "Escape");
  expect(m.started).toEqual([]);
  expect(document.activeElement).toBe(field());
  expect(reasons()).toEqual(["Text input is still composing."]);
  await act(async () => void field()!.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
  await start();
  expect(m.started.map((p) => p.rows)).toEqual([order([1, "reword"], [2, "pick"], [3, "pick"], [4, "pick"], [5, "pick"])]);
});
