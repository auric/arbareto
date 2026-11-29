// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 T020: changes between the review and the run, the checkpoints, Cancel, and the token lifetime (SC-007, SC-008; spec FR-008, FR-039, FR-040; plan.md D2, D7, D8).
// The run observes again and compares the bound with deepEquals before it applies any refusal, so a changed fact gives STALE_REVIEW `revert-changed`.

import { describe, expect } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { APPROVAL_LIFETIME_MS } from "../../src/contracts/limits";
import type { RevertCheckpoint } from "../../src/git-service/workbench-review";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { subcommand, withService } from "./hunk-harness";
import { blob, commit, entryOf, g, init, lines, listingOf, NONE, payloadOf, put, readOk, review, run, shownOf, stage, state, TIMEOUT_MS, viewOf, type Files, type HistoryAction, type Viewed } from "./history-revert-harness";
import { caseTest, type Capability, type Service } from "./service-harness";

for (const module of ["history-revert", "revert", "workbench-review", "multi-publish", "commit-changes", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T020";
const SHELL: Capability[] = ["shell-double"];
const BASE = lines(20);
const C_TEXT = lines(20, { 5: "c five" });
const STALE_RUN = (action: string) => ({ state: "failed", code: "STALE_REVIEW", result: { action, reason: "revert-changed" } });

function fixture(name: string, before: Files, change: Files, later: Files[] = []): { repo: string; c: string } {
  const repo = init(name);
  commit(repo, before, "P");
  const c = commit(repo, change, "C");
  for (const files of later) commit(repo, files, "later");
  return { repo, c };
}

// A successful review of `paths`, without the run.
async function reviewed(service: Service, v: Viewed, action: HistoryAction, c: string, paths: string[], line?: { hunk: number }): Promise<string> {
  const l = await listingOf(service, v, c);
  const read = await readOk(service, v.repositoryId);
  const response = await review(service, v, await payloadOf(service, v, action, l, paths, read, line), read);
  expect({ state: response.state, code: response.code }).toEqual({ state: "succeeded", code: undefined });
  return response.result!.workbenchToken;
}

describe("a changed fact between the review and the run (plan.md D2, D7)", () => {
  // [name, change after the review]
  const changes: [string, (repo: string) => void][] = [
    ["a working file edit", (repo) => put(repo, { "f.txt": lines(20, { 5: "c five", 19: "edit" }) })],
    ["an index entry change", (repo) => (put(repo, { "f.txt": lines(20, { 5: "c five", 19: "staged" }) }), stage(repo, "f.txt"), put(repo, { "f.txt": C_TEXT }))],
    ["a HEAD change", (repo) => void commit(repo, { "other.txt": "o\n" }, "moves HEAD")],
    // N3: the file passes through the exact shortcut, so only the bound attribute value changes.
    ["a merge attribute added (N3)", (repo) => put(repo, { ".gitattributes": "f.txt merge=union\n" })],
  ];
  // A reset binds the support attributes only (`targetFacts` without `merge`), so its attribute change is a `diff` value.
  const resetChanges: [string, (repo: string) => void][] = [...changes.slice(0, 3), ["a diff attribute added", (repo) => put(repo, { ".gitattributes": "f.txt -diff\n" })]];
  for (const [action, list, line] of [
    ["history-revert-files", changes, undefined],
    ["history-reset-files", resetChanges, undefined],
    ["history-revert-lines", changes, { hunk: 0 }],
  ] as const)
    for (const [name, change] of list)
      caseTest(TASK, `${action}: ${name} gives STALE_REVIEW revert-changed, and the run changes nothing`, SHELL, () =>
        withService({ name: "t020-stale" }, async (service) => {
          const { repo, c } = fixture("stale", { "f.txt": BASE }, { "f.txt": C_TEXT });
          const v = await viewOf(service, repo);
          const token = await reviewed(service, v, action, c, ["f.txt"], line);
          change(repo);
          const before = state(repo);
          const response = await run(service, v, token);
          expect({ state: response.state, code: response.code, result: response.result as unknown }).toEqual(STALE_RUN(action));
          expect(state(repo)).toEqual(before);
        }),
        TIMEOUT_MS,
      );

  caseTest(TASK, "a new Compare with choice drops the reviewed listing: the run gives UNKNOWN_TARGET and changes nothing (spec Edge Cases)", SHELL, () =>
    withService({ name: "t020-compare" }, async (service) => {
      const repo = init("compare");
      commit(repo, { "f.txt": BASE, "g.txt": BASE }, "P");
      g(repo, ["checkout", "-q", "-b", "side"]);
      commit(repo, { "g.txt": lines(20, { 3: "side" }) }, "side");
      g(repo, ["checkout", "-q", "main"]);
      commit(repo, { "f.txt": C_TEXT }, "main");
      g(repo, ["merge", "-q", "--no-ff", "--no-edit", "side"]);
      const m = g(repo, ["rev-parse", "HEAD"]).toString().trim();
      const v = await viewOf(service, repo);
      const l = await listingOf(service, v, m, 1);
      const read = await readOk(service, v.repositoryId);
      const response = await review(service, v, await payloadOf(service, v, "history-revert-files", l, ["f.txt"], read), read);
      expect(response.state).toBe("succeeded");
      await listingOf(service, v, m, 0);
      const before = state(repo);
      const ran = await run(service, v, response.result!.workbenchToken);
      expect({ state: ran.state, code: ran.code }).toEqual({ state: "failed", code: "UNKNOWN_TARGET" });
      expect(state(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "one stale fixture for each forward action gives STALE_REVIEW revert-changed", SHELL, () =>
    withService({ name: "t020-forward" }, async (service) => {
      const repo = init("forward");
      commit(repo, { "f.txt": BASE }, "P");
      g(repo, ["checkout", "-q", "-b", "side"]);
      const c = commit(repo, { "f.txt": C_TEXT }, "C");
      g(repo, ["checkout", "-q", "main"]);
      const v = await viewOf(service, repo);
      for (const [action, line] of [["history-cherry-pick-files", undefined], ["history-reset-to-commit-files", undefined], ["history-cherry-pick-lines", { hunk: 0 }]] as const) {
        put(repo, { "f.txt": BASE });
        const token = await reviewed(service, v, action, c, ["f.txt"], line);
        put(repo, { "f.txt": lines(20, { 19: `edit for ${action}` }) });
        const before = state(repo);
        const response = await run(service, v, token);
        expect({ action, response: { state: response.state, code: response.code, result: response.result as unknown } }).toEqual({ action, response: STALE_RUN(action) });
        expect(state(repo)).toEqual(before);
      }
    }),
    TIMEOUT_MS,
  );
});

describe("tokens, patches, and checkpoints (spec FR-008, FR-039, FR-040)", () => {
  caseTest(TASK, "a patchId from an older read refuses STALE_SELECTION after the frame reads and before any History read (plan.md D7 step 2)", SHELL, () =>
    withService({ name: "t020-patch" }, async (service) => {
      const { repo, c } = fixture("patch", { "f.txt": BASE }, { "f.txt": C_TEXT });
      const v = await viewOf(service, repo);
      const l = await listingOf(service, v, c);
      const old = await shownOf(service, v, l, "f.txt");
      await shownOf(service, v, l, "f.txt");
      const read = await readOk(service, v.repositoryId);
      const from = service.runner.calls.length;
      const response = await review(service, v, await payloadOf(service, v, "history-revert-lines", l, ["f.txt"], read, { hunk: 0, shown: old }), read);
      const reads = service.runner.calls.slice(from).map((call) => subcommand([...call.arguments])).filter((s) => s === "ls-files" || s === "check-attr" || s === "merge-file" || s === "hash-object" || s === "cat-file");
      expect({ state: response.state, code: response.code, reads }).toEqual({ state: "failed", code: "STALE_SELECTION", reads: [] });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a working edit after the snapshot read refuses the review with STALE_SELECTION: the review re-reads the status of its paths (plan.md D2)", SHELL, () =>
    withService({ name: "t020-status" }, async (service) => {
      const { repo, c } = fixture("status", { "f.txt": BASE }, { "f.txt": C_TEXT });
      const v = await viewOf(service, repo);
      const l = await listingOf(service, v, c);
      const read = await readOk(service, v.repositoryId);
      put(repo, { "f.txt": lines(20, { 5: "c five", 19: "after the snapshot" }) });
      const before = state(repo);
      const response = await review(service, v, await payloadOf(service, v, "history-revert-files", l, ["f.txt"], read), read);
      expect({ state: response.state, code: response.code }).toEqual({ state: "failed", code: "STALE_SELECTION" });
      expect(state(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a token after 60 s gives APPROVAL_EXPIRED and changes nothing", SHELL, () => {
    let elapsed = 0;
    return withService({ name: "t020-expired", approvalClock: () => performance.now() + elapsed }, async (service) => {
      const { repo, c } = fixture("expired", { "f.txt": BASE }, { "f.txt": C_TEXT });
      const v = await viewOf(service, repo);
      const token = await reviewed(service, v, "history-revert-files", c, ["f.txt"]);
      elapsed = APPROVAL_LIFETIME_MS + 1;
      const before = state(repo);
      const response = await run(service, v, token);
      expect(response.code).toBe("APPROVAL_EXPIRED");
      expect(state(repo)).toEqual(before);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "an edit at the before-index checkpoint refuses the index part: nothing changes, and the result names the file", SHELL, () => {
    let hook: ((c: RevertCheckpoint) => void) | null = null;
    return withService({ name: "t020-before-index", revertCheckpoint: (c: RevertCheckpoint) => hook?.(c) }, async (service) => {
      const { repo, c } = fixture("before-index", { "f.txt": BASE, "keep.txt": "k\n" }, { "f.txt": C_TEXT });
      const v = await viewOf(service, repo);
      const token = await reviewed(service, v, "history-revert-files", c, ["f.txt"]);
      const index = entryOf(repo, "f.txt");
      hook = (cp) => {
        if (cp.step === "before-index") put(repo, { "f.txt": lines(20, { 5: "c five", 1: "edit at the checkpoint" }) });
      };
      const response = await run(service, v, token);
      expect({ state: response.state, index: response.result?.index, files: response.result?.files }).toEqual({ state: "failed-with-effects", index: "refused", files: [{ fileId: 0, outcome: "changed-outside" }] });
      expect({ entry: entryOf(repo, "f.txt"), file: readFileSync(join(repo, "f.txt"), "utf8") }).toEqual({ entry: index, file: lines(20, { 5: "c five", 1: "edit at the checkpoint" }) });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "Cancel after the index part keeps it (no undo), and the fresh read gives unstaged-only; a delete that never went out has no code (spec FR-039, FR-040)", SHELL, () => {
    let hook: ((c: RevertCheckpoint) => Promise<void> | void) | null = null;
    let target: Service | null = null;
    return withService({ name: "t020-cancel", revertCheckpoint: (c: RevertCheckpoint) => hook?.(c) }, async (service) => {
      target = service;
      const { repo, c } = fixture("cancel", { "m.txt": BASE, "keep.txt": "k\n" }, { "m.txt": C_TEXT, "a.txt": "added\n" });
      const v = await viewOf(service, repo);
      const token = await reviewed(service, v, "history-reset-files", c, ["m.txt", "a.txt"]);
      hook = async (cp) => {
        if (cp.step === "checkout-index") await target!.cancel(cp.operationId);
      };
      const response = await run(service, v, token);
      expect({ state: response.state, index: response.result?.index, counts: response.result?.counts, files: response.result?.files }).toEqual({
        state: "failed-with-effects",
        index: "published",
        counts: { ...NONE, "unstaged-only": 2 },
        files: [
          { fileId: 0, outcome: "unstaged-only" },
          { fileId: 1, outcome: "unstaged-only" },
        ],
      });
      expect({ a: entryOf(repo, "a.txt"), aFile: existsSync(join(repo, "a.txt")), m: entryOf(repo, "m.txt"), mFile: readFileSync(join(repo, "m.txt"), "utf8") }).toEqual({ a: "absent", aFile: true, m: { mode: "100644", oid: blob(repo, BASE) }, mFile: C_TEXT });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a stale checkout batch blocks the later deletes: the delete path reports unstaged-only with code stale", SHELL, () => {
    let hook: ((c: RevertCheckpoint) => void) | null = null;
    return withService({ name: "t020-stale-delete", revertCheckpoint: (c: RevertCheckpoint) => hook?.(c) }, async (service) => {
      const { repo, c } = fixture("stale-delete", { "m.txt": BASE, "keep.txt": "k\n" }, { "m.txt": C_TEXT, "a.txt": "added\n" });
      const v = await viewOf(service, repo);
      const token = await reviewed(service, v, "history-reset-files", c, ["m.txt", "a.txt"]);
      // An index change after `checkout-index` makes the batch stale (plan.md D5a step 3).
      hook = (cp) => {
        if (cp.step !== "checkout-index") return;
        put(repo, { "m.txt": "outside\n" });
        stage(repo, "m.txt");
        put(repo, { "m.txt": C_TEXT });
      };
      const response = await run(service, v, token);
      expect({ state: response.state, files: response.result?.files }).toEqual({
        state: "failed-with-effects",
        files: [
          { fileId: 0, outcome: "unstaged-only", code: "stale" },
          { fileId: 1, outcome: "changed-outside" },
        ],
      });
      expect({ a: entryOf(repo, "a.txt"), aFile: existsSync(join(repo, "a.txt")), m: entryOf(repo, "m.txt"), mFile: readFileSync(join(repo, "m.txt"), "utf8") }).toEqual({
        a: "absent",
        aFile: true,
        m: { mode: "100644", oid: blob(repo, "outside\n") },
        mFile: C_TEXT,
      });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "Cancel at the before-write checkpoint of the second bytes write: each file holds its old or its new bytes, and the result names each file (spec FR-039, SC-008)", SHELL, () => {
    let hook: ((c: RevertCheckpoint) => Promise<void> | void) | null = null;
    let target: Service | null = null;
    return withService({ name: "t020-cancel-bytes", revertCheckpoint: (c: RevertCheckpoint) => hook?.(c) }, async (service) => {
      target = service;
      const names = ["a.txt", "b.txt", "c.txt"];
      const each = (text: string) => Object.fromEntries(names.map((n) => [n, text]));
      const { repo, c } = fixture("cancel-bytes", { ...each(BASE), "keep.txt": "k\n" }, each(C_TEXT));
      // A far unstaged edit gives each file a `bytes` write (data-model §4).
      const edited = lines(20, { 5: "c five", 19: "edit" });
      const merged = lines(20, { 19: "edit" });
      put(repo, each(edited));
      const v = await viewOf(service, repo);
      const token = await reviewed(service, v, "history-revert-files", c, names);
      let writes = 0;
      hook = async (cp) => {
        if (cp.step === "before-write" && ++writes === 2) await target!.cancel(cp.operationId);
      };
      const from = service.runner.calls.length;
      const response = await run(service, v, token);
      const digest = (path: string) => createHash("sha256").update(readFileSync(join(repo, path))).digest("hex");
      const sha = (text: string) => createHash("sha256").update(text).digest("hex");
      expect({
        // A run without a `checkout` write sends no `checkout-index` (plan.md D5a).
        checkoutIndex: service.runner.calls.slice(from).filter((call) => subcommand([...call.arguments]) === "checkout-index").length,
        writes,
        digests: Object.fromEntries(names.map((n) => [n, digest(n)])),
        entries: names.map((n) => entryOf(repo, n)),
        state: response.state,
        code: response.code,
        index: response.result?.index,
        counts: response.result?.counts,
        files: response.result?.files,
      }).toEqual({
        checkoutIndex: 0,
        writes: 2,
        digests: { "a.txt": sha(merged), "b.txt": sha(edited), "c.txt": sha(edited) },
        entries: names.map(() => ({ mode: "100644", oid: blob(repo, BASE) })),
        state: "failed-with-effects",
        code: "FAILED_WITH_EFFECTS",
        index: "published",
        counts: { ...NONE, reverted: 1, "unstaged-only": 2 },
        files: [
          { fileId: 1, outcome: "unstaged-only" },
          { fileId: 2, outcome: "unstaged-only" },
        ],
      });
    });
  }, TIMEOUT_MS);

  // T048 finding 1 (spec SC-008, data-model §9): a failed write of the rename's written path keeps its delete path, so one copy of the file stays.
  // A rename row plans a `checkout` write and a delete, never a `bytes` write (`mergeRow` refuses `unstaged-changes`, `resetPath` plans `checkout`).
  for (const [action, written, kept] of [
    ["history-revert-files", "old.txt", "new.txt"],
    ["history-reset-files", "old.txt", "new.txt"],
    ["history-cherry-pick-files", "new.txt", "old.txt"],
  ] as const)
    for (const failure of ["stale", "error"] as const)
      caseTest(TASK, `${action}: a ${failure} write of the rename's ${written} keeps ${kept} (spec SC-008)`, SHELL, () => {
        let hook: ((c: RevertCheckpoint) => void) | null = null;
        return withService({ name: "t048-rename", revertCheckpoint: (c: RevertCheckpoint) => hook?.(c) }, async (service) => {
          const before = { "old.txt": lines(12), "keep.txt": "k\n" };
          const change = { "old.txt": null, "new.txt": lines(12, { 3: "c three" }) };
          let repo: string;
          let c: string;
          if (action === "history-cherry-pick-files") {
            repo = init("rename-race");
            commit(repo, before, "P");
            g(repo, ["checkout", "-q", "-b", "side"]);
            c = commit(repo, change, "C");
            g(repo, ["checkout", "-q", "main"]);
          } else ({ repo, c } = fixture("rename-race", before, change));
          const v = await viewOf(service, repo);
          const token = await reviewed(service, v, action, c, ["new.txt"]);
          const digest = (path: string) => createHash("sha256").update(readFileSync(join(repo, path))).digest("hex");
          const keptBefore = digest(kept);
          // `stale`: another program creates the written path before its write. `error`: the shell double replies a failed write.
          if (failure === "stale")
            hook = (cp) => {
              if (cp.step === "before-write" && Buffer.from(cp.path, "base64").toString() === written) put(repo, { [written]: "outside\n" });
            };
          else service.runner.inject.workingReply = (request) => (request.path === join(repo, written) ? { result: "error", code: "sharing-violation" } : undefined);
          try {
            const response = await run(service, v, token);
            expect({
              state: response.state,
              reverted: response.result?.counts?.reverted,
              kept: existsSync(join(repo, kept)) && digest(kept),
              written: existsSync(join(repo, written)) ? readFileSync(join(repo, written), "utf8") : "absent",
              files: response.result?.files,
            }).toEqual({
              state: "failed-with-effects",
              reverted: 0,
              kept: keptBefore,
              written: failure === "stale" ? "outside\n" : "absent",
              // Data-model §9: the file folds to the outcome of the failed write, with the code of its own reply.
              files: failure === "stale" ? [{ fileId: 0, outcome: "changed-outside" }] : [{ fileId: 0, outcome: "unstaged-only", code: "error", reason: "sharing-violation" }],
            });
          } finally {
            service.runner.inject.workingReply = null;
          }
        });
      }, TIMEOUT_MS);
});
