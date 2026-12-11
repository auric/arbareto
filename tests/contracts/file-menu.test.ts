// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";

// tasks.md T052 and T100 (feature 013, WP5a and WP5b). Spec FR-009 to FR-014, FR-017, FR-028, FR-034, FR-045, FR-049, FR-054, FR-062. Plan D3, D6, D7, D10, D11, D12.

printOrigin("../../src/frontend/history/file-menu.ts", import.meta.dir);
const M = await import("../../src/frontend/history/file-menu");
const { historyFileMenu, stashFileMenu, commitViewTools } = M;
type Input = Parameters<typeof historyFileMenu>[0];
type Entry = Extract<Input["row"], { kind: "file" }>["entry"];
type Item = ReturnType<typeof historyFileMenu>[number][number];

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
let next = 0;
const file = (path: string, fields: Partial<Entry> = {}): Entry => ({ fileId: next++, status: "modified", pathBytes: b64(path), kind: "file", ...fields }) as Entry;
const input = (entry: Entry | null, fields: Partial<Input> = {}): Input => ({
  row: entry === null ? { kind: "folder" } : { kind: "file", entry },
  set: entry === null ? [] : [entry],
  base: "parent",
  parents: 1,
  parent: 0,
  wsl: false,
  block: null,
  ...fields,
});
const labels = (groups: readonly (readonly Item[])[]) => groups.map((g) => g.map((i) => i.label));
const find = (groups: readonly (readonly Item[])[], tool: string): Item => {
  for (const g of groups) for (const i of g) {
    if (i.tool === tool) return i;
    const child = i.items?.find((c) => c.tool === tool);
    if (child !== undefined) return child;
  }
  throw new Error(`no item ${tool}`);
};
const reason = (groups: readonly (readonly Item[])[], tool: string) => find(groups, tool).reason;

const SUBMODULE = "This entry is a submodule or a nested repository.";
const SYMLINK = "This entry is a symbolic link.";
const TYPE = "This change alters the file type, or the path is not a regular file.";
const SHALLOW = "This clone does not have the parent of this commit.";
const ADDED = "This commit added the file. Its parent has no version.";
const DELETED = "This commit deleted the file.";
const FOLDER = "This is a folder.";
const READ_ONLY = "Files of a stash entry are read-only.";
const DIFFTOOL_LIMIT = "Arbareto opens at most 10 diff tools at a time. Select fewer files.";
const SAVE_LIMIT = "Arbareto saves at most 1,000 files and 2 GiB at a time.";
const PATH = "This path name is not supported.";
const VARIANTS = ["difftool-parent-commit", "difftool-parent-working", "difftool-commit-working"];
const VERSION_ITEMS = ["open-version", "open-version-with", "save"];

describe("History row menu groups and order (plan D11, spec FR-049)", () => {
  test("four 013 groups in the D11 order, the difftool variants, the copy items, and the sort choices", () => {
    const groups = historyFileMenu(input(file("src/a.txt")));
    expect(labels(groups)).toEqual([
      ["Open with difftool", "Edit working file", "Open working file", "Open working file with…", "Open this version", "Open this version with…", "Save as…"],
      ["Show in Explorer", "Copy path(s)", "Blame", "Find file…"],
      ["Rename / move…", "Stop tracking"],
      ["Sort and group by"],
    ]);
    expect(find(groups, "difftool").items!.map((i) => [i.label, i.keys?.text])).toEqual([
      ["Parent → this commit", "F3"],
      ["Parent → working file", "Alt+F3"],
      ["This commit → working file", "Shift+Alt+F3"],
    ]);
    expect(find(groups, "copy-paths").items!.map((i) => i.label)).toEqual(["Copy relative path(s)", "Copy full path(s)"]);
    expect(find(groups, "sort").radio).toEqual([
      { value: "path tree", label: "Path, tree" },
      { value: "path flat", label: "Path, flat" },
      { value: "extension tree", label: "Extension, tree" },
      { value: "extension flat", label: "Extension, flat" },
      { value: "status tree", label: "Status, tree" },
      { value: "status flat", label: "Status, flat" },
    ]);
  });

  test("the keys of plan D11", () => {
    const groups = historyFileMenu(input(file("src/a.txt")));
    const keys = groups.flat().map((i) => [i.label, i.keys?.aria ?? null]);
    expect(keys).toEqual([
      ["Open with difftool", "F3"],
      ["Edit working file", "F4"],
      ["Open working file", "Shift+F4"],
      ["Open working file with…", "Control+Shift+F4"],
      ["Open this version", "Control+F3"],
      ["Open this version with…", "Control+Shift+F3"],
      ["Save as…", "Control+S"],
      ["Show in Explorer", null],
      ["Copy path(s)", null],
      ["Blame", "B"],
      ["Find file…", "Control+F"],
      ["Rename / move…", "F2"],
      ["Stop tracking", null],
      ["Sort and group by", null],
    ]);
  });

  // Feature 014 T031 flips the 013 T052 assert: with the 014 path tools, T, F, and H close group 2 (014 spec FR-031).
  test("without the 014 path tools, no 014 item renders", () => {
    const all = historyFileMenu(input(file("src/a.txt"))).flat().map((i) => i.label);
    for (const label of ["Show in File tree", "Filter file in grid", "File history"]) expect(all).not.toContain(label);
  });

  test("with the 014 path tools, T, F, and H close group 2 after Find file…, with their keys and the given reasons", () => {
    const paths = { showInTree: "This file is not in this commit.", filterFiles: null, fileHistory: null };
    const groups = historyFileMenu(input(file("src/a.txt"), { paths }));
    expect(groups[1]!.map((i) => [i.label, i.keys?.aria ?? null, i.reason])).toEqual([
      ["Show in Explorer", null, null],
      ["Copy path(s)", null, null],
      ["Blame", "B", null],
      ["Find file…", "Control+F", null],
      ["Show in File tree", "T", "This file is not in this commit."],
      ["Filter file in grid", "F", null],
      ["File history", "H", null],
    ]);
    const two = [file("a.txt"), file("b.txt")];
    expect(find(historyFileMenu(input(two[0]!, { set: two, paths })), "filter-files").label).toBe("Filter 2 files in grid");
    expect(labels(stashFileMenu(input(file("src/a.txt"), { paths }))).flat()).not.toContain("File history");
  });

  test("a WSL repository adds Copy WSL path(s)", () => {
    const groups = historyFileMenu(input(file("src/a.txt"), { wsl: true }));
    expect(find(groups, "copy-paths").items!.map((i) => i.label)).toEqual(["Copy relative path(s)", "Copy full path(s)", "Copy WSL path(s)"]);
  });

  test("a merge commit names its parent: Parent <i> → this commit (spec FR-010)", () => {
    expect(find(historyFileMenu(input(file("a"), { parents: 2, parent: 1 })), "difftool-parent-commit").label).toBe("Parent 2 → this commit");
    expect(find(historyFileMenu(input(file("a"), { parents: 2, parent: 0 })), "difftool-parent-commit").label).toBe("Parent 1 → this commit");
  });

  test("several rows: Save <n> files…; more than 10 rows make the difftool items unavailable with the limit", () => {
    const set = Array.from({ length: 3 }, (_, i) => file(`f${i}`));
    expect(find(historyFileMenu(input(set[0]!, { set })), "save").label).toBe("Save 3 files…");
    const eleven = Array.from({ length: 11 }, (_, i) => file(`g${i}`));
    const groups = historyFileMenu(input(eleven[0]!, { set: eleven }));
    for (const tool of VARIANTS) expect(reason(groups, tool)).toBe(DIFFTOOL_LIMIT);
    expect(reason(groups, "save")).toBeNull();
    const many = Array.from({ length: 1001 }, (_, i) => file(`h${i}`));
    expect(reason(historyFileMenu(input(many[0]!, { set: many })), "save")).toBe(SAVE_LIMIT);
  });

  test("a set with one refusing row names its path", () => {
    const set = [file("src/a.txt"), file("src/new.txt", { status: "added" })];
    expect(reason(historyFileMenu(input(set[0]!, { set })), "difftool-parent-working")).toBe(`src/new.txt: ${ADDED}`);
  });
});

describe("availability by row kind (plan D3, D6, D7, D12; spec FR-012, FR-028, FR-034)", () => {
  const ALL = [...VARIANTS, "edit", "open", "open-with", ...VERSION_ITEMS, "reveal", "copy-relative", "copy-full", "blame", "find", "rename", "stop-tracking", "sort"];
  const reasons = (i: Input) => {
    const groups = historyFileMenu(i);
    return Object.fromEntries(ALL.map((tool) => [tool, reason(groups, tool)]));
  };
  const none = Object.fromEntries(ALL.map((tool) => [tool, null]));

  test("modified, renamed, and binary rows: every item is available", () => {
    expect(reasons(input(file("a.txt")))).toEqual(none);
    expect(reasons(input(file("b.txt", { status: "renamed", oldPathBytes: b64("old.txt") })))).toEqual(none);
    // The listing has no binary fact; a binary row is a modified row for the menu.
    expect(reasons(input(file("logo.png")))).toEqual(none);
  });

  test("added: Parent → working file is unavailable", () => {
    expect(reasons(input(file("a.txt", { status: "added" })))).toEqual({ ...none, "difftool-parent-working": ADDED });
  });

  test("deleted: This commit → working file and the version items are unavailable", () => {
    expect(reasons(input(file("a.txt", { status: "deleted" })))).toEqual({ ...none, "difftool-commit-working": DELETED, "open-version": DELETED, "open-version-with": DELETED, save: DELETED });
  });

  test("submodule: the three variants, the version items, Blame, Rename, and Stop tracking are unavailable", () => {
    const r = reasons(input(file("vendor/lib", { kind: "submodule" })));
    expect(r).toEqual({ ...none, ...Object.fromEntries([...VARIANTS, ...VERSION_ITEMS, "blame", "rename", "stop-tracking"].map((t) => [t, SUBMODULE])) });
  });

  test("link: the three variants, the version items, and Rename are unavailable", () => {
    expect(reasons(input(file("l", { kind: "link" })))).toEqual({ ...none, ...Object.fromEntries([...VARIANTS, ...VERSION_ITEMS, "rename"].map((t) => [t, SYMLINK])) });
  });

  test("type change: the three variants are unavailable", () => {
    expect(reasons(input(file("t", { status: "type-changed" })))).toEqual({ ...none, ...Object.fromEntries(VARIANTS.map((t) => [t, TYPE])) });
  });

  test("shallow listing: both parent variants are unavailable", () => {
    expect(reasons(input(file("a.txt"), { base: "shallow" }))).toEqual({ ...none, "difftool-parent-commit": SHALLOW, "difftool-parent-working": SHALLOW });
  });

  test("Open this version checks the clicked row, not the first row of the marked set (review 017 finding 4)", () => {
    const a = file("a.txt");
    const z = file("z.txt", { status: "deleted" });
    expect(reason(historyFileMenu(input(z, { set: [a, z] })), "open-version")).toBe(DELETED);
    expect(reason(historyFileMenu(input(a, { set: [z, a] })), "open-version")).toBeNull();
  });

  test("Save as names a set of 1,000 files with the grouped number (review 017 finding 14)", () => {
    const set = Array.from({ length: 1000 }, (_, i) => file(`f${i}.txt`));
    expect(find(historyFileMenu(input(set[0]!, { set })), "save").label).toBe("Save 1,000 files…");
  });

  test("unfinished operation: Rename and Stop tracking carry the mutation reason", () => {
    const block = "A merge is in progress. Finish or abort it first.";
    expect(reasons(input(file("a.txt"), { block }))).toEqual({ ...none, rename: block, "stop-tracking": block });
  });

  test("only the mutation block marks an item `blocked` (004 plan.md D15 running rule); an own limit does not", () => {
    const block = "A merge is in progress. Finish or abort it first.";
    const marked = (entry: Entry | null, fields: Partial<Input> = {}) =>
      historyFileMenu(input(entry, fields))
        .flat()
        .filter((i) => i.blocked === true)
        .map((i) => i.tool);
    expect(marked(file("a.txt"), { block })).toEqual(["rename", "stop-tracking"]);
    expect(marked(file("a.txt"))).toEqual([]);
    expect(marked(file("l", { kind: "link" }), { block })).toEqual(["stop-tracking"]);
    expect(marked(null, { block })).toEqual([]);
  });

  test("a marked set of 3 files: Rename and Stop tracking are unavailable and not `blocked` (spec FR-035, FR-041; review T074 finding 1)", () => {
    const set = [file("a.txt"), file("b.txt"), file("c.txt")];
    const groups = historyFileMenu(input(set[1]!, { set, block: "A merge is in progress. Finish or abort it first." }));
    for (const tool of ["rename", "stop-tracking"]) {
      expect(reason(groups, tool)).toBe("Arbareto cannot match this path to exactly one file.");
      expect(find(groups, tool).blocked).toBeUndefined();
    }
    expect(reason(historyFileMenu(input(set[1]!)), "rename")).toBeNull();
  });

  test("folder: the file items are unavailable; Show in Explorer, Copy path(s), Find file…, and Sort stay", () => {
    const r = reasons(input(null));
    const kept = new Set(["reveal", "copy-relative", "copy-full", "find", "sort"]);
    expect(r).toEqual(Object.fromEntries(ALL.map((tool) => [tool, kept.has(tool) ? null : FOLDER])));
  });

  test("a path that is not valid UTF-8 makes the copy items unavailable with path (spec FR-045)", () => {
    const bad = { ...file("x"), pathBytes: Buffer.from([0x61, 0xff]).toString("base64") } as Entry;
    const groups = historyFileMenu(input(bad, { wsl: true }));
    for (const tool of ["copy-relative", "copy-full", "copy-wsl"]) expect(reason(groups, tool)).toBe(PATH);
  });
});

describe("stash entry row menu (spec FR-062, board 15 e)", () => {
  test("group 1, Show in Explorer, then Rename / move… and Stop tracking, both read-only; no 012 item", () => {
    const groups = stashFileMenu(input(file("src/app.ts")));
    expect(labels(groups)).toEqual([["Open with difftool", "Edit working file", "Open working file", "Open working file with…", "Open this version", "Open this version with…", "Save as…"], ["Show in Explorer"], ["Rename / move…", "Stop tracking"]]);
    expect(reason(groups, "rename")).toBe(READ_ONLY);
    expect(reason(groups, "stop-tracking")).toBe(READ_ONLY);
    // The board draws no variants and no keys in a stash part (plan.md "Open items").
    expect(find(groups, "difftool").items).toBeUndefined();
    expect(groups.flat().some((i) => i.keys !== undefined)).toBe(false);
  });

  test("the stash part keeps the row-kind reasons of the read-only tools", () => {
    const groups = stashFileMenu(input(file("gone.txt", { status: "deleted" })));
    expect(reason(groups, "open-version")).toBe(DELETED);
    expect(reason(groups, "save")).toBe(DELETED);
  });
});

describe("Commit view items (plan D11, spec FR-014, FR-054)", () => {
  const entry = (fields: Record<string, unknown>) => ({ entryId: "e", category: "unstaged", path: "a.txt", pathBytes: b64("a.txt"), xy: ".M", modes: ["100644", "100644", "100644"], ...fields }) as never;
  test("the four items close group 1, with their keys; no Rename, Stop tracking, or Copy path(s)", () => {
    const items = commitViewTools(entry({}), "unstaged");
    expect(items.map((i) => [i.label, i.keys?.aria])).toEqual([
      ["Open with difftool", "F3"],
      ["Edit file", "F4"],
      ["Open file", "Shift+F4"],
      ["Open file with…", "Control+Shift+F4"],
    ]);
    expect(items.every((i) => i.reason === null)).toBe(true);
  });

  test("Open with difftool refuses untracked, conflicted, submodule, link, and type-change rows", () => {
    const why = (e: never, list: "unstaged" | "staged") => commitViewTools(e, list)[0]!.reason;
    expect(why(entry({ category: "untracked", xy: undefined, modes: undefined }), "unstaged")).toBe("Git has no history for this file.");
    expect(why(entry({ category: "conflicted", xy: "UU" }), "unstaged")).toBe("This file has conflicts.");
    expect(why(entry({ submodule: "SC.." }), "unstaged")).toBe(SUBMODULE);
    expect(why(entry({ modes: ["120000", "120000", "120000"] }), "unstaged")).toBe(SYMLINK);
    expect(why(entry({ xy: ".T", modes: ["100644", "100644", "120000"] }), "unstaged")).toBe(SYMLINK);
    expect(why(entry({ category: "staged", xy: "T.", modes: ["100644", "100755", "100755"] }), "staged")).toBe(TYPE);
    // The other items stay available: the shell decides about the working file.
    expect(commitViewTools(entry({ submodule: "SC.." }), "unstaged").slice(1).map((i) => i.reason)).toEqual([null, null, null]);
  });
});
