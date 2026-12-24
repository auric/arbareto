// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T044: a small build of fixture M-T (plan.md D10). It never touches PERF_CACHE_ROOT.

import { expect, test } from "bun:test";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { addPerfMT, PERF_MT } from "../windows/tags-fixture";
import { buildPerfRepo } from "../windows/perf-fixtures";
import { FIXTURE_ROOT, fixtureDir, ownedGit, useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";

// This file imports no `src/` module, so it prints no ORIGIN line for `src/`.
printOrigin("../windows/tags-fixture.ts", import.meta.dir);
useFixtureRoot();

test("the full size is the size of plan.md D10", () => {
  expect(PERF_MT).toEqual({ branches: 1_000, merged: 600, tags: 200, annotated: 100 });
});

describeGit("fixture M-T (017 T044)", (git) => {
  test("a small build has the branch, merged, tag, and annotated counts and a bare file remote with main; a second build refuses", () => {
    const dir = fixtureDir("t044-mt");
    const repo = join(dir, "repo");
    const remote = join(dir, "remote.git");
    buildPerfRepo(git, FIXTURE_ROOT, repo, { name: "t044", files: 60, commits: 5, refs: 3, largeText: false }, join(dir, "t044.fast-import"), false, false);
    const lines = (cwd: string, ...args: string[]) => ownedGit(git, FIXTURE_ROOT, cwd, args).toString("utf8").split("\n").filter((l) => l !== "");
    const status = () => lines(repo, "status", "--porcelain=v2", "--untracked-files=all");
    const tip = lines(repo, "rev-parse", "HEAD");
    const before = status();
    addPerfMT(git, FIXTURE_ROOT, repo, remote, { branches: 12, merged: 7, tags: 6, annotated: 2 });
    const merged = lines(repo, "for-each-ref", "--merged=refs/heads/main", "--format=%(refname)", "refs/heads/");
    expect({ branches: lines(repo, "for-each-ref", "refs/heads/").length, merged: merged.filter((ref) => ref !== "refs/heads/main").length }).toEqual({ branches: 12, merged: 7 });
    expect(lines(repo, "for-each-ref", "--format=%(objecttype)", "refs/tags/").sort()).toEqual(["commit", "commit", "commit", "commit", "tag", "tag"]);
    expect(lines(repo, "remote", "get-url", "origin")).toEqual([remote]);
    expect(lines(remote, "rev-parse", "--is-bare-repository")).toEqual(["true"]);
    expect(lines(remote, "for-each-ref", "--format=%(objectname) %(refname)")).toEqual([`${tip[0]} refs/heads/main`]);
    expect({ tip: lines(repo, "rev-parse", "HEAD"), status: status() }).toEqual({ tip, status: before });
    expect(lines(repo, "fsck", "--no-dangling")).toEqual([]);
    expect(() => addPerfMT(git, FIXTURE_ROOT, repo, join(dir, "second.git"))).toThrow("M-T needs a repository");
  }, 120_000);
});
