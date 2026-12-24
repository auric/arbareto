// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, test } from "bun:test";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { oid } from "./sync-fake";
import {
  alertDialog,
  button,
  click,
  commitReason,
  commitWith,
  describedBy,
  draftText,
  loadTray,
  mountTray,
  ok,
  openMenu,
  optionItem,
  template,
  text,
  typeInto,
  unavailable,
  unmountTrays,
  type TraySetup,
} from "./commit-options-fake";

// Feature 020 tasks.md T034 (US5). Spec FR-022, FR-025 to FR-028; plan.md D7, D8, "Texts"; data-model §2, §4, §5; contract Δ6.

printOrigin("../../src/frontend/commit/CommitTray.tsx", import.meta.dir);
registerDom();
await loadTray();

afterEach(unmountTrays);

const PATH = ".gitmessage.txt";
const TEXT = "Subject line\n\nDetails\n";
const ITEM = "Start from template";
const UNCHANGED = "The message is still the template. Edit it first.";
const loaded = (scope: string, text = TEXT) => template({ state: "loaded", path: PATH, scope, origin: "file:sample", text });
const repositoryScoped = (scope: string) => template({ state: "repositoryScoped", path: PATH, scope });
const note = (scope: string) => `The message starts from the template ${PATH} (${scope} settings).`;
/** A local template: the open read gives `repositoryScoped`; only `load: true` reads the file. */
const LOCAL: TraySetup["answers"] = { readCommitTemplate: (p) => (p.load === true ? loaded("local") : repositoryScoped("local")) };
const FIXUP = { kind: "fixup", oid: oid(0x31), shortId: "0000031", subject: "Move the session timeout into settings" } as const;

describe("automatic insert (FR-025, FR-026, data-model §4)", () => {
  for (const scope of ["global", "system"]) {
    test(`a ${scope} template goes into the empty box at open, with the note`, async () => {
      const t = await mountTray({ answers: { readCommitTemplate: () => loaded(scope) } });
      expect(t.callsOf("readCommitTemplate").map((c) => c.payload.load)).toEqual([undefined]);
      expect(t.field().value).toBe(TEXT);
      expect(draftText(t)).toBe(TEXT);
      expect(text(t.host)).toContain(note(scope));
    });
  }

  test("CRLF line ends become LF", async () => {
    const t = await mountTray({ answers: { readCommitTemplate: () => loaded("global", "Subject line\r\n\r\nDetails\r\n") } });
    expect(t.field().value).toBe(TEXT);
  });

  for (const scope of ["local", "worktree"]) {
    test(`a ${scope} template is not read at open; the note names its path and scope (FR-028)`, async () => {
      const t = await mountTray({ answers: { readCommitTemplate: () => repositoryScoped(scope) } });
      expect(text(t.host)).toContain(`This repository sets the template ${PATH} (${scope} settings). Select Start from template to load it.`);
      expect(t.callsOf("readCommitTemplate").every((c) => c.payload.load === undefined)).toBe(true);
      expect(t.field().value).toBe("");
    });
  }

  // The value is relative, so the repository provides the file. The settings are the user's own.
  for (const scope of ["global", "system", "command"]) {
    test(`a relative ${scope} template is not read at open; the note does not name the repository settings, and Start from template loads it (FR-028)`, async () => {
      const t = await mountTray({ answers: { readCommitTemplate: (p) => (p.load === true ? loaded(scope) : repositoryScoped(scope)) } });
      expect(text(t.host)).toContain(`The template ${PATH} depends on this repository (${scope} settings). Select Start from template to load it.`);
      expect(text(t.host)).not.toContain("This repository sets");
      expect(t.field().value).toBe("");
      await openMenu(t);
      await click(optionItem(ITEM));
      expect(t.callsOf("readCommitTemplate").map((c) => c.payload.load)).toEqual([undefined, true]);
      expect(t.field().value).toBe(TEXT);
    });
  }

  test("a box that holds text when the read ends keeps its text", async () => {
    const t = await mountTray({ answers: { readCommitTemplate: () => undefined } });
    await typeInto(t.field(), "My own words");
    await t.reply("readCommitTemplate", loaded("global"));
    expect(t.field().value).toBe("My own words");
    expect(text(t.host)).not.toContain(note("global"));
  });

  test("a restored draft keeps its text", async () => {
    const t = await mountTray({ draft: "My own words", answers: { readCommitTemplate: () => loaded("global") } });
    expect(t.callsOf("readCommitTemplate").length).toBe(1);
    expect(t.field().value).toBe("My own words");
    expect(alertDialog()).toBeNull();
  });

  test("a commit that empties the box reads the template again and inserts it", async () => {
    const t = await mountTray({ answers: { readCommitTemplate: () => loaded("global") } });
    await typeInto(t.field(), "Fix the parser");
    await commitWith(t, ok({ commitOid: oid(7) }));
    expect(t.callsOf("readCommitTemplate").length).toBe(2);
    expect(t.field().value).toBe(TEXT);
  });

  const MODES: [string, TraySetup][] = [
    ["a merge", { operationState: "merging" }],
    ["a rebase", { operationState: "rebasing" }],
    ["an amend", { amend: { headOid: oid(0x21), message: "Old message", text: "Old message" } }],
    ["a squash", { fixup: { ...FIXUP, kind: "squash" } }],
  ];
  for (const [mode, setup] of MODES) {
    test(`no automatic insert during ${mode}; Start from template stays available`, async () => {
      const t = await mountTray({ ...setup, answers: { readCommitTemplate: () => loaded("global") } });
      expect(draftText(t)).toBe("");
      await openMenu(t);
      expect(unavailable(optionItem(ITEM))).toBe(false);
    });
  }

  test("no automatic insert during a fixup; Start from template is unavailable with the fixup reason", async () => {
    const t = await mountTray({ fixup: FIXUP, answers: { readCommitTemplate: () => loaded("global") } });
    expect(draftText(t)).toBe("");
    await openMenu(t);
    expect(unavailable(optionItem(ITEM))).toBe(true);
    expect(describedBy(optionItem(ITEM))).toBe("A fixup commit uses no message.");
  });
});

describe("Start from template (FR-022, FR-025, FR-028, data-model §5)", () => {
  test("an unset template makes the item unavailable with its reason", async () => {
    const t = await mountTray();
    await openMenu(t);
    expect(unavailable(optionItem(ITEM))).toBe(true);
    expect(describedBy(optionItem(ITEM))).toBe("No commit template is set.");
  });

  test("a local template loads only through the item, with load, into an empty box at once", async () => {
    const t = await mountTray({ answers: LOCAL });
    await openMenu(t);
    await click(optionItem(ITEM));
    expect(t.callsOf("readCommitTemplate").map((c) => c.payload.load)).toEqual([undefined, true]);
    expect(alertDialog()).toBeNull();
    expect(t.field().value).toBe(TEXT);
    expect(text(t.host)).toContain(note("local"));
  });

  test("a box with other text asks first, with Cancel focused and Replace in the danger style; Cancel keeps the text, Replace writes the template", async () => {
    const t = await mountTray({ draft: "My own words", answers: LOCAL });
    await openMenu(t);
    await click(optionItem(ITEM));
    expect(alertDialog()).not.toBeNull();
    expect(text(alertDialog()!)).toContain("Replace the message?");
    expect(text(document.activeElement!)).toBe("Cancel");
    expect(button("Replace", alertDialog()!).className).toContain("danger-button");
    await click(button("Cancel", alertDialog()!));
    expect(draftText(t)).toBe("My own words");
    await openMenu(t);
    await click(optionItem(ITEM));
    await click(button("Replace", alertDialog()!));
    expect(draftText(t)).toBe(TEXT);
  });
});

describe("unchanged template (FR-027, data-model §4)", () => {
  test("Commit is unavailable while the message equals the template; an edit clears the reason and an edit back restores it", async () => {
    const t = await mountTray({ answers: { readCommitTemplate: () => loaded("global") } });
    expect(t.field().value).toBe(TEXT);
    expect(commitReason(t)).toBe(UNCHANGED);
    expect(unavailable(button("Commit (Ctrl+Enter)", t.host))).toBe(true);
    await typeInto(t.field(), "Subject line\n\nDetails of the fix\n");
    expect(commitReason(t)).not.toBe(UNCHANGED);
    await typeInto(t.field(), TEXT);
    expect(commitReason(t)).toBe(UNCHANGED);
  });
});
