// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T030: the `submodule-sync` action (spec FR-040 to FR-044, plan.md D5, research.md R5).
// The result values come from fresh reads after the step.

import { describe, expect } from "bun:test";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RunnerRefusal } from "../../src/git-service/git-runner";
import { printOrigin } from "../origin";
import { FIXTURE_ROOT, ownedGit, useFixtureRoot } from "./fixture-root";
import { gitPath, valuesOf } from "./hunk-harness";
import { caseTest, type Capability } from "./service-harness";
import { reviewSubmodules, treeGit, treeWorld, type MiniWorld } from "./submodule-harness";
import { bytesBelow, CORE, expectSafeSteps, g, outcome, refusalOf, refused, review, reviewed, run, stepsOf, subDir, SUCCEEDED, withWorld, world } from "./submodule-manage-harness";

printOrigin("../../src/git-service/submodule-manage.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T030";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 180_000;
type Row = { path: string; urlModules: string | null; urlSettings: string | null; remote: { name: string; url: string | null } | null; state: string };
type Change = { path: string; where: string; remote?: string; old: string | null; new: string | null };

const setModulesUrl = (w: ReturnType<typeof world>, url: string) => {
  const path = join(w.sup.dir, ".gitmodules");
  writeFileSync(path, readFileSync(path, "utf8").replace(/url = .*/, `url = ${url}`));
};
const movedUrl = (w: ReturnType<typeof world>) => `${w.root.replaceAll("\\", "/")}/moved.git`;

describe("T030 Sync rows and results", () => {
  caseTest(TASK, "a changed absolute URL: the plan row is change; the result lists the old and new settings and remote URLs", SHELL, async () => {
    const w = world("f025-sync-change");
    setModulesUrl(w, movedUrl(w));
    await withWorld(w, "f025-sync-change", async (service, r) => {
      const rv = await reviewed(service, r, { action: "submodule-sync", path: null });
      expect((rv.plan as { rows: Row[] }).rows).toEqual([{ path: CORE, urlModules: movedUrl(w), urlSettings: w.solo.url, remote: { name: "origin", url: w.solo.url }, state: "change" }]);
      const from = service.runner.calls.length;
      const response = await run<{ changes: Change[] }>(service, r, rv.workbenchToken);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(response.result!.changes).toEqual([
        { path: CORE, where: "settings", old: w.solo.url, new: movedUrl(w) },
        { path: CORE, where: "remote", remote: "origin", old: w.solo.url, new: movedUrl(w) },
      ]);
      const steps = stepsOf(service, from);
      expect(steps.map((a) => a.slice(1))).toEqual([["submodule", "sync", "--recursive", "--"]]);
      expectSafeSteps(steps);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "one-row scope passes the literal path", SHELL, async () => {
    const w = world("f025-sync-scope");
    setModulesUrl(w, movedUrl(w));
    await withWorld(w, "f025-sync-scope", async (service, r) => {
      const rv = await reviewed(service, r, { action: "submodule-sync", path: CORE });
      const from = service.runner.calls.length;
      expect(outcome(await run(service, r, rv.workbenchToken))).toEqual(SUCCEEDED);
      expect(stepsOf(service, from).map((a) => a.slice(1))).toEqual([["submodule", "sync", "--recursive", "--", `:(literal)${CORE}`]]);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a relative URL row is relative; the result takes the resolved URL from the fresh read", SHELL, async () => {
    const w = world("f025-sync-relative");
    g(w, w.sup.dir, ["config", "--local", `submodule.${CORE}.url`, movedUrl(w)]);
    await withWorld(w, "f025-sync-relative", async (service, r) => {
      const rv = await reviewed(service, r, { action: "submodule-sync", path: null });
      expect((rv.plan as { rows: Row[] }).rows.map((row) => row.state)).toEqual(["relative"]);
      const response = await run<{ changes: Change[] }>(service, r, rv.workbenchToken);
      expect(response.result!.changes).toEqual([{ path: CORE, where: "settings", old: movedUrl(w), new: w.solo.url }]);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "equal settings URLs with a different submodule remote URL is change, not same; equal URLs are same", SHELL, async () => {
    const w = world("f025-sync-remote");
    setModulesUrl(w, w.solo.url);
    g(w, subDir(w), ["config", "--local", "remote.origin.url", movedUrl(w)]);
    await withWorld(w, "f025-sync-remote", async (service, r) => {
      const rows = async () => ((await reviewed(service, r, { action: "submodule-sync", path: null })).plan as { rows: Row[] }).rows.map((row) => row.state);
      expect(await rows()).toEqual(["change"]);
      g(w, subDir(w), ["config", "--local", "remote.origin.url", w.solo.url]);
      expect(await rows()).toEqual(["same"]);
    });
  }, TIMEOUT_MS);

  // `redactUrlUserInfo` gives both URLs the same text, so only the raw values show the change.
  caseTest(TASK, "URLs that differ only in the user name: the row is change, and the result lists the remote change", SHELL, async () => {
    const w = world("f025-sync-user");
    const alice = "ssh://alice@example.invalid/x.git";
    setModulesUrl(w, alice);
    g(w, w.sup.dir, ["config", "--local", `submodule.${CORE}.url`, alice]);
    g(w, subDir(w), ["config", "--local", "remote.origin.url", "ssh://bob@example.invalid/x.git"]);
    await withWorld(w, "f025-sync-user", async (service, r) => {
      const rv = await reviewed(service, r, { action: "submodule-sync", path: null });
      const [row] = (rv.plan as { rows: Row[] }).rows;
      expect({ state: row!.state, shownSame: row!.remote?.url === row!.urlModules }).toEqual({ state: "change", shownSame: true });
      const response = await run<{ changes: Change[] }>(service, r, rv.workbenchToken);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(response.result!.changes).toEqual([{ path: CORE, where: "remote", remote: "origin", old: row!.remote!.url, new: row!.urlModules }]);
    });
    expect(g(w, subDir(w), ["config", "--local", "remote.origin.url"]).trim()).toBe(alice);
  }, TIMEOUT_MS);

  caseTest(TASK, "an inactive row is inactive and keeps its settings URL", SHELL, async () => {
    const w = world("f025-sync-inactive");
    g(w, w.sup.dir, ["config", "--local", "submodule.active", "nomatch"]);
    g(w, w.sup.dir, ["config", "--local", `submodule.${CORE}.active`, "false"]);
    setModulesUrl(w, movedUrl(w));
    await withWorld(w, "f025-sync-inactive", async (service, r) => {
      const rv = await reviewed(service, r, { action: "submodule-sync", path: null });
      expect((rv.plan as { rows: Row[] }).rows.map((row) => row.state)).toEqual(["inactive"]);
      const response = await run<{ changes: Change[] }>(service, r, rv.workbenchToken);
      expect(response.result!.changes).toEqual([]);
    });
  }, TIMEOUT_MS);
});

describe("T030 nested rows and the 004 host line", () => {
  caseTest(TASK, "a nested row of a checked-out parent is a row, and the sync writes its settings and remote URLs", SHELL, async () => {
    const t = treeWorld("f025-sync-nested", { mid: { leaf: {} } });
    const w = { root: t.root, env: t.env, sup: { dir: t.sup } } as MiniWorld;
    const [mid, leaf] = [join(t.sup, "mid"), join(t.sup, "mid", "leaf")];
    const moved = movedUrl(w);
    const old = treeGit(t, mid, ["config", "--local", "submodule.leaf.url"]).trim();
    treeGit(t, mid, ["config", "--file", ".gitmodules", "submodule.leaf.url", moved]);
    await withWorld(w, "f025-sync-nested", async (service, r) => {
      const rv = await reviewed(service, r, { action: "submodule-sync", path: null });
      expect((rv.plan as { rows: Row[] }).rows.map((row) => [row.path, row.state, row.urlModules, row.urlSettings]).slice(1)).toEqual([["mid/leaf", "change", moved, old]]);
      const response = await run<{ changes: Change[] }>(service, r, rv.workbenchToken);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(response.result!.changes).toEqual([
        { path: "mid/leaf", where: "settings", old, new: moved },
        { path: "mid/leaf", where: "remote", remote: "origin", old, new: moved },
      ]);
    });
    expect([treeGit(t, mid, ["config", "--local", "submodule.leaf.url"]).trim(), treeGit(t, leaf, ["config", "--local", "remote.origin.url"]).trim()]).toEqual([moved, moved]);
  }, TIMEOUT_MS);

  // The index records a commit that the submodule does not have, so the update review plans a fetch and compares the hosts.
  caseTest(TASK, "FR-044: after a sync the 004 host line compares with the new settings URL", SHELL, async () => {
    const w = world("f025-sync-hosts");
    const [oldUrl, newUrl] = ["https://old.example.invalid/solo.git", "https://new.example.invalid/solo.git"];
    g(w, w.sup.dir, ["config", "--local", `submodule.${CORE}.url`, oldUrl]);
    g(w, subDir(w), ["remote", "set-url", "origin", oldUrl]);
    g(w, subDir(w), ["remote", "add", "mirror", oldUrl]);
    g(w, w.sup.dir, ["update-index", "--cacheinfo", `160000,${"1".repeat(40)},${CORE}`]);
    g(w, w.sup.dir, ["config", "--file", ".gitmodules", `submodule.${CORE}.url`, newUrl]);
    await withWorld(w, "f025-sync-hosts", async (service, r) => {
      const hosts = async () => valuesOf((await reviewSubmodules(service, r.repositoryId)).response.result, "hosts")[0];
      expect(await hosts()).toEqual([]);
      const rv = await reviewed(service, r, { action: "submodule-sync", path: null });
      expect(outcome(await run(service, r, rv.workbenchToken))).toEqual(SUCCEEDED);
      expect(await hosts()).toEqual([{ path: CORE, fetch: { kind: "host", name: "old.example.invalid" }, settings: { kind: "host", name: "new.example.invalid" } }]);
    });
  }, TIMEOUT_MS);
});

describe("T030 refusals", () => {
  // SUBMODULE_REVIEW_SUBMODULES is 1,024 (contract Δ12 "Submodule count").
  caseTest(TASK, "more than 1,024 rows refuse limit with no step", SHELL, async () => {
    const w = world("f025-sync-limit");
    const paths = Array.from({ length: 1_024 }, (_, i) => `many/s${i}`);
    appendFileSync(join(w.sup.dir, ".gitmodules"), paths.map((p) => `[submodule "${p}"]\n\tpath = ${p}\n\turl = ../solo.git\n`).join(""));
    ownedGit(gitPath(), FIXTURE_ROOT, w.sup.dir, ["update-index", "-z", "--index-info"], { env: w.env, input: Buffer.from(paths.map((p) => `160000 ${w.solo.second} 0\t${p}\0`).join("")) });
    await withWorld(w, "f025-sync-limit", async (service, r) => {
      const from = service.runner.calls.length;
      expect<unknown>(refusalOf(await review(service, r, { action: "submodule-sync", path: null }))).toEqual(refused("limit"));
      expect(stepsOf(service, from)).toEqual([]);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a .gitmodules change after the review refuses STALE_SELECTION with no step", SHELL, async () => {
    const w = world("f025-sync-stale");
    await withWorld(w, "f025-sync-stale", async (service, r) => {
      const rv = await reviewed(service, r, { action: "submodule-sync", path: null });
      setModulesUrl(w, movedUrl(w));
      const from = service.runner.calls.length;
      expect(outcome(await run(service, r, rv.workbenchToken))).toEqual({ state: "failed", code: "STALE_SELECTION" });
      expect(stepsOf(service, from)).toEqual([]);
    });
  }, TIMEOUT_MS);

  // Git `remote.c` dies on a `branch.<name>.remote` key without a value, so its sync of the row fails.
  caseTest(TASK, "a submodule branch.<name>.remote key without a value refuses remote-config", SHELL, async () => {
    const w = world("f025-sync-remote-config");
    writeFileSync(join(w.sup.dir, ".git", "modules", ...CORE.split("/"), "config"), '[branch "x"]\n\tremote\n', { flag: "a" });
    const before = bytesBelow(w.root);
    await withWorld(w, "f025-sync-remote-config", async (service, r) => {
      const from = service.runner.calls.length;
      // The refusal names the branch of the value-less key, so the text names no `<name>` placeholder.
      expect<unknown>(refusalOf(await review(service, r, { action: "submodule-sync", path: null }))).toEqual(refused("remote-config", { path: CORE, branch: "x" }));
      expect(stepsOf(service, from)).toEqual([]);
    });
    expect(bytesBelow(w.root)).toEqual(before);
  }, TIMEOUT_MS);

  // Git `config.c` rejects the key `branch..remote` (an empty subsection). The service then knows no branch name.
  caseTest(TASK, "a submodule key with an empty branch name refuses remote-config without a branch", SHELL, async () => {
    const w = world("f025-sync-remote-empty");
    writeFileSync(join(w.sup.dir, ".git", "modules", ...CORE.split("/"), "config"), '[branch ""]\n\tremote = origin\n', { flag: "a" });
    await withWorld(w, "f025-sync-remote-empty", async (service, r) => {
      expect<unknown>(refusalOf(await review(service, r, { action: "submodule-sync", path: null }))).toEqual(refused("remote-config", { path: CORE }));
    });
  }, TIMEOUT_MS);

  // Spec FR-004: only a fact change gives STALE_SELECTION. A refused confirmation keeps its own code.
  caseTest(TASK, "a refused confirmation request ends with its own code and starts no step", SHELL, async () => {
    const w = world("f025-sync-refusal");
    g(w, subDir(w), ["config", "--local", "filter.x.smudge", "cat"]);
    await withWorld(w, "f025-sync-refusal", async (service, r) => {
      const rv = await reviewed(service, r, { action: "submodule-sync", path: null });
      expect((rv.plan as { programs: unknown[] }).programs.length).toBeGreaterThan(0);
      service.runner.inject.confirmRun = () => Promise.reject(new RunnerRefusal("INVALID_REQUEST", "confirmRun"));
      const from = service.runner.calls.length;
      const frames = service.runner.frames.length;
      expect(outcome(await run(service, r, rv.workbenchToken))).toEqual({ state: "failed", code: "INVALID_REQUEST" });
      expect(stepsOf(service, from)).toEqual([]);
      // Feature 025 contract Δ4: the confirmation names Synchronize submodule URLs (tasks.md T047).
      expect(service.runner.frames.slice(frames).filter((f) => (f as { type?: string }).type === "confirmRun").map((f) => (f as { action?: string }).action)).toEqual(["submodule-sync"]);
    });
  }, TIMEOUT_MS);

  // Contract §5: the handler's own check before the step ends through `reconcile`, so the outcome is `failed` with STALE_SELECTION.
  caseTest(TASK, "a .gitmodules change at the step checkpoint refuses STALE_SELECTION with no step", SHELL, async () => {
    const w = world("f025-sync-checkpoint");
    await withWorld(
      w,
      "f025-sync-checkpoint",
      async (service, r) => {
        const rv = await reviewed(service, r, { action: "submodule-sync", path: null });
        const from = service.runner.calls.length;
        expect(outcome(await run(service, r, rv.workbenchToken))).toEqual({ state: "failed", code: "STALE_SELECTION" });
        expect(stepsOf(service, from)).toEqual([]);
      },
      { submoduleManageCheckpoint: () => setModulesUrl(w, movedUrl(w)) },
    );
  }, TIMEOUT_MS);

  // Trust gates only a repository-controlled program. T006 probe: `submodule sync` runs the parent `core.fsmonitor`.
  caseTest(TASK, "missing parent trust refuses TRUST_REQUIRED for a parent core.fsmonitor and starts no program", SHELL, async () => {
    const w = world("f025-sync-trust");
    g(w, w.sup.dir, ["config", "--local", "core.fsmonitor", `printf x >> '${join(w.root, "fsmonitor.marker").replaceAll("\\", "/")}'`]);
    const before = bytesBelow(w.root);
    await withWorld(
      w,
      "f025-sync-trust",
      async (service, r) => {
        const response = await review(service, r, { action: "submodule-sync", path: null });
        expect<unknown>({ ...outcome(response), result: response.result }).toEqual({ state: "failed", code: "TRUST_REQUIRED", result: { trustGate: "repository" } });
      },
      {},
      false,
    );
    expect(bytesBelow(w.root)).toEqual(before);
  }, TIMEOUT_MS);
});
