// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 004 contract Δ3 `switch`, plan.md D3, data-model §3, and spec FR-009 to FR-013.
// Discard never passes `--force`. Each stash step names S by its object ID, and fresh reads decide every outcome.

import { DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, HISTORY_COMMIT_OBJECT_BYTES, REFLOG_SCAN_ENTRIES, STATUS_LISTING_BYTES, STATUS_LISTING_RECORDS, SYNC_REFS_BYTES, SYNC_REFS_RECORDS, WINDOWS_COMMAND_LINE_UNITS } from "../contracts/limits";
import { nameRefusal, newName, refExists } from "./branch-ops";
import { batchCommandArgs, EMPTY_TREE, isObjectId, isOneLevelRefName, isRefName } from "./commands";
import { createCollector, firstEnd, isDeadlineStop, stepUnits } from "./git-runner";
import { isStop, stepOf, type Fact, type Failure, type ObserveContext, type Stop } from "./hunk-publish";
import { latin1 } from "./read-steps";
import { heldElsewhere, readWorktrees, unavailable, type Refused } from "./ref-facts";
import type { Head } from "./snapshot";
import { leadingFolders, stashList } from "./stash";
import { assumedOf, discardCandidates, GITLINK, ignoreRead, IN_THE_WAY_PATHS, inTheWay, nestedVerdict, pathFacts, rawRecords, sortFacts, untrackedOf, type DiscardCandidates, type RawRecord } from "./switch-check";
import { changedRefs, changes } from "./sync";
import { observe } from "./sync-integrate";
import { withoutCaseTwins } from "./sync-parsers";
import { copyRefs, indexState, readOut, readWave, refKey } from "./sync-review";
import { anyCaseArgs, assumedArgs, changedPathsArgs, containsArgs, detachArgs, refPeelArgs, resetCandidatesArgs, stagesArgs, stashApplyArgs, stashDropArgs, stashHeadsArgs, stashPushArgs, stashReflogArgs, stashValueArgs, switchArgs, trackArgs, trackedStatusArgs } from "./workbench-commands";
import { oidList, parseStashHeads, statusCounts, trackingRemotes } from "./workbench-parsers";
import { conclude, killed, registerWorkbenchAction, type StepEnd } from "./workbench-review";

export const STASH_REMEDY_TEXT = "The stash keeps the changes. This command applies them again.";

const HEADS = "refs/heads/";
const STASH = "refs/stash";
const MALFORMED = { code: "MALFORMED_GIT_OUTPUT" } as const;
const LISTING_LIMIT = { code: "OUTPUT_LIMIT", reason: "STATUS_LISTING_BYTES" } as const;
const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

// Data-model §2 `switch`: the target object ID, the tracked status digest, `refs/stash`, and the detached commit that no ref holds.
interface SwitchBound {
  target: string;
  tracked: { digest: string; count: number; stashable: number };
  stash: string | null;
  unreachable: string | null;
  ignoredReplaced: Ignored;
}

// The ignored files that Git replaces. The plan shows the count, and the bound also holds a digest of the paths. No file gives an empty digest.
export interface Ignored {
  ignored: number;
  digest: string;
}
export const NONE_IGNORED: Ignored = { ignored: 0, digest: "" };
const ignoredOf = (ignored: number, paths: readonly string[]): Ignored => (ignored === 0 ? NONE_IGNORED : { ignored, digest: sha256(Buffer.from(paths.join("\0"), "latin1")) });

// Data-model §3 `stash.state` is `kept-<reason>` with the contract Δ9 STASH_KEPT reason, or `dropped`.
type Kept = "conflicts" | "failed-apply" | "failed-checkout" | "not-found";

// `statusCounts` skips the `# ` header lines, such as `# stash <n>` of `status.showStash` (git-status(1)).
// `stashable`: the records that `git stash push` does not skip (feature 015 plan.md D4 step 4).
export async function trackedStatus(ctx: ObserveContext): Promise<Fact<{ digest: string; count: number; stashable: number; unmerged: number }>> {
  const out = createCollector({ maxBytes: STATUS_LISTING_BYTES, maxRecords: STATUS_LISTING_RECORDS, separator: 0 });
  const step = await stepOf(ctx, trackedStatusArgs(), out);
  if (!("exit" in step)) return step;
  if (out.limited) return { code: "OUTPUT_LIMIT" };
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const bytes = out.take();
  const parsed = statusCounts(bytes, ctx.workspace.objectFormat, false);
  if (parsed === null) return MALFORMED;
  return { value: { digest: sha256(bytes), count: parsed.records, stashable: parsed.records - parsed.outOfScope, unmerged: parsed.unmerged } };
}

const oneOid = (ctx: ObserveContext, bytes: Uint8Array): Fact<string> => {
  const text = latin1(bytes);
  return text.endsWith("\n") && isObjectId(text.slice(0, -1), ctx.workspace.objectFormat) ? { value: text.slice(0, -1) } : MALFORMED;
};

// Contract Δ3: `show-ref --exists refs/stash`, then `rev-parse --verify -q refs/stash`.
export async function stashValue(ctx: ObserveContext): Promise<Fact<string | null>> {
  const exists = await refExists(ctx, STASH);
  if (!("value" in exists)) return exists;
  if (!exists.value) return { value: null };
  // One object ID and LF cannot pass the bound, so more bytes break the grammar.
  const read = await readOut(ctx, stashValueArgs(), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
  if ("limited" in read) return MALFORMED;
  return "value" in read ? oneOid(ctx, read.value) : read;
}

// The `refs/stash` reflog, newest first. `-z` ends each `%H` entry with NUL. `complete` is false above REFLOG_SCAN_ENTRIES.
async function stashEntries(ctx: ObserveContext): Promise<Fact<{ oids: string[]; complete: boolean }>> {
  const out = createCollector({ maxBytes: REFLOG_SCAN_ENTRIES * 65, maxRecords: REFLOG_SCAN_ENTRIES, separator: 0 });
  const step = await stepOf(ctx, stashReflogArgs(), out);
  if (!("exit" in step)) return step;
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const oids = oidList(out.take(), ctx.workspace.objectFormat);
  return oids === null ? MALFORMED : { value: { oids, complete: !out.limited } };
}

// Feature 015 T124: `for-each-ref` matches the exact name. For an absent `refs/stash`, `cat-file` and `rev-parse` also take `refs/heads/refs/stash` (gitrevisions(7)).
const stashTipArgs = (): string[] => ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs", "for-each-ref", "--format=%(refname)%00%(objectname)%00%(parent)", STASH];

// The value and the parents of `refs/stash` from one process. The parent result decides only at its own step of `stashOf`.
// git-for-each-ref(1) omits a broken ref with exit 0, so no record is no proof of an absent ref. Then `stashValue` decides.
async function stashTip(ctx: ObserveContext): Promise<Fact<{ oid: string | null; parents: Fact<string[]> }>> {
  const read = await readOut(ctx, stashTipArgs(), HISTORY_COMMIT_OBJECT_BYTES);
  if (isStop(read)) return read;
  if ("value" in read) {
    const text = latin1(read.value);
    if (text !== "" && !text.endsWith("\n")) return MALFORMED;
    // The pattern also matches the refs below `refs/stash/`.
    const record = text.split("\n").find((line) => line.startsWith(`${STASH}\0`));
    if (record !== undefined) {
      const [oid = "", field = "", ...rest] = record.split("\0").slice(1);
      const parents = field === "" ? [] : field.split(" ");
      const valid = (x: string) => isObjectId(x, ctx.workspace.objectFormat);
      return rest.length === 0 && valid(oid) && parents.every(valid) ? { value: { oid, parents: { value: parents } } } : MALFORMED;
    }
  }
  const now = await stashValue(ctx);
  if (!("value" in now)) return now;
  return { value: { oid: now.value, parents: "limited" in read ? { code: "OUTPUT_LIMIT", reason: "HISTORY_COMMIT_OBJECT_BYTES" } : "value" in read ? { value: [] } : read } };
}

// The two newest `refs/stash` records. A third NUL-ended field group or more bytes break the grammar.
async function stashHeads(ctx: ObserveContext): Promise<Fact<{ oid: string; selector: string }[]>> {
  const read = await readOut(ctx, stashHeadsArgs(), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
  if ("limited" in read) return MALFORMED;
  if (!("value" in read)) return read;
  const heads = parseStashHeads(read.value, ctx.workspace.objectFormat);
  return heads === null || heads.length > 2 ? MALFORMED : { value: heads };
}

// Plan.md D3 stash protocol after an exit 0 push. Null: nothing was stashed. `changed`: any other observation, so the switch stops before the checkout.
// Feature 015 plan.md D4: the reflog result decides only after the value checks. A deadline decides first.
// Feature 015 plan.md D4 (0.1.8): `selector` is the `%gd` of the same reflog record as the new entry.
export async function stashOf(ctx: ObserveContext, before: string | null, head: string): Promise<Fact<{ oid: string; selector: string; parents: number } | null | "changed">> {
  const reads = await readWave([stashTip(ctx), stashHeads(ctx)]);
  if (isStop(reads)) return reads;
  const [tip, heads] = reads;
  if (!("value" in tip)) return tip;
  const { oid, parents } = tip.value;
  if (oid === before) return { value: null };
  if (oid === null) return { value: "changed" };
  if (!("value" in heads)) return heads;
  const [first, second] = heads.value;
  if (first?.oid !== oid || (before === null ? second !== undefined : second?.oid !== before)) return { value: "changed" };
  if (!("value" in parents)) return parents;
  return { value: parents.value[0] === head ? { ...first, parents: parents.value.length } : "changed" };
}

// git-cat-file(1) `objecttype` values.
const OBJECT_TYPES: readonly string[] = ["commit", "tree", "blob", "tag"];

// Contract Δ3 `switch`: the commit of a branch ref from its exact record. An annotated tag gives its peeled commit (git-for-each-ref(1) `*` fields).
// A missing ref or another object type gives UNKNOWN_TARGET.
export async function refCommit(ctx: ObserveContext, ref: string): Promise<Fact<string> | Refused> {
  const of = ctx.workspace.objectFormat;
  const out = createCollector({ maxBytes: SYNC_REFS_BYTES, maxRecords: SYNC_REFS_RECORDS, separator: 0x0a });
  const step = await stepOf(ctx, refPeelArgs(ref), out);
  if (!("exit" in step)) return step;
  if (out.limited) return { code: "OUTPUT_LIMIT", reason: out.records > SYNC_REFS_RECORDS ? "SYNC_REFS_RECORDS" : "SYNC_REFS_BYTES" };
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const text = latin1(out.take());
  if (text !== "" && !text.endsWith("\n")) return MALFORMED;
  let commit: string | null | undefined;
  for (const line of text === "" ? [] : text.slice(0, -1).split("\n")) {
    const [name = "", object = "", type = "", peeled = "", peeledType = "", ...rest] = line.split("\0");
    // A peeled object is never a tag, because Git peels nested tags fully.
    const peel = type === "tag" ? isObjectId(peeled, of) && OBJECT_TYPES.includes(peeledType) && peeledType !== "tag" : peeled === "" && peeledType === "";
    if (rest.length > 0 || !name.startsWith("refs/") || !isObjectId(object, of) || !OBJECT_TYPES.includes(type) || !peel) return MALFORMED;
    if (name !== refKey(ref)) continue;
    if (commit !== undefined) return MALFORMED;
    commit = type === "commit" ? object : type === "tag" && peeledType === "commit" ? peeled : null;
  }
  return commit === undefined || commit === null ? { refused: "UNKNOWN_TARGET" } : { value: commit };
}

// Contract Δ3 `switch` `detach`: `info <oid>^{commit}` names the commit, also through an annotated tag (git-cat-file(1), gitrevisions(7)).
// Git prints `<object> missing` for a missing object and for an object that peels to no commit, so both give UNKNOWN_TARGET.
export async function detachCommit(ctx: ObserveContext, oid: string): Promise<Fact<string> | Refused> {
  const input = `${oid}^{commit}`;
  const out = createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM });
  const step = await stepOf(ctx, batchCommandArgs(), out, new TextEncoder().encode(`info ${input}\0`));
  if (!("exit" in step)) return step;
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const text = latin1(out.take());
  if (!out.limited && text === `${input} missing\0`) return { refused: "UNKNOWN_TARGET" };
  const m = /^([0-9a-f]+) commit (?:0|[1-9][0-9]*)\0$/.exec(text);
  return !out.limited && m !== null && isObjectId(m[1]!, ctx.workspace.objectFormat) ? { value: m[1]! } : MALFORMED;
}

// Contract §6 command-line bound: each `ls-files` batch fits WINDOWS_COMMAND_LINE_UNITS under the measure of its route.
function batches(paths: readonly string[], ctx: ObserveContext, args: (list: string[]) => string[] = stagesArgs): string[][] {
  const out: string[][] = [];
  for (const path of paths) {
    const last = out.at(-1);
    if (last !== undefined && stepUnits(ctx, "read", args([...last, path])) <= WINDOWS_COMMAND_LINE_UNITS) last.push(path);
    else out.push([path]);
  }
  return out;
}

// Plan.md D3 and research.md R4: the untracked-in-the-way check of Discard and Stash. Paths stay byte strings (`latin1`) until an argv or a `fileFacts` entry needs text.
// Each of `listings` reads candidates in the `--raw -z` form, and the check takes all of them (plan.md D3 notes of 2026-11-06 and 2026-12-05).
// `ignored` counts the ignored files in the way, which Git replaces (feature 010 research.md R2 P4c). Without `countFolders`, an ignored folder counts as one.
export async function inTheWayCheck(ctx: ObserveContext, listings: readonly string[][], countFolders = false): Promise<Fact<Ignored> | Refused> {
  const w = ctx.workspace;
  // 001 contract §5 "Deadline outcomes": the reads run at once, so a deadline decides first. The last read gives the assume-unchanged entries (P19).
  const reads = await Promise.all([...listings, assumedArgs()].map((args) => readOut(ctx, args, STATUS_LISTING_BYTES)));
  const end = firstEnd(reads.map((r) => ("limited" in r ? LISTING_LIMIT : "value" in r ? null : r)), isDeadlineStop);
  if (end !== null) return end;
  const outputs = reads.map((r) => ("value" in r ? r.value : new Uint8Array()));
  const assumed = assumedOf(outputs.pop()!);
  if (assumed === "malformed") return MALFORMED;
  const c = discardCandidates(Buffer.concat(outputs), w.objectFormat, assumed);
  if (c === "malformed") return MALFORMED;
  if (c === "limit") return unavailable("limit");
  if (c.paths.length === 0) return { value: NONE_IGNORED };
  const known = await pathFacts(ctx, c.paths);
  if (!("value" in known)) return known;
  const { texts, facts } = known.value;
  const sorted = sortFacts(c, facts);
  if (sorted === "unknown") return unavailable("unreadable");
  const counted = new Set(sorted.folders);
  for (const batch of batches(sorted.entries, ctx)) {
    const listed = await readOut(ctx, stagesArgs(batch.map((path) => texts.get(path)!)), STATUS_LISTING_BYTES);
    if ("limited" in listed) return { code: "OUTPUT_LIMIT", reason: "STATUS_LISTING_BYTES" };
    if (!("value" in listed)) return listed;
    const left = untrackedOf(batch, listed.value, w.objectFormat);
    if (left === "malformed") return MALFORMED;
    for (const path of left) counted.add(path);
  }
  const ordered = c.paths.filter((path) => counted.has(path));
  if (ordered.length === 0) return { value: NONE_IGNORED };
  const read = ignoreRead(ordered);
  if (read === "path") return unavailable("path");
  const out = createCollector({ maxBytes: STATUS_LISTING_BYTES });
  const step = await stepOf(ctx, read.args, out, read.input);
  if (!("exit" in step)) return step;
  if (out.limited) return { code: "OUTPUT_LIMIT" };
  const verdict = inTheWay(ordered, { exitCode: step.exit.exitCode, stdout: out.take() });
  if (verdict === "malformed") return MALFORMED;
  if (verdict === "failed") return { code: "GIT_FAILED" };
  if (verdict !== null) return { refused: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", ...verdict } };
  // Git replaces each ignored file below an ignored folder, so a folder counts its listed files and not itself.
  const below = await replacedOnly(ctx, { paths: sorted.folders, writes: c.writes });
  if (!("value" in below)) return below;
  return { value: ignoredOf(countFolders ? ordered.length - sorted.folders.length + below.value.ignored : ordered.length, [...ordered, below.value.digest]) };
}

// The ignored files at the candidates, for a step where Git itself refuses an untracked file.
// Feature 010 research.md R2 P18: Git deletes a nested repository in an ignored folder in the way, so it is no replaceable file. The same holds for a submodule.
async function replacedOnly(ctx: ObserveContext, c: DiscardCandidates): Promise<Fact<Ignored> | Refused> {
  const found = await replacedAt(ctx, c, new Set());
  if (!("value" in found)) return found;
  const { repositories, undecidedAt, ignored, digest } = found.value;
  const blocked = repositories ?? undecidedAt;
  return blocked === null ? { value: { ignored, digest } } : { refused: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", ...blocked } };
}

// `written`: the `--raw` records of the files that the step writes.
export function replacedBy(ctx: ObserveContext, written: readonly RawRecord[]): Promise<Fact<Ignored> | Refused> {
  const paths = new Set(written.flatMap((x) => [x.path, ...leadingFolders(x.path)]));
  return replacedOnly(ctx, { paths: [...paths], writes: new Set(written.filter((x) => x.dstMode !== GITLINK).map((x) => x.path)) });
}

// Spec FR-011 and plan.md D3, Keep. git-read-tree(1) "Two Tree Merge": Git refuses each changed file that HEAD holds. So only a path that HEAD does not hold as a file is a candidate.
// `from` is HEAD, or the empty tree without a commit (builtin/checkout.c `merge_working_tree`).
async function keepCheck(ctx: ObserveContext, from: string, target: string): Promise<Fact<Ignored> | Refused> {
  const of = ctx.workspace.objectFormat;
  const read = await readOut(ctx, [...changedPathsArgs(from, target, of), "--diff-filter=AT"], STATUS_LISTING_BYTES);
  if ("limited" in read) return LISTING_LIMIT;
  if (!("value" in read)) return read;
  const records = rawRecords(read.value, of);
  return records === "malformed" ? MALFORMED : replacedBy(ctx, records.filter((x) => x.srcMode === "000000" || x.srcMode === GITLINK));
}

interface Replaced extends Ignored {
  // The paths of `inTheWayCheck` that hold a file that Git does not track. A tracked file under a name in another case, and a folder of tracked files, are not here.
  untracked: { paths: string[]; more: number } | null;
  // Git deletes the folder of a submodule, or of a nested repository in an ignored folder, with its local changes.
  repositories: { paths: string[]; more: number } | null;
  // The file system has a folder at the path, and Git lists no file there that it does not track. The name has a letter that is not ASCII, which Git matches only in its own case, or the `~` of a short name of Windows, so the folder can hold such files under another spelling.
  undecided: boolean;
  undecidedAt: { paths: string[]; more: number } | null;
}

// The files that Git does not track, and the repositories, at the candidates.
// Without case in the file system, Git finds a folder also under a name in another case, so these reads take any case.
// shortcut: on a file system with case, a second folder that differs only in case also counts, read `core.ignoreCase` when a user meets this.
async function replacedAt(ctx: ObserveContext, c: DiscardCandidates, unmerged: ReadonlySet<string>): Promise<Fact<Replaced> | Refused> {
  if (c.paths.length === 0) return { value: { ...NONE_IGNORED, untracked: null, repositories: null, undecided: false, undecidedAt: null } };
  const known = await pathFacts(ctx, c.paths);
  if (!("value" in known)) return known;
  const { texts, facts } = known.value;
  const sorted = sortFacts(c, facts);
  if (sorted === "unknown") return unavailable("unreadable");
  const { entries, folders } = sorted;
  const each = async (list: readonly string[], args: (batch: string[]) => string[], keep: (batch: string[], stdout: Uint8Array) => boolean): Promise<Refused | Failure | Stop | null> => {
    for (const batch of batches(list, ctx, args)) {
      const listed = await readOut(ctx, args(batch.map((path) => texts.get(path)!)), STATUS_LISTING_BYTES);
      if ("limited" in listed) return LISTING_LIMIT;
      if (!("value" in listed)) return listed;
      if (!keep(batch, listed.value)) return MALFORMED;
    }
    return null;
  };
  const collect = (into: string[], found: string[] | "malformed") => found !== "malformed" && (into.push(...found), true);
  const loose: string[] = [];
  const files: string[] = [];
  const nested: string[] = [];
  const held = new Set<string>();
  const fold = (path: string) => path.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  let ignored = 0;
  const names: string[] = [];
  const end =
    (await each(entries, stagesArgs, (batch, stdout) => collect(loose, untrackedOf(batch, stdout, ctx.workspace.objectFormat)))) ??
    (await each(loose.filter((path) => !unmerged.has(path)), (batch) => anyCaseArgs(batch, "-t", "--cached", "--others"), (batch, stdout) => collect(files, withoutCaseTwins(batch, stdout)))) ??
    (await each(folders, (batch) => anyCaseArgs(batch, "--others", "--ignored", "--exclude-standard"), (_, stdout) => {
      const records = latin1(stdout).split("\0");
      if (records.pop() !== "") return false;
      const repositories = records.filter((path) => path.endsWith("/")).map((path) => path.slice(0, -1));
      ignored += records.length - repositories.length;
      for (const path of records) if (!path.endsWith("/")) names.push(path);
      return collect(nested, repositories);
    })) ??
    (await each(folders, (batch) => anyCaseArgs(batch, "--others"), (batch, stdout) => {
      const records = latin1(stdout).split("\0");
      if (records.pop() !== "") return false;
      const above = new Set(records.flatMap((record) => [...record.matchAll(/\//g)].map((slash) => fold(record.slice(0, slash.index)))));
      for (const path of batch) if (above.has(fold(path))) held.add(path);
      return true;
    })) ??
    (await each(folders, (batch) => anyCaseArgs(batch, "--stage"), (_, stdout) => {
      const records = latin1(stdout).split("\0");
      return records.pop() === "" && collect(nested, records.filter((record) => record.startsWith(`${GITLINK} `)).map((record) => record.slice(record.indexOf("\t") + 1)));
    }));
  if (end !== null) return end;
  // Paths are byte strings.
  const unlisted = folders.filter((path) => !held.has(path) && /[~\x80-\xff]/.test(path));
  const undecided = unlisted.length > 0;
  const undecidedAt = undecided ? { paths: unlisted.slice(0, IN_THE_WAY_PATHS).map((path) => texts.get(path)!), more: Math.max(0, unlisted.length - IN_THE_WAY_PATHS) } : null;
  const replaced = new Set(files);
  const blocked = c.paths.filter((path) => replaced.has(path) || held.has(path));
  let untracked: Replaced["untracked"] = null;
  if (blocked.length > 0) {
    const read = ignoreRead(blocked);
    if (read === "path") return unavailable("path");
    const out = createCollector({ maxBytes: STATUS_LISTING_BYTES });
    const step = await stepOf(ctx, read.args, out, read.input);
    if (!("exit" in step)) return step;
    if (out.limited) return { code: "OUTPUT_LIMIT" };
    const stdout = out.take();
    const verdict = inTheWay(blocked, { exitCode: step.exit.exitCode, stdout });
    if (verdict === "malformed") return MALFORMED;
    if (verdict === "failed") return { code: "GIT_FAILED" };
    untracked = verdict;
    const found = latin1(stdout).split("\0").filter((path) => replaced.has(path));
    ignored += found.length;
    names.push(...found);
  }
  const value = { ...ignoredOf(ignored, names), untracked, undecided, undecidedAt };
  if (nested.length === 0) return { value: { ...value, repositories: null } };
  const repos = await pathFacts(ctx, nested, [".git"]);
  if (!("value" in repos)) return repos;
  // A submodule without a checkout has no `.git`.
  const there = nested.flatMap((path, i) => (repos.value.facts[i]!.kind === "absent" ? [] : [{ path, fact: repos.value.facts[i]! }]));
  const verdict = nestedVerdict(there.map((r) => r.path), there.map((r) => r.fact));
  if (verdict === "unknown") return unavailable("unreadable");
  return verdict === "malformed" ? MALFORMED : { value: { ...value, repositories: there.length === 0 ? null : verdict } };
}

registerWorkbenchAction("switch", {
  precheck(p, w) {
    const t = p.target;
    if ("ref" in t) {
      const name = t.ref.slice(HEADS.length);
      // Research.md R21 F29: Git reads `checkout @ --` as HEAD. Contract Δ3: the switch argv has no end-of-options marker.
      if (name === "@") return unavailable("reserved-name");
      if (name.startsWith("-")) return unavailable("invalid-name");
      return isOneLevelRefName(name) && isRefName(t.ref) ? null : { refused: "INVALID_REQUEST" };
    }
    if ("track" in t) return nameRefusal(t.track.name) ?? (isRefName(t.track.ref) ? null : { refused: "INVALID_REQUEST" });
    return isObjectId(t.detach, w.objectFormat) ? null : { refused: "INVALID_REQUEST" };
  },

  async observe(ctx, p, { head, listing }) {
    const t = p.target;
    if ("ref" in t && head.state !== "detached" && head.target === t.ref) return unavailable("same-branch");
    // `git stash` needs a commit at HEAD, and the in-the-way check reads the tree of HEAD.
    if (head.state === "unborn" && p.choice !== "keep") return unavailable("unborn");
    const of = ctx.workspace.objectFormat;
    const from = head.state === "unborn" ? EMPTY_TREE[of] : head.oid;
    // The Keep check runs beside the status read, which takes the most time. Its result decides last.
    const aim = async () => {
      const target = "detach" in t ? await detachCommit(ctx, t.detach) : await refCommit(ctx, "ref" in t ? t.ref : t.track.ref);
      if (!("value" in target)) return target;
      const kept = p.choice === "keep" ? await keepCheck(ctx, from, target.value) : null;
      return kept !== null && isStop(kept) ? kept : { value: { oid: target.value, kept } };
    };
    const first = await readWave([trackedStatus(ctx), aim()]);
    if (isStop(first)) return first;
    const [status, target] = first;
    if (!("value" in status)) return status;
    if (status.value.unmerged > 0) return { refused: "CONFLICTED", result: { unmerged: status.value.unmerged } };
    if ("ref" in t) {
      const worktrees = await readWorktrees(ctx);
      if (!("value" in worktrees)) return worktrees;
      const held = heldElsewhere(worktrees.value.records, t.ref, head);
      if (held !== null) return held;
    }
    if ("track" in t) {
      // branch.c `create_branch`: Git writes the start tree before it refuses the tracking setup, so the review refuses first.
      const remotes = trackingRemotes(t.track.ref, listing.entries, ctx.workspace.objectFormat);
      if (remotes === null || remotes.length === 0) return unavailable("no-tracking-refspec");
      if (remotes.length > 1) return unavailable("several-tracking-remotes", { remotes });
      const fresh = await newName(ctx, t.track.name);
      if (!("value" in fresh)) return fresh;
    }
    if (!("value" in target)) return target;
    // Plan.md D3: no output means that no ref holds the detached commit.
    let unreachable: string | null = null;
    if (head.state === "detached") {
      const holders = await readOut(ctx, containsArgs(head.oid, ctx.workspace.objectFormat), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
      if ("limited" in holders) return { code: "OUTPUT_LIMIT", reason: "DIAGNOSTIC_RETAINED_BYTES_PER_STREAM" };
      if (!("value" in holders)) return holders;
      if (holders.value.length === 0) unreachable = head.oid;
    }
    const stash = await stashValue(ctx);
    if (!("value" in stash)) return stash;
    // Plan.md D3 note of 2026-11-06: `stash push` first rolls the working tree back to HEAD, then the checkout writes the target.
    const way = target.value.kept ?? (await inTheWayCheck(ctx, [changedPathsArgs(from, target.value.oid, of), resetCandidatesArgs(from, of)], true));
    if (!("value" in way)) return way;
    const ignoredReplaced = way.value;
    const bound: SwitchBound = { target: target.value.oid, tracked: { digest: status.value.digest, count: status.value.count, stashable: status.value.stashable }, stash: stash.value, unreachable, ignoredReplaced };
    const shown = "ref" in t ? { local: t.ref } : "track" in t ? { track: t.track } : { detach: t.detach };
    return { bound, plan: { target: shown, trackedChanges: status.value.count, unreachable, heldBy: null, choice: p.choice, inTheWay: null, ...(ignoredReplaced.ignored === 0 ? {} : { ignoredReplaced: ignoredReplaced.ignored }) } };
  },

  started: () => "switch",

  async run(r, p, b: SwitchBound) {
    const { ctx, q } = r;
    const of = ctx.workspace.objectFormat;
    const t = p.target;
    const name = "ref" in t ? t.ref.slice(HEADS.length) : "track" in t ? t.track.name : null;
    const head = r.common.head;
    const ends: StepEnd[] = [];
    const step = async (args: string[], phase: "switch-stash" | "switch-checkout" | "switch-reapply" | "switch-drop") => {
      const end = await r.step(args, phase);
      ends.push(end);
      return end;
    };
    let stashed: string | null = null;
    let kept: Kept | null = null;
    let failed: StepEnd | null = null;
    let done = false;

    // Keep runs the plain checkout. Plan.md D3: an exit 0 push that leaves `refs/stash` equal to P runs it too.
    let proceed = p.choice === "keep";
    if (!proceed) {
      const pushed = await step(stashPushArgs(name ?? b.target), "switch-stash");
      if (pushed.exit?.exitCode !== 0) failed = pushed;
      else if (head.state !== "unborn") {
        const seen = await stashOf(ctx, b.stash, head.oid);
        // 001 contract §5 "Deadline outcomes": a `stashOf` read at its deadline gives a deadline end, not GIT_FAILED.
        // With no stashable record, the push stores nothing. A new entry then belongs to another writer, such as a linked worktree at the same HEAD.
        // git-stash(1): a third parent holds untracked files, and `stashPushArgs` includes none.
        if ("value" in seen && seen.value !== "changed" && (seen.value === null || (b.tracked.stashable > 0 && seen.value.parents === 2))) {
          stashed = seen.value?.oid ?? null;
          proceed = true;
        } else if (isDeadlineStop(seen)) ends.push((failed = { exit: { exitCode: null, activeDescendants: null, deadline: "deadline" }, canceled: false, refused: null, outputTail: "" }));
      }
    }
    if (proceed) {
      // Without a counted file, Git refuses an ignored file that came after the review.
      const guard = b.ignoredReplaced.ignored === 0;
      const checkout = await step("ref" in t ? switchArgs(name!, guard) : "track" in t ? trackArgs(t.track.name, t.track.ref, guard) : detachArgs(b.target, of, guard), "switch-checkout");
      const ok = checkout.exit?.exitCode === 0;
      if (!ok) failed = checkout;
      if (stashed === null) done = ok;
      else {
        // Stash and reapply: a failed checkout reapplies nothing. Discard: a refused checkout reapplies S at once on the unchanged HEAD.
        const reapply = ok ? p.choice === "stash" : p.choice === "discard" && checkout.exit !== null && checkout.exit.exitCode !== null;
        let applied = ok && p.choice === "discard";
        if (reapply) {
          const apply = await step(stashApplyArgs(stashed, of), "switch-reapply");
          // Spec FR-012: a fresh index read decides, not Git's message.
          const index = await indexState(q);
          if ("value" in index && index.value.unmerged > 0) kept = "conflicts";
          else if (apply.exit?.exitCode !== 0 || !("value" in index)) kept = "failed-apply";
          else applied = true;
          if (kept !== null && ok) failed = apply;
        } else if (!ok) kept = "failed-checkout";
        if (applied) {
          // Plan.md D3 drop step: the one reflog entry n whose object ID is S. Feature 015 research.md R2: `log -g` skips unreadable records, so only `%gD` gives n.
          const entries = await stashList(ctx);
          const at = "value" in entries && entries.value.complete ? entries.value.entries.flatMap((e) => (e.oid === stashed ? [e.position] : [])) : [];
          const drop = at.length === 1 ? await step(stashDropArgs(at[0]!), "switch-drop") : null;
          if (drop?.exit?.exitCode !== 0) kept = "not-found";
          done = ok && kept === null;
        }
      }
    }

    const settled = await r.reconcile(ends);
    if (settled === null) return r.unknown({ code: "GIT_FAILED" }, { action: "switch" });
    const [observed, status] = await Promise.all([observe(q, killed(ends)), trackedStatus(q)]);
    // 001 contract §5 "Deadline outcomes": a read at its deadline closes the Job of the other read.
    if (!("value" in observed) || !("value" in status)) return r.unknown(firstEnd([observed, status].map((f) => ("value" in f ? null : f)), isDeadlineStop)!, { action: "switch" });
    const o = observed.value;
    const now = o.refs.oids.get(refKey(STASH)) ?? null;
    let stash: { oid: string | null; state: string } | null = null;
    if (stashed !== null) {
      // A missing `refs/stash` holds no entry, and Git's `log -g` refuses it.
      const entries = now === null ? { value: { oids: [], complete: true } } : await stashEntries(q);
      if (!("value" in entries)) return r.unknown(entries, { action: "switch" });
      const present = entries.value.oids.includes(stashed) || !entries.value.complete;
      stash = { oid: stashed, state: present ? `kept-${kept ?? "not-found"}` : "dropped" };
    } else if (p.choice !== "keep" && now !== b.stash) stash = { oid: now, state: "kept-stash-changed" };
    // Data-model §3 `remedy`: the stash holds changes that are not in the working files.
    const remedy = stash?.state === "kept-failed-apply" || stash?.state === "kept-failed-checkout" ? r.remedy("& {git} --no-lazy-fetch -C {root} stash apply {oid}", { oid: { kind: "commitId", text: stashed! } }) : undefined;
    const result = { action: "switch", head: o.head, refs: changedRefs(r.before.refs, o.refs), stash, conflicted: o.index.unmerged, ...(remedy === undefined ? {} : { remedy: { text: STASH_REMEDY_TEXT, command: remedy } }) };
    const intendedHead: Head = "detach" in t ? { state: "detached", oid: b.target } : { state: "branch", target: `${HEADS}${name}`, oid: b.target };
    const expected = copyRefs(r.before.refs);
    if ("track" in t) expected.oids.set(refKey(`${HEADS}${name}`), b.target);
    conclude(
      r,
      {
        done,
        intended: !o.lock && Bun.deepEquals(o.head, intendedHead, true) && o.state === "normal" && o.index.unmerged === 0 && changes(expected, o.refs).length === 0 && (stash === null || stash.state === "dropped"),
        changed: o.lock || result.refs.length > 0 || !Bun.deepEquals(o.head, head, true) || o.index.fingerprint !== r.before.index.fingerprint || o.state !== r.before.state || status.value.digest !== b.tracked.digest,
        canceled: settled.canceled,
        failed,
      },
      result,
    );
  },
});
