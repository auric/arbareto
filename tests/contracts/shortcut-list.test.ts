// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { describe, expect, test } from "bun:test";
import { keyText, LIST_KEYS, PLACES, SHORTCUT_GROUPS, type KeyName } from "../../src/frontend/keyboard/shortcut-list";
import { createShortcutHandler, KEYS, scopedAction, WINDOW_KEYS, type KeyScope, type ScopedAction, type ShortcutEvent, type WindowKey } from "../../src/frontend/keyboard/shortcuts";
import { ACTION_TEXTS, ACTIONS } from "../../src/frontend/rebase/texts";
import { printOrigin } from "../origin";

// UX19: the rows of Help > Keyboard shortcuts against the KEYS table, the WINDOW_KEYS table, and the behavior of the page handler.
printOrigin("../../src/frontend/keyboard/shortcut-list.ts", import.meta.dir);
printOrigin("../../src/frontend/keyboard/shortcuts.ts", import.meta.dir);

const actions = Object.keys(KEYS) as ScopedAction[];
const windowKeys = Object.keys(WINDOW_KEYS) as WindowKey[];
const rows = SHORTCUT_GROUPS.flatMap((group) => group.rows.map((row) => ({ ...row, title: group.title, scopes: [...group.scopes, ...(row.also ?? [])] as KeyScope[] })));

// The group of each key that a list handles itself.
const LISTS: Record<string, readonly string[]> = {
  "References: tags, worktrees, stashes, submodules": ["deleteEntry"],
  "History: commit list": ["extendUp", "extendDown", "keepFocused"],
  "Rebase: commit list": ["rebasePick", "rebaseReword", "rebaseEdit", "rebaseSquash", "rebaseFixup", "rebaseFixupMessage", "rebaseDrop", "rebaseUp", "rebaseDown"],
};

// Every key with a name in the Windows key set that a handler could take, with its virtual key code.
const PLAIN: [key: string, keyCode: number][] = [
  ...Array.from({ length: 26 }, (_, i): [string, number] => [String.fromCharCode(65 + i), 65 + i]),
  ...Array.from({ length: 10 }, (_, i): [string, number] => [String(i), 48 + i]),
  ...Array.from({ length: 24 }, (_, i): [string, number] => [`F${i + 1}`, 112 + i]),
  ...([["Enter", 13], ["Escape", 27], [" ", 32], ["Tab", 9], ["Backspace", 8], ["Delete", 46], ["Insert", 45], ["Home", 36], ["End", 35], ["PageUp", 33], ["PageDown", 34], ["ArrowLeft", 37], ["ArrowUp", 38], ["ArrowRight", 39], ["ArrowDown", 40], ["ContextMenu", 93], [".", 190], [",", 188], ["-", 189], ["=", 187], ["/", 191], [";", 186], ["'", 222], ["[", 219], ["]", 221], ["\\", 220], ["`", 192], ["+", 107], ["*", 106]] as [string, number][]),
];
const CHORDS = PLAIN.flatMap(([key, keyCode]) =>
  Array.from({ length: 16 }, (_, m) => {
    const mods = { ctrlKey: (m & 1) !== 0, shiftKey: (m & 2) !== 0, altKey: (m & 4) !== 0, metaKey: (m & 8) !== 0 };
    const aria = [mods.ctrlKey && "Control", mods.shiftKey && "Shift", mods.altKey && "Alt", mods.metaKey && "Meta", key === " " ? "Space" : key].filter(Boolean).join("+");
    return { aria, event: { type: "keydown", key, code: "", keyCode, ...mods, repeat: false, isComposing: false, getModifierState: () => false, preventDefault: () => {} } };
  }),
);
/** The chords that the page handler takes with the focus on `target`. */
const taken = (target: object) =>
  CHORDS.filter(({ event }) => createShortcutHandler()({ ...event, composedPath: () => [target] } as unknown as ShortcutEvent, { messageField: null, comparisonPane: null, modalOpen: false, menuOpen: false, commitEnabled: false, historyFocused: true }) !== null).map((c) => c.aria);

describe("the page handler and WINDOW_KEYS", () => {
  test("the handler takes exactly the keys of the table", () => {
    // Alt alone acts on its release (shortcuts.test.ts).
    expect(taken({ tagName: "DIV" }).sort()).toEqual(windowKeys.filter((k) => k !== "menuBarAlt").map((k) => WINDOW_KEYS[k].aria as string).sort());
  });

  test("the note of Everywhere names the keys of that group that a text field keeps", () => {
    const field = taken({ tagName: "TEXTAREA" });
    const kept = rows.filter((r) => r.title === "Everywhere").flatMap((r) => r.keys).filter((k) => k !== "menuBarAlt" && !field.includes(WINDOW_KEYS[k as WindowKey].aria));
    expect(kept.sort()).toEqual(["fetch", "openFolder", "openSwitcher", "pull", "push"]);
  });
});

describe("the rows (UX19)", () => {
  test("the selection keys of the commit list show their texts (017 FR-050)", () => {
    expect(["extendUp", "extendDown", "keepFocused"].map((k) => keyText(k as KeyName))).toEqual(["Shift+Up", "Shift+Down", "Esc"]);
  });

  test("every window key has a row", () => {
    expect(windowKeys.filter((k) => !rows.some((r) => r.keys.includes(k)))).toEqual([]);
  });

  test("every KEYS action has a row for each of its scopes", () => {
    const missing = actions.flatMap((action) => KEYS[action].scopes.filter((scope) => !rows.some((r) => r.keys.includes(action) && r.scopes.includes(scope))).map((scope) => `${action} in ${scope}`));
    expect(missing).toEqual([]);
  });

  test("every row names a key that exists and that acts in its group", () => {
    const wrong = rows.flatMap((r) => r.keys.filter((k) => (k in KEYS ? !KEYS[k as ScopedAction].scopes.some((scope) => r.scopes.includes(scope)) : !(k in WINDOW_KEYS) && !(LISTS[r.title] ?? []).includes(k))).map((k) => `${k} in ${r.title}`));
    expect(wrong).toEqual([]);
  });

  test("every row names a key", () => {
    expect(rows.filter((r) => r.keys.length === 0).map((r) => r.text)).toEqual([]);
  });

  // `diff` is the scope of two views. A diff key that acts in one view only stands here with its group.
  const ONE_DIFF: Partial<Record<ScopedAction, string>> = { unstageLines: "Commit: diff" };
  test("every diff key has a row in each diff group where it acts", () => {
    for (const title of ["Commit: diff", "History: diff"]) {
      const listed = rows.filter((r) => r.title === title).flatMap((r) => r.keys);
      const acts = actions.filter((a) => (KEYS[a].scopes as readonly KeyScope[]).includes("diff") && (ONE_DIFF[a] ?? title) === title);
      expect([title, ...listed.toSorted()]).toEqual([title, ...acts.toSorted()]);
    }
  });

  test("each key that a list handles itself has one row, in the group of its list", () => {
    expect(Object.values(LISTS).flat().sort()).toEqual(Object.keys(LIST_KEYS).sort());
    for (const [title, keys] of Object.entries(LISTS)) for (const k of keys) expect(rows.filter((r) => r.keys.includes(k as never)).map((r) => r.title)).toEqual([title]);
  });

  test("the rebase rows show the keys and the labels of the editor, then the two move keys", () => {
    const shown = rows.filter((r) => r.title === "Rebase: commit list").map((r) => [LIST_KEYS[r.keys[0] as keyof typeof LIST_KEYS].text, r.text]);
    expect(shown.slice(0, 7)).toEqual(ACTIONS.map((action) => [ACTION_TEXTS[action].key, ACTION_TEXTS[action].label]));
    expect(shown.slice(7).map(([key]) => key)).toEqual(["Alt+Up", "Alt+Down"]);
  });

  test("the S and R table has text exactly where the key has an action", () => {
    for (const { place, scopes, s, r } of PLACES)
      for (const [keyCode, text] of [[83, s], [82, r]] as const) {
        const listed = ACTIONS.find((action) => ACTION_TEXTS[action].key === String.fromCharCode(keyCode));
        if (place === "Rebase: commit list") {
          expect(text).toBe(ACTION_TEXTS[listed!].label);
          continue;
        }
        const acts = scopes.some((scope) => scopedAction({ key: String.fromCharCode(keyCode), keyCode, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, isComposing: false }, scope) !== null);
        expect([place, keyCode, acts]).toEqual([place, keyCode, text !== null]);
      }
  });
});
