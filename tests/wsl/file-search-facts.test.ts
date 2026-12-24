// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 026 T014: the T010 facts, without the thread order, of `tests/git/file-search-facts.test.ts` with the distro Git, in the owned distro folder. `Local: WSL`, alone, in `Ubuntu-26.04`.
// The matching cases run under `LC_ALL=C.UTF-8` and `LC_ALL=C`. The expected values are the Git 2.56.0.windows.2 results of research.md R3.
// Each fact prints an `OBSERVATION T014` line. A `match=false` line is a finding for research.md R3, not a failure.

import { printOrigin } from "../origin";
import { obs, observationLine, type Observation } from "../git/fact-runner";
import { gitOut, gitRun } from "../git/remote-fixtures";
import { hostOf, useWorkbenchWsl, W } from "./workbench-wsl-harness";

printOrigin("./file-search-facts.test.ts", import.meta.dir);
useWorkbenchWsl();

const FIXED = ["--no-color", "--no-recurse-submodules", "--no-textconv", "--full-name", "-I", "-n", "--column", "-z"];

W("T014: the record form, the working-tree programs, and the matching rules of research.md R2 and R3", async (w) => {
  const h = hostOf(w);
  const dir = `${h.root}/t014`;
  gitRun(h, h.root, ["init", "-q", "--template=", "-b", "main", "--", dir]);
  h.write(`${dir}/a.txt`, "beta a\\Eb\nЄЇҐІ\nВиправлення\nstraße\nother a only\n");
  h.write(`${dir}/crlf.txt`, "one\r\nfind me\r\n");
  h.write(`${dir}/late.txt`, `${"x".repeat(9000)} needle \0 tail\n`);
  h.write(`${dir}/early.bin`, `${"x".repeat(100)}\0 needle\n`);
  gitRun(h, dir, ["add", "--all"]);
  gitRun(h, dir, ["commit", "-q", "-m", "c"]);
  const oid = gitOut(h, dir, ["rev-parse", "HEAD"]).trim();
  const run = (pattern: string[], tail: string[] = [], env: Record<string, string> = { LC_ALL: "C.UTF-8" }, fixed = FIXED) => h.run(dir, ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs", "grep", ...fixed, ...pattern, ...tail], { env });
  const print = (o: Observation) => console.log(observationLine("T014", o, gitOut(h, dir, ["version"]).trim()));

  const form = (tail: string[] = []) => run(["-F", "-e", "find"], tail).stdout.toString("latin1");
  print(obs("R2 record form and CR", "crlf.txt\x002\x001\x00find me\r\n", form()));
  print(obs("R2 record form of a commit", `${oid}:crlf.txt\x002\x001\x00find me\r\n`, form([oid, "--"])));
  const none = run(["-F", "-e", "absent-text"]);
  print(obs("R2 no match: exit, stdout bytes, stderr bytes", [1, 0, 0], [none.exitCode, none.stdout.length, none.stderr.length]));
  print(obs("R2 NUL after 8,000 bytes is text, NUL after 100 bytes is binary", "late.txt", run(["-F", "-e", "needle"]).stdout.toString("latin1").split("\0")[0]));

  const names = ["-dash.txt", "a:b.txt", "new\nline.txt", "sp ace.txt"];
  const blob = gitOut(h, dir, ["hash-object", "-w", "--stdin"], { input: Buffer.from("needle\n") }).trim();
  const tree = gitOut(h, dir, ["mktree", "-z"], { input: Buffer.from(names.map((n) => `100644 blob ${blob}\t${n}\0`).join("")) }).trim();
  print(obs("R2 names with a dash, a colon, LF, and a space in a tree", names.map((n) => `${tree}:${n}\x001\x001\x00needle\n`).join(""), run(["-F", "-e", "needle"], [tree, "--"]).stdout.toString("utf8")));

  const hostile = { LC_ALL: "C.UTF-8", GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: "color.grep", GIT_CONFIG_VALUE_0: "always", GIT_CONFIG_KEY_1: "submodule.recurse", GIT_CONFIG_VALUE_1: "true", GIT_CONFIG_KEY_2: "grep.patternType", GIT_CONFIG_VALUE_2: "perl" };
  const colored = (fixed: string[]) => run(["-F", "-e", "find"], [], hostile, fixed).stdout.includes(0x1b);
  print(obs("R2 color.grep=always: color without --no-color and with it", [true, false], [colored(FIXED.filter((f) => f !== "--no-color")), colored(FIXED)]));
  const untracked = (fixed: string[]) => run(["-F", "-e", "find"], ["--untracked"], hostile, fixed).exitCode;
  print(obs("R2 submodule.recurse=true with --untracked: exit without --no-recurse-submodules and with it", [128, 0], [untracked(FIXED.filter((f) => f !== "--no-recurse-submodules")), untracked(FIXED)]));
  print(obs("R2 grep.patternType=perl does not change -F: exit", 1, run(["-F", "-e", "fin."], [], hostile).exitCode));

  // Research.md R2: a search of the working tree runs `core.fsmonitor` only. A search of a commit runs no program.
  const keys = ["core.fsmonitor", "filter.x.clean", "filter.x.smudge", "diff.x.textconv"];
  const programs: Record<string, string> = { LC_ALL: "C.UTF-8", GIT_CONFIG_COUNT: String(keys.length) };
  keys.forEach((key, i) => {
    h.write(`${h.root}/${key}.sh`, `#!/bin/sh\necho x >> '${h.root}/${key}.log'\ncat\n`);
    programs[`GIT_CONFIG_KEY_${i}`] = key;
    programs[`GIT_CONFIG_VALUE_${i}`] = `${h.root}/${key}.sh`;
  });
  h.write(`${dir}/.git/info/attributes`, "*.txt filter=x diff=x\n");
  const ran = () => keys.filter((key) => h.read(`${h.root}/${key}.log`) !== null);
  run(["-F", "-e", "find"], [oid, "--"], programs);
  print(obs("R2 programs of a commit search", [], ran()));
  run(["-F", "-e", "find"], [], programs);
  print(obs("R2 programs of a working-tree search", ["core.fsmonitor"], ran()));
  h.write(`${dir}/.git/info/attributes`, "");

  // Research.md R3: the line numbers in `a.txt` for each pattern. `STRASSE` has no match.
  const cases: [string[], number[]][] = [
    [["-F", "-e", "a\\Eb"], []],
    [["-F", "-i", "-e", "a\\Eb"], []],
    [["-F", "-e", "a\\E"], [1, 4, 5]],
    [["-F", "-i", "-e", "єїґі"], [2]],
    [["-F", "-i", "-e", "виправлення"], [3]],
    [["-F", "-i", "-e", "STRAẞE"], [4]],
    [["-F", "-i", "-e", "STRASSE"], []],
    [["-E", "-e", "Випр.вл"], []],
    [["-E", "-i", "-e", "вИпр.вл"], []],
    [["-P", "-e", "Випр.вл"], [3]],
    [["-P", "-i", "-e", "вИпр.вл"], [3]],
    [["-P", "-e", "a\\x5cEb"], [1]],
  ];
  for (const locale of ["C.UTF-8", "C"]) {
    for (const [pattern, expected] of cases) {
      const r = run(pattern, ["--", "a.txt"], { LC_ALL: locale });
      const lines = r.stdout.toString("utf8").split("\n").filter((l) => l !== "").map((l) => Number(l.split("\0")[1]));
      print(obs(`R3 LC_ALL=${locale} ${pattern.join(" ")}: exit and lines`, [expected.length === 0 ? 1 : 0, expected], [r.exitCode, lines]));
    }
  }
  gitRun(h, dir, ["update-index", "--add", "--cacheinfo", `100644,${blob},gone.txt`]);
  const gone = run(["-F", "-e", "needle"], ["--", "gone.txt"]);
  print(obs("R2 a tracked file that is not on the disk: exit, stdout bytes, stderr bytes", [1, 0, 0], [gone.exitCode, gone.stdout.length, gone.stderr.length]));
  const invalid = run(["-P", "-e", "(unclosed"]);
  print(obs("R3 an invalid -P expression: exit and stderr", [128, true], [invalid.exitCode, invalid.stderr.length > 0]));
});
