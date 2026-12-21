// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T035: the Commit and push rule for an amend (FR-031, plan.md D3, research.md R9) with a local bare remote.
// Control mutation: refuse only for `rewritesUpstream: true`.

import { describe, expect } from "bun:test";
import { join } from "node:path";
import { AUTHOR, buildRepo, commit, commitRuns, count, oid, printOrigins, review, reviewOk, SHELL } from "./commit-options-harness";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { git, gitText, outcome, readOk, SUCCEEDED, TIMEOUT_MS, withService } from "./hunk-harness";
import { caseTest, type Service } from "./service-harness";

printOrigins();
useFixtureRoot();

const TASK = "T035";
const AMEND_PUSH = { amend: true, push: true };

// `pushed`: the bare remote and `origin/main` hold HEAD. `unpushed`: they hold HEAD~1. `absent`: the upstream is configured, and no remote-tracking ref exists.
const bareOf = (tag: string) => join(fixtureDir(`t035-${tag}-remote`), "remote.git");
function withRemote(tag: string, state: "pushed" | "unpushed" | "absent"): string {
  const repo = buildRepo(`t035-${tag}`);
  const bare = bareOf(tag);
  git(fixtureDir(`t035-${tag}-remote`), ["init", "-q", "--bare", bare]);
  git(repo, ["remote", "add", "origin", bare.replaceAll("\\", "/")]);
  if (state !== "absent") git(repo, ["push", "-q", "--no-verify", "origin", `${state === "pushed" ? "HEAD" : "HEAD~1"}:refs/heads/main`]);
  git(repo, ["config", "branch.main.remote", "origin"]);
  git(repo, ["config", "branch.main.merge", "refs/heads/main"]);
  if (state !== "absent") git(repo, ["fetch", "-q", "origin"]);
  // `fetch` creates the symref `origin/HEAD` (`remote.<name>.followRemoteHEAD`). The feature 003 push effect model does not expect its value to move.
  if (state !== "absent") git(repo, ["remote", "set-head", "origin", "--delete"]);
  return repo;
}

const pushRuns = (calls: { arguments: readonly string[] }[]) => calls.filter((c) => c.arguments.includes("push"));

// The push of Commit and push: feature 003 `reviewSync` and `sync` with `action: "push"` after the reconcile read.
async function push(service: Service, repositoryId: string): Promise<void> {
  const { generation } = await readOk(service, repositoryId);
  const context = { repositoryId, repositoryGeneration: generation };
  const reviewed = await service.request<{ syncReviewToken?: string }>("reviewSync", { action: "push" }, context);
  expect({ ...outcome(reviewed), token: typeof reviewed.result?.syncReviewToken }).toEqual({ ...SUCCEEDED, token: "string" });
  const pushed = await service.response<{ push?: { status: string } }>(service.send("sync", { syncReviewToken: reviewed.result!.syncReviewToken, start: true }, { repositoryId }));
  expect({ ...outcome(pushed), status: pushed.result?.push?.status }).toEqual({ ...SUCCEEDED, status: "pushed" });
}

// The author and the sign-off trailers of the remote `main`, from `--format`.
const remoteFacts = (bare: string) => gitText(bare, ["log", "-1", "--format=%an <%ae>%x00%(trailers:key=Signed-off-by,valueonly)", "refs/heads/main"]).trim().split("\0");

describe("Commit and push with Amend last commit (FR-031)", () => {
  caseTest(TASK, "an amend of a pushed commit with push gives AMEND_PUSH_REFUSED, no token, zero new commits, and zero push processes", SHELL, () =>
    withService({ name: "t035-pushed" }, async (service) => {
      const repo = withRemote("pushed", "pushed");
      const head = oid(repo, "HEAD");
      const { repositoryId } = await service.register(repo);
      const r = await review(service, repositoryId, AMEND_PUSH);
      expect({ ...outcome(r.response), result: r.response.result, token: r.token }).toEqual({ state: "failed", code: "AMEND_PUSH_REFUSED", result: { rewritesUpstream: true }, token: undefined });
      expect({ head: oid(repo, "HEAD"), commits: commitRuns(service).length, pushes: pushRuns(service.runner.calls).length }).toEqual({ head, commits: 0, pushes: 0 });
      // Without push, the same amend gets its token (004 FR-100 stays).
      expect(typeof (await reviewOk(service, repositoryId, { amend: true })).token).toBe("string");
    }), TIMEOUT_MS);

  caseTest(TASK, "rewritesUpstream unknown refuses the same way", SHELL, () =>
    withService({ name: "t035-absent" }, async (service) => {
      const repo = withRemote("absent", "absent");
      const { repositoryId } = await service.register(repo);
      const r = await review(service, repositoryId, AMEND_PUSH);
      expect({ ...outcome(r.response), result: r.response.result }).toEqual({ state: "failed", code: "AMEND_PUSH_REFUSED", result: { rewritesUpstream: "unknown" } });
      expect(commitRuns(service)).toEqual([]);
    }), TIMEOUT_MS);

  caseTest(TASK, "an amend of an unpushed commit with push commits and pushes, with the options bound", SHELL, () =>
    withService({ name: "t035-unpushed" }, async (service) => {
      const repo = withRemote("unpushed", "unpushed");
      const before = count(repo);
      const { repositoryId } = await service.register(repo);
      const payload = { ...AMEND_PUSH, options: { signoff: true } };
      const r = await reviewOk(service, repositoryId, payload);
      const { push: _push, ...request } = payload;
      expect(outcome(await commit(service, repositoryId, r, "Amended\n", request))).toEqual(SUCCEEDED);
      expect(count(repo)).toBe(before);
      await push(service, repositoryId);
      expect(oid(bareOf("unpushed"), "refs/heads/main")).toBe(oid(repo, "HEAD"));
      expect(remoteFacts(bareOf("unpushed"))[1]).not.toBe("");
    }), TIMEOUT_MS);

  caseTest(TASK, "sign-off and author reach the pushed commit", SHELL, () =>
    withService({ name: "t035-options" }, async (service) => {
      const repo = withRemote("options", "pushed");
      const { repositoryId } = await service.register(repo);
      const options = { signoff: true, author: AUTHOR };
      const r = await reviewOk(service, repositoryId, { push: true, options });
      expect(outcome(await commit(service, repositoryId, r, "With options\n", { options }))).toEqual(SUCCEEDED);
      await push(service, repositoryId);
      expect(oid(bareOf("options"), "refs/heads/main")).toBe(oid(repo, "HEAD"));
      // Git's own trailer for the committer identity of the fixture.
      const committer = gitText(repo, ["log", "-1", "--format=%cn <%ce>"]).trim();
      expect(remoteFacts(bareOf("options"))).toEqual([`${AUTHOR.name} <${AUTHOR.email}>`, committer]);
    }), TIMEOUT_MS);
});
