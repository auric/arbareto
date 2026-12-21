// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { reviewRule } from "../../src/contracts/rebase-todo";
import type { RebaseRowAction } from "../../src/contracts/envelope";
import { accepts, commit, dialog, field, focused, id, list, live, mount, off, option, options, order, range, reasons, rows, short, slot, slotText } from "./rebase-editor-fake";
import { button, click, press, settle, text } from "./sync-fake";

// tasks.md T019 (feature 023) without the commit menu item and the FR-003 reason. Spec FR-010 to FR-012, FR-015 to FR-017, FR-021 to FR-024, FR-047, FR-063, FR-064.

const { RANGE_REFUSAL_TEXTS, TEXTS } = await import("../../src/frontend/rebase/texts");
const { createFields, editorReducer, openEditor, reviewEditor } = await import("../../src/frontend/rebase/editor-state");

const START = "Start rebase (Ctrl+Enter)";
/** happy-dom has no layout. Gives each element a height and a box at the top of the page, and returns the restore function. */
function sizeList(height: number): () => void {
  const proto = HTMLElement.prototype;
  const box = proto.getBoundingClientRect;
  const saved = (["offsetHeight", "clientHeight"] as const).map((key) => [key, Object.getOwnPropertyDescriptor(proto, key)] as const);
  for (const [key] of saved) Object.defineProperty(proto, key, { configurable: true, get: () => height });
  proto.getBoundingClientRect = () => new DOMRect(0, 0, 400, height);
  return () => {
    proto.getBoundingClientRect = box;
    for (const [key, descriptor] of saved) descriptor === undefined ? Reflect.deleteProperty(proto, key) : Object.defineProperty(proto, key, descriptor);
  };
}
const ctrlEnter = (element: Element) => press(element, "Enter", { ctrlKey: true });

describe("rows and keys (FR-010 to FR-012)", () => {
  test("lists the commits oldest first with the action, the short ID, the subject, and the author", async () => {
    await mount();
    expect(rows()).toEqual(["1:pick", "2:pick", "3:pick", "4:pick", "5:pick"]);
    expect(list().getAttribute("aria-label")).toBe("Commits to rebase");
    expect(option(2).getAttribute("aria-label")).toBe(`Pick, ${short(2)}, Title 2, Author 2`);
    expect(text(option(2))).toBe(`Pick${short(2)}Title 2Author 2`);
    const action = option(2).querySelector('[data-slot="todo-action"]')!;
    expect(action.getAttribute("aria-label")).toBe(`Action of ${short(2)}: Pick`);
    expect(action.querySelector("svg")).not.toBeNull();
    expect(option(2).querySelector(`[aria-label="Move ${short(2)}"]`)).not.toBeNull();
    expect(text(document.querySelector("h2")!)).toBe("Interactive rebase of topic onto 000000000000 Base");
    expect(focused()).toBe(1);
    // One Tab stop for the list.
    expect(list().tabIndex).toBe(0);
    expect([...list().querySelectorAll<HTMLElement>("button")].every((b) => b.tabIndex === -1)).toBe(true);
  });

  test("Up, Down, Home, and End move the focus and stop at the ends", async () => {
    await mount();
    for (const [key, at] of [["ArrowDown", 2], ["End", 5], ["ArrowDown", 5], ["ArrowUp", 4], ["Home", 1], ["ArrowUp", 1]] as const) {
      await press(list(), key);
      expect(focused()).toBe(at);
    }
  });

  test("Alt+Down and Alt+Up move the row, keep the focus on it, and announce the position", async () => {
    await mount();
    await press(list(), "ArrowDown");
    await press(list(), "ArrowDown", { altKey: true });
    expect(rows()).toEqual(["1:pick", "3:pick", "2:pick", "4:pick", "5:pick"]);
    expect(focused()).toBe(2);
    expect(live()).toBe(`Moved ${short(2)} to position 3 of 5.`);
    await press(list(), "ArrowUp", { altKey: true });
    await press(list(), "ArrowUp", { altKey: true });
    await press(list(), "ArrowUp", { altKey: true });
    expect(rows()[0]).toBe("2:pick");
    expect(focused()).toBe(2);
    expect(live()).toBe(`Moved ${short(2)} to position 1 of 5.`);
  });

  test("P, R, E, S, F, C, and D set the action and announce it. A modifier or a composition does not", async () => {
    await mount();
    await press(list(), "ArrowDown");
    for (const [key, action, label] of [["r", "reword", "Reword"], ["e", "edit", "Edit"], ["s", "squash", "Squash"], ["f", "fixup", "Fixup"], ["c", "fixup-c", "Fixup, use message"], ["d", "drop", "Drop"], ["p", "pick", "Pick"]] as const) {
      await press(list(), key);
      expect(option(2).dataset.action).toBe(action);
      expect(live()).toBe(`${short(2)}: ${label}.`);
    }
    for (const init of [{ ctrlKey: true }, { altKey: true }, { isComposing: true }]) await press(list(), "d", init);
    expect(option(2).dataset.action).toBe("pick");
  });

  test("the action menu opens at the action button and by Shift+F10, names each action, and returns the focus to the list", async () => {
    await mount();
    await click(option(3).querySelector('[data-slot="todo-action"]')!);
    const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    expect(items().map((i) => i.getAttribute("aria-label"))).toEqual(["Pick", "Reword", "Edit", "Squash", "Fixup", "Fixup, use message", "Drop"]);
    expect(document.getElementById(items()[3]!.getAttribute("aria-describedby")!)!.textContent).toBe("Fold the commit into the commit above. Combine the messages.");
    await click(items()[6]!);
    expect(option(3).dataset.action).toBe("drop");
    expect(items()).toHaveLength(0);
    expect(focused()).toBe(3);
    await press(list(), "F10", { shiftKey: true });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Drop");
    await press(document.activeElement!, "Escape");
    expect(items()).toHaveLength(0);
    expect(focused()).toBe(3);
  });

  test("a long range mounts a window of rows, and End and Alt+Up keep the active row mounted", async () => {
    const restore = sizeList(260);
    await mount(range({}, 1_000));
    expect(options().length).toBeGreaterThan(9);
    expect(options().length).toBeLessThan(40);
    await press(list(), "End");
    expect(focused()).toBe(1_000);
    await press(list(), "ArrowUp", { altKey: true });
    expect(focused()).toBe(1_000);
    expect(live()).toBe(`Moved ${short(1_000)} to position 999 of 1,000.`);
    expect(option(1_000).getAttribute("aria-posinset")).toBe("999");
    restore();
  });

  test("at 225% a row takes two lines and the message pane moves under the list", async () => {
    const m = await mount(range(), { textScale: 2.25, rowHeight: 48.5 });
    expect(slot("rebase-main")!.dataset.stacked).toBe("true");
    expect(option(1).style.height).toBe("97px");
    await m.update({ textScale: 1, rowHeight: 26 });
    expect(slot("rebase-main")!.dataset.stacked).toBeUndefined();
    expect(option(1).style.height).toBe("26px");
  });
});

describe("drag (FR-012)", () => {
  const proto = HTMLElement.prototype;
  proto.setPointerCapture ??= () => {};
  proto.hasPointerCapture ??= () => false;
  proto.releasePointerCapture ??= () => {};
  const pointer = async (target: Element, name: string, clientY: number) => {
    await act(async () => void target.dispatchEvent(new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: 7, button: 0, clientY })));
    await settle();
  };
  let restore = () => {};
  beforeEach(() => void (restore = sizeList(260)));
  afterEach(() => restore());
  const handle = (n: number) => option(n).querySelector('[data-slot="todo-handle"]')!;

  test("a drag of the handle shows the drop line, and the drop moves and announces the row", async () => {
    await mount();
    await pointer(handle(4), "pointerdown", 90);
    expect(slot("drop-line")).toBeNull();
    await pointer(list(), "pointermove", 28);
    expect(slot("drop-line")!.style.top).toBe("25px");
    expect(rows()[1]).toBe("2:pick");
    await pointer(list(), "pointerup", 28);
    expect(rows()).toEqual(["1:pick", "4:pick", "2:pick", "3:pick", "5:pick"]);
    expect(live()).toBe(`Moved ${short(4)} to position 2 of 5.`);
    expect(slot("drop-line")).toBeNull();
  });

  test("Escape cancels the drag and keeps the panel. A drop at the same place changes nothing", async () => {
    const m = await mount();
    await pointer(handle(4), "pointerdown", 90);
    await pointer(list(), "pointermove", 28);
    await press(list(), "Escape");
    expect(slot("drop-line")).toBeNull();
    await pointer(list(), "pointerup", 28);
    await pointer(handle(4), "pointerdown", 90);
    await pointer(list(), "pointermove", 91);
    await pointer(list(), "pointerup", 91);
    expect(rows()).toEqual(["1:pick", "2:pick", "3:pick", "4:pick", "5:pick"]);
    expect(m.events).toEqual([]);
    expect(live()).toBe("");
  });
});

describe("Start (FR-015, FR-016, FR-022, FR-023)", () => {
  test("an unchanged list hides the summary, keeps Reset list off, and gives Nothing to change", async () => {
    const m = await mount();
    expect(slot("rebase-summary")).toBeNull();
    expect(off(button("Reset list"))).toBe(true);
    expect(off(button(START))).toBe(true);
    expect(reasons()).toEqual(["Nothing to change."]);
    await ctrlEnter(list());
    expect(m.started).toEqual([]);
  });

  test("the summary counts the rows, and Start and Ctrl+Enter send the full payload", async () => {
    const m = await mount();
    await press(list(), "ArrowDown");
    await press(list(), "f");
    await press(list(), "ArrowDown");
    await press(list(), "e");
    await press(list(), "ArrowDown");
    await press(list(), "d");
    expect(slotText("rebase-summary")).toBe("The rebase rewrites 4 commits of topic. It drops 1, folds 1, rewords 0, and stops 1 time to edit. The reflog keeps the old commits.");
    expect(reasons()).toEqual([]);
    const payload = { action: "interactive-rebase" as const, base: range().base, digest: range().digest, rows: order([1, "pick"], [2, "fixup"], [3, "edit"], [4, "drop"], [5, "pick"]), messages: [], rebaseMerges: false, confirmPublished: false };
    await click(button(START));
    expect(m.started).toEqual([payload]);
    await ctrlEnter(list());
    await press(list(), "Enter", { ctrlKey: true, repeat: true });
    // The key also works outside the list, such as on the close button of the head.
    await ctrlEnter(button("Close interactive rebase panel"));
    expect(m.started).toEqual([payload, payload, payload]);
  });

  test("a first kept row that folds keeps Start off and marks the row", async () => {
    const m = await mount();
    await press(list(), "d");
    await press(list(), "ArrowDown");
    await press(list(), "s");
    const reason = `A squash or a fixup needs an earlier commit. Change the action of ${short(2)}.`;
    expect(reasons()).toEqual([reason]);
    expect(option(2).dataset.invalid).toBe("");
    expect(option(2).getAttribute("aria-description")).toBe(reason);
    expect(option(2).querySelector('[role="img"]')!.getAttribute("aria-label")).toBe(reason);
    expect(option(1).dataset.invalid).toBeUndefined();
    await ctrlEnter(list());
    expect(m.started).toEqual([]);
  });

  test("a dirty tree keeps Start off. A clean read of the same range keeps the list and turns Start on", async () => {
    const m = await mount(range({ clean: false }));
    await press(list(), "d");
    expect(reasons()).toEqual(["Commit or stash your changes first."]);
    await m.update({ state: { kind: "ready", range: range({ clean: true }) } });
    expect(rows()[0]).toBe("1:drop");
    expect(reasons()).toEqual([]);
  });

  test("a workbench reason comes first and stays out of view while an operation runs", async () => {
    const m = await mount(range(), { blockedReason: "Blocked." });
    await press(list(), "d");
    expect(reasons()).toEqual(["Blocked."]);
    expect(slot("rebase-reasons")!.className).not.toContain("sr-only");
    await m.update({ operationRunning: true });
    expect(slot("rebase-reasons")!.className).toContain("sr-only");
    await ctrlEnter(list());
    expect(m.started).toEqual([]);
  });

  // The renderer shows a reason exactly when the service review would refuse (`reviewRule`), for random edits of a range with a cut message.
  test("the reasons equal the payload schema and the review rule for 2,000 random lists", () => {
    // The last text is above 64 KiB in UTF-8 bytes only.
    const texts = ["", " \n", "# comment\n", "Typed\n", "a\u0000b", "\u20ac".repeat(30_000)];
    let seed = 23;
    // The high bits of a linear congruential generator.
    const next = (n: number) => Math.floor(((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x80000000) * n);
    const actions = Object.keys(TEXTS_ACTIONS) as RebaseRowAction[];
    const refused = new Set<string | null>();
    for (let i = 0; i < 2_000; i++) {
      const merges = next(4) === 0;
      const r = range({ commits: [1, 2, 3, 4].map((n) => commit(n, { messageCut: n === 3 && next(3) === 0, message: next(6) === 0 ? " \n" : `T ${n}\n`, parents: merges && n === 2 ? [id(8), id(9)] : [id(8)] })), merges: merges ? 1 : 0, autosquashOrder: null, clean: next(5) > 0, published: next(3) === 0 ? { count: 1, ids: [id(1)] } : { count: 0, ids: [] } }, 4);
      const byId = new Map(r.commits.map((c) => [c.oid, c]));
      let s = openEditor(r);
      for (let k = next(6); k > 0; k--) s = editorReducer(s, next(3) === 0 ? { type: "move", from: next(4), to: next(4) } : { type: "action", oid: id(1 + next(4)), action: actions[next(7)]! });
      for (const f of createFields(byId)(s.rows)) if (next(3) === 0) s = editorReducer(s, { type: "message", draft: f.draft, text: texts[next(texts.length)]!, prefill: f.prefill });
      if (next(2) === 0) s = editorReducer(s, { type: "confirmPublished", on: true });
      if (merges && next(2) === 0) s = editorReducer(s, { type: "rebaseMerges", on: true });
      const review = reviewEditor(s, r.clean, createFields(byId)(s.rows), byId);
      const sent = accepts({ action: "interactive-rebase", base: r.base, digest: r.digest, rows: [...s.rows], messages: review.messages, rebaseMerges: s.rebaseMerges, confirmPublished: s.confirmPublished });
      const rule = sent ? reviewRule(r, { ...s, messages: review.messages }) : "schema";
      refused.add(rule);
      expect(["message-keys", "rows-mismatch", "merges-rules"]).not.toContain(rule);
      expect(review.reasons.length === 0).toBe(rule === null);
    }
    expect([...refused].sort()).toEqual(["dirty-tree", "fold-first", "schema", "merges-present", "message-cut", "message-empty", "nothing-to-change", "published-unconfirmed", null].sort());
  });
});

const { ACTION_TEXTS: TEXTS_ACTIONS } = await import("../../src/frontend/rebase/texts");

describe("discard (FR-017)", () => {
  test("Reset list asks first. Cancel has the focus and keeps the list, and Discard restores the opening state", async () => {
    const m = await mount();
    await press(list(), "ArrowDown", { altKey: true });
    await click(button("Reset list"));
    expect(text(dialog()!)).toBe("Discard your changes to the list?The list returns to the commits and actions that Git gave when the editor opened.DiscardCancel");
    expect(document.activeElement).toBe(button("Cancel"));
    await click(button("Cancel"));
    expect(dialog()).toBeNull();
    expect(rows()[0]).toBe("2:pick");
    await click(button("Reset list"));
    await click(button("Discard"));
    expect(rows()[0]).toBe("1:pick");
    expect(off(button("Reset list"))).toBe(true);
    expect(m.events).toEqual([]);
  });

  test("Close of an unchanged list closes at once and returns the focus to the opener", async () => {
    const m = await mount();
    await press(list(), "Escape");
    expect(m.events).toEqual(["close"]);
    expect(document.activeElement).toBe(m.opener);
  });

  for (const [name, close] of [["Close", () => click(button("Close"))], ["the head button", () => click(button("Close interactive rebase panel"))], ["Escape", () => press(list(), "Escape")]] as const) {
    test(`${name} on a changed list asks first`, async () => {
      const m = await mount();
      await press(list(), "d");
      await close();
      await settle();
      expect(m.events).toEqual([]);
      expect(document.activeElement).toBe(button("Cancel"));
      // Escape cancels the question and must not reach the panel.
      await press(document.activeElement!, "Escape");
      expect(dialog()).toBeNull();
      expect(m.events).toEqual([]);
      expect(rows()[0]).toBe("1:drop");
      expect(document.activeElement!.closest("section")).not.toBeNull();
      await close();
      await settle();
      await click(button("Discard"));
      expect(m.events).toEqual(["close"]);
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(m.opener);
    });
  }
});

describe("states (FR-002, FR-021, FR-024)", () => {
  test("loading and a refusal show no list, and Close has the focus", async () => {
    const m = await mount({ kind: "loading" });
    expect(text(document.querySelector('[role="status"]')!)).toBe("Loading the commits…");
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(document.activeElement).toBe(button("Close"));
    await m.update({ state: { kind: "refused", text: RANGE_REFUSAL_TEXTS["not-ancestor"] } });
    expect(text(document.querySelector('[role="alert"]')!)).toBe("This commit is not on the current branch.");
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(document.activeElement).toBe(button("Close"));
    await m.update({ state: { kind: "ready", range: range() } });
    expect(focused()).toBe(1);
  });

  test("a range that arrives after the user left the panel does not take the focus", async () => {
    const m = await mount({ kind: "loading" });
    m.opener.focus();
    await m.update({ state: { kind: "ready", range: range() } });
    expect(document.activeElement).toBe(m.opener);
  });

  test("a stale start keeps the list, turns Start off, and Reload asks before it reads again", async () => {
    const m = await mount();
    await press(list(), "d");
    await m.update({ stale: true });
    expect(text(slot("rebase-stale")!)).toBe("The branch changed after you opened the editor. The rebase did not start. Reload the list.Reload");
    expect(rows()[0]).toBe("1:drop");
    expect(reasons()).toEqual([TEXTS.stale]);
    await click(button("Reload"));
    expect(m.events).toEqual([]);
    expect(text(dialog()!)).toContain("Git builds the list again. Your changes are lost.");
    await click(button("Cancel"));
    expect(rows()[0]).toBe("1:drop");
    await click(button("Reload"));
    await click(button("Discard"));
    expect(m.events).toEqual(["reload"]);
    await m.update({ state: { kind: "loading" }, stale: false });
    await m.update({ state: { kind: "ready", range: range({ digest: "b".repeat(64) }, 3) } });
    expect(rows()).toEqual(["1:pick", "2:pick", "3:pick"]);
  });

  test("Reload of an unchanged list reads at once", async () => {
    const m = await mount(range(), { stale: true });
    await click(button("Reload"));
    expect(m.events).toEqual(["reload"]);
  });

  test("another range replaces an unchanged list, and never a changed one", async () => {
    const other = { kind: "ready" as const, range: range({ digest: "b".repeat(64) }, 3) };
    const m = await mount();
    await m.update({ state: other });
    expect(rows()).toHaveLength(3);
    await press(list(), "d");
    await m.update({ state: { kind: "ready", range: range({ digest: "c".repeat(64) }, 4) } });
    expect(rows()).toEqual(["1:drop", "2:pick", "3:pick"]);
    expect(slot("rebase-stale")).not.toBeNull();
    await click(button("Reload"));
    await click(button("Discard"));
    expect(rows()).toEqual(["1:pick", "2:pick", "3:pick", "4:pick"]);
    expect(slot("rebase-stale")).toBeNull();
  });

  test("while the rebase runs, every input is off and Escape keeps the panel and the focus", async () => {
    const m = await mount();
    await press(list(), "d");
    await m.update({ running: true });
    for (const label of ["Reset list", "Close", START]) expect(off(button(label))).toBe(true);
    await press(list(), "p");
    await press(list(), "ArrowDown", { altKey: true });
    await press(list(), "Escape");
    await ctrlEnter(list());
    expect(rows()[0]).toBe("1:drop");
    expect(m.events).toEqual([]);
    expect(m.started).toEqual([]);
    expect(focused()).toBe(1);
  });

  test("a failed start shows its text, and other branches keep the old commits", async () => {
    await mount(range({ otherBranches: ["refs/heads/spike", "refs/heads/review/tabs"] }), { failure: "Rebase did not complete: X" });
    expect(text(document.querySelector('[role="alert"]')!)).toBe("Rebase did not complete: X");
    expect(slotText("rebase-facts")).toBe("These branches point at commits of this range. They keep the old commits: spike, review/tabs.");
  });
});

test("the refusal and result texts follow plan.md (FR-047, FR-064)", () => {
  expect(RANGE_REFUSAL_TEXTS).toEqual({
    detached: "HEAD is detached. Switch to a branch first.",
    unborn: "The current branch has no commit yet.",
    "at-head": "No commits come after this commit.",
    "not-ancestor": "This commit is not on the current branch.",
    "range-limit": "The range is too large for the editor. Arbareto edits at most 1,000 commits and 4 MiB of commit data.",
    "invalid-config": "A Git setting has a value that Git cannot read, so Git stops the rebase. Correct the setting first.",
    "unknown-operation": "A Git operation is in progress. Finish it first.",
    OPERATION_IN_PROGRESS: "A Git operation is in progress. Finish it first.",
  });
  expect(TEXTS.done("topic", id(1), id(2))).toBe(`Rebased topic. It moved from ${short(1)} to ${short(2)}. The reflog keeps the old commits.`);
  expect(TEXTS.unchanged("topic", id(1))).toBe(`The rebase ended. topic still points at ${short(1)}.`);
  expect(TEXTS.notStarted).toBe("Git stopped before the rebase started. The branch did not move.");
  expect(TEXTS.output).toBe("Git output");
  expect(field()).toBeNull();
});
