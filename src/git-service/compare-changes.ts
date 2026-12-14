// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 016 contract Δ3 `readCompareChanges`: the changes between two commits, or between a commit and the working tree.

import { isWindows } from "../contracts/native-path";
import { windowsPathspecRefusal } from "../contracts/pathspec-name";
import { STATUS_LISTING_BYTES, WINDOWS_COMMAND_LINE_UNITS } from "../contracts/limits";
import { batchCommandArgs, commitChangesArgs, compareRefArgs, isObjectId, workingChangesArgs, workingNumstatArgs, workingPatchArgs } from "./commands";
import { argsOf, fail, numstatRecords, parseRawListing, rawListingOffsets, sectionNames, splitPatch, Stop, type CommitChanges, type InspectionOutcome, type InspectionTarget } from "./commit-changes";
import { createCollector, stepUnits } from "./git-runner";
import { objectStream } from "./history-view";
import { latin1, strictUtf8 } from "./read-steps";
import { OBJECT_MISSING_REMEDY } from "./status";

export type CompareSide = { kind: "commit"; oid: string } | { kind: "branch"; ref: string };

const LF = 0x0a;
const ZERO = /^0+$/;
// Contract Δ3 step 2: the modes of a candidate.
const CANDIDATE_MODES = new Set(["100644", "100755", "120000"]);
const OBJECT_MISSING = { result: "failed", code: "OBJECT_MISSING", value: { remedy: { text: OBJECT_MISSING_REMEDY } } } as const;

// `left` and `right` name commits or branches. The session resolves `head` to its commit and checks the unmerged entries before the read.
export async function readCompareChanges(changes: CommitChanges, t: InspectionTarget, viewId: string, left: CompareSide, right: CompareSide | "working-tree"): Promise<InspectionOutcome> {
  const { step, gate, missing, retain } = changes.parts;
  const w = t.workspace;
  changes.dropView(viewId);
  try {
    const trustListing = await gate(t);

    // Contract Δ3 "Branch": the record whose refname equals `ref`. The pattern also matches the refs below `ref/`.
    const resolve = async (side: CompareSide, name: "left" | "right"): Promise<string> => {
      if (side.kind === "commit") return side.oid;
      const out = createCollector({ maxBytes: STATUS_LISTING_BYTES });
      const exit = await step(t, compareRefArgs(side.ref), out);
      if (out.limited) throw fail("OUTPUT_LIMIT");
      if (exit.exitCode !== 0) throw fail("GIT_FAILED");
      const raw = out.take();
      if (raw.length > 0 && raw[raw.length - 1] !== LF) throw fail("MALFORMED_GIT_OUTPUT");
      let found: string | null = null;
      for (const line of latin1(raw.subarray(0, -1)).split("\n")) {
        if (line === "") continue;
        const fields = line.split("\0");
        if (fields.length !== 3 || !isObjectId(fields[0]!, w.objectFormat)) throw fail("MALFORMED_GIT_OUTPUT");
        if (fields[2] !== Buffer.from(side.ref).toString("latin1")) continue;
        if (fields[1] !== "commit") throw fail("UNKNOWN_TARGET", { side: name, cause: "not-commit" });
        found = fields[0]!;
      }
      if (found === null) throw fail("UNKNOWN_TARGET", { side: name, cause: "branch-missing" });
      return found;
    };
    const leftOid = await resolve(left, "left");
    const rightOid = right === "working-tree" ? null : await resolve(right, "right");

    // Contract Δ3 "Subject": the 005 history object read, one `contents` command per commit.
    const oids = rightOid === null || rightOid === leftOid ? [leftOid] : [leftOid, rightOid];
    const stream = objectStream(oids, w.objectFormat);
    const objectExit = await step(t, batchCommandArgs(), stream, new TextEncoder().encode(oids.map((oid) => `contents ${oid}\0`).join("")));
    const answers = stream.result();
    if (answers === "MALFORMED_GIT_OUTPUT") throw fail(objectExit.exitCode !== 0 && !stream.limited ? "GIT_FAILED" : "MALFORMED_GIT_OUTPUT");
    if (objectExit.exitCode !== 0) throw fail("GIT_FAILED");
    const subjects: string[] = [];
    for (const [i, answer] of answers.entries()) {
      // Spec FR-011 of 005: a missing commit of a promisor repository gets the remedy. Elsewhere Git cannot get it, so the side names no commit.
      // `objectStream` answers in the order of `oids`, so index 0 is the left side.
      if (answer === "missing") return (await missing(t, trustListing)) ? OBJECT_MISSING : { result: "failed", code: "UNKNOWN_TARGET", value: { side: i === 0 ? "left" : "right", cause: "commit-missing" } };
      // The contract subject is a string. A commit object above HISTORY_COMMIT_OBJECT_BYTES has no kept text.
      if (answer === "large") return { result: "failed", code: "OUTPUT_LIMIT" };
      subjects.push(answer.subject);
    }
    const leftSide = { oid: leftOid, subject: subjects[0]! };
    const rightSide = rightOid === null ? { workingTree: true as const } : { oid: rightOid, subject: subjects[oids.indexOf(rightOid)]! };

    const changesId = crypto.randomUUID();
    const listing = { changesId, repositoryId: w.repositoryId, viewId, parent: 0, parents: 1, objectFormat: w.objectFormat, shown: new Map(), noReplace: false };
    const valueOf = (state: "listed" | "same-commit") => (entries: unknown[], completeness: object) => ({ changesId, left: leftSide, right: rightSide, state, entries, completeness });
    if (rightOid === leftOid) return retain(t, { ...listing, compare: "commits", base: leftOid, oid: leftOid }, new Uint8Array(), false, valueOf("same-commit"));

    let out: ReturnType<typeof createCollector> | null = createCollector({ maxBytes: STATUS_LISTING_BYTES });
    const exit = await step(t, rightOid === null ? workingChangesArgs(leftOid, w.objectFormat) : commitChangesArgs(leftOid, rightOid, w.objectFormat), out);
    const limited = out.limited;
    // Contract §5: a reached bound stops the process, so its exit status proves nothing.
    if (!limited && exit.exitCode !== 0) return (await missing(t, trustListing)) ? OBJECT_MISSING : { result: "failed", code: "GIT_FAILED" };
    let raw = out.take();
    out = null;
    if (rightOid !== null) return retain(t, { ...listing, compare: "commits", base: leftOid, oid: rightOid }, raw, limited, valueOf("listed"));

    raw = await statOnlyDropped(changes, t, leftOid, raw, limited);
    return retain(t, { ...listing, compare: "working-tree", base: leftOid, oid: leftOid }, raw, limited, valueOf("listed"));
  } catch (error) {
    if (error instanceof Stop) return error.outcome;
    throw error;
  }
}

// Contract Δ3 steps 2 and 3: the step 1 records without the candidates whose content equals the left commit. `limited`: a bound cut `raw`, so its unfinished last record goes.
async function statOnlyDropped(changes: CommitChanges, t: InspectionTarget, left: string, raw: Uint8Array, limited: boolean): Promise<Uint8Array> {
  const w = t.workspace;
  const offsets = rawListingOffsets(raw, w.objectFormat, limited, true);
  if (offsets === null) throw fail("MALFORMED_GIT_OUTPUT");
  const records: { start: number; end: number; path: string | null }[] = [];
  for (let i = 0; i + 1 < offsets.length; i++) {
    const e = parseRawListing(raw.subarray(offsets[i]!, offsets[i + 1]!), w.objectFormat, false, true)![0]!;
    const candidate = e.status === "M" && e.modes[0] === e.modes[1] && CANDIDATE_MODES.has(e.modes[0]) && ZERO.test(e.oids[1]);
    let path: string | null = null;
    if (candidate) {
      try {
        path = strictUtf8.decode(e.path);
      } catch {
        path = null;
      }
      // Contract Δ3: a path that cannot be an argument stays listed (Windows host without a WSL route, `readCommitFile` "Windows path names").
      if (path !== null && isWindows && w.wsl === undefined && windowsPathspecRefusal(path)) path = null;
    }
    records.push({ start: offsets[i]!, end: offsets[i + 1]!, path });
  }
  const candidates = records.flatMap((r) => (r.path === null ? [] : [r.path]));
  if (candidates.length === 0) return raw.subarray(0, offsets[offsets.length - 1]!);

  // Step 2: no record drops the path, `-` `-` sends it to step 3, and any other record keeps it.
  const binary = new Set<string>();
  const drop = new Set(candidates);
  const unknown = await checked(changes, t, candidates, (paths) => workingNumstatArgs(left, w.objectFormat, paths, false), (out, batch) => {
    const found = numstatRecords(out);
    if (found === null) throw fail("MALFORMED_GIT_OUTPUT");
    for (const r of found) {
      const name = Buffer.compare(r.names[0], r.names[1]) === 0 ? decodeName(r.names[0]) : null;
      if (name === null || !batch.has(name)) throw fail("MALFORMED_GIT_OUTPUT");
      if (r.binary) binary.add(name);
      else drop.delete(name);
    }
  });
  // Step 3: a section keeps the path, and no section drops it.
  if (binary.size > 0) {
    unknown.push(...(await checked(changes, t, [...binary], (paths) => workingPatchArgs(left, w.objectFormat, paths), (out, batch) => {
      const sections = splitPatch(out);
      if (sections === null) throw fail("MALFORMED_GIT_OUTPUT");
      for (const section of sections) {
        const names = sectionNames(section);
        const name = names !== null && Buffer.compare(names[0], names[1]) === 0 ? decodeName(names[0]) : null;
        if (name === null || !batch.has(name)) throw fail("MALFORMED_GIT_OUTPUT");
        drop.delete(name);
      }
    })));
  }
  for (const path of unknown) drop.delete(path);
  if (drop.size === 0) return raw.subarray(0, offsets[offsets.length - 1]!);
  const kept = records.filter((r) => r.path === null || !drop.has(r.path));
  const result = new Uint8Array(kept.reduce((n, r) => n + r.end - r.start, 0));
  let at = 0;
  for (const r of kept) {
    result.set(raw.subarray(r.start, r.end), at);
    at += r.end - r.start;
  }
  return result;
}

function decodeName(bytes: Uint8Array): string | null {
  try {
    return strictUtf8.decode(bytes);
  } catch {
    return null;
  }
}

// One step over `paths` in batches under the contract §6 command-line bound (the `comparison.ts` batch pattern).
// Plan decision 2026-12-11: Git exits non-zero when it cannot read one file of a batch (a FIFO, an unreadable or locked file).
// The batch splits in halves down to single paths. The result holds each single path that still fails; it stays listed without a check.
async function checked(changes: CommitChanges, t: InspectionTarget, paths: readonly string[], argsFor: (paths: string[]) => string[], take: (out: Uint8Array, batch: Set<string>) => void): Promise<string[]> {
  const { step } = changes.parts;
  const unknown: string[] = [];
  const queue: string[][] = [];
  for (const path of paths) {
    const last = queue.at(-1);
    if (last !== undefined && stepUnits(t, "read", argsOf(t, argsFor([...last, path]))) <= WINDOWS_COMMAND_LINE_UNITS) last.push(path);
    else queue.push([path]);
  }
  // A split of n paths runs at most 2n - 1 steps.
  let runs = 2 * paths.length;
  for (let batch = queue.shift(); batch !== undefined; batch = queue.shift()) {
    if (--runs < 0) throw fail("GIT_FAILED");
    const out = createCollector({ maxBytes: STATUS_LISTING_BYTES });
    const exit = await step(t, argsFor(batch), out);
    // Contract Δ3 "Cancel": a cut output is OUTPUT_LIMIT, and the read drops no row from it.
    if (out.limited) throw fail("OUTPUT_LIMIT");
    if (exit.exitCode !== 0) {
      if (batch.length > 1) queue.unshift(batch.slice(0, Math.ceil(batch.length / 2)), batch.slice(Math.ceil(batch.length / 2)));
      else unknown.push(batch[0]!);
      continue;
    }
    take(out.take(), new Set(batch));
  }
  return unknown;
}
