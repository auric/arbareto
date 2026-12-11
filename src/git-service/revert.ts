// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 008 plan.md D2, D5a, D6, and D10: the review and run frame of `revert-lines`, `revert-files`, and `revert-unstaged`.
// No Git command writes a target file. Git writes only its own temporary file through `checkout-index --temp`, and the shell replaces each target.
// A fresh read decides every outcome. Plan.md D3 and D4: the unstaged and the staged `revert-lines`. Plan.md D5 and D7: `revert-files` with its index part.

import { isDefaultView } from "../contracts/diff-view";
import { DELETE_CONFIRMATION_PATHS, type ChangeEntry } from "../contracts/envelope";
import { VIEW_REFUSAL_REASONS, type ErrorCode, type WorkbenchUnavailableReason } from "../contracts/errors";
import { filterReason } from "../contracts/file-action";
import { GITLINK } from "../contracts/git-mode";
import {
  COMPARED_RAW_VERSION_BYTES,
  DIAGNOSTIC_RETAINED_BYTES_PER_STREAM,
  FILE_FACT_COMPONENT_UNITS,
  FILE_FACT_ENTRIES,
  MULTI_FILE_ACTION_FILES,
  MULTI_FILE_ATTRIBUTE_BYTES,
  MULTI_FILE_PROOF_CONCURRENCY,
  MUTATION_RAW_INDEX_BYTES,
  REVERT_FILE_BYTES,
  REVERT_PROGRESS_EVENTS_PER_SECOND,
  TRUST_DIGEST_FILE_BYTES,
} from "../contracts/limits";
import { NATIVE } from "../contracts/native-path";
import { compareKeys, treeKey } from "../contracts/tree-order";
import {
  attributeArgs,
  blameTreeArgs,
  blobArgs,
  blobFilterProofArgs,
  blobHashProofArgs,
  cachedAttributeArgs,
  cachedMergeAttributeArgs,
  checkoutTempArgs,
  indexListArgs,
  indexPathArgs,
  lineEndingPathArgs,
  mergeAttributeArgs,
  objectCheckArgs,
  OID_HEX,
  statusArgs,
} from "./commands";
import { treeRecords } from "./blame";
import { parsePatch, type PatchHunk } from "./diff-parser";
import { HUNK_REFUSAL_REASONS, hunkEligibility, IndexFormatError, rawIndexEntries, type RawIndexEntry } from "./eligibility";
import {
  createCollector,
  isDeadlineStop,
  RunnerRefusal,
  settleSteps,
  sizeDeadlineMs,
  stepUnits,
  unitBatches,
  type DeleteEntryReply,
  type FileDeleteExpected,
  type FileDeleteReply,
  type FileFact,
  type TempRemoveReply,
  type WalkStop,
  type WorkingReplaceReply,
  type WorkingReplaceRequest,
} from "./git-runner";
import { applyToContent } from "./hunk-candidate";
import { canonicalIndex, hunkApprovals, indexOf, indexSession, isStop, lingeringText, missingObject, prepareHunk, PROFILE_TEXTS, publishIndex, settled, stepOf, type Ending, type Fact, type Failure, type PrepareOptions, type PublicationSession, type Refusal, type Stop } from "./hunk-publish";
import { LOCKED_REMEDY } from "./index-lock";
import { subHunk } from "./line-patch";
import { firstOf, prepareFiles, stepDeadline, type Admitted, type FileItem } from "./multi-publish";
import { contextOf, latin1, readBounded, strictUtf8 } from "./read-steps";
import { unavailable, type Refused } from "./ref-facts";
import type { Workspace } from "./registration";
import { autocrlfOf, blobId, restoreEol, reverseLines } from "./revert-bytes";
import type { Head, LimitName } from "./snapshot";
import { policyOf } from "./status";
import { createStatusParser, statusCollector } from "./status-parser";
import { parseAttributes, parseEolListing, SUPPORT_ATTRIBUTES, SUPPORT_REASONS, type EolInfo, type SupportAttributes } from "./support";
import type { TrustListing } from "./trust";
import { HISTORY_MARKERS, registerWorkbenchAction, type Common, type HistoryAction, type Observation, type PayloadOf, type StepEnd, type WorkbenchContext, type WorkbenchRun } from "./workbench-review";
import { processEnd, wslIndexDigest } from "./wsl-files";

type Action = "revert-lines" | "revert-files" | "revert-unstaged";
export type Entry = { mode: string; oid: string };
export type Working = Exclude<WorkingReplaceRequest["facts"], "absent">;
type FileFactOf = Extract<FileFact, { kind: "file" }>;
// Feature 012 data-model §4 `write`: the smudged merge result that the run sends as `bytes`, and a permanent delete with its review fact.
type BytesWrite = { kind: "bytes"; oid: string; size: number; sha256: string };
type DeleteWrite = { kind: "delete"; expected: FileDeleteExpected };

// Data-model §3: one file of the plan. Feature 012 data-model §4: one path of a listing file, with `entryId` = "<fileId>".
export interface FilePlan {
  entryId: string;
  pathBytes: string;
  headEntry: Entry | "absent";
  indexEntry: Entry | "absent";
  newIndex: Entry | "remove" | "keep";
  working: Working | "absent";
  // For an absent target: the missing folder names below the deepest existing folder.
  folders: string[];
  // The index entry that `checkout-index --temp` writes, and its blob size from `cat-file --batch-check`.
  source: (Entry & { size: number }) | null;
  // Feature 012: a `bytes` or `delete` write, and never beside a `source`. Null: the `source` rule alone.
  write: BytesWrite | DeleteWrite | null;
  // Feature 012: the other path of a rename row. The status read of the index part keeps both paths in one process, so Git can pair a staged rename.
  pair?: string;
}

// Data-model §2. `runWorkbench` compares the whole bound again (plan.md D2).
export interface RevertBound {
  action: Action | HistoryAction;
  snapshotId: string;
  policyFingerprint: string;
  indexLock: "absent";
  // The raw index digest of an action with an index part (plan.md D5), else null.
  index: string | null;
  files: FilePlan[];
  attributes: { working: SupportAttributes; index: SupportAttributes }[];
  // `revert-lines` only (data-model §4). `bytes` holds the base64 new bytes that the run sends.
  line: { comparisonId: string; hunkId: string; lines: readonly number[] | null; eol: string; expectedBlobId: string; bytes: string; sha256: string } | null;
  // Feature 012 data-model §2: the History facts beside the 008 fields. The run reads none of them.
  history?: unknown;
}

export type Snapshot = Extract<ReturnType<WorkbenchContext["reader"]["selection"]>, { ok: true }>["snapshot"];
// A file of the review with its worktree-relative names. Null names: the path breaks the contract §6 component rule.
export type Candidate = { entry: ChangeEntry; path: Uint8Array; names: string[] | null };
export type FileReason = { pathBytes: string; reason: string };

// Contract Δ3 "Refusal value": the first 20 refused files in tree order. Data-model §9: a run result lists as many files.
const REFUSED_FILES = DELETE_CONFIRMATION_PATHS;
// Data-model §5: the first confirmation paths in tree order.
const CONFIRMATION_PATHS = 20;
const SYMLINK = "120000";
const ABSENT_MODE = "000000";
const PROGRESS_MS = 1000 / REVERT_PROGRESS_EVENTS_PER_SECOND;
// Research.md R8: the write keeps hidden, system, and not-content-indexed, and archive and normal are no compared fact.
// FILE_ATTRIBUTE_READONLY, _HIDDEN, _SYSTEM, _ARCHIVE, _NORMAL, _NOT_CONTENT_INDEXED, and _ENCRYPTED (Microsoft Learn "File Attribute Constants").
const READ_ONLY = 0x1;
const ENCRYPTED = 0x4000;
const KEPT_ATTRIBUTES = READ_ONLY | 0x2 | 0x4 | 0x20 | 0x80 | 0x2000 | ENCRYPTED;
// Research.md R7: the six conversion values. `diff` changes no bytes.
export const CONVERSION: readonly (keyof SupportAttributes)[] = ["text", "eol", "crlf", "ident", "filter", "working-tree-encoding"];
export const SUPPORT: readonly string[] = SUPPORT_REASONS;
// git-cat-file(1) BATCH OUTPUT: `<oid> SP <type> SP <size> LF`. A 64-digit object ID, a type of at most 6 letters, and a 64-bit size give 93 bytes.
const CHECK_LINE_BYTES = 93;
// Plan.md D5a step 2: `.merge_file_XXXXXX` of `mkstemp` (Git `entry.c`). A record holds the name, TAB, the path, and NUL.
const TEMP_NAME_UNITS = FILE_FACT_COMPONENT_UNITS;
export const STALE: Refused = { refused: "STALE_SELECTION" };
const NUL = Uint8Array.of(0);
const OID_LENGTH = { sha1: 40, sha256: 64 } as const;

export const unsupported = (reason: string): Refused => ({ refused: "UNSUPPORTED_COMPARISON", result: { reason } });
export const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
export const bytesOf = (base64: string) => new Uint8Array(Buffer.from(base64, "base64"));
export const b64 = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
export const sameEntry = (a: Entry | "absent", b: Entry | "absent") => (a === "absent" || b === "absent" ? a === b : a.mode === b.mode && a.oid === b.oid);
export const byTree = <T extends { path: Uint8Array }>(items: T[]) => items.map((item) => ({ item, key: treeKey(item.path) })).sort((a, b) => compareKeys(a.key, b.key)).map(({ item }) => item);

// The worktree-relative names of `path`, or null when one name breaks the contract §6 component rule that the shell `below` rule also applies.
export function namesOf(path: Uint8Array): string[] | null {
  let text: string;
  try {
    text = strictUtf8.decode(path);
  } catch {
    return null;
  }
  const names = text.split("/");
  return names.every((name) => name.length > 0 && name.length <= FILE_FACT_COMPONENT_UNITS && name.isWellFormed() && NATIVE.isComponent(name)) ? names : null;
}

export const nativePath = (w: Workspace, names: readonly string[]) => NATIVE.path.join(w.worktreeRoot, ...names);

// ---- Reads ----

// Contract §6 "File facts" in frames of 64 entries. A `stream` digest has no bound, so each fact holds its digest.
// Contract Δ11: `content` gives the bytes of one WSL file up to 1 MiB.
// Contract Δ3 `runWorkbench`: at most `lanes` frames at once. Their replies can arrive in any order.
export async function factsOf(ctx: WorkbenchContext, files: { root: "worktreeRoot" | "gitDirectory"; path: string[] }[], options: { digest: boolean; detail?: boolean; stream?: boolean; content?: boolean }, lanes = 1): Promise<Fact<FileFact[]>> {
  const replies: FileFact[][] = [];
  const stop = new AbortController();
  const signal = AbortSignal.any([ctx.signal, stop.signal]);
  const end = await firstOf(
    Math.ceil(files.length / FILE_FACT_ENTRIES),
    stop,
    async (k): Promise<Failure | Stop | null> => {
      const frame = files.slice(k * FILE_FACT_ENTRIES, (k + 1) * FILE_FACT_ENTRIES);
      let reply: FileFact[] | WalkStop;
      try {
        reply = await ctx.runner.fileFacts({ operationId: ctx.operationId, ...contextOf(ctx.workspace), digest: options.digest, files: frame, ...(options.detail ? { detail: true } : {}), ...(options.stream ? { stream: true } : {}), ...(options.content ? { content: true } : {}) }, signal);
      } catch (error) {
        if (error instanceof RunnerRefusal) return { code: error.code };
        throw error;
      }
      if (!Array.isArray(reply)) return reply;
      replies[k] = reply;
      return null;
    },
    lanes,
  );
  return end ?? { value: replies.flat() };
}

// Contract Δ3: the paths after `--` in batches within the command-line bound of contract §6.
export function pathBatches(ctx: WorkbenchContext, paths: readonly Uint8Array[], args: (texts: string[]) => string[]): string[][] | null {
  const units = (texts: string[]) => stepUnits({ operationId: ctx.operationId, workspace: ctx.workspace, installation: ctx.installation }, "read", args(texts));
  const batches = unitBatches(paths.map((path) => [strictUtf8.decode(path)]), units);
  return typeof batches === "number" ? null : batches;
}

// git-ls-files(1) `--stage -z`: `<mode> SP <object> SP <stage> TAB <file> NUL`. A literal pathspec also matches paths below a folder, so only exact paths count.
// `wholeIndex`: contracts Δ3 allows the whole-index read for the review and the reconcile reads only. The D5a batch reads stay batched.
export async function indexEntriesOf(ctx: WorkbenchContext, paths: readonly Uint8Array[], wholeIndex = false): Promise<Fact<Map<string, Entry>>> {
  const batches = pathBatches(ctx, paths, indexPathArgs);
  // A path above the command-line bound gives the reason `path` (as `applyFiles` does).
  if (batches === null) return { code: "WORKBENCH_UNAVAILABLE" };
  const wanted = new Set(paths.map(latin1));
  const header = new RegExp(`^([0-7]{6}) (${OID_HEX[ctx.workspace.objectFormat]}) ([0-3])$`);
  const entries = new Map<string, Entry>();
  // Contract Δ3 reads: paths of more than one batch take one whole-index read. Above MUTATION_RAW_INDEX_BYTES, the batches read them.
  const reads: (string[] | "whole")[] = wholeIndex && batches.length > 1 ? ["whole", ...batches] : batches;
  for (const read of reads) {
    const whole = read === "whole";
    const out = createCollector({ maxBytes: whole ? MUTATION_RAW_INDEX_BYTES : read.reduce((n, p) => n + Buffer.byteLength(p) * 2 + 128, 0) });
    const step = await stepOf(ctx, whole ? indexListArgs() : indexPathArgs(read), out);
    if (!("exit" in step)) return step;
    // Contract §6 `stop`: a read stops at its collector bound, so its exit code is null.
    if (whole && out.limited) continue;
    if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
    if (out.limited) return { code: "MALFORMED_GIT_OUTPUT" };
    const raw = out.take();
    for (let at = 0; at < raw.length; ) {
      const end = raw.indexOf(0, at);
      const tab = raw.indexOf(0x09, at);
      if (end < 0 || tab < 0 || tab > end) return { code: "MALFORMED_GIT_OUTPUT" };
      const m = header.exec(latin1(raw.subarray(at, tab)));
      if (m === null) return { code: "MALFORMED_GIT_OUTPUT" };
      const key = latin1(raw.subarray(tab + 1, end));
      at = end + 1;
      if (!wanted.has(key)) continue;
      // An entry above stage 0 makes the path conflicted, which the snapshot refuses first.
      if (m[3] !== "0" || entries.has(key)) return { code: "MALFORMED_GIT_OUTPUT" };
      entries.set(key, { mode: m[1]!, oid: m[2]! });
    }
    if (whole) break;
  }
  return { value: entries };
}

// `check-attr` of both directions for every path (research.md R7), with the bound of `applyFiles`.
export async function attributesOf<N extends string = keyof SupportAttributes>(ctx: WorkbenchContext, paths: readonly Uint8Array[], args: string[], names?: readonly N[]): Promise<Fact<Record<N, string>[]>> {
  const out = createCollector({ maxBytes: MULTI_FILE_ATTRIBUTE_BYTES });
  const step = await stepOf(ctx, args, out, Buffer.concat(paths.flatMap((p) => [p, NUL])));
  if (!("exit" in step)) return step;
  if (out.limited) return { code: "OUTPUT_LIMIT", reason: "MULTI_FILE_ATTRIBUTE_BYTES" };
  const parsed = step.exit.exitCode === 0 ? parseAttributes(out.take(), paths, names) : null;
  if (parsed === null) return { code: step.exit.exitCode === 0 ? "MALFORMED_GIT_OUTPUT" : "GIT_FAILED" };
  return { value: parsed };
}

// git-cat-file(1) `--batch-check`: one line per stdin object ID, in input order. `<oid> missing` names an absent object.
export async function blobSizes(ctx: WorkbenchContext, oids: readonly string[]): Promise<Fact<Map<string, number | "missing">>> {
  const unique = [...new Set(oids)];
  const sizes = new Map<string, number | "missing">();
  if (unique.length === 0) return { value: sizes };
  const out = createCollector({ maxBytes: unique.length * CHECK_LINE_BYTES });
  const step = await stepOf(ctx, objectCheckArgs(), out, Buffer.from(unique.map((oid) => `${oid}\n`).join("")));
  if (!("exit" in step)) return step;
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const text = latin1(out.take());
  const lines = text.endsWith("\n") ? text.slice(0, -1).split("\n") : null;
  if (out.limited || lines === null || lines.length !== unique.length) return { code: "MALFORMED_GIT_OUTPUT" };
  for (const [i, line] of lines.entries()) {
    const fields = line.split(" ");
    if (fields[0] !== unique[i]) return { code: "MALFORMED_GIT_OUTPUT" };
    if (fields.length === 2 && fields[1] === "missing") sizes.set(unique[i]!, "missing");
    else if (fields.length === 3 && fields[1] === "blob" && /^(?:0|[1-9][0-9]{0,15})$/.test(fields[2]!)) sizes.set(unique[i]!, Number(fields[2]));
    else return { code: "MALFORMED_GIT_OUTPUT" };
  }
  return { value: sizes };
}

// The raw digest of the canonical index (plan.md D5a steps 1 and 3). Null: no index file.
async function rawDigest(ctx: WorkbenchContext): Promise<Fact<string | null>> {
  if (ctx.workspace.wsl === undefined) {
    const read = await settled(ctx.signal, indexOf(ctx.workspace));
    return "value" in read ? { value: read.value.digest } : read;
  }
  const read = await settled(ctx.signal, wslIndexDigest(ctx));
  if (!("value" in read)) return read;
  const part = read.value.index;
  return part.kind === "digest" ? { value: part.sha256 } : part.kind === "absent" ? { value: null } : { code: "GIT_FAILED" };
}

// Plan.md D2 "Index lock": the fact of `index.lock` in the Git directory. A present lock refuses every revert with the 001 lock guidance.
export async function lockRefusal(ctx: WorkbenchContext): Promise<Refused | Failure | Stop | null> {
  const fact = await factsOf(ctx, [{ root: "gitDirectory", path: ["index.lock"] }], { digest: false });
  if (!("value" in fact)) return fact;
  const f = fact.value[0]!;
  if (f.kind === "absent") return null;
  if (f.kind === "error") return { code: "GIT_FAILED" };
  const w = ctx.workspace;
  const count = await ctx.runner.lingeringCount(ctx.operationId, w.commonDirectory).catch(() => null);
  return { refused: "LOCKED", result: { path: `${w.indexPath}.lock`, remedy: { text: `${LOCKED_REMEDY}${lingeringText(typeof count === "number" ? count : null, ctx.trust.currentTrustId(w) !== undefined)}` } } };
}

// ---- Review ----

// The 001 support reasons of a whole file from its status record (data-model §7). `sourceMode` is the mode that the write restores, or null without a write.
export function supportReason(c: Candidate, sourceMode: string | null): string | null {
  const e = c.entry;
  if (c.names === null) return "path";
  if (e.flags!.intentToAdd || e.flags!.assumeUnchanged || e.flags!.skipWorktree) return "index-flag";
  const modes = e.modes ?? [];
  if (e.submodule?.startsWith("S") === true || modes.includes(GITLINK)) return "submodule";
  if (e.xy?.includes("T") === true) return "type";
  if (modes.includes(SYMLINK)) return "symlink";
  if (e.score !== undefined || e.xy?.includes("R") === true || e.xy?.includes("C") === true) return "rename";
  // A mode change stays after a content write, because the write keeps the mode bits of the old file (spec FR-043).
  const workingMode = modes[2];
  if (sourceMode !== null && workingMode !== undefined && workingMode !== ABSENT_MODE && workingMode !== sourceMode) return "mode";
  return null;
}

// Plan.md D8, D9: the reasons of the target facts. A link at any component is no regular file. A folder gives the 001 support reason `type` (data-model §7).
export function factReason(fact: FileFact): string | null {
  if (fact.kind === "absent") return null;
  if (fact.kind === "directory") return "type";
  if (fact.kind !== "file") return fact.kind === "error" ? "unreadable" : "not-regular";
  // Spec Edge Cases "letter case": the 001 path rule. WSL names are case-sensitive, so a WSL fact has no `exactName`.
  if (fact.exactName === false) return "path";
  if (fact.links !== 1) return "hard-link";
  if (fact.attributes !== undefined) {
    if ((fact.attributes & READ_ONLY) !== 0) return "read-only";
    if ((fact.attributes & ENCRYPTED) !== 0) return "encrypted";
    if ((fact.attributes & ~KEPT_ATTRIBUTES) !== 0) return "file-attributes";
  }
  // WSL: the `detail` read takes the owner rule of the `replace` write (`st_uid == $>`), so both refuse the same file.
  if (fact.own === false) return "owner";
  return fact.xattr === true ? "xattr" : null;
}

export const workingOf = (f: FileFactOf): Working | null => {
  if (f.digest === undefined || f.links === undefined) return null;
  if (f.attributes !== undefined) return { size: f.size, sha256: f.digest, attributes: f.attributes, links: f.links, owner: f.owner!, group: f.group!, dacl: f.dacl!, creationTime: f.creationTime! };
  // Contract Δ6 (decision of 2026-10-31): the WSL `mode` is the full `st_mode`. The shell compares the full value and copies `mode & 07777`.
  if (f.mode !== undefined && f.xattr === false) return { size: f.size, sha256: f.digest, mode: f.mode, uid: f.uid!, gid: f.gid!, links: f.links, xattr: false };
  return null;
};

// Feature 012 data-model §4 `write: delete`: the review fact of a file for a permanent `fileDelete`. The digest binds a file up to 1 MiB only (005 contract Δ5).
export const deleteFact = (f: FileFactOf): FileDeleteExpected => ({ kind: "file", size: f.size, lastWrite: f.lastWrite, ...(f.digest !== undefined && f.size <= TRUST_DIGEST_FILE_BYTES ? { digest: f.digest } : {}) });

const entryAt = (e: ChangeEntry, at: 0 | 1): Entry | "absent" => (e.modes![at] === ABSENT_MODE ? "absent" : { mode: e.modes![at]!, oid: e.oids![at]! });

export interface TargetFacts {
  fact: FileFact;
  // The facts of the parent folders of an absent target with a write, shallowest first. Empty for any other target.
  parents: FileFact[];
  working: SupportAttributes;
  index: SupportAttributes;
  // Feature 012 contract Δ3: the `merge` attribute of the working files and of the index, when the read asked for it.
  merge?: { working: string; index: string };
}

const MERGE_ATTRIBUTES = [...SUPPORT_ATTRIBUTES, "merge"] as const;
const supportOnly = ({ merge: _, ...rest }: Record<(typeof MERGE_ATTRIBUTES)[number], string>): SupportAttributes => rest;

// Plan.md D8 and D9 reads of the targets: the file facts, the parent folders of each absent target that `write` names, and the attributes in both directions.
// Each `names` must pass the contract §6 component rule (`namesOf`). Feature 012: `merge` adds the `merge` attribute to the same two reads.
export async function targetFacts(ctx: WorkbenchContext, targets: readonly { path: Uint8Array; names: readonly string[]; write: boolean }[], merge = false): Promise<Fact<TargetFacts[]>> {
  const paths = targets.map((t) => t.path);
  const facts = await factsOf(ctx, targets.map((t) => ({ root: "worktreeRoot", path: [...t.names] })), { digest: true, detail: true, stream: true }, MULTI_FILE_PROOF_CONCURRENCY);
  if (!("value" in facts)) return facts;
  const absent = targets.map((t, i) => facts.value[i]!.kind === "absent" && t.write);
  const prefixes = targets.flatMap((t, i) => (absent[i] ? t.names.slice(0, -1).map((_, depth) => t.names.slice(0, depth + 1)) : []));
  const prefixFacts = prefixes.length === 0 ? { value: [] as FileFact[] } : await factsOf(ctx, prefixes.map((path) => ({ root: "worktreeRoot", path })), { digest: false });
  if (!("value" in prefixFacts)) return prefixFacts;
  const names = merge ? MERGE_ATTRIBUTES : SUPPORT_ATTRIBUTES;
  const workingAttributes = paths.length === 0 ? { value: [] } : await attributesOf(ctx, paths, merge ? mergeAttributeArgs() : attributeArgs(), names);
  if (!("value" in workingAttributes)) return workingAttributes;
  const indexAttributes = paths.length === 0 ? { value: [] } : await attributesOf(ctx, paths, merge ? cachedMergeAttributeArgs() : cachedAttributeArgs(), names);
  if (!("value" in indexAttributes)) return indexAttributes;
  let prefixAt = 0;
  return {
    value: targets.map((t, i) => {
      const work = workingAttributes.value[i]! as Record<(typeof MERGE_ATTRIBUTES)[number], string>;
      const cached = indexAttributes.value[i]! as Record<(typeof MERGE_ATTRIBUTES)[number], string>;
      return {
        fact: facts.value[i]!,
        parents: absent[i] ? prefixFacts.value.slice(prefixAt, (prefixAt += t.names.length - 1)) : [],
        working: merge ? supportOnly(work) : work,
        index: merge ? supportOnly(cached) : cached,
        ...(merge ? { merge: { working: work.merge, index: cached.merge } } : {}),
      };
    }),
  };
}

// Research R8 GAP T082 (T097): an intent-to-add entry without its working file and without a HEAD file shows `.D`, as a deleted file does.
// The raw index bytes hold the exact flag. Without them, an ordinary `.D` record is intent-to-add exactly when the HEAD of its read is unborn,
// or when that HEAD tree has no blob or gitlink at the path: Git v2.55.0 gives every other visible stage-0 entry X `A` or `R`
// (`do_oneway_diff`, diff-lib.c :453-459; `wt_status_collect_changes_initial`, wt-status.c :742, :755). One `ls-tree` runs per path batch.
// Only a path with valid names reaches a pathspec (005 contract Δ3).
export async function withIntentToAdd(ctx: WorkbenchContext, entries: readonly ChangeEntry[], head: Head, raw: unknown): Promise<Fact<ChangeEntry[]> | Refused> {
  const open = new Set(entries.filter((e) => e.xy === ".D" && e.flags?.intentToAdd === false && namesOf(bytesOf(e.pathBytes)) !== null));
  if (open.size === 0) return { value: [...entries] };
  const keyOf = (e: ChangeEntry) => latin1(bytesOf(e.pathBytes));
  let flagged: Set<string>;
  if (raw instanceof Uint8Array) {
    try {
      flagged = new Set(rawIndexEntries(raw, ctx.workspace.objectFormat).entries.flatMap((e) => (e.intentToAdd ? [latin1(e.path)] : [])));
    } catch (error) {
      if (error instanceof IndexFormatError) return { code: "MALFORMED_GIT_OUTPUT" };
      throw error;
    }
  } else if (head.state === "unborn") flagged = new Set([...open].map(keyOf));
  else {
    const files = await headFiles(ctx, head.oid, [...open].map((e) => bytesOf(e.pathBytes)));
    if (!("value" in files)) return files;
    flagged = new Set([...open].map(keyOf).filter((key) => !files.value.has(key)));
  }
  return { value: entries.map((e) => (open.has(e) && flagged.has(keyOf(e)) ? { ...e, flags: { ...e.flags!, intentToAdd: true } } : e)) };
}

// git-ls-tree(1) `-z -l` of `paths` in the tree of `oid`: the paths that hold a blob or a gitlink. A batch prints at most one record per path.
async function headFiles(ctx: WorkbenchContext, oid: string, paths: readonly Uint8Array[]): Promise<Fact<Set<string>> | Refused> {
  const objectFormat = ctx.workspace.objectFormat;
  const args = (texts: string[]) => blameTreeArgs(oid, objectFormat, ...texts);
  const batches = pathBatches(ctx, paths, args);
  if (batches === null) return unavailable("path");
  const files = new Set<string>();
  for (const batch of batches) {
    const out = createCollector({ maxBytes: MUTATION_RAW_INDEX_BYTES });
    const step = await stepOf(ctx, args(batch), out);
    if (!("exit" in step)) return step;
    if (out.limited) return { code: "OUTPUT_LIMIT", reason: "MUTATION_RAW_INDEX_BYTES" };
    if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
    const records = treeRecords(out.take(), objectFormat);
    if (records === null) return { code: "MALFORMED_GIT_OUTPUT" };
    for (const [key, type] of records) if (type !== "tree") files.add(key);
  }
  return { value: files };
}

// Data-model §2 and §3, plan.md D5 and D6: the whole-file plans of `entries`, with the D2 refusal order per file.
// `head` and `raw`: the HEAD of the shown read and the raw index bytes of the review, for `withIntentToAdd`.
async function wholeFiles(ctx: WorkbenchContext, common: Common, shown: readonly ChangeEntry[], source: "index" | "head", head: Head, raw: unknown): Promise<{ files: FilePlan[]; attributes: RevertBound["attributes"] } | Refused | Failure | Stop> {
  // Contract §4 "Comparison limits": a snapshot with a fingerprint keeps the index flags of every tracked entry.
  if (shown.some((e) => e.flags === undefined || e.modes === undefined || e.oids === undefined)) return { code: "MALFORMED_GIT_OUTPUT" };
  const flagged = await withIntentToAdd(ctx, shown, head, raw);
  if (!("value" in flagged)) return flagged;
  const entries = flagged.value;
  // Data-model §3 `source`: the entry that `checkout-index --temp` writes. A staged new file has none, so its working file stays (spec FR-021).
  const candidates = byTree(entries.map((entry) => ({ entry, path: bytesOf(entry.pathBytes), names: namesOf(bytesOf(entry.pathBytes)), src: entryAt(entry, source === "head" ? 0 : 1) })));
  const readable = candidates.filter((c) => c.names !== null);
  const paths = readable.map((c) => c.path);
  // The parent folders of each absent target that gets a write, for `folders` and for a name in the way.
  const targets = await targetFacts(ctx, readable.map((c) => ({ path: c.path, names: c.names!, write: c.src !== "absent" })));
  if (!("value" in targets)) return targets;
  const indexed = paths.length === 0 ? { value: new Map<string, Entry>() } : await indexEntriesOf(ctx, paths, true);
  if (!("value" in indexed)) return "code" in indexed && indexed.code === "WORKBENCH_UNAVAILABLE" ? unavailable("path") : indexed;

  const reasons: FileReason[] = [];
  const files: FilePlan[] = [];
  const attributes: RevertBound["attributes"] = [];
  let readAt = 0;
  for (const c of candidates) {
    const e = c.entry;
    const headEntry = entryAt(e, 0);
    const snapshotIndex = entryAt(e, 1);
    const src = c.src;
    const support = supportReason(c, src === "absent" ? null : src.mode);
    if (c.names === null) {
      reasons.push({ pathBytes: e.pathBytes, reason: support! });
      continue;
    }
    const { fact, parents, index: cached, working: work } = targets.value[readAt++]!;
    const filter = filterReason(work);
    // Contract Δ3: the fresh index entry of the path must equal the shown read, or the shown read is stale.
    // Status v2 gives an intent-to-add entry mode 000000, and `ls-files --stage` gives its entry. So a support reason refuses first.
    const fresh = indexed.value.get(latin1(c.path)) ?? "absent";
    if (support === null && !sameEntry(fresh, snapshotIndex)) return STALE;
    // Spec FR-020: an entry that the index lacks and a name that the volume holds is in the way. Status lists no ignored file, so the OS fact decides.
    let reason = support ?? filter ?? (snapshotIndex === "absent" && fact.kind !== "absent" && fact.kind !== "error" ? "in-the-way" : null);
    if (reason === null) {
      reason = factReason(fact);
      // An absent target needs each missing folder. A link on the way, or another file at a folder name, blocks it (plan.md D8 `folders`).
      if (reason === null && fact.kind === "absent") {
        const blocked = parents.find((p) => p.kind !== "directory" && p.kind !== "absent");
        if (blocked !== undefined) reason = blocked.kind === "link" ? "not-regular" : blocked.kind === "error" ? "unreadable" : "in-the-way";
      }
    }
    if (reason === null && CONVERSION.some((name) => work[name] !== cached[name])) reason = "attributes";
    if (reason === "unreadable") return unavailable("unreadable");
    if (reason !== null) {
      reasons.push({ pathBytes: e.pathBytes, reason });
      continue;
    }
    const bound = fact.kind === "file" ? workingOf(fact) : "absent";
    if (bound === null) return { code: "MALFORMED_GIT_OUTPUT" };
    const missing = fact.kind === "absent" ? parents.findIndex((p) => p.kind === "absent") : -1;
    files.push({
      entryId: e.entryId,
      pathBytes: e.pathBytes,
      headEntry,
      indexEntry: snapshotIndex,
      // Data-model §3 rules: Revert file sets the HEAD entry, or removes an entry that HEAD lacks.
      newIndex: source === "index" || sameEntry(headEntry, snapshotIndex) ? "keep" : headEntry === "absent" ? "remove" : headEntry,
      working: bound,
      folders: missing < 0 ? [] : c.names.slice(missing, -1),
      source: src === "absent" ? null : { ...src, size: 0 },
      write: null,
    });
    attributes.push({ working: work, index: cached });
  }
  if (reasons.length > 0) {
    const first = reasons[0]!;
    const code: ErrorCode = SUPPORT.includes(first.reason) ? "UNSUPPORTED_COMPARISON" : "WORKBENCH_UNAVAILABLE";
    return { refused: code, result: { reason: first.reason, files: reasons.slice(0, REFUSED_FILES).map((r) => ({ path: r.pathBytes, reason: r.reason })), more: Math.max(0, reasons.length - REFUSED_FILES) } };
  }
  // Contract Δ3: the blob size of each source entry, for the batches and the deadlines of plan.md D5a.
  const sizes = await blobSizes(ctx, files.flatMap((f) => (f.source === null ? [] : [f.source.oid])));
  if (!("value" in sizes)) return sizes;
  for (const f of files) {
    if (f.source === null) continue;
    const size = sizes.value.get(f.source.oid);
    if (size === "missing") {
      // Spec FR-005: a missing object refuses before any change, with the 001 remedy when a promisor remote can lend it. Without one, it stays GIT_FAILED (001 contract §7).
      const missing = await missingObject(ctx, common.listing, undefined, "object-missing");
      if (isStop(missing)) return missing;
      // Contract Δ3: the value `{path, remedy}` names the file, as LOCKED names its lock.
      return missing.code === "OBJECT_MISSING" && missing.remedy !== undefined ? { refused: missing.code, result: { path: nativePath(ctx.workspace, namesOf(bytesOf(f.pathBytes))!), remedy: { text: missing.remedy.text } } } : { code: missing.code };
    }
    f.source.size = size!;
  }
  return { files, attributes };
}

type Payload = PayloadOf<Action>;
type RunPayload = PayloadOf<Action | HistoryAction>;

// Plan.md D2 and D7: only an index part writes the index, so `index-change-hook` and the WSL `shared-repository` apply only to it.
export const revertEligibility = (raw: Parameters<typeof hunkEligibility>[0], format: Parameters<typeof hunkEligibility>[1], listing: Pick<TrustListing, "entries" | "hooks">, wsl: boolean, indexPart: boolean) =>
  hunkEligibility(raw, format, indexPart ? listing : { entries: listing.entries, hooks: { ...listing.hooks, configured: [], folder: [] } }, wsl && indexPart);

// Plan.md D2 "Review": the common reads of the frame, then the action reads. The order of the refusals follows the D2 list.
async function observeRevert(ctx: WorkbenchContext, p: Payload, common: Common): Promise<Observation<RevertBound>> {
  const w = ctx.workspace;
  const found = ctx.reader.selection(w.repositoryId, w.generation, p.snapshotId);
  if (!found.ok) return { refused: found.code };
  const s = found.snapshot;
  // Contract §5: a mutation needs a complete index snapshot.
  if (s.indexFingerprint === null || s.policyFingerprint === null) {
    const c = s.completeness;
    return c.state === "limited" ? { refused: c.code, ...(c.code === "OUTPUT_LIMIT" ? { result: { reason: c.reason } } : {}) } : { code: "MALFORMED_GIT_OUTPUT" };
  }
  // Spec FR-002: the unmerged paths of the shown read refuse every revert with their count, as Delete does.
  const unmerged = new Set(s.entries.filter((e) => e.category === "conflicted").map((e) => e.pathBytes)).size;
  if (unmerged > 0) return { refused: "CONFLICTED", result: { unmerged } };
  const locked = await lockRefusal(ctx);
  if (locked !== null) return locked;
  const index = await settled(ctx.signal, canonicalIndex(ctx, s.indexFingerprint));
  if (!("value" in index)) return index;
  const byId = new Map(s.entries.map((e) => [e.entryId, e]));
  const comparison = p.action === "revert-lines" ? ctx.comparisons.get(p.comparisonId) : undefined;
  // Plan.md D5: an entry whose index entry differs from HEAD (status letter X) gets the Unstage files candidate. Plan.md D4: a staged comparison gets the Unstage lines candidate.
  const indexPart =
    p.action === "revert-lines"
      ? comparison?.repositoryId === w.repositoryId && comparison.scope === "head-to-index"
      : p.action === "revert-files" &&
        p.entryIds.some((id) => {
          const e = byId.get(id);
          return e !== undefined && e.category !== "untracked" && e.xy?.[0] !== ".";
        });
  // `prepareFiles` and `prepareHunk` bind the index of the shown read, so another index refuses here first.
  if (indexPart && index.value.digest !== s.indexFingerprint.rawIndexDigest) return STALE;
  let eligibility;
  try {
    eligibility = revertEligibility(index.value.raw, w.objectFormat, common.listing, w.wsl !== undefined, indexPart);
  } catch (error) {
    if (error instanceof IndexFormatError) return { code: "MALFORMED_GIT_OUTPUT" };
    throw error;
  }
  if (!eligibility.eligible) return { refused: "UNSUPPORTED_HUNK_PROFILE", result: { reason: eligibility.reason, remedy: { text: PROFILE_TEXTS[eligibility.reason] } } };
  // Data-model §2 `policyFingerprint`: the configuration of the shown read.
  const policyFingerprint = policyOf(ctx.trust, w, common.listing, ctx.installation);
  if (policyFingerprint !== s.policyFingerprint) return STALE;

  let entries: ChangeEntry[];
  let submodules = 0;
  const reasons: FileReason[] = [];
  if (p.action === "revert-lines") {
    return lineReview(ctx, p, policyFingerprint, common.listing, indexPart ? index.value.digest : null);
  } else if (p.action === "revert-unstaged") {
    // Plan.md D6: every tracked entry with a working change, also the rows that Filter files hides. A submodule entry stays and counts.
    const covered = s.entries.filter((e) => e.category === "unstaged");
    const isSubmodule = (e: ChangeEntry) => e.submodule?.startsWith("S") === true || (e.modes ?? []).includes(GITLINK);
    submodules = covered.filter(isSubmodule).length;
    entries = covered.filter((e) => !isSubmodule(e));
    if (entries.length === 0) return unavailable("nothing-to-revert");
  } else {
    const picked = p.entryIds.map((id) => byId.get(id));
    // Contract Δ3: an entry of another snapshot or a duplicate ID gives INVALID_REQUEST.
    if (picked.some((e) => e === undefined) || new Set(p.entryIds).size !== p.entryIds.length) return { refused: "INVALID_REQUEST" };
    entries = [];
    // A partly staged file has a Changes row and a Staged row. Both name the one file, so the first picked row stands for it.
    const files = new Set<string>();
    for (const e of picked as ChangeEntry[]) {
      if (e.category === "untracked") reasons.push({ pathBytes: e.pathBytes, reason: "untracked" });
      else if (!files.has(e.pathBytes)) {
        files.add(e.pathBytes);
        entries.push(e);
      }
    }
  }
  if (entries.length + reasons.length > MULTI_FILE_ACTION_FILES) return unavailable("limit");
  const planned = await wholeFiles(ctx, common, entries, p.action === "revert-files" ? "head" : "index", s.head, index.value.raw);
  if (!("files" in planned)) {
    if (reasons.length === 0 || !("refused" in planned) || planned.result?.files === undefined) return reasons.length === 0 ? planned : fileRefusal(reasons, []);
    return fileRefusal(reasons, planned.result.files as { path: string; reason: string }[]);
  }
  if (reasons.length > 0) return fileRefusal(reasons, []);
  const bound: RevertBound = { action: p.action, snapshotId: p.snapshotId, policyFingerprint, indexLock: "absent", index: indexPart ? index.value.digest : null, files: planned.files, attributes: planned.attributes, line: null };
  const paths = planned.files.slice(0, CONFIRMATION_PATHS).map((f) => f.pathBytes);
  const count = planned.files.length;
  // Data-model §5: `newFiles` keep their working file, `staged` have an index change, and `unstaged` have a worktree letter.
  const plan =
    p.action === "revert-unstaged"
      ? { count, paths, submodules }
      : { count, paths, newFiles: planned.files.filter((f) => f.newIndex === "remove").length, staged: planned.files.filter((f) => f.newIndex !== "keep").length, unstaged: entries.filter((e) => e.xy?.[1] !== ".").length };
  return { bound, plan };
}

// ---- Revert lines (plan.md D3, data-model §4) ----

// The 1-based ordinals of the `+` and `-` lines of a hunk body (004 data-model §6).
export const changeOrdinals = (h: PatchHunk) => latin1(h.bytes).split("\n").slice(1).flatMap((line, i) => (line[0] === "+" || line[0] === "-" ? [i + 1] : []));

// git-ls-files(1) `--eol`: the `w/` and `attr/` values of the one index entry of `path`.
async function eolOf(ctx: WorkbenchContext, path: Uint8Array): Promise<Fact<EolInfo>> {
  const out = createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM });
  const step = await stepOf(ctx, lineEndingPathArgs([strictUtf8.decode(path)]), out);
  if (!("exit" in step)) return step;
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const records = out.limited ? undefined : parseEolListing(out.take())?.get(latin1(path));
  return records?.length === 1 ? { value: records[0]! } : { code: "MALFORMED_GIT_OUTPUT" };
}

// The index blob of the comparison. The 001 support decision keeps it within the compared version bound.
async function indexBlob(ctx: WorkbenchContext, oid: string): Promise<Fact<Uint8Array> | Refused> {
  const out = createCollector({ maxBytes: COMPARED_RAW_VERSION_BYTES });
  const step = await stepOf(ctx, blobArgs(oid, ctx.workspace.objectFormat), out);
  if (!("exit" in step)) return step;
  if (out.limited) return unsupported("size");
  return step.exit.exitCode === 0 ? { value: out.take() } : { code: "GIT_FAILED" };
}

// Research.md R5 proof: the blob ID of Git's check-in form of `bytes` for `path`. Without `-w`, Git writes no object (probe G3).
export async function checkInId(ctx: WorkbenchContext, path: Uint8Array, bytes: Uint8Array): Promise<Fact<string>> {
  const out = createCollector({ maxBytes: 128 });
  const step = await stepOf(ctx, blobHashProofArgs(strictUtf8.decode(path)), out, bytes);
  if (!("exit" in step)) return step;
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const m = new RegExp(`^(${OID_HEX[ctx.workspace.objectFormat]})\n$`).exec(latin1(out.take()));
  return out.limited || m === null ? { code: "MALFORMED_GIT_OUTPUT" } : { value: m[1]! };
}

// Plan.md D4: the status record of one path again, with the flags of the snapshot read, as `multi-publish.ts` `sameEntries` reads it.
// True: the record equals the shown entry.
async function sameRecord(ctx: WorkbenchContext, e: ChangeEntry, path: Uint8Array): Promise<Fact<boolean> | Refused> {
  const args = (texts: string[]) => [...statusArgs(), "--", ...texts];
  const batch = pathBatches(ctx, [path], args)?.[0];
  if (batch === undefined) return unavailable("path");
  const parser = createStatusParser(ctx.workspace.objectFormat);
  const step = await stepOf(ctx, args(batch), statusCollector(parser));
  if (!("exit" in step)) return step;
  const parsed = parser.end();
  if (parsed.state === "limited") return { code: "OUTPUT_LIMIT", reason: parsed.reason as LimitName };
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  if (parsed.state === "failed") return { code: "MALFORMED_GIT_OUTPUT" };
  // A literal pathspec also matches paths below a folder of that name, so only the exact path counts.
  const records = parsed.records.filter((r) => Buffer.compare(r.path.bytes, path) === 0);
  const r = records[0];
  return { value: records.length === 1 && r!.kind === "ordinary" && JSON.stringify([r.xy, r.submodule, r.modes, r.oids]) === JSON.stringify([e.xy, e.submodule, e.modes, e.oids]) };
}

type Comparison = NonNullable<ReturnType<WorkbenchContext["comparisons"]["get"]>>;
type LineTarget = { c: Comparison; e: ChangeEntry; path: Uint8Array; names: string[]; hunk: Comparison["hunks"][number]; sub: PatchHunk };

// Plan.md D3: the memory-only steps of a line review. They read the retained comparison and start no Git process.
function lineTarget(c: Comparison | undefined, p: PayloadOf<"revert-lines">, w: Workspace): LineTarget | Refused | Failure {
  // Contract Δ3: an unknown comparison or hunk gives UNKNOWN_TARGET, and a comparison of another snapshot INVALID_REQUEST.
  // The frame found `snapshotId` in the current generation, so the snapshot check also binds the generation.
  if (c === undefined || c.repositoryId !== w.repositoryId) return { refused: "UNKNOWN_TARGET" };
  if (c.snapshotId !== p.snapshotId) return { refused: "INVALID_REQUEST" };
  if (!isDefaultView(c.view)) return unsupported(VIEW_REFUSAL_REASONS[0]);
  if (c.scope === "empty-to-untracked") return unavailable("untracked");
  const e = c.entry;
  if (e.flags === undefined || e.modes === undefined || e.oids === undefined) return { code: "MALFORMED_GIT_OUTPUT" };
  // Data-model §7: the 001 support reasons of the comparison, then those of the status record.
  if (c.support?.supported === false && c.support.code === "UNSUPPORTED_COMPARISON") return unsupported(c.support.reason);
  const path = bytesOf(e.pathBytes);
  const names = namesOf(path);
  const support = supportReason({ entry: e, path, names }, e.modes[1]!);
  if (support !== null || names === null) return unsupported(support ?? "path");
  const hunk = c.hunks.find((h) => h.hunkId === p.hunkId);
  if (hunk === undefined) return { refused: "UNKNOWN_TARGET" };
  const parsed = parsePatch(c.patch, path);
  if (!parsed.ok) return { code: "MALFORMED_GIT_OUTPUT" };
  // Plan.md D3 `unstage` rule. A selection of all change lines is the whole hunk, so the header refusals also apply to a whole hunk.
  const sub = subHunk(parsed.patch.header, hunk, "unstage", p.lines ?? changeOrdinals(hunk));
  if (!sub.ok) return sub.code === "INVALID_REQUEST" ? { refused: sub.code } : unsupported(sub.reason);
  return { c, e, path, names, hunk, sub: sub.hunk };
}

// Plan.md D3 and D4: the line plan of one hunk of a retained comparison. The refusals follow the plan.md D2 order.
// `index`: the bound raw index digest of a staged comparison, else null.
async function lineReview(ctx: WorkbenchContext, p: PayloadOf<"revert-lines">, policyFingerprint: string, listing: Pick<TrustListing, "entries" | "inputLimited">, index: string | null): Promise<Observation<RevertBound>> {
  const w = ctx.workspace;
  const target = lineTarget(ctx.comparisons.get(p.comparisonId), p, w);
  if (!("sub" in target)) return target;
  const { c, e, path, names, hunk, sub } = target;
  const staged = c.scope === "head-to-index";
  // Plan.md D4 (Clarifications, 2026-10-27): a staged revert needs a file without an unstaged change.
  if (staged && e.xy?.[1] !== ".") return unavailable("unstaged-changes");
  // An unstaged change and a staged change that is no new file always have an index entry.
  if (e.modes![1] === ABSENT_MODE) return { code: "MALFORMED_GIT_OUTPUT" };
  const indexEntry: Entry = { mode: e.modes![1]!, oid: e.oids![1]! };
  // The reads that need no other result start together. Their checks below keep the plan.md D2 and D4 order.
  // `indexBlob` reads the snapshot entry. The `indexed` check refuses another entry before the blob counts.
  const round = await settleSteps(
    [
      indexEntriesOf(ctx, [path]),
      factsOf(ctx, [{ root: "worktreeRoot", path: names }], { digest: true, detail: true, content: w.wsl !== undefined }),
      attributesOf(ctx, [path], attributeArgs()),
      attributesOf(ctx, [path], cachedAttributeArgs()),
      eolOf(ctx, path),
      indexBlob(ctx, indexEntry.oid),
    ],
    isDeadlineStop,
  );
  // 001 contract §5 "Deadline outcomes": a read at its deadline closes the Job of the other reads, so a deadline decides first.
  const expired = round.find(isDeadlineStop);
  if (expired !== undefined) return expired as Stop;
  const [indexed, facts, workingAttributes, indexAttributes, eol, base] = round;
  if (!("value" in indexed)) return "code" in indexed && indexed.code === "WORKBENCH_UNAVAILABLE" ? unavailable("path") : indexed;
  // The edge case "Another Git process changes the index": the index entry binds the shown comparison.
  if (!sameEntry(indexed.value.get(latin1(path)) ?? "absent", indexEntry)) return STALE;

  if (!("value" in facts)) return facts;
  const fact = facts.value[0]!;
  if (fact.kind === "absent") return STALE;
  const reason = factReason(fact);
  if (reason !== null) return SUPPORT.includes(reason) ? unsupported(reason) : unavailable(reason as WorkbenchUnavailableReason);
  if (fact.kind !== "file") return { code: "MALFORMED_GIT_OUTPUT" };
  if (!("value" in workingAttributes)) return workingAttributes;
  if (!("value" in indexAttributes)) return indexAttributes;
  const [work, cached] = [workingAttributes.value[0]!, indexAttributes.value[0]!];
  // The comparison decided its support with these values.
  if (!Bun.deepEquals(work, c.attributes, true)) return STALE;
  if (CONVERSION.some((name) => work[name] !== cached[name])) return unavailable("attributes");
  // Research.md R6: Git's checkout expands `$Id$`, and the check-in form of the proof collapses it.
  if (work.ident === "set") return unavailable("ident");
  // Plan.md D3: a working file above the 1 MiB digest bound refuses with `size`.
  if (fact.digest === undefined) return unsupported("size");
  // A staged comparison binds no working version. Its proof below compares the new bytes with the new index content (plan.md D4).
  const compared = w.wsl === undefined ? (c.workingVersion?.exists === true && c.workingVersion.type === "file" ? { size: c.workingVersion.size, sha256: c.workingVersion.rawDigest } : null) : c.working;
  if (!staged && (compared === null || compared.size !== fact.size || compared.sha256 !== fact.digest)) return STALE;
  const read = w.wsl === undefined ? await readBounded(nativePath(w, names), COMPARED_RAW_VERSION_BYTES) : fact.bytes === undefined ? "unavailable" : bytesOf(fact.bytes);
  // A Windows read can follow a link, so its bytes count only with the size and SHA-256 of the no-follow fact.
  if (!(read instanceof Uint8Array) || read.length !== fact.size || sha256(read) !== fact.digest) return STALE;
  // Plan.md D4: a staged comparison binds no working version. The record comes after the bytes read, so a change before that read shows in it.
  if (staged) {
    const same = await sameRecord(ctx, e, path);
    if (!("value" in same)) return same;
    if (!same.value) return STALE;
  }
  const working = workingOf(fact);
  if (working === null) return { code: "MALFORMED_GIT_OUTPUT" };

  if (!("value" in eol)) return eol;
  const autocrlf = autocrlfOf(listing);
  if (autocrlf === null) return unsupported("line-endings");
  const ending = restoreEol(eol.value, autocrlf);
  const bytes = reverseLines(read, sub, ending);
  if (bytes === "stale") return STALE;
  // Data-model §4 `expectedBlobId`: the partial patch goes reversed from the new side of the comparison.
  // The new side is the index blob (staged), or the index blob with every hunk (unstaged). Staged, the result is the new index content of the Unstage lines candidate.
  if (!("value" in base)) return base;
  let side: Uint8Array | null = base.value;
  if (!staged) for (const h of [...c.hunks].reverse()) side = side === null ? null : applyToContent(side, h, false);
  const expected = side === null ? null : applyToContent(side, sub, true);
  if (expected === null) return { code: "MALFORMED_GIT_OUTPUT" };
  const proof = await checkInId(ctx, path, bytes);
  if (!("value" in proof)) return proof;
  const expectedBlobId = blobId(expected, w.objectFormat);
  // Spec FR-015: Git's check-in form of the new bytes must be the expected content.
  if (proof.value !== expectedBlobId) return unsupported("line-endings");

  // Hunk unstaging keeps the index mode, and `hash-object --no-filters` of the new content gives its blob ID (`hunk-candidate.ts` `prepareCandidate`).
  const newIndex = staged ? { mode: indexEntry.mode, oid: expectedBlobId } : "keep";
  const file: FilePlan = { entryId: e.entryId, pathBytes: e.pathBytes, headEntry: entryAt(e, 0), indexEntry, newIndex, working, folders: [], source: null, write: null };
  const line = { comparisonId: c.comparisonId, hunkId: hunk.hunkId, lines: p.lines ?? null, eol: ending, expectedBlobId, bytes: b64(bytes), sha256: sha256(bytes) };
  return {
    bound: { action: "revert-lines", snapshotId: p.snapshotId, policyFingerprint, indexLock: "absent", index, files: [file], attributes: [{ working: work, index: cached }], line },
    plan: { scope: staged ? "staged" : "unstaged", fileBytes: e.pathBytes, lines: p.lines?.length ?? null },
  };
}

// Contract Δ3 "Refusal value": the reasons of the payload and of the reads together, in tree order.
export function fileRefusal(own: FileReason[], read: { path: string; reason: string }[]): Refused {
  const all = byTree([...own.map((r) => ({ path: bytesOf(r.pathBytes), reason: r.reason })), ...read.map((r) => ({ path: bytesOf(r.path), reason: r.reason }))]);
  const first = all[0]!;
  return {
    refused: SUPPORT.includes(first.reason) ? "UNSUPPORTED_COMPARISON" : "WORKBENCH_UNAVAILABLE",
    result: { reason: first.reason, files: all.slice(0, REFUSED_FILES).map((r) => ({ path: b64(r.path), reason: r.reason })), more: Math.max(0, all.length - REFUSED_FILES) },
  };
}

// ---- Run ----

type Reply = WorkingReplaceReply | null;
type Temp = { name: string; size: number; sha256: string };
type FileOutcome = { entryId: string; outcome: "reverted" | "unstaged-only" | "not-changed" | "changed-outside" | "not-started"; code?: "stale" | "refused" | "error"; reason?: string };

// Feature 012 data-model §9: the path outcomes of a file that did not revert, worst first.
const WORST: readonly FileOutcome["outcome"][] = ["changed-outside", "not-changed", "unstaged-only", "not-started"];

// Feature 012 data-model §9: one outcome per `entryId`, in the order of its first path. A file reverts only when each of its paths reverts.
function foldFiles(paths: readonly FileOutcome[]): FileOutcome[] {
  const byFile = new Map<string, FileOutcome[]>();
  for (const o of paths) {
    const group = byFile.get(o.entryId);
    if (group === undefined) byFile.set(o.entryId, [o]);
    else group.push(o);
  }
  // Spec FR-039 and data-model §9: among the worst paths, the path with a reply code names the file. Tree order breaks a remaining tie.
  return [...byFile.values()].map((group) => {
    if (group.every((o) => o.outcome === "reverted")) return group[0]!;
    const worst = group.filter((o) => o.outcome === WORST.find((w) => group.some((x) => x.outcome === w)));
    return worst.find((o) => o.code !== undefined) ?? worst[0]!;
  });
}

// Plan.md D5a step 2: the complete records `<temp> TAB <path> NUL` whose name is one path component in the worktree root and whose path is a batch path.
// `exact` is false for any other byte: a record outside that grammar, a path outside the batch, a path twice, or a record without its NUL.
function tempRecords(raw: Uint8Array, batch: readonly Uint8Array[]): { temps: Map<string, string>; names: string[]; exact: boolean } {
  const wanted = new Set(batch.map(latin1));
  const temps = new Map<string, string>();
  const names: string[] = [];
  let exact = true;
  for (let at = 0; at < raw.length; ) {
    const end = raw.indexOf(0, at);
    if (end < 0) return { temps, names, exact: false };
    const record = raw.subarray(at, end);
    at = end + 1;
    const tab = record.indexOf(0x09);
    let name = "";
    try {
      name = tab < 0 ? "" : strictUtf8.decode(record.subarray(0, tab));
    } catch {
      name = "";
    }
    const path = latin1(record.subarray(tab + 1));
    // The name of `mkstemp` is one path component in the worktree root (Git `entry.c`).
    if (tab < 0 || name.length === 0 || name.length > TEMP_NAME_UNITS || !NATIVE.isComponent(name) || !wanted.has(path)) {
      exact = false;
      continue;
    }
    names.push(name);
    if (temps.has(path)) exact = false;
    temps.set(path, name);
  }
  return { temps, names, exact };
}

// A revert run gives its own progress, so the staging phases of `prepareFiles` and `prepareHunk` stay silent.
const SILENT: PrepareOptions = { registry: { progress: () => {} } };

// Plan.md D4: the candidate entry of the path must be the bound new index entry, so the index gets exactly the reviewed lines.
// The verified candidate bytes hold the entry, so no Git process runs. Another entry is a changed bound fact.
function candidateRefusal(x: PublicationSession, path: Uint8Array, planned: Entry, w: Workspace): Refusal | null {
  let entries: RawIndexEntry[];
  try {
    entries = rawIndexEntries(x.run.candidate!.bytes, w.objectFormat).entries;
  } catch (error) {
    if (error instanceof IndexFormatError) return { code: "MALFORMED_GIT_OUTPUT" };
    throw error;
  }
  const own = entries.filter((e) => Buffer.compare(e.path, path) === 0);
  return own.length === 1 && own[0]!.stage === 0 && own[0]!.mode === planned.mode && own[0]!.oid === planned.oid ? null : { code: "STALE_SELECTION" };
}

const HISTORY: ReadonlySet<string> = new Set(Object.keys(HISTORY_MARKERS));

// Plan.md D7: the new index entry of a file plan in the index part, or null for no item.
// Feature 012 plan.md invariant 2: a History path with a write is an item also when its entry stays, so `sameEntries` reads its status under the lock.
function partEntry(action: RevertBound["action"], f: FilePlan): Entry | "remove" | "absent" | null {
  if (f.newIndex !== "keep") return f.newIndex;
  return HISTORY.has(action) && (f.source !== null || f.write !== null) ? f.indexEntry : null;
}

// Plan.md D7: the `prepare` of the index part, and the path of its first file. Null: the retained comparison or its hunk is gone.
// A staged `revert-lines` takes the Unstage lines `prepare` of the bound sub-hunk (plan.md D4).
// `revert-files` takes the Unstage files `prepare`: one candidate for every file with an index change, and one publication for the set.
function indexPartOf(ctx: WorkbenchContext, p: RunPayload, bound: RevertBound, s: Snapshot): { pathBytes: string; prepare(x: PublicationSession): Promise<Refusal | Stop | null> } | null {
  const w = ctx.workspace;
  const line = bound.line;
  if (line !== null) {
    const target = p.action === "revert-lines" ? lineTarget(ctx.comparisons.get(line.comparisonId), p, w) : null;
    if (target === null || !("sub" in target)) return null;
    const approval = hunkApprovals(target.c, s, w).find((a) => a.hunkId === line.hunkId);
    const planned = bound.files[0]!.newIndex;
    // A staged line plan always holds an index entry (`lineReview`).
    if (approval === undefined || typeof planned === "string") return null;
    const prepare = async (x: PublicationSession) => (await prepareHunk(SILENT, { approval, comparison: target.c, hunk: target.sub }, x)) ?? candidateRefusal(x, target.path, planned, w);
    return { pathBytes: target.e.pathBytes, prepare };
  }
  const byId = new Map(s.entries.map((e) => [e.entryId, e]));
  const items = bound.files.flatMap((f, i): FileItem[] => {
    const entry = partEntry(bound.action, f);
    if (entry === null) return [];
    const path = bytesOf(f.pathBytes);
    // git-update-index(1) `--index-info`: mode 0 removes the entry. Git `read-cache.c` `remove_file_from_index` also accepts an absent path.
    const head = typeof entry === "string" ? { mode: 0, objectId: "0".repeat(OID_LENGTH[w.objectFormat]) } : { mode: Number.parseInt(entry.mode, 8), objectId: entry.oid };
    // `unstage` reads no working facts and no working file (multi-publish.ts `prepareFiles`).
    const facts = f.working === "absent" ? { type: "absent" as const } : { type: "file" as const, size: f.working.size, diskPath: path };
    // Feature 012: `entryId` names a listing file, not a snapshot entry. `unstage` reads only the `entryId` and the rename source of an item.
    const item = HISTORY.has(bound.action) ? { entryId: f.entryId, category: "staged" as const, ...(f.pair === undefined ? {} : { sourcePathBytes: f.pair }) } : byId.get(f.entryId)!;
    return [{ entry: item, path, action: { direction: "unstage", changedPaths: [{ path, ...head }] }, facts, attributes: bound.attributes[i]!.working, working: null }];
  });
  const admitted: Admitted = {
    approval: { binding: { head: s.head, index: s.indexFingerprint!, operationState: s.operationState, policyFingerprint: s.policyFingerprint!, entry: { pathBytes: "", category: "unstaged" } } },
    direction: "unstage",
    items,
    snapshot: s,
  };
  return { pathBytes: bound.files.find((f) => partEntry(bound.action, f) !== null)!.pathBytes, prepare: (x) => prepareFiles(SILENT, admitted, x, ctx.installation) };
}

export type IndexPart = { pathBytes: string; prepare(x: PublicationSession): Promise<Refusal | Stop | null> };
export type PartEnd = { ending: Ending; publishing: boolean; owned: boolean };

// Plan.md D7: the index part. `owned` is false when an owned lock or candidate stays, or when a WSL `remove` left its ownership unknown (contract §8).
async function publishPart(r: WorkbenchRun, p: RunPayload, bound: RevertBound): Promise<PartEnd> {
  const { ctx } = r;
  const w = ctx.workspace;
  const found = ctx.reader.selection(w.repositoryId, w.generation, bound.snapshotId);
  if (!found.ok) return { ending: { code: found.code }, publishing: false, owned: true };
  const s = found.snapshot;
  const part = indexPartOf(ctx, p, bound, s);
  // The run observed the bound again just before, so a comparison that is gone now is a changed bound fact.
  if (part === null) return { ending: { code: "STALE_SELECTION" }, publishing: false, owned: true };
  return publishIndexPart(r, s, part);
}

// Feature 013 plan.md D8 and D9: the publication of `part` against the index of snapshot `s`, as `publishPart` runs it.
export async function publishIndexPart(r: WorkbenchRun, s: Snapshot, part: IndexPart): Promise<PartEnd> {
  const { ctx, q } = r;
  const w = ctx.workspace;
  const path = bytesOf(part.pathBytes);
  // Plan.md D7 "The claim": the workbench token is the single-use claim, so the publication claim always consumes.
  const session = indexSession(ctx, path, { consume: () => true, refusal: () => "UNKNOWN_TARGET" }, { repositoryId: w.repositoryId, before: s.indexFingerprint!.rawIndexDigest, candidate: null });
  await ctx.revertCheckpoint?.({ step: "before-index", path: part.pathBytes, operationId: ctx.operationId });
  r.progress("revert-index");
  let ending: Ending;
  try {
    ending = await publishIndex({ runner: ctx.runner }, session, { prepare: part.prepare });
  } catch {
    await session.releaseOwned(false);
    return { ending: { code: "GIT_FAILED" }, publishing: true, owned: false };
  }
  if (session.run.lock === null && session.run.candidatePath === null) return { ending, publishing: session.run.publishing, owned: true };
  // Contract §8 and G18: owned files go only after a fresh process-end fact. Windows takes an exit reply without a live descendant, and WSL the anchor fact.
  session.rec.reset();
  let ended: boolean;
  if (w.wsl === undefined) {
    await indexEntriesOf({ ...q, runner: session.rec }, [path]);
    ended = session.rec.last === 0;
  } else ended = (await processEnd(q)) === "fact";
  const unknown = await session.releaseOwned(ended);
  return { ending, publishing: session.run.publishing, owned: !unknown && session.foreign.length === 0 };
}

async function runRevert(r: WorkbenchRun, p: RunPayload, bound: RevertBound): Promise<void> {
  const { ctx, q } = r;
  const w = ctx.workspace;
  const plans = bound.files;
  const names = plans.map((f) => namesOf(bytesOf(f.pathBytes))!);
  const paths = plans.map((f) => bytesOf(f.pathBytes));
  const replies: Reply[] = plans.map(() => null);
  const deleted: (DeleteEntryReply | null)[] = plans.map(() => null);
  // The SHA-256 of the sent bytes, or "absent" for a sent delete.
  const newSha: (string | null)[] = plans.map(() => null);
  const created = new Set<string>();
  const ends: StepEnd[] = [];
  let failure: ErrorCode | null = null;
  let stopped = false;
  // A request without a shell reply, so its effect is not known.
  let lost = false;
  // A Git temporary file that can stay: a `tempRemove` other than `removed` or `absent`, a refused request, or a temporary file without facts (spec FR-036).
  let tempKept = false;
  const deadlines = new Set<number>();
  let done = 0;
  const result = { action: bound.action };
  const line = bound.line;
  // Plan.md D5a: the files with a source get a working write. A staged new file keeps its working file (spec FR-021).
  const writable = line === null ? plans.flatMap((f, i) => (f.source === null ? [] : [i])) : [0];
  // Feature 012 data-model §4: the `bytes` writes after the D5a loop, and the deletes last.
  const byteWrites = line === null ? plans.flatMap((f, i) => (f.write?.kind === "bytes" ? [i] : [])) : [];
  const deletes = line === null ? plans.flatMap((f, i) => (f.write?.kind === "delete" ? [i] : [])) : [];
  const count = writable.length + byteWrites.length + deletes.length;

  // Plan.md D7 and D10: the index part runs first. A refusal before publication ends the run before any working write.
  let index: "none" | "published" | "refused" = "none";
  let refusal: Refusal | null = null;
  // Contract §9 "publish without a typed result", or an owned file that stays: the fresh read cannot decide the outcome.
  let indexUnknown = false;
  if (plans.some((f) => partEntry(bound.action, f) !== null) && !ctx.signal.aborted) {
    const part = await publishPart(r, p, bound);
    const ending = part.ending;
    if (part.publishing || !part.owned) indexUnknown = true;
    else if ("published" in ending) index = "published";
    else if (isStop(ending)) failure = ending.stop === "deadline" ? "DEADLINE" : null;
    else {
      index = "refused";
      refusal = ending;
      // Contract Δ9: a bound fact that changed after the review is STALE_REVIEW.
      failure = ending.code === "STALE_SELECTION" ? "STALE_REVIEW" : ending.code;
    }
    stopped = index !== "published";
  }
  // Contract Δ2: at most REVERT_PROGRESS_EVENTS_PER_SECOND events per second. No timer sends one, so no event follows the terminal response.
  let sent = -1;
  let sentAt = 0;
  const report = (force: boolean) => {
    const now = performance.now();
    if (done === sent || (!force && now - sentAt < PROGRESS_MS)) return;
    sent = done;
    sentAt = now;
    r.progress("revert-files", { fileIndex: done, fileCount: count });
  };
  if (!stopped && count > 0) report(true);

  // Plan.md D5a step 6: each Git temporary file that no write consumed. The cleanup reads with the signal that never aborts.
  // Plan.md D10: a file that stays is an effect, so the run never ends `succeeded` or `no-effects`.
  // Contract Δ6 `tempRemove`: `interrupted` and a lost reply also leave an unknown effect, so the run waits for the process-end fact.
  const removeTemps = async (temps: Temp[]) => {
    for (const t of temps) {
      let reply: TempRemoveReply | WalkStop | null = null;
      try {
        reply = await ctx.runner.tempRemove({ operationId: ctx.operationId, repositoryId: w.repositoryId, name: t.name, expected: { size: t.size, sha256: t.sha256 } }, q.signal);
      } catch (error) {
        if (!(error instanceof RunnerRefusal)) throw error;
      }
      if (reply !== null && !("stop" in reply) && (reply.result === "removed" || reply.result === "absent")) continue;
      tempKept = true;
      if (reply !== null && ("stop" in reply || reply.result === "interrupted")) ends.push({ exit: null, canceled: false, refused: null, outputTail: "" });
    }
  };
  // A broken `checkout-index` record names no facts, so each named file first gets its facts. A name without facts can stay.
  const removeNamed = async (names: string[]) => {
    if (names.length === 0) return;
    const facts = await factsOf(q, names.map((name) => ({ root: "worktreeRoot", path: [name] })), { digest: true, stream: true });
    if (!("value" in facts)) {
      tempKept = true;
      return;
    }
    if (facts.value.some((f) => f.kind !== "absent" && (f.kind !== "file" || f.digest === undefined))) tempKept = true;
    await removeTemps(facts.value.flatMap((f, i) => (f.kind === "file" && f.digest !== undefined ? [{ name: names[i]!, size: f.size, sha256: f.digest }] : [])));
  };
  // Plan.md D5a steps 1 and 3: the index entries of the batch and the raw index digest.
  const indexState = async (batch: number[]) => {
    const entries = await indexEntriesOf(ctx, batch.map((i) => paths[i]!));
    if (!("value" in entries)) return entries;
    const digest = await rawDigest(ctx);
    if (!("value" in digest)) return digest;
    return { value: { entries: batch.map((i) => entries.value.get(latin1(paths[i]!)) ?? ("absent" as const)), digest: digest.value } };
  };
  // A stale batch ends the writes, so no later `bytes` write or delete starts. Feature 012: a delete that it blocked names `stale` too.
  let staleStop = false;
  const stale = (batch: number[]) => {
    for (const i of batch) replies[i] = { result: "stale" };
    stopped = true;
    staleStop = true;
  };
  // Plan.md D8 and D9: one `fileReplace` `working` request of file `i`. "refused": the runner refused the frame. "lost": no shell reply came.
  const replace = async (i: number, request: WorkingReplaceRequest, sentSha256: string): Promise<WorkingReplaceReply | "refused" | "lost"> => {
    const plan = plans[i]!;
    await ctx.revertCheckpoint?.({ step: "before-write", path: plan.pathBytes, operationId: ctx.operationId });
    // The digest of the sent bytes decides `reverted`, also when the reply is lost or broken after a landed rename.
    newSha[i] = sentSha256;
    let reply: WorkingReplaceReply | WalkStop;
    try {
      reply = await ctx.runner.fileReplaceWorking(request, ctx.signal);
    } catch (error) {
      if (!(error instanceof RunnerRefusal)) throw error;
      failure = error.code;
      return "refused";
    }
    // Contract §6 "Walks": no shell reply within the wait after `cancel`. The request can still write and still use its source, so the outcome stays unknown.
    if ("stop" in reply) {
      lost = true;
      stopped = true;
      return "lost";
    }
    replies[i] = reply;
    // Only the shell's own `stopped` reply means a stop. Without a Cancel of this run, it was the shell deadline.
    if (reply.result === "stopped" && !ctx.signal.aborted) deadlines.add(i);
    // Contract Δ6: `replaced`, `stale`, `refused`, and `error` name the request folders that the shell created, from the first one on.
    const depth = names[i]!.length - 1 - plan.folders.length;
    const skipped = plan.folders.length - (request.folders?.length ?? 0);
    const made = "folders" in reply ? (reply.folders?.length ?? 0) : 0;
    for (let f = 0; f < made; f++) created.add(names[i]!.slice(0, depth + skipped + f + 1).join("/"));
    if (reply.result === "interrupted") ends.push({ exit: null, canceled: ctx.signal.aborted, refused: null, outputTail: "" });
    if (reply.result === "stopped" || reply.result === "interrupted") stopped = true;
    done++;
    report(done === count);
    return reply;
  };

  // Plan.md D3 and D4 run: one write of the reviewed bytes, with the bound size and SHA-256 as `expected`, after a published staged index part.
  const target = plans[0]?.working;
  if (line !== null && !stopped && target !== undefined && target !== "absent" && !ctx.signal.aborted) {
    const request: WorkingReplaceRequest = { operationId: ctx.operationId, repositoryId: w.repositoryId, target: "working", path: nativePath(w, names[0]!), expected: { size: target.size, sha256: target.sha256 }, facts: target, bytes: line.bytes };
    await replace(0, request, line.sha256);
  }

  for (let start = 0; line === null && start < writable.length && failure === null && !stopped && !ctx.signal.aborted; start += FILE_FACT_ENTRIES) {
    const batch = writable.slice(start, start + FILE_FACT_ENTRIES);
    const first = await indexState(batch);
    if (!("value" in first)) {
      failure = "code" in first ? first.code : first.stop === "deadline" ? "DEADLINE" : null;
      stopped = true;
      break;
    }
    // Plan.md D5a step 1: each entry equals its source, after a published index part the HEAD entry.
    if (!batch.every((i, k) => sameEntry(first.value.entries[k]!, plans[i]!.source!))) {
      stale(batch);
      break;
    }
    // Plan.md D5a step 2. Contract Δ3: the size rule sets the deadline, also above REGISTERED_DEADLINE_CAP_MS.
    const sizes = batch.reduce((n, i) => n + plans[i]!.source!.size, 0);
    const out = createCollector({ maxBytes: batch.reduce((n, i) => n + paths[i]!.length + TEMP_NAME_UNITS * 3 + 2, 0) });
    const step = await stepOf(ctx, checkoutTempArgs(), out, Buffer.concat(batch.flatMap((i) => [paths[i]!, NUL])), sizeDeadlineMs(sizes));
    const raw = out.take();
    const records = tempRecords(raw, batch.map((i) => paths[i]!));
    const temps = !("exit" in step) || step.exit.exitCode !== 0 || out.limited || !records.exact ? null : records.temps;
    if (temps === null || temps.size !== batch.length) {
      // Data-model §8a: only the names of complete exact records can go. Every other name stays, and the failure code names the gap.
      await removeNamed(records.names);
      if (!("exit" in step)) failure = isStop(step) ? (step.stop === "deadline" ? "DEADLINE" : null) : step.code;
      else failure = step.exit.exitCode !== 0 ? "GIT_FAILED" : "MALFORMED_GIT_OUTPUT";
      stopped = true;
      break;
    }
    const named = batch.map((i) => temps.get(latin1(paths[i]!))!);
    await ctx.revertCheckpoint?.({ step: "checkout-index", path: plans[batch[0]!]!.pathBytes, operationId: ctx.operationId });
    const again = await indexState(batch);
    // Plan.md D5a step 4: the size and SHA-256 of each Git temporary file. A Cancel never stops this read, because step 6 needs the facts.
    const tempFacts = await factsOf(q, named.map((name) => ({ root: "worktreeRoot", path: [name] })), { digest: true, stream: true });
    const facts = "value" in tempFacts ? tempFacts.value : null;
    const files: (Temp | null)[] = named.map((name, k) => {
      const f = facts?.[k];
      return f?.kind === "file" && f.digest !== undefined ? { name, size: f.size, sha256: f.digest } : null;
    });
    if (!("value" in again) || again.value.digest !== first.value.digest || !again.value.entries.every((e, k) => sameEntry(e, first.value.entries[k]!)) || files.some((f) => f === null)) {
      await removeTemps(files.filter((f): f is Temp => f !== null));
      // A temporary file without facts cannot go through `tempRemove`.
      if (files.some((f, k) => f === null && facts?.[k]?.kind !== "absent")) tempKept = true;
      if (!("value" in again)) failure = "code" in again ? again.code : again.stop === "deadline" ? "DEADLINE" : null;
      else if (files.some((f) => f === null)) failure = "GIT_FAILED";
      else stale(batch);
      stopped = true;
      break;
    }
    const unused: Temp[] = [];
    for (const [k, i] of batch.entries()) {
      const temp = files[k]!;
      if (ctx.signal.aborted || failure !== null || stopped) {
        unused.push(temp);
        continue;
      }
      const plan = plans[i]!;
      // Folders that an earlier write of this run created are no longer missing.
      const depth = names[i]!.length - 1 - plan.folders.length;
      const folders = plan.folders.filter((_, f) => !created.has(names[i]!.slice(0, depth + f + 1).join("/")));
      const request: WorkingReplaceRequest = {
        operationId: ctx.operationId,
        repositoryId: w.repositoryId,
        target: "working",
        path: nativePath(w, names[i]!),
        expected: plan.working === "absent" ? "absent" : { size: plan.working.size, sha256: plan.working.sha256 },
        facts: plan.working,
        source: temp,
        ...(folders.length > 0 ? { folders } : {}),
        // Contract Δ6 `gitMode`: exactly an absent target carries the mode of the source index entry.
        // The support reasons refuse `symlink` and `submodule`, so a regular index mode is left; the frame check refuses any other value.
        ...(plan.working === "absent" ? { gitMode: plan.source!.mode as "100644" | "100755" } : {}),
      };
      const answer = await replace(i, request, temp.sha256);
      // `source: "kept"`: the rename landed, and Git's temporary file stays, so it goes through `tempRemove` too.
      if (answer === "refused" || (answer !== "lost" && (answer.result !== "replaced" || answer.source === "kept"))) unused.push(temp);
    }
    await removeTemps(unused);
  }

  // Feature 012 data-model §4 `write: bytes`: Git smudges the bound merge result again, and the shell gets the bytes only when they equal the bound size and SHA-256.
  for (const i of byteWrites) {
    if (failure !== null || stopped || ctx.signal.aborted) break;
    const plan = plans[i]!;
    const write = plan.write as BytesWrite;
    const target = plan.working;
    if (target === "absent") throw new Error("a bytes write needs a present target");
    const out = createCollector({ maxBytes: REVERT_FILE_BYTES });
    const step = await stepOf(ctx, blobFilterProofArgs(strictUtf8.decode(paths[i]!), write.oid, w.objectFormat), out);
    if (!("exit" in step)) {
      failure = isStop(step) ? (step.stop === "deadline" ? "DEADLINE" : null) : step.code;
      stopped = true;
      break;
    }
    // Contract §5: a reached bound stops the process, so its exit status proves nothing.
    if (!out.limited && step.exit.exitCode !== 0) {
      failure = "GIT_FAILED";
      stopped = true;
      break;
    }
    const smudged = out.limited ? null : out.take();
    if (smudged === null || smudged.length !== write.size || sha256(smudged) !== write.sha256) {
      stale([i]);
      break;
    }
    const request: WorkingReplaceRequest = { operationId: ctx.operationId, repositoryId: w.repositoryId, target: "working", path: nativePath(w, names[i]!), expected: { size: target.size, sha256: target.sha256 }, facts: target, bytes: b64(smudged) };
    await replace(i, request, write.sha256);
  }

  // Spec SC-008: a file whose other write did not land keeps its delete path, so one copy of the file stays. The fresh read then gives §9 `unstaged-only`.
  const unwritten = new Set([...writable, ...byteWrites].filter((i) => replies[i]?.result !== "replaced").map((i) => plans[i]!.entryId));
  const sends = deletes.filter((i) => !unwritten.has(plans[i]!.entryId));
  // Feature 012 data-model §4 `write: delete`, after every write: permanent `fileDelete` requests of at most FILE_FACT_ENTRIES files, with the 005 deadline.
  for (let start = 0; start < sends.length && failure === null && !stopped && !ctx.signal.aborted; start += FILE_FACT_ENTRIES) {
    const batch = sends.slice(start, start + FILE_FACT_ENTRIES);
    for (const i of batch) newSha[i] = "absent";
    const timeout = AbortSignal.timeout(stepDeadline(batch.length));
    let reply: FileDeleteReply | WalkStop;
    try {
      const entries = batch.map((i) => ({ path: nativePath(w, names[i]!), expected: (plans[i]!.write as DeleteWrite).expected }));
      reply = await ctx.runner.fileDelete({ operationId: ctx.operationId, repositoryId: w.repositoryId, mode: "permanent", entries, folders: [] }, AbortSignal.any([ctx.signal, timeout]));
    } catch (error) {
      if (!(error instanceof RunnerRefusal)) throw error;
      // A refused request deletes nothing.
      for (const i of batch) newSha[i] = null;
      failure = error.code;
      break;
    }
    // Contract §6 "Walks": no shell reply within the wait after `cancel`, so the effect stays unknown.
    if ("stop" in reply) {
      lost = true;
      stopped = true;
      break;
    }
    if (!("entries" in reply)) {
      // 005 contract Δ6: `interrupted` leaves an unknown WSL effect, so the reconcile waits for the process-end fact. `stopped` deleted nothing.
      if (reply.result === "interrupted") ends.push({ exit: null, canceled: ctx.signal.aborted, refused: null, outputTail: "" });
      else for (const i of batch) newSha[i] = null;
      if (timeout.aborted && !ctx.signal.aborted) failure = "DEADLINE";
      stopped = true;
      break;
    }
    batch.forEach((i, k) => (deleted[i] = reply.entries[k]!));
    done += batch.length;
    report(done === count);
  }

  if (sent >= 0) report(true);
  const settled_ = await r.reconcile(ends);
  // Plan.md D10 "unknown": a lost reply leaves the outcome unknown, and the recovery marker stays (001 FR-023).
  // Contract gap: RevertRun has no `foreign` field, so an owned index file that stays also leaves the outcome unknown.
  if (settled_ === null || lost || indexUnknown) return r.unknown({ code: "GIT_FAILED" }, result);
  // Plan.md D10: the fresh index entries and the fresh digests. The renderer's contract §3 reconcile read is the status read.
  // Contract Δ3 `runWorkbench`: the index read runs beside at most MULTI_FILE_PROOF_CONCURRENCY digest frames.
  const fresh = await settleSteps([indexEntriesOf(q, paths, true), factsOf(q, names.map((path) => ({ root: "worktreeRoot", path })), { digest: true, stream: true }, MULTI_FILE_PROOF_CONCURRENCY)], isDeadlineStop);
  // 001 contract §5 "Deadline outcomes": a read at its deadline closes the Job of the other reads, so a deadline decides first.
  const expired = fresh.find(isDeadlineStop);
  if (expired !== undefined) return r.unknown(expired as Stop, result);
  const [freshIndex, freshFacts] = fresh;
  if (!("value" in freshIndex)) return r.unknown("code" in freshIndex ? { code: freshIndex.code } : freshIndex, result);
  if (!("value" in freshFacts)) return r.unknown("code" in freshFacts ? { code: freshFacts.code } : freshFacts, result);
  // A fresh `error` fact cannot tell the old bytes from the new bytes, so the outcome stays unknown (contract §8).
  if (freshFacts.value.some((f) => f.kind === "error")) return r.unknown({ code: "GIT_FAILED" }, result);

  const outcomes: FileOutcome[] = plans.map((plan, i) => {
    const index = freshIndex.value.get(latin1(paths[i]!)) ?? "absent";
    const f = freshFacts.value[i]!;
    const digest = f.kind === "absent" ? "absent" : f.kind === "file" ? f.digest! : null;
    const planned = plan.newIndex === "keep" ? plan.indexEntry : plan.newIndex === "remove" ? "absent" : plan.newIndex;
    const old = plan.working === "absent" ? "absent" : plan.working.sha256;
    // A file without a write keeps its working bytes (data-model §8 `keep`).
    const intended = line === null && plan.source === null && plan.write === null ? old : newSha[i];
    const at = (outcome: FileOutcome["outcome"], extra: Partial<FileOutcome> = {}): FileOutcome => ({ entryId: plan.entryId, outcome, ...extra });
    // Feature 012 data-model §9: a delete path reverts when its entry and its file are gone after the sent delete. The old entry and digest give `not-changed`.
    if (plan.write?.kind === "delete") {
      const gone = deleted[i]!;
      const why: Partial<FileOutcome> =
        gone?.result === "stale" || gone?.result === "absent" ? { code: "stale" } : gone?.result === "not-regular" ? { code: "refused", reason: "not-regular" } : gone?.result === "error" ? { code: "error", reason: gone.code } : {};
      // Only a `deleted` reply proves that this run removed the file. Another reply means another program removed it.
      if (index === "absent" && digest === "absent" && intended === "absent") return at(gone?.result === "deleted" ? "reverted" : "changed-outside");
      // The published index part removed the entry, and a stop before the delete left the bound file: the run made this state itself.
      // A delete that never went out names the stale write that stopped the run, else no code.
      if (sameEntry(index, planned) && !sameEntry(planned, plan.indexEntry) && digest === old) return at("unstaged-only", gone === null ? (staleStop ? { code: "stale" } : {}) : why);
      if (sameEntry(index, plan.indexEntry) && digest === old) return gone === null ? at("not-started") : at("not-changed", why);
      return at("changed-outside");
    }
    const reply = replies[i]!;
    // Data-model §8: the reply code of a write that left the old bytes. Spec FR-017 names it for an unstaged-only file too.
    const why: Partial<FileOutcome> =
      reply?.result === "stale" ? { code: "stale" } : reply?.result === "refused" ? { code: "refused", reason: reply.reason } : reply?.result === "error" ? { code: "error", reason: reply.code } : {};
    if (sameEntry(index, planned) && intended !== null && digest === intended) return at("reverted");
    if (sameEntry(index, planned) && !sameEntry(planned, plan.indexEntry) && digest === old) return at("unstaged-only", why);
    if (sameEntry(index, plan.indexEntry) && digest === old) return reply === null ? at("not-started") : at("not-changed", why);
    return at("changed-outside");
  });
  const files = foldFiles(outcomes);
  const counts = { reverted: 0, "unstaged-only": 0, "not-changed": 0, "changed-outside": 0, "not-started": 0 };
  for (const o of files) counts[o.outcome]++;
  // Feature 012 data-model §9: a History item names its listing file.
  const item = (o: FileOutcome): FileOutcome | (Omit<FileOutcome, "entryId"> & { fileId: number }) => {
    if (!HISTORY.has(bound.action)) return o;
    const { entryId, ...rest } = o;
    return { fileId: Number(entryId), ...rest };
  };
  // Data-model §9: `plans` is in tree order, so `files` lists the first files that did not revert.
  const value = { action: bound.action, counts, files: files.filter((o) => o.outcome !== "reverted").slice(0, REFUSED_FILES).map(item), foldersCreated: [...created].map((path) => Buffer.from(path).toString("base64")), index };
  // Plan.md D10: created folders and a Git temporary file that can stay are effects too, so such a run never ends `succeeded` or `no-effects`.
  const effects = outcomes.filter((o) => o.outcome === "reverted" || o.outcome === "unstaged-only" || o.outcome === "changed-outside").length + created.size + (tempKept ? 1 : 0);
  if (tempKept) return r.finish({ type: "failed-with-effects" }, value);
  // Plan.md D10 "Response state": the fresh read decides. A Cancel never turns an effect into `canceled`, and it never reports an undo.
  if (outcomes.every((o) => o.outcome === "reverted")) return r.finish({ type: "intended-effects-confirmed" }, value);
  if (effects > 0) return r.finish({ type: "failed-with-effects" }, value);
  if (settled_.canceled) return r.finish({ type: "no-effects", observed: "canceled" }, value);
  // No file changed: the code of the first file in tree order.
  const firstCode = outcomes[0]!.code;
  const code: ErrorCode = failure ?? (firstCode === "stale" ? "STALE_REVIEW" : firstCode === "refused" ? "WORKBENCH_UNAVAILABLE" : deadlines.has(0) ? "DEADLINE" : "GIT_FAILED");
  // Contract Δ3: an index part that refused gives the value of its refusal, as the run start does: the LOCKED guidance, or the stale reason.
  // T059: a file result names `revert-changed` for STALE_REVIEW, or the eligibility reason of a refused index part with the remedy of the review refusal.
  const named = refusal?.code === "UNSUPPORTED_HUNK_PROFILE" ? refusal.reason : undefined;
  const profile = HUNK_REFUSAL_REASONS.find((r) => r === named);
  const why = code === "STALE_REVIEW" ? { reason: "revert-changed" } : profile !== undefined ? { reason: profile, remedy: { text: PROFILE_TEXTS[profile] } } : {};
  const refused =
    refusal?.code === "LOCKED" && refusal.path !== undefined && refusal.remedy !== undefined
      ? { path: refusal.path, remedy: { text: refusal.remedy.text } }
      : refusal?.code === "STALE_SELECTION"
        ? { action: bound.action, reason: "revert-changed" }
        : { ...value, ...why };
  const reason = code === "OUTPUT_LIMIT" && refusal?.reason !== undefined ? { reason: refusal.reason } : {};
  r.finish({ type: "no-effects", observed: "failed", code, ...reason }, refused);
}

// Feature 016 spec FR-021: a line action on a comparison read with a non-default view refuses before any Git process.
function viewPrecheck(p: RunPayload, sources: Pick<WorkbenchContext, "comparisons" | "commits">): Refused | null {
  let view;
  if (p.action === "revert-lines") view = sources.comparisons.get(p.comparisonId)?.view;
  else if (p.action === "history-revert-lines" || p.action === "history-cherry-pick-lines") {
    const shown = sources.commits.shown(p.changesId, p.fileId);
    if (shown?.patchId === p.patchId) view = shown.view;
  }
  return view !== undefined && !isDefaultView(view) ? unsupported(VIEW_REFUSAL_REASONS[0]) : null;
}

for (const action of ["revert-lines", "revert-files", "revert-unstaged"] as const) {
  registerWorkbenchAction<Action, RevertBound>(action, {
    precheck: (p, _w, sources) => viewPrecheck(p, sources),
    observe: (ctx, p, common) => observeRevert(ctx, p, common),
    started: () => action,
    // The run reads the index itself in its D5a steps and its reconcile (plan.md D2).
    observeBefore: false,
    run: runRevert,
  });
}

// Feature 012 plan.md D8 and D9: a History action runs the 008 run of its bound under the 008 marker of contract Δ2. Its module gives the review.
// The result puts the earlier handler back.
export function registerHistoryRun<A extends HistoryAction>(action: A, observe: (ctx: WorkbenchContext, p: PayloadOf<A>, common: Common) => Promise<Observation<RevertBound>>): () => void {
  return registerWorkbenchAction<A, RevertBound>(action, { precheck: (p, _w, sources) => viewPrecheck(p, sources), observe, started: () => HISTORY_MARKERS[action], observeBefore: false, run: runRevert });
}
