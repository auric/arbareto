// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T380: the window is a static frame. The root never scrolls or bounces, and app chrome is not selectable.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { printOrigin } from "../origin";

const css = readFileSync(printOrigin("../../src/frontend/index.css", import.meta.dir), "utf8");
const commitTray = readFileSync(printOrigin("../../src/frontend/commit/CommitTray.tsx", import.meta.dir), "utf8");
const patchView = readFileSync(printOrigin("../../src/frontend/changes/PatchView.tsx", import.meta.dir), "utf8");

/** The declarations of the first rule whose selector list is exactly `selectors`. */
function rule(...selectors: string[]): Record<string, string> {
  const head = new RegExp(`(?<!,\\s*)(?<![\\w-])${selectors.map((s) => s.replace(/[[\]*().]/g, "\\$&")).join(",\\s*")}\\s*\\{([^{}]*)\\}`);
  const match = css.match(head);
  expect(match, selectors.join(", ")).not.toBeNull();
  const body = match![1]!.replace(/\/\*[\s\S]*?\*\//g, "");
  return Object.fromEntries(body.split(";").flatMap((d) => (d.includes(":") ? [d.split(":").map((p) => p.trim()) as [string, string]] : [])));
}

describe("static frame", () => {
  test("the root never scrolls, pans, or bounces, and fills the window", () => {
    expect(rule("html", "body")).toMatchObject({ height: "100%", overflow: "hidden", "overscroll-behavior": "none" });
  });

  test("a pane scroll never chains to an outer pane or to the root", () => {
    expect(rule(":where(.overflow-auto, .overflow-y-auto, .overflow-x-auto, .overflow-scroll, .overflow-y-scroll, .overflow-x-scroll, textarea)")).toMatchObject({ "overscroll-behavior": "contain" });
  });

  test("a wheel over a clipped span still scrolls the list under it", () => {
    expect(rule("*")).not.toHaveProperty("overscroll-behavior");
  });

  test("app chrome is not selectable, inputs stay selectable, and images and links do not drag", () => {
    expect(rule("body")).toMatchObject({ "user-select": "none" });
    expect(rule("input", "textarea", "[contenteditable]")).toMatchObject({ "user-select": "text" });
    expect(rule("img", "a")).toMatchObject({ "-webkit-user-drag": "none" });
  });

  test("the diff text is selectable", () => {
    expect(patchView).toMatch(/<Virtualizer className="[^"]*\bselect-text\b/);
  });

  // 012 T087: the packaged CDP check reads the computed value. Pierre needs the Vite build, so no DOM test renders it.
  test("the diff scroller has strict containment", () => {
    expect(patchView).toMatch(/<Virtualizer className="[^"]*" style=\{\{ contain: "strict" \}\}>/);
  });
});

// plan.md "Note (2026-11-07, user decision)": one code font stack for all code text, the commit message included.
describe("code font", () => {
  test("the code font stack is Cascadia Mono first, then the Windows, macOS, and Linux system monospace fonts", () => {
    expect(rule(":root")["--code-fonts"]).toBe('"Cascadia Mono", "Cascadia Code", Consolas, ui-monospace, Menlo, Monaco, "DejaVu Sans Mono", "Liberation Mono", "Noto Sans Mono", monospace');
  });

  // Feature 018 FR-019: Tailwind copies an `@theme inline` value into the `font-mono` utility, so a root property would not reach the commit message.
  test("the font-mono utility reads the root property, so a chosen code font reaches it", () => {
    expect(rule("@theme inline")).not.toHaveProperty("--font-mono");
    expect(rule("@theme")["--font-mono"]).toBe("var(--code-fonts)");
  });

  test("the commit message box is code text (user decision 2026-11-07)", () => {
    expect(commitTray).toMatch(/data-guide-column="72"\s+className="[^"]*(?<!:)\bfont-mono\b/);
  });

  test("without a chosen size, each density keeps its text size", () => {
    expect(rule(":root")).toMatchObject({ "--font-ui-base": "12px", "--font-code-base": "12px", "--font-ui": "var(--font-ui-base)", "--font-code": "var(--font-code-base)" });
    expect(rule(':root[data-density="comfortable"]')).toMatchObject({ "--font-ui-base": "13px", "--font-code-base": "13px" });
  });

  // Feature 018 FR-017. `textGrowth` in layout/fonts.ts holds the same rule for the virtual lists.
  test("a larger chosen size grows the code line, the interface line, and each text-holding height", () => {
    expect(rule("code", "kbd", "samp", "pre", ".font-mono")).toMatchObject({ "line-height": "var(--leading-code)" });
    expect(css).toContain("--leading-ui: calc(max(var(--line-ui), var(--font-ui) * 1.25) * var(--text-scale));");
    expect(css).toContain("--leading-code: calc(max(var(--line-ui), var(--font-code) * 1.25) * var(--text-scale));");
    expect(css).toContain("--grow: calc(max(var(--leading-ui), var(--leading-code)) - var(--line-ui));");
  });

  test("all code text uses the stack without ligatures", () => {
    expect(rule("code", "kbd", "samp", "pre", ".font-mono")).toMatchObject({ "font-family": "var(--font-mono)", "font-variant-ligatures": "none" });
  });
});
