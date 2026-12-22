// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T026 and T059: Continue and Skip of a rebase (plan.md D8 Continue and Skip table, D9), the Edit-stop staging of plan.md D10, and the plan removal of plan.md D5.

import { describe, expect } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { INTERACTIVE_REBASE_COMMITS } from "../../src/contracts/limits";
import { planFor, stopKind, sweepPlans } from "../../src/git-service/rebase-state";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { applyHunk, blobOf, compare, copyRepo, git, gitText, outcome, putHook, readOk, selectHunks, SUCCEEDED, withService } from "./hunk-harness";
import { commitsAfter, ownRebase, reviewRebase, sendRun, startRebase, twin, type Row } from "./rebase-oracle";
import { caseTest, type RegistrationResult, type Service, type ServiceResponse } from "./service-harness";
import { reviewed, reviewSync, sendSync, until } from "./sync-harness";

for (const module of ["interactive-rebase", "rebase-state", "sync-review", "sync-integrate", "file-publish", "hunk-publish", "multi-publish", "commit-review"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);

useFixtureRoot();

const TASK = "T026";
const SHELL = ["shell-double"] as const;
const TIMEOUT_MS = 180_000;
const files = (names: string[]) => names.map((n) => ({ file: `${n}.txt`, text: `${n}\n`, message: `${n}\n` }));
const unavailable = (reason: string) => ({ state: "failed", code: "SYNC_UNAVAILABLE", result: { reason } });
const refusal = (r: { state: string; code?: string; result?: unknown }) => ({ state: r.state, code: r.code, result: r.result });

async function target(service: Service, repo: string): Promise<RegistrationResult> {
  const r = await service.register(repo);
  return { ...r, generation: (await readOk(service, r.repositoryId)).generation };
}
async function act(service: Service, repo: string, action: "continue" | "skip"): Promise<ServiceResponse<Record<string, unknown>>> {
  const r = await target(service, repo);
  return service.response<Record<string, unknown>>(sendSync(service, r, (await reviewed(service, r, { action })).syncReviewToken));
}
const rebasing = (repo: string) => existsSync(gitText(repo, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-merge"]).trim());
const tip = (repo: string) => gitText(repo, ["rev-parse", "refs/heads/main"]).trim();
const stopOf = (started: Awaited<ReturnType<typeof startRebase>>) => (started.run?.result as { outcome: string; rebase: { kind: string } }).rebase?.kind;

describe("Continue and Skip of a rebase (plan.md D9)", () => {
  caseTest(TASK, "Continue refuses unstaged-changes at an own conflict stop and at a foreign Edit stop (FR-044)", SHELL, () =>
    withService({ name: "f023-unstaged" }, async (service) => {
      const t = twin("unstaged", [{ file: "x.txt", text: "x\n", message: "x\n" }, { file: "f.txt", text: "one\n", message: "one\n" }, { file: "f.txt", text: "two\n", message: "two\n" }]);
      const [x, one, two] = t.ids as [string, string, string];
      const started = await startRebase(service, t.app, t.base, [{ oid: x, action: "pick" }, { oid: two, action: "pick" }, { oid: one, action: "pick" }]);
      expect(stopOf(started)).toBe("conflict");
      writeFileSync(join(t.app, "f.txt"), "two\n");
      git(t.app, ["add", "--", "f.txt"]);
      writeFileSync(join(t.app, "x.txt"), "unstaged\n");
      expect(refusal(await reviewSync(service, await target(service, t.app), { action: "continue" }))).toEqual(unavailable("unstaged-changes"));

      // Git's own `rebase -i` writes no Arbareto marker, so this stop is foreign.
      ownRebase(t.own, t.base, [{ oid: x, action: "pick" }, { oid: one, action: "edit" }, { oid: two, action: "pick" }]);
      expect(rebasing(t.own)).toBe(true);
      writeFileSync(join(t.own, "x.txt"), "unstaged\n");
      expect(refusal(await reviewSync(service, await target(service, t.own), { action: "continue" }))).toEqual(unavailable("unstaged-changes"));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "Continue after a conflict at a Reword delivers the prepared message (FR-033, FR-044)", SHELL, () =>
    withService({ name: "f023-reword-conflict" }, async (service) => {
      const t = twin("reword-conflict", [{ file: "f.txt", text: "x\n", message: "x\n" }, { file: "f.txt", text: "y\n", message: "y\n" }]);
      const [x, y] = t.ids as [string, string];
      const started = await startRebase(service, t.app, t.base, [{ oid: x, action: "drop" }, { oid: y, action: "reword" }], [{ oid: y, text: "Y prepared\n\nbody\n" }]);
      expect(stopOf(started)).toBe("conflict");
      writeFileSync(join(t.app, "f.txt"), "y\n");
      git(t.app, ["add", "--", "f.txt"]);
      expect((await act(service, t.app, "continue")).state).toBe("succeeded");
      expect(rebasing(t.app)).toBe(false);
      expect(gitText(t.app, ["log", "-1", "--format=%B"])).toBe("Y prepared\n\nbody\n\n");
      expect(gitText(t.app, ["rev-list", "--count", `${t.base}..HEAD`]).trim()).toBe("1");
      expect(readdirSync(service.runner.rebasePlans)).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "Skip at a conflict runs with the plan, so a later Reword gets its prepared message (FR-044)", SHELL, () =>
    withService({ name: "f023-skip-plan" }, async (service) => {
      const t = twin("skip-plan", [{ file: "f.txt", text: "x\n", message: "x\n" }, { file: "f.txt", text: "y\n", message: "y\n" }, { file: "c.txt", text: "c\n", message: "c\n" }]);
      const [x, y, c] = t.ids as [string, string, string];
      const started = await startRebase(service, t.app, t.base, [{ oid: x, action: "drop" }, { oid: y, action: "pick" }, { oid: c, action: "reword" }], [{ oid: c, text: "C prepared\n" }]);
      expect(stopOf(started)).toBe("conflict");
      expect((await act(service, t.app, "skip")).state).toBe("succeeded");
      expect(rebasing(t.app)).toBe(false);
      expect(gitText(t.app, ["log", "--format=%s", `${t.base}..HEAD`]).trim()).toBe("C prepared");
      expect(existsSync(join(t.app, "f.txt"))).toBe(false);
      expect(readdirSync(service.runner.rebasePlans)).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "Continue with a staged change amends the stopped commit, keeps its message, and equals Git's own Continue", SHELL, () =>
    withService({ name: "f023-amend" }, async (service) => {
      const t = twin("amend", files(["a", "b", "c"]));
      const [a, b, c] = t.ids as [string, string, string];
      const rows: Row[] = [{ oid: a, action: "pick" }, { oid: b, action: "edit" }, { oid: c, action: "pick" }];
      expect(stopOf(await startRebase(service, t.app, t.base, rows))).toBe("edit");
      ownRebase(t.own, t.base, rows);
      for (const repo of [t.app, t.own]) {
        writeFileSync(join(repo, "b.txt"), "b changed\n");
        git(repo, ["add", "--", "b.txt"]);
      }
      expect((await act(service, t.app, "continue")).state).toBe("succeeded");
      git(t.own, ["rebase", "--continue"], { env: { GIT_EDITOR: ":" } });
      expect(rebasing(t.app)).toBe(false);
      expect(gitText(t.app, ["log", "-1", "--format=%B", "HEAD~1"])).toBe("b\n\n");
      expect(commitsAfter(t.app, t.base)).toEqual(commitsAfter(t.own, t.base));
    }),
    TIMEOUT_MS,
  );
});

describe("Edit-stop staging (plan.md D10, FR-043)", () => {
  caseTest(TASK, "at an Edit stop, file, hunk, and line staging work, and Commit and Amend refuse OPERATION_IN_PROGRESS", SHELL, () =>
    withService({ name: "f023-edit-stage" }, async (service) => {
      const t = twin("edit-stage", files(["a", "b", "c", "d"]));
      const [a, b, c, d] = t.ids as [string, string, string, string];
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "pick" }, { oid: b, action: "pick" }, { oid: c, action: "edit" }, { oid: d, action: "pick" }]))).toBe("edit");
      writeFileSync(join(t.app, "a.txt"), "a\nA2\n");
      writeFileSync(join(t.app, "b.txt"), "b\nB2\n");
      writeFileSync(join(t.app, "c.txt"), "c\nC2\nC3\n");
      const { repositoryId } = await service.register(t.app);
      const hash = (text: string) => gitText(t.app, ["hash-object", "--stdin"], { input: Buffer.from(text) }).trim();

      const file = await compare(service, repositoryId, "a.txt", "unstaged");
      expect(outcome(await service.request("applyFile", { comparisonId: file.comparisonId, snapshotId: file.read.snapshotId, direction: "stage" }, { repositoryId, repositoryGeneration: file.read.generation }))).toEqual(SUCCEEDED);
      expect(blobOf(t.app, "a.txt")).toBe(hash("a\nA2\n"));

      const hunk = await selectHunks(service, repositoryId, "b.txt", "unstaged");
      expect(outcome(await applyHunk(service, repositoryId, hunk, hunk.hunkIds[0]!, "stage"))).toEqual(SUCCEEDED);
      expect(blobOf(t.app, "b.txt")).toBe(hash("b\nB2\n"));

      const lines = await selectHunks(service, repositoryId, "c.txt", "unstaged");
      expect(outcome(await applyHunk(service, repositoryId, lines, lines.hunkIds[0]!, "stage", { lines: [2] }))).toEqual(SUCCEEDED);
      expect(blobOf(t.app, "c.txt")).toBe(hash("c\nC2\n"));

      for (const amend of [false, true]) {
        const read = await readOk(service, repositoryId);
        const response = await service.request("reviewCommit", { snapshotId: read.snapshotId, ...(amend ? { amend: true } : {}) }, { repositoryId, repositoryGeneration: read.generation });
        expect({ amend, ...refusal(response) }).toEqual({ amend, state: "failed", code: "OPERATION_IN_PROGRESS", result: undefined });
      }
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "at an Edit stop, file and hunk unstaging work", SHELL, () =>
    withService({ name: "f023-edit-unstage" }, async (service) => {
      const t = twin("edit-unstage", files(["a", "b", "c"]));
      const [a, b, c] = t.ids as [string, string, string];
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "pick" }, { oid: b, action: "edit" }, { oid: c, action: "pick" }]))).toBe("edit");
      writeFileSync(join(t.app, "a.txt"), "a\nA2\n");
      writeFileSync(join(t.app, "b.txt"), "b\nB2\n");
      git(t.app, ["add", "--", "a.txt", "b.txt"]);
      const { repositoryId } = await service.register(t.app);
      const hash = (text: string) => gitText(t.app, ["hash-object", "--stdin"], { input: Buffer.from(text) }).trim();

      const file = await compare(service, repositoryId, "a.txt", "staged");
      expect(outcome(await service.request("applyFile", { comparisonId: file.comparisonId, snapshotId: file.read.snapshotId, direction: "unstage" }, { repositoryId, repositoryGeneration: file.read.generation }))).toEqual(SUCCEEDED);
      expect(blobOf(t.app, "a.txt")).toBe(hash("a\n"));

      const hunk = await selectHunks(service, repositoryId, "b.txt", "staged");
      expect(outcome(await applyHunk(service, repositoryId, hunk, hunk.hunkIds[0]!, "unstage"))).toEqual(SUCCEEDED);
      expect(blobOf(t.app, "b.txt")).toBe(hash("b\n"));
    }),
    TIMEOUT_MS,
  );

  // Plan.md D8 "Stop kind": an unreadable `amend` or `done` gives a typed failure, never `stopped`.
  caseTest(TASK, "an unreadable rebase-merge/amend or done gives GIT_FAILED in place of a stop kind", SHELL, async () => {
    const oid = "0".repeat(39) + "1";
    const kinds: Record<string, unknown> = {};
    for (const broken of ["none", "amend", "done"]) {
      const dir = fixtureDir(`f023-kind-${broken}`);
      for (const [entry, text] of [["amend", `${oid}\n`], ["done", `edit ${oid} b\n`]] as const) {
        if (entry === broken) mkdirSync(join(dir, entry));
        else writeFileSync(join(dir, entry), text);
      }
      kinds[broken] = await stopKind(dir, false);
    }
    expect(kinds).toEqual({ none: { value: "edit" }, amend: { code: "GIT_FAILED" }, done: { code: "GIT_FAILED" } });
  });

  // T062: file sets. Git's own `add` and `reset` in a copy are the oracle.
  type FileSet = { direction: "stage" | "unstage"; kind: string; paths: string[]; folder?: string };
  async function sendSet(service: Service, repositoryId: string, set: FileSet, before: () => void = () => {}) {
    const read = await readOk(service, repositoryId);
    const ids = read.entries.filter((e) => (e.category === "staged") === (set.direction === "unstage") && set.paths.includes(e.path)).map((e) => e.entryId);
    expect({ set, entries: ids.length }).toEqual({ set, entries: set.paths.length });
    before();
    const folder = set.folder === undefined ? {} : { folder: Buffer.from(set.folder).toString("base64") };
    return service.request("applyFiles", { snapshotId: read.snapshotId, entryIds: ids, direction: set.direction, kind: set.kind, ...folder }, { repositoryId });
  }
  const FOLDERS = [{ file: "a.txt", text: "a\n", message: "a\n" }, { file: "b.txt", text: "b\n", message: "b\n" }, { file: "src/c.txt", text: "c\n", message: "c\n" }, { file: "src/d.txt", text: "d\n", message: "d\n" }];
  const withSource = (repo: string) => mkdirSync(join(repo, "src"));
  const staged = (repo: string) => gitText(repo, ["ls-files", "-s", "-z"]);
  function changeFiles(repo: string): void {
    for (const name of ["a.txt", "b.txt", "src/c.txt"]) writeFileSync(join(repo, name), `${name} changed\n`);
    rmSync(join(repo, "src/d.txt"));
    writeFileSync(join(repo, "src/new.txt"), "new\n");
  }
  const ALL = ["a.txt", "b.txt", "src/c.txt", "src/d.txt", "src/new.txt"];
  const SOURCE = ALL.filter((path) => path.startsWith("src/"));

  caseTest("T062", "at an Edit stop, Stage and Unstage of several files, a folder, and all files equal Git's add and reset, and keep the working files", SHELL, () =>
    withService({ name: "f023-edit-sets" }, async (service) => {
      const t = twin("edit-sets", FOLDERS, withSource);
      const [a, b, c, d] = t.ids as [string, string, string, string];
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "pick" }, { oid: b, action: "pick" }, { oid: c, action: "pick" }, { oid: d, action: "edit" }]))).toBe("edit");
      changeFiles(t.app);
      const { repositoryId } = await service.register(t.app);
      const files = () => Object.fromEntries(ALL.map((path) => [path, existsSync(join(t.app, path)) ? readFileSync(join(t.app, path), "utf8") : null]));
      const before = files();
      const sets: [FileSet, string[]][] = [
        [{ direction: "stage", kind: "selected", paths: ["a.txt", "b.txt"] }, ["add", "--", "a.txt", "b.txt"]],
        [{ direction: "unstage", kind: "selected", paths: ["a.txt", "b.txt"] }, ["reset", "-q", "--", "a.txt", "b.txt"]],
        [{ direction: "stage", kind: "folder", folder: "src", paths: SOURCE }, ["add", "-A", "--", "src"]],
        [{ direction: "unstage", kind: "folder", folder: "src", paths: SOURCE }, ["reset", "-q", "--", "src"]],
        [{ direction: "stage", kind: "all-changes", paths: ALL }, ["add", "-A"]],
        [{ direction: "unstage", kind: "all-staged", paths: ALL }, ["reset", "-q"]],
      ];
      for (const [i, [set, oracle]] of sets.entries()) {
        const copy = copyRepo(t.app, `f023-edit-sets-oracle-${i}`);
        git(copy, oracle);
        expect({ set, ...outcome(await sendSet(service, repositoryId, set)) }).toEqual({ set, ...SUCCEEDED });
        expect({ set, index: staged(t.app) }).toEqual({ set, index: staged(copy) });
        expect({ set, files: files() }).toEqual({ set, files: before });
      }
      expect(rebasing(t.app)).toBe(true);
    }),
    TIMEOUT_MS,
  );

  caseTest("T062", "a file set refuses at a conflict stop and at a Stopped stop, and a kind change after the selection gives STALE_SELECTION", SHELL, () =>
    withService({ name: "f023-edit-sets-refuse" }, async (service) => {
      const t = twin("sets-kind", FOLDERS, withSource);
      const [a, b, c, d] = t.ids as [string, string, string, string];
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "pick" }, { oid: b, action: "pick" }, { oid: c, action: "pick" }, { oid: d, action: "edit" }]))).toBe("edit");
      changeFiles(t.app);
      const { repositoryId } = await service.register(t.app);
      const index = staged(t.app);
      const set: FileSet = { direction: "stage", kind: "selected", paths: ["a.txt", "b.txt"] };
      const amend = join(gitText(t.app, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-merge"]).trim(), "amend");
      expect(outcome(await sendSet(service, repositoryId, set, () => rmSync(amend)))).toEqual({ state: "failed", code: "STALE_SELECTION" });
      // Without `rebase-merge/amend`, the D8 kind is `stopped`.
      expect(outcome(await sendSet(service, repositoryId, set))).toEqual({ state: "rejected", code: "OPERATION_IN_PROGRESS" });
      expect(staged(t.app)).toBe(index);

      const x = twin("sets-conflict", [...files(["a", "b"]), { file: "f.txt", text: "x\n", message: "x\n" }, { file: "f.txt", text: "y\n", message: "y\n" }]);
      const [xa, xb, xx, xy] = x.ids as [string, string, string, string];
      expect(stopOf(await startRebase(service, x.app, x.base, [{ oid: xa, action: "pick" }, { oid: xb, action: "pick" }, { oid: xx, action: "drop" }, { oid: xy, action: "pick" }]))).toBe("conflict");
      for (const name of ["a.txt", "b.txt"]) writeFileSync(join(x.app, name), "changed\n");
      const conflict = staged(x.app);
      expect(outcome(await sendSet(service, (await service.register(x.app)).repositoryId, set))).toEqual({ state: "rejected", code: "OPERATION_IN_PROGRESS" });
      expect(staged(x.app)).toBe(conflict);
    }),
    TIMEOUT_MS,
  );

  // Checkpoint 5 is after the first compare of the stop kind, so only the compare under the index lock sees the change.
  caseTest("T062", "a kind change during the stage of a file set gives STALE_SELECTION and keeps the index", SHELL, () => {
    let amend: string | null = null;
    return withService({ name: "f023-edit-sets-lock", hunkCheckpoint: ({ step }) => void (step === 5 && amend !== null && rmSync(amend)) }, async (service) => {
      const t = twin("sets-lock", FOLDERS, withSource);
      const [a, b, c, d] = t.ids as [string, string, string, string];
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "pick" }, { oid: b, action: "pick" }, { oid: c, action: "pick" }, { oid: d, action: "edit" }]))).toBe("edit");
      changeFiles(t.app);
      const index = staged(t.app);
      const { repositoryId } = await service.register(t.app);
      amend = join(gitText(t.app, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-merge"]).trim(), "amend");
      expect(outcome(await sendSet(service, repositoryId, { direction: "stage", kind: "selected", paths: ["a.txt", "b.txt"] }))).toEqual({ state: "failed", code: "STALE_SELECTION" });
      expect(existsSync(amend)).toBe(false);
      expect(staged(t.app)).toBe(index);
    });
  }, TIMEOUT_MS);

  // Plan.md D10: the kind is part of the staging bound. Without `rebase-merge/amend`, the D8 kind is `stopped`.
  caseTest(TASK, "a kind change between the selection and the stage gives STALE_SELECTION", SHELL, () =>
    withService({ name: "f023-edit-kind" }, async (service) => {
      const t = twin("edit-kind", files(["a", "b", "c"]));
      const [a, b, c] = t.ids as [string, string, string];
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "pick" }, { oid: b, action: "edit" }, { oid: c, action: "pick" }]))).toBe("edit");
      writeFileSync(join(t.app, "a.txt"), "a\nA2\n");
      const { repositoryId } = await service.register(t.app);
      const hunk = await selectHunks(service, repositoryId, "a.txt", "unstaged");
      rmSync(join(gitText(t.app, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-merge"]).trim(), "amend"));
      const before = blobOf(t.app, "a.txt");
      expect(outcome(await applyHunk(service, repositoryId, hunk, hunk.hunkIds[0]!, "stage"))).toEqual({ state: "failed", code: "STALE_SELECTION" });
      expect(blobOf(t.app, "a.txt")).toBe(before);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a kind change between the file selection and the file stage gives STALE_SELECTION", SHELL, () =>
    withService({ name: "f023-edit-kind-file" }, async (service) => {
      const t = twin("edit-kind-file", files(["a", "b", "c"]));
      const [a, b, c] = t.ids as [string, string, string];
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "pick" }, { oid: b, action: "edit" }, { oid: c, action: "pick" }]))).toBe("edit");
      writeFileSync(join(t.app, "a.txt"), "a\nA2\n");
      const { repositoryId } = await service.register(t.app);
      const file = await compare(service, repositoryId, "a.txt", "unstaged");
      rmSync(join(gitText(t.app, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-merge"]).trim(), "amend"));
      const before = blobOf(t.app, "a.txt");
      expect(outcome(await service.request("applyFile", { comparisonId: file.comparisonId, snapshotId: file.read.snapshotId, direction: "stage" }, { repositoryId, repositoryGeneration: file.read.generation }))).toEqual({ state: "failed", code: "STALE_SELECTION" });
      expect(blobOf(t.app, "a.txt")).toBe(before);
    }),
    TIMEOUT_MS,
  );

  // Plan.md D8: a `break` stop writes no `rebase-merge/amend`, so its kind is `stopped`, and D10 keeps staging refused.
  caseTest(TASK, "at a break stop, file and hunk staging refuse OPERATION_IN_PROGRESS", SHELL, () =>
    withService({ name: "f023-break-stage" }, async (service) => {
      const t = twin("break-stage", files(["a", "b"]));
      const [a, b] = t.ids as [string, string];
      const seq = join(t.app, "..", "break-seq");
      mkdirSync(seq, { recursive: true });
      writeFileSync(join(seq, "todo"), `pick ${a}\nbreak\npick ${b}\n`);
      writeFileSync(join(seq, "seq.sh"), `cp "${join(seq, "todo").replaceAll("\\", "/")}" "$1"\n`);
      git(t.app, ["rebase", "--interactive", "--no-autosquash", "--no-update-refs", "--no-autostash", "--end-of-options", t.base], { env: { GIT_SEQUENCE_EDITOR: `sh "${join(seq, "seq.sh").replaceAll("\\", "/")}"` } });
      expect(rebasing(t.app)).toBe(true);
      writeFileSync(join(t.app, "a.txt"), "a\nA2\n");
      const { repositoryId } = await service.register(t.app);
      const before = blobOf(t.app, "a.txt");
      const file = await compare(service, repositoryId, "a.txt", "unstaged");
      expect(outcome(await service.request("applyFile", { comparisonId: file.comparisonId, snapshotId: file.read.snapshotId, direction: "stage" }, { repositoryId, repositoryGeneration: file.read.generation }))).toEqual({ state: "rejected", code: "OPERATION_IN_PROGRESS" });
      const hunk = await selectHunks(service, repositoryId, "a.txt", "unstaged");
      expect(outcome(await applyHunk(service, repositoryId, hunk, hunk.hunkIds[0]!, "stage"))).toEqual({ state: "rejected", code: "OPERATION_IN_PROGRESS" });
      expect(blobOf(t.app, "a.txt")).toBe(before);
    }),
    TIMEOUT_MS,
  );
});

describe("Continue and Skip outcomes of an own rebase (plan.md D8, T059)", () => {
  caseTest("T059", "Continue at an Edit stop without a change and with only Pick rows after it gives unchanged", SHELL, () =>
    withService({ name: "f023-unchanged" }, async (service) => {
      const t = twin("unchanged", files(["a", "b", "c"]));
      const [a, b, c] = t.ids as [string, string, string];
      const old = tip(t.app);
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "pick" }, { oid: b, action: "edit" }, { oid: c, action: "pick" }]))).toBe("edit");
      const done = await act(service, t.app, "continue");
      expect({ state: done.state, outcome: done.result?.outcome, tip: done.result?.tip }).toEqual({ state: "succeeded", outcome: "unchanged", tip: old });
      expect(tip(t.app)).toBe(old);
    }),
    TIMEOUT_MS,
  );

  caseTest("T059", "Continue that ends the rebase gives done with the plan old tip and the new ref value", SHELL, () =>
    withService({ name: "f023-done" }, async (service) => {
      const t = twin("done", files(["a", "b", "c"]));
      const [a, b, c] = t.ids as [string, string, string];
      const old = tip(t.app);
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: b, action: "pick" }, { oid: a, action: "edit" }, { oid: c, action: "pick" }]))).toBe("edit");
      const done = await act(service, t.app, "continue");
      expect({ state: done.state, outcome: done.result?.outcome, oldTip: done.result?.oldTip, newTip: done.result?.newTip }).toEqual({ state: "succeeded", outcome: "done", oldTip: old, newTip: tip(t.app) });
      expect(tip(t.app)).not.toBe(old);
    }),
    TIMEOUT_MS,
  );

  caseTest("T059", "Skip that ends the rebase gives done with the plan old tip", SHELL, () =>
    withService({ name: "f023-skip-done" }, async (service) => {
      const t = twin("skip-done", [{ file: "f.txt", text: "x\n", message: "x\n" }, { file: "f.txt", text: "y\n", message: "y\n" }, { file: "c.txt", text: "c\n", message: "c\n" }]);
      const [x, y, c] = t.ids as [string, string, string];
      const old = tip(t.app);
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: x, action: "drop" }, { oid: y, action: "pick" }, { oid: c, action: "pick" }]))).toBe("conflict");
      const done = await act(service, t.app, "skip");
      expect({ state: done.state, outcome: done.result?.outcome, oldTip: done.result?.oldTip, newTip: done.result?.newTip }).toEqual({ state: "succeeded", outcome: "done", oldTip: old, newTip: tip(t.app) });
    }),
    TIMEOUT_MS,
  );

  caseTest("T059", "Continue that stops again gives stopped with the stop facts", SHELL, () =>
    withService({ name: "f023-stop-again" }, async (service) => {
      const t = twin("stop-again", files(["a", "b", "c"]));
      const [a, b, c] = t.ids as [string, string, string];
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "edit" }, { oid: b, action: "edit" }, { oid: c, action: "pick" }]))).toBe("edit");
      const again = await act(service, t.app, "continue");
      const result = again.result as { outcome?: string; rebase?: unknown; integration?: unknown };
      // Plan.md D8 operation events: `stopped` gives failed with effects, also at an Edit stop.
      expect({ state: again.state, code: again.code, outcome: result.outcome, rebase: result.rebase, integration: result.integration }).toEqual({
        state: "failed-with-effects",
        code: "FAILED_WITH_EFFECTS",
        outcome: "stopped",
        rebase: { kind: "edit", stopped: { oid: b, title: "b" }, step: { n: 2, m: 3 }, own: true, planPresent: true, kept: true, branch: "refs/heads/main" },
        integration: undefined,
      });
      expect(readdirSync(service.runner.rebasePlans).length).toBe(1);
    }),
    TIMEOUT_MS,
  );

  // Constitution I: an unknown state is no end of the rebase. `rebase-apply/applying` gives the state `unknown` (status.ts `stateOf`).
  caseTest("T059", "an unknown state after Continue keeps the plan, so the next Continue review binds it", SHELL, () =>
    withService({ name: "f023-unknown-keep" }, async (service) => {
      const t = twin("unknown-keep", files(["a", "b", "c"]));
      const [a, b, c] = t.ids as [string, string, string];
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "edit" }, { oid: b, action: "edit" }, { oid: c, action: "pick" }]))).toBe("edit");
      const r = await target(service, t.app);
      const token = (await reviewed(service, r, { action: "continue" })).syncReviewToken;
      const apply = gitText(t.app, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-apply"]).trim();
      const isContinue = (call: { arguments: readonly string[] }) => call.arguments.includes("--continue");
      const from = service.runner.calls.length;
      const release = service.runner.holdExit(isContinue);
      let held: ServiceResponse<Record<string, unknown>>;
      try {
        const requestId = sendSync(service, r, token);
        await until(() => service.runner.calls.slice(from).some((call) => isContinue(call) && call.exit !== undefined), "the held Continue exit", 60_000);
        mkdirSync(apply, { recursive: true });
        writeFileSync(join(apply, "applying"), "");
        release();
        held = await service.response<Record<string, unknown>>(requestId);
      } finally {
        release();
      }
      expect({ state: held.state, code: held.code, result: held.result }).toEqual({ state: "unknown", code: "STATE_UNKNOWN", result: { action: "continue" } });
      expect(rebasing(t.app)).toBe(true);
      expect(readdirSync(service.runner.rebasePlans).length).toBe(1);
      rmSync(apply, { recursive: true });
      // A removed plan gives `rebase-plan-missing` here (plan.md D5). The recovery gate keeps the next mutation at STATE_UNKNOWN (001 contract §8).
      const review = await reviewSync(service, await target(service, t.app), { action: "continue" });
      expect({ state: review.state, code: review.code, reason: (review.result as { reason?: string } | undefined)?.reason }).toEqual({ state: "succeeded", code: undefined, reason: undefined });
    }),
    TIMEOUT_MS,
  );
});

// Plan.md D5 "Removal" and "Marker": only a read that shows no `rebase-merge`, or no marker with the plan ID, removes a plan.
describe("Plan removal keeps the plan without a fact (plan.md D5)", () => {
  caseTest("T059", "an unknown state after Start keeps the plan", SHELL, () =>
    withService({ name: "f023-start-unknown" }, async (service) => {
      const t = twin("start-unknown", files(["a", "b"]));
      const [a, b] = t.ids as [string, string];
      const { repositoryId, review } = await reviewRebase(service, t.app, t.base, [{ oid: a, action: "edit" }, { oid: b, action: "pick" }]);
      expect(review.state).toBe("succeeded");
      const apply = gitText(t.app, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-apply"]).trim();
      const isRebase = (call: { arguments: readonly string[] }) => call.arguments.includes("--interactive");
      const from = service.runner.calls.length;
      const release = service.runner.holdExit(isRebase);
      let held: ServiceResponse<Record<string, unknown>>;
      try {
        const requestId = sendRun(service, repositoryId, review);
        await until(() => service.runner.calls.slice(from).some((call) => isRebase(call) && call.exit !== undefined), "the held rebase exit", 60_000);
        mkdirSync(apply, { recursive: true });
        writeFileSync(join(apply, "applying"), "");
        release();
        held = await service.response<Record<string, unknown>>(requestId);
      } finally {
        release();
      }
      expect({ state: held.state, code: held.code }).toEqual({ state: "unknown", code: "STATE_UNKNOWN" });
      expect(rebasing(t.app)).toBe(true);
      expect(readdirSync(service.runner.rebasePlans).length).toBe(1);
    }),
    TIMEOUT_MS,
  );

  caseTest("T059", "an unreadable plan marker refuses the Continue and Skip reviews with GIT_FAILED, and the Abort review works", SHELL, () =>
    withService({ name: "f023-marker-unreadable" }, async (service) => {
      const t = twin("marker-unreadable", files(["a", "b"]));
      const [a, b] = t.ids as [string, string];
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "edit" }, { oid: b, action: "pick" }]))).toBe("edit");
      const marker = join(gitText(t.app, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-merge"]).trim(), "arbareto-plan");
      rmSync(marker);
      mkdirSync(marker);
      const r = await target(service, t.app);
      for (const action of ["continue", "skip"]) {
        const review = await reviewSync(service, r, { action });
        expect({ action, state: review.state, code: review.code }).toEqual({ action, state: "failed", code: "GIT_FAILED" });
      }
      expect((await reviewSync(service, r, { action: "abort" })).state).toBe("succeeded");
      expect(readdirSync(service.runner.rebasePlans).length).toBe(1);
    }),
    TIMEOUT_MS,
  );

  caseTest("T059", "the start sweep keeps a plan with an unreadable plan marker or meta.json, and removes a plan without a marker", SHELL, async () => {
    const root = fixtureDir("f023-sweep");
    const plans = join(root, "plans");
    const ids = { unreadable: crypto.randomUUID(), gone: crypto.randomUUID(), own: crypto.randomUUID(), meta: crypto.randomUUID() };
    for (const [name, id] of Object.entries(ids)) {
      const gitDirectory = join(root, `git-${name}`);
      const rebaseDir = join(gitDirectory, "rebase-merge");
      mkdirSync(join(plans, id), { recursive: true });
      if (name === "meta") mkdirSync(join(plans, id, "meta.json"));
      else writeFileSync(join(plans, id, "meta.json"), JSON.stringify({ planId: id, gitDirectory }));
      if (name === "unreadable") mkdirSync(join(rebaseDir, "arbareto-plan"), { recursive: true });
      if (name === "own") {
        mkdirSync(rebaseDir, { recursive: true });
        writeFileSync(join(rebaseDir, "arbareto-plan"), `${id}\n`);
      }
    }
    await sweepPlans(plans);
    expect(readdirSync(plans).sort()).toEqual([ids.unreadable, ids.own, ids.meta].sort());
  });

  // Two application processes share the launch directory, and a plan has no marker until Git runs the sequence editor.
  caseTest("T059", "the start sweep keeps a plan of a live service process and removes a plan of an ended one", SHELL, async () => {
    const root = fixtureDir("f023-sweep-live");
    const plans = join(root, "plans");
    const ids = { live: crypto.randomUUID(), ended: crypto.randomUUID() };
    const ended = Bun.spawnSync([process.execPath, "--version"], { timeout: 60_000 }).pid;
    for (const [name, servicePid] of [["live", process.pid], ["ended", ended]] as const) {
      mkdirSync(join(plans, ids[name]), { recursive: true });
      writeFileSync(join(plans, ids[name], "meta.json"), JSON.stringify({ planId: ids[name], gitDirectory: join(root, "git"), servicePid }));
    }
    await sweepPlans(plans);
    expect(readdirSync(plans)).toEqual([ids.live]);
  });

  caseTest("T059", "a plan of 1,000 SHA-256 commits is present at a stop, and the sweep removes it after the rebase", SHELL, async () => {
    const root = fixtureDir("f023-large-meta");
    const plans = join(root, "plans");
    const planId = crypto.randomUUID();
    const gitDirectory = join(root, "git");
    const oid = "f".repeat(64);
    const meta = { planId, gitDirectory, branch: "refs/heads/main", base: oid, oldTip: oid, rows: Array.from({ length: INTERACTIVE_REBASE_COMMITS }, () => ({ oid, action: "fixup-c" })), rebaseMerges: false, wsl: null, created: new Date().toISOString() };
    mkdirSync(join(plans, planId), { recursive: true });
    writeFileSync(join(plans, planId, "meta.json"), JSON.stringify(meta));
    expect(JSON.stringify(meta).length).toBeGreaterThan(64 * 1024);
    expect(await planFor(plans, planId, { gitDirectory, objectFormat: "sha256" })).toEqual({ branch: "refs/heads/main", oldTip: oid });
    await sweepPlans(plans);
    expect(readdirSync(plans)).toEqual([]);
  });

  caseTest("T013", "a repository pre-commit hook alone needs an approval for Continue and for Skip", SHELL, () =>
    withService({ name: "f023-continue-pre-commit" }, async (service) => {
      const t = twin("continue-pre-commit", files(["a", "b"]));
      const [a, b] = t.ids as [string, string];
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "edit" }, { oid: b, action: "pick" }]))).toBe("edit");
      const plans = service.runner.rebasePlans;
      expect(JSON.parse(readFileSync(join(plans, readdirSync(plans)[0]!, "meta.json"), "utf8")).servicePid).toBe(process.pid);
      putHook(t.app, "pre-commit", "exit 1\n");
      const r = await target(service, t.app);
      for (const action of ["continue", "skip"] as const) expect(await reviewSync(service, r, { action })).toMatchObject({ state: "failed", code: "TRUST_REQUIRED" });
    }),
    TIMEOUT_MS,
  );
});
