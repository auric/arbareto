// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 005 contract Δ3 `readCommitChanges` and `readCommitFile`, Δ5 bounds, Δ8 retained listings, data-model §1 and §2, plan.md D2 and D3.

import type { DiffView } from "../contracts/diff-view";
import type { ErrorCode } from "../contracts/errors";
import { isWindows } from "../contracts/native-path";
import { windowsPathspecRefusal } from "../contracts/pathspec-name";
import { CANONICAL_DIFF_BYTES, COMMIT_CHANGES_RESULT_BYTES, DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, STATUS_LISTING_BYTES, STATUS_LISTING_RECORDS } from "../contracts/limits";
import { commitChangesArgs, commitNumstatArgs, commitPatchArgs, emptyTreeArgs, isObjectId, OID_HEX as OID, workingNumstatArgs, workingPatchArgs, type ObjectFormat } from "./commands";
import { countsLines, parsePatch, unquote } from "./diff-parser";
import { parseWordDiff, type WordHunk } from "./word-diff-parser";
import { createCollector, exitKind, settleSteps, type Collector, type GitExit, type GitRunner } from "./git-runner";
import { contextOf, encodedBytes, latin1, runRead, strictUtf8 } from "./read-steps";
import type { Workspace } from "./registration";
import type { ReadInstallation } from "./snapshot";
import { hasPromisor, OBJECT_MISSING_REMEDY } from "./status";
import type { ChangeRequest } from "./submodule-change";
import type { Trust, TrustListing } from "./trust";

export type InspectionOutcome = { result: "succeeded" | "limited" | "failed"; code?: ErrorCode; value?: unknown } | { result: "canceled" } | { result: "deadline" };
// `noReplace`: feature 015 plan.md D3. A stash listing reads the real objects, as `stash apply` does.
export type InspectionTarget = { operationId: string; signal: AbortSignal; workspace: Workspace; installation: ReadInstallation; noReplace?: boolean };

// The runner takes `--no-lazy-fetch` as the first argument.
export const argsOf = (t: InspectionTarget, args: string[]): string[] => (t.noReplace === true ? [args[0]!, "--no-replace-objects", ...args.slice(1)] : args);

export type FileKind = "file" | "link" | "submodule";
type RawStatus = "A" | "D" | "M" | "R" | "T";

// One diff-format(5) raw record. `start` and `end` give its bytes in the listing.
export interface RawEntry {
  status: RawStatus;
  score?: number;
  modes: [string, string];
  oids: [string, string];
  // For R, the new path. `oldPath` exists only for R.
  path: Uint8Array;
  oldPath?: Uint8Array;
  kind: FileKind;
  start: number;
  end: number;
}

const NUL = 0x00;
const LF = 0x0a;
const QUOTE = 0x22;
const SLASH = 0x2f;
const ABSENT_MODE = "000000";
const GITLINK = "160000";
const SYMLINK = "120000";
const STATUS_NAMES: Record<RawStatus, string> = { A: "added", D: "deleted", M: "modified", R: "renamed", T: "type-changed" };
const HEADERS: Record<ObjectFormat, RegExp> = Object.fromEntries((["sha1", "sha256"] as const).map((f) => [f, new RegExp(`^:([0-7]{6}) ([0-7]{6}) (${OID[f]}) (${OID[f]}) ([ADMT]|R(?:0[0-9]{2}|100))$`)])) as Record<ObjectFormat, RegExp>;
const ZERO = /^0+$/;
const DIFF_GIT = Buffer.from("diff --git ");

const kindOfMode = (mode: string): FileKind => (mode === GITLINK ? "submodule" : mode === SYMLINK ? "link" : "file");
// Data-model §1: a gitlink on either side makes a submodule entry, else a link on either side a link entry.
const kindOf = (modes: readonly string[]): FileKind => {
  const kinds = modes.map(kindOfMode);
  return kinds.includes("submodule") ? "submodule" : kinds.includes("link") ? "link" : "file";
};
export const b64 = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");

// The outcome that ends an inspection read early.
export class Stop {
  constructor(readonly outcome: InspectionOutcome) {}
}
export const fail = (code: ErrorCode, value?: object) => new Stop({ result: "failed", code, ...(value === undefined ? {} : { value }) });
// 001 contract §6 "Process replies": a Job close ends a step with `exitCode` null. The cause is a sibling end, so `both` takes a deadline first and a Job close last.
export const CLOSED = fail("GIT_FAILED");

// The empty tree OID of the object format: `hash-object -t tree --stdin` with empty stdin writes no object.
export async function emptyTreeOf(run: (args: string[], out: Collector, input: Uint8Array) => Promise<GitExit>, objectFormat: ObjectFormat): Promise<string> {
  const out = createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM });
  const exit = await run(emptyTreeArgs(), out, new Uint8Array());
  const raw = out.take();
  const oid = latin1(raw.subarray(0, -1));
  if (exit.exitCode !== 0 || raw[raw.length - 1] !== LF || !isObjectId(oid, objectFormat)) throw fail("GIT_FAILED");
  return oid;
}

// Both steps end before the first rejection propagates, so no sibling Git process outlives the read.
export const both = <A, B>(a: Promise<A>, b: Promise<B>): Promise<[A, B]> => settleSteps([a, b], (end) => end instanceof Stop && end.outcome.result === "deadline", (end) => end === CLOSED);

// Contract Δ3 `readCommitChanges` "Parse": diff-format(5) raw `-z` records. Any other status or form refuses the whole listing (null).
// `truncated`: the output stopped at a bound, so an unfinished last record is dropped. A finished record that breaks the grammar still refuses.
// `working`: feature 016 contract Δ3 step 1. The new side of an `A` record can hold the zero ID ("look at work tree", diff-format(5)).
export function parseRawListing(raw: Uint8Array, objectFormat: ObjectFormat, truncated: boolean, working = false): RawEntry[] | null {
  const header = HEADERS[objectFormat];
  const entries: RawEntry[] = [];
  let at = 0;
  while (at < raw.length) {
    const start = at;
    const end = raw.indexOf(NUL, at);
    if (end < 0) return truncated ? entries : null;
    const m = header.exec(latin1(raw.subarray(at, end)));
    if (m === null) return null;
    const [modeA, modeB, oidA, oidB, code] = [m[1]!, m[2]!, m[3]!, m[4]!, m[5]!];
    const status = code[0] as RawStatus;
    const paths: Uint8Array[] = [];
    at = end + 1;
    for (let i = 0; i < (status === "R" ? 2 : 1); i++) {
      const stop = raw.indexOf(NUL, at);
      if (stop < 0) return truncated ? entries : null;
      if (stop === at) return null;
      paths.push(raw.subarray(at, stop));
      at = stop + 1;
    }
    // Data-model §1: the absent side of an added or deleted entry holds mode 000000 and the zero OID. Every other status has both sides.
    const absentA = modeA === ABSENT_MODE && ZERO.test(oidA);
    const absentB = modeB === ABSENT_MODE && ZERO.test(oidB);
    const sides = status === "A" ? absentA && modeB !== ABSENT_MODE && (working || !ZERO.test(oidB)) : status === "D" ? absentB && modeA !== ABSENT_MODE && !ZERO.test(oidA) : modeA !== ABSENT_MODE && modeB !== ABSENT_MODE;
    if (!sides) return null;
    entries.push({
      status,
      ...(status === "R" ? { score: Number(code.slice(1)), oldPath: paths[0]! } : {}),
      modes: [modeA, modeB],
      oids: [oidA, oidB],
      path: paths.at(-1)!,
      kind: kindOf([modeA, modeB]),
      start,
      end: at,
    });
  }
  return entries;
}

const OID_BYTES: Record<ObjectFormat, number> = { sha1: 40, sha256: 64 };
const COLON = 0x3a;
const SPACE = 0x20;
const DIGIT_0 = 0x30;
const DIGIT_1 = 0x31;
const [ADDED, DELETED, RENAMED] = [0x41, 0x44, 0x52];
const ONE_LETTER_CODES = new Set([ADDED, DELETED, 0x4d, 0x54]);
const isDigit = (b: number | undefined) => b !== undefined && b >= DIGIT_0 && b <= 0x39;
const isOctal = (b: number) => b >= DIGIT_0 && b <= 0x37;
const isHex = (b: number) => isDigit(b) || (b >= 0x61 && b <= 0x66);
const allZero = (raw: Uint8Array, from: number, to: number) => {
  for (let i = from; i < to; i++) if (raw[i] !== DIGIT_0) return false;
  return true;
};

// The end of the record at `at`, with the checks of `parseRawListing` in the same order. "unfinished": a NUL is missing. Null: the record breaks the grammar.
// The header is `:<mode> <mode> <oid> <oid> <code>`. Every field has a fixed length, so the code starts at byte 17 + 2 × (OID length).
function recordEnd(raw: Uint8Array, at: number, oidBytes: number, working: boolean): number | "unfinished" | null {
  const nul = raw.indexOf(NUL, at);
  if (nul < 0) return "unfinished";
  const code = at + 17 + 2 * oidBytes;
  const renamed = raw[code] === RENAMED;
  if (nul - at !== (renamed ? 21 : 18) + 2 * oidBytes || raw[at] !== COLON) return null;
  for (let i = 1; i < code - at; i++) {
    const b = raw[at + i]!;
    const space = i === 7 || i === 14 || i === 15 + oidBytes || i === 16 + 2 * oidBytes;
    if (!(space ? b === SPACE : i < 14 ? isOctal(b) : isHex(b))) return null;
  }
  const d1 = raw[code + 1];
  const d2 = raw[code + 2];
  const d3 = raw[code + 3];
  if (renamed ? !((d1 === DIGIT_0 && isDigit(d2) && isDigit(d3)) || (d1 === DIGIT_1 && d2 === DIGIT_0 && d3 === DIGIT_0)) : !ONE_LETTER_CODES.has(raw[code]!)) return null;
  let end = nul + 1;
  for (let i = 0; i < (renamed ? 2 : 1); i++) {
    const stop = raw.indexOf(NUL, end);
    if (stop < 0) return "unfinished";
    if (stop === end) return null;
    end = stop + 1;
  }
  // Data-model §1 sides, as `parseRawListing` checks them.
  const oldMode = !allZero(raw, at + 1, at + 7);
  const newMode = !allZero(raw, at + 8, at + 14);
  const oldOid = !allZero(raw, at + 15, at + 15 + oidBytes);
  const newOid = !allZero(raw, at + 16 + oidBytes, code - 1);
  const sides = raw[code] === ADDED ? !oldMode && !oldOid && newMode && (working || newOid) : raw[code] === DELETED ? !newMode && !newOid && oldMode && oldOid : oldMode && newMode;
  return sides ? end : null;
}

// Contract Δ3 `readCommitChanges` "Parse" with no entry objects: the start of each record, then the end of the last record.
// It accepts and refuses exactly as `parseRawListing`. `truncated` and `working` have the same meaning.
export function rawListingOffsets(raw: Uint8Array, objectFormat: ObjectFormat, truncated: boolean, working = false): Uint32Array | null {
  const oidBytes = OID_BYTES[objectFormat];
  let offsets = new Uint32Array(1024);
  let count = 1;
  for (let at = 0; at < raw.length; ) {
    const end = recordEnd(raw, at, oidBytes, working);
    if (end === null || (end === "unfinished" && !truncated)) return null;
    if (end === "unfinished") break;
    if (count === offsets.length) {
      const grown = new Uint32Array(count * 2);
      grown.set(offsets);
      offsets = grown;
    }
    offsets[count++] = end;
    at = end;
  }
  return offsets.slice(0, count);
}

// The sections of a `diff-tree -p` output. Each section starts at a line that begins with `diff --git `. Hunk lines carry a prefix byte,
// so no body line begins that way. Null for output before the first section.
export function splitPatch(raw: Uint8Array): Uint8Array[] | null {
  if (raw.length === 0) return [];
  const starts: number[] = [];
  for (let at = 0; at < raw.length; ) {
    if (Buffer.compare(raw.subarray(at, at + DIFF_GIT.length), DIFF_GIT) === 0) starts.push(at);
    else if (at === 0) return null;
    const lf = raw.indexOf(LF, at);
    at = lf < 0 ? raw.length : lf + 1;
  }
  return starts.map((s, i) => raw.subarray(s, starts[i + 1] ?? raw.length));
}

// The old and new names of one section. A rename prints both in its `rename from` and `rename to` lines (diff.c `fill_metainfo`).
// Any other section names one path twice: `a/<p> b/<p>`, raw or C-quoted (diff.c `builtin_diff`).
export function sectionNames(section: Uint8Array): [Uint8Array, Uint8Array] | null {
  const lines: Uint8Array[] = [];
  for (let at = 0; at < section.length && lines.length < 8; ) {
    const lf = section.indexOf(LF, at);
    const end = lf < 0 ? section.length : lf;
    lines.push(section.subarray(at, end));
    at = end + 1;
  }
  const field = (prefix: string) => {
    const line = lines.find((l) => latin1(l.subarray(0, prefix.length)) === prefix);
    if (line === undefined) return undefined;
    const rest = line.subarray(prefix.length);
    if (rest[0] !== QUOTE) return rest;
    const q = unquote(rest, 0);
    return q !== null && q.end === rest.length ? q.value : null;
  };
  const from = field("rename from ");
  const to = field("rename to ");
  if (from !== undefined || to !== undefined) return from && to ? [from, to] : null;
  const rest = lines[0]!.subarray(DIFF_GIT.length);
  if (rest[0] === QUOTE) {
    const a = unquote(rest, 0);
    if (a === null || rest[a.end] !== 0x20) return null;
    const b = unquote(rest, a.end + 1);
    if (b === null || b.end !== rest.length) return null;
    return Buffer.compare(a.value.subarray(2), b.value.subarray(2)) === 0 && latin1(a.value.subarray(0, 2)) === "a/" && latin1(b.value.subarray(0, 2)) === "b/" ? [a.value.subarray(2), b.value.subarray(2)] : null;
  }
  // `a/<p> b/<p>` with raw names: the path length follows from the line length.
  if ((rest.length - 5) % 2 !== 0 || rest.length < 7) return null;
  const n = (rest.length - 5) / 2;
  const a = rest.subarray(2, 2 + n);
  const b = rest.subarray(5 + n);
  return latin1(rest.subarray(0, 2)) === "a/" && latin1(rest.subarray(2 + n, 5 + n)) === " b/" && Buffer.compare(a, b) === 0 ? [a, b] : null;
}

// One `--numstat -z` record: the counts, then `<path> NUL`, or `NUL <old> NUL <new> NUL` for a rename (git-diff(1) "Other diff formats").
export interface NumstatRecord {
  binary: boolean;
  // Feature 016 research.md P1: the record counts added or removed text lines.
  lines: boolean;
  names: [Uint8Array, Uint8Array];
}
const COUNTS = /^(?:(-)\t-|(?:0|[1-9][0-9]*)\t(?:0|[1-9][0-9]*))\t/;
export function numstatRecords(raw: Uint8Array): NumstatRecord[] | null {
  const records: NumstatRecord[] = [];
  for (let at = 0; at < raw.length; ) {
    const counts = COUNTS.exec(latin1(raw.subarray(at, at + 48)));
    if (counts === null) return null;
    at += counts[0].length;
    const take = () => {
      const stop = raw.indexOf(NUL, at);
      if (stop <= at) return null;
      const name = raw.subarray(at, stop);
      at = stop + 1;
      return name;
    };
    let names: [Uint8Array, Uint8Array] | null;
    if (raw[at] === NUL) {
      at++;
      const old = take();
      const neu = old === null ? null : take();
      names = old !== null && neu !== null ? [old, neu] : null;
    } else {
      const one = take();
      names = one === null ? null : [one, one];
    }
    if (names === null) return null;
    records.push({ binary: counts[1] === "-", lines: countsLines(counts[0]), names });
  }
  return records;
}

// Plan.md D3 step 5: a pathspec also matches every path below `<path>/` (gitglossary(7) "pathspec").
const below = (name: Uint8Array, prefixes: readonly Uint8Array[]) => prefixes.some((p) => name.length > p.length + 1 && name[p.length] === SLASH && Buffer.compare(name.subarray(0, p.length), p) === 0);

// The sections of the entry itself, after the drop of the sections below its paths. Null for a section with another path.
export function ownOf<T>(items: readonly T[], names: (item: T) => [Uint8Array, Uint8Array] | null, entry: RawEntry): T[] | null {
  const want: [Uint8Array, Uint8Array] = [entry.oldPath ?? entry.path, entry.path];
  const prefixes = entry.oldPath === undefined ? [entry.path] : [entry.path, entry.oldPath];
  const own: T[] = [];
  for (const item of items) {
    const n = names(item);
    if (n === null) return null;
    if (Buffer.compare(n[0], want[0]) === 0 && Buffer.compare(n[1], want[1]) === 0) own.push(item);
    else if (!(below(n[0], prefixes) && below(n[1], prefixes))) return null;
  }
  return own;
}

// Feature 016 contract Δ4: Git names only paths inside the pathspec, so another name is null. A record of the entry paths in another pairing is no own record.
function workingOwnOf<T>(items: readonly T[], names: (item: T) => [Uint8Array, Uint8Array] | null, entry: RawEntry): T[] | null {
  const paths = entry.oldPath === undefined ? [entry.path] : [entry.path, entry.oldPath];
  const inside = (name: Uint8Array) => paths.some((p) => Buffer.compare(name, p) === 0) || below(name, paths);
  const named = items.map(names);
  if (named.some((n) => n === null || !inside(n[0]) || !inside(n[1]))) return null;
  const want = [entry.oldPath ?? entry.path, entry.path];
  return items.filter((_, i) => Buffer.compare(named[i]![0], want[0]!) === 0 && Buffer.compare(named[i]![1], want[1]!) === 0);
}

// The `new file mode` or `deleted file mode` line that follows the `diff --git` line (diff.c `builtin_diff`).
function sectionForm(section: Uint8Array): "new" | "deleted" | "other" {
  const second = section.subarray(section.indexOf(LF) + 1);
  const text = latin1(second.subarray(0, 18));
  return text.startsWith("new file mode ") ? "new" : text.startsWith("deleted file mode ") ? "deleted" : "other";
}

// Contract Δ3 `readCommitFile` "Section filter": the kept sections equal the listing entry. A type change prints a deletion, then a creation (F3).
function formsMatch(sections: readonly Uint8Array[], entry: RawEntry): boolean {
  const forms = sections.map(sectionForm);
  if (entry.status === "T") return forms.length === 2 && forms[0] === "deleted" && forms[1] === "new";
  return forms.length === 1 && forms[0] === (entry.status === "A" ? "new" : entry.status === "D" ? "deleted" : "other");
}

export interface Listing {
  changesId: string;
  repositoryId: string;
  viewId: string;
  oid: string;
  // The parent index of the request.
  parent: number;
  // Feature 012 data-model §7 `parent`: the parent count of the commit.
  parents: number;
  // The parent or the empty tree. Null for the base `shallow`.
  base: string | null;
  objectFormat: ObjectFormat;
  // The raw records that the result shows, and the start offset of each record with the end of the last one.
  raw: Uint8Array;
  offsets: Uint32Array;
  // Feature 012 contract Δ3, Δ5, and Δ8: the patch section of the last `readCommitFile` of the listing, by its `fileId`. Null: that read sent no patch.
  shown: Map<number, Shown>;
  noReplace: boolean;
  // Feature 016 contract Δ3: a comparison listing. `base` is the left commit. For `commits`, `oid` is the right commit; for `working-tree`, `oid` is the left commit too.
  compare?: "commits" | "working-tree";
}

export interface Shown {
  patchId: string;
  section: Uint8Array | null;
  // Feature 016 data-model §3: the view of the read. The 012 line admits refuse any other view than the default.
  view: DiffView;
}

export interface CommitTarget {
  viewId: string;
  oid: string;
  // The row parents in Git order, from the view topology.
  parents: readonly string[];
  // The view shallow set holds the commit.
  shallow: boolean;
  noReplace?: boolean;
}

export interface CommitChangesOptions {
  runner: GitRunner;
  trust: Trust;
}

export function createCommitChanges({ runner, trust }: CommitChangesOptions) {
  // Contract Δ5 "Retained commit listings": one per view.
  const byView = new Map<string, Listing>();
  const byId = new Map<string, Listing>();
  const drop = (viewId: string) => {
    const kept = byView.get(viewId);
    if (kept === undefined) return;
    byView.delete(viewId);
    byId.delete(kept.changesId);
  };

  async function step(t: InspectionTarget, args: string[], out: Collector, input?: Uint8Array): Promise<GitExit> {
    const s = await runRead(runner, t, argsOf(t, args), out, input);
    if (t.signal.aborted) throw new Stop({ result: "canceled" });
    if ("refused" in s) throw fail(s.refused);
    if (s.exit.deadline !== undefined) throw new Stop({ result: "deadline" });
    if (s.exit.diagnosticLimit) throw fail("OUTPUT_LIMIT");
    if (exitKind(s.exit, "read", out) === "jobClosed") throw CLOSED;
    return s.exit;
  }

  // Plan.md D2: the 001 `reads` gate before the first Git process of the read, as `comparison.ts` `compare` does.
  async function gate(t: InspectionTarget): Promise<TrustListing> {
    const listed = await trust.listTrust({ operationId: t.operationId, signal: t.signal, workspace: t.workspace });
    if (!listed.ok) throw new Stop("stop" in listed ? { result: listed.stop } : { result: "failed", code: listed.code });
    const refused = trust.gate(t.workspace, listed.listing, t.installation, "reads");
    if (refused !== null) throw fail(refused);
    return listed.listing;
  }

  // Contract §7 "Missing objects": a non-zero exit in a promisor repository means OBJECT_MISSING. The read never fetches.
  async function missing(t: InspectionTarget, listing: TrustListing): Promise<boolean> {
    const promisor = await hasPromisor(listing.entries, t.workspace, (paths) => runner.identities(t.operationId, contextOf(t.workspace), paths, t.signal));
    if (t.signal.aborted) throw new Stop({ result: "canceled" });
    if (promisor === "canceled" || promisor === "deadline") throw new Stop({ result: promisor });
    return promisor === true;
  }

  // Data-model §1 entry of one raw record.
  const entryValue = (e: RawEntry, fileId: number) => ({
    fileId,
    status: STATUS_NAMES[e.status],
    ...(e.score === undefined ? {} : { score: e.score }),
    pathBytes: b64(e.path),
    ...(e.oldPath === undefined ? {} : { oldPathBytes: b64(e.oldPath) }),
    kind: e.kind,
  });

  // Contract Δ5 bounds and Δ8 retention of a listing from its raw records. `limited`: a bound cut `raw`. `value` gives the result for the shown entries.
  function retain(t: InspectionTarget, listing: Omit<Listing, "raw" | "offsets">, raw: Uint8Array, limited: boolean, value: (files: unknown[], completeness: object) => object): InspectionOutcome {
    const working = listing.compare === "working-tree";
    const offsets = rawListingOffsets(raw, listing.objectFormat, limited, working);
    if (offsets === null) return { result: "failed", code: "MALFORMED_GIT_OUTPUT" };
    const records = offsets.length - 1;
    let reason: "STATUS_LISTING_RECORDS" | "STATUS_LISTING_BYTES" | "COMMIT_CHANGES_RESULT_BYTES" | null = limited ? "STATUS_LISTING_BYTES" : records > STATUS_LISTING_RECORDS ? "STATUS_LISTING_RECORDS" : null;
    // The encoded size of the result without its entries. Only the reason and the digit count of `shown` change it.
    const fixed = new Map<string, number>();
    const sizeOf = (n: number, r: string | null) => {
      const key = `${r}:${String(n).length}`;
      if (!fixed.has(key)) fixed.set(key, encodedBytes(value([], r === null ? { state: "complete" } : { state: "limited", code: "OUTPUT_LIMIT", reason: r, shown: n })));
      return fixed.get(key)!;
    };
    // Contract Δ5: the encoded result holds at most COMMIT_CHANGES_RESULT_BYTES. Whole records in Git order, so the first cut wins.
    // The whole listing keeps its reason when it fits. Else the result keeps the longest prefix that fits with the reason COMMIT_CHANGES_RESULT_BYTES.
    const count = Math.min(records, STATUS_LISTING_RECORDS);
    const whole = sizeOf(count, reason);
    const files: ReturnType<typeof entryValue>[] = [];
    // `sum`: the encoded entries and the separators between them. `prefix`: the entry count before the first prefix that does not fit.
    let sum = -1;
    let prefix: number | undefined;
    let over = false;
    for (let i = 0; i < count; i++) {
      const f = entryValue(parseRawListing(raw.subarray(offsets[i]!, offsets[i + 1]!), listing.objectFormat, false, working)![0]!, i);
      sum += encodedBytes(f) + 1;
      files.push(f);
      if (prefix === undefined && sizeOf(i + 1, "COMMIT_CHANGES_RESULT_BYTES") + sum > COMMIT_CHANGES_RESULT_BYTES) prefix = i;
      over ||= whole + sum > COMMIT_CHANGES_RESULT_BYTES;
      if (over && prefix !== undefined) break;
    }
    if (over) {
      files.length = prefix ?? files.length;
      reason = "COMMIT_CHANGES_RESULT_BYTES";
    }
    const end = offsets[files.length]!;
    // A copy of a cut listing, so the retained listing does not keep the whole collector buffer.
    const kept: Listing = { ...listing, raw: end === raw.length ? raw : raw.slice(0, end), offsets: files.length === records ? offsets : offsets.slice(0, files.length + 1) };
    if (t.signal.aborted) return { result: "canceled" };
    // Feature 016: one comparison listing per repository, so a comparison of an unknown view cannot keep more.
    if (listing.compare !== undefined) for (const [viewId, l] of byView) if (l.repositoryId === listing.repositoryId && l.compare !== undefined) drop(viewId);
    byView.set(listing.viewId, kept);
    byId.set(kept.changesId, kept);
    const completeness = reason === null ? { state: "complete" } : { state: "limited", code: "OUTPUT_LIMIT", reason, shown: files.length };
    const result = value(files, completeness);
    return reason === null ? { result: "succeeded", value: result } : { result: "limited", code: "OUTPUT_LIMIT", value: result };
  }

  async function readCommitChanges(t: InspectionTarget, target: CommitTarget, parent: number): Promise<InspectionOutcome> {
    const w = t.workspace;
    const noReplace = target.noReplace === true;
    if (noReplace) t = { ...t, noReplace };
    drop(target.viewId);
    try {
      const listing: Omit<Listing, "base" | "raw" | "offsets"> = { changesId: crypto.randomUUID(), repositoryId: w.repositoryId, viewId: target.viewId, oid: target.oid, parent, parents: target.parents.length, objectFormat: w.objectFormat, shown: new Map(), noReplace };
      const parents = [...target.parents];
      const value = (base: object, files: unknown[], completeness: object) => ({ changesId: listing.changesId, viewId: target.viewId, oid: target.oid, parents, base, files, completeness });
      // Plan.md D3 step 3: a root that the view shallow set holds runs no command.
      if (parents.length === 0 && target.shallow) {
        const kept: Listing = { ...listing, base: null, raw: new Uint8Array(), offsets: Uint32Array.of(0) };
        byView.set(target.viewId, kept);
        byId.set(kept.changesId, kept);
        return { result: "succeeded", value: value({ kind: "shallow" }, [], { state: "complete" }) };
      }
      const trustListing = await gate(t);
      const base = parents.length === 0 ? { kind: "empty-tree" as const, oid: await emptyTreeOf((args, out, input) => step(t, args, out, input), w.objectFormat) } : { kind: "parent" as const, index: parent, oid: parents[parent]! };
      let out: ReturnType<typeof createCollector> | null = createCollector({ maxBytes: STATUS_LISTING_BYTES });
      const exit = await step(t, commitChangesArgs(base.oid, target.oid, w.objectFormat), out);
      const limited = out.limited;
      // Contract §5: a reached bound stops the process, so its exit status proves nothing.
      if (!limited && exit.exitCode !== 0) {
        if (await missing(t, trustListing)) return { result: "failed", code: "OBJECT_MISSING", value: { remedy: { text: OBJECT_MISSING_REMEDY } } };
        return { result: "failed", code: "GIT_FAILED" };
      }
      const raw = out.take();
      // The collector chunks hold a second copy of the listing while the collector is reachable.
      out = null;
      return retain(t, { ...listing, base: base.oid }, raw, limited, (files, completeness) => value(base, files, completeness));
    } catch (error) {
      if (error instanceof Stop) return error.outcome;
      throw error;
    }
  }

  // The retained entry `fileId` of `changesId`. Contract Δ3: an unknown listing gives UNKNOWN_TARGET, and a `fileId` outside it INVALID_REQUEST.
  function entryOf(changesId: string, fileId: number): { listing: Listing; entry: RawEntry } | { refused: "UNKNOWN_TARGET" | "INVALID_REQUEST" } {
    const listing = byId.get(changesId);
    if (listing === undefined) return { refused: "UNKNOWN_TARGET" };
    if (!Number.isSafeInteger(fileId) || fileId < 0 || fileId >= listing.offsets.length - 1) return { refused: "INVALID_REQUEST" };
    // A copy, so a stored path of the entry does not keep the retained listing.
    const record = listing.raw.slice(listing.offsets[fileId]!, listing.offsets[fileId + 1]!);
    const entry = parseRawListing(record, listing.objectFormat, false, listing.compare === "working-tree")![0]!;
    return { listing, entry };
  }

  // Feature 016 spec FR-036: a comparison listing offers no file action, so the 012, 013, and blame sources see only commit listings.
  const commitEntryOf: typeof entryOf = (changesId, fileId) => (byId.get(changesId)?.compare === undefined ? entryOf(changesId, fileId) : { refused: "UNKNOWN_TARGET" });

  // Feature 005 contract Δ3 `readSubmoduleChange`: the record `record` of the retained listing of `viewId` for `oid` and `parent`, with mode 160000 on a side.
  // Feature 016 plan decision 2026-12-11: in a working-tree comparison, the zero working ID of a gitlink names the submodule HEAD (`new: "head"`, 005 data-model §15).
  function submoduleRecord(repositoryId: string, viewId: string, oid: string, parent: number, record: number): Pick<ChangeRequest, "path" | "old" | "new"> | { refused: "UNKNOWN_TARGET" | "INVALID_REQUEST" } {
    const listing = byView.get(viewId);
    if (listing === undefined || listing.repositoryId !== repositoryId || listing.oid !== oid || listing.parent !== parent) return { refused: "UNKNOWN_TARGET" };
    const found = entryOf(listing.changesId, record);
    if ("refused" in found) return found;
    const { modes, oids, path } = found.entry;
    if (!modes.includes(GITLINK)) return { refused: "INVALID_REQUEST" };
    const side = (i: 0 | 1) => (modes[i] === GITLINK && !ZERO.test(oids[i]) ? oids[i] : null);
    return { path, old: side(0), new: listing.compare === "working-tree" && modes[1] === GITLINK && ZERO.test(oids[1]) ? "head" : side(1) };
  }

  // Data-model §2 `facts`, from the listing alone.
  function factsOf(e: RawEntry) {
    const [oldMode, newMode] = e.modes;
    return {
      ...(e.status === "R" ? { rename: { oldPath: b64(e.oldPath!), score: e.score! } } : {}),
      ...(e.status !== "T" && e.status !== "A" && e.status !== "D" && oldMode !== newMode ? { mode: { old: oldMode, new: newMode } } : {}),
      ...(e.kind === "submodule" ? { submodule: { old: oldMode === GITLINK ? e.oids[0] : null, new: newMode === GITLINK ? e.oids[1] : null } } : {}),
      ...(e.status === "T" ? { typeChange: { old: kindOfMode(oldMode), new: kindOfMode(newMode) } } : {}),
    };
  }

  async function readCommitFile(t: InspectionTarget, changesId: string, fileId: number, view: DiffView): Promise<InspectionOutcome> {
    const found = entryOf(changesId, fileId);
    if ("refused" in found) return { result: "failed", code: found.refused };
    const { listing, entry } = found;
    if (listing.noReplace) t = { ...t, noReplace: true };
    const facts = factsOf(entry);
    // Feature 012 contract Δ3 and Δ5: each read gives a new `patchId` and drops every retained patch of the listing first. A read without a result value leaves none.
    listing.shown.clear();
    const patchId = crypto.randomUUID();
    // Feature 016 contract Δ2: `form` holds the `words` rows or the `whitespace-only` state.
    const value = (binary: boolean, patch: Uint8Array | null, completeness: object, remedy?: object, form: object = {}) => {
      // Contract Δ8: the patch stays only with a listing that the service still retains. A copy, so it does not keep the output buffer.
      if (byId.get(changesId) === listing) listing.shown.set(fileId, { patchId, section: patch === null ? null : patch.slice(), view });
      return { changesId, fileId, patchId, facts, binary, patch: patch === null ? null : b64(patch), completeness, ...(remedy === undefined ? {} : { remedy }), view, ...form };
    };
    // Contract Δ3: an argv item is text, so a path that is no valid UTF-8 gets the 001 reason `path`.
    const names = (entry.kind === "submodule" ? [] : entry.oldPath === undefined ? [entry.path] : [entry.path, entry.oldPath]).map((p) => {
      try {
        return strictUtf8.decode(p);
      } catch {
        return null;
      }
    });
    // Contract Δ3 "Windows path names": on a Windows host without a WSL route, Git for Windows reads some names as path syntax and resolves them on disk. No Git process runs before this check.
    if (isWindows && t.workspace.wsl === undefined && names.some((n) => n !== null && windowsPathspecRefusal(n))) return { result: "failed", code: "UNSUPPORTED_COMPARISON", value: { reason: "path" } };
    try {
      // Plan.md D3 step 1: the gate runs again, because the trust state can change between reads.
      const trustListing = await gate(t);
      // Step 2: a submodule entry runs no Git read. Its facts come from the listing.
      if (entry.kind === "submodule") return { result: "succeeded", value: value(false, null, { state: "complete" }) };
      if (names.some((n) => n === null)) return { result: "failed", code: "UNSUPPORTED_COMPARISON", value: { reason: "path" } };
      const paths = names as string[];
      // Feature 016 contract Δ4: a working-tree listing reads the live tree, so a record set that does not match the entry is REPOSITORY_CHANGED.
      const working = listing.compare === "working-tree";
      const own = working ? workingOwnOf : ownOf;
      const differs = { result: "failed", code: working ? "REPOSITORY_CHANGED" : "MALFORMED_GIT_OUTPUT" } as const;
      const patchOut = createCollector({ maxBytes: CANONICAL_DIFF_BYTES + 1 });
      const numstatOut = createCollector({ maxBytes: STATUS_LISTING_BYTES });
      const [patchExit, numstatExit] = await both(
        step(t, working ? workingPatchArgs(listing.base!, listing.objectFormat, paths, view) : commitPatchArgs(listing.base!, listing.oid, listing.objectFormat, paths, view), patchOut),
        step(t, working ? workingNumstatArgs(listing.base!, listing.objectFormat, paths, true) : commitNumstatArgs(listing.base!, listing.oid, listing.objectFormat, paths), numstatOut),
      );
      if ((!patchOut.limited && patchExit.exitCode !== 0) || (!numstatOut.limited && numstatExit.exitCode !== 0)) {
        if (await missing(t, trustListing)) return { result: "limited", code: "OBJECT_MISSING", value: value(false, null, { state: "limited", code: "OBJECT_MISSING" }, { text: OBJECT_MISSING_REMEDY }) };
        return { result: "failed", code: "GIT_FAILED" };
      }
      if (numstatOut.limited) return { result: "failed", code: "OUTPUT_LIMIT" };
      const records = numstatRecords(numstatOut.take());
      const ownRecords = records === null ? null : own(records, (r) => r.names, entry);
      if (ownRecords === null) return { result: "failed", code: "MALFORMED_GIT_OUTPUT" };
      if (ownRecords.length !== 1) return differs;
      const binary = ownRecords[0]!.binary;
      const ignoresSpace = view.whitespace !== "all";
      // Research.md P1: a counted change without a hunk under a whitespace mode. A rename or a mode record keeps its facts.
      const whitespaceOnly = { whitespaceOnly: true };
      // Contract §5: a cut output cannot show its sections. The 001 limited result names the reached bound.
      if (patchOut.limited) return { result: "limited", code: "OUTPUT_LIMIT", value: value(binary, null, { state: "limited", code: "OUTPUT_LIMIT", reason: "CANONICAL_DIFF_BYTES" }) };
      const sections = splitPatch(patchOut.take());
      const ownSections = sections === null ? null : own(sections, sectionNames, entry);
      // Research.md P1: a whitespace mode prints no section for a whitespace-only modification.
      if (ownSections !== null && ownSections.length === 0 && ignoresSpace && entry.status === "M" && !binary && ownRecords[0]!.lines) return { result: "succeeded", value: value(false, null, { state: "complete" }, undefined, whitespaceOnly) };
      if (ownSections === null) return { result: "failed", code: "MALFORMED_GIT_OUTPUT" };
      if (!formsMatch(ownSections, entry)) return differs;
      // Plan.md D3 step 4: a type change sends its fact line only. A binary file sends no patch (FR-010).
      if (entry.status === "T" || binary) return { result: "succeeded", value: value(binary, null, { state: "complete" }) };
      const section = ownSections[0]!;
      const parsed = view.words ? parseWordDiff(section, entry.path, entry.oldPath ?? null, ignoresSpace) : parsePatch(section, entry.path, entry.oldPath ?? null, ignoresSpace);
      if (!parsed.ok) {
        const c = parsed.completeness;
        if (c.state === "limited" && c.code === "OUTPUT_LIMIT") return { result: "limited", code: "OUTPUT_LIMIT", value: value(false, null, { state: "limited", code: "OUTPUT_LIMIT", reason: c.reason }) };
        return { result: "failed", code: "MALFORMED_GIT_OUTPUT" };
      }
      // Data-model §2: a pure rename or mode change without a hunk sends no patch.
      const hunks = parsed.patch.hunks;
      if (hunks.length === 0) return { result: "succeeded", value: value(false, null, { state: "complete" }, undefined, ignoresSpace && ownRecords[0]!.lines ? whitespaceOnly : {}) };
      const words = "rows" in hunks[0]! ? { words: (hunks as WordHunk[]).map(({ oldStart, oldCount, newStart, newCount, rows }) => ({ oldStart, oldCount, newStart, newCount, rows })) } : {};
      return { result: "succeeded", value: value(false, section, { state: "complete" }, undefined, words) };
    } catch (error) {
      if (error instanceof Stop) return error.outcome;
      throw error;
    }
  }

  return {
    readCommitChanges,
    readCommitFile,
    // The retained entry of a commit listing, for the acceptance checks of `readBlame` and the file actions.
    entry: commitEntryOf,
    // The retained entry of any listing, for the acceptance check of `readCommitFile`.
    fileEntry: entryOf,
    // Feature 012 data-model §3: the retained patch of the last read of `fileId`. A dropped listing drops its patches.
    shown: (changesId: string, fileId: number): Shown | undefined => {
      const l = byId.get(changesId);
      return l?.compare === undefined ? l?.shown.get(fileId) : undefined;
    },
    // Feature 012 data-model §3: the retained commit listing, for its commit, base, and parent.
    listing: (changesId: string): Listing | undefined => {
      const l = byId.get(changesId);
      return l?.compare === undefined ? l : undefined;
    },
    submoduleRecord,
    // Feature 016 `compare-changes.ts`: the shared steps of a comparison read.
    parts: { step, gate, missing, retain },
    // Contract Δ8: a new call or a view release drops the listing of that view.
    dropView: drop,
    release(repositoryId: string): void {
      for (const [viewId, l] of byView) if (l.repositoryId === repositoryId) drop(viewId);
    },
  };
}

export type CommitChanges = ReturnType<typeof createCommitChanges>;
