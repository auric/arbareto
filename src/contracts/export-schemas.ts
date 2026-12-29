// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  Handshake,
  HandshakeReply,
  MutationReply,
  MutationRequest,
  ProcessReply,
  ProcessRequest,
  ShellSignal,
  TrustRecord,
  TrustReply,
  TrustRequest,
  WslRequest,
} from "./channel";
import { ReadCommandLogResult, SaveTextFileResult } from "./command-log";
import { ChangedResult } from "./commit-options";
import {
  ApproveTrustResult,
  ChooseGitResult,
  ChooseWorktreeFolderResult,
  CloneResult,
  DictionaryRunResult,
  EnvironmentResult,
  ListDictionariesResult,
  LoadHistoryResult,
  NativeFirstEnvelope,
  OpenHistoryResult,
  OpenLicenceLinkResult,
  OpenReleaseLinkResult,
  OpenRecentRepositoryResult,
  OpenSubmoduleResult,
  OperationResult,
  PreviewIgnoreResult,
  ProgressEvent,
  ReadBlameResult,
  ReadBranchesResult,
  ReadCommitChangesResult,
  ReadCompareChangesResult,
  ReadCommitFileResult,
  ReadGitSettingsResult,
  ReadComparisonResult,
  ReadDictionaryResult,
  ReadIgnoreFileResult,
  ReadSubmoduleChangeResult,
  ReadTreeFileResult,
  ReadTreeResult,
  ReadSubmoduleWorkResult,
  ReadEntriesResult,
  ReadHistoryRowsResult,
  ReadRefsResult,
  ReadStashesResult,
  ReadCommitIdentityResult,
  ReadEarlierMessagesResult,
  ReadCommitTemplateResult,
  ReadFixupTargetResult,
  ReadRebaseRangeResult,
  ListRemotesResult,
  ResolveRevisionResult,
  FindHistoryRowResult,
  ReadTrackingResult,
  ReadTrustResult,
  ReadWorkspaceResult,
  ReadWorktreesResult,
  ReadBisectResult,
  ReadWorkingFileResult,
  SearchFilesResult,
  RecentRepositoriesResult,
  RegistrationResult,
  RemoveDictionaryResult,
  RendererEnvelope,
  Response,
  ReviewCommitResult,
  ReviewSyncResult,
  ReviewWorkbenchResult,
  RevealPathResult,
  RevokeTrustResult,
  OpenDifftoolResult,
  OpenFileResult,
  SaveFilesResult,
  RunWorkbenchResult,
  SearchHistoryResult,
  ServiceEnvelope,
  ServiceEvent,
  SessionResult,
  SyncResult,
  SyncSettingsResult,
} from "./envelope";
import { OpenRepositoryFolderResult, OpenTerminalResult, SetFontsRefusal, ToolSettings } from "./tools";
import { OpenPullRequestResult, ReviewPullRequestResult } from "./pull-request";

// Contract §1 "Schemas": `bun run export:schemas` writes these files, and `--check` refuses a stale one.
// `src-tauri/build.rs` generates serde types from the files of the schemas that the shell reads.
export const SCHEMA_DIR = join(import.meta.dir, "schemas");

export const EXPORTED = {
  "renderer-envelope": RendererEnvelope,
  "service-envelope": ServiceEnvelope,
  "native-first-envelope": NativeFirstEnvelope,
  response: Response,
  progress: ProgressEvent,
  "environment-result": EnvironmentResult,
  "choose-git-result": ChooseGitResult,
  "registration-result": RegistrationResult,
  "open-recent-repository-result": OpenRecentRepositoryResult,
  "recent-repositories-result": RecentRepositoriesResult,
  "read-workspace-result": ReadWorkspaceResult,
  "read-entries-result": ReadEntriesResult,
  "open-history-result": OpenHistoryResult,
  "load-history-result": LoadHistoryResult,
  "read-history-rows-result": ReadHistoryRowsResult,
  "search-history-result": SearchHistoryResult,
  "read-refs-result": ReadRefsResult,
  "read-comparison-result": ReadComparisonResult,
  "read-trust-result": ReadTrustResult,
  "approve-trust-result": ApproveTrustResult,
  "revoke-trust-result": RevokeTrustResult,
  "operation-result": OperationResult,
  "session-result": SessionResult,
  // Feature 003 contract Δ3.
  "read-tracking-result": ReadTrackingResult,
  "review-sync-result": ReviewSyncResult,
  "sync-result": SyncResult,
  "clone-result": CloneResult,
  "sync-settings-result": SyncSettingsResult,
  // Feature 004 contract Δ3 and Δ10.
  "read-branches-result": ReadBranchesResult,
  "read-worktrees-result": ReadWorktreesResult,
  // Feature 024 contract Δ2.
  "read-bisect-result": ReadBisectResult,
  "read-git-settings-result": ReadGitSettingsResult,
  "review-workbench-result": ReviewWorkbenchResult,
  "run-workbench-result": RunWorkbenchResult,
  "choose-worktree-folder-result": ChooseWorktreeFolderResult,
  "review-commit-result": ReviewCommitResult,
  // Feature 005 contract Δ3 and Δ10.
  "read-commit-changes-result": ReadCommitChangesResult,
  "read-commit-file-result": ReadCommitFileResult,
  "read-blame-result": ReadBlameResult,
  "read-ignore-file-result": ReadIgnoreFileResult,
  "preview-ignore-result": PreviewIgnoreResult,
  "open-submodule-result": OpenSubmoduleResult,
  "read-submodule-change-result": ReadSubmoduleChangeResult,
  "read-submodule-work-result": ReadSubmoduleWorkResult,
  "reveal-path-result": RevealPathResult,
  // Feature 013 contract Δ7.
  "open-difftool-result": OpenDifftoolResult,
  "open-file-result": OpenFileResult,
  "save-files-result": SaveFilesResult,
  // Feature 015 contract Δ3 and Δ10.
  "read-stashes-result": ReadStashesResult,
  // Feature 020 contract Δ4 to Δ7.
  "read-commit-identity-result": ReadCommitIdentityResult,
  "read-earlier-messages-result": ReadEarlierMessagesResult,
  "read-commit-template-result": ReadCommitTemplateResult,
  "read-fixup-target-result": ReadFixupTargetResult,
  // Feature 020 contract Δ3: one entry of `result.changed` of a `commit` response.
  "commit-changed-result": ChangedResult,
  "read-rebase-range-result": ReadRebaseRangeResult,
  // Feature 022 contract Δ3.
  "list-remotes-result": ListRemotesResult,
  // Feature 019 contract Δ3 and Δ5.
  "resolve-revision-result": ResolveRevisionResult,
  "find-history-row-result": FindHistoryRowResult,
  // Feature 006 contract Δ3 and Δ10.
  "list-dictionaries-result": ListDictionariesResult,
  "read-dictionary-result": ReadDictionaryResult,
  "dictionary-run-result": DictionaryRunResult,
  "remove-dictionary-result": RemoveDictionaryResult,
  "open-licence-link-result": OpenLicenceLinkResult,
  // Feature 007 contracts/release.md §5.
  "open-release-link-result": OpenReleaseLinkResult,
  // Feature 014 contract Δ3 and Δ10.
  "read-tree-result": ReadTreeResult,
  "read-tree-file-result": ReadTreeFileResult,
  // Feature 018 contract Δ1 and Δ3.
  "read-command-log-result": ReadCommandLogResult,
  "save-text-file-result": SaveTextFileResult,
  "open-terminal-result": OpenTerminalResult,
  "open-repository-folder-result": OpenRepositoryFolderResult,
  "tool-settings-result": ToolSettings,
  "set-fonts-refusal": SetFontsRefusal,
  "review-pull-request-result": ReviewPullRequestResult,
  "open-pull-request-result": OpenPullRequestResult,
  // Feature 026 contract Δ1 and Δ2.
  "search-files-result": SearchFilesResult,
  "read-working-file-result": ReadWorkingFileResult,
  // Feature 016 contract Δ3 and Δ7.
  "read-compare-changes-result": ReadCompareChangesResult,
  handshake: Handshake,
  "handshake-reply": HandshakeReply,
  "trust-record": TrustRecord,
  "process-request": ProcessRequest,
  "process-reply": ProcessReply,
  "mutation-request": MutationRequest,
  "mutation-reply": MutationReply,
  "trust-request": TrustRequest,
  "trust-reply": TrustReply,
  "wsl-request": WslRequest,
  // Feature 027 contract Δ1 and Δ3.
  signal: ShellSignal,
  event: ServiceEvent,
} as const;

const SUFFIX = ".schema.json";
const pascal = (name: string) => name.replace(/(^|-)([a-z])/g, (_m, _dash, c: string) => c.toUpperCase());

// typify names the root type from its title. Draft 7 is the draft of schemars 0.8, which typify reads.
export function renderSchemas(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(EXPORTED).map(([name, schema]) => {
      const json = { ...z.toJSONSchema(schema, { target: "draft-7" }) };
      json.title ??= pascal(name);
      return [name + SUFFIX, JSON.stringify(json, null, 2) + "\n"];
    }),
  );
}

// A checkout can turn LF into CRLF, so the check compares LF text.
export function staleSchemaFiles(dir = SCHEMA_DIR): string[] {
  const expected = renderSchemas();
  let present: string[] = [];
  try {
    present = readdirSync(dir).filter((name) => name.endsWith(SUFFIX));
  } catch {
    // A missing folder makes every file stale.
  }
  const stale = Object.entries(expected)
    .filter(([name, text]) => !present.includes(name) || readFileSync(join(dir, name), "utf8").replace(/\r\n/g, "\n") !== text)
    .map(([name]) => name);
  return [...stale, ...present.filter((name) => !Object.hasOwn(expected, name))].toSorted();
}

if (import.meta.main) {
  if (process.argv.includes("--check")) {
    const stale = staleSchemaFiles();
    if (stale.length > 0) {
      console.error(`Stale schema files in ${SCHEMA_DIR}: ${stale.join(", ")}. Run bun run export:schemas.`);
      process.exit(1);
    }
    console.log(`Schema files are current: ${SCHEMA_DIR}`);
  } else {
    mkdirSync(SCHEMA_DIR, { recursive: true });
    const files = renderSchemas();
    for (const name of readdirSync(SCHEMA_DIR)) if (name.endsWith(SUFFIX) && !Object.hasOwn(files, name)) rmSync(join(SCHEMA_DIR, name));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(SCHEMA_DIR, name), text);
    console.log(`Wrote ${Object.keys(files).length} schema files to ${SCHEMA_DIR}`);
  }
}
