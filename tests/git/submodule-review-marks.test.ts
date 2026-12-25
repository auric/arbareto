// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 004 T139, T146, T148: the branch marks and the parallel reads of `reviewSubmodules` (contract Δ12 "Branch marks", "Parallel reads").

import { describe, expect, spyOn } from "bun:test";
import { cpSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { SUBMODULE_WORK_PARALLEL, UNEXPECTED_DIAGNOSTIC_BYTES_PER_OPERATION } from "../../src/contracts/limits";
import { indexEntryArgs } from "../../src/git-service/commands";
import type { SubmodulePlanRow } from "../../src/contracts/submodules";
import * as approvalsModule from "../../src/git-service/approvals";
import { probeGit } from "../../src/git-service/git-installation";
import { RunnerRefusal, type GitRunner } from "../../src/git-service/git-runner";
import { captureHead } from "../../src/git-service/history";
import type { ObserveContext } from "../../src/git-service/hunk-publish";
import { listingOf } from "../../src/git-service/reconcile";
import { createRegistrations } from "../../src/git-service/registration";
import { parseIndexListing } from "../../src/git-service/status";
import * as trustModule from "../../src/git-service/trust";
import { printOrigin } from "../origin";
import { serviceEnv, useFixtureRoot } from "./fixture-root";
import { reuseFixtures } from "./fixture-template";
import { buildF27, buildF28, put } from "./fixtures";
import { fileSha256, rawIndexDigest } from "./git-oracle";
import { gitPath, outcome, readOk, SUCCEEDED, TIMEOUT_MS, until, valuesOf } from "./hunk-harness";
import { caseTest, NO_TOTAL_DEADLINE_WAIT_MS, once, type Service, type ServiceResponse } from "./service-harness";
import {
  callsSince,
  commandOf,
  gitLocation,
  insideSubmodule,
  isTrackCall,
  NOTES,
  objectsWith,
  resultsOf,
  reviewSubmodules,
  rowOf,
  shortUpstream,
  statusBranchMark,
  treeGit,
  treeWorld,
  underTestSubmodule,
  updateSubmodules,
  withFixture,
  type SubmoduleReview,
  type TreeWorld,
} from "./submodule-harness";
import { SHELL, review, reviewed, reviewedTree, withTree, peakOf, updateMeasured } from "./submodule-review-harness";

printOrigin("../../src/contracts/submodules.ts", import.meta.dir);

useFixtureRoot();
reuseFixtures();

describe("branch marks (004 FR-109, FR-110, contract Δ12 \"Branch marks\", data-model §15)", () => {
  type Mark = { rowId: string; state: string; ref?: string; upstream?: string | null; track?: object; code?: string };
  type Call = { arguments: readonly string[] };
  type Spec = { setup: string[][]; want: object };
  const markCase = (name: string, fn: () => Promise<void>) => caseTest("T139", name, SHELL, fn, TIMEOUT_MS);
  // Git's own update leaves each submodule detached at `second`, the tip of `origin/main`. `first` is `second~1`.
  const TRACK_MAIN = ["checkout", "-q", "-B", "main", "--track", "origin/main"];
  const BEHIND = [["checkout", "-q", "-B", "main", "origin/main~1"], ["branch", "-q", "--set-upstream-to=origin/main"]];
  const NONE = { state: "none" };
  const counts = (ahead: number, behind: number) => ({ state: "counts", ahead, behind });
  const onMain = (track: object) => ({ state: "branch", ref: "refs/heads/main", upstream: "refs/remotes/origin/main", track });
  // The setup commands of each submodule worktree, and the mark that the setup gives.
  const SPECS = {
    equal: { setup: [TRACK_MAIN], want: onMain(counts(0, 0)) },
    ahead: { setup: [TRACK_MAIN, ["commit", "-q", "--allow-empty", "-m", "ahead"]], want: onMain(counts(1, 0)) },
    behind: { setup: BEHIND, want: onMain(counts(0, 1)) },
    diverged: { setup: [...BEHIND, ["commit", "-q", "--allow-empty", "-m", "diverged"]], want: onMain(counts(1, 1)) },
    gone: {
      setup: [["checkout", "-q", "-b", "topic", "--track", "origin/main"], ["config", "branch.topic.merge", "refs/heads/missing"]],
      want: { state: "branch", ref: "refs/heads/topic", upstream: "refs/remotes/origin/missing", track: { state: "gone" } },
    },
    "no-upstream": { setup: [["checkout", "-q", "-b", "own"]], want: { state: "branch", ref: "refs/heads/own", upstream: null, track: NONE } },
    "no-remote": {
      setup: [["checkout", "-q", "-b", "nowhere"], ["config", "branch.nowhere.remote", "nowhere"], ["config", "branch.nowhere.merge", "refs/heads/main"]],
      want: { state: "branch", ref: "refs/heads/nowhere", upstream: null, track: NONE },
    },
    "local-upstream": {
      setup: [["branch", "-q", "other", "HEAD~1"], ["checkout", "-q", "-b", "mine"], ["config", "branch.mine.remote", "."], ["config", "branch.mine.merge", "refs/heads/other"]],
      want: { state: "branch", ref: "refs/heads/mine", upstream: "refs/heads/other", track: counts(1, 0) },
    },
    detached: { setup: [], want: { state: "detached" } },
    "update-none": { setup: [TRACK_MAIN], want: onMain(counts(0, 0)) },
  } satisfies Record<string, Spec>;
  // Research.md R31: Git sets `%(upstream)` only for `refs/heads/` refs, also with `branch.v1.*` set.
  const TAG: Spec = {
    setup: [["tag", "v1"], ["symbolic-ref", "HEAD", "refs/tags/v1"], ["config", "branch.v1.remote", "origin"], ["config", "branch.v1.merge", "refs/heads/main"]],
    want: { state: "branch", ref: "refs/tags/v1", upstream: null, track: NONE },
  };

  function markWorld(name: string, specs: Record<string, Spec>): TreeWorld {
    const w = treeWorld(name, Object.fromEntries(Object.keys(specs).map((path) => [path, {}])));
    for (const [path, spec] of Object.entries(specs)) for (const args of spec.setup) treeGit(w, join(w.sup, path), args);
    return w;
  }
  const marksOf = (result: unknown) => valuesOf(result, "branches")[0] as Mark[] | undefined;
  // The mark of each row path, without its row ID. Each row has one mark at most.
  function markByPath(r: SubmoduleReview): Record<string, object> {
    const marks = marksOf(r.response.result) ?? [];
    expect(new Set(marks.map((m) => m.rowId)).size).toBe(marks.length);
    const pathOf = new Map(r.rows.map((row) => [row.rowId, row.path]));
    return Object.fromEntries(marks.map((m) => [pathOf.get(m.rowId) ?? `unknown row ${m.rowId}`, { ...m, rowId: undefined }]));
  }
  const inDir = (dir: string) => (c: Call) => {
    const at = gitLocation(c.arguments);
    return at !== null && relative(dir, resolve(dir, at)) === "";
  };
  const trackCallsIn = (service: Service, dir: string, from = 0) => callsSince(service, from).filter((c) => isTrackCall(c.arguments) && inDir(dir)(c));
  const allTrackCalls = (service: Service, from = 0) => callsSince(service, from).filter((c) => isTrackCall(c.arguments));

  const statusOf = (w: TreeWorld, dir: string) => treeGit(w, dir, ["-c", "core.fsmonitor=false", "--no-optional-locks", "status", "--porcelain=v2", "--branch", "--untracked-files=no"]);

  markCase("each mark equals the git status --porcelain=v2 --branch headers of its submodule, and a detached HEAD or a HEAD on a tag starts no mark read", async () => {
    const specs: Record<string, Spec> = { ...SPECS, tag: TAG };
    const w = markWorld("t139-marks", specs);
    treeGit(w, w.sup, ["config", "submodule.update-none.update", "none"]);
    await withTree(w, "t139-marks", async (service) => {
      const { r } = await reviewedTree(service, w);
      const marks = markByPath(r);
      const tracks = Object.fromEntries(Object.keys(specs).map((path) => [path, trackCallsIn(service, join(w.sup, path)).length]));
      const oracle: Record<string, object> = Object.fromEntries(Object.keys(SPECS).map((path) => [path, statusBranchMark(statusOf(w, join(w.sup, path)))]));
      const tag = join(w.sup, "tag");
      const tagStatus = statusOf(w, tag).split("\n").filter((l) => l.startsWith("# branch."));
      console.log(`OBSERVATION T139: a HEAD on refs/tags/v1 gives the status headers ${JSON.stringify(tagStatus)}`);
      // Research.md R31 is the oracle of the tag row: the HEAD target, and the `%(upstream)` of that ref.
      const upstream = treeGit(w, tag, ["for-each-ref", "--format=%(upstream)", "refs/tags/v1"]).trim() || null;
      oracle.tag = { state: "branch", ref: treeGit(w, tag, ["symbolic-ref", "HEAD"]).trim(), upstream, track: upstream === null ? NONE : { state: "unknown" } };
      expect({ outcome: outcome(r.response), mode: rowOf(r, "update-none").action }).toEqual({ outcome: SUCCEEDED, mode: "skip" });
      expect(marks).toEqual(Object.fromEntries(Object.entries(specs).map(([path, spec]) => [path, spec.want])));
      expect(Object.fromEntries(Object.entries(marks).map(([path, m]) => [path, shortUpstream(m)]))).toEqual(oracle);
      expect(tracks).toEqual(Object.fromEntries(Object.keys(specs).map((path) => [path, path === "detached" || path === "tag" ? 0 : 1])));
    });
  });

  markCase("a scoped review gives no mark and starts no mark read, and an initialized inactive row gives no mark", async () => {
    const w = markWorld("t139-scope", { equal: SPECS.equal, inactive: SPECS.equal });
    // Git's own `submodule update --init` sets `submodule.<name>.active = true`, which takes precedence over `submodule.active` (contract §12 "Plan", active set).
    treeGit(w, w.sup, ["config", "submodule.active", "equal"]);
    treeGit(w, w.sup, ["config", "submodule.inactive.active", "false"]);
    await withTree(w, "t139-scope", async (service) => {
      const { repositoryId, r } = await reviewedTree(service, w);
      expect({ outcome: outcome(r.response), inactive: rowOf(r, "inactive").action, marks: markByPath(r) }).toEqual({ outcome: SUCCEEDED, inactive: "skip", marks: { equal: SPECS.equal.want } });
      const read = await readOk(service, repositoryId);
      const from = service.runner.calls.length;
      const scoped = await service.request("reviewSubmodules", { snapshotId: read.snapshotId, scope: { path: "equal" } }, { repositoryId, repositoryGeneration: read.generation });
      expect({ outcome: outcome(scoped), branches: marksOf(scoped.result), tracks: allTrackCalls(service, from).length }).toEqual({ outcome: SUCCEEDED, branches: [], tracks: 0 });
    });
  });

  for (const [label, build, kinds] of [
    ["F27 base", (name: string) => buildF27(gitPath(), name, "base"), ["clone", "clone"]],
    ["F27 deinit-kept", (name: string) => buildF27(gitPath(), name, "deinit-kept"), ["clone", "reuse"]],
    ["F28 no-url", (name: string) => buildF28(gitPath(), name, "no-url"), ["clone", "clone", "no-url"]],
    ["F28 interrupted", (name: string) => buildF28(gitPath(), name, "interrupted"), ["clone", "clone-interrupted"]],
  ] as const) {
    markCase(`${label}: clone, reuse, no-URL, and clone-interrupted rows give no mark and start no mark read`, () => {
      const name = `t139-none-${label.replace(" ", "-").toLowerCase()}`;
      const b = build(name);
      return withFixture(b, name, async (service) => {
        const { r } = await reviewed(service, b);
        expect({ kinds: r.rows.map((row) => row.refusal ?? row.action).sort(), branches: marksOf(r.response.result), tracks: allTrackCalls(service).length }).toEqual({ kinds: [...kinds], branches: [], tracks: 0 });
      });
    });
  }

  markCase("a core.fsmonitor program of a submodule never runs during the review, and the submodule index keeps its bytes", async () => {
    const w = markWorld("t139-fsmonitor", { equal: SPECS.equal });
    const dir = join(w.sup, "equal");
    const marker = join(w.root, "fsmonitor.log");
    const script = put(w.root, "fsmonitor.sh", `#!/bin/sh\necho "fsmonitor $*" >> '${marker.replaceAll("\\", "/")}'\nexit 1\n`);
    treeGit(w, dir, ["config", "core.fsmonitor", `'${script.replaceAll("\\", "/")}'`]);
    const index = rawIndexDigest(gitPath(), dir);
    await withTree(w, "t139-fsmonitor", async (service) => {
      const { r } = await reviewedTree(service, w);
      expect({ outcome: outcome(r.response), ran: existsSync(marker), index: rawIndexDigest(gitPath(), dir), tracks: trackCallsIn(service, dir).length, marks: markByPath(r) }).toEqual({
        outcome: SUCCEEDED,
        ran: false,
        index,
        tracks: 1,
        marks: { equal: SPECS.equal.want },
      });
    });
  });

  // SC-018: git-for-each-ref(1) gives a ref whose tip is the commit as a ref that contains it.
  const fixCase = (name: string, fn: () => Promise<void>) => caseTest("T146", name, SHELL, fn, TIMEOUT_MS);
  const containsIn = (service: Service, dir: string) => callsSince(service).filter((c) => inDir(dir)(c) && commandOf(c.arguments)[1] === "--contains=HEAD");

  fixCase("a branch row at its HEAD commit starts no --contains read, so it starts as many Git processes as a detached row", async () => {
    const w = markWorld("t146-count", { onmain: SPECS.equal, detached: SPECS.detached });
    await withTree(w, "t146-count", async (service) => {
      const { r } = await reviewedTree(service, w);
      const per = (path: string) => {
        const dir = join(w.sup, path);
        return { processes: callsSince(service).filter(inDir(dir)).length, contains: containsIn(service, dir).length };
      };
      const got = { outcome: outcome(r.response), marks: markByPath(r), onmain: per("onmain"), detached: per("detached") };
      console.log(`OBSERVATION T146: ${JSON.stringify(got)}`);
      expect({ outcome: got.outcome, marks: got.marks, onmain: got.onmain.contains, detached: got.detached.contains }).toEqual({
        outcome: SUCCEEDED,
        marks: { onmain: SPECS.equal.want, detached: SPECS.detached.want },
        onmain: 0,
        detached: 1,
      });
      expect(got.onmain.processes).toBe(got.detached.processes);
    });
  });

  // The record names the HEAD branch with `*`, so the mark keeps its upstream and track. Only the object ID decides `held`.
  fixCase("a mark record with * at another object ID keeps the record mark and starts one --contains read", async () => {
    const w = markWorld("t146-moved", { onmain: SPECS.equal });
    const dir = join(w.sup, "onmain");
    const other = treeGit(w, dir, ["rev-parse", "HEAD~1"]).trim();
    await withTree(w, "t146-moved", async (service) => {
      service.runner.inject.stdout = (c) => (isTrackCall(c.arguments) && inDir(dir)(c) ? new TextEncoder().encode(`refs/heads/main\0${other}\0refs/remotes/origin/main\0ahead 5\0*\n`) : undefined);
      const { r } = await reviewedTree(service, w);
      expect({ outcome: outcome(r.response), marks: markByPath(r), contains: containsIn(service, dir).map((c) => c.exit?.exitCode ?? null) }).toEqual({
        outcome: SUCCEEDED,
        marks: { onmain: onMain(counts(5, 0)) },
        contains: [0],
      });
    });
  });

  const FAILURES: [label: string, code: string, arm: (service: Service, hit: (c: Call) => boolean) => void][] = [
    ["exit 128", "GIT_FAILED", (service, hit) => void (service.runner.inject.exit = (c) => (hit(c) ? 128 : undefined))],
    // `spawn` reads the injected deadline synchronously after the start check of each call.
    ["a 1 ms deadline", "DEADLINE", (service, hit) => void service.runner.holdStart((c) => ((service.runner.inject.deadlineMs = hit(c) ? 1 : null), false))],
    ["the stderr bound", "OUTPUT_LIMIT", (service, hit) => void (service.runner.inject.stderr = (c) => (hit(c) ? new Uint8Array(UNEXPECTED_DIAGNOSTIC_BYTES_PER_OPERATION) : undefined))],
    ["a runner refusal", "PROCESS_OWNERSHIP_FAILED", (service, hit) => void (service.runner.inject.refuse = (c) => (hit(c) ? "PROCESS_OWNERSHIP_FAILED" : undefined))],
  ];
  for (const [label, code, arm] of FAILURES) {
    // Contract §5 "Total unexpected diagnostic output": the 4 MiB bound counts per operation, so each later exit of the review carries `diagnosticLimit`.
    const bound = code === "OUTPUT_LIMIT";
    // Contract Δ12 "Job close", changed 2026-11-07: a mark read deadline ends the review, and no later read starts.
    const deadline = code === "DEADLINE";
    const end = bound
      ? "the --contains read after it, and the review fails OUTPUT_LIMIT"
      : deadline
        ? "fails the review with DEADLINE, and no --contains read starts after it"
        : `gives that row unread ${code}, one --contains read runs after it, and the review succeeds with every row and the other mark`;
    markCase(`${label} on the mark read of one row ${bound ? `carries over to ${end}` : end}`, async () => {
      const name = `t139-${code.toLowerCase().replaceAll("_", "-")}`;
      const w = markWorld(name, { ahead: SPECS.ahead, equal: SPECS.equal });
      await withTree(w, name, async (service) => {
        const dir = join(w.sup, "equal");
        arm(service, (c) => isTrackCall(c.arguments) && inDir(dir)(c));
        const { r } = await reviewedTree(service, w);
        const contains = containsIn(service, dir).map((c) => c.exit?.exitCode ?? null);
        expect({ outcome: outcome(r.response), rows: r.rows.map((row) => row.path), marks: markByPath(r), contains }).toEqual(
          bound
            ? { outcome: { state: "failed", code }, rows: [], marks: {}, contains: [0] }
            : deadline
              ? { outcome: { state: "failed", code }, rows: [], marks: {}, contains: [] }
              : { outcome: SUCCEEDED, rows: ["ahead", "equal"], marks: { ahead: SPECS.ahead.want, equal: { state: "unread", ref: "refs/heads/main", code } }, contains: [0] },
        );
      });
    });
  }

  // A held start, then a reply to an aborted or changed state.
  async function heldReview(service: Service, w: TreeWorld, dir: string, meanwhile: (requestId: string) => Promise<void>) {
    const { repositoryId } = await service.register(w.sup);
    await review();
    const read = await readOk(service, repositoryId);
    const isHeld = (c: Call) => isTrackCall(c.arguments) && inDir(dir)(c);
    const release = service.runner.holdStart(once(isHeld));
    const requestId = service.send("reviewSubmodules", { snapshotId: read.snapshotId }, { repositoryId, repositoryGeneration: read.generation });
    try {
      await until(() => service.runner.calls.some(isHeld) || service.responseAt.has(requestId), "held mark read", 30_000);
      expect(service.responseAt.has(requestId)).toBe(false);
      await meanwhile(requestId);
    } finally {
      release();
    }
    return service.response(requestId);
  }

  markCase("a branch switch while the mark read waits to start gives unread STATE_UNKNOWN, and the review succeeds", async () => {
    const w = markWorld("t139-held", { equal: SPECS.equal });
    const dir = join(w.sup, "equal");
    treeGit(w, dir, ["branch", "-q", "other"]);
    await withTree(w, "t139-held", async (service) => {
      const response = await heldReview(service, w, dir, async () => void treeGit(w, dir, ["symbolic-ref", "HEAD", "refs/heads/other"]));
      const rowId = objectsWith<SubmodulePlanRow>(response.result, ["rowId", "action"])[0]?.rowId;
      expect({ outcome: outcome(response), branches: marksOf(response.result) }).toEqual({ outcome: SUCCEEDED, branches: [{ rowId, state: "unread", ref: "refs/heads/main", code: "STATE_UNKNOWN" }] });
    });
  });

  markCase("Cancel while a mark read waits to start ends the review canceled", async () => {
    const w = markWorld("t139-cancel", { equal: SPECS.equal });
    await withTree(w, "t139-cancel", async (service) => {
      const response = await heldReview(service, w, join(w.sup, "equal"), async (requestId) => void (await service.cancel(await service.operationId(requestId))));
      expect({ state: response.state, branches: marksOf(response.result) }).toEqual({ state: "canceled", branches: undefined });
    });
  });

  markCase("a list review with marks, then Update, gives no changed-after-review, and the update starts no mark read", async () => {
    const w = markWorld("t139-update", { ahead: SPECS.ahead, detached: SPECS.detached, equal: SPECS.equal });
    await withTree(w, "t139-update", async (service) => {
      const { repositoryId, r } = await reviewedTree(service, w);
      expect({ outcome: outcome(r.response), marks: Object.keys(markByPath(r)).sort() }).toEqual({ outcome: SUCCEEDED, marks: ["ahead", "detached", "equal"] });
      await underTestSubmodule("submodule-update");
      const from = service.runner.calls.length;
      const updated = await updateSubmodules(service, repositoryId, r);
      expect({ outcome: outcome(updated), rows: resultsOf(updated).map((row) => [row.path, row.state, row.reason ?? null]), tracks: allTrackCalls(service, from).length }).toEqual({
        outcome: SUCCEEDED,
        rows: [["ahead", "moved", null], ["detached", "unchanged", null], ["equal", "unchanged", null]],
        tracks: 0,
      });
    });
  });

  describe("parallel reads (004 FR-112, contract Δ12 \"Parallel reads\", \"Review reads\", \"Kept-directory walk\")", () => {
    const parallelCase = (name: string, fn: () => Promise<void>) => caseTest("T148", name, SHELL, fn, TIMEOUT_MS);
    const firstRead = (c: Call) => commandOf(c.arguments).join(" ") === "rev-parse --verify -q HEAD";
    const isConfigList = (c: Call) => commandOf(c.arguments).join(" ") === "config list --show-scope --show-origin -z";
    // Rows a to l in index order: 10 checked-out rows with a URL, the row e without a .gitmodules entry, and the inactive row h.
    // a and g hold one nested row each. b and j are ahead 1, d holds an unsaved commit, and f has the update mode rebase. The kept Git directory of m has no row.
    const MARKED = ["a", "a/x", "b", "c", "d", "f", "g", "g/y", "i", "j", "k", "l"];
    const ROWS = ["a", "a/x", "b", "c", "d", "e", "f", "g", "g/y", "h", "i", "j", "k", "l"];
    let shared: TreeWorld | null = null;
    const world = (): TreeWorld => {
      if (shared !== null) return shared;
      const w = treeWorld("t148-parallel", { a: { x: {} }, b: {}, c: {}, d: {}, e: {}, f: {}, g: { y: {} }, h: {}, i: {}, j: {}, k: {}, l: {}, m: {} });
      const at = (path: string, args: string[]) => treeGit(w, join(w.sup, path), args);
      for (const path of ["a", "f", "i", "l"]) at(path, TRACK_MAIN);
      for (const path of ["b", "j"]) for (const args of SPECS.ahead.setup) at(path, args);
      at("d", ["commit", "-q", "--allow-empty", "-m", "unsaved"]);
      treeGit(w, w.sup, ["config", "submodule.f.update", "rebase"]);
      // Git's own update sets submodule.<name>.active=true, which takes precedence over submodule.active (contract §12 "Plan", active set).
      treeGit(w, w.sup, ["config", "submodule.active", "a"]);
      treeGit(w, w.sup, ["config", "submodule.h.active", "false"]);
      treeGit(w, w.sup, ["rm", "-q", "-f", "m"]);
      treeGit(w, w.sup, ["config", "--file", ".gitmodules", "--remove-section", "submodule.e"]);
      return (shared = w);
    };
    const at = (w: TreeWorld, path: string) => inDir(join(w.sup, ...path.split("/")));
    const callsOf = (service: Service, operationId: string) => service.runner.calls.filter((c) => c.operationId === operationId);
    // The review reads of contract §12 "Review reads" run inside the submodules. The superproject trust listing runs its own reads in parallel.
    const insideOf = (w: TreeWorld, service: Service, operationId: string) => callsOf(service, operationId).filter((c) => insideSubmodule(w.sup, c.arguments));
    const pathMarks = (response: ServiceResponse) => markByPath({ response, rows: objectsWith<SubmodulePlanRow>(response.result, ["rowId", "action"]) } as SubmoduleReview);
    const markOracle = (w: TreeWorld, paths: readonly string[]) => Object.fromEntries(paths.map((path) => [path, statusBranchMark(statusOf(w, join(w.sup, ...path.split("/"))))]));
    const short = (marks: Record<string, object>) => Object.fromEntries(Object.entries(marks).map(([path, m]) => [path, shortUpstream(m)]));

    async function sendReview(service: Service, repositoryId: string, scope?: string): Promise<string> {
      const read = await readOk(service, repositoryId);
      return service.send("reviewSubmodules", { snapshotId: read.snapshotId, ...(scope === undefined ? {} : { scope: { path: scope } }) }, { repositoryId, repositoryGeneration: read.generation });
    }
    async function registered(service: Service, w: TreeWorld): Promise<string> {
      await review();
      return (await service.register(w.sup)).repositoryId;
    }

    // `siblingDeadline` of service-harness.ts with several siblings: the target starts after every sibling started, with a 1 ms deadline.
    // Each sibling gets one stdout byte that its paused stdout holds, so only the Job close ends it, with `exitCode` null and no `deadline`.
    function siblingsDeadline(service: Service, target: (c: Call) => boolean, siblings: ((c: Call) => boolean)[]): () => void {
      const { runner } = service;
      const isTarget = once(target);
      const held = siblings.map((s) => once(s));
      const started = new Set<readonly string[]>();
      const answered = new Set<readonly string[]>();
      let armed = true;
      const releaseTarget = runner.holdStart(isTarget);
      const releaseHook = runner.holdStart((call) => {
        if (held.some((isSibling) => isSibling(call)) && !started.has(call.arguments)) {
          started.add(call.arguments);
          if (started.size === held.length) releaseTarget();
        } else if (started.size === held.length && armed && isTarget(call)) {
          armed = false;
          // `spawn` reads the deadline synchronously after this check. The reset keeps every later process at its request deadline.
          runner.inject.deadlineMs = 1;
          queueMicrotask(() => void (runner.inject.deadlineMs = null));
        }
        return false;
      });
      const resumes = held.map((isSibling) => runner.pauseStdout(isSibling));
      const prior = runner.inject.stdout;
      runner.inject.stdout = (call) => {
        if (!started.has(call.arguments) || answered.has(call.arguments)) return prior?.(call);
        answered.add(call.arguments);
        return new Uint8Array([0]);
      };
      return () => {
        releaseTarget();
        releaseHook();
        for (const resume of resumes) resume();
        runner.inject.stdout = prior;
      };
    }

    parallelCase("rows, row order, refusals, and marks equal those of a one-at-a-time review, and Update with the token passes its one-at-a-time preflight", async () => {
      const w = world();
      const head = (path: string) => treeGit(w, join(w.sup, path), ["rev-parse", "HEAD"]).trim();
      const target = (path: string) => treeGit(w, w.sup, ["ls-files", "-s", "--", path]).split(" ")[1]!;
      const none = (path: string, depth = 0, parent: string | null = null) => [path, depth, parent, "none", null, []];
      const expected = [
        none("a"),
        none("a/x", 1, "a"),
        ["b", 0, null, "checkout", null, [NOTES.detaches("main"), NOTES.moves(head("b"), target("b"))]],
        none("c"),
        ["d", 0, null, "checkout", "unsaved-commits", [NOTES.moves(head("d"), target("d"))]],
        ["e", 0, null, "clone", "no-url", []],
        ["f", 0, null, "none", "update-mode", []],
        none("g"),
        none("g/y", 1, "g"),
        ["h", 0, null, "skip", null, []],
        none("i"),
        ["j", 0, null, "checkout", null, [NOTES.detaches("main"), NOTES.moves(head("j"), target("j"))]],
        none("k"),
        none("l"),
      ];
      await withTree(w, "t148-order", async (service) => {
        const { r } = await reviewedTree(service, w);
        const pathOf = new Map(r.rows.map((row) => [row.rowId, row.path]));
        const rows = r.rows.map((row) => [row.path, row.depth, row.parentRowId === null ? null : (pathOf.get(row.parentRowId) ?? "unknown"), row.action, row.refusal, row.notes]);
        expect({ outcome: outcome(r.response), rows, refusals: r.refusals.map((x) => [x.reason, x.path]), hosts: valuesOf(r.response.result, "hosts")[0] }).toEqual({
          outcome: SUCCEEDED,
          rows: expected,
          // Contract §12 "Refusals": the update-mode refusal comes after the others. A tail refusal of d comes before the check refusal of e.
          refusals: [["unsaved-commits", "d"], ["no-url", "e"], ["update-mode", "f"]],
          hosts: [],
        });
        expect(short(pathMarks(r.response))).toEqual(markOracle(w, MARKED));
      });
      // Contract §12 "Update protocol" step 2: a review refusal refuses the update before its preflight, so a copy drops the refusals first.
      const copy = join(w.root, "t148-copy");
      cpSync(w.sup, copy, { recursive: true });
      treeGit(w, copy, ["checkout", "-q", "--", ".gitmodules"]);
      treeGit(w, join(copy, "d"), ["branch", "-q", "saved"]);
      treeGit(w, copy, ["config", "--unset", "submodule.f.update"]);
      await withTree(
        w,
        "t148-order-update",
        async (service) => {
          await review();
          const { repositoryId } = await service.register(copy);
          const r = await reviewSubmodules(service, repositoryId);
          expect({ outcome: outcome(r.response), refusals: r.refusals.map((x) => x.reason), rows: r.rows.map((row) => row.path) }).toEqual({ outcome: SUCCEEDED, refusals: [], rows: ROWS });
          await underTestSubmodule("submodule-update");
          // The preflight observer of this service reads one row at a time, so another order or another observed value gives STALE_REVIEW.
          const { response: updated, peak } = await updateMeasured(service, copy, repositoryId, r);
          expect({ outcome: outcome(updated), peak, rows: resultsOf(updated).map((row) => [row.path, row.state]) }).toEqual({
            outcome: SUCCEEDED,
            peak: 1,
            rows: ROWS.map((path) => [path, ["b", "d", "j"].includes(path) ? "moved" : "unchanged"]),
          });
        },
        1,
      );
    });

    parallelCase("the list review runs at least 2 and at most 9 review Git processes at once, and a scoped review runs 1", async () => {
      const w = world();
      await withTree(w, "t148-lanes", async (service) => {
        const repositoryId = await registered(service, w);
        const list = await sendReview(service, repositoryId);
        const listed = await service.response(list, NO_TOTAL_DEADLINE_WAIT_MS);
        const listPeak = peakOf(insideOf(w, service, await service.operationId(list)));
        const scoped = await sendReview(service, repositoryId, "a");
        const scopedOutcome = outcome(await service.response(scoped, NO_TOTAL_DEADLINE_WAIT_MS));
        const scopedPeak = peakOf(insideOf(w, service, await service.operationId(scoped)));
        console.log(`OBSERVATION T148: peak list ${listPeak}, peak scoped ${scopedPeak}`);
        expect({ list: outcome(listed), scoped: scopedOutcome, listAtLeast2: listPeak >= 2, listAtMost9: listPeak <= 9, scopedPeak }).toEqual({ list: SUCCEEDED, scoped: SUCCEEDED, listAtLeast2: true, listAtMost9: true, scopedPeak: 1 });
      });
    });

    // Contract Δ12 "Job close", note of 2026-11-07: a recorded deadline stops the review. No read runs again, and no read starts after it.
    parallelCase("a 1 ms deadline on the mark read of row 0 fails the review with DEADLINE; each held read of three other rows ends with exit code null and runs no second time", async () => {
      const w = world();
      await withTree(w, "t148-mark-deadline", async (service) => {
        const repositoryId = await registered(service, w);
        const release = siblingsDeadline(service, (c) => isTrackCall(c.arguments) && at(w, "a")(c), ["b", "c", "d"].map((path) => (c: Call) => at(w, path)(c) && firstRead(c)));
        let response: ServiceResponse;
        try {
          response = await service.response(await sendReview(service, repositoryId), NO_TOTAL_DEADLINE_WAIT_MS);
        } finally {
          release();
        }
        const exits = (path: string, match: (c: Call) => boolean) => callsSince(service).filter((c) => at(w, path)(c) && match(c)).map((c) => [c.exit?.exitCode ?? null, c.exit?.deadline ?? null]);
        expect({ outcome: outcome(response), target: exits("a", (c) => isTrackCall(c.arguments)), held: ["b", "c", "d"].map((path) => exits(path, firstRead)) }).toEqual({
          outcome: { state: "failed", code: "DEADLINE" },
          target: [[null, "deadline"]],
          held: [0, 1, 2].map(() => [[null, null]]),
        });
      });
    });

    // Review finding (b): the nested read of row a records its deadline while pass B still has rows k and l to read.
    parallelCase("a 1 ms deadline on the nested read of row a while the first reads of 7 other rows wait fails the review with DEADLINE; no held read runs again, and no review read starts after the deadline", async () => {
      const w = world();
      const siblings = ["b", "c", "d", "f", "g", "i", "j"];
      await withTree(w, "t148-deadline-first", async (service) => {
        const repositoryId = await registered(service, w);
        const isTarget = (c: Call) => at(w, "a")(c) && commandOf(c.arguments).join(" ") === "cat-file --batch-check";
        const release = siblingsDeadline(service, isTarget, siblings.map((path) => (c: Call) => at(w, path)(c) && firstRead(c)));
        let requestId = "";
        let response: ServiceResponse;
        try {
          requestId = await sendReview(service, repositoryId);
          response = await service.response(requestId, NO_TOTAL_DEADLINE_WAIT_MS);
        } finally {
          release();
        }
        const calls = callsOf(service, await service.operationId(requestId));
        const target = calls.filter(isTarget);
        const exits = (path: string, match: (c: Call) => boolean) => calls.filter((c) => at(w, path)(c) && match(c)).map((c) => [c.exit?.exitCode ?? null, c.exit?.deadline ?? null]);
        // The service records the deadline when the exit of the target arrives.
        const recordedAt = target.length === 1 && target[0]!.durationMs !== undefined ? target[0]!.at + target[0]!.durationMs : Number.POSITIVE_INFINITY;
        expect({
          outcome: outcome(response),
          target: target.map((c) => [c.exit?.exitCode ?? null, c.exit?.deadline ?? null]),
          held: Object.fromEntries(siblings.map((path) => [path, exits(path, firstRead)])),
          late: calls.filter((c) => c.at > recordedAt).map((c) => [gitLocation(c.arguments), commandOf(c.arguments).join(" ")]),
        }).toEqual({
          outcome: { state: "failed", code: "DEADLINE" },
          target: [[null, "deadline"]],
          held: Object.fromEntries(siblings.map((path) => [path, [[null, null]]])),
          late: [],
        });
      });
    });

    // Contract Δ12 "Job close", note of 2026-11-07: a recorded deadline decides before an earlier failed row.
    // Row a: `rev-parse --verify` exits 1 and HEAD names a branch, so `show-ref --exists` decides. It exits 0, so row a fails with GIT_FAILED.
    parallelCase("row a fails with GIT_FAILED after an exit 1, and then the held symbolic-ref read of row c records a 1 ms deadline: the review fails with DEADLINE", async () => {
      const w = world();
      await withTree(w, "t148-deadline-after-failure", async (service) => {
        const { runner } = service;
        const repositoryId = await registered(service, w);
        const from = runner.calls.length;
        const cmd = (c: { arguments: readonly string[] }) => commandOf(c.arguments).join(" ");
        const isFirstOfA = (c: { arguments: readonly string[] }) => at(w, "a")(c) && firstRead(c);
        const isExistsOfA = (c: { arguments: readonly string[] }) => at(w, "a")(c) && commandOf(c.arguments)[0] === "show-ref";
        const isTarget = (c: { arguments: readonly string[] }) => at(w, "c")(c) && cmd(c) === "symbolic-ref -q HEAD";
        let failedOnce = false;
        runner.inject.exit = (c) => (!failedOnce && isFirstOfA(c) ? ((failedOnce = true), 1) : undefined);
        // The start holds come first, so the deadline hook sees the target only after its release.
        const heldTarget = once(isTarget);
        const releaseTarget = runner.holdStart(heldTarget);
        const releaseExists = runner.holdStart(once(isExistsOfA));
        let armed = true;
        const releaseHook = runner.holdStart((call) => {
          if (armed && heldTarget(call)) {
            armed = false;
            runner.inject.deadlineMs = 1;
            queueMicrotask(() => void (runner.inject.deadlineMs = null));
          }
          return false;
        });
        const since = () => callsSince(service, from);
        let response: ServiceResponse;
        try {
          const requestId = await sendReview(service, repositoryId);
          await until(() => since().some(isTarget) && since().some(isExistsOfA), "the held reads of rows a and c", 60_000);
          releaseExists();
          await until(() => since().some((c) => isExistsOfA(c) && c.exit !== undefined), "the show-ref read of row a", 60_000);
          releaseTarget();
          response = await service.response(requestId, NO_TOTAL_DEADLINE_WAIT_MS);
        } finally {
          releaseExists();
          releaseTarget();
          releaseHook();
          runner.inject.exit = undefined;
        }
        const exits = (match: (c: Call) => boolean) => since().filter(match).map((c) => [c.exit?.exitCode ?? null, c.exit?.deadline ?? null]);
        expect({ outcome: outcome(response), first: exits(isFirstOfA), exists: exits(isExistsOfA), target: exits(isTarget) }).toEqual({
          outcome: { state: "failed", code: "DEADLINE" },
          first: [[1, null]],
          exists: [[0, null]],
          target: [[null, "deadline"]],
        });
      });
    });

    type FactsRequest = Parameters<GitRunner["fileFacts"]>[0];
    // The hooks folder of the Git directory `.git/modules/<name>` of a row, in any root.
    const hooksOf = (name: string) => (request: FactsRequest) => request.files.some((f) => `/${f.path.join("/")}/`.includes(`/modules/${name}/hooks/`));
    const anyHooks = (request: FactsRequest) => request.files.some((f) => /\/modules\/.+\/hooks\//.test(`/${f.path.join("/")}/`));
    // The `top` read of a reviewer with 8 lanes whose runner walks through `facts` and `identities`. `real` is the walk of the service runner.
    const walkTop = async (
      service: Service,
      w: TreeWorld,
      facts: (real: GitRunner["fileFacts"]) => GitRunner["fileFacts"],
      identities = (real: GitRunner["identities"]): GitRunner["identities"] => real,
    ) => {
      const { createSubmoduleReviewer } = (await review()) as typeof import("../../src/git-service/submodule-review");
      const git = gitPath();
      const probed = await probeGit(service.runner, { bootstrapId: service.runner.addContext("gitProbe", git), executablePath: git });
      if (!("installation" in probed)) throw new Error(`probe failed: ${JSON.stringify(probed)}`);
      const registrations = createRegistrations({ runner: service.runner, unfinishedMutation: () => false });
      const registered = await registrations.register({ operationId: crypto.randomUUID(), bootstrapId: service.runner.addContext("repositoryDiscovery", w.sup), installation: probed.installation, signal: new AbortController().signal });
      if (!registered.ok || !("repositoryId" in registered.result)) throw new Error(`registration failed: ${JSON.stringify(registered)}`);
      const workspace = registrations.get(registered.result.repositoryId)!;
      const runner: GitRunner = {
        ...service.runner,
        fileFacts: facts((request, signal) => service.runner.fileFacts(request, signal)),
        identities: identities((operationId, context, paths, signal) => service.runner.identities(operationId, context, paths, signal)),
      };
      const environment = serviceEnv(w.env);
      const trust = trustModule.createTrust({ runner, environment });
      const reviewer = createSubmoduleReviewer({ runner, trust, approvals: approvalsModule.createApprovals(), environment, listingTuple: async () => null });
      const t = { operationId: crypto.randomUUID(), signal: new AbortController().signal, workspace, installation: probed.installation };
      const head = await captureHead(runner, t);
      if (!("state" in head)) throw new Error(`no HEAD: ${JSON.stringify(head)}`);
      const index = await listingOf({ ...t, runner, trust } as unknown as ObserveContext, indexEntryArgs(), (bytes) => parseIndexListing(bytes, workspace.objectFormat));
      if (!("value" in index)) throw new Error(`no index: ${JSON.stringify(index)}`);
      return reviewer.observe(t, undefined, null, undefined, false, SUBMODULE_WORK_PARALLEL).top({ head, indexEntries: index.value });
    };

    // Contract Δ12 "Job close", note of 2026-11-07, and 001 §5 "Deadline outcomes": a walk deadline records a deadline as a Git process deadline does.
    // A runner wrapper answers the hooks walk of the program listing of row a with a refusal, then the one of row c with the walk deadline.
    parallelCase("the program listing walk of row a is refused, and then the listing walk of row c ends with the walk deadline: the observation ends with the deadline stop", async () => {
      const w = world();
      await withTree(w, "t148-walk-deadline", async (service) => {
        let refused = 0;
        let stopped = 0;
        let answered = () => {};
        const aAnswered = new Promise<void>((resolve) => (answered = resolve));
        const read = await walkTop(service, w, (real) => async (request, signal) => {
          if (hooksOf("a")(request)) {
            refused++;
            answered();
            throw new RunnerRefusal("UNKNOWN_TARGET");
          }
          if (hooksOf("c")(request)) {
            stopped++;
            await aAnswered;
            return { stop: "deadline" };
          }
          return real(request, signal);
        });
        expect({ read, refused, stopped }).toEqual({ read: { stop: "deadline" }, refused: 1, stopped: 1 });
      });
    });

    // Contract Δ12 "Job close": a walk deadline closes no Job, so the running reads end by themselves. After the service has the reply, no read starts.
    // The listing seam keeps the other lanes busy until the listing of row c returns. So a queued listing can begin only after the service has the reply.
    // Row c gets its answer after each other lane waits in its hooks walk or holds its ended listing.
    // The `pre-commit` file gives the running listing of row a a digest read after its walk (contract §7 "Program file digests").
    parallelCase("the listing walk of row c ends with the walk deadline while the other lanes run: the running walks end by themselves, and no read starts after the service has the reply", async () => {
      const w = world();
      const hook = join(w.sup, ".git", "modules", "a", "hooks", "pre-commit");
      const deferred = () => {
        let open = () => {};
        const opened = new Promise<void>((resolve) => (open = resolve));
        return { open, opened };
      };
      const lanes = SUBMODULE_WORK_PARALLEL;
      const [othersWaiting, cAnswered, cListed, othersEnded] = [deferred(), deferred(), deferred(), deferred()];
      let late = false;
      let listings = 0;
      let waiting = 0;
      let walks = 0;
      let ended = 0;
      const reads: { kind: "fileFacts" | "identities"; late: boolean; paths: string[] }[] = [];
      const held: string[] = [];
      const start = (kind: "fileFacts" | "identities", paths: string[]) => reads.push({ kind, late, paths });
      const wait = () => {
        if (++waiting === lanes - 1) othersWaiting.open();
      };
      const real = trustModule.listSubmoduleTrust;
      // The reviewer begins the listings of the first `lanes` rows at once, in row order. Each later listing begins in a freed lane.
      const listing = spyOn(trustModule, "listSubmoduleTrust").mockImplementation(async (...args: Parameters<typeof real>) => {
        if (listings++ >= lanes) return real(...args);
        const gitDirectory = args[5].gitDirectory;
        if (gitDirectory !== null && basename(gitDirectory) === "c") {
          try {
            return await real(...args);
          } finally {
            cListed.open();
            await othersEnded.opened;
          }
        }
        try {
          return await real(...args);
        } finally {
          if (!late) wait();
          await cListed.opened;
          if (++ended === lanes - 1) othersEnded.open();
        }
      });
      try {
        writeFileSync(hook, "#!/bin/sh\n", { mode: 0o755 });
        await withTree(w, "t148-walk-deadline-late", async (service) => {
          const read = await walkTop(
            service,
            w,
            (realFacts) => async (request, signal) => {
              start("fileFacts", request.files.map((f) => f.path.join("/")));
              if (hooksOf("c")(request)) {
                await othersWaiting.opened;
                late = true;
                cAnswered.open();
                return { stop: "deadline" };
              }
              if (late || !anyHooks(request)) return realFacts(request, signal);
              walks++;
              wait();
              await cAnswered.opened;
              const reply = await realFacts(request, signal);
              held.push(Array.isArray(reply) ? "facts" : JSON.stringify(reply));
              return reply;
            },
            (realIds) => async (operationId, context, paths, signal) => {
              start("identities", [...paths]);
              return realIds(operationId, context, paths, signal);
            },
          );
          expect({ read, answered: late, ended, walked: walks > 0, held, lateReads: reads.filter((r) => r.late) }).toEqual({
            read: { stop: "deadline" },
            answered: true,
            ended: lanes - 1,
            walked: true,
            held: Array.from({ length: walks }, () => "facts"),
            lateReads: [],
          });
        });
      } finally {
        listing.mockRestore();
        rmSync(hook, { force: true });
      }
    });

    parallelCase("a 1 ms deadline on the config list of row 5 fails the review with DEADLINE, and no review process ends after the response", async () => {
      const w = world();
      await withTree(w, "t148-deadline", async (service) => {
        const { runner } = service;
        const repositoryId = await registered(service, w);
        const isTarget = once((c) => at(w, "f")(c) && isConfigList(c));
        // The read of the last row waits to start until the test releases it. A review that waits for its reads cannot answer before that.
        const isLate = once((c) => at(w, "l")(c) && firstRead(c));
        let armed = true;
        const releaseTarget = runner.holdStart(isTarget);
        const releaseLate = runner.holdStart(isLate);
        const releaseHook = runner.holdStart((call) => {
          if (armed && isTarget(call)) {
            armed = false;
            runner.inject.deadlineMs = 1;
            queueMicrotask(() => void (runner.inject.deadlineMs = null));
          }
          return false;
        });
        let requestId = "";
        let response: ServiceResponse;
        try {
          requestId = await sendReview(service, repositoryId);
          await until(() => runner.calls.some((c) => at(w, "l")(c) && firstRead(c)), "the read of row l", 60_000);
          releaseTarget();
          await until(() => runner.calls.some((c) => at(w, "f")(c) && isConfigList(c) && c.exit !== undefined), "the deadline of row f", 30_000);
          for (const end = performance.now() + 3_000; !service.responseAt.has(requestId) && performance.now() < end; ) await Bun.sleep(20);
          releaseLate();
          response = await service.response(requestId, NO_TOTAL_DEADLINE_WAIT_MS);
        } finally {
          releaseTarget();
          releaseLate();
          releaseHook();
        }
        const end = service.responseAt.get(requestId)!;
        const calls = callsOf(service, await service.operationId(requestId));
        const late = calls.filter((c) => c.durationMs === undefined || c.at + c.durationMs > end).map((c) => commandOf(c.arguments).join(" "));
        const deadline = calls.filter((c) => at(w, "f")(c) && isConfigList(c)).map((c) => c.exit?.deadline ?? null);
        expect({ outcome: outcome(response), late, deadline }).toEqual({ outcome: { state: "failed", code: "DEADLINE" }, late: [], deadline: ["deadline"] });
      });
    });

    parallelCase("Cancel while 8 reads run ends the review canceled; no review process starts after Cancel or ends after the response", async () => {
      const w = world();
      await withTree(w, "t148-cancel", async (service) => {
        const repositoryId = await registered(service, w);
        const held = new Set<object>();
        const dirs = new Set<string>();
        const resume = service.runner.pauseStdout((c) => {
          if (held.has(c)) return true;
          const where = gitLocation(c.arguments);
          if (where === null || !insideSubmodule(w.sup, c.arguments) || !firstRead(c) || dirs.size >= 8 || dirs.has(where)) return false;
          dirs.add(where);
          held.add(c);
          return true;
        });
        let requestId = "";
        let canceledAt = 0;
        let response: ServiceResponse;
        try {
          requestId = await sendReview(service, repositoryId);
          await until(() => held.size === 8, "8 held reads", 60_000);
          canceledAt = performance.now();
          await service.cancel(await service.operationId(requestId));
          response = await service.response(requestId, NO_TOTAL_DEADLINE_WAIT_MS);
        } finally {
          resume();
        }
        const end = service.responseAt.get(requestId)!;
        const calls = callsOf(service, await service.operationId(requestId));
        expect({
          state: response.state,
          held: held.size,
          started: calls.filter((c) => c.at > canceledAt).length,
          late: calls.filter((c) => c.durationMs === undefined || c.at + c.durationMs > end).length,
        }).toEqual({ state: "canceled", held: 8, started: 0, late: 0 });
      });
    });

    parallelCase("4 MiB of stderr on one read of row 3 fails the review with OUTPUT_LIMIT", async () => {
      const w = world();
      await withTree(w, "t148-stderr", async (service) => {
        const repositoryId = await registered(service, w);
        const hit = once((c) => at(w, "d")(c) && isConfigList(c));
        service.runner.inject.stderr = (c) => (hit(c) ? new Uint8Array(UNEXPECTED_DIAGNOSTIC_BYTES_PER_OPERATION) : undefined);
        const response = await service.response(await sendReview(service, repositoryId), NO_TOTAL_DEADLINE_WAIT_MS);
        expect(outcome(response)).toEqual({ state: "failed", code: "OUTPUT_LIMIT" });
      });
    });

    parallelCase("a branch row at its HEAD commit and a detached row each start 7 Git processes; one rev-parse prints the Git directory and the hooks path, and a relative core.hooksPath keeps its hook and digest", async () => {
      const w = treeWorld("t148-processes", { detached: {}, onmain: {} });
      const onmain = join(w.sup, "onmain");
      treeGit(w, onmain, TRACK_MAIN);
      treeGit(w, onmain, ["config", "core.hooksPath", ".hooks"]);
      const hook = put(onmain, ".hooks/post-checkout", "#!/bin/sh\nexit 0\n");
      await withTree(w, "t148-processes", async (service) => {
        const { r } = await reviewedTree(service, w);
        const per = (path: string) => callsSince(service).filter(at(w, path));
        // The `-C` value is the row folder. Every other argument is exact.
        const paths = (path: string) => per(path).filter((c) => commandOf(c.arguments)[1] === "--absolute-git-dir").map((c) => c.arguments.map((a, i) => (i === 3 ? relative(join(w.sup, path), a) : a)));
        const row = rowOf(r, "onmain");
        const hooks = r.programs.filter((p) => "rowId" in p && p.rowId === row.rowId && p.scope === "hooks").map((p) => ({ key: p.key, at: relative(hook, p.program), digest: p.digest }));
        const got = { outcome: outcome(r.response), onmain: per("onmain").length, detached: per("detached").length, paths: [paths("onmain"), paths("detached")], hooks };
        console.log(`OBSERVATION T148: ${JSON.stringify({ onmain: per("onmain").map((c) => commandOf(c.arguments).slice(0, 2).join(" ")), detached: per("detached").map((c) => commandOf(c.arguments).slice(0, 2).join(" ")) })}`);
        const merged = ["--no-lazy-fetch", "--no-optional-locks", "-C", "", "--git-dir=.git", "rev-parse", "--absolute-git-dir", "--git-path", "hooks"];
        expect(got).toEqual({ outcome: SUCCEEDED, onmain: 7, detached: 7, paths: [[merged], [merged]], hooks: [{ key: "post-checkout", at: "", digest: fileSha256(hook) }] });
      });
    });

    parallelCase("the kept-directory walk starts no rev-parse in a row Git directory, and a kept directory without a row keeps its read, its programs, and its refusals", async () => {
      const w = treeWorld("t148-walk", { a: { x: {} }, b: {}, m: {} });
      const gitDirOf = (dir: string) => resolve(treeGit(w, dir, ["rev-parse", "--absolute-git-dir"]).trim());
      const m = join(w.sup, "m");
      treeGit(w, m, ["commit", "-q", "--allow-empty", "-m", "unsaved"]);
      treeGit(w, m, ["config", "submodule.z.gitdir", "elsewhere"]);
      const kept = gitDirOf(m);
      treeGit(w, w.sup, ["rm", "-q", "-f", "m"]);
      const rowDirs = ["a", "a/x", "b"].map((path) => gitDirOf(join(w.sup, ...path.split("/"))));
      await withTree(w, "t148-walk", async (service) => {
        const { r } = await reviewedTree(service, w);
        // The commands that name `dir` with `--git-dir=`.
        const reads = (dir: string) =>
          callsSince(service)
            .filter((c) => c.arguments.some((a) => a.startsWith("--git-dir=") && a !== "--git-dir=.git" && relative(dir, a.slice("--git-dir=".length)) === ""))
            .map((c) => commandOf(c.arguments).join(" "));
        expect({
          outcome: outcome(r.response),
          rowWalks: rowDirs.map((dir) => reads(dir)),
          kept: reads(kept).filter((c) => c.startsWith("rev-parse --absolute-git-dir")),
          programs: r.programs.some((p) => "gitDirectory" in p && relative(kept, p.gitDirectory) === ""),
          refusals: r.refusals.map((x) => [x.reason, relative(kept, x.path)]),
        }).toEqual({
          outcome: SUCCEEDED,
          rowWalks: [[], [], []],
          kept: ["rev-parse --absolute-git-dir", "rev-parse --absolute-git-dir --git-path hooks"],
          programs: true,
          refusals: [["unsaved-commits", ""], ["gitdir-config", ""]],
        });
      });
    });
  });
});
