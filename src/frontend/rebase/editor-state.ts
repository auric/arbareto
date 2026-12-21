// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { RebaseRange, RebaseRowAction } from "../../contracts/envelope";
import { COMMIT_MESSAGE_BYTES } from "../../contracts/limits";
import { BLANK, foldsFirst, groupMessage, groupsOf, MERGES_ACTIONS, reviewRule, type Group, type RebaseRow } from "../../contracts/rebase-todo";
import { TEXTS as INTEGRATE } from "../integrate/texts";
import { TEXTS } from "./texts";

// Feature 023 data-model §1 and plan.md D3: the renderer state of the rebase editor. The rules stay in src/contracts/rebase-todo.ts.

export type Commit = RebaseRange["commits"][number];
export type CommitMap = ReadonlyMap<string, Commit>;
type Rows = readonly RebaseRow[];

export type EditorState = {
  range: RebaseRange;
  /** The rows at open, and the rows that the last switch change built. */
  opening: Rows;
  baseline: Rows;
  rows: Rows;
  /** Changed message texts by `Field.draft`. A text stays when its field hides, so an action change never loses it. */
  drafts: ReadonlyMap<string, string>;
  autosquash: boolean;
  rebaseMerges: boolean;
  confirmPublished: boolean;
  active: string;
};

export type EditorEvent =
  | { type: "reset" }
  | { type: "focus"; oid: string }
  | { type: "move"; from: number; to: number }
  | { type: "action"; oid: string; action: RebaseRowAction }
  | { type: "message"; draft: string; text: string; prefill: string }
  | { type: "autosquash"; on: boolean }
  | { type: "rebaseMerges"; on: boolean }
  | { type: "confirmPublished"; on: boolean };

const commitOrder = (range: RebaseRange): Rows => range.commits.map((commit) => ({ oid: commit.oid, action: "pick" }));
const sameRows = (a: Rows, b: Rows) => a === b || (a.length === b.length && a.every((row, i) => row.oid === b[i]!.oid && row.action === b[i]!.action));

/** FR-018: a null order starts and keeps Autosquash off. */
export function openEditor(range: RebaseRange): EditorState {
  const autosquash = range.autoSquash?.value === true && range.autosquashOrder !== null;
  const rows = autosquash ? range.autosquashOrder! : commitOrder(range);
  return { range, opening: rows, baseline: rows, rows, drafts: new Map(), autosquash, rebaseMerges: false, confirmPublished: false, active: rows[0]!.oid };
}

/** The list differs from its opening state (FR-017). */
export const listChanged = (s: EditorState) => s.drafts.size > 0 || !sameRows(s.rows, s.opening);
/** The user edited the list that the switches built (FR-018). */
export const listEdited = (s: EditorState) => s.drafts.size > 0 || !sameRows(s.rows, s.baseline);

/** A merge row in Rebase merges mode keeps Pick. */
export const isFixed = (rebaseMerges: boolean, commit: Commit) => rebaseMerges && commit.parents.length > 1;

/** Plan.md D3 "Rebase merges": the range order, the four actions, and fixed merge rows. */
export const fitsMerges = (s: EditorState) => s.rows.every((row, i) => row.oid === s.range.commits[i]!.oid && MERGES_ACTIONS.has(row.action) && (row.action === "pick" || !isFixed(true, s.range.commits[i]!)));

export function editorReducer(s: EditorState, event: EditorEvent): EditorState {
  switch (event.type) {
    case "reset":
      return { ...openEditor(s.range), active: s.active };
    case "focus":
      return event.oid === s.active ? s : { ...s, active: event.oid };
    case "move": {
      const rows = [...s.rows];
      const [row] = rows.splice(event.from, 1);
      rows.splice(event.to, 0, row!);
      return { ...s, rows, active: row!.oid };
    }
    case "action":
      return { ...s, active: event.oid, rows: s.rows.map((row) => (row.oid === event.oid ? { oid: row.oid, action: event.action } : row)) };
    case "message": {
      const drafts = new Map(s.drafts);
      if (event.text === event.prefill) drafts.delete(event.draft);
      else drafts.set(event.draft, event.text);
      return { ...s, drafts };
    }
    case "autosquash": {
      const rows = event.on ? s.range.autosquashOrder! : commitOrder(s.range);
      return { ...s, autosquash: event.on, rows, baseline: rows, drafts: new Map() };
    }
    case "rebaseMerges": {
      const baseline = commitOrder(s.range);
      if (!event.on || fitsMerges(s)) return { ...s, rebaseMerges: event.on, autosquash: false, baseline };
      return { ...s, rebaseMerges: true, autosquash: false, rows: baseline, baseline, drafts: new Map() };
    }
    case "confirmPublished":
      return { ...s, confirmPublished: event.on };
  }
}

/** One message field. `oid` is the data-model §3 message key. */
export type Field = { oid: string; draft: string; group: Group; prefill: string };

/** The message fields of the rows. Each call keeps only the prefills of its own groups, so a key press rebuilds at most the changed groups. */
export function createFields(byId: CommitMap): (rows: Rows, drafts: EditorState["drafts"]) => Field[] {
  let kept = new Map<string, string>();
  const messageOf = (oid: string) => byId.get(oid)!.message;
  return (rows, drafts) => {
    const next = new Map<string, string>();
    const fields: Field[] = [];
    for (const group of groupsOf(rows)) {
      const head = rows[group.head]!;
      if (group.squash) {
        // Git combines the reworded message of a Reword head.
        const reworded = head.action === "reword" ? drafts.get(`reword ${head.oid}`) : undefined;
        const signature = JSON.stringify([reworded, ...[group.head, ...group.folds].map((i) => rows[i])]);
        const prefill = kept.get(signature) ?? groupMessage(rows, group, (oid) => (oid === head.oid ? (reworded ?? messageOf(oid)) : messageOf(oid)));
        next.set(signature, prefill);
        // A typed text belongs to the commits that give it, in any order. A Fixup gives no message.
        const giving = group.folds.filter((i) => rows[i]!.action !== "fixup").map((i) => rows[i]!.oid);
        fields.push({ oid: rows[group.end]!.oid, draft: `group ${[head.oid, ...giving.sort()].join(" ")}`, group, prefill });
      } else if (head.action === "reword") fields.push({ oid: head.oid, draft: `reword ${head.oid}`, group, prefill: messageOf(head.oid) });
    }
    kept = next;
    return fields;
  };
}

/** The rows of the group whose messages a field needs. */
const members = (rows: Rows, group: Group) => (group.squash ? [group.head, ...group.folds] : rows[group.head]!.action === "reword" ? [group.head] : []);
const groupAt = (rows: Rows, index: number) => groupsOf(rows).find((g) => g.head === index || g.folds.includes(index));
const cutAt = (rows: Rows, index: number, byId: CommitMap) => {
  const group = groupAt(rows, index);
  return group !== undefined && members(rows, group).some((i) => byId.get(rows[i]!.oid)!.messageCut);
};

/** The reason that the row cannot take the action, or null. */
export function actionReason(s: Pick<EditorState, "rows" | "rebaseMerges">, index: number, action: RebaseRowAction, byId: CommitMap): string | null {
  const row = s.rows[index]!;
  if (isFixed(s.rebaseMerges, byId.get(row.oid)!)) return TEXTS.mergeRow;
  if (s.rebaseMerges && !MERGES_ACTIONS.has(action)) return TEXTS.rebaseMergesNote;
  if (action === "pick" || action === "edit" || action === "drop") return null;
  // A row that already sits in such a group keeps every action, so the user can repair the group.
  const next = s.rows.map((r, i) => (i === index ? { oid: r.oid, action } : r));
  return !cutAt(s.rows, index, byId) && cutAt(next, index, byId) ? TEXTS.messageCut : null;
}

// The envelope.ts `RebaseMessage` bounds.
const unsendable = (text: string) =>
  text.includes("\u0000") || !text.isWellFormed() || text.length > COMMIT_MESSAGE_BYTES || (text.length * 3 > COMMIT_MESSAGE_BYTES && new TextEncoder().encode(text).length > COMMIT_MESSAGE_BYTES);

export type Review = { reasons: string[]; marks: ReadonlyMap<string, string>; messages: { oid: string; text: string }[] };

/** FR-015, FR-016, FR-019, FR-020, FR-023: the reasons that keep Start unavailable, and the mark of each invalid row. */
export function reviewEditor(s: EditorState, clean: boolean, fields: readonly Field[], byId: CommitMap): Review {
  const messages = fields.map((field) => ({ oid: field.oid, text: s.drafts.get(field.draft) ?? field.prefill }));
  const marks = new Map<string, string>();
  if (foldsFirst(s.rows)) {
    const first = s.rows.find((row) => row.action !== "drop")!.oid;
    marks.set(first, TEXTS.foldFirst(first));
  }
  fields.forEach((field, i) => {
    const cut = members(s.rows, field.group).filter((at) => byId.get(s.rows[at]!.oid)!.messageCut);
    for (const at of cut) marks.set(s.rows[at]!.oid, TEXTS.messageCut);
    if (cut.length > 0) return;
    const { oid, text } = messages[i]!;
    if (BLANK.test(text)) marks.set(oid, TEXTS.messageEmpty(oid));
    else if (unsendable(text)) marks.set(oid, TEXTS.messageSize(oid));
  });
  const rule = reviewRule({ ...s.range, clean }, { rows: s.rows, messages, rebaseMerges: s.rebaseMerges, confirmPublished: s.confirmPublished });
  const alone: Partial<Record<string, string>> = { "merges-present": TEXTS.mergesFirst, "nothing-to-change": TEXTS.nothing };
  const last: Partial<Record<string, string>> = { "published-unconfirmed": TEXTS.publishedFirst, "dirty-tree": TEXTS.dirty };
  const reasons =
    rule !== null && alone[rule] !== undefined ? [alone[rule]] : marks.size > 0 ? [...new Set(marks.values())] : rule === null ? [] : [last[rule] ?? INTEGRATE.unavailable("Rebase") + rule];
  return { reasons, marks, messages };
}

export type Pane = { kind: "field"; field: Field; source: Commit | null } | { kind: "text"; text: string };

/** The message pane of the active row (FR-013, FR-014). */
export function paneOf(s: EditorState, fields: readonly Field[], byId: CommitMap): Pane {
  const index = s.rows.findIndex((row) => row.oid === s.active);
  const commit = byId.get(s.active)!;
  if (isFixed(s.rebaseMerges, commit)) return { kind: "text", text: TEXTS.mergeRow };
  const group = groupAt(s.rows, index);
  if (commit.messageCut || cutAt(s.rows, index, byId)) return { kind: "text", text: TEXTS.messageCut };
  if (group === undefined) {
    const orphan = s.rows[index]!.action !== "drop";
    return { kind: "text", text: orphan ? TEXTS.foldFirst(s.rows.find((row) => row.action !== "drop")!.oid) : s.rebaseMerges ? TEXTS.messageHintMerges : TEXTS.messageHint };
  }
  // Research.md R7: without a Squash, the last "Fixup, use message" row gives the message, else the head.
  const last = group.folds.findLast((i) => s.rows[i]!.action === "fixup-c");
  const source = byId.get(s.rows[last ?? group.head]!.oid)!;
  const field = fields.find((f) => f.group.head === group.head);
  if (field !== undefined && (group.squash || group.head === index)) return { kind: "field", field, source: group.squash || last === undefined ? null : source };
  if (group.folds.length > 0) return { kind: "text", text: TEXTS.messageSource(source.oid, source.title) };
  return { kind: "text", text: s.rebaseMerges ? TEXTS.messageHintMerges : TEXTS.messageHint };
}
