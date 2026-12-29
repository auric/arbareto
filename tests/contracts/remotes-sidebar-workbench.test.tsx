// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 022 T024 WP3: the workbench `listRemotes` read for the References sidebar and the sidebar items that open the page "Remotes".
// Plan.md D14 (read triggers), D15 (remote nodes), D16 (items start once after the page read).

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";
import { stubLayout } from "./history-fake";
import { answer, button, click, createWorld, menuItem, mountWorkbench, oid, press, refList, settle, snapshot, succeeded, text, unmountAll, type World } from "./sync-fake";

printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/state/workbench.ts", import.meta.dir);
printOrigin("../../src/frontend/refs/ReferencesSidebar.tsx", import.meta.dir);
printOrigin("../../src/frontend/settings/RemotesPage.tsx", import.meta.dir);
printOrigin("../../src/frontend/settings/SettingsView.tsx", import.meta.dir);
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
  test("no listRemotes call before the first readRefs answer, and exactly one after it, which is no background read", async () => {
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
    // Feature 015 plan.md budget B7: the Refresh remotes read waits for the `readStashes` reply.
    const world = remotesWorld({ answers: { listRemotes: () => succeeded(view([ORIGIN, UPSTREAM])), readStashes: () => succeeded({ entries: [], complete: true, views: { working: fixtureId(0x1501), staged: fixtureId(0x1502), untracked: fixtureId(0x1503) } }) } });
    const double = await mountWorkbench(workbench, world);
    expect(double.count("listRemotes")).toBe(1);
    const refs = double.count("readRefs");
    // A new digest with the same remote ref names is no trigger.
    world.refsDigest = "c".repeat(64);
    await click(button("Refresh"));
    await settle();
    expect(double.count("readRefs")).toBeGreaterThan(refs);
    expect(double.count("listRemotes")).toBe(2);
    // Contract §5: only the read of the Refresh is a background read. The read after changed names is not.
    const flags = () => double.calls.filter((c) => c.operation === "listRemotes").map((c) => (c.args[0] as { background?: true }).background);
    expect(flags()).toEqual([undefined, true]);
    world.remotes = [...world.remotes, { name: "upstream/topic", objectId: oid(7) }];
    world.refsDigest = "e".repeat(64);
    await click(button("Refresh"));
    await settle();
    expect(double.count("listRemotes")).toBe(4);
    // The read after changed names has no answer when the Refresh sends its read, so neither is a background read.
    expect(flags().slice(2)).toEqual([undefined, undefined]);
  });

  test("a Refresh sends no background read while the read after changed names has no answer, because a background read would cancel it and wait for a running submodule list", async () => {
    const world = remotesWorld({ answers: { listRemotes: () => succeeded(view([ORIGIN, UPSTREAM])), readStashes: () => succeeded({ entries: [], complete: true, views: { working: fixtureId(0x1501), staged: fixtureId(0x1502), untracked: fixtureId(0x1503) } }) } });
    const double = await mountWorkbench(workbench, world);
    const sent = () => double.calls.filter((c) => c.operation === "listRemotes").map((c) => (c.args[0] as { background?: true }).background);
    expect(sent()).toEqual([undefined]);
    world.answers.listRemotes = undefined;
    world.remotes = [...world.remotes, { name: "upstream/topic", objectId: oid(7) }];
    world.refsDigest = "e".repeat(64);
    await click(button("Refresh"));
    await settle();
    expect(sent()).toEqual([undefined, undefined, undefined]);
    // The newer read cancels the older one (contract §5). After both answers, the next Refresh sends a background read again.
    await answer(double.pending("listRemotes"), { requestId: fixtureId(0x1601), state: "canceled", code: "CANCELED" });
    await answer(double.pending("listRemotes"), succeeded(view([ORIGIN, UPSTREAM])));
    await click(button("Refresh"));
    await settle();
    expect(sent()).toEqual([undefined, undefined, undefined, true]);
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
    expect(double.calls.findLast((c) => c.operation === "listRemotes")!.args[0]).not.toHaveProperty("background");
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

// Feature 003 plan.md D12: the read after a run gives the generation that the next review names. The service records the new generation with the reconcile read.
describe("a review after a run names the generation of the reconcile read (003 plan.md D12)", () => {
  test("a second change waits for the reconcile read of the first run and names its generation", async () => {
    const world = remotesWorld({ answers: { listRemotes: () => succeeded(view([ORIGIN, UPSTREAM])) } });
    const double = await mountWorkbench(workbench, world);
    await item("upstream", "Rename…");
    await until(() => page()?.querySelector('[aria-selected="true"]') != null);
    await fake.type(fake.field("New name"), "company");
    await click(button("Rename", page()!));
    await answer(double.pending("reviewWorkbench"), fake.reviewed(fake.plan("rename", "upstream", { name: "company" })));
    world.answers.readWorkspace = undefined;
    await answer(double.pending("runWorkbench"), succeeded({ action: "remote-change", view: view([ORIGIN, remote("company")]) }));
    const reconcile = double.pending("readWorkspace");
    expect(reconcile).toBeDefined();
    await click(fake.option("origin"));
    await click(button("Change URL…", fake.toolbar()!));
    await fake.type(fake.field("URL"), "https://git.example.invalid/n.git");
    await click(button("Change URL", page()!));
    console.log("reviews before the reconcile reply:", double.calls.filter((c) => c.operation === "reviewWorkbench").map((c) => JSON.stringify(c.args[0])).join(" "));
    expect(double.count("reviewWorkbench")).toBe(1);
    delete world.answers.readWorkspace;
    await answer(reconcile, succeeded({ ...snapshot(world), generation: 2 }, { repositoryGeneration: 2 }));
    await until(() => double.count("reviewWorkbench") === 2);
    expect(double.calls.filter((c) => c.operation === "reviewWorkbench").map((c) => c.args)).toEqual([
      [fake.TARGET, { action: "remote-change", remote: "upstream", token: UPSTREAM.token, change: { kind: "rename", name: "company" } }],
      [{ ...fake.TARGET, repositoryGeneration: 2 }, { action: "remote-change", remote: "origin", token: ORIGIN.token, change: { kind: "set-url", url: "https://git.example.invalid/n.git" } }],
    ]);
  });
});

// Plan.md D14 and D16: the page and the sidebar share one read selection (contract §5), Settings keeps pending Git settings, and the tree keyboard rules.
const MIRROR = remote("mirror");
const settingsTab = (name: string) => [...document.querySelectorAll<HTMLElement>('[data-section="pageList"] [role="tab"]')].find((t) => text(t) === name);
const settingRow = (key: string) => document.querySelector<HTMLElement>(`[data-section="pageContent"] [data-key="${key}"]`);
const configValue = (key: string) => ({ key, type: { kind: "text" }, entries: [], effective: null, scopes: { system: [], global: [], local: [], worktree: [], command: [] }, readOnly: { local: null, global: null } });
const GIT_SETTINGS = succeeded({ values: [configValue("user.name"), configValue("user.email")], files: { local: "repo/.git/config", global: "home/.gitconfig", system: null } });
async function groupItem() {
  await shiftF10(await row("Remotes,"));
  await act(async () => menuItem("Manage remotes…").click());
  await settle();
}

describe("shared remotes read, Settings page switch, and tree keys (D14, D16)", () => {
  test("the page reads again after its own canceled read, and the sidebar gets the page view", async () => {
    let reads = 0;
    const world = remotesWorld({ answers: { listRemotes: () => (++reads === 2 ? { requestId: null, state: "canceled" } : succeeded(view(reads >= 3 ? [MIRROR, ORIGIN, UPSTREAM] : [ORIGIN, UPSTREAM]))) } });
    const double = await mountWorkbench(workbench, world);
    expect(double.count("listRemotes")).toBe(1);
    await groupItem();
    await until(() => page()?.querySelector('[role="option"]') != null);
    console.log("page re-read: listRemotes", double.count("listRemotes"), "page", text(page()!).slice(0, 80));
    expect(double.count("listRemotes")).toBe(3);
    expect(text(page()!)).not.toContain("Arbareto cannot read the remotes.");
    expect(fake.option("mirror")).toBeDefined();
    // The store sent no read after the first one, so the node comes from the page view.
    await row("mirror, folder, 0");
  });

  test("a sidebar remote item keeps a pending Git setting on page User", async () => {
    const world = remotesWorld({ answers: { listRemotes: () => succeeded(view([ORIGIN, UPSTREAM])), readGitSettings: () => GIT_SETTINGS } });
    const double = await mountWorkbench(workbench, world);
    await groupItem();
    await until(() => settingsTab("User") !== undefined);
    await click(settingsTab("User")!);
    await until(() => settingRow("user.name") !== null);
    const input = () => settingRow("user.name")!.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), "Bob");
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    expect(text(settingRow("user.name")!)).toContain("Changed");
    await item("origin", "Prune…");
    await until(() => double.count("reviewSync") > 0);
    expect(page()).not.toBeNull();
    await click(settingsTab("User")!);
    console.log("pending setting after the sidebar item:", input().value, text(settingRow("user.name")!).includes("Changed"));
    expect(input().value).toBe("Bob");
    expect(text(settingRow("user.name")!)).toContain("Changed");
  });

  test("the group item switches an open Settings view to Remotes and does not mount the page again", async () => {
    const world = remotesWorld({ answers: { listRemotes: () => succeeded(view([ORIGIN, UPSTREAM])) } });
    const double = await mountWorkbench(workbench, world);
    await groupItem();
    await until(() => page()?.querySelector('[role="option"]') != null);
    const shown = page();
    const reads = double.count("listRemotes");
    await groupItem();
    expect(page()).toBe(shown);
    expect(double.count("listRemotes")).toBe(reads);
    await click(settingsTab("SSH")!);
    expect(page()).toBeNull();
    await groupItem();
    await until(() => page()?.querySelector('[role="option"]') != null);
    console.log("group item while SSH shows: Remotes page", page() !== null, "selected tab", text(document.querySelector('[data-section="pageList"] [aria-selected="true"]')!));
    expect(page()).not.toBeNull();
  });

  test("ArrowRight on an open remote node without a child keeps the focus", async () => {
    const world = remotesWorld({ answers: { listRemotes: () => succeeded(view([MIRROR, ORIGIN, UPSTREAM])) } });
    await mountWorkbench(workbench, world);
    const node = await row("mirror, folder, 0");
    await act(async () => node.focus());
    await press(node, "ArrowRight");
    const opened = await row("mirror, folder, 0");
    expect(opened.getAttribute("aria-expanded")).toBe("true");
    await press(opened, "ArrowRight");
    console.log("focus after ArrowRight:", document.activeElement?.getAttribute("aria-label"));
    expect(document.activeElement?.getAttribute("aria-label") ?? "").toStartWith("mirror, folder, 0");
  });
});

// Spec 022 edge case "The 004 trust rules apply" and research.md R6, through the real Workbench and SettingsView.
// Control mutation: drop the `askTrust` prop from RemotesPage in SettingsView.tsx.
describe("the trust question over Settings Remotes (004 FR-069)", () => {
  const TRUST_REFUSED = { requestId: fixtureId(0x1701), state: "rejected", code: "TRUST_REQUIRED", result: { trustGate: "repository" } };
  const APPROVED = succeeded({ trustId: fixtureId(0x1702), persistence: "stored", saveFailed: false });
  const NOT_NOW = { requestId: fixtureId(0x1703), state: "canceled" };
  const CHECKED = succeeded({ action: "prune-check", plan: { remotes: ["upstream"] }, syncReviewToken: fixtureId(0x55) });
  const READY = succeeded({ action: "prune-check", prune: { state: "ready", planId: fixtureId(0x56), count: 1, candidates: [{ shortName: "upstream/old" }] } });
  const alertText = () => text(document.querySelector('[role="alertdialog"]') ?? document.createElement("i"));
  type Double = Awaited<ReturnType<typeof mountWorkbench>>;
  type Kind = "Prune" | "Rename" | "Remove";
  const KINDS = [
    ["Prune", "reviewSync", "fetch"],
    ["Rename", "reviewWorkbench", "branch"],
    ["Remove", "reviewWorkbench", "branch"],
  ] as const;

  async function openPage() {
    const world = remotesWorld({ answers: { listRemotes: () => succeeded(view([ORIGIN, UPSTREAM])) } });
    const double = await mountWorkbench(workbench, world);
    await groupItem();
    await until(() => page()?.querySelector('[role="option"]') != null);
    await click(fake.option("upstream"));
    return { world, double };
  }
  /** Presses the button that starts the review and returns it. Rename first gets its typed name. */
  async function start(kind: Kind) {
    if (kind === "Rename" && page()!.querySelector("form") === null) {
      await click(button("Rename…", fake.toolbar()!));
      await fake.type(fake.field("New name"), "company");
    }
    const pressed = kind === "Rename" ? button("Rename", page()!) : button(`${kind}…`, fake.toolbar()!);
    await act(async () => pressed.focus());
    await click(pressed);
    return pressed;
  }
  const nothingRan = (double: Double) => expect([double.count("runWorkbench"), double.count("sync")]).toEqual([0, 0]);

  test.each(KINDS)("%s: Trust starts a fresh review with the new generation, and the action goes on", async (kind, operation, action) => {
    const { world, double } = await openPage();
    const pressed = await start(kind);
    await answer(double.pending(operation), TRUST_REFUSED);
    expect(double.pending("approveTrust")?.args).toEqual([{ repositoryId: fake.TARGET.repositoryId }, { action }]);
    expect(document.activeElement).toBe(pressed);
    expect(double.count(operation)).toBe(1);
    world.answers.readWorkspace = () => succeeded({ ...snapshot(world), generation: 2 }, { repositoryGeneration: 2 });
    await answer(double.pending("approveTrust"), APPROVED);
    await until(() => double.count(operation) === 2);
    const [first, second] = double.calls.filter((c) => c.operation === operation);
    expect(second!.args.slice(0, 2)).toEqual([{ ...fake.TARGET, repositoryGeneration: 2 }, first!.args[1]]);
    expect(document.activeElement).toBe(pressed);
    nothingRan(double);
    if (kind === "Rename") {
      expect(fake.field("New name").value).toBe("company");
      await answer(second, fake.reviewed(fake.plan("rename", "upstream", { name: "company" })));
      expect(double.count("runWorkbench")).toBe(1);
    } else if (kind === "Remove") {
      await answer(second, fake.reviewed(fake.plan("remove", "upstream")));
      expect(alertText()).toContain("Remove remote upstream?");
      nothingRan(double);
    } else {
      await answer(second, CHECKED);
      await answer(double.pending("sync"), READY);
      expect(alertText()).toContain("Prune 1 remote-tracking branches of upstream?");
      expect(double.count("runWorkbench")).toBe(0);
      // The apply step has its own trust class.
      await click(button("Prune branches"));
      await answer(double.pending("reviewWorkbench"), TRUST_REFUSED);
      expect(double.pending("approveTrust")?.args[1]).toEqual({ action: "branch" });
      await answer(double.pending("approveTrust"), APPROVED);
      await until(() => double.count("reviewWorkbench") === 2);
      expect(double.count("runWorkbench")).toBe(0);
      await answer(double.pending("reviewWorkbench"), succeeded({ action: "remote-prune", plan: { remote: "upstream", count: 1 }, workbenchToken: fixtureId(0x57) }));
      expect(double.count("runWorkbench")).toBe(1);
    }
    expect(double.count("approveTrust")).toBe(kind === "Prune" ? 2 : 1);
  });

  test.each(KINDS)("%s: Cancel runs nothing, keeps the page and its focus, and no later press asks", async (kind, operation) => {
    const { double } = await openPage();
    const pressed = await start(kind);
    await answer(double.pending(operation), TRUST_REFUSED);
    await answer(double.pending("approveTrust"), NOT_NOW);
    expect(double.count(operation)).toBe(1);
    expect(document.activeElement).toBe(pressed);
    if (kind === "Rename") expect(fake.field("New name").value).toBe("company");
    await start(kind);
    await answer(double.pending(operation), TRUST_REFUSED);
    expect(double.count("approveTrust")).toBe(1);
    expect(double.count(operation)).toBe(2);
    nothingRan(double);
  });

  // Control mutation: drop the `open` check of `reviewWithTrust`.
  test.each(KINDS.flatMap(([kind, operation]) => [[kind, operation, "closed Settings"], [kind, operation, "repository that went"]] as const))("%s (%s): a %s drops the question", async (kind, operation, step) => {
    const { double } = await openPage();
    await start(kind);
    const review = double.pending(operation);
    if (step === "closed Settings") await click(button("Close settings"));
    else await double.rerender({ session: 1 });
    expect(page()?.querySelector('[role="option"]') ?? null).toBeNull();
    await answer(review, TRUST_REFUSED);
    expect(double.count("approveTrust")).toBe(0);
    nothingRan(double);
  });
});
