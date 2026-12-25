// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 010 contract Δ3 `reviewWorkbench` and `runWorkbench` for `reset`, `create-tag`, `cherry-pick`, and `revert-commit`, data-model §2 to §6, and plan.md D3 to D5.
// Git documents no exit status for these steps (research.md R3), so each outcome comes from a fresh `observe`.

import { DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, HISTORY_PARENTS_PER_COMMIT, PICK_COMMITS, STATUS_LISTING_BYTES, WINDOWS_COMMAND_LINE_UNITS } from "../contracts/limits";
import { tagNameRefusal } from "../contracts/tag-name";
import { refExists } from "./branch-ops";
import { EMPTY_TREE, isObjectId, isRefName } from "./commands";
import { createCollector, firstEnd, isDeadlineStop, stepUnits } from "./git-runner";
import { stepOf, type Fact, type Failure, type ObserveContext, type Stop } from "./hunk-publish";
import { trackingRefOf } from "./merge-rebase";
import { latin1 } from "./read-steps";
import { revCount, subjectsOf, unavailable, type Refused } from "./ref-facts";
import type { Workspace } from "./registration";
import type { Head } from "./snapshot";
import { conflictCheck, inTheWayCheck, namedListing, NONE_IGNORED, replacedCheck, type Ignored } from "./in-the-way";
import { detachCommit, detachCommits, trackedStatus } from "./switch";
import { changedRefs, changes } from "./sync";
import { observe, parentsOf } from "./sync-integrate";
import { parseAheadBehind } from "./sync-parsers";
import { copyRefs, hiddenChanges, indexMatches, indexState, readOut, refKey, trackedChanges, writtenTree } from "./sync-review";
import { lastBool, type ConfigEntry } from "./trust";
import { changedPathsArgs, cherryPickArgs, commitEncodingArgs, commitIsAncestorArgs, firstParentCountArgs, forceNoteCountArgs, independentArgs, mergeCountsArgs, parentsArgs, pickGraphArgs, pickLabelArgs, reflogOnlyCountArgs, resetArgs, resetCandidatesArgs, revertCommitArgs, rewrittenCountArgs, severalParentsArgs, tagArgs, tagNameCheckArgs } from "./workbench-commands";
import { conclude, killed, registerWorkbenchAction, type Observation, type PayloadOf, type WorkbenchRun } from "./workbench-review";

type Branch = Extract<Head, { state: "branch" }>;
const HEADS = "refs/heads/";
const TAGS = "refs/tags/";

// Data-model §6: Git allows both states, and the review refuses them (plan.md D4 read 1, D5 read 1).
const onBranch = (head: Head): Branch | Refused => (head.state === "unborn" ? unavailable("unborn") : head.state === "detached" ? unavailable("detached") : head);

export async function conflicted(ctx: ObserveContext): Promise<Fact<null> | Refused> {
  const index = await indexState(ctx);
  if (!("value" in index)) return index;
  return index.value.unmerged > 0 ? { refused: "CONFLICTED", result: { unmerged: index.value.unmerged } } : { value: null };
}

// 001 contract §5 "Deadline outcomes": a deadline closes the Job of the parallel reads, so it decides first. Then the first other end in today's read order decides.
const fault = (ends: readonly (Fact<unknown> | Refused | null)[]): Refused | Failure | Stop | null => firstEnd(ends.map((f) => (f === null || "value" in f ? null : f)), isDeadlineStop);

const objectPrecheck = (oid: string, objectFormat: Parameters<typeof isObjectId>[1]): Refused | null => (isObjectId(oid, objectFormat) ? null : { refused: "INVALID_REQUEST" });

// ---- Reset current branch to here (plan.md D4) ----

type ResetPayload = PayloadOf<"reset">;
type ResetPlan = {
  target: string;
  mode: ResetPayload["mode"];
  branch: string;
  from: string;
  leave: number;
  gain: number;
  reflogOnly: number;
  forceNote: { trackingRef: string } | null;
  trackedChanges: number;
  ignoredReplaced: number;
};
// Data-model §2 `reset`: the plan fields, the paths of the ignored files, the paths of `hiddenChanges`, and the tracked status digest.
interface ResetBound {
  plan: ResetPlan;
  hidden: string[];
  ignored: Ignored;
  tracked: string;
}

// git-rev-list(1) `--left-right --count`: the commits of HEAD that the target does not hold, then the commits of the target that HEAD does not hold.
async function resetCounts(ctx: ObserveContext, target: string): Promise<Fact<{ leave: number; gain: number }>> {
  const out = await readOut(ctx, mergeCountsArgs(target, ctx.workspace.objectFormat), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
  if ("limited" in out) return { code: "MALFORMED_GIT_OUTPUT" };
  if (!("value" in out)) return out;
  const counts = parseAheadBehind(out.value);
  return counts === null ? { code: "MALFORMED_GIT_OUTPUT" } : { value: { leave: counts.ahead, gain: counts.behind } };
}

registerWorkbenchAction<"reset", ResetBound>("reset", {
  precheck: (p, w) => objectPrecheck(p.target, w.objectFormat),
  async observe(ctx, p, { head, listing }) {
    const of = ctx.workspace.objectFormat;
    const branch = onBranch(head);
    if ("refused" in branch) return branch;
    // SC-010b: at most 4 review reads run at once. The two counts take the places of the two `start` reads, and the force note count follows the tracking ref reads.
    const start = Promise.all([conflicted(ctx), detachCommit(ctx, p.target)]);
    const upstream = trackingRefOf(ctx, branch, listing.entries);
    const counted = async <T>(read: (target: string) => Promise<T>): Promise<T | null> => {
      const [i, c] = await start;
      return "value" in i && "value" in c ? read(c.value) : null;
    };
    const force = upstream.then((u) => ("value" in u && u.value !== null ? counted((c) => revCount(ctx, forceNoteCountArgs(c, u.value!, of))) : null));
    const tracked = trackedStatus(ctx);
    // Only Hard writes the working files. This read takes the place of the status read.
    const [[index, target], counts, reflogOnly, tracking, kept, hidden, status] = await Promise.all([
      start,
      counted((c) => resetCounts(ctx, c)),
      counted((c) => revCount(ctx, reflogOnlyCountArgs(c, branch.target.slice(HEADS.length), of))),
      upstream,
      force,
      p.mode === "hard" ? tracked.then(() => hiddenChanges(ctx)) : { value: [] },
      tracked,
    ]);
    if (!("value" in index) || !("value" in target) || counts === null || !("value" in counts) || reflogOnly === null || !("value" in reflogOnly) || !("value" in tracking) || (kept !== null && !("value" in kept)) || !("value" in hidden) || !("value" in status)) return fault([index, target, counts, reflogOnly, tracking, kept, hidden, status])!;
    const t = target.value;
    const { leave, gain } = counts.value;
    const forceNote = kept !== null && kept.value < leave ? { trackingRef: tracking.value! } : null;
    // Research.md R2 P4, P15, and P17: Git overwrites an untracked file in the way. The listing names a path that `git rm --cached` removed and a changed working file.
    // No other read runs beside this check, so it stays the last review read before the reset.
    let ignored = NONE_IGNORED;
    if (p.mode === "hard") {
      const way = await inTheWayCheck(ctx, [resetCandidatesArgs(t, of)], true);
      if (!("value" in way)) return way;
      ignored = way.value;
    }
    // shortcut: a file with a staged change and a hidden edit counts twice, give the paths of `trackedStatus` when a user meets this.
    const plan: ResetPlan = { target: t, mode: p.mode, branch: branch.target, from: branch.oid, leave, gain, reflogOnly: reflogOnly.value, forceNote, trackedChanges: status.value.count + hidden.value.length, ignoredReplaced: ignored.ignored };
    return { bound: { plan, ignored, hidden: hidden.value, tracked: status.value.digest }, plan };
  },
  started: () => "reset",
  async run(r, p, { plan, tracked }) {
    const head = r.common.head as Branch;
    const end = await r.step(resetArgs(plan.target, p.mode, r.ctx.workspace.objectFormat), "reset");
    const settled = await r.reconcile([end]);
    if (settled === null) return r.unknown({ code: "GIT_FAILED" }, { action: "reset" });
    const exited = end.exit?.exitCode === 0;
    // Only the intended facts of Mixed and Hard use `same`.
    const [observed, status, same] = await Promise.all([observe(r.q, killed([end])), trackedStatus(r.q), exited && p.mode !== "soft" ? indexMatches(r.q, plan.target) : null]);
    // 001 contract §5 "Deadline outcomes": a read at its deadline closes the Job of the other reads.
    if (!("value" in observed) || !("value" in status)) return r.unknown(firstEnd([observed, status, same].map((f) => (f === null || "value" in f ? null : f)), isDeadlineStop)!, { action: "reset" });
    const o = observed.value;
    const result = { action: "reset", mode: p.mode, head: o.head, refs: changedRefs(r.before.refs, o.refs), trackedChanges: status.value.count };
    const expected = copyRefs(r.before.refs);
    expected.oids.set(refKey(head.target), plan.target);
    let intended = exited && !o.lock && o.state === "normal" && Bun.deepEquals(o.head, { state: "branch", target: head.target, oid: plan.target }, true) && changes(expected, o.refs).length === 0;
    // Data-model §4: Soft keeps the index. Mixed and Hard write the target tree into the index, and Hard also into the tracked files.
    if (intended && p.mode === "soft") intended = o.index.fingerprint === r.before.index.fingerprint;
    else if (intended && same !== null) {
      if (!("value" in same)) return r.unknown(same, result);
      intended = same.value;
      // git-status(1): `--ignore-submodules=all` of `trackedChanges` hides more than the `dirty` of `trackedStatus`. So no record there means no record here.
      if (intended && p.mode === "hard" && status.value.count > 0) {
        const dirty = await trackedChanges(r.q);
        if (!("value" in dirty)) return r.unknown(dirty, result);
        intended = !dirty.value;
      }
    }
    const changed = o.lock || result.refs.length > 0 || !Bun.deepEquals(o.head, head, true) || o.index.fingerprint !== r.before.index.fingerprint || o.state !== r.before.state || status.value.digest !== tracked;
    // Data-model §4: only the intended facts give success. FR-006: a step that did not exit 0 gives its output tail.
    conclude(r, { done: intended, intended: true, changed, canceled: settled.canceled, failed: exited ? null : end }, result);
  },
});

// ---- Create tag here (plan.md D3) ----

type Signs = { light: boolean; annotated: boolean };
// Data-model §2 `create-tag`: no `refs/tags/<name>` and the signing fact of the selected kind. `target` is the commit of the payload object.
interface TagBound {
  absent: true;
  signs: boolean;
  target: string;
}

// builtin/tag.c `git_tag_config` reads both keys with `git_config_bool`, which stops Git on a value that is no boolean. Null: such a value.
// Research.md R2 P8: `tag.gpgSign` signs both kinds, and `tag.forceSignAnnotated` signs a `-m` tag without `-a`.
function signsOf(entries: readonly ConfigEntry[]): Signs | null {
  const sign = lastBool(entries, "tag.gpgsign");
  const force = lastBool(entries, "tag.forcesignannotated");
  return sign === null || force === null ? null : { light: sign.value, annotated: sign.value || force.value };
}

registerWorkbenchAction<"create-tag", TagBound>("create-tag", {
  precheck(p, w) {
    const refused = objectPrecheck(p.target, w.objectFormat);
    if (refused !== null || p.name === null) return refused;
    const name = tagNameRefusal(p.name);
    return name === null ? null : name.code === "INVALID_REQUEST" ? { refused: "INVALID_REQUEST" } : unavailable(name.reason);
  },
  async observe(ctx, p, { listing }) {
    const of = ctx.workspace.objectFormat;
    // Plan.md D3: the open review (`name: null`) skips the name reads and the command-line bound, and it gives no token.
    if (p.name !== null) {
      const ref = `${TAGS}${p.name}`;
      const check = await stepOf(ctx, tagNameCheckArgs(p.name), createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM }));
      if (!("exit" in check)) return check;
      // git-check-ref-format(1): another exit than 0 refuses the name. A null exit is a Job close. The argv builders also need the `commands.ts` ref rule.
      if (check.exit.exitCode === null) return { code: "GIT_FAILED" };
      if (check.exit.exitCode !== 0 || !isRefName(ref)) return unavailable("invalid-name");
      const exists = await refExists(ctx, ref);
      if (!("value" in exists)) return exists;
      if (exists.value) return unavailable("name-exists", { ref });
    }
    const target = await detachCommit(ctx, p.target);
    if (!("value" in target)) return target;
    const signs = signsOf(listing.entries);
    if (signs === null) return unavailable("invalid-config");
    const annotated = p.message !== null;
    if (p.name !== null && !annotated && signs.light) return unavailable("tag-signing");
    if (p.name !== null && stepUnits(ctx, "integrate", tagArgs(p.name, target.value, p.message, of)) > WINDOWS_COMMAND_LINE_UNITS) return unavailable("message-size");
    const plan = { name: p.name, target: target.value, annotated, signs };
    return { bound: { absent: true, signs: annotated ? signs.annotated : signs.light, target: target.value }, plan, ...(p.name === null ? { token: false as const } : {}) };
  },
  started: () => "create-tag",
  async run(r, p, b) {
    // The dispatcher issues a token only for a review with a name.
    const name = p.name!;
    const key = refKey(`${TAGS}${name}`);
    const end = await r.step(tagArgs(name, b.target, p.message, r.ctx.workspace.objectFormat), "tag");
    const settled = await r.reconcile([end]);
    if (settled === null) return r.unknown({ code: "GIT_FAILED" }, { action: "create-tag" });
    const observed = await observe(r.q, killed([end]));
    if (!("value" in observed)) return r.unknown(observed, { action: "create-tag" });
    const o = observed.value;
    const value = o.refs.oids.get(key) ?? null;
    const result = { action: "create-tag", head: o.head, refs: changedRefs(r.before.refs, o.refs), tag: value === null ? null : { name, oid: value, annotated: value !== b.target } };
    const expected = copyRefs(r.before.refs);
    if (value !== null) expected.oids.set(key, value);
    const exited = end.exit?.exitCode === 0;
    let intended = exited && value !== null && !r.before.refs.oids.has(key) && changes(expected, o.refs).length === 0 && Bun.deepEquals(o.head, r.common.head, true) && o.state === r.before.state && !o.lock;
    // Data-model §4: a lightweight value is the target. An annotated value is a tag object that peels to the target.
    if (intended && p.message === null) intended = value === b.target;
    else if (intended && value !== b.target) {
      const peeled = await detachCommit(r.q, value!);
      if (!("value" in peeled) && !("refused" in peeled)) return r.unknown(peeled, result);
      intended = "value" in peeled && peeled.value === b.target;
    } else intended = false;
    const changed = o.lock || result.refs.length > 0 || !Bun.deepEquals(o.head, r.common.head, true) || o.state !== r.before.state || o.index.fingerprint !== r.before.index.fingerprint;
    conclude(r, { done: intended, intended: true, changed, canceled: settled.canceled, failed: exited ? null : end }, result);
  },
});

// ---- Cherry-pick commit and Revert commit (plan.md D5), several commits (feature 017 plan.md D7) ----

type PickPayload = PayloadOf<"cherry-pick" | "revert-commit">;
type Parent = { oid: string; subject: string | null };
type PickPlan = {
  commits: string[];
  parents: Parent[];
  mainline: number | null;
  branch: string;
  ignoredReplaced?: number;
  laterUnchecked?: true;
};
// Data-model §2: the plan and the clean tracked tree.
interface PickBound {
  plan: PickPlan;
  clean: true;
}

const commitsOf = (p: PickPayload): string[] => (p.action === "cherry-pick" ? p.commits : [p.commit]);
// Feature 017 research.md D-2: the 010 plan of `revert-commit` keeps its one `commit`.
const shown = (p: PickPayload, plan: PickPlan) => {
  if (p.action === "cherry-pick") return plan;
  const { commits, ...rest } = plan;
  return { commit: commits[0]!, ...rest };
};

// git-rev-list(1) `--parents`: one line with the commit and its parents. The bound holds the line of HISTORY_PARENTS_PER_COMMIT parents, so more bytes mean more parents.
async function parentsRead(ctx: ObserveContext, commit: string): Promise<Fact<string[]> | Refused> {
  const of = ctx.workspace.objectFormat;
  const out = await readOut(ctx, parentsArgs(commit, of), (HISTORY_PARENTS_PER_COMMIT + 1) * (commit.length + 1));
  if ("limited" in out) return unavailable("limit");
  if (!("value" in out)) return out;
  const text = latin1(out.value);
  const ids = text.endsWith("\n") ? text.slice(0, -1).split(" ") : null;
  if (ids === null || ids[0] !== commit || !ids.every((id) => isObjectId(id, of))) return { code: "MALFORMED_GIT_OUTPUT" };
  return { value: ids.slice(1) };
}

// git-merge-base(1) `--is-ancestor`: exit 0 true, exit 1 false. Another exit gives GIT_FAILED.
async function onBranchRead(ctx: ObserveContext, commit: string): Promise<Fact<boolean>> {
  const step = await stepOf(ctx, commitIsAncestorArgs(commit, ctx.workspace.objectFormat), createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM }));
  if (!("exit" in step)) return step;
  return step.exit.exitCode === 0 ? { value: true } : step.exit.exitCode === 1 ? { value: false } : { code: "GIT_FAILED" };
}

// The parents of each commit, in the order of `commits`.
async function severalParents(ctx: ObserveContext, commits: string[]): Promise<Fact<string[][]> | Refused> {
  const of = ctx.workspace.objectFormat;
  const out = await readOut(ctx, severalParentsArgs(commits, of), commits.length * (HISTORY_PARENTS_PER_COMMIT + 1) * (commits[0]!.length + 1));
  if ("limited" in out) return unavailable("limit");
  if (!("value" in out)) return out;
  const text = latin1(out.value);
  const lines = text.endsWith("\n") ? text.slice(0, -1).split("\n").map((line) => line.split(" ")) : [];
  if (lines.length !== commits.length || !lines.every((ids, i) => ids[0] === commits[i] && ids.every((id) => isObjectId(id, of)))) return { code: "MALFORMED_GIT_OUTPUT" };
  if (lines.some((ids) => ids.length > HISTORY_PARENTS_PER_COMMIT + 1)) return unavailable("limit");
  return { value: lines.map((ids) => ids.slice(1)) };
}

// The commits that no other commit of the list reaches.
async function independent(ctx: ObserveContext, commits: string[]): Promise<Fact<Set<string>>> {
  const of = ctx.workspace.objectFormat;
  const out = await readOut(ctx, independentArgs(commits, of), commits.length * (commits[0]!.length + 1));
  if ("limited" in out) return { code: "MALFORMED_GIT_OUTPUT" };
  if (!("value" in out)) return out;
  const text = latin1(out.value);
  const ids = text.endsWith("\n") ? text.slice(0, -1).split("\n") : null;
  if (ids === null || !ids.every((id) => isObjectId(id, of))) return { code: "MALFORMED_GIT_OUTPUT" };
  return { value: new Set(ids) };
}

// One read decides the order of all commits. `later`: a commit comes after its descendant in the list. `bases`: the commits that reach no other commit of the list.
// `held`: HEAD reaches a commit. Null: more history than one listing holds.
// shortcut: STATUS_LISTING_BYTES holds about 390,000 commits outside HEAD; stream the lines when a user needs more.
async function pickGraph(ctx: ObserveContext, commits: string[]): Promise<Fact<{ held: boolean; later: boolean; bases: string[] } | null>> {
  const of = ctx.workspace.objectFormat;
  const out = await readOut(ctx, pickGraphArgs(commits, of), STATUS_LISTING_BYTES);
  if ("limited" in out) return { value: null };
  if (!("value" in out)) return out;
  const text = latin1(out.value);
  if (text !== "" && !text.endsWith("\n")) return { code: "MALFORMED_GIT_OUTPUT" };
  const lines = text === "" ? [] : text.slice(0, -1).split("\n").map((line) => line.split(" "));
  if (!lines.every((ids) => ids.every((id) => isObjectId(id, of)))) return { code: "MALFORMED_GIT_OUTPUT" };
  const at = new Map(commits.map((c, i) => [c, i]));
  const listed = new Set(lines.map((ids) => ids[0]!));
  // Children come first, so each commit already has the lowest list position of its descendants.
  const first = new Map<string, number>();
  let later = false;
  for (const [id, ...parents] of lines as [string, ...string[]][]) {
    const own = at.get(id) ?? Infinity;
    const child = first.get(id) ?? Infinity;
    if (own !== Infinity && child < own) later = true;
    for (const parent of parents) first.set(parent, Math.min(own, child, first.get(parent) ?? Infinity));
  }
  const reaches = new Set<string>();
  for (const [id, ...parents] of lines.reverse() as [string, ...string[]][]) if (parents.some((p) => at.has(p) || reaches.has(p))) reaches.add(id);
  return { value: { held: commits.some((c) => !listed.has(c)), later, bases: commits.filter((c) => !reaches.has(c)) } };
}

// sequencer.c `get_message` (the same in Git 2.55 and 2.56): the label of a commit in the names of its conflicts, as a byte string. Null: not known, because Git writes it in `i18n.commitEncoding`.
async function pickLabel(ctx: ObserveContext, commit: string): Promise<Fact<string | null>> {
  const out = createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM });
  const encoding = await stepOf(ctx, commitEncodingArgs(), out);
  if (!("exit" in encoding)) return encoding;
  if (encoding.exit.exitCode !== 1 && (encoding.exit.exitCode !== 0 || !/^utf-?8\n$/i.test(latin1(out.take())))) return { value: null };
  const read = await readOut(ctx, pickLabelArgs(commit, ctx.workspace.objectFormat), STATUS_LISTING_BYTES);
  if (!("value" in read)) return "limited" in read ? { value: null } : read;
  // commit.c `find_commit_subject` skips the blank lines and takes one line.
  const m = /^([0-9a-f]+)\0(?:[ \t\r]*\n)*([^\n]*)/.exec(latin1(read.value));
  return { value: m === null ? null : `${m[1]} (${m[2]})` };
}

// Git refuses the first commit over an untracked file, and it replaces an ignored file. The computed step names the exact paths, also when HEAD renamed a file or a folder.
// At a later commit, Git stops and keeps an untracked file, but it deletes a submodule or a nested repository with no stop.
// shortcut: the plan has no field for `unsure`, so the count includes it; add one when a user meets a wrong count.
async function pickWay(ctx: ObserveContext, head: string, base: string, theirs: string, later: readonly string[], revert = false): Promise<Fact<Pick<PickPlan, "ignoredReplaced" | "laterUnchecked">> | Refused> {
  const step = await writtenTree(ctx, base, theirs);
  if (!("value" in step)) return step;
  if (step.value === null) return { value: { laterUnchecked: true } };
  const outside = await conflictCheck(ctx, step.value);
  if (!("value" in outside)) return outside;
  const named = await namedListing(ctx, changedPathsArgs(head, step.value.tree, ctx.workspace.objectFormat), [head, base, theirs], async () => {
    const label = await pickLabel(ctx, revert ? base : theirs);
    return "value" in label ? { value: label.value === null ? null : { [theirs]: revert ? `parent of ${label.value}` : label.value } } : label;
  });
  if (!("value" in named)) return named;
  const { listing } = named.value;
  const way = await inTheWayCheck(ctx, [listing], true);
  if (!("value" in way)) return way;
  const check = await replacedCheck(ctx, listing, new TextEncoder().encode(later.map((line) => `${line}\n`).join("")), []);
  if (!("value" in check)) return check;
  const { sure, unsure } = check.value;
  const repositories = sure.repositories ?? unsure.repositories;
  if (repositories !== null) return { refused: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", ...repositories } };
  const ignored = sure.ignored + unsure.ignored;
  return { value: { ...(ignored === 0 ? {} : { ignoredReplaced: ignored }), ...(sure.undecided || unsure.undecided || outside.value || !named.value.sure ? { laterUnchecked: true } : {}) } };
}

async function observePick(ctx: ObserveContext, p: PickPayload, head: Head): Promise<Observation<PickBound>> {
  const branch = onBranch(head);
  if ("refused" in branch) return branch;
  const picked = commitsOf(p);
  if (picked.length > 1) return observeSeveral(ctx, picked, branch);
  // A Cherry-pick reads the tracked status only after `already-on-branch`, because that refusal needs no status.
  const [index, target, early] = await Promise.all([conflicted(ctx), detachCommit(ctx, picked[0]!), p.action === "revert-commit" ? trackedChanges(ctx) : null]);
  if (!("value" in index) || !("value" in target) || isDeadlineStop(early)) return fault([index, target, early])!;
  const commit = target.value;
  const [parents, ancestor] = await Promise.all([parentsRead(ctx, commit), p.action === "cherry-pick" ? onBranchRead(ctx, commit) : { value: false }]);
  if (!("value" in parents) || isDeadlineStop(ancestor)) return fault([parents, ancestor])!;
  const ids = parents.value;
  // Only `mainline-needed` and the plan show the subjects. A refusal of a commit with fewer than 2 parents reads none.
  const named = ids.length >= 2 ? await subjectsOf(ctx, ids) : null;
  if (named !== null && !("value" in named)) return named;
  const listed = (subjects: (string | null)[]) => ids.map((oid, i) => ({ oid, subject: subjects[i]! }));
  // Research.md R2 P7: Git refuses a merge without `-m` and a mainline for a commit with one parent.
  if (named !== null && p.mainline === null) return unavailable("mainline-needed", { parents: listed(named.value) });
  if (named === null && p.mainline !== null) return unavailable("not-merge");
  if (p.mainline !== null && p.mainline > ids.length) return { refused: "INVALID_REQUEST" };
  if (!("value" in ancestor)) return ancestor;
  if (ancestor.value) return unavailable("already-on-branch", { commit });
  // Git-cherry-pick(1) and git-revert(1): "This requires your working tree to be clean". Research.md R4 takes this rule over the P10 behavior.
  const dirty = early ?? (await trackedChanges(ctx));
  if (!("value" in dirty)) return dirty;
  if (dirty.value) return unavailable("dirty-tree");
  const parent = ids[(p.mainline ?? 1) - 1] ?? EMPTY_TREE[ctx.workspace.objectFormat];
  const way = await (p.action === "revert-commit" ? pickWay(ctx, branch.oid, commit, parent, [], true) : pickWay(ctx, branch.oid, parent, commit, []));
  if (!("value" in way)) return way;
  const subjects = named ?? (await subjectsOf(ctx, ids));
  if (!("value" in subjects)) return subjects;
  const plan: PickPlan = { commits: [commit], parents: listed(subjects.value), mainline: p.mainline, branch: branch.target, ...way.value };
  return { bound: { plan, clean: true }, plan: shown(p, plan) };
}

// Feature 017 research.md R6 and spec FR-052: the 010 refusals apply once, then `merge-in-selection`, then the first commit that HEAD holds.
async function observeSeveral(ctx: ObserveContext, picked: string[], branch: Branch): Promise<Observation<PickBound>> {
  const index = await conflicted(ctx);
  if (!("value" in index)) return index;
  const detached = await detachCommits(ctx, picked);
  if (!("value" in detached)) return detached;
  const commits = detached.value;
  // Two IDs of one commit, for example a tag object and its commit.
  if (new Set(commits).size !== commits.length) return { refused: "INVALID_REQUEST" };
  const parents = await severalParents(ctx, commits);
  if (!("value" in parents)) return parents;
  if (parents.value.some((ids) => ids.length >= 2)) return unavailable("merge-in-selection");
  const graph = await pickGraph(ctx, commits);
  if (!("value" in graph)) return graph;
  if (graph.value === null) return unavailable("limit");
  const { held, later, bases } = graph.value;
  // With skewed commit dates, `rev-list` can also list a commit that HEAD reaches (revision.c `SLOP`). HEAD then also reaches a base, and `merge-base` is exact.
  const tips = held ? null : await independent(ctx, [branch.oid, ...bases]);
  if (tips !== null && !("value" in tips)) return tips;
  if (tips === null || bases.some((c) => !tips.value.has(c))) {
    // SC-010b: at most 4 review reads run at once. The refusal names the first commit of the list that HEAD holds.
    for (let i = 0; i < commits.length; i += 4) {
      const reads = await Promise.all(commits.slice(i, i + 4).map((c) => onBranchRead(ctx, c)));
      const end = fault(reads);
      if (end !== null) return end;
      const on = reads.findIndex((f) => (f as { value: boolean }).value);
      if (on >= 0) return unavailable("already-on-branch", { commit: commits[i + on]! });
    }
    // HEAD moved between the reads.
    return { refused: "STALE_REVIEW" };
  }
  // Git would apply a commit after its descendant.
  if (later) return { refused: "INVALID_REQUEST" };
  const dirty = await trackedChanges(ctx);
  if (!("value" in dirty)) return dirty;
  if (dirty.value) return unavailable("dirty-tree");
  const way = await pickWay(ctx, branch.oid, parents.value[0]![0] ?? EMPTY_TREE[ctx.workspace.objectFormat], commits[0]!, commits.slice(1));
  if (!("value" in way)) return way;
  const plan: PickPlan = { commits, parents: [], mainline: null, branch: branch.target, ...way.value };
  return { bound: { plan, clean: true }, plan };
}

async function runPick(r: WorkbenchRun, p: PickPayload, { plan }: PickBound): Promise<void> {
  const action = p.action;
  const head = r.common.head as Branch;
  const of = r.ctx.workspace.objectFormat;
  const end = await r.step(action === "cherry-pick" ? cherryPickArgs(plan.commits, plan.mainline, p.recordOrigin, of) : revertCommitArgs(plan.commits[0]!, plan.mainline, of), action);
  const settled = await r.reconcile([end]);
  if (settled === null) return r.unknown({ code: "GIT_FAILED" }, { action });
  const [observed, dirty] = await Promise.all([observe(r.q, killed([end])), trackedChanges(r.q)]);
  // 001 contract §5 "Deadline outcomes": a read at its deadline closes the Job of the other read.
  if (!("value" in observed) || !("value" in dirty)) return r.unknown(firstEnd([observed, dirty].map((f) => ("value" in f ? null : f)), isDeadlineStop)!, { action });
  const o = observed.value;
  const result = { action, head: o.head, refs: changedRefs(r.before.refs, o.refs), operationState: o.state, unmerged: o.index.unmerged };
  const stopped = o.state === "cherry-picking" || o.state === "reverting";
  const exited = end.exit?.exitCode === 0;
  const changed = o.lock || result.refs.length > 0 || !Bun.deepEquals(o.head, head, true) || o.index.fingerprint !== r.before.index.fingerprint || o.state !== r.before.state || dirty.value;
  let intended = false;
  if (exited && o.state === "normal" && !o.lock && !dirty.value && o.head.state === "branch" && o.head.target === head.target && o.head.oid !== head.oid) {
    const expected = copyRefs(r.before.refs);
    expected.oids.set(refKey(head.target), o.head.oid);
    if (changes(expected, o.refs).length === 0) {
      const n = plan.commits.length;
      if (n === 1) {
        // Data-model §4 row 1: one new commit on the same branch with the old HEAD as its only parent, and no other change.
        const parents = await parentsOf(r.q, o.head.oid);
        if (!("value" in parents)) return r.unknown(parents, result);
        intended = Bun.deepEquals(parents.value, [head.oid]);
      } else {
        // Feature 017 research.md R6: N new commits, all on the first-parent line, above the old HEAD.
        const [all, first, kept] = await Promise.all([revCount(r.q, rewrittenCountArgs(head.oid, of)), revCount(r.q, firstParentCountArgs(head.oid, of)), onBranchRead(r.q, head.oid)]);
        if (!("value" in all) || !("value" in first) || !("value" in kept)) return r.unknown(firstEnd([all, first, kept].map((f) => ("value" in f ? null : f)), isDeadlineStop)!, result);
        intended = all.value === n && first.value === n && kept.value;
      }
    }
  }
  // Data-model §4: a stop with unmerged entries states them. FR-006: any other step that did not exit 0 gives its output tail.
  const tail = !exited && !(stopped && o.index.unmerged > 0);
  conclude(r, { done: intended, intended: true, changed, canceled: settled.canceled, failed: tail ? end : null }, result);
}

const pickPrecheck = (p: PickPayload, w: Workspace): Refused | null => {
  const picked = commitsOf(p);
  // Feature 017 research.md D-1: the schema admits PICK_COMMITS + 1 commits.
  if (picked.length > PICK_COMMITS) return unavailable("limit");
  for (const c of picked) {
    const refused = objectPrecheck(c, w.objectFormat);
    if (refused !== null) return refused;
  }
  return null;
};

for (const action of ["cherry-pick", "revert-commit"] as const) {
  registerWorkbenchAction<typeof action, PickBound>(action, {
    precheck: pickPrecheck,
    observe: (ctx, p, { head }) => observePick(ctx, p, head),
    started: (p) => p.action,
    run: runPick,
  });
}
