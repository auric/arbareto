// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import type { FileFact } from "../../src/contracts/channel";
import { DISCARD_CHECK_PATHS } from "../../src/contracts/limits";
import { assumedOf, discardCandidates, ignoredFilesOf, ignoreRead, inTheWay, IN_THE_WAY_PATHS, nestedVerdict, sortFacts, untrackedOf, withoutCaseTwins } from "../../src/git-service/switch-check";

printOrigin("../../src/git-service/switch-check.ts", import.meta.dir);

// FR-011, plan.md D3, research.md R4, R21 F1, F7, and contract Δ3 `reviewWorkbench` `switch` (T011).
// The Git outputs follow the forms that Git 2.56.0.windows.2 printed for a fixture of the same shape.

const raw = (text: string): Uint8Array => Buffer.from(text, "latin1");
const utf8 = (text: string): string => Buffer.from(text, "utf8").toString("latin1");
const A = "a".repeat(40);
const Z = "0".repeat(40);
const GITLINK = "160000";

const FILE: FileFact = { kind: "file", size: 1, lastWrite: "1" };
const DIR: FileFact = { kind: "directory" };
const ABSENT: FileFact = { kind: "absent" };
const link = (component: number): FileFact => ({ kind: "link", component, tag: "symlink", target: "t", relative: true });

// git-diff(1) "Raw output format" with `-z`: `:<src mode> <dst mode> <src oid> <dst oid> <status>` NUL path NUL. The dst side is the target.
const rec = (status: string, path: string, dst = status === "D" ? "000000" : "100644", src = status === "A" ? "000000" : "100644") => `:${src} ${dst} ${Z} ${A} ${status}\0${path}\0`;
const DIFF_TREE = [rec("M", "a.txt"), rec("A", "dir/x.txt"), rec("D", "gone.txt"), rec("A", "new.txt"), rec("A", "deep/er/y.txt"), rec("T", "swap")].join("");
const stage0 = (...paths: string[]) => raw(paths.map((p) => `100644 ${A} 0\t${p}\0`).join(""));

describe("discard candidates (research.md R4)", () => {
  test("A, M, and T paths with each leading folder, and D paths", () => {
    const c = discardCandidates(raw(DIFF_TREE), "sha1");
    if (typeof c === "string") throw new Error(c);
    expect(c.paths).toEqual(["a.txt", "dir/x.txt", "dir", "gone.txt", "new.txt", "deep/er/y.txt", "deep", "deep/er", "swap"]);
    expect([...c.writes]).toEqual(["a.txt", "dir/x.txt", "new.txt", "deep/er/y.txt", "swap"]);
  });

  test("a folder that several paths share is one candidate", () => {
    const c = discardCandidates(raw(rec("A", "d/a") + rec("A", "d/b")), "sha1");
    expect(typeof c !== "string" && c.paths).toEqual(["d/a", "d", "d/b"]);
  });

  test("equal trees give no candidate", () => expect(discardCandidates(raw(""), "sha1")).toEqual({ paths: [], writes: new Set() }));

  test("paths are byte strings", () => {
    const c = discardCandidates(raw(rec("A", utf8("ä/ü.txt"))), "sha1");
    expect(typeof c !== "string" && c.paths).toEqual([utf8("ä/ü.txt"), utf8("ä")]);
  });

  test("a SHA-256 repository gives 64-digit object IDs", () => {
    const B = "b".repeat(64);
    expect(discardCandidates(raw(`:100644 100644 ${B} ${B} M\0a\0`), "sha256")).toEqual({ paths: ["a"], writes: new Set(["a"]) });
    expect(discardCandidates(raw(rec("M", "a")), "sha256")).toBe("malformed");
  });

  test(`above ${DISCARD_CHECK_PATHS} candidates the check refuses`, () => {
    expect(DISCARD_CHECK_PATHS).toBe(20_000);
    const files = (n: number) => raw(Array.from({ length: n }, (_, i) => rec("A", `f${i}`)).join(""));
    expect(discardCandidates(files(20_000), "sha1")).toMatchObject({ paths: { length: 20_000 } });
    expect(discardCandidates(files(20_001), "sha1")).toBe("limit");
    // Each file in its own folder gives two candidates, so the leading folders count.
    const nested = (n: number) => raw(Array.from({ length: n }, (_, i) => rec("A", `d${i}/f`)).join(""));
    expect(discardCandidates(nested(10_000), "sha1")).toMatchObject({ paths: { length: 20_000 } });
    expect(discardCandidates(nested(10_001), "sha1")).toBe("limit");
    // A gitlink path and its leading folders count too.
    const gitlinks = (n: number) => raw(Array.from({ length: n }, (_, i) => rec("A", `g${i}/m`, GITLINK)).join(""));
    expect(discardCandidates(gitlinks(10_000), "sha1")).toMatchObject({ paths: { length: 20_000 } });
    expect(discardCandidates(gitlinks(10_001), "sha1")).toBe("limit");
  });

  const malformed: [string, string][] = [
    ["no final NUL", rec("A", "a").slice(0, -1)],
    ["a record without a path (odd field count)", `:000000 100644 ${Z} ${A} A\0`],
    ["a path without a record (odd field count)", `${rec("A", "a")}b\0`],
    ["an empty path", `:000000 100644 ${Z} ${A} A\0\0`],
    ["a --name-status record", "A\0a\0"],
    ["a record without the leading colon", `000000 100644 ${Z} ${A} A\0a\0`],
    ["a five-digit mode", `:00000 100644 ${Z} ${A} A\0a\0`],
    ["a mode with the digit 8", `:000000 100648 ${Z} ${A} A\0a\0`],
    ["a 39-digit object ID", `:000000 100644 ${Z} ${"a".repeat(39)} A\0a\0`],
    ["a 41-digit object ID", `:000000 100644 ${Z.slice(1)}00 ${A} A\0a\0`],
    ["a 64-digit object ID in a SHA-1 repository", `:000000 100644 ${Z} ${"a".repeat(64)} A\0a\0`],
    ["an uppercase object ID", `:000000 100644 ${Z} ${"A".repeat(40)} A\0a\0`],
    ["a missing field", `:000000 100644 ${A} A\0a\0`],
    ["a rename status", `:100644 100644 ${A} ${A} R100\0a\0b\0`],
    ["an unknown status", rec("X", "a")],
    ["an unmerged status", rec("U", "a")],
    ["a path with a leading slash", rec("A", "/a")],
    ["a path with an empty component", rec("A", "a//b")],
  ];
  for (const [name, output] of malformed) test(`${name} is malformed`, () => expect(discardCandidates(raw(output), "sha1")).toBe("malformed"));
});

// entry.c `checkout_entry_ca`: Git keeps a folder at a path where the target records a gitlink ("If it is a gitlink, leave it alone!"). It replaces any other entry there.
describe("gitlink paths (entry.c checkout_entry_ca)", () => {
  // A changed gitlink, a new gitlink below a folder, and a file of the target where the worktree has a gitlink.
  const c = discardCandidates(raw(rec("M", "mod", GITLINK, GITLINK) + rec("A", "libs/mod", GITLINK) + rec("T", "b.txt", "100644", GITLINK)), "sha1");
  if (typeof c === "string") throw new Error(c);
  const facts = (overrides: Record<string, FileFact>) => c.paths.map((p) => overrides[p] ?? ABSENT);

  test("a gitlink path and each leading folder are candidates; only a non-gitlink path is a write", () => {
    expect(c.paths).toEqual(["mod", "libs/mod", "libs", "b.txt"]);
    expect([...c.writes]).toEqual(["b.txt"]);
  });

  test("a folder at a gitlink path or at its leading folder is not in the way", () => {
    expect(sortFacts(c, facts({ mod: DIR, "libs/mod": DIR, libs: DIR }))).toEqual({ entries: [], folders: [] });
  });

  test("a file, a link, or another entry at a gitlink path, and a file at its leading folder, need the index read", () => {
    expect(sortFacts(c, facts({ mod: FILE, "libs/mod": link(2) }))).toEqual({ entries: ["mod", "libs/mod"], folders: [] });
    expect(sortFacts(c, facts({ mod: { kind: "other" }, libs: FILE, "libs/mod": link(1) }))).toEqual({ entries: ["mod", "libs"], folders: [] });
  });

  test("a folder where the target writes a file in place of a gitlink is in the way", () => {
    expect(sortFacts(c, facts({ "b.txt": DIR }))).toEqual({ entries: [], folders: ["b.txt"] });
  });

  test("a D record of a gitlink is a candidate and no write", () => {
    expect(discardCandidates(raw(rec("D", "x/mod", "000000", GITLINK)), "sha1")).toEqual({ paths: ["x/mod"], writes: new Set() });
  });
});

// Feature 010 research.md R2 P19: the `-v` read gives no mode, so each assume-unchanged path counts as the write of a file.
describe("assume-unchanged paths in the candidates", () => {
  test("they come after the records, with each leading folder, as writes", () => {
    const c = discardCandidates(raw(rec("M", "a.txt") + rec("M", "mod", GITLINK, GITLINK)), "sha1", ["p.txt", "d/f", "a.txt"]);
    if (typeof c === "string") throw new Error(c);
    expect(c.paths).toEqual(["a.txt", "mod", "p.txt", "d/f", "d"]);
    expect([...c.writes]).toEqual(["a.txt", "p.txt", "d/f"]);
  });

  test("they count against the limit, and an empty component is malformed", () => {
    expect(discardCandidates(raw(""), "sha1", Array.from({ length: 20_000 }, (_, i) => `f${i}`))).toMatchObject({ paths: { length: 20_000 } });
    expect(discardCandidates(raw(""), "sha1", Array.from({ length: 20_001 }, (_, i) => `f${i}`))).toBe("limit");
    expect(discardCandidates(raw(""), "sha1", ["a//b"])).toBe("malformed");
    expect(discardCandidates(raw(""), "sha1", ["/a"])).toBe("malformed");
  });
});

describe("file facts (plan.md D3)", () => {
  const c = discardCandidates(raw(DIFF_TREE), "sha1");
  if (typeof c === "string") throw new Error(c);
  const facts = (overrides: Record<string, FileFact>) => c.paths.map((p) => overrides[p] ?? ABSENT);

  test("a file, a link, or another entry at a path needs the index read", () => {
    expect(sortFacts(c, facts({ "a.txt": FILE, "new.txt": link(1), "dir/x.txt": { kind: "other" } }))).toEqual({ entries: ["a.txt", "dir/x.txt", "new.txt"], folders: [] });
  });

  test("a link at a leading folder hides the path, and the folder needs the index read", () => {
    expect(sortFacts(c, facts({ dir: link(1), "dir/x.txt": link(1) }))).toEqual({ entries: ["dir"], folders: [] });
  });

  test("a folder counts only where the target writes a file", () => {
    expect(sortFacts(c, facts({ dir: DIR, "new.txt": DIR, deep: DIR, "deep/er": DIR, gone: DIR }))).toEqual({ entries: [], folders: ["new.txt"] });
  });

  test("absent paths give nothing", () => expect(sortFacts(c, facts({}))).toEqual({ entries: [], folders: [] }));

  test("an error fact leaves the check without a verdict", () => {
    expect(sortFacts(c, facts({ "a.txt": { kind: "error", component: 1, code: "access-denied" } }))).toBe("unknown");
  });

  test("a fact count other than the candidate count is refused", () => {
    expect(() => sortFacts(c, facts({}).slice(1))).toThrow(TypeError);
  });
});

describe("the index read", () => {
  test("a file or link counts only without a stage-0 entry at its path", () => {
    expect(untrackedOf(["a.txt", "new.txt", "dir"], stage0("a.txt", "dir/x.txt"), "sha1")).toEqual(["new.txt", "dir"]);
  });

  // Discard stashes the tracked changes first, so a tracked path with changes is no candidate (research.md R21 F7).
  test("a tracked path with changes is no candidate", () => {
    expect(untrackedOf(["a.txt"], stage0("a.txt"), "sha1")).toEqual([]);
  });

  test("only a stage-0 entry protects a path", () => {
    const unmerged = raw([1, 2, 3].map((stage) => `100644 ${A} ${stage}\tc.txt\0`).join(""));
    expect(untrackedOf(["c.txt"], unmerged, "sha1")).toEqual(["c.txt"]);
  });

  test("a SHA-256 index and malformed records", () => {
    expect(untrackedOf(["a"], raw(`100644 ${"b".repeat(64)} 0\ta\0`), "sha256")).toEqual([]);
    for (const output of [`100644 ${A} 0\ta`, `100644 ${A} 0 a\0`, `10064 ${A} 0\ta\0`, `100644 ${A} 4\ta\0`, `100644 ${A} 0\t\0`, `100644 ${"b".repeat(64)} 0\ta\0`]) {
      expect(untrackedOf(["a"], raw(output), "sha1")).toBe("malformed");
    }
  });
});

describe("check-ignore (research.md R21 F1)", () => {
  test("the read has no --literal-pathspecs and sends each path with NUL", () => {
    const read = ignoreRead(["new.txt", utf8("ü"), "a:b"]);
    if (read === "path") throw new Error("the read refused a path without a leading colon");
    expect(read.args).toEqual(["--no-lazy-fetch", "--no-optional-locks", "check-ignore", "-z", "--stdin", "--no-index"]);
    expect(read.args).not.toContain("--literal-pathspecs");
    expect(Buffer.from(read.input).toString("latin1")).toBe(`new.txt\0${utf8("ü")}\0a:b\0`);
  });

  // contract Δ3: without `--literal-pathspecs`, a leading `:` can be pathspec magic, so plan.md D3 refuses it until T081.
  test("a candidate with a leading colon refuses with reason path", () => {
    expect(ignoreRead(["new.txt", ":(glob)*"])).toBe("path");
    expect(ignoreRead([":dir"])).toBe("path");
  });

  test("ignored candidates drop out", () => {
    expect(inTheWay(["build.log", "new.txt", "build"], { exitCode: 0, stdout: raw("build.log\0build\0") })).toEqual({ paths: ["new.txt"], more: 0 });
  });

  test("no candidate left passes", () => {
    expect(inTheWay(["build.log"], { exitCode: 0, stdout: raw("build.log\0") })).toBeNull();
    expect(inTheWay([], { exitCode: 1, stdout: raw("") })).toBeNull();
  });

  // git-check-ignore(1) EXIT STATUS: 0 when one or more paths are ignored, 1 when none is, 128 for a fatal error.
  test("exit 1 keeps every candidate", () => {
    expect(inTheWay(["new.txt"], { exitCode: 1, stdout: raw("") })).toEqual({ paths: ["new.txt"], more: 0 });
  });

  test(`at most ${IN_THE_WAY_PATHS} paths with a more count, as UTF-8 text`, () => {
    expect(IN_THE_WAY_PATHS).toBe(100);
    const counted = Array.from({ length: 250 }, (_, i) => utf8(`ä${i}`));
    const result = inTheWay(counted, { exitCode: 1, stdout: raw("") });
    expect(result).toEqual({ paths: Array.from({ length: 100 }, (_, i) => `ä${i}`), more: 150 });
  });

  test("an output that disagrees with the exit status or the input is malformed", () => {
    expect(inTheWay(["a"], { exitCode: 0, stdout: raw("") })).toBe("malformed");
    expect(inTheWay(["a"], { exitCode: 1, stdout: raw("a\0") })).toBe("malformed");
    expect(inTheWay(["a"], { exitCode: 0, stdout: raw("b\0") })).toBe("malformed");
    expect(inTheWay(["a"], { exitCode: 0, stdout: raw("a") })).toBe("malformed");
  });

  test("another exit status fails", () => {
    expect(inTheWay(["a"], { exitCode: 128, stdout: raw("") })).toBe("failed");
    expect(inTheWay(["a"], { exitCode: null, stdout: raw("") })).toBe("failed");
  });
});

// Feature 010 research.md R2 P18: `ls-files -z --others --ignored` prints a nested repository as its folder with a trailing `/`.
describe("ignored files below the folders in the way", () => {
   // git-ls-files(1) `-t`. The same name alone is an unmerged entry, which has no stage-0 entry.
  test("withoutCaseTwins drops a path only when a tracked file differs in ASCII case and no untracked file has the name", () => {
    expect(withoutCaseTwins(["KEEP.txt", "new.txt", "f.txt", "Two"], raw("H keep.txt\0? New.txt\0M f.txt\0M f.txt\0H two\0? Two\0"))).toEqual(["new.txt", "f.txt", "Two"]);
    expect(withoutCaseTwins(["\u00c9"], raw("H \u00e9\0"))).toEqual(["\u00c9"]);
    expect(withoutCaseTwins(["a"], raw(""))).toEqual(["a"]);
    for (const text of ["H a", "X a\0", "H\0"]) expect(withoutCaseTwins(["a"], raw(text))).toBe("malformed");
  });

 test("files count, and a record with a trailing slash names a nested repository", () => {
    expect(ignoredFilesOf(["x"], raw("x/a.txt\0x/z/w.txt\0"))).toEqual({ files: 2, nested: [] });
    expect(ignoredFilesOf(["x"], raw("x/\0"))).toEqual({ files: 0, nested: ["x"] });
    expect(ignoredFilesOf(["x", "y"], raw("x/plain.txt\0x/sub/\0y/b\0"))).toEqual({ files: 2, nested: ["x/sub"] });
  });

  test("a record outside the folders or with an empty component is malformed", () => {
    for (const out of ["x\0", "y/a\0", "x//\0", "x/a", "x/a//b\0"]) expect({ out, r: ignoredFilesOf(["x"], raw(out)) }).toEqual({ out, r: "malformed" });
  });

  test("a .git file or folder marks each repository; another reply kind is malformed, and an error leaves no verdict", () => {
    expect(nestedVerdict(["x", "y/sub"], [DIR, FILE])).toEqual({ paths: ["x", "y/sub"], more: 0 });
    expect(nestedVerdict([utf8("ä")], [DIR])).toEqual({ paths: ["ä"], more: 0 });
    expect(nestedVerdict(["x", "y"], [DIR, ABSENT])).toBe("malformed");
    expect(nestedVerdict(["x"], [link(2)])).toBe("malformed");
    expect(nestedVerdict(["x", "y"], [ABSENT, { kind: "error", component: 1, code: "access-denied" }])).toBe("unknown");
    expect(() => nestedVerdict(["x"], [])).toThrow(TypeError);
  });
});

// Feature 010 research.md R2 P19 and git-ls-files(1) `-t`, `-v`: a tag, a space, and the path. A lowercase tag marks the assume-unchanged bit.
describe("assume-unchanged entries", () => {
  test("each h entry gives its path; other index tags give nothing", () => {
    expect(assumedOf(raw("H a.txt\0h p.txt\0S s.txt\0s both.txt\0M u.txt\0m v.txt\0h d/f\0"))).toEqual(["p.txt", "d/f"]);
    expect(assumedOf(raw(""))).toEqual([]);
    expect(assumedOf(raw(utf8("h ä b.txt\0")))).toEqual([utf8("ä b.txt")]);
  });

  // Feature 015 research.md R18 M2-i: the stash parent-3 check also takes the skip-worktree entries (`S`, `s`).
  test("marks hsmS give each lowercase entry and each S entry", () => {
    expect(assumedOf(raw("H a.txt\0h p.txt\0S s.txt\0s both.txt\0M u.txt\0m v.txt\0"), "hsmS")).toEqual(["p.txt", "s.txt", "both.txt", "v.txt"]);
  });

  test("another tag, a missing space or path, or a missing NUL is malformed", () => {
    for (const out of ["R a\0", "C a\0", "K a\0", "? a\0", "! a\0", "U a\0", "Ha\0", "h \0", "h\0", "h a", "hh a\0"]) expect({ out, r: assumedOf(raw(out)) }).toEqual({ out, r: "malformed" });
  });
});
