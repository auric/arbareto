// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 016 plan.md D3: a strict parser of one file section of `--word-diff=porcelain`. Pure parser of untrusted Git output.
// git-diff(1): runs start with `+`, `-`, or ` ` and extend to the line end. "Newlines in the input are represented by a tilde `~` on a line of its own."

import { CANONICAL_DIFF_BYTES, CANONICAL_DIFF_LINES } from "../contracts/limits";
import { fileHeader, hunkHeader, lineStarts, type PatchHunk, type PatchResult } from "./diff-parser";

const LF = 0x0a;
const KINDS: Record<number, WordSegment["kind"]> = { 0x20: "same", 0x2d: "removed", 0x2b: "added" };
const TILDE = 0x7e;
const AT = 0x40;

export interface WordSegment {
  kind: "same" | "removed" | "added";
  text: string;
}
// `bytes` holds the `@@` line through the last `~` line. Rows carry no line numbers (research.md G2).
export type WordHunk = PatchHunk & { rows: WordSegment[][] };
export type WordResult = { ok: true; patch: { header: Uint8Array; hunks: WordHunk[] } } | Exclude<PatchResult, { ok: true }>;

const MALFORMED = { ok: false as const, completeness: { state: "failed" as const, code: "MALFORMED_GIT_OUTPUT" as const } };
const limited = (reason: "CANONICAL_DIFF_LINES" | "CANONICAL_DIFF_BYTES") => ({ ok: false as const, completeness: { state: "limited" as const, code: "OUTPUT_LIMIT" as const, reason } });
const latin1 = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("latin1");
const utf8 = new TextDecoder("utf-8");

// Plan.md D3: header lines, `@@` lines, and rows count against the 001 line bound. The patch byte bound stays.
export function parseWordDiff(raw: Uint8Array, path: Uint8Array, from: Uint8Array | null = null, ignoresSpace = false): WordResult {
  if (raw.length > CANONICAL_DIFF_BYTES) return limited("CANONICAL_DIFF_BYTES");
  if (raw.length === 0) return { ok: true, patch: { header: raw, hunks: [] } };
  if (raw[raw.length - 1] !== LF || path.length === 0 || from?.length === 0) return MALFORMED;
  const starts = lineStarts(raw);
  const count = starts.length - 1;
  const head = fileHeader(raw, starts, path, from, ignoresSpace);
  if (head === null) return MALFORMED;
  if (!head.labeled) return count > CANONICAL_DIFF_LINES ? limited("CANONICAL_DIFF_LINES") : { ok: true, patch: { header: head.header, hunks: [] } };
  let shown = head.n;
  let n = head.n;
  const hunks: WordHunk[] = [];
  let oldEnd = 1;
  let delta = 0;
  while (n < count) {
    const h = hunkHeader(latin1(raw.subarray(starts[n]!, starts[n + 1]! - 1)), head.kind);
    if (h === null) return MALFORMED;
    const oldFirst = h.oldCount === 0 ? h.oldStart + 1 : h.oldStart;
    if (oldFirst < oldEnd || (h.newCount === 0 ? h.newStart + 1 : h.newStart) - oldFirst !== delta) return MALFORMED;
    const first = n++;
    if (++shown > CANONICAL_DIFF_LINES) return limited("CANONICAL_DIFF_LINES");
    const rows: WordSegment[][] = [];
    let row: WordSegment[] = [];
    while (n < count && raw[starts[n]!] !== AT) {
      const at = starts[n]!;
      const end = starts[n + 1]! - 1;
      const c = raw[at]!;
      if (c === TILDE) {
        if (end !== at + 1) return MALFORMED;
        rows.push(row);
        row = [];
        if (++shown > CANONICAL_DIFF_LINES) return limited("CANONICAL_DIFF_LINES");
      } else {
        const kind = KINDS[c];
        if (kind === undefined) return MALFORMED;
        row.push({ kind, text: utf8.decode(raw.subarray(at + 1, end)) });
      }
      n++;
    }
    // Git closes each row with `~`, also for a last line without LF.
    if (rows.length === 0 || row.length > 0) return MALFORMED;
    const bytes = raw.subarray(starts[first]!, starts[n]!);
    hunks.push({ ordinal: hunks.length, ...h, digest: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"), bytes, rows });
    oldEnd = oldFirst + h.oldCount;
    delta += h.newCount - h.oldCount;
  }
  if ((head.kind === "new" || head.kind === "deleted") && hunks.length !== 1) return MALFORMED;
  return { ok: true, patch: { header: head.header, hunks } };
}
