// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T025: Delete tag on remote from the tag menu (spec FR-020 to FR-025; plan.md D4, D9, D12 G3, G13 to G13d, G17, G21 to G27; board B1 states 10 and 11).

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { answer, button, click, expectChromiumFocus, mountWorkbench, oid, press, text, unmountAll } from "./sync-fake";
import { alertDialog, choiceReviewed, footer, push, remoteReviewed, reviews, syncEnded, syncRefused, SYNC_TOKEN, tagItem, tagWorld, TAG_OID, target } from "./tag-fake";

printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/tags/TagActions.tsx", import.meta.dir);
printOrigin("../../src/frontend/tags/RemoteTagDeleteConfirm.tsx", import.meta.dir);
printOrigin("../../src/frontend/tags/texts.ts", import.meta.dir);
printOrigin("../../src/frontend/status/OperationStatus.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(unmountAll);

// plan.md D12 texts, written out so that a changed text turns the test red.
const G3 = "Delete tag on remote…";
const G13 = "Select a remote.";
const G13b = "backup is a mirror remote. Arbareto does not push one tag to it.";
const G17 = "Stopped. The remote can hold the change. Fetch to check.";
const G21 = "Delete tag v1.0 on origin?";
const G21a = "Delete tag v1.0 on a remote?";
const G22 = `Git deletes the remote tag only when it points to ${TAG_OID}. The local tag stays.`;
const G23 = "Delete on remote";
const G24 = "Deleted tag v1.0 on origin.";
const G25 = "origin has no tag v1.0.";
const G26 = "The remote tag points to another object. Git deleted nothing.";
const G27 = "origin refused the delete. Git output:";
const G21b = "Delete on remote is not available. The fetch settings of backup map this tag to a local ref. Use a terminal.";
const G57 = "The review expired. Arbareto changed nothing. Select Delete tag on remote again.";

const title = (dialog: HTMLElement) => text(document.getElementById(dialog.getAttribute("aria-labelledby")!)!);
const radios = () => [...alertDialog()!.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
const confirmButton = () => button(G23, alertDialog()!);
const reasonText = () => {
  const id = confirmButton().getAttribute("aria-describedby");
  return id === null ? null : text(document.getElementById(id)!);
};

async function opened(remotes = ["origin", "backup"], preselected: string | null = "origin") {
  const double = await mountWorkbench(workbench, tagWorld());
  await tagItem("v1.0", G3);
  await answer(double.pending("reviewSync"), choiceReviewed("delete-remote-tag", remotes, preselected));
  return double;
}
async function confirmed() {
  const double = await opened();
  await answer(double.pending("reviewSync"), remoteReviewed("delete-remote-tag", "origin"));
  await click(confirmButton());
  return { double, run: double.pending("sync")! };
}

describe("017 T025 Delete tag on remote confirmation (FR-020, FR-024, plan D4)", () => {
  test("G3 starts the open review without a remote; the trust ask names push", async () => {
    const double = await mountWorkbench(workbench, tagWorld());
    await tagItem("v1.0", G3);
    expect(reviews(double, "reviewSync")).toEqual([{ action: "delete-remote-tag", ref: "refs/tags/v1.0" }]);
    await answer(double.pending("reviewSync"), { requestId: crypto.randomUUID(), state: "rejected", code: "TRUST_REQUIRED" });
    expect(double.pending("approveTrust")!.args[1]).toEqual({ action: "push" });
  });

  test("the modal alert names the chosen remote in G21, holds the radio group, states G22 with the object ID, and Cancel has the first focus before the danger G23", async () => {
    const double = await opened();
    const dialog = alertDialog()!;
    expect(title(dialog)).toBe(G21);
    expect(radios().map((r) => r.checked)).toEqual([true, false]);
    expect(reviews(double, "reviewSync")[1]).toEqual({ action: "delete-remote-tag", ref: "refs/tags/v1.0", remote: "origin" });
    expect([...dialog.querySelectorAll("button")].map((b) => text(b))).toEqual(["Cancel", G23]);
    expect(confirmButton().getAttribute("data-danger")).toBe("true");
    expect(document.activeElement).toBe(button("Cancel", dialog));
    expectChromiumFocus(document.activeElement);
    expect(confirmButton().getAttribute("aria-disabled")).toBe("true");
    await answer(double.pending("reviewSync"), remoteReviewed("delete-remote-tag", "origin"));
    expect(confirmButton().getAttribute("aria-disabled")).not.toBe("true");
    expect(document.activeElement).toBe(button("Cancel", alertDialog()!));
    expect(text(alertDialog()!)).toContain(G22);
    expect([...alertDialog()!.querySelectorAll("code")].map((c) => text(c))).toContain(TAG_OID);
  });

  test("T055: G22 shows no object ID while the remote review runs, then the object ID of the remote review", async () => {
    const double = await opened(["origin", "backup"], null);
    const live = () => alertDialog()!.querySelector<HTMLElement>('[aria-live="polite"]');
    expect(live()).not.toBeNull();
    expect(text(live()!)).toBe("");
    await click(radios()[0]!);
    expect(alertDialog()!.querySelectorAll("code")).toHaveLength(0);
    expect(text(alertDialog()!)).not.toContain("Git deletes the remote tag only when it points to");
    const region = live()!;
    expect(text(region)).toBe("");
    const moved = oid(0x7b0);
    await answer(double.pending("reviewSync"), remoteReviewed("delete-remote-tag", "origin", target({ oid: moved })));
    expect(live()).toBe(region);
    expect(text(region)).toBe(`Git deletes the remote tag only when it points to ${moved}. The local tag stays.`);
    expect(text(alertDialog()!)).not.toContain(TAG_OID);
    // The radios keep their place when the line comes and goes.
    expect(alertDialog()!.querySelector("fieldset")!.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.getElementById(alertDialog()!.getAttribute("aria-describedby")!)).toBe(region);
  });

  test("without a preselection the title is G21a, G23 stays unavailable with G13, and a click runs nothing", async () => {
    const double = await opened(["origin", "backup"], null);
    expect(title(alertDialog()!)).toBe(G21a);
    expect(reasonText()).toBe(G13);
    await click(confirmButton());
    expect(double.count("sync")).toBe(0);
  });

  test("a picked remote retitles the dialog and states its refusal", async () => {
    const double = await opened(["origin", "backup"], null);
    await click(radios()[1]!);
    expect(title(alertDialog()!)).toBe("Delete tag v1.0 on backup?");
    await answer(double.pending("reviewSync"), syncRefused("SYNC_UNAVAILABLE", { reason: "mirror" }));
    expect(reasonText()).toBe(G13b);
    expect(confirmButton().getAttribute("aria-disabled")).toBe("true");
  });

  test("a fetch refspec that maps the remote tag refuses the picked remote with G21b (FR-023)", async () => {
    const double = await opened(["origin", "backup"], null);
    await click(radios()[1]!);
    await answer(double.pending("reviewSync"), syncRefused("SYNC_UNAVAILABLE", { reason: "tag-fetch-refspec" }));
    expect(reasonText()).toBe(G21b);
    expect(confirmButton().getAttribute("aria-disabled")).toBe("true");
  });

  test("a new pick after a reviewed remote makes G23 unavailable at once, and a click starts no delete", async () => {
    const double = await opened();
    await answer(double.pending("reviewSync"), remoteReviewed("delete-remote-tag", "origin"));
    await click(radios()[1]!);
    expect(title(alertDialog()!)).toBe("Delete tag v1.0 on backup?");
    expect(confirmButton().getAttribute("aria-disabled")).toBe("true");
    await click(confirmButton());
    expect(double.count("sync")).toBe(0);
  });

  test("Escape closes the dialog and starts nothing", async () => {
    const double = await opened();
    await press(document.activeElement!, "Escape");
    expect(alertDialog()).toBeNull();
    expect(double.count("sync")).toBe(0);
  });
});

describe("017 T025 Delete tag on remote run and outcomes (FR-022, FR-025, G17, G24 to G27)", () => {
  test("G23 starts the reviewed token and closes the dialog", async () => {
    const { run } = await confirmed();
    expect(run.args[1]).toEqual({ syncReviewToken: SYNC_TOKEN, start: true });
    expect(alertDialog()).toBeNull();
    expect(text(footer())).toContain("Deleting tag v1.0 on origin…");
  });

  test.each([
    ["flag - gives G24", syncEnded("delete-remote-tag", "succeeded", { push: push("deleted", true) }), G24],
    ["remote-tag-absent gives G25", syncEnded("delete-remote-tag", "failed", { push: push("rejected", true), reason: "remote-tag-absent" }, "PUSH_REJECTED"), G25],
    ["remote-tag-differs gives G26", syncEnded("delete-remote-tag", "failed", { push: push("rejected", true), reason: "remote-tag-differs" }, "PUSH_REJECTED"), G26],
    ["a refusal without a checked cause gives G27", syncEnded("delete-remote-tag", "failed", { push: push("rejected", true, "! :refs/tags/v1.0 [rejected]"), reason: "rejected" }, "PUSH_REJECTED"), G27],
    ["a remote rejection gives G27", syncEnded("delete-remote-tag", "failed", { push: push("remote-rejected", true), reason: "remote-rejected" }, "PUSH_REJECTED"), G27],
    ["Cancel gives G17, never a rollback", syncEnded("delete-remote-tag", "canceled", { push: push("none", true) }), G17],
    ["a stale delete gives the general text", { requestId: crypto.randomUUID(), state: "failed", code: "STALE_REVIEW" }, "The repository changed before the action started. Arbareto changed nothing. Try again."],
    ["a token that the service does not hold gives G57", { requestId: crypto.randomUUID(), state: "rejected", code: "UNKNOWN_TARGET" }, G57],
  ])("%s", async (_, response, expected) => {
    const { run } = await confirmed();
    await answer(run, response);
    expect(text(footer())).toContain(expected);
  });
});
