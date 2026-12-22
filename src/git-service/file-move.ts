// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 013 plan.md D8 and D9, data-model §7 and §9: the review and the run of `rename-file` and `stop-tracking`.
// The run publishes an index candidate through the 008 frame (`publishIndexPart`). Then `rename-file` sends `fileMove`, and the shell moves the working file.
// No Git command writes a working file. A fresh read decides every outcome.

import { FileIdentity, PhysicalIdentity, WslIdentity } from "../contracts/channel";
import type { ErrorCode } from "../contracts/errors";
import { GITLINK } from "../contracts/git-mode";
import { DIAGNOSTIC_RETAINED_BYTES_PER_STREAM } from "../contracts/limits";
import { treeRecord } from "./blame";
import { attributeArgs, blameTreeArgs, statusNoRenamesArgs } from "./commands";
import { IndexFormatError, rawIndexEntries } from "./eligibility";
import { createCollector, RunnerRefusal, type FileFact, type FileMoveResult } from "./git-runner";
import { indexListing } from "./history-revert";
import { canonicalIndex, isStop, PROFILE_TEXTS, settled, stepOf, type Fact, type Failure, type PrepareOptions, type Stop } from "./hunk-publish";
import { NO_FILE } from "./identity";
import { prepareFiles, type Admitted, type FileItem } from "./multi-publish";
import { contextOf, latin1 } from "./read-steps";
import { unavailable, type Refused } from "./ref-facts";
import { attributesOf, b64, bytesOf, factsOf, indexEntriesOf, lockRefusal, namesOf, nativePath, pathBatches, publishIndexPart, revertEligibility, sameEntry, STALE, type Entry, type PartEnd, type Snapshot } from "./revert";
import type { Head, LimitName } from "./snapshot";
import { intentToAddRecord, policyOf, type parseIndexListing } from "./status";
import { createStatusParser, statusCollector } from "./status-parser";
import { registerWorkbenchAction, type Common, type Observation, type PayloadOf, type WorkbenchContext, type WorkbenchRun } from "./workbench-review";

type Action = "rename-file" | "stop-tracking";
type Payload = PayloadOf<Action>;
type Attributes = Record<string, string>;
type Working = { identity: PhysicalIdentity; size: number; sha256: string };

// Data-model §7: the facts that the run observes again and compares (`staleOf`).
interface MoveBound {
  action: Action;
  snapshotId: string;
  policyFingerprint: string;
  // The raw index digest of the shown read.
  index: string | null;
  path: string;
  entry: Entry;
  // The working attributes of each index path that the candidate changes, in candidate order.
  attributes: Attributes[];
  // `rename-file` only.
  to: string | null;
  working: Working | null;
}

type Listed = NonNullable<ReturnType<typeof parseIndexListing>>[number];

// The steps of the review that both actions share. `listed`: the `ls-files` entries of the row path and of the extra paths, and the entries below them.
interface Frame {
  s: Snapshot;
  path: Uint8Array;
  names: string[];
  entry: Listed;
  listed: Listed[];
  index: string | null;
  policyFingerprint: string;
  intentToAdd: boolean;
}

const SILENT: PrepareOptions = { registry: { progress: () => {} } };
const SYMLINK = "120000";
const REGULAR: readonly string[] = ["100644", "100755"];
const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;
const below = (path: Uint8Array, folder: Uint8Array) => path.length > folder.length && path[folder.length] === 0x2f && same(path.subarray(0, folder.length), folder);
const flagged = (f: Frame) => f.entry.assumeUnchanged || f.entry.skipWorktree || f.intentToAdd;

// The listing row of the payload and its worktree names. A name that fails the component rule refuses `path` before any Git process (012 research R8).
function rowOf(ctx: WorkbenchContext, p: Payload): { path: Uint8Array; names: string[] } | Refused {
  const listing = ctx.commits.listing(p.changesId);
  if (listing === undefined || listing.repositoryId !== ctx.workspace.repositoryId) return { refused: "UNKNOWN_TARGET" };
  const found = ctx.commits.entry(p.changesId, p.fileId);
  if ("refused" in found) return { refused: found.refused };
  const names = namesOf(found.entry.path);
  return names === null ? unavailable("path") : { path: found.entry.path, names };
}

// Plan.md D8 and D9 review: the snapshot, the lock, the index, its eligibility, and the stage-0 entry of the row path.
async function frameOf(ctx: WorkbenchContext, p: Payload, common: Common, row: { path: Uint8Array; names: string[] }, extra: readonly Uint8Array[]): Promise<Frame | Refused | Failure | Stop> {
  const w = ctx.workspace;
  const found = ctx.reader.selection(w.repositoryId, w.generation, p.snapshotId);
  if (!found.ok) return { refused: found.code };
  const s = found.snapshot;
  if (s.indexFingerprint === null || s.policyFingerprint === null) {
    const c = s.completeness;
    return c.state === "limited" ? { refused: c.code, ...(c.code === "OUTPUT_LIMIT" ? { result: { reason: c.reason } } : {}) } : { code: "MALFORMED_GIT_OUTPUT" };
  }
  const unmerged = new Set(s.entries.filter((e) => e.category === "conflicted").map((e) => e.pathBytes)).size;
  if (unmerged > 0) return { refused: "CONFLICTED", result: { unmerged } };
  // Plan.md D9 binds "equals HEAD" to the shown status read.
  if (!Bun.deepEquals(s.head, common.head, true)) return STALE;
  const locked = await lockRefusal(ctx);
  if (locked !== null) return locked;
  const index = await settled(ctx.signal, canonicalIndex(ctx, s.indexFingerprint));
  if (!("value" in index)) return index;
  if (index.value.digest !== s.indexFingerprint.rawIndexDigest) return STALE;
  let eligibility;
  // `ls-files -v` prints no intent-to-add tag. The index bytes hold the exact flag. Without them (a WSL route), `intentToAddOf` decides.
  let intentToAdd: boolean | undefined;
  try {
    eligibility = revertEligibility(index.value.raw, w.objectFormat, common.listing, w.wsl !== undefined, true);
    const raw = index.value.raw;
    if (eligibility.eligible && raw instanceof Uint8Array) intentToAdd = rawIndexEntries(raw, w.objectFormat).entries.some((e) => e.intentToAdd && same(e.path, row.path));
  } catch (error) {
    if (error instanceof IndexFormatError) return { code: "MALFORMED_GIT_OUTPUT" };
    throw error;
  }
  if (!eligibility.eligible) return { refused: "UNSUPPORTED_HUNK_PROFILE", result: { reason: eligibility.reason, remedy: { text: PROFILE_TEXTS[eligibility.reason] } } };
  const policyFingerprint = policyOf(ctx.trust, w, common.listing, ctx.installation);
  if (policyFingerprint !== s.policyFingerprint) return STALE;
  const listed = await indexListing(ctx, [row.path, ...extra]);
  if (!("value" in listed)) return listed;
  const own = listed.value.filter((e) => same(e.path, row.path));
  if (own.length === 0) return unavailable("untracked");
  // The snapshot refused unmerged paths, so an entry above stage 0 is a changed index.
  if (own.length !== 1 || own[0]!.stage !== 0) return STALE;
  if (intentToAdd === undefined) {
    const read = await intentToAddOf(ctx, row.path, common.head);
    if (!("value" in read)) return read;
    intentToAdd = read.value;
  }
  return { s, path: row.path, names: row.names, entry: own[0]!, listed: listed.value, index: index.value.digest, policyFingerprint, intentToAdd };
}

// The intent-to-add flag of a stage-0 entry from a status record of its path, without rename detection (`intentToAddRecord`).
// A `.D` record also needs the HEAD tree: Git v2.55.0 gives a visible stage-0 entry without a non-tree HEAD entry X `A`.
// Sources: `do_oneway_diff` (diff-lib.c :453-459) and `wt_status_collect_changes_initial` (wt-status.c :742, :755) for an unborn HEAD.
async function intentToAddOf(ctx: WorkbenchContext, path: Uint8Array, head: Head): Promise<Fact<boolean> | Refused> {
  const objectFormat = ctx.workspace.objectFormat;
  const args = (texts: string[]) => [...statusNoRenamesArgs(), "--", ...texts];
  const batch = pathBatches(ctx, [path], args)?.[0];
  if (batch === undefined) return unavailable("path");
  const parser = createStatusParser(objectFormat);
  const step = await stepOf(ctx, args(batch), statusCollector(parser));
  if (!("exit" in step)) return step;
  const parsed = parser.end();
  if (parsed.state === "limited") return { code: "OUTPUT_LIMIT", reason: parsed.reason as LimitName };
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  if (parsed.state === "failed") return { code: "MALFORMED_GIT_OUTPUT" };
  const record = parsed.records.find((r) => r.kind === "ordinary" && same(r.path.bytes, path));
  if (record?.kind !== "ordinary") return { value: false };
  if (record.xy !== ".D") return { value: intentToAddRecord(record) };
  if (head.state === "unborn") return { value: true };
  const out = createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM });
  const tree = await stepOf(ctx, blameTreeArgs(head.oid, objectFormat, batch[0]!), out);
  if (!("exit" in tree)) return tree;
  if (tree.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const entry = out.limited ? null : treeRecord(out.take(), path, objectFormat);
  if (entry === null) return { code: "MALFORMED_GIT_OUTPUT" };
  return { value: entry === "none" || entry.type === "tree" };
}

// Contract §6 "Process fields": the physical identity of each path. `absent` names a path that the open did not find.
export async function identitiesOf(ctx: WorkbenchContext, paths: readonly string[]): Promise<{ value: (PhysicalIdentity | "absent")[] } | Refused | Failure | Stop> {
  let replies;
  try {
    replies = await ctx.runner.identities(ctx.operationId, contextOf(ctx.workspace), paths, ctx.signal);
  } catch (error) {
    if (error instanceof RunnerRefusal) return { code: error.code };
    throw error;
  }
  if (!Array.isArray(replies)) return { stop: replies.stop };
  if (replies.length !== paths.length) return { code: "MALFORMED_GIT_OUTPUT" };
  const value: (PhysicalIdentity | "absent")[] = [];
  for (const reply of replies) {
    // A WSL route replies only the WSL form, and a Windows route only the Windows form.
    const identity = ctx.workspace.wsl === undefined ? FileIdentity.safeParse(reply) : WslIdentity.safeParse(reply);
    if (identity.success && !("fileId" in identity.data && NO_FILE.test(identity.data.fileId))) value.push(identity.data);
    else if (typeof reply === "object" && reply !== null && "reason" in reply && reply.reason === "absent") value.push("absent");
    else return { refused: "UNSUPPORTED_REPOSITORY" };
  }
  return { value };
}

// Plan.md D8 review. Memory checks come first, so a bad target starts no Git process.
async function observeRename(ctx: WorkbenchContext, p: PayloadOf<"rename-file">, common: Common): Promise<Observation<MoveBound>> {
  const w = ctx.workspace;
  const row = rowOf(ctx, p);
  if ("refused" in row) return row;
  const to = bytesOf(p.to);
  // The payload schema refuses a `to` that is not strict UTF-8 (contract Δ8), so `namesOf` fails here only for the component rule.
  // Windows reaches WSL files through UNC paths, so the rule also applies to a WSL rename (plan.md D8).
  const toNames = namesOf(to);
  if (toNames === null) return unavailable("target-name");
  if (same(to, row.path)) return unavailable("same-path");
  const f = await frameOf(ctx, p, common, row, [to]);
  if (!("s" in f)) return f;
  if (f.entry.mode === SYMLINK) return unavailable("link");
  if (f.entry.mode === GITLINK) return unavailable("submodule");
  if (!REGULAR.includes(f.entry.mode)) return { code: "MALFORMED_GIT_OUTPUT" };
  if (flagged(f)) return unavailable("index-flag");
  // git-ls-files(1): a literal pathspec lists the path and every entry below it.
  if (f.listed.some((e) => same(e.path, to) || below(e.path, to))) return unavailable("target-tracked");

  // The source, each parent folder of the target, and the target. Only a `detail` request may stream outside a revert marker (contract Δ6).
  const parents = toNames.slice(0, -1).map((_, depth) => toNames.slice(0, depth + 1));
  const facts = await factsOf(ctx, [f.names, ...parents, toNames].map((path) => ({ root: "worktreeRoot" as const, path })), { digest: true, detail: true, stream: true });
  if (!("value" in facts)) return facts;
  const source = facts.value[0]!;
  const target = facts.value[facts.value.length - 1]!;
  // A walk below a parent that is no folder can stop with an error fact, so the parents decide before the target.
  const parent = facts.value.slice(1, -1).find((x) => x.kind !== "directory");
  if (source.kind === "error" || parent?.kind === "error") return unavailable("unreadable");
  if (source.kind === "absent") return unavailable("absent");
  if (source.kind === "link") return unavailable("link");
  if (source.kind !== "file") return unavailable("not-regular");
  if (source.digest === undefined) return { code: "MALFORMED_GIT_OUTPUT" };
  if (parent !== undefined) return unavailable("target-folder");
  if (target.kind === "error") return unavailable("unreadable");
  if (target.kind !== "absent" && target.kind !== "file") return unavailable("target-exists");
  // Plan.md D13: the WSL move script links within the file system of the worktree root, so a WSL review also reads the root identity.
  const root = w.wsl === undefined ? [] : [w.worktreeRoot];
  const ids = await identitiesOf(ctx, [nativePath(w, f.names), ...root, ...(target.kind === "file" ? [nativePath(w, toNames)] : [])]);
  if (!("value" in ids)) return ids;
  const v = ids.value;
  const identity = v[0]!;
  const [top, other] = w.wsl === undefined ? [undefined, v[1]] : [v[1], v[2]];
  // The facts named a file at both paths, so an absent identity is a changed working tree.
  if (identity === "absent" || other === "absent" || top === "absent") return STALE;
  if (top !== undefined && !("fileSystemId" in identity && "fileSystemId" in top && top.fileSystemId === identity.fileSystemId)) return { refused: "UNSUPPORTED_REPOSITORY" };
  // Plan.md D8: on Windows, a target that opens to the source file differs from it only in letter case.
  // On WSL, the same inode under another name is also a hard link, so the reply names only the existing target.
  if (other !== undefined) {
    const sameFile = "fileId" in other && "fileId" in identity && other.volumeSerial === identity.volumeSerial && other.fileId === identity.fileId;
    return unavailable(sameFile ? "case-only" : "target-exists");
  }

  const attributes = await attributesOf(ctx, [f.path, to], attributeArgs());
  if (!("value" in attributes)) return attributes;
  const bound: MoveBound = {
    action: "rename-file",
    snapshotId: p.snapshotId,
    policyFingerprint: f.policyFingerprint,
    index: f.index,
    path: b64(f.path),
    entry: { mode: f.entry.mode, oid: f.entry.oid },
    attributes: attributes.value,
    to: b64(to),
    working: { identity, size: source.size, sha256: source.digest },
  };
  return { bound, plan: { from: bound.path, to: bound.to } };
}

// Plan.md D9 review. The working file is never read.
async function observeStop(ctx: WorkbenchContext, p: PayloadOf<"stop-tracking">, common: Common): Promise<Observation<MoveBound>> {
  const row = rowOf(ctx, p);
  if ("refused" in row) return row;
  const f = await frameOf(ctx, p, common, row, []);
  if (!("s" in f)) return f;
  if (f.entry.mode === GITLINK) return unavailable("submodule");
  if (flagged(f)) return unavailable("index-flag");
  if (common.head.state === "unborn") return unavailable("unborn");
  // Plan.md D9: the entry equals HEAD when status lists no record of the path, or only its worktree letter. A rename record names its source path too.
  const records = f.s.entries.filter((e) => e.category !== "untracked" && [e.pathBytes, e.sourcePathBytes].some((x) => x !== undefined && same(bytesOf(x), f.path)));
  if (records.some((e) => e.xy?.[0] !== ".")) return unavailable("staged");
  const attributes = await attributesOf(ctx, [f.path], attributeArgs());
  if (!("value" in attributes)) return attributes;
  const bound: MoveBound = {
    action: "stop-tracking",
    snapshotId: p.snapshotId,
    policyFingerprint: f.policyFingerprint,
    index: f.index,
    path: b64(f.path),
    entry: { mode: f.entry.mode, oid: f.entry.oid },
    attributes: attributes.value,
    to: null,
    working: null,
  };
  return { bound, plan: { path: bound.path } };
}

// Plan.md D8 run step 2 and D9: the candidate lines `0 <zero-oid> TAB <path>` and, for a rename, `<mode> <oid> TAB <to>`, in one `update-index --index-info`.
function itemsOf(p: Payload, b: MoveBound, s: Snapshot): FileItem[] {
  const zero = "0".repeat(b.entry.oid.length);
  const lines: { path: Uint8Array; mode: number; objectId: string }[] = [{ path: bytesOf(b.path), mode: 0, objectId: zero }];
  if (b.to !== null) lines.push({ path: bytesOf(b.to), mode: Number.parseInt(b.entry.mode, 8), objectId: b.entry.oid });
  return lines.map((line, i) => {
    // `sameEntries` reads the status of a staged rename and its source in one process, so the item names that source.
    const shown = s.entries.find((e) => e.category === "staged" && same(bytesOf(e.pathBytes), line.path));
    return {
      entry: { entryId: String(p.fileId), category: "staged", ...(shown?.sourcePathBytes === undefined ? {} : { sourcePathBytes: shown.sourcePathBytes }) },
      path: line.path,
      action: { direction: "unstage", changedPaths: [line] },
      // `unstage` reads no working facts and no working file (multi-publish.ts `prepareFiles`).
      facts: { type: "absent" },
      attributes: b.attributes[i]!,
      working: null,
    };
  });
}

// Plan.md D8 and D9 run: the publication, then `fileMove` for a rename, then the fresh read.
async function runMove(r: WorkbenchRun, p: Payload, b: MoveBound): Promise<void> {
  const { ctx, q } = r;
  const w = ctx.workspace;
  const result = { action: b.action };
  const found = ctx.reader.selection(w.repositoryId, w.generation, b.snapshotId);
  let part: PartEnd;
  if (!found.ok) part = { ending: { code: found.code }, publishing: false, owned: true };
  else {
    const s = found.snapshot;
    const admitted: Admitted = {
      approval: { binding: { head: s.head, index: s.indexFingerprint!, operationState: s.operationState, policyFingerprint: s.policyFingerprint!, entry: { pathBytes: "", category: "unstaged" } } },
      direction: "unstage",
      items: itemsOf(p, b, s),
      snapshot: s,
    };
    part = await publishIndexPart(r, s, { pathBytes: b.path, prepare: (x) => prepareFiles(SILENT, admitted, x, ctx.installation) });
  }
  const ending = part.ending;
  // Contract §9 "publish without a typed result", or an owned file that stays: the fresh read cannot decide the outcome.
  const indexUnknown = part.publishing || !part.owned;
  const path = bytesOf(b.path);
  const to = b.to === null ? null : bytesOf(b.to);
  let reply: FileMoveResult | null = null;
  let failure: ErrorCode | null = null;
  // After the publication, the run always sends `fileMove`, so a Cancel cannot leave a moved index without a shell reply.
  if (to !== null && b.working !== null && !indexUnknown && "published" in ending) {
    try {
      // Plan.md D13: the WSL move script also compares the bound size.
      const size = w.wsl === undefined ? {} : { size: b.working.size };
      reply = await r.fileMove({ operationId: ctx.operationId, repositoryId: w.repositoryId, from: nativePath(w, namesOf(path)!), to: nativePath(w, namesOf(to)!), identity: b.working.identity, ...size });
    } catch (error) {
      if (!(error instanceof RunnerRefusal)) throw error;
      failure = error.code;
    }
  }
  const settled_ = await r.reconcile([]);
  if (settled_ === null || indexUnknown) return r.unknown({ code: "GIT_FAILED" }, result);

  // Plan.md D8 step 5 and D9: the fresh index entries, and for a rename the fresh facts of both names.
  const paths = to === null ? [path] : [path, to];
  const fresh = await indexEntriesOf(q, paths);
  if (!("value" in fresh)) return r.unknown("code" in fresh ? { code: fresh.code } : fresh, result);
  const [oldEntry, newEntry] = paths.map((x) => fresh.value.get(latin1(x)) ?? ("absent" as const));
  const indexSame = sameEntry(oldEntry!, b.entry) && (newEntry === undefined || newEntry === "absent");
  let files: FileFact[] = [];
  if (to !== null) {
    const facts = await factsOf(q, paths.map((x) => ({ root: "worktreeRoot" as const, path: namesOf(x)! })), { digest: true, detail: true, stream: true });
    if (!("value" in facts)) return r.unknown("code" in facts ? { code: facts.code } : facts, result);
    files = facts.value;
    // A fresh `error` fact cannot tell where the file is, so the outcome stays unknown (contract §8).
    if (files.some((x) => x.kind === "error")) return r.unknown({ code: "GIT_FAILED" }, result);
  }
  const [from, at] = files;
  const fileSame = to === null || (from!.kind === "file" && at!.kind === "absent");

  if (to === null && oldEntry === "absent") return r.finish({ type: "intended-effects-confirmed" }, { ...result, outcome: "untracked" });
  if (to !== null && oldEntry === "absent" && sameEntry(newEntry!, b.entry)) {
    if (from!.kind === "absent" && at!.kind === "file") return r.finish({ type: at!.digest === b.working!.sha256 ? "intended-effects-confirmed" : "differing-effects" }, { ...result, outcome: "renamed" });
    // Data-model §9 `index-only`: exactly one of the reply reason, the reply HRESULT, the WSL reply code, and the 001 code of a generic shell refusal.
    // A `target-exists` reply names a file that another program put at the new path, so only the old path decides there.
    const kept = from!.kind === "file" && reply?.result === "refused" && reply.reason === "target-exists";
    if ((fileSame || kept) && reply?.result === "refused") return r.finish({ type: "failed-with-effects" }, { ...result, outcome: "index-only", reason: reply.reason });
    if (fileSame && reply?.result === "failed") return r.finish({ type: "failed-with-effects" }, { ...result, outcome: "index-only", hresult: reply.hresult });
    if (fileSame && reply?.result === "error") return r.finish({ type: "failed-with-effects" }, { ...result, outcome: "index-only", error: reply.code });
    if (fileSame && failure !== null) return r.finish({ type: "failed-with-effects" }, { ...result, outcome: "index-only", code: failure });
    // Spec FR-057: the WSL `rm` failed after a good `ln`, so both names stay.
    if (reply?.result === "both-names" && from!.kind === "file" && at!.kind === "file") return r.finish({ type: "failed-with-effects" }, { ...result, outcome: "both-names" });
  }
  // Another state than the plan and the unchanged state: no outcome of data-model §9 names it.
  if (!indexSame || !fileSame) return r.unknown({ code: failure ?? "GIT_FAILED" }, result);

  // Nothing changed: the code of the index part, as `runRevert` maps it.
  const value = { ...result, outcome: "unchanged", ...("outputTail" in ending && ending.outputTail !== undefined ? { outputTail: ending.outputTail } : {}) };
  if (isStop(ending)) return r.finish(ending.stop === "canceled" ? { type: "no-effects", observed: "canceled" } : { type: "no-effects", observed: "failed", code: "DEADLINE" }, value);
  // Contract Δ9: a bound fact that changed after the review is STALE_REVIEW.
  const code: ErrorCode = "published" in ending ? (failure ?? "GIT_FAILED") : ending.code === "STALE_SELECTION" ? "STALE_REVIEW" : ending.code;
  const reason = code === "OUTPUT_LIMIT" && "reason" in ending && ending.reason !== undefined ? { reason: ending.reason } : {};
  r.finish({ type: "no-effects", observed: "failed", code, ...reason }, value);
}

registerWorkbenchAction<"rename-file", MoveBound>("rename-file", { observe: observeRename, started: () => "rename-file", observeBefore: false, run: runMove });
registerWorkbenchAction<"stop-tracking", MoveBound>("stop-tracking", { observe: observeStop, started: () => "stop-tracking", observeBefore: false, run: runMove });
