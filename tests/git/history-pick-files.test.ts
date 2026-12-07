// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 T059: action 3 `history-cherry-pick-files` (spec US5, FR-052 to FR-059, SC-001, SC-002, SC-005; plan.md D3, D3a; data-model §5.4).
// Oracle (plan.md D13): `git cherry-pick --no-commit [-m N] C` on a clean copy. HEAD is on a branch from P with distant later edits, and C is on a side branch.

import { describe, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { withService } from "./hunk-harness";
import { act, b64, commit, dirtyOracle, entryOf, g, init, lines, MIB, oracle, put, refused, sha256, stage, SUCCEEDED_RUN, text, TIMEOUT_MS, viewOf, visible, type Files } from "./history-revert-harness";
import { caseTest, type Capability } from "./service-harness";

for (const module of ["history-revert", "revert", "workbench-review", "commit-changes", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T059";
const SHELL: Capability[] = ["shell-double"];
const ACTION = "history-cherry-pick-files";
const PICK = (c: string) => ["cherry-pick", "--no-commit", c];
const BASE = lines(20);
const C_TEXT = lines(20, { 5: "c five" });

// P on main, C on `side`, then `later` commits on main. HEAD is main.
export function pickFixture(name: string, before: Files, change: Files, later: Files[] = [], config: [string, string][] = []): { repo: string; c: string } {
  const repo = init(name, config);
  commit(repo, before, "P");
  g(repo, ["checkout", "-q", "-b", "side"]);
  const c = commit(repo, change, "C");
  g(repo, ["checkout", "-q", "main"]);
  for (const files of later) commit(repo, files, "later");
  return { repo, c };
}

// `--quit` ends a sequencer state that `--no-commit` leaves, and keeps the index and the working tree.
const quit = (repo: string) => g(repo, ["cherry-pick", "--quit"], undefined, [0, 128]);

describe("action 3 equals git cherry-pick --no-commit on clean copies (mirror of research.md R2 P2)", () => {
  const cases: [string, Files, Files, Files[], string, Record<string, number>][] = [
    ["a: HEAD unchanged since P", { "f.txt": BASE }, { "f.txt": C_TEXT }, [], "f.txt", {}],
    ["b: HEAD changed far lines", { "f.txt": BASE }, { "f.txt": C_TEXT }, [{ "f.txt": lines(20, { 15: "main" }) }], "f.txt", {}],
    ["f: C added the file", { "keep.txt": "k\n" }, { "deep/f.txt": "new\n" }, [], "deep/f.txt", { added: 1 }],
    ["g: C deleted the file", { "f.txt": BASE, "keep.txt": "k\n" }, { "f.txt": null }, [], "f.txt", { deleted: 1 }],
    ["h: no final newline, HEAD edits the last line, C edits far", { "f.txt": "a\nb\nc\nd\ne\nf\ng\nh" }, { "f.txt": "a\nB\nc\nd\ne\nf\ng\nh" }, [{ "f.txt": "a\nb\nc\nd\ne\nf\ng\nH" }], "f.txt", {}],
    ["h2: C only added the final newline", { "f.txt": "a\nb" }, { "f.txt": "a\nb\n" }, [], "f.txt", {}],
    ["binary: the current content equals P, so it gets C", { "b.bin": Uint8Array.of(0, 1, 0) }, { "b.bin": Uint8Array.of(0, 2, 0) }, [{ "keep.txt": "k\n" }], "b.bin", {}],
    ["renamed: merge at the old path, delete it, and write the new path (spec FR-058)", { "old.txt": lines(12), "keep.txt": "k\n" }, { "old.txt": null, "new.txt": lines(12, { 3: "c3" }) }, [{ "old.txt": lines(12, { 10: "main ten" }) }], "new.txt", { renamed: 1 }],
  ];
  for (const [name, before, change, later, path, counts] of cases)
    caseTest(TASK, `${name}: index and working bytes equal Git's cherry-pick`, SHELL, () =>
      withService({ name: "t059-clean" }, async (service) => {
        const { repo, c } = pickFixture("clean", before, change, later);
        const expected = oracle(repo, PICK(c));
        const v = await viewOf(service, repo);
        const { reviewed, ran } = await act(service, v, ACTION, c, [path]);
        expect({ state: ran.state, result: ran.result }).toEqual({ state: "succeeded", result: SUCCEEDED_RUN(ACTION, 1, ran.result?.foldersCreated.length ? { foldersCreated: ran.result.foldersCreated } : {}) });
        expect(visible(repo)).toEqual(expected);
        expect(reviewed.plan).toMatchObject({ commit: c, outside: true, added: 0, deleted: 0, renamed: 0, unchanged: 0, ...counts });
      }),
      TIMEOUT_MS,
    );

  caseTest(TASK, "c, e, add/add, and modify/delete refuse overlap; Git's cherry-pick conflicts in each", SHELL, () =>
    withService({ name: "t059-overlap" }, async (service) => {
      const fixtures = [
        pickFixture("c", { "f.txt": BASE }, { "f.txt": C_TEXT }, [{ "f.txt": lines(20, { 5: "main five" }) }]),
        pickFixture("e", { "f.txt": BASE }, { "f.txt": C_TEXT }),
        pickFixture("addadd", { "keep.txt": "k\n" }, { "f.txt": "from C\n" }, [{ "f.txt": "from main\n" }]),
        pickFixture("moddel", { "f.txt": BASE, "keep.txt": "k\n" }, { "f.txt": null }, [{ "f.txt": lines(20, { 2: "main" }) }]),
      ];
      put(fixtures[1]!.repo, { "f.txt": lines(20, { 5: "local five" }) });
      for (const { repo, c } of fixtures) {
        const v = await viewOf(service, repo);
        expect(await refused(service, v, repo, ACTION, c, ["f.txt"])).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "overlap", files: [{ path: b64("f.txt"), reason: "overlap" }], more: 0 } });
      }
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "staged and unstaged edits far from the change stay where they are (two copies)", SHELL, () =>
    withService({ name: "t059-dirty" }, async (service) => {
      const { repo, c } = pickFixture("dirty", { "f.txt": lines(30) }, { "f.txt": lines(30, { 15: "c fifteen" }) });
      put(repo, { "f.txt": lines(30, { 2: "staged" }) });
      stage(repo, "f.txt");
      put(repo, { "f.txt": lines(30, { 2: "staged", 28: "unstaged" }) });
      const expected = dirtyOracle(repo, PICK(c), "f.txt");
      const v = await viewOf(service, repo);
      expect((await act(service, v, ACTION, c, ["f.txt"])).ran.state).toBe("succeeded");
      expect({ index: entryOf(repo, "f.txt"), working: sha256(readFileSync(join(repo, "f.txt"))) }).toEqual(expected);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a later chmod on HEAD keeps the HEAD mode in the merged entry, as Git does (research.md R7 mode.pick-keeps-ours)", SHELL, () =>
    withService({ name: "t059-chmod" }, async (service) => {
      const { repo, c } = pickFixture("chmod", { "f.txt": BASE }, { "f.txt": C_TEXT });
      g(repo, ["update-index", "--chmod=+x", "f.txt"]);
      g(repo, ["commit", "-q", "--no-verify", "-m", "chmod"]);
      const expected = oracle(repo, PICK(c));
      const v = await viewOf(service, repo);
      expect((await act(service, v, ACTION, c, ["f.txt"])).ran.state).toBe("succeeded");
      expect(visible(repo)).toEqual(expected);
      expect(entryOf(repo, "f.txt")).toMatchObject({ mode: "100755" });
    }),
    TIMEOUT_MS,
  );
});

describe("action 3 with line-ending conversions and ident (research.md R2 P4, spec FR-054)", () => {
  const settings: [string, [string, string][], Files][] = [
    ["core.autocrlf=true", [["core.autocrlf", "true"]], {}],
    ["text eol=crlf", [], { ".gitattributes": "*.txt text eol=crlf\n" }],
    ["-text with CRLF bytes", [["core.autocrlf", "true"]], { ".gitattributes": "*.txt -text\n" }],
    ["ident", [], { ".gitattributes": "*.txt ident\n" }],
    ["ident and core.autocrlf=true", [["core.autocrlf", "true"]], { ".gitattributes": "*.txt ident\n" }],
  ];
  for (const [name, config, attributes] of settings)
    caseTest(TASK, `${name}: the result equals Git's cherry-pick`, SHELL, () =>
      withService({ name: "t059-p4" }, async (service) => {
        const eol = name.startsWith("-text") ? "\r\n" : "\n";
        const body = (edits: Record<number, string>) => `$Id$${eol}${lines(20, edits, eol)}`;
        const { repo, c } = pickFixture("p4", { ...attributes, "a.txt": body({}) }, { "a.txt": body({ 5: "c five" }) }, [{ "a.txt": body({ 15: "main" }) }], config);
        g(repo, ["rm", "-q", "--cached", "-r", "."]);
        g(repo, ["reset", "-q", "--hard"]);
        const expected = oracle(repo, PICK(c));
        const v = await viewOf(service, repo);
        expect((await act(service, v, ACTION, c, ["a.txt"])).ran.state).toBe("succeeded");
        expect(visible(repo)).toEqual(expected);
      }),
      TIMEOUT_MS,
    );
});

describe("action 3 on commits and identities (spec FR-055, FR-059)", () => {
  caseTest(TASK, "a root commit of another history adds its files, as Git's cherry-pick does", SHELL, () =>
    withService({ name: "t059-root" }, async (service) => {
      const repo = init("root");
      commit(repo, { "main.txt": "m\n" }, "main root");
      g(repo, ["checkout", "-q", "--orphan", "other"]);
      g(repo, ["rm", "-q", "-r", "--cached", "."]);
      put(repo, { "main.txt": null });
      const c = commit(repo, { "r.txt": "root\n" }, "other root");
      g(repo, ["checkout", "-q", "-f", "main"]);
      const expected = oracle(repo, PICK(c));
      const v = await viewOf(service, repo);
      const { reviewed, ran } = await act(service, v, ACTION, c, ["r.txt"]);
      expect(reviewed.plan).toMatchObject({ added: 1 });
      expect(ran.state).toBe("succeeded");
      expect(visible(repo)).toEqual(expected);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "merge parent 2 equals git cherry-pick -m 2", SHELL, () =>
    withService({ name: "t059-merge" }, async (service) => {
      const repo = init("merge");
      commit(repo, { "f.txt": BASE, "g.txt": BASE }, "P");
      g(repo, ["checkout", "-q", "-b", "side"]);
      commit(repo, { "g.txt": lines(20, { 3: "side" }) }, "side");
      g(repo, ["checkout", "-q", "-b", "topic", "main"]);
      commit(repo, { "f.txt": lines(20, { 9: "topic nine" }) }, "topic");
      g(repo, ["merge", "-q", "--no-ff", "--no-edit", "side"]);
      const m = text(repo, ["rev-parse", "HEAD"]).trim();
      g(repo, ["checkout", "-q", "main"]);
      commit(repo, { "f.txt": lines(20, { 18: "main" }) }, "main");
      const expected = oracle(repo, ["cherry-pick", "--no-commit", "-m", "2", m]);
      const v = await viewOf(service, repo);
      const { reviewed, ran } = await act(service, v, ACTION, m, ["f.txt"], { parent: 1 });
      expect(reviewed.plan).toMatchObject({ parent: 2 });
      expect(ran.state).toBe("succeeded");
      expect(visible(repo)).toEqual(expected);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "an already applied change refuses nothing-to-revert; Git's cherry-pick changes no byte (research.md R6 risk 5)", SHELL, () =>
    withService({ name: "t059-applied" }, async (service) => {
      const { repo, c } = pickFixture("applied", { "f.txt": BASE, "b.bin": Uint8Array.of(0, 1) }, { "f.txt": C_TEXT, "b.bin": Uint8Array.of(0, 2) });
      g(repo, PICK(c));
      quit(repo);
      g(repo, ["commit", "-q", "--no-verify", "-m", "picked"]);
      const v = await viewOf(service, repo);
      for (const path of ["f.txt", "b.bin"]) expect({ path, refusal: await refused(service, v, repo, ACTION, c, [path]) }).toEqual({ path, refusal: { state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "nothing-to-revert" } } });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a binary file with a third content refuses binary (spec FR-059)", SHELL, () =>
    withService({ name: "t059-binary" }, async (service) => {
      const { repo, c } = pickFixture("binary", { "b.bin": Uint8Array.of(0, 1, 0) }, { "b.bin": Uint8Array.of(0, 2, 0) }, [{ "b.bin": Uint8Array.of(0, 3, 0) }]);
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["b.bin"])).toEqual({ state: "failed", code: "UNSUPPORTED_COMPARISON", result: { reason: "binary", files: [{ path: b64("b.bin"), reason: "binary" }], more: 0 } });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a renamed row whose old path is above 1 MiB refuses size (spec FR-058)", SHELL, () =>
    withService({ name: "t059-rename-size" }, async (service) => {
      const big = `${"x".repeat(MIB)}\n`;
      const { repo, c } = pickFixture("rename-size", { "old.txt": `${big}a\n`, "keep.txt": "k\n" }, { "old.txt": null, "new.txt": `${big}b\n` });
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["new.txt"])).toEqual({ state: "failed", code: "UNSUPPORTED_COMPARISON", result: { reason: "size", files: [{ path: b64("old.txt"), reason: "size" }], more: 0 } });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a commit in the history of HEAD whose change a later commit reverted applies again, with outside false", SHELL, () =>
    withService({ name: "t059-again" }, async (service) => {
      const repo = init("again");
      commit(repo, { "f.txt": BASE }, "P");
      const c = commit(repo, { "f.txt": C_TEXT }, "C");
      g(repo, ["revert", "--no-edit", c]);
      const expected = oracle(repo, PICK(c));
      const v = await viewOf(service, repo);
      const { reviewed, ran } = await act(service, v, ACTION, c, ["f.txt"]);
      expect(reviewed.plan).toMatchObject({ outside: false });
      expect(ran.state).toBe("succeeded");
      expect(visible(repo)).toEqual(expected);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "an already applied rename refuses nothing-to-revert (data-model §5.4)", SHELL, () =>
    withService({ name: "t059-rename-applied" }, async (service) => {
      const { repo, c } = pickFixture("rename-applied", { "old.txt": lines(12), "keep.txt": "k\n" }, { "old.txt": null, "new.txt": lines(12, { 3: "c3" }) });
      g(repo, PICK(c));
      quit(repo);
      // The staged rename record pairs exactly the row's two paths.
      expect(text(repo, ["status", "--porcelain=v2"]).split("\n").some((l) => l.startsWith("2 R"))).toBe(true);
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["new.txt"])).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "nothing-to-revert" } });
    }),
    TIMEOUT_MS,
  );
});
