// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T010 and T011: feature 026 research.md R2, R3, and R4 facts on the host Git. Each **experiment** fact is an assertion.
// The argv is literal here, so a change of `grepArgs` cannot hide a Git change.

import { expect, test } from "bun:test";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { FIXTURE_HOME, FIXTURE_ROOT, fixtureEnv, FIXED_TIMESTAMPS, useFixtureRoot } from "./fixture-root";
import { describeGit, fixtureGitPath } from "./git-binary";
import { buildPartialClone, gitVersion } from "./history-diff-fixtures";

printOrigin("./git-binary.ts", import.meta.dir);

const LOCALE = { LC_ALL: "C.UTF-8", LANG: "C", LC_CTYPE: "C" };
// Research R2: the fixed part of the argv, before `[-i] (-F | -P) -e <text>`.
const READ = ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs", "grep"];
const FIXED = ["--no-color", "--no-recurse-submodules", "--no-textconv", "--full-name", "-I", "-n", "--column", "-z"];

type Rec = { name: Buffer; line: number; column: number; text: Buffer };

// A test-local split of `-z -n --column` output. It is not the service parser.
function records(out: Buffer): Rec[] {
  const found: Rec[] = [];
  let at = 0;
  const field = (end: number) => {
    const i = out.indexOf(end, at);
    if (i === -1) throw new Error("record ends early");
    const value = out.subarray(at, i);
    at = i + 1;
    return value;
  };
  while (at < out.length) {
    const name = field(0);
    const line = Number(field(0).toString("latin1"));
    const column = Number(field(0).toString("latin1"));
    found.push({ name, line, column, text: field(0x0a) });
  }
  return found;
}

describeGit("026 search facts", (gitPath) => {
  useFixtureRoot();
  const version = () => gitVersion(gitPath);
  const run = (cwd: string, args: string[], env: Record<string, string> = {}, input?: Uint8Array) => {
    const proc = Bun.spawnSync([fixtureGitPath(gitPath), ...args], { cwd, env: fixtureEnv({ ...FIXED_TIMESTAMPS, ...LOCALE, ...env }), stdin: input ?? "ignore", stdout: "pipe", stderr: "pipe" });
    return { exit: proc.exitCode, out: proc.stdout, err: proc.stderr };
  };
  const ok = (cwd: string, args: string[], input?: Uint8Array) => {
    const r = run(cwd, args, {}, input);
    if (r.exit !== 0) throw new Error(`git ${args.join(" ")} exited ${r.exit}: ${r.err.toString()}`);
    return r.out.toString("utf8").trim();
  };
  const repo = (name: string, files: Record<string, string | Uint8Array>, commit = true) => {
    const dir = join(FIXTURE_ROOT, name);
    mkdirSync(dir, { recursive: true });
    ok(dir, ["init", "-q", "--template=", "-b", "main"]);
    for (const [path, data] of Object.entries(files)) {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      writeFileSync(join(dir, path), data);
    }
    if (commit) {
      ok(dir, ["add", "-A"]);
      ok(dir, ["-c", "user.name=F", "-c", "user.email=f@x.invalid", "commit", "-q", "-m", "c"]);
    }
    return dir;
  };
  const head = (dir: string) => ok(dir, ["rev-parse", "HEAD"]);
  const grep = (dir: string, pattern: string[], tail: string[] = [], env: Record<string, string> = {}, fixed = FIXED) => run(dir, [...READ, ...fixed, ...pattern, ...tail], env);

  test("R2: the -z record form, the <oid>: name prefix for a commit, CR kept, exit 1 for no match", () => {
    const dir = repo("form", { "a.txt": "one\r\nfind me\r\n", "sub/b.txt": "x find y\n" });
    const oid = head(dir);
    const work = grep(dir, ["-F", "-e", "find"]);
    expect(work.exit).toBe(0);
    expect(work.err.length).toBe(0);
    expect(records(work.out).map((r) => [r.name.toString(), r.line, r.column, r.text.toString("latin1")])).toEqual([
      ["a.txt", 2, 1, "find me\r"],
      ["sub/b.txt", 1, 3, "x find y"],
    ]);
    const tree = grep(dir, ["-F", "-e", "find"], [oid, "--"]);
    expect(tree.exit).toBe(0);
    expect(records(tree.out).map((r) => r.name.toString())).toEqual([`${oid}:a.txt`, `${oid}:sub/b.txt`]);
    const none = grep(dir, ["-F", "-e", "absent-text"], [oid, "--"]);
    expect({ exit: none.exit, out: none.out.length, err: none.err.length }).toEqual({ exit: 1, out: 0, err: 0 });
    console.log(`OBSERVATION T010: -z record form, <oid>: prefix, CR kept, exit 1 for no match on ${version()}`);
  });

  test("R2: a name with ':' and LF in a commit tree keeps the exact bytes after the <oid>: prefix", () => {
    const dir = repo("names", {}, false);
    const blob = ok(dir, ["hash-object", "-w", "--stdin"], Buffer.from("needle\n"));
    const names = ["a:b.txt", "new\nline.txt", "-dash.txt", "sp ace.txt"];
    // Git for Windows `update-index` drops a name with ":" or LF with exit 0 (core.protectNTFS). `mktree` keeps the exact name bytes.
    const tree = ok(dir, ["mktree", "-z"], Buffer.from(names.map((n) => `100644 blob ${blob}\t${n}\0`).join("")));
    const oid = ok(dir, ["-c", "user.name=F", "-c", "user.email=f@x.invalid", "commit-tree", tree, "-m", "c"]);
    const r = grep(dir, ["-F", "-e", "needle"], [oid, "--"]);
    expect(r.exit).toBe(0);
    const got = records(r.out).map((x) => x.name.toString("utf8"));
    expect([...got].sort()).toEqual(names.map((n) => `${oid}:${n}`).sort());
  });

  test("R2: NUL after 8,000 bytes stays text, NUL after 100 bytes is binary; without -I a binary match prints a line outside the record form", () => {
    const late = Buffer.concat([Buffer.from(`${"x".repeat(9000)} needle `), Buffer.from([0]), Buffer.from(" tail\n")]);
    const early = Buffer.concat([Buffer.from(`${"x".repeat(100)}`), Buffer.from([0]), Buffer.from(" needle\n")]);
    const dir = repo("binary", { "late.txt": late, "early.bin": early });
    const r = grep(dir, ["-F", "-e", "needle"]);
    expect(r.exit).toBe(0);
    const found = records(r.out);
    expect(found.map((x) => x.name.toString())).toEqual(["late.txt"]);
    expect(found[0]!.text.includes(0)).toBe(true);
    const noI = grep(dir, ["-F", "-e", "needle"], [], {}, FIXED.filter((f) => f !== "-I"));
    // Without -I, the binary match is one LF-ended line with no NUL, before the records.
    const notice = noI.out.subarray(0, noI.out.indexOf(0x0a));
    expect({ exit: noI.exit, nul: notice.includes(0), names: records(noI.out.subarray(notice.length + 1)).map((x) => x.name.toString()) }).toEqual({ exit: 0, nul: false, names: ["late.txt"] });
  });

  test("R2: color.grep=always, submodule.recurse=true, and grep.patternType=perl lose against the fixed flags", () => {
    const dir = repo("hostile", { "a.txt": "a. and ab\nneedle\n" });
    const env = { GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: "color.grep", GIT_CONFIG_VALUE_0: "always", GIT_CONFIG_KEY_1: "submodule.recurse", GIT_CONFIG_VALUE_1: "true", GIT_CONFIG_KEY_2: "grep.patternType", GIT_CONFIG_VALUE_2: "perl" };
    const colored = grep(dir, ["-F", "-e", "needle"], [], env, FIXED.filter((f) => f !== "--no-color"));
    expect(colored.out.includes(0x1b)).toBe(true);
    const clean = grep(dir, ["-F", "-e", "needle"], [], env);
    expect(clean.out.includes(0x1b)).toBe(false);
    const recurse = grep(dir, ["-F", "-e", "needle"], ["--untracked"], env, FIXED.filter((f) => f !== "--no-recurse-submodules"));
    expect(recurse.exit).toBe(128);
    expect(grep(dir, ["-F", "-e", "needle"], ["--untracked"], env).exit).toBe(0);
    // -F with patternType=perl: 'a.' must not match "ab" as a regex would; it matches only the literal "a.".
    const literal = records(grep(dir, ["-F", "-e", "a."], [], env).out);
    expect(literal.map((x) => x.column)).toEqual([1]);
    const dotless = grep(dir, ["-F", "-e", "b."], [], env);
    expect(dotless.exit).toBe(1);
  });

  test("R3: the \\E defect of -F, the -F -i folding cases, -E byte matching, -P matching, and an invalid -P", () => {
    const dir = repo("matching", { "a.txt": "beta a\\Eb\nЄЇҐІ\nВиправлення\nstraße\nother a only\n" });
    const lines = (pattern: string[]) => records(grep(dir, pattern).out).map((x) => x.line);
    // Defect: the literal text is missed, and a\E matches as if it were "a".
    expect(lines(["-F", "-e", "a\\Eb"])).toEqual([]);
    expect(lines(["-F", "-i", "-e", "a\\Eb"])).toEqual([]);
    expect(lines(["-F", "-e", "a\\E"])).toEqual([1, 4, 5]);
    // Folding.
    expect(lines(["-F", "-i", "-e", "єїґі"])).toEqual([2]);
    expect(lines(["-F", "-i", "-e", "виправлення"])).toEqual([3]);
    expect(lines(["-F", "-i", "-e", "STRAẞE"])).toEqual([4]);
    expect(lines(["-F", "-i", "-e", "STRASSE"])).toEqual([]);
    // -E matches bytes; -P matches characters.
    expect(lines(["-E", "-e", "Випр.вл"])).toEqual([]);
    expect(lines(["-E", "-i", "-e", "вИпр.вл"])).toEqual([]);
    expect(lines(["-P", "-e", "Випр.вл"])).toEqual([3]);
    expect(lines(["-P", "-i", "-e", "вИпр.вл"])).toEqual([3]);
    // Regex mode: \E is the user's Perl syntax.
    expect(lines(["-P", "-e", "a\\x5cEb"])).toEqual([1]);
    const invalid = grep(dir, ["-P", "-e", "(unclosed"]);
    expect({ exit: invalid.exit, out: invalid.out.length, err: invalid.err.length > 0 }).toEqual({ exit: 128, out: 0, err: true });
    console.log(`OBSERVATION T010: -F \\E defect, -F -i folding, -E bytes, -P characters, invalid -P exit 128 on ${version()}`);
  });

  test("R2: a tracked file deleted on disk gives no record and no stderr; one file's records stay together with 1 and 8 threads", () => {
    const files: Record<string, string> = { "gone.txt": "needle\n" };
    for (let i = 0; i < 200; i++) files[`f/${String(i).padStart(3, "0")}.txt`] = "needle 1\nx\nneedle 2\n";
    const dir = repo("order", files);
    rmSync(join(dir, "gone.txt"));
    for (const threads of ["1", "8"]) {
      const r = grep(dir, ["-F", "-e", "needle"], [], { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "grep.threads", GIT_CONFIG_VALUE_0: threads });
      expect(r.err.length).toBe(0);
      const names = records(r.out).map((x) => x.name.toString());
      expect(names.includes("gone.txt")).toBe(false);
      const order = names.filter((n, i) => i === 0 || names[i - 1] !== n);
      expect(order).toEqual(Object.keys(files).filter((n) => n !== "gone.txt").sort());
    }
  });

  test("R2: the working tree runs core.fsmonitor; --untracked and a commit do not; filter and textconv never run", () => {
    const dir = repo("canary", { "a.txt": "needle\n", ".gitattributes": "*.txt filter=x diff=x\n" });
    const marks = join(FIXTURE_HOME, "canary-marks");
    rmSync(marks, { recursive: true, force: true });
    mkdirSync(marks, { recursive: true });
    const script = (name: string) => {
      const path = join(FIXTURE_HOME, `${name}.sh`);
      writeFileSync(path, `#!/bin/sh\necho x >> "${marks.replaceAll("\\", "/")}/${name}"\ncat\n`);
      return path.replaceAll("\\", "/");
    };
    const env = {
      GIT_CONFIG_COUNT: "4",
      GIT_CONFIG_KEY_0: "core.fsmonitor",
      GIT_CONFIG_VALUE_0: script("fsmonitor"),
      GIT_CONFIG_KEY_1: "filter.x.clean",
      GIT_CONFIG_VALUE_1: script("clean"),
      GIT_CONFIG_KEY_2: "filter.x.smudge",
      GIT_CONFIG_VALUE_2: script("smudge"),
      GIT_CONFIG_KEY_3: "diff.x.textconv",
      GIT_CONFIG_VALUE_3: script("textconv"),
    };
    const ran = () => readdirSync(marks).sort();
    grep(dir, ["-F", "-e", "needle"], [], env);
    const working = ran();
    rmSync(marks, { recursive: true, force: true });
    mkdirSync(marks);
    grep(dir, ["-F", "-e", "needle"], [head(dir), "--"], env);
    expect(ran()).toEqual([]);
    console.log(`OBSERVATION T010: canaries run by a working-tree search: [${working.join(", ")}] on ${version()}`);
    expect(working).toContain("fsmonitor");
    expect(working.filter((n) => n !== "fsmonitor")).toEqual([]);
  });

  test("T011: a commit search in a blobless partial clone with --no-lazy-fetch", () => {
    const source = repo("partial-source", { "a.txt": "needle\n", "b.txt": "other needle\n" });
    const clone = buildPartialClone(gitPath, { repo: source } as Parameters<typeof buildPartialClone>[1], "partial");
    const oid = head(clone);
    const r = grep(clone, ["-F", "-e", "needle"], [oid, "--"]);
    const count = r.out.length === 0 ? 0 : records(r.out).length;
    console.log(`OBSERVATION T011: blobless clone commit search exit ${r.exit}, records ${count}, stderr ${r.err.length === 0 ? "empty" : "non-empty"} on ${version()}`);
    expect(count).toBe(0);
    expect(r.err.length).toBeGreaterThan(0);
  });
});
