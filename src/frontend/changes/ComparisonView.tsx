// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Copy01Icon } from "@hugeicons/core-free-icons";
import { lazy, Suspense, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { ChangeEntry, Comparison, ReadComparisonResult } from "../../contracts/envelope";
import type { ErrorCode } from "../../contracts/errors";
import { ErrorState, LimitedOutput, Loading, NoSelection, UnsupportedState, useCopy } from "../app/RepositoryStates";
import type { BridgeResponse } from "../bridge";
import { IconButton } from "../components/icon-button";
import { shrinkInOrder, type Part } from "../lib/fit";
import { GIT_SEPARATORS, splitPath } from "../lib/path";
import { isEditable, scopedAction } from "../keyboard/shortcuts";
import { readingLine } from "../history/reading-line";
import { DiffToolbar, viewBlocks, WhitespaceOnly } from "./DiffToolbar";
import { WordRows } from "./WordRows";
import { decodePatch, firstChange, mapHunks, patchRows, stepRange, type HunkMapping, type LineRange, type Patch } from "./hunk-mapping";
import { useLineKeeper, wordChange, type LineKeeper } from "./line-keeper";

// plan.md "Long text" (comparison heading), "Required visible states", and "Selection, scroll, and stored context".

// `PatchView` loads Pierre and its worker. Only a shown diff loads it.
const PatchView = lazy(() => import("./PatchView"));

const SCOPE: Record<ChangeEntry["category"], string> = { staged: "Staged", unstaged: "Unstaged", untracked: "Untracked", conflicted: "Conflicted" };
// plan.md "Use explicit comparison labels".
const SIDES: Record<Comparison["scope"], string> = {
  "head-to-index": "Current commit to index",
  "index-to-worktree": "Index to working file",
  "empty-to-untracked": "Empty version to working file",
};

type HeadingParts = { width: number; copyPath: number; folder: Part; file: Part; sides: Part; scope: Part };
type HeadingWidths = { folder: number; file: number; sides: number; scope: number };

/** plan.md "Long text": shrink the folder, then the file name, then the sides, then the scope. Copy path never shrinks. */
export function fitComparisonHeading({ width, copyPath, folder, file, sides, scope }: HeadingParts): HeadingWidths {
  const [f, n, s, c] = shrinkInOrder(width, copyPath, [folder, file, sides, scope]) as [number, number, number, number];
  return { folder: f, file: n, sides: s, scope: c };
}

const PARTS = ["folder", "file", "scope", "sides"] as const;

/** The sticky comparison heading. Its height is the pane heading height. `controls` are the T145 hunk controls and the plan.md D4 toolbar after Copy path. */
export function ComparisonHeading({ path, scope, sides, controls }: { path: string; scope: string; sides: string | null; controls?: ReactNode }) {
  const [folder, file] = splitPath(path, GIT_SEPARATORS);
  const text = { folder, file, scope, sides: sides ?? "" };
  const heading = useRef<HTMLHeadingElement>(null);
  const [widths, setWidths] = useState<HeadingWidths | null>(null);
  const copy = useCopy();

  useLayoutEffect(() => {
    const h = heading.current;
    if (!h) return;
    const measure = () => {
      const span = (name: string) => h.querySelector<HTMLElement>(`[data-part="${name}"]`);
      const ellipsis = span("ellipsis")!.getBoundingClientRect().width;
      // T397: `scrollWidth` and `clientWidth` round to whole pixels, so a part that fits got an ellipsis. A range rectangle keeps the fractional text width.
      const range = document.createRange();
      const part = (name: string): Part => {
        const element = span(name);
        if (!element) return { full: 0, min: 0 };
        range.selectNodeContents(element);
        const full = range.getBoundingClientRect().width;
        return { full, min: Math.min(full, ellipsis) };
      };
      const gap = Number.parseFloat(getComputedStyle(h).columnGap) || 0;
      setWidths(fitComparisonHeading({ width: h.getBoundingClientRect().width - (sides ? 2 : 1) * gap, copyPath: 0, folder: part("folder"), file: part("file"), sides: part("sides"), scope: part("scope") }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(h);
    return () => observer.disconnect();
  }, [path, scope, sides]);

  return (
    // plan.md "Hunk toolbar layout": flex wrap keeps the controls beside 120 DIPs of path text, else moves them to a row below, then splits that row.
    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-x-2 border-b border-divider bg-surface px-2" style={{ minHeight: "var(--h-pane-heading)" }}>
      <h2
        ref={heading}
        aria-label={[path, scope, sides].filter(Boolean).join(", ")}
        className="relative flex min-w-0 flex-1 basis-[120px] items-baseline gap-2 overflow-hidden whitespace-nowrap select-text"
        style={{ height: "var(--h-pane-heading)", lineHeight: "var(--h-pane-heading)" }}
      >
        <span className="flex min-w-0 font-semibold">
          {PARTS.slice(0, 2).map((name) => (
            <span key={name} data-part={name} className="truncate" style={{ maxWidth: widths?.[name] }}>
              {text[name]}
            </span>
          ))}
        </span>
        {PARTS.slice(2, sides ? 4 : 3).map((name) => (
          <span key={name} data-part={name} className="truncate text-muted-text" style={{ maxWidth: widths?.[name] }}>
            {text[name]}
          </span>
        ))}
        <span data-part="ellipsis" aria-hidden="true" className="invisible absolute select-none">
          …
        </span>
      </h2>
      {/* plan.md "Long text": the tooltip reads "Copy path" and holds no path. */}
      <IconButton icon={Copy01Icon} label="Copy path" onClick={() => copy(path)} />
      {controls}
    </div>
  );
}

export type ComparisonViewProps = {
  /** The selected entry, or null. */
  entry: ChangeEntry | null;
  /** The `readComparison` response of the selected entry. Null while the read is pending. */
  response: BridgeResponse | null;
  /** The selected service hunk ID, or null. */
  selectedHunk: string | null;
  onRefresh(): void;
  /** Another patch dropped the line selection. The caller then drops the hunk selection. */
  onLinesDropped?(): void;
  /** The No selection help line. */
  helpLine?: string;
  /** The T145 hunk controls of a `Comparison` result. `displayFailed` is true when the display mapping disagrees (contract §4). */
  controls?(comparison: Comparison, displayFailed: boolean, lines: LineState): ReactNode;
  /** Spec FR-037: the button of the hunk with this index. Feature 008 plan.md D12: its More actions menu reads the line selection. */
  hunkAction?(comparison: Comparison, displayFailed: boolean, index: number, lines: LineState): ReactNode;
  /** The last own successful hunk action of this file: the acted hunk ordinal and the patch that it replaced. */
  anchor?: { ordinal: number; patch: string } | null;
  /** Gets the line of HEAD that the user reads, for Blame. */
  blameLineRef?: RefObject<(() => number) | null>;
  /** Content below the heading, such as a failed file action output (T202). */
  notice?: ReactNode;
};

/** Feature 004 plan.md D15 "Line selection": the line selection of the shown diff, its rows, and the S, U, and R actions that the hunk controls register. */
export type LineState = {
  range: LineRange | null;
  patch: Patch | null;
  clear(): void;
  /** `focused` is the index of the hunk that holds the focus, or null. */
  action: RefObject<((direction: "stage" | "unstage", focused: number | null) => void) | null>;
  /** Feature 008 plan.md D12: R in the diff. */
  revert: RefObject<((focused: number | null) => void) | null>;
};

// plan.md "Selection, scroll, and stored context".
export const RESET_NOTICE = "The file changed outside Arbareto. The view shows the new version.";

type Mapped = { patch: string; mapping: HunkMapping } | null;
type View = { key: string | null; anchored: number | null };
type DiffProps = {
  mapped: Mapped;
  view: View;
  selectedHunk: string | null;
  onRefresh(): void;
  reset: boolean;
  lines: LineRange | null;
  /** Absent: line selection does not start (feature 016 plan.md D5). */
  onLines?(range: LineRange | null): void;
  hunkAction?(index: number): ReactNode;
  /** S, U, Shift+Up, and Shift+Down of the diff body. */
  onKeyDown(event: KeyboardEvent<HTMLDivElement>): void;
  keeper: LineKeeper;
};

/** A supported, complete comparison: the mapped diff, or `DISPLAY_MAPPING_FAILED` with every hunk action disabled. */
function Diff({ mapped, view, selectedHunk, onRefresh, reset, lines, onLines, hunkAction, onKeyDown, keeper }: DiffProps) {
  if (mapped === null || !mapped.mapping.ok) return <ErrorState code="DISPLAY_MAPPING_FAILED" result={undefined} onRefresh={onRefresh} />;
  const { patch, mapping } = mapped;
  const index = selectedHunk === null ? -1 : mapping.hunkIds.indexOf(selectedHunk);
  return (
    <>
      {reset ? (
        <p role="status" className="px-2">
          {RESET_NOTICE}
        </p>
      ) : null}
      {/* The diff body is one Tab stop. S, U, Shift+Up, and Shift+Down act while focus is in the diff (spec FR-043, FR-087). */}
      <div tabIndex={0} role="group" aria-label="Diff" data-slot="diff-body" className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
        <Suspense fallback={<Loading hasContent={false} refreshing={false} />}>
          {/* An external change remounts the view and resets its scroll. An own hunk action keeps the view and anchors it. */}
          <PatchView
            key={view.key ?? undefined}
            patch={patch}
            selected={index < 0 ? null : mapping.file.hunks[index]!}
            anchor={view.anchored === null ? null : (mapping.file.hunks[view.anchored] ?? null)}
            lines={lines}
            onLines={onLines}
            hunkAction={hunkAction}
            keeper={keeper}
          />
        </Suspense>
      </div>
    </>
  );
}

// Contract §3: `succeeded` and `limited` carry a `ReadComparisonResult`. Other states carry no value.
export const resultOf = (response: BridgeResponse | null): ReadComparisonResult | null =>
  response?.state === "succeeded" || response?.state === "limited" ? (response.result as ReadComparisonResult) : null;
// Contract §3: only `Comparison` has `patch`. Only a supported, complete one shows as a diff.
export const showsDiff = (result: ReadComparisonResult | null): boolean =>
  result !== null && "patch" in result && result.support === "supported" && result.completeness.state === "complete";

function Body({ result, ...diff }: { result: ReadComparisonResult } & DiffProps) {
  if ("patch" in result) {
    // Feature 016 contract Δ2: the `whitespace-only` state and the `words` form replace the line diff.
    if (showsDiff(result) && result.whitespaceOnly === true) return <WhitespaceOnly />;
    if (showsDiff(result) && result.words !== undefined)
      return (
        <div tabIndex={0} role="group" aria-label="Diff" data-slot="diff-body" className="flex min-h-0 flex-1 flex-col" onKeyDown={diff.onKeyDown}>
          <WordRows words={result.words} keeper={diff.keeper} selected={diff.selectedHunk === null ? null : result.hunks.findIndex((h) => h.hunkId === diff.selectedHunk)} />
        </div>
      );
    if (showsDiff(result)) return <Diff {...diff} />;
    return (
      <>
        <LimitedOutput completeness={result.completeness} />
        <UnsupportedState support={result.support} fileAction={result.fileAction} remedy={result.remedy} />
      </>
    );
  }
  // Contract §3: only `ComparisonObjectMissing` has `objectRemedy`.
  if ("objectRemedy" in result)
    return (
      <>
        <LimitedOutput completeness={result.completeness} />
        <p className="px-2">{result.objectRemedy.text}</p>
        <UnsupportedState support={result.support} fileAction={result.fileAction} remedy={result.remedy} />
      </>
    );
  return <LimitedOutput completeness={result.completeness} />;
}

/** The comparison pane of the selected entry. */
export function ComparisonView({ entry, response, selectedHunk, onRefresh, onLinesDropped, helpLine, controls, hunkAction, anchor = null, blameLineRef, notice }: ComparisonViewProps) {
  const result = resultOf(response);
  const applied = result !== null && "patch" in result ? result.view : undefined;
  const viewBlocked = viewBlocks(applied);
  // The category, the path bytes, and the applied view name the shown file. A new snapshot gives new entry IDs.
  // Another patch of the same file is an external change, except the one that replaces the patch of an own hunk action. A view change is no external change.
  const file = entry === null ? null : `${entry.category}:${entry.pathBytes}:${applied === undefined ? "" : JSON.stringify(applied)}`;
  // Contract Δ2: the `words` form sends the porcelain word diff as `patch`, so it maps to no line hunks.
  const patch = showsDiff(result) && (result as Comparison).words === undefined ? (result as Comparison).patch : null;
  const [shown, setShown] = useState({ file, patch, reset: false, key: patch, own: false });
  if (shown.file !== file) setShown({ file, patch, reset: false, key: patch, own: false });
  else if (patch !== null && patch !== shown.patch) {
    const own = shown.patch !== null && shown.patch === anchor?.patch;
    setShown({ file, patch, reset: shown.patch !== null && !own, key: own ? shown.key : patch, own });
  }
  const hunks = patch === null ? null : (result as Comparison).hunks;
  // plan.md "Task flow and command placement": the surviving hunk with the same ordinal, or the last hunk when fewer remain.
  const anchored = anchor !== null && hunks !== null && patch !== anchor.patch && hunks.length > 0 ? Math.min(anchor.ordinal, hunks.length - 1) : null;
  const mapped = useMemo<Mapped>(() => {
    const text = patch === null ? null : decodePatch(patch);
    return text === null ? null : { patch: text, mapping: mapHunks(text, hunks!) };
  }, [patch, hunks]);
  const rows = useMemo(() => (mapped === null || !mapped.mapping.ok ? null : patchRows(mapped.patch)), [mapped]);
  // Data-model §14: the line selection belongs to the shown diff. Another patch clears it.
  const [lines, setLines] = useState<{ patch: string | null; range: LineRange | null }>({ patch, range: null });
  const range = lines.patch === patch ? lines.range : null;
  const onLines = (next: LineRange | null) => setLines({ patch, range: next });
  // Spec 004 FR-043: the hunk action needs a state without selected lines. The hunk selection survives by its digest, so S would take the whole hunk in place of the dropped lines.
  const dropped = lines.range !== null && patch !== null && lines.patch !== patch;
  useLayoutEffect(() => {
    if (!dropped) return;
    setLines({ patch, range: null });
    onLinesDropped?.();
  }, [dropped]);
  const action = useRef<LineState["action"]["current"]>(null);
  const revert = useRef<LineState["revert"]["current"]>(null);
  const lineState: LineState = { range, patch: rows, clear: () => onLines(null), action, revert };
  const keeper = useLineKeeper(entry === null ? null : `${entry.category}:${entry.pathBytes}`, () => {
    // Contract Δ2: each word hunk has the ranges of the hunk with the same index.
    const words = showsDiff(result) ? (result as Comparison).words : undefined;
    if (words !== undefined) {
      const word = words[(result as Comparison).hunks.findIndex((h) => h.hunkId === selectedHunk)];
      return word === undefined ? null : wordChange(word);
    }
    const hunk = selectedHunk === null || mapped === null || !mapped.mapping.ok ? -1 : mapped.mapping.hunkIds.indexOf(selectedHunk);
    return rows === null ? null : firstChange(rows.rows, hunk);
  });
  const region = useRef<HTMLDivElement>(null);
  useImperativeHandle(blameLineRef, () => () => {
    // Blame shows HEAD. The old side of an unstaged diff is the index, which equals HEAD only without a staged change (porcelain v2 X is `.`).
    if (entry === null || (entry.category !== "staged" && entry.xy?.[0] !== ".")) return 1;
    const mapping = mapped?.mapping.ok ? mapped.mapping : null;
    const hunk = selectedHunk === null || mapping === null ? -1 : mapping.hunkIds.indexOf(selectedHunk);
    const words = showsDiff(result) ? (result as Comparison).words : undefined;
    return readingLine(region.current?.querySelector('[data-slot="diff-body"]') ?? null, { words, rows: rows?.rows ?? null, range, hunk: hunk < 0 ? null : hunk, old: true, starts: mapping?.file.hunks ?? [] });
  });
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if ((rows === null && !viewBlocked) || isEditable(event.target as HTMLElement)) return;
    const key = scopedAction(event.nativeEvent, "diff");
    const index = (event.target as HTMLElement).closest<HTMLElement>("[data-hunk-index]")?.dataset.hunkIndex;
    const focused = index === undefined ? null : Number(index);
    if (key === "stageLines" || key === "unstageLines") {
      event.preventDefault();
      // A line action clears the line selection, so a held key would then take the whole hunk.
      if (!event.repeat) action.current?.(key === "stageLines" ? "stage" : "unstage", focused);
      return;
    }
    // Feature 008 spec FR-046: a held R opens at most one modal.
    if (key === "revertLines") {
      event.preventDefault();
      if (!event.repeat) revert.current?.(focused);
      return;
    }
    if (rows === null || viewBlocked || !event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    event.preventDefault();
    const from = selectedHunk === null || mapped === null || !mapped.mapping.ok ? 0 : Math.max(0, mapped.mapping.hunkIds.indexOf(selectedHunk));
    onLines(stepRange(rows, range, event.key === "ArrowDown" ? "next" : "previous", from));
  }
  if (entry === null) return <NoSelection helpLine={helpLine} />;
  const scope = result !== null && "scope" in result ? SIDES[result.scope] : null;
  return (
    <div ref={region} className="flex h-full min-h-0 flex-col">
      <ComparisonHeading
        path={entry.path}
        scope={SCOPE[entry.category]}
        sides={scope}
        controls={
          <>
            {result !== null && "comparisonId" in result ? controls?.(result, patch !== null && (mapped === null || !mapped.mapping.ok), lineState) : null}
            {/* Plan.md D4: the toolbar sits in the diff header. Mockup board M3: the options do not apply to a conflict view or to a binary or submodule limitation. */}
            {entry.category === "conflicted" || (result !== null && "support" in result && result.support !== null && result.support !== "supported") ? null : <DiffToolbar />}
          </>
        }
      />
      {notice}
      {response === null ? (
        <Loading hasContent={false} refreshing={false} />
      ) : result === null ? (
        <ErrorState code={(response.code ?? response.state) as ErrorCode} result={response.result} onRefresh={onRefresh} />
      ) : (
        <Body
          result={result}
          mapped={mapped}
          view={{ key: shown.key, anchored: shown.own ? anchored : null }}
          selectedHunk={selectedHunk}
          onRefresh={onRefresh}
          reset={shown.reset}
          lines={range}
          onLines={viewBlocked ? undefined : onLines}
          onKeyDown={onKeyDown}
          keeper={keeper}
          hunkAction={hunkAction === undefined || !("comparisonId" in result) ? undefined : (index) => (
            <span data-hunk-index={index} className="contents">
              {hunkAction(result as Comparison, false, index, lineState)}
            </span>
          )}
        />
      )}
    </div>
  );
}
