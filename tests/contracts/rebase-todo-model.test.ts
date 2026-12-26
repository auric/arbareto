// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T008: the pure editor model (feature 023 plan.md D3, data-model §1, §3, §6; research.md R4 and R7).
// The group message cases are the P11 classes. P11 matched this rule against Git's editor file after `git stripspace --strip-comments`.

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import type { RebaseRange } from "../../src/contracts/envelope";
import { commandsOf, countsOf, foldsFirst, groupMessage, groupsOf, messageKeys, nothingToChange, reviewRule, stripspace, todoText, type RebaseRow } from "../../src/contracts/rebase-todo";

printOrigin("../../src/contracts/rebase-todo.ts", import.meta.dir);

const ID = (n: number) => n.toString(16).padStart(40, "0");
const [A, B, C, D, E] = [1, 2, 3, 4, 5].map(ID) as [string, string, string, string, string];
const rows = (...items: [string, RebaseRow["action"]][]): RebaseRow[] => items.map(([oid, action]) => ({ oid, action }));
const commit = (oid: string, extra: Partial<RebaseRange["commits"][number]> = {}) => ({ oid, parents: [ID(99)], title: oid, author: { name: "n", email: "e" }, message: `${oid}\n`, messageCut: false, invalidUtf8: false, ...extra });
const range = (fields: Partial<RebaseRange> = {}): RebaseRange => ({
  head: { branch: "refs/heads/main", oid: C },
  base: ID(99),
  commits: [commit(A), commit(B), commit(C)],
  merges: 0,
  published: { count: 0, ids: [] },
  forceNote: null,
  otherBranches: [],
  clean: true,
  autoSquash: null,
  autosquashOrder: [A, B, C].map((oid) => ({ oid, action: "pick" as const })),
  digest: "d".repeat(64),
  ...fields,
});
const input = (r: RebaseRow[], messages: { oid: string; text: string }[] = [], extra: { rebaseMerges?: boolean; confirmPublished?: boolean } = {}) => ({ rows: r, messages, rebaseMerges: false, confirmPublished: false, ...extra });

describe("groups", () => {
  test("a Drop inside a run of folds ends no group", () => {
    expect(groupsOf(rows([A, "pick"], [B, "fixup"], [C, "drop"], [D, "fixup"], [E, "pick"]))).toEqual([
      { head: 0, folds: [1, 3], end: 3, squash: false },
      { head: 4, folds: [], end: 4, squash: false },
    ]);
    expect(groupsOf(rows([A, "reword"], [B, "squash"], [C, "fixup-c"]))).toEqual([{ head: 0, folds: [1, 2], end: 2, squash: true }]);
  });

  test("the first row that is not Drop must not fold (research.md R4, P4)", () => {
    expect(foldsFirst(rows([A, "drop"], [B, "squash"], [C, "pick"]))).toBe(true);
    expect(foldsFirst(rows([A, "fixup-c"], [B, "pick"]))).toBe(true);
    expect(foldsFirst(rows([A, "drop"], [B, "pick"], [C, "squash"]))).toBe(false);
    expect(foldsFirst(rows([A, "drop"], [B, "drop"]))).toBe(false);
  });

  test("message keys: a Reword outside a squash group, and the end of each squash group", () => {
    expect(messageKeys(rows([A, "reword"], [B, "pick"]))).toEqual([A]);
    expect(messageKeys(rows([A, "reword"], [B, "squash"], [C, "pick"]))).toEqual([B]);
    expect(messageKeys(rows([A, "reword"], [B, "fixup"]))).toEqual([A]);
    expect(messageKeys(rows([A, "pick"], [B, "squash"], [C, "drop"], [D, "fixup"]))).toEqual([D]);
    expect(messageKeys(rows([A, "pick"], [B, "fixup-c"]))).toEqual([]);
  });
});

describe("todo text and counts", () => {
  test("one line per row, `fixup -C` for fixup-c", () => {
    expect(todoText(rows([A, "pick"], [B, "fixup-c"], [C, "drop"], [D, "edit"]))).toBe(`pick ${A}\nfixup -C ${B}\ndrop ${C}\nedit ${D}\n`);
  });

  test("the summary counts and the merges commands", () => {
    const r = rows([A, "pick"], [B, "reword"], [C, "drop"]);
    expect(countsOf(r)).toEqual({ pick: 1, reword: 1, edit: 0, squash: 0, fixup: 0, "fixup-c": 0, drop: 1 });
    expect([...commandsOf(r)]).toEqual([
      [B, "reword"],
      [C, "drop"],
    ]);
  });

  test("nothing to change: every row Pick in the commit order", () => {
    const commits = range().commits;
    expect(nothingToChange(rows([A, "pick"], [B, "pick"], [C, "pick"]), commits)).toBe(true);
    expect(nothingToChange(rows([B, "pick"], [A, "pick"], [C, "pick"]), commits)).toBe(false);
  });
});

describe("review rules (data-model §6)", () => {
  const base = rows([A, "pick"], [B, "drop"], [C, "pick"]);

  test("a valid list passes", () => {
    expect(reviewRule(range(), input(base))).toBeNull();
  });

  test("rows-mismatch: a missing, a foreign, or a repeated row", () => {
    expect(reviewRule(range(), input(rows([A, "pick"], [C, "drop"])))).toBe("rows-mismatch");
    expect(reviewRule(range(), input(rows([A, "pick"], [B, "drop"], [D, "pick"])))).toBe("rows-mismatch");
    expect(reviewRule(range(), input(rows([A, "pick"], [A, "drop"], [C, "pick"])))).toBe("rows-mismatch");
  });

  test("fold-first, nothing-to-change, and the message rules", () => {
    expect(reviewRule(range(), input(rows([A, "drop"], [B, "squash"], [C, "pick"])))).toBe("fold-first");
    expect(reviewRule(range(), input(rows([A, "pick"], [B, "pick"], [C, "pick"])))).toBe("nothing-to-change");
    expect(reviewRule(range(), input(rows([A, "reword"], [B, "pick"], [C, "pick"])))).toBe("message-keys");
    expect(reviewRule(range(), input(rows([A, "reword"], [B, "pick"], [C, "pick"]), [{ oid: B, text: "x" }]))).toBe("message-keys");
    // Review finding 5: a repeated key leaves the text open.
    expect(reviewRule(range(), input(rows([A, "reword"], [B, "pick"], [C, "pick"]), [{ oid: A, text: "x" }, { oid: A, text: "y" }]))).toBe("message-keys");
    expect(reviewRule(range(), input(rows([A, "reword"], [B, "pick"], [C, "pick"]), [{ oid: A, text: " \r\n\t" }]))).toBe("message-empty");
    expect(reviewRule(range(), input(rows([A, "reword"], [B, "pick"], [C, "pick"]), [{ oid: A, text: " " }]))).toBeNull();
    const cut = range({ commits: [commit(A), commit(B, { messageCut: true }), commit(C)] });
    expect(reviewRule(cut, input(rows([A, "pick"], [B, "squash"], [C, "pick"]), [{ oid: B, text: "x" }]))).toBe("message-cut");
    expect(reviewRule(cut, input(rows([A, "pick"], [B, "fixup"], [C, "drop"])))).toBeNull();
    // T067: only a message that Arbareto writes needs exact UTF-8.
    const other = range({ commits: [commit(A), commit(B, { encodingUnsupported: true }), commit(C)] });
    expect(reviewRule(other, input(rows([A, "pick"], [B, "reword"], [C, "pick"]), [{ oid: B, text: "x" }]))).toBe("COMMIT_ENCODING_UNSUPPORTED");
    expect(reviewRule(other, input(rows([A, "pick"], [B, "squash"], [C, "pick"]), [{ oid: B, text: "x" }]))).toBe("COMMIT_ENCODING_UNSUPPORTED");
    expect(reviewRule(other, input(rows([A, "pick"], [B, "reword"], [C, "pick"]), [{ oid: B, text: "x" }], { rebaseMerges: true }))).toBe("COMMIT_ENCODING_UNSUPPORTED");
    expect(reviewRule(other, input(rows([A, "reword"], [B, "pick"], [C, "pick"]), [{ oid: A, text: "x" }]))).toBeNull();
    for (const action of ["edit", "fixup", "fixup-c", "drop"] as const) expect(reviewRule(other, input(rows([A, "pick"], [B, action], [C, "pick"])))).toBeNull();
  });

  test("merges-present and merges-rules", () => {
    const merged = range({ merges: 1, commits: [commit(A), commit(B, { parents: [A, ID(98)] }), commit(C)] });
    expect(reviewRule(merged, input(base))).toBe("merges-present");
    const merges = { rebaseMerges: true };
    expect(reviewRule(merged, input(rows([A, "reword"], [B, "pick"], [C, "drop"]), [{ oid: A, text: "x" }], merges))).toBeNull();
    expect(reviewRule(merged, input(rows([C, "pick"], [B, "pick"], [A, "drop"]), [], merges))).toBe("merges-rules");
    expect(reviewRule(merged, input(rows([A, "pick"], [B, "drop"], [C, "pick"]), [], merges))).toBe("merges-rules");
    expect(reviewRule(merged, input(rows([A, "pick"], [B, "pick"], [C, "fixup"]), [], merges))).toBe("merges-rules");
  });

  test("published-unconfirmed and dirty-tree", () => {
    expect(reviewRule(range({ published: { count: 1, ids: [A] } }), input(base))).toBe("published-unconfirmed");
    expect(reviewRule(range({ published: { count: 1, ids: [A] } }), input(base, [], { confirmPublished: true }))).toBeNull();
    expect(reviewRule(range({ clean: false }), input(base))).toBe("dirty-tree");
  });
});

describe("group message prefill (research.md R7)", () => {
  const messages: Record<string, string> = {};
  const of = (oid: string) => messages[oid]!;
  const prefill = (r: RebaseRow[], text: Record<string, string>) => {
    Object.assign(messages, text);
    return groupMessage(r, groupsOf(r)[0]!, of);
  };

  test("Squash only", () => {
    expect(prefill(rows([A, "pick"], [B, "squash"]), { [A]: "A\n\nbody A\n", [B]: "B\n" })).toBe("A\n\nbody A\n\nB\n");
  });

  test("Fixup then Squash: a Fixup adds nothing", () => {
    expect(prefill(rows([A, "pick"], [B, "fixup"], [C, "squash"]), { [A]: "A\n", [B]: "B\n", [C]: "C\n" })).toBe("A\n\nC\n");
  });

  test("`fixup -C` before a Squash replaces the text before it", () => {
    expect(prefill(rows([A, "pick"], [B, "fixup-c"], [C, "squash"]), { [A]: "A\n", [B]: "B new\n", [C]: "C\n" })).toBe("B new\n\nC\n");
  });

  test("`fixup -C` after a Squash adds like a Squash", () => {
    expect(prefill(rows([A, "pick"], [B, "squash"], [C, "fixup-c"]), { [A]: "A\n", [B]: "B\n", [C]: "C\n" })).toBe("A\n\nB\n\nC\n");
  });

  test("an `amend!` message loses its subject paragraph", () => {
    expect(prefill(rows([A, "pick"], [B, "fixup-c"], [C, "squash"]), { [A]: "A\n", [B]: "amend! A\n\nnew A\n", [C]: "C\n" })).toBe("new A\n\nC\n");
  });

  // Probe in local scratch: Git's editor file for this group is "body\n\nC\n" after `git stripspace --strip-comments`.
  test("the subject ends at a line of only white space (commit.c `commit_subject_length`)", () => {
    expect(prefill(rows([A, "pick"], [B, "fixup-c"], [C, "squash"]), { [A]: "A\n", [B]: "amend! A\n  \nbody\n", [C]: "C\n" })).toBe("body\n\nC\n");
    expect(prefill(rows([A, "pick"], [B, "squash"]), { [A]: "A\n", [B]: "squash! A\nsecond\n\t\r\nrest\n" })).toBe("A\n\nrest\n");
  });

  test("`squash!` and `fixup!` messages lose the subject as a Squash or after a Squash", () => {
    expect(prefill(rows([A, "pick"], [B, "squash"]), { [A]: "A\n", [B]: "squash! A\n\nextra\n" })).toBe("A\n\nextra\n");
    expect(prefill(rows([A, "pick"], [B, "squash"]), { [A]: "A\n", [B]: "fixup! A\n\nmore\n" })).toBe("A\n\nmore\n");
    expect(prefill(rows([A, "pick"], [B, "squash"], [C, "fixup-c"]), { [A]: "A\n", [B]: "B\n", [C]: "fixup! A\n\nz\n" })).toBe("A\n\nB\n\nz\n");
    expect(prefill(rows([A, "pick"], [B, "fixup-c"], [C, "squash"]), { [A]: "A\n", [B]: "squash! A\n\nq\n", [C]: "C\n" })).toBe("squash! A\n\nq\n\nC\n");
  });

  test("a Drop inside the group adds nothing", () => {
    expect(prefill(rows([A, "pick"], [B, "squash"], [C, "drop"], [D, "squash"]), { [A]: "A\n", [B]: "B\n", [D]: "D\n" })).toBe("A\n\nB\n\nD\n");
  });

  test("stripspace drops trailing white space and repeated empty lines", () => {
    expect(stripspace("a  \n\n\n b\t\n\n")).toBe("a\n\n b\n");
    expect(stripspace("\n\n")).toBe("");
    // Git's `isspace` holds no form feed and no vertical tab (git-compat-util.h `GIT_SPACE`).
    expect(stripspace("a\f\nb\v\n")).toBe("a\f\nb\v\n");
  });
});
