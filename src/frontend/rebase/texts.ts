// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { RANGE_REFUSALS, RebaseRange, RebaseRowAction, WorkspaceSnapshot } from "../../contracts/envelope";
import { BLANK } from "../../contracts/rebase-todo";
import { blockingText } from "../app/NoticeBand";
import type { BridgeResponse } from "../bridge";
import { ENCODING_UNSUPPORTED, refusalText } from "../commit/texts";
import { NOT_STARTED, staleText, TEXTS as INTEGRATE } from "../integrate/texts";
import { isObject } from "../lib/utils";
import { shortId } from "../status/OperationStatus";
import { needsTrust } from "../trust/ask";
import type { StartPayload } from "./RebaseEditor";

// Feature 023 plan.md "Texts" "Editor" and "Results". The user approved the mockup texts on 2026-12-11.

const commits = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "commit" : "commits"}`;

export const ACTION_TEXTS: Record<RebaseRowAction, { label: string; note: string; key: string }> = {
  pick: { label: "Pick", note: "Use the commit.", key: "P" },
  reword: { label: "Reword", note: "Use the commit. Change its message.", key: "R" },
  edit: { label: "Edit", note: "Use the commit. Stop after it so that you can change it.", key: "E" },
  squash: { label: "Squash", note: "Fold the commit into the commit above. Combine the messages.", key: "S" },
  fixup: { label: "Fixup", note: "Fold the commit into the commit above. Keep the message of the commit above.", key: "F" },
  "fixup-c": { label: "Fixup, use message", note: "Fold the commit into the commit above. Use the message of this commit.", key: "C" },
  drop: { label: "Drop", note: "Remove the commit from the branch.", key: "D" },
};

/** The menu order. */
export const ACTIONS = Object.keys(ACTION_TEXTS) as RebaseRowAction[];

/** The discard body for the Autosquash switch, Rebase merges, and Reload. */
const REBUILD_BODY_DRAFT = "Git builds the list again. Your changes are lost.";

export const TEXTS = {
  title: (branch: string, base: string, title: string) => `Interactive rebase of ${branch} onto ${shortId(base)} ${title}`,
  closePanel: "Close interactive rebase panel",
  loading: "Loading the commits…",
  list: "Commits to rebase",
  move: (oid: string) => `Move ${shortId(oid)}`,
  actionMenu: (oid: string) => `Action of ${shortId(oid)}`,
  actionButton: (oid: string, action: RebaseRowAction) => `Action of ${shortId(oid)}: ${ACTION_TEXTS[action].label}`,
  rowName: (action: RebaseRowAction, oid: string, title: string, author: string) => `${ACTION_TEXTS[action].label}, ${shortId(oid)}, ${title}, ${author}`,
  keyHint: "Alt+Up and Alt+Down move a commit. P, R, E, S, F, C, and D set the action.",
  keyHintMerges: "P, R, E, and D set the action.",
  // Message pane.
  resizePane: "Resize message pane",
  messageOf: (oid: string) => `Message of ${shortId(oid)}`,
  messageGroup: "Message of the combined commit",
  messageNote: "Git removes comment lines from the message, as in its own editor.",
  messageRemade: "The commits of this message changed. Arbareto made the message again.",
  messageHint: "Set Reword or Squash to change a message.",
  messageHintMerges: "Set Reword to change a message.",
  messageSource: (oid: string, title: string) => `Git uses the message of ${shortId(oid)} ${title}.`,
  messageCut: "Arbareto cannot edit this message. It is above 64 KiB or holds a NUL character. Reword is not available, and no group with a Squash can hold this commit.",
  // The Commit view text.
  messageEncoding: ENCODING_UNSUPPORTED,
  // Options.
  autosquash: "Autosquash",
  autosquashNote: "Move fixup!, squash!, and amend! commits after their targets.",
  autosquashSource: (source: RebaseRange["autoSquash"]) => (source === null ? "rebase.autoSquash is not set, so Autosquash starts off." : `From rebase.autoSquash in ${source.scope} (${source.file}).`),
  autosquashMerges: "Autosquash is off with Rebase merges.",
  autosquashNone: "Git cannot sort these commits with autosquash, so Autosquash is not available.",
  rebaseMerges: "Rebase merges",
  rebaseMergesNote: "Keep the merge commits. Only Pick, Reword, Edit, and Drop are available. Commits do not move.",
  mergeRow: "Merge commit. Its action stays Pick.",
  // Facts.
  merges: (n: number) => `The range holds ${n.toLocaleString("en-US")} merge ${n === 1 ? "commit. Select Rebase merges to keep it." : "commits. Select Rebase merges to keep them."}`,
  published: (n: number) => `${n.toLocaleString("en-US")} of these commits ${n === 1 ? "is" : "are"} on a remote-tracking branch.`,
  confirmPublished: "Rewrite published commits",
  forceNote: INTEGRATE.forceNote,
  otherBranches: "These branches point at commits of this range. They keep the old commits: ",
  summary: (branch: string, n: Record<RebaseRowAction, number>) =>
    `The rebase rewrites ${commits(n.pick + n.reword + n.edit + n.squash + n.fixup + n["fixup-c"])} of ${branch}. It drops ${n.drop}, folds ${n.squash + n.fixup + n["fixup-c"]}, rewords ${n.reword}, and stops ${n.edit} ${n.edit === 1 ? "time" : "times"} to edit. The reflog keeps the old commits.`,
  // Reasons for Start.
  nothing: "Nothing to change.",
  dirty: "Commit or stash your changes first.",
  foldFirst: (oid: string) => `A squash or a fixup needs an earlier commit. Change the action of ${shortId(oid)}.`,
  messageEmpty: (oid: string) => `The message of ${shortId(oid)} is empty.`,
  messageSize: (oid: string) => `The message of ${shortId(oid)} is longer than 64 KiB or holds a NUL character.`,
  // `PUBLIC_REQUEST_BYTES`.
  requestSize: "Arbareto sends at most 2 MiB to start a rebase. Shorten a message, or use fewer Reword and Squash actions.",
  publishedFirst: "Select Rewrite published commits first.",
  mergesFirst: "Select Rebase merges first.",
  running: INTEGRATE.rebaseRuns,
  // The Commit view text (feature 001 plan.md "Commit tray").
  composing: "Text input is still composing.",
  // Buttons, discard, and stale.
  start: "Start rebase",
  reset: "Reset list",
  close: "Close",
  reload: "Reload",
  discardTitle: "Discard your changes to the list?",
  discardBody: "The list returns to the commits and actions that Git gave when the editor opened.",
  rebuildBody: REBUILD_BODY_DRAFT,
  discard: "Discard",
  cancel: "Cancel",
  stale: "The branch changed after you opened the editor. The rebase did not start. Reload the list.",
  // Live region.
  moved: (oid: string, position: number, count: number) => `Moved ${shortId(oid)} to position ${position.toLocaleString("en-US")} of ${count.toLocaleString("en-US")}.`,
  changed: (oid: string, action: RebaseRowAction) => `${shortId(oid)}: ${ACTION_TEXTS[action].label}.`,
  // Results for the status bar.
  done: (branch: string, oldTip: string, newTip: string) => `Rebased ${branch}. It moved from ${shortId(oldTip)} to ${shortId(newTip)}. The reflog keeps the old commits.`,
  notStarted: NOT_STARTED,
  unchanged: (branch: string, tip: string) => `The rebase ended. ${branch} still points at ${shortId(tip)}.`,
  output: "Git output",
};

/** The text of a refused `readRebaseRange` (data-model §6). `OPERATION_IN_PROGRESS` is a response code. */
export const RANGE_REFUSAL_TEXTS: Record<(typeof RANGE_REFUSALS)[number] | "OPERATION_IN_PROGRESS", string> = {
  detached: INTEGRATE.detached,
  unborn: INTEGRATE.unborn,
  "at-head": "No commits come after this commit.",
  "not-ancestor": "This commit is not on the current branch.",
  "range-limit": "The range is too large for the editor. Arbareto edits at most 1,000 commits and 4 MiB of commit data.",
  // The refusal carries no scope and no file, so the plan.md text with both cannot show.
  "invalid-config": "rebase.autoSquash holds an invalid value. Correct the setting first.",
  "unknown-operation": INTEGRATE.unknownOperation,
  OPERATION_IN_PROGRESS: INTEGRATE.operationInProgress,
};

/** A review or a run that `i18n.commitEncoding` or the bytes of a message refuse, in the Commit view words. Null: another answer. */
export const encodingText = (response: BridgeResponse): string | null => (response.code === "COMMIT_ENCODING_UNSUPPORTED" ? refusalText("Rebase", response) : null);

/** Data-model §6: the text of a refused start review. The editor blocks most of these reasons before the review. */
export function reviewRefusalText(response: BridgeResponse, payload: StartPayload): string {
  const text = staleText(response) ?? encodingText(response);
  if (text !== null) return text;
  if (needsTrust(response)) return INTEGRATE.trust;
  if (response.code === "OPERATION_IN_PROGRESS") return RANGE_REFUSAL_TEXTS.OPERATION_IN_PROGRESS;
  const reason = isObject(response.result) && typeof response.result.reason === "string" ? response.result.reason : null;
  if (response.code !== "WORKBENCH_UNAVAILABLE" || reason === null) return INTEGRATE.unavailable("Rebase") + (response.code ?? response.state);
  if (Object.hasOwn(RANGE_REFUSAL_TEXTS, reason)) return RANGE_REFUSAL_TEXTS[reason as keyof typeof RANGE_REFUSAL_TEXTS];
  // The refusal names no commit, so the data-model §6 facts find it in the payload.
  const first = payload.rows.find((row) => row.action !== "drop");
  const empty = payload.messages.find((message) => BLANK.test(message.text));
  const texts: Record<string, string | undefined> = {
    "fold-first": first && TEXTS.foldFirst(first.oid),
    "message-empty": empty && TEXTS.messageEmpty(empty.oid),
    "message-cut": TEXTS.messageCut,
    "merges-present": TEXTS.mergesFirst,
    "merges-rules": TEXTS.rebaseMergesNote,
    "published-unconfirmed": TEXTS.publishedFirst,
    "dirty-tree": TEXTS.dirty,
    "nothing-to-change": TEXTS.nothing,
    "rows-mismatch": "The list does not match the commits of the range. The rebase did not start. Close the editor and open it again.",
    "message-keys": "The messages do not match the actions. The rebase did not start. Close the editor and open it again.",
  };
  return texts[reason] ?? INTEGRATE.unavailable("Rebase") + reason;
}

export type RebaseFacts = NonNullable<WorkspaceSnapshot["rebase"]>;

/** Plan.md "Band and Commit view": the sentence of a stopped rebase. A rebase that Arbareto did not start keeps the 003 sentence. */
export function stopText(facts: RebaseFacts, conflicted: number): string {
  const plain = blockingText("rebasing", conflicted)!;
  if (!facts.own) return plain;
  const { stopped, step } = facts;
  const at = step === null ? "" : ` Step ${step.n.toLocaleString("en-US")} of ${step.m.toLocaleString("en-US")}.`;
  const commit = stopped === null ? null : `${shortId(stopped.oid)} ${stopped.title}`;
  if (facts.kind === "edit" && commit !== null) return `Stopped to edit ${commit}.${at}`;
  if (facts.kind === "stopped") return `Git stopped the rebase${commit === null ? "" : ` at ${commit}`}.${at} Git gives the reason only in its output.`;
  return plain + at;
}

/** Data-model §7 and §8 `messagesMaybeMissing`: old commit IDs. Null: nothing to show. */
export function missingText(oids: unknown): string | null {
  if (!Array.isArray(oids) || oids.length === 0) return null;
  const shown = oids.slice(0, 3).map(shortId).join(", ");
  if (oids.length === 1) return `The new message of ${shown} may be missing.`;
  return `The new messages of ${commits(oids.length)} may be missing: ${shown}${oids.length > 3 ? ` and ${(oids.length - 3).toLocaleString("en-US")} more` : ""}.`;
}

/** Plan.md "Results": the status text of an own rebase that ran, or null when the result holds no outcome of it. */
export function endText(result: unknown, branch: string | undefined): string | null {
  if (!isObject(result)) return null;
  if (result.outcome === "stopped" && isObject(result.rebase)) return stopText(result.rebase as RebaseFacts, 0);
  if (result.outcome === "not-started") return TEXTS.notStarted;
  const missing = missingText(result.messagesMaybeMissing);
  // The status line cuts its end, so the warning comes first.
  const warning = missing === null ? "" : `${missing} Check the history.`;
  if (branch === undefined) return warning || null;
  const before = warning && `${warning} `;
  if (result.outcome === "done" && typeof result.oldTip === "string" && typeof result.newTip === "string") return before + TEXTS.done(branch, result.oldTip, result.newTip);
  if (result.outcome === "unchanged" && typeof result.tip === "string") return before + TEXTS.unchanged(branch, result.tip);
  return null;
}

/** The actions that end in a stop of a rebase or at its end. */
const STEPS: ReadonlySet<unknown> = new Set(["interactive-rebase", "continue", "skip", "abort"]);
export const endsStep = (result: unknown) => isObject(result) && result.outcome !== undefined && STEPS.has(result.action);

/** The output tail of the step that Arbareto ran last, for the band of that stop only. */
export type StopOutput = { repositoryId: string; stop: string; tail: string };
/** The commit and the step name one stop. The kind can change during the stop, for example after the last conflict. */
export const stopKey = (facts: RebaseFacts) => JSON.stringify([facts.stopped?.oid ?? null, facts.step?.n ?? null]);
export function stopOutput(repositoryId: string, result: unknown): StopOutput | null {
  if (!isObject(result) || result.outcome !== "stopped" || !isObject(result.rebase) || typeof result.outputTail !== "string" || result.outputTail === "") return null;
  return { repositoryId, stop: stopKey(result.rebase as RebaseFacts), tail: result.outputTail };
}
