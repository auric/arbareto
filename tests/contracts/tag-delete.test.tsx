// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T014, T015: Delete tag from the tag menu and the Del key (spec FR-003 to FR-006; plan.md D2, D9, D12 G2, G5 to G10, G8a; board B1 states 3 to 6).

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { answer, button, click, expectChromiumFocus, mountWorkbench, oid, press, text, unmountAll } from "./sync-fake";
import { alertDialog, deletePlan, deleteReviewed, deleteRun, footer, reviews, sidebarRow, tagItem, tagWorld, target, TAG_OID, TOKEN } from "./tag-fake";

printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/tags/TagActions.tsx", import.meta.dir);
printOrigin("../../src/frontend/tags/TagDeleteConfirm.tsx", import.meta.dir);
printOrigin("../../src/frontend/tags/texts.ts", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(unmountAll);

// plan.md D12 texts, written out so that a changed text turns the test red.
const G5 = "Delete tag v1.0?";
const G6 = `The tag points to ${TAG_OID}, commit ${oid(1).slice(0, 12)} "Release 1.0".`;
const G6a = `The tag points to ${TAG_OID}, a tree. It points to no commit.`;
const G7 = "2 commits are only in this tag. Git cannot find them after the delete.";
const G7_NONE = "No commit is lost.";
const G8 = "The tag message is lost. The remote keeps its copy of the tag.";
const G8_LIGHT = "The remote keeps its copy of the tag.";
const G8a = "Delete tag";
const G9 = "Deleted tag v1.0.";
const G10 = "The tag changed after the review. Git deleted nothing.";

async function del(name: string) {
  const row = await sidebarRow(name);
  await act(async () => row.focus());
  await press(row, "Delete");
}
async function dialogFor(plan = deletePlan(2)) {
  const double = await mountWorkbench(workbench, tagWorld());
  await del("v1.0");
  await answer(double.pending("reviewWorkbench"), deleteReviewed(plan));
  return { double, dialog: alertDialog()! };
}
async function confirmed() {
  const { double, dialog } = await dialogFor();
  await click(button(G8a, dialog));
  return { double, run: double.pending("runWorkbench")! };
}

describe("017 T015 Delete tag: entry and review (FR-003, FR-006, plan D2, D9)", () => {
  test("Del on a focused tag row starts the delete-tag review of the full tag ref", async () => {
    const double = await mountWorkbench(workbench, tagWorld());
    await del("v1.0");
    expect(reviews(double, "reviewWorkbench")).toEqual([{ action: "delete-tag", ref: "refs/tags/v1.0" }]);
    expect(double.count("reviewSync")).toBe(0);
  });

  test("G2 in the tag menu starts the same review", async () => {
    const double = await mountWorkbench(workbench, tagWorld());
    await tagItem("v1.0", "Delete tag…");
    expect(reviews(double, "reviewWorkbench")).toEqual([{ action: "delete-tag", ref: "refs/tags/v1.0" }]);
  });

  test("a trust refusal asks for the workbench action tag (plan D9)", async () => {
    const double = await mountWorkbench(workbench, tagWorld());
    await del("v1.0");
    await answer(double.pending("reviewWorkbench"), { requestId: crypto.randomUUID(), state: "rejected", code: "TRUST_REQUIRED", result: { trustGate: "repository" } });
    expect(double.pending("approveTrust")!.args[1]).toEqual({ action: "tag" });
  });

  test("a refused review opens no dialog and states the refusal in the status bar", async () => {
    const double = await mountWorkbench(workbench, tagWorld());
    await del("v1.0");
    await answer(double.pending("reviewWorkbench"), { requestId: crypto.randomUUID(), state: "rejected", code: "UNKNOWN_TARGET" });
    expect(alertDialog()).toBeNull();
    expect(text(footer())).toContain("UNKNOWN_TARGET");
    expect(double.count("runWorkbench")).toBe(0);
  });
});

describe("017 T014 Delete tag confirmation (FR-004, board B1 states 3 to 5)", () => {
  test("an annotated tag that alone holds 2 commits states G5, G6, G7, and G8; Cancel has the first focus, and G8a is the danger button after it", async () => {
    const { dialog } = await dialogFor();
    expect(text(document.getElementById(dialog.getAttribute("aria-labelledby")!)!)).toBe(G5);
    expect(text(dialog)).toContain(G6);
    expect([...dialog.querySelectorAll("code")].map((c) => text(c))).toContain(TAG_OID);
    expect(text(dialog)).toContain(G7);
    expect(text(dialog)).toContain(G8);
    expect([...dialog.querySelectorAll("button")].map((b) => text(b))).toEqual(["Cancel", G8a]);
    expect(button(G8a, dialog).getAttribute("data-danger")).toBe("true");
    expect(document.activeElement).toBe(button("Cancel", dialog));
    expectChromiumFocus(document.activeElement);
  });

  test("a lightweight tag without lost commits states the second forms of G7 and G8", async () => {
    const { dialog } = await dialogFor(deletePlan(0, target({ type: "commit", oid: oid(1) })));
    expect(text(dialog)).toContain(G7_NONE);
    expect(text(dialog)).toContain(G8_LIGHT);
    expect(text(dialog)).not.toContain("The tag message is lost.");
  });

  test("a tag of a tree states G6a", async () => {
    const { dialog } = await dialogFor(deletePlan(0, target({ type: "tree", commit: null, subject: null })));
    expect(text(dialog)).toContain(G6a);
    expect(text(dialog)).toContain(G7_NONE);
  });

  // Contract gap: `TagTarget.type` is the type of the tag object itself, so an annotated tag without a commit can point to a tree or a blob. D12 has no text for it.
  test("an annotated tag without a commit states neither G6 nor G6a", async () => {
    const { dialog } = await dialogFor(deletePlan(0, target({ type: "tag", commit: null, subject: null })));
    expect(text(dialog)).not.toContain("The tag points to");
    expect(text(dialog)).toContain(G7_NONE);
    expect(text(dialog)).toContain(G8);
  });

  test("one lost commit takes the singular G7", async () => {
    const { dialog } = await dialogFor(deletePlan(1));
    expect(text(dialog)).toContain("1 commit is only in this tag. Git cannot find it after the delete.");
  });

  test("Cancel and Escape close the dialog and run nothing", async () => {
    let { double, dialog } = await dialogFor();
    await click(button("Cancel", dialog));
    expect(alertDialog()).toBeNull();
    expect(double.count("runWorkbench")).toBe(0);
    await unmountAll();
    ({ double } = await dialogFor());
    await press(document.activeElement!, "Escape");
    expect(alertDialog()).toBeNull();
    expect(double.count("runWorkbench")).toBe(0);
  });
});

describe("017 T015 Delete tag run and outcomes (FR-005, plan D2, G9, G10)", () => {
  test("G8a runs the reviewed token and closes the dialog; the status bar shows the run", async () => {
    const { run } = await confirmed();
    expect(run.args[1]).toEqual({ workbenchToken: TOKEN, start: true });
    expect(alertDialog()).toBeNull();
    expect(text(footer())).toContain(G8a);
  });

  test.each([
    ["a confirmed delete gives G9", deleteRun("succeeded"), G9],
    ["a moved tag gives G10 from STALE_REVIEW tag-changed", deleteRun("failed", "STALE_REVIEW", { action: "delete-tag", reason: "tag-changed" }), G10],
    ["a failed step states the code", deleteRun("failed", "GIT_FAILED", { action: "delete-tag", head: { state: "branch", target: "refs/heads/main", oid: oid(1) }, refs: [], outputTail: "error: sample" }), "Delete tag did not complete: GIT_FAILED"],
    ["Cancel states the cancel", deleteRun("canceled", undefined, { action: "delete-tag", head: { state: "branch", target: "refs/heads/main", oid: oid(1) }, refs: [] }), "Delete tag canceled"],
  ])("%s", async (_, response, expected) => {
    const { run } = await confirmed();
    await answer(run, response);
    expect(text(footer())).toContain(expected);
  });

  test("G10 shows only for STALE_REVIEW tag-changed; a failed step never states it", async () => {
    const { run } = await confirmed();
    await answer(run, deleteRun("failed", "GIT_FAILED", { action: "delete-tag", head: { state: "branch", target: "refs/heads/main", oid: oid(1) }, refs: [] }));
    expect(text(footer())).not.toContain(G10);
  });
});
