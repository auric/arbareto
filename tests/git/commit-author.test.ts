// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T026: the author override (FR-008 to FR-012, plan.md D2 to D4). The oracle is Git's own `commit --author` on a copy.
// Control mutation: pass the value without `<email>`.

import { describe, expect } from "bun:test";
import { AUTHOR, buildRepo, commit, commitRuns, count, oid, oracle, printOrigins, reviewOk, SHELL } from "./commit-options-harness";
import { FIXED_IDENTITY, useFixtureRoot } from "./fixture-root";
import { approve, commitFacts, git, outcome, putHook, readOk, SUCCEEDED, TIMEOUT_MS, withService } from "./hunk-harness";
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
        const ws = await readOk(service, repositoryId);
        const from = service.runner.calls.length;
        const response = await service.request("reviewCommit", { snapshotId: ws.snapshotId, options: { author } }, { repositoryId, repositoryGeneration: ws.generation });
        expect({ author: author.name.slice(0, 8), ...outcome(response) }).toEqual({ author: author.name.slice(0, 8), state: "rejected", code: "INVALID_REQUEST" });
        expect(service.runner.calls.slice(from).map((c) => c.arguments)).toEqual([]);
      }
    }), TIMEOUT_MS);

  caseTest(TASK, "contract Δ3: another author than the review gives STALE_REVIEW and no commit process", SHELL, () =>
    withService({ name: "t026-stale" }, async (service) => {
      const repo = buildRepo("t026-stale");
      const before = count(repo);
      const { repositoryId } = await service.register(repo);
      const r = await reviewOk(service, repositoryId, WITH_AUTHOR);
      const response = await commit(service, repositoryId, r, "Subject\n", { options: { author: { ...AUTHOR, name: "Other Name" } } });
      expect(outcome(response)).toEqual({ state: "rejected", code: "STALE_REVIEW" });
      expect({ runs: commitRuns(service), commits: count(repo) }).toEqual({ runs: [], commits: before });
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

  // Control mutation: compare only the name.
  caseTest(TASK, "D4: an author whose email alone differs gives AUTHOR_DIFFERS (the same test seam)", SHELL, () =>
    withService({ name: "t026-email" }, async (service) => {
      const repo = buildRepo("t026-email");
      const other = "other@example.invalid";
      service.runner.inject.stdout = (call) => (call.arguments.some((a) => a.includes("%(trailers:key=Signed-off-by")) ? Buffer.from(`${AUTHOR.name}\0${other}\0${FIXED_IDENTITY.name}\0${FIXED_IDENTITY.email}\0\n`) : undefined);
      const { repositoryId } = await service.register(repo);
      const response = await commit(service, repositoryId, await reviewOk(service, repositoryId, WITH_AUTHOR), "Subject\n", WITH_AUTHOR);
      expect(outcome(response)).toEqual({ state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS" });
      expect(response.result?.changed).toEqual([{ reason: "AUTHOR_DIFFERS", expected: VALUE, actual: `${AUTHOR.name} <${other}>` }]);
    }), TIMEOUT_MS);

  // `git commit --amend` in the hook runs `post-commit` again, so the variable stops the second run.
  const AMEND = `[ -n "$T026_HOOK" ] && exit 0\nT026_HOOK=1 git commit -q --amend --no-edit '--author=Hook Bot <hook@example.invalid>' || exit 1\n`;
  const HOOK_BOT = "Hook Bot <hook@example.invalid>";
  // 001 contract §8 "Attribution window": one reflog record identifies the commit. Two records are ambiguous, so the D4 read does not run.
  for (const [tag, title, extra, want] of [
    ["one-record", "D4: an approved post-commit hook that amends the author and leaves one reflog record gives AUTHOR_DIFFERS", "git reflog delete --rewrite 'HEAD@{1}'\n", { state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS", reason: undefined, changed: [{ reason: "AUTHOR_DIFFERS", expected: VALUE, actual: HOOK_BOT }] }],
    ["two-records", "001 contract §8: an approved post-commit hook that amends the author and leaves two reflog records gives unknown with reason ambiguous", "", { state: "unknown", code: "STATE_UNKNOWN", reason: "ambiguous", changed: undefined }],
  ] as const) {
    caseTest(TASK, title, SHELL, () =>
      withService({ name: `t026-${tag}` }, async (service) => {
        const repo = buildRepo(`t026-${tag}`);
        const before = count(repo);
        putHook(repo, "post-commit", AMEND + extra);
        const { repositoryId } = await service.register(repo);
        await approve(service, repositoryId);
        const r = await reviewOk(service, repositoryId, WITH_AUTHOR);
        const response = await commit(service, repositoryId, r, "Subject\n", WITH_AUTHOR);
        const result = response.result as { commitOid?: string; reason?: string; changed?: unknown[] } | undefined;
        expect({ ...outcome(response), reason: result?.reason, changed: result?.changed }).toEqual({ ...want, changed: want.changed === undefined ? undefined : [...want.changed] });
        expect(result?.commitOid).toBe(want.changed === undefined ? undefined : oid(repo, "HEAD"));
        expect({ author: commitFacts(repo).author, commits: count(repo) }).toEqual({ author: HOOK_BOT, commits: before + 1 });
      }), TIMEOUT_MS);
  }
});
