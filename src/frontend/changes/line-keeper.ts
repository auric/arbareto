// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useContext, useLayoutEffect, useRef, useState } from "react";
import type { Comparison } from "../../contracts/envelope";
import { DiffViewContext } from "./DiffToolbar";
import type { LinePoint } from "./hunk-mapping";

// Feature 016 plan.md D4: after a change of a view option, the diff keeps the first changed line of the selected hunk in view.
// The hunk still exists when a hunk of the new diff holds that line, by its number on the same side. Else the diff shows its top.

/** A diff line and its distance from the top edge of the diff region. */
export type LinePlace = { point: LinePoint; top: number };
export type LineKeeper = {
  /** The place that the new diff takes, or null for the top. A mounted diff calls it once, in the layout phase. */
  enter(): LinePlace | null;
  /** The diff goes away. `topOf` gives the distance of a line in view, or null. */
  leave(topOf: (point: LinePoint) => number | null): void;
};

/**
 * `file` names the shown file without its view options. `selected` gives the first changed line of the selected hunk, or the line of `wordChange`.
 * An option change drops the hunk selection (contract §8). So the kept line also serves the next change while it is in view.
 */
export function useLineKeeper(file: string | null, selected: () => LinePoint | null): LineKeeper {
  const view = useContext(DiffViewContext)?.value;
  // One object per option change. An external change or a refresh keeps the object, and the diff then shows its top.
  const [change, setChange] = useState({ view });
  if (change.view !== view) setChange({ view });
  const state = useRef<{ shown: object | null; line: LinePoint | null; kept: (LinePlace & { change: object | null }) | null }>({ shown: null, line: null, kept: null });
  // Another file drops the line. React runs this clean-up before the new diff calls `enter`.
  useLayoutEffect(
    () => () => {
      state.current.line = null;
      state.current.kept = null;
    },
    [file],
  );
  return {
    enter() {
      const { kept } = state.current;
      const place = kept !== null && kept.change !== change ? { point: kept.point, top: kept.top } : null;
      state.current = { shown: change, line: place?.point ?? null, kept: null };
      return place;
    },
    leave(topOf) {
      const s = state.current;
      const point = selected() ?? s.line;
      const top = point === null ? null : topOf(point);
      // The user scrolled the kept line away: only a selected hunk brings the diff back.
      s.kept = point === null || (top === null && selected() === null) ? null : { point, top: top ?? 0, change: s.shown };
    },
  };
}

/** The distance of `row` from the top edge of `box`, or null when `row` is out of view. */
export function topInBox(box: Element, row: Element | null): number | null {
  if (row === null) return null;
  const outer = box.getBoundingClientRect();
  const { top, bottom } = row.getBoundingClientRect();
  return bottom <= outer.top || top >= outer.top + box.clientHeight ? null : Math.max(0, top - outer.top);
}

/** True when `box` shows the content from `top` to `bottom` (client coordinates) as a whole. */
export function fits(box: Element, top: number, bottom: number): boolean {
  const outer = box.getBoundingClientRect().top;
  return top >= outer && bottom <= outer + box.clientHeight;
}

/** Puts the content line at `at` (client coordinates) `top` pixels below the top edge of `box`. It scrolls only `box`. */
export function scrollLineTo(box: Element, at: number, height: number, top: number): void {
  box.scrollTop += at - box.getBoundingClientRect().top - Math.max(0, Math.min(top, box.clientHeight - height));
}

type WordHunk = NonNullable<Comparison["words"]>[number];
const firstChangedRow = (h: WordHunk) => h.rows.findIndex((r) => r.some((s) => s.kind !== "same"));

/** The new line at the first changed row of a word hunk. Git prints unchanged words from the new text, so each row before the first change is one new line. Later rows have no proven number (research.md G2). */
export const wordChange = (h: WordHunk): LinePoint =>
  h.newCount === 0 ? { side: "deletions", lineNumber: h.oldStart } : { side: "additions", lineNumber: h.newStart + Math.min(Math.max(0, firstChangedRow(h)), h.newCount - 1) };

/** Word rows have no line numbers (research.md G2). So the place is the first changed row of the word hunk that holds the line. */
export function wordRowOf(words: readonly WordHunk[], { side, lineNumber }: LinePoint): { hunk: number; row: number } | null {
  const hunk = words.findIndex((h) => (side === "deletions" ? lineNumber >= h.oldStart && lineNumber < h.oldStart + h.oldCount : lineNumber >= h.newStart && lineNumber < h.newStart + h.newCount));
  const row = hunk < 0 ? -1 : firstChangedRow(words[hunk]!);
  return row < 0 ? null : { hunk, row };
}
