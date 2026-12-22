// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 008 T029: the `revert-files` review and run of `src/git-service/revert.ts` (plan.md D5, D5a, D7, D10; data-model §3, §5, §7, §8; spec FR-005, FR-021, FR-022, FR-025, FR-041).
// Oracle (plan.md D13): Git's own `restore --staged --worktree --source=HEAD` on a copy of the fixture. Tests compare index bytes through `ls-files --stage -z` and working bytes by SHA-256.
// The defect cases at the end: every review answers (a staged-lines review once got no response), and the missing-object refusal fits the review result schema.

import { describe, expect } from "bun:test";
import { randomBytes } from "node:crypto";
import { linkSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Response, RunWorkbenchResult } from "../../src/contracts/envelope";
import { FILE_FACT_ENTRIES, GIT_PROCESS_DEADLINE_MS, MULTI_FILE_ACTION_FILES, MULTI_FILE_PROOF_CONCURRENCY, MUTATION_RAW_INDEX_BYTES, PIPE_FRAME_BYTES, REVERT_PROGRESS_EVENTS_PER_SECOND } from "../../src/contracts/limits";
import { inTreeOrder } from "../../src/frontend/changes/revert-text";
import { indexListArgs } from "../../src/git-service/commands";
import { RunnerRefusal } from "../../src/git-service/git-runner";
import { PROFILE_TEXTS } from "../../src/git-service/hunk-publish";
import { LOCKED_REMEDY } from "../../src/git-service/index-lock";
import { OBJECT_MISSING_REMEDY } from "../../src/git-service/status";
import type { RevertCheckpoint } from "../../src/git-service/workbench-review";
import { printOrigin } from "../origin";
import { faGit, write } from "./file-actions-fixtures";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { workingFileDigests } from "./git-oracle";
import { compare, copyRepo, gitPath, gitPathOf, outcome, readOk, SUCCEEDED, TIMEOUT_MS, withService } from "./hunk-harness";
import { caseTest, type Capability, type RegistrationResult, type Service, type ServiceResponse, type WorkspaceResult } from "./service-harness";

for (const module of ["revert", "workbench-review", "multi-publish", "hunk-publish", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T029";
const SHELL: Capability[] = ["shell-double"];
const LONG_TIMEOUT_MS = 600_000;
const MIB = 1024 * 1024;

type FileOutcome = { entryId: string; outcome: string; code?: string; reason?: string };
// Data-model §9: the count of each outcome.
const NONE = { reverted: 0, "unstaged-only": 0, "not-changed": 0, "changed-outside": 0, "not-started": 0 };
type RevertRun = { action: string; counts: typeof NONE; files: FileOutcome[]; foldersCreated: string[]; index: string; reason?: string };
type Reviewed = { action: string; plan: { count: number; paths: string[]; newFiles: number; staged: number; unstaged: number }; workbenchToken: string };
type Category = "unstaged" | "staged" | "untracked";

// The line-ending keys and `core.filemode` of `tests/git/fixtures.ts` `lineEndings`.
const LINE_ENDINGS: [string, string][] = [
  ["core.autocrlf", "false"],
  ["core.eol", "lf"],
  ["core.safecrlf", "false"],
  ["core.filemode", "false"],
];

let builds = 0;
const g = (repo: string, args: string[], input?: string | Uint8Array) => faGit(gitPath(), repo, args, input === undefined ? {} : { input });
const b64 = (path: string) => Buffer.from(path).toString("base64");
const sha256 = (bytes: Uint8Array | string) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

// `files` is the committed content, or null for an unborn branch. `after` runs after the commit.
function build(name: string, files: Record<string, string | Uint8Array> | null, after?: (repo: string) => void): string {
  const repo = join(fixtureDir(`t029-${name}-${++builds}`), "repo");
  mkdirSync(repo, { recursive: true });
  g(repo, ["init", "-q", "-b", "main"]);
  for (const [key, value] of LINE_ENDINGS) g(repo, ["config", key, value]);
  if (files !== null) {
    for (const [path, content] of Object.entries(files)) write(repo, path, content);
    g(repo, ["add", "-A"]);
    g(repo, ["commit", "-q", "--no-verify", "-m", "base"]);
  }
  after?.(repo);
  return repo;
}

const indexOf = (repo: string) => g(repo, ["ls-files", "--stage", "-z"]).toString("latin1");
const rawIndex = (repo: string) => sha256(readFileSync(gitPathOf(repo, "index")));
const state = (repo: string) => ({ index: indexOf(repo), raw: rawIndex(repo), files: workingFileDigests(repo) });
const gitTemps = (repo: string) => readdirSync(repo).filter((name) => name.startsWith(".merge_file_"));
const add = (repo: string, ...paths: string[]) => g(repo, ["--literal-pathspecs", "add", "--", ...paths]);

// Git's own `restore --staged --worktree --source=HEAD` on a copy (plan.md D13).
function restored(repo: string, paths: readonly string[]): { index: string; files: Record<string, string> } {
  const copy = copyRepo(repo, `t029-oracle-${++builds}`);
  g(copy, ["--literal-pathspecs", "restore", "--staged", "--worktree", "--source=HEAD", "--", ...paths]);
  return { index: indexOf(copy), files: workingFileDigests(copy) };
}

const idOf = (read: WorkspaceResult, path: string, category: Category) => {
  const entry = read.entries.find((e) => e.path === path && e.category === category);
  if (entry === undefined) throw new Error(`no ${category} entry for ${path}`);
  return entry.entryId;
};

async function open(service: Service, repo: string): Promise<{ r: RegistrationResult; read: WorkspaceResult }> {
  const r = await service.register(repo);
  return { r, read: await readOk(service, r.repositoryId) };
}

const review = (service: Service, r: RegistrationResult, read: WorkspaceResult, entryIds: string[]) =>
  service.request<Reviewed>("reviewWorkbench", { snapshotId: read.snapshotId, action: "revert-files", entryIds }, { repositoryId: r.repositoryId, repositoryGeneration: read.generation });

async function reviewOk(service: Service, r: RegistrationResult, read: WorkspaceResult, entryIds: string[]): Promise<Reviewed> {
  const response = await review(service, r, read, entryIds);
  expect({ ...outcome(response), result: response.state === "succeeded" ? "plan" : response.result }).toEqual({ ...SUCCEEDED, result: "plan" });
  return response.result!;
}

const sendRun = (service: Service, r: RegistrationResult, token: string) => service.send("runWorkbench", { workbenchToken: token, start: true }, { repositoryId: r.repositoryId });
async function run(service: Service, r: RegistrationResult, token: string): Promise<ServiceResponse<RevertRun>> {
  const response = await service.response<RevertRun>(sendRun(service, r, token));
  if (response.result !== undefined) expect(RunWorkbenchResult.safeParse(response.result).success).toBe(true);
  return response;
}

const refusal = (response: ServiceResponse<unknown>) => ({ state: response.state, code: response.code, result: response.result });
const frames = (service: Service, type: string) => service.runner.frames.filter((f) => f.type === type) as Record<string, unknown>[];
const counters = (service: Service) => (service.progress as { phase?: string; counters?: { fileIndex: number; fileCount: number } }[]).filter((p) => p.phase === "revert-files").map((p) => p.counters!);

// Two unstaged changes and no index part.
const TWO = { "a.txt": "a\n", "sub/c.txt": "c\n", "keep.txt": "keep\n" };
const changeTwo = (repo: string) => {
  write(repo, "a.txt", "a changed\n");
  write(repo, "sub/c.txt", "c changed\n");
};

describe("revert files: Git's restore bytes, the index part, and the plan (plan.md D5, D7, D13)", () => {
  caseTest(TASK, "modified, staged, partly staged, staged and unstaged deletions, binary, CRLF, working-tree-encoding, and ident files equal git restore --staged --worktree --source=HEAD", SHELL, () =>
    withService({ name: "t029-oracle" }, async (service) => {
      const binary = Uint8Array.from({ length: 1024 }, (_, i) => i % 256);
      const repo = build(
        "oracle",
        {
          ".gitattributes": "crlf.txt text eol=crlf\nwte.txt text working-tree-encoding=UTF-16LE\nident.txt ident\n",
          "mod.txt": "m1\n",
          "staged.txt": "s1\n",
          "part.txt": "p1\n",
          "sdel.txt": "d1\n",
          "deep/er/udel.txt": "u1\n",
          "bin.dat": binary,
          "crlf.txt": "a\r\nb\r\n",
          "wte.txt": Buffer.from("w1\nw2\n", "utf16le"),
          "ident.txt": "a\n$Id$\n",
          "keep.txt": "keep\n",
        },
        (r) => {
          write(r, "mod.txt", "m2\n");
          write(r, "staged.txt", "s2\n");
          add(r, "staged.txt");
          write(r, "part.txt", "p2\n");
          add(r, "part.txt");
          write(r, "part.txt", "p3\n");
          g(r, ["--literal-pathspecs", "rm", "-q", "--", "sdel.txt"]);
          rmSync(join(r, "deep"), { recursive: true });
          write(r, "bin.dat", binary.map((b) => b ^ 0x5a));
          write(r, "crlf.txt", "a\r\nB\r\n");
          write(r, "wte.txt", Buffer.from("w1\nW2\n", "utf16le"));
          write(r, "ident.txt", "b\n$Id$\n");
        },
      );
      const paths = ["mod.txt", "staged.txt", "part.txt", "sdel.txt", "deep/er/udel.txt", "bin.dat", "crlf.txt", "wte.txt", "ident.txt"];
      const oracle = restored(repo, paths);
      const { r, read } = await open(service, repo);
      // Both rows of the partly staged file name one file, so the first picked row stands for it.
      const picked: [string, Category][] = [
        ["mod.txt", "unstaged"],
        ["part.txt", "unstaged"],
        ["part.txt", "staged"],
        ["staged.txt", "staged"],
        ["sdel.txt", "staged"],
        ["deep/er/udel.txt", "unstaged"],
        ["bin.dat", "unstaged"],
        ["crlf.txt", "unstaged"],
        ["wte.txt", "unstaged"],
        ["ident.txt", "unstaged"],
      ];
      const reviewed = await reviewOk(service, r, read, picked.map(([path, category]) => idOf(read, path, category)));
      // Data-model §5: `staged` counts the index changes, and `unstaged` the worktree letters. The 005 tree order puts a folder first.
      expect({ ...reviewed.plan, paths: [...reviewed.plan.paths].sort() }).toEqual({ count: 9, paths: paths.map(b64).sort(), newFiles: 0, staged: 3, unstaged: 7 });
      expect(reviewed.plan.paths[0]).toBe(b64("deep/er/udel.txt"));
      const done = await run(service, r, reviewed.workbenchToken);
      expect({ ...outcome(done), index: done.result?.index, counts: done.result?.counts, files: done.result?.files }).toEqual({ ...SUCCEEDED, index: "published", counts: { ...NONE, reverted: 9 }, files: [] });
      expect({ index: indexOf(repo), files: workingFileDigests(repo) }).toEqual(oracle);
      expect(gitTemps(repo)).toEqual([]);
      // Spec FR-022: one `update-index --index-info` covers every index change, so the index changes for all files or none.
      const updates = service.runner.calls.filter((c) => c.arguments.includes("update-index"));
      expect(updates.length).toBe(1);
      expect(["staged.txt", "part.txt", "sdel.txt"].map((p) => Buffer.from(updates[0]!.input!).toString("latin1").includes(`\t${p}\0`))).toEqual([true, true, true]);
      // Data-model §8: `revert-index` comes before `revert-files`.
      const phases = (service.progress as { phase?: string }[]).map((p) => p.phase);
      expect(phases.indexOf("revert-index")).toBeGreaterThanOrEqual(0);
      expect(phases.indexOf("revert-index")).toBeLessThan(phases.indexOf("revert-files"));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a staged new file loses its index entry and keeps its working file (G7, spec FR-021)", SHELL, () =>
    withService({ name: "t029-new" }, async (service) => {
      const repo = build("new", { "base.txt": "base\n" }, (r) => {
        write(r, "new.txt", "n\n");
        write(r, "newmod.txt", "x\n");
        write(r, "gone.txt", "g\n");
        add(r, "new.txt", "newmod.txt", "gone.txt");
        write(r, "newmod.txt", "y\n");
        rmSync(join(r, "gone.txt"));
      });
      const before = state(repo);
      const { r, read } = await open(service, repo);
      const reviewed = await reviewOk(service, r, read, ["new.txt", "newmod.txt", "gone.txt"].map((p) => idOf(read, p, "staged")));
      expect({ ...reviewed.plan, paths: undefined }).toEqual({ count: 3, paths: undefined, newFiles: 3, staged: 3, unstaged: 2 });
      const done = await run(service, r, reviewed.workbenchToken);
      expect({ ...outcome(done), index: done.result?.index, counts: done.result?.counts, files: done.result?.files }).toEqual({ ...SUCCEEDED, index: "published", counts: { ...NONE, reverted: 3 }, files: [] });
      expect(indexOf(repo)).toBe(g(repo, ["ls-files", "--stage", "-z", "--", "base.txt"]).toString("latin1"));
      expect(indexOf(repo).includes("new.txt")).toBe(false);
      expect(workingFileDigests(repo)).toEqual(before.files);
      // No Git temporary file and no working write: the working files stay as they are.
      expect({ checkout: service.runner.calls.filter((c) => c.arguments.includes("checkout-index")).length, writes: frames(service, "fileReplace").length }).toEqual({ checkout: 0, writes: 0 });
      expect((await readOk(service, r.repositoryId)).entries.filter((e) => e.category === "untracked").map((e) => e.path).sort()).toEqual(["new.txt", "newmod.txt"]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "on an unborn branch every file loses its index entry and keeps its working file (spec FR-021)", SHELL, () =>
    withService({ name: "t029-unborn" }, async (service) => {
      const repo = build("unborn", null, (r) => {
        write(r, "a.txt", "a\n");
        write(r, "sub/b.txt", "b\n");
        write(r, "m.txt", "m\n");
        add(r, "a.txt", "sub/b.txt", "m.txt");
        write(r, "m.txt", "m changed\n");
      });
      const before = state(repo);
      const { r, read } = await open(service, repo);
      const reviewed = await reviewOk(service, r, read, [idOf(read, "a.txt", "staged"), idOf(read, "sub/b.txt", "staged"), idOf(read, "m.txt", "unstaged")]);
      expect({ ...reviewed.plan, paths: undefined }).toEqual({ count: 3, paths: undefined, newFiles: 3, staged: 3, unstaged: 1 });
      const done = await run(service, r, reviewed.workbenchToken);
      expect({ ...outcome(done), counts: done.result?.counts, files: done.result?.files }).toEqual({ ...SUCCEEDED, counts: { ...NONE, reverted: 3 }, files: [] });
      expect(indexOf(repo)).toBe("");
      expect(workingFileDigests(repo)).toEqual(before.files);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a 40 MiB binary file reverts above the 16 MiB frame, and no request carries its bytes (spec FR-025)", SHELL, () =>
    withService({ name: "t029-big" }, async (service) => {
      const size = 40 * MIB;
      expect(size).toBeGreaterThan(PIPE_FRAME_BYTES);
      const committed = randomBytes(size);
      const changed = Buffer.from(committed);
      changed[0] = changed[0]! ^ 0xff;
      changed[size - 1] = changed[size - 1]! ^ 0xff;
      const repo = build("big", { "big.bin": committed, "keep.txt": "keep\n" }, (r) => write(r, "big.bin", changed));
      const { r, read } = await open(service, repo);
      const reviewed = await reviewOk(service, r, read, [idOf(read, "big.bin", "unstaged")]);
      expect(outcome(await run(service, r, reviewed.workbenchToken))).toEqual(SUCCEEDED);
      expect(sha256(readFileSync(join(repo, "big.bin")))).toBe(sha256(committed));
      expect(gitTemps(repo)).toEqual([]);
      // Git writes the file, and the shell copies it. No frame, no process input, and no response holds the content.
      const largest = (sizes: number[]) => Math.max(0, ...sizes);
      expect({
        frames: largest(service.runner.frames.map((f) => Buffer.byteLength(JSON.stringify(f)))) < MIB,
        inputs: largest(service.runner.calls.map((c) => c.input?.length ?? 0)) < MIB,
        responses: largest(service.responses.map((x) => Buffer.byteLength(JSON.stringify(x)))) < MIB,
        bytes: frames(service, "fileReplace").some((f) => "bytes" in f),
      }).toEqual({ frames: true, inputs: true, responses: true, bytes: false });
    }),
    LONG_TIMEOUT_MS,
  );
});

describe("revert files: refusals (data-model §7, spec FR-022)", () => {
  caseTest(TASK, "an untracked record at the path gives in-the-way, and an untracked entry gives untracked; nothing changes", SHELL, () =>
    withService({ name: "t029-refusals" }, async (service) => {
      const repo = build("refusals", { "f.txt": "f\n", "keep.txt": "keep\n" }, (r) => {
        g(r, ["--literal-pathspecs", "rm", "-q", "--cached", "--", "f.txt"]);
        write(r, "u.txt", "u\n");
      });
      const before = state(repo);
      const { r, read } = await open(service, repo);
      expect(refusal(await review(service, r, read, [idOf(read, "u.txt", "untracked"), idOf(read, "f.txt", "staged")]))).toEqual({
        state: "failed",
        code: "WORKBENCH_UNAVAILABLE",
        result: {
          reason: "in-the-way",
          files: [
            { path: b64("f.txt"), reason: "in-the-way" },
            { path: b64("u.txt"), reason: "untracked" },
          ],
          more: 0,
        },
      });
      expect(state(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  // Review of batch 2: status runs without `--ignored`, so an ignored file at a staged deletion has no untracked record. The OS fact decides (spec FR-020).
  caseTest(TASK, "an ignored file at a staged-deletion path gives in-the-way and keeps its bytes", SHELL, () =>
    withService({ name: "t029-ignored" }, async (service) => {
      const repo = build("ignored", { ".gitignore": ".env\n", "keep.txt": "keep\n" }, (r) => {
        write(r, ".env", "secret=1\n");
        g(r, ["--literal-pathspecs", "add", "-f", "--", ".env"]);
        g(r, ["commit", "-q", "--no-verify", "-m", "env"]);
        g(r, ["--literal-pathspecs", "rm", "-q", "--cached", "--", ".env"]);
        write(r, ".env", "secret=2\n");
      });
      const before = state(repo);
      const { r, read } = await open(service, repo);
      expect(read.entries.filter((e) => e.path === ".env").map((e) => e.category)).toEqual(["staged"]);
      expect(refusal(await review(service, r, read, [idOf(read, ".env", "staged")]))).toEqual({
        state: "failed",
        code: "WORKBENCH_UNAVAILABLE",
        result: { reason: "in-the-way", files: [{ path: b64(".env"), reason: "in-the-way" }], more: 0 },
      });
      expect(state(repo)).toEqual(before);
      expect(readFileSync(join(repo, ".env"), "utf8")).toBe("secret=2\n");
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a file that appears at a staged-deletion path after the status read refuses the run and the review", SHELL, () =>
    withService({ name: "t029-appears" }, async (service) => {
      const repo = build("appears", { "g.txt": "g\n", "keep.txt": "keep\n" }, (r) => g(r, ["--literal-pathspecs", "rm", "-q", "--", "g.txt"]));
      const { r, read } = await open(service, repo);
      const ids = [idOf(read, "g.txt", "staged")];
      // The review binds the absent target. The file appears before the run, so the bound changed (data-model §2).
      const reviewed = await reviewOk(service, r, read, ids);
      write(repo, "g.txt", "new\n");
      const before = state(repo);
      expect(refusal(await run(service, r, reviewed.workbenchToken))).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "revert-files", reason: "revert-changed" } });
      expect(refusal(await review(service, r, read, ids))).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "in-the-way", files: [{ path: b64("g.txt"), reason: "in-the-way" }], more: 0 } });
      expect(state(repo)).toEqual(before);
      expect(readFileSync(join(repo, "g.txt"), "utf8")).toBe("new\n");
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, `the payload bound is ${MULTI_FILE_ACTION_FILES} files: one more gives INVALID_REQUEST before any read (spec FR-022 limit)`, SHELL, () =>
    withService({ name: "t029-limit" }, async (service) => {
      const repo = build("limit", TWO, changeTwo);
      const { r, read } = await open(service, repo);
      const ids = (n: number) => Array.from({ length: n }, () => crypto.randomUUID());
      const calls = service.runner.calls.length;
      // Contract Δ3: 1 to 10,000 IDs. Above it, the request is no valid payload, so no read starts.
      expect(outcome(await review(service, r, read, ids(MULTI_FILE_ACTION_FILES + 1)))).toEqual({ state: "rejected", code: "INVALID_REQUEST" });
      expect(service.runner.calls.length).toBe(calls);
      // At the bound, the review reads and refuses the IDs of no entry of the snapshot.
      expect(outcome(await review(service, r, read, ids(MULTI_FILE_ACTION_FILES)))).toEqual({ state: "failed", code: "INVALID_REQUEST" });
    }),
    TIMEOUT_MS,
  );
});

describe("revert files: the run steps and the seams (plan.md D5a, D7, D10, data-model §8)", () => {
  caseTest(TASK, "an index change between D5a steps 1 and 3 gives STALE_REVIEW, and the run removes the Git temporary files", SHELL, async () => {
    let repo = "";
    await withService(
      {
        name: "t029-step3",
        revertCheckpoint: (c: RevertCheckpoint) => {
          if (c.step === "checkout-index") add(repo, "new.txt");
        },
      },
      async (service) => {
        repo = build("step3", TWO, (r) => {
          changeTwo(r);
          write(r, "new.txt", "n\n");
        });
        const { r, read } = await open(service, repo);
        const reviewed = await reviewOk(service, r, read, [idOf(read, "a.txt", "unstaged"), idOf(read, "sub/c.txt", "unstaged")]);
        const before = workingFileDigests(repo);
        const done = await run(service, r, reviewed.workbenchToken);
        // T059: the multi-file STALE_REVIEW result names revert-changed (contract Δ9), so the renderer shows the plan.md D11 multi-file stale text.
        expect({ state: done.state, code: done.code, index: done.result?.index, reason: done.result?.reason, counts: done.result?.counts, outcomes: done.result?.files.map((f) => [f.outcome, f.code]) }).toEqual({
          state: "failed",
          code: "STALE_REVIEW",
          index: "none",
          reason: "revert-changed",
          counts: { ...NONE, "not-changed": 2 },
          outcomes: [
            ["not-changed", "stale"],
            ["not-changed", "stale"],
          ],
        });
        expect({ temps: gitTemps(repo), removes: frames(service, "tempRemove").length, writes: frames(service, "fileReplace").length }).toEqual({ temps: [], removes: 2, writes: 0 });
        expect(workingFileDigests(repo)).toEqual(before);
      },
    );
  }, TIMEOUT_MS);

  caseTest(TASK, "a malformed checkout-index record gives MALFORMED_GIT_OUTPUT and removes the named Git temporary file", SHELL, () =>
    withService({ name: "t029-malformed" }, async (service) => {
      const repo = build("malformed", TWO, changeTwo);
      const { r, read } = await open(service, repo);
      const reviewed = await reviewOk(service, r, read, [idOf(read, "a.txt", "unstaged"), idOf(read, "sub/c.txt", "unstaged")]);
      const before = state(repo);
      // One complete record names a file that Git wrote. The second record has no TAB.
      const name = ".merge_file_t029aa";
      writeFileSync(join(repo, name), "a\n");
      service.runner.inject.stdout = (call) => (call.arguments.includes("checkout-index") ? Buffer.from(`${name}\tsub/c.txt\0broken\0`, "latin1") : undefined);
      try {
        expect(outcome(await run(service, r, reviewed.workbenchToken))).toEqual({ state: "failed", code: "MALFORMED_GIT_OUTPUT" });
      } finally {
        service.runner.inject.stdout = undefined;
      }
      expect(frames(service, "tempRemove").map((f) => f.name)).toEqual([name]);
      expect(gitTemps(repo)).toEqual([]);
      expect(state(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  // Review of batch 2: a Git temporary file that stays is an effect, so the run never ends succeeded (plan.md D10, spec FR-036).
  for (const reply of [{ result: "error", code: "access-denied" }, { result: "stale" }, { result: "stopped" }] as const) {
    caseTest(TASK, `a kept source whose tempRemove gives ${reply.result} ends failed-with-effects`, SHELL, () =>
      withService({ name: `t029-kept-${reply.result}` }, async (service) => {
        const repo = build(`kept-${reply.result}`, TWO, changeTwo);
        const { r, read } = await open(service, repo);
        const reviewed = await reviewOk(service, r, read, [idOf(read, "a.txt", "unstaged"), idOf(read, "sub/c.txt", "unstaged")]);
        service.runner.inject.replaceStep = (step, path) => (step === "renamed" && path.endsWith("a.txt") ? "keep-source" : undefined);
        service.runner.inject.tempRemoveReply = () => reply;
        try {
          const done = await run(service, r, reviewed.workbenchToken);
          expect({ state: done.state, code: done.code, counts: done.result?.counts, files: done.result?.files, removes: frames(service, "tempRemove").length }).toEqual({
            state: "failed-with-effects",
            code: "FAILED_WITH_EFFECTS",
            counts: { ...NONE, reverted: 2 },
            files: [],
            removes: 1,
          });
        } finally {
          service.runner.inject.replaceStep = null;
          service.runner.inject.tempRemoveReply = null;
        }
        expect(gitTemps(repo).length).toBe(1);
        for (const name of gitTemps(repo)) rmSync(join(repo, name));
      }),
      TIMEOUT_MS,
    );
  }

  // Review of batch 2: a refused index part ends with the value of its refusal. Both values fit the response and the result schema.
  caseTest(TASK, "a stale index part gives STALE_REVIEW with revert-changed, and both index-part refusal values fit the response schema", SHELL, async () => {
    let repo = "";
    let act: "stale" | "lock" = "stale";
    await withService(
      {
        name: "t029-shapes",
        revertCheckpoint: (c: RevertCheckpoint) => {
          if (c.step !== "before-index") return;
          if (act === "stale") add(repo, "other.txt");
          else writeFileSync(`${gitPathOf(repo, "index")}.lock`, "");
        },
      },
      async (service) => {
        repo = build("shapes", { "a.txt": "a\n", "keep.txt": "keep\n" }, (r) => {
          write(r, "a.txt", "a2\n");
          add(r, "a.txt");
          write(r, "other.txt", "o\n");
        });
        const { r, read } = await open(service, repo);
        const ids = [idOf(read, "a.txt", "staged")];
        const stale = await run(service, r, (await reviewOk(service, r, read, ids)).workbenchToken);
        expect(refusal(stale)).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "revert-files", reason: "revert-changed" } });
        g(repo, ["--literal-pathspecs", "rm", "-q", "--cached", "--", "other.txt"]);
        act = "lock";
        const fresh = await readOk(service, r.repositoryId);
        const locked = await run(service, r, (await reviewOk(service, r, fresh, [idOf(fresh, "a.txt", "staged")])).workbenchToken);
        rmSync(`${gitPathOf(repo, "index")}.lock`);
        expect(refusal(locked)).toEqual({ state: "failed", code: "LOCKED", result: { path: expect.stringMatching(/index\.lock$/), remedy: { text: LOCKED_REMEDY } } });
        for (const response of [stale, locked]) expect({ response: Response.safeParse(response).success, result: RunWorkbenchResult.safeParse(response.result).success }).toEqual({ response: true, result: true });
        expect(frames(service, "fileReplace").length).toBe(0);
      },
    );
  }, TIMEOUT_MS);

  // T059 (contract "Contract gaps"): the file result names the eligibility reason of a refused index part.
  caseTest("T059", "an index part that a split index refuses names split-index and its remedy in the file result, and no file changes", SHELL, async () => {
    let repo = "";
    await withService(
      {
        name: "t059-split",
        revertCheckpoint: (c: RevertCheckpoint) => {
          if (c.step === "before-index") g(repo, ["update-index", "--split-index"]);
        },
      },
      async (service) => {
        repo = build("split", { "a.txt": "a\n", "keep.txt": "keep\n" }, (r) => {
          write(r, "a.txt", "a2\n");
          add(r, "a.txt");
        });
        const { r, read } = await open(service, repo);
        const id = idOf(read, "a.txt", "staged");
        const reviewed = await reviewOk(service, r, read, [id]);
        const files = workingFileDigests(repo);
        const done = await run(service, r, reviewed.workbenchToken);
        expect(refusal(done)).toEqual({
          state: "failed",
          code: "UNSUPPORTED_HUNK_PROFILE",
          result: { action: "revert-files", counts: { ...NONE, "not-started": 1 }, files: [{ entryId: id, outcome: "not-started" }], foldersCreated: [], index: "refused", reason: "split-index", remedy: { text: PROFILE_TEXTS["split-index"] } },
        });
        expect({ files: workingFileDigests(repo), writes: frames(service, "fileReplace").length }).toEqual({ files, writes: 0 });
      },
    );
  }, TIMEOUT_MS);

  // T062 (plan.md D10): a refused `tempRemove` frame leaves Git's temporary file, which is an effect, so the run never ends succeeded.
  caseTest("T062", "a RunnerRefusal of tempRemove ends failed-with-effects and keeps Git's temporary file", SHELL, () =>
    withService({ name: "t062-temp-refusal" }, async (service) => {
      const repo = build("temp-refusal", TWO, changeTwo);
      const { r, read } = await open(service, repo);
      const reviewed = await reviewOk(service, r, read, [idOf(read, "a.txt", "unstaged"), idOf(read, "sub/c.txt", "unstaged")]);
      service.runner.inject.replaceStep = (step, path) => (step === "renamed" && path.endsWith("a.txt") ? "keep-source" : undefined);
      service.runner.inject.tempRemoveReply = () => {
        throw new RunnerRefusal("INVALID_REQUEST", "test seam");
      };
      try {
        const done = await run(service, r, reviewed.workbenchToken);
        expect({ state: done.state, code: done.code, counts: done.result?.counts, files: done.result?.files, removes: frames(service, "tempRemove").length }).toEqual({
          state: "failed-with-effects",
          code: "FAILED_WITH_EFFECTS",
          counts: { ...NONE, reverted: 2 },
          files: [],
          removes: 1,
        });
      } finally {
        service.runner.inject.replaceStep = null;
        service.runner.inject.tempRemoveReply = null;
      }
      expect({ a: readFileSync(join(repo, "a.txt"), "utf8"), temps: gitTemps(repo).map((name) => readFileSync(join(repo, name), "utf8")) }).toEqual({ a: "a\n", temps: ["a\n"] });
      for (const name of gitTemps(repo)) rmSync(join(repo, name));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a stop after checkout-index removes every unused Git temporary file through tempRemove", SHELL, async () => {
    let target: Service | null = null;
    await withService(
      {
        name: "t029-stop",
        revertCheckpoint: async (c: RevertCheckpoint) => {
          if (c.step === "checkout-index") await target!.cancel(c.operationId);
        },
      },
      async (service) => {
        target = service;
        const repo = build("stop", TWO, changeTwo);
        const { r, read } = await open(service, repo);
        const reviewed = await reviewOk(service, r, read, [idOf(read, "a.txt", "unstaged"), idOf(read, "sub/c.txt", "unstaged")]);
        const before = state(repo);
        const done = await run(service, r, reviewed.workbenchToken);
        expect({ state: done.state, code: done.code, counts: done.result?.counts, outcomes: done.result?.files.map((f) => f.outcome) }).toEqual({ state: "canceled", code: "CANCELED", counts: { ...NONE, "not-started": 2 }, outcomes: ["not-started", "not-started"] });
        expect({ temps: gitTemps(repo), removes: frames(service, "tempRemove").length, writes: frames(service, "fileReplace").length }).toEqual({ temps: [], removes: 2, writes: 0 });
        expect(state(repo)).toEqual(before);
      },
    );
  }, TIMEOUT_MS);

  // Data-model §1: two picked rows of one file merge into one file plan, and the first picked row names the file in the result.
  caseTest("T085", "a partly staged file with both rows picked names the first picked row in the result, in both pick orders", SHELL, () =>
    withService({ name: "t085-rows" }, async (service) => {
      for (const [first, second] of [
        ["unstaged", "staged"],
        ["staged", "unstaged"],
      ] as const) {
        const repo = build(`rows-${first}`, { "part.txt": "p1\n", "keep.txt": "keep\n" }, (r) => {
          write(r, "part.txt", "p2\n");
          add(r, "part.txt");
          write(r, "part.txt", "p3\n");
        });
        const { r, read } = await open(service, repo);
        const reviewed = await reviewOk(service, r, read, [idOf(read, "part.txt", first), idOf(read, "part.txt", second)]);
        service.runner.inject.workingReply = () => ({ result: "error", code: "sharing-violation" });
        try {
          const done = await run(service, r, reviewed.workbenchToken);
          expect({ first, state: done.state, counts: done.result?.counts, files: done.result?.files }).toEqual({
            first,
            state: "failed-with-effects",
            counts: { ...NONE, "unstaged-only": 1 },
            files: [{ entryId: idOf(read, "part.txt", first), outcome: "unstaged-only", code: "error", reason: "sharing-violation" }],
          });
        } finally {
          service.runner.inject.workingReply = null;
        }
        expect(gitTemps(repo)).toEqual([]);
      }
    }),
    TIMEOUT_MS,
  );

  caseTest("T085", "a canceled 25-file run counts 25 not-started files and lists the first 20 in the renderer tree order (data-model §9)", SHELL, async () => {
    let target: Service | null = null;
    await withService(
      {
        name: "t085-first",
        revertCheckpoint: async (c: RevertCheckpoint) => {
          if (c.step === "checkout-index") await target!.cancel(c.operationId);
        },
      },
      async (service) => {
        target = service;
        // Byte order puts `a-b` and `a.txt` before `a/b`, and `z/inner.txt` last. The 005 tree order puts each folder first.
        const paths = ["a.txt", "a/b", "a-b", "z/inner.txt", ...Array.from({ length: 21 }, (_, k) => `f${String(k).padStart(2, "0")}.txt`)];
        const repo = build("first", Object.fromEntries(paths.map((p) => [p, `${p}\n`])), (r) => {
          for (const p of paths) write(r, p, `${p} changed\n`);
        });
        const { r, read } = await open(service, repo);
        const entries = read.entries.filter((e) => e.category === "unstaged");
        expect(entries.length).toBe(25);
        const reviewed = await reviewOk(service, r, read, entries.map((e) => e.entryId));
        const done = await run(service, r, reviewed.workbenchToken);
        const first = inTreeOrder(entries).slice(0, 20).map((e) => e.entryId);
        expect(first).not.toEqual(entries.toSorted((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path))).slice(0, 20).map((e) => e.entryId));
        expect({ state: done.state, code: done.code, counts: done.result?.counts, files: done.result?.files.map((f) => [f.entryId, f.outcome]) }).toEqual({
          state: "canceled",
          code: "CANCELED",
          counts: { ...NONE, "not-started": 25 },
          files: first.map((entryId) => [entryId, "not-started"]),
        });
      },
    );
  }, TIMEOUT_MS);

  caseTest("T084", `a 300-file run sends at most ${REVERT_PROGRESS_EVENTS_PER_SECOND} revert-files events per second, from fileIndex 0 to the file count (contract Δ2, T084)`, SHELL, () =>
    withService({ name: "t084-rate" }, async (service) => {
      const paths = Array.from({ length: 300 }, (_, k) => `f${String(k).padStart(3, "0")}.txt`);
      const repo = build("rate", Object.fromEntries(paths.map((p) => [p, `${p}\n`])), (r) => {
        for (const p of paths) write(r, p, `${p} changed\n`);
      });
      const { r, read } = await open(service, repo);
      const reviewed = await reviewOk(service, r, read, paths.map((p) => idOf(read, p, "unstaged")));
      const started = performance.now();
      const done = await run(service, r, reviewed.workbenchToken);
      const wallMs = performance.now() - started;
      expect(outcome(done)).toEqual(SUCCEEDED);
      const sent = counters(service);
      expect({ first: sent.at(0), last: sent.at(-1), rising: sent.every((c, k) => c.fileCount === 300 && (k === 0 || c.fileIndex > sent[k - 1]!.fileIndex)) }).toEqual({ first: { fileIndex: 0, fileCount: 300 }, last: { fileIndex: 300, fileCount: 300 }, rising: true });
      expect(sent.length).toBeLessThanOrEqual(2 + Math.floor((wallMs * REVERT_PROGRESS_EVENTS_PER_SECOND) / 1000));
    }),
    LONG_TIMEOUT_MS,
  );

  caseTest("T084", "a Cancel at the fourth write sends the count of the answered writes before the reconcile (contract Δ2, T084)", SHELL, async () => {
    let target: Service | null = null;
    let writes = 0;
    await withService(
      {
        name: "t084-cancel",
        revertCheckpoint: async (c: RevertCheckpoint) => {
          if (c.step === "before-write" && ++writes === 4) await target!.cancel(c.operationId);
        },
      },
      async (service) => {
        target = service;
        const paths = Array.from({ length: 10 }, (_, k) => `f${k}.txt`);
        const repo = build("t084-cancel", Object.fromEntries(paths.map((p) => [p, `${p}\n`])), (r) => {
          for (const p of paths) write(r, p, `${p} changed\n`);
        });
        const { r, read } = await open(service, repo);
        const reviewed = await reviewOk(service, r, read, paths.map((p) => idOf(read, p, "unstaged")));
        const done = await run(service, r, reviewed.workbenchToken);
        const ids = paths.map((p) => idOf(read, p, "unstaged"));
        expect({ state: done.state, counts: done.result?.counts, files: done.result?.files.map((f) => [f.entryId, f.outcome]) }).toEqual({
          state: "failed-with-effects",
          counts: { ...NONE, reverted: 3, "not-changed": 1, "not-started": 6 },
          files: [[ids[3], "not-changed"], ...ids.slice(4).map((id) => [id, "not-started"])],
        });
        // The fourth request still went out and got the `stopped` reply, so the run counts four answered writes.
        expect(counters(service).at(-1)).toEqual({ fileIndex: 4, fileCount: 10 });
      },
    );
  }, TIMEOUT_MS);

  caseTest(TASK, "the index part changes all files or none: a failed update-index and a lock before publication change nothing", SHELL, async () => {
    let repo = "";
    let lockAtIndex = false;
    await withService(
      {
        name: "t029-none",
        revertCheckpoint: (c: RevertCheckpoint) => {
          if (c.step === "before-index" && lockAtIndex) writeFileSync(`${gitPathOf(repo, "index")}.lock`, "");
        },
      },
      async (service) => {
        repo = build("none", { "a.txt": "a\n", "b.txt": "b\n", "keep.txt": "keep\n" }, (r) => {
          write(r, "a.txt", "a2\n");
          write(r, "b.txt", "b2\n");
          add(r, "a.txt", "b.txt");
        });
        const { r, read } = await open(service, repo);
        const ids = [idOf(read, "a.txt", "staged"), idOf(read, "b.txt", "staged")];
        const before = state(repo);
        const gitFiles = readdirSync(join(repo, ".git"));
        service.runner.inject.exit = (call) => (call.arguments.includes("update-index") ? 1 : undefined);
        try {
          const done = await run(service, r, (await reviewOk(service, r, read, ids)).workbenchToken);
          expect({ state: done.state, code: done.code, index: done.result?.index, counts: done.result?.counts, outcomes: done.result?.files.map((f) => f.outcome) }).toEqual({ state: "failed", code: "GIT_FAILED", index: "refused", counts: { ...NONE, "not-started": 2 }, outcomes: ["not-started", "not-started"] });
        } finally {
          service.runner.inject.exit = undefined;
        }
        expect({ state: state(repo), gitFiles: readdirSync(join(repo, ".git")) }).toEqual({ state: before, gitFiles });
        // Plan.md D7: a lock refusal gives the 001 lock guidance, and no working file changes.
        lockAtIndex = true;
        const locked = await run(service, r, (await reviewOk(service, r, read, ids)).workbenchToken);
        lockAtIndex = false;
        rmSync(`${gitPathOf(repo, "index")}.lock`);
        expect(refusal(locked)).toEqual({ state: "failed", code: "LOCKED", result: { path: expect.stringMatching(/index\.lock$/), remedy: { text: LOCKED_REMEDY } } });
        expect({ state: state(repo), writes: frames(service, "fileReplace").length }).toEqual({ state: before, writes: 0 });
      },
    );
  }, TIMEOUT_MS);

  caseTest(TASK, "a file that changes between the index part and its write gives unstaged-only (the before-write seam)", SHELL, async () => {
    let repo = "";
    const seen: string[] = [];
    await withService(
      {
        name: "t029-unstaged-only",
        revertCheckpoint: (c: RevertCheckpoint) => {
          seen.push(c.step);
          // A second hard link keeps the bytes and changes the bound link count (plan.md D8 `facts`).
          if (c.step === "before-write") linkSync(join(repo, "f.txt"), join(fixtureDir(`t029-link-${builds}`), "f-link.txt"));
        },
      },
      async (service) => {
        repo = build("unstaged-only", { "f.txt": "f1\n" }, (r) => {
          write(r, "f.txt", "f2\n");
          add(r, "f.txt");
        });
        const { r, read } = await open(service, repo);
        const reviewed = await reviewOk(service, r, read, [idOf(read, "f.txt", "staged")]);
        const head = g(repo, ["ls-tree", "-z", "HEAD", "--", "f.txt"]).toString("latin1");
        const done = await run(service, r, reviewed.workbenchToken);
        // Spec FR-017: the outcome names why the write did not change the file, with the reply code of not-changed.
        expect({ state: done.state, code: done.code, index: done.result?.index, files: done.result?.files }).toEqual({
          state: "failed-with-effects",
          code: "FAILED_WITH_EFFECTS",
          index: "published",
          files: [{ entryId: idOf(read, "f.txt", "staged"), outcome: "unstaged-only", code: "refused", reason: "hard-link" }],
        });
        expect(seen).toEqual(["before-index", "checkout-index", "before-write"]);
        // The index holds the HEAD entry, and the working file keeps its bytes. Status then shows the change as unstaged.
        expect(indexOf(repo).split("\t")[0]!.split(" ")[1]).toBe(head.split(" ")[2]!.split("\t")[0]);
        expect(readFileSync(join(repo, "f.txt"), "utf8")).toBe("f2\n");
        expect(gitTemps(repo)).toEqual([]);
      },
    );
  }, TIMEOUT_MS);

  for (const code of ["sharing-violation", "access-denied", "disk-full", "read-only-volume"] as const) {
    caseTest(TASK, `a ${code} reply gives failed with that code and the old bytes (spec FR-041)`, SHELL, () =>
      withService({ name: `t029-${code}` }, async (service) => {
        const repo = build(code, TWO, changeTwo);
        const { r, read } = await open(service, repo);
        const reviewed = await reviewOk(service, r, read, [idOf(read, "a.txt", "unstaged")]);
        const before = state(repo);
        service.runner.inject.workingReply = () => ({ result: "error", code });
        try {
          const done = await run(service, r, reviewed.workbenchToken);
          // Data-model §8: `error` with the reply code as `reason` selects the FR-041 text.
          expect({ state: done.state, code: done.code, files: done.result?.files }).toEqual({ state: "failed", code: "GIT_FAILED", files: [{ entryId: idOf(read, "a.txt", "unstaged"), outcome: "not-changed", code: "error", reason: code }] });
        } finally {
          service.runner.inject.workingReply = null;
        }
        expect(state(repo)).toEqual(before);
        expect(gitTemps(repo)).toEqual([]);
      }),
      TIMEOUT_MS,
    );
  }
});

// T083 (contracts Δ3 `runWorkbench`): the reconcile reads. `enterReconciling` sends the `reconciliation` event before them, so a seam can act on them alone.
const reconciling = (service: Service) => (service.progress as { phase?: string }[]).some((p) => p.phase === "reconciliation");
// Each file has its own bytes, so a digest names one file only.
const changedFiles = (name: string, paths: readonly string[]) =>
  build(name, Object.fromEntries(paths.map((p) => [p, `${p}\n`])), (repo) => {
    for (const p of paths) write(repo, p, `${p} changed\n`);
  });
// 4 frames of FILE_FACT_ENTRIES.
const FRAMED = Array.from({ length: 200 }, (_, k) => `f${String(k).padStart(3, "0")}.txt`);
// 3,000 paths of 63 characters need several command-line batches (WINDOWS_COMMAND_LINE_UNITS). 64 of them fit one, so D5a keeps its batched read.
const LONG = Array.from({ length: 3_000 }, (_, k) => `t083-a-folder-with-a-long-name/a-file-with-a-long-name-${String(k).padStart(4, "0")}.txt`);

describe("revert files: the reconcile reads the digests in parallel frames and the index beside them (T083, contracts Δ3)", () => {
  caseTest("T083", "200 files: frame 0 of the fresh digests replies last, and each outcome still matches its own file", SHELL, () =>
    withService({ name: "t083-order" }, async (service) => {
      const repo = changedFiles("order", FRAMED);
      const oracle = restored(repo, FRAMED);
      const { r, read } = await open(service, repo);
      const reviewed = await reviewOk(service, r, read, FRAMED.map((p) => idOf(read, p, "unstaged")));
      const calls = service.runner.fileFactCalls;
      let from = -1;
      // Frame 0 waits until the other 3 frames replied. For a serial read, the wait ends at the walk deadline (contract §6 "Walks").
      service.runner.inject.holdWalk = async (kind) => {
        if (kind !== "fileFacts" || !reconciling(service) || from >= 0) return;
        from = calls.length;
        const end = performance.now() + GIT_PROCESS_DEADLINE_MS;
        while (calls.length < from + 3 && performance.now() < end) await Bun.sleep(10);
      };
      try {
        const done = await run(service, r, reviewed.workbenchToken);
        const firsts = calls.slice(from).map((c) => c.files[0]!.path.join("/"));
        expect({ ...outcome(done), counts: done.result?.counts, files: done.result?.files, frames: firsts.toSorted(), last: firsts.at(-1) }).toEqual({
          ...SUCCEEDED,
          counts: { ...NONE, reverted: 200 },
          files: [],
          frames: ["f000.txt", "f064.txt", "f128.txt", "f192.txt"],
          last: "f000.txt",
        });
      } finally {
        service.runner.inject.holdWalk = null;
      }
      expect({ index: indexOf(repo), files: workingFileDigests(repo) }).toEqual(oracle);
    }),
    LONG_TIMEOUT_MS,
  );

  // 200 files make 4 frames, so both lanes run all 4 at once. The cap of MULTI_FILE_PROOF_CONCURRENCY (8) needs more than 8 × FILE_FACT_ENTRIES (512) files.
  const FRAMES = Math.min(Math.ceil(FRAMED.length / FILE_FACT_ENTRIES), MULTI_FILE_PROOF_CONCURRENCY);
  caseTest("T083", `200 files: the reconcile and the review target digest run ${FRAMES} digest frames at once, and every other digest read runs one frame at a time`, SHELL, () =>
    withService({ name: "t083-lanes" }, async (service) => {
      const repo = changedFiles("lanes", FRAMED);
      const { r, read } = await open(service, repo);
      const most = { reconcile: 0, target: 0, other: 0 };
      const active = { reconcile: 0, target: 0, other: 0 };
      // Each hold stays open until a macrotask after the first open hold. The lanes start their `fileFacts` calls in one synchronous turn, so the peak counts every lane.
      // Feature 012 T046: the review target digest (`targetFacts`) is the only `detail` read with `stream`.
      const held: (() => void)[] = [];
      service.runner.inject.holdWalk = (kind, request) => {
        if (kind !== "fileFacts") return Promise.resolve();
        const key = reconciling(service) ? "reconcile" : request?.detail === true && request.stream === true ? "target" : "other";
        most[key] = Math.max(most[key], ++active[key]);
        if (held.length === 0) setImmediate(() => held.splice(0).forEach((release) => release()));
        return new Promise<void>((resolve) => held.push(() => (active[key]--, resolve())));
      };
      try {
        const reviewed = await reviewOk(service, r, read, FRAMED.map((p) => idOf(read, p, "unstaged")));
        const done = await run(service, r, reviewed.workbenchToken);
        expect({ ...outcome(done), counts: done.result?.counts, reconcile: most.reconcile, target: most.target, other: most.other }).toEqual({
          ...SUCCEEDED,
          counts: { ...NONE, reverted: 200 },
          reconcile: FRAMES,
          target: FRAMES,
          other: 1,
        });
      } finally {
        service.runner.inject.holdWalk = null;
      }
    }),
    LONG_TIMEOUT_MS,
  );

  caseTest("T083", "a failed fresh index read beside a digest frame at its deadline leaves the outcome unknown with the cause DEADLINE (001 contract §5)", SHELL, () =>
    withService({ name: "t083-deadline" }, async (service) => {
      const repo = build("t083-deadline", TWO, changeTwo);
      const { r, read } = await open(service, repo);
      const reviewed = await reviewOk(service, r, read, [idOf(read, "a.txt", "unstaged"), idOf(read, "sub/c.txt", "unstaged")]);
      const { inject } = service.runner;
      let renamed = 0;
      // `walk` reads `inject.deadlineMs` before it calls `holdWalk`, so the last write sets it for the reconcile walk.
      inject.replaceStep = (step) => {
        if (step === "renamed" && ++renamed === 2) inject.deadlineMs = 50;
        return undefined;
      };
      inject.holdWalk = (kind) => {
        if (kind !== "fileFacts" || !reconciling(service)) return Promise.resolve();
        inject.deadlineMs = null;
        return new Promise<void>(() => {});
      };
      inject.exit = (call) => (reconciling(service) && call.arguments.includes("ls-files") ? 1 : undefined);
      try {
        const done = await run(service, r, reviewed.workbenchToken);
        const entry = service.log().find((e) => (e as { operationId?: string }).operationId === done.operationId) as { cause?: string } | undefined;
        expect({ ...outcome(done), renamed, cause: entry?.cause }).toEqual({ state: "unknown", code: "STATE_UNKNOWN", renamed: 2, cause: "DEADLINE" });
      } finally {
        inject.replaceStep = null;
        inject.holdWalk = null;
        inject.exit = undefined;
        inject.deadlineMs = null;
      }
    }),
    TIMEOUT_MS,
  );

  // A Cancel at the first `checkout-index` leaves every file unchanged, and the reconcile still reads all 3,000 paths.
  // Each `ls-files --stage` call names its window: the review, the run before the reconcile, or the reconcile.
  async function longRun(name: string, stdout?: (args: readonly string[]) => Uint8Array | undefined) {
    let target: Service | null = null;
    let at = "review";
    const listings: { at: string; args: readonly string[] }[] = [];
    let done: ServiceResponse<RevertRun> | null = null;
    await withService(
      {
        name,
        revertCheckpoint: async (c: RevertCheckpoint) => {
          if (c.step === "checkout-index") await target!.cancel(c.operationId);
        },
      },
      async (service) => {
        target = service;
        const repo = changedFiles(name, LONG);
        const { r, read } = await open(service, repo);
        const release = service.runner.holdStart((call) => {
          if (call.arguments.includes("ls-files") && call.arguments.includes("--stage")) listings.push({ at: reconciling(service) ? "reconcile" : at, args: call.arguments });
          return false;
        });
        if (stdout !== undefined) service.runner.inject.stdout = (call) => stdout(call.arguments);
        try {
          const reviewed = await reviewOk(service, r, read, LONG.map((p) => idOf(read, p, "unstaged")));
          at = "run";
          done = await run(service, r, reviewed.workbenchToken);
        } finally {
          release();
          service.runner.inject.stdout = undefined;
        }
      },
    );
    const of = (window: string) => listings.filter((l) => l.at === window).map((l) => l.args);
    return { done: done!, review: of("review"), reconcile: of("reconcile") };
  }

  caseTest("T083", "3,000 long paths: the review and the reconcile each read the index entries with exactly one whole-index ls-files -z --stage", SHELL, async () => {
    const { done, review, reconcile } = await longRun("t083-whole");
    expect({ state: done.state, counts: done.result?.counts, review, reconcile }).toEqual({ state: "canceled", counts: { ...NONE, "not-started": LONG.length }, review: [indexListArgs()], reconcile: [indexListArgs()] });
  }, LONG_TIMEOUT_MS);

  caseTest("T083", "3,000 long paths: a whole index above MUTATION_RAW_INDEX_BYTES falls back to the batched reads, which list every path once", SHELL, async () => {
    const above = new Uint8Array(MUTATION_RAW_INDEX_BYTES + 1);
    const { done, review, reconcile } = await longRun("t083-fallback", (args) => (Bun.deepEquals(args, indexListArgs()) ? above : undefined));
    const listed = (reads: (readonly string[])[]) => ({ first: reads[0], batches: reads.length - 1 >= 2, paths: reads.slice(1).flatMap((args) => args.slice(args.indexOf("--") + 1)).toSorted() });
    const fallback = { first: indexListArgs(), batches: true, paths: LONG.toSorted() };
    expect({ state: done.state, counts: done.result?.counts, review: listed(review), reconcile: listed(reconcile) }).toEqual({ state: "canceled", counts: { ...NONE, "not-started": LONG.length }, review: fallback, reconcile: fallback });
  }, LONG_TIMEOUT_MS);

  // T087: contracts Δ3 names the whole-index read for the review and the reconcile only. 64 paths of about 590 units need two command lines.
  caseTest("T087", "a D5a batch of 64 long paths reads its index entries in batched ls-files reads; the review and the reconcile each take one whole-index read", SHELL, () =>
    withService({ name: "t087-d5a" }, async (service) => {
      const paths = Array.from({ length: FILE_FACT_ENTRIES }, (_, k) => `t087-${"a".repeat(240)}/${"b".repeat(240)}/${String(k).padStart(2, "0")}-${"c".repeat(100)}.txt`);
      const repo = build("t087-d5a", null, (repo) => {
        g(repo, ["config", "core.longpaths", "true"]);
        for (const p of paths) write(repo, p, `${p}\n`);
        g(repo, ["add", "-A"]);
        g(repo, ["commit", "-q", "--no-verify", "-m", "base"]);
        for (const p of paths) write(repo, p, `${p} changed\n`);
      });
      // The paths do not fit one command line, so the oracle restores every path. Each path is a target.
      const copy = copyRepo(repo, `t087-oracle-${++builds}`);
      g(copy, ["restore", "--staged", "--worktree", "--source=HEAD", "--", "."]);
      const oracle = { index: indexOf(copy), files: workingFileDigests(copy) };
      const { r, read } = await open(service, repo);
      let at = "review";
      const listings: { at: string; args: readonly string[] }[] = [];
      const release = service.runner.holdStart((call) => {
        if (call.arguments.includes("ls-files") && call.arguments.includes("--stage")) listings.push({ at: reconciling(service) ? "reconcile" : at, args: call.arguments });
        return false;
      });
      let done: ServiceResponse<RevertRun>;
      try {
        const reviewed = await reviewOk(service, r, read, paths.map((p) => idOf(read, p, "unstaged")));
        at = "run";
        done = await run(service, r, reviewed.workbenchToken);
      } finally {
        release();
      }
      const of = (window: string) => listings.filter((l) => l.at === window).map((l) => l.args);
      const batched = of("run").map((args) => (Bun.deepEquals(args, indexListArgs()) ? "whole" : args.slice(args.indexOf("--") + 1).length));
      // The run repeats the review reads (one whole-index read). Then D5a steps 1 and 3 each read the batch in two command lines.
      const [first, ...d5a] = batched;
      const split = first === "whole" && d5a.length === 4 && d5a.every((n) => typeof n === "number" && n < FILE_FACT_ENTRIES) && (d5a[0] as number) + (d5a[1] as number) === FILE_FACT_ENTRIES;
      expect({ ...outcome(done), counts: done.result?.counts, review: of("review"), reconcile: of("reconcile"), run: split ? "batched" : batched }).toEqual({
        ...SUCCEEDED,
        counts: { ...NONE, reverted: FILE_FACT_ENTRIES },
        review: [indexListArgs()],
        reconcile: [indexListArgs()],
        run: "batched",
      });
      expect({ index: indexOf(repo), files: workingFileDigests(repo) }).toEqual(oracle);
    }),
    LONG_TIMEOUT_MS,
  );
});

describe("revert reviews always answer, and their refusal values fit the result schema (defects of batch 2)", () => {
  // T039 (plan.md D4): the staged-lines review answers with its plan.
  caseTest(TASK, "a staged-lines review answers with the staged plan", SHELL, () =>
    withService({ name: "t029-staged-lines" }, async (service) => {
      const repo = build("staged-lines", { "f.txt": "a\nb\nc\n" }, (r) => {
        write(r, "f.txt", "a\nB\nc\n");
        add(r, "f.txt");
      });
      const { r, read } = await open(service, repo);
      const c = await compare(service, r.repositoryId, "f.txt", "staged", read);
      const response = await service.request<{ plan: unknown }>("reviewWorkbench", { snapshotId: read.snapshotId, action: "revert-lines", comparisonId: c.comparisonId, hunkId: c.hunkIds[0]! }, { repositoryId: r.repositoryId, repositoryGeneration: read.generation });
      expect({ ...outcome(response), plan: response.result?.plan }).toEqual({ ...SUCCEEDED, plan: { scope: "staged", fileBytes: b64("f.txt"), lines: null } });
    }),
    TIMEOUT_MS,
  );

  for (const promisor of [true, false]) {
    caseTest(TASK, `a missing HEAD blob ${promisor ? "with a promisor remote gives OBJECT_MISSING with the file path and the 001 remedy" : "without a promisor remote gives GIT_FAILED"} (spec FR-005)`, SHELL, () =>
      withService({ name: `t029-missing-${promisor}` }, async (service) => {
        const repo = build(`missing-${promisor}`, { "f.txt": "f1\n" }, (r) => write(r, "f.txt", "f2\n"));
        if (promisor) g(repo, ["config", "--local", "remote.origin.promisor", "true"]);
        const oid = g(repo, ["rev-parse", "HEAD:f.txt"]).toString("utf8").trim();
        const before = workingFileDigests(repo);
        const { r, read } = await open(service, repo);
        // The status read needs no blob of an unstaged change. The review asks `cat-file --batch-check` for the HEAD blob.
        rmSync(join(repo, ".git", "objects", oid.slice(0, 2), oid.slice(2)));
        const response = await review(service, r, read, [idOf(read, "f.txt", "unstaged")]);
        expect(refusal(response)).toEqual(promisor ? { state: "failed", code: "OBJECT_MISSING", result: { path: expect.stringMatching(/f\.txt$/), remedy: { text: OBJECT_MISSING_REMEDY } } } : { state: "failed", code: "GIT_FAILED", result: undefined });
        expect(workingFileDigests(repo)).toEqual(before);
      }),
      TIMEOUT_MS,
    );
  }
});
