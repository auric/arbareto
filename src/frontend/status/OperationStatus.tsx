// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { CancelCircleIcon, PlusSignCircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from "react";
import type { SYNC_ACTIONS } from "../../contracts/channel";
import type { WorkspaceSnapshot } from "../../contracts/envelope";
import type { SubmoduleRowResult } from "../../contracts/submodules";
import { WarningIcon } from "../app/NoticeBand";
import { BackgroundDetails, backgroundLine, BackgroundStatusLine, type BackgroundLine } from "./BackgroundFetchStatus";
import { CopyButton } from "../app/RepositoryStates";
import { puttyKeyText } from "../settings/ConnectTerminal";
import { TextTooltip } from "../components/text-tooltip";
import { folderName } from "../app/RepositorySwitcher";
import type { BridgeResponse, createBridge, ProgressEvent } from "../bridge";
import { refusalText } from "../commit/texts";
import { Button } from "../components/ui/button";
import { EXPIRED } from "../history/commit-texts";
import { branchName } from "../history/HistoryView";
import { conflictRefusal } from "../sync/conflict-texts";
import { inTheWayText, staleText, stoppedConflicts } from "../integrate/texts";
import { isEditable, type Panel } from "../keyboard/shortcuts";
import { cn, isObject } from "../lib/utils";
import { endText } from "../rebase/texts";
import { TAG_PUSH, TAG_REMOTE_DELETE } from "../tags/texts";

type SyncAction = (typeof SYNC_ACTIONS)[number];

// plan.md "Status area", "Status and fallback texts", "Required visible states" (Succeeded, Busy, Cancel requested, Canceled, Completed with effects, State unknown), "Keyboard and focus" (Status area row), and the Commit outcome row of "Task flow and command placement".

export type StatusOperation = {
  /** A new value starts a new operation: the area and its content clear. */
  requestId: string;
  kind: "commit" | "applyHunk" | "applyFile" | "updateSubmodules" | "sync" | "applyFiles" | "runWorkbench";
  /** Feature 004: the name, the running text, and the area heading of an `applyFiles` or `runWorkbench` operation (plan.md D15). */
  texts?: [name: string, running: string, heading: string];
  /** Feature 005 plan.md D15: the outcome line of a `runWorkbench` that states its own result, and the detail lines of the area. */
  outcome?: string;
  lines?: readonly string[];
  /** Feature 008 plan.md D12: the running line, such as "Checking 1 file…". */
  running?: string;
  /** Feature 008 plan.md D12: the outcome opens the area. */
  opens?: boolean;
  /** Feature 003 FR-052: `resolve` is Mark resolved. */
  direction?: "stage" | "unstage" | "resolve";
  /** The file of an `applyFile`. */
  pathBytes?: string;
  /** Feature 003: the action of a `sync` and the remotes of its review plan, in `git remote` order (contract Δ3). Feature 011: the names of a remote branch delete. */
  /** Feature 017: `tag` is the short tag name of a tag push or a remote tag delete. `destination` names the remote branch of a push, from its plan. Feature 023: `rebaseBranch` is the short name of the branch that the rebase moves. */
  sync?: { action: SyncAction; remotes: readonly string[]; names?: SyncNames; tag?: string; destination?: string; rebaseBranch?: string };
  /** What the Git settings lack, read after a failed commit (`identityText`). */
  identity?: string;
  /** The latest progress event, or null before the first one. */
  progress: ProgressEvent | null;
  /** The terminal response, or null while the operation runs. */
  response: BridgeResponse | null;
};
/** Feature 011 plan.md D13: `tracking` is the short remote-tracking name, `name` the remote branch name, `branch` the local branch of a combined delete. */
export type SyncNames = { tracking: string; remote: string; name: string; branch: string | null };
export type StatusRegionHandle = {
  /** The F6 target of the status region, or null when the region is no F6 stop. */
  entry(): HTMLElement | null;
  /** Cancel in the status bar, or null while no operation runs. */
  cancel(): HTMLElement | null;
  /** Sends the Cancel request of the status bar. The toolbar Cancel uses it, so both share one request guard. */
  requestCancel(): void;
};
export type OperationStatusProps = {
  bridge: Pick<ReturnType<typeof createBridge>, "cancel" | "getOperation">;
  /** Null after another repository opens. */
  operation: StatusOperation | null;
  /** The `worktreeRoot` of the workspace. */
  worktreeRoot: string;
  /** The HEAD that the commit used. */
  head: Head | null;
  /** The workspace holds a current trust ID (contract §9 "Lingering count"). */
  trusted: boolean;
  /** The docked panel (plan.md "Dock region"). */
  panel: Panel;
  /** The docked commit panel element. Commit sits inside it. */
  commitPanel?: RefObject<HTMLElement | null>;
  modalOpen: boolean;
  /** The Space refusal of the second live element. Null clears it. */
  refusal: string | null;
  onFocusMessageField(): void;
  onClearMessage(): void;
  onRefresh(): void;
  /** Opens the Settings page of `user.name` and `user.email`. */
  onOpenGitSettings?(): void;
  /** The opener of the submodule review, or the nearest surviving logical control. A declined Run confirmation returns focus there. */
  declinedFocus?: () => HTMLElement | null;
  /** The plan.md "Status area" maximum in DIPs (`statusAreaHeight`). */
  areaMaxHeight?: number;
  /** A workbench status text in its own live element before the operation text: "No repository open", "Refreshing…", "State unknown", a WSL start, or a notice. An outcome never hides it. */
  notice?: ReactNode;
  /** Feature 027 data-model §4: the latest `backgroundFetch` event of the open repository, or null. Without it, the bar has no background area. */
  background?: unknown;
  /** Feature 027 plan.md "Texts": the format of `{time}`. */
  backgroundTime?: Intl.DateTimeFormat;
  /** The end of the status bar, outside every live region: the Git segment. */
  children?: ReactNode;
  ref?: Ref<StatusRegionHandle>;
};

/** Sends one mutation and reports its start, each progress event, and its terminal response as one `StatusOperation`. */
export async function trackOperation(
  kind: StatusOperation["kind"],
  direction: StatusOperation["direction"],
  send: (onProgress: (event: ProgressEvent) => void) => Promise<BridgeResponse>,
  report?: (op: StatusOperation) => void,
): Promise<BridgeResponse> {
  let op: StatusOperation = { requestId: crypto.randomUUID(), kind, direction, progress: null, response: null };
  report?.(op);
  const response = await send((event) => {
    op = { ...op, progress: event };
    report?.(op);
  });
  report?.({ ...op, response });
  return response;
}

type Outcome = {
  commitOid?: string;
  outputTail?: string;
  remedy?: { text?: string; command?: string | null };
  foreign?: string[];
  lingeringDescendants?: number;
  failure?: string;
  path?: string;
  reason?: string;
  effects?: Record<EffectField, boolean>;
  /** Feature 003 data-model §4: each fetched remote with its state. */
  remotes?: { name: string; state: string; outputTail: string }[];
  /** Feature 003 data-model §5 `status`, `lease`, and `reasonText`. */
  push?: { status: string; lease: boolean; reasonText: string | null };
  /** Feature 011 data-model §4. */
  remoteGone?: boolean;
  localNotDeleted?: boolean;
  /** Feature 003 data-model §6 and §7: the integration state and the mode source of a pull or integrate result. */
  integration?: string;
  /** The stop facts of data-model §7 `stopped`. */
  stopped?: { operation: unknown; unmerged: unknown };
  modeSource?: string | null;
};
type StallRemedy = { text: string; command?: string };
type Head = WorkspaceSnapshot["head"];
/** A status text: `lead`, then `code` in the code font, then `tail`. */
type Line = { lead: string; code?: string; tail: string };

// plan.md "Status and fallback texts" (mutation name), "Required visible states" (Busy running text), and "Status area" (heading).
const TEXTS: Record<string, [name: string, running: string, heading: string]> = {
  commit: ["Commit", "Committing", "Commit details"],
  "applyHunk:stage": ["Hunk staging", "Staging hunk", "Stage hunk details"],
  "applyHunk:unstage": ["Hunk unstaging", "Unstaging hunk", "Unstage hunk details"],
  "applyFile:stage": ["File staging", "Staging file", "Stage file details"],
  "applyFile:unstage": ["File unstaging", "Unstaging file", "Unstage file details"],
  "applyFile:resolve": ["Mark resolved", "Marking resolved", "Mark resolved details"],
  updateSubmodules: ["Update submodules", "Updating submodules", "Update submodules details"],
};
// Feature 003 plan.md D12: a `sync` takes the name of its action. A pull step that integrates is also "Pull".
export const SYNC_NAMES: Record<SyncAction, string> = {
  "fetch": "Fetch",
  "fetch-all": "Fetch all remotes",
  pull: "Pull",
  integrate: "Pull",
  push: "Push",
  "force-push": "Force push with lease",
  abort: "Abort",
  continue: "Continue",
  skip: "Skip",
  // Feature 011 plan.md D13 X18.
  "delete-remote-branch": "Delete remote branch",
  // Feature 022 plan.md "Visible texts".
  "prune-check": "Prune",
  // Feature 017 plan.md D12 G1 and G3.
  "push-tag": "Push tag",
  "delete-remote-tag": "Delete tag on remote",
};
function textsOf(op: StatusOperation): [name: string, running: string, heading: string] {
  if (op.texts !== undefined) return op.texts;
  if (op.kind === "sync") {
    const name = SYNC_NAMES[op.sync?.action ?? "fetch"];
    return [name, name, `${name} details`];
  }
  return TEXTS[op.kind === "applyHunk" || op.kind === "applyFile" ? `${op.kind}:${op.direction ?? "stage"}` : op.kind]!;
}
// Feature 003 data-model §4 remote states.
const REMOTE_STATES: Record<string, string> = { succeeded: "Fetched", failed: "Failed", canceled: "Canceled", deadline: "Stopped by a time limit", "not-started": "Not started" };
// Feature 003 contract Δ8.
const PUSH_CANCELED = "The remote can hold this push. Fetch to see the remote state.";
// Feature 003 spec FR-015.
const REMOTE_REJECTED = "Rejected by the remote";
// Feature 003 plan.md D5 "Helper refusal". A refused review has no plan, so the text names no ref.
const HELPER_FORCE_PUSH = "This branch pushes through a remote helper. Git cannot show that a remote helper keeps the lease, so Arbareto does not force push this branch.";
const FORCE_PUSH_REFUSALS = new Map([
  ["remote-helper", HELPER_FORCE_PUSH],
  ["no-lease", "Git has no record of the remote branch, so it cannot check a lease. Arbareto changed nothing."],
  ["no-upstream", "The branch has no upstream, so Arbareto cannot check a lease. Push once with Set upstream, then try again. Arbareto changed nothing."],
  ["push-remote-differs", "The branch pushes to another remote than its upstream, so Arbareto cannot check a lease. Arbareto changed nothing."],
  ["no-push-destination", "Arbareto cannot read one push destination of the branch from Git, so it cannot check a lease. Arbareto changed nothing."],
]);
// Feature 010 plan.md D11 "Band" (`sequence`). Feature 023 spec FR-044, plan.md "Texts": the Continue reasons. The conflict row and the status bar share them.
export const REFUSAL_TEXT = new Map([
  ["sequence", "A cherry-pick or revert sequence is in progress. Finish it in a terminal."],
  ["unstaged-changes", "Stage or revert the changes first."],
  ["rebase-plan-missing", "Arbareto lost the prepared messages of this rebase. Abort it, or continue in a terminal."],
]);
// Data-model `effects`: the field order of the sentences.
const EFFECT_FIELDS = ["head", "index", "workingFiles", "operationState"] as const;
type EffectField = (typeof EFFECT_FIELDS)[number];
// plan.md "Required visible states", Completed with effects.
const EFFECT_SENTENCES: Record<string, Record<EffectField, string>> = {
  "completed-with-effects": {
    head: "HEAD differs from the planned result.",
    index: "The index differs from the planned result.",
    workingFiles: "Working files changed.",
    operationState: "The Git operation state differs from the planned result.",
  },
  "failed-with-effects": { head: "HEAD changed.", index: "The index changed.", workingFiles: "Working files changed.", operationState: "The Git operation state changed." },
};
export const STALL_SENTENCE = "Git may be waiting for input.";
// Contract §6 "Activity and stall notice".
export const STALL_NOTICE = "Git may be waiting for a prompt that Arbareto cannot show, or for a sign-in window. To answer a hidden prompt, select Cancel and run this command in a terminal.";
// plan.md "Required visible states", Updating submodules.
const INACTIVITY = "Git sent no output and transferred no data for 5 minutes, so Arbareto stopped it.";
const FAILED_READ = "Arbareto could not read this submodule. Use Refresh, then try again.";
// Data-model §7 and plan.md "Status area": these commit states open the area.
const OPENING_COMMIT_STATES = ["failed", "failed-with-effects", "completed-with-effects"];

const isText = (value: unknown): value is string => typeof value === "string";
/** plan.md "History graph design": a short ID is the first 12 hex digits. */
export const shortId = (oid: string | null) => (oid ?? "").slice(0, 12);

function submoduleRowsOf(response: BridgeResponse | null): SubmoduleRowResult[] {
  const rows = isObject(response?.result) ? response.result.rows : undefined;
  return Array.isArray(rows) ? (rows.filter((row) => isObject(row) && isText(row.path) && isText(row.state)) as SubmoduleRowResult[]) : [];
}

// plan.md "Required visible states", Updating submodules: the state text and icon of each row.
function rowState(row: SubmoduleRowResult): [text: string, icon: "added" | "warning" | "removed" | null] {
  switch (row.state) {
    case "cloned":
      return ["Cloned", "added"];
    case "moved":
      return [`Moved from ${shortId(row.oldCommit)} to ${shortId(row.newCommit)}`, "added"];
    case "unchanged":
      return ["No change", null];
    case "failed":
      return ["Failed", "removed"];
    case "clone-interrupted":
      return ["Clone interrupted", "warning"];
    case "changed-elsewhere":
      return [row.newCommit === null ? "Changed elsewhere" : `Changed elsewhere to ${shortId(row.newCommit)}`, "warning"];
    case "refused":
      return ["Refused", "warning"];
  }
}

// plan.md "Required visible states", Updating submodules: the flag sentences.
function rowSentences(row: SubmoduleRowResult): string[] {
  const sentences: string[] = [];
  const settled = row.state === "unchanged" || row.state === "failed";
  if (row.fetched) sentences.push("Git fetched in this submodule.");
  if (row.found) sentences.push("Found during the update.");
  if (settled && row.connected) sentences.push("Git connected the submodule folder.");
  if (settled && row.registered) sentences.push("Git changed the settings of this submodule.");
  if (row.failedRead !== undefined) sentences.push(FAILED_READ);
  return sentences;
}

const ROW_ICONS = {
  added: <HugeiconsIcon icon={PlusSignCircleIcon} size="1em" strokeWidth={2} aria-hidden="true" className="shrink-0 text-added" />,
  warning: <WarningIcon />,
  removed: <HugeiconsIcon icon={CancelCircleIcon} size="1em" strokeWidth={2} aria-hidden="true" className="shrink-0 text-removed" />,
};

function SubmoduleRow({ row }: { row: SubmoduleRowResult }) {
  const [state, icon] = rowState(row);
  const command = row.remedy?.command;
  return (
    <li className="py-1">
      <p className="flex items-center gap-1 break-all">
        {icon === null ? null : (
          <span data-icon={icon} className="inline-flex">
            {ROW_ICONS[icon]}
          </span>
        )}
        <span>{`${row.path}: ${state}`}</span>
      </p>
      {row.text === undefined ? null : <p>{row.text}</p>}
      {row.folderPath === undefined ? null : <code className="block break-all">{row.folderPath}</code>}
      {rowSentences(row).map((sentence) => (
        <p key={sentence}>{sentence}</p>
      ))}
      {row.outputTail === undefined ? null : <pre className="font-mono whitespace-pre-wrap select-text">{row.outputTail}</pre>}
      {row.remedy?.text === undefined ? null : <p>{row.remedy.text}</p>}
      {isText(command) ? <code className="block break-all">{command}</code> : null}
      {isText(command) || row.folderPath !== undefined ? (
        <div className="flex flex-wrap gap-2 py-1">
          {isText(command) ? <CopyButton text={command}>Copy command</CopyButton> : null}
          {row.folderPath === undefined ? null : <CopyButton text={row.folderPath}>Copy path</CopyButton>}
        </div>
      ) : null}
    </li>
  );
}

function outcomeOf(response: BridgeResponse | null | undefined): Outcome {
  const r = response?.result;
  if (!isObject(r)) return {};
  const integration = isObject(r.integration) ? r.integration : undefined;
  const remedy = isObject(r.remedy) ? { text: isText(r.remedy.text) ? r.remedy.text : undefined, command: isText(r.remedy.command) ? r.remedy.command : null } : undefined;
  const e = r.effects;
  const { "fetch": fetched } = r;
  const remotes = isObject(fetched) && Array.isArray(fetched.remotes) ? fetched.remotes.filter((x): x is Record<string, unknown> => isObject(x) && isText(x.name) && isText(x.state)) : undefined;
  const push = isObject(r.push) && isText(r.push.status) ? r.push : undefined;
  return {
    remotes: remotes?.map((x) => ({ name: x.name as string, state: x.state as string, outputTail: isText(x.outputTail) ? x.outputTail : "" })),
    push: push === undefined ? undefined : { status: push.status as string, lease: push.lease === true, reasonText: isText(push.reasonText) && push.reasonText !== "" ? push.reasonText : null },
    reason: isText(r.reason) ? r.reason : undefined,
    integration: isText(integration?.state) ? integration.state : undefined,
    stopped: integration?.state === "stopped" ? { operation: integration.operation, unmerged: integration.unmerged } : undefined,
    modeSource: isText(r.modeSource) || r.modeSource === null ? r.modeSource : undefined,
    effects: isObject(e) && EFFECT_FIELDS.every((f) => typeof e[f] === "boolean") ? (e as Record<EffectField, boolean>) : undefined,
    commitOid: isText(r.commitOid) ? r.commitOid : undefined,
    outputTail: isText(r.outputTail) ? r.outputTail : [push?.outputTail, integration?.outputTail].filter(isText).find((tail) => tail !== ""),
    remedy,
    foreign: Array.isArray(r.foreign) ? r.foreign.filter(isText) : undefined,
    lingeringDescendants: typeof r.lingeringDescendants === "number" ? r.lingeringDescendants : undefined,
    failure: isText(r.failure) ? r.failure : undefined,
    path: isText(r.path) ? r.path : undefined,
    remoteGone: r.remoteGone === true,
    localNotDeleted: r.localNotDeleted === true,
  };
}

/** plan.md "Required visible states", Succeeded, and "Long text" (singular count). */
export function lingeringSentence(count: number, trusted: boolean): string {
  const runs = count === 1 ? "1 process that Git or a hook started still runs." : `${count} processes that Git or a hook started still run.`;
  return `${runs} Closing Arbareto ends them.${trusted ? " Stop trusting this repository also ends them." : ""}`;
}

/** plan.md Commit outcome row: where focus goes at a commit outcome. `from` is the focus when the outcome arrives. */
export function outcomeFocus(panel: Panel, modalOpen: boolean, from: "cancel" | "panel" | "other"): "message-field" | "area-heading" | "stay" {
  if (modalOpen) return "stay";
  if (panel === "commit") return from === "other" ? "stay" : "message-field";
  return from === "cancel" ? "area-heading" : "stay";
}

const plain = (line: Line) => line.lead + (line.code ?? "") + line.tail;
const lineNode = (line: Line) => (
  <>
    {line.lead}
    {line.code === undefined ? null : <code>{line.code}</code>}
    {line.tail}
  </>
);

// plan.md "Required visible states", Updating submodules: the step text of each contract §12 progress phase.
const SUBMODULE_STEPS: Record<string, string> = { "fetch": "Fetching submodule", update: "Updating submodule" };

// `requested`: the status bar holds a Cancel press for this operation (plan.md "Status area", Early Cancel).
// The press cue covers `accepted` and `running`, and `reconciling` only for a press made in that state (T419).
function operationText(op: StatusOperation, worktreeRoot: string, head: Head | null, trusted: boolean, requested: boolean): Line {
  const [name, verb] = textsOf(op);
  const response = op.response;
  if (response === null) {
    const progress = op.progress;
    const cue = requested && (progress === null || progress.state === "accepted" || progress.state === "running" || progress.state === "reconciling");
    if (cue || progress?.state === "cancel-requested") return { lead: "Cancel requested", tail: "" };
    if (op.running !== undefined) return { lead: op.running, tail: "" };
    const step = op.kind === "updateSubmodules" && progress?.phase !== undefined ? SUBMODULE_STEPS[progress.phase] : undefined;
    const { rowIndex, rowCount } = progress?.counters ?? {};
    if (step !== undefined && progress?.path !== undefined && rowIndex !== undefined && rowCount !== undefined) return { lead: `${step} ${progress.path} (${rowIndex} of ${rowCount})…`, tail: "" };
    // Feature 004 contract Δ2 `stage-files` and feature 005 Δ2 `delete-files` count the files.
    const { fileIndex, fileCount } = progress?.phase === "stage-files" || progress?.phase === "delete-files" ? progress.counters : {};
    if (fileIndex !== undefined && fileCount !== undefined) return { lead: `${verb} (${fileIndex} of ${fileCount})…`, tail: "" };
    const syncStep = op.kind === "sync" ? syncStepText(op) : null;
    if (syncStep !== null) return { lead: syncStep, tail: "" };
    return { lead: `${verb} in ${folderName(worktreeRoot)}…`, tail: "" };
  }
  if (op.outcome !== undefined) return { lead: op.outcome, tail: "" };
  const outcome = outcomeOf(response);
  // Two stale responses do not fit the text: a pull that already fetched, and a submodule host that needs a confirmation (004 contract Δ12).
  const stale = outcome.remotes === undefined && outcome.reason !== "hosts" ? staleText(response) : null;
  if (stale !== null) return { lead: stale, tail: "" };
  const tag = op.sync?.tag;
  const sync = op.kind !== "sync" ? null : tag !== undefined && op.sync!.remotes[0] !== undefined ? tagOutcome(op.sync!.action, response, outcome, tag, op.sync!.remotes[0]) : syncOutcome(name, response, outcome, head, op.sync);
  if (sync !== null) return sync;
  const totals = op.kind === "updateSubmodules" ? submoduleTotals(response, outcome) : null;
  if (totals !== null) return { lead: totals, tail: "" };
  // plan.md "Status and fallback texts": the contract §9 code, or the result state without a code.
  const coded = (lead: string): Line => ({ lead, code: response.code ?? response.state, tail: outcome.reason === undefined ? "" : ` ${outcome.reason}` });
  const short = outcome.commitOid === undefined ? undefined : shortId(outcome.commitOid);
  let line: Line = { lead: "", tail: "" };
  if (response.state === "unknown") line.lead = "State unknown";
  else if (response.state === "canceled") line.lead = `${name} canceled`;
  else if (response.state === "failed") line = coded(`${name} did not complete: `);
  else if (response.state === "rejected") line = coded(`${name} did not start: `);
  else if (response.state === "failed-with-effects") line = coded(`${name} did not complete and left effects: `);
  else if (response.state === "completed-with-effects") line.lead = op.kind === "commit" && short !== undefined ? `Committed ${short} with effects` : `${name} completed with effects`;
  else if (response.state === "succeeded") {
    if (op.kind === "commit" && short !== undefined && head !== null) line.lead = head.state === "detached" ? `Committed ${short} on detached HEAD` : `Committed ${short} to ${branchName(head.target)}`;
    else if (op.kind === "applyHunk") line.lead = op.direction === "unstage" ? "Hunk unstaged" : "Hunk staged";
    else if (op.kind === "applyFile") line.lead = op.direction === "unstage" ? "File unstaged" : op.direction === "resolve" ? "File marked resolved" : "File staged";
    else if (op.kind === "updateSubmodules") line.lead = "Submodules updated";
    else if (op.kind === "sync" || op.kind === "runWorkbench") line.lead = `${name} completed`;
    else if (op.kind === "applyFiles") line.lead = op.direction === "unstage" ? "Files unstaged" : "Files staged";
  }
  const refused = op.kind === "commit" && response.state === "rejected" ? refusalText(name, response) : null;
  if (refused !== null) return { lead: refused, tail: "" };
  const count = outcome.lingeringDescendants ?? 0;
  if (count === 0) return line;
  // plan.md "Required visible states", Succeeded: "<outcome>. <lingering sentence>".
  return plain(line) === "" ? { lead: lingeringSentence(count, trusted), tail: "" } : { ...line, tail: `${line.tail}. ${lingeringSentence(count, trusted)}` };
}

/** Feature 004 spec FR-082: the totals of a run that reconciled its rows. A deadline keeps its coded line. */
function submoduleTotals(response: BridgeResponse, outcome: Outcome): string | null {
  const rows = submoduleRowsOf(response);
  if (rows.length === 0 || outcome.reason !== undefined || !["succeeded", "completed-with-effects", "failed-with-effects"].includes(response.state)) return null;
  const updated = rows.filter((row) => row.state === "cloned" || row.state === "moved").length;
  const failed = rows.filter((row) => row.state === "failed").length;
  return `Update submodules finished. ${updated} updated, ${failed} failed.`;
}

/** Feature 003 spec FR-002: the step text of a running `sync`. The remote name comes from the review plan, because progress events carry none (contract Δ2). */
function syncStepText(op: StatusOperation): string | null {
  const { action, remotes } = op.sync ?? { action: "fetch", remotes: [] };
  const phase = op.progress?.phase;
  if (phase === "sync-merge") return "Merging…";
  if (phase === "sync-rebase") return "Rebasing…";
  // Contract Δ3: fetch-all runs the remotes of the plan in order. `remoteIndex` counts from 1.
  const index = op.progress?.counters.remoteIndex;
  const remote = action === "fetch-all" && index !== undefined ? remotes[index - 1] : remotes[0];
  if (remote === undefined) return null;
  if (action === "fetch" || action === "fetch-all") return `Fetching from ${remote}…`;
  if (action === "pull") return `Pulling from ${remote}…`;
  if (action === "push" || action === "force-push") return `Pushing to ${remote}…`;
  const names = op.sync?.names;
  if (action === "delete-remote-branch" && names !== undefined) return phase === "sync-delete-local" && names.branch !== null ? `Deleting ${names.branch}…` : `Deleting the remote branch on ${names.remote}…`;
  const tag = op.sync?.tag;
  if (action === "push-tag" && tag !== undefined) return TAG_PUSH.running(tag, remote);
  if (action === "delete-remote-tag" && tag !== undefined) return TAG_REMOTE_DELETE.running(tag, remote);
  return null;
}

/** Feature 011 plan.md D6 and D7: the outcome texts X20 to X26 and E2 to E4. Null keeps the 003 line. */
function deleteOutcome(name: string, response: BridgeResponse, outcome: Outcome, names: SyncNames): Line | null {
  const { tracking, remote, branch } = names;
  const stays = branch === null ? "" : ` ${branch} stays.`;
  const push = outcome.push;
  // A full delete shows only for a success outcome. `localNotDeleted` has its own texts. Other effects take the generic line.
  const stated = outcome.localNotDeleted || response.state === "succeeded" || response.state === "completed-with-effects";
  if ((outcome.remoteGone || push?.status === "deleted") && !stated) return null;
  if (outcome.remoteGone) {
    const gone = `${remote} lists no branch ${names.name}. Arbareto deleted the remote-tracking branch ${tracking}.`;
    return { lead: branch === null ? gone : `${gone}${outcome.localNotDeleted ? stays : ` Deleted the local branch ${branch}.`}`, tail: "" };
  }
  if (push?.status === "deleted") return { lead: outcome.localNotDeleted || branch === null ? `Deleted the remote branch ${tracking}.${outcome.localNotDeleted ? stays : ""}` : `Deleted ${branch} and the remote branch ${tracking}.`, tail: "" };
  if (response.state === "unknown") return null;
  if (response.state === "canceled") return { lead: `${name} canceled. ${PUSH_CANCELED}${stays}`, tail: "" };
  // Git v2.55.0 sets REJECT_STALE first (remote.c:1700), then send-pack.c:642-643 sets REJECT_NODELETE over it. So X22 states no cause. `reasonText` is display only.
  if (response.code === "PUSH_REJECTED" && push?.status === "rejected" && outcome.reason === "stale-lease") return { lead: `Git deleted nothing${push.reasonText === null ? "" : `: ${push.reasonText}`}. ${tracking} changed on ${remote} since the last fetch. Fetch ${remote}, then try again.${stays}`, tail: "" };
  // User decision 2026-11-11: a `[rejected]` delete without a stale fact takes the push text. E2 stays for the remote refusals.
  if (response.code === "PUSH_REJECTED" && push?.status === "rejected") {
    const line = pushRejected(name, outcome, push);
    return { ...line, tail: `${line.tail}${stays === "" ? "" : `.${stays}`}` };
  }
  if (response.code === "PUSH_REJECTED" && push !== undefined) return { lead: REMOTE_REJECTED, tail: `${push.reasonText === null ? "" : `: ${push.reasonText}`}.${stays}` };
  if (branch === null || response.state === "succeeded") return null;
  return { lead: `${name} ${response.state === "rejected" ? "did not start" : "did not complete"}: `, code: response.code ?? response.state, tail: `${outcome.reason === undefined ? "" : ` ${outcome.reason}`}.${stays}` };
}

// Feature 017 contract Δ5: the `PUSH_REJECTED` reasons of a `!` porcelain flag. The service copies the flag status into `reason`.
const FLAG_REFUSALS: readonly string[] = ["rejected", "remote-rejected", "remote-failure"];
/** Feature 017 plan.md D3 and D4: G14 to G17 and G24 to G27. The output tail shows in the area. Null keeps the 001 line. */
function tagOutcome(action: SyncAction, response: BridgeResponse, outcome: Outcome, tag: string, remote: string): Line | null {
  const line = (lead: string): Line => ({ lead, tail: "" });
  if (response.state === "canceled") return line(TAG_PUSH.stopped);
  // Feature 017 G57: the service does not hold the review token, for example after a service restart.
  if (response.code === "UNKNOWN_TARGET") return line(EXPIRED(SYNC_NAMES[action]));
  const status = outcome.push?.status;
  const refused = response.code === "PUSH_REJECTED" ? outcome.reason : undefined;
  if (action === "push-tag") {
    if (response.state === "succeeded" && status === "created") return line(TAG_PUSH.pushed(tag, remote));
    if (response.state === "succeeded" && status === "up-to-date") return line(TAG_PUSH.present(remote));
    return refused !== undefined && FLAG_REFUSALS.includes(refused) ? line(TAG_PUSH.refused(remote)) : null;
  }
  if (response.state === "succeeded" && status === "deleted") return line(TAG_REMOTE_DELETE.deleted(tag, remote));
  if (refused === "remote-tag-absent") return line(TAG_REMOTE_DELETE.absent(tag, remote));
  if (refused === "remote-tag-differs") return line(TAG_REMOTE_DELETE.differs);
  return refused !== undefined && FLAG_REFUSALS.includes(refused) ? line(TAG_REMOTE_DELETE.refused(remote)) : null;
}

// Feature 003 data-model §6 `modeSource`: the value that selected the pull mode. `branch` names the branch of HEAD.
const MODE_SOURCE: Record<string, (head: Head | null) => string | null> = {
  payload: () => "The choice for this pull",
  branch: (head) => (head?.state === "branch" ? `branch.${branchName(head.target)}.rebase` : null),
  pull: () => "pull.rebase",
  "pull-ff": () => "pull.ff",
};
export const MODE_REQUIRED_TEXT = "Pull fetched. Choose Rebase or Merge for this pull.";
export const REVIEW_REQUIRED_TEXT = "Pull fetched. The current branch did not change.";

const PULL_REFUSED = "Git refused the pull. Its message is below.";
const FAILED_STATES: readonly string[] = ["failed", "failed-with-effects"];
const isPull = (sync: StatusOperation["sync"]) => sync?.action === "pull" || sync?.action === "integrate";

/** A failed "fetch", pull, or push whose failed step gave Git output. The output of an earlier step that succeeded does not count. */
function failedWithOutput(sync: StatusOperation["sync"], response: BridgeResponse, outcome: Outcome): boolean {
  if (sync === undefined || !FAILED_STATES.includes(response.state)) return false;
  if (!isPull(sync) && sync.action !== "fetch" && sync.action !== "push" && sync.action !== "force-push") return false;
  return outcome.outputTail !== undefined || outcome.remotes?.some((r) => (r.state === "failed" || r.state === "deadline") && r.outputTail !== "") === true;
}

/** The sentence of the `user.*` keys that a `readCommitIdentity` result names in `keys`. Null: no such key, or the read gives no answer. Another key, such as a variable, is no matter of the Git settings. A key in `unusable` has a value. */
export function identityText(response: BridgeResponse): string | null {
  const roles = response.state === "succeeded" && isObject(response.result) ? [response.result.author, response.result.committer] : [];
  const absent = (key: string) => roles.some((r) => isObject(r) && Array.isArray(r.keys) && r.keys.includes(key) && !(Array.isArray(r.unusable) && r.unusable.includes(key)));
  const lacks = [...(absent("user.name") ? ["no user name"] : []), ...(absent("user.email") ? ["no user email"] : [])];
  return lacks.length === 0 ? null : `Git settings have ${lacks.join(" and ")}. Set ${lacks.length === 1 ? "it" : "them"} in Git settings.`;
}

/** Feature 003: the outcome lines that differ from the 001 texts. */
function syncOutcome(name: string, response: BridgeResponse, outcome: Outcome, head: Head | null, sync: StatusOperation["sync"]): Line | null {
  const names = sync?.names;
  const key = puttyKeyText(response);
  if (key !== null) return { lead: key.lead, code: key.path, tail: key.tail };
  if (names !== undefined) return deleteOutcome(name, response, outcome, names);
  // Feature 023 plan.md D8: Continue and Skip of an own rebase give an outcome of the rebase.
  const rebased = endText(response.result, sync?.rebaseBranch);
  if (rebased !== null) return { lead: rebased, tail: "" };
  // Data-model §8: `mode-required` is a `succeeded` pull that integrated nothing.
  if (response.state === "succeeded" && outcome.integration === "mode-required") return { lead: MODE_REQUIRED_TEXT, tail: "" };
  // A pull whose first step also moved another ref ends as `completed-with-effects`.
  if (outcome.integration === "review-required") return { lead: REVIEW_REQUIRED_TEXT, tail: "" };
  const source = response.state === "succeeded" && typeof outcome.modeSource === "string" ? MODE_SOURCE[outcome.modeSource]?.(head) : null;
  if (source) return { lead: `${name} completed. ${source} selected the mode.`, tail: "" };
  const forceRefusal = name === SYNC_NAMES["force-push"] && outcome.reason !== undefined ? FORCE_PUSH_REFUSALS.get(outcome.reason) : undefined;
  const refusal = response.code === "SYNC_UNAVAILABLE" && outcome.reason !== undefined ? (forceRefusal ?? REFUSAL_TEXT.get(outcome.reason)) : undefined;
  if (refusal !== undefined) return { lead: refusal, tail: "" };
  const refused = inTheWayText(response, isPull(sync) ? "switch" : "step") ?? (sync?.action === "abort" || sync?.action === "continue" || sync?.action === "skip" ? conflictRefusal(name, response) : null);
  if (refused !== null) return { lead: refused, tail: "" };
  if (response.state === "canceled" && (name === SYNC_NAMES.push || name === SYNC_NAMES["force-push"])) return { lead: `${name} canceled. ${PUSH_CANCELED}`, tail: "" };
  const failed = FAILED_STATES.includes(response.state);
  if (failed && isPull(sync) && outcome.integration === "refused" && outcome.outputTail !== undefined) return { lead: PULL_REFUSED, tail: "" };
  // An Abort that Git did not finish leaves the same facts, and it is no stop on conflicts.
  const conflicts = response.state === "failed-with-effects" && sync?.action !== "abort" ? stoppedConflicts(outcome.stopped?.operation, outcome.stopped?.unmerged) : null;
  if (conflicts !== null) return { lead: conflicts, tail: "" };
  const push = outcome.push;
  if (response.state === "succeeded" && sync?.destination !== undefined) {
    if (push?.status === "pushed" || push?.status === "created") return { lead: `Pushed to ${sync.destination}.`, tail: "" };
    if (push?.status === "up-to-date") return { lead: `${sync.destination} already has every commit.`, tail: "" };
  }
  if (response.code === "PUSH_REJECTED" && push?.status === "remote-rejected") return { lead: REMOTE_REJECTED, tail: push.reasonText === null ? "" : `: ${push.reasonText}` };
  if (response.code === "PUSH_REJECTED" && push !== undefined) return pushRejected(name, outcome, push);
  return null;
}

// Feature 003 plan.md D5 (T092): "<action name> did not complete: PUSH_REJECTED rejected: <reasonText>".
function pushRejected(name: string, outcome: Outcome, push: NonNullable<Outcome["push"]>): Line {
  // Contract Δ9: a lease rejection with reason `rejected` shows Git's `reasonText`, because no fact names its cause.
  const unproven = push.status === "rejected" && push.lease && outcome.reason === "rejected" && push.reasonText !== null ? `: ${push.reasonText}` : "";
  return { lead: `${name} did not complete: `, code: "PUSH_REJECTED", tail: ` ${outcome.reason ?? push.status}${unproven}` };
}

export function readStallRemedy(response: BridgeResponse): StallRemedy | null {
  const value = isObject(response.result) ? response.result.stallRemedy : undefined;
  if (response.state !== "succeeded" || !isObject(value) || !isText(value.text)) return null;
  return isText(value.command) ? { text: value.text, command: value.command } : { text: value.text };
}

type Area = { requestId: string; open: boolean; forStall: boolean };
type Stall = { requestId: string; remedy: StallRemedy | null; ending: boolean };
/** A Cancel press of one operation. `sent` is true after the one `cancel` request. */
type CancelGuard = { requestId: string; sent: boolean };

export function OperationStatus({ bridge, operation: op, worktreeRoot, head, trusted, panel, commitPanel, modalOpen, refusal, onFocusMessageField, onClearMessage, onRefresh, onOpenGitSettings, declinedFocus, areaMaxHeight, notice: workbenchNotice, background, backgroundTime, children, ref }: OperationStatusProps) {
  const backgroundResult = backgroundLine(background ?? null, backgroundTime);
  // Orchestrator default 2026-12-14: open Details keep the line that they opened for. A new event changes only the status line.
  const [backgroundOpen, setBackgroundOpen] = useState<BackgroundLine | null>(null);
  const backgroundId = useId();
  const backgroundButton = useRef<HTMLButtonElement>(null);
  const [area, setArea] = useState<Area | null>(null);
  const [stall, setStall] = useState<Stall | null>(null);
  const [truncated, setTruncated] = useState(false);
  const headingId = useId();
  const areaId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const footerRef = useRef<HTMLElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const stallCopyRef = useRef<HTMLSpanElement>(null);
  const regionRef = useRef<HTMLDivElement>(null);
  const lastTarget = useRef<HTMLElement | null>(null);
  const firstEntry = useRef(false);
  const focusHeading = useRef(false);
  const handled = useRef<string | null>(null);
  const seen = useRef<string | null>(null);
  const focusFrom = useRef<"cancel" | "panel" | "other">("other");
  const wasStalled = useRef(false);
  // The ref blocks a second send before the next render. The state renders the "Cancel requested" cue.
  const canceled = useRef<CancelGuard | null>(null);
  const [pressed, setPressed] = useState<CancelGuard | null>(null);
  // The request ID of a Cancel press in `reconciling`. A press in an earlier state keeps the `reconciling` text.
  const [reconcilePress, setReconcilePress] = useState<string | null>(null);

  const requestId = op?.requestId ?? null;
  const response = op?.response ?? null;
  const operationId = op?.progress?.operationId;
  const outcome = outcomeOf(response);
  const heading = op === null ? undefined : textsOf(op)[2];
  const line = op === null ? null : operationText(op, worktreeRoot, head, trusted, pressed?.requestId === requestId && (op.progress?.state !== "reconciling" || reconcilePress === requestId));
  const liveText = line === null ? "" : plain(line);
  const running = op !== null && response === null;
  const stalled = running && op.progress?.stalled === true;
  const added = stalled ? ` ${STALL_SENTENCE}` : op?.identity === undefined ? "" : `. ${op.identity}`;
  const fullText = liveText + added;
  const percent = running && (op.kind === "updateSubmodules" || op.kind === "sync") ? op.progress?.counters.percent : undefined;
  const current = area !== null && area.requestId === requestId ? area : null;
  const notice = stall !== null && stall.requestId === requestId ? stall : null;
  const suggested = op?.kind === "commit" && response?.state === "completed-with-effects" && outcome.commitOid !== undefined;
  const effects = outcome.effects;
  const sentences = response !== null && effects !== undefined && response.state in EFFECT_SENTENCES ? EFFECT_FIELDS.filter((f) => effects[f]).map((f) => EFFECT_SENTENCES[response.state]![f]) : [];
  const markerFailed = response?.code === "RECOVERY_MARKER_FAILED";
  const submodules = op?.kind === "updateSubmodules";
  const submoduleRows = submodules ? submoduleRowsOf(response) : [];
  // Contract §12 "Deadlines and Cancel": `DEADLINE` or `FAILED_WITH_EFFECTS` keeps the deadline reason.
  const inactivity = submodules && response !== null && outcome.reason === "inactivity";
  const details =
    op?.identity !== undefined ||
    notice !== null ||
    sentences.length > 0 ||
    outcome.outputTail !== undefined ||
    outcome.remedy !== undefined ||
    (outcome.foreign?.length ?? 0) > 0 ||
    (outcome.lingeringDescendants ?? 0) > 0 ||
    outcome.failure !== undefined ||
    outcome.path !== undefined ||
    submoduleRows.length > 0 ||
    (outcome.remotes?.length ?? 0) > 0 ||
    inactivity ||
    suggested ||
    (op?.lines?.length ?? 0) > 0;
  const hasArea = heading !== undefined && (details || truncated || current !== null);
  const open = hasArea && current?.open === true;

  // The outcome removes Cancel before any effect runs, so the focus on Cancel is read before that commit.
  if (response !== null && seen.current !== requestId && typeof document !== "undefined") {
    seen.current = requestId;
    const active = document.activeElement;
    focusFrom.current = cancelRef.current !== null && active === cancelRef.current ? "cancel" : commitPanel?.current?.contains(active) === true ? "panel" : "other";
  }

  function openArea(forStall: boolean) {
    if (requestId === null) return;
    firstEntry.current = true;
    setArea((a) => (a !== null && a.requestId === requestId && a.open ? a : { requestId, open: true, forStall }));
  }

  // The notice is its text in the content region and its Copy command in the actions row.
  const inNotice = (node: Node | null) => noticeRef.current?.contains(node) === true || stallCopyRef.current?.contains(node) === true;

  function hideNotice(focused: Node | null) {
    setStall(null);
    // An area that opened only for the notice collapses, unless focus is inside it.
    const inside = regionRef.current?.querySelector('[data-slot="status-area"]')?.contains(focused) === true;
    if (!inside) setArea((a) => (a !== null && a.forStall ? null : a));
  }

  // Contract §6: one `getOperation` call after each progress event that sets `stalled`.
  useEffect(() => {
    if (stalled && !wasStalled.current && requestId !== null) {
      setStall({ requestId, remedy: null, ending: false });
      if (current?.open !== true) openArea(true);
      const operationId = op!.progress!.operationId;
      void bridge.getOperation({ operationId }).then((answer) => {
        const remedy = readStallRemedy(answer);
        setStall((s) => (s !== null && s.requestId === requestId && remedy !== null ? { ...s, remedy } : s));
      });
    } else if (!stalled && wasStalled.current && notice !== null) {
      // A notice that holds focus stays until focus leaves it.
      if (inNotice(document.activeElement)) setStall({ ...notice, ending: true });
      else hideNotice(document.activeElement);
    }
    wasStalled.current = stalled;
  }, [stalled, requestId]);

  // plan.md "Status area" and the Submodule review dialog row: an editable field or an open dialog keeps focus.
  // Contract §12 "Reconciliation and outcome": `canceled` comes from a Cancel or a declined Run confirmation. This bar sends the only renderer Cancel (plan.md "Status area").
  function submoduleFocus(): "area-heading" | "stay" | "declined" {
    if (modalOpen || isEditable((document.activeElement as HTMLElement | null) ?? undefined)) return "stay";
    return response?.state === "canceled" && !(canceled.current?.requestId === requestId && canceled.current.sent) ? "declined" : "area-heading";
  }

  useLayoutEffect(() => {
    if (op === null || response === null || handled.current === requestId) return;
    handled.current = requestId;
    const commit = op.kind === "commit";
    const target = commit ? outcomeFocus(panel, modalOpen, focusFrom.current) : op.kind === "updateSubmodules" ? submoduleFocus() : "stay";
    const count = outcome.lingeringDescendants ?? 0;
    // plan.md "Status area", Opening: every commit outcome opens the area while the commit details are docked.
    const opens = (commit && (panel === "details" || OPENING_COMMIT_STATES.includes(response.state))) || count > 0 || op.kind === "updateSubmodules" || op.sync?.action === "fetch-all" || failedWithOutput(op.sync, response, outcome) || op.opens === true;
    if (heading !== undefined && opens) openArea(false);
    if (target === "message-field") onFocusMessageField();
    else if (target === "area-heading" && heading !== undefined) focusHeading.current = true;
    else if (target === "declined") declinedFocus?.()?.focus();
  }, [response]);

  useLayoutEffect(() => {
    if (!focusHeading.current || headingRef.current === null) return;
    focusHeading.current = false;
    firstEntry.current = false;
    headingRef.current.focus();
  });

  // plan.md "Long text": a truncated status text shows the toggle. A refusal hides the text from view after the outcome, so it keeps the last value.
  useLayoutEffect(() => {
    const element = textRef.current;
    if (element === null || (refusal !== null && !running)) return;
    const measure = () => setTruncated(element.scrollWidth > element.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [liveText, refusal, running]);

  useImperativeHandle(ref, () => ({
    entry() {
      if (open && firstEntry.current) {
        firstEntry.current = false;
        return headingRef.current;
      }
      const last = lastTarget.current;
      if (last !== null && last.isConnected && regionRef.current?.contains(last)) return last;
      if (open) return headingRef.current;
      return footerRef.current?.querySelector("button") ?? (liveText === "" ? null : textRef.current);
    },
    cancel: () => cancelRef.current,
    requestCancel: cancel,
  }));

  function toggle() {
    if (requestId === null) return;
    if (!open) firstEntry.current = true;
    setArea({ requestId, open: !open, forStall: false });
  }

  function collapse() {
    if (requestId !== null) setArea({ requestId, open: false, forStall: false });
  }

  function hold(guard: CancelGuard | null) {
    canceled.current = guard;
    setPressed(guard);
  }

  // plan.md "Status area", Early Cancel: only a reply view that took the cancel keeps the guard. A rejected reply has no view.
  // A held guard sends no second `cancel`, also for a press in `reconciling` (T419).
  // Data-model §7: `reconciling` takes `cancel` as `reconciling` with `endProcesses` (`transition` in src/contracts/outcome.ts).
  function send(guard: CancelGuard, id: string) {
    guard.sent = true;
    void bridge.cancel({ operationId: id }).then((reply) => {
      const view = isObject(reply.result) ? reply.result : {};
      const taken = view.state === "cancel-requested" || (view.state === "reconciling" && view.endProcesses === true);
      if (canceled.current === guard && !taken) hold(null);
    });
  }

  function cancel() {
    if (op === null || op.response !== null || op.progress?.state === "cancel-requested") return;
    if (op.progress?.state === "reconciling") setReconcilePress(op.requestId);
    if (canceled.current?.requestId === op.requestId) return;
    const guard = { requestId: op.requestId, sent: false };
    hold(guard);
    if (operationId !== undefined) send(guard, operationId);
  }

  // A held press waits for the `operationId` of the accepted event (contract §2). A request that ends first sends nothing.
  useEffect(() => {
    const guard = canceled.current;
    if (guard !== null && guard.requestId === requestId && !guard.sent && operationId !== undefined && response === null) send(guard, operationId);
  }, [requestId, operationId]);

  const copies: { key: string; label: "Copy command" | "Copy path"; text: string }[] = [];
  if (notice?.remedy?.command !== undefined) copies.push({ key: "stall", label: "Copy command", text: notice.remedy.command });
  if (isText(outcome.remedy?.command)) copies.push({ key: "remedy", label: "Copy command", text: outcome.remedy.command });
  if (outcome.path !== undefined) copies.push({ key: "path", label: "Copy path", text: outcome.path });
  for (const path of outcome.foreign ?? []) copies.push({ key: `lock:${path}`, label: "Copy path", text: path });

  return (
    <div
      ref={regionRef}
      data-slot="status-region"
      className="contents"
      onFocus={(event) => void (lastTarget.current = event.target)}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (notice?.ending && !inNotice(next)) hideNotice(next);
      }}
    >
      {open ? (
        <section
          id={areaId}
          data-slot="status-area"
          aria-labelledby={headingId}
          className="grid border-t border-divider px-2"
          style={{ gridTemplateAreas: '"heading hide" "content content" "actions actions"', gridTemplateColumns: "1fr auto", minHeight: "calc(var(--h-area-heading) + 2 * var(--h-row))", maxHeight: areaMaxHeight }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            collapse();
            toggleRef.current?.focus();
          }}
        >
          <h2 ref={headingRef} id={headingId} tabIndex={-1} className="flex items-center font-heading text-sm" style={{ gridArea: "heading", minHeight: "var(--h-area-heading)" }}>
            {heading}
          </h2>
          <div tabIndex={0} aria-labelledby={headingId} className="min-h-0 overflow-auto select-text" style={{ gridArea: "content" }}>
            {line === null || liveText === "" ? null : <p>{lineNode(line)}</p>}
            {op?.identity === undefined ? null : <p>{op.identity}</p>}
            {notice === null ? null : (
              <div ref={noticeRef} data-slot="stall-notice" className="flex gap-2">
                <WarningIcon />
                <div>
                  <p>{STALL_NOTICE}</p>
                  {notice.remedy?.command === undefined ? null : <code className="break-all">{notice.remedy.command}</code>}
                  {notice.remedy === null ? null : <p>{notice.remedy.text}</p>}
                </div>
              </div>
            )}
            {outcome.failure === undefined ? null : markerFailed ? (
              <p>
                Failure class: <code>{outcome.failure}</code>
              </p>
            ) : (
              <code className="block">{outcome.failure}</code>
            )}
            {outcome.path === undefined ? null : markerFailed ? (
              <p className="break-all">
                Recovery folder: <code>{outcome.path}</code>
              </p>
            ) : (
              <code className="block break-all">{outcome.path}</code>
            )}
            {op?.lines?.map((detail, index) => (
              <p key={index} className="break-all">
                {detail}
              </p>
            ))}
            {outcome.outputTail === undefined ? null : <pre className="font-mono whitespace-pre-wrap select-text">{outcome.outputTail}</pre>}
            {outcome.remedy?.text === undefined ? null : <p>{outcome.remedy.text}</p>}
            {isText(outcome.remedy?.command) ? <code className="block break-all">{outcome.remedy.command}</code> : null}
            {(outcome.foreign ?? []).map((path) => (
              <code key={path} className="block break-all">
                {path}
              </code>
            ))}
            {inactivity ? <p>{INACTIVITY}</p> : null}
            {outcome.remotes === undefined || outcome.remotes.length === 0 ? null : (
              <ul>
                {outcome.remotes.map((remote) => (
                  <li key={remote.name} className="py-1">
                    <p>{`${remote.name}: ${REMOTE_STATES[remote.state] ?? remote.state}`}</p>
                    {remote.outputTail === "" ? null : <pre className="font-mono whitespace-pre-wrap">{remote.outputTail}</pre>}
                  </li>
                ))}
              </ul>
            )}
            {submoduleRows.length === 0 ? null : (
              <ul>
                {submoduleRows.map((row) => (
                  <SubmoduleRow key={row.rowId} row={row} />
                ))}
              </ul>
            )}
            {sentences.length === 0 ? null : <p>{sentences.join(" ")}</p>}
            {suggested ? <p>{`Git created commit ${outcome.commitOid}. Repository state changed during execution. Review the resulting commit and staged changes.`}</p> : null}
          </div>
          <div className="flex flex-wrap gap-2 py-1" style={{ gridArea: "actions" }}>
            {copies.map((c) =>
              c.key === "stall" ? (
                <span key={c.key} ref={stallCopyRef} className="contents">
                  <CopyButton text={c.text}>{c.label}</CopyButton>
                </span>
              ) : (
                <CopyButton key={c.key} text={c.text}>
                  {c.label}
                </CopyButton>
              ),
            )}
            {op?.identity === undefined ? null : (
              <Button variant="outline" size="sm" onClick={onOpenGitSettings}>
                Open Git settings
              </Button>
            )}
            {suggested ? (
              <Button variant="outline" size="sm" onClick={onClearMessage}>
                Clear message
              </Button>
            ) : null}
          </div>
          <Button variant="ghost" size="sm" className="self-center" style={{ gridArea: "hide" }} onClick={collapse}>
            Hide details
          </Button>
        </section>
      ) : null}
      {backgroundOpen === null ? null : (
        <BackgroundDetails
          id={backgroundId}
          line={backgroundOpen}
          maxHeight={areaMaxHeight}
          onHide={() => setBackgroundOpen(null)}
          returnFocus={() => ((backgroundResult?.details.length ?? 0) > 0 ? backgroundButton.current : null) ?? footerRef.current?.querySelector<HTMLElement>('[data-slot="background-line"] [role="status"]') ?? null}
        />
      )}
      <footer ref={footerRef} className="flex items-center gap-2 border-t border-divider px-2" style={{ minHeight: "var(--h-status-bar)" }}>
        {workbenchNotice === undefined ? null : (
          <span role="status" className="min-w-0 shrink truncate">
            {workbenchNotice}
          </span>
        )}
        {/* Feature 011 plan.md D13: a cut line keeps its full text in the tooltip and in its accessible name. */}
        <TextTooltip text={fullText} disabled={!truncated}>
          <span ref={textRef} role="status" tabIndex={-1} aria-label={truncated ? fullText : undefined} className={cn("min-w-0 flex-1 truncate select-text", refusal !== null && !running && "sr-only")}>
            {/* A line with a code is one added element, so the outcome stays one live-node change. */}
            <span>{line === null ? null : line.code === undefined ? plain(line) : <span>{lineNode(line)}</span>}</span>
            {added === "" ? null : <span>{added}</span>}
          </span>
        </TextTooltip>
        {percent === undefined ? null : <span className="shrink-0 tabular-nums">{percent}%</span>}
        <span role="status" className="min-w-0 flex-1 truncate select-text">
          {refusal === null ? null : (
            <span className="inline-flex items-center gap-1">
              <WarningIcon />
              {refusal}
            </span>
          )}
        </span>
        {response?.state === "unknown" ? (
          <Button variant="outline" size="sm" onClick={onRefresh}>
            Refresh
          </Button>
        ) : null}
        {hasArea ? (
          <Button ref={toggleRef} variant="ghost" size="sm" aria-expanded={open} aria-controls={open ? areaId : undefined} onClick={toggle}>
            {open ? "Hide details" : "Show details"}
          </Button>
        ) : null}
        {running ? (
          <Button ref={cancelRef} variant="outline" size="sm" onClick={cancel}>
            Cancel
          </Button>
        ) : null}
        {/* Feature 027 plan.md D7: the background line has its own area to the right of the operation line, and no Cancel. */}
        {background === undefined ? null : <BackgroundStatusLine line={backgroundResult} open={backgroundOpen !== null} detailsId={backgroundId} buttonRef={backgroundButton} onToggle={() => setBackgroundOpen(backgroundOpen === null ? backgroundResult : null)} />}
        {children}
      </footer>
    </div>
  );
}
