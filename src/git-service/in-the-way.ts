// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The checks of the files of the user at the paths that a Git step writes: feature 004 plan.md D3, feature 010 research.md R2, feature 015 FR-038, and feature 017 contract Δ4.
// `workbench-review.ts` loads this module through `sync-review.ts`, so it must not load a module that registers an action.

import { DELETE_CONFIRMATION_PATHS } from "../contracts/envelope";
import { STATUS_LISTING_BYTES, WINDOWS_COMMAND_LINE_UNITS } from "../contracts/limits";
import { isObjectId, type ObjectFormat } from "./commands";
import { createCollector, firstEnd, isDeadlineStop, stepUnits } from "./git-runner";
import { stepOf, type Fact, type Failure, type ObserveContext, type Stop } from "./hunk-publish";
import { latin1 } from "./read-steps";
import { unavailable, type Refused } from "./ref-facts";
import { assumedOf, discardCandidates, GITLINK, ignoreRead, IN_THE_WAY_PATHS, inTheWay, isPath, leadingFolders, nestedVerdict, pathFacts, rawRecords, sortFacts, trackedOf, untrackedOf, type DiscardCandidates, type RawRecord } from "./switch-check";
import { withoutCaseTwins } from "./sync-parsers";
import { headPathsArgs } from "./sync-commands";
import { absentIn, readOut, writtenTree } from "./sync-review";
import { anyCaseArgs, assumedArgs, autosquashNamesArgs, changedPathsArgs, pickedPathsArgs, stagesArgs, trackedArgs } from "./workbench-commands";

const MALFORMED = { code: "MALFORMED_GIT_OUTPUT" } as const;
const LISTING_LIMIT = { code: "OUTPUT_LIMIT", reason: "STATUS_LISTING_BYTES" } as const;
const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

// The ignored files that Git replaces. The plan shows the count, and the bound also holds a digest of the paths. No file gives an empty digest.
// `unchecked`: the step can also replace files that the count does not hold.
export interface Ignored {
  ignored: number;
  digest: string;
  unchecked?: true;
}
export const NONE_IGNORED: Ignored = { ignored: 0, digest: "" };
// The plan fields. A plan with neither field asks nothing, and its step runs with `--no-overwrite-ignore` where Git has that option.
export const ignoredPlan = ({ ignored, unchecked }: Ignored): { ignoredReplaced?: number; laterUnchecked?: true } => ({ ...(ignored === 0 ? {} : { ignoredReplaced: ignored }), ...(unchecked === undefined ? {} : { laterUnchecked: unchecked }) });
export const asks = (x: Ignored): boolean => x.ignored > 0 || x.unchecked === true;
const ignoredOf = (ignored: number, paths: readonly string[]): Ignored => (ignored === 0 ? NONE_IGNORED : { ignored, digest: sha256(Buffer.from(paths.join("\0"), "latin1")) });

// `git stash push` ends with `reset --hard`, which overwrites the files of `hiddenChanges`. The stash entry does not hold their edits.
export const hiddenRefusal = (paths: readonly string[]): Refused =>
  unavailable("index-flag", { files: paths.slice(0, DELETE_CONFIRMATION_PATHS).map((path) => ({ path: Buffer.from(path, "latin1").toString("base64"), reason: "index-flag" })), more: Math.max(0, paths.length - DELETE_CONFIRMATION_PATHS) });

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

// A listing, or the arguments of the read that gives it.
const listingOf = async (ctx: ObserveContext, listing: string[] | Uint8Array, input?: Uint8Array) => (listing instanceof Uint8Array ? { value: listing } : readOut(ctx, listing, STATUS_LISTING_BYTES, input));

// Plan.md D3 and research.md R4: the untracked-in-the-way check of Discard and Stash. Paths stay byte strings (`latin1`) until an argv or a `fileFacts` entry needs text.
// Each of `listings` reads candidates in the `--raw -z` form, and the check takes all of them (plan.md D3 notes of 2026-11-06 and 2026-12-05).
// `ignored` counts the ignored files in the way, which Git replaces (feature 010 research.md R2 P4c). Without `countFolders`, an ignored folder counts as one.
export async function inTheWayCheck(ctx: ObserveContext, listings: readonly (string[] | Uint8Array)[], countFolders = false): Promise<Fact<Ignored> | Refused> {
  const w = ctx.workspace;
  // 001 contract §5 "Deadline outcomes": the reads run at once, so a deadline decides first. The last read gives the assume-unchanged entries (P19).
  const reads = await Promise.all([...listings, assumedArgs()].map((args) => listingOf(ctx, args)));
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
  const below = await replacedOnly(ctx, { paths: sorted.folders, writes: c.writes }, "refuse");
  if (!("value" in below)) return below;
  return { value: ignoredOf(countFolders ? ordered.length - sorted.folders.length + below.value.ignored : ordered.length, [...ordered, below.value.digest]) };
}

// The ignored files at the candidates, for a step where Git itself refuses an untracked file.
// Feature 010 research.md R2 P18: Git deletes a nested repository in an ignored folder in the way, so it is no replaceable file. The same holds for a submodule.
// An undecided folder refuses, or the review asks. With `guard`, the step runs with `--no-overwrite-ignore`, so Git keeps the files there. A counted file turns that option off.
type Undecided = "refuse" | "ask" | "guard";
async function replacedOnly(ctx: ObserveContext, c: DiscardCandidates, undecided: Undecided): Promise<Fact<Ignored> | Refused> {
  const found = await replacedAt(ctx, c, new Set());
  if (!("value" in found)) return found;
  const { repositories, undecidedAt, ignored, digest } = found.value;
  const blocked = repositories ?? (undecided === "refuse" ? undecidedAt : null);
  if (blocked !== null) return { refused: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", ...blocked } };
  const unchecked = undecidedAt !== null && (undecided === "ask" || ignored > 0);
  return { value: { ignored, digest, ...(unchecked ? { unchecked } : {}) } };
}

// `written`: the `--raw` records of the files that the step writes.
export function replacedBy(ctx: ObserveContext, written: readonly RawRecord[], undecided: "ask" | "guard"): Promise<Fact<Ignored> | Refused> {
  const paths = new Set(written.flatMap((x) => [x.path, ...leadingFolders(x.path)]));
  return replacedOnly(ctx, { paths: [...paths], writes: new Set(written.filter((x) => x.dstMode !== GITLINK).map((x) => x.path)) }, undecided);
}

// Feature 004 spec FR-011 and plan.md D3, Keep. git-read-tree(1) "Two Tree Merge": Git refuses each changed file that HEAD holds. So only a path that HEAD does not hold as a file is a candidate.
// `from` is HEAD, or the empty tree without a commit (builtin/checkout.c `merge_working_tree`). `target` is the commit or the tree that the step checks out.
export async function keepCheck(ctx: ObserveContext, from: string, target: string, undecided: "ask" | "guard"): Promise<Fact<Ignored> | Refused> {
  const of = ctx.workspace.objectFormat;
  const read = await readOut(ctx, [...changedPathsArgs(from, target, of), "--diff-filter=AT"], STATUS_LISTING_BYTES);
  if ("limited" in read) return LISTING_LIMIT;
  if (!("value" in read)) return read;
  const records = rawRecords(read.value, of);
  return records === "malformed" ? MALFORMED : replacedBy(ctx, records.filter((x) => x.srcMode === "000000" || x.srcMode === GITLINK), undecided);
}

// `paths`: index paths with the skip-worktree bit that a merge writes. With `sparse.expectFilesOutsideOfPatterns`, Git's merge does not check the file there. So a file at such a path refuses.
export async function outsideCheck(ctx: ObserveContext, paths: readonly string[]): Promise<Fact<null> | Refused> {
  const known = await pathFacts(ctx, paths);
  if (!("value" in known)) return known;
  const present = paths.filter((_, n) => known.value.facts[n]!.kind !== "absent");
  if (present.length === 0) return { value: null };
  return { refused: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths: present.slice(0, IN_THE_WAY_PATHS).map((path) => known.value.texts.get(path)!), more: Math.max(0, present.length - IN_THE_WAY_PATHS) } };
}

// With `sparse.expectFilesOutsideOfPatterns`, a file on the disk at a skip-worktree path of a conflict refuses. True: a merge driver of the user can solve that conflict.
export async function conflictCheck(ctx: ObserveContext, { entries, solvable }: { entries: readonly string[]; solvable: boolean }): Promise<Fact<boolean> | Refused> {
  if (entries.length === 0) return { value: false };
  const conflicts = new Set(entries.map((entry) => entry.slice(entry.indexOf("\t") + 1)));
  const tags = await readOut(ctx, assumedArgs(), STATUS_LISTING_BYTES);
  if ("limited" in tags) return LISTING_LIMIT;
  if (!("value" in tags)) return tags;
  const sparse = assumedOf(tags.value, "sS");
  if (sparse === "malformed") return MALFORMED;
  const outside = await outsideCheck(ctx, sparse.filter((path) => conflicts.has(path)));
  if ("value" in outside) return { value: false };
  return solvable && "refused" in outside ? { value: true } : outside;
}

// merge-ort.c `process_entry`: Git writes a file under another name only beside a folder, or beside an item of another type. `written` and `there`: the mode of each path.
export function clashes(written: ReadonlyMap<string, string>, there: ReadonlyMap<string, string>): boolean {
  const folders = new Set([...there.keys()].flatMap(leadingFolders));
  const type = (mode: string) => mode.slice(0, 2);
  return [...written].some(([path, mode]) => folders.has(path) || leadingFolders(path).some((folder) => there.has(folder)) || type(there.get(path) ?? mode) !== type(mode));
}

// The `--raw -z` listing of a computed step with the names that Git writes. merge-ort.c `unique_path`: `<path>~<label>`, where `_` replaces each `/` of the label. The computed step has a commit ID as the label.
// `labels`: the label of each such ID, or null when it is not known. `trees`: the trees of the step. When one holds the name, Git adds `_0`, `_1`. `sure`: false when a name is not known.
export async function namedListing(ctx: ObserveContext, args: string[], trees: readonly string[], labels: () => Promise<Fact<Record<string, string> | null>>): Promise<Fact<{ listing: Uint8Array; sure: boolean }> | Refused> {
  const read = await readOut(ctx, args, STATUS_LISTING_BYTES);
  if ("limited" in read) return LISTING_LIMIT;
  if (!("value" in read)) return read;
  // No other field of the listing holds a `~`.
  const fields = latin1(read.value).split("\0");
  const idOf = (field: string) => (field.includes("~") ? /~([0-9a-f]{40}|[0-9a-f]{64})$/.exec(field)?.[1] : undefined);
  if (!fields.some((field) => idOf(field) !== undefined)) return { value: { listing: read.value, sure: true } };
  const known = await labels();
  if (!("value" in known)) return known;
  const names: string[] = [];
  let sure = true;
  const listing = fields.map((field) => {
    const id = idOf(field);
    if (id === undefined) return field;
    const label = known.value?.[id];
    const name = label === undefined ? null : `${field.slice(0, -id.length)}${label.replaceAll("/", "_")}`;
    if (name === null || !isPath(name)) {
      sure = false;
      return field;
    }
    names.push(name);
    return name;
  });
  if (names.length > 0) {
    const absent = await absentIn(ctx, trees, names);
    if (!("value" in absent)) return absent;
    if (!absent.value) sure = false;
  }
  return { value: { listing: Buffer.from(listing.join("\0"), "latin1"), sure } };
}

// Feature 003 FR-027 and feature 004 FR-022: what a merge of `theirs` into HEAD replaces with no word. merge-ort.c `checkout`: a merge checks out its result tree from HEAD, as a switch does.
// `ancestor`: `theirs` holds each commit of HEAD, so its tree is the result. `fastForward`: Git honors `--no-overwrite-ignore` only then. `ort`: no configuration names another strategy, whose files no read gives.
export async function mergeCheck(ctx: ObserveContext, head: string, theirs: { ref: string; oid: string }, ancestor: boolean, fastForward: boolean, ort: boolean): Promise<Fact<Ignored> | Refused> {
  const guarded = fastForward && ort;
  const found = await (async (): Promise<Fact<Ignored> | Refused> => {
    if (ancestor) return keepCheck(ctx, head, theirs.oid, guarded ? "guard" : "ask");
    // merge-ort.c `unique_path`: the name of a file beside a folder holds the ref of the argv, so this read takes the same ref.
    const merged = await writtenTree(ctx, null, theirs.ref);
    if (!("value" in merged)) return merged;
    if (merged.value === null) return { value: { ...NONE_IGNORED, unchecked: true } };
    const outside = await conflictCheck(ctx, merged.value);
    if (!("value" in outside)) return outside;
    if (outside.value) return { value: { ...NONE_IGNORED, unchecked: true } };
    return keepCheck(ctx, head, merged.value.tree, "ask");
  })();
  // A bound of the check must not refuse a merge that Git can do.
  const bounded = ("code" in found && found.code === "OUTPUT_LIMIT") || ("refused" in found && found.refused !== "UNTRACKED_IN_WAY");
  if (bounded) return { value: guarded ? NONE_IGNORED : { ...NONE_IGNORED, unchecked: true } };
  return ort || !("value" in found) ? found : { value: { ...found.value, unchecked: true } };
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
async function replacedAt(ctx: ObserveContext, all: DiscardCandidates, unmerged: ReadonlySet<string>): Promise<Fact<Replaced> | Refused> {
  if (all.paths.length === 0) return { value: { ...NONE_IGNORED, untracked: null, repositories: null, undecided: false, undecidedAt: null } };
  // An absent folder holds nothing, so the paths below it cost no read.
  const outer = all.paths.filter((path) => !all.writes.has(path));
  const above = await pathFacts(ctx, outer);
  if (!("value" in above)) return above;
  const texts = above.value.texts;
  const at = new Map(outer.map((path, i) => [path, above.value.facts[i]!]));
  const inside = all.paths.filter((path) => all.writes.has(path) && !leadingFolders(path).some((folder) => at.get(folder)?.kind === "absent"));
  const known = await pathFacts(ctx, inside);
  if (!("value" in known)) return known;
  for (const [i, path] of inside.entries()) at.set(path, known.value.facts[i]!);
  for (const [path, text] of known.value.texts) texts.set(path, text);
  const c = { paths: all.paths.filter((path) => at.has(path)), writes: all.writes };
  const sorted = sortFacts(c, c.paths.map((path) => at.get(path)!));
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

// The `--raw` records of each later commit that changes a path, in the order that Git applies them. `stdout`: `pickedPathsArgs`.
type Later = { commit: string; records: RawRecord[] }[];
function laterRecords(stdout: Uint8Array, objectFormat: ObjectFormat): Later | "malformed" {
  const fields = latin1(stdout).split("\0").slice(0, -1);
  const out: Later = [];
  for (let at = 0; at < fields.length; ) {
    const commit = fields[at++]!;
    const from = at;
    while (fields[at]?.startsWith(":")) at += 2;
    const records = rawRecords(Buffer.from(fields.slice(from, at).map((field) => `${field}\0`).join(""), "latin1"), objectFormat);
    if (!isObjectId(commit, objectFormat) || records === "malformed") return "malformed";
    out.push({ commit, records });
  }
  return out;
}

// merge-ort.c `check_for_directory_rename`: when one side renamed a folder, Git moves a file that the other side adds there into the new folder. No record names that path.
// True: a later commit adds a file to a folder that its parent has and HEAD does not, or it takes a folder away where HEAD has a file of its own. `now` and the commits before change the files of HEAD first.
async function movesFiles(ctx: ObserveContext, head: Iterable<string>, now: readonly RawRecord[], later: Later, commits: Uint8Array): Promise<Fact<boolean>> {
  const parents = new Map(latin1(commits).split("\n").slice(0, -1).map((line) => [line.split(" ")[0]!, line.split(" ")[1]]));
  // The number of files of HEAD below each folder that a later commit names.
  const held = new Map(later.flatMap(({ records }) => records.flatMap((x) => leadingFolders(x.path))).map((folder) => [folder, 0]));
  const files = new Set<string>();
  const count = (path: string, n: 1 | -1) => {
    if (n === 1 ? files.has(path) : !files.has(path)) return;
    if (n === 1) files.add(path);
    else files.delete(path);
    for (const folder of leadingFolders(path)) if (held.has(folder)) held.set(folder, held.get(folder)! + n);
  };
  for (const path of head) count(path, 1);
  for (const x of now) count(x.path, x.status === "D" ? -1 : 1);
  // The name of each folder in question, and whether Git moves a file when the tree has that folder or when it does not.
  const names = new Map<string, boolean>();
  for (const { commit, records } of later) {
    const [added, deleted] = ["A", "D"].map((status) => records.filter((x) => x.status === status).map((x) => x.path)) as [string[], string[]];
    for (const folder of added.flatMap(leadingFolders)) if (held.get(folder) === 0) names.set(`${parents.get(commit) ?? `${commit}^`}:${folder}`, true);
    for (const path of deleted) count(path, -1);
    if (added.length > 0) for (const folder of deleted.flatMap(leadingFolders)) if (held.get(folder)! > 0) names.set(`${commit}:${folder}`, false);
    for (const path of added) count(path, 1);
  }
  if (names.size === 0) return { value: false };
  const read = await readOut(ctx, autosquashNamesArgs(), STATUS_LISTING_BYTES, Buffer.from([...names.keys()].map((name) => `${name}\0`).join(""), "latin1"));
  if ("limited" in read) return LISTING_LIMIT;
  if (!("value" in read)) return read;
  // git-cat-file(1) BATCH OUTPUT: `<object> SP <type> SP <size>`, or `<name> SP missing`.
  const answers = latin1(read.value).split("\0").slice(0, -1);
  if (answers.length !== names.size) return MALFORMED;
  return { value: [...names.values()].some((moves, i) => /^[0-9a-f]+ tree \d+$/.test(answers[i]!) === moves) };
}

// gitignore(5): a step that writes this file changes the ignore rules, so a later step can replace a file that Git does not ignore now. A file system without case finds the name in any case.
// shortcut: a tracked file that `core.excludesFile` names does not count, read that value when a user meets this.
const isRules = (x: RawRecord): boolean => /(^|\/)\.gitignore$/i.test(x.path);

// Feature 017 contract Δ4: what Git replaces with no stop. `step`: the `--raw -z` listing of the step that runs now, or for a reset the arguments of that read. `commits`: the `diff-tree --stdin` lines of the commits that Git applies later.
// `unsure`: the paths that only a changed file of a later commit names. When HEAD renamed that file, Git writes the new path.
// At an untracked file of a later commit, Git stops and keeps the file, so this check gives no refusal for it. After a change of the ignore rules, `unsure` is undecided.
// No read gives the conflicts of a later commit. So `unsure` is undecided when Git can write another name there, or replace a file at a skip-worktree path.
export async function replacedCheck(ctx: ObserveContext, step: string[] | Uint8Array | null, commits: Uint8Array, unmerged: readonly string[]): Promise<Fact<{ sure: Replaced; unsure: Replaced }> | Refused> {
  // Before a reset, the index also holds the unmerged and the staged files of the stopped commit.
  const reset = commits.length > 0 && Array.isArray(step);
  const listings: [string[] | Uint8Array, Uint8Array?][] = [...(step === null ? [] : [[assumedArgs()], [step]] as [string[] | Uint8Array][]), ...(commits.length === 0 ? [] : ([...(reset ? [[headPathsArgs()]] : []), [trackedArgs()], [pickedPathsArgs(), commits]] as [string[], Uint8Array?][]))];
  const reads = await Promise.all(listings.map(([args, input]) => listingOf(ctx, args, input)));
  const end = firstEnd(reads.map((r) => ("limited" in r ? LISTING_LIMIT : "value" in r ? null : r)), isDeadlineStop);
  if (end !== null) return end;
  const outputs = reads.map((r) => ("value" in r ? r.value : new Uint8Array()));
  const assumed = step === null ? [] : assumedOf(outputs.shift()!);
  if (assumed === "malformed") return MALFORMED;
  const none = new Uint8Array();
  const [entries, listed] = commits.length === 0 ? [none, none] : (outputs.splice(-2) as [Uint8Array, Uint8Array]);
  const head = reset ? latin1(outputs.pop()!).split("\0").slice(0, -1) : null;
  const tracked = trackedOf(entries);
  const [now, picks] = [rawRecords(Buffer.concat(outputs), ctx.workspace.objectFormat), laterRecords(listed, ctx.workspace.objectFormat)];
  if (tracked === "malformed" || now === "malformed" || picks === "malformed") return MALFORMED;
  const later = picks.flatMap((pick) => pick.records);
  const listing = (statuses: string) => Buffer.from(later.filter((x) => statuses.includes(x.status)).map((x) => `:${x.srcMode} ${x.dstMode} ${x.src} ${x.dst} ${x.status}\0${x.path}\0`).join(""), "latin1");
  const [added, changed] = [listing("AT"), listing("M")];
  const [a, m] = [discardCandidates(Buffer.concat([...outputs, added]), ctx.workspace.objectFormat, assumed), discardCandidates(changed, ctx.workspace.objectFormat)] as [ReturnType<typeof discardCandidates>, ReturnType<typeof discardCandidates>];
  if (a === "malformed" || m === "malformed") return MALFORMED;
  if (a === "limit" || m === "limit") return unavailable("limit");
  const own = new Set(a.paths);
  const gone = new Set(unmerged);
  const sure = await replacedAt(ctx, a, gone);
  if (!("value" in sure)) return sure;
  const unsure = await replacedAt(ctx, { paths: m.paths.filter((path) => !own.has(path)), writes: m.writes }, gone);
  if (!("value" in unsure)) return unsure;
  const modes = (records: readonly RawRecord[]) => new Map(records.filter((x) => x.status !== "D").map((x) => [x.path, x.dstMode]));
  const written = modes(later);
  const outside = await outsideCheck(ctx, tracked.sparse.filter((path) => written.has(path)));
  if (!("value" in outside) && !("refused" in outside)) return outside;
  // Git deletes a path, or changes its type, with no conflict when each commit has the tracked file as the old one.
  const kept = new Map(tracked.modes);
  const clean = (x: RawRecord) => (x.status === "D" || x.status === "T") && tracked.modes.get(x.path) === `${x.srcMode} ${x.src}` && !gone.has(x.path);
  const changes = Map.groupBy([...now, ...later], (x) => x.path);
  for (const [path, records] of changes) if (records.every(clean)) kept.delete(path);
  const exposed = (sure.value.untracked !== null || unsure.value.untracked !== null) && [...now, ...later].some(isRules);
  const known = exposed || unsure.value.undecided || "refused" in outside || clashes(written, kept) || clashes(written, modes([...now, ...later]));
  const moves = known || picks.length === 0 ? { value: known } : await movesFiles(ctx, head ?? tracked.modes.keys(), now, picks, commits);
  if (!("value" in moves)) return moves;
  const undecided = moves.value;
  return { value: { sure: sure.value, unsure: { ...unsure.value, undecided } } };
}
