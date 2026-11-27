// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 T061: `history-cherry-pick-lines` (spec US5, FR-062, SC-004; plan.md D5; data-model §6.1).
// The commit changed lines 5 to 7 and 15 on a side branch. Oracles: the stated bytes, `git apply --index` of the hunk on a copy, and `git cherry-pick --no-commit` for all hunks.

import { describe, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { observeHistory } from "../../src/git-service/history-revert";
import { registerHistoryRun } from "../../src/git-service/revert";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { withService } from "./hunk-harness";
import { act, b64, blob, commit, copyRepo, entryOf, g, init, lines, listingOf, oracle, payloadOf, put, readOk, refused, review, shownOf, TIMEOUT_MS, viewOf, visible, type Files } from "./history-revert-harness";
import { caseTest, type Capability } from "./service-harness";

for (const module of ["history-revert", "revert", "line-patch", "workbench-review", "commit-changes", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T061";
const SHELL: Capability[] = ["shell-double"];
const ACTION = "history-cherry-pick-lines";
const P_TEXT = lines(20);
const C_EDITS = { 5: "c5", 6: "c6", 7: "c7", 15: "c15" };
const C_TEXT = lines(20, C_EDITS);

function fixture(name: string, extra: Files = {}, change: Files = {}): { repo: string; c: string } {
  const repo = init(name);
  commit(repo, { "f.txt": P_TEXT, "keep.txt": "k\n", ...extra }, "P");
  g(repo, ["checkout", "-q", "-b", "side"]);
  const c = commit(repo, { "f.txt": C_TEXT, ...change }, "C");
  g(repo, ["checkout", "-q", "main"]);
  return { repo, c };
}

function ordinals(patch: string, k: number, texts: string[]): number[] {
  const hunks = Buffer.from(patch, "base64").toString("latin1").split(/\n(?=@@ )/).slice(1);
  return hunks[k]!.split("\n").slice(1).flatMap((l, i) => (texts.includes(l) ? [i + 1] : []));
}
const working = (repo: string) => readFileSync(join(repo, "f.txt"), "utf8");

describe("cherry-pick lines (mirror of research.md R2 P3)", () => {
  caseTest(TASK, "hunk 0 equals git apply --index of the hunk; then hunk 1 gives the whole-file pick", SHELL, () =>
    withService({ name: "t061-hunks" }, async (service) => {
      const { repo, c } = fixture("hunks");
      const whole = oracle(repo, ["cherry-pick", "--no-commit", c]);
      const v = await viewOf(service, repo);
      const l = await listingOf(service, v, c);
      const shown = await shownOf(service, v, l, "f.txt");
      const [header, ...hunks] = Buffer.from(shown.patch!, "base64").toString("latin1").split(/\n(?=@@ )/);
      const copy = copyRepo(repo, `t061-apply-${crypto.randomUUID().slice(0, 8)}`);
      g(copy, ["update-index", "-q", "--refresh"]);
      g(copy, ["apply", "--index"], `${header}\n${hunks[0]}\n`);
      const first = await act(service, v, ACTION, c, ["f.txt"], { line: { hunk: 0 } });
      expect(first.reviewed.plan).toMatchObject({ outside: true, lines: null, fileBytes: b64("f.txt") });
      expect(first.ran.state).toBe("succeeded");
      expect(visible(repo)).toEqual(visible(copy));
      expect((await act(service, v, ACTION, c, ["f.txt"], { line: { hunk: 1 } })).ran.state).toBe("succeeded");
      expect({ index: visible(repo).index, file: visible(repo).files["f.txt"] }).toEqual({ index: whole.index, file: whole.files["f.txt"] });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "line 6 alone picks only line 6; a working edit far away stays; a working edit next to the change refuses overlap", SHELL, () =>
    withService({ name: "t061-lines" }, async (service) => {
      const { repo, c } = fixture("lines");
      const v = await viewOf(service, repo);
      const l = await listingOf(service, v, c);
      const shown = await shownOf(service, v, l, "f.txt");
      const pick = ordinals(shown.patch!, 0, ["-line 6", "+c6"]);
      // The 004 `stage` sub-hunk of "-line 6" and "+c6" in the replaced block 5 to 7, as literal patch text. Git's apply on a copy is the oracle.
      const sub = "diff --git a/f.txt b/f.txt\n--- a/f.txt\n+++ b/f.txt\n@@ -2,9 +2,9 @@\n line 2\n line 3\n line 4\n line 5\n-line 6\n line 7\n+c6\n line 8\n line 9\n line 10\n";
      const copy = copyRepo(repo, `t061-sub-${crypto.randomUUID().slice(0, 8)}`);
      g(copy, ["update-index", "-q", "--refresh"]);
      g(copy, ["apply", "--index"], sub);
      const picked = lines(20, { 6: "line 7", 7: "c6" });
      expect(visible(copy).files["f.txt"]).toBe(new Bun.CryptoHasher("sha256").update(picked).digest("hex"));
      put(repo, { "f.txt": lines(20, { 1: "w1" }) });
      const { reviewed, ran } = await act(service, v, ACTION, c, ["f.txt"], { line: { hunk: 0, lines: pick } });
      expect({ plan: reviewed.plan.lines, state: ran.state }).toEqual({ plan: 2, state: "succeeded" });
      expect({ file: working(repo), index: entryOf(repo, "f.txt") }).toEqual({ file: lines(20, { 1: "w1", 6: "line 7", 7: "c6" }), index: { mode: "100644", oid: blob(repo, picked) } });
      put(repo, { "f.txt": lines(20, { 6: "line 7", 7: "c6", 14: "w14" }) });
      expect(await refused(service, v, repo, ACTION, c, ["f.txt"], { line: { hunk: 1 } })).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "overlap" } });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a repeat refuses nothing-to-revert; on ours = C the line shortcut refuses nothing-to-revert; a part of a hunk that ours holds beside a far edit refuses overlap (research.md R7 partial-on-C)", SHELL, () =>
    withService({ name: "t061-repeat" }, async (service) => {
      const { repo, c } = fixture("repeat");
      const v = await viewOf(service, repo);
      expect((await act(service, v, ACTION, c, ["f.txt"], { line: { hunk: 0 } })).ran.state).toBe("succeeded");
      expect(await refused(service, v, repo, ACTION, c, ["f.txt"], { line: { hunk: 0 } })).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "nothing-to-revert" } });
      // HEAD holds C: the line shortcut (data-model §6.1) runs before any merge.
      commit(repo, { "f.txt": C_TEXT }, "C content on main");
      const l = await listingOf(service, v, c);
      const shown = await shownOf(service, v, l, "f.txt");
      const part = ordinals(shown.patch!, 0, ["-line 6", "+c6"]);
      for (const selection of [undefined, part]) expect(await refused(service, v, repo, ACTION, c, ["f.txt"], { line: { hunk: 0, ...(selection === undefined ? {} : { lines: selection }) } })).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "nothing-to-revert" } });
      // Ours holds the hunk but is not C: the part conflicts in Git's merge, as the T009 partial-on-C row shows.
      commit(repo, { "f.txt": lines(20, { ...C_EDITS, 19: "far" }) }, "far edit");
      expect(await refused(service, v, repo, ACTION, c, ["f.txt"], { line: { hunk: 0, lines: part } })).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "overlap" } });
    }),
    TIMEOUT_MS,
  );
});

describe("cherry-pick lines refusals (data-model §6.1, spec FR-062)", () => {
  caseTest(TASK, "added, deleted, and renamed rows refuse new-file, deleted-file, and rename", SHELL, () =>
    withService({ name: "t061-rows" }, async (service) => {
      // Other content than d.txt, so Git pairs no rename.
      const { repo, c } = fixture("rows", { "d.txt": lines(5), "old.txt": lines(12) }, { "a.txt": "added 1\nadded 2\nadded 3\n", "d.txt": null, "old.txt": null, "new.txt": lines(12, { 3: "c3" }) });
      const v = await viewOf(service, repo);
      for (const [path, reason] of [["a.txt", "new-file"], ["d.txt", "deleted-file"], ["new.txt", "rename"]] as const)
        expect({ path, refusal: await refused(service, v, repo, ACTION, c, [path], { line: { hunk: 0 } }) }).toEqual({ path, refusal: { state: "failed", code: "UNSUPPORTED_COMPARISON", result: { reason } } });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a forged patch fails the forward fit proof with MALFORMED_GIT_OUTPUT", SHELL, () =>
    withService({ name: "t061-forged" }, async (service) => {
      const { repo, c } = fixture("forged");
      const v = await viewOf(service, repo);
      const l = await listingOf(service, v, c);
      const shown = await shownOf(service, v, l, "f.txt");
      const forged = new Uint8Array(Buffer.from(Buffer.from(shown.patch!, "base64").toString("latin1").replace("-line 15", "-line 99"), "latin1"));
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
