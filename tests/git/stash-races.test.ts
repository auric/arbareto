// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T042: `stash-drop` with another writer after the review and at the `before-drop` seam (SC-003, spec US4.4, US4.5, FR-020 to FR-022, plan.md D2, D8).
// Seam: `stashCheckpoint` (`workbench-review.ts` `WorkbenchContext`). The oracle is the same Git steps on a copy.

import { describe, expect } from "bun:test";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { git, withService } from "./hunk-harness";
import { caseTest, type Capability } from "./service-harness";
import { approved, copyOf, dropArgs, outcome, refusal, removedItem, review, reviewed, run, push, stashed, stashOids, stateOf, steps, SUCCEEDED, WITH_EFFECTS } from "./stash-harness";

for (const module of ["stash", "workbench-review", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T042";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 300_000;
const DROP = (stash: string) => ({ action: "stash-drop", stash });

describe("stash drop races (T042)", () => {
  // Plan.md D15 control mutation 1 (drop at the reviewed position) turns this case red.
  caseTest(TASK, "US4.4 and plan.md D2: another entry pushed after the review moves the reviewed entry to stash@{1}; the drop takes the fresh %gD position and removes only the reviewed entry, as Git's own steps on a copy", SHELL, () =>
    withService({ name: "t042-pushed" }, async (service) => {
      const repo = stashed("t042-pushed", ["reviewed"]);
      const [target] = stashOids(repo) as [string];
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, DROP(target));
      expect(rv.plan).toEqual({ selector: "stash@{0}", message: "On main: reviewed" });
      const c = copyOf(repo);
      const newer = push(c, "newer");
      git(c, ["stash", "drop", "--quiet", "refs/stash@{1}"]);
      expect(stashOids(c)).toEqual([newer]);
      expect(push(repo, "newer")).toBe(newer);
      const from = service.runner.calls.length;
      const response = await run(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({ ...SUCCEEDED, result: { action: "stash-drop", removed: [removedItem(r, target)], reviewedRemoved: true } });
      expect(steps(service, from)).toEqual([dropArgs(1)]);
      expect(stateOf(repo)).toEqual(stateOf(c));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "US4.5: the reviewed entry dropped after the review refuses the run with STALE_REVIEW stash-changed; no step starts and the list stays; a new review gives UNKNOWN_TARGET absent", SHELL, () =>
    withService({ name: "t042-dropped" }, async (service) => {
      const repo = stashed("t042-dropped", ["older", "reviewed"]);
      const [target, older] = stashOids(repo) as [string, string];
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, DROP(target));
      git(repo, ["stash", "drop", "--quiet", "refs/stash@{0}"]);
      const before = stateOf(repo);
      const from = service.runner.calls.length;
      expect(refusal(await run(service, r, rv.workbenchToken))).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "stash-drop", reason: "stash-changed" } });
      expect(steps(service, from)).toEqual([]);
      expect(stateOf(repo)).toEqual(before);
      expect(stashOids(repo)).toEqual([older]);
      expect(refusal(await review(service, r, DROP(target)))).toEqual({ state: "failed", code: "UNKNOWN_TARGET", result: { reason: "absent" } });
    }),
    TIMEOUT_MS,
  );

  // Plan.md D8 known limit: only a reviewed entry at position 1 or later gives the exact report, so the fixture puts it there.
  caseTest(TASK, "plan.md D8 and FR-022: another entry pushed at the before-drop seam makes the drop remove the entry above the reviewed one; the run gives failed-with-effects with that exact OID and its git stash store remedy, as Git's own steps on a copy", SHELL, async () => {
    const seen: string[] = [];
    let writer: (() => void) | null = null;
    await withService(
      {
        name: "t042-seam",
        stashCheckpoint: (step) => {
          seen.push(step);
          writer?.();
          writer = null;
        },
      },
      async (service) => {
        const repo = stashed("t042-seam", ["reviewed", "above"]);
        const [above, target] = stashOids(repo) as [string, string];
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, DROP(target));
        expect(rv.plan).toEqual({ selector: "stash@{1}", message: "On main: reviewed" });
        const c = copyOf(repo);
        const newer = push(c, "newer");
        git(c, ["stash", "drop", "--quiet", "refs/stash@{1}"]);
        expect(stashOids(c)).toEqual([newer, target]);
        let pushed = "";
        writer = () => void (pushed = push(repo, "newer"));
        const from = service.runner.calls.length;
        const response = await run(service, r, rv.workbenchToken);
        expect({ seen, pushed }).toEqual({ seen: ["before-drop"], pushed: newer });
        expect({ ...outcome(response), result: response.result }).toEqual({ ...WITH_EFFECTS, result: { action: "stash-drop", removed: [removedItem(r, above)], reviewedRemoved: false } });
        expect(steps(service, from)).toEqual([dropArgs(1)]);
        expect(stateOf(repo)).toEqual(stateOf(c));
      },
    );
  }, TIMEOUT_MS);
});
