// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The shared parts of the `submodule-review*.test.ts` files (T222 and feature 004 User Story 12).

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SUBMODULE_REVIEW_SUBMODULES, WINDOWS_COMMAND_LINE_UNITS } from "../../src/contracts/limits";
import { FIXTURE_ROOT, ownedGit, serviceEnv } from "./fixture-root";
import { countPath, flatName } from "./submodule-count-fixture";
import type { Built } from "./fixtures";
import { gitPath, TIMEOUT_MS, valuesOf, withService } from "./hunk-harness";
import { caseTest, type Capability, type Service, type ServiceResponse } from "./service-harness";
import { fixtureGit, insideSubmodule, reviewSubmodules, sendUpdate, superOf, underTestSubmodule, type SubmoduleReview, type TreeWorld } from "./submodule-harness";

export const TASK = "T222";
export const SHELL: Capability[] = ["shell-double"];
export const reviewCase = (name: string, fn: () => Promise<void>) => caseTest(TASK, name, SHELL, fn, TIMEOUT_MS);

export const review = () => underTestSubmodule("submodule-review");

// Registers the superproject of `b` and reviews it.
export async function reviewed(service: Service, b: Built, dir = superOf(b)): Promise<{ repositoryId: string; r: SubmoduleReview }> {
  await review();
  const { repositoryId } = await service.register(dir);
  return { repositoryId, r: await reviewSubmodules(service, repositoryId) };
}

// The stage-0 gitlinks of a superproject index, read with `ls-files -s -z`.
export function gitlinks(b: Built, dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const record of fixtureGit(b, dir, ["ls-files", "-s", "-z"]).split("\0")) {
    const m = /^160000 ([0-9a-f]+) 0\t(.*)$/s.exec(record);
    if (m) out[m[2]!] = m[1]!;
  }
  return out;
}

// Contract §12 "Discovery notice": a stage-0 gitlink counts when its path holds no `.git` entry, or when its HEAD differs from the recorded commit.
export function expectedNotice(b: Built, dir: string, excluded: string[] = []): string[] {
  return Object.entries(gitlinks(b, dir))
    .filter(([path, oid]) => {
      if (excluded.includes(path)) return false;
      if (!existsSync(join(dir, path, ".git"))) return true;
      return fixtureGit(b, join(dir, path), ["rev-parse", "--verify", "-q", "HEAD"]).trim() !== oid;
    })
    .map(([path]) => path)
    .sort();
}

export type Notice = { count: number; paths: string[]; filter: "applied" | "skipped" };
export const noticeOf = (value: unknown) => valuesOf(value, "submoduleNotice")[0] as Notice | undefined;

// The config value of a key, or null.
export const configValue = (b: Built, dir: string, args: string[]) => fixtureGit(b, dir, ["config", ...args], [0, 1]).trim() || null;

// Adds gitlinks with `.gitmodules` entries until the index holds one more than the §5 submodule review bound. No folder exists for them.
export function passReviewBound(b: Built, dir: string): void {
  const have = Object.keys(gitlinks(b, dir)).length;
  const oid = Object.values(gitlinks(b, dir))[0]!;
  const extra = Array.from({ length: SUBMODULE_REVIEW_SUBMODULES + 1 - have }, (_, i) => `bulk${i}`);
  writeFileSync(join(dir, ".gitmodules"), readFileSync(join(dir, ".gitmodules"), "utf8") + extra.map((p) => `[submodule "${p}"]\n\tpath = ${p}\n\turl = ../solo.git\n`).join(""));
  fixtureGit(b, dir, ["update-index", "--add", "--", ".gitmodules"]);
  const input = extra.map((p) => `160000 ${oid} 0\t${p}\0`).join("");
  ownedGit(gitPath(), FIXTURE_ROOT, dir, ["update-index", "-z", "--index-info"], { input: Buffer.from(input) });
}

// Contract §6 "Process fields": the UTF-16 units of the shell command line with its null. The program is quoted. The arguments hold no space, tab, or quote.
export function unitsOf(program: string, args: readonly string[]): number {
  if (args.some((a) => a === "" || /[ \t"]/.test(a))) throw new Error("an argument needs quoting");
  return args.reduce((n, a) => n + 1 + a.length, program.length + 3);
}

// Contract §12 "Review reads": the top-level `diff-files -p` read of the initialized gitlinks.
export const PATCH_ARGS = ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs", "diff-files", "-p", "--ignore-submodules=dirty", "--no-relative", "--src-prefix=a/", "--dst-prefix=b/", "--"];

// Adds gitlinks with an empty `.git` folder, so that one `diff-files` batch of every initialized gitlink has exactly the command-line bound under `program`.
// Each `<dir>\<path>\.git` stays under the 260-unit MAX_PATH of Git for Windows without `core.longpaths`.
export function fillPatchBatch(b: Built, dir: string, program: string): void {
  const links = gitlinks(b, dir);
  const initialized = Object.keys(links).filter((p) => existsSync(join(dir, p, ".git")));
  const budget = WINDOWS_COMMAND_LINE_UNITS - unitsOf(program, [...PATCH_ARGS, ...initialized]);
  const longest = 259 - join(dir, ".git").length - 1;
  const count = Math.ceil(budget / (longest + 1));
  if (count + Object.keys(links).length > SUBMODULE_REVIEW_SUBMODULES) throw new Error(`${count} gitlinks pass the review bound`);
  const base = Math.floor(budget / count) - 1;
  const extra = budget - count * (base + 1);
  const paths = Array.from({ length: count }, (_, i) => `${i}`.padEnd(base + (i < extra ? 1 : 0), "x"));
  for (const p of paths) mkdirSync(join(dir, p, ".git"), { recursive: true });
  const oid = Object.values(links)[0]!;
  ownedGit(gitPath(), FIXTURE_ROOT, dir, ["update-index", "-z", "--index-info"], { input: Buffer.from(paths.map((p) => `160000 ${oid} 0\t${p}\0`).join("")) });
}

// Registers the superproject of a tree world and reviews it.
export async function reviewedTree(service: Service, w: TreeWorld): Promise<{ repositoryId: string; r: SubmoduleReview }> {
  await review();
  const { repositoryId } = await service.register(w.sup);
  return { repositoryId, r: await reviewSubmodules(service, repositoryId) };
}
// `updateLanes` 1: the update observer reads one row at a time, as the one-at-a-time reference of 004 FR-112.
export const withTree = (w: TreeWorld, name: string, body: (service: Service) => Promise<void>, updateLanes?: number) =>
  withService({ name, environment: serviceEnv(w.env), ...(updateLanes === undefined ? {} : { updateLanes }) }, body);

// The most calls that ran at the same time, from the start and the duration of each call.
export function peakOf(calls: readonly { at: number; durationMs?: number }[]): number {
  const edges = calls.flatMap((c) => [[c.at, 1], [c.at + (c.durationMs ?? 0), -1]] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let now = 0;
  let peak = 0;
  for (const [, step] of edges) peak = Math.max(peak, (now += step));
  return peak;
}

// `updateSubmodules` with the token of `r`. `peak`: the most Git processes inside the submodules at once before the reconciliation reads, which read 8 rows at once in every service.
// With `updateLanes` 1, the peak is 1.
export async function updateMeasured(service: Service, sup: string, repositoryId: string, r: SubmoduleReview): Promise<{ response: ServiceResponse; peak: number }> {
  const requestId = sendUpdate(service, repositoryId, r);
  const response = await service.response(requestId);
  const operationId = await service.operationId(requestId);
  const at = (service.progress as { requestId?: string; phase?: string }[]).findIndex((p) => p.requestId === requestId && p.phase === "reconciliation");
  const end = at < 0 ? Number.POSITIVE_INFINITY : service.progressAt[at]!;
  return { response, peak: peakOf(service.runner.calls.filter((c) => c.operationId === operationId && c.at < end && insideSubmodule(sup, c.arguments))) };
}

// Adds the `flatWorld` gitlinks `from` to `to - 1` without a clone, to `.gitmodules` and to the index at `w.leaf.second`. The function that it gives removes them again.
export function addUncloned(w: TreeWorld, from: number, to: number): () => void {
  const list = Array.from({ length: to - from }, (_, k) => from + k);
  const g = (args: string[], input?: string) => ownedGit(gitPath(), FIXTURE_ROOT, w.sup, args, { env: w.env, ...(input === undefined ? {} : { input: Buffer.from(input) }) });
  appendFileSync(join(w.sup, ".gitmodules"), list.map((i) => `[submodule "${flatName(i)}"]\n\tpath = ${countPath(i)}\n\turl = ../leaf.git\n`).join(""));
  g(["update-index", "--add", "--", ".gitmodules"]);
  g(["update-index", "-z", "--index-info"], list.map((i) => `160000 ${w.leaf.second} 0\t${countPath(i)}\0`).join(""));
  return () => {
    g(["update-index", "--force-remove", "-z", "--stdin"], list.map((i) => `${countPath(i)}\0`).join(""));
    g(["checkout", "-q", "HEAD", "--", ".gitmodules"]);
  };
}
