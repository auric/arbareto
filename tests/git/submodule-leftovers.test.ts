// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T017: Remove leftovers after a failed Add (spec FR-019, plan.md D7, contract Δ6, research.md R8).
// The shell double moves each recycled item into its own folder, so no test touches the Windows Recycle Bin.

import { describe, expect } from "bun:test";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ReviewWorkbenchResult } from "../../src/contracts/envelope";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { until } from "./hunk-harness";
import { caseTest, type Capability, type RegistrationResult, type Service } from "./service-harness";
import { bytesBelow, g, localConfig, outcome, refusalOf, refused, review, reviewed, run, stepsOf, subDir, SUCCEEDED, withWorld, world } from "./submodule-manage-harness";

printOrigin("../../src/git-service/submodule-manage.ts", import.meta.dir);
printOrigin("../../src/git-service/file-delete.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T017";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 180_000;
const NEW = "libs/new";
const LINKS: Capability[] = ["shell-double", "ntfs-junction"];
type World = ReturnType<typeof world>;
type AddRun = { added: boolean; leftovers?: true; parts: Record<string, boolean> };
type LeftoversRun = { action: string; folders: { kind: string; path: string; removed: boolean }[]; parts: Record<string, boolean> };
type LeftoversPlan = { folders: { kind: string; path: string; fileCount: number }[]; wsl: boolean };
type Delete = { type: string; mode: string; entries: { path: string }[]; folders: string[]; tree: { root: string; path: string } };

const folderOf = (dir: string) => join(dir, "libs", "new");
const storedOf = (w: World) => join(w.sup.dir, ".git", "modules", "libs", "new");
const isAdd = (args: readonly string[]) => args[1] === "submodule" && args[2] === "add";
const leftoversOf = (token: string) => ({ action: "submodule-leftovers", addReviewToken: token });
const deletes = (service: Service) => service.runner.frames.filter((f) => f.type === "fileDelete") as unknown as Delete[];
const count = (dir: string) => Object.keys(bytesBelow(dir)).length;
const UNKNOWN = { state: "failed", code: "UNKNOWN_TARGET" };
const STALE = { state: "failed", code: "STALE_SELECTION" };

// A real failed Add: `.gitmodules.lock` stops Git after its clone and its `git add` of the folder.
// So the folder, the stored repository, and the index entry stay.
async function failedAdd(w: World, service: Service, r: RegistrationResult, dir = w.sup.dir): Promise<{ token: string; add: AddRun }> {
  const rv = await reviewed(service, r, { action: "submodule-add", url: w.solo.url, path: NEW, branch: null });
  const from = service.runner.calls.length;
  const release = service.runner.holdStart((c) => isAdd(c.arguments));
  let requestId: string;
  try {
    requestId = service.send("runWorkbench", { workbenchToken: rv.workbenchToken, start: true }, { repositoryId: r.repositoryId });
    await until(() => service.runner.calls.slice(from).some((c) => isAdd(c.arguments)), "clone step", TIMEOUT_MS);
    writeFileSync(join(dir, ".gitmodules.lock"), "");
  } finally {
    release();
  }
  const response = await service.response<AddRun>(requestId);
  rmSync(join(dir, ".gitmodules.lock"));
  expect(outcome(response).state).toBe("failed-with-effects");
  expect(response.result!).toMatchObject({ added: false, leftovers: true, parts: { folder: true, storedRepository: true, indexEntry: true, modulesSection: false } });
  return { token: rv.workbenchToken, add: response.result! };
}

describe("T017 the leftovers of a failed add", () => {
  caseTest(TASK, "both folders go through the Recycle Bin mode, and nothing else changes", SHELL, async () => {
    const w = world("f025-left");
    await withWorld(w, "f025-left", async (service, r) => {
      const { token } = await failedAdd(w, service, r);
      // One request holds at most 64 entries, so this folder needs more than one request.
      for (let i = 0; i < 70; i++) writeFileSync(join(folderOf(w.sup.dir), `f${i}.txt`), `${i}\n`);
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
      expect(outcome(await review(service, r, leftoversOf(token)))).toEqual(UNKNOWN);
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
      g(w, w.sup.dir, ["config", "--local", `submodule.${NEW}.url`, "https://example.invalid/new.git"]);
      const index = readFileSync(join(w.sup.dir, ".git", "index"));
      const rv = await reviewed(service, r, leftoversOf(token));
      const response = await run<LeftoversRun>(service, r, rv.workbenchToken);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(response.result!.parts).toEqual({ indexEntry: true, modulesSection: false, settingsSection: true });
      expect(readFileSync(join(w.sup.dir, ".git", "index")).equals(index)).toBe(true);
      expect(localConfig(w, w.sup.dir)[`submodule.${NEW}.url`]).toEqual(["https://example.invalid/new.git"]);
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

  caseTest(TASK, "a link inside a leftover folder goes as a link, and its target stays", LINKS, async () => {
    const w = world("f025-left-inner");
    const outside = join(w.root, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "keep.txt"), "keep\n");
    await withWorld(w, "f025-left-inner", async (service, r) => {
      const { token } = await failedAdd(w, service, r);
      symlinkSync(outside, join(folderOf(w.sup.dir), "ln"), "junction");
      const rv = await reviewed(service, r, leftoversOf(token));
      expect(outcome(await run(service, r, rv.workbenchToken))).toEqual(SUCCEEDED);
      expect(existsSync(folderOf(w.sup.dir))).toBe(false);
      expect(readFileSync(join(outside, "keep.txt"), "utf8")).toBe("keep\n");
      expect(deletes(service).flatMap((f) => f.entries.map((e) => e.path)).some((p) => p.includes("keep.txt"))).toBe(false);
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
      // The same file names and bytes in a new folder: only the folder identity differs.
      renameSync(folder, `${folder}-moved`);
      mkdirSync(folder);
      for (const name of Object.keys(bytesBelow(`${folder}-moved`))) renameSync(join(`${folder}-moved`, name), join(folder, name));
      const before = bytesBelow(folder);
      expect(outcome(await run(service, r, rv.workbenchToken))).toEqual(STALE);
      expect(outcome(await review(service, r, leftoversOf(token)))).toEqual(STALE);
      expect(deletes(service)).toEqual([]);
      expect(bytesBelow(folder)).toEqual(before);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a file that appears after the review refuses, and both folders stay", SHELL, async () => {
    const w = world("f025-left-file");
    await withWorld(w, "f025-left-file", async (service, r) => {
      const { token } = await failedAdd(w, service, r);
      const rv = await reviewed(service, r, leftoversOf(token));
      writeFileSync(join(folderOf(w.sup.dir), "mine.txt"), "mine\n");
      expect(outcome(await run(service, r, rv.workbenchToken))).toEqual(STALE);
      expect(deletes(service)).toEqual([]);
      expect(existsSync(join(folderOf(w.sup.dir), "mine.txt")) && existsSync(storedOf(w))).toBe(true);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a junction at the path or on the way refuses path-link, and its target stays", LINKS, async () => {
    const w = world("f025-left-link");
    const folder = folderOf(w.sup.dir);
    await withWorld(w, "f025-left-link", async (service, r) => {
      const { token } = await failedAdd(w, service, r);
      const outside = join(w.root, "outside");
      renameSync(folder, outside);
      symlinkSync(outside, folder, "junction");
      const before = bytesBelow(outside);
      expect(refusalOf(await review(service, r, leftoversOf(token)))).toEqual(refused("path-link"));
      rmSync(folder);
      renameSync(outside, folder);
      renameSync(join(w.sup.dir, "libs"), join(w.root, "libs-moved"));
      symlinkSync(join(w.root, "libs-moved"), join(w.sup.dir, "libs"), "junction");
      expect(refusalOf(await review(service, r, leftoversOf(token)))).toEqual(refused("path-link"));
      expect(deletes(service)).toEqual([]);
      expect(bytesBelow(join(w.root, "libs-moved", "new"))).toEqual(before);
      expect(lstatSync(join(w.root, "libs-moved", "core")).isDirectory()).toBe(true);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a submodule that the user completed in a terminal refuses", SHELL, async () => {
    const w = world("f025-left-complete");
    await withWorld(w, "f025-left-complete", async (service, r) => {
      const { token } = await failedAdd(w, service, r);
      g(w, w.sup.dir, ["config", "--file", ".gitmodules", `submodule.${NEW}.path`, NEW]);
      g(w, w.sup.dir, ["config", "--file", ".gitmodules", `submodule.${NEW}.url`, w.solo.url]);
      g(w, w.sup.dir, ["submodule", "init", "-q", "--", NEW]);
      expect(outcome(await review(service, r, leftoversOf(token)))).toEqual(STALE);
      expect(existsSync(storedOf(w))).toBe(true);
    });
  }, TIMEOUT_MS);
});
