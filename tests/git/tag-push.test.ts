// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T016: `reviewSync` and `sync` with `push-tag` (plan.md D3, data-model §1 and §2, research.md R3 and R8, spec FR-010 to FR-017).
// The oracle is Git's own one-refspec push on a copy with its own copy of the remote.

import { expect } from "bun:test";
import { CANCELED_PUSH_TEXT } from "../../src/git-service/sync";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { buildBase, copyOf, hidesPushCredentials, isPush, logHook, NETWORK_LIMITS, outcome, phasesOf, stateOf, SUCCEEDED, type Base, type Copy } from "./remote-delete-harness";
import { gitOut, gitRun, refMap, revParse } from "./remote-fixtures";
import { caseTest } from "./service-harness";
import { callsFrom, refusalOf, register, remoteCalls, reviewed, reviewSync, sendSync, sync, TIMEOUT_MS, until, withSync, type SyncResult } from "./sync-harness";

for (const module of ["tag-sync", "sync", "sync-review", "sync-commands"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T016";
const SHELL = ["shell-double"] as const;
const PUSH_ARGS = (remote: string, oid: string, ref: string) => ["--no-lazy-fetch", "push", "--porcelain", "--progress", "--no-recurse-submodules", "--no-follow-tags", "--", remote, `${oid}^{object}:${ref}`];

let base: Base | null = null;
// A copy with `vA` (annotated, on `origin/feature`), `vOld` (annotated, on `main`), and `v1` (lightweight, on `main`). The remote holds no tag.
// `push.followTags` is on, so a push without `--no-follow-tags` would also send `vOld` (git-push(1) `--follow-tags`).
function own(): Copy {
  const c = copyOf((base ??= buildBase("t016-base")));
  gitRun(c.h, c.repo, ["tag", "-a", "-m", "annotated", "vA", "refs/remotes/origin/feature"]);
  gitRun(c.h, c.repo, ["tag", "-a", "-m", "old", "vOld", "main"]);
  gitRun(c.h, c.repo, ["tag", "v1", "main"]);
  gitRun(c.h, c.repo, ["config", "push.followTags", "true"]);
  return c;
}

const tagOf = (c: Copy, name: string, type: string, commit: string, subject: string) => ({ ref: `refs/tags/${name}`, oid: revParse(c.h, c.repo, `refs/tags/${name}`), type, commit: revParse(c.h, c.repo, commit), subject });
const destination = (c: Copy, ref: string) => ({ remote: "origin", ref, trackingRef: null, url: c.origin, setUpstream: false, upstreamRebase: false, source: "panel" });
const payloadOf = (name: string, remote?: string) => ({ action: "push-tag", ref: `refs/tags/${name}`, ...(remote === undefined ? {} : { remote }) });

describeGit("one-tag push (017 T016)", () => {
  caseTest(TASK, "FR-010 and FR-011: Push sends only refs/tags/vA with --no-follow-tags; pushed, then already on the remote; equal to Git's own push on a copy", SHELL, async () => {
    const a = own();
    const b = own();
    const ref = "refs/tags/vA";
    const before = stateOf(a);
    await withSync("t016-push", async (service) => {
      const r = await register(service, a.repo);
      const review = await reviewed(service, r, payloadOf("vA", "origin"));
      expect(review.plan as object).toEqual({ remotes: ["origin"], destination: destination(a, ref), tag: tagOf(a, "vA", "tag", "refs/remotes/origin/feature", "feature") });
      const from = service.runner.calls.length;
      const requestId = sendSync(service, r, review.syncReviewToken);
      const response = await service.response<SyncResult>(requestId);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(response.result).toEqual({ action: "push-tag", push: { status: "created", oldObjectId: null, newObjectId: null, reasonText: null, lease: false, upstreamWritten: false, upstreamNotSet: false, outputTail: expect.any(String) } });
      expect(remoteCalls(service, from).map((c) => [c.arguments, c.environmentPolicy, c.limits])).toEqual([[PUSH_ARGS("origin", revParse(a.h, a.repo, ref), ref), "remote", NETWORK_LIMITS]]);
      expect(phasesOf(service, requestId)).toContain("sync-push");
      // Spec FR-014: flag `=` gives "already on the remote".
      const again = await sync(service, r, (await reviewed(service, r, payloadOf("vA", "origin"))).syncReviewToken);
      expect({ ...outcome(again), status: again.result!.push!.status }).toEqual({ ...SUCCEEDED, status: "up-to-date" });
    });
    gitRun(b.h, b.repo, ["push", "-q", "--no-follow-tags", "--", "origin", `${ref}:${ref}`]);
    const after = stateOf(a);
    expect({ refs: after.refs, remote: after.remote, head: after.head, config: after.config }).toEqual({ ...stateOf(b), config: before.config });
    expect(Object.keys(after.remote).filter((k) => k.startsWith("refs/tags/"))).toEqual([ref]);
    expect(after.refs).toEqual(before.refs);
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-014: a remote tag that differs gives PUSH_REJECTED rejected with flag !; no force, and the remote tag stays", SHELL, async () => {
    const a = own();
    gitRun(a.h, a.origin, ["update-ref", "refs/tags/v1", revParse(a.h, a.origin, "refs/heads/feature")]);
    const before = stateOf(a);
    await withSync("t016-differs", async (service) => {
      const r = await register(service, a.repo);
      const from = service.runner.calls.length;
      const response = await sync(service, r, (await reviewed(service, r, payloadOf("v1", "origin"))).syncReviewToken);
      expect(outcome(response)).toEqual({ state: "failed", code: "PUSH_REJECTED" });
      expect({ status: response.result!.push!.status, reason: response.result!.reason }).toEqual({ status: "rejected", reason: "rejected" });
      expect(remoteCalls(service, from).map((c) => c.arguments)).toEqual([PUSH_ARGS("origin", revParse(a.h, a.repo, "refs/tags/v1"), "refs/tags/v1")]);
    });
    expect(stateOf(a)).toEqual(before);
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-012 and research.md R8: the review without a remote gives the remote choice and no token; the upstream remote, the single remote, or none is preselected", SHELL, async () => {
    const a = own();
    const before = stateOf(a);
    await withSync("t016-choice", async (service) => {
      const r = await register(service, a.repo);
      const from = service.runner.calls.length;
      const tag = tagOf(a, "v1", "commit", "main", "base");
      const open = async () => {
        const response = await reviewSync(service, r, payloadOf("v1"));
        expect(outcome(response)).toEqual(SUCCEEDED);
        expect(response.result!.syncReviewToken).toBeUndefined();
        return response.result!.plan as object;
      };
      expect(await open()).toEqual({ remotes: ["origin"], tag, remoteChoice: { remotes: ["origin"], preselected: "origin" } });
      gitRun(a.h, a.repo, ["remote", "add", "backup", `${a.h.root}/absent.git`]);
      // `main` tracks `origin/main`.
      expect(await open()).toEqual({ remotes: ["backup", "origin"], tag, remoteChoice: { remotes: ["backup", "origin"], preselected: "origin" } });
      gitRun(a.h, a.repo, ["checkout", "-q", "--detach"]);
      expect(await open()).toEqual({ remotes: ["backup", "origin"], tag, remoteChoice: { remotes: ["backup", "origin"], preselected: null } });
      // Contract Δ6: a remote that `git remote` does not list.
      expect(refusalOf(await reviewSync(service, r, payloadOf("v1", "other")))).toEqual({ state: "failed", code: "SYNC_UNAVAILABLE", result: { reason: "no-remote-choice" } });
      expect(remoteCalls(service, from)).toEqual([]);
    });
    // `stateOf` reads HEAD as a symref, and the case ends detached.
    expect(refMap(a.h, a.origin) as Record<string, string | undefined>).toEqual(before.remote);
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-013: a mirror remote and several push URLs refuse the review before any network use", SHELL, async () => {
    const cases: [string, (c: Copy) => void][] = [
      ["mirror", (c) => gitRun(c.h, c.repo, ["config", "remote.origin.mirror", "true"])],
      ["push-urls", (c) => (gitRun(c.h, c.repo, ["config", "--add", "remote.origin.pushurl", c.origin]), gitRun(c.h, c.repo, ["config", "--add", "remote.origin.pushurl", `${c.origin}/`]))],
    ];
    for (const [reason, setUp] of cases) {
      const a = own();
      setUp(a);
      const before = stateOf(a);
      await withSync(`t016-${reason}`, async (service) => {
        const r = await register(service, a.repo);
        const from = service.runner.calls.length;
        expect({ reason, ...refusalOf(await reviewSync(service, r, payloadOf("v1", "origin"))) }).toEqual({ reason, state: "failed", code: "SYNC_UNAVAILABLE", result: { reason } });
        expect(remoteCalls(service, from)).toEqual([]);
      });
      expect(stateOf(a)).toEqual(before);
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-017: a merge in progress refuses no tag push", SHELL, async () => {
    const a = own();
    gitRun(a.h, a.repo, ["merge", "-q", "--no-commit", "--no-ff", "refs/remotes/origin/feature"]);
    await withSync("t016-merging", async (service) => {
      const r = await register(service, a.repo);
      const review = await reviewed(service, r, payloadOf("v1", "origin"));
      expect(review.plan.operationState).toBe("merging");
      expect(outcome(await sync(service, r, review.syncReviewToken))).toEqual(SUCCEEDED);
    });
    expect(stateOf(a).remote["refs/tags/v1"]).toBe(revParse(a.h, a.repo, "main"));
  }, TIMEOUT_MS);

  caseTest(TASK, "plan.md D3: Cancel before the push starts gives CANCELED with the fetch notice; the remote stays", SHELL, async () => {
    const a = own();
    const before = stateOf(a);
    await withSync("t016-cancel", async (service) => {
      const r = await register(service, a.repo);
      const review = await reviewed(service, r, payloadOf("vA", "origin"));
      const release = service.runner.holdStart(isPush);
      const requestId = sendSync(service, r, review.syncReviewToken);
      try {
        await until(() => service.runner.calls.some(isPush), "held push");
        await service.cancel(await service.operationId(requestId));
      } finally {
        release();
      }
      const response = await service.response<{ remedy?: unknown }>(requestId);
      expect(outcome(response)).toEqual({ state: "canceled", code: "CANCELED" });
      expect(response.result!.remedy).toEqual({ text: CANCELED_PUSH_TEXT, command: null });
      expect(callsFrom(service).find(isPush)!.exit?.exitCode ?? null).toBeNull();
    });
    expect(stateOf(a)).toEqual(before);
  }, TIMEOUT_MS);

  caseTest(TASK, "T056: a tag that moves between the run check and the push sends the reviewed object ID, not the new one", SHELL, async () => {
    for (const name of ["v1", "vA"]) {
      const a = own();
      const ref = `refs/tags/${name}`;
      const bound = revParse(a.h, a.repo, ref);
      const moved = revParse(a.h, a.repo, "refs/tags/vOld");
      await withSync(`t056-${name}`, async (service) => {
        const r = await register(service, a.repo);
        const review = await reviewed(service, r, payloadOf(name, "origin"));
        const release = service.runner.holdStart(isPush);
        const requestId = sendSync(service, r, review.syncReviewToken);
        try {
          await until(() => service.runner.calls.some(isPush), "held push");
          gitRun(a.h, a.repo, ["update-ref", ref, moved]);
        } finally {
          release();
        }
        const response = await service.response<SyncResult>(requestId);
        expect({ name, remote: stateOf(a).remote[ref] }).toEqual({ name, remote: bound });
        // The fresh reads see the external move of the local tag.
        expect({ ...outcome(response), status: response.result!.push!.status }).toEqual({ state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS", status: "created" });
      });
    }
  }, TIMEOUT_MS);

  // Git matches a push source against ref names before object IDs, so `<oid>` alone sends the ref with that name.
  caseTest(TASK, "T056: a branch or a tag named like the reviewed object ID never replaces the pushed object; a tag object stays a tag object", SHELL, async () => {
    const a = own();
    gitRun(a.h, a.repo, ["tag", "-a", "-m", "nested", "vNested", "vA"]);
    const other = revParse(a.h, a.repo, "refs/tags/vOld");
    await withSync("t056-hex", async (service) => {
      const r = await register(service, a.repo);
      for (const under of ["refs/heads", "refs/tags"]) {
        for (const [name, type] of [["v1", "commit"], ["vA", "tag"], ["vNested", "tag"]] as const) {
          const ref = `refs/tags/${name}`;
          const bound = revParse(a.h, a.repo, ref);
          const hex = `${under}/${bound}`;
          gitRun(a.h, a.repo, ["update-ref", hex, under === "refs/heads" ? `${other}^{commit}` : other]);
          const response = await sync(service, r, (await reviewed(service, r, payloadOf(name, "origin"))).syncReviewToken);
          const remote = stateOf(a).remote[ref]!;
          expect({ hex, ...outcome(response), remote, type: gitOut(a.h, a.origin, ["cat-file", "-t", remote]).trim() }).toEqual({ hex, ...SUCCEEDED, remote: bound, type });
          gitRun(a.h, a.repo, ["update-ref", "-d", hex]);
          gitRun(a.h, a.origin, ["update-ref", "-d", ref]);
        }
      }
    });
  }, TIMEOUT_MS);

  // Spec FR-015: git-push(1) runs the pre-push hook (githooks(5)), so the tag push waits for the `sync` approval.
  caseTest(TASK, "FR-015: the pre-push hook of a tag push runs only after sync approval and gets the tag line; before it the review refuses with TRUST_REQUIRED, contacts no remote, and the hook log stays empty", SHELL, async () => {
    const a = own();
    const log = `${a.h.root}/t016-pre-push.log`;
    logHook(a, "pre-push", log);
    const ref = "refs/tags/vA";
    const before = stateOf(a);
    await withSync("t016-hook", async (service) => {
      const r = await register(service, a.repo);
      const from = service.runner.calls.length;
      expect(outcome(await reviewSync(service, r, payloadOf("vA", "origin")))).toEqual({ state: "failed", code: "TRUST_REQUIRED" });
      expect(remoteCalls(service, from)).toEqual([]);
      expect(a.h.read(log)).toBeNull();
      expect(stateOf(a)).toEqual(before);
      expect((await service.readTrust(r.repositoryId)).result!.approvalRequired.sync).toBe(true);
      expect((await service.approveTrust(r.repositoryId)).state).toBe("succeeded");
      expect(outcome(await sync(service, r, (await reviewed(service, r, payloadOf("vA", "origin"))).syncReviewToken))).toEqual(SUCCEEDED);
    });
    const tip = revParse(a.h, a.repo, ref);
    expect(a.h.read(log)!.toString("utf8")).toBe(`${tip}^{object} ${tip} ${ref} ${"0".repeat(tip.length)}\nrun\n`);
  }, TIMEOUT_MS);

  // git-push(1): `remote.<name>.push` gives the refspecs of a push without a refspec. So the explicit refspec must decide alone.
  caseTest(TASK, "FR-011: with remote.origin.push for branches and tags, Push sends only refs/tags/v1 to refs/tags/v1; equal to Git's own push on a copy", SHELL, async () => {
    const a = own();
    const b = own();
    for (const c of [a, b]) {
      gitRun(c.h, c.repo, ["branch", "extra", "main"]);
      for (const refspec of ["refs/heads/*:refs/heads/*", "refs/tags/*:refs/tags/mapped/*"]) gitRun(c.h, c.repo, ["config", "--add", "remote.origin.push", refspec]);
    }
    const ref = "refs/tags/v1";
    const before = stateOf(a);
    await withSync("t016-remote-push", async (service) => {
      const r = await register(service, a.repo);
      expect(outcome(await sync(service, r, (await reviewed(service, r, payloadOf("v1", "origin"))).syncReviewToken))).toEqual(SUCCEEDED);
    });
    gitRun(b.h, b.repo, ["push", "-q", "--no-follow-tags", "--", "origin", `${ref}:${ref}`]);
    expect(stateOf(a).remote).toEqual(stateOf(b).remote);
    expect(stateOf(a)).toEqual({ ...before, remote: { ...before.remote, [ref]: before.refs[ref] } });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-013: a remote helper URL and remote.origin.vcs refuse the approved review with remote-helper before any network use", SHELL, async () => {
    const cases: [string, (c: Copy) => string[]][] = [
      ["foo:: URL", (c) => ["remote.origin.url", `foo::${c.origin}`]],
      ["remote.origin.vcs", () => ["remote.origin.vcs", "arbareto-none"]],
    ];
    for (const [name, entry] of cases) {
      const a = own();
      gitRun(a.h, a.repo, ["config", ...entry(a)]);
      const before = stateOf(a);
      await withSync("t016-helper", async (service) => {
        const r = await register(service, a.repo);
        expect((await service.approveTrust(r.repositoryId)).state).toBe("succeeded");
        const from = service.runner.calls.length;
        expect({ name, ...refusalOf(await reviewSync(service, r, payloadOf("v1", "origin"))) }).toEqual({ name, state: "failed", code: "SYNC_UNAVAILABLE", result: { reason: "remote-helper" } });
        expect(remoteCalls(service, from)).toEqual([]);
      });
      expect(stateOf(a)).toEqual(before);
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-017: while another tag push runs, a second tag push gives BUSY and starts no push; the first push ends", SHELL, async () => {
    const a = own();
    await withSync("t016-busy", async (service) => {
      const r = await register(service, a.repo);
      const first = await reviewed(service, r, payloadOf("vA", "origin"));
      const second = await reviewed(service, r, payloadOf("v1", "origin"));
      const release = service.runner.holdStart(isPush);
      const requestId = sendSync(service, r, first.syncReviewToken);
      try {
        await until(() => service.runner.calls.some(isPush), "held push");
        expect(outcome(await sync(service, r, second.syncReviewToken))).toEqual({ state: "rejected", code: "BUSY" });
      } finally {
        release();
      }
      expect(outcome(await service.response(requestId))).toEqual(SUCCEEDED);
      expect(callsFrom(service).filter(isPush)).toHaveLength(1);
    });
    expect(Object.keys(stateOf(a).remote).filter((k) => k.startsWith("refs/tags/"))).toEqual(["refs/tags/vA"]);
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-076: a push URL with a user and a password never shows in the plan, the result, the progress, the log, or a command record", SHELL, () => hidesPushCredentials(own(), "t016-credentials", payloadOf("vA", "origin")), TIMEOUT_MS);
});
