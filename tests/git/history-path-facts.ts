// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T010: the Git facts of research.md R2 P1 to P3 and R5 for the path filter. Each fact runs on a `GitHost`, so Windows and the WSL distro share the cases.
// Exit codes and commit sets decide each fact, never message text. A `match=false` line is a finding for research.md R7, not a failure.

import { obs, type Observation } from "./fact-runner";
import { gitRun, type GitHost, type GitResult } from "./remote-fixtures";

export interface PathFact {
  id: string;
  title: string;
  run(h: GitHost): Observation[];
}

// One `git fast-import` commit. A change with content null deletes the path, and `{gitlink}` writes a submodule entry. Paths are raw bytes, so a name need not be UTF-8.
export interface PathCommit {
  mark: number;
  ref?: string;
  time: number;
  label: string;
  from?: number;
  merge?: number[];
  changes?: [path: string | Uint8Array, content: string | null | { gitlink: string }][];
}

const IDENT = "Arbareto Fixture <fixture@arbareto.invalid>";
const data = (text: string) => Buffer.concat([Buffer.from(`data ${Buffer.byteLength(text)}\n`), Buffer.from(text), Buffer.from("\n")]);

// git-fast-import(1) "filemodify" and "filedelete": an unquoted path must not start with `"` and must not hold LF.
export function pathStream(commits: readonly PathCommit[]): Buffer {
  const parts: Buffer[] = [];
  for (const c of commits) {
    parts.push(Buffer.from(`commit ${c.ref ?? "refs/heads/main"}\nmark :${c.mark}\nauthor ${IDENT} ${c.time} +0000\ncommitter ${IDENT} ${c.time} +0000\n`), data(`${c.label}\n`));
    if (c.from !== undefined) parts.push(Buffer.from(`from :${c.from}\n`));
    for (const m of c.merge ?? []) parts.push(Buffer.from(`merge :${m}\n`));
    for (const [path, content] of c.changes ?? []) {
      const p = Buffer.from(path);
      if (p[0] === 0x22 || p.includes(0x0a)) throw new Error("fast-import path needs quoting");
      if (content === null) parts.push(Buffer.concat([Buffer.from("D "), p, Buffer.from("\n")]));
      else if (typeof content === "object") parts.push(Buffer.concat([Buffer.from(`M 160000 ${content.gitlink} `), p, Buffer.from("\n")]));
      else parts.push(Buffer.concat([Buffer.from("M 100644 inline "), p, Buffer.from("\n"), data(content)]));
    }
    parts.push(Buffer.from("\n"));
  }
  return Buffer.concat(parts);
}

// Git for Windows refuses a tree name with `*` or `:` while `core.protectNTFS` is on. The fixtures never check out such a name.
// With `core.ignorecase` on, fast-import folds `A.txt` into `a.txt` (git-fast-import(1) "filemodify").
export const IMPORT = ["-c", "core.protectNTFS=false", "-c", "core.ignorecase=false", "fast-import", "--quiet"];

const ANY_EXIT = Array.from({ length: 256 }, (_, i) => i).concat([-1]);
// Contract Δ3 `searchHistory`: the global options of a path search.
const READ = ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs"];

const run = (h: GitHost, cwd: string, args: string[], input?: Uint8Array, env?: Record<string, string>): GitResult => gitRun(h, cwd, args, { ...(input === undefined ? {} : { input }), ...(env === undefined ? {} : { env }), allowExit: ANY_EXIT });
const must = (h: GitHost, cwd: string, args: string[], input?: Uint8Array): string => gitRun(h, cwd, args, input === undefined ? {} : { input }).stdout.toString("utf8");
const lines = (text: string) => text.split("\n").filter((l) => l !== "");

const RUN = crypto.randomUUID().slice(0, 8);
let counter = 0;

// A bare repository with the imported commits. Returns the repository and the label of each OID.
export function importPaths(h: GitHost, name: string, commits: readonly PathCommit[]): { dir: string; label: Map<string, string>; oid: Map<string, string> } {
  const dir = `${h.root}/${name}-${RUN}-${++counter}`;
  must(h, h.root, ["init", "-q", "--bare", "-b", "main", dir]);
  const marks = `${dir}/arbareto-marks`;
  must(h, dir, [...IMPORT, `--export-marks=${marks}`], pathStream(commits));
  const label = new Map<string, string>();
  const oid = new Map<string, string>();
  for (const line of lines(h.read(marks)!.toString("utf8"))) {
    const [mark, id] = line.split(" ") as [string, string];
    const c = commits.find((x) => `:${x.mark}` === mark)!;
    label.set(id, c.label);
    oid.set(c.label, id);
  }
  return { dir, label, oid };
}

// The tip of each branch, as the view start points on stdin (contract Δ3).
const starts = (h: GitHost, dir: string) => Buffer.from(lines(must(h, dir, ["for-each-ref", "--format=%(objectname)", "refs/heads"])).map((o) => `${o}\n`).join(""));

// Plan.md D8: a kept side ref merged with `-s ours`, a side tip dated after the merge, and a path commit between them.
// The merge M takes the tree of A, so M is TREESAME to A for `p`, and default mode drops its edge to S2 (research.md R2 P3).
export const ORDER_BREAK: readonly PathCommit[] = [
  { mark: 1, time: 100, label: "R", changes: [["p", "r\n"]] },
  { mark: 2, time: 200, label: "A", from: 1, changes: [["q", "a\n"]] },
  { mark: 3, ref: "refs/heads/side", time: 700, label: "S1", from: 1, changes: [["p", "s1\n"]] },
  { mark: 4, ref: "refs/heads/side", time: 600, label: "S2", from: 3, changes: [["z", "s2\n"]] },
  { mark: 5, time: 400, label: "M", from: 2, merge: [4] },
  { mark: 6, time: 500, label: "T", from: 5, changes: [["p", "t\n"]] },
  { mark: 7, ref: "refs/heads/side", time: 650, label: "S3", from: 4, changes: [["y", "s3\n"]] },
];

// True when every item of `part` appears in `whole` in the same order.
export function isSubsequence(part: readonly string[], whole: readonly string[]): boolean {
  let at = 0;
  for (const item of whole) if (at < part.length && part[at] === item) at++;
  return at === part.length;
}

function orderBreak(h: GitHost): Observation[] {
  const r = importPaths(h, "order-break", ORDER_BREAK);
  const out: Observation[] = [];
  for (const graph of [false, true]) {
    if (graph) must(h, r.dir, ["commit-graph", "write", "--reachable"]);
    const full = lines(must(h, r.dir, [...READ, "rev-list", "--date-order", "--stdin"], starts(h, r.dir))).map((o) => r.label.get(o)!);
    const stream = lines(must(h, r.dir, [...READ, "rev-list", "--date-order", "--stdin", "--", "p"], starts(h, r.dir))).map((o) => r.label.get(o)!);
    const tag = graph ? "commit-graph" : "no-commit-graph";
    out.push(obs(`a order-break ${tag} full order`, ["S3", "T", "M", "S2", "S1", "A", "R"], full));
    out.push(obs(`a order-break ${tag} path stream`, "record", stream, true));
    // Research.md R2 P3 infers a break from the source. `true` here means the stream keeps the full order.
    out.push(obs(`a order-break ${tag} stream is a subsequence of the full order`, false, isSubsequence(stream, full)));
  }
  return out;
}

// Research.md R5: the environment variables that change the meaning of a pathspec (git(1) "ENVIRONMENT VARIABLES").
export const PATHSPEC_VARIABLES = ["GIT_ICASE_PATHSPECS", "GIT_GLOB_PATHSPECS", "GIT_NOGLOB_PATHSPECS", "GIT_LITERAL_PATHSPECS"] as const;
const PATHSPEC_VALUES: Record<(typeof PATHSPEC_VARIABLES)[number], string> = { GIT_ICASE_PATHSPECS: "1", GIT_GLOB_PATHSPECS: "1", GIT_NOGLOB_PATHSPECS: "1", GIT_LITERAL_PATHSPECS: "0" };

// `A.txt` beside `a.txt`, and `a*b[1].txt` beside `ab1.txt`, which the glob form of that name matches.
const NAMES: readonly PathCommit[] = [
  { mark: 1, time: 100, label: "lower", changes: [["a.txt", "a\n"]] },
  { mark: 2, time: 200, label: "upper", from: 1, changes: [["A.txt", "A\n"]] },
  { mark: 3, time: 300, label: "star", from: 2, changes: [["a*b[1].txt", "x\n"]] },
  { mark: 4, time: 400, label: "plain", from: 3, changes: [["ab1.txt", "y\n"]] },
  { mark: 5, time: 500, label: "lower-2", from: 4, changes: [["a.txt", "a2\n"]] },
];

function pathspecEnvironment(h: GitHost): Observation[] {
  const r = importPaths(h, "pathspec-env", NAMES);
  const search = (path: string, env: Record<string, string> = {}) => {
    const result = run(h, r.dir, [...READ, "rev-list", "--date-order", "--stdin", "--", path], starts(h, r.dir), env);
    return { exit: result.exitCode, set: result.exitCode === 0 ? lines(result.stdout.toString("utf8")).map((o) => r.label.get(o)!).sort() : null };
  };
  const out: Observation[] = [];
  for (const path of ["A.txt", "a*b[1].txt"]) {
    const base = search(path);
    out.push(obs(`b ${path} without a variable`, { exit: 0, set: [path === "A.txt" ? "upper" : "star"] }, base));
    // The expected value is "no effect": the result without the variable.
    for (const name of PATHSPEC_VARIABLES) out.push(obs(`b ${path} with ${name}=${PATHSPEC_VALUES[name]}`, base, search(path, { [name]: PATHSPEC_VALUES[name] })));
  }
  return out;
}

// Research.md R2 P1: f.txt, a commit that changes another file, the rename to g.txt, and a change of g.txt.
const RENAME: readonly PathCommit[] = [
  { mark: 1, time: 100, label: "add-f", changes: [["f.txt", "one\ntwo\nthree\nfour\nfive\n"]] },
  { mark: 2, time: 200, label: "edit-f", from: 1, changes: [["f.txt", "one\ntwo\nthree\nfour\nfive\nsix\n"]] },
  { mark: 3, time: 300, label: "other", from: 2, changes: [["o.txt", "o\n"]] },
  { mark: 4, time: 400, label: "rename", from: 3, changes: [["f.txt", null], ["g.txt", "one\ntwo\nthree\nfour\nfive\nsix\n"]] },
  { mark: 5, time: 500, label: "edit-g", from: 4, changes: [["g.txt", "one\ntwo\nthree\nfour\nfive\nsix\nseven\n"]] },
];

function follow(h: GitHost): Observation[] {
  const r = importPaths(h, "follow", RENAME);
  const tip = r.oid.get("edit-g")!;
  const set = (args: string[], input?: Uint8Array) => {
    const result = run(h, r.dir, args, input);
    return { exit: result.exitCode, rows: result.exitCode === 0 ? lines(result.stdout.toString("utf8")).map((l) => r.label.get(l.split(" ")[0]!) ?? l) : null };
  };
  const out: Observation[] = [];
  out.push(obs("c P1 rev-list -- g.txt", { exit: 0, rows: ["edit-g", "rename"] }, set([...READ, "rev-list", tip, "--", "g.txt"])));
  out.push(obs("c P1 rev-list --follow -- g.txt gives no row", { exit: 0, rows: [] }, set([...READ, "rev-list", "--follow", tip, "--", "g.txt"])));
  out.push(obs("c P1 log --follow -- g.txt crosses the rename", { exit: 0, rows: ["edit-g", "rename", "edit-f", "add-f"] }, set([...READ, "log", "--follow", "--format=%H", tip, "--", "g.txt"])));
  out.push(obs("c P1 log --follow with 2 paths", { exit: 128, rows: null }, set([...READ, "log", "--follow", "--format=%H", tip, "--", "f.txt", "g.txt"])));
  out.push(obs("c P1 -c log.follow=true rev-list ignores the setting", { exit: 0, rows: ["edit-g", "rename"] }, set([...READ, "-c", "log.follow=true", "rev-list", tip, "--", "g.txt"])));
  // With --follow, Git does no parent rewrite, so a printed parent can be a commit that the output does not hold.
  const parents = run(h, r.dir, [...READ, "log", "--follow", "--parents", "--format=%H %P", tip, "--", "g.txt"]);
  const printed = lines(parents.stdout.toString("utf8")).map((l) => l.split(" "));
  const shown = new Set(printed.map(([o]) => o));
  out.push(obs("c P1 log --follow --parents names a parent outside the output", true, printed.some(([, ...ps]) => ps.some((p) => !shown.has(p)))));
  return out;
}

// Research.md R2 P2: B, a main commit M1 that does not touch p, a side commit S changes p, and a merge X that takes S's p.
const SIMPLIFY: readonly PathCommit[] = [
  { mark: 1, time: 100, label: "B", changes: [["p", "1\n"]] },
  { mark: 2, time: 200, label: "M1", from: 1, changes: [["q", "q\n"]] },
  { mark: 3, ref: "refs/heads/side", time: 300, label: "S", from: 1, changes: [["p", "2\n"]] },
  { mark: 4, time: 400, label: "X", from: 2, merge: [3], changes: [["p", "2\n"]] },
];

function simplification(h: GitHost): Observation[] {
  const out: Observation[] = [];
  const s = importPaths(h, "simplify", SIMPLIFY);
  const main = s.oid.get("X")!;
  const rows = (dir: string, label: Map<string, string>, args: string[]) => lines(must(h, dir, [...READ, "rev-list", ...args])).map((o) => label.get(o)!);
  out.push(obs("c P2 default mode", ["S", "B"], rows(s.dir, s.label, [main, "--", "p"])));
  out.push(obs("c P2 --full-history", ["X", "S", "B"], rows(s.dir, s.label, ["--full-history", main, "--", "p"])));
  out.push(obs("c P2 --simplify-merges", ["S", "B"], rows(s.dir, s.label, ["--full-history", "--simplify-merges", main, "--", "p"])));
  // Research.md R2 P3: the TREESAME merge M of the order-break fixture drops its edge to S2, so S1 is not reached from main.
  const o = importPaths(h, "edge-drop", ORDER_BREAK);
  const tip = o.oid.get("T")!;
  out.push(obs("c P3 default mode from main skips the side", ["T", "R"], rows(o.dir, o.label, ["--date-order", tip, "--", "p"])));
  out.push(obs("c P3 --full-history from main reaches the side", ["T", "M", "S1", "R"], rows(o.dir, o.label, ["--date-order", "--full-history", tip, "--", "p"])));
  return out;
}

export const HISTORY_PATH_FACTS: readonly PathFact[] = [
  { id: "a", title: "the default-mode path stream against the full date order (order-break fixture)", run: orderBreak },
  { id: "b", title: "GIT_*_PATHSPECS in the child environment with global --literal-pathspecs", run: pathspecEnvironment },
  { id: "c1", title: "--follow facts (research.md R2 P1)", run: follow },
  { id: "c2", title: "simplification modes and the TREESAME merge edge drop (research.md R2 P2, P3)", run: simplification },
];

export function pathGitVersion(h: GitHost): string {
  const text = must(h, h.root, ["version"]).trim();
  const m = /^git version (\S+)$/.exec(text);
  if (m === null) throw new Error(`git version output refused: ${JSON.stringify(text)}`);
  return m[1]!;
}
