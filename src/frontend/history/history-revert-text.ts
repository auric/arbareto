// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { CommitChanges } from "../../contracts/envelope";
import { MULTI_FILE_ACTION_FILES } from "../../contracts/limits";
import type { BridgeResponse } from "../bridge";
import { pathText } from "../changes/file-actions";
import { formatCount } from "../changes/file-tree";
import { blockedBy, FOLDER_REASON, MORE_FILES, outcomeLine, REVERT_EXPIRED, REVERT_UNAVAILABLE, reviewRefusal, runRefusal } from "../changes/revert-text";

// Feature 012 plan.md D11 and spec FR-004, FR-009, FR-012, FR-015 to FR-019, FR-022 to FR-034, FR-036, FR-041, FR-045, FR-050 to FR-065.
// The user approved every text: boards 1 to 9 (T004) and the T066 review of 2026-12-03 (research.md R7 "User decisions (2026-12-03)").

export type FileAction = "history-revert-files" | "history-reset-files" | "history-cherry-pick-files" | "history-reset-to-commit-files";
export type LinesAction = "history-revert-lines" | "history-cherry-pick-lines";
export type HistoryAction = FileAction | LinesAction;
type Entry = CommitChanges["files"][number];

const files = (n: number) => `${formatCount(n)} files`;
const lineCount = (n: number) => (n === 1 ? "1 line" : `${formatCount(n)} lines`);

/** Plan D11 texts. */
export const APPROVED = {
  copyPath: "Copy path",
  revertItem: (n: number) => (n === 1 ? "Revert this commit's change…" : `Revert this commit's change in ${files(n)}…`),
  resetParentItem: (n: number) => (n === 1 ? "Reset file to the version before this commit…" : `Reset ${files(n)} to the version before this commit…`),
  revertHunkItem: "Revert hunk…",
  revertLinesItem: (n: number) => `Revert ${formatCount(n)} lines…`,
  revertLineItem: "Revert line…",
  revertTitle: (commit: string, n: number) => `Revert the change of ${commit} in ${files(n)}?`,
  revertTitleOne: (commit: string, file: string) => `Revert the change of ${commit} in ${file}?`,
  revertBody: "Arbareto removes this commit's change from each file, in the index and in the working file. Later changes and local edits stay. Arbareto stages the result.",
  revertButton: "Revert change",
  revertRenamed: (k: number) => (k === 1 ? "This commit renamed 1 of these files. Arbareto moves it back to its old path." : `This commit renamed ${formatCount(k)} of these files. Arbareto moves them back to their old paths.`),
  revertAdded: (k: number) => (k === 1 ? "This commit added 1 of these files. Arbareto deletes it." : `This commit added ${formatCount(k)} of these files. Arbareto deletes them.`),
  revertDeleted: (k: number) => (k === 1 ? "This commit deleted 1 of these files. Arbareto restores it." : `This commit deleted ${formatCount(k)} of these files. Arbareto restores them.`),
  resetTitle: (commit: string, n: number) => `Reset ${files(n)} to the version before ${commit}?`,
  resetTitleOne: (file: string, commit: string) => `Reset ${file} to the version before ${commit}?`,
  resetBody: "Arbareto sets each file to its version before this commit, in the index and in the working file.",
  resetButton: "Reset files",
  resetButtonOne: "Reset file",
  localList: "These files have staged or unstaged changes. They are lost:",
  laterList: "These files changed after this commit. The later changes are lost:",
  resetAdded: (k: number) => (k === 1 ? "1 of these files did not exist before this commit. Arbareto deletes it." : `${formatCount(k)} of these files did not exist before this commit. Arbareto deletes them.`),
  linesTitle: (n: number, commit: string, file: string) => `Revert ${lineCount(n)} of ${commit} in ${file}?`,
  linesButton: "Revert lines",
  linesBody: "Arbareto removes this change from the index and from the working file. Later changes and local edits stay.",
  hunkTitle: (commit: string, file: string) => `Revert this hunk of ${commit} in ${file}?`,
  hunkButton: "Revert hunk",
  lineButton: "Revert line",
  parent: (i: number, short: string) => `Parent ${i} ${short}`,
  outside: "This commit is not in the history of the current branch.",
  moreFiles: MORE_FILES,
  // Refusals. A refusal that the review finds in the Git state says "Arbareto changed nothing." before its remedy.
  overlap: (file: string) => `${file} has later changes or local edits at or next to this change. Arbareto changed nothing. Use Reset file to the version before this commit, or edit the file by hand.`,
  overlapAdded: (file: string) => `${file} changed after this commit. Arbareto changed nothing. Use Reset file to the version before this commit.`,
  binary: (file: string) => `${file} is a binary file that changed after this commit. Arbareto changed nothing. Use Reset file to the version before this commit.`,
  cannotMerge: (file: string) => `Git cannot merge the later changes in ${file}. Arbareto changed nothing. Use Reset file to the version before this commit.`,
  notTracked: (file: string) => `${file} is not in the index now. Arbareto changed nothing.`,
  renameUnstaged: (file: string) => `${file} has unstaged changes. Arbareto does not move a renamed file with unstaged changes. Arbareto changed nothing.`,
  mergeAttribute: (file: string) => `${file} has a merge attribute. Arbareto changed nothing. Use git revert in a terminal.`,
  mergeRenormalize: "This repository sets merge.renormalize. Arbareto changed nothing. Use git revert in a terminal.",
  nestedRepository: (file: string) => `A folder on the path of ${file} holds another Git repository. Arbareto does not write into it. Arbareto changed nothing.`,
  shallow: "This clone does not have the parent of this commit. Arbareto changed nothing. Fetch the full history, then try again.",
  nothingOne: (file: string) => `${file} does not hold this change. Arbareto changed nothing.`,
  nothingMany: "The files do not hold this commit's change. Arbareto changed nothing.",
  linesNewFile: "Arbareto does not revert lines of a file that this commit added. Revert the whole file.",
  linesDeletedFile: "Arbareto does not revert lines of a file that this commit deleted. Revert the whole file.",
  linesRename: "Arbareto does not revert lines of a file that this commit renamed. Revert the whole file.",
  inTheWay: (path: string) => `Something that Git does not track exists at ${path}. Arbareto changed nothing.`,
  noHunk: "No hunk is selected.",
  limit: `Arbareto changes at most ${formatCount(MULTI_FILE_ACTION_FILES)} files at a time. Select fewer files.`,
  resetNothingOne: (file: string) => `${file} already equals its version before this commit. Arbareto changed nothing.`,
  resetNothingMany: "The files already equal their version before this commit. Arbareto changed nothing.",
  folderPick: "Arbareto does not cherry-pick a folder. Select its files.",
  folderReset: "Arbareto does not reset a folder. Select its files.",
  // Results.
  revertResult: (commit: string, target: string) => `Arbareto reverted the change of ${commit} in ${target}.`,
  resetResult: (target: string, commit: string) => `Arbareto reset ${target} to the version before ${commit}.`,
  hunkResult: (commit: string, file: string) => `Arbareto reverted a hunk of ${commit} in ${file}.`,
  linesResult: (n: number, commit: string, file: string) => `Arbareto reverted ${lineCount(n)} of ${commit} in ${file}.`,
  // Forward texts (spec FR-053 to FR-065).
  pickItem: (n: number) => (n === 1 ? "Cherry-pick this commit's change…" : `Cherry-pick this commit's change to ${files(n)}…`),
  resetCommitItem: (n: number) => (n === 1 ? "Reset file to the version in this commit…" : `Reset ${files(n)} to the version in this commit…`),
  pickHunkItem: "Cherry-pick hunk…",
  pickLinesItem: (n: number) => (n === 1 ? "Cherry-pick line…" : `Cherry-pick ${formatCount(n)} lines…`),
  pickTitle: (commit: string, target: string) => `Cherry-pick the change of ${commit} to ${target}?`,
  pickBody: "Arbareto applies this commit's change to each file, in the index and in the working file. Other changes and local edits stay. Arbareto stages the result.",
  pickButton: "Cherry-pick change",
  pickAdded: (k: number) => (k === 1 ? "This commit added 1 of these files. Arbareto creates it." : `This commit added ${formatCount(k)} of these files. Arbareto creates them.`),
  pickDeleted: (k: number) => (k === 1 ? "This commit deleted 1 of these files. Arbareto deletes it." : `This commit deleted ${formatCount(k)} of these files. Arbareto deletes them.`),
  pickRenamed: (k: number) => (k === 1 ? "This commit renamed 1 of these files. Arbareto moves it to its new path." : `This commit renamed ${formatCount(k)} of these files. Arbareto moves them to their new paths.`),
  inside: "This commit is already in the history of the current branch.",
  pickHunkTitle: (commit: string, file: string) => `Cherry-pick this hunk of ${commit} to ${file}?`,
  pickHunkButton: "Cherry-pick hunk",
  pickLinesTitle: (n: number, commit: string, file: string) => `Cherry-pick ${lineCount(n)} of ${commit} to ${file}?`,
  pickLinesButton: (n: number) => (n === 1 ? "Cherry-pick line" : "Cherry-pick lines"),
  pickLinesBody: "Arbareto applies this change to the index and to the working file. Other changes and local edits stay.",
  resetCommitTitle: (commit: string, target: string) => `Reset ${target} to the version in ${commit}?`,
  resetCommitBody: "Arbareto sets each file to its version in this commit, in the index and in the working file. All other changes to these files are lost.",
  resetCommitDeleted: (k: number) => (k === 1 ? "This commit deleted 1 of these files. Arbareto deletes it." : `This commit deleted ${formatCount(k)} of these files. Arbareto deletes them.`),
  resetCommitRenamed: (k: number) => (k === 1 ? "This commit renamed 1 of these files. Arbareto writes only the new path. The old path stays." : `This commit renamed ${formatCount(k)} of these files. Arbareto writes only the new paths. The old paths stay.`),
  pickOverlap: (file: string) => `${file} has other changes at or next to this change. Arbareto changed nothing. Use Reset file to the version in this commit, or edit the file by hand.`,
  pickOverlapAdded: (file: string) => `${file} exists with other content. Arbareto changed nothing. Use Reset file to the version in this commit.`,
  pickOverlapDeleted: (file: string) => `${file} differs from its version before this commit. Arbareto changed nothing. Use Reset file to the version in this commit.`,
  pickBinary: (file: string) => `${file} is a binary file that differs from its version before this commit. Arbareto changed nothing. Use Reset file to the version in this commit.`,
  pickCannotMerge: (file: string) => `Git cannot merge this change into ${file}. Arbareto changed nothing. Use Reset file to the version in this commit.`,
  pickNothingOne: (file: string) => `${file} already holds this change. Arbareto changed nothing.`,
  pickNothingMany: "The files already hold this commit's change. Arbareto changed nothing.",
  resetCommitNothingOne: (file: string) => `${file} already equals its version in this commit. Arbareto changed nothing.`,
  resetCommitNothingMany: "The files already equal their version in this commit. Arbareto changed nothing.",
  pickMergeAttribute: (file: string) => `${file} has a merge attribute. Arbareto changed nothing. Use git cherry-pick in a terminal.`,
  pickMergeRenormalize: "This repository sets merge.renormalize. Arbareto changed nothing. Use git cherry-pick in a terminal.",
  pickLinesNewFile: "Arbareto does not cherry-pick lines of a file that this commit added. Cherry-pick the whole file.",
  pickLinesDeletedFile: "Arbareto does not cherry-pick lines of a file that this commit deleted. Cherry-pick the whole file.",
  pickLinesRename: "Arbareto does not cherry-pick lines of a file that this commit renamed. Cherry-pick the whole file.",
  pickResult: (commit: string, target: string) => `Arbareto applied the change of ${commit} to ${target}.`,
  pickHunkResult: (commit: string, file: string) => `Arbareto applied a hunk of ${commit} to ${file}.`,
  pickLinesResult: (n: number, commit: string, file: string) => `Arbareto applied ${lineCount(n)} of ${commit} to ${file}.`,
  resetCommitResult: (target: string, commit: string) => `Arbareto reset ${target} to the version in ${commit}.`,
  // Run and expiry texts of actions 2 to 4 and of forward lines. The revert actions keep the 008 texts.
  pickRunning: "Cherry-picking…",
  resetRunning: "Resetting…",
  pickExpired: "The review expired. Arbareto changed nothing. Select Cherry-pick again.",
  resetExpired: "The review expired. Arbareto changed nothing. Select Reset again.",
} as const;

/** 001 plan.md "History graph design": a short ID is the first 12 hex digits. */
export const shortId = (oid: string) => oid.slice(0, 12);
const forward = (action: HistoryAction) => action === "history-cherry-pick-files" || action === "history-reset-to-commit-files" || action === "history-cherry-pick-lines";
const picks = (action: HistoryAction) => action === "history-cherry-pick-files" || action === "history-cherry-pick-lines";
const resets = (action: HistoryAction) => action === "history-reset-files" || action === "history-reset-to-commit-files";
/** The running text of a run, or null for the 008 revert progress texts. */
export const runningText = (action: HistoryAction): string | null => (picks(action) ? APPROVED.pickRunning : resets(action) ? APPROVED.resetRunning : null);
const expiredText = (action: HistoryAction) => (picks(action) ? APPROVED.pickExpired : resets(action) ? APPROVED.resetExpired : REVERT_EXPIRED);
/** Plan D11: the heading of a refused review names the action kind, not the item label. */
export const unavailableText = (action: HistoryAction) => REVERT_UNAVAILABLE(picks(action) ? "Cherry-pick" : resets(action) ? "Reset" : "Revert");

/** Spec FR-022, FR-028, FR-061, FR-065: the row menu label of a file action for `n` target files. */
export function fileItem(action: FileAction, n: number): string {
  if (action === "history-revert-files") return APPROVED.revertItem(n);
  if (action === "history-reset-files") return APPROVED.resetParentItem(n);
  if (action === "history-cherry-pick-files") return APPROVED.pickItem(n);
  return APPROVED.resetCommitItem(n);
}
/** Spec FR-030 and FR-062: a hunk item. `lines` null names the whole hunk. */
export function hunkItem(action: LinesAction, lines: number | null): string {
  if (action === "history-revert-lines") return lines === null ? APPROVED.revertHunkItem : lines === 1 ? APPROVED.revertLineItem : APPROVED.revertLinesItem(lines);
  return lines === null ? APPROVED.pickHunkItem : APPROVED.pickLinesItem(lines);
}
/** Spec FR-045: the folder reason of each key. R keeps the 008 text. */
export function folderReason(action: FileAction): string {
  if (action === "history-revert-files") return FOLDER_REASON;
  return action === "history-cherry-pick-files" ? APPROVED.folderPick : APPROVED.folderReset;
}
/** Spec FR-032 and FR-062: the hunk reason of a file that this commit added, deleted, or renamed, else null. */
export function linesStatusReason(action: LinesAction, status: Entry["status"]): string | null {
  const pick = action === "history-cherry-pick-lines";
  if (status === "added") return pick ? APPROVED.pickLinesNewFile : APPROVED.linesNewFile;
  if (status === "deleted") return pick ? APPROVED.pickLinesDeletedFile : APPROVED.linesDeletedFile;
  if (status === "renamed") return pick ? APPROVED.pickLinesRename : APPROVED.linesRename;
  return null;
}

// ---- Modals ----

type Historic = { commit: string; base: string; parent: number | null; outside: boolean };
type Paths = { count: number; paths: string[] };
export type FilesPlan = Historic & Paths & { added?: number; deleted?: number; renamed: number; unchanged?: number; local?: Paths; later?: Paths };
export type LinesPlan = Historic & { fileBytes: string; lines: number | null };
export type ConfirmTexts = { title: string; body: string; button: string; parent: string | null; lists: { heading: string | null; paths: string[]; more: string | null }[]; notices: string[] };

const moreOf = (p: Paths) => (p.count > p.paths.length ? APPROVED.moreFiles(p.count - p.paths.length) : null);
// Spec FR-004: the "not in the history" line for actions 1, 2, and 4 and revert lines; the "already in the history" line for action 3 and forward lines.
const historyLine = (action: HistoryAction, outside: boolean) =>
  action === "history-cherry-pick-files" || action === "history-cherry-pick-lines" ? (outside ? [] : [APPROVED.inside]) : outside ? [APPROVED.outside] : [];
const parentLine = (plan: Historic) => (plan.parent === null ? null : APPROVED.parent(plan.parent, shortId(plan.base)));

/** Plan D11 modal texts of a files plan. `display` gives the shown path of a plan path (a rename names both paths, spec FR-027). */
export function filesConfirm(action: FileAction, plan: FilesPlan, display: (path: string) => string): ConfirmTexts {
  const commit = shortId(plan.commit);
  const one = plan.count === 1;
  const target = one ? display(plan.paths[0]!) : files(plan.count);
  const list = (heading: string | null, p: Paths) => ({ heading, paths: p.paths.map(display), more: moreOf(p) });
  const k = (n: number | undefined, text: (k: number) => string) => (n === undefined || n === 0 ? [] : [text(n)]);
  const lists = [list(null, plan)];
  let title: string, body: string, button: string, notices: string[];
  if (action === "history-revert-files") {
    title = one ? APPROVED.revertTitleOne(commit, target) : APPROVED.revertTitle(commit, plan.count);
    [body, button] = [APPROVED.revertBody, APPROVED.revertButton];
    notices = [...k(plan.added, APPROVED.revertAdded), ...k(plan.deleted, APPROVED.revertDeleted), ...k(plan.renamed, APPROVED.revertRenamed)];
  } else if (action === "history-reset-files") {
    title = one ? APPROVED.resetTitleOne(target, commit) : APPROVED.resetTitle(commit, plan.count);
    [body, button] = [APPROVED.resetBody, one ? APPROVED.resetButtonOne : APPROVED.resetButton];
    if (plan.local !== undefined && plan.local.count > 0) lists.push(list(APPROVED.localList, plan.local));
    if (plan.later !== undefined && plan.later.count > 0) lists.push(list(APPROVED.laterList, plan.later));
    notices = k((plan.added ?? 0) + plan.renamed, APPROVED.resetAdded);
  } else if (action === "history-cherry-pick-files") {
    title = APPROVED.pickTitle(commit, target);
    [body, button] = [APPROVED.pickBody, APPROVED.pickButton];
    notices = [...k(plan.added, APPROVED.pickAdded), ...k(plan.deleted, APPROVED.pickDeleted), ...k(plan.renamed, APPROVED.pickRenamed)];
  } else {
    title = APPROVED.resetCommitTitle(commit, target);
    [body, button] = [APPROVED.resetCommitBody, one ? APPROVED.resetButtonOne : APPROVED.resetButton];
    if (plan.local !== undefined && plan.local.count > 0) lists.push(list(APPROVED.localList, plan.local));
    notices = [...k(plan.deleted, APPROVED.resetCommitDeleted), ...k(plan.renamed, APPROVED.resetCommitRenamed)];
  }
  return { title, body, button, parent: parentLine(plan), lists, notices: [...notices, ...historyLine(action, plan.outside)] };
}

/** Spec FR-033 and FR-062: the modal texts of a hunk or lines plan. */
export function linesConfirm(action: LinesAction, plan: LinesPlan): ConfirmTexts {
  const commit = shortId(plan.commit);
  const file = pathText(plan.fileBytes);
  const n = plan.lines;
  const pick = action === "history-cherry-pick-lines";
  const title = pick ? (n === null ? APPROVED.pickHunkTitle(commit, file) : APPROVED.pickLinesTitle(n, commit, file)) : n === null ? APPROVED.hunkTitle(commit, file) : APPROVED.linesTitle(n, commit, file);
  const button = pick ? (n === null ? APPROVED.pickHunkButton : APPROVED.pickLinesButton(n)) : n === null ? APPROVED.hunkButton : n === 1 ? APPROVED.lineButton : APPROVED.linesButton;
  return { title, body: pick ? APPROVED.pickLinesBody : APPROVED.linesBody, button, parent: parentLine(plan), lists: [], notices: historyLine(action, plan.outside) };
}

// ---- Refusals and results ----

/** The listing facts that the texts need: the shown path and the status of a path, by path bytes (new and old path of a rename). */
export type Listing = { byPath: ReadonlyMap<string, Entry>; byId: ReadonlyMap<number, Entry> };
export function listingOf(entries: readonly Entry[]): Listing {
  const byPath = new Map<string, Entry>();
  for (const e of entries) {
    byPath.set(e.pathBytes, e);
    if (e.oldPathBytes !== undefined) byPath.set(e.oldPathBytes, e);
  }
  return { byPath, byId: new Map(entries.map((e) => [e.fileId, e])) };
}

// The 012 reasons whose text names its file, so a line of several files adds no path prefix.
const NAMES_FILE: ReadonlySet<string> = new Set(["overlap", "binary", "cannot-merge", "not-tracked", "unstaged-changes", "merge-attribute", "nested-repository", "in-the-way"]);

/** Plan D11: the 012 text of a refusal reason, or undefined for the 008 and 001 texts. `file` is the shown path. `status` is the listing status of the file. */
export function historyReason(action: HistoryAction, reason: string, file: string, status: Entry["status"] | undefined, several: boolean): string | undefined {
  const fwd = forward(action);
  const reset = action === "history-reset-files" || action === "history-reset-to-commit-files";
  const pick = action === "history-cherry-pick-files" || action === "history-cherry-pick-lines";
  switch (reason) {
    case "overlap":
      if (pick) return status === "added" ? APPROVED.pickOverlapAdded(file) : status === "deleted" ? APPROVED.pickOverlapDeleted(file) : APPROVED.pickOverlap(file);
      return status === "added" && action === "history-revert-files" ? APPROVED.overlapAdded(file) : APPROVED.overlap(file);
    case "binary":
      return pick ? APPROVED.pickBinary(file) : APPROVED.binary(file);
    case "cannot-merge":
      return pick ? APPROVED.pickCannotMerge(file) : APPROVED.cannotMerge(file);
    case "not-tracked":
      return APPROVED.notTracked(file);
    case "unstaged-changes":
      // Spec FR-018 and FR-058: the rename rule of actions 1 and 3. Other actions keep the 008 text.
      return status === "renamed" && (action === "history-revert-files" || action === "history-cherry-pick-files") ? APPROVED.renameUnstaged(file) : undefined;
    case "merge-attribute":
      return pick ? APPROVED.pickMergeAttribute(file) : APPROVED.mergeAttribute(file);
    case "merge-renormalize":
      return pick ? APPROVED.pickMergeRenormalize : APPROVED.mergeRenormalize;
    case "nested-repository":
      return APPROVED.nestedRepository(file);
    case "shallow":
      return APPROVED.shallow;
    case "in-the-way":
      return APPROVED.inTheWay(file);
    case "limit":
      return APPROVED.limit;
    case "new-file":
    case "deleted-file":
    case "rename":
      if (action !== "history-revert-lines" && action !== "history-cherry-pick-lines") return undefined;
      return linesStatusReason(action, reason === "new-file" ? "added" : reason === "deleted-file" ? "deleted" : "renamed") ?? undefined;
    case "nothing-to-revert":
      if (reset) return action === "history-reset-files" ? (several ? APPROVED.resetNothingMany : APPROVED.resetNothingOne(file)) : several ? APPROVED.resetCommitNothingMany : APPROVED.resetCommitNothingOne(file);
      if (fwd) return several ? APPROVED.pickNothingMany : APPROVED.pickNothingOne(file);
      return several ? APPROVED.nothingMany : APPROVED.nothingOne(file);
  }
  return undefined;
}

type Refusal = { reason?: unknown; files?: { path: string; reason: string }[]; more?: unknown; remedy?: { text?: unknown } };

/**
 * Spec FR-034 and plan D11: the status-area lines of a refused review. `only` is the target file of a one-file action, else null.
 * A file reason lists the first 20 refused files. Every other refusal gives one line.
 */
export function historyRefusal(action: HistoryAction, response: BridgeResponse, listing: Listing, only: Entry | null): string[] {
  const r = (response.result ?? {}) as Refusal;
  const several = only === null;
  const shown = (path: string) => pathText(listing.byPath.get(path)?.pathBytes ?? path);
  const status = (path: string) => listing.byPath.get(path)?.status;
  if (typeof r.remedy?.text !== "string" && Array.isArray(r.files) && r.files.length > 0) {
    if (r.files.length === 1 && only !== null) return [historyReason(action, r.files[0]!.reason, shown(r.files[0]!.path), status(r.files[0]!.path), false) ?? reviewRefusal(response, shown(r.files[0]!.path), false)];
    const lines = r.files.map((f) => {
      const text = historyReason(action, f.reason, shown(f.path), status(f.path), false);
      return text === undefined ? blockedBy(shown(f.path), f.reason) : NAMES_FILE.has(f.reason) ? text : `${shown(f.path)}: ${text}`;
    });
    return typeof r.more === "number" && r.more > 0 ? [...lines, MORE_FILES(r.more)] : lines;
  }
  const file = only === null ? "" : pathText(only.pathBytes);
  if (typeof r.remedy?.text !== "string" && typeof r.reason === "string") {
    const text = historyReason(action, r.reason, file, only?.status, several);
    if (text !== undefined) return [text];
  }
  return [reviewRefusal(response, file, action === "history-revert-lines" || action === "history-cherry-pick-lines")];
}

/** Spec FR-041: the success text of a files run. `target` is the file of a one-file run, else null. */
function filesSuccess(action: FileAction, commit: string, n: number, target: string | null): string {
  const what = target ?? files(n);
  if (action === "history-revert-files") return APPROVED.revertResult(commit, what);
  if (action === "history-reset-files") return APPROVED.resetResult(what, commit);
  if (action === "history-cherry-pick-files") return APPROVED.pickResult(commit, what);
  return APPROVED.resetCommitResult(what, commit);
}

type FileOutcome = { fileId: number; outcome: string; code?: string; reason?: string };
type Run = { counts: Record<string, number>; files: FileOutcome[]; index: string };
const isRun = (result: unknown): result is Run => typeof result === "object" && result !== null && typeof (result as { counts?: unknown }).counts === "object" && Array.isArray((result as { files?: unknown }).files);
// Feature 008 plan D11 `REVERT_COUNTS`, in the FR-039 order.
const COUNT_PART: [string, string][] = [
  ["reverted", "reverted"],
  ["unstaged-only", "unstaged only"],
  ["not-changed", "not changed"],
  ["changed-outside", "changed outside Arbareto"],
  ["not-started", "not started"],
];
const fileCount = (n: number) => (n === 1 ? "1 file" : files(n));

/** Spec FR-040 and FR-041: the status line and the status-area lines of a files run. Undefined keeps the 001 coded line. */
export function historyFilesOutcome(action: FileAction, response: BridgeResponse, commit: string, fileIds: readonly number[], listing: Listing): { text: string; lines: string[] } | undefined {
  if (response.code === "APPROVAL_EXPIRED") return { text: expiredText(action), lines: [] };
  const only = fileIds.length === 1 ? listing.byId.get(fileIds[0]!) : undefined;
  const target = only === undefined ? null : pathText(only.pathBytes);
  const refused = runRefusal(response, target, false);
  if (refused !== undefined) return { text: refused, lines: [] };
  const result = response.result;
  if (!isRun(result)) return undefined;
  const sum = COUNT_PART.reduce((total, [outcome]) => total + (result.counts[outcome] ?? 0), 0);
  if (response.state === "succeeded" && result.counts.reverted === sum) return { text: filesSuccess(action, shortId(commit), sum, sum === 1 ? target : null), lines: [] };
  // Plan D11: the count of done files uses the word of the action.
  const done = picks(action) ? "applied" : resets(action) ? "reset" : "reverted";
  const text = COUNT_PART.flatMap(([outcome, word]) => (!result.counts[outcome] ? [] : [`${fileCount(result.counts[outcome]!)} ${outcome === "reverted" ? done : word}.`])).join(" ");
  const lines = result.files.map((o) => outcomeLine(pathText(listing.byId.get(o.fileId)?.pathBytes ?? ""), { ...o, entryId: String(o.fileId) } as Parameters<typeof outcomeLine>[1], false));
  const more = sum - (result.counts.reverted ?? 0) - result.files.length;
  return { text, lines: more > 0 ? [...lines, MORE_FILES(more)] : lines };
}

/** Spec FR-041: the status line of a hunk or lines run. Undefined keeps the 001 coded line. */
export function historyLinesOutcome(action: LinesAction, response: BridgeResponse, plan: LinesPlan): string | undefined {
  const file = pathText(plan.fileBytes);
  if (response.code === "APPROVAL_EXPIRED") return expiredText(action);
  const refused = runRefusal(response, file, plan.lines !== null);
  if (refused !== undefined) return refused;
  const result = response.result;
  if (!isRun(result)) return undefined;
  const commit = shortId(plan.commit);
  const pick = action === "history-cherry-pick-lines";
  if (result.counts.reverted === 1 && response.state === "succeeded") {
    if (plan.lines === null) return pick ? APPROVED.pickHunkResult(commit, file) : APPROVED.hunkResult(commit, file);
    return pick ? APPROVED.pickLinesResult(plan.lines, commit, file) : APPROVED.linesResult(plan.lines, commit, file);
  }
  const o = result.files[0];
  return o === undefined ? undefined : outcomeLine(file, { ...o, entryId: String(o.fileId) } as Parameters<typeof outcomeLine>[1], plan.lines !== null);
}
