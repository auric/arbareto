// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 026 T031: the targets of a search match through the Workbench (spec FR-020 to FR-025, SC-007; plan.md D5, D7, D7a, D8 board 8).
// The working-file pane, its line mark, and the changed-line notice have their cases in `search-view.test.tsx`.

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import type { ChangeEntry } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { PatchDouble } from "./revert-fake";

printOrigin("../../src/frontend/history/SearchView.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/CommitChanges.tsx", import.meta.dir);
printOrigin("../../src/frontend/state/commit-tree.ts", import.meta.dir);

mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children?: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: PatchDouble }));
registerDom();

const { mountHistory, key, clickWith, marked, row, menu, menuItems, statusBar, settle, succeeded, b64, snapshot, HEAD, PARENT } = await import("./history-revert-fake");
const { fixtureId } = await import("./bridge-contract");
const { ReadBlameResult, ReadTreeFileResult, ReadTreeResult, ReadWorkingFileResult, SearchFilesResult } = await import("../../src/contracts/envelope");
type Mounted = Awaited<ReturnType<typeof mountHistory>>;
type MountOptions = NonNullable<Parameters<typeof mountHistory>[0]>;

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
const mounts: Mounted[] = [];
afterEach(async () => {
  for (const m of mounts.splice(0)) await m.unmount();
});

// ---- Fixtures ----

const NOT_UTF8 = Buffer.from([0x73, 0x72, 0x63, 0x2f, 0xff, 0x2e, 0x74, 0x78, 0x74]).toString("base64");
const ROOT = fixtureId(0x6101);
const SRC = fixtureId(0x6102);
const TREE_ID = fixtureId(0x6103);
/** A group: the path text (null for the non-UTF-8 path), its line, and the line text. */
type G = [path: string | null, line: number, text: string];
const A_MATCH: G = ["src/a.txt", 12, "y"];
const B_MATCH: G = ["src/b.txt", 12, "y"];
const KEEP_MATCH: G = ["src/keep.txt", 2, "keep y"];
const BAD_MATCH: G = [null, 3, "y"];

function result(scope: object, groups: G[]) {
  const g = groups.map(([path, line, t]) => ({ pathBytes: path === null ? NOT_UTF8 : b64(path), pathText: path, matches: [{ line, column: t.indexOf("y") + 1, lineBytes: b64(t), shortened: false }] }));
  return SearchFilesResult.parse({ searchId: fixtureId(0x5101), scope, groups: g, matchCount: g.length, fileCount: g.length, state: { kind: "complete" }, stderrText: null });
}
/** The `readTree` result of `src/<name>` revealed: the root, then `src` with a.txt, b.txt, and keep.txt. */
function revealed(name: string) {
  const names = ["a.txt", "b.txt", "keep.txt"];
  return ReadTreeResult.parse({
    treeId: TREE_ID,
    oid: HEAD,
    folders: [
      { folderId: ROOT, pathBytes: "", entries: [{ record: 0, kind: "folder", nameBytes: b64("src") }], completeness: { state: "complete" } },
      { folderId: SRC, pathBytes: b64("src"), entries: names.map((n, record) => ({ record, kind: "file", nameBytes: b64(n) })), completeness: { state: "complete" } },
    ],
    revealed: { folderId: SRC, record: names.indexOf(name) },
  });
}
const LINES = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
function blamed(path: string) {
  return ReadBlameResult.parse({
    blameId: fixtureId(0x9101),
    commit: HEAD,
    pathBytes: b64(path),
    content: b64(LINES),
    lines: 20,
    ignoreList: "none",
    groups: [{ commit: 0, origStart: 1, finalStart: 1, count: 20, ignored: false, unblamable: false }],
    commits: [{ oid: HEAD, author: b64("Ann Lee"), authorMail: b64("<ann@example.invalid>"), authorTime: 1_700_000_000, authorTz: "+0000", summary: b64("summary"), previous: null, filenameBytes: b64(path), shallow: false }],
  });
}
const unstaged = (path: string): ChangeEntry => ({ entryId: fixtureId(0xa101), category: "unstaged", path, pathBytes: b64(path), xy: ".M" }) as ChangeEntry;
// Contract `ChangesCompleteness`: `shown` equals the number of listed files (three in history-revert-fake FILES).
const LISTING_LIMITED = { state: "limited", code: "OUTPUT_LIMIT", reason: "STATUS_LISTING_RECORDS", shown: 3 };
const STATUS_LIMITED = { completeness: { state: "limited", code: "OUTPUT_LIMIT", reason: "STATUS_LISTING_RECORDS" }, cut: "untracked" } as const;

// ---- Helpers ----

const results = () => document.querySelector<HTMLElement>('[data-slot="file-search-results"]');
const matchRow = (group: number) => results()!.querySelector<HTMLElement>(`[data-match="${group}:0"]`)!;
const tabSelected = (list: string) => document.querySelector(`[role="tablist"][aria-label="${list}"] [role="tab"][aria-selected="true"]`)?.textContent ?? null;
const searchShown = () => {
  const view = document.querySelector<HTMLElement>('[data-slot="search-view"]');
  return view !== null && view.closest("[hidden]") === null;
};

/** Opens the search view on the History list, answers the probe, and shows the result of `groups` in the commit HEAD or the working tree. */
async function searched(groups: G[], scope: "commit" | "working" = "commit", options: MountOptions = {}) {
  const m = await mountHistory(options);
  mounts.push(m);
  const list = document.querySelector<HTMLElement>("[data-history-list]")!;
  await act(async () => list.focus());
  await key(list, "F", { ctrlKey: true, shiftKey: true });
  await m.answer(m.pending("searchFiles"), succeeded({ installationId: fixtureId(0x77), fixed: "pass", regex: "pass" }));
  if (scope === "working") {
    const select = document.querySelector<HTMLSelectElement>('[data-slot="search-view"] select')!;
    await act(async () => {
      select.value = "workingTree";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }
  const field = document.querySelector<HTMLInputElement>('[data-slot="search-view"] input[aria-label="Text to find"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "y");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await key(field, "Enter");
  const sent = m.pending("searchFiles")!;
  const payload = sent.args[1] as { scope: object };
  await m.answer(sent, succeeded(result(payload.scope, groups)));
  return m;
}
/** Moves the focus to the group heading, then selects its match with Down. */
async function select(group: number) {
  const heading = results()!.querySelector<HTMLElement>(`[role="treeitem"][aria-level="1"][tabindex="0"]`)!;
  await act(async () => heading.focus());
  for (let i = 0; i <= group * 2; i++) await key(document.activeElement!, "ArrowDown");
  expect(document.activeElement).toBe(matchRow(group));
}
/**
 * Feature 019 filter mode through the History filter field. The filter list holds only PARENT, so HEAD is not in the shown list.
 * It answers the History reads until none is pending. Other reads stay pending.
 */
async function filterOutHead(m: Mounted) {
  const field = document.querySelector<HTMLInputElement>('section[aria-label="History"] input[aria-label="Filter commit messages"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Commit 1");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await key(field, "Enter");
  await serveFiltered(m);
}
async function serveFiltered(m: Mounted) {
  const person = { name: "A", email: "a@example.invalid" };
  for (let round = 0; round < 40; round++) {
    const search = m.pending("searchHistory");
    if (search !== undefined) {
      (search.args[2] as ((event: unknown) => void) | undefined)?.({ requestId: "r", operationId: fixtureId(0x7f01), state: "accepted", counters: {} });
      await m.answer(search, succeeded({ matches: 1, shallow: false }));
      continue;
    }
    const read = m.pending("readHistoryRows");
    if (read === undefined) return;
    const p = read.args[1] as { mode: "full" | "filter"; at: { row?: number; oid?: string; end?: true; match?: "next" | "previous"; from?: number }; count: number; text: string };
    const list = p.mode === "filter" ? [PARENT] : [HEAD, PARENT];
    const at = p.at;
    // The only match is PARENT, row 1 of the full list.
    const first = at.row ?? (at.oid !== undefined ? list.indexOf(at.oid) : at.end ? list.length - 1 : at.match === "next" ? (at.from! <= 1 ? 1 : -1) : at.from! >= 1 ? 1 : -1);
    const row = (i: number) => ({
      index: i,
      oid: list[i]!,
      parents: list[i] === HEAD ? [PARENT] : [],
      cell: { node: 0, color: 0, merge: false, limited: false, segments: [], marks: list[i] === HEAD ? [] : ["root"] },
      labels: [],
      checkout: list[i] === HEAD,
      ...(p.text === "none" ? {} : { subject: `Commit ${i}`, author: person, date: 1_700_000_000, encoding: null, invalidUtf8: false }),
      ...(p.text === "details" ? { body: "", bodyCut: false, committer: person, committerDate: 1_700_000_000, children: [] } : {}),
    });
    const rows = first < 0 || first >= list.length ? [] : Array.from({ length: Math.min(p.count, list.length - first) }, (_, k) => row(first + k));
    const counts = { rowCount: list.length, lanes: 1, complete: true, bytes: 1024 };
    await m.answer(read, succeeded(rows.length === 0 ? { target: "none", ...counts } : { target: "found", rows, cut: false, ...counts }));
  }
  throw new Error("the History reads did not settle");
}
async function rowMenu(group: number) {
  await act(async () => void matchRow(group).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  await settle();
  return menuItems().map((i) => [i.querySelector('[data-slot="menu-label"]')?.textContent ?? "", i.getAttribute("aria-disabled") === "true", i.textContent ?? ""] as const);
}

// ---- Commit matches ----

describe("026 commit match targets (spec FR-020 to FR-022, FR-024; plan.md D5)", () => {
  test("selecting a match reveals the file in the File tree and marks the match line; the focus stays in the results", async () => {
    const m = await searched([A_MATCH]);
    await select(0);
    expect(m.pending("readTree")?.args[1]).toEqual({ viewId: expect.any(String), oid: HEAD, reveal: "src/a.txt" });
    await m.answer(m.pending("readTree"), succeeded(revealed("a.txt")));
    await m.answer(m.pending("readTreeFile"), succeeded(ReadTreeFileResult.parse({ commit: HEAD, pathBytes: b64("src/a.txt"), kind: "file", content: b64(LINES), lines: 20 })));
    expect(tabSelected("Files of the commit")).toBe("File tree");
    const marked = [...document.querySelectorAll<HTMLElement>('[data-slot="tree-content"] [data-marked]')].map((e) => e.dataset.line);
    expect(marked).toEqual(["12"]);
    expect(document.activeElement).toBe(matchRow(0));
  });

  test("the marked line of the File tree content has the screen-reader name Match line", async () => {
    const m = await searched([A_MATCH]);
    await select(0);
    await m.answer(m.pending("readTree"), succeeded(revealed("a.txt")));
    await m.answer(m.pending("readTreeFile"), succeeded(ReadTreeFileResult.parse({ commit: HEAD, pathBytes: b64("src/a.txt"), kind: "file", content: b64(LINES), lines: 20 })));
    const current = [...document.querySelectorAll<HTMLElement>('[data-slot="tree-content"] [aria-current="true"]')];
    expect(current.map((e) => e.dataset.line)).toEqual(["12"]);
    expect(current[0]!.hasAttribute("data-marked")).toBe(true);
    expect(current[0]!.querySelector(".sr-only")?.textContent).toBe("Match line");
  });

  test("a commit outside the shown History list shows the 019 notice in the search view; Clear filter shows the commit", async () => {
    const m = await searched([A_MATCH]);
    await filterOutHead(m);
    const selectedRow = () => document.querySelector<HTMLElement>('section[aria-label="History"] [role="option"][aria-selected="true"]')?.dataset.rowId;
    expect(selectedRow()).toBe(PARENT);
    await select(0);
    await serveFiltered(m);
    expect(m.sent("readTree")).toEqual([]);
    const notice = document.querySelector<HTMLElement>('[data-slot="search-view"] [data-slot="nav-notice"]');
    expect(notice?.closest("[hidden]")).toBeNull();
    expect(notice?.textContent).toContain(`Commit ${HEAD.slice(0, 12)} is not in the shown history.`);
    // The status is the one accessible copy of the text, so browse mode reads it once.
    const shown = `Commit ${HEAD.slice(0, 12)} is not in the shown history.`;
    expect([...notice!.querySelectorAll("span")].filter((s) => s.textContent?.includes(shown)).map((s) => s.getAttribute("aria-hidden"))).toEqual(["true"]);
    expect([...document.querySelectorAll('[data-slot="search-view"] [role="status"]')].filter((s) => s.textContent?.includes(shown))).toHaveLength(1);
    const clear = [...notice!.querySelectorAll("button")].filter((b) => b.textContent === "Clear filter");
    expect(clear).toHaveLength(1);
    // D and B on the same match show the same notice and open nothing.
    await key(matchRow(0), "d");
    await serveFiltered(m);
    await key(matchRow(0), "b");
    await serveFiltered(m);
    expect(m.sent("readTree")).toEqual([]);
    expect(m.sent("readBlame")).toEqual([]);
    expect(document.querySelector('[data-slot="search-view"] [data-slot="nav-notice"]')).not.toBeNull();
    await clickWith(document.querySelector<HTMLElement>('[data-slot="search-view"] [data-slot="nav-notice"] button')!);
    await m.serve();
    expect(selectedRow()).toBe(HEAD);
    expect(document.querySelector('[data-slot="nav-notice"]')).toBeNull();
  });

  test("D on a file that a limited listing does not hold states the limit, and the row menu shows it", async () => {
    const m = await searched([KEEP_MATCH], "commit", { changesCompleteness: LISTING_LIMITED });
    await select(0);
    await key(matchRow(0), "d");
    await m.serve();
    expect(statusBar()).toContain("This commit lists too many files. Arbareto cannot open this match.");
    const items = await rowMenu(0);
    expect(items[0]![1]).toBe(true);
    expect(items[0]![2]).toContain("This commit lists too many files. Arbareto cannot open this match.");
  });

  test("B opens Blame of the revealed file at the match line; Escape returns to the search view with the match selected and focused", async () => {
    const m = await searched([A_MATCH]);
    await select(0);
    await m.answer(m.pending("readTree"), succeeded(revealed("a.txt")));
    await key(matchRow(0), "b");
    const call = m.pending("readBlame")!;
    expect((call.args[1] as { source: object }).source).toEqual({ treeId: TREE_ID, folderId: SRC, record: 0 });
    await m.answer(call, succeeded(blamed("src/a.txt")));
    const line = document.querySelector<HTMLElement>('[data-slot="blame-view"] [role="option"][aria-selected="true"]');
    expect(line?.dataset.line).toBe("12");
    await key(document.activeElement!, "Escape");
    expect(document.querySelector('[data-slot="blame-view"]')).toBeNull();
    expect(searchShown()).toBe(true);
    expect(matchRow(0).getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(matchRow(0));
  });

  test("D selects the changed file in Changed files and scrolls the diff to the hunk that holds the new-side line", async () => {
    const m = await searched([B_MATCH]);
    await select(0);
    await key(matchRow(0), "d");
    await m.serve();
    expect(tabSelected("Files of the commit")).toStartWith("Changed files");
    const selected = document.querySelector('[data-slot="changed-files"] [role="treeitem"][aria-selected="true"]');
    expect(selected?.getAttribute("aria-label")?.split(", ")[0]).toBe("b.txt");
    // history-revert-fake PATCH: hunk 0 holds new lines 1 to 5, hunk 1 holds new lines 11 to 13.
    expect(document.querySelector<HTMLElement>('[data-slot="patch-double"]')?.dataset.anchor).toBe("11");
    expect(document.activeElement).toBe(matchRow(0));
  });

  // Control: restore the early return for each match in `select`, and this case turns red.
  test("D, then Enter or a click on the same match: the File tree comes back at the match", async () => {
    const m = await searched([B_MATCH]);
    await select(0);
    await m.answer(m.pending("readTree"), succeeded(revealed("b.txt")));
    for (const again of [() => key(matchRow(0), "Enter"), () => clickWith(matchRow(0))]) {
      await key(matchRow(0), "d");
      await m.serve();
      expect(tabSelected("Files of the commit")).toStartWith("Changed files");
      const sent = m.sent("readTree").length;
      await again();
      expect(tabSelected("Files of the commit")).toBe("File tree");
      expect(m.sent("readTree")).toHaveLength(sent + 1);
      await m.answer(m.pending("readTree"), succeeded(revealed("b.txt")));
    }
  });

  // Control: drop the `searchLeft` check of `openMatch`, and this case turns red.
  test("B, then Back to History before the tree arrives: Blame does not open", async () => {
    const m = await searched([A_MATCH]);
    await select(0);
    await key(matchRow(0), "b");
    await key(matchRow(0), "Escape");
    expect(searchShown()).toBe(false);
    await m.answer(m.pending("readTree"), succeeded(revealed("a.txt")));
    await settle();
    expect(m.sent("readBlame")).toEqual([]);
    expect(document.querySelector('[data-slot="blame-view"]')).toBeNull();
  });

  // Control: drop `setComparison(null)` in `detailsOf`, and this case turns red.
  test("a comparison of the same commit closes when a match or D shows the commit", async () => {
    const m = await searched([B_MATCH]);
    const pane = () => document.querySelector('[data-slot="comparison-pane"]');
    async function compare() {
      await act(async () => void document.querySelector<HTMLElement>(`section[aria-label="History"] [role="option"][data-row-id="${HEAD}"]`)!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
      await settle();
      await clickWith(menuItems().find((i) => i.textContent?.includes("Compare with working tree"))!);
      await settle();
      expect(pane()).not.toBeNull();
    }
    await compare();
    await select(0);
    expect(pane()).toBeNull();
    expect(tabSelected("Files of the commit")).toBe("File tree");
    await m.answer(m.pending("readTree"), succeeded(revealed("b.txt")));
    await compare();
    await key(matchRow(0), "d");
    await m.serve();
    expect(pane()).toBeNull();
    expect(marked()).toEqual(["b.txt"]);
  });

  // Control: drop `onUsed` in `CommitChanges`, and this case turns red.
  test("D, then another file, then Blame and Back: the chosen file stays", async () => {
    const m = await searched([B_MATCH]);
    await select(0);
    await key(matchRow(0), "d");
    await m.serve();
    expect(marked()).toEqual(["b.txt"]);
    await clickWith(row("a.txt"));
    await m.serve();
    await key(row("a.txt"), "b");
    await m.answer(m.pending("readBlame"), succeeded(blamed("src/a.txt")));
    expect(document.querySelector('[data-slot="blame-view"]')).not.toBeNull();
    await key(document.activeElement!, "Escape");
    await m.serve();
    expect(document.querySelector('[data-slot="blame-view"]')).toBeNull();
    expect(marked()).toEqual(["a.txt"]);
  });

  // Control: drop the `setDiffTarget` of `onSelectRow`, and this case turns red.
  test("D, then another commit before the listing arrives: the return to the commit shows its first file", async () => {
    const m = await searched([B_MATCH]);
    await select(0);
    const commit = (oid: string) => clickWith(document.querySelector<HTMLElement>(`section[aria-label="History"] [role="option"][data-row-id="${oid}"]`)!);
    await commit(PARENT);
    await serveFiltered(m);
    await key(matchRow(0), "d");
    await serveFiltered(m);
    expect((m.pending("readCommitChanges")!.args[1] as { oid: string }).oid).toBe(HEAD);
    await commit(PARENT);
    await m.serve();
    await commit(HEAD);
    await m.serve();
    expect(marked()).toEqual(["c.txt"]);
  });

  test("D on a file that the commit does not change states the reason, and the row menu shows Show diff unavailable with it", async () => {
    const m = await searched([KEEP_MATCH]);
    await select(0);
    await key(matchRow(0), "d");
    await m.serve();
    expect(statusBar()).toContain("This commit does not change this file.");
    const items = await rowMenu(0);
    expect(items.map(([label]) => label)).toEqual(["Show diff", "Blame", "Copy path", "Copy line"]);
    expect(items[0]![1]).toBe(true);
    expect(items[0]![2]).toContain("This commit does not change this file.");
    expect(items.slice(1).map(([, off]) => off)).toEqual([false, false, false]);
  });
});

// ---- Working-tree matches ----

describe("026 working-tree match targets (spec FR-021, FR-023, FR-024; plan.md D5)", () => {
  test("a selected match reads the working file and sends no tree read", async () => {
    const m = await searched([A_MATCH], "working");
    await select(0);
    expect(m.pending("readWorkingFile")?.args[1]).toMatchObject({ pathBytes: b64("src/a.txt"), line: 12 });
    expect(m.sent("readTree")).toEqual([]);
  });

  test("the marked line of the Working file pane has the screen-reader name Match line", async () => {
    const m = await searched([A_MATCH], "working");
    await select(0);
    await m.answer(m.pending("readWorkingFile"), succeeded(ReadWorkingFileResult.parse({ pathBytes: b64("src/a.txt"), state: "text", content: b64(LINES), lines: 20, lineState: "same" })));
    const current = [...document.querySelectorAll<HTMLElement>('[data-slot="working-file"] [aria-current="true"]')];
    expect(current.map((e) => e.dataset.line)).toEqual(["12"]);
    expect(current[0]!.hasAttribute("data-marked")).toBe(true);
    expect(current[0]!.querySelector(".sr-only")?.textContent).toBe("Match line");
  });

  test("B is unavailable with its reason and sends no blame read", async () => {
    const m = await searched([A_MATCH], "working");
    await select(0);
    await key(matchRow(0), "b");
    expect(statusBar()).toContain("Blame shows committed lines. Search a commit to blame this line.");
    expect(m.sent("readBlame")).toEqual([]);
    const items = await rowMenu(0);
    expect(items[1]![1]).toBe(true);
    expect(items[1]![2]).toContain("Blame shows committed lines. Search a commit to blame this line.");
  });

  test("D opens the Commit view with the changed row selected", async () => {
    await searched([A_MATCH], "working", { workspace: snapshot({ entryCount: 1, entries: [unstaged("src/a.txt")] }) });
    await select(0);
    await key(matchRow(0), "d");
    expect(document.querySelector<HTMLElement>('[data-view="commit"]')?.hidden).toBe(false);
    const row = document.querySelector('[data-view="commit"] [role="treeitem"][aria-selected="true"]');
    expect(row?.getAttribute("aria-label")?.split(", ")[0]).toBe("src/a.txt");
  });

  test("D on a file with no working change states the reason, and the row menu shows it", async () => {
    await searched([KEEP_MATCH], "working", { workspace: snapshot({ entryCount: 1, entries: [unstaged("src/a.txt")] }) });
    await select(0);
    await key(matchRow(0), "d");
    expect(statusBar()).toContain("This file has no working changes.");
    expect(document.querySelector<HTMLElement>('[data-view="commit"]')?.hidden).not.toBe(false);
    const items = await rowMenu(0);
    expect(items[0]![1]).toBe(true);
    expect(items[0]![2]).toContain("This file has no working changes.");
  });

  test("D on a file outside an incomplete status read states it, and the row menu shows it", async () => {
    await searched([KEEP_MATCH], "working", { workspace: snapshot({ entryCount: 1, entries: [unstaged("src/a.txt")], ...STATUS_LIMITED }) });
    await select(0);
    await key(matchRow(0), "d");
    expect(statusBar()).toContain("The list of changed files is not complete. Arbareto cannot show this diff.");
    expect(document.querySelector<HTMLElement>('[data-view="commit"]')?.hidden).not.toBe(false);
    const items = await rowMenu(0);
    expect(items[0]![1]).toBe(true);
    expect(items[0]![2]).toContain("The list of changed files is not complete. Arbareto cannot show this diff.");
  });
});

// ---- Copy and the non-UTF-8 path ----

describe("026 Copy path, Copy line, and a path that is not UTF-8 (spec FR-025; data-model §2)", () => {
  const copied: string[] = [];
  let restore: () => void = () => {};
  beforeAll(() => {
    const clipboard = navigator.clipboard;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: (t: string) => (copied.push(t), Promise.resolve()) } });
    restore = () => Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });
  });
  afterAll(() => restore());

  test("Copy path and Copy line copy the path and the kept line as plain text", async () => {
    await searched([KEEP_MATCH]);
    await select(0);
    copied.length = 0;
    await rowMenu(0);
    await clickWith(menuItems().find((i) => i.textContent?.startsWith("Copy path"))!);
    await rowMenu(0);
    await clickWith(menuItems().find((i) => i.textContent?.startsWith("Copy line"))!);
    expect(copied).toEqual(["src/keep.txt", "keep y"]);
    expect(menu()).toBeNull();
  });

  test("a commit match with a path that is not UTF-8 opens no target", async () => {
    const m = await searched([BAD_MATCH]);
    await select(0);
    expect(m.sent("readTree")).toEqual([]);
    expect(statusBar()).toContain("This path name is not supported.");
    await key(matchRow(0), "b");
    expect(m.sent("readBlame")).toEqual([]);
    const items = await rowMenu(0);
    expect(items.map(([label, off]) => [label, off])).toEqual([
      ["Show diff", true],
      ["Blame", true],
      ["Copy path", true],
      ["Copy line", false],
    ]);
    expect(items[0]![2]).toContain("This path name is not supported.");
  });
});
