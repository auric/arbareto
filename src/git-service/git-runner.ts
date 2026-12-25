// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { z } from "zod";
import {
  BootstrapLimits,
  CeilingLimits,
  EnvironmentPolicy as EnvironmentPolicySchema,
  NetworkLimits,
  ProcessContext,
  ProcessRequest,
  isSizeRuleCall,
  RegisteredLimits,
  RegisterGitCall,
  RegisterRepositoryCall,
  RegisterWslCall,
  ReleaseCall,
  ResolveGitCall,
  StartedCall,
  TrustCall,
  WslDistrosCall,
  WslProbeCall,
  type SaveCloseReply as SaveCloseReplySchema,
  type SaveOpenReply as SaveOpenReplySchema,
  type SaveWriteReply as SaveWriteReplySchema,
  type OpenFolderReply as OpenFolderReplySchema,
  type OpenTerminalReply as OpenTerminalReplySchema,
  type ShellOpenReply as ShellOpenReplySchema,
  type FileMoveReply as FileMoveReplySchema,
  type KeyFilesReply as KeyFilesReplySchema,
  type FILE_FACT_ERRORS,
  type REPLACE_ERRORS,
  type REPLACE_REFUSALS,
  type FileFact,
  type FileIdentity,
  type IdentityReply,
  type MarkerFailure,
  type MutationStarted,
  type RegisterRequest as RegisterRequestBase,
  type ResolveGitRequest,
  type TrustRecord,
  type TrustRecordV2,
  type TrustRequest,
  type WslDistrosResult,
  type WslFileResult,
  type WslFilesCall,
  type WslIndexResult,
  type WslIdentity,
} from "../contracts/channel";
import {
  COMMIT_PROCESS_DEADLINE_MS,
  GIT_PROCESS_DEADLINE_MS,
  IDENTITY_PATHS,
  REGISTERED_DEADLINE_CAP_MS,
  STALL_NOTICE_MS,
  STATUS_LISTING_BYTES,
  STREAMED_PROCESS_INPUT_BYTES,
  SUBMODULE_UPDATE_CEILING_MS,
  SUBMODULE_UPDATE_INACTIVITY_MS,
  SUBMODULE_WORK_PAGE,
  UNEXPECTED_DIAGNOSTIC_BYTES_PER_OPERATION,
  WINDOWS_COMMAND_LINE_UNITS,
} from "../contracts/limits";
import type { PUTTY_PROGRAMS, PUTTY_UNAVAILABLE_REASONS } from "../contracts/errors";
import { MATCHING_PROBE_WSL_FOLDER } from "../contracts/matching-probe";
import { NATIVE } from "../contracts/native-path";
import { ChannelPath, Identifier, isIdentifier, Text } from "../contracts/operations";
import wslProcess from "../contracts/wsl-process.json";
import { routeWslPath, wslUnitName } from "../contracts/wsl-route";
import { configGlobalPathArgs, configSystemPathArgs } from "./commands";
import type { Workspace } from "./registration";

export { isChannelPath } from "../contracts/operations";
export type { FileFact, FileIdentity, IdentityReply, MarkerFailure, MutationStarted, ProcessContext, ResolveGitRequest, TrustRecord, TrustRequest, WslDistrosCall, WslDistrosResult, WslIdentity };

// Contract §6 "Channel frames" `register`: the Git form, the repository form, or the WSL form (§11).
export type RegisterRequest = RegisterRequestBase | RegisterWslCall;

// Contract §7 environment policies, `search` of feature 002 contract Δ7, `remote` and `integrate` of feature 003 contract Δ7, and `mergetool` of feature 004 contract Δ7.
// `mutation-trace2` exists only after a supporting T091 result.
export type EnvironmentPolicy = z.infer<typeof EnvironmentPolicySchema>;

// Feature 003 contract Δ6: these policies take the network limits, and each process counts its own diagnostic bytes.
// Feature 027 contract Δ5: `background` is a `remote` policy.
const NETWORK_POLICIES: ReadonlySet<string> = new Set(["network", "remote", "integrate", "background", "rebase"]);

// Contract §6 "Byte caps": only a `run` with one of these policies gets `stop` at a full stdout collector. A run of another policy can still run hooks.
export const stopsAtBound = (policy: EnvironmentPolicy): boolean => policy === "probe" || policy === "read" || policy === "search";

// Contract §6 "Process replies": `exitCode` is null after a `stop` or a Job close. Only the expired call of a Job close carries `deadline` (§5 "Deadline outcomes").
export function exitKind(exit: GitExit, policy: EnvironmentPolicy, stdout: Pick<Collector, "limited">): "deadline" | "diagnosticLimit" | "exited" | "stopped" | "jobClosed" {
  if (exit.deadline !== undefined) return "deadline";
  if (exit.diagnosticLimit) return "diagnosticLimit";
  if (exit.exitCode !== null) return "exited";
  return stdout.limited && stopsAtBound(policy) ? "stopped" : "jobClosed";
}

export const isDeadlineStop = (end: unknown): boolean => typeof end === "object" && end !== null && (end as { stop?: unknown }).stop === "deadline";

// The end of parallel steps: a deadline first, then the first end in position order that is no Job close, then a Job close. Null and undefined: no end.
// A sibling cannot see a deadline, because the deadline closes the Job of every sibling (contract §5 "Deadline outcomes").
export function firstEnd<T>(ends: readonly (T | null | undefined)[], isDeadline: (end: T) => boolean, isClosed: (end: T) => boolean = () => false): T | null {
  const ended = ends.filter((end): end is T => end !== null && end !== undefined);
  return ended.find(isDeadline) ?? ended.find((end) => !isClosed(end)) ?? ended[0] ?? null;
}

// Parallel steps of one operation. Every step ends before the `firstEnd` rejection propagates.
export async function settleSteps<T extends readonly unknown[] | []>(work: T, isDeadline: (end: unknown) => boolean, isClosed?: (end: unknown) => boolean): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }> {
  const ends = await Promise.allSettled(work);
  const rejected = ends.flatMap((end) => (end.status === "rejected" ? [end.reason as unknown] : []));
  if (rejected.length > 0) throw firstEnd(rejected, isDeadline, isClosed) ?? rejected[0];
  return ends.map((end) => (end as PromiseFulfilledResult<unknown>).value) as { -readonly [K in keyof T]: Awaited<T[K]> };
}

// Contract §5: `git` is the 30-second deadline of every other Git process. `network` is a §12 update process.
export type ProcessKind = "git" | "commit" | "network";

// Feature 004 contract Δ6: a `mergetool` run carries the ceiling only (`CeilingLimits`), so it gets no stall notice.
export type ProcessLimits =
  | { deadlineMs: number; stallMs?: number }
  | { inactivityMs: number; ceilingMs: number; stallMs: number }
  | { ceilingMs: number; stallMs?: undefined };

export const PROCESS_LIMITS: Record<ProcessKind, ProcessLimits> = {
  git: { deadlineMs: GIT_PROCESS_DEADLINE_MS },
  commit: { deadlineMs: COMMIT_PROCESS_DEADLINE_MS, stallMs: STALL_NOTICE_MS },
  network: { inactivityMs: SUBMODULE_UPDATE_INACTIVITY_MS, ceilingMs: SUBMODULE_UPDATE_CEILING_MS, stallMs: STALL_NOTICE_MS },
};

export interface Collector {
  push(chunk: Uint8Array): void;
  // Every pushed byte and record, also after `limited`.
  readonly bytes: number;
  readonly records: number;
  readonly limited: boolean;
}

export interface GitCall {
  operationId: string;
  context: ProcessContext;
  arguments: readonly string[];
  // Contract §5: at most 64 KiB travels inline. Larger input streams, up to 512 MiB.
  input?: Uint8Array;
  environmentPolicy: EnvironmentPolicy;
  // Contract §6: only the `mutation` policy. `indexFile` is a candidate index in the registered Git directory.
  transaction?: { transactionId: string; indexFile: string };
  // Feature 023 plan.md D13: the plan ID of a `rebase` policy run. No other policy takes it.
  planId?: string;
  // Feature 002 contract Δ6, feature 005 contract Δ6: the shell runs its fixed WSL script, and `arguments` are the script arguments.
  script?: "matchingProbe" | "submoduleWork" | "grepProbe";
  limits: ProcessLimits;
  stdout: Collector;
  stderr: Collector;
  signal: AbortSignal;
  onActivity?: (state: "stalled" | "active") => void;
}

// Contract §6: the exit reply follows the forwarded bytes. `deadline` names the expired limit.
export interface GitExit {
  exitCode: number | null;
  // Null: the shell has no count. Null is never a process-end fact.
  activeDescendants: number | null;
  deadline?: "deadline" | "inactivity" | "ceiling";
  // Contract §5 "Total unexpected diagnostic output": the counted stderr reached 4 MiB, and the service sent `cancel`.
  diagnosticLimit?: true;
}

// The parsed `started` reply without `type` and `callId`. `folder` is the `recovery` folder path.
// Feature 027 contract Δ4: `reason` `yield` is a background fetch that did not yield within BACKGROUND_YIELD_MS.
export type StartedReply = { markerId: string } | { busy: true; reason?: "yield" } | { failure: MarkerFailure; folder: string };

// `confirm` replies `declined` or `approved` with `stored`. `confirmRun` replies `result` only. `revoke` replies `endedProcesses`.
export type TrustReply =
  | { result: "declined" }
  | { result: "approved"; stored?: false }
  | { result: "approved"; stored: true; record: TrustRecordV2 }
  | { endedProcesses: number };

export type RegisterReply = { result: "approved" | "declined" } | { result: "another"; bootstrapId: string; executablePath: string };

// Feature 004 contract Δ6 `reveal {repositoryId, path}`: the frame without `type` and `callId`.
export type RevealRequest = Omit<Extract<z.infer<typeof ProcessRequest>, { type: "reveal" }>, "type" | "callId">;

// Feature 005 contract Δ6: the frames of `fileDelete`, `fileReplace`, and `shadow` without `type` and `callId`, and their replies without them.
type FrameOf<T extends string> = Omit<Extract<z.infer<typeof ProcessRequest>, { type: T }>, "type" | "callId">;
export type FileDeleteRequest = FrameOf<"fileDelete">;
export type FileDeleteExpected = FileDeleteRequest["entries"][number]["expected"];
export type DeleteEntryReply =
  | { result: "deleted" | "stale" | "absent" | "not-regular" | "stopped" }
  | { result: "recycled"; recycledPath: string }
  | { result: "kept"; hresult: number }
  | { result: "error"; code: FileFactError };
export type DeleteFolderReply = { result: "removed" | "kept" | "absent" | "not-regular" } | { result: "error"; code: FileFactError };
// `stopped`: a Windows stop or deadline before the delete phase, so nothing changed. `interrupted`: a WSL stop, deadline, or broken output, so the outcome is unknown.
export type FileDeleteReply = { entries: DeleteEntryReply[]; folders: DeleteFolderReply[] } | { result: "stopped" | "interrupted" };
// The 005 ignore form. Feature 008 contract Δ6 adds the target `working`, which this type leaves out.
export type FileReplaceRequest = Omit<FrameOf<"fileReplace">, "target" | "bytes" | "facts" | "source" | "folders"> & { target: "gitignore" | "exclude"; bytes: string };
export type FileReplaceReply = { result: "replaced" | "stale" | "stopped" | "interrupted" } | { result: "refused"; reason: "not-regular" } | { result: "error"; code: FileFactError };
// Feature 008 contract Δ6: the `fileReplace` frame with the target `working`, and `tempRemove`. `replaced` names the created folders.
export type WorkingReplaceRequest = Omit<FrameOf<"fileReplace">, "target" | "facts"> & { target: "working"; facts: NonNullable<FrameOf<"fileReplace">["facts"]> };
export type ReplaceRefusal = (typeof REPLACE_REFUSALS)[number];
export type ReplaceError = (typeof REPLACE_ERRORS)[number];
// `folders` of a failure names the folders that the write created before it. `source: kept`: Git's temporary file stays at its name.
export type WorkingReplaceReply =
  | { result: "replaced"; folders?: string[]; source?: "kept" }
  | { result: "stale"; folders?: string[] }
  | { result: "stopped" | "interrupted" }
  | { result: "refused"; reason: ReplaceRefusal; folders?: string[] }
  | { result: "error"; code: ReplaceError; folders?: string[] };
export type TempRemoveRequest = FrameOf<"tempRemove">;
// Not removed: `stale`, `absent`, `stopped`, and `error`. Unknown: `interrupted` (a WSL stop, deadline, or broken output).
export type TempRemoveReply = { result: "removed" | "stale" | "absent" | "stopped" | "interrupted" } | { result: "error"; code: ReplaceError };
// Feature 008 contract Δ3 "checkout-index deadline": the walk or Git deadline plus 1 s for each started 64 MiB of the sizes involved.
const SIZE_RULE_BYTES = 64 * 1024 * 1024;
const SIZE_RULE_MS = 1000;
export const sizeDeadlineMs = (bytes: number): number => GIT_PROCESS_DEADLINE_MS + Math.ceil(bytes / SIZE_RULE_BYTES) * SIZE_RULE_MS;
export type ShadowRequest = FrameOf<"shadow">;
export type ShadowReply = { shadowId: string } | { result: "error"; code: FileFactError };
// Feature 013 contract Δ4: the `shellOpen` and Save as frames without `type` and `callId`, and their replies without them.
type ReplyOf<S extends z.ZodType> = DistributiveOmit<z.infer<S>, "type" | "callId">;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type ShellOpenRequest = FrameOf<"shellOpen">;
export type ShellOpenResult = ReplyOf<typeof ShellOpenReplySchema>;
// Feature 018 contract Δ2.
export type OpenTerminalRequest = FrameOf<"openTerminal">;
export type OpenTerminalReply = ReplyOf<typeof OpenTerminalReplySchema>;
export type OpenFolderRequest = FrameOf<"openFolder">;
export type OpenFolderReply = ReplyOf<typeof OpenFolderReplySchema>;
export type SaveOpenRequest = FrameOf<"saveOpen">;
export type SaveOpenResult = ReplyOf<typeof SaveOpenReplySchema>;
export type SaveWriteRequest = FrameOf<"saveWrite">;
export type SaveWriteResult = ReplyOf<typeof SaveWriteReplySchema>;
export type SaveCloseRequest = FrameOf<"saveClose">;
export type SaveCloseResult = ReplyOf<typeof SaveCloseReplySchema>;
export type FileMoveRequest = FrameOf<"fileMove">;
export type FileMoveResult = ReplyOf<typeof FileMoveReplySchema>;
// Feature 022 contract Δ5 `keyFiles`.
export type KeyFilesRequest = FrameOf<"keyFiles">;
export type KeyFilesResult = ReplyOf<typeof KeyFilesReplySchema>;
// 001 contract §6 "Index publication" (T424). Only `published` renamed the lock over the index.
export type IndexPublishRequest = FrameOf<"indexPublish">;
export type IndexPublishReply = { result: "published" | "notOwned" } | { result: "error"; code: ReplaceError };

// Contract §6 "File facts": the `FileFacts` frame without `type` and `callId`. `index` goes through `indexedFileFacts`.
export type FileFactsRequest = Omit<Extract<z.infer<typeof ProcessRequest>, { type: "fileFacts" }>, "type" | "callId" | "index">;
// Contract §6 "Index digest in a read": a WSL `fileFacts` request with `index`.
export type IndexedFileFactsRequest = FileFactsRequest & { index: { sharedIndex?: string } };
export type { WslFileResult, WslFilesCall, WslIndexResult };

// Contract §6 "Walks": an `identity`, `fileFacts`, or `saveOpen` call without its value.
// `deadline`: the walk passed its §5 deadline. `canceled`: the signal aborted the call, and the service sent `cancel`.
export type WalkStop = { stop: "canceled" | "deadline" };
// Contract §6 "Walks" (T314): a `lingeringCount`, `register`, `resolveGit`, `started`, `revoke`, or `indexPublish` call past its deadline.
// The service sends no `cancel` for these calls, so only the deadline stops them.
export type WalkDeadline = { stop: "deadline" };

export interface GitRunner {
  run(call: GitCall): Promise<GitExit>;
  identities(operationId: string, context: ProcessContext, paths: readonly string[], signal: AbortSignal): Promise<IdentityReply[] | WalkStop>;
  // Replies with one fact per entry, in request order.
  fileFacts(request: FileFactsRequest, signal: AbortSignal): Promise<FileFact[] | WalkStop>;
  lingeringCount(operationId: string, commonDirectory: string): Promise<number | WalkDeadline>;
  register(request: RegisterRequest): Promise<RegisterReply | WalkDeadline>;
  // Replies with the `bootstrapId` of the new `gitProbe` context for `executablePath`.
  resolveGit(request: ResolveGitRequest): Promise<{ bootstrapId: string } | WalkDeadline>;
  release(target: { repositoryId: string } | { gitInstallationId: string }): void;
  closeJob(operationId: string): void;
  started(frame: MutationStarted): Promise<StartedReply | WalkDeadline>;
  ended(operationId: string, endProcesses: boolean): void;
  resolved(markerId: string): void;
  // Only `revoke` can end with the deadline.
  trust(request: TrustRequest): Promise<TrustReply | WalkDeadline>;
  // Feature 004 contract Δ3 `revealPath`: a walk. The shell refuses each failure with UNKNOWN_TARGET, so a `refused` frame throws RunnerRefusal.
  // Feature 005 contract Δ6: a walk that finds no entry replies `absent`.
  reveal(request: RevealRequest, signal: AbortSignal): Promise<"shown" | "absent" | WalkStop>;
  // Feature 005 contract Δ6. Every request gets one reply, also after `cancel`, so a call waits for it within the walk deadline. No reply by then gives `canceled`.
  fileDelete(request: FileDeleteRequest, signal: AbortSignal): Promise<FileDeleteReply | WalkStop>;
  fileReplace(request: FileReplaceRequest, signal: AbortSignal): Promise<FileReplaceReply | WalkStop>;
  // Feature 008 contract Δ6, as `fileDelete`: one reply per request, also after `cancel`.
  fileReplaceWorking(request: WorkingReplaceRequest, signal: AbortSignal): Promise<WorkingReplaceReply | WalkStop>;
  tempRemove(request: TempRemoveRequest, signal: AbortSignal): Promise<TempRemoveReply | WalkStop>;
  shadow(request: ShadowRequest): Promise<ShadowReply>;
  // 001 contract §6 "Index publication": `cancel` and `closeJob` never stop it, so only the walk deadline does.
  indexPublish(request: IndexPublishRequest): Promise<IndexPublishReply | WalkDeadline>;
}

// Contract §6 "Channel frames" `wslProbe`: the frame fields and the output collectors of the streamed probe.
export interface WslProbeRun extends WslProbeCall {
  stdout: Collector;
  stderr: Collector;
  signal: AbortSignal;
}

// Contract §11: the WSL frames. Only a Windows service sends them.
export interface WslRunner {
  // The context path, and for a WSL prefix also the distro facts.
  wslDistros(call: WslDistrosCall): Promise<WslDistrosResult>;
  // Streams and exits as `run`.
  wslProbe(call: WslProbeRun): Promise<GitExit>;
  // Contract §6 "WSL file work": one result per `digest` entry, or one result for another mode.
  wslFiles(request: WslFilesCall, signal: AbortSignal): Promise<WslFileResult[] | WalkStop>;
  // Contract §6 "Index digest in a read": the facts and the `indexDigest` result of one `fileFacts` request.
  indexedFileFacts(request: IndexedFileFactsRequest, signal: AbortSignal): Promise<{ facts: FileFact[]; index: WslIndexResult } | WalkStop>;
}

type FileFactError = (typeof FILE_FACT_ERRORS)[number];

// Feature 003 contract Δ6 `pageant {repositoryId, remote}` or `{cloneId}`: the frame fields without `type` and `callId`.
export type PageantRequest = { operationId: string; repositoryId: string; remote: string } | { operationId: string; cloneId: string };
type PuttyFailed = { result: "failed"; reason: (typeof PUTTY_UNAVAILABLE_REASONS)[number]; program: (typeof PUTTY_PROGRAMS)[number]; path: string };
// The reply without `type` and `callId`. `git`: `sshClient` is `git`, and the shell started no process.
export type PageantReply = { result: "git" | "none" | "ready" } | PuttyFailed;
// Feature 003 contract Δ6 `destinationFacts {cloneId}`. A link or a junction gives `other`.
export type DestinationFactsReply = { result: "absent" | "empty" | "not-empty" | "file" | "other" } | { result: "error"; code: FileFactError };
// Feature 004 contract Δ6: the `worktreeAdd` form names the binding by `bootstrapId`, and its reply adds the bound path in Git's form for the route.
export type WorktreeAddFactsReply = DestinationFactsReply & { path: string };
export type DestinationFactsRequest = { operationId: string; cloneId: string } | { operationId: string; bootstrapId: string };
// Feature 003 contract Δ6 `terminal`. `repositoryId` names the worktree of a `sync` target. A `clone` target has none.
export interface TerminalRequest {
  operationId: string;
  gitInstallationId: string;
  repositoryId?: string;
  target: string;
}
export type TerminalReply = { result: "started" } | PuttyFailed;

// Feature 003 contract Δ6: the private requests of `sync`, `clone`, and `connectInTerminal`. Only a Windows service sends `pageant` and `terminal`.
// Feature 013 contract Δ4. Each request gets at most one reply. A `saveOpen` that a `cancel` or a `closeJob` stops gets no reply (T093, proposed). Save as ends by `saveClose`.
// T093: an abort of `signal` sends `cancel` for `saveOpen`, which stops the layout walk with no reply (contract §6 "Walks").
export interface FileToolsRunner {
  shellOpen(request: ShellOpenRequest): Promise<ShellOpenResult>;
  // Feature 018 contract Δ2: the shell starts the program or Explorer and replies at once. No operation ID and no cancel.
  openTerminal(request: OpenTerminalRequest): Promise<OpenTerminalReply>;
  openFolder(request: OpenFolderRequest): Promise<OpenFolderReply>;
  saveOpen(request: SaveOpenRequest, signal: AbortSignal): Promise<SaveOpenResult | WalkStop>;
  saveWrite(request: SaveWriteRequest): Promise<SaveWriteResult>;
  saveClose(request: SaveCloseRequest): Promise<SaveCloseResult>;
  fileMove(request: FileMoveRequest): Promise<FileMoveResult>;
}

export interface SyncRunner {
  pageant(request: PageantRequest): Promise<PageantReply>;
  // Only the reply to the `worktreeAdd` form carries `path`.
  destinationFacts(request: DestinationFactsRequest): Promise<DestinationFactsReply | WorktreeAddFactsReply>;
  terminal(request: TerminalRequest): Promise<TerminalReply>;
  // Feature 022 contract Δ5: only a Windows service sends `keyFiles`, and never for a WSL repository.
  keyFiles(request: KeyFilesRequest): Promise<KeyFilesResult>;
}

export { REFUSED_CODES } from "../contracts/channel";
export type RefusedCode = "INVALID_REQUEST" | "UNKNOWN_TARGET" | "GIT_CHANGED" | "REPOSITORY_UNAVAILABLE" | "PROCESS_OWNERSHIP_FAILED";

export class RunnerRefusal extends Error {
  constructor(
    readonly code: RefusedCode,
    detail?: string,
  ) {
    super(detail === undefined ? code : `${code}: ${detail}`);
  }
}

const refuse = (detail: string): never => {
  throw new RunnerRefusal("INVALID_REQUEST", detail);
};

// Feature 003 contract Δ3 `clone` step 4: the items before the URL and the destination.
const CLONE_PREFIX = ["--no-lazy-fetch", "clone", "--progress", "--no-recurse-submodules", "--"];

const fits = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;

// Contract §6 "Channel frames" `indexFile`: a candidate index name.
const CANDIDATE_PREFIX = "arbareto-candidate-";
const Transaction = z.strictObject({
  transactionId: Identifier,
  indexFile: ChannelPath.refine((path) => (path.split(NATIVE.separator).at(-1) ?? "").startsWith(CANDIDATE_PREFIX)),
});
const IdentityPaths = z.array(ChannelPath).min(1).max(IDENTITY_PATHS);

export const checkContext = (context: ProcessContext): boolean => fits(ProcessContext, context);

// The UTF-16 units of the command line that the shell builds (src-tauri/src/spawn.rs `command_line`), with the terminating null.
// Every platform keeps this Windows bound. It is stricter than the Linux and macOS `execve` bounds, such as 128 KiB for each Linux argument.
export function commandLineUnits(program: string, args: readonly string[]): number {
  let units = program.length + 3;
  for (const arg of args) {
    const quote = arg === "" || arg.includes(" ") || arg.includes("\t");
    units += 1 + arg.length + (quote ? 2 : 0);
    // A run of backslashes before a quote doubles, and the quote gets one more backslash.
    for (const m of arg.matchAll(/(\\*)"/g)) units += m[1].length + 1;
    if (quote) units += /\\*$/.exec(arg)![0].length;
  }
  return units;
}

// Contract §6: the groups in order, in batches within the command-line bound. A number is the index of the first group that fits no batch.
// `units` must measure a fixed command line with the texts appended as arguments. `commandLineUnits` adds one term per argument, so a text adds the same units to any batch.
export function unitBatches(groups: readonly (readonly string[])[], units: (texts: string[]) => number): string[][] | number {
  const batches: string[][] = [];
  let total = 0;
  for (const [i, texts] of groups.entries()) {
    const own = texts.reduce((n, text) => n + commandLineUnits("", [text]) - commandLineUnits("", []), 0);
    const last = batches.at(-1);
    if (last !== undefined && total + own <= WINDOWS_COMMAND_LINE_UNITS) {
      last.push(...texts);
      total += own;
      continue;
    }
    total = units([...texts]);
    if (total > WINDOWS_COMMAND_LINE_UNITS) return i;
    batches.push([...texts]);
  }
  return batches;
}

// Contract §11 "Process launch": the `wsl.exe` program and the approved paths of a WSL Git.
export interface WslLaunch {
  wslExecutable: string;
  distro: string;
  git: string;
  systemdRun: string;
  systemctl: string;
  setsid: string;
  // The probe fact `noexpand 0`. The 7th wrapper argument `noexp` is `1` then, and empty otherwise.
  noexpand: boolean;
}

// The shell keeps `<n>` as a `u32` (src-tauri/src/process_requests.rs `next_unit`), so this is its widest form.
const WIDEST_UNIT = 4_294_967_295;
// The widest identity that the shell binds: a 64-bit inode and a 64-bit file system ID (src-tauri/src/wsl.rs `bind`).
const WIDEST_IDENTITY = `${"9".repeat(20)} ef53:${"f".repeat(16)}`;
const WRAPPER = wslProcess.wrapper.join("\n");
const WORK_SCRIPT = wslProcess.submoduleWork.join("\n");

// The units of the `wsl.exe` command line that runs `program` through the wrapper (src-tauri/src/wsl.rs `wrapped`).
function wrappedUnits(launch: WslLaunch, operationId: string, mode: string, index: string, program: string, args: readonly string[], bind: readonly string[] = []): number {
  const head = ["--distribution", launch.distro, "--cd", "/", "--exec", "/bin/sh", "-c", WRAPPER, "sh", ...bind, wslUnitName(operationId, WIDEST_UNIT), mode, index];
  return commandLineUnits(launch.wslExecutable, [...head, launch.systemdRun, launch.systemctl, launch.setsid, launch.noexpand ? "1" : "", program, ...args]);
}

// Contract §6 "Process fields": the units of the `wsl.exe` command line that the shell builds (src-tauri/src/wsl.rs `git_command`, `wrapped`, and `bind`).
// `args` start with `--no-lazy-fetch`. The shell puts `-C <directory>` right after it.
export function wslCommandLineUnits(launch: WslLaunch, operationId: string, mode: string, index: string, directory: string, args: readonly string[]): number {
  return wrappedUnits(launch, operationId, mode, index, launch.git, ["--no-lazy-fetch", "-C", directory, ...args.slice(1)], ["bind", "/usr/bin/stat", directory, WIDEST_IDENTITY]);
}

const launchOf = (w: NonNullable<Workspace["wsl"]>): WslLaunch => ({ wslExecutable: w.wslExecutable, distro: w.distro, git: w.path, systemdRun: w.systemdRun, systemctl: w.systemctl, setsid: w.setsid, noexpand: w.noexpand });

// Contract §6 "Process fields": the units of the command line that the shell starts for one call under `policy`.
// The shell starts a Windows Git as `executablePath`, the Git file in the `--exec-path` folder, and a WSL Git through `wsl.exe`.
export function stepUnits(ctx: { operationId: string; workspace: Pick<Workspace, "worktreeRoot" | "wsl">; installation: { executablePath: string } }, policy: EnvironmentPolicy, args: readonly string[]): number {
  const w = ctx.workspace.wsl;
  if (w === undefined) return commandLineUnits(ctx.installation.executablePath, args);
  const route = routeWslPath(ctx.workspace.worktreeRoot, { listed: [w.distro], registry: [{ name: w.distro, guid: w.guid, version: 2 }] });
  if (route.kind !== "wsl") throw new TypeError("a WSL workspace needs a Linux worktree root");
  return wslCommandLineUnits(launchOf(w), ctx.operationId, policy, "", route.linuxPath, args);
}

// Feature 005 contract Δ3 `readSubmoduleWork` "WSL route": the units of one `submoduleWork` run, with the script text (src-tauri/src/wsl.rs `submodule_work_command`).
export function workScriptUnits(ctx: { operationId: string; workspace: Pick<Workspace, "wsl"> }, args: readonly string[]): number {
  const w = ctx.workspace.wsl;
  if (w === undefined) throw new TypeError("the submoduleWork script needs a WSL workspace");
  return wrappedUnits(launchOf(w), ctx.operationId, "read", "", "/bin/sh", ["-c", WORK_SCRIPT, "sh", w.path, ...args]);
}

// The policies of each context kind, as src-tauri/src/process_requests.rs `policy_fits` admits them (feature 004 contract Δ6).
const CONTEXT_POLICIES: Record<ProcessContext["contextKind"], readonly EnvironmentPolicy[]> = {
  gitProbe: ["probe"],
  repositoryDiscovery: ["probe"],
  registeredOperation: ["read", "mutation", "network", "search", "remote", "integrate", "mergetool", "difftool", "background", "rebase"],
  clone: ["remote"],
  globalConfig: ["read", "integrate"],
  worktreeAdd: ["integrate"],
  // Feature 005 contract Δ6: the 001 `read` policy with the shadow cwd.
  ignorePreview: ["read"],
};

// Feature 004 contract Δ6: the three `globalConfig` arrays, each with the policy of its contract Δ3 step (src-tauri `global_config_fits`).
function globalConfigFits(args: readonly string[], policy: EnvironmentPolicy): boolean {
  const list = ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs", "config", "list", "--show-scope", "--show-origin", "-z"];
  if (args.length === list.length && list.every((arg, i) => args[i] === arg)) return policy === "read";
  const write = (args.length === 7 && args[2] === "set") || (args.length === 6 && args[2] === "unset");
  return write && args[0] === "--no-lazy-fetch" && args[1] === "config" && args[3] === "--global" && args[4] === "--" && policy === "integrate";
}

// Git 2.55 `git.c` `handle_options`: the global options that take the next item as their value (src-tauri `VALUE_OPTIONS`).
const VALUE_OPTIONS: ReadonlySet<string> = new Set(["--git-dir", "--namespace", "--work-tree", "-c", "--config-env", "--shallow-file", "-C", "--attr-source"]);

// Feature 004 contract Δ6: `worktree add` and `clone` write a folder that only their bound contexts name (src-tauri `runs_bound_command`).
// `handle_options` stops at the first item without `-` and at the help and version options.
function runsBoundCommand(args: readonly string[]): boolean {
  let i = 0;
  while (i < args.length && args[i]!.startsWith("-") && !["--help", "-h", "--version", "-v"].includes(args[i]!)) i += VALUE_OPTIONS.has(args[i]!) ? 2 : 1;
  return args[i] === "clone" || (args[i] === "worktree" && args[i + 1] === "add");
}

// Feature 004 contract Δ3 and Δ6: `worktree add [[--track] -b <new>] -- <path> <commit>`. The shell also checks the path against its binding (src-tauri `worktree_add_fits`).
const worktreeAddForm = (args: readonly string[]): boolean =>
  args[0] === "--no-lazy-fetch" &&
  args[1] === "worktree" &&
  args[2] === "add" &&
  (args.length === 6 ? args[3] === "--" : args.length === 8 ? args[3] === "-b" && args[5] === "--" : args.length === 9 && args[3] === "--track" && args[4] === "-b" && args[6] === "--" && args[8]!.length > 13 && args[8]!.startsWith("refs/remotes/"));

// Feature 005 contract Δ6: the fixed arrays of an `ignorePreview` context (src-tauri/src/shadow.rs `fits`).
// The arrays that read or write a working-tree file carry `-c core.longpaths=true` after `--no-lazy-fetch` on Windows only.
// The service does not know the route of a shadow here, so both forms pass. The shell admits only the form of its route.
export function shadowArrayFits(args: readonly string[], windows: boolean): boolean {
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, i) => item === b[i]);
  const long = windows ? ["--no-lazy-fetch", "-c", "core.longpaths=true"] : ["--no-lazy-fetch"];
  if (same(args, ["--no-lazy-fetch", "init", "-q", "--template="])) return true;
  if (same(args, ["--no-lazy-fetch", "hash-object", "-w", "--no-filters", "--stdin"])) return true;
  if (same(args, ["--no-lazy-fetch", "update-index", "-z", "--index-info"])) return true;
  if (!same(args.slice(0, long.length), long)) return false;
  const rest = args.slice(long.length);
  const checkout = ["-c", "core.autocrlf=false", "-c", "core.eol=lf", "checkout-index", "-a", "-f"];
  if (same(rest, ["hash-object", "-w", "--no-filters", "--stdin-paths"]) || same(rest, ["hash-object", "--no-filters", "--stdin-paths"])) return true;
  if (same(rest, checkout) || same(rest, [...checkout, "--prefix=.git/info/"])) return true;
  if (rest[0] !== "-c" || (rest[1] !== "core.ignorecase=true" && rest[1] !== "core.ignorecase=false")) return false;
  const tail = rest[2] === "-c" && rest[3]?.startsWith("core.excludesFile=") ? rest.slice(4) : rest.slice(2);
  return same(tail, ["check-ignore", "--no-index", "-z", "--stdin", "-v", "-n"]);
}

// Contract §6 "Process fields" and §7 "Missing objects". A refused call starts no process.
// The schemas check each field. The rules between fields stay here.
// Feature 023 data-model §4: a plan ID is a lowercase UUID.
export const PLAN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function checkCall(call: GitCall): void {
  const { context, arguments: args, environmentPolicy: policy, transaction, input } = call;
  if (!isIdentifier(call.operationId) || !checkContext(context)) refuse("context");
  if (!Array.isArray(args) || !args.every((arg) => fits(Text, arg))) refuse("argument");
  // The service has no executable path, so the empty program gives the smallest possible command line.
  if (commandLineUnits("", args) > WINDOWS_COMMAND_LINE_UNITS) refuse("command line");
  // Feature 003 contract Δ6: a `clone` context runs only the fixed clone array under `remote`.
  const kind = context.contextKind;
  const clone = kind === "clone";
  const bootstrap = kind === "gitProbe" || kind === "repositoryDiscovery";
  if (clone && (policy !== "remote" || args.length !== 7 || !CLONE_PREFIX.every((arg, i) => args[i] === arg))) refuse("clone");
  if (call.script === "submoduleWork") {
    checkWorkScript(call);
  } else if (call.script === "grepProbe") {
    checkGrepScript(call);
  } else if (call.script !== undefined) {
    checkProbeScript(call);
  } else if (context.contextKind === "gitProbe") {
    const probe = args.length === 1 && (args[0] === "--exec-path" || args[0] === "version");
    // Contract §6 `gitProbe`: the shell also admits the two exact `git var` arrays of §7 "Configuration file paths".
    const paths = [configSystemPathArgs(), configGlobalPathArgs()].some((known) => known.length === args.length && known.every((arg, i) => arg === args[i]));
    if (!probe && !paths) refuse("gitProbe permits only the exec-path, version, and configuration path probes");
  } else if (args[0] !== "--no-lazy-fetch") {
    refuse("first argument must be --no-lazy-fetch");
  }
  if (!CONTEXT_POLICIES[kind].includes(policy)) refuse("environment policy");
  if (kind === "globalConfig" && !globalConfigFits(args, policy)) refuse("globalConfig");
  if (kind === "worktreeAdd" && !worktreeAddForm(args)) refuse("worktreeAdd");
  if (kind === "ignorePreview" && !shadowArrayFits(args, true) && !shadowArrayFits(args, false)) refuse("ignorePreview");
  if (kind === "registeredOperation" && call.script === undefined && runsBoundCommand(args)) refuse("bound command");
  if (input !== undefined && (!(input instanceof Uint8Array) || input.length > STREAMED_PROCESS_INPUT_BYTES)) refuse("input");
  // Feature 004 contract Δ6 and feature 013 plan.md D3: the shell gives a `mergetool` or `difftool` child a closed stdin pipe.
  const tool = policy === "mergetool" || policy === "difftool";
  if (tool && input !== undefined) refuse("input");
  if (transaction !== undefined && !(policy === "mutation" && fits(Transaction, transaction))) refuse("transaction");
  if ((policy === "rebase") !== (call.planId !== undefined) || (call.planId !== undefined && !PLAN_ID.test(call.planId))) refuse("rebase plan");
  // Contract §6 "Channel frames" `limits`. The WSL distro start cap waits for §11.
  const limits = NETWORK_POLICIES.has(policy) ? NetworkLimits : tool ? CeilingLimits : bootstrap ? BootstrapLimits : RegisteredLimits;
  if (!fits(limits, call.limits)) refuse("limits");
  // Feature 008 contract Δ3: only the `checkout-index --temp` array of a registered operation takes the size-rule deadline above the cap.
  const deadline = (call.limits as { deadlineMs?: number }).deadlineMs;
  if (limits === RegisteredLimits && deadline !== undefined && deadline > REGISTERED_DEADLINE_CAP_MS && !(kind === "registeredOperation" && isSizeRuleCall(args))) refuse("limits");
}

// Feature 002 contract Δ6: the checks of src-tauri/src/wsl.rs `matching_probe_command` and the `run` route of the shell.
// The script evaluates `$(($# % count))`, and a bash `/bin/sh` runs a command in an array subscript there, so the run length holds only digits.
const ownedProbeFolder = (folder: string) => folder.startsWith(MATCHING_PROBE_WSL_FOLDER) && isIdentifier(folder.slice(MATCHING_PROBE_WSL_FOLDER.length));
function checkProbeScript(call: GitCall): void {
  const [folder = "", tip = "", length = "", ...runs] = call.arguments;
  const count = /^[1-9][0-9]*$/.test(length) ? Number(length) : 0;
  const valid =
    call.script === "matchingProbe" &&
    call.context.contextKind === "registeredOperation" &&
    call.environmentPolicy === "search" &&
    ownedProbeFolder(folder) &&
    /^[0-9a-f]{40}$/.test(tip) &&
    count >= 1 &&
    runs.length >= count &&
    runs.length % count === 0 &&
    runs.every((item, i) => i % count !== 0 || item === "--no-lazy-fetch");
  if (!valid) refuse("matchingProbe");
}

// Feature 026 contract Δ3: the checks of src-tauri/src/wsl.rs `grep_probe_command` and the `run` route of the shell.
function checkGrepScript(call: GitCall): void {
  const [folder = "", first, gitDir] = call.arguments;
  const valid = call.context.contextKind === "registeredOperation" && call.environmentPolicy === "search" && ownedProbeFolder(folder) && first === "--no-lazy-fetch" && gitDir === `--git-dir=${folder}`;
  if (!valid) refuse("grepProbe");
}

// Feature 005 contract Δ6 (T115): the checks of src-tauri/src/wsl.rs `submodule_work_command` and the `run` route of the shell.
// The script evaluates `$((bound + 1))`, so the bound holds only digits, as the probe run length does.
function checkWorkScript(call: GitCall): void {
  const [folder = "", phase = "", bound = "", ...targets] = call.arguments;
  const valid =
    call.context.contextKind === "registeredOperation" &&
    call.environmentPolicy === "read" &&
    ownedProbeFolder(folder) &&
    (phase === "a" || phase === "b") &&
    /^[1-9][0-9]*$/.test(bound) &&
    Number(bound) <= STATUS_LISTING_BYTES &&
    targets.length >= 1 &&
    targets.length <= SUBMODULE_WORK_PAGE &&
    targets.every((target) => target.startsWith("/"));
  if (!valid) refuse("submoduleWork");
}

export function checkIdentityPaths(paths: readonly string[]): void {
  if (!fits(IdentityPaths, paths)) refuse("identity paths");
}

// The `type` literal selects the `FileFacts` frame schema. A request that holds `type` or `callId` breaks the field set.
export function checkFileFacts(request: FileFactsRequest | IndexedFileFactsRequest, indexed = false): void {
  const valid = typeof request === "object" && request !== null && !("type" in request) && !("callId" in request) && "index" in request === indexed;
  if (!valid || !fits(ProcessRequest, { type: "fileFacts", callId: crypto.randomUUID(), ...request })) refuse("fileFacts");
}

export function checkWslFiles(request: WslFilesCall): void {
  const valid = typeof request === "object" && request !== null && !("type" in request) && !("callId" in request);
  if (!valid || !fits(ProcessRequest, { type: "wslFiles", callId: crypto.randomUUID(), ...request })) refuse("wslFiles");
}

// The result kinds of each `wslFiles` mode (contract §6 "WSL file work").
const ENTRY_KINDS = ["file", "directory", "link", "absent", "other", "error"];
const MODE_KINDS: Record<WslFilesCall["mode"], readonly string[]> = {
  digest: ENTRY_KINDS,
  indexDigest: ["index", "error"],
  hashObject: [...ENTRY_KINDS, "object"],
  catFile: ["blob", "error"],
  lock: ["lock", "locked", "error"],
  candidate: ["candidate", "absent", "bound", "error"],
  publish: ["published", "mismatch", "notOwned", "error"],
  remove: ["removed", "notOwned", "error"],
  tool: ["toolFile", "error"],
  template: ["template", "absent", "error"],
  rebasePlan: ["written", "error"],
  rebasePlanRemove: ["removed", "absent", "error"],
};

// The rules between a request and its results that the reply schema cannot state.
export function wslResultsFit(request: WslFilesCall, results: readonly WslFileResult[]): boolean {
  const entries = "files" in request && request.mode !== "rebasePlan" ? request.files : [];
  if (results.length !== (request.mode === "digest" ? entries.length : 1)) return false;
  return results.every((result, i) => {
    if (!MODE_KINDS[request.mode].includes(result.kind)) return false;
    const components = entries[i]?.path.length ?? 0;
    if (result.kind === "error") return result.component <= components;
    if (result.kind === "link") return result.component >= 1 && result.component <= components && (result.targetBytes !== undefined) === (result.component === components);
    if (result.kind === "file") return result.bound === undefined ? request.mode === "digest" : "bound" in request && result.bound === request.bound;
    if (result.kind === "index") return indexFits(result, request.mode === "indexDigest" ? request.sharedIndex : undefined);
    return true;
  });
}

// A shared part comes exactly when the request names a shared index.
export function indexFits(result: WslIndexResult, sharedIndex: string | undefined): boolean {
  return result.kind === "error" ? result.component === 0 : (result.sharedIndex !== undefined) === (sharedIndex !== undefined);
}

// The replies that each register form permits. Only a Git registration with `confirm: true` can reply `another`.
export function checkRegister(request: RegisterRequest): "approved" | "confirm" | "wsl" {
  const git = RegisterGitCall.safeParse(request);
  if (git.success) return git.data.confirm ? "confirm" : "approved";
  if (fits(RegisterRepositoryCall, request)) return "approved";
  const wsl = RegisterWslCall.safeParse(request);
  return wsl.success ? (wsl.data.confirm ? "wsl" : "approved") : refuse("register");
}

export function checkWslDistros(call: WslDistrosCall): void {
  if (!fits(WslDistrosCall, call)) refuse("wslDistros");
}

// The schema checks the frame fields. The collectors and the signal stay local.
export function checkWslProbe(call: WslProbeRun): void {
  const { stdout: _stdout, stderr: _stderr, signal: _signal, ...frame } = call;
  if (!fits(WslProbeCall, frame)) refuse("wslProbe");
}

export function checkResolveGit(request: ResolveGitRequest): void {
  if (!fits(ResolveGitCall, request)) refuse("resolveGit");
}

export function checkRelease(target: { repositoryId: string } | { gitInstallationId: string }): void {
  if (!fits(ReleaseCall, target)) refuse("release");
}

export function checkStarted(frame: MutationStarted): void {
  if (!fits(StartedCall, frame)) refuse("started");
}

export function checkTrust(request: TrustRequest): void {
  if (!fits(TrustCall, request)) refuse("trust");
}

// Feature 003 and feature 004 contract Δ6. The `type` literal selects the frame schema. A request that holds `type` or `callId` breaks the field set.
export function checkSyncRequest(
  type: "pageant" | "destinationFacts" | "terminal" | "reveal" | "fileDelete" | "fileReplace" | "tempRemove" | "shadow" | "indexPublish" | "shellOpen" | "saveOpen" | "saveWrite" | "saveClose" | "fileMove" | "keyFiles" | "networkFacts" | "openTerminal" | "openFolder",
  request: object,
): void {
  const valid = typeof request === "object" && request !== null && !("type" in request) && !("callId" in request);
  if (!valid || !fits(ProcessRequest, { type, callId: crypto.randomUUID(), ...request })) refuse(type);
}
export const checkPageant = (request: PageantRequest): void => checkSyncRequest("pageant", request);

// Retains at most `maxBytes` bytes and `maxRecords` records that end at `separator`. A byte that it cannot retain sets `limited`.
export function createCollector(options: { maxBytes: number; maxRecords?: number; separator?: number }) {
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let records = 0;
  let kept = 0;
  let keptRecords = 0;
  let limited = false;
  return {
    push(chunk: Uint8Array): void {
      bytes += chunk.length;
      let end = limited ? 0 : Math.min(chunk.length, options.maxBytes - kept);
      if (options.separator !== undefined) {
        for (let i = 0; i < chunk.length; i++) {
          if (i < end && options.maxRecords !== undefined && keptRecords >= options.maxRecords) end = i;
          if (chunk[i] !== options.separator) continue;
          records++;
          if (i < end) keptRecords++;
        }
      }
      if (end < chunk.length) limited = true;
      if (end > 0) {
        chunks.push(new Uint8Array(chunk.subarray(0, end)));
        kept += end;
      }
    },
    get bytes() {
      return bytes;
    },
    get records() {
      return records;
    },
    get limited() {
      return limited;
    },
    take(): Uint8Array {
      const out = new Uint8Array(kept);
      let at = 0;
      for (const c of chunks) {
        out.set(c, at);
        at += c.length;
      }
      return out;
    },
  };
}

// Contract §6 "Byte caps": one count of forwarded stderr bytes per operation. A call of a network policy counts only its own bytes (feature 003 contract Δ5).
export function createDiagnosticCounter() {
  const totals = new Map<string, number>();
  type Counted = Pick<GitCall, "operationId" | "environmentPolicy" | "stderr">;
  // Feature 013 contract Δ4 "Byte caps": a `difftool` child drains into its bounded tail and never counts, so output volume never stops a user's tool.
  const reached = (call: Counted) =>
    call.environmentPolicy !== "difftool" && (NETWORK_POLICIES.has(call.environmentPolicy) ? call.stderr.bytes : (totals.get(call.operationId) ?? 0)) >= UNEXPECTED_DIAGNOSTIC_BYTES_PER_OPERATION;
  return {
    // Counts one forwarded stderr chunk after the collector took it. Returns true when the service must send `cancel`.
    add(call: Counted, bytes: number): boolean {
      if (call.environmentPolicy === "difftool") return false;
      if (!NETWORK_POLICIES.has(call.environmentPolicy)) totals.set(call.operationId, (totals.get(call.operationId) ?? 0) + bytes);
      return reached(call);
    },
    reached,
    clear(operationId: string): void {
      totals.delete(operationId);
    },
  };
}
