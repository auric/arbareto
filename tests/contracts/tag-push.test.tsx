// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T020, T021: Push tag from the tag menu (spec FR-010 to FR-017; plan.md D3, D9, D12 G1, G6, G11 to G17; board B1 states 7 to 9).

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { answer, button, click, expectChromiumFocus, mountWorkbench, oid, text, unmountAll } from "./sync-fake";
import { choiceReviewed, footer, popover, push, remoteReviewed, reviews, syncEnded, syncRefused, SYNC_TOKEN, tagItem, tagWorld, TAG_OID, target } from "./tag-fake";

printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/tags/TagActions.tsx", import.meta.dir);
printOrigin("../../src/frontend/tags/TagPushPopover.tsx", import.meta.dir);
printOrigin("../../src/frontend/tags/texts.ts", import.meta.dir);
printOrigin("../../src/frontend/status/OperationStatus.tsx", import.meta.dir);
printOrigin("../../src/frontend/sync/useSync.ts", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(unmountAll);

// plan.md D12 texts, written out so that a changed text turns the test red.
const G1 = "Push tag…";
const G6 = `The tag points to ${TAG_OID}, commit ${oid(1).slice(0, 12)} "Release 1.0".`;
const G11 = "Push tag v1.0 to";
const G12 = "Git pushes only this tag. Branches and other tags stay.";
const G13 = "Select a remote.";
const G13a = "Push";
const G13b = "backup is a mirror remote. Arbareto does not push one tag to it.";
const G13c = "backup does not have exactly one push URL. Arbareto does not push one tag to it.";
const G13d = "backup uses a remote helper. Arbareto does not push one tag to it.";
const G13e = "This repository has no remotes. Add a remote first.";
const G13f = "This remote no longer exists. Select a remote.";
const G57 = "The review expired. Arbareto changed nothing. Select Push tag again.";
const G58 = "This action uses programs or settings of this repository. Trust the repository first with the trust chip in the status bar.";
const G14 = "Pushed tag v1.0 to origin.";
const G15 = "origin already has this tag.";
const G16 = "origin refused the tag. Git output:";
const G17 = "Stopped. The remote can hold the change. Fetch to check.";

const radios = () => [...popover()!.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
const radioLabels = () => radios().map((r) => text(r.closest("label")!));
const pushButton = () => button(G13a, popover()!);
const reasonText = () => {
  const id = pushButton().getAttribute("aria-describedby");
  return id === null ? null : text(document.getElementById(id)!);
};

/** G1, then the open review answer. */
async function opened(remotes = ["origin", "backup"], preselected: string | null = "origin", world = tagWorld()) {
  const double = await mountWorkbench(workbench, world);
  await tagItem("v1.0", G1);
  await answer(double.pending("reviewSync"), choiceReviewed("push-tag", remotes, preselected));
  return double;
}
/** A preselected origin with its reviewed token. Returns the pending `sync` call after Push. */
async function pushed() {
  const double = await opened();
  await answer(double.pending("reviewSync"), remoteReviewed("push-tag", "origin"));
  await click(pushButton());
  return { double, run: double.pending("sync")! };
}

describe("017 T021 Push tag review (FR-010, FR-012, FR-013, FR-017, plan D3)", () => {
  test("G1 starts the open review without a remote; the trust ask names push", async () => {
    const double = await mountWorkbench(workbench, tagWorld());
    await tagItem("v1.0", G1);
    expect(reviews(double, "reviewSync")).toEqual([{ action: "push-tag", ref: "refs/tags/v1.0" }]);
    await answer(double.pending("reviewSync"), { requestId: crypto.randomUUID(), state: "rejected", code: "TRUST_REQUIRED" });
    expect(double.pending("approveTrust")!.args[1]).toEqual({ action: "push" });
    await answer(double.pending("approveTrust"), { requestId: crypto.randomUUID(), state: "canceled" });
    expect(popover()).toBeNull();
    expect(text(footer())).toContain(G58);
  });

  test("a trust refusal of the remote review after Cancel asks nothing", async () => {
    const double = await opened();
    const call = double.pending("reviewSync")!;
    await click(button("Cancel", popover()!));
    await answer(call, { requestId: crypto.randomUUID(), state: "rejected", code: "TRUST_REQUIRED" });
    expect(double.count("approveTrust")).toBe(0);
  });

  test("during a merge, G1 still starts the review (FR-017)", async () => {
    const double = await mountWorkbench(workbench, tagWorld({ operationState: "merging" }));
    await tagItem("v1.0", G1);
    expect(reviews(double, "reviewSync")).toEqual([{ action: "push-tag", ref: "refs/tags/v1.0" }]);
  });

  test("no remote refuses the open review with G13e and shows no popover", async () => {
    const double = await mountWorkbench(workbench, tagWorld());
    await tagItem("v1.0", G1);
    await answer(double.pending("reviewSync"), syncRefused("SYNC_UNAVAILABLE", { reason: "no-remotes" }));
    expect(popover()).toBeNull();
    expect(text(footer())).toContain(G13e);
  });

  test("a refused open review without a plan text states the code in the status bar", async () => {
    const double = await mountWorkbench(workbench, tagWorld());
    await tagItem("v1.0", G1);
    await answer(double.pending("reviewSync"), { requestId: crypto.randomUUID(), state: "failed", code: "OUTPUT_LIMIT" });
    expect(popover()).toBeNull();
    expect(text(footer())).toContain("OUTPUT_LIMIT");
  });

  test("the preselected remote is checked and reviewed at once; the popover states G11, G6, and G12, Cancel has the first focus, and Push runs after the token", async () => {
    const double = await opened();
    expect(text(popover()!)).toContain(G11);
    expect(radioLabels()).toEqual(["origin", "backup"]);
    expect(radios().map((r) => r.checked)).toEqual([true, false]);
    expect(reviews(double, "reviewSync")).toEqual([
      { action: "push-tag", ref: "refs/tags/v1.0" },
      { action: "push-tag", ref: "refs/tags/v1.0", remote: "origin" },
    ]);
    expect(pushButton().getAttribute("aria-disabled")).toBe("true");
    await answer(double.pending("reviewSync"), remoteReviewed("push-tag", "origin"));
    expect(text(popover()!)).toContain(G6);
    expect(text(popover()!)).toContain(G12);
    expect([...popover()!.querySelectorAll("button")].map((b) => text(b))).toEqual(["Cancel", G13a]);
    expect(pushButton().getAttribute("aria-disabled")).not.toBe("true");
    expect(document.activeElement).toBe(button("Cancel", popover()!));
    expectChromiumFocus(document.activeElement);
  });

  test("a tag that moved between the two reviews shows the tag that Push sends", async () => {
    const double = await opened();
    const moved = target({ oid: oid(0x77), commit: oid(0x78), subject: "Release 1.0 again" });
    await answer(double.pending("reviewSync"), remoteReviewed("push-tag", "origin", moved));
    expect(text(popover()!)).toContain(`The tag points to ${oid(0x77)}, commit ${oid(0x78).slice(0, 12)} "Release 1.0 again".`);
    expect(text(popover()!)).not.toContain(G6);
  });

  test("without a preselection no remote is checked, no remote review runs, and Push stays unavailable with G13", async () => {
    const double = await opened(["origin", "backup"], null);
    expect(radios().map((r) => r.checked)).toEqual([false, false]);
    expect(reviews(double, "reviewSync")).toHaveLength(1);
    expect(pushButton().getAttribute("aria-disabled")).toBe("true");
    expect(reasonText()).toBe(G13);
    await click(pushButton());
    expect(double.count("sync")).toBe(0);
  });

  test("a picked remote is reviewed; a newer pick wins over an older answer", async () => {
    const double = await opened(["origin", "backup"], null);
    await click(radios()[1]!);
    const older = double.pending("reviewSync")!;
    await click(radios()[0]!);
    expect(reviews(double, "reviewSync").slice(1)).toEqual([
      { action: "push-tag", ref: "refs/tags/v1.0", remote: "backup" },
      { action: "push-tag", ref: "refs/tags/v1.0", remote: "origin" },
    ]);
    await answer(double.pending("reviewSync"), remoteReviewed("push-tag", "origin"));
    await answer(older, syncRefused("SYNC_UNAVAILABLE", { reason: "mirror" }));
    expect(pushButton().getAttribute("aria-disabled")).not.toBe("true");
    expect(text(popover()!)).not.toContain(G13b);
  });

  test("a new pick after a reviewed remote makes Push unavailable at once, and a click starts no push", async () => {
    const double = await opened();
    await answer(double.pending("reviewSync"), remoteReviewed("push-tag", "origin"));
    expect(pushButton().getAttribute("aria-disabled")).not.toBe("true");
    await click(radios()[1]!);
    expect(pushButton().getAttribute("aria-disabled")).toBe("true");
    await click(pushButton());
    expect(double.count("sync")).toBe(0);
  });

  test.each([
    ["mirror", G13b],
    ["push-urls", G13c],
    ["remote-helper", G13d],
    ["no-remote-choice", G13f],
  ])("refusal %s gives its plan text, and Push stays unavailable (FR-013)", async (reason, expected) => {
    const double = await opened(["origin", "backup"], null);
    await click(radios()[1]!);
    await answer(double.pending("reviewSync"), syncRefused("SYNC_UNAVAILABLE", { reason }));
    expect(reasonText()).toBe(expected);
    expect(pushButton().getAttribute("aria-disabled")).toBe("true");
  });

  test("Cancel closes the popover and starts nothing", async () => {
    const double = await opened();
    await click(button("Cancel", popover()!));
    expect(popover()).toBeNull();
    expect(double.count("sync")).toBe(0);
  });
});

describe("017 T021 Push tag run and outcomes (FR-014, FR-015, plan D3, G14 to G17)", () => {
  test("Push starts the reviewed token and closes the popover; the status bar names the tag and the remote", async () => {
    const { run } = await pushed();
    expect(run.args[1]).toEqual({ syncReviewToken: SYNC_TOKEN, start: true });
    expect(popover()).toBeNull();
    expect(text(footer())).toContain("Pushing tag v1.0 to origin…");
  });

  test.each([
    ["flag * gives G14", syncEnded("push-tag", "succeeded", { push: push("created", false) }), G14],
    ["flag = gives G15", syncEnded("push-tag", "succeeded", { push: push("up-to-date", false) }), G15],
    ["flag ! gives G16", syncEnded("push-tag", "failed", { push: push("rejected", false, "! refs/tags/v1.0:refs/tags/v1.0 [rejected] (already exists)"), reason: "rejected" }, "PUSH_REJECTED"), G16],
    ["a remote rejection gives G16", syncEnded("push-tag", "failed", { push: push("remote-rejected", false), reason: "remote-rejected" }, "PUSH_REJECTED"), G16],
    ["Cancel gives G17", syncEnded("push-tag", "canceled", { push: push("none", false) }), G17],
    ["a failed push without a flag states the code", syncEnded("push-tag", "failed", { push: push("none", false) }, "GIT_FAILED"), "Push tag did not complete: GIT_FAILED"],
    ["a stale push gives the general text", { requestId: crypto.randomUUID(), state: "failed", code: "STALE_REVIEW" }, "The repository changed before the action started. Arbareto changed nothing. Try again."],
    ["a token that the service does not hold gives G57", { requestId: crypto.randomUUID(), state: "rejected", code: "UNKNOWN_TARGET" }, G57],
  ])("%s", async (_, response, expected) => {
    const { run } = await pushed();
    await answer(run, response);
    expect(text(footer())).toContain(expected);
  });
});
