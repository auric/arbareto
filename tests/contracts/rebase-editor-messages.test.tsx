// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { expect, test } from "bun:test";
import { act } from "react";
import { commit, field, focused, id, list, live, mount, off, option, order, range, reasons, rows, short, slotText, type } from "./rebase-editor-fake";
import { button, click, press, text } from "./sync-fake";

const { createFields, editorReducer, openEditor } = await import("../../src/frontend/rebase/editor-state");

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
  expect(noted()).toEqual([1]);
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

const REMADE = "The commits of this message changed. Arbareto made the message again.";
const full = (n: number) => `Title ${n}\n\nBody ${n}\n`;
const set = async (n: number, key: string) => {
  await click(option(n));
  await press(list(), key);
};
const noted = () => [1, 2, 3, 4, 5].filter((n) => option(n).querySelector('[data-slot="todo-note"]') !== null);

test("a typed group message grows by each joining commit", async () => {
  const m = await mount();
  await set(2, "s");
  await type("Typed\n");
  await set(4, "s");
  await set(3, "d");
  await click(button(START));
  expect(m.started[0]!.messages).toEqual([{ oid: id(4), text: `Typed\n\n${full(4)}` }]);
  // "Fixup, use message" adds its message below the typed text and never replaces it. A Fixup adds none.
  await set(5, "c");
  await set(3, "f");
  await click(button(START));
  expect(m.started[1]!.messages).toEqual([{ oid: id(5), text: `Typed\n\n${full(4)}\n${full(5)}` }]);
  expect(noted()).toEqual([]);
  // The old group comes back with its text.
  await set(5, "p");
  await set(4, "p");
  await click(option(2));
  expect(field()!.value).toBe("Typed\n");
  expect(noted()).toEqual([]);
  // The typed text also stays when the only joining commit is a "Fixup, use message".
  await set(3, "c");
  expect(field()!.value).toBe(`Typed\n\n${full(3)}`);
});

test("a group message that the user types back to the made message is no change", async () => {
  await mount(range({ commits: [1, 2].map((n) => commit(n)), autoSquash: { value: true, scope: "local", file: ".git/config" }, autosquashOrder: order([1, "pick"], [2, "squash"]) }, 2));
  const made = field()!.value;
  await type("Typed\n");
  expect(off(button("Reset list"))).toBe(false);
  await type(made);
  expect(off(button("Reset list"))).toBe(true);
});

test("a typed group message that loses a commit is made again with a note, until the user opens the field", async () => {
  const m = await mount();
  await set(2, "s");
  await set(3, "s");
  await type("All three\n");
  await set(2, "d");
  expect(live()).toBe(`${short(2)}: Drop. ${REMADE}`);
  expect(noted()).toEqual([1]);
  expect(option(1).getAttribute("aria-description")).toBe(REMADE);
  expect(option(1).querySelector('[data-slot="todo-note"]')!.getAttribute("aria-label")).toBe(REMADE);
  expect(option(1).dataset.invalid).toBeUndefined();
  await click(option(1));
  expect(document.getElementById(field()!.getAttribute("aria-describedby")!)!.textContent).toContain(REMADE);
  await click(button(START));
  expect(m.started[0]!.messages).toEqual([{ oid: id(3), text: `${full(1)}\n${full(3)}` }]);
  // Another change does not announce the note again.
  await set(5, "e");
  expect(live()).toBe(`${short(5)}: Edit.`);
  expect(noted()).toEqual([1]);
  await click(option(1));
  await press(list(), "Enter");
  expect(document.activeElement).toBe(field());
  expect(noted()).toEqual([]);
  expect(slotText("rebase-message")).not.toContain(REMADE);
  // The old group comes back with its text, and the next loss gives the note again.
  await set(2, "s");
  expect(field()!.value).toBe("All three\n");
  expect(noted()).toEqual([]);
  await set(2, "d");
  expect(noted()).toEqual([1]);
  await click(option(1));
  await type("New\n");
  expect(noted()).toEqual([]);
});

test("an older typed text that comes back shows the note while a newer typed text of its commits is not in it", async () => {
  const m = await mount();
  await set(2, "s");
  await type("one\n");
  await set(3, "s");
  await type("two\n");
  await set(3, "p");
  expect(live()).toBe(`${short(3)}: Pick. ${REMADE}`);
  expect(noted()).toEqual([1]);
  await click(button(START));
  expect(m.started[0]!.messages).toEqual([{ oid: id(2), text: "one\n" }]);
  // The note stays until the user opens the field, also when the group grows again.
  await set(4, "s");
  await set(3, "d");
  expect(noted()).toEqual([1]);
});

test("a typed Reword message that a group does not use gives the note, also after the user saw the field", async () => {
  await mount();
  await set(2, "r");
  await type("Reworded two\n");
  await set(2, "s");
  expect(noted()).toEqual([1]);
  await set(4, "r");
  await type("Reworded four\n");
  await set(5, "r");
  await type("Reworded five\n");
  await set(5, "s");
  expect(noted()).toEqual([1, 4]);
  await press(list(), "Enter");
  expect(noted()).toEqual([1]);
  await set(4, "p");
  expect(noted()).toEqual([1, 4]);
});

// The rule: a typed text is in the message that Start sends, or the row shows the note, or the user typed over it or opened the field with the note.
test("no order of edits drops a typed text without the note", () => {
  let seed = 7;
  const next = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), Math.floor((seed / 2147483648) * n));
  const commits = [1, 2, 3, 4, 5].map((n) => commit(n));
  const byId = new Map(commits.map((c) => [c.oid, c]));
  const r = range({ commits }, 5);
  let losses = 0;
  for (let round = 0; round < 2000; round++) {
    let s = openEditor(r);
    // The commits that gave the message of each typed text.
    const typed = new Map<string, string[]>();
    const steps: string[] = [];
    for (let step = 0; step < 14; step++) {
      const fields = createFields(byId)(s);
      const giving = (f: (typeof fields)[number]) => [f.group.head, ...(f.group.squash ? f.group.folds : [])].filter((i) => s.rows[i]!.action !== "fixup").map((i) => s.rows[i]!.oid);
      const kind = next(6);
      const f = fields[next(fields.length)];
      const settled = (own: string[], shown: string) => [...typed].forEach(([token, oids]) => !shown.includes(token) && oids.some((o) => own.includes(o)) && typed.delete(token));
      if (kind === 0 && f !== undefined) {
        const token = `<${round}.${step}>`;
        settled(giving(f), "");
        typed.set(token, giving(f));
        s = editorReducer(s, { type: "message", draft: f.draft, text: `${token}\n`, prefill: f.prefill });
      } else if (kind === 1 && f !== undefined) {
        settled(giving(f), s.drafts.get(f.draft) ?? f.prefill);
        s = editorReducer(s, { type: "opened", draft: f.draft });
      } else if (kind === 2) s = editorReducer(s, { type: "move", from: next(5), to: next(5) });
      else s = editorReducer(s, { type: "action", oid: s.rows[next(5)]!.oid, action: (["pick", "reword", "squash", "squash", "fixup", "fixup-c", "drop"] as const)[next(7)]! });
      steps.push(s.rows.map((row) => `${row.oid.slice(-1)}${row.action}`).join(" "));
      for (const now of createFields(byId)(s)) {
        const own = [now.group.head, ...(now.group.squash ? now.group.folds : [])].filter((i) => s.rows[i]!.action !== "fixup").map((i) => s.rows[i]!.oid);
        const shown = s.drafts.get(now.draft) ?? now.prefill;
        const lost = [...typed].filter(([token, oids]) => !shown.includes(token) && oids.some((o) => own.includes(o))).map(([token]) => token);
        if (lost.length === 0) continue;
        losses++;
        if (!now.remade) throw new Error(`${lost.join()} lost without the note:\n${steps.join("\n")}\n${JSON.stringify([...s.drafts])}`);
      }
    }
  }
  expect(losses).toBeGreaterThan(100);
});

test("a commit that joins while another leaves, a new head, and two typed groups that join give the note", async () => {
  const m = await mount();
  await set(2, "s");
  await type("One and two\n");
  // The Pick makes no group with a message. The next Squash gives another group.
  await set(2, "p");
  await set(3, "s");
  expect(noted()).toEqual([2]);
  expect(field()!.value).toBe(`${full(2)}\n${full(3)}`);
  await type("Two and three\n");
  await set(5, "s");
  await type("Four and five\n");
  // The text of the head stays, and the note tells that the other text is not in it.
  await set(4, "s");
  expect(noted()).toEqual([2]);
  expect(field()!.value).toBe(`Two and three\n\n${full(4)}\n${full(5)}`);
  // A row above becomes the head.
  await set(2, "s");
  expect(noted()).toEqual([1]);
  await click(button(START));
  expect(m.started.at(-1)!.messages).toEqual([{ oid: id(5), text: [1, 2, 3, 4, 5].map(full).join("\n") }]);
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

test("a message that is not exact in UTF-8 takes no Reword and no Squash group, and keeps the other actions (T067)", async () => {
  await mount(range({ commits: [commit(1), commit(2, { encodingUnsupported: true }), commit(3)] }, 3));
  const reason = "Arbareto supports only commit messages in UTF-8.";
  await press(list(), "ArrowDown");
  expect(slotText("rebase-message")).toBe(reason);
  for (const key of ["r", "s"]) {
    await press(list(), key);
    expect(option(2).dataset.action).toBe("pick");
    expect(live()).toBe(reason);
  }
  for (const [key, action] of [["e", "edit"], ["f", "fixup"], ["c", "fixup-c"], ["d", "drop"], ["p", "pick"]] as const) {
    await press(list(), key);
    expect(option(2).dataset.action).toBe(action);
  }
});

test("with each message marked, a group without a Squash still names the commit that gives the message (FR-014, T067)", async () => {
  await mount(range({ commits: [1, 2, 3].map((n) => commit(n, { encodingUnsupported: true })) }, 3));
  expect(slotText("rebase-message")).toBe("Arbareto supports only commit messages in UTF-8.");
  await press(list(), "ArrowDown");
  await press(list(), "f");
  expect(slotText("rebase-message")).toBe(`Git uses the message of ${short(1)} Title 1.`);
  await press(list(), "c");
  expect(slotText("rebase-message")).toBe(`Git uses the message of ${short(2)} Title 2.`);
});

test("an autosquash order with a Squash of such a message keeps Start unavailable until the row changes (T067)", async () => {
  const commits = [1, 2, 3].map((n) => commit(n, { encodingUnsupported: true }));
  const autosquashOrder = order([1, "pick"], [3, "squash"], [2, "pick"]);
  await mount(range({ commits, autoSquash: { value: true, scope: "local", file: "file:.git/config" }, autosquashOrder }, 3));
  expect(option(3).dataset.action).toBe("squash");
  expect(reasons()).toEqual(["Arbareto supports only commit messages in UTF-8."]);
  await press(list(), "ArrowDown");
  await press(list(), "f");
  expect(option(3).dataset.action).toBe("fixup");
  expect(reasons()).toEqual([]);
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
