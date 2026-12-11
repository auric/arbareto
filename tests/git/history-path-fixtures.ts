// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T013 (research.md R6, plan.md "Budgets" fixture gap): the large path fixtures H200KP and H1MP.
// Each commit changes one file in a two-level tree, and a hot file changes in every 200th commit. Git runs with `fixtureEnv`.
// This file holds them, not `history-fixtures.ts`: the builder digest of that file names the cached H200K build, so an edit there voids the cache.

import { test } from "bun:test";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { join, relative } from "node:path";
import { acquireLock, builderDigest, hasCommitGraph, PERF_CACHE_ROOT, semanticDigest } from "../windows/perf-fixtures";
import { FIXED_TIMESTAMPS, fixtureEnv, ownedGit, ownedPath, removeTree } from "./fixture-root";
import { fiCommit } from "./fixtures";
import { fixtureGitPath, GIT } from "./git-binary";
import { LARGE_FIXTURES_ENV, rng, type LargeSpec } from "./history-fixtures";

export const H200KP: LargeSpec = { name: "H200KP", commits: 200_000, cachedByDefault: true };
export const H1MP: LargeSpec = { name: "H1MP", commits: 1_000_000, cachedByDefault: false };
export const HOT_PATH = "hot/hot.txt";
export const HOT_EVERY = 200;

const SEED = 42;
const EPOCH = Date.UTC(2024, 0, 1) / 1000;
const LINES = 8;
// 32 folders of 32 files. Commit k changes file k mod 1,024.
const SIDE = 32;
const pad = (n: number) => String(n).padStart(2, "0");
export const fileOf = (k: number) => `d${pad(Math.floor((k % (SIDE * SIDE)) / SIDE))}/f${pad(k % SIDE)}.txt`;

export interface PathFacts {
  commits: number;
  hotCommits: number;
  commitGraph: boolean;
  semanticDigest: string;
}

interface PathManifest {
  seed: number;
  builderDigest: string;
  spec: LargeSpec;
  facts: PathFacts;
}

// Eight lines that fork from line 0 and merge in 1 of 24 commits. A merge takes the tree of its first parent, as `git merge -s ours` does.
function writePathStream(path: string, spec: LargeSpec): void {
  const r = rng(SEED);
  const tips = new Uint32Array(LINES);
  const fd = openSync(path, "w");
  let batch: Buffer[] = [];
  const flush = () => {
    writeSync(fd, Buffer.concat(batch));
    batch = [];
  };
  try {
    for (let k = 0; k < spec.commits; k++) {
      const mark = k + 1;
      const line = k === 0 ? 0 : Math.floor(r() * LINES);
      const from = k === 0 ? undefined : tips[line] || tips[0]!;
      const other = k > 0 && r() < 1 / 24 ? tips[Math.floor(r() * LINES)]! : 0;
      const files: Record<string, string> = { [fileOf(k)]: `${k}\n` };
      if (k % HOT_EVERY === 0) files[HOT_PATH] = `${k}\n`;
      tips[line] = mark;
      batch.push(fiCommit({ mark, ref: `refs/heads/line-${line}`, time: EPOCH + k, message: `commit ${k}\n`, from, merge: other !== 0 && other !== from ? [other] : [], files }));
      if (batch.length === 4096) flush();
    }
    batch.push(Buffer.from(`reset refs/heads/main\nfrom :${tips[0]}\n\n`));
    flush();
  } finally {
    closeSync(fd);
  }
}

function buildPathRepo(git: string, root: string, repo: string, spec: LargeSpec, streamPath: string, commitGraph: boolean): PathFacts {
  const g = (args: string[]) => ownedGit(git, root, repo, args).toString();
  const cwd = ownedPath(root, relative(root, repo));
  mkdirSync(cwd, { recursive: true });
  g(["init", "-q", "-b", "main"]);
  writePathStream(streamPath, spec);
  // Each line keeps its tree in memory (git-fast-import(1) `--active-branches`).
  const proc = Bun.spawnSync([fixtureGitPath(git), "fast-import", "--quiet", `--active-branches=${2 * LINES}`], { cwd, env: fixtureEnv(FIXED_TIMESTAMPS), stdin: Bun.file(streamPath), stdout: "pipe", stderr: "pipe" });
  if (proc.exitCode !== 0) throw new Error(`git fast-import exited ${proc.exitCode}: ${proc.stderr.toString()}`);
  rmSync(streamPath);
  g(["reset", "-q", "--hard"]);
  if (commitGraph) g(["commit-graph", "write", "--reachable"]);
  if (hasCommitGraph(git, repo) !== commitGraph) throw new Error(`commit-graph presence is not ${commitGraph} in ${repo}`);
  return {
    commits: Number(g(["rev-list", "--count", "--all"]).trim()),
    hotCommits: Number(g(["--literal-pathspecs", "rev-list", "--count", "--all", "--", HOT_PATH]).trim()),
    commitGraph,
    semanticDigest: semanticDigest(git, repo),
  };
}

const variantName = (spec: LargeSpec, commitGraph: boolean) => `${spec.name}-seed${SEED}-${commitGraph ? "commit-graph" : "no-commit-graph"}`;
const currentDigest = () => builderDigest(readFileSync(import.meta.path));

function readManifest(spec: LargeSpec, commitGraph: boolean): { folder: string; repo: string; manifest: PathManifest } | null {
  const folder = join(PERF_CACHE_ROOT, variantName(spec, commitGraph));
  const path = join(folder, "manifest.json");
  if (!existsSync(path)) return null;
  const manifest = JSON.parse(readFileSync(path, "utf8")) as PathManifest;
  const same = manifest.seed === SEED && manifest.builderDigest === currentDigest() && JSON.stringify(manifest.spec) === JSON.stringify(spec) && manifest.facts.commitGraph === commitGraph;
  return same ? { folder, repo: join(folder, "repo"), manifest } : null;
}

export interface CachedPathFixture {
  repo: string;
  manifest: PathManifest;
  reused: boolean;
}

// The lock, the temporary folder, and the reuse check follow `ensureLargeFixture` of `history-fixtures.ts`.
function ensurePathFixture(git: string, spec: LargeSpec, commitGraph: boolean): CachedPathFixture {
  mkdirSync(PERF_CACHE_ROOT, { recursive: true });
  const name = variantName(spec, commitGraph);
  const folder = ownedPath(PERF_CACHE_ROOT, name);
  const lock = ownedPath(PERF_CACHE_ROOT, `${name}.lock`);
  const temp = ownedPath(PERF_CACHE_ROOT, `${name}.tmp`);
  acquireLock(lock);
  try {
    writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: process.pid, start: new Date().toISOString() }));
    const found = readManifest(spec, commitGraph);
    if (found !== null && existsSync(found.repo) && semanticDigest(git, found.repo) === found.manifest.facts.semanticDigest) return { repo: found.repo, manifest: found.manifest, reused: true };
    if (existsSync(temp)) removeTree(temp);
    mkdirSync(temp);
    const facts = buildPathRepo(git, PERF_CACHE_ROOT, join(temp, "repo"), spec, join(temp, `${spec.name}.fast-import`), commitGraph);
    const manifest: PathManifest = { seed: SEED, builderDigest: currentDigest(), spec, facts };
    writeFileSync(join(temp, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    if (existsSync(folder)) removeTree(folder);
    renameSync(temp, folder);
    return { repo: join(folder, "repo"), manifest, reused: false };
  } finally {
    removeTree(lock);
  }
}

const requested = (spec: LargeSpec) => (process.env[LARGE_FIXTURES_ENV] ?? "").split(",").map((n) => n.trim()).includes(spec.name);

// A requested fixture builds when the cache does not hold it. Otherwise only a matching cached build counts.
export function pathFixture(git: string, spec: LargeSpec, commitGraph: boolean): CachedPathFixture {
  if (requested(spec)) return ensurePathFixture(git, spec, commitGraph);
  const found = readManifest(spec, commitGraph);
  if (found === null || !existsSync(found.repo) || semanticDigest(git, found.repo) !== found.manifest.facts.semanticDigest) {
    throw new Error(`the cached ${variantName(spec, commitGraph)} fixture does not match its manifest; set ${LARGE_FIXTURES_ENV}=${spec.name} to rebuild it`);
  }
  return { repo: found.repo, manifest: found.manifest, reused: true };
}

// tasks.md "Harness and tick rules": a case without its fixture skips and names the missing capability. A skip never counts as a pass.
export function pathCase(task: string, name: string, spec: LargeSpec, body: () => unknown, timeoutMs: number): void {
  const ready = requested(spec) || (spec.cachedByDefault && readManifest(spec, false) !== null && readManifest(spec, true) !== null);
  if (GIT !== null && ready) return void test(name, async () => void (await body()), timeoutMs);
  const why = spec.cachedByDefault ? "the cache does not hold it" : "it runs only on request";
  console.log(`SKIP ${task} ${name}: missing capability history-fixture-${spec.name.toLowerCase()} (unverified)`);
  console.log(`OBSERVATION ${task}: "${name}" did not run: ${why}. ${LARGE_FIXTURES_ENV}=${spec.name} builds and runs it.`);
  test.skip(name, () => {}, timeoutMs);
}
