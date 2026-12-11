// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import { latinKeyCode } from "./key-codes";

// tasks.md T030 (feature 012, WP5). Spec FR-045, FR-066. Plan D10, D12. Control mutation 16.

printOrigin("../../src/frontend/keyboard/shortcuts.ts", import.meta.dir);
const { KEYS, scopedAction } = await import("../../src/frontend/keyboard/shortcuts");
type Scope = Parameters<typeof scopedAction>[1];
const K = KEYS as Record<string, { aria: string; text: string; scopes: readonly string[] } | undefined>;

// A US-layout keydown. `keyCode` is the Windows virtual key that Blink matches for a letter (004 T126).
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
const SCOPES = ["localBranchRow", "remoteBranchRow", "historyRow", "diff", "fileList", "message", "panel", "settingsView", "changesList", "submoduleRow", "ignoreEditor", "stagedList", "commitFileList"] as Scope[];
const LIST = "commitFileList" as Scope;
const actsIn = (event: ReturnType<typeof key>, action: string) => SCOPES.filter((scope) => scopedAction(event, scope) === action);

describe("plan D10 History file list keys", () => {
  test("R, Shift+R, S, and Shift+S give the four file actions only in commitFileList", () => {
    expect(scopedAction(key("r"), LIST)).toBe("revertCommitChange" as never);
    expect(scopedAction(key("R", { shiftKey: true }), LIST)).toBe("resetToParent" as never);
    expect(scopedAction(key("s"), LIST)).toBe("cherryPickChange" as never);
    expect(scopedAction(key("S", { shiftKey: true }), LIST)).toBe("resetToCommit" as never);
    expect(actsIn(key("r"), "revertCommitChange")).toEqual([LIST]);
    expect(actsIn(key("R", { shiftKey: true }), "resetToParent")).toEqual([LIST]);
    expect(actsIn(key("s"), "cherryPickChange")).toEqual([LIST]);
    expect(actsIn(key("S", { shiftKey: true }), "resetToCommit")).toEqual([LIST]);
  });

  test("the keys match the virtual key on every layout, and Ctrl gives no destructive action", () => {
    expect(scopedAction(key("к", { keyCode: 82 }), LIST)).toBe("revertCommitChange" as never);
    expect(scopedAction(key("ы", { keyCode: 83 }), LIST)).toBe("cherryPickChange" as never);
    expect(scopedAction(key("r", { ctrlKey: true }), LIST)).toBeNull();
    // Feature 013 T060: Ctrl+S is Save as in the History file list (013 plan.md D11).
    expect(scopedAction(key("s", { ctrlKey: true }), LIST)).toBe("saveAs" as never);
  });

  test("R in scope diff keeps revertLines; S in scope diff keeps stageLines", () => {
    expect(scopedAction(key("r"), "diff")).toBe("revertLines");
    expect(scopedAction(key("s"), "diff")).toBe("stageLines");
  });

  test("scope diff holds exactly one S entry (control mutation 16)", () => {
    const s = Object.entries(KEYS).filter(([, k]) => k.aria === "S" && (k.scopes as readonly string[]).includes("diff"));
    expect(s.map(([action]) => action)).toEqual(["stageLines"]);
  });

  test("a composing event gives null", () => {
    for (const k of [key("r"), key("R", { shiftKey: true }), key("s"), key("S", { shiftKey: true })]) expect(scopedAction({ ...k, isComposing: true }, LIST)).toBeNull();
  });

  test("each new KEYS entry has its aria and text", () => {
    const want = { revertCommitChange: ["R", "R"], resetToParent: ["Shift+R", "Shift+R"], cherryPickChange: ["S", "S"], resetToCommit: ["Shift+S", "Shift+S"] };
    for (const [action, [aria, text]] of Object.entries(want)) expect({ action, aria: K[action]?.aria, text: K[action]?.text, scopes: K[action]?.scopes }).toEqual({ action, aria, text, scopes: [LIST] });
  });

  test("no two actions share a key in one scope", () => {
    for (const scope of SCOPES) {
      const seen = new Map<string, string>();
      for (const [action, k] of Object.entries(KEYS)) {
        if (!(k.scopes as readonly string[]).includes(scope)) continue;
        expect({ scope, aria: k.aria, other: seen.get(k.aria) }).toEqual({ scope, aria: k.aria, other: undefined });
        seen.set(k.aria, action);
      }
    }
  });
});
