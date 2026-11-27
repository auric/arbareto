// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 013 T013: the Git probes P1 to P4 and P8 to P10 of research.md R7 (cases T004 to T007 and T010 to T012). Each fact runs on a `GitHost`, so Windows and the WSL distro share the cases.
// Exit codes, log records, and SHA-256 digests decide each fact, never message text. A `match=false` line is a finding for research.md R8, not a failure.
// Every Git process gets `GIT_CONFIG_NOSYSTEM=1` and an empty owned `GIT_CONFIG_GLOBAL`. The only tools are the repository-local stub and canary scripts. No case starts a real diff tool.

import { obs, type Observation } from "./fact-runner";
import { sha256 } from "./git-oracle";
import { gitRun, type GitHost, type GitResult } from "./remote-fixtures";

export interface FileToolsFact {
  id: string;
  title: string;
  run(h: GitHost): Observation[];
}

const ANY_EXIT = Array.from({ length: 256 }, (_, i) => i).concat([-1]);
const GIT_MS = 20_000;
const RUN = crypto.randomUUID().slice(0, 8);
let counter = 0;

// The stub of the harness rules: one record per call, then one record per argument with the SHA-256 of the file, `null` for `/dev/null`, or `absent`.
// A relative argument is a working-tree path. An absolute one is a Git temp file; the log keeps only `temp` for it, so no local path reaches an observation.
const STUB = `#!/bin/sh
{ printf 'call\\t%s\\t%s\\n' "$TOOL_NAME" "$#"
for p in "$@"; do
  case "$p" in /dev/null) n=/dev/null ;; /*|?:/*|?:\\\\*) n=temp ;; *) n="$p" ;; esac
  if [ "$p" = /dev/null ]; then s=null; elif [ -f "$p" ]; then s=$(sha256sum < "$p"); s=\${s%% *}; else s=absent; fi
  printf 'arg\\t%s\\t%s\\n' "$n" "$s"
done; } >> "$STUB_LOG"
exit \${STUB_EXIT:-0}
`;
// The clean filter of P3: lower case, and one log record per run.
const CLEAN = `#!/bin/sh
printf 'clean\\n' >> "$STUB_LOG"
tr 'A-Z' 'a-z'
`;

interface Repo {
  h: GitHost;
  dir: string;
  log: string;
  global: string;
  stub: string;
  other: string;
}

interface Call {
  tool: string;
  args: { name: string; sha256: string }[];
}

function env(r: Repo, extra: Record<string, string> = {}): Record<string, string> {
  return { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: r.global, STUB_LOG: r.log, ...extra };
}

const run = (r: Repo, args: string[], extra: Record<string, string> = {}): GitResult => gitRun(r.h, r.dir, args, { env: env(r, extra), allowExit: ANY_EXIT, timeoutMs: GIT_MS });
const must = (r: Repo, args: string[], extra: Record<string, string> = {}): string => gitRun(r.h, r.dir, args, { env: env(r, extra), timeoutMs: GIT_MS }).stdout.toString("utf8");

// A new repository with the stub as `difftool.stub.cmd` in its local configuration (harness rules), and one commit of `files`.
function repo(h: GitHost, name: string, files: Record<string, string>): Repo {
  const base = `${h.root}/file-tools-${name}-${RUN}-${++counter}`;
  const r: Repo = { h, dir: `${base}/repo`, log: `${base}/stub.log`, global: `${base}/empty.gitconfig`, stub: `${base}/stub.sh`, other: `${base}/other.sh` };
  h.write(r.global, "");
  h.write(r.log, "");
  h.write(r.stub, STUB);
  h.write(r.other, STUB);
  gitRun(h, h.root, ["init", "-q", "-b", "main", r.dir], { env: env(r), timeoutMs: GIT_MS });
  for (const [key, value] of [
    ["user.name", "Arbareto Fixture"],
    ["user.email", "fixture@arbareto.invalid"],
    ["core.autocrlf", "false"],
    ["core.symlinks", "false"],
    ["difftool.stub.cmd", `TOOL_NAME=stub sh '${r.stub}' "$LOCAL" "$REMOTE" "$MERGED"`],
  ]) must(r, ["config", key!, value!]);
  for (const [path, text] of Object.entries(files)) h.write(`${r.dir}/${path}`, text);
  must(r, ["add", "-A"]);
  must(r, ["commit", "-q", "-m", "c1"]);
  return r;
}

// The other program of P1 and P8: the stub script, which logs the tool name `other`.
const otherCommand = (r: Repo) => `TOOL_NAME=other sh '${r.other}'`;

// Reads and empties the log. Each record has exactly the tab fields of `STUB`.
function calls(r: Repo): { calls: Call[]; cleans: number } {
  const text = (r.h.read(r.log) ?? Buffer.alloc(0)).toString("utf8");
  r.h.write(r.log, "");
  const out: Call[] = [];
  let cleans = 0;
  for (const line of text.split("\n")) {
    if (line === "") continue;
    if (line === "clean") {
      cleans++;
      continue;
    }
    const call = /^call\t(stub|other)\t(\d+)$/.exec(line);
    if (call !== null) {
      out.push({ tool: call[1]!, args: [] });
      continue;
    }
    const arg = /^arg\t([^\t]+)\t([0-9a-f]{64}|null|absent)$/.exec(line);
    if (arg === null || out.length === 0) throw new Error(`stub log record refused: ${JSON.stringify(line)}`);
    out.at(-1)!.args.push({ name: arg[1]!, sha256: arg[2]! });
  }
  return { calls: out, cleans };
}

const digestOf = (text: string) => sha256(Buffer.from(text, "utf8"));
const TOOL = ["difftool", "--tool=stub", "--no-prompt"];

// ---- P1 (T004): `diff.<x>.command` from an attribute ----

function p1(h: GitHost): Observation[] {
  const r = repo(h, "p1", { "a.txt": "hello\n" });
  h.write(`${r.dir}/a.txt`, "world\n");
  const plain = run(r, [...TOOL, "--", "a.txt"]);
  const plainLog = calls(r).calls.map((c) => c.tool);
  h.write(`${r.dir}/.git/info/attributes`, "a.txt diff=x\n");
  must(r, ["config", "diff.x.command", otherCommand(r)]);
  const attr = run(r, [...TOOL, "--", "a.txt"]);
  const attrLog = calls(r).calls.map((c) => ({ tool: c.tool, argc: c.args.length }));
  return [
    obs("P1.without-attribute", { exit: 0, calls: ["stub"] }, { exit: plain.exitCode, calls: plainLog }),
    obs("P1.with-attribute", { exit: 0, calls: [{ tool: "other", argc: 7 }] }, { exit: attr.exitCode, calls: attrLog }),
  ];
}

// ---- P2 (T005): a tool with no command and no install starts nothing ----

export const P2_TOOLS = ["nosuch", "tortoisemerge"] as const;

// The P2 fixture: one modified file. The Windows test also starts `P2_TOOLS` in a Job from this repository.
export function p2Repo(h: GitHost): { dir: string; env: Record<string, string>; args: (tool: string) => string[]; launched: () => string[] } {
  const r = repo(h, "p2", { "a.txt": "hello\n" });
  h.write(`${r.dir}/a.txt`, "hello\nx\n");
  return { dir: r.dir, env: env(r), args: (tool) => ["difftool", `--tool=${tool}`, "--no-prompt", "--", "a.txt"], launched: () => launches(r) };
}

// Only the `call` records of the log. The Job run of the Windows test logged `arg` records with an empty digest on 2026-11-26, so it reads only the launches.
function launches(r: Repo): string[] {
  const text = (r.h.read(r.log) ?? Buffer.alloc(0)).toString("utf8");
  r.h.write(r.log, "");
  return text.split("\n").flatMap((line) => /^call\t(stub|other)\t\d+$/.exec(line)?.[1] ?? []);
}

function p2(h: GitHost): Observation[] {
  const f = p2Repo(h);
  const out: Observation[] = [];
  for (const tool of P2_TOOLS) {
    const result = gitRun(h, f.dir, f.args(tool), { env: f.env, allowExit: ANY_EXIT, timeoutMs: GIT_MS });
    out.push(obs(`P2.${tool}`, { exit: 128, stdout: 0, launched: [] }, { exit: result.exitCode, stdout: result.stdout.length, launched: f.launched() }));
  }
  const control = gitRun(h, f.dir, f.args("stub"), { env: f.env, allowExit: ANY_EXIT, timeoutMs: GIT_MS });
  out.push(obs("P2.stub-control", { exit: 0, launched: ["stub"] }, { exit: control.exitCode, launched: f.launched() }));
  return out;
}

// ---- P3 (T006): `diff --quiet` with a clean filter on the working file ----

function p3(h: GitHost): Observation[] {
  const r = repo(h, "p3", { "a.txt": "hello\n" });
  const clean = `${r.dir}/../clean.sh`;
  h.write(clean, CLEAN);
  must(r, ["config", "filter.low.clean", `sh '${clean}'`]);
  h.write(`${r.dir}/.git/info/attributes`, "a.txt filter=low\n");
  const quiet = ["diff", "--quiet", "--no-ext-diff", "--no-textconv", "-M", "-l1000", "HEAD", "--", "a.txt"];
  const step = (text: string | null) => {
    if (text !== null) h.write(`${r.dir}/a.txt`, text);
    const exit = run(r, quiet).exitCode;
    return { exit, cleans: calls(r).cleans };
  };
  // The clean form of "HELLO" is the HEAD blob "hello".
  return [
    obs("P3.unchanged", { exit: 0 }, { exit: step(null).exit }),
    obs("P3.equal-after-clean", { exit: 0, cleanRan: true }, ((s) => ({ exit: s.exit, cleanRan: s.cleans > 0 }))(step("HELLO\n"))),
    obs("P3.different-after-clean", { exit: 1, cleanRan: true }, ((s) => ({ exit: s.exit, cleanRan: s.cleans > 0 }))(step("HELLO2\n"))),
  ];
}

// ---- P4 (T007): "Parent → working file" on a rename ----

function p4(h: GitHost): Observation[] {
  const big = Array.from({ length: 50 }, (_, i) => `${i + 1}\n`).join("");
  const r = repo(h, "p4", { "big.txt": big });
  const parent = must(r, ["rev-parse", "HEAD"]).trim();
  must(r, ["mv", "big.txt", "new.txt"]);
  h.write(`${r.dir}/new.txt`, `${big}51\n`);
  must(r, ["commit", "-q", "-am", "rename"]);
  const both = run(r, [...TOOL, "-M", "-l1000", parent, "--", "new.txt", "big.txt"]);
  const bothLog = calls(r).calls;
  const one = run(r, [...TOOL, "-M", "-l1000", parent, "--", "new.txt"]);
  const oneLog = calls(r).calls;
  const working = digestOf(`${big}51\n`);
  return [
    obs("P4.both-paths", { exit: 0, calls: [[{ name: "temp", sha256: digestOf(big) }, { name: "new.txt", sha256: working }, { name: "big.txt", sha256: "absent" }]] }, { exit: both.exitCode, calls: bothLog.map((c) => c.args) }),
    obs("P4.new-path-only", { exit: 0, calls: [[{ name: "/dev/null", sha256: "null" }, { name: "new.txt", sha256: working }, { name: "new.txt", sha256: working }]] }, { exit: one.exitCode, calls: oneLog.map((c) => c.args) }),
  ];
}

// ---- P8 (T010): an inherited `GIT_DIFFTOOL_EXTCMD` ----

function p8(h: GitHost): Observation[] {
  const r = repo(h, "p8", { "a.txt": "hello\n" });
  h.write(`${r.dir}/a.txt`, "w2\n");
  const result = run(r, [...TOOL, "--", "a.txt"], { GIT_DIFFTOOL_EXTCMD: otherCommand(r) });
  const log = calls(r).calls.map((c) => ({ tool: c.tool, args: c.args }));
  return [obs("P8.extcmd", { exit: 0, calls: [{ tool: "other", args: [{ name: "temp", sha256: digestOf("hello\n") }, { name: "a.txt", sha256: digestOf("w2\n") }] }] }, { exit: result.exitCode, calls: log })];
}

// ---- P9 (T011): a file changed to a symbolic link ----

function p9(h: GitHost): Observation[] {
  const r = repo(h, "p9", { "t.txt": "filebody\n", "tgt.txt": "target\n" });
  // `update-index --cacheinfo 120000` makes the link entry on every host; `core.symlinks=false` keeps the working file plain.
  const blob = gitRun(h, r.dir, ["hash-object", "-w", "--stdin"], { env: env(r), input: Buffer.from("tgt.txt"), timeoutMs: GIT_MS }).stdout.toString("utf8").trim();
  must(r, ["update-index", "--cacheinfo", `120000,${blob},t.txt`]);
  must(r, ["commit", "-q", "-m", "typechange"]);
  const status = must(r, ["diff", "--name-status", "-z", "HEAD~1", "HEAD", "--", "t.txt"]);
  const result = run(r, [...TOOL, "HEAD~1", "HEAD", "--", "t.txt"]);
  const log = calls(r).calls.map((c) => c.args);
  return [
    obs("P9.name-status", "T\0t.txt\0", status),
    obs("P9.calls", { exit: 0, calls: [[{ name: "temp", sha256: digestOf("filebody\n") }, { name: "temp", sha256: digestOf("tgt.txt") }, { name: "t.txt", sha256: digestOf("filebody\n") }]] }, { exit: result.exitCode, calls: log }),
  ];
}

// ---- P10 (T012): a tool that exits 1 ----

function p10(h: GitHost): Observation[] {
  const r = repo(h, "p10", { "a.txt": "hello\n" });
  h.write(`${r.dir}/a.txt`, "z\n");
  const plain = run(r, [...TOOL, "--", "a.txt"], { STUB_EXIT: "1" });
  const plainCalls = calls(r).calls.length;
  const trusted = run(r, [...TOOL, "--trust-exit-code", "--", "a.txt"], { STUB_EXIT: "1" });
  const trustedCalls = calls(r).calls.length;
  return [obs("P10.tool-exit-1", { plain: { exit: 0, calls: 1 }, trusted: { exit: 128, calls: 1 } }, { plain: { exit: plain.exitCode, calls: plainCalls }, trusted: { exit: trusted.exitCode, calls: trustedCalls } })];
}

export const FILE_TOOLS_FACTS: FileToolsFact[] = [
  { id: "T004", title: "P1 diff.<x>.command from an attribute", run: p1 },
  { id: "T005", title: "P2 --tool=nosuch and --tool=tortoisemerge start nothing", run: p2 },
  { id: "T006", title: "P3 diff --quiet with a clean filter", run: p3 },
  { id: "T007", title: "P4 rename pairing in parent to working file", run: p4 },
  { id: "T010", title: "P8 GIT_DIFFTOOL_EXTCMD", run: p8 },
  { id: "T011", title: "P9 type-changed row", run: p9 },
  { id: "T012", title: "P10 tool exit 1 with and without --trust-exit-code", run: p10 },
];

export function fileToolsGitVersion(h: GitHost): string {
  const out = gitRun(h, h.root, ["version"], { env: { GIT_CONFIG_NOSYSTEM: "1" }, timeoutMs: GIT_MS }).stdout.toString("utf8").trim();
  const m = /^git version (\S+)$/.exec(out);
  if (m === null) throw new Error(`git version output refused: ${JSON.stringify(out)}`);
  return m[1]!;
}
