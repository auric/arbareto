// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import type { OnProgress } from "../../src/frontend/bridge";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";
import { b64, contextMenu, describedBy, entry, item, menuLabels, openCommitView, pressKey, statusBar } from "./commit-fake";
import { stubLayout } from "./history-fake";
import { answer, button, buttons, click, createWorld, hoverTooltip, mountWorkbench, oid, press, settle, snapshot, succeeded, text, unmountAll, type World } from "./sync-fake";

// tasks.md T109 and T110 (feature 005, WP9). Story US10. Spec FR-069 to FR-076, FR-010, FR-047. Plan D19, data-model §15 and §16, contract Δ3 `readSubmoduleChange` and `readSubmoduleWork`.

printOrigin("../../src/frontend/changes/SubmodulePreview.tsx", import.meta.dir);
printOrigin("../../src/frontend/changes/ChangesPane.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/CommitChanges.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);

mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children?: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre data-slot="patch-double">{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

// The wide profile shows the lists and the diff side by side (004 plan D15 "P2 regions").
const happy = (window as unknown as { happyDOM: { setInnerWidth(n: number): void; setInnerHeight(n: number): void } }).happyDOM;
const before = { width: window.innerWidth, height: window.innerHeight };
let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
beforeEach(() => {
  happy.setInnerWidth(1600);
  happy.setInnerHeight(900);
});
afterEach(async () => {
  await unmountAll();
  happy.setInnerWidth(before.width);
  happy.setInnerHeight(before.height);
});

const OLD = "a".repeat(40);
const NEW = "b".repeat(40);
const LIMITATION = "This entry is a submodule or a nested repository.";
const commits = (n: number, base: number) => Array.from({ length: n }, (_, i) => ({ oid: oid(base + i), subject: `Subject ${base + i}` }));
type State = Record<string, unknown>;
const change = (path: string, state: State, fields: Record<string, unknown> = {}) => ({ pathBytes: b64(path), path, kind: "submodule", old: OLD, new: NEW, state, limited: false, ...fields });
const commitState = (added: number, removed: number) => ({ state: "commits", added, removed, addedCommits: commits(Math.min(added, 50), 0x100), removedCommits: commits(Math.min(removed, 50), 0x200) });
const checked = (path: string, modified: boolean, untracked: boolean) => ({ pathBytes: b64(path), path, state: "checked", modified, untracked });
type Work = { entries?: unknown[]; extraRows?: string[]; limited?: number; next?: number | null };
const work = ({ entries = [], extraRows = [], limited = 0, next = null }: Work) => (args: unknown[]) =>
  succeeded({ snapshotId: (args[1] as { snapshotId: string }).snapshotId, entries, extraRows: extraRows.map((p) => ({ pathBytes: b64(p), path: p })), limited, next });
const rejected = (code: string, result?: unknown) => ({ requestId: fixtureId(0x9e2), state: "rejected", code, ...(result === undefined ? {} : { result }) });
// A submodule comparison: the service gives the support reason `submodule` (001 plan "Limitation text").
const submoduleComparison = (args: unknown[]) => {
  const payload = args[1] as { snapshotId: string; entryId: string };
  return succeeded({ comparisonId: fixtureId(0x7ff), snapshotId: payload.snapshotId, entryId: payload.entryId, scope: "index-to-worktree", completeness: { state: "complete" }, patch: b64(""), hunks: [], support: "submodule", fileAction: "stage", remedy: null, fileChange: "modified" });
};
const recent = () => succeeded({ entries: [{ entryId: fixtureId(0x9e0), path: "C:\\repo", location: { kind: "native" }, openedAt: "2026-10-23T10:00:00Z", current: true }] });

const preview = (path = "lib") => document.querySelector<HTMLElement>(`section[aria-label="Submodule ${path}"]`);
const terms = (region: Element) => [...region.querySelectorAll("dt")].map((dt) => text(dt));
const value = (region: Element, term: string) => {
  const dt = [...region.querySelectorAll("dt")].find((d) => text(d) === term);
  return dt === undefined ? null : text(dt.nextElementSibling!);
};
const listItems = (region: Element, heading: string) => {
  const h = [...region.querySelectorAll("h3")].find((e) => text(e) === heading);
  return h === undefined ? null : [...h.nextElementSibling!.querySelectorAll("li")].map((li) => text(li));
};

type Setup = { entries: World["entries"]; change?: ((args: unknown[]) => unknown) | undefined; work?: ((args: unknown[]) => unknown) | undefined };
async function setup({ entries, change: read, work: readWork }: Setup) {
  const world = createWorld({ entries });
  world.answers.readComparison = submoduleComparison;
  world.answers.readSubmoduleChange = read;
  world.answers.readSubmoduleWork = readWork;
  world.answers.listRecentRepositories = recent;
  const double = await openCommitView(workbench, world);
  return { world, double };
}
// Porcelain v2 `1` record modes mH, mI, mW: the index side holds the gitlink.
const GITLINK = ["160000", "160000", "160000"];
const LIB = () => entry("unstaged", "lib", { submodule: "SC..", xy: ".M", modes: GITLINK, oids: [OLD, OLD] });

describe("Commit view preview layout (T109 case 1, FR-069 to FR-071, FR-074)", () => {
  test("an unstaged submodule row shows the heading, the tag, Open submodule, Commit, Change, Working tree, and the list with and <n> more", async () => {
    const lib = LIB();
    const { double } = await setup({ entries: [lib], change: () => succeeded(change("lib", commitState(55, 0))), work: work({ entries: [checked("lib", true, true)] }) });
    await click(item("Changes", "lib"));
    const region = preview()!;
    expect(region).not.toBeNull();
    expect(text(region.querySelector("h2")!)).toBe("lib");
    expect(text(region)).toContain("Submodule");
    expect(buttons("Open submodule", region)).toHaveLength(1);
    expect(terms(region)).toEqual(["Commit", "Change", "Working tree"]);
    expect(value(region, "Commit")).toBe(`${OLD.slice(0, 12)} → to ${NEW.slice(0, 12)}`);
    expect(region.querySelector('dd [aria-hidden="true"]')?.textContent?.trim()).toBe("→");
    expect(value(region, "Change")).toBe("55 new commits");
    expect(value(region, "Working tree")).toBe("modified content, untracked content");
    const listed = listItems(region, "New commits")!;
    expect(listed).toHaveLength(51);
    expect(listed[0]).toBe(`${oid(0x100).slice(0, 12)} Subject 256`);
    expect(listed.at(-1)).toBe("and 5 more");
    expect(listItems(region, "Removed commits")).toBeNull();
    const call = double.pending("readSubmoduleChange") ?? double.calls.findLast((c) => c.operation === "readSubmoduleChange")!;
    expect((call.args[1] as { source: Record<string, unknown> }).source).toMatchObject({ kind: "workspace", entryId: lib.entryId });
    expect(text(document.body)).not.toContain(LIMITATION);
  });

  test("a staged row with removed and new commits joins both counts and shows both lists; one removed commit is singular", async () => {
    const lib = entry("staged", "lib", { submodule: "SC..", xy: "M.", modes: GITLINK });
    await setup({ entries: [lib], change: () => succeeded(change("lib", commitState(2, 1))), work: work({ entries: [checked("lib", false, false)] }) });
    await click(item("Staged", "lib"));
    const region = preview()!;
    expect(value(region, "Change")).toBe("2 new commits, 1 removed commit");
    expect(value(region, "Working tree")).toBe("No local edits.");
    expect(listItems(region, "New commits")).toHaveLength(2);
    expect(listItems(region, "Removed commits")).toEqual([`${oid(0x200).slice(0, 12)} Subject 512`]);
  });

  test("the subject of a commit row has the house tooltip with the full subject, and no native title", async () => {
    await setup({ entries: [LIB()], change: () => succeeded(change("lib", commitState(1, 0))), work: work({ entries: [checked("lib", false, false)] }) });
    await click(item("Changes", "lib"));
    const subject = [...preview()!.querySelectorAll("li span")].find((s) => text(s) === "Subject 256")!;
    expect(await hoverTooltip(subject)).toEqual(["Subject 256"]);
    expect(preview()!.querySelector("[title]")).toBeNull();
  });

  test("T174: the preview root is the select-text region of all its texts, and Open submodule is select-none", async () => {
    await setup({ entries: [LIB()], change: () => succeeded(change("lib", commitState(1, 1))), work: work({ entries: [checked("lib", true, false)] }) });
    await click(item("Changes", "lib"));
    expectSelectablePreview(preview()!);
  });
});

/** 004 plan D15 "Text selection": the `[data-slot="submodule-preview"]` root opts in, so each text of the preview is inside it. */
function expectSelectablePreview(region: HTMLElement) {
  expect(region.getAttribute("data-slot")).toBe("submodule-preview");
  expect(region.classList.contains("select-text")).toBe(true);
  const texts = [region.querySelector("h2")!, ...region.querySelectorAll("dt, dd, dd code, h3, li code, li span")];
  expect(texts.length).toBeGreaterThan(8);
  for (const element of texts) expect(element.closest(".select-text")).toBe(region);
  expect(button("Open submodule", region).classList.contains("select-none")).toBe(true);
}

describe("Commit view preview states (T109 case 2, FR-072 to FR-074)", () => {
  type Case = [string, Partial<Setup>, (region: HTMLElement) => void];
  const cases: Case[] = [
    ["missing", { change: () => succeeded(change("lib", { state: "missing", which: "new" })) }, (r) => {
      expect(text(r)).toContain("Fetch the submodule first.");
      expect(terms(r)).toEqual(["Commit", "Working tree"]);
      expect(value(r, "Commit")).toBe(`${OLD.slice(0, 12)} → to ${NEW.slice(0, 12)}`);
    }],
    ["not-initialized", { change: () => succeeded(change("lib", { state: "not-initialized" })) }, (r) => expect(text(r)).toContain("Initialize this submodule first. Select Update submodules.")],
    // T121: a moved gitlink that the D11 checks 3 to 5 do not locate.
    ["not-located", { change: () => succeeded(change("lib", { state: "not-located" })) }, (r) => {
      expect([...r.querySelectorAll("p")].map((p) => text(p))).toContain("Arbareto cannot find the Git repository of this submodule at its path. Use Git in a terminal for this change.");
      expect(text(r)).not.toContain("Initialize this submodule first.");
    }],
    ["nested", { change: () => succeeded(change("lib", commitState(1, 0), { kind: "nested" })) }, (r) => {
      expect(text(r)).toContain("Nested repository");
      expect(text(r)).toContain("The .gitmodules file does not name this repository.");
      expect(value(r, "Change")).toBe("1 new commit");
    }],
    ["single", { change: () => succeeded(change("lib", { state: "single" }, { old: null })) }, (r) => {
      expect(value(r, "Commit")).toBe(NEW.slice(0, 12));
      expect(r.querySelector('dd [aria-hidden="true"]')).toBeNull();
      expect(r.querySelector("h3")).toBeNull();
    }],
    ["reason programs", { work: work({ entries: [{ pathBytes: b64("lib"), path: "lib", state: "unchecked", reason: "programs" }] }) }, (r) =>
      expect(value(r, "Working tree")).toBe("Arbareto does not read the working tree of this submodule. Its settings name a program that a status read can run.")],
    ["a work entry that is not initialized", { work: work({ entries: [{ pathBytes: b64("lib"), path: "lib", state: "not-initialized" }] }) }, (r) =>
      expect(value(r, "Working tree")).toBe("Initialize this submodule first. Select Update submodules.")],
    ["a work entry that is not located", { work: work({ entries: [{ pathBytes: b64("lib"), path: "lib", state: "not-located" }] }) }, (r) =>
      expect(value(r, "Working tree")).toBe("Arbareto cannot find the Git repository of this submodule at its path. Use Git in a terminal for this change.")],
    ["a gitlink past the 256 bound", { work: work({ entries: [], limited: 1 }) }, (r) => expect(value(r, "Working tree")).toBe("Arbareto checks at most 256 submodules for local edits.")],
    ["a failed work entry", { work: work({ entries: [{ pathBytes: b64("lib"), path: "lib", state: "unchecked", reason: "failed", code: "DEADLINE" }] }) }, (r) => expect(value(r, "Working tree")).toBe("Working tree is unavailable: DEADLINE")],
    ["a failed work read", { work: () => rejected("OUTPUT_LIMIT") }, (r) => expect(value(r, "Working tree")).toBe("Working tree is unavailable: OUTPUT_LIMIT")],
    ["the pending reads", { change: undefined, work: undefined }, (r) => {
      expect(value(r, "Commit")).toBe("Arbareto reads the Git facts.");
      expect(value(r, "Working tree")).toBe("Arbareto reads the Git facts.");
    }],
    ["a failed change read", { change: () => rejected("GIT_FAILED") }, (r) => expect(value(r, "Commit")).toBe("Submodule change is unavailable: GIT_FAILED")],
    ["a path refusal", { change: () => ({ ...rejected("SUBMODULE_UNAVAILABLE", { reason: "path" }), state: "failed" }) }, (r) => expect(value(r, "Commit")).toBe("Submodule change is unavailable: SUBMODULE_UNAVAILABLE")],
  ];
  for (const [name, fields, check] of cases) {
    test(`${name} shows its D19 text and never the limitation text`, async () => {
      await setup({ entries: [LIB()], change: () => succeeded(change("lib", commitState(1, 0))), work: work({ entries: [checked("lib", false, false)] }), ...fields });
      await click(item("Changes", "lib"));
      const region = preview();
      expect(region).not.toBeNull();
      check(region!);
      expect(text(document.body)).not.toContain(LIMITATION);
    });
  }
});

describe("rows with only local edits (T109 case 3, FR-075)", () => {
  async function extra() {
    const files = [entry("unstaged", "vendor/a.ts"), entry("unstaged", "vendor/b.ts")];
    const setupResult = await setup({ entries: files, work: work({ entries: [checked("vendor/dep", true, true)], extraRows: ["vendor/dep"] }) });
    return { ...setupResult, files };
  }

  test("Changes lists the row with M, the marks, the tooltip, and the D19 name; the counts add it", async () => {
    await extra();
    const row = item("Changes", "vendor/dep");
    expect(row.getAttribute("aria-label")).toBe("vendor/dep, submodule, modified, modified content, untracked content");
    expect(row.querySelector('[data-slot="status-letter"]')!.textContent).toBe("M");
    const marks = row.querySelector<HTMLElement>('[data-slot="submodule-marks"]')!;
    expect(text(marks)).toBe("modified content, untracked content");
    expect(await hoverTooltip(marks)).toEqual(["The submodule has local edits. Its commit is unchanged."]);
    expect(describedBy(row)).toBe("The submodule has local edits. Its commit is unchanged.");
    const heading = document.querySelector('[data-list-heading="Changes"]')!;
    expect([...heading.children].map((e) => text(e))).toEqual(["Changes", "3"]);
    expect(item("Changes", "vendor").getAttribute("aria-label")).toBe("vendor, 3");
  });

  test("Stage all changes, Stage folder, and Stage selected leave the row out; its stage button gives the D19 reason", async () => {
    const { double, files } = await extra();
    await click(button("Stage all changes"));
    expect((double.pending("applyFiles")!.args[1] as { entryIds: string[] }).entryIds).toEqual(files.map((f) => f.entryId));
    await act(async () => double.pending("applyFiles")!.resolve(rejected("BUSY")));
    await settle();
    await contextMenu(item("Changes", "vendor"));
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => text(m).startsWith("Stage folder"))!);
    expect((double.pending("applyFiles")!.args[1] as { entryIds: string[] }).entryIds).toEqual(files.map((f) => f.entryId));
    await act(async () => double.pending("applyFiles")!.resolve(rejected("BUSY")));
    await settle();
    await click(item("Changes", "vendor/a.ts"));
    await act(async () => void item("Changes", "vendor/b.ts").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })));
    await settle();
    await act(async () => void item("Changes", "vendor/dep").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })));
    await settle();
    expect(buttons("Stage selected (3)")).toHaveLength(0);
    const stage = buttons("Stage file dep", item("Changes", "vendor/dep"))[0]!;
    expect(stage.getAttribute("aria-disabled") === "true" || stage.hasAttribute("disabled")).toBe(true);
    expect(describedBy(stage)).toBe("The submodule commit is unchanged. Commit the local edits inside the submodule first.");
  });

  test("a selected row shows its Working tree text alone and sends no readSubmoduleChange; its menu offers Open submodule and Copy path", async () => {
    const { double } = await extra();
    await click(item("Changes", "vendor/dep"));
    const region = preview("vendor/dep")!;
    expect(region).not.toBeNull();
    expect(terms(region)).toEqual(["Working tree"]);
    expect(value(region, "Working tree")).toBe("modified content, untracked content");
    expect(double.count("readSubmoduleChange")).toBe(0);
    expect(double.count("readComparison")).toBe(0);
    await contextMenu(item("Changes", "vendor/dep"));
    expect(menuLabels()).toEqual(["Open submodule", "Copy path"]);
  });

  test("a submodule row with a changed commit shows the marks, and the selected row adds the Change text and new commits to its name", async () => {
    await setup({ entries: [LIB()], change: () => succeeded(change("lib", commitState(3, 0))), work: work({ entries: [checked("lib", true, false)] }) });
    expect(item("Changes", "lib").getAttribute("aria-label")).toBe("lib, submodule, modified, modified content");
    await click(item("Changes", "lib"));
    const row = item("Changes", "lib");
    expect(row.getAttribute("aria-label")).toBe("lib, submodule, modified, new commits, modified content");
    expect(text(row)).toContain("3 new commits");
    expect(describedBy(row)).not.toContain("The submodule has local edits.");
  });
});

describe("reads (T109 case 4, FR-076)", () => {
  test("a new selection cancels the running preview read", async () => {
    const { double } = await setup({ entries: [LIB(), entry("unstaged", "a.ts")], change: undefined, work: work({}) });
    await click(item("Changes", "lib"));
    const read = double.pending("readSubmoduleChange")!;
    await act(async () => (read.args[2] as OnProgress)({ requestId: "r", operationId: fixtureId(0x7a1), state: "accepted", counters: {} } as never));
    await click(item("Changes", "a.ts"));
    expect(double.calls.filter((c) => c.operation === "cancel").map((c) => c.args[0])).toContainEqual({ operationId: fixtureId(0x7a1) });
    expect(preview()).toBeNull();
  });

  test("each new snapshot sends a new readSubmoduleWork with its snapshotId", async () => {
    const { world, double } = await setup({ entries: [LIB()], work: work({}) });
    const sent = () => double.calls.filter((c) => c.operation === "readSubmoduleWork").map((c) => (c.args[1] as { snapshotId: string }).snapshotId);
    const reads = () => double.calls.filter((c) => c.operation === "readWorkspace" && c.done);
    expect(sent().length).toBeGreaterThanOrEqual(1);
    const count = sent().length;
    world.entries = [LIB(), entry("unstaged", "b.ts")];
    await pressKey(document.body, "F5");
    await settle();
    expect(sent().length).toBe(count + 1);
    expect(reads().length).toBeGreaterThanOrEqual(2);
    expect(new Set(sent()).size).toBe(sent().length);
  });
});

describe("keyboard (T109 case 5, FR-047)", () => {
  test("Open submodule is the one Tab stop of the preview, F6 reaches it, and it runs the FR-047 open", async () => {
    const { double } = await setup({ entries: [LIB()], change: () => succeeded(change("lib", commitState(2, 0))), work: work({ entries: [checked("lib", false, false)] }) });
    await click(item("Changes", "lib"));
    const region = preview()!;
    const stops = [...region.querySelectorAll<HTMLElement>('button, input, textarea, [tabindex="0"]')].filter((e) => !e.hasAttribute("disabled"));
    expect(stops.map((e) => text(e))).toEqual(["Open submodule"]);
    const row = item("Changes", "lib");
    await act(async () => row.focus());
    // Plan D19 "Keyboard": F6 reaches the preview after the file lists (Changes, then Staged).
    await pressKey(row, "F6");
    expect(document.activeElement?.closest('[data-section="staged"]')).not.toBeNull();
    await pressKey(document.activeElement!, "F6");
    expect(document.activeElement).toBe(button("Open submodule", region));
    await click(document.activeElement!);
    await settle();
    expect(double.pending("openSubmodule")!.args[0]).toEqual({ repositoryId: fixtureId(1), path: "lib" });
  });
});

describe("History preview (T110, FR-010, FR-069 to FR-073)", () => {
  const P1 = oid(0x31);
  const P2 = oid(0x32);
  function history(world: World, parents: string[]) {
    world.answers.readCommitChanges = (args) => {
      const p = args[1] as { viewId: string; oid: string; parent: number };
      return succeeded({ changesId: fixtureId(0x6100 + p.parent), viewId: p.viewId, oid: p.oid, parents, base: { kind: "parent", index: p.parent, oid: parents[p.parent] }, files: [{ fileId: 0, status: "modified", pathBytes: b64("lib"), kind: "submodule" }], completeness: { state: "complete" } });
    };
    world.answers.readCommitFile = (args) => {
      const p = args[1] as { changesId: string; fileId: number };
      return succeeded({ changesId: p.changesId, fileId: p.fileId, facts: { submodule: { old: OLD, new: NEW } }, binary: false, patch: null, completeness: { state: "complete" } });
    };
    world.answers.readSubmoduleChange = () => succeeded(change("lib", commitState(2, 0)));
    world.answers.readSubmoduleWork = work({ entries: [checked("lib", true, true)] });
  }
  async function selectCommit(world: World) {
    const double = await mountWorkbench(workbench, world);
    const option = document.querySelector<HTMLElement>(`section[aria-label="History"] [role="option"][data-row-id="${world.oids[0]}"]`)!;
    await click(option);
    await settle();
    const tab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => text(t) === "Changes");
    if (tab !== undefined) await click(tab);
    return double;
  }

  test("a submodule row of Changed files shows the preview without the Working tree row, and no Submodule commit fact", async () => {
    const world = createWorld();
    history(world, [P1]);
    const double = await selectCommit(world);
    const region = preview()!;
    expect(region).not.toBeNull();
    expect(terms(region)).toEqual(["Commit", "Change"]);
    expect(value(region, "Change")).toBe("2 new commits");
    expect(listItems(region, "New commits")).toHaveLength(2);
    expect(text(document.body)).not.toContain("Submodule commit");
    // Review fix 9: the preview shows no readCommitFile result, so a submodule row sends none.
    expect(double.count("readCommitFile")).toBe(0);
    const call = double.calls.findLast((c) => c.operation === "readSubmoduleChange")!;
    expect((call.args[1] as { source: unknown }).source).toMatchObject({ kind: "commit", oid: world.oids[0], parent: 0, record: 0 });
  });

  test("T174: the History preview root is the select-text region of all its texts, and Open submodule is select-none", async () => {
    const world = createWorld();
    history(world, [P1]);
    await selectCommit(world);
    expectSelectablePreview(preview()!);
  });

  test("a merge commit with another parent sends the new parent", async () => {
    const world = createWorld();
    history(world, [P1, P2]);
    const double = await selectCommit(world);
    const radio = [...document.querySelectorAll<HTMLInputElement>('[role="radiogroup"][aria-label="Compare with"] input')][1]!;
    await click(radio);
    await settle();
    const call = double.calls.findLast((c) => c.operation === "readSubmoduleChange")!;
    expect((call.args[1] as { source: unknown }).source).toMatchObject({ kind: "commit", parent: 1, record: 0 });
    expect(preview()).not.toBeNull();
  });
});

// --- Review fixes of 2026-10-31 ------------------------------------------------------------------------------------

/** Answers each call later: `next()` answers the oldest open call with `respond`. */
function slow(respond: (args: unknown[]) => unknown) {
  const open: { args: unknown[]; done(value: unknown): void }[] = [];
  return {
    answer: (args: unknown[]) => new Promise((done) => void open.push({ args, done })),
    open,
    async next() {
      const call = open.shift()!;
      await act(async () => call.done(respond(call.args)));
      await settle();
    },
  };
}

describe("review fix 1: one readSubmoduleChange slot for both views", () => {
  test("switching views and a new snapshot in History never show CANCELED", async () => {
    // Contract Δ3: a new request for the same window cancels the running one. The double does the same.
    const open: { args: unknown[]; done(value: unknown): void }[] = [];
    const world = createWorld({ entries: [LIB()] });
    world.answers.readComparison = submoduleComparison;
    world.answers.readSubmoduleWork = work({ entries: [checked("lib", false, false)] });
    world.answers.readSubmoduleChange = (args) =>
      new Promise((done) => {
        for (const old of open.splice(0)) old.done({ requestId: fixtureId(0x9e3), state: "canceled", code: "CANCELED" });
        open.push({ args, done });
      });
    const parents = [oid(0x31)];
    world.answers.readCommitChanges = (args) => {
      const p = args[1] as { viewId: string; oid: string; parent: number };
      return succeeded({ changesId: fixtureId(0x6200), viewId: p.viewId, oid: p.oid, parents, base: { kind: "parent", index: 0, oid: parents[0] }, files: [{ fileId: 0, status: "modified", pathBytes: b64("lib"), kind: "submodule" }], completeness: { state: "complete" } });
    };
    world.answers.readCommitFile = (args) => {
      const p = args[1] as { changesId: string; fileId: number };
      return succeeded({ changesId: p.changesId, fileId: p.fileId, facts: { submodule: { old: OLD, new: NEW } }, binary: false, patch: null, completeness: { state: "complete" } });
    };
    const finish = async () => {
      for (const call of open.splice(0)) await act(async () => call.done(succeeded(change("lib", commitState(1, 0)))));
      await settle();
    };
    await openCommitView(workbench, world);
    await click(item("Changes", "lib"));
    await finish();
    await click(button("History", document.querySelector('header nav[aria-label="Views"]')!));
    await click(document.querySelector<HTMLElement>(`section[aria-label="History"] [role="option"][data-row-id="${world.oids[0]}"]`)!);
    await settle();
    const tab = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => text(t) === "Changes");
    if (tab !== undefined) await click(tab);
    await pressKey(document.body, "F5");
    await settle();
    expect(text(document.body)).not.toContain("CANCELED");
    await finish();
    expect(text(document.body)).not.toContain("CANCELED");
    expect(value(preview()!, "Change")).toBe("1 new commit");
    await click(button("Commit", document.querySelector('header nav[aria-label="Views"]')!));
    await finish();
    expect(text(document.body)).not.toContain("CANCELED");
    expect(value(preview()!, "Change")).toBe("1 new commit");
  });
});

describe("review fix 2: a real selection wins over a local-edits row", () => {
  test("Resolve conflicts after a local-edits row shows the resolve view of the first Conflicted row (004 FR-106)", async () => {
    const conflicted = entry("conflicted", "a.txt", { xy: "UU" });
    const world = createWorld({ operationState: "merging", entries: [conflicted] });
    world.answers.readSubmoduleWork = work({ entries: [checked("dep", true, false)], extraRows: ["dep"] });
    await openCommitView(workbench, world);
    await click(item("Changes", "dep"));
    expect(preview("dep")).not.toBeNull();
    await click(button("Resolve conflicts", document.querySelector('[data-slot="conflict-row"]')!));
    expect(preview("dep")).toBeNull();
    expect(document.querySelector('[data-slot="resolve-view"]')).not.toBeNull();
  });
});

describe("review fix 3 and 8: the local-edits rows across snapshots", () => {
  test("a focused local-edits row keeps its focus and its selection across a new snapshot", async () => {
    const reads = slow(work({ entries: [checked("dep", true, false)], extraRows: ["dep"] }));
    const world = createWorld({ entries: [entry("unstaged", "a.ts")] });
    world.answers.readSubmoduleWork = reads.answer;
    await openCommitView(workbench, world);
    await reads.next();
    await click(item("Changes", "dep"));
    await act(async () => item("Changes", "dep").focus());
    await pressKey(document.body, "F5");
    await settle();
    expect(reads.open).toHaveLength(1);
    const row = item("Changes", "dep");
    expect(document.activeElement).toBe(row);
    expect(row.getAttribute("aria-selected")).toBe("true");
    expect(text(row.querySelector('[data-slot="submodule-marks"]')!)).toBe("modified content");
    // Only the Working tree text of the selected row waits for the read of the new snapshot.
    expect(value(preview("dep")!, "Working tree")).toBe("Arbareto reads the Git facts.");
    await reads.next();
    expect(value(preview("dep")!, "Working tree")).toBe("modified content");
  });

  test("three snapshots during one slow read give two reads in total, and the marks appear", async () => {
    const reads = slow(work({ entries: [checked("dep", true, true)], extraRows: ["dep"] }));
    const world = createWorld({ entries: [entry("unstaged", "a.ts")] });
    world.answers.readSubmoduleWork = reads.answer;
    const double = await openCommitView(workbench, world);
    const sent = () => double.calls.filter((c) => c.operation === "readSubmoduleWork");
    expect(sent()).toHaveLength(1);
    for (let i = 0; i < 3; i++) await pressKey(document.body, "F5");
    await settle();
    expect(sent()).toHaveLength(1);
    await reads.next();
    expect(text(item("Changes", "dep").querySelector('[data-slot="submodule-marks"]')!)).toBe("modified content, untracked content");
    expect(sent()).toHaveLength(2);
    const ids = sent().map((c) => (c.args[1] as { snapshotId: string }).snapshotId);
    expect(ids[1]).not.toBe(ids[0]);
    await reads.next();
    expect(sent()).toHaveLength(2);
    expect(item("Changes", "dep")).not.toBeNull();
  });
});

describe("review fix 4: the Working tree row follows the index side of the record", () => {
  test("a staged gitlink deletion has no Working tree row", async () => {
    const gone = entry("staged", "lib", { submodule: "SC..", xy: "D.", modes: ["160000", "000000", "000000"] });
    await setup({ entries: [gone], change: () => succeeded(change("lib", { state: "single" }, { new: null })), work: work({ entries: [] }) });
    await click(item("Staged", "lib"));
    expect(terms(preview()!)).toEqual(["Commit"]);
    expect(text(preview()!)).not.toContain("256");
  });

  test("an index gitlink without an entry while limited is 0 contradicts the contract and states a typed code", async () => {
    await setup({ entries: [LIB()], change: () => succeeded(change("lib", commitState(1, 0))), work: work({ entries: [], limited: 0 }) });
    await click(item("Changes", "lib"));
    expect(value(preview()!, "Working tree")).toBe("Working tree is unavailable: STATE_UNKNOWN");
  });
});

describe("review fix 6: a folder of only local-edits rows", () => {
  test("its Stage folder states the D19 reason, and its menu leaves out Show in Explorer", async () => {
    await setup({ entries: [entry("unstaged", "a.ts")], work: work({ entries: [checked("vendor/dep", true, false)], extraRows: ["vendor/dep"] }) });
    const folder = item("Changes", "vendor");
    const stage = buttons("Stage folder vendor", folder)[0]!;
    expect(stage.getAttribute("aria-disabled") === "true" || stage.hasAttribute("disabled")).toBe(true);
    expect(describedBy(stage)).toBe("The submodule commit is unchanged. Commit the local edits inside the submodule first.");
    await contextMenu(folder);
    expect(menuLabels()).not.toContain("Show in Explorer");
    expect(describedBy([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => text(m).startsWith("Stage folder"))!)).toBe(
      "The submodule commit is unchanged. Commit the local edits inside the submodule first.",
    );
  });
});

describe("T119 Stage file of a moved submodule (FR-078 to FR-082, plan D20)", () => {
  const STALE = "The comparison or the staged scope changed. Arbareto reads it again.";
  const PENDING = "Arbareto reads the Git facts.";
  const GITLINK_TEXT = "Arbareto stages and unstages only a moved submodule commit. Use Git in a terminal for this change.";
  // Contract Δ4: the comparison of a moved gitlink carries the bound submodule HEAD.
  const movedComparison = (head: string | null, fileAction = "stage") => (args: unknown[]) => {
    const payload = args[1] as { snapshotId: string; entryId: string };
    return succeeded({ comparisonId: fixtureId(0x7fe), snapshotId: payload.snapshotId, entryId: payload.entryId, scope: "index-to-worktree", completeness: { state: "complete" }, patch: b64(""), hunks: [], support: "submodule", fileAction, remedy: null, ...(head === null ? {} : { gitlink: { oid: head } }) });
  };
  const stageBar = () => buttons("Stage file (Space)");
  // The reason line drops the end period of each sentence (HunkControls `ReasonLine`).
  const line = (t: string) => t.replace(/\.$/, "");
  const disabled = (b: HTMLElement) => b.getAttribute("aria-disabled") === "true" || b.hasAttribute("disabled");
  type Moved = { comparison?: ((args: unknown[]) => unknown) | undefined; change?: ((args: unknown[]) => unknown) | undefined };
  async function moved(fields: Moved = {}) {
    const lib = LIB();
    const result = await setup({ entries: [lib], change: "change" in fields ? fields.change : () => succeeded(change("lib", commitState(1, 0))), work: work({ entries: [checked("lib", false, false)] }) });
    result.world.answers.readComparison = "comparison" in fields ? fields.comparison : movedComparison(NEW);
    return { ...result, lib };
  }
  const lastPayload = (double: Awaited<ReturnType<typeof moved>>["double"], operation: string) => double.calls.findLast((c) => c.operation === operation)!.args[1] as Record<string, unknown>;

  test("case 1: an equal preview new ID gives an available Stage file, and Space sends applyFile stage", async () => {
    const { double, lib } = await moved();
    await click(item("Changes", "lib"));
    expect(disabled(stageBar()[0]!)).toBe(false);
    await press(item("Changes", "lib"), " ");
    const call = double.pending("applyFile")!;
    expect(call.args[1]).toEqual({ comparisonId: fixtureId(0x7fe), snapshotId: lastPayload(double, "readComparison").snapshotId, direction: "stage" });
    expect(lastPayload(double, "readComparison").entryId).toBe(lib.entryId);
  });

  test("case 2: a pending preview disables Stage file with the pending text; a Space held for the comparison refuses with it", async () => {
    const { double } = await moved({ change: undefined, comparison: undefined });
    await click(item("Changes", "lib"));
    await press(item("Changes", "lib"), " ");
    const read = double.pending("readComparison")!;
    await answer(read, movedComparison(NEW)(read.args));
    await settle();
    const stage = stageBar()[0]!;
    expect(disabled(stage)).toBe(true);
    expect(describedBy(stage)).toBe(line(PENDING));
    expect(statusBar()).toContain(`Stage file is unavailable: ${PENDING}`);
    expect(double.count("applyFile")).toBe(0);
  });

  test("case 3: another ID shows the stale text and sends each read again one time", async () => {
    const { double } = await moved({ comparison: movedComparison(OLD) });
    await click(item("Changes", "lib"));
    await settle();
    expect(double.count("readComparison")).toBe(2);
    expect(double.count("readSubmoduleChange")).toBe(2);
    const stage = stageBar()[0]!;
    expect(disabled(stage)).toBe(true);
    expect(describedBy(stage)).toBe(line(STALE));
    await press(item("Changes", "lib"), " ");
    expect(double.count("applyFile")).toBe(0);
    expect(double.count("readComparison")).toBe(2);
    expect(double.count("readSubmoduleChange")).toBe(2);
  });

  test("case 3: a re-read with the equal ID makes Stage file available", async () => {
    const { double } = await moved({ comparison: undefined });
    await click(item("Changes", "lib"));
    const first = double.pending("readComparison")!;
    await answer(first, movedComparison(OLD)(first.args));
    await settle();
    expect(double.count("readComparison")).toBe(2);
    const second = double.pending("readComparison")!;
    await answer(second, movedComparison(NEW)(second.args));
    await settle();
    expect(disabled(stageBar()[0]!)).toBe(false);
    expect(double.count("readComparison")).toBe(2);
  });

  test("case 4: a row with only local edits keeps the D19 stage reason", async () => {
    await setup({ entries: [entry("unstaged", "a.ts")], work: work({ entries: [checked("dep", true, false)], extraRows: ["dep"] }) });
    const stage = buttons("Stage file dep", item("Changes", "dep"))[0]!;
    expect(describedBy(stage)).toBe("The submodule commit is unchanged. Commit the local edits inside the submodule first.");
  });

  test("case 5: Stage all changes, Stage folder, and Stage selected carry the moved gitlink and no row with only local edits", async () => {
    const lib = entry("unstaged", "vendor/lib", { submodule: "SC..", xy: ".M", modes: GITLINK });
    const file = entry("unstaged", "vendor/a.ts");
    const { double } = await setup({ entries: [lib, file], change: () => succeeded(change("vendor/lib", commitState(1, 0))), work: work({ entries: [checked("vendor/lib", false, false), checked("vendor/dep", true, false)], extraRows: ["vendor/dep"] }) });
    const ids = () => [...(double.pending("applyFiles")!.args[1] as { entryIds: string[] }).entryIds].sort();
    const both = [lib.entryId, file.entryId].sort();
    await click(button("Stage all changes"));
    expect(ids()).toEqual(both);
    await act(async () => double.pending("applyFiles")!.resolve(rejected("BUSY")));
    await settle();
    await contextMenu(item("Changes", "vendor"));
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => text(m).startsWith("Stage folder"))!);
    expect(ids()).toEqual(both);
    await act(async () => double.pending("applyFiles")!.resolve(rejected("BUSY")));
    await settle();
    await click(item("Changes", "vendor/lib"));
    await act(async () => void item("Changes", "vendor/a.ts").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })));
    await settle();
    await click(button("Stage selected (2)"));
    expect(ids()).toEqual(both);
  });

  const refusals: [string, () => World["entries"][number]][] = [
    ["a deleted gitlink", () => entry("unstaged", "lib", { submodule: "SC..", xy: ".D", modes: ["160000", "160000", "000000"] })],
    ["a staged type change to a gitlink", () => entry("staged", "lib", { submodule: "SC..", xy: "T.", modes: ["100644", "160000", "160000"] })],
  ];
  for (const [name, make] of refusals) {
    test(`case 6: reason submodule on ${name} shows the D20 text in the reason line, the status bar, and the description, with no Copy command`, async () => {
      const row = make();
      const { world, double } = await setup({ entries: [row], change: () => succeeded(change("lib", commitState(1, 0))), work: work({ entries: [checked("lib", false, false)] }) });
      world.answers.readComparison = movedComparison(null, "submodule");
      const list = row.category === "staged" ? "Staged" : "Changes";
      const label = row.category === "staged" ? "Unstage file" : "Stage file";
      await click(item(list, "lib"));
      const control = button(`${label} (Space)`);
      expect(disabled(control)).toBe(true);
      expect(describedBy(control)).toBe(line(GITLINK_TEXT));
      expect(text(document.querySelector('[data-slot="submodule-preview"] [data-slot="reason-line"]')!)).toContain(line(GITLINK_TEXT));
      await press(item(list, "lib"), " ");
      expect(statusBar()).toContain(`${label} is unavailable: ${GITLINK_TEXT}`);
      expect(buttons("Copy command")).toHaveLength(0);
      expect(text(document.body)).not.toContain(LIMITATION);
      expect(double.count("applyFile")).toBe(0);
    });
  }

  test("case 6: an untracked nested repository keeps the 001 limitation text", async () => {
    const nested = entry("untracked", "nested/");
    const { world } = await setup({ entries: [nested], work: work({ entries: [] }) });
    world.answers.readComparison = movedComparison(null, "submodule");
    expect(text(item("Changes", "nested/"))).toContain("nested/");
    expect(buttons("Stage file nested/", item("Changes", "nested/"))).toHaveLength(1);
    await click(item("Changes", "nested/"));
    expect(describedBy(button("Stage file (Space)"))).toBe(line(LIMITATION));
    expect(text(document.body)).not.toContain(GITLINK_TEXT);
  });

  test("case 7: reason submodule-unborn shows the D20 text", async () => {
    await moved({ comparison: movedComparison(null, "submodule-unborn") });
    await click(item("Changes", "lib"));
    const stage = stageBar()[0]!;
    expect(disabled(stage)).toBe(true);
    expect(describedBy(stage)).toBe("The submodule branch has no commit yet. Commit inside the submodule first");
    expect(text(document.body)).not.toContain(LIMITATION);
  });
});

// --- T123: the pages in cycles ---------------------------------------------------------------------------------------

describe("T123 page cycle (FR-075, plan D19 \"Page cycle\", \"Rows across snapshots\", \"Page failures\", contract Δ3 \"Page cycle\", data-model §16 \"Join\")", () => {
  /** Answers the `readSubmoduleWork` calls in call order from `script`. `next()` answers the oldest open call. */
  const paged = (script: ((args: unknown[]) => unknown)[]) => slow((args) => script.shift()!(args));
  async function mountPaged(reads: ReturnType<typeof paged>, entries: World["entries"] = [entry("unstaged", "a.ts")], snapshotId?: string) {
    const world = createWorld({ entries });
    world.answers.readComparison = submoduleComparison;
    world.answers.listRecentRepositories = recent;
    world.answers.readSubmoduleWork = reads.answer;
    // Contract §8 "Equal full read": every read gives the same `snapshotId`.
    if (snapshotId !== undefined) world.answers.readWorkspace = () => succeeded({ ...snapshot(world), snapshotId });
    return openCommitView(workbench, world);
  }
  /** The `readSubmoduleWork` calls as "S<n>:<page>". S1 is the first `snapshotId` sent, S2 the second. */
  const sent = (double: Awaited<ReturnType<typeof mountPaged>>) => {
    const ids: string[] = [];
    return double.calls
      .filter((c) => c.operation === "readSubmoduleWork")
      .map((c) => {
        const p = c.args[1] as { snapshotId: string; page: number };
        if (!ids.includes(p.snapshotId)) ids.push(p.snapshotId);
        return `S${ids.indexOf(p.snapshotId) + 1}:${p.page}`;
      });
  };
  const rowOf = (path: string) => [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((i) => i.getAttribute("aria-label") === path || i.getAttribute("aria-label")?.startsWith(`${path}, `)) ?? null;
  /** The marks of the Changes row `path`, "" without marks, null without a row. */
  const marks = (path: string) => {
    const row = rowOf(path);
    return row === null ? null : text(row.querySelector('[data-slot="submodule-marks"]') ?? document.createElement("span"));
  };
  const changesCount = () => text(document.querySelector('[data-list-heading="Changes"] .num')!);
  const workingTree = (path: string) => value(preview(path)!, "Working tree");
  const refresh = async () => {
    await pressKey(document.body, "F5");
    await settle();
  };

  test("case 1: each page shows its marks when it arrives, and the next request names the same snapshot and the next page", async () => {
    const reads = paged([work({ entries: [checked("dep0", true, false)], extraRows: ["dep0"], next: 1 }), work({ entries: [checked("dep1", false, true)], extraRows: ["dep1"] })]);
    const double = await mountPaged(reads);
    expect(sent(double)).toEqual(["S1:0"]);
    expect(changesCount()).toBe("1");
    await reads.next();
    expect(marks("dep0")).toBe("modified content");
    expect(marks("dep1")).toBeNull();
    expect(changesCount()).toBe("2");
    expect(sent(double)).toEqual(["S1:0", "S1:1"]);
    await reads.next();
    expect(marks("dep0")).toBe("modified content");
    expect(marks("dep1")).toBe("untracked content");
    expect(changesCount()).toBe("3");
    await settle();
    expect(sent(double)).toEqual(["S1:0", "S1:1"]);
  });

  test("case 2: a newer snapshot resumes at the page that was due next, wraps to page 0, and ends before its start page", async () => {
    const reads = paged([
      work({ entries: [checked("dep0", true, false)], extraRows: ["dep0"], next: 1 }),
      work({ entries: [checked("dep1", true, false)], extraRows: ["dep1"], next: 2 }),
      work({ entries: [checked("dep2", false, false)], next: null }),
      work({ entries: [checked("dep0", false, false)], next: 1 }),
      work({ entries: [checked("dep1", false, true)], extraRows: ["dep1"], next: 2 }),
    ]);
    const double = await mountPaged(reads);
    await reads.next();
    expect(sent(double)).toEqual(["S1:0", "S1:1"]);
    await refresh();
    expect(sent(double)).toEqual(["S1:0", "S1:1"]);
    await reads.next();
    // Page 1 of S1 ended after S2 arrived: its marks show as older entries.
    expect(marks("dep1")).toBe("modified content");
    expect(sent(double)).toEqual(["S1:0", "S1:1", "S2:2"]);
    await click(item("Changes", "dep1"));
    expect(workingTree("dep1")).toBe("Arbareto reads the Git facts.");
    await reads.next();
    expect(sent(double)).toEqual(["S1:0", "S1:1", "S2:2", "S2:0"]);
    expect(marks("dep1")).toBe("modified content");
    await reads.next();
    expect(sent(double)).toEqual(["S1:0", "S1:1", "S2:2", "S2:0", "S2:1"]);
    expect(marks("dep0")).toBeNull();
    expect(marks("dep1")).toBe("modified content");
    expect(workingTree("dep1")).toBe("Arbareto reads the Git facts.");
    await reads.next();
    // (S2, 1) replaces the older entry of dep1.
    expect(marks("dep1")).toBe("untracked content");
    expect(workingTree("dep1")).toBe("untracked content");
    await settle();
    expect(sent(double)).toEqual(["S1:0", "S1:1", "S2:2", "S2:0", "S2:1"]);
  });

  test("case 3: no starvation, each page index is read although each snapshot replaced the one before", async () => {
    const page = (p: number, next: number | null) => work({ entries: [checked(`dep${p}`, true, false)], extraRows: [`dep${p}`], next });
    const reads = paged([page(0, 1), page(1, 2), page(2, null), page(0, 1), page(1, 2), page(2, null)]);
    const double = await mountPaged(reads);
    for (let i = 0; i < 3; i++) {
      await refresh();
      await reads.next();
    }
    expect(sent(double).slice(0, 3)).toEqual(["S1:0", "S2:1", "S3:2"]);
    // (S3, 2) gave `next` null, so the cycle of S4 starts at page 0.
    expect(sent(double)).toEqual(["S1:0", "S2:1", "S3:2", "S4:0"]);
    await reads.next();
    await reads.next();
    expect(sent(double)).toEqual(["S1:0", "S2:1", "S3:2", "S4:0", "S4:1", "S4:2"]);
    await reads.next();
    await settle();
    expect(sent(double)).toHaveLength(6);
    expect([0, 1, 2].map((p) => marks(`dep${p}`))).toEqual(["modified content", "modified content", "modified content"]);
  });

  test("case 4: a resumed start page past the new page count gives INVALID_REQUEST, then page 0 follows once, and the older marks stay until then", async () => {
    const reads = paged([
      work({ entries: [checked("dep0", true, false)], extraRows: ["dep0"], next: 1 }),
      work({ entries: [checked("dep1", true, false)], extraRows: ["dep1"], next: 2 }),
      () => rejected("INVALID_REQUEST"),
      work({ entries: [checked("dep0", false, false), checked("dep1", false, false)] }),
    ]);
    const double = await mountPaged(reads);
    await reads.next();
    await refresh();
    await reads.next();
    expect(sent(double)).toEqual(["S1:0", "S1:1", "S2:2"]);
    await click(item("Changes", "dep1"));
    await reads.next();
    expect(sent(double)).toEqual(["S1:0", "S1:1", "S2:2", "S2:0"]);
    expect(marks("dep0")).toBe("modified content");
    expect(marks("dep1")).toBe("modified content");
    expect(workingTree("dep1")).toBe("Arbareto reads the Git facts.");
    expect(text(document.body)).not.toContain("Working tree is unavailable");
    await reads.next();
    expect(marks("dep0")).toBeNull();
    expect(marks("dep1")).toBeNull();
    await settle();
    expect(sent(double)).toEqual(["S1:0", "S1:1", "S2:2", "S2:0"]);
  });

  test("case 4: INVALID_REQUEST on the restarted page 0 is a failed page, so the restart runs once", async () => {
    const reads = paged([work({ entries: [checked("lib", true, false)], next: 1 }), work({ entries: [], next: 2 }), () => rejected("INVALID_REQUEST"), () => rejected("INVALID_REQUEST")]);
    const double = await mountPaged(reads, [LIB()]);
    await click(item("Changes", "lib"));
    await reads.next();
    await refresh();
    await reads.next();
    await reads.next();
    await reads.next();
    expect(sent(double)).toEqual(["S1:0", "S1:1", "S2:2", "S2:0"]);
    expect(workingTree("lib")).toBe("Working tree is unavailable: INVALID_REQUEST");
    expect(marks("lib")).toBe("");
  });

  test("case 5: an older mark stays until the page of its path arrives, and the end of the cycle drops the older entries that no page replaced", async () => {
    const reads = paged([
      work({ entries: [checked("dep0", true, false)], extraRows: ["dep0"], next: 1 }),
      work({ entries: [checked("dep1", true, false), checked("dep2", true, false)], extraRows: ["dep1", "dep2"] }),
      work({ entries: [checked("dep0", false, false)], next: 1 }),
      work({ entries: [checked("dep1", false, true)], extraRows: ["dep1"] }),
    ]);
    const double = await mountPaged(reads);
    await reads.next();
    await reads.next();
    await click(item("Changes", "dep1"));
    expect(workingTree("dep1")).toBe("modified content");
    await refresh();
    expect(sent(double)).toEqual(["S1:0", "S1:1", "S2:0"]);
    expect(marks("dep1")).toBe("modified content");
    expect(workingTree("dep1")).toBe("Arbareto reads the Git facts.");
    await reads.next();
    expect(marks("dep0")).toBeNull();
    expect(marks("dep1")).toBe("modified content");
    expect(marks("dep2")).toBe("modified content");
    expect(workingTree("dep1")).toBe("Arbareto reads the Git facts.");
    await reads.next();
    expect(marks("dep1")).toBe("untracked content");
    expect(workingTree("dep1")).toBe("untracked content");
    expect(marks("dep2")).toBeNull();
    expect(changesCount()).toBe("2");
  });

  test("case 6: a later page with TRUST_REQUIRED ends the cycle, the marks go, and the Working tree row states the failure", async () => {
    const reads = paged([work({ entries: [checked("lib", true, false), checked("dep0", true, false)], extraRows: ["dep0"], next: 1 }), () => rejected("TRUST_REQUIRED")]);
    const double = await mountPaged(reads, [LIB()]);
    await click(item("Changes", "lib"));
    await reads.next();
    expect(workingTree("lib")).toBe("modified content");
    expect(marks("dep0")).toBe("modified content");
    await reads.next();
    expect(marks("dep0")).toBeNull();
    expect(marks("lib")).toBe("");
    expect(workingTree("lib")).toBe("Working tree is unavailable: TRUST_REQUIRED");
    await settle();
    expect(sent(double)).toEqual(["S1:0", "S1:1"]);
  });

  test.each(["UNKNOWN_TARGET", "REPOSITORY_CHANGED"])("case 6: a later page with %s keeps the marks and sends no later page", async (code) => {
    const reads = paged([work({ entries: [checked("dep0", true, false)], extraRows: ["dep0"], next: 1 }), () => rejected(code)]);
    const double = await mountPaged(reads);
    await reads.next();
    await reads.next();
    expect(marks("dep0")).toBe("modified content");
    expect(text(document.body)).not.toContain("Working tree is unavailable");
    await settle();
    expect(sent(double)).toEqual(["S1:0", "S1:1"]);
    // Contract Δ3 "Page cycle": without a succeeded page, the next cycle starts at the start page of the stopped cycle.
    await refresh();
    expect(sent(double)).toEqual(["S1:0", "S1:1", "S2:1"]);
  });

  test("case 7: a new cycle of the same snapshotId keeps the Working tree text of the selected row on a later page", async () => {
    const reads = paged([
      work({ entries: [checked("dep0", true, false)], extraRows: ["dep0"], next: 1 }),
      work({ entries: [checked("dep1", true, false)], extraRows: ["dep1"] }),
      work({ entries: [checked("dep0", true, false)], extraRows: ["dep0"], next: 1 }),
      work({ entries: [checked("dep1", true, false)], extraRows: ["dep1"] }),
    ]);
    const double = await mountPaged(reads, undefined, fixtureId(0x5a7));
    await reads.next();
    await reads.next();
    await click(item("Changes", "dep1"));
    expect(workingTree("dep1")).toBe("modified content");
    await refresh();
    expect(sent(double)).toEqual(["S1:0", "S1:1", "S1:0"]);
    expect(workingTree("dep1")).toBe("modified content");
    await reads.next();
    expect(sent(double)).toEqual(["S1:0", "S1:1", "S1:0", "S1:1"]);
    expect(workingTree("dep1")).toBe("modified content");
    await reads.next();
    expect(workingTree("dep1")).toBe("modified content");
  });
});

describe("Submodule notice of a moved submodule (004 T188, 001 FR-053)", () => {
  // `recorded`: the index object ID that the relation is for. The `LIB` record has `OLD`.
  const related = (relation: string, recorded = OLD) => ({ ...checked("lib", false, false), relation, recorded });
  const unchecked = (fields: object) => ({ pathBytes: b64("lib"), path: "lib", state: "unchecked", ...fields });
  const noticeCount = () => /Count: (\d+)\./.exec(document.querySelector('[data-slot="submodule-notice"]')?.textContent ?? "")?.[1] ?? null;
  const refresh = async () => {
    await pressKey(document.body, "F5");
    await settle();
  };
  // `paths`: the counted submodules of the workspace read. `lib` is the moved one.
  async function mount(script: ((args: unknown[]) => unknown)[], paths = ["lib"], entries: World["entries"] = [LIB()], snapshotId?: string) {
    const reads = slow((args) => script.shift()!(args));
    const world = createWorld({ entries });
    world.answers.readComparison = submoduleComparison;
    world.answers.listRecentRepositories = recent;
    world.answers.readSubmoduleWork = reads.answer;
    world.answers.readWorkspace = () => succeeded({ ...snapshot(world), ...(snapshotId === undefined ? {} : { snapshotId }), submoduleNotice: { count: paths.length, paths, filter: "applied" } });
    const double = await openCommitView(workbench, world);
    const pages = () => double.calls.filter((c) => c.operation === "readSubmoduleWork").map((c) => (c.args[1] as { page: number }).page);
    return { reads, world, pages };
  }

  test("a submodule that is only ahead never shows the notice, before and after the answer and in the next cycle", async () => {
    const { reads } = await mount([work({ entries: [related("ahead")] }), work({ entries: [related("ahead")] })]);
    expect(noticeCount()).toBeNull();
    await reads.next();
    expect(noticeCount()).toBeNull();
    expect(text(item("Changes", "lib"))).toContain("lib");
    await refresh();
    expect(noticeCount()).toBeNull();
    await reads.next();
    expect(noticeCount()).toBeNull();
  });

  test.each([
    ["not-ahead", () => related("not-ahead")],
    ["unknown", () => related("unknown")],
    ["unknown with a program setting", () => unchecked({ reason: "programs", relation: "unknown", recorded: OLD })],
    ["not-located, without a relation", () => ({ pathBytes: b64("lib"), path: "lib", state: "not-located" })],
  ])("%s counts after the answer, and the notice stays while the next cycle runs", async (_, make) => {
    const { reads } = await mount([work({ entries: [make()] }), work({ entries: [make()] })]);
    expect(noticeCount()).toBeNull();
    await reads.next();
    expect(noticeCount()).toBe("1");
    await refresh();
    expect(noticeCount()).toBe("1");
    await reads.next();
    expect(noticeCount()).toBe("1");
  });

  test("a not-located submodule stays counted over two snapshots, and the focused button keeps the focus", async () => {
    const gone = { pathBytes: b64("lib"), path: "lib", state: "not-located" };
    const { reads } = await mount([work({ entries: [gone] }), work({ entries: [gone] }), work({ entries: [gone] })]);
    await reads.next();
    const button = document.querySelector<HTMLElement>('[data-slot="submodule-notice"] button')!;
    button.focus();
    for (let i = 0; i < 2; i++) {
      await refresh();
      expect({ count: noticeCount(), focus: document.activeElement === button }).toEqual({ count: "1", focus: true });
      await reads.next();
      expect({ count: noticeCount(), focus: document.activeElement === button }).toEqual({ count: "1", focus: true });
    }
  });

  test("ahead, then behind with the same snapshotId: a full read during the running page queues one more cycle", async () => {
    const { reads, pages } = await mount([work({ entries: [related("ahead")] }), work({ entries: [related("not-ahead")] })], ["lib"], [LIB()], fixtureId(0x5a8));
    // Git answers the running page, then the submodule moves back. Two equal full reads end before the answer arrives.
    await refresh();
    await refresh();
    await reads.next();
    expect(noticeCount()).toBeNull();
    await reads.next();
    expect(noticeCount()).toBe("1");
    expect(pages()).toEqual([0, 0]);
  });

  test("a queued cycle of the same snapshotId starts after the last page of the running cycle", async () => {
    const first = work({ entries: [checked("dep", false, false)], next: 1 });
    const { reads, pages } = await mount([first, work({ entries: [related("ahead")] }), first, work({ entries: [related("not-ahead")] })], ["lib"], [LIB()], fixtureId(0x5a8));
    await refresh();
    for (let i = 0; i < 4; i++) await reads.next();
    expect(pages()).toEqual([0, 1, 0, 1]);
    expect(noticeCount()).toBe("1");
  });

  test("ahead, then another recorded commit in a new snapshot: the old answer hides nothing", async () => {
    const { reads, world } = await mount([work({ entries: [related("ahead")] }), work({ entries: [related("not-ahead", NEW)] })]);
    await reads.next();
    expect(noticeCount()).toBeNull();
    world.entries = [entry("unstaged", "lib", { submodule: "SC..", xy: ".M", modes: GITLINK, oids: [NEW, NEW] })];
    await refresh();
    expect(noticeCount()).toBe("1");
    await reads.next();
    expect(noticeCount()).toBe("1");
  });

  test("a failed work read counts the moved submodule", async () => {
    const { reads } = await mount([() => rejected("TRUST_REQUIRED")]);
    expect(noticeCount()).toBeNull();
    await reads.next();
    expect(noticeCount()).toBe("1");
  });

  test("an uninitialized submodule shows the notice at once, and an ahead one beside it never counts", async () => {
    const { reads } = await mount([work({ entries: [related("ahead")] })], ["lib", "solo"]);
    expect(noticeCount()).toBe("1");
    await reads.next();
    expect(noticeCount()).toBe("1");
  });

  test("a deleted submodule folder shows the notice at once", async () => {
    await mount([work({ entries: [] })], ["lib"], [entry("unstaged", "lib", { submodule: "SC..", xy: ".D", modes: ["160000", "160000", "000000"] })]);
    expect(noticeCount()).toBe("1");
  });

  test("a moved submodule that the notice does not name takes nothing from the count", async () => {
    const { reads } = await mount([work({ entries: [related("ahead")] })], ["solo"]);
    expect(noticeCount()).toBe("1");
    await reads.next();
    expect(noticeCount()).toBe("1");
  });

  test("a moved submodule on a later page counts only when its page or the cycle end gives no proof", async () => {
    const { reads } = await mount([work({ entries: [checked("dep", false, false)], next: 1 }), work({ entries: [related("not-ahead")] })]);
    await reads.next();
    expect(noticeCount()).toBeNull();
    await reads.next();
    expect(noticeCount()).toBe("1");
  });
});
