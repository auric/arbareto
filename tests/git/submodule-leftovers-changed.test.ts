// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T017: Remove leftovers after a failed Add (spec FR-019, plan.md D7, contract Δ6, research.md R8).
// The shell double moves each recycled item into its own folder, so no test touches the Windows Recycle Bin.
// The second half of the cases of `submodule-leftovers.test.ts`: a leftover folder with a difference.

import { describe, expect } from "bun:test";
import { closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { reuseFixtures } from "./fixture-template";
import { until } from "./hunk-harness";
import { caseTest } from "./service-harness";
import { setFileTimes } from "./win32";
import { bytesBelow, g, outcome, review, reviewed, run, SUCCEEDED, withWorld, world } from "./submodule-manage-harness";
import { TASK, SHELL, TIMEOUT_MS, NEW, LINKS, type AddRun, folderOf, storedOf, isAdd, leftoversOf, deletes, UNKNOWN, STALE, sourceWith, userCommit, failedAdd } from "./submodule-leftovers-harness";

printOrigin("../../src/git-service/submodule-manage.ts", import.meta.dir);
printOrigin("../../src/git-service/file-delete.ts", import.meta.dir);
useFixtureRoot();
reuseFixtures();

describe("T017 a folder that the add did not leave never qualifies", () => {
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
