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

// ---- Perf fixtures (`stash-perf.test.ts`, plan.md "Budgets") ----

/** `count` bulk entries on H, oldest first. Parent 2 is an index commit on H, so each entry is stash-like (data-model §3). */
export function bulkRepo(name: string, count: number): { repo: string; h: string } {
  const repo = initRepo(name);
  const h = commit(repo, { "a.txt": "a\n" }, "H");
  const i = gitText(repo, ["commit-tree", "-p", h, "-m", "index on main", `${h}^{tree}`]).trim();
  fillStash(repo, count, [h, i]);
  return { repo, h };
}

/** B5: stash@{0} changes the 1,000 working files `paths`, and stash@{1} changes only the last one. Neither entry has a staged change. */
export function wideRepo(name: string): { repo: string; h: string; paths: string[] } {
  const repo = initRepo(name);
  mkdirSync(join(repo, "w"));
  const paths = Array.from({ length: 1_000 }, (_, k) => `w/f${String(k).padStart(4, "0")}.txt`);
  const h = commit(repo, Object.fromEntries(paths.map((p) => [p, `${p}\n`])), "H");
  writeFiles(repo, { [paths.at(-1)!]: "small\n" });
  stashPush(repo, ["-m", "small"]);
  writeFiles(repo, Object.fromEntries(paths.map((p) => [p, `${p} wide\n`])));
  stashPush(repo, ["-m", "wide"]);
  return { repo, h, paths };
}

/** A clean tree at H on main with W as the only entry. W changes `paths`, and the first `staged` of them are staged. */
export type DatedEntry = { h: string; w: string; message: string; paths: string[] };
export const PERF_MESSAGE = "On main: t064";

/** B8: W is dated `at` (Unix seconds), so the walk shows it near the top. `ownedGit` fixes every other date. */
export function datedEntry(repo: string, paths: string[], staged: number, at: number): DatedEntry {
  gitText(repo, ["reset", "-q", "--hard"]);
  gitText(repo, ["clean", "-q", "-f", "-d"]);
  for (const p of paths) appendFileSync(underRoot(join(repo, p)), "// t064\n");
  if (staged > 0) gitText(repo, ["add", "--", ...paths.slice(0, staged)]);
  const date = `${at} +0000`;
  gitText(repo, ["stash", "push", "-q", "-m", "t064"], { env: { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
  const status = gitText(repo, ["status", "--porcelain=v2", "-z", "--untracked-files=all"]);
  if (status !== "") throw new Error(`the tree is not clean after the push: ${JSON.stringify(status.slice(0, 200))}`);
  const rows = stashRows(repo);
  if (rows.length !== 1 || rows[0]!.message !== PERF_MESSAGE) throw new Error(`the stash list is not one ${PERF_MESSAGE} entry: ${JSON.stringify(rows)}`);
  return { h: gitText(repo, ["rev-parse", "--verify", "HEAD^{commit}"]).trim(), w: rows[0]!.oid, message: PERF_MESSAGE, paths };
}

/** One Git command in the repository. It returns stdout. A Windows repository and a distro repository give the same form. */
export type GitRun = (args: string[], allowExit?: number[]) => string;
export const windowsRun =
  (repo: string): GitRun =>
  (args, allowExit) =>
    gitText(repo, args, { allowExit });

export const PERF_BRANCH = "t064-branch";
// The run state of each series: `entry` is a clean tree with W listed, `changes` holds the W changes with no entry, `none` is a clean tree with no entry.
export type PerfState = "entry" | "changes" | "none";

/** Restores `state` with Git's own commands after a run or a Cancel. */
export function restorePerf(run: GitRun, e: DatedEntry, state: PerfState): void {
  if (run(["symbolic-ref", "-q", "HEAD"], [0, 1]).trim() !== "refs/heads/main") {
    run(["reset", "-q", "--hard"]);
    run(["switch", "-q", "main"]);
  }
  run(["reset", "-q", "--hard", e.h]);
  if (run(["rev-parse", "--verify", "-q", `refs/heads/${PERF_BRANCH}`], [0, 1]).trim() !== "") run(["branch", "-q", "-D", PERF_BRANCH]);
  run(["stash", "clear"]);
  if (state === "entry") run(["stash", "store", "-q", "-m", e.message, e.w]);
  // From a clean tree at H, `apply --index` gives the index of W^2 and the working files of W.
  if (state === "changes") run(["stash", "apply", "-q", "--index", e.w]);
}

/**
 * B6 hooks: `post-index-change`, and the `committed` phase of `reference-transaction`. Each sleeps once for each armed marker, and it consumes the marker first.
 * The hook text stays constant, because a change of a program file changes the trust facts (src/git-service/trust.ts "Program file facts").
 * A Git tree that ends while either hook sleeps leaves no `index.lock` and no ref lock, and `restorePerf` then works (local scratch `t064-selfcheck`, Git 2.56.0.windows.2, 2026-12-08).
 * MSYS `/proc/<pid>/winpid` gives the Windows PID of the sleep. The sleep is not a CIM descendant of `sh`, so a caller ends it by that PID.
 */
export function sleepHooks(repo: string) {
  const dir = dirname(repo);
  const file = (name: string) => join(dir, name);
  const sh = (name: string) => `'${file(name).replaceAll("\\", "/")}'`;
  const body = (gate: string, marker: string) =>
    `#!/bin/sh\n${gate}mv -- ${sh(marker)} ${sh(`${marker}.taken`)} 2>/dev/null || exit 0\nsleep 600 &\ncat "/proc/$!/winpid" > ${sh("sleep.pid.tmp")} && mv -- ${sh("sleep.pid.tmp")} ${sh("sleep.pid")}\nwait\nexit 0\n`;
  for (const [name, text] of [
    ["post-index-change", body("", "arm-index")],
    ["reference-transaction", body('[ "$1" = committed ] || exit 0\n', "arm-ref")],
  ] as const) {
    const hook = gitPath(repo, `hooks/${name}`);
    mkdirSync(dirname(hook), { recursive: true });
    writeFileSync(hook, text);
  }
  return {
    arm(which: "index" | "ref"): void {
      for (const name of ["sleep.pid", "arm-index.taken", "arm-ref.taken"]) rmSync(file(name), { force: true });
      writeFileSync(file(`arm-${which}`), "");
    },
    // The Windows PID of the sleep, or null before the hook writes it.
    pid: (): number | null => (existsSync(file("sleep.pid")) ? Number(readFileSync(file("sleep.pid"), "utf8").trim()) : null),
    consumed: (which: "index" | "ref") => existsSync(file(`arm-${which}.taken`)) && !existsSync(file(`arm-${which}`)),
    disarm(): void {
      for (const name of ["arm-index", "arm-ref"]) rmSync(file(name), { force: true });
    },
  };
}
