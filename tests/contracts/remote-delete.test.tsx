// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { answer, button, buttons, click, createWorld, expectChromiumFocus, hoverTooltip, itemLabel, mountWorkbench, oid, press, settle, succeeded, text, unmountAll, type World } from "./sync-fake";
import { fixtureId } from "./bridge-contract";
import { ReviewSyncResult, SyncResult } from "../../src/contracts/envelope";

// tasks.md T015 (feature 011, WP5). Stories US1 and US3. Spec FR-001, FR-004, FR-006, FR-008, FR-012, FR-013, FR-016, SC-008, SC-011. Plan D1, D2, D4, D6, D7, D13.
// The review and run answers follow the 011 contract shapes (commit 14107ca2). Each answer passes its schema before the test sends it.

printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/branches/BranchActions.tsx", import.meta.dir);
printOrigin("../../src/frontend/branches/RemoteDeleteConfirm.tsx", import.meta.dir);
printOrigin("../../src/frontend/branches/texts.ts", import.meta.dir);
printOrigin("../../src/frontend/status/OperationStatus.tsx", import.meta.dir);
printOrigin("../../src/frontend/sync/ForcePushConfirm.tsx", import.meta.dir);
printOrigin("../../src/frontend/sync/useSync.ts", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");
const { remoteRefusalText } = await import("../../src/frontend/branches/texts");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(unmountAll);

const TOKEN = fixtureId(0x500);
const SYNC_TOKEN = fixtureId(0x301);
type Entry = Record<string, unknown>;
const local = (name: string, fields: Entry = {}): Entry => ({ ref: `refs/heads/${name}`, kind: "local", name, invalidUtf8: false, oid: oid(4), upstream: null, tracking: null, heldBy: null, current: false, localName: null, upstreamPresent: null, ...fields });
const remote = (name: string, fields: Entry = {}): Entry => ({ ref: `refs/remotes/${name}`, kind: "remote", name, invalidUtf8: false, oid: oid(9), upstream: null, tracking: null, heldBy: null, current: false, localName: null, upstreamPresent: null, ...fields });
const FEATURE = local("feature", { upstream: "refs/remotes/origin/feature" });
const MAIN = local("main", { oid: oid(1), upstream: "refs/remotes/origin/main", current: true });
const ORIGIN_FEATURE = remote("origin/feature", { localName: "feature", oid: oid(2) });
const ORIGIN_MAIN = remote("origin/main", { localName: "main" });
const ENTRIES = [FEATURE, MAIN, ORIGIN_FEATURE, ORIGIN_MAIN];

// Contract Δ3 `SyncPlan` of a remote branch delete. `count` above the list length gives the X5 line. The `ssh://` URL gives X7, not X7h (plan D13).
const DESTINATION = { remote: "origin", ref: "refs/heads/feature", trackingRef: "refs/remotes/origin/feature", url: "ssh://example.test/r.git", setUpstream: false, upstreamRebase: false, source: "tracking-ref" };
const commits = (n: number) => Array.from({ length: n }, (_, i) => ({ objectId: oid(0x100 + i), subject: i === 1 ? null : `Sample change ${i + 1}` }));
const plan = (count: number, listed = Math.min(count, 100), withLocal = false) => ({
  remotes: ["origin"],
  destination: DESTINATION,
  lease: { trackingRef: "refs/remotes/origin/feature", expect: oid(2), count, commits: commits(listed) },
  ...(withLocal ? { local: { ref: "refs/heads/feature", oid: oid(4), reflogKeeps: true } } : {}),
});
function checked<T>(schema: { safeParse(value: unknown): { success: boolean; error?: unknown } }, value: T): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(`fake breaks the contract: ${String(parsed.error)}`);
  return value;
}
const reviewed = (p: ReturnType<typeof plan>) => succeeded(checked(ReviewSyncResult, { action: "delete-remote-branch", plan: p, syncReviewToken: SYNC_TOKEN }));
const refused = (code: string, result: Record<string, unknown> = {}) => ({ requestId: fixtureId(0x5ff), state: "rejected", code, result: checked(ReviewSyncResult, result) });
const push = (status: string, reasonText: string | null = null) => ({ status, oldObjectId: oid(2), newObjectId: status === "deleted" ? null : oid(2), reasonText, lease: true, upstreamWritten: false, upstreamNotSet: false, outputTail: "" });
const ended = (state: string, result: Record<string, unknown>, code?: string) => ({ requestId: fixtureId(0x5fe), operationId: fixtureId(0x511), state, ...(code === undefined ? {} : { code }), result: checked(SyncResult, { action: "delete-remote-branch", ...result }) });
// Plan D13 X31 (feature 011 T027).
const X31 = "The remote of origin/feature pushes through a remote helper. Git cannot show that a remote helper keeps the lease, so Arbareto does not delete this branch.";
const X27 = { text: "This command fetches origin and removes the remote-tracking branches whose remote branch is gone.", command: "& git --no-lazy-fetch -C C:\\repo fetch --prune -- origin" };

function deleteWorld(fields: Partial<World> = {}): World {
  const world = createWorld({
    branches: [
      { name: "feature", objectId: oid(4), upstream: "refs/remotes/origin/feature", upstreamObjectId: oid(2), track: { state: "counts", ahead: 0, behind: 0 }, current: false },
      { name: "main", objectId: oid(1), upstream: "refs/remotes/origin/main", upstreamObjectId: oid(9), track: { state: "counts", ahead: 2, behind: 3 }, current: true },
    ],
    remotes: [
      { name: "origin/feature", objectId: oid(2) },
      { name: "origin/main", objectId: oid(9) },
    ],
    ...fields,
  });
  world.answers.readBranches = () => succeeded({ entries: ENTRIES });
  world.answers.reviewWorkbench = () => succeeded({ action: "delete-branch", plan: { ref: "refs/heads/feature", oid: oid(4), onlyHere: 0, reflogKeeps: true, heldBy: null, current: false }, workbenchToken: TOKEN });
  return world;
}

const footer = () => document.querySelector("footer")!;
const alertDialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const openMenuItems = () => [...document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-content"] [role="menuitem"]')];
const syncReviews = (double: { calls: { operation: string; args: unknown[] }[] }) => double.calls.filter((c) => c.operation === "reviewSync").map((c) => c.args[1]);
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
/** A sidebar row by the start of its accessible name. */
async function sidebarRow(name: string): Promise<HTMLElement> {
  const toggle = document.querySelector<HTMLElement>('button[aria-label="Show references"]');
  if (toggle !== null && toggle.getAttribute("aria-expanded") !== "true") await click(toggle);
  await type(document.querySelector<HTMLInputElement>('input[aria-label="Filter references"]')!, name);
  const found = [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].filter((e) => (e.getAttribute("aria-label") ?? "").startsWith(`${name},`));
  if (found.length !== 1) throw new Error(`expected one sidebar row "${name}", found ${found.length}`);
  return found[0]!;
}
async function contextMenu(element: Element) {
  await act(async () => void element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  await settle();
}
/** Del on the focused sidebar row `name`. */
async function del(name: string) {
  const row = await sidebarRow(name);
  await act(async () => row.focus());
  await press(row, "Delete");
}
/** Del on origin/feature, then the review answer. Returns the open alert dialog. */
async function remoteDialog(p = plan(3), world = deleteWorld()) {
  const double = await mountWorkbench(workbench, world);
  await del("origin/feature");
  await answer(double.pending("reviewSync"), reviewed(p));
  return { double, dialog: alertDialog()! };
}
/** X8 in the remote dialog. Returns the pending `sync` call. */
async function confirmRemote() {
  const { double, dialog } = await remoteDialog();
  await click(button("Delete remote branch", dialog));
  return { double, run: double.pending("sync")! };
}
/** Del on the local row feature, the check box X9, the review answer, then Delete. Returns the pending `sync` call. */
async function confirmCombined() {
  const double = await mountWorkbench(workbench, deleteWorld());
  await del("feature");
  await click(document.querySelector<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')!);
  await answer(double.pending("reviewSync"), reviewed(plan(2, 2, true)));
  await click(button("Delete", document.querySelector('[role="dialog"]')!));
  return { double, run: double.pending("sync")! };
}
async function progress(run: { args: unknown[] }, phase: string) {
  await act(async () => (run.args[2] as (e: unknown) => void)({ requestId: fixtureId(0x5fe), operationId: fixtureId(0x511), state: "running", phase, counters: {} }));
  await settle();
}

describe("a review that ends after another repository opened (001 plan.md Closing)", () => {
  const away = async (name: string) => {
    const world = deleteWorld();
    delete world.answers.reviewWorkbench;
    const double = await mountWorkbench(workbench, world);
    await del(name);
    const review = double.pending("reviewSync") ?? double.pending("reviewWorkbench");
    await press(window, "o", { ctrlKey: true });
    await answer(double.pending("chooseRepository"), succeeded({ repositoryId: fixtureId(77), generation: 1, worktreeKey: "b".repeat(64) }));
    await settle();
    return { double, review, before: text(document.body) };
  };

  test("the delete question of a remote branch does not open there", async () => {
    const { review, before } = await away("origin/feature");
    await answer(review, reviewed(plan(3)));
    expect(alertDialog() === null).toBe(true);
    expect(text(document.body)).toBe(before);
  });

  test("the trust question of the review does not open there", async () => {
    const { double, review, before } = await away("origin/feature");
    await answer(review, { requestId: fixtureId(0x5ff), state: "rejected", code: "TRUST_REQUIRED" });
    expect(double.count("approveTrust")).toBe(0);
    expect(text(document.body)).toBe(before);
  });

  test("the trust question of a merged-branches review does not open there", async () => {
    const world = deleteWorld();
    delete world.answers.reviewWorkbench;
    const double = await mountWorkbench(workbench, world);
    await contextMenu(await sidebarRow("origin/feature"));
    await click(openMenuItems().find((i) => itemLabel(i).startsWith("Delete branches merged into"))!);
    const review = double.pending("reviewWorkbench");
    await press(window, "o", { ctrlKey: true });
    await answer(double.pending("chooseRepository"), succeeded({ repositoryId: fixtureId(77), generation: 1, worktreeKey: "b".repeat(64) }));
    await settle();
    await answer(review, { requestId: fixtureId(0x5ff), state: "rejected", code: "TRUST_REQUIRED" });
    expect(double.count("approveTrust")).toBe(0);
  });

  test("an upstream change that ends closes no upstream panel there", async () => {
    const world = deleteWorld();
    const plan = { branch: "refs/heads/feature", upstream: "", remote: null, merge: null, remoteMissing: false, chosen: null };
    world.answers.reviewWorkbench = () => succeeded({ action: "set-upstream", plan, workbenchToken: TOKEN });
    const double = await mountWorkbench(workbench, world);
    const panel = () => document.querySelector('[data-slot="upstream-panel"]') !== null;
    const openPanel = async () => {
      await contextMenu(await sidebarRow("feature"));
      await click(openMenuItems().find((i) => itemLabel(i) === "Set upstream…")!);
      await settle();
    };
    await openPanel();
    await click(button("Set upstream (Ctrl+Enter)"));
    const run = double.pending("runWorkbench")!;
    await press(window, "o", { ctrlKey: true });
    await answer(double.pending("chooseRepository"), succeeded({ repositoryId: fixtureId(77), generation: 1, worktreeKey: "b".repeat(64) }));
    await settle();
    await openPanel();
    expect(panel()).toBe(true);
    await answer(run, succeeded({ action: "set-upstream", branch: "refs/heads/feature", upstream: "refs/remotes/origin/feature" }));
    expect(panel()).toBe(true);
  });

  test("a merge that ends closes no Merge panel there", async () => {
    const world = deleteWorld();
    const source = { ref: "refs/remotes/origin/feature", oid: oid(2) };
    const facts = { ahead: 2, behind: 2, fastForward: false, mergeFf: { value: "true", source: "default" } };
    world.answers.reviewWorkbench = () => succeeded({ action: "merge", plan: { source, result: "merge", noFastForward: false, noCommit: false, preview: "Merge\n", message: null, facts }, workbenchToken: TOKEN });
    const double = await mountWorkbench(workbench, world);
    const panel = () => document.querySelector('[data-slot="integrate-panel"]') !== null;
    const openPanel = async () => {
      await contextMenu(await sidebarRow("origin/feature"));
      await click(openMenuItems().find((i) => itemLabel(i).startsWith("Merge into current"))!);
      await settle();
    };
    await openPanel();
    await click(button("Merge (Ctrl+Enter)"));
    const run = double.pending("runWorkbench");
    expect(run === undefined).toBe(false);
    await press(window, "o", { ctrlKey: true });
    await answer(double.pending("chooseRepository"), succeeded({ repositoryId: fixtureId(77), generation: 1, worktreeKey: "b".repeat(64) }));
    await settle();
    await openPanel();
    expect(panel()).toBe(true);
    const head = { state: "branch", target: "refs/heads/main", oid: oid(1) };
    await answer(run, succeeded({ action: "merge", head, refs: [], operationState: "normal", unmerged: 0, stash: null }));
    expect(panel()).toBe(true);
  });

  test("the delete question of a local branch does not open there", async () => {
    const { review, before } = await away("feature");
    await answer(review, succeeded({ action: "delete-branch", plan: { ref: "refs/heads/feature", oid: oid(4), onlyHere: 0, reflogKeeps: true, heldBy: null, current: false }, workbenchToken: TOKEN }));
    expect(document.querySelector('[role="dialog"], [role="alertdialog"]') === null).toBe(true);
    expect(text(document.body)).toBe(before);
  });

  test("the refusal of the review does not show there", async () => {
    const { review, before } = await away("origin/feature");
    await answer(review, refused("SYNC_UNAVAILABLE", { reason: "remote-helper" }));
    expect(text(document.body)).toBe(before);
  });
});

describe("entry points (plan D1, FR-001)", () => {
  test("the remote-tracking menu holds X1 in group 2 before the 017 G20 item, in the danger style, with the trash icon and the key text Del", async () => {
    await mountWorkbench(workbench, deleteWorld());
    await contextMenu(await sidebarRow("origin/feature"));
    const groups = [...document.querySelectorAll('[data-slot="dropdown-menu-content"] [data-slot="dropdown-menu-group"]')].map((g) => [...g.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(itemLabel));
    expect(groups).toEqual([
      ["Switch", "Merge into current branch (main)…", "Rebase current branch (main) onto origin/feature…"],
      // Feature 017 plan D1: G20 follows X1. Feature 016 spec FR-031: the compare item follows Add worktree for this branch….
      ["Create branch here…", "Add worktree for this branch…", "Compare with current branch (main)", "Delete remote branch…", "Delete branches merged into origin/feature…"],
      ["Copy branch name"],
      // Feature 019 FR-051.
      ["Show only this branch's history"],
    ]);
    const item = openMenuItems().find((i) => itemLabel(i) === "Delete remote branch…")!;
    expect(item.getAttribute("data-danger")).toBe("true");
    expect(item.getAttribute("aria-keyshortcuts")).toBe("Delete");
    expect(text(item.querySelector('[data-slot$="shortcut"]')!)).toBe("Del");
    expect(item.querySelector('[data-slot="menu-icon"] svg')).not.toBeNull();
  });

  test("a History remote label opens the same menu, and X1 there starts the review of that ref", async () => {
    const world = deleteWorld({ oids: [oid(1), oid(2), oid(3)], remoteLabels: true });
    const double = await mountWorkbench(workbench, world);
    const chip = [...document.querySelectorAll<HTMLElement>('[data-slot="row-labels"] .chip[data-kind="remote"]')].find((c) => text(c) === "origin/feature");
    expect(chip).toBeDefined();
    await contextMenu(chip!);
    expect(openMenuItems().map(itemLabel)).toContain("Delete remote branch…");
    await click(openMenuItems().find((i) => itemLabel(i) === "Delete remote branch…")!);
    expect(syncReviews(double)).toEqual([{ action: "delete-remote-branch", ref: "refs/remotes/origin/feature" }]);
    expect(double.count("reviewWorkbench")).toBe(0);
  });

  test("Del on a remote-tracking row starts the review and never the 004 delete", async () => {
    const double = await mountWorkbench(workbench, deleteWorld());
    await del("origin/feature");
    expect(syncReviews(double)).toEqual([{ action: "delete-remote-branch", ref: "refs/remotes/origin/feature" }]);
    expect(double.count("reviewWorkbench")).toBe(0);
  });

  test("during a merge, Del states the existing blocked reason and starts no review", async () => {
    const double = await mountWorkbench(workbench, deleteWorld({ operationState: "merging" }));
    await del("origin/feature");
    expect(text(footer())).toContain("A merge, a rebase, a cherry-pick, or a revert is in progress.");
    expect(double.count("reviewSync")).toBe(0);
  });

  // T022 map gap: the unavailable X1 in the menu of a remote-tracking row.
  test("during a merge, X1 in the menu stays focusable, is aria-disabled, states the blocked reason as the other items do, and a click starts no review", async () => {
    const double = await mountWorkbench(workbench, deleteWorld({ operationState: "merging" }));
    await contextMenu(await sidebarRow("origin/feature"));
    const items = openMenuItems();
    const x1 = items.find((i) => itemLabel(i) === "Delete remote branch…")!;
    const create = items.find((i) => itemLabel(i) === "Create branch here…")!;
    const reasonOf = (item: HTMLElement) => {
      const id = item.getAttribute("aria-describedby");
      return id === null ? null : text(document.getElementById(id)!);
    };
    expect(x1.getAttribute("aria-disabled")).toBe("true");
    await act(async () => x1.focus());
    expect(document.activeElement).toBe(x1);
    expect(reasonOf(x1)).toBe("A merge, a rebase, a cherry-pick, or a revert is in progress. Finish it with Mark resolved and the actions in the Notices band.");
    expect(reasonOf(x1)).toBe(reasonOf(create));
    const shown = (item: HTMLElement) => item.querySelector<HTMLElement>('[data-slot="menu-reason"]')?.hidden ?? null;
    expect(shown(x1)).not.toBeNull();
    expect(shown(x1)).toBe(shown(create));
    await click(x1);
    expect(double.count("reviewSync")).toBe(0);
  });

  test("the trust ask of the review names push", async () => {
    const double = await mountWorkbench(workbench, deleteWorld());
    await del("origin/feature");
    await answer(double.pending("reviewSync"), { requestId: fixtureId(0x5ff), state: "rejected", code: "TRUST_REQUIRED" });
    expect(double.pending("approveTrust")!.args[1]).toEqual({ action: "push" });
  });
});

describe("remote confirmation (plan D2, FR-006, SC-008)", () => {
  test("the alert dialog states X2, X3, X4, the list named X30, X5, and X7, with X8 after Cancel", async () => {
    const { dialog } = await remoteDialog(plan(150));
    expect(dialog).not.toBeNull();
    expect(text(document.getElementById(dialog.getAttribute("aria-labelledby")!)!)).toBe("Delete the remote branch origin/feature?");
    expect(text(dialog)).toContain("Git deletes refs/heads/feature on origin, and the remote-tracking branch origin/feature here.");
    expect([...dialog.querySelectorAll("code")].map((c) => text(c))).toContain("refs/heads/feature");
    expect(text(dialog)).toContain("150 commits are on no other branch, tag, or remote-tracking branch here:");
    const list = dialog.querySelector<HTMLElement>('ul[aria-label="Commits only on origin/feature"]')!;
    expect(list).not.toBeNull();
    expect(list.querySelectorAll("li")).toHaveLength(100);
    expect([...list.querySelector("li")!.children].map((c) => text(c))).toEqual([oid(0x100).slice(0, 12), "Sample change 1"]);
    expect(text(dialog)).toContain("and 50 more commits");
    expect(text(dialog)).toContain("Other people can lose work. The delete stops if origin/feature changed since the last fetch.");
    expect([...dialog.querySelectorAll("button")].map((b) => text(b))).toEqual(["Cancel", "Delete remote branch"]);
    expect(button("Delete remote branch", dialog).getAttribute("data-danger")).toBe("true");
  });

  test("one commit takes the singular X4 and the list; a count of 0 states X6 and shows no list", async () => {
    let { dialog } = await remoteDialog(plan(1));
    expect(text(dialog)).toContain("1 commit is on no other branch, tag, or remote-tracking branch here:");
    expect(dialog.querySelectorAll('ul[aria-label="Commits only on origin/feature"] li')).toHaveLength(1);
    await unmountAll();
    ({ dialog } = await remoteDialog(plan(0)));
    expect(text(dialog)).toContain("Another branch, tag, or remote-tracking branch here holds every commit of origin/feature.");
    expect(dialog.querySelector("ul")).toBeNull();
    expect(text(dialog)).not.toContain("more commit");
  });

  test("a count above 999 groups its digits in X4 and in the line of the commits that the list leaves out", async () => {
    const { dialog } = await remoteDialog(plan(1334));
    expect(text(dialog)).toContain("1,334 commits are on no other branch, tag, or remote-tracking branch here:");
    expect(text(dialog)).toContain("and 1,234 more commits");
  });

  test("Cancel has the first focus; no default button: no form, no submit button, no access key", async () => {
    const { dialog } = await remoteDialog();
    expect(document.activeElement).toBe(button("Cancel", dialog));
    expectChromiumFocus(document.activeElement);
    expect(dialog.querySelector("form")).toBeNull();
    expect(dialog.querySelector('[type="submit"]')).toBeNull();
    expect(dialog.querySelector("[accesskey]")).toBeNull();
  });

  test("Enter on the dialog and on Cancel, then Escape, start no delete", async () => {
    const { double, dialog } = await remoteDialog();
    await press(dialog, "Enter");
    expect(double.count("sync")).toBe(0);
    await press(button("Cancel", dialog), "Enter");
    await press(document.activeElement ?? document.body, "Escape");
    expect(alertDialog()).toBeNull();
    expect(double.count("sync")).toBe(0);
  });

  test("Escape closes the dialog and starts no delete", async () => {
    const { double } = await remoteDialog();
    await press(document.activeElement!, "Escape");
    expect(alertDialog()).toBeNull();
    expect(double.count("sync")).toBe(0);
  });

  test("X8 sends sync with the reviewed sync token", async () => {
    const { run } = await confirmRemote();
    expect(run.args[1]).toEqual({ syncReviewToken: SYNC_TOKEN, start: true });
    expect(alertDialog()).toBeNull();
  });

  test("a long name wraps in the dialog and keeps its full text", async () => {
    const { dialog } = await remoteDialog();
    const title = document.getElementById(dialog.getAttribute("aria-labelledby")!)!;
    expect(title.className).toContain("[overflow-wrap:anywhere]");
    expect(title.className).not.toContain("truncate");
  });

  test("a cut commit subject keeps its full text in the tooltip and in the list item", async () => {
    const { dialog } = await remoteDialog();
    const item = dialog.querySelector('ul[aria-label="Commits only on origin/feature"] li')!;
    const subject = [...item.querySelectorAll<HTMLElement>("span")].find((s) => text(s) === "Sample change 1")!;
    expect(subject.className).toContain("truncate");
    expect(text(item)).toContain("Sample change 1");
    expect(subject.hasAttribute("title")).toBe(false);
    expect(await hoverTooltip(subject)).toEqual(["Sample change 1"]);
  });
});

// T017 dev check against the approved boards Local-checked and Local-refused.
describe("local dialog marks (plan D3, boards Local-checked and Local-refused)", () => {
  const X7 = "Other people can lose work. The delete stops if origin/feature changed since the last fetch.";
  const iconOf = (scope: Element) => [...scope.querySelectorAll("p")].find((p) => text(p) === X7)?.querySelector("svg")?.getAttribute("class") ?? null;
  async function checkedLocal(answerWith: unknown) {
    const double = await mountWorkbench(workbench, deleteWorld());
    await del("feature");
    await click(document.querySelector<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')!);
    await answer(double.pending("reviewSync"), answerWith as never);
    return document.querySelector<HTMLElement>('[role="dialog"]')!;
  }

  test("the X7 notice of the checked plan has the icon of the remote dialog X7 notice", async () => {
    const remoteIcon = iconOf((await remoteDialog()).dialog);
    unmountAll();
    const localIcon = iconOf(await checkedLocal(reviewed(plan(2, 2, true))));
    expect(remoteIcon).not.toBeNull();
    expect(localIcon).toBe(remoteIcon);
  });

  test("a refusal under the check box has the danger icon of the commit menu refusals", async () => {
    const dialog = await checkedLocal(refused("SYNC_UNAVAILABLE", { reason: "default-branch", remote: "origin" }));
    const icon = dialog.querySelector('[role="alert"] svg')!.getAttribute("class")!.split(" ");
    expect(icon).toEqual(expect.arrayContaining(["text-removed", "size-(--icon-size)", "mt-px"]));
  });

  test("T027: the remote-helper refusal under the check box states X31", async () => {
    const dialog = await checkedLocal(refused("SYNC_UNAVAILABLE", { reason: "remote-helper" }));
    expect(text(dialog.querySelector('[role="alert"]')!)).toBe(X31);
  });
});

// Feature 011 T027, spec FR-006, plan D13: X7h for an `http://` or `https://` push URL, else X7. The plan URL is the redacted push URL.
const X7 = "Other people can lose work. The delete stops if origin/feature changed since the last fetch.";
const X7H = `${X7} Over a dumb HTTP server, Git cannot check this.`;
const WARNING_CASES: [string, string, string][] = [
  ["an https:// URL", "https://example.test/r.git", X7H],
  ["an http:// URL", "http://example.test/r.git", X7H],
  ["an https:// URL with redacted user information", "https://<redacted>@example.test/r.git", X7H],
  ["a file path URL", "C:\\repos\\r.git", X7],
  ["an ssh:// URL", "ssh://example.test/r.git", X7],
  ["an scp URL", "git@example.test:r.git", X7],
];
const warningsOf = (scope: Element) => [...scope.querySelectorAll("p")].map(text).filter((t) => t.startsWith("Other people can lose work."));
const withUrl = (p: ReturnType<typeof plan>, url: string) => ({ ...p, destination: { ...p.destination, url } });

describe("T027 remote confirmation warning (spec FR-006, plan D13 X7 and X7h)", () => {
  for (const [label, url, expected] of WARNING_CASES) {
    test(`${label} shows ${expected === X7H ? "X7h" : "X7"}`, async () => {
      const { dialog } = await remoteDialog(withUrl(plan(3), url));
      expect(warningsOf(dialog)).toEqual([expected]);
    });
  }
});

describe("refusals (plan D4, FR-004, SC-011)", () => {
  const names = { tracking: "origin/feature", branch: "feature" };
  // Contract Δ3: the service sends `remote` exactly with these two reasons. The second remote name proves that the text takes it from the refusal.
  const X13 = "origin/feature is the default branch of origin. Arbareto does not delete the default branch of a remote.";
  const X14 = "Arbareto cannot tell the default branch of origin. Fetch origin, or run git remote set-head origin --auto, then try again.";
  const cases: [string, string, Record<string, unknown>, string][] = [
    ["X13 default-branch", "SYNC_UNAVAILABLE", { reason: "default-branch", remote: "origin" }, X13],
    ["X14 default-unknown", "SYNC_UNAVAILABLE", { reason: "default-unknown", remote: "origin" }, X14],
    ["X13 with the remote of the refusal", "SYNC_UNAVAILABLE", { reason: "default-branch", remote: "fork" }, "origin/feature is the default branch of fork. Arbareto does not delete the default branch of a remote."],
    ["X14 with the remote of the refusal", "SYNC_UNAVAILABLE", { reason: "default-unknown", remote: "fork" }, "Arbareto cannot tell the default branch of fork. Fetch fork, or run git remote set-head fork --auto, then try again."],
    ["X14 with a remote name that a shell reads", "SYNC_UNAVAILABLE", { reason: "default-unknown", remote: "x&calc&" }, "Arbareto cannot tell the default branch of x&calc&. Fetch x&calc&, then try again."],
    ["X15 no-remote-branch", "SYNC_UNAVAILABLE", { reason: "no-remote-branch" }, "No fetch refspec of exactly one remote maps origin/feature to a remote branch, so Arbareto cannot name it."],
    ["X16 not-upstream", "SYNC_UNAVAILABLE", { reason: "not-upstream" }, "origin/feature is no longer the upstream of feature. Close this dialog, then try again."],
    ["X31 remote-helper", "SYNC_UNAVAILABLE", { reason: "remote-helper" }, X31],
    ["X17 UNKNOWN_TARGET", "UNKNOWN_TARGET", {}, "origin/feature no longer exists here."],
    ["the REASONS text of current-branch", "WORKBENCH_UNAVAILABLE", { reason: "current-branch" }, "You cannot delete the current branch. Switch to another branch first."],
    ["the REASONS text of other-worktree", "WORKBENCH_UNAVAILABLE", { reason: "other-worktree", worktree: "C:\\wt\\x" }, "The worktree C:\\wt\\x holds this branch. Open that worktree, or remove it first."],
    ["the fallback of push-urls", "SYNC_UNAVAILABLE", { reason: "push-urls" }, "The action did not start: SYNC_UNAVAILABLE push-urls."],
    ["the fallback of mirror", "SYNC_UNAVAILABLE", { reason: "mirror" }, "The action did not start: SYNC_UNAVAILABLE mirror."],
    ["the fallback of unknown-operation", "SYNC_UNAVAILABLE", { reason: "unknown-operation" }, "The action did not start: SYNC_UNAVAILABLE unknown-operation."],
    ["the fallback of OPERATION_IN_PROGRESS", "OPERATION_IN_PROGRESS", {}, "The action did not start: OPERATION_IN_PROGRESS."],
  ];
  for (const [label, code, result, expected] of cases) {
    test(`${label} gives its text`, () => {
      expect(remoteRefusalText(refused(code, result) as never, names)).toBe(expected);
    });
  }

  for (const [code, result, expected] of [
    ["SYNC_UNAVAILABLE", { reason: "default-branch", remote: "origin" }, X13],
    ["SYNC_UNAVAILABLE", { reason: "default-unknown", remote: "origin" }, X14],
    ["SYNC_UNAVAILABLE", { reason: "no-remote-branch" }, "No fetch refspec of exactly one remote maps origin/feature to a remote branch, so Arbareto cannot name it."],
    ["UNKNOWN_TARGET", {}, "origin/feature no longer exists here."],
    ["SYNC_UNAVAILABLE", { reason: "push-urls" }, "The action did not start: SYNC_UNAVAILABLE push-urls."],
  ] as const) {
    test(`Del with the refusal ${code} ${"reason" in result ? result.reason : ""} states its text in the status bar and opens no dialog`, async () => {
      const double = await mountWorkbench(workbench, deleteWorld());
      await del("origin/feature");
      await answer(double.pending("reviewSync"), refused(code, result));
      expect(text(footer())).toContain(expected);
      expect(alertDialog()).toBeNull();
      expect(double.count("sync")).toBe(0);
    });
  }

  // Board 11 (user approval): the refusal of Del on a remote row shows in the refusal slot with its icon, never in the 004 notice slot.
  const statusSlots = () => [...footer().querySelectorAll<HTMLElement>('[role="status"]')];
  test("Del with the refusal X13 shows it in the refusal slot with its icon, and only there", async () => {
    const double = await mountWorkbench(workbench, deleteWorld());
    await del("origin/feature");
    await answer(double.pending("reviewSync"), refused("SYNC_UNAVAILABLE", { reason: "default-branch", remote: "origin" }));
    const holding = statusSlots().filter((s) => text(s).includes(X13));
    expect(holding).toHaveLength(1);
    expect(holding[0]!.querySelector("svg")).not.toBeNull();
  });

  test("T027: Del with the refusal remote-helper shows X31 in the refusal slot with its icon and opens no dialog", async () => {
    const double = await mountWorkbench(workbench, deleteWorld());
    await del("origin/feature");
    await answer(double.pending("reviewSync"), refused("SYNC_UNAVAILABLE", { reason: "remote-helper" }));
    const holding = statusSlots().filter((s) => text(s).includes(X31));
    expect(holding).toHaveLength(1);
    expect(holding[0]!.querySelector("svg")).not.toBeNull();
    expect(alertDialog()).toBeNull();
    expect(double.count("sync")).toBe(0);
  });

  test("a later delete clears the old refusal, so its outcome line shows in full", async () => {
    const double = await mountWorkbench(workbench, deleteWorld());
    await del("origin/feature");
    await answer(double.pending("reviewSync"), refused("SYNC_UNAVAILABLE", { reason: "default-branch", remote: "origin" }));
    await del("origin/feature");
    await answer(double.pending("reviewSync"), reviewed(plan(3)));
    await click(button("Delete remote branch", alertDialog()!));
    await answer(double.pending("sync")!, ended("succeeded", { push: push("deleted") }));
    expect(text(footer())).not.toContain(X13);
    const outcome = statusSlots().find((s) => text(s).includes("Deleted the remote branch origin/feature."));
    expect(outcome?.className.split(" ")).not.toContain("sr-only");
  });
});

describe("run steps and outcomes (plan D6, D7, FR-008, FR-012, FR-013)", () => {
  test("the step text is X19 for sync-push and X28 for sync-delete-local", async () => {
    const { run } = await confirmCombined();
    await progress(run, "sync-push");
    expect(text(footer())).toContain("Deleting the remote branch on origin…");
    await progress(run, "sync-delete-local");
    expect(text(footer())).toContain("Deleting feature…");
    expect(text(footer())).not.toContain("Deleting the remote branch on origin…");
  });

  const remoteOnly: [string, ReturnType<typeof ended>, string][] = [
    ["deleted gives X20", ended("succeeded", { push: push("deleted") }), "Deleted the remote branch origin/feature."],
    ["a stale lease gives X22", ended("failed", { push: push("rejected", "stale info"), reason: "stale-lease", remedy: X27 }, "PUSH_REJECTED"), "Git deleted nothing: stale info. origin/feature changed on origin since the last fetch. Fetch origin, then try again."],
    ["a stale lease with a no-delete reason gives X22 with Git's reason", ended("failed", { push: push("rejected", "remote does not support deleting refs"), reason: "stale-lease", remedy: X27 }, "PUSH_REJECTED"), "Git deleted nothing: remote does not support deleting refs. origin/feature changed on origin since the last fetch. Fetch origin, then try again."],
    ["a stale lease without a reason text gives X22 with its period", ended("failed", { push: push("rejected"), reason: "stale-lease", remedy: X27 }, "PUSH_REJECTED"), "Git deleted nothing. origin/feature changed on origin since the last fetch. Fetch origin, then try again."],
    ["a stale lease with an empty reason text gives X22 without a reason", ended("failed", { push: push("rejected", ""), reason: "stale-lease", remedy: X27 }, "PUSH_REJECTED"), "Git deleted nothing. origin/feature changed on origin since the last fetch. Fetch origin, then try again."],
    ["the gone recovery gives X23", ended("succeeded", { push: push("rejected", "stale info"), reason: "stale-lease", remoteGone: true }), "origin lists no branch feature. Arbareto deleted the remote-tracking branch origin/feature."],
    ["a [rejected] line with reason rejected gives the 003 push text, not E2", ended("failed", { push: push("rejected", "stale info"), reason: "rejected" }, "PUSH_REJECTED"), "Delete remote branch did not complete: PUSH_REJECTED rejected: stale info"],
    ["a [rejected] line with reason rejected and an empty reason text gives E5 without a reason", ended("failed", { push: push("rejected", ""), reason: "rejected" }, "PUSH_REJECTED"), "Delete remote branch did not complete: PUSH_REJECTED rejected"],
    ["remote-rejected gives E2", ended("failed", { push: push("remote-rejected", "pre-receive hook declined"), reason: "remote-rejected" }, "PUSH_REJECTED"), "Rejected by the remote: pre-receive hook declined."],
    ["remote-rejected without a reason text gives E2 with its period", ended("failed", { push: push("remote-rejected"), reason: "remote-rejected" }, "PUSH_REJECTED"), "Rejected by the remote."],
    ["remote-rejected with an empty reason text gives E2 without a reason", ended("failed", { push: push("remote-rejected", ""), reason: "remote-rejected" }, "PUSH_REJECTED"), "Rejected by the remote."],
    ["remote-failure gives E2", ended("failed", { push: push("remote-failure", "remote unpack failed"), reason: "remote-failure" }, "PUSH_REJECTED"), "Rejected by the remote: remote unpack failed."],
    ["a failed push gives E3", ended("failed", { push: push("none"), remedy: { text: "This command runs the step in a terminal.", command: "& git push" } }, "GIT_FAILED"), "Delete remote branch did not complete: GIT_FAILED"],
    ["Cancel gives E4", ended("canceled", { push: push("none") }), "Delete remote branch canceled. The remote can hold this push. Fetch to see the remote state."],
  ];
  for (const [label, response, expected] of remoteOnly) {
    test(`remote only: ${label}`, async () => {
      const { run } = await confirmRemote();
      await answer(run, response);
      expect(text(footer())).toContain(expected);
      expect(text(footer())).not.toContain("feature stays.");
    });
  }
  test("remote only: E5 with an empty reason text has no reason tail", async () => {
    const { run } = await confirmRemote();
    await answer(run, ended("failed", { push: push("rejected", ""), reason: "rejected" }, "PUSH_REJECTED"));
    expect(text(footer())).not.toContain("PUSH_REJECTED rejected:");
  });

  const combined: [string, ReturnType<typeof ended>, string][] = [
    ["both deleted give X21", ended("succeeded", { push: push("deleted") }), "Deleted feature and the remote branch origin/feature."],
    ["a failed local write gives X24", ended("failed-with-effects", { push: push("deleted"), localNotDeleted: true }, "GIT_FAILED"), "Deleted the remote branch origin/feature. feature stays."],
    ["a stale lease gives X22 and X25", ended("failed", { push: push("rejected", "stale info"), reason: "stale-lease", remedy: X27 }, "PUSH_REJECTED"), "Git deleted nothing: stale info. origin/feature changed on origin since the last fetch. Fetch origin, then try again. feature stays."],
    ["the gone recovery gives X23 and X26", ended("succeeded", { push: push("rejected", "stale info"), reason: "stale-lease", remoteGone: true }), "origin lists no branch feature. Arbareto deleted the remote-tracking branch origin/feature. Deleted the local branch feature."],
    ["the gone recovery and a failed local write give X23 and X25", ended("failed-with-effects", { push: push("rejected", "stale info"), reason: "stale-lease", remoteGone: true, localNotDeleted: true }, "GIT_FAILED"), "origin lists no branch feature. Arbareto deleted the remote-tracking branch origin/feature. feature stays."],
    ["a [rejected] line with reason rejected gives the 003 push text and X25", ended("failed", { push: push("rejected", "stale info"), reason: "rejected" }, "PUSH_REJECTED"), "Delete remote branch did not complete: PUSH_REJECTED rejected: stale info. feature stays."],
    ["remote-rejected gives E2 and X25", ended("failed", { push: push("remote-rejected", "pre-receive hook declined"), reason: "remote-rejected" }, "PUSH_REJECTED"), "Rejected by the remote: pre-receive hook declined. feature stays."],
    ["remote-rejected without a reason text gives E2 and X25", ended("failed", { push: push("remote-rejected"), reason: "remote-rejected" }, "PUSH_REJECTED"), "Rejected by the remote. feature stays."],
    ["a failed push gives E3 and X25", ended("failed", { push: push("none") }, "GIT_FAILED"), "Delete remote branch did not complete: GIT_FAILED. feature stays."],
    ["Cancel gives E4 and X25", ended("canceled", { push: push("none") }), "Delete remote branch canceled. The remote can hold this push. Fetch to see the remote state. feature stays."],
  ];
  for (const [label, response, expected] of combined) {
    test(`combined: ${label}`, async () => {
      const { run } = await confirmCombined();
      await answer(run, response);
      expect(text(footer())).toContain(expected);
    });
  }

  // The service sets `localNotDeleted` from the refs it reads after the run. A failed section removal after the ref delete leaves effects without it.
  for (const [label, result] of [
    ["deleted", { push: push("deleted") }],
    ["gone", { push: push("rejected", "stale info"), reason: "stale-lease", remoteGone: true }],
  ] as const) {
    test(`combined: failed-with-effects after ${label} without localNotDeleted shows the generic effects line, no success text`, async () => {
      const { run } = await confirmCombined();
      await answer(run, ended("failed-with-effects", result, "GIT_FAILED"));
      expect(text(footer())).toContain("Delete remote branch did not complete and left effects: GIT_FAILED");
      expect(text(footer())).not.toContain("Deleted feature and the remote branch");
      expect(text(footer())).not.toContain("Deleted the local branch feature.");
      expect(text(footer())).not.toContain("Arbareto deleted the remote-tracking branch");
    });
  }

  test("the details area has the heading X29 and shows the remedy X27 of a stale lease", async () => {
    const { run } = await confirmRemote();
    await answer(run, ended("failed", { push: push("rejected", "stale info"), reason: "stale-lease", remedy: X27 }, "PUSH_REJECTED"));
    await click(button("Show details"));
    const area = document.querySelector<HTMLElement>('section[data-slot="status-area"]')!;
    expect(text(area.querySelector("h2")!)).toBe("Delete remote branch details");
    expect(text(area)).toContain(X27.text);
    expect(text(area)).toContain(X27.command);
    expect(buttons("Copy command", area)).toHaveLength(1);
  });

  test("a cut status-bar line keeps its full text in a tooltip and in its accessible name", async () => {
    const prototype = HTMLElement.prototype as unknown as Record<string, unknown>;
    const saved = ["scrollWidth", "clientWidth"].map((key) => [key, Object.getOwnPropertyDescriptor(prototype, key)] as const);
    Object.defineProperty(prototype, "scrollWidth", { configurable: true, get: () => 900 });
    Object.defineProperty(prototype, "clientWidth", { configurable: true, get: () => 300 });
    try {
      const { run } = await confirmCombined();
      await answer(run, ended("succeeded", { push: push("rejected", "stale info"), reason: "stale-lease", remoteGone: true }));
      const full = "origin lists no branch feature. Arbareto deleted the remote-tracking branch origin/feature. Deleted the local branch feature.";
      const line = [...footer().querySelectorAll<HTMLElement>('[role="status"]')].find((e) => text(e) === full)!;
      expect(line).toBeDefined();
      expect(line.getAttribute("aria-label")).toBe(full);
      expect(line.hasAttribute("title")).toBe(false);
      expect(await hoverTooltip(line)).toEqual([full]);
    } finally {
      for (const [key, descriptor] of saved) {
        if (descriptor === undefined) delete prototype[key];
        else Object.defineProperty(prototype, key, descriptor);
      }
    }
  });
});
