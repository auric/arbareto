// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 026 T026: the keys and the menu items (plan.md D7, D7a; spec FR-001, FR-002, FR-018).

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, createElement, Fragment, type ReactNode } from "react";
import { SearchFilesResult } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";
import { B, groups, historyList, menuWorld, rightClick, option, selectRow, short } from "./commit-menu-fake";
import { stubLayout } from "./history-fake";
import { latinKeyCode } from "./key-codes";
import { answer, click, menuItem as commitMenuItem, mountWorkbench, press, settle, succeeded, text, unmountAll } from "./sync-fake";
import { createShortcutHandler, findInFilesTarget, KEYS, scopedAction, type KeyScope, type ShortcutContext } from "../../src/frontend/keyboard/shortcuts";

printOrigin("../../src/frontend/keyboard/shortcuts.ts", import.meta.dir);
printOrigin("../../src/frontend/history/SearchView.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/CommitActions.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children) }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => createElement("pre", null, patch) }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(() => unmountAll());

// ---- Page handler and scoped keys ----

type Init = { key: string; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; metaKey?: boolean; isComposing?: boolean; repeat?: boolean };
const context: ShortcutContext = { messageField: null, comparisonPane: null, modalOpen: false, menuOpen: false, commitEnabled: false };
const row = { tagName: "DIV" };
const body = { tagName: "BODY" };
const input = { tagName: "INPUT", type: "text" };
const textarea = { tagName: "TEXTAREA" };
const base = (init: Init) => ({ ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, isComposing: false, repeat: false, keyCode: latinKeyCode(init.key), ...init });
function pageAction(init: Init, path: object[]) {
  const e = { type: "keydown", code: "", getModifierState: () => false, preventDefault: () => {}, composedPath: () => path, ...base(init) };
  return createShortcutHandler()(e as never, context);
}
const CTRL_SHIFT_F = { key: "F", ctrlKey: true, shiftKey: true };
const SCOPES: KeyScope[] = ["localBranchRow", "remoteBranchRow", "historyRow", "diff", "fileList", "message", "panel", "settingsView", "changesList", "submoduleRow", "ignoreEditor", "stagedList", "commitFileList", "historyView", "commitDetails", "fileSearchResults"];

describe("026 page keys (plan.md D7a)", () => {
  test("Ctrl+Shift+F acts on a non-editable focus, also with a Cyrillic key value", () => {
    expect(pageAction(CTRL_SHIFT_F, [row, body])).toEqual({ type: "findInFiles" });
    expect(pageAction({ ...CTRL_SHIFT_F, key: "f" }, [row, body])).toEqual({ type: "findInFiles" });
    const e = { type: "keydown", code: "KeyA", getModifierState: () => false, preventDefault: () => {}, composedPath: () => [row, body], ...base(CTRL_SHIFT_F), key: "А" };
    expect(createShortcutHandler()({ ...e, keyCode: 70 } as never, context)).toEqual({ type: "findInFiles" });
  });

  test("Ctrl+Shift+F does nothing in an editable field, during a composition, or on a repeat", () => {
    for (const field of [input, textarea]) expect(pageAction(CTRL_SHIFT_F, [field, body])).toBeNull();
    expect(pageAction({ ...CTRL_SHIFT_F, isComposing: true }, [row, body])).toBeNull();
    expect(pageAction({ ...CTRL_SHIFT_F, repeat: true }, [row, body])).toBeNull();
  });

  test("Ctrl+F, F3, and Shift+F3 keep their actions, also in the text field", () => {
    expect(pageAction({ key: "F", ctrlKey: true }, [input, body])).toEqual({ type: "focusFilter" });
    expect(pageAction({ key: "F3" }, [input, body])).toEqual({ type: "match", direction: "next" });
    expect(pageAction({ key: "F3", shiftKey: true }, [input, body])).toEqual({ type: "match", direction: "previous" });
  });

  test("the focus scopes: the History list, the History file list, the File tree with its content, and the History diff body open the view; the results list moves to the text field", () => {
    const at = (selector: string | null) => ({ closest: (s: string) => (selector !== null && s.split(", ").includes(selector) ? {} : null) });
    expect(findInFilesTarget(at("[data-history-list]"))).toBe("open");
    expect(findInFilesTarget(at('[data-slot="changed-files"] [role="treeitem"]'))).toBe("open");
    expect(findInFilesTarget(at('[data-slot="file-tree"] [role="treeitem"]'))).toBe("open");
    expect(findInFilesTarget(at('[data-slot="tree-content"]'))).toBe("open");
    expect(findInFilesTarget(at('[data-slot="history-diff"] [data-slot="diff-body"]'))).toBe("open");
    expect(findInFilesTarget(at('[data-slot="file-search-results"]'))).toBe("field");
    expect(findInFilesTarget(at(null))).toBeNull();
    expect(findInFilesTarget(null)).toBeNull();
  });

  test("B and D act in the results list, without a modifier or a composition; B keeps the 013 Blame in the History file list", () => {
    expect(KEYS.blameMatch).toEqual({ aria: "B", text: "B", scopes: ["fileSearchResults"] });
    expect(KEYS.showMatchDiff).toEqual({ aria: "D", text: "D", scopes: ["fileSearchResults"] });
    for (const scope of SCOPES) {
      expect([scope, scopedAction(base({ key: "b" }), scope)]).toEqual([scope, scope === "fileSearchResults" ? "blameMatch" : scope === "commitFileList" ? "blame" : null]);
      expect([scope, scopedAction(base({ key: "d" }), scope)]).toEqual([scope, scope === "fileSearchResults" ? "showMatchDiff" : null]);
    }
    for (const modifier of ["ctrlKey", "altKey", "metaKey", "shiftKey"] as const) expect(scopedAction(base({ key: "b", [modifier]: true }), "fileSearchResults")).toBeNull();
    expect(scopedAction(base({ key: "d", isComposing: true }), "fileSearchResults")).toBeNull();
  });
});

// ---- The Workbench ----

const PROBE = succeeded({ installationId: fixtureId(0x77), fixed: "pass", regex: "pass" });
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const field = () => document.querySelector<HTMLInputElement>('[data-slot="search-view"] input[aria-label="Text to find"]')!;
const view = () => document.querySelector<HTMLElement>('[data-slot="search-view"]');
const results = () => document.querySelector<HTMLElement>('[data-slot="file-search-results"]')!;
const selectedMatch = () => results().querySelector('[role="treeitem"][aria-selected="true"]')?.getAttribute("aria-label") ?? null;

async function openOnB() {
  const double = await mountWorkbench(workbench, menuWorld());
  await selectRow(B);
  await press(historyList(), "F", CTRL_SHIFT_F);
  return double;
}
async function searchOnB() {
  const double = await openOnB();
  await answer(double.pending("searchFiles"), PROBE);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(field(), "login(");
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press(field(), "Enter");
  const call = double.pending("searchFiles")!;
  const scope = (call.args[1] as { scope: object }).scope;
  const groups = [
    { pathBytes: b64("a.ts"), pathText: "a.ts", matches: [{ line: 1, column: 1, lineBytes: b64("login(a)"), shortened: false }, { line: 2, column: 3, lineBytes: b64("  login(b)"), shortened: false }] },
    { pathBytes: b64("b.ts"), pathText: "b.ts", matches: [{ line: 7, column: 1, lineBytes: b64("login(c)"), shortened: false }] },
  ];
  const result = { searchId: fixtureId(0x5001), scope, groups, matchCount: 3, fileCount: 2, state: { kind: "complete" }, stderrText: null };
  SearchFilesResult.parse(result);
  await answer(call, succeeded(result));
  return double;
}

describe("026 Workbench keys (spec FR-001, FR-018)", () => {
  test("Ctrl+Shift+F on the History list opens the view for the selected commit and focuses the text field", async () => {
    const double = await openOnB();
    expect(double.pending("searchFiles")?.args[1]).toEqual({ probeOnly: true });
    expect(text(view()!.querySelector("h2")!)).toBe(`Find in files: ${short(B)}`);
    expect(historyList().closest<HTMLElement>("[hidden]")).not.toBeNull();
    expect(document.activeElement).toBe(field());
  });

  test("Ctrl+Shift+F in the History filter field opens nothing", async () => {
    await mountWorkbench(workbench, menuWorld());
    const filter = document.querySelector<HTMLInputElement>('input[aria-label="Filter commit messages"]')!;
    await act(async () => filter.focus());
    await press(filter, "F", CTRL_SHIFT_F);
    expect(view()).toBeNull();
  });

  test("Ctrl+Shift+F during a composition opens nothing", async () => {
    await mountWorkbench(workbench, menuWorld());
    await selectRow(B);
    await press(historyList(), "F", { ...CTRL_SHIFT_F, isComposing: true });
    expect(view()).toBeNull();
  });

  test("Escape outside the text field returns to the History list with the row selected", async () => {
    await openOnB();
    const back = view()!.querySelector<HTMLElement>('button[aria-label="Back to History"]')!;
    await act(async () => back.focus());
    await press(back, "Escape");
    expect(view()).toBeNull();
    expect(document.activeElement).toBe(historyList());
    expect(option(B).getAttribute("aria-selected")).toBe("true");
  });

  test("F3 and Shift+F3 move between match rows, also from the text field", async () => {
    await searchOnB();
    expect(document.activeElement).toBe(field());
    await press(field(), "F3");
    expect(selectedMatch()).toBe("1:1 login(a)");
    await press(field(), "F3");
    expect(selectedMatch()).toBe("2:3   login(b)");
    await press(field(), "F3");
    expect(selectedMatch()).toBe("7:1 login(c)");
    await press(field(), "F3", { shiftKey: true });
    expect(selectedMatch()).toBe("2:3   login(b)");
  });

  test("Ctrl+F focuses the text field, and Ctrl+Shift+F in the results list moves the focus to it", async () => {
    await searchOnB();
    const first = results().querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')!;
    await act(async () => first.focus());
    await press(first, "F", { ctrlKey: true });
    expect(document.activeElement).toBe(field());
    await act(async () => first.focus());
    await press(first, "F", CTRL_SHIFT_F);
    expect(document.activeElement).toBe(field());
  });
});

describe("026 B and D in the results list (plan.md D7a)", () => {
  test("B and D on a match row name the match; on a group row and in the text field they do nothing", async () => {
    const { createRoot } = await import("react-dom/client");
    const { SearchView } = await import("../../src/frontend/history/SearchView");
    const { createFileSearch } = await import("../../src/frontend/state/file-search");
    const pending: ((response: unknown) => void)[] = [];
    const bridge = { searchFiles: () => new Promise((resolve) => pending.push(resolve)), readWorkingFile: () => new Promise(() => {}), cancel: () => Promise.resolve({}) };
    const search = createFileSearch(bridge as never, () => ({ repositoryId: fixtureId(1), repositoryGeneration: 1 }));
    const scope = { kind: "commit", viewId: fixtureId(0x1001), oid: B } as const;
    search.open(scope);
    await act(async () => pending.shift()!(PROBE));
    search.setText("login(");
    void search.search();
    const result = { searchId: fixtureId(0x5002), scope, groups: [{ pathBytes: b64("a.ts"), pathText: "a.ts", matches: [{ line: 4, column: 2, lineBytes: b64("login(a)"), shortened: false }] }], matchCount: 1, fileCount: 1, state: { kind: "complete" }, stderrText: null };
    SearchFilesResult.parse(result);
    await act(async () => pending.shift()!(succeeded(result)));
    const opened: unknown[] = [];
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(async () => root.render(createElement(SearchView, { search, current: scope, onBack: () => {}, onOpen: (action, match) => void opened.push([action, match]) })));
    const keyOn = (element: Element, key: string) => act(async () => void element.dispatchEvent(new KeyboardEvent("keydown", { key, keyCode: latinKeyCode(key), bubbles: true, cancelable: true })));
    const [group, match] = [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')];
    await keyOn(group!, "b");
    await keyOn(group!, "d");
    await keyOn(host.querySelector('input[aria-label="Text to find"]')!, "b");
    expect(opened).toEqual([]);
    await keyOn(group!, "ArrowDown");
    expect(document.activeElement).toBe(match!);
    await keyOn(match!, "b");
    await keyOn(match!, "d");
    expect(opened).toEqual([
      ["blameMatch", { group: 0, match: 0 }],
      ["showMatchDiff", { group: 0, match: 0 }],
    ]);
    await act(async () => root.unmount());
    host.remove();
  });
});

describe("026 menu items (spec FR-002, plan.md D7a)", () => {
  test("the commit row menu shows Find in files… in its own group just before Copy commit ID, with its key", async () => {
    await mountWorkbench(workbench, menuWorld());
    await rightClick(option(B));
    const g = groups();
    const at = g.findIndex((items) => items.includes("Find in files…"));
    expect(g[at]).toEqual(["Find in files…"]);
    expect(g[at + 1]).toEqual(["Copy commit ID"]);
    expect(commitMenuItem("Find in files…").getAttribute("aria-keyshortcuts")).toBe("Control+Shift+F");
    await click(commitMenuItem("Find in files…"));
    await settle();
    expect(text(view()!.querySelector("h2")!)).toBe(`Find in files: ${short(B)}`);
  });
});
