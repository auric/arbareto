// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T023: `revealPath` with the History source `{changesId, fileId}` (plan.md D10). The service resolves the path through the retained listing.
// On `absent`, it retries once with the parent folder; a second `absent` gives the existing reason. The shell double shows nothing.

import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { RevealPathResult } from "../../src/contracts/envelope";
import { isWindows, NATIVE } from "../../src/contracts/native-path";
import * as fileTools from "../../src/git-service/file-tools";
import { printOrigin } from "../origin";
import { g, idOfPath, listingOf, outcome, repoWithStubs, stubCount, TIMEOUT_MS, tools, trusted, viewOf, withTools, type Listed, type Viewed } from "./file-tools-harness";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { commit, init } from "./history-revert-harness";
import { readOk } from "./hunk-harness";
import { caseTest, type Capability, type Service } from "./service-harness";

printOrigin("../../src/git-service/session.ts", import.meta.dir);
printOrigin("../../src/git-service/file-tools.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T023";
const SHELL: Capability[] = ["shell-double"];

const reveal = async (service: Service, v: Viewed, l: Listed, path: string, folder?: string) => {
  const r = await service.request("revealPath", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileId: idOfPath(l, path) }, ...(folder === undefined ? {} : { folder: Buffer.from(folder).toString("base64") }) });
  if (r.result !== undefined) expect(RevealPathResult.safeParse(r.result).success).toBe(true);
  return r;
};
const revealed = (service: Service, from: number) => service.runner.frames.slice(from).filter((f) => f.type === "reveal").map((f) => f.path);

describe("revealPath History source (plan.md D10)", () => {
  caseTest(TASK, "the source resolves through the listing; absent retries once with the parent folder; a second absent gives the existing reason", SHELL, async () => {
    const t = tools("reveal");
    const repo = init("f013-reveal");
    const c1 = commit(repo, { "dir/sub/f.txt": "f\n", "dir/sub/g.txt": "g\n", "dir/h.txt": "h\n", "top.txt": "top\n" }, "c1");
    await withTools("reveal", t, async (service) => {
      const v = await viewOf(service, repo);
      const root = (await readOk(service, v.repositoryId)).identity.worktreeRoot;
      const l = await listingOf(service, v, c1);
      let from = service.runner.frames.length;
      expect(outcome(await reveal(service, v, l, "dir/sub/f.txt"))).toEqual({ state: "succeeded", code: undefined, result: undefined });
      expect(revealed(service, from)).toEqual([NATIVE.path.join(root, "dir", "sub", "f.txt")]);
      // The `folder` prefix rule of feature 005 holds for the source form.
      from = service.runner.frames.length;
      expect(outcome(await reveal(service, v, l, "dir/sub/f.txt", "dir"))).toEqual({ state: "succeeded", code: undefined, result: undefined });
      expect(revealed(service, from)).toEqual([NATIVE.path.join(root, "dir")]);
      expect(outcome(await reveal(service, v, l, "dir/sub/f.txt", "dir/s"))).toEqual({ state: "rejected", code: "INVALID_REQUEST", result: undefined });
      rmSync(join(repo, "dir", "sub", "f.txt"));
      from = service.runner.frames.length;
      expect(outcome(await reveal(service, v, l, "dir/sub/f.txt"))).toEqual({ state: "succeeded", code: undefined, result: undefined });
      expect(revealed(service, from)).toEqual([NATIVE.path.join(root, "dir", "sub", "f.txt"), NATIVE.path.join(root, "dir", "sub")]);
      rmSync(join(repo, "dir", "sub"), { recursive: true });
      from = service.runner.frames.length;
      expect(outcome(await reveal(service, v, l, "dir/sub/g.txt"))).toEqual({ state: "failed", code: "UNKNOWN_TARGET", result: { reason: "absent" } });
      expect(revealed(service, from)).toEqual([NATIVE.path.join(root, "dir", "sub", "g.txt"), NATIVE.path.join(root, "dir", "sub")]);
      // A top-level file has no parent folder below the worktree root, so it gets no retry.
      rmSync(join(repo, "top.txt"));
      from = service.runner.frames.length;
      expect(outcome(await reveal(service, v, l, "top.txt"))).toEqual({ state: "failed", code: "UNKNOWN_TARGET", result: { reason: "absent" } });
      expect(revealed(service, from)).toEqual([NATIVE.path.join(root, "top.txt")]);
      // An unknown listing gives UNKNOWN_TARGET before any reveal request.
      from = service.runner.frames.length;
      const unknown = await service.request("revealPath", { repositoryId: v.repositoryId, source: { changesId: crypto.randomUUID(), fileId: 0 } });
      expect({ ...outcome(unknown), frames: revealed(service, from) }).toEqual({ state: "rejected", code: "UNKNOWN_TARGET", result: undefined, frames: [] });
    });
  }, TIMEOUT_MS);
});

// 005 contract Δ3 "Windows path names" and contract Δ7: on the native Windows route, a listing path that Git for Windows reads as path syntax refuses before any Git process.
describe("Windows path names in the file tools (005 contract Δ3)", () => {
  caseTest("T081", "a commit name with \\, a drive prefix, or a . or .. component refuses openDifftool, openFile, Save as, and reveal, and no Git process or stub tool takes the name", [...SHELL, "windows-path-rules"], async () => {
    const t = tools("win-names");
    const repo = repoWithStubs("win-names", t);
    const p = commit(repo, { "f.txt": "f\n" }, "p");
    const names = [String.raw`C:\nonexist_zz9\x`, String.raw`\\.\C:\nonexist_zz9\x`, String.raw`sub\b`, String.raw`x\..\other`, "..", "C:other"];
    const blob = g(repo, ["hash-object", "-w", "--no-filters", "--stdin"], "one\n").toString("utf8").trim();
    const tree = (entries: [string, string, string][]) => g(repo, ["mktree", "-z"], entries.map(([mode, oid, n]) => `${mode} ${mode === "040000" ? "tree" : "blob"} ${oid}\t${n}\0`).join("")).toString("utf8").trim();
    const sub = (name: string) => tree([["100644", blob, name]]);
    const commitOf = (tr: string, parent: string) => g(repo, ["commit-tree", tr, "-p", parent, "-m", "c"]).toString("utf8").trim();
    const fBlob = g(repo, ["rev-parse", `${p}:f.txt`]).toString("utf8").trim();
    const c = commitOf(tree([["100644", fBlob, "f.txt"], ...names.map((n): [string, string, string] => ["100644", blob, n]), ["040000", sub("x"), "C:"], ["040000", sub("y"), String.raw`sub\c`]]), p);
    // `C:/x` and `sub\c/y` have a valid last name, so only the whole-path check refuses them.
    const all = [...names, "C:/x", String.raw`sub\c/y`];
    // A rename from `sub\b` to `ren.txt`: the row path is valid, and its old path is not.
    const x = commitOf(tree([["100644", fBlob, "f.txt"], ["100644", blob, String.raw`sub\b`]]), p);
    const y = commitOf(tree([["100644", fBlob, "f.txt"], ["100644", blob, "ren.txt"]]), x);
    g(repo, ["update-ref", "refs/heads/names", c]);
    g(repo, ["update-ref", "refs/heads/renamed", y]);
    await withTools(
      "win-names",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        await trusted(service, v.repositoryId, "difftool");
        await trusted(service, v.repositoryId, "open");
        const l = await listingOf(service, v, c);
        const named = (name: string, from: number) =>
          service.runner.calls.slice(from).filter((call) => call.arguments.some((a) => a === name || a.endsWith(`=${name}`)) || (call.input !== undefined && Buffer.from(call.input).toString("utf8").split(/[\0\n]/).includes(name))).length;
        const refused = (code: string) => ({ state: "rejected", code, result: { reason: "path" } });
        const target = () => ({ target: join(fixtureDir(`f013-win-names-${crypto.randomUUID()}`), "picked.txt") });
        for (const name of all) {
          const fileId = idOfPath(l, name);
          const from = service.runner.calls.length;
          const frames = service.runner.frames.length;
          const results = {
            difftool: outcome(await service.request("openDifftool", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileIds: [fileId] }, variant: "parent-commit" })),
            revision: outcome(await service.request("openFile", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileId }, version: "revision", verb: "open" })),
            working: outcome(await service.request("openFile", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileId }, version: "working", verb: "open" })),
            save: outcome(await service.request("saveFiles", { repositoryId: v.repositoryId, changesId: l.changesId, fileIds: [fileId], ...target() })),
            reveal: outcome(await service.request("revealPath", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileId } })),
          };
          const lastValid = name.includes("/");
          expect({ name, ...results, git: named(name, from), shell: service.runner.frames.slice(frames).filter((f) => ["shellOpen", "reveal", "saveOpen"].includes(String(f.type))).length }).toEqual({
            name,
            difftool: refused("WORKBENCH_UNAVAILABLE"),
            // "Open this version" checks the file name first (spec FR-028); a valid last name reaches the whole-path check.
            revision: lastValid ? refused("WORKBENCH_UNAVAILABLE") : { state: "rejected", code: "WORKBENCH_UNAVAILABLE", result: { reason: "name" } },
            working: refused("UNKNOWN_TARGET"),
            save: refused("WORKBENCH_UNAVAILABLE"),
            reveal: refused("UNKNOWN_TARGET"),
            git: 0,
            shell: 0,
          });
        }
        const r = await listingOf(service, v, y);
        const from = service.runner.calls.length;
        expect(outcome(await service.request("openDifftool", { repositoryId: v.repositoryId, source: { changesId: r.changesId, fileIds: [idOfPath(r, "ren.txt")] }, variant: "parent-commit" }))).toEqual(refused("WORKBENCH_UNAVAILABLE"));
        expect({ git: named(String.raw`sub\b`, from), stub: stubCount(t) }).toEqual({ git: 0, stub: 0 });
      },
      { revisionsFolder: fixtureDir("f013-win-names-revisions") },
    );
  }, TIMEOUT_MS);
});

// Contract Δ7 and plan.md D5: each route checks a listing path with its own rule. WSL refuses `wsl` (WORKBENCH_UNAVAILABLE path for openFile).
// The native Windows route refuses `native` (UNKNOWN_TARGET path).
test("listingParts checks a listing path by route: the WSL rule on a WSL route, the native Component rule on the native route", () => {
  const listingParts = fileTools.listingParts as unknown as (w: { wsl?: { distro: string } }, rel: string) => unknown;
  const wsl = { wsl: { distro: "Ubuntu-26.04" } };
  const native = {};
  const cases: [object, string, unknown][] = [
    [wsl, "dir/a.txt", { parts: ["dir", "a.txt"] }],
    [wsl, "dir/aux", { parts: ["dir", "aux"] }],
    [wsl, "trailing.", { parts: ["trailing."] }],
    [wsl, "a\\..\\..\\y.exe", { refused: "wsl" }],
    [wsl, "x:y", { refused: "wsl" }],
    [wsl, "a/../b", { refused: "wsl" }],
    [wsl, "a/./b", { refused: "wsl" }],
    [wsl, "a//b", { refused: "wsl" }],
    [native, "dir/a.txt", { parts: ["dir", "a.txt"] }],
    [native, "a/../b", { refused: "native" }],
    ...(isWindows
      ? ([
          [native, "a\\..\\..\\y.exe", { refused: "native" }],
          [native, "dir/aux", { refused: "native" }],
          [native, "trailing.", { refused: "native" }],
        ] as [object, string, unknown][])
      : []),
  ];
  for (const [w, rel, expected] of cases) expect({ route: "wsl" in w ? "wsl" : "native", rel, got: listingParts(w, rel) }).toEqual({ route: "wsl" in w ? "wsl" : "native", rel, got: expected });
});
