// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T042: the fixtures, Git oracles, and requests of the stash action tests (plan.md D15).
// Fixture Git runs with the owned configuration and `FIXED_TIMESTAMPS`, so the same steps in a copy give the same object IDs.

import { expect } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { RunWorkbenchResult } from "../../src/contracts/envelope";
import { fixtureDir } from "./fixture-root";
import { workingFileDigests } from "./git-oracle";
import { copyRepo, git, gitPath, gitText } from "./hunk-harness";
import type { RegistrationResult, Service, ServiceResponse } from "./service-harness";

export const SUCCEEDED = { state: "succeeded", code: undefined };
export const WITH_EFFECTS = { state: "failed-with-effects", code: "FAILED_WITH_EFFECTS" };
export const outcome = (r: { state: string; code?: string }) => ({ state: r.state, code: r.code });
export const refusal = (r: ServiceResponse<unknown>) => ({ ...outcome(r), result: r.result });
export const unavailable = (reason: string) => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason } });
// Git exits 128 on Windows and 1 in WSL for the same `error:` path (research.md "Exit codes differ").
export const NON_ZERO = Array.from({ length: 255 }, (_, i) => i + 1);

export interface Reviewed {
  action: string;
  plan: Record<string, unknown>;
  workbenchToken: string;
}

let builds = 0;
// One commit H with `files` (path to text).
export function committed(name: string, files: Record<string, string>): string {
  const repo = join(fixtureDir(`${name}-${++builds}`), "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  git(repo, ["add", "--", ...Object.keys(files)]);
  git(repo, ["commit", "-q", "--no-verify", "-m", "H"]);
  return repo;
}

// One commit H, then Git's own push of one entry per message, oldest first.
export function stashed(name: string, messages: readonly string[]): string {
  const repo = committed(name, { "f.txt": "base\n" });
  for (const message of messages) push(repo, message);
  return repo;
}

// Each entry holds its message in `f.txt`, so no two W objects are equal. The result is the new `refs/stash` value.
export function push(repo: string, message: string): string {
  writeFileSync(join(repo, "f.txt"), `${message}\n`);
  git(repo, ["stash", "push", "--quiet", "-m", message]);
  return stashOids(repo)[0]!;
}

const hasStash = (repo: string) => gitText(repo, ["rev-parse", "--verify", "-q", "refs/stash"], { allowExit: [0, 1] }) !== "";

// The `%H` of each record that `log -g` shows, newest first. Git refuses `log -g` of an absent `refs/stash`.
export const stashOids = (repo: string): string[] => (hasStash(repo) ? gitText(repo, ["log", "-g", "-z", "--format=%H", "refs/stash", "--"]).split("\0").slice(0, -1) : []);

// Plan.md D15: HEAD, the index, the SHA-256 of each working file, the untracked files, and the stash reflog.
export function stateOf(repo: string) {
  return {
    head: gitText(repo, ["rev-parse", "HEAD"]),
    index: gitText(repo, ["ls-files", "-z", "--stage"]),
    files: workingFileDigests(repo),
    untracked: gitText(repo, ["ls-files", "-z", "--others", "--exclude-standard"]),
    stash: hasStash(repo) ? gitText(repo, ["log", "-g", "-z", "--format=%H%x00%gd%x00%gs", "refs/stash", "--"]) : null,
  };
}

let copies = 0;
export const copyOf = (repo: string) => copyRepo(repo, `stash-copy-${++copies}`);

export async function approved(service: Service, repo: string): Promise<RegistrationResult> {
  const r = await service.register(repo);
  const trust = await service.readTrust(r.repositoryId);
  if (trust.result!.approvalRequired.workbench) expect((await service.approveTrust(r.repositoryId, "stash")).state).toBe("succeeded");
  return r;
}

export const review = (service: Service, r: RegistrationResult, payload: object) => service.request<Reviewed>("reviewWorkbench", payload, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });

export async function reviewed(service: Service, r: RegistrationResult, payload: object): Promise<Reviewed> {
  const response = await review(service, r, payload);
  expect({ ...outcome(response), result: response.state === "succeeded" ? "result" : response.result }).toEqual({ ...SUCCEEDED, result: "result" });
  return response.result!;
}

// Every run result must parse as the contract result. `carried` holds the `message` or `name` of the run (contract Δ3 "Run input", 0.1.8).
export async function run<R>(service: Service, r: RegistrationResult, token: string, carried: object = {}): Promise<ServiceResponse<R>> {
  const response = await service.response<R>(service.send("runWorkbench", { workbenchToken: token, start: true, ...carried }, { repositoryId: r.repositoryId }));
  expect(RunWorkbenchResult.safeParse(response.result).success).toBe(true);
  return response;
}

export const steps = (service: Service, from = 0) =>
  service.runner.calls
    .slice(from)
    .filter((c) => c.environmentPolicy === "integrate")
    .map((c) => [...c.arguments]);

// Plan.md D8 step 2 argv.
export const dropArgs = (position: number) => ["--no-lazy-fetch", "--no-replace-objects", "stash", "drop", "--quiet", `refs/stash@{${position}}`];

// Data-model §8 removal remedy item. The service quotes each value in single quotes (contract §4 "Quoting rule").
export const removedItem = (r: RegistrationResult, oid: string) => ({ oid, command: `& '${gitPath()}' --no-lazy-fetch -C '${r.worktreeRoot.replace(/[\\/]+$/, "")}' stash store '${oid}'` });

// ---- Crafted entries and partial clones (T083, research.md R18) ----

export type Entries = readonly (readonly [mode: string, oid: string, path: string])[];

export const blob = (repo: string, text: string) => gitText(repo, ["hash-object", "-w", "--stdin"], { input: Buffer.from(text) }).trim();

// The tree of `base` (null: the empty tree) plus `entries`. A temporary index file keeps the index of the repository.
// `update-index --cacheinfo` and `write-tree --missing-ok` read no object, so an entry can name a missing blob without creating it.
export function treeWith(repo: string, base: string | null, entries: Entries = []): string {
  const env = { GIT_INDEX_FILE: join(dirname(repo), "fixture-index") };
  rmSync(env.GIT_INDEX_FILE, { force: true });
  git(repo, ["--no-lazy-fetch", "read-tree", ...(base === null ? ["--empty"] : [base])], { env });
  for (const [mode, oid, path] of entries) git(repo, ["--no-lazy-fetch", "update-index", "--add", "--cacheinfo", `${mode},${oid},${path}`], { env });
  const tree = gitText(repo, ["--no-lazy-fetch", "write-tree", "--missing-ok"], { env }).trim();
  rmSync(env.GIT_INDEX_FILE, { force: true });
  return tree;
}

// Git's stash shape (builtin/stash.c `do_create_stash`): I has parent H, U has no parent, and W has parents H, I, and U when U exists.
// W and I are the tree of H plus their entries; U is the empty tree plus its entries, or a given tree. `stash store` puts W on top of the list.
export function storeEntry(repo: string, h: string, parts: { w?: Entries; i?: Entries; u?: Entries | string }, message = "entry"): { w: string; i: string; u: string | null } {
  const commit = (tree: string, parents: string[], text: string) => gitText(repo, ["--no-lazy-fetch", "commit-tree", ...parents.flatMap((p) => ["-p", p]), "-m", text, tree]).trim();
  const i = commit(treeWith(repo, h, parts.i), [h], "index on main");
  const u = parts.u === undefined ? null : commit(typeof parts.u === "string" ? parts.u : treeWith(repo, null, parts.u), [], "untracked files on main");
  const w = commit(treeWith(repo, h, parts.w), [h, i, ...(u === null ? [] : [u])], "WIP on main");
  git(repo, ["--no-lazy-fetch", "stash", "store", "-m", message, w]);
  return { w, i, u };
}

// A blob:none clone of each branch of `server` (git-clone(1) `--filter`). Then the server goes away, so no lazy fetch can fill a missing blob.
export function partialClones(server: string, branches: readonly string[]): string[] {
  git(server, ["config", "uploadpack.allowFilter", "true"]);
  git(server, ["config", "uploadpack.allowAnySHA1InWant", "true"]);
  const clones = branches.map((branch) => {
    const to = join(dirname(server), `clone-${branch}`);
    git(dirname(server), ["clone", "-q", "--no-local", "--filter=blob:none", "-b", branch, "--", pathToFileURL(server).href, to]);
    return to;
  });
  rmSync(server, { recursive: true, force: true });
  return clones;
}

// git-cat-file(1) `-e`: exit 0 only when the object exists.
export const expectMissing = (repo: string, oid: string) => void git(repo, ["--no-lazy-fetch", "cat-file", "-e", oid], { allowExit: NON_ZERO });
