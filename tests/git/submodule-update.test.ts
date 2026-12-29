// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T223: `updateSubmodules` (contract §12 "Update protocol", "Trust", "Environment and console", "Reconciliation and outcome", "Remedies").
// `src/git-service/submodule-update.ts` comes with T230, which registers the operation in the session. T231 turns the cases into real tests.
// The trust, the refusals, the steps, and the parallel reads are in `submodule-update-*.test.ts`.

import { describe, expect } from "bun:test";
import { join } from "node:path";
import { SUBMODULE_PROGRESS_PHASES, SubmoduleProgress } from "../../src/contracts/submodules";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { reuseFixtures } from "./fixture-template";
import { buildF27, buildF29, type Built, type F27Variant } from "./fixtures";
import { rawIndexDigest, workingFileDigests } from "./git-oracle";
import { gitPath, mutationFrames, outcome, SUCCEEDED, TIMEOUT_MS, until, valuesOf } from "./hunk-harness";
import { cancelHeld, CANCELED_BEFORE_MARKER, caseTest, heldFacts, holdStarted, nextTurn, once, type Service, type ServiceResponse } from "./service-harness";
import { callsSince, commandOf, fixtureGit, oracleOf, resultOf, stateOf, superOf, updateSteps, updateSubmodules, sendUpdate, withFixture } from "./submodule-harness";
import policyFile from "../../src/contracts/git-environment.json";
import { SHELL, updateCase, update, reviewedOk, updated, at, isAt, cmd, stderrOf, checkSteps, CLONE, CHECKOUT, FETCH, subsOf, headOf, expectOracle } from "./submodule-update-harness";

printOrigin("../../src/contracts/submodules.ts", import.meta.dir);

useFixtureRoot();
reuseFixtures();

describe("Git's own update (contract §12 \"Scope\", research.md R14 S20)", () => {
  const VARIANTS: F27Variant[] = ["base", "behind-present", "behind-fetch", "deinit-kept", "update-none", "literal-paths", "kept-remote", "spaces", "unreachable-target", "headless-kept"];
  // Checks of the same variant and the same unheld update. They run after the oracle checks of the case.
  type Ran = { b: Built; sup: string; service: Service; response: ServiceResponse; from: number };
  const FOLDED: Partial<Record<F27Variant, { name: string; check: (x: Ran) => void }[]>> = {
    base: [
      {
        name: "the runner sees the clone steps in depth-first index order, and the nested row runs after its parent clone",
        check: ({ service, sup, from }) => {
          const steps = updateSteps(service, from);
          expect(steps.map((c) => ({ at: at(sup, c.arguments), prefix: c.arguments.slice(0, 3), command: commandOf(c.arguments) }))).toEqual([
            { at: "", prefix: ["--no-lazy-fetch", "-c", "fetch.recurseSubmodules=no"], command: CLONE("mid") },
            { at: "mid", prefix: ["--no-lazy-fetch", "-c", "fetch.recurseSubmodules=no"], command: CLONE("leaf") },
            { at: "", prefix: ["--no-lazy-fetch", "-c", "fetch.recurseSubmodules=no"], command: CLONE("solo") },
          ]);
        },
      },
    ],
    "behind-fetch": [
      {
        name: "the fetch-checkout row runs the fetch, the check reads, and the checkout step without a fetch",
        check: ({ service, sup, response, from }) => {
          const calls = callsSince(service, from);
          const fetch = calls.findIndex((c) => at(sup, c.arguments) === "solo" && commandOf(c.arguments).join(" ") === FETCH.join(" "));
          const head = calls.findIndex((c, i) => i > fetch && at(sup, c.arguments) === "solo" && cmd(c) === "rev-parse --verify -q HEAD");
          const refs = calls.findIndex((c, i) => i > fetch && at(sup, c.arguments) === "solo" && cmd(c) === "for-each-ref --contains=HEAD --count=1 --format=%(refname)");
          const checkout = calls.findIndex((c) => at(sup, c.arguments) === "" && cmd(c) === CHECKOUT("solo").join(" "));
          expect({ fetch: fetch >= 0, order: fetch < head && fetch < refs && head < checkout && refs < checkout }).toEqual({ fetch: true, order: true });
          expect(calls[fetch]!.arguments.slice(0, 2)).toEqual(["--no-lazy-fetch", "-C"]);
          expect(resultOf(response, "solo").fetched).toBe(true);
        },
      },
      {
        name: "every update request names the network policy, whose environment sets GIT_PROTOCOL_FROM_USER=0",
        check: ({ service, from }) => {
          expect(policyFile.policies.network.set.GIT_PROTOCOL_FROM_USER).toBe("0");
          const steps = updateSteps(service, from);
          expect(steps.length).toBeGreaterThan(0);
          expect([...new Set(steps.map((c) => c.environmentPolicy))]).toEqual(["network"]);
        },
      },
      // A local clone copies objects without a pack transfer, so only a fetch step prints the `NN% (a/b)` counter (research.md R14 S20).
      {
        name: "progress events carry the row index, the row count, and a percentage, and no Git text",
        check: ({ service, response }) => {
          const events = (service.progress as { requestId?: string; phase?: string }[]).filter((p) => p.requestId === response.requestId && (SUBMODULE_PROGRESS_PHASES as readonly (string | undefined)[]).includes(p.phase));
          expect(events.length).toBeGreaterThan(0);
          for (const event of events) expect(SubmoduleProgress.safeParse(event).success).toBe(true);
          expect(events.some((e) => valuesOf(e, "percent").length > 0)).toBe(true);
        },
      },
    ],
    "unreachable-target": [
      {
        name: "the row fetches before its checkout, as Git's own update does",
        check: ({ service, sup, from }) => {
          const calls = callsSince(service, from);
          const fetch = calls.findIndex((c) => at(sup, c.arguments) === "solo" && commandOf(c.arguments)[0] === "fetch");
          const checkout = calls.findIndex((c) => cmd(c) === CHECKOUT("solo").join(" "));
          expect({ fetch: fetch >= 0, before: fetch < checkout }).toEqual({ fetch: true, before: true });
        },
      },
    ],
    "kept-remote": [
      {
        name: "the row runs the connect step, the first fetch, remote get-url, and the fallback fetch -- good <target>, then the checkout",
        check: ({ b, service, sup, from }) => {
          const target = subsOf(b).solo!.recorded;
          const steps = updateSteps(service, from).filter((c) => at(sup, c.arguments) === "solo" || c.arguments.includes(":(literal)solo"));
          expect(steps.map(cmd)).toEqual([CHECKOUT("solo").join(" "), FETCH.join(" "), [...FETCH, "--", "good", target].join(" "), CHECKOUT("solo").join(" ")]);
          const names = callsSince(service, from).filter((c) => at(sup, c.arguments) === "solo" && commandOf(c.arguments).slice(0, 4).join(" ") === "remote get-url --all --");
          expect(names.map((c) => commandOf(c.arguments)[4]).sort()).toEqual(["good", "origin"]);
        },
      },
      {
        name: "the first fetch from the missing origin fails, the fallback fetch reaches the target, the row states moved, and the outcome is succeeded",
        check: ({ b, service, sup, response, from }) => {
          const first = callsSince(service, from).find((c) => at(sup, c.arguments) === "solo" && cmd(c) === FETCH.join(" "))!;
          expect(first.exit?.exitCode).toBeGreaterThan(0);
          const row = resultOf(response, "solo");
          expect({ outcome: outcome(response), state: row.state, newCommit: row.newCommit, fetched: row.fetched, connected: row.connected }).toEqual({
            outcome: { state: "succeeded", code: undefined },
            state: "moved",
            newCommit: subsOf(b).solo!.recorded,
            fetched: true,
            connected: true,
          });
        },
      },
    ],
  };
  for (const variant of VARIANTS) {
    const folded = FOLDED[variant] ?? [];
    updateCase(`F27 ${variant}: every submodule HEAD, .git/modules folder, and submodule.* key equals Git's own update --init --recursive, and the superproject raw index digest stays equal${folded.map((f) => `; ${f.name}`).join("")}`, SHELL, () => {
      const name = `t223-oracle-${variant}`;
      const b = buildF27(gitPath(), name, variant);
      const sup = superOf(b);
      // The owned configuration leaves `fetch.recurseSubmodules` unset.
      expect(fixtureGit(b, sup, ["config", "--get-all", "fetch.recurseSubmodules"], [1])).toBe("");
      const oracle = oracleOf(b, "oracle-copy");
      const index = rawIndexDigest(gitPath(), sup);
      return withFixture(b, name, async (service) => {
        const { response, from } = await updated(service, sup);
        expect(stateOf(b)).toEqual({ heads: oracle.heads, gitDirs: oracle.gitDirs, keys: oracle.keys });
        expect({ oracle: oracle.exitCode, outcome: outcome(response) }).toEqual({ oracle: 0, outcome: SUCCEEDED });
        expect(rawIndexDigest(gitPath(), sup)).toBe(index);
        checkSteps(service, from);
        for (const f of folded) f.check({ b, sup, service, response, from });
      });
    });
  }

  updateCase(`F29 base: the first fetch of mid passes --no-recurse-submodules, and its output names no nested submodule (research.md R14 S25)`, SHELL, () => {
    const b = buildF29(gitPath(), "t223-no-recursion", "base");
    const sup = superOf(b);
    return withFixture(b, "t223-no-recursion", async (service) => {
      const { from } = await updated(service, sup);
      const fetches = callsSince(service, from).filter((c) => at(sup, c.arguments) === "mid" && commandOf(c.arguments)[0] === "fetch");
      expect(fetches.length).toBeGreaterThan(0);
      for (const f of fetches) expect({ args: f.arguments.includes("--no-recurse-submodules"), nested: stderrOf(f).includes("leaf") }).toEqual({ args: true, nested: false });
    });
  });

  updateCase(`F27 literal-paths: the sub[1] row leaves sub1 unchanged`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-literal", "literal-paths");
    const sup = superOf(b);
    const target = subsOf(b)["sub[1]"]!.recorded;
    const oracle = oracleOf(b, "oracle-copy");
    return withFixture(b, "t223-literal", async (service) => {
      await update();
      const { repositoryId, r } = await reviewedOk(service, sup);
      // Index order puts `sub1` before `sub[1]`. Holds the `sub[1]` clone step and moves `sub1`, which a plain `sub[1]` pathspec checks out again (probe S8).
      const release = service.runner.holdStart((c) => c.arguments.includes(":(literal)sub[1]"));
      const requestId = sendUpdate(service, repositoryId, r);
      // The held step blocks the update. A response first means that the step never started.
      await until(() => service.runner.calls.some((c) => c.arguments.includes(":(literal)sub[1]")) || service.responseAt.has(requestId), "sub[1] clone step", TIMEOUT_MS);
      expect(service.runner.calls.some((c) => c.arguments.includes(":(literal)sub[1]"))).toBe(true);
      expect(headOf(b, join(sup, "sub1"))).toBe(subsOf(b).sub1!.recorded);
      fixtureGit(b, join(sup, "sub1"), ["checkout", "-q", "--detach", target]);
      release();
      const response = await service.response(requestId);
      expect({ "sub[1]": resultOf(response, "sub[1]").newCommit, sub1: headOf(b, join(sup, "sub1")) }).toEqual({ "sub[1]": target, sub1: target });
      expectOracle(b, oracle, 0, { heads: { sub1: target } });
    });
  });

  // T365: the found nested row has no other name in the progress stream.
  updateCase(`F27 base: each progress event names the row of its row index by path, also the found nested row mid/leaf`, SHELL, () => {
    const b = buildF27(gitPath(), "t365-progress-path", "base");
    const sup = superOf(b);
    return withFixture(b, "t365-progress-path", async (service) => {
      await update();
      const { repositoryId, r } = await reviewedOk(service, sup);
      const isStep = (p: { requestId?: string; phase?: string }) => p.requestId === requestId && (SUBMODULE_PROGRESS_PHASES as readonly (string | undefined)[]).includes(p.phase);
      const events = () => (service.progress as { requestId?: string; phase?: string; path?: string; counters?: { rowIndex?: number } }[]).filter(isStep);
      // The held leaf clone step keeps the throttled leaf event from a merge with the solo event.
      const release = service.runner.holdStart(once((c) => isAt(sup, "mid")(c) && c.arguments.includes(":(literal)leaf")));
      const requestId = sendUpdate(service, repositoryId, r);
      await until(() => events().some((e) => e.counters?.rowIndex === 2) || service.responseAt.has(requestId), "row 2 progress event", TIMEOUT_MS);
      release();
      await service.response(requestId);
      for (const event of events()) expect(SubmoduleProgress.safeParse(event).success).toBe(true);
      const rows = ["mid", "mid/leaf", "solo"];
      expect(events().filter((e) => rows[e.counters!.rowIndex! - 1] !== e.path).map((e) => [e.counters?.rowIndex, e.path])).toEqual([]);
      expect(events().some((e) => e.path === "mid/leaf")).toBe(true);
      expect(resultOf(await service.response(requestId), "mid/leaf").found).toBe(true);
    });
  });
});

// T417, data-model §7: Update submodules takes `cancel` while the shell holds its `started` reply.
describe("cancel while started waits (T417)", () => {
  caseTest("T417", `T417: F27 base: an Update submodules cancel while started waits gives cancel-requested, and the marker reply ends the run canceled with no update process, the same submodule state and superproject index, and the frames started, ended, and resolved; the same review then updates`, SHELL, () => {
    const name = "t417-update";
    const b = buildF27(gitPath(), name, "base");
    const sup = superOf(b);
    const submodules = stateOf(b);
    const index = rawIndexDigest(gitPath(), sup);
    const files = workingFileDigests(sup);
    const hold = holdStarted();
    return withFixture(
      b,
      name,
      async (service) => {
        await update();
        const { repositoryId, r } = await reviewedOk(service, sup);
        const from = service.runner.calls.length;
        const requestId = sendUpdate(service, repositoryId, r);
        const { operationId, cancel } = await cancelHeld(service, hold);
        const canceled = await service.response(requestId);
        await until(() => mutationFrames(service, operationId).includes("resolved"), "resolved frame");
        expect({ ...outcome(canceled), ...heldFacts(service, operationId, cancel), steps: updateSteps(service, from).length, frames: mutationFrames(service, operationId), submodules: stateOf(b), index: rawIndexDigest(gitPath(), sup), files: workingFileDigests(sup) }).toEqual({
          state: "canceled",
          code: "CANCELED",
          ...CANCELED_BEFORE_MARKER,
          steps: 0,
          frames: ["started", "ended", "resolved"],
          submodules,
          index,
          files,
        });
        await nextTurn();
        expect(outcome(await updateSubmodules(service, repositoryId, r))).toEqual(SUCCEEDED);
      },
      { onStarted: hold.onStarted },
    );
  }, TIMEOUT_MS);
});
