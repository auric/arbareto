// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { DEFAULT_VIRTUAL_FILE_METRICS, setLanguageOverride, type DiffLineAnnotation, type Hunk, type SelectedLineRange } from "@pierre/diffs";
import { FileDiff, Virtualizer, useWorkerPool } from "@pierre/diffs/react";
import { use, useMemo, useRef, type ReactNode } from "react";
import { diffLanguage } from "../highlight/language";
import { useDiffLine } from "../layout/fonts";
import { singularPatch } from "./hunk-mapping";
import { DIFF_THEME } from "../highlight/set";
import { PATCH_CSS } from "./patch-css";
import PatchPool from "./PatchPool";
import { useDiffThemeType } from "./theme-type";

export type PatchViewProps = {
  /** The decoded canonical patch. */
  patch: string;
  /** The mapped Pierre hunk of the selected service hunk. */
  selected: Hunk | null;
  /** The mapped Pierre hunk that an own hunk action anchors the viewport to. Anchoring selects nothing and shows no notice. */
  anchor?: Hunk | null;
  /** Feature 004 plan.md D15 "Line selection": the controlled line selection. It replaces the hunk mark while it holds lines. */
  lines?: SelectedLineRange | null;
  /** A pointer selection over the line numbers ends. */
  onLines?(range: SelectedLineRange | null): void;
  /** Spec FR-037: the Stage hunk or Unstage hunk button of the hunk with this index. */
  hunkAction?(index: number): ReactNode;
};

/** The first and last unified row of a hunk. A change block lists its deletions before its additions. */
function hunkRange(h: Hunk): SelectedLineRange {
  const head = h.hunkContent[0];
  const tail = h.hunkContent.at(-1);
  const first = head?.type === "change" && head.deletions === 0 ? { start: h.additionStart, side: "additions" as const } : { start: h.deletionStart, side: "deletions" as const };
  const last = tail?.type === "change" && tail.additions === 0 ? { end: h.deletionStart + h.deletionCount - 1, endSide: "deletions" as const } : { end: h.additionStart + h.additionCount - 1, endSide: "additions" as const };
  return { ...first, ...last };
}

type Pool = NonNullable<ReturnType<typeof useWorkerPool>>;
// One start promise per pool. `use` needs the same promise on each render.
const starts = new WeakMap<Pool, Promise<void>>();

/** Pierre 1.5.1 renders an empty file until its pool starts. Its scroll fix then moves an empty visible file at the top to the end. The nearest Suspense fallback shows until the start ends. */
function PoolReady({ children }: { children: ReactNode }) {
  const pool = useWorkerPool();
  if (pool !== undefined && !pool.isInitialized()) {
    let start = starts.get(pool);
    if (start === undefined) {
      // A failed start renders the diff as before: Pierre owns its fallback.
      start = pool.initialize().catch(() => {});
      starts.set(pool, start);
    }
    use(start);
  }
  return children;
}

type Mark = "selected" | "anchor" | { hunk: number; selected: boolean };

export default function PatchView({ patch, selected, anchor = null, lines = null, onLines, hunkAction }: PatchViewProps) {
  // FileDiff takes the parsed file, so the language override can apply.
  const fileDiff = useMemo(() => {
    const file = singularPatch(patch);
    const lang = diffLanguage(file);
    return lang === undefined ? file : setLanguageOverride(file, lang);
  }, [patch]);
  const themeType = useDiffThemeType();
  const lineHeight = useDiffLine();
  const range = selected ? hunkRange(selected) : null;
  // Each hunk start carries its hunk button. The selected hunk adds its label there.
  const annotations: DiffLineAnnotation<Mark>[] =
    hunkAction === undefined
      ? range
        ? [{ side: range.side!, lineNumber: range.start, metadata: "selected" }]
        : []
      : fileDiff.hunks.map((h, i) => {
          const start = hunkRange(h);
          return { side: start.side!, lineNumber: start.start, metadata: { hunk: i, selected: selected !== null && h.deletionStart === selected.deletionStart && h.additionStart === selected.additionStart } };
        });
  const anchorRange = anchor ? hunkRange(anchor) : null;
  if (anchorRange) annotations.push({ side: anchorRange.side!, lineNumber: anchorRange.start, metadata: "anchor" });
  // Each anchor scrolls once, when Pierre first renders its row.
  const anchored = useRef<string | null>(null);
  const anchorKey = anchorRange ? `${anchorRange.side}:${anchorRange.start}:${patch}` : null;
  const scrollOnce = (element: HTMLElement | null) => {
    if (element === null || anchorKey === null || anchored.current === anchorKey) return;
    anchored.current = anchorKey;
    element.scrollIntoView({ block: "nearest" });
  };
  // Pierre reads its pool from the nearest provider. The workbench keeps one more provider mounted, so the pool outlives this view.
  return (
    <PatchPool>
      <PoolReady>
        {/* T087: `contain: strict` ignores the content size, so the parent layout must set this element's size. */}
        <Virtualizer className="min-h-0 flex-1 overflow-auto select-text" style={{ contain: "strict" }}>
          <FileDiff
            // Pierre reads `metrics` only when it creates its instance.
            key={lineHeight}
            metrics={lineHeight === null ? undefined : { ...DEFAULT_VIRTUAL_FILE_METRICS, lineHeight }}
            fileDiff={fileDiff}
            selectedLines={lines ?? range}
            lineAnnotations={annotations}
            renderAnnotation={(annotation) => {
              const mark = annotation.metadata;
              if (mark === "anchor") return <span ref={scrollOnce} aria-hidden="true" className="block h-0" />;
              if (mark === "selected") return <span className="block border-l-3 border-accent-role px-2 font-semibold">Selected hunk</span>;
              return (
                <span className={`flex items-center justify-end gap-2 px-2 ${mark.selected ? "border-l-3 border-accent-role" : ""}`}>
                  {mark.selected ? <span className="mr-auto font-semibold">Selected hunk</span> : null}
                  {hunkAction?.(mark.hunk)}
                </span>
              );
            }}
            options={{
              diffStyle: "unified",
              disableFileHeader: true,
              preferredHighlighter: "shiki-js",
              theme: DIFF_THEME,
              themeType,
              unsafeCSS: PATCH_CSS,
              // Spec FR-043: drag over the line numbers. The view owns the selection, so a new patch clears it.
              enableLineSelection: onLines !== undefined,
              controlledSelection: true,
              onLineSelectionEnd: (next) => onLines?.(next),
            }}
          />
        </Virtualizer>
      </PoolReady>
    </PatchPool>
  );
}
