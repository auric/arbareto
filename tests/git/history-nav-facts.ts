// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T010: the Git facts of research.md R1 to R4. Each fact runs on a `GitHost`, so Windows and the WSL distro share the cases.
// Exit codes, object IDs, and commit sets decide each fact, never message text. A `match=false` line is a finding for research.md, not a failure.

import { obs, type Observation } from "./fact-runner";
import { gitRun, type GitHost, type GitResult } from "./remote-fixtures";

export interface NavFact {
  id: string;
  title: string;
  run(h: GitHost): Observation[];
}

// One `git fast-import` commit. `author` and `committer` are raw ident bytes without the time.
export interface NavCommit {
  mark: number;
  ref?: string;
  label: string;
  time: number;
  authorTime?: number;
  author?: string | Uint8Array;
  committer?: string | Uint8Array;
  encoding?: string;
  message?: string | Uint8Array;
  from?: number;
  merge?: number[];
}

export const IDENT = "Arbareto Fixture <fixture@arbareto.invalid>";
const bytes = (v: string | Uint8Array) => (typeof v === "string" ? Buffer.from(v) : Buffer.from(v));

export function navStream(commits: readonly NavCommit[]): Buffer {
  const parts: Buffer[] = [];
  for (const c of commits) {
    const message = Buffer.concat([bytes(c.message ?? c.label), Buffer.from("\n")]);
    parts.push(Buffer.from(`commit ${c.ref ?? "refs/heads/main"}\nmark :${c.mark}\nauthor `), bytes(c.author ?? IDENT), Buffer.from(` ${c.authorTime ?? c.time} +0000\ncommitter `), bytes(c.committer ?? IDENT));
    parts.push(Buffer.from(` ${c.time} +0000\n${c.encoding === undefined ? "" : `encoding ${c.encoding}\n`}data ${message.length}\n`), message, Buffer.from("\n"));
    if (c.from !== undefined) parts.push(Buffer.from(`from :${c.from}\n`));
    for (const m of c.merge ?? []) parts.push(Buffer.from(`merge :${m}\n`));
    parts.push(Buffer.from("\n"));
  }
  return Buffer.concat(parts);
}

const ANY_EXIT = Array.from({ length: 256 }, (_, i) => i).concat([-1]);
// Contract Δ2: the global options of a search, and the text items.
export const READ = ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs"];
export const TEXT = ["-c", "i18n.logOutputEncoding=UTF-8"];
export const FOLD = ["--fixed-strings", "--regexp-ignore-case"];
// Contract Δ3: the Go to command.
export const RESOLVE = ["--no-lazy-fetch", "--no-optional-locks", "rev-parse", "--verify", "-q", "--end-of-options"];

const run = (h: GitHost, cwd: string, args: string[], input?: Uint8Array, env?: Record<string, string>): GitResult =>
  gitRun(h, cwd, args, { ...(input === undefined ? {} : { input }), ...(env === undefined ? {} : { env }), allowExit: ANY_EXIT });
export const must = (h: GitHost, cwd: string, args: string[], input?: Uint8Array, env?: Record<string, string>): string =>
  gitRun(h, cwd, args, { ...(input === undefined ? {} : { input }), ...(env === undefined ? {} : { env }) }).stdout.toString("utf8");
export const lines = (text: string) => text.split("\n").filter((l) => l !== "");

const RUN = crypto.randomUUID().slice(0, 8);
let counter = 0;

/** A repository with the imported commits. Bare unless `worktree`. Returns the OID of each label and the label of each OID. */
export function importNav(h: GitHost, name: string, commits: readonly NavCommit[], worktree = false): { dir: string; label: Map<string, string>; oid: Map<string, string> } {
  const dir = `${h.root}/${name}-${RUN}-${++counter}`;
  must(h, h.root, ["init", "-q", ...(worktree ? [] : ["--bare"]), "-b", "main", dir]);
  const marks = `${h.root}/${name}-${RUN}-${counter}.marks`;
  must(h, dir, ["fast-import", "--quiet", `--export-marks=${marks}`], navStream(commits));
  const label = new Map<string, string>();
  const oid = new Map<string, string>();
  for (const line of lines(h.read(marks)!.toString("utf8"))) {
    const [mark, id] = line.split(" ") as [string, string];
    const c = commits.find((x) => `:${x.mark}` === mark)!;
    label.set(id, c.label);
    oid.set(c.label, id);
  }
  if (worktree) must(h, dir, ["reset", "-q", "--hard", "main"]);
  return { dir, label, oid };
}

/** The labels of `rev-list <args>` with the branch tips on stdin. */
export function listed(h: GitHost, r: { dir: string; label: Map<string, string> }, args: string[], tips?: string[]): string[] {
  const starts = tips ?? lines(must(h, r.dir, ["for-each-ref", "--format=%(objectname)", "refs/heads"]));
  const input = Buffer.from(starts.map((o) => `${o}\n`).join(""));
  return lines(must(h, r.dir, [...READ, ...args.slice(0, args.indexOf("rev-list")), "rev-list", ...args.slice(args.indexOf("rev-list") + 1), "--stdin"], input)).map((o) => r.label.get(o) ?? o);
}

export function isSubsequence(part: readonly string[], whole: readonly string[]): boolean {
  let at = 0;
  for (const item of whole) if (at < part.length && part[at] === item) at++;
  return at === part.length;
}

// "Євген" in ISO-8859-5 (ISO/IEC 8859-5 table: Є 0xA4, в 0xD2, г 0xD3, е 0xD5, н 0xDD).
const LEGACY_NAME = Uint8Array.from([0xa4, 0xd2, 0xd3, 0xd5, 0xdd]);

// Plan.md D6 and R3: authors and committers for the header facts. Times rise with the mark.
export const HEADER_COMMITS: readonly NavCommit[] = [
  { mark: 1, label: "base", time: 1_700_000_100, message: "base" },
  { mark: 2, label: "lower", time: 1_700_000_200, from: 1, author: "Євген <e@example.org>", message: "fix lower" },
  { mark: 3, label: "upper", time: 1_700_000_300, from: 2, author: "ЄВГЕН <E2@example.org>", committer: "Ґанна <g@example.org>", message: "other upper" },
  { mark: 4, label: "legacy", time: 1_700_000_400, from: 3, author: Buffer.concat([Buffer.from(LEGACY_NAME), Buffer.from(" <l@example.org>")]), encoding: "ISO-8859-5", message: "legacy" },
  { mark: 5, label: "pattern", time: 1_700_000_500, from: 4, author: "a.*b [x] <p@example.org>", authorTime: 1_700_000_500, message: "pattern" },
  { mark: 6, label: "pairs", time: 1_700_000_600, from: 5, author: "єіїґß <pairs@example.org>", committer: "ЄІЇҐẞ <pairs2@example.org>", message: "pairs" },
  { mark: 7, label: "ss", time: 1_700_000_700, from: 6, author: "SS <ss@example.org>", message: "ss" },
  { mark: 8, ref: "refs/heads/side", label: "side", time: 1_700_000_650, from: 2, author: "Євген <e@example.org>", message: "side work" },
];

function header(h: GitHost): Observation[] {
  const r = importNav(h, "header", HEADER_COMMITS);
  const q = (args: string[]) => listed(h, r, [...TEXT, "rev-list", "--date-order", ...FOLD, ...args]).sort();
  const out: Observation[] = [];
  // (c)
  out.push(obs("c author with grep is AND", ["lower"], q(["--author=євген", "--grep=fix"])));
  out.push(obs("c two author items are OR", ["legacy", "lower", "side", "ss", "upper"].sort(), q(["--author=євген", "--author=SS <"])));
  out.push(obs("c author with committer is AND", ["upper"], q(["--author=євген", "--committer=ґанна"])));
  // (d) the author timestamp of "pattern" is 1700000500.
  out.push(obs("d author timestamp text matches nothing", [], q(["--author=1700000500"])));
  // (e)
  out.push(obs("e author upper text folds", ["legacy", "lower", "side", "upper"].sort(), q(["--author=ЄВГЕН"])));
  for (const [lower, upper] of [["є", "Є"], ["і", "І"], ["ї", "Ї"], ["ґ", "Ґ"]] as const) {
    out.push(obs(`e author pair ${lower}`, q([`--author=${upper}`]), q([`--author=${lower}`])));
    out.push(obs(`e committer pair ${lower}`, q([`--committer=${upper}`]), q([`--committer=${lower}`])));
  }
  out.push(obs("e author ẞ matches ß", ["pairs"], q(["--author=ẞ"])));
  out.push(obs("e author ß does not match SS", ["pairs"], q(["--author=ß"])));
  out.push(obs("e author email text", ["upper"], q(["--author=E2@EXAMPLE.ORG"])));
  out.push(obs("e author name and email span", ["lower", "side"].sort(), q(["--author=євген <e@"])));
  // (f)
  out.push(obs("f legacy author matches its UTF-8 text", ["legacy", "lower", "side", "upper"].sort(), q(["--author=Євген"])));
  // Pattern characters match literally.
  out.push(obs("c pattern characters match literally", ["pattern"], q(["--author=a.*b [x]"])));
  // (i) on this fixture without skew, every match stream is a subsequence of the full order. Fact (h) shows a date stream that is not.
  const full = listed(h, r, ["rev-list", "--date-order"]);
  for (const args of [["--author=євген"], ["--committer=ґанна"], ["--since-as-filter=@1700000300 +0000"], ["--until=@1700000500 +0000"]]) {
    const stream = listed(h, r, [...TEXT, "rev-list", "--date-order", ...FOLD, ...args]);
    out.push(obs(`i ${args[0]} stream is a subsequence of the full order`, true, stream.length > 0 && isSubsequence(stream, full)));
  }
  return out;
}

function mailmap(h: GitHost): Observation[] {
  const r = importNav(h, "mailmap", [
    { mark: 1, label: "old", time: 1_700_000_000, author: "Old Name <old@example.org>", message: "old" },
  ], true);
  h.write(`${r.dir}/.mailmap`, "New Name <new@example.org> Old Name <old@example.org>\n");
  const out: Observation[] = [];
  for (const flag of ["--use-mailmap", "--no-use-mailmap"]) {
    const res = run(h, r.dir, [...READ, "rev-list", flag, "main"]);
    out.push(obs(`g rev-list ${flag} exits non-zero`, true, res.exitCode !== 0));
  }
  out.push(obs("g mailmap name does not match", [], listed(h, r, [...TEXT, "rev-list", "--date-order", ...FOLD, "--author=New Name"])));
  out.push(obs("g raw name matches", ["old"], listed(h, r, [...TEXT, "rev-list", "--date-order", ...FOLD, "--author=Old Name"])));
  return out;
}

const T = 1_700_000_000;

// Contract Δ4: the date probe commits, plus a commit at time 5 for the `@5 +0000` form.
function dates(h: GitHost): Observation[] {
  const r = importNav(h, "dates", [
    { mark: 1, label: "t5", time: 5, authorTime: 1_000_000_000 },
    { mark: 2, label: "t-1", time: T - 1, authorTime: 1_000_000_000, from: 1 },
    { mark: 3, label: "t", time: T, authorTime: 1_000_000_000, from: 2 },
    { mark: 4, label: "t+1", time: T + 1, authorTime: 1_000_000_000, from: 3 },
  ]);
  const q = (args: string[]) => listed(h, r, ["rev-list", "--date-order", ...args]).sort();
  const out: Observation[] = [];
  out.push(obs("h since-as-filter @T gives T and T+1", ["t", "t+1"], q([`--since-as-filter=@${T} +0000`])));
  out.push(obs("h until @T gives T-1, T, and older", ["t", "t-1", "t5"], q([`--until=@${T} +0000`])));
  out.push(obs("h both bounds at T give T", ["t"], q([`--since-as-filter=@${T} +0000`, `--until=@${T} +0000`])));
  out.push(obs("h until @5 parses as seconds", ["t5"], q(["--until=@5 +0000"])));
  out.push(obs("h since-as-filter tests the committer date, not the author date", [], q(["--since-as-filter=@999999999 +0000", "--until=@1000000001 +0000"])));
  // Clock skew: "skew" is older than its child and its parent. Plain `--since` stops at it; `--since-as-filter` visits every commit.
  const s = importNav(h, "skew", [
    { mark: 1, label: "a", time: 2_000 },
    { mark: 2, label: "skew", time: 100, from: 1 },
    { mark: 3, label: "c", time: 3_000, from: 2 },
  ]);
  const qs = (args: string[]) => listed(h, s, ["rev-list", "--date-order", ...args]).sort();
  out.push(obs("h plain since hides a commit behind the skew", ["c"], qs(["--since=@500 +0000"])));
  out.push(obs("h since-as-filter shows it", ["a", "c"], qs(["--since-as-filter=@500 +0000"])));
  // Research.md R3 "Order with dates": with a second branch, `--since-as-filter` drops "skew" before the sort, so "a" moves before "m".
  const o = importNav(h, "skew-order", [
    { mark: 1, label: "base", time: 1_000 },
    { mark: 2, ref: "refs/heads/dated", label: "a", time: 1_900, from: 1 },
    { mark: 3, ref: "refs/heads/dated", label: "skew", time: 100, from: 2 },
    { mark: 4, ref: "refs/heads/dated", label: "c", time: 3_000, from: 3 },
    { mark: 5, label: "m", time: 1_500, from: 1 },
  ]);
  const qo = (args: string[]) => listed(h, o, ["rev-list", "--date-order", ...args]);
  out.push(obs("h full date order", ["c", "m", "skew", "a", "base"], qo([])));
  out.push(obs("h since-as-filter breaks the full order", ["c", "a", "m", "base"], qo(["--since-as-filter=@1000 +0000"])));
  return out;
}

// (b) R2: the first-parent walk with `--parents` prints every parent of a merge.
export const FIRST_PARENT_COMMITS: readonly NavCommit[] = [
  { mark: 1, label: "A", time: 1_000 },
  { mark: 2, label: "B", time: 2_000, from: 1 },
  { mark: 3, ref: "refs/heads/feat", label: "F1", time: 3_000, from: 1 },
  { mark: 4, label: "M", time: 2_500, from: 2, merge: [3] },
  { mark: 5, ref: "refs/heads/feat", label: "F2", time: 4_000, from: 3 },
];

function firstParent(h: GitHost): Observation[] {
  const r = importNav(h, "first-parent", FIRST_PARENT_COMMITS);
  const rows = (tips: string[]) => {
    const input = Buffer.from(tips.map((o) => `${o}\n`).join(""));
    return lines(must(h, r.dir, ["--no-lazy-fetch", "--no-optional-locks", "rev-list", "--parents", "--date-order", "--first-parent", "--stdin"], input)).map((l) => l.split(" ").map((o) => r.label.get(o)!).join(" "));
  };
  const main = r.oid.get("M")!;
  const feat = r.oid.get("F2")!;
  return [
    obs("b first-parent --parents prints both merge parents", ["M B F1", "B A", "A"], rows([main])),
    // The side parent F1 is a row of another start. Git prints it after the merge.
    obs("b side parent of a merge is a later row of another start", ["F2 F1", "M B F1", "F1 A", "B A", "A"], rows([main, feat])),
  ];
}

// Plan.md D13: the Go to fixture. A worktree with a merge M8, a remote-tracking ref, an annotated, a nested, and a tree tag, a stash entry, a reflog, and a non-ASCII branch.
export function gotoRepo(h: GitHost): { dir: string; label: (oid: string) => string; cases: [name: string, text: string, expected: string | null][] } {
  const commits: NavCommit[] = [{ mark: 1, label: "c1", time: 1_000, message: "first subject" }];
  for (let i = 2; i <= 8; i++) commits.push({ mark: i, label: `c${i}`, time: 1_000 + i, from: i - 1, message: `subject ${i}` });
  commits.push({ mark: 9, ref: "refs/heads/side", label: "s1", time: 2_000, from: 6, message: "side subject" });
  commits.push({ mark: 10, label: "M8", time: 3_000, from: 8, merge: [9], message: "merge subject" });
  commits.push({ mark: 11, ref: "refs/heads/гілка", label: "uk", time: 3_100, from: 10, message: "branch uk" });
  const r = importNav(h, "goto", commits, true);
  const env = { GIT_AUTHOR_NAME: "A", GIT_AUTHOR_EMAIL: "a@x", GIT_COMMITTER_NAME: "A", GIT_COMMITTER_EMAIL: "a@x", GIT_AUTHOR_DATE: "@4000 +0000", GIT_COMMITTER_DATE: "@4000 +0000" };
  must(h, r.dir, ["update-ref", "refs/remotes/origin/main", r.oid.get("c4")!]);
  must(h, r.dir, ["tag", "-a", "-m", "v1", "v1.0", r.oid.get("c3")!], undefined, env);
  must(h, r.dir, ["tag", "-a", "-m", "nested", "nested", "v1.0"], undefined, env);
  must(h, r.dir, ["tag", "treetag", "main^{tree}"]);
  // HEAD gets the commit "w" with the file `work.txt`, for the `HEAD:<file>` case.
  h.write(`${r.dir}/work.txt`, "work\n");
  must(h, r.dir, ["add", "work.txt"]);
  must(h, r.dir, ["commit", "-q", "-m", "work subject"], undefined, env);
  const w = must(h, r.dir, ["rev-parse", "HEAD"]).trim();
  r.label.set(w, "w");
  h.write(`${r.dir}/work.txt`, "changed\n");
  must(h, r.dir, ["add", "work.txt"]);
  must(h, r.dir, ["stash", "push", "-q"], undefined, env);
  // A second HEAD position gives `HEAD@{1}`. The stash push writes a HEAD reflog entry, so it runs first.
  must(h, r.dir, ["reset", "-q", "--soft", "main~1"]);
  must(h, r.dir, ["reset", "-q", "--soft", w]);
  const stash = must(h, r.dir, ["rev-parse", "stash@{0}"]).trim();
  r.label.set(stash, "stash");
  const tree = must(h, r.dir, ["rev-parse", "main^{tree}"]).trim();
  const m8 = r.oid.get("M8")!;
  return {
    dir: r.dir,
    label: (oid) => r.label.get(oid) ?? oid,
    cases: [
      ["full ID", m8, "M8"],
      ["7-digit short ID", m8.slice(0, 7), "M8"],
      ["branch", "side", "s1"],
      ["remote-tracking branch", "origin/main", "c4"],
      ["annotated tag", "v1.0", "c3"],
      ["nested tag", "nested", "c3"],
      ["tag of a tree", "treetag", null],
      ["tree ID", tree, null],
      ["HEAD~2", "HEAD~2", "c8"],
      ["M8^2", `${m8}^2`, "s1"],
      ["stash@{0}", "stash@{0}", "stash"],
      ["HEAD@{1}", "HEAD@{1}", "M8"],
      ["HEAD:<file>", "HEAD:work.txt", null],
      [":/<subject>", ":/side subject", "s1"],
      ["-x", "-x", null],
      ["nosuch", "nosuch", null],
      ["non-ASCII branch", "гілка", "uk"],
    ],
  };
}

/** Two commits of `h` that share a 4-digit prefix, for the ambiguous short ID case. Null when 1,500 commits give no shared prefix. */
export function ambiguousRepo(h: GitHost): { dir: string; prefix: string | null } {
  const many: NavCommit[] = Array.from({ length: 1500 }, (_, i) => ({ mark: i + 1, ref: "refs/heads/main", label: `m${i}`, time: 10_000 + i, ...(i === 0 ? {} : { from: i }) }));
  const a = importNav(h, "ambiguous", many);
  const seen = new Set<string>();
  for (const oid of a.label.keys()) {
    const p = oid.slice(0, 4);
    if (seen.has(p)) return { dir: a.dir, prefix: p };
    seen.add(p);
  }
  return { dir: a.dir, prefix: null };
}

// (a) R1 and plan.md D13: the Go to cases, with the exit class and the resolved label.
function goTo(h: GitHost): Observation[] {
  const g = gotoRepo(h);
  const resolve = (dir: string, text: string) => {
    // Plan.md D2: step 1 resolves the text, step 2 peels the exact step 1 ID.
    const first = run(h, dir, [...RESOLVE, text]);
    if (first.exitCode !== 0) return { exit: "non-zero", out: first.stdout.toString("utf8") };
    const res = run(h, dir, [...RESOLVE, `${first.stdout.toString("utf8").trim()}^{commit}`]);
    const out = res.stdout.toString("utf8");
    return res.exitCode === 0 ? { exit: 0, out: g.label(out.trim()), oneLine: /^[0-9a-f]+\n$/.test(out) } : { exit: "non-zero", out };
  };
  const out = g.cases.map(([name, text, label]) => obs(`a ${name}`, label === null ? { exit: "non-zero", out: "" } : { exit: 0, out: label, oneLine: true }, resolve(g.dir, text)));
  // Research.md R1: one step with the `^{commit}` suffix makes the suffix part of the `:/` pattern.
  out.push(obs("a one step :/<subject>^{commit} fails", "non-zero", run(h, g.dir, [...RESOLVE, ":/side subject^{commit}"]).exitCode === 0 ? 0 : "non-zero"));
  const a = ambiguousRepo(h);
  out.push(obs("a ambiguous short ID", { exit: "non-zero", out: "" }, a.prefix === null ? "no shared prefix" : resolve(a.dir, a.prefix)));
  return out;
}

export const HISTORY_NAV_FACTS: readonly NavFact[] = [
  { id: "a", title: "rev-parse --verify -q --end-of-options for the Go to cases (R1)", run: goTo },
  { id: "b", title: "rev-list --first-parent --parents prints every merge parent (R2)", run: firstParent },
  { id: "cdefi", title: "author and committer matching (R3)", run: header },
  { id: "g", title: "rev-list and the mailmap (R3)", run: mailmap },
  { id: "h", title: "date bounds and the date probe checks (R4)", run: dates },
];

export function navGitVersion(h: GitHost): string {
  const text = must(h, h.root, ["version"]).trim();
  const m = /^git version (\S+)$/.exec(text);
  if (m === null) throw new Error(`git version output refused: ${JSON.stringify(text)}`);
  return m[1]!;
}
