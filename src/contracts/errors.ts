// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Contract §9 "Error codes".
export const ERROR_CODES_BY_CATEGORY = {
  requestBoundary: ["INVALID_REQUEST", "PROTOCOL_VERSION", "UNKNOWN_OPERATION", "UNKNOWN_TARGET", "FRAME_LIMIT", "BUSY", "WORKSPACE_LIMIT"],
  prerequisites: ["GIT_UNAVAILABLE", "GIT_CHANGED", "GIT_UNSUPPORTED", "WEBVIEW_UNAVAILABLE", "WEBVIEW_UNSUPPORTED", "WSL_UNAVAILABLE"],
  repositoryState: [
    "REPOSITORY_UNAVAILABLE",
    "REPOSITORY_CHANGED",
    "UNSUPPORTED_REPOSITORY",
    "OPERATION_IN_PROGRESS",
    "CONFLICTED",
    "LOCKED",
    "UNSUPPORTED_SUBMODULE",
  ],
  trustAndApproval: ["TRUST_REQUIRED", "TRUST_CHANGED", "STALE_SELECTION", "STALE_REVIEW", "APPROVAL_EXPIRED", "UNSUPPORTED_HUNK_PROFILE"],
  dataAndDisplay: [
    "MALFORMED_GIT_OUTPUT",
    "OUTPUT_LIMIT",
    "OBJECT_MISSING",
    "UNSUPPORTED_COMPARISON",
    "DISPLAY_MAPPING_FAILED",
    "GRAPH_LAYOUT_LIMITED",
    "WORKTREE_CHANGING",
  ],
  execution: [
    "IDENTITY_REQUIRED",
    "HOOK_FAILED",
    "SIGNING_FAILED",
    "GIT_FAILED",
    "PROCESS_OWNERSHIP_FAILED",
    "PICKER_FAILED",
    "DEADLINE",
    "CANCELED",
    "COMMIT_ENCODING_UNSUPPORTED",
  ],
  recovery: ["COMPLETED_WITH_EFFECTS", "FAILED_WITH_EFFECTS", "STATE_UNKNOWN", "SERVICE_UNAVAILABLE", "RECOVERY_MARKER_FAILED"],
  // Feature 002 contract Δ9. The contract gives these codes no 001 category.
  history: ["HISTORY_CHANGED", "UNSUPPORTED_FILTER_TEXT", "SEARCH_UNSUPPORTED"],
  // Feature 019 contract Δ6. The contract gives these codes no 001 category.
  navigation: ["REVISION_NOT_RESOLVED", "INVALID_REVISION_TEXT", "DATE_FILTER_UNSUPPORTED"],
  // Feature 003 contract Δ9. The contract gives these codes no 001 category.
  sync: ["SYNC_UNAVAILABLE", "PUSH_REJECTED", "PUTTY_UNAVAILABLE", "DESTINATION_NOT_EMPTY"],
  // Feature 004 contract Δ9. The contract gives these codes no 001 category.
  workbench: ["WORKBENCH_UNAVAILABLE", "UNTRACKED_IN_WAY", "STASH_KEPT"],
  // Feature 005 contract Δ9. The contract gives these codes no 001 category.
  inspection: ["BLAME_UNAVAILABLE", "SUBMODULE_UNAVAILABLE"],
  // Feature 006 contract Δ9. The contract gives this code no 001 category.
  dictionary: ["DICTIONARY_UNAVAILABLE"],
  // Feature 007 contracts/release.md §5. The contract gives these codes no 001 category.
  release: ["RELEASE_LINK_UNAVAILABLE", "RELEASE_LINK_OPEN_FAILED"],
  // Feature 018 contract Δ3 `setUpdateCheck`. The contract gives this code no 001 category.
  update: ["UNAVAILABLE_LOCAL_BUILD"],
  // Feature 018 contract Δ1 `openTerminal` and `openRepositoryFolder`, and Δ3 `setTerminal`. The contract gives these codes no 001 category.
  tools: ["PROGRAM_MISSING", "FOLDER_MISSING", "FOLDER_REFUSED", "START_FAILED", "SETTINGS_NOT_SAVED"],
  // Feature 018 contract Δ3 `setFonts`. The contract gives these codes no 001 category.
  fonts: ["FONT_NAME_CHARACTER", "FONT_NAME_LENGTH", "FONT_NAME_SPACE"],
  // Feature 020 contract Δ8. The contract gives these codes no 001 category.
  commitOptions: ["AMEND_PUSH_REFUSED", "FIXUP_NOT_CONTAINED"],
  // Feature 019 contracts/operations.md: no operation gives this code since 2026-12-24. The 0.1.8 contract has it, so it stays.
  wslRoute: ["WSL_UNSUPPORTED"],
} as const;

export type ErrorCategory = keyof typeof ERROR_CODES_BY_CATEGORY;
export type ErrorCode = (typeof ERROR_CODES_BY_CATEGORY)[ErrorCategory][number];

export const ERROR_CODES: readonly ErrorCode[] = Object.values(ERROR_CODES_BY_CATEGORY).flat();

// Contract §9: the reasons of `WSL_UNAVAILABLE`.
export const WSL_UNAVAILABLE_REASONS = ["wsl-missing", "distro-missing", "not-wsl2", "no-user-manager", "scope-arguments", "no-setsid", "no-coreutils", "no-perl", "start-failed"] as const;
export type WslUnavailableReason = (typeof WSL_UNAVAILABLE_REASONS)[number];

// Feature 002 contract Δ9: the reasons of the new codes.
export const HISTORY_CHANGED_REASONS = ["order", "topology"] as const;
export type HistoryChangedReason = (typeof HISTORY_CHANGED_REASONS)[number];
// Feature 014 contract Δ9 adds `path` and `path-repeat` for the path filter.
// Feature 019 contract Δ6 adds `date-range`.
export const UNSUPPORTED_FILTER_TEXT_REASONS = ["line-break", "nul", "quote-end", "length", "path", "path-repeat", "date-range"] as const;
export type UnsupportedFilterTextReason = (typeof UNSUPPORTED_FILTER_TEXT_REASONS)[number];
export const SEARCH_UNSUPPORTED_REASONS = ["matching"] as const;
// Feature 019 contract Δ2 and Δ3: the field of an author or committer refusal, and the reasons of INVALID_REVISION_TEXT.
export const FILTER_FIELDS = ["author", "committer"] as const;
export const INVALID_REVISION_TEXT_REASONS = ["length", "line-break", "nul"] as const;
export type InvalidRevisionTextReason = (typeof INVALID_REVISION_TEXT_REASONS)[number];
// Contract Δ9: the new `OUTPUT_LIMIT` reasons. Each is the export name of its `limits.ts` bound.
export const HISTORY_OUTPUT_LIMIT_REASONS = ["HISTORY_PARENTS_PER_COMMIT", "HISTORY_VIEW_COMMITS"] as const;
export type HistoryOutputLimitReason = (typeof HISTORY_OUTPUT_LIMIT_REASONS)[number];

// Feature 003 contract Δ9: the reasons of the new codes.
export const SYNC_UNAVAILABLE_REASONS = [
  "detached",
  "unborn",
  "no-upstream",
  "remote-missing",
  "no-remotes",
  "local-upstream",
  "local-push-remote",
  "several-merge-refs",
  "push-urls",
  "mirror",
  "push-remote-differs",
  "invalid-config",
  "no-lease",
  "no-push-destination",
  "ff-only",
  "interactive-rebase",
  "upstream-gone",
  "no-operation",
  "unknown-operation",
  "not-rebasing",
  "no-skip-commit",
  "rebase-exec",
  // Feature 010 contract Δ9: Abort and Continue of a cherry-pick or a revert.
  "nothing-to-commit",
  "sequence",
  // Feature 011 contract Δ9: the remote branch delete.
  "default-branch",
  "default-unknown",
  "no-remote-branch",
  "not-upstream",
  // Feature 011 contract Δ9 (T027): the push runs through a remote helper, which can drop the lease.
  "remote-helper",
  // Feature 023 contract Δ9.
  "rebase-plan-missing",
  "unstaged-changes",
  // Feature 017 contract Δ6: the chosen remote is not in the `git remote` listing.
  "no-remote-choice",
  // Feature 017 research.md R3 gap: a fetch refspec maps the remote tag to a local ref, so the delete changes that local ref (spec FR-023).
  "tag-fetch-refspec",
] as const;
export type SyncUnavailableReason = (typeof SYNC_UNAVAILABLE_REASONS)[number];
// Feature 017 contract Δ6: the `ls-remote` check after a refused remote tag delete.
export const PUSH_REJECTED_REASONS = ["rejected", "stale-lease", "remote-rejected", "remote-failure", "remote-tag-differs", "remote-tag-absent"] as const;
export const PUTTY_UNAVAILABLE_REASONS = ["missing", "unreadable", "version", "exit", "not-ready", "key-unreadable", "key-format", "key-not-loaded"] as const;
export const DESTINATION_NOT_EMPTY_REASONS = ["not-empty", "file", "other"] as const;
// Contract Δ5: the new `OUTPUT_LIMIT` reason. It is the export name of its `limits.ts` bound.
export const SYNC_OUTPUT_LIMIT_REASONS = ["SYNC_REMOTES"] as const;
// Contract Δ9: `PUTTY_UNAVAILABLE` names the program. O-7: Pageant and PuTTYgen sit in the plink folder.
export const PUTTY_PROGRAMS = ["plink", "pageant", "puttygen"] as const;

// Feature 008 contract Δ9: the `WORKBENCH_UNAVAILABLE` reasons of one file of a revert review.
export const REVERT_FILE_REASONS = [
  "untracked",
  "in-the-way",
  "attributes",
  "ident",
  "unstaged-changes",
  "not-regular",
  "hard-link",
  "read-only",
  "encrypted",
  "owner",
  "security",
  "file-attributes",
  "xattr",
  // Feature 012 contract Δ9.
  "overlap",
  "cannot-merge",
  "not-tracked",
  "merge-attribute",
] as const;

// Feature 013 contract Δ7 and data-model §8: the new names. The 013 refusals also use `unreadable`, `shallow`, `submodule`, `untracked`, `conflicted`, `path`, and `unborn`.
export const FILE_TOOL_REASONS = [
  "no-difftool",
  "difftool-name",
  "unknown-difftool",
  "no-difference",
  "added",
  "deleted",
  "link",
  "type-changed",
  "dangerous",
  "no-edit-verb",
  "absent",
  "folder",
  "name",
  "exists",
  "in-repository",
  "index-flag",
  "same-path",
  "target-name",
  "target-tracked",
  "target-folder",
  "target-exists",
  "case-only",
  "staged",
] as const;
export type FileToolReason = (typeof FILE_TOOL_REASONS)[number];

// Feature 022 data-model §5: the reasons of `remote-change`, `prune-check`, and `remote-prune`. `stale-remote` and `prune-stale` are STALE_REVIEW reasons.
export const REMOTE_REASONS = [
  "remote-missing",
  "remote-exists",
  "remote-name-overlap",
  "remote-name-case",
  "remote-refs-exist",
  "invalid-remote-name",
  "invalid-url",
  "credentials-in-url",
  "multiple-values",
  "custom-fetch-refspec",
  "remote-outside-repository-config",
  "legacy-remote",
  "prune-outside-remote-tracking",
  "prune-too-many",
] as const;
export type RemoteReason = (typeof REMOTE_REASONS)[number];
// Feature 022 `editable.source` of `remote-outside-repository-config` (022 plan.md "Texts approved with text pack 3"). `include`: the origin file is not a file of its scope itself. `other`: the command or unknown scope.
export const REMOTE_SOURCES = ["global", "system", "worktree", "include", "other"] as const;
export type RemoteSource = (typeof REMOTE_SOURCES)[number];

// Feature 004 contract Δ9: the reasons of the new codes.
export const WORKBENCH_UNAVAILABLE_REASONS = [
  "detached",
  "unborn",
  "current-branch",
  "other-worktree",
  "head-unresolved",
  "name-exists",
  "invalid-name",
  "reserved-name",
  "same-branch",
  "ff-only",
  "dirty-tree",
  "interactive",
  "no-merge-tool",
  "merge-tool-name",
  "side-missing",
  "side-not-regular",
  "stages-missing",
  "main-worktree",
  "current-worktree",
  "locked",
  "prunable",
  "nothing-to-prune",
  "multi-value",
  "limit",
  "push-current-only",
  "ignore-not-regular",
  "ignore-size",
  "path",
  "message-size",
  "unreadable",
  "no-tracking-refspec",
  "several-tracking-remotes",
  "squash-no-ff",
  "merge-options",
  "invalid-config",
  "unknown-operation",
  "apply-backend",
  "config-in-include",
  "included",
  "unreadable-value",
  // Feature 005 contract Δ9.
  "conflicted",
  "submodule",
  "nested-repository",
  "no-recycle-bin",
  "long-path",
  "nothing-to-delete",
  "ignore-link",
  "ignore-folder",
  "ignore-not-utf8",
  "ignore-nul",
  "ignore-lone-cr",
  // Feature 008 contract Δ9. `limit` exists (004).
  ...REVERT_FILE_REASONS,
  "nothing-to-revert",
  // Feature 010 contract Δ9.
  "tag-signing",
  "already-on-branch",
  "mainline-needed",
  "not-merge",
  // Feature 012 contract Δ9. The file reasons come through REVERT_FILE_REASONS.
  "shallow",
  "merge-renormalize",
  // Feature 013 contract Δ7.
  ...FILE_TOOL_REASONS,
  // Feature 015 contract Δ9.
  "nothing-to-stash",
  "nothing-staged",
  "not-stash-like",
  "stash-duplicate",
  "local-changes",
  "staged-changes",
  // Feature 018 contract Δ6.
  "credentials-in-value",
  // Feature 024 data-model §6. `unborn` and `dirty-tree` exist (004).
  "already-marked",
  "needs-both-marks",
  "not-markable",
  "not-testing",
  "bisect-active",
  "no-bisect",
  // Feature 023 contract Δ9 and data-model §6.
  "at-head",
  "not-ancestor",
  "range-limit",
  "rows-mismatch",
  "fold-first",
  "message-keys",
  "message-empty",
  "message-cut",
  "merges-present",
  "merges-rules",
  "published-unconfirmed",
  "nothing-to-change",
  // Feature 022 data-model §5.
  ...REMOTE_REASONS,
  // Feature 017 contract Δ6. `no-remote-branch` and `no-upstream` take the 011 and 003 sync reasons for the upstream panel.
  "merge-in-selection",
  "no-remote-branch",
  "no-upstream",
  // 0.1.9: the branch shares its ref file with a branch whose name differs in letter case.
  "letter-case",
] as const;
export type WorkbenchUnavailableReason = (typeof WORKBENCH_UNAVAILABLE_REASONS)[number];
export const UNTRACKED_IN_WAY_REASONS = ["untracked-in-way"] as const;
export const STASH_KEPT_REASONS = ["conflicts", "failed-apply", "failed-checkout", "not-found", "stash-changed"] as const;

// Feature 005 contract Δ9: the reasons of the new codes, and the new reasons of `STALE_REVIEW` and `UNKNOWN_TARGET`.
// `path`: the 001 reason of a path that is no valid UTF-8, which no argv item can carry.
export const BLAME_UNAVAILABLE_REASONS = ["no-history", "binary", "submodule", "size", "lines", "ignore-revs-file-missing", "no-previous", "path"] as const;
export type BlameUnavailableReason = (typeof BLAME_UNAVAILABLE_REASONS)[number];
export const SUBMODULE_UNAVAILABLE_REASONS = ["not-submodule", "submodule-not-initialized", "path"] as const;
export type SubmoduleUnavailableReason = (typeof SUBMODULE_UNAVAILABLE_REASONS)[number];
// Feature 008 contract Δ9 adds `revert-changed`. Feature 015 contract Δ9 adds `stash-changed`. Feature 024 contract Δ5 adds `bisect-changed`.
// Feature 023 contract Δ9 adds `range-changed`.
// Feature 022 data-model §5 adds `stale-remote` and `prune-stale`.
// Feature 017 contract Δ6 adds `tag-changed`.
export const STALE_REVIEW_REASONS = ["files-changed", "ignore-changed", "revert-changed", "stash-changed", "bisect-changed", "range-changed", "stale-remote", "prune-stale", "tag-changed"] as const;

// Feature 024 data-model §2: the session shapes that Arbareto does not continue.
export const BISECT_SHAPE_REASONS = ["custom-terms", "path-filter", "first-parent", "no-checkout", "reset-when-found"] as const;
// Feature 013 contract Δ7: `path` is a listing path with a component that fails the channel `Component` schema.
// Feature 015 contract Δ9 adds `missing-object`.
export const UNKNOWN_TARGET_REASONS = ["absent", "path", "missing-object"] as const;
// Feature 016 contract Δ5: the UNSUPPORTED_COMPARISON reason of a hunk or line action on a comparison read with a non-default view.
export const VIEW_REFUSAL_REASONS = ["view-options"] as const;
// Feature 016 contract Δ3 (2026-12-12): the failed check of a `readCompareChanges` UNKNOWN_TARGET.
export const COMPARE_UNKNOWN_CAUSES = ["branch-missing", "not-commit", "commit-missing", "unborn-head"] as const;
export type CompareUnknownCause = (typeof COMPARE_UNKNOWN_CAUSES)[number];

// Feature 014 contract Δ9: the new `OUTPUT_LIMIT` reasons, each the export name of its `limits.ts` bound, and the `readTreeFile` reasons.
export const FILE_TREE_OUTPUT_LIMIT_REASONS = ["FILE_TREE_RETAINED_RECORDS", "FILE_TREE_REVEAL_DEPTH"] as const;
export const TREE_FILE_REASONS = ["binary", "size", "lines", "path", "submodule"] as const;
export type TreeFileReason = (typeof TREE_FILE_REASONS)[number];

// Feature 006 contract Δ9: the reasons of `DICTIONARY_UNAVAILABLE`.
export const DICTIONARY_UNAVAILABLE_REASONS = [
  "busy",
  "not-https",
  "redirect",
  "http-not-found",
  "http-rate-limit",
  "http-status",
  "transport",
  "mismatch",
  "save",
  "import-mismatch",
  "import-unreadable",
  "absent",
  "changed",
  "remove",
  "link",
] as const;
export type DictionaryUnavailableReason = (typeof DICTIONARY_UNAVAILABLE_REASONS)[number];

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && (ERROR_CODES as readonly string[]).includes(value);
}

export const TERMINAL_STATES = [
  "succeeded",
  "limited",
  "failed",
  "canceled",
  "completed-with-effects",
  "failed-with-effects",
  "unknown",
  "rejected",
] as const;
export type TerminalState = (typeof TERMINAL_STATES)[number];

// `none`: the state carries no code. `specific`: the state carries the specific failure or refusal code.
export const TERMINAL_STATE_CODES: Record<TerminalState, "none" | "specific" | readonly ErrorCode[]> = {
  succeeded: "none",
  limited: ["OUTPUT_LIMIT", "OBJECT_MISSING", "WORKTREE_CHANGING"],
  failed: "specific",
  canceled: ["CANCELED"],
  "completed-with-effects": ["COMPLETED_WITH_EFFECTS"],
  "failed-with-effects": ["FAILED_WITH_EFFECTS"],
  unknown: ["STATE_UNKNOWN"],
  rejected: "specific",
};

export function codeFitsState(state: TerminalState, code: unknown): boolean {
  const rule = TERMINAL_STATE_CODES[state];
  if (rule === "none") return code === undefined || code === null;
  if (!isErrorCode(code)) return false;
  // Contract §9: `SERVICE_UNAVAILABLE` is always a `rejected` result.
  if (code === "SERVICE_UNAVAILABLE") return state === "rejected";
  return rule === "specific" || rule.includes(code);
}
