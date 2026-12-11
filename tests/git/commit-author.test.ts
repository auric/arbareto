// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T026: the author override (FR-008 to FR-012, plan.md D2 to D4). The oracle is Git's own `commit --author` on a copy.
// Control mutation: pass the value without `<email>`.

import { describe, expect } from "bun:test";
import { AUTHOR, buildRepo, commit, commitRuns, oid, oracle, printOrigins, review, reviewOk, SHELL } from "./commit-options-harness";
import { FIXED_IDENTITY, useFixtureRoot } from "./fixture-root";
import { commitFacts, git, outcome, SUCCEEDED, TIMEOUT_MS, withService } from "./hunk-harness";
import { caseTest } from "./service-harness";

printOrigins();
useFixtureRoot();

const TASK = "T026";
const WITH_AUTHOR = { options: { author: AUTHOR } };
const VALUE = `${AUTHOR.name} <${AUTHOR.email}>`;
const FIXTURE = `${FIXED_IDENTITY.name} <${FIXED_IDENTITY.email}>`;
const facts = (f: ReturnType<typeof commitFacts>) => ({ tree: f.tree, parents: f.parents, author: f.author, committer: f.committer, body: f.body });

describe("author override (FR-008 to FR-012)", () => {
  caseTest(TASK, "the author bytes equal the value, the committer stays, and the commit equals Git's own commit --author", SHELL, () =>
    withService({ name: "t026-plain" }, async (service) => {
      const repo = buildRepo("t026-plain");
      const want = oracle(repo, "t026-plain-oracle", ["--file=-", `--author=${VALUE}`], "Subject\n");
      const { repositoryId } = await service.register(repo);
      const r = await reviewOk(service, repositoryId, WITH_AUTHOR);
      expect(outcome(await commit(service, repositoryId, r, "Subject\n", WITH_AUTHOR))).toEqual(SUCCEEDED);
      const got = commitFacts(repo);
      expect(facts(got)).toEqual(facts(want));
      expect({ author: got.author, committer: got.committer }).toEqual({ author: VALUE, committer: FIXTURE });
      expect(commitRuns(service).map((c) => c.arguments.at(-1))).toEqual([`--author=${VALUE}`]);
    }), TIMEOUT_MS);

  caseTest(TASK, "FR-012: amend with an override sets that author; amend without one keeps the author of the amended commit", SHELL, () =>
    withService({ name: "t026-amend" }, async (service) => {
      for (const [tag, extra] of [["with", WITH_AUTHOR], ["without", {}]] as const) {
        const repo = buildRepo(`t026-amend-${tag}`);
        // The amended commit has its own author, so "without" proves that Git keeps it.
        // `--only` without paths leaves the staged change out of this amend.
        git(repo, ["commit", "-q", "--no-verify", "--amend", "--only", "--no-edit", "--author=Old Author <old@example.invalid>"]);
        const args = ["--amend", "--file=-", ...(tag === "with" ? [`--author=${VALUE}`] : [])];
        const want = oracle(repo, `t026-amend-${tag}-oracle`, args, "Amended\n");
        const { repositoryId } = await service.register(repo);
        const r = await reviewOk(service, repositoryId, { amend: true, ...extra });
        expect(outcome(await commit(service, repositoryId, r, "Amended\n", { amend: true, ...extra }))).toEqual(SUCCEEDED);
        expect({ tag, facts: facts(commitFacts(repo)) }).toEqual({ tag, facts: facts(want) });
      }
    }), TIMEOUT_MS);

  caseTest(TASK, "a refused author form starts no Git process", SHELL, () =>
    withService({ name: "t026-refused" }, async (service) => {
      const repo = buildRepo("t026-refused");
      const { repositoryId } = await service.register(repo);
      for (const author of [{ name: " Ada", email: "a@b" }, { name: "Ada", email: "" }, { name: "A<b", email: "a@b" }, { name: "N".repeat(1100), email: "a@b" }]) {
        const before = service.runner.calls.length;
        const reads = await review(service, repositoryId, { options: { author } });
        const after = service.runner.calls.length;
        expect({ author: author.name.slice(0, 8), ...outcome(reads.response) }).toEqual({ author: author.name.slice(0, 8), state: "rejected", code: "INVALID_REQUEST" });
        // Only the `readWorkspace` of `review` ran processes. The refused request ran none.
        const fromReview = service.runner.calls.slice(before, after).filter((c) => c.arguments.includes("diff-index") || c.arguments.includes("commit"));
        expect(fromReview).toEqual([]);
      }
    }), TIMEOUT_MS);

  caseTest(TASK, "contract Δ3: another author than the review gives STALE_REVIEW and no commit process", SHELL, () =>
    withService({ name: "t026-stale" }, async (service) => {
      const repo = buildRepo("t026-stale");
      const { repositoryId } = await service.register(repo);
      const r = await reviewOk(service, repositoryId, WITH_AUTHOR);
      const response = await commit(service, repositoryId, r, "Subject\n", { options: { author: { ...AUTHOR, name: "Other Name" } } });
      expect(outcome(response)).toEqual({ state: "rejected", code: "STALE_REVIEW" });
      expect(commitRuns(service)).toEqual([]);
    }), TIMEOUT_MS);

  caseTest(TASK, "D4: an author on the new commit other than the override gives AUTHOR_DIFFERS (test seam: the check reads the parent commit)", SHELL, () =>
    withService({ name: "t026-differs" }, async (service) => {
      const repo = buildRepo("t026-differs");
      // The D4 read gets the fixture identity as author and committer, and no trailer (research.md T010 D4 format).
      const ident = `${FIXED_IDENTITY.name}\0${FIXED_IDENTITY.email}\0`;
      service.runner.inject.stdout = (call) => (call.arguments.some((a) => a.includes("%(trailers:key=Signed-off-by")) ? Buffer.from(`${ident}${ident}\n`) : undefined);
      const { repositoryId } = await service.register(repo);
      const r = await reviewOk(service, repositoryId, WITH_AUTHOR);
      const response = await commit(service, repositoryId, r, "Subject\n", WITH_AUTHOR);
      expect(outcome(response)).toEqual({ state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS" });
      expect(response.result?.changed).toEqual([{ reason: "AUTHOR_DIFFERS", expected: VALUE, actual: FIXTURE }]);
      expect(commitFacts(repo).author).toBe(VALUE);
    }), TIMEOUT_MS);
});
