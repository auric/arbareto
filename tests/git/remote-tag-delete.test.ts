// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T022: `reviewSync` and `sync` with `delete-remote-tag` (plan.md D4, research.md R3, spec FR-020 to FR-024).
// The oracle is Git's own lease delete on a copy with its own copy of the remote.

import { expect } from "bun:test";
import { CANCELED_PUSH_TEXT } from "../../src/git-service/sync";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { buildBase, copyOf, DELETE_ARGS, fileUrl, gitDelete, hidesPushCredentials, isLsRemote, isPush, logHook, LS_REMOTE_ARGS, NETWORK_LIMITS, outcome, stateOf, SUCCEEDED, type Base, type Copy } from "./remote-delete-harness";
import { gitRun, revParse } from "./remote-fixtures";
import { caseTest } from "./service-harness";
import { callsFrom, refusalOf, register, remoteCalls, reviewed, reviewSync, sendSync, sync, TIMEOUT_MS, until, withSync, type SyncResult } from "./sync-harness";

for (const module of ["tag-sync", "sync", "sync-review", "sync-commands"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T022";
const SHELL = ["shell-double"] as const;

let base: Base | null = null;
// A copy whose remote holds `vA` (annotated, on `feature`) and `v1` (lightweight, on `main`), equal to the local tags.
function own(): Copy {
  const c = copyOf((base ??= buildBase("t022-base")));
  gitRun(c.h, c.repo, ["tag", "-a", "-m", "annotated", "vA", "refs/remotes/origin/feature"]);
  gitRun(c.h, c.repo, ["tag", "v1", "main"]);
  gitRun(c.h, c.repo, ["push", "-q", "--no-follow-tags", "--", "origin", "refs/tags/vA:refs/tags/vA", "refs/tags/v1:refs/tags/v1"]);
  return c;
}

const payloadOf = (name: string) => ({ action: "delete-remote-tag", ref: `refs/tags/${name}`, remote: "origin" });

describeGit("remote tag delete (017 T022)", () => {
  caseTest(TASK, "FR-021 and FR-023: the delete of a lightweight and an annotated tag leases on the local object ID, equals Git's own lease delete on a copy, and changes no local ref", SHELL, async () => {
    for (const [name, type, commit, subject] of [["v1", "commit", "main", "base"], ["vA", "tag", "refs/remotes/origin/feature", "feature"]] as const) {
      const a = own();
      const b = own();
      const ref = `refs/tags/${name}`;
      const local = revParse(a.h, a.repo, ref);
      const before = stateOf(a);
      await withSync(`t022-delete-${name}`, async (service) => {
        const r = await register(service, a.repo);
        const review = await reviewed(service, r, payloadOf(name));
        expect(review.plan as object).toEqual({
          remotes: ["origin"],
          destination: { remote: "origin", ref, trackingRef: null, url: a.origin, setUpstream: false, upstreamRebase: false, source: "panel" },
          tag: { ref, oid: local, type, commit: revParse(a.h, a.repo, commit), subject },
        });
        const from = service.runner.calls.length;
        const response = await sync(service, r, review.syncReviewToken);
        expect({ name, ...outcome(response) }).toEqual({ name, ...SUCCEEDED });
        expect(response.result).toEqual({ action: "delete-remote-tag", push: { status: "deleted", oldObjectId: null, newObjectId: null, reasonText: null, lease: true, upstreamWritten: false, upstreamNotSet: false, outputTail: expect.any(String) } });
        expect(remoteCalls(service, from).map((c) => [c.arguments, c.environmentPolicy, c.limits])).toEqual([[DELETE_ARGS("origin", ref, local), "remote", NETWORK_LIMITS]]);
      });
      expect(gitDelete(b, ref, local)).toBe(0);
      const after = stateOf(a);
      expect({ name, refs: after.refs, remote: after.remote, head: after.head }).toEqual({ name, refs: stateOf(b).refs, remote: stateOf(b).remote, head: stateOf(b).head });
      expect({ name, refs: after.refs, config: after.config }).toEqual({ name, refs: before.refs, config: before.config });
      expect(after.remote[ref]).toBeUndefined();
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-022: a remote tag that differs gives remote-tag-differs and an absent one gives remote-tag-absent after one ls-remote check; the remote stays", SHELL, async () => {
    for (const reason of ["remote-tag-differs", "remote-tag-absent"] as const) {
      const a = own();
      const b = own();
      for (const c of [a, b]) {
        if (reason === "remote-tag-absent") gitRun(c.h, c.origin, ["update-ref", "-d", "refs/tags/vA"]);
        else gitRun(c.h, c.origin, ["update-ref", "refs/tags/vA", revParse(c.h, c.origin, "refs/heads/keep")]);
      }
      const local = revParse(a.h, a.repo, "refs/tags/vA");
      const before = stateOf(a);
      await withSync(`t022-${reason}`, async (service) => {
        const r = await register(service, a.repo);
        const review = await reviewed(service, r, payloadOf("vA"));
        const from = service.runner.calls.length;
        const response = await sync(service, r, review.syncReviewToken);
        expect({ reason, ...outcome(response) }).toEqual({ reason, state: "failed", code: "PUSH_REJECTED" });
        expect({ status: response.result!.push!.status, reason: response.result!.reason }).toEqual({ status: "rejected", reason });
        expect(remoteCalls(service, from).map((c) => c.arguments)).toEqual([DELETE_ARGS("origin", "refs/tags/vA", local), LS_REMOTE_ARGS("origin", "refs/tags/vA")]);
      });
      expect(gitDelete(b, "refs/tags/vA", local)).toBe(1);
      expect({ reason, state: stateOf(a) }).toEqual({ reason, state: before });
      expect(stateOf(a).remote).toEqual(stateOf(b).remote);
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-022 and 011 FR-012: with a pushurl in other bytes than the URL, a refused delete gives rejected and runs no check", SHELL, async () => {
    const a = own();
    gitRun(a.h, a.origin, ["update-ref", "-d", "refs/tags/vA"]);
    gitRun(a.h, a.repo, ["config", "remote.origin.pushurl", fileUrl(a.origin)]);
    const before = stateOf(a);
    await withSync("t022-pushurl", async (service) => {
      const r = await register(service, a.repo);
      const from = service.runner.calls.length;
      const response = await sync(service, r, (await reviewed(service, r, payloadOf("vA"))).syncReviewToken);
      expect({ ...outcome(response), reason: response.result!.reason }).toEqual({ state: "failed", code: "PUSH_REJECTED", reason: "rejected" });
      expect(callsFrom(service, from).filter(isLsRemote)).toEqual([]);
    });
    expect(stateOf(a)).toEqual(before);
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-023: a fetch refspec that maps the remote tag to a local ref refuses the review with tag-fetch-refspec; Git's own delete removes that local tag", SHELL, async () => {
    const a = own();
    const b = own();
    for (const c of [a, b]) gitRun(c.h, c.repo, ["config", "--add", "remote.origin.fetch", "+refs/tags/*:refs/tags/*"]);
    const before = stateOf(a);
    await withSync("t022-tag-refspec", async (service) => {
      const r = await register(service, a.repo);
      const from = service.runner.calls.length;
      expect(refusalOf(await reviewSync(service, r, payloadOf("v1")))).toEqual({ state: "failed", code: "SYNC_UNAVAILABLE", result: { reason: "tag-fetch-refspec" } });
      expect(remoteCalls(service, from)).toEqual([]);
    });
    expect(stateOf(a)).toEqual(before);
    // The oracle: transport.c updates the mapped local ref, so the local tag goes with the remote tag.
    expect(gitDelete(b, "refs/tags/v1", revParse(b.h, b.repo, "refs/tags/v1"))).toBe(0);
    expect(stateOf(b).refs["refs/tags/v1"]).toBeUndefined();
  }, TIMEOUT_MS);

  // Spec FR-024: git-push(1) runs the pre-push hook for a delete too, with `(delete)` as the local ref (githooks(5)). So the delete waits for the `sync` approval.
  caseTest(TASK, "FR-024: the pre-push hook of a remote tag delete runs only after sync approval and gets the (delete) line; before it the review refuses with TRUST_REQUIRED, contacts no remote, and the hook log stays empty", SHELL, async () => {
    const a = own();
    const log = `${a.h.root}/t022-pre-push.log`;
    logHook(a, "pre-push", log);
    const ref = "refs/tags/v1";
    const tip = revParse(a.h, a.repo, ref);
    const before = stateOf(a);
    await withSync("t022-hook", async (service) => {
      const r = await register(service, a.repo);
      const from = service.runner.calls.length;
      expect(outcome(await reviewSync(service, r, payloadOf("v1")))).toEqual({ state: "failed", code: "TRUST_REQUIRED" });
      expect(remoteCalls(service, from)).toEqual([]);
      expect(a.h.read(log)).toBeNull();
      expect(stateOf(a)).toEqual(before);
      expect((await service.readTrust(r.repositoryId)).result!.approvalRequired.sync).toBe(true);
      expect((await service.approveTrust(r.repositoryId)).state).toBe("succeeded");
      expect(outcome(await sync(service, r, (await reviewed(service, r, payloadOf("v1"))).syncReviewToken))).toEqual(SUCCEEDED);
    });
    expect(a.h.read(log)!.toString("utf8")).toBe(`(delete) ${"0".repeat(tip.length)} ${ref} ${tip}\nrun\n`);
  }, TIMEOUT_MS);

  caseTest(TASK, "plan.md D4: Cancel before the delete starts gives CANCELED with the fetch notice, runs no check, and changes no ref", SHELL, async () => {
    const a = own();
    const before = stateOf(a);
    await withSync("t022-cancel", async (service) => {
      const r = await register(service, a.repo);
      const review = await reviewed(service, r, payloadOf("vA"));
      const release = service.runner.holdStart(isPush);
      const requestId = sendSync(service, r, review.syncReviewToken);
      try {
        await until(() => service.runner.calls.some(isPush), "held push");
        await service.cancel(await service.operationId(requestId));
      } finally {
        release();
      }
      const response = await service.response<SyncResult>(requestId);
      expect(outcome(response)).toEqual({ state: "canceled", code: "CANCELED" });
      expect(response.result!.remedy).toEqual({ text: CANCELED_PUSH_TEXT, command: null });
      expect(callsFrom(service).find(isPush)!.exit?.exitCode ?? null).toBeNull();
      expect(callsFrom(service).filter(isLsRemote)).toEqual([]);
    });
    expect(stateOf(a)).toEqual(before);
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-076: a push URL with a user and a password never shows in the plan, the result, the progress, the log, or a command record", SHELL, () => hidesPushCredentials(own(), "t022-credentials", payloadOf("vA")), TIMEOUT_MS);
});
