// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { RANGE_REFUSALS, RebaseRange, RebaseRowAction } from "../../contracts/envelope";
import { TEXTS as INTEGRATE } from "../integrate/texts";
import { shortId } from "../status/OperationStatus";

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

/** Not approved yet: the discard body for the Autosquash switch, Rebase merges, and Reload. */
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
  // Not approved yet.
  messageRemade: "The commits of this message changed. Arbareto made the message again.",
  messageHint: "Set Reword or Squash to change a message.",
  messageHintMerges: "Set Reword to change a message.",
  messageSource: (oid: string, title: string) => `Git uses the message of ${shortId(oid)} ${title}.`,
  messageCut: "Arbareto cannot edit this message. It is above 64 KiB or holds a NUL character. Reword is not available, and no group with a Squash can hold this commit.",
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
  // Not approved yet: `PUBLIC_REQUEST_BYTES`.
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
  notStarted: "Git stopped before the rebase started. The branch did not move.",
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
  // Not approved yet. The refusal carries no scope and no file, so the plan.md text with both cannot show.
  "invalid-config": "rebase.autoSquash holds an invalid value. Correct the setting first.",
  "unknown-operation": INTEGRATE.unknownOperation,
  OPERATION_IN_PROGRESS: INTEGRATE.operationInProgress,
};
