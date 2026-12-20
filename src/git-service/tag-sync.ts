// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 plan.md D3 and D4, data-model §1 and §2: the tag facts and the review of `push-tag` and `delete-remote-tag`. No read contacts a remote.
// This module registers nothing at load time, so `sync-review.ts` can import it.

import type { SyncUnavailableReason } from "../contracts/errors";
import { DIAGNOSTIC_RETAINED_BYTES_PER_STREAM } from "../contracts/limits";
import { batchCommandArgs, isObjectId } from "./commands";
import { createCollector } from "./git-runner";
import { isStop, stepOf, type Fact, type ObserveContext } from "./hunk-publish";
import { latin1 } from "./read-steps";
import { refTarget, subjectsOf, type Refused } from "./ref-facts";
import type { Head, OperationState } from "./snapshot";
import { fetchUrlArgs, pushRecordArgs, pushUrlArgs } from "./sync-commands";
import { parsePushRecord, parsePushUrls, trackingOf } from "./sync-parsers";
import { mirrored, pushesThroughHelper, readOut, readWave, type Bound, type Observation, type ReviewPayload, type SyncContext } from "./sync-review";
import type { TrustListing } from "./trust";

const HEADS = "refs/heads/";
const unavailable = (reason: SyncUnavailableReason): Observation => ({ refused: "SYNC_UNAVAILABLE", reason });

// Data-model §1. `type` is the type of the tag ref's object. `commit` is the end of the tag chain when that end is a commit.
export interface TagFacts {
  ref: string;
  oid: string;
  type: "tag" | "commit" | "tree" | "blob";
  commit: string | null;
  subject: string | null;
}

export type TagPayload = Extract<ReviewPayload, { action: "push-tag" | "delete-remote-tag" }>;

const INFO = /^([0-9a-f]+) (tag|commit|tree|blob) (?:0|[1-9][0-9]*)$/;

// Research.md R2: the exact listing lookup of the ref, then one `cat-file --batch-command -Z` read with `info <oid>` and `info <oid>^{}`.
// gitrevisions(7) `<rev>^{}` peels the tag chain to its first object that is no tag. Git prints `<input> missing` for an absent object.
export async function tagTarget(ctx: ObserveContext, ref: string): Promise<Fact<TagFacts> | Refused> {
  const tip = await refTarget(ctx, ref);
  if (!("value" in tip)) return tip;
  const oid = tip.value;
  const out = createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM });
  const step = await stepOf(ctx, batchCommandArgs(), out, new TextEncoder().encode(`info ${oid}\0info ${oid}^{}\0`));
  if (!("exit" in step)) return step;
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const text = out.limited ? "" : latin1(out.take());
  const answers = text.endsWith("\0") ? text.slice(0, -1).split("\0") : [];
  if (answers.length === 2 && (answers[0] === `${oid} missing` || answers[1] === `${oid}^{} missing`)) return { code: "OBJECT_MISSING" };
  const own = INFO.exec(answers[0] ?? "");
  const end = INFO.exec(answers[1] ?? "");
  const of = ctx.workspace.objectFormat;
  if (answers.length !== 2 || own === null || end === null || own[1] !== oid || !isObjectId(end[1]!, of) || end[2] === "tag") return { code: "MALFORMED_GIT_OUTPUT" };
  // A ref to an object that is no tag peels to itself.
  if (own[2] !== "tag" && (end[1] !== oid || end[2] !== own[2])) return { code: "MALFORMED_GIT_OUTPUT" };
  const commit = end[2] === "commit" ? end[1]! : null;
  const subjects = commit === null ? { value: [null] } : await subjectsOf(ctx, [commit]);
  if (!("value" in subjects)) return subjects;
  return { value: { ref, oid, type: own[2] as TagFacts["type"], commit, subject: subjects.value[0] ?? null } };
}

// Research.md R8: the remote of the current branch's upstream when `git remote` lists it, else the one configured remote, else none.
async function preselected(ctx: ObserveContext, head: Head, remotes: readonly string[]): Promise<Fact<string | null>> {
  const single = remotes.length === 1 ? remotes[0]! : null;
  if (head.state === "detached" || !head.target.startsWith(HEADS)) return { value: single };
  const branch = head.target.slice(HEADS.length);
  const out = await readOut(ctx, pushRecordArgs(branch), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
  if ("limited" in out) return { code: "OUTPUT_LIMIT" };
  if (!("value" in out)) return out;
  const record = parsePushRecord(out.value, branch, ctx.workspace.objectFormat);
  if (record === null) return { code: "MALFORMED_GIT_OUTPUT" };
  // An unborn branch has no record.
  const upstream = record === "absent" ? "" : record.upstreamRemote;
  return { value: upstream !== "" && remotes.includes(upstream) ? upstream : single };
}

// Plan.md D3 and D4. Spec FR-017: an operation in progress refuses neither action, so no state check applies.
export async function observeTagSync(ctx: SyncContext, payload: TagPayload, f: { head: Head; state: OperationState; remotes: readonly string[]; entries: TrustListing["entries"] }, bound: (b: Bound) => Observation): Promise<Observation> {
  const { entries } = f;
  if (f.remotes.length === 0) return unavailable("no-remotes");
  const remote = payload.remote;
  const known = remote === undefined || f.remotes.includes(remote);
  // Each wave builds its arguments before its first read starts, so a refused argument leaves no process running.
  const urlArgs = remote === undefined || !known ? null : [pushUrlArgs(remote), fetchUrlArgs(remote)] as const;
  const reads = await readWave([
    tagTarget(ctx, payload.ref),
    remote === undefined ? preselected(ctx, f.head, f.remotes) : null,
    urlArgs === null ? null : readOut(ctx, urlArgs[0], DIAGNOSTIC_RETAINED_BYTES_PER_STREAM),
    urlArgs === null || payload.action !== "delete-remote-tag" ? null : readOut(ctx, urlArgs[1], DIAGNOSTIC_RETAINED_BYTES_PER_STREAM),
  ]);
  if (isStop(reads)) return reads;
  const [tag, choice, pushOut, fetchOut] = reads;
  if (!("value" in tag)) return "refused" in tag ? { refused: tag.refused } : tag;

  // Data-model §2: the review without a remote gives the choice and no token.
  if (choice !== null) return "value" in choice ? { choice: { tag: tag.value, remotes: [...f.remotes], preselected: choice.value } } : choice;
  if (remote === undefined || !known) return unavailable("no-remote-choice");
  if (mirrored(entries, remote)) return unavailable("mirror");
  // transport.c `transport_update_tracking_ref`: a fetch refspec that maps the remote tag names a local ref, and Git removes it with the remote tag (spec FR-023).
  if (payload.action === "delete-remote-tag" && trackingOf(entries, remote, payload.ref) !== null) return unavailable("tag-fetch-refspec");

  // 011 O-11: exactly one push URL. A known remote has its URL reads.
  const pushRead = pushOut!;
  if ("limited" in pushRead) return { code: "OUTPUT_LIMIT" };
  if (!("value" in pushRead)) return pushRead;
  const urls = parsePushUrls(pushRead.value);
  if (urls === null) return { code: "MALFORMED_GIT_OUTPUT" };
  if ("reason" in urls) return unavailable(urls.reason);
  if (pushesThroughHelper(entries, remote, urls.url)) return unavailable("remote-helper");
  const destination = { remote, ref: payload.ref, trackingRef: null, url: urls.url, setUpstream: false, upstreamRebase: false, source: "panel" as const };
  if (payload.action === "push-tag") return bound({ remotes: [remote], destination, lease: null, tag: tag.value });

  // Feature 011 plan.md D8: the `ls-remote` check after a refused delete runs only when the fetch URL names the push URL byte for byte.
  const fetchRead = fetchOut!;
  if ("limited" in fetchRead) return { code: "OUTPUT_LIMIT" };
  if (!("value" in fetchRead)) return fetchRead;
  const sameUrl = Buffer.from(fetchRead.value).equals(Buffer.from(pushRead.value));
  return bound({ remotes: [remote], destination, lease: null, tag: tag.value, sameUrl });
}
