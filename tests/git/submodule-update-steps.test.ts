// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T223: the steps, the read failures, the admission, the quoting, and the lifecycle of `updateSubmodules` (contract §12, §9, §4, §2).

import { describe, expect } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { printOrigin } from "../origin";
import { FIXTURE_GLOBAL_CONFIG, FIXTURE_ROOT, fixtureEnv, ownedGit, useFixtureRoot } from "./fixture-root";
import { reuseFixtures } from "./fixture-template";
import { fixtureGitPath } from "./git-binary";
import { buildF27, put, type Built } from "./fixtures";
import { gitPath, mutationFrames, outcome, readOk, SUCCEEDED, TIMEOUT_MS, until, valuesOf } from "./hunk-harness";
import { caseTest, once, withFsCalls, withKeptWorkspaces, type Service, type SubmoduleCheckpoint } from "./service-harness";
import {
  callsSince,
  checkoutRemedy,
  cloneRemedy,
  commandOf,
  copySuper,
  fetchRemedy,
  fixtureGit,
  invalidGitFolder,
  miniGit,
  miniWorld,
  moduleDirOf,
  NOTES,
  oracleOf,
  q,
  ranCanaries,
  resultOf,
  reviewSubmodules,
  rowOf,
  saveCommand,
  STEP_TEXT,
  stateOf,
  superOf,
  TEXTS,
  updateSteps,
  updateSubmodules,
  sendUpdate,
  withFixture,
  type MiniWorld,
  type SubmoduleReview,
} from "./submodule-harness";
import { SHELL, updateCase, update, reviewedOk, updated, at, isAt, cmd, confirmRuns, FETCH, subsOf, headOf, keptOf, expectOracle, withMini } from "./submodule-update-harness";

printOrigin("../../src/contracts/submodules.ts", import.meta.dir);

useFixtureRoot();
reuseFixtures();

describe("clone check, register step, and clone recursion (contract §12 \"Update protocol\" step 5)", () => {
  for (const withCommit of [true, false]) {
    updateCase(`clone check: another Git process sets up the clone row before its clone step${withCommit ? " and commits on its HEAD; the row ends refused with unsaved-commits, the found-folder text, and no command" : "; the row ends refused with changed-after-review"}, no process starts for it, and the canary never runs`, SHELL, () => {
      const name = `t223-clone-check-${withCommit ? "commit" : "plain"}`;
      const b = buildF27(gitPath(), name, "base");
      const sup = superOf(b);
      const ran = join(b.root, "found-hook.txt");
      let commit = "";
      const checkpoint = (c: SubmoduleCheckpoint) => {
        if (c.point !== "clone-check" || c.path !== "solo") return;
        fixtureGit(b, sup, ["submodule", "update", "--init", "-q", "--", "solo"]);
        const solo = join(sup, "solo");
        if (withCommit) {
          put(solo, "local.txt", "local\n");
          fixtureGit(b, solo, ["add", "--", "local.txt"]);
          fixtureGit(b, solo, ["commit", "-q", "-m", "local"]);
        }
        commit = headOf(b, solo)!;
        put(moduleDirOf(b, sup, "solo"), "hooks/post-checkout", `#!/bin/sh\n: > '${ran.replaceAll("\\", "/")}'\n`);
      };
      const oracle = oracleOf(b, "oracle-copy");
      return withFixture(
        b,
        name,
        async (service) => {
          const { response, from } = await updated(service, sup);
          const row = resultOf(response, "solo");
          expect({ state: row.state, reason: row.reason, text: row.text, command: row.remedy?.command ?? null }).toEqual(
            withCommit ? { state: "refused", reason: "unsaved-commits", text: TEXTS.foundFolder("solo", commit), command: null } : { state: "refused", reason: "changed-after-review", text: TEXTS.changedAfterReview("solo"), command: null },
          );
          expect({ steps: updateSteps(service, from).filter((c) => c.arguments.includes(":(literal)solo") || isAt(sup, "solo")(c)).length, ran: existsSync(ran), head: headOf(b, join(sup, "solo")) }).toEqual({ steps: 0, ran: false, head: commit });
          expectOracle(b, oracle, 0, { heads: { solo: commit } });
        },
        { submoduleCheckpoint: checkpoint },
      );
    });
  }

  updateCase(`F27 update-none: the row runs submodule init -- :(literal)solo and no clone, and its submodule.* keys equal Git's own update`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-register", "update-none");
    const sup = superOf(b);
    const oracle = oracleOf(b, "oracle-copy");
    return withFixture(b, "t223-register", async (service) => {
      const { from } = await updated(service, sup);
      const solo = updateSteps(service, from).filter((c) => c.arguments.includes(":(literal)solo"));
      expect(solo.map((c) => commandOf(c.arguments))).toEqual([["submodule", "init", "--", ":(literal)solo"]]);
      expectOracle(b, oracle, 0);
    });
  });

  updateCase(`F27 update-none with submodule.active excluding the row: no process starts for it`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-register-inactive", "update-none");
    const sup = superOf(b);
    fixtureGit(b, sup, ["config", "submodule.active", "mid"]);
    const oracle = oracleOf(b, "oracle-copy");
    return withFixture(b, "t223-register-inactive", async (service) => {
      const { from } = await updated(service, sup);
      expect(updateSteps(service, from).filter((c) => c.arguments.includes(":(literal)solo")).map((c) => c.arguments)).toEqual([]);
      expectOracle(b, oracle, 0);
    });
  });

  updateCase(`F27 headless-kept: the clone step passes -c fetch.recurseSubmodules=no, the nested kept canary does not run before the steps of the nested row, and the result equals Git's own update`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-headless", "headless-kept");
    const sup = superOf(b);
    // Git's own update runs the nested hook (research.md R14 S27), so the oracle runs after the canary check.
    const pre = copySuper(b, "pre-update");
    return withFixture(b, "t223-headless", async (service) => {
      await update();
      const { repositoryId, r } = await reviewedOk(service, sup);
      const from = service.runner.calls.length;
      // The steps of the nested `leaf` row reuse its kept Git folder and run its hooks, as Git's own update does.
      const leafStep = (c: { arguments: readonly string[] }) => c.arguments.includes(":(literal)leaf");
      const release = service.runner.holdStart(once(leafStep));
      const requestId = sendUpdate(service, repositoryId, r);
      // The held step blocks the update. A response first means that the step never started.
      await until(() => callsSince(service, from).some(leafStep) || service.responseAt.has(requestId), "first leaf step", TIMEOUT_MS);
      expect(callsSince(service, from).some(leafStep)).toBe(true);
      expect(ranCanaries(b)).toEqual([]);
      release();
      await service.response(requestId);
      const clone = updateSteps(service, from).find((c) => c.arguments.includes(":(literal)mid"))!;
      expect(clone.arguments.slice(0, 3)).toEqual(["--no-lazy-fetch", "-c", "fetch.recurseSubmodules=no"]);
      expectOracle(b, oracleOf(b, "oracle-copy", pre), 0);
    });
  });
});

describe("read failures (contract §12 \"Update protocol\" step 5)", () => {
  // Injects `code` into the `nth` call that `match` accepts after the update starts.
  function injectNth(service: Service, match: (args: readonly string[]) => boolean, nth: number, code: number, armed: { on: boolean }): void {
    let seen = 0;
    service.runner.inject.exit = (call) => (armed.on && match(call.arguments) && ++seen === nth ? code : undefined);
  }

  // Each variant sends the run confirmation. So the preflight and the step 3 re-check run each check read first, and the third call is the step 5 check.
  for (const [i, [read, variant, command, nth, failedRead]] of ([
    ["for-each-ref", "behind-present", "for-each-ref --contains=HEAD --count=1 --format=%(refname)", 3, "check"],
    ["remote get-url", "kept-remote", "remote get-url --all -- good", 1, "remote-get-url"],
    ["rev-parse --verify -q HEAD (exit 128)", "behind-present", "rev-parse --verify -q HEAD", 3, "check"],
  ] as const).entries()) {
    updateCase(`an injected non-zero exit of ${read} ends the row failed with the read name, and no later process starts for it`, SHELL, () => {
      const name = `t223-read-${i}`;
      const b = buildF27(gitPath(), name, variant);
      const sup = superOf(b);
      const oracle = oracleOf(b, "oracle-copy");
      // In kept-remote, the connect step checks out the HEAD of the kept folder.
      const head = variant === "kept-remote" ? fixtureGit(b, sup, ["--git-dir", keptOf(b, "solo"), "rev-parse", "HEAD"]).trim() : headOf(b, join(sup, "solo"))!;
      return withFixture(b, name, async (service) => {
        await update();
        const { repositoryId, r } = await reviewedOk(service, sup);
        const armed = { on: true };
        injectNth(service, (args) => at(sup, args) === "solo" && commandOf(args).join(" ") === command, nth, 128, armed);
        const from = service.runner.calls.length;
        const response = await updateSubmodules(service, repositoryId, r);
        const row = resultOf(response, "solo");
        expect({ confirmRuns: confirmRuns(service).length, state: row.state, failedRead: row.failedRead, remedy: row.remedy }).toEqual({ confirmRuns: 1, state: "failed", failedRead, remedy: undefined });
        const failedAt = callsSince(service, from).findIndex((c) => c.exit?.exitCode === 128 && cmd(c) === command);
        expect(callsSince(service, from).slice(failedAt + 1).filter((c) => c.arguments.includes(":(literal)solo") || isAt(sup, "solo")(c)).filter((c) => commandOf(c.arguments)[0] !== "rev-parse" && commandOf(c.arguments)[0] !== "for-each-ref" && commandOf(c.arguments)[0] !== "config" && commandOf(c.arguments)[0] !== "symbolic-ref" && commandOf(c.arguments)[0] !== "show-ref").map(cmd)).toEqual([]);
        expectOracle(b, oracle, 0, { heads: { solo: head } });
      });
    });
  }

  updateCase(`F27 deinit-kept: a test-injected error of the run-time folder read ends the reuse row failed with the read name folder`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-read-folder", "deinit-kept");
    const sup = superOf(b);
    const folder = join(sup, "solo");
    let armed = false;
    const before = stateOf(b);
    const oracle = oracleOf(b, "oracle-copy");
    return withFixture(
      b,
      "t223-read-folder",
      async (service) => {
        await update();
        const { repositoryId, r } = await reviewedOk(service, sup);
        const { value: response } = await withFsCalls(
          () => updateSubmodules(service, repositoryId, r),
          (call) => {
            if (armed && relative(folder, call.path) === "") throw Object.assign(new Error(`EACCES: ${call.path}`), { code: "EACCES" });
          },
        );
        const row = resultOf(response, "solo");
        expect({ state: row.state, failedRead: row.failedRead }).toEqual({ state: "failed", failedRead: "folder" });
        expectOracle(b, oracle, 0, { keep: before, rows: [["solo", subsOf(b).solo!.name]] });
      },
      { submoduleCheckpoint: (c) => void (c.point === "folder-check" && c.path === "solo" && (armed = true)) },
    );
  });

  updateCase(`F27 behind-present: an injected rev-list exit 128 makes the row fetch, as Git's is_tip_reachable does`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-read-rev-list", "behind-present");
    const sup = superOf(b);
    const oracle = oracleOf(b, "oracle-copy");
    return withFixture(b, "t223-read-rev-list", async (service) => {
      await update();
      service.runner.inject.exit = (call) => (commandOf(call.arguments)[0] === "rev-list" ? 128 : undefined);
      const { repositoryId, r } = await reviewedOk(service, sup);
      expect(rowOf(r, "solo").action).toBe("fetch-checkout");
      const from = service.runner.calls.length;
      await updateSubmodules(service, repositoryId, r);
      expect(callsSince(service, from).filter((c) => isAt(sup, "solo")(c) && cmd(c) === FETCH.join(" ")).length).toBe(1);
      expectOracle(b, oracle, 0);
    });
  });

  updateCase(`F27 base: a failed level read of mid ends its listed nested row failed; the parent row keeps its state, and the outcome is failed-with-effects`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-read-level", "base");
    const sup = superOf(b);
    const before = stateOf(b);
    const oracle = oracleOf(b, "oracle-copy");
    return withFixture(b, "t223-read-level", async (service) => {
      await update();
      const { repositoryId, r } = await reviewedOk(service, sup);
      service.runner.inject.exit = (call) => (at(sup, call.arguments) === "mid" && commandOf(call.arguments)[0] === "config" && commandOf(call.arguments)[1] === "--blob" ? 128 : undefined);
      const response = await updateSubmodules(service, repositoryId, r);
      expect({ leaf: resultOf(response, "mid/leaf").state, read: resultOf(response, "mid/leaf").failedRead, mid: resultOf(response, "mid").state, outcome: outcome(response) }).toEqual({
        leaf: "failed",
        read: "level",
        mid: "cloned",
        outcome: { state: "failed-with-effects", code: "FAILED_WITH_EFFECTS" },
      });
      // The `leaf` keys live in the `mid` configuration, so the row has no superproject key.
      expectOracle(b, oracle, 0, { keep: before, rows: [["mid/leaf"]] });
    });
  });
});

// Contract §12 "Review reads": `--git-dir=.git` follows `-C <submodule worktree>`. Without it, Git discovery from a `.git` folder that Git refuses finds the superproject.
describe("submodule repository targets (contract §12 \"Review reads\", \"Update protocol\" step 5)", () => {
  const superGitDir = (b: Built) => fixtureGit(b, superOf(b), ["rev-parse", "--absolute-git-dir"]);
  const succeededIn = (service: Service, sup: string, from: number, path: string) => callsSince(service, from).filter((c) => isAt(sup, path)(c) && c.exit?.exitCode === 0).map(cmd);

  caseTest("T231", `a .git folder whose HEAD is not valid, found by the clone check: no read in it succeeds, no step starts for the row, and the failed reconciliation read gives unknown`, SHELL, () => {
    const b = buildF27(gitPath(), "t231-clone-check-git", "base");
    const sup = superOf(b);
    const checkpoint = (c: SubmoduleCheckpoint) => void (c.point === "clone-check" && c.path === "solo" && invalidGitFolder(join(sup, "solo")));
    return withFixture(
      b,
      "t231-clone-check-git",
      async (service) => {
        const { response, from } = await updated(service, sup);
        expect(fixtureGit(b, join(sup, "solo"), ["rev-parse", "--absolute-git-dir"])).toBe(superGitDir(b));
        expect({
          outcome: outcome(response),
          reads: callsSince(service, from).some(isAt(sup, "solo")),
          succeeded: succeededIn(service, sup, from, "solo"),
          steps: updateSteps(service, from).filter((c) => c.arguments.includes(":(literal)solo")).length,
        }).toEqual({ outcome: { state: "unknown", code: "STATE_UNKNOWN" }, reads: true, succeeded: [], steps: 0 });
      },
      { submoduleCheckpoint: checkpoint },
    );
  }, TIMEOUT_MS);

  caseTest("T231", `a mid .git folder whose HEAD is not valid at its level read: no read in it succeeds, no step starts for the nested row, and the failed reconciliation read gives unknown`, SHELL, () => {
    const b = buildF27(gitPath(), "t231-level-git", "base");
    const sup = superOf(b);
    return withFixture(b, "t231-level-git", async (service) => {
      await update();
      const { repositoryId, r } = await reviewedOk(service, sup);
      const from = service.runner.calls.length;
      // The first call in `mid` is the level read after the clone step.
      const inMid = isAt(sup, "mid");
      const release = service.runner.holdStart(once(inMid));
      const requestId = sendUpdate(service, repositoryId, r);
      // The held step blocks the update. A response first means that the step never started.
      await until(() => callsSince(service, from).some(inMid) || service.responseAt.has(requestId), "mid level read", TIMEOUT_MS);
      expect(callsSince(service, from).some(inMid)).toBe(true);
      rmSync(join(sup, "mid", ".git"));
      invalidGitFolder(join(sup, "mid"));
      expect(fixtureGit(b, join(sup, "mid"), ["rev-parse", "--absolute-git-dir"])).toBe(superGitDir(b));
      release();
      const response = await service.response(requestId);
      expect({
        outcome: outcome(response),
        succeeded: succeededIn(service, sup, from, "mid"),
        steps: updateSteps(service, from).filter((c) => c.arguments.includes(":(literal)leaf")).length,
      }).toEqual({ outcome: { state: "unknown", code: "STATE_UNKNOWN" }, succeeded: [], steps: 0 });
    });
  }, TIMEOUT_MS);
});

// Contract §2 and §9: each handler validates its payload and its targets before any Git process starts.
describe("admission (contract §2, §9)", () => {
  caseTest("T231", `a bad payload, a snapshot or review of another workspace, and an old generation refuse reviewSubmodules and updateSubmodules, and no Git process starts`, SHELL, () => {
    const b = buildF27(gitPath(), "t231-admission", "base");
    const sup = superOf(b);
    const other = join(b.root, "other");
    fixtureGit(b, sup, ["worktree", "add", "-q", "--detach", other]);
    // Contract §6 "Registration reuse and release": the seam keeps `other` registered, so its review token stays live.
    return withKeptWorkspaces(() => withFixture(b, "t231-admission", async (service) => {
      await update();
      const o = await reviewedOk(service, other);
      const a = await reviewedOk(service, sup);
      const refused = async (operation: string, payload: object, generation: number) => {
        const from = service.runner.calls.length;
        const response = await service.request(operation, payload, { repositoryId: a.repositoryId, repositoryGeneration: generation });
        return { ...outcome(response), runs: service.runner.calls.length - from };
      };
      const token = (r: SubmoduleReview) => ({ submoduleReviewToken: r.token, start: true });
      const rejected = (code: string) => ({ state: "rejected", code, runs: 0 });
      // Both reviews have one generation, so only the repositoryId binding refuses the snapshot and the review of `other`.
      expect(o.r.read.generation).toBe(a.r.read.generation);
      const others = {
        reviewOther: await refused("reviewSubmodules", { snapshotId: o.r.read.snapshotId }, a.r.read.generation),
        updateOther: await refused("updateSubmodules", token(o.r), a.r.read.generation),
      };
      put(sup, "super.txt", "changed\n");
      const now = await readOk(service, a.repositoryId);
      expect(now.generation).toBeGreaterThan(a.r.read.generation);
      expect({
        reviewPayload: await refused("reviewSubmodules", { snapshotId: now.snapshotId, start: true }, now.generation),
        reviewOther: others.reviewOther,
        reviewOld: await refused("reviewSubmodules", { snapshotId: a.r.read.snapshotId }, a.r.read.generation),
        updatePayload: await refused("updateSubmodules", { ...token(a.r), start: false }, now.generation),
        updateOther: others.updateOther,
        updateOld: await refused("updateSubmodules", token(a.r), a.r.read.generation),
      }).toEqual({
        reviewPayload: rejected("INVALID_REQUEST"),
        reviewOther: rejected("UNKNOWN_TARGET"),
        reviewOld: rejected("REPOSITORY_CHANGED"),
        updatePayload: rejected("INVALID_REQUEST"),
        updateOther: rejected("UNKNOWN_TARGET"),
        updateOld: rejected("REPOSITORY_CHANGED"),
      });
    }));
  }, TIMEOUT_MS);

  // T115, contract §8 "Token invalidation": an equal observation keeps the generation, so acceptance sees a released token.
  caseTest("T115", `a review token that a refresh: true readWorkspace invalidated without a change gives UNKNOWN_TARGET at acceptance, and no Git process starts`, SHELL, () => {
    const b = buildF27(gitPath(), "t115-refreshed", "base");
    return withFixture(b, "t115-refreshed", async (service) => {
      await update();
      const a = await reviewedOk(service, superOf(b));
      const read = await service.readWorkspace(a.repositoryId, { refresh: true, check: "full" });
      expect({ ...outcome(read), generation: read.result?.generation }).toEqual({ ...SUCCEEDED, generation: a.r.read.generation });
      const from = service.runner.calls.length;
      const response = await service.request("updateSubmodules", { submoduleReviewToken: a.r.token, start: true }, { repositoryId: a.repositoryId, repositoryGeneration: a.r.read.generation });
      expect({ ...outcome(response), runs: service.runner.calls.length - from }).toEqual({ state: "rejected", code: "UNKNOWN_TARGET", runs: 0 });
    });
  }, TIMEOUT_MS);
});

describe("quoting (contract §4 \"Quoting rule\", §12 \"Remedies\")", () => {
  const QUOTE = "it's";
  // Runs a remedy command in each PowerShell that the host has. The environment holds the owned global file.
  // Each run starts only when the loop asks for it, so the loop body resets the state before the next shell runs.
  function* inPowerShell(w: MiniWorld, command: string): Generator<{ shell: string; exitCode: number | null; stdout: string }> {
    for (const shell of ["pwsh", "powershell"].filter((s) => Bun.which(s) !== null)) {
      const p = Bun.spawnSync([shell, "-NoProfile", "-NonInteractive", "-Command", command], { cwd: w.root, env: fixtureEnv(w.env), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      yield { shell, exitCode: p.exitCode, stdout: p.stdout.toString() };
    }
  }

  updateCase(`a submodule path and a kept Git folder with a single quote: the unsaved-commits remedy stays literal in a PowerShell run`, [...SHELL, "powershell"], () => {
    const w = miniWorld("t223-quote-unsaved", [
      { name: QUOTE, path: QUOTE, url: "../solo.git" },
      { name: `kept ${QUOTE}`, path: `kept ${QUOTE}`, url: "../solo.git" },
    ]);
    const sup = w.sup.dir;
    const unsaved = (path: string) => {
      miniGit(w, sup, ["submodule", "update", "--init", "-q", "--", path]);
      put(join(sup, path), "local.txt", "local\n");
      miniGit(w, join(sup, path), ["add", "--", "local.txt"]);
      miniGit(w, join(sup, path), ["commit", "-q", "-m", "local"]);
      return miniGit(w, join(sup, path), ["rev-parse", "HEAD"]).trim();
    };
    const worktreeCommit = unsaved(QUOTE);
    // Git for Windows refuses `--git-dir=<gitfile>` with `\` separators when the gitfile holds a relative path, so the check names the Git folder that Git prints.
    const worktreeGitDir = miniGit(w, join(sup, QUOTE), ["rev-parse", "--absolute-git-dir"]).trim();
    const keptCommit = unsaved(`kept ${QUOTE}`);
    const keptDir = resolve(sup, miniGit(w, sup, ["rev-parse", "--git-path", `modules/kept ${QUOTE}`]).trim());
    miniGit(w, sup, ["submodule", "deinit", "-q", "-f", "--", `kept ${QUOTE}`]);
    return withMini(w, "t223-quote-unsaved", async (service) => {
      await update();
      const { repositoryId } = await service.register(sup);
      const r = await reviewSubmodules(service, repositoryId);
      const commands = Object.fromEntries(r.refusals.filter((x) => x.reason === "unsaved-commits").map((x) => [x.path, x.remedy?.command ?? null]));
      expect(commands).toEqual({ [QUOTE]: saveCommand({ worktree: join(sup, QUOTE) }, worktreeCommit), [`kept ${QUOTE}`]: saveCommand({ gitDir: keptDir }, keptCommit) });
      for (const [path, oid, gitDir] of [
        [QUOTE, worktreeCommit, worktreeGitDir],
        [`kept ${QUOTE}`, keptCommit, keptDir],
      ] as const) {
        for (const run of inPowerShell(w, commands[path]!)) {
          expect({ shell: run.shell, exitCode: run.exitCode }).toEqual({ shell: run.shell, exitCode: 0 });
          const branch = `refs/heads/arbareto-saved-${oid.slice(0, 12)}`;
          expect(miniGit(w, w.root, [`--git-dir=${gitDir}`, "rev-parse", "--verify", "-q", branch]).trim()).toBe(oid);
          miniGit(w, w.root, [`--git-dir=${gitDir}`, "update-ref", "-d", branch]);
        }
      }
    });
  });

  updateCase(`a failed row of a path with a single quote: its checkout remedy stays literal in a PowerShell run`, [...SHELL, "powershell"], () => {
    const w = miniWorld("t223-quote-failed", [{ name: QUOTE, path: QUOTE, url: "../solo.git" }]);
    const sup = w.sup.dir;
    const sub = join(sup, QUOTE);
    miniGit(w, sup, ["submodule", "update", "--init", "-q", "--", QUOTE]);
    miniGit(w, sub, ["checkout", "-q", "--detach", w.solo.first]);
    put(sub, "solo.txt", "edited\n");
    return withMini(w, "t223-quote-failed", async (service) => {
      const { response } = await updated(service, sup);
      const row = resultOf(response, QUOTE);
      expect({ state: row.state, remedy: row.remedy }).toEqual({ state: "failed", remedy: { command: checkoutRemedy(sup, QUOTE), text: STEP_TEXT.checkout } });
      miniGit(w, sub, ["checkout", "-q", "--", "solo.txt"]);
      for (const run of inPowerShell(w, row.remedy!.command!)) {
        expect({ shell: run.shell, exitCode: run.exitCode, head: miniGit(w, sub, ["rev-parse", "HEAD"]).trim() }).toEqual({ shell: run.shell, exitCode: 0, head: w.solo.second });
        miniGit(w, sub, ["checkout", "-q", "--detach", w.solo.first]);
      }
    });
  });

  updateCase(`a branch name with a single quote and one with U+0022: the detach note shows each branch name as plain text`, SHELL, () => {
    const branches = [`o'brien`, `a"b`];
    const w = miniWorld(
      "t223-quote-branch",
      branches.map((_, i) => ({ name: `b${i}`, path: `b${i}`, url: "../solo.git" })),
    );
    const sup = w.sup.dir;
    branches.forEach((branch, i) => {
      miniGit(w, sup, ["submodule", "update", "--init", "-q", "--", `b${i}`]);
      const sub = join(sup, `b${i}`);
      miniGit(w, sub, ["checkout", "-q", "--detach", w.solo.first]);
      // NTFS refuses U+0022 in a file name, so the branch goes into `packed-refs` in sorted order (gitrepository-layout(5)).
      const packed = join(miniGit(w, sub, ["rev-parse", "--absolute-git-dir"]).trim(), "packed-refs");
      const lines = existsSync(packed) ? readFileSync(packed, "utf8").split("\n").filter((l) => l !== "") : [];
      const header = lines.filter((l) => l.startsWith("#"));
      const refs = [...lines.filter((l) => !l.startsWith("#")), `${w.solo.first} refs/heads/${branch}`].sort((x, y) => Buffer.compare(Buffer.from(x.slice(x.indexOf(" "))), Buffer.from(y.slice(y.indexOf(" ")))));
      writeFileSync(packed, [...header, ...refs, ""].join("\n"));
      miniGit(w, sub, ["symbolic-ref", "HEAD", `refs/heads/${branch}`]);
      expect(miniGit(w, sub, ["rev-parse", "--verify", "-q", "HEAD"]).trim()).toBe(w.solo.first);
    });
    return withMini(w, "t223-quote-branch", async (service) => {
      await update();
      const { r } = await reviewedOk(service, sup);
      branches.forEach((branch, i) => expect(rowOf(r, `b${i}`).notes).toContain(NOTES.detaches(branch)));
    });
  });

  // A submodule whose target needs a fetch from its only remote. The remote names a missing folder, so the first and the fallback fetch fail.
  function fallbackWorld(name: string, remote: string, path = "solo"): { w: MiniWorld; target: string } {
    const w = miniWorld(name, [{ name: path, path, url: "../solo.git", at: "first" }]);
    const sup = w.sup.dir;
    miniGit(w, sup, ["submodule", "update", "--init", "-q", "--", path]);
    const sub = join(sup, path);
    const src = join(w.root, "src");
    put(src, "solo.txt", "solo 3\n");
    miniGit(w, src, ["commit", "-q", "-a", "-m", "solo 3"]);
    miniGit(w, src, ["push", "-q", w.solo.url, "HEAD:refs/heads/main"]);
    const target = miniGit(w, src, ["rev-parse", "HEAD"]).trim();
    ownedGit(gitPath(), FIXTURE_ROOT, sup, ["update-index", "-z", "--index-info"], { input: Buffer.concat([Buffer.from(`160000 ${target} 0\t`), Buffer.from(path), Buffer.from([0])]), env: w.env });
    miniGit(w, sup, ["commit", "-q", "-m", "record"]);
    miniGit(w, sub, ["remote", "remove", "origin"]);
    // `git remote add` refuses these names, so `git config` writes the section (research.md R14 S31).
    miniGit(w, sub, ["config", `remote.${remote}.url`, `${w.root.replaceAll("\\", "/")}/missing.git`]);
    return { w, target };
  }

  for (const [label, remote, path] of [
    ["a remote name with U+0022", `a"b`, "solo"],
    ["a fallback remote name x \\ from the submodule configuration", "x \\", "solo"],
    ["a submodule path with U+201C", "origin2", "sub“q"],
  ] as const) {
    updateCase(`${label} gives no command; the row shows its text`, SHELL, () => {
      const name = `t223-no-command-${label.length}`;
      const { w } = fallbackWorld(name, remote, path);
      return withMini(w, name, async (service) => {
        const { response } = await updated(service, w.sup.dir);
        const row = resultOf(response, path);
        expect({ state: row.state, command: row.remedy?.command ?? null, text: row.remedy?.text }).toEqual({ state: "failed", command: null, text: STEP_TEXT.fetch });
      });
    });
  }

  updateCase(`fetch remedy: without protocol.file.allow, the fetch remedy of a fetching file row fails in PowerShell as Git's own fetch does, and the session keeps its GIT_PROTOCOL_FROM_USER value`, [...SHELL, "powershell"], () => {
    const { w, target } = fallbackWorld("t223-fetch-remedy", "origin");
    const sub = join(w.sup.dir, "solo");
    // The remote names the real `solo.git` again. Only the protocol rule stops the fetch.
    miniGit(w, sub, ["config", "remote.origin.url", w.solo.url]);
    const noFile = put(w.root, "no-file.gitconfig", readFileSync(FIXTURE_GLOBAL_CONFIG, "utf8"));
    const own = Bun.spawnSync([fixtureGitPath(gitPath()), "--no-lazy-fetch", "-C", sub, "fetch", "--no-recurse-submodules"], { env: fixtureEnv({ GIT_CONFIG_GLOBAL: noFile, GIT_PROTOCOL_FROM_USER: "0" }), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    expect(own.exitCode).toBeGreaterThan(0);
    const b: Built = { id: "mini", variant: "fetch-remedy", root: w.root, facts: { repos: {}, canaries: {}, disarm: [], notes: { globalConfig: "global.gitconfig", globalNoFile: "no-file.gitconfig" } } };
    return withFixture(
      b,
      "t223-fetch-remedy",
      async (service) => {
        const { response } = await updated(service, w.sup.dir);
        const row = resultOf(response, "solo");
        // The fallback fetch failed last, so the remedy names its remote and target.
        expect(row.remedy).toEqual({ command: fetchRemedy(sub, ` -- ${q("origin")} ${q(target)}`), text: STEP_TEXT.fetch });
        for (const shell of ["pwsh", "powershell"].filter((s) => Bun.which(s) !== null)) {
          const p = Bun.spawnSync([shell, "-NoProfile", "-NonInteractive", "-Command", `$env:GIT_PROTOCOL_FROM_USER = 'kept'; ${row.remedy!.command}; "exit=$LASTEXITCODE"; "value=$env:GIT_PROTOCOL_FROM_USER"`], {
            env: fixtureEnv({ GIT_CONFIG_GLOBAL: noFile }),
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
          });
          const out = p.stdout.toString().split(/\r?\n/);
          expect({ shell, exit: out.includes(`exit=${own.exitCode}`), value: out.includes("value=kept"), stderr: p.stderr.toString().replaceAll("\r\n", "\n").includes(own.stderr.toString().replaceAll("\r\n", "\n").trim()) }).toEqual({ shell, exit: true, value: true, stderr: true });
        }
      },
      {},
      "globalNoFile",
    );
  });
});

describe("lifecycle (contract §12 \"Environment and console\", §6, §2)", () => {
  updateCase(`stall: while the double reports stalled for the solo clone step, getOperation returns that step's command in stallRemedy, and no progress event holds it`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-stall", "base");
    const sup = superOf(b);
    return withFixture(b, "t223-stall", async (service) => {
      await update();
      const { repositoryId, r } = await reviewedOk(service, sup);
      const clone = (c: { arguments: readonly string[] }) => c.arguments.includes(":(literal)solo") && commandOf(c.arguments)[0] === "submodule";
      service.runner.inject.stall = clone;
      const release = service.runner.holdStart(clone);
      const requestId = sendUpdate(service, repositoryId, r);
      // The held step blocks the update. A response first means that the step never started.
      await until(() => service.runner.calls.some(clone) || service.responseAt.has(requestId), "solo clone step", TIMEOUT_MS);
      expect(service.runner.calls.some(clone)).toBe(true);
      const operationId = await service.operationId(requestId);
      const remedy = valuesOf((await service.getOperation(operationId)).result, "stallRemedy")[0] as { command?: string; text: string };
      expect(remedy).toEqual({ command: cloneRemedy(sup, "solo"), text: STEP_TEXT.clone });
      release();
      await service.response(requestId);
      expect(JSON.stringify(service.progress).includes(JSON.stringify(remedy.command).slice(1, -1))).toBe(false);
    });
  });

  updateCase(`a second mutation in the same common directory gives BUSY; the mutation frames arrive as started, ended, then resolved; a repeated request with the consumed token returns the first operation`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-busy", "base");
    const sup = superOf(b);
    return withFixture(b, "t223-busy", async (service) => {
      await update();
      const { repositoryId, r } = await reviewedOk(service, sup);
      const second = await reviewSubmodules(service, repositoryId);
      const release = service.runner.holdStart(once((c) => c.arguments.includes(":(literal)mid")));
      const requestId = sendUpdate(service, repositoryId, r);
      // The held step blocks the update. A response first means that the step never started.
      await until(() => service.runner.calls.some((c) => c.arguments.includes(":(literal)mid")) || service.responseAt.has(requestId), "mid clone step", TIMEOUT_MS);
      expect(service.runner.calls.some((c) => c.arguments.includes(":(literal)mid"))).toBe(true);
      expect((await updateSubmodules(service, repositoryId, second)).code).toBe("BUSY");
      release();
      const first = await service.response(requestId);
      expect(mutationFrames(service, first.operationId!)).toEqual(["started", "ended", "resolved"]);
      const from = service.runner.calls.length;
      const again = await updateSubmodules(service, repositoryId, r);
      expect({ operationId: again.operationId, calls: service.runner.calls.length - from }).toEqual({ operationId: first.operationId, calls: 0 });
    });
  });
});
