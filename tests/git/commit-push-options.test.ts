// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T035: the Commit and push rule for an amend (FR-031, plan.md D3, research.md R9) with a local bare remote.
// Control mutation: refuse only for `rewritesUpstream: true`.

import { describe, expect } from "bun:test";
import { join } from "node:path";
import { buildRepo, commit, commitRuns, count, oid, printOrigins, review, reviewOk, SHELL } from "./commit-options-harness";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { git, outcome, SUCCEEDED, TIMEOUT_MS, withService } from "./hunk-harness";
import { caseTest } from "./service-harness";

printOrigins();
useFixtureRoot();

const TASK = "T035";
const AMEND_PUSH = { amend: true, push: true };

// `pushed`: the bare remote and `origin/main` hold HEAD. `unpushed`: they hold HEAD~1. `absent`: the upstream is configured, and no remote-tracking ref exists.
function withRemote(tag: string, state: "pushed" | "unpushed" | "absent"): string {
  const repo = buildRepo(`t035-${tag}`);
  const bare = join(fixtureDir(`t035-${tag}-remote`), "remote.git");
  git(fixtureDir(`t035-${tag}-remote`), ["init", "-q", "--bare", bare]);
  git(repo, ["remote", "add", "origin", bare.replaceAll("\\", "/")]);
  if (state !== "absent") git(repo, ["push", "-q", "--no-verify", "origin", `${state === "pushed" ? "HEAD" : "HEAD~1"}:refs/heads/main`]);
  git(repo, ["config", "branch.main.remote", "origin"]);
  git(repo, ["config", "branch.main.merge", "refs/heads/main"]);
  if (state !== "absent") git(repo, ["fetch", "-q", "origin"]);
  return repo;
}

const pushRuns = (calls: { arguments: readonly string[] }[]) => calls.filter((c) => c.arguments.includes("push"));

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

  caseTest(TASK, "an amend of an unpushed commit with push commits, with the options bound", SHELL, () =>
    withService({ name: "t035-unpushed" }, async (service) => {
      const repo = withRemote("unpushed", "unpushed");
      const before = count(repo);
      const { repositoryId } = await service.register(repo);
      const payload = { ...AMEND_PUSH, options: { signoff: true } };
      const r = await reviewOk(service, repositoryId, payload);
      const { push: _push, ...request } = payload;
      expect(outcome(await commit(service, repositoryId, r, "Amended\n", request))).toEqual(SUCCEEDED);
      expect(count(repo)).toBe(before);
      expect(git(repo, ["log", "-1", "--format=%(trailers:key=Signed-off-by,valueonly)"]).toString("utf8").trim()).not.toBe("");
    }), TIMEOUT_MS);
});
