// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T222: the programs, the token, and the row order of `reviewSubmodules` (contract §12 "Trust", "Update protocol" step 2, 004 FR-077).

import { afterEach, describe, expect, spyOn } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { APPROVAL_LIFETIME_MS, SUBMODULE_REVIEW_SUBMODULES } from "../../src/contracts/limits";
import type { SubmoduleAction } from "../../src/contracts/submodules";
import * as approvalsModule from "../../src/git-service/approvals";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { reuseFixtures } from "./fixture-template";
import { buildF27, buildF29, put, type Built, type F27Variant } from "./fixtures";
import { fileSha256 } from "./git-oracle";
import { gitPath, outcome, readOk, SUCCEEDED, TIMEOUT_MS, until } from "./hunk-harness";
import { caseTest, heldTimers, restoreHeldTimers, NO_TOTAL_DEADLINE_WAIT_MS, type Service } from "./service-harness";
import {
  actionsOf,
  callsSince,
  commandOf,
  fixtureGit,
  insideSubmodule,
  isReviewRead,
  moduleDirOf,
  ranCanaries,
  resultsOf,
  reviewSubmodules,
  rowOf,
  submoduleCalls,
  superOf,
  TEXTS,
  treeWorld,
  underTestSubmodule,
  updateSteps,
  updateSubmodules,
  withFixture,
  type SubmoduleReview,
} from "./submodule-harness";
import { SHELL, reviewCase, review, reviewed, reviewedTree, withTree } from "./submodule-review-harness";

printOrigin("../../src/contracts/submodules.ts", import.meta.dir);

useFixtureRoot();
reuseFixtures();
afterEach(restoreHeldTimers);

describe("programs (contract §12 \"Trust\")", () => {
  // The script file of a canary: `<root>/canaries/<name>.sh` beside its log.
  const script = (b: Built, name: string) => join(b.root, b.facts.canaries[name]!.replace(/\.log$/, ".sh"));
  const gitDirOf = (b: Built, label: string) => join(b.root, (b.facts.notes.programs as Record<string, string>)[label]!);
  const hookDigests = (b: Built, label: string) => (b.facts.notes.hookEvents as string[]).map((e) => fileSha256(join(gitDirOf(b, label), "hooks", e)));
  // The `programCanaries` keys as `config list` names them, and whether the §7 value display allowlist shows the value.
  // Feature 003 contract Δ7 adds the transport programs to the allowlist.
  const CANARY_KEYS: [key: string, canary: string, shown: boolean][] = [
    ["core.fsmonitor", "fsmonitor", true],
    ["filter.f29.clean", "clean", true],
    ["filter.f29.smudge", "smudge", true],
    ["core.sshcommand", "ssh", true],
    ["credential.helper", "credential", true],
    ["remote.origin.uploadpack", "uploadpack", true],
  ];
  // Contract §7 "Program file digests": the canary scripts lie outside every root, so each entry is `unchecked` with its location.
  const expectOutsideCanaries = (b: Built, r: SubmoduleReview, label: string) => {
    const config = join(gitDirOf(b, label), "config");
    for (const [key, canary, shown] of CANARY_KEYS) {
      const entries = r.programs.filter((p) => p.key === key && p.origin.startsWith("file:") && relative(config, p.origin.slice(5)) === "").map((p) => ({ program: p.program, digest: p.digest }));
      expect({ label, key, entries: [...new Set(entries.map((e) => JSON.stringify(e)))] }).toEqual({ label, key, entries: [JSON.stringify({ program: shown ? script(b, `${label}-${canary}`) : "", digest: "unchecked" })] });
    }
  };

  reviewCase(`F29 base: the review lists every canary program with its origin and digest, and no canary runs during the review`, () => {
    const b = buildF29(gitPath(), "t222-programs-base", "base");
    return withFixture(b, "t222-programs-base", async (service) => {
      const { r } = await reviewed(service, b);
      expect(ranCanaries(b)).toEqual([]);
      const digests = r.programs.map((p) => p.digest);
      for (const label of ["mid", "mid-leaf"]) {
        for (const d of hookDigests(b, label)) expect({ label, d, listed: digests.includes(d) }).toEqual({ label, d, listed: true });
        expectOutsideCanaries(b, r, label);
      }
      expect(r.programs.every((p) => p.origin !== "")).toBe(true);
      expect(r.programs.filter((p) => p.key === "core.fsmonitor").map((p) => [p.program, p.digest]).sort()).toEqual([[script(b, "mid-fsmonitor"), "unchecked"], [script(b, "mid-leaf-fsmonitor"), "unchecked"]].sort());
    });
  });

  reviewCase(`F29 relative-hooks: the review lists one unchecked hooks directory for each clone, reuse, checkout, and fetch-checkout row, and one more for a row without its local target commit`, () => {
    const b = buildF29(gitPath(), "t222-programs-relative", "relative-hooks");
    const paths = Object.keys(b.facts.notes.rows as Record<string, string>);
    const target = (b.facts.notes.commits as { B: string }).B;
    // Contract §12 "Review reads": without a local target commit, the nested submodules stay unknown until the update fetches.
    const local = (path: string) => {
      const dir = moduleDirOf(b, superOf(b), path);
      return existsSync(dir) && fixtureGit(b, b.root, ["--git-dir", dir, "rev-parse", "--verify", "-q", `${target}^{commit}`], [0, 1]).trim() === target;
    };
    const expected = paths.map((path) => ({ path, keys: local(path) ? ["core.hooksPath"] : ["core.hooksPath", "core.hooksPath"] }));
    expect(expected.filter((e) => e.keys.length === 2).length).toBeGreaterThan(0);
    return withFixture(b, "t222-programs-relative", async (service) => {
      const { r } = await reviewed(service, b);
      expect(actionsOf(r)).toEqual(b.facts.notes.rows as Record<string, SubmoduleAction>);
      const unchecked = r.programs.filter((p) => p.digest === "unchecked");
      const perRow = paths.map((path) => ({ path, keys: unchecked.filter((p) => "rowId" in p && p.rowId === rowOf(r, path).rowId).map((p) => p.key) }));
      expect(perRow).toEqual(expected);
    });
  });

  // `--git-dir=<folder>` and `--work-tree=<folder>` of each `rev-parse --absolute-git-dir` call, as folder paths.
  // T148: a row read prints the Git directory and the hooks path in one process, and the walk starts no read in that directory.
  const walkReads = (service: Service) =>
    callsSince(service)
      .filter((c) => ["rev-parse --absolute-git-dir", "rev-parse --absolute-git-dir --git-path hooks"].includes(commandOf(c.arguments).join(" ")))
      .map((c) => ({ gitDir: c.arguments.find((a) => a.startsWith("--git-dir="))?.slice(10), workTree: c.arguments.find((a) => a.startsWith("--work-tree="))?.slice(12) }));

  reviewCase(`F29 kept-folder: the review lists the canaries of the top-level and the nested kept Git folder, reads each with --git-dir=<folder> --work-tree=<folder>, skips the non-Git folder, and finds the name with /`, () => {
    const b = buildF29(gitPath(), "t222-programs-kept", "kept-folder");
    const keptDirs = Object.values(b.facts.notes.kept as Record<string, string>).map((d) => join(b.root, d));
    const nonGit = join(b.root, b.facts.notes.nonGitFolder as string);
    return withFixture(b, "t222-programs-kept", async (service) => {
      const { r } = await reviewed(service, b);
      expect(ranCanaries(b)).toEqual([]);
      const digests = r.programs.map((p) => p.digest);
      for (const label of ["mid", "mid-leaf"]) {
        for (const d of hookDigests(b, label)) expect({ label, listed: digests.includes(d) }).toEqual({ label, listed: true });
        expectOutsideCanaries(b, r, label);
      }
      const reads = walkReads(service);
      for (const dir of keptDirs) expect({ dir, read: reads.some((x) => x.gitDir !== undefined && relative(dir, x.gitDir) === "" && x.workTree !== undefined && relative(dir, x.workTree) === "") }).toEqual({ dir, read: true });
      expect(r.programs.filter((p) => "gitDirectory" in p && !relative(nonGit, p.gitDirectory).startsWith(".."))).toEqual([]);
    });
  });

  reviewCase(`F29 kept-nested: the review lists the canaries of the nested kept folder inside an initialized submodule`, () => {
    const b = buildF29(gitPath(), "t222-programs-kept-nested", "kept-nested");
    return withFixture(b, "t222-programs-kept-nested", async (service) => {
      const { r } = await reviewed(service, b);
      expect(ranCanaries(b)).toEqual([]);
      const digests = r.programs.map((p) => p.digest);
      for (const d of hookDigests(b, "mid-leaf")) expect(digests).toContain(d);
      expectOutsideCanaries(b, r, "mid-leaf");
    });
  });

  // Contract §12 "Trust": a submodule listing uses the superproject roots as the repository directories.
  // A global `core.sshCommand` in the superproject worktree runs during each fetch, so each fetching row lists it with its digest.
  for (const [variant, action] of [["base", "clone"], ["behind-fetch", "fetch-checkout"], ["kept-remote", "reuse"]] as const) {
    reviewCase(`F27 ${variant}: a global core.sshCommand in the superproject worktree is listed with its digest in the ${action} row`, () => {
      const b = buildF27(gitPath(), `t222-programs-super-roots-${variant}`, variant);
      const ssh = put(superOf(b), "tools/ssh.sh", "#!/bin/sh\nexit 1\n").replaceAll("\\", "/");
      appendFileSync(join(b.root, b.facts.notes.globalConfig as string), `[core]\n\tsshCommand = '${ssh}'\n`);
      return withFixture(b, `t222-programs-super-roots-${variant}`, async (service) => {
        const { r } = await reviewed(service, b);
        const row = rowOf(r, "solo");
        const listed = r.programs.filter((p) => "rowId" in p && p.rowId === row.rowId && p.key === "core.sshcommand").map((p) => p.digest);
        expect({ action: row.action, listed }).toEqual({ action, listed: [fileSha256(ssh)] });
      });
    });
  }

  // Contract §12 "Trust" and §6 "File facts": a submodule Git directory outside the superproject roots gives locations only, with digest `unchecked`.
  reviewCase(`F27 behind-present with the solo Git directory outside the superproject: its hooks folder and a global program in it are unchecked locations`, () => {
    const b = buildF27(gitPath(), "t222-programs-outside-gitdir", "behind-present");
    const sup = superOf(b);
    const inside = moduleDirOf(b, sup, "solo");
    const moved = join(b.root, "outside-solo.git");
    renameSync(inside, moved);
    const slash = (p: string) => p.replaceAll("\\", "/");
    writeFileSync(join(sup, "solo", ".git"), `gitdir: ${slash(moved)}\n`);
    fixtureGit(b, b.root, ["config", "--file", join(moved, "config"), "core.worktree", slash(join(sup, "solo"))]);
    const helper = slash(put(moved, "cred.sh", "#!/bin/sh\nexit 2\n"));
    appendFileSync(join(b.root, b.facts.notes.globalConfig as string), `[credential]\n\thelper = ${helper}\n`);
    return withFixture(b, "t222-programs-outside-gitdir", async (service) => {
      const { r } = await reviewed(service, b);
      const row = rowOf(r, "solo");
      const listed = r.programs.filter((p) => "rowId" in p && p.rowId === row.rowId && (p.key === "core.hooksPath" || p.key === "credential.helper")).map((p) => ({ key: p.key, at: p.key === "core.hooksPath" ? relative(join(moved, "hooks"), p.program) : "", digest: p.digest }));
      expect({ action: row.action, listed }).toEqual({ action: "checkout", listed: expect.arrayContaining([{ key: "core.hooksPath", at: "", digest: "unchecked" }, { key: "credential.helper", at: "", digest: "unchecked" }]) });
      expect(listed).toHaveLength(2);
    });
  });

  // No seam lowers the §5 bound, so the copy holds one folder more than SUBMODULE_REVIEW_SUBMODULES under `modules`. The walk runs Git in series for each folder,
  // so Git reads only the first one. The other equal folders get its exit code from the runner double.
  // Contract §5 "Ordinary read deadline": `reviewSubmodules` has no total read deadline. The test runs each read deadline timer while the walk waits at the first folder.
  reviewCase(`T382: a modules walk above ${SUBMODULE_REVIEW_SUBMODULES} folders gives limit after the read deadline passes`, async () => {
    const READ_DEADLINE = 3_000;
    const b = buildF27(gitPath(), "t382-programs-walk", "base");
    const modules = join(superOf(b), ".git", "modules", "walk");
    for (let i = 0; i <= SUBMODULE_REVIEW_SUBMODULES; i++) mkdirSync(join(modules, `f${i}`), { recursive: true });
    const folderOf = (args: readonly string[]) => args.map((arg) => /[\\/]modules[\\/]walk[\\/](f\d+)$/.exec(arg)?.[1]).find((name) => name !== undefined);
    const timers = heldTimers(READ_DEADLINE);
    try {
      await withFixture(
        b,
        "t382-programs-walk",
        async (service) => {
          const walked: string[] = [];
          service.runner.inject.exit = (call) => {
            const name = folderOf(call.arguments);
            if (name === undefined) return undefined;
            walked.push(name);
            return name === "f0" ? undefined : 128;
          };
          const isFirst = (c: { arguments: readonly string[] }) => folderOf(c.arguments) === "f0";
          const release = service.runner.holdStart(isFirst);
          try {
            const pending = reviewed(service, b);
            await until(() => service.runner.calls.some(isFirst), "the first walk read", NO_TOTAL_DEADLINE_WAIT_MS);
            // The registration and the workspace read armed theirs, so the seam works.
            expect(timers.fire()).toBeGreaterThan(0);
            release();
            const { r } = await pending;
            expect({ state: r.response.state, code: r.response.code, refusals: r.refusals.map((x) => ({ reason: x.reason, text: x.text })) }).toEqual({ state: "succeeded", code: undefined, refusals: [{ reason: "limit", text: TEXTS.limit }] });
            expect(service.runner.calls.find(isFirst)!.exit?.exitCode).toBe(128);
            // Contract Δ12 "Submodule count": each row, the folder `walk`, and each `f<i>` count, so the walk stops at the bound.
            expect({ distinct: new Set(walked).size === walked.length, count: walked.length }).toEqual({ distinct: true, count: SUBMODULE_REVIEW_SUBMODULES - 1 - r.rows.length });
          } finally {
            release();
            service.runner.inject.exit = undefined;
          }
        },
        { readDeadlineMs: READ_DEADLINE },
      );
    } finally {
      timers.restore();
    }
  });

  reviewCase(`F29 base: inside submodules, the runner sees only the review reads, each with --no-lazy-fetch --no-optional-locks first`, () => {
    const b = buildF29(gitPath(), "t222-programs-reads", "base");
    return withFixture(b, "t222-programs-reads", async (service) => {
      await reviewed(service, b);
      const inside = submoduleCalls(service, superOf(b));
      expect(inside.length).toBeGreaterThan(0);
      expect(inside.filter((c) => !isReviewRead(c.arguments)).map((c) => c.arguments)).toEqual([]);
    });
  });

  reviewCase(`the review waits for read trust like other reads: after Revoke trust it gives TRUST_REQUIRED and starts no Git process inside a submodule`, () => {
    const b = buildF27(gitPath(), "t222-programs-trust", "behind-present");
    const monitor = put(b.root, "programs/monitor.sh", "#!/bin/sh\nexit 1\n").replaceAll("\\", "/");
    fixtureGit(b, superOf(b), ["config", "core.fsmonitor", `'${monitor}'`]);
    return withFixture(b, "t222-programs-trust", async (service) => {
      await review();
      const { repositoryId } = await service.register(superOf(b));
      const trust = await service.readTrust(repositoryId);
      expect(trust.result!.approvalRequired.reads).toBe(true);
      await service.approveTrust(repositoryId);
      const read = await readOk(service, repositoryId);
      const trustId = (await service.readTrust(repositoryId)).result!.trustId!;
      expect((await service.revokeTrust(repositoryId, trustId)).state).toBe("succeeded");
      const from = service.runner.calls.length;
      const r = await reviewSubmodules(service, repositoryId, read);
      expect({ code: r.response.code, succeeded: r.response.state === "succeeded" }).toEqual({ code: "TRUST_REQUIRED", succeeded: false });
      expect(submoduleCalls(service, superOf(b), from).map((c) => c.arguments)).toEqual([]);
    });
  });
});

describe("token (contract §12 \"Update protocol\" step 2, §9)", () => {
  type Change = { variant: F27Variant | "f29"; change: (b: Built) => void };
  const CHANGES: Record<string, Change> = {
    "a submodule HEAD": { variant: "behind-present", change: (b) => void fixtureGit(b, join(superOf(b), "solo"), ["checkout", "-q", "--detach", (b.facts.notes.submodules as Record<string, { recorded: string }>).solo!.recorded]) },
    "a .gitmodules byte": { variant: "base", change: (b) => writeFileSync(join(superOf(b), ".gitmodules"), `${readFileSync(join(superOf(b), ".gitmodules"), "utf8")}\n`) },
    "a program file byte": {
      variant: "f29",
      change: (b) => {
        const hook = join(b.root, (b.facts.notes.programs as Record<string, string>).mid!, "hooks", "post-checkout");
        writeFileSync(hook, `${readFileSync(hook, "utf8")}# changed\n`);
      },
    },
    "the superproject HEAD": {
      variant: "base",
      change: (b) => {
        const sup = superOf(b);
        const next = fixtureGit(b, sup, ["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "external"]).trim();
        fixtureGit(b, sup, ["update-ref", "refs/heads/main", next]);
      },
    },
  };

  // Research R14 S39: a preflight reviews again, so an unchanged repository must give equal digests. The case records each issued binding.
  reviewCase(`F27 base: two reviews give equal review and programs digests`, async () => {
    const b = buildF27(gitPath(), "t222-token-stable", "base");
    const bindings: approvalsModule.SubmoduleBinding[] = [];
    const create = approvalsModule.createApprovals;
    const spy = spyOn(approvalsModule, "createApprovals").mockImplementation((now) => {
      const store = create(now);
      const issue = store.issue;
      store.issue = (approval) => {
        if (approval.kind === "submodule") bindings.push(approval.binding);
        return issue(approval);
      };
      return store;
    });
    try {
      await withFixture(b, "t222-token-stable", async (service) => {
        const { repositoryId, r } = await reviewed(service, b);
        const again = await reviewSubmodules(service, repositoryId);
        expect({ rows: r.rows.length, tokens: [typeof r.token, typeof again.token] }).toEqual({ rows: 2, tokens: ["string", "string"] });
        expect(bindings.map((x) => ({ review: x.review, programs: x.programs }))).toEqual([
          { review: bindings[0]!.review, programs: bindings[0]!.programs },
          { review: bindings[0]!.review, programs: bindings[0]!.programs },
        ]);
      });
    } finally {
      spy.mockRestore();
    }
  });

  for (const [what, { variant, change }] of Object.entries(CHANGES)) {
    reviewCase(`a change of ${what} after the review makes updateSubmodules give STALE_REVIEW, and no update step starts`, () => {
      const name = `t222-token-${what.replaceAll(/[^a-z]+/g, "-")}`;
      const b = variant === "f29" ? buildF29(gitPath(), name, "base") : buildF27(gitPath(), name, variant);
      return withFixture(
        b,
        name,
        async (service) => {
          const { repositoryId, r } = await reviewed(service, b);
          await underTestSubmodule("submodule-update");
          change(b);
          const from = service.runner.calls.length;
          const response = await updateSubmodules(service, repositoryId, r);
          expect({ code: response.code, steps: updateSteps(service, from).map((c) => c.arguments), canaries: ranCanaries(b) }).toEqual({ code: "STALE_REVIEW", steps: [], canaries: [] });
        },
        { watchHints: false },
      );
    });
  }

  // 001 contract §7 "Shared listing": a review after the second read of a generation takes the listing of that read. The first read shares none.
  const LISTING = "config list --show-scope --show-origin -z";
  const superReads = (service: Service, sup: string, from: number) => callsSince(service, from).filter((c) => !insideSubmodule(sup, c.arguments)).map((c) => commandOf(c.arguments).join(" "));
  for (const kind of ["no submodule", "F27 base"] as const) {
    reviewCase(`${kind}: a review after the second read of its generation runs no own trust listing, and its rows and token equal those of a review with its own listing`, () => {
      const b = buildF27(gitPath(), `t222-token-shared-${kind.replaceAll(" ", "-").toLowerCase()}`, "base");
      let dir = superOf(b);
      if (kind === "no submodule") {
        dir = join(b.root, "plain");
        mkdirSync(dir);
        fixtureGit(b, dir, ["init", "-q", "-b", "main"]);
        put(dir, "a.txt", "a\n");
        fixtureGit(b, dir, ["add", "--", "a.txt"]);
        fixtureGit(b, dir, ["commit", "-q", "-m", "a"]);
      }
      return withFixture(
        b,
        `t222-token-shared-${kind}`,
        async (service) => {
          await review();
          const { repositoryId } = await service.register(dir);
          const first = await readOk(service, repositoryId);
          let from = service.runner.calls.length;
          const own = await reviewSubmodules(service, repositoryId, first);
          const ownReads = superReads(service, dir, from);
          const second = await readOk(service, repositoryId);
          from = service.runner.calls.length;
          const shared = await reviewSubmodules(service, repositoryId, second);
          const sharedReads = superReads(service, dir, from);
          console.log(`PROCESSES ${kind}: own listing ${ownReads.length} [${ownReads.join(" | ")}], shared listing ${sharedReads.length} [${sharedReads.join(" | ")}]`);
          expect({ own: own.response.state, shared: shared.response.state, rows: shared.rows.length }).toEqual({ own: "succeeded", shared: "succeeded", rows: kind === "no submodule" ? 0 : 2 });
          expect(ownReads.filter((c) => c === LISTING).length).toBe(1);
          expect(sharedReads.filter((c) => c === LISTING)).toEqual([]);
          expect(sharedReads.length).toBeLessThan(ownReads.length);
          const strip = (r: SubmoduleReview) => r.rows.map((row) => ({ ...row, rowId: undefined, parentRowId: undefined }));
          expect({ rows: strip(shared), programs: shared.programs }).toEqual({ rows: strip(own), programs: own.programs });
        },
        { watchHints: false },
      );
    });
  }

  reviewCase(`a token older than APPROVAL_LIFETIME_MS on an injected clock gives APPROVAL_EXPIRED, and no Git process starts`, () => {
    const b = buildF27(gitPath(), "t222-token-expired", "base");
    // The approval lifetime runs on the monotonic service clock (T110 decision G5). The case moves that clock.
    let elapsed = 0;
    const approvalClock = () => performance.now() + elapsed;
    return withFixture(
      b,
      "t222-token-expired",
      async (service) => {
        const { repositoryId, r } = await reviewed(service, b);
        expect(typeof r.token).toBe("string");
        await underTestSubmodule("submodule-update");
        const from = service.runner.calls.length;
        elapsed = APPROVAL_LIFETIME_MS + 1;
        const response = await updateSubmodules(service, repositoryId, r);
        expect({ code: response.code, runs: service.runner.calls.length - from }).toEqual({ code: "APPROVAL_EXPIRED", runs: 0 });
      },
      { approvalClock },
    );
  });
});

describe("row order (004 FR-077, contract Δ12 \"Row order\")", () => {
  caseTest("T136", "a(a/x) b c(c/y(c/y/z)): the review and the update list each nested row directly after its parent row, with its depth and its parent row", SHELL, () => {
    const w = treeWorld("t136-order", { a: { x: {} }, b: {}, c: { y: { z: {} } } });
    return withTree(w, "t136-order", async (service) => {
      const { repositoryId, r } = await reviewedTree(service, w);
      const pathOf = new Map(r.rows.map((row) => [row.rowId, row.path]));
      const rows = r.rows.map((row) => [row.path, row.depth, row.parentRowId === null ? null : (pathOf.get(row.parentRowId) ?? "unknown")]);
      console.log(`OBSERVATION T136: review rows ${JSON.stringify(rows)}`);
      expect({ outcome: outcome(r.response), rows }).toEqual({ outcome: SUCCEEDED, rows: [["a", 0, null], ["a/x", 1, "a"], ["b", 0, null], ["c", 0, null], ["c/y", 1, "c"], ["c/y/z", 2, "c/y"]] });
      await underTestSubmodule("submodule-update");
      const updated = await updateSubmodules(service, repositoryId, r);
      expect({ outcome: outcome(updated), rows: resultsOf(updated).map((row) => row.path) }).toEqual({ outcome: SUCCEEDED, rows: ["a", "a/x", "b", "c", "c/y", "c/y/z"] });
    });
  }, TIMEOUT_MS);
});
