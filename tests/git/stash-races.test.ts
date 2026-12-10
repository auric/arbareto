// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T042: `stash-drop` with another writer after the review and at the `before-drop` seam (SC-003, spec US4.4, US4.5, FR-020 to FR-022, plan.md D2, D8).
// Seam: `stashCheckpoint` (`workbench-review.ts` `WorkbenchContext`). The oracle is the same Git steps on a copy.

import { describe, expect } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { REFLOG_SCAN_ENTRIES } from "../../src/contracts/limits";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { git, gitPathOf, gitText, readOk, withService } from "./hunk-harness";
import { caseTest, type Capability, type RegistrationResult, type ServiceResponse } from "./service-harness";
import { approved, copyOf, dropArgs, outcome, refusal, removedItem, review, reviewed, run, push, stashed, stashOids, stateOf, steps, SUCCEEDED, WITH_EFFECTS } from "./stash-harness";

for (const module of ["stash", "workbench-review", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T042";
const T095 = "T095";
const T098 = "T098";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 300_000;
const DROP = (stash: string) => ({ action: "stash-drop", stash });
const ZERO = "0".repeat(40);

// `count` new entries with the parents of `like`, from one fast-import run, oldest first. 10,000 `stash store` runs take too long (pattern `stash-list.test.ts`).
function fillers(repo: string, like: string, count: number): string[] {
  const [, ...parents] = gitText(repo, ["--no-replace-objects", "rev-list", "--parents", "-n", "1", like]).trim().split(" ");
  let stream = "";
  for (let k = 1; k <= count; k++) {
    const message = `filler ${k}`;
    stream += `commit refs/fixture/w\nmark :${k}\ncommitter A U Thor <a@example.com> ${1_700_000_000 + k} +0000\ndata ${message.length}\n${message}\nfrom ${parents[0]}\n${parents
      .slice(1)
      .map((p) => `merge ${p}\n`)
      .join("")}\n`;
  }
  const marks = `${dirname(repo)}/marks.txt`;
  git(repo, ["fast-import", "--quiet", `--export-marks=${marks}`], { input: Buffer.from(stream) });
  git(repo, ["update-ref", "-d", "refs/fixture/w"]);
  const oids = new Map(readFileSync(marks, "latin1").trim().split("\n").map((l) => l.split(" ") as [string, string]));
  return Array.from({ length: count }, (_, k) => oids.get(`:${k + 1}`)!);
}

// Writes the `refs/stash` reflog with `oids`, oldest first, and points `refs/stash` at the last one.
function writeStash(repo: string, oids: readonly string[]): void {
  let old = ZERO;
  let text = "";
  for (const [k, oid] of oids.entries()) {
    text += `${old} ${oid} A U Thor <a@example.com> ${1_700_000_000 + k} +0000\tOn main: entry ${k}\n`;
    old = oid;
  }
  const log = gitPathOf(repo, "logs/refs/stash");
  mkdirSync(dirname(log), { recursive: true });
  writeFileSync(log, text);
  writeFileSync(gitPathOf(repo, "refs/stash"), `${old}\n`);
}

// Runs the Drop of `target` with Git's own `push` of each of `writes`, or the given Git steps, at the before-drop seam. The oracle runs the same Git steps on a copy.
async function seamDrop(name: string, repo: string, target: string, position: number, writes: readonly string[] | ((into: string) => void)) {
  const write = (into: string) => (typeof writes === "function" ? writes(into) : writes.forEach((w) => push(into, w)));
  let writer: (() => void) | null = null;
  let seen = null as { r: RegistrationResult; response: ServiceResponse<unknown>; cause: string | undefined } | null;
  await withService(
    {
      name,
      stashCheckpoint: () => {
        writer?.();
        writer = null;
      },
    },
    async (service) => {
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, DROP(target));
      const c = copyOf(repo);
      write(c);
      git(c, ["--no-replace-objects", "stash", "drop", "--quiet", `refs/stash@{${position}}`]);
      writer = () => write(repo);
      const from = service.runner.calls.length;
      const response = await run(service, r, rv.workbenchToken);
      const entry = service.log().find((e) => (e as { operationId?: string }).operationId === response.operationId) as { cause?: string } | undefined;
      expect(steps(service, from)).toEqual([dropArgs(position)]);
      expect(stateOf(repo)).toEqual(stateOf(c));
      seen = { r, response, cause: entry?.cause };
    },
  );
  return seen!;
}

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

  // T095 (packaged K5): the outside push rewrites `.git/index`, so a `readWorkspace` raises the generation. The run then compares only the stash bound (plan.md D2).
  caseTest(T095, "US4.4 with a readWorkspace after the push: the generation rises, and the drop still takes the fresh %gD position and removes only the reviewed entry, as Git's own steps on a copy", SHELL, () =>
    withService({ name: "t095-pushed" }, async (service) => {
      const repo = stashed("t095-pushed", ["reviewed"]);
      const [target] = stashOids(repo) as [string];
      const r = await approved(service, repo);
      const g = (await readOk(service, r.repositoryId)).generation;
      const rv = await reviewed(service, { ...r, generation: g }, DROP(target));
      const c = copyOf(repo);
      const newer = push(c, "newer");
      git(c, ["stash", "drop", "--quiet", "refs/stash@{1}"]);
      expect(push(repo, "newer")).toBe(newer);
      expect((await readOk(service, r.repositoryId)).generation).toBeGreaterThan(g);
      const from = service.runner.calls.length;
      const response = await run(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({ ...SUCCEEDED, result: { action: "stash-drop", removed: [removedItem(r, target)], reviewedRemoved: true } });
      expect(steps(service, from)).toEqual([dropArgs(1)]);
      expect(stateOf(repo)).toEqual(stateOf(c));
    }),
    TIMEOUT_MS,
  );

  caseTest(T095, "control: an outside push, then an outside drop of the reviewed entry, then a readWorkspace give STALE_REVIEW stash-changed; no step starts and the list stays", SHELL, () =>
    withService({ name: "t095-dropped" }, async (service) => {
      const repo = stashed("t095-dropped", ["reviewed"]);
      const [target] = stashOids(repo) as [string];
      const r = await approved(service, repo);
      const g = (await readOk(service, r.repositoryId)).generation;
      const rv = await reviewed(service, { ...r, generation: g }, DROP(target));
      const newer = push(repo, "newer");
      git(repo, ["stash", "drop", "--quiet", "refs/stash@{1}"]);
      expect((await readOk(service, r.repositoryId)).generation).toBeGreaterThan(g);
      const before = stateOf(repo);
      const from = service.runner.calls.length;
      expect(refusal(await run(service, r, rv.workbenchToken))).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "stash-drop", reason: "stash-changed" } });
      expect(steps(service, from)).toEqual([]);
      expect(stateOf(repo)).toEqual(before);
      expect(stashOids(repo)).toEqual([newer]);
    }),
    TIMEOUT_MS,
  );

  // Plan.md D15 control mutation 51 turns this case red.
  caseTest(T098, "contract Δ8: an outside commit after the review changes HEAD, so the run gives STALE_REVIEW stash-changed; no step starts and only the outside commit changed the repository", SHELL, () =>
    withService({ name: "t098-drop" }, async (service) => {
      const repo = stashed("t098-drop", ["reviewed"]);
      const [target] = stashOids(repo) as [string];
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, DROP(target));
      const head = gitText(repo, ["rev-parse", "HEAD"]);
      git(repo, ["commit", "-q", "--no-verify", "--allow-empty", "-m", "outside"]);
      const before = stateOf(repo);
      expect(before.head).not.toBe(head);
      const from = service.runner.calls.length;
      expect(refusal(await run(service, r, rv.workbenchToken))).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "stash-drop", reason: "stash-changed" } });
      expect(steps(service, from)).toEqual([]);
      expect(stateOf(repo)).toEqual(before);
      expect(stashOids(repo)).toEqual([target]);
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

  // Plan.md D8 known limit (decision 2026-12-05, O-28), as the Pop case at `stash-apply.test.ts` and the Create branch case at `stash-branch.test.ts`.
  caseTest("T086", "plan.md D8 step 4: another writer pushes an entry at the before-drop seam, so the drop at position 0 removes it and the reviewed entry stays; the run gives failed-with-effects with an empty removed list and reviewedRemoved false, as Git's own steps on a copy", SHELL, async () => {
    const repo = stashed("t086-zero", ["reviewed"]);
    const [target] = stashOids(repo) as [string];
    const { response } = await seamDrop("t086-zero", repo, target, 0, ["newer"]);
    expect(stashOids(repo)).toEqual([target]);
    expect({ ...outcome(response), result: response.result }).toEqual({ ...WITH_EFFECTS, result: { action: "stash-drop", removed: [], reviewedRemoved: false } });
  }, TIMEOUT_MS);
});

// Plan.md D3 and D8 step 3: the after list holds the newest REFLOG_SCAN_ENTRIES records only.
describe("stash drop with more than REFLOG_SCAN_ENTRIES entries (T086)", () => {
  // Decision E1 (2026-12-06): two pushes at the seam move the oldest step-1 entry out of the after list.
  caseTest("T086", "plan.md D8 step 3: two pushes at the before-drop seam make the drop at position 1 remove a pushed entry and move the oldest step-1 entry out of the bounded after list; the run does not name that entry and gives no remedy for it; the reviewed entry stays", SHELL, async () => {
    const repo = stashed("t086-bound", ["reviewed", "top"]);
    const [top, target] = stashOids(repo) as [string, string];
    const below = fillers(repo, target, REFLOG_SCAN_ENTRIES - 2);
    writeStash(repo, [...below, target, top]);
    const { response } = await seamDrop("t086-bound", repo, target, 1, ["p1", "p2"]);
    expect(stashOids(repo).length).toBe(REFLOG_SCAN_ENTRIES + 1);
    expect(stashOids(repo).at(-1)).toBe(below[0]);
    expect({ ...outcome(response), result: response.result }).toEqual({ ...WITH_EFFECTS, result: { action: "stash-drop", removed: [], reviewedRemoved: false } });
  }, TIMEOUT_MS);

  caseTest("T086", "plan.md D8 step 3: two pushes at the before-drop seam make the drop at position 2 remove the newest step-1 entry and move the oldest step-1 entry out of the bounded after list; the run names only the newest step-1 entry with its remedy", SHELL, async () => {
    const repo = stashed("t086-partial", ["reviewed", "mid", "top"]);
    const [top, mid, target] = stashOids(repo) as [string, string, string];
    const below = fillers(repo, target, REFLOG_SCAN_ENTRIES - 3);
    writeStash(repo, [...below, target, mid, top]);
    const { r, response } = await seamDrop("t086-partial", repo, target, 2, ["p1", "p2"]);
    expect(stashOids(repo).at(-1)).toBe(below[0]);
    expect({ ...outcome(response), result: response.result }).toEqual({ ...WITH_EFFECTS, result: { action: "stash-drop", removed: [removedItem(r, top)], reviewedRemoved: false } });
  }, TIMEOUT_MS);

  caseTest("T086", "plan.md D8 step 3: two pushes at the before-drop seam move the reviewed entry, the oldest step-1 entry, out of the bounded after list; no read proves whether it left, so the run gives unknown with the cause OUTPUT_LIMIT", SHELL, async () => {
    const repo = stashed("t086-unproven", ["reviewed"]);
    const [target] = stashOids(repo) as [string];
    writeStash(repo, [target, ...fillers(repo, target, REFLOG_SCAN_ENTRIES - 1)]);
    const { response, cause } = await seamDrop("t086-unproven", repo, target, REFLOG_SCAN_ENTRIES - 1, ["p1", "p2"]);
    expect(stashOids(repo).at(-1)).toBe(target);
    expect({ ...outcome(response), cause, result: response.result }).toEqual({ state: "unknown", code: "STATE_UNKNOWN", cause: "OUTPUT_LIMIT", result: { action: "stash-drop" } });
  }, TIMEOUT_MS);

  // Review LOW-2: the apply already ran, and the unknown result does not carry its changes (plan.md D8 step 3).
  caseTest("T086", "plan.md D8 step 3: for Pop, two pushes at the before-drop seam move the reviewed entry, the oldest step-1 entry, out of the bounded after list after the apply; the run gives unknown with the cause OUTPUT_LIMIT, and the repository matches Git's own steps on a copy", SHELL, () => {
    const repo = stashed("t086-pop-unproven", ["reviewed"]);
    const [target] = stashOids(repo) as [string];
    writeStash(repo, [target, ...fillers(repo, target, REFLOG_SCAN_ENTRIES - 1)]);
    const position = REFLOG_SCAN_ENTRIES - 1;
    let writer: (() => void) | null = null;
    return withService(
      {
        name: "t086-pop-unproven",
        stashCheckpoint: () => {
          writer?.();
          writer = null;
        },
      },
      async (service) => {
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, { action: "stash-pop", stash: target, restoreIndex: true });
        const c = copyOf(repo);
        git(c, ["--no-replace-objects", "stash", "apply", "--quiet", "--index", target]);
        for (const w of ["p1", "p2"]) push(c, w);
        git(c, ["--no-replace-objects", "stash", "drop", "--quiet", `refs/stash@{${position}}`]);
        writer = () => ["p1", "p2"].forEach((w) => push(repo, w));
        const from = service.runner.calls.length;
        const response = await run(service, r, rv.workbenchToken);
        const cause = (service.log().find((e) => (e as { operationId?: string }).operationId === response.operationId) as { cause?: string } | undefined)?.cause;
        const ran = steps(service, from);
        expect({ count: ran.length, last: ran.at(-1) }).toEqual({ count: 2, last: dropArgs(position) });
        expect(stashOids(repo).at(-1)).toBe(target);
        expect(stateOf(repo)).toEqual(stateOf(c));
        expect({ ...outcome(response), cause, result: response.result }).toEqual({ state: "unknown", code: "STATE_UNKNOWN", cause: "OUTPUT_LIMIT", result: { action: "stash-pop" } });
      },
    );
  }, TIMEOUT_MS);

  // Plan.md D8 step 3: a record below every step-1 entry proves that the after list holds each step-1 entry that stays.
  caseTest("T086", "plan.md D8 step 3: with no other writer, the drop at position 1 of a list with more than REFLOG_SCAN_ENTRIES entries removes only the reviewed entry; the run succeeds with removed [OID]", SHELL, async () => {
    const repo = stashed("t086-plain", ["reviewed", "top"]);
    const [top, target] = stashOids(repo) as [string, string];
    writeStash(repo, [...fillers(repo, target, REFLOG_SCAN_ENTRIES), target, top]);
    const { r, response } = await seamDrop("t086-plain", repo, target, 1, []);
    expect({ ...outcome(response), result: response.result }).toEqual({ ...SUCCEEDED, result: { action: "stash-drop", removed: [removedItem(r, target)], reviewedRemoved: true } });
  }, TIMEOUT_MS);
});

// Data-model §8 (T092): plan.md D8 step 1 binds a reviewed OID that the list holds once. So only another writer and a duplicated entry let a drop with exit 0 leave `refs/stash` at a removed OID.
describe("drop step with exit 0 and refs/stash at a removed entry (T092)", () => {
  const stashRef = (repo: string) => gitText(repo, ["rev-parse", "--verify", "-q", "refs/stash"], { allowExit: [0, 1] }).trim();
  const listed = (oid: string) => ({ oid, command: null, state: "ref-kept-listed" });
  // The plain remedy on a copy: `stash store` of the current `refs/stash` value writes no record.
  const storeChangesNothing = (repo: string, oid: string) => {
    const c = copyOf(repo);
    git(c, ["--no-lazy-fetch", "stash", "store", oid]);
    expect({ ref: stashRef(c), list: stashOids(c) }).toEqual({ ref: stashRef(repo), list: stashOids(repo) });
  };
  const dropAt = (position: number) => (into: string) => git(into, ["stash", "drop", "--quiet", `refs/stash@{${position}}`]);

  caseTest("T092", "data-model §8 ref-kept-listed: step-1 list R, W, W; another writer drops R at the before-drop seam, so the drop of stash@{0} exits 0 on the list W, W and leaves W with refs/stash at W; the removed W offers no command, and R keeps its git stash store remedy", SHELL, async () => {
    const repo = stashed("t092-top", ["w", "x"]);
    const w = stashOids(repo)[1]!;
    git(repo, ["stash", "store", "-m", "again", w]);
    git(repo, ["stash", "drop", "--quiet", "refs/stash@{1}"]);
    const target = push(repo, "reviewed");
    expect(stashOids(repo)).toEqual([target, w, w]);
    const { r, response } = await seamDrop("t092-top", repo, target, 0, dropAt(0));
    expect({ ref: stashRef(repo), list: stashOids(repo) }).toEqual({ ref: w, list: [w] });
    expect({ ...outcome(response), result: response.result }).toEqual({ ...WITH_EFFECTS, result: { action: "stash-drop", removed: [removedItem(r, target), listed(w)], reviewedRemoved: true } });
    storeChangesNothing(repo, w);
  }, TIMEOUT_MS);

  caseTest("T092", "data-model §8 ref-kept-listed: step-1 list W, X, R, W; another writer drops R at the before-drop seam, so the drop of stash@{2} exits 0 on the list W, X, W and removes the lower W while refs/stash stays at W; that W offers no command", SHELL, async () => {
    const repo = stashed("t092-below", ["w", "reviewed", "x"]);
    const [x, target, w] = stashOids(repo) as [string, string, string];
    git(repo, ["stash", "store", "-m", "again", w]);
    expect(stashOids(repo)).toEqual([w, x, target, w]);
    const { r, response } = await seamDrop("t092-below", repo, target, 2, dropAt(2));
    expect({ ref: stashRef(repo), list: stashOids(repo) }).toEqual({ ref: w, list: [w, x] });
    expect({ ...outcome(response), result: response.result }).toEqual({ ...WITH_EFFECTS, result: { action: "stash-drop", removed: [removedItem(r, target), listed(w)], reviewedRemoved: true } });
    storeChangesNothing(repo, w);
  }, TIMEOUT_MS);

  // The pattern of the T086 Pop case above: Git's own apply, the seam writer, and the drop on a copy.
  caseTest("T092", "data-model §8 ref-kept-listed: Pop of R with step-1 list R, W, W; another writer drops R at the before-drop seam, so the drop of stash@{0} exits 0 and leaves W with refs/stash at W; the state is dropped, R keeps its git stash store remedy, and the removed W offers no command", SHELL, () => {
    const repo = stashed("t092-pop", ["w", "x"]);
    const w = stashOids(repo)[1]!;
    git(repo, ["stash", "store", "-m", "again", w]);
    git(repo, ["stash", "drop", "--quiet", "refs/stash@{1}"]);
    const target = push(repo, "reviewed");
    expect(stashOids(repo)).toEqual([target, w, w]);
    let writer: (() => void) | null = null;
    return withService(
      {
        name: "t092-pop",
        stashCheckpoint: () => {
          writer?.();
          writer = null;
        },
      },
      async (service) => {
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, { action: "stash-pop", stash: target, restoreIndex: true });
        const c = copyOf(repo);
        git(c, ["--no-replace-objects", "stash", "apply", "--quiet", "--index", target]);
        dropAt(0)(c);
        git(c, ["--no-replace-objects", "stash", "drop", "--quiet", "refs/stash@{0}"]);
        writer = () => dropAt(0)(repo);
        const from = service.runner.calls.length;
        const response = await run<{ stash?: unknown; removed?: unknown }>(service, r, rv.workbenchToken);
        const ran = steps(service, from);
        expect({ count: ran.length, last: ran.at(-1) }).toEqual({ count: 2, last: dropArgs(0) });
        expect({ ref: stashRef(repo), list: stashOids(repo) }).toEqual({ ref: w, list: [w] });
        expect(stateOf(repo)).toEqual(stateOf(c));
        expect({ ...outcome(response), stash: response.result?.stash, removed: response.result?.removed }).toEqual({ ...WITH_EFFECTS, stash: { oid: target, state: "dropped" }, removed: [removedItem(r, target), listed(w)] });
        storeChangesNothing(repo, w);
      },
    );
  }, TIMEOUT_MS);

  caseTest("T092", "FR-022: with no duplicate, the drop of stash@{0} moves refs/stash to the next entry; the removed entry keeps its git stash store remedy", SHELL, async () => {
    const repo = stashed("t092-plain", ["w", "reviewed"]);
    const [target, w] = stashOids(repo) as [string, string];
    const { r, response } = await seamDrop("t092-plain", repo, target, 0, []);
    expect({ ref: stashRef(repo), list: stashOids(repo) }).toEqual({ ref: w, list: [w] });
    expect({ ...outcome(response), result: response.result }).toEqual({ ...SUCCEEDED, result: { action: "stash-drop", removed: [removedItem(r, target)], reviewedRemoved: true } });
  }, TIMEOUT_MS);
});
