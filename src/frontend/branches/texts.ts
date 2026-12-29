// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { unknownFormText } from "../app/RepositoryStates";
import type { BridgeResponse } from "../bridge";
import { pathText } from "../changes/file-actions";
import { inTheWayText, staleText, TEXTS } from "../integrate/texts";
import { visiblePath } from "../lib/path";
import { isObject, isPlainName } from "../lib/utils";
import { shortRef } from "../refs/ReferencesSidebar";
import { shortId } from "../status/OperationStatus";

// Feature 004 plan.md D15 "Branch texts", D16 fixed phrases, data-model §4, spec FR-007 to FR-020.

const changes = (n: number) => (n === 1 ? "1 change" : `${n.toLocaleString("en-US")} changes`);

export const T = {
  tooltip: "Switch to another branch.",
  detached: (oid: string) => `Detached at ${shortId(oid)}`,
  merging: "Merging",
  rebasing: "Rebasing",
  filter: "Find a branch",
  list: "Branches",
  empty: "No branches",
  noMatch: "No branch matches the filter.",
  listFailed: (code: string) => `Arbareto cannot read the branches: ${code}.`,
  branchesLoading: "The branches are still loading.",
  notListed: (name: string) => `${name} is not in the branch list. Arbareto reads the list again.`,
  // The list adds the key column " (Ctrl+B)" (plan D15 "Branch list", D16 "Geometry").
  newBranch: "New branch…",
  noUpstream: "No upstream",
  current: "current",
  localNoun: "local branch",
  remoteNoun: "remote-tracking branch",
  open: (worktree: string) => `Open ${worktree}`,
  switchTitle: (branch: string) => `Switch to ${branch}?`,
  tracked: (n: number) => `You have ${changes(n)} to tracked files. Select what happens to them.`,
  keep: "Keep changes",
  keepNote: (branch: string) => `Bring them to ${branch}. If one conflicts, Git stops and changes nothing.`,
  stash: "Stash and reapply",
  stashNote: "Stash them, switch, then reapply them. On a conflict, the stash stays.",
  discard: "Discard changes",
  discardNote: "Delete changes to tracked files. Untracked files stay. You cannot undo this.",
  defaultTag: "Default",
  settingsNote: "Change the default in Settings.",
  switch: "Switch",
  discardSwitch: "Discard and switch",
  ignoredReplaced: (count: number, name: string) => (count === 1 ? `Git replaces 1 ignored file with the file of ${name}.` : `Git replaces ${count.toLocaleString("en-US")} ignored files with the files of ${name}.`),
  unreachable: (oid: string) => `Commit ${shortId(oid)} is on no branch. After the switch, only the reflog keeps it.`,
  createLocal: "Create local branch",
  branchName: "Branch name",
  tracks: (branch: string) => `Tracks ${branch}.`,
  detach: "Check out the commit only",
  detachNote: "No branch. New commits belong to no branch (detached HEAD).",
  createSwitch: "Create and switch",
  switchExisting: (branch: string) => `Switch to ${branch}`,
  localGroup: "Local branches",
  remoteGroup: "Remote branches",
  menu: (branch: string) => `Actions for ${branch}`,
  merge: (current: string | null) => (current === null ? "Merge into current branch…" : `Merge into current branch (${current})…`),
  rebase: (current: string | null, branch: string) => (current === null ? `Rebase current branch onto ${branch}…` : `Rebase current branch (${current}) onto ${branch}…`),
  createHere: "Create branch here…",
  // Plan D15 "Worktree texts": the branch menu item and its reasons (spec FR-014, FR-052).
  addWorktree: "Add worktree for this branch…",
  addCurrent: "This worktree holds the branch. Git allows each branch in one worktree only.",
  addNoLocalName: "No refspec of exactly one remote maps this branch, so Git cannot set up tracking.",
  rename: "Rename…",
  delete: "Delete…",
  push: "Push",
  copy: "Copy branch name",
  sameBranch: (branch: string) => `${branch} is the current branch.`,
  mergeCurrent: TEXTS.sameMerge,
  rebaseCurrent: TEXTS.sameRebase,
  detachedReason: TEXTS.detached,
  noCommit: TEXTS.unborn,
  unborn: "The current branch has no commit yet. Git can stash only after the first commit.",
  noPanel: "Arbareto cannot start this action here yet.",
  pushOther: "Push sends the current branch only.",
  deleteCurrent: "You cannot delete the current branch. Switch to another branch first.",
  otherWorktree: (worktree: string) => `The worktree ${worktree} holds this branch. Open that worktree, or remove it first.`,
  operationHolds: (worktree: string, operation: string) => `A ${operation} in the worktree ${worktree} uses this branch. End the ${operation} first.`,
  createTitle: (oid: string) => `Create branch at ${shortId(oid)}`,
  switchNew: "Switch to the new branch",
  create: "Create",
  renameTitle: (branch: string) => `Rename ${branch}`,
  newName: "New name",
  renameButton: "Rename",
  deleteTitle: (branch: string) => `Delete ${branch}?`,
  deleteButton: "Delete",
  // Data-model §4 and plan D4.
  onlyHere: (branch: string, n: number) => `${branch} has ${n.toLocaleString("en-US")} ${n === 1 ? "commit" : "commits"} that no other branch has. Deleting the branch loses them.`,
  noneLost: (branch: string) => `Deleting ${branch} loses no commit.`,
  reflogKeeps: (oid: string) => `Git's HEAD reflog keeps commit ${shortId(oid)} for a limited time.`,
  noReflog: (oid: string) => `No reflog keeps commit ${shortId(oid)} after the delete.`,
} as const;

const lost = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "commit" : "commits"}`;

/** Feature 011 plan.md D13: X1 to X17 and X30. `tracking` is the short remote-tracking name, `branch` the local branch name. */
export const RD = {
  item: "Delete remote branch…",
  title: (tracking: string) => `Delete the remote branch ${tracking}?`,
  // X3 shows `{dst}` in the code font between these two parts.
  deletesLead: "Git deletes ",
  deletesTail: (remote: string, tracking: string) => ` on ${remote}, and the remote-tracking branch ${tracking} here.`,
  lost: (n: number) => (n === 1 ? "1 commit is on no other branch, tag, or remote-tracking branch here:" : `${n.toLocaleString("en-US")} commits are on no other branch, tag, or remote-tracking branch here:`),
  noneLost: (tracking: string) => `Another branch, tag, or remote-tracking branch here holds every commit of ${tracking}.`,
  // X7, or X7h when the redacted plan URL `url` starts with the exact lowercase `http://` or `https://` (011 plan D13, T027).
  warning: (tracking: string, url: string) =>
    `Other people can lose work. The delete stops if ${tracking} changed since the last fetch.${url.startsWith("http://") || url.startsWith("https://") ? " Over a dumb HTTP server, Git cannot check this." : ""}`,
  button: "Delete remote branch",
  alsoDelete: (tracking: string) => `Also delete the remote branch ${tracking}`,
  bothLost: (branch: string, tracking: string, n: number) => `${branch} and ${tracking} have ${lost(n)} that no other branch, tag, or remote-tracking branch has. The delete loses them.`,
  bothNoneLost: (branch: string, tracking: string) => `Deleting ${branch} and ${tracking} loses no commit.`,
  loading: "Loading…",
  list: (tracking: string) => `Commits only on ${tracking}`,
} as const;

type RemoteNames = { tracking: string; branch: string | null };
// Plan D4 "Refusals". Contract Δ3: `SyncRefused.remote` is the remote that the review resolved, present exactly with `default-branch` and `default-unknown`.
// A result without a needed name breaks the contract, so it falls back to the code and the reason.
const REMOTE_REASONS: Record<string, (n: RemoteNames, remote: string | null) => string | null> = {
  "default-branch": (n, remote) => (remote === null ? null : `${n.tracking} is the default branch of ${remote}. Arbareto does not delete the default branch of a remote.`),
  "default-unknown": (_, remote) => (remote === null ? null : `Arbareto cannot tell the default branch of ${remote}. Fetch ${remote}, ${isPlainName(remote) ? `or run git remote set-head ${remote} --auto, ` : ""}then try again.`),
  "no-remote-branch": (n) => `No fetch refspec of exactly one remote maps ${n.tracking} to a remote branch, so Arbareto cannot name it.`,
  "not-upstream": (n) => (n.branch === null ? null : `${n.tracking} is no longer the upstream of ${n.branch}. Close this dialog, then try again.`),
  "remote-helper": (n) => `The remote of ${n.tracking} pushes through a remote helper. Git cannot show that a remote helper keeps the lease, so Arbareto does not delete this branch.`,
};

/** Feature 011 plan.md D4: the text of a refused `reviewSync` of `delete-remote-branch`. */
export function remoteRefusalText(response: BridgeResponse, names: RemoteNames): string {
  const r = isObject(response.result) ? response.result : {};
  if (response.code === "UNKNOWN_TARGET") return `${names.tracking} no longer exists here.`;
  const text = response.code === "SYNC_UNAVAILABLE" && typeof r.reason === "string" ? REMOTE_REASONS[r.reason]?.(names, typeof r.remote === "string" ? r.remote : null) : null;
  return text ?? refusalText(response, names.branch ?? names.tracking);
}

/** The step that writes the checked paths, and the name of the action that is unavailable. */
export type PathWriter = readonly [step: string, action: string];
const SWITCH: PathWriter = ["switch", "Discard"];
/** `kind` is the kind of the refused ref. */
export const sharedFile = (kind: "branch" | "tag", name: string) =>
  `Another ${kind} has the name ${name} in other letter case. Both share one file, so Git would remove both. Run git pack-refs --all in a terminal, then try again.`;
export const REASONS: Record<string, (r: Record<string, unknown>, branch: string, writer?: PathWriter) => string> = {
  "no-tracking-refspec": () => "No refspec of a remote maps this branch, so Git cannot set up tracking. Check out the commit only.",
  "several-tracking-remotes": (r) => `The refspecs of ${(r.remotes as string[]).join(", ")} map this branch, so Git cannot set up tracking. Check out the commit only.`,
  "same-branch": (_, branch) => T.sameBranch(branch),
  unborn: () => T.unborn,
  "reserved-name": () => "Git reads @ as HEAD. Use another branch name.",
  "invalid-name": () => "Git does not accept this branch name.",
  "name-exists": (r) => `The branch ${shortRef(String(r.ref))} exists. Use another name.`,
  "config-in-include": (_, branch) => `An included configuration file sets branch.${branch}. Git cannot remove that setting here, so delete the branch in a terminal.`,
  "letter-case": (_, branch) => sharedFile("branch", branch),
  "current-branch": () => T.deleteCurrent,
  "other-worktree": (r) => (typeof r.operation === "string" ? T.operationHolds(String(r.worktree), r.operation) : T.otherWorktree(String(r.worktree))),
  "head-unresolved": (r) => `Git cannot read the HEAD of the worktree ${String(r.worktree)}, so Arbareto cannot tell which branch it holds. Fix or remove that worktree first.`,
  detached: () => T.detachedReason,
  unreadable: (_, __, [step, action] = SWITCH) => `Arbareto cannot read a path that the ${step} writes, so ${action} is unavailable.`,
  "index-flag": (r) => {
    const [first] = r.files as { path: string }[];
    const others = (r.files as unknown[]).length - 1 + (r.more as number);
    return `The stash would not keep your changes in ${visiblePath(pathText(first!.path))}${others === 0 ? "" : ` and ${others.toLocaleString("en-US")} more ${others === 1 ? "file" : "files"}`}, because Git marks ${others === 0 ? "this file" : "these files"} assume-unchanged. Clear that mark first.`;
  },
  // `limit` of `inTheWayCheck`: DISCARD_CHECK_PATHS counts files and their folders.
  limit: (_, __, [step, action] = SWITCH) => `The ${step} has too many paths for the check of untracked files, so ${action} is unavailable.`,
  path: (_, __, [step, action] = SWITCH) => `A path that the ${step} writes starts with a colon, so ${action} is unavailable.`,
};

/** The D15 text of a refused `reviewWorkbench` or `runWorkbench` response. `branch` is the short name of the branch in the request. An action other than the checkout with Discard gives its own `writer`. */
export function refusalText(response: BridgeResponse, branch: string, writer?: PathWriter): string {
  const r = isObject(response.result) ? response.result : {};
  const code = response.code ?? response.state;
  const stale = staleText(response);
  if (stale !== null) return stale;
  const inTheWay = inTheWayText(response, "switch");
  if (inTheWay !== null) return inTheWay;
  if (code === "CONFLICTED" && typeof r.unmerged === "number") return TEXTS.conflicted(r.unmerged);
  const reason = typeof r.reason === "string" ? r.reason : null;
  if (code === "WORKBENCH_UNAVAILABLE" && reason !== null && reason in REASONS) return REASONS[reason]!(r, branch, writer);
  if (response.state === "succeeded") return unknownFormText("The action");
  return `The action did not start: ${code}${reason === null ? "" : ` ${reason}`}.`;
}

export const OUTCOME = {
  switched: (branch: string) => `Switched to ${branch}.`,
  // Feature 010 plan.md D11 "Check out". `oid` is the short ID.
  detached: (oid: string) => `Checked out ${oid}. HEAD is detached.`,
  created: (branch: string) => `Created ${branch}.`,
  renamed: (branch: string) => `Renamed the branch to ${branch}.`,
  deleted: (branch: string) => `Deleted ${branch}.`,
  failed: (action: string, response: BridgeResponse) => staleText(response) ?? `${action} did not complete: ${response.code ?? response.state}.`,
};

/** Data-model §3 `stash.state` texts. */
export const STASH: Record<string, (oid: string) => string> = {
  "kept-conflicts": (oid) => `The stash ${shortId(oid)} stays, because its changes conflict. Resolve the files in the Conflicted list.`,
  "kept-failed-apply": (oid) => `Git did not reapply the stash ${shortId(oid)}. The stash stays.`,
  "kept-failed-checkout": (oid) => `Git did not switch. The stash ${shortId(oid)} stays.`,
  "kept-not-found": (oid) => `Arbareto did not find the stash ${shortId(oid)} in the stash list, so it stays.`,
  "kept-stash-changed": () => "The stash list changed during the switch, so Arbareto did not switch.",
};

// Feature 017 plan.md D12 G20, G31 to G36, G33a to G33e, G34a, G34b, G35a. A count of 1 takes the singular form (D12 note).
const branchCount = (n: number) => (n === 1 ? "1 branch" : `${n.toLocaleString("en-US")} branches`);
const stay = (m: number) => (m === 1 ? "1 branch stays." : `${m.toLocaleString("en-US")} branches stay.`);
const STOP_REASONS: Partial<Record<string, string>> = { moved: "it moved after the review", "step-failed": "Git could not delete it" };
export const MERGED = {
  item: (branch: string) => `Delete branches merged into ${branch}…`,
  title: (branch: string) => `Branches merged into ${branch}`,
  open: "Delete…",
  close: "Close",
  closePanel: "Close merged branches panel",
  reading: "Reading merged branches…",
  defaultOf: (remote: string) => `Default branch of ${remote}. Not checked.`,
  confirmTitle: (n: number) => `Delete ${branchCount(n)}?`,
  remotesStay: "The remote branches stay.",
  confirm: "Delete branches",
  running: "Deleting branches",
  noneChecked: "Check at least one branch.",
  none: (branch: string) => `No branch is merged into ${branch}.`,
  limit: "More than 1,000 branches are merged. Delete some in Git first.",
  deleted: (n: number) => `Deleted ${branchCount(n)}.`,
  progress: (i: number, n: number) => `Deleting branches: ${i.toLocaleString("en-US")} of ${n.toLocaleString("en-US")}`,
  headings: { deleted: "Deleted", failed: "Failed", untouched: "Untouched" },
  // G35 for contract `MergedFailed` reasons. A reason without a text shows its code.
  stopped: (branch: string, reason: string, m: number) => `Stopped at ${branch}: ${STOP_REASONS[reason] ?? reason}. ${stay(m)}`,
  moved: (branch: string) => `${branch} moved after the review. Git deleted nothing.`,
  canceled: (n: number, m: number) => `Stopped. Git deleted ${branchCount(n)}. ${stay(m)}`,
} as const;

// Feature 017 plan.md D12 G30, G50 to G55, G50a to G50e, G51a, G54a.
export const UPSTREAM = {
  item: "Set upstream…",
  title: (branch: string) => `Upstream of ${branch}`,
  current: "Current upstream",
  missing: "missing",
  filter: "Filter remote-tracking branches",
  none: (branch: string) => `${branch} has no upstream.`,
  reading: (branch: string) => `Reading the upstream of ${branch}…`,
  keys: (branch: string) => `Git writes branch.${branch}.remote and branch.${branch}.merge.`,
  set: "Set upstream",
  remove: "Remove upstream",
  setting: "Setting upstream",
  removing: "Removing upstream",
  close: "Close upstream panel",
  tracks: (branch: string, upstream: string) => `${branch} now tracks ${upstream}.`,
  removed: (branch: string) => `${branch} has no upstream now.`,
  stale: "The upstream changed after the review. Nothing changed.",
  empty: "No remote-tracking branch. Fetch first.",
  select: "Select a remote-tracking branch.",
  include: (branch: string) => `A Git config file outside this repository sets the upstream of ${branch}. Arbareto changes only the repository config file. Change the upstream in that file.`,
} as const;
