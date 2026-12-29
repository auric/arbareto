// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 026 test helpers: fixtures, the in-process service, and the Git oracle of plan.md D9 item 2.
// The oracle is Git's own `git grep -z -n --column -I` with the same scope, text, and options, run directly in the fixture.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { SEARCH_LINE_BYTES } from "../../src/contracts/limits";
import { fixturePath, FIXTURE_ROOT, serviceEnv } from "./fixture-root";
import { gitExit, runGit } from "./history-diff-fixtures";
import { gitPath, load } from "./history-view-harness";
import { openService, type Service, type ServiceResponse } from "./service-harness";

export const SHELL = ["shell-double"] as const;
export const b64 = (bytes: Uint8Array | string) => Buffer.from(bytes).toString("base64");
export const git = (repo: string, args: string[], options: { input?: Uint8Array; env?: Record<string, string | undefined>; allowExit?: number[] } = {}) => runGit(gitPath(), FIXTURE_ROOT, repo, args, options);
export const text = (repo: string, args: string[]) => git(repo, args).toString("utf8").trim();

export type Row = [path: string, line: number, column: number, lineBytes: string, shortened: boolean];
export interface Group {
  pathBytes: string;
  pathText: string | null;
  matches: { line: number; column: number; lineBytes: string; shortened: boolean }[];
}
export interface Found {
  searchId: string;
  scope: object;
  groups: Group[];
  matchCount: number;
  fileCount: number;
  state: { kind: string; reason?: string };
  stderrText: string | null;
}
export interface Viewed {
  repositoryId: string;
  repositoryGeneration: number;
  viewId: string;
}

/** A repository with `files` in the work tree. `commit` adds and commits them all. Returns the commit OID or null. */
export function makeRepo(name: string, files: Record<string, string | Uint8Array>, commit = true): { repo: string; oid: string | null } {
  const repo = fixturePath(`${name}/repo`);
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  for (const [k, v] of [["core.autocrlf", "false"], ["user.name", "F"], ["user.email", "f@x.invalid"]]) git(repo, ["config", k!, v!]);
  for (const [path, data] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), data);
  }
  if (!commit) return { repo, oid: null };
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "--allow-empty", "-m", "c"]);
  return { repo, oid: text(repo, ["rev-parse", "HEAD"]) };
}

/**
 * Fixture T100K of plan.md B2 and B3: 100,000 files of 1 KiB on `main`. Each 100th file holds "needle" in line 2.
 * `checkout` also writes the work tree, which only the working-tree budget B3 needs.
 */
export function makeT100K(name: string, checkout: boolean): { repo: string; oid: string } {
  const { repo } = makeRepo(name, {}, false);
  const file = Buffer.alloc(1024);
  const parts: Buffer[] = [Buffer.from("commit refs/heads/main\ncommitter F <f@x.invalid> 1700000000 +0000\ndata 2\nc\n")];
  for (let i = 0; i < 100_000; i++) {
    const path = `d${String(i % 100).padStart(2, "0")}/f${String(i).padStart(5, "0")}.txt`;
    file.fill("x").write(`file ${i}\n${i % 100 === 0 ? "needle" : "nothing"}\n`);
    file[1023] = 0x0a;
    parts.push(Buffer.from(`M 100644 inline ${path}\ndata 1024\n`), Buffer.from(file), Buffer.from("\n"));
  }
  git(repo, ["fast-import", "--quiet"], { input: Buffer.concat(parts) });
  if (checkout) git(repo, ["reset", "-q", "--hard"]);
  return { repo, oid: text(repo, ["rev-parse", "refs/heads/main"]) };
}

/** A commit with exact tree names that the work tree cannot hold, on `refs/heads/<ref>`. `-z --index-info` takes each name verbatim. */
export function commitNames(repo: string, ref: string, files: [name: string | Uint8Array, data: string][], gitlinks: Record<string, string> = {}): string {
  // Git for Windows `update-index` drops a name with ":" or LF with exit 0 (core.protectNTFS). `mktree` keeps the exact name bytes.
  const items: Buffer[] = files.map(([name, data]) => Buffer.concat([Buffer.from(`100644 blob ${git(repo, ["hash-object", "-w", "--stdin"], { input: Buffer.from(data) }).toString().trim()}\t`), Buffer.from(name), Buffer.from([0])]));
  for (const [name, oid] of Object.entries(gitlinks)) items.push(Buffer.from(`160000 commit ${oid}\t${name}\0`));
  const tree = git(repo, ["mktree", "-z"], { input: Buffer.concat(items) }).toString().trim();
  const oid = git(repo, ["commit-tree", tree, "-m", ref]).toString().trim();
  git(repo, ["update-ref", `refs/heads/${ref}`, oid]);
  return oid;
}

export async function withService(name: string, body: (service: Service) => Promise<void>): Promise<void> {
  const service = await openService({ git: gitPath(), name, watchHints: false, environment: serviceEnv({ GIT_CONFIG_NOSYSTEM: "1" }) });
  try {
    await body(service);
  } finally {
    await service.dispose();
  }
}

/** Registers `repo` and opens a loaded History view of all refs, so each commit is a row. */
export async function viewOf(service: Service, repo: string): Promise<Viewed> {
  const { repositoryId, generation } = await service.register(repo);
  const opened = await service.request<{ viewId: string }>("openHistory", { scope: "all" }, { repositoryId, repositoryGeneration: generation });
  await load(service, repositoryId, opened.result!.viewId, { end: true });
  return { repositoryId, repositoryGeneration: generation, viewId: opened.result!.viewId };
}

/** Registers `repo` without a History view. Only a working-tree search may use it. */
export async function registered(service: Service, repo: string): Promise<Viewed> {
  const { repositoryId, generation } = await service.register(repo);
  return { repositoryId, repositoryGeneration: generation, viewId: crypto.randomUUID() };
}

export type Options = { mode?: "fixed" | "regex"; matchCase?: boolean; includeUntracked?: boolean };
export const envelope = (v: Pick<Viewed, "repositoryId" | "repositoryGeneration">) => ({ repositoryId: v.repositoryId, repositoryGeneration: v.repositoryGeneration });
export const payload = (v: Viewed, oid: string | null, searchText: string, o: Options = {}) => ({
  scope: oid === null ? { kind: "workingTree" } : { kind: "commit", viewId: v.viewId, oid },
  text: searchText,
  mode: o.mode ?? "fixed",
  matchCase: o.matchCase ?? false,
  includeUntracked: o.includeUntracked ?? false,
});
export const search = (service: Service, v: Viewed, oid: string | null, searchText: string, o: Options = {}): Promise<ServiceResponse<Found>> =>
  service.request<Found>("searchFiles", payload(v, oid, searchText, o), envelope(v));

/** The result as rows, path bytes in base64. */
export const rows = (found: Found): Row[] => found.groups.flatMap((g) => g.matches.map((m): Row => [g.pathBytes, m.line, m.column, m.lineBytes, m.shortened]));

export const oracleArgs = (oid: string | null, searchText: string, o: Options = {}): string[] =>
  ["grep", "-z", "-n", "--column", "-I", ...(o.matchCase === true ? [] : ["-i"]), o.mode === "regex" ? "-P" : "-F", "-e", searchText, ...(oid === null ? (o.includeUntracked === true ? ["--untracked"] : []) : [oid]), "--"];

/** Git's own records for the same scope, text, and options, cut to SEARCH_LINE_BYTES as the contract keeps them. */
export function oracle(repo: string, oid: string | null, searchText: string, o: Options = {}): { rows: Row[]; exitCode: number | null; stderr: string } {
  const r = gitExit(gitPath(), FIXTURE_ROOT, repo, oracleArgs(oid, searchText, o), { LC_ALL: "C.UTF-8" });
  // Research R4: `builtin/grep.c` sets `ret = !hit`, so Git exits 0 or 1. Any other end is a failed oracle.
  if (r.exitCode !== 0 && r.exitCode !== 1) throw new Error(`git grep in ${repo} ended with ${r.exitCode}: ${r.stderr.toString()}`);
  return { rows: grepRows(r.stdout, oid), exitCode: r.exitCode, stderr: r.stderr.toString() };
}

/** The records of `git grep -z -n --column` as rows. A commit search puts `<oid>:` before each name. */
export function grepRows(out: Buffer, oid: string | null): Row[] {
  const found: Row[] = [];
  const prefix = oid === null ? 0 : Buffer.byteLength(`${oid}:`);
  for (let at = 0; at < out.length; ) {
    const n1 = out.indexOf(0, at);
    const n2 = out.indexOf(0, n1 + 1);
    const n3 = out.indexOf(0, n2 + 1);
    const lf = out.indexOf(0x0a, n3 + 1);
    const line = out.subarray(n3 + 1, lf);
    found.push([b64(out.subarray(at + prefix, n1)), Number(out.subarray(n1 + 1, n2).toString()), Number(out.subarray(n2 + 1, n3).toString()), b64(line.subarray(0, SEARCH_LINE_BYTES)), line.length > SEARCH_LINE_BYTES]);
    at = lf + 1;
  }
  return found;
}
