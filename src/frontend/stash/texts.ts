// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { TEXTS as INTEGRATE } from "../integrate/texts";

// Feature 015 plan.md "Texts" (D16, task T006), word for word. The shell owns the trust sentence (D13). `RUN_NAMES` copies the close prompt names of `close.rs`.
// Plan.md O-28 is open: no approved text exists for a Drop removal other than the reviewed entry, or for the Pop and Create branch position-0 race.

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

/** Status bar name of each run: the approved close prompt names (plan.md "Texts", close prompt names). Plan.md has no running text, so the name serves (T056). */
export const RUN_NAMES = {
  "stash-push": "Stash changes",
  "stash-apply": "Apply stash",
  "stash-pop": "Pop stash",
  "stash-drop": "Drop stash",
  "stash-branch": "Create branch from stash",
} as const;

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
  apply: "Apply",
  pop: "Pop",
  inTheWaySummary: "Untracked files are in the way.",
  inTheWayBody: "The entry holds untracked files with these names, and these files exist:",
  inTheWayRemedy: "Move or delete these files, then try again.",
  conflicted: INTEGRATE.conflicted,
  absent: "This entry is no longer in the stash list. Nothing changed.",
  "missing-object": "An object of this entry is missing. Arbareto downloads nothing. Nothing changed.",
  "not-stash-like": "This entry is not a stash commit. It has no index commit.",
};

/** Create branch from stash popover. */
export const BRANCH = {
  title: (selector: string) => `Create branch from ${selector}`,
  entry: APPLY.entry,
  name: "Branch name",
  info: (shortId: string) => `The branch starts at ${shortId}, the commit where the entry was made. Arbareto switches to it and applies the entry. The entry leaves the list after an apply without conflicts.`,
  button: "Create branch",
  "name-exists": (name: string) => `The branch ${name} exists. Use another name.`,
  nameExistsRemedy: "Use another name.",
  "invalid-name": "Git does not accept this branch name.",
  "reserved-name": "Git reads @ as HEAD. Use another branch name.",
  "local-changes": "Create branch from stash needs a working tree without local changes. Commit or stash them first.",
  localChangesDetail: "The working tree has local changes.",
};

/** Details dock of the selected entry. */
export const DETAILS = {
  entry: "Entry",
  date: (absolute: string, relative: string) => `${absolute} (${relative})`,
  parent1: "HEAD at stash time",
  parent2: "index commit",
  parent3: "untracked files",
  staged: "Staged changes",
  working: "Working-file changes",
  untracked: "Untracked files",
  noStaged: "This entry holds no staged changes.",
  noUntracked: "This entry holds no untracked files.",
  diffHeader: (heading: string, added: number, deleted: number) => `${heading} · +${n(added)} −${n(deleted)}`,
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
  checkoutBody: (shortId: string) => `These untracked paths are in the way of the switch to ${shortId}:`,
  checkoutRemedy: "Move or delete these files, then try again.",
  "stash-changed": "The stash list changed after the review. Nothing changed.",
};

/** Outcomes (status bar). */
export const OUTCOME = {
  stashed: (selector: string, shortId: string) => `Stashed as ${selector} (${shortId}).`,
  submodules: "Submodule changes stay in place.",
  nothingToStash: "Nothing to stash.",
  stashStoppedUnchanged: (selector: string, shortId: string) => `Git stopped after it stored ${selector} (${shortId}). The working files did not change.`,
  stashStoppedChanged: (selector: string, shortId: string) => `Git stopped after it stored ${selector} (${shortId}). Some working files changed. The entry stays in the Stashes list. Check the changes in the Commit view.`,
  // N6.
  stashListChanged: "The stash list changed during the stash, so Arbareto cannot name the new entry. Check the Stashes list.",
  applied: (selector: string, count: number) => `Applied ${selector}: ${files(count)} changed. The entry stays in the list.`,
  popped: (selector: string, count: number) => `Popped ${selector}: ${files(count)} changed. The entry left the list.`,
  conflicts: (selector: string, count: number, shortId: string) => `Applied ${selector} with ${conflictedFiles(count)}. The entry ${shortId} stays in the list.`,
  showFiles: "Show files",
  conflictedFiles: "Conflicted files",
  popListChanged: (selector: string, count: number, shortId: string) => `Applied ${selector}: ${files(count)} changed. The stash list changed before the drop, so the entry ${shortId} stays in the list.`,
  gitStopped: "Git stopped. Nothing changed. The entry stays in the list.",
  noIndex: (selector: string) => `Git could not restore the staged state of ${selector}. Nothing changed. The entry stays in the list.`,
  retryWithoutIndex: "Apply again without the staged state",
  // N7: Apply or Pop, kept-failed-apply.
  applyStopped: (count: number, shortId: string) => `Git stopped after it changed ${files(count)}. The entry ${shortId} stays in the list. Check the changes in the Commit view.`,
  branched: (branch: string, shortId: string, selector: string) => `Created ${branch} at ${shortId} and applied ${selector}. The entry left the list.`,
  // N8a, N8b.
  noSwitch: (shortId: string) => `Git did not switch. The entry ${shortId} stays in the list.`,
  branchApplyStopped: (branch: string, shortId: string) => `Created ${branch} and switched to it. Git stopped during the apply. The entry ${shortId} stays in the list. Check the changes in the Commit view.`,
  // N9: Cancel between the apply and the drop.
  popCancelled: (selector: string, count: number, shortId: string) => `Applied ${selector}: ${files(count)} changed. You cancelled before the drop, so the entry ${shortId} stays in the list.`,
  branchCancelled: (branch: string, selector: string, shortId: string) => `Created ${branch} and applied ${selector}. You cancelled before the drop, so the entry ${shortId} stays in the list.`,
  // Item 21.
  branchListChanged: (branch: string, selector: string, count: number, shortId: string) => `Created ${branch} and applied ${selector}: ${files(count)} changed. The stash list changed before the drop, so the entry ${shortId} stays in the list.`,
  dropped: (selector: string, shortId: string) => `Dropped ${selector} (${shortId}).`,
  remedyLead: "To store it again, run",
  remedyCommand: (oid: string) => `git stash store ${oid}`,
  remedyLimit: "This works only until Git removes unreachable objects.",
  removedToo: (shortId: string) => `Git removed another entry too: ${shortId}. To store it again, run`,
  // Item 20: Pop or Create branch, another entry left, one line per removed entry.
  removedOther: (shortId: string) => `Git removed another entry: ${shortId}. To store it again, run`,
  // Item 22: the remedy line when `command` is null.
  remedyPlain: (oid: string) => `To store it again, run git stash store ${oid} in this repository.`,
  copyCommand: "Copy command",
  stale: "The stash list changed after the review. Nothing changed.",
  reconciling: "Checking the result…",
};
