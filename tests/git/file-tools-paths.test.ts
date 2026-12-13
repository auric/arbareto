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
import { commitViewTool, g, idOfPath, listingOf, outcome, repoWithStubs, stubCount, TIMEOUT_MS, tools, trusted, viewOf, withTools, type Listed, type Viewed } from "./file-tools-harness";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { writeIndex } from "./fixtures";
import { commit, init } from "./history-revert-harness";
import { entryOf, readOk } from "./hunk-harness";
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
  const NAMES = [String.raw`C:\nonexist_zz9\x`, String.raw`\\.\C:\nonexist_zz9\x`, String.raw`sub\b`, String.raw`x\..\other`, "..", "C:other"];
  const VARIANTS = ["parent-commit", "parent-working", "commit-working"] as const;
  const refused = (code: string) => ({ state: "rejected", code, result: { reason: "path" } });
  // The runner calls after `from` whose argv item, `--<x>=` value, or stdin record is `name`.
  const named = (service: Service, name: string, from: number) =>
    service.runner.calls.slice(from).filter((call) => call.arguments.some((a) => a === name || a.endsWith(`=${name}`)) || (call.input !== undefined && Buffer.from(call.input).toString("utf8").split(/[\0\n]/).includes(name))).length;
  const shellFrames = (service: Service, from: number) => service.runner.frames.slice(from).filter((f) => ["shellOpen", "reveal", "saveOpen"].includes(String(f.type))).length;
  const crafted = (repo: string) => {
    const blobOf = (content: string) => g(repo, ["hash-object", "-w", "--no-filters", "--stdin"], content).toString("utf8").trim();
    const tree = (entries: [string, string, string][]) => g(repo, ["mktree", "-z"], entries.map(([mode, oid, n]) => `${mode} ${mode === "040000" ? "tree" : "blob"} ${oid}\t${n}\0`).join("")).toString("utf8").trim();
    const commitOf = (tr: string, parent: string) => g(repo, ["commit-tree", tr, "-p", parent, "-m", "c"]).toString("utf8").trim();
    return { blobOf, tree, commitOf };
  };

  caseTest("T081", "a commit name with \\, a drive prefix, or a . or .. component refuses openDifftool in each variant, openFile, Save as, and reveal, and no Git process or stub tool takes the name", [...SHELL, "windows-path-rules"], async () => {
    const t = tools("win-names");
    const repo = repoWithStubs("win-names", t);
    const p = commit(repo, { "f.txt": "f\n" }, "p");
    const { blobOf, tree, commitOf } = crafted(repo);
    const fBlob = g(repo, ["rev-parse", `${p}:f.txt`]).toString("utf8").trim();
    // The parent holds every name with other bytes, so each row is `M` and every variant reaches the path check.
    const treeOf = (b: string) =>
      tree([["100644", fBlob, "f.txt"], ["100644", b, "ok.txt"], ...NAMES.map((n): [string, string, string] => ["100644", b, n]), ["040000", tree([["100644", b, "x"], ["100644", b, "z"]]), "C:"], ["040000", tree([["100644", b, "y"]]), String.raw`sub\c`]]);
    const c = commitOf(treeOf(blobOf("one\n")), commitOf(treeOf(blobOf("zero\n")), p));
    // `C:/x` and `sub\c/y` have a valid last name, so only the whole-path check refuses them.
    const all = [...NAMES, "C:/x", String.raw`sub\c/y`];
    // A rename from `sub\b` to `ren.txt`: the row path is valid, and its old path is not.
    const blob = blobOf("one\n");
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
        const target = () => ({ target: join(fixtureDir(`f013-win-names-${crypto.randomUUID()}`), "picked.txt") });
        const folder = () => ({ folder: fixtureDir(`f013-win-names-${crypto.randomUUID()}`) });
        const save = async (paths: string[], where: { target: string } | { folder: string }) => outcome(await service.request("saveFiles", { repositoryId: v.repositoryId, changesId: l.changesId, fileIds: paths.map((path) => idOfPath(l, path)), ...where }));
        for (const name of all) {
          const fileId = idOfPath(l, name);
          const from = service.runner.calls.length;
          const frames = service.runner.frames.length;
          const difftool: object[] = [];
          for (const variant of VARIANTS) difftool.push(outcome(await service.request("openDifftool", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileIds: [fileId] }, variant })));
          const results = {
            difftool,
            revision: outcome(await service.request("openFile", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileId }, version: "revision", verb: "open" })),
            working: outcome(await service.request("openFile", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileId }, version: "working", verb: "open" })),
            save: await save([name], target()),
            reveal: outcome(await service.request("revealPath", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileId } })),
          };
          const lastValid = name.includes("/");
          expect({ name, ...results, git: named(service, name, from), shell: shellFrames(service, frames) }).toEqual({
            name,
            difftool: VARIANTS.map(() => refused("WORKBENCH_UNAVAILABLE")),
            // "Open this version" checks the file name first (spec FR-028); a valid last name reaches the whole-path check.
            revision: lastValid ? refused("WORKBENCH_UNAVAILABLE") : { state: "rejected", code: "WORKBENCH_UNAVAILABLE", result: { reason: "name" } },
            working: refused("UNKNOWN_TARGET"),
            // A one-file target has no component check, so the whole-path check decides.
            save: refused("WORKBENCH_UNAVAILABLE"),
            reveal: refused("UNKNOWN_TARGET"),
            git: 0,
            shell: 0,
          });
        }
        // Spec FR-033: Save as of several files checks the layout names first, as "Open this version" does (FR-028).
        const from = service.runner.calls.length;
        const frames = service.runner.frames.length;
        expect({
          save: await save(["ok.txt", String.raw`sub\b`], folder()),
          revision: outcome(await service.request("openFile", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileId: idOfPath(l, String.raw`sub\b`) }, version: "revision", verb: "open" })),
          // The shared folder `C:` is not in the layout, so the whole-path check refuses.
          shared: await save(["C:/x", "C:/z"], folder()),
          git: named(service, String.raw`sub\b`, from) + named(service, "C:/x", from) + named(service, "C:/z", from),
          shell: shellFrames(service, frames),
        }).toEqual({
          save: { state: "rejected", code: "WORKBENCH_UNAVAILABLE", result: { reason: "name" } },
          revision: { state: "rejected", code: "WORKBENCH_UNAVAILABLE", result: { reason: "name" } },
          shared: refused("WORKBENCH_UNAVAILABLE"),
          git: 0,
          shell: 0,
        });
        const r = await listingOf(service, v, y);
        const at = service.runner.calls.length;
        // "This commit → working file" passes the new path only, so the old path never reaches Git there.
        for (const variant of ["parent-commit", "parent-working"] as const)
          expect({ variant, ...outcome(await service.request("openDifftool", { repositoryId: v.repositoryId, source: { changesId: r.changesId, fileIds: [idOfPath(r, "ren.txt")] }, variant })) }).toEqual({ variant, ...refused("WORKBENCH_UNAVAILABLE") });
        expect({ git: named(service, String.raw`sub\b`, at), stub: stubCount(t) }).toEqual({ git: 0, stub: 0 });
      },
      { revisionsFolder: fixtureDir("f013-win-names-revisions") },
    );
  }, TIMEOUT_MS);

  // Repository content picks index names, so the case writes the index directly (004 T181, `writeIndex`).
  caseTest("T081", "Commit-view rows: a staged row, an unstaged row, and a staged rename from sub\\b refuse openDifftool, and no Git process or stub tool takes the name", [...SHELL, "windows-path-rules"], async () => {
    const t = tools("win-index");
    const repo = repoWithStubs("win-index", t);
    const p = commit(repo, { "f.txt": "f\n" }, "p");
    const { blobOf, tree, commitOf } = crafted(repo);
    const fBlob = g(repo, ["rev-parse", `${p}:f.txt`]).toString("utf8").trim();
    // HEAD holds `sub\b`. The index holds `ren.txt` with its bytes, so the staged row is a rename from `sub\b`.
    const moved = blobOf("moved\n");
    g(repo, ["update-ref", "HEAD", commitOf(tree([["100644", fBlob, "f.txt"], ["100644", moved, String.raw`sub\b`]]), p)]);
    // Each other name is new in the index and absent on disk: one staged row and one unstaged row.
    const names = [...NAMES.filter((n) => n !== String.raw`sub\b`), "C:/x", String.raw`sub\c/y`];
    const blob = blobOf("one\n");
    writeIndex(join(repo, ".git", "index"), [{ name: "f.txt", oid: fBlob }, { name: "ren.txt", oid: moved }, ...names.map((name) => ({ name, oid: blob }))]);
    await withTools("win-index", t, async (service) => {
      const { repositoryId } = await service.register(repo);
      await trusted(service, repositoryId, "difftool");
      const read = await readOk(service, repositoryId);
      const renamed = entryOf(read, "ren.txt", "staged") as { sourcePathBytes?: string };
      expect(renamed.sourcePathBytes === undefined ? null : Buffer.from(renamed.sourcePathBytes, "base64").toString("utf8")).toBe(String.raw`sub\b`);
      const rows: [string, "staged" | "unstaged", string][] = [...names.flatMap((name) => (["staged", "unstaged"] as const).map((list): [string, "staged" | "unstaged", string] => [name, list, name])), ["ren.txt", "staged", String.raw`sub\b`]];
      for (const [path, list, name] of rows) {
        const from = service.runner.calls.length;
        const r = await commitViewTool(service, repositoryId, read.snapshotId, [entryOf(read, path, list).entryId], list);
        expect({ path, list, ...outcome(r), git: named(service, name, from) }).toEqual({ path, list, ...refused("WORKBENCH_UNAVAILABLE"), git: 0 });
      }
      expect(stubCount(t)).toBe(0);
    });
  }, TIMEOUT_MS);
});

// Contract Δ7 and plan.md D5: each route checks a listing path with the `Component` rule. WSL refuses `wsl` (WORKBENCH_UNAVAILABLE path for openFile),
// also for a path without an exact UNC form. The native Windows route refuses `native` (UNKNOWN_TARGET path). `Component` takes the host rule.
test("listingParts checks a listing path by route: the Component rule and the UNC form on a WSL route, the Component rule on the native route", () => {
  const listingParts = fileTools.listingParts as unknown as (w: { wsl?: { distro: string } }, rel: string) => unknown;
  const wsl = { wsl: { distro: "Ubuntu-26.04" } };
  const native = {};
  const cases: [object, string, unknown][] = [
    [wsl, "dir/a.txt", { parts: ["dir", "a.txt"] }],
    [wsl, "a\\..\\..\\y.exe", { refused: "wsl" }],
    [wsl, "x:y", { refused: "wsl" }],
    [wsl, "a/../b", { refused: "wsl" }],
    [wsl, "a/./b", { refused: "wsl" }],
    [wsl, "a//b", { refused: "wsl" }],
    [native, "dir/a.txt", { parts: ["dir", "a.txt"] }],
    [native, "a/../b", { refused: "native" }],
    ...(isWindows
      ? ([
          // Spec FR-026 (T086): Windows reaches WSL files through UNC paths.
          [wsl, "dir/aux", { refused: "wsl" }],
          [wsl, "trailing.", { refused: "wsl" }],
          [native, "a\\..\\..\\y.exe", { refused: "native" }],
          [native, "dir/aux", { refused: "native" }],
          [native, "trailing.", { refused: "native" }],
        ] as [object, string, unknown][])
      : []),
  ];
  for (const [w, rel, expected] of cases) expect({ route: "wsl" in w ? "wsl" : "native", rel, got: listingParts(w, rel) }).toEqual({ route: "wsl" in w ? "wsl" : "native", rel, got: expected });
});
