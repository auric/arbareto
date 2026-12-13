// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 022 T024 WP3: the workbench `listRemotes` read for the References sidebar and the sidebar items that open the page "Remotes".
// Plan.md D14 (read triggers), D15 (remote nodes), D16 (items start once after the page read).

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { answer, button, click, createWorld, menuItem, mountWorkbench, oid, refList, settle, succeeded, unmountAll, type World } from "./sync-fake";

printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/state/workbench.ts", import.meta.dir);
printOrigin("../../src/frontend/refs/ReferencesSidebar.tsx", import.meta.dir);
printOrigin("../../src/frontend/settings/RemotesPage.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");
const fake = await import("./remotes-fake");
const { view, remote, refused } = fake;

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(unmountAll);

const ORIGIN = remote("origin");
const UPSTREAM = remote("upstream");
const remotesWorld = (fields: Partial<World> = {}) =>
  createWorld({ remotes: [{ name: "origin/main", objectId: oid(9) }, { name: "upstream/main", objectId: oid(8) }], ...fields });

const treeItems = () => [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')];
const labels = () => treeItems().map((i) => i.getAttribute("aria-label") ?? "");
/** The sidebar row whose accessible name starts with `start`. It shows the references and expands "Remotes" first. */
async function row(start: string): Promise<HTMLElement> {
  const toggle = document.querySelector<HTMLElement>('button[aria-label="Show references"]');
  if (toggle !== null && toggle.getAttribute("aria-expanded") !== "true") await click(toggle);
  const group = treeItems().find((i) => (i.getAttribute("aria-label") ?? "").startsWith("Remotes,"));
  if (group !== undefined && group.getAttribute("aria-expanded") !== "true") await click(group);
  const found = treeItems().filter((i) => (i.getAttribute("aria-label") ?? "").startsWith(start));
  if (found.length !== 1) throw new Error(`expected one row "${start}", found: ${labels().join(" | ")}`);
  return found[0]!;
}
async function shiftF10(element: HTMLElement) {
  await act(async () => {
    element.focus();
    element.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", code: "F10", shiftKey: true, bubbles: true, cancelable: true }));
  });
  await settle();
}
async function item(remoteName: string, label: string) {
  await shiftF10(await row(`${remoteName}, folder,`));
  await act(async () => menuItem(label).click());
  await settle();
}
const page = () => document.querySelector<HTMLElement>('[data-slot="remotes-page"]');
/** The lazy Settings chunk loads on its first open. At most 50 settle rounds. */
async function until(done: () => boolean) {
  for (let i = 0; i < 50 && !done(); i++) await settle();
}

describe("sidebar listRemotes read (plan.md D14)", () => {
  test("no listRemotes call before the first readRefs answer, and exactly one after it", async () => {
    const world = remotesWorld();
    world.answers.readRefs = undefined;
    const double = await mountWorkbench(workbench, world);
    expect(double.count("readRefs")).toBeGreaterThan(0);
    expect(double.count("listRemotes")).toBe(0);
    await answer(double.pending("readRefs"), succeeded(refList(world)));
    expect(double.count("listRemotes")).toBe(1);
    expect(double.calls.find((c) => c.operation === "listRemotes")!.args[0]).toEqual(fake.TARGET);
  });

  test("a view gives one node per remote; a failed read leaves each remote-tracking ref as a row with its full name", async () => {
    const world = remotesWorld({ answers: { listRemotes: () => succeeded(view([ORIGIN, UPSTREAM])) } });
    await mountWorkbench(workbench, world);
    await row("origin, folder, 1");
    await row("upstream, folder, 1");
    expect(labels().some((l) => l.startsWith("origin/main,"))).toBe(false);
    await unmountAll();

    const failed = remotesWorld({ answers: { listRemotes: () => refused("REPOSITORY_UNAVAILABLE") } });
    await mountWorkbench(workbench, failed);
    await row("origin/main,");
    await row("upstream/main,");
    expect(labels().some((l) => l.includes(", folder,"))).toBe(false);
  });

  test("Refresh reads once more; a new list with the same remote ref names adds no read, and changed names add one", async () => {
    const world = remotesWorld({ answers: { listRemotes: () => succeeded(view([ORIGIN, UPSTREAM])) } });
    const double = await mountWorkbench(workbench, world);
    expect(double.count("listRemotes")).toBe(1);
    const refs = double.count("readRefs");
    // A new digest with the same remote ref names is no trigger.
    world.refsDigest = "c".repeat(64);
    await click(button("Refresh"));
    await settle();
    expect(double.count("readRefs")).toBeGreaterThan(refs);
    expect(double.count("listRemotes")).toBe(2);
    world.remotes = [...world.remotes, { name: "upstream/topic", objectId: oid(7) }];
    world.refsDigest = "e".repeat(64);
    await click(button("Refresh"));
    await settle();
    expect(double.count("listRemotes")).toBe(4);
  });
});

describe("sidebar items open the page Remotes (plan.md D16)", () => {
  test("a run outcome on the page reads listRemotes exactly once more for the sidebar (D14)", async () => {
    const world = remotesWorld({ answers: { listRemotes: () => succeeded(view([ORIGIN, UPSTREAM])) } });
    const double = await mountWorkbench(workbench, world);
    await item("upstream", "Rename…");
    await until(() => page()?.querySelector('[aria-selected="true"]') != null);
    await fake.type(fake.field("New name"), "company");
    await click(button("Rename", page()!));
    await answer(double.pending("reviewWorkbench"), fake.reviewed(fake.plan("rename", "upstream", { name: "company" })));
    const reads = double.count("listRemotes");
    await answer(double.pending("runWorkbench"), succeeded({ action: "remote-change", view: view([ORIGIN, remote("company")]) }));
    await settle();
    expect(double.count("listRemotes")).toBe(reads + 1);
  });

  test("Prune… on a node opens Settings Remotes and sends one prune check after the page read", async () => {
    const world = remotesWorld({ answers: { listRemotes: () => succeeded(view([ORIGIN, UPSTREAM])) } });
    const double = await mountWorkbench(workbench, world);
    await item("origin", "Prune…");
    await until(() => double.count("reviewSync") > 0);
    expect(page()).not.toBeNull();
    expect(double.calls.filter((c) => c.operation === "reviewSync").map((c) => c.args[1])).toEqual([{ action: "prune-check", remote: "origin" }]);
  });

  test("two items in a row each start once, also while Settings shows the page", async () => {
    const world = remotesWorld({ answers: { listRemotes: () => succeeded(view([ORIGIN, UPSTREAM])) } });
    const double = await mountWorkbench(workbench, world);
    await item("origin", "Prune…");
    await until(() => double.count("reviewSync") > 0);
    await answer(double.pending("reviewSync"), succeeded({ action: "prune-check", prune: { state: "empty" } }));
    expect(page()).not.toBeNull();
    // The sidebar stays in the DOM while Settings shows. Its menu still opens.
    const reads = double.count("listRemotes");
    await item("upstream", "Rename…");
    await until(() => double.count("listRemotes") > reads && page()?.querySelector('[aria-selected="true"]') != null);
    expect(page()).not.toBeNull();
    expect(fake.field("New name")).toBeDefined();
    expect(fake.option("upstream").getAttribute("aria-selected")).toBe("true");
    expect(double.count("reviewSync")).toBe(1);
  });
});
