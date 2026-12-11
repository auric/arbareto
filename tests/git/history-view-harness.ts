// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Shared steps of the feature 002 view and search tests T022, T023, T024, and T032 to T034 (plan.md P3, P5). The oracles run the test Git and share no code with `src/git-service/history-view.ts`.

import { expect } from "bun:test";
import { cpSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import { LoadHistoryResult, OpenHistoryResult, ReadHistoryRowsResult, SearchHistoryResult } from "../../src/contracts/envelope";
import { HISTORY_PARENTS_PER_COMMIT } from "../../src/contracts/limits";
import { MATCHING_PROBE_COMMITS } from "../../src/contracts/matching-probe";
import { EMPTY_STATE, layoutStep, type Cell } from "../../src/git-service/history-layout";
import { printOrigin } from "../origin";
import { FIXTURE_ROOT, fixturePath, ownedGit, type OwnedGitOptions } from "./fixture-root";
import { GIT } from "./git-binary";
import { largeFixture, startPoints, type LargeSpec } from "./history-fixtures";
import type { BunRunner } from "./bun-runner";
import type { OpenedHistory, Service, ServiceResponse } from "./service-harness";

printOrigin("../../src/git-service/history-view.ts", import.meta.dir);
printOrigin("../../src/git-service/session.ts", import.meta.dir);

export const gitPath = (): string => {
  if (GIT === null) throw new Error("Git executable absent");
  return GIT;
};

export const git = (repo: string, args: string[], options: OwnedGitOptions = {}) => ownedGit(gitPath(), FIXTURE_ROOT, repo, args, options);
export const gitText = (repo: string, args: string[], options: OwnedGitOptions = {}) => git(repo, args, options).toString("utf8");

export type Opened = OpenedHistory;
export interface Loaded {
  rows: number;
  complete: boolean;
  reason?: string;
  remedy?: { text: string; command: string | null };
}
export type RowsResult = { target: "found" | "unknown" | "none"; rows?: ViewRow[]; cut?: boolean; rowCount: number; lanes: number; complete: boolean; bytes: number };
export interface ViewRow {
  index: number;
  oid: string;
  parents: string[];
  cell: Cell | null;
  reducedParents?: { oid: string; skip: boolean }[];
  reducedParentCount?: number;
  reducedSkips?: boolean;
  labels: { kind: string; name: string; invalidUtf8: boolean }[];
  checkout: boolean;
  match?: boolean | null;
  subject?: string;
  author?: { name: string; email: string };
  date?: number;
  encoding?: string | null;
  invalidUtf8?: boolean;
  textLimit?: true;
  body?: string;
  bodyCut?: boolean;
  committer?: { name: string; email: string };
  committerDate?: number;
  children?: string[];
}
export type Need = { row: number } | { oid: string } | { end: true };
export type At = { row: number } | { oid: string } | { end: true } | { match: "next" | "previous"; from: number };

// A copy of the cached large fixture in the owned fixture root. The cache stays unchanged.
export function copyLarge(spec: LargeSpec, commitGraph: boolean, name: string): string {
  const dest = fixturePath(name);
  cpSync(largeFixture(gitPath(), spec, commitGraph).repo, dest, { recursive: true });
  return dest;
}

export interface OracleRow {
  oid: string;
  parents: string[];
}

// One uninterrupted `rev-list --parents --date-order --stdin` of `starts`, the contract Δ3 view order.
export function oracle(repo: string, starts: readonly string[] = startPoints(gitPath(), FIXTURE_ROOT, repo)): OracleRow[] {
  const out = gitText(repo, ["--no-optional-locks", "rev-list", "--parents", "--date-order", "--stdin"], { input: Buffer.from(starts.map((s) => `${s}\n`).join("")) });
  return out
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => {
      const [oid, ...parents] = l.split(" ");
      return { oid: oid!, parents };
    });
}

// Feature 015 FR-026: parents 2 and 3 of the newest stash commit W that no other start reaches. The other starts are every ref of
// `refs/heads`, `refs/remotes`, and `refs/tags` that peels to a commit, HEAD, parent 1 of W, and the other candidate parent. Plain `rev-list` only.
export function hiddenStashParents(repo: string): string[] {
  const w = gitText(repo, ["for-each-ref", "--format=%(objectname)", "refs/stash"]).trim();
  if (w === "") return [];
  const parents = gitText(repo, ["rev-list", "--parents", "-n", "1", w]).trim().split(" ").slice(1);
  const names = gitText(repo, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes", "refs/tags"]).split("\n").filter((l) => l !== "");
  const peeled = gitText(repo, ["cat-file", "--batch-check=%(objectname) %(objecttype)"], { input: Buffer.from(names.map((n) => `${n}^{}\n`).join("")) })
    .split("\n")
    .filter((l) => l.endsWith(" commit"))
    .map((l) => l.split(" ")[0]!);
  const others = [...peeled, gitText(repo, ["rev-parse", "HEAD"]).trim(), ...parents.slice(0, 1)];
  const candidates = parents.slice(1, 3);
  return candidates.filter((c) => !gitText(repo, ["rev-list", ...others, ...candidates.filter((x) => x !== c), "--"]).split("\n").includes(c));
}

// The T009 fold: `layoutStep` over every row from the empty state.
export function fold(rows: readonly OracleRow[], shallow: ReadonlySet<string> = new Set()): Cell[] {
  let state = EMPTY_STATE;
  return rows.map((row) => {
    const step = layoutStep(state, { oid: row.oid, parents: row.parents, shallow: shallow.has(row.oid) });
    state = step.state;
    return step.cell;
  });
}

// The filter rows of SC-008 by brute force. A nearest matching ancestor has no other match on some parent path (FR-033).
// The reduced parents of a match are its nearest matching ancestors in stream order. Each cell is the T009 fold over the matches.
// A skip edge marks its node-to-bottom segment with `skip: true` (FR-034). A match with Git parents has no root mark.
// `reduced` holds all reduced parents of each match (data-model §7).
export type Reduced = { oid: string; skip: boolean }[];
export function filterOracle(view: readonly OracleRow[], matches: ReadonlySet<string>, shallow: ReadonlySet<string>): { oids: string[]; cells: Cell[]; reduced: Reduced[] } {
  const index = new Map(view.map((r, i) => [r.oid, i]));
  const matchRows = view.flatMap((r, i) => (matches.has(r.oid) ? [i] : []));
  let state = EMPTY_STATE;
  const reduced: Reduced[] = [];
  const cells = matchRows.map((m) => {
    const parents = new Set(view[m]!.parents.map((p) => index.get(p)!));
    const nearest = new Map<number, boolean>();
    const seen = new Set<number>();
    const queue = [...parents];
    while (queue.length > 0) {
      const x = queue.pop()!;
      if (seen.has(x)) continue;
      seen.add(x);
      if (matches.has(view[x]!.oid)) nearest.set(x, parents.has(x));
      else queue.push(...view[x]!.parents.map((p) => index.get(p)!));
    }
    const targets = [...nearest].sort((a, b) => a[0] - b[0]);
    reduced.push(targets.map(([x, direct]) => ({ oid: view[x]!.oid, skip: !direct })));
    const step = layoutStep(state, { oid: view[m]!.oid, parents: targets.map(([x]) => view[x]!.oid), shallow: shallow.has(view[m]!.oid) });
    state = step.state;
    let k = 0;
    const segments = step.cell.segments.map((s) => (s.shape === "line" && s.from.at === "node" && !targets[k++]![1] ? { ...s, skip: true as const } : s));
    return { ...step.cell, segments, marks: view[m]!.parents.length > 0 ? [] : step.cell.marks };
  });
  return { oids: matchRows.map((m) => view[m]!.oid), cells, reduced };
}

// The cells that differ from the oracle, by match index.
export const wrongCells = (got: readonly ViewRow[], cells: readonly Cell[]) => got.flatMap((r, q) => (Bun.deepEquals(r.cell, cells[q], true) ? [] : [q]));
// Contract Δ3: the row fields of all reduced parents. The list stops at HISTORY_PARENTS_PER_COMMIT.
export const reducedFields = (all: Reduced | undefined) => (all === undefined ? undefined : { reducedParents: all.slice(0, HISTORY_PARENTS_PER_COMMIT), reducedParentCount: all.length, reducedSkips: all.some((p) => p.skip) });
export const rowReduced = (r: ViewRow) => (r.reducedParents === undefined && r.reducedParentCount === undefined && r.reducedSkips === undefined ? undefined : { reducedParents: r.reducedParents, reducedParentCount: r.reducedParentCount, reducedSkips: r.reducedSkips });
// The reduced fields that differ from the oracle, by match index.
export const wrongReduced = (got: readonly ViewRow[], reduced: readonly Reduced[]) => got.flatMap((r, q) => (Bun.deepEquals(rowReduced(r), reducedFields(reduced[q]), true) ? [] : [q]));

// Each result must fit its contract schema.
export function fits(schema: z.ZodType, value: unknown): void {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(`result breaks its schema: ${JSON.stringify(parsed.error.issues).slice(0, 2000)}`);
}

export async function openView(service: Service, repositoryId: string, generation: number, scope: "all" | "current" = "all"): Promise<ServiceResponse<Opened>> {
  const response = await service.request<Opened>("openHistory", { scope }, { repositoryId, repositoryGeneration: generation });
  if (response.result !== undefined) fits(OpenHistoryResult, response.result);
  return response;
}

export async function opened(service: Service, repositoryId: string, generation: number, scope: "all" | "current" = "all"): Promise<Opened> {
  const response = await openView(service, repositoryId, generation, scope);
  expect({ state: response.state, code: response.code }).toEqual({ state: "succeeded", code: undefined });
  return response.result!;
}

export async function load(service: Service, repositoryId: string, viewId: string, need: Need): Promise<ServiceResponse<Loaded>> {
  const response = await service.request<Loaded>("loadHistory", { viewId, need }, { repositoryId });
  if (response.result !== undefined) fits(LoadHistoryResult, response.result);
  return response;
}

export async function rows(service: Service, repositoryId: string, viewId: string, at: At, count = 512, text: "none" | "rows" | "details" = "none", extra: object = {}): Promise<ServiceResponse<RowsResult>> {
  const response = await service.request<RowsResult>("readHistoryRows", { viewId, mode: "full", at, count, text, ...extra }, { repositoryId });
  if (response.result !== undefined) fits(ReadHistoryRowsResult, response.result);
  return response;
}

// Every row of the view, in pages of `page` rows.
export async function allRows(service: Service, repositoryId: string, viewId: string, total: number, page = 512): Promise<ViewRow[]> {
  const out: ViewRow[] = [];
  while (out.length < total) {
    const response = await rows(service, repositoryId, viewId, { row: out.length }, page);
    expect({ state: response.state, target: response.result?.target }).toEqual({ state: "succeeded", target: "found" });
    out.push(...response.result!.rows!);
  }
  return out;
}

// Scroll loads (plan.md D6): each asks for the loaded row count, until the view is complete or a load ends otherwise.
export async function loadSteps(service: Service, repositoryId: string, viewId: string, first = 0): Promise<ServiceResponse<Loaded>[]> {
  const steps: ServiceResponse<Loaded>[] = [];
  let need = first;
  for (;;) {
    const step = await load(service, repositoryId, viewId, { row: need });
    steps.push(step);
    if (step.state !== "succeeded" || step.result!.complete) return steps;
    need = step.result!.rows;
  }
}

export const isLoad = (call: { arguments: readonly string[] }) => call.arguments.includes("rev-list") && call.arguments.includes("--parents") && call.arguments.includes("--stdin");
export const isReplaceRead = (call: { arguments: readonly string[] }) => call.arguments.at(-1) === "refs/replace" && call.arguments.length === 5;
export const isTextRead = (call: { arguments: readonly string[] }) => call.arguments.includes("--batch-command");
// Contract Δ3 "Matching probe": every probe step names its own folder with `init` or `--git-dir=`. The WSL probe is one `matchingProbe` script run.
export const isProbe = (call: { arguments: readonly string[]; script?: string }) => call.script === "matchingProbe" || call.arguments[1] === "init" || (call.arguments[1] ?? "").startsWith("--git-dir=");
export const isSearch = (call: { arguments: readonly string[]; script?: string }) => !isProbe(call) && call.arguments.some((a) => a.startsWith("--grep="));

export const probeOidsOf = (labels: readonly string[]) => labels.map((label) => MATCHING_PROBE_COMMITS.find((c) => c.label === label)!.oid).toSorted();
export const probeLabel = (oid: string) => MATCHING_PROBE_COMMITS.find((c) => c.oid === oid)?.label ?? oid;

// SC-007: each FR-023 and FR-024 case with the labels of the probe commits that the text must match (src/contracts/matching-probe.ts).
const LEGACY = "windows-1251 Виправлення";
export const SC007_CASES: [string, string[]][] = [
  ["Виправлення", ["виправлення", "ВИПРАВЛЕННЯ", LEGACY]],
  ["ВИПРАВЛЕННЯ", ["виправлення", "ВИПРАВЛЕННЯ", LEGACY]],
  ["є", ["є", "Є"]],
  ["Є", ["є", "Є"]],
  ["і", ["і", "І"]],
  ["І", ["і", "І"]],
  ["ї", ["ї", "Ї"]],
  ["Ї", ["ї", "Ї"]],
  ["ґ", ["ґ", "Ґ"]],
  ["Ґ", ["ґ", "Ґ"]],
  ["ß", ["ß", "ẞ"]],
  ["ẞ", ["ß", "ẞ"]],
  ["SS", ["SS"]],
];

// A finished search, or a refusal (contract Δ3 `searchHistory`).
export type Searched = { matches?: number; shallow?: boolean; reason?: string; remedy?: { text: string; command: string | null } };

export async function search(service: Service, repositoryId: string, viewId: string, text: string): Promise<ServiceResponse<Searched>> {
  const response = await service.request<Searched>("searchHistory", { viewId, text }, { repositoryId });
  if (response.result !== undefined) fits(SearchHistoryResult, response.result);
  return response;
}

// `rows` in mode `filter`, or in mode `full` with `searchId` for the highlight rows.
export const filterRows = (service: Service, repositoryId: string, viewId: string, searchId: string, at: At, count = 512, text: "none" | "rows" | "details" = "none") =>
  rows(service, repositoryId, viewId, at, count, text, { mode: "filter", searchId });
export const markedRows = (service: Service, repositoryId: string, viewId: string, searchId: string, at: At, count = 512, text: "none" | "rows" | "details" = "none") =>
  rows(service, repositoryId, viewId, at, count, text, { searchId });

// Every filter row of a finished search, in pages of 512 matches.
export async function allFilterRows(service: Service, repositoryId: string, viewId: string, searchId: string, total: number): Promise<ViewRow[]> {
  const out: ViewRow[] = [];
  while (out.length < total) {
    const response = await filterRows(service, repositoryId, viewId, searchId, { row: out.length });
    expect({ state: response.state, target: response.result?.target }).toEqual({ state: "succeeded", target: "found" });
    out.push(...response.result!.rows!);
  }
  return out;
}

// One `rev-list --grep` run with the contract Δ3 search options and the view start points: Git's own match order (spec SC-008).
export function grepOracle(repo: string, text: string, starts: readonly string[] = startPoints(gitPath(), FIXTURE_ROOT, repo)): string[] {
  const args = ["--no-optional-locks", "-c", "i18n.logOutputEncoding=UTF-8", "rev-list", "--date-order", "--fixed-strings", "--regexp-ignore-case", `--grep=${text}`, "--stdin"];
  const out = gitText(repo, args, { input: Buffer.from(starts.map((s) => `${s}\n`).join("")), env: { LC_ALL: "C.UTF-8" } });
  return out.split("\n").filter((l) => l !== "");
}

// tasks.md "Test harness rules": no commit-graph file may appear (SC-013, FR-044).
export function commitGraphFiles(repo: string): string[] {
  const info = join(gitText(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim(), "objects", "info");
  return ["commit-graph", "commit-graphs"].map((name) => join(info, name)).filter((path) => existsSync(path));
}

// Bounded poll of the shell double.
export async function waitFor(what: string, found: () => boolean, timeoutMs = 30_000): Promise<void> {
  const until = performance.now() + timeoutMs;
  while (!found()) {
    if (performance.now() > until) throw new Error(`${what}: not seen within ${timeoutMs} ms`);
    await Bun.sleep(5);
  }
}

// The recorded processes of the double that still run.
export const liveProcesses = (runner: BunRunner) => runner.liveRecorded();
