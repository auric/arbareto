// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { describe, expect, test } from "bun:test";
import { ReadStashesResult } from "../../src/contracts/envelope";
import { REFLOG_SCAN_ENTRIES } from "../../src/contracts/limits";
import * as wb from "../../src/git-service/workbench-commands";
import * as parsers from "../../src/git-service/workbench-parsers";
import { printOrigin } from "../origin";

printOrigin("../../src/git-service/workbench-parsers.ts", import.meta.dir);
printOrigin("../../src/git-service/workbench-commands.ts", import.meta.dir);

// Feature 015 data-model §1, §2, research.md R2, R6, and plan.md D3, D4, D6, D9 (T027).

const bytes = (text: string): Uint8Array => Buffer.from(text, "latin1");
const utf8 = (text: string): string => Buffer.from(text, "utf8").toString("latin1");
const L = "--no-lazy-fetch";
const R = [L, "--no-optional-locks", "--literal-pathspecs"];
const W = "a".repeat(40);
const H = "b".repeat(40);
const I = "c".repeat(40);
const U = "d".repeat(40);
const W2 = "e".repeat(64);
const H2 = "f".repeat(64);

// The 8 fields of the plan.md D3 format: %H, %gD, %gd, %gs, %ct, %P, %an, %ae. Each record ends with NUL.
const rec = (oid: string, gD: string, gd: string, gs: string, ct: string, parents: string, an: string, ae: string) => `${oid}\0${gD}\0${gd}\0${gs}\0${ct}\0${parents}\0${an}\0${ae}\0`;
const at = (n: number, oid = W) => rec(oid, `refs/stash@{${n}}`, `stash@{${n}}`, `WIP on main: ${n}`, "1764806400", `${H} ${I}`, "A U Thor", "a@example.com");
const list = (text: string, format: "sha1" | "sha256" = "sha1") => parsers.parseStashList(bytes(text), format);

describe("parseStashList (data-model §1 and §2)", () => {
  test("entries in reflog order with every field", () => {
    const out = list(rec(W, "refs/stash@{0}", "stash@{0}", "On main: two", "1764806401", `${H} ${I} ${U}`, "A U Thor", "a@example.com") + rec(H, "refs/stash@{1}", "stash@{1}", "WIP on main: one", "1764806400", `${H} ${I}`, "B", "b@example.com"));
    expect(out).toEqual({
      entries: [
        { oid: W, position: 0, selector: "stash@{0}", message: "On main: two", invalidUtf8: false, time: 1764806401, parents: [H, I, U], author: { name: "A U Thor", email: "a@example.com" } },
        { oid: H, position: 1, selector: "stash@{1}", message: "WIP on main: one", invalidUtf8: false, time: 1764806400, parents: [H, I], author: { name: "B", email: "b@example.com" } },
      ],
      complete: true,
    });
  });

  test("the result fits the ReadStashesResult contract", () => {
    const out = list(at(0) + at(1));
    const views = { working: crypto.randomUUID(), staged: crypto.randomUUID(), untracked: crypto.randomUUID() };
    expect(ReadStashesResult.safeParse({ ...out, views }).success).toBe(true);
  });

  test("empty output gives an empty complete list", () => expect(list("")).toEqual({ entries: [], complete: true }));

  // Research.md R2: `log -g` skips a record with a missing W object, so the record ordinal differs from `%gD`.
  test("the position comes from %gD, not from the record ordinal", () => {
    expect(list(at(0) + at(2, H))!.entries.map((e) => [e.oid, e.position])).toEqual([
      [W, 0],
      [H, 2],
    ]);
  });

  // Research.md R6 (d) and (e): `%gd` stays `stash@{n}`. The parser keeps it as Git prints it.
  test("the selector is the %gd text as Git prints it", () => {
    expect(list(rec(W, "refs/stash@{3}", "stash@{3}", "m", "1", `${H} ${I}`, "n", "e"))!.entries[0]!.selector).toBe("stash@{3}");
    expect(list(rec(W, "refs/stash@{0}", "refs/stash@{0}", "m", "1", `${H} ${I}`, "n", "e"))!.entries[0]!.selector).toBe("refs/stash@{0}");
  });

  test("SHA-256 object IDs", () => {
    expect(list(rec(W2, "refs/stash@{0}", "stash@{0}", "m", "0", `${H2} ${W2}`, "n", "e"), "sha256")!.entries[0]).toMatchObject({ oid: W2, time: 0, parents: [H2, W2] });
  });

  // Data-model §1: fewer than 2 parents is not stash-like, and the entry stays listed.
  test("no parent and one parent stay entries", () => {
    expect(list(rec(W, "refs/stash@{0}", "stash@{0}", "m", "1", "", "n", "e") + rec(H, "refs/stash@{1}", "stash@{1}", "m", "1", H, "n", "e"))!.entries.map((e) => e.parents)).toEqual([[], [H]]);
  });

  test("an empty message, name, and email stay valid", () => {
    expect(list(rec(W, "refs/stash@{0}", "stash@{0}", "", "1", `${H} ${I}`, "", ""))!.entries[0]).toMatchObject({ message: "", author: { name: "", email: "" }, invalidUtf8: false });
  });

  test("valid UTF-8 text stays exact", () => {
    expect(list(rec(W, "refs/stash@{0}", "stash@{0}", utf8("On main: ü ✓"), "1", `${H} ${I}`, utf8("Jürgen"), "e"))!.entries[0]).toMatchObject({ message: "On main: ü ✓", author: { name: "Jürgen" }, invalidUtf8: false });
  });

  // Research.md R6 (b): Git passes the stored bytes through, so `%gs` can hold invalid UTF-8.
  for (const field of ["gs", "gd", "an", "ae"] as const) {
    test(`invalid UTF-8 in %${field} gives the replacement form and invalidUtf8`, () => {
      const bad = "\xff\x01bad";
      const entry = list(rec(W, "refs/stash@{0}", field === "gd" ? bad : "stash@{0}", field === "gs" ? bad : "m", "1", `${H} ${I}`, field === "an" ? bad : "n", field === "ae" ? bad : "e"))!.entries[0]!;
      const text = { gs: entry.message, gd: entry.selector, an: entry.author.name, ae: entry.author.email }[field];
      expect(text).toBe("�\x01bad");
      expect(entry.invalidUtf8).toBe(true);
    });
  }

  // Research.md R6 (c): the read asks for REFLOG_SCAN_ENTRIES + 1 records.
  test("10,000 records give a complete list", () => {
    const out = list(Array.from({ length: REFLOG_SCAN_ENTRIES }, (_, n) => at(n)).join(""));
    expect(out?.entries.length).toBe(REFLOG_SCAN_ENTRIES);
    expect(out?.complete).toBe(true);
  });
  test("the 10,001st record gives 10,000 entries and complete false", () => {
    const out = list(Array.from({ length: REFLOG_SCAN_ENTRIES + 1 }, (_, n) => at(n)).join(""));
    expect(out?.entries.length).toBe(REFLOG_SCAN_ENTRIES);
    expect(out?.complete).toBe(false);
    expect(out?.entries.at(-1)?.position).toBe(REFLOG_SCAN_ENTRIES - 1);
  });
  test("a malformed 10,001st record gives MALFORMED_GIT_OUTPUT", () => {
    expect(list(Array.from({ length: REFLOG_SCAN_ENTRIES }, (_, n) => at(n)).join("") + rec("x", `refs/stash@{${REFLOG_SCAN_ENTRIES}}`, "s", "m", "1", "", "n", "e"))).toBeNull();
  });
  test("more records than the read asks for give MALFORMED_GIT_OUTPUT", () => {
    expect(list(Array.from({ length: REFLOG_SCAN_ENTRIES + 2 }, (_, n) => at(n)).join(""))).toBeNull();
  });

  const good = at(0);
  const refused: [string, string, ("sha1" | "sha256")?][] = [
    ["no NUL at the end", good.slice(0, -1)],
    ["LF at the end", `${good.slice(0, -1)}\n`],
    ["7 fields", `${W}\0refs/stash@{0}\0stash@{0}\0m\0 1\0${H} ${I}\0n\0`],
    ["9 fields", `${good}x\0`],
    ["a short OID", rec(W.slice(1), "refs/stash@{0}", "stash@{0}", "m", "1", `${H} ${I}`, "n", "e")],
    ["an uppercase OID", rec(W.toUpperCase(), "refs/stash@{0}", "stash@{0}", "m", "1", `${H} ${I}`, "n", "e")],
    ["a SHA-1 OID in a SHA-256 repository", good, "sha256"],
    ["a short parent", rec(W, "refs/stash@{0}", "stash@{0}", "m", "1", `${H} ${I.slice(1)}`, "n", "e")],
    ["two spaces between parents", rec(W, "refs/stash@{0}", "stash@{0}", "m", "1", `${H}  ${I}`, "n", "e")],
    ["a space after the parents", rec(W, "refs/stash@{0}", "stash@{0}", "m", "1", `${H} ${I} `, "n", "e")],
    ["an empty time", rec(W, "refs/stash@{0}", "stash@{0}", "m", "", `${H} ${I}`, "n", "e")],
    ["a negative time", rec(W, "refs/stash@{0}", "stash@{0}", "m", "-1", `${H} ${I}`, "n", "e")],
    ["a time with a leading zero", rec(W, "refs/stash@{0}", "stash@{0}", "m", "01", `${H} ${I}`, "n", "e")],
    ["a time with a space", rec(W, "refs/stash@{0}", "stash@{0}", "m", " 1", `${H} ${I}`, "n", "e")],
    ["a fractional time", rec(W, "refs/stash@{0}", "stash@{0}", "m", "1.5", `${H} ${I}`, "n", "e")],
    ["an unsafe time", rec(W, "refs/stash@{0}", "stash@{0}", "m", "9007199254740993", `${H} ${I}`, "n", "e")],
    ["%gD as the short form", rec(W, "stash@{0}", "stash@{0}", "m", "1", `${H} ${I}`, "n", "e")],
    ["%gD with a leading zero", rec(W, "refs/stash@{01}", "stash@{1}", "m", "1", `${H} ${I}`, "n", "e")],
    ["%gD with a negative number", rec(W, "refs/stash@{-1}", "stash@{0}", "m", "1", `${H} ${I}`, "n", "e")],
    ["%gD with a date", rec(W, "refs/stash@{2026-12-04 10:00:00 +0100}", "stash@{0}", "m", "1", `${H} ${I}`, "n", "e")],
    ["%gD of another ref", rec(W, "refs/heads/stash@{0}", "stash@{0}", "m", "1", `${H} ${I}`, "n", "e")],
    ["%gD with an unsafe number", rec(W, "refs/stash@{9007199254740993}", "stash@{0}", "m", "1", `${H} ${I}`, "n", "e")],
    ["%gD with text after it", rec(W, "refs/stash@{0} ", "stash@{0}", "m", "1", `${H} ${I}`, "n", "e")],
    ["an empty %gD", rec(W, "", "stash@{0}", "m", "1", `${H} ${I}`, "n", "e")],
    // The contract gives `selector` at least one character.
    ["an empty %gd", rec(W, "refs/stash@{0}", "", "m", "1", `${H} ${I}`, "n", "e")],
  ];
  for (const [name, output, format] of refused) {
    test(`${name} gives MALFORMED_GIT_OUTPUT`, () => expect(list(output, format)).toBeNull());
  }
});

describe("parseStashHeads (plan.md D4, 0.1.8, user decision 2026-12-11)", () => {
  const heads = (text: string, format: "sha1" | "sha256" = "sha1") => parsers.parseStashHeads(bytes(text), format);
  test("each record gives the object ID and the %gd text; an empty output gives no record", () => {
    expect(heads("")).toEqual([]);
    expect(heads(`${W}\0refs/stash@{0}\0stash@{0}\0${H}\0refs/stash@{1}\0stash@{1}\0`)).toEqual([
      { oid: W, selector: "stash@{0}" },
      { oid: H, selector: "stash@{1}" },
    ]);
    // Research.md R2: a skipped record makes the %gD number differ from the record ordinal. The parser keeps Git's text.
    expect(heads(`${W}\0refs/stash@{3}\0stash@{3}\0`)).toEqual([{ oid: W, selector: "stash@{3}" }]);
    expect(heads(`${W2}\0refs/stash@{0}\0stash@{0}\0`, "sha256")).toEqual([{ oid: W2, selector: "stash@{0}" }]);
  });
  test("a missing NUL end, another field count, a bad object ID, a %gD outside the index form, or an empty %gd is malformed", () => {
    expect(heads(`${W}\0refs/stash@{0}\0stash@{0}`)).toBeNull();
    expect(heads(`${W}\0refs/stash@{0}\0`)).toBeNull();
    expect(heads(`${W}\0refs/stash@{0}\0stash@{0}\0${H}\0`)).toBeNull();
    expect(heads(`${W2}\0refs/stash@{0}\0stash@{0}\0`)).toBeNull();
    // Git-log(1) -g: `--date` gives the timestamp form. The read passes no `--date`, so that form is malformed.
    expect(heads(`${W}\0refs/stash@{2026-12-11 10:00:00 +0100}\0stash@{2026-12-11 10:00:00 +0100}\0`)).toBeNull();
    expect(heads(`${W}\0refs/stash@{01}\0stash@{01}\0`)).toBeNull();
    expect(heads(`${W}\0stash@{0}\0stash@{0}\0`)).toBeNull();
    expect(heads(`${W}\0refs/stash@{0}\0\0`)).toBeNull();
  });
});

describe("statusCounts with submodule, staged, and untracked records (plan.md D4 step 2)", () => {
  const counts = (text: string, untracked = true) => parsers.statusCounts(bytes(text), "sha1", untracked);
  const ordinary = (xy: string, sub = "N...", mode = "100644", path = "f.txt") => `1 ${xy} ${sub} ${mode} ${mode} ${mode} ${W} ${W} ${path}`;
  const renamed = `2 R. N... 100644 100644 100644 ${W} ${W} R100 new name.txt\0old name.txt`;
  const unmerged = `u UU N... 100644 100644 100644 100644 ${W} ${H} ${W} u.txt`;

  test("empty output counts nothing", () => expect(counts("")).toEqual({ records: 0, unmerged: 0, untracked: 0, outOfScope: 0, submodules: 0, staged: 0 }));

  test("each kind of record", () => {
    const out = [ordinary(".M"), ordinary("M."), ordinary("A.", "N...", "100644", "a b.txt"), renamed, unmerged, ordinary(".M", "SC..", "160000", "sub"), ordinary("M.", "S...", "160000", "sub2"), "? new.txt", "? dir/n.txt"].join("\0") + "\0";
    // `staged` counts every record with `X` other than `.`, a staged gitlink included (plan.md D4 step 4).
    expect(counts(out)).toEqual({ records: 7, unmerged: 1, untracked: 2, outOfScope: 2, submodules: 2, staged: 5 });
  });

  // Plan.md D4 step 4 and research.md R4e: the modes `<mH> <mI> <mW>` decide, not the `<sub>` letter.
  const modes = (xy: string, sub: string, mH: string, mI: string, mW: string) => `1 ${xy} ${sub} ${mH} ${mI} ${mW} ${W} ${W} p\0`;
  const scopes: [string, string, { outOfScope: number; submodules: number; staged: number }][] = [
    ["a nested repository in place of a tracked file (R4b, P5) is in scope", modes(".T", "SC..", "100644", "100644", "160000"), { outOfScope: 0, submodules: 0, staged: 0 }],
    ["a gitlink folder replaced by a file (P2) is out of scope and no submodule record", modes(".T", "S...", "160000", "160000", "100644"), { outOfScope: 1, submodules: 0, staged: 0 }],
    ["a deleted gitlink folder (P3) is out of scope and no submodule record", modes(".D", "S...", "160000", "160000", "000000"), { outOfScope: 1, submodules: 0, staged: 0 }],
    ["a file staged as a gitlink (P6) is in scope and staged", modes("T.", "S...", "100644", "160000", "160000"), { outOfScope: 0, submodules: 0, staged: 1 }],
    ["a staged gitlink (P8, P11) is out of scope, a submodule record, and staged", modes("M.", "S...", "160000", "160000", "160000"), { outOfScope: 1, submodules: 1, staged: 1 }],
  ];
  for (const [name, record, expected] of scopes) {
    test(name, () => expect(counts(record, false)).toEqual({ records: 1, unmerged: 0, untracked: 0, ...expected }));
  }

  test("headers before the entries count as no record", () => {
    expect(counts(`# stash 1\0${ordinary("M.")}\0`)).toEqual({ records: 1, unmerged: 0, untracked: 0, outOfScope: 0, submodules: 0, staged: 1 });
  });

  test("an untracked record without the untracked listing gives MALFORMED_GIT_OUTPUT", () => expect(counts("? new.txt\0", false)).toBeNull());
  test("a rename without its original path gives MALFORMED_GIT_OUTPUT", () => expect(counts(`${renamed.split("\0")[0]}\0`)).toBeNull());

  // Feature 004 callers keep their fields.
  test("parseTrackedStatus and parseWorktreeStatus keep their shapes", () => {
    const out = bytes(`${ordinary("M.")}\0${unmerged}\0? n.txt\0`);
    expect(parsers.parseTrackedStatus(bytes(`${ordinary("M.")}\0${unmerged}\0`), "sha1")).toEqual({ records: 2, unmerged: 1 });
    expect(parsers.parseWorktreeStatus(out, "sha1")).toEqual({ tracked: 2, untracked: 1 });
  });
});

describe("statusRecords (plan.md D6 outcome)", () => {
  const records = (text: string, untracked = true) => parsers.statusRecords(bytes(text), "sha1", untracked);
  const ordinary = `1 .M N... 100644 100644 100644 ${W} ${W} a b.txt`;
  const renamed = `2 R. N... 100644 100644 100644 ${W} ${W} R100 new name.txt`;
  const unmerged = `u UU N... 100644 100644 100644 100644 ${W} ${H} ${W} u.txt`;
  const name = utf8("ü.txt");

  test("each record keeps its kind, its path bytes, and its record bytes", () => {
    expect(records(`# branch.oid ${W}\0${ordinary}\0${renamed}\0old name.txt\0${unmerged}\0? ${name}\0`)).toEqual([
      { kind: "1", path: "a b.txt", record: ordinary },
      { kind: "2", path: "new name.txt", record: `${renamed}\0old name.txt` },
      { kind: "u", path: "u.txt", record: unmerged },
      { kind: "?", path: name, record: `? ${name}` },
    ]);
  });

  test("empty output gives no record", () => expect(records("")).toEqual([]));

  const refused: [string, string, boolean?][] = [
    ["no NUL at the end", ordinary],
    ["a rename without its original path", `${renamed}\0`],
    ["an untracked record without the untracked listing", "? n.txt\0", false],
    ["a header after an entry", `${ordinary}\0# stash 1\0`],
    ["a record without a path", `1 .M N... 100644 100644 100644 ${W} ${W} \0`],
  ];
  for (const [label, output, untracked] of refused) {
    test(`${label} gives MALFORMED_GIT_OUTPUT`, () => expect(records(output, untracked ?? true)).toBeNull());
  }
});

describe("stash argv (plan.md D3, D4, D6, D9)", () => {
  test("stash list read", () => {
    expect(wb.stashListArgs()).toEqual([...R, "--no-replace-objects", "log", "-g", "-z", "--no-show-signature", "--format=%H%x00%gD%x00%gd%x00%gs%x00%ct%x00%P%x00%an%x00%ae", "-n", String(REFLOG_SCAN_ENTRIES + 1), "refs/stash", "--"]);
  });

  const P = [L, "-c", "submodule.recurse=false", "stash", "push", "--quiet"];
  const create: [string, Parameters<typeof wb.stashCreateArgs>[0], string[]][] = [
    ["default", { message: null, includeUntracked: false, keepIndex: false, staged: false }, [...P, "--no-keep-index"]],
    ["untracked and keep index", { message: "m", includeUntracked: true, keepIndex: true, staged: false }, [...P, "--include-untracked", "--keep-index", "--message=m"]],
    ["staged", { message: null, includeUntracked: false, keepIndex: false, staged: true }, [...P, "--no-keep-index", "--staged"]],
    // Research.md R9: the message is one argv item, so a leading `-` stays message text.
    ["a message with a leading dash and LF", { message: "-x --include-untracked\nline", includeUntracked: false, keepIndex: false, staged: false }, [...P, "--no-keep-index", "--message=-x --include-untracked\nline"]],
  ];
  for (const [label, options, expected] of create) {
    test(`stash create, ${label}`, () => expect(wb.stashCreateArgs(options)).toEqual(expected));
  }
  test("stash create refuses a message with NUL", () => expect(() => wb.stashCreateArgs({ message: "a\0b", includeUntracked: false, keepIndex: false, staged: false })).toThrow(TypeError));

  test("stash apply by object ID", () => {
    expect(wb.stashApplyOidArgs(W, "sha1", true)).toEqual([L, "--no-replace-objects", "-c", "submodule.recurse=false", "stash", "apply", "--quiet", "--index", W]);
    expect(wb.stashApplyOidArgs(W2, "sha256", false)).toEqual([L, "--no-replace-objects", "-c", "submodule.recurse=false", "stash", "apply", "--quiet", W2]);
  });
  test("stash apply refuses a non-OID", () => {
    expect(() => wb.stashApplyOidArgs("stash@{0}", "sha1", true)).toThrow(TypeError);
    expect(() => wb.stashApplyOidArgs(W, "sha256", true)).toThrow(TypeError);
  });

  // T048: the plan.md D6 review reads.
  test("stash apply review reads", () => {
    expect(wb.stashTreesArgs()).toEqual([...R, "--no-replace-objects", "cat-file", "--batch-command", "-Z"]);
    expect(wb.stashObjectsArgs([W, I, U], H, "sha1")).toEqual([...R, "--no-replace-objects", "rev-list", "--objects", "--no-object-names", "--missing=print", W, I, U, "--not", H]);
    expect(wb.stashObjectsArgs([W2], H2, "sha256")).toEqual([...R, "--no-replace-objects", "rev-list", "--objects", "--no-object-names", "--missing=print", W2, "--not", H2]);
    // T083 (research.md R18 L5): the records keep the mode, the type, and the object ID of each U entry for the blob check.
    expect(wb.stashUntrackedArgs(U, "sha1")).toEqual([...R, "--no-replace-objects", "ls-tree", "-r", "-z", "--full-tree", U]);
    expect(wb.stashApplyStatusArgs()).toEqual([...R, "status", "--porcelain=v2", "-z", "--no-show-stash", "--untracked-files=all", "--ignore-submodules=dirty"]);
  });

  // T083: the research.md R18 M1 listings L2 and L3 of the blob check.
  test("stash blob check listings", () => {
    expect(wb.stashIndexArgs(H, "sha1")).toEqual([...R, "--no-replace-objects", "diff-index", "--cached", "-r", "-z", "--no-renames", "--raw", "--ignore-submodules=dirty", H, "--"]);
    expect(wb.stashIndexCommitArgs(I, "sha1")).toEqual([...R, "--no-replace-objects", "diff-tree", "--no-commit-id", "--diff-merges=first-parent", "-r", "-z", "--no-renames", "--raw", "--ignore-submodules=dirty", I]);
    expect(wb.stashIndexArgs(H2, "sha256")).toEqual([...R, "--no-replace-objects", "diff-index", "--cached", "-r", "-z", "--no-renames", "--raw", "--ignore-submodules=dirty", H2, "--"]);
    expect(() => wb.stashIndexArgs("HEAD", "sha1")).toThrow(TypeError);
    expect(() => wb.stashIndexCommitArgs(W2, "sha1")).toThrow(TypeError);
  });

  // T083: plan.md D4 step 2. `status.showStash` adds a `# stash <n>` header that the push changes (gitcli(7) `--no-` form).
  test("stash push status read", () => {
    expect(wb.stashStatusArgs(true)).toEqual([...R, "status", "--porcelain=v2", "-z", "--untracked-files=normal", "--ignore-submodules=dirty", "--no-show-stash"]);
    expect(wb.stashStatusArgs(false)).toEqual([...R, "status", "--porcelain=v2", "-z", "--untracked-files=no", "--ignore-submodules=dirty", "--no-show-stash"]);
  });
  test("stash apply review reads refuse a non-OID", () => {
    expect(() => wb.stashObjectsArgs(["--all"], H, "sha1")).toThrow(TypeError);
    expect(() => wb.stashObjectsArgs([W], "HEAD", "sha1")).toThrow(TypeError);
    expect(() => wb.stashUntrackedArgs(W2, "sha1")).toThrow(TypeError);
  });

  // T077: `--ignore-missing` drops a `W^3` that does not resolve (plan.md D9 step 2).
  test("only-reached read", () => expect(wb.onlyReachedArgs()).toEqual([...R, "rev-list", "--ignore-missing", "--topo-order", "-n", "1", "--stdin"]));
});
