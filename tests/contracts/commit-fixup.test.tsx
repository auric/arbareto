// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { commitReviewed, fixtureId } from "./bridge-contract";
import { views } from "./commit-fake";
import { A, B, C, keyMenu, menu, menuWorld, option, rightClick } from "./commit-menu-fake";
import { closeMenus, COMMIT_LABEL, commitReason, commitWith, describedBy, draftText, failed, type Fixup, HEAD, KEY, loadTray, mountTray, ok, OTHER_KEY, REPORT, template, typeInto, unavailable, unmountTrays } from "./commit-options-fake";
import { stubLayout } from "./history-fake";
import { answer, button, click, itemLabel, menuItem, mountWorkbench, oid, press, text, unmountAll } from "./sync-fake";

// Feature 020 tasks.md T031 (US4). Spec FR-013 to FR-016, plan.md D8 and "Texts", data-model §1 and §2, contract Δ1, Δ3, and Δ7.

printOrigin("../../src/frontend/commit/CommitTray.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/CommitActions.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/fixup-items.ts", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");
await loadTray();

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(async () => {
  await unmountTrays();
  await unmountAll();
});

const OID = oid(0x31);
const SUBJECT = "Move the session timeout into settings";
const FIXUP: Fixup = { kind: "fixup", oid: OID, shortId: "000000000031", subject: SUBJECT };
const SQUASH: Fixup = { ...FIXUP, kind: "squash" };
const STALE = "The repository changed before the action started. Arbareto changed nothing. Try again.";
const EMPTY_MESSAGE = "The commit message is empty.";
const DEV = { state: "branch", target: "refs/heads/dev", oid: HEAD.oid } as const;
const chip = (from: ParentNode = document) => from.querySelector('[data-slot="target-chip"]');
const amendBox = (from: ParentNode = document) => from.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
const amendReview = (message = "Add login form") => ok({ ...commitReviewed(fixtureId(0x107)), amend: { headOid: HEAD.oid, message, upstream: null, rewritesUpstream: false } });

describe("the fixup in the Commit view (FR-014, data-model §2)", () => {
  test("the chip names the target, the editor is unavailable with its reason, and no message is needed", async () => {
    const t = await mountTray({ fixup: FIXUP });
    expect(text(chip(t.host)!)).toBe(`Fixup for 000000000031 ${SUBJECT}`);
    expect(t.field().readOnly).toBe(true);
    expect(t.field().getAttribute("aria-disabled")).toBe("true");
    expect(t.field().placeholder).toBe("A fixup commit takes its message from commit 000000000031.");
    expect(describedBy(t.field())).toContain("A fixup commit takes its message from commit 000000000031.");
    expect(unavailable(button(COMMIT_LABEL, t.host))).toBe(false);
  });

  test("the review and the commit bind the kind and the full object ID; the typed draft is not sent and shows again", async () => {
    const t = await mountTray({ fixup: FIXUP, draft: "My own words" });
    expect(t.field().value).toBe("");
    await commitWith(t, ok({}));
    expect(t.callsOf("reviewCommit")[0]!.payload.options).toEqual({ fixup: { kind: "fixup", oid: OID } });
    expect(t.callsOf("commit")[0]!.payload).toMatchObject({ message: "", options: { fixup: { kind: "fixup", oid: OID } } });
    expect(t.target()).toBeNull();
    expect(draftText(t)).toBe("My own words");
    expect(t.field().value).toBe("My own words");
    expect(t.field().readOnly).toBe(false);
  });

  test("an empty Staged list still blocks Commit", async () => {
    const t = await mountTray({ fixup: FIXUP, staged: 0 });
    expect(commitReason(t)).toBe("The Staged list is empty.");
  });

  test("Remove fixup target gives the draft back and moves the focus to the editor", async () => {
    const t = await mountTray({ fixup: FIXUP, draft: "My own words" });
    await click(button("Remove fixup target", t.host));
    expect(t.target()).toBeNull();
    expect(t.field().value).toBe("My own words");
    expect(document.activeElement === t.field()).toBe(true);
  });

  test("an unchanged template does not block a fixup, and it blocks the next normal commit", async () => {
    const TEXT = "Subject line\n";
    const t = await mountTray({ answers: { readCommitTemplate: () => template({ state: "loaded", path: "t.txt", scope: "global", origin: "file:sample", text: TEXT }) } });
    expect(commitReason(t)).toBe("The message is still the template. Edit it first.");
    await t.setTarget(FIXUP);
    expect(unavailable(button(COMMIT_LABEL, t.host))).toBe(false);
    await commitWith(t, ok({}));
    expect(t.field().value).toBe(TEXT);
    expect(commitReason(t)).toBe("The message is still the template. Edit it first.");
  });
});

describe("the squash in the Commit view (FR-014, data-model §2)", () => {
  test("the chip and the hint name the target, and the editor takes text", async () => {
    const t = await mountTray({ fixup: SQUASH });
    expect(text(chip(t.host)!)).toBe(`Squash into 000000000031 ${SUBJECT}`);
    expect(text(t.host)).toContain(`Optional. Git adds this text after "squash! ${SUBJECT}".`);
    expect(t.field().readOnly).toBe(false);
    button("Remove squash target", t.host);
  });

  for (const [name, draft, sent] of [
    ["no text", undefined, ""],
    ["only white space", " \n", ""],
    ["a typed text", "More detail", "More detail"],
  ] as const) {
    test(`${name}: the commit sends ${JSON.stringify(sent)}`, async () => {
      const t = await mountTray({ fixup: SQUASH, draft });
      expect(text(t.host)).not.toContain(EMPTY_MESSAGE);
      await commitWith(t, ok({}));
      expect(t.callsOf("commit")[0]!.payload).toMatchObject({ message: sent, options: { fixup: { kind: "squash", oid: OID } } });
      expect(draftText(t)).toBe("");
      expect(t.target()).toBeNull();
    });
  }

  test("control and bidirectional characters of the subject show in the escaped form", async () => {
    const t = await mountTray({ fixup: { ...SQUASH, subject: "a\u202eb\u0007c" } });
    expect(text(chip(t.host)!)).toBe("Squash into 000000000031 a\\u{202E}b\\u{07}c");
    expect(t.host.textContent).not.toMatch(/\p{Bidi_Control}|\u0007/u);
  });
});

describe("Amend and the target exclude each other (data-model §1)", () => {
  test("Amend last commit clears the target, and the draft stays", async () => {
    const t = await mountTray({ fixup: SQUASH, draft: "My own words" });
    await click(amendBox(t.host));
    expect(t.target()).not.toBeNull();
    await t.reply("reviewCommit", amendReview());
    expect(t.state.amend?.text).toBe("Add login form");
    expect(t.target()).toBeNull();
    expect(chip(t.host)).toBeNull();
    expect(draftText(t)).toBe("My own words");
  });

  test("a refused Amend keeps the target", async () => {
    const t = await mountTray({ fixup: FIXUP });
    await click(amendBox(t.host));
    await t.reply("reviewCommit", failed("GIT_FAILED"));
    expect(t.target()?.oid).toBe(OID);
  });
});

describe("a target never goes into the wrong commit (FR-016)", () => {
  test("a branch switch removes the target and says so, also when the commit ID stays the same", async () => {
    const t = await mountTray({ fixup: SQUASH, draft: "My own words" });
    await t.set({ head: DEV });
    expect(t.target()).toBeNull();
    expect(chip(t.host)).toBeNull();
    expect(text(t.host)).toContain("The current branch changed, so Arbareto removed the squash target.");
    await commitWith(t, ok({}));
    expect(t.callsOf("commit")[0]!.payload.options).toBeUndefined();
  });

  test("a move of a detached HEAD removes the target", async () => {
    const t = await mountTray({ head: { state: "detached", oid: HEAD.oid }, fixup: { ...FIXUP, branch: HEAD.oid } });
    expect(chip(t.host)).not.toBeNull();
    await t.set({ head: { state: "detached", oid: oid(0x99) } });
    expect(t.target()).toBeNull();
  });

  test("a new commit on the same branch keeps the target; the review then refuses a target that HEAD lost", async () => {
    const t = await mountTray({ fixup: FIXUP });
    await t.set({ head: { ...HEAD, oid: oid(0x99) } });
    expect(t.target()?.oid).toBe(OID);
    await click(button(COMMIT_LABEL, t.host));
    await t.reply("readTrust", ok(REPORT));
    await t.reply("reviewCommit", failed("FIXUP_NOT_CONTAINED"));
    expect(text(t.host)).toContain("The current branch no longer contains commit 000000000031. Arbareto created no commit.");
    expect(text(t.host)).not.toContain("FIXUP_NOT_CONTAINED");
    expect(t.target()).toBeNull();
    expect(t.callsOf("commit").length).toBe(0);
  });

  for (const code of ["STALE_REVIEW", "REPOSITORY_CHANGED"]) {
    test(`a ${code} refusal of the review shows the stale text and keeps the target`, async () => {
      const t = await mountTray({ fixup: FIXUP });
      await click(button(COMMIT_LABEL, t.host));
      await t.reply("readTrust", ok(REPORT));
      await t.reply("reviewCommit", failed(code));
      expect(text(t.host)).toContain(STALE);
      expect(text(t.host)).not.toContain(code);
      expect(t.target()?.oid).toBe(OID);
    });
  }

  test("a STALE_REVIEW refusal of the commit shows the stale text and keeps the target", async () => {
    const t = await mountTray({ fixup: FIXUP });
    await commitWith(t, failed("STALE_REVIEW"));
    expect(text(t.host)).toContain(STALE);
    expect(t.target()?.oid).toBe(OID);
  });

  for (const [name, change] of [
    ["Remove", (t: Awaited<ReturnType<typeof mountTray>>) => click(button("Remove squash target", t.host))],
    ["a branch switch", (t: Awaited<ReturnType<typeof mountTray>>) => t.set({ head: DEV })],
  ] as const) {
    test(`${name} during the review starts no commit`, async () => {
      const t = await mountTray({ fixup: SQUASH, draft: "My own words" });
      await click(button(COMMIT_LABEL, t.host));
      await t.reply("readTrust", ok(REPORT));
      await change(t);
      await t.reply("reviewCommit", ok(commitReviewed(fixtureId(0x106))));
      expect(t.callsOf("commit").length).toBe(0);
      expect(draftText(t)).toBe("My own words");
    });
  }

  test("each worktree keeps its own target, and a commit that ends after the switch clears only its own", async () => {
    const t = await mountTray({ fixup: FIXUP });
    await click(button(COMMIT_LABEL, t.host));
    await t.reply("readTrust", ok(REPORT));
    await t.reply("reviewCommit", ok(commitReviewed(fixtureId(0x106))));
    await t.set({ worktreeKey: OTHER_KEY });
    expect(chip(t.host)).toBeNull();
    await t.setTarget({ ...SQUASH, oid: oid(0x32) });
    await t.reply("commit", ok({}));
    expect(t.target(KEY)).toBeNull();
    expect(t.target(OTHER_KEY)?.oid).toBe(oid(0x32));
  });
});

const ITEMS = ["Create fixup commit", "Create squash commit"] as const;
const itemReasons = () => ITEMS.map((label) => describedBy(menuItem(label)) || null);
const message = () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Commit message"]')!;
const staged = [{ entryId: "e1", category: "staged", path: "a.ts", pathBytes: "YS50cw==" }] as never;

describe("the two History items (FR-013, FR-015)", () => {
  test("they follow Revert, show Loading… during the check, and then follow `contained`", async () => {
    const world = menuWorld();
    world.answers.readFixupTarget = undefined;
    const double = await mountWorkbench(workbench, world);
    await rightClick(option(B));
    const labels = [...menu()!.querySelectorAll('[role="menuitem"]')].map(itemLabel);
    expect(labels.slice(labels.indexOf("Revert commit…") + 1, labels.indexOf("Revert commit…") + 3)).toEqual([...ITEMS]);
    expect(itemReasons()).toEqual(["Loading…", "Loading…"]);
    expect(double.pending("readFixupTarget")!.args[1]).toEqual({ oid: B });
    await answer(double.pending("readFixupTarget"), ok({ contained: false }));
    expect(itemReasons()).toEqual(Array(2).fill("The current branch does not contain this commit."));
    await click(menuItem(ITEMS[0]));
    expect(document.querySelector('textarea[aria-label="Commit message"]')).toBeNull();
    await closeMenus();
    await rightClick(option(C));
    expect(itemReasons()).toEqual(["Loading…", "Loading…"]);
    await answer(double.pending("readFixupTarget"), ok({ contained: true }));
    expect(itemReasons()).toEqual([null, null]);
  });

  test("an answer for an earlier menu changes nothing", async () => {
    const world = menuWorld();
    world.answers.readFixupTarget = undefined;
    const double = await mountWorkbench(workbench, world);
    await rightClick(option(B));
    const first = double.pending("readFixupTarget");
    await closeMenus();
    await rightClick(option(C));
    await answer(first, ok({ contained: true }));
    expect(itemReasons()).toEqual(["Loading…", "Loading…"]);
  });

  for (const [code, reason] of [
    ["GIT_FAILED", "Arbareto cannot check whether the current branch contains this commit. Open the menu again."],
    ["REPOSITORY_CHANGED", STALE],
  ] as const) {
    test(`${code} makes them unavailable and shows no code`, async () => {
      const world = menuWorld();
      world.answers.readFixupTarget = () => failed(code);
      await mountWorkbench(workbench, world);
      await rightClick(option(B));
      expect(itemReasons()).toEqual([reason, reason]);
    });
  }

  for (const [name, fields, reason] of [
    ["a merge", { operationState: "merging" }, "Finish or abort the merge or rebase first."],
    ["an unborn branch", { head: { state: "unborn", target: "refs/heads/main" } }, "The branch has no commits yet."],
  ] as const) {
    test(`${name} makes them unavailable, and no check runs`, async () => {
      const double = await mountWorkbench(workbench, menuWorld(fields as never));
      await rightClick(option(B));
      expect(itemReasons()).toEqual([reason, reason]);
      expect(double.count("readFixupTarget")).toBe(0);
    });
  }

  test("a detached HEAD keeps them available", async () => {
    await mountWorkbench(workbench, menuWorld({ head: { state: "detached", oid: A } } as never));
    await rightClick(option(B));
    expect(itemReasons()).toEqual([null, null]);
  });
});

describe("a History item opens the Commit view with its target (FR-013, plan.md D8 Focus)", () => {
  for (const [label, chipText, focused] of [
    ["Create fixup commit", `Fixup for ${B.slice(0, 12)} Commit 1`, () => button(COMMIT_LABEL)],
    ["Create squash commit", `Squash into ${B.slice(0, 12)} Commit 1`, message],
  ] as const) {
    test(`${label} by keyboard moves the focus, and a later view switch does not`, async () => {
      await mountWorkbench(workbench, menuWorld({ entries: staged }));
      await keyMenu(B);
      await act(async () => menuItem(label).focus());
      await press(menuItem(label), "Enter");
      expect(menu()).toBeNull();
      expect(text(chip()!)).toBe(chipText);
      expect(document.activeElement === focused()).toBe(true);
      await click(button("History", views()));
      await click(button("Commit", views()));
      expect(text(chip()!)).toBe(chipText);
      expect(document.activeElement === focused()).toBe(false);
    });
  }

  test("a branch switch while History shows removes the target before a commit can use it", async () => {
    const world = menuWorld({ entries: staged });
    await mountWorkbench(workbench, world);
    await rightClick(option(B));
    await click(menuItem("Create squash commit"));
    await click(button("History", views()));
    world.head = { state: "branch", target: "refs/heads/dev", oid: A };
    await press(document.body, "F5");
    await click(button("Commit", views()));
    expect(chip()).toBeNull();
    expect(text()).toContain("The current branch changed, so Arbareto removed the squash target.");
  });

  test("a target clears an unchanged amend; a changed amend text blocks the items, so no text is lost", async () => {
    const double = await mountWorkbench(workbench, menuWorld({ entries: staged }));
    await click(button("Commit", views()));
    await click(amendBox());
    await answer(double.pending("reviewCommit"), amendReview());
    await typeInto(message(), "Add login form, again");
    await click(button("History", views()));
    await rightClick(option(B));
    expect(itemReasons()).toEqual(Array(2).fill("The commit message for Amend last commit has your changes. Commit it or clear Amend last commit first."));
    await closeMenus();
    await click(button("Commit", views()));
    await typeInto(message(), "Add login form");
    await click(button("History", views()));
    await rightClick(option(B));
    await click(menuItem("Create fixup commit"));
    expect(amendBox().checked).toBe(false);
    expect(chip()).not.toBeNull();
  });
});
