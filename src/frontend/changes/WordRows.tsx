// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useLayoutEffect, useRef } from "react";
import type { Comparison } from "../../contracts/envelope";
import { VIEW_TEXT } from "./DiffToolbar";
import type { LinePoint } from "./hunk-mapping";
import { fits, scrollLineTo, topInBox, wordRowOf, type LineKeeper } from "./line-keeper";

type WordHunk = NonNullable<Comparison["words"]>[number];

/**
 * Plan.md D4 "Word rows" and mockup board M4: rows without line numbers (research.md G2). A mark and a text decoration carry each change, not color alone.
 * In forced colors, the marks and the decorations stay, and the colors map to the `Mark` and `Highlight` system colors.
 */
export function WordRows({ words, keeper, selected = null }: { words: WordHunk[]; keeper?: LineKeeper; /** The index of the selected hunk. A new one comes into view. */ selected?: number | null }) {
  const region = useRef<HTMLDivElement>(null);
  const latest = useRef({ words, keeper });
  useLayoutEffect(() => {
    latest.current = { words, keeper };
  });
  useLayoutEffect(() => {
    const box = region.current!;
    const rowOf = (point: LinePoint) => {
      const at = wordRowOf(latest.current.words, point);
      return at === null ? null : box.children[at.hunk]!.querySelectorAll('[data-slot="word-row"]')[at.row]!;
    };
    const to = latest.current.keeper?.enter() ?? null;
    const row = to === null ? null : rowOf(to.point);
    if (to !== null && row !== null) {
      const { top, height } = row.getBoundingClientRect();
      scrollLineTo(box, top, height, to.top);
    }
    return () => latest.current.keeper?.leave((point) => topInBox(box, rowOf(point)));
  }, []);
  const shown = useRef(selected);
  useLayoutEffect(() => {
    if (shown.current === selected) return;
    shown.current = selected;
    const box = region.current!;
    const hunk = selected === null ? undefined : box.children[selected];
    if (hunk === undefined) return;
    const { top, bottom } = hunk.getBoundingClientRect();
    if (!fits(box, top, bottom)) scrollLineTo(box, top, 0, 0);
  }, [selected]);
  return (
    <div ref={region} data-slot="word-rows" className="min-h-0 flex-1 overflow-auto font-mono select-text">
      {words.map((hunk, h) => (
        <div key={h} data-slot="word-hunk">
          <div className="bg-canvas px-2 text-muted-text">{`@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`}</div>
          {hunk.rows.map((row, r) => (
            <div key={r} data-slot="word-row" className="px-2 whitespace-pre-wrap">
              {row.map((segment, s) =>
                segment.kind === "same" ? (
                  <span key={s}>{segment.text}</span>
                ) : segment.kind === "removed" ? (
                  <span key={s} data-segment="removed" className="bg-removed-fill text-removed line-through forced-colors:text-[Mark]">
                    <span aria-hidden="true">
                      −
                    </span>
                    <span className="sr-only">{`${VIEW_TEXT.removed} `}</span>
                    {segment.text}
                  </span>
                ) : (
                  <span key={s} data-segment="added" className="bg-added-fill text-added underline forced-colors:text-[Highlight]">
                    <span aria-hidden="true">+</span>
                    <span className="sr-only">{`${VIEW_TEXT.added} `}</span>
                    {segment.text}
                  </span>
                ),
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
