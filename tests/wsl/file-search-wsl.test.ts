// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 026 T040 (spec US5, SC-008; contract Δ1 to Δ3): `searchFiles` and `readWorkingFile` in a repository of the distro of `ARBARETO_WSL_DISTRO`. `Local: WSL`, alone.
// The service runs on the `tests/git/bun-runner.ts` shell double, which runs the real wrapper of `src/contracts/wsl-process.json`. Each repository is one `fast-import` stream of the distro Git, so the modes and names are exact.
// Oracle: the distro Git `git grep -z -n --column -I` with `LC_ALL=C.UTF-8`. T014: the research R2 and R3 facts of `tests/git/file-search-facts.test.ts` on the distro Git.
// Control: drop `-i` in `oracleArgs`; the first search comparison must fail.

import { describe, expect } from "bun:test";
import { SearchFilesResult } from "../../src/contracts/envelope";
import { BLAME_FILE_BYTES, BLAME_FILE_LINES, SEARCH_LINE_BYTES } from "../../src/contracts/limits";
import { printOrigin } from "../origin";
import { b64, envelope, grepRows, oracleArgs, payload, rows, type Found, type Options, type Viewed } from "../git/file-search-harness";
import { fiModes, gitOut, gitRun, importStream } from "../git/remote-fixtures";
import type { Service } from "../git/service-harness";
import { sh } from "./fixtures";
import { hostOf, open, type Repo, request, useWorkbenchWsl, W, withWsl } from "./workbench-wsl-harness";
import type { WslHost } from "./wsl-host";

for (const module of ["file-search", "grep-parser", "working-file", "commands"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
printOrigin("./file-search-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

const LOCALE = { LC_ALL: "C.UTF-8" };
type Entries = Record<string, [mode: string, content: string]>;
const file = (content: string): [string, string] => ["100644", content];

const CASES = ["Виправлення", "ВИПРАВЛЕННЯ", "є", "Є", "і", "І", "ї", "Ї", "ґ", "Ґ", "straße", "STRAẞE", "STRASSE"];
// The fixture of `tests/git/file-search.test.ts`, with the names and modes that only a Linux work tree holds.
// git-fast-import(1): a path in double quotes takes C escapes.
const FILES: Entries = {
  "a.txt": file("find me\r\nnothing\nFIND upper\n"),
  "long.txt": file(`find ${"z".repeat(70_000)}\n`),
  "late.txt": file(`${"x".repeat(9000)} find \0 tail\n`),
  "bin.dat": file(`${"x".repeat(10)}\0 find\n`),
  "dir/sub file.txt": file("a find b\n"),
  "-lead.txt": file("find\n"),
  "case.txt": file(`${CASES.join("\n")}\n`),
  "code.ts": file("login(x)\nlogout(y)\nlog(z)\nlogin x\n"),
  '"odd:b\\nc.txt"': file("find odd name\n"),
  '"b\\377.t"': file("find odd bytes\n"),
  "sub\\b": file("find backslash\n"),
  "marks.txt": file('cost $HOME ${HOME} "quoted" 100% %h $$ end\n'),
  "run.sh": ["100755", "#!/bin/sh\necho find\n"],
  lnk: ["120000", "find"],
  "ldir": ["120000", "dir"],
};
// `systemd-run` expands `$` without `--expand-environment=no`. Each text matches only the literal line of "marks.txt".
const MARKS: readonly [text: string, mode: "fixed" | "regex"][] = [
  ["$HOME", "fixed"],
  ["${HOME}", "fixed"],
  ['"quoted"', "fixed"],
  ["100% %h", "fixed"],
  ["%h $$ end", "fixed"],
  ["[${HOME}]{7}", "regex"],
  ['"q.+ed" 100%\\s', "regex"],
  ["\\$\\$ end$", "regex"],
];
const ODD = "odd:b\nc.txt";

let builds = 0;
function build(w: WslHost, name: string, entries: Entries): { r: Repo; oid: string } {
  const h = hostOf(w);
  const r: Repo = { w, h, dir: `${h.root}/t040-${name}-${++builds}` };
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", r.dir]);
  const marks = importStream(h, r.dir, [fiModes({ mark: 1, ref: "refs/heads/main", message: "c\n", entries })]);
  gitRun(h, r.dir, ["reset", "-q", "--hard", "main"]);
  return { r, oid: marks.get(1)! };
}

async function viewOf(s: Service, r: Repo): Promise<Viewed> {
  const { repositoryId, generation } = await open(s, r.w, r.dir);
  const opened = await request<{ viewId: string }>(s, "openHistory", { scope: "all" }, { repositoryId, repositoryGeneration: generation });
  const loaded = await request(s, "loadHistory", { viewId: opened.result!.viewId, need: { end: true } }, { repositoryId });
  expect({ state: loaded.state, code: loaded.code }).toEqual({ state: "succeeded", code: undefined });
  return { repositoryId, repositoryGeneration: generation, viewId: opened.result!.viewId };
}

const search = (s: Service, v: Viewed, oid: string | null, text: string, o: Options = {}) => request<Found>(s, "searchFiles", payload(v, oid, text, o), envelope(v));
const oracle = (r: Repo, oid: string | null, text: string, o: Options = {}) => grepRows(gitRun(r.h, r.dir, oracleArgs(oid, text, o), { env: LOCALE, allowExit: [0, 1] }).stdout, oid);
async function agrees(s: Service, v: Viewed, r: Repo, oid: string | null, text: string, o: Options = {}): Promise<Found> {
  const want = oracle(r, oid, text, o);
  const got = await search(s, v, oid, text, o);
  expect({ text, o, state: got.state, code: got.code, rows: got.result && rows(got.result) }).toEqual({ text, o, state: "succeeded", code: undefined, rows: want });
  expect(SearchFilesResult.safeParse(got.result).success).toBe(true);
  expect(got.result!.state).toEqual(want.length === 0 ? { kind: "noMatches" } : { kind: "complete" });
  return got.result!;
}
const names = (found: Found) => found.groups.map((g) => Buffer.from(g.pathBytes, "base64").toString("latin1"));

describe("the research R2 and R3 facts on the distro Git (T014)", () => {
  W("the record form, the fixed flags, the \\E defect, the folding, and -P", async (w) => {
    const { r, oid } = build(w, "facts", { "a.txt": file("beta a\\Eb\r\nЄЇҐІ\nВиправлення\nstraße\nother a only\n"), "late.txt": file(`${"x".repeat(9000)} find \0 end\n`), "early.bin": FILES["bin.dat"]! });
    const FIXED = ["grep", "--no-color", "--no-recurse-submodules", "--no-textconv", "--full-name", "-I", "-n", "--column", "-z"];
    const grep = (args: string[], config: string[] = [], fixed = FIXED) => r.h.run(r.dir, [...config, "--no-optional-locks", "--literal-pathspecs", ...fixed, ...args], { env: LOCALE });
    const lines = (args: string[]) => {
      const res = grep(args);
      return { exit: res.exitCode, lines: grepRows(res.stdout, null).map((x) => x[1]) };
    };
    // R2: the commit prefix, CR kept, NUL after 8,000 bytes stays text, and exit 1 without a match.
    expect(grep(["-F", "-e", "beta", oid, "--"]).stdout.toString()).toBe(`${oid}:a.txt\x001\x001\0beta a\\Eb\r\n`);
    expect(grepRows(grep(["-F", "-e", "find"]).stdout, null).map((x) => x[0])).toEqual([b64("late.txt")]);
    expect(lines(["-F", "-e", "absent-text"])).toEqual({ exit: 1, lines: [] });
    // R2: hostile keys lose against the fixed flags.
    const hostile = ["-c", "color.grep=always", "-c", "submodule.recurse=true", "-c", "grep.patternType=perl"];
    expect(grep(["-F", "-e", "beta"], hostile).stdout.includes(0x1b)).toBe(false);
    expect(grep(["-F", "-e", "b.ta"], hostile).exitCode).toBe(1);
    expect(grep(["-F", "-e", "beta", "--untracked"], hostile, FIXED.filter((f) => f !== "--no-recurse-submodules")).exitCode).toBe(128);
    // R3: the `\E` defect of -F, the folding of -F -i, and -P. The probe turns each difference into an answer, so this case records the values.
    const facts = {
      defect: [lines(["-F", "-e", "a\\Eb"]), lines(["-F", "-e", "a\\E"])],
      folding: ["єїґі", "виправлення", "STRAẞE", "STRASSE"].map((t) => lines(["-F", "-i", "-e", t])),
      perl: [lines(["-P", "-e", "Випр.вл"]), lines(["-P", "-i", "-e", "вИпр.вл"])],
      invalid: grep(["-P", "-e", "(unclosed"]).exitCode,
    };
    console.log(`OBSERVATION T014: ${w.distro} ${gitOut(r.h, r.dir, ["--version"]).trim()} ${JSON.stringify(facts)}`);
    const hit = (...at: number[]) => ({ exit: at.length === 0 ? 1 : 0, lines: at });
    expect(facts).toEqual({ defect: [hit(), hit(1, 4, 5)], folding: [hit(2), hit(3), hit(4), hit()], perl: [hit(3), hit(3)], invalid: 128 });
  });
});

describe("searchFiles in a WSL repository (SC-008)", () => {
  W("the grep probe runs once as three script calls, passes both modes, and leaves no folder", (w) =>
    withWsl(w, "t040-probe", async (s) => {
      const { r, oid } = build(w, "probe", { "a.txt": file("find\n") });
      const v = await viewOf(s, r);
      const probe = await request<object>(s, "searchFiles", { probeOnly: true }, envelope(v));
      console.log(`OBSERVATION T014: grep probe ${JSON.stringify(probe.result)}`);
      expect({ state: probe.state, result: probe.result }).toMatchObject({ state: "succeeded", result: { fixed: "pass", regex: "pass" } });
      await agrees(s, v, r, oid, "FIND");
      const calls = s.runner.calls.filter((c) => c.script === "grepProbe");
      expect(calls.length).toBe(3);
      const left = sh(w, 'for p; do [ ! -e "$p" ] || printf "%s\\n" "$p"; done', calls.map((c) => c.arguments[0]!));
      expect(Buffer.from(left.bytes).toString()).toBe("");
    }),
  );

  W("commit scope: fixed, case, regex, exact names, an executable file, a link, binary, CRLF, long lines, and no match equal the distro oracle", (w) =>
    withWsl(w, "t040-commit", async (s) => {
      const { r, oid } = build(w, "commit", { ...FILES, lib: ["160000", "1".repeat(40)] });
      const v = await viewOf(s, r);
      const found = await agrees(s, v, r, oid, "find");
      expect(names(found).sort()).toEqual(["-lead.txt", "a.txt", ODD, "b\xff.t", "dir/sub file.txt", "late.txt", "long.txt", "run.sh", "sub\\b"].sort());
      expect(found.groups.find((g) => g.pathBytes === b64(ODD))?.pathText).toBe(ODD);
      expect(found.groups.filter((g) => g.pathText === null).map((g) => g.pathBytes)).toEqual([b64(Uint8Array.from([0x62, 0xff, 0x2e, 0x74]))]);
      expect(rows(found).find((x) => x[0] === b64("long.txt"))?.[4]).toBe(true);
      expect(rows(found).find((x) => x[0] === b64("a.txt"))?.[3]).toBe(b64("find me\r"));
      await agrees(s, v, r, oid, "FIND", { matchCase: true });
      await agrees(s, v, r, oid, "absent-text-zz");
      for (const t of ["виправлення", "є", "Ї", "ґ", "ß", "STRAẞE", "SS"]) await agrees(s, v, r, oid, t);
      expect(rows(await agrees(s, v, r, oid, "STRASSE")).map((x) => x[1])).toEqual([13]);
      await agrees(s, v, r, oid, "log(in|out)\\(", { mode: "regex" });
      await agrees(s, v, r, oid, "вИпр.вл", { mode: "regex" });
      for (const scope of [oid, null]) for (const [text, mode] of MARKS) expect({ text, names: names(await agrees(s, v, r, scope, text, { mode })) }).toEqual({ text, names: ["marks.txt"] });
    }),
  );

  W("working-tree scope: changed, staged, deleted, untracked, and ignored files, and a submodule equal the distro oracle", (w) =>
    withWsl(w, "t040-work", async (s) => {
      const inner = build(w, "inner", { "s.txt": file("find inside\n") });
      const { r } = build(w, "work", { ...FILES, ".gitignore": file("*.log\n") });
      gitRun(r.h, r.dir, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", inner.r.dir, "lib"]);
      r.h.write(`${r.dir}/a.txt`, "find me\r\nfind added\n");
      r.h.write(`${r.dir}/dir/sub file.txt`, "staged find\n");
      gitRun(r.h, r.dir, ["add", "dir/sub file.txt"]);
      sh(w, 'rm -- "$1"', [`${r.dir}/late.txt`]);
      r.h.write(`${r.dir}/new:\n.txt`, "find untracked\n");
      r.h.write(`${r.dir}/x.log`, "find ignored\n");
      const v = await viewOf(s, r);
      const tracked = names(await agrees(s, v, r, null, "find"));
      for (const name of [ODD, "run.sh"]) expect(tracked).toContain(name);
      for (const name of ["late.txt", "new:\n.txt", "lib/s.txt"]) expect(tracked).not.toContain(name);
      const all = names(await agrees(s, v, r, null, "find", { includeUntracked: true }));
      expect(all).toContain("new:\n.txt");
      expect(all).not.toContain("x.log");
      await agrees(s, v, r, null, "absent-text-zz", { includeUntracked: true });
      await agrees(s, v, r, null, "Find", { matchCase: true });
    }),
  );
});

type WorkingFile = { pathBytes: string; state: string; content?: string; lines?: number; lineState?: string };

W("readWorkingFile: line states, exact names, links, a missing file, a file from 1 to 4 MiB, and the byte and line bounds (contract Δ2)", (w) =>
  withWsl(w, "t040-file", async (s) => {
    const long = "L".repeat(2000);
    const { r } = build(w, "file", { ...FILES, "a.txt": file("one\r\nfind me\nlast"), "long.txt": file(`${long}\n`), "aux.c": file("find device name\n"), ".gitignore": file("find\n"), ".github/w.yml": file("find\n"), "git~10.txt": file("find\n") });
    const row = "b".repeat(1023);
    sh(w, `yes "$1" | head -c 2097152 > large.txt; head -c ${BLAME_FILE_BYTES + 1} /dev/zero > big.txt; yes '' | head -n ${BLAME_FILE_LINES + 1} > many.txt; mkfifo pipe`, [row], { cwd: r.dir });
    const { repositoryId, generation } = await open(s, w, r.dir);
    const from = s.runner.calls.length;
    const read = (path: string, line: number, expected: string, shortened = false) =>
      request<WorkingFile>(s, "readWorkingFile", { pathBytes: b64(path), line, expectedLineBytes: b64(expected), shortened }, { repositoryId, repositoryGeneration: generation });
    expect((await read("a.txt", 2, "find me")).result).toEqual({ pathBytes: b64("a.txt"), state: "text", content: b64("one\r\nfind me\nlast"), lines: 3, lineState: "same" });
    const large = await read("large.txt", 2048, row);
    expect({ state: large.state, code: large.code, size: Buffer.from(large.result?.content ?? "", "base64").length, line: large.result?.lineState }).toEqual({ state: "succeeded", code: undefined, size: 2_097_152, line: "same" });
    const kept = long.slice(0, SEARCH_LINE_BYTES);
    const cases: [string, number, string, boolean, string][] = [
      ["a.txt", 1, "one", false, "changed"],
      ["a.txt", 4, "x", false, "beyond"],
      ["long.txt", 1, kept, true, "same"],
      [ODD, 1, "find odd name", false, "same"],
      ["sub\\b", 1, "find backslash", false, "same"],
      ["run.sh", 2, "echo find", false, "same"],
      ["lnk", 1, "find", false, "link"],
      ["ldir/sub file.txt", 1, "a find b", false, "link"],
      ["gone.txt", 1, "a", false, "missing"],
      ["big.txt", 1, "a", false, "tooLarge"],
      ["many.txt", 1, "", false, "tooManyLines"],
      ["aux.c", 1, "find device name", false, "same"],
      ["../a.txt", 1, "a", false, "INVALID_REQUEST"],
      ...[".git/config", "git~1/config", ".git./config", ".git /config"].map((path): [string, number, string, boolean, string] => [path, 1, "[core]", false, "INVALID_REQUEST"]),
      ...[".gitignore", ".github/w.yml", "git~10.txt"].map((path): [string, number, string, boolean, string] => [path, 1, "find", false, "same"]),
    ];
    for (const [path, line, expected, shortened, want] of cases) {
      const got = await read(path, line, expected, shortened);
      expect({ path, got: got.result?.lineState ?? got.result?.state ?? got.code }).toEqual({ path, got: want });
    }
    const pipe = await read("pipe", 1, "a");
    console.log(`OBSERVATION T040: a named pipe gives ${pipe.state} ${pipe.code} ${JSON.stringify(pipe.result)}`);
    expect(pipe.result?.content).toBeUndefined();
    expect(s.runner.calls.slice(from).filter((c) => c.arguments !== undefined)).toEqual([]);
  }),
);
