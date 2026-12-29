// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 023 plan.md D3 and data-model §1, §3, §6: the pure editor model. The renderer and the service review both use it.

import type { RebaseRange, RebaseRowAction } from "./envelope";
import type { WorkbenchUnavailableReason } from "./errors";

export type RebaseRow = { oid: string; action: RebaseRowAction };
type Commit = RebaseRange["commits"][number];
// Research.md R4: Git skips a Drop line (`is_noop`), so a Drop inside a run of folds ends no group.
const FOLDS: ReadonlySet<RebaseRowAction> = new Set(["squash", "fixup", "fixup-c"]);
const HEADS: ReadonlySet<RebaseRowAction> = new Set(["pick", "reword", "edit"]);
// Rebase merges mode (plan.md D3): a row takes only these actions.
export const MERGES_ACTIONS: ReadonlySet<RebaseRowAction> = new Set(["pick", "reword", "edit", "drop"]);
// The Git 2.55.0 `commit -F` rule of `envelope.ts` `message`: a text of only these characters is empty.
export const BLANK = /^[ \t\n\r]*$/;

// `head`, `folds`, and `end` are row indexes. `end` is the last folded row, or `head` without folds.
export type Group = { head: number; folds: number[]; end: number; squash: boolean };

export function groupsOf(rows: readonly RebaseRow[]): Group[] {
  const groups: Group[] = [];
  rows.forEach((row, i) => {
    if (HEADS.has(row.action)) groups.push({ head: i, folds: [], end: i, squash: false });
    else if (FOLDS.has(row.action) && groups.length > 0) {
      const group = groups.at(-1)!;
      group.folds.push(i);
      group.end = i;
      group.squash ||= row.action === "squash";
    }
  });
  return groups;
}

// Research.md R4 and P4: Git refuses a fold before its first commit and leaves the rebase in progress.
export const foldsFirst = (rows: readonly RebaseRow[]): boolean => FOLDS.has(rows.find((row) => row.action !== "drop")?.action ?? "drop");

// Data-model §3: a Reword row that is not the head of a group with a Squash, and the end of each group with a Squash.
export function messageKeys(rows: readonly RebaseRow[]): string[] {
  const keys: string[] = [];
  for (const group of groupsOf(rows)) {
    if (rows[group.head]!.action === "reword" && !group.squash) keys.push(rows[group.head]!.oid);
    if (group.squash) keys.push(rows[group.end]!.oid);
  }
  return keys;
}

export const nothingToChange = (rows: readonly RebaseRow[], commits: readonly Commit[]): boolean =>
  rows.length === commits.length && rows.every((row, i) => row.action === "pick" && row.oid === commits[i]!.oid);

export function countsOf(rows: readonly RebaseRow[]): Record<RebaseRowAction, number> {
  const counts: Record<RebaseRowAction, number> = { pick: 0, reword: 0, edit: 0, squash: 0, fixup: 0, "fixup-c": 0, drop: 0 };
  for (const row of rows) counts[row.action]++;
  return counts;
}

// Data-model §4 `todo`: one line per row, LF.
export const todoText = (rows: readonly RebaseRow[]): string => rows.map((row) => `${row.action === "fixup-c" ? "fixup -C" : row.action} ${row.oid}\n`).join("");

// Data-model §4 `commands/<ID>`: the command word of each changed row in Rebase merges mode.
export const commandsOf = (rows: readonly RebaseRow[]): Map<string, string> => new Map(rows.filter((row) => row.action !== "pick").map((row) => [row.oid, row.action]));

export interface ReviewInput {
  rows: readonly RebaseRow[];
  messages: readonly { oid: string; text: string }[];
  rebaseMerges: boolean;
  confirmPublished: boolean;
}

// Plan.md D4 "Observe": the first failed rule in data-model §6 order, or null. `COMMIT_ENCODING_UNSUPPORTED` is a response code, not a reason.
export function reviewRule(range: RebaseRange, p: ReviewInput): WorkbenchUnavailableReason | "COMMIT_ENCODING_UNSUPPORTED" | null {
  const { rows, messages } = p;
  const commits = range.commits;
  const ids = new Set(commits.map((c) => c.oid));
  if (rows.length !== commits.length || new Set(rows.map((r) => r.oid)).size !== rows.length || !rows.every((r) => ids.has(r.oid))) return "rows-mismatch";
  if (range.merges > 0 && !p.rebaseMerges) return "merges-present";
  if (p.rebaseMerges) {
    const fixed = rows.some((row, i) => row.oid !== commits[i]!.oid || !MERGES_ACTIONS.has(row.action) || (commits[i]!.parents.length > 1 && row.action !== "pick"));
    if (fixed) return "merges-rules";
  } else if (foldsFirst(rows)) return "fold-first";
  if (nothingToChange(rows, commits)) return "nothing-to-change";
  const keys = p.rebaseMerges ? rows.filter((row) => row.action === "reword").map((row) => row.oid) : messageKeys(rows);
  const sent = new Set(messages.map((m) => m.oid));
  if (messages.length !== keys.length || sent.size !== keys.length || !keys.every((key) => sent.has(key))) return "message-keys";
  const byId = new Map(commits.map((c) => [c.oid, c]));
  const needed = (p.rebaseMerges ? keys : groupsOf(rows).flatMap((g) => (g.squash ? [g.head, ...g.folds] : rows[g.head]!.action === "reword" ? [g.head] : []).map((i) => rows[i]!.oid))).map((oid) => byId.get(oid)!);
  if (needed.some((c) => c.messageCut)) return "message-cut";
  if (needed.some((c) => c.encodingUnsupported)) return "COMMIT_ENCODING_UNSUPPORTED";
  if (messages.some((m) => BLANK.test(m.text))) return "message-empty";
  if (range.published.count > 0 && !p.confirmPublished) return "published-unconfirmed";
  if (!range.clean) return "dirty-tree";
  return null;
}

// Git's `commit_subject_length` (commit.c): the subject ends at the first line of only `GIT_SPACE` characters (pretty.c `is_blank_line`).
function withoutSubject(message: string): string {
  for (let at = 0; at < message.length; ) {
    const end = message.indexOf("\n", at);
    const next = end < 0 ? message.length : end + 1;
    if (BLANK.test(message.slice(at, next))) return message.slice(at);
    at = next;
  }
  return "";
}
const FIXUPISH = /^(squash|fixup|amend)!/;

// Git `stripspace` without comment removal: trailing `GIT_SPACE` characters of each line go, runs of empty lines become one, and the text ends with one LF.
export function stripspace(text: string): string {
  const lines = text.split("\n").map((line) => line.replace(/[ \t\r]+$/, ""));
  const out: string[] = [];
  for (const line of lines) {
    if (line === "" && (out.length === 0 || out.at(-1) === "")) continue;
    out.push(line);
  }
  while (out.at(-1) === "") out.pop();
  return out.length === 0 ? "" : `${out.join("\n")}\n`;
}

// Research.md R7: the group message prefill, compared after `git stripspace --strip-comments`. `messageOf` gives the full message of a row.
export function groupMessage(rows: readonly RebaseRow[], group: Group, messageOf: (oid: string) => string): string {
  const parts = [messageOf(rows[group.head]!.oid)];
  let seenSquash = false;
  for (const i of group.folds) {
    const row = rows[i]!;
    if (row.action === "fixup") continue;
    const message = messageOf(row.oid);
    const drop = message.startsWith("amend!") || (FIXUPISH.test(message) && (row.action === "squash" || seenSquash));
    const text = drop ? withoutSubject(message) : message;
    if (row.action === "fixup-c" && !seenSquash) parts.splice(0, parts.length, text);
    else parts.push(text);
    if (row.action === "squash") seenSquash = true;
  }
  return stripspace(parts.join("\n\n"));
}
