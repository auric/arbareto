// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T035: published commits need `confirmPublished` (plan.md D2 step 5, data-model §6 `published-unconfirmed`).

import { describe, expect } from "bun:test";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { git, outcome, readOk, SUCCEEDED, withService } from "./hunk-harness";
import { startRebase, twin, type Row } from "./rebase-oracle";
import { caseTest, type Service } from "./service-harness";

printOrigin("../../src/contracts/rebase-todo.ts", import.meta.dir);
printOrigin("../../src/git-service/interactive-rebase.ts", import.meta.dir);

useFixtureRoot();

const TWO = ["a", "b"].map((n) => ({ file: `${n}.txt`, text: `${n}\n`, message: `${n}\n` }));
type Facts = { published: { count: number; ids: string[] }; forceNote: { tracking: string } | null; digest: string };

async function facts(service: Service, repo: string, base: string): Promise<Facts> {
  const { repositoryId } = await service.register(repo);
  const response = await service.request<Facts>("readRebaseRange", { base }, { repositoryId, repositoryGeneration: (await readOk(service, repositoryId)).generation });
  expect(outcome(response)).toEqual(SUCCEEDED);
  const { published, forceNote, digest } = response.result!;
  return { published, forceNote, digest };
}

// The 003 push destination of `main` is `origin/main` (reset.test.ts uses the same configuration).
function pushDestination(repo: string): void {
  const bare = join(fixtureDir("f023-published-remote"), `${crypto.randomUUID()}.git`);
  git(repo, ["init", "-q", "--bare", "--", bare]);
  for (const [key, value] of [["remote.origin.url", bare], ["remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"], ["branch.main.remote", "origin"], ["branch.main.merge", "refs/heads/main"]] as const) git(repo, ["config", key, value]);
}

describe("interactive-rebase published commits", () => {
  caseTest("T035", "a published range refuses without the check and runs with it", ["shell-double"], () =>
    withService({ name: "f023-published" }, async (service) => {
      const t = twin("published", TWO);
      const [a, b] = t.ids as [string, string];
      git(t.app, ["update-ref", "refs/remotes/origin/main", a]);
      const rows: Row[] = [{ oid: b, action: "pick" }, { oid: a, action: "pick" }];
      const from = service.runner.calls.length;
      const refused = await startRebase(service, t.app, t.base, rows);
      expect({ state: refused.review.state, result: refused.review.result }).toEqual({ state: "failed", result: { reason: "published-unconfirmed" } });
      expect(service.runner.calls.slice(from).some((call) => call.arguments.includes("rebase"))).toBe(false);
      const confirmed = await startRebase(service, t.app, t.base, rows, [], { confirmPublished: true });
      expect((confirmed.run?.result as { outcome?: string }).outcome).toBe("done");
    }),
    180_000,
  );

  caseTest("T035", "no published commit needs no check and gives no force note", ["shell-double"], () =>
    withService({ name: "f023-published-none" }, async (service) => {
      const t = twin("published-none", TWO);
      const [a, b] = t.ids as [string, string];
      pushDestination(t.app);
      expect(await facts(service, t.app, t.base)).toMatchObject({ published: { count: 0, ids: [] }, forceNote: null });
      const started = await startRebase(service, t.app, t.base, [{ oid: b, action: "pick" }, { oid: a, action: "pick" }]);
      expect((started.run?.result as { outcome?: string }).outcome).toBe("done");
    }),
    180_000,
  );

  caseTest("T035", "all commits on the push destination give the full set and the force note (FR-020)", ["shell-double"], () =>
    withService({ name: "f023-published-all" }, async (service) => {
      const t = twin("published-all", TWO);
      const [a, b] = t.ids as [string, string];
      pushDestination(t.app);
      git(t.app, ["update-ref", "refs/remotes/origin/main", b]);
      expect(await facts(service, t.app, t.base)).toMatchObject({ published: { count: 2, ids: [a, b] }, forceNote: { tracking: "refs/remotes/origin/main" } });
      const rows: Row[] = [{ oid: b, action: "pick" }, { oid: a, action: "pick" }];
      expect((await startRebase(service, t.app, t.base, rows)).review.result).toEqual({ reason: "published-unconfirmed" });
      const confirmed = await startRebase(service, t.app, t.base, rows, [], { confirmPublished: true });
      expect((confirmed.run?.result as { outcome?: string }).outcome).toBe("done");
    }),
    180_000,
  );

  caseTest("T035", "a commit on another remote-tracking branch counts as published but gives no force note", ["shell-double"], () =>
    withService({ name: "f023-published-other" }, async (service) => {
      const t = twin("published-other", TWO);
      const [a] = t.ids as [string, string];
      pushDestination(t.app);
      git(t.app, ["update-ref", "refs/remotes/origin/other", a]);
      expect(await facts(service, t.app, t.base)).toMatchObject({ published: { count: 1, ids: [a] }, forceNote: null });
    }),
    180_000,
  );

  caseTest("T035", "a published-set change after the range read gives STALE_REVIEW range-changed (FR-024)", ["shell-double"], () =>
    withService({ name: "f023-published-stale" }, async (service) => {
      const t = twin("published-stale", TWO);
      const [a, b] = t.ids as [string, string];
      const before = await facts(service, t.app, t.base);
      expect(before.published.count).toBe(0);
      git(t.app, ["update-ref", "refs/remotes/upstream/main", a]);
      const after = await facts(service, t.app, t.base);
      expect(after.published).toEqual({ count: 1, ids: [a] });
      const from = service.runner.calls.length;
      const { review } = await startRebase(service, t.app, t.base, [{ oid: b, action: "pick" }, { oid: a, action: "pick" }], [], { confirmPublished: true, digest: before.digest });
      expect({ state: review.state, code: review.code, result: review.result }).toEqual({ state: "failed", code: "STALE_REVIEW", result: { reason: "range-changed" } });
      expect(service.runner.calls.slice(from).some((call) => call.arguments.includes("rebase"))).toBe(false);
    }),
    180_000,
  );
});
