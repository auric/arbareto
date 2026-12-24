// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T044: fixture M-T of plan.md D10.
// A change of perf-fixtures.ts changes the M and L builder digest and rebuilds both. So M-T has its own module, as remote-delete-fixture.ts.
// Git runs with `fixtureEnv`, so a caller must hold an owned root through `useFixtureRoot`.

import { relative } from "node:path";
import { ownedGit, ownedPath } from "../git/fixture-root";
import { fiCommit } from "../git/fixtures";

export interface MtSize {
  // Every local branch, with `main`.
  branches: number;
  // The branches that `main` holds, without `main`.
  merged: number;
  tags: number;
  annotated: number;
}

export const PERF_MT: MtSize = { branches: 1_000, merged: 600, tags: 200, annotated: 100 };
export const MT_REMOTE = "origin";

// 2026-01-01T00:00:00Z, after every commit of M.
const TIME = Date.UTC(2026, 0, 1) / 1000;
const name = (prefix: string, i: number) => `${prefix}${String(i + 1).padStart(4, "0")}`;

// Adds the M-T refs and a new bare remote at `remote` to `repo`. `repo` has `main` checked out, no tag, and no remote. Both paths are under `root`.
// Every other branch of `repo` goes, because M has 31 of them.
// Never pass a cached repository: the caller copies M first (`copyPerfFixture`).
export function addPerfMT(git: string, root: string, repo: string, remote: string, size: MtSize = PERF_MT): void {
  const g = (args: string[], input?: Uint8Array) => ownedGit(git, root, repo, args, input === undefined ? {} : { input }).toString("utf8");
  const refs = g(["for-each-ref", "--format=%(refname)"]).trim().split("\n");
  if (!refs.every((ref) => ref.startsWith("refs/heads/")) || g(["remote"]) !== "") throw new Error("M-T needs a repository without tags and remotes");
  g(["update-ref", "--stdin"], Buffer.from(refs.filter((ref) => ref !== "refs/heads/main").map((ref) => `delete ${ref}\n`).join("")));
  const history = g(["rev-list", `--max-count=${Math.max(size.merged, size.tags)}`, "refs/heads/main"]).trim().split("\n");
  const at = (i: number) => history[i % history.length]!;
  const reset = (ref: string, oid: string) => Buffer.from(`reset ${ref}\nfrom ${oid}\n\n`);
  const parts: Buffer[] = [];
  for (let i = 0; i < size.merged; i++) parts.push(reset(`refs/heads/${name("merged/b", i)}`, at(i)));
  // git-fast-import(1) `reset`: the next `commit` without `from` takes the branch tip as its parent.
  for (let i = 0; i < size.branches - size.merged - 1; i++) {
    const ref = `refs/heads/${name("open/b", i)}`;
    parts.push(reset(ref, history[0]!), fiCommit({ mark: i + 1, ref, time: TIME + i, message: `M-T open ${i + 1}\n`, files: { [`perf/mt/${name("b", i)}.txt`]: `${i + 1}\n` } }));
  }
  for (let i = 0; i < size.annotated; i++) parts.push(Buffer.from(`tag ${name("a", i)}\nfrom ${at(i)}\ntagger Arbareto Fixture <fixture@arbareto.invalid> ${TIME + i} +0000\ndata 4\nM-T\n\n`));
  for (let i = 0; i < size.tags - size.annotated; i++) parts.push(reset(`refs/tags/${name("l", i)}`, at(i)));
  g(["fast-import", "--quiet"], Buffer.concat(parts));
  const bare = ownedPath(root, relative(root, remote));
  g(["init", "-q", "--bare", "-b", "main", "--", bare]);
  g(["remote", "add", "--", MT_REMOTE, bare]);
  g(["push", "-q", "--no-follow-tags", "--", MT_REMOTE, "refs/heads/main:refs/heads/main"]);
}
