// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { ArrowDown01Icon, ArrowUp01Icon, MoreHorizontalIcon, Undo03Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { Fragment, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { ChangeEntry, Comparison, WorkspaceSnapshot } from "../../contracts/envelope";
import { WarningIcon } from "../app/NoticeBand";
import type { BridgeResponse, createBridge } from "../bridge";
import { ActionMenu, type ActionItem } from "../components/action-menu";
import { RECONCILING_REASON, RUNNING_REASON, RunningTooltip } from "../components/running-tooltip";
import { Button } from "../components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { trackOperation, type StatusOperation } from "../status/OperationStatus";
import type { TrustReport } from "../trust/TrustChip";
import { BUSY_REASON } from "./ChangesPane";
import { DefaultViewButton, VIEW_TEXT, viewBlocks } from "./DiffToolbar";
import type { LineState } from "./ComparisonView";
import { changeRows, pickLines, rowOf, type LineRange, type Patch } from "./hunk-mapping";
import { LIMITATION_TEXT } from "./limitation-text";
import { actionName, LINE_REVERT_TEXT, MORE_ACTIONS, NO_HUNK, REVERT_HUNK_LABEL, REVERT_UNAVAILABLE, revertLinesLabel, revertReason } from "./revert-text";

// plan.md "Task flow and command placement" (Select a hunk, Stage or unstage), "Hunk toolbar layout", "Long text" (reason line), and "Keyboard and focus" (Comparison, Unavailable control).

type Category = ChangeEntry["category"];
type Direction = "next" | "previous";
export type StagingTarget = { repositoryId: string; repositoryGeneration: number };
export type Eligibility = WorkspaceSnapshot["hunkEligibility"];
/**
 * A workspace state that blocks hunk and file actions. `busy` is a running file action, `running` any other mutation.
 * `operation` is a merge, a rebase, a cherry-pick, or a revert in progress, which the notice band conflict row finishes (feature 003 FR-030, feature 010 FR-060). `conflicted` is every other state that is not `normal`.
 */
export type Blocked = "conflicted" | "operation" | "loading" | "incomplete" | "stale" | "expired" | "busy" | "running" | "refreshing" | "reconciling" | "unknown" | null;

export const BLOCKED_TEXT: Record<NonNullable<Blocked>, string> = {
  conflicted: "Arbareto blocks changes until the Git operation ends outside Arbareto. Then select Refresh (F5).",
  // Feature 010 plan.md D11 "Menu" changes this text.
  operation: "A merge, a rebase, a cherry-pick, or a revert is in progress. Finish it with Mark resolved and the actions in the Notices band.",
  loading: "A status page is still loading.",
  incomplete: "The status read is incomplete, so changes stay blocked.",
  stale: "The comparison is not current. Wait for the new comparison.",
  expired: "The approval expired. Arbareto reads the comparison again.",
  busy: BUSY_REASON,
  running: "A Git operation is running. Wait for its result, or select Cancel.",
  // plan.md 001 "Loading": the Refreshing marker.
  refreshing: "Refreshing…",
  // plan.md 001 "State unknown": a read with `recoveryState` `reconciling` is not State unknown.
  reconciling: RECONCILING_REASON,
  unknown: "State unknown. Select Refresh (F5) first.",
};
/** Plan D15 running rule and feature 004 spec FR-105: these blocks show their reason only in the tooltip and the accessible description. */
export const quietBlock = (blocked: Blocked | undefined) => blocked === "running" || blocked === "operation";
/** The states that the Notices band conflict row finishes (feature 003 FR-030, feature 010 plan.md D6). */
export const IN_APP_STATES: readonly WorkspaceSnapshot["operationState"][] = ["merging", "rebasing", "cherry-picking", "reverting"];
/** The block of an operation state that is not `normal`. Only the `IN_APP_STATES` have the conflict row. */
export const operationBlock = (operationState: WorkspaceSnapshot["operationState"]): Blocked =>
  operationState === "normal" ? null : IN_APP_STATES.includes(operationState) ? "operation" : "conflicted";
export const TRUST_TEXT = "Staging needs trust. Select Not trusted in the status bar.";
// plan.md "Required visible states", Stale selection.
export const STALE_TEXT = "The comparison or the staged scope changed. Arbareto reads it again.";
const COMPARISON_INCOMPLETE = "The comparison is incomplete.";
const MAPPING_FAILED = "Hunk actions are unavailable: DISPLAY_MAPPING_FAILED";
// Feature 004 plan.md D8 and D15 "Commit view texts": the reasons of contract Δ4 `LINE_ACTION_REASONS`.
export const LINE_TEXT: Record<"context-only" | "several-hunks" | "deleted-file" | "new-file" | "eof-newline", string> = {
  "context-only": "The selection holds only context lines. Select added or removed lines.",
  "several-hunks": "The selection covers two hunks. Select lines of one hunk.",
  "deleted-file": "Git cannot stage or unstage part of a deleted file.",
  "new-file": "Git cannot unstage part of a new file.",
  "eof-newline": 'This hunk holds the Git marker "No newline at end of file". Stage or unstage the whole hunk.',
};
const linesLabel = (unstage: boolean, n: number) => `${unstage ? "Unstage" : "Stage"} ${n} ${n === 1 ? "line" : "lines"}`;
// Contract §4 "Split index" gives this text. The other reasons show the contract §9 code and the reason value.
const SPLIT_INDEX_TEXT = "Git's split index is on for this repository. Arbareto stages hunks and files only with a full index. Stage this change in a terminal.";

/** The reason that blocks every hunk and file action, or null. Contract §7 "Mutation trust": only required read approval blocks. */
export function stagingReason({ blocked, trust, eligibility }: { blocked?: Blocked; trust?: TrustReport | null; eligibility?: Eligibility }): string | null {
  if (blocked) return BLOCKED_TEXT[blocked];
  if (trust?.approvalRequired.reads && trust.state !== "approved") return TRUST_TEXT;
  if (eligibility?.eligible === false) return eligibility.reason === "split-index" ? SPLIT_INDEX_TEXT : `Hunk and file staging are unavailable: UNSUPPORTED_HUNK_PROFILE ${eligibility.reason}`;
  return null;
}

/**
 * plan.md "Hunk toolbar layout". Each width includes the gap after its control. `room.heading` is the heading width less 120 DIPs of path text and Copy path.
 * The controls stay in the heading, else move to one row below it, else the hunk action moves to a second row. No button shrinks.
 */
export function wrapHunkToolbar(widths: { previous: number; next: number; hunkAction: number }, room: { heading: number; row: number }): { heading: string[]; rows: string[][] } {
  const all = ["previous", "next", "hunkAction"];
  const total = widths.previous + widths.next + widths.hunkAction;
  if (total <= room.heading) return { heading: all, rows: [] };
  if (total <= room.row) return { heading: [], rows: [all] };
  return { heading: [], rows: [["previous", "next"], ["hunkAction"]] };
}

/** plan.md "Select a hunk": without a selection, the anchored hunk, else the first or the last hunk. Null disables the direction. */
function stepTarget(ids: readonly string[], selected: string | null, anchored: string | null, direction: Direction): string | null {
  const at = selected === null ? -1 : ids.indexOf(selected);
  if (at < 0) return anchored !== null && ids.includes(anchored) ? anchored : ((direction === "next" ? ids[0] : ids.at(-1)) ?? null);
  return ids[direction === "next" ? at + 1 : at - 1] ?? null;
}

export type HunkControlsProps = {
  bridge: Pick<ReturnType<typeof createBridge>, "applyHunk">;
  /** The repository and the generation of the current capability. Null blocks the hunk action. */
  target?: StagingTarget | null;
  comparison: Comparison;
  category: Category;
  selectedHunk: string | null;
  /** The hunk that the last successful hunk action anchored the viewport to. */
  anchoredHunk: string | null;
  onSelectHunk(hunkId: string): void;
  blocked?: Blocked;
  /** Feature 023 plan.md D10: at an Edit stop, Stage and Unstage run and every revert stays blocked. */
  revertBlocked?: Blocked;
  trust?: TrustReport | null;
  eligibility?: Eligibility;
  /** Contract §4: the display mapping disagrees with the service hunks. */
  displayFailed?: boolean;
  /** More reason line parts, each with the ID that its control takes as its accessible description: the file action and the Stage key. */
  reasons?: readonly ReasonPart[];
  onOperation?(op: StatusOperation): void;
  /** A terminal response of `applyHunk`, with the ordinal of the acted hunk. */
  onEnded?(response: BridgeResponse, ordinal: number): void;
  /** Receives the step function for Alt+Up and Alt+Down in the comparison pane (the T127 page handler). */
  stepRef?: RefObject<((direction: Direction) => void) | null>;
  /** Feature 004 plan.md D15 "Line selection": the line selection of the shown diff. */
  lines?: LineState;
  /** Feature 008 plan.md D12: starts the review of a revert. Absent, the diff offers no revert (spec FR-006). */
  onRevert?(request: RevertRequest): void;
  /** Feature 008 spec FR-046: the reason of an R that changes nothing. */
  onRevertRefused?(text: string): void;
  /** Feature 008 spec FR-016: the shown snapshot also has an unstaged entry with the path bytes of this staged entry. */
  unstagedToo?: boolean;
};

/** Feature 008 contract Δ3 `revert-lines`: one hunk, with the line ordinals of a line selection or null. `opener` gets focus after the modal. */
export type RevertRequest = { comparison: Comparison; hunkId: string; lines: number[] | null; opener: HTMLElement | null };

/** `quiet` keeps the text as the description of its control only (plan D15 running rule). */
export type ReasonPart = { id: string; text: string | null; quiet?: boolean };

type NavProps = { label: string; icon: IconSvgElement; keys: [aria: string, text: string]; reason: string | null; reasonId: string; onStep(): void };

// A plain call, not a component: the element tree holds the trigger itself.
function navButton({ label, icon, keys, reason, reasonId, onStep }: NavProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="ghost" size="icon-sm" disabled={reason !== null} focusableWhenDisabled style={{ width: "var(--h-row-button)", height: "var(--h-row-button)" }} />}
        aria-label={label}
        aria-keyshortcuts={keys[0]}
        aria-describedby={reason === null ? undefined : reasonId}
        onClick={() => reason === null && onStep()}
      >
        <HugeiconsIcon icon={icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size)" />
      </TooltipTrigger>
      <TooltipContent>{`${label} (${keys[1]})`}</TooltipContent>
    </Tooltip>
  );
}

const sentence = (text: string) => text.replace(/\.$/, "");

/**
 * plan.md "Long text": one reason line with an end ellipsis. Each part keeps the ID of its control. ". " joins the shown parts.
 * A part with the text of an earlier part stays as hidden text, so its control keeps its description.
 */
export function ReasonLine({ parts }: { parts: readonly ReasonPart[] }) {
  const shown = new Set<string>();
  const nodes = parts.map(({ id, text, quiet }) => {
    if (text === null) return null;
    const plain = sentence(text);
    if (quiet || shown.has(plain))
      return (
        <span key={id} id={id} hidden>
          {plain}
        </span>
      );
    const first = shown.size === 0;
    shown.add(plain);
    return (
      <Fragment key={id}>
        {first ? null : ". "}
        <span id={id}>{plain}</span>
      </Fragment>
    );
  });
  return (
    <p data-slot="reason-line" className="order-last flex basis-full items-center gap-1 truncate text-muted-text" style={{ height: "var(--h-reason-line)", lineHeight: "var(--h-reason-line)" }}>
      {shown.size === 0 ? null : <WarningIcon />}
      <span className="truncate">
        {nodes}
        {shown.size === 0 ? null : "."}
      </span>
    </p>
  );
}

/** The reason that blocks every hunk action of this comparison, or null. A running mutation gives the D15 running reason. */
function hunkReason(props: HunkControlsProps): string | null {
  const { comparison } = props;
  return (
    (props.blocked === "running" ? RUNNING_REASON : null) ??
    // Feature 016 plan.md D5: the service refuses a non-default view with `view-options`.
    (viewBlocks(comparison.view) ? VIEW_TEXT.block : null) ??
    stagingReason(props) ??
    (comparison.support !== "supported" ? (comparison.support === null ? COMPARISON_INCOMPLETE : LIMITATION_TEXT[comparison.support]) : null) ??
    (comparison.completeness.state !== "complete" ? COMPARISON_INCOMPLETE : null) ??
    (props.displayFailed ? MAPPING_FAILED : null) ??
    (props.target ? null : BLOCKED_TEXT.stale)
  );
}

/** Feature 008 spec FR-002, FR-013, FR-038: the reason that blocks every revert of this comparison. A revert needs no trust (FR-004). */
function revertBlock(props: HunkControlsProps): string | null {
  const { comparison } = props;
  const blocked = props.blocked ?? props.revertBlocked;
  return (
    (blocked === "running" ? RUNNING_REASON : blocked ? BLOCKED_TEXT[blocked] : null) ??
    (viewBlocks(comparison.view) ? VIEW_TEXT.block : null) ??
    (props.category === "untracked" ? revertReason("untracked", "")! : null) ??
    (props.category === "staged" && props.unstagedToo ? revertReason("unstaged-changes", "")! : null) ??
    (comparison.support !== "supported" ? (comparison.support === null ? COMPARISON_INCOMPLETE : LIMITATION_TEXT[comparison.support]) : null) ??
    (comparison.completeness.state !== "complete" ? COMPARISON_INCOMPLETE : null) ??
    (props.displayFailed ? MAPPING_FAILED : null) ??
    (props.target ? null : BLOCKED_TEXT.stale)
  );
}

/** The revert reasons of the hunk and of the line selection (spec FR-013). A revert reverses the comparison, so the line rule is the Unstage rule. */
function revertState(props: HunkControlsProps) {
  const rows = props.lines?.patch ?? null;
  const range = props.lines?.range ?? null;
  const change = props.comparison.fileChange;
  // Feature 008 data-model §7: the service field, not the patch text. Null: the service has no status fact, so the revert refuses.
  const fileReason = change === "deleted" ? LINE_REVERT_TEXT["deleted-file"] : change === "added" ? LINE_REVERT_TEXT["new-file"] : change === null ? COMPARISON_INCOMPLETE : null;
  const hunkReason = revertBlock(props) ?? fileReason;
  if (range === null || rows === null) return { hunkReason, lines: null };
  const pick = pickLines(rows, range, "unstage", change);
  const reason = hunkReason ?? (pick === null ? MAPPING_FAILED : pick.ok ? null : LINE_REVERT_TEXT[pick.reason as keyof typeof LINE_REVERT_TEXT]);
  const label = revertLinesLabel(changeRows(rows, range)?.length ?? 0);
  return { hunkReason, lines: { label, reason, pick: pick?.ok === true ? pick : null, hunks: selectedHunks(rows, range) } };
}
/** The hunk indexes that the line selection touches. */
function selectedHunks(rows: Patch, range: LineRange): ReadonlySet<number> {
  const a = rowOf(rows.rows, range.start, range.side);
  const b = rowOf(rows.rows, range.end, range.endSide ?? range.side);
  return a < 0 || b < 0 ? new Set() : new Set(rows.rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.hunk));
}

/** One `applyHunk` of `hunk`, with the line ordinals of a line selection (contract Δ4). */
async function sendHunk(props: HunkControlsProps, hunk: Comparison["hunks"][number], lines?: number[]): Promise<BridgeResponse> {
  const { comparison } = props;
  const direction = props.category === "staged" ? "unstage" : "stage";
  const payload = { comparisonId: comparison.comparisonId, hunkId: hunk.hunkId, snapshotId: comparison.snapshotId, direction, ...(lines === undefined ? {} : { lines }) } as const;
  const target = props.target!;
  const response = await trackOperation("applyHunk", direction, (onProgress) => props.bridge.applyHunk(target, payload, onProgress), props.onOperation);
  props.onEnded?.(response, hunk.ordinal);
  return response;
}

/** Spec FR-037: the Stage hunk or Unstage hunk button on one hunk of the diff. */
export function HunkButton(props: HunkControlsProps & { index: number }) {
  const reasonId = useId();
  const running = useRef(false);
  const more = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const hunk = props.comparison.hunks[props.index];
  const reason = hunkReason(props);
  const label = props.category === "staged" ? "Unstage hunk" : "Stage hunk";
  if (hunk === undefined) return null;
  // Feature 008 spec FR-012 and plan D12 "Diff" (board Menu-hunk): one destructive group without a label.
  const revert = revertState(props);
  const send = (lines: number[] | null) => props.onRevert?.({ comparison: props.comparison, hunkId: hunk.hunkId, lines, opener: more.current });
  const keys = { aria: "R", text: "R" };
  const items: ActionItem[] = [{ label: REVERT_HUNK_LABEL, icon: Undo03Icon, keys, danger: true, reason: revert.hunkReason, running: props.blocked === "running", onSelect: () => send(null) }];
  const lines = revert.lines;
  if (lines !== null && lines.hunks.has(props.index)) {
    const pick = lines.pick;
    items.push({ label: lines.label, icon: Undo03Icon, keys, danger: true, reason: lines.reason, running: props.blocked === "running", onSelect: () => pick !== null && send(pick.lines) });
  }
  return (
    <>
      <RunningTooltip reason={quietBlock(props.blocked) ? reason : null}>
        <Button
          variant="outline"
          size="sm"
          disabled={reason !== null}
          focusableWhenDisabled
          aria-describedby={reason === null ? undefined : reasonId}
          onClick={async () => {
            if (reason !== null || running.current) return;
            running.current = true;
            try {
              await sendHunk(props, hunk);
            } finally {
              running.current = false;
            }
          }}
        >
          {label}
        </Button>
      </RunningTooltip>
      {reason === null ? null : (
        <span id={reasonId} hidden>
          {reason}
        </span>
      )}
      {props.onRevert === undefined ? null : (
        <Tooltip>
          <ActionMenu
            label={MORE_ACTIONS}
            groups={[items]}
            open={menu}
            onOpenChange={setMenu}
            trigger={<TooltipTrigger render={<Button ref={more} variant="ghost" size="icon-sm" aria-label={MORE_ACTIONS} style={{ width: "var(--h-row-button)", height: "var(--h-row-button)" }} />}>
              <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size)" />
            </TooltipTrigger>}
          />
          <TooltipContent>{MORE_ACTIONS}</TooltipContent>
        </Tooltip>
      )}
    </>
  );
}

/** The hunk controls of the comparison heading and their reason line. The heading lays them out with CSS flex wrap, which follows `wrapHunkToolbar`. */
export function HunkControls(props: HunkControlsProps) {
  const { comparison, category, selectedHunk, anchoredHunk, onSelectHunk, reasons = [] } = props;
  const base = useId();
  const ids = { action: `${base}-action`, notice: `${base}-notice`, previous: `${base}-previous`, next: `${base}-next`, lines: `${base}-lines` };
  const running = useRef(false);
  const [notice, setNotice] = useState<{ comparisonId: string; text: string } | null>(null);
  const hunkIds = comparison.hunks.map((h) => h.hunkId);
  const targets = { previous: stepTarget(hunkIds, selectedHunk, anchoredHunk, "previous"), next: stepTarget(hunkIds, selectedHunk, anchoredHunk, "next") };
  const navReason = { previous: targets.previous === null ? "No previous hunk" : null, next: targets.next === null ? "No next hunk" : null };
  const step = (direction: Direction) => {
    const id = targets[direction];
    if (id !== null) onSelectHunk(id);
  };
  if (props.stepRef) props.stepRef.current = step;

  const unstage = category === "staged";
  const label = unstage ? "Unstage selected hunk" : "Stage selected hunk";
  const hunk = comparison.hunks.find((h) => h.hunkId === selectedHunk);
  const blockReason = hunkReason(props);
  const actionReason = blockReason ?? (hunk === undefined ? NO_HUNK : null);
  const shownNotice = notice?.comparisonId === comparison.comparisonId ? notice.text : null;

  async function act(target = hunk, ordinals?: number[]) {
    if (blockReason !== null || running.current || !target || !props.target) return;
    running.current = true;
    try {
      const response = await sendHunk(props, target, ordinals);
      if (response.code === "STALE_SELECTION") setNotice({ comparisonId: comparison.comparisonId, text: STALE_TEXT });
      // Contract Δ4: the service refuses a line selection with its reason. The diff then keeps the selection.
      else if (response.code === "UNSUPPORTED_COMPARISON" && ordinals !== undefined) {
        const reason = (response.result as { reason?: unknown } | undefined)?.reason;
        const text = typeof reason === "string" ? (LINE_TEXT[reason as keyof typeof LINE_TEXT] ?? LIMITATION_TEXT[reason as keyof typeof LIMITATION_TEXT]) : undefined;
        setNotice({ comparisonId: comparison.comparisonId, text: `${linesLabel(unstage, ordinals.length)} is unavailable: ${text ?? `UNSUPPORTED_COMPARISON ${String(reason)}`}` });
      } else if (ordinals !== undefined && response.state === "succeeded") props.lines?.clear();
    } finally {
      running.current = false;
    }
  }

  // Spec FR-041 to FR-044: the selected lines of one hunk. A selection in two hunks sends no request (contract Δ4).
  const range = props.lines?.range ?? null;
  const rows = props.lines?.patch ?? null;
  // Undefined: no line selection. Null: a point of the selection names no row of the canonical patch (contract §4).
  const pick = range === null || rows === null ? undefined : pickLines(rows, range, unstage ? "unstage" : "stage", comparison.fileChange);
  const picked = pick?.ok === true ? pick : null;
  const lineReason = pick === undefined ? null : (blockReason ?? (comparison.fileChange === null ? COMPARISON_INCOMPLETE : null) ?? (pick === null ? MAPPING_FAILED : pick.ok ? null : LINE_TEXT[pick.reason as keyof typeof LINE_TEXT]));
  const quiet = quietBlock(props.blocked);
  const lineHunk = picked === null ? undefined : comparison.hunks[picked.hunk];
  const viewBlocked = viewBlocks(comparison.view);
  const runLines = (direction: "stage" | "unstage", focused: number | null) => {
    // Plan.md D9 VIEW_BLOCK_S and VIEW_BLOCK_U (mockup board M2): S or U states the action in the reason line and sends nothing.
    if (viewBlocked) return void ((direction === "unstage") === unstage && setNotice({ comparisonId: comparison.comparisonId, text: unstage ? VIEW_TEXT.blockUnstage : VIEW_TEXT.blockStage }));
    if ((direction === "unstage") !== unstage) return;
    // UX15: without a line selection, S and U act on the hunk that holds the focus, else on the selected hunk.
    if (pick === undefined) return void act(focused === null ? hunk : comparison.hunks[focused]);
    if (lineReason !== null || picked === null || lineHunk === undefined) return;
    void act(lineHunk, picked.lines);
  };
  // Feature 008 spec FR-012 and FR-046: R reverts the line selection, else the hunk that holds the focus, else the selected hunk.
  const revert = revertState(props);
  const runRevert = (focused: number | null) => {
    if (props.onRevert === undefined) return;
    // Mockup board M2: R states the 008 REVERT_UNAVAILABLE lead in the reason line and opens no modal.
    if (viewBlocked) return setNotice({ comparisonId: comparison.comparisonId, text: REVERT_UNAVAILABLE(actionName(revert.lines?.label ?? REVERT_HUNK_LABEL)) });
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const refuse = (label: string, reason: string) => props.onRevertRefused?.(`${REVERT_UNAVAILABLE(actionName(label))} ${reason}`);
    const lines = revert.lines;
    if (lines !== null) {
      const target = lines.pick === null ? undefined : comparison.hunks[lines.pick.hunk];
      if (lines.reason !== null || lines.pick === null || target === undefined) return refuse(lines.label, lines.reason ?? MAPPING_FAILED);
      return props.onRevert({ comparison, hunkId: target.hunkId, lines: lines.pick.lines, opener });
    }
    const target = focused === null ? hunk : comparison.hunks[focused];
    if (target === undefined) return props.onRevertRefused?.(NO_HUNK);
    if (revert.hunkReason !== null) return refuse(REVERT_HUNK_LABEL, revert.hunkReason);
    props.onRevert({ comparison, hunkId: target.hunkId, lines: null, opener });
  };
  // React forbids a ref write during render. S, U, and R call the action of the committed render.
  useLayoutEffect(() => {
    if (props.lines) props.lines.action.current = runLines;
    if (props.lines) props.lines.revert.current = runRevert;
  });
  const lineCount = range === null || rows === null ? 0 : (changeRows(rows, range)?.length ?? 0);

  return (
    <>
      <div role="toolbar" aria-label="Hunk controls" className="flex flex-wrap items-center gap-x-2" style={{ minHeight: "var(--h-hunk-toolbar)" }}>
        {navButton({ label: "Previous hunk", icon: ArrowUp01Icon, keys: ["Alt+ArrowUp", "Alt+Up"], reason: navReason.previous, reasonId: ids.previous, onStep: () => step("previous") })}
        {navButton({ label: "Next hunk", icon: ArrowDown01Icon, keys: ["Alt+ArrowDown", "Alt+Down"], reason: navReason.next, reasonId: ids.next, onStep: () => step("next") })}
        <RunningTooltip reason={quiet ? actionReason : null}>
          <Button variant="outline" size="sm" disabled={actionReason !== null} focusableWhenDisabled aria-keyshortcuts={pick === undefined ? (unstage ? "U" : "S") : undefined} aria-describedby={actionReason === null ? undefined : ids.action} onClick={() => void act()}>
            {label}
          </Button>
        </RunningTooltip>
        {pick === undefined ? null : (
          <RunningTooltip reason={quiet ? lineReason : null}>
            <Button
              variant="outline"
              size="sm"
              data-slot="line-action"
              aria-keyshortcuts={unstage ? "U" : "S"}
              disabled={lineReason !== null}
              focusableWhenDisabled
              aria-describedby={lineReason === null ? undefined : ids.lines}
              onClick={() => runLines(unstage ? "unstage" : "stage", null)}
            >
              {`${linesLabel(unstage, lineCount)} (${unstage ? "U" : "S"})`}
            </Button>
          </RunningTooltip>
        )}
        {viewBlocked ? <DefaultViewButton /> : null}
      </div>
      <ReasonLine
        parts={[
          // Mockup board M2: after S, U, or R, the action lead comes before VIEW_BLOCK.
          ...(viewBlocked ? [{ id: ids.notice, text: shownNotice }, { id: ids.action, text: actionReason, quiet }] : [{ id: ids.action, text: actionReason, quiet }, { id: ids.notice, text: shownNotice }]),
          { id: ids.lines, text: lineReason === null ? null : `${linesLabel(unstage, lineCount)} is unavailable: ${lineReason}`, quiet },
          ...reasons,
          { id: ids.previous, text: navReason.previous },
          { id: ids.next, text: navReason.next },
        ]}
      />
    </>
  );
}
