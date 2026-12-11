// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T031 (key part): T, F, and H in the History file list, and Ctrl+Shift+H (spec FR-031 to FR-033, plan.md D9).

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import { latinKeyCode } from "./key-codes";

printOrigin("../../src/frontend/keyboard/shortcuts.ts", import.meta.dir);
const { KEYS, scopedAction, createShortcutHandler } = await import("../../src/frontend/keyboard/shortcuts");
type Scope = Parameters<typeof scopedAction>[1];
type Context = Parameters<ReturnType<typeof createShortcutHandler>>[1];

const key = (k: string, mods: { ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; metaKey?: boolean; isComposing?: boolean; keyCode?: number } = {}) => ({
  key: k,
  keyCode: latinKeyCode(k),
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  isComposing: false,
  ...mods,
});
const SCOPES: Scope[] = ["localBranchRow", "remoteBranchRow", "historyRow", "diff", "fileList", "message", "panel", "settingsView", "changesList", "submoduleRow", "ignoreEditor", "stagedList", "commitFileList"];
const LIST: Scope = "commitFileList";
const actsIn = (event: ReturnType<typeof key>, action: string) => SCOPES.filter((scope) => scopedAction(event, scope) === action);

describe("T, F, and H (spec FR-031, FR-032)", () => {
  test("T, F, and H give their actions only in commitFileList, with their aria-keyshortcuts", () => {
    for (const [k, action] of [
      ["t", "showInTree"],
      ["f", "filterFiles"],
      ["h", "fileHistory"],
    ] as const) {
      expect(scopedAction(key(k), LIST)).toBe(action);
      expect(actsIn(key(k), action)).toEqual([LIST]);
      expect(KEYS[action]).toEqual({ aria: k.toUpperCase(), text: k.toUpperCase(), scopes: [LIST] });
    }
  });

  test("a composing event, Ctrl, Shift, and Alt give no tool action", () => {
    for (const k of ["t", "f", "h"]) {
      expect(scopedAction(key(k, { isComposing: true }), LIST)).toBeNull();
      expect(scopedAction(key(k, { ctrlKey: true }), LIST)).toBeNull();
      expect(scopedAction(key(k, { shiftKey: true }), LIST)).toBeNull();
      expect(scopedAction(key(k, { altKey: true }), LIST)).toBeNull();
    }
  });

  test("no scope holds two actions for one key", () => {
    const seen = new Map<string, string>();
    for (const [action, k] of Object.entries(KEYS))
      for (const scope of k.scopes) {
        const id = `${scope} ${k.aria}`;
        expect([id, seen.get(id)]).toEqual([id, undefined]);
        seen.set(id, action);
      }
  });
});

// The page handler reads `composedPath()[0]` as the target.
const keyEvent = (target: object, mods: { isComposing?: boolean; ctrlKey?: boolean; shiftKey?: boolean } = {}, k = "H") => {
  let prevented = false;
  const event = {
    type: "keydown",
    key: k,
    code: `Key${k}`,
    keyCode: latinKeyCode(k),
    ctrlKey: mods.ctrlKey ?? true,
    shiftKey: mods.shiftKey ?? true,
    altKey: false,
    metaKey: false,
    repeat: false,
    isComposing: mods.isComposing ?? false,
    composedPath: () => [target],
    getModifierState: () => false,
    preventDefault: () => void (prevented = true),
  };
  return { event, prevented: () => prevented };
};
const CONTEXT: Context = { messageField: null, comparisonPane: null, modalOpen: false, menuOpen: false, commitEnabled: false, historyFocused: true };
const LIST_ROW = { tagName: "DIV" };
const FILTER_FIELD = { tagName: "INPUT", type: "text" };

describe("Ctrl+Shift+H (spec FR-033)", () => {
  test("clears the path filter in the History view, also from the message filter field, and claims the key", () => {
    for (const target of [LIST_ROW, FILTER_FIELD]) {
      const { event, prevented } = keyEvent(target);
      expect(createShortcutHandler()(event as never, CONTEXT)).toEqual({ type: "clearPaths" });
      expect(prevented()).toBe(true);
    }
  });

  test("does nothing outside the History view, with a modal, or while an IME composition runs in the filter field", () => {
    expect(createShortcutHandler()(keyEvent(FILTER_FIELD).event as never, { ...CONTEXT, historyFocused: false })).toBeNull();
    expect(createShortcutHandler()(keyEvent(LIST_ROW).event as never, { ...CONTEXT, modalOpen: true })).toBeNull();
    expect(createShortcutHandler()(keyEvent(FILTER_FIELD, { isComposing: true }).event as never, CONTEXT)).toBeNull();
    // The same event without the composition acts, so the guard decides the null above.
    expect(createShortcutHandler()(keyEvent(FILTER_FIELD, { isComposing: false }).event as never, CONTEXT)).toEqual({ type: "clearPaths" });
  });

  test("Ctrl+H, Shift+H, and Ctrl+Shift+B keep their meaning; Ctrl+F still focuses the filter", () => {
    expect(createShortcutHandler()(keyEvent(LIST_ROW, { shiftKey: false }).event as never, CONTEXT)).toBeNull();
    expect(createShortcutHandler()(keyEvent(LIST_ROW, { ctrlKey: false }).event as never, CONTEXT)).toBeNull();
    expect(createShortcutHandler()(keyEvent(LIST_ROW, {}, "B").event as never, CONTEXT)).toEqual({ type: "toggleScope" });
    expect(createShortcutHandler()(keyEvent(LIST_ROW, { shiftKey: false }, "F").event as never, CONTEXT)).toEqual({ type: "focusFilter" });
  });
});
