// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { answer, button, buttons, click, createWorld, expectChromiumFocus, mountWorkbench, oid, press, settle, succeeded, text, unmountAll } from "./sync-fake";
import { fixtureId } from "./bridge-contract";

// tasks.md T059 (feature 003). Spec FR-014 to FR-016. Plan D4. Data-model §3, §5. Contract Δ3 `reviewSync` (`needsDestination`).

printOrigin("../../src/frontend/sync/PushPanel.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const { createRoot } = await import("react-dom/client");
const workbench = await import("../../src/frontend/app/Workbench");
const { PushPanel } = await import("../../src/frontend/sync/PushPanel");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
const panels: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of panels.splice(0)) await dispose();
  await unmountAll();
});

const NO_UPSTREAM = { name: "feature/x", objectId: oid(1), upstream: null, upstreamObjectId: null, track: { state: "none" as const }, current: true };
const panelPlan = (fields: Record<string, unknown> = {}) => ({ remotes: ["origin", "backup"], prefill: null, setUpstream: true, upstreamRebase: false, ...fields });
const panel = () => document.querySelector<HTMLElement>('section[data-slot="push-panel"]');
const radios = () => [...panel()!.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
const branchField = () => panel()!.querySelector<HTMLInputElement>('input[type="text"]')!;
const setUpstream = () => panel()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;

async function renderPanel(plan = panelPlan(), branch = "feature/x") {
  const pushes: unknown[] = [];
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<PushPanel branch={branch} plan={plan as never} onPush={(choice) => void pushes.push(choice)} onCancel={() => {}} />));
  panels.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  return { pushes };
}

describe("push panel (FR-016)", () => {
  test("it lists the remotes with a choice, defaults the remote branch to the local name, and selects Set upstream with its configuration text", async () => {
    const p = await renderPanel();
    expect(radios().map((r) => r.value)).toEqual(["origin", "backup"]);
    expect(radios().find((r) => r.checked)?.value).toBe("origin");
    expect(branchField().value).toBe("feature/x");
    expect(setUpstream().checked).toBe(true);
    expect(text(panel()!)).toContain("Writes branch.feature/x.remote and .merge for origin/feature/x.");
    expect(text(panel()!)).toContain("Destination: refs/heads/feature/x on origin");
    expect(p.pushes).toEqual([]);
  });

  test("the Set upstream note names .rebase when upstreamRebase is true, and ends after the keys without a remote", async () => {
    await renderPanel(panelPlan({ remotes: ["backup", "second"], upstreamRebase: true }));
    expect(text(panel()!)).toContain("Writes branch.feature/x.remote, .merge, and .rebase.");
    await act(async () => radios()[0]!.click());
    expect(text(panel()!)).toContain("Writes branch.feature/x.remote, .merge, and .rebase for backup/feature/x.");
  });

  test("the remote branch field has a name and no autocomplete, and only the legend names the remote group", async () => {
    await renderPanel();
    expect(branchField().name).not.toBe("");
    expect(branchField().getAttribute("autocomplete")).toBe("off");
    expect(panel()!.querySelector('[aria-label="Remote"]')).toBeNull();
    expect(text(panel()!.querySelector("legend")!)).toBe("Remote");
  });

  test("a branch with an upstream shows Set upstream not selected, and the prefill fills the destination", async () => {
    await renderPanel(panelPlan({ remotes: ["origin"], prefill: { remote: "origin", ref: "refs/heads/release/2.9" }, setUpstream: false }), "release/2.9");
    expect(setUpstream().checked).toBe(false);
    expect(branchField().value).toBe("release/2.9");
  });

  test("Push starts only at the explicit start and sends the chosen destination", async () => {
    const p = await renderPanel();
    expect([...panel()!.querySelectorAll("form button")].map((b) => text(b))).toEqual(["Cancel", "Push"]);
    await act(async () => radios()[1]!.click());
    await click(button("Push", panel()!));
    expect(p.pushes).toEqual([{ remote: "backup", branch: "feature/x", setUpstream: true }]);
  });
});

describe("push flow (FR-014 to FR-016)", () => {
  test("a push without a destination opens the panel and starts no sync until the explicit start", async () => {
    const world = createWorld({ branches: [NO_UPSTREAM], head: { state: "branch", target: "refs/heads/feature/x", oid: oid(1) }, remotes: [] });
    const double = await mountWorkbench(workbench, world);
    await click(button("Push"));
    expect(double.pending("reviewSync")!.args[1]).toEqual({ action: "push", expectBranch: "refs/heads/feature/x" });
    await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin", "backup"], needsDestination: panelPlan() } }));
    expect(panel()).not.toBeNull();
    expect(double.count("sync")).toBe(0);
    await click(button("Push", panel()!));
    expect(double.pending("reviewSync")!.args[1]).toEqual({ action: "push", destination: { remote: "origin", branch: "feature/x", setUpstream: true }, expectBranch: "refs/heads/feature/x" });
    const destination = { remote: "origin", ref: "refs/heads/feature/x", trackingRef: null, url: "u", setUpstream: true, source: "panel" };
    await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin"], destination }, syncReviewToken: fixtureId(0x101) }));
    expect(double.pending("sync")!.args[1]).toEqual({ syncReviewToken: fixtureId(0x101), start: true });
    expect(panel()).toBeNull();
  });

  // Control: drop `expectBranch` in `sendReview` of `useSync`, and this case turns red.
  test("a branch switch outside Arbareto while the panel is open: the refusal shows the stale text, and no push runs", async () => {
    const world = createWorld({ branches: [NO_UPSTREAM], head: { state: "branch", target: "refs/heads/feature/x", oid: oid(1) }, remotes: [] });
    const double = await mountWorkbench(workbench, world);
    await click(button("Push"));
    await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin", "backup"], needsDestination: panelPlan() } }));
    await click(button("Push", panel()!));
    const review = double.pending("reviewSync")!;
    expect((review.args[1] as { expectBranch?: string }).expectBranch).toBe("refs/heads/feature/x");
    await answer(review, { requestId: fixtureId(0x532), state: "failed", code: "STALE_REVIEW" });
    expect(double.count("sync")).toBe(0);
    expect(text(document.querySelector("footer")!)).toContain("The repository changed before the action started. Arbareto changed nothing.");
  });

  test("a remote renamed while the panel is open: the refusal names the reason, and no push runs", async () => {
    const world = createWorld({ branches: [NO_UPSTREAM], head: { state: "branch", target: "refs/heads/feature/x", oid: oid(1) }, remotes: [] });
    const double = await mountWorkbench(workbench, world);
    await click(button("Push"));
    await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin", "backup"], needsDestination: panelPlan() } }));
    await click(button("Push", panel()!));
    await answer(double.pending("reviewSync"), { requestId: fixtureId(0x533), state: "failed", code: "SYNC_UNAVAILABLE", result: { reason: "remote-missing" } });
    expect(double.count("sync")).toBe(0);
    expect(text(document.querySelector("footer")!)).toContain("SYNC_UNAVAILABLE remote-missing");
  });

  test("focus moves into the panel when it opens, and back to the opener when it closes", async () => {
    const world = createWorld({ branches: [NO_UPSTREAM], head: { state: "branch", target: "refs/heads/feature/x", oid: oid(1) }, remotes: [] });
    const double = await mountWorkbench(workbench, world);
    const opener = button("Push");
    await act(async () => opener.focus());
    await click(opener);
    await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin", "backup"], needsDestination: panelPlan() } }));
    expect(panel()!.contains(document.activeElement)).toBe(true);
    // This Escape ends an IME composition in the branch field.
    await press(panel()!.querySelector('input[name="remoteBranch"]')!, "Escape", { isComposing: true });
    expect(panel() !== null).toBe(true);
    await press(document.activeElement!, "Escape");
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  // Control: drop the `headTarget` check of the panel in `useSync`, and both cases turn red.
  // The focus call on a hidden element does nothing in Chromium.
  for (const view of ["History", "Commit"])
    test(`${view} view: the panel closes when the app reads another branch, sends no push, and keeps the focus on a shown control`, async () => {
      const world = createWorld({ branches: [NO_UPSTREAM], head: { state: "branch", target: "refs/heads/feature/x", oid: oid(1) }, remotes: [] });
      const double = await mountWorkbench(workbench, world);
      const inCommitView = view === "Commit";
      if (inCommitView) await click(document.querySelector<HTMLElement>('header button[aria-label^="Commit:"]')!);
      const opener = inCommitView ? document.querySelector("textarea")! : button("Push");
      await act(async () => opener.focus());
      // `click` moves no focus here, so the opener keeps it.
      await click(button("Push"));
      await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin", "backup"], needsDestination: panelPlan() } }));
      expect(panel()!.contains(document.activeElement)).toBe(true);
      const hidden: Element[] = [];
      const focus = HTMLElement.prototype.focus;
      const spy = spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement, options?: FocusOptions) {
        if (this.closest("[hidden]") === null) focus.call(this, options);
        else hidden.push(this);
      });
      try {
        world.head = { state: "branch", target: "refs/heads/main", oid: oid(1) };
        world.branches = [{ ...NO_UPSTREAM, current: false }, { ...NO_UPSTREAM, name: "main" }];
        await press(window, "F5");
        await settle();
      } finally {
        spy.mockRestore();
      }
      expect(panel() === null).toBe(true);
      expect(double.count("reviewSync")).toBe(1);
      expect([hidden.length, document.activeElement === opener]).toEqual([0, true]);
      expectChromiumFocus(document.activeElement);
    });

  // Control: drop the `head.current` compare before `setPanel` in `useSync`, and this case turns red.
  test("a branch switch that the app reads during the push review: no panel opens, and the stale text shows", async () => {
    const world = createWorld({ branches: [NO_UPSTREAM], head: { state: "branch", target: "refs/heads/feature/x", oid: oid(1) }, remotes: [] });
    const double = await mountWorkbench(workbench, world);
    await click(button("Push"));
    const review = double.pending("reviewSync");
    world.head = { state: "branch", target: "refs/heads/main", oid: oid(1) };
    world.branches = [{ ...NO_UPSTREAM, current: false }, { ...NO_UPSTREAM, name: "main" }];
    await press(window, "F5");
    await settle();
    await answer(review, succeeded({ action: "push", plan: { remotes: ["origin", "backup"], needsDestination: panelPlan() } }));
    expect([panel() === null, double.count("sync")]).toEqual([true, 0]);
    expect(text(document.querySelector("footer")!)).toContain("The repository changed before the action started. Arbareto changed nothing. Try again.");
  });

  test("the panel that closes by itself takes no focus from another control", async () => {
    const world = createWorld({ branches: [NO_UPSTREAM], head: { state: "branch", target: "refs/heads/feature/x", oid: oid(1) }, remotes: [] });
    const double = await mountWorkbench(workbench, world);
    await act(async () => button("Push").focus());
    await click(button("Push"));
    await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin", "backup"], needsDestination: panelPlan() } }));
    const other = button("Fetch");
    await act(async () => other.focus());
    world.head = { state: "detached", oid: oid(1) } as never;
    world.branches = [{ ...NO_UPSTREAM, current: false }];
    await press(window, "F5");
    await settle();
    expect([panel() === null, document.activeElement === other]).toEqual([true, true]);
  });

  test("the panel closes by itself after its opener left: the focus goes to the repository menu", async () => {
    const world = createWorld({ branches: [NO_UPSTREAM], head: { state: "branch", target: "refs/heads/feature/x", oid: oid(1) }, remotes: [] });
    const double = await mountWorkbench(workbench, world);
    const opener = document.body.appendChild(document.createElement("button"));
    await click(button("Push"));
    await act(async () => opener.focus());
    await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin", "backup"], needsDestination: panelPlan() } }));
    opener.remove();
    world.head = { state: "branch", target: "refs/heads/main", oid: oid(1) };
    world.branches = [{ ...NO_UPSTREAM, current: false }, { ...NO_UPSTREAM, name: "main" }];
    await press(window, "F5");
    await settle();
    expect(panel() === null).toBe(true);
    expectChromiumFocus(document.activeElement);
  });

  // T121 (001 FR-005): the Commit view hides the commit workspace while the push panel shows, so focus stays in the panel.
  test("T121: the Commit icon with the push panel open keeps focus in the panel, not on the body or in the hidden workspace", async () => {
    const world = createWorld({ branches: [NO_UPSTREAM], head: { state: "branch", target: "refs/heads/feature/x", oid: oid(1) }, remotes: [] });
    const double = await mountWorkbench(workbench, world);
    await click(button("Push"));
    await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin", "backup"], needsDestination: panelPlan() } }));
    expect(panel()!.contains(document.activeElement)).toBe(true);
    await click(document.querySelector<HTMLElement>('header button[aria-label^="Commit:"]')!);
    expect(document.querySelector('section[aria-label="Commit view"]')).not.toBeNull();
    expect(panel()!.contains(document.activeElement)).toBe(true);
    expectChromiumFocus(document.activeElement);
  });

  test("the push panel hides the commit panel, so the Commit-panel-ready mark waits until the panel closes (001 plan.md \"Marker and frame source\")", async () => {
    const world = createWorld({ branches: [NO_UPSTREAM], head: { state: "branch", target: "refs/heads/feature/x", oid: oid(1) }, remotes: [] });
    const double = await mountWorkbench(workbench, world);
    const mark = spyOn(performance, "mark");
    try {
      const count = () => mark.mock.calls.filter(([name]) => name === "arbareto:commit-panel-ready").length;
      await click(button("Push"));
      await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin", "backup"], needsDestination: panelPlan() } }));
      await click(document.querySelector<HTMLElement>('header button[aria-label^="Commit:"]')!);
      await settle();
      expect(count()).toBe(0);
      await press(document.activeElement!, "Escape");
      await settle();
      expect(panel()).toBeNull();
      expect(count()).toBe(1);
    } finally {
      mark.mockRestore();
    }
  });

  test("Rejected by the remote shows the remote message as plain text and offers no pull or force choice", async () => {
    const world = createWorld();
    const double = await mountWorkbench(workbench, world);
    await click(button("Push"));
    const destination = { remote: "origin", ref: "refs/heads/main", trackingRef: "refs/remotes/origin/main", url: "u", setUpstream: false, source: "push-default-branch" };
    await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin"], destination }, syncReviewToken: fixtureId(0x101) }));
    const message = "<b>protected branch hook declined</b>";
    await answer(double.pending("sync"), {
      requestId: "r",
      operationId: fixtureId(0x201),
      state: "failed",
      code: "PUSH_REJECTED",
      result: { action: "push", push: { status: "remote-rejected", oldObjectId: oid(9), newObjectId: oid(9), reasonText: message, lease: false, upstreamWritten: false, outputTail: "" } },
    });
    expect(text()).toContain("Rejected by the remote");
    expect(text()).toContain(message);
    expect(document.querySelector("b")).toBeNull();
    for (const label of ["Pull with rebase", "Pull with merge", "Force push with lease…"]) expect(buttons(label)).toHaveLength(0);
  });

  test("after a push, the toolbar counts show 0 ahead", async () => {
    const world = createWorld();
    const double = await mountWorkbench(workbench, world);
    await click(button("Push"));
    const destination = { remote: "origin", ref: "refs/heads/main", trackingRef: "refs/remotes/origin/main", url: "u", setUpstream: false, source: "push-default-branch" };
    await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin"], destination }, syncReviewToken: fixtureId(0x101) }));
    world.remotes = [{ name: "origin/main", objectId: oid(1) }];
    world.branches = world.branches.map((b) => ({ ...b, upstreamObjectId: oid(1), track: { state: "counts", ahead: 0, behind: 0 } }));
    world.refsDigest = "e".repeat(64);
    await answer(double.pending("sync"), { requestId: "r", operationId: fixtureId(0x201), state: "succeeded", result: { action: "push", push: { status: "pushed", oldObjectId: oid(9), newObjectId: oid(1), reasonText: null, lease: false, upstreamWritten: false, outputTail: "" } } });
    await settle();
    expect(text(document.querySelector('[data-slot="tracking-count"]')!)).toContain("0 ahead, 0 behind");
  });
});

// UX16 (user decision 2026-12-22): the plan of the push that ended names the destination.
const DESTINATION = { remote: "origin", ref: "refs/heads/main", trackingRef: "refs/remotes/origin/main", url: "u", setUpstream: false, source: "push-default-branch" };
const pushed = (status: string, fields: Record<string, unknown> = {}) => ({
  requestId: "r",
  operationId: fixtureId(0x201),
  state: "succeeded",
  result: { action: "push", push: { status, oldObjectId: oid(9), newObjectId: oid(1), reasonText: null, lease: false, upstreamWritten: false, upstreamNotSet: false, outputTail: "" } },
  ...fields,
});
const footer = () => text(document.querySelector("footer")!);

describe("the destination in the push outcome", () => {
  test.each([
    ["the remote branch", DESTINATION, "pushed", "Pushed to origin/main."],
    ["a remote branch with another name", { ...DESTINATION, ref: "refs/heads/trunk", trackingRef: "refs/remotes/origin/trunk" }, "pushed", "Pushed to origin/trunk."],
    ["a first push without a tracking ref", { ...DESTINATION, trackingRef: null, source: "panel" }, "created", "Pushed to origin/main."],
    ["an equal remote branch", DESTINATION, "up-to-date", "origin/main already has every commit."],
    ["an equal remote branch without a tracking ref", { ...DESTINATION, trackingRef: null }, "up-to-date", "origin/main already has every commit."],
    ["a ref that is no branch", { ...DESTINATION, ref: "refs/for/main", trackingRef: null, source: "remote-push-refspec" }, "pushed", "Push completed"],
    ["no destination in the plan", undefined, "pushed", "Push completed"],
  ] as [string, Record<string, unknown> | undefined, string, string][])("%s", async (_, destination, status, expected) => {
    const double = await mountWorkbench(workbench, createWorld());
    await click(button("Push"));
    await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin"], ...(destination === undefined ? {} : { destination }) }, syncReviewToken: fixtureId(0x101) }));
    await answer(double.pending("sync"), pushed(status));
    expect(footer()).toContain(expected);
  });
});

// 001 plan.md "Status area", Closing: the content clears when another repository opens.
describe("a push that ends after another repository opened", () => {
  const STDERR = "error: failed to push some refs\n";
  const REPO_A = "a".repeat(64);
  const openOther = async (double: Awaited<ReturnType<typeof mountWorkbench>>, id: string, worktreeKey: string) => {
    await press(window, "o", { ctrlKey: true });
    await answer(double.pending("chooseRepository"), succeeded({ repositoryId: id, generation: 1, worktreeKey }));
    await settle();
  };
  const start = async () => {
    const double = await mountWorkbench(workbench, createWorld());
    await click(button("Push"));
    const review = double.pending("reviewSync")!;
    const home = (review.args[0] as { repositoryId: string }).repositoryId;
    return { double, review, home };
  };
  const reviewed = () => succeeded({ action: "push", plan: { remotes: ["origin"], destination: DESTINATION }, syncReviewToken: fixtureId(0x101) });

  test.each([
    ["a success", pushed("pushed")],
    ["a failure with output", pushed("none", { state: "failed", code: "GIT_FAILED", result: { action: "push", push: { status: "none", oldObjectId: oid(9), newObjectId: oid(1), reasonText: null, lease: false, outputTail: STDERR } } })],
    ["a rejection", pushed("rejected", { state: "failed", code: "PUSH_REJECTED", result: { action: "push", push: { status: "rejected", oldObjectId: oid(9), newObjectId: oid(1), reasonText: null, lease: false, outputTail: STDERR } } })],
  ])("%s shows no line, no details, and no notice there", async (_, response) => {
    const { double, review } = await start();
    await answer(review, reviewed());
    const sync = double.pending("sync");
    await openOther(double, fixtureId(77), "b".repeat(64));
    const before = footer();
    await answer(sync, response);
    await settle();
    expect(footer()).toBe(before);
    expect(document.querySelector('section[data-slot="status-area"]') === null).toBe(true);
    expect(text()).not.toContain("Pull with rebase");
  });

  test("after the return to the first repository, no push runs or shows, and Push is available", async () => {
    const { double, review } = await start();
    await answer(review, reviewed());
    const sync = double.pending("sync");
    await openOther(double, fixtureId(77), "b".repeat(64));
    await answer(sync, pushed("pushed"));
    await openOther(double, fixtureId(78), REPO_A);
    expect(footer()).not.toContain("Push");
    const count = double.count("reviewSync");
    await click(button("Push"));
    expect(double.count("reviewSync")).toBe(count + 1);
  });

  test("a push that still runs at the return shows its outcome", async () => {
    const { double, review, home } = await start();
    await answer(review, reviewed());
    const sync = double.pending("sync");
    await openOther(double, fixtureId(77), "b".repeat(64));
    // The service keeps the repository ID while a mutation of that repository runs.
    await openOther(double, home, REPO_A);
    await answer(sync, pushed("pushed"));
    expect(footer()).toContain("Pushed to origin/main.");
  });

  test.each(["Push", "Pull", "Fetch"])("%s there runs while the push of the first repository still runs", async (name) => {
    const { double, review } = await start();
    await answer(review, reviewed());
    await openOther(double, fixtureId(77), "b".repeat(64));
    const count = double.count("reviewSync");
    await click(button(name));
    expect(double.count("reviewSync")).toBe(count + 1);
    const there = double.pending("reviewSync")!;
    expect((there.args[0] as { repositoryId: string }).repositoryId).toBe(fixtureId(77));
    // The service holds one lock for each common directory, so a linked worktree gets the typed refusal.
    await answer(there, { requestId: fixtureId(0x5ff), state: "rejected", code: "BUSY" });
    expect(footer()).toContain("BUSY");
  });

  const REJECTED = pushed("rejected", { state: "failed", code: "PUSH_REJECTED", result: { action: "push", push: { status: "rejected", oldObjectId: oid(9), newObjectId: oid(1), reasonText: "non-fast-forward", lease: false, upstreamWritten: false, upstreamNotSet: false, outputTail: STDERR } } });
  /** A push of the first repository that is rejected while another repository is open. Ends after the return. */
  const rejectedAway = async () => {
    const { double, review } = await start();
    await answer(review, reviewed());
    const sync = double.pending("sync");
    await openOther(double, fixtureId(77), "b".repeat(64));
    await answer(sync, REJECTED);
    expect(text()).not.toContain("Pull with rebase");
    // The push ended, so the service gives a new repository ID.
    await openOther(double, fixtureId(78), REPO_A);
    return double;
  };

  test("a rejection there shows its line and its notice after the first return only", async () => {
    const double = await rejectedAway();
    expect(footer()).toContain("Push");
    expect(text()).toContain("Pull with rebase");
    await openOther(double, fixtureId(79), "b".repeat(64));
    expect(footer()).not.toContain("Push");
    expect(text()).not.toContain("Pull with rebase");
    await openOther(double, fixtureId(80), REPO_A);
    expect(footer()).not.toContain("Push");
    expect(text()).not.toContain("Pull with rebase");
  });

  test("a stop on conflicts that the user saw does not come back", async () => {
    const double = await mountWorkbench(workbench, createWorld());
    await click(button("Pull"));
    await answer(double.pending("reviewSync"), succeeded({ action: "pull", plan: { remotes: ["origin"] }, syncReviewToken: fixtureId(0x102) }));
    await answer(double.pending("sync"), pushed("none", { state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", result: { action: "pull", integration: { state: "stopped", operation: "merging", unmerged: 2 } } }));
    expect(footer()).toContain("2 conflicted files");
    await openOther(double, fixtureId(77), "b".repeat(64));
    await openOther(double, fixtureId(78), REPO_A);
    expect(footer()).not.toContain("conflicted");
  });

  test("a dismissed notice does not come back", async () => {
    const double = await rejectedAway();
    await click(button("Dismiss notice"));
    await openOther(double, fixtureId(79), "b".repeat(64));
    await openOther(double, fixtureId(80), REPO_A);
    expect(footer()).not.toContain("Push");
    expect(text()).not.toContain("Pull with rebase");
  });

  test("a new push replaces the kept outcome", async () => {
    const double = await rejectedAway();
    await click(button("Push"));
    await answer(double.pending("reviewSync"), reviewed());
    await answer(double.pending("sync"), pushed("pushed"));
    await openOther(double, fixtureId(79), "b".repeat(64));
    await openOther(double, fixtureId(80), REPO_A);
    expect(footer()).not.toContain("Push");
    expect(text()).not.toContain("Pull with rebase");
  });

  test("a push that still runs shows again after the return", async () => {
    const { double, review, home } = await start();
    await answer(review, reviewed());
    const running = footer();
    expect(running).toContain("Push");
    await openOther(double, fixtureId(77), "b".repeat(64));
    expect(footer()).not.toContain("Push");
    await openOther(double, home, REPO_A);
    expect(footer()).toBe(running);
  });

  test("a force push review from Push options that ends there opens no question", async () => {
    const double = await mountWorkbench(workbench, createWorld());
    await click(button("Push options"));
    await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => text(i).startsWith("Force push with lease"))!);
    const review = double.pending("reviewSync")!;
    expect(review.args[1]).toEqual({ action: "force-push", expectBranch: "refs/heads/main" });
    await openOther(double, fixtureId(77), "b".repeat(64));
    await answer(review, succeeded({ action: "force-push", plan: { remotes: ["origin"], destination: DESTINATION, lease: { trackingRef: "refs/remotes/origin/main", expect: oid(9), count: 1, commits: [{ objectId: oid(9), subject: "Sample" }] } }, syncReviewToken: fixtureId(0x103) }));
    expect(document.querySelector('[role="dialog"], [role="alertdialog"]') === null).toBe(true);
    expect(double.count("sync")).toBe(0);
  });

  test("a review that ends there starts no push", async () => {
    const { double, review } = await start();
    await openOther(double, fixtureId(77), "b".repeat(64));
    await answer(review, reviewed());
    expect(double.count("sync")).toBe(0);
  });
});
