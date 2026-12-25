// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T017: Remove leftovers after a failed Add (spec FR-019, plan.md D7, contract Δ6, research.md R8).
// The shell double moves each recycled item into its own folder, so no test touches the Windows Recycle Bin.

import { describe, expect } from "bun:test";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ReviewWorkbenchResult } from "../../src/contracts/envelope";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { reuseFixtures } from "./fixture-template";
import { until } from "./hunk-harness";
import { reviewSubmodules } from "./submodule-harness";
import { caseTest } from "./service-harness";
import { bytesBelow, g, localConfig, outcome, review, reviewed, run, stepsOf, subDir, SUCCEEDED, withWorld, world } from "./submodule-manage-harness";
import {
  TASK,
  SHELL,
  TIMEOUT_MS,
  NEW,
  LINKS,
  type AddRun,
  type LeftoversRun,
  type LeftoversPlan,
  folderOf,
  storedOf,
  leftoversOf,
  deletes,
  count,
  UNKNOWN,
  STALE,
  sourceWith,
  replaceWithCopy,
  failedAdd,
} from "./submodule-leftovers-harness";

printOrigin("../../src/git-service/submodule-manage.ts", import.meta.dir);
printOrigin("../../src/git-service/file-delete.ts", import.meta.dir);
useFixtureRoot();
reuseFixtures();

describe("T017 the leftovers of a failed add", () => {
  caseTest(TASK, "both folders go through the Recycle Bin mode, and nothing else changes", SHELL, async () => {
    const w = world("f025-left");
    // One request holds at most 64 entries, so this submodule needs more than one request.
    const url = sourceWith(w, 70);
    await withWorld(w, "f025-left", async (service, r) => {
      const { token } = await failedAdd(w, service, r, w.sup.dir, url);
      const files = { folder: count(folderOf(w.sup.dir)), stored: count(storedOf(w)) };
      const before = { core: bytesBelow(subDir(w)), stored: bytesBelow(join(w.sup.dir, ".git", "modules", "libs", "core")), index: readFileSync(join(w.sup.dir, ".git", "index")), config: localConfig(w, w.sup.dir), modules: readFileSync(join(w.sup.dir, ".gitmodules")) };
      const rv = await reviewed(service, r, leftoversOf(token));
      expect(ReviewWorkbenchResult.safeParse(rv).success).toBe(true);
      const plan = rv.plan as unknown as LeftoversPlan;
      expect(plan).toEqual({ folders: [{ kind: "folder", path: NEW, fileCount: files.folder }, { kind: "stored-repository", path: storedOf(w).replaceAll("\\", "/"), fileCount: files.stored }], wsl: false });
      const from = service.runner.calls.length;
      const response = await run<LeftoversRun>(service, r, rv.workbenchToken);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(response.result!.folders.map((f) => [f.kind, f.removed])).toEqual([["folder", true], ["stored-repository", true]]);
      expect(existsSync(folderOf(w.sup.dir)) || existsSync(storedOf(w))).toBe(false);
      expect(stepsOf(service, from)).toEqual([]);
      const sent = deletes(service);
      expect(sent.every((f) => f.mode === "recycle" && f.tree !== undefined)).toBe(true);
      expect(sent.filter((f) => f.tree.root === "worktree" && f.entries.length > 0).length).toBeGreaterThan(1);
      expect(sent.flatMap((f) => f.entries).length).toBe(files.folder + files.stored);
      expect(new Set(sent.map((f) => f.tree.root))).toEqual(new Set(["worktree", "gitDirectory"]));
      expect({ core: bytesBelow(subDir(w)), stored: bytesBelow(join(w.sup.dir, ".git", "modules", "libs", "core")), index: readFileSync(join(w.sup.dir, ".git", "index")), config: localConfig(w, w.sup.dir), modules: readFileSync(join(w.sup.dir, ".gitmodules")) }).toEqual(before);
      // Without the staged entry, the path is free again for a new add.
      g(w, w.sup.dir, ["rm", "-q", "--cached", "--", NEW]);
      expect((await review(service, r, { action: "submodule-add", url: w.solo.url, path: NEW, branch: null })).state).toBe("succeeded");
      expect(outcome(await review(service, r, leftoversOf(token)))).toEqual(STALE);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a canceled clone gives the same offer, and the folder that Git left goes", SHELL, async () => {
    const w = world("f025-left-cancel");
    // This server never answers, so the clone waits until Cancel.
    const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    try {
      await withWorld(w, "f025-left-cancel", async (service, r) => {
        const add = await reviewed(service, r, { action: "submodule-add", url: `http://127.0.0.1:${server.port}/new.git`, path: NEW, branch: null });
        const requestId = service.send("runWorkbench", { workbenchToken: add.workbenchToken, start: true }, { repositoryId: r.repositoryId });
        await until(() => existsSync(join(storedOf(w), "HEAD")), "stored repository of the clone", TIMEOUT_MS);
        await service.cancel(await service.operationId(requestId));
        const response = await service.response<AddRun>(requestId);
        expect(outcome(response).state).toBe("failed-with-effects");
        expect(response.result!).toMatchObject({ added: false, leftovers: true, canceled: true, parts: { storedRepository: true } });
        const rv = await reviewed(service, r, leftoversOf(add.workbenchToken));
        expect((rv.plan as unknown as LeftoversPlan).folders.map((f) => f.kind)).toContain("stored-repository");
        expect(outcome(await run(service, r, rv.workbenchToken))).toEqual(SUCCEEDED);
        expect(existsSync(folderOf(w.sup.dir)) || existsSync(storedOf(w))).toBe(false);
      });
    } finally {
      server.stop(true);
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "the index entry, the .gitmodules section, and the settings section stay, and the result names them", SHELL, async () => {
    const w = world("f025-left-parts");
    await withWorld(w, "f025-left-parts", async (service, r) => {
      const { token } = await failedAdd(w, service, r);
      const index = readFileSync(join(w.sup.dir, ".git", "index"));
      const rv = await reviewed(service, r, leftoversOf(token));
      const response = await run<LeftoversRun>(service, r, rv.workbenchToken);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(response.result!.parts).toEqual({ indexEntry: true, modulesSection: false, settingsSection: true });
      expect(readFileSync(join(w.sup.dir, ".git", "index")).equals(index)).toBe(true);
      expect(localConfig(w, w.sup.dir)[`submodule.${NEW}.url`]).toEqual([w.solo.url]);
      expect(existsSync(folderOf(w.sup.dir)) || existsSync(storedOf(w))).toBe(false);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "in a linked worktree, the stored repository of that worktree goes", SHELL, async () => {
    const w = world("f025-left-linked");
    const linked = join(w.root, "linked");
    g(w, w.sup.dir, ["worktree", "add", "-q", "-b", "side", linked]);
    await withWorld(w, "f025-left-linked", async (service) => {
      const r = await service.register(linked);
      const trust = await service.readTrust(r.repositoryId);
      if (trust.result!.approvalRequired.workbench) expect((await service.approveTrust(r.repositoryId, "submodules")).state).toBe("succeeded");
      const gitFolder = g(w, linked, ["rev-parse", "--absolute-git-dir"]).trim();
      const { token } = await failedAdd(w, service, r, linked);
      const stored = join(gitFolder, "modules", "libs", "new");
      expect(existsSync(stored)).toBe(true);
      const rv = await reviewed(service, r, leftoversOf(token));
      expect(outcome(await run(service, r, rv.workbenchToken))).toEqual(SUCCEEDED);
      expect(existsSync(folderOf(linked)) || existsSync(stored)).toBe(false);
      expect(existsSync(join(gitFolder, "HEAD"))).toBe(true);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a link that appears inside a leftover folder refuses, and its target stays", LINKS, async () => {
    const w = world("f025-left-inner");
    const outside = join(w.root, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "keep.txt"), "keep\n");
    await withWorld(w, "f025-left-inner", async (service, r) => {
      const { token } = await failedAdd(w, service, r);
      symlinkSync(outside, join(folderOf(w.sup.dir), "ln"), "junction");
      expect(outcome(await review(service, r, leftoversOf(token)))).toEqual(STALE);
      expect(readFileSync(join(outside, "keep.txt"), "utf8")).toBe("keep\n");
      expect(deletes(service)).toEqual([]);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "the reads of Arbareto between the add and the run change no recorded fact", SHELL, async () => {
    const w = world("f025-left-reads");
    // The reads must also keep the change time of a file above 1 MiB.
    const url = sourceWith(w, 1, 2 * 1024 * 1024);
    await withWorld(w, "f025-left-reads", async (service, r) => {
      const { token } = await failedAdd(w, service, r, w.sup.dir, url);
      for (const payload of [{ refresh: false, check: "full" }, { refresh: false, check: "changes" }, { refresh: true, check: "full" }] as const) {
        expect((await service.readWorkspace(r.repositoryId, payload)).state).toBe("succeeded");
        await reviewSubmodules(service, r.repositoryId);
      }
      const rv = await reviewed(service, r, leftoversOf(token));
      expect((await service.readWorkspace(r.repositoryId)).state).toBe("succeeded");
      expect(outcome(await run(service, r, rv.workbenchToken))).toEqual(SUCCEEDED);
      expect(existsSync(folderOf(w.sup.dir)) || existsSync(storedOf(w))).toBe(false);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "when Windows deletes the files permanently, the result says so", SHELL, async () => {
    const w = world("f025-left-nuke");
    await withWorld(w, "f025-left-nuke", async (service, r) => {
      const { token } = await failedAdd(w, service, r);
      const rv = await reviewed(service, r, leftoversOf(token));
      const total = (rv.plan as unknown as LeftoversPlan).folders.reduce((n, f) => n + f.fileCount, 0);
      service.runner.inject.noRecycleBin = true;
      const response = await run<LeftoversRun>(service, r, rv.workbenchToken);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(response.result!.files).toEqual([{ outcome: "deleted", count: total }]);
    });
  }, TIMEOUT_MS);
});

describe("T017 a folder that the add did not leave never qualifies", () => {
  caseTest(TASK, "a folder that appears after the review and before the run stays", SHELL, async () => {
    const w = world("f025-left-user");
    await withWorld(w, "f025-left-user", async (service, r) => {
      const rv = await reviewed(service, r, { action: "submodule-add", url: w.solo.url, path: NEW, branch: null });
      mkdirSync(folderOf(w.sup.dir), { recursive: true });
      writeFileSync(join(folderOf(w.sup.dir), "mine.txt"), "mine\n");
      expect(outcome(await run(service, r, rv.workbenchToken))).toEqual(STALE);
      expect(outcome(await review(service, r, leftoversOf(rv.workbenchToken)))).toEqual(UNKNOWN);
      expect(deletes(service)).toEqual([]);
      expect(readFileSync(join(folderOf(w.sup.dir), "mine.txt"), "utf8")).toBe("mine\n");
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a stored repository that appears after the review and before the run stays", SHELL, async () => {
    const w = world("f025-left-kept");
    await withWorld(w, "f025-left-kept", async (service, r) => {
      const rv = await reviewed(service, r, { action: "submodule-add", url: w.solo.url, path: NEW, branch: null });
      g(w, w.root, ["clone", "-q", "--bare", w.solo.url, storedOf(w)]);
      const before = bytesBelow(storedOf(w));
      expect(outcome(await run(service, r, rv.workbenchToken))).toEqual(STALE);
      expect(outcome(await review(service, r, leftoversOf(rv.workbenchToken)))).toEqual(UNKNOWN);
      expect(deletes(service)).toEqual([]);
      expect(bytesBelow(storedOf(w))).toEqual(before);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "an unknown token, a token without a run, another repository, and a done add refuse", SHELL, async () => {
    const w = world("f025-left-token");
    await withWorld(w, "f025-left-token", async (service, r) => {
      expect(outcome(await review(service, r, leftoversOf(crypto.randomUUID())))).toEqual(UNKNOWN);
      const { token } = await failedAdd(w, service, r);
      const done = await reviewed(service, r, { action: "submodule-add", url: w.solo.url, path: "libs/done", branch: null });
      expect(outcome(await review(service, r, leftoversOf(done.workbenchToken)))).toEqual(UNKNOWN);
      const added = await run<AddRun>(service, r, done.workbenchToken);
      expect(added.result).toMatchObject({ added: true });
      expect("leftovers" in added.result!).toBe(false);
      expect(outcome(await review(service, r, leftoversOf(done.workbenchToken)))).toEqual(UNKNOWN);
      const other = await service.register(subDir(w));
      await service.approveTrust(other.repositoryId, "submodules");
      expect(outcome(await review(service, other, leftoversOf(token)))).toEqual(UNKNOWN);
      expect(deletes(service)).toEqual([]);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "another folder at the path refuses at the review and at the run", SHELL, async () => {
    const w = world("f025-left-other");
    const folder = folderOf(w.sup.dir);
    await withWorld(w, "f025-left-other", async (service, r) => {
      const { token } = await failedAdd(w, service, r);
      const rv = await reviewed(service, r, leftoversOf(token));
      replaceWithCopy(folder);
      const before = bytesBelow(folder);
      expect(outcome(await run(service, r, rv.workbenchToken))).toEqual(STALE);
      expect(outcome(await review(service, r, leftoversOf(token)))).toEqual(STALE);
      expect(deletes(service)).toEqual([]);
      expect(bytesBelow(folder)).toEqual(before);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a folder that changes after the last check of the service stays", SHELL, async () => {
    const w = world("f025-left-late");
    const folder = folderOf(w.sup.dir);
    await withWorld(w, "f025-left-late", async (service, r) => {
      const { token } = await failedAdd(w, service, r);
      const rv = await reviewed(service, r, leftoversOf(token));
      let swapped = false;
      service.runner.inject.holdWalk = async (kind) => {
        if (kind !== "fileDelete" || swapped) return;
        swapped = true;
        replaceWithCopy(folder);
      };
      const response = await run<LeftoversRun>(service, r, rv.workbenchToken);
      expect(swapped).toBe(true);
      expect(outcome(response)).toEqual(STALE);
      expect(bytesBelow(folder)).toEqual(bytesBelow(`${folder}-moved`));
      expect(existsSync(storedOf(w))).toBe(true);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a stored repository that changes during the delete of the folder gets no request", SHELL, async () => {
    const w = world("f025-left-second");
    await withWorld(w, "f025-left-second", async (service, r) => {
      const { token } = await failedAdd(w, service, r);
      const rv = await reviewed(service, r, leftoversOf(token));
      let swapped = false;
      service.runner.inject.holdWalk = async (kind) => {
        if (kind !== "fileDelete" || swapped) return;
        swapped = true;
        replaceWithCopy(storedOf(w));
      };
      const response = await run<LeftoversRun>(service, r, rv.workbenchToken);
      expect(outcome(response).state).toBe("failed-with-effects");
      expect(response.result!.folders.map((f) => f.removed)).toEqual([true, false]);
      expect(deletes(service).every((f) => f.tree.root === "worktree")).toBe(true);
      expect(bytesBelow(storedOf(w))).toEqual(bytesBelow(`${storedOf(w)}-moved`));
    });
  }, TIMEOUT_MS);
});
