// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { SubmoduleManageReason } from "../../contracts/submodules";

// Feature 025 plan.md "Texts". Every visible 025 text comes from this file.

export const S = {
  addButton: "Add submodule",
  addMenu: "Add submodule…",
  syncMenu: "Synchronize submodule URLs…",
  rowInit: "Initialize…",
  rowSync: "Synchronize URL…",
  rowRemove: "Remove submodule…",
  addTitle: "Add submodule",
  fieldUrl: "URL",
  fieldPath: "Path",
  fieldBranch: "Branch (optional)",
  addConfirm: "Add",
  needUrl: "Enter a URL.",
  needPath: "Enter a path.",
  urlRelative: "Git resolves this URL from the remote of the current branch.",
  adding: (path: string) => `Adding submodule ${path}…`,
  added: (path: string) => `Added submodule ${path}. Commit the change to finish.`,
  addFailed: (path: string, code: number) => `Arbareto could not add the submodule ${path}. Git exit code ${code}.`,
  addCancelled: "Arbareto stopped the add. Git changed some parts.",
  partsFound: (list: readonly string[]) => `Arbareto found: ${list.join(", ")}.`,
  partStored: (folder: string) => `the stored repository ${folder}`,
  partFolder: (path: string) => `the folder ${path}`,
  partSection: "the .gitmodules section",
  partIndex: "the index entry",
  partSettings: "the repository settings entry",
  leftoversMenu: "Remove leftovers…",
  leftoversTitle: "Remove the leftovers of the add?",
  leftoversBody: "Arbareto moves these folders to the Recycle Bin:",
  leftoversBodyWsl: "Arbareto deletes these folders:",
  leftoversCount: (folder: string, n: number) => `${folder} (${count(n, "file", "files")})`,
  wslNoBin: "Files in a WSL distro have no Recycle Bin.",
  leftoversConfirm: "Remove leftovers",
  leftoversRunning: "Removing the leftovers of the add…",
  leftoversDone: "Arbareto removed the leftovers.",
  leftoversPartly: "Arbareto did not remove all leftovers.",
  leftoversKept: (list: readonly string[]) => `These parts stay: ${list.join(", ")}.`,
  removeTitle: (path: string) => `Remove submodule ${path}?`,
  removeFolder: (path: string) => `Delete the folder ${path}.`,
  removeIndex: "Remove the submodule from the index and from .gitmodules. Git stages both changes.",
  removeSettings: "Remove the submodule settings from the repository settings.",
  removeStoredStays: (folder: string) => `The stored repository ${folder} stays. Arbareto does not delete it.`,
  removeIgnored: (n: number) => `Remove also deletes ${count(n, "ignored file", "ignored files")} in the submodule folder.`,
  moreFiles: (m: number) => `and ${count(m, "more file", "more files")}.`,
  removeConfirm: "Remove submodule",
  removing: (path: string, i: number, n: number) => `Removing submodule ${path}: step ${i} of ${n}…`,
  removed: (path: string) => `Removed submodule ${path}. Commit the change to finish.`,
  stepNames: { 1: "Deinitialize", 2: "Remove from the index and .gitmodules", 3: "Remove the settings" } as Record<number, string>,
  stepStates: { done: "Done", "not-done": "Not done", unknown: "Unknown" } as const,
  removeIncomplete: "Arbareto did not finish the removal. Run the commands for the open steps.",
  syncTitle: "Synchronize submodule URLs?",
  syncRowTitle: (path: string) => `Synchronize the URL of ${path}?`,
  syncBody: "Git writes these URLs into the repository settings and into the remote of each checked-out submodule.",
  syncSame: "No change.",
  syncRelative: "Git resolves this URL from the remote of the current branch.",
  syncInactive: "Git skips this submodule because it is not active.",
  syncConfirm: "Synchronize",
  syncing: "Synchronizing submodule URLs…",
  synced: (n: number) => `Git changed ${count(n, "URL", "URLs")}.`,
  syncedNone: "Git changed no URL.",
  initTitle: (path: string) => `Initialize submodule ${path}?`,
  initBody: "Git writes these settings:",
  initValues: (name: string, url: string, update: string | null) => [`submodule.${name}.active = true`, `submodule.${name}.url = ${url}`, ...(update === null ? [] : [`submodule.${name}.update = ${update}`])],
  initConfirm: "Initialize",
  initialized: (path: string) => `Initialized submodule ${path}. Select Update to check it out.`,
  initializing: (path: string) => `Initializing submodule ${path}…`,
  notActive: "This submodule is not active. Select Initialize, then Update.",
  isActive: "This submodule is active. Select Update to check it out.",
  noUrl: "no URL",
  cancel: "Cancel",
  checking: "Arbareto reads the Git facts.",
  dangerGroup: "Remove from the repository",
  progressPercent: (n: number) => `${n}%`,
  addPanelClose: "Close the Add submodule panel",
} as const;

const num = (n: number) => n.toLocaleString("en-US");
const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${num(n)} ${many}`);

/** `syncRow`: "<path>: .gitmodules <url>, settings <url>, <syncRemote>". The `<syncRemote>` part shows only for a row with a remote. */
export function syncRowText(row: { path: string; urlModules: string | null; urlSettings: string | null; remote: { name: string; url: string | null } | null }): string {
  const parts = [`.gitmodules ${row.urlModules ?? S.noUrl}`, `settings ${row.urlSettings ?? S.noUrl}`];
  if (row.remote !== null) parts.push(`remote ${row.remote.name} ${row.remote.url ?? S.noUrl}`);
  return `${row.path}: ${parts.join(", ")}`;
}

/** `syncChange`, and the M6 form "<path>, remote <name>: <old> → <new>" for a submodule remote (decision 2026-12-11). */
export const syncChangeText = (c: { path: string; where: "settings" | "remote"; remote?: string; old: string | null; new: string | null }) =>
  `${c.where === "remote" && c.remote !== undefined ? `${c.path}, remote ${c.remote}` : c.path}: ${c.old ?? S.noUrl} → ${c.new ?? S.noUrl}`;

/** The fields of a `SubmoduleManageRefusal` value (contract Δ3). */
export type ManageRefusal = { reason: SubmoduleManageReason; path?: string; name?: string; count?: number; part?: string; folder?: string; branch?: string };

/**
 * The plan.md "Texts" row of a 025 refusal reason. `row` is the path and the `.gitmodules` name of the row that the action names.
 * Null: no approved text, or a value that the text needs is absent. The caller then shows the coded form.
 */
export function manageRefusalText(r: ManageRefusal, row: { path: string; name: string | null } | null): string | null {
  const path = r.path ?? row?.path;
  switch (r.reason) {
    case "url-control":
      return "The URL has a control character.";
    case "url-option":
      return 'The URL must not start with "-".';
    case "url-password":
      return "Remove the password from the URL. Git writes the URL into .gitmodules.";
    case "url-user-info":
      return "Remove the user name from the URL. Git writes the URL into .gitmodules. Your credential helper keeps the sign-in.";
    case "path":
      return 'Use a relative path with "/" between the folder names. ".", "..", and ".git" are not allowed.';
    case "path-name":
      return r.part === undefined ? null : `"${r.part}" is not a valid file name.`;
    case "path-link":
      return "A part of this path is a link or a junction.";
    case "branch":
      return "Git does not accept this branch name.";
    case "gitmodules-changed":
      return "Stage or revert the change to .gitmodules first.";
    case "tracked":
      return "Git tracks files at this path.";
    case "inside-submodule":
      return r.path === undefined ? null : `This path is inside the submodule ${r.path}.`;
    case "ignored":
      return "Git ignores this path. Change the ignore rules or use another path.";
    case "folder-not-empty":
      return path === undefined ? null : `The folder ${path} is not empty.`;
    case "kept-git-folder":
      return r.folder === undefined ? null : `A stored repository for this name exists at ${r.folder}. Delete it or use another path.`;
    case "name-taken":
      return r.name === undefined ? null : `.gitmodules has a submodule with the name ${r.name} already.`;
    case "gitdir-config":
      return "The repository settings set a custom location for submodule Git folders. Use Git in a terminal.";
    case "local-changes":
      return "The submodule has local changes. Commit, stash, or delete them first.";
    case "unpushed":
      if (r.count === undefined) return null;
      return r.count === 1 ? "The submodule has 1 commit that is not on a remote. Push it first." : `The submodule has ${num(r.count)} commits that are not on a remote. Push them first.`;
    case "moved":
      return "The submodule is at another commit than the parent records. Stage or update it first.";
    case "staged":
      return "The submodule has a staged change. Commit or unstage it first.";
    case "no-entry":
      return ".gitmodules does not name this path. Arbareto removes only a submodule from .gitmodules.";
    case "nested":
      return "This submodule has its own submodules. Use Git in a terminal.";
    case "git-directory":
      return 'The submodule keeps its Git folder inside its own folder. Run "git submodule absorbgitdirs" first.';
    case "limit":
      return "The repository has more than 1,024 submodules. Use Git in a terminal.";
    case "folder-exists":
      return r.path === undefined ? null : `The path ${r.path} exists. Use another path.`;
    case "programs":
      return "The submodule settings name a program that a Git read can start. Use Git in a terminal. Git LFS settings also count.";
    case "active-value":
      return row?.name == null ? null : `The setting submodule.${row.name}.active is not true or false. Correct the setting first.`;
    case "remote-config":
      // Plan.md note 2026-12-11: an empty branch name gives no `branch`, so `branch.<name>.remote` stays literal.
      return path === undefined ? null : `The branch settings of the submodule ${path} name no remote. Correct the setting branch.${r.branch ?? "<name>"}.remote first.`;
    case "update-mode":
      return ".gitmodules sets an update mode that Arbareto does not run. Use Git in a terminal.";
    case "inactive":
      return S.notActive;
    case "active":
      return S.isActive;
  }
}

/** The WORKBENCH_UNAVAILABLE reasons of a Remove leftovers review (005 contract Δ9). `path` is the folder of the add. */
export function leftoversRefusalText(reason: unknown, path: string): string | null {
  switch (reason) {
    case "long-path":
      return `Arbareto does not move a path of 260 or more characters to the Recycle Bin. Delete the leftovers of ${path} yourself.`;
    case "limit":
      return `The leftovers of ${path} have more than 10,000 files. Delete them yourself.`;
    case "path":
    case "unreadable":
      return `Arbareto cannot read a file in the leftovers of ${path}. Delete them yourself.`;
    default:
      return null;
  }
}

const URL_REASONS: ReadonlySet<SubmoduleManageReason> = new Set(["url-control", "url-option", "url-password", "url-user-info"]);
const PATH_REASONS: ReadonlySet<SubmoduleManageReason> = new Set(["path", "path-name", "path-link", "tracked", "inside-submodule", "ignored", "folder-exists", "kept-git-folder", "name-taken"]);

/** The Add panel field that a refusal reason belongs to. Other reasons show in the panel foot. */
export function fieldOf(reason: SubmoduleManageReason): "url" | "path" | "branch" | null {
  if (URL_REASONS.has(reason)) return "url";
  if (reason === "branch") return "branch";
  return PATH_REASONS.has(reason) ? "path" : null;
}
