// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";
import { b64, contextMenu, describedBy, entry, item, menuItem, menuLabels, openCommitView, pressKey, statusBar } from "./commit-fake";
import { stubLayout } from "./history-fake";
import { answer, button, click, createWorld, mountWorkbench, settle, snapshot, succeeded, text, unmountAll, warmWorkbench, type World } from "./sync-fake";

// tasks.md T050 (feature 005, WP7). Story US6. Spec FR-044, FR-047 to FR-052, FR-067. Plan D11, D15 ("Submodules", "Parent button"), data-model §9, contract Δ3 `openSubmodule`, Δ12.

printOrigin("../../src/frontend/submodules/SubmodulesGroup.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/ParentButton.tsx", import.meta.dir);
printOrigin("../../src/frontend/changes/ChangesPane.tsx", import.meta.dir);
printOrigin("../../src/frontend/state/workbench.ts", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/state/requests.ts", import.meta.dir);

mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children?: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre data-slot="patch-double">{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");
await warmWorkbench(workbench);

// The wide profile shows the Submodules group below the references (004 plan D15 "P2 regions").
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

const PARENT_ENTRY = fixtureId(0x9e0);
const CHILD = { repositoryId: fixtureId(2), generation: 1, worktreeKey: "b".repeat(64) };
type Row = { path: string; depth?: number; parent?: string; action?: string; pathBytes?: string; active?: boolean | null };
let rowIds = 0x9f00;
function rows(list: Row[]) {
  const ids = new Map<string, string>();
  return list.map((row) => {
    const rowId = fixtureId(rowIds++);
    ids.set(row.path, rowId);
    return {
      rowId,
      pathBytes: row.pathBytes ?? b64(row.path),
      path: row.path,
      name: row.path,
      depth: row.depth ?? 0,
      parentRowId: row.parent === undefined ? null : ids.get(row.parent)!,
      url: "https://example.invalid/lib.git",
      head: "1".repeat(40),
      target: "1".repeat(40),
      remotes: [],
      action: row.action ?? "none",
      // Contract Δ7: a nested row has no active fact.
      active: row.active !== undefined ? row.active : (row.depth ?? 0) === 0 ? true : null,
      notes: [],
      refusal: null,
    };
  });
}
const listed = (list: Row[]) => () => succeeded({ generation: 1, rows: rows(list), branches: [], programs: [], refusals: [], hosts: [], submoduleReviewToken: fixtureId(0x9e1) });
const recent = (current: boolean) => () => succeeded({ entries: [{ entryId: PARENT_ENTRY, path: "C:\\repo", location: { kind: "native" }, openedAt: "2026-10-23T10:00:00Z", current }] });
const rejected = (code: string, result?: unknown) => ({ requestId: fixtureId(0x9e2), state: "rejected", code, ...(result === undefined ? {} : { result }) });
const STASH = { oid: "5".repeat(40), position: 0, selector: "stash@{0}", message: "On main: sample", invalidUtf8: false, time: 1_700_000_000, parents: ["1".repeat(40), "6".repeat(40)], author: { name: "A", email: "a@example.invalid" } };
const stashes = (entries: (typeof STASH)[]) => () => succeeded({ entries, complete: true, views: { working: fixtureId(0x1501), staged: fixtureId(0x1502), untracked: fixtureId(0x1503) } });
const groupRow = (path: string) => document.querySelector<HTMLElement>(`[data-slot="submodules-group"] [role="treeitem"][data-path="${path}"]`)!;
const parentButton = () => document.querySelector<HTMLElement>('header button[data-slot="parent-button"]');

async function setup(list: Row[], fields: Partial<World> = {}, current = true) {
  const world = createWorld(fields);
  world.answers.reviewSubmodules = listed(list);
  world.answers.listRecentRepositories = recent(current);
  world.answers.readStashes ??= stashes([]);
  const double = await mountWorkbench(workbench, world);
  await settle();
  return { world, double };
}
/** Answers the pending `openSubmodule` with the registration of the submodule and the reads of the new repository. */
async function opened(double: Awaited<ReturnType<typeof setup>>["double"]) {
  await answer(double.pending("openSubmodule"), succeeded(CHILD));
  await settle();
}

describe("Submodules group open (FR-047, US6-1)", () => {
  test("Enter on a row reads the recent list first, then sends openSubmodule with the parent and the path", async () => {
    const { double } = await setup([{ path: "lib" }]);
    const row = groupRow("lib");
    await act(async () => row.focus());
    const event = await pressKey(row, "Enter");
    expect(event.defaultPrevented).toBe(true);
    await settle();
    const names = double.names();
    expect(names.lastIndexOf("listRecentRepositories")).toBeLessThan(names.lastIndexOf("openSubmodule"));
    expect(double.pending("openSubmodule")!.args[0]).toEqual({ repositoryId: fixtureId(1), path: "lib" });
  });

  test("a double-click on a row opens it", async () => {
    const { double } = await setup([{ path: "lib" }]);
    await act(async () => void groupRow("lib").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    await settle();
    expect(double.pending("openSubmodule")!.args[0]).toEqual({ repositoryId: fixtureId(1), path: "lib" });
  });

  test("the row menu offers Open submodule first, then Update, Synchronize URL…, Copy path, and Remove submodule…", async () => {
    const { double } = await setup([{ path: "lib" }]);
    await contextMenu(groupRow("lib"));
    // Feature 025 plan.md D1 adds Synchronize URL… and the danger group with Remove submodule….
    expect(menuLabels()).toEqual(["Open submodule", "Update", "Synchronize URL…", "Copy path", "Remove submodule…"]);
    await click(menuItem("Open submodule"));
    await settle();
    expect(double.pending("openSubmodule")!.args[0]).toEqual({ repositoryId: fixtureId(1), path: "lib" });
  });
});

describe("availability (SubmoduleOpen board, FR-048, US6-3)", () => {
  const cases: [string, Row[], string, string][] = [
    ["an uninitialized clone row", [{ path: "lib", action: "clone" }], "lib", "Initialize this submodule first. Select Update submodules."],
    ["a reuse row", [{ path: "lib", action: "reuse" }], "lib", "Initialize this submodule first. Select Update submodules."],
    ["a nested row", [{ path: "lib" }, { path: "lib/inner", depth: 1, parent: "lib" }], "lib/inner", "Open lib first."],
    ["a path that is not valid UTF-8", [{ path: "bad\uFFFD", pathBytes: Buffer.from([0x62, 0x61, 0x64, 0xff]).toString("base64") }], "bad\uFFFD", "The submodule path is not valid UTF-8, so Arbareto cannot open it."],
  ];
  for (const [name, list, path, reason] of cases) {
    test(`${name} gives "${reason}", and Enter sends nothing`, async () => {
      const { double } = await setup(list);
      await contextMenu(groupRow(path));
      expect(describedBy(menuItem("Open submodule"))).toBe(reason);
      await pressKey(document.activeElement!, "Escape");
      await act(async () => groupRow(path).focus());
      await pressKey(groupRow(path), "Enter");
      expect(double.count("openSubmodule")).toBe(0);
      // Review fix 6: Enter and a double-click show the reason in the status line.
      expect(statusBar()).toContain(reason);
    });
  }

  test("a double-click on an unavailable row shows its reason and sends nothing (review fix 6)", async () => {
    const { double } = await setup([{ path: "lib", action: "clone" }]);
    expect(statusBar()).not.toContain("Initialize this submodule first.");
    await act(async () => void groupRow("lib").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    await settle();
    expect(double.count("openSubmodule")).toBe(0);
    expect(statusBar()).toContain("Initialize this submodule first. Select Update submodules.");
  });

  test("the Commit view row takes the reason of the group row with the same path bytes", async () => {
    const world = createWorld({ entries: [entry("unstaged", "lib", { submodule: "SC..", xy: ".M" })] });
    world.answers.reviewSubmodules = listed([{ path: "lib", action: "clone" }]);
    await openCommitView(workbench, world);
    await contextMenu(item("Changes", "lib"));
    expect(describedBy(menuItem("Open submodule"))).toBe("Initialize this submodule first. Select Update submodules.");
  });

  test("a Commit view row without a loaded group row stays available and opens the same way (US6-6)", async () => {
    const world = createWorld({ entries: [entry("unstaged", "lib", { submodule: "SC..", xy: ".M" })] });
    world.answers.reviewSubmodules = undefined;
    world.answers.listRecentRepositories = recent(true);
    const double = await openCommitView(workbench, world);
    await contextMenu(item("Changes", "lib"));
    expect(describedBy(menuItem("Open submodule"))).toBe("");
    await click(menuItem("Open submodule"));
    await settle();
    expect(double.pending("openSubmodule")!.args[0]).toEqual({ repositoryId: fixtureId(1), path: "lib" });
  });
});

// Feature 025 spec FR-006: the group shows the new state after a run. Feature 004 plan.md D15 "Rows at rest": the first read after a run or a Refresh lists the rows.
describe("the list after an Add run and after Refresh (025 FR-006, 004 plan.md D15)", () => {
  const group = () => document.querySelector<HTMLElement>('[data-slot="submodules-group"]')!;
  const field = (label: string) => document.getElementById([...document.querySelectorAll("label")].find((l) => text(l) === label)!.htmlFor) as HTMLInputElement;
  async function typeInto(input: HTMLInputElement, value: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
  }
  const ADDED = [{ path: "lib" }, { path: "vendor/ui" }];

  test("a done Add lists the rows after its reconcile read, and the new row shows", async () => {
    const { world, double } = await setup([{ path: "lib" }]);
    world.answers.reviewWorkbench = () => succeeded({ action: "submodule-add", plan: { path: "vendor/ui", relativeUrl: false, storedRepository: ".git/modules/vendor/ui", recordedAbsent: [] }, workbenchToken: fixtureId(0x9e3) });
    world.answers.runWorkbench = () => succeeded({ action: "submodule-add", added: true, parts: { storedRepository: true, folder: true, modulesSection: true, indexEntry: true, settingsSection: true }, nested: false });
    world.answers.reviewSubmodules = listed(ADDED);
    const lists = double.count("reviewSubmodules");
    await click(button("Add submodule", group()));
    await typeInto(field("URL"), "https://example.invalid/ui.git");
    await typeInto(field("Path"), "vendor/ui");
    await click(button("Add (Ctrl+Enter)"));
    await settle();
    expect(double.count("runWorkbench")).toBe(1);
    expect(double.count("reviewSubmodules")).toBe(lists + 1);
    expect(groupRow("vendor/ui")).not.toBeNull();
  });

  // FR-017: Add leaves the nested submodules uninitialized. No workspace read sees them, so the listed rows give the 001 FR-053 count.
  test("an Add with nested submodules shows the notice until an Update initializes them, also when the read keeps the snapshot ID", async () => {
    const kept = snapshot(createWorld());
    const { world, double } = await setup([{ path: "lib" }, { path: "lib/old", depth: 1, parent: "lib", action: "clone" }], { answers: { readWorkspace: () => succeeded(kept) } });
    const notice = () => document.querySelector<HTMLElement>('[data-slot="submodule-notice"]');
    world.answers.reviewWorkbench = () => succeeded({ action: "submodule-add", plan: { path: "vendor/ui", relativeUrl: false, storedRepository: ".git/modules/vendor/ui", recordedAbsent: [] }, workbenchToken: fixtureId(0x9e3) });
    world.answers.runWorkbench = () => succeeded({ action: "submodule-add", added: true, parts: { storedRepository: true, folder: true, modulesSection: true, indexEntry: true, settingsSection: true }, nested: true });
    const after = (action: string) => listed([{ path: "lib" }, { path: "lib/old", depth: 1, parent: "lib", action: "clone" }, { path: "vendor/ui" }, { path: "vendor/ui/a", depth: 1, parent: "vendor/ui", action }, { path: "vendor/ui/b", depth: 1, parent: "vendor/ui", action: "skip" }]);
    world.answers.reviewSubmodules = after("clone");
    expect(notice()).toBeNull();
    await click(button("Add submodule", group()));
    await typeInto(field("URL"), "https://example.invalid/ui.git");
    await typeInto(field("Path"), "vendor/ui");
    await click(button("Add (Ctrl+Enter)"));
    await settle();
    expect(text(notice()!)).toContain("Some submodules are not initialized or not at their recorded commit. Count: 1.");
    await click(button("Update submodules", notice()!));
    await settle();
    world.answers.reviewSubmodules = after("none");
    await answer(double.pending("updateSubmodules"), succeeded({ rows: [] }));
    await settle();
    expect(notice()).toBeNull();
  });

  // 025 T049: an Update that only clones a nested submodule changes no fact of the superproject, so the read keeps the snapshot ID.
  for (const equal of [true, false]) {
    test(`an update run lists the rows once when its read ${equal ? "keeps the" : "gives a new"} snapshot ID`, async () => {
      const kept = snapshot(createWorld());
      const { world, double } = await setup([{ path: "lib" }], { answers: { readWorkspace: () => succeeded(kept) } });
      await click(button("Update submodules", group()));
      await settle();
      world.answers.reviewSubmodules = listed(ADDED);
      if (!equal) world.answers.readWorkspace = () => succeeded(snapshot(world));
      const lists = double.count("reviewSubmodules");
      await answer(double.pending("updateSubmodules"), succeeded({ rows: [] }));
      await settle();
      expect(double.count("reviewSubmodules")).toBe(lists + 1);
      expect(groupRow("vendor/ui")).not.toBeNull();
    });
  }

  test("Refresh lists the rows again when its read keeps the snapshot ID", async () => {
    const kept = snapshot(createWorld());
    const { world, double } = await setup([{ path: "lib" }], { answers: { readWorkspace: () => succeeded(kept) } });
    world.answers.reviewSubmodules = listed(ADDED);
    const lists = double.count("reviewSubmodules");
    const reads = double.count("readWorkspace");
    await click(button("Refresh"));
    await settle();
    expect(double.count("readWorkspace")).toBeGreaterThan(reads);
    expect(double.count("reviewSubmodules")).toBe(lists + 1);
    expect(groupRow("vendor/ui")).not.toBeNull();
  });

  // Contract §3: a read with a cursor shows its snapshot after the last `readEntries` page. Contract §12: the list names the shown snapshot.
  test("a paged Refresh read lists the rows after its last page, with the snapshot ID of that read", async () => {
    const { world, double } = await setup([{ path: "lib" }], { entries: [entry("unstaged", "a.txt")] });
    const paged = { ...snapshot(world), entryCount: 2, cursor: fixtureId(0x99) };
    world.answers.readWorkspace = () => succeeded(paged);
    world.answers.readEntries = undefined;
    world.answers.reviewSubmodules = listed(ADDED);
    const lists = double.count("reviewSubmodules");
    await click(button("Refresh"));
    await settle();
    expect(double.count("reviewSubmodules")).toBe(lists);
    await answer(double.pending("readEntries"), succeeded({ entries: [entry("unstaged", "b.txt")], cursor: null }));
    expect(double.count("reviewSubmodules")).toBe(lists + 1);
    expect(double.calls.findLast((c) => c.operation === "reviewSubmodules")!.args[1]).toEqual({ snapshotId: paged.snapshotId });
    expect(groupRow("vendor/ui")).not.toBeNull();
  });

  // Feature 015 plan.md budget B7: the service runs 2 reads per workspace (contract §5), so the Refresh stash read goes out first.
  for (const reply of ["a list", "a refusal"] as const) {
    test(`Refresh sends listRemotes and reviewSubmodules after the readStashes reply, also after ${reply}`, async () => {
      const kept = snapshot(createWorld());
      const { world, double } = await setup([{ path: "lib" }], { answers: { readWorkspace: () => succeeded(kept), readStashes: stashes([STASH]) } });
      world.answers.readStashes = undefined;
      const remotes = double.count("listRemotes");
      const lists = double.count("reviewSubmodules");
      const reads = double.count("readStashes");
      await click(button("Refresh"));
      await settle();
      expect({ reads: double.count("readStashes"), remotes: double.count("listRemotes"), lists: double.count("reviewSubmodules") }).toEqual({ reads: reads + 1, remotes, lists });
      const stash = double.pending("readStashes")!;
      await answer(stash, reply === "a list" ? stashes([STASH])() : rejected("REPOSITORY_UNAVAILABLE"));
      expect({ remotes: double.count("listRemotes"), lists: double.count("reviewSubmodules") }).toEqual({ remotes: remotes + 1, lists: lists + 1 });
      const at = double.calls.indexOf(stash);
      expect(double.calls.findLastIndex((c) => c.operation === "listRemotes")).toBeGreaterThan(at);
      // Contract §5: both are background reads and run one after the other. The submodule list has no total deadline, so the remotes read goes first.
      expect(double.calls.findLastIndex((c) => c.operation === "reviewSubmodules")).toBeGreaterThan(double.calls.findLastIndex((c) => c.operation === "listRemotes"));
    });
  }

  test("Refresh without stash entries sends no readStashes, and listRemotes and reviewSubmodules once each", async () => {
    const kept = snapshot(createWorld());
    const { double } = await setup([{ path: "lib" }], { answers: { readWorkspace: () => succeeded(kept) } });
    const counts = () => ({ reads: double.count("readStashes"), remotes: double.count("listRemotes"), lists: double.count("reviewSubmodules") });
    const before = counts();
    await click(button("Refresh"));
    await settle();
    expect(counts()).toEqual({ reads: before.reads, remotes: before.remotes + 1, lists: before.lists + 1 });
  });

  // Tasks.md T126 (feature 015): a Refresh drops the wait that a failed Refresh left, so its new snapshot ID starts no early list.
  test("after a failed Refresh, the next Refresh sends reviewSubmodules once, after the readStashes reply", async () => {
    const { world, double } = await setup([{ path: "lib" }], { answers: { readStashes: stashes([STASH]) } });
    const lists = double.count("reviewSubmodules");
    world.answers.readWorkspace = () => rejected("REPOSITORY_UNAVAILABLE");
    await click(button("Refresh"));
    await settle();
    expect(double.count("reviewSubmodules")).toBe(lists);
    delete world.answers.readWorkspace;
    world.answers.readStashes = undefined;
    await click(button("Refresh"));
    await settle();
    expect(double.count("reviewSubmodules")).toBe(lists);
    await answer(double.pending("readStashes"), stashes([STASH])());
    expect(double.count("reviewSubmodules")).toBe(lists + 1);
  });

  test("a failed Refresh keeps the list that an update run waits for", async () => {
    const { world, double } = await setup([{ path: "lib", action: "move" }]);
    await click(button("Update submodules"));
    await settle();
    world.answers.readWorkspace = undefined;
    await answer(double.pending("updateSubmodules"), succeeded({ rows: [] }));
    const reconcile = double.pending("readWorkspace")!;
    const lists = double.count("reviewSubmodules");
    await click(button("Refresh"));
    const refresh = double.pending("readWorkspace")!;
    expect(refresh).not.toBe(reconcile);
    await answer(reconcile, succeeded(snapshot(world)));
    await answer(refresh, rejected("REPOSITORY_UNAVAILABLE"));
    expect(double.count("reviewSubmodules")).toBe(lists + 1);
  });

  // The run arms a list for the next snapshot ID. The Refresh lists the rows itself, after its stash reply.
  test("an update run that ends during a Refresh sends reviewSubmodules once, after the readStashes reply", async () => {
    const { world, double } = await setup([{ path: "lib", action: "move" }], { answers: { readStashes: stashes([STASH]) } });
    await click(button("Update submodules"));
    await settle();
    world.answers.readWorkspace = undefined;
    world.answers.readStashes = undefined;
    await click(button("Refresh"));
    const refresh = double.pending("readWorkspace")!;
    await answer(double.pending("updateSubmodules"), succeeded({ rows: [] }));
    const lists = double.count("reviewSubmodules");
    const shown = snapshot(world);
    await answer(refresh, succeeded(shown));
    expect(double.count("reviewSubmodules")).toBe(lists);
    for (const read of double.calls.filter((c) => c.operation === "readWorkspace" && !c.done)) await answer(read, succeeded(shown));
    expect(double.count("reviewSubmodules")).toBe(lists);
    for (const read of double.calls.filter((c) => c.operation === "readStashes" && !c.done)) await answer(read, stashes([STASH])());
    expect(double.count("reviewSubmodules")).toBe(lists + 1);
  });

  // The reconcile read of the run can end before the stash reply of the Refresh, also with the shown snapshot ID.
  test("an update run whose read keeps the snapshot ID during a Refresh sends reviewSubmodules once, after the readStashes reply", async () => {
    const kept = snapshot(createWorld());
    const { world, double } = await setup([{ path: "lib", action: "move" }], { answers: { readWorkspace: () => succeeded(kept), readStashes: stashes([STASH]) } });
    await click(button("Update submodules", group()));
    await settle();
    world.answers.readStashes = undefined;
    await click(button("Refresh"));
    await settle();
    const lists = double.count("reviewSubmodules");
    await answer(double.pending("updateSubmodules"), succeeded({ rows: [] }));
    await settle();
    expect(double.count("reviewSubmodules")).toBe(lists);
    for (const read of double.calls.filter((c) => c.operation === "readStashes" && !c.done)) await answer(read, stashes([STASH])());
    await settle();
    expect(double.count("reviewSubmodules")).toBe(lists + 1);
  });

  // Tasks.md T129 (feature 015): the last page shows the snapshot while the stash read is pending.
  test("a paged Refresh whose last page comes before the readStashes reply lists the rows once, after that reply", async () => {
    const { world, double } = await setup([{ path: "lib" }], { entries: [entry("unstaged", "a.txt")], answers: { readStashes: stashes([STASH]) } });
    const paged = { ...snapshot(world), entryCount: 2, cursor: fixtureId(0x99) };
    world.answers.readWorkspace = () => succeeded(paged);
    world.answers.readEntries = undefined;
    world.answers.readStashes = undefined;
    const lists = double.count("reviewSubmodules");
    await click(button("Refresh"));
    await settle();
    await answer(double.pending("readEntries"), succeeded({ entries: [entry("unstaged", "b.txt")], cursor: null }));
    expect(double.count("reviewSubmodules")).toBe(lists);
    await answer(double.pending("readStashes"), stashes([STASH])());
    expect(double.count("reviewSubmodules")).toBe(lists + 1);
    expect(double.calls.findLast((c) => c.operation === "reviewSubmodules")!.args[1]).toEqual({ snapshotId: paged.snapshotId });
  });

  // Tasks.md T128 (feature 015): the new repository sends its own reads. The wait of the old Refresh adds none.
  test("a repository switch during a Refresh drops its listRemotes and its reviewSubmodules", async () => {
    const { world, double } = await setup([{ path: "lib" }], { answers: { readStashes: stashes([STASH]) } });
    world.answers.readStashes = undefined;
    await click(button("Refresh"));
    await settle();
    const stash = double.pending("readStashes")!;
    await act(async () => groupRow("lib").focus());
    await pressKey(groupRow("lib"), "Enter");
    await settle();
    await opened(double);
    const counts = () => ({ remotes: double.count("listRemotes"), lists: double.count("reviewSubmodules") });
    const before = counts();
    for (const operation of ["listRemotes", "reviewSubmodules"]) expect(double.calls.findLast((c) => c.operation === operation)!.args[0]).toMatchObject({ repositoryId: CHILD.repositoryId });
    expect(stash.done).toBe(false);
    await answer(stash, stashes([STASH])());
    expect(counts()).toEqual(before);
  });
});

describe("parent chain and button (FR-051, US6-2, data-model §9)", () => {
  test("after an open, the parent button shows the parent folder name, tooltip, and name; one click opens the parent entry and pops the stack", async () => {
    const { double } = await setup([{ path: "lib" }]);
    await act(async () => groupRow("lib").focus());
    await pressKey(groupRow("lib"), "Enter");
    await settle();
    await opened(double);
    const parent = parentButton()!;
    expect(parent).not.toBeNull();
    expect(parent.getAttribute("aria-label")).toBe("Open parent repository repo, C:\\repo");
    expect(text(parent)).toBe("repo");
    expect(parent.querySelector("svg")).not.toBeNull();
    // The button sits before the repository button.
    expect(document.querySelector("header button")).toBe(parent);
    await click(parent);
    const open = double.pending("openRecentRepository")!;
    expect(open.args[0]).toEqual({ entryId: PARENT_ENTRY });
    await answer(open, succeeded({ repositoryId: fixtureId(1), generation: 2, worktreeKey: "a".repeat(64) }));
    expect(parentButton()).toBeNull();
  });

  test("without a current recent entry the stack holds entryId null, so the click states the Open repository text and clears it", async () => {
    const { double } = await setup([{ path: "lib" }], {}, false);
    await act(async () => groupRow("lib").focus());
    await pressKey(groupRow("lib"), "Enter");
    await settle();
    await opened(double);
    await click(parentButton()!);
    expect(double.count("openRecentRepository")).toBe(0);
    expect(statusBar()).toContain("Open the parent repository with Open repository.");
    expect(parentButton()).toBeNull();
  });

  for (const code of ["UNKNOWN_TARGET", "REPOSITORY_UNAVAILABLE"]) {
    test(`${code} from the parent open states the Open repository text and clears the stack`, async () => {
      const { double } = await setup([{ path: "lib" }]);
      await act(async () => groupRow("lib").focus());
      await pressKey(groupRow("lib"), "Enter");
      await settle();
      await opened(double);
      await click(parentButton()!);
      await answer(double.pending("openRecentRepository"), rejected(code));
      expect(statusBar()).toContain("Open the parent repository with Open repository.");
      expect(parentButton()).toBeNull();
    });
  }

  test("every other open clears the stack", async () => {
    const { double } = await setup([{ path: "lib" }]);
    await act(async () => groupRow("lib").focus());
    await pressKey(groupRow("lib"), "Enter");
    await settle();
    await opened(double);
    expect(parentButton()).not.toBeNull();
    await pressKey(document.body, "o", { ctrlKey: true, keyCode: 79 } as KeyboardEventInit);
    await answer(double.pending("chooseRepository"), succeeded({ repositoryId: fixtureId(3), generation: 1, worktreeKey: "c".repeat(64) }));
    expect(parentButton()).toBeNull();
  });

  test("a refused open keeps the parent and pushes nothing", async () => {
    const { double } = await setup([{ path: "lib" }]);
    await act(async () => groupRow("lib").focus());
    await pressKey(groupRow("lib"), "Enter");
    await settle();
    await answer(double.pending("openSubmodule"), rejected("BUSY"));
    expect(parentButton()).toBeNull();
    expect(statusBar()).toContain("A Git operation is running in this repository. Wait for its result, then open the submodule.");
  });
});

describe("refusal texts (plan D15 Submodules, US6-5)", () => {
  const cases: [unknown, string][] = [
    [rejected("SUBMODULE_UNAVAILABLE", { reason: "not-submodule" }), "Git lists no submodule at lib."],
    [rejected("SUBMODULE_UNAVAILABLE", { reason: "submodule-not-initialized" }), "Initialize this submodule first. Select Update submodules."],
    [rejected("SUBMODULE_UNAVAILABLE", { reason: "path" }), "The submodule path holds a link, so Arbareto cannot open it."],
    [rejected("TRUST_REQUIRED"), "Open submodule did not complete: TRUST_REQUIRED."],
  ];
  for (const [response, sentence] of cases) {
    test(`"${sentence}"`, async () => {
      const { double } = await setup([{ path: "lib" }]);
      await act(async () => groupRow("lib").focus());
      await pressKey(groupRow("lib"), "Enter");
      await settle();
      await answer(double.pending("openSubmodule"), response);
      expect(statusBar()).toContain(sentence);
    });
  }

  // Feature 025 spec "Changed earlier specs" (005 FR-048): the list row that Git reads as not active names Initialize.
  test("the submodule-not-initialized refusal of an inactive row gives the 025 text", async () => {
    const { double } = await setup([{ path: "lib", action: "skip", active: false }]);
    await act(async () => groupRow("lib").focus());
    await pressKey(groupRow("lib"), "Enter");
    await settle();
    await answer(double.pending("openSubmodule"), rejected("SUBMODULE_UNAVAILABLE", { reason: "submodule-not-initialized" }));
    expect(statusBar()).toContain("This submodule is not active. Select Initialize, then Update.");
  });

  // Feature 004 tasks.md T142, spec FR-107: Filter references does not filter the Submodules group.
  test("Filter references leaves the Submodules group unchanged", async () => {
    await setup([{ path: "libs/a" }, { path: "libs/b" }, { path: "tools" }]);
    const items = () => [...document.querySelectorAll<HTMLElement>('[data-slot="submodules-group"] [role="treeitem"]')].map((r) => r.getAttribute("aria-label"));
    const before = items();
    expect(before).toHaveLength(4);
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Filter references"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "no-such-reference");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    expect(input.value).toBe("no-such-reference");
    expect(items()).toEqual(before);
  });

  test("the eighth level of a chain refuses with the chain text", async () => {
    const { double } = await setup([{ path: "lib" }]);
    for (let level = 0; level < 8; level++) {
      await act(async () => groupRow("lib").focus());
      await pressKey(groupRow("lib"), "Enter");
      await settle();
      await opened(double);
    }
    await contextMenu(groupRow("lib"));
    expect(describedBy(menuItem("Open submodule"))).toBe("Arbareto opens at most 8 nested submodules in a row. Open this submodule with Open repository.");
    // The case opens 8 nested submodules with keys in happy-dom and takes 2 to 3.2 s in parallel runs, near the 5 s Bun default.
  }, 30_000);
});
