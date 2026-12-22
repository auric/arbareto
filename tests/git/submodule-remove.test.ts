// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T023: the `submodule-remove` action (spec FR-020 to FR-031, plan.md D4, research.md R3 and R4).
// Each refusal keeps every byte of the fixture. The success case compares the parent with Git's own records.

import { describe, expect } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STATUS_LISTING_RECORDS } from "../../src/contracts/limits";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { until } from "./hunk-harness";
import { caseTest, type Capability } from "./service-harness";
import {
  bytesBelow,
  CORE,
  expectSafeSteps,
  g,
  localConfig,
  refusalOf,
  refused,
  review,
  reviewed,
  run,
  statusOf,
  stepsOf,
  subDir,
  SUCCEEDED,
  outcome,
  withWorld,
  world,
} from "./submodule-manage-harness";

printOrigin("../../src/git-service/submodule-manage.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T023";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 180_000;
const REMOVE = { action: "submodule-remove", path: CORE };
const stored = (w: ReturnType<typeof world>) => join(w.sup.dir, ".git", "modules", ...CORE.split("/"));
const records = (w: ReturnType<typeof world>) => statusOf(w).map((r) => r.slice(0, 5) + r.slice(r.lastIndexOf(" ") + 1)).sort();

// A refused review starts no step and changes no byte below the fixture root.
async function expectRefused(w: ReturnType<typeof world>, name: string, expected: object): Promise<void> {
  const before = bytesBelow(w.root);
  await withWorld(w, name, async (service, r) => {
    const from = service.runner.calls.length;
    expect<unknown>(refusalOf(await review(service, r, REMOVE))).toEqual(expected);
    expect(stepsOf(service, from)).toEqual([]);
  });
  expect(bytesBelow(w.root)).toEqual(before);
}

describe("T023 Remove success", () => {
  caseTest(TASK, "a checked-out row: three steps; the gitlink and the sections go; the stored repository keeps its files", SHELL, async () => {
    const w = world("f025-remove-ok");
    const storedBefore = bytesBelow(stored(w));
    await withWorld(w, "f025-remove-ok", async (service, r) => {
      const plan = (await reviewed(service, r, REMOVE)).plan as { row: Record<string, unknown>; steps: number[]; section: boolean; ignored: unknown; programs: unknown[] };
      expect({ steps: plan.steps, section: plan.section, ignored: plan.ignored, programs: plan.programs, checkedOut: plan.row.checkedOut, stored: plan.row.storedRepository }).toEqual({
        steps: [1, 2, 3],
        section: true,
        ignored: { count: 0, paths: [] },
        programs: [],
        checkedOut: true,
        stored: g(w, w.sup.dir, ["rev-parse", "--path-format=absolute", "--git-path", `modules/${CORE}`]).trim(),
      });
      const from = service.runner.calls.length;
      const token = (await reviewed(service, r, REMOVE)).workbenchToken;
      const response = await run<{ steps: { step: number; state: string }[] }>(service, r, token);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(response.result!.steps.map((s) => [s.step, s.state])).toEqual([[1, "done"], [2, "done"], [3, "done"]]);
      const steps = stepsOf(service, from);
      expect(steps.map((a) => a.slice(1, 3))).toEqual([["submodule", "deinit"], ["rm", "-q"]]);
      expectSafeSteps(steps);
    });
    expect(records(w)).toEqual(["1 D. libs/core", "1 M. .gitmodules"]);
    expect(readFileSync(join(w.sup.dir, ".gitmodules"), "utf8")).not.toContain(CORE);
    expect(Object.keys(localConfig(w, w.sup.dir)).filter((k) => k.startsWith("submodule."))).toEqual([]);
    expect(existsSync(subDir(w))).toBe(false);
    // Research.md R4: deinit edits only `config` of the stored repository (it drops `core.worktree`).
    const storedAfter = bytesBelow(stored(w));
    expect(Object.keys(storedAfter).sort()).toEqual(Object.keys(storedBefore).sort());
    expect(Object.keys(storedBefore).filter((k) => storedAfter[k] !== storedBefore[k])).toEqual(["config"]);
  }, TIMEOUT_MS);

  caseTest(TASK, "a row that is not checked out skips step 1", SHELL, async () => {
    const w = world("f025-remove-unpopulated", { checkout: false });
    await withWorld(w, "f025-remove-unpopulated", async (service, r) => {
      const review1 = await reviewed(service, r, REMOVE);
      expect((review1.plan as { steps: number[] }).steps).toEqual([2, 3]);
      const from = service.runner.calls.length;
      const response = await run<{ steps: { step: number; state: string }[] }>(service, r, review1.workbenchToken);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(stepsOf(service, from).map((a) => a.slice(1, 3))).toEqual([["rm", "-q"]]);
    });
    expect(records(w)).toEqual(["1 D. libs/core", "1 M. .gitmodules"]);
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-003: a second mutation during the run refuses BUSY, and the run succeeds", SHELL, async () => {
    const w = world("f025-remove-busy");
    await withWorld(w, "f025-remove-busy", async (service, r) => {
      const [first, second] = [await reviewed(service, r, REMOVE), await reviewed(service, r, { action: "submodule-sync", path: null })];
      const isDeinit = (call: { arguments: readonly string[] }) => call.arguments[2] === "deinit";
      const from = service.runner.calls.length;
      const release = service.runner.holdExit(isDeinit);
      const requestId = service.send("runWorkbench", { workbenchToken: first.workbenchToken, start: true }, { repositoryId: r.repositoryId });
      try {
        await until(() => service.runner.calls.slice(from).some((call) => isDeinit(call) && call.exit !== undefined), "the held deinit exit", 60_000);
        expect(outcome(await service.request("runWorkbench", { workbenchToken: second.workbenchToken, start: true }, { repositoryId: r.repositoryId }))).toEqual({ state: "rejected", code: "BUSY" });
      } finally {
        release();
      }
      expect(outcome(await service.response(requestId))).toEqual(SUCCEEDED);
      expect(stepsOf(service, from).map((a) => a.slice(1, 3))).toEqual([["submodule", "deinit"], ["rm", "-q"]]);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "the ignored list holds the count and the first 20 paths in tree order", SHELL, async () => {
    const w = world("f025-remove-ignored");
    writeFileSync(join(stored(w), "info", "exclude"), "*.log\n");
    for (let i = 24; i >= 0; i--) writeFileSync(join(subDir(w), `a${String(i).padStart(2, "0")}.log`), "x\n");
    await withWorld(w, "f025-remove-ignored", async (service, r) => {
      const plan = (await reviewed(service, r, REMOVE)).plan as { ignored: { count: number; paths: string[] } };
      expect(plan.ignored).toEqual({ count: 25, paths: Array.from({ length: 20 }, (_, i) => `a${String(i).padStart(2, "0")}.log`) });
    });
  }, TIMEOUT_MS);
});

describe("T023 Remove refusals keep every byte", () => {
  caseTest(TASK, "a modified tracked file refuses local-changes", SHELL, async () => {
    const w = world("f025-remove-modified");
    writeFileSync(join(subDir(w), "solo.txt"), "user work\n");
    await expectRefused(w, "f025-remove-modified", refused("local-changes"));
  }, TIMEOUT_MS);

  caseTest(TASK, "an untracked file refuses local-changes", SHELL, async () => {
    const w = world("f025-remove-untracked");
    writeFileSync(join(subDir(w), "new.txt"), "user work\n");
    await expectRefused(w, "f025-remove-untracked", refused("local-changes"));
  }, TIMEOUT_MS);

  caseTest(TASK, "a file in the folder of a row that is not checked out refuses folder-not-empty (FR-025)", SHELL, async () => {
    const w = world("f025-remove-not-empty", { checkout: false });
    mkdirSync(subDir(w), { recursive: true });
    writeFileSync(join(subDir(w), "user.txt"), "user work\n");
    await expectRefused(w, "f025-remove-not-empty", refused("folder-not-empty"));
  }, TIMEOUT_MS);

  // 001 contract §5 "Status or index listing". Each record is one path, so the record bound comes first.
  for (const [label, isRead, record] of [
    ["a status read", (args: readonly string[]) => args.includes("status") && args.includes("--ignore-submodules=none"), "? a\0"],
    ["an ignored-file read", (args: readonly string[]) => args.includes("ls-files") && args.includes("--ignored"), "a\0"],
  ] as const) {
    caseTest(TASK, `${label} above the output bound refuses limit`, SHELL, async () => {
      const w = world(`f025-remove-limit-${label.split(" ")[1]}`);
      const before = bytesBelow(w.root);
      await withWorld(w, `f025-remove-limit-${label.split(" ")[1]}`, async (service, r) => {
        const listing = Buffer.from(record.repeat(STATUS_LISTING_RECORDS + 1));
        let reads = 0;
        service.runner.inject.stdout = (call) => (isRead(call.arguments) ? (reads++, listing) : undefined);
        const from = service.runner.calls.length;
        expect<unknown>(refusalOf(await review(service, r, REMOVE))).toEqual(refused("limit"));
        expect({ reads, steps: stepsOf(service, from) }).toEqual({ reads: 1, steps: [] });
      });
      expect(bytesBelow(w.root)).toEqual(before);
    }, TIMEOUT_MS);
  }

  // git-update-index(1): the status does not check a file with either bit, so it shows no edit.
  caseTest(TASK, "an edited file with the assume-unchanged bit refuses local-changes", SHELL, async () => {
    const w = world("f025-remove-assume");
    g(w, subDir(w), ["update-index", "--assume-unchanged", "--", "solo.txt"]);
    writeFileSync(join(subDir(w), "solo.txt"), "user work\n");
    expect(g(w, subDir(w), ["status", "--porcelain"])).toBe("");
    await expectRefused(w, "f025-remove-assume", refused("local-changes"));
  }, TIMEOUT_MS);

  caseTest(TASK, "an edited file with the skip-worktree bit refuses local-changes", SHELL, async () => {
    const w = world("f025-remove-skip");
    g(w, subDir(w), ["update-index", "--skip-worktree", "--", "solo.txt"]);
    writeFileSync(join(subDir(w), "solo.txt"), "user work\n");
    expect(g(w, subDir(w), ["status", "--porcelain"])).toBe("");
    await expectRefused(w, "f025-remove-skip", refused("local-changes"));
  }, TIMEOUT_MS);

  caseTest(TASK, "a commit that no remote-tracking ref holds refuses unpushed with its count", SHELL, async () => {
    const w = world("f025-remove-unpushed");
    g(w, subDir(w), ["commit", "-q", "--allow-empty", "-m", "local"]);
    g(w, w.sup.dir, ["add", "--", CORE]);
    g(w, w.sup.dir, ["commit", "-q", "-m", "record"]);
    await expectRefused(w, "f025-remove-unpushed", refused("unpushed", { count: 1 }));
  }, TIMEOUT_MS);

  caseTest(TASK, "a submodule HEAD that differs from the gitlink refuses moved", SHELL, async () => {
    const w = world("f025-remove-moved");
    g(w, subDir(w), ["checkout", "-q", "--detach", w.solo.first]);
    await expectRefused(w, "f025-remove-moved", refused("moved"));
  }, TIMEOUT_MS);

  caseTest(TASK, "a staged gitlink change refuses staged", SHELL, async () => {
    const w = world("f025-remove-staged");
    g(w, subDir(w), ["checkout", "-q", "--detach", w.solo.first]);
    g(w, w.sup.dir, ["add", "--", CORE]);
    await expectRefused(w, "f025-remove-staged", refused("staged"));
  }, TIMEOUT_MS);

  caseTest(TASK, "an added gitlink that is not committed refuses staged", SHELL, async () => {
    const w = world("f025-remove-added", { checkout: false });
    g(w, w.sup.dir, ["submodule", "add", "-q", "--", w.solo.url, "libs/new"]);
    const before = bytesBelow(w.root);
    await withWorld(w, "f025-remove-added", async (service, r) => {
      expect(refusalOf(await review(service, r, { action: "submodule-remove", path: "libs/new" }))).toEqual(refused("staged"));
    });
    expect(bytesBelow(w.root)).toEqual(before);
  }, TIMEOUT_MS);

  caseTest(TASK, "an unstaged .gitmodules change refuses gitmodules-changed", SHELL, async () => {
    const w = world("f025-remove-gitmodules");
    writeFileSync(join(w.sup.dir, ".gitmodules"), "# edit\n", { flag: "a" });
    await expectRefused(w, "f025-remove-gitmodules", refused("gitmodules-changed"));
  }, TIMEOUT_MS);

  caseTest(TASK, "a gitlink without a .gitmodules entry refuses no-entry", SHELL, async () => {
    const w = world("f025-remove-no-entry", { checkout: false });
    g(w, w.sup.dir, ["config", "--file", ".gitmodules", "--remove-section", `submodule.${CORE}`]);
    g(w, w.sup.dir, ["commit", "-q", "-a", "-m", "no entry"]);
    await expectRefused(w, "f025-remove-no-entry", refused("no-entry"));
  }, TIMEOUT_MS);

  caseTest(TASK, "a submodule with a gitlink of its own refuses nested before the status read", SHELL, async () => {
    const w = world("f025-remove-nested");
    g(w, subDir(w), ["update-index", "--add", "--cacheinfo", `160000,${w.solo.first},inner`]);
    g(w, subDir(w), ["commit", "-q", "-m", "inner"]);
    g(w, subDir(w), ["push", "-q", "origin", "HEAD:refs/heads/nested"]);
    g(w, w.sup.dir, ["add", "--", CORE]);
    g(w, w.sup.dir, ["commit", "-q", "-m", "record"]);
    writeFileSync(join(subDir(w), "new.txt"), "user work\n");
    await expectRefused(w, "f025-remove-nested", refused("nested"));
  }, TIMEOUT_MS);

  caseTest(TASK, "a .git directory in the submodule folder refuses git-directory", SHELL, async () => {
    const w = world("f025-remove-gitdir", { checkout: false });
    mkdirSync(join(w.sup.dir, "libs"), { recursive: true });
    g(w, w.sup.dir, ["clone", "-q", w.solo.url, CORE]);
    await expectRefused(w, "f025-remove-gitdir", refused("git-directory"));
  }, TIMEOUT_MS);

  caseTest(TASK, "a submodule.<name>.gitdir setting refuses gitdir-config", SHELL, async () => {
    const w = world("f025-remove-gitdir-config");
    g(w, w.sup.dir, ["config", "--local", `submodule.${CORE}.gitdir`, "elsewhere"]);
    await expectRefused(w, "f025-remove-gitdir-config", refused("gitdir-config"));
  }, TIMEOUT_MS);
});
