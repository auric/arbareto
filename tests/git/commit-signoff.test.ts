// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T023: sign-off (FR-005, FR-006, plan.md D2 and D4). The oracle is Git's own `commit --signoff` on a copy.
// Control mutation: drop `--signoff` from the arguments.

import { describe, expect } from "bun:test";
import { buildRepo, commit, commitRuns, oracle, printOrigins, reviewOk, SHELL } from "./commit-options-harness";
import { FIXED_IDENTITY, useFixtureRoot } from "./fixture-root";
import { approve, commitFacts, outcome, putHook, SUCCEEDED, TIMEOUT_MS, withService } from "./hunk-harness";
import { caseTest } from "./service-harness";

printOrigins();
useFixtureRoot();

const TASK = "T023";
const SIGNOFF = { options: { signoff: true } };
const TRAILER = `Signed-off-by: ${FIXED_IDENTITY.name} <${FIXED_IDENTITY.email}>`;
const facts = (f: ReturnType<typeof commitFacts>) => ({ tree: f.tree, parents: f.parents, author: f.author, committer: f.committer, body: f.body });

describe("sign-off (FR-005, FR-006)", () => {
  caseTest(TASK, "the commit equals Git's own commit --signoff on a copy, and the run passes --signoff once", SHELL, () =>
    withService({ name: "t023-plain" }, async (service) => {
      const repo = buildRepo("t023-plain");
      const message = "Subject\n\nBody\n";
      const want = oracle(repo, "t023-plain-oracle", ["--file=-", "--signoff"], message);
      const { repositoryId } = await service.register(repo);
      const r = await reviewOk(service, repositoryId, SIGNOFF);
      const response = await commit(service, repositoryId, r, message, SIGNOFF);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(facts(commitFacts(repo))).toEqual(facts(want));
      expect(commitFacts(repo).body.endsWith(`\n\n${TRAILER}\n`)).toBe(true);
      expect(commitRuns(service).map((c) => c.arguments.filter((a) => a === "--signoff").length)).toEqual([1]);
    }), TIMEOUT_MS);

  caseTest(TASK, "a message whose last trailer is the same sign-off keeps one copy", SHELL, () =>
    withService({ name: "t023-same" }, async (service) => {
      const repo = buildRepo("t023-same");
      const message = `Subject\n\n${TRAILER}\n`;
      const want = oracle(repo, "t023-same-oracle", ["--file=-", "--signoff"], message);
      const { repositoryId } = await service.register(repo);
      const r = await reviewOk(service, repositoryId, SIGNOFF);
      expect(outcome(await commit(service, repositoryId, r, message, SIGNOFF))).toEqual(SUCCEEDED);
      const body = commitFacts(repo).body;
      expect(body).toBe(want.body);
      expect(body.split(TRAILER).length - 1).toBe(1);
    }), TIMEOUT_MS);

  caseTest(TASK, "amend with sign-off equals Git's own commit --amend --signoff", SHELL, () =>
    withService({ name: "t023-amend" }, async (service) => {
      const repo = buildRepo("t023-amend");
      const message = "Amended\n";
      const want = oracle(repo, "t023-amend-oracle", ["--amend", "--file=-", "--signoff"], message);
      const { repositoryId } = await service.register(repo);
      const r = await reviewOk(service, repositoryId, { amend: true, ...SIGNOFF });
      expect(outcome(await commit(service, repositoryId, r, message, { amend: true, ...SIGNOFF }))).toEqual(SUCCEEDED);
      expect(facts(commitFacts(repo))).toEqual(facts(want));
    }), TIMEOUT_MS);

  caseTest(TASK, "D4: an approved commit-msg hook that removes the trailer gives completed-with-effects with SIGNOFF_MISSING", SHELL, () =>
    withService({ name: "t023-hook" }, async (service) => {
      const repo = buildRepo("t023-hook");
      putHook(repo, "commit-msg", `sed -i '/^Signed-off-by:/d' "$1"\n`);
      const { repositoryId } = await service.register(repo);
      await approve(service, repositoryId);
      const r = await reviewOk(service, repositoryId, SIGNOFF);
      const response = await commit(service, repositoryId, r, "Subject\n", SIGNOFF);
      expect(outcome(response)).toEqual({ state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS" });
      expect(response.result?.changed).toEqual([{ reason: "SIGNOFF_MISSING", expected: `${FIXED_IDENTITY.name} <${FIXED_IDENTITY.email}>` }]);
      expect(commitFacts(repo).body).not.toContain("Signed-off-by:");
    }), TIMEOUT_MS);

  caseTest(TASK, "contract Δ3: a commit request whose options differ from the review gives STALE_REVIEW and no commit process", SHELL, () =>
    withService({ name: "t023-stale" }, async (service) => {
      const repo = buildRepo("t023-stale");
      const { repositoryId } = await service.register(repo);
      const r = await reviewOk(service, repositoryId, SIGNOFF);
      const response = await commit(service, repositoryId, r, "Subject\n");
      expect(outcome(response)).toEqual({ state: "rejected", code: "STALE_REVIEW" });
      expect(commitRuns(service)).toEqual([]);
    }), TIMEOUT_MS);
});
