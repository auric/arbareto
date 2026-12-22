// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, test } from "bun:test";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { oid } from "./sync-fake";
import { AUTHOR, click, closeMenus, commitWith, failed, identity, KEY, loadTray, mountTray, OTHER_KEY, openMenu, optionItem, text, unmountTrays, type Tray } from "./commit-options-fake";

// Feature 020 tasks.md T025 (US2). Spec FR-003 to FR-006; plan.md D5, D9, "Texts"; research.md R10, R11; data-model §1; contract Δ3.

printOrigin("../../src/frontend/commit/CommitTray.tsx", import.meta.dir);
registerDom();
await loadTray();

afterEach(unmountTrays);

const STORAGE = "arbareto.signoff.v1";
const ITEM = "Add Signed-off-by";
const LINE = 'Commit adds "Signed-off-by: Dana Sample <dana@example.com>".';
const stored = () => JSON.parse(localStorage.getItem(STORAGE) ?? "null") as unknown;
async function checked(t: Tray) {
  await openMenu(t);
  const value = optionItem(ITEM).getAttribute("aria-checked");
  await closeMenus();
  return value;
}
async function toggle(t: Tray) {
  await openMenu(t);
  await click(optionItem(ITEM));
  await closeMenus();
}

describe("trailer line (FR-004, FR-005, plan.md D5)", () => {
  test("sign-off is off by default and shows no trailer line", async () => {
    const t = await mountTray();
    await openMenu(t);
    expect(optionItem(ITEM).getAttribute("role")).toBe("menuitemcheckbox");
    expect(optionItem(ITEM).getAttribute("aria-checked")).toBe("false");
    await closeMenus();
    expect(text(t.host)).not.toContain("Signed-off-by:");
  });

  test("on, the line shows the committer from readCommitIdentity, not the author", async () => {
    const t = await mountTray();
    expect(t.callsOf("readCommitIdentity").length).toBeGreaterThanOrEqual(1);
    await toggle(t);
    expect(await checked(t)).toBe("true");
    expect(text(t.host)).toContain(LINE);
    expect(text(t.host)).not.toContain("Signed-off-by: Lee Sample");
  });

  test("a missing committer email shows T-signoff-noident with the key, and no trailer line", async () => {
    const t = await mountTray({ answers: { readCommitIdentity: () => identity({ author: AUTHOR, committer: { missing: "email", keys: ["user.email"] } }) } });
    await toggle(t);
    expect(await checked(t)).toBe("true");
    expect(text(t.host)).toContain("Sign-off needs user.email in Git settings.");
    expect(text(t.host)).not.toContain("Commit adds");
  });

  test("the review and the commit carry options.signoff (FR-005, FR-032)", async () => {
    const t = await mountTray({ draft: "Fix the parser" });
    await toggle(t);
    await commitWith(t, { requestId: "r", operationId: crypto.randomUUID(), state: "succeeded", result: { commitOid: oid(7) } } as never);
    expect(t.callsOf("reviewCommit")[0]!.payload.options).toEqual({ signoff: true });
    expect(t.callsOf("commit")[0]!.payload.options).toEqual({ signoff: true });
  });

  test("a commit without the trailer shows T-changed-signoff (FR-006, contract Δ3, approved 2026-12-11)", async () => {
    const t = await mountTray({ draft: "Fix the parser" });
    await toggle(t);
    const effects = { head: true, index: true, workingFiles: false, operationState: false };
    await commitWith(t, failed("COMPLETED_WITH_EFFECTS", "completed-with-effects", { commitOid: oid(7), effects, changed: [{ reason: "SIGNOFF_MISSING", expected: "Dana Sample <dana@example.com>" }] }));
    expect(text(t.host)).toContain("The new commit has no Signed-off-by trailer for Dana Sample <dana@example.com>. The result differs from the request.");
  });
});

describe("persistence per worktree (FR-003, plan.md D9, research.md R10)", () => {
  test("a toggle writes the worktree key into arbareto.signoff.v1, and the state holds for that worktree only", async () => {
    const t = await mountTray();
    await toggle(t);
    expect(stored()).toEqual([KEY]);
    await t.set({ worktreeKey: OTHER_KEY });
    expect(await checked(t)).toBe("false");
    expect(text(t.host)).not.toContain(LINE);
    await t.set({ worktreeKey: KEY });
    expect(await checked(t)).toBe("true");
    expect(text(t.host)).toContain(LINE);
  });

  test("a new tray reads the stored state at open", async () => {
    localStorage.setItem(STORAGE, JSON.stringify([KEY]));
    const on = await mountTray();
    expect(text(on.host)).toContain(LINE);
    const off = await mountTray({ worktreeKey: OTHER_KEY });
    expect(text(off.host)).not.toContain("Commit adds");
  });

  test("turning it off removes the key", async () => {
    localStorage.setItem(STORAGE, JSON.stringify([OTHER_KEY, KEY]));
    const t = await mountTray();
    expect(text(t.host)).toContain(LINE);
    await toggle(t);
    expect(stored()).toEqual([OTHER_KEY]);
    expect(text(t.host)).not.toContain(LINE);
  });

  for (const value of ["not json", "{}", "null", '"' + KEY + '"', `{"${KEY}":true}`]) {
    test(`malformed storage ${JSON.stringify(value)} reads as empty`, async () => {
      localStorage.setItem(STORAGE, value);
      const t = await mountTray();
      expect(await checked(t)).toBe("false");
      await toggle(t);
      expect(stored()).toEqual([KEY]);
    });
  }

  test("an entry that fails the fingerprint schema is dropped alone", async () => {
    localStorage.setItem(STORAGE, JSON.stringify(["zz", 7, KEY.toUpperCase(), KEY]));
    const t = await mountTray();
    expect(text(t.host)).toContain(LINE);
  });

  test("the list holds at most 1,000 entries", async () => {
    const old = Array.from({ length: 1_000 }, (_, i) => (i + 1).toString(16).padStart(64, "0"));
    localStorage.setItem(STORAGE, JSON.stringify(old));
    const t = await mountTray();
    await toggle(t);
    const list = stored() as string[];
    expect(list.length).toBe(1_000);
    expect(list).toContain(KEY);
    expect(old.filter((k) => !list.includes(k)).length).toBe(1);
  });
});
