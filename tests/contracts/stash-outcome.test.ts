// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T057: the outcome map of data-model §9 and the removal cases (a) to (f) of plan.md D8, and the plan.md "Texts" singular rule (2026-12-06).
// Expected texts are plan.md "Texts" literals, including R-D, D-1, R-P, R-B, C-1, K-1, N6', and N8b' (approved by the user 2026-12-06).
// A text that names the new branch needs the `head` proof: the branch, and for "at {short ID}" also the start commit.
// A Pop or Create branch that removed the reviewed entry gives its remedy line, except with the intended "Popped" or "Created … at …" line.

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import { stashOutcome, withLock, type StashAction } from "../../src/frontend/stash/outcome";
import { OUTCOME, RUN_TEXTS } from "../../src/frontend/stash/texts";
import type { BridgeResponse } from "../../src/frontend/bridge";

printOrigin("../../src/frontend/stash/outcome.ts", import.meta.dir);
printOrigin("../../src/frontend/stash/texts.ts", import.meta.dir);

const W = "c41d7a2e9f03".padEnd(40, "1");
const O = "3a9c6e1b7f25".padEnd(40, "2");
const H = "1b7e5c3d9a20".padEnd(40, "3");
const cmd = (oid: string) => `& 'git.exe' --no-lazy-fetch -C 'repo' stash store '${oid}'`;
const facts = { oid: W, selector: "stash@{0}", branch: "parser-trial", start: H };
const paths = (n: number) => ({ count: n, paths: Array.from({ length: Math.min(n, 100) }, (_, i) => `f${i}.txt`) });
const reply = (state: string, result: Record<string, unknown>, code?: string) => ({ requestId: "r", state, ...(code === undefined ? {} : { code }), result }) as unknown as BridgeResponse;
const applied = (state: string, changed = 4, conflicted = 0, extra: Record<string, unknown> = {}) => ({ stash: { oid: W, state }, changed: paths(changed), conflicted: paths(conflicted), retryWithoutIndex: false, ...extra });
const run = (action: StashAction, state: string, result: Record<string, unknown>, code?: string, f: Record<string, unknown> = facts) => stashOutcome(action, reply(state, { action, ...result }, code), f as typeof facts);
const LIMIT = "This works only until Git removes unreachable objects.";

describe("singular rule (plan.md Texts, 2026-12-06)", () => {
  test("a count of 1 takes the singular noun, other counts keep the plural", () => {
    expect([OUTCOME.applied("stash@{0}", 1), OUTCOME.applied("stash@{0}", 2)]).toEqual(["Applied stash@{0}: 1 file changed. The entry stays in the list.", "Applied stash@{0}: 2 files changed. The entry stays in the list."]);
    expect([OUTCOME.popped("stash@{0}", 1), OUTCOME.popped("stash@{0}", 1200)]).toEqual(["Popped stash@{0}: 1 file changed. The entry left the list.", "Popped stash@{0}: 1,200 files changed. The entry left the list."]);
    expect([OUTCOME.conflicts("stash@{0}", 1, "c41d7a2e9f03"), OUTCOME.conflicts("stash@{0}", 2, "c41d7a2e9f03")]).toEqual([
      "Applied stash@{0} with 1 conflicted file. The entry c41d7a2e9f03 stays in the list.",
      "Applied stash@{0} with 2 conflicted files. The entry c41d7a2e9f03 stays in the list.",
    ]);
    expect(OUTCOME.applyStopped(1, "c41d7a2e9f03")).toBe("Git stopped after it changed 1 file. The entry c41d7a2e9f03 stays in the list. Check the changes in the Commit view.");
    expect(OUTCOME.popListChanged("stash@{0}", 1, "c41d7a2e9f03")).toBe("Applied stash@{0}: 1 file changed. The stash list changed before the drop, so the entry c41d7a2e9f03 stays in the list.");
    expect(OUTCOME.branchListChanged("b", "stash@{0}", 1, "c41d7a2e9f03")).toBe("Created b and applied stash@{0}: 1 file changed. The stash list changed before the drop, so the entry c41d7a2e9f03 stays in the list.");
    expect(OUTCOME.popKept("stash@{0}", 1, "c41d7a2e9f03")).toBe("Applied stash@{0}: 1 file changed. The entry c41d7a2e9f03 stays in the list. Check the Stashes list.");
    expect(OUTCOME.branchKept("b", "stash@{0}", 1, "c41d7a2e9f03")).toBe("Created b and applied stash@{0}: 1 file changed. The entry c41d7a2e9f03 stays in the list. Check the Stashes list.");
    expect(OUTCOME.branchConflicts("b", "stash@{0}", 1, "c41d7a2e9f03")).toBe("Created b and applied stash@{0} with 1 conflicted file. The entry c41d7a2e9f03 stays in the list.");
  });
});

describe("running texts and headings (plan.md Texts S-1 to S-5, H-1 to H-5)", () => {
  test("each run has its close prompt name, running text, and status area heading", () => {
    expect(RUN_TEXTS).toEqual({
      "stash-push": ["Stash changes", "Stashing changes", "Stash changes details"],
      "stash-apply": ["Apply stash", "Applying stash", "Apply stash details"],
      "stash-pop": ["Pop stash", "Popping stash", "Pop stash details"],
      "stash-drop": ["Drop stash", "Dropping stash", "Drop stash details"],
      "stash-branch": ["Create branch from stash", "Creating branch from stash", "Create branch from stash details"],
    });
  });
});

describe("Stash (data-model §9 Push)", () => {
  const result = (created: string | null, workingUnchanged = true, submodules = 0) => ({ created, workingUnchanged, remaining: { submodules } });
  test("intended, with and without the submodule note; the selector comes from the list", () => {
    expect(run("stash-push", "succeeded", result(W), undefined, { ...facts, createdSelector: "stash@{0}" }).outcome).toBe("Stashed as stash@{0} (c41d7a2e9f03).");
    expect(run("stash-push", "succeeded", result(W, true, 1), undefined, { ...facts, createdSelector: "stash@{0}" }).outcome).toBe("Stashed as stash@{0} (c41d7a2e9f03). Submodule changes stay in place.");
    // No list holds the new entry yet: the status bar keeps its line.
    expect(run("stash-push", "succeeded", result(W), undefined, { ...facts, createdSelector: null }).outcome).toBeUndefined();
  });
  test("no new entry, failed after an entry, and another writer", () => {
    expect(run("stash-push", "failed", result(null), "GIT_FAILED").outcome).toBe("Nothing to stash.");
    const f = { ...facts, createdSelector: "stash@{0}" };
    expect(run("stash-push", "failed-with-effects", result(W, true), "FAILED_WITH_EFFECTS", f).outcome).toBe("Git stopped after it stored stash@{0} (c41d7a2e9f03). The working files did not change.");
    expect(run("stash-push", "failed-with-effects", result(W, false), "FAILED_WITH_EFFECTS", f).outcome).toBe(
      "Git stopped after it stored stash@{0} (c41d7a2e9f03). Some working files changed. The entry stays in the Stashes list. Check the changes in the Commit view.",
    );
    expect(run("stash-push", "completed-with-effects", result(O), "COMPLETED_WITH_EFFECTS").outcome).toBe("The stash list changed during the stash, so Arbareto cannot tell which entry Git stored, if any. Check the Stashes list.");
    expect(run("stash-push", "failed", { reason: "stash-changed" }, "STALE_REVIEW").outcome).toBe("The repository or the stash list changed after the review. Nothing changed.");
    expect(run("stash-push", "canceled", {}, "CANCELED").outcome).toBeUndefined();
  });
});

describe("Apply and Pop (data-model §9, removal cases a to f)", () => {
  test("Apply: intended, conflicts with the path list, failed with effects, Git refused, and FR-019", () => {
    expect(run("stash-apply", "succeeded", applied("kept")).outcome).toBe("Applied stash@{0}: 4 files changed. The entry stays in the list.");
    const conflict = run("stash-apply", "failed-with-effects", applied("kept-conflicts", 3, 102), "FAILED_WITH_EFFECTS");
    expect(conflict.outcome).toBe("Applied stash@{0} with 102 conflicted files. The entry c41d7a2e9f03 stays in the list.");
    // FR-018: the heading, the first 100 paths, then N4.
    expect([conflict.lines.length, conflict.lines[0], conflict.lines[1], conflict.lines[101]]).toEqual([102, "Conflicted files", "f0.txt", "2 more paths do not show."]);
    expect(run("stash-apply", "failed-with-effects", applied("kept-failed-apply", 2), "FAILED_WITH_EFFECTS").outcome).toBe("Git stopped after it changed 2 files. The entry c41d7a2e9f03 stays in the list. Check the changes in the Commit view.");
    expect(run("stash-apply", "failed", applied("kept-failed-apply", 0), "GIT_FAILED").outcome).toBe("Git stopped. Nothing changed. The entry stays in the list.");
    const retry = run("stash-apply", "failed", applied("kept-failed-apply", 0, 0, { retryWithoutIndex: true }), "GIT_FAILED");
    expect([retry.outcome, retry.retry]).toEqual(["Git could not restore the staged state of stash@{0}. Nothing changed. The entry stays in the list.", true]);
    // A deadline is no Git exit fact: the coded line stays.
    expect(run("stash-apply", "failed", applied("kept-failed-apply", 0), "DEADLINE").outcome).toBeUndefined();
  });

  test("Pop (a): intended, with no remedy line (board 13; plan.md Texts lists the remedy for Drop and item 20 only)", () => {
    const o = run("stash-pop", "succeeded", applied("dropped", 4, 0, { removed: [{ oid: W, command: cmd(W) }] }));
    expect([o.outcome, o.lines, o.commands]).toEqual(["Popped stash@{0}: 4 files changed. The entry left the list.", [], []]);
  });

  test("Pop (c) and (e): kept-stash-changed with differing effects; (c) adds item 20 per removed entry", () => {
    const e = run("stash-pop", "completed-with-effects", applied("kept-stash-changed", 1, 0, { removed: [] }), "COMPLETED_WITH_EFFECTS");
    expect([e.outcome, e.lines]).toEqual(["Applied stash@{0}: 1 file changed. The stash list changed before the drop, so the entry c41d7a2e9f03 stays in the list.", []]);
    const c = run("stash-pop", "completed-with-effects", applied("kept-stash-changed", 4, 0, { removed: [{ oid: O, command: cmd(O) }] }), "COMPLETED_WITH_EFFECTS");
    expect(c.lines).toEqual([`Git removed another entry: 3a9c6e1b7f25. To store it again, run ${cmd(O)}`, LIMIT]);
    // Item 22: a null command gives the plain line.
    const wsl = run("stash-pop", "completed-with-effects", applied("kept-stash-changed", 4, 0, { removed: [{ oid: O, command: null }] }), "COMPLETED_WITH_EFFECTS");
    expect(wsl.lines).toEqual([`To store it again, run git stash store ${O} in this repository.`, LIMIT]);
    expect(wsl.commands).toEqual([]);
  });

  test("Pop (d), the position-0 race, gives R-P and no line", () => {
    const d = run("stash-pop", "failed-with-effects", applied("kept-stash-changed", 4, 0, { removed: [] }), "FAILED_WITH_EFFECTS");
    expect([d.outcome, d.lines]).toEqual(["Applied stash@{0}: 4 files changed. The entry c41d7a2e9f03 stays in the list. Check the Stashes list.", []]);
  });

  test("Pop (b): failed with effects and dropped gives the Pop text; the reviewed entry has no line, another entry takes the too lead", () => {
    const b = run("stash-pop", "failed-with-effects", applied("dropped", 4, 0, { removed: [{ oid: W, command: cmd(W) }, { oid: O, command: cmd(O) }] }), "FAILED_WITH_EFFECTS");
    expect([b.outcome, b.lines, b.commands]).toEqual(["Popped stash@{0}: 4 files changed. The entry left the list.", [`Git removed another entry too: 3a9c6e1b7f25. To store it again, run ${cmd(O)}`, LIMIT], [cmd(O)]]);
  });

  test("Pop (f): a drop with a non-zero exit that removed the entry gives the Pop text and no line", () => {
    const f = run("stash-pop", "failed-with-effects", applied("dropped", 4, 0, { removed: [{ oid: W, command: cmd(W) }] }), "FAILED_WITH_EFFECTS");
    expect([f.outcome, f.lines, f.commands]).toEqual(["Popped stash@{0}: 4 files changed. The entry left the list.", [], []]);
  });

  test("Pop completed with effects and dropped: the generic line and the remedy of the reviewed entry, as Drop gives it", () => {
    const c = run("stash-pop", "completed-with-effects", applied("dropped", 4, 0, { removed: [{ oid: W, command: cmd(W) }] }), "COMPLETED_WITH_EFFECTS");
    expect([c.outcome, c.lines, c.commands]).toEqual([undefined, [`To store it again, run ${cmd(W)}`, LIMIT], [cmd(W)]]);
  });

  test("Pop kept-not-found gives R-P; another removed entry takes item 20", () => {
    const k = run("stash-pop", "failed-with-effects", applied("kept-not-found", 4, 0, { removed: [{ oid: O, command: cmd(O) }] }), "FAILED_WITH_EFFECTS");
    expect([k.outcome, k.lines]).toEqual(["Applied stash@{0}: 4 files changed. The entry c41d7a2e9f03 stays in the list. Check the Stashes list.", [`Git removed another entry: 3a9c6e1b7f25. To store it again, run ${cmd(O)}`, LIMIT]]);
  });
});

describe("Drop (data-model §9)", () => {
  test("intended gives the drop text and the remedy", () => {
    const o = run("stash-drop", "succeeded", { removed: [{ oid: W, command: cmd(W) }], reviewedRemoved: true });
    expect(o.outcome).toBe("Dropped stash@{0} (c41d7a2e9f03).");
    expect(o.lines).toEqual([`To store it again, run ${cmd(W)}`, LIMIT]);
  });
  test("failed with effects, the reviewed entry removed: the drop text; another entry takes the too lead", () => {
    const too = run("stash-drop", "failed-with-effects", { removed: [{ oid: W, command: cmd(W) }, { oid: O, command: cmd(O) }], reviewedRemoved: true }, "FAILED_WITH_EFFECTS");
    expect([too.outcome, too.lines]).toEqual(["Dropped stash@{0} (c41d7a2e9f03).", [`To store it again, run ${cmd(W)}`, `Git removed another entry too: 3a9c6e1b7f25. To store it again, run ${cmd(O)}`, LIMIT]]);
  });
  test("D-1: the reviewed entry stays and another entry left; item 20 for the removed entry", () => {
    const other = run("stash-drop", "failed-with-effects", { removed: [{ oid: O, command: cmd(O) }], reviewedRemoved: false }, "FAILED_WITH_EFFECTS");
    expect([other.outcome, other.lines]).toEqual(["The stash list changed during the drop. The entry c41d7a2e9f03 stays in the list.", [`Git removed another entry: 3a9c6e1b7f25. To store it again, run ${cmd(O)}`, LIMIT]]);
  });
  test("R-D: an empty removal (the position-0 race) gives R-D and no line", () => {
    const race = run("stash-drop", "failed-with-effects", { removed: [], reviewedRemoved: false }, "FAILED_WITH_EFFECTS");
    expect([race.outcome, race.lines, race.commands]).toEqual(["The entry c41d7a2e9f03 stays in the list. Check the Stashes list.", [], []]);
  });
  test("a stale run gives the stale text", () => {
    expect(run("stash-drop", "failed", { reason: "stash-changed" }, "STALE_REVIEW").outcome).toBe("The repository or the stash list changed after the review. Nothing changed.");
  });
});

// T091: data-model §8 `ref-kept`, `ref-kept-listed`, and `locks`. Plan.md "Texts" D1 and D2 (approved by the user 2026-12-06).
describe("Cancel during the drop step (T091)", () => {
  const kept = `& 'git.exe' --no-lazy-fetch -C 'repo' update-ref -d refs/stash '${W}'; & 'git.exe' --no-lazy-fetch -C 'repo' stash store -m 'On main: entry' '${W}'`;
  const REMEDY = "Another Git process or a crash left this lock. Remove it only after all Git tools stop, including other Arbareto windows.";
  const lock = (path: string) => ({ path, remedy: { text: REMEDY } });
  test("a ref-kept entry with a command takes the approved lead, the two-step command, and the limit", () => {
    const o = run("stash-drop", "failed-with-effects", { removed: [{ oid: W, command: kept, state: "ref-kept" }], reviewedRemoved: true }, "FAILED_WITH_EFFECTS");
    expect([o.outcome, o.lines, o.commands]).toEqual(["Dropped stash@{0} (c41d7a2e9f03).", [`To store it again, run ${kept}`, LIMIT], [kept]]);
  });
  test("D1: a ref-kept entry without a command (a WSL Git) gives the drop text, the D1 line, and the limit, never the item 22 store text", () => {
    const o = run("stash-drop", "failed-with-effects", { removed: [{ oid: W, command: null, state: "ref-kept" }], reviewedRemoved: true }, "FAILED_WITH_EFFECTS");
    const d1 = `To store it again, run git update-ref -d refs/stash ${W} and then git stash store ${W} in this repository.`;
    expect([o.outcome, o.lines, o.commands]).toEqual(["Dropped stash@{0} (c41d7a2e9f03).", [d1, LIMIT], []]);
    const pop = run("stash-pop", "failed-with-effects", applied("dropped", 4, 0, { removed: [{ oid: O, command: null, state: "ref-kept" }] }), "FAILED_WITH_EFFECTS");
    const other = `To store it again, run git update-ref -d refs/stash ${O} and then git stash store ${O} in this repository.`;
    expect([pop.outcome, pop.lines]).toEqual(["Popped stash@{0}: 4 files changed. The entry left the list.", [other, LIMIT]]);
  });
  test("a ref-kept-listed entry keeps the coded line and shows no line, because no command is safe", () => {
    const o = run("stash-drop", "failed-with-effects", { removed: [{ oid: W, command: null, state: "ref-kept-listed" }], reviewedRemoved: true }, "FAILED_WITH_EFFECTS");
    expect([o.outcome, o.lines, o.commands]).toEqual([undefined, [], []]);
  });
  // T092: the result of a drop with exit 0 that also removed a duplicate at the `refs/stash` value (`stash-races.test.ts`).
  test("a ref-kept-listed entry that is not the reviewed entry shows no line and keeps the intended Drop, Pop, and Create branch texts", () => {
    const removed = [{ oid: W, command: cmd(W) }, { oid: O, command: null, state: "ref-kept-listed" }];
    const o = run("stash-drop", "failed-with-effects", { removed, reviewedRemoved: true }, "FAILED_WITH_EFFECTS");
    expect([o.outcome, o.lines, o.commands]).toEqual(["Dropped stash@{0} (c41d7a2e9f03).", [`To store it again, run ${cmd(W)}`, LIMIT], [cmd(W)]]);
    const pop = run("stash-pop", "failed-with-effects", applied("dropped", 4, 0, { removed }), "FAILED_WITH_EFFECTS");
    expect([pop.outcome, pop.lines, pop.commands]).toEqual(["Popped stash@{0}: 4 files changed. The entry left the list.", [], []]);
    const branch = run("stash-branch", "failed-with-effects", { head: { state: "branch", target: "refs/heads/parser-trial", oid: H }, refs: [], ...applied("dropped", 4, 0, { removed }) }, "FAILED_WITH_EFFECTS");
    expect([branch.outcome, branch.lines, branch.commands]).toEqual(["Created parser-trial at 1b7e5c3d9a20 and applied stash@{0}. The entry left the list.", [], []]);
  });
  test("D2: locks give the D2 lead, each path line, then the remedy once, before the remedy lines", () => {
    const o = run("stash-drop", "failed-with-effects", { removed: [{ oid: W, command: kept, state: "ref-kept" }], reviewedRemoved: true, locks: [lock("//host/repo/.git/refs/stash.lock"), lock("//host/repo/.git/packed-refs.lock")] }, "FAILED_WITH_EFFECTS");
    expect([o.outcome, o.lines, o.commands]).toEqual(["Dropped stash@{0} (c41d7a2e9f03).", ["Git stopped and left a lock file:", "//host/repo/.git/refs/stash.lock", "//host/repo/.git/packed-refs.lock", REMEDY, `To store it again, run ${kept}`, LIMIT], [kept]]);
    const branch = run("stash-branch", "failed-with-effects", { head: { state: "branch", target: "refs/heads/parser-trial", oid: H }, refs: [], ...applied("dropped", 4, 0, { removed: [{ oid: W, command: kept, state: "ref-kept" }], locks: [lock("//host/repo/.git/refs/stash.lock")] }) }, "FAILED_WITH_EFFECTS");
    expect([branch.outcome, branch.lines]).toEqual(["Created parser-trial at 1b7e5c3d9a20 and applied stash@{0}. The entry left the list.", ["Git stopped and left a lock file:", "//host/repo/.git/refs/stash.lock", REMEDY]]);
  });
  test("a LOCKED run start keeps the coded line and names the lock path and the remedy; a LOCKED review text gets them after the coded text", () => {
    const locked = reply("failed", { path: "//host/repo/.git/refs/stash.lock", remedy: { text: REMEDY } }, "LOCKED");
    const o = stashOutcome("stash-drop", locked, facts);
    expect([o.outcome, o.lines, o.commands]).toEqual([undefined, ["//host/repo/.git/refs/stash.lock", REMEDY], []]);
    expect(withLock(locked, "The action did not start: LOCKED.")).toBe(`The action did not start: LOCKED. //host/repo/.git/refs/stash.lock ${REMEDY}`);
    expect(withLock(reply("failed", { reason: "limit" }, "WORKBENCH_UNAVAILABLE"), "coded")).toBe("coded");
  });
});

describe("Create branch (data-model §9)", () => {
  const branch = (state: string, extra: Record<string, unknown> = {}) => ({ head: { state: "branch", target: "refs/heads/parser-trial", oid: H }, refs: [], ...applied(state), removed: [], ...extra });
  test("intended, list changed, apply stopped, and no switch", () => {
    expect(run("stash-branch", "succeeded", branch("dropped", { removed: [{ oid: W, command: cmd(W) }] })).outcome).toBe("Created parser-trial at 1b7e5c3d9a20 and applied stash@{0}. The entry left the list.");
    expect(run("stash-branch", "completed-with-effects", branch("kept-stash-changed"), "COMPLETED_WITH_EFFECTS").outcome).toBe(
      "Created parser-trial and applied stash@{0}: 4 files changed. The stash list changed before the drop, so the entry c41d7a2e9f03 stays in the list.",
    );
    expect(run("stash-branch", "failed-with-effects", branch("kept-failed-apply"), "FAILED_WITH_EFFECTS").outcome).toBe(
      "Created parser-trial and switched to it. The apply did not complete. The entry c41d7a2e9f03 stays in the list. Check the changes in the Commit view.",
    );
    expect(run("stash-branch", "failed", branch("kept-failed-checkout"), "GIT_FAILED").outcome).toBe("Git did not switch. The entry c41d7a2e9f03 stays in the list.");
  });
  const elsewhere = { head: { state: "branch", target: "refs/heads/main", oid: H } };
  const moved = { head: { state: "branch", target: "refs/heads/parser-trial", oid: O } };
  test("N8b', R-B, and C-1 need the proof that HEAD is the new branch", () => {
    expect(run("stash-branch", "failed-with-effects", branch("kept-failed-apply", elsewhere), "FAILED_WITH_EFFECTS").outcome).toBeUndefined();
    expect(run("stash-branch", "failed-with-effects", branch("kept-stash-changed", elsewhere), "FAILED_WITH_EFFECTS").outcome).toBeUndefined();
    expect(run("stash-branch", "failed-with-effects", branch("kept-conflicts", { conflicted: paths(2), ...elsewhere }), "FAILED_WITH_EFFECTS").outcome).toBeUndefined();
  });
  test("failed with effects and dropped: the Create branch text needs HEAD on the branch at the start commit; another entry takes the too lead", () => {
    const removed = [{ oid: W, command: cmd(W) }, { oid: O, command: cmd(O) }];
    const proved = run("stash-branch", "failed-with-effects", branch("dropped", { removed }), "FAILED_WITH_EFFECTS");
    expect([proved.outcome, proved.lines]).toEqual(["Created parser-trial at 1b7e5c3d9a20 and applied stash@{0}. The entry left the list.", [`Git removed another entry too: 3a9c6e1b7f25. To store it again, run ${cmd(O)}`, LIMIT]]);
  });
  // Constitution I: the reviewed entry left with no intended line, so it takes the remedy lead, the command, and the limit, as Drop does.
  const reviewedLines = [`To store it again, run ${cmd(W)}`, `Git removed another entry too: 3a9c6e1b7f25. To store it again, run ${cmd(O)}`, LIMIT];
  test("failed with effects and dropped, HEAD on another branch: the generic line and the remedy of the reviewed entry", () => {
    const other = run("stash-branch", "failed-with-effects", branch("dropped", { removed: [{ oid: W, command: cmd(W) }, { oid: O, command: cmd(O) }], ...elsewhere }), "FAILED_WITH_EFFECTS");
    expect([other.outcome, other.lines, other.commands]).toEqual([undefined, reviewedLines, [cmd(W), cmd(O)]]);
  });
  test("failed with effects and dropped, HEAD on the branch but not at the start commit: the generic line and the remedy of the reviewed entry", () => {
    const notAtStart = run("stash-branch", "failed-with-effects", branch("dropped", { removed: [{ oid: W, command: cmd(W) }, { oid: O, command: cmd(O) }], ...moved }), "FAILED_WITH_EFFECTS");
    expect([notAtStart.outcome, notAtStart.lines, notAtStart.commands]).toEqual([undefined, reviewedLines, [cmd(W), cmd(O)]]);
  });
  test("completed with effects and dropped: the generic line and the remedy of the reviewed entry", () => {
    const c = run("stash-branch", "completed-with-effects", branch("dropped", { removed: [{ oid: W, command: cmd(W) }, { oid: O, command: cmd(O) }], ...moved }), "COMPLETED_WITH_EFFECTS");
    expect([c.outcome, c.lines, c.commands]).toEqual([undefined, reviewedLines, [cmd(W), cmd(O)]]);
  });
  test("R-B (race and kept-not-found), C-1, and K-1; kept-not-found gives item 20, conflicts give the path list", () => {
    const rb = "Created parser-trial and applied stash@{0}: 4 files changed. The entry c41d7a2e9f03 stays in the list. Check the Stashes list.";
    expect(run("stash-branch", "failed-with-effects", branch("kept-stash-changed"), "FAILED_WITH_EFFECTS").outcome).toBe(rb);
    const notFound = run("stash-branch", "failed-with-effects", branch("kept-not-found", { removed: [{ oid: O, command: cmd(O) }] }), "FAILED_WITH_EFFECTS");
    expect([notFound.outcome, notFound.lines]).toEqual([rb, [`Git removed another entry: 3a9c6e1b7f25. To store it again, run ${cmd(O)}`, LIMIT]]);
    const conflicts = run("stash-branch", "failed-with-effects", branch("kept-conflicts", { conflicted: paths(2) }), "FAILED_WITH_EFFECTS");
    expect([conflicts.outcome, conflicts.lines]).toEqual(["Created parser-trial and applied stash@{0} with 2 conflicted files. The entry c41d7a2e9f03 stays in the list.", ["Conflicted files", "f0.txt", "f1.txt"]]);
    const checkout = run("stash-branch", "failed-with-effects", branch("kept-failed-checkout", elsewhere), "FAILED_WITH_EFFECTS");
    expect([checkout.outcome, checkout.lines]).toEqual(["The switch did not complete. The entry c41d7a2e9f03 stays in the list. Check the changes in the Commit view.", []]);
  });
});
