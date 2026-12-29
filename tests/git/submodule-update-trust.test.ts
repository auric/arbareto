// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T223: the trust checks of `updateSubmodules` (contract §12 "Trust", "Update protocol" step 3).

import { describe, expect } from "bun:test";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { reuseFixtures } from "./fixture-template";
import { buildF27, buildF29, put, type Built } from "./fixtures";
import { gitPath, mutationFrames, outcome, TIMEOUT_MS, until } from "./hunk-harness";
import { once, type Service, type ServiceResponse, type SubmoduleCheckpoint } from "./service-harness";
import {
  callsSince,
  commandOf,
  copySuper,
  fixtureGit,
  miniGit,
  miniWorld,
  moduleDirOf,
  oracleExcept,
  oracleOf,
  ranCanaries,
  canaryLines,
  resultOf,
  reviewSubmodules,
  rowOf,
  stateOf,
  superOf,
  TEXTS,
  updateSteps,
  updateSubmodules,
  sendUpdate,
  withFixture,
  type SubmoduleReview,
} from "./submodule-harness";
import { SHELL, updateCase, update, reviewedOk, updated, isAt, cmd, confirmRuns, CHECKOUT, subsOf, headOf, expectOracle, f29State, withMini } from "./submodule-update-harness";

printOrigin("../../src/contracts/submodules.ts", import.meta.dir);

useFixtureRoot();
reuseFixtures();

describe("trust (contract §12 \"Trust\", \"Update protocol\" step 3)", () => {
  updateCase(`F27 base with a stored superproject approval: the update registers submodules, and the next readTrust still reports approved`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-stored-approval", "base");
    const sup = superOf(b);
    const program = put(b.root, "programs/diff.sh", "#!/bin/sh\nexit 0\n").replaceAll("\\", "/");
    fixtureGit(b, sup, ["config", "diff.external", `'${program}'`]);
    const oracle = oracleOf(b, "oracle-copy");
    return withFixture(b, "t223-stored-approval", async (service) => {
      await update();
      const { repositoryId } = await service.register(sup);
      const trust = await service.readTrust(repositoryId);
      const approved = await service.approveTrust(repositoryId);
      expect(approved.result!.persistence).toBe("stored");
      const r = await reviewSubmodules(service, repositoryId);
      expect(outcome(await updateSubmodules(service, repositoryId, r))).toEqual({ state: "succeeded", code: undefined });
      expect(fixtureGit(b, sup, ["config", "--local", "--get", "submodule.solo.url"]).trim()).not.toBe("");
      expect((await service.readTrust(repositoryId)).result!.state).toBe("approved");
      expectOracle(b, oracle, 0);
    });
  });

  updateCase(`F29 base: confirmRun goes out before any update process; a declined reply ends canceled with CANCELED, no update process, and no canary run`, SHELL, () => {
    const b = buildF29(gitPath(), "t223-declined", "base");
    const before = f29State(b);
    return withFixture(b, "t223-declined", async (service) => {
      service.runner.inject.confirmRun = "declined";
      const { response, from } = await updated(service, superOf(b));
      expect(confirmRuns(service)).toHaveLength(1);
      // Feature 025 contract Δ4: the confirmation names Update submodules.
      expect(confirmRuns(service)[0]!.action).toBe("submodule-update");
      expect(confirmRuns(service)[0]!.callsBefore).toBeLessThanOrEqual(service.runner.calls.length);
      expect({ outcome: outcome(response), steps: updateSteps(service, from).length, canaries: ranCanaries(b) }).toEqual({ outcome: { state: "canceled", code: "CANCELED" }, steps: 0, canaries: [] });
      expect(f29State(b)).toEqual(before);
    });
  });

  updateCase(`F29 base: after approved, the canaries run, and confirmRun precedes the first update step`, SHELL, () => {
    const b = buildF29(gitPath(), "t223-approved", "base");
    return withFixture(b, "t223-approved", async (service) => {
      const { from } = await updated(service, superOf(b));
      const first = service.runner.calls.indexOf(updateSteps(service, from)[0]!);
      expect({ first: first >= 0, before: confirmRuns(service)[0]!.callsBefore <= first }).toEqual({ first: true, before: true });
      expect(ranCanaries(b).length).toBeGreaterThan(0);
    });
  });

  // A `post-checkout` hook in the `solo` Git folder of F27 behind-present. It writes the two variables into the fixture folder.
  function envHook(b: Built): string {
    const file = join(b.root, "hook-env.txt");
    const dir = moduleDirOf(b, superOf(b), "solo");
    put(dir, "hooks/post-checkout", `#!/bin/sh\nprintf '%s %s' "$GIT_TERMINAL_PROMPT" "$GIT_NO_LAZY_FETCH" > '${file.replaceAll("\\", "/")}'\n`);
    return file;
  }

  updateCase(`after an approved confirmRun, a hook sees GIT_TERMINAL_PROMPT=0 and GIT_NO_LAZY_FETCH=1`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-hook-env", "behind-present");
    const file = envHook(b);
    return withFixture(b, "t223-hook-env", async (service) => {
      await updated(service, superOf(b));
      expect(confirmRuns(service)).toHaveLength(1);
      expect(readFileSync(file, "utf8")).toBe("0 1");
    });
  });

  updateCase(`F29 kept-folder: confirmRun counts the kept-folder canaries; none runs before the approved reply, and they run after it`, SHELL, () => {
    const b = buildF29(gitPath(), "t223-kept-confirm", "kept-folder");
    return withFixture(b, "t223-kept-confirm", async (service) => {
      await update();
      const { repositoryId, r } = await reviewedOk(service, superOf(b));
      let reply: (value: "approved") => void = () => {};
      service.runner.inject.confirmRun = () => new Promise((resolve) => (reply = resolve));
      const requestId = sendUpdate(service, repositoryId, r);
      await until(() => confirmRuns(service).length === 1, "confirmRun");
      expect(confirmRuns(service)[0]!.programCount).toBe(r.programs.length);
      expect(ranCanaries(b)).toEqual([]);
      reply("approved");
      await service.response(requestId);
      expect(canaryLines(b, "mid-hook").length).toBeGreaterThan(0);
    });
  });

  updateCase(`F29 relative-hooks: confirmRun goes out with the unchecked count, which includes the reuse row; a declined reply runs no canary`, SHELL, () => {
    const b = buildF29(gitPath(), "t223-relative-declined", "relative-hooks");
    const before = f29State(b);
    return withFixture(b, "t223-relative-declined", async (service) => {
      service.runner.inject.confirmRun = "declined";
      const { r } = await updated(service, superOf(b));
      const unchecked = r.programs.filter((p) => p.digest === "unchecked");
      expect(unchecked.some((p) => "rowId" in p && p.rowId === rowOf(r, "hk-reuse").rowId)).toBe(true);
      expect(confirmRuns(service)[0]!.uncheckedCount).toBe(unchecked.length);
      expect(ranCanaries(b)).toEqual([]);
      expect(f29State(b)).toEqual(before);
    });
  });

  updateCase(`F29 relative-hooks: after approved, the target-tree canaries of all four rows run, as in Git's own update`, SHELL, () => {
    const b = buildF29(gitPath(), "t223-relative-approved", "relative-hooks");
    return withFixture(b, "t223-relative-approved", async (service) => {
      await updated(service, superOf(b));
      for (const path of Object.keys(b.facts.notes.rows as Record<string, string>)) expect({ path, ran: canaryLines(b, `relhooks-${path}`).some((l) => l.startsWith("post-checkout B ")) }).toEqual({ path, ran: true });
    });
  });

  // Holds the `confirmRun` reply until the test runs `change`, then replies `approved`.
  async function recheck(service: Service, dir: string, change: () => void): Promise<{ response: ServiceResponse; from: number; r: SubmoduleReview; repositoryId: string; requestId: string }> {
    await update();
    const { repositoryId, r } = await reviewedOk(service, dir);
    let reply: (value: "approved") => void = () => {};
    service.runner.inject.confirmRun = () => new Promise((resolve) => (reply = resolve));
    const from = service.runner.calls.length;
    const requestId = sendUpdate(service, repositoryId, r);
    await until(() => confirmRuns(service).length === 1, "confirmRun");
    change();
    reply("approved");
    return { response: await service.response(requestId), from, r, repositoryId, requestId };
  }

  updateCase(`re-check: a submodule HEAD that moves while confirmRun is open ends failed with STALE_REVIEW; no update process starts, the mutation frames end with resolved, and the next mutation is not blocked`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-recheck-head", "behind-present");
    envHook(b);
    const sup = superOf(b);
    return withFixture(
      b,
      "t223-recheck-head",
      async (service) => {
        // The `solo` HEAD is its root commit, so the case moves it to the recorded commit.
        let moved: ReturnType<typeof stateOf> | undefined;
        const { response, from, r, repositoryId } = await recheck(service, sup, () => {
          fixtureGit(b, join(sup, "solo"), ["checkout", "-q", "--detach", subsOf(b).solo!.recorded]);
          moved = stateOf(b);
        });
        expect({ outcome: outcome(response), steps: updateSteps(service, from).length }).toEqual({ outcome: { state: "failed", code: "STALE_REVIEW" }, steps: 0 });
        expect(stateOf(b)).toEqual(moved!);
        expect(mutationFrames(service, response.operationId!).at(-1)).toBe("resolved");
        // A repeated request with the consumed token returns this operation.
        const again = await updateSubmodules(service, repositoryId, r);
        expect({ operationId: again.operationId, steps: updateSteps(service, from).length }).toEqual({ operationId: response.operationId, steps: 0 });
        service.runner.inject.confirmRun = "approved";
        const next = await reviewSubmodules(service, repositoryId);
        expect((await updateSubmodules(service, repositoryId, next)).code).not.toBe("BUSY");
      },
      { watchHints: false },
    );
  });

  updateCase(`re-check: a trust-relevant superproject change while confirmRun is open ends failed with TRUST_CHANGED, and no update process starts`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-recheck-trust", "behind-present");
    envHook(b);
    const sup = superOf(b);
    const program = put(b.root, "programs/diff.sh", "#!/bin/sh\nexit 0\n").replaceAll("\\", "/");
    const before = stateOf(b);
    return withFixture(
      b,
      "t223-recheck-trust",
      async (service) => {
        const { response, from } = await recheck(service, sup, () => void fixtureGit(b, sup, ["config", "diff.external", `'${program}'`]));
        expect({ outcome: outcome(response), steps: updateSteps(service, from).length }).toEqual({ outcome: { state: "failed", code: "TRUST_CHANGED" }, steps: 0 });
        expect(stateOf(b)).toEqual(before);
        expect(mutationFrames(service, response.operationId!).at(-1)).toBe("resolved");
      },
      { watchHints: false },
    );
  });

  updateCase(`re-check: without a change, the re-check passes, and the update runs`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-recheck-none", "behind-present");
    envHook(b);
    const oracle = oracleOf(b, "oracle-copy");
    return withFixture(b, "t223-recheck-none", async (service) => {
      const { response } = await recheck(service, superOf(b), () => {});
      expect(outcome(response)).toEqual({ state: "succeeded", code: undefined });
      expect(resultOf(response, "solo").state).toBe("moved");
      expectOracle(b, oracle, 0);
    });
  });

  updateCase(`F29 nested-programs: the nested row ends refused with programs, and the added fsmonitor canary never runs`, SHELL, () => {
    const b = buildF29(gitPath(), "t223-nested-programs", "nested-programs");
    const before = f29State(b);
    const pre = copySuper(b, "pre-update");
    return withFixture(b, "t223-nested-programs", async (service) => {
      const { response } = await updated(service, superOf(b));
      const leaf = resultOf(response, "mid/leaf");
      expect({ state: leaf.state, reason: leaf.reason, text: leaf.text, command: leaf.remedy?.command ?? null }).toEqual({ state: "refused", reason: "programs", text: TEXTS.programs("mid/leaf"), command: null });
      expect(canaryLines(b, "added-fsmonitor")).toEqual([]);
      // Git's own update runs the canaries, so the oracle runs after the canary checks.
      const oracle = oracleOf(b, "oracle-copy", pre);
      expect({ oracle: oracle.exitCode, state: f29State(b) }).toEqual({ oracle: 0, state: oracleExcept(oracle, { keep: before, rows: [["mid/leaf"]] }) });
    });
  });

  updateCase(`F29 row-programs: the second row ends refused with programs, and the changed hook never runs`, SHELL, () => {
    const b = buildF29(gitPath(), "t223-row-programs", "row-programs");
    const before = f29State(b);
    const pre = copySuper(b, "pre-update");
    return withFixture(b, "t223-row-programs", async (service) => {
      const { response } = await updated(service, superOf(b));
      const solo = resultOf(response, "solo");
      expect({ state: solo.state, reason: solo.reason }).toEqual({ state: "refused", reason: "programs" });
      expect(canaryLines(b, "solo-hook").filter((l) => l.startsWith("solo-hook post-checkout"))).toEqual([]);
      // Git's own update runs the canaries, so the oracle runs after the canary checks.
      const oracle = oracleOf(b, "oracle-copy", pre);
      expect({ oracle: oracle.exitCode, state: f29State(b) }).toEqual({ oracle: 0, state: oracleExcept(oracle, { keep: before, rows: [["solo", "solo"]] }) });
    });
  });

  updateCase(`F27 unreachable-target: a listed hook that changes during the first fetch ends the row refused with programs and fetched; no checkout starts, the hook never runs, and the outcome is completed-with-effects`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-fetch-program", "unreachable-target");
    const sup = superOf(b);
    const ran = join(b.root, "hook-ran.txt");
    // Git's own update runs the hook, so the oracle runs before the hook exists.
    const oracle = oracleOf(b, "oracle-copy");
    const head = headOf(b, join(sup, "solo"))!;
    const hook = put(moduleDirOf(b, sup, "solo"), "hooks/post-checkout", `#!/bin/sh\n: > '${ran.replaceAll("\\", "/")}'\n`);
    return withFixture(b, "t223-fetch-program", async (service) => {
      await update();
      const { repositoryId, r } = await reviewedOk(service, sup);
      const release = service.runner.holdStart(once((c) => isAt(sup, "solo")(c) && commandOf(c.arguments)[0] === "fetch"));
      const from = service.runner.calls.length;
      const requestId = sendUpdate(service, repositoryId, r);
      // The held step blocks the update. A response first means that the step never started.
      await until(() => callsSince(service, from).some((c) => isAt(sup, "solo")(c) && commandOf(c.arguments)[0] === "fetch") || service.responseAt.has(requestId), "first fetch", TIMEOUT_MS);
      expect(callsSince(service, from).some((c) => isAt(sup, "solo")(c) && commandOf(c.arguments)[0] === "fetch")).toBe(true);
      writeFileSync(hook, `${readFileSync(hook, "utf8")}# changed\n`);
      release();
      const response = await service.response(requestId);
      const row = resultOf(response, "solo");
      expect({ state: row.state, reason: row.reason, fetched: row.fetched, checkout: callsSince(service, from).filter((c) => cmd(c) === CHECKOUT("solo").join(" ")).length, ran: existsSync(ran) }).toEqual({
        state: "refused",
        reason: "programs",
        fetched: true,
        checkout: 0,
        ran: false,
      });
      expect({ outcome: outcome(response), mid: resultOf(response, "mid").state }).toEqual({ outcome: { state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS" }, mid: "cloned" });
      expectOracle(b, oracle, 0, { heads: { solo: head } });
    });
  });

  updateCase(`F29 copy with submodule.active in mid: a changed fsmonitor canary before the nested active-set read refuses every row of that level with programs; no ls-files starts there, and the parent row keeps its state`, SHELL, () => {
    const b = buildF29(gitPath(), "t223-nested-active", "base");
    const sup = superOf(b);
    const midDir = join(b.root, (b.facts.notes.programs as Record<string, string>).mid!);
    const config = join(midDir, "config");
    fixtureGit(b, b.root, ["config", "--file", config, "submodule.active", "leaf"]);
    // The canary file lies outside the superproject roots, so its program entry has the digest `unchecked` (contract §12 "Trust"). The case changes the configured value.
    const monitor = fixtureGit(b, b.root, ["config", "--file", config, "--get", "core.fsmonitor"]).trimEnd();
    const checkpoint = (c: SubmoduleCheckpoint) => {
      if (c.point === "nested-active-set" && c.path === "mid") fixtureGit(b, b.root, ["config", "--file", config, "core.fsmonitor", `${monitor} changed`]);
    };
    const before = f29State(b);
    const pre = copySuper(b, "pre-update");
    return withFixture(
      b,
      "t223-nested-active",
      async (service) => {
        const { response, from } = await updated(service, sup);
        expect(callsSince(service, from).filter((c) => isAt(sup, "mid")(c) && commandOf(c.arguments)[0] === "ls-files").map((c) => c.arguments)).toEqual([]);
        expect(resultOf(response, "mid/leaf")).toEqual(expect.objectContaining({ state: "refused", reason: "programs" }));
        expect(resultOf(response, "mid").state).toBe("moved");
        // Git's own update runs the canaries, so the oracle runs after the canary checks. It stops after the `ext` clone fails twice, before the `mid` checkout.
        const oracle = oracleOf(b, "oracle-copy", pre);
        expect({ oracle: oracle.exitCode, state: f29State(b) }).toEqual({ oracle: 1, state: oracleExcept(oracle, { keep: before, rows: [["mid/leaf"]], heads: { mid: subsOf(b).mid!.recorded } }) });
      },
      { submoduleCheckpoint: checkpoint },
    );
  });
});

describe("program locations inside the repository (contract §12 \"Trust\")", () => {
  const slashed = (path: string) => path.replaceAll("\\", "/");

  // `super` records the third commit of `solo`, which adds a `post-checkout` file in `folder`. That file writes `ran` into the fixture folder.
  function world(name: string, folder: string, present: boolean, global?: (root: string) => string) {
    const w = miniWorld(name, [{ name: "solo", path: "solo", url: "../solo.git" }], global);
    const solo = join(w.sup.dir, "solo");
    if (present) miniGit(w, w.sup.dir, ["submodule", "update", "--init", "-q"]);
    const src = join(w.root, "src");
    put(src, `${folder}/post-checkout`, `#!/bin/sh\nprintf x >> '${slashed(join(w.root, "ran"))}'\n`);
    miniGit(w, src, ["add", "--chmod=+x", "--", `${folder}/post-checkout`]);
    miniGit(w, src, ["commit", "-q", "-m", "solo 3"]);
    miniGit(w, src, ["push", "-q", w.solo.url, "HEAD:refs/heads/main"]);
    miniGit(w, w.sup.dir, ["update-index", "--cacheinfo", `160000,${miniGit(w, src, ["rev-parse", "HEAD"]).trim()},solo`]);
    miniGit(w, w.sup.dir, ["commit", "-q", "-m", "solo 3"]);
    return { w, solo, ran: () => existsSync(join(w.root, "ran")) };
  }

  const cases: Record<string, { present: boolean; folder: string; key: string; at: string; global?: boolean; arm?: (f: ReturnType<typeof world>) => void }> = {
    "a hooks folder path of a submodule that names its own worktree": {
      present: true,
      folder: "tools",
      key: "core.hooksPath",
      at: "tools",
      arm: ({ w, solo }) => miniGit(w, solo, ["config", "core.hooksPath", slashed(join(solo, "tools"))]),
    },
    "a hooks folder path of the user that names the worktree of a submodule": { present: true, folder: "tools", key: "core.hooksPath", at: "tools", global: true },
    "a hooks folder path of the user that names the worktree of a submodule before its clone": { present: false, folder: "tools", key: "core.hooksPath", at: "tools", global: true },
    "a Git folder of a submodule inside its own worktree": {
      present: true,
      folder: "store/hooks",
      key: "gitdir",
      at: "store",
      arm: ({ w, solo }) => {
        renameSync(join(w.sup.dir, ".git/modules/solo"), join(solo, "store"));
        writeFileSync(join(solo, ".git"), "gitdir: store\n");
        miniGit(w, w.sup.dir, ["config", "--file", join(solo, "store/config"), "core.worktree", ".."]);
        put(solo, "store/info/exclude", "/store/\n");
      },
    },
  };
  for (const [i, [label, c]] of Object.entries(cases).entries()) {
    updateCase(`${label}: the review lists the location as unchecked, and confirmRun goes out first`, SHELL, async () => {
      const name = `t455-place-${i}`;
      const f = world(name, c.folder, c.present, c.global ? (root) => `[core]\n\thooksPath = ${root}/super/solo/${c.at}\n` : undefined);
      c.arm?.(f);
      await withMini(f.w, name, async (service) => {
        const { repositoryId, r } = await reviewedOk(service, f.w.sup.dir);
        const row = rowOf(r, "solo").rowId;
        // A row without its local target commit lists a hooks folder path once more for its unknown nested submodules.
        const count = c.key === "gitdir" ? 1 : 2;
        expect(r.programs.map((p) => ({ row: "rowId" in p && p.rowId === row, key: p.key, program: slashed(p.program).toLowerCase(), digest: p.digest }))).toEqual(
          Array(count).fill({ row: true, key: c.key, program: slashed(join(f.solo, c.at)).toLowerCase(), digest: "unchecked" }),
        );
        service.runner.inject.confirmRun = "declined";
        expect(outcome(await updateSubmodules(service, repositoryId, r))).toEqual({ state: "canceled", code: "CANCELED" });
        expect(confirmRuns(service).map((q) => [q.programCount, q.uncheckedCount])).toEqual([[count, count]]);
        expect(f.ran()).toBe(false);
        service.runner.inject.confirmRun = "approved";
        expect((await updateSubmodules(service, repositoryId, await reviewSubmodules(service, repositoryId))).state).toBe("succeeded");
        expect(f.ran()).toBe(true);
      });
    });
  }

  for (const present of [true, false]) {
    updateCase(`a hooks folder of the user outside the repository adds no program to a ${present ? "present" : "new"} submodule, and no confirmRun goes out`, SHELL, async () => {
      const name = `t455-outside-${present}`;
      const f = world(name, "tools", present, (root) => `[core]\n\thooksPath = ${root}/hooks\n`);
      put(f.w.root, "hooks/post-merge", "#!/bin/sh\nexit 0\n");
      await withMini(f.w, name, async (service) => {
        const { repositoryId, r } = await reviewedOk(service, f.w.sup.dir);
        expect(r.programs).toEqual([]);
        expect((await updateSubmodules(service, repositoryId, r)).state).toBe("succeeded");
        expect(confirmRuns(service)).toEqual([]);
        expect(f.ran()).toBe(false);
      });
    });
  }
});
