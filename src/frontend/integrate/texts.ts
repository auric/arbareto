// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 004 plan.md D15 "Merge and Rebase panel texts" and "Merge and Rebase panel reasons", D5, D6, data-model §5.

import type { BridgeResponse } from "../bridge";
import { visiblePath } from "../lib/path";
import { isObject } from "../lib/utils";

/** Data-model §5 `ConfigSource`: the configuration entry that gives a value, or Git's default. */
export type ConfigSource = "default" | { scope: string; origin: string };

const commits = (n: number) => `${n} ${n === 1 ? "commit" : "commits"}`;
const where = (source: { scope: string; origin: string }) => `${source.scope} (${source.origin})`;

export const TEXTS = {
  mergeTitle: (source: string, current: string) => `Merge ${source} into ${current}`,
  rebaseTitle: (current: string, onto: string) => `Rebase ${current} onto ${onto}`,
  closeMerge: "Close merge panel",
  closeRebase: "Close rebase panel",
  pending: "Arbareto reads the Git facts.",
  mergeRuns: "The merge runs.",
  rebaseRuns: "The rebase runs.",
  // D5 facts.
  behind: (source: string, current: string, n: number) => `${source} has ${commits(n)} that ${current} lacks.`,
  fastForward: "Fast-forward is possible.",
  noFastForward: (current: string, source: string, n: number) => `Fast-forward is not possible: ${current} has ${commits(n)} that ${source} lacks.`,
  mergeFf: (value: string, source: ConfigSource) => (source === "default" ? `merge.ff is not set, so Git uses its default (${value}).` : `merge.ff is ${value} in ${where(source)}.`),
  // D5 options.
  result: "Result",
  mergeCommit: "Merge commit",
  squash: "Squash",
  squashNote: "Stage all changes as one. No merge commit. You commit later.",
  noFf: "No fast-forward",
  noFfNote: "Always create a merge commit, also when Git could fast-forward.",
  noCommit: "Don't commit",
  noCommitNote: "Stop before the commit, so you can check the result.",
  noFfSquash: "Git refuses No fast-forward with Squash.",
  noCommitSquash: "Squash never commits.",
  noFfLocked: "Git fast-forwards without a merge commit, so Don't commit needs No fast-forward.",
  message: "Merge commit message",
  messageBytes: (n: number) => `${n.toLocaleString("en-US")} of 8,192 UTF-8 bytes`,
  messageEmpty: "Enter a merge commit message.",
  // D6 facts.
  moved: (current: string, onto: string, n: number) => `Moves the ${commits(n)} of ${current} that ${onto} lacks on top of ${onto}.`,
  held: (rewritten: number, held: number) => `The rebase rewrites ${commits(rewritten)}. A remote-tracking branch holds ${held} of them.`,
  forceNote: (tracking: string) => `The rebase rewrites commits that ${tracking} holds, so the next push needs Force push with lease.`,
  movedBranches: "These branches may move with the rebase:",
  moreBranches: (n: number) => `${n} more ${n === 1 ? "branch" : "branches"} may move.`,
  // D6 options.
  autostash: "Autostash",
  autostashNote: "Stash the changes first. Reapply them after the rebase.",
  autostashSource: (source: ConfigSource) => (source === "default" ? "rebase.autoStash is not set, so Autostash starts off." : `From rebase.autoStash in ${where(source)}.`),
  autosquash: "Autosquash",
  autosquashNote: "Fold fixup! and squash! commits into their targets.",
  interactive: "Interactive",
  interactiveReason: "Use Rebase current branch interactively onto here in the History commit menu.",
  // Contract Δ9 reasons and reused codes.
  ffOnly: (source: ConfigSource) => `merge.ff is only${source === "default" ? "" : ` in ${where(source)}`}, and Git cannot fast-forward here. Select No fast-forward to create a merge commit.`,
  messageSize: "The merge message is above 8 KiB (8,192 UTF-8 bytes), the limit of the Git command line.",
  squashNoFf: (source: ConfigSource) => `merge.ff is false${source === "default" ? "" : ` in ${where(source)}`}, so Git refuses Squash.`,
  mergeOptions: (current: string) => `branch.${current}.mergeoptions sets merge options that Arbareto cannot check. Remove the setting to merge here, or merge in a terminal.`,
  invalidConfig: "A Git setting has a value that Git cannot read, so Git stops the rebase. Correct the setting first.",
  unknownOperation: "Arbareto cannot tell which operation is in progress. Finish it in a terminal.",
  applyBackend: "rebase.backend is apply, so Git ignores rebase.updateRefs. Select Autosquash to use the merge backend, or rebase in a terminal.",
  dirtyTree: "Commit or stash your changes, or select Autostash.",
  trust: "This action uses programs or settings of this repository. Trust the repository first with the trust chip in the status bar.",
  detached: "HEAD is detached. Switch to a branch first.",
  unborn: "The current branch has no commit yet.",
  sameMerge: (branch: string) => `${branch} is the current branch. Select another branch to merge into it.`,
  sameRebase: (branch: string) => `${branch} is the current branch. Select another branch to rebase onto.`,
  conflicted: (n: number) => (n === 1 ? "Resolve the 1 conflicted file first." : `Resolve the ${n.toLocaleString("en-US")} conflicted files first.`),
  operationInProgress: "A Git operation is in progress. Finish it first.",
  stale: "The repository changed before the action started. Arbareto changed nothing. Try again.",
  staleFiles: "The files changed after the status read. Arbareto changed nothing. Check the changes, then try again.",
  // Plan D15: the status bar names of a run.
  runMerge: ["Merge", "Merging", "Merge details"] as [string, string, string],
  runRebase: ["Rebase", "Rebasing", "Rebase details"] as [string, string, string],
  unavailable: (action: "Merge" | "Rebase") => `${action} is unavailable: `,
  failed: (action: "Merge" | "Rebase") => `${action} did not complete: `,
};

const STOPPED_KINDS = new Map([
  ["merging", "merge"],
  ["rebasing", "rebase"],
  ["cherry-picking", "cherry-pick"],
  ["reverting", "revert"],
]);
/** The text of a stop on conflicts, in the form of `PICK.stoppedConflicts`. Null: no conflicted file, or no operation that Continue can end. */
export function stoppedConflicts(operationState: unknown, unmerged: unknown): string | null {
  const kind = STOPPED_KINDS.get(operationState as string);
  if (kind === undefined || typeof unmerged !== "number" || unmerged === 0) return null;
  return unmerged === 1 ? `The ${kind} stopped with 1 conflicted file. Resolve it, then select Continue in the Notices band.` : `The ${kind} stopped with ${unmerged.toLocaleString("en-US")} conflicted files. Resolve them, then select Continue in the Notices band.`;
}

/** The text of a stop without a conflicted file, in the form of `PICK.stopped`. */
export function stoppedText(operationState: unknown): string | null {
  const kind = STOPPED_KINDS.get(operationState as string);
  return kind === undefined ? null : `The ${kind} stopped. Read the Git output, then select Continue or Abort in the Notices band.`;
}

/** A stop of a cherry-pick of several commits without a conflicted file. No result field tells an empty commit from another stop, and Continue refuses an empty commit. */
export const SEQUENCE_STOPPED = "The cherry-pick stopped. Read the Git output, then select an action in the Notices band. If the commit makes no change, select Skip commit.";
export const NOT_STARTED = "Git stopped before the rebase started. The branch did not move.";

/** The UNTRACKED_IN_WAY text. "step" names a cherry-pick, a revert, Skip, and Abort (feature 017 contract Δ3 and Δ4). "switch" also refuses a submodule (feature 004 plan.md D15). Null for another response. */
export function inTheWayText(response: BridgeResponse, action: "step" | "switch" = "step"): string | null {
  const r = isObject(response.result) ? response.result : {};
  if (response.code !== "UNTRACKED_IN_WAY" || !Array.isArray(r.paths)) return null;
  const more = typeof r.more === "number" && r.more > 0 ? `, and ${r.more.toLocaleString("en-US")} more` : "";
  const paths = `${r.paths.map((p) => visiblePath(String(p))).join(", ")}${more}`;
  return action === "step" ? `Git would overwrite these untracked files: ${paths}. Move or delete them first.` : `Git would overwrite or delete these paths: ${paths}.`;
}

/** The shared text of a stale review, a stale staging selection, and a second REPOSITORY_CHANGED (010 T025, 017 T054). Only `rejected` and `failed` state that nothing changed, so another state gives null. */
export function staleText(response: { state: string; code?: string }): string | null {
  if (response.state !== "rejected" && response.state !== "failed") return null;
  return response.code === "STALE_SELECTION" ? TEXTS.staleFiles : response.code === "STALE_REVIEW" || response.code === "REPOSITORY_CHANGED" ? TEXTS.stale : null;
}
