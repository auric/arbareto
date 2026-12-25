// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 024 contract Δ2 `readBisect`, Δ3 bisect actions, data-model §2 to §4, and plan.md D3, D4.
// No exit of a `git bisect` subcommand decides an outcome (research.md R1, G1). Fresh reads of the refs and the bisect files decide.

import { open } from "node:fs/promises";
import type { BisectState } from "../contracts/envelope";
import { DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, HISTORY_COMMIT_OBJECT_BYTES, REF_LISTING_BYTES, REF_LISTING_RECORDS, WINDOWS_COMMAND_LINE_UNITS } from "../contracts/limits";
import { bisectHeadExistsArgs, bisectMergeBaseArgs, bisectRangeArgs, bisectRefsArgs, bisectStepArgs, bisectSubjectArgs, bisectTermArgs, isObjectId, type BisectStep } from "./commands";
import { conflicted } from "./commit-actions";
import { createCollector, firstEnd, isDeadlineStop, stepUnits } from "./git-runner";
import { captureHead } from "./history";
import { isStop, settled, stepOf, type Fact, type Failure, type ObserveContext, type Stop } from "./hunk-publish";
import { latin1 } from "./read-steps";
import { unavailable, type Refused } from "./ref-facts";
import type { Head } from "./snapshot";
import { bisectFactOf, type WorkspaceReader } from "./status";
import { displayPath } from "./status-parser";
import { detachCommit, trackedStatus } from "./switch";
import { changedRefs } from "./sync";
import { observe } from "./sync-integrate";
import { parseRefListing, readOut } from "./sync-review";
import { containsOutsideBisectArgs } from "./workbench-commands";
import { conclude, killed, registerWorkbenchAction, type Observation, type PayloadOf, type StepEnd, type WorkbenchRun } from "./workbench-review";

export type BisectContext = ObserveContext & { reader: Pick<WorkspaceReader, "operationState" | "bisectFiles"> };
// Contract Δ2: the ref listing bound that stopped the read.
export type BisectLimit = { limit: "REF_LISTING_RECORDS" | "REF_LISTING_BYTES" };

const BISECT = "refs/bisect/";
const LF = 0x0a;
const EMPTY = { bad: null, good: [], skip: [], rangeCount: null, ancestorsOk: false, mergeBase: null, firstBad: null, subject: null, possible: null, headMarked: false } as const;
const bare = (state: "none" | "unknown", head: string | null): BisectState => ({ ...EMPTY, good: [], skip: [], state, head });

// A failed Git read gives the `unknown` state (data-model §3 rule 1). A Cancel or a deadline stops the read.
type Read<T> = { value: T } | Stop | "unknown";
const readOf = <T>(f: Fact<T> | { limited: true }): Read<T> => ("value" in f ? f : isStop(f) ? f : "unknown");

async function headOf(ctx: ObserveContext): Promise<Fact<string | null>> {
  const h = await settled(ctx.signal, captureHead(ctx.runner, ctx));
  if (isStop(h) || "code" in h) return h;
  if ("failed" in h) return { code: h.failed };
  return { value: h.state === "unborn" ? null : h.oid };
}

// Research.md R4: `bisect_start` writes `BISECT_NAMES` as the quoted pathspecs and LF. Only one LF byte is a session without a path filter.
async function namesPlain(path: string): Promise<boolean | null> {
  try {
    const file = await open(path, "r");
    try {
      const buffer = new Uint8Array(2);
      const { bytesRead } = await file.read(buffer, 0, 2, 0);
      return bytesRead === 1 && buffer[0] === LF;
    } finally {
      await file.close();
    }
  } catch {
    return null;
  }
}

// Research.md R4: `git bisect terms --term-good` and `--term-bad`. An exit other than 0 gives `unknown`.
async function termOf(ctx: ObserveContext, which: "good" | "bad"): Promise<Read<string>> {
  const out = await readOut(ctx, bisectTermArgs(which), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
  const r = readOf(out);
  return r === "unknown" || !("value" in r) ? r : { value: latin1(r.value) };
}

// git-show-ref(1) `--exists`: 0 exists, 2 missing. Another exit is no fact.
async function bisectHead(ctx: ObserveContext): Promise<Read<boolean>> {
  const step = await stepOf(ctx, bisectHeadExistsArgs(), createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM }));
  if (!("exit" in step)) return isStop(step) ? step : "unknown";
  return step.exit.exitCode === 0 ? { value: true } : step.exit.exitCode === 2 ? { value: false } : "unknown";
}

// Decision 2026-12-11: `log -z --format=%H%x00%s` prints the object ID, NUL, the subject bytes, and NUL. Above the 001 commit object bound, the read is no fact (data-model §3 rule 1).
async function subjectOf(ctx: ObserveContext, oid: string): Promise<Read<string>> {
  const r = readOf(await readOut(ctx, bisectSubjectArgs(oid, ctx.workspace.objectFormat), HISTORY_COMMIT_OBJECT_BYTES));
  if (r === "unknown" || !("value" in r)) return r;
  const bytes = r.value;
  const idEnd = bytes.indexOf(0);
  if (idEnd < 0 || latin1(bytes.subarray(0, idEnd)) !== oid || bytes.indexOf(0, idEnd + 1) !== bytes.length - 1) return "unknown";
  return { value: displayPath(bytes.subarray(idEnd + 1, bytes.length - 1)) };
}

// Contract Δ2 `readBisect`, data-model §2 and §3.
export async function readBisect(ctx: BisectContext): Promise<Fact<BisectState> | BisectLimit> {
  const of = ctx.workspace.objectFormat;
  const [filesEnd, headEnd] = await Promise.all([settled(ctx.signal, ctx.reader.bisectFiles(ctx)), headOf(ctx)]);
  if (filesEnd === "canceled" || filesEnd === "deadline") return { stop: filesEnd };
  if ("stop" in filesEnd) return filesEnd;
  if ("refused" in filesEnd) return { code: filesEnd.refused };
  if ("code" in filesEnd) return filesEnd;
  if (!("value" in headEnd)) return headEnd;
  const head = headEnd.value;
  const { files, paths } = filesEnd;
  const fact = bisectFactOf(files);
  if (fact === "none") return { value: bare("none", head) };
  const unknown = { value: bare("unknown", head) };
  if (fact === "unknown" || paths === null) return unknown;

  // Contract Δ2 step 1, with the 001 ref listing bounds (research.md R6).
  const out = createCollector({ maxBytes: REF_LISTING_BYTES, maxRecords: REF_LISTING_RECORDS, separator: LF });
  const listed = await stepOf(ctx, bisectRefsArgs(), out);
  if (!("exit" in listed)) return isStop(listed) ? listed : unknown;
  if (out.limited) return { limit: out.records > REF_LISTING_RECORDS ? "REF_LISTING_RECORDS" : "REF_LISTING_BYTES" };
  const refs = listed.exit.exitCode === 0 ? parseRefListing(out.take(), of) : null;
  if (refs === null) return unknown;

  // Contract Δ2 step 2. A missing `BISECT_TERMS` gives the default terms, but not with bisect refs (research.md R4).
  const terms = files.BISECT_TERMS;
  if (terms === null) return unknown;
  if (terms === false && refs.oids.size > 0) return unknown;
  if (terms !== false) {
    const [good, bad] = await Promise.all([termOf(ctx, "good"), termOf(ctx, "bad")]);
    for (const t of [good, bad]) if (t !== "unknown" && !("value" in t)) return t;
    if (good === "unknown" || bad === "unknown") return unknown;
    if (!("value" in good) || !("value" in bad)) return unknown;
    if (good.value !== "good\n" || bad.value !== "bad\n") return { value: { ...EMPTY, good: [], skip: [], state: "unsupported", reason: "custom-terms", head } };
  }

  // Research.md R6: with the default terms, only the three name forms exist. The commit comes from `%(objectname)`.
  let bad: string | null = null;
  const good: string[] = [];
  const skip: string[] = [];
  for (const [key, oid] of refs.oids) {
    const name = key.slice(BISECT.length);
    if (!key.startsWith(BISECT)) return unknown;
    if (name === "bad") bad = oid;
    else if (name.startsWith("good-") && isObjectId(name.slice(5), of)) good.push(oid);
    else if (name.startsWith("skip-") && isObjectId(name.slice(5), of)) skip.push(oid);
    else return unknown;
  }
  good.sort();
  skip.sort();

  // Contract Δ2 steps 0 and 3: the session shape (research.md R4). A failed read gives `unknown` before any shape reason.
  const names = files.BISECT_NAMES;
  const firstParent = files.BISECT_FIRST_PARENT;
  const resetWhenFound = files.BISECT_RESET_WHEN_FOUND;
  const ancestors = files.BISECT_ANCESTORS_OK;
  if (names === null || names === false || firstParent === null || resetWhenFound === null || ancestors === null) return unknown;
  const [plainNames, noCheckout] = await Promise.all([names.size === 1 ? namesPlain(paths.BISECT_NAMES) : Promise.resolve(false), bisectHead(ctx)]);
  if (noCheckout !== "unknown" && !("value" in noCheckout)) return noCheckout;
  if (plainNames === null || noCheckout === "unknown") return unknown;
  const reason = !plainNames ? "path-filter" : firstParent !== false ? "first-parent" : noCheckout.value ? "no-checkout" : resetWhenFound !== false && resetWhenFound.size > 0 ? "reset-when-found" : null;
  const ancestorsOk = ancestors !== false;
  const headMarked = head !== null && (head === bad || good.includes(head) || skip.includes(head));
  const marks = { ...EMPTY, bad, good, skip, head, ancestorsOk, headMarked };
  if (reason !== null) return { value: { ...marks, state: "unsupported", reason } };
  if (bad === null) return { value: { ...marks, state: good.length === 0 ? "waiting-both" : "waiting-bad" } };
  if (good.length === 0) return { value: { ...marks, state: "waiting-good" } };

  // Contract Δ2 step 4 and research.md R5: the range count through `--stdin`.
  const input = new TextEncoder().encode([bad, ...good.map((g) => `^${g}`)].map((line) => `${line}\n`).join(""));
  const counted = readOf(await readOut(ctx, bisectRangeArgs(true), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, input));
  if (counted === "unknown") return unknown;
  if (!("value" in counted)) return counted;
  const m = /^(0|[1-9][0-9]*)\n$/.exec(latin1(counted.value));
  if (m === null) return unknown;
  const rangeCount = Number(m[1]);
  const ranged = { ...marks, rangeCount };
  if (rangeCount === 0) return { value: { ...ranged, state: "inconsistent" } };

  // Research.md R3: without `BISECT_ANCESTORS_OK`, Git checks the merge bases before its range step, so no result exists yet.
  if (!ancestorsOk) {
    const args = bisectMergeBaseArgs(bad, good, of);
    if (stepUnits(ctx, "read", args) > WINDOWS_COMMAND_LINE_UNITS) return { value: { ...ranged, state: "unsupported", reason: "too-many-marks" } };
    // git-merge-base(1): two commits can have any number of best common ancestors, so the 001 ref listing byte bound applies.
    const raw = await readOut(ctx, args, REF_LISTING_BYTES);
    if ("limited" in raw) return { limit: "REF_LISTING_BYTES" };
    const based = readOf(raw);
    if (based === "unknown") return unknown;
    if (!("value" in based)) return based;
    const text = latin1(based.value);
    const bases = text.endsWith("\n") ? text.slice(0, -1).split("\n") : null;
    if (bases === null || !bases.every((b) => isObjectId(b, of))) return unknown;
    if (bases.includes(bad)) return { value: { ...ranged, state: "inconsistent" } };
    return { value: { ...ranged, state: "testing", mergeBase: bases.find((b) => !good.includes(b) && !skip.includes(b)) ?? null } };
  }
  if (rangeCount === 1) {
    const subject = await subjectOf(ctx, bad);
    if (subject === "unknown" || !("value" in subject)) return subject === "unknown" ? unknown : subject;
    return { value: { ...ranged, state: "result", firstBad: bad, subject: subject.value } };
  }

  // Contract Δ2 step 5: only when the skip refs can cover every range commit but the bad one.
  if (rangeCount - 1 <= skip.length) {
    const listedRange = readOf(await readOut(ctx, bisectRangeArgs(false), rangeCount * (of === "sha1" ? 41 : 65), input));
    if (listedRange === "unknown") return unknown;
    if (!("value" in listedRange)) return listedRange;
    const text = latin1(listedRange.value);
    const range = text.endsWith("\n") ? text.slice(0, -1).split("\n") : null;
    if (range === null || range.length !== rangeCount || !range.every((r) => isObjectId(r, of))) return unknown;
    if (range.every((r) => r === bad || skip.includes(r))) return { value: { ...ranged, state: "only-skipped", possible: range.toSorted() } };
  }
  return { value: { ...ranged, state: "testing" } };
}

// ---- Workbench actions (contract Δ3, data-model §4) ----

// Data-model §4 "Bound of each review": the fresh bisect state (with HEAD and the sorted marks), the tracked-change count, and the commit of `unheld`.
interface BisectBound {
  bisect: BisectState;
  tracked: number;
  unreachable: string | null;
}

type Reads = { bisect: BisectState; tracked: number; unmerged: Refused | null };

const limitFailure = (l: BisectLimit): Failure => ({ code: "OUTPUT_LIMIT", reason: l.limit });

// The reads of every review. A deadline decides first (001 contract §5 "Deadline outcomes").
async function reviewReads(ctx: BisectContext): Promise<Fact<Reads> | Failure | Stop> {
  const [state, index, status] = await Promise.all([readBisect(ctx), conflicted(ctx), trackedStatus(ctx)]);
  const s = "limit" in state ? limitFailure(state) : state;
  const ends = [s, "refused" in index ? null : index, status].map((f) => (f === null || "value" in f ? null : f));
  const end = firstEnd(ends, isDeadlineStop);
  if (end !== null) return end;
  return { value: { bisect: (s as { value: BisectState }).value, tracked: (status as { value: { count: number } }).value.count, unmerged: "refused" in index ? index : null } };
}

const marked = (s: BisectState, commit: string): boolean => s.bad === commit || s.good.includes(commit) || s.skip.includes(commit);
const NOT_MARKABLE: readonly BisectState["state"][] = ["none", "unknown", "unsupported", "inconsistent", "result", "only-skipped"];

// The detached HEAD commit when no ref outside `refs/bisect/` holds it: the user made it during the bisect. `moves`: the action can check out another commit.
async function unheld(ctx: ObserveContext, head: Head, moves: boolean): Promise<Fact<string | null>> {
  if (!moves || head.state !== "detached") return { value: null };
  const holders = await readOut(ctx, containsOutsideBisectArgs(head.oid, ctx.workspace.objectFormat), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
  if ("limited" in holders) return { code: "OUTPUT_LIMIT", reason: "DIAGNOSTIC_RETAINED_BYTES_PER_STREAM" };
  return "value" in holders ? { value: holders.value.length === 0 ? head.oid : null } : holders;
}

async function bound(ctx: ObserveContext, r: Reads, head: Head, moves: boolean, plan: Record<string, unknown>): Promise<Observation<BisectBound>> {
  const lost = await unheld(ctx, head, moves);
  if (!("value" in lost)) return lost;
  return { bound: { bisect: r.bisect, tracked: r.tracked, unreachable: lost.value }, plan: { ...plan, ...(lost.value === null ? {} : { unreachable: lost.value }) } };
}

registerWorkbenchAction<"bisect-start", BisectBound>("bisect-start", {
  async observe(ctx, p, { head }) {
    const [reads, target] = await Promise.all([reviewReads(ctx), detachCommit(ctx, p.commit)]);
    if (!("value" in reads)) return reads;
    const r = reads.value;
    if (r.bisect.state !== "none") return unavailable("bisect-active");
    if (head.state === "unborn") return unavailable("unborn");
    if (r.unmerged !== null) return r.unmerged;
    if (r.tracked > 0) return unavailable("dirty-tree");
    if (!("value" in target)) return target;
    // Git checks out no commit before both marks exist.
    return bound(ctx, r, head, false, { commit: target.value, mark: p.mark });
  },
  started: () => "bisect-start",
  run: (r, p, b) => runBisect(r, b.bisect, "bisect-start", [{ kind: "start" }, { kind: "mark", mark: p.mark, commit: p.commit }], (s) => markWritten(s, p.mark, p.commit)),
});

registerWorkbenchAction<"bisect-mark", BisectBound>("bisect-mark", {
  async observe(ctx, p, { head }) {
    // Tasks.md T095: a bar mark names the HEAD that the bar showed. A HEAD that moved outside Arbareto gives no mark.
    if (p.expectHead !== undefined && (head.state === "unborn" || head.oid !== p.expectHead)) return { refused: "STALE_REVIEW", result: { reason: "bisect-changed" } };
    const [reads, target] = await Promise.all([reviewReads(ctx), detachCommit(ctx, p.commit)]);
    if (!("value" in reads)) return reads;
    const r = reads.value;
    const s = r.bisect;
    if (s.state === "none") return unavailable("no-bisect");
    if (NOT_MARKABLE.includes(s.state)) return unavailable("not-markable");
    if (!("value" in target)) return target;
    if (marked(s, target.value)) return unavailable("already-marked");
    if (p.mark === "skip" && (s.bad === null || s.good.length === 0)) return unavailable("needs-both-marks");
    if (r.unmerged !== null) return r.unmerged;
    if (r.tracked > 0) return unavailable("dirty-tree");
    const both = (p.mark === "bad" || s.bad !== null) && (p.mark === "good" || s.good.length > 0);
    return bound(ctx, r, head, both, { commit: target.value, mark: p.mark });
  },
  started: () => "bisect-mark",
  run: (r, p, b) => runBisect(r, b.bisect, "bisect-mark", [{ kind: "mark", mark: p.mark, commit: p.commit }], (s) => markWritten(s, p.mark, p.commit)),
});

registerWorkbenchAction<"bisect-next", BisectBound>("bisect-next", {
  async observe(ctx, _p, { head }) {
    const reads = await reviewReads(ctx);
    if (!("value" in reads)) return reads;
    const r = reads.value;
    if (r.bisect.state !== "testing") return unavailable("not-testing");
    if (r.unmerged !== null) return r.unmerged;
    if (r.tracked > 0) return unavailable("dirty-tree");
    return bound(ctx, r, head, true, {});
  },
  started: () => "bisect-next",
  // Research.md G6: Git writes no documented fact that names the next commit. A HEAD change is an effect that Arbareto cannot confirm.
  run: (r, _p, b) => runBisect(r, b.bisect, "bisect-next", [{ kind: "next" }], null),
});

registerWorkbenchAction<"bisect-stop", BisectBound>("bisect-stop", {
  async observe(ctx, p, { head }) {
    const reads = await reviewReads(ctx);
    if (!("value" in reads)) return reads;
    const r = reads.value;
    if (r.bisect.state === "none") return unavailable("no-bisect");
    if (p.expect !== undefined && (r.bisect.head !== p.expect.head || r.bisect.bad !== p.expect.bad)) return { refused: "STALE_REVIEW", result: { reason: "bisect-changed" } };
    if (r.unmerged !== null) return r.unmerged;
    if (!p.stay && r.tracked > 0) return unavailable("dirty-tree");
    return bound(ctx, r, head, !p.stay, { stay: p.stay });
  },
  started: () => "bisect-stop",
  // Spec FR-031: the fact is `none` and no bisect ref stays. "Stay at the current commit" also keeps HEAD.
  run: (r, p, b) => runBisect(r, b.bisect, "bisect-stop", [{ kind: "reset", stay: p.stay }], (s, refs, head) => s.state === "none" && ![...refs.keys()].some((k) => k.startsWith(BISECT)) && (!p.stay || Bun.deepEquals(head, r.common.head, true))),
});

// Research.md R5: the ref that `bisect_write` writes for the mark.
function markWritten(s: BisectState, mark: "bad" | "good" | "skip", commit: string): boolean {
  return mark === "bad" ? s.bad === commit : mark === "good" ? s.good.includes(commit) : s.skip.includes(commit);
}

type Intended = ((s: BisectState, refs: ReadonlyMap<string, string>, head: Head) => boolean) | null;

// Contract Δ3 "Run steps". Plan.md D4: step 2 of `bisect-start` runs only when a fresh read shows the new session without marks.
// `before`: the bisect state of the run observation, right before the first step.
async function runBisect(r: WorkbenchRun, before: BisectState, action: "bisect-start" | "bisect-mark" | "bisect-next" | "bisect-stop", steps: BisectStep[], intended: Intended): Promise<void> {
  const of = r.ctx.workspace.objectFormat;
  const ctx = r.ctx as BisectContext;
  const q = r.q as BisectContext;
  const ends: StepEnd[] = [];
  for (const [i, step] of steps.entries()) {
    if (i > 0) {
      const fresh = await readBisect(ctx);
      if (!("value" in fresh) || fresh.value.state !== "waiting-both") break;
    }
    const end = await r.step(bisectStepArgs(step, of), "bisect");
    ends.push(end);
    if (end.canceled || end.refused !== null || end.exit === null) break;
  }
  const settledEnd = await r.reconcile(ends);
  if (settledEnd === null) return r.unknown({ code: "GIT_FAILED" }, { action });
  const [observed, fresh] = await Promise.all([observe(q, killed(ends)), readBisect(q)]);
  const freshFact = "limit" in fresh ? limitFailure(fresh) : fresh;
  if (!("value" in observed) || !("value" in freshFact)) return r.unknown(firstEnd([observed, freshFact].map((f) => ("value" in f ? null : f)), isDeadlineStop)!, { action });
  const o = observed.value;
  // Spec FR-002: a step that did not exit 0 adds its output tail. The exit decides nothing else.
  const failed = ends.find((e) => e.exit === null || e.exit.exitCode !== 0) ?? null;
  const result = { action, head: o.head, refs: changedRefs(r.before.refs, o.refs), bisect: freshFact.value, ...(failed === null ? {} : { outputTail: failed.outputTail }) };
  const headChanged = !Bun.deepEquals(o.head, r.common.head, true);
  // 001 data-model.md, operation states: a new session without a mark is an effect, and it moves no ref and no HEAD. The state `unknown` proves no change.
  const known = freshFact.value.state !== "unknown";
  const changed = o.lock || result.refs.length > 0 || headChanged || o.index.fingerprint !== r.before.index.fingerprint || o.state !== r.before.state || (known && !Bun.deepEquals(freshFact.value, before, true));
  const done = intended === null ? headChanged : intended(freshFact.value, o.refs.oids, o.head);
  if (!done && !changed && !known && before.state !== "unknown") return r.unknown({ code: "GIT_FAILED" }, result);
  conclude(r, { done, intended: intended !== null, changed, canceled: settledEnd.canceled, failed }, result);
}
