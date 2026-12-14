// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020: the shared steps of the commit option cases (T017 to T035). Real temporary repositories, owned `GIT_CONFIG_GLOBAL`, and the shell double.

import { expect } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { fixtureDir } from "./fixture-root";
import { put } from "./fixtures";
import { commitFacts, copyRepo, git, gitText, outcome, readOk, SUCCEEDED, type CommitFacts } from "./hunk-harness";
import type { Service, ServiceResponse, WorkspaceResult } from "./service-harness";

export const SHELL = ["shell-double"] as const;
export const AUTHOR = { name: "Ada Lovelace", email: "ada@example.invalid" };

export function printOrigins(): void {
  for (const module of ["commit-options", "commit-review", "commit", "reconcile", "commands"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
  printOrigin("../../src/contracts/commit-options.ts", import.meta.dir);
}

let builds = 0;
// `base`, then `second` (the fixup target), then one staged change of `a.txt`.
export function buildRepo(tag: string, staged = true): string {
  const dir = join(fixtureDir(`f020-${tag}-${++builds}`), "repo");
  mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"], ["core.filemode", "false"]] as const) git(dir, ["config", key, value]);
  put(dir, "a.txt", "one\n");
  git(dir, ["add", "--", "a.txt"]);
  git(dir, ["commit", "-q", "--no-verify", "-m", "base"]);
  put(dir, "a.txt", "two\n");
  git(dir, ["add", "--", "a.txt"]);
  git(dir, ["commit", "-q", "--no-verify", "-m", "second subject", "-m", "second body"]);
  if (staged) {
    put(dir, "a.txt", "three\n");
    git(dir, ["add", "--", "a.txt"]);
  }
  return dir;
}

export const oid = (repo: string, rev: string) => gitText(repo, ["rev-parse", "--verify", "-q", rev]).trim();
export const count = (repo: string) => Number(gitText(repo, ["rev-list", "--count", "HEAD"]).trim());

export interface Reviewed {
  read: WorkspaceResult;
  response: ServiceResponse<{ reviewToken?: string; reason?: string; rewritesUpstream?: unknown }>;
  token: string | undefined;
}

export async function review(service: Service, repositoryId: string, payload: object = {}): Promise<Reviewed> {
  const read = await readOk(service, repositoryId);
  const response = await service.request<{ reviewToken?: string }>("reviewCommit", { snapshotId: read.snapshotId, ...payload }, { repositoryId, repositoryGeneration: read.generation });
  return { read, response, token: response.result?.reviewToken };
}

export async function reviewOk(service: Service, repositoryId: string, payload: object = {}): Promise<Reviewed> {
  const r = await review(service, repositoryId, payload);
  expect({ ...outcome(r.response), token: typeof r.token }).toEqual({ ...SUCCEEDED, token: "string" });
  return r;
}

export function commit(service: Service, repositoryId: string, r: Reviewed, message: string, payload: object = {}): Promise<ServiceResponse<{ commitOid?: string; changed?: unknown[] }>> {
  return service.request("commit", { reviewToken: r.token, message, confirmFullScope: true, ...payload }, { repositoryId, repositoryGeneration: r.read.generation });
}

export function read<R>(service: Service, operation: string, repositoryId: string, generation: number, payload: object = {}): Promise<ServiceResponse<R>> {
  return service.request<R>(operation, payload, { repositoryId, repositoryGeneration: generation });
}

// Git's own commit in a copy, without hooks. The facts hold no time.
export function oracle(repo: string, name: string, args: string[], message?: string): CommitFacts {
  const copy = copyRepo(repo, name);
  git(copy, ["commit", "--quiet", "--no-verify", ...args], message === undefined ? {} : { input: Buffer.from(message) });
  return commitFacts(copy);
}

// The commit process of a request: `commit` with `--file=-` or `--fixup=`.
export const isCommitRun = (args: readonly string[]) => args.includes("commit") && (args.includes("--file=-") || args.some((a) => a.startsWith("--fixup=")));
export const commitRuns = (service: Service, from = 0) => service.runner.calls.slice(from).filter((c) => isCommitRun(c.arguments));
