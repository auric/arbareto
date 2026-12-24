// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { answer, button, buttons, click, createWorld, mountWorkbench, oid, press, settle, snapshot, succeeded, text, unmountAll } from "./sync-fake";
import { fixtureId } from "./bridge-contract";

// tasks.md T060 (feature 003). Spec FR-023 to FR-026. Plan D5. Data-model §5. Contract Δ9 `PUSH_REJECTED`.

printOrigin("../../src/frontend/app/NoticeBand.tsx", import.meta.dir);
printOrigin("../../src/frontend/sync/ForcePushConfirm.tsx", import.meta.dir);
printOrigin("../../src/frontend/sync/PushNoticeRow.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(unmountAll);

const DESTINATION = { remote: "origin", ref: "refs/heads/main", trackingRef: "refs/remotes/origin/main", url: "u", setUpstream: false, source: "push-default-branch" };
const pushResult = (status: string, lease = false) => ({ status, oldObjectId: oid(9), newObjectId: oid(9), reasonText: status === "rejected" ? (lease ? "stale info" : "fetch first") : null, lease, upstreamWritten: false, outputTail: "" });
const band = () => document.querySelector('[data-slot="notice-band"]')!;
const bandButtons = () => [...band().querySelectorAll<HTMLElement>("button")].map((b) => b.getAttribute("aria-label") ?? text(b));
const REJECTED = "Push rejected. origin/main can hold commits that main does not have, so the push cannot fast-forward.";
const STALE = "The remote branch changed since the last fetch.";
const LEASE = { trackingRef: "refs/remotes/origin/main", expect: oid(9), count: 3, commits: [{ objectId: oid(21), subject: "Validate IDs" }, { objectId: oid(22), subject: "Retry posting" }, { objectId: oid(23), subject: null }] };

async function rejected(world = createWorld()) {
  const double = await mountWorkbench(workbench, world);
  await click(button("Push"));
  await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin"], destination: DESTINATION }, syncReviewToken: fixtureId(0x101) }));
  await answer(double.pending("sync"), { requestId: "r", operationId: fixtureId(0x201), state: "failed", code: "PUSH_REJECTED", result: { action: "push", push: pushResult("rejected") } });
  await settle();
  return { world, double };
}

describe("push-rejected notice (FR-023)", () => {
  test("the band row states the cause and offers Pull with rebase, Pull with merge, Fetch, and Force push with lease, in this order", async () => {
    await rejected();
    expect(text(band())).toContain(REJECTED);
    expect(bandButtons().filter((b) => b !== "Dismiss notice")).toEqual(["Pull with rebase", "Pull with merge", "Fetch", "Force push with lease…"]);
    const force = button("Force push with lease…", band());
    expect(force.querySelector("svg")).not.toBeNull();
    expect(band().querySelector('[aria-haspopup="menu"]')).toBeNull();
  });

  test("while the local record is the one from before the rejected push, a lease of 0 commits repeats the rejection; after a fetch it names Push", async () => {
    const { double } = await rejected();
    const force = async (expectOid: string) => {
      await click(button("Force push with lease…", band()));
      await answer(double.pending("reviewSync"), succeeded({ action: "force-push", plan: { remotes: ["origin"], destination: DESTINATION, lease: { ...LEASE, expect: expectOid, count: 0, commits: [] } }, syncReviewToken: fixtureId(0x102) }));
      await settle();
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(double.count("sync")).toBe(1);
      return text(document.querySelector("footer")!);
    };
    const USE_PUSH = "origin/main has no commits that a force push would remove. Use Push.";
    const old = await force(oid(9));
    expect(old).toContain(REJECTED);
    expect(old).not.toContain(USE_PUSH);
    expect(bandButtons()).toContain("Fetch");
    expect(await force(oid(8))).toContain(USE_PUSH);
  });

  test("the actions send the pull modes, the fetch of the push remote, and the force-push review", async () => {
    const { double } = await rejected();
    for (const [label, payload] of [
      ["Pull with rebase", { action: "pull", mode: "rebase", expectBranch: "refs/heads/main" }],
      ["Pull with merge", { action: "pull", mode: "merge", expectBranch: "refs/heads/main" }],
      ["Fetch", { action: "fetch", remote: "origin" }],
      ["Force push with lease…", { action: "force-push", expectBranch: "refs/heads/main" }],
    ] as const) {
      await click(button(label, band()));
      const review = double.pending("reviewSync")!;
      expect(review.args[1]).toEqual(payload);
      await answer(review, { requestId: "r", state: "failed", code: "SYNC_UNAVAILABLE", result: { reason: "no-upstream" } });
    }
  });

  test("the notice stays after a refresh, and leaves on dismiss", async () => {
    await rejected();
    await press(document.body, "F5");
    expect(text(band())).toContain(REJECTED);
    await click(button("Dismiss notice", band()));
    expect(text(band())).not.toContain(REJECTED);
  });

  test("the notice leaves when the HEAD target changes", async () => {
    const { world } = await rejected();
    world.head = { state: "branch", target: "refs/heads/dev", oid: oid(1) };
    await press(document.body, "F5");
    await settle();
    expect(text(band())).not.toContain(REJECTED);
  });

  test("the notice leaves after a later push succeeds", async () => {
    const { double } = await rejected();
    await click(button("Push"));
    await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin"], destination: DESTINATION }, syncReviewToken: fixtureId(0x102) }));
    await answer(double.pending("sync"), { requestId: "r", operationId: fixtureId(0x202), state: "succeeded", result: { action: "push", push: pushResult("pushed") } });
    expect(text(band())).not.toContain(REJECTED);
  });

  test("after a successful pull from the notice, it offers Push (FR-026)", async () => {
    const { world, double } = await rejected();
    world.branches[0]!.track = { state: "counts", ahead: 2, behind: 0 };
    await click(button("Pull with rebase", band()));
    await answer(double.pending("reviewSync"), succeeded({ action: "pull", plan: { remotes: ["origin"], mode: "rebase", upstream: { ref: "refs/remotes/origin/main", objectId: oid(9) } }, syncReviewToken: fixtureId(0x107) }));
    await answer(double.pending("sync"), { requestId: "r", operationId: fixtureId(0x203), state: "succeeded", result: { action: "pull", integration: { state: "done" } } });
    await settle();
    expect(bandButtons().filter((b) => b !== "Dismiss notice")).toEqual(["Push"]);
    await click(button("Push", band()));
    expect(double.pending("reviewSync")!.args[1]).toEqual({ action: "push", expectBranch: "refs/heads/main" });
  });
});

// UX14: the notice belongs to one branch of one repository.
describe("push-rejected notice across a pull that stops", () => {
  const actions = () => bandButtons().filter((b) => ["Pull with rebase", "Pull with merge", "Force push with lease…", "Push"].includes(b));
  const REJECTED_ACTIONS = ["Pull with rebase", "Pull with merge", "Force push with lease…"];
  type Bed = Awaited<ReturnType<typeof rejected>>;
  const reply = (double: Bed["double"], action: string, integration: Record<string, unknown>) =>
    answer(double.pending("sync"), { requestId: "r", operationId: fixtureId(0x210), state: integration.state === "stopped" ? "failed-with-effects" : "succeeded", ...(integration.state === "stopped" ? { code: "FAILED_WITH_EFFECTS" } : {}), result: { action, integration } });
  const review = (double: Bed["double"], action: string, plan: Record<string, unknown> = {}) => answer(double.pending("reviewSync"), succeeded({ action, plan: { remotes: ["origin"], ...plan }, syncReviewToken: fixtureId(0x110) }));
  const STOPS = {
    rebasing: { operationState: "rebasing", head: { state: "detached", oid: oid(2) } },
    merging: { operationState: "merging", head: { state: "branch", target: "refs/heads/main", oid: oid(1) } },
  } as const;
  // `branch`: the `rebase` fact of the workspace read. Null leaves the fact out.
  const workspace = (world: Bed["world"], state: keyof typeof STOPS | "normal", branch: string | null = "refs/heads/main", behind = 0) => {
    if (state === "normal") Object.assign(world.branches[0]!, { objectId: oid(4), track: { state: "counts", ahead: 2, behind } });
    Object.assign(world, state === "normal" ? { operationState: "normal", head: { state: "branch", target: "refs/heads/main", oid: oid(4) } } : STOPS[state]);
    const rebase = { kind: "stopped", stopped: { oid: oid(5), title: "s" }, step: null, own: false, planPresent: false, ...(branch === null ? {} : { branch }) };
    world.answers.readWorkspace = () => succeeded({ ...snapshot(world), ...(state === "rebasing" ? { rebase } : {}) });
  };
  async function stopped(from: "notice" | "toolbar", state: keyof typeof STOPS, branch?: string | null) {
    const bed = await rejected();
    await click(from === "notice" ? button(state === "merging" ? "Pull with merge" : "Pull with rebase", band()) : button("Pull"));
    await review(bed.double, "pull");
    workspace(bed.world, state, branch);
    await reply(bed.double, "pull", { state: "stopped", operation: state, unmerged: 0 });
    await settle();
    return bed;
  }

  for (const state of ["rebasing", "merging"] as const)
    for (const from of ["notice", "toolbar"] as const)
      test(`${state} from the ${from}: the notice stays at the stop, and Continue changes it to its Push form`, async () => {
        const { world, double } = await stopped(from, state);
        expect(actions()).toEqual(REJECTED_ACTIONS);
        expect(button("Force push with lease…", band()).getAttribute("aria-disabled")).toBe("true");
        await click(button("Continue", band()));
        await review(double, "continue", { operationState: state });
        workspace(world, "normal");
        await reply(double, "continue", { state: "done" });
        await settle();
        expect(actions()).toEqual(["Push"]);
        expect(text(band())).toContain("Pull completed. Push main again.");
      });

  test("a second stop keeps the rejected form, and the last Skip changes it", async () => {
    const { world, double } = await stopped("notice", "rebasing");
    await click(button("Continue", band()));
    await review(double, "continue", { operationState: "rebasing" });
    await reply(double, "continue", { state: "stopped", operation: "rebasing", unmerged: 0 });
    await settle();
    expect(actions()).toEqual(REJECTED_ACTIONS);
    await click(button("Skip…", band()));
    await review(double, "skip", { operationState: "rebasing", skippedCommit: { objectId: oid(5), subject: "s" } });
    await click(button("Skip step", document.querySelector('[role="dialog"]')!));
    workspace(world, "normal");
    await reply(double, "skip", { state: "done" });
    await settle();
    expect(actions()).toEqual(["Push"]);
  });

  test("Abort returns the rejected form, also after the Push form", async () => {
    const { world, double } = await rejected();
    await click(button("Pull"));
    await review(double, "pull");
    workspace(world, "normal");
    await reply(double, "pull", { state: "done" });
    await settle();
    expect(actions()).toEqual(["Push"]);
    await click(button("Pull"));
    await review(double, "pull");
    workspace(world, "rebasing");
    await reply(double, "pull", { state: "stopped", operation: "rebasing", unmerged: 0 });
    await settle();
    expect(actions()).toEqual(REJECTED_ACTIONS);
    await click(button("Abort rebase…", band()));
    await review(double, "abort", { operationState: "rebasing" });
    await click(button("Abort rebase", document.querySelector('[role="dialog"]')!));
    workspace(world, "normal");
    await reply(double, "abort", { state: "done" });
    await settle();
    expect(actions()).toEqual(REJECTED_ACTIONS);
    expect(text(band())).toContain(REJECTED);
  });

  test("Continue of another rebase that replaced the stop outside the app keeps the rejected form while the branch is behind", async () => {
    const { world, double } = await stopped("notice", "rebasing");
    await click(button("Continue", band()));
    await review(double, "continue", { operationState: "rebasing" });
    workspace(world, "normal", undefined, 3);
    await reply(double, "continue", { state: "done" });
    await settle();
    expect(actions()).toEqual(REJECTED_ACTIONS);
  });

  test("an up-to-date pull keeps the rejected form when the push destination is not the upstream or the count is unknown", async () => {
    for (const fields of [{ upstream: "refs/remotes/backup/main" }, { track: { state: "gone" } }, { objectId: oid(6) }] as const) {
      const { world, double } = await rejected();
      Object.assign(world.branches[0]!, { track: { state: "counts", ahead: 2, behind: 0 }, ...fields });
      world.remotes.push({ name: "backup/main", objectId: oid(9) });
      await click(button("Pull"));
      await review(double, "pull");
      await reply(double, "pull", { state: "up-to-date" });
      await settle();
      expect(actions()).toEqual(REJECTED_ACTIONS);
      await unmountAll();
    }
  });

  test("a pull that asks for its mode changes the notice after the chosen mode integrated", async () => {
    const { world, double } = await rejected();
    await click(button("Pull"));
    await review(double, "pull");
    await reply(double, "pull", { state: "mode-required" });
    await settle();
    await click(button("Rebase", band()));
    await review(double, "integrate");
    workspace(world, "normal");
    await reply(double, "integrate", { state: "done" });
    await settle();
    expect(actions()).toEqual(["Push"]);
  });

  test("a rejection of one repository shows no notice in the next repository", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { useSync } = await import("../../src/frontend/sync/useSync");
    let answerSync!: (response: unknown) => void;
    const bridge = {
      reviewSync: async () => succeeded({ action: "push", plan: { remotes: ["origin"], destination: DESTINATION }, syncReviewToken: fixtureId(0x101) }),
      sync: () => new Promise((resolve) => void (answerSync = resolve)),
    };
    let sync!: ReturnType<typeof useSync>;
    // The app reads the target from a store, so an older render sees the new repository too.
    let open = fixtureId(1);
    const Live = ({ id }: { id: string }) => {
      sync = useSync({ bridge: bridge as never, target: () => ({ repositoryId: open, repositoryGeneration: 1 }), repositoryId: id, worktreeKey: id, headTarget: "refs/heads/main", headOid: oid(1), onOperation() {}, onRefused() {}, onEnded() {} });
      return null;
    };
    const root = createRoot(document.createElement("div"));
    for (const next of [fixtureId(1), fixtureId(2)]) {
      open = fixtureId(1);
      await act(async () => root.render(<Live id={open} />));
      await act(async () => sync.run({ action: "push" }));
      open = next;
      await act(async () => root.render(<Live id={open} />));
      await act(async () => answerSync({ requestId: "r", state: "failed", code: "PUSH_REJECTED", result: { action: "push", push: pushResult("rejected") } }));
      expect(sync.notice?.target ?? null).toBe(next === fixtureId(1) ? "refs/heads/main" : null);
    }
    await act(async () => root.unmount());
  });

  test("a rebase of another branch removes the notice", async () => {
    const { world } = await stopped("notice", "rebasing", "refs/heads/dev");
    expect(actions()).toEqual([]);
    workspace(world, "normal");
    await press(document.body, "F5");
    await settle();
    expect(actions()).toEqual([]);
  });

  test("a rebase without a branch fact hides the notice, and the notice returns with its branch", async () => {
    const { world } = await stopped("notice", "rebasing", null);
    expect(actions()).toEqual([]);
    workspace(world, "normal");
    await press(document.body, "F5");
    await settle();
    expect(actions()).toEqual(REJECTED_ACTIONS);
  });

  test("a new commit and a fetch keep the notice", async () => {
    const { world, double } = await rejected();
    world.head = { state: "branch", target: "refs/heads/main", oid: oid(7) };
    await press(document.body, "F5");
    await settle();
    expect(actions()).toEqual(REJECTED_ACTIONS);
    await click(button("Fetch", band()));
    await review(double, "fetch");
    await answer(double.pending("sync"), { requestId: "r", operationId: fixtureId(0x211), state: "succeeded", result: { action: "fetch", fetch: { remotes: [], observed: [] } } });
    await settle();
    expect(actions()).toEqual(REJECTED_ACTIONS);
  });

  test("a rejection that arrives after an outside checkout names no other branch", async () => {
    const world = createWorld();
    const double = await mountWorkbench(workbench, world);
    await click(button("Push"));
    await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin"], destination: DESTINATION }, syncReviewToken: fixtureId(0x101) }));
    const sync = double.pending("sync")!;
    world.head = { state: "branch", target: "refs/heads/dev", oid: oid(1) };
    await press(document.body, "F5");
    await settle();
    await answer(sync, { requestId: "r", operationId: fixtureId(0x201), state: "failed", code: "PUSH_REJECTED", result: { action: "push", push: pushResult("rejected") } });
    await settle();
    expect(actions()).toEqual([]);
  });
});

describe("force push with lease (FR-024, FR-025)", () => {
  async function confirm() {
    const r = await rejected();
    await click(button("Force push with lease…", band()));
    await answer(r.double.pending("reviewSync"), succeeded({ action: "force-push", plan: { remotes: ["origin"], destination: DESTINATION, lease: LEASE }, syncReviewToken: fixtureId(0x103) }));
    return { ...r, dialog: document.querySelector<HTMLElement>('[role="dialog"]')! };
  }

  // Control: give `pushBranch` to ForcePushConfirm, and this case turns red. The token binds the reviewed HEAD, so the run refuses.
  test("after a branch switch outside Arbareto, the modal keeps the name of the reviewed branch, also for a detached HEAD", async () => {
    for (const head of [{ state: "branch", target: "refs/heads/twin", oid: oid(1) }, { state: "detached", oid: oid(1) }]) {
      const { double, world } = await confirm();
      world.head = head as never;
      world.branches = world.branches.map((b) => ({ ...b, current: false }));
      const reads = double.count("readWorkspace");
      // The modal blocks F5. A focus return reads the repository.
      await act(async () => void window.dispatchEvent(new Event("blur")));
      await act(async () => void window.dispatchEvent(new Event("focus")));
      await settle();
      expect(double.count("readWorkspace")).toBe(reads + 1);
      // The branch of the notice left, so the app shows the new HEAD.
      expect(text(document.body)).not.toContain(REJECTED);
      expect(text(document.querySelector('[role="dialog"]')!)).toContain("with your branch main.");
      await unmountAll();
    }
  });

  test("the modal names the destination, the count, and the subjects, states that other people can lose work, and focuses Cancel", async () => {
    const { double, dialog } = await confirm();
    expect(dialog).not.toBeNull();
    expect(text(dialog)).toContain("refs/heads/main");
    expect(text(dialog)).toContain("origin");
    expect(text(dialog)).toContain("3 commits");
    expect(text(dialog)).toContain("Validate IDs");
    expect(text(dialog)).toContain("Retry posting");
    expect(text(dialog)).toContain(oid(23).slice(0, 12));
    expect(text(dialog)).toContain("Other people can lose work.");
    expect(document.activeElement).toBe(button("Cancel", dialog));
    // 004 plan.md D16: Cancel, then the action.
    expect([...dialog.querySelectorAll("button")].map((b) => text(b))).toEqual(["Cancel", "Force push with lease"]);
    expect(double.count("sync")).toBe(1);
  });

  // Tasks.md T095, plan D5 "Warning text": the http(s) text for a push URL that starts with `http://` or `https://`.
  const PLAIN = "Other people can lose work. The push stops if origin/main changed since the last fetch.";
  const HTTP = `${PLAIN} Over a dumb HTTP server, Git cannot check this.`;
  for (const [url, warning] of [
    ["https://example.test/r.git", HTTP],
    ["http://example.test/r.git", HTTP],
    ["https://<redacted>@example.test/r.git", HTTP],
    ["C:/repos/r.git", PLAIN],
    ["ssh://<redacted>@example.test/r.git", PLAIN],
    ["git@example.test:r.git", PLAIN],
  ] as const) {
    test(`the modal warning for the push URL ${url} is the ${warning === HTTP ? "http(s)" : "plain"} text`, async () => {
      const { double } = await rejected();
      await click(button("Force push with lease…", band()));
      await answer(double.pending("reviewSync"), succeeded({ action: "force-push", plan: { remotes: ["origin"], destination: { ...DESTINATION, url }, lease: LEASE }, syncReviewToken: fixtureId(0x106) }));
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
      const shown = [...dialog.querySelectorAll("p")].map((p) => text(p)).filter((t) => t.startsWith("Other people can lose work."));
      expect(shown).toEqual([warning]);
    });
  }

  test("the modal groups the digits of a large commit count", async () => {
    const { double } = await rejected();
    await click(button("Force push with lease…", band()));
    await answer(double.pending("reviewSync"), succeeded({ action: "force-push", plan: { remotes: ["origin"], destination: DESTINATION, lease: { ...LEASE, count: 1234 } }, syncReviewToken: fixtureId(0x105) }));
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(text(dialog)).toContain("It removes 1,234 commits from the remote branch:");
    expect(text(dialog)).toContain("and 1,231 more commits");
  });

  test("Cancel starts no push; the confirm button starts the reviewed force push", async () => {
    const first = await confirm();
    await click(button("Cancel", first.dialog));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(first.double.count("sync")).toBe(1);
    await click(button("Force push with lease…", band()));
    await answer(first.double.pending("reviewSync"), succeeded({ action: "force-push", plan: { remotes: ["origin"], destination: DESTINATION, lease: LEASE }, syncReviewToken: fixtureId(0x104) }));
    await click(button("Force push with lease", document.querySelector('[role="dialog"]')!));
    expect(first.double.pending("sync")!.args[1]).toEqual({ syncReviewToken: fixtureId(0x104), start: true });
  });

  test("a stale-lease result states that the remote branch changed since the last fetch and offers Fetch", async () => {
    const { double, dialog } = await confirm();
    await click(button("Force push with lease", dialog));
    await answer(double.pending("sync"), { requestId: "r", operationId: fixtureId(0x204), state: "failed", code: "PUSH_REJECTED", result: { action: "force-push", push: pushResult("rejected", true), reason: "stale-lease" } });
    expect(text(band())).toContain(STALE);
    expect(bandButtons().filter((b) => b !== "Dismiss notice")).toEqual(["Fetch"]);
    expect(buttons("Force push with lease…", band())).toHaveLength(0);
  });

  // Tasks.md T092, contract Δ9: reason `rejected` with a lease means that the remote re-read did not show a changed remote.
  test("a lease rejection that the lease does not prove shows Git's reason and no stale notice", async () => {
    const { double, dialog } = await confirm();
    await click(button("Force push with lease", dialog));
    await answer(double.pending("sync"), { requestId: "r", operationId: fixtureId(0x205), state: "failed", code: "PUSH_REJECTED", result: { action: "force-push", push: { ...pushResult("rejected", true), reasonText: "non-fast-forward" }, reason: "rejected" } });
    await settle();
    expect(text(band())).not.toContain(STALE);
    expect(text(document.querySelector("footer")!)).toContain("Force push with lease did not complete: PUSH_REJECTED rejected: non-fast-forward");
  });

  test("a lease rejection with an empty Git reason shows no reason", async () => {
    const { double, dialog } = await confirm();
    await click(button("Force push with lease", dialog));
    await answer(double.pending("sync"), { requestId: "r", operationId: fixtureId(0x205), state: "failed", code: "PUSH_REJECTED", result: { action: "force-push", push: { ...pushResult("rejected", true), reasonText: "" }, reason: "rejected" } });
    await settle();
    const footer = text(document.querySelector("footer")!);
    expect(footer).toContain("Force push with lease did not complete: PUSH_REJECTED rejected");
    expect(footer).not.toContain("PUSH_REJECTED rejected:");
  });

  for (const [label, plan] of [
    ["no lease", { remotes: ["origin"], destination: DESTINATION }],
    ["no destination", { remotes: ["origin"], lease: LEASE }],
  ] as const) {
    test(`a force-push review with ${label} shows a refusal and starts no push`, async () => {
      const { double } = await rejected();
      await click(button("Force push with lease…", band()));
      await answer(double.pending("reviewSync"), succeeded({ action: "force-push", plan, syncReviewToken: fixtureId(0x103) }));
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(double.count("sync")).toBe(1);
      expect(text(document.querySelector("footer")!)).toContain("Force push with lease did not start: the review is incomplete.");
    });
  }

  // Tasks.md T096, plan D5 "Helper refusal": the refusal text replaces the coded line.
  test("a force-push review refused with remote-helper shows the D5 refusal text and opens no confirmation", async () => {
    const { double } = await rejected();
    await click(button("Force push with lease…", band()));
    await answer(double.pending("reviewSync"), { requestId: "r", state: "failed", code: "SYNC_UNAVAILABLE", result: { reason: "remote-helper" } });
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(double.count("sync")).toBe(1);
    const footer = text(document.querySelector("footer")!);
    expect(footer).toContain("This branch pushes through a remote helper. Git cannot show that a remote helper keeps the lease, so Arbareto does not force push this branch.");
    expect(footer).not.toContain("SYNC_UNAVAILABLE");
  });

  test("a review without a sync token shows a refusal and starts nothing", async () => {
    const double = await mountWorkbench(workbench, createWorld());
    await click(button("Push"));
    await answer(double.pending("reviewSync"), succeeded({ action: "push", plan: { remotes: ["origin"], destination: DESTINATION } }));
    expect(double.count("sync")).toBe(0);
    expect(text(document.querySelector("footer")!)).toContain("Push did not start: the review is incomplete.");
  });
});

describe("push-rejected row while an operation runs (plan D12)", () => {
  const RUNNING = "A Git operation is running. Its progress and Cancel are in the status bar.";
  const description = (control: Element) => document.getElementById(control.getAttribute("aria-describedby") ?? "");

  test("while its Fetch runs, the actions stay disabled and focusable, and the running reason is only in the tooltip and a hidden description", async () => {
    const { keyboardFocus, tooltipText } = await import("./sync-fake");
    const { act } = await import("react");
    const { double } = await rejected();
    await click(button("Fetch", band()));
    await answer(double.pending("reviewSync"), succeeded({ action: "fetch", plan: { remotes: ["origin"] }, syncReviewToken: fixtureId(0x102) }));
    const sync = double.pending("sync")!;
    await act(async () => (sync.args[2] as (e: unknown) => void)({ requestId: "r", operationId: fixtureId(0x211), state: "running", phase: "sync-fetch", counters: {} }));
    await settle();
    expect(text(band())).toContain(REJECTED);
    expect(text(band())).not.toContain("A Git operation is running. Wait for its result, or select Cancel.");
    for (const label of ["Pull with rebase", "Pull with merge", "Fetch", "Force push with lease…"]) {
      const control = button(label, band());
      expect(control.getAttribute("aria-disabled")).toBe("true");
      expect(control.tabIndex).toBe(0);
      expect(description(control)?.textContent).toBe(RUNNING);
      expect(description(control)!.classList.contains("sr-only")).toBe(true);
      await keyboardFocus(control);
      expect(tooltipText()).toBe(RUNNING);
    }
    expect(button("Dismiss notice", band()).hasAttribute("disabled")).toBe(false);
  });

  test("a reason other than a running operation stays visible", async () => {
    const { PushNoticeRow } = await import("../../src/frontend/sync/PushNoticeRow");
    const { BLOCKED_TEXT } = await import("../../src/frontend/changes/HunkControls");
    const { createRoot } = await import("react-dom/client");
    const { act } = await import("react");
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const noop = () => {};
    await act(async () =>
      root.render(<PushNoticeRow notice={{ kind: "rejected", tracking: "origin/main", branch: "main" }} onPull={noop} onFetch={noop} onForcePush={noop} onPush={noop} onDismiss={noop} reason={BLOCKED_TEXT.unknown} fetchReason={BLOCKED_TEXT.unknown} />),
    );
    const control = button("Pull with rebase", host);
    expect(description(control)?.textContent).toBe(BLOCKED_TEXT.unknown);
    expect(description(control)!.classList.contains("sr-only")).toBe(false);
    await act(async () => root.unmount());
    host.remove();
  });
});
