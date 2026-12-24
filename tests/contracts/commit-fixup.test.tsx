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
    expect(commitReason(t)).toContain("The Staged list is empty.");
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
    await commitWith(t, ok({}), COMMIT_LABEL, DEV);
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

  test("an Amend check that ends after a worktree switch changes only its own worktree", async () => {
    const t = await mountTray({ fixup: FIXUP });
    await click(amendBox(t.host));
    await t.set({ worktreeKey: OTHER_KEY });
    await t.setTarget({ ...SQUASH, oid: oid(0x32) });
    await t.reply("reviewCommit", amendReview());
    expect(t.target(OTHER_KEY)?.oid).toBe(oid(0x32));
    expect(t.target(KEY)).toBeNull();
    expect(amendBox(t.host).checked).toBe(false);
  });

  test("a detached fixup whose new HEAD shows before the response ends with no branch notice", async () => {
    const t = await mountTray({ head: { state: "detached", oid: HEAD.oid }, fixup: { ...FIXUP, branch: HEAD.oid } });
    await click(button(COMMIT_LABEL, t.host));
    await t.reply("readTrust", ok(REPORT));
    await t.reply("reviewCommit", ok({ ...commitReviewed(fixtureId(0x106)), head: { state: "detached", oid: HEAD.oid } }));
    await t.set({ head: { state: "detached", oid: oid(0x99) } });
    expect(text(t.host)).not.toContain("The current branch changed");
    await t.reply("commit", ok({}));
    expect(text(t.host)).not.toContain("The current branch changed");
    expect(t.target()).toBeNull();
  });

  for (const kind of ["fixup", "squash"] as const) {
    for (const state of ["unknown", "failed-with-effects"] as const) {
      test(`a ${kind} commit that ends ${state} removes the target and says so`, async () => {
        const t = await mountTray({ fixup: { ...FIXUP, kind } });
        await commitWith(t, { ...failed("GIT_FAILED"), state } as never);
        expect(t.target()).toBeNull();
        expect(text(t.host)).toContain(`Arbareto removed the ${kind} target, because the commit can exist. Check History before you commit again.`);
      });
    }
  }

  test("a canceled fixup made no commit, so the target stays", async () => {
    const t = await mountTray({ fixup: FIXUP });
    await commitWith(t, { ...failed("CANCELED"), state: "canceled" } as never);
    expect(t.target()?.oid).toBe(OID);
  });

  for (const [name, setup, start, end, shown] of [
    ["a refused review", {}, COMMIT_LABEL, failed("GIT_FAILED"), "Commit did not start. Git could not check the commit."],
    ["a refused Amend check", {}, null, failed("GIT_FAILED"), "Amend last commit did not start. Git could not check the commit."],
    ["a lost target", { fixup: FIXUP }, COMMIT_LABEL, failed("FIXUP_NOT_CONTAINED"), "The current branch no longer contains commit 000000000031."],
  ] as const) {
    test(`${name} after a worktree switch shows its notice only in its own worktree`, async () => {
      const t = await mountTray({ draft: "My own words", ...setup });
      await click(start === null ? amendBox(t.host) : button(start, t.host));
      if (start !== null) await t.reply("readTrust", ok(REPORT));
      await t.set({ worktreeKey: OTHER_KEY });
      await t.reply("reviewCommit", end);
      expect(text(t.host)).not.toContain(shown);
      await t.set({ worktreeKey: KEY });
      expect(text(t.host)).toContain(shown);
      await t.set({ worktreeKey: OTHER_KEY });
      expect(text(t.host)).not.toContain(shown);
    });
  }

  test("a STALE_REVIEW amend shows the stale text of the status bar", async () => {
    const t = await mountTray({ amend: { headOid: HEAD.oid, message: "Add login form", text: "Add login form" } });
    await click(button(COMMIT_LABEL, t.host));
    await t.reply("reviewCommit", amendReview());
    await t.reply("commit", failed("STALE_REVIEW"));
    expect(text(t.host.querySelector('[role="status"]')!)).toBe(STALE);
  });

  for (const when of ["before the review ends", "while the confirmation is open"] as const) {
    test(`a worktree switch ${when}: the rewrite confirmation shows only in its own worktree, at the next Commit`, async () => {
      const rewrites = ok({ ...commitReviewed(fixtureId(0x107)), amend: { headOid: HEAD.oid, message: "Add login form", upstream: { name: "refs/remotes/origin/main", present: true }, rewritesUpstream: true } });
      const amend = { headOid: HEAD.oid, message: "Add login form", text: "Add login form" };
      const dialog = () => document.querySelector('[role="dialog"]');
      const NOTICE = "Amend last commit needs your confirmation. Select Commit again.";
      const t = await mountTray({ amend });
      await click(button(COMMIT_LABEL, t.host));
      if (when === "while the confirmation is open") {
        await t.reply("reviewCommit", rewrites);
        expect(dialog()).not.toBeNull();
      }
      await t.set({ worktreeKey: OTHER_KEY, amend: null });
      if (when === "before the review ends") await t.reply("reviewCommit", rewrites);
      expect(dialog()).toBeNull();
      expect(text(t.host)).not.toContain(NOTICE);
      await t.set({ worktreeKey: KEY, amend });
      expect(text(t.host)).toContain(NOTICE);
      expect(t.callsOf("commit").length).toBe(0);
      await click(button(COMMIT_LABEL, t.host));
      await t.reply("reviewCommit", rewrites);
      expect(dialog()).not.toBeNull();
      expect(t.callsOf("commit").length).toBe(0);
      await click(button("Amend", dialog()!));
      expect(t.callsOf("commit").map((c) => c.payload)).toMatchObject([{ amend: true, confirmRewrite: true }]);
    });
  }

  test("a late notice of one worktree does not replace the notice that the other worktree shows", async () => {
    const t = await mountTray({ draft: "My own words" });
    await click(button(COMMIT_LABEL, t.host));
    await t.reply("readTrust", ok(REPORT));
    await t.set({ worktreeKey: OTHER_KEY });
    await click(amendBox(t.host));
    await act(async () => t.callsOf("reviewCommit")[1]!.resolve(failed("BUSY")));
    expect(text(t.host)).toContain("Amend last commit did not start. Git is busy or too slow. Try again.");
    await t.reply("reviewCommit", failed("GIT_FAILED"));
    expect(text(t.host)).toContain("Amend last commit did not start. Git is busy or too slow. Try again.");
    await t.set({ worktreeKey: KEY });
    expect(text(t.host)).toContain("Commit did not start. Git could not check the commit.");
  });

  test("a notice before a worktree switch does not show in the other worktree", async () => {
    const t = await mountTray({ fixup: SQUASH });
    await t.set({ head: DEV });
    expect(text(t.host)).toContain("The current branch changed");
    await t.set({ worktreeKey: OTHER_KEY });
    expect(text(t.host)).not.toContain("The current branch changed");
  });

  test("an amend text that changes during the run stays, and the next Commit amends the new commit with it", async () => {
    const t = await mountTray({ amend: { headOid: HEAD.oid, message: "Add login form", text: "Add login form" } });
    await click(button(COMMIT_LABEL, t.host));
    await t.reply("reviewCommit", amendReview());
    await typeInto(t.field(), "Add login form, again");
    await t.reply("commit", ok({ commitOid: "9".repeat(40) }));
    await t.set({ head: { ...HEAD, oid: "9".repeat(40) } });
    expect(t.field().value).toBe("Add login form, again");
    expect(text(t.host)).toContain("Commit replaces commit 999999999999.");
    await click(button(COMMIT_LABEL, t.host));
    await t.reply("reviewCommit", ok({ ...commitReviewed(fixtureId(0x108)), amend: { headOid: "9".repeat(40), message: "Add login form", upstream: null, rewritesUpstream: false } }));
    expect(t.callsOf("commit").at(-1)!.payload).toMatchObject({ amend: true, message: "Add login form, again" });
    await t.reply("commit", ok({ commitOid: oid(0x9a) }));
    expect(t.state.amend).toBeNull();
  });

  test("a commit that ends clears only its own target, not a later one", async () => {
    const t = await mountTray({ fixup: FIXUP });
    await click(button(COMMIT_LABEL, t.host));
    await t.reply("readTrust", ok(REPORT));
    await t.reply("reviewCommit", ok(commitReviewed(fixtureId(0x106))));
    await t.setTarget({ ...SQUASH, oid: oid(0x32) });
    await t.reply("commit", ok({}));
    expect(t.target()?.oid).toBe(oid(0x32));
  });

  test("Commit describes its target", async () => {
    const t = await mountTray({ fixup: FIXUP });
    expect(describedBy(button(COMMIT_LABEL, t.host))).toContain(`Fixup for 000000000031 ${SUBJECT}`);
    await t.setTarget(SQUASH);
    expect(describedBy(button(COMMIT_LABEL, t.host))).toContain(`Squash into 000000000031 ${SUBJECT}`);
  });

  test("an amend text that changes during the review is not lost, and no commit starts", async () => {
    const t = await mountTray({ amend: { headOid: HEAD.oid, message: "Add login form", text: "Add login form" } });
    await click(button(COMMIT_LABEL, t.host));
    await typeInto(t.field(), "Add login form, again");
    await t.reply("reviewCommit", amendReview());
    expect(t.callsOf("commit").length).toBe(0);
    expect(t.state.amend?.text).toBe("Add login form, again");
    expect(text(t.host)).toContain(STALE);
  });
});

describe("the last choice counts, and a late Amend answer changes nothing", () => {
  type T = Awaited<ReturnType<typeof mountTray>>;
  /** Commits and gives the mode that went out. */
  async function sentMode(t: T) {
    await commitWith(t, ok({}));
    const { options } = t.callsOf("commit").at(-1)!.payload as { options?: { fixup?: { kind: string } } };
    return options?.fixup?.kind ?? "plain";
  }
  const shownMode = (t: T) => (amendBox(t.host).checked ? "amend" : (t.target()?.kind ?? "plain"));

  for (const from of ["plain", "fixup", "squash"] as const) {
    const fixup = from === "plain" ? null : from === "fixup" ? FIXUP : SQUASH;
    for (const to of ["plain", "fixup", "squash"] as const) {
      if (from === "plain" && to === "plain") continue;
      for (const answer of [amendReview(), failed("GIT_FAILED")]) {
        test(`${from}, Amend, ${to}, then the late ${answer.state} answer: ${to} shows and goes out`, async () => {
          const t = await mountTray({ fixup, draft: "My own words" });
          await click(amendBox(t.host));
          if (to === "plain") await click(button(`Remove ${from} target`, t.host));
          else await t.setTarget({ ...(to === "fixup" ? FIXUP : SQUASH), oid: oid(0x32) });
          await t.reply("reviewCommit", answer);
          expect(shownMode(t)).toBe(to);
          expect(text(t.host)).not.toContain("Amend last commit did not start");
          expect(draftText(t)).toBe("My own words");
          expect(await sentMode(t)).toBe(to);
        });
      }
    }

    test(`${from}, then Amend last: Amend shows after its answer`, async () => {
      const t = await mountTray({ fixup });
      await click(amendBox(t.host));
      await t.reply("reviewCommit", amendReview());
      expect(shownMode(t)).toBe("amend");
      expect(t.target()).toBeNull();
    });

    test(`${from}, Amend, then Commit during the load: Commit is unavailable, and it amends after the answer`, async () => {
      const t = await mountTray({ fixup, draft: "My own words" });
      await click(amendBox(t.host));
      for (const label of [COMMIT_LABEL, "Commit and push (Ctrl+Shift+Enter)"]) {
        expect(unavailable(button(label, t.host))).toBe(true);
        expect(describedBy(button(label, t.host))).toContain("Loading…");
        await click(button(label, t.host));
      }
      for (const shiftKey of [false, true]) await press(t.field(), "Enter", { ctrlKey: true, shiftKey });
      expect(t.callsOf("readTrust").length + t.callsOf("commit").length).toBe(0);
      await t.reply("reviewCommit", amendReview());
      await click(button(COMMIT_LABEL, t.host));
      await t.reply("reviewCommit", amendReview());
      expect(t.callsOf("commit").map((c) => c.payload)).toMatchObject([{ amend: true, message: "Add login form" }]);
    });

    test(`${from}, a refused Amend check makes Commit available again`, async () => {
      const t = await mountTray({ fixup, draft: "My own words" });
      await click(amendBox(t.host));
      await t.reply("reviewCommit", failed("GIT_FAILED"));
      expect(await sentMode(t)).toBe(from);
    });

    test(`${from}, Commit, then Amend during the review: no ${from} commit starts`, async () => {
      const t = await mountTray({ fixup, draft: "My own words" });
      await click(button(COMMIT_LABEL, t.host));
      await t.reply("readTrust", ok(REPORT));
      await click(amendBox(t.host));
      await t.reply("reviewCommit", ok(commitReviewed(fixtureId(0x106))));
      expect(t.callsOf("commit").length).toBe(0);
      await t.reply("reviewCommit", amendReview());
      expect(shownMode(t)).toBe("amend");
    });
  }

  test("Amend, a target, Remove, Amend: only the second check counts", async () => {
    const t = await mountTray({});
    await click(amendBox(t.host));
    await t.setTarget(FIXUP);
    await click(button("Remove fixup target", t.host));
    await click(amendBox(t.host));
    expect(t.callsOf("reviewCommit").length).toBe(2);
    await t.reply("reviewCommit", amendReview("Older"));
    expect(shownMode(t)).toBe("plain");
    await t.reply("reviewCommit", amendReview("Newer"));
    expect(t.state.amend?.text).toBe("Newer");
  });

  test("Amend off during the review of an amend starts no commit", async () => {
    const t = await mountTray({ amend: { headOid: HEAD.oid, message: "Add login form", text: "Add login form" }, draft: "My own words" });
    await click(button(COMMIT_LABEL, t.host));
    await click(amendBox(t.host));
    await t.reply("reviewCommit", amendReview());
    expect(t.callsOf("commit").length).toBe(0);
    expect(shownMode(t)).toBe("plain");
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

  test("a move of HEAD with the menu open runs a new check, and the earlier answer changes nothing", async () => {
    const world = menuWorld();
    world.answers.readFixupTarget = undefined;
    const double = await mountWorkbench(workbench, world);
    await rightClick(option(B));
    const first = double.pending("readFixupTarget");
    world.head = { state: "branch", target: "refs/heads/dev", oid: A };
    await press(document.body, "F5");
    expect(menu()).not.toBeNull();
    expect(double.count("readFixupTarget")).toBe(2);
    await answer(first, ok({ contained: true }));
    expect(itemReasons()).toEqual(["Loading…", "Loading…"]);
    await answer(double.pending("readFixupTarget"), ok({ contained: false }));
    expect(itemReasons()).toEqual(Array(2).fill("The current branch does not contain this commit."));
  });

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

describe("History unmounts the tray while a commit is checked (data-model §1)", () => {
  type Double = Awaited<ReturnType<typeof mountWorkbench>>;
  const pick = async (id: string, label = "Create fixup commit") => {
    await click(button("History", views()));
    expect(message()).toBeNull();
    await rightClick(option(id));
    await click(menuItem(label));
  };
  /** Clicks Commit and answers the trust read. The review stays open. */
  async function startCommit(double: Double) {
    await click(button(COMMIT_LABEL));
    if (double.pending("readTrust") !== undefined) await answer(double.pending("readTrust"), ok(REPORT));
    expect(double.pending("reviewCommit")).toBeDefined();
  }
  const review = (double: Double) => answer(double.pending("reviewCommit"), ok(commitReviewed(fixtureId(0x106))));
  const mount = async () => mountWorkbench(workbench, menuWorld({ entries: staged }));

  test("a fixup of B, then C from History during the review: no commit, the stale text, and C stays", async () => {
    const double = await mount();
    await pick(B);
    await startCommit(double);
    await pick(C);
    await review(double);
    expect(double.count("commit")).toBe(0);
    expect(text(chip()!)).toContain(C.slice(0, 12));
    expect(text()).toContain(STALE);
  });

  test("a target chosen during the trust read stops a plain commit before its review", async () => {
    const double = await mount();
    await click(button("Commit", views()));
    await typeInto(message(), "My own words");
    await click(button(COMMIT_LABEL));
    const trust = double.pending("readTrust");
    await pick(B);
    await answer(trust, ok(REPORT));
    expect(double.count("reviewCommit")).toBe(0);
    expect(text()).toContain(STALE);
  });

  test("Remove after the return stops the reviewed fixup", async () => {
    const double = await mount();
    await pick(B);
    await startCommit(double);
    await click(button("History", views()));
    await click(button("Commit", views()));
    await click(button("Remove fixup target"));
    await review(double);
    expect(double.count("commit")).toBe(0);
    expect(text()).toContain(STALE);
  });

  test("Amend after the return stops the reviewed fixup", async () => {
    const double = await mount();
    await pick(B);
    await startCommit(double);
    const first = double.pending("reviewCommit");
    await click(button("History", views()));
    await click(button("Commit", views()));
    await click(amendBox());
    await answer(first, ok(commitReviewed(fixtureId(0x106))));
    expect(double.count("commit")).toBe(0);
    await answer(double.pending("reviewCommit"), amendReview());
    expect(amendBox().checked).toBe(true);
    expect(chip()).toBeNull();
  });

  test("a plain commit stops when a target is chosen during the review, and the draft stays", async () => {
    const double = await mount();
    await click(button("Commit", views()));
    await typeInto(message(), "My own words");
    await startCommit(double);
    await pick(B, "Create squash commit");
    await review(double);
    expect(double.count("commit")).toBe(0);
    expect(text()).toContain(STALE);
    expect(message().value).toBe("My own words");
  });

  test("History and back with no other choice: the reviewed fixup runs once and ends its target", async () => {
    const double = await mount();
    await pick(B);
    await startCommit(double);
    await click(button("History", views()));
    await click(button("Commit", views()));
    await review(double);
    expect(double.count("commit")).toBe(1);
    await answer(double.pending("commit"), ok({}));
    expect(chip()).toBeNull();
  });

  test("a refusal that arrives while History shows waits in the Commit view", async () => {
    const double = await mount();
    await pick(B);
    await startCommit(double);
    await click(button("History", views()));
    await answer(double.pending("reviewCommit"), failed("GIT_FAILED"));
    await click(button("Commit", views()));
    expect(text()).toContain("Commit did not start. Git could not check the commit.");
  });

  for (const [name, change] of [
    ["an edit of the amend text", () => typeInto(message(), "Add login form, again")],
    ["Amend off", () => click(amendBox())],
  ] as const) {
    test(`${name} after the return stops the amend with the stale text`, async () => {
      const review = ok({ ...commitReviewed(fixtureId(0x107)), amend: { headOid: A, message: "Add login form", upstream: null, rewritesUpstream: false } });
      const double = await mount();
      await click(button("Commit", views()));
      await click(amendBox());
      await answer(double.pending("reviewCommit"), review);
      await startCommit(double);
      await click(button("History", views()));
      await click(button("Commit", views()));
      await change();
      await answer(double.pending("reviewCommit"), review);
      expect(double.count("commit")).toBe(0);
      expect(text()).toContain(STALE);
    });
  }

  test("a new target from History removes the text of an earlier refusal", async () => {
    const double = await mount();
    await pick(B);
    await startCommit(double);
    await click(button("History", views()));
    await answer(double.pending("reviewCommit"), failed("GIT_FAILED"));
    await pick(C);
    expect(text(chip()!)).toContain(C.slice(0, 12));
    expect(text()).not.toContain("Commit did not start");
  });

  test("Commit stays unavailable after History and back while the Amend check loads", async () => {
    const double = await mount();
    await click(button("Commit", views()));
    await typeInto(message(), "My own words");
    await click(amendBox());
    await click(button("History", views()));
    await click(button("Commit", views()));
    expect(unavailable(button(COMMIT_LABEL))).toBe(true);
    await answer(double.pending("reviewCommit"), amendReview());
    expect(unavailable(button(COMMIT_LABEL))).toBe(false);
  });

  for (const when of ["before the review ends", "while the confirmation is open"] as const) {
    test(`an amend that needs the rewrite confirmation, History ${when}: no amend, and the notice asks for Commit again`, async () => {
      const rewrites = ok({ ...commitReviewed(fixtureId(0x107)), amend: { headOid: A, message: "Add login form", upstream: { name: "refs/remotes/origin/main", present: true }, rewritesUpstream: true } });
      const dialogText = () => document.querySelector('[role="dialog"]')?.textContent ?? "";
      const double = await mount();
      await click(button("Commit", views()));
      await click(amendBox());
      await answer(double.pending("reviewCommit"), rewrites);
      await startCommit(double);
      if (when !== "before the review ends") await answer(double.pending("reviewCommit"), rewrites);
      const history = [...document.querySelectorAll("button")].find((b) => b.textContent === "History")!;
      await click(history);
      expect(message()).toBeNull();
      if (when === "before the review ends") await answer(double.pending("reviewCommit"), rewrites);
      await click(button("Commit", views()));
      expect(double.count("commit")).toBe(0);
      expect(amendBox().checked).toBe(true);
      expect(text()).toContain("Amend last commit needs your confirmation. Select Commit again.");
      expect(text()).not.toContain(STALE);
      await startCommit(double);
      await answer(double.pending("reviewCommit"), rewrites);
      expect(dialogText()).toContain("Amend rewrites commit");
      expect(double.count("commit")).toBe(0);
    });
  }

  test("a second Commit after the return replaces the first with no stale text", async () => {
    const double = await mount();
    await pick(B);
    await startCommit(double);
    const first = double.pending("reviewCommit");
    await click(button("History", views()));
    await click(button("Commit", views()));
    await click(button(COMMIT_LABEL));
    await answer(first, ok(commitReviewed(fixtureId(0x106))));
    expect(double.count("commit")).toBe(0);
    expect(text()).not.toContain(STALE);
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

  for (const label of ["Create fixup commit", "Create squash commit"] as const) {
    test(`${label} in History during the Amend check wins over its late answer`, async () => {
      const double = await mountWorkbench(workbench, menuWorld({ entries: staged }));
      await click(button("Commit", views()));
      await click(amendBox());
      await click(button("History", views()));
      await rightClick(option(B));
      await click(menuItem(label));
      await answer(double.pending("reviewCommit"), amendReview());
      expect(amendBox().checked).toBe(false);
      expect(text(chip()!)).toContain(B.slice(0, 12));
    });
  }

  test("Amend, then History and back with no other choice: the late answer still checks Amend", async () => {
    const double = await mountWorkbench(workbench, menuWorld({ entries: staged }));
    await click(button("Commit", views()));
    await click(amendBox());
    await click(button("History", views()));
    await answer(double.pending("reviewCommit"), amendReview());
    await click(button("Commit", views()));
    expect(amendBox().checked).toBe(true);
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
