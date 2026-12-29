// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { pierre, PatchDouble } from "./revert-fake";
import { stubLayout } from "./history-fake";
import { warmWorkbench } from "./sync-fake";
import type { Mounted, MountOptions } from "./history-revert-fake";

// tasks.md T033 (feature 012, WP5). Spec FR-004, FR-007, FR-009, FR-012, FR-015, FR-019, FR-023, FR-025 to FR-028, FR-033, FR-034, FR-041, FR-042, FR-047, FR-059, FR-061, FR-062, FR-065, SC-009. Plan D10, D11. Control mutation 9.

printOrigin("../../src/frontend/history/CommitChanges.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/history-revert-text.ts", import.meta.dir);
printOrigin("../../src/frontend/changes/RevertConfirm.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);

mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children?: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: PatchDouble }));
registerDom();
const H = await import("./history-revert-fake");
await warmWorkbench(await import("../../src/frontend/app/Workbench"));
const { mountHistory, row, key, clickWith, alertDialog, statusBar, historyBody, historyDiff, reviewed, filesPlan, resetPlan, resetCommitPlan, linesPlan, pathsOf, runResult, succeeded, failed, b64, TOKEN, HEAD } = H;

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
const mounts: Mounted[] = [];
afterEach(async () => {
  for (const m of mounts.splice(0)) await m.unmount();
});
async function mounted(options: MountOptions = {}) {
  const m = await mountHistory(options);
  mounts.push(m);
  return m;
}
const SHORT = HEAD.slice(0, 12);
const PARENT_SHORT = H.PARENT.slice(0, 12);
const dialogText = () => alertDialog()?.textContent ?? "";
const dialogButton = (label: string) => [...alertDialog()!.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === label)!;
/** Opens the review of `k` on `name` and answers it with `plan`. */
async function opened(m: Mounted, name: string, k: string, init: KeyboardEventInit, action: string, plan: unknown) {
  const opener = row(name);
  await act(async () => opener.focus());
  await key(opener, k, init);
  await m.answer(m.pending("reviewWorkbench"), reviewed(action, plan));
  return opener;
}
const runs = (m: Mounted) => m.sent("runWorkbench");

describe("the file modals (plan D11, spec FR-009, FR-023, FR-025 to FR-028, FR-061, FR-065)", () => {
  test("action 1, several files: the approved title, text, path list, rename line, and button; an alert dialog with Cancel focused", async () => {
    const m = await mounted({ files: [{ path: "src/a.txt" }, { path: "src/b.txt" }, { path: "docs/new.md", status: "renamed", oldPath: "docs/old.md" }] });
    await clickWith(row("a.txt"));
    await clickWith(row("b.txt"), { ctrlKey: true });
    await clickWith(row("new.md"), { ctrlKey: true });
    await opened(m, "a.txt", "r", {}, "history-revert-files", filesPlan(["docs/new.md", "src/a.txt", "src/b.txt"], { renamed: 1 }));
    const dialog = alertDialog()!;
    expect(dialog.getAttribute("role")).toBe("alertdialog");
    expect(dialogText()).toContain(`Revert the change of ${SHORT} in 3 files?`);
    expect(dialogText()).toContain("Arbareto removes this commit's change from each file, in the index and in the working file. Later changes and local edits stay. Arbareto stages the result.");
    expect(dialogText()).toContain("docs/new.md, renamed from docs/old.md");
    expect(dialogText()).toContain("This commit renamed 1 of these files. Arbareto moves it back to its old path.");
    expect(dialogText()).toContain("You cannot undo this.");
    expect(dialogText()).not.toContain("not in the history");
    expect(document.activeElement).toBe(dialogButton("Cancel"));
    expect(dialogButton("Revert change")).toBeDefined();
  });

  test("action 1, one file outside HEAD, merge parent 2: the one-file title, the parent name, and the not-in-history line", async () => {
    const m = await mounted({ parents: [H.PARENT, "3".repeat(40)] });
    await opened(m, "a.txt", "r", {}, "history-revert-files", filesPlan(["src/a.txt"], { parent: 2, outside: true, added: 1 }));
    expect(dialogText()).toContain(`Revert the change of ${SHORT} in src/a.txt?`);
    expect(dialogText()).toContain(`Parent 2 ${PARENT_SHORT}`);
    expect(dialogText()).toContain("This commit added 1 of these files. Arbareto deletes it.");
    expect(dialogText()).toContain("This commit is not in the history of the current branch.");
  });

  test("action 2: the lists of local and later changes, the did-not-exist line, and the first 20 paths with the rest counted", async () => {
    const m = await mounted();
    const many = Array.from({ length: 25 }, (_, i) => `f${String(i).padStart(2, "0")}.txt`);
    await opened(m, "a.txt", "R", { shiftKey: true }, "history-reset-files", resetPlan(many, { added: 1, renamed: 1, local: pathsOf(["src/a.txt"]), later: pathsOf(["src/a.txt", "src/b.txt"]) }));
    expect(dialogText()).toContain(`Reset 25 files to the version before ${SHORT}?`);
    expect(dialogText()).toContain("Arbareto sets each file to its version before this commit, in the index and in the working file.");
    expect(dialogText()).toContain("These files have staged or unstaged changes. They are lost:");
    expect(dialogText()).toContain("These files changed after this commit. The later changes are lost:");
    expect(dialogText()).toContain("2 of these files did not exist before this commit. Arbareto deletes them.");
    expect(dialogText()).toContain("f19.txt");
    expect(dialogText()).not.toContain("f20.txt");
    expect(dialogText()).toContain("and 5 more files.");
    expect(dialogButton("Reset files")).toBeDefined();
    // Each scrolled path list is a named Tab stop that keeps its scroll inside.
    const lists = [...alertDialog()!.querySelectorAll("ul")].map((ul) => ({ tab: ul.getAttribute("tabindex"), name: ul.getAttribute("aria-label"), contain: ul.classList.contains("overscroll-contain") }));
    expect(lists).toEqual([
      { tab: "0", name: `Reset 25 files to the version before ${SHORT}?`, contain: true },
      { tab: "0", name: "These files have staged or unstaged changes. They are lost:", contain: true },
      { tab: "0", name: "These files changed after this commit. The later changes are lost:", contain: true },
    ]);
  });

  test("action 3 in the history of HEAD: the already-in-history line, never the not-in-history line", async () => {
    const m = await mounted();
    await opened(m, "a.txt", "s", {}, "history-cherry-pick-files", filesPlan(["src/a.txt", "src/b.txt", "src/c.txt", "src/d.txt"], { outside: false, added: 1, deleted: 2, renamed: 1 }));
    expect(dialogText()).toContain(`Cherry-pick the change of ${SHORT} to 4 files?`);
    // Plan D11 (T066 review item 6): the count picks the one-file form.
    expect(dialogText()).toContain("This commit added 1 of these files. Arbareto creates it.");
    expect(dialogText()).toContain("This commit deleted 2 of these files. Arbareto deletes them.");
    expect(dialogText()).toContain("This commit renamed 1 of these files. Arbareto moves it to its new path.");
    expect(dialogText()).toContain("Arbareto applies this commit's change to each file, in the index and in the working file. Other changes and local edits stay. Arbareto stages the result.");
    expect(dialogText()).toContain("This commit is already in the history of the current branch.");
    expect(dialogText()).not.toContain("not in the history");
    expect(dialogButton("Cherry-pick change")).toBeDefined();
  });

  test("action 3 outside HEAD adds no history line", async () => {
    const m = await mounted();
    await opened(m, "a.txt", "s", {}, "history-cherry-pick-files", filesPlan(["src/a.txt"], { outside: true }));
    expect(dialogText()).not.toContain("history of the current branch");
  });

  test("action 4: HistoryResetCommitPlan with only the local list", async () => {
    const m = await mounted();
    await opened(m, "a.txt", "S", { shiftKey: true }, "history-reset-to-commit-files", resetCommitPlan(["src/a.txt"], { local: pathsOf(["src/a.txt"]), deleted: 1, renamed: 1 }));
    expect(dialogText()).toContain(`Reset src/a.txt to the version in ${SHORT}?`);
    expect(dialogText()).toContain("Arbareto sets each file to its version in this commit, in the index and in the working file. All other changes to these files are lost.");
    expect(dialogText()).toContain("These files have staged or unstaged changes. They are lost:");
    expect(dialogText()).not.toContain("The later changes are lost");
    expect(dialogText()).toContain("This commit deleted 1 of these files. Arbareto deletes it.");
    expect(dialogText()).toContain("This commit renamed 1 of these files. Arbareto writes only the new path. The old path stays.");
    expect(dialogButton("Reset file")).toBeDefined();
  });
});

describe("the lines modals (spec FR-033, FR-062)", () => {
  async function diffShown() {
    const m = await mounted();
    await clickWith(row("a.txt"));
    await m.serve();
    return m;
  }
  test("revert lines and a forward hunk: titles, buttons, texts, and the history lines", async () => {
    const m = await diffShown();
    await act(async () => pierre.onLines?.({ start: 2, side: "deletions", end: 3, endSide: "additions" }));
    await key(historyBody(), "r");
    await m.answer(m.pending("reviewWorkbench"), reviewed("history-revert-lines", linesPlan(3, { outside: true })));
    expect(dialogText()).toContain(`Revert 3 lines of ${SHORT} in src/a.txt?`);
    expect(dialogText()).toContain("Arbareto removes this change from the index and from the working file. Later changes and local edits stay.");
    expect(dialogText()).toContain("This commit is not in the history of the current branch.");
    expect(dialogButton("Revert lines")).toBeDefined();
    await clickWith(dialogButton("Cancel"));
    await act(async () => pierre.onLines?.(null));
    await clickWith([...historyDiff().querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label") === "Next hunk")!);
    await key(historyBody(), "s");
    await m.answer(m.pending("reviewWorkbench"), reviewed("history-cherry-pick-lines", linesPlan(null, { outside: false })));
    expect(dialogText()).toContain(`Cherry-pick this hunk of ${SHORT} to src/a.txt?`);
    expect(dialogText()).toContain("Arbareto applies this change to the index and to the working file. Other changes and local edits stay.");
    expect(dialogText()).toContain("This commit is already in the history of the current branch.");
    expect(dialogButton("Cherry-pick hunk")).toBeDefined();
  });
});

describe("confirmation safety (spec FR-007, FR-042, SC-009, control mutation 9)", () => {
  test("Enter right after the open, a held R, and Escape change nothing", async () => {
    const m = await mounted();
    const opener = await opened(m, "a.txt", "r", {}, "history-revert-files", filesPlan(["src/a.txt"]));
    await key(document.activeElement!, "Enter");
    await key(document.activeElement!, "r", { repeat: true });
    expect(runs(m)).toHaveLength(0);
    expect(alertDialog()).not.toBeNull();
    await key(alertDialog()!, "Escape");
    expect(alertDialog()).toBeNull();
    expect(runs(m)).toHaveLength(0);
    // happy-dom moves the focus of a History file row to the History list, so the focus return to the row is a WP6 packaged check.
    expect(opener.isConnected).toBe(true);
  });

  test("Cancel changes nothing", async () => {
    const m = await mounted();
    await opened(m, "a.txt", "r", {}, "history-revert-files", filesPlan(["src/a.txt"]));
    await clickWith(dialogButton("Cancel"));
    expect(alertDialog()).toBeNull();
    expect(runs(m)).toHaveLength(0);
  });
});

describe("refusals in the status region (plan D11, spec FR-012, FR-015, FR-019, FR-034, FR-059)", () => {
  const refused = (reason: string, fields: Record<string, unknown> = {}) => failed("WORKBENCH_UNAVAILABLE", { reason, ...fields });
  for (const [name, k, init, response, text] of [
    ["overlap", "r", {}, refused("overlap", { files: [{ path: b64("src/a.txt"), reason: "overlap" }], more: 0 }), "src/a.txt has later changes or local edits at or next to this change. Arbareto changed nothing. Use Reset file to the version before this commit, or edit the file by hand."],
    ["action 1 binary", "r", {}, failed("UNSUPPORTED_COMPARISON", { reason: "binary", files: [{ path: b64("src/a.txt"), reason: "binary" }], more: 0 }), "src/a.txt is a binary file that changed after this commit. Arbareto changed nothing. Use Reset file to the version before this commit."],
    ["action 3 binary", "s", {}, failed("UNSUPPORTED_COMPARISON", { reason: "binary", files: [{ path: b64("src/a.txt"), reason: "binary" }], more: 0 }), "src/a.txt is a binary file that differs from its version before this commit. Arbareto changed nothing. Use Reset file to the version in this commit."],
    ["nothing-to-revert, one file", "r", {}, refused("nothing-to-revert"), "src/a.txt does not hold this change. Arbareto changed nothing."],
    ["action 2 nothing-to-revert", "R", { shiftKey: true }, refused("nothing-to-revert"), "src/a.txt already equals its version before this commit. Arbareto changed nothing."],
    ["merge-attribute", "r", {}, refused("merge-attribute", { files: [{ path: b64("src/a.txt"), reason: "merge-attribute" }], more: 0 }), "src/a.txt has a merge attribute. Arbareto changed nothing. Use git revert in a terminal."],
    ["nested-repository", "r", {}, refused("nested-repository"), "A folder on the path of src/a.txt holds another Git repository. Arbareto does not write into it. Arbareto changed nothing."],
    ["action 3 merge-renormalize", "s", {}, refused("merge-renormalize"), "This repository sets merge.renormalize. Arbareto changed nothing. Use git cherry-pick in a terminal."],
    ["shallow", "r", {}, refused("shallow"), "This clone does not have the parent of this commit. Arbareto changed nothing. Fetch the full history, then try again."],
  ] as const) {
    test(`${name}: no modal opens, and the status region names the reason`, async () => {
      const m = await mounted();
      const opener = row("a.txt");
      await key(opener, k, init);
      await m.answer(m.pending("reviewWorkbench"), response);
      expect(alertDialog()).toBeNull();
      expect(statusBar()).toContain(text);
    });
  }

  test("a binary refusal shows in the status region; the menu item keeps no reason (spec FR-019)", async () => {
    await mounted();
    await act(async () => void row("a.txt").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    await H.settle();
    expect(document.querySelector('[role="menu"] [data-slot="menu-reason"]')).toBeNull();
  });

  // Plan D11 (T066 review item 3): the heading names the action kind, never the menu item label.
  for (const [k, init, heading, label] of [
    ["r", {}, "Revert is unavailable.", "Revert this commit's change"],
    ["R", { shiftKey: true }, "Reset is unavailable.", "Reset file to the version before this commit"],
    ["s", {}, "Cherry-pick is unavailable.", "Cherry-pick this commit's change"],
    ["S", { shiftKey: true }, "Reset is unavailable.", "Reset file to the version in this commit"],
  ] as const) {
    test(`${heading} is the refusal heading of ${label}`, async () => {
      const m = await mounted();
      await key(row("a.txt"), k, init);
      await m.answer(m.pending("reviewWorkbench"), refused("merge-renormalize"));
      expect(statusBar()).toContain(heading);
      expect(statusBar()).not.toContain(`${label} is unavailable.`);
    });
  }

  test("a refused forward hunk review has the Cherry-pick heading", async () => {
    const m = await mounted();
    await clickWith(row("a.txt"));
    await m.serve();
    await clickWith([...historyDiff().querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label") === "Next hunk")!);
    await key(historyBody(), "s");
    await m.answer(m.pending("reviewWorkbench"), refused("merge-renormalize"));
    expect(statusBar()).toContain("Cherry-pick is unavailable.");
    expect(statusBar()).toContain("This repository sets merge.renormalize. Arbareto changed nothing. Use git cherry-pick in a terminal.");
    expect(statusBar()).not.toContain("Cherry-pick hunk is unavailable.");
  });

  test("several files: the first refused files, each named once, and the more line", async () => {
    const m = await mounted();
    await clickWith(row("a.txt"));
    await clickWith(row("b.txt"), { ctrlKey: true });
    await key(row("a.txt"), "r");
    await m.answer(m.pending("reviewWorkbench"), refused("overlap", { files: [{ path: b64("src/a.txt"), reason: "overlap" }, { path: b64("src/b.txt"), reason: "cannot-merge" }], more: 3 }));
    expect(statusBar()).toContain("src/a.txt has later changes or local edits at or next to this change.");
    expect(statusBar()).toContain("Git cannot merge the later changes in src/b.txt. Arbareto changed nothing. Use Reset file to the version before this commit.");
    expect(statusBar()).not.toContain("src/b.txt: Git cannot");
  });
});

describe("results and refresh (spec FR-041, FR-042, FR-047)", () => {
  test("action 1 success: the result in the status region; the commit and the file row stay; Changes refreshes", async () => {
    const m = await mounted();
    await clickWith(row("a.txt"));
    const opener = await opened(m, "a.txt", "r", {}, "history-revert-files", filesPlan(["src/a.txt"]));
    await m.serve();
    const changesReads = m.sent("readCommitChanges").length;
    const workspaceReads = m.sent("readWorkspace").length;
    await clickWith(dialogButton("Revert change"));
    expect(runs(m).map((c) => c.args[1])).toEqual([{ workbenchToken: TOKEN, start: true }]);
    await m.answer(m.pending("runWorkbench"), succeeded(runResult("history-revert-files", { reverted: 1 })));
    expect(statusBar()).toContain(`Arbareto reverted the change of ${SHORT} in src/a.txt.`);
    expect(m.sent("readWorkspace").length).toBeGreaterThan(workspaceReads);
    // Plan D10: a 012 run changes no ref, so History opens no new view and reads no new listing.
    await m.serve();
    expect(m.sent("readCommitChanges").length).toBe(changesReads);
    expect(opener.isConnected).toBe(true);
  });

  test("a marked run keeps the History view, the listing, the marks, and the diff (spec FR-042, plan D10)", async () => {
    const m = await mounted();
    await clickWith(row("a.txt"));
    await clickWith(row("b.txt"), { ctrlKey: true });
    await m.serve();
    const changesId = m.changesId();
    const opens = m.sent("openHistory").length;
    const listings = m.sent("readCommitChanges").length;
    await opened(m, "a.txt", "r", {}, "history-revert-files", filesPlan(["src/a.txt", "src/b.txt"]));
    await clickWith(dialogButton("Revert change"));
    await m.answer(m.pending("runWorkbench"), succeeded(runResult("history-revert-files", { reverted: 2 })));
    expect(statusBar()).toContain(`Arbareto reverted the change of ${SHORT} in 2 files.`);
    await m.serve();
    expect({ opens: m.sent("openHistory").length, listings: m.sent("readCommitChanges").length, changesId: m.changesId() }).toEqual({ opens, listings, changesId });
    expect(H.marked()).toEqual(["a.txt", "b.txt"]);
    expect(historyDiff().querySelector('[data-slot="patch-double"]')).not.toBeNull();
  });

  for (const [name, k, init, action, plan, running, expired] of [
    ["action 1", "r", {}, "history-revert-files", filesPlan(["src/a.txt"]), "Reverting", "Select Revert again."],
    ["action 2", "R", { shiftKey: true }, "history-reset-files", resetPlan(["src/a.txt"]), "Resetting…", "Select Reset again."],
    ["action 3", "s", {}, "history-cherry-pick-files", filesPlan(["src/a.txt"]), "Cherry-picking…", "Select Cherry-pick again."],
    ["action 4", "S", { shiftKey: true }, "history-reset-to-commit-files", resetCommitPlan(["src/a.txt"]), "Resetting…", "Select Reset again."],
  ] as const) {
    test(`${name}: the running text and the expiry text name the action`, async () => {
      const m = await mounted();
      await opened(m, "a.txt", k, init, action, plan);
      await clickWith(dialogButton(alertDialog()!.querySelectorAll("button")[1]!.textContent!));
      expect(statusBar()).toContain(running);
      if (action !== "history-revert-files") expect(statusBar()).not.toContain("Reverting");
      await m.answer(m.pending("runWorkbench"), failed("APPROVAL_EXPIRED"));
      expect(statusBar()).toContain(`The review expired. Arbareto changed nothing. ${expired}`);
    });
  }

  test("forward lines: Cherry-picking… while the run runs, and the Cherry-pick expiry text", async () => {
    const m = await mounted();
    await clickWith(row("a.txt"));
    await m.serve();
    await act(async () => pierre.onLines?.({ start: 2, side: "deletions", end: 3, endSide: "additions" }));
    await key(historyBody(), "s");
    await m.answer(m.pending("reviewWorkbench"), reviewed("history-cherry-pick-lines", linesPlan(3)));
    await clickWith(dialogButton("Cherry-pick lines"));
    expect(statusBar()).toContain("Cherry-picking…");
    expect(statusBar()).not.toContain("Reverting");
    await m.answer(m.pending("runWorkbench"), failed("APPROVAL_EXPIRED"));
    expect(statusBar()).toContain("The review expired. Arbareto changed nothing. Select Cherry-pick again.");
  });

  test("Cancel after the opener row left the tree returns the focus to the tree, not to the body", async () => {
    const m = await mounted();
    await opened(m, "a.txt", "r", {}, "history-revert-files", filesPlan(["src/a.txt"]));
    const filter = document.querySelector<HTMLInputElement>('[data-slot="changed-files"] input[type="text"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(filter, "b.txt");
      filter.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await H.settle();
    expect(() => row("a.txt")).toThrow();
    // happy-dom drops the focus of a History file row after the dialog closes (see "Enter right after the open"), so the test records the focus target.
    const focus = HTMLElement.prototype.focus;
    const targets: HTMLElement[] = [];
    HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
      targets.push(this);
      return focus.call(this, options);
    };
    try {
      await clickWith(dialogButton("Cancel"));
    } finally {
      HTMLElement.prototype.focus = focus;
    }
    expect(alertDialog()).toBeNull();
    const last = targets.at(-1)!;
    expect(last === document.body).toBe(false);
    expect(last.matches('[role="treeitem"][tabindex="0"], [role="tree"]') && H.files().contains(last)).toBe(true);
  });

  for (const [name, k, init, action, plan, text] of [
    ["action 2", "R", { shiftKey: true }, "history-reset-files", resetPlan(["src/a.txt"]), `Arbareto reset src/a.txt to the version before ${SHORT}.`],
    ["action 3", "s", {}, "history-cherry-pick-files", filesPlan(["src/a.txt"]), `Arbareto applied the change of ${SHORT} to src/a.txt.`],
    ["action 4", "S", { shiftKey: true }, "history-reset-to-commit-files", resetCommitPlan(["src/a.txt"]), `Arbareto reset src/a.txt to the version in ${SHORT}.`],
  ] as const) {
    test(`${name} success text`, async () => {
      const m = await mounted();
      await opened(m, "a.txt", k, init, action, plan);
      await clickWith(dialogButton(alertDialog()!.querySelectorAll("button")[1]!.textContent!));
      await m.answer(m.pending("runWorkbench"), succeeded(runResult(action, { reverted: 1 })));
      expect(statusBar()).toContain(text);
    });
  }

  // Plan D11 (T066 review item 2): the count of done files uses the word of the action.
  for (const [name, k, init, action, plan, text] of [
    ["action 1", "r", {}, "history-revert-files", filesPlan(["src/a.txt"]), "2 files reverted. 1 file not changed."],
    ["action 2", "R", { shiftKey: true }, "history-reset-files", resetPlan(["src/a.txt"]), "2 files reset. 1 file not changed."],
    ["action 3", "s", {}, "history-cherry-pick-files", filesPlan(["src/a.txt"]), "2 files applied. 1 file not changed."],
    ["action 4", "S", { shiftKey: true }, "history-reset-to-commit-files", resetCommitPlan(["src/a.txt"]), "2 files reset. 1 file not changed."],
  ] as const) {
    test(`${name} mixed outcome: ${text}`, async () => {
      const m = await mounted();
      await opened(m, "a.txt", k, init, action, plan);
      await clickWith(dialogButton(alertDialog()!.querySelectorAll("button")[1]!.textContent!));
      await m.answer(m.pending("runWorkbench"), succeeded(runResult(action, { reverted: 2, "not-changed": 1 })));
      expect(statusBar()).toContain(text);
    });
  }

  test("several files: the count result", async () => {
    const m = await mounted();
    await clickWith(row("a.txt"));
    await clickWith(row("b.txt"), { ctrlKey: true });
    await opened(m, "a.txt", "r", {}, "history-revert-files", filesPlan(["src/a.txt", "src/b.txt"]));
    await clickWith(dialogButton("Revert change"));
    await m.answer(m.pending("runWorkbench"), succeeded(runResult("history-revert-files", { reverted: 2 })));
    expect(statusBar()).toContain(`Arbareto reverted the change of ${SHORT} in 2 files.`);
  });

  test("lines success: the result names the lines, and the line selection clears", async () => {
    const m = await mounted();
    await clickWith(row("a.txt"));
    await m.serve();
    await act(async () => pierre.onLines?.({ start: 2, side: "deletions", end: 3, endSide: "additions" }));
    expect(historyDiff().querySelector('[data-slot="patch-double"]')!.getAttribute("data-lines")).toBe("selected");
    await key(historyBody(), "r");
    await m.answer(m.pending("reviewWorkbench"), reviewed("history-revert-lines", linesPlan(3)));
    await clickWith(dialogButton("Revert lines"));
    await m.answer(m.pending("runWorkbench"), succeeded(runResult("history-revert-lines", { reverted: 1 })));
    expect(statusBar()).toContain(`Arbareto reverted 3 lines of ${SHORT} in src/a.txt.`);
    await m.serve();
    expect(historyDiff().querySelector('[data-slot="patch-double"]')!.getAttribute("data-lines")).toBeNull();
  });
});
