// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import { latinKeyCode } from "./key-codes";

// tasks.md T050 (feature 013, WP5a). Spec FR-021, FR-050, FR-052, SC-009. Plan D11 "Scopes", "F3 in the page handler", "Conflicts". Control mutation 6.

printOrigin("../../src/frontend/keyboard/shortcuts.ts", import.meta.dir);
const S = await import("../../src/frontend/keyboard/shortcuts");
const { KEYS, scopedAction, createShortcutHandler } = S;
const FILE_TOOL_SCOPE = (S as { FILE_TOOL_SCOPE?: string }).FILE_TOOL_SCOPE;
type Scope = Parameters<typeof scopedAction>[1];
const K = KEYS as Record<string, { aria: string; text: string; scopes: readonly string[] } | undefined>;

type Mods = { ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; metaKey?: boolean; isComposing?: boolean; keyCode?: number };
// A US-layout keydown. `keyCode` is the Windows virtual key that Blink matches for a letter (004 T126).
const key = (k: string, mods: Mods = {}) => ({ key: k, keyCode: latinKeyCode(k), ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, isComposing: false, ...mods });
const SCOPES = ["localBranchRow", "remoteBranchRow", "historyRow", "diff", "fileList", "message", "panel", "settingsView", "changesList", "submoduleRow", "ignoreEditor", "stagedList", "commitFileList"] as Scope[];
const LIST = "commitFileList" as Scope;

// Plan D11 "Scopes": the key, its modifiers, the action, and the scopes where it acts.
const D11: readonly [string, Mods, string, string, readonly string[]][] = [
  ["F3", {}, "difftool", "F3", ["commitFileList", "diff", "changesList", "stagedList"]],
  ["F3", { altKey: true }, "difftoolParentWorking", "Alt+F3", ["commitFileList"]],
  ["F3", { shiftKey: true, altKey: true }, "difftoolCommitWorking", "Shift+Alt+F3", ["commitFileList"]],
  ["F3", { ctrlKey: true }, "openVersion", "Control+F3", ["commitFileList"]],
  ["F3", { ctrlKey: true, shiftKey: true }, "openVersionWith", "Control+Shift+F3", ["commitFileList"]],
  ["F4", {}, "editFile", "F4", ["commitFileList", "changesList", "stagedList"]],
  ["F4", { shiftKey: true }, "openFile", "Shift+F4", ["commitFileList", "changesList", "stagedList"]],
  ["F4", { ctrlKey: true, shiftKey: true }, "openFileWith", "Control+Shift+F4", ["commitFileList", "changesList", "stagedList"]],
  ["s", { ctrlKey: true }, "saveAs", "Control+S", ["commitFileList"]],
  ["F2", {}, "renameFile", "F2", ["commitFileList"]],
  ["b", {}, "blame", "B", ["commitFileList"]],
];
const TEXT: Record<string, string> = { "Control+F3": "Ctrl+F3", "Control+Shift+F3": "Ctrl+Shift+F3", "Control+Shift+F4": "Ctrl+Shift+F4", "Control+S": "Ctrl+S" };

describe("plan D11 scoped keys", () => {
  for (const [k, mods, action, aria, scopes] of D11) {
    test(`${aria} gives ${action} exactly in ${scopes.join(", ")}`, () => {
      expect(new Set(SCOPES.filter((scope) => scopedAction(key(k, mods), scope) === action))).toEqual(new Set(scopes as Scope[]));
    });
  }

  test("each new KEYS entry has its aria (order Control, Shift, Alt) and its text", () => {
    for (const [, , action, aria, scopes] of D11) expect({ action, aria: K[action]?.aria, text: K[action]?.text, scopes: K[action]?.scopes }).toEqual({ action, aria, text: TEXT[aria] ?? aria, scopes });
  });

  test("Shift+F3 does nothing in the four scopes", () => {
    for (const scope of ["commitFileList", "diff", "changesList", "stagedList"] as Scope[]) expect(scopedAction(key("F3", { shiftKey: true }), scope)).toBeNull();
  });

  test("H, F, T, and Ctrl+Shift+F do nothing in the History file list (reserved for 014 and git-grep)", () => {
    for (const event of [key("h"), key("f"), key("t"), key("f", { ctrlKey: true, shiftKey: true })]) expect(scopedAction(event, LIST)).toBeNull();
  });

  test("the keys match the virtual key: a Cyrillic B with VK_B gives blame, and Ctrl+S with VK_S gives saveAs", () => {
    expect(scopedAction(key("и", { keyCode: 66 }), LIST)).toBe("blame" as never);
    expect(scopedAction(key("ы", { ctrlKey: true, keyCode: 83 }), LIST)).toBe("saveAs" as never);
  });

  test("a composing event gives null", () => {
    for (const [k, mods, , , scopes] of D11) for (const scope of scopes) expect(scopedAction(key(k, { ...mods, isComposing: true }), scope as Scope)).toBeNull();
  });

  test("BY_KEY holds one action per scope and key", () => {
    for (const scope of SCOPES) {
      const seen = new Map<string, string>();
      for (const [action, k] of Object.entries(KEYS)) {
        if (!(k.scopes as readonly string[]).includes(scope)) continue;
        expect({ scope, aria: k.aria, other: seen.get(k.aria) }).toEqual({ scope, aria: k.aria, other: undefined });
        seen.set(k.aria, action);
      }
    }
  });

  test("the 004 F2 rename, the 004 and 005 Ctrl+S save, and the 012 keys keep their scopes", () => {
    expect(scopedAction(key("F2"), "localBranchRow")).toBe("rename");
    expect(scopedAction(key("s", { ctrlKey: true }), "settingsView")).toBe("save");
    expect(scopedAction(key("s", { ctrlKey: true }), "ignoreEditor")).toBe("save");
    expect(scopedAction(key("r"), LIST)).toBe("revertCommitChange" as never);
    expect(scopedAction(key("s"), LIST)).toBe("cherryPickChange" as never);
  });
});

describe("F3 in the page handler (plan D11)", () => {
  // `closest` answers only the FILE_TOOL_SCOPE selector. T058 presses the keys on the real rows and bodies.
  const inside = (tagName: string, type?: string) => ({ tagName, type, closest: (selector: string) => (selector === FILE_TOOL_SCOPE ? {} : null) });
  const outside = (tagName: string, type?: string) => ({ tagName, type, closest: () => null });
  const press = (target: object, mods: Mods = {}, repeat = false, handler = createShortcutHandler()) => {
    let prevented = false;
    const event = { ...key("F3", mods), type: "keydown", code: "F3", repeat, getModifierState: () => false, preventDefault: () => void (prevented = true), composedPath: () => [target] };
    return { action: handler(event as never, { messageField: null, comparisonPane: null, modalOpen: false, menuOpen: false, commitEnabled: false }), prevented };
  };

  test("FILE_TOOL_SCOPE names the tree and the diff body of a region with a 013 handler, and the Commit-view lists, not the whole Changed files region", () => {
    expect(FILE_TOOL_SCOPE).toBe('[data-file-tools] [role="tree"], [data-file-tools] [data-slot="diff-body"], [data-file-tree]');
  });

  test("F3 and Shift+F3 inside FILE_TOOL_SCOPE give null and leave the event to the region handler (control mutation 6)", () => {
    expect(press(inside("DIV"))).toEqual({ action: null, prevented: false });
    expect(press(inside("DIV"), { shiftKey: true })).toEqual({ action: null, prevented: false });
  });

  test("F3 keeps the 002 match action in the Filter files input, the History filter, and elsewhere", () => {
    // The Filter files input sits inside the Changed files region, but outside its tree.
    expect(press(outside("INPUT", "text")).action).toEqual({ type: "match", direction: "next" });
    expect(press(outside("BODY")).action).toEqual({ type: "match", direction: "next" });
    expect(press(outside("DIV"), { shiftKey: true }).action).toEqual({ type: "match", direction: "previous" });
  });

  test("in an editable field, also inside FILE_TOOL_SCOPE, F3 keeps the 002 match action", () => {
    expect(press(inside("INPUT", "text")).action).toEqual({ type: "match", direction: "next" });
    expect(press(inside("TEXTAREA")).action).toEqual({ type: "match", direction: "next" });
    expect(press({ ...inside("DIV"), isContentEditable: true }).action).toEqual({ type: "match", direction: "next" });
  });

  test("a composing F3 gives null", () => {
    expect(press(outside("BODY"), { isComposing: true }).action).toBeNull();
  });

  test("a held F3 (one keydown, then repeat keydowns) gives the page at most one action, and none inside the scope", () => {
    const handler = createShortcutHandler();
    const outsideRun = [press(outside("BODY"), {}, false, handler), press(outside("BODY"), {}, true, handler), press(outside("BODY"), {}, true, handler)];
    expect(outsideRun.filter((r) => r.action !== null)).toHaveLength(1);
    const insideRun = [press(inside("DIV"), {}, false, handler), press(inside("DIV"), {}, true, handler)];
    expect(insideRun.filter((r) => r.action !== null)).toHaveLength(0);
  });
});
