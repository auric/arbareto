// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { expect } from "bun:test";
import { act } from "react";
import { applyFonts, DEFAULT_FONTS, scaleFonts } from "../../src/frontend/layout/fonts";

// Feature 018 FR-017 and FR-020, plan.md "Windows text size": [factor, interface size, code size, growth of a Compact text height].
// The Compact line is 18 px. A chosen size s needs a line of 1.25 x s.
export const TEXT_CASES: [number, number | null, number | null, number][] = [
  [1, null, null, 0],
  [1.25, null, null, 4.5],
  [1.5, null, null, 9],
  [1, 20, null, 7],
  [1, null, 20, 7],
  [1.25, 20, null, 13.25],
  [1.5, null, 20, 19.5],
  [1, null, null, 0],
];

/** Changes the fonts and the text size of a mounted view. `read` gives the shown row heights, the list height, or both. A virtual list without a DOM layout shows no row. */
export async function expectTextRows(base: number, count: number, read: () => { rows?: string[]; total?: string }) {
  try {
    for (const [factor, uiSize, codeSize, growth] of TEXT_CASES) {
      await act(async () => {
        applyFonts({ ...DEFAULT_FONTS, uiSize, codeSize });
        scaleFonts(factor);
      });
      const row = Math.ceil(base + growth);
      const { rows, total } = read();
      if (rows !== undefined) expect({ factor, uiSize, codeSize, rows: [...new Set(rows)] }).toEqual({ factor, uiSize, codeSize, rows: [`${row}px`] });
      if (total !== undefined) expect({ factor, uiSize, codeSize, total }).toEqual({ factor, uiSize, codeSize, total: `${row * count}px` });
    }
  } finally {
    await act(async () => {
      applyFonts(DEFAULT_FONTS);
      scaleFonts(1);
    });
  }
}

/** The row heights and the list height of a list whose rows are in one `[role="presentation"]` box. */
export const rowsOf = (list: Element, row: string) => ({
  rows: [...list.querySelectorAll<HTMLElement>(row)].map((e) => e.style.height),
  total: list.querySelector<HTMLElement>('[role="presentation"]')!.style.height,
});
