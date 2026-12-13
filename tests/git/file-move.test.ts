// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 013 T030, T031, T033, T034 (SC-008): the review and the run of `rename-file` and `stop-tracking` (plan.md D8, D9; data-model §7, §9).
// Each refusal leaves the index digest and every working byte unchanged (`refusedMove` checks it). A refusal is asserted by its code and reason, never by a text.
// Oracles: Git's `mv` and `rm --cached` on a copy give the index entries (`ls-files --stage -z`) and the working files.

import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { RunnerRefusal } from "../../src/git-service/git-runner";
import { PROFILE_TEXTS } from "../../src/git-service/hunk-publish";
import { LOCKED_REMEDY } from "../../src/git-service/index-lock";
import type { RevertCheckpoint } from "../../src/git-service/workbench-review";
import { printOrigin } from "../origin";
import { HOST_SCRIPT } from "./bun-runner";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { writeIndex } from "./fixtures";
import { workingFileDigests } from "./git-oracle";
import { b64, blob, commit, entryOf, g, gitPathOf, idOf, init, listingOf, oracle, put, readOk, refusal, review, run, stage, state, text, TIMEOUT_MS, viewOf, visible, type Listed, type Viewed } from "./history-revert-harness";
import { subcommand, withService } from "./hunk-harness";
import { caseTest, type Capability, type Service } from "./service-harness";
import type { HeldFile } from "./win32";

// 001 T424: the host module loads only through `HOST_SCRIPT`, so this shared file stays portable.
const { holdFile, readIdentity } = require(HOST_SCRIPT) as typeof import("./win32");

for (const module of ["session", "workbench-review", "revert", "multi-publish"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const SHELL: Capability[] = ["shell-double"];
// The shell double renames and publishes the index only for a Windows repository (`fileMove`, `indexPublish`).
const WINDOWS: Capability[] = [...SHELL, "windows-path-rules"];
const BASE = { "f.txt": "f\n", "g.txt": "g\n", "d/x.txt": "x\n", "sub/keep.txt": "k\n" };
// FILE_SHARE_READ: a reader that denies write and delete sharing to every other open.
const SHARE_READ = 0x1;
const SHARE_READ_WRITE = 0x3;

type Payload = (l: Listed) => Record<string, unknown>;
const rename = (path: string, to: string | Uint8Array): Payload => (l) => ({ action: "rename-file", changesId: l.changesId, fileId: idOf(l, path), to: b64(to) });
const stopTracking = (path: string): Payload => (l) => ({ action: "stop-tracking", changesId: l.changesId, fileId: idOf(l, path) });
const unavailableOf = (reason: string) => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason } });
const unchanged = (action: string, extra: Record<string, unknown> = {}) => ({ state: "failed", code: "GIT_FAILED", result: { action, outcome: "unchanged", ...extra } });
// The tail collector keeps the line feed of Git's last line.
const TAIL = "fatal: injected update-index failure\n";
const HOOK = { state: "failed", code: "UNSUPPORTED_HUNK_PROFILE", result: { reason: "index-change-hook", remedy: { text: PROFILE_TEXTS["index-change-hook"] } } };

// One commit that holds every path of `files`. Its listing has one row per path.
function fixture(name: string, files: Record<string, string> = BASE, config: [string, string][] = []): { repo: string; c: string } {
  const repo = init(`f013-${name}`, config);
  return { repo, c: commit(repo, files, "C") };
}

async function listed(service: Service, repo: string, c: string): Promise<{ v: Viewed; l: Listed }> {
  const v = await viewOf(service, repo);
  return { v, l: await listingOf(service, v, c) };
}

// One review that must refuse. The index digest and every working byte stay. A refusal writes nothing, so `shown` can serve several reviews.
async function refusedMove(service: Service, repo: string, c: string, payload: Payload, shown?: { v: Viewed; l: Listed }) {
  const before = state(repo);
  const { v, l } = shown ?? (await listed(service, repo, c));
  const response = await review(service, v, payload(l));
  expect(state(repo)).toEqual(before);
  return refusal(response);
}

// One review that must succeed, and its run.
async function act(service: Service, repo: string, c: string, payload: Payload) {
  const { v, l } = await listed(service, repo, c);
  const reviewed = await review(service, v, payload(l));
  expect({ state: reviewed.state, code: reviewed.code }).toEqual({ state: "succeeded", code: undefined });
  return { plan: reviewed.result!.plan, ran: await run(service, v, reviewed.result!.workbenchToken) };
}

function hook(repo: string): string {
  const marker = join(fixtureDir(`f013-marker-${crypto.randomUUID().slice(0, 8)}`), "marker");
  const hooks = gitPathOf(repo, "hooks");
  mkdirSync(hooks, { recursive: true });
  writeFileSync(join(hooks, "post-index-change"), `#!/bin/sh\necho hook > '${marker.replaceAll("\\", "/")}'\n`);
  chmodSync(join(hooks, "post-index-change"), 0o755);
  return marker;
}

// The runner calls after `from` whose argv item or stdin record is `name`.
const named = (service: Service, name: string, from: number) =>
  service.runner.calls.slice(from).filter((call) => call.arguments.includes(name) || (call.input !== undefined && Buffer.from(call.input).toString("utf8").split(/[\0\n]/).includes(name))).length;
const moves = (service: Service, from = 0) => service.runner.frames.slice(from).filter((f) => f.type === "fileMove");
const updateIndex = (call: { arguments: readonly string[] }) => subcommand(call.arguments) === "update-index";

test("the tests load file-move.ts from this checkout", () => {
  printOrigin("../../src/git-service/file-move.ts", import.meta.dir);
});

describe("rename-file review refusals (plan.md D8, spec FR-037, FR-038)", () => {
  caseTest("T030", "untracked, link, submodule, index-flag, and absent refuse, and nothing changes", SHELL, () =>
    withService({ name: "t030-source" }, async (service) => {
      const untracked = fixture("untracked");
      g(untracked.repo, ["rm", "-q", "--cached", "--", "f.txt"]);
      expect(await refusedMove(service, untracked.repo, untracked.c, rename("f.txt", "n.txt"))).toEqual(unavailableOf("untracked"));

      // A link and a gitlink entry of the commit stay in the index. Their working names do not exist.
      const repo = init("f013-modes");
      const head = commit(repo, { "f.txt": "f\n" }, "P");
      g(repo, ["update-index", "--add", "--cacheinfo", `120000,${blob(repo, "f.txt")},l.txt`]);
      g(repo, ["update-index", "--add", "--cacheinfo", `160000,${head},sm`]);
      g(repo, ["commit", "-q", "--no-verify", "-m", "C"]);
      const c = text(repo, ["rev-parse", "HEAD"]).trim();
      expect(await refusedMove(service, repo, c, rename("l.txt", "n.txt"))).toEqual(unavailableOf("link"));
      expect(await refusedMove(service, repo, c, rename("sm", "n"))).toEqual(unavailableOf("submodule"));

      const flags = fixture("flags");
      g(flags.repo, ["update-index", "--assume-unchanged", "--", "f.txt"]);
      expect(await refusedMove(service, flags.repo, flags.c, rename("f.txt", "n.txt"))).toEqual(unavailableOf("index-flag"));
      g(flags.repo, ["update-index", "--skip-worktree", "--", "g.txt"]);
      expect(await refusedMove(service, flags.repo, flags.c, rename("g.txt", "n.txt"))).toEqual(unavailableOf("index-flag"));
      // Intent-to-add in both status forms: `DA` for a path that HEAD holds, `.A` for a path that HEAD lacks.
      const ita = fixture("intent", { ...BASE, "n/y.txt": "y\n" });
      commit(ita.repo, { "n/y.txt": null }, "drop");
      writeFileSync(join(ita.repo, "n", "y.txt"), "y\n");
      g(ita.repo, ["add", "-N", "--", "n/y.txt"]);
      g(ita.repo, ["rm", "-q", "--cached", "--", "d/x.txt"]);
      g(ita.repo, ["add", "-N", "--", "d/x.txt"]);
      for (const path of ["d/x.txt", "n/y.txt"]) expect({ path, ...(await refusedMove(service, ita.repo, ita.c, rename(path, "n.txt"))) }).toEqual({ path, ...unavailableOf("index-flag") });

      const absent = fixture("absent");
      rmSync(join(absent.repo, "f.txt"));
      expect(await refusedMove(service, absent.repo, absent.c, rename("f.txt", "n.txt"))).toEqual(unavailableOf("absent"));
    }),
    TIMEOUT_MS,
  );

  caseTest("T030", "an unfinished merge refuses OPERATION_IN_PROGRESS, and unmerged entries refuse CONFLICTED", SHELL, () =>
    withService({ name: "t030-merge" }, async (service) => {
      const { repo, c } = fixture("merge", { ...BASE, "u.txt": "u\n" });
      g(repo, ["checkout", "-q", "-b", "side"]);
      commit(repo, { "u.txt": "side\n" });
      g(repo, ["checkout", "-q", "main"]);
      commit(repo, { "u.txt": "main\n" });
      g(repo, ["merge", "-q", "--no-commit", "--no-ff", "side"], undefined, [1]);
      expect(await refusedMove(service, repo, c, rename("f.txt", "n.txt"))).toEqual({ state: "failed", code: "OPERATION_IN_PROGRESS", result: undefined });
      rmSync(gitPathOf(repo, "MERGE_HEAD"));
      expect(await refusedMove(service, repo, c, rename("f.txt", "n.txt"))).toEqual({ state: "failed", code: "CONFLICTED", result: { unmerged: 1 } });
    }),
    TIMEOUT_MS,
  );

  caseTest("T030", "same-path, target-tracked, target-folder, and target-exists refuse, and nothing changes", SHELL, () =>
    withService({ name: "t030-target" }, async (service) => {
      const { repo, c } = fixture("target");
      writeFileSync(join(repo, "new.txt"), "untracked\n");
      mkdirSync(join(repo, "empty"));
      const cases: [string, string][] = [
        ["f.txt", "same-path"],
        ["g.txt", "target-tracked"],
        ["d", "target-tracked"],
        ["d/x.txt", "target-tracked"],
        ["g.txt/y.txt", "target-folder"],
        ["nodir/y.txt", "target-folder"],
        ["new.txt", "target-exists"],
        ["empty", "target-exists"],
      ];
      const shown = await listed(service, repo, c);
      for (const [to, reason] of cases) expect({ to, ...(await refusedMove(service, repo, c, rename("f.txt", to), shown)) }).toEqual({ to, ...unavailableOf(reason) });
    }),
    TIMEOUT_MS,
  );

  // Contract Δ8: the payload schema refuses a `to` that is not strict UTF-8 before the service reads it (data-model §8 names `path` for it).
  caseTest("T030", "a target that is not strict UTF-8 breaks the payload schema before any Git process", SHELL, () =>
    withService({ name: "t030-utf8" }, async (service) => {
      const { repo, c } = fixture("utf8");
      const { v, l } = await listed(service, repo, c);
      const read = await readOk(service, v.repositoryId);
      const before = state(repo);
      const from = service.runner.calls.length;
      const response = await review(service, v, rename("f.txt", Uint8Array.of(0x6e, 0xff, 0x2e, 0x74))(l), read);
      expect({ ...refusal(response), calls: service.runner.calls.length - from }).toEqual({ state: "rejected", code: "INVALID_REQUEST", result: undefined, calls: 0 });
      expect(state(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  caseTest("T030", "a reserved or invalid Windows name refuses target-name, and a letter-case variant of the source refuses case-only", WINDOWS, () =>
    withService({ name: "t030-names" }, async (service) => {
      const { repo, c } = fixture("names");
      const shown = await listed(service, repo, c);
      for (const to of ["CON.txt", "d/aux", String.raw`a\b.txt`, "c:x.txt", "trailing.", "d//x.txt"]) expect({ to, ...(await refusedMove(service, repo, c, rename("f.txt", to), shown)) }).toEqual({ to, ...unavailableOf("target-name") });
      expect(await refusedMove(service, repo, c, rename("f.txt", "F.TXT"), shown)).toEqual(unavailableOf("case-only"));
      expect(await refusedMove(service, repo, c, rename("f.txt", "F.txt"), shown)).toEqual(unavailableOf("case-only"));
    }),
    TIMEOUT_MS,
  );

  caseTest("T030", "the 008 index-change hook refuses both actions, and the hook never runs", SHELL, () =>
    withService({ name: "t030-hook" }, async (service) => {
      const { repo, c } = fixture("hook");
      const marker = hook(repo);
      expect(await refusedMove(service, repo, c, rename("f.txt", "n.txt"))).toEqual(HOOK);
      expect(await refusedMove(service, repo, c, stopTracking("f.txt"))).toEqual(HOOK);
      expect(existsSync(marker)).toBe(false);
    }),
    TIMEOUT_MS,
  );
});

describe("rename-file run (plan.md D8, spec FR-039, FR-040)", () => {
  caseTest("T030", "a file with staged and unstaged changes moves: the index entry keeps its mode and object, the working SHA-256 stays, and the result equals git mv on a copy", WINDOWS, () =>
    withService({ name: "t030-move" }, async (service) => {
      const { repo, c } = fixture("move");
      put(repo, { "f.txt": "staged\n" });
      stage(repo, "f.txt");
      put(repo, { "f.txt": "unstaged\n" });
      const entry = entryOf(repo, "f.txt");
      const digest = workingFileDigests(repo)["f.txt"];
      const identity = readIdentity(join(repo, "f.txt"));
      const expected = oracle(repo, ["mv", "--", "f.txt", "d/f2.txt"]);
      const from = service.runner.frames.length;
      const { plan, ran } = await act(service, repo, c, rename("f.txt", "d/f2.txt"));
      expect({ plan, ...refusal(ran) }).toEqual({ plan: { from: b64("f.txt"), to: b64("d/f2.txt") }, state: "succeeded", code: undefined, result: { action: "rename-file", outcome: "renamed" } });
      expect({ entry: entryOf(repo, "d/f2.txt"), old: entryOf(repo, "f.txt"), digest: workingFileDigests(repo)["d/f2.txt"], identity: readIdentity(join(repo, "d", "f2.txt")) }).toEqual({ entry, old: "absent", digest, identity });
      expect(visible(repo)).toEqual(expected);
      // The shell double renamed the handle with the identity that the review bound.
      expect(moves(service, from).map((f) => ({ from: String(f.from).endsWith(`${sep}f.txt`), to: String(f.to).endsWith(join(sep, "d", "f2.txt")), identity: f.identity }))).toEqual([{ from: true, to: true, identity }]);
    }),
    TIMEOUT_MS,
  );

  // `update-index --index-info` skips a path that `verify_path` refuses and exits 0 (004 research R3; probe of 2026-11-29 in research.md R8).
  // The candidate entry compare of `prepareFiles` refuses the candidate, so nothing is published. Only a nonzero exit carries an output tail.
  caseTest("T030", "a .git/x target and the protectNTFS target sub/git~1 pass the review; the run gives GIT_FAILED without a tail, publishes nothing, and never refuses path", WINDOWS, () =>
    withService({ name: "t030-dotgit" }, async (service) => {
      const { repo, c } = fixture("dotgit");
      for (const to of [".git/x", "sub/git~1"]) {
        const before = state(repo);
        const entry = entryOf(repo, "f.txt");
        const calls = service.runner.calls.length;
        const publishes = service.runner.indexPublishes.length;
        const frames = service.runner.frames.length;
        const { ran } = await act(service, repo, c, rename("f.txt", to));
        expect({
          to,
          ...refusal(ran),
          updateIndex: service.runner.calls.slice(calls).filter(updateIndex).length,
          published: service.runner.indexPublishes.slice(publishes).filter((p) => "result" in p.reply && p.reply.result === "published").length,
          moves: moves(service, frames).length,
          entry: entryOf(repo, "f.txt"),
        }).toEqual({ to, ...unchanged("rename-file"), updateIndex: 1, published: 0, moves: 0, entry });
        // The raw index digest, the index entries, and every working SHA-256.
        expect(state(repo)).toEqual(before);
      }
    }),
    TIMEOUT_MS,
  );

  caseTest("T030", "an update-index exit other than 0 gives GIT_FAILED with the output tail, and nothing is published", WINDOWS, () =>
    withService({ name: "t030-update-index" }, async (service) => {
      const { repo, c } = fixture("update-index");
      const before = state(repo);
      service.runner.inject.stderr = (call) => (updateIndex(call) ? Buffer.from(TAIL) : undefined);
      service.runner.inject.exit = (call) => (updateIndex(call) ? 128 : undefined);
      try {
        const { ran } = await act(service, repo, c, rename("f.txt", "n.txt"));
        expect(refusal(ran)).toEqual(unchanged("rename-file", { outputTail: TAIL }));
      } finally {
        service.runner.inject.stderr = undefined;
        service.runner.inject.exit = undefined;
      }
      expect(state(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  caseTest("T030", "a publish fault (a reader without delete sharing holds the index) publishes nothing, and the index digest and every working byte stay", WINDOWS, async () => {
    let held: HeldFile | null = null;
    let index = "";
    const checkpoint = (k: RevertCheckpoint) => {
      if (k.step === "before-index") held = holdFile(index, SHARE_READ_WRITE);
    };
    await withService({ name: "t030-publish-fault", revertCheckpoint: checkpoint }, async (service) => {
      const { repo, c } = fixture("publish-fault");
      index = gitPathOf(repo, "index");
      const before = state(repo);
      try {
        const { ran } = await act(service, repo, c, rename("f.txt", "n.txt"));
        expect({ probe: (held as HeldFile | null)?.probe, ...refusal(ran), moves: moves(service).length }).toEqual({ probe: "EPERM", ...unchanged("rename-file"), moves: 0 });
      } finally {
        (held as HeldFile | null)?.close();
      }
      expect(state(repo)).toEqual(before);
    });
  }, TIMEOUT_MS);

  caseTest("T030", "a fileMove refusal or failure after the publication gives index-only with its reason or HRESULT; the index moved, and the working file stayed", WINDOWS, () =>
    withService({ name: "t030-index-only" }, async (service) => {
      const replies: [Record<string, unknown>, Record<string, unknown>][] = [
        [{ result: "refused", reason: "target-exists" }, { reason: "target-exists" }],
        [{ result: "refused", reason: "identity" }, { reason: "identity" }],
        [{ result: "failed", hresult: 0x8007_0005 }, { hresult: 0x8007_0005 }],
      ];
      for (const [reply, value] of replies) {
        const { repo, c } = fixture("index-only");
        const entry = entryOf(repo, "f.txt");
        const files = workingFileDigests(repo);
        service.runner.inject.fileMove = () => reply as never;
        try {
          const { ran } = await act(service, repo, c, rename("f.txt", "n.txt"));
          expect(refusal(ran)).toEqual({ state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", result: { action: "rename-file", outcome: "index-only", ...value } });
        } finally {
          service.runner.inject.fileMove = null;
        }
        expect({ old: entryOf(repo, "f.txt"), moved: entryOf(repo, "n.txt"), files: workingFileDigests(repo) }).toEqual({ old: "absent", moved: entry, files });
      }
    }),
    TIMEOUT_MS,
  );

  // T074 early review M1: the walk deadline frame, a WSL run without a record, and INVALID_REQUEST reach the run as a generic shell refusal.
  caseTest("T088", "a generic fileMove refusal after the publication gives index-only with its 001 code; the index moved, and the working file stayed", WINDOWS, () =>
    withService({ name: "t088-index-only-code" }, async (service) => {
      for (const code of ["UNKNOWN_TARGET", "INVALID_REQUEST"] as const) {
        const { repo, c } = fixture("index-only-code");
        const entry = entryOf(repo, "f.txt");
        const files = workingFileDigests(repo);
        service.runner.inject.fileMove = () => {
          throw new RunnerRefusal(code, "injected generic refusal");
        };
        try {
          const { ran } = await act(service, repo, c, rename("f.txt", "n.txt"));
          expect({ injected: code, ...refusal(ran) }).toEqual({ injected: code, state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", result: { action: "rename-file", outcome: "index-only", code } });
        } finally {
          service.runner.inject.fileMove = null;
        }
        expect({ old: entryOf(repo, "f.txt"), moved: entryOf(repo, "n.txt"), files: workingFileDigests(repo) }).toEqual({ old: "absent", moved: entry, files });
      }
    }),
    TIMEOUT_MS,
  );

  caseTest("T030", "a change of the working file between the review and the run refuses STALE_REVIEW, and nothing changes", WINDOWS, () =>
    withService({ name: "t030-race" }, async (service) => {
      const { repo, c } = fixture("race");
      const { v, l } = await listed(service, repo, c);
      const reviewed = await review(service, v, rename("f.txt", "n.txt")(l));
      expect(reviewed.state).toBe("succeeded");
      writeFileSync(join(repo, "f.txt"), "changed\n");
      const before = state(repo);
      const ran = await run(service, v, reviewed.result!.workbenchToken);
      expect({ ...refusal(ran), moves: moves(service).length }).toEqual({ state: "failed", code: "STALE_REVIEW", result: undefined, moves: 0 });
      expect(state(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );
});

describe("stop-tracking (plan.md D9, spec FR-041, FR-042)", () => {
  // A reader without write and delete sharing holds the working file across the review and the run, so no open for write can succeed.
  caseTest("T031", "an entry equal to HEAD leaves the index, as git rm --cached on a copy, and the working file is never opened for write", WINDOWS, () =>
    withService({ name: "t031-stop" }, async (service) => {
      for (const unstaged of [false, true]) {
        const { repo, c } = fixture(unstaged ? "stop-unstaged" : "stop");
        if (unstaged) put(repo, { "f.txt": "unstaged\n" });
        const digest = workingFileDigests(repo)["f.txt"];
        const expected = oracle(repo, ["rm", "-q", "--cached", "--", "f.txt"]);
        const held = holdFile(join(repo, "f.txt"), SHARE_READ);
        try {
          const { plan, ran } = await act(service, repo, c, stopTracking("f.txt"));
          expect({ unstaged, probe: held.probe, plan, ...refusal(ran) }).toEqual({ unstaged, probe: "EPERM", plan: { path: b64("f.txt") }, state: "succeeded", code: undefined, result: { action: "stop-tracking", outcome: "untracked" } });
        } finally {
          held.close();
        }
        expect({ unstaged, entry: entryOf(repo, "f.txt"), digest: workingFileDigests(repo)["f.txt"], visible: visible(repo) }).toEqual({ unstaged, entry: "absent", digest, visible: expected });
      }
    }),
    TIMEOUT_MS,
  );

  caseTest("T031", "staged, untracked, submodule, index-flag, and unborn refuse, and nothing changes", SHELL, () =>
    withService({ name: "t031-refusals" }, async (service) => {
      const staged = fixture("stop-staged");
      put(staged.repo, { "f.txt": "staged\n" });
      stage(staged.repo, "f.txt");
      expect(await refusedMove(service, staged.repo, staged.c, stopTracking("f.txt"))).toEqual(unavailableOf("staged"));

      const untracked = fixture("stop-untracked");
      g(untracked.repo, ["rm", "-q", "--cached", "--", "f.txt"]);
      expect(await refusedMove(service, untracked.repo, untracked.c, stopTracking("f.txt"))).toEqual(unavailableOf("untracked"));

      const repo = init("f013-stop-gitlink");
      const head = commit(repo, { "f.txt": "f\n" }, "P");
      g(repo, ["update-index", "--add", "--cacheinfo", `160000,${head},sm`]);
      g(repo, ["commit", "-q", "--no-verify", "-m", "C"]);
      expect(await refusedMove(service, repo, text(repo, ["rev-parse", "HEAD"]).trim(), stopTracking("sm"))).toEqual(unavailableOf("submodule"));

      // `DA`: intent-to-add for a path that HEAD holds. The native route reads the flag from the index bytes, and the snapshot reads it from X = `D` (T082).
      const da = fixture("stop-da");
      g(da.repo, ["rm", "-q", "--cached", "--", "f.txt"]);
      g(da.repo, ["add", "-N", "--", "f.txt"]);
      expect(await refusedMove(service, da.repo, da.c, stopTracking("f.txt"))).toEqual(unavailableOf("index-flag"));
      const records = (await readOk(service, (await service.register(da.repo)).repositoryId)).entries.filter((e) => e.pathBytes === b64("f.txt"));
      expect({ records: records.length > 0, x: [...new Set(records.map((e) => e.xy?.[0]))], flag: records.some((e) => e.flags.intentToAdd) }).toEqual({ records: true, x: ["D"], flag: true });

      const flags = fixture("stop-flags");
      g(flags.repo, ["update-index", "--assume-unchanged", "--", "f.txt"]);
      expect(await refusedMove(service, flags.repo, flags.c, stopTracking("f.txt"))).toEqual(unavailableOf("index-flag"));
      g(flags.repo, ["update-index", "--skip-worktree", "--", "g.txt"]);
      expect(await refusedMove(service, flags.repo, flags.c, stopTracking("g.txt"))).toEqual(unavailableOf("index-flag"));
      const ita = fixture("stop-intent", { ...BASE, "n/y.txt": "y\n" });
      commit(ita.repo, { "n/y.txt": null }, "drop");
      writeFileSync(join(ita.repo, "n", "y.txt"), "y\n");
      g(ita.repo, ["add", "-N", "--", "n/y.txt"]);
      expect(await refusedMove(service, ita.repo, ita.c, stopTracking("n/y.txt"))).toEqual(unavailableOf("index-flag"));

      // HEAD names a branch without a commit. The commit stays on `main`, so the History listing still has its rows.
      const unborn = fixture("stop-unborn");
      g(unborn.repo, ["symbolic-ref", "HEAD", "refs/heads/unborn"]);
      expect(await refusedMove(service, unborn.repo, unborn.c, stopTracking("f.txt"))).toEqual(unavailableOf("unborn"));
    }),
    TIMEOUT_MS,
  );

  caseTest("T031", "unmerged entries, an unfinished merge, and the index lock refuse, and nothing changes", SHELL, () =>
    withService({ name: "t031-state" }, async (service) => {
      const { repo, c } = fixture("stop-merge", { ...BASE, "u.txt": "u\n" });
      g(repo, ["checkout", "-q", "-b", "side"]);
      commit(repo, { "u.txt": "side\n" });
      g(repo, ["checkout", "-q", "main"]);
      commit(repo, { "u.txt": "main\n" });
      g(repo, ["merge", "-q", "--no-commit", "--no-ff", "side"], undefined, [1]);
      expect(await refusedMove(service, repo, c, stopTracking("f.txt"))).toEqual({ state: "failed", code: "OPERATION_IN_PROGRESS", result: undefined });
      rmSync(gitPathOf(repo, "MERGE_HEAD"));
      expect(await refusedMove(service, repo, c, stopTracking("f.txt"))).toEqual({ state: "failed", code: "CONFLICTED", result: { unmerged: 1 } });

      const locked = fixture("stop-lock");
      const lock = gitPathOf(locked.repo, "index.lock");
      writeFileSync(lock, "");
      const response = await refusedMove(service, locked.repo, locked.c, stopTracking("f.txt"));
      expect(response).toEqual({ state: "failed", code: "LOCKED", result: { path: expect.stringMatching(/index\.lock$/), remedy: { text: LOCKED_REMEDY } } });
      expect(existsSync(lock)).toBe(true);
    }),
    TIMEOUT_MS,
  );

  caseTest("T031", "an update-index exit other than 0 gives GIT_FAILED with the output tail, and nothing is published", SHELL, () =>
    withService({ name: "t031-update-index" }, async (service) => {
      const { repo, c } = fixture("stop-update-index");
      const before = state(repo);
      service.runner.inject.stderr = (call) => (updateIndex(call) ? Buffer.from(TAIL) : undefined);
      service.runner.inject.exit = (call) => (updateIndex(call) ? 128 : undefined);
      try {
        const { ran } = await act(service, repo, c, stopTracking("f.txt"));
        expect(refusal(ran)).toEqual(unchanged("stop-tracking", { outputTail: TAIL }));
      } finally {
        service.runner.inject.stderr = undefined;
        service.runner.inject.exit = undefined;
      }
      expect(state(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  caseTest("T031", "a staged change between the review and the run refuses STALE_REVIEW, and nothing changes", SHELL, () =>
    withService({ name: "t031-race" }, async (service) => {
      const { repo, c } = fixture("stop-race");
      const { v, l } = await listed(service, repo, c);
      const reviewed = await review(service, v, stopTracking("f.txt")(l));
      expect(reviewed.state).toBe("succeeded");
      put(repo, { "f.txt": "staged\n" });
      stage(repo, "f.txt");
      const before = state(repo);
      const ran = await run(service, v, reviewed.result!.workbenchToken);
      expect(refusal(ran)).toEqual({ state: "failed", code: "STALE_REVIEW", result: undefined });
      expect(state(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );
});

// 012 research R8 and 005 contract Δ3 "Windows path names": the row path takes the `namesOf` check before any Git process.
describe("crafted row names (T033, T034)", () => {
  caseTest("T033", "a History row and index entry named sub\\b refuses path for rename-file and stop-tracking, and no Git process, file fact, or fileMove takes the name", WINDOWS, () =>
    withService({ name: "t033-crafted" }, async (service) => {
      const name = String.raw`sub\b`;
      const repo = init("f013-crafted");
      const p = commit(repo, { "f.txt": "f\n" }, "P");
      const fBlob = text(repo, ["rev-parse", `${p}:f.txt`]).trim();
      const bBlob = blob(repo, "crafted\n");
      const tree = g(repo, ["mktree", "-z"], `100644 blob ${fBlob}\tf.txt\x00100644 blob ${bBlob}\t${name}\x00`).toString("utf8").trim();
      const c = g(repo, ["commit-tree", tree, "-p", p, "-m", "c"]).toString("utf8").trim();
      g(repo, ["update-ref", "refs/heads/names", c]);
      // Repository content picks index names, so the case writes the index directly (004 T181, `writeIndex`).
      writeIndex(join(repo, ".git", "index"), [{ name: "f.txt", oid: fBlob }, { name, oid: bBlob }]);
      const { v, l } = await listed(service, repo, c);
      const read = await readOk(service, v.repositoryId);
      const before = state(repo);
      const calls = service.runner.calls.length;
      const facts = service.runner.fileFactCalls.length;
      const frames = service.runner.frames.length;
      const results = {
        rename: refusal(await review(service, v, rename(name, "n.txt")(l), read)),
        stop: refusal(await review(service, v, stopTracking(name)(l), read)),
      };
      const factNames = service.runner.fileFactCalls.slice(facts).flatMap((call) => call.files.map((f) => f.path.join("/")));
      expect({ ...results, git: named(service, name, calls), facts: factNames.filter((n) => n.includes("\\")).length, moves: moves(service, frames).length }).toEqual({
        rename: unavailableOf("path"),
        stop: unavailableOf("path"),
        git: 0,
        facts: 0,
        moves: 0,
      });
      expect(state(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );
});

// Spec FR-061, 015 plan.md D5 and O-7: a stash entry listing is no target of a change to the index or the working tree.
describe("stash entry listings (T099)", () => {
  caseTest("T099", "rename-file and stop-tracking refuse a stash entry listing with UNKNOWN_TARGET, and nothing changes", SHELL, () =>
    withService({ name: "t099-stash" }, async (service) => {
      const { repo, c } = fixture("stash-listing");
      writeFileSync(join(repo, "f.txt"), "stashed\n");
      g(repo, ["stash", "push", "-q", "-m", "entry"]);
      const w = text(repo, ["rev-parse", "refs/stash"]).trim();
      const { v, l } = await listed(service, repo, c);
      const read = await readOk(service, v.repositoryId);

      // The same payloads on a History listing pass the review.
      for (const payload of [rename("f.txt", "n.txt"), stopTracking("f.txt")]) expect(refusal(await review(service, v, payload(l), read))).toEqual({ state: "succeeded", code: undefined, result: expect.anything() });

      const target = { repositoryId: v.repositoryId, repositoryGeneration: read.generation };
      const listedStashes = await service.request<{ views: { working: string } }>("readStashes", {}, target);
      expect({ state: listedStashes.state, code: listedStashes.code }).toEqual({ state: "succeeded", code: undefined });
      const stash = await service.request<Listed>("readCommitChanges", { viewId: listedStashes.result!.views.working, oid: w, parent: 0 }, target);
      expect({ state: stash.state, code: stash.code }).toEqual({ state: "succeeded", code: undefined });

      const before = state(repo);
      const results = {
        rename: refusal(await review(service, v, rename("f.txt", "n.txt")(stash.result!), read)),
        stop: refusal(await review(service, v, stopTracking("f.txt")(stash.result!), read)),
      };
      const refused = { state: "failed", code: "UNKNOWN_TARGET", result: undefined };
      expect(results).toEqual({ rename: refused, stop: refused });
      expect(state(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );
});
