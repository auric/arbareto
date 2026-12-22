// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { Comparison } from "../../contracts/envelope";
import { rowOf, type LineRange, type LineRow } from "../changes/hunk-mapping";

// Track 27 UX9: Blame opens at the line that the user reads.

/** The first element with a part below the top edge of `box`, or null. `elements` are in reading order. */
export function firstVisible<T extends Element>(elements: Iterable<T>, box: Element): T | null {
  const { top } = box.getBoundingClientRect();
  for (const element of elements) if (element.getBoundingClientRect().bottom > top) return element;
  return null;
}

/**
 * The blame line of the diff row `index`. `old`: the blame shows the old version of the diff, else the new version.
 * The shown version does not hold each row. The mirror of 005 FR-056 then gives the next line of that version. `starts` holds the start lines of each hunk.
 */
function blameLine(rows: readonly LineRow[], index: number, old: boolean, starts: Starts): number {
  const row = rows[index];
  if (row === undefined) return 1;
  const side = old ? "old" : "new";
  const hunk = rows.filter((r) => r.hunk === row.hunk);
  const at = hunk.indexOf(row);
  const next = hunk.slice(at).find((r) => r[side] !== null);
  if (next !== undefined) return next[side]!;
  // Git names the line before an empty side in the hunk header.
  return (hunk.slice(0, at).findLast((r) => r[side] !== null)?.[side] ?? starts[row.hunk]?.[old ? "deletionStart" : "additionStart"] ?? 0) + 1;
}

type Starts = readonly { additionStart: number; deletionStart: number }[];
/** `rows` null: the diff shows no line rows. `hunk` is the index of the selected hunk, or null. `old` as in `blameLine`. */
type Reading = { words?: Comparison["words"]; rows: readonly LineRow[] | null; range: LineRange | null; hunk: number | null; old: boolean; starts: Starts };

/** The topmost selected line of the diff in `body`, else the first line of the selected hunk, else the first visible row, as a line of the version that Blame shows. */
export function readingLine(body: Element | null, { words, rows, range, hunk, old, starts }: Reading): number {
  if (body === null) return 1;
  if (words !== undefined) {
    const shown = [...body.querySelectorAll('[data-slot="word-hunk"]')];
    const first = firstVisible(shown, body);
    const word = words[first === null ? 0 : shown.indexOf(first)];
    if (word === undefined) return 1;
    const [start, count] = old ? [word.oldStart, word.oldCount] : [word.newStart, word.newCount];
    return count === 0 ? start + 1 : start;
  }
  if (rows === null) return 1;
  let index: number;
  if (range !== null) index = Math.min(rowOf(rows, range.start, range.side), rowOf(rows, range.end, range.endSide ?? range.side));
  else if (hunk !== null) index = rows.findIndex((r) => r.hunk === hunk);
  else {
    // Pierre 1.5.1 renders the rows in a shadow root. `data-line` is the old number only on a `change-deletion` row.
    const root = [...body.querySelectorAll("*")].find((e) => e.shadowRoot !== null)?.shadowRoot;
    const row = firstVisible(root?.querySelectorAll<HTMLElement>("[data-line]") ?? [], body);
    index = row === null ? 0 : rowOf(rows, Number(row.dataset.line), row.dataset.lineType === "change-deletion" ? "deletions" : "additions");
  }
  return blameLine(rows, Math.max(0, index), old, starts);
}
