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
  /** The keys of `drafts` in the order of typing. */
  typed: readonly string[];
  /** The `Field.draft` keys of the shown groups whose "made again" note the user saw. */
  seen: ReadonlySet<string>;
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
  | { type: "opened"; draft: string }
  | { type: "autosquash"; on: boolean }
  | { type: "rebaseMerges"; on: boolean }
  | { type: "confirmPublished"; on: boolean };

const commitOrder = (range: RebaseRange): Rows => range.commits.map((commit) => ({ oid: commit.oid, action: "pick" }));
const sameRows = (a: Rows, b: Rows) => a === b || (a.length === b.length && a.every((row, i) => row.oid === b[i]!.oid && row.action === b[i]!.action));

/** FR-018: a null order starts and keeps Autosquash off. */
export function openEditor(range: RebaseRange): EditorState {
  const autosquash = range.autoSquash?.value === true && range.autosquashOrder !== null;
  const rows = autosquash ? range.autosquashOrder! : commitOrder(range);
  return { range, opening: rows, baseline: rows, rows, drafts: new Map(), typed: [], seen: new Set(), autosquash, rebaseMerges: false, confirmPublished: false, active: rows[0]!.oid };
}

/** The list differs from its opening state (FR-017). */
export const listChanged = (s: EditorState) => s.drafts.size > 0 || !sameRows(s.rows, s.opening);
/** The user edited the list that the switches built (FR-018). */
export const listEdited = (s: EditorState) => s.drafts.size > 0 || !sameRows(s.rows, s.baseline);

/** A merge row in Rebase merges mode keeps Pick. */
export const isFixed = (rebaseMerges: boolean, commit: Commit) => rebaseMerges && commit.parents.length > 1;

/** Plan.md D3 "Rebase merges": the range order, the four actions, and fixed merge rows. */
export const fitsMerges = (s: EditorState) => s.rows.every((row, i) => row.oid === s.range.commits[i]!.oid && MERGES_ACTIONS.has(row.action) && (row.action === "pick" || !isFixed(true, s.range.commits[i]!)));

const PREFIX = "group ";
/** The head and the commits that give the message, in any order. A Fixup gives no message. */
const groupKey = (rows: Rows, group: Group) => {
  const giving = group.folds.filter((i) => rows[i]!.action !== "fixup").map((i) => rows[i]!.oid);
  return `${PREFIX}${[rows[group.head]!.oid, ...giving.sort()].join(" ")}`;
};

/** The draft key of the message field of a group, or null when the group has no field. */
const draftOf = (rows: Rows, group: Group) => (group.squash ? groupKey(rows, group) : rows[group.head]!.action === "reword" ? `reword ${rows[group.head]!.oid}` : null);
const oidsOf = (draft: string) => draft.slice(draft.indexOf(" ") + 1).split(" ");
/** Each shown field with the actions that give its message. */
const shownFields = (rows: Rows) =>
  new Map(groupsOf(rows).flatMap((group) => {
    const draft = draftOf(rows, group);
    return draft === null ? [] : [[draft, [group.head, ...group.folds].map((i) => rows[i]!.action).filter((action) => action !== "fixup").join(" ")] as const];
  }));

/** The drafts of the shown fields go last, so the order of `drafts` is the order of the last use. A field that leaves the list or takes other actions shows its note again. */
function withRows(s: EditorState, rows: Rows): EditorState {
  if (s.drafts.size === 0 && s.seen.size === 0) return { ...s, rows };
  const drafts = new Map(s.drafts);
  const before = shownFields(s.rows);
  const shown = shownFields(rows);
  for (const key of shown.keys()) {
    const text = drafts.get(key);
    if (text === undefined) continue;
    drafts.delete(key);
    drafts.set(key, text);
  }
  return { ...s, rows, drafts, seen: new Set([...shown].filter(([key, actions]) => s.seen.has(key) && before.get(key) === actions).map(([key]) => key)) };
}

/** The key of the typed text that a group without its own draft continues: the last used text of the same head, when the group holds all its commits and no later text shares one. */
function inherited(drafts: EditorState["drafts"], key: string): string | null {
  const oids = oidsOf(key);
  const now = new Set(oids);
  const near = [...drafts.keys()].filter((draft) => draft !== key && draft.startsWith(PREFIX)).map((draft) => ({ draft, list: oidsOf(draft) })).filter(({ list }) => list.some((oid) => now.has(oid)));
  const at = near.findLastIndex(({ list }) => list[0] === oids[0]);
  if (at < 0 || !near[at]!.list.every((oid) => now.has(oid))) return null;
  const base = new Set(near[at]!.list);
  return near.slice(at + 1).some(({ list }) => list.some((oid) => base.has(oid))) ? null : near[at]!.draft;
}

/** A typed text of these commits is not in the message. `held` is the draft that the message holds. The user saw each older text of its commits, or the note of it, before that draft. */
function lostText(typed: EditorState["typed"], key: string, held: string | null): boolean {
  const now = new Set(oidsOf(key));
  const base = new Set(held === null ? [] : oidsOf(held));
  const since = held === null ? -1 : typed.indexOf(held);
  return typed.some((draft, i) => draft !== held && oidsOf(draft).some((oid) => now.has(oid) && (i > since || !base.has(oid))));
}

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
      return { ...withRows(s, rows), active: row!.oid };
    }
    case "action":
      return { ...withRows(s, s.rows.map((row) => (row.oid === event.oid ? { oid: row.oid, action: event.action } : row))), active: event.oid };
    case "message": {
      const drafts = new Map(s.drafts);
      drafts.delete(event.draft);
      if (event.text !== event.prefill) drafts.set(event.draft, event.text);
      const typed = s.typed.filter((draft) => draft !== event.draft);
      if (drafts.has(event.draft)) typed.push(event.draft);
      return { ...s, drafts, typed, seen: new Set(s.seen).add(event.draft) };
    }
    case "opened":
      return { ...s, seen: new Set(s.seen).add(event.draft) };
    case "autosquash": {
      const rows = event.on ? s.range.autosquashOrder! : commitOrder(s.range);
      return { ...s, autosquash: event.on, rows, baseline: rows, drafts: new Map(), typed: [], seen: new Set() };
    }
    case "rebaseMerges": {
      const baseline = commitOrder(s.range);
      if (!event.on || fitsMerges(s)) return { ...s, rebaseMerges: event.on, autosquash: false, baseline };
      return { ...s, rebaseMerges: true, autosquash: false, rows: baseline, baseline, drafts: new Map(), typed: [], seen: new Set() };
    }
    case "confirmPublished":
      return { ...s, confirmPublished: event.on };
  }
}

/** One message field. `oid` is the data-model §3 message key. `remade`: a typed text of these commits is not in the message, and the user did not see the note. */
export type Field = { oid: string; draft: string; group: Group; prefill: string; remade: boolean };

/** The message fields of the rows. Each call keeps only the prefills of its own groups, so a key press rebuilds at most the changed groups. */
export function createFields(byId: CommitMap): (s: Pick<EditorState, "rows" | "drafts" | "typed" | "seen">) => Field[] {
  let kept = new Map<string, string>();
  const messageOf = (oid: string) => byId.get(oid)!.message;
  return ({ rows, drafts, typed, seen }) => {
    const next = new Map<string, string>();
    const fields: Field[] = [];
    for (const group of groupsOf(rows)) {
      const head = rows[group.head]!;
      const draft = draftOf(rows, group);
      if (draft === null) continue;
      const own = drafts.has(draft);
      if (group.squash) {
        // Git combines the reworded message of a Reword head.
        const reword = `reword ${head.oid}`;
        const reworded = head.action === "reword" ? drafts.get(reword) : undefined;
        const base = inherited(drafts, draft);
        const from = base === null ? null : { oids: new Set(oidsOf(base)), text: drafts.get(base)! };
        // A "Fixup, use message" before each Squash replaces the message of the head.
        const replaced = group.folds.map((i) => rows[i]!.action).find((action) => action !== "fixup") === "fixup-c";
        const held = own ? draft : (base ?? (reworded === undefined || replaced ? null : reword));
        const signature = JSON.stringify([from?.text, reworded, ...[group.head, ...group.folds].map((i) => rows[i])]);
        // The typed text holds a Squash already, so a joining "Fixup, use message" adds its message as a Squash does.
        const joining = from === null ? group : { ...group, folds: group.folds.filter((i) => !from.oids.has(rows[i]!.oid)) };
        const parts = from === null ? rows : rows.map((row) => (row.action === "fixup-c" ? { oid: row.oid, action: "squash" as const } : row));
        const first = from?.text ?? reworded ?? messageOf(head.oid);
        const prefill = kept.get(signature) ?? groupMessage(parts, joining, (oid) => (oid === head.oid ? first : messageOf(oid)));
        next.set(signature, prefill);
        fields.push({ oid: rows[group.end]!.oid, draft, group, prefill, remade: !seen.has(draft) && lostText(typed, draft, held) });
      } else fields.push({ oid: head.oid, draft, group, prefill: messageOf(head.oid), remade: !seen.has(draft) && lostText(typed, draft, own ? draft : null) });
    }
    kept = next;
    return fields;
  };
}

/** The rows of the group whose messages a field needs. */
const members = (rows: Rows, group: Group) => (group.squash ? [group.head, ...group.folds] : rows[group.head]!.action === "reword" ? [group.head] : []);
const groupAt = (rows: Rows, index: number) => groupsOf(rows).find((g) => g.head === index || g.folds.includes(index));
/** The reason that Arbareto cannot write the message of a commit, or null. */
const refusedText = (commit: Commit) => (commit.messageCut ? TEXTS.messageCut : commit.encodingUnsupported ? TEXTS.messageEncoding : null);
const refusedAt = (rows: Rows, index: number, byId: CommitMap): string | null => {
  const group = groupAt(rows, index);
  return group === undefined ? null : (members(rows, group).map((i) => refusedText(byId.get(rows[i]!.oid)!)).find((text) => text !== null) ?? null);
};

/** The reason that the row cannot take the action, or null. */
export function actionReason(s: Pick<EditorState, "rows" | "rebaseMerges">, index: number, action: RebaseRowAction, byId: CommitMap): string | null {
  const row = s.rows[index]!;
  if (isFixed(s.rebaseMerges, byId.get(row.oid)!)) return TEXTS.mergeRow;
  if (s.rebaseMerges && !MERGES_ACTIONS.has(action)) return TEXTS.rebaseMergesNote;
  if (action === "pick" || action === "edit" || action === "drop") return null;
  // A row that already sits in such a group keeps every action, so the user can repair the group.
  const next = s.rows.map((r, i) => (i === index ? { oid: r.oid, action } : r));
  return refusedAt(s.rows, index, byId) === null ? refusedAt(next, index, byId) : null;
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
    const refused = members(s.rows, field.group).flatMap((at) => {
      const text = refusedText(byId.get(s.rows[at]!.oid)!);
      return text === null ? [] : [[s.rows[at]!.oid, text] as const];
    });
    for (const [oid, text] of refused) marks.set(oid, text);
    if (refused.length > 0) return;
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
  const refused = commit.messageCut ? TEXTS.messageCut : refusedAt(s.rows, index, byId);
  if (refused !== null) return { kind: "text", text: refused };
  const hint = refusedText(commit) ?? (s.rebaseMerges ? TEXTS.messageHintMerges : TEXTS.messageHint);
  if (group === undefined) {
    const orphan = s.rows[index]!.action !== "drop";
    return { kind: "text", text: orphan ? TEXTS.foldFirst(s.rows.find((row) => row.action !== "drop")!.oid) : hint };
  }
  // Research.md R7: without a Squash, the last "Fixup, use message" row gives the message, else the head.
  const last = group.folds.findLast((i) => s.rows[i]!.action === "fixup-c");
  const source = byId.get(s.rows[last ?? group.head]!.oid)!;
  const field = fields.find((f) => f.group.head === group.head);
  if (field !== undefined && (group.squash || group.head === index)) return { kind: "field", field, source: group.squash || last === undefined ? null : source };
  if (group.folds.length > 0) return { kind: "text", text: TEXTS.messageSource(source.oid, source.title) };
  return { kind: "text", text: hint };
}
