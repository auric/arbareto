// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 003 contract Δ3 `reviewSync` reads 1 to 9, data-model §2 and §3, and plan.md D3 to D7.
// `sync` runs the same reads again with the bound payload (contract Δ3 `sync` step 2). No read contacts a remote.

import { stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { FileFact } from "../contracts/channel";
import type { ServiceRequest } from "../contracts/envelope";
import type { ErrorCode, SyncUnavailableReason, WorkbenchUnavailableReason } from "../contracts/errors";
import { DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, MERGE_CHECK_DEADLINE_MS, REBASE_STATE_LINE_BYTES, STATUS_LISTING_BYTES, STATUS_LISTING_RECORDS, SYNC_LEASE_COMMITS, SYNC_REBASE_TODO_BYTES, SYNC_REFS_BYTES, SYNC_REFS_RECORDS, SYNC_REMOTES, WINDOWS_COMMAND_LINE_UNITS } from "../contracts/limits";
import { NATIVE, PATH_RULES } from "../contracts/native-path";
import { buildRemedyCommand } from "../contracts/remedy-command";
import { redactUrlUserInfo } from "../contracts/submodules";
import { wslIdentityPath } from "../contracts/wsl-route";
import type { Approvals } from "./approvals";
import { batchCommandArgs, indexEntryArgs, isObjectId, isRefName, isTagRef, type ObjectFormat } from "./commands";
import { createCollector, firstEnd, isChannelPath, isDeadlineStop, settleSteps, stepUnits, type GitRunner, type WslRunner } from "./git-runner";
import { captureHead, sharedListing, type HistoryReaderOptions, type ReadHistoryTarget } from "./history";
import { objectStream } from "./history-view";
import { isStop, settled, stepOf, type Fact, type Failure, type ObserveContext, type Stop } from "./hunk-publish";
import { ignoredPlan, inTheWayCheck, mergeCheck, NONE_IGNORED, replacedCheck, type Ignored } from "./in-the-way";
import { isMissing, latin1 } from "./read-steps";
import { markerPlan, messagesWait, pendingAutostash, planFor, readBounded, stopKind, type PlanMeta, type StopKind } from "./rebase-state";
import { utf8Commits } from "./commit";
import { deletePayloadValid, observeRemoteDelete } from "./remote-delete";
import { observeTagSync, type TagFacts } from "./tag-sync";
import type { Head, OperationState } from "./snapshot";
import { parseIndexListing, type WorkspaceReader } from "./status";
import { GITLINK, IN_THE_WAY_PATHS, pathFacts } from "./switch-check";
import { attributeFilesArgs, attributesStatusArgs, commitParentsArgs, conflictEditsArgs, fetchUrlArgs, fileHashesArgs, gitPathArgs, indexChangesArgs, indexStageArgs, leaseCommitsArgs, leaseCountArgs, lsRemoteUrlArgs, mergeBasesArgs, mergeProgramsArgs, pushRecordArgs, pushUrlArgs, rebaseHeadArgs, rebaseHeadExistsArgs, remoteListArgs, restoredPathsArgs, stdinConfigArgs, stepAgainArgs, stopStatusArgs, syncRefsArgs, worktreeChangesArgs, type IntegrationKind, type StopHead } from "./sync-commands";
import { autoSetupRemote, decidePull, decidePushDestination, defaultRemote, hasNoUpstream, holdsExec, invalidRemoteValue, isFixedPathname, mergeFfEntry, mergesWithOrt, optionWords, parsePushRecord, parsePushUrls, parseRebaseHead, parseRevListCount, parseSequencerOptions, todoPicks, upstreamRebase, type PullDecision, type PushDestination } from "./sync-parsers";
import { count } from "./sync-integrate";
import { applyHooks, gitPathOnHost, parseMaybeBool, urlHelper, type ConfigEntry, type ListingOutcome } from "./trust";
import { autosquashNamesArgs, indexMatchArgs, rebaseStatusArgs } from "./workbench-commands";
import { parseTrackedStatus, statusRecords, unstagedRecords } from "./workbench-parsers";

// Feature 010 plan.md D6: the sync reads also take the marker facts of the reader, for the `sequence` refusal.
// Feature 023 plan.md D5: `rebasePlans` is `<launch directory>/rebase-plans`.
export type SyncContext = ObserveContext & { runner: GitRunner & Pick<WslRunner, "wslFiles">; reader: Pick<WorkspaceReader, "operationState" | "markers">; rebasePlans?: string };

export type ReviewPayload = Extract<ServiceRequest, { operation: "reviewSync" }>["payload"];
export type SyncAction = ReviewPayload["action"];

// Data-model §3. `url` is the unredacted push URL. It never leaves the service, except in a `terminal` request.
export interface BoundDestination {
  remote: string;
  ref: string;
  trackingRef: string | null;
  url: string;
  setUpstream: boolean;
  // Contract Δ3 Set upstream: true when a selected Set upstream also writes `branch.<name>.rebase`.
  upstreamRebase: boolean;
  // Feature 011 contract Δ3: a remote branch delete takes its destination from the remote-tracking ref.
  source: PushDestination["source"] | "panel" | "tracking-ref";
}

export interface Lease {
  trackingRef: string;
  expect: string;
  count: number;
  commits: { objectId: string; subject: string | null }[];
}

// Contract Δ3 read 7. `fingerprint` is the SHA-256 of the `ls-files --stage -z` listing. `unmerged` counts the paths with a stage above 0.
export interface IndexState {
  fingerprint: string;
  unmerged: number;
}

// Data-model §2: the values that `sync` reads again and compares.
export interface SyncBinding {
  payload: ReviewPayload;
  head: Head;
  operationState: OperationState;
  trust: { fingerprint: string; sync: boolean };
  remotes: string[];
  destination: BoundDestination | null;
  lease: Lease | null;
  // `pull` and `integrate`. `objectId` is null before a pull fetches the ref.
  upstream?: { ref: string; objectId: string | null };
  // `continue`.
  index?: IndexState;
  // `skip`: the `REBASE_HEAD` or `CHERRY_PICK_HEAD` commit.
  skippedCommit?: { objectId: string; subject: string | null };
  // Feature 017 T041: `cherry-picking` with the `sequencer` marker. Absent otherwise.
  sequence?: true;
  // Feature 017 contract Δ4: `abort` with `quit` in state `sequencer-active`, or in a rebase that `pendingAutostash` names.
  quit?: true;
  // `quit` of a rebase: the autostash that `git rebase --quit` puts into the stash list.
  autostash?: string;
  // Feature 017 contract Δ4, `skip` and `abort`: the byte paths of `discardedPaths`.
  discards?: string[];
  // Feature 010 FR-044 and feature 017 contract Δ4, `skip`, `abort`, and `continue`, and FR-027, `integrate`: the ignored files that the action replaces.
  ignoredReplaced?: number;
  // `integrate`: the digest of their paths.
  ignoredDigest?: string;
  // Feature 017 contract Δ4, `skip` and `continue`, and FR-027, `integrate`: no fact names all files that the steps write.
  laterUnchecked?: true;
  // Feature 017 research.md D-6, `skip` and `abort`: each path of `diff-files --name-only -z` with its file facts and digest.
  files?: { path: string; fact: FileFact }[];
  // `continue` and `skip` of a rebase or a sequence: the SHA-256 of `rebase-merge/git-rebase-todo` or `sequencer/todo`, or null without that file.
  todo?: string | null;
  // Feature 023 plan.md D9: the plan of an own rebase. The run uses the `rebase` policy with its ID. D8 decides with its branch and old tip.
  plan?: { id: string } & PlanMeta;
  // Feature 023 T026, `continue` and `skip` of a rebase: the plan.md D8 stop kind. Null: `amend` or `done` is unreadable.
  stop?: StopKind | null;
  // `pull` and `integrate`: the last value of each `MODE_KEYS` key. A key without an entry is absent.
  modeConfig?: Record<string, string | null>;
  // Feature 011 data-model §2, combined delete: the local branch facts. `worktrees` is the digest of the worktree listing.
  local?: { ref: string; oid: string; onlyHere: number; reflogKeeps: boolean; section: boolean; worktrees: string };
  // Feature 011 plan.md D8: `remote get-url --all` equals `remote get-url --push --all` byte for byte.
  sameUrl?: boolean;
  // Plan.md D5, force push with `sameUrl` false: the lease re-read may name the push URL. See `pushUrlReread`.
  urlReread?: boolean;
  // Feature 017 data-model §1: the tag of `push-tag` and `delete-remote-tag`. A remote tag delete leases on `tag.oid`.
  tag?: TagFacts;
}

export interface NeedsDestination {
  remotes: string[];
  prefill: { remote: string; ref: string } | null;
  setUpstream: boolean;
  // The panel names `branch.<name>.rebase` among the Set upstream keys when it is true (FR-016).
  upstreamRebase: boolean;
}

// `entries`: the configuration of the read, for the upstream values of a push and the URLs of a remedy.
export type Observation =
  | { binding: SyncBinding; entries: readonly ConfigEntry[] }
  | { panel: NeedsDestination; operationState: OperationState }
  // Feature 017 data-model §2: a tag review without a remote.
  | { choice: { tag: TagFacts; remotes: string[]; preselected: string | null } }
  // Feature 011 data-model §6: a combined delete refuses with a local branch reason, and `worktree` names the worktree of `other-worktree` and `head-unresolved`.
  // `remote` names the resolved remote of `default-branch` and `default-unknown`.
  | { refused: ErrorCode; reason?: SyncUnavailableReason | WorkbenchUnavailableReason | "SYNC_REMOTES"; unmerged?: number; remedy?: { text: string; command: string | null }; worktree?: string; operation?: "rebase" | "bisect"; remote?: string; way?: { paths: string[]; more: number } }
  | Stop
  | Failure;

export type Bound = Pick<SyncBinding, "remotes" | "destination" | "lease" | "upstream" | "index" | "skippedCommit" | "sequence" | "discards" | "ignoredReplaced" | "ignoredDigest" | "laterUnchecked" | "quit" | "autostash" | "files" | "todo" | "plan" | "stop" | "modeConfig" | "local" | "sameUrl" | "urlReread" | "tag">;

const HEADS = "refs/heads/";
const LF = 0x0a;
const exact = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const unavailable = (reason: SyncUnavailableReason): Observation => ({ refused: "SYNC_UNAVAILABLE", reason });

// Git's last-value rule. Undefined: no entry. Null: a key without `=`.
export function lastValue(entries: readonly ConfigEntry[], key: string): string | null | undefined {
  let value: string | null | undefined;
  for (const entry of entries) if (entry.key === key) value = entry.value;
  return value;
}

// O-4 and research R16 k: the last value over both names decides. Every value passed `invalidRemoteValue`.
const skipped = (entries: readonly ConfigEntry[], remote: string) => {
  const keys = [`remote.${remote}.skipfetchall`, `remote.${remote}.skipdefaultupdate`];
  let skip = false;
  for (const entry of entries) if (keys.includes(entry.key)) skip = parseMaybeBool(entry.value) === 1;
  return skip;
};

export const mirrored = (entries: readonly ConfigEntry[], remote: string) => {
  const value = lastValue(entries, `remote.${remote}.mirror`);
  return value !== undefined && parseMaybeBool(value) === 1;
};

// Feature 011 plan.md D8 "Lease gap" (research.md R8): transport-helper.c ignores an unsupported `option cas`, and remote-curl.c pushes
// `ftp://` and `ftps://` through dumb HTTP without the lease. `url` is the `remote get-url --push` output, so the URL rewrites apply.
export const pushesThroughHelper = (entries: readonly ConfigEntry[], remote: string, url: string): boolean =>
  urlHelper(url) !== null || url.startsWith("ftp://") || url.startsWith("ftps://") || entries.some((e) => e.key === `remote.${remote}.vcs`);

// A ref listing. `oids` holds the resolved object ID of each ref. `targets` holds the final target of each symbolic ref (`%(symref)`).
export interface RefListing {
  oids: Map<string, string>;
  targets: Map<string, string>;
}

// A copy for an expected listing.
export const copyRefs = (refs: RefListing): RefListing => ({ oids: new Map(refs.oids), targets: new Map(refs.targets) });

// Removes one ref from an expected listing.
export function dropRef(refs: RefListing, key: string): void {
  refs.oids.delete(key);
  refs.targets.delete(key);
}

// `for-each-ref --format=%(refname)%00%(objectname)%00%(symref)`: keys and targets are byte strings (`latin1`), so equal strings mean equal bytes.
export function parseRefListing(bytes: Uint8Array, objectFormat: ObjectFormat): RefListing | null {
  const text = Buffer.from(bytes).toString("latin1");
  const oids = new Map<string, string>();
  const targets = new Map<string, string>();
  if (text === "") return { oids, targets };
  if (!text.endsWith("\n")) return null;
  for (const line of text.slice(0, -1).split("\n")) {
    const fields = line.split("\0");
    if (fields.length !== 3 || !fields[0]!.startsWith("refs/") || !isObjectId(fields[1]!, objectFormat) || oids.has(fields[0]!)) return null;
    oids.set(fields[0]!, fields[1]!);
    if (fields[2] !== "") targets.set(fields[0]!, fields[2]!);
  }
  return { oids, targets };
}

// The listing key of a ref name that Git printed in UTF-8.
export const refKey = (name: string): string => Buffer.from(name, "utf8").toString("latin1");
// The display text of a listing key. Invalid UTF-8 shows replacement characters.
export const refText = (key: string): string => Buffer.from(key, "latin1").toString("utf8");

// Contract Δ3 `sync` step 4 and Δ5: at most 100,000 records and 32 MiB. `pattern` narrows the listing to one ref and the refs below it.
export async function listRefs(ctx: ObserveContext, pattern?: string): Promise<Fact<RefListing>> {
  if (pattern !== undefined && !isRefName(pattern)) return { code: "MALFORMED_GIT_OUTPUT" };
  const out = createCollector({ maxBytes: SYNC_REFS_BYTES, maxRecords: SYNC_REFS_RECORDS, separator: LF });
  const step = await stepOf(ctx, pattern === undefined ? syncRefsArgs() : [...syncRefsArgs(), pattern], out);
  if (!("exit" in step)) return step;
  if (out.limited) return { code: "OUTPUT_LIMIT", reason: out.records > SYNC_REFS_RECORDS ? "SYNC_REFS_RECORDS" : "SYNC_REFS_BYTES" };
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const refs = parseRefListing(out.take(), ctx.workspace.objectFormat);
  return refs === null ? { code: "MALFORMED_GIT_OUTPUT" } : { value: refs };
}

// One read with bounded output. A nonzero exit gives GIT_FAILED.
export async function readOut(ctx: ObserveContext, args: string[], maxBytes: number, input?: Uint8Array): Promise<Fact<Uint8Array> | { limited: true }> {
  const out = createCollector({ maxBytes });
  const step = await stepOf(ctx, args, out, input);
  if (!("exit" in step)) return step;
  if (out.limited) return { limited: true };
  return step.exit.exitCode === 0 ? { value: out.take() } : { code: "GIT_FAILED" };
}

// Parallel reads of one review. Every read ends before the wave returns or throws (`settleSteps`).
// 001 contract §5 "Deadline outcomes": a deadline closes the Job of every sibling, so it decides before the checks in read order. `operationState` gives the string `deadline`.
export async function readWave<T extends readonly unknown[] | []>(work: T): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> } | Stop> {
  const ends = await settleSteps(work, isDeadlineStop);
  return ends.some((end) => isDeadlineStop(end) || end === "deadline") ? { stop: "deadline" } : ends;
}

// Contract Δ3 read 3 and Δ5 `SYNC_REMOTES`.
export async function remoteList(ctx: ObserveContext): Promise<Fact<string[]> | { refused: ErrorCode; reason?: "SYNC_REMOTES" }> {
  const out = createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, separator: LF });
  const step = await stepOf(ctx, remoteListArgs(), out);
  if (!("exit" in step)) return step;
  if (out.records > SYNC_REMOTES) return { refused: "OUTPUT_LIMIT", reason: "SYNC_REMOTES" };
  if (out.limited) return { refused: "OUTPUT_LIMIT" };
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const bytes = out.take();
  if (bytes.length === 0) return { value: [] };
  let text: string;
  try {
    text = exact.decode(bytes);
  } catch {
    return { code: "MALFORMED_GIT_OUTPUT" };
  }
  const names = text.endsWith("\n") ? text.slice(0, -1).split("\n") : null;
  return names === null || names.includes("") ? { code: "MALFORMED_GIT_OUTPUT" } : { value: names };
}

// Plan.md D5: the commits that the force push removes from the remote branch.
async function leaseOf(ctx: ObserveContext, trackingRef: string, head: string): Promise<Fact<Lease> | { refused: ErrorCode; reason?: SyncUnavailableReason }> {
  const objectFormat = ctx.workspace.objectFormat;
  const refs = await listRefs(ctx, trackingRef);
  if (!("value" in refs)) return refs;
  const expect = refs.value.oids.get(refKey(trackingRef));
  if (expect === undefined) return { refused: "SYNC_UNAVAILABLE", reason: "no-lease" };
  const commits = await commitsOf(ctx, leaseCountArgs(expect, head, objectFormat), leaseCommitsArgs(expect, head, objectFormat));
  return "value" in commits ? { value: { trackingRef, expect, ...commits.value } } : commits;
}

// Plan.md D5 and feature 011 plan.md D4 read 10: the count of a `rev-list` selection and its first SYNC_LEASE_COMMITS commits, with their subjects from `cat-file --batch-command -Z`.
export async function commitsOf(ctx: ObserveContext, countArgs: string[], listArgs: string[]): Promise<Fact<Pick<Lease, "count" | "commits">>> {
  const objectFormat = ctx.workspace.objectFormat;
  const reads = await readWave([readOut(ctx, countArgs, DIAGNOSTIC_RETAINED_BYTES_PER_STREAM), readOut(ctx, listArgs, DIAGNOSTIC_RETAINED_BYTES_PER_STREAM)]);
  if (isStop(reads)) return reads;
  const [counted, listed] = reads;
  if ("limited" in counted) return { code: "MALFORMED_GIT_OUTPUT" };
  if (!("value" in counted)) return counted;
  const count = parseRevListCount(counted.value);
  if ("limited" in listed) return { code: "MALFORMED_GIT_OUTPUT" };
  if (!("value" in listed)) return listed;
  const text = Buffer.from(listed.value).toString("latin1");
  const oids = text === "" ? [] : text.endsWith("\n") ? text.slice(0, -1).split("\n") : null;
  // Both reads take object IDs, so the list is the start of the counted set.
  if (count === null || oids === null || !oids.every((oid) => isObjectId(oid, objectFormat)) || oids.length !== Math.min(count, SYNC_LEASE_COMMITS)) return { code: "MALFORMED_GIT_OUTPUT" };
  if (oids.length === 0) return { value: { count, commits: [] } };
  const stream = objectStream(oids, objectFormat);
  const step = await stepOf(ctx, batchCommandArgs(), stream, new TextEncoder().encode(oids.map((oid) => `contents ${oid}\0`).join("")));
  if (!("exit" in step)) return step;
  const answers = stream.result();
  if (answers === "MALFORMED_GIT_OUTPUT") return { code: step.exit.exitCode !== 0 && !stream.limited ? "GIT_FAILED" : "MALFORMED_GIT_OUTPUT" };
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const commits: Lease["commits"] = [];
  for (const [i, answer] of answers.entries()) {
    if (answer === "missing") return { code: "OBJECT_MISSING" };
    // Contract Δ3 read 6: a commit object above HISTORY_COMMIT_OBJECT_BYTES gives `subject` null.
    commits.push({ objectId: oids[i]!, subject: answer === "large" ? null : answer.subject });
  }
  return { value: { count, commits } };
}

// git-ls-files(1) `--stage`: `<mode> SP <object> SP <stage> TAB <path>`.
const STAGE_RECORD = /^[0-7]{6} [0-9a-f]+ ([0-3])\t([\s\S]+)$/;

// Contract Δ3 read 7. The listing reads only the index, so it takes the status listing bounds.
export async function indexState(ctx: ObserveContext): Promise<Fact<IndexState>> {
  const out = createCollector({ maxBytes: STATUS_LISTING_BYTES, maxRecords: STATUS_LISTING_RECORDS, separator: 0x00 });
  const step = await stepOf(ctx, indexStageArgs(), out);
  if (!("exit" in step)) return step;
  if (out.limited) return { code: "OUTPUT_LIMIT", reason: out.records > STATUS_LISTING_RECORDS ? "STATUS_LISTING_RECORDS" : "STATUS_LISTING_BYTES" };
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const bytes = out.take();
  const text = Buffer.from(bytes).toString("latin1");
  if (text !== "" && !text.endsWith("\0")) return { code: "MALFORMED_GIT_OUTPUT" };
  const unmerged = new Set<string>();
  for (const record of text === "" ? [] : text.slice(0, -1).split("\0")) {
    const m = STAGE_RECORD.exec(record);
    if (m === null) return { code: "MALFORMED_GIT_OUTPUT" };
    if (m[1] !== "0") unmerged.add(m[2]!);
  }
  return { value: { fingerprint: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"), unmerged: unmerged.size } };
}

// Feature 010 contract Δ3: git-diff-index(1) `--quiet` exits 0 when the index equals `rev`, 1 when it differs. Another exit gives GIT_FAILED.
export async function indexMatches(ctx: ObserveContext, rev: string): Promise<Fact<boolean>> {
  const step = await stepOf(ctx, indexMatchArgs(rev, ctx.workspace.objectFormat), createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM }));
  if (!("exit" in step)) return step;
  return step.exit.exitCode === 0 ? { value: true } : step.exit.exitCode === 1 ? { value: false } : { code: "GIT_FAILED" };
}

// The OS fact of one Git-resolved path, as the 001 markers read it (status.ts `markerFacts`). Contract §11: a WSL path takes its UNC form.
export async function gitPathOf(ctx: ObserveContext, name: string): Promise<Fact<string>> {
  const out = createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM });
  const step = await stepOf(ctx, gitPathArgs(name), out);
  if (!("exit" in step)) return step;
  if (out.limited || step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  let text: string;
  try {
    text = exact.decode(out.take());
  } catch {
    return { code: "MALFORMED_GIT_OUTPUT" };
  }
  if (!text.endsWith("\n") || text.indexOf("\n") !== text.length - 1) return { code: "MALFORMED_GIT_OUTPUT" };
  const wsl = ctx.workspace.wsl;
  const path = wsl === undefined ? text.slice(0, -1) : wslIdentityPath(wsl.distro, text.slice(0, -1));
  return path === null || !isChannelPath(path) ? { code: "MALFORMED_GIT_OUTPUT" } : { value: path };
}

// The Git-resolved path of `name` when it exists, else null.
export async function gitPathFound(ctx: ObserveContext, name: string): Promise<Fact<string | null>> {
  const path = await gitPathOf(ctx, name);
  if (!("value" in path)) return path;
  try {
    await stat(path.value);
    return path;
  } catch (error) {
    return isMissing(error) ? { value: null } : { code: "GIT_FAILED" };
  }
}

export async function gitPathExists(ctx: ObserveContext, name: string): Promise<Fact<boolean>> {
  const path = await gitPathFound(ctx, name);
  return "value" in path ? { value: path.value !== null } : path;
}

// Plan.md D7: the todo of a merge-backend rebase or of a cherry-pick sequence. Null: no todo file, as for the apply backend. `exec`: an `exec` line remains.
// `unreadable`: the file cannot be read within the bound.
// `picks`: the commits that Git applies after this step. `mainline`: the recorded `-m`. `unchecked`: the state does not name each file that the later steps write.
interface Todo { digest: string | null; exec: boolean; picks: string[]; mainline: number | null; unchecked: boolean }
type TodoName = "rebase-merge/git-rebase-todo" | "sequencer/todo";
export async function todoFacts(ctx: ObserveContext, name: TodoName): Promise<Fact<Todo | { unreadable: true }>> {
  const path = await gitPathOf(ctx, name);
  if (!("value" in path)) return path;
  const state = dirname(path.value);
  const bytes = await readBounded(path.value, SYNC_REBASE_TODO_BYTES);
  if (bytes === "unreadable") return { value: { unreadable: true } };
  if (bytes === null) {
    // builtin/am.c: `next` is the number of the stopped patch, and `last` is the number of the last patch.
    const [next, last] = await Promise.all(["next", "last"].map((file) => readBounded(join(dirname(state), "rebase-apply", file), REBASE_STATE_LINE_BYTES)));
    const done = next instanceof Uint8Array && last instanceof Uint8Array && next.length > 0 && Buffer.from(next).equals(last);
    return { value: { digest: null, exec: false, picks: [], mainline: null, unchecked: !done } };
  }
  const { picks, other } = todoPicks(bytes);
  const facts = { digest: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"), exec: holdsExec(bytes), picks, mainline: null, unchecked: other };
  if (name !== "sequencer/todo") {
    // sequencer.c: Git writes these files only for a rebase with a strategy or a strategy option, which can write other files.
    const strategy = await Promise.all(["strategy", "strategy_opts"].map((file) => readBounded(join(state, file), SYNC_REBASE_TODO_BYTES)));
    return { value: { ...facts, unchecked: other || strategy.some((file) => file !== null) } };
  }
  // sequencer.c `sequencer_continue`: the first line of a cherry-pick todo is the stopped commit. A rebase moves that line to `done`.
  const rest = { ...facts, picks: picks.slice(1) };
  const saved = await readBounded(join(state, "opts"), REBASE_STATE_LINE_BYTES * 64);
  if (saved === null) return { value: rest };
  if (saved === "unreadable") return { value: { ...rest, unchecked: true } };
  const listed = await readOut(ctx, stdinConfigArgs(), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, saved);
  if ("stop" in listed) return listed;
  const options = "value" in listed ? parseSequencerOptions(listed.value) : null;
  return { value: options === null ? { ...rest, unchecked: true } : { ...rest, mainline: options.mainline, unchecked: other || options.other } };
}

// The SHA-256 of the todo after a step. A step that ends at another todo line changes it, also when both lines name one commit.
export async function todoDigest(ctx: ObserveContext, state: OperationState): Promise<Fact<string | null>> {
  const read = await todoFacts(ctx, state === "rebasing" ? "rebase-merge/git-rebase-todo" : "sequencer/todo");
  return !("value" in read) ? read : "unreadable" in read.value ? { code: "GIT_FAILED" } : { value: read.value.digest };
}

// Contract §4 "Quoting rule": the terminal command of a refused Continue or Skip. A WSL Git or no selected Git gives text only.
export const REBASE_EXEC_TEXT = "This rebase holds exec lines, and Git runs them as shell commands. Arbareto does not run them. Read the todo list, then continue in a terminal.";
export const REBASE_TODO_UNREADABLE_TEXT = "Arbareto cannot read the rebase todo list. Continue in a terminal.";
function terminalRemedy(ctx: ObserveContext, action: "continue" | "skip", text: string): { text: string; command: string | null } {
  const git = ctx.installation.selectedPath;
  if (git === null || ctx.workspace.wsl !== undefined) return { text, command: null };
  const built = buildRemedyCommand(`& {git} --no-lazy-fetch -C {root} rebase --${action}`, {
    git: { kind: "gitPath", text: git, form: "windows" },
    root: { kind: "worktreeRoot", text: ctx.workspace.worktreeRoot, form: "windows" },
  });
  return { text, command: built.command };
}

// git-show-ref(1) `--exists`: status 2 for a missing reference.
async function refPresent(ctx: ObserveContext, ref: StopHead | "AUTO_MERGE"): Promise<Fact<boolean>> {
  const exists = await stepOf(ctx, rebaseHeadExistsArgs(ref), createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM }));
  if (!("exit" in exists)) return exists;
  return exists.exit.exitCode === 0 ? { value: true } : exists.exit.exitCode === 2 ? { value: false } : { code: "GIT_FAILED" };
}

// Feature 017 contract Δ4 `stopCommits`: the commit at which a pick, a revert, or a rebase stopped. Null: Git names none, as at a `break` stop.
export async function stopCommit(ctx: ObserveContext, state: OperationState): Promise<Fact<string | null>> {
  const head: StopHead | null = state === "rebasing" ? "REBASE_HEAD" : state === "cherry-picking" ? "CHERRY_PICK_HEAD" : state === "reverting" ? "REVERT_HEAD" : null;
  return head === null ? { value: null } : stopOid(ctx, head);
}

async function stopOid(ctx: ObserveContext, head: StopHead): Promise<Fact<string | null>> {
  const exists = await refPresent(ctx, head);
  if (!("value" in exists)) return exists;
  if (!exists.value) return { value: null };
  const verified = await readOut(ctx, rebaseHeadArgs(head), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
  if ("limited" in verified) return { code: "MALFORMED_GIT_OUTPUT" };
  if (!("value" in verified)) return verified;
  const oid = parseRebaseHead(verified.value, ctx.workspace.objectFormat, head);
  return oid === null ? { code: "MALFORMED_GIT_OUTPUT" } : { value: oid };
}

// Contract Δ3 read 8: REBASE_HEAD names the commit at which the rebase stopped (gitrevisions(7)). The subject comes from the read 6 reader.
export async function rebaseHead(ctx: ObserveContext, head: StopHead = "REBASE_HEAD"): Promise<Fact<{ objectId: string; subject: string | null }> | { refused: ErrorCode; reason: SyncUnavailableReason }> {
  const objectFormat = ctx.workspace.objectFormat;
  const stop = await stopOid(ctx, head);
  if (!("value" in stop)) return stop;
  const oid = stop.value;
  if (oid === null) return { refused: "SYNC_UNAVAILABLE", reason: "no-skip-commit" };
  const stream = objectStream([oid], objectFormat);
  const step = await stepOf(ctx, batchCommandArgs(), stream, new TextEncoder().encode(`contents ${oid}\0`));
  if (!("exit" in step)) return step;
  const answers = stream.result();
  if (answers === "MALFORMED_GIT_OUTPUT") return { code: step.exit.exitCode !== 0 && !stream.limited ? "GIT_FAILED" : "MALFORMED_GIT_OUTPUT" };
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const answer = answers[0]!;
  if (answer === "missing") return { code: "OBJECT_MISSING" };
  return { value: { objectId: oid, subject: answer === "large" ? null : answer.subject } };
}

// Feature 010 plan.md D6: Abort and Continue also end a single cherry-pick or revert.
// Feature 017 plan.md D8: Skip also acts on a cherry-pick sequence.

// Feature 017 research.md D-6: Skip and Abort reset files, so the review binds the index and each changed working file.
// `hidden`: the changed assume-unchanged paths, which `diff-files` does not list.
async function localFiles(ctx: SyncContext, hidden: readonly string[]): Promise<Fact<{ index: IndexState; files: { path: string; fact: FileFact }[] }>> {
  const [index, listed] = await Promise.all([indexState(ctx), pathList(ctx, worktreeChangesArgs())]);
  if (!("value" in index)) return index;
  if (!("value" in listed)) return listed;
  const paths = [...new Set([...listed.value, ...hidden])];
  const facts = await pathFacts(ctx, paths, [], true);
  // Contract §6: the file facts channel carries no such path, so no fact can guard it.
  if ("refused" in facts) return { code: "UNSUPPORTED_REPOSITORY" };
  if (!("value" in facts)) return facts;
  return { value: { index: index.value, files: paths.map((path, i) => ({ path, fact: facts.value.facts[i]! })) } };
}

// NUL-ended paths of a `--name-only -z` listing.
async function pathList(ctx: ObserveContext, args: string[]): Promise<Fact<Set<string>>> {
  const out = await readOut(ctx, args, STATUS_LISTING_BYTES);
  if ("limited" in out) return { code: "OUTPUT_LIMIT" };
  if (!("value" in out)) return out;
  const text = latin1(out.value);
  if (text !== "" && !text.endsWith("\0")) return { code: "MALFORMED_GIT_OUTPUT" };
  return { value: new Set(text === "" ? [] : text.slice(0, -1).split("\0")) };
}

// The assume-unchanged entries whose working file differs from the index. `status` and `diff-files` hide them, and a hard reset, a rebase, and `git stash push` rewrite them. It keeps a skip-worktree entry.
// Only a regular file has a content that `hash-object` can compare, so each other entry counts as changed.
export async function hiddenChanges(ctx: ObserveContext): Promise<Fact<string[]>> {
  const out = await readOut(ctx, indexEntryArgs(), STATUS_LISTING_BYTES);
  if ("limited" in out) return { code: "OUTPUT_LIMIT" };
  if (!("value" in out)) return out;
  const listed = parseIndexListing(out.value, ctx.workspace.objectFormat);
  if (listed === null) return { code: "MALFORMED_GIT_OUTPUT" };
  const entries = listed.filter((e) => e.stage === 0 && e.assumeUnchanged && !e.skipWorktree && e.mode !== GITLINK).map((e) => ({ ...e, path: latin1(e.path) }));
  if (entries.length === 0) return { value: [] };
  const known = await pathFacts(ctx, entries.map((e) => e.path));
  if ("refused" in known) return { code: "UNSUPPORTED_REPOSITORY" };
  if (!("value" in known)) return known;
  const { facts } = known.value;
  if (facts.some((fact) => fact.kind === "error")) return { code: "GIT_FAILED" };
  // git-hash-object(1) reads one path in each line and unquotes a line that starts with a double quote.
  const comparable = entries.filter((e, i) => facts[i]!.kind === "file" && e.mode.startsWith("100") && !/^"|[\r\n]/.test(e.path));
  const same = new Set<string>();
  if (comparable.length > 0) {
    const hashed = await readOut(ctx, fileHashesArgs(), STATUS_LISTING_BYTES, Buffer.from(comparable.map((e) => `${e.path}\n`).join(""), "latin1"));
    if ("limited" in hashed) return { code: "OUTPUT_LIMIT" };
    if (!("value" in hashed)) return hashed;
    const oids = latin1(hashed.value).split("\n");
    if (oids.pop() !== "" || oids.length !== comparable.length || !oids.every((oid) => isObjectId(oid, ctx.workspace.objectFormat))) return { code: "MALFORMED_GIT_OUTPUT" };
    for (const [i, e] of comparable.entries()) if (oids[i] === e.oid) same.add(e.path);
  }
  return { value: entries.map((e) => e.path).filter((path) => !same.has(path)) };
}

// The commit whose tree Abort restores. Null: HEAD. `builtin/rebase.c` reads `orig-head` of both backends, and `sequencer.c` `sequencer_rollback` reads `sequencer/head`.
async function abortTarget(ctx: ObserveContext, state: OperationState, sequence: boolean): Promise<Fact<string | null>> {
  for (const name of state === "rebasing" ? ["rebase-merge/orig-head", "rebase-apply/orig-head"] : sequence ? ["sequencer/head"] : []) {
    const path = await gitPathOf(ctx, name);
    if (!("value" in path)) return path;
    const line = await readBounded(path.value, REBASE_STATE_LINE_BYTES);
    if (line === "unreadable") return { code: "GIT_FAILED" };
    if (line === null) continue;
    const oid = latin1(line).replace(/\n$/, "");
    return isObjectId(oid, ctx.workspace.objectFormat) ? { value: oid } : { code: "GIT_FAILED" };
  }
  // Without `sequencer/head`, Git resets to HEAD (`rollback_single_pick`). Without `orig-head`, no fact names the target of a rebase.
  return state === "rebasing" ? { code: "GIT_FAILED" } : { value: null };
}

// The `diff-tree --stdin` lines of the commits that Git applies next. Git compares a merge with its mainline, and without one it writes no file. Null: Git cannot name them.
async function laterCommits(ctx: ObserveContext, later: Pick<Todo, "picks" | "mainline">): Promise<Fact<Uint8Array | null>> {
  // `diff-tree --stdin` takes only full object IDs, and a sequencer todo holds short ones.
  const named = await readOut(ctx, commitParentsArgs(), STATUS_LISTING_BYTES, Buffer.from(later.picks.map((c) => `${c}\n`).join("")));
  if ("stop" in named) return named;
  if (!("value" in named)) return { value: null };
  const lines = latin1(named.value).split("\n").slice(0, -1).map((line) => {
    const [commit, ...parents] = line.split(" ");
    const base = parents.length > 1 && later.mainline !== null ? parents[later.mainline - 1] : undefined;
    return `${base === undefined ? commit : `${commit} ${base}`}\n`;
  });
  return { value: Buffer.from(lines.join("")) };
}

// Feature 010 FR-044: the reset of Skip and Abort replaces an ignored file at a path that it restores, and it deletes a repository in a folder. Git refuses an untracked file, or a hard reset deletes it.
// `reset`: the commit that the reset restores (null: HEAD), and the unmerged paths, whose files the reset replaces. `hard`: the reset of a rebase. Null: Continue, which resets nothing.
// `later`: the commits that Git applies after the step. `laterUnchecked`: no fact names all files that the step or they replace.
async function replacedFiles(ctx: ObserveContext, reset: { target: string | null; hard: boolean; unmerged: readonly string[] } | null, later: Pick<Todo, "picks" | "mainline" | "unchecked"> | null): Promise<Fact<{ ignoredReplaced?: number; laterUnchecked?: true }> | Observation> {
  const listing = (types: boolean) => (reset === null ? null : restoredPathsArgs(reset.target, reset.hard, types, ctx.workspace.objectFormat));
  const ended = (f: Exclude<Awaited<ReturnType<typeof replacedCheck>>, { value: unknown }>): Observation => {
    if (!("refused" in f)) return f;
    return f.refused === "UNTRACKED_IN_WAY" ? { refused: f.refused, way: f.result as unknown as { paths: string[]; more: number } } : { code: f.result?.reason === "limit" ? "OUTPUT_LIMIT" : "UNSUPPORTED_REPOSITORY" };
  };
  // The user has no other way out of a stop, so a bound of the check does not refuse Skip or Abort (010 FR-044).
  const bounded = (f: object) => reset !== null && (("code" in f && f.code === "OUTPUT_LIMIT") || ("result" in f && (f.result as { reason?: string }).reason === "limit"));
  let unchecked = later?.unchecked === true;
  const step = listing(false);
  const way = step === null ? { value: { ignored: 0 } } : await inTheWayCheck(ctx, [step], true);
  let ignored = 0;
  const over = bounded(way);
  if (over) unchecked = true;
  else if ("value" in way) ignored = way.value.ignored;
  else {
    // 010 FR-044: Git's own reset restores a tracked file whose stopped commit changed its case or its kind, so only a file that Git does not track, or a repository, refuses. `discards` names an edit, or Git refuses it.
    const own = "refused" in way && way.refused === "UNTRACKED_IN_WAY" ? await replacedCheck(ctx, listing(true), new Uint8Array(), reset!.unmerged) : way;
    if (!("value" in own)) return ended(way);
    if (own.value.sure.untracked !== null) return { refused: "UNTRACKED_IN_WAY", way: own.value.sure.untracked };
    if (own.value.sure.repositories !== null) return { refused: "UNTRACKED_IN_WAY", way: own.value.sure.repositories };
    ignored = own.value.sure.ignored;
  }
  const commits = later === null || later.picks.length === 0 ? { value: new Uint8Array() } : await laterCommits(ctx, later);
  if (!("value" in commits)) return commits;
  const check = commits.value === null ? null : await replacedCheck(ctx, over ? null : listing(true), commits.value, reset?.unmerged ?? []);
  if (check !== null && "value" in check) {
    const { sure, unsure } = check.value;
    if (sure.repositories !== null) return { refused: "UNTRACKED_IN_WAY", way: sure.repositories };
    ignored = sure.ignored;
    unchecked ||= sure.undecided || unsure.undecided || unsure.ignored > 0 || unsure.repositories !== null;
  } else {
    if (check !== null && !bounded(check) && (later === null || "stop" in check)) return ended(check);
    // A bound of the check must not refuse a step that Git can do.
    unchecked = true;
  }
  return { value: { ...(ignored === 0 ? {} : { ignoredReplaced: ignored }), ...(unchecked ? { laterUnchecked: true } : {}) } };
}

// True: no tree of `trees` holds one of `paths`, which are byte strings.
export async function absentIn(ctx: ObserveContext, trees: readonly string[], paths: readonly string[]): Promise<Fact<boolean>> {
  if (paths.length === 0) return { value: true };
  const names = trees.flatMap((tree) => paths.map((path) => `${latin1(Buffer.from(tree))}:${path}`));
  const read = await readOut(ctx, autosquashNamesArgs(), STATUS_LISTING_BYTES, Buffer.from(names.map((name) => `${name}\0`).join(""), "latin1"));
  if ("limited" in read) return { code: "OUTPUT_LIMIT" };
  // git-cat-file(1) BATCH OUTPUT: `<object> SP missing`.
  return "value" in read ? { value: latin1(read.value) === names.map((name) => `${name} missing\0`).join("") } : read;
}

// The tree that a merge, a cherry-pick, or a revert on HEAD gives, and its `<mode> <object> <stage> TAB <path>` entries of the conflicts. Null: Git cannot compute it.
async function stepTree(ctx: ObserveContext, args: string[], deadlineMs?: number): Promise<Fact<{ tree: string; entries: string[] } | null>> {
  const out = createCollector({ maxBytes: STATUS_LISTING_BYTES });
  const step = await stepOf(ctx, args, out, undefined, deadlineMs);
  if (!("exit" in step)) return step;
  if (out.limited) return { code: "OUTPUT_LIMIT" };
  // git-merge-tree(1) EXIT STATUS: 0 clean, 1 with conflicts. Another status gives no result.
  if (step.exit.exitCode !== 0 && step.exit.exitCode !== 1) return { value: null };
  const text = latin1(out.take());
  const [tree, ...entries] = text.split("\0").slice(0, -1);
  return text.endsWith("\0") && isObjectId(tree, ctx.workspace.objectFormat) ? { value: { tree, entries } } : { code: "MALFORMED_GIT_OUTPUT" };
}

// For a check that needs only the paths: a tree with each path that the merge writes. It runs no merge driver and no filter, because such a program can take any time. Null: no such read gives the paths, or it met its deadline.
// `ours`: the name of HEAD in the names of conflicts. `solvable`: a merge driver of the user can solve a conflict of `entries`.
type WrittenTree = Fact<{ tree: string; entries: string[]; solvable: boolean } | null>;
export async function writtenTree(ctx: ObserveContext, base: string | null, theirs: string, o: { ours?: string; noReplace?: boolean } = {}): Promise<WrittenTree> {
  // The deadline can end the step in the review and not in the run. The user approved the review without a tree, so the run keeps that answer.
  const key = `${base} ${theirs}`;
  if (ctx.noTree?.has(key)) return { value: null };
  const found = await computedTree(ctx, base, theirs, o);
  if ("value" in found && found.value === null) ctx.noTree?.add(key);
  return found;
}

// gitattributes(5) and attr.c `read_attr`: Git's merge reads each `.gitattributes` file from the disk, then from the index. `git merge-tree` reads no index, so a file that is only in the index needs the tree of HEAD.
async function computedTree(ctx: ObserveContext, base: string | null, theirs: string, o: { ours?: string; noReplace?: boolean }): Promise<WrittenTree> {
  const out = createCollector({ maxBytes: STATUS_LISTING_BYTES });
  const [read, listed] = await Promise.all([stepOf(ctx, mergeProgramsArgs(), out), readOut(ctx, attributeFilesArgs(), STATUS_LISTING_BYTES)]);
  // 001 contract §5 "Deadline outcomes": a read at its deadline closes the Job of the other read.
  if (isDeadlineStop(read) || isDeadlineStop(listed) || "limited" in listed) return { value: null };
  if (!("exit" in read)) return read;
  if (!("value" in listed)) return listed;
  if (out.limited || (read.exit.exitCode !== 0 && read.exit.exitCode !== 1)) return { value: null };
  // `<key> LF <value>`. A key without a value is true.
  const config = latin1(out.take()).split("\0").slice(0, -1).map((record) => record.split(/\n([^]*)/) as [string, string?]);
  const renormalize = config.findLast(([key]) => key === "merge.renormalize");
  const cleans = renormalize !== undefined && (renormalize[1] === undefined || parseMaybeBool(renormalize[1]) !== 0);
  const names = [...new Set(config.flatMap(([key]) => (key.startsWith("merge.") && key.endsWith(".driver") ? [key.slice("merge.".length, -".driver".length)] : [])))];
  // merge-ort.c `blob_unchanged`: with `merge.renormalize`, the bytes decide whether a deleted file stays.
  if (cleans && config.some(([key]) => key.startsWith("filter.") || key.endsWith(".driver"))) return { value: null };
  const attributes = latin1(listed.value).split("\0").slice(0, -1);
  const disk = await pathFacts(ctx, attributes.filter((record) => !record.startsWith("H ")).map((record) => record.slice(2)));
  if ("refused" in disk || isDeadlineStop(disk)) return { value: null };
  if (!("value" in disk)) return disk;
  const kinds = disk.value.facts.map((fact) => fact.kind);
  const gone = kinds.some((kind) => kind !== "file" && kind !== "directory");
  let args = stepAgainArgs(base, theirs, o);
  if (names.length > 0 || gone) {
    // git(1) `-c` ends a key at its first `=`.
    if (names.some((name) => name.includes("="))) return { value: null };
    let drivers: string[];
    try {
      drivers = names.map((name) => exact.decode(Buffer.from(name, "latin1")));
    } catch {
      return { value: null };
    }
    // Git merges several merge bases first. Their content decides the renames.
    const bases = base === null ? await readOut(ctx, mergeBasesArgs(theirs), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM) : null;
    if (bases !== null && "stop" in bases && !isDeadlineStop(bases)) return bases;
    if (bases !== null && (!("value" in bases) || latin1(bases.value).split("\n").length !== 2)) return { value: null };
    // A relative path of the user starts at the current folder. A tree holds only the exact name, and a hidden edit is on the disk only.
    const file = config.findLast(([key]) => key === "core.attributesfile");
    const plain = !config.some(([key]) => key === "attr.tree") && (file === undefined || isFixedPathname(file[1] ?? "", ctx.workspace.wsl === undefined ? NATIVE : PATH_RULES.posix)) && attributes.every((record) => /[ /]\.gitattributes$/.test(record)) && kinds.every((kind) => kind === "absent");
    let apart: string | null = null;
    const files = plain ? await readOut(ctx, attributesStatusArgs(), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM) : null;
    if (files !== null && "stop" in files && !isDeadlineStop(files)) return files;
    const records = files !== null && "value" in files ? latin1(files.value).split("\0").slice(0, -1) : null;
    if (records !== null && records.every((record) => record.endsWith("/"))) {
      // `? <folder>/` or `! <folder>/`. Its attributes file counts only for a path of a tree of the step.
      const folders = await absentIn(ctx, ["HEAD", theirs, base ?? latin1((bases as { value: Uint8Array }).value).trimEnd()], records.map((record) => record.slice(2, -1)));
      if (!("value" in folders) && !isDeadlineStop(folders)) return folders;
      if ("value" in folders && folders.value) apart = gitPathOnHost(ctx.workspace, ctx.workspace.gitDirectory);
    }
    if (apart === null && gone) return { value: null };
    args = stepAgainArgs(base, theirs, { ...o, drivers, apart });
    if (stepUnits(ctx, "read", args) > WINDOWS_COMMAND_LINE_UNITS) return { value: null };
  }
  const step = await stepTree(ctx, args, MERGE_CHECK_DEADLINE_MS);
  if (!("value" in step)) return isDeadlineStop(step) ? { value: null } : step;
  return { value: step.value === null ? null : { ...step.value, solvable: names.length > 0 } };
}

// Git's own work of the stopped step: the step once more on HEAD, as Git computes it without the index and the files. Null: Git cannot compute it.
// The computed step can differ from the real one, for example after `-X`. The caller then finds more local work, never less: it hides only content that Git makes from commits.
async function stepAgain(ctx: ObserveContext, base: string | null, theirs: string): Promise<Fact<{ differs: Set<string>; conflicts: Map<string, string[]> } | null>> {
  const again = await stepTree(ctx, stepAgainArgs(base, theirs));
  if (!("value" in again) || again.value === null) return again as Fact<null>;
  const { tree, entries } = again.value;
  // The fields `<m1> <m2> <m3> <h1> <h2> <h3>` of a `u` status record.
  const conflicts = new Map<string, string[]>();
  for (const entry of entries) {
    const m = /^([0-7]{6}) ([0-9a-f]+) ([123])\t([^]+)$/.exec(entry);
    if (m === null || !isObjectId(m[2]!, ctx.workspace.objectFormat)) return { code: "MALFORMED_GIT_OUTPUT" };
    const zero = "0".repeat(m[2]!.length);
    const stages = conflicts.get(m[4]!) ?? ["000000", "000000", "000000", zero, zero, zero];
    stages[Number(m[3]) - 1] = m[1]!;
    stages[Number(m[3]) + 2] = m[2]!;
    conflicts.set(m[4]!, stages);
  }
  const differs = await pathList(ctx, indexChangesArgs(tree, ctx.workspace.objectFormat));
  return "value" in differs ? { value: { differs: differs.value, conflicts } } : differs;
}

// No documented file names the mainline of a picked merge, so each of the two parents gives a step.
async function stepsAgain(ctx: ObserveContext, state: IntegrationKind) {
  const head = state === "rebasing" ? "REBASE_HEAD" : state === "reverting" ? "REVERT_HEAD" : "CHERRY_PICK_HEAD";
  const parents = [`${head}^1`, `${head}^2`];
  const steps = await Promise.all(state === "merging" ? [stepAgain(ctx, null, "MERGE_HEAD")] : parents.map((parent) => (state === "reverting" ? stepAgain(ctx, head, parent) : stepAgain(ctx, parent, head))));
  const end = firstEnd(steps.map((f) => ("value" in f ? null : f)), isDeadlineStop);
  return end ?? { value: steps.flatMap((f) => ("value" in f && f.value !== null ? [f.value] : [])) };
}

// The unmerged paths whose working file differs from the file that Git wrote with the conflict (gitrevisions(7) AUTO_MERGE). Null: no such tree.
async function handEdits(ctx: ObserveContext): Promise<Fact<Set<string> | null>> {
  const tree = await refPresent(ctx, "AUTO_MERGE");
  return !("value" in tree) ? tree : tree.value ? pathList(ctx, conflictEditsArgs()) : { value: null };
}

// Feature 017 contract Δ4: the tracked paths with the user's work that Skip or Abort discards, and the unmerged paths. A resolved conflict is the user's work.
// `reset --merge` of a merge, a cherry-pick, or a revert discards the staged changes (git-merge(1) `--abort`). It keeps an unstaged change, or Git refuses (git-reset(1)). A rebase discards both.
async function discardedPaths(ctx: ObserveContext, state: IntegrationKind): Promise<Fact<{ paths: string[]; unmerged: string[] }>> {
  const [out, edited] = await Promise.all([readOut(ctx, stopStatusArgs(), STATUS_LISTING_BYTES), handEdits(ctx)]);
  // 001 contract §5 "Deadline outcomes": a read at its deadline closes the Job of the other read.
  const end = firstEnd(["stop" in out ? out : null, "stop" in edited ? edited : null], isDeadlineStop);
  if (end !== null) return end;
  if ("limited" in out) return { code: "OUTPUT_LIMIT" };
  if (!("value" in out)) return out;
  const records = statusRecords(out.value, ctx.workspace.objectFormat, false);
  if (records === null) return { code: "MALFORMED_GIT_OUTPUT" };
  // Git leaves the working file equal to the index, so an unstaged change is always local work.
  const unstaged: string[] = [];
  const staged: string[] = [];
  // Each unmerged path with its stages, in the form of `stepAgain`.
  const unmerged = new Map<string, string>();
  for (const { kind, path, record } of records) {
    if (kind === "u") {
      const f = record.split(" ", 10);
      unmerged.set(path, [...f.slice(3, 6), ...f.slice(7, 10)].join(" "));
      continue;
    }
    const [, xy, , , mI, mW] = record.split(" ", 6) as [string, string, string, string, string, string];
    // A hard reset does not change the commit that a submodule folder has checked out.
    if (state === "rebasing" && xy[1] !== "." && !(mI === GITLINK && (mW === GITLINK || mW === "000000"))) unstaged.push(path);
    else if (xy[0] !== ".") staged.push(path);
  }
  if (staged.length === 0 && unmerged.size === 0) return { value: { paths: unstaged, unmerged: [] } };
  if (unmerged.size > 0 && !("value" in edited)) return edited;
  const byHand = "value" in edited ? edited.value : null;
  const steps = await stepsAgain(ctx, state);
  if (!("value" in steps)) return steps;
  const mine = [
    ...staged.filter((path) => steps.value.every((s) => s.differs.has(path) || s.conflicts.has(path))),
    // A conflict that the step does not give with the same stages comes from another command, such as `stash pop`.
    ...[...unmerged].filter(([path, stages]) => byHand === null || byHand.has(path) || steps.value.every((s) => s.conflicts.get(path)?.join(" ") !== stages)).map(([path]) => path),
  ];
  return { value: { paths: [...unstaged, ...mine], unmerged: [...unmerged.keys()] } };
}

// The 001 `sequencer` marker. Null: the marker gives no fact.
export async function sequencerMarker(ctx: SyncContext): Promise<Fact<boolean | null>> {
  const facts = await settled(ctx.signal, ctx.reader.markers(ctx));
  if (facts === "canceled" || facts === "deadline") return { stop: facts };
  if ("stop" in facts || "code" in facts) return facts;
  return "refused" in facts ? { code: facts.refused } : { value: facts.sequencer };
}

const STOPPED: readonly OperationState[] = ["merging", "rebasing", "cherry-picking", "reverting"];
const PICKS: readonly OperationState[] = ["cherry-picking", "reverting"];

async function boundStop(dir: string | null, unmerged: boolean): Promise<Pick<SyncBinding, "stop">> {
  if (dir === null) return {};
  const kind = await stopKind(dir, unmerged);
  return { stop: "value" in kind ? kind.value : null };
}

// Plan.md D7. The kind comes from the 001 markers. `unknown` (`rebase-apply/applying`, or a marker without a fact) gets no action.
// Every rebase stop offers Continue and Skip: builtin/rebase.c `init_basic_state` writes `rebase-merge/interactive` for every merge-backend rebase, so that file decides nothing.
async function observeConflictAction(ctx: SyncContext, action: "abort" | "continue" | "skip", quit: boolean, state: OperationState, entries: readonly ConfigEntry[], bound: (b: Bound) => Observation): Promise<Observation> {
  let none: { remotes: never[]; destination: null; lease: null; sequence?: true } = { remotes: [], destination: null, lease: null };
  if (state === "unknown") return unavailable("unknown-operation");
  // Feature 017 research.md G3: without CHERRY_PICK_HEAD and REVERT_HEAD, no documented fact names the kind of the sequence. Only `--quit` serves both kinds.
  if (quit && state !== "rebasing") return state === "sequencer-active" ? bound({ ...none, quit: true }) : unavailable("no-operation");
  if (!STOPPED.includes(state)) return unavailable("no-operation");
  if (action === "skip" && state !== "rebasing" && state !== "cherry-picking") return unavailable("not-rebasing");
  // Feature 010 plan.md D6: another tool started a sequence. Its Abort moves HEAD back, which the confirmation does not state.
  if (PICKS.includes(state)) {
    const sequencer = await sequencerMarker(ctx);
    if (!("value" in sequencer)) return sequencer;
    if (sequencer.value === null) return unavailable("unknown-operation");
    // Feature 017 plan.md D8: a revert sequence keeps the 010 refusal. Skip acts only on a sequence.
    if (sequencer.value && state === "reverting") return unavailable("sequence");
    if (!sequencer.value && action === "skip") return unavailable("not-rebasing");
    if (sequencer.value) none = { ...none, sequence: true };
  }
  // Feature 023 plan.md D9: an own rebase binds its plan. Without the plan, Continue and Skip refuse, and Abort works.
  let plan: Pick<SyncBinding, "plan"> = {};
  let rebaseDir: string | null = null;
  if (state === "rebasing") {
    const marker = await gitPathOf(ctx, "rebase-merge/arbareto-plan");
    if (!("value" in marker)) return marker;
    const pending = await pendingAutostash(dirname(marker.value), ctx.workspace.objectFormat);
    if (quit && !("value" in pending)) return pending;
    if ("value" in pending && pending.value !== null) return quit ? bound({ ...none, quit: true, autostash: pending.value }) : unavailable("no-operation");
    if (quit) return unavailable("no-operation");
    if (action !== "abort") rebaseDir = dirname(marker.value);
    const own = markerPlan(await readBounded(marker.value, REBASE_STATE_LINE_BYTES));
    // An unreadable marker gives no ownership fact, so Continue and Skip refuse. Abort needs no plan.
    if (!("value" in own) && action !== "abort") return own;
    const planId = "value" in own ? own.value : null;
    const meta = planId === null ? null : await planFor(ctx.rebasePlans, planId, ctx.workspace);
    if (planId !== null && meta !== null) plan = { plan: { id: planId, ...meta } };
    else if (planId !== null && action !== "abort") return unavailable("rebase-plan-missing");
    // Spec FR-033: Git gives each commit the label of `i18n.commitEncoding`, and the program writes UTF-8.
    if (plan.plan !== undefined && rebaseDir !== null && !utf8Commits(entries)) {
      const wait = await messagesWait(ctx.rebasePlans!, plan.plan.id, rebaseDir);
      if (!("value" in wait)) return wait;
      if (wait.value) return { refused: "COMMIT_ENCODING_UNSUPPORTED" };
    }
  }
  // Repository content is untrusted, so a remaining `exec` line refuses Continue and Skip. Abort runs no todo line.
  let todo: { todo: string | null } | Record<string, never> = {};
  let later: Todo | null = null;
  if (action !== "abort" && (state === "rebasing" || none.sequence === true)) {
    const read = await todoFacts(ctx, state === "rebasing" ? "rebase-merge/git-rebase-todo" : "sequencer/todo");
    if (!("value" in read)) return read;
    if ("unreadable" in read.value) return state !== "rebasing" ? { code: "GIT_FAILED" } : { refused: "SYNC_UNAVAILABLE", reason: "rebase-exec", remedy: terminalRemedy(ctx, action, REBASE_TODO_UNREADABLE_TEXT) };
    // Git runs no shell command of a cherry-pick todo.
    if (state === "rebasing" && read.value.exec) return { refused: "SYNC_UNAVAILABLE", reason: "rebase-exec", remedy: terminalRemedy(ctx, action, REBASE_EXEC_TEXT) };
    todo = { todo: read.value.digest };
    later = read.value;
  }
  if (action === "continue") {
    const index = await indexState(ctx);
    if (!("value" in index)) return index;
    if (index.value.unmerged > 0) return { refused: "CONFLICTED", unmerged: index.value.unmerged };
    // Feature 023 plan.md D9: Git's own rule refuses unstaged changes before it continues a rebase (research R8).
    if (state === "rebasing") {
      const unstaged = await trackedChanges(ctx, true);
      if (!("value" in unstaged)) return "reason" in unstaged ? { code: unstaged.code } : unstaged;
      if (unstaged.value) return unavailable("unstaged-changes");
    }
    // Feature 010 research.md R2 P6 and P13: Git stops again when the index equals HEAD (git-commit(1) `--allow-empty`).
    if (PICKS.includes(state)) {
      const same = await indexMatches(ctx, "HEAD");
      if (!("value" in same)) return same;
      if (same.value) return unavailable("nothing-to-commit");
    }
    const replaced = await replacedFiles(ctx, null, later);
    if (!("value" in replaced)) return replaced;
    return bound({ ...none, ...todo, ...plan, ...(await boundStop(rebaseDir, false)), index: index.value, ...replaced.value });
  }
  const hidden = state === "rebasing" ? await hiddenChanges(ctx) : { value: [] };
  if (!("value" in hidden)) return hidden;
  const [read, discards, skipped] = await Promise.all([localFiles(ctx, hidden.value), discardedPaths(ctx, state as IntegrationKind), action === "skip" ? rebaseHead(ctx, state === "rebasing" ? "REBASE_HEAD" : "CHERRY_PICK_HEAD") : null]);
  // 001 contract §5 "Deadline outcomes": a read at its deadline closes the Job of the other reads.
  if (!("value" in read) || !("value" in discards)) return firstEnd([read, discards, skipped !== null && "stop" in skipped ? skipped : null].map((f) => (f === null || "value" in f ? null : f)), isDeadlineStop)!;
  if (skipped !== null && !("value" in skipped)) return skipped;
  const target = action === "abort" ? await abortTarget(ctx, state, none.sequence === true) : { value: null };
  if (!("value" in target)) return target;
  const replaced = await replacedFiles(ctx, { target: target.value, hard: state === "rebasing", unmerged: discards.value.unmerged }, later);
  if (!("value" in replaced)) return replaced;
  const lost = [...new Set([...discards.value.paths, ...hidden.value])].sort();
  const guard = { ...read.value, ...(lost.length === 0 ? {} : { discards: lost }), ...replaced.value };
  return bound({ ...none, ...todo, ...plan, ...(await boundStop(rebaseDir, read.value.index.unmerged > 0)), ...guard, ...(skipped === null ? {} : { skippedCommit: skipped.value }) });
}

// Data-model §2 `modeConfig`: `decidePull` reads `pull.ff`, `branch.<name>.rebase`, and `pull.rebase`. Git's merge reads `merge.ff`.
const MODE_KEYS = (branch: string) => ["pull.ff", "pull.rebase", `branch.${branch}.rebase`, "merge.ff"];

// FR-027: what the integrate step of `d` replaces with no word. A rebase gets no check.
export async function pullCheck(ctx: ObserveContext, d: PullDecision, ahead: number, head: string, theirs: { ref: string; oid: string }, branch: string, entries: readonly ConfigEntry[]): Promise<Awaited<ReturnType<typeof mergeCheck>>> {
  if (d.kind !== "fast-forward" && d.kind !== "merge") return { value: NONE_IGNORED };
  // builtin/merge.c: without an option of the pull, `merge.ff` and `--no-ff` in `branch.<name>.mergeoptions` can ask for a real merge.
  const mergeOptions = `branch.${branch}.mergeoptions`;
  const own = parseMaybeBool(mergeFfEntry(entries)?.value ?? "true") === 0 || entries.some((e) => e.key === mergeOptions && optionWords(e.value).includes("--no-ff"));
  return mergeCheck(ctx, head, theirs, ahead === 0, d.kind === "fast-forward" || (ahead === 0 && (d.ff === "--ff" || (d.ff === null && !own))), mergesWithOrt(entries, mergeOptions));
}

// Plan.md D6 step 1 and data-model §6. 001 FR-016 delta: a merge or a rebase in progress refuses pull and integrate first.
async function observePull(ctx: ObserveContext, payload: Extract<ReviewPayload, { action: "pull" | "integrate" }>, f: { head: Head; state: OperationState; remotes: string[]; entries: readonly ConfigEntry[]; branch: string | null }, bound: (b: Bound) => Observation): Promise<Observation> {
  const { head, state, entries } = f;
  if (state !== "normal") return state === "unknown" ? unavailable("unknown-operation") : { refused: "OPERATION_IN_PROGRESS" };
  if (head.state === "unborn") return unavailable("unborn");
  if (head.state === "detached" || f.branch === null) return unavailable("detached");
  const branch = f.branch;
  const remote = lastValue(entries, `branch.${branch}.remote`);
  const merges = entries.filter((e) => e.key === `branch.${branch}.merge`).length;
  // remote.c `set_merge`: Git sets no upstream without both values.
  if (remote === undefined || merges === 0) return unavailable("no-upstream");
  if (remote === null) return unavailable("invalid-config");
  if (merges > 1) return unavailable("several-merge-refs");
  if (remote === ".") return unavailable("local-upstream");
  if (!f.remotes.includes(remote)) return unavailable("remote-missing");
  // builtin/pull.c `config_get_ff` and `config_get_rebase` stop Git's pull before its fetch. Behind 0 decides no mode, so only these refusals remain.
  const config = decidePull({ ahead: 0, behind: 0, branch, mode: payload.mode ?? null, config: entries });
  if (config.kind === "refused") return unavailable(config.reason);
  const recordOut = await readOut(ctx, pushRecordArgs(branch), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
  if ("limited" in recordOut) return { code: "OUTPUT_LIMIT" };
  if (!("value" in recordOut)) return recordOut;
  const record = parsePushRecord(recordOut.value, branch, ctx.workspace.objectFormat);
  if (record === null) return { code: "MALFORMED_GIT_OUTPUT" };
  if (record === "absent") return { code: "GIT_FAILED" };
  // No fetch refspec maps `branch.<name>.merge` to a remote-tracking ref.
  if (record.upstream === "") return unavailable("no-upstream");
  const refs = await listRefs(ctx, record.upstream);
  if (!("value" in refs)) return refs;
  const objectId = refs.value.oids.get(refKey(record.upstream)) ?? null;
  // A pull fetches the ref first. `integrate` has no fetch.
  if (objectId === null && payload.action === "integrate") return unavailable("upstream-gone");
  const modeConfig = Object.fromEntries(MODE_KEYS(branch).flatMap((key) => {
    const value = lastValue(entries, key);
    return value === undefined ? [] : [[key, value]];
  }));
  let replaced: Ignored = NONE_IGNORED;
  if (payload.action === "integrate") {
    const counts = await count(ctx, head.oid, objectId!);
    if (!("value" in counts)) return counts;
    const way = await pullCheck(ctx, decidePull({ ...counts.value, branch, mode: payload.mode ?? null, config: entries }), counts.value.ahead, head.oid, { ref: record.upstream, oid: objectId! }, branch, entries);
    if ("refused" in way) return { refused: way.refused, way: way.result as unknown as { paths: string[]; more: number } };
    if (!("value" in way)) return way;
    replaced = way.value;
  }
  return bound({ remotes: [remote], destination: null, lease: null, upstream: { ref: record.upstream, objectId }, modeConfig, ...ignoredPlan(replaced), ...(replaced.digest === "" ? {} : { ignoredDigest: replaced.digest }) });
}

// Contract Δ3 `reviewSync` reads 1 to 8. `list` gives the trust listing: shared or own for a review, own for `sync`.
export async function observeSync(ctx: SyncContext, payload: ReviewPayload, list: () => Promise<ListingOutcome>): Promise<Observation> {
  const { trust, workspace: w, installation, signal } = ctx;
  if (payload.action === "delete-remote-branch" && !deletePayloadValid(payload)) return { refused: "INVALID_REQUEST" };
  if ((payload.action === "push-tag" || payload.action === "delete-remote-tag") && !isTagRef(payload.ref)) return { refused: "INVALID_REQUEST" };
  const listed = await settled(signal, list());
  if (!("ok" in listed)) return listed;
  if (!listed.ok) return "stop" in listed ? { stop: listed.stop } : { code: listed.code };
  const { listing } = listed;
  const gate = trust.gate(w, listing, installation, "sync");
  if (gate !== null) return { refused: gate };
  const entries = listing.entries;
  // Research R16 m: Git stops `git remote` and every `%(upstream)` or `%(push)` read on such a value, so this check comes before read 3.
  if (invalidRemoteValue(entries)) return unavailable("invalid-config");

  // Reads 2 and 3 run together. The checks keep the read order, so the first failing check decides.
  const reads = await readWave([settled(signal, captureHead(ctx.runner, ctx)), settled(signal, ctx.reader.operationState(ctx, false)), remoteList(ctx)]);
  if (isStop(reads)) return reads;
  const [head, state, remotes] = reads;
  if (isStop(head) || "code" in head) return head;
  if ("failed" in head) return { code: head.failed };
  if (typeof state === "object") return "refused" in state ? { code: state.refused } : state;
  if (state === "canceled" || state === "deadline") return { stop: state };

  let sync = listing.approvalRequired.sync;
  if (!sync && applyHooks(listing)) {
    // builtin/rebase.c: without an option that selects a backend, `rebase.backend` equal to `apply` starts `git am`.
    if (payload.action === "pull" || payload.action === "integrate") sync = payload.mode !== "merge" && lastValue(entries, "rebase.backend") === "apply";
    else if (state === "rebasing" && (payload.action === "continue" || payload.action === "skip")) {
      const facts = await settled(signal, ctx.reader.markers(ctx));
      if (facts === "canceled" || facts === "deadline") return { stop: facts };
      if ("stop" in facts || "code" in facts) return facts;
      if ("refused" in facts) return { code: facts.refused };
      sync = facts["rebase-apply"] !== false;
    }
    const applyGate = trust.gate(w, { approvalRequired: { sync }, inputLimited: listing.inputLimited }, installation, "sync");
    if (applyGate !== null) return { refused: applyGate };
  }

  if (!("value" in remotes)) return remotes;
  const bound = (b: Bound): Observation => ({
    binding: { payload, head, operationState: state, trust: { fingerprint: listing.fingerprint, sync }, ...b },
    entries,
  });
  const branch = head.state !== "detached" && head.target.startsWith(HEADS) ? head.target.slice(HEADS.length) : null;

  if (payload.action === "fetch") {
    if (payload.remote !== undefined) return remotes.value.includes(payload.remote) ? bound({ remotes: [payload.remote], destination: null, lease: null }) : unavailable("remote-missing");
    // Plan.md D3: builtin/fetch.c without a remote takes `remote_get(NULL)`, so the default of `defaultRemote` applies, also on a detached HEAD.
    const configured = branch === null ? undefined : lastValue(entries, `branch.${branch}.remote`);
    if (configured === null) return unavailable("invalid-config");
    const remote = defaultRemote(configured, remotes.value);
    if (remote === ".") return unavailable("local-upstream");
    if (!remotes.value.includes(remote)) return unavailable("remote-missing");
    return bound({ remotes: [remote], destination: null, lease: null });
  }
  if (payload.action === "fetch-all") {
    if (remotes.value.length === 0) return unavailable("no-remotes");
    return bound({ remotes: remotes.value.filter((remote) => !skipped(entries, remote)), destination: null, lease: null });
  }
  if (payload.action === "abort" || payload.action === "continue" || payload.action === "skip") return observeConflictAction(ctx, payload.action, payload.action === "abort" && payload.quit === true, state, entries, bound);
  // A rebase in progress detaches HEAD, so an operation state refuses with its own code below.
  if ("expectBranch" in payload && payload.expectBranch !== undefined && state === "normal" && (head.state === "detached" || head.target !== payload.expectBranch)) return { refused: "STALE_REVIEW" };
  if (payload.action === "pull" || payload.action === "integrate") return observePull(ctx, payload, { head, state, remotes: remotes.value, entries, branch }, bound);
  if (payload.action === "delete-remote-branch") return observeRemoteDelete(ctx, payload, { head, state, remotes: remotes.value, entries }, bound);
  // Feature 022 contract Δ3 `prune-check`: a remote that `git remote` names. The check runs in any operation state, as a fetch does.
  if (payload.action === "prune-check") return remotes.value.includes(payload.remote) ? bound({ remotes: [payload.remote], destination: null, lease: null }) : unavailable("remote-missing");
  if (payload.action === "push-tag" || payload.action === "delete-remote-tag") return observeTagSync(ctx, payload, { head, state, remotes: remotes.value, entries }, bound);

  if (head.state === "unborn") return unavailable("unborn");
  if (head.state === "detached" || branch === null) return unavailable("detached");
  if (state !== "normal") return state === "unknown" ? unavailable("unknown-operation") : { refused: "OPERATION_IN_PROGRESS" };
  const recordOut = await readOut(ctx, pushRecordArgs(branch), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
  if ("limited" in recordOut) return { code: "OUTPUT_LIMIT" };
  if (!("value" in recordOut)) return recordOut;
  const record = parsePushRecord(recordOut.value, branch, w.objectFormat);
  if (record === null) return { code: "MALFORMED_GIT_OUTPUT" };
  // HEAD names this branch, so a missing record means that it changed during the review.
  if (record === "absent") return { code: "GIT_FAILED" };
  // Contract Δ3 Set upstream. Git refuses such an entry in every command, so it cannot reach a push.
  const rebase = upstreamRebase(entries);
  if (rebase === null) return unavailable("invalid-config");
  // `git push` reads `push.autoSetupRemote` also for an explicit refspec.
  if (autoSetupRemote(entries) === null) return unavailable("invalid-config");

  let destination: Omit<BoundDestination, "url">;
  const choice = payload.action === "push" ? payload.destination : undefined;
  if (choice !== undefined) {
    const ref = `${HEADS}${choice.branch}`;
    if (!isRefName(ref)) return { refused: "INVALID_REQUEST" };
    if (!remotes.value.includes(choice.remote)) return unavailable("remote-missing");
    if (mirrored(entries, choice.remote)) return unavailable("mirror");
    destination = { remote: choice.remote, ref, trackingRef: null, setUpstream: choice.setUpstream, upstreamRebase: choice.setUpstream && rebase, source: "panel" };
  } else {
    const decision = decidePushDestination(record, remotes.value, entries);
    if (decision.kind === "refused") return unavailable(decision.reason);
    if (decision.kind === "panel" && payload.action === "force-push") {
      if (hasNoUpstream(entries, branch)) return unavailable("no-upstream");
      if (decision.prefill === null) return unavailable("no-push-destination");
      destination = { ...decision.prefill, setUpstream: false, upstreamRebase: false };
    } else if (decision.kind === "panel") {
      if (remotes.value.length === 0) return unavailable("no-remotes");
      const prefill = decision.prefill === null ? null : { remote: decision.prefill.remote, ref: decision.prefill.ref };
      return { panel: { remotes: remotes.value, prefill, setUpstream: record.upstream === "", upstreamRebase: rebase }, operationState: state };
    } else destination = { ...decision.destination, setUpstream: false, upstreamRebase: false };
  }

  // O-11: exactly one push URL.
  const urlOut = await readOut(ctx, pushUrlArgs(destination.remote), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
  if ("limited" in urlOut) return { code: "OUTPUT_LIMIT" };
  if (!("value" in urlOut)) return urlOut;
  const urls = parsePushUrls(urlOut.value);
  if (urls === null) return { code: "MALFORMED_GIT_OUTPUT" };
  if ("reason" in urls) return unavailable(urls.reason);

  let lease: Lease | null = null;
  if (payload.action === "force-push") {
    if (pushesThroughHelper(entries, destination.remote, urls.url)) return unavailable("remote-helper");
    // Plan.md D5: a destination without a tracking ref has no lease.
    if (destination.trackingRef === null) return unavailable(destination.source === "push-default-triangular" ? "push-remote-differs" : "no-lease");
    const read = await leaseOf(ctx, destination.trackingRef, head.oid);
    if (!("value" in read)) return read;
    lease = read.value;
    // Contract Δ9: the lease re-read names the remote when its fetch URL names the push URL byte for byte. Otherwise `pushUrlReread` decides.
    const fetchOut = await readOut(ctx, fetchUrlArgs(destination.remote), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
    if ("limited" in fetchOut) return { code: "OUTPUT_LIMIT" };
    if (!("value" in fetchOut)) return fetchOut;
    const sameUrl = Buffer.from(fetchOut.value).equals(Buffer.from(urlOut.value));
    if (sameUrl) return bound({ remotes: [destination.remote], destination: { ...destination, url: urls.url }, lease, sameUrl });
    const urlReread = await pushUrlReread(ctx, entries, urls.url, urlOut.value);
    if (typeof urlReread !== "boolean") return urlReread;
    return bound({ remotes: [destination.remote], destination: { ...destination, url: urls.url }, lease, sameUrl, urlReread });
  }
  return bound({ remotes: [destination.remote], destination: { ...destination, url: urls.url }, lease });
}

// Plan.md D5 and contract Δ3 "Lease re-read": true when `ls-remote <push URL>` reads the URL that the push used.
// `ls-remote` applies the `insteadOf` rules to a URL argument again.
// `pushUrls` is the `remote get-url --push --all` output of the one URL `url`.
// A URL with user information never goes into process arguments: other processes and diagnostics can read them.
// remote.c `remotes_remote_get_1`: a configured remote named as the URL gives `ls-remote <url>` its `remote.<url>.*` settings.
async function pushUrlReread(ctx: ObserveContext, entries: readonly ConfigEntry[], url: string, pushUrls: Uint8Array): Promise<boolean | Observation> {
  if (redactUrlUserInfo(url) !== url || entries.some((e) => e.key.startsWith(`remote.${url}.`))) return false;
  const out = await readOut(ctx, lsRemoteUrlArgs(url), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
  if ("limited" in out) return { code: "OUTPUT_LIMIT" };
  if (!("value" in out)) return out;
  return Buffer.from(out.value).equals(Buffer.from(pushUrls));
}

// Contract Δ3 `reviewSync` result: the data-model §2 fields for display. The URL shows without user information.
export function planOf(b: SyncBinding) {
  const d = b.destination;
  const p = b.payload;
  return {
    remotes: b.remotes,
    ...(b.upstream?.objectId == null ? {} : { upstream: { ref: b.upstream.ref, objectId: b.upstream.objectId } }),
    ...(d === null ? {} : { destination: { remote: d.remote, ref: d.ref, trackingRef: d.trackingRef, url: redactUrlUserInfo(d.url), setUpstream: d.setUpstream, upstreamRebase: d.upstreamRebase, source: d.source } }),
    ...(b.lease === null ? {} : { lease: b.lease }),
    ...(p.action === "pull" || p.action === "integrate" ? { mode: p.mode ?? null } : {}),
    ...operationStateOf(b.operationState),
    ...(b.skippedCommit === undefined ? {} : { skippedCommit: b.skippedCommit }),
    ...(b.sequence === undefined ? {} : { sequence: b.sequence }),
    ...(b.discards === undefined ? {} : { discards: { count: b.discards.length, paths: b.discards.slice(0, IN_THE_WAY_PATHS).map((path) => Buffer.from(path, "latin1").toString("utf8")) } }),
    ...(b.ignoredReplaced === undefined ? {} : { ignoredReplaced: b.ignoredReplaced }),
    ...(b.laterUnchecked === undefined ? {} : { laterUnchecked: b.laterUnchecked }),
    ...(b.quit === undefined ? {} : { quit: b.quit }),
    ...(b.local === undefined ? {} : { local: { ref: b.local.ref, oid: b.local.oid, reflogKeeps: b.local.reflogKeeps } }),
    ...(b.tag === undefined ? {} : { tag: b.tag }),
  };
}

const operationStateOf = (state: OperationState) => (STOPPED.includes(state) ? { operationState: state } : {});

// The read outcome forms of `session.ts`.
export type ReviewOutcome =
  | { result: "succeeded"; value: unknown }
  | { result: "failed"; code: ErrorCode; value?: unknown }
  | { result: "canceled" }
  | { result: "deadline" };

export interface SyncReviewerOptions extends Pick<HistoryReaderOptions, "listingTuple"> {
  runner: SyncContext["runner"];
  trust: ObserveContext["trust"];
  reader: SyncContext["reader"];
  approvals: Approvals;
  rebasePlans?: string;
}

export function createSyncReviewer(o: SyncReviewerOptions) {
  return {
    // Contract Δ3 `reviewSync`. A refusal issues no token.
    async reviewSync(t: ReadHistoryTarget, payload: ReviewPayload): Promise<ReviewOutcome> {
      const noTree = new Set<string>();
      const ctx: SyncContext = { noTree, runner: o.runner, trust: o.trust, reader: o.reader, operationId: t.operationId, signal: t.signal, workspace: t.workspace, installation: t.installation, ...(o.rebasePlans === undefined ? {} : { rebasePlans: o.rebasePlans }) };
      const observed = await observeSync(ctx, payload, () => sharedListing({ trust: o.trust, listingTuple: o.listingTuple }, t));
      if (isStop(observed)) return { result: observed.stop };
      if ("code" in observed) return { result: "failed", code: observed.code };
      if ("refused" in observed) {
        const value = {
          ...(observed.reason === undefined ? {} : { reason: observed.reason }),
          ...(observed.unmerged === undefined ? {} : { unmerged: observed.unmerged }),
          ...(observed.remedy === undefined ? {} : { remedy: observed.remedy }),
          ...(observed.worktree === undefined ? {} : { worktree: observed.worktree }),
          ...(observed.operation === undefined ? {} : { operation: observed.operation }),
          ...(observed.remote === undefined ? {} : { remote: observed.remote }),
          ...(observed.way === undefined ? {} : { reason: "untracked-in-way", paths: observed.way.paths, more: observed.way.more }),
        };
        return { result: "failed", code: observed.refused, ...(Object.keys(value).length === 0 ? {} : { value }) };
      }
      if ("panel" in observed) return { result: "succeeded", value: { action: payload.action, plan: { remotes: observed.panel.remotes, ...operationStateOf(observed.operationState), needsDestination: observed.panel } } };
      if ("choice" in observed) {
        const { tag, remotes, preselected } = observed.choice;
        return { result: "succeeded", value: { action: payload.action, plan: { remotes, tag, remoteChoice: { remotes, preselected } } } };
      }
      const syncReviewToken = crypto.randomUUID();
      o.approvals.issue({ kind: "sync", reviewToken: syncReviewToken, repositoryId: t.workspace.repositoryId, generation: t.generation, binding: observed.binding, noTree });
      return { result: "succeeded", value: { action: payload.action, plan: planOf(observed.binding), syncReviewToken } };
    },
  };
}

export type SyncReviewer = ReturnType<typeof createSyncReviewer>;

// Plan.md D6 and research.md R21 F14: Git refuses a rebase with a tracked change unless `--autostash`.
export async function trackedChanges(ctx: ObserveContext, unstagedOnly = false): Promise<Fact<boolean>> {
  const out = await readOut(ctx, rebaseStatusArgs(), STATUS_LISTING_BYTES);
  if ("limited" in out) return { code: "OUTPUT_LIMIT", reason: "STATUS_LISTING_BYTES" };
  if (!("value" in out)) return out;
  // Feature 023 plan.md D9 (research R8): Git's `has_unstaged_changes(r, 1)` counts the worktree column of changed records.
  const count = unstagedOnly ? unstagedRecords(out.value, ctx.workspace.objectFormat) : parseTrackedStatus(out.value, ctx.workspace.objectFormat)?.records ?? null;
  return count === null ? { code: "MALFORMED_GIT_OUTPUT" } : { value: count > 0 };
}
