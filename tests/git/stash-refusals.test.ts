// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T044: the review and run refusals of data-model §7 for the five stash actions leave the index, the working bytes, and the stash list unchanged (SC-004, data-model §7, plan.md D4, D6, D7, D8).
// The SHA-256 of the index file, the plan.md D15 state, and the absence of `index.lock` decide each case. No step of policy `integrate` starts.

import { describe, expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { STATUS_LISTING_BYTES, STATUS_LISTING_RECORDS } from "../../src/contracts/limits";
import { LOCKED_REMEDY } from "../../src/git-service/index-lock";
import { registerWorkbenchAction } from "../../src/git-service/workbench-review";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { sha256, workingFileDigests } from "./git-oracle";
import { git, gitPathOf, gitText, until, withService } from "./hunk-harness";
import { caseTest, type Capability, type RegistrationResult, type Service } from "./service-harness";
import { approved, committed, copyOf, NON_ZERO, outcome, refusal, review, reviewed, run, stashed, stashOids, steps, unavailable } from "./stash-harness";

for (const module of ["stash", "workbench-review", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T044";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 300_000;
const PUSH = (o: { includeUntracked?: boolean; staged?: boolean } = {}) => ({ action: "stash-push", message: null, includeUntracked: o.includeUntracked ?? false, keepIndex: false, staged: o.staged ?? false });
const APPLY = (stash: string) => ({ action: "stash-apply", stash, restoreIndex: true });
const POP = (stash: string) => ({ action: "stash-pop", stash, restoreIndex: true });
const DROP = (stash: string) => ({ action: "stash-drop", stash });
const BRANCH = (stash: string, name = "nb") => ({ action: "stash-branch", stash, name });
const ENTRY_ACTIONS = [APPLY, POP, DROP, BRANCH] as const;
const ABSENT = { state: "failed", code: "UNKNOWN_TARGET", result: { reason: "absent" } };
const IN_PROGRESS = { state: "failed", code: "OPERATION_IN_PROGRESS", result: undefined };
const conflictedIndex = { state: "failed", code: "CONFLICTED", result: { unmerged: 1 } };
const inTheWay = (paths: string[]) => ({ state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths, more: 0 } });

const write = (repo: string, path: string, text: string) => {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
};

// SC-004: the index file bytes, HEAD, the index entries, the working bytes, the untracked files, the stash reflog, and no `index.lock`.
// Each read allows an unborn HEAD and an absent `refs/stash`.
function snapshot(repo: string) {
  const index = gitPathOf(repo, "index");
  const stash = gitText(repo, ["rev-parse", "--verify", "-q", "refs/stash"], { allowExit: [0, 1] }) !== "";
  return {
    indexDigest: existsSync(index) ? sha256(readFileSync(index)) : null,
    lock: existsSync(gitPathOf(repo, "index.lock")),
    head: gitText(repo, ["rev-parse", "--verify", "-q", "HEAD"], { allowExit: [0, 1] }),
    entries: gitText(repo, ["ls-files", "-z", "--stage"]),
    files: workingFileDigests(repo),
    untracked: gitText(repo, ["ls-files", "-z", "--others", "--exclude-standard"]),
    stash: stash ? gitText(repo, ["log", "-g", "-z", "--format=%H%x00%gd%x00%gs", "refs/stash", "--"]) : null,
  };
}

// Unmerged index entries of `f.txt` without a marker (git-update-index(1) `--index-info`).
function unmerge(repo: string): void {
  const blob = gitText(repo, ["rev-parse", "HEAD:f.txt"]).trim();
  git(repo, ["update-index", "--index-info"], { input: Buffer.from(`0 ${"0".repeat(40)}\tf.txt\n100644 ${blob} 1\tf.txt\n100644 ${blob} 2\tf.txt\n100644 ${blob} 3\tf.txt\n`) });
}

// git-merge(1): a merge in progress records MERGE_HEAD, so the 001 operation state is `merge` (plan.md D2).
const mergeInProgress = (repo: string) => writeFileSync(gitPathOf(repo, "MERGE_HEAD"), `${gitText(repo, ["rev-parse", "HEAD"]).trim()}\n`);

// Each review refuses with its expectation; no step starts, and the SC-004 snapshot stays.
async function refusesAll(service: Service, r: RegistrationResult, repo: string, name: string, cases: readonly (readonly [object, unknown])[]): Promise<void> {
  const before = snapshot(repo);
  const from = service.runner.calls.length;
  for (const [payload, expected] of cases) expect({ name, payload, ...refusal(await review(service, r, payload)) } as object).toEqual({ name, payload, ...(expected as object) });
  expect({ name, steps: steps(service, from) }).toEqual({ name, steps: [] });
  expect({ name, state: snapshot(repo) }).toEqual({ name, state: before });
}

let builds = 0;

describe("stash refusals keep every byte (T044, SC-004)", () => {
  caseTest(TASK, "SC-004 and data-model §7, push: unborn, nothing-to-stash, nothing-staged, CONFLICTED, UNTRACKED_IN_WAY, and OPERATION_IN_PROGRESS keep the index digest, the working bytes, and the list", SHELL, () =>
    withService({ name: "t044-push" }, async (service) => {
      const unborn = join(fixtureDir(`t044-unborn-${++builds}`), "repo");
      mkdirSync(unborn, { recursive: true });
      git(unborn, ["init", "-q", "-b", "main"]);
      write(unborn, "u.txt", "u\n");
      await refusesAll(service, await approved(service, unborn), unborn, "unborn", [[PUSH({ includeUntracked: true }), unavailable("unborn")]]);

      const clean = stashed("t044-push-clean", ["older"]);
      const nothing = { state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "nothing-to-stash", plan: { submodules: false, ignoredReplaced: 0 } } };
      await refusesAll(service, await approved(service, clean), clean, "clean", [[PUSH(), nothing], [PUSH({ staged: true }), nothing]]);

      const unstaged = stashed("t044-push-unstaged", ["older"]);
      write(unstaged, "f.txt", "local\n");
      await refusesAll(service, await approved(service, unstaged), unstaged, "nothing-staged", [[PUSH({ staged: true }), unavailable("nothing-staged")]]);

      const conflicted = stashed("t044-push-conflicted", ["older"]);
      unmerge(conflicted);
      await refusesAll(service, await approved(service, conflicted), conflicted, "conflicted", [[PUSH(), conflictedIndex]]);

      // FR-013: an untracked folder in place of the tracked file `f.txt`.
      const folder = stashed("t044-push-folder", ["older"]);
      rmSync(join(folder, "f.txt"));
      write(folder, "f.txt/keep.txt", "keep\n");
      await refusesAll(service, await approved(service, folder), folder, "in-the-way", [[PUSH(), inTheWay(["f.txt"])], [PUSH({ includeUntracked: true }), inTheWay(["f.txt"])]]);

      const merging = stashed("t044-push-merge", ["older"]);
      write(merging, "f.txt", "local\n");
      mergeInProgress(merging);
      await refusesAll(service, await approved(service, merging), merging, "merge", [[PUSH(), IN_PROGRESS]]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "SC-004 and data-model §7, Apply, Pop, Drop, and Create branch: absent, not-stash-like, stash-duplicate, CONFLICTED, and OPERATION_IN_PROGRESS keep the index digest, the working bytes, and the list", SHELL, () =>
    withService({ name: "t044-entries" }, async (service) => {
      const repo = stashed("t044-shape", ["first", "second"]);
      const [, first] = stashOids(repo) as [string, string];
      // Data-model §2: `stash store` of an older entry writes a second record of it. A one-parent commit on top is not stash-like (U-7 (a)).
      git(repo, ["stash", "store", "-m", "again", first]);
      const single = gitText(repo, ["commit-tree", "-p", "HEAD", "-m", "single", "HEAD^{tree}"]).trim();
      git(repo, ["update-ref", "--create-reflog", "-m", "single", "refs/stash", single]);
      const head = gitText(repo, ["rev-parse", "HEAD"]).trim();
      const r = await approved(service, repo);
      await refusesAll(service, r, repo, "shape", [
        ...ENTRY_ACTIONS.map((make) => [make(head), ABSENT] as const),
        ...ENTRY_ACTIONS.map((make) => [make(single), unavailable("not-stash-like")] as const),
        ...ENTRY_ACTIONS.map((make) => [make(first), unavailable("stash-duplicate")] as const),
      ]);

      const conflicted = stashed("t044-entries-conflicted", ["entry"]);
      const [w] = stashOids(conflicted) as [string];
      unmerge(conflicted);
      await refusesAll(service, await approved(service, conflicted), conflicted, "conflicted", [APPLY, POP, BRANCH].map((make) => [make(w), conflictedIndex] as const));

      const merging = stashed("t044-entries-merge", ["entry"]);
      const [m] = stashOids(merging) as [string];
      mergeInProgress(merging);
      await refusesAll(service, await approved(service, merging), merging, "merge", ENTRY_ACTIONS.map((make) => [make(m), IN_PROGRESS] as const));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "SC-004, FR-014, FR-023, and FR-025: a parent-3 path in the way, name-exists, invalid-name, local-changes, and the Create branch checkout in the way keep the index digest, the working bytes, and the list", SHELL, () =>
    withService({ name: "t044-paths" }, async (service) => {
      const repo = committed(`t044-way-${++builds}`, { "f.txt": "base\n", "t.txt": "t\n" });
      write(repo, "t.txt", "t local\n");
      write(repo, "u.txt", "u\n");
      git(repo, ["stash", "push", "--quiet", "--include-untracked", "-m", "entry"]);
      const [w] = stashOids(repo) as [string];
      write(repo, "u.txt", "local\n");
      const r = await approved(service, repo);
      await refusesAll(service, r, repo, "parent 3", [
        [APPLY(w), inTheWay(["u.txt"])],
        [POP(w), inTheWay(["u.txt"])],
        [BRANCH(w, "main"), { state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "name-exists", ref: "refs/heads/main" } }],
        [BRANCH(w, "a..b"), unavailable("invalid-name")],
      ]);

      const local = stashed("t044-local", ["entry"]);
      const [l] = stashOids(local) as [string];
      write(local, "f.txt", "local\n");
      await refusesAll(service, await approved(service, local), local, "local-changes", [[BRANCH(l), unavailable("local-changes")]]);

      // Plan.md D7: the checkout from HEAD to H writes `g.txt`, which HEAD deleted, and an untracked `g.txt` is there.
      const moved = committed(`t044-checkout-${++builds}`, { "f.txt": "base\n", "g.txt": "g\n" });
      write(moved, "f.txt", "stash\n");
      git(moved, ["stash", "push", "--quiet", "-m", "entry"]);
      const [c] = stashOids(moved) as [string];
      git(moved, ["rm", "-q", "--", "g.txt"]);
      git(moved, ["commit", "-q", "--no-verify", "-m", "H2"]);
      write(moved, "g.txt", "local\n");
      await refusesAll(service, await approved(service, moved), moved, "checkout", [[BRANCH(c), inTheWay(["g.txt"])]]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "SC-004 and plan.md D6 step 1, D8 step 1: an entry dropped after the review refuses the run of Apply, Pop, Drop, and Create branch with STALE_REVIEW stash-changed; no step starts and every byte stays", SHELL, () =>
    withService({ name: "t044-stale" }, async (service) => {
      const repo = stashed("t044-stale", ["older", "entry"]);
      const [w] = stashOids(repo) as [string, string];
      const r = await approved(service, repo);
      const tokens = [];
      for (const make of ENTRY_ACTIONS) tokens.push(await reviewed(service, r, make(w)));
      git(repo, ["stash", "drop", "--quiet", "refs/stash@{0}"]);
      const before = snapshot(repo);
      const from = service.runner.calls.length;
      for (const rv of tokens) expect(refusal(await run(service, r, rv.workbenchToken))).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: rv.action, reason: "stash-changed" } });
      expect(steps(service, from)).toEqual([]);
      expect(snapshot(repo)).toEqual(before);
      expect(outcome(await review(service, r, DROP(w)))).toEqual({ state: "failed", code: "UNKNOWN_TARGET" });
    }),
    TIMEOUT_MS,
  );

  // FR-028 and 001 contract §5: a stash run holds the mutation exclusion of its repository (pattern `tests/git/workbench-busy.test.ts`).
  caseTest(TASK, "FR-028: while a Pop waits at its apply step, a Drop run and an Apply run of the same repository give BUSY, start no Git process, and change nothing; the Pop then succeeds", SHELL, () =>
    withService({ name: "t044-busy" }, async (service) => {
      const repo = stashed("t044-busy", ["older", "entry"]);
      const [w, older] = stashOids(repo) as [string, string];
      const r = await approved(service, repo);
      const pop = await reviewed(service, r, POP(w));
      const others = [await reviewed(service, r, DROP(older)), await reviewed(service, r, APPLY(older))];
      const isApply = (c: { arguments: readonly string[] }) => c.arguments.includes("stash") && c.arguments.includes("apply");
      const release = service.runner.holdStart(isApply);
      const requestId = service.send("runWorkbench", { workbenchToken: pop.workbenchToken, start: true }, { repositoryId: r.repositoryId });
      try {
        await until(() => service.runner.calls.some(isApply), "held apply");
        const before = snapshot(repo);
        for (const rv of others) {
          const from = service.runner.calls.length;
          const response = await service.response(service.send("runWorkbench", { workbenchToken: rv.workbenchToken, start: true }, { repositoryId: r.repositoryId }));
          expect({ action: rv.action, ...outcome(response), calls: service.runner.calls.length - from }).toEqual({ action: rv.action, state: "rejected", code: "BUSY", calls: 0 });
        }
        expect(snapshot(repo)).toEqual(before);
      } finally {
        release();
      }
      expect(outcome(await service.response(requestId))).toEqual({ state: "succeeded", code: undefined });
      expect(stashOids(repo)).toEqual([older]);
    }),
    TIMEOUT_MS,
  );
});

// One entry W with a change of `t.txt` and the untracked file `u.txt` (parent 3).
function withEntry(name: string): { repo: string; w: string; h: string } {
  const repo = committed(`${name}-${++builds}`, { "f.txt": "f\n", "t.txt": "t\n" });
  write(repo, "t.txt", "t stash\n");
  write(repo, "u.txt", "u\n");
  git(repo, ["stash", "push", "--quiet", "--include-untracked", "-m", "entry"]);
  return { repo, w: stashOids(repo)[0]!, h: gitText(repo, ["rev-parse", "HEAD"]).trim() };
}

// Replaces the output of each call that `match` accepts. The result is the count of replaced calls.
async function injected(service: Service, match: (call: { arguments: readonly string[]; input?: Uint8Array }) => boolean, bytes: Uint8Array, body: () => Promise<void>): Promise<number> {
  let hits = 0;
  service.runner.inject.stdout = (call) => (match(call) ? (hits++, bytes) : undefined);
  try {
    await body();
  } finally {
    service.runner.inject.stdout = undefined;
  }
  return hits;
}

// ---- T102: the plan.md D4 read wave keeps the refusal order ----

type Call = { arguments: readonly string[] };
const argv = (c: Call) => c.arguments.join("\0");
// Plan.md D4 step 6 listing (`resetCandidatesArgs`) and step 7 value read (`stashValueArgs`).
const isListing = (c: Call) => argv(c).includes("diff-index\0-R\0-z");
const isValueRead = (c: Call) => argv(c) === ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs", "rev-parse", "--verify", "-q", "refs/stash"].join("\0");
const lockPath = (repo: string) => gitText(repo, ["rev-parse", "--path-format=absolute", "--git-path", "refs/stash.lock"]).trimEnd();
const locked = (repo: string) => ({ state: "failed", code: "LOCKED", result: { path: lockPath(repo), remedy: { text: LOCKED_REMEDY } } });

// The review refuses with `expected` while each call that `failing` accepts exits 128. Each such call starts no process.
async function refusesWith(service: Service, r: RegistrationResult, repo: string, name: string, payload: object, expected: object, failing: (c: Call) => boolean): Promise<(number | null | undefined)[]> {
  const from = service.runner.calls.length;
  service.runner.inject.exit = (c) => (failing(c) ? 128 : undefined);
  try {
    await refusesAll(service, r, repo, name, [[payload, expected]]);
  } finally {
    service.runner.inject.exit = undefined;
  }
  return service.runner.calls.slice(from).filter(failing).map((c) => c.exit?.exitCode);
}

describe("the stash-push read wave (T102, plan.md D4)", () => {
  caseTest("T102", "plan.md D4 and D12: refs/stash.lock plus an unmerged entry gives LOCKED; every byte stays", SHELL, () =>
    withService({ name: "t102-lock-conflicted" }, async (service) => {
      const repo = stashed("t102-lock-conflicted", ["older"]);
      unmerge(repo);
      writeFileSync(lockPath(repo), "");
      await refusesAll(service, await approved(service, repo), repo, "lock-conflicted", [[PUSH(), locked(repo)]]);
    }),
    TIMEOUT_MS,
  );

  caseTest("T102", "plan.md D4: refs/stash.lock on an unborn HEAD gives LOCKED and starts no step 6 listing; every byte stays", SHELL, () =>
    withService({ name: "t102-lock-unborn" }, async (service) => {
      const repo = join(fixtureDir(`t102-lock-unborn-${++builds}`), "repo");
      mkdirSync(repo, { recursive: true });
      git(repo, ["init", "-q", "-b", "main"]);
      write(repo, "u.txt", "u\n");
      writeFileSync(lockPath(repo), "");
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      await refusesAll(service, r, repo, "lock-unborn", [[PUSH({ includeUntracked: true }), locked(repo)]]);
      expect(service.runner.calls.slice(from).filter(isListing).length).toBe(0);
    }),
    TIMEOUT_MS,
  );

  // Plan.md D15 control mutation 59 (check the step 7 result before step 3) turns this case red.
  caseTest("T102", "plan.md D4: an unmerged entry plus exit 128 of rev-parse --verify -q refs/stash gives CONFLICTED; the value read was requested; every byte stays", SHELL, () =>
    withService({ name: "t102-conflicted-value" }, async (service) => {
      const repo = stashed("t102-conflicted-value", ["older"]);
      unmerge(repo);
      const r = await approved(service, repo);
      expect(await refusesWith(service, r, repo, "conflicted-value", PUSH(), conflictedIndex, isValueRead)).toEqual([128]);
    }),
    TIMEOUT_MS,
  );

  // Research.md R9: on Windows the 8 KiB `MergeMessage` bound refuses before `message-size`, so `nothing-staged` stands for a refusal before step 6.
  caseTest("T102", "plan.md D4: nothing-staged plus exit 128 of the step 6 listing gives nothing-staged; the listing was requested; every byte stays", SHELL, () =>
    withService({ name: "t102-staged-listing" }, async (service) => {
      const repo = stashed("t102-staged-listing", ["older"]);
      write(repo, "f.txt", "local\n");
      const r = await approved(service, repo);
      expect(await refusesWith(service, r, repo, "staged-listing", PUSH({ staged: true }), unavailable("nothing-staged"), isListing)).toEqual([128]);
    }),
    TIMEOUT_MS,
  );
});

describe("read bounds of the plan.md D6 review (T044, WP5 gap 2)", () => {
  // Plan.md D6 step 3: each listing is bounded by STATUS_LISTING_BYTES and STATUS_LISTING_RECORDS, else `limit`. The record bound counts NUL-ended fields.
  caseTest(TASK, "plan.md D6 step 3: an L1 listing one field or one byte over its bound refuses with limit; a listing of exactly STATUS_LISTING_RECORDS fields is no limit, and its filler fields give MALFORMED_GIT_OUTPUT; every byte stays", SHELL, () =>
    withService({ name: "t044-listing-limit" }, async (service) => {
      const { repo, w, h } = withEntry("t044-listing-limit");
      const r = await approved(service, repo);
      const isL1 = (c: { arguments: readonly string[] }) => c.arguments.join("\0").includes(["diff-tree", "-r", "-z", "--no-renames", "--raw", "--ignore-submodules=dirty", h, w].join("\0"));
      const fields = (n: number) => new Uint8Array(Buffer.from("x\0".repeat(n), "latin1"));
      const cases: [string, Uint8Array, unknown][] = [
        ["records + 1", new Uint8Array([...fields(STATUS_LISTING_RECORDS), 0x78]), unavailable("limit")],
        ["bytes + 1", new Uint8Array(STATUS_LISTING_BYTES + 1).fill(0x78), unavailable("limit")],
        ["records", fields(STATUS_LISTING_RECORDS), { state: "failed", code: "MALFORMED_GIT_OUTPUT", result: undefined }],
      ];
      const before = snapshot(repo);
      const from = service.runner.calls.length;
      for (const [name, bytes, expected] of cases) {
        let response: unknown = null;
        const hits = await injected(service, isL1, bytes, async () => void (response = refusal(await review(service, r, APPLY(w)))));
        expect({ name, hits, response }).toEqual({ name, hits: 1, response: expected });
      }
      expect(steps(service, from)).toEqual([]);
      expect(snapshot(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  // Plan.md D6 step 3: one `cat-file --batch-command -Z` `info` read for the blobs. Its answers are bounded by STATUS_LISTING_BYTES, else `limit`, as each listing of the step.
  caseTest(TASK, "plan.md D6 step 3: blob-check answers one byte over STATUS_LISTING_BYTES refuse with limit; answers of exactly that size are no limit and give MALFORMED_GIT_OUTPUT; every byte stays", SHELL, () =>
    withService({ name: "t044-blob-answers" }, async (service) => {
      const { repo, w } = withEntry("t044-blob-answers");
      const r = await approved(service, repo);
      // `stashTreesArgs` serves the tree check and the blob check. Only the tree check asks for `^{tree}`.
      const isBlobCheck = (c: { arguments: readonly string[]; input?: Uint8Array }) => c.arguments.includes("cat-file") && c.input !== undefined && !Buffer.from(c.input).toString("latin1").includes("^{tree}");
      const cases: [string, Uint8Array, unknown][] = [
        ["bytes + 1", new Uint8Array(STATUS_LISTING_BYTES + 1).fill(0x78), unavailable("limit")],
        ["bytes", new Uint8Array(STATUS_LISTING_BYTES).fill(0x78), { state: "failed", code: "MALFORMED_GIT_OUTPUT", result: undefined }],
      ];
      const before = snapshot(repo);
      const from = service.runner.calls.length;
      for (const [name, bytes, expected] of cases) {
        let response: unknown = null;
        const hits = await injected(service, isBlobCheck, bytes, async () => void (response = refusal(await review(service, r, APPLY(w)))));
        expect({ name, hits, response }).toEqual({ name, hits: 1, response: expected });
      }
      expect(steps(service, from)).toEqual([]);
      expect(snapshot(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  // Plan.md D6 step 5: the `ls-files -z -v` read lists every index entry, so STATUS_LISTING_BYTES alone bounds it.
  caseTest(TASK, "plan.md D6 step 5: an ls-files -v answer of STATUS_LISTING_RECORDS + 1 records is no limit, and the review passes; an answer one byte over STATUS_LISTING_BYTES refuses with limit; every byte stays", SHELL, () =>
    withService({ name: "t044-tags-limit" }, async (service) => {
      const { repo, w } = withEntry("t044-tags-limit");
      const r = await approved(service, repo);
      const isTags = (c: { arguments: readonly string[] }) => c.arguments.includes("ls-files") && c.arguments.includes("-v");
      const before = snapshot(repo);
      const from = service.runner.calls.length;
      let response: unknown = null;
      let hits = await injected(service, isTags, new Uint8Array(Buffer.from("H x\0".repeat(STATUS_LISTING_RECORDS + 1), "latin1")), async () => void (response = outcome(await review(service, r, APPLY(w)))));
      expect({ name: "records + 1", hits, response }).toEqual({ name: "records + 1", hits: 1, response: { state: "succeeded", code: undefined } });
      hits = await injected(service, isTags, new Uint8Array(STATUS_LISTING_BYTES + 1).fill(0x78), async () => void (response = refusal(await review(service, r, APPLY(w)))));
      expect({ name: "bytes + 1", hits, response }).toEqual({ name: "bytes + 1", hits: 1, response: unavailable("limit") });
      expect(steps(service, from)).toEqual([]);
      expect(snapshot(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );
});

describe("parent-3 path facts (T044, WP5 package C)", () => {
  // Plan.md D6 step 5 and contract §6 "File facts": a fact `error` at a candidate gives `unreadable`. The deny entries take the traverse and list rights of `d`.
  caseTest(TASK, "plan.md D6 step 5: a parent-3 path whose file fact is an error refuses Apply and Pop with unreadable; no step starts and every byte stays", [...SHELL, "read-denial"], () =>
    withService({ name: "t044-unreadable" }, async (service) => {
      const repo = committed(`t044-unreadable-${++builds}`, { "f.txt": "f\n", "t.txt": "t\n" });
      write(repo, "t.txt", "t stash\n");
      write(repo, "d/x", "x\n");
      git(repo, ["stash", "push", "--quiet", "--include-untracked", "-m", "entry"]);
      const [w] = stashOids(repo) as [string];
      write(repo, "d/x", "local\n");
      const before = snapshot(repo);
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      const facts = service.runner.fileFactCalls.length;
      const responses: unknown[] = [];
      deny(join(repo, "d", "x"), "(RA)", true);
      deny(join(repo, "d"), "(RD,X)", true);
      try {
        for (const payload of [APPLY(w), POP(w)]) responses.push(refusal(await review(service, r, payload)));
      } finally {
        deny(join(repo, "d"), "", false);
        deny(join(repo, "d", "x"), "", false);
      }
      const errors = service.runner.fileFactCalls.slice(facts).flatMap((c) => c.facts).filter((f) => f.kind === "error").length;
      expect({ errors: errors > 0, responses }).toEqual({ errors: true, responses: [unavailable("unreadable"), unavailable("unreadable")] });
      expect(steps(service, from)).toEqual([]);
      expect(snapshot(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  // Research.md R10: a link at the parent-3 path `a/b.txt` makes Git's apply fail after it changes `t.txt`. A junction is a link that needs no privilege.
  caseTest(TASK, "FR-014 and research.md R10: a junction at a parent-3 path refuses Apply and Pop with UNTRACKED_IN_WAY; Git's own apply on a copy fails after it changes t.txt; no step starts and every byte stays", [...SHELL, "ntfs-junction"], () =>
    withService({ name: "t044-link" }, async (service) => {
      const repo = committed(`t044-link-${++builds}`, { "f.txt": "f\n", "t.txt": "t\n" });
      write(repo, "t.txt", "t stash\n");
      write(repo, "a/b.txt", "b\n");
      git(repo, ["stash", "push", "--quiet", "--include-untracked", "-m", "entry"]);
      const [w] = stashOids(repo) as [string];
      const c = copyOf(repo);
      git(c, ["update-index", "-q", "--refresh"], { allowExit: [0, 1] });
      for (const at of [repo, c]) {
        const outside = join(dirname(at), "outside");
        mkdirSync(outside, { recursive: true });
        mkdirSync(join(at, "a"), { recursive: true });
        symlinkSync(outside, join(at, "a", "b.txt"), "junction");
      }
      const t = snapshot(c).files["t.txt"];
      git(c, ["--no-lazy-fetch", "--no-replace-objects", "-c", "submodule.recurse=false", "stash", "apply", "--quiet", "--index", w], { allowExit: NON_ZERO });
      expect(snapshot(c).files["t.txt"]).not.toBe(t);
      const before = snapshot(repo);
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      for (const payload of [APPLY(w), POP(w)]) expect({ action: payload.action, ...refusal(await review(service, r, payload)) }).toEqual({ action: payload.action, ...inTheWay(["a/b.txt"]) });
      expect(steps(service, from)).toEqual([]);
      expect(snapshot(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );
});

// Windows `icacls /deny <user>:<rights>` adds a deny entry for the current account; `/remove:d` removes it (pattern `delete.test.ts:211`).
function deny(path: string, rights: string, on: boolean): void {
  if (process.platform !== "win32") return void chmodSync(path, on ? 0o000 : 0o755);
  const args = on ? [path, "/deny", `${userInfo().username}:${rights}`] : [path, "/remove:d", userInfo().username];
  const proc = Bun.spawnSync(["icacls", ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  if (proc.exitCode !== 0) throw new Error(`icacls ${args.join(" ")} exited ${proc.exitCode}`);
}

// ---- 0.1.8 run input (T115, contract Δ3 `runWorkbench` "Run input", user decision 2026-12-11) ----

const CHANGED = { state: "failed", code: "STALE_REVIEW", result: { action: "stash-push", reason: "stash-changed" } };
// A run request whose response can be a `rejected` one with no result, so the `stash-harness.ts` result check does not apply.
const sendRun = (service: Service, r: RegistrationResult, token: string, carried: object) => service.response(service.send("runWorkbench", { workbenchToken: token, start: true, ...carried }, { repositoryId: r.repositoryId }));

describe("stash run input refusals (T115)", () => {
  // Plan.md D15 control mutations 80 to 86 each turn one row red. Control 51 (T098) turns the HEAD row red.
  caseTest("T115", "contract Δ3 Run input rule 7 and plan.md D15 controls 80 to 86: with a carried message, a trust change, a new HEAD commit, an operation marker, refs/stash.lock, an unmerged entry, a new tracked change, an ignored file in the way, and a new refs/stash value after the review keep their run refusal; no step starts and every byte stays", SHELL, () =>
    withService({ name: "t115-push-facts" }, async (service) => {
      // `prepare` runs before the registration, `change` after the review.
      const rows: [name: string, prepare: (repo: string) => void, change: (repo: string) => void, expected: (repo: string) => object][] = [
        ["trust", (repo) => git(repo, ["config", "core.hooksPath", ".githooks"]), (repo) => git(repo, ["config", "--unset", "core.hooksPath"]), () => ({ state: "failed", code: "TRUST_CHANGED", result: { trustGate: "repository" } })],
        ["HEAD", () => {}, (repo) => git(repo, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "outside"]), () => CHANGED],
        ["operation state", () => {}, mergeInProgress, () => CHANGED],
        ["refs/stash.lock", () => {}, (repo) => writeFileSync(lockPath(repo), ""), locked],
        ["unmerged entry", () => {}, unmerge, () => conflictedIndex],
        ["status digest", () => {}, (repo) => write(repo, "g.txt", "local\n"), () => CHANGED],
        // `o.log` leaves the index and the folder, so an ignored file there later is in the way, and the status digest does not show it.
        ["ignoredReplaced", (repo) => (write(repo, ".gitignore", "*.log\n"), git(repo, ["rm", "-q", "--", "o.log"])), (repo) => write(repo, "o.log", "late\n"), () => CHANGED],
        ["refs/stash value", () => {}, (repo) => git(repo, ["stash", "store", "-m", "outside", gitText(repo, ["stash", "create"]).trim()]), () => CHANGED],
      ];
      for (const [name, prepare, change, expected] of rows) {
        const repo = committed("t115-fact", { "f.txt": "base\n", "g.txt": "g\n", "o.log": "o\n" });
        write(repo, "f.txt", "local\n");
        prepare(repo);
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, PUSH());
        change(repo);
        const before = snapshot(repo);
        const from = service.runner.calls.length;
        expect({ name, ...refusal(await run(service, r, rv.workbenchToken, { message: "carried" })) } as object).toEqual({ name, ...expected(repo) });
        expect({ name, steps: steps(service, from) }).toEqual({ name, steps: [] });
        expect({ name, state: snapshot(repo) }).toEqual({ name, state: before });
      }
    }),
    TIMEOUT_MS,
  );

  // Research.md R9 and T068: a schema-valid message cannot reach the `message-size` step of the stash handler, so a handler double gives it.
  caseTest("T115", "contract Δ3 Run input rule 6: with a carried message, a message-size refusal of the run observation passes through in the review form, starts no step, and leaves the token unused; the same token then runs with another message (handler double)", SHELL, () =>
    withService({ name: "t115-message-size" }, async (service) => {
      const repo = stashed("t115-message-size", ["older"]);
      write(repo, "f.txt", "local\n");
      const r = await approved(service, repo);
      const ran: (string | null)[] = [];
      const restore = registerWorkbenchAction<"stash-push", Record<string, never>>("stash-push", {
        observe: async (_ctx, p) => (p.message === "too long" ? { refused: "WORKBENCH_UNAVAILABLE", result: { reason: "message-size" } } : { bound: {}, plan: { submodules: false, ignoredReplaced: 0 } }),
        started: () => "stash-push",
        observeBefore: false,
        async run(w, p) {
          ran.push(p.message);
          const settled = await w.reconcile([]);
          if (settled === null) throw new Error("no process-end fact");
          w.finish({ type: "intended-effects-confirmed" }, { action: "stash-push", created: null, selector: null, workingUnchanged: true, remaining: { submodules: 0 } });
        },
      });
      try {
        const rv = await reviewed(service, r, PUSH());
        const refused = await run(service, r, rv.workbenchToken, { message: "too long" });
        expect({ ...refusal(refused), ran: [...ran] }).toEqual({ ...unavailable("message-size"), ran: [] });
        const response = await run(service, r, rv.workbenchToken, { message: "fits" });
        expect({ ...outcome(response), ran, other: response.operationId !== refused.operationId }).toEqual({ state: "succeeded", code: undefined, ran: ["fits"], other: true });
      } finally {
        restore();
      }
    }),
    TIMEOUT_MS,
  );

  caseTest("T115", "contract Δ3 Run input rules 2 and 9: a message for an Apply, Drop, or Create branch token and a name for a push token give INVALID_REQUEST with no operation and no Git process; the push token then runs as reviewed", SHELL, () =>
    withService({ name: "t115-mismatch" }, async (service) => {
      const repo = stashed("t115-mismatch", ["entry"]);
      const [w] = stashOids(repo) as [string];
      const r = await approved(service, repo);
      // Create branch refuses a tracked change (FR-025), so the push change comes last.
      const tokens: [object, object][] = [
        [APPLY(w), { message: "m" }],
        [DROP(w), { message: null }],
        [BRANCH(w), { message: "m" }],
        [PUSH(), { name: "nb" }],
      ];
      let push = "";
      for (const [payload, carried] of tokens) {
        if (payload === tokens.at(-1)![0]) write(repo, "f.txt", "local\n");
        const rv = await reviewed(service, r, payload);
        push = rv.workbenchToken;
        const calls = service.runner.calls.length;
        const response = await sendRun(service, r, rv.workbenchToken, carried);
        expect({ payload, ...outcome(response), operationId: response.operationId, calls: service.runner.calls.length - calls } as object).toEqual({ payload, state: "rejected", code: "INVALID_REQUEST", operationId: undefined, calls: 0 });
      }
      expect(outcome(await run(service, r, push))).toEqual({ state: "succeeded", code: undefined });
      expect(stashOids(repo).length).toBe(2);
    }),
    TIMEOUT_MS,
  );
});
