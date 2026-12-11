// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 026 plan.md D2 and research R2: the `git grep -z -n --column` record `<name> NUL <line> NUL <column> NUL <line bytes> LF`.
// Git splits lines at LF, so the line bytes hold no LF. They can hold NUL. A name can hold `:` and LF, so no split at `:` applies.

import { SEARCH_LINE_BYTES } from "../contracts/limits";

export interface GrepRecord {
  // The path bytes after the `<oid>:` prefix of a commit scope.
  path: Uint8Array;
  line: number;
  column: number;
  // At most SEARCH_LINE_BYTES bytes of the line.
  lineBytes: Uint8Array;
  shortened: boolean;
}

const NUL = 0x00;
const LF = 0x0a;
// A positive decimal without a leading zero. 15 digits stay below Number.MAX_SAFE_INTEGER.
const DECIMAL = /^[1-9][0-9]{0,14}$/;

/**
 * A stream parser. `onRecord` returns false to stop the parse: the caller then stops Git.
 * `prefix` is the exact `<oid>:` bytes of a commit scope, or null for the working tree.
 * `malformed` is set by a bad field. `end()` also sets it when the stream ends inside a record.
 */
export function grepParser(prefix: Uint8Array | null, onRecord: (record: GrepRecord) => boolean) {
  let field = 0;
  let name: Uint8Array[] = [];
  let digits = "";
  let line = 0;
  let column = 0;
  let kept: Uint8Array[] = [];
  let keptBytes = 0;
  let shortened = false;
  let malformed = false;
  let stopped = false;
  let records = 0;

  const join = (parts: Uint8Array[]) => (parts.length === 1 ? parts[0]! : Buffer.concat(parts));
  const decimal = (): number | null => (DECIMAL.test(digits) ? Number(digits) : null);

  function finishName(): boolean {
    const bytes = join(name);
    name = [];
    if (prefix === null) {
      if (bytes.length === 0) return false;
      name = [bytes];
      return true;
    }
    if (bytes.length <= prefix.length || !prefix.every((b, i) => bytes[i] === b)) return false;
    name = [bytes.subarray(prefix.length)];
    return true;
  }

  function push(chunk: Uint8Array): void {
    let at = 0;
    while (at < chunk.length && !malformed && !stopped) {
      const end = chunk.indexOf(field === 3 ? LF : NUL, at);
      const piece = chunk.subarray(at, end === -1 ? chunk.length : end);
      if (field === 0) name.push(piece.slice());
      else if (field === 3) {
        const room = SEARCH_LINE_BYTES - keptBytes;
        if (piece.length > room) shortened = true;
        if (room > 0 && piece.length > 0) {
          const part = piece.slice(0, room);
          kept.push(part);
          keptBytes += part.length;
        }
      } else {
        digits += Buffer.from(piece).toString("latin1");
        if (digits.length > 15) malformed = true;
      }
      if (end === -1 || malformed) return;
      at = end + 1;
      if (field === 0) {
        if (!finishName()) malformed = true;
        field = 1;
      } else if (field === 1 || field === 2) {
        const value = decimal();
        digits = "";
        if (value === null) malformed = true;
        else if (field === 1) line = value;
        else column = value;
        field++;
      } else {
        records++;
        const record = { path: new Uint8Array(join(name)), line, column, lineBytes: new Uint8Array(keptBytes === 0 ? new Uint8Array(0) : join(kept)), shortened };
        name = [];
        kept = [];
        keptBytes = 0;
        shortened = false;
        field = 0;
        if (!onRecord(record)) stopped = true;
      }
    }
  }

  return {
    push,
    /** True after a bad field, or when `end()` finds a partial record. */
    get malformed() {
      return malformed;
    },
    get records() {
      return records;
    },
    end(): void {
      if (!stopped && (field !== 0 || name.some((p) => p.length > 0))) malformed = true;
    },
  };
}
