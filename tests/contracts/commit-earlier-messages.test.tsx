// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, test } from "bun:test";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { keyboardFocus, oid, press, tooltipText } from "./sync-fake";
import { alertDialog, button, click, draftText, earlier, failed, loadTray, mountTray, spellingDouble, spellMarks, text, unavailable, unmountTrays, type Tray } from "./commit-options-fake";

// Feature 020 tasks.md T022 (US1). Spec FR-018 to FR-021, FR-034; plan.md D8 (layout answers 2026-12-11), "UI states", "Texts"; data-model §2, §3, §5.

printOrigin("../../src/frontend/commit/CommitTray.tsx", import.meta.dir);
registerDom();
await loadTray();

afterEach(unmountTrays);

const FIRST = "Validate the user name length\n\nThe service now refuses a user name over\n64 characters.";
const SECOND = "Move the session timeout into settings";
const ENTRIES = [
  { oid: oid(0x11), text: FIRST },
  { oid: oid(0x12), text: SECOND },
];
const listbox = () => document.querySelector<HTMLElement>('[role="listbox"][aria-label="Your recent messages"]');
const options = () => [...(listbox()?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
function option(summary: string): HTMLElement {
  const found = options().filter((o) => text(o) === summary);
  if (found.length !== 1) throw new Error(`expected one row "${summary}", found ${found.length}: ${options().map((o) => text(o)).join(" | ")}`);
  return found[0]!;
}
const openPicker = (t: Tray) => click(button("Earlier messages", t.host));
async function listed(t: Tray, entries = ENTRIES) {
  await openPicker(t);
  await t.reply("readEarlierMessages", earlier({ entries, scanned: 40 }));
}
const escape = () => press(document.activeElement ?? document.body, "Escape");

describe("Earlier messages button (FR-001, plan.md D8)", () => {
  test("the Earlier messages and Commit options icon buttons follow Amend last commit, in this order", async () => {
    const t = await mountTray();
    const order = [...t.host.querySelectorAll("input[type=checkbox], button")].map((e) => (e.tagName === "INPUT" ? "amend" : (e.getAttribute("aria-label") ?? text(e))));
    const amend = order.indexOf("amend");
    expect(amend).toBeGreaterThanOrEqual(0);
    expect(order.slice(amend, amend + 3)).toEqual(["amend", "Earlier messages", "Commit options"]);
  });

  test("each press reads the list again (data-model §3)", async () => {
    const t = await mountTray();
    await listed(t);
    await escape();
    await openPicker(t);
    expect(t.callsOf("readEarlierMessages").length).toBe(2);
  });
});

describe("picker states (FR-020, FR-021, data-model §3)", () => {
  test("loading shows the existing Loading… text", async () => {
    const t = await mountTray();
    await openPicker(t);
    expect(t.callsOf("readEarlierMessages").length).toBe(1);
    expect(text()).toContain("Loading…");
    expect(listbox()).toBeNull();
  });

  test("a list shows the heading and one row per entry, newest first, with the summary line in the code font (FR-018, plan.md D8)", async () => {
    const t = await mountTray();
    await listed(t);
    expect(text()).toContain("Your recent messages");
    expect(options().map((o) => text(o))).toEqual(["Validate the user name length", SECOND]);
    // Plan.md D8: the summary line is message text, so it takes `font-mono`.
    const row = option("Validate the user name length");
    const mono = [row, ...row.querySelectorAll<HTMLElement>(".font-mono")].filter((e) => e.classList.contains("font-mono"));
    expect(mono.map((e) => text(e))).toContain("Validate the user name length");
  });

  test("a partial read and excluded messages show their notes with the list", async () => {
    const t = await mountTray();
    await openPicker(t);
    await t.reply("readEarlierMessages", earlier({ entries: ENTRIES, scanned: 312, partial: true, excluded: 2 }));
    expect(options().length).toBe(2);
    expect(text()).toContain("Arbareto read only part of the last 500 commits.");
    expect(text()).toContain("2 messages are not shown. They are too large or are not UTF-8 text.");
  });

  test("no own message in the bound shows the empty text and no list", async () => {
    const t = await mountTray();
    await openPicker(t);
    await t.reply("readEarlierMessages", earlier({ entries: [], scanned: 500 }));
    expect(text()).toContain("No message of yours is in the last 500 commits.");
    expect(options()).toEqual([]);
  });

  test("an unborn branch shows its text", async () => {
    const t = await mountTray();
    await openPicker(t);
    await t.reply("readEarlierMessages", earlier({ state: "unborn" }));
    expect(text()).toContain("The branch has no commits yet.");
    expect(options()).toEqual([]);
  });

  test("no identity names the key", async () => {
    const t = await mountTray();
    await openPicker(t);
    await t.reply("readEarlierMessages", earlier({ state: "noIdentity", keys: ["user.email"] }));
    expect(text()).toContain("Git settings have no user.email. Set it in Git settings.");
    expect(options()).toEqual([]);
  });

  test("a failed read names its code", async () => {
    const t = await mountTray();
    await openPicker(t);
    await t.reply("readEarlierMessages", failed("MALFORMED_GIT_OUTPUT"));
    expect(text()).toContain("Arbareto cannot read earlier messages: MALFORMED_GIT_OUTPUT.");
    expect(options()).toEqual([]);
  });
});

describe("insert rule (FR-019, data-model §5)", () => {
  test("an empty box takes the entry at once, and focus goes back to the editor", async () => {
    const t = await mountTray();
    await listed(t);
    await click(option("Validate the user name length"));
    expect(alertDialog()).toBeNull();
    expect(draftText(t)).toBe(FIRST);
    expect(t.field().value).toBe(FIRST);
    expect(document.activeElement).toBe(t.field());
  });

  test("a box with the same text stays unchanged and asks nothing", async () => {
    const t = await mountTray({ draft: SECOND });
    await listed(t);
    await click(option(SECOND));
    expect(listbox()).toBeNull();
    expect(alertDialog()).toBeNull();
    expect(draftText(t)).toBe(SECOND);
  });

  test("a box with other text asks first, with Cancel focused and Replace in the danger style; Cancel keeps the text (layout answer 2026-12-11)", async () => {
    const t = await mountTray({ draft: "My own words" });
    await listed(t);
    await click(option(SECOND));
    const dialog = alertDialog();
    expect(dialog).not.toBeNull();
    expect(text(dialog!)).toContain("Replace the message?");
    expect(text(dialog!)).toContain("The message box holds other text. The selected message replaces it.");
    expect(text(document.activeElement!)).toBe("Cancel");
    expect(button("Replace", dialog!).className).toContain("danger-button");
    expect(button("Cancel", dialog!).className).not.toContain("danger");
    await click(button("Cancel", dialog!));
    expect(alertDialog()).toBeNull();
    expect(draftText(t)).toBe("My own words");
    expect(document.activeElement).toBe(t.field());
  });

  test("Replace writes the entry into the draft", async () => {
    const t = await mountTray({ draft: "My own words" });
    await listed(t);
    await click(option(SECOND));
    await click(button("Replace", alertDialog()!));
    expect(alertDialog()).toBeNull();
    expect(draftText(t)).toBe(SECOND);
    expect(document.activeElement).toBe(t.field());
  });

  test("with Amend last commit checked, Replace writes the amend text and the draft stays", async () => {
    const t = await mountTray({ draft: "Kept draft", amend: { headOid: oid(0x21), message: "Old message", text: "Old message" } });
    await listed(t);
    await click(option(SECOND));
    expect(alertDialog()).not.toBeNull();
    await click(button("Replace", alertDialog()!));
    expect(t.state.amend?.text).toBe(SECOND);
    expect(t.field().value).toBe(SECOND);
    expect(draftText(t)).toBe("Kept draft");
  });
});

describe("modes and focus (FR-019, data-model §2, plan.md D8)", () => {
  const FIXUP = { kind: "fixup", oid: oid(0x31), shortId: "0000031", subject: "Move the session timeout into settings" } as const;

  test("during a fixup the button is unavailable, reads nothing, and its tooltip names the button and the reason (layout answer 2026-12-11)", async () => {
    const t = await mountTray({ fixup: FIXUP });
    const earlierButton = button("Earlier messages", t.host);
    expect(unavailable(earlierButton)).toBe(true);
    await click(earlierButton);
    expect(t.callsOf("readEarlierMessages")).toEqual([]);
    await keyboardFocus(earlierButton);
    const tip = tooltipText();
    expect(tip).not.toBeNull();
    expect(tip!.indexOf("Earlier messages")).toBe(0);
    expect(tip!).toContain("A fixup commit uses no message.");
  });

  test("during a squash the picker stays available", async () => {
    const t = await mountTray({ fixup: { ...FIXUP, kind: "squash" } });
    await listed(t);
    expect(options().length).toBe(2);
  });

  test("Escape closes the picker and returns focus to the editor", async () => {
    const t = await mountTray();
    await listed(t);
    expect(listbox()).not.toBeNull();
    await escape();
    expect(listbox()).toBeNull();
    expect(document.activeElement).toBe(t.field());
  });

  test("the 006 spell check marks a misspelled word of an inserted entry as typed text (FR-034)", async () => {
    const t = await mountTray({ spelling: spellingDouble(["teh"]) });
    await listed(t, [{ oid: oid(0x41), text: "Fix teh parser" }]);
    await click(option("Fix teh parser"));
    expect(t.field().value).toBe("Fix teh parser");
    expect(spellMarks(t)).toEqual(["teh"]);
  });
});
