// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";
import { describedBy, pressKey } from "./commit-fake";
import { stubLayout } from "./history-fake";
import type { Mounted } from "./history-revert-fake";
import { alertDialog, commitView, diffBody, HUNKS, PATCH, PatchDouble, pierre, selectLines, shownDiff } from "./revert-fake";
import { button, buttons, click, expectChromiumFocus, menuItem, succeeded, text, unmountAll, type Call } from "./sync-fake";

// tasks.md T024 (feature 016, WP4). Stories US1, US2, US3. Spec FR-010 to FR-021. Plan D4, D5, D9, D8 control mutation 7. Mockup boards M1 to M4.

printOrigin("../../src/frontend/changes/DiffToolbar.tsx", import.meta.dir);
printOrigin("../../src/frontend/changes/WordRows.tsx", import.meta.dir);
printOrigin("../../src/frontend/changes/ComparisonView.tsx", import.meta.dir);
printOrigin("../../src/frontend/changes/HunkControls.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/CommitChanges.tsx", import.meta.dir);
printOrigin("../../src/frontend/state/requests.ts", import.meta.dir);
printOrigin("../../src/frontend/state/history-view.ts", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children?: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: PatchDouble }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");
const H = await import("./history-revert-fake");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
const mounts: Mounted[] = [];
afterEach(async () => {
  for (const m of mounts.splice(0)) await m.unmount();
  await unmountAll();
  localStorage.removeItem(KEY);
});

// ---- Plan D9 texts ----

const TOOLBAR_NAME = "Diff view options";
const WS_BUTTON = "Whitespace";
const WS = ["Show all whitespace", "Ignore whitespace at line end", "Ignore whitespace changes", "Ignore all whitespace"];
const CTX_FEWER = "Fewer context lines";
const CTX_MORE = "More context lines";
const CTX_MIN = "0 context lines is the minimum.";
const CTX_MAX = "20,000 context lines is the maximum.";
const ENTIRE = "Show entire file";
const WORDS = "Word diff";
const DEFAULT_VIEW = "Default view";
const DEFAULT_VIEW_ON = "The default view is on.";
const WS_EMPTY = "No changes remain when whitespace is ignored.";
const VIEW_BLOCK = "Hunk and line actions need the default view.";
const ITEMS = [WS_BUTTON, CTX_FEWER, CTX_MORE, ENTIRE, WORDS, DEFAULT_VIEW];
// The rows -b, +B, and +C of the first hunk of PATCH.
const THREE_LINES = { start: 2, side: "deletions", end: 3, endSide: "additions" };

// ---- Helpers ----

const KEY = "arbareto.preferences.v1";
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const toolbar = (scope: ParentNode) => scope.querySelector<HTMLElement>(`[role="toolbar"][aria-label="${TOOLBAR_NAME}"]`);
const items = (tb: HTMLElement) => [...tb.querySelectorAll<HTMLElement>("[data-toolbar-item]")];
const nameOf = (b: HTMLElement) => b.getAttribute("aria-label") ?? text(b);
const item = (tb: HTMLElement, name: string) => items(tb).find((b) => nameOf(b) === name || nameOf(b).startsWith(`${name}: `))!;
const count = (tb: HTMLElement) => text(tb.querySelector('[data-slot="context-count"]')!);
// HunkControls renders its reason line right after the hunk toolbar.
const reasonLine = () => text(commitView().querySelector('[role="toolbar"][aria-label="Hunk controls"]')!.nextElementSibling!);
type Double = { calls: Call[]; pending(operation: string): Call | undefined };
const lastPayload = (double: Double, operation: string) => double.calls.filter((c) => c.operation === operation).at(-1)!.args[1] as Record<string, unknown>;
const viewOf = (payload: unknown) => (payload as { view?: { whitespace: string; context: number; words: boolean } }).view;
// The two word hunks keep the ranges of HUNKS (contract Δ2 `sameRanges`).
const WORD_HUNKS = [
  { oldStart: 1, oldCount: 4, newStart: 1, newCount: 5, rows: [[{ kind: "same", text: "if (n < " }, { kind: "removed", text: "2" }, { kind: "added", text: "3" }, { kind: "same", text: ") return;" }]] },
  { oldStart: 10, oldCount: 2, newStart: 11, newCount: 3, rows: [[{ kind: "added", text: "y" }]] },
];

/** A Commit view comparison that follows the requested view: lines, `words`, or `whitespace-only`. */
function viewAnswer({ whitespaceOnly = false, patchText = PATCH }: { whitespaceOnly?: boolean; patchText?: string } = {}) {
  let n = 0;
  return (args: unknown[]) => {
    const payload = args[1] as { snapshotId: string; entryId: string; view?: { whitespace: string; context: number; words: boolean } };
    const view = payload.view;
    const base = { comparisonId: fixtureId(0x1680 + n++), snapshotId: payload.snapshotId, entryId: payload.entryId, scope: "index-to-worktree", completeness: { state: "complete" }, support: "supported", fileAction: "stage", remedy: null, fileChange: "modified" };
    if (view === undefined) return succeeded({ ...base, patch: b64(patchText), hunks: HUNKS });
    if (whitespaceOnly && view.whitespace !== "all") return succeeded({ ...base, view, whitespaceOnly: true, patch: b64(""), hunks: [] });
    if (view.words) return succeeded({ ...base, view, words: WORD_HUNKS, patch: b64("@@ -1,4 +1,5 @@\n~\n"), hunks: HUNKS });
    return succeeded({ ...base, view, patch: b64(patchText), hunks: HUNKS });
  };
}
async function commitDiff(options: { whitespaceOnly?: boolean } = {}) {
  const shown = await shownDiff(workbench);
  shown.world.answers.readComparison = viewAnswer(options);
  return { ...shown, tb: toolbar(commitView())! };
}
async function chooseWhitespace(tb: HTMLElement, mode: string) {
  await click(item(tb, WS_BUTTON));
  await click(menuItem(mode));
  // Base UI radio items keep the menu open after a choice.
  await pressKey(document.activeElement!, "Escape");
}

// ---- Toolbar (plan D4; mockup board M1) ----

describe("the toolbar of the Commit view diff (FR-010 to FR-016)", () => {
  test("order and names; the count text; the toggles use aria-pressed; Default view is unavailable with DEFAULT_VIEW_ON", async () => {
    const { tb } = await commitDiff();
    expect(tb).not.toBeNull();
    expect(items(tb).map(nameOf)).toEqual(ITEMS);
    expect(count(tb)).toBe("3 context lines");
    expect(item(tb, ENTIRE).getAttribute("aria-pressed")).toBe("false");
    expect(item(tb, WORDS).getAttribute("aria-pressed")).toBe("false");
    expect(item(tb, DEFAULT_VIEW).getAttribute("aria-disabled")).toBe("true");
    expect(describedBy(item(tb, DEFAULT_VIEW))).toBe(DEFAULT_VIEW_ON);
  });

  test("plan D4: the toolbar sits in the diff header; no toolbar row sits between the header and the diff", async () => {
    const { tb } = await commitDiff();
    expect(tb.parentElement!.querySelector("h2")).not.toBeNull();
    expect(commitView().querySelectorAll('[data-slot="diff-toolbar"]')).toHaveLength(1);
  });

  test("plan D4, History: the toolbar sits in the diff header; no toolbar row sits between the header and the diff", async () => {
    const m = await H.mountHistory({});
    mounts.push(m);
    const history = toolbar(H.historyDiff())!;
    const header = history.closest<HTMLElement>('[data-slot="diff-header"]');
    expect(header).not.toBeNull();
    expect(H.historyDiff().querySelectorAll('[data-slot="diff-toolbar"]')).toHaveLength(1);
    expect(header!.nextElementSibling!.matches('[data-slot="diff-toolbar"]')).toBe(false);
  });

  test("one Tab stop with roving focus: Right, Left, Home, and End move it", async () => {
    const { tb } = await commitDiff();
    expect(items(tb).filter((b) => b.tabIndex === 0)).toHaveLength(1);
    await act(async () => items(tb)[0]!.focus());
    await pressKey(items(tb)[0]!, "ArrowRight");
    expect(document.activeElement).toBe(item(tb, CTX_FEWER));
    await pressKey(document.activeElement!, "End");
    expect(document.activeElement).toBe(item(tb, DEFAULT_VIEW));
    await pressKey(document.activeElement!, "ArrowRight");
    expect(document.activeElement).toBe(item(tb, WS_BUTTON));
    await pressKey(document.activeElement!, "ArrowLeft");
    expect(document.activeElement).toBe(item(tb, DEFAULT_VIEW));
    expect(items(tb).filter((b) => b.tabIndex === 0)).toEqual([item(tb, DEFAULT_VIEW)]);
  });

  test("Whitespace holds four radio items; a choice reads again with the mode, and the button names the mode", async () => {
    const { double, tb } = await commitDiff();
    await click(item(tb, WS_BUTTON));
    const radios = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    expect(radios.map((r) => text(r))).toEqual(WS);
    expect(radios.filter((r) => r.getAttribute("aria-checked") === "true").map((r) => text(r))).toEqual([WS[0]]);
    await click(menuItem(WS[2]!));
    expect(viewOf(lastPayload(double, "readComparison"))).toEqual({ whitespace: "change", context: 3, words: false });
    expect(nameOf(item(toolbar(commitView())!, WS_BUTTON))).toBe(`${WS_BUTTON}: ${WS[2]}`);
  });

  test("Fewer at 0 stays focusable with CTX_MIN and sends nothing more", async () => {
    const { double } = await commitDiff();
    for (let i = 0; i < 3; i++) await click(item(toolbar(commitView())!, CTX_FEWER));
    expect(viewOf(lastPayload(double, "readComparison"))).toEqual({ whitespace: "all", context: 0, words: false });
    const fewer = item(toolbar(commitView())!, CTX_FEWER);
    expect(count(toolbar(commitView())!)).toBe("0 context lines");
    expect(fewer.getAttribute("aria-disabled")).toBe("true");
    expect(describedBy(fewer)).toBe(CTX_MIN);
    const reads = double.calls.filter((c) => c.operation === "readComparison").length;
    await click(fewer);
    expect(double.calls.filter((c) => c.operation === "readComparison").length).toBe(reads);
    await act(async () => fewer.focus());
    expect(document.activeElement).toBe(fewer);
    expectChromiumFocus(fewer);
  });

  test("More at 20,000 stays focusable with CTX_MAX", async () => {
    localStorage.setItem(KEY, JSON.stringify({ diffView: { whitespace: "all", context: 20000, entireFile: false, words: false } }));
    const { tb } = await commitDiff();
    expect(count(tb)).toBe("20,000 context lines");
    const more = item(tb, CTX_MORE);
    expect(more.getAttribute("aria-disabled")).toBe("true");
    expect(describedBy(more)).toBe(CTX_MAX);
    await act(async () => more.focus());
    expectChromiumFocus(more);
  });

  test("Show entire file sends context 20,000 and restores the count; Fewer while it is on turns it off and steps the count (mockup answer 2)", async () => {
    const { double } = await commitDiff();
    await click(item(toolbar(commitView())!, ENTIRE));
    expect(viewOf(lastPayload(double, "readComparison"))).toEqual({ whitespace: "all", context: 20000, words: false });
    expect(count(toolbar(commitView())!)).toBe("Entire file");
    expect(item(toolbar(commitView())!, ENTIRE).getAttribute("aria-pressed")).toBe("true");
    await click(item(toolbar(commitView())!, ENTIRE));
    expect(viewOf(lastPayload(double, "readComparison"))).toBeUndefined();
    expect(count(toolbar(commitView())!)).toBe("3 context lines");
    await click(item(toolbar(commitView())!, ENTIRE));
    await click(item(toolbar(commitView())!, CTX_FEWER));
    expect(viewOf(lastPayload(double, "readComparison"))).toEqual({ whitespace: "all", context: 2, words: false });
    expect(item(toolbar(commitView())!, ENTIRE).getAttribute("aria-pressed")).toBe("false");
  });

  test("Default view reads again without a view and stores the defaults; the stored view survives a remount", async () => {
    const { double } = await commitDiff();
    await click(item(toolbar(commitView())!, WORDS));
    expect(JSON.parse(localStorage.getItem(KEY)!).diffView).toEqual({ whitespace: "all", context: 3, entireFile: false, words: true });
    await click(item(toolbar(commitView())!, DEFAULT_VIEW));
    expect(viewOf(lastPayload(double, "readComparison"))).toBeUndefined();
    expect(JSON.parse(localStorage.getItem(KEY)!).diffView).toEqual({ whitespace: "all", context: 3, entireFile: false, words: false });
    await click(item(toolbar(commitView())!, ENTIRE));
    // unmountAll clears localStorage. A restart keeps the stored preferences.
    const stored = localStorage.getItem(KEY)!;
    await unmountAll();
    localStorage.setItem(KEY, stored);
    const again = await commitDiff();
    expect(item(again.tb, ENTIRE).getAttribute("aria-pressed")).toBe("true");
    expect(viewOf(lastPayload(again.double, "readComparison"))).toEqual({ whitespace: "all", context: 20000, words: false });
  });
});

// ---- Content forms (plan D2, D4; mockup boards M3, M4) ----

describe("the word rows and the whitespace-only state (FR-012, FR-015)", () => {
  test("Word diff shows word rows with marks and screen-reader text, and no line numbers", async () => {
    await commitDiff();
    await click(item(toolbar(commitView())!, WORDS));
    expect(commitView().querySelector('[data-slot="patch-double"]')).toBeNull();
    const rows = [...commitView().querySelectorAll<HTMLElement>('[data-slot="word-row"]')];
    expect(rows).toHaveLength(2);
    expect(text(rows[0]!)).toBe("if (n < −removed: 2+added: 3) return;");
    expect(text(rows[0]!.querySelector('[data-segment="removed"] .sr-only')!)).toBe("removed:");
    expect(text(rows[0]!.querySelector('[data-segment="added"] .sr-only')!)).toBe("added:");
    expect(rows[0]!.querySelector('[data-segment="removed"] [aria-hidden="true"]')!.textContent).toBe("−");
    expect(commitView().querySelectorAll('[data-slot="word-hunk"]')).toHaveLength(2);
  });

  test("a whitespace-only change shows WS_EMPTY, and the toolbar stays", async () => {
    await commitDiff({ whitespaceOnly: true });
    await chooseWhitespace(toolbar(commitView())!, WS[3]!);
    expect(text(commitView())).toContain(WS_EMPTY);
    expect(toolbar(commitView())).not.toBeNull();
    expect(commitView().querySelector('[data-slot="patch-double"]')).toBeNull();
  });
});

// ---- The block (plan D5; mockup board M2) ----

describe("the hunk and line block in a non-default view (FR-020, FR-021)", () => {
  test("Commit view: Stage hunk shows VIEW_BLOCK with Default view; no line selection; S, U, and R state the reason and send nothing", async () => {
    const { double } = await commitDiff();
    await chooseWhitespace(toolbar(commitView())!, WS[2]!);
    const hunkToolbar = commitView().querySelector<HTMLElement>('[role="toolbar"][aria-label="Hunk controls"]')!;
    expect(describedBy(button("Stage selected hunk", hunkToolbar))).toBe("Hunk and line actions need the default view");
    expect(buttons(DEFAULT_VIEW, hunkToolbar)).toHaveLength(1);
    expect(reasonLine()).toContain(VIEW_BLOCK);
    const hunkButton = button("Stage hunk", commitView().querySelector<HTMLElement>('[data-hunk="0"]')!);
    expect(describedBy(hunkButton)).toBe(VIEW_BLOCK);
    expect(pierre.onLines).toBeNull();
    await act(async () => diffBody().focus());
    await pressKey(diffBody(), "s");
    expect(reasonLine().startsWith(`Stage hunk is unavailable. ${VIEW_BLOCK}`)).toBe(true);
    await pressKey(diffBody(), "r");
    expect(reasonLine().startsWith(`Revert hunk is unavailable. ${VIEW_BLOCK}`)).toBe(true);
    expect(alertDialog()).toBeNull();
    expect(double.calls.filter((c) => c.operation === "applyHunk" || c.operation === "reviewWorkbench")).toHaveLength(0);
    await click(button(DEFAULT_VIEW, commitView().querySelector<HTMLElement>('[role="toolbar"][aria-label="Hunk controls"]')!));
    expect(viewOf(lastPayload(double, "readComparison"))).toBeUndefined();
    expect(describedBy(button("Stage hunk", commitView().querySelector<HTMLElement>('[data-hunk="0"]')!))).not.toBe(VIEW_BLOCK);
    expect(pierre.onLines).not.toBeNull();
  });

  test("History: the hunk group items show VIEW_BLOCK; S and R state it and open no modal; no line selection", async () => {
    const m = await H.mountHistory({ fileFields: (_, payload) => (payload.view === undefined ? {} : { view: payload.view }) });
    mounts.push(m);
    await chooseWhitespace(toolbar(H.historyDiff())!, WS[1]!);
    await m.serve();
    expect(viewOf(m.sent("readCommitFile").at(-1)!.args[1])).toEqual({ whitespace: "eol", context: 3, words: false });
    const trigger = H.historyDiff().querySelector<HTMLElement>('[data-hunk="0"] button[aria-label="More actions"]')!;
    await H.clickWith(trigger);
    const reasons = H.menuItems().map((i) => i.querySelector('[data-slot="menu-reason"]')?.textContent ?? null);
    expect(reasons).toEqual([VIEW_BLOCK, VIEW_BLOCK]);
    await H.key(H.menu()!, "Escape");
    expect(pierre.onLines).toBeNull();
    await act(async () => H.historyBody().focus());
    await H.key(H.historyBody(), "s");
    expect(H.statusBar()).toContain(`Cherry-pick hunk is unavailable. ${VIEW_BLOCK}`);
    await H.key(H.historyBody(), "r");
    expect(H.statusBar()).toContain(`Revert hunk is unavailable. ${VIEW_BLOCK}`);
    expect(H.alertDialog()).toBeNull();
    expect(m.sent("reviewWorkbench")).toHaveLength(0);
  });

  test("selected lines kept under a same-patch view: R in the Commit view names the 008 line item before VIEW_BLOCK", async () => {
    await commitDiff();
    await selectLines(THREE_LINES);
    await chooseWhitespace(toolbar(commitView())!, WS[2]!);
    await act(async () => diffBody().focus());
    await pressKey(diffBody(), "r");
    expect(reasonLine().startsWith(`Revert 3 lines is unavailable. ${VIEW_BLOCK}`)).toBe(true);
    expect(alertDialog()).toBeNull();
  });

  test("selected lines kept under a same-patch view: S and R in History name the 012 line item before VIEW_BLOCK", async () => {
    const m = await H.mountHistory({ fileFields: (_, payload) => (payload.view === undefined ? {} : { view: payload.view }) });
    mounts.push(m);
    expect(pierre.onLines).not.toBeNull();
    await act(async () => pierre.onLines!(THREE_LINES));
    await chooseWhitespace(toolbar(H.historyDiff())!, WS[1]!);
    await m.serve();
    await act(async () => H.historyBody().focus());
    await H.key(H.historyBody(), "s");
    expect(H.statusBar()).toContain(`Cherry-pick 3 lines is unavailable. ${VIEW_BLOCK}`);
    await H.key(H.historyBody(), "r");
    expect(H.statusBar()).toContain(`Revert 3 lines is unavailable. ${VIEW_BLOCK}`);
    expect(m.sent("reviewWorkbench")).toHaveLength(0);
  });

  test("History: Word diff reads the shown file with the words view and shows word rows", async () => {
    const m = await H.mountHistory({ fileFields: (_, payload) => (viewOf(payload)?.words === true ? { view: payload.view, words: WORD_HUNKS, patch: b64("@@ -1,4 +1,5 @@\n~\n") } : {}) });
    mounts.push(m);
    await click(item(toolbar(H.historyDiff())!, WORDS));
    await m.serve();
    expect(viewOf(m.sent("readCommitFile").at(-1)!.args[1])).toEqual({ whitespace: "all", context: 3, words: true });
    expect(H.historyDiff().querySelectorAll('[data-slot="word-row"]')).toHaveLength(2);
    expect(H.historyDiff().querySelector('[data-slot="patch-double"]')).toBeNull();
  });
});

// ---- Newest read (spec FR-018; plan D8 control mutation 7) ----

describe("the newest read wins (control mutation 7)", () => {
  test("Commit view: two option changes during reads show only the newer result", async () => {
    const { double, world } = await commitDiff();
    world.answers.readComparison = undefined;
    await chooseWhitespace(toolbar(commitView())!, WS[1]!);
    const older = double.pending("readComparison")!;
    await chooseWhitespace(toolbar(commitView())!, WS[2]!);
    const newer = double.pending("readComparison")!;
    expect(newer).not.toBe(older);
    const answerWith = (call: Call, marker: string) => {
      const payload = call.args[1] as { snapshotId: string; entryId: string; view: unknown };
      return succeeded({ comparisonId: fixtureId(0x16f0 + marker.length), snapshotId: payload.snapshotId, entryId: payload.entryId, scope: "index-to-worktree", completeness: { state: "complete" }, support: "supported", fileAction: "stage", remedy: null, fileChange: "modified", view: payload.view, patch: b64(PATCH.replace(" a\n", ` ${marker}\n`)), hunks: HUNKS });
    };
    await act(async () => newer.resolve(answerWith(newer, "NEWER")));
    await act(async () => older.resolve(answerWith(older, "OLD")));
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    const shown = text(commitView().querySelector('[data-slot="patch-double"]')!);
    expect(shown).toContain("NEWER");
    expect(shown).not.toContain(" OLD");
  });

  test("History: the older file read shows nothing after a newer option change", async () => {
    const m = await H.mountHistory({});
    mounts.push(m);
    await click(item(toolbar(H.historyDiff())!, ENTIRE));
    const older = m.pending("readCommitFile")!;
    await click(item(toolbar(H.historyDiff())!, ENTIRE));
    const newer = m.pending("readCommitFile")!;
    expect(newer).not.toBe(older);
    const file = (call: { args: unknown[] }, marker: string) => {
      const payload = call.args[1] as { changesId: string; fileId: number; view?: unknown };
      return succeeded({ changesId: payload.changesId, fileId: payload.fileId, patchId: H.PATCH_ID, facts: {}, binary: false, patch: b64(H.PATCH.replace(" a\n", ` ${marker}\n`)), completeness: { state: "complete" }, ...(payload.view === undefined ? {} : { view: payload.view }) });
    };
    await m.answer(newer, file(newer, "NEWER"));
    await m.answer(older, file(older, "OLD"));
    const shown = text(H.historyDiff().querySelector('[data-slot="patch-double"]')!);
    expect(shown).toContain("NEWER");
    expect(shown).not.toContain(" OLD");
  });
});
