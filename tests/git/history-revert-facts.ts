// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 T009: the Git facts of research.md R2 P1 and P4, the R6 items, and the forward rows. Each fact runs on a `GitHost`, so Windows and the WSL distro share the cases.
// Exit codes, `-z` records, object IDs, and bytes decide each fact, never message text. A `match=false` line is a finding for research.md R7, not a failure.
// Each oracle runs `git revert`, `git cherry-pick`, or `git restore` only in an owned scratch copy.

import { obs, type Observation } from "./fact-runner";
import { sha256 } from "./git-oracle";
import { rng } from "./history-fixtures";
import { gitRun, type GitHost, type GitResult } from "./remote-fixtures";

export interface HistoryFact {
  id: string;
  title: string;
  run(h: GitHost): Observation[];
  // The task that prints the OBSERVATION lines, when it is not the task of the test file.
  task?: string;
}

const ANY_EXIT = Array.from({ length: 256 }, (_, i) => i).concat([-1]);
const NUL = "\0";

const bytes = (input: Uint8Array | string) => (typeof input === "string" ? new Uint8Array(Buffer.from(input, "utf8")) : input);
const run = (h: GitHost, cwd: string, args: string[], input?: Uint8Array | string): GitResult => gitRun(h, cwd, args, { ...(input === undefined ? {} : { input: bytes(input) }), allowExit: ANY_EXIT });
const must = (h: GitHost, cwd: string, args: string[], input?: Uint8Array | string): GitResult => gitRun(h, cwd, args, input === undefined ? {} : { input: bytes(input) });
const out = (h: GitHost, cwd: string, args: string[], input?: Uint8Array | string) => must(h, cwd, args, input).stdout.toString("utf8");

// One run token, so a second run in the same fixture root never meets a folder of the first.
const RUN = crypto.randomUUID().slice(0, 8);
let counter = 0;

function init(h: GitHost, name: string): string {
  const dir = `${h.root}/${name}-${RUN}-${++counter}`;
  must(h, h.root, ["init", "-q", "-b", "main", dir]);
  must(h, dir, ["config", "core.autocrlf", "false"]);
  return dir;
}

function copyOf(h: GitHost, dir: string, name: string): string {
  const copy = `${dir}-${name}`;
  h.copy(dir, copy);
  return copy;
}

function commit(h: GitHost, dir: string, message: string, paths: string[] = ["-A"]): string {
  must(h, dir, ["add", ...paths]);
  must(h, dir, ["commit", "-q", "--allow-empty", "-m", message]);
  return out(h, dir, ["rev-parse", "HEAD"]).trim();
}

// `n` lines `line <i>`, with the 1-based `edits`.
const lines = (n: number, edits: Record<number, string> = {}, eol = "\n") => Array.from({ length: n }, (_, i) => `${edits[i + 1] ?? `line ${i + 1}`}${eol}`).join("");

const blobAt = (h: GitHost, dir: string, rev: string, path: string) => out(h, dir, ["rev-parse", `${rev}:${path}`]).trim();
const writeBlob = (h: GitHost, dir: string, content: Uint8Array | string) => out(h, dir, ["hash-object", "-w", "--no-filters", "--stdin"], content).trim();
const catBlob = (h: GitHost, dir: string, oid: string) => must(h, dir, ["cat-file", "blob", oid]).stdout;
const digest = (content: Uint8Array | null) => (content === null ? null : { size: content.length, sha256: sha256(content) });

interface Merge {
  exit: number;
  oid: string;
}

// git-merge-file(1) `--object-id` without `-p`: the result goes to the object store, and stdout holds its object ID.
function mergeFile(h: GitHost, dir: string, ours: string, base: string, theirs: string, algorithm = "histogram"): Merge {
  const r = run(h, dir, ["merge-file", "--object-id", `--diff-algorithm=${algorithm}`, ours, base, theirs]);
  return { exit: r.exitCode, oid: r.stdout.toString("utf8").trim() };
}

interface IndexEntry {
  mode: string;
  oid: string;
  stage: number;
  path: string;
}

// git-ls-files(1) `--stage -z`: `<mode> SP <object> SP <stage> TAB <file> NUL`.
function indexEntries(h: GitHost, dir: string, paths: string[] = []): IndexEntry[] {
  const text = out(h, dir, ["ls-files", "-s", "-z", ...(paths.length > 0 ? ["--", ...paths] : [])]);
  return text
    .split(NUL)
    .filter((r) => r !== "")
    .map((r) => {
      const m = /^([0-7]{6}) ([0-9a-f]+) ([0-3])\t([\s\S]+)$/.exec(r);
      if (m === null) throw new Error(`ls-files record refused: ${JSON.stringify(r)}`);
      return { mode: m[1]!, oid: m[2]!, stage: Number(m[3]), path: m[4]! };
    });
}

// The verdict of a merge: clean with its result blob, or conflicted.
type Verdict = { clean: true; blob: string } | { clean: false };
const mergeVerdict = (m: Merge): Verdict => (m.exit === 0 ? { clean: true, blob: m.oid } : { clean: false });

interface Oracle {
  exit: number;
  entries: IndexEntry[];
  working: ReturnType<typeof digest>;
}

// The index entries of `path` and its working digest after one Git step in a scratch copy.
function oracle(h: GitHost, dir: string, name: string, path: string, args: string[], before: (copy: string) => void = () => {}): Oracle {
  const copy = copyOf(h, dir, name);
  before(copy);
  const r = run(h, copy, args);
  return { exit: r.exitCode, entries: indexEntries(h, copy, [path]), working: digest(h.read(`${copy}/${path}`)) };
}

// A clean oracle has exit 0 and one stage-0 entry, or no entry.
function oracleVerdict(o: Oracle): Verdict | { clean: true; blob: null } {
  if (o.exit !== 0 || o.entries.some((e) => e.stage !== 0)) return { clean: false };
  return { clean: true, blob: o.entries[0]?.oid ?? null };
}

// ---- research.md R2 P1: the merge-file exits ----

function p1(h: GitHost): Observation[] {
  const dir = init(h, "p1");
  const blob = (content: Uint8Array | string) => writeBlob(h, dir, content);
  const base = blob(lines(9));
  const clean = mergeFile(h, dir, blob(lines(9, { 1: "ours 1" })), base, blob(lines(9, { 9: "theirs 9" })));
  const one = mergeFile(h, dir, blob(lines(9, { 5: "ours 5" })), base, blob(lines(9, { 5: "theirs 5" })));
  const two = mergeFile(h, dir, blob(lines(9, { 1: "ours 1", 9: "ours 9" })), base, blob(lines(9, { 1: "theirs 1", 9: "theirs 9" })));
  const binary = mergeFile(h, dir, blob(Uint8Array.of(0x61, 0, 0x62, 0x0a)), blob(Uint8Array.of(0x61, 0, 0x63, 0x0a)), blob(Uint8Array.of(0x61, 0, 0x64, 0x0a)));
  const bogus = mergeFile(h, dir, base, base, base, "bogus");
  const myers = mergeFile(h, dir, blob(lines(9, { 1: "ours 1" })), base, blob(lines(9, { 9: "theirs 9" })), "myers");
  const oidLine = (m: Merge) => /^[0-9a-f]{40}$/.test(m.oid) && run(h, dir, ["cat-file", "-e", m.oid]).exitCode === 0;
  return [
    obs("P1.exits", { clean: 0, one: 1, two: 2, binary: 255, bogus: 129, myers: 0 }, { clean: clean.exit, one: one.exit, two: two.exit, binary: binary.exit, bogus: bogus.exit, myers: myers.exit }),
    obs("P1.clean-result", digest(bytes(lines(9, { 1: "ours 1", 9: "theirs 9" }))), digest(catBlob(h, dir, clean.oid))),
    // Research.md R5: a conflicted merge also writes its blob and prints its ID.
    obs("P1.object-written", { clean: true, one: true, two: true }, { clean: oidLine(clean), one: oidLine(one), two: oidLine(two) }),
    obs("P1.no-object-on-error", { binary: "", bogus: "" }, { binary: binary.oid, bogus: bogus.oid }),
  ];
}

// ---- research.md R2 P4: the `cat-file --batch --filters` header ----

function p4(h: GitHost): Observation[] {
  const observations: Observation[] = [];
  const settings: [string, (dir: string) => void, string][] = [
    ["autocrlf", (dir) => must(h, dir, ["config", "core.autocrlf", "true"]), lines(4)],
    ["ident", (dir) => h.write(`${dir}/.gitattributes`, "f.txt ident\n"), `$Id$\n${lines(3)}`],
  ];
  for (const [name, set, content] of settings) {
    const dir = init(h, `p4-${name}`);
    set(dir);
    h.write(`${dir}/f.txt`, content);
    commit(h, dir, name);
    const oid = blobAt(h, dir, "HEAD", "f.txt");
    const clean = Number(out(h, dir, ["cat-file", "-s", oid]).trim());
    const batch = must(h, dir, ["cat-file", "--batch", "--filters"], `${oid} f.txt\n`).stdout;
    const lf = batch.indexOf(0x0a);
    const header = /^([0-9a-f]+) blob (\d+)$/.exec(batch.subarray(0, lf).toString("latin1"));
    // One object: the body runs from the header end to the last LF.
    const body = batch.subarray(lf + 1, batch.length - 1);
    const single = must(h, dir, ["cat-file", "--filters", "--path=f.txt", oid]).stdout;
    observations.push(
      obs(`P4.${name}.header-size`, clean, header === null ? null : Number(header[2])),
      obs(`P4.${name}.batch-body`, digest(single), digest(body)),
      obs(`P4.${name}.body-above-header`, true, header !== null && body.length > Number(header[2])),
    );
  }
  return observations;
}

// ---- research.md R6: `update-index --index-info` with a missing object ----

function missingObject(h: GitHost): Observation[] {
  const dir = init(h, "missing");
  h.write(`${dir}/a.txt`, "a\n");
  commit(h, dir, "a");
  const missing = "0123456789abcdef0123456789abcdef01234567";
  const absent = run(h, dir, ["cat-file", "-e", missing]).exitCode !== 0;
  const r = run(h, dir, ["update-index", "-z", "--index-info"], `100644 ${missing}\tghost.txt${NUL}`);
  const entries = indexEntries(h, dir, ["ghost.txt"]).map(({ mode, oid, stage }) => ({ mode, oid, stage }));
  return [
    obs("index-info.fixture-object-absent", true, absent),
    obs("index-info.missing-object", "record", { exit: r.exitCode, entries }, true),
  ];
}

// ---- research.md R6: `merge.renormalize` and `merge=union` against `git revert --no-commit` ----

// P holds CRLF bytes under `text`, C renormalizes them to LF, and D edits line 1. The revert of C merges D, C, and P.
function renormalize(h: GitHost): Observation[] {
  const dir = init(h, "renormalize");
  h.write(`${dir}/f.txt`, lines(9, {}, "\r\n"));
  commit(h, dir, "crlf blob");
  h.write(`${dir}/.gitattributes`, "*.txt text\n");
  const p = commit(h, dir, "attributes", [".gitattributes"]);
  must(h, dir, ["add", "--renormalize", "f.txt"]);
  const c = commit(h, dir, "renormalize", ["f.txt"]);
  h.write(`${dir}/f.txt`, lines(9, { 1: "later 1" }));
  commit(h, dir, "later", ["f.txt"]);
  const fixture = { pCrlf: catBlob(h, dir, blobAt(h, dir, p, "f.txt")).includes("\r\n"), cLf: !catBlob(h, dir, blobAt(h, dir, c, "f.txt")).includes("\r") };
  const merged = mergeFile(h, dir, blobAt(h, dir, "HEAD", "f.txt"), blobAt(h, dir, c, "f.txt"), blobAt(h, dir, p, "f.txt"));
  const on = oracle(h, dir, "on", "f.txt", ["-c", "merge.renormalize=true", "revert", "--no-commit", c]);
  const off = oracle(h, dir, "off", "f.txt", ["-c", "merge.renormalize=false", "revert", "--no-commit", c]);
  const verdict = mergeVerdict(merged);
  return [
    obs("renormalize.fixture", { pCrlf: true, cLf: true }, fixture),
    // Control: the setting changes the oracle, so the fixture can show a difference.
    obs("renormalize.control-differs", true, JSON.stringify(oracleVerdict(on)) !== JSON.stringify(oracleVerdict(off))),
    obs("renormalize.oracles", "record", { true: on, false: off, mergeFile: merged }, true),
    // FR-051: the refusal stays while merge-file differs from `git revert` with the setting.
    obs("renormalize.merge-file-equals-revert-true", false, JSON.stringify(verdict) === JSON.stringify(oracleVerdict(on))),
    obs("renormalize.merge-file-equals-revert-false", true, JSON.stringify(verdict) === JSON.stringify(oracleVerdict(off))),
  ];
}

// C edits line 5, and D edits it again. `merge=union` keeps both sides. The control turns the attribute off with `!merge` in `info/attributes`.
function union(h: GitHost): Observation[] {
  const dir = init(h, "union");
  h.write(`${dir}/.gitattributes`, "f.txt merge=union\n");
  h.write(`${dir}/f.txt`, lines(9));
  commit(h, dir, "P");
  h.write(`${dir}/f.txt`, lines(9, { 5: "commit 5" }));
  const c = commit(h, dir, "C");
  h.write(`${dir}/f.txt`, lines(9, { 5: "later 5" }));
  commit(h, dir, "D");
  const merged = mergeFile(h, dir, blobAt(h, dir, "HEAD", "f.txt"), blobAt(h, dir, c, "f.txt"), blobAt(h, dir, `${c}^`, "f.txt"));
  const on = oracle(h, dir, "union", "f.txt", ["revert", "--no-commit", c]);
  const off = oracle(h, dir, "plain", "f.txt", ["revert", "--no-commit", c], (copy) => h.write(`${copy}/.git/info/attributes`, "f.txt !merge\n"));
  const verdict = mergeVerdict(merged);
  return [
    obs("union.control-differs", true, JSON.stringify(oracleVerdict(on)) !== JSON.stringify(oracleVerdict(off))),
    obs("union.oracles", "record", { union: on, plain: off, mergeFile: merged }, true),
    obs("union.merge-file-equals-revert", false, JSON.stringify(verdict) === JSON.stringify(oracleVerdict(on))),
    obs("union.merge-file-equals-plain-revert", true, JSON.stringify(verdict) === JSON.stringify(oracleVerdict(off))),
  ];
}

// ---- research.md R6: a fixture where `myers` and `histogram` give different verdicts ----

const TRIALS = 1000;
const WORDS = ["a", "a", "b", "{", "}", "", "x"];

function mutate(rand: () => number, base: string[]): string[] {
  const next = [...base];
  const edits = 1 + Math.floor(rand() * 2);
  for (let e = 0; e < edits; e++) {
    const at = Math.floor(rand() * (next.length + 1));
    const word = WORDS[Math.floor(rand() * WORDS.length)]!;
    const kind = Math.floor(rand() * 3);
    if (kind === 0 && at < next.length) next[at] = `${word}${e}`;
    else if (kind === 1) next.splice(at, 0, word);
    else if (at < next.length) next.splice(at, 1);
  }
  return next;
}

// gitformat-loose(5): `blob <size> NUL <content>` under SHA-1.
const blobId = (content: Uint8Array) => new Bun.CryptoHasher("sha1").update(Buffer.concat([Buffer.from(`blob ${content.length}\0`), content])).digest("hex");

function algorithms(h: GitHost): Observation[] {
  const dir = init(h, "algorithms");
  const rand = rng(12);
  const text = (l: string[]) => bytes(l.map((line) => `${line}\n`).join(""));
  const trials = Array.from({ length: TRIALS }, () => {
    const base = Array.from({ length: 6 + Math.floor(rand() * 5) }, () => WORDS[Math.floor(rand() * WORDS.length)]!);
    return { base: text(base), ours: text(mutate(rand, base)), theirs: text(mutate(rand, base)) };
  });
  // git-fast-import(1) `blob` and `data <count>`: one process writes every blob.
  const stream = Buffer.concat(trials.flatMap((t) => [t.base, t.ours, t.theirs]).flatMap((b) => [Buffer.from(`blob\ndata ${b.length}\n`), b, Buffer.from("\n")]));
  must(h, dir, ["fast-import", "--quiet"], stream);
  let differs = 0;
  let found: Record<string, unknown> | null = null;
  for (const [i, t] of trials.entries()) {
    const [ours, base, theirs] = [blobId(t.ours), blobId(t.base), blobId(t.theirs)];
    const m = mergeFile(h, dir, ours, base, theirs, "myers");
    const g = mergeFile(h, dir, ours, base, theirs, "histogram");
    if (m.exit === g.exit) continue;
    differs++;
    if ((m.exit === 0) !== (g.exit === 0)) {
      const show = (b: Uint8Array) => Buffer.from(b).toString("utf8");
      found = { trial: i, base: show(t.base), ours: show(t.ours), theirs: show(t.theirs), myers: m.exit, histogram: g.exit };
      break;
    }
  }
  return [obs("algorithms.verdict-differs", "record", found ?? { found: false, trials: TRIALS, exitCountDiffers: differs }, true)];
}

// ---- research.md R6 forward rows ----

// P has 20 lines. C on `side` edits line 15. D on `main` edits line 2.
function pickFixture(h: GitHost, name: string): { dir: string; p: string; c: string } {
  const dir = init(h, name);
  h.write(`${dir}/f.txt`, lines(20));
  const p = commit(h, dir, "P");
  must(h, dir, ["switch", "-q", "-c", "side"]);
  h.write(`${dir}/f.txt`, lines(20, { 15: "commit 15" }));
  const c = commit(h, dir, "C");
  must(h, dir, ["switch", "-q", "main"]);
  h.write(`${dir}/f.txt`, lines(20, { 2: "later 2" }));
  commit(h, dir, "D");
  return { dir, p, c };
}

const PICK = (c: string) => ["cherry-pick", "--no-commit", c];

function pick(h: GitHost): Observation[] {
  const { dir, p, c } = pickFixture(h, "pick");
  const [pBlob, cBlob] = [blobAt(h, dir, p, "f.txt"), blobAt(h, dir, c, "f.txt")];
  const clean = mergeFile(h, dir, blobAt(h, dir, "HEAD", "f.txt"), pBlob, cBlob);
  const cleanOracle = oracle(h, dir, "clean", "f.txt", PICK(c));

  // Dirty index (two copies): the merge takes the index blob, and the oracle commits the index state first.
  const staged = copyOf(h, dir, "staged");
  h.write(`${staged}/f.txt`, lines(20, { 2: "later 2", 8: "staged 8" }));
  must(h, staged, ["add", "f.txt"]);
  const indexMerge = mergeFile(h, staged, indexEntries(h, staged, ["f.txt"])[0]!.oid, pBlob, cBlob);
  const indexOracle = oracle(h, staged, "commit", "f.txt", PICK(c), (copy) => must(h, copy, ["commit", "-q", "-m", "index state"]));

  // Dirty working file: the merge takes the clean form, and the oracle commits the working state first.
  const working = copyOf(h, dir, "working");
  const workBytes = lines(20, { 2: "later 2", 10: "work 10" });
  h.write(`${working}/f.txt`, workBytes);
  const cleanForm = out(h, working, ["hash-object", "-w", "--stdin", "--path=f.txt"], workBytes).trim();
  const workMerge = mergeFile(h, working, cleanForm, pBlob, cBlob);
  const workOracle = oracle(h, working, "commit", "f.txt", PICK(c), (copy) => commit(h, copy, "working state", ["f.txt"]));
  // Research.md R6 risk 7: `cherry-pick -n` on the dirty working file itself.
  const dirty = oracle(h, working, "dirty", "f.txt", PICK(c));
  return [
    obs("pick.clean", { clean: true, equal: true }, { clean: clean.exit === 0, equal: JSON.stringify(mergeVerdict(clean)) === JSON.stringify(oracleVerdict(cleanOracle)) && JSON.stringify(cleanOracle.working) === JSON.stringify(digest(catBlob(h, dir, clean.oid))) }),
    obs("pick.dirty-index", { clean: true, equal: true }, { clean: indexMerge.exit === 0, equal: JSON.stringify(mergeVerdict(indexMerge)) === JSON.stringify(oracleVerdict(indexOracle)) }),
    obs("pick.dirty-working", { clean: true, equal: true }, { clean: workMerge.exit === 0, equal: JSON.stringify(mergeVerdict(workMerge)) === JSON.stringify(oracleVerdict(workOracle)) }),
    obs("pick.dirty-working-refused", "record", { exit: dirty.exit, working: JSON.stringify(dirty.working) === JSON.stringify(digest(bytes(workBytes))) }, true),
  ];
}

// C adds g.txt, and D adds g.txt with other bytes.
function addAdd(h: GitHost): Observation[] {
  const dir = init(h, "add-add");
  h.write(`${dir}/f.txt`, lines(3));
  commit(h, dir, "P");
  must(h, dir, ["switch", "-q", "-c", "side"]);
  h.write(`${dir}/g.txt`, "side g\n");
  const c = commit(h, dir, "C");
  must(h, dir, ["switch", "-q", "main"]);
  h.write(`${dir}/g.txt`, "main g\n");
  commit(h, dir, "D");
  const o = oracle(h, dir, "pick", "g.txt", PICK(c));
  return [obs("add-add.stages", { conflicted: true, stages: [2, 3] }, { conflicted: o.exit !== 0, stages: o.entries.map((e) => e.stage) }), obs("add-add.oracle", "record", o, true)];
}

// C adds dir1/c.txt. D renames dir1 to dir2. Arbareto creates the C path dir1/c.txt.
function directoryRename(h: GitHost): Observation[] {
  const dir = init(h, "dir-rename");
  h.write(`${dir}/dir1/a.txt`, "a\n");
  h.write(`${dir}/dir1/b.txt`, "b\n");
  commit(h, dir, "P");
  must(h, dir, ["switch", "-q", "-c", "side"]);
  h.write(`${dir}/dir1/c.txt`, "c\n");
  const c = commit(h, dir, "C");
  must(h, dir, ["switch", "-q", "main"]);
  must(h, dir, ["mv", "dir1", "dir2"]);
  commit(h, dir, "D");
  const copy = copyOf(h, dir, "pick");
  const r = run(h, copy, PICK(c));
  const entries = indexEntries(h, copy).filter((e) => e.path.endsWith("c.txt")).map(({ path, stage }) => ({ path, stage }));
  return [obs("directory-rename.pick", "record", { exit: r.exitCode, entries }, true), obs("directory-rename.at-C-path", true, entries.some((e) => e.path === "dir1/c.txt" && e.stage === 0))];
}

// C lacks g.txt. git-restore(1): a tracked path that the source lacks is removed to match the source.
function restoreDeletes(h: GitHost): Observation[] {
  const dir = init(h, "restore");
  h.write(`${dir}/f.txt`, "f\n");
  const c = commit(h, dir, "C");
  h.write(`${dir}/g.txt`, "g\n");
  commit(h, dir, "later");
  const o = oracle(h, dir, "restore", "g.txt", ["restore", `--source=${c}`, "--staged", "--worktree", "--", "g.txt"]);
  return [obs("restore.deletes", { exit: 0, entries: [], working: null }, { exit: o.exit, entries: o.entries, working: o.working })];
}

// C edits line 15 with mode 100644. A later commit sets 100755. Git keeps the current mode in both directions.
// `core.filemode=false`: the index mode alone changes, so a Linux working file with mode 0644 is no local change.
function modeRule(h: GitHost): Observation[] {
  const { dir, c } = pickFixture(h, "mode-pick");
  must(h, dir, ["config", "core.filemode", "false"]);
  must(h, dir, ["update-index", "--chmod=+x", "f.txt"]);
  must(h, dir, ["commit", "-q", "-m", "chmod"]);
  const picked = oracle(h, dir, "pick", "f.txt", PICK(c));

  const back = init(h, "mode-revert");
  must(h, back, ["config", "core.filemode", "false"]);
  h.write(`${back}/f.txt`, lines(20));
  commit(h, back, "P");
  h.write(`${back}/f.txt`, lines(20, { 15: "commit 15" }));
  const c2 = commit(h, back, "C");
  must(h, back, ["update-index", "--chmod=+x", "f.txt"]);
  must(h, back, ["commit", "-q", "-m", "chmod"]);
  const reverted = oracle(h, back, "revert", "f.txt", ["revert", "--no-commit", c2]);
  const modeOf = (o: Oracle) => ({ exit: o.exit, modes: o.entries.map((e) => e.mode) });
  return [obs("mode.pick-keeps-ours", { exit: 0, modes: ["100755"] }, modeOf(picked)), obs("mode.revert-keeps-ours", { exit: 0, modes: ["100755"] }, modeOf(reverted))];
}

// C edits lines 5 to 7 and 15, and HEAD is C. The pick of line 6 alone merges with base P and theirs = P plus line 6 of C.
function partialOnC(h: GitHost): Observation[] {
  const dir = init(h, "partial");
  h.write(`${dir}/f.txt`, lines(20));
  const p = commit(h, dir, "P");
  h.write(`${dir}/f.txt`, lines(20, { 5: "commit 5", 6: "commit 6", 7: "commit 7", 15: "commit 15" }));
  const c = commit(h, dir, "C");
  const theirs = writeBlob(h, dir, lines(20, { 6: "commit 6" }));
  const m = mergeFile(h, dir, blobAt(h, dir, c, "f.txt"), blobAt(h, dir, p, "f.txt"), theirs);
  const whole = mergeFile(h, dir, blobAt(h, dir, c, "f.txt"), blobAt(h, dir, p, "f.txt"), blobAt(h, dir, c, "f.txt"));
  return [obs("partial-on-C.merge", { clean: false }, { clean: m.exit === 0 }), obs("partial-on-C.exits", "record", { partial: m.exit, whole: whole.exit, wholeUnchanged: whole.oid === blobAt(h, dir, c, "f.txt") }, true)];
}

// Task T067, plan.md D7 binary rule: the numstat counts of `commitNumstatArgs`, the `merge-file` exit, and the `diff` attribute, for binary and text content.
// The revert direction merges ours = a later version, base = C, and theirs = P.
function binaryRow(h: GitHost): Observation[] {
  const contents = { binary: (n: number) => Uint8Array.of(1, 0, 2, n, 0, 3), text: (n: number) => lines(9, { [n]: `edit ${n}` }) };
  const attributes = { none: null, "-diff": "-diff", "diff=drv": "diff=drv" } as const;
  // The rule of plan.md D7 needs these facts. Text never reaches it, because its merge is clean.
  const expected = {
    binary: { none: { numstat: "-", merge: 255, diff: "unspecified" }, "-diff": { numstat: "-", merge: 255, diff: "unset" }, "diff=drv": { numstat: "-", merge: 255, diff: "drv" } },
    text: { none: { numstat: "counts", merge: 0, diff: "unspecified" }, "-diff": { numstat: "-", merge: 0, diff: "unset" }, "diff=drv": { numstat: "counts", merge: 0, diff: "drv" } },
  } as const;
  const rows: Observation[] = [];
  for (const [kind, content] of Object.entries(contents) as [keyof typeof contents, (n: number) => Uint8Array | string][])
    for (const [name, attribute] of Object.entries(attributes) as [keyof typeof attributes, string | null][]) {
      const dir = init(h, `binary-${kind}`);
      if (attribute !== null) h.write(`${dir}/.gitattributes`, `f.dat ${attribute}\n`);
      h.write(`${dir}/f.dat`, content(2));
      const p = commit(h, dir, "P");
      h.write(`${dir}/f.dat`, content(4));
      const c = commit(h, dir, "C");
      h.write(`${dir}/f.dat`, content(8));
      commit(h, dir, "later");
      // `commitNumstatArgs` (src/git-service/commands.ts) without the read prefix options.
      const numstat = out(h, dir, ["diff-tree", "--numstat", "-z", "--no-textconv", "--no-ext-diff", "--no-relative", "--ignore-submodules=dirty", "-M", "-l1000", p, c, "--", "f.dat"]);
      const counts = /^-\t-\t/.test(numstat) ? "-" : /^[0-9]+\t[0-9]+\t/.test(numstat) ? "counts" : numstat;
      const m = mergeFile(h, dir, blobAt(h, dir, "HEAD", "f.dat"), blobAt(h, dir, c, "f.dat"), blobAt(h, dir, p, "f.dat"));
      const diff = out(h, dir, ["check-attr", "-z", "diff", "--", "f.dat"]).split(NUL)[2];
      rows.push(obs(`binary.${kind}.${name}`, expected[kind][name], { numstat: counts, merge: m.exit, diff }));
    }
  return rows;
}

export const HISTORY_REVERT_FACTS: HistoryFact[] = [
  { id: "P1", title: "merge-file --object-id exits and object writes", run: p1 },
  { id: "P4", title: "cat-file --batch --filters header size with autocrlf and ident", run: p4 },
  { id: "R6.index-info", title: "update-index --index-info with a missing object", run: missingObject },
  { id: "R6.renormalize", title: "merge.renormalize: merge-file against git revert --no-commit", run: renormalize },
  { id: "R6.union", title: "merge=union: merge-file against git revert --no-commit", run: union },
  { id: "R6.algorithms", title: "a fixture where myers and histogram give different verdicts", run: algorithms },
  { id: "R6.pick", title: "forward merge-file against git cherry-pick --no-commit, with a dirty index and a dirty working file", run: pick },
  { id: "R6.add-add", title: "an add/add pick", run: addAdd },
  { id: "R6.directory-rename", title: "a pick into a renamed directory", run: directoryRename },
  { id: "R6.restore", title: "git restore --source=C deletes a path that C lacks", run: restoreDeletes },
  { id: "R6.mode", title: "the mode rule of pick and revert", run: modeRule },
  { id: "R6.partial", title: "a partial pick on ours = C", run: partialOnC },
  { id: "T067.binary", title: "numstat binary against the diff attribute, with the merge-file exit", run: binaryRow, task: "T067" },
];

export function historyGitVersion(h: GitHost): string {
  const text = out(h, h.root, ["version"]).trim();
  const m = /^git version (\S+)$/.exec(text);
  if (m === null) throw new Error(`git version output refused: ${JSON.stringify(text)}`);
  return m[1]!;
}
