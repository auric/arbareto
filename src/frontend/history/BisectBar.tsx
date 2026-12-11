// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Bug01Icon, GitCommitIcon, Loading03Icon, NextIcon, RefreshIcon, StopCircleIcon, Target02Icon, ThumbsDownIcon, ThumbsUpIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useId } from "react";
import type { BisectState, WorkspaceSnapshot } from "../../contracts/envelope";
import { Button } from "../components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { BAR_NAME, barText, BUSY, BUTTON, operationReason, REASON, TOOLTIP } from "./bisect-texts";

// Feature 024 spec FR-012 to FR-014, FR-020, FR-023 to FR-026, FR-041. Plan.md D6, D11 "Bar" and "Buttons".

type Mark = "good" | "bad" | "skip";

export type BisectBarProps = {
  /** The last `readBisect` state. The caller shows no bar for the state `none`. */
  bisect: BisectState;
  /** The subject of the first bad commit, for the state `result`. */
  subject: string | null;
  /** A `readBisect` runs. The bar keeps its last text and shows the busy mark. */
  busy: boolean;
  /** A mutation runs. Every control is unavailable; the 001 Cancel is in the status bar. */
  running: boolean;
  /** A fresh status read shows tracked changes (spec FR-005). */
  trackedChanges: boolean;
  operationState: WorkspaceSnapshot["operationState"];
  onMark(mark: Mark): void;
  onNext(): void;
  onSelect(oid: string): void;
  onRefresh(): void;
  onStop(): void;
};

const MARKS: readonly { mark: Mark; icon: IconSvgElement }[] = [
  { mark: "good", icon: ThumbsUpIcon },
  { mark: "bad", icon: ThumbsDownIcon },
  { mark: "skip", icon: NextIcon },
];

/** The bisect bar above the History list. It is one row and wraps only when the row has no room. */
export function BisectBar({ bisect, subject, busy, running, trackedChanges, operationState, onMark, onNext, onSelect, onRefresh, onStop }: BisectBarProps) {
  const text = barText(bisect, subject);
  if (text === null) return null;
  const s = bisect.state;
  // Spec FR-006: every bisect action refuses during a Git operation. Select commit and Refresh run no Git step.
  const blocked = running ? REASON.running : operationReason(operationState);
  const runningReason = running ? REASON.running : null;
  const markReason = blocked ?? (bisect.headMarked ? REASON["already-marked"] : trackedChanges ? REASON["dirty-tree"] : null);
  const nextReason = blocked ?? (trackedChanges ? REASON["dirty-tree"] : null);
  return (
    <section aria-label={BAR_NAME} aria-busy={busy || running || undefined} className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-2 py-1">
      <HugeiconsIcon icon={Bug01Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0" />
      {/* The status role announces the text once per change. The text never truncates; the bar wraps instead. */}
      <p role="status" className="min-w-0 flex-1 select-text">
        {text}
      </p>
      {busy ? <HugeiconsIcon icon={Loading03Icon} strokeWidth={2} role="img" aria-label={BUSY} className="size-(--icon-size) shrink-0" /> : null}
      <div className="flex shrink-0 flex-wrap items-center gap-1">
        {s === "testing" ? (
          <>
            {MARKS.map(({ mark, icon }) => (
              <BarButton key={mark} icon={icon} label={BUTTON[mark]} tooltip={TOOLTIP[mark]} reason={markReason} onClick={() => onMark(mark)} />
            ))}
            <BarButton icon={GitCommitIcon} label={BUTTON.next} reason={nextReason} onClick={onNext} />
          </>
        ) : null}
        {s === "result" ? <BarButton icon={Target02Icon} label={BUTTON.select} reason={runningReason} onClick={() => onSelect(bisect.firstBad!)} /> : null}
        {s === "unknown" ? <BarButton icon={RefreshIcon} label={BUTTON.refresh} reason={runningReason} onClick={onRefresh} /> : null}
        <BarButton icon={StopCircleIcon} label={BUTTON.stop} reason={blocked} onClick={onStop} />
      </div>
    </section>
  );
}

/** A bar control with its icon and label. An unavailable control keeps its Tab stop and states its reason in the tooltip and the accessible description. */
function BarButton({ icon, label, tooltip, reason, onClick }: { icon: IconSvgElement; label: string; tooltip?: string; reason: string | null; onClick(): void }) {
  const reasonId = useId();
  const tip = reason ?? tooltip ?? null;
  const button = (
    <Button variant="outline" size="sm" disabled={reason !== null} focusableWhenDisabled aria-describedby={reason === null ? undefined : reasonId} onClick={() => reason === null && onClick()}>
      <HugeiconsIcon icon={icon} strokeWidth={2} aria-hidden="true" />
      {label}
    </Button>
  );
  return (
    <>
      {tip === null ? (
        button
      ) : (
        <Tooltip>
          <TooltipTrigger render={button} />
          <TooltipContent>{tip}</TooltipContent>
        </Tooltip>
      )}
      {reason === null ? null : (
        <span id={reasonId} hidden>
          {reason}
        </span>
      )}
    </>
  );
}
