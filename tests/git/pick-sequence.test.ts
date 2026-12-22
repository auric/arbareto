// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T035: `reviewSync` and `sync` with `skip`, `abort`, and `continue` for a stopped cherry-pick sequence (feature 017 contract Δ4, plan.md D8, research.md R7, FR-060 to FR-062, SC-006).
// The oracle is Git's own sequence command on a copy. The kind of the stop comes from the markers, never from message text.
// Control: allow Abort for a revert sequence; the revert case must fail.
// Return control: skip the ancestry check of an ended Abort; the race case must fail.
// Discard control: give no `discards`; the local work case must fail.
// Sequence control: set `sequence` from `state === "cherry-picking"` instead of the sequencer marker; the single-pick case must fail.

import { expect } from "bun:test";
import { rmSync } from "node:fs";
import { STATUS_LISTING_BYTES } from "../../src/contracts/limits";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { compare } from "./hunk-harness";
import { fc, gitOut, gitRun, importStream, markers, refMap, type GitHost } from "./remote-fixtures";
import { caseTest, type RegistrationResult, type Service } from "./service-harness";
import { hostFor, INTEGRATE_ENV, native, refreshIndex, refusalOf, register, repoShape, reviewed, reviewSync, sendSync, TIMEOUT_MS, unmergedPaths, until, withSync, type SyncResult } from "./sync-harness";

for (const module of ["sync-review", "sync-integrate", "sync-commands", "commit-actions"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T035";
const SHELL = ["shell-double"] as const;
const L = "--no-lazy-fetch";
const MAIN = "refs/heads/main";
const outcome = (r: { state: string; code?: string }) => ({ state: r.state, code: r.code });
const SUCCEEDED = { state: "succeeded", code: undefined };
const WITH_EFFECTS = { state: "failed-with-effects", code: "FAILED_WITH_EFFECTS" };
const unavailable = (reason: string) => ({ state: "failed", code: "SYNC_UNAVAILABLE", result: { reason } });
const integrateCalls = (service: Service, from = 0) => service.runner.calls.slice(from).filter((c) => c.environmentPolicy === "integrate").map((c) => [...c.arguments]);
const stateOf = (h: GitHost, repo: string) => ({ ...repoShape(h, repo), refs: refMap(h, repo), headOid: gitRun(h, repo, ["rev-parse", "--verify", "-q", "HEAD"], { allowExit: [0, 1] }).stdout.toString("utf8").trim() });

async function approved(service: Service, repo: string): Promise<RegistrationResult> {
  const r = await register(service, repo);
  const trust = await service.readTrust(r.repositoryId);
  if (trust.result!.approvalRequired.sync) expect((await service.approveTrust(r.repositoryId)).state).toBe("succeeded");
  if ((await service.readTrust(r.repositoryId)).result!.approvalRequired.workbench) expect((await service.approveTrust(r.repositoryId, "cherry-pick")).state).toBe("succeeded");
  return r;
}

interface Fixture {
  repo: string;
  old: string;
  // side commits oldest first: s1 adds h1.txt, s2 adds c.txt, changes f.txt, and stops, s3 adds h3.txt.
  side: string[];
  // main commits m1 and m2 change f.txt, and m1 adds r.txt, so a revert of m1, then m2, stops on m1.
  m: string[];
}

// main: base → m1 → m2 (f.txt each). side: s1 → s2 (f.txt) → s3. With `s3Conflicts`, s3 also changes f.txt.
function build(h: GitHost, name: string, s3Conflicts = false): Fixture {
  const repo = `${h.root}/${name}`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
  for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) gitRun(h, repo, ["config", key, value]);
  const marks = importStream(h, repo, [
    fc({ mark: 1, message: "base\n", files: { "f.txt": "base\n", "keep.txt": "keep\n", "u.txt": "u\n" } }),
    fc({ mark: 2, message: "m1\n", from: 1, files: { "f.txt": "main\n", "r.txt": "r\n" } }),
    fc({ mark: 3, message: "m2\n", from: 2, files: { "f.txt": "main2\n" } }),
    fc({ mark: 4, ref: "refs/heads/side", message: "s1\n", from: 1, files: { "h1.txt": "1\n" } }),
    fc({ mark: 5, ref: "refs/heads/side", message: "s2\n", from: 4, files: { "f.txt": "side\n", "c.txt": "c\n" } }),
    fc({ mark: 6, ref: "refs/heads/side", message: "s3\n", from: 5, files: s3Conflicts ? { "f.txt": "side3\n" } : { "h3.txt": "3\n" } }),
  ]);
  gitRun(h, repo, ["reset", "-q", "--hard", "main"]);
  return { repo, old: marks.get(3)!, side: [4, 5, 6].map((m) => marks.get(m)!), m: [2, 3].map((m) => marks.get(m)!) };
}

describeGit("cherry-pick sequence finish (T035)", () => {
  let copies = 0;
  const copyOf = (h: GitHost, repo: string) => {
    const to = `${h.root}/copy-${++copies}`;
    h.copy(repo, to);
    return refreshIndex(h, to);
  };

  // The app starts the sequence; it stops on s2 with CHERRY_PICK_HEAD and `.git/sequencer`. The copy holds Git's own stop.
  async function appStop(h: GitHost, service: Service, f: Fixture): Promise<{ r: RegistrationResult; oracle: string }> {
    const oracle = copyOf(h, f.repo);
    const r = await approved(service, f.repo);
    const rv = await service.request<{ workbenchToken: string }>("reviewWorkbench", { action: "cherry-pick", commits: f.side, mainline: null, recordOrigin: false }, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
    expect(outcome(rv)).toEqual(SUCCEEDED);
    const run = await service.response<{ operationState: string; unmerged: number }>(service.send("runWorkbench", { workbenchToken: rv.result!.workbenchToken, start: true }, { repositoryId: r.repositoryId }));
    expect({ ...outcome(run), operationState: run.result!.operationState, unmerged: run.result!.unmerged }).toEqual({ ...WITH_EFFECTS, operationState: "cherry-picking", unmerged: 1 });
    gitRun(h, oracle, ["cherry-pick", ...f.side], { allowExit: [1], env: INTEGRATE_ENV });
    expect(markers(h, f.repo)).toEqual(["CHERRY_PICK_HEAD", "sequencer"]);
    expect(stateOf(h, f.repo)).toEqual(stateOf(h, oracle));
    // Feature 017 T041: the workspace names the sequence, so the band can offer Skip before a review.
    const read = await service.readWorkspace(r.repositoryId);
    expect({ operationState: read.result!.operationState, sequence: read.result!.sequence }).toEqual({ operationState: "cherry-picking", sequence: true });
    return { r, oracle };
  }

  async function finish(service: Service, r: RegistrationResult, action: "skip" | "abort" | "continue", plan: object): Promise<void> {
    const review = await reviewed(service, r, { action });
    expect({ action, plan: review.plan as object }).toEqual({ action, plan });
    const from = service.runner.calls.length;
    const response = await service.response<SyncResult>(sendSync(service, r, review.syncReviewToken));
    expect({ action, ...outcome(response), integration: response.result!.integration }).toEqual({ action, ...SUCCEEDED, integration: { state: "done" } });
    expect({ action, calls: integrateCalls(service, from) }).toEqual({ action, calls: [[L, ...(action === "continue" ? [] : ["-c", "submodule.recurse=false"]), "cherry-pick", `--${action}`]] });
  }

  caseTest(TASK, "FR-060 and FR-061: a conflict on commit 2, then Skip, runs cherry-pick --skip and equals Git's own --skip on a copy", SHELL, async () => {
    const h = hostFor("t035-skip");
    const f = build(h, "skip");
    let oracle = "";
    await withSync("t035-skip", async (service) => {
      const stop = await appStop(h, service, f);
      oracle = stop.oracle;
      await finish(service, stop.r, "skip", { remotes: [], operationState: "cherry-picking", sequence: true, skippedCommit: { objectId: f.side[1], subject: "s2" } });
    });
    gitRun(h, oracle, ["cherry-pick", "--skip"], { env: INTEGRATE_ENV });
    expect(stateOf(h, f.repo)).toEqual(stateOf(h, oracle));
    expect(markers(h, f.repo)).toEqual([]);
  }, TIMEOUT_MS);

  caseTest(TASK, "research.md R7: a Skip that stops again on commit 3 gives failed-with-effects with a stopped cherry-pick and equals Git's own --skip on a copy", SHELL, async () => {
    const h = hostFor("t035-skip-again");
    const f = build(h, "skip-again", true);
    let oracle = "";
    await withSync("t035-skip-again", async (service) => {
      const stop = await appStop(h, service, f);
      oracle = stop.oracle;
      const review = await reviewed(service, stop.r, { action: "skip" });
      const from = service.runner.calls.length;
      const response = await service.response<SyncResult>(sendSync(service, stop.r, review.syncReviewToken));
      expect({ ...outcome(response), integration: response.result!.integration }).toEqual({ ...WITH_EFFECTS, integration: { state: "stopped", operation: "cherry-picking", unmerged: 1 } });
      expect(response.result).toMatchObject({ stopCommits: { before: f.side[1]!, after: f.side[2]! } });
      expect(integrateCalls(service, from)).toEqual([[L, "-c", "submodule.recurse=false", "cherry-pick", "--skip"]]);
    });
    gitRun(h, oracle, ["cherry-pick", "--skip"], { allowExit: [1], env: INTEGRATE_ENV });
    expect(stateOf(h, f.repo)).toEqual(stateOf(h, oracle));
    expect(markers(h, f.repo)).toEqual(["CHERRY_PICK_HEAD", "sequencer"]);
  }, TIMEOUT_MS);

  caseTest(TASK, "constitution I: a working file write after the Skip or Abort review gives STALE_REVIEW, no step starts, and the file bytes stay", SHELL, async () => {
    const h = hostFor("t035-stale");
    const f = build(h, "stale");
    await withSync("t035-stale", async (service) => {
      const { r } = await appStop(h, service, f);
      for (const action of ["skip", "abort"] as const) {
        const review = await reviewed(service, r, { action });
        const text = `partial ${action}\n`;
        h.write(`${f.repo}/f.txt`, text);
        const before = stateOf(h, f.repo);
        const from = service.runner.calls.length;
        const response = await service.response<SyncResult>(sendSync(service, r, review.syncReviewToken));
        expect({ action, ...outcome(response) }).toEqual({ action, state: "failed", code: "STALE_REVIEW" });
        expect({ action, calls: integrateCalls(service, from) }).toEqual({ action, calls: [] });
        expect({ action, text: h.read(`${f.repo}/f.txt`)?.toString() }).toEqual({ action, text });
        expect({ action, state: stateOf(h, f.repo) }).toEqual({ action, state: before });
      }
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-061: Abort of the stopped sequence runs cherry-pick --abort, returns HEAD to the old value, and equals Git's own --abort on a copy", SHELL, async () => {
    const h = hostFor("t035-abort");
    const f = build(h, "abort");
    let oracle = "";
    await withSync("t035-abort", async (service) => {
      const stop = await appStop(h, service, f);
      oracle = stop.oracle;
      await finish(service, stop.r, "abort", { remotes: [], operationState: "cherry-picking", sequence: true });
    });
    gitRun(h, oracle, ["cherry-pick", "--abort"], { env: INTEGRATE_ENV });
    expect(gitOut(h, f.repo, ["rev-parse", "HEAD"]).trim()).toBe(f.old);
    expect(stateOf(h, f.repo)).toEqual(stateOf(h, oracle));
    expect(markers(h, f.repo)).toEqual([]);
  }, TIMEOUT_MS);

  caseTest(TASK, "constitution I: Abort keeps an unstaged edit of a file outside the sequence, and Git refuses an edit of a file that the sequence changed with no effects", SHELL, async () => {
    const h = hostFor("t035-abort-edits");
    const f = build(h, "abort-edits");
    await withSync("t035-abort-edits", async (service) => {
      const { r } = await appStop(h, service, f);
      // git-reset(1) `--merge`: Git aborts when a file that differs between the two commits has unstaged changes.
      h.write(`${f.repo}/h1.txt`, "edit of h1\n");
      const before = stateOf(h, f.repo);
      const refused = await reviewed(service, r, { action: "abort" });
      const response = await service.response<SyncResult>(sendSync(service, r, refused.syncReviewToken));
      expect({ ...outcome(response), integration: response.result!.integration }).toEqual({ state: "failed", code: "GIT_FAILED", integration: { state: "stopped", operation: "cherry-picking", unmerged: 1, outputTail: expect.any(String) } });
      expect(response.result).toMatchObject({ abortEnd: "operation-left" });
      // FR-073: Git's text names the file that stops the Abort.
      expect(response.result!.integration!.outputTail).toContain("h1.txt");
      expect(stateOf(h, f.repo)).toEqual(before);
      h.write(`${f.repo}/h1.txt`, "1\n");
      // Git compares the stat data, not the bytes. The unmerged f.txt gives exit 1.
      gitRun(h, f.repo, ["update-index", "-q", "--refresh"], { allowExit: [0, 1] });
      h.write(`${f.repo}/keep.txt`, "edit of keep\n");
      await finish(service, r, "abort", { remotes: [], operationState: "cherry-picking", sequence: true });
    });
    expect(gitOut(h, f.repo, ["rev-parse", "HEAD"]).trim()).toBe(f.old);
    expect(gitOut(h, f.repo, ["status", "--porcelain"])).toBe(" M keep.txt\n");
    expect(h.read(`${f.repo}/keep.txt`)?.toString()).toBe("edit of keep\n");
  }, TIMEOUT_MS);

  caseTest(TASK, "contract Δ4: Skip and Continue give the stopped commit before and after the step, also when Git stays at the same commit; an Abort that finds no operation says so", SHELL, async () => {
    const h = hostFor("t035-stop-commits");
    const hold = async (service: Service, r: RegistrationResult, action: "skip" | "continue" | "abort", during: () => void) => {
      const review = await reviewed(service, r, { action });
      const isStep = (call: { arguments: readonly string[] }) => call.arguments.includes(`--${action}`);
      const from = service.runner.calls.length;
      const release = service.runner.holdStart(isStep);
      const requestId = sendSync(service, r, review.syncReviewToken);
      await until(() => service.runner.calls.slice(from).some(isStep), "held step");
      during();
      release();
      return service.response<SyncResult>(requestId);
    };
    for (const [kind, stop] of [["cherry-pick", (f) => ["cherry-pick", ...f.side]], ["rebase", () => ["rebase", "main", "side"]]] as [string, (f: Fixture) => string[]][]) {
      const f = build(h, kind, true);
      gitRun(h, f.repo, stop(f), { allowExit: [1], env: INTEGRATE_ENV });
      await withSync(`t035-stop-commits-${kind}`, async (service) => {
        const r = await approved(service, f.repo);
        const [s2, s3] = [f.side[1]!, f.side[2]!];
        const lock = `${f.repo}/.git/index.lock`;
        // Git cannot take the index lock, so the step fails at the same commit.
        const same = await hold(service, r, "skip", () => h.write(lock, ""));
        rmSync(native(lock));
        expect({ kind, state: same.state, result: same.result as unknown }).toMatchObject({ kind, state: "failed", result: { integration: { state: "stopped" }, stopCommits: { before: s2, after: s2 } } });
        expect((same.result as { stopCommits?: object }).stopCommits).toEqual({ before: s2, after: s2 });
        h.write(`${f.repo}/f.txt`, "resolved\n");
        gitRun(h, f.repo, ["add", "--", "f.txt"]);
        const next = await hold(service, r, "continue", () => {});
        expect({ kind, ...outcome(next), result: next.result as unknown }).toMatchObject({ kind, ...WITH_EFFECTS, result: { stopCommits: { before: s2, after: s3, advanced: true } } });
        const gone = await hold(service, r, "abort", () => gitRun(h, f.repo, [kind, "--quit"]));
        expect({ kind, ...outcome(gone), result: gone.result as unknown }).toMatchObject({ kind, ...WITH_EFFECTS, result: { integration: { state: "refused" }, abortEnd: "no-operation-left" } });
      });
    }
    const f = build(h, "revert", true);
    gitRun(h, f.repo, ["revert", "--no-edit", f.side[1]!], { allowExit: [1], env: INTEGRATE_ENV });
    expect(markers(h, f.repo)).toEqual(["REVERT_HEAD"]);
    h.write(`${f.repo}/f.txt`, "resolved\n");
    gitRun(h, f.repo, ["add", "--", "f.txt"]);
    await withSync("t035-stop-commits-revert", async (service) => {
      const r = await approved(service, f.repo);
      const same = await hold(service, r, "continue", () => h.write(`${f.repo}/.git/index.lock`, ""));
      rmSync(native(`${f.repo}/.git/index.lock`));
      expect({ state: same.state, result: same.result as unknown }).toMatchObject({ state: "failed", result: { integration: { state: "stopped", operation: "reverting" }, stopCommits: { before: f.side[1]!, after: f.side[1]! } } });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-061: an outside move of HEAD, or an outside Skip, after the review gives STALE_REVIEW; an Abort after the move never reports success", SHELL, async () => {
    const h = hostFor("t035-moved");
    const skipped = build(h, "outside-skip", true);
    await withSync("t035-outside-skip", async (service) => {
      const { r } = await appStop(h, service, skipped);
      const review = await reviewed(service, r, { action: "skip" });
      // The stop moves from s2 to s3. The review named s2.
      gitRun(h, skipped.repo, ["cherry-pick", "--skip"], { allowExit: [1], env: INTEGRATE_ENV });
      expect(markers(h, skipped.repo)).toEqual(["CHERRY_PICK_HEAD", "sequencer"]);
      const before = stateOf(h, skipped.repo);
      const from = service.runner.calls.length;
      expect(outcome(await service.response(sendSync(service, r, review.syncReviewToken)))).toEqual({ state: "failed", code: "STALE_REVIEW" });
      expect(integrateCalls(service, from)).toEqual([]);
      expect(stateOf(h, skipped.repo)).toEqual(before);
    });
    const f = build(h, "moved");
    await withSync("t035-moved", async (service) => {
      const { r } = await appStop(h, service, f);
      const stale = await reviewed(service, r, { action: "abort" });
      const oid = gitOut(h, f.repo, ["commit-tree", "-p", "HEAD", "-m", "outside", "HEAD^{tree}"], { env: INTEGRATE_ENV }).trim();
      gitRun(h, f.repo, ["update-ref", MAIN, oid]);
      const from = service.runner.calls.length;
      expect(outcome(await service.response(sendSync(service, r, stale.syncReviewToken)))).toEqual({ state: "failed", code: "STALE_REVIEW" });
      expect(integrateCalls(service, from)).toEqual([]);
      // Git exits 0 and does not rewind a moved HEAD. The markers show that the cherry-pick did not end.
      const again = await reviewed(service, r, { action: "abort" });
      const response = await service.response<SyncResult>(sendSync(service, r, again.syncReviewToken));
      expect({ ...outcome(response), integration: response.result!.integration }).toEqual({ ...WITH_EFFECTS, integration: { state: "stopped", operation: "cherry-picking", unmerged: 1, outputTail: expect.any(String) } });
      expect(response.result).toMatchObject({ abortEnd: "head-moved" });
      expect(gitOut(h, f.repo, ["rev-parse", "HEAD"]).trim()).toBe(oid);
      expect(h.read(`${f.repo}/h1.txt`)?.toString()).toBe("1\n");
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-061: a commit by hand between the stale check and the Abort step gives failed-with-effects with Git's text, and the commit stays", SHELL, async () => {
    const h = hostFor("t035-race");
    const f = build(h, "race");
    await withSync("t035-race", async (service) => {
      const { r } = await appStop(h, service, f);
      const review = await reviewed(service, r, { action: "abort" });
      const isAbort = (call: { arguments: readonly string[] }) => call.arguments.includes("--abort");
      const release = service.runner.holdStart(isAbort);
      const requestId = sendSync(service, r, review.syncReviewToken);
      await until(() => service.runner.calls.some(isAbort), "held abort");
      h.write(`${f.repo}/f.txt`, "by hand\n");
      gitRun(h, f.repo, ["add", "--", "f.txt"]);
      gitRun(h, f.repo, ["commit", "-q", "--no-edit"], { env: INTEGRATE_ENV });
      const oid = gitOut(h, f.repo, ["rev-parse", "HEAD"]).trim();
      release();
      const response = await service.response<SyncResult>(requestId);
      expect({ ...outcome(response), integration: response.result!.integration }).toEqual({ ...WITH_EFFECTS, integration: { state: "refused", outputTail: expect.any(String) } });
      expect(response.result).toMatchObject({ abortEnd: "head-moved" });
      expect(response.result!.integration!.outputTail).not.toBe("");
      expect(gitOut(h, f.repo, ["rev-parse", "HEAD"]).trim()).toBe(oid);
      expect(h.read(`${f.repo}/f.txt`)?.toString()).toBe("by hand\n");
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "constitution I: Skip and Abort of a sequence, a single pick, a revert, a merge, and a rebase name each local change that Git discards and no work of Git; a change after the review gives STALE_REVIEW", SHELL, async () => {
    const h = hostFor("t035-discards");
    const pick = (...commits: string[]) => ["cherry-pick", ...commits];
    const stops: [string, (f: Fixture) => string[], ("skip" | "abort")[], string[]][] = [
      ["sequence", (f) => pick(...f.side), ["skip", "abort"], []],
      ["single pick", (f) => pick(f.side[1]!), ["abort"], []],
      ["revert", (f) => ["revert", "--no-edit", f.m[0]!], ["abort"], []],
      ["merge", (f) => ["merge", "--no-edit", f.side[1]!], ["abort"], []],
      // A rebase resets hard, so it also discards the unstaged u.txt.
      ["rebase", () => ["rebase", "main", "side"], ["skip", "abort"], ["u.txt"]],
    ];
    for (const [name, stop, actions, unstaged] of stops) {
      for (const action of actions) {
        const at = `${name}-${action}`.replaceAll(" ", "-");
        const f = build(h, at);
        gitRun(h, f.repo, stop(f), { allowExit: [1], env: INTEGRATE_ENV });
        expect({ at, unmerged: unmergedPaths(h, f.repo) }).toEqual({ at, unmerged: ["f.txt"] });
        // Git staged a change of its own next to the conflict.
        const own = name === "revert" ? "r.txt" : "c.txt";
        expect(gitOut(h, f.repo, ["diff", "--cached", "--name-only", "--diff-filter=AD"]).trim().split("\n")).toEqual(name === "merge" ? [own, "h1.txt"] : [own]);
        await withSync(`t035-${at}`, async (service) => {
          const r = await approved(service, f.repo);
          const listed = async () => ((await reviewed(service, r, { action })).plan as { discards?: unknown }).discards;
          expect({ at, discards: await listed() }).toEqual({ at, discards: undefined });
          // A later edit of a file that the stopped commit changed cleanly is the user's work.
          h.write(`${f.repo}/${own}`, "mine\n");
          if (name === "rebase") expect({ at, discards: await listed() }).toEqual({ at, discards: { count: 1, paths: [own] } });
          h.write(`${f.repo}/keep.txt`, "staged\n");
          h.write(`${f.repo}/new.txt`, "new\n");
          h.write(`${f.repo}/u.txt`, "unstaged\n");
          gitRun(h, f.repo, ["add", "--", "keep.txt", "new.txt", own]);
          const paths = ["keep.txt", "new.txt", own, ...unstaged].sort();
          expect({ at, discards: await listed() }).toEqual({ at, discards: { count: paths.length, paths } });
          // A change of a listed file or a new local change after the review starts no step.
          for (const file of ["keep.txt", "u.txt"]) {
            const review = await reviewed(service, r, { action });
            h.write(`${f.repo}/${file}`, "later\n");
            const before = stateOf(h, f.repo);
            const from = service.runner.calls.length;
            expect({ at, file, ...outcome(await service.response(sendSync(service, r, review.syncReviewToken))) }).toEqual({ at, file, state: "failed", code: "STALE_REVIEW" });
            expect({ at, file, calls: integrateCalls(service, from) }).toEqual({ at, file, calls: [] });
            expect({ at, file, state: stateOf(h, f.repo) }).toEqual({ at, file, state: before });
          }
          // Git refuses a pick reset while keep.txt differs from the index.
          gitRun(h, f.repo, ["add", "--", "keep.txt"]);
          // A hand edit in the unmerged file, its resolution, and a later edit are the user's work.
          const all = [...paths, "f.txt"].sort();
          for (const [text, staged] of [["by hand\n", false], ["resolved\n", true], ["edited again\n", false]] as const) {
            h.write(`${f.repo}/f.txt`, text);
            if (staged) gitRun(h, f.repo, ["add", "--", "f.txt"]);
            expect({ at, text, discards: await listed() }).toEqual({ at, text, discards: { count: all.length, paths: all } });
          }
          const again = await reviewed(service, r, { action });
          // Git refuses each Abort but the rebase one while the resolved file has an unstaged edit.
          if (name !== "rebase") {
            const before = stateOf(h, f.repo);
            expect({ at, ...outcome(await service.response(sendSync(service, r, again.syncReviewToken))) }).toEqual({ at, state: "failed", code: "GIT_FAILED" });
            expect({ at, state: stateOf(h, f.repo) }).toEqual({ at, state: before });
            h.write(`${f.repo}/f.txt`, "resolved\n");
            // The rewritten file has new times, so the index entry needs a refresh.
            gitRun(h, f.repo, ["add", "--", "f.txt"]);
          }
          const review = await reviewed(service, r, { action });
          expect({ at, ...outcome(await service.response(sendSync(service, r, review.syncReviewToken))) }).toEqual({ at, ...SUCCEEDED });
        });
        // The list is exact: Git discarded each named file and kept the other change.
        expect({ at, keep: h.read(`${f.repo}/keep.txt`)?.toString(), fresh: h.read(`${f.repo}/new.txt`), u: h.read(`${f.repo}/u.txt`)?.toString() }).toEqual({ at, keep: "keep\n", fresh: null, u: unstaged.length > 0 ? "u\n" : "later\n" });
      }
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "constitution I: the Abort of a picked merge commit names no work of Git, and at an edit stop of a rebase it names a change of a file that the stopped commit adds", SHELL, async () => {
    const h = hostFor("t035-discards-git");
    const picked = build(h, "merge-pick");
    // The merge brings the side commits to a branch from s1's parent, so -m 1 stages h1.txt, h3.txt, and c.txt.
    gitRun(h, picked.repo, ["checkout", "-q", "--detach", `${picked.side[0]!}^`]);
    gitRun(h, picked.repo, ["merge", "-q", "--no-ff", "-m", "M", picked.side[2]!], { env: INTEGRATE_ENV });
    const merge = gitOut(h, picked.repo, ["rev-parse", "HEAD"]).trim();
    gitRun(h, picked.repo, ["checkout", "-q", "main"]);
    gitRun(h, picked.repo, ["cherry-pick", "-m", "1", merge], { allowExit: [1], env: INTEGRATE_ENV });
    expect(gitOut(h, picked.repo, ["diff", "--cached", "--name-only", "--diff-filter=A"]).trim().split("\n")).toEqual(["c.txt", "h1.txt", "h3.txt"]);
    const edited = build(h, "edit-stop");
    gitRun(h, edited.repo, ["rebase", "-i", "main", "side"], { env: { ...INTEGRATE_ENV, GIT_SEQUENCE_EDITOR: "sed -i 's/^pick/edit/'" } });
    expect({ markers: markers(h, edited.repo), subject: gitOut(h, edited.repo, ["log", "-1", "--format=%s"]).trim() }).toEqual({ markers: ["rebase-merge"], subject: "s1" });
    for (const [f, name, change] of [[picked, "merge-pick", null], [edited, "edit-stop", "h1.txt"]] as const) {
      await withSync(`t035-${name}`, async (service) => {
        const r = await approved(service, f.repo);
        const listed = async () => ((await reviewed(service, r, { action: "abort" })).plan as { discards?: unknown }).discards;
        expect({ name, discards: await listed() }).toEqual({ name, discards: undefined });
        if (change === null) return;
        h.write(`${f.repo}/${change}`, "amended\n");
        expect({ name, discards: await listed() }).toEqual({ name, discards: { count: 1, paths: [change] } });
        gitRun(h, f.repo, ["add", "--", change]);
        expect({ name, discards: await listed() }).toEqual({ name, discards: { count: 1, paths: [change] } });
      });
    }
  }, TIMEOUT_MS);

  const reviewPlan = async (service: Service, r: RegistrationResult, action: "skip" | "abort" | "continue") => (await reviewed(service, r, { action })).plan as { discards?: { count: number; paths: string[] }; ignoredReplaced?: number; laterUnchecked?: true };

  caseTest(TASK, "constitution I: AUTO_MERGE and a resolve-undo record of an earlier step hide no local work", SHELL, async () => {
    const h = hostFor("t035-stale-facts");
    const edit = (repo: string, file: string, text: string) => {
      h.write(`${repo}/${file}`, text);
      gitRun(h, repo, ["add", "--", file]);
    };
    const stash = (repo: string) => {
      h.write(`${repo}/keep.txt`, "stashed\n");
      edit(repo, "new.txt", "new\n");
      gitRun(h, repo, ["stash", "-q"], { env: INTEGRATE_ENV });
    };
    const pick = (f: Fixture) => {
      gitRun(h, f.repo, ["cherry-pick", f.side[1]!], { allowExit: [1], env: INTEGRATE_ENV });
      edit(f.repo, "f.txt", "resolved\n");
    };
    const cases: [string, ("skip" | "abort")[], (f: Fixture) => void, string[]][] = [
      // The commit by hand removes AUTO_MERGE and keeps the resolve-undo record of f.txt.
      ["commit", ["skip", "abort"], (f) => {
        gitRun(h, f.repo, ["rebase", "main", "side"], { allowExit: [1], env: INTEGRATE_ENV });
        edit(f.repo, "f.txt", "resolved\n");
        gitRun(h, f.repo, ["commit", "-q", "-m", "by hand"], { env: INTEGRATE_ENV });
        edit(f.repo, "f.txt", "later\n");
      }, ["f.txt"]],
      // A stash apply replaces AUTO_MERGE and removes the resolve-undo records. Git's own c.txt still equals the computed step.
      ["stash", ["abort"], (f) => {
        stash(f.repo);
        pick(f);
        gitRun(h, f.repo, ["stash", "pop", "-q"], { env: INTEGRATE_ENV });
      }, ["f.txt", "new.txt"]],
      ["stash-conflict", ["abort"], (f) => {
        stash(f.repo);
        edit(f.repo, "keep.txt", "other\n");
        gitRun(h, f.repo, ["commit", "-q", "-m", "keep"], { env: INTEGRATE_ENV });
        pick(f);
        gitRun(h, f.repo, ["stash", "pop", "-q"], { allowExit: [1], env: INTEGRATE_ENV });
        expect(unmergedPaths(h, f.repo)).toEqual(["keep.txt"]);
      }, ["f.txt", "keep.txt", "new.txt"]],
      // The user resolves the stash conflict too, so its resolve-undo record names no conflict of the stopped step.
      ...([["pick", ["skip", "abort"], (f) => ["cherry-pick", ...f.side.slice(1)]], ["merge", ["abort"], (f) => ["merge", "--no-edit", f.side[1]!]], ["rebase", ["skip", "abort"], () => ["rebase", "main", "side"]]] as [string, ("skip" | "abort")[], (f: Fixture) => string[]][]).map(([kind, actions, stop]): [string, ("skip" | "abort")[], (f: Fixture) => void, string[]] => [`stash-resolved-${kind}`, actions, (f) => {
        h.write(`${f.repo}/keep.txt`, "stashed\n");
        gitRun(h, f.repo, ["stash", "-q"], { env: INTEGRATE_ENV });
        edit(f.repo, "keep.txt", "other\n");
        gitRun(h, f.repo, ["commit", "-q", "-m", "keep"], { env: INTEGRATE_ENV });
        gitRun(h, f.repo, stop(f), { allowExit: [1], env: INTEGRATE_ENV });
        edit(f.repo, "f.txt", "resolved\n");
        gitRun(h, f.repo, ["stash", "pop", "-q"], { allowExit: [1], env: INTEGRATE_ENV });
        edit(f.repo, "keep.txt", "both\n");
        gitRun(h, f.repo, ["stash", "drop", "-q"]);
      }, ["f.txt", "keep.txt"]]),
      // The stash conflicts in the file that the user resolved, so the new conflict holds the resolution.
      ["stash-same-file", ["abort"], (f) => {
        h.write(`${f.repo}/f.txt`, "stashed\n");
        gitRun(h, f.repo, ["stash", "-q"], { env: INTEGRATE_ENV });
        pick(f);
        gitRun(h, f.repo, ["stash", "pop", "-q"], { allowExit: [1], env: INTEGRATE_ENV });
        expect(unmergedPaths(h, f.repo)).toEqual(["f.txt"]);
      }, ["f.txt"]],
      // Git's tree already holds the kept side, so only the conflict of the computed step shows the resolution.
      ["kept-side", ["abort"], (f) => {
        gitRun(h, f.repo, ["rm", "-q", "f.txt"]);
        gitRun(h, f.repo, ["commit", "-q", "-m", "delete"], { env: INTEGRATE_ENV });
        gitRun(h, f.repo, ["cherry-pick", f.side[1]!], { allowExit: [1], env: INTEGRATE_ENV });
        expect(unmergedPaths(h, f.repo)).toEqual(["f.txt"]);
        gitRun(h, f.repo, ["add", "--", "f.txt"]);
      }, ["f.txt"]],
      // `merge.renames=false` gives the computed step another result than the real one. The list then names Git's own moved.txt too.
      ["other-options", ["abort"], (f) => {
        gitRun(h, f.repo, ["checkout", "-q", "-B", "longer", f.side[1]!]);
        edit(f.repo, "keep.txt", "keep\nmore\n");
        gitRun(h, f.repo, ["commit", "-q", "-m", "longer"], { env: INTEGRATE_ENV });
        gitRun(h, f.repo, ["checkout", "-q", "main"]);
        gitRun(h, f.repo, ["mv", "keep.txt", "moved.txt"]);
        gitRun(h, f.repo, ["commit", "-q", "-m", "move"], { env: INTEGRATE_ENV });
        gitRun(h, f.repo, ["merge", "--no-edit", "longer"], { allowExit: [1], env: INTEGRATE_ENV });
        gitRun(h, f.repo, ["config", "merge.renames", "false"]);
      }, ["moved.txt"]],
    ];
    for (const [name, actions, prepare, paths] of cases) {
      const f = build(h, name);
      prepare(f);
      await withSync(`t035-${name}`, async (service) => {
        const r = await approved(service, f.repo);
        for (const action of actions) expect({ name, action, discards: (await reviewPlan(service, r, action)).discards }).toEqual({ name, action, discards: { count: paths.length, paths } });
      });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "constitution I: the Abort of a merge without a conflict names only the user's staged file; a root commit gives no step to compare, so it names each staged file", SHELL, async () => {
    const h = hostFor("t035-clean-merge");
    const f = build(h, "clean-merge");
    gitRun(h, f.repo, ["merge", "--no-commit", "--no-ff", f.side[0]!], { env: INTEGRATE_ENV });
    const rooted = build(h, "root-pick");
    const marks = importStream(h, rooted.repo, [fc({ mark: 1, ref: "refs/heads/root", message: "root\n", files: { "f.txt": "root\n", "z.txt": "z\n" } })]);
    gitRun(h, rooted.repo, ["cherry-pick", marks.get(1)!], { allowExit: [1], env: INTEGRATE_ENV });
    expect({ clean: markers(h, f.repo), root: unmergedPaths(h, rooted.repo) }).toEqual({ clean: ["MERGE_HEAD"], root: ["f.txt"] });
    for (const [repo, git] of [[f.repo, []], [rooted.repo, ["f.txt", "z.txt"]]] as [string, string[]][]) {
      await withSync("t035-clean-merge", async (service) => {
        const r = await approved(service, repo);
        const before = (await reviewPlan(service, r, "abort")).discards;
        expect(before).toEqual(git.length === 0 ? undefined : { count: git.length, paths: git });
        h.write(`${repo}/keep.txt`, "staged\n");
        gitRun(h, repo, ["add", "--", "keep.txt"]);
        const paths = [...git, "keep.txt"].sort();
        expect((await reviewPlan(service, r, "abort")).discards).toEqual({ count: paths.length, paths });
      });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "010 FR-044: Skip counts the ignored files that a later commit replaces, and Git stops at an untracked one", SHELL, async () => {
    const h = hostFor("t035-later");
    for (const [name, stop] of [["pick", (f) => ["cherry-pick", ...f.side]], ["rebase", () => ["rebase", "main", "side"]]] as [string, (f: Fixture) => string[]][]) {
      // s3 changes f.txt too in the second fixture, so the unmerged f.txt is a path of a later commit.
      for (const again of [false, true]) {
        const f = build(h, `${name}-${again}`, again);
        gitRun(h, f.repo, stop(f), { allowExit: [1], env: INTEGRATE_ENV });
        await withSync(`t035-later-${name}-${again}`, async (service) => {
          const r = await approved(service, f.repo);
          expect({ name, again, ignored: (await reviewPlan(service, r, "skip")).ignoredReplaced }).toEqual({ name, again, ignored: undefined });
          if (again) return;
          h.write(`${f.repo}/h3.txt`, "mine\n");
          const copy = copyOf(h, f.repo);
          await withSync(`t035-later-stop-${name}`, async (other) => {
            const q = await approved(other, copy);
            const review = await reviewed(other, q, { action: "skip" });
            expect({ name, ...planFacts(review.plan as object) }).toEqual({ name, ...NONE });
            expect({ name, state: (await other.response(sendSync(other, q, review.syncReviewToken))).state, h3: h.read(`${copy}/h3.txt`)?.toString() }).toEqual({ name, state: "failed-with-effects", h3: "mine\n" });
          });
          h.write(`${f.repo}/.git/info/exclude`, "h3.txt\n");
          // Abort applies no later commit. The branch that a rebase Abort restores holds h3.txt.
          expect({ name, abort: (await reviewPlan(service, r, "abort")).ignoredReplaced }).toEqual({ name, abort: name === "rebase" ? 1 : undefined });
          const review = await reviewed(service, r, { action: "skip" });
          expect({ name, ignored: (review.plan as { ignoredReplaced?: number }).ignoredReplaced }).toEqual({ name, ignored: 1 });
          expect({ name, ...outcome(await service.response(sendSync(service, r, review.syncReviewToken))) }).toEqual({ name, ...SUCCEEDED });
          expect({ name, h3: h.read(`${f.repo}/h3.txt`)?.toString() }).toEqual({ name, h3: "3\n" });
        });
      }
    }
  }, TIMEOUT_MS);

  // main: base, then a change of f.txt and old.txt renamed to new.txt. Each branch: a change of f.txt that conflicts, the change that the branch names, then z.txt.
  // `stop-*`: the conflicting commit makes the change itself.
  const WAYS = ["case", "folder", "renamed"] as const;
  function wayTemplate(h: GitHost): string {
    const repo = `${h.root}/ways`;
    const git = (...args: string[]) => gitRun(h, repo, args, { env: INTEGRATE_ENV });
    gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) git("config", key, value);
    const lines = "1\n2\n3\n4\n5\n6\n";
    for (const [path, text] of [["f.txt", "base\n"], ["keep.txt", "keep\n"], ["d/a.txt", "a\n"], ["file", "file\n"], ["old.txt", lines]] as const) h.write(`${repo}/${path}`, text);
    git("add", ".");
    git("commit", "-q", "-m", "base");
    const change: Record<string, () => void> = {
      case: () => git("mv", "keep.txt", "KEEP.txt"),
      folder: () => (git("rm", "-r", "-q", "d"), h.write(`${repo}/d`, "now a file\n")),
      renamed: () => h.write(`${repo}/old.txt`, `${lines}7\n`),
      "stop-case": () => git("mv", "keep.txt", "KEEP.txt"),
      "stop-folder": () => (git("rm", "-q", "file"), h.write(`${repo}/file/x.txt`, "x\n")),
    };
    for (const [name, make] of Object.entries(change)) {
      git("checkout", "-q", "-b", name, "main");
      h.write(`${repo}/f.txt`, "side\n");
      if (!name.startsWith("stop-")) git("commit", "-q", "-a", "-m", "conflict");
      make();
      git("add", ".");
      git("commit", "-q", "-m", name);
      h.write(`${repo}/z.txt`, "z\n");
      git("add", ".");
      git("commit", "-q", "-m", "z");
    }
    git("checkout", "-q", "main");
    h.write(`${repo}/f.txt`, "main\n");
    git("mv", "old.txt", "new.txt");
    git("commit", "-q", "-a", "-m", "main");
    return repo;
  }
  const planFacts = (plan: { ignoredReplaced?: number; laterUnchecked?: true }) => ({ ignored: plan.ignoredReplaced, unchecked: plan.laterUnchecked });
  const NONE = { ignored: undefined, unchecked: undefined };

  caseTest(TASK, "010 FR-043: Skip and Continue never refuse for an untracked file of a later commit, and a case change, a folder that becomes a file, and a renamed file give no false count", SHELL, async () => {
    const h = hostFor("t035-later-ways");
    const template = wayTemplate(h);
    for (const kind of ["pick", "rebase"]) {
      for (const name of WAYS) {
        for (const action of ["skip", "continue"] as const) {
          const at = { kind, name, action };
          const repo = copyOf(h, template);
          gitRun(h, repo, kind === "pick" ? ["cherry-pick", `main..${name}`] : ["rebase", "main", name], { allowExit: [1], env: INTEGRATE_ENV });
          expect({ ...at, unmerged: unmergedPaths(h, repo) }).toEqual({ ...at, unmerged: ["f.txt"] });
          if (name === "renamed") h.write(`${repo}/old.txt`, "mine\n");
          if (action === "continue") {
            h.write(`${repo}/f.txt`, "resolved\n");
            gitRun(h, repo, ["add", "--", "f.txt"]);
          }
          await withSync(`t035-later-ways-${kind}-${name}-${action}`, async (service) => {
            const r = await approved(service, repo);
            h.write(`${repo}/.git/info/exclude`, "keep.txt\nKEEP.txt\nd\nold.txt\n");
            // Git writes old.txt only after a conflict with the rename, and no read of the commit alone shows this.
            expect({ ...at, ...planFacts(await reviewPlan(service, r, action)) }).toEqual({ ...at, ...NONE, ...(name === "renamed" ? { unchecked: true } : {}) } as object as never);
            h.write(`${repo}/.git/info/exclude`, "");
            const review = await reviewed(service, r, { action });
            expect({ ...at, ...planFacts(review.plan as object) }).toEqual({ ...at, ...NONE });
            expect({ ...at, ...outcome(await service.response(sendSync(service, r, review.syncReviewToken))) }).toEqual({ ...at, ...SUCCEEDED });
          });
          if (name === "renamed") expect({ ...at, old: h.read(`${repo}/old.txt`)?.toString(), new: h.read(`${repo}/new.txt`)?.toString().endsWith("7\n") }).toEqual({ ...at, old: "mine\n", new: true });
        }
      }
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "010 FR-043: the reset of Skip and Abort refuses no tracked file whose stopped commit changed the case or the kind", SHELL, async () => {
    const h = hostFor("t035-stop-ways");
    const template = wayTemplate(h);
    for (const kind of ["pick", "rebase"]) {
      for (const name of ["stop-case", "stop-folder"]) {
        for (const action of ["skip", "abort"] as const) {
          const at = { kind, name, action };
          const repo = copyOf(h, template);
          gitRun(h, repo, kind === "pick" ? ["cherry-pick", `main..${name}`] : ["rebase", "main", name], { allowExit: [1], env: INTEGRATE_ENV });
          await withSync(`t035-stop-ways-${kind}-${name}-${action}`, async (service) => {
            const r = await approved(service, repo);
            const review = await reviewed(service, r, { action });
            expect({ ...at, ...planFacts(review.plan as object) }).toEqual({ ...at, ...NONE });
            expect({ ...at, ...outcome(await service.response(sendSync(service, r, review.syncReviewToken))) }).toEqual({ ...at, ...SUCCEEDED });
          });
        }
      }
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "010 FR-043: the review of one pick, and of the first and the last of several, refuses only an untracked file that Git refuses", SHELL, async () => {
    const h = hostFor("t035-pick-ways");
    const template = wayTemplate(h);
    for (const name of WAYS) {
      const [change, z] = [`${name}~1`, name].map((rev) => gitOut(h, template, ["rev-parse", rev]).trim()) as [string, string];
      const first = gitOut(h, template, ["rev-parse", "case"]).trim();
      const other = name === "case" ? gitOut(h, template, ["rev-parse", "folder"]).trim() : first;
      for (const [place, commits] of [["one", [change]], ["first", [change, z]], ["last", [other, change]]] as const) {
        const at = { name, place };
        const repo = copyOf(h, template);
        if (name === "renamed") h.write(`${repo}/old.txt`, "mine\n");
        await withSync(`t035-pick-ways-${name}-${place}`, async (service) => {
          const r = await approved(service, repo);
          const reviewPick = () => service.request<{ workbenchToken: string; plan: { ignoredReplaced?: number } }>("reviewWorkbench", { action: "cherry-pick", commits, mainline: null, recordOrigin: false }, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
          h.write(`${repo}/.git/info/exclude`, "keep.txt\nKEEP.txt\nd\nold.txt\n");
          const hidden = await reviewPick();
          // The plan of several commits has no field for a path that Git may not write, so it counts old.txt of a later commit.
          expect({ ...at, ...outcome(hidden), ignored: hidden.result!.plan?.ignoredReplaced }).toEqual({ ...at, ...SUCCEEDED, ignored: name === "renamed" && place === "last" ? 1 : undefined });
          h.write(`${repo}/.git/info/exclude`, "");
          const shown = await reviewPick();
          expect({ ...at, ...outcome(shown), result: shown.state === "succeeded" ? null : shown.result }).toEqual({ ...at, ...SUCCEEDED, result: null });
          expect({ ...at, ...outcome(await service.response(service.send("runWorkbench", { workbenchToken: shown.result!.workbenchToken, start: true }, { repositoryId: r.repositoryId }))) }).toEqual({ ...at, ...SUCCEEDED });
        });
        if (name === "renamed") expect({ ...at, old: h.read(`${repo}/old.txt`)?.toString() }).toEqual({ ...at, old: "mine\n" });
      }
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "010 FR-044: Skip and Continue count the ignored files of later steps, or say that the steps are not checked", SHELL, async () => {
    const h = hostFor("t035-unchecked");
    const UNCHECKED = { ignored: undefined, unchecked: true };
    const stops: [string, (f: Fixture, merge: string) => string[], object][] = [
      // The sequencer records the mainline, so the merge gives its exact files.
      ["mainline", (f, merge) => ["cherry-pick", "-m", "1", f.side[1]!, merge], { ignored: 1, unchecked: undefined }],
      // Without a mainline, Git stops at the merge and writes no file.
      ["no-mainline", (f, merge) => ["cherry-pick", f.side[1]!, merge], NONE],
      ["pick-option", (f, merge) => ["cherry-pick", "-m", "1", "-X", "patience", f.side[1]!, merge], { ignored: 1, unchecked: true }],
      ["rebase-merges", () => ["rebase", "--rebase-merges", "main", "side"], { ignored: 1, unchecked: true }],
      ["rebase-option", () => ["rebase", "-X", "patience", "main", "side~1"], UNCHECKED],
      ["apply", (_, merge) => ["rebase", "--apply", "main", `${merge}^2`], UNCHECKED],
      // No patch is left.
      ["apply-last", (f) => ["rebase", "--apply", "main", f.side[1]!], NONE],
    ];
    for (const [name, stop, facts] of stops) {
      const f = build(h, name);
      gitRun(h, f.repo, ["checkout", "-q", "-B", "topic", f.side[1]!]);
      h.write(`${f.repo}/topic.txt`, "topic\n");
      gitRun(h, f.repo, ["add", "--", "topic.txt"]);
      gitRun(h, f.repo, ["commit", "-q", "-m", "topic"], { env: INTEGRATE_ENV });
      gitRun(h, f.repo, ["checkout", "-q", "side"]);
      gitRun(h, f.repo, ["merge", "-q", "--no-ff", "--no-edit", "topic"], { env: INTEGRATE_ENV });
      const merge = gitOut(h, f.repo, ["rev-parse", "HEAD"]).trim();
      gitRun(h, f.repo, ["checkout", "-q", "main"]);
      gitRun(h, f.repo, stop(f, merge), { allowExit: [1], env: INTEGRATE_ENV });
      expect({ name, unmerged: unmergedPaths(h, f.repo) }).toEqual({ name, unmerged: ["f.txt"] });
      h.write(`${f.repo}/.git/info/exclude`, "topic.txt\n");
      h.write(`${f.repo}/topic.txt`, "mine\n");
      await withSync(`t035-unchecked-${name}`, async (service) => {
        const r = await approved(service, f.repo);
        const factsOf = async (action: "skip" | "continue") => {
          const plan = await reviewPlan(service, r, action);
          return { name, action, ignored: plan.ignoredReplaced, unchecked: plan.laterUnchecked };
        };
        expect((await factsOf("skip")) as object).toEqual({ name, action: "skip", ...facts } as object);
        h.write(`${f.repo}/f.txt`, "resolved\n");
        gitRun(h, f.repo, ["add", "--", "f.txt"]);
        expect((await factsOf("continue")) as object).toEqual({ name, action: "continue", ...facts } as object);
        if (name !== "mainline") return;
        h.write(`${f.repo}/.git/info/exclude`, "");
        expect(planFacts(await reviewPlan(service, r, "continue"))).toEqual(NONE);
      });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "contract Δ4: a Skip that stops at a second todo line of the same commit succeeds in part and says that Git advanced", SHELL, async () => {
    const h = hostFor("t035-same-commit");
    for (const name of ["pick", "rebase"]) {
      const f = build(h, name);
      const commit = f.side[1]!;
      gitRun(h, f.repo, name === "pick" ? ["cherry-pick", commit, f.side[0]!, commit] : ["rebase", "main", "side~1"], { allowExit: [1], env: INTEGRATE_ENV });
      h.write(`${f.repo}/.git/${name === "pick" ? "sequencer/todo" : "rebase-merge/git-rebase-todo"}`, `pick ${commit}\n`.repeat(name === "pick" ? 2 : 1));
      await withSync(`t035-same-commit-${name}`, async (service) => {
        const r = await approved(service, f.repo);
        const review = await reviewed(service, r, { action: "skip" });
        const response = await service.response<SyncResult>(sendSync(service, r, review.syncReviewToken));
        expect({ name, ...outcome(response), result: response.result as unknown }).toEqual({ name, ...WITH_EFFECTS, result: { action: "skip", integration: { state: "stopped", operation: name === "pick" ? "cherry-picking" : "rebasing", unmerged: 1 }, stopCommits: { before: commit, after: commit, advanced: true } } });
      });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "constitution I: Skip and Abort keep an edit inside a submodule under submodule.recurse=true", SHELL, async () => {
    const h = hostFor("t035-submodule");
    const sub = build(h, "sub");
    const stops: [string, "skip" | "abort", (f: Fixture) => string[]][] = [
      ["pick-skip", "skip", (f) => ["cherry-pick", ...f.side.slice(1)]],
      ["pick-abort", "abort", (f) => ["cherry-pick", ...f.side]],
      ["revert-abort", "abort", (f) => ["revert", "--no-edit", f.m[0]!]],
      ["merge-abort", "abort", () => ["merge", "--no-edit", "side"]],
      ["rebase-abort", "abort", () => ["rebase", "main", "side"]],
      ["rebase-skip", "skip", () => ["rebase", "main", "side"]],
    ];
    for (const [name, action, stop] of stops) {
      const f = build(h, name);
      for (const branch of ["side", "main"]) {
        gitRun(h, f.repo, ["checkout", "-q", branch]);
        gitRun(h, f.repo, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", "--force", "--", sub.repo, "sm"], { env: INTEGRATE_ENV });
        gitRun(h, f.repo, ["commit", "-q", "-m", "sm"], { env: INTEGRATE_ENV });
      }
      gitRun(h, f.repo, stop(f), { allowExit: [1], env: INTEGRATE_ENV });
      expect({ name, unmerged: unmergedPaths(h, f.repo).includes("f.txt") }).toEqual({ name, unmerged: true });
      gitRun(h, f.repo, ["config", "submodule.recurse", "true"]);
      h.write(`${f.repo}/sm/keep.txt`, "inside\n");
      await withSync(`t035-sm-${name}`, async (service) => {
        const r = await approved(service, f.repo);
        const review = await reviewed(service, r, { action });
        const response = await service.response<SyncResult>(sendSync(service, r, review.syncReviewToken));
        expect({ name, ...outcome(response) }).toEqual({ name, ...SUCCEEDED });
      });
      expect({ name, inside: h.read(`${f.repo}/sm/keep.txt`)?.toString() }).toEqual({ name, inside: "inside\n" });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "constitution I: Skip and Abort of a rebase name an edited assume-unchanged file, bind its content, and refuse without the index flags", SHELL, async () => {
    const h = hostFor("t035-assume");
    for (const action of ["skip", "abort"] as const) {
      const f = build(h, action);
      gitRun(h, f.repo, ["rebase", "main", "side"], { allowExit: [1], env: INTEGRATE_ENV });
      gitRun(h, f.repo, ["update-index", "--assume-unchanged", "u.txt", "keep.txt", "h1.txt"]);
      h.write(`${f.repo}/u.txt`, "hidden\n");
      rmSync(native(`${f.repo}/h1.txt`));
      await withSync(`t035-assume-${action}`, async (service) => {
        const r = await approved(service, f.repo);
        const review = await reviewed(service, r, { action });
        expect({ action, discards: (review.plan as { discards?: unknown }).discards }).toEqual({ action, discards: { count: 2, paths: ["h1.txt", "u.txt"] } });
        h.write(`${f.repo}/u.txt`, "later\n");
        expect({ action, ...outcome(await service.response(sendSync(service, r, review.syncReviewToken))) }).toEqual({ action, state: "failed", code: "STALE_REVIEW" });
        const flags = (call: { arguments: readonly string[] }) => call.arguments.includes("ls-files") && call.arguments.includes("-v");
        service.runner.inject.stdout = (call) => (flags(call) ? Buffer.from("? broken\0") : undefined);
        expect({ action, ...outcome(await reviewSync(service, r, { action })) }).toEqual({ action, state: "failed", code: "MALFORMED_GIT_OUTPUT" });
        service.runner.inject.stdout = undefined;
      });
      expect({ action, u: h.read(`${f.repo}/u.txt`)?.toString() }).toEqual({ action, u: "later\n" });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "010 FR-044: Skip and Abort count the ignored files that Git replaces", SHELL, async () => {
    const h = hostFor("t035-ignored");
    // Each of del and onto deletes u.txt. del changes f.txt too, so it stops on main.
    const importDeletes = (f: Fixture) => {
      const deletes = (commit: Buffer) => Buffer.concat([commit.subarray(0, -1), Buffer.from("D u.txt\n\n")]);
      const marks = importStream(h, f.repo, [
        deletes(fc({ mark: 1, ref: "refs/heads/first", message: "d1\n", from: 9 })),
        fc({ mark: 2, ref: "refs/heads/first", message: "d2\n", from: 1, files: { "f.txt": "second\n" } }),
        deletes(fc({ mark: 3, ref: "refs/heads/del", message: "del\n", from: 9, files: { "f.txt": "del\n" } })),
      ], { marksIn: new Map([[9, gitOut(h, f.repo, ["rev-parse", `${f.side[0]!}^`]).trim()]]) });
      return [1, 2, 3].map((m) => marks.get(m)!);
    };
    const stops: [string, "skip" | "abort", (ids: string[], f: Fixture) => string[]][] = [
      ["sequence", "abort", (ids) => ["cherry-pick", ids[0]!, ids[1]!]],
      ["sequence-skip", "skip", (ids, f) => ["cherry-pick", ids[2]!, f.side[2]!]],
      ["single", "abort", (ids) => ["cherry-pick", ids[2]!]],
      ["merge", "abort", () => ["merge", "--no-edit", "del"]],
      ["rebase", "abort", () => ["rebase", "del", "side"]],
    ];
    for (const [name, action, stop] of stops) {
      const f = build(h, name);
      gitRun(h, f.repo, stop(importDeletes(f), f), { allowExit: [1], env: INTEGRATE_ENV });
      expect({ name, unmerged: unmergedPaths(h, f.repo) }).toEqual({ name, unmerged: ["f.txt"] });
      h.write(`${f.repo}/.git/info/exclude`, "u.txt\nother.txt\n");
      await withSync(`t035-ignored-${name}`, async (service) => {
        const r = await approved(service, f.repo);
        h.write(`${f.repo}/other.txt`, "other\n");
        expect({ name, ignored: (await reviewPlan(service, r, action)).ignoredReplaced }).toEqual({ name, ignored: undefined });
        h.write(`${f.repo}/u.txt`, "mine\n");
        // Git refuses an untracked file, and it deletes a nested repository in an ignored folder.
        const blocked = async (paths: string[]) => {
          const refusal = await reviewSync(service, r, { action });
          expect({ name, ...outcome(refusal), result: refusal.result as unknown }).toEqual({ name, state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths, more: 0 } });
        };
        h.write(`${f.repo}/.git/info/exclude`, "other.txt\n");
        await blocked(["u.txt"]);
        h.write(`${f.repo}/.git/info/exclude`, "u.txt\nother.txt\n");
        rmSync(native(`${f.repo}/u.txt`));
        gitRun(h, h.root, ["init", "-q", "--", `${f.repo}/u.txt/nested`]);
        await blocked(["u.txt/nested"]);
        rmSync(native(`${f.repo}/u.txt`), { recursive: true, force: true });
        h.write(`${f.repo}/u.txt`, "mine\n");
        const review = await reviewed(service, r, { action });
        expect({ name, ignored: (review.plan as { ignoredReplaced?: number }).ignoredReplaced }).toEqual({ name, ignored: 1 });
        expect({ name, ...outcome(await service.response(sendSync(service, r, review.syncReviewToken))) }).toEqual({ name, ...SUCCEEDED });
      });
      expect({ name, u: h.read(`${f.repo}/u.txt`)?.toString(), other: h.read(`${f.repo}/other.txt`)?.toString() }).toEqual({ name, u: "u\n", other: "other\n" });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "contract Δ4: discards counts more than 100 paths, shows 100, keeps special characters, and refuses above the listing bound", SHELL, async () => {
    const h = hostFor("t035-many");
    const f = build(h, "many");
    gitRun(h, f.repo, ["cherry-pick", ...f.side], { allowExit: [1], env: INTEGRATE_ENV });
    const names = ["a b [1] \u00fc\u20ac.txt", ...Array.from({ length: 101 }, (_, i) => `n${String(i).padStart(3, "0")}.txt`)];
    for (const name of names) h.write(`${f.repo}/${name}`, `${name}\n`);
    gitRun(h, f.repo, ["--literal-pathspecs", "add", "--", ...names]);
    await withSync("t035-many", async (service) => {
      const r = await approved(service, f.repo);
      expect((await reviewPlan(service, r, "abort")).discards).toEqual({ count: 102, paths: names.slice(0, 100) });
      service.runner.inject.stdout = (call) => (call.arguments.includes("--porcelain=v2") && call.arguments.includes("--no-renames") ? new Uint8Array(STATUS_LISTING_BYTES + 1) : undefined);
      expect(outcome(await reviewSync(service, r, { action: "skip" }))).toEqual({ state: "failed", code: "OUTPUT_LIMIT" });
      service.runner.inject.stdout = undefined;
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-061: Abort with quit ends a sequence without CHERRY_PICK_HEAD or REVERT_HEAD and keeps HEAD, the index, and every file; another state refuses it", SHELL, async () => {
    const h = hostFor("t035-quit");
    const byHand = (f: Fixture, args: string[]) => {
      gitRun(h, f.repo, args, { allowExit: [1], env: INTEGRATE_ENV });
      h.write(`${f.repo}/f.txt`, "resolved\n");
      gitRun(h, f.repo, ["add", "--", "f.txt"]);
      gitRun(h, f.repo, ["commit", "-q", "--no-edit"], { env: INTEGRATE_ENV });
    };
    const cases: [string, (f: Fixture) => void][] = [
      ["pick", (f) => byHand(f, ["cherry-pick", ...f.side])],
      ["revert", (f) => byHand(f, ["revert", "--no-edit", f.m[0]!, f.m[1]!])],
      // Git stops before s3, because h3.txt is in the way.
      ["way", (f) => {
        h.write(`${f.repo}/h3.txt`, "mine\n");
        gitRun(h, f.repo, ["cherry-pick", f.side[0]!, f.side[2]!], { allowExit: [1, 128], env: INTEGRATE_ENV });
      }],
    ];
    for (const [name, stop] of cases) {
      const f = build(h, `quit-${name}`);
      stop(f);
      expect({ name, markers: markers(h, f.repo) }).toEqual({ name, markers: ["sequencer"] });
      h.write(`${f.repo}/keep.txt`, "staged\n");
      gitRun(h, f.repo, ["add", "--", "keep.txt"]);
      h.write(`${f.repo}/u.txt`, "unstaged\n");
      const before = stateOf(h, f.repo);
      await withSync(`t035-quit-${name}`, async (service) => {
        const r = await approved(service, f.repo);
        const review = await reviewed(service, r, { action: "abort", quit: true });
        expect({ name, plan: review.plan as object }).toEqual({ name, plan: { remotes: [], quit: true } });
        const from = service.runner.calls.length;
        const response = await service.response<SyncResult>(sendSync(service, r, review.syncReviewToken));
        expect({ name, ...outcome(response), integration: response.result!.integration }).toEqual({ name, ...SUCCEEDED, integration: { state: "done" } });
        expect(integrateCalls(service, from)).toEqual([[L, "cherry-pick", "--quit"]]);
        expect({ name, state: stateOf(h, f.repo) }).toEqual({ name, state: { ...before, markers: [] } });
        expect(refusalOf(await reviewSync(service, r, { action: "abort", quit: true }))).toEqual(unavailable("no-operation"));
      });
    }
    const stopped = build(h, "quit-stopped");
    await withSync("t035-quit-stopped", async (service) => {
      const { r } = await appStop(h, service, stopped);
      expect(refusalOf(await reviewSync(service, r, { action: "abort", quit: true }))).toEqual(unavailable("no-operation"));
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-061: Continue after Mark resolved runs cherry-pick --continue, applies the rest, and equals Git's own --continue on a copy", SHELL, async () => {
    const h = hostFor("t035-continue");
    const f = build(h, "continue");
    let oracle = "";
    await withSync("t035-continue", async (service) => {
      const stop = await appStop(h, service, f);
      oracle = stop.oracle;
      const r = stop.r;
      expect(refusalOf(await reviewSync(service, r, { action: "continue" }))).toEqual({ state: "failed", code: "CONFLICTED", result: { unmerged: 1 } });
      for (const at of [f.repo, oracle]) h.write(`${at}/f.txt`, "resolved\n");
      const c = await compare(service, r.repositoryId, "f.txt", "conflicted");
      expect(outcome(await service.request("applyFile", { comparisonId: c.comparisonId, snapshotId: c.read.snapshotId, direction: "resolve" }, { repositoryId: r.repositoryId, repositoryGeneration: c.read.generation }))).toEqual(SUCCEEDED);
      gitRun(h, oracle, ["--literal-pathspecs", "add", "--", "f.txt"]);
      expect(unmergedPaths(h, f.repo)).toEqual([]);
      await finish(service, r, "continue", { remotes: [], operationState: "cherry-picking", sequence: true });
    });
    gitRun(h, oracle, ["cherry-pick", "--continue"], { env: INTEGRATE_ENV });
    expect(stateOf(h, f.repo)).toEqual(stateOf(h, oracle));
    expect(gitOut(h, f.repo, ["rev-list", "--count", `${f.old}..HEAD`]).trim()).toBe("3");
    expect(markers(h, f.repo)).toEqual([]);
  }, TIMEOUT_MS);

  caseTest(TASK, "T041: a stopped single cherry-pick has no sequencer folder, so the workspace and the Abort plan name no sequence", SHELL, async () => {
    const h = hostFor("t035-single");
    const f = build(h, "single");
    gitRun(h, f.repo, ["cherry-pick", f.side[1]!], { allowExit: [1], env: INTEGRATE_ENV });
    expect(markers(h, f.repo)).toEqual(["CHERRY_PICK_HEAD"]);
    await withSync("t035-single", async (service) => {
      const r = await approved(service, f.repo);
      const read = await service.readWorkspace(r.repositoryId);
      expect({ operationState: read.result!.operationState, sequence: read.result!.sequence }).toEqual({ operationState: "cherry-picking", sequence: undefined });
      const review = await reviewed(service, r, { action: "abort" });
      expect(review.plan as object).toEqual({ remotes: [], operationState: "cherry-picking" });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-062: a revert sequence keeps sequence for Abort and Continue, and a sequencer-active state without CHERRY_PICK_HEAD keeps no-operation; no process starts and Git's state stays", SHELL, async () => {
    const h = hostFor("t035-refusals");
    const revert = build(h, "revert");
    gitRun(h, revert.repo, ["revert", "--no-edit", revert.m[0]!, revert.m[1]!], { allowExit: [1], env: INTEGRATE_ENV });
    expect(markers(h, revert.repo)).toEqual(["REVERT_HEAD", "sequencer"]);
    // A commit by hand ends the stopped pick; `.git/sequencer` stays without CHERRY_PICK_HEAD.
    const active = build(h, "active");
    gitRun(h, active.repo, ["cherry-pick", ...active.side], { allowExit: [1], env: INTEGRATE_ENV });
    h.write(`${active.repo}/f.txt`, "resolved\n");
    gitRun(h, active.repo, ["add", "--", "f.txt"]);
    gitRun(h, active.repo, ["commit", "-q", "--no-edit"], { env: INTEGRATE_ENV });
    expect(markers(h, active.repo)).toEqual(["sequencer"]);
    const cases: [string, Fixture, Record<string, ReturnType<typeof unavailable>>][] = [
      ["revert sequence", revert, { abort: unavailable("sequence"), continue: unavailable("sequence"), skip: unavailable("not-rebasing") }],
      ["sequencer-active", active, { abort: unavailable("no-operation"), continue: unavailable("no-operation"), skip: unavailable("no-operation") }],
    ];
    for (const [name, f, refusals] of cases) {
      const before = stateOf(h, f.repo);
      await withSync(`t035-${name.replaceAll(" ", "-")}`, async (service) => {
        const r = await approved(service, f.repo);
        for (const [action, want] of Object.entries(refusals)) expect({ name, action, ...refusalOf(await reviewSync(service, r, { action })) }).toEqual({ name, action, ...want });
        expect({ name, calls: integrateCalls(service) }).toEqual({ name, calls: [] });
      });
      expect({ name, state: stateOf(h, f.repo) }).toEqual({ name, state: before });
    }
  }, TIMEOUT_MS);
});
