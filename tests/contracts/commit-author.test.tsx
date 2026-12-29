// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, test } from "bun:test";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { pressKey } from "./commit-fake";
import { commitReviewed, fixtureId } from "./bridge-contract";
import { oid } from "./sync-fake";
import {
  button,
  click,
  closeMenus,
  COMMIT_LABEL,
  commitReason,
  commitWith,
  describedBy,
  failed,
  HEAD,
  loadTray,
  mountTray,
  ok,
  openMenu,
  optionItem,
  PUSH_LABEL,
  text,
  typeInto,
  unavailable,
  unmountTrays,
  type Tray,
} from "./commit-options-fake";

// Feature 020 tasks.md T028 (US3). Spec FR-002, FR-007, FR-008, FR-010, FR-011; plan.md D8 (layout answers 2026-12-11), "Texts"; data-model §1; contract Δ3.

printOrigin("../../src/frontend/commit/CommitTray.tsx", import.meta.dir);
registerDom();
await loadTray();

afterEach(unmountTrays);

const LABEL = "Author for this commit";
const VALUE = "Lee Sample <lee@example.com>";
const CHIP = "Author: Lee Sample <lee@example.com>";
const authorField = () => [...document.querySelectorAll<HTMLInputElement>("input")].find((i) => i.getAttribute("aria-label") === LABEL || [...(i.labels ?? [])].some((l) => text(l) === LABEL)) ?? null;
async function openField(t: Tray) {
  await openMenu(t);
  await click(optionItem("Set author…"));
  return authorField();
}
async function applyAuthor(t: Tray, value = VALUE) {
  const field = (await openField(t))!;
  await typeInto(field, value);
  await pressKey(field, "Enter");
}
const ended = (state: string, code?: string) => (state === "succeeded" ? ok({ commitOid: oid(7) }) : failed(code!, state, { commitOid: oid(7) }));
const REPORT = { generation: 1, programs: {}, state: "approved", persistence: "repository", approvalRequired: { reads: false, commit: false, sync: false }, entries: [], hooks: [], trustId: "trust-1" };

describe("author field (FR-007, FR-008, plan.md D8)", () => {
  test("Set author… opens one field prefilled with the author from readCommitIdentity", async () => {
    const t = await mountTray({ draft: "Fix the parser" });
    const field = await openField(t);
    expect(field).not.toBeNull();
    expect(field!.value).toBe(VALUE);
    expect(field!.placeholder).toBe("Name <email>");
    expect(document.activeElement).toBe(field);
  });

  const REFUSED: [string, string, string][] = [
    ["form", "Lee Sample", "Type the author as Name <email>."],
    ["empty", " <lee@example.com>", "The name and the email cannot be empty."],
    ["edge", "Lee Sample  <lee@example.com>", `The name and the email cannot start or end with a space or one of these characters: , : ; < > " \\ '. Git removes them.`],
    ["long", `${"L".repeat(1_100)} <lee@example.com>`, "The author is longer than 1,024 bytes."],
  ];
  for (const [refusal, value, reason] of REFUSED) {
    test(`a ${refusal} value states its reason in the field and as the Commit reason; Commit and Commit and push start nothing`, async () => {
      const t = await mountTray({ draft: "Fix the parser" });
      const field = (await openField(t))!;
      await typeInto(field, value);
      expect(describedBy(field)).toContain(reason);
      // T050, FR-035: the refusal is announced while the field keeps the focus.
      expect([...t.host.querySelectorAll('[role="alert"]')].map((e) => text(e))).toEqual([reason]);
      expect(commitReason(t)).toBe(reason);
      expect(unavailable(button(COMMIT_LABEL, t.host))).toBe(true);
      expect(unavailable(button(PUSH_LABEL, t.host))).toBe(true);
      await click(button(COMMIT_LABEL, t.host));
      await click(button(PUSH_LABEL, t.host));
      expect(t.callsOf("readTrust")).toEqual([]);
      expect(t.callsOf("reviewCommit")).toEqual([]);
    });
  }

  test("Enter applies a valid value as the author chip with Remove author", async () => {
    const t = await mountTray({ draft: "Fix the parser" });
    await applyAuthor(t);
    expect(authorField()).toBeNull();
    expect(text(t.host)).toContain(CHIP);
    await click(button("Remove author", t.host));
    expect(text(t.host)).not.toContain("Author: ");
  });

  test("the review and the commit carry options.author (FR-009, FR-032)", async () => {
    const t = await mountTray({ draft: "Fix the parser" });
    await applyAuthor(t);
    await commitWith(t, ended("succeeded"));
    const author = { name: "Lee Sample", email: "lee@example.com" };
    expect(t.callsOf("reviewCommit")[0]!.payload.options).toEqual({ author });
    expect(t.callsOf("commit")[0]!.payload.options).toEqual({ author });
  });

  test("T048: Commit without Enter uses a valid value that the field holds (user decision 2026-12-21)", async () => {
    const t = await mountTray({ draft: "Fix the parser" });
    await typeInto((await openField(t))!, "Ada Example <ada@example.org>");
    await commitWith(t, ended("succeeded"));
    const author = { name: "Ada Example", email: "ada@example.org" };
    expect(t.callsOf("reviewCommit")[0]!.payload.options).toEqual({ author });
    expect(t.callsOf("commit")[0]!.payload.options).toEqual({ author });
  });

  test("T048: Amend with an untouched prefilled author field sends no author", async () => {
    const t = await mountTray({ amend: { headOid: HEAD.oid, message: "Old message", text: "Old message" } });
    expect((await openField(t))!.value).toBe(VALUE);
    await click(button(COMMIT_LABEL, t.host));
    expect(t.callsOf("reviewCommit")[0]!.payload.options).toBeUndefined();
    await t.reply("reviewCommit", ok({ ...commitReviewed(fixtureId(0x106)), amend: { headOid: HEAD.oid, message: "Old message", upstream: null, rewritesUpstream: false } }));
    expect(t.callsOf("commit")[0]!.payload.options).toBeUndefined();
  });

  for (const key of ["Escape", "Enter"]) {
    test(`${key} during an IME composition keeps the author field open with its text`, async () => {
      const t = await mountTray({ draft: "Fix the parser" });
      const field = (await openField(t))!;
      await typeInto(field, VALUE);
      await pressKey(field, key, { isComposing: true });
      expect(authorField() === field).toBe(true);
      expect(field.value).toBe(VALUE);
    });
  }

  test("T048: Escape on a typed value keeps the earlier applied author", async () => {
    const t = await mountTray({ draft: "Fix the parser" });
    await applyAuthor(t);
    const field = (await openField(t))!;
    await typeInto(field, "Ada Example <ada@example.org>");
    await pressKey(field, "Escape");
    await commitWith(t, ended("succeeded"));
    const author = { name: "Lee Sample", email: "lee@example.com" };
    expect(t.callsOf("reviewCommit")[0]!.payload.options).toEqual({ author });
    expect(t.callsOf("commit")[0]!.payload.options).toEqual({ author });
  });
});

describe("lifetime (FR-002, data-model §1)", () => {
  const STARTED: [string, string?][] = [["succeeded"], ["canceled", "CANCELED"], ["completed-with-effects", "COMPLETED_WITH_EFFECTS"], ["failed-with-effects", "FAILED_WITH_EFFECTS"], ["unknown", "STATE_UNKNOWN"]];
  for (const [state, code] of STARTED) {
    test(`a started commit that ends ${state} resets the override`, async () => {
      const t = await mountTray({ draft: "Fix the parser" });
      await applyAuthor(t);
      expect(text(t.host)).toContain(CHIP);
      await commitWith(t, ended(state, code));
      expect(text(t.host)).not.toContain(CHIP);
    });
  }

  test("a refused review keeps the override", async () => {
    const t = await mountTray({ draft: "Fix the parser" });
    await applyAuthor(t);
    await click(button(COMMIT_LABEL, t.host));
    await t.reply("readTrust", ok(REPORT));
    await t.reply("reviewCommit", failed("STALE_REVIEW"));
    expect(t.callsOf("commit")).toEqual([]);
    expect(text(t.host)).toContain(CHIP);
  });

  test("a commit refused as stale before Git starts keeps the override", async () => {
    const t = await mountTray({ draft: "Fix the parser" });
    await applyAuthor(t);
    await click(button(COMMIT_LABEL, t.host));
    await t.reply("readTrust", ok(REPORT));
    await t.reply("reviewCommit", ok(commitReviewed(fixtureId(0x106))));
    await t.reply("commit", failed("STALE_REVIEW"));
    expect(text(t.host)).toContain(CHIP);
  });

  test("with an override, the workspace keeps showing the committer in the sign-off line (FR-011)", async () => {
    const t = await mountTray({ draft: "Fix the parser" });
    await openMenu(t);
    await click(optionItem("Add Signed-off-by"));
    await closeMenus();
    await applyAuthor(t, "Ada Example <ada@example.org>");
    expect(text(t.host)).toContain("Author: Ada Example <ada@example.org>");
    expect(text(t.host)).toContain('Commit adds "Signed-off-by: Dana Sample <dana@example.com>".');
  });

  test("a commit with another author shows T-changed-author (FR-010, contract Δ3, approved 2026-12-11)", async () => {
    const t = await mountTray({ draft: "Fix the parser" });
    await applyAuthor(t);
    const effects = { head: true, index: true, workingFiles: false, operationState: false };
    await commitWith(t, failed("COMPLETED_WITH_EFFECTS", "completed-with-effects", { commitOid: oid(7), effects, changed: [{ reason: "AUTHOR_DIFFERS", expected: VALUE, actual: "Hook Bot <bot@example.com>" }] }));
    expect(text(t.host)).toContain("The new commit has the author Hook Bot <bot@example.com>, not Lee Sample <lee@example.com>. The result differs from the request.");
  });
});
