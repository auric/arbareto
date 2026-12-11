// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 plan.md D2 to D7 and data-model §2 to §7: the review of the six History actions. The 008 run of `revert.ts` runs the bound (plan.md D8).
// The run observes again with the same steps, so it writes each blob that the new index names again before the index part (plan.md invariant 6).
// Research.md R5: the review writes loose blobs only through `merge-file --object-id` and `hash-object -w`.

import { isDefaultView } from "../contracts/diff-view";
import type { ChangeEntry } from "../contracts/envelope";
import { VIEW_REFUSAL_REASONS } from "../contracts/errors";
import { filterReason } from "../contracts/file-action";
import { COMPARED_RAW_VERSION_BYTES, MULTI_FILE_ACTION_FILES, MUTATION_RAW_INDEX_BYTES, REVERT_FILE_BYTES, STATUS_LISTING_BYTES, TRUST_DIGEST_FILE_BYTES } from "../contracts/limits";
import { blobArgs, blobFilterProofArgs, blobWriteArgs, commitNumstatArgs, indexEntryArgs, indexEntryPathArgs, mergeFileArgs, OID_HEX, rawBlobWriteArgs, renormalizeArgs } from "./commands";
import { numstatRecords, type Listing, type RawEntry } from "./commit-changes";
import { parsePatch, type PatchHunk } from "./diff-parser";
import { IndexFormatError } from "./eligibility";
import { createCollector, type FileFact } from "./git-runner";
import { applyToContent } from "./hunk-candidate";
import { canonicalIndex, isStop, missingObject, PROFILE_TEXTS, settled, stepOf, type Failure, type Fact, type Stop } from "./hunk-publish";
import { subHunk, type SubHunk } from "./line-patch";
import { sameEntries } from "./multi-publish";
import { latin1, readBounded, strictUtf8 } from "./read-steps";
import { unavailable, type Refused } from "./ref-facts";
import {
  b64,
  blobSizes,
  byTree,
  bytesOf,
  changeOrdinals,
  checkInId,
  CONVERSION,
  deleteFact,
  factReason,
  factsOf,
  fileRefusal,
  lockRefusal,
  namesOf,
  nativePath,
  pathBatches,
  registerHistoryRun,
  revertEligibility,
  sameEntry,
  sha256,
  STALE,
  SUPPORT,
  supportReason,
  targetFacts,
  unsupported,
  withIntentToAdd,
  workingOf,
  type Entry,
  type FilePlan,
  type FileReason,
  type RevertBound,
  type TargetFacts,
} from "./revert";
import { blobId } from "./revert-bytes";
import { parseIndexListing, policyOf } from "./status";
import { commitIsAncestorArgs } from "./workbench-commands";
import { HISTORY_MARKERS, type Common, type HistoryAction, type Observation, type PayloadOf, type WorkbenchContext } from "./workbench-review";

type Side = Entry | "absent";
type Payload = PayloadOf<HistoryAction>;
type LinePayload = PayloadOf<"history-revert-lines" | "history-cherry-pick-lines">;

// Plan.md D3, D3a, D6, D6a: `forward` is the cherry-pick direction, or the reset to C.
const SHAPES: Record<HistoryAction, { kind: "merge" | "reset" | "lines"; forward: boolean }> = {
  "history-revert-files": { kind: "merge", forward: false },
  "history-cherry-pick-files": { kind: "merge", forward: true },
  "history-reset-files": { kind: "reset", forward: false },
  "history-reset-to-commit-files": { kind: "reset", forward: true },
  "history-revert-lines": { kind: "lines", forward: false },
  "history-cherry-pick-lines": { kind: "lines", forward: true },
};

const ABSENT_MODE = "000000";
const UNSPECIFIED = "unspecified";
const CONFIRMATION_PATHS = 20;
// git-merge-file(1): exit 0 is clean, 1 to 127 count the conflicts, and an error is negative (255). Research.md R7 P1.exits.
const MERGE_ERROR = 255;
const MAX_CONFLICTS = 127;

const sideAt = (e: RawEntry, at: 0 | 1): Side => (e.modes[at] === ABSENT_MODE ? "absent" : { mode: e.modes[at], oid: e.oids[at] });
const oldPathOf = (e: RawEntry) => e.oldPath ?? e.path;
const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;
const failureOf = (f: { code: string; reason?: string }): Refused | Failure => (f.code === "WORKBENCH_UNAVAILABLE" ? (f.reason === undefined ? { code: "MALFORMED_GIT_OUTPUT" } : unavailable(f.reason as never)) : ({ code: f.code, ...(f.reason === undefined ? {} : { reason: f.reason }) } as Failure));

// One path of a listing file, with its review facts.
interface At {
  path: Uint8Array;
  names: string[];
  entry: Side;
  // `ls-files -v`: an assume-unchanged or skip-worktree tag.
  flagged: boolean;
  t: TargetFacts;
  // The tracked snapshot entries with this path as their path or rename source.
  shown: ChangeEntry[];
  worktree: boolean;
  // Data-model §5.3: a stage-0 entry at a parent path or below the path.
  conflict: boolean;
  // Data-model §5.3: a `.git` name in an existing parent folder.
  nested: boolean;
}

type PathPlan = { at: At; plan: FilePlan };
type RowEnd = { reason: string; path: Uint8Array } | { end: Refused | Failure | Stop } | { plans: PathPlan[]; changed: boolean } | { merge255: Uint8Array };

// ---- Reads ----

// git-config(1) `get`: exit 1 when the key is absent. `--type=bool -z` prints `true` or `false` and NUL.
async function renormalizeOf(ctx: WorkbenchContext): Promise<Fact<"true" | "false" | "absent">> {
  const out = createCollector({ maxBytes: 16 });
  const step = await stepOf(ctx, renormalizeArgs(), out);
  if (!("exit" in step)) return step;
  if (step.exit.exitCode === 1) return { value: "absent" };
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const text = out.limited ? null : latin1(out.take());
  return text === "true\0" ? { value: "true" } : text === "false\0" ? { value: "false" } : { code: "MALFORMED_GIT_OUTPUT" };
}

// Data-model §7 `outside`: git-merge-base(1) `--is-ancestor` exit 0 is inside, exit 1 outside.
async function outsideOf(ctx: WorkbenchContext, common: Common, commit: string): Promise<Fact<boolean>> {
  if (common.head.state === "unborn") return { value: true };
  const step = await stepOf(ctx, commitIsAncestorArgs(commit, ctx.workspace.objectFormat), createCollector({ maxBytes: 0 }));
  if (!("exit" in step)) return step;
  return step.exit.exitCode === 0 ? { value: false } : step.exit.exitCode === 1 ? { value: true } : { code: "GIT_FAILED" };
}

// Contract Δ3: `ls-files -z --stage -v -- <paths>`. A literal pathspec also gives the entries below a folder of that name.
export async function indexListing(ctx: WorkbenchContext, paths: readonly Uint8Array[]): Promise<Fact<ReturnType<typeof parseIndexListing> & object> | Refused> {
  const batches = pathBatches(ctx, paths, indexEntryPathArgs);
  if (batches === null) return unavailable("path");
  // Contract Δ3, the 008 one-read rule: paths of more than one batch take one whole-index read. Above MUTATION_RAW_INDEX_BYTES, the batches read them.
  if (batches.length > 1) {
    const out = createCollector({ maxBytes: MUTATION_RAW_INDEX_BYTES });
    const step = await stepOf(ctx, indexEntryArgs(), out);
    if (!("exit" in step)) return step;
    // Contract §6 `stop`: a read stops at its collector bound, so its exit code is null.
    if (!out.limited) {
      if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
      const parsed = parseIndexListing(out.take(), ctx.workspace.objectFormat);
      if (parsed === null) return { code: "MALFORMED_GIT_OUTPUT" };
      const wanted = new Set(paths.map(latin1));
      // The entries of the literal pathspecs: a wanted path, or an entry below a wanted folder.
      const listed = (key: string) => {
        for (let at = key.length; at > 0; at = key.lastIndexOf("/", at - 1)) if (wanted.has(key.slice(0, at))) return true;
        return false;
      };
      return { value: parsed.filter((e) => listed(latin1(e.path))) };
    }
  }
  const all: NonNullable<ReturnType<typeof parseIndexListing>> = [];
  for (const batch of batches) {
    const out = createCollector({ maxBytes: MUTATION_RAW_INDEX_BYTES });
    const step = await stepOf(ctx, indexEntryPathArgs(batch), out);
    if (!("exit" in step)) return step;
    if (out.limited) return { code: "OUTPUT_LIMIT", reason: "MUTATION_RAW_INDEX_BYTES" };
    if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
    const parsed = parseIndexListing(out.take(), ctx.workspace.objectFormat);
    if (parsed === null) return { code: "MALFORMED_GIT_OUTPUT" };
    all.push(...parsed);
  }
  return { value: all };
}

// One object ID and LF on stdout.
async function oidStep(ctx: WorkbenchContext, args: string[], input?: Uint8Array): Promise<Fact<string>> {
  const out = createCollector({ maxBytes: 128 });
  const step = await stepOf(ctx, args, out, input);
  if (!("exit" in step)) return step;
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const m = new RegExp(`^(${OID_HEX[ctx.workspace.objectFormat]})\n$`).exec(latin1(out.take()));
  return out.limited || m === null ? { code: "MALFORMED_GIT_OUTPUT" } : { value: m[1]! };
}

// Data-model §5.1 merge step: `merge-file --object-id --diff-algorithm=histogram <ours> <base> <theirs>`. Exit 255 stays open for the binary rule of plan.md D7.
async function mergeFile(ctx: WorkbenchContext, ours: string, base: string, theirs: string): Promise<{ oid: string } | { exit: "overlap" | "255" } | Failure | Stop> {
  const out = createCollector({ maxBytes: 128 });
  const step = await stepOf(ctx, mergeFileArgs(ours, base, theirs, ctx.workspace.objectFormat), out);
  if (!("exit" in step)) return step;
  const code = step.exit.exitCode;
  if (code !== null && code >= 1 && code <= MAX_CONFLICTS) return { exit: "overlap" };
  if (code === MERGE_ERROR) return { exit: "255" };
  if (code !== 0) return { code: "GIT_FAILED" };
  const m = new RegExp(`^(${OID_HEX[ctx.workspace.objectFormat]})\n$`).exec(latin1(out.take()));
  return out.limited || m === null ? { code: "MALFORMED_GIT_OUTPUT" } : { oid: m[1]! };
}

// `cat-file --filters --path=<p> <oid>`: the checkout form of one blob, up to `max` bytes. Null: the form is larger.
async function smudged(ctx: WorkbenchContext, path: Uint8Array, oid: string, max: number): Promise<Fact<Uint8Array | null>> {
  const out = createCollector({ maxBytes: max });
  const step = await stepOf(ctx, blobFilterProofArgs(strictUtf8.decode(path), oid, ctx.workspace.objectFormat), out);
  if (!("exit" in step)) return step;
  // Contract §5: a reached bound stops the process, so its exit status proves nothing.
  if (out.limited) return { value: null };
  return step.exit.exitCode === 0 ? { value: out.take() } : { code: "GIT_FAILED" };
}

// The working bytes of an unstaged file up to 1 MiB, equal to the bound size and SHA-256 of its no-follow fact. Null: the file changed.
async function workingBytes(ctx: WorkbenchContext, at: At): Promise<Fact<Uint8Array | null>> {
  const fact = at.t.fact as Extract<FileFact, { kind: "file" }>;
  let read: Uint8Array | null;
  if (ctx.workspace.wsl === undefined) {
    const bytes = await readBounded(nativePath(ctx.workspace, at.names), COMPARED_RAW_VERSION_BYTES);
    read = bytes instanceof Uint8Array ? bytes : null;
  } else {
    // Contract Δ11: `content` gives the bytes of one WSL file up to 1 MiB.
    const facts = await factsOf(ctx, [{ root: "worktreeRoot", path: at.names }], { digest: true, detail: true, content: true });
    if (!("value" in facts)) return facts;
    const f = facts.value[0]!;
    read = f.kind === "file" && f.bytes !== undefined ? bytesOf(f.bytes) : null;
  }
  return { value: read !== null && read.length === fact.size && sha256(read) === fact.digest ? read : null };
}

// ---- Review ----

// Data-model §6 and §6.1: the hunk of the retained patch and its sub-hunk. Memory only.
type LineInput = { hunks: PatchHunk[]; sub: SubHunk };
function lineInput(section: Uint8Array | null, e: RawEntry, p: LinePayload, forward: boolean): LineInput | Refused | Failure {
  // Contract Δ3 `readCommitFile`: a patch without a hunk gives UNKNOWN_TARGET.
  if (section === null) return { refused: "UNKNOWN_TARGET" };
  const parsed = parsePatch(section, e.path, e.oldPath ?? null);
  if (!parsed.ok) return { code: "MALFORMED_GIT_OUTPUT" };
  const hunk = parsed.patch.hunks[p.hunk];
  if (hunk === undefined) return { refused: "UNKNOWN_TARGET" };
  const sub = subHunk(parsed.patch.header, hunk, forward ? "stage" : "unstage", p.lines ?? changeOrdinals(hunk));
  if (!sub.ok && sub.code === "INVALID_REQUEST") return { refused: "INVALID_REQUEST" };
  return { hunks: parsed.patch.hunks, sub };
}

// The listing reasons of a row (plan.md D7 step 7, first row).
function listingReason(e: RawEntry, lines: boolean): string | null {
  if (e.kind === "submodule") return "submodule";
  if (e.kind === "link") return "symlink";
  if (e.status === "T") return "type";
  if ([e.path, oldPathOf(e)].some((p) => namesOf(p) === null)) return "path";
  if (!lines) return null;
  // Data-model §6.1 step 2: the status decides, because `subHunk(…, "stage")` accepts a new-file header.
  if (e.status === "A") return "new-file";
  if (e.status === "D") return "deleted-file";
  return e.status === "R" ? "rename" : null;
}

// Data-model §5.3 and plan.md D7 step 7, rows 2 to 6, for one path. `write`: the action writes the path (not a delete). `merges`: actions 1 and 3, and lines.
// A snapshot rename that pairs exactly `pair` (the old and the new path of the row) is the row's own rename, so its `rename` reason does not apply.
function pathReason(a: At, write: boolean, merges: boolean, pair: readonly Uint8Array[]): string | null {
  for (const e of a.shown) {
    const reason = supportReason({ entry: e, path: a.path, names: a.names }, null);
    const own = reason === "rename" && e.sourcePathBytes !== undefined && pair.length === 2 && [bytesOf(e.pathBytes), bytesOf(e.sourcePathBytes)].every((p) => pair.some((q) => same(p, q))) && !same(pair[0]!, pair[1]!);
    if (reason !== null && !own) return reason;
  }
  if (a.flagged) return "index-flag";
  const filter = filterReason(a.t.working);
  if (filter !== null) return filter;
  if (CONVERSION.some((name) => a.t.working[name] !== a.t.index[name])) return "attributes";
  // Spec FR-020 and the 001 rule: only an unspecified `working-tree-encoding` converts nothing for certain.
  if (merges && a.t.working["working-tree-encoding"] !== UNSPECIFIED) return "encoding";
  const fact = factReason(a.t.fact);
  if (fact !== null) return fact;
  if (!write || a.t.fact.kind !== "absent") return write && a.entry === "absent" && a.t.fact.kind !== "absent" ? "in-the-way" : null;
  const blocked = a.t.parents.find((q) => q.kind !== "directory" && q.kind !== "absent");
  if (blocked !== undefined) return blocked.kind === "link" ? "not-regular" : blocked.kind === "error" ? "unreadable" : "in-the-way";
  if (a.entry === "absent" && a.conflict) return "in-the-way";
  return a.nested ? "nested-repository" : null;
}

// Spec FR-037: a mode change of the current content, or a write that sets another mode than the file has. The shell keeps the mode bits of a replaced file.
function modeReason(a: At, written: string | null): string | null {
  for (const e of a.shown) if (new Set(e.modes!.slice(0, 3).filter((m) => m !== ABSENT_MODE)).size > 1) return "mode";
  if (written === null || a.t.fact.kind !== "file" || a.entry === "absent") return null;
  const working = a.shown.find((e) => e.modes![2] !== ABSENT_MODE)?.modes![2] ?? a.entry.mode;
  return written === working ? null : "mode";
}

const missingFolders = (a: At) => {
  const missing = a.t.fact.kind === "absent" ? a.t.parents.findIndex((p) => p.kind === "absent") : -1;
  return missing < 0 ? [] : a.names.slice(missing, -1);
};

interface Review {
  ctx: WorkbenchContext;
  common: Common;
  forward: boolean;
  sizes: Map<string, number | "missing">;
  fileId: (e: RawEntry) => number;
}

// The 008 plan of one path. `source`: the entry that `checkout-index --temp` writes, without its size yet.
function planOf(r: Review, row: RawEntry, at: At, newIndex: FilePlan["newIndex"], write: { checkout: Entry } | { bytes: { oid: string; size: number; sha256: string } } | "delete" | null): FilePlan | null {
  const fact = at.t.fact;
  const working = fact.kind === "file" ? workingOf(fact) : "absent";
  if (working === null) return null;
  const checkout = write !== null && write !== "delete" && "checkout" in write ? write.checkout : null;
  return {
    entryId: String(r.fileId(row)),
    pathBytes: b64(at.path),
    headEntry: at.entry,
    indexEntry: at.entry,
    newIndex,
    working,
    folders: checkout === null ? [] : missingFolders(at),
    source: checkout === null ? null : { ...checkout, size: -1 },
    write: write === "delete" ? { kind: "delete", expected: deleteFact(fact as Extract<FileFact, { kind: "file" }>) } : write !== null && "bytes" in write ? { kind: "bytes", ...write.bytes } : null,
    ...(row.oldPath === undefined ? {} : { pair: b64(same(at.path, row.path) ? row.oldPath : row.path) }),
  };
}

// Spec FR-005 and FR-021: a missing object refuses before any change, with the 001 remedy when a promisor remote can lend it.
async function objectRefusal(r: Review, at: At, oids: readonly string[]): Promise<Refused | Failure | Stop | null> {
  const sizes = oids.map((oid) => r.sizes.get(oid));
  if (sizes.some((s) => s === "missing")) {
    const missing = await missingObject(r.ctx, r.common.listing, undefined, "object-missing");
    if (isStop(missing)) return missing;
    return missing.code === "OBJECT_MISSING" && missing.remedy !== undefined ? { refused: missing.code, result: { path: nativePath(r.ctx.workspace, at.names), remedy: { text: missing.remedy.text } } } : { code: missing.code };
  }
  return null;
}

// Data-model §5.2 and §5.5: one path of a reset to `target`.
async function resetPath(r: Review, row: RawEntry, at: At, target: Side, pair: readonly Uint8Array[]): Promise<RowEnd> {
  const reason = pathReason(at, target !== "absent", false, pair);
  if (reason !== null) return { reason, path: at.path };
  if (target === "absent") {
    if (at.entry === "absent") return at.t.fact.kind === "absent" ? { plans: [], changed: false } : { reason: "untracked", path: at.path };
    const plan = planOf(r, row, at, "remove", at.t.fact.kind === "file" ? "delete" : null);
    return plan === null ? { end: { code: "MALFORMED_GIT_OUTPUT" } } : { plans: [{ at, plan }], changed: true };
  }
  if (sameEntry(at.entry, target) && !at.worktree) return { plans: [], changed: false };
  const mode = modeReason(at, target.mode);
  if (mode !== null) return { reason: mode, path: at.path };
  const missing = await objectRefusal(r, at, [target.oid]);
  if (missing !== null) return { end: missing };
  const plan = planOf(r, row, at, sameEntry(at.entry, target) ? "keep" : target, { checkout: target });
  return plan === null ? { end: { code: "MALFORMED_GIT_OUTPUT" } } : { plans: [{ at, plan }], changed: true };
}

// Data-model §5.1, §5.4, §6, and §6.1: one row of a merge action. `from` holds the content that the change starts from, and `to` the content it goes to.
async function mergeRow(r: Review, row: RawEntry, ats: Map<string, At>, line: { input: LineInput; built: () => Promise<Fact<string> | Refused | "size"> } | null): Promise<RowEnd> {
  const { ctx } = r;
  const P = sideAt(row, 0);
  const C = sideAt(row, 1);
  const [from, to] = r.forward ? [P, C] : [C, P];
  const [fromPath, toPath] = r.forward ? [oldPathOf(row), row.path] : [row.path, oldPathOf(row)];
  const pair = row.status === "R" ? [row.path, oldPathOf(row)] : [];
  const atOf = (path: Uint8Array) => ats.get(latin1(path))!;
  const done = (plans: PathPlan[]) => ({ plans, changed: plans.length > 0 });

  // The commit created the path: the target gets the `to` entry (spec FR-017, FR-056).
  if (from === "absent") {
    const at = atOf(toPath);
    const reason = pathReason(at, true, true, pair);
    if (reason !== null) return { reason, path: at.path };
    const target = to as Entry;
    if (at.entry !== "absent") return sameEntry(at.entry, target) && !at.worktree ? done([]) : { reason: "overlap", path: at.path };
    const missing = await objectRefusal(r, at, [target.oid]);
    if (missing !== null) return { end: missing };
    const plan = planOf(r, row, at, target, { checkout: target });
    return plan === null ? { end: { code: "MALFORMED_GIT_OUTPUT" } } : done([{ at, plan }]);
  }
  // The commit removed the path: the entry must equal `from` (spec FR-016, FR-057).
  if (to === "absent") {
    const at = atOf(fromPath);
    const reason = pathReason(at, false, true, pair);
    if (reason !== null) return { reason, path: at.path };
    if (at.entry === "absent") return at.t.fact.kind === "absent" ? done([]) : { reason: "untracked", path: at.path };
    if (!sameEntry(at.entry, from) || at.worktree || at.t.fact.kind !== "file") return { reason: "overlap", path: at.path };
    // 005 contract Δ5: the delete binds a digest only up to 1 MiB.
    if (at.t.fact.size > TRUST_DIGEST_FILE_BYTES) return { reason: "size", path: at.path };
    const plan = planOf(r, row, at, "remove", "delete");
    return plan === null ? { end: { code: "MALFORMED_GIT_OUTPUT" } } : done([{ at, plan }]);
  }

  const src = atOf(fromPath);
  const dst = atOf(toPath);
  const moved = !same(fromPath, toPath);
  for (const [at, write] of moved ? ([[src, false], [dst, true]] as const) : ([[src, false]] as const)) {
    const reason = pathReason(at, write, true, pair);
    if (reason !== null) return { reason, path: at.path };
  }
  if (moved) {
    // Data-model §5.1 and §5.4 "rename already reverted" and "already applied".
    if (src.entry === "absent" && src.t.fact.kind === "absent" && sameEntry(dst.entry, to) && !dst.worktree) return done([]);
    if (src.worktree) return { reason: "unstaged-changes", path: src.path };
    if (src.entry === "absent") return { reason: "not-tracked", path: src.path };
    if (dst.entry !== "absent" || dst.t.fact.kind !== "absent") return { reason: "in-the-way", path: dst.path };
  } else {
    if (src.entry === "absent") return { reason: "not-tracked", path: src.path };
    if (src.t.fact.kind !== "file") return { reason: "overlap", path: src.path };
  }
  const entry = src.entry as Entry;
  // Spec FR-037 and FR-052: a mode change in the commit, or in the current content.
  if (from.mode !== to.mode) return { reason: "mode", path: src.path };
  const mode = modeReason(src, null);
  if (mode !== null) return { reason: mode, path: src.path };
  // Spec FR-021 and FR-060: P, C, and the index blob within the 001 comparison bound.
  const missing = await objectRefusal(r, src, [from.oid, to.oid, entry.oid]);
  if (missing !== null) return { end: missing };
  if ([from.oid, to.oid, entry.oid].some((oid) => (r.sizes.get(oid) as number) > COMPARED_RAW_VERSION_BYTES)) return { reason: "size", path: src.path };
  const fact = src.t.fact as Extract<FileFact, { kind: "file" }>;
  if (moved && fact.size > TRUST_DIGEST_FILE_BYTES) return { reason: "size", path: src.path };
  if (src.worktree && fact.size > COMPARED_RAW_VERSION_BYTES) return { reason: "size", path: src.path };
  // Data-model §6 and §6.1: the theirs of a line review.
  let theirs = to.oid;
  if (line !== null) {
    const built = await line.built();
    if (built === "size") return { reason: "size", path: src.path };
    if (!("value" in built)) return { end: built };
    theirs = built.value;
  }
  const base = from.oid;
  // Data-model §6 and §6.1 exact shortcut: the current content equals the end of the whole change.
  const noop = line === null ? theirs : to.oid;
  // Research.md R4.3: a working file with edits and `ident` names no blob, so the round-trip proof cannot hold.
  if (src.worktree && src.t.working.ident === "set") return { reason: "ident", path: src.path };

  // Plan.md D7: the round-trip proof of the unstaged working side comes before the merge step.
  let clean: string | null = null;
  if (src.worktree) {
    const bytes = await workingBytes(ctx, src);
    if (!("value" in bytes)) return { end: bytes };
    if (bytes.value === null) return { end: STALE };
    const written = await oidStep(ctx, blobWriteArgs(strictUtf8.decode(src.path)), bytes.value);
    if (!("value" in written)) return { end: written };
    const back = await smudged(ctx, src.path, written.value, bytes.value.length);
    if (!("value" in back)) return { end: back };
    if (back.value === null || !same(back.value, bytes.value)) return { reason: "line-endings", path: src.path };
    clean = written.value;
  }

  // Data-model §5.1: the exact shortcuts of each side run no merge, so the `merge` attribute does not apply to them.
  const shortcut = (ours: string) => (ours === base ? theirs : ours === theirs || ours === noop ? ours : null);
  const sides = [entry.oid, ...(clean === null ? [] : [clean])];
  const results: (string | null)[] = sides.map(shortcut);
  if (results.some((x) => x === null)) {
    const attribute = src.t.merge!;
    if (attribute.working !== UNSPECIFIED || attribute.index !== UNSPECIFIED) return { reason: "merge-attribute", path: src.path };
  }
  for (const [k, ours] of sides.entries()) {
    if (results[k] !== null) continue;
    const merged = await mergeFile(ctx, ours, base, theirs);
    if ("exit" in merged) {
      if (merged.exit === "overlap") return { reason: "overlap", path: src.path };
      return line === null ? { merge255: src.path } : { reason: "cannot-merge", path: src.path };
    }
    if (!("oid" in merged)) return { end: merged };
    results[k] = merged.oid;
  }
  const indexResult = results[0]!;
  const workingResult = clean === null ? null : results[1]!;

  // Data-model §5.1: the smudge of the working result and the check-in proof.
  let bytes: { oid: string; size: number; sha256: string } | null = null;
  if (workingResult !== null && workingResult !== clean) {
    const form = await smudged(ctx, src.path, workingResult, REVERT_FILE_BYTES);
    if (!("value" in form)) return { end: form };
    if (form.value === null) return { reason: "size", path: src.path };
    const proof = await checkInId(ctx, src.path, form.value);
    if (!("value" in proof)) return { end: proof };
    if (proof.value !== workingResult) return { reason: "line-endings", path: src.path };
    bytes = { oid: workingResult, size: form.value.length, sha256: sha256(form.value) };
  }

  // Spec FR-052 and research.md R7 `mode.*`: a merged entry keeps the current index mode.
  const merged: Entry = { mode: entry.mode, oid: indexResult };
  if (moved) {
    const gone = planOf(r, row, src, "remove", "delete");
    const made = planOf(r, row, dst, merged, { checkout: merged });
    if (gone === null || made === null) return { end: { code: "MALFORMED_GIT_OUTPUT" } };
    return done([
      { at: src, plan: gone },
      { at: dst, plan: made },
    ]);
  }
  const newIndex = indexResult === entry.oid ? "keep" : merged;
  const write = src.worktree ? (bytes === null ? null : { bytes }) : indexResult === entry.oid ? null : { checkout: merged };
  if (newIndex === "keep" && write === null) return done([]);
  const plan = planOf(r, row, src, newIndex, write);
  return plan === null ? { end: { code: "MALFORMED_GIT_OUTPUT" } } : done([{ at: src, plan }]);
}

// Plan.md D7 "merge results": an exit 255 refuses `binary` only when the numstat record of the row gives `-` and every path of the row has `diff` = unspecified.
async function binaryReasons(r: Review, listing: Listing, rows: readonly { row: RawEntry; ats: At[] }[]): Promise<Fact<string[]>> {
  const paths = rows.flatMap(({ row }) => (row.oldPath === undefined ? [row.path] : [row.path, row.oldPath]));
  const texts = paths.map((p) => strictUtf8.decode(p));
  const out = createCollector({ maxBytes: STATUS_LISTING_BYTES });
  const step = await stepOf(r.ctx, commitNumstatArgs(listing.base!, listing.oid, listing.objectFormat, texts), out);
  if (!("exit" in step)) return step;
  if (out.limited) return { code: "OUTPUT_LIMIT", reason: "STATUS_LISTING_BYTES" };
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const records = numstatRecords(out.take());
  if (records === null) return { code: "MALFORMED_GIT_OUTPUT" };
  const reasons: string[] = [];
  for (const { row, ats } of rows) {
    const own = records.filter((x) => same(x.names[0], oldPathOf(row)) && same(x.names[1], row.path));
    if (own.length !== 1) return { code: "MALFORMED_GIT_OUTPUT" };
    const undiffed = ats.every((a) => a.t.working.diff === UNSPECIFIED && a.t.index.diff === UNSPECIFIED);
    reasons.push(own[0]!.binary && undiffed ? "binary" : "cannot-merge");
  }
  return { value: reasons };
}

export async function observeHistory(ctx: WorkbenchContext, p: Payload, common: Common): Promise<Observation<RevertBound>> {
  const w = ctx.workspace;
  const { kind, forward } = SHAPES[p.action];
  const lines = p.action === "history-revert-lines" || p.action === "history-cherry-pick-lines";

  // Plan.md D7 step 2: memory-only checks. A shallow listing holds no file, so `shallow` comes before the file IDs.
  const listing = ctx.commits.listing(p.changesId);
  if (listing === undefined || listing.repositoryId !== w.repositoryId) return { refused: "UNKNOWN_TARGET" };
  if (listing.base === null) return unavailable("shallow");
  const ids = lines ? [p.fileId] : p.fileIds;
  if (new Set(ids).size !== ids.length) return { refused: "INVALID_REQUEST" };
  const rows: RawEntry[] = [];
  const fileIds = new Map<RawEntry, number>();
  for (const id of ids) {
    const found = ctx.commits.entry(p.changesId, id);
    if ("refused" in found) return { refused: found.refused };
    rows.push(found.entry);
    fileIds.set(found.entry, id);
  }
  let input: LineInput | null = null;
  if (lines) {
    const shown = ctx.commits.shown(p.changesId, p.fileId);
    if (shown === undefined || shown.patchId !== p.patchId) return STALE;
    // Feature 016 spec FR-021.
    if (!isDefaultView(shown.view)) return unsupported(VIEW_REFUSAL_REASONS[0]);
    const made = lineInput(shown.section, rows[0]!, p, forward);
    if (!("sub" in made)) return made;
    input = made;
  }
  if (ids.length > MULTI_FILE_ACTION_FILES) return unavailable("limit");

  // Steps 3 to 5: the snapshot, the lock, the index, and the policy.
  const found = ctx.reader.selection(w.repositoryId, w.generation, p.snapshotId);
  if (!found.ok) return { refused: found.code };
  const s = found.snapshot;
  if (s.indexFingerprint === null || s.policyFingerprint === null) {
    const c = s.completeness;
    return c.state === "limited" ? { refused: c.code, ...(c.code === "OUTPUT_LIMIT" ? { result: { reason: c.reason } } : {}) } : { code: "MALFORMED_GIT_OUTPUT" };
  }
  const unmerged = new Set(s.entries.filter((e) => e.category === "conflicted").map((e) => e.pathBytes)).size;
  if (unmerged > 0) return { refused: "CONFLICTED", result: { unmerged } };
  const locked = await lockRefusal(ctx);
  if (locked !== null) return locked;
  const index = await settled(ctx.signal, canonicalIndex(ctx, s.indexFingerprint));
  if (!("value" in index)) return index;
  if (index.value.digest !== s.indexFingerprint.rawIndexDigest) return STALE;
  let eligibility;
  try {
    eligibility = revertEligibility(index.value.raw, w.objectFormat, common.listing, w.wsl !== undefined, true);
  } catch (error) {
    if (error instanceof IndexFormatError) return { code: "MALFORMED_GIT_OUTPUT" };
    throw error;
  }
  if (!eligibility.eligible) return { refused: "UNSUPPORTED_HUNK_PROFILE", result: { reason: eligibility.reason, remedy: { text: PROFILE_TEXTS[eligibility.reason] } } };
  const policyFingerprint = policyOf(ctx.trust, w, common.listing, ctx.installation);
  if (policyFingerprint !== s.policyFingerprint) return STALE;

  // Step 6 (contract Δ3): the typed `merge.renormalize` read, when the configuration list can hold the key.
  let renormalize: "true" | "false" | "absent" = "absent";
  if (kind !== "reset" && (common.listing.inputLimited || common.listing.entries.some((e) => e.key === "merge.renormalize"))) {
    const read = await renormalizeOf(ctx);
    if (!("value" in read)) return read;
    renormalize = read.value;
    if (renormalize === "true") return unavailable("merge-renormalize");
  }

  // Step 7: the rows in tree order, with the listing reasons first.
  const ordered = byTree(rows.map((row) => ({ row, path: row.path }))).map((x) => x.row);
  const reasons: FileReason[] = [];
  const live: RawEntry[] = [];
  for (const row of ordered) {
    const reason = listingReason(row, lines);
    if (reason === null && input !== null && "reason" in input.sub) reasons.push({ pathBytes: b64(row.path), reason: input.sub.reason });
    else if (reason !== null) reasons.push({ pathBytes: b64(row.path), reason });
    else live.push(row);
  }
  // The paths of each row (data-model §4): a target with `write` gets a checkout and can be absent.
  const targetsOf = (row: RawEntry): { path: Uint8Array; target: Side; write: boolean }[] => {
    const P = sideAt(row, 0);
    const C = sideAt(row, 1);
    if (kind === "reset") {
      if (forward) return [{ path: row.path, target: C, write: C !== "absent" }];
      return row.status === "R" ? [{ path: oldPathOf(row), target: P, write: true }, { path: row.path, target: "absent", write: false }] : [{ path: row.path, target: P, write: P !== "absent" }];
    }
    const paths = [{ path: oldPathOf(row), side: P }, ...(row.status === "R" ? [{ path: row.path, side: C }] : [])];
    return paths.map(({ path, side }) => ({ path, target: side, write: true }));
  };
  const wanted = new Map<string, { path: Uint8Array; write: boolean }>();
  for (const row of live)
    for (const t of targetsOf(row)) {
      const key = latin1(t.path);
      wanted.set(key, { path: t.path, write: (wanted.get(key)?.write ?? false) || t.write });
    }
  const targets = byTree([...wanted.values()]);
  const ats = new Map<string, At>();
  if (targets.length > 0) {
    const facts = await targetFacts(
      ctx,
      targets.map((t) => ({ path: t.path, names: namesOf(t.path)!, write: t.write })),
      kind !== "reset",
    );
    if (!("value" in facts)) return facts;
    // Data-model §5.3: the parent paths of each absent target join the index read, for the folder and file conflict.
    const parents = targets.flatMap((t, i) => (facts.value[i]!.fact.kind === "absent" && t.write ? namesOf(t.path)!.slice(0, -1).map((_, d) => new Uint8Array(Buffer.from(namesOf(t.path)!.slice(0, d + 1).join("/")))) : []));
    const listed = await indexListing(ctx, [...targets.map((t) => t.path), ...parents]);
    if (!("value" in listed)) return listed;
    const stage0 = new Map<string, Entry & { flagged: boolean }>();
    for (const e of listed.value) {
      // The snapshot refused unmerged entries, so a later one is a changed index.
      if (e.stage !== 0) return STALE;
      stage0.set(latin1(e.path), { mode: e.mode, oid: e.oid, flagged: e.assumeUnchanged || e.skipWorktree });
    }
    const keys = [...stage0.keys()];
    // Data-model §5.3: `.git` in each existing parent folder of an absent target with a write.
    const dotGit = targets.flatMap((t, i) => {
      const f = facts.value[i]!;
      const names = namesOf(t.path)!;
      return f.fact.kind === "absent" && t.write ? f.parents.flatMap((q, d) => (q.kind === "directory" ? [{ i, path: [...names.slice(0, d + 1), ".git"] }] : [])) : [];
    });
    const dotFacts = dotGit.length === 0 ? { value: [] as FileFact[] } : await factsOf(ctx, dotGit.map((d) => ({ root: "worktreeRoot" as const, path: d.path })), { digest: false });
    if (!("value" in dotFacts)) return dotFacts;
    const nested = new Set(dotGit.flatMap((d, k) => (dotFacts.value[k]!.kind === "absent" ? [] : [d.i])));
    const byPath = new Map<string, ChangeEntry[]>();
    for (const e of s.entries) {
      if (e.category === "untracked") continue;
      if (e.flags === undefined || e.modes === undefined || e.oids === undefined) return { code: "MALFORMED_GIT_OUTPUT" };
      for (const key of [e.pathBytes, ...(e.sourcePathBytes === undefined ? [] : [e.sourcePathBytes])].map((x) => latin1(bytesOf(x)))) byPath.set(key, [...(byPath.get(key) ?? []), e]);
    }
    // One `withIntentToAdd` read for the shown entries of every target.
    const flagged = await withIntentToAdd(ctx, [...new Set(targets.flatMap((t) => byPath.get(latin1(t.path)) ?? []))], s.head, index.value.raw);
    if (!("value" in flagged)) return flagged;
    const byId = new Map(flagged.value.map((e) => [e.entryId, e]));
    for (const [i, t] of targets.entries()) {
      const key = latin1(t.path);
      const found = stage0.get(key);
      const shown = (byPath.get(key) ?? []).map((e) => byId.get(e.entryId) ?? e);
      const names = namesOf(t.path)!;
      const prefix = `${key}/`;
      const conflict = found === undefined && (names.slice(0, -1).some((_, d) => stage0.has(latin1(Buffer.from(names.slice(0, d + 1).join("/"))))) || keys.some((k) => k.startsWith(prefix)));
      ats.set(key, {
        path: t.path,
        names,
        entry: found === undefined ? "absent" : { mode: found.mode, oid: found.oid },
        flagged: found?.flagged ?? false,
        t: facts.value[i]!,
        shown,
        // A rename record names the worktree change of its own path only.
        worktree: shown.some((e) => e.pathBytes === b64(t.path) && e.xy !== undefined && e.xy[1] !== "."),
        conflict,
        nested: nested.has(i),
      });
    }
    if ([...ats.values()].some((a) => factReason(a.t.fact) === "unreadable")) return unavailable("unreadable");
    // Contract Δ3 status re-read: the status of the row paths cannot pair a staged rename with a path outside the row, so that record is a changed selection.
    // A porcelain v2 rename record that pairs exactly the row's old and new paths is the row's own rename (data-model §5.1, §5.4).
    for (const row of live)
      for (const t of targetsOf(row))
        for (const e of ats.get(latin1(t.path))!.shown)
          if (e.sourcePathBytes !== undefined && !(row.oldPath !== undefined && [e.pathBytes, e.sourcePathBytes].every((x) => x === b64(row.path) || x === b64(row.oldPath!)) && e.pathBytes !== e.sourcePathBytes)) return STALE;
  }

  // Contract Δ3: the blob sizes of P, C, the index blobs, and the line blob, for the size rule and the missing objects.
  const oids = live.flatMap((row) => [...[sideAt(row, 0), sideAt(row, 1)].flatMap((x) => (x === "absent" ? [] : [x.oid])), ...targetsOf(row).flatMap((t) => (ats.get(latin1(t.path))!.entry === "absent" ? [] : [(ats.get(latin1(t.path))!.entry as Entry).oid]))]);
  const sizes = await blobSizes(ctx, oids);
  if (!("value" in sizes)) return sizes;
  const review: Review = { ctx, common, forward, sizes: sizes.value, fileId: (row) => fileIds.get(row)! };

  const planned: { row: RawEntry; plans: PathPlan[] }[] = [];
  const unchanged: number[] = [];
  const pending: { row: RawEntry; ats: At[]; path: Uint8Array }[] = [];
  for (const row of live) {
    const pair = row.status === "R" ? [row.path, oldPathOf(row)] : [];
    let end: RowEnd;
    if (kind === "reset") {
      const plans: PathPlan[] = [];
      end = { plans, changed: false };
      for (const t of targetsOf(row)) {
        const one = await resetPath(review, row, ats.get(latin1(t.path))!, t.target, pair);
        if (!("plans" in one)) {
          end = one;
          break;
        }
        plans.push(...one.plans);
      }
    } else {
      const lineArg = input === null ? null : { input, built: () => lineTheirs(review, row, input!) };
      end = await mergeRow(review, row, ats, lineArg);
    }
    if ("end" in end) return end.end;
    // Contract gap: the refused-file schema has no `nested-repository`, so it refuses the whole set without a file list.
    if ("reason" in end && end.reason === "nested-repository") return unavailable("nested-repository");
    if ("reason" in end) reasons.push({ pathBytes: b64(end.path), reason: end.reason });
    else if ("merge255" in end) pending.push({ row, ats: targetsOf(row).map((t) => ats.get(latin1(t.path))!), path: end.merge255 });
    else if (end.plans.length === 0) unchanged.push(fileIds.get(row)!);
    else planned.push({ row, plans: end.plans });
  }
  if (pending.length > 0) {
    const decided = await binaryReasons(review, listing, pending);
    if (!("value" in decided)) return decided;
    pending.forEach((x, k) => reasons.push({ pathBytes: b64(x.path), reason: decided.value[k]! }));
  }
  if (reasons.length > 0) {
    if (lines) {
      const reason = reasons[0]!.reason;
      return SUPPORT.includes(reason) || ["new-file", "deleted-file", "eof-newline", "context-only"].includes(reason) ? unsupported(reason) : unavailable(reason as never);
    }
    return fileRefusal(reasons, []);
  }

  // The `checkout` sizes of the new index entries, for the deadlines of plan.md D5a.
  const all = byTree(planned.flatMap((x) => x.plans.map((pp) => ({ ...pp, path: pp.at.path }))));
  const sources = await blobSizes(ctx, all.flatMap((pp) => (pp.plan.source === null || sizes.value.has(pp.plan.source.oid) ? [] : [pp.plan.source.oid])));
  if (!("value" in sources)) return sources;
  for (const pp of all) {
    if (pp.plan.source === null) continue;
    const size = sizes.value.get(pp.plan.source.oid) ?? sources.value.get(pp.plan.source.oid);
    if (typeof size !== "number") return { code: "MALFORMED_GIT_OUTPUT" };
    pp.plan.source.size = size;
  }

  // Step 8: the status of every target path again. A rename row keeps both paths in one process.
  const items = live.map((row) => ({ path: row.path, entry: { entryId: "", category: "staged" as const, ...(row.oldPath === undefined ? {} : { sourcePathBytes: b64(row.oldPath) }) } }));
  const status = await sameEntries(ctx, ctx.installation, { items, snapshot: s });
  if (typeof status === "object") return "stop" in status ? status : failureOf(status);
  if (!status) return STALE;
  // Step 9.
  if (all.length === 0) return unavailable("nothing-to-revert");

  const outside = await outsideOf(ctx, common, listing.oid);
  if (!("value" in outside)) return outside;
  const history = {
    commit: listing.oid,
    base: listing.base,
    parent: listing.parents > 1 ? listing.parent + 1 : null,
    outside: outside.value,
    renormalize,
    merge: [...ats.values()].map((a) => a.t.merge ?? null),
    unchanged: unchanged.sort((a, b) => a - b),
  };
  const bound: RevertBound = {
    action: p.action,
    snapshotId: p.snapshotId,
    policyFingerprint,
    indexLock: "absent",
    index: index.value.digest,
    files: all.map((pp) => pp.plan),
    attributes: all.map((pp) => ({ working: pp.at.t.working, index: pp.at.t.index })),
    line: null,
    history,
  };
  return { bound, plan: planFor(p, kind, forward, history, ordered, planned) };
}

// Data-model §6 and §6.1: the theirs blob of a line review, written as a loose blob (research.md R5).
async function lineTheirs(r: Review, row: RawEntry, input: LineInput): Promise<Fact<string> | Refused | "size"> {
  const { ctx } = r;
  const P = sideAt(row, 0) as Entry;
  const C = sideAt(row, 1) as Entry;
  const [start, end] = r.forward ? [P, C] : [C, P];
  const out = createCollector({ maxBytes: COMPARED_RAW_VERSION_BYTES });
  const step = await stepOf(ctx, blobArgs(start.oid, ctx.workspace.objectFormat), out);
  if (!("exit" in step)) return step;
  if (out.limited) return "size";
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const blob = out.take();
  // The fit proof: every hunk of the shown patch turns the start blob into the end blob.
  let side: Uint8Array | null = blob;
  for (const h of [...input.hunks].reverse()) side = side === null ? null : applyToContent(side, h, !r.forward);
  if (side === null || blobId(side, ctx.workspace.objectFormat) !== end.oid || !input.sub.ok) return { code: "MALFORMED_GIT_OUTPUT" };
  const theirs = applyToContent(blob, input.sub.hunk, !r.forward);
  if (theirs === null) return { code: "MALFORMED_GIT_OUTPUT" };
  const written = await oidStep(ctx, rawBlobWriteArgs(), theirs);
  if (!("value" in written)) return written;
  return written.value === blobId(theirs, ctx.workspace.objectFormat) ? written : { code: "MALFORMED_GIT_OUTPUT" };
}

// Data-model §7: the plan of each action. The counts take only the files with a write.
function planFor(p: Payload, kind: "merge" | "reset" | "lines", forward: boolean, h: { commit: string; base: string; parent: number | null; outside: boolean }, ordered: readonly RawEntry[], planned: readonly { row: RawEntry; plans: PathPlan[] }[]): Record<string, unknown> {
  const head = { commit: h.commit, base: h.base, parent: h.parent, outside: h.outside };
  if (kind === "lines") return { ...head, fileBytes: b64(ordered[0]!.path), lines: (p as LinePayload).lines?.length ?? null };
  const count = ordered.length;
  const paths = ordered.slice(0, CONFIRMATION_PATHS).map((row) => b64(row.path));
  const status = (s: RawEntry["status"]) => planned.filter((x) => x.row.status === s).length;
  const unchanged = count - planned.length;
  if (kind === "merge") return { ...head, count, paths, added: status("A"), deleted: status("D"), renamed: status("R"), unchanged };
  // Data-model §5.2 and §5.5: `local` names the paths with a staged or unstaged change, and `later` the paths whose entry differs from C.
  const listed = (pick: (pp: PathPlan, row: RawEntry) => boolean) => {
    const chosen = byTree(planned.flatMap((x) => x.plans.filter((pp) => pick(pp, x.row)).map((pp) => ({ path: pp.at.path }))));
    return { count: chosen.length, paths: chosen.slice(0, CONFIRMATION_PATHS).map((x) => b64(x.path)) };
  };
  const local = listed((pp) => pp.at.shown.length > 0);
  if (forward) return { ...head, count, paths, deleted: status("D"), renamed: status("R"), unchanged, local };
  const later = listed((pp, row) => {
    const c = same(pp.at.path, row.path) ? sideAt(row, 1) : "absent";
    return !sameEntry(pp.at.entry, c) && pp.at.entry !== "absent";
  });
  return { ...head, count, paths, added: status("A"), renamed: status("R"), local, later };
}

for (const action of Object.keys(HISTORY_MARKERS) as HistoryAction[]) registerHistoryRun(action, (ctx, p, common) => observeHistory(ctx, p as Payload, common));
