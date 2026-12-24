// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T038, only its Remove leftovers case (spec FR-019 and FR-060, contract Δ6). `Local: WSL`, alone.
// Control: send `recycle` for a WSL repository in the `submodule-leftovers` run (submodule-manage.ts).

import { expect } from "bun:test";
import { printOrigin } from "../origin";
import { outcome, SUCCEEDED, until } from "../git/hunk-harness";
import { fc, gitRun, importStream } from "../git/remote-fixtures";
import { sh } from "./fixtures";
import { hostOf, open, refusalOf, RESPONSE_MS, review, runToken, sendRun, shapeState, token, useWorkbenchWsl, W, WITH_EFFECTS, withWsl } from "./workbench-wsl-harness";

for (const module of ["submodule-manage", "file-delete"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
printOrigin("./submodule-manage-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

const isAdd = (args: readonly string[]) => args[1] === "submodule" && args[2] === "add";

W("T038 FR-019: Remove leftovers after a failed Add deletes both folders inside the distro, and nothing else changes", async (w) => {
  const h = hostOf(w, '[protocol "file"]\n\tallow = always\n');
  const [source, repo] = [`${h.root}/leftovers/source`, `${h.root}/leftovers/repo`];
  for (const dir of [source, repo]) {
    gitRun(h, h.root, ["init", "-q", "-b", "main", "--", dir]);
    importStream(h, dir, [fc({ mark: 1, message: "base\n", files: { "a.txt": "a\n", "sub/b.txt": "b\n" } })]);
    gitRun(h, dir, ["reset", "-q", "--hard", "main"]);
  }
  gitRun(h, repo, ["submodule", "--quiet", "add", "--", source, "libs/core"]);
  gitRun(h, repo, ["commit", "-q", "-m", "core"]);
  h.write(`${repo}/libs/mine.txt`, "mine\n");
  const folders = [`${repo}/libs/new`, `${repo}/.git/modules/libs/new`];
  const files = (dir: string) => Number(sh(w, 'find "$1" ! -type d | wc -l', [dir]).stdout);
  await withWsl(w, "t038-leftovers", async (s) => {
    const r = await open(s, w, repo);
    const approval = await s.readTrust(r.repositoryId);
    if (approval.result!.approvalRequired.workbench) expect((await s.approveTrust(r.repositoryId, "submodules")).state).toBe("succeeded");
    const add = await token(s, r, { action: "submodule-add", url: source, path: "libs/new", branch: null });
    // `.gitmodules.lock` stops Git after its clone and its `git add` of the folder.
    const release = s.runner.holdStart((c) => isAdd(c.arguments));
    let requestId: string;
    try {
      requestId = sendRun(s, r, add.workbenchToken);
      await until(() => s.runner.calls.some((c) => isAdd(c.arguments)), "the add step", RESPONSE_MS);
      h.write(`${repo}/.gitmodules.lock`, "");
    } finally {
      release();
    }
    const failed = await s.response<Record<string, unknown>>(requestId, RESPONSE_MS);
    expect({ ...outcome(failed), result: failed.result }).toMatchObject({ ...WITH_EFFECTS, result: { added: false, leftovers: true, parts: { folder: true, storedRepository: true, indexEntry: true, modulesSection: false } } });
    sh(w, 'rm -- "$1"', [`${repo}/.gitmodules.lock`]);
    const before = shapeState({ w, h, dir: repo });
    expect(Object.keys(before.files)).toContain("libs/new/a.txt");

    const leftovers = { action: "submodule-leftovers", addReviewToken: add.workbenchToken };
    const rv = await token(s, r, leftovers);
    expect(rv.plan as object).toEqual({
      folders: [
        { kind: "folder", path: "libs/new", fileCount: files(folders[0]!) },
        { kind: "stored-repository", path: folders[1], fileCount: files(folders[1]!) },
      ],
      wsl: true,
    });
    const done = await runToken(s, r, rv.workbenchToken);
    expect({ ...outcome(done), folders: done.result!.folders }).toEqual({ ...SUCCEEDED, folders: [{ kind: "folder", path: "libs/new", removed: true }, { kind: "stored-repository", path: folders[1], removed: true }] });
    // Spec FR-019: a distro has no Recycle Bin.
    const sent = s.runner.frames.filter((f) => f.type === "fileDelete") as unknown as { mode: string }[];
    expect(new Set(sent.map((f) => f.mode))).toEqual(new Set(["permanent"]));
    expect(h.existing(folders)).toEqual([]);
    const rest = Object.fromEntries(Object.entries(before.files).filter(([path]) => !path.startsWith("libs/new/")));
    expect(shapeState({ w, h, dir: repo })).toEqual({ ...before, files: rest });
    expect(refusalOf(await review(s, r, leftovers))).toMatchObject({ state: "failed", code: "STALE_SELECTION" });
  });
  expect(h.existing([`${repo}/libs/mine.txt`, `${repo}/libs/core/a.txt`, `${repo}/.git/modules/libs/core/HEAD`, `${source}/a.txt`]).length).toBe(4);
});
