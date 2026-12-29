// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { z } from "zod";
import { isPathText } from "./absolute-path";
import { CHANNEL_PATH_UNITS, COMMIT_OUTPUT_TAIL_BYTES, COMMIT_OUTPUT_TAIL_LINES, IDENTIFIER_BYTES } from "./limits";
import { NATIVE } from "./native-path";

// Contract §3: the closed list of public operations.
export const OPERATION_NAMES = [
  "getEnvironment",
  "chooseGit",
  "chooseRepository",
  "restoreWorkspace",
  "listRecentRepositories",
  "openRecentRepository",
  "removeRecentRepository",
  "readWorkspace",
  "readEntries",
  // Feature 002 contract Δ3.
  "openHistory",
  "loadHistory",
  "readHistoryRows",
  "searchHistory",
  "closeHistory",
  "readRefs",
  "readComparison",
  "readTrust",
  "approveTrust",
  "revokeTrust",
  "applyHunk",
  "applyFile",
  "reviewCommit",
  "commit",
  "reviewSubmodules",
  "updateSubmodules",
  "cancel",
  "getOperation",
  "requestClose",
  "currentSession",
  "dismissRecoveryMarker",
  // Feature 003 contract Δ1.
  "readTracking",
  "reviewSync",
  "sync",
  "clone",
  "connectInTerminal",
  "readSyncSettings",
  "setSshClient",
  "setDefaultPullAction",
  "chooseSyncPath",
  "clearSyncPath",
  "launchPuttygen",
  "chooseCloneParent",
  // Feature 004 contract Δ1.
  "readBranches",
  "readWorktrees",
  "readGitSettings",
  "reviewWorkbench",
  "runWorkbench",
  "applyFiles",
  "openWorktree",
  "revealPath",
  "setSwitchChoice",
  "chooseWorktreeFolder",
  // Feature 005 contract Δ1.
  "readCommitChanges",
  "readCommitFile",
  "readBlame",
  "readIgnoreFile",
  "previewIgnore",
  "openSubmodule",
  "readSubmoduleChange",
  "readSubmoduleWork",
  // Feature 006 contract Δ1.
  "listDictionaries",
  "readDictionary",
  "downloadDictionary",
  "importDictionary",
  "removeDictionary",
  "setSpelling",
  "openLicenceLink",
  // Feature 007 contracts/release.md §5.
  "openReleaseLink",
  // Feature 013 contract Δ1.
  "openDifftool",
  "openFile",
  "saveFiles",
  // Feature 014 contract Δ1.
  "readTree",
  "readTreeFile",
  // Feature 015 contract Δ1.
  "readStashes",
  // Feature 018 contract Δ3.
  "checkForUpdate",
  "readUpdateStatus",
  "setUpdateCheck",
  // Feature 018 contract Δ1 and Δ3.
  "readCommandLog",
  "clearCommandLog",
  "saveTextFile",
  "openTerminal",
  "openRepositoryFolder",
  "readToolSettings",
  "setTerminal",
  "setFonts",
  // Feature 020 contract Δ4 to Δ7.
  "readCommitIdentity",
  "readEarlierMessages",
  "readCommitTemplate",
  "readFixupTarget",
  // Feature 024 contract Δ2.
  "readBisect",
  // Feature 023 contract Δ1.
  "readRebaseRange",
  // Feature 022 contract Δ1.
  "listRemotes",
  // Feature 027 contract Δ1 and Δ2.
  "setBackgroundTarget",
  "setBackgroundFetch",
  // Feature 019 contract Δ3 and Δ5.
  "resolveRevision",
  "findHistoryRow",
  // Feature 026 contract Δ1, Δ2.
  "searchFiles",
  "readWorkingFile",
  // Feature 016 contract Δ3.
  "readCompareChanges",
  // Feature 018 contract Δ1 and Δ3.
  "reviewPullRequest",
  "openPullRequest",
] as const;

export type OperationName = (typeof OPERATION_NAMES)[number];
export const OPERATIONS: readonly string[] = OPERATION_NAMES;

export function isOperationName(value: unknown): value is OperationName {
  return typeof value === "string" && OPERATIONS.includes(value);
}

// Contract §2: these operations carry a one-use approval as their repeat key.
// Feature 003 contract Δ2: `sync` carries its `syncReviewToken`.
// Feature 004 contract Δ2: `runWorkbench` carries its `workbenchToken`, and `applyFiles` its approval key.
const MUTATION_NAMES = ["applyHunk", "applyFile", "commit", "updateSubmodules", "sync", "runWorkbench", "applyFiles"] as const;
export const MUTATIONS: readonly OperationName[] = MUTATION_NAMES;
// Contract §6 "Recovery markers": the marker kinds. Feature 004 contract Δ6: a `runWorkbench` marker has kind `workbench`.
export const MutationKind = z.enum(["applyHunk", "applyFile", "commit", "updateSubmodules", "sync", "workbench", "applyFiles"]);

// Contract §3: the shell answers these natively and never forwards them to the service.
// The shell forwards `openRecentRepository` as `restoreWorkspace` and `openPullRequest` as `reviewPullRequest`, so the service never gets those names.
export const SHELL_ONLY: readonly OperationName[] = [
  "requestClose",
  "currentSession",
  "listRecentRepositories",
  "openRecentRepository",
  "removeRecentRepository",
  // Feature 003 contract Δ1.
  "readSyncSettings",
  "setSshClient",
  "setDefaultPullAction",
  "chooseSyncPath",
  "clearSyncPath",
  "launchPuttygen",
  "chooseCloneParent",
  // Feature 004 contract Δ1.
  "setSwitchChoice",
  "chooseWorktreeFolder",
  // Feature 006 contract Δ1.
  "setSpelling",
  "openLicenceLink",
  // Feature 007 contracts/release.md §5.
  "openReleaseLink",
  // Feature 018 contract Δ3.
  "readUpdateStatus",
  "setUpdateCheck",
  "saveTextFile",
  "readToolSettings",
  "setTerminal",
  "setFonts",
  // Feature 027 contract Δ2.
  "setBackgroundFetch",
  // Feature 018 contract Δ3.
  "openPullRequest",
];

// Contract §2: UUID-shaped ASCII identifiers.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const Identifier = z.string().max(IDENTIFIER_BYTES).regex(UUID);
export const isIdentifier = (value: unknown): value is string => Identifier.safeParse(value).success;

// Contract §6: `configurationFingerprint`, `fingerprint`, and `digest` are 64 lowercase hex digits.
export const Fingerprint = z.string().regex(/^[0-9a-f]{64}$/);
export const isFingerprint = (value: unknown): value is string => Fingerprint.safeParse(value).success;

// A nonnegative safe integer.
export const Count = z.int().nonnegative();

// Feature 003 data-model §1 `TrackingEntry` track, also feature 004 data-model §15. The member titles name the JSON Schema parts.
export const TrackState = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("none") }).meta({ title: "TrackNone" }),
  z.strictObject({ state: z.literal("gone") }).meta({ title: "TrackGone" }),
  z.strictObject({ state: z.literal("counts"), ahead: Count, behind: Count }).meta({ title: "TrackCounts" }),
]);
export type TrackState = z.infer<typeof TrackState>;

// Contract §6 "Process fields": no string holds NUL or a lone surrogate. A Rust `String` cannot hold a lone surrogate.
export const Text = z
  .string()
  .regex(/^[^\u0000]*$/)
  .refine((value) => value.isWellFormed());

// Contract §6 "Channel frames": a native absolute path with 1 to 32,767 UTF-16 units. JSON Schema gets only the rules of every platform.
export const ChannelPath = z
  .string()
  .max(CHANNEL_PATH_UNITS)
  .regex(/^[^\u0000]*$/)
  // zod `max` and JSON Schema `maxLength` count code points. This check counts the UTF-16 units.
  .refine((value) => isPathText(value, NATIVE.isAbsolute));
export const isChannelPath = (value: unknown): value is string => ChannelPath.safeParse(value).success;

// Data-model §7 `phase`.
export const PHASES = [
  "wsl-starting",
  "preflight",
  "candidate-verification",
  "publication",
  "commit-handoff",
  "submodule-confirmation",
  "fetch",
  "update",
  "reconciliation",
  // Feature 002 contract Δ3 `loadHistory` and `searchHistory`.
  "history-load",
  "history-search",
  // Feature 003 contract Δ2 `sync` and `clone`.
  "sync-fetch",
  "sync-merge",
  "sync-rebase",
  "sync-push",
  "sync-continue",
  "clone",
  "pageant",
  // Feature 004 contract Δ2.
  "switch-stash",
  "switch-checkout",
  "switch-reapply",
  "switch-drop",
  "branch",
  "merge",
  "rebase",
  "resolve",
  "mergetool",
  "worktree",
  "config",
  "stage-files",
  // Feature 005 contract Δ2.
  "blame",
  "delete-files",
  "ignore-save",
  "preview",
  // Feature 006 contract Δ2.
  "dictionary",
  // Feature 008 contract Δ2.
  "revert-index",
  "revert-files",
  // Feature 010 contract Δ2. Abort of a cherry-pick or a revert runs in `sync-cherry-pick` or `sync-revert`.
  "reset",
  "tag",
  "cherry-pick",
  "revert-commit",
  "sync-cherry-pick",
  "sync-revert",
  // Feature 011 contract Δ2: the local writes of the combined remote branch delete.
  "sync-delete-local",
  // Feature 013 contract Δ2: `open` counts the running `git difftool` children.
  "difftool",
  // Feature 015 contract Δ2. Create branch uses `branch`, and Pop runs `stash-apply` then `stash-drop`.
  "stash-push",
  "stash-apply",
  "stash-drop",
  // Feature 024 contract Δ3: every bisect step.
  "bisect",
  // Feature 025 contract Δ4: the Git steps of `submodule-remove`, `submodule-sync`, and `submodule-init`.
  "integrate",
  // Feature 023 contract Δ3: no counters.
  "interactive-rebase",
  // Feature 017 plan.md D5 G34a: one event after each deleted branch.
  "delete-merged-branches",
  // Feature 019 contract Δ5: `findHistoryRow` counts the rows read.
  "history-find",
] as const;
export const Phase = z.enum(PHASES);
export type Phase = z.infer<typeof Phase>;
// Feature 003 to 011 contract Δ2: these phases carry only these counters. A workbench phase without counters carries none.
// `update-ref` and `config` print no progress, so `sync-delete-local` carries none.
const SYNC_COUNTERS = ["percent", "remoteIndex", "remoteCount"];
const PHASE_COUNTERS: Readonly<Record<string, readonly string[]>> = {
  ...Object.fromEntries(["sync-fetch", "sync-merge", "sync-rebase", "sync-push", "sync-continue", "clone", "pageant", "sync-cherry-pick", "sync-revert"].map((phase) => [phase, SYNC_COUNTERS])),
  ...Object.fromEntries(
    ["switch-stash", "switch-checkout", "switch-reapply", "switch-drop", "branch", "merge", "rebase", "resolve", "mergetool", "worktree", "ignore-save", "preview", "revert-index", "reset", "tag", "cherry-pick", "revert-commit", "sync-delete-local", "stash-push", "stash-apply", "stash-drop", "bisect", "interactive-rebase"].map((phase) => [phase, []]),
  ),
  config: ["keyIndex", "keyCount"],
  "stage-files": ["fileIndex", "fileCount"],
  // Feature 005 contract Δ2: a porcelain blame carries no counter.
  blame: ["blamed", "total"],
  "delete-files": ["fileIndex", "fileCount"],
  dictionary: ["received", "total"],
  "revert-files": ["fileIndex", "fileCount"],
  difftool: ["open"],
  // Feature 025 contract Δ4.
  integrate: ["step", "stepCount"],
  "delete-merged-branches": ["branchIndex", "branchCount"],
  "history-find": ["searched"],
};

// Contract §11 "Distro checks": a name that `wsl.exe --list --quiet` prints holds no control character.
export const DistroName = z.string().min(1).regex(/^[^\u0000-\u001f\u007f-\u009f]+$/);

// Git `config.c` `config_scope_name`: the scopes that `config list --show-scope` prints.
export const ConfigScope = z.enum(["system", "global", "local", "worktree", "command", "submodule", "unknown"]);
export type ConfigScope = z.infer<typeof ConfigScope>;

// Contract §3 `applyHunk` and `applyFile`.
export const Direction = z.enum(["stage", "unstage"]);
// Feature 003 contract Δ3 `applyFile`: only a file action takes `resolve` (Mark resolved).
export const FileDirection = z.enum(["stage", "unstage", "resolve"]);

// Contract §2: exactly these fields. A progress event holds no command, configuration, environment, patch content, Git text, or credential.
// The fields without `distro`. Only phase `wsl-starting` carries `distro`.
export const ProgressFields = z.strictObject({
  requestId: Identifier,
  operationId: Identifier,
  state: z.enum(["accepted", "running", "cancel-requested", "reconciling"]),
  phase: Phase.optional(),
  counters: z.record(z.string(), Count),
  stalled: z.boolean().optional(),
  // Contract §12 "Progress": only `updateSubmodules` events carry the row path.
  path: Text.optional(),
});
// Contract §11 "Distro start": `distro` is the listed name of the starting distro.
// Contract §2: only phases `fetch` and `update` carry `path`, and they always carry it.
export const ProgressEvent = ProgressFields.extend({ distro: DistroName.optional() })
  .refine((e) => (e.phase === "wsl-starting") === (e.distro !== undefined))
  .refine((e) => (e.phase === "fetch" || e.phase === "update") === (e.path !== undefined))
  // zod can run a refinement on a value whose fields failed.
  .refine((e) => {
    const allowed = Object.hasOwn(PHASE_COUNTERS, e.phase ?? "") ? PHASE_COUNTERS[e.phase!]! : null;
    return allowed === null || (typeof e.counters === "object" && e.counters !== null && Object.keys(e.counters).every((k) => allowed.includes(k)));
  });
export type ProgressEvent = z.infer<typeof ProgressEvent>;

// Contract §9 "Commit failure output": an output tail stays within 16 KiB and 100 lines.
export const tailLines = (tail: string) => (tail === "" ? 0 : tail.split("\n").length - (tail.endsWith("\n") ? 1 : 0));
export const OutputTail = Text.refine((tail) => new TextEncoder().encode(tail).length <= COMMIT_OUTPUT_TAIL_BYTES && tailLines(tail) <= COMMIT_OUTPUT_TAIL_LINES);
