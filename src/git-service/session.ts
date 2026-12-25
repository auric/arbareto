// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Handshake, ShellSignal } from "../contracts/channel";
import { DEFAULT_VIEW, isDefaultView } from "../contracts/diff-view";
import { validateRequest, type ChangeEntry, type Response, type ServiceRequest } from "../contracts/envelope";
import { codeFitsState, type ErrorCode } from "../contracts/errors";
import { movedGitlink } from "../contracts/file-action";
import { revisionTextRefusal } from "../contracts/filter-text";
import { CLONE_URL_BYTES, FILE_TREE_REVEAL_DEPTH, FILTER_TEXT_BYTES, GIT_PROCESS_DEADLINE_MS, HISTORY_REVISION_TEXT_BYTES, HISTORY_VIEW_COMMITS, PUBLIC_FRAME_BODY_BYTES, READ_DEADLINE_MS, RECORDED_REQUEST_IDS } from "../contracts/limits";
import { isIdentifier } from "../contracts/operations";
import { repoPathRefusal } from "../contracts/repo-path";
import { decodeStrictJson, hasFractionOrExponent, isObject } from "../contracts/strict-json";
import { isWindows, NATIVE } from "../contracts/native-path";
import { wslIdentityPath } from "../contracts/wsl-route";
import { RunnerRefusal, type FileToolsRunner, type GitRunner, type OpenFolderReply, type OpenTerminalReply, type SyncRunner, type WslRunner } from "./git-runner";
import { createApprovals } from "./approvals";
import { commandSource, createCommandLog, recordCalls, type CommandLog } from "./command-log";
import { createBlameReader, type BlameOptions } from "./blame";
import { createBranchesReader } from "./branches";
import { createCommitChanges } from "./commit-changes";
import { isObjectId, isRefName } from "./commands";
import { readCompareChanges as compareChanges, type CompareSide } from "./compare-changes";
import { latin1 } from "./read-steps";
import { createCommitTrees } from "./commit-tree";
import { createFileSearch } from "./file-search";
import { readWorkingFile as readWorkingFile_, workingNames } from "./working-file";
import { filterText } from "../contracts/filter-text";
import { createCloner, type RouteTarget } from "./clone";
import { createCommitter } from "./commit";
import { createDictionaries, type DictionaryFetch, type DictionaryTimer } from "./dictionaries";
import { checkUpdate } from "./update-check";
import catalogFile from "../contracts/dictionaries.json";
import { Catalog } from "../contracts/dictionaries";
import { openFolderOf, openTerminalRequest } from "./open-tools";
import { createCommitReviewer } from "./commit-review";
import { createComparisonReader, rawRecord } from "./comparison";
import { getEnvironment } from "./environment";
import { createExclusion } from "./exclusion";
import { createFileTools, listingParts, type FileToolsOptions } from "./file-tools";
import { createFilePublisher, fileApproval } from "./file-publish";
import { createMultiPublisher } from "./multi-publish";
import { failure, probeGit, revalidateSavedGit, type GitProbeResult } from "./git-installation";
import type { NavProbeRun } from "../contracts/nav-probes";
import type { ProbeRun } from "./history-search";
import { createHistoryViews } from "./history-view";
import { createHunkPublisher, hunkApprovals, type HunkPublisherOptions } from "./hunk-publish";
import { createSessionLog, type DiagnosticCause } from "./log";
import { createOperationRegistry } from "./operations";
import { noteProxyEnvironment, releaseProxies } from "./proxy-output";
import { createReadScheduler, type ReadEnd, type RereadTarget } from "./read-scheduler";
import { createRefsReader, type RefsOutcome } from "./refs";
import { createRecovery } from "./recovery";
import { createRegistrations, dismissMarker, dismissWslMarker, type DismissalOutcome, type RegistrationOutcome, type Workspace } from "./registration";
import type { ReadInstallation } from "./snapshot";
import { createStashes } from "./stash";
import { readRebaseRange as readRebaseRangeFacts } from "./interactive-rebase";
import { sweepPlans } from "./rebase-state";
import { createSubmoduleReviewer } from "./submodule-review";
import { createSubmoduleUpdater, type SubmoduleUpdaterOptions } from "./submodule-update";
import { createWorkspaceReader, type ReadOutcome, type WorkspaceReaderOptions } from "./status";
import { createSyncer } from "./sync";
import { createSyncReviewer, readOut } from "./sync-review";
import { boundFailures, createBackgroundSchedule, helperOutside, pauseOf, remoteSkip, type AttemptEnd, type BackgroundResult, type BackgroundSettings, type NetworkFacts, type SkipReason } from "./background-fetch";
import { sharedListing } from "./history";
import { remoteUrlArgs } from "./sync-commands";
import { createTrackingReader } from "./tracking";
import { FrameBoundError, isFrameKind, type Frame, type FrameWriter, type Incoming } from "./transport";
import { createTrust, type ServiceEnvironment, type TrustOutcome } from "./trust";
import { watchWorkspace } from "./watch";
import { createWorkbench, type WorkbenchOptions } from "./workbench-review";
import type { Fact } from "./hunk-publish";
import * as commitOptions from "./commit-options";
import type { OptionsContext, TemplateOpener } from "./commit-options";
import { readIgnoreFile } from "./ignore";
import { createIgnorePreview } from "./ignore-preview";
import { sameIdentity } from "./identity";
import { checkSubmodule, submoduleOutcome, type SubmoduleRefusal } from "./submodule-open";
import { createSubmoduleReads, workPlan, workspaceIds } from "./submodule-change";
import "./file-delete";
import "./revert";
import "./history-revert";
import "./file-move";
import "./switch";
import "./branch-ops";
import { listRemotes as readRemotes } from "./remotes";
import { reviewPullRequest as reviewTarget } from "./pull-request";
import { releasePlans } from "./remotes-prune";
import "./merge-rebase";
import "./commit-actions";
import { readBisect as readBisectState } from "./bisect";
import "./resolve";
import "./submodule-manage";
import "./tag-ops";
import "./merged-branches";
import "./upstream";
import { readGitSettings as readSettings } from "./git-settings";
import { openWorktreeTarget, readWorktreeList } from "./worktrees";
import { approveWslGit, probeWslGit, routeRegistration, type WslGit } from "./wsl";

export type { Handshake } from "../contracts/channel";

/** The frames that wait for the startup revalidation. It stays out of `limits.ts`, because each name there is an OUTPUT_LIMIT reason (envelope.ts `LIMIT_NAMES`). */
export const STARTUP_FRAMES = 8;

type Fields = Record<string, unknown>;

// Contract §3 without the shell-only operations. The shell forwards `openRecentRepository` as `restoreWorkspace`.
type ServiceOperation = ServiceRequest["operation"];
type Handler<K extends ServiceOperation> = (request: Extract<ServiceRequest, { operation: K }>) => void;

export interface SessionOptions {
  writer: FrameWriter;
  runner: GitRunner & WslRunner & SyncRunner & FileToolsRunner & { receive(frame: Frame): boolean };
  // Called after a failed handshake reply, and when a deferred workspace release throws. The service then exits.
  fail(): void;
  // Contract §5 "Other Git process deadline" bounds the startup revalidation. Tests set a shorter value.
  startupDeadlineMs?: number;
  // The service environment. The trust listing reads the child `PATH` and `HOME` values from it (contract §7). Git applies `GIT_CONFIG_*` to the `git var` lines itself. Tests pass the owned environment.
  environment?: ServiceEnvironment;
  // Contract §5 "Ordinary read deadline". Tests set a shorter value.
  readDeadlineMs?: number;
  // `false` starts no watcher, so only the contract §8 stat tuple starts a full read. Tests use it.
  watchHints?: boolean;
  // Test seam only. Production never sets it.
  readRawIndex?: WorkspaceReaderOptions["readRawIndex"];
  // Test seam only. Production never sets it. The service awaits it after research R3 steps 5, 11, and 13 of a hunk publication.
  // A file publication uses the same numbers: 5 after the Git step, 11 after the final recheck, and 13 after publication.
  hunkCheckpoint?: HunkPublisherOptions["hunkCheckpoint"];
  // Test seam only. Production uses the monotonic `performance.now()` for the contract §5 approval lifetime.
  approvalClock?: () => number;
  // Test seam only. Production never sets it. The service awaits it before each folder check and clone check of an update row,
  // and before the program re-check of a nested active-set read.
  submoduleCheckpoint?: SubmoduleUpdaterOptions["submoduleCheckpoint"];
  // Test seam only. Production never sets it. The update observer then reads this many rows at once instead of SUBMODULE_WORK_PARALLEL.
  updateLanes?: SubmoduleUpdaterOptions["updateLanes"];
  // Test seam only. Production never sets it. Feature 005 T115: a WSL `readSubmoduleWork` page takes the per-target route, the reference of the script route.
  submoduleWorkPerTarget?: true;
  // Test seam only. Production never sets it. Feature 008 plan.md D13: the service awaits it before each working-file write of a revert run.
  revertCheckpoint?: WorkbenchOptions["revertCheckpoint"];
  // Test seam only. Production never sets it. Feature 015 plan.md D8: the service awaits it right before each stash removal step.
  stashCheckpoint?: WorkbenchOptions["stashCheckpoint"];
  // Test seam only. Production never sets it. Feature 020 T032: the template file open, so a test counts the opens.
  templateOpener?: TemplateOpener;
  // Test seam only. Production never sets it. Feature 025 plan.md D4: the service awaits it right before the fresh check of each submodule step.
  submoduleManageCheckpoint?: WorkbenchOptions["submoduleManageCheckpoint"];
  // Feature 002 contract Δ5 `HISTORY_VIEW_COMMITS`. Tests set a lower value.
  historyViewCommits?: number;
  // Feature 002 contract Δ3 "Matching probe": the probe commits that each run must list. Only tests set other sets.
  historyProbeRuns?: readonly ProbeRun[];
  // Feature 019 plan.md D6 and D7: the header and date probe runs. Only tests set other runs.
  historyHeaderRuns?: readonly NavProbeRun[];
  historyDateRuns?: readonly NavProbeRun[];
  // Feature 006 plan.md D5: `<launch directory>/dictionaries`. Without it, the dictionary operations get SERVICE_UNAVAILABLE.
  dictionaryFolder?: string;
  // Test seam only. Production parses src/contracts/dictionaries.json with the `Catalog` schema, and a failure stops the start.
  catalog?: Catalog;
  // Test seam only. Production uses the Bun `fetch`.
  fetch?: DictionaryFetch;
  // Test seam only. The timer of the dictionary deadlines.
  dictionaryTimer?: DictionaryTimer;
  // Feature 013 plan.md D6: `<launch directory>/revisions`. Without it, "Open this version" and Save as get SERVICE_UNAVAILABLE.
  revisionsFolder?: string;
  // Feature 023 plan.md D5: `<launch directory>/rebase-plans`. Without it, `interactive-rebase` gets SERVICE_UNAVAILABLE.
  rebasePlansFolder?: string;
  rebaseCheckpoint?: WorkbenchOptions["rebaseCheckpoint"];
  // Test seam only. Production uses REVISION_FILE_BYTES and SAVE_TOTAL_BYTES.
  fileToolLimits?: FileToolsOptions["limits"];
  // Test seam only. Production creates an empty log per session.
  commandLog?: CommandLog;
  // Feature 027. Without it, no background fetch runs, and `setBackgroundTarget` gives SERVICE_UNAVAILABLE.
  background?: BackgroundSeams;
}

// Feature 027 data-model §2, §4, and §5: the clock, the shell facts, and the receiver of each result.
export interface BackgroundSeams {
  now(): number;
  setTimer(run: () => void, ms: number): () => void;
  networkFacts(): Promise<NetworkFacts>;
  emit(result: BackgroundResult): void;
  // Plan.md D5 bound. Production uses BACKGROUND_YIELD_MS.
  yieldMs?: number;
}

// The outcome forms of the reads that `read-scheduler.ts` runs. `cause` goes only into the session log entry (contract §8).
type ReadResult =
  | { result: "succeeded" | "limited" | "failed"; code?: ErrorCode; value?: unknown; cause?: DiagnosticCause }
  | { result: "canceled" }
  | { result: "deadline" };

const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// Feature 004 contract Δ3 `revealPath`: the native path of entry path bytes below the worktree root. A WSL root is its UNC form. Null: the bytes are no valid UTF-8.
// Feature 013 contract Δ7: a component that fails the route check of `listingParts` gives the UNKNOWN_TARGET value `path`. Reveal has no WORKBENCH_UNAVAILABLE result.
function revealTarget(w: Workspace, bytes: Uint8Array): string | { reason: "path" } | null {
  let text: string;
  try {
    text = strictUtf8.decode(bytes);
  } catch {
    return null;
  }
  // git-status(1): a folder record ends with `/`.
  const checked = listingParts(w, text.endsWith("/") ? text.slice(0, -1) : text);
  return "refused" in checked ? { reason: "path" } : NATIVE.path.join(w.worktreeRoot, ...checked.parts);
}

export function createSession({ writer, runner, fail, startupDeadlineMs = GIT_PROCESS_DEADLINE_MS, environment = process.env, readDeadlineMs, watchHints = true, readRawIndex, hunkCheckpoint, approvalClock, submoduleCheckpoint, updateLanes, submoduleWorkPerTarget, revertCheckpoint, stashCheckpoint, templateOpener, submoduleManageCheckpoint, historyViewCommits = HISTORY_VIEW_COMMITS, historyProbeRuns, historyHeaderRuns, historyDateRuns, dictionaryFolder, catalog, fetch, dictionaryTimer, revisionsFolder, fileToolLimits, commandLog = createCommandLog(), rebasePlansFolder, rebaseCheckpoint, background }: SessionOptions) {
  // A Windows Git gets the environment of this service. A WSL Git reads the distro environment, which the service does not know (027 contract gap G3).
  noteProxyEnvironment(environment);
  let sessionId: string | null = null;
  let handshake: Handshake | null = null;
  const seenRequests = new Set<string>();
  const log = createSessionLog();
  // Feature 018 plan.md D2: each Git process of this session gives one command record. The lookups read the registrations and the WSL Gits once they exist.
  let registered: (repositoryId: string) => Workspace | undefined = () => undefined;
  let wslDistroOf: (gitInstallationId: string) => string | undefined = () => undefined;
  runner = recordCalls(
    runner,
    commandLog,
    commandSource(
      (repositoryId) => registered(repositoryId),
      (gitInstallationId) => wslDistroOf(gitInstallationId),
    ),
  );
  // Null until the startup revalidation or a `chooseGit` gives a result.
  let git: GitProbeResult | null = null;
  // Contract §6 "Startup contexts": public requests wait for the revalidation of `savedGit`. `STARTUP_FRAMES` caps the queue, because it holds whole frames.
  let startup: (() => void)[] | null = null;

  // Contract §2: the envelope fields that the response of a validated request repeats, by `requestId`.
  const echoes = new Map<string, { operation: string; repositoryGeneration?: number; selectionId?: string }>();
  // Feature 027: the responses and the progress of the service's own background requests never reach the renderer.
  // `preflight`: the request reached phase `preflight`, so it entered the exclusion.
  const internal = new Map<string, { done(response: Response): void; preflight?(): void }>();
  // Returns the response that the writer sent.
  const respond = (response: Response): Response => {
    const own = response.requestId === null ? undefined : internal.get(response.requestId);
    if (own !== undefined) {
      internal.delete(response.requestId!);
      own.done(response);
      return response;
    }
    if (response.state === "rejected" && !codeFitsState("rejected", response.code)) throw new Error("rejected response needs an error code");
    const echo = response.requestId === null ? undefined : echoes.get(response.requestId);
    const send = (sent: Response) => {
      // Contract §2: a `readWorkspace` response with a result carries the generation of that result.
      const generation = echo?.operation === "readWorkspace" && isObject(sent.result) && typeof sent.result.generation === "number" ? sent.result.generation : echo?.repositoryGeneration;
      writer.write({
        kind: "public",
        response: { ...sent, ...(generation === undefined ? {} : { repositoryGeneration: generation }), ...(echo?.selectionId === undefined ? {} : { selectionId: echo.selectionId }) },
      });
      return sent;
    };
    try {
      return send(response);
    } catch (error) {
      if (!(error instanceof FrameBoundError)) throw error;
      // Contract §2: a response that cannot be encoded within the frame bound becomes a terminal `failed` response with OUTPUT_LIMIT.
      return send({ requestId: response.requestId, ...(response.operationId === undefined ? {} : { operationId: response.operationId }), state: "failed", code: "OUTPUT_LIMIT" });
    } finally {
      if (echo !== undefined) echoes.delete(response.requestId!);
    }
  };
  const reject = (requestId: string | null, code: ErrorCode) => void respond({ requestId, state: "rejected", code });
  const requestIdOf = (envelope: unknown) => (isObject(envelope) && isIdentifier(envelope.requestId) ? envelope.requestId : null);
  // Contract §1: the shell forwards a body that its own JSON parse accepts. So a plain parse finds the `requestId` of a refused body.
  const plainRequestId = (body: Uint8Array) => {
    try {
      return requestIdOf((JSON.parse(new TextDecoder().decode(body)) as Fields | null)?.request);
    } catch {
      return null;
    }
  };
  // Contract §2: the service records each valid requestId, also of a rejected request. A repeated one gives INVALID_REQUEST.
  // Contract §5 "Recorded request IDs": a Set iterates in insertion order, so the first value is the oldest.
  const claim = (requestId: string | null) => {
    if (requestId === null) return true;
    if (seenRequests.has(requestId)) return false;
    seenRequests.add(requestId);
    if (seenRequests.size > RECORDED_REQUEST_IDS) seenRequests.delete(seenRequests.values().next().value as string);
    return true;
  };
  // Contract §2: the registry sends no progress after the terminal response, so a deleted internal request ID gets no later progress.
  const registry = createOperationRegistry(
    respond,
    (progress) => {
      const own = internal.get(progress.requestId);
      if (own === undefined) return void writer.write({ kind: "public", progress });
      if (progress.phase === "preflight") own.preflight?.();
    },
    log,
    runner,
  );
  // Feature 006 plan.md D2: the dictionary operations take no read slot and wait for no Git operation.
  const dictionaries =
    dictionaryFolder === undefined
      ? null
      : createDictionaries({ folder: dictionaryFolder, catalog: catalog ?? Catalog.parse(catalogFile), registry, reject: (requestId, code) => reject(requestId, code), fetch, timer: dictionaryTimer, readDeadlineMs });
  const scheduler = createReadScheduler({ closeJob: (operationId) => runner.closeJob(operationId), cancel: (operationId) => void registry.cancel(operationId), readDeadlineMs });
  const trust = createTrust({
    runner,
    environment,
    configFiles: (gitInstallationId) => (git?.ok && git.installation.gitInstallationId === gitInstallationId ? git.installation.configFiles : undefined),
  });
  const reader = createWorkspaceReader({
    runner,
    trust,
    readRawIndex,
    unknown: (w) => recovery.unknown(w),
    reconciling: (w) => exclusion.running(w.commonIdentity).some((operationId) => registry.get(operationId)?.state === "reconciling"),
    ...(rebasePlansFolder === undefined ? {} : { rebasePlans: rebasePlansFolder }),
  });
  const refs = createRefsReader({ runner, trust, listingTuple: reader.listingTuple });
  const tracking = createTrackingReader({ runner, trust, listingTuple: reader.listingTuple });
  const branches = createBranchesReader({ runner, trust, reader, listingTuple: reader.listingTuple });
  // Feature 005 contract Δ8: a view release drops the retained commit listing of that view.
  const commitChanges = createCommitChanges({ runner, trust });
  const blames = createBlameReader({ runner, trust });
  // Feature 014 contract Δ8: a view release drops the retained tree of that view.
  const trees = createCommitTrees({ runner, trust });
  const fileSearch = createFileSearch({ runner, trust });
  const views = createHistoryViews({
    runner,
    trust,
    listingTuple: reader.listingTuple,
    markUnavailable: reader.markUnavailable,
    registry,
    viewCommits: historyViewCommits,
    ...(historyProbeRuns === undefined ? {} : { probeRuns: historyProbeRuns }),
    ...(historyHeaderRuns === undefined ? {} : { headerRuns: historyHeaderRuns }),
    ...(historyDateRuns === undefined ? {} : { dateRuns: historyDateRuns }),
    reject: (requestId, code) => reject(requestId, code),
    onRelease: (viewId) => {
      commitChanges.dropView(viewId);
      trees.dropView(viewId);
    },
  });
  const approvals = createApprovals(approvalClock);
  // Contract §5: comparison eviction invalidates its approvals. 008 contract Δ5: a comparison with a consumed approval is never kept.
  const comparisons = createComparisonReader({ runner, trust, onDrop: (comparisonId) => approvals.forget(comparisonId), spent: (comparisonId) => approvals.spent(comparisonId) });
  const reviews = createCommitReviewer({ runner, trust, approvals, now: approvalClock });
  const submoduleReviews = createSubmoduleReviewer({ runner, trust, approvals, environment, listingTuple: reader.listingTuple, ...(approvalClock === undefined ? {} : { now: approvalClock }) });
  // The registry sends `ended` or `closeJob` at the terminal response (operations.ts), so the exclusion sends neither.
  // A release of a workspace with an unfinished mutation gives BUSY or waits for the freed slot, so the workspace of a settled mutation is still registered.
  const exclusion = createExclusion(
    { started: (frame) => runner.started(frame), ended: () => {}, closeJob: () => {} },
    { blocked: (w) => recovery.blocked(w), settled: (entry, markerId) => recovery.settled(entry, markerId, registrations.get(entry.workspace.repositoryId)?.worktreeIdentity) },
    (repositoryId) => {
      registrations.settle(repositoryId);
      schedule?.slotFreed();
    },
    background?.yieldMs,
  );
  const publisher = createHunkPublisher({ runner, trust, reader, comparisons, approvals, registry, exclusion, respond, ...(hunkCheckpoint === undefined ? {} : { hunkCheckpoint }) });
  // Contract §5 and §8: both publishers keep their retained digests and approval owners in one store, because recovery (T114) reads it.
  const files = createFilePublisher({ runner, trust, reader, comparisons, approvals, registry, exclusion, respond, retained: publisher.retained, owners: publisher.owners, ...(hunkCheckpoint === undefined ? {} : { hunkCheckpoint }) });
  const fileSets = createMultiPublisher({ runner, trust, reader, comparisons, approvals, registry, exclusion, respond, retained: publisher.retained, owners: publisher.owners, ...(hunkCheckpoint === undefined ? {} : { hunkCheckpoint }) });
  const committer = createCommitter({ runner, trust, reader, reviews, approvals, registry, exclusion, respond });
  const updater = createSubmoduleUpdater({ runner, trust, reader, reviews: submoduleReviews, approvals, registry, exclusion, respond, ...(submoduleCheckpoint === undefined ? {} : { submoduleCheckpoint }), ...(updateLanes === undefined ? {} : { updateLanes }) });
  const plansOf = rebasePlansFolder === undefined ? {} : { rebasePlans: rebasePlansFolder };
  const syncReviews = createSyncReviewer({ runner, trust, reader, approvals, listingTuple: reader.listingTuple, ...plansOf });
  const syncs = createSyncer({ runner, trust, reader, approvals, registry, exclusion, respond, ...plansOf, fetchEnded: (repositoryId) => schedule?.fetchEnded(repositoryId) });
  // Feature 015 plan.md D5: the served stash lists and the three stash view IDs of each workspace.
  const stashes = createStashes({ listingTuple: reader.listingTuple });
  // Feature 015 plan.md O-7: a 012 History action refuses a stash listing with UNKNOWN_TARGET.
  const historyListings = {
    ...commitChanges,
    listing: (changesId: string) => {
      const listing = commitChanges.listing(changesId);
      return listing === undefined || stashes.isView(listing.viewId) ? undefined : listing;
    },
  };
  const workbench = createWorkbench({ runner, trust, reader, comparisons, commits: historyListings, registry, exclusion, respond, listingTuple: reader.listingTuple, ...(approvalClock === undefined ? {} : { now: approvalClock }), ...(revertCheckpoint === undefined ? {} : { revertCheckpoint }), ...(stashCheckpoint === undefined ? {} : { stashCheckpoint }), submodules: submoduleReviews, ...(submoduleManageCheckpoint === undefined ? {} : { submoduleManageCheckpoint }), ...(rebasePlansFolder === undefined ? {} : { rebasePlans: rebasePlansFolder }), ...(rebaseCheckpoint === undefined ? {} : { rebaseCheckpoint }) });
  if (rebasePlansFolder !== undefined) void sweepPlans(rebasePlansFolder);
  // Feature 005 data-model §7: one preview base per workspace and target, dropped at the workspace release.
  const previews = createIgnorePreview({ runner, trust });
  // Feature 013 contract Δ2: `openDifftool`, `openFile`, and `saveFiles` take no read slot and no workbench lock.
  const fileTools = createFileTools({ runner, trust, reader, commits: commitChanges, registry, sessionId: () => sessionId, ...(revisionsFolder === undefined ? {} : { revisionsFolder }), ...(fileToolLimits === undefined ? {} : { limits: fileToolLimits }) });
  const submoduleReads = createSubmoduleReads({ runner, trust, environment, readDeadlineMs: readDeadlineMs ?? READ_DEADLINE_MS, ...(submoduleWorkPerTarget === undefined ? {} : { wslPerTarget: submoduleWorkPerTarget }) });
  const recovery = createRecovery({ runner, registry, trust, reader, publications: publisher.retained, commits: committer.retained, updates: updater.retained });
  // Plan.md "Freshness and reconciliation": the worktree, the worktree administration directory, and the common directory.
  const watchers = new Map<string, () => void>();
  const registrations = createRegistrations({
    runner,
    unfinishedMutation: (repositoryId) => exclusion.holds(repositoryId),
    yieldBackground: (repositoryIds) => exclusion.yieldBackground((s) => repositoryIds.includes(s.repositoryId)),
    fail,
    onRegister: (w) => {
      recovery.register(w);
      // Contract §11 "Change polling": a WSL workspace gets no watcher.
      if (watchHints && w.wsl === undefined) watchers.set(w.repositoryId, watchWorkspace([w.worktreeRoot, w.gitDirectory, w.commonDirectory], (lost, paths) => reader.hint(w.repositoryId, lost, paths)));
    },
    onRelease: (workspace, replaced) => {
      watchers.get(workspace.repositoryId)?.();
      watchers.delete(workspace.repositoryId);
      scheduler.release(workspace.repositoryId);
      views.releaseRepository(workspace.repositoryId);
      commitChanges.release(workspace.repositoryId);
      trees.release(workspace.repositoryId);
      blames.release(workspace.repositoryId);
      reader.release(workspace.repositoryId);
      comparisons.release(workspace.repositoryId);
      reviews.release(workspace.repositoryId);
      submoduleReviews.release(workspace.repositoryId);
      submoduleReads.release(workspace.repositoryId);
      syncs.release(workspace.repositoryId);
      approvals.release(workspace.repositoryId);
      workbench.release(workspace.repositoryId);
      previews.release(workspace.repositoryId);
      stashes.release(workspace.repositoryId);
      releasePlans(workspace.repositoryId);
      for (const owners of [committer.owners, syncs.owners, updater.owners, publisher.owners]) for (const [operationId, id] of owners) if (id === workspace.repositoryId) owners.delete(operationId);
      trust.release(workspace, replaced);
      releaseProxies(workspace.repositoryId);
      recovery.release(workspace);
    },
  });
  registered = (repositoryId) => registrations.get(repositoryId);

  const operationTarget = (request: { requestId: string; payload: { operationId: string } }, answer: (view: object) => void) => {
    const view = registry.get(request.payload.operationId);
    if (!view) return reject(request.requestId, "UNKNOWN_TARGET");
    answer(view);
  };

  const chooseGit: Handler<"chooseGit"> = (request) => {
    const { operationId, signal } = registry.start("chooseGit", request.requestId);
    registry.apply(operationId, { type: "valid-read" });
    const target = request.payload;
    const finish = (result: Awaited<ReturnType<typeof probeGit>> | { ok: false; gitCode: ErrorCode }) => {
      if (registry.get(operationId)?.state === "cancel-requested" || (!result.ok && "canceled" in result)) {
        // The shell bound this ID, and no service state owns it after a cancel.
        if (result.ok) runner.release({ gitInstallationId: result.installation.gitInstallationId });
        if (registry.get(operationId)?.state === "running") registry.apply(operationId, { type: "cancel" });
        return registry.apply(operationId, { type: "processes-stopped" });
      }
      if (!result.ok) {
        const { gitCode, ok: _ok, ...versions } = result;
        return registry.apply(operationId, { type: "read-complete", result: "failed", code: gitCode }, versions);
      }
      // Contract §3 `chooseGit`: a new `gitInstallationId` releases the previous one and every workspace bound to it.
      // A cancel that arrives before the release keeps the current selection (`stopped`).
      const previous = git?.ok && git.installation.gitInstallationId !== result.installation.gitInstallationId ? git.installation.gitInstallationId : null;
      const released = previous === null ? Promise.resolve("released" as const) : registrations.releaseInstallation(previous, () => registry.get(operationId)?.state !== "cancel-requested");
      released.then(
        (outcome) => {
          if (outcome === "stopped") return finish(result);
          if (outcome === "busy") {
            // The shell bound the new ID, and no service state owns it.
            runner.release({ gitInstallationId: result.installation.gitInstallationId });
            return finish(failure("BUSY"));
          }
          git = result;
          const { gitInstallationId, selectedPath, executablePath, version, executableIdentity } = result.installation;
          // The shell persists this digest with the paths and the version that Use this Git approved (data-model §1).
          registry.apply(operationId, { type: "read-complete", result: "succeeded" }, { gitInstallationId, selectedPath, executablePath, version, digest: executableIdentity.digest });
        },
        () => finish({ ok: false, gitCode: "GIT_FAILED" }),
      );
    };
    probeGit(runner, target, { operationId, signal, confirm: true }).then(finish, () => finish({ ok: false, gitCode: "GIT_FAILED" }));
  };

  // Contract §11 "Git per distro": the approved WSL Git of each distro GUID in this session.
  const wslGits = new Map<string, WslGit>();
  wslDistroOf = (gitInstallationId) => [...wslGits.values()].find((g) => g.gitInstallationId === gitInstallationId)?.distro;
  const gitCode = (): ErrorCode => (git && !git.ok ? git.gitCode : "GIT_UNAVAILABLE");

  // Contract §11 "Route". The service holds only the bootstrap ID, so the shell names the context path. A WSL path needs no Windows Git.
  // The reply path, and for a WSL path the approved WSL Git of the distro. The caller handles a runner refusal.
  async function routeGit(target: RouteTarget & { cloneDestination?: boolean }): Promise<{ ok: true; path: string; wsl?: { git: WslGit; linuxPath: string; identityPath: string } } | Exclude<RegistrationOutcome, { ok: true }>> {
    const { operationId, bootstrapId, signal } = target;
    const reply = await runner.wslDistros({ operationId, bootstrapId });
    const route = routeRegistration(reply);
    if ("ok" in route) return route;
    if (route.kind === "windows") return { ok: true, path: reply.path };
    const probed = await probeWslGit(runner, route, { ...target, starting: () => registry.progress(operationId, "wsl-starting", {}, route.distro) });
    if (!probed.ok) return "canceled" in probed ? { ok: false, code: "CANCELED" } : probed;
    const approved = await approveWslGit(runner, target, probed.git, wslGits.get(route.guid), route.saved);
    if (!approved.ok) return "canceled" in approved ? { ok: false, code: "CANCELED" } : approved;
    if (!approved.reused) {
      // A new Git of the distro releases every workspace of the previous one, as `chooseGit` does (contract §6 "Registration reuse and release").
      const previous = wslGits.get(route.guid);
      const released = previous === undefined ? "released" : await registrations.releaseInstallation(previous.gitInstallationId, () => !signal.aborted);
      if (released !== "released") {
        runner.release({ gitInstallationId: approved.git.gitInstallationId });
        return { ok: false, code: released === "busy" ? "BUSY" : "CANCELED" };
      }
      wslGits.set(route.guid, approved.git);
    }
    if (approved.changed) return { ok: false, code: "GIT_CHANGED" };
    return { ok: true, path: reply.path, wsl: { git: approved.git, linuxPath: route.linuxPath, identityPath: route.identityPath } };
  }

  const refusedRoute = (error: unknown, signal: AbortSignal): { ok: false; code: ErrorCode } => {
    if (error instanceof RunnerRefusal) return { ok: false, code: error.code };
    if (signal.aborted) return { ok: false, code: "CANCELED" };
    throw error;
  };

  // `destination`: feature 003 contract Δ3 `clone` step 5.
  async function registerRouted(target: RouteTarget & { destination?: string }, windows: () => Promise<RegistrationOutcome>): Promise<RegistrationOutcome> {
    try {
      const routed = await routeGit(target);
      if (!routed.ok) return routed;
      return routed.wsl === undefined ? await windows() : await registrations.registerWsl(target, routed.wsl.git);
    } catch (error) {
      return refusedRoute(error, target.signal);
    }
  }

  const registrationEnd = (operationId: string) => (outcome: RegistrationOutcome | SubmoduleRefusal) => {
    if (registry.get(operationId)?.state === "cancel-requested") return registry.apply(operationId, { type: "processes-stopped" });
    // Cancel in the WSL Git confirmation: the registration ends `canceled` (contract §11 "Git per distro").
    if (!outcome.ok && outcome.code === "CANCELED") {
      registry.apply(operationId, { type: "cancel" });
      return registry.apply(operationId, { type: "processes-stopped" });
    }
    if (outcome.ok) return registry.apply(operationId, { type: "read-complete", result: "succeeded" }, outcome.result);
    registry.apply(operationId, { type: "read-complete", result: "failed", code: outcome.code }, outcome.result);
  };

  const register = (request: Extract<ServiceRequest, { operation: "chooseRepository" | "restoreWorkspace" }>) => {
    // Contract §11 "Route": only a Windows service routes WSL paths.
    if (!isWindows && !git?.ok) return reject(request.requestId, gitCode());
    const { operationId, signal } = registry.start(request.operation, request.requestId);
    registry.apply(operationId, { type: "valid-read" });
    const finish = registrationEnd(operationId);
    const target = { operationId, bootstrapId: request.payload.bootstrapId, signal };
    (isWindows ? registerRouted(target, windowsRegistration(target)) : windowsRegistration(target)()).then(finish, () => finish({ ok: false, code: "GIT_FAILED" }));
  };
  const windowsRegistration = (target: RouteTarget & { destination?: string }) => (): Promise<RegistrationOutcome> =>
    git?.ok ? registrations.register({ ...target, installation: git.installation }) : Promise.resolve({ ok: false, code: gitCode() });

  // Feature 003 contract Δ3 `clone`. Step 1 and step 5 take the route of `chooseRepository` with the same `bootstrapId`.
  const cloner = createCloner({
    runner,
    registry,
    route: (target) => routeGit({ ...target, cloneDestination: true }).catch((error: unknown) => refusedRoute(error, target.signal)),
    windowsGit: () => (git?.ok ? git.installation : gitCode()),
    register: (target) => registerRouted(target, windowsRegistration(target)),
  });

  // The Git of a read: the WSL Git of a WSL workspace, otherwise the selected Windows Git.
  // T212 decision W8: a WSL trust record names the UNC form of the WSL Git path.
  const installationOf = (w: Workspace): ReadInstallation | null => {
    if (w.wsl) return { gitInstallationId: w.wsl.gitInstallationId, selectedPath: wslIdentityPath(w.wsl.distro, w.wsl.path), executablePath: w.wsl.path, wsl: { identity: w.wsl.identity, version: w.wsl.version } };
    return git?.ok ? git.installation : null;
  };

  // `approveTrust` and `revokeTrust` take no read slot. Contract §6: a release cancels neither, and `approveTrust` waits for the native confirmation.
  // `accept` runs the acceptance check of contract §9 before any Git process. A refusal ends `rejected`.
  const trustOperation = <R>(
    request: Extract<ServiceRequest, { operation: "readTrust" | "approveTrust" | "revokeTrust" }>,
    accept: () => ErrorCode | null,
    run: (target: { operationId: string; signal: AbortSignal; installation: ReadInstallation }) => Promise<TrustOutcome<R>>,
  ) => {
    const installation = installationOf(workspaceOf(request.repositoryId));
    if (installation === null) return reject(request.requestId, gitCode());
    const { operationId, signal } = registry.start(request.operation, request.requestId);
    const refused = accept();
    if (refused !== null) return void registry.apply(operationId, { type: "invalid-approval", code: refused });
    registry.apply(operationId, { type: "valid-read" });
    const finish = (outcome: TrustOutcome<R>) => {
      const state = registry.get(operationId)?.state;
      if (state === "cancel-requested") return registry.apply(operationId, outcome.result === "deadline" ? { type: "read-deadline" } : { type: "processes-stopped" });
      if (outcome.result === "deadline") return registry.apply(operationId, { type: "read-deadline" });
      if (outcome.result === "canceled") {
        registry.apply(operationId, { type: "cancel" });
        return registry.apply(operationId, { type: "processes-stopped" });
      }
      if (outcome.result === "failed") return registry.apply(operationId, { type: "read-complete", result: "failed", code: outcome.code }, outcome.value);
      registry.apply(operationId, { type: "read-complete", result: outcome.result, ...(outcome.result === "limited" ? { code: outcome.code } : {}) }, outcome.value);
    };
    run({ operationId, signal, installation }).then(finish, () => finish({ result: "failed", code: "GIT_FAILED" }));
  };
  const workspaceOf = (repositoryId: string) => registrations.get(repositoryId)!;

  // Data-model §7 read rows. A failed outcome takes the REPOSITORY_UNAVAILABLE result of its re-read.
  const endRead = (operationId: string, end: ReadEnd<ReadResult, ReadResult | null>) => {
    if (end.kind === "canceled") return void registry.apply(operationId, { type: "processes-stopped" });
    if (end.kind === "deadline") return void registry.apply(operationId, { type: "read-deadline" });
    if (end.kind === "failed") return void registry.apply(operationId, { type: "read-complete", result: "failed", code: "GIT_FAILED" });
    const outcome = end.outcome.result === "failed" && end.reread !== null ? end.reread : end.outcome;
    if (outcome.result === "deadline") return void registry.apply(operationId, { type: "read-deadline" });
    if (outcome.result === "canceled") {
      registry.apply(operationId, { type: "cancel" });
      return void registry.apply(operationId, { type: "processes-stopped" });
    }
    registry.apply(operationId, { type: "read-complete", result: outcome.result, ...(outcome.code === undefined ? {} : { code: outcome.code }) }, outcome.value, outcome.cause);
  };

  // Contract §5 "Concurrent reads" and "Pending reads". A read that can neither start nor wait gets BUSY before admission. Contract §5 names no code for it.
  // `failed` is the outcome of a `run` that throws.
  const scheduleRead = (
    request: {
      requestId: string;
      operation:
        | "readWorkspace"
        | "openHistory"
        | "readRefs"
        | "readTrust"
        | "readComparison"
        | "reviewCommit"
        | "reviewSubmodules"
        | "readTracking"
        | "reviewSync"
        | "reviewWorkbench"
        | "readBranches"
        | "readWorktrees"
        | "readStashes"
        | "readCommitIdentity"
        | "readEarlierMessages"
        | "readCommitTemplate"
        | "readFixupTarget"
        | "readBisect"
        | "readRebaseRange"
        | "listRemotes"
        | "readGitSettings"
        | "readCommitChanges"
        | "readCompareChanges"
        | "readCommitFile"
        | "readBlame"
        | "readIgnoreFile"
        | "previewIgnore"
        | "readSubmoduleChange"
        | "readSubmoduleWork"
        | "readTree"
        | "readTreeFile"
        | "resolveRevision"
        | "searchFiles"
        | "readWorkingFile"
        | "reviewPullRequest";
      repositoryId: string;
      background?: true;
    },
    run: (target: { operationId: string; signal: AbortSignal }) => Promise<ReadResult>,
    reread: (target: RereadTarget) => Promise<ReadResult | null>,
    failed: ReadResult,
    selection?: string,
  ) => {
    if (!scheduler.accepts(request.repositoryId, request.background)) return reject(request.requestId, "BUSY");
    const { operationId, signal } = registry.start(request.operation, request.requestId);
    registry.apply(operationId, { type: "valid-read" });
    scheduler.schedule<ReadResult, ReadResult | null>({
      operationId,
      repositoryId: request.repositoryId,
      signal,
      ...(selection === undefined ? {} : { selection }),
      background: request.background ?? false,
      // Feature 005 contract Δ3 `readBlame`: each step has its own deadline, and the blame step takes HISTORY_PROCESS_DEADLINE_MS.
      // Contract Δ3 `previewIgnore`: 30 s per process, and no deadline for the whole preview.
      ...(request.operation === "reviewSubmodules" || request.operation === "readBlame" || request.operation === "previewIgnore" || request.operation === "readSubmoduleWork" ? { deadline: false as const } : {}),
      run: (work) => run({ operationId, signal: work }).catch(() => failed),
      failed: (outcome) => outcome.result === "failed" || outcome.result === "deadline",
      reread: (target) => reread(target).catch(() => null),
      end: (end) => endRead(operationId, end),
    });
  };

  // Contract §3 `readWorkspace`.
  const readWorkspace: Handler<"readWorkspace"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    // Contract §8 "Token invalidation": a refresh invalidates every dependent token before its result arrives.
    if (request.payload.refresh) {
      approvals.invalidate((a) => a.repositoryId === request.repositoryId);
      workbench.invalidate(request.repositoryId);
    }
    scheduleRead(
      request,
      async (t) => {
        const outcome = await reader.readWorkspace({
          ...t,
          installation,
          workspace,
          refresh: request.payload.refresh,
          check: request.payload.check,
          ...(request.repositoryGeneration === undefined ? {} : { requestGeneration: request.repositoryGeneration }),
        });
        // Contract §8: only a refresh performs recovery reconciliation, inside the read slot and its deadline.
        return request.payload.refresh ? recovery.refresh({ ...t, workspace, installation }, outcome) : outcome;
      },
      (t) => reader.recheck({ ...t, workspace }),
      { result: "failed", code: "GIT_FAILED", value: { completeness: { state: "failed", code: "GIT_FAILED" }, recoveryState: reader.recoveryState(workspace) } } satisfies ReadOutcome,
    );
  };

  // Feature 002 contract Δ2 and Δ3 `openHistory`: one read slot. Contract §2 and §9: a `repositoryGeneration` other than the current workspace generation gives REPOSITORY_CHANGED at acceptance, and no Git process starts.
  const openHistory: Handler<"openHistory"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    if (request.repositoryGeneration !== workspace.generation) {
      const { operationId } = registry.start("openHistory", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
    }
    scheduleRead(
      request,
      (t) => views.open({ ...t, installation, workspace, generation: request.repositoryGeneration }, request.payload),
      async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE", value: {} }),
      { result: "failed", code: "GIT_FAILED", value: {} },
    );
  };

  // Feature 019 contract Δ3 `resolveRevision`: one read slot. The text checks run before any Git process (spec FR-003, FR-012).
  const resolveRevision: Handler<"resolveRevision"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    const reason = revisionTextRefusal(request.payload.text, HISTORY_REVISION_TEXT_BYTES);
    if (reason !== null) {
      const { operationId } = registry.start("resolveRevision", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: "INVALID_REVISION_TEXT" }, { reason });
    }
    scheduleRead(
      request,
      (t) => views.resolveRevision({ ...t, installation, workspace, generation: workspace.generation }, request.payload.text),
      async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE", value: {} }),
      { result: "failed", code: "GIT_FAILED", value: {} },
    );
  };

  // Contract §3 `readRefs`. The generation decides at acceptance as for `openHistory`. Contract §5 "Pending reads": a new `readRefs` cancels each unfinished one of its workspace.
  const readRefs: Handler<"readRefs"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    if (request.repositoryGeneration !== workspace.generation) {
      const { operationId } = registry.start("readRefs", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
    }
    scheduleRead(
      request,
      (t) => refs.readRefs({ ...t, installation, workspace, generation: request.repositoryGeneration }),
      async (t) =>
        (await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE", value: { completeness: { state: "failed", code: "REPOSITORY_UNAVAILABLE" } } },
      { result: "failed", code: "GIT_FAILED", value: { completeness: { state: "failed", code: "GIT_FAILED" } } } satisfies RefsOutcome,
      "readRefs",
    );
  };

  // Feature 003 contract Δ3 `readTracking`: one read slot, and the generation decides at acceptance as for `readRefs`.
  const readTracking: Handler<"readTracking"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    if (request.repositoryGeneration !== workspace.generation) {
      const { operationId } = registry.start("readTracking", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
    }
    scheduleRead(
      request,
      (t) => tracking.readTracking({ ...t, installation, workspace, generation: request.repositoryGeneration }),
      async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE", value: { completeness: { state: "failed", code: "REPOSITORY_UNAVAILABLE" } } }),
      { result: "failed", code: "GIT_FAILED", value: { completeness: { state: "failed", code: "GIT_FAILED" } } },
    );
  };

  // Feature 004 contract Δ3 `readBranches`: one read slot, and the generation decides at acceptance as for `readRefs`.
  const readBranches: Handler<"readBranches"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    if (request.repositoryGeneration !== workspace.generation) {
      const { operationId } = registry.start("readBranches", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
    }
    scheduleRead(
      request,
      (t) => branches.readBranches({ ...t, installation, workspace, generation: request.repositoryGeneration }),
      async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE", value: { completeness: { state: "failed", code: "REPOSITORY_UNAVAILABLE" } } }),
      { result: "failed", code: "GIT_FAILED", value: { completeness: { state: "failed", code: "GIT_FAILED" } } },
    );
  };

  // The read outcome of a service fact. `value` maps the fact to the response result.
  const factResult = <T>(fact: Fact<T>, value: (v: T) => unknown): ReadResult =>
    "value" in fact ? { result: "succeeded", value: value(fact.value) } : "stop" in fact ? { result: fact.stop } : { result: "failed", code: fact.code, ...(fact.reason === undefined ? {} : { value: { reason: fact.reason } }) };
  // The end of a read that takes no read slot. A Cancel that the registry holds ends it as the scheduler does.
  const settleRead = (operationId: string, outcome: ReadResult) =>
    endRead(operationId, registry.get(operationId)?.state === "cancel-requested" ? (outcome.result === "deadline" ? { kind: "deadline" } : { kind: "canceled" }) : { kind: "outcome", outcome, reread: null });

  // Feature 004 contract Δ3 `readWorktrees`: one read slot, and the generation decides at acceptance as for `readRefs`. `worktree list` loads no index and runs no program.
  const readWorktrees: Handler<"readWorktrees"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    if (request.repositoryGeneration !== workspace.generation) {
      const { operationId } = registry.start("readWorktrees", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
    }
    scheduleRead(
      request,
      async (t) => factResult(await readWorktreeList({ runner, trust, reader, ...t, workspace, installation }), (v) => ({ entries: v.entries })),
      async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE" }),
      { result: "failed", code: "GIT_FAILED" },
    );
  };

  // Feature 024 contract Δ2 `readBisect`: one read slot, and the generation decides at acceptance as for `readRefs`. No step runs a repository program.
  const readBisect: Handler<"readBisect"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    if (request.repositoryGeneration !== workspace.generation) {
      const { operationId } = registry.start("readBisect", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
    }
    scheduleRead(
      request,
      async (t) => {
        const read = await readBisectState({ runner, trust, reader, ...t, workspace, installation });
        return "limit" in read ? { result: "limited", code: "OUTPUT_LIMIT", value: { reason: read.limit } } : factResult(read, (v) => v);
      },
      async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE" }),
      { result: "failed", code: "GIT_FAILED" },
    );
  };

  // Feature 015 contract Δ3 `readStashes`: one read slot, and the generation decides at acceptance as for `readRefs`. A newer read cancels a pending one.
  const readStashes: Handler<"readStashes"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    if (request.repositoryGeneration !== workspace.generation) {
      const { operationId } = registry.start("readStashes", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
    }
    scheduleRead(
      request,
      async (t) => factResult(await stashes.readStashes({ runner, trust, reader, ...t, workspace, installation, generation: request.repositoryGeneration }), (v) => v),
      async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE" }),
      { result: "failed", code: "GIT_FAILED" },
      "readStashes",
    );
  };

  // Feature 020 contract Δ4 to Δ7: one read slot each, and the generation decides at acceptance as for `readStashes`.
  type OptionsRequest = Extract<ServiceRequest, { operation: "readCommitIdentity" | "readEarlierMessages" | "readCommitTemplate" | "readFixupTarget" }>;
  const commitOptionRead =
    <R extends OptionsRequest>(read: (ctx: OptionsContext, request: R) => Promise<Fact<unknown>>) =>
    (request: R): void => {
      const workspace = workspaceOf(request.repositoryId);
      const installation = installationOf(workspace);
      if (installation === null) return reject(request.requestId, gitCode());
      if (request.repositoryGeneration !== workspace.generation) {
        const { operationId } = registry.start(request.operation, request.requestId);
        return void registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
      }
      scheduleRead(
        request,
        async (t) => factResult(await read({ runner, trust, reader, ...t, workspace, installation, environment }, request), (v) => v),
        async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE" }),
        { result: "failed", code: "GIT_FAILED" },
      );
    };
  const readCommitIdentity = commitOptionRead<Extract<OptionsRequest, { operation: "readCommitIdentity" }>>((ctx) => commitOptions.readCommitIdentity(ctx));
  const readEarlierMessages = commitOptionRead<Extract<OptionsRequest, { operation: "readEarlierMessages" }>>((ctx) => commitOptions.readEarlierMessages(ctx));
  const readCommitTemplate = commitOptionRead<Extract<OptionsRequest, { operation: "readCommitTemplate" }>>((ctx, r) => commitOptions.readCommitTemplate(ctx, r.payload.load === true, templateOpener));
  const readFixupTarget = commitOptionRead<Extract<OptionsRequest, { operation: "readFixupTarget" }>>((ctx, r) => commitOptions.readFixupTarget(ctx, r.payload.oid));
  // Feature 022 contract Δ3 `listRemotes`: one read slot, and the generation decides at acceptance as for `readStashes`.
  const listRemotes: Handler<"listRemotes"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    if (request.repositoryGeneration !== workspace.generation) {
      const { operationId } = registry.start("listRemotes", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
    }
    scheduleRead(
      request,
      async (t) => factResult(await readRemotes({ runner, trust, reader, ...t, workspace, installation }), (v) => v),
      async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE" }),
      { result: "failed", code: "GIT_FAILED" },
      "listRemotes",
    );
  };
  // Feature 018 contract Δ1 `reviewPullRequest`. Without a selection key, a menu read never cancels the read of an `openPullRequest`.
  const reviewPullRequest: Handler<"reviewPullRequest"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    scheduleRead(
      request,
      async (t) => factResult(await reviewTarget({ runner, trust, reader, ...t, workspace, installation }, request.payload.branch), (v) => v),
      async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE" }),
      { result: "failed", code: "GIT_FAILED" },
    );
  };
  // Feature 023 contract Δ3 `readRebaseRange`: one read slot, and the generation decides at acceptance as for `readStashes`.
  const readRebaseRange: Handler<"readRebaseRange"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    if (request.repositoryGeneration !== workspace.generation) {
      const { operationId } = registry.start("readRebaseRange", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
    }
    scheduleRead(
      request,
      async (t) =>
        factResult(await readRebaseRangeFacts({ runner, trust, reader, ...t, workspace, installation, generation: request.repositoryGeneration, listingTuple: reader.listingTuple }, request.payload.base), (v) => v),
      async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE" }),
      { result: "failed", code: "GIT_FAILED" },
      "readRebaseRange",
    );
  };

  // Feature 004 contract Δ3 `readGitSettings`. The listing runs no program, so the 001 read gate does not apply. With `repositoryId`, it takes one read slot.
  // Without it, the listing runs in the `globalConfig` context of the selected Git (contract Δ6), and no workspace holds a read slot.
  const readGitSettings: Handler<"readGitSettings"> = (request) => {
    const { repositoryId } = request;
    if (repositoryId !== undefined) {
      const workspace = workspaceOf(repositoryId);
      if (installationOf(workspace) === null) return reject(request.requestId, gitCode());
      return scheduleRead(
        { requestId: request.requestId, operation: "readGitSettings", repositoryId },
        async (t) => factResult(await readSettings({ runner, ...t, gitInstallationId: workspace.gitInstallationId, environment, workspace }), (v) => v),
        async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE" }),
        { result: "failed", code: "GIT_FAILED" },
      );
    }
    if (!git?.ok) return reject(request.requestId, gitCode());
    const { gitInstallationId } = git.installation;
    const { operationId, signal } = registry.start("readGitSettings", request.requestId);
    registry.apply(operationId, { type: "valid-read" });
    readSettings({ runner, operationId, signal, gitInstallationId, environment, workspace: null }).then(
      (fact) => settleRead(operationId, factResult(fact, (v) => v)),
      () => settleRead(operationId, { result: "failed", code: "GIT_FAILED" }),
    );
  };

  // Feature 004 contract Δ3 `openWorktree`: the shell bound the path in a `repositoryDiscovery` context. Its identity must equal a record of a fresh list of
  // `repositoryId`, else UNKNOWN_TARGET. Then the 001 registration flow runs with the same `bootstrapId`. Only `wslDistros` names the bound path (contract §6).
  const openWorktree: Handler<"openWorktree"> = (request) => {
    const { repositoryId, bootstrapId } = request.payload;
    if (!registrations.has(repositoryId)) return reject(request.requestId, "UNKNOWN_TARGET");
    const workspace = workspaceOf(repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    const { operationId, signal } = registry.start("openWorktree", request.requestId);
    registry.apply(operationId, { type: "valid-read" });
    const finish = registrationEnd(operationId);
    const target = { operationId, bootstrapId, signal };
    const open = async (): Promise<RegistrationOutcome> => {
      const routed = await routeGit(target);
      if (!routed.ok) return routed;
      const windows = routed.wsl === undefined ? (git?.ok ? git.installation : null) : null;
      if (routed.wsl === undefined && windows === null) return { ok: false, code: gitCode() };
      const gitInstallationId = routed.wsl?.git.gitInstallationId ?? windows!.gitInstallationId;
      const bound = { context: { contextKind: "repositoryDiscovery" as const, bootstrapId, gitInstallationId }, path: routed.wsl?.identityPath ?? routed.path };
      const found = await openWorktreeTarget({ runner, trust, reader, operationId, signal, workspace, installation }, bound);
      if ("stop" in found) return { ok: false, code: found.stop === "deadline" ? "DEADLINE" : "CANCELED" };
      if (!("value" in found)) return { ok: false, code: "refused" in found ? found.refused : found.code };
      return routed.wsl === undefined ? registrations.register({ ...target, installation: windows! }) : registrations.registerWsl(target, routed.wsl.git);
    };
    open()
      .catch((error: unknown) => refusedRoute(error, signal))
      .then(finish, () => finish({ ok: false, code: "GIT_FAILED" }));
  };

  // Feature 004 contract Δ3 `revealPath`: the entry of the current read, then the private `reveal` request. It takes no read slot and starts no Git process.
  // `repositoryId` sits in the payload. An unknown repository or entry, and path bytes that are no valid UTF-8, give UNKNOWN_TARGET before any request.
  // Feature 013 plan.md D10: or a file of a retained History listing, which the service resolves through `commitChanges.entry`.
  const revealPath: Handler<"revealPath"> = (request) => {
    const { repositoryId, folder } = request.payload;
    if (!registrations.has(repositoryId)) return reject(request.requestId, "UNKNOWN_TARGET");
    const workspace = workspaceOf(repositoryId);
    const source = "source" in request.payload ? request.payload.source : null;
    let bytes: Buffer | null;
    if (source !== null) {
      const found = commitChanges.entry(source.changesId, source.fileId);
      if ("refused" in found || found.listing.repositoryId !== repositoryId) return reject(request.requestId, "refused" in found ? found.refused : "UNKNOWN_TARGET");
      bytes = Buffer.from(found.entry.path);
    } else {
      const entry = "entryId" in request.payload ? reader.currentEntry(repositoryId, request.payload.entryId) : null;
      bytes = entry === null ? null : Buffer.from(entry.pathBytes, "base64");
    }
    // Feature 005 contract Δ3 `revealPath`: `folder` is a proper prefix of the entry path that a `/` follows.
    if (bytes !== null && folder !== undefined) {
      const prefix = Buffer.from(folder, "base64");
      if (!(prefix.length < bytes.length && bytes[prefix.length] === 0x2f && bytes.subarray(0, prefix.length).equals(prefix))) return reject(request.requestId, "INVALID_REQUEST");
      bytes = prefix;
    }
    const { operationId, signal } = registry.start("revealPath", request.requestId);
    const path = bytes === null ? null : revealTarget(workspace, bytes);
    if (path === null) return void registry.apply(operationId, { type: "invalid-approval", code: "UNKNOWN_TARGET" });
    if (typeof path !== "string") return void registry.apply(operationId, { type: "invalid-approval", code: "UNKNOWN_TARGET" }, path);
    registry.apply(operationId, { type: "valid-read" });
    const finish = (code: ErrorCode | null, result?: unknown) => {
      if (registry.get(operationId)?.state === "cancel-requested") return registry.apply(operationId, { type: "processes-stopped" });
      registry.apply(operationId, code === null ? { type: "read-complete", result: "succeeded" } : { type: "read-complete", result: "failed", code }, result);
    };
    // Feature 013 plan.md D10: the History source retries once with the parent folder. A top-level path has no parent below the worktree root.
    const slash = source === null || bytes === null ? -1 : bytes.lastIndexOf(0x2f);
    const above = slash < 0 ? null : revealTarget(workspace, bytes!.subarray(0, slash));
    const parent = typeof above === "string" ? above : null;
    const ask = (at: string, retry: string | null): void =>
      void runner.reveal({ operationId, repositoryId, path: at }, signal).then(
        (reply) => {
          // Contract Δ3: the reply `absent` gives UNKNOWN_TARGET with reason `absent`.
          if (reply === "absent") return retry === null ? void finish("UNKNOWN_TARGET", { reason: "absent" }) : ask(retry, null);
          finish(reply === "shown" ? null : reply.stop === "deadline" ? "DEADLINE" : "CANCELED");
        },
        (error: unknown) => void finish(error instanceof RunnerRefusal ? error.code : "GIT_FAILED"),
      );
    ask(path, parent);
  };

  // Feature 018 contract Δ1, spec FR-010 and FR-016: no trust check, no Git process, and no command log record.
  const openTool = (request: { requestId: string; operation: "openTerminal" | "openRepositoryFolder" }, folder: string, ask: () => Promise<OpenTerminalReply | OpenFolderReply>) => {
    const { operationId } = registry.start(request.operation, request.requestId);
    registry.apply(operationId, { type: "valid-read" });
    const finish = (code: ErrorCode | null, result?: unknown) => {
      if (registry.get(operationId)?.state === "cancel-requested") return registry.apply(operationId, { type: "processes-stopped" });
      registry.apply(operationId, code === null ? { type: "read-complete", result: "succeeded" } : { type: "read-complete", result: "failed", code }, result);
    };
    ask().then(
      (reply) => {
        if (reply.result === "started") return void finish(null);
        if (reply.result === "folderMissing") return void finish("FOLDER_MISSING", { path: folder });
        if (reply.result === "folderRefused") return void finish("FOLDER_REFUSED", "program" in reply ? { path: folder, program: reply.program } : { path: folder });
        const { result, ...facts } = reply;
        finish(result === "programMissing" ? "PROGRAM_MISSING" : "START_FAILED", facts);
      },
      // The start can have run without its reply, so the outcome is unknown.
      (error: unknown) => finish(error instanceof RunnerRefusal ? error.code : "STATE_UNKNOWN"),
    );
  };
  const openTerminal: Handler<"openTerminal"> = (request) => {
    const w = workspaceOf(request.repositoryId);
    if (installationOf(w) === null) return reject(request.requestId, gitCode());
    const target = openTerminalRequest(w);
    if (target === null) return reject(request.requestId, "UNKNOWN_TARGET");
    openTool(request, target.folder, () => runner.openTerminal(target));
  };

  // Feature 013 contract Δ1: an unknown repository gives UNKNOWN_TARGET before any operation, as `revealPath` does.
  const fileTool = (request: { requestId: string; payload: { repositoryId: string } }, run: (w: Workspace, installation: ReadInstallation) => void) => {
    if (!registrations.has(request.payload.repositoryId)) return reject(request.requestId, "UNKNOWN_TARGET");
    const workspace = workspaceOf(request.payload.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    run(workspace, installation);
  };

  // Feature 003 contract Δ3 `reviewSync`: one read slot.
  const reviewSync: Handler<"reviewSync"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    if (request.repositoryGeneration !== workspace.generation) {
      const { operationId } = registry.start("reviewSync", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
    }
    scheduleRead(
      request,
      (t) => syncReviews.reviewSync({ ...t, installation, workspace, generation: request.repositoryGeneration }, request.payload),
      async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE" }),
      { result: "failed", code: "GIT_FAILED" },
    );
  };

  // ---- Feature 027 background fetch (plan.md D2 to D5) ----

  // One service request whose response stays in the service. The read slot, the registry, and the exclusion treat it as any request.
  const internalRequest = (start: (requestId: string) => void, preflight?: () => void): Promise<Response> =>
    new Promise((done) => {
      const requestId = crypto.randomUUID();
      internal.set(requestId, { done, ...(preflight === undefined ? {} : { preflight }) });
      start(requestId);
    });
  type Gate = { skip: BackgroundResult["reason"]; value?: string } | { none: true } | { remotes: { remote: string; skip: BackgroundResult["reason"] | null }[]; token?: string };
  // shortcut: the 003 clone URL bound plus its line feed caps a remote URL; a longer URL skips with `review`. Upgrade with a contract URL bound.
  const URL_READ_BYTES = CLONE_URL_BYTES + 1;
  // Plan.md D3: one read slot for the listing, the helper rule, the review, and the URL of each remote. A failed read gives `review`.
  // `urls` false: the "All remotes" list read. Each remote then gets its own read with its URL (FR-005).
  const gateRead = async (w: Workspace, installation: ReadInstallation, s: BackgroundSettings, payload: { action: "fetch" | "fetch-all"; remote?: string }, urls = true): Promise<Gate> => {
    const response = await internalRequest((requestId) =>
      scheduleRead(
        { requestId, operation: "reviewSync", repositoryId: w.repositoryId },
        async (t): Promise<ReadResult> => {
          const target = { ...t, workspace: w, installation, generation: w.generation };
          const gate = (value: Gate): ReadResult => ({ result: "succeeded", value });
          const listed = await sharedListing({ trust, listingTuple: reader.listingTuple }, target);
          if (!listed.ok) return gate({ skip: "review" });
          const entries = listed.listing.entries;
          const helper = helperOutside(entries);
          if (helper !== null) return gate({ skip: "helper", ...(helper.value === null ? {} : { value: helper.value }) });
          const review = await syncReviews.reviewSync(target, payload);
          if (review.result !== "succeeded") {
            if (review.result === "failed" && (review.code === "TRUST_REQUIRED" || review.code === "TRUST_CHANGED")) return gate({ skip: "trust" });
            // Spec edge case: no remote, or no default remote, shows no line.
            const reason = review.result === "failed" ? (review.value as { reason?: string } | undefined)?.reason : undefined;
            if (review.result === "failed" && review.code === "SYNC_UNAVAILABLE" && (reason === "no-remotes" || reason === "remote-missing")) return gate({ none: true });
            return gate({ skip: "review" });
          }
          const value = review.value as { plan: { remotes: string[] }; syncReviewToken?: string };
          const remotes: { remote: string; skip: BackgroundResult["reason"] | null }[] = [];
          const ctx = { runner, trust, reader, ...target };
          for (const remote of value.plan.remotes) {
            if (!urls) {
              remotes.push({ remote, skip: null });
              continue;
            }
            const out = await readOut(ctx, remoteUrlArgs(remote), URL_READ_BYTES);
            if (!("value" in out)) return gate({ skip: "review" });
            let url: string;
            try {
              url = strictUtf8.decode(out.value);
            } catch {
              return gate({ skip: "review" });
            }
            if (!url.endsWith("\n")) return gate({ skip: "review" });
            const facts = { environment, sshClient: s.sshClient, windows: isWindows && w.wsl === undefined, wsl: w.wsl !== undefined, approved: listed.listing.approvalRequired.sync };
            remotes.push({ remote, skip: remoteSkip(entries, remote, url.slice(0, -1), facts) });
          }
          return gate({ remotes, ...(value.syncReviewToken === undefined ? {} : { token: value.syncReviewToken }) });
        },
        async (t) => ((await reader.recheck({ ...t, workspace: w })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE" }),
        { result: "failed", code: "GIT_FAILED" },
      ),
    );
    return response.state === "succeeded" ? (response.result as Gate) : { skip: "review" };
  };

  // Data-model §4: the result of one `sync` run.
  // `changed`: the FR-026 count that the run reported over all its porcelain lines.
  const fetchResult = (response: Response, remote: string, changed: number): Omit<BackgroundResult, "repositoryId" | "at"> => {
    const result = response.result as { fetch?: { remotes: { state: string; outputTail: string; exitCode: number | null }[] } } | undefined;
    const ran = result?.fetch?.remotes.find((r) => r.state !== "not-started");
    if (ran?.state === "canceled" || response.state === "canceled") return { outcome: "stopped", remote };
    if (response.state === "succeeded" || response.state === "completed-with-effects") return { outcome: "fetched", remote, changed };
    if (response.code === "TRUST_REQUIRED" || response.code === "TRUST_CHANGED") return { outcome: "skipped", remote, reason: "trust" };
    if (ran === undefined) return { outcome: "skipped", remote, reason: "review" };
    // Default 2026-12-14: no exit code, no `exitCode`.
    return { outcome: "failed", remote, output: ran.outputTail, ...(ran.exitCode === null ? {} : { exitCode: ran.exitCode }) };
  };

  // Plan.md D2: one attempt for the active repository.
  const attempt = async (repositoryId: string, s: BackgroundSettings): Promise<AttemptEnd> => {
    const seams = background!;
    const emit = (r: Omit<BackgroundResult, "repositoryId" | "at">) => seams.emit({ repositoryId, at: new Date().toISOString(), ...r });
    if (!registrations.has(repositoryId)) return "done";
    const pause = pauseOf(await commandLog.timeNetworkFacts(() => seams.networkFacts()).catch((): NetworkFacts => ({ failed: true })));
    if (pause === "hidden") return "hidden";
    if (pause !== null) {
      emit({ outcome: "paused", reason: pause });
      return "done";
    }
    if (!registrations.has(repositoryId)) return "done";
    const w = workspaceOf(repositoryId);
    const installation = installationOf(w);
    if (installation === null) {
      emit({ outcome: "skipped", reason: "review" });
      return "done";
    }
    // FR-007: a held slot waits silently.
    if (exclusion.running(w.commonIdentity).length > 0) return "silent";
    const gate = await gateRead(w, installation, s, s.remotes === "all" ? { action: "fetch-all" } : { action: "fetch" }, s.remotes !== "all");
    if ("none" in gate) return "done";
    if ("skip" in gate) {
      emit({ outcome: "skipped", reason: gate.skip, ...(gate.value === undefined ? {} : { value: gate.value }) });
      return "done";
    }
    // User decision 2026-12-14 (All remotes): one result event per attempt, at its end. A failed remote makes it a failure, else the counts add up.
    // Skip lines go out per remote (FR-013 to FR-015). A yield sends only its `stopped` line (plan.md D4).
    const { end, ends } = await fetchEach(repositoryId, s, w, installation, gate, emit);
    if (end === "stopped") return "done";
    // G8 (user decision 2026-12-14): the end event lists the skipped remotes. Orchestrator default 2026-12-14: a `helper` entry keeps its `value`.
    const skips = ends.filter((e) => e.outcome === "skipped");
    const skipped = skips.length === 0 ? {} : { skipped: skips.map((e) => ({ remote: e.remote!, reason: e.reason as SkipReason, ...(e.value === undefined ? {} : { value: e.value }) })) };
    const ran = ends.filter((e) => e.outcome !== "skipped");
    const failed = ran.filter((e) => e.outcome === "failed");
    if (failed.length > 0) {
      // G7 (user decision 2026-12-14): Details list each failed remote. The top-level fields repeat the first entry.
      const failures = boundFailures(failed.map((e) => ({ remote: e.remote!, output: e.output!, ...(e.exitCode === undefined ? {} : { exitCode: e.exitCode }) })));
      emit({ ...failures[0]!, outcome: "failed", failures, ...skipped });
    } else if (ran.length > 0) emit({ outcome: "fetched", ...(ran.length === 1 ? { remote: ran[0]!.remote } : {}), changed: ran.reduce((n, e) => n + e.changed!, 0), ...skipped });
    // G8: a single skip keeps its own line only.
    else if (skips.length >= 2) emit({ ...skips[0]!, ...skipped });
    return end;
  };

  // The review and the run of each remote of one attempt. `ends` holds each `fetched`, `failed`, and `skipped` result; each skip line also goes out at once.
  const fetchEach = async (
    repositoryId: string,
    s: BackgroundSettings,
    w: Workspace,
    installation: ReadInstallation,
    gate: Extract<Gate, { remotes: unknown }>,
    emit: (r: Omit<BackgroundResult, "repositoryId" | "at">) => void,
  ): Promise<{ end: AttemptEnd | "stopped"; ends: Omit<BackgroundResult, "repositoryId" | "at">[] }> => {
    const ends: Omit<BackgroundResult, "repositoryId" | "at">[] = [];
    const skipLine = (r: Omit<BackgroundResult, "repositoryId" | "at">) => {
      emit(r);
      ends.push(r);
    };
    for (const { remote, skip } of gate.remotes) {
      if (skip !== null) {
        skipLine({ outcome: "skipped", remote, reason: skip });
        continue;
      }
      if (!registrations.has(repositoryId)) return { end: "done", ends };
      let token = gate.token;
      if (s.remotes === "all") {
        // FR-005: each remote gets its own review.
        const own = await gateRead(w, installation, s, { action: "fetch", remote });
        if ("skip" in own) {
          skipLine({ outcome: "skipped", remote, reason: own.skip, ...(own.value === undefined ? {} : { value: own.value }) });
          continue;
        }
        if ("none" in own) continue;
        const skipped = own.remotes[0]?.skip;
        if (skipped !== null && skipped !== undefined) {
          skipLine({ outcome: "skipped", remote, reason: skipped });
          continue;
        }
        token = own.token;
      }
      if (token === undefined) return { end: "done", ends };
      // Data-model §4: `running` goes out only after the run entered the exclusion.
      let changed = 0;
      const response = await internalRequest(
        (requestId) =>
          syncs.sync({ requestId, operation: "sync", sessionId: sessionId!, repositoryId, payload: { syncReviewToken: token, start: true } } as Extract<ServiceRequest, { operation: "sync" }>, w, installation, {
            changed: (count) => void (changed = count),
          }),
        () => emit({ outcome: "running", remote }),
      );
      // FR-007: a slot of this service waits for `slotFreed`. A cross-instance BUSY has no free signal (contract gap G1), so the next interval counts.
      if (response.code === "BUSY") return { end: (response.result as { reason?: unknown } | undefined)?.reason === "cross-instance" ? "done" : "silent", ends };
      const end = fetchResult(response, remote, changed);
      if (end.outcome === "stopped") {
        emit(end);
        return { end: "stopped", ends };
      }
      if (end.outcome === "skipped") skipLine(end);
      else ends.push(end);
    }
    return { end: "done", ends };
  };
  const schedule = background === undefined ? undefined : createBackgroundSchedule({ now: background.now, setTimer: background.setTimer, attempt });

  // Contract Δ1: the ID sits in the payload, so `receivePublic` does not check it.
  const setBackgroundTarget: Handler<"setBackgroundTarget"> = (request) => {
    const { repositoryId } = request.payload;
    if (schedule === undefined) return reject(request.requestId, "SERVICE_UNAVAILABLE");
    if (repositoryId !== null && !registrations.has(repositoryId)) return reject(request.requestId, "UNKNOWN_TARGET");
    const { operationId } = registry.start("setBackgroundTarget", request.requestId);
    registry.apply(operationId, { type: "valid-read" });
    schedule.setTarget(repositoryId);
    registry.apply(operationId, { type: "read-complete", result: "succeeded" });
  };

  // Contract Δ3: a shell signal has no `callId` and gets no reply. A signal outside the schema changes no state.
  // Without the background seams, `windowShown` and `backgroundSettings` change nothing.
  function receiveSignal(frame: Fields) {
    const parsed = Object.keys(frame).length === 2 ? ShellSignal.safeParse(frame.signal) : undefined;
    if (!parsed?.success) return reject(null, "INVALID_REQUEST");
    const signal = parsed.data;
    if (signal.type === "yield") return void exclusion.yield(signal.operationId);
    if (signal.type === "windowShown") return schedule?.windowShown();
    const { type: _type, ...settings } = signal;
    schedule?.configure(settings);
  }

  // Contract §3 `readEntries` and §5 "Concurrent reads": it takes no read slot and starts no Git process. Each refusal ends `rejected` (§9).
  const readEntries: Handler<"readEntries"> = (request) => {
    const { operationId } = registry.start("readEntries", request.requestId);
    const page = reader.readEntries(request.repositoryId, request.repositoryGeneration, request.payload.snapshotId, request.payload.cursor);
    if (!page.ok) return void registry.apply(operationId, { type: "invalid-approval", code: page.code });
    registry.apply(operationId, { type: "valid-read" });
    registry.apply(operationId, { type: "read-complete", result: "succeeded" }, page.value);
  };

  // Contract §3 `readComparison`. Contract §9: the generation, the snapshot, and the entry decide at acceptance, and no Git process starts.
  // Contract §5 "Pending reads": a new `readComparison` cancels each unfinished one of its workspace.
  const readComparison: Handler<"readComparison"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    const found = reader.entry(request.repositoryId, request.repositoryGeneration, request.payload.snapshotId, request.payload.entryId);
    if (!found.ok) {
      const { operationId } = registry.start("readComparison", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: found.code });
    }
    // Data-model §6: the hunk and file approvals of a succeeded comparison, issued before its response.
    // A working-file comparison issues hunk approvals only after its working version joins the read observation (data-model §4 `workingVersions`).
    // A working version above the compared bound cannot join it. Its file approval relies on the whole-file digests of steps 3 and 7.
    // A WSL read folds no working version. Its hunk checkpoints compare the whole-file digest that a `stage` file action binds (contract §4 "Binding").
    // `fact`: the contract §8 "Change check" fact of the entry path, taken before the comparison reads the working file.
    const path = new Uint8Array(Buffer.from(found.entry.pathBytes, "base64"));
    const issue = (o: ReadResult, fact: string | null): ReadResult => {
      const id = o.result === "succeeded" ? (o.value as { comparisonId?: unknown } | undefined)?.comparisonId : undefined;
      const c = typeof id === "string" ? comparisons.get(id) : undefined;
      if (c === undefined || workspace.generation !== c.generation) return o;
      const v = c.workingVersion;
      const bound =
        c.scope === "head-to-index" ||
        (workspace.wsl !== undefined ? c.fileAction.direction === "stage" : v !== null && reader.bind(request.repositoryId, c.generation, v, Buffer.compare(v.path, path) === 0 ? fact : null));
      // Feature 016 spec FR-021: a comparison read with a non-default view gets no hunk approval.
      if (bound && isDefaultView(c.view)) for (const approval of hunkApprovals(c, found.snapshot, workspace)) approvals.issue(approval);
      const file = bound || c.workingVersion === null ? fileApproval(c, found.snapshot, workspace) : null;
      if (file !== null) approvals.issue(file);
      return o;
    };
    scheduleRead(
      request,
      async (t) => {
        const fact = workspace.wsl === undefined ? await reader.workingFact(workspace, path) : null;
        return issue(await comparisons.readComparison({ ...t, installation, workspace, snapshot: found.snapshot, entry: found.entry, ...(request.payload.view === undefined ? {} : { view: request.payload.view }) }), fact);
      },
      async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE" }),
      { result: "failed", code: "GIT_FAILED" },
      "readComparison",
    );
  };

  // Contract §3 `reviewCommit`. Contract §9: the generation and the snapshot decide at acceptance, and no Git process starts.
  const reviewCommit: Handler<"reviewCommit"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    const found = reader.snapshot(request.repositoryId, request.repositoryGeneration, request.payload.snapshotId);
    if (!found.ok) {
      const { operationId } = registry.start("reviewCommit", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: found.code });
    }
    scheduleRead(
      request,
      (t) => reviews.reviewCommit({ ...t, installation, workspace, snapshot: found.snapshot }, request.payload.amend === true, { ...(request.payload.options === undefined ? {} : { options: request.payload.options }), push: request.payload.push === true }),
      async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE" }),
      { result: "failed", code: "GIT_FAILED" },
    );
  };

  // Contract §3 `reviewSubmodules`. Contract §9: the generation and the snapshot decide at acceptance, and no Git process starts.
  const reviewSubmodules: Handler<"reviewSubmodules"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    const found = reader.snapshot(request.repositoryId, request.repositoryGeneration, request.payload.snapshotId);
    if (!found.ok) {
      const { operationId } = registry.start("reviewSubmodules", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: found.code });
    }
    scheduleRead(
      request,
      (t) => submoduleReviews.reviewSubmodules({ ...t, installation, workspace, generation: request.repositoryGeneration, snapshot: found.snapshot, ...(request.payload.scope === undefined ? {} : { scope: request.payload.scope }) }),
      async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE" }),
      { result: "failed", code: "GIT_FAILED" },
    );
  };

  // Contract §6 "Dismissal". A payload without `bootstrapId` starts no Git process. The result states that the outcome stays unknown.
  // The marker stays in recovery: the shell deletes its file only after the native confirmation.
  const dismissRecoveryMarker: Handler<"dismissRecoveryMarker"> = (request) => {
    const { markerId, bootstrapId } = request.payload;
    const h = handshake as Handshake;
    const marker = h.markers.find((m) => m.markerId === markerId);
    if (marker === undefined && !h.damagedMarkers.some((m) => m.markerId === markerId)) return reject(request.requestId, "UNKNOWN_TARGET");
    let discover: ((target: { operationId: string; signal: AbortSignal }) => Promise<DismissalOutcome>) | null = null;
    if (bootstrapId !== undefined) {
      // Contract §6: the shell sends a damaged marker without a context, so a damaged marker has no stored identity to compare.
      if (marker === undefined) return reject(request.requestId, "INVALID_REQUEST");
      if ("distroGuid" in marker.commonIdentity) {
        // Contract §11 "Distro start": a dismissal of a WSL marker enters phase `wsl-starting` as registration and restore do.
        discover = (t) =>
          dismissWslMarker(runner, { ...t, bootstrapId, starting: (distro) => registry.progress(t.operationId, "wsl-starting", {}, distro) }, marker, wslGits);
      } else {
        if (!git?.ok) return reject(request.requestId, gitCode());
        const installation = git.installation;
        discover = (t) => dismissMarker(runner, { ...t, bootstrapId, installation }, marker);
      }
    }
    const { operationId, signal } = registry.start("dismissRecoveryMarker", request.requestId);
    registry.apply(operationId, { type: "valid-read" });
    const finish = (outcome: DismissalOutcome) => {
      if (registry.get(operationId)?.state === "cancel-requested") return registry.apply(operationId, { type: "processes-stopped" });
      if (outcome.ok) return registry.apply(operationId, { type: "read-complete", result: "succeeded" }, { outcome: "unknown" });
      if (outcome.code === "CANCELED") {
        registry.apply(operationId, { type: "cancel" });
        return registry.apply(operationId, { type: "processes-stopped" });
      }
      registry.apply(operationId, { type: "read-complete", result: "failed", code: outcome.code }, outcome.result);
    };
    if (discover === null) return void finish({ ok: true });
    discover({ operationId, signal }).then(finish, () => finish({ ok: false, code: "GIT_FAILED" }));
  };

  // Feature 003 contract Δ3 `connectInTerminal` and data-model §11. A `sync` target needs the `repositoryId` of its workspace, and a `clone` target has none.
  // The target text leaves the service only in the `terminal` request.
  const connectInTerminal: Handler<"connectInTerminal"> = (request) => {
    const { repositoryId } = request;
    const target = repositoryId === undefined ? cloner.connectTarget() : syncs.connectTarget(repositoryId);
    if (target?.operationId !== request.payload.operationId) return reject(request.requestId, "UNKNOWN_TARGET");
    const { operationId, signal } = registry.start("connectInTerminal", request.requestId);
    registry.apply(operationId, { type: "valid-read" });
    const finish = (code: ErrorCode | null, result?: unknown) => {
      if (registry.get(operationId)?.state === "cancel-requested") return registry.apply(operationId, { type: "processes-stopped" });
      registry.apply(operationId, code === null ? { type: "read-complete", result: "succeeded" } : { type: "read-complete", result: "failed", code }, result);
    };
    const connect = async (): Promise<void> => {
      if (repositoryId !== undefined) {
        // Contract Δ3: the current trust listing decides before the console starts. A clone target has no repository.
        const workspace = workspaceOf(repositoryId);
        const installation = installationOf(workspace);
        if (installation === null) return void finish(gitCode());
        const listed = await trust.listTrust({ operationId, signal, workspace });
        if (!listed.ok) return void finish("stop" in listed ? (listed.stop === "deadline" ? "DEADLINE" : "CANCELED") : listed.code);
        const gate = trust.gate(workspace, listed.listing, installation, "sync");
        if (gate !== null) return void finish(gate);
      }
      const reply = await runner.terminal({ operationId, gitInstallationId: target.gitInstallationId, ...(repositoryId === undefined ? {} : { repositoryId }), target: target.target });
      if (reply.result === "started") return void finish(null);
      finish("PUTTY_UNAVAILABLE", { reason: reply.reason, program: reply.program, path: reply.path });
    };
    connect().catch((error: unknown) => finish(error instanceof RunnerRefusal ? error.code : "GIT_FAILED"));
  };

  // The re-read of a failed inspection read (data-model §7 read rows).
  const inspectionReread = (workspace: Workspace) => async (t: RereadTarget): Promise<ReadResult | null> => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE" });
  // A read that ends at acceptance with a result and no Git process.
  const answered = (request: { requestId: string; operation: "readBlame" | "readTree" | "readCompareChanges" }, outcome: ReadResult) => {
    const { operationId } = registry.start(request.operation, request.requestId);
    registry.apply(operationId, { type: "valid-read" });
    settleRead(operationId, outcome);
  };

  // Feature 005 contract Δ3 `readCommitChanges`. The view, the row, and the parent index decide at acceptance, and no Git process starts.
  // Feature 015 contract Δ3: a new read of the same view cancels each unfinished one. The three stash parts read at once.
  const readCommitChanges: Handler<"readCommitChanges"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    if (request.repositoryGeneration !== workspace.generation) {
      const { operationId } = registry.start("readCommitChanges", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
    }
    const { viewId, oid, parent } = request.payload;
    const target = views.commitTarget(request.repositoryId, viewId, oid) ?? stashes.commitTarget(request.repositoryId, viewId, oid);
    if (target === null) return reject(request.requestId, "UNKNOWN_TARGET");
    // Contract Δ3: a row without parents takes only parent 0.
    if (parent >= Math.max(1, target.parents.length)) return reject(request.requestId, "INVALID_REQUEST");
    scheduleRead(
      request,
      (t) => commitChanges.readCommitChanges({ ...t, workspace, installation }, { viewId, oid, ...target }, parent),
      inspectionReread(workspace),
      { result: "failed", code: "GIT_FAILED" },
      `readCommitChanges ${viewId}`,
    );
  };

  // Feature 016 contract Δ3 `readCompareChanges`. The sides, the generation, and the unmerged entries decide at acceptance, and no Git process starts.
  // A compare read and a commit read of one view share the read selection, so the newer read cancels the older one.
  const readCompareChanges: Handler<"readCompareChanges"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    const changed = () => {
      const { operationId } = registry.start("readCompareChanges", request.requestId);
      registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
    };
    if (request.repositoryGeneration !== workspace.generation) return changed();
    const { viewId, left, right } = request.payload;
    // Contract Δ3: the service applies the check-ref-format rules to each ref and the object format to each ID.
    const valid = (side: typeof left | typeof right) => (side.kind === "commit" ? isObjectId(side.oid, workspace.objectFormat) : side.kind === "branch" ? isRefName(side.ref) : true);
    if (!valid(left) || !valid(right)) return reject(request.requestId, "INVALID_REQUEST");
    let from: CompareSide | null = left.kind === "head" ? null : left;
    if (from === null || right.kind === "working-tree") {
      const snapshot = reader.current(request.repositoryId, request.repositoryGeneration);
      if (snapshot === null) return changed();
      if (from === null) {
        if (snapshot.head.state === "unborn") return answered(request, { result: "failed", code: "UNKNOWN_TARGET", value: { side: "left", cause: "unborn-head" } });
        from = { kind: "commit", oid: snapshot.head.oid };
      }
      if (right.kind === "working-tree") {
        // Spec FR-035: Git lists an unmerged path as `M` with the zero ID, so the status snapshot gives the count. A cut index listing cannot prove none.
        if (snapshot.indexCut === true) return answered(request, { result: "failed", code: "OUTPUT_LIMIT" });
        const unmerged = new Set(snapshot.indexEntries.filter((e) => e.stage !== 0).map((e) => latin1(e.path))).size;
        if (unmerged > 0) return answered(request, { result: "failed", code: "CONFLICTED", value: { unmerged } });
      }
    }
    const start = from;
    scheduleRead(
      request,
      (t) => compareChanges(commitChanges, { ...t, workspace, installation }, viewId, start, right.kind === "working-tree" ? "working-tree" : right),
      inspectionReread(workspace),
      { result: "failed", code: "GIT_FAILED" },
      `readCommitChanges ${viewId}`,
    );
  };

  // Feature 005 contract Δ3 `readCommitFile`. The retained listing and the file ID decide at acceptance.
  const readCommitFile: Handler<"readCommitFile"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    const { changesId, fileId, view } = request.payload;
    const found = commitChanges.fileEntry(changesId, fileId);
    if ("refused" in found || found.listing.repositoryId !== request.repositoryId) return reject(request.requestId, "refused" in found ? found.refused : "UNKNOWN_TARGET");
    scheduleRead(
      request,
      (t) => commitChanges.readCommitFile({ ...t, workspace, installation }, changesId, fileId, view ?? DEFAULT_VIEW),
      inspectionReread(workspace),
      { result: "failed", code: "GIT_FAILED" },
      `readCommitFile ${found.listing.viewId}`,
    );
  };

  // Feature 005 contract Δ3 `readBlame`. The source decides at acceptance. No read gate: no command of the read loads the index (plan.md D2).
  const readBlame: Handler<"readBlame"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    const { source } = request.payload;
    const options: BlameOptions = request.payload.options;
    const progress = (operationId: string) => (counters: Record<string, number>) => registry.progress(operationId, "blame", counters);
    let run: (t: { operationId: string; signal: AbortSignal }) => Promise<ReadResult>;
    if ("changesId" in source) {
      const found = commitChanges.entry(source.changesId, source.fileId);
      if ("refused" in found || found.listing.repositoryId !== request.repositoryId) return reject(request.requestId, "refused" in found ? found.refused : "UNKNOWN_TARGET");
      // Plan.md D12 "Sources": a deleted row blames its path at the chosen parent.
      const target = { commit: found.entry.status === "D" ? found.listing.base! : found.listing.oid, path: found.entry.path, noReplace: found.listing.noReplace };
      run = (t) => blames.readBlame({ ...t, workspace, installation }, target, options, progress(t.operationId));
    } else if ("snapshotId" in source) {
      const found = reader.entry(request.repositoryId, request.repositoryGeneration, source.snapshotId, source.entryId);
      if (!found.ok) {
        const { operationId } = registry.start("readBlame", request.requestId);
        return void registry.apply(operationId, { type: "invalid-approval", code: found.code });
      }
      const head = found.snapshot.head;
      // Spec FR-053: an unborn HEAD has no history. No Git process starts.
      if (head.state === "unborn") return answered(request, { result: "failed", code: "BLAME_UNAVAILABLE", value: { reason: "no-history" } });
      const target = { commit: head.oid, path: new Uint8Array(Buffer.from(found.entry.pathBytes, "base64")) };
      run = (t) => blames.readBlame({ ...t, workspace, installation }, target, options, progress(t.operationId));
    } else if ("treeId" in source) {
      // Feature 014 contract Δ3 `BlameTreeFile`: the retained entry replaces step 1. Contract Δ8: no generation check.
      const found = trees.entry(request.repositoryId, source.treeId, source.folderId, source.record);
      if (found === null) return reject(request.requestId, "UNKNOWN_TARGET");
      const target = { commit: found.commit, path: found.path, entry: { kind: found.entry.kind, oid: found.entry.oid } };
      run = (t) => blames.readBlame({ ...t, workspace, installation }, target, options, progress(t.operationId));
    } else if (!("line" in source)) {
      // Contract Δ3: the generation is not checked, as for `{blameId, line}`.
      const target = blames.rerun(request.repositoryId, source.blameId);
      if ("refused" in target) return reject(request.requestId, target.refused);
      run = (t) => blames.readBlame({ ...t, workspace, installation }, target, options, progress(t.operationId));
    } else {
      const found = blames.before(request.repositoryId, source.blameId, source.line);
      if ("refused" in found) return reject(request.requestId, found.refused);
      if ("reason" in found) return answered(request, { result: "failed", code: "BLAME_UNAVAILABLE", value: { reason: found.reason } });
      run = (t) => blames.readBefore({ ...t, workspace, installation }, found, options, progress(t.operationId));
    }
    scheduleRead(request, run, inspectionReread(workspace), { result: "failed", code: "GIT_FAILED" }, "readBlame");
  };

  // Feature 014 contract Δ3 `readTree`. Data-model §5: the `reveal` form decides first, then the generation, the row, and the depth. No Git process starts before the read.
  const readTree: Handler<"readTree"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    const payload = request.payload;
    if ("treeId" in payload) {
      // Contract Δ8: a retained tree checks no generation. The record must be a folder entry.
      const found = trees.entry(request.repositoryId, payload.treeId, payload.folderId, payload.record);
      if (found === null || found.entry.kind !== "folder") return reject(request.requestId, "UNKNOWN_TARGET");
      return scheduleRead(request, (t) => trees.readFolder({ ...t, workspace, installation }, payload.treeId, payload.folderId, payload.record), inspectionReread(workspace), { result: "failed", code: "GIT_FAILED" });
    }
    const { viewId, oid, reveal } = payload;
    if (reveal !== undefined && repoPathRefusal(reveal) !== null) return reject(request.requestId, "INVALID_REQUEST");
    if (request.repositoryGeneration !== workspace.generation) {
      const { operationId } = registry.start("readTree", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
    }
    if (views.commitTarget(request.repositoryId, viewId, oid) === null) return reject(request.requestId, "UNKNOWN_TARGET");
    if (reveal !== undefined && reveal.split("/").length > FILE_TREE_REVEAL_DEPTH) return answered(request, { result: "failed", code: "OUTPUT_LIMIT", value: { reason: "FILE_TREE_REVEAL_DEPTH" } });
    const run = async (t: { operationId: string; signal: AbortSignal }): Promise<ReadResult> => {
      const outcome = await trees.readTree({ ...t, workspace, installation }, viewId, oid, reveal);
      // Contract Δ8: a view release during the listings drops the new tree.
      if (views.commitTarget(request.repositoryId, viewId, oid) !== null) return outcome;
      trees.dropView(viewId);
      return { result: "failed", code: "UNKNOWN_TARGET" };
    };
    scheduleRead(request, run, inspectionReread(workspace), { result: "failed", code: "GIT_FAILED" }, "readTree");
  };

  // Feature 026 contract Δ1 `searchFiles`. Step 1 decides at acceptance, so a refusal starts no Git process (spec SC-003).
  // A new search of the repository cancels the unfinished one (plan.md "Scale/Scope": one search at a time).
  const searchFiles: Handler<"searchFiles"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    if (request.repositoryGeneration !== workspace.generation) {
      const { operationId } = registry.start("searchFiles", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
    }
    const payload = request.payload;
    const failed: ReadResult = { result: "failed", code: "GIT_FAILED" };
    if ("probeOnly" in payload) return scheduleRead(request, (t) => fileSearch.probeOnly({ ...t, workspace, installation }), inspectionReread(workspace), failed);
    const checked = filterText(payload.text, FILTER_TEXT_BYTES, payload.mode === "fixed");
    if (checked.kind !== "search") {
      const { operationId } = registry.start("searchFiles", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: "UNSUPPORTED_FILTER_TEXT" }, checked.kind === "refused" ? { reason: checked.reason } : {});
    }
    const scope = payload.scope;
    if (scope.kind === "commit" && views.commitTarget(request.repositoryId, scope.viewId, scope.oid) === null) return reject(request.requestId, "UNKNOWN_TARGET");
    scheduleRead(request, (t) => fileSearch.search({ ...t, workspace, installation }, payload), inspectionReread(workspace), failed, "searchFiles");
  };

  // Feature 026 contract Δ2 `readWorkingFile`. The path form decides at acceptance. No Git process runs.
  const readWorkingFile: Handler<"readWorkingFile"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    if (installationOf(workspace) === null) return reject(request.requestId, gitCode());
    if (request.repositoryGeneration !== workspace.generation) {
      const { operationId } = registry.start("readWorkingFile", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
    }
    const p = request.payload;
    const pathBytes = new Uint8Array(Buffer.from(p.pathBytes, "base64"));
    const names = workingNames(pathBytes);
    if (names === null) return reject(request.requestId, "INVALID_REQUEST");
    const target = { pathBytes, line: p.line, expectedLineBytes: new Uint8Array(Buffer.from(p.expectedLineBytes, "base64")), shortened: p.shortened };
    scheduleRead(request, (t) => readWorkingFile_({ ...t, workspace, runner }, names, target), inspectionReread(workspace), { result: "failed", code: "GIT_FAILED" }, "readWorkingFile");
  };

  // Feature 014 contract Δ3 `readTreeFile`. The retained non-folder entry decides at acceptance. Contract Δ8: no generation check.
  const readTreeFile: Handler<"readTreeFile"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    const { treeId, folderId, record } = request.payload;
    const found = trees.entry(request.repositoryId, treeId, folderId, record);
    if (found === null || found.entry.kind === "folder") return reject(request.requestId, "UNKNOWN_TARGET");
    scheduleRead(request, (t) => trees.readTreeFile({ ...t, workspace, installation }, found), inspectionReread(workspace), { result: "failed", code: "GIT_FAILED" }, "readTreeFile");
  };

  // Feature 005 contract Δ3 `readIgnoreFile`: one read slot and no read gate, because no command loads the index.
  const readIgnore: Handler<"readIgnoreFile"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    if (installationOf(workspace) === null) return reject(request.requestId, gitCode());
    if (request.repositoryGeneration !== workspace.generation) {
      const { operationId } = registry.start("readIgnoreFile", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
    }
    const run = async (t: { operationId: string; signal: AbortSignal }): Promise<ReadResult> => {
      const read = await readIgnoreFile({ runner, ...t, workspace }, request.payload.target);
      if ("value" in read) return { result: "succeeded", value: read.value };
      if ("stop" in read) return { result: read.stop === "deadline" ? "deadline" : "canceled" };
      return { result: "failed", code: read.code, ...(read.reason === undefined ? {} : { value: { reason: read.reason } }) };
    };
    scheduleRead(request, run, inspectionReread(workspace), { result: "failed", code: "GIT_FAILED" }, "readIgnoreFile");
  };

  // Feature 005 contract Δ3 `previewIgnore`: the snapshot decides at acceptance. The preview waits behind the 001 read gate.
  const previewIgnore: Handler<"previewIgnore"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    // Contract Δ3: the editor text holds LF line ends only, so a CR byte gives INVALID_REQUEST.
    if (Buffer.from(request.payload.text, "base64").includes(0x0d)) return reject(request.requestId, "INVALID_REQUEST");
    const found = reader.snapshot(request.repositoryId, request.repositoryGeneration, request.payload.snapshotId);
    if (!found.ok) {
      const { operationId } = registry.start("previewIgnore", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: found.code });
    }
    scheduleRead(request, (t) => previews.preview({ ...t, workspace, installation, snapshot: found.snapshot }, request.payload), inspectionReread(workspace), { result: "failed", code: "GIT_FAILED" }, "previewIgnore");
  };

  // Feature 005 contract Δ3 `readSubmoduleChange`: the source decides at acceptance. A new request cancels the running one.
  const readSubmoduleChange: Handler<"readSubmoduleChange"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    const { source } = request.payload;
    let target: Parameters<typeof submoduleReads.readSubmoduleChange>[1];
    if (source.kind === "workspace") {
      const found = reader.entry(request.repositoryId, request.repositoryGeneration, source.snapshotId, source.entryId);
      if (!found.ok) {
        const { operationId } = registry.start("readSubmoduleChange", request.requestId);
        return void registry.apply(operationId, { type: "invalid-approval", code: found.code });
      }
      const ids = workspaceIds(found.entry);
      if (ids === null) return reject(request.requestId, "INVALID_REQUEST");
      const path = new Uint8Array(Buffer.from(found.entry.pathBytes, "base64"));
      target = {
        path,
        ...ids,
        index: found.snapshot.indexEntries,
        ...(found.snapshot.indexCut ? { indexCut: true as const } : {}),
        ...(movedGitlink(found.entry.category, rawRecord(found.entry, path)) ? { moved: true as const } : {}),
      };
    } else {
      const ids = commitChanges.submoduleRecord(request.repositoryId, source.viewId, source.oid, source.parent, source.record);
      if ("refused" in ids) return reject(request.requestId, ids.refused);
      target = ids;
    }
    scheduleRead(request, (t) => submoduleReads.readSubmoduleChange({ ...t, workspace, installation }, target), inspectionReread(workspace), { result: "failed", code: "GIT_FAILED" }, "readSubmoduleChange");
  };

  // Feature 005 contract Δ3 `readSubmoduleWork`: the snapshot and the page decide at acceptance. Each page keeps its own 001 read deadline, so the finished targets stay.
  const readSubmoduleWork: Handler<"readSubmoduleWork"> = (request) => {
    const workspace = workspaceOf(request.repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    const found = reader.selection(request.repositoryId, request.repositoryGeneration, request.payload.snapshotId);
    if (!found.ok) {
      const { operationId } = registry.start("readSubmoduleWork", request.requestId);
      return void registry.apply(operationId, { type: "invalid-approval", code: found.code });
    }
    // `movedGitlink` accepts only an Unstaged record with mode 160000, so the other entries skip the record bytes.
    const moved = new Set(
      found.snapshot.entries.filter((e) => e.category === "unstaged" && e.modes?.includes("160000") && movedGitlink(e.category, rawRecord(e, Buffer.from(e.pathBytes, "base64")))).map((e) => e.pathBytes),
    );
    // Contract Δ3 "Pages": a page at or above the page count starts no Git process.
    const { page } = request.payload;
    if (page >= workPlan(found.snapshot, moved).pages) return reject(request.requestId, "INVALID_REQUEST");
    scheduleRead(request, (t) => submoduleReads.readSubmoduleWork({ ...t, workspace, installation }, found.snapshot, moved, page), inspectionReread(workspace), { result: "failed", code: "GIT_FAILED" }, "readSubmoduleWork");
  };

  // Feature 005 contract Δ3 `openSubmodule`, plan.md D11: the checks in the parent, then the 001 registration of the bound folder.
  // The top level of the discovery must be the bound folder (the `destination` of the registration).
  // Feature 027 spec Q3: a background fetch of the parent yields first. The checks then run again.
  const openSubmodule: Handler<"openSubmodule"> = (request) => {
    if (!registrations.has(request.payload.repositoryId)) return reject(request.requestId, "UNKNOWN_TARGET");
    void exclusion.yieldBackground((s) => s.repositoryId === request.payload.repositoryId).then(() => openSubmoduleNow(request));
  };
  const openSubmoduleNow: Handler<"openSubmodule"> = (request) => {
    const { repositoryId, bootstrapId, path } = request.payload;
    if (!registrations.has(repositoryId)) return reject(request.requestId, "UNKNOWN_TARGET");
    if (exclusion.holds(repositoryId)) return reject(request.requestId, "BUSY");
    const workspace = workspaceOf(repositoryId);
    const installation = installationOf(workspace);
    if (installation === null) return reject(request.requestId, gitCode());
    const { operationId, signal } = registry.start("openSubmodule", request.requestId);
    registry.apply(operationId, { type: "valid-read" });
    const finish = registrationEnd(operationId);
    const target = { operationId, bootstrapId, signal };
    const open = async (): Promise<RegistrationOutcome | SubmoduleRefusal> => {
      const refused = await checkSubmodule({ runner, trust, operationId, signal, workspace, installation }, path);
      if (refused !== null) return refused;
      const routed = await routeGit(target);
      if (!routed.ok) return routed;
      if (routed.wsl !== undefined) return submoduleOutcome(await registrations.registerWsl({ ...target, destination: routed.wsl.identityPath }, routed.wsl.git));
      if (!git?.ok) return { ok: false, code: gitCode() };
      return submoduleOutcome(await registrations.register({ ...target, installation: git.installation, destination: routed.path }));
    };
    open()
      .catch((error: unknown) => refusedRoute(error, signal))
      .then(finish, () => finish({ ok: false, code: "GIT_FAILED" }));
  };

  // `undefined`: a later task adds the handler. The request then gets SERVICE_UNAVAILABLE.
  const handlers: { [K in ServiceOperation]: Handler<K> | undefined } = {
    getEnvironment: (request) => {
      const { operationId } = registry.start("getEnvironment", request.requestId);
      registry.apply(operationId, { type: "valid-read" });
      registry.apply(operationId, { type: "read-complete", result: "succeeded" }, getEnvironment(handshake as Handshake, git));
    },
    chooseGit,
    chooseRepository: register,
    restoreWorkspace: register,
    readWorkspace,
    readEntries,
    openHistory,
    loadHistory: (request) => views.load(request),
    readHistoryRows: (request) => views.rows(request),
    searchHistory: (request) => views.search(request),
    resolveRevision,
    findHistoryRow: (request) => views.findRow(request),
    closeHistory: (request) => views.close(request),
    readRefs,
    readComparison,
    readTrust: (request) => {
      const workspace = workspaceOf(request.repositoryId);
      const installation = installationOf(workspace);
      if (installation === null) return reject(request.requestId, gitCode());
      scheduleRead(
        request,
        (t) => trust.readTrust({ ...t, workspace, installation }, workspace.generation),
        // ReadTrustResult `TrustListingFailed` names a file and an errno name. The re-read refusal names neither, so its response carries only the code.
        async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE" }),
        { result: "failed", code: "GIT_FAILED" },
      );
    },
    approveTrust: (request) => {
      const workspace = workspaceOf(request.repositoryId);
      trustOperation(
        request,
        () => null,
        (t) => trust.approveTrust({ ...t, workspace }, request.payload.action),
      );
    },
    revokeTrust: (request) => {
      const revoke = () => {
        if (!registrations.has(request.repositoryId)) return reject(request.requestId, "UNKNOWN_TARGET");
        const workspace = workspaceOf(request.repositoryId);
        trustOperation(
          request,
          // Feature 004 plan.md D12: Stop trusting is unavailable while a mutation of that common directory runs, because revocation never cancels running work.
          () => trust.acceptRevoke(workspace, request.payload.trustId) ?? (exclusion.running(workspace.commonIdentity).length > 0 ? "BUSY" : null),
          (t) => trust.revokeTrust({ ...t, workspace }),
        );
      };
      const workspace = workspaceOf(request.repositoryId);
      // Feature 027 spec Q3: a background fetch yields to an accepted Stop trusting. A user mutation still gives BUSY.
      if (trust.acceptRevoke(workspace, request.payload.trustId) !== null) return revoke();
      void exclusion.yieldBackground((s) => sameIdentity(s.commonIdentity, workspace.commonIdentity)).then(revoke);
    },
    applyHunk: (request) => {
      const workspace = workspaceOf(request.repositoryId);
      const installation = installationOf(workspace);
      if (installation === null) return reject(request.requestId, gitCode());
      publisher.applyHunk(request, workspace, installation);
    },
    applyFile: (request) => {
      const workspace = workspaceOf(request.repositoryId);
      const installation = installationOf(workspace);
      if (installation === null) return reject(request.requestId, gitCode());
      files.applyFile(request, workspace, installation);
    },
    reviewCommit,
    commit: (request) => {
      const workspace = workspaceOf(request.repositoryId);
      const installation = installationOf(workspace);
      if (installation === null) return reject(request.requestId, gitCode());
      committer.commit(request, workspace, installation);
    },
    reviewSubmodules,
    updateSubmodules: (request) => {
      const workspace = workspaceOf(request.repositoryId);
      const installation = installationOf(workspace);
      if (installation === null) return reject(request.requestId, gitCode());
      // Contract §12 "Update protocol" step 5: the probed version of the Git that runs the update selects the fallback remote rule.
      updater.updateSubmodules(request, workspace, installation, workspace.wsl !== undefined ? workspace.wsl.version : git?.ok ? git.installation.version : null);
    },
    cancel: (request) =>
      operationTarget(request, () => {
        const view = registry.cancel(request.payload.operationId);
        respond({ requestId: request.requestId, state: "succeeded", result: view });
      }),
    getOperation: (request) => operationTarget(request, (view) => respond({ requestId: request.requestId, state: "succeeded", result: view })),
    dismissRecoveryMarker,
    readTracking,
    reviewSync,
    sync: (request) => {
      const workspace = workspaceOf(request.repositoryId);
      const installation = installationOf(workspace);
      if (installation === null) return reject(request.requestId, gitCode());
      syncs.sync(request, workspace, installation);
    },
    clone: (request) => cloner.clone(request),
    connectInTerminal,
    readBranches,
    readWorktrees,
    readGitSettings,
    // Feature 004 contract Δ3: one read slot. An action without a registered handler gets SERVICE_UNAVAILABLE.
    reviewWorkbench: (request) => {
      const workspace = workspaceOf(request.repositoryId);
      const installation = installationOf(workspace);
      if (installation === null) return reject(request.requestId, gitCode());
      if (!workbench.handles(request.payload.action)) return reject(request.requestId, "SERVICE_UNAVAILABLE");
      if (request.repositoryGeneration !== workspace.generation) {
        const { operationId } = registry.start("reviewWorkbench", request.requestId);
        return void registry.apply(operationId, { type: "invalid-approval", code: "REPOSITORY_CHANGED" });
      }
      // Contract Δ3: a name such as `@` refuses before any Git process, so the refusal takes no read slot and no re-read.
      const refused = workbench.precheck(request.payload, workspace);
      if (refused !== null) {
        // Contract §9: SERVICE_UNAVAILABLE is always a `rejected` result.
        if (refused.refused === "INVALID_REQUEST" || refused.refused === "SERVICE_UNAVAILABLE") return reject(request.requestId, refused.refused);
        const { operationId } = registry.start("reviewWorkbench", request.requestId);
        registry.apply(operationId, { type: "valid-read" });
        return void registry.apply(operationId, { type: "read-complete", result: "failed", code: refused.refused }, refused.result);
      }
      scheduleRead(
        request,
        (t) => workbench.review({ ...t, installation, workspace, generation: request.repositoryGeneration }, request.payload),
        async (t) => ((await reader.recheck({ ...t, workspace })) === null ? null : { result: "failed", code: "REPOSITORY_UNAVAILABLE" }),
        { result: "failed", code: "GIT_FAILED" },
      );
    },
    runWorkbench: (request) => {
      const workspace = workspaceOf(request.repositoryId);
      const installation = installationOf(workspace);
      if (installation === null) return reject(request.requestId, gitCode());
      workbench.run(request, workspace, installation);
    },
    applyFiles: (request) => {
      const workspace = workspaceOf(request.repositoryId);
      const installation = installationOf(workspace);
      if (installation === null) return reject(request.requestId, gitCode());
      fileSets.applyFiles(request, workspace, installation);
    },
    openWorktree,
    revealPath,
    readCommitChanges,
    readCommitFile,
    readBlame,
    readIgnoreFile: readIgnore,
    previewIgnore,
    openSubmodule,
    readSubmoduleChange,
    readSubmoduleWork,
    listDictionaries: dictionaries?.listDictionaries,
    readDictionary: dictionaries?.readDictionary,
    downloadDictionary: dictionaries?.downloadDictionary,
    importDictionary: dictionaries?.importDictionary,
    removeDictionary: dictionaries?.removeDictionary,
    // Feature 013 contract Δ1. `repositoryId` sits in the payload.
    openDifftool: (request) => fileTool(request, (w, installation) => fileTools.openDifftool(request, w, installation)),
    openFile: (request) => fileTool(request, (w, installation) => fileTools.openFile(request, w, installation)),
    saveFiles: (request) => fileTool(request, (w, installation) => fileTools.saveFiles(request, w, installation)),
    // Feature 014 contract Δ1.
    readTree,
    readTreeFile,
    // Feature 015 contract Δ1.
    readStashes,
    // Feature 018 contract Δ4: only the shell sends this request, after its setting and build checks (plan.md D8).
    checkForUpdate: (request) => {
      const { operationId, signal } = registry.start("checkForUpdate", request.requestId);
      registry.apply(operationId, { type: "valid-read" });
      const cancelled = () => registry.get(operationId)?.state === "cancel-requested";
      checkUpdate(request.payload, fetch, undefined, signal).then(
        (result) => (cancelled() ? registry.apply(operationId, { type: "processes-stopped" }) : registry.apply(operationId, { type: "read-complete", result: "succeeded" }, result)),
        // Contract §9 gives no code for a check that throws. STATE_UNKNOWN keeps the operation from staying `running`.
        () => (cancelled() ? registry.apply(operationId, { type: "processes-stopped" }) : registry.apply(operationId, { type: "read-complete", result: "failed", code: "STATE_UNKNOWN" })),
      );
    },
    // Feature 018 contract Δ1: the command log is app memory. No Git process runs.
    readCommandLog: (request) => {
      const { operationId } = registry.start("readCommandLog", request.requestId);
      registry.apply(operationId, { type: "valid-read" });
      registry.apply(operationId, { type: "read-complete", result: "succeeded" }, commandLog.read(request.payload.after));
    },
    clearCommandLog: (request) => {
      const { operationId } = registry.start("clearCommandLog", request.requestId);
      registry.apply(operationId, { type: "valid-read" });
      commandLog.clear();
      registry.apply(operationId, { type: "read-complete", result: "succeeded" }, { cleared: true });
    },
    openTerminal,
    openRepositoryFolder: (request) => {
      const folder = openFolderOf(workspaceOf(request.repositoryId));
      openTool(request, folder, () => runner.openFolder({ folder }));
    },
    readCommitIdentity,
    readEarlierMessages,
    readCommitTemplate,
    readFixupTarget,
    readBisect,
    readRebaseRange,
    listRemotes,
    // Feature 027 contract Δ1.
    setBackgroundTarget,
    // Feature 026 contract Δ1, Δ2.
    searchFiles,
    readWorkingFile,
    readCompareChanges,
    // Feature 018 contract Δ1.
    reviewPullRequest,
  };

  function receiveHandshake(frame: Fields) {
    const body = frame.handshake;
    const reply = (handshake: Fields) => writer.write({ kind: "handshake", handshake });
    if (sessionId !== null) return reply({ code: "INVALID_REQUEST" });
    const version = isObject(body) && Object.hasOwn(body, "version") && (body.version !== 1 || hasFractionOrExponent(body, "version"));
    const parsed = Handshake.safeParse(body);
    if (Object.keys(frame).length === 2 && !version && parsed.success) {
      handshake = parsed.data;
      trust.loadRecords(handshake.trustRecords);
      recovery.load(handshake);
      sessionId = crypto.randomUUID();
      reply({ sessionId });
      const saved = handshake.savedGit;
      if (!saved) return;
      // Contract §6 "Context rules": the startup `gitProbe` context has no public operation.
      const operationId = crypto.randomUUID();
      startup = [];
      let settled = false;
      const settle = (result: GitProbeResult) => {
        // A registration that ends after the deadline binds an ID that no service state owns.
        if (settled) return void (result.ok && runner.release({ gitInstallationId: result.installation.gitInstallationId }));
        settled = true;
        clearTimeout(timer);
        git = result;
        runner.closeJob(operationId);
        const waiting = startup ?? [];
        startup = null;
        for (const next of waiting) next();
      };
      const timer = setTimeout(() => settle(failure("DEADLINE")), startupDeadlineMs);
      revalidateSavedGit(runner, saved, operationId).then(settle, (error) => settle(failure(error instanceof RunnerRefusal ? error.code : "GIT_FAILED")));
      return;
    }
    reply({ code: version ? "PROTOCOL_VERSION" : "INVALID_REQUEST" });
    fail();
  }

  function receivePublic(frame: Fields, size: number) {
    const requestId = requestIdOf(frame.request);
    if (sessionId === null) return reject(requestId, "SERVICE_UNAVAILABLE");
    if (size > PUBLIC_FRAME_BODY_BYTES) return reject(null, "FRAME_LIMIT");
    if (!claim(requestId) || Object.keys(frame).length !== 2 || !Object.hasOwn(frame, "request")) return reject(requestId, "INVALID_REQUEST");
    const checked = validateRequest(frame.request, "service");
    if (!checked.ok) return reject(requestId, checked.code as ErrorCode);
    const request = checked.request;
    const echo = { operation: request.operation, ...("repositoryGeneration" in request && request.repositoryGeneration !== undefined ? { repositoryGeneration: request.repositoryGeneration } : {}), ...("selectionId" in request ? { selectionId: request.selectionId } : {}) };
    if (request.operation === "readWorkspace" || "repositoryGeneration" in echo || "selectionId" in echo) echoes.set(request.requestId, echo);
    if (request.sessionId !== sessionId) return reject(requestId, "UNKNOWN_TARGET");
    // Feature 003 `connectInTerminal` names no repository for a clone target.
    if ("repositoryId" in request && request.repositoryId !== undefined && !registrations.has(request.repositoryId)) return reject(requestId, "UNKNOWN_TARGET");
    const handler = handlers[request.operation] as Handler<ServiceOperation> | undefined;
    if (!handler) return reject(requestId, "SERVICE_UNAVAILABLE");
    handler(request as never);
  }

  return {
    receive(incoming: Incoming): void {
      if (incoming.type === "oversize") return reject(null, "FRAME_LIMIT");
      const decoded = decodeStrictJson(incoming.body);
      if (!decoded.ok) return reject(plainRequestId(incoming.body), "INVALID_REQUEST");
      const frame = decoded.value;
      // Feature 027 contract Δ3: `signal` is not a FRAME_KINDS member, so the service writer never sends one.
      if (isObject(frame) && frame.kind === "signal") return receiveSignal(frame);
      if (!isObject(frame) || !isFrameKind(frame.kind)) {
        const requestId = isObject(frame) ? requestIdOf(frame.request) : null;
        if (sessionId !== null) claim(requestId);
        return reject(requestId, "INVALID_REQUEST");
      }
      if (frame.kind === "handshake") return receiveHandshake(frame);
      if (frame.kind === "public") {
        const size = incoming.body.length;
        if (!startup) return receivePublic(frame, size);
        // A held oversize frame keeps only its answer, not its decoded body.
        if (size > PUBLIC_FRAME_BODY_BYTES) return void (startup.length < STARTUP_FRAMES ? startup.push(() => reject(null, "FRAME_LIMIT")) : reject(null, "FRAME_LIMIT"));
        if (startup.length < STARTUP_FRAMES) return void startup.push(() => receivePublic(frame, size));
        const requestId = requestIdOf(frame.request);
        return reject(requestId, claim(requestId) ? "SERVICE_UNAVAILABLE" : "INVALID_REQUEST");
      }
      if (!runner.receive(frame as Frame)) reject(null, "INVALID_REQUEST");
    },
    get sessionId() {
      return sessionId;
    },
    get handshake() {
      return handshake;
    },
    registry,
    log,
    // Test view of the schedule. Production reaches it through `setBackgroundTarget` and the `signal` frame (contract Δ1 to Δ3).
    background: schedule === undefined ? undefined : { configure: schedule.configure, setTarget: schedule.setTarget, windowShown: schedule.windowShown, get entry() { return schedule.entry; } },
    // Stops every watcher. The service process needs no call, because its exit ends them.
    close(): void {
      for (const stop of watchers.values()) stop();
      watchers.clear();
    },
  };
}
