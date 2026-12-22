// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useSyncExternalStore } from "react";
import { fontNameRefusal, FONT_SIZE_MAX, FONT_SIZE_MIN } from "../../contracts/font-name";
import type { Fonts } from "../../contracts/tools";

// Feature 018 plan.md D7, spec FR-017 to FR-020.

export const DEFAULT_FONTS: Fonts = { uiSize: null, codeSize: null, codeFont: null };

const isSize = (value: unknown) => value === null || (typeof value === "number" && Number.isInteger(value) && value >= FONT_SIZE_MIN && value <= FONT_SIZE_MAX);

/** The fonts of a `readToolSettings` result, or null for an unknown form. */
export function fontsOf(result: unknown): Fonts | null {
  const { uiSize, codeSize, codeFont } = (result as { fonts?: Partial<Fonts> | null } | undefined)?.fonts ?? {};
  const isName = codeFont === null || (typeof codeFont === "string" && fontNameRefusal(codeFont) === null);
  return isSize(uiSize) && isSize(codeSize) && isName ? ({ uiSize, codeSize, codeFont } as Fonts) : null;
}

/** The font list of an accepted name. FR-018 keeps the name inside one CSS string. */
export const codeFontList = (name: string | null) => (name === null ? "var(--code-fonts)" : `"${name}", var(--code-fonts)`);

// The line height that Pierre uses without `--diffs-line-height`.
const DIFF_LINE = 20;
let codeSize: number | null = null;
let scale = 1;
let diffLine: number | null = null;
const listeners = new Set<() => void>();

const set = (name: string, value: string | null) => (value === null ? document.documentElement.style.removeProperty(name) : document.documentElement.style.setProperty(name, value));

function updateDiffLine() {
  // `index.css` uses the same factor 1.25 for the other code lines.
  diffLine = codeSize === null ? null : Math.max(DIFF_LINE, Math.round(codeSize * scale * 1.25));
  set("--diffs-line-height", diffLine === null ? null : `${diffLine}px`);
  for (const listener of listeners) listener();
}

/** Sets the root font properties. A default sets no property, so `index.css` and Pierre keep their own values. */
export function applyFonts(fonts: Fonts) {
  codeSize = fonts.codeSize;
  set("--font-ui", fonts.uiSize === null ? null : `${fonts.uiSize}px`);
  set("--font-code", codeSize === null ? null : `${codeSize}px`);
  set("--font-mono", fonts.codeFont === null ? null : codeFontList(fonts.codeFont));
  // The diff shadow root inherits only these properties of Pierre.
  set("--diffs-font-family", fonts.codeFont === null ? null : "var(--font-mono)");
  set("--diffs-font-size", codeSize === null ? null : "calc(var(--font-code) * var(--text-scale))");
  updateDiffLine();
}

/** The Windows text size factor changed. */
export function scaleFonts(factor: number) {
  scale = factor;
  updateDiffLine();
}

const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));
/** The diff line height in px, or null while Pierre uses its own. */
export const useDiffLine = () => useSyncExternalStore(subscribe, () => diffLine);
