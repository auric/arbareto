// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T223: the refusals of `updateSubmodules` before and during the run (contract §12 "Refusals", "Update protocol" step 5).

import { describe, expect } from "bun:test";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { printOrigin } from "../origin";
import { FIXTURE_ROOT, fixtureEnv, ownedGit, useFixtureRoot } from "./fixture-root";
import { reuseFixtures } from "./fixture-template";
import { fixtureGitPath } from "./git-binary";
import { buildF27, buildF28, buildF29, put, type F29Variant } from "./fixtures";
import { fileSha256, refState, submoduleState, workingFileDigests } from "./git-oracle";
import { gitPath, outcome, TIMEOUT_MS, until } from "./hunk-harness";
import { caseTest, once, type SubmoduleCheckpoint } from "./service-harness";
import {
  callsSince,
  checkoutRemedy,
  cloneRemedy,
  commandOf,
  copySuper,
  fixtureGit,
  gitLocation,
  globalEnv,
  miniGit,
  miniWorld,
  oracleOf,
  ranCanaries,
  canaryLines,
  refusalsOf,
  resultOf,
  resultsOf,
  reviewSubmodules,
  STEP_TEXT,
  stateOf,
  superOf,
  TEXTS,
  updateCommand,
  updateSteps,
  updateSubmodules,
  sendUpdate,
  withFixture,
} from "./submodule-harness";
import { SHELL, updateCase, update, reviewedOk, updated, isAt, cmd, confirmRuns, CHECKOUT, subsOf, headOf, keptOf, expectOracle, f29State, withMini } from "./submodule-update-harness";

printOrigin("../../src/contracts/submodules.ts", import.meta.dir);

useFixtureRoot();
reuseFixtures();

describe("refusals before and during the run (contract §12 \"Refusals\", \"Update protocol\" step 5)", () => {
  // `updateSubmodules` refuses while a review refusal holds. The review still issues a token (implementer assumption).
  for (const variant of ["update-command", "remote-name"] as const) {
    updateCase(`F28 ${variant}: updateSubmodules refuses with UNSUPPORTED_SUBMODULE, no update process starts, and the canary never runs`, SHELL, () => {
      const b = buildF28(gitPath(), `t223-refuse-${variant}`, variant);
      const before = stateOf(b);
      return withFixture(b, `t223-refuse-${variant}`, async (service) => {
        await update();
        const { repositoryId } = await service.register(superOf(b));
        const r = await reviewSubmodules(service, repositoryId);
        const from = service.runner.calls.length;
        const response = await updateSubmodules(service, repositoryId, r);
        expect({ code: response.code, steps: updateSteps(service, from).length, canaries: ranCanaries(b) }).toEqual({ code: "UNSUPPORTED_SUBMODULE", steps: 0, canaries: [] });
        expect(stateOf(b)).toEqual(before);
      });
    });
  }

  updateCase(`F28 folder: updateSubmodules refuses with folder-not-empty, no process starts, and the modified and the untracked file keep their bytes`, SHELL, () => {
    const b = buildF28(gitPath(), "t223-folder", "folder");
    const folder = b.facts.notes.folder as { path: string; files: Record<string, string> };
    const before = stateOf(b);
    return withFixture(b, "t223-folder", async (service) => {
      await update();
      const { repositoryId } = await service.register(superOf(b));
      const r = await reviewSubmodules(service, repositoryId);
      const from = service.runner.calls.length;
      const response = await updateSubmodules(service, repositoryId, r);
      expect({ code: response.code, reasons: refusalsOf(response).map((x) => x.reason), steps: updateSteps(service, from).length }).toEqual({ code: "UNSUPPORTED_SUBMODULE", reasons: ["folder-not-empty"], steps: 0 });
      expect(Object.fromEntries(Object.keys(folder.files).map((f) => [f, fileSha256(join(superOf(b), folder.path, f))]))).toEqual(folder.files);
      expect(stateOf(b)).toEqual(before);
    });
  });

  updateCase(`F28 moved-folder: after the test moves the folder out, the update reaches the recorded commit, and the moved folder keeps every byte`, SHELL, () => {
    const b = buildF28(gitPath(), "t223-moved-folder", "moved-folder");
    const sup = superOf(b);
    const moved = join(b.root, "moved-solo");
    renameSync(join(sup, "solo"), moved);
    const bytes = workingFileDigests(moved);
    const oracle = oracleOf(b, "oracle-copy");
    return withFixture(b, "t223-moved-folder", async (service) => {
      await updated(service, sup);
      expect({ head: headOf(b, join(sup, "solo")), moved: workingFileDigests(moved) }).toEqual({ head: subsOf(b).solo!.recorded, moved: bytes });
      expectOracle(b, oracle, 0);
    });
  });

  updateCase(`F28 prune: the fetch removes the remote-tracking ref; the row ends refused with unsaved-commits and fetched, HEAD stays, no checkout starts, and the outcome is completed-with-effects`, SHELL, () => {
    const b = buildF28(gitPath(), "t223-prune", "prune");
    const sup = superOf(b);
    const prune = b.facts.notes.prune as { head: string; ref: string };
    const oracle = oracleOf(b, "oracle-copy");
    return withFixture(b, "t223-prune", async (service) => {
      const { response, from } = await updated(service, sup);
      const row = resultOf(response, "solo");
      expect({ state: row.state, reason: row.reason, fetched: row.fetched }).toEqual({ state: "refused", reason: "unsaved-commits", fetched: true });
      expect({ head: headOf(b, join(sup, "solo")), ref: prune.ref in refState(gitPath(), join(sup, "solo")).refs }).toEqual({ head: prune.head, ref: false });
      expect(callsSince(service, from).filter((c) => cmd(c) === CHECKOUT("solo").join(" ")).length).toBe(0);
      expect({ outcome: outcome(response), mid: resultOf(response, "mid").state }).toEqual({ outcome: { state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS" }, mid: "cloned" });
      expectOracle(b, oracle, 0, { heads: { solo: prune.head } });
    });
  });

  updateCase(`F28 keep: without fetch.prune, the row moves to its recorded commit`, SHELL, () => {
    const b = buildF28(gitPath(), "t223-keep", "keep");
    const oracle = oracleOf(b, "oracle-copy");
    return withFixture(b, "t223-keep", async (service) => {
      const { response } = await updated(service, superOf(b));
      expect({ state: resultOf(response, "solo").state, newCommit: resultOf(response, "solo").newCommit }).toEqual({ state: "moved", newCommit: subsOf(b).solo!.recorded });
      expectOracle(b, oracle, 0);
    });
  });

  // Contract §12 step 5 folder check: an untracked file that appears before the folder check of a `reuse` row.
  for (const [label, build] of [
    ["F27 deinit-kept reuse row", (n: string) => buildF27(gitPath(), n, "deinit-kept")],
    ["F28 moved-folder row without a kept HEAD", (n: string) => buildF28(gitPath(), n, "moved-folder")],
  ] as const) {
    updateCase(`folder re-check, ${label}: a file added after the preflight ends the row refused with folder-not-empty; no process starts for it, the file keeps its bytes, and the other rows continue`, SHELL, () => {
      const name = `t223-folder-recheck-${label.startsWith("F27") ? "kept" : "moved"}`;
      const b = build(name);
      const sup = superOf(b);
      if (b.id === "F28") renameSync(join(sup, "solo"), join(b.root, "moved-solo"));
      mkdirSync(join(sup, "solo"), { recursive: true });
      const added = join(sup, "solo", "added.txt");
      const checkpoint = (c: SubmoduleCheckpoint) => {
        if (c.point === "folder-check" && c.path === "solo") writeFileSync(added, "added after the preflight\n");
      };
      const before = stateOf(b);
      const oracle = oracleOf(b, "oracle-copy");
      return withFixture(
        b,
        name,
        async (service) => {
          const { response, from } = await updated(service, sup);
          const row = resultOf(response, "solo");
          expect({ state: row.state, reason: row.reason, text: row.text }).toEqual({ state: "refused", reason: "folder-not-empty", text: TEXTS.folderNotEmpty("solo") });
          expect(callsSince(service, from).filter((c) => c.arguments.includes(":(literal)solo") || isAt(sup, "solo")(c)).map((c) => c.arguments)).toEqual([]);
          expect(readFileSync(added, "utf8")).toBe("added after the preflight\n");
          expect(resultOf(response, "mid").state).toBe("cloned");
          expectOracle(b, oracle, 0, { keep: before, rows: [["solo", subsOf(b).solo!.name]] });
        },
        { submoduleCheckpoint: checkpoint },
      );
    });
  }

  updateCase(`F27 deinit-kept: the reuse row without a connect step runs its check reads with --git-dir and --work-tree of the kept folder, never in the superproject`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-reuse-check", "deinit-kept");
    const kept = keptOf(b, "solo");
    return withFixture(b, "t223-reuse-check", async (service) => {
      const { from } = await updated(service, superOf(b));
      const checks = callsSince(service, from).filter((c) => cmd(c) === "for-each-ref --contains=HEAD --count=1 --format=%(refname)" || cmd(c) === "rev-parse --verify -q HEAD");
      const inKept = (c: { arguments: readonly string[] }) =>
        c.arguments.some((a) => a.startsWith("--git-dir=") && relative(kept, a.slice(10)) === "") && c.arguments.some((a) => a.startsWith("--work-tree=") && relative(kept, a.slice(12)) === "");
      expect(checks.filter(inKept).length).toBeGreaterThanOrEqual(2);
      expect(checks.filter((c) => cmd(c) === "for-each-ref --contains=HEAD --count=1 --format=%(refname)" && gitLocation(c.arguments) === null).map((c) => c.arguments)).toEqual([]);
    });
  });

  updateCase(`F27 kept-remote: Cancel after the connect step leaves the row connected, and the outcome is failed-with-effects, not canceled`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-connect-cancel", "kept-remote");
    const sup = superOf(b);
    // Git's own connect step in a copy: the step command that the row runs first.
    const copy = copySuper(b, "connect-copy");
    const connect = Bun.spawnSync([fixtureGitPath(gitPath()), "--no-lazy-fetch", "-c", "fetch.recurseSubmodules=no", ...CHECKOUT("solo")], { cwd: copy, env: fixtureEnv(globalEnv(b)), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    expect(connect.exitCode).toBe(128);
    const connected = stateOf(b, copy);
    const oracle = oracleOf(b, "oracle-copy");
    return withFixture(b, "t223-connect-cancel", async (service) => {
      await update();
      const { repositoryId, r } = await reviewedOk(service, sup);
      const release = service.runner.holdStart(once((c) => isAt(sup, "solo")(c) && commandOf(c.arguments)[0] === "fetch"));
      const from = service.runner.calls.length;
      const requestId = sendUpdate(service, repositoryId, r);
      // The held step blocks the update. A response first means that the step never started.
      await until(() => callsSince(service, from).some((c) => isAt(sup, "solo")(c) && commandOf(c.arguments)[0] === "fetch") || service.responseAt.has(requestId), "first fetch", TIMEOUT_MS);
      expect(callsSince(service, from).some((c) => isAt(sup, "solo")(c) && commandOf(c.arguments)[0] === "fetch")).toBe(true);
      await service.cancel(await service.operationId(requestId));
      release();
      const response = await service.response(requestId);
      expect({ outcome: outcome(response), connected: resultOf(response, "solo").connected }).toEqual({ outcome: { state: "failed-with-effects", code: "FAILED_WITH_EFFECTS" }, connected: true });
      // The rows before `solo` end as in Git's own update. The `solo` row ends as after Git's own connect step.
      expectOracle(b, oracle, 0, { keep: connected, rows: [["solo", "solo"]] });
    });
  });

  for (const variant of ["gitdir-extension", "gitdir-outside", "gitdir-nested"] as const satisfies readonly F29Variant[]) {
    updateCase(`F29 ${variant}: the update refuses with gitdir-config and its update command; no process starts, confirmRun never goes out, and no canary runs`, SHELL, () => {
      const b = buildF29(gitPath(), `t223-${variant}`, variant);
      const sup = superOf(b);
      const path = b.facts.notes.gitdirConfig as string | undefined;
      const before = f29State(b);
      return withFixture(b, `t223-${variant}`, async (service) => {
        await update();
        const { repositoryId } = await service.register(sup);
        const r = await reviewSubmodules(service, repositoryId);
        const from = service.runner.calls.length;
        const response = await updateSubmodules(service, repositoryId, r);
        const refusal = refusalsOf(response).find((x) => x.reason === "gitdir-config");
        expect({ code: response.code, text: refusal?.text, command: refusal?.remedy?.command ?? null }).toEqual({ code: "UNSUPPORTED_SUBMODULE", text: TEXTS.gitdirConfig, command: updateCommand(sup, path) });
        expect({ steps: updateSteps(service, from).length, confirmRuns: confirmRuns(service).length, canaries: ranCanaries(b) }).toEqual({ steps: 0, confirmRuns: 0, canaries: [] });
        expect(f29State(b)).toEqual(before);
      });
    });
  }

  updateCase(`F29 base: the ext:: row fails, its canary never runs, and the row carries an outputTail and the clone remedy`, SHELL, () => {
    const b = buildF29(gitPath(), "t223-ext", "base");
    const sup = superOf(b);
    return withFixture(b, "t223-ext", async (service) => {
      const { response } = await updated(service, sup);
      const row = resultOf(response, "ext");
      expect({ state: row.state, tail: typeof row.outputTail, remedy: row.remedy }).toEqual({ state: "failed", tail: "string", remedy: { command: cloneRemedy(sup, "ext"), text: STEP_TEXT.clone } });
      // Feature 004 contract Δ12: the runner end gives the nonzero exit code of the failed clone step.
      expect({ exitCode: typeof row.exitCode, nonzero: (row.exitCode ?? 0) > 0 }).toEqual({ exitCode: "number", nonzero: true });
      expect(canaryLines(b, "ext-url")).toEqual([]);
    });
  });

  updateCase(`F29 base without protocol.file.allow: a file clone row and a fetching row fail, each with the stderr line of Git's own update in its outputTail (research.md R14 S21)`, SHELL, () => {
    const b = buildF29(gitPath(), "t223-no-file", "base");
    const sup = superOf(b);
    // Git's own update of each row in a copy, with the same owned global file.
    const copy = copySuper(b, "oracle-no-file");
    const noFile = { GIT_CONFIG_GLOBAL: join(b.root, b.facts.notes.globalNoFile as string) };
    const own = (args: string[], cwd: string, env = {}) => Bun.spawnSync([fixtureGitPath(gitPath()), "-c", "core.fsmonitor=false", ...args], { cwd, env: fixtureEnv({ ...noFile, ...env }), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const lines = (text: string) => text.split(/\r?\n/).filter((l) => l !== "" && !l.includes(copy.replaceAll("\\", "/")) && !l.includes(copy));
    // The clone row runs Git's own `submodule update`. The fetching row runs its own fetch steps, so its tail holds the fallback fetch of Git's own update without the `submodule--helper` lines.
    // git-submodule.sh sets `GIT_PROTOCOL_FROM_USER=0` for that fetch (contract §12 "Environment and console").
    const expected = {
      solo: lines(own(["submodule", "update", "--init", "--", "solo"], copy).stderr.toString()),
      mid: lines(own(["fetch", "origin", subsOf(b).mid!.recorded], join(copy, "mid"), { GIT_PROTOCOL_FROM_USER: "0" }).stderr.toString()),
    };
    expect({ solo: expected.solo.length > 0, mid: expected.mid.length > 0 }).toEqual({ solo: true, mid: true });
    return withFixture(
      b,
      "t223-no-file",
      async (service) => {
        const { response } = await updated(service, sup);
        for (const path of ["solo", "mid"] as const) {
          const row = resultOf(response, path);
          expect({ path, state: row.state }).toEqual({ path, state: "failed" });
          for (const line of expected[path]) expect({ path, line, inTail: (row.outputTail ?? "").split("\n").includes(line) }).toEqual({ path, line, inTail: true });
        }
      },
      {},
      "globalNoFile",
    );
  });

  updateCase(`F29 base: the hook URL token appears only as <redacted>, never in a log, a diagnostic, or a progress event`, SHELL, () => {
    const b = buildF29(gitPath(), "t223-hook-token", "base");
    return withFixture(b, "t223-hook-token", async (service) => {
      await updated(service, superOf(b));
      for (const [where, value] of [
        ["responses", service.responses],
        ["log", service.log()],
        ["progress", service.progress],
      ] as const)
        expect({ where, token: JSON.stringify(value).includes("TOKEN") }).toEqual({ where, token: false });
    });
  });

  updateCase(`F28 blocked: the blocked row states failed with its HEAD and edit intact, the other row moves, every process runs, and the outcome is failed-with-effects`, SHELL, () => {
    const b = buildF28(gitPath(), "t223-blocked", "blocked");
    const sup = superOf(b);
    const blocked = b.facts.notes.blocked as { path: string; edited: string; moves: string };
    const head = headOf(b, join(sup, blocked.path));
    const edit = fileSha256(join(sup, blocked.path, blocked.edited));
    const oracle = oracleOf(b, "oracle-copy");
    return withFixture(b, "t223-blocked", async (service) => {
      const { response, from } = await updated(service, sup);
      expect(outcome(response)).toEqual({ state: "failed-with-effects", code: "FAILED_WITH_EFFECTS" });
      const row = resultOf(response, blocked.path);
      expect({ state: row.state, head: headOf(b, join(sup, blocked.path)), edit: fileSha256(join(sup, blocked.path, blocked.edited)) }).toEqual({ state: "failed", head, edit });
      expect(row.remedy).toEqual({ command: checkoutRemedy(sup, blocked.path), text: STEP_TEXT.checkout });
      expect(resultOf(response, blocked.moves).state).toBe("moved");
      expect(callsSince(service, from).filter((c) => cmd(c) === CHECKOUT(blocked.path).join(" ")).length).toBe(1);
      expectOracle(b, oracle, 1);
    });
  });

  updateCase(`F28 unregistered-block: the row ends failed with registered, and the outcome is failed-with-effects`, SHELL, () => {
    const b = buildF28(gitPath(), "t223-registered", "unregistered-block");
    const oracle = oracleOf(b, "oracle-copy");
    return withFixture(b, "t223-registered", async (service) => {
      const { response } = await updated(service, superOf(b));
      const row = resultOf(response, "solo");
      expect({ state: row.state, registered: row.registered, outcome: outcome(response) }).toEqual({ state: "failed", registered: true, outcome: { state: "failed-with-effects", code: "FAILED_WITH_EFFECTS" } });
      expectOracle(b, oracle, 1);
    });
  });

  updateCase(`nested registered: a nested clone that registers and then fails carries registered against its level-read baseline`, SHELL, () => {
    const b = buildF27(gitPath(), "t223-nested-registered", "base");
    const sup = superOf(b);
    // A new `mid` commit whose `.gitmodules` URL of `leaf` names a missing folder. The superproject records it.
    const midSrc = join(b.root, "src", "mid");
    fixtureGit(b, midSrc, ["config", "--file", ".gitmodules", "submodule.leaf.url", "../missing-leaf.git"]);
    // The source has no `leaf` folder, so `commit -a` would drop the `leaf` gitlink.
    fixtureGit(b, midSrc, ["add", "--", ".gitmodules"]);
    fixtureGit(b, midSrc, ["commit", "-q", "-m", "missing leaf"]);
    fixtureGit(b, midSrc, ["push", "-q", "origin", "HEAD:refs/heads/main"]);
    const mid = fixtureGit(b, midSrc, ["rev-parse", "HEAD"]).trim();
    ownedGit(gitPath(), FIXTURE_ROOT, sup, ["update-index", "-z", "--index-info"], { input: Buffer.from(`160000 ${mid} 0\tmid\0`) });
    fixtureGit(b, sup, ["commit", "-q", "-m", "record mid"]);
    const oracle = oracleOf(b, "oracle-copy");
    return withFixture(b, "t223-nested-registered", async (service) => {
      const { response } = await updated(service, sup);
      const leaf = resultOf(response, "mid/leaf");
      expect({ state: leaf.state, registered: leaf.registered, found: leaf.found }).toEqual({ state: "failed", registered: true, found: true });
      expectOracle(b, oracle, 1);
    });
  });

  updateCase(`a run whose only row ends refused without a change gives completed-with-effects`, SHELL, () => {
    const w = miniWorld("t223-only-refused", [{ name: "solo", path: "solo", url: "../solo.git", at: "second" }]);
    miniGit(w, w.sup.dir, ["submodule", "update", "--init", "-q", "--", "solo"]);
    miniGit(w, join(w.sup.dir, "solo"), ["checkout", "-q", "--detach", w.solo.first]);
    const hook = put(resolve(w.sup.dir, miniGit(w, w.sup.dir, ["rev-parse", "--git-path", "modules/solo"]).trim()), "hooks/post-checkout", "#!/bin/sh\nexit 0\n");
    const sup = w.sup.dir;
    const before = submoduleState(gitPath(), sup, w.env);
    return withMini(w, "t223-only-refused", async (service) => {
      await update();
      const { repositoryId, r } = await reviewedOk(service, sup);
      // The third `rev-parse --verify -q HEAD` in `solo` is the step 5 check: the preflight and the step 3 re-check run it first.
      // The double checks one call more than once, so the count keeps each call object once.
      const seen = new Set<object>();
      const release = service.runner.holdStart((c) => {
        if (isAt(sup, "solo")(c) && cmd(c) === "rev-parse --verify -q HEAD") seen.add(c);
        return seen.size === 3 && [...seen].at(-1) === c;
      });
      const from = service.runner.calls.length;
      const requestId = sendUpdate(service, repositoryId, r);
      // The held step blocks the update. A response first means that the step never started.
      await until(() => seen.size >= 3 || service.responseAt.has(requestId), "step 5 check", TIMEOUT_MS);
      expect(seen.size >= 3).toBe(true);
      writeFileSync(hook, "#!/bin/sh\nexit 1\n");
      release();
      const response = await service.response(requestId);
      expect({ outcome: outcome(response), rows: resultsOf(response).map((x) => [x.path, x.state, x.reason]), checkout: callsSince(service, from).filter((c) => cmd(c) === CHECKOUT("solo").join(" ")).length }).toEqual({
        outcome: { state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS" },
        rows: [["solo", "refused", "programs"]],
        checkout: 0,
      });
      expect(submoduleState(gitPath(), sup, w.env)).toEqual(before);
    });
  });

  // research.md R14 S38: Git dies on such an entry before a write. The review refuses only rows, so the run fails.
  // Contract §12 "Refusals": the started clone step sets `connected`, which is an effect.
  for (const value of ["!true", "foo"]) {
    caseTest("T230", `F27 update-none with an unmapped .gitmodules entry whose update is ${value}: the review passes, the clone and register rows fail, no submodule.* key appears, and the started clone step makes the outcome failed-with-effects`, SHELL, () => {
      const name = `t230-unmapped-update-${value === "foo" ? "foo" : "command"}`;
      const b = buildF27(gitPath(), name, "update-none");
      const sup = superOf(b);
      for (const [key, v] of [
        ["path", "ghost"],
        ["url", "../ghost.git"],
        ["update", value],
      ])
        fixtureGit(b, sup, ["config", "--file", ".gitmodules", `submodule.ghost.${key}`, v!]);
      const keys = () => fixtureGit(b, sup, ["config", "--local", "--get-regexp", "^submodule\\."], [0, 1]);
      expect(keys()).toBe("");
      const oracle = oracleOf(b, "oracle-copy");
      return withFixture(b, name, async (service) => {
        const { repositoryId, r } = await reviewedOk(service, sup);
        expect(r.rows.map((x) => [x.path, x.action]).sort()).toEqual([
          ["mid", "clone"],
          ["solo", "skip"],
        ]);
        await update();
        const response = await updateSubmodules(service, repositoryId, r);
        expect({ outcome: outcome(response), rows: resultsOf(response).map((x) => [x.path, x.state, x.connected, x.registered]).sort(), keys: keys() }).toEqual({
          outcome: { state: "failed-with-effects", code: "FAILED_WITH_EFFECTS" },
          rows: [
            ["mid", "failed", true, false],
            ["solo", "failed", false, false],
          ],
          keys: "",
        });
        expectOracle(b, oracle, 128);
      });
    }, TIMEOUT_MS);
  }
});
