// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useEffect, useId, useRef, useState } from "react";
import type { ChangeEntry, Comparison } from "../../contracts/envelope";
import { CopyButton } from "../app/RepositoryStates";
import type { BridgeResponse, createBridge } from "../bridge";
import { TextTooltip } from "../components/text-tooltip";
import { Button } from "../components/ui/button";
import { trackOperation, type StatusOperation } from "../status/OperationStatus";
import type { TrustReport } from "../trust/TrustChip";
import type { FileActionResult } from "./ChangesPane";
import { BLOCKED_TEXT, STALE_TEXT, stagingReason, type Blocked, type Eligibility, type StagingTarget } from "./HunkControls";
import { GITLINK_TEXT, isGitlink, LIMITATION_TEXT, NOT_LOCATED_TEXT, UNBORN_TEXT } from "./limitation-text";
import { changeOf, PENDING_TEXT, type ChangeRead } from "./SubmodulePreview";

// plan.md "Task flow and command placement" (Stage or unstage, File controls), "Limitation text", "Keyboard and focus" (File actions, Stage key row), and contract §4 "File staging" and "Limitation remedies".

export type FileControlsProps = {
  bridge: Pick<ReturnType<typeof createBridge>, "applyFile">;
  /** The repository and the generation of the current capability. Null blocks the action. */
  target: StagingTarget | null;
  /** The shown comparison of the selected entry, with its file-action decision. */
  comparison: Comparison;
  category: ChangeEntry["category"];
  /** The status facts of the selected entry. A gitlink gets the D20 reason texts. */
  entry?: Pick<ChangeEntry, "submodule" | "modes" | "pathBytes">;
  /** The current `readSubmoduleChange` read of the selected row. A moved gitlink needs it (feature 005 plan.md D20 "Preview equality"). */
  preview?: ChangeRead | null;
  blocked?: Blocked;
  trust?: TrustReport | null;
  eligibility?: Eligibility;
  /** The ID of the T145 reason line. A disabled button takes it as its accessible description. Absent while the reason line holds no element with it. */
  reasonId?: string;
  /** Feeds the reason line. Null clears it. `quiet` keeps the text as a hidden description (spec FR-105). */
  onReason?(text: string | null, quiet?: boolean): void;
  /** Runs after each terminal response. The read after a mutation outcome reconciles the view (contract §3). */
  onRefresh?(response: BridgeResponse): void;
  /** Runs after each terminal response other than `succeeded`. The comparison pane shows a `GIT_FAILED` output (T202). */
  onFailed?(response: BridgeResponse): void;
  /** "File staged", "File unstaged", or "File marked resolved" after `succeeded`. */
  onOutcome?(text: string): void;
  /** Runs once after a button success. T133 then moves focus and selection. */
  onSuccess?(): void;
  onOperation?(op: StatusOperation): void;
};

/** The controls without a shown comparison: an unavailable button with the action of the selected row, and its reason. */
export type IdleControls = Pick<FileControlsProps, "onReason"> & { idle: { category?: ChangeEntry["category"]; reason: string } };

type Direction = "stage" | "unstage" | "resolve";
/** `quiet`: the reason is the merge or rebase block (spec FR-105). It shows only as the tooltip and the hidden description. */
type Decision = { label: "Stage file" | "Unstage file" | "Mark resolved"; direction: Direction; reason: string | null; quiet: boolean };
type Refused = Exclude<Comparison["fileAction"], Direction>;

// plan.md "Limitation text", plus the feature 003 data-model §9 `missing` refusal of Mark resolved.
const REFUSAL_TEXT: Record<Refused, string> = { ...LIMITATION_TEXT, missing: "The working file of this conflicted path is missing.", "submodule-not-located": NOT_LOCATED_TEXT, "submodule-unborn": UNBORN_TEXT };
const LABEL: Record<Direction, Decision["label"]> = { stage: "Stage file", unstage: "Unstage file", resolve: "Mark resolved" };
const OUTCOME: Record<Direction, string> = { stage: "File staged", unstage: "File unstaged", resolve: "File marked resolved" };

/** Feature 005 plan.md D20 "Preview equality": the reason of a moved gitlink stage, or null when the preview `new` equals `gitlink.oid`. */
export function gitlinkReason(comparison: Comparison, preview: ChangeRead | null | undefined): "pending" | "stale" | null {
  if (comparison.gitlink === undefined) return null;
  if (preview === undefined || preview === null || preview === "pending") return "pending";
  return changeOf(preview)?.new === comparison.gitlink.oid ? null : "stale";
}
const GITLINK_REASON_TEXT = { pending: PENDING_TEXT, stale: STALE_TEXT } as const;

/** The file-action decision of the comparison (contract §4, feature 003 contract Δ4), then the workspace and trust state. */
export function decide(props: Omit<FileControlsProps, "reasonId">): Decision {
  const { comparison, category } = props;
  const action = comparison.fileAction;
  const accepted = action === "stage" || action === "unstage" || action === "resolve";
  // Feature 003 FR-052: a Conflicted entry offers Mark resolved. The 001 `state` refusal keeps the Stage file label.
  const direction: Direction = accepted ? action : category === "staged" ? "unstage" : category === "conflicted" && action !== "state" ? "resolve" : "stage";
  const gitlink = accepted ? gitlinkReason(comparison, props.preview) : null;
  const refusal = accepted ? (gitlink === null ? null : GITLINK_REASON_TEXT[gitlink]) : action === "submodule" && isGitlink(props.entry) ? GITLINK_TEXT : REFUSAL_TEXT[action];
  // A merge or a rebase in progress blocks staging, but Mark resolved exists for it. The service checks the bound operation state (plan.md D7).
  const blocked = direction === "resolve" && (props.blocked === "conflicted" || props.blocked === "operation") ? null : props.blocked;
  return { label: LABEL[direction], direction, reason: refusal ?? stagingReason({ ...props, blocked }) ?? (props.target ? null : BLOCKED_TEXT.stale), quiet: refusal === null && blocked === "operation" };
}

async function send(props: Omit<FileControlsProps, "reasonId">, decision: Decision): Promise<BridgeResponse> {
  const { comparison } = props;
  const payload = { comparisonId: comparison.comparisonId, snapshotId: comparison.snapshotId, direction: decision.direction };
  const target = props.target!;
  const response = await trackOperation("applyFile", decision.direction, (onProgress) => props.bridge.applyFile(target, payload, onProgress), (op) => props.onOperation?.({ ...op, pathBytes: props.entry?.pathBytes }));
  props.onRefresh?.(response);
  if (response.state === "succeeded") props.onOutcome?.(OUTCOME[decision.direction]);
  else props.onFailed?.(response);
  return response;
}

/** The one file action of the stage bar buttons and the Space key. A refusing decision sends nothing. */
export async function runFileAction(props: Omit<FileControlsProps, "reasonId">): Promise<FileActionResult> {
  const decision = decide(props);
  if (decision.reason !== null) return { state: "refused", text: `${decision.label} is unavailable: ${decision.reason}`, ...(decision.quiet ? { quiet: true } : {}) };
  return (await send(props, decision)).state === "succeeded" ? { state: "succeeded" } : { state: "failed" };
}

type FailedResult = { outputTail?: unknown; remedy?: { text?: unknown; command?: unknown } };

/** plan.md "Task flow and command placement": a Stage file `GIT_FAILED` shows its output tail as plain text, then the `add` remedy with Copy command. */
export function FileFailure({ response }: { response: BridgeResponse }) {
  const result = (response.result ?? {}) as FailedResult;
  const tail = response.code === "GIT_FAILED" && typeof result.outputTail === "string" ? result.outputTail : null;
  const command = response.code === "GIT_FAILED" && typeof result.remedy?.command === "string" ? result.remedy.command : null;
  if (tail === null && command === null) return null;
  return (
    <div className="flex flex-col items-start gap-1 border-b border-divider px-2 py-1">
      {tail === null ? null : (
        <pre tabIndex={0} aria-label="Git output" className="max-h-24 w-full overflow-auto font-mono whitespace-pre-wrap select-text">
          {tail}
        </pre>
      )}
      {command === null ? null : (
        <>
          {typeof result.remedy?.text === "string" ? <p>{result.remedy.text}</p> : null}
          <code className="break-all">{command}</code>
          <CopyButton text={command}>Copy command</CopyButton>
        </>
      )}
    </div>
  );
}

export const NO_FILE = "No file is selected.";
const IDLE_LABEL: Record<ChangeEntry["category"], Decision["label"]> = { unstaged: LABEL.stage, untracked: LABEL.stage, staged: LABEL.unstage, conflicted: LABEL.resolve };

/**
 * "Stage file (Space)", "Unstage file (Space)", or "Mark resolved (Space)" in the stage bar.
 * The button stays mounted with and without a comparison, and the tooltip always wraps it. A new button would drop the focus to the body.
 */
export function FileControls(props: FileControlsProps | IdleControls) {
  const live = "idle" in props ? null : props;
  const decision = "idle" in props ? { label: IDLE_LABEL[props.idle.category ?? "unstaged"], reason: props.idle.reason, quiet: true } : decide(props);
  const tip = decision.quiet ? decision.reason : null;
  const idleId = useId();
  const running = useRef(false);
  const [stale, setStale] = useState<string | null>(null);
  const { onReason } = props;
  // The idle reason has its own element, so the reason line gets none.
  const lineReason = live === null ? null : decision.reason;
  useEffect(() => onReason?.(lineReason, decision.quiet), [lineReason, decision.quiet]);
  useEffect(() => () => onReason?.(null), []);

  async function activate() {
    if (live === null || running.current) return;
    const current = decide(live);
    if (current.reason !== null) return;
    running.current = true;
    try {
      const response = await send(live, current);
      setStale(response.code === "STALE_SELECTION" ? live.comparison.comparisonId : null);
      if (response.state === "succeeded") live.onSuccess?.();
    } finally {
      running.current = false;
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-1 py-1">
      <TextTooltip text={tip ?? ""} disabled={tip === null}>
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          aria-keyshortcuts="Space"
          disabled={decision.reason !== null}
          focusableWhenDisabled
          aria-describedby={live === null ? idleId : decision.reason === null ? undefined : live.reasonId}
          // After click 1, the button acts on the next file, so click 2 of a double click does nothing. A key press has `detail` 0.
          onClick={(event) => void (event.detail < 2 && activate())}
          onKeyDown={(event) => event.repeat && event.key === "Enter" && event.preventDefault()}
        >
          {decision.label} (Space)
        </Button>
      </TextTooltip>
      {live !== null ? null : (
        <span id={idleId} hidden>
          {`${decision.label} is unavailable: ${decision.reason}`}
        </span>
      )}
      {/* The live element stays mounted. Only its text changes. */}
      <p role="status">{live !== null && stale === live.comparison.comparisonId ? STALE_TEXT : null}</p>
    </div>
  );
}
