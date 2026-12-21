// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T035: `reviewSync` and `sync` with `skip`, `abort`, and `continue` for a stopped cherry-pick sequence (feature 017 contract Δ4, plan.md D8, research.md R7, FR-060 to FR-062, SC-006).
// The oracle is Git's own sequence command on a copy. The kind of the stop comes from the markers, never from message text.
// Control: allow Abort for a revert sequence; the revert case must fail.
// Sequence control: set `sequence` from `state === "cherry-picking"` instead of the sequencer marker; the single-pick case must fail.

import { expect } from "bun:test";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { compare } from "./hunk-harness";
import { fc, gitOut, gitRun, importStream, markers, refMap, type GitHost } from "./remote-fixtures";
import { caseTest, type RegistrationResult, type Service } from "./service-harness";
import { hostFor, INTEGRATE_ENV, refreshIndex, refusalOf, register, repoShape, reviewed, reviewSync, sendSync, TIMEOUT_MS, unmergedPaths, withSync, type SyncResult } from "./sync-harness";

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
  // side commits oldest first: s1 adds h1.txt, s2 changes f.txt and stops, s3 adds h3.txt.
  side: string[];
  // main commits m1 and m2 change f.txt, so a revert of m1, then m2, stops on m1.
  m: string[];
}

// main: base → m1 → m2 (f.txt each). side: s1 → s2 (f.txt) → s3. With `s3Conflicts`, s3 also changes f.txt.
function build(h: GitHost, name: string, s3Conflicts = false): Fixture {
  const repo = `${h.root}/${name}`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
  for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) gitRun(h, repo, ["config", key, value]);
  const marks = importStream(h, repo, [
    fc({ mark: 1, message: "base\n", files: { "f.txt": "base\n", "keep.txt": "keep\n" } }),
    fc({ mark: 2, message: "m1\n", from: 1, files: { "f.txt": "main\n" } }),
    fc({ mark: 3, message: "m2\n", from: 2, files: { "f.txt": "main2\n" } }),
    fc({ mark: 4, ref: "refs/heads/side", message: "s1\n", from: 1, files: { "h1.txt": "1\n" } }),
    fc({ mark: 5, ref: "refs/heads/side", message: "s2\n", from: 4, files: { "f.txt": "side\n" } }),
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
    expect({ action, calls: integrateCalls(service, from) }).toEqual({ action, calls: [[L, "cherry-pick", `--${action}`]] });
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
      expect(integrateCalls(service, from)).toEqual([[L, "cherry-pick", "--skip"]]);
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
      expect({ ...outcome(response), integration: response.result!.integration }).toEqual({ state: "failed", code: "GIT_FAILED", integration: { state: "stopped", operation: "cherry-picking", unmerged: 1 } });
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
      expect({ ...outcome(response), integration: response.result!.integration }).toEqual({ ...WITH_EFFECTS, integration: { state: "stopped", operation: "cherry-picking", unmerged: 1 } });
      expect(gitOut(h, f.repo, ["rev-parse", "HEAD"]).trim()).toBe(oid);
      expect(h.read(`${f.repo}/h1.txt`)?.toString()).toBe("1\n");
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
