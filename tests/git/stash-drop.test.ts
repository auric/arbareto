// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T042: `reviewWorkbench` and `runWorkbench` with action `stash-drop` (SC-003, spec US4, FR-020 to FR-022, plan.md D8, data-model §6 to §9).
// The oracle is Git's own `git stash drop refs/stash@{n}` on a copy. Fresh Git reads decide every expectation, never message text.

import { describe, expect } from "bun:test";
import { rmSync } from "node:fs";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { git, gitPathOf, gitText, withService } from "./hunk-harness";
import { caseTest, type Capability } from "./service-harness";
import { approved, copyOf, dropArgs, NON_ZERO, outcome, refusal, removedItem, review, reviewed, run, stashed, stashOids, stateOf, steps, SUCCEEDED, unavailable } from "./stash-harness";

for (const module of ["stash", "workbench-review", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T042";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 300_000;
const DROP = (stash: string) => ({ action: "stash-drop", stash });

describe("stash drop (T042)", () => {
  caseTest(TASK, "SC-003 and US4: a drop of stash@{1} equals Git's own stash drop on a copy; the plan names the entry; the result names the removed entry with its remedy", SHELL, () =>
    withService({ name: "t042-plain" }, async (service) => {
      const repo = stashed("t042-plain", ["first", "second", "third"]);
      const second = stashOids(repo)[1]!;
      const c = copyOf(repo);
      git(c, ["stash", "drop", "--quiet", "refs/stash@{1}"]);
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, DROP(second));
      expect(rv.plan).toEqual({ selector: "stash@{1}", message: "On main: second" });
      const from = service.runner.calls.length;
      const response = await run(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({ ...SUCCEEDED, result: { action: "stash-drop", removed: [removedItem(r, second)], reviewedRemoved: true } });
      expect(steps(service, from)).toEqual([dropArgs(1)]);
      expect(stateOf(repo)).toEqual(stateOf(c));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "SC-003: a drop of the last entry removes refs/stash, as Git's own stash drop on a copy", SHELL, () =>
    withService({ name: "t042-last" }, async (service) => {
      const repo = stashed("t042-last", ["only"]);
      const [only] = stashOids(repo) as [string];
      const c = copyOf(repo);
      git(c, ["stash", "drop", "--quiet", "refs/stash@{0}"]);
      git(c, ["show-ref", "--exists", "refs/stash"], { allowExit: [2] });
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, DROP(only));
      expect(rv.plan).toEqual({ selector: "stash@{0}", message: "On main: only" });
      const from = service.runner.calls.length;
      const response = await run(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({ ...SUCCEEDED, result: { action: "stash-drop", removed: [removedItem(r, only)], reviewedRemoved: true } });
      expect(steps(service, from)).toEqual([dropArgs(0)]);
      // git-show-ref(1) `--exists`: exit 2 for an absent ref.
      git(repo, ["show-ref", "--exists", "refs/stash"], { allowExit: [2] });
      expect(stateOf(repo)).toEqual(stateOf(c));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "U-7 (a) and research.md R7: an entry with one parent refuses with not-stash-like; Git's own stash drop refuses it on a copy; no step starts and the list stays", SHELL, () =>
    withService({ name: "t042-one-parent" }, async (service) => {
      const repo = stashed("t042-one-parent", ["first"]);
      const single = gitText(repo, ["commit-tree", "-p", "HEAD", "-m", "single", "HEAD^{tree}"]).trim();
      git(repo, ["update-ref", "--create-reflog", "-m", "single", "refs/stash", single]);
      expect(stashOids(repo)[0]).toBe(single);
      const before = stateOf(repo);
      const c = copyOf(repo);
      git(c, ["stash", "drop", "--quiet", "refs/stash@{0}"], { allowExit: NON_ZERO });
      expect(stateOf(c)).toEqual(before);
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      expect(refusal(await review(service, r, DROP(single)))).toEqual(unavailable("not-stash-like"));
      expect(steps(service, from)).toEqual([]);
      expect(stateOf(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  // Plan.md D15 control mutation 2 (remove the exactly-once check) turns this case red.
  caseTest(TASK, "plan.md D6 step 1: an entry that the list holds twice refuses with stash-duplicate; no step starts and the list stays", SHELL, () =>
    withService({ name: "t042-duplicate" }, async (service) => {
      const repo = stashed("t042-duplicate", ["first", "second"]);
      const [second, first] = stashOids(repo) as [string, string];
      // Data-model §2: `stash store` of an older entry writes a second record of it.
      git(repo, ["stash", "store", "-m", "again", first]);
      expect(stashOids(repo)).toEqual([first, second, first]);
      const before = stateOf(repo);
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      expect(refusal(await review(service, r, DROP(first)))).toEqual(unavailable("stash-duplicate"));
      expect(steps(service, from)).toEqual([]);
      expect(stateOf(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  caseTest("T104", "plan.md D2: no for-each-ref process runs between the run observation and the drop step; the run observation and the step 1 read each read the list; the outcome equals Git's own stash drop on a copy", SHELL, () =>
    withService({ name: "t104-drop" }, async (service) => {
      const repo = stashed("t104-drop", ["first", "second"]);
      const first = stashOids(repo)[1]!;
      const c = copyOf(repo);
      git(c, ["stash", "drop", "--quiet", "refs/stash@{1}"]);
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, DROP(first));
      const from = service.runner.calls.length;
      const response = await run(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({ ...SUCCEEDED, result: { action: "stash-drop", removed: [removedItem(r, first)], reviewedRemoved: true } });
      const calls = service.runner.calls.slice(from);
      const at = calls.findIndex((c) => c.environmentPolicy === "integrate");
      const before = calls.slice(0, at).filter((c) => c.operationId === calls[at]!.operationId);
      expect({ at: at > -1, lists: before.filter((c) => c.arguments.join("\0").includes("log\0-g")).length, refs: before.filter((c) => c.arguments.includes("for-each-ref")).length }).toEqual({ at: true, lists: 2, refs: 0 });
      expect(stateOf(repo)).toEqual(stateOf(c));
    }),
    TIMEOUT_MS,
  );

  // Plan.md D15 control mutation 10 (the record ordinal as the position) turns this case red.
  caseTest(TASK, "research.md R2: with the W object of the middle entry missing, the drop takes the position from %gD and removes exactly the reviewed entry, as Git's own stash drop on a copy", SHELL, () =>
    withService({ name: "t042-skipped-record" }, async (service) => {
      const repo = stashed("t042-skipped-record", ["first", "second", "third"]);
      const [third, second, first] = stashOids(repo) as [string, string, string];
      // Research.md R2 case 1: without its W object, `log -g` skips the record of `second`.
      rmSync(gitPathOf(repo, `objects/${second.slice(0, 2)}/${second.slice(2)}`));
      expect(gitText(repo, ["log", "-g", "-z", "--format=%H%x00%gD", "refs/stash", "--"])).toBe(`${third}\0refs/stash@{0}\0${first}\0refs/stash@{2}\0`);
      const c = copyOf(repo);
      git(c, ["stash", "drop", "--quiet", "refs/stash@{2}"]);
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, DROP(first));
      expect(rv.plan).toEqual({ selector: "stash@{2}", message: "On main: first" });
      const from = service.runner.calls.length;
      const response = await run(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({ ...SUCCEEDED, result: { action: "stash-drop", removed: [removedItem(r, first)], reviewedRemoved: true } });
      expect(steps(service, from)).toEqual([dropArgs(2)]);
      expect(stateOf(repo)).toEqual(stateOf(c));
      expect(stashOids(repo)).toEqual([third]);
    }),
    TIMEOUT_MS,
  );
});
