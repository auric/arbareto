// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// plan.md P1 and D3, data-model.md §3, contract Δ3 `loadHistory`: the topology table of one history view.
// Input: the stdout frames of `rev-list --parents --date-order --stdin`, one `<oid>[ <parent>]*` line per row, each ended by LF.
// Typed arrays only. A JS `Map` of OID strings costs several times the bytes per commit.

import type { ErrorCode, HistoryChangedReason, HistoryOutputLimitReason } from "../contracts/errors";
import { HISTORY_PARENTS_PER_COMMIT } from "../contracts/limits";
import type { ObjectFormat } from "./commands";

export type TopologyFailure =
  | { code: Extract<ErrorCode, "MALFORMED_GIT_OUTPUT"> }
  | { code: Extract<ErrorCode, "OUTPUT_LIMIT">; reason: Extract<HistoryOutputLimitReason, "HISTORY_PARENTS_PER_COMMIT"> }
  | { code: Extract<ErrorCode, "HISTORY_CHANGED">; reason: Extract<HistoryChangedReason, "order" | "topology"> };

/** Feature 015 plan.md D9 step 4: the newest stash commit W and its parents 2 and 3 that no other start reaches. */
export type StashFilter = { stash: string; hidden: readonly string[] };

const MALFORMED: TopologyFailure = { code: "MALFORMED_GIT_OUTPUT" };
const PARENTS_LIMIT: TopologyFailure = { code: "OUTPUT_LIMIT", reason: "HISTORY_PARENTS_PER_COMMIT" };
const ORDER: TopologyFailure = { code: "HISTORY_CHANGED", reason: "order" };
// Feature 015 plan.md D9 step 5: the graph changed between the reachability reads and the walk.
const CHANGED: TopologyFailure = { code: "HISTORY_CHANGED", reason: "topology" };

const LF = 0x0a;
const SPACE = 0x20;
const HEX_DIGITS = "0123456789abcdef";
// Git writes object IDs in lowercase hex. Any other byte is malformed output.
const HEX_VALUE = new Int8Array(256).fill(-1);
for (let i = 0; i < 16; i++) HEX_VALUE[HEX_DIGITS.charCodeAt(i)] = i;
// Contract Δ3: a line holds at most 1 + HISTORY_PARENTS_PER_COMMIT OIDs.
const LINE_OIDS = 1 + HISTORY_PARENTS_PER_COMMIT;
const PENDING = -1;

/** `array`, or a copy with at least `length` elements and at least twice the capacity. The new elements hold `fill`. */
export function grow<T extends Uint8Array | Int32Array | Uint32Array>(array: T, length: number, fill = 0): T {
  if (length <= array.length) return array;
  const next = new (array.constructor as new (length: number) => T)(Math.max(length, array.length * 2));
  next.set(array);
  if (fill !== 0) next.fill(fill, array.length);
  return next;
}

export class HistoryTopology {
  private readonly rawLength: number;
  private readonly hexLength: number;
  // A line without its LF that reaches this length holds more than LINE_OIDS fields, or it is malformed.
  // The bound covers one more field and its separator, so the check decodes that field before it reports the limit.
  private readonly lineCap: number;
  // OID bytes by ID. An ID exists for each row and for each parent that is not a row yet.
  private oids: Uint8Array;
  private ids = 0;
  // Open addressing. A slot holds ID + 1, or 0 when free.
  private slots = new Int32Array(1024);
  // The key is random per table, so a repository cannot choose colliding OIDs in advance.
  private readonly key = crypto.getRandomValues(new Int32Array(8)).map((k) => k | 1);
  // `PENDING` for an ID that is not a row yet.
  private idToRow = new Int32Array(1024);
  private rowToId = new Int32Array(1024);
  // CSR: the parent IDs of row r are parentIds[parentStart[r] .. parentStart[r + 1]], in Git order.
  private parentStart = new Int32Array(1025);
  private parentIds = new Int32Array(1024);
  rows = 0;
  // Parents that are not a row yet.
  pending = 0;
  // The held row count at the start of the step, and the rows that the step streamed.
  private held = 0;
  private streamed = 0;
  /** The rows from row 0 that this step compared equal to the held rows or appended. A failed line does not count. */
  compared = 0;
  // At most one partial line across frames.
  private readonly partial: Uint8Array;
  private partialLength = 0;
  private readonly scratch: Uint8Array;
  // 1 for an ID that a parent field named. `intern` can also add an ID for a search match, and such an ID is no pending parent.
  private named = new Uint8Array(1024);
  private failure: TopologyFailure | null = null;
  /** True when the last `push` reached its stop row with bytes left in the frame. Those bytes stay unparsed. */
  rest = false;
  // The IDs of the stash filter. -1 and no IDs without a filter.
  private stashId = -1;
  private hiddenIds = new Int32Array(0);
  private filterSet = false;
  // The parent IDs of the W line before the filter, in Git order.
  private stashParentIds: Int32Array | null = null;

  // Feature 019 contract Δ1 and research.md R2: in a first-parent view only the first parent is a graph parent and a pending parent.
  // The CSR keeps every parent in Git order, so the re-read compare and `rawParents` stay exact.
  constructor(
    objectFormat: ObjectFormat,
    private readonly firstParent = false,
  ) {
    this.rawLength = objectFormat === "sha1" ? 20 : 32;
    this.hexLength = this.rawLength * 2;
    this.lineCap = (LINE_OIDS + 1) * (this.hexLength + 1);
    this.oids = new Uint8Array(1024 * this.rawLength);
    this.partial = new Uint8Array(this.lineCap);
    this.scratch = new Uint8Array((LINE_OIDS + 1) * this.rawLength);
  }

  /** Feature 015 plan.md D9 step 3: sets the stash filter once, before the first line. Each step compares from row 0, so a later filter is refused. */
  setStashFilter(filter: StashFilter): void {
    if (this.filterSet || this.rows > 0 || this.streamed > 0 || this.partialLength > 0 || this.failure !== null) throw new Error("stash filter after a parsed line");
    this.filterSet = true;
    if (filter.hidden.length === 0) return;
    this.stashId = this.intern(filter.stash);
    this.hiddenIds = Int32Array.from(filter.hidden, (oid) => this.intern(oid));
  }

  /** True for an ID of a hidden stash parent. Such an ID never becomes a row. */
  isHidden(id: number): boolean {
    return this.hiddenIds.includes(id);
  }

  /** Starts a load step. The step streams from row 0 again. Its first `rows` lines must equal the held rows (plan.md D2). */
  beginStep(): void {
    this.held = this.rows;
    this.streamed = 0;
    this.compared = 0;
    this.partialLength = 0;
  }

  /** Parses one stdout frame. A failure is final for the view. The parse stops when the table holds `stopRow` rows, and the rest of the frame stays unparsed. */
  push(frame: Uint8Array, stopRow = Infinity): TopologyFailure | null {
    let at = 0;
    this.rest = false;
    while (this.failure === null && at < frame.length) {
      // The re-read lines below the held row count add no row, so the stop applies after them.
      if (this.streamed >= this.held && this.rows >= stopRow) {
        this.rest = true;
        this.partialLength = 0;
        break;
      }
      const lf = frame.indexOf(LF, at);
      const end = lf === -1 ? frame.length : lf;
      if (this.partialLength + end - at >= this.lineCap) {
        this.partial.set(frame.subarray(at, at + this.lineCap - this.partialLength), this.partialLength);
        // The first LINE_OIDS + 1 fields are well formed, and another field follows.
        this.failure = this.decode(this.partial, 0, LINE_OIDS + 1) && this.partial[this.lineCap - 1] === SPACE ? PARENTS_LIMIT : MALFORMED;
        break;
      }
      if (lf === -1) {
        this.partial.set(frame.subarray(at), this.partialLength);
        this.partialLength += end - at;
        break;
      }
      if (this.partialLength === 0) this.failure = this.line(frame, at, lf);
      else {
        this.partial.set(frame.subarray(at, lf), this.partialLength);
        const length = this.partialLength + lf - at;
        this.partialLength = 0;
        this.failure = this.line(this.partial, 0, length);
      }
      at = lf + 1;
    }
    return this.failure;
  }

  /** The checks at a Git exit 0. A stop row, a cancel, or a `DEADLINE` runs no check, and the pending parents stay. */
  end(): TopologyFailure | null {
    if (this.failure !== null) return this.failure;
    if (this.partialLength > 0) this.failure = MALFORMED;
    else if (this.streamed < this.held) this.failure = ORDER;
    else if (this.pending > 0) this.failure = MALFORMED;
    return this.failure;
  }

  oid(row: number): string {
    return this.hex(this.rowToId[row]!);
  }

  /** The graph parents of row `row`, in Git order. */
  parents(row: number): string[] {
    return Array.from(this.parentIdsOf(row), (id) => this.hex(id));
  }

  /** The parents of row `row` in Git order. The W row keeps the parents that the filter hides (plan.md D9 step 6). */
  rawParents(row: number): string[] {
    const raw = this.stashParentIds;
    if (raw !== null && this.rowToId[row] === this.stashId) return Array.from(raw, (id) => this.hex(id));
    return Array.from(this.parentIds.subarray(this.parentStart[row]!, this.parentStart[row + 1]!), (id) => this.hex(id));
  }

  /** The numeric ID of row `row`. `ReducedGraph.step` takes these IDs. */
  idOf(row: number): number {
    return this.rowToId[row]!;
  }

  /** The graph parent IDs of row `row`, in Git order. The view stays valid until the next `push`. */
  parentIdsOf(row: number): Int32Array {
    return this.parentIds.subarray(this.parentStart[row]!, this.graphEnd(row));
  }

  /** The CSR of the parent IDs. The graph parents of row r are at `graphStart(r)` to `graphEnd(r)`. The table stays valid until the next `push`. */
  parentTable(): Int32Array {
    return this.parentIds;
  }

  graphStart(row: number): number {
    return this.parentStart[row]!;
  }

  graphEnd(row: number): number {
    const end = this.parentStart[row + 1]!;
    return this.firstParent ? Math.min(end, this.parentStart[row]! + 1) : end;
  }

  /** The row of ID `id`, or -1 while it is not a row. */
  rowOfId(id: number): number {
    return this.idToRow[id]!;
  }

  /** The ID of `oid`. A new ID is no row and no pending parent. -1 for text that is not an OID of the object format. */
  intern(oid: string): number {
    const bytes = new TextEncoder().encode(oid);
    if (bytes.length !== this.hexLength || !this.decode(bytes, 0, 1)) return -1;
    return this.internAt(0);
  }

  /** The OIDs of every ID: the rows and the parents that Git named. */
  *knownOids(): Generator<string> {
    for (let id = 0; id < this.ids; id++) if (this.named[id] === 1 || this.idToRow[id] !== PENDING) yield this.hex(id);
  }

  /** The rows below `row` that list it as a parent, in row order. */
  childRows(row: number): number[] {
    const id = this.rowToId[row]!;
    const children: number[] = [];
    for (let r = 0; r < row; r++) {
      for (let k = this.parentStart[r]!; k < this.graphEnd(r); k++) {
        if (this.parentIds[k] === id) {
          children.push(r);
          break;
        }
      }
    }
    return children;
  }

  /** The row of `oid`, or -1 when the view holds no such row. */
  rowOf(oid: string): number {
    const bytes = new TextEncoder().encode(oid);
    if (bytes.length !== this.hexLength || !this.decode(bytes, 0, 1)) return -1;
    const id = this.find(0);
    return id < 0 ? -1 : this.idToRow[id]!;
  }

  // Decodes `count` hex fields at `start` into `scratch`. Fields are separated by one space.
  private decode(bytes: Uint8Array, start: number, count: number): boolean {
    for (let field = 0; field < count; field++) {
      let at = start + field * (this.hexLength + 1);
      if (field > 0 && bytes[at - 1] !== SPACE) return false;
      for (let i = field * this.rawLength; i < (field + 1) * this.rawLength; i++, at += 2) {
        const high = HEX_VALUE[bytes[at]!]!;
        const low = HEX_VALUE[bytes[at + 1]!]!;
        if (high < 0 || low < 0) return false;
        this.scratch[i] = (high << 4) | low;
      }
    }
    return true;
  }

  private line(bytes: Uint8Array, start: number, end: number): TopologyFailure | null {
    const length = end - start + 1;
    const width = this.hexLength + 1;
    if (length % width !== 0 || !this.decode(bytes, start, length / width)) return MALFORMED;
    let parents = length / width - 1;
    if (parents > HISTORY_PARENTS_PER_COMMIT) return PARENTS_LIMIT;
    if (this.stashId >= 0) {
      for (let h = 0; h < this.hiddenIds.length; h++) if (this.equals(this.hiddenIds[h]!, 0)) return null;
      if (this.equals(this.stashId, 0)) {
        this.stashParentIds ??= Int32Array.from({ length: parents }, (_, p) => this.internAt((p + 1) * this.rawLength));
        parents = this.dropHidden(parents);
      }
    }
    if (this.streamed < this.held) {
      if (!this.same(this.streamed++, parents)) return ORDER;
      this.compared++;
      return null;
    }
    this.streamed++;
    const id = this.internAt(0);
    if (this.idToRow[id]! !== PENDING) return MALFORMED;
    // A parent that already showed as a row, this row included (data-model.md §3). The checks run before the row enters, so a failed line adds no row.
    // A side parent of a first-parent view can be a row of another start before or after this row (research.md R2).
    const graph = this.firstParent ? Math.min(parents, 1) : parents;
    for (let p = 1; p <= parents; p++) {
      const parent = this.find(p * this.rawLength);
      if (parent === id || (p <= graph && parent >= 0 && this.idToRow[parent]! !== PENDING)) return MALFORMED;
      if (this.stashId >= 0 && this.isHidden(parent)) return CHANGED;
    }
    if (this.named[id] === 1) this.pending--;
    const row = this.rows++;
    this.rowToId = grow(this.rowToId, this.rows);
    this.rowToId[row] = id;
    this.idToRow[id] = row;
    const first = this.parentStart[row]!;
    this.parentIds = grow(this.parentIds, first + parents);
    for (let p = 1; p <= parents; p++) {
      const parent = this.internAt(p * this.rawLength);
      this.parentIds[first + p - 1] = parent;
      if (p <= graph && this.named[parent] === 0) {
        this.named[parent] = 1;
        this.pending++;
      }
    }
    this.parentStart = grow(this.parentStart, this.rows + 1);
    this.parentStart[this.rows] = first + parents;
    this.compared++;
    return null;
  }

  // Removes the hidden parent fields of the line in `scratch` and keeps the order of the others. Returns the new parent count.
  private dropHidden(parents: number): number {
    let kept = 0;
    for (let p = 1; p <= parents; p++) {
      if (this.hiddenIds.some((id) => this.equals(id, p * this.rawLength))) continue;
      kept++;
      if (kept !== p) this.scratch.copyWithin(kept * this.rawLength, p * this.rawLength, (p + 1) * this.rawLength);
    }
    return kept;
  }

  // Row `row` against the line in `scratch`, in OID and parents.
  private same(row: number, parents: number): boolean {
    const first = this.parentStart[row]!;
    if (this.parentStart[row + 1]! - first !== parents || !this.equals(this.rowToId[row]!, 0)) return false;
    for (let p = 1; p <= parents; p++) if (!this.equals(this.parentIds[first + p - 1]!, p * this.rawLength)) return false;
    return true;
  }

  private equals(id: number, at: number): boolean {
    const base = id * this.rawLength;
    for (let i = 0; i < this.rawLength; i++) if (this.oids[base + i] !== this.scratch[at + i]) return false;
    return true;
  }

  // Multiply-shift over the 32-bit words of the OID.
  private slotOf(bytes: Uint8Array, at: number): number {
    let hash = 0;
    for (let w = 0; w < this.rawLength / 4; w++) {
      const i = at + w * 4;
      hash = (hash + Math.imul(bytes[i]! | (bytes[i + 1]! << 8) | (bytes[i + 2]! << 16) | (bytes[i + 3]! << 24), this.key[w]!)) | 0;
    }
    // The slot count is a power of 2, so the top bits give the slot.
    return hash >>> (Math.clz32(this.slots.length) + 1);
  }

  // The ID of the OID at `scratch[at]`, or -1.
  private find(at: number): number {
    const mask = this.slots.length - 1;
    for (let slot = this.slotOf(this.scratch, at); this.slots[slot]! !== 0; slot = (slot + 1) & mask) {
      if (this.equals(this.slots[slot]! - 1, at)) return this.slots[slot]! - 1;
    }
    return -1;
  }

  private internAt(at: number): number {
    const found = this.find(at);
    if (found >= 0) return found;
    const id = this.ids++;
    this.oids = grow(this.oids, this.ids * this.rawLength);
    this.oids.set(this.scratch.subarray(at, at + this.rawLength), id * this.rawLength);
    this.idToRow = grow(this.idToRow, this.ids);
    this.idToRow[id] = PENDING;
    this.named = grow(this.named, this.ids);
    // Load factor at most 1/2.
    if (this.ids * 2 > this.slots.length) this.rehash(this.slots.length * 2);
    else this.place(id);
    return id;
  }

  private place(id: number): void {
    const mask = this.slots.length - 1;
    let slot = this.slotOf(this.oids, id * this.rawLength);
    while (this.slots[slot]! !== 0) slot = (slot + 1) & mask;
    this.slots[slot] = id + 1;
  }

  private rehash(size: number): void {
    this.slots = new Int32Array(size);
    for (let id = 0; id < this.ids; id++) this.place(id);
  }

  private hex(id: number): string {
    let text = "";
    for (let i = id * this.rawLength; i < (id + 1) * this.rawLength; i++) text += HEX_DIGITS[this.oids[i]! >> 4]! + HEX_DIGITS[this.oids[i]! & 15]!;
    return text;
  }
}
