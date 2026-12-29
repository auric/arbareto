// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T017: stale reviews, the test seam between the run's observe and Git's start (research.md P6), and plan removal (plan.md D5).

import { describe, expect } from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import type { CallMatch } from "./bun-runner";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { barrier, git, gitText, putHook, readOk, repoState, until, withService } from "./hunk-harness";
import { reviewRebase, sendRun, startRebase, twin, type Row } from "./rebase-oracle";
import { caseTest, deadlineAfterExit, type Service } from "./service-harness";

for (const module of ["interactive-rebase", "rebase-state", "workbench-review"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);

useFixtureRoot();

const TASK = "T017";
const SHELL = ["shell-double"] as const;
const TIMEOUT_MS = 180_000;
const THREE = ["a", "b", "c"].map((n) => ({ file: `${n}.txt`, text: `${n}\n`, message: `${n}\n` }));

describe("interactive-rebase stale facts", () => {
  caseTest(TASK, "a digest of an older range gives STALE_REVIEW range-changed", SHELL, () =>
    withService({ name: "f023-stale" }, async (service) => {
      const t = twin("stale", THREE);
      const [a, b, c] = t.ids as [string, string, string];
      const rows: Row[] = [{ oid: b, action: "pick" }, { oid: a, action: "pick" }, { oid: c, action: "pick" }];
      const { review } = await startRebase(service, t.app, t.base, rows, [], { digest: "0".repeat(64) });
      expect({ state: review.state, code: review.code, result: review.result }).toEqual({ state: "failed", code: "STALE_REVIEW", result: { reason: "range-changed" } });
    }),
    TIMEOUT_MS,
  );

  // Plan.md D4: the run observes D2 again and compares it with the bound facts before any Git process.
  caseTest(TASK, "a HEAD change between the review and the run gives range-changed before any rebase process", SHELL, () =>
    withService({ name: "f023-run-observe" }, async (service) => {
      const t = twin("run-observe", THREE);
      const { repositoryId, review } = await reviewRebase(service, t.app, t.base, REORDER(t.ids));
      expect(review.state).toBe("succeeded");
      git(t.app, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "outside"]);
      const from = service.runner.calls.length;
      const run = await service.response(sendRun(service, repositoryId, review));
      expect({ state: run.state, code: run.code, result: run.result }).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "interactive-rebase", reason: "range-changed" } });
      expect(service.runner.calls.slice(from).some((call) => call.arguments.includes("rebase"))).toBe(false);
      expect(gitText(t.app, ["log", "--format=%s", "-2"]).trim().split("\n")).toEqual(["outside", "c"]);
    }),
    TIMEOUT_MS,
  );

  let seamRepo = "";
  caseTest(TASK, "a HEAD change at the seam gives the program `stale` result, range-changed, and no change by Git", SHELL, () =>
    withService({ name: "f023-seam", rebaseCheckpoint: () => void git(seamRepo, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "outside"]) }, async (service) => {
      const t = twin("seam", THREE);
      seamRepo = t.app;
      const [a, b, c] = t.ids as [string, string, string];
      const started = await startRebase(service, t.app, t.base, [{ oid: b, action: "pick" }, { oid: a, action: "pick" }, { oid: c, action: "pick" }]);
      expect(started.run).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "interactive-rebase", reason: "range-changed" } });
      expect(gitText(t.app, ["log", "--format=%s", "-2"]).trim().split("\n")).toEqual(["outside", "c"]);
      expect(existsSync(join(t.app, ".git", "rebase-merge"))).toBe(false);
      expect(readdirSync(service.runner.rebasePlans)).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a result file that the service cannot read gives an unknown outcome and keeps the plan", SHELL, () =>
    withService({ name: "f023-result" }, async (service) => {
      const t = twin("result", THREE);
      const tip = gitText(t.app, ["rev-parse", "HEAD"]).trim();
      putHook(t.app, "post-rewrite", 'rm -f "$ARBARETO_REBASE_PLAN/result"; mkdir "$ARBARETO_REBASE_PLAN/result"');
      const { run } = await startRebase(service, t.app, t.base, REORDER(t.ids));
      expect(run as unknown).toEqual({ state: "unknown", code: "STATE_UNKNOWN", result: { action: "interactive-rebase" } });
      expect(gitText(t.app, ["rev-parse", "HEAD"]).trim()).not.toBe(tip);
      expect(readdirSync(service.runner.rebasePlans).length).toBe(1);
    }),
    TIMEOUT_MS,
  );

  const name = "f023-sweep";
  const leftover = crypto.randomUUID();
  caseTest(TASK, "service start removes a plan without its marker and keeps other names", SHELL, async () => {
    const plans = join(fixtureDir(name), "launch", "rebase-plans");
    mkdirSync(join(plans, leftover), { recursive: true });
    mkdirSync(join(plans, "keep-me"), { recursive: true });
    writeFileSync(join(plans, leftover, "meta.json"), JSON.stringify({ planId: leftover, gitDirectory: join(fixtureDir(name), "ended", ".git") }));
    mkdirSync(join(fixtureDir(name), "ended", ".git"), { recursive: true });
    await withService({ name }, async (service) => {
      await until(() => !existsSync(join(service.runner.rebasePlans, leftover)), "plan sweep");
      expect(readdirSync(service.runner.rebasePlans)).toEqual(["keep-me"]);
    });
  }, TIMEOUT_MS);
});

// SC-005 and FR-046: the facts that Git's own commands give, and the same facts from a fresh `readWorkspace`.
function gitFacts(repo: string) {
  const branch = gitText(repo, ["symbolic-ref", "-q", "HEAD"], { allowExit: [0, 1] }).trim();
  const oid = gitText(repo, ["rev-parse", "HEAD"]).trim();
  const rebasing = existsSync(gitText(repo, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-merge"]).trim());
  return { head: (branch === "" ? { state: "detached", oid } : { state: "branch", target: branch, oid }) as unknown, operationState: rebasing ? "rebasing" : "normal" };
}
async function freshFacts(service: Service, repositoryId: string) {
  const read = await readOk(service, repositoryId);
  return { head: read.head as unknown, operationState: read.operationState };
}
// SC-005: index entries, working files, and markers. Git's own Abort writes a new index file, so the raw index bytes are no fact here.
const content = (state: string | ReturnType<typeof repoState>) => {
  const { entries, files, markers } = typeof state === "string" ? repoState(state) : state;
  return { entries, files, markers };
};
const REORDER = (ids: string[]): Row[] => [{ oid: ids[1]!, action: "pick" }, { oid: ids[0]!, action: "pick" }, { oid: ids[2]!, action: "pick" }];

describe("interactive-rebase Cancel (FR-037, FR-046, SC-005)", () => {
  // The `before-git` checkpoint holds the run after the plan write and before Git starts.
  let planHold: { reached: () => void; go: Promise<void> } | null = null;
  caseTest(TASK, "Cancel in the plan step starts no Git rebase, removes the plan, and changes nothing", SHELL, () =>
    withService({ name: "f023-cancel-plan", rebaseCheckpoint: () => (planHold === null ? undefined : (planHold.reached(), planHold.go)) }, async (service) => {
      const t = twin("cancel-plan", THREE);
      const before = repoState(t.app);
      const tip = gitText(t.app, ["rev-parse", "HEAD"]).trim();
      const { repositoryId, review } = await reviewRebase(service, t.app, t.base, REORDER(t.ids));
      expect(review.state).toBe("succeeded");
      let reached = () => {};
      const at = new Promise<void>((resolve) => (reached = resolve));
      let go = () => {};
      planHold = { reached, go: new Promise<void>((resolve) => (go = resolve)) };
      const requestId = sendRun(service, repositoryId, review);
      try {
        await at;
        expect(readdirSync(service.runner.rebasePlans).length).toBe(1);
        await service.cancel(await service.operationId(requestId));
      } finally {
        go();
        planHold = null;
      }
      const response = await service.response<{ outcome?: string }>(requestId);
      expect({ state: response.state, outcome: response.result?.outcome }).toEqual({ state: "canceled", outcome: "not-started" });
      expect(service.runner.calls.some((call) => call.arguments.includes("rebase"))).toBe(false);
      expect(readdirSync(service.runner.rebasePlans)).toEqual([]);
      expect(gitText(t.app, ["rev-parse", "HEAD"]).trim()).toBe(tip);
      expect(repoState(t.app)).toEqual(before);
      expect(await freshFacts(service, repositoryId)).toEqual(gitFacts(t.app));
    }),
    TIMEOUT_MS,
  );

  // The first own step of the run resolves the `rebase-merge` path, before the plan write.
  for (const end of ["cancel", "deadline"] as const)
    caseTest("T063", `a ${end} in the first step of the run gives not-started, writes no plan, and changes nothing`, SHELL, () =>
      withService({ name: `f023-first-step-${end}` }, async (service) => {
        const t = twin(`first-step-${end}`, THREE);
        const before = repoState(t.app);
        const { repositoryId, review } = await reviewRebase(service, t.app, t.base, REORDER(t.ids));
        let sent = false;
        const isPath: CallMatch = (call) => sent && call.arguments.at(-2) === "--git-path" && call.arguments.at(-1) === "rebase-merge";
        let held = false;
        const release = end === "cancel" ? service.runner.holdStart((call) => isPath(call) && (held = true)) : deadlineAfterExit(service, isPath, () => sent);
        let response;
        try {
          sent = true;
          const requestId = sendRun(service, repositoryId, review);
          if (end === "cancel") {
            await until(() => held, "the path step", 60_000);
            await service.cancel(await service.operationId(requestId));
            release();
          }
          response = await service.response<{ outcome?: string }>(requestId);
        } finally {
          release();
        }
        expect({ state: response.state, code: response.code, result: response.result as unknown }).toEqual({ ...(end === "cancel" ? { state: "canceled", code: "CANCELED" } : { state: "failed", code: "DEADLINE" }), result: { action: "interactive-rebase", outcome: "not-started" } });
        expect(service.runner.calls.some((call) => call.arguments.includes("rebase"))).toBe(false);
        expect(existsSync(service.runner.rebasePlans) ? readdirSync(service.runner.rebasePlans) : []).toEqual([]);
        expect(repoState(t.app)).toEqual(before);
        expect(await freshFacts(service, repositoryId)).toEqual(gitFacts(t.app));
      }),
      TIMEOUT_MS,
    );

  // sequencer.c `checkout_onto` runs `post-checkout` after it writes rebase-merge/ and detaches HEAD at the onto commit.
  caseTest(TASK, "Cancel in the Git step ends the process tree, fresh reads equal Git's state, and Abort restores the branch, index, and files", SHELL, () =>
    withService({ name: "f023-cancel-git" }, async (service) => {
      const t = twin("cancel-git", THREE);
      const b = barrier(join(t.app, ".."), "post-checkout");
      putHook(t.app, "post-checkout", `${b.body}exit 0\n`);
      const before = repoState(t.app);
      const tip = gitText(t.app, ["rev-parse", "HEAD"]).trim();
      try {
        const { repositoryId, review } = await reviewRebase(service, t.app, t.base, REORDER(t.ids));
        expect(review.state).toBe("succeeded");
        const requestId = sendRun(service, repositoryId, review);
        await b.reached();
        await service.cancel(await service.operationId(requestId));
        const response = await service.response<{ outcome?: string }>(requestId);
        expect(service.runner.calls.filter((call) => call.arguments.includes("rebase")).map((call) => (call.exit === undefined ? "running" : call.exit.exitCode)) as unknown[]).toEqual([null]);
        const facts = gitFacts(t.app);
        expect(facts.operationState).toBe("rebasing");
        expect({ state: response.state, outcome: response.result?.outcome }).toEqual({ state: "failed-with-effects", outcome: "stopped" });
        expect(await freshFacts(service, repositoryId)).toEqual(facts);
        git(t.app, ["rebase", "--abort"]);
        expect({ tip: gitText(t.app, ["rev-parse", "HEAD"]).trim(), branch: gitText(t.app, ["symbolic-ref", "HEAD"]).trim(), ...content(t.app) }).toEqual({ tip, branch: "refs/heads/main", ...content(before) });
      } finally {
        b.release();
      }
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "Cancel in the conclude step keeps Git's result, removes the plan, and fresh reads equal Git's state", SHELL, () =>
    withService({ name: "f023-cancel-conclude" }, async (service) => {
      const t = twin("cancel-conclude", THREE);
      const { repositoryId, review } = await reviewRebase(service, t.app, t.base, REORDER(t.ids));
      expect(review.state).toBe("succeeded");
      let operationId = "";
      let held = false;
      const rebaseEnded = () => service.runner.calls.some((call) => call.arguments.includes("rebase") && call.exit !== undefined);
      // The first process of the run after the `rebase` process exits is the first conclude read (plan.md D8).
      const release = service.runner.holdStart((call) => operationId !== "" && call.operationId === operationId && !call.arguments.includes("rebase") && rebaseEnded() && (held = true));
      let requestId = "";
      try {
        requestId = sendRun(service, repositoryId, review);
        operationId = await service.operationId(requestId);
        await until(() => held, "the first conclude read", 60_000);
        await service.cancel(operationId);
      } finally {
        release();
      }
      const response = await service.response<{ outcome?: string }>(requestId);
      console.log(`OBSERVATION T017 conclude cancel: state=${response.state} code=${response.code} outcome=${response.result?.outcome}`);
      expect(gitText(t.app, ["log", "--format=%s", "-3"]).trim().split("\n")).toEqual(["c", "a", "b"]);
      expect(readdirSync(service.runner.rebasePlans)).toEqual([]);
      expect(await freshFacts(service, repositoryId)).toEqual(gitFacts(t.app));
    }),
    TIMEOUT_MS,
  );
});
