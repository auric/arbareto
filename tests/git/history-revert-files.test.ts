// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 T016: action 1 `history-revert-files` (spec US1, FR-010 to FR-019, SC-001, SC-002, SC-005; plan.md D3, D4; data-model §5.1).
// Oracle (plan.md D13): `git revert --no-commit [-m N] C` on a clean copy. Dirty fixtures use two copies: the index state and the working state, each committed and reverted.

import { describe, expect } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { observeHistory } from "../../src/git-service/history-revert";
import { registerHistoryRun } from "../../src/git-service/revert";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { subcommand, withService } from "./hunk-harness";
import { act, b64, commit, copyRepo, dirtyOracle, entryOf, g, init, lines, listingOf, oracle, payloadOf, put, readOk, refused, review, sha256, stage, SUCCEEDED_RUN, text, TIMEOUT_MS, viewOf, visible, type Files } from "./history-revert-harness";
import { caseTest, type Capability } from "./service-harness";

for (const module of ["history-revert", "revert", "multi-publish", "workbench-review", "commit-changes", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T016";
const SHELL: Capability[] = ["shell-double"];
const ACTION = "history-revert-files";
const REVERT = (c: string) => ["revert", "--no-commit", c];

// P = `before`, C = `change`, then `later` commits and `local` working edits.
function fixture(name: string, before: Files, change: Files, later: Files[] = [], config: [string, string][] = []): { repo: string; c: string } {
  const repo = init(name, config);
  commit(repo, before, "P");
  const c = commit(repo, change, "C");
  for (const files of later) commit(repo, files, "later");
  return { repo, c };
}

const BASE = lines(20);
const C_CHANGE = lines(20, { 5: "c five" });

describe("action 1 equals git revert --no-commit on clean copies (research.md R2 P2)", () => {
  // [name, P, C, later, path]
  const cases: [string, Files, Files, Files[], string][] = [
    ["a: unchanged since C", { "f.txt": BASE }, { "f.txt": C_CHANGE }, [], "f.txt"],
    ["b: a later commit changed far lines", { "f.txt": BASE }, { "f.txt": C_CHANGE }, [{ "f.txt": lines(20, { 5: "c five", 15: "later" }) }], "f.txt"],
    ["f: C added the file, unchanged since", { "keep.txt": "k\n" }, { "f.txt": "new\n" }, [], "f.txt"],
    ["g: C deleted the file, absent now", { "f.txt": BASE, "keep.txt": "k\n" }, { "f.txt": null }, [], "f.txt"],
    ["g: C deleted a file in a folder that is gone now", { "deep/er/f.txt": BASE, "keep.txt": "k\n" }, { "deep/er/f.txt": null }, [], "deep/er/f.txt"],
    ["h: no final newline, a later commit edits the last line, C edits far", { "f.txt": "a\nb\nc\nd\ne\nf\ng\nh" }, { "f.txt": "a\nB\nc\nd\ne\nf\ng\nh" }, [{ "f.txt": "a\nB\nc\nd\ne\nf\ng\nH" }], "f.txt"],
    ["h2: C only added the final newline", { "f.txt": "a\nb" }, { "f.txt": "a\nb\n" }, [], "f.txt"],
    ["binary: unchanged since C, through the shortcut", { "b.bin": Uint8Array.of(0, 1, 2, 3, 0) }, { "b.bin": Uint8Array.of(0, 9, 9, 3, 0) }, [], "b.bin"],
  ];
  for (const [name, before, change, later, path] of cases)
    caseTest(TASK, `${name}: index and working bytes equal Git's revert`, SHELL, () =>
      withService({ name: `t016-${path}` }, async (service) => {
        const { repo, c } = fixture(name.slice(0, 2).replace(/\W/g, ""), before, change, later);
        const expected = oracle(repo, REVERT(c));
        const v = await viewOf(service, repo);
        const { reviewed, ran } = await act(service, v, ACTION, c, [path]);
        expect({ state: ran.state, result: ran.result }).toEqual({ state: "succeeded", result: SUCCEEDED_RUN(ACTION, 1) });
        expect(visible(repo)).toEqual(expected);
        expect(reviewed.plan).toMatchObject({ commit: c, outside: false, parent: null, count: 1, paths: [b64(path)], unchanged: 0 });
      }),
      TIMEOUT_MS,
    );

  caseTest(TASK, "c, e, f2: a later change or a local edit at the change refuses overlap, and Git's revert conflicts too", SHELL, () =>
    withService({ name: "t016-overlap" }, async (service) => {
      const c3 = fixture("c", { "f.txt": BASE }, { "f.txt": C_CHANGE }, [{ "f.txt": lines(20, { 5: "later five" }) }]);
      const e = fixture("e", { "f.txt": BASE }, { "f.txt": C_CHANGE });
      put(e.repo, { "f.txt": lines(20, { 5: "local five" }) });
      const f2 = fixture("f2", { "keep.txt": "k\n" }, { "f.txt": "new\n" }, [{ "f.txt": "new edited\n" }]);
      for (const { repo, c } of [c3, e, f2]) {
        const path = "f.txt";
        const v = await viewOf(service, repo);
        expect(await refused(service, v, repo, ACTION, c, [path])).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "overlap", files: [{ path: b64(path), reason: "overlap" }], more: 0 } });
      }
      // Research.md R2 P2 c: Git's own revert conflicts on the same lines.
      const copy = oracleConflicts(c3.repo, c3.c);
      expect(copy).toBe(true);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "d: a staged edit and an unstaged edit far from the change stay where they are (spec FR-013)", SHELL, () =>
    withService({ name: "t016-dirty" }, async (service) => {
      const { repo, c } = fixture("d", { "f.txt": lines(30) }, { "f.txt": lines(30, { 15: "c fifteen" }) });
      put(repo, { "f.txt": lines(30, { 15: "c fifteen", 2: "staged two" }) });
      stage(repo, "f.txt");
      put(repo, { "f.txt": lines(30, { 15: "c fifteen", 2: "staged two", 28: "unstaged" }) });
      const expected = dirtyOracle(repo, REVERT(c), "f.txt");
      const v = await viewOf(service, repo);
      const { ran } = await act(service, v, ACTION, c, ["f.txt"]);
      expect({ state: ran.state, counts: ran.result?.counts }).toEqual({ state: "succeeded", counts: SUCCEEDED_RUN(ACTION, 1).counts });
      expect({ index: entryOf(repo, "f.txt"), working: sha256(readFileSync(join(repo, "f.txt"))) }).toEqual(expected);
      expect(readFileSync(join(repo, "f.txt"), "utf8")).toBe(lines(30, { 2: "staged two", 28: "unstaged" }));
    }),
    TIMEOUT_MS,
  );
});

// Git's own revert of `c` on a copy exits 1 and leaves unmerged entries (a conflict).
function oracleConflicts(repo: string, c: string): boolean {
  const copy = copyRepo(repo, `t016-conflict-${crypto.randomUUID().slice(0, 8)}`);
  g(copy, REVERT(c), undefined, [1]);
  return g(copy, ["ls-files", "--unmerged"]).toString().length > 0;
}

describe("action 1 with line-ending conversions and ident (research.md R2 P4, spec FR-014)", () => {
  const settings: [string, [string, string][], Files][] = [
    ["core.autocrlf=true", [["core.autocrlf", "true"]], {}],
    ["text eol=crlf", [], { ".gitattributes": "*.txt text eol=crlf\n" }],
    ["-text with CRLF bytes", [["core.autocrlf", "true"]], { ".gitattributes": "*.txt -text\n" }],
    ["ident", [], { ".gitattributes": "*.txt ident\n" }],
    ["ident and core.autocrlf=true", [["core.autocrlf", "true"]], { ".gitattributes": "*.txt ident\n" }],
  ];
  for (const [name, config, attributes] of settings)
    caseTest(TASK, `${name}: a clean file and a file with a far unstaged edit equal Git's revert`, SHELL, () =>
      withService({ name: `t016-p4` }, async (service) => {
        const eol = name.startsWith("-text") ? "\r\n" : "\n";
        const body = (edits: Record<number, string>) => `$Id$${eol}${lines(20, edits, eol)}`;
        const repo = init("p4", config);
        commit(repo, { ...attributes, "a.txt": body({}), "b.txt": body({}) }, "P");
        const c = commit(repo, { "a.txt": body({ 5: "c five" }), "b.txt": body({ 5: "c five" }) }, "C");
        // Git checks the files out again, so the working forms follow the attributes.
        g(repo, ["rm", "-q", "--cached", "-r", "."]);
        g(repo, ["reset", "-q", "--hard"]);
        const clean = oracle(repo, REVERT(c));
        const v = await viewOf(service, repo);
        const { ran } = await act(service, v, ACTION, c, ["a.txt"]);
        expect(ran.state).toBe("succeeded");
        expect({ index: entryOf(repo, "a.txt"), file: visible(repo).files["a.txt"] }).toEqual({ index: entryOfIndex(clean.index, "a.txt"), file: clean.files["a.txt"] });
        // Method A: the clean form of the edited working file merges, then Git smudges the result.
        // The edit keeps the line ending of the checkout form, so the round-trip proof holds.
        const working = readFileSync(join(repo, "b.txt"), "latin1");
        const edited = working.replace(/line 18(\r?\n)/, "local 18$1");
        expect(edited).not.toBe(working);
        put(repo, { "b.txt": Buffer.from(edited, "latin1") });
        // Research.md R4.3: a working file with edits and `ident` names no blob, so the review refuses `ident`.
        if (name.includes("ident")) {
          expect(await refused(service, v, repo, ACTION, c, ["b.txt"])).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "ident", files: [{ path: b64("b.txt"), reason: "ident" }], more: 0 } });
          return;
        }
        const expected = dirtyOracle(repo, REVERT(c), "b.txt");
        const second = await act(service, v, ACTION, c, ["b.txt"]);
        expect(second.ran.state).toBe("succeeded");
        expect({ index: entryOf(repo, "b.txt"), working: sha256(readFileSync(join(repo, "b.txt"))) }).toEqual(expected);
      }),
      TIMEOUT_MS,
    );
});

const entryOfIndex = (index: string, path: string) => {
  const m = new RegExp(`([0-7]{6}) ([0-9a-f]{40}) 0\\t${path.replace(".", "\\.")}\\0`).exec(index);
  return m === null ? "absent" : { mode: m[1]!, oid: m[2]! };
};

describe("action 1 on rows, commits, and sets (spec FR-009, FR-015 to FR-018, FR-034)", () => {
  caseTest(TASK, "4 marked rows of mixed status (M, A, D, R) revert in one review and equal Git's revert", SHELL, () =>
    withService({ name: "t016-mixed" }, async (service) => {
      const { repo, c } = fixture("mixed", { "m.txt": BASE, "d.txt": "gone\n", "old.txt": lines(12), "keep.txt": "k\n" }, { "m.txt": C_CHANGE, "a.txt": "added\n", "d.txt": null, "old.txt": null, "new.txt": lines(12, { 3: "c three" }) });
      const expected = oracle(repo, REVERT(c));
      const v = await viewOf(service, repo);
      const l = await listingOf(service, v, c);
      expect(l.files.map((f) => f.status).sort()).toEqual(["added", "deleted", "modified", "renamed"]);
      const { reviewed, ran } = await act(service, v, ACTION, c, ["m.txt", "a.txt", "d.txt", "new.txt"]);
      expect(reviewed.plan).toMatchObject({ count: 4, added: 1, deleted: 1, renamed: 1, unchanged: 0, paths: ["a.txt", "d.txt", "m.txt", "new.txt"].map(b64) });
      expect({ state: ran.state, result: ran.result }).toEqual({ state: "succeeded", result: SUCCEEDED_RUN(ACTION, 4) });
      expect(visible(repo)).toEqual(expected);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a set with an already reverted file counts it unchanged and writes only the other file (spec FR-015)", SHELL, () =>
    withService({ name: "t016-unchanged" }, async (service) => {
      const { repo, c } = fixture("unchanged", { "a.txt": BASE, "b.txt": BASE }, { "a.txt": C_CHANGE, "b.txt": C_CHANGE }, [{ "b.txt": BASE }]);
      const expected = oracle(repo, REVERT(c));
      const v = await viewOf(service, repo);
      const { reviewed, ran } = await act(service, v, ACTION, c, ["a.txt", "b.txt"]);
      expect(reviewed.plan).toMatchObject({ count: 2, unchanged: 1 });
      expect({ state: ran.state, result: ran.result }).toEqual({ state: "succeeded", result: SUCCEEDED_RUN(ACTION, 1) });
      expect(visible(repo)).toEqual(expected);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a root commit uses the empty tree: every file is added, and the revert deletes them as Git does", SHELL, () =>
    withService({ name: "t016-root" }, async (service) => {
      const repo = init("root");
      const c = commit(repo, { "r1.txt": "one\n", "dir/r2.txt": "two\n" }, "root");
      commit(repo, { "later.txt": "l\n" }, "later");
      const expected = oracle(repo, REVERT(c));
      const v = await viewOf(service, repo);
      const l = await listingOf(service, v, c);
      expect(l.base.kind).toBe("empty-tree");
      const { reviewed, ran } = await act(service, v, ACTION, c, ["r1.txt", "dir/r2.txt"]);
      expect(reviewed.plan).toMatchObject({ added: 2, parent: null, base: l.base.oid });
      expect(ran.state).toBe("succeeded");
      expect(visible(repo)).toEqual(expected);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "merge parent 2 equals git revert -m 2, and the plan names parent 2", SHELL, () =>
    withService({ name: "t016-merge" }, async (service) => {
      const repo = init("merge");
      commit(repo, { "f.txt": BASE, "g.txt": BASE }, "P");
      g(repo, ["checkout", "-q", "-b", "side"]);
      commit(repo, { "g.txt": lines(20, { 3: "side three" }) }, "side");
      g(repo, ["checkout", "-q", "main"]);
      commit(repo, { "f.txt": lines(20, { 9: "main nine" }) }, "main");
      g(repo, ["merge", "-q", "--no-ff", "--no-edit", "side"]);
      const m = text(repo, ["rev-parse", "HEAD"]).trim();
      // Parent 2 is `side`, so the change of the merge against parent 2 is the main-branch change of f.txt.
      const expected = oracle(repo, ["revert", "--no-commit", "-m", "2", m]);
      const v = await viewOf(service, repo);
      const { reviewed, ran } = await act(service, v, ACTION, m, ["f.txt"], { parent: 1 });
      expect(reviewed.plan).toMatchObject({ parent: 2, commit: m });
      expect(ran.state).toBe("succeeded");
      expect(visible(repo)).toEqual(expected);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a commit outside the history of HEAD reverts like Git's revert and sets outside (spec FR-004)", SHELL, () =>
    withService({ name: "t016-outside" }, async (service) => {
      const repo = init("outside");
      commit(repo, { "f.txt": lines(20, { 5: "c five" }) }, "P");
      g(repo, ["checkout", "-q", "-b", "side"]);
      const c = commit(repo, { "f.txt": lines(20, { 5: "c five", 15: "side fifteen" }) }, "side C");
      g(repo, ["checkout", "-q", "main"]);
      // HEAD lacks the change of C; the revert applies it backwards to the main content, as Git does.
      put(repo, {});
      commit(repo, { "f.txt": lines(20, { 5: "c five", 15: "side fifteen", 1: "main one" }) }, "main");
      const expected = oracle(repo, REVERT(c));
      const v = await viewOf(service, repo);
      const { reviewed, ran } = await act(service, v, ACTION, c, ["f.txt"]);
      expect(reviewed.plan).toMatchObject({ outside: true });
      expect(ran.state).toBe("succeeded");
      expect(visible(repo)).toEqual(expected);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "an already reverted rename and an already reverted change refuse nothing-to-revert (spec FR-015, FR-018)", SHELL, () =>
    withService({ name: "t016-nothing" }, async (service) => {
      const { repo, c } = fixture("nothing", { "old.txt": lines(12), "f.txt": BASE }, { "old.txt": null, "new.txt": lines(12, { 3: "c three" }), "f.txt": C_CHANGE });
      g(repo, REVERT(c));
      // `--quit` ends the sequencer state and keeps the index and the working tree, so no operation is in progress.
      g(repo, ["revert", "--quit"]);
      const v = await viewOf(service, repo);
      for (const paths of [["new.txt"], ["f.txt"], ["f.txt", "new.txt"]])
        expect({ paths, refusal: await refused(service, v, repo, ACTION, c, paths) }).toEqual({ paths, refusal: { state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "nothing-to-revert" } } });
      // The staged revert left the rename as a staged rename record that pairs exactly the row's two paths.
      expect(text(repo, ["status", "--porcelain=v2"]).split("\n").some((l) => l.startsWith("2 R"))).toBe(true);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "another program removes the file before the delete: the reply is absent, and the path reports changed-outside, not reverted (data-model §9)", SHELL, () =>
    withService({ name: "t016-gone" }, async (service) => {
      const { repo, c } = fixture("gone", { "keep.txt": "k\n" }, { "f.txt": "new\n" });
      const v = await viewOf(service, repo);
      // The walk runs this hook before its check, so the shell double finds no file and replies `absent`.
      service.runner.inject.holdWalk = async (kind) => void (kind === "fileDelete" && rmSync(join(repo, "f.txt")));
      const { ran } = await act(service, v, ACTION, c, ["f.txt"]);
      const deletes = service.runner.frames.filter((f) => f.type === "fileDelete");
      expect(deletes).toHaveLength(1);
      expect((ran.result as { counts: Record<string, number> }).counts).toMatchObject({ reverted: 0, "changed-outside": 1 });
      expect(entryOf(repo, "f.txt")).toBe("absent");
    }),
    TIMEOUT_MS,
  );
});

// Feature 012 T046: the review reads of a large set (plan.md "Budgets" B2). Process counts and request overlap only, no timing.
describe("review reads at scale (plan.md B2, contract Δ3)", () => {
  const many = (n: number, name: (i: number) => string, text: string): Files => Object.fromEntries(Array.from({ length: n }, (_, i) => [name(i), text]));

  caseTest("T046", "the review digests the targets in more than one file-facts request at once (contract Δ3 lanes)", SHELL, () =>
    withService({ name: "t046-lanes" }, async (service) => {
      const name = (i: number) => `f-${String(i).padStart(3, "0")}.txt`;
      const { repo, c } = fixture("lanes", many(200, name, "p\n"), many(200, name, "c\n"));
      const v = await viewOf(service, repo);
      let running = 0;
      let most = 0;
      const restore = registerHistoryRun(ACTION, (ctx, p, common) => {
        const runner = Object.create(ctx.runner) as typeof ctx.runner;
        runner.fileFacts = async (request, signal) => {
          most = Math.max(most, ++running);
          try {
            return await ctx.runner.fileFacts(request, signal);
          } finally {
            running--;
          }
        };
        return observeHistory({ ...ctx, runner }, p, common);
      });
      try {
        const l = await listingOf(service, v, c);
        const read = await readOk(service, v.repositoryId);
        const response = await review(service, v, await payloadOf(service, v, ACTION, l, Array.from({ length: 200 }, (_, i) => name(i)), read), read);
        expect({ state: response.state, code: response.code, overlap: most > 1 }).toEqual({ state: "succeeded", code: undefined, overlap: true });
      } finally {
        restore();
      }
    }),
    TIMEOUT_MS,
  );

  caseTest("T046", "a review above one command line reads the index once and sizes no object twice; index folder and file conflicts still refuse in-the-way", SHELL, () =>
    withService({ name: "t046-reads" }, async (service) => {
      // 400 names of 88 units pass the 32,767-unit bound, so the path batches of the index read are more than one.
      const name = (i: number) => `${"n".repeat(80)}-${String(i).padStart(3, "0")}.txt`;
      const paths = Array.from({ length: 400 }, (_, i) => name(i));
      const { repo, c } = fixture("reads", { ...many(400, name, "p\n"), "a/b.txt": BASE, "t.txt": BASE, "keep.txt": "k\n" }, { ...many(400, name, "c\n"), "a/b.txt": null, "t.txt": null });
      // The index holds the file `a` and the folder `t.txt/`, and the disk holds neither, so only the index shows each conflict.
      put(repo, { a: null });
      commit(repo, { a: "a file now\n", "t.txt/inner.txt": "inner\n" }, "later");
      rmSync(join(repo, "a"));
      rmSync(join(repo, "t.txt"), { recursive: true });
      const v = await viewOf(service, repo);
      const reads = async (selected: string[]) => {
        const l = await listingOf(service, v, c);
        const read = await readOk(service, v.repositoryId);
        const from = service.runner.calls.length;
        const response = await review(service, v, await payloadOf(service, v, ACTION, l, selected, read), read);
        const calls = service.runner.calls.slice(from);
        const checks = calls.filter((x) => subcommand(x.arguments) === "cat-file" && x.arguments.includes("--batch-check")).map((x) => Buffer.from(x.input ?? new Uint8Array()).toString("latin1").split("\n").filter(Boolean));
        const sized = checks.flat();
        return { response, listings: calls.filter((x) => subcommand(x.arguments) === "ls-files").length, resized: sized.length - new Set(sized).size };
      };
      const refusedSet = await reads([...paths, "a/b.txt", "t.txt"]);
      expect({ state: refusedSet.response.state, code: refusedSet.response.code, listings: refusedSet.listings }).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", listings: 1 });
      expect((refusedSet.response.result as unknown as { files: { path: string; reason: string }[] }).files).toEqual([
        { path: b64("a/b.txt"), reason: "in-the-way" },
        { path: b64("t.txt"), reason: "in-the-way" },
      ]);
      const done = await reads(paths);
      expect({ state: done.response.state, code: done.response.code, listings: done.listings, resized: done.resized }).toEqual({ state: "succeeded", code: undefined, listings: 1, resized: 0 });
    }),
    TIMEOUT_MS,
  );
});
