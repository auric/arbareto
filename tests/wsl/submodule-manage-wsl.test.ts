// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T038: the submodule actions through the distro Git (spec FR-019, FR-060, and SC-006, contract Δ6). `Local: WSL`, alone.
// The oracle of each success is the distro Git's own commands on a `cp -a` copy. The Windows files hold the other refusals.
// Controls: send `recycle` for a WSL repository in the `submodule-leftovers` run, and drop the `folder-exists` check of Add.
// Skip the `local-changes` check of Remove, the `active` check of Initialize, and `--recursive` of Synchronize.
// Let `isWindowsComponent` accept a colon for the path rule.

import { expect } from "bun:test";
import { printOrigin } from "../origin";
import { outcome, readOk, SUCCEEDED, until } from "../git/hunk-harness";
import { fc, gitOut, gitRun, importStream, type GitHost } from "../git/remote-fixtures";
import type { RegistrationResult, Service } from "../git/service-harness";
import { sh } from "./fixtures";
import { hostOf, open, refusalOf, request, RESPONSE_MS, review, runToken, sendRun, shapeState, steps, token, useWorkbenchWsl, W, WITH_EFFECTS, withWsl } from "./workbench-wsl-harness";
import type { WslHost } from "./wsl-host";

for (const module of ["submodule-manage", "file-delete"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
printOrigin("./submodule-manage-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

const isAdd = (args: readonly string[]) => args[1] === "submodule" && args[2] === "add";

const CORE = "libs/core";
type Built = { h: GitHost; source: string; repo: string; git: (...args: string[]) => string };

// `source` is the submodule remote. `repo` records it at `libs/core`, checked out.
function build(w: WslHost, name: string): Built {
  const h = hostOf(w, '[protocol "file"]\n\tallow = always\n');
  const [source, repo] = [`${h.root}/${name}/source`, `${h.root}/${name}/repo`];
  for (const dir of [source, repo]) {
    gitRun(h, h.root, ["init", "-q", "-b", "main", "--", dir]);
    importStream(h, dir, [fc({ mark: 1, message: "base\n", files: { "a.txt": "a\n", "sub/b.txt": "b\n" } })]);
    gitRun(h, dir, ["reset", "-q", "--hard", "main"]);
  }
  gitRun(h, repo, ["submodule", "--quiet", "add", "--", source, CORE]);
  gitRun(h, repo, ["commit", "-q", "-m", "core"]);
  return { h, source, repo, git: (...args) => gitOut(h, repo, args).trim() };
}

async function trusted(s: Service, w: WslHost, repo: string): Promise<RegistrationResult> {
  const r = await open(s, w, repo);
  const approval = await s.readTrust(r.repositoryId);
  if (approval.result!.approvalRequired.workbench) expect((await s.approveTrust(r.repositoryId, "submodules")).state).toBe("succeeded");
  return r;
}

interface Action {
  payload: (b: Built) => object;
  // A state that the review refuses, and its undo.
  refuse: { result: object; arm: (b: Built) => void; undo: (b: Built, w: WslHost) => void };
  // The state before the success, on the repository and so on the copy.
  prepare?: (b: Built) => void;
  // The last arguments of each Git step of the run.
  steps: (b: Built) => string[][];
  own: (b: Built) => string[][];
  result: (b: Built) => object;
  // The facts that `shapeState` does not hold.
  after: (b: Built) => void;
}
const moved = (b: Built) => `${b.source}-moved`;
const local = (b: Built, key: string, dir = b.repo) => gitOut(b.h, dir, ["config", "--local", "--get", key]).trim();

const ACTIONS: Record<string, Action> = {
  Add: {
    payload: (b) => ({ action: "submodule-add", url: b.source, path: "libs/new", branch: null }),
    refuse: {
      result: { reason: "folder-exists", path: "libs/new" },
      arm: (b) => b.h.write(`${b.repo}/libs/new/user.txt`, "user work\n"),
      undo: (b, w) => void sh(w, 'rm -r -- "$1"', [`${b.repo}/libs/new`]),
    },
    steps: (b) => [["submodule", "add", "--progress", "--", b.source, "libs/new"]],
    own: (b) => [["submodule", "--quiet", "add", "--", b.source, "libs/new"]],
    result: () => ({ action: "submodule-add", added: true, parts: { storedRepository: true, folder: true, modulesSection: true, indexEntry: true, settingsSection: true }, nested: false, exitCode: 0 }),
    after: (b) => expect(b.h.existing([`${b.repo}/libs/new/a.txt`, `${b.repo}/.git/modules/libs/new/HEAD`]).length).toBe(2),
  },
  Remove: {
    payload: () => ({ action: "submodule-remove", path: CORE }),
    refuse: {
      result: { reason: "local-changes" },
      arm: (b) => b.h.write(`${b.repo}/${CORE}/a.txt`, "user work\n"),
      undo: (b) => b.h.write(`${b.repo}/${CORE}/a.txt`, "a\n"),
    },
    steps: () => [["submodule", "deinit", "--", `:(literal)${CORE}`], ["rm", "-q", "--", `:(literal)${CORE}`]],
    own: () => [["submodule", "--quiet", "deinit", "--", CORE], ["rm", "-q", "--", CORE]],
    result: () => ({ action: "submodule-remove", steps: [1, 2, 3].map((step) => ({ step, state: "done" })) }),
    after: (b) => expect(b.h.existing([`${b.repo}/${CORE}`, `${b.repo}/.git/modules/${CORE}/HEAD`])).toEqual([`${b.repo}/.git/modules/${CORE}/HEAD`]),
  },
  Synchronize: {
    payload: () => ({ action: "submodule-sync", path: null }),
    refuse: {
      result: { reason: "gitdir-config" },
      arm: (b) => void b.git("config", "--local", `submodule.${CORE}.gitdir`, "elsewhere"),
      undo: (b) => void b.git("config", "--local", "--unset", `submodule.${CORE}.gitdir`),
    },
    prepare: (b) => void b.git("config", "--file", ".gitmodules", `submodule.${CORE}.url`, moved(b)),
    steps: () => [["submodule", "sync", "--recursive", "--"]],
    own: () => [["submodule", "--quiet", "sync", "--recursive"]],
    result: (b) => ({
      action: "submodule-sync",
      changes: [
        { path: CORE, where: "settings", old: b.source, new: moved(b) },
        { path: CORE, where: "remote", remote: "origin", old: b.source, new: moved(b) },
      ],
    }),
    after: (b) => expect([local(b, `submodule.${CORE}.url`), local(b, "remote.origin.url", `${b.repo}/${CORE}`)]).toEqual([moved(b), moved(b)]),
  },
  Initialize: {
    payload: () => ({ action: "submodule-init", path: CORE }),
    // The row of `build` is active already.
    refuse: { result: { reason: "active" }, arm: () => {}, undo: () => {} },
    prepare: (b) => {
      b.git("submodule", "--quiet", "deinit", "--", CORE);
      b.git("config", "--local", "submodule.active", "nomatch");
    },
    steps: () => [["submodule", "init", "--", `:(literal)${CORE}`]],
    own: () => [["submodule", "--quiet", "init", "--", CORE]],
    result: (b) => ({ action: "submodule-init", values: { active: "true", url: b.source, update: null } }),
    after: (b) => expect({ url: local(b, `submodule.${CORE}.url`), checkedOut: b.h.existing([`${b.repo}/${CORE}/a.txt`]) }).toEqual({ url: b.source, checkedOut: [] }),
  },
};

for (const [name, a] of Object.entries(ACTIONS)) {
  W(`T038 ${name}: a refused review changes nothing, and the run equals the distro Git's own commands on a copy`, async (w) => {
    const b = build(w, name);
    const oracle = `${b.repo}-oracle`;
    const stateOf = (dir: string) => shapeState({ w, h: b.h, dir });
    await withWsl(w, `t038-${name}`, async (s) => {
      const r = await trusted(s, w, b.repo);
      a.refuse.arm(b);
      const armed = stateOf(b.repo);
      let from = s.runner.calls.length;
      expect<unknown>(refusalOf(await review(s, r, a.payload(b)))).toEqual({ state: "failed", code: "UNSUPPORTED_SUBMODULE", result: a.refuse.result });
      expect(steps(s, from, ["integrate", "network"])).toEqual([]);
      expect(stateOf(b.repo)).toEqual(armed);
      a.refuse.undo(b, w);

      a.prepare?.(b);
      b.h.copy(b.repo, oracle);
      const reviewed = await token(s, r, a.payload(b));
      from = s.runner.calls.length;
      const done = await runToken(s, r, reviewed.workbenchToken);
      expect<unknown>({ ...outcome(done), result: done.result }).toEqual({ ...SUCCEEDED, result: a.result(b) });
      const want = a.steps(b);
      expect(steps(s, from, ["integrate", "network"]).map((args, i) => args.slice(-(want[i]?.length ?? args.length)))).toEqual(want);
    });
    for (const args of a.own(b)) gitRun(b.h, oracle, args);
    expect(stateOf(b.repo)).toEqual(stateOf(oracle));
    a.after(b);
  });
}

// FR-060: the Windows host keeps its name rules for a WSL path, and the reason is `path` with no part.
// T051: `git submodule add` reads its path as a pathspec, so pathspec magic must not reach Git.
W("T038 FR-012: an Add path that breaks the path rule refuses with path and starts no Git process", async (w) => {
  const b = build(w, "rule");
  await withWsl(w, "t038-rule", async (s) => {
    const r = await trusted(s, w, b.repo);
    const { generation } = await readOk(s, r.repositoryId);
    const from = s.runner.calls.length;
    for (const path of ["libs/../x", "libs/.GIT", "libs//new", "/libs/new", "libs/new/", "lib/a:b", ":(glob)libs/new", ":(literal)libs/new"]) {
      const response = await request(s, "reviewWorkbench", { action: "submodule-add", url: b.source, path, branch: null }, { repositoryId: r.repositoryId, repositoryGeneration: generation });
      expect<unknown>({ path, ...refusalOf(response) }).toEqual({ path, state: "failed", code: "UNSUPPORTED_SUBMODULE", result: { reason: "path" } });
    }
    expect(s.runner.calls.slice(from).map((c) => c.arguments)).toEqual([]);
  });
});

W("T038 FR-019: Remove leftovers after a failed Add deletes both folders inside the distro, and nothing else changes", async (w) => {
  const { h, source, repo } = build(w, "leftovers");
  h.write(`${repo}/libs/mine.txt`, "mine\n");
  const folders = [`${repo}/libs/new`, `${repo}/.git/modules/libs/new`];
  const files = (dir: string) => Number(sh(w, 'find "$1" ! -type d | wc -l', [dir]).stdout);
  await withWsl(w, "t038-leftovers", async (s) => {
    const r = await trusted(s, w, repo);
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
