// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Fonts } from "../../src/contracts/tools";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";
import { answer, click, createSyncBridge, createWorld, press, settle, succeeded, text } from "./sync-fake";

// Feature 018 T033. Spec FR-017 to FR-020, plan D7 and "Texts" ("Fonts"), board B3.

printOrigin("../../src/frontend/settings/AppearancePage.tsx", import.meta.dir);
printOrigin("../../src/frontend/layout/fonts.ts", import.meta.dir);

registerDom();
const { createRoot } = await import("react-dom/client");
const { AppearancePage } = await import("../../src/frontend/settings/AppearancePage");
const { applyFonts, fontsOf, scaleFonts } = await import("../../src/frontend/layout/fonts");

const NONE: Fonts = { uiSize: null, codeSize: null, codeFont: null };
const PROPERTIES = ["--font-ui", "--font-code", "--font-mono", "--diffs-font-family", "--diffs-font-size", "--diffs-line-height"];
const rootProperties = () => Object.fromEntries(PROPERTIES.map((p) => [p, document.documentElement.style.getPropertyValue(p)]).filter(([, value]) => value !== ""));

let unmount: () => Promise<void> = async () => {};
afterEach(async () => {
  await unmount();
  scaleFonts(1);
  applyFonts(NONE);
});
async function render(fonts: unknown = NONE) {
  const double = createSyncBridge(createWorld());
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<AppearancePage bridge={double.bridge as never} />));
  unmount = async () => {
    await act(async () => root.unmount());
    host.remove();
  };
  await answer(double.pending("readToolSettings"), succeeded({ terminal: "windowsTerminal", fonts, updateCheck: false }));
  return double;
}
const labeled = <T extends HTMLElement>(label: string, selector: string) => [...document.querySelectorAll("label")].filter((l) => text(l.querySelector("span") ?? l) === label).map((l) => l.querySelector<T>(selector)).find((e) => e !== null) ?? null;
const select = (label: string) => labeled<HTMLSelectElement>(label, "select")!;
const radio = (label: string) => labeled<HTMLInputElement>(label, 'input[type="radio"]')!;
const field = () => labeled<HTMLInputElement>("Font name", 'input[type="text"]')!;
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => text(b) === label)!;
const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((e) => text(e));
const preview = (name: string) => document.querySelector<HTMLElement>(`[data-slot="${name}"]`)!;
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
async function choose(label: string, value: string) {
  await act(async () => {
    const element = select(label);
    element.value = value;
    element.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("Settings page Appearance (board B3)", () => {
  test("the defaults show, and the root holds no font property", async () => {
    await render();
    expect(select("Interface text size").selectedOptions[0]!.textContent).toBe("Density default");
    expect([...select("Code text size").options].map((o) => o.textContent)).toEqual(["Density default", ...Array.from({ length: 11 }, (_, i) => `${i + 10} px`)]);
    expect(radio("Default").checked).toBe(true);
    expect(field() === null).toBe(true);
    expect(text(preview("interface-preview"))).toBe("Interface text: Commit, Push, History");
    expect(text(preview("code-preview"))).toBe("Code text: git commit --file=- 0O1lI {}[]");
    expect(document.body.textContent).toContain("If this font is not installed, the next font of the list shows. Arbareto does not check installed fonts.");
    expect(rootProperties()).toEqual({});
  });

  test("the preview follows the choices, and only Apply sends and applies them", async () => {
    const double = await render();
    await choose("Interface text size", "11");
    await choose("Code text size", "15");
    await click(radio("Font name"));
    await type(field(), "JetBrains Mono");
    expect(preview("interface-preview").style.fontSize).toBe("calc(11px * var(--text-scale))");
    expect(preview("code-preview").style.fontSize).toBe("calc(15px * var(--text-scale))");
    expect(preview("code-preview").style.fontFamily).toContain("JetBrains Mono");
    expect(preview("code-preview").style.fontFamily).toContain("var(--code-fonts)");
    expect(double.pending("setFonts")).toBeUndefined();
    expect(rootProperties()).toEqual({});

    await click(button("Apply"));
    expect(double.pending("setFonts")!.args.slice(0, 1)).toEqual([{ uiSize: 11, codeSize: 15, codeFont: "JetBrains Mono" }]);
    expect(rootProperties()).toEqual({});
    await answer(double.pending("setFonts"), succeeded({ ok: true }));
    expect(rootProperties()).toEqual({
      "--font-ui": "11px",
      "--font-code": "15px",
      "--font-mono": '"JetBrains Mono", var(--code-fonts)',
      "--diffs-font-family": "var(--font-mono)",
      "--diffs-font-size": "calc(var(--font-code) * var(--text-scale))",
      "--diffs-line-height": "20px",
    });
    expect(alerts()).toEqual([]);
  });

  test("Reset stores and applies the three defaults", async () => {
    const stored = { uiSize: 20, codeSize: 10, codeFont: "Iosevka" };
    applyFonts(stored);
    const double = await render(stored);
    expect([select("Interface text size").value, select("Code text size").value, field().value]).toEqual(["20", "10", "Iosevka"]);
    await click(button("Reset"));
    expect(double.pending("setFonts")!.args.slice(0, 1)).toEqual([NONE]);
    await answer(double.pending("setFonts"), succeeded({ ok: true }));
    expect(rootProperties()).toEqual({});
    expect([select("Interface text size").value, select("Code text size").value, radio("Default").checked]).toEqual(["", "", true]);
  });

  test.each([
    ["Mono; Bold", "The font name cannot contain ;."],
    ["", "Enter 1 to 64 characters."],
    [" Consolas", "Remove the space at the start or the end."],
    ["a\tb", "The font name cannot contain \\u{09}."],
  ])("the page refuses %j and sends nothing", async (name, shown) => {
    const double = await render();
    await click(radio("Font name"));
    await type(field(), name);
    await click(button("Apply"));
    expect(alerts()).toEqual([shown]);
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(field().getAttribute("aria-describedby")!)!.textContent).toBe(shown);
    expect(document.activeElement === field()).toBe(true);
    expect(double.pending("setFonts")).toBeUndefined();
    await type(field(), "Consolas");
    expect(alerts()).toEqual([]);
  });

  test("Enter applies the name, but not during an IME composition", async () => {
    const double = await render();
    await click(radio("Font name"));
    await type(field(), "Consolas");
    await press(field(), "Enter", { isComposing: true });
    expect(double.pending("setFonts")).toBeUndefined();
    await press(field(), "Enter");
    expect(double.pending("setFonts")).toBeDefined();
  });

  test("a failed save applies nothing and shows one notice, and a refusal of the shell shows its text", async () => {
    const double = await render();
    await choose("Code text size", "18");
    await click(button("Apply"));
    await answer(double.pending("setFonts"), { requestId: fixtureId(0x191), state: "rejected", code: "SETTINGS_NOT_SAVED" });
    expect(alerts()).toEqual(["Arbareto could not save the setting. The setting did not change."]);
    expect(rootProperties()).toEqual({});
    await click(radio("Font name"));
    await type(field(), "Consolas");
    await click(button("Apply"));
    await answer(double.pending("setFonts"), { requestId: fixtureId(0x192), state: "failed", code: "FONT_NAME_CHARACTER", result: { character: "s" } });
    expect(alerts()).toEqual(["The font name cannot contain s."]);
    expect(rootProperties()).toEqual({});
  });

  test.each([[{ ...NONE, uiSize: 9 }], [{ ...NONE, codeFont: "a;b" }], [undefined]])("a malformed read shows its text and no control: %j", async (fonts) => {
    await render(fonts ?? null);
    expect(alerts()).toEqual(["The settings did not load: the result has an unknown form."]);
    expect(document.querySelectorAll("select").length).toBe(0);
  });
});

describe("the root properties (plan D7)", () => {
  test("a name alone changes no size, and a size alone changes no family", () => {
    applyFonts({ ...NONE, codeFont: "Iosevka" });
    expect(rootProperties()).toEqual({ "--font-mono": '"Iosevka", var(--code-fonts)', "--diffs-font-family": "var(--font-mono)" });
    applyFonts({ ...NONE, uiSize: 14 });
    expect(rootProperties()).toEqual({ "--font-ui": "14px" });
  });

  test("the diff line grows with a large chosen size and the Windows text size, and never without a chosen size", async () => {
    scaleFonts(2.25);
    expect(rootProperties()).toEqual({});
    applyFonts({ ...NONE, codeSize: 20 });
    expect(rootProperties()["--diffs-line-height"]).toBe("56px");
    scaleFonts(1);
    expect(rootProperties()["--diffs-line-height"]).toBe("25px");
    await settle();
  });

  test("a read result gives its fonts only in the exact form", () => {
    expect(fontsOf({ fonts: { uiSize: 10, codeSize: null, codeFont: "Consolas" } })).toEqual({ uiSize: 10, codeSize: null, codeFont: "Consolas" });
    for (const result of [undefined, {}, { fonts: { uiSize: "10", codeSize: null, codeFont: null } }, { fonts: { uiSize: 10, codeSize: null } }]) expect(fontsOf(result)).toBeNull();
  });
});
