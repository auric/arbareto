// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useRef, useSyncExternalStore } from "react";
import { fontNameRefusal, FONT_SIZE_MAX, FONT_SIZE_MIN } from "../../contracts/font-name";
import type { Fonts } from "../../contracts/tools";
import type { Density } from "./profiles";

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
// A text line is at least 1.25 x its text size. `--leading-ui` and `--leading-code` of `index.css` use the same factor.
const LEADING = 1.25;
const TEXT = { compact: { line: 18, size: 12 }, comfortable: { line: 20, size: 13 } } as const;
let uiSize: number | null = null;
let codeSize: number | null = null;
let density: Density = "compact";
let scale = 1;
let diffLine: number | null = null;
let version = 0;
const listeners = new Set<() => void>();

const set = (name: string, value: string | null) => (value === null ? document.documentElement.style.removeProperty(name) : document.documentElement.style.setProperty(name, value));

const chosenDiffLine = (factor: number) => (codeSize === null ? null : Math.max(DIFF_LINE, Math.round(codeSize * factor * LEADING)));
/** The height of one diff line. */
export const diffLineHeight = (factor: number) => chosenDiffLine(factor) ?? DIFF_LINE;

/** The growth of every text-holding height at `factor` with the chosen sizes. `--grow` of `index.css` is the same rule. It is 0 for the default fonts at 100%. */
export function textGrowth(of: Density, factor: number): number {
  const { line } = TEXT[of];
  return (Math.max(line, LEADING * (uiSize ?? 0), LEADING * (codeSize ?? 0)) - line) * factor + (factor - 1) * line;
}

/** The height of a list row that is `base` px high with the default fonts at 100%. It holds one line of the larger text size. A whole number keeps the gutter and the text on one line. */
export function textRow(base: number): number {
  const { size } = TEXT[density];
  return Math.ceil(Math.max(base + textGrowth(density, scale), LEADING * scale * Math.max(uiSize ?? size, codeSize ?? size)));
}

function changed() {
  diffLine = chosenDiffLine(scale);
  set("--diffs-line-height", diffLine === null ? null : `${diffLine}px`);
  version++;
  for (const listener of listeners) listener();
}

/** Sets the root font properties. A default sets no property, so `index.css` and Pierre keep their own values. */
export function applyFonts(fonts: Fonts) {
  ({ uiSize, codeSize } = fonts);
  set("--font-ui", uiSize === null ? null : `${uiSize}px`);
  set("--font-code", codeSize === null ? null : `${codeSize}px`);
  set("--font-mono", fonts.codeFont === null ? null : codeFontList(fonts.codeFont));
  // The diff shadow root inherits only these properties of Pierre.
  set("--diffs-font-family", fonts.codeFont === null ? null : "var(--font-mono)");
  set("--diffs-font-size", codeSize === null ? null : "calc(var(--font-code) * var(--text-scale))");
  changed();
}

/** The Windows text size factor changed. */
export function scaleFonts(factor: number) {
  if (factor === scale) return;
  scale = factor;
  changed();
}

export function setFontDensity(next: Density) {
  if (next === density) return;
  density = next;
  changed();
}

const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener));
/** The diff line height in px, or null while Pierre uses its own. */
export const useDiffLine = () => useSyncExternalStore(subscribe, () => diffLine);
export const useTextRow = (base: number) => useSyncExternalStore(subscribe, () => textRow(base));
/** A component that calls `metrics()` in its render needs this subscription. */
export const useFontChanges = () => void useSyncExternalStore(subscribe, () => version);

/** TanStack Virtual keeps its sizes when only `estimateSize` changes. */
export function useRemeasure(virtualizer: { measure(): void }, height: number | string) {
  const measured = useRef(height);
  if (measured.current === height) return;
  measured.current = height;
  virtualizer.measure();
}
