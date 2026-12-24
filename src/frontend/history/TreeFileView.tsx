// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useVirtualizer } from "@tanstack/react-virtual";
import { useId, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useRemeasure, useTextRow } from "../layout/fonts";
import type { TreeFile } from "../../contracts/envelope";
import type { TreeFileReason } from "../../contracts/errors";
import { REFUSAL } from "../blame/BlameView";
import { TextTooltip } from "../components/text-tooltip";
import { Button } from "../components/ui/button";
import type { CommitTree } from "../state/commit-tree";
import { contentText, type Inspection } from "../state/history-view";
import { shortId } from "../status/OperationStatus";
import { firstVisible } from "./reading-line";
import { readFailureText, TREE_LOADING } from "./TreeBrowser";

// Feature 014 plan.md D5 "Content" and D9 texts, spec FR-026, FR-027, FR-034. The lines follow `BlameView.tsx`.

/** Plan.md D9 "Content": the reason that replaces the content. A submodule shows its recorded commit instead. */
export const CONTENT_TEXT: Record<Exclude<TreeFileReason, "submodule">, string> = {
  binary: "Binary file. Arbareto shows no content.",
  size: "This file is larger than 4 MiB. Arbareto shows no content.",
  lines: "This file has more than 100,000 lines. Arbareto shows no content.",
  path: "This path name is not supported.",
};
const LINE_HEIGHT = 18;
const VIRTUAL_MIN = 200;

/** The content of the selected tree entry, with Blame (spec FR-027). */
export function TreeFileView({ tree, inspection }: { tree: CommitTree; inspection: Pick<Inspection, "openBlame" | "subscribe" | "getState"> }) {
  const state = useSyncExternalStore(tree.subscribe, tree.getState, tree.getState);
  const reasonId = useId();
  const region = useRef<HTMLElement>(null);
  const selection = state.selection;
  const file = state.file !== null && state.file.key === selection?.key ? state.file : null;
  const loaded = file?.state === "loaded" ? file.result : null;
  if (selection === null || selection.kind === "folder")
    return (
      <section aria-label="Content of the selected file" data-slot="tree-file" data-section="historyDiff" tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div key="status" role="status" className="shrink-0" />
      </section>
    );
  // Spec Edge Cases: a Blame result of this selection wins over the latest content read.
  const blameReason = selection.blameReason ?? loaded?.reason ?? null;
  const blameText = blameReason === null ? null : REFUSAL[blameReason]();
  const mark = state.mark?.key === selection.key ? state.mark.line : null;
  /** The marked line, else the first visible line. */
  const readingLine = () => {
    const lines = region.current?.querySelector('[data-slot="tree-content"]') ?? null;
    const shown = lines === null ? null : firstVisible(lines.querySelectorAll<HTMLElement>("[data-line]"), lines);
    return mark ?? (shown === null ? undefined : Number(shown.dataset.line));
  };
  // A second UNKNOWN_TARGET fails the tree and leaves the file read in the loading state.
  const loading = file?.state === "loading" && state.status === "loaded";
  const message = file?.state === "failed" ? readFailureText("The file", file) : loaded?.reason === undefined ? null : loaded.reason === "submodule" ? `Submodule at ${shortId(loaded.oid!)}` : CONTENT_TEXT[loaded.reason];
  return (
    <section ref={region} aria-label="Content of the selected file" data-slot="tree-file" data-section="historyDiff" tabIndex={-1} aria-busy={loading || undefined} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-divider px-2" style={{ minHeight: "var(--h-pane-heading)" }}>
        <TextTooltip text={selection.display}>
          <span className="min-w-0 truncate font-mono font-semibold">{selection.display}</span>
        </TextTooltip>
        <span className="ml-auto flex min-w-0 shrink items-center gap-2">
          {blameText === null ? null : (
            <span id={reasonId} className="min-w-0 text-muted-text">
              {blameText}
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            aria-disabled={blameText !== null || undefined}
            aria-describedby={blameText === null ? undefined : reasonId}
            onClick={() => {
              if (blameText === null) tree.blame(inspection, readingLine());
            }}
          >
            Blame
          </Button>
        </span>
      </div>
      {/* The live region stays mounted, also without a selection, so a screen reader speaks each new text. */}
      <div key="status" role="status" className="shrink-0">
        {message === null ? null : <p className="p-2 select-text">{message}</p>}
      </div>
      {loading ? <p className="p-2 text-muted-text">{TREE_LOADING}</p> : null}
      {loaded === null || loaded.reason !== undefined ? null : <Lines result={loaded} mark={mark} slot="tree-content" />}
    </section>
  );
}

/** Feature 026 plan.md D7: the screen-reader name of a marked match line. */
const MATCH_LINE = "Match line";

/** Plain, selectable lines of the stored bytes (spec FR-026, FR-034). TanStack Virtual renders only the lines near the view. Feature 026 plan.md D5: `mark` is no text selection, and the "Working file" pane has no `slot`, because `tree-content` is a Ctrl+Shift+F scope (D7a). */
export function Lines({ result, mark, slot }: { result: Pick<TreeFile, "content" | "lines">; mark: number | null; slot?: "tree-content" }) {
  const scroller = useRef<HTMLDivElement>(null);
  const text = useMemo(() => contentText(result.content!).split("\n"), [result]);
  const count = result.lines!;
  const virtual = count > VIRTUAL_MIN;
  const height = useTextRow(LINE_HEIGHT);
  const virtualizer = useVirtualizer({ count, enabled: virtual, getScrollElement: () => scroller.current, estimateSize: () => height, overscan: 16 });
  useRemeasure(virtualizer, height);
  const items = virtual ? virtualizer.getVirtualItems() : Array.from({ length: count }, (_, index) => ({ index, start: index * height }));
  const digits = String(count).length;
  useLayoutEffect(() => {
    if (mark === null || mark > count) return;
    if (virtual) virtualizer.scrollToIndex(mark - 1, { align: "center" });
    else scroller.current?.querySelector(`[data-line="${mark}"]`)?.scrollIntoView?.({ block: "center" });
  }, [result, mark]);
  return (
    // A scrolled region needs a Tab stop and a name, so a keyboard user can scroll it.
    <div ref={scroller} role="region" aria-label="File content" tabIndex={0} data-slot={slot} className="min-h-0 flex-1 overflow-auto pt-1 font-mono">
      <div className="relative" style={{ height: virtual ? virtualizer.getTotalSize() : count * height }}>
        {items.map(({ index, start }) => (
          <div
            key={index}
            data-line={index + 1}
            data-marked={index + 1 === mark ? "" : undefined}
            aria-current={index + 1 === mark ? "true" : undefined}
            className="absolute left-0 flex min-w-full"
            style={{ top: 0, height, transform: `translateY(${start}px)`, background: index + 1 === mark ? "var(--selected-row)" : undefined }}
          >
            <span aria-hidden="true" className="num shrink-0 pr-2 text-right text-muted-text select-none" style={{ width: `${digits + 2}ch` }}>
              {index + 1}
            </span>
            {index + 1 === mark ? <span className="sr-only select-none">{MATCH_LINE}</span> : null}
            <span className="whitespace-pre select-text">{text[index] ?? ""}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
