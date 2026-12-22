// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { TEXTS as INTEGRATE } from "../integrate/texts";

// Feature 015 plan.md "Texts" (D16, task T006), word for word. The shell owns the trust sentence (D13). The `RUN_TEXTS` names copy the close prompt names of `close.rs`.

const n = (count: number) => count.toLocaleString("en-US");
// Plan.md "Texts" singular rule (2026-12-06): a count of 1 takes the singular noun of a plural-only count text.
const files = (count: number) => (count === 1 ? "1 file" : `${n(count)} files`);
const conflictedFiles = (count: number) => (count === 1 ? "1 conflicted file" : `${n(count)} conflicted files`);

/** Stashes group (References sidebar). */
export const GROUP = {
  heading: "Stashes",
  rowName: (selector: string, message: string, oid: string, date: string) => `${selector}, ${message}, commit ${oid}, ${date}`,
  empty: "No stash entries",
  limit: "The stash list has more than 10,000 entries. Arbareto shows the newest 10,000.",
  // N10: OUTPUT_LIMIT reason STASH_LISTING_BYTES.
  listingBytes: "The stash list is larger than this version can show.",
  // G-1: every other failed read, with its code.
  readFailed: (code: string) => `Arbareto cannot read the stash list: ${code}.`,
  // G-2: OUTPUT_LIMIT reason HISTORY_PARENTS_PER_COMMIT.
  parentsLimit: "A stash entry has more than 64 parents. Arbareto reads at most 64 parents of a commit.",
};

/** Row menu (Stashes group and History `stash` row). The menu name and the History group heading are the selector. */
export const MENU = {
  apply: "Apply",
  pop: "Pop",
  branch: "Create branch from stash…",
  copy: "Copy commit ID",
  drop: "Drop stash…",
  dropKey: "Del",
  notStashLike: "This entry is not a stash commit. It has no index commit.",
  operationInProgress: INTEGRATE.operationInProgress,
};

/** Status bar name, running text (S-1 to S-5), and status area heading (H-1 to H-5) of each run. The name is the close prompt name. */
export const RUN_TEXTS: Record<"stash-push" | "stash-apply" | "stash-pop" | "stash-drop" | "stash-branch", [name: string, running: string, heading: string]> = {
  "stash-push": ["Stash changes", "Stashing changes", "Stash changes details"],
  "stash-apply": ["Apply stash", "Applying stash", "Apply stash details"],
  "stash-pop": ["Pop stash", "Popping stash", "Pop stash details"],
  "stash-drop": ["Drop stash", "Dropping stash", "Drop stash details"],
  "stash-branch": ["Create branch from stash", "Creating branch from stash", "Create branch from stash details"],
};

/** Toolbar Stash button: tooltip and accessible name. */
export const STASH_BUTTON = "Stash changes";

/** Stash panel. */
export const PANEL = {
  heading: "Stash changes",
  close: "Close stash panel",
  closeTooltip: "Close stash panel (Esc)",
  message: "Message",
  messageHint: "Optional. Git adds the branch name before the message.",
  options: "Options",
  includeUntracked: "Include untracked files",
  keepIndex: "Keep staged changes",
  staged: "Stash staged changes only",
  notWithStaged: 'Not available with "Stash staged changes only".',
  stagedNote: "The unstaged changes stay in the working files.",
  submodules: "Submodule changes stay in place.",
  // Item 19 (O-16).
  ignoredReplaced: (count: number) => (count === 1 ? "Git replaces 1 ignored file with the file of the current commit." : `Git replaces ${n(count)} ignored files with the files of the current commit.`),
  stash: "Stash",
  // T-1: the final review found a changed plan or changed options, so Stash did not run.
  checkChanged: "The check changed. Check the panel and press Stash again.",
  "nothing-to-stash": 'Nothing to stash. Untracked files go into a stash only with "Include untracked files".',
  "nothing-staged": "No staged change to stash.",
  unborn: "The current branch has no commit yet. Git can stash only after the first commit.",
  conflicted: INTEGRATE.conflicted,
  "message-size": "The message is too long. Use at most 8 KiB.",
  inTheWaySummary: "Untracked files are in the way.",
  inTheWayBody: "These untracked files are in the place of tracked files:",
  inTheWayRemedy: "Move these files first.",
};

/** Apply and Pop popover. */
export const APPLY = {
  applyTitle: (selector: string) => `Apply ${selector}`,
  popTitle: (selector: string) => `Pop ${selector}`,
  entry: (selector: string, shortId: string, message: string) => `Entry: ${selector} · ${shortId} · ${message}`,
  restoreIndex: "Restore staged changes",
  restoreIndexHint: "Git also restores the staged state of the entry.",
  popNote: "Pop drops the entry only after an apply without conflicts.",
  localChanges: "The working tree has local changes. Git stops and changes nothing when the entry touches a changed file.",
  // FR-038: also Create branch.
  ignoredReplaced: (count: number) => (count === 1 ? "Git replaces 1 ignored file with the file of the entry." : `Git replaces ${n(count)} ignored files with the files of the entry.`),
  apply: "Apply",
  pop: "Pop",
  inTheWaySummary: "Untracked files are in the way.",
  inTheWayBody: "The entry writes files at or above these paths, and other files exist there:",
  inTheWayRemedy: "Move or delete these files, then try again.",
  conflicted: INTEGRATE.conflicted,
  absent: "This entry is no longer in the stash list. Nothing changed.",
  "missing-object": "An object of this entry is missing. Arbareto downloads nothing. Nothing changed.",
  "not-stash-like": "This entry is not a stash commit. It has no index commit.",
  "staged-changes": (selector: string) => `Git cannot restore the staged state of ${selector} while other changes are staged. Nothing changed.`,
  "dirty-tree": "A folder has a new name, and you have staged changes. So Arbareto cannot check which files Git replaces. Commit or unstage your staged changes first. Nothing changed.",
  stagedChangesRemedy: 'Commit or unstage your staged changes first. Or clear "Restore staged changes".',
};

/** Create branch from stash popover. */
export const BRANCH = {
  title: (selector: string) => `Create branch from ${selector}`,
  entry: APPLY.entry,
  name: "Branch name",
  info: (shortId: string) => `The branch starts at ${shortId}, the commit where the entry was made. Arbareto switches to it and applies the entry. The entry leaves the list after an apply without conflicts.`,
  button: "Create branch",
  "name-exists": (name: string) => `The branch ${name} exists. Use another name.`,
  "invalid-name": "Git does not accept this branch name.",
  "reserved-name": "Git reads @ as HEAD. Use another branch name.",
  "local-changes": "Create branch from stash needs a working tree without local changes. Commit or stash them first.",
  localChangesDetail: "The working tree has local changes.",
};

/** Details dock of the selected entry. */
export const DETAILS = {
  entry: "Entry",
  author: "Author",
  dateLabel: "Date",
  parents: "Parents",
  date: (absolute: string, relative: string) => `${absolute} (${relative})`,
  parent1: "HEAD at stash time",
  parent2: "index commit",
  parent3: "untracked files",
  staged: "Staged changes",
  working: "Working-file changes",
  untracked: "Untracked files",
  noStaged: "This entry holds no staged changes.",
  noUntracked: "This entry holds no untracked files.",
  // N11: an entry with fewer than 2 parents, in place of the three lists.
  notStashLike: "This entry is not a stash commit. It has no index commit.",
};

/** Drop dialog. Cancel has the first focus. */
export const DROP = {
  title: (selector: string) => `Drop ${selector}?`,
  lead: "Arbareto drops this stash entry:",
  entry: "Entry",
  message: "Message",
  id: "ID",
  warning: "Arbareto cannot restore a dropped entry. Git can store it again by its commit ID, until Git removes unreachable objects.",
  cancel: "Cancel",
  button: "Drop stash",
};

/** Refusals that no panel or popover table lists (N1 to N5). */
export const REFUSAL = {
  "stash-duplicate": "The stash list holds this entry more than once. Arbareto cannot pick one. Nothing changed.",
  limit: "This entry is too large to check, or it is not among the newest 10,000 entries. Nothing changed.",
  path: "This path name is not supported.",
  nothingChanged: "Nothing changed.",
  // N4: after a list of the first 100 paths.
  more: (count: number) => (count === 1 ? "1 more path does not show." : `${n(count)} more paths do not show.`),
  // N5: Create branch, UNTRACKED_IN_WAY of the checkout check.
  checkoutSummary: "Untracked files are in the way.",
  checkoutRemedy: "Move or delete these files, then try again.",
  "stash-changed": "The repository or the stash list changed after the review. Nothing changed.",
};

/** Outcomes (status bar). */
export const OUTCOME = {
  stashed: (selector: string, shortId: string) => `Stashed as ${selector} (${shortId}).`,
  submodules: "Submodule changes stay in place.",
  nothingToStash: "Nothing to stash.",
  stashStoppedUnchanged: (selector: string, shortId: string) => `Git stopped after it stored ${selector} (${shortId}). The working files did not change.`,
  stashStoppedChanged: (selector: string, shortId: string) => `Git stopped after it stored ${selector} (${shortId}). Some working files changed. The entry stays in the Stashes list. Check the changes in the Commit view.`,
  // N6'.
  stashListChanged: "The stash list changed during the stash, so Arbareto cannot tell which entry Git stored, if any. Check the Stashes list.",
  applied: (selector: string, count: number) => `Applied ${selector}: ${files(count)} changed. The entry stays in the list.`,
  popped: (selector: string, count: number) => `Popped ${selector}: ${files(count)} changed. The entry left the list.`,
  conflicts: (selector: string, count: number, shortId: string) => `Applied ${selector} with ${conflictedFiles(count)}. The entry ${shortId} stays in the list.`,
  conflictedFiles: "Conflicted files",
  popListChanged: (selector: string, count: number, shortId: string) => `Applied ${selector}: ${files(count)} changed. The stash list changed before the drop, so the entry ${shortId} stays in the list.`,
  gitStopped: "Git stopped. Nothing changed. The entry stays in the list.",
  noIndex: (selector: string) => `Git could not restore the staged state of ${selector}. Nothing changed. The entry stays in the list.`,
  retryWithoutIndex: "Apply again without the staged state",
  // N7: Apply or Pop, kept-failed-apply.
  applyStopped: (count: number, shortId: string) => `Git stopped after it changed ${files(count)}. The entry ${shortId} stays in the list. Check the changes in the Commit view.`,
  branched: (branch: string, shortId: string, selector: string) => `Created ${branch} at ${shortId} and applied ${selector}. The entry left the list.`,
  // N8a, N8b'.
  noSwitch: (shortId: string) => `Git did not switch. The entry ${shortId} stays in the list.`,
  branchApplyStopped: (branch: string, shortId: string) => `Created ${branch} and switched to it. The apply did not complete. The entry ${shortId} stays in the list. Check the changes in the Commit view.`,
  // K-1: Create branch, kept-failed-checkout with effects.
  switchIncomplete: (shortId: string) => `The switch did not complete. The entry ${shortId} stays in the list. Check the changes in the Commit view.`,
  // R-P, R-B: the apply ran, and every step-1 entry is still in the list (O-28).
  popKept: (selector: string, count: number, shortId: string) => `Applied ${selector}: ${files(count)} changed. The entry ${shortId} stays in the list. Check the Stashes list.`,
  branchKept: (branch: string, selector: string, count: number, shortId: string) => `Created ${branch} and applied ${selector}: ${files(count)} changed. The entry ${shortId} stays in the list. Check the Stashes list.`,
  // C-1.
  branchConflicts: (branch: string, selector: string, count: number, shortId: string) => `Created ${branch} and applied ${selector} with ${conflictedFiles(count)}. The entry ${shortId} stays in the list.`,
  // Item 21.
  branchListChanged: (branch: string, selector: string, count: number, shortId: string) => `Created ${branch} and applied ${selector}: ${files(count)} changed. The stash list changed before the drop, so the entry ${shortId} stays in the list.`,
  dropped: (selector: string, shortId: string) => `Dropped ${selector} (${shortId}).`,
  // R-D: Drop, failed with effects, no entry removed.
  dropKept: (shortId: string) => `The entry ${shortId} stays in the list. Check the Stashes list.`,
  // D-1: Drop removed other entries, not the reviewed one. Item 20 lines follow.
  dropOthers: (shortId: string) => `The stash list changed during the drop. The entry ${shortId} stays in the list.`,
  remedyLead: "To store it again, run",
  remedyCommand: (oid: string) => `git stash store ${oid}`,
  remedyLimit: "This works only until Git removes unreachable objects.",
  removedToo: (shortId: string) => `Git removed another entry too: ${shortId}. To store it again, run`,
  // Item 20: Pop or Create branch, another entry left, one line per removed entry.
  removedOther: (shortId: string) => `Git removed another entry: ${shortId}. To store it again, run`,
  // Item 22: the remedy line when `command` is null.
  remedyPlain: (oid: string) => `To store it again, run git stash store ${oid} in this repository.`,
  // D1: the remedy line of a `ref-kept` entry when `command` is null.
  remedyRefKept: (oid: string) => `To store it again, run git update-ref -d refs/stash ${oid} and then git stash store ${oid} in this repository.`,
  // D2: the lead before the lock lines of a killed drop step.
  lockLead: "Git stopped and left a lock file:",
  copyCommand: "Copy command",
  stale: "The repository or the stash list changed after the review. Nothing changed.",
  reconciling: "Checking the result…",
};
