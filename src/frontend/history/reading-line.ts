// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { LineRow } from "../changes/hunk-mapping";

// Track 27 UX9: Blame opens at the line that the user reads.

/** The first element with a part below the top edge of `box`, or null. `elements` are in reading order. */
export function firstVisible<T extends Element>(elements: Iterable<T>, box: Element): T | null {
  const { top } = box.getBoundingClientRect();
  for (const element of elements) if (element.getBoundingClientRect().bottom > top) return element;
  return null;
}

/**
 * The blame line of the diff row `index`. `parent`: the blame shows the parent version, which holds each line of a deleted file.
 * The commit version does not hold a deleted line. The mirror of 005 FR-056 then gives the next line of that version. `starts` holds the new-side start of each hunk.
 */
export function blameLine(rows: readonly LineRow[], index: number, parent: boolean, starts: readonly { additionStart: number }[]): number {
  const row = rows[index];
  if (row === undefined) return 1;
  if (parent) return row.old ?? 1;
  const hunk = rows.filter((r) => r.hunk === row.hunk);
  const at = hunk.indexOf(row);
  const next = hunk.slice(at).find((r) => r.new !== null);
  if (next !== undefined) return next.new!;
  // Git names the line before an empty side in the hunk header.
  return (hunk.slice(0, at).findLast((r) => r.new !== null)?.new ?? starts[row.hunk]?.additionStart ?? 0) + 1;
}
