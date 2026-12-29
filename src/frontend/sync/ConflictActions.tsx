// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Alert02Icon, ArrowRight02Icon, GitMergeIcon, NextIcon, StopCircleIcon, UndoIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { blockingText, FINISH_OUTSIDE, WarningIcon } from "../app/NoticeBand";
import { CommandRemedy } from "../app/RepositoryStates";
import type { BridgeResponse } from "../bridge";
import { BLOCKED_TEXT } from "../changes/HunkControls";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { visiblePath } from "../lib/path";
import { isObject } from "../lib/utils";
import { REFUSAL_TEXT, shortId, SYNC_NAMES } from "../status/OperationStatus";
import { DISCARDS, EARLY, IGNORED, MORE, NO_SKIP, QUIT, UNCHECKED } from "./conflict-texts";
import { missingText, stopText, TEXTS as REBASE, type RebaseFacts } from "../rebase/texts";
import { quietReason } from "./SyncToolbar";

// Feature 003 spec FR-030, FR-042 to FR-045, plan.md D7 and D12, contract Δ3 `reviewSync` abort, continue, and skip.
// Feature 004 spec FR-102, plan.md D15 "Conflict guidance": Resolve conflicts replaces Continue while files are unmerged.
// Destructive actions show an icon and text and never fold into a More menu (plan.md D12).

export type ConflictAction = "abort" | "continue" | "skip";
type Kind = "merging" | "rebasing" | "cherry-picking" | "reverting";
type Remedy = { text?: string; command?: string | null };
/** Contract Δ3 `SyncRefused`: the `SYNC_UNAVAILABLE` reason and the `rebase-exec` remedy. */
type Refusal = { reason: string; remedy?: Remedy };

// Feature 017 plan.md D12 G47, G47a, and G48: a stopped cherry-pick of several commits.
const SKIP_COMMIT = "Skip commit";
const SEQUENCE_SKIP = "Skip leaves the current commit out. Git goes on with the next commit.";
const SEQUENCE_ABORT = "Git returns the branch to its commit before the cherry-pick started. All commits since the start leave the branch.";
const SEQUENCE_NOTHING = "This commit makes no change. Select Skip commit to go on.";
/**
 * What `git rebase --skip` does: it resets to HEAD and goes on. `kept` tells that HEAD holds the commit of an Edit stop. HEAD does not hold it at a conflict that Git made.
 * At another stop, only the output of Git tells it: a refused Reword keeps the commit, and a refused Pick, Squash, or Fixup does not.
 */
const SKIP = {
  conflict: { tooltip: "Skip leaves the current commit out of the rebased branch.", title: "Skip this commit?", body: (id: string) => `Skip leaves commit ${id} out of the rebased branch.`, button: "Skip commit" },
  kept: { tooltip: "Skip keeps the current commit and discards the later changes of this step.", title: "Skip this step?", body: (id: string) => `Commit ${id} stays in the rebased branch.`, button: "Skip step" },
  unsure: { tooltip: "Skip can leave the current commit out of the rebased branch.", title: "Skip this step?", body: (id: string) => `Skip can leave commit ${id} out of the rebased branch.`, button: "Skip step" },
  // Feature 017 FR-061: a cherry-pick of several commits.
  sequence: { tooltip: SEQUENCE_SKIP, title: "Skip this commit?", body: () => SEQUENCE_SKIP, button: SKIP_COMMIT },
};
const skipOf = (rebase: RebaseFacts | undefined) => SKIP[rebase?.kept === true ? "kept" : rebase?.kept === undefined && rebase?.kind === "conflict" ? "conflict" : "unsure"];
export const NO_SKIP_TEXT = "Skip is unavailable: Git names no commit at this rebase stop.";
export const RESOLVE_CONFLICTS = "Resolve conflicts";
export const RESOLVE_TOOLTIP = "Open the Commit view and select the first conflicted file.";

// Feature 010 plan.md D11 "Band": the Abort label and the confirmation texts of each kind.
const KINDS: Record<Kind, { abort: string; button: string; title: string; body: string; nothing?: string }> = {
  merging: { abort: "Abort merge…", button: "Abort merge", title: "Abort the merge?", body: "Git returns the branch, the index, and the working files to their state before the merge." },
  rebasing: { abort: "Abort rebase…", button: "Abort rebase", title: "Abort the rebase?", body: "Git returns the branch, the index, and the working files to their state before the rebase." },
  "cherry-picking": {
    abort: "Abort cherry-pick…",
    button: "Abort cherry-pick",
    title: "Abort the cherry-pick?",
    body: "Git returns the branch, the index, and the working files to their state before the cherry-pick.",
    nothing: "The cherry-pick makes no change. Select Abort to end it.",
  },
  reverting: {
    abort: "Abort revert…",
    button: "Abort revert",
    title: "Abort the revert?",
    body: "Git returns the branch, the index, and the working files to their state before the revert.",
    nothing: "The revert makes no change. Select Abort to end it.",
  },
};

export type ConflictRowProps = {
  /** Feature 017 FR-062: `sequencer-active` offers only the end of the sequence. */
  operationState: Kind | "sequencer-active";
  /** Feature 017 contract Δ4: `sequence` of the latest `readWorkspace`. Only a cherry-pick of several commits has it. */
  sequence?: boolean;
  /** The Conflicted entry count of the latest complete `readWorkspace`. */
  conflicted: number;
  /** The unavailable reason of every action, or null. */
  reason: string | null;
  /** True while `operation !== null && response === null`. The running reason then replaces `reason` without a visible line (plan.md D12). */
  running?: boolean;
  /** True while the reconcile read after a mutation outcome runs. Its reason follows the running reason rule. */
  reconciling?: boolean;
  /** True while entry pages of the status read are missing, so the unmerged count is not known yet. */
  loading?: boolean;
  /** Feature 023 plan.md D8: the stop facts of a rebase, from the latest `readWorkspace`. */
  rebase?: RebaseFacts;
  /** Feature 023 spec FR-044: a tracked file holds an unstaged change, so Git refuses Continue of a rebase. */
  unstaged?: boolean;
  /** Feature 023 spec FR-042: the output of the step that Arbareto ran and that ended in this stop. */
  output?: string;
  /** Runs the review of the action. Resolves with the refused review response, or null. */
  onAction(action: ConflictAction | "quit"): Promise<BridgeResponse | null>;
  /** Feature 004 FR-106: opens the Commit view on the first Conflicted row. */
  onResolve(): void;
  bindControl?: (element: HTMLButtonElement) => () => void;
};

function refusalOf(response: BridgeResponse | null): Refusal | null {
  if (response === null || response.code !== "SYNC_UNAVAILABLE" || !isObject(response.result) || typeof response.result.reason !== "string") return null;
  const remedy = response.result.remedy;
  return { reason: response.result.reason, remedy: isObject(remedy) ? (remedy as Remedy) : undefined };
}

/**
 * The conflict row of a merge, a rebase, a cherry-pick, or a revert in progress. A refused review hides the refused actions for this stop.
 * An `unstaged-changes` refusal does not hide Continue: staging or a revert outside the app can clear it during the stop (feature 023 T061).
 * The caller keys the row by the operation state and HEAD, so a new stop shows every action again.
 * A Skip of a sequence can stop again at the same HEAD, so it clears the refusals here.
 */
export function ConflictRow({ operationState, sequence = false, conflicted, reason: given, running = false, reconciling = false, loading = false, rebase, unstaged = false, output, onAction, onResolve, bindControl }: ConflictRowProps) {
  const kind = operationState === "sequencer-active" ? null : KINDS[operationState];
  const quiet = quietReason(running, reconciling);
  const reason = quiet ?? given;
  const reasonId = useId();
  const continueId = useId();
  const [refusals, setRefusals] = useState<Partial<Record<ConflictAction, Refusal>>>({});
  const all = Object.values(refusals);
  const unknown = all.some((r) => r.reason === "unknown-operation");
  const exec = refusals.continue?.reason === "rebase-exec" ? refusals.continue : refusals.skip?.reason === "rebase-exec" ? refusals.skip : undefined;
  // Plan.md D5: only Abort works without the prepared messages.
  const planLost = rebase?.own === true && !rebase.planPresent;
  // Git stopped before the rebase started, so it has no Continue, no Skip, and no commit to return to.
  const early = operationState === "rebasing" && rebase?.autostash !== undefined;
  // Feature 003 plan.md D7: without a commit that Git names, the service refuses Skip.
  const noCommit = rebase !== undefined && rebase.stopped === null;
  const hidden = (action: ConflictAction) =>
    early || unknown || (action === "skip" && noCommit) || (planLost && action !== "abort") || (refusals[action] !== undefined && refusals[action].reason !== "unstaged-changes") || (exec !== undefined && action !== "abort") || (action === "skip" && operationState !== "rebasing" && !sequence);

  async function activate(action: ConflictAction | "quit") {
    if (action === "quit") return void (await onAction(action));
    const refusal = refusalOf(await onAction(action));
    setRefusals(({ [action]: _, ...r }) => (refusal !== null ? { ...r, [action]: refusal } : sequence && action === "skip" ? {} : r));
  }

  // FR-102: the count is known only when every entry page arrived. Resolve conflicts opens a view, so no reason blocks it.
  const resolving = kind !== null && !loading && conflicted > 0;
  // Feature 010 mockup board 7: the last Mark resolved removes its row button, so the focus falls to the page. Continue then takes it.
  const rowRef = useRef<HTMLDivElement>(null);
  const wasResolving = useRef(resolving);
  useEffect(() => {
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (wasResolving.current && !resolving && lost) rowRef.current?.querySelector<HTMLElement>('[data-action="continue"]')?.focus();
    wasResolving.current = resolving;
  }, [resolving]);
  const unstagedReason = operationState === "rebasing" && unstaged ? REFUSAL_TEXT.get("unstaged-changes")! : null;
  const continueReason = reason ?? (loading ? BLOCKED_TEXT.loading : unstagedReason);
  const action = (name: ConflictAction | "quit", label: string, icon: IconSvgElement, own: string | null, describedBy: string, danger = false) => (
    <Button
      key={name}
      ref={bindControl}
      data-action={name}
      variant="outline"
      size="sm"
      disabled={own !== null}
      focusableWhenDisabled
      aria-describedby={own === null ? undefined : describedBy}
      className={danger ? "text-removed" : undefined}
      onClick={() => void (own === null && activate(name))}
      // The focus stays on the button at the next stop, so a held Enter would act on several commits.
      onKeyDown={(event) => event.repeat && event.key === "Enter" && event.preventDefault()}
    >
      <HugeiconsIcon icon={icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size)" />
      {label}
    </Button>
  );
  const runningLine = quiet !== null ? <span className="block">{quiet}</span> : null;
  // A stable trigger keeps the focus of a control when the quiet reason ends.
  const tip = (key: ConflictAction | "quit", control: ReactElement, text: string | null) => (
    <Tooltip key={key} disabled={text === null && runningLine === null}>
      <TooltipTrigger render={control} />
      <TooltipContent>
        {text}
        {runningLine}
      </TooltipContent>
    </Tooltip>
  );
  const skip = tip("skip", action("skip", sequence ? SKIP_COMMIT : "Skip…", NextIcon, reason, reasonId), (sequence ? SKIP.sequence : skipOf(rebase)).tooltip);
  const missing = operationState === "rebasing" ? missingText(rebase?.messagesMaybeMissing) : null;
  // Refusals other than `rebase-exec` and `unknown-operation` name their action and reason.
  const lines = (Object.entries(refusals) as [ConflictAction, Refusal][]).filter(([, r]) => r.reason !== "rebase-exec" && r.reason !== "unknown-operation" && !(r.reason === "unstaged-changes" && unstagedReason !== null) && !(r.reason === "rebase-plan-missing" && planLost) && !(r.reason === "no-skip-commit" && noCommit));
  return (
    <div ref={rowRef} data-slot="conflict-row" className="flex flex-wrap items-center gap-2 py-1" style={{ minHeight: "var(--h-band-row)" }}>
      <WarningIcon />
      <span>{unknown ? `${blockingText("unknown", conflicted)} ${FINISH_OUTSIDE}` : early ? `${REBASE.notStarted} ${EARLY.note}` : rebase !== undefined && operationState === "rebasing" ? stopText(rebase, conflicted) : blockingText(operationState, conflicted)}</span>
      {unknown ? null : (
        <div role="group" aria-label="Conflict actions" className="flex flex-wrap items-center gap-1">
          {resolving ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button ref={bindControl} size="sm" onClick={onResolve}>
                    <HugeiconsIcon icon={GitMergeIcon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size)" />
                    {RESOLVE_CONFLICTS}
                  </Button>
                }
              />
              <TooltipContent>{RESOLVE_TOOLTIP}</TooltipContent>
            </Tooltip>
          ) : null}
          {kind === null ? tip("quit", action("quit", QUIT.button, StopCircleIcon, reason, reasonId), QUIT.tooltip) : early ? tip("quit", action("quit", kind.button, UndoIcon, reason, reasonId, true), null) : hidden("abort") ? null : tip("abort", action("abort", kind.abort, UndoIcon, reason, reasonId, true), null)}
          {kind === null || resolving || hidden("continue") ? null : tip("continue", action("continue", "Continue", ArrowRight02Icon, continueReason, reason === null ? continueId : reasonId), null)}
          {hidden("skip") ? null : skip}
        </div>
      )}
      {/* The band scrolls inside its rows, so this line comes before the others. */}
      {missing === null ? null : <span>{missing}</span>}
      {reason === null ? null : (
        <span id={reasonId} className={quiet !== null ? "sr-only" : "text-muted-text"}>
          {reason}
        </span>
      )}
      {reason !== null || continueReason === null || kind === null || resolving || hidden("continue") ? null : (
        <span id={continueId} className="text-muted-text">
          {continueReason}
        </span>
      )}
      {noCommit && !early && operationState === "rebasing" && !planLost && !unknown && exec === undefined ? <span>{NO_SKIP_TEXT}</span> : null}
      {planLost ? <span>{REFUSAL_TEXT.get("rebase-plan-missing")}</span> : null}
      {lines.map(([name, r]) =>
        name === "skip" && r.reason === "no-skip-commit" ? (
          <span key={name}>{sequence ? NO_SKIP : NO_SKIP_TEXT}</span>
        ) : REFUSAL_TEXT.has(r.reason) || (r.reason === "nothing-to-commit" && kind?.nothing !== undefined) ? (
          <span key={name}>{REFUSAL_TEXT.get(r.reason) ?? (sequence ? SEQUENCE_NOTHING : kind?.nothing)}</span>
        ) : (
          <span key={name}>
            {`${SYNC_NAMES[name]} is unavailable: `}
            <code>{r.reason}</code>
          </span>
        ),
      )}
      {exec === undefined || unknown ? null : (
        <div className="flex basis-full flex-col items-start gap-1">
          {exec.remedy === undefined ? (
            <span>
              {"Continue and Skip are unavailable: "}
              <code>rebase-exec</code>
            </span>
          ) : (
            <CommandRemedy remedy={exec.remedy} />
          )}
        </div>
      )}
      {output === undefined ? null : (
        <details open className="basis-full">
          <summary>{REBASE.output}</summary>
          <pre tabIndex={0} aria-label={REBASE.output} className="font-mono whitespace-pre-wrap select-text">
            {output}
          </pre>
        </details>
      )}
    </div>
  );
}

/** Contract Δ3 `SyncPlan`: the fields of the abort and skip confirmations. */
export type ConflictPlan = {
  operationState?: Kind;
  sequence?: true;
  skippedCommit?: { objectId: string; subject: string | null };
  /** Feature 017 contract Δ4: the files whose changes Git discards. `paths` holds the first of them. */
  discards?: { count: number; paths: string[] };
  ignoredReplaced?: number;
  /** Feature 017 contract Δ4: the later steps can replace ignored files that `ignoredReplaced` does not count. */
  laterUnchecked?: true;
  quit?: true;
};

export type ConflictConfirmProps = {
  action: ConflictAction;
  plan: ConflictPlan & { operationState: Kind };
  /** The stop facts of the latest `readWorkspace`. They count only for the commit that the review names. */
  rebase?: RebaseFacts;
  onConfirm(): void;
  onCancel(): void;
  finalFocus?: () => HTMLElement | null;
};

/** The modal confirmation of Abort (FR-042), Skip (FR-044), and a Continue that can replace ignored files. Cancel has the initial focus. Skip of a sequence asks only when Git can discard or replace files, and after a stale review (feature 017 FR-061). */
export function ConflictConfirm({ action, plan, rebase, onConfirm, onCancel, finalFocus }: ConflictConfirmProps) {
  const cancel = useRef<HTMLButtonElement>(null);
  const kind = KINDS[plan.operationState];
  const commit = plan.skippedCommit;
  const discards = plan.discards;
  const skip = plan.sequence ? SKIP.sequence : skipOf(rebase?.stopped?.oid === commit?.objectId ? rebase : undefined);
  const title = action === "abort" ? kind.title : action === "continue" ? kind.title.replace("Abort", "Continue") : skip.title;
  const warning = (line: string) => (
    <p className="flex items-center gap-2">
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) shrink-0 text-warning" />
      {line}
    </p>
  );
  return (
    <Dialog open onOpenChange={(next) => void (next || onCancel())}>
      <DialogContent showCloseButton={false} initialFocus={cancel} finalFocus={finalFocus ?? true} className="flex flex-col gap-2 sm:max-w-lg">
        <DialogTitle>{discards === undefined ? title : `${title.slice(0, -1)} and discard your changes?`}</DialogTitle>
        {/* The initial focus is on Cancel, below the texts. The description reads them out, without the path list. */}
        <DialogDescription render={<div />} className="flex flex-col gap-2 text-xs/relaxed text-foreground">
          {action === "abort" ? (
            <>
              <p>{plan.sequence ? SEQUENCE_ABORT : kind.body}</p>
              {plan.operationState === "merging" ? <p>Git can fail to restore uncommitted changes from before the merge.</p> : null}
            </>
          ) : action === "continue" ? null : (
            <>
              <p>{skip.body(shortId(commit!.objectId))}</p>
              <ul>
                <li className="flex gap-2">
                  <code className="shrink-0">{shortId(commit!.objectId)}</code>
                  {commit!.subject === null ? null : <span className="min-w-0 break-words">{visiblePath(commit!.subject)}</span>}
                </li>
              </ul>
              {warning("Git discards the index and working-file changes of this step.")}
            </>
          )}
          {plan.ignoredReplaced === undefined ? null : warning(IGNORED(plan.ignoredReplaced))}
          {plan.laterUnchecked === undefined ? null : warning(UNCHECKED)}
          {discards === undefined ? null : warning(DISCARDS)}
        </DialogDescription>
        {discards === undefined ? null : (
          <>
            <ul tabIndex={0} aria-label={DISCARDS} className="max-h-[240px] overflow-y-auto rounded-sm border border-divider bg-canvas px-2 py-1.5 font-mono leading-[calc(18px+var(--grow))] select-text">
              {discards.paths.map((path, index) => (
                <li key={index} className="break-all">
                  {visiblePath(path)}
                </li>
              ))}
            </ul>
            {discards.count > discards.paths.length ? <p>{MORE(discards.count - discards.paths.length)}</p> : null}
          </>
        )}
        <div className="flex justify-end gap-2">
          <Button ref={cancel} variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button className="bg-removed text-surface hover:bg-removed/80" onClick={onConfirm}>
            {action === "abort" ? kind.button : action === "continue" ? SYNC_NAMES.continue : skip.button}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
