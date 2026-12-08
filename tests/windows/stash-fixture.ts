// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T061 to T064: stash repositories for `stash-packaged.test.ts` and `stash-perf.test.ts` (plan.md D15).
// Every repository lies under the fixture root of the test file. The action cases take their entries from Git's own `git stash push`.
// The bulk entries come from one `git fast-import` run and a direct write of `logs/refs/stash` and the loose `refs/stash`.
// That write is valid only for the files ref backend (git-update-ref(1) "LOGGING", gitrepository-layout(5)), so each repository uses `--ref-format=files`.

import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, type OwnedGitOptions } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { sha256 } from "../git/git-oracle";

const ZERO = "0".repeat(40);
let builds = 0;

export function underRoot(path: string): string {
  const rel = relative(FIXTURE_ROOT, path);
  if (!isAbsolute(path) || rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new Error(`the repository is outside the fixture root: ${JSON.stringify(path)}`);
  return path;
}

// Owned `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM=1`, and the fixed dates of `ownedGit`.
export function git(repo: string, args: string[], options: OwnedGitOptions = {}): Buffer {
  if (GIT === null) throw new Error("Git executable absent");
  return ownedGit(GIT, FIXTURE_ROOT, underRoot(repo), args, options);
}
export const gitText = (repo: string, args: string[], options: OwnedGitOptions = {}) => git(repo, args, options).toString("utf8");
const gitPath = (repo: string, name: string) => underRoot(resolve(repo, gitText(repo, ["rev-parse", "--git-path", name]).trim()));

export function initRepo(name: string): string {
  const repo = join(fixtureDir(`${name}-${++builds}`), "repo");
  mkdirSync(repo);
  gitText(repo, ["init", "-q", "--ref-format=files", "-b", "main"]);
  const format = gitText(repo, ["rev-parse", "--show-ref-format"]).trim();
  if (format !== "files") throw new Error(`the ref format is ${JSON.stringify(format)}, not files`);
  for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) gitText(repo, ["config", key, value]);
  return repo;
}

/** Writes each file; null deletes it. */
export function writeFiles(repo: string, files: Record<string, string | null>): void {
  for (const [path, text] of Object.entries(files)) {
    const file = underRoot(join(repo, path));
    if (text === null) rmSync(file, { force: true });
    else writeFileSync(file, text);
  }
}

export function commit(repo: string, files: Record<string, string>, message: string): string {
  writeFiles(repo, files);
  gitText(repo, ["add", "--", ...Object.keys(files)]);
  gitText(repo, ["commit", "-q", "--no-verify", "-m", message]);
  return gitText(repo, ["rev-parse", "--verify", "HEAD^{commit}"]).trim();
}

/** Git's own `git stash push` with `args`. The result is the new `refs/stash` value. */
export function stashPush(repo: string, args: string[]): string {
  gitText(repo, ["stash", "push", "-q", ...args]);
  return gitText(repo, ["rev-parse", "--verify", "refs/stash"]).trim();
}

export type StashRow = { selector: string; message: string; oid: string };

export const STASH_LIST = ["stash", "list", "-z", "--format=%gd%x00%gs%x00%H"];

/** SC-005 oracle: Git's own `git stash list`, newest first. */
export const stashRows = (repo: string): StashRow[] => parseStashList(gitText(repo, STASH_LIST));

export function parseStashList(text: string): StashRow[] {
  const fields = text.split("\0");
  // `--format` is a terminator format, so the output ends with NUL.
  if (fields.pop() !== "" || fields.length % 3 !== 0) throw new Error(`git stash list -z gave ${fields.length} fields`);
  const rows: StashRow[] = [];
  for (let k = 0; k < fields.length; k += 3) rows.push({ selector: fields[k]!, message: fields[k + 1]!, oid: fields[k + 2]! });
  return rows;
}

/** `count` new commits with `parents`, from one `git fast-import` run, oldest first. Commit k has the message `<prefix> k` and the tree of the first parent. */
export function entries(repo: string, count: number, parents: readonly string[], prefix = "entry"): string[] {
  let stream = "";
  for (let k = 1; k <= count; k++) {
    const message = `${prefix} ${k}`;
    stream += `commit refs/fixture/w\nmark :${k}\ncommitter A U Thor <a@example.com> ${1_700_000_000 + k} +0000\ndata ${Buffer.byteLength(message)}\n${message}\nfrom ${parents[0]}\n${parents
      .slice(1)
      .map((p) => `merge ${p}\n`)
      .join("")}\n`;
  }
  const marks = underRoot(join(dirname(repo), `marks-${++builds}.txt`));
  git(repo, ["fast-import", "--quiet", `--export-marks=${marks}`], { input: Buffer.from(stream) });
  git(repo, ["update-ref", "-d", "refs/fixture/w"]);
  const oids = new Map(readFileSync(marks, "latin1").trim().split("\n").map((l) => l.split(" ") as [string, string]));
  return Array.from({ length: count }, (_, k) => oids.get(`:${k + 1}`)!);
}

/** Appends reflog records to `refs/stash`, oldest first, and points the loose `refs/stash` at the last one. The read-back checks count, order, and messages. */
export function appendRecords(repo: string, records: readonly { oid: string; message: string }[]): void {
  const before = stashRows(repo);
  let old = gitText(repo, ["rev-parse", "--verify", "-q", "refs/stash"], { allowExit: [0, 1] }).trim() || ZERO;
  let text = "";
  for (const [k, r] of records.entries()) {
    if (r.message.includes("\n")) throw new Error("a reflog message holds no LF");
    text += `${old} ${r.oid} A U Thor <a@example.com> ${1_700_000_000 + k} +0000\t${r.message}\n`;
    old = r.oid;
  }
  const log = gitPath(repo, "logs/refs/stash");
  mkdirSync(dirname(log), { recursive: true });
  appendFileSync(log, text);
  writeFileSync(gitPath(repo, "refs/stash"), `${old}\n`);
  const expected = [...records.toReversed(), ...before].map((r, k) => ({ selector: `stash@{${k}}`, message: r.message, oid: r.oid }));
  const after = stashRows(repo);
  if (JSON.stringify(after) !== JSON.stringify(expected)) throw new Error(`the stash read-back differs: ${after.length} rows, expected ${expected.length}`);
}

/** `count` stash-like entries with `parents` on top of the list. The result is oldest first. */
export function fillStash(repo: string, count: number, parents: readonly string[], prefix = "entry"): string[] {
  const oids = entries(repo, count, parents, prefix);
  appendRecords(
    repo,
    oids.map((oid, k) => ({ oid, message: `On main: ${prefix} ${k + 1}` })),
  );
  return oids;
}

/** The parent count, parent 1, and the trees of W, W^2, and W^3 (data-model §3). Replace refs do not count. */
export function entryShape(repo: string, oid: string): { parents: number; parent1: string | null; trees: string[] } {
  const [, ...parents] = gitText(repo, ["--no-replace-objects", "rev-list", "--parents", "-n", "1", oid]).trim().split(" ");
  const tree = (c: string) => gitText(repo, ["--no-replace-objects", "rev-parse", "--verify", "--end-of-options", `${c}^{tree}`]).trim();
  return { parents: parents.length, parent1: parents[0] ?? null, trees: [oid, ...parents.slice(1)].map(tree) };
}

/** Plan.md D15 oracle facts: HEAD, the branch, `ls-files -z --stage`, the untracked list, the SHA-256 of each listed working file, and the `refs/stash` reflog. */
export function stateOf(repo: string) {
  const maybe = { allowExit: [0, 1] };
  const listed = gitText(repo, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).split("\0").filter((p) => p !== "");
  const stash = gitText(repo, ["rev-parse", "--verify", "-q", "refs/stash"], maybe).trim();
  return {
    head: gitText(repo, ["rev-parse", "--verify", "-q", "HEAD"], maybe).trim(),
    branch: gitText(repo, ["symbolic-ref", "-q", "HEAD"], maybe).trim(),
    index: gitText(repo, ["ls-files", "--stage", "-z"]),
    untracked: gitText(repo, ["ls-files", "-z", "--others", "--exclude-standard"]),
    files: Object.fromEntries([...new Set(listed)].sort().map((p) => [p, existsSync(join(repo, p)) ? sha256(readFileSync(join(repo, p))) : null])),
    stash: stash === "" ? "" : gitText(repo, ["log", "-g", "-z", "--format=%H%x00%gd%x00%gs", "refs/stash"]),
  };
}
export type State = ReturnType<typeof stateOf>;

/** Plan.md D13 form: Git's own command runs on a copy. A copy gets new stat data, so the refresh restores the stat data of a fresh checkout. */
export function copyRepo(repo: string): string {
  const copy = join(fixtureDir(`oracle-${++builds}`), "repo");
  cpSync(underRoot(repo), copy, { recursive: true });
  gitText(copy, ["update-index", "-q", "--refresh"]);
  return copy;
}
