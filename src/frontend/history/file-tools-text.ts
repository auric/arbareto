// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 013 plan.md D12 texts. "(board n)" marks a text that an approved board draws. The other texts are plan proposals.
// Spec FR-013, FR-018, FR-020, FR-024, FR-025, FR-028, FR-033, FR-034, FR-038, FR-039, FR-042, FR-057, FR-062.

import { DIFFTOOL_FILES_PER_ACTION } from "../../contracts/limits";
import { NO_HISTORY } from "../changes/file-actions";
import { LIMITATION_TEXT } from "../changes/limitation-text";
import { staleText } from "../integrate/texts";
import { textOf } from "../state/history-view";

const count = new Intl.NumberFormat("en-US");

export const FILE_TOOL_TEXT = {
  // Refusals of the menu model and of the service (data-model §8).
  noDifftool: "Set a diff tool in Settings.", // board 13
  noDifference: "The versions are equal. Git opens no diff tool.", // board 13
  difftoolLimit: `Arbareto opens at most ${DIFFTOOL_FILES_PER_ACTION} diff tools at a time. Select fewer files.`,
  shallow: "This clone does not have the parent of this commit.",
  added: "This commit added the file. Its parent has no version.",
  deleted: "This commit deleted the file.",
  dangerousWorking: "Windows marks this file type as unsafe to open. Use Edit or Show in Explorer.", // board 14
  dangerousVersion: "Windows marks this file type as unsafe to open. Use Save as… to get a copy.",
  noEditVerb: "Windows has no edit program for this file type. Use Open with….", // board 14
  absent: "The working file does not exist.",
  folder: "This is a folder.",
  openPath: "Windows cannot open this path.",
  path: "This path name is not supported.",
  link: "This is a symbolic link or a junction. Arbareto does not open it.",
  name: "Windows cannot use this file name.",
  versionLimit: "This version is larger than 512 MiB.", // board 14
  saveLimit: "Arbareto saves at most 1,000 files and 2 GiB at a time.", // board 14
  exists: "These files exist already. Arbareto wrote nothing:", // board 14
  existsNoList: "Some target files exist already. Arbareto wrote nothing.", // approved 2026-12-14
  inRepository: "Save as does not write into this repository. Use Reset file to the version in this commit.",
  saveUnreadable: "Arbareto cannot check this folder. Pick another folder.",
  caseOnly: "Arbareto does not rename by letter case only.", // board 15
  samePath: "The new path equals the old path.",
  identity: "The file changed after the check.",
  staged: "Unstage the file first.",
  stashReadOnly: "Files of a stash entry are read-only.", // board 15 e
  oneFile: "Select one file for this action.",
  deadline: "Arbareto ended the diff tool after 4 hours. Changes that you did not save in the tool are lost.", // board 13
  // Rename dialog (board 15).
  renameTitle: "Rename / move",
  newPath: "New path",
  renameLine: "Staged and unstaged changes move with the file.",
  rename: "Rename",
  cancel: "Cancel",
  // Busy line in the status bar notice slot (approved by the user 2026-12-11).
  openingDifftool: "Opening the diff tool…",
  openingFile: "Opening the file…",
  copyingVersion: "Copying this version…",
} as const;

export const difftoolName = (name: string) => `The diff tool name ${name} is not valid. Change it in Settings.`;
export const unknownDifftool = (name: string) => `Git does not know the diff tool ${name}. Set its command in Settings.`;
export const saving = (n: number) => (n === 1 ? "Saving…" : `Saving ${count.format(n)} files…`);
/** Board 13: "<n> diff tools open", one: "1 diff tool open". */
export const difftoolsOpen = (n: number) => (n === 1 ? "1 diff tool open" : `${count.format(n)} diff tools open`);
export const targetExists = (path: string) => `${path} exists already.`; // board 15
export const targetTracked = (path: string) => `Git tracks ${path} already.`;
export const targetFolder = (path: string) => `A part of ${path} is not a folder.`;
export const targetName = (path: string) => `A part of ${path} is not a valid file name.`;
/** Board 14: the first 20 paths, then "and <m> more files.". */
export const moreFiles = (m: number) => `and ${count.format(m)} more ${m === 1 ? "file" : "files"}.`;
export const renamed = (from: string, to: string) => `Arbareto renamed ${from} to ${to}.`; // board 15
export const untracked = (path: string) => `Git no longer tracks ${path}. The file stays on disk. Commit to remove it from the repository.`; // board 15
export const saved = (n: number, file: string | null) => (n === 1 && file !== null ? `Arbareto saved ${file}.` : `Arbareto saved ${count.format(n)} files.`);
export const gitStopped = (tail: string) => `Git stopped: ${tail}.`;
/** Board 15 f: "<reason>" is one full sentence with its own period. */
export const indexOnly = (reason: string) => `The index moved. The file did not move: ${reason}`;
export const noMoveResult = (code: string) => `Arbareto got no move result (${code}).`; // board 15 f
export const wslMoveError = (error: string) => `WSL could not move the file (${error}).`; // board 15 f
export const bothNames = (from: string, to: string) => `The index moved. The file now has two names: ${from} and ${to}. Remove ${from} yourself.`; // board 15 f

// ---- Response texts (data-model §8 and §9). Null: the response shows no text. ----

type Response = { state: string; code?: string; result?: unknown };
const T = FILE_TOOL_TEXT;
const resultOf = (r: Response) => (typeof r.result === "object" && r.result !== null ? (r.result as Record<string, unknown>) : {});
/** The 004 fallback form for a response that has no D12 text: the item label and the contract code, then the reason. */
const fallback = (label: string, r: Response) => {
  const reason = resultOf(r).reason;
  return `${label} is unavailable: ${r.code ?? r.state}${typeof reason === "string" ? ` ${reason}` : ""}`;
};
// A function, not a constant: the import chain of `changes/file-actions` reaches this module, so `NO_HISTORY` can be uninitialized at load.
const support = (): Record<string, string> => ({
  shallow: T.shallow,
  added: T.added,
  deleted: T.deleted,
  submodule: LIMITATION_TEXT.submodule,
  link: LIMITATION_TEXT.symlink,
  "type-changed": LIMITATION_TEXT.type,
  untracked: NO_HISTORY,
  conflicted: LIMITATION_TEXT.state,
});

/** Plan D3 and D12: the text of an `openDifftool` end. */
export function difftoolText(r: Response, label: string): string | null {
  if (r.state === "succeeded" || r.state === "canceled") return null;
  const result = resultOf(r);
  if (r.code === "DEADLINE") return T.deadline;
  if (r.code === "GIT_FAILED" && typeof result.outputTail === "string") return gitStopped(result.outputTail);
  if (r.code === "WORKBENCH_UNAVAILABLE") {
    const reason = String(result.reason);
    const text = reason === "no-difftool" ? T.noDifftool : reason === "no-difference" ? T.noDifference : reason === "path" ? T.path : support()[reason];
    if (text !== undefined) return text;
  }
  return fallback(label, r);
}

/** Plan D12: the text of an `openFile` end. `dangerous` has one text for the working file and one for a version copy. */
export function openFileText(r: Response, label: string, version: "working" | "revision"): string | null {
  if (r.state === "succeeded" || r.state === "canceled") return null;
  if (r.code === "OUTPUT_LIMIT") return T.versionLimit;
  const reason = resultOf(r).reason;
  if (r.code === "UNKNOWN_TARGET" && reason === "path") return T.openPath;
  if (r.code === "WORKBENCH_UNAVAILABLE" && typeof reason === "string") {
    const text: string | undefined = {
      dangerous: version === "working" ? T.dangerousWorking : T.dangerousVersion,
      "no-edit-verb": T.noEditVerb,
      absent: T.absent,
      folder: T.folder,
      path: T.openPath,
      link: T.link,
      name: T.name,
      deleted: T.deleted,
      submodule: LIMITATION_TEXT.submodule,
    }[reason];
    if (text !== undefined) return text;
  }
  return fallback(label, r);
}

/** Plan D12: the text of a `saveFiles` end. `file` names the one saved file. `exists` gives the text, then the paths. */
export function saveText(r: Response, label: string, file: string | null): { text: string; paths?: string[] } | null {
  const result = resultOf(r);
  // Contract Δ7: a Cancel after `saveClose done` gives `canceled {saved}`, because the files exist.
  if ((r.state === "succeeded" || r.state === "canceled") && typeof result.saved === "number") return { text: saved(result.saved, file) };
  if (r.state === "succeeded" || r.state === "canceled") return null;
  if (r.code === "OUTPUT_LIMIT") return { text: T.saveLimit };
  if (r.code === "WORKBENCH_UNAVAILABLE" && result.reason === "exists" && Array.isArray(result.paths)) {
    const paths = result.paths.map((p) => textOf(String(p)));
    const more = typeof result.more === "number" && result.more > 0 ? [moreFiles(result.more)] : [];
    return { text: T.exists, paths: [...paths, ...more] };
  }
  if (r.code === "WORKBENCH_UNAVAILABLE" && typeof result.reason === "string") {
    const text: string | undefined = { "in-repository": T.inRepository, unreadable: T.saveUnreadable, name: T.name, path: T.path, deleted: T.deleted, submodule: LIMITATION_TEXT.submodule, link: LIMITATION_TEXT.symlink }[result.reason];
    if (text !== undefined) return { text };
  }
  return { text: fallback(label, r) };
}

const RENAME_REASONS = (to: string): Record<string, string> => ({
  "target-exists": targetExists(to),
  "target-tracked": targetTracked(to),
  "target-folder": targetFolder(to),
  "target-name": targetName(to),
  "case-only": T.caseOnly,
  "same-path": T.samePath,
  identity: T.identity,
  untracked: NO_HISTORY,
  link: LIMITATION_TEXT.symlink,
  submodule: LIMITATION_TEXT.submodule,
  "index-flag": LIMITATION_TEXT["index-flag"],
  absent: T.absent,
  path: T.path,
  staged: T.staged,
});
/** Plan D12: the refusal of a `rename-file` or `stop-tracking` review. `to` is the new path of a rename. */
export function reviewRefusal(r: Response, label: string, to = ""): string {
  const reason = resultOf(r).reason;
  const text = r.code === "WORKBENCH_UNAVAILABLE" && typeof reason === "string" ? RENAME_REASONS(to)[reason] : undefined;
  return text ?? staleText(r) ?? fallback(label, r);
}

/** Plan D12 and data-model §9: the result of a `rename-file` run. */
export function renameText(r: Response, label: string, from: string, to: string): string {
  const result = resultOf(r);
  if (r.state === "succeeded" && result.outcome === "renamed") return renamed(from, to);
  if (r.state === "succeeded" && result.outcome === "both-names") return bothNames(from, to);
  if (r.state === "succeeded" && result.outcome === "index-only") {
    if (typeof result.reason === "string") return indexOnly(RENAME_REASONS(to)[result.reason] ?? result.reason);
    if (typeof result.code === "string") return indexOnly(noMoveResult(result.code));
    if (typeof result.error === "string") return indexOnly(wslMoveError(result.error));
    // shortcut: no board draws the `hresult` form (plan.md "Open items"); this reuses the `code` form until a text is approved.
    if (typeof result.hresult === "number") return indexOnly(noMoveResult(`0x${result.hresult.toString(16).toUpperCase().padStart(8, "0")}`));
  }
  if (r.state === "succeeded" && result.outcome === "unchanged") return fallback(label, { state: "unchanged" });
  if (r.code === "GIT_FAILED" && typeof result.outputTail === "string") return gitStopped(result.outputTail);
  return staleText(r) ?? fallback(label, r);
}

/** Plan D12 and data-model §9: the result of a `stop-tracking` run. */
export function stopText(r: Response, label: string, path: string): string {
  const result = resultOf(r);
  if (r.state === "succeeded" && result.outcome === "untracked") return untracked(path);
  if (r.code === "GIT_FAILED" && typeof result.outputTail === "string") return gitStopped(result.outputTail);
  return staleText(r) ?? fallback(label, r);
}
