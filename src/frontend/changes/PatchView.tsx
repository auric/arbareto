// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { DEFAULT_VIRTUAL_FILE_METRICS, setLanguageOverride, type DiffLineAnnotation, type Hunk, type SelectedLineRange, type VirtualizedFileDiff } from "@pierre/diffs";
import { FileDiff, Virtualizer, useWorkerPool } from "@pierre/diffs/react";
import { use, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { diffLanguage } from "../highlight/language";
import { useDiffLine } from "../layout/fonts";
import { patchRows, rowOf, singularPatch, type LinePoint } from "./hunk-mapping";
import { DIFF_THEME } from "../highlight/set";
import { fits, scrollLineTo, topInBox, type LineKeeper, type LinePlace } from "./line-keeper";
import { PATCH_CSS } from "./patch-css";
import PatchPool from "./PatchPool";
import { useDiffThemeType } from "./theme-type";

export type PatchViewProps = {
  /** The decoded canonical patch. */
  patch: string;
  /** The mapped Pierre hunk of the selected service hunk. */
  selected: Hunk | null;
  /** The mapped Pierre hunk that an own hunk action or a History hunk step anchors the viewport to. Anchoring selects nothing and shows no notice. */
  anchor?: Hunk | null;
  /** Feature 026 spec FR-024: a new-side line of the anchor hunk. The viewport then goes to this line, not to the hunk start. */
  line?: number | null;
  /** Feature 004 plan.md D15 "Line selection": the controlled line selection. It replaces the hunk mark while it holds lines. */
  lines?: SelectedLineRange | null;
  /** A pointer selection over the line numbers ends. */
  onLines?(range: SelectedLineRange | null): void;
  /** Spec FR-037: the Stage hunk or Unstage hunk button of the hunk with this index. */
  hunkAction?(index: number): ReactNode;
  /** Feature 016 plan.md D4: keeps a line in view over a change of the view options. */
  keeper?: LineKeeper;
};

/** The rendered row of a line. `known`: a hunk of the patch holds the line. Pierre 1.5.1 renders the rows in a shadow root, and only the rows near the viewport. */
function renderedRow(host: HTMLElement, patch: string, { lineNumber, side }: LinePoint): { known: boolean; element: HTMLElement | null } {
  const { rows } = patchRows(patch);
  const row = rows[rowOf(rows, lineNumber, side)];
  if (row === undefined) return { known: false, element: null };
  // `data-line` is the old number only on a `change-deletion` row.
  const line = row.type === "-" ? `[data-line="${row.old}"][data-line-type="change-deletion"]` : `[data-line="${row.new}"]:not([data-line-type="change-deletion"])`;
  return { known: true, element: host.shadowRoot?.querySelector<HTMLElement>(line) ?? null };
}
const boxOf = (host: HTMLElement) => host.closest<HTMLElement>(".overflow-auto")!;

type Place = LinePlace & { written: number; end?: LinePoint };

/**
 * Scrolls the diff to a line: the kept line of `keeper` after a mount, and the hunk `step` after a step of the hunk selection.
 * `stepOnMount`: a hunk that is selected before the diff mounts also comes into view.
 */
function useLinePlace(patch: string, keeper: LineKeeper | undefined, step: { start: LinePoint; end: LinePoint; selected: boolean } | null, stepOnMount: boolean) {
  const latest = useRef({ patch, keeper });
  const host = useRef<HTMLElement | null>(null);
  const position = useRef<(point: LinePoint) => { top: number; height: number } | undefined>(() => undefined);
  // `undefined`: the diff did not render yet. Null: no line waits for its place. `written` is the scroll offset after the last own write.
  // `end`: the last line of a step. A hunk that is in view as a whole stays where it is.
  const place = useRef<Place | null | undefined>(undefined);
  const framed = useRef(false);
  const stepped = useRef(false);
  const align = () => {
    const node = host.current;
    const to = place.current;
    if (!to || node === null || !node.isConnected) return;
    const box = boxOf(node);
    const { known, element } = renderedRow(node, latest.current.patch, to.point);
    const estimate = element === null && known ? position.current(to.point) : undefined;
    // Another scroll offset than the written one: the user scrolled, so the line stays where it is.
    if (box.scrollTop !== to.written || (element === null && estimate === undefined)) {
      place.current = null;
      return;
    }
    const { top, height } = element?.getBoundingClientRect() ?? { top: node.getBoundingClientRect().top + estimate!.top, height: estimate!.height };
    const last = to.end === undefined || element === null ? null : renderedRow(node, latest.current.patch, to.end).element;
    if (last !== null && fits(box, top, last.getBoundingClientRect().bottom)) {
      place.current = null;
      return;
    }
    scrollLineTo(box, top, height, to.top);
    to.written = box.scrollTop;
    // Pierre estimates the height of a row until it renders it. A row that stands after the first frame gives the real place.
    if (element !== null && framed.current) place.current = null;
  };
  useLayoutEffect(() => {
    latest.current = { patch, keeper };
  });
  useLayoutEffect(() => {
    // Pierre queued its first frame in this commit, so this callback runs after it. That frame still renders the rows of the old offset: the diff can be blank for up to 2 frames.
    const frame = requestAnimationFrame(() => {
      framed.current = true;
      align();
    });
    return () => {
      cancelAnimationFrame(frame);
      latest.current.keeper?.leave((point) => {
        if (place.current) return place.current.top;
        return host.current === null ? null : topInBox(boxOf(host.current), renderedRow(host.current, latest.current.patch, point).element);
      });
    };
  }, []);
  useLayoutEffect(() => {
    const mount = !stepped.current;
    stepped.current = true;
    if (step === null || host.current === null || (mount && (!stepOnMount || place.current))) return;
    place.current = { point: step.start, end: step.end, top: 0, written: boxOf(host.current).scrollTop };
    queueMicrotask(align);
  }, [step === null ? null : `${step.selected}:${step.start.side}:${step.start.lineNumber}:${patch}`]);
  return (node: HTMLElement, linePosition: typeof position.current, phase: "mount" | "update") => {
    host.current = node;
    position.current = linePosition;
    if (place.current === undefined) {
      const to = keeper?.enter() ?? null;
      place.current = to === null ? null : { ...to, written: boxOf(node).scrollTop };
    }
    // Pierre 1.5.1 `Virtualizer.scrollFix` restores the old offset after an "update" render in a frame. A microtask runs after it and before the paint.
    if (phase === "update") queueMicrotask(align);
    else align();
  };
}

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

type Mark = "selected" | { hunk: number; selected: boolean };

export default function PatchView({ patch, selected, anchor = null, line = null, lines = null, onLines, hunkAction, keeper }: PatchViewProps) {
  // FileDiff takes the parsed file, so the language override can apply.
  const fileDiff = useMemo(() => {
    const file = singularPatch(patch);
    const lang = diffLanguage(file);
    return lang === undefined ? file : setLanguageOverride(file, lang);
  }, [patch]);
  const themeType = useDiffThemeType();
  const lineHeight = useDiffLine();
  const range = selected ? hunkRange(selected) : null;
  // The anchor of an own hunk action stays set, so a later hunk step wins over it.
  const step = anchor !== null && line !== null ? { start: line, side: "additions" as const, end: line, endSide: "additions" as const } : (range ?? (anchor ? hunkRange(anchor) : null));
  // Only an anchor scrolls a new view: the hunk selection can return with an external change, and the diff then shows its top.
  const afterRender = useLinePlace(patch, keeper, step && { start: { lineNumber: step.start, side: step.side! }, end: { lineNumber: step.end, side: step.endSide! }, selected: range !== null }, anchor !== null);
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
              onPostRender: (node, instance, phase) => {
                // The `Virtualizer` above makes each instance a `VirtualizedFileDiff`.
                if (phase !== "unmount") afterRender(node, ({ lineNumber, side }) => (instance as VirtualizedFileDiff<Mark>).getLinePosition(lineNumber, side), phase);
              },
            }}
          />
        </Virtualizer>
      </PoolReady>
    </PatchPool>
  );
}
