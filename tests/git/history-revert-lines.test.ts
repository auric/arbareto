// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 T018: `history-revert-lines` (spec US3, FR-029 to FR-033, SC-004; plan.md D5; data-model §6).
// The commit changed lines 5 to 7 and 15 (research.md R2 P3). Oracles: the stated bytes, `git apply -R --index` of the hunk on a copy, and `git revert --no-commit` for all hunks.

import { describe, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { observeHistory } from "../../src/git-service/history-revert";
import { registerHistoryRun } from "../../src/git-service/revert";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { withService } from "./hunk-harness";
import { act, b64, blob, commit, copyRepo, entryOf, g, init, lines, listingOf, oracle, payloadOf, put, readOk, refused, review, shownOf, stage, SUCCEEDED_RUN, TIMEOUT_MS, viewOf, visible, type Viewed } from "./history-revert-harness";
import { caseTest, type Capability, type Service } from "./service-harness";

for (const module of ["history-revert", "revert", "line-patch", "workbench-review", "commit-changes", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T018";
const SHELL: Capability[] = ["shell-double"];
const ACTION = "history-revert-lines";
const P_TEXT = lines(20);
const C_EDITS = { 5: "c5", 6: "c6", 7: "c7", 15: "c15" };
const C_TEXT = lines(20, C_EDITS);

function fixture(name: string): { repo: string; c: string } {
  const repo = init(name);
  commit(repo, { "f.txt": P_TEXT, "keep.txt": "k\n" }, "P");
  const c = commit(repo, { "f.txt": C_TEXT }, "C");
  return { repo, c };
}

// The ordinals of the body lines of hunk `k` that equal `texts` (004 data-model §6).
export function ordinals(patch: string, k: number, texts: string[]): number[] {
  const hunks = Buffer.from(patch, "base64").toString("latin1").split(/\n(?=@@ )/).slice(1);
  const body = hunks[k]!.split("\n").slice(1);
  return body.flatMap((l, i) => (texts.includes(l) ? [i + 1] : []));
}

const working = (repo: string) => readFileSync(join(repo, "f.txt"), "utf8");
const after = (edits: Record<number, string>, top = "") => top + lines(20, edits);

async function revertLines(service: Service, v: Viewed, c: string, hunk: number, pick?: string[]) {
  const l = await listingOf(service, v, c);
  const shown = await shownOf(service, v, l, "f.txt");
  return act(service, v, ACTION, c, ["f.txt"], { line: { hunk, ...(pick === undefined ? {} : { lines: ordinals(shown.patch!, hunk, pick) }) } });
}

describe("revert lines (research.md R2 P3 cases i to x)", () => {
  caseTest(TASK, "i and ii: hunk 0, then hunk 1 on the partly reverted file; i equals git apply -R --index of the hunk, and both together equal Git's revert", SHELL, () =>
    withService({ name: "t018-i" }, async (service) => {
      const { repo, c } = fixture("i");
      const whole = oracle(repo, ["revert", "--no-commit", c]);
      const v = await viewOf(service, repo);
      const l = await listingOf(service, v, c);
      const shown = await shownOf(service, v, l, "f.txt");
      // Git's own reverse apply of the header and hunk 0 on a copy.
      const patch = Buffer.from(shown.patch!, "base64").toString("latin1");
      const [header, ...hunks] = patch.split(/\n(?=@@ )/);
      const copy = copyRepo(repo, `t018-apply-${crypto.randomUUID().slice(0, 8)}`);
      g(copy, ["update-index", "-q", "--refresh"]);
      g(copy, ["apply", "-R", "--index"], `${header}\n${hunks[0]}\n`);
      const first = await act(service, v, ACTION, c, ["f.txt"], { line: { hunk: 0 } });
      expect(first.reviewed.plan).toMatchObject({ commit: c, fileBytes: b64("f.txt"), lines: null, outside: false, parent: null });
      expect({ state: first.ran.state, result: first.ran.result }).toEqual({ state: "succeeded", result: SUCCEEDED_RUN(ACTION, 1) });
      expect(working(repo)).toBe(after({ 15: "c15" }));
      expect(visible(repo)).toEqual(visible(copy));
      const second = await act(service, v, ACTION, c, ["f.txt"], { line: { hunk: 1 } });
      expect(second.ran.state).toBe("succeeded");
      expect(visible(repo)).toEqual(whole);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "iii: line 6 alone reverts only line 6, staged and in the working file", SHELL, () =>
    withService({ name: "t018-iii" }, async (service) => {
      const { repo, c } = fixture("iii");
      // The 004 `unstage` sub-hunk of "-line 6" and "+c6" in the replaced block 5 to 7, as literal patch text. Git's reverse apply on a copy is the oracle.
      const sub = "diff --git a/f.txt b/f.txt\n--- a/f.txt\n+++ b/f.txt\n@@ -2,9 +2,9 @@\n line 2\n line 3\n line 4\n-line 6\n c5\n+c6\n c7\n line 8\n line 9\n line 10\n";
      const copy = copyRepo(repo, `t018-iii-${crypto.randomUUID().slice(0, 8)}`);
      g(copy, ["update-index", "-q", "--refresh"]);
      g(copy, ["apply", "-R", "--index"], sub);
      const v = await viewOf(service, repo);
      const { reviewed, ran } = await revertLines(service, v, c, 0, ["-line 6", "+c6"]);
      expect(reviewed.plan).toMatchObject({ lines: 2 });
      expect(ran.state).toBe("succeeded");
      expect(visible(repo)).toEqual(visible(copy));
      expect(working(repo)).toBe(after({ 5: "line 6", 6: "c5", 7: "c7", 15: "c15" }));
    }),
    TIMEOUT_MS,
  );

  // [case, working edits of the fixture, a top insert, the hunk, the expected working text or the refusal]
  const working_cases: [string, Record<number, string>, string, number, string | Record<number, string>][] = [
    ["iv: a working edit on line 1, undo 15", { 1: "w1" }, "", 1, { 1: "w1", 5: "c5", 6: "c6", 7: "c7" }],
    ["v: a working edit on line 15, undo 15", { 15: "w15" }, "", 1, "overlap"],
    ["vi: a working edit on line 14, undo 15 (adjacent)", { 14: "w14" }, "", 1, "overlap"],
    ["vii: a working edit on line 13, undo 15 (one-line gap)", { 13: "w13" }, "", 1, { 13: "w13", 5: "c5", 6: "c6", 7: "c7" }],
    ["x: two lines inserted at the top, undo 15", {}, "top 1\ntop 2\n", 1, { 5: "c5", 6: "c6", 7: "c7" }],
  ];
  for (const [name, edits, top, hunk, expected] of working_cases)
    caseTest(TASK, `${name}: the index side and the working side merge separately (spec FR-013)`, SHELL, () =>
      withService({ name: "t018-work" }, async (service) => {
        const { repo, c } = fixture("work");
        put(repo, { "f.txt": top + lines(20, { ...C_EDITS, ...edits }) });
        const v = await viewOf(service, repo);
        if (typeof expected === "string") {
          expect(await refused(service, v, repo, ACTION, c, ["f.txt"], { line: { hunk } })).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: expected } });
          return;
        }
        const { ran } = await act(service, v, ACTION, c, ["f.txt"], { line: { hunk } });
        expect(ran.state).toBe("succeeded");
        expect({ file: working(repo), index: entryOf(repo, "f.txt") }).toEqual({ file: after(expected, top), index: { mode: "100644", oid: blob(repo, after({ 5: "c5", 6: "c6", 7: "c7" })) } });
      }),
      TIMEOUT_MS,
    );

  caseTest(TASK, "viii: a working edit on line 7 and only line 6 selected refuse overlap", SHELL, () =>
    withService({ name: "t018-viii" }, async (service) => {
      const { repo, c } = fixture("viii");
      put(repo, { "f.txt": lines(20, { ...C_EDITS, 7: "w7" }) });
      const v = await viewOf(service, repo);
      const l = await listingOf(service, v, c);
      const shown = await shownOf(service, v, l, "f.txt");
      expect(await refused(service, v, repo, ACTION, c, ["f.txt"], { line: { hunk: 0, lines: ordinals(shown.patch!, 0, ["-line 6", "+c6"]) } })).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "overlap" } });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "ix: a repeat of a reverted hunk refuses nothing-to-revert (spec FR-015)", SHELL, () =>
    withService({ name: "t018-ix" }, async (service) => {
      const { repo, c } = fixture("ix");
      const v = await viewOf(service, repo);
      expect((await act(service, v, ACTION, c, ["f.txt"], { line: { hunk: 0 } })).ran.state).toBe("succeeded");
      expect(await refused(service, v, repo, ACTION, c, ["f.txt"], { line: { hunk: 0 } })).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "nothing-to-revert" } });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a staged edit stays staged and the change leaves both sides", SHELL, () =>
    withService({ name: "t018-staged" }, async (service) => {
      const { repo, c } = fixture("staged");
      put(repo, { "f.txt": lines(20, { ...C_EDITS, 1: "s1" }) });
      stage(repo, "f.txt");
      put(repo, { "f.txt": lines(20, { ...C_EDITS, 1: "s1", 19: "w19" }) });
      const v = await viewOf(service, repo);
      const { ran } = await act(service, v, ACTION, c, ["f.txt"], { line: { hunk: 1 } });
      expect(ran.state).toBe("succeeded");
      expect({ file: working(repo), index: entryOf(repo, "f.txt") }).toEqual({
        file: lines(20, { 5: "c5", 6: "c6", 7: "c7", 1: "s1", 19: "w19" }),
        index: { mode: "100644", oid: blob(repo, lines(20, { 5: "c5", 6: "c6", 7: "c7", 1: "s1" })) },
      });
    }),
    TIMEOUT_MS,
  );
});

describe("revert lines refusals (data-model §6, spec FR-032)", () => {
  caseTest(TASK, "added, deleted, and renamed rows refuse new-file, deleted-file, and rename", SHELL, () =>
    withService({ name: "t018-rows" }, async (service) => {
      const repo = init("rows");
      commit(repo, { "d.txt": lines(5), "old.txt": lines(12), "keep.txt": "k\n" }, "P");
      // Other content than d.txt, so Git pairs no rename.
      const c = commit(repo, { "a.txt": "added 1\nadded 2\nadded 3\n", "d.txt": null, "old.txt": null, "new.txt": lines(12, { 3: "c3" }) }, "C");
      const v = await viewOf(service, repo);
      for (const [path, reason] of [["a.txt", "new-file"], ["d.txt", "deleted-file"], ["new.txt", "rename"]] as const)
        expect({ path, refusal: await refused(service, v, repo, ACTION, c, [path], { line: { hunk: 0 } }) }).toEqual({ path, refusal: { state: "failed", code: "UNSUPPORTED_COMPARISON", result: { reason } } });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a context line gives INVALID_REQUEST, a partial selection at the final newline marker refuses eof-newline, and a missing hunk gives UNKNOWN_TARGET", SHELL, () =>
    withService({ name: "t018-sub" }, async (service) => {
      const repo = init("sub");
      commit(repo, { "f.txt": P_TEXT, "e.txt": "a\nb\nc" }, "P");
      const c = commit(repo, { "f.txt": C_TEXT, "e.txt": "a\nB\nC" }, "C");
      const v = await viewOf(service, repo);
      const l = await listingOf(service, v, c);
      const shown = await shownOf(service, v, l, "f.txt");
      expect(await refused(service, v, repo, ACTION, c, ["f.txt"], { line: { hunk: 0, lines: ordinals(shown.patch!, 0, [" line 4"]) } })).toEqual({ state: "failed", code: "INVALID_REQUEST", result: undefined });
      expect(await refused(service, v, repo, ACTION, c, ["f.txt"], { line: { hunk: 7 } })).toEqual({ state: "failed", code: "UNKNOWN_TARGET", result: undefined });
      // Each `refused` reads a new listing, so the eof read takes a new one too.
      const eof = await shownOf(service, v, await listingOf(service, v, c), "e.txt");
      expect(await refused(service, v, repo, ACTION, c, ["e.txt"], { line: { hunk: 0, lines: ordinals(eof.patch!, 0, ["-b", "+B"]) } })).toEqual({ state: "failed", code: "UNSUPPORTED_COMPARISON", result: { reason: "eof-newline" } });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a forged patch fails the fit proof with MALFORMED_GIT_OUTPUT and changes nothing", SHELL, () =>
    withService({ name: "t018-forged" }, async (service) => {
      const { repo, c } = fixture("forged");
      const v = await viewOf(service, repo);
      const l = await listingOf(service, v, c);
      const shown = await shownOf(service, v, l, "f.txt");
      // The hunk keeps its form, but its new side names a line that C does not hold.
      const forged = new Uint8Array(Buffer.from(Buffer.from(shown.patch!, "base64").toString("latin1").replace("+c15", "+c99"), "latin1"));
      const restore = registerHistoryRun(ACTION, (ctx, p, common) => observeHistory({ ...ctx, commits: { ...ctx.commits, shown: () => ({ patchId: shown.patchId, section: forged }) } }, p, common));
      try {
        const read = await readOk(service, v.repositoryId);
        const before = visible(repo);
        const response = await review(service, v, await payloadOf(service, v, ACTION, l, ["f.txt"], read, { hunk: 0, shown }), read);
        expect({ state: response.state, code: response.code }).toEqual({ state: "failed", code: "MALFORMED_GIT_OUTPUT" });
        expect(visible(repo)).toEqual(before);
      } finally {
        restore();
      }
    }),
    TIMEOUT_MS,
  );
});
