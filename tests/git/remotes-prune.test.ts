// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 022 T015 and T017: `reviewSync` and `sync` with `prune-check`, then the `remote-prune` workbench action (spec US5, FR-018 to FR-021, SC-005).
// Every remote is a local bare repository over a file path. The oracle is Git's own `update-ref --stdin -z` on a copy.
// Control mutations: T015 accepts a candidate outside `refs/remotes/` in `prunePlan`; T017 omits the old object ID in `pruneInput`. Fix round 1: `prune-stale` without the view; no `releasePlans` call on release.

import { describe, expect, test } from "bun:test";
import { chmodSync } from "node:fs";
import { printOrigin } from "../origin";
import { heldPlans, pruneInput, prunePlan, releasePlans } from "../../src/git-service/remotes-prune";
import { HOST_SCRIPT } from "./bun-runner";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { gitOut, gitRun, type GitHost } from "./remote-fixtures";
import { caseTest, type RegistrationResult, type Service } from "./service-harness";
import { hostFor, register, reviewed, reviewSync, sendSync, sync, TIMEOUT_MS, until, withSync } from "./sync-harness";

const { holdFile } = require(HOST_SCRIPT) as typeof import("./win32");
printOrigin("../../src/git-service/remotes-prune.ts", import.meta.dir);
printOrigin("../../src/git-service/remotes.ts", import.meta.dir);
useFixtureRoot();

const SHELL = ["shell-double"] as const;
const ZERO = "0".repeat(40);
const OID = "a".repeat(40);

interface Fixture {
  h: GitHost;
  repo: string;
  server: string;
}

let copies = 0;
// The bare server holds `main`, `b1`, and `b2`. The clone fetched all three, then the server lost `b1` and `b2`.
function fixture(name: string): Fixture {
  const h = hostFor(name);
  const server = `${h.root}/server.git`;
  const seed = `${h.root}/seed`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", seed]);
  gitRun(h, seed, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "base"]);
  for (const b of ["b1", "b2"]) gitRun(h, seed, ["branch", "-q", b]);
  gitRun(h, h.root, ["clone", "-q", "--bare", "--", seed, server]);
  const repo = `${h.root}/repo`;
  gitRun(h, h.root, ["clone", "-q", "--", server, repo]);
  for (const b of ["b1", "b2"]) gitRun(h, server, ["branch", "-q", "-D", b]);
  return { h, repo, server };
}
const copyOf = (f: Fixture): Fixture => {
  const repo = `${f.h.root}/copy-${++copies}`;
  f.h.copy(f.repo, repo);
  return { ...f, repo };
};
const refs = (f: Fixture) => gitOut(f.h, f.repo, ["for-each-ref", "--format=%(refname) %(objectname) %(symref)"]);
const reflogs = (f: Fixture) => f.h.existing([`${f.repo}/.git/logs/refs/remotes/origin/b1`, `${f.repo}/.git/logs/refs/remotes/origin/b2`]).map((p) => p.slice(f.repo.length));

type Prune = { state: string; planId?: string; count?: number; candidates?: { shortName: string }[]; reason?: string };

async function approve(service: Service, r: RegistrationResult): Promise<void> {
  const trust = await service.readTrust(r.repositoryId);
  if (trust.result!.approvalRequired.sync) expect((await service.approveTrust(r.repositoryId)).state).toBe("succeeded");
  if (trust.result!.approvalRequired.workbench) expect((await service.approveTrust(r.repositoryId, "branch")).state).toBe("succeeded");
}
async function check(service: Service, r: RegistrationResult, remote = "origin"): Promise<{ state: string; prune: Prune | undefined }> {
  const token = (await reviewed(service, r, { action: "prune-check", remote })).syncReviewToken;
  const response = await sync(service, r, token);
  return { state: response.state, prune: (response.result as { prune?: Prune } | undefined)?.prune };
}
async function generation(service: Service, r: RegistrationResult): Promise<number> {
  return (await service.readWorkspace(r.repositoryId)).result!.generation;
}
async function apply(service: Service, r: RegistrationResult, planId: string, count: number) {
  const review = await service.request<{ workbenchToken: string }>("reviewWorkbench", { action: "remote-prune", planId, count }, { repositoryId: r.repositoryId, repositoryGeneration: await generation(service, r) });
  if (review.state !== "succeeded") return { state: review.state, code: review.code, result: review.result as Record<string, unknown> | undefined };
  const response = await service.response<Record<string, unknown>>(service.send("runWorkbench", { workbenchToken: review.result!.workbenchToken, start: true }, { repositoryId: r.repositoryId }));
  return { state: response.state, code: response.code, result: response.result };
}

describe("prune plan vectors (spec FR-019, git-fetch(1) OUTPUT)", () => {
  const line = (flag: string, ref: string) => ({ flag, oldObjectId: OID, newObjectId: ZERO, ref });
  test("only `-` lines are candidates", () => {
    const plan = prunePlan({ repositoryId: "v1" }, "origin", [line(" ", "refs/remotes/origin/main"), line("*", "refs/remotes/origin/new"), line("-", "refs/remotes/origin/b1"), line("=", "refs/remotes/origin/x")]);
    expect(plan).toMatchObject({ state: "ready", count: 1, candidates: [{ shortName: "origin/b1" }] });
  });
  test("a candidate outside refs/remotes/ refuses the whole action", () => {
    expect(prunePlan({ repositoryId: "v2" }, "origin", [line("-", "refs/remotes/origin/b1"), line("-", "refs/heads/b1")])).toEqual({ state: "refused", reason: "prune-outside-remote-tracking", count: 2 });
    expect(prunePlan({ repositoryId: "v2" }, "origin", [line("-", "refs/tags/v1")])).toEqual({ state: "refused", reason: "prune-outside-remote-tracking", count: 1 });
  });
  test("more than 5,000 candidates refuse; none gives empty", () => {
    const many = Array.from({ length: 5_001 }, (_, i) => line("-", `refs/remotes/origin/b${i}`));
    expect(prunePlan({ repositoryId: "v3" }, "origin", many)).toEqual({ state: "refused", reason: "prune-too-many", count: 5_001 });
    expect(prunePlan({ repositoryId: "v3" }, "origin", many.slice(0, 5_000)).state).toBe("ready");
    expect(prunePlan({ repositoryId: "v3" }, "origin", [line(" ", "refs/remotes/origin/main")])).toEqual({ state: "empty" });
  });
  test("each candidate gets no-deref and its old object ID (git-update-ref(1) -z)", () => {
    expect(Buffer.from(pruneInput([{ ref: "refs/remotes/o/a", oldOid: OID }])).toString("utf8")).toBe(`option no-deref\0delete refs/remotes/o/a\0${OID}\0`);
  });
});

describeGit("prune check (T015)", () => {
  caseTest("T015", "US5.1: the check lists the two deleted branches and changes no ref; US5.2: an empty check after Git's own prune", SHELL, async () => {
    const f = fixture("t015-check");
    const before = refs(f);
    await withSync("t015-check", async (service) => {
      const r = await register(service, f.repo);
      await approve(service, r);
      const checked = await check(service, r);
      expect(checked.state).toBe("succeeded");
      expect(checked.prune).toMatchObject({ state: "ready", count: 2, candidates: [{ shortName: "origin/b1" }, { shortName: "origin/b2" }] });
      expect(refs(f)).toBe(before);
      gitRun(f.h, f.repo, ["remote", "prune", "origin"]);
      expect((await check(service, r)).prune).toEqual({ state: "empty" });
    });
  }, TIMEOUT_MS);

  caseTest("T015", "spec FR-019: --no-prune-tags holds with fetch.pruneTags=true, and a mirror refspec refuses with prune-outside-remote-tracking", SHELL, async () => {
    const f = fixture("t015-tags");
    gitRun(f.h, f.repo, ["tag", "local-only"]);
    gitRun(f.h, f.repo, ["config", "fetch.pruneTags", "true"]);
    await withSync("t015-tags", async (service) => {
      const r = await register(service, f.repo);
      await approve(service, r);
      expect((await check(service, r)).prune).toMatchObject({ state: "ready", count: 2 });
      // Git refuses a fetch into the checked-out branch, so the refspec writes outside `refs/remotes/` but not into `refs/heads/`.
      gitRun(f.h, f.repo, ["config", "--add", "remote.origin.fetch", "+refs/heads/*:refs/mirror/*"]);
      gitRun(f.h, f.repo, ["update-ref", "refs/mirror/gone", "HEAD"]);
      expect(await check(service, r)).toMatchObject({ state: "succeeded", prune: { state: "refused", reason: "prune-outside-remote-tracking" } });
      expect(gitOut(f.h, f.repo, ["rev-parse", "--verify", "-q", "refs/mirror/gone"]).trim()).not.toBe("");
      expect(gitOut(f.h, f.repo, ["tag"]).trim()).toBe("local-only");
    });
  }, TIMEOUT_MS);
});

describeGit("prune check: interruption and trust (T015)", () => {
  const isFetch = (call: { arguments: readonly string[] }) => call.arguments.includes("fetch");

  caseTest("T015", "003 FR-003: a stalled check gives the stall notice and then its result; Cancel ends the check, changes no ref, and holds no plan", SHELL, async () => {
    const f = fixture("t015-cancel");
    const before = refs(f);
    await withSync("t015-cancel", async (service) => {
      const r = await register(service, f.repo);
      await approve(service, r);
      const held = async () => {
        const token = (await reviewed(service, r, { action: "prune-check", remote: "origin" })).syncReviewToken;
        const from = service.runner.calls.length;
        const release = service.runner.holdStart(isFetch);
        const requestId = sendSync(service, r, token);
        await until(() => service.runner.calls.slice(from).some(isFetch), "held fetch");
        return { release, requestId };
      };
      service.runner.inject.stall = isFetch;
      const stalled = await held();
      await until(() => (service.progress as { requestId?: string; stalled?: boolean }[]).some((e) => e.requestId === stalled.requestId && e.stalled === true), "stalled event");
      expect((await service.getOperation(await service.operationId(stalled.requestId))).result).toHaveProperty("stallRemedy.text");
      service.runner.inject.stall = null;
      stalled.release();
      const done = await service.response<{ prune?: Prune }>(stalled.requestId);
      expect({ state: done.state, count: done.result?.prune?.count, plans: heldPlans(r.repositoryId) }).toEqual({ state: "succeeded", count: 2, plans: 1 });

      const canceled = await held();
      await service.cancel(await service.operationId(canceled.requestId));
      canceled.release();
      const response = await service.response<{ prune?: Prune }>(canceled.requestId);
      expect({ state: response.state, code: response.code, prune: response.result?.prune }).toEqual({ state: "canceled", code: "CANCELED", prune: undefined });
      expect(refs(f)).toBe(before);
    });
  }, TIMEOUT_MS);

  caseTest("T015", "spec FR-018: a repository with a reference-transaction hook needs sync trust before the check; no fetch and no hook runs", SHELL, async () => {
    const f = fixture("t015-trust");
    const log = `${f.h.root}/hook.log`;
    const hook = `${f.repo}/.git/hooks/reference-transaction`;
    f.h.write(hook, `#!/bin/sh\necho "$1" >> '${log}'\n`);
    chmodSync(hook, 0o755);
    await withSync("t015-trust", async (service) => {
      const r = await register(service, f.repo);
      const refused = await reviewSync(service, r, { action: "prune-check", remote: "origin" });
      expect({ state: refused.state, code: refused.code }).toEqual({ state: "failed", code: "TRUST_REQUIRED" });
      expect(service.runner.calls.filter(isFetch)).toEqual([]);
      expect(f.h.read(log)).toBeNull();
      await approve(service, r);
      expect((await check(service, r)).prune).toMatchObject({ state: "ready", count: 2 });
    });
  }, TIMEOUT_MS);
});

describeGit("prune apply (T017)", () => {
  caseTest("T017", "git-update-ref(1) no-deref: a symbolic candidate loses only itself, and its target stays", SHELL, async () => {
    const f = fixture("t017-symref");
    await withSync("t017-symref", async (service) => {
      const r = await register(service, f.repo);
      await approve(service, r);
      const line = (name: string) => `refs/remotes/origin/${name}`;
      const oldObjectId = gitOut(f.h, f.repo, ["rev-parse", line("main")]).trim();
      expect(gitOut(f.h, f.repo, ["symbolic-ref", line("HEAD")]).trim()).toBe(line("main"));
      const plan = prunePlan({ repositoryId: r.repositoryId }, "origin", [{ flag: "-", oldObjectId, ref: line("HEAD") }]);
      if (plan.state !== "ready") throw new Error(`plan ${plan.state}`);
      const wanted = refs(f).split("\n").filter((l) => !l.startsWith(`${line("HEAD")} `));
      const done = await apply(service, r, plan.planId, 1);
      expect({ state: done.state, deleted: done.result?.deleted, refs: refs(f).split("\n") }).toEqual({ state: "succeeded", deleted: 1, refs: wanted });
    });
  }, TIMEOUT_MS);

  caseTest("T017", "SC-005 oracle: the apply equals Git's own update-ref transaction on a copy, refs and reflogs; a plan works once", SHELL, async () => {
    const f = fixture("t017-apply");
    const c = copyOf(f);
    await withSync("t017-apply", async (service) => {
      const r = await register(service, f.repo);
      await approve(service, r);
      const { prune } = await check(service, r);
      const input = ["b1", "b2"].map((b) => `option no-deref\0delete refs/remotes/origin/${b}\0${gitOut(c.h, c.repo, ["rev-parse", `refs/remotes/origin/${b}`]).trim()}\0`).join("");
      gitRun(c.h, c.repo, ["update-ref", "--stdin", "-z"], { input: Buffer.from(input) });
      const done = await apply(service, r, prune!.planId!, 2);
      expect({ state: done.state, deleted: done.result?.deleted }).toEqual({ state: "succeeded", deleted: 2 });
      expect({ refs: refs(f), logs: reflogs(f) }).toEqual({ refs: refs(c), logs: reflogs(c) });
      const again = await apply(service, r, prune!.planId!, 2);
      expect({ state: again.state, code: again.code }).toEqual({ state: "failed", code: "UNKNOWN_TARGET" });
    });
  }, TIMEOUT_MS);

  caseTest("T017", "SC-005: one candidate moved after the check deletes none and gives prune-stale; a wrong count refuses", SHELL, async () => {
    const f = fixture("t017-stale");
    await withSync("t017-stale", async (service) => {
      const r = await register(service, f.repo);
      await approve(service, r);
      const { prune } = await check(service, r);
      const wrong = await apply(service, r, prune!.planId!, 1);
      expect(wrong.state).not.toBe("succeeded");
      gitRun(f.h, f.repo, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "moved"]);
      gitRun(f.h, f.repo, ["update-ref", "refs/remotes/origin/b2", "HEAD"]);
      const before = refs(f);
      const stale = await apply(service, r, prune!.planId!, 2);
      const { view, ...rest } = stale.result ?? {};
      expect({ state: stale.state, code: stale.code, result: rest }).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "remote-prune", deleted: 0, reason: "prune-stale" } });
      // Contract Δ3: every apply result carries the fresh view.
      expect((view as { rows: { name: string; trackingCount: number }[] }).rows).toEqual([expect.objectContaining({ name: "origin", trackingCount: 3 })]);
      expect(refs(f)).toBe(before);
    });
  }, TIMEOUT_MS);

  caseTest("T042", "service rule (022 T042, FR-009): another commit after the review gives STALE_REVIEW without prune-stale and deletes none; a new check prunes", SHELL, async () => {
    const f = fixture("t042-head");
    await withSync("t042-head", async (service) => {
      const r = await register(service, f.repo);
      await approve(service, r);
      const { prune } = await check(service, r);
      const review = await service.request<{ workbenchToken: string }>("reviewWorkbench", { action: "remote-prune", planId: prune!.planId!, count: 2 }, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
      expect(review.state).toBe("succeeded");
      const before = refs(f);
      gitRun(f.h, f.repo, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "later"]);
      const remotesOf = (text: string) => text.split("\n").filter((line) => line.includes("refs/remotes/"));
      const response = await service.response<{ reason?: string }>(service.send("runWorkbench", { workbenchToken: review.result!.workbenchToken, start: true }, { repositoryId: r.repositoryId }));
      expect({ state: response.state, code: response.code, reason: response.result?.reason }).toEqual({ state: "failed", code: "STALE_REVIEW", reason: undefined });
      expect(remotesOf(refs(f))).toEqual(remotesOf(before));
      const again = await check(service, r);
      expect((await apply(service, r, again.prune!.planId!, 2)).state).toBe("succeeded");
    });
  }, TIMEOUT_MS);

  // Control mutation: drop the `remote-prune` entry of FACT_REFUSALS. The run then gives STALE_REVIEW prune-stale.
  caseTest("T017", "spec FR-013: a merge that starts after the review refuses the run with OPERATION_IN_PROGRESS; the refs stay", SHELL, async () => {
    const f = fixture("t017-merge");
    await withSync("t017-merge", async (service) => {
      const r = await register(service, f.repo);
      await approve(service, r);
      const { prune } = await check(service, r);
      const review = await service.request<{ workbenchToken: string }>("reviewWorkbench", { action: "remote-prune", planId: prune!.planId!, count: 2 }, { repositoryId: r.repositoryId, repositoryGeneration: await generation(service, r) });
      expect(review.state).toBe("succeeded");
      const head = gitOut(f.h, f.repo, ["rev-parse", "HEAD"]).trim();
      f.h.write(`${f.repo}/.git/MERGE_HEAD`, `${head}\n`);
      const before = refs(f);
      const response = await service.response(service.send("runWorkbench", { workbenchToken: review.result!.workbenchToken, start: true }, { repositoryId: r.repositoryId }));
      expect({ state: response.state, code: response.code }).toEqual({ state: "failed", code: "OPERATION_IN_PROGRESS" });
      expect(refs(f)).toBe(before);
    });
  }, TIMEOUT_MS);

  // The service closes the first repository when the second one opens, so the plan of the other repository comes from `prunePlan`. Its refs exist here too.
  // Control mutation: drop the `repositoryId` check of the `remote-prune` observation.
  caseTest("T017", "a plan of another repository gives UNKNOWN_TARGET and deletes nothing, and the plan stays", SHELL, async () => {
    const f = fixture("t017-other");
    await withSync("t017-other", async (service) => {
      const r = await register(service, f.repo);
      await approve(service, r);
      const other = crypto.randomUUID();
      const before = refs(f);
      const lines = ["b1", "b2"].map((b) => ({ flag: "-", oldObjectId: gitOut(f.h, f.repo, ["rev-parse", `refs/remotes/origin/${b}`]).trim(), ref: `refs/remotes/origin/${b}` }));
      const plan = prunePlan({ repositoryId: other }, "origin", lines);
      if (plan.state !== "ready") throw new Error(`plan ${plan.state}`);
      try {
        expect(await apply(service, r, plan.planId, 2)).toEqual({ state: "failed", code: "UNKNOWN_TARGET", result: { reason: "absent" } });
        expect({ refs: refs(f), plans: heldPlans(other) }).toEqual({ refs: before, plans: 1 });
      } finally {
        releasePlans(other);
      }
    });
  }, TIMEOUT_MS);

  caseTest("T017", "contract Δ3: a plan expires when its repository closes", SHELL, async () => {
    const f = fixture("t017-release");
    const linked = `${f.h.root}/linked`;
    gitRun(f.h, f.repo, ["worktree", "add", "-q", "-b", "side", "--", linked]);
    await withSync("t017-release", async (service) => {
      const r = await register(service, f.repo);
      await approve(service, r);
      expect((await check(service, r)).prune).toMatchObject({ state: "ready", count: 2 });
      expect(heldPlans(r.repositoryId)).toBe(1);
      // Contract §6: a workspace of the same common identity replaces and releases the first one, at once or when its mutation slot frees.
      await register(service, linked);
      await until(() => heldPlans(r.repositoryId) === 0, "released plan");
    });
  }, TIMEOUT_MS);

  caseTest("T045", "FR-021: a candidate deleted outside Arbareto before the run gives prune-stale with 0 deleted; the other candidate stays", SHELL, async () => {
    const f = fixture("t045-outside");
    await withSync("t045-outside", async (service) => {
      const r = await register(service, f.repo);
      await approve(service, r);
      const { prune } = await check(service, r);
      gitRun(f.h, f.repo, ["update-ref", "-d", "refs/remotes/origin/b1"]);
      const before = refs(f);
      const stale = await apply(service, r, prune!.planId!, 2);
      expect({ state: stale.state, code: stale.code, deleted: stale.result?.deleted, reason: stale.result?.reason }).toEqual({ state: "failed", code: "STALE_REVIEW", deleted: 0, reason: "prune-stale" });
      expect(refs(f)).toBe(before);
    });
  }, TIMEOUT_MS);

  // refs/files-backend.c `files_transaction_finish` unlinks the loose refs one by one and stops at the first failure.
  // Control mutation: count 0 deletions after each nonzero exit.
  caseTest("T045", "FR-021: another program holds the loose ref b2, so Git deletes b1 and exits 128; the result counts 1 deleted and gives no prune-stale", [...SHELL, "windows-path-rules"], async () => {
    const f = fixture("t045-partial");
    // The clone writes packed refs. Only a loose ref needs an unlink of its own file.
    for (const b of ["b1", "b2"]) {
      const oid = gitOut(f.h, f.repo, ["rev-parse", `refs/remotes/origin/${b}`]).trim();
      gitRun(f.h, f.repo, ["update-ref", "-d", `refs/remotes/origin/${b}`]);
      gitRun(f.h, f.repo, ["update-ref", `refs/remotes/origin/${b}`, oid]);
    }
    await withSync("t045-partial", async (service) => {
      const r = await register(service, f.repo);
      await approve(service, r);
      const { prune } = await check(service, r);
      // FILE_SHARE_READ and FILE_SHARE_WRITE, without FILE_SHARE_DELETE.
      const held = holdFile(`${f.repo}/.git/refs/remotes/origin/b2`, 3);
      try {
        const partial = await apply(service, r, prune!.planId!, 2);
        expect(refs(f)).not.toContain("refs/remotes/origin/b1 ");
        expect(refs(f)).toContain("refs/remotes/origin/b2 ");
        expect({ state: partial.state, code: partial.code, deleted: partial.result?.deleted, reason: partial.result?.reason }).toEqual({ state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", deleted: 1, reason: undefined });
      } finally {
        held.close();
      }
    });
  }, TIMEOUT_MS);
});
