// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T015 to T019: the shared parts of the History navigation service tests. Real disposable repositories, the in-process service.

import { expect } from "bun:test";
import { lstatSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { FIXTURE_ROOT, fixtureDir } from "./fixture-root";
import { startPoints } from "./history-fixtures";
import { fileSha256 } from "./git-oracle";
import { navStream, type NavCommit } from "./history-nav-facts";
import { fits, git, gitPath, gitText, type ViewRow } from "./history-view-harness";
import { openService, type OpenOptions, type Service, type ServiceResponse } from "./service-harness";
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
