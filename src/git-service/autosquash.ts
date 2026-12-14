// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 023 research.md R6: a port of Git's `todo_list_rearrange_squash` (sequencer.c) for a todo of `pick` rows.
// `key` holds the bytes of Git's `format_subject` text (`log --format=%s`), one byte per UTF-16 unit, because Git compares bytes.
// `names` maps each name that Git resolved to its commit ID.

import type { RebaseRowAction } from "../contracts/envelope";

const PREFIXES = ["fixup! ", "amend! ", "squash! "] as const;
// git-compat-util.h `GIT_SPACE`: Git's `isspace` holds only these four characters.
const SPACE = new Set([" ", "\t", "\n", "\r"]);

const skipFixupish = (text: string): string | null => {
  const prefix = PREFIXES.find((p) => text.startsWith(p));
  return prefix === undefined ? null : text.slice(prefix.length);
};

// The name after the repeated prefixes and their white space, or null for a title without a prefix.
export function fixupName(key: string): string | null {
  let rest = skipFixupish(key);
  if (rest === null) return null;
  for (;;) {
    let at = 0;
    while (at < rest.length && SPACE.has(rest[at]!)) at++;
    rest = rest.slice(at);
    const inner = skipFixupish(rest);
    if (inner === null) return rest;
    rest = inner;
  }
}

export function autosquash(rows: readonly { oid: string; key: string }[], names: ReadonlyMap<string, string>): { oid: string; action: RebaseRowAction }[] {
  const actions: RebaseRowAction[] = rows.map(() => "pick");
  const next: number[] = rows.map(() => -1);
  const tail: number[] = rows.map(() => -1);
  // The titles of earlier rows that matched no target. The first row of a title wins.
  const byTitle = new Map<string, number>();
  // Git records each row after its own match, so a name finds only an earlier row.
  const seen = new Map<string, number>();
  for (let i = 0; i < rows.length; i++) {
    const { oid, key } = rows[i]!;
    const name = fixupName(key);
    let target = -1;
    if (name !== null) {
      const exact = byTitle.get(name);
      if (exact !== undefined) target = exact;
      else {
        const resolved = name.includes(" ") ? undefined : names.get(name);
        target = resolved === undefined ? -1 : (seen.get(resolved) ?? -1);
        if (target < 0) target = rows.findIndex((row, j) => j < i && row.key.startsWith(name));
      }
    }
    if (target >= 0) {
      actions[i] = key.startsWith("fixup!") ? "fixup" : key.startsWith("amend!") ? "fixup-c" : "squash";
      const last = tail[target]! < 0 ? target : tail[target]!;
      next[i] = next[last]!;
      next[last] = i;
      tail[target] = i;
    } else if (!byTitle.has(key)) byTitle.set(key, i);
    seen.set(oid, i);
  }
  const order: { oid: string; action: RebaseRowAction }[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (actions[i] !== "pick") continue;
    for (let cur = i; cur >= 0; cur = next[cur]!) order.push({ oid: rows[cur]!.oid, action: actions[cur]! });
  }
  return order;
}
