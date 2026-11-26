// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 T060: action 4 `history-reset-to-commit-files` (spec US6, FR-063 to FR-065, SC-003; plan.md D6a; data-model §5.5).
// Oracles (plan.md D13): `git checkout C -- <path>` for M and A rows and the new path of R; `git restore --source=C --staged --worktree -- <path>` for D rows.

import { describe, expect } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { withService } from "./hunk-harness";
import { act, b64, commit, entryOf, g, init, lines, MIB, oracle, put, refused, stage, SUCCEEDED_RUN, text, TIMEOUT_MS, viewOf, visible, type Files } from "./history-revert-harness";
import { caseTest, type Capability, type Service } from "./service-harness";

for (const module of ["history-revert", "revert", "workbench-review", "commit-changes", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T060";
const SHELL: Capability[] = ["shell-double"];
const ACTION = "history-reset-to-commit-files";
const BASE = lines(20);
const frames = (service: Service, type: string) => service.runner.frames.filter((f) => f.type === type) as Record<string, unknown>[];

// P on main, C on `side`, then `later` commits on main. HEAD is main.
function sideFixture(name: string, before: Files, change: Files, later: Files[] = [], config: [string, string][] = []): { repo: string; c: string } {
  const repo = init(name, config);
  commit(repo, before, "P");
  g(repo, ["checkout", "-q", "-b", "side"]);
  const c = commit(repo, change, "C");
  g(repo, ["checkout", "-q", "main"]);
  for (const files of later) commit(repo, files, "later");
  return { repo, c };
}

describe("action 4 equals Git's checkout and restore from the commit", () => {
  caseTest(TASK, "M, A, D, and R rows; the old path of R stays unchanged; the plan lists local files", SHELL, () =>
    withService({ name: "t060-rows" }, async (service) => {
      const { repo, c } = sideFixture("rows", { "m.txt": BASE, "d.txt": "d\n", "old.txt": lines(12), "keep.txt": "k\n" }, { "m.txt": lines(20, { 5: "c" }), "deep/a.txt": "a\n", "d.txt": null, "old.txt": null, "new.txt": lines(12, { 3: "c3" }) }, [{ "m.txt": lines(20, { 15: "main" }) }]);
      put(repo, { "m.txt": lines(20, { 15: "main", 1: "local" }) });
      const expected = oracle(repo, ["checkout", c, "--", "m.txt", "deep/a.txt", "new.txt"], ["restore", `--source=${c}`, "--staged", "--worktree", "--", "d.txt"]);
      const v = await viewOf(service, repo);
      const { reviewed, ran } = await act(service, v, ACTION, c, ["m.txt", "deep/a.txt", "d.txt", "new.txt"]);
      expect(reviewed.plan).toMatchObject({ count: 4, deleted: 1, renamed: 1, unchanged: 0, local: { count: 1, paths: [b64("m.txt")] }, outside: true });
      expect({ state: ran.state, result: ran.result }).toEqual({ state: "succeeded", result: SUCCEEDED_RUN(ACTION, 4, { foldersCreated: [b64("deep")] }) });
      expect(visible(repo)).toEqual(expected);
      expect(readFileSync(join(repo, "old.txt"), "utf8")).toBe(lines(12));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "binary, CRLF, ident, and working-tree-encoding files equal git checkout C -- path (spec FR-063)", SHELL, () =>
    withService({ name: "t060-forms" }, async (service) => {
      const attributes = ".gitattributes";
      const { repo, c } = sideFixture(
        "forms",
        { [attributes]: "*.crlf text eol=crlf\ni.txt ident\nw.txt working-tree-encoding=UTF-16LE\n", "b.bin": Uint8Array.of(0, 1), "c.crlf": "a\r\nb\r\n", "i.txt": "$Id$\na\n", "w.txt": Buffer.from("w1\n", "utf16le") },
        { "b.bin": Uint8Array.of(0, 2), "c.crlf": "a\r\nB\r\n", "i.txt": "$Id$\nA\n", "w.txt": Buffer.from("w2\n", "utf16le") },
        [{ "b.bin": Uint8Array.of(0, 3) }],
      );
      const expected = oracle(repo, ["checkout", c, "--", "b.bin", "c.crlf", "i.txt", "w.txt"]);
      const v = await viewOf(service, repo);
      const { ran } = await act(service, v, ACTION, c, ["b.bin", "c.crlf", "i.txt", "w.txt"]);
      expect(ran.state).toBe("succeeded");
      expect(visible(repo)).toEqual(expected);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a D file above 1 MiB is deleted with only its size and last-write time bound", SHELL, () =>
    withService({ name: "t060-big" }, async (service) => {
      const { repo, c } = sideFixture("big", { "big.bin": new Uint8Array(MIB + 1).fill(3), "keep.txt": "k\n" }, { "big.bin": null });
      const v = await viewOf(service, repo);
      expect((await act(service, v, ACTION, c, ["big.bin"])).ran.state).toBe("succeeded");
      expect({ file: existsSync(join(repo, "big.bin")), entry: entryOf(repo, "big.bin") }).toEqual({ file: false, entry: "absent" });
      expect(frames(service, "fileDelete").flatMap((f) => (f.entries as { expected: Record<string, unknown> }[]).map((e) => Object.keys(e.expected).sort()))).toEqual([["kind", "lastWrite", "size"]]);
    }),
    TIMEOUT_MS,
  );
});

describe("action 4 refusals and the no-write rule (data-model §5.3, §5.5; spec FR-063, FR-065)", () => {
  caseTest(TASK, "a nested .git refuses nested-repository; a disk name refuses in-the-way; an untracked file at a D path refuses untracked", SHELL, () =>
    withService({ name: "t060-way" }, async (service) => {
      const { repo, c } = sideFixture("way", { "d.txt": "d\n", "keep.txt": "k\n" }, { "sub/n.txt": "n\n", "x.txt": "x\n", "d.txt": null });
      put(repo, { "sub/other.txt": "o\n", "x.txt": "in the way\n" });
      g(join(repo, "sub"), ["init", "-q"]);
      g(repo, ["rm", "-q", "--cached", "d.txt"]);
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["sub/n.txt"])).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "nested-repository" } });
      expect(await refused(service, v, repo, ACTION, c, ["x.txt"])).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "in-the-way", files: [{ path: b64("x.txt"), reason: "in-the-way" }], more: 0 } });
      expect(await refused(service, v, repo, ACTION, c, ["d.txt"])).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "untracked", files: [{ path: b64("d.txt"), reason: "untracked" }], more: 0 } });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a name that differs only in letter case refuses path", [...SHELL, "windows-path-rules"], () =>
    withService({ name: "t060-case" }, async (service) => {
      const { repo, c } = sideFixture("case", { "keep.txt": "k\n" }, { "Readme.txt": "c\n" }, [{ "README.txt": "main\n" }]);
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["Readme.txt"])).toEqual({ state: "failed", code: "UNSUPPORTED_COMPARISON", result: { reason: "path", files: [{ path: b64("Readme.txt"), reason: "path" }], more: 0 } });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "the no-write rule: action 4 and action 2 refuse nothing-to-revert when every path already holds the target version", SHELL, () =>
    withService({ name: "t060-nowrite" }, async (service) => {
      const repo = init("nowrite");
      commit(repo, { "f.txt": BASE }, "P");
      const c = commit(repo, { "f.txt": lines(20, { 5: "c" }) }, "C");
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["f.txt"])).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "nothing-to-revert" } });
      commit(repo, { "f.txt": BASE }, "back to P");
      expect(await refused(service, v, repo, "history-reset-files", c, ["f.txt"])).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "nothing-to-revert" } });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a staged rename that pairs exactly the row's paths follows the R row (nothing-to-revert); a staged rename outside the row gives STALE_SELECTION", SHELL, () =>
    withService({ name: "t060-rename" }, async (service) => {
      const { repo, c } = sideFixture("rename", { "old.txt": lines(12), "keep.txt": "k\n", "x.txt": "x\n" }, { "old.txt": null, "new.txt": lines(12, { 3: "c3" }), "x.txt": "x2\n" });
      // Git's own checkout of the commit's rename leaves the exact pair as a staged rename record.
      g(repo, ["checkout", c, "--", "new.txt"]);
      g(repo, ["rm", "-q", "old.txt"]);
      expect(text(repo, ["status", "--porcelain=v2"]).split("\n").filter((l) => l.startsWith("2 R")).length).toBe(1);
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["new.txt"])).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "nothing-to-revert" } });
      g(repo, ["mv", "x.txt", "moved.txt"]);
      expect(await refused(service, v, repo, ACTION, c, ["x.txt"])).toEqual({ state: "failed", code: "STALE_SELECTION", result: undefined });
      void stage;
    }),
    TIMEOUT_MS,
  );
});
