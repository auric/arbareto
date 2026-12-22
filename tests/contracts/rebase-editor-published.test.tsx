// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { expect, test } from "bun:test";
import { checkbox, id, list, mount, off, range, reasons, slotText } from "./rebase-editor-fake";
import { button, click, press } from "./sync-fake";

// tasks.md T037 (feature 023). Spec FR-020, FR-022.

const START = "Start rebase (Ctrl+Enter)";
const BOX = "Rewrite published commits";

test("published commits show the count, the force note, and an unchecked box that keeps Start off", async () => {
  const m = await mount(range({ published: { count: 2, ids: [id(1), id(2)] }, forceNote: { tracking: "refs/remotes/origin/topic" } }));
  expect(slotText("rebase-facts")).toBe(`2 of these commits are on a remote-tracking branch.The rebase rewrites commits that origin/topic holds, so the next push needs Force push with lease.${BOX}`);
  await press(list(), "d");
  expect(checkbox(BOX).checked).toBe(false);
  expect(reasons()).toEqual(["Select Rewrite published commits first."]);
  expect(off(button(START))).toBe(true);
  await click(button(START));
  await press(list(), "Enter", { ctrlKey: true });
  expect(m.started).toEqual([]);
  await click(checkbox(BOX));
  expect(reasons()).toEqual([]);
  expect(off(button(START))).toBe(false);
  await click(button(START));
  expect(m.started[0]!.confirmPublished).toBe(true);
});

test("the box is unchecked on a new range", async () => {
  const published = { count: 1, ids: [id(1)] };
  const m = await mount(range({ published }));
  await click(checkbox(BOX));
  await m.update({ state: { kind: "ready", range: range({ published, digest: "b".repeat(64) }) } });
  expect(checkbox(BOX).checked).toBe(false);
});

test("one published commit uses the singular text, and no published commit shows no box", async () => {
  const m = await mount(range({ published: { count: 1, ids: [id(1)] } }));
  expect(slotText("rebase-facts")).toBe(`1 of these commits is on a remote-tracking branch.${BOX}`);
  await m.update({ state: { kind: "ready", range: range({ digest: "b".repeat(64) }) } });
  expect(slotText("rebase-facts")).toBe("");
});
