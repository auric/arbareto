// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 WP3 test harness (tasks.md T016 to T020, T059 to T062): History fixtures, the listing and patch reads, the review and the run, and the Git oracles of plan.md D13.
// Every repository lives below the owned fixture root, with an owned global configuration. Fixtures build their bytes with Bun writes, never `sed -i` (research.md R2 P7).

import { expect } from "bun:test";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { RunWorkbenchResult } from "../../src/contracts/envelope";
import { faGit, write } from "./file-actions-fixtures";
import { fixtureDir } from "./fixture-root";
import { workingFileDigests } from "./git-oracle";
import { copyRepo, gitPath, gitPathOf, readOk } from "./hunk-harness";
import { load } from "./history-view-harness";
import type { Service, ServiceResponse, WorkspaceResult } from "./service-harness";

export const TIMEOUT_MS = 300_000;
export const MIB = 1024 * 1024;
export const NONE = { reverted: 0, "unstaged-only": 0, "not-changed": 0, "changed-outside": 0, "not-started": 0 };
// The line-ending keys and `core.filemode` of `tests/git/fixtures.ts` `lineEndings`.
const LINE_ENDINGS: [string, string][] = [
  ["core.autocrlf", "false"],
  ["core.eol", "lf"],
  ["core.safecrlf", "false"],
  ["core.filemode", "false"],
];

export type Files = Record<string, string | Uint8Array | null>;
export type HistoryAction = "history-revert-files" | "history-reset-files" | "history-revert-lines" | "history-cherry-pick-files" | "history-reset-to-commit-files" | "history-cherry-pick-lines";
export type RunResult = { action: string; counts: typeof NONE; files: { fileId: number; outcome: string; code?: string; reason?: string }[]; foldersCreated: string[]; index: string; reason?: string };
export type Reviewed = { action: string; plan: Record<string, unknown>; workbenchToken: string };

let builds = 0;
export const g = (repo: string, args: string[], input?: string | Uint8Array, allowExit?: number[]) => faGit(gitPath(), repo, args, { ...(input === undefined ? {} : { input }), ...(allowExit === undefined ? {} : { allowExit }) });
export const text = (repo: string, args: string[]) => g(repo, args).toString("utf8");
export const b64 = (path: string | Uint8Array) => Buffer.from(path).toString("base64");
export const sha256 = (bytes: Uint8Array | string) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
export const blob = (repo: string, content: string | Uint8Array) => g(repo, ["hash-object", "-w", "--no-filters", "--stdin"], content).toString("utf8").trim();
export const lines = (n: number, edits: Record<number, string> = {}, eol = "\n") => Array.from({ length: n }, (_, i) => `${edits[i + 1] ?? `line ${i + 1}`}${eol}`).join("");

// A new repository with the fixture line-ending keys and `config`.
export function init(name: string, config: [string, string][] = []): string {
  const repo = join(fixtureDir(`f012-${name}-${++builds}`), "repo");
  mkdirSync(repo, { recursive: true });
  g(repo, ["init", "-q", "-b", "main"]);
  for (const [key, value] of [...LINE_ENDINGS, ...config]) g(repo, ["config", key, value]);
  return repo;
}

// Writes `files` (null deletes) and commits every change. Returns the commit ID.
export function commit(repo: string, files: Files, message = "c"): string {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) rmSync(join(repo, ...path.split("/")), { force: true });
    else write(repo, path, content);
  }
  g(repo, ["add", "-A"]);
  g(repo, ["commit", "-q", "--no-verify", "--allow-empty", "-m", message]);
  return text(repo, ["rev-parse", "HEAD"]).trim();
}

// P = `before`, C = `change`, then `later` commits on `main`. With `branch`, C lands on that branch, and `main` stays at P.
export function fixture(name: string, before: Files, change: Files, later: Files[] = [], config: [string, string][] = [], branch?: string): { repo: string; c: string } {
  const repo = init(name, config);
  commit(repo, before, "P");
  if (branch !== undefined) g(repo, ["checkout", "-q", "-b", branch]);
  const c = commit(repo, change, "C");
  if (branch !== undefined) g(repo, ["checkout", "-q", "main"]);
  for (const files of later) commit(repo, files, "later");
  return { repo, c };
}

export const put = (repo: string, files: Files) => {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) rmSync(join(repo, ...path.split("/")), { force: true, recursive: true });
    else write(repo, path, content);
  }
};
export const stage = (repo: string, ...paths: string[]) => g(repo, ["--literal-pathspecs", "add", "-A", "--", ...paths]);

// The index entries and every working file digest.
export const indexOf = (repo: string) => g(repo, ["ls-files", "--stage", "-z"]).toString("latin1");
export const state = (repo: string) => ({ index: indexOf(repo), raw: sha256(readFileSync(gitPathOf(repo, "index"))), files: workingFileDigests(repo) });
export const visible = (repo: string) => ({ index: indexOf(repo), files: workingFileDigests(repo) });
export const entryOf = (repo: string, path: string): { mode: string; oid: string } | "absent" => {
  const m = /^([0-7]{6}) ([0-9a-f]{40}) 0\t/.exec(g(repo, ["ls-files", "--stage", "-z", "--", path]).toString("latin1"));
  return m === null ? "absent" : { mode: m[1]!, oid: m[2]! };
};

// Git's own commands on a copy (plan.md D13). The copy keeps the index and the working files of `repo`. Each command must exit 0.
export function oracle(repo: string, ...commands: string[][]): { index: string; files: Record<string, string> } {
  const copy = copyRepo(repo, `f012-oracle-${++builds}`);
  for (const c of commands) g(copy, c);
  return visible(copy);
}

// The dirty-fixture oracle of plan.md D13: one copy commits the index state, one copy the working state. Each runs `command` and gives the path's entry and working digest.
export function dirtyOracle(repo: string, command: string[], path: string): { index: { mode: string; oid: string } | "absent"; working: string } {
  const at = (copy: string) => ({ entry: entryOf(copy, path), digest: workingFileDigests(copy)[path] ?? "absent" });
  const indexCopy = copyRepo(repo, `f012-dirty-index-${++builds}`);
  g(indexCopy, ["commit", "-q", "--no-verify", "--allow-empty", "-m", "index state"]);
  g(indexCopy, ["checkout", "-q", "--", "."]);
  g(indexCopy, command);
  const workCopy = copyRepo(repo, `f012-dirty-work-${++builds}`);
  g(workCopy, ["add", "-A"]);
  g(workCopy, ["commit", "-q", "--no-verify", "--allow-empty", "-m", "working state"]);
  g(workCopy, command);
  return { index: at(indexCopy).entry, working: at(workCopy).digest };
}

export interface Viewed {
  repositoryId: string;
  generation: number;
  viewId: string;
}

// Registers `repo`, opens a History view of all refs, and loads every row (feature 005 `readCommitChanges` needs the row).
export async function viewOf(service: Service, repo: string): Promise<Viewed> {
  const { repositoryId, generation } = await service.register(repo);
  return { repositoryId, generation, viewId: await openView(service, repositoryId, generation) };
}

async function openView(service: Service, repositoryId: string, generation: number): Promise<string> {
  const opened = await service.request<{ viewId: string }>("openHistory", { scope: "all" }, { repositoryId, repositoryGeneration: generation });
  expect(opened.state).toBe("succeeded");
  const viewId = opened.result!.viewId;
  expect((await load(service, repositoryId, viewId, { end: true })).state).toBe("succeeded");
  return viewId;
}

export interface Listed {
  changesId: string;
  files: { fileId: number; status: string; pathBytes: string; oldPathBytes?: string; kind: string }[];
  base: { kind: string; oid?: string };
}

// A fixture commit or a run can move the repository generation, and a new generation needs a new History view.
export async function listingOf(service: Service, v: Viewed, oid: string, parent = 0): Promise<Listed> {
  const read = await readOk(service, v.repositoryId);
  if (read.generation !== v.generation) {
    v.generation = read.generation;
    v.viewId = await openView(service, v.repositoryId, v.generation);
  }
  const response = await service.request<Listed>("readCommitChanges", { viewId: v.viewId, oid, parent }, { repositoryId: v.repositoryId, repositoryGeneration: v.generation });
  expect({ state: response.state, code: response.code }).toEqual({ state: "succeeded", code: undefined });
  return response.result!;
}

export const idOf = (l: Listed, path: string) => {
  const f = l.files.find((x) => x.pathBytes === b64(path));
  if (f === undefined) throw new Error(`no listing file ${path}`);
  return f.fileId;
};

export type Shown = { patchId: string; patch: string | null; binary: boolean };
export async function shownOf(service: Service, v: Viewed, l: Listed, path: string): Promise<Shown> {
  const response = await service.request<Shown>("readCommitFile", { changesId: l.changesId, fileId: idOf(l, path) }, { repositoryId: v.repositoryId, repositoryGeneration: v.generation });
  expect({ state: response.state, code: response.code }).toEqual({ state: "succeeded", code: undefined });
  return response.result!;
}

// The 1-based ordinals of the `+` and `-` lines of hunk `k` of a base64 patch (004 data-model §6).
export function changeLines(patch: string, k: number): number[] {
  const hunks = Buffer.from(patch, "base64").toString("latin1").split(/\n(?=@@ )/).slice(1);
  const body = hunks[k]!.split("\n").slice(1);
  return body.flatMap((l, i) => (l[0] === "+" || l[0] === "-" ? [i + 1] : []));
}

// Builds the payload of `action` for `paths` (files) or for one file with a hunk and lines.
export async function payloadOf(service: Service, v: Viewed, action: HistoryAction, l: Listed, paths: string[], read: WorkspaceResult, line?: { hunk: number; lines?: number[]; shown?: Shown }): Promise<Record<string, unknown>> {
  const common = { action, snapshotId: read.snapshotId, changesId: l.changesId };
  if (line === undefined) return { ...common, fileIds: paths.map((p) => idOf(l, p)) };
  const shown = line.shown ?? (await shownOf(service, v, l, paths[0]!));
  return { ...common, fileId: idOf(l, paths[0]!), patchId: shown.patchId, hunk: line.hunk, ...(line.lines === undefined ? {} : { lines: line.lines }) };
}

export async function review(service: Service, v: Viewed, payload: Record<string, unknown>, read?: WorkspaceResult): Promise<ServiceResponse<Reviewed>> {
  const r = read ?? (await readOk(service, v.repositoryId));
  return service.request<Reviewed>("reviewWorkbench", { ...payload, snapshotId: r.snapshotId }, { repositoryId: v.repositoryId, repositoryGeneration: r.generation });
}

export async function run(service: Service, v: Viewed, token: string): Promise<ServiceResponse<RunResult>> {
  const response = await service.response<RunResult>(service.send("runWorkbench", { workbenchToken: token, start: true }, { repositoryId: v.repositoryId }));
  if (response.result !== undefined) expect(RunWorkbenchResult.safeParse(response.result).success).toBe(true);
  return response;
}

export const refusal = (response: ServiceResponse<unknown>) => ({ state: response.state, code: response.code, result: response.result });

// One review and its run. The review must succeed.
export async function act(service: Service, v: Viewed, action: HistoryAction, oid: string, paths: string[], options: { parent?: number; line?: { hunk: number; lines?: number[] } } = {}): Promise<{ reviewed: Reviewed; ran: ServiceResponse<RunResult> }> {
  const l = await listingOf(service, v, oid, options.parent ?? 0);
  const read = await readOk(service, v.repositoryId);
  const payload = await payloadOf(service, v, action, l, paths, read, options.line);
  const reviewed = await review(service, v, payload, read);
  expect({ action, state: reviewed.state, code: reviewed.code, result: reviewed.state === "succeeded" ? "plan" : reviewed.result }).toEqual({ action, state: "succeeded", code: undefined, result: "plan" });
  const ran = await run(service, v, reviewed.result!.workbenchToken);
  return { reviewed: reviewed.result!, ran };
}

// One review that must refuse. Returns the refusal and checks that the index and every working byte stayed.
export async function refused(service: Service, v: Viewed, repo: string, action: HistoryAction, oid: string, paths: string[], options: { parent?: number; line?: { hunk: number; lines?: number[] } } = {}): Promise<{ state: string; code?: string; result?: unknown }> {
  const before = state(repo);
  const l = await listingOf(service, v, oid, options.parent ?? 0);
  const read = await readOk(service, v.repositoryId);
  const payload = await payloadOf(service, v, action, l, paths, read, options.line);
  const response = await review(service, v, payload, read);
  expect(state(repo)).toEqual(before);
  return refusal(response);
}

export const SUCCEEDED_RUN = (action: string, reverted: number, extra: Partial<RunResult> = {}) => ({ action, counts: { ...NONE, reverted }, files: [], foldersCreated: [], index: "published", ...extra });

export { copyRepo, gitPath, gitPathOf, readOk };
