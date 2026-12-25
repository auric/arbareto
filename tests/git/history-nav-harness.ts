// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T015 to T019: the shared parts of the History navigation service tests. Real disposable repositories, the in-process service.

import { expect } from "bun:test";
import { lstatSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { FIXTURE_ROOT, fixtureDir } from "./fixture-root";
import { startPoints } from "./history-fixtures";
import { fileSha256 } from "./git-oracle";
import { FIRST_PARENT_COMMITS, HEADER_COMMITS, navStream, type NavCommit } from "./history-nav-facts";
import { fits, git, gitPath, gitText, type ViewRow } from "./history-view-harness";
import { openService, type OpenOptions, type Service, type ServiceResponse } from "./service-harness";
import { HISTORY_COMMIT_OBJECT_BYTES } from "../../src/contracts/limits";
import { FindHistoryRowResult, OpenHistoryResult, ReadHistoryRowsResult, ResolveRevisionResult, SearchHistoryResult } from "../../src/contracts/envelope";

export async function withService(name: string, body: (service: Service) => Promise<void>, options: Partial<OpenOptions> = {}): Promise<void> {
  const service = await openService({ git: gitPath(), name, watchHints: false, ...options });
  try {
    await body(service);
  } finally {
    await service.dispose();
  }
}

/** A repository with the imported commits and `main` checked out. */
export function buildRepo(name: string, stream: Buffer, labels: readonly { mark: number; label: string }[]): { repo: string; oid: (label: string) => string; label: (oid: string) => string } {
  const repo = fixtureDir(`${name}/repo`);
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["-c", "core.ignorecase=false", "fast-import", "--quiet", "--export-marks=.git/arbareto-marks"], { input: stream });
  const marksFile = join(repo, ".git", "arbareto-marks");
  const marks = new Map(readFileSync(marksFile, "utf8").trim().split("\n").map((l) => l.split(" ") as [string, string]));
  rmSync(marksFile);
  git(repo, ["reset", "-q", "--hard"]);
  const byLabel = new Map(labels.map((c) => [c.label, marks.get(`:${c.mark}`)!]));
  const byOid = new Map([...byLabel].map(([l, o]) => [o, l]));
  return { repo, oid: (label) => byLabel.get(label)!, label: (oid) => byOid.get(oid) ?? oid };
}

export const navRepo = (name: string, commits: readonly NavCommit[]) => buildRepo(name, navStream(commits), commits);

/** Git's own `rev-list` with `args` over `starts` (the view start points by default). */
export function revList(repo: string, args: readonly string[], starts: readonly string[] = startPoints(gitPath(), FIXTURE_ROOT, repo)): string[] {
  const at = args.indexOf("rev-list");
  const dash = args.indexOf("--") < 0 ? args.length : args.indexOf("--");
  return gitText(repo, ["--no-optional-locks", ...args.slice(0, at), "rev-list", ...args.slice(at + 1, dash), "--stdin", ...args.slice(dash)], { input: Buffer.from(starts.map((s) => `${s}\n`).join("")) })
    .split("\n")
    .filter((l) => l !== "");
}

export type NavOpened = { viewId: string; scope: string; startCount: number; firstParent: boolean; missingRefs: string[] };

export async function openNav(service: Service, repositoryId: string, generation: number, payload: object): Promise<ServiceResponse<NavOpened>> {
  const response = await service.request<NavOpened>("openHistory", payload, { repositoryId, repositoryGeneration: generation });
  if (response.result !== undefined) fits(OpenHistoryResult, response.result);
  return response;
}

/** Loads the whole view and returns every row. */
export async function loadAll(service: Service, repositoryId: string, viewId: string, text: "none" | "rows" | "details" = "none"): Promise<ViewRow[]> {
  const loaded = await service.request<{ rows: number; complete: boolean }>("loadHistory", { viewId, need: { end: true } }, { repositoryId });
  expect({ state: loaded.state, code: loaded.code, complete: loaded.result?.complete }).toEqual({ state: "succeeded", code: undefined, complete: true });
  const out: ViewRow[] = [];
  while (out.length < loaded.result!.rows) {
    const page = await service.request<{ rows: ViewRow[] }>("readHistoryRows", { viewId, mode: "full", at: { row: out.length }, count: text === "details" ? 1 : 512, text }, { repositoryId });
    fits(ReadHistoryRowsResult, page.result);
    expect(page.state).toBe("succeeded");
    out.push(...page.result!.rows);
  }
  return out;
}

/** Starts a search and returns its `searchId` and its response. */
export async function searchNav(service: Service, repositoryId: string, payload: object): Promise<{ searchId: string; response: ServiceResponse<{ matches?: number; reason?: string; field?: string }> }> {
  const request = service.send("searchHistory", payload, { repositoryId });
  const searchId = await service.operationId(request);
  const response = await service.response<{ matches?: number; reason?: string; field?: string }>(request);
  if (response.result !== undefined) fits(SearchHistoryResult, response.result);
  return { searchId, response };
}

/** Every filter-mode row of a finished search. */
export async function filterAll(service: Service, repositoryId: string, viewId: string, searchId: string, matches: number): Promise<ViewRow[]> {
  const out: ViewRow[] = [];
  while (out.length < matches) {
    const page = await service.request<{ rows: ViewRow[] }>("readHistoryRows", { viewId, mode: "filter", searchId, at: { row: out.length }, count: 512, text: "none" }, { repositoryId });
    fits(ReadHistoryRowsResult, page.result);
    expect(page.state).toBe("succeeded");
    out.push(...page.result!.rows);
  }
  return out;
}

export async function resolveNav(service: Service, repositoryId: string, text: string): Promise<ServiceResponse<{ oid?: string; reason?: string }>> {
  const response = await service.request<{ oid?: string; reason?: string }>("resolveRevision", { text }, { repositoryId });
  if (response.result !== undefined) fits(ResolveRevisionResult, response.result);
  return response;
}

export type Found = { target: "found"; row: number; wrapped: boolean } | { target: "none"; searched: number; complete: boolean };
export async function findNav(service: Service, repositoryId: string, payload: object): Promise<ServiceResponse<Found>> {
  const response = await service.request<Found>("findHistoryRow", payload, { repositoryId });
  if (response.result !== undefined) fits(FindHistoryRowResult, response.result);
  return response;
}

/** SC-012: the SHA-256 of every file of the repository, `.git` included. */
export function repoBytes(repo: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string, prefix: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const stat = lstatSync(path);
      if (stat.isDirectory()) walk(path, `${prefix}${name}/`);
      else out[`${prefix}${name}`] = fileSha256(path);
    }
  };
  walk(repo, "");
  return out;
}

// ---- Fixtures that the native cases and tests/wsl/history-nav-wsl.test.ts share ----

// The headers fixture plus dated commits: "skew" is older than its parent and its child (research.md R4).
export const DATED_COMMITS: readonly NavCommit[] = [
  ...HEADER_COMMITS,
  { mark: 20, ref: "refs/heads/dated", label: "d-a", time: 1_700_000_900, from: 1 },
  { mark: 21, ref: "refs/heads/dated", label: "d-skew", time: 1_600_000_000, from: 20 },
  { mark: 22, ref: "refs/heads/dated", label: "d-c", time: 1_700_001_000, from: 21 },
];

export type Fields = { text?: string; author?: string; committer?: string; since?: number; until?: number; paths?: string[] };

export const FIELD_CASES: readonly Fields[] = [
  { author: "євген" },
  { author: "ЄВГЕН" },
  { author: "Євген" },
  { author: "E2@EXAMPLE.ORG" },
  { author: "a.*b [x]" },
  { author: "1700000500" },
  { author: "ß" },
  { author: "ẞ" },
  { committer: "ґанна" },
  { committer: "ЄІЇҐẞ" },
  { since: 1_700_000_300 },
  { until: 1_700_000_500 },
  { since: 1_700_000_300, until: 1_700_000_500 },
  // Plain `--since` stops at "d-skew" and hides "d-a"; `--since-as-filter` visits every commit.
  { since: 1_700_000_800 },
  { author: "євген", committer: "ґанна" },
  { author: "євген", since: 1_700_000_250 },
  { committer: "ґанна", until: 1_700_000_300 },
  { text: "fix", author: "євген" },
  { text: "o", author: "є", committer: "fixture", since: 1_700_000_000, until: 1_700_001_000 },
];

// Two merges on main, a side branch that is also a start point, and a merge whose second parent is newer than the merge.
export const MERGE_COMMITS: readonly NavCommit[] = [
  ...FIRST_PARENT_COMMITS,
  { mark: 6, ref: "refs/heads/topic", label: "T1", time: 2_600, from: 2, message: "topic fix" },
  { mark: 7, label: "M2", time: 5_000, from: 4, merge: [6], message: "merge topic" },
  { mark: 8, label: "C", time: 6_000, from: 7, message: "fix on main" },
];

export const FIND_ROWS = 10_000;
const WORDS = ["alpha", "beta", "gamma", "Delta", "epsilon", "zeta", "eta"];

// 10,000 commits on one line. Special subjects sit at fixed rows from the top (row = FIND_ROWS - 1 - index).
export function findCommits(): NavCommit[] {
  const out: NavCommit[] = [];
  for (let i = 0; i < FIND_ROWS; i++) {
    let message: string | Uint8Array = `${WORDS[(i * 7919) % WORDS.length]} ${i}`;
    if (i === 10) message = "wrapme only here";
    if (i === 20) message = Uint8Array.from([0xff, 0xfe, 0x61, 0x62, 0x63]);
    if (i === 30) message = "ßeta sharp";
    if (i === 31) message = "SSeta upper";
    if (i === 40) message = `huge ${"x".repeat(HISTORY_COMMIT_OBJECT_BYTES)}`;
    out.push({ mark: i + 1, label: `c${i}`, time: 1_000_000 + i, ...(i === 0 ? {} : { from: i }), message });
  }
  return out;
}

// Git's subjects of the view rows, decoded as the service decodes them (invalid bytes become U+FFFD).
export const SUBJECT_ARGS = ["log", "--date-order", "--format=%s%x00", "main"];
export function subjectsOf(out: Buffer): string[] {
  const parts: string[] = [];
  let at = 0;
  for (let nul = out.indexOf(0); nul >= 0; nul = out.indexOf(0, at)) {
    parts.push(new TextDecoder().decode(out.subarray(at, nul)).replace(/^\n/, ""));
    at = nul + 1;
  }
  return parts;
}

// Contract Δ5 reference function. `large` rows have no subject and never match.
export function reference(list: readonly (string | null)[], from: number, prefix: string, direction: "down" | "up"): Found {
  const n = list.length;
  const step = direction === "down" ? 1 : -1;
  for (let k = 0; k < n; k++) {
    const i = (((from + step * k) % n) + n) % n;
    const s = list[i];
    if (s !== null && s !== undefined && s.toLowerCase().startsWith(prefix.toLowerCase())) return { target: "found", row: i, wrapped: step === 1 ? from + k >= n : from - k < 0 };
  }
  return { target: "none", searched: n, complete: true };
}
