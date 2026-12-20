// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T026: the submodule programs of Remove (spec FR-007, FR-026; 001 FR-050; research.md R3 "Programs").
// A status program refuses Remove: the inside checks would start it before the confirmation.

import { describe, expect } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { RunnerRefusal } from "../../src/git-service/git-runner";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { caseTest, type Capability } from "./service-harness";
import { bytesBelow, CORE, g, outcome, refusalOf, refused, review, reviewed, run, stepsOf, subDir, SUCCEEDED, withWorld, world } from "./submodule-manage-harness";

printOrigin("../../src/git-service/submodule-manage.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T026";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 180_000;
const REMOVE = { action: "submodule-remove", path: CORE };
const smudged = (name: string) => {
  const w = world(name);
  g(w, subDir(w), ["config", "--local", "filter.x.smudge", "cat"]);
  return w;
};

describe("T026 the FR-050 run confirmation", () => {
  caseTest(TASK, "a submodule program appears in the plan; a declined confirmation starts no step and changes no byte", SHELL, async () => {
    const w = smudged("f025-programs-declined");
    const before = bytesBelow(w.root);
    await withWorld(w, "f025-programs-declined", async (service, r) => {
      const rv = await reviewed(service, r, REMOVE);
      expect((rv.plan as { programs: { key: string }[] }).programs.map((p) => p.key)).toContain("filter.x.smudge");
      service.runner.inject.confirmRun = "declined";
      const from = service.runner.calls.length;
      const frames = service.runner.frames.length;
      const response = await run(service, r, rv.workbenchToken);
      expect(outcome(response).state).toBe("canceled");
      expect(stepsOf(service, from)).toEqual([]);
      // Feature 025 contract Δ4: the confirmation names Remove submodule (tasks.md T047).
      expect(service.runner.frames.slice(frames).filter((f) => (f as { type?: string }).type === "confirmRun").map((f) => (f as { action?: string }).action)).toEqual(["submodule-remove"]);
    });
    expect(bytesBelow(w.root)).toEqual(before);
  }, TIMEOUT_MS);

  caseTest(TASK, "an approved confirmation runs the steps", SHELL, async () => {
    const w = smudged("f025-programs-approved");
    await withWorld(w, "f025-programs-approved", async (service, r) => {
      const rv = await reviewed(service, r, REMOVE);
      service.runner.inject.confirmRun = "approved";
      expect(outcome(await run(service, r, rv.workbenchToken))).toEqual(SUCCEEDED);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a program that changes during the confirmation stops the run before step 1", SHELL, async () => {
    const w = smudged("f025-programs-changed");
    await withWorld(w, "f025-programs-changed", async (service, r) => {
      const rv = await reviewed(service, r, REMOVE);
      service.runner.inject.confirmRun = async () => {
        g(w, subDir(w), ["config", "--local", "filter.x.smudge", "cat -"]);
        return "approved";
      };
      const from = service.runner.calls.length;
      const response = await run(service, r, rv.workbenchToken);
      expect(outcome(response)).toEqual({ state: "failed", code: "STALE_SELECTION" });
      expect(stepsOf(service, from)).toEqual([]);
    });
  }, TIMEOUT_MS);

  // Spec FR-004: only a fact change gives STALE_SELECTION. A refused confirmation keeps its own code.
  caseTest(TASK, "a refused confirmation request ends with its own code and starts no step", SHELL, async () => {
    const w = smudged("f025-programs-refusal");
    const before = bytesBelow(w.root);
    await withWorld(w, "f025-programs-refusal", async (service, r) => {
      const rv = await reviewed(service, r, REMOVE);
      service.runner.inject.confirmRun = () => Promise.reject(new RunnerRefusal("INVALID_REQUEST", "confirmRun"));
      const from = service.runner.calls.length;
      const response = await run(service, r, rv.workbenchToken);
      expect(outcome(response)).toEqual({ state: "failed", code: "INVALID_REQUEST" });
      expect(stepsOf(service, from)).toEqual([]);
    });
    expect(bytesBelow(w.root)).toEqual(before);
  }, TIMEOUT_MS);
});

describe("T026 refusals", () => {
  caseTest(TASK, "a submodule core.fsmonitor refuses programs before any read inside the submodule", SHELL, async () => {
    const w = world("f025-programs-fsmonitor");
    const marker = join(w.root, "fsmonitor.marker");
    g(w, subDir(w), ["config", "--local", "core.fsmonitor", `printf x >> '${marker.replaceAll("\\", "/")}'`]);
    const before = bytesBelow(w.root);
    await withWorld(w, "f025-programs-fsmonitor", async (service, r) => {
      expect(refusalOf(await review(service, r, REMOVE))).toEqual(refused("programs"));
    });
    expect(bytesBelow(w.root)).toEqual(before);
  }, TIMEOUT_MS);

  caseTest(TASK, "a parent clean filter of .gitmodules without trust refuses TRUST_REQUIRED and starts no step", SHELL, async () => {
    const w = world("f025-programs-trust");
    const marker = join(w.root, "clean.marker");
    g(w, w.sup.dir, ["config", "--local", "filter.m.clean", `printf x >> '${marker.replaceAll("\\", "/")}'; cat`]);
    writeFileSync(join(w.sup.dir, ".git", "info", "attributes"), ".gitmodules filter=m\n");
    const before = bytesBelow(w.root);
    await withWorld(
      w,
      "f025-programs-trust",
      async (service, r) => {
        const from = service.runner.calls.length;
        const response = await review(service, r, REMOVE);
        expect<unknown>({ ...outcome(response), result: response.result }).toEqual({ state: "failed", code: "TRUST_REQUIRED", result: { trustGate: "repository" } });
        expect(stepsOf(service, from)).toEqual([]);
      },
      {},
      false,
    );
    expect(bytesBelow(w.root)).toEqual(before);
  }, TIMEOUT_MS);
});
