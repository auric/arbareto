// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T017: Remove leftovers after a failed Add (spec FR-019, plan.md D7, contract Δ6, research.md R8).
// The shell double moves each recycled item into its own folder, so no test touches the Windows Recycle Bin.

import { describe, expect } from "bun:test";
import { closeSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { ReviewWorkbenchResult } from "../../src/contracts/envelope";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { until } from "./hunk-harness";
import { reviewSubmodules } from "./submodule-harness";
import { caseTest, type Capability, type RegistrationResult, type Service } from "./service-harness";
import { setFileTimes } from "./win32";
import { bytesBelow, g, localConfig, outcome, review, reviewed, run, stepsOf, subDir, SUCCEEDED, withWorld, world } from "./submodule-manage-harness";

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
type LeftoversRun = { action: string; files: { outcome: string; count: number }[]; folders: { kind: string; path: string; removed: boolean }[]; parts: Record<string, boolean> };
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

// A source repository with `n` files, and one file with `large` bytes.
function sourceWith(w: World, n: number, large = 0): string {
  const dir = join(w.root, "source");
  mkdirSync(dir);
  g(w, dir, ["init", "-q"]);
  for (let i = 0; i < n; i++) writeFileSync(join(dir, `f${i}.txt`), `${i}\n`);
  if (large > 0) writeFileSync(join(dir, "large.bin"), Buffer.alloc(large, 1));
  g(w, dir, ["add", "."]);
  g(w, dir, ["commit", "-qm", "files"]);
  return dir.replaceAll("\\", "/");
}

// Moves `folder` away and puts a copy with the same names, bytes, and write times in its place. Only the identities differ.
// `preserveTimestamps` rounds the write times, but the plain Windows copy keeps them.
function replaceWithCopy(folder: string): void {
  renameSync(folder, `${folder}-moved`);
  cpSync(`${folder}-moved`, folder, { recursive: true });
}

// One commit of the user in the submodule. It exists nowhere else.
function userCommit(w: World): void {
  writeFileSync(join(folderOf(w.sup.dir), "work.txt"), "work\n");
  g(w, folderOf(w.sup.dir), ["add", "work.txt"]);
  g(w, folderOf(w.sup.dir), ["commit", "-qm", "my work"]);
}

// A real failed Add: `.gitmodules.lock` stops Git after its clone and its `git add` of the folder.
// So the folder, the stored repository, and the index entry stay.
// `atEnd` runs after Git ended and before the service reads what the add left. `offer`: the add keeps a record.
async function failedAdd(w: World, service: Service, r: RegistrationResult, dir = w.sup.dir, url = w.solo.url, o: { branch?: string; atEnd?: () => void; offer?: boolean } = {}): Promise<{ token: string; add: AddRun }> {
  const rv = await reviewed(service, r, { action: "submodule-add", url, path: NEW, branch: o.branch ?? null });
  const from = service.runner.calls.length;
  const release = service.runner.holdStart((c) => isAdd(c.arguments));
  const finish = service.runner.holdExit((c) => isAdd(c.arguments));
  const step = () => service.runner.calls.slice(from).find((c) => isAdd(c.arguments));
  let requestId: string;
  try {
    requestId = service.send("runWorkbench", { workbenchToken: rv.workbenchToken, start: true }, { repositoryId: r.repositoryId });
    await until(() => step() !== undefined, "clone step", TIMEOUT_MS);
    writeFileSync(join(dir, ".gitmodules.lock"), "");
    release();
    await until(() => step()!.exit !== undefined, "end of Git", TIMEOUT_MS);
    o.atEnd?.();
  } finally {
    release();
    finish();
  }
  const response = await service.response<AddRun>(requestId);
  rmSync(join(dir, ".gitmodules.lock"));
  expect(outcome(response).state).toBe("failed-with-effects");
  expect("leftovers" in response.result!).toBe(o.offer ?? true);
  expect(response.result!).toMatchObject({ added: false, parts: { folder: true, storedRepository: true, indexEntry: true, modulesSection: false } });
  return { token: rv.workbenchToken, add: response.result! };
}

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

  caseTest(TASK, "files that the user adds before the review stay, and so does everything else", SHELL, async () => {
    const w = world("f025-left-mine");
    const folder = folderOf(w.sup.dir);
    await withWorld(w, "f025-left-mine", async (service, r) => {
      const { token } = await failedAdd(w, service, r);
      for (let i = 0; i < 70; i++) writeFileSync(join(folder, `mine${i}.txt`), `${i}\n`);
      const before = bytesBelow(folder);
      expect(outcome(await review(service, r, leftoversOf(token)))).toEqual(STALE);
      expect(deletes(service)).toEqual([]);
      expect(bytesBelow(folder)).toEqual(before);
      expect(existsSync(storedOf(w))).toBe(true);
      // One entry less is a difference too.
      for (let i = 0; i < 70; i++) rmSync(join(folder, `mine${i}.txt`));
      rmSync(join(folder, Object.keys(bytesBelow(folder)).find((n) => n !== ".git")!));
      expect(outcome(await review(service, r, leftoversOf(token)))).toEqual(STALE);
    });
  }, TIMEOUT_MS);

  // A file above 1 MiB has no digest, so its identity decides. `copyFileSync` keeps the size and the write time.
  caseTest(TASK, "another large file with the same size and write time refuses", SHELL, async () => {
    const w = world("f025-left-large");
    const url = sourceWith(w, 1, 2 * 1024 * 1024);
    await withWorld(w, "f025-left-large", async (service, r) => {
      const { token } = await failedAdd(w, service, r, w.sup.dir, url);
      await reviewed(service, r, leftoversOf(token));
      const file = join(folderOf(w.sup.dir), "large.bin");
      const before = lstatSync(file, { bigint: true });
      renameSync(file, join(w.root, "large.bin"));
      copyFileSync(join(w.root, "large.bin"), file);
      expect(lstatSync(file, { bigint: true }).mtimeNs).toBe(before.mtimeNs);
      expect(outcome(await review(service, r, leftoversOf(token)))).toEqual(STALE);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a large file that the user edits in place refuses, also with its write time restored", SHELL, async () => {
    const w = world("f025-left-edit");
    const url = sourceWith(w, 1, 2 * 1024 * 1024);
    const file = join(folderOf(w.sup.dir), "large.bin");
    const seconds = 1_700_000_000;
    await withWorld(w, "f025-left-edit", async (service, r) => {
      const { token } = await failedAdd(w, service, r, w.sup.dir, url, { atEnd: () => setFileTimes(file, seconds) });
      await reviewed(service, r, leftoversOf(token));
      const before = lstatSync(file, { bigint: true });
      const fd = openSync(file, "r+");
      writeSync(fd, "mine");
      closeSync(fd);
      setFileTimes(file, seconds);
      const after = lstatSync(file, { bigint: true });
      expect([after.mtimeNs, after.size, after.ino]).toEqual([before.mtimeNs, before.size, before.ino]);
      expect(outcome(await review(service, r, leftoversOf(token)))).toEqual(STALE);
      expect(deletes(service)).toEqual([]);
    });
  }, TIMEOUT_MS);

  // The user writes into the folder before the add ends, so the state at its end is not only from Git.
  for (const [i, [name, write]] of ([
    ["a file", (folder) => writeFileSync(join(folder, "mine.txt"), "mine\n")],
    ["an ignored file", (folder) => writeFileSync(join(folder, "mine.log"), "mine\n")],
    ["an empty folder", (folder) => mkdirSync(join(folder, "mine"))],
    ["an ignored file without an index of the submodule", (folder, stored) => (writeFileSync(join(folder, "mine.log"), "mine\n"), rmSync(join(stored, "index")))],
  ] as [string, (folder: string, stored: string) => void][]).entries()) {
    caseTest(TASK, `${name} that the user adds before the add ends gives no offer`, SHELL, async () => {
      const w = world(`f025-left-during${i}`);
      const url = sourceWith(w, 1);
      writeFileSync(join(w.root, "source", ".gitignore"), "*.log\n");
      g(w, join(w.root, "source"), ["add", ".gitignore"]);
      g(w, join(w.root, "source"), ["commit", "-qm", "ignore"]);
      await withWorld(w, `f025-left-during${i}`, async (service, r) => {
        const { token } = await failedAdd(w, service, r, w.sup.dir, url, { offer: false, atEnd: () => write(folderOf(w.sup.dir), storedOf(w)) });
        expect(outcome(await review(service, r, leftoversOf(token)))).toEqual(UNKNOWN);
        expect(deletes(service)).toEqual([]);
      });
    }, TIMEOUT_MS);
  }

  caseTest(TASK, "a file that the user puts into the folder during a clone that the user cancels gives no offer", SHELL, async () => {
    const w = world("f025-left-cancel-mine");
    const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    const mine = join(folderOf(w.sup.dir), "mine.txt");
    try {
      await withWorld(w, "f025-left-cancel-mine", async (service, r) => {
        const add = await reviewed(service, r, { action: "submodule-add", url: `http://127.0.0.1:${server.port}/new.git`, path: NEW, branch: null });
        const requestId = service.send("runWorkbench", { workbenchToken: add.workbenchToken, start: true }, { repositoryId: r.repositoryId });
        await until(() => existsSync(join(storedOf(w), "HEAD")), "stored repository of the clone", TIMEOUT_MS);
        mkdirSync(folderOf(w.sup.dir), { recursive: true });
        writeFileSync(mine, "mine\n");
        await service.cancel(await service.operationId(requestId));
        const response = await service.response<AddRun>(requestId);
        expect(response.result!).toMatchObject({ added: false, canceled: true, parts: { folder: true, storedRepository: true } });
        expect("leftovers" in response.result!).toBe(false);
        expect(outcome(await review(service, r, leftoversOf(add.workbenchToken)))).toEqual(UNKNOWN);
        expect(readFileSync(mine, "utf8")).toBe("mine\n");
      });
    } finally {
      server.stop(true);
    }
  }, TIMEOUT_MS);

  // The branch, not HEAD, has the folder, the submodule, and the file. No index exists, as when Git stops before the end of the checkout.
  caseTest(TASK, "the names of the commit that Git checks out keep the offer", SHELL, async () => {
    const w = world("f025-left-names");
    const url = sourceWith(w, 1);
    const source = join(w.root, "source");
    g(w, source, ["checkout", "-q", "-b", "side"]);
    mkdirSync(join(source, "dir", "sub"), { recursive: true });
    writeFileSync(join(source, "dir", "sub", "\u0457.txt"), "x\n");
    g(w, source, ["add", "."]);
    g(w, source, ["update-index", "--add", "--cacheinfo", `160000,${g(w, source, ["rev-parse", "HEAD"]).trim()},nested`]);
    g(w, source, ["commit", "-qm", "side"]);
    g(w, source, ["checkout", "-qf", "-"]);
    await withWorld(w, "f025-left-names", async (service, r) => {
      const atEnd = () => {
        expect(existsSync(join(folderOf(w.sup.dir), "dir", "sub", "\u0457.txt")) && existsSync(join(folderOf(w.sup.dir), "nested"))).toBe(true);
        rmSync(join(storedOf(w), "index"));
        // Git moves HEAD to the branch only after the checkout.
        g(w, folderOf(w.sup.dir), ["symbolic-ref", "HEAD", "refs/remotes/origin/HEAD"]);
      };
      const { token } = await failedAdd(w, service, r, w.sup.dir, url, { branch: "side", atEnd });
      const rv = await reviewed(service, r, leftoversOf(token));
      expect(outcome(await run(service, r, rv.workbenchToken))).toEqual(SUCCEEDED);
      expect(existsSync(folderOf(w.sup.dir)) || existsSync(storedOf(w))).toBe(false);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a state that Arbareto cannot read in full gives no offer", SHELL, async () => {
    const w = world("f025-left-unread");
    await withWorld(w, "f025-left-unread", async (service, r) => {
      const rv = await reviewed(service, r, { action: "submodule-add", url: w.solo.url, path: NEW, branch: null });
      service.runner.inject.identities.set(storedOf(w), { reason: "access-denied" } as never);
      const release = service.runner.holdStart((c) => isAdd(c.arguments));
      const requestId = service.send("runWorkbench", { workbenchToken: rv.workbenchToken, start: true }, { repositoryId: r.repositoryId });
      try {
        await until(() => service.runner.calls.some((c) => isAdd(c.arguments)), "clone step", TIMEOUT_MS);
        writeFileSync(join(w.sup.dir, ".gitmodules.lock"), "");
      } finally {
        release();
      }
      const response = await service.response<AddRun>(requestId);
      expect(response.result!.parts).toMatchObject({ folder: true, storedRepository: true });
      expect("leftovers" in response.result!).toBe(false);
      expect(outcome(await review(service, r, leftoversOf(rv.workbenchToken)))).toEqual(UNKNOWN);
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

  caseTest(TASK, "a junction at the path or on the way refuses, and its target stays", LINKS, async () => {
    const w = world("f025-left-link");
    const folder = folderOf(w.sup.dir);
    await withWorld(w, "f025-left-link", async (service, r) => {
      const { token } = await failedAdd(w, service, r);
      const outside = join(w.root, "outside");
      renameSync(folder, outside);
      symlinkSync(outside, folder, "junction");
      const before = bytesBelow(outside);
      expect(outcome(await review(service, r, leftoversOf(token)))).toEqual(STALE);
      rmSync(folder);
      renameSync(outside, folder);
      renameSync(join(w.sup.dir, "libs"), join(w.root, "libs-moved"));
      symlinkSync(join(w.root, "libs-moved"), join(w.sup.dir, "libs"), "junction");
      expect(outcome(await review(service, r, leftoversOf(token)))).toEqual(STALE);
      expect(deletes(service)).toEqual([]);
      expect(bytesBelow(join(w.root, "libs-moved", "new"))).toEqual(before);
      expect(lstatSync(join(w.root, "libs-moved", "core")).isDirectory()).toBe(true);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "an add that stopped at its last step: the user finishes it and commits, and all of it stays", SHELL, async () => {
    const w = world("f025-left-last");
    const dir = w.sup.dir;
    // `core.safecrlf` stops only the last `git add .gitmodules`, so the failed add leaves all three parts.
    writeFileSync(join(dir, ".gitattributes"), ".gitmodules text eol=crlf\n");
    writeFileSync(join(dir, ".gitmodules"), readFileSync(join(dir, ".gitmodules"), "utf8").replace(/\r?\n/g, "\r\n"));
    g(w, dir, ["add", "-A"]);
    g(w, dir, ["commit", "-qm", "attributes"]);
    g(w, dir, ["config", "core.safecrlf", "true"]);
    await withWorld(w, "f025-left-last", async (service, r) => {
      const add = await reviewed(service, r, { action: "submodule-add", url: w.solo.url, path: NEW, branch: null });
      const failed = await run<AddRun>(service, r, add.workbenchToken);
      expect(failed.result).toMatchObject({ added: false, leftovers: true, parts: { modulesSection: true, indexEntry: true, settingsSection: true } });
      g(w, dir, ["-c", "core.safecrlf=false", "add", ".gitmodules"]);
      expect(outcome(await review(service, r, leftoversOf(add.workbenchToken)))).toEqual(STALE);
      g(w, dir, ["-c", "core.safecrlf=false", "commit", "-qm", "add sub"]);
      userCommit(w);
      const before = { folder: bytesBelow(folderOf(dir)), stored: bytesBelow(storedOf(w)) };
      expect(outcome(await review(service, r, leftoversOf(add.workbenchToken)))).toEqual(STALE);
      expect(deletes(service)).toEqual([]);
      expect({ folder: bytesBelow(folderOf(dir)), stored: bytesBelow(storedOf(w)) }).toEqual(before);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a submodule that the user finished under another name stays", SHELL, async () => {
    const w = world("f025-left-name");
    const dir = w.sup.dir;
    await withWorld(w, "f025-left-name", async (service, r) => {
      const { token } = await failedAdd(w, service, r);
      g(w, dir, ["submodule", "add", "--force", "--name", "mine", "--", w.solo.url, NEW]);
      expect(outcome(await review(service, r, leftoversOf(token)))).toEqual(STALE);
      g(w, dir, ["commit", "-qm", "add sub"]);
      userCommit(w);
      const before = { folder: bytesBelow(folderOf(dir)), stored: bytesBelow(storedOf(w)) };
      expect(outcome(await review(service, r, leftoversOf(token)))).toEqual(STALE);
      expect(deletes(service)).toEqual([]);
      expect({ folder: bytesBelow(folderOf(dir)), stored: bytesBelow(storedOf(w)) }).toEqual(before);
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
