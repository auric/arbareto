// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T102: a strict parser of one canonical single-file patch from the T101 patch reads. Pure parser of untrusted Git output.
// Contract §5 "Canonical diff" and data-model §5 "Hunk". Any form outside this grammar gives MALFORMED_GIT_OUTPUT.

import { CANONICAL_DIFF_BYTES, CANONICAL_DIFF_LINES } from "../contracts/limits";
import type { Completeness } from "./snapshot";

const LF = 0x0a;
const SPACE = 0x20;
const QUOTE = 0x22;
const BACKSLASH = 0x5c;

const MALFORMED = { ok: false as const, completeness: { state: "failed", code: "MALFORMED_GIT_OUTPUT" } as Completeness };
const limited = (reason: "CANONICAL_DIFF_LINES" | "CANONICAL_DIFF_BYTES") => ({ ok: false as const, completeness: { state: "limited", code: "OUTPUT_LIMIT", reason } as Completeness });

export interface PatchHunk {
  ordinal: number;
  // The printed ranges. A count of 0 prints the line before the change as its start (xdiff `xdl_emit_hunk_hdr`).
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  // SHA-256 hex of `bytes`.
  digest: string;
  // The service-owned application data: the hunk header line through its last body or marker line, each with its LF. A view into the input.
  bytes: Uint8Array;
}

export interface ParsedPatch {
  // The file header from `diff --git` up to the first hunk. A view into the input. Empty for an empty diff.
  header: Uint8Array;
  hunks: PatchHunk[];
  // Contract §5: every line counts once, file and hunk headers included.
  lines: number;
}

export type PatchResult = { ok: true; patch: ParsedPatch } | { ok: false; completeness: Completeness };

const latin1 = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("latin1");

const PREFIX_A = Uint8Array.of(0x61, 0x2f);
const PREFIX_B = Uint8Array.of(0x62, 0x2f);
const DEV_NULL = new TextEncoder().encode("/dev/null");
const MODE = "([0-7]{6})";
const ABBREV = "([0-9a-f]{4,64})";
const NEW_FILE = new RegExp(`^new file mode ${MODE}$`);
const DELETED_FILE = new RegExp(`^deleted file mode ${MODE}$`);
const OLD_MODE = new RegExp(`^old mode ${MODE}$`);
const NEW_MODE = new RegExp(`^new mode ${MODE}$`);
const INDEX = new RegExp(`^index ${ABBREV}\\.\\.${ABBREV}(?: ${MODE})?$`);
const NUMBER = "(0|[1-9][0-9]{0,8})";
// A function heading follows a space. It is file content, so it can hold any byte but LF.
const HUNK = new RegExp(`^@@ -${NUMBER}(?:,${NUMBER})? \\+${NUMBER}(?:,${NUMBER})? @@(?: [^]+)?$`);
const ZEROS = /^0+$/;
// diff.c `fill_metainfo` prints `similarity_index(p)`, an integer from 0 to 100.
const SIMILARITY = /^similarity index (?:[0-9]|[1-9][0-9]|100)%$/;
const RENAME_FROM = new TextEncoder().encode("rename from ");
const RENAME_TO = new TextEncoder().encode("rename to ");

// quote.c `unquote_c_style`: letter escapes, `\\`, `\"`, and three octal digits with a first digit of 0 to 3.
const ESCAPES: Record<number, number> = { 0x61: 0x07, 0x62: 0x08, 0x66: 0x0c, 0x6e: 0x0a, 0x72: 0x0d, 0x74: 0x09, 0x76: 0x0b, 0x5c: 0x5c, 0x22: 0x22 };
export function unquote(b: Uint8Array, at: number): { value: Uint8Array; end: number } | null {
  if (b[at] !== QUOTE) return null;
  const out: number[] = [];
  for (let i = at + 1; i < b.length; i++) {
    const c = b[i]!;
    if (c === QUOTE) return { value: Uint8Array.from(out), end: i + 1 };
    if (c !== BACKSLASH) {
      out.push(c);
      continue;
    }
    const e = b[++i];
    if (e === undefined) return null;
    if (Object.hasOwn(ESCAPES, e)) {
      out.push(ESCAPES[e]!);
      continue;
    }
    const d = [e, b[i + 1], b[i + 2]];
    if (e < 0x30 || e > 0x33 || d.some((x) => x === undefined || x < 0x30 || x > 0x37)) return null;
    out.push(((e - 0x30) << 6) | ((d[1]! - 0x30) << 3) | (d[2]! - 0x30));
    i += 2;
  }
  return null;
}

// The `diff --git` names. diff.c `builtin_diff` prints each name as `quote_two(prefix, path)`, so each one is raw or C-quoted on its own.
// Returns the two printed labels, which the `---` and `+++` lines repeat. `from` is the old path of a rename.
function gitNames(rest: Uint8Array, path: Uint8Array, from: Uint8Array): [Uint8Array, Uint8Array] | null {
  const a = Buffer.concat([PREFIX_A, from]);
  const b = Buffer.concat([PREFIX_B, path]);
  // A raw name never starts with a quote, because quote.c `sq_must_quote` quotes that byte.
  const first = rest[0] === QUOTE ? unquote(rest, 0) : Buffer.compare(rest.subarray(0, a.length), a) === 0 ? { value: a, end: a.length } : null;
  if (!first || rest[first.end] !== SPACE || Buffer.compare(first.value, a) !== 0) return null;
  const tail = rest.subarray(first.end + 1);
  const second = tail[0] === QUOTE ? unquote(tail, 0) : { value: tail, end: tail.length };
  if (!second || second.end !== tail.length || Buffer.compare(second.value, b) !== 0) return null;
  return [rest.subarray(0, first.end), tail];
}

// A `rename from` or `rename to` line of diff.c `fill_metainfo`: the prefix, then the raw or C-quoted path.
function nameLine(line: Uint8Array, prefix: Uint8Array, path: Uint8Array): boolean {
  if (Buffer.compare(line.subarray(0, prefix.length), prefix) !== 0) return false;
  const rest = line.subarray(prefix.length);
  if (rest[0] !== QUOTE) return Buffer.compare(rest, path) === 0;
  const quoted = unquote(rest, 0);
  return quoted !== null && quoted.end === rest.length && Buffer.compare(quoted.value, path) === 0;
}

// diff.c `DIFF_SYMBOL_FILEPAIR_MINUS` and `_PLUS`: the label, and a TAB when the label holds a space.
function fileLine(marker: string, label: Uint8Array): Uint8Array {
  const line = Buffer.concat([new TextEncoder().encode(`${marker} `), label]);
  return label.includes(SPACE) ? Buffer.concat([line, Uint8Array.of(0x09)]) : line;
}

// Contract §5: line N starts after the (N-1)th LF. The empty segment after a final LF is no line. The first reached bound wins.
function checkBounds(b: Uint8Array): { lines: number; limit?: "CANONICAL_DIFF_LINES" | "CANONICAL_DIFF_BYTES" } {
  let lines = 0;
  for (let at = 0; at < b.length; ) {
    if (++lines > CANONICAL_DIFF_LINES) return { lines, limit: at < CANONICAL_DIFF_BYTES ? "CANONICAL_DIFF_LINES" : "CANONICAL_DIFF_BYTES" };
    const lf = b.indexOf(LF, at);
    at = lf < 0 ? b.length : lf + 1;
  }
  return b.length > CANONICAL_DIFF_BYTES ? { lines, limit: "CANONICAL_DIFF_BYTES" } : { lines };
}

export type HeaderKind = "plain" | "new" | "deleted" | "mode";
// The file header of one section: `n` is the first line after the header.
// `labeled`: the section holds the `---` and `+++` lines.
export type FileHeader = { kind: HeaderKind; header: Uint8Array; n: number; labeled: boolean };

// Line start offsets, with the end offset last. Each line ends with LF.
export function lineStarts(raw: Uint8Array): number[] {
  const starts: number[] = [];
  for (let at = 0; at < raw.length; at = raw.indexOf(LF, at) + 1) starts.push(at);
  starts.push(raw.length);
  return starts;
}

// `from`: the old path of a rename pair, which `diff-tree -M` prints with the feature 005 rename header lines (contract Δ3 `readCommitFile`).
// `ignoresSpace`: feature 016 research.md P1. Under a whitespace mode, a rename record can end after its `index` line with no hunk.
export function parsePatch(raw: Uint8Array, path: Uint8Array, from: Uint8Array | null = null, ignoresSpace = false): PatchResult {
  const bounds = checkBounds(raw);
  if (bounds.limit) return limited(bounds.limit);
  if (raw.length === 0) return { ok: true, patch: { header: raw, hunks: [], lines: 0 } };
  if (raw[raw.length - 1] !== LF || path.length === 0 || from?.length === 0) return MALFORMED;
  const starts = lineStarts(raw);
  const count = starts.length - 1;
  const text = (n: number) => latin1(raw.subarray(starts[n]!, starts[n + 1]! - 1));
  const head = fileHeader(raw, starts, path, from, ignoresSpace);
  if (head === null) return MALFORMED;
  if (!head.labeled) return { ok: true, patch: { header: head.header, hunks: [], lines: bounds.lines } };
  const { kind, header } = head;
  let n = head.n;

  const hunks: PatchHunk[] = [];
  let delta = 0;
  let oldEnd = 1;
  let ended = false;
  while (n < count) {
    // apply.c `adjust_incomplete`: a marker ends its side, so no later line or hunk may follow on that side.
    if (ended) return MALFORMED;
    const h = hunkHeader(text(n), kind);
    if (h === null) return MALFORMED;
    const { oldStart, oldCount, newStart, newCount } = h;
    const oldFirst = oldCount === 0 ? oldStart + 1 : oldStart;
    const newFirst = newCount === 0 ? newStart + 1 : newStart;
    if (oldFirst < oldEnd || newFirst - oldFirst !== delta) return MALFORMED;
    const first = n++;
    let oldLeft = oldCount;
    let newLeft = newCount;
    let oldEnded = false;
    let newEnded = false;
    while (oldLeft > 0 || newLeft > 0) {
      if (n === count) return MALFORMED;
      const c = raw[starts[n]!];
      const old = c === SPACE || c === 0x2d;
      const neu = c === SPACE || c === 0x2b;
      if ((!old && !neu) || (old && (oldLeft === 0 || oldEnded)) || (neu && (newLeft === 0 || newEnded))) return MALFORMED;
      if (old) oldLeft--;
      if (neu) newLeft--;
      n++;
      // apply.c `adjust_incomplete`: the marker text is translated, so only `\ ` and a length of at least 12 with its LF are fixed.
      if (n < count && raw[starts[n]!] === BACKSLASH && raw[starts[n]! + 1] === SPACE && starts[n + 1]! - starts[n]! >= 12) {
        oldEnded ||= old;
        newEnded ||= neu;
        n++;
      }
    }
    ended = oldEnded || newEnded;
    const bytes = raw.subarray(starts[first]!, starts[n]!);
    hunks.push({ ordinal: hunks.length, oldStart, oldCount, newStart, newCount, digest: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"), bytes });
    delta += newCount - oldCount;
    oldEnd = oldFirst + oldCount;
  }
  if ((kind === "new" || kind === "deleted") && hunks.length !== 1) return MALFORMED;
  return { ok: true, patch: { header, hunks, lines: bounds.lines } };
}

// One `@@` line. Null for any other form.
export function hunkHeader(line: string, kind: HeaderKind): { oldStart: number; oldCount: number; newStart: number; newCount: number } | null {
  const h = HUNK.exec(line);
  // xdiff `xdl_emit_hunk_hdr` omits a count of 1 and prints every other count.
  if (!h || h[2] === "1" || h[4] === "1") return null;
  const [oldStart, oldCount, newStart, newCount] = [h[1], h[2] ?? "1", h[3], h[4] ?? "1"].map(Number) as [number, number, number, number];
  if ((kind === "new" && (oldStart !== 0 || oldCount !== 0)) || (kind === "deleted" && (newStart !== 0 || newCount !== 0))) return null;
  return { oldStart, oldCount, newStart, newCount };
}

// The file header of one non-empty section that ends with LF. Null for any form outside the grammar.
export function fileHeader(raw: Uint8Array, starts: readonly number[], path: Uint8Array, from: Uint8Array | null, ignoresSpace: boolean): FileHeader | null {
  const line = (n: number) => raw.subarray(starts[n]!, starts[n + 1]! - 1);
  const text = (n: number) => latin1(line(n));
  const count = starts.length - 1;
  let n = 0;

  // diff.c `builtin_diff`: `diff --git`, the mode lines, then the `index` line of `fill_metainfo`.
  const gitLine = line(n++);
  const head = new TextEncoder().encode("diff --git ");
  if (Buffer.compare(gitLine.subarray(0, head.length), head) !== 0) return null;
  const names = gitNames(gitLine.subarray(head.length), path, from ?? path);
  if (!names) return null;
  let kind: "plain" | "new" | "deleted" | "mode" = "plain";
  let m: RegExpExecArray | null;
  if (n < count && NEW_FILE.test(text(n))) {
    kind = "new";
    n++;
  } else if (n < count && DELETED_FILE.test(text(n))) {
    kind = "deleted";
    n++;
  } else if (n + 1 < count && (m = OLD_MODE.exec(text(n)))) {
    const next = NEW_MODE.exec(text(n + 1));
    if (!next || next[1] === m[1]) return null;
    kind = "mode";
    n += 2;
  }
  // diff.c `fill_metainfo`: a rename pair prints its similarity and both paths after the mode lines. Equal objects print no `index` line.
  if (from !== null) {
    if (kind === "new" || kind === "deleted" || n + 2 >= count) return null;
    if (!SIMILARITY.test(text(n)) || !nameLine(line(n + 1), RENAME_FROM, from) || !nameLine(line(n + 2), RENAME_TO, path)) return null;
    n += 3;
  }
  let indexed = false;
  // The `index` line carries the mode only when both modes are equal (diff.c `fill_metainfo`).
  if (n < count && (m = INDEX.exec(text(n)))) {
    if ((m[3] !== undefined) !== (kind === "plain")) return null;
    if ((kind === "new" && !ZEROS.test(m[1]!)) || (kind === "deleted" && !ZEROS.test(m[2]!))) return null;
    indexed = true;
    n++;
  } else if (kind !== "mode" && from === null) {
    return null;
  }
  if (n === count) return kind === "plain" && (from === null || (indexed && !ignoresSpace)) ? null : { kind, header: raw, n, labeled: false };

  if (n + 1 >= count) return null;
  const oldLabel = kind === "new" ? DEV_NULL : names[0];
  const newLabel = kind === "deleted" ? DEV_NULL : names[1];
  if (Buffer.compare(line(n), fileLine("---", oldLabel)) !== 0 || Buffer.compare(line(n + 1), fileLine("+++", newLabel)) !== 0) return null;
  n += 2;
  return { kind, header: raw.subarray(0, starts[n]), n, labeled: true };
}


// `lines`: the record counts added or removed text lines (feature 016 research.md P1).
export type NumstatResult = { ok: true; binary: boolean; lines: boolean } | { ok: false; completeness: Completeness };

// Feature 016 research.md P1. `counts` is the checked `<added> TAB <deleted> TAB` prefix of one numstat record.
export const countsLines = (counts: string): boolean => counts[0] !== "-" && counts !== "0\t0\t";

const COUNTS = /^(?:-\t-|(?:0|[1-9][0-9]*)\t(?:0|[1-9][0-9]*))\t/;

// git-diff(1) "Other diff formats", `--numstat` with `-z`: added, TAB, deleted, TAB, then `<path> NUL`.
// A two-path record holds `NUL <preimage> NUL <postimage> NUL` in place of the path. `from` names the expected preimage, or null for one path.
// `-z` writes paths unquoted (diff.c `show_numstat`). An empty output has no change, so it has no binary side.
export function parseNumstat(stdout: Uint8Array, path: Uint8Array, from: Uint8Array | null): NumstatResult {
  if (stdout.length === 0) return { ok: true, binary: false, lines: false };
  const counts = COUNTS.exec(latin1(stdout.subarray(0, 24)));
  if (!counts) return MALFORMED;
  const names = from === null ? [path] : [Uint8Array.of(0), from, Uint8Array.of(0), path];
  if (Buffer.compare(stdout.subarray(counts[0].length), Buffer.concat([...names, Uint8Array.of(0)])) !== 0) return MALFORMED;
  return { ok: true, binary: counts[0][0] === "-", lines: countsLines(counts[0]) };
}
