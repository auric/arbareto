// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 T017: action 2 `history-reset-files` (spec US2, FR-024 to FR-028, FR-038, SC-003; plan.md D6; data-model §5.2, §5.3).
// Oracles (plan.md D13): `git checkout P -- <path>` for modified and deleted files; `git restore --source=P --staged --worktree -- <old> <new>` for added and renamed files.

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statfsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { withService } from "./hunk-harness";
import { act, b64, commit, entryOf, g, init, lines, MIB, oracle, put, refused, stage, SUCCEEDED_RUN, text, TIMEOUT_MS, viewOf, visible } from "./history-revert-harness";
import { caseTest, type Capability, type Service } from "./service-harness";

for (const module of ["history-revert", "revert", "workbench-review", "commit-changes", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T017";
const SHELL: Capability[] = ["shell-double"];
const ACTION = "history-reset-files";
const BASE = lines(20);
const frames = (service: Service, type: string) => service.runner.frames.filter((f) => f.type === type) as Record<string, unknown>[];

describe("action 2 equals Git's checkout and restore from the parent (plan.md D13)", () => {
  caseTest(TASK, "modified and deleted files with later and local changes equal git checkout P -- path; the plan lists local and later files", SHELL, () =>
    withService({ name: "t017-md" }, async (service) => {
      const repo = init("md");
      const p = commit(repo, { "m.txt": BASE, "d.txt": "gone\n", "keep.txt": "k\n" }, "P");
      const c = commit(repo, { "m.txt": lines(20, { 5: "c five" }), "d.txt": null }, "C");
      commit(repo, { "m.txt": lines(20, { 5: "c five", 15: "later" }) }, "later");
      put(repo, { "m.txt": lines(20, { 5: "c five", 15: "later", 1: "staged" }) });
      stage(repo, "m.txt");
      const expected = oracle(repo, ["checkout", p, "--", "m.txt", "d.txt"]);
      const v = await viewOf(service, repo);
      const { reviewed, ran } = await act(service, v, ACTION, c, ["m.txt", "d.txt"]);
      expect(reviewed.plan).toMatchObject({ count: 2, added: 0, renamed: 0, local: { count: 1, paths: [b64("m.txt")] }, later: { count: 1, paths: [b64("m.txt")] }, parent: null, outside: false });
      expect({ state: ran.state, result: ran.result }).toEqual({ state: "succeeded", result: SUCCEEDED_RUN(ACTION, 2) });
      expect(visible(repo)).toEqual(expected);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "added and renamed files equal git restore --source=P --staged --worktree -- <old> <new>", SHELL, () =>
    withService({ name: "t017-ar" }, async (service) => {
      const repo = init("ar");
      const p = commit(repo, { "old.txt": lines(12), "keep.txt": "k\n" }, "P");
      const c = commit(repo, { "a.txt": "added\n", "old.txt": null, "new.txt": lines(12, { 3: "c three" }) }, "C");
      const expected = oracle(repo, ["restore", `--source=${p}`, "--staged", "--worktree", "--", "a.txt", "old.txt", "new.txt"]);
      const v = await viewOf(service, repo);
      const { reviewed, ran } = await act(service, v, ACTION, c, ["a.txt", "new.txt"]);
      expect(reviewed.plan).toMatchObject({ count: 2, added: 1, renamed: 1 });
      expect({ state: ran.state, result: ran.result }).toEqual({ state: "succeeded", result: SUCCEEDED_RUN(ACTION, 2) });
      expect(visible(repo)).toEqual(expected);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "binary and CRLF files, and a tracked file at a deleted path, equal git checkout P -- path", SHELL, () =>
    withService({ name: "t017-bin" }, async (service) => {
      const repo = init("bin");
      const p = commit(repo, { ".gitattributes": "*.crlf text eol=crlf\n", "b.bin": Uint8Array.of(0, 1, 2, 0, 3), "c.crlf": "a\r\nb\r\n", "d.txt": "old d\n" }, "P");
      const c = commit(repo, { "b.bin": Uint8Array.of(0, 9, 0), "c.crlf": "a\r\nB\r\n", "d.txt": null }, "C");
      commit(repo, { "d.txt": "a new file at the deleted path\n" }, "later");
      const expected = oracle(repo, ["checkout", p, "--", "b.bin", "c.crlf", "d.txt"]);
      const v = await viewOf(service, repo);
      const { ran } = await act(service, v, ACTION, c, ["b.bin", "c.crlf", "d.txt"]);
      expect({ state: ran.state, result: ran.result }).toEqual({ state: "succeeded", result: SUCCEEDED_RUN(ACTION, 3) });
      expect(visible(repo)).toEqual(expected);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a restored file in a missing folder creates the folders, and a delete leaves its empty folder (spec FR-038)", SHELL, () =>
    withService({ name: "t017-folders" }, async (service) => {
      const repo = init("folders");
      commit(repo, { "deep/er/f.txt": BASE, "keep.txt": "k\n" }, "P");
      const c = commit(repo, { "deep/er/f.txt": null, "sub/only.txt": "only\n" }, "C");
      // Git's own checkout removes the folders of a deleted file. The fixture does the same.
      put(repo, { deep: null });
      const v = await viewOf(service, repo);
      const { ran } = await act(service, v, ACTION, c, ["deep/er/f.txt", "sub/only.txt"]);
      expect({ state: ran.state, result: ran.result }).toEqual({ state: "succeeded", result: SUCCEEDED_RUN(ACTION, 2, { foldersCreated: [b64("deep"), b64("deep/er")] }) });
      expect({ restored: readFileSync(join(repo, "deep", "er", "f.txt"), "utf8"), gone: existsSync(join(repo, "sub", "only.txt")), folder: existsSync(join(repo, "sub")) }).toEqual({ restored: BASE, gone: false, folder: true });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "an added file above 1 MiB is deleted with only its size and last-write time bound", SHELL, () =>
    withService({ name: "t017-big" }, async (service) => {
      const repo = init("big");
      commit(repo, { "keep.txt": "k\n" }, "P");
      const c = commit(repo, { "big.bin": new Uint8Array(MIB + 1).fill(7) }, "C");
      const v = await viewOf(service, repo);
      const { ran } = await act(service, v, ACTION, c, ["big.bin"]);
      expect({ state: ran.state, result: ran.result }).toEqual({ state: "succeeded", result: SUCCEEDED_RUN(ACTION, 1) });
      expect({ file: existsSync(join(repo, "big.bin")), entry: entryOf(repo, "big.bin") }).toEqual({ file: false, entry: "absent" });
      const expected = frames(service, "fileDelete").flatMap((f) => (f.entries as { expected: Record<string, unknown> }[]).map((e) => Object.keys(e.expected).sort()));
      expect(expected).toEqual([["kind", "lastWrite", "size"]]);
    }),
    TIMEOUT_MS,
  );
});

describe("action 2 refusals and the no-write rule (data-model §5.2, §5.3; spec FR-024)", () => {
  caseTest(TASK, "an untracked file at an added path refuses untracked, and a disk name at a deleted path refuses in-the-way", SHELL, () =>
    withService({ name: "t017-way" }, async (service) => {
      const repo = init("way");
      commit(repo, { "d.txt": "d\n", "keep.txt": "k\n" }, "P");
      const c = commit(repo, { "a.txt": "a\n", "d.txt": null }, "C");
      g(repo, ["rm", "-q", "--cached", "a.txt"]);
      put(repo, { "d.txt": "a name in the way\n" });
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["a.txt", "d.txt"])).toEqual({
        state: "failed",
        code: "WORKBENCH_UNAVAILABLE",
        result: { reason: "untracked", files: [{ path: b64("a.txt"), reason: "untracked" }, { path: b64("d.txt"), reason: "in-the-way" }], more: 0 },
      });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a path that equals its parent version gets no write; a set without a write refuses nothing-to-revert", SHELL, () =>
    withService({ name: "t017-nowrite" }, async (service) => {
      const repo = init("nowrite");
      commit(repo, { "a.txt": BASE, "b.txt": BASE }, "P");
      const c = commit(repo, { "a.txt": lines(20, { 5: "c" }), "b.txt": lines(20, { 5: "c" }) }, "C");
      commit(repo, { "b.txt": BASE }, "later");
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["b.txt"])).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "nothing-to-revert" } });
      const { ran } = await act(service, v, ACTION, c, ["a.txt", "b.txt"]);
      expect({ state: ran.state, result: ran.result }).toEqual({ state: "succeeded", result: SUCCEEDED_RUN(ACTION, 1) });
      expect(frames(service, "fileReplace").map((f) => String(f.path).split(/[\\/]/).at(-1))).toEqual(["a.txt"]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a staged rename that pairs exactly the row's paths follows the R row (nothing-to-revert); a staged rename outside the row gives STALE_SELECTION", SHELL, () =>
    withService({ name: "t017-rename" }, async (service) => {
      const repo = init("rename");
      const p = commit(repo, { "old.txt": lines(12), "x.txt": lines(9), "keep.txt": "k\n" }, "P");
      const c = commit(repo, { "old.txt": null, "new.txt": lines(12, { 3: "c three" }), "keep.txt": "k2\n" }, "C");
      // Git's own reset of the rename leaves the exact pair as a staged rename record.
      g(repo, ["restore", `--source=${p}`, "--staged", "--worktree", "--", "old.txt", "new.txt"]);
      expect(text(repo, ["status", "--porcelain=v2"]).split("\n").filter((l) => l.startsWith("2 R")).length).toBe(1);
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["new.txt"])).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "nothing-to-revert" } });
      // keep.txt -> moved.txt: a staged rename of a target path with a path outside the row.
      g(repo, ["mv", "keep.txt", "moved.txt"]);
      expect(await refused(service, v, repo, ACTION, c, ["keep.txt"])).toEqual({ state: "failed", code: "STALE_SELECTION", result: undefined });
    }),
    TIMEOUT_MS,
  );
});

// Spec SC-003 and plan.md B8: one 1 GiB file. The case needs free disk for the blobs and the copies.
const GIB = 1024 * MIB;
const freeDisk = (() => {
  try {
    const s = statfsSync(tmpdir());
    return s.bavail * s.bsize;
  } catch {
    return 0;
  }
})();
const bigCase = freeDisk >= 8 * GIB ? test : test.skip;
if (freeDisk < 8 * GIB) console.log(`SKIP ${TASK} the 1 GiB reset: free disk below 8 GiB (unverified)`);
describe("action 2 on a 1 GiB file (plan.md B8)", () => {
  bigCase(
    "a 1 GiB file resets to its parent version",
    () =>
      withService({ name: "t017-gib" }, async (service) => {
        const repo = init("gib");
        const chunk = new Uint8Array(MIB).map((_, i) => i % 251);
        const big = join(repo, "huge.bin");
        writeFileSync(big, new Uint8Array(0));
        for (let i = 0; i < 1024; i++) writeFileSync(big, chunk, { flag: "a" });
        commit(repo, {}, "P");
        const pEntry = entryOf(repo, "huge.bin");
        writeFileSync(big, Uint8Array.of(1, 2, 3), { flag: "a" });
        const c = commit(repo, {}, "C");
        const v = await viewOf(service, repo);
        const started = performance.now();
        const { ran } = await act(service, v, ACTION, c, ["huge.bin"]);
        console.log(`OBSERVATION T017: 1 GiB reset ms=${Math.round(performance.now() - started)}`);
        const hash = text(repo, ["hash-object", "--no-filters", "huge.bin"]).trim();
        expect({ state: ran.state, entry: entryOf(repo, "huge.bin"), size: Bun.file(big).size, hash }).toEqual({ state: "succeeded", entry: pEntry, size: GIB, hash: (pEntry as { oid: string }).oid });
      }),
    1_200_000,
  );
});
