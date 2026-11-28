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
import { idOfPath, listingOf, outcome, TIMEOUT_MS, tools, viewOf, withTools, type Listed, type Viewed } from "./file-tools-harness";
import { useFixtureRoot } from "./fixture-root";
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
