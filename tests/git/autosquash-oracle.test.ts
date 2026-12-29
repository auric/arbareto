// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T031: the autosquash port (research.md R6) against Git's own `git rebase -i --autosquash` todo (probe P8 cases).
// The names go through the same `cat-file --batch-check -Z` read as in the service. The range read test covers the service path.

import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { autosquash, fixupName } from "../../src/git-service/autosquash";
import { namesInput, parseNames } from "../../src/git-service/interactive-rebase";
import { autosquashNamesArgs } from "../../src/git-service/workbench-commands";
import { FIXED_IDENTITY, FIXED_TIMESTAMPS, FIXTURE_ROOT, fixtureEnv, useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";

printOrigin("../../src/git-service/autosquash.ts", import.meta.dir);

const ENV = fixtureEnv({ GIT_AUTHOR_NAME: FIXED_IDENTITY.name, GIT_AUTHOR_EMAIL: FIXED_IDENTITY.email, GIT_COMMITTER_NAME: FIXED_IDENTITY.name, GIT_COMMITTER_EMAIL: FIXED_IDENTITY.email, ...FIXED_TIMESTAMPS });

type Ids = Record<string, string>;
type Row = { label: string; message: string | Uint8Array | ((ids: Ids) => string); tag?: string };
// Raw message bytes without an `encoding` header. `git commit` turns invalid UTF-8 into UTF-8 (commit.c `verify_utf8`), so these rows go through `hash-object`.
const bytes = (...parts: (string | number[])[]) => Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p, "latin1")] : p)));
const A = { label: "A", message: "A feature" };
const C = { label: "C", message: "C other" };
const short = (id: string | undefined) => id!.slice(0, 7);

// Each case with the P8 result where the probe recorded it.
const CASES: Record<string, { rows: Row[]; expected?: string[] }> = {
  title: { rows: [A, { label: "F", message: "fixup! A feature" }, C], expected: ["A:pick", "F:fixup", "C:pick"] },
  prefix: { rows: [A, { label: "F", message: "fixup! A fea" }, C], expected: ["A:pick", "F:fixup", "C:pick"] },
  regex: { rows: [A, { label: "F", message: "fixup! :/^A" }, C], expected: ["A:pick", "F:fixup", "C:pick"] },
  repeated: { rows: [A, { label: "F", message: "fixup! fixup!  A feature" }, C], expected: ["A:pick", "F:fixup", "C:pick"] },
  amend: { rows: [A, { label: "F", message: "amend! A feature\n\nnew text" }, C], expected: ["A:pick", "F:fixup-c", "C:pick"] },
  squash: { rows: [A, { label: "F", message: "squash! A feature" }, C], expected: ["A:pick", "F:squash", "C:pick"] },
  missing: { rows: [A, { label: "F", message: "fixup! Nothing like it" }, C], expected: ["A:pick", "F:pick", "C:pick"] },
  two: { rows: [A, { label: "F1", message: "fixup! A feature" }, C, { label: "F2", message: "fixup! A feature" }], expected: ["A:pick", "F1:fixup", "F2:fixup", "C:pick"] },
  multiline: { rows: [{ label: "A", message: "A feature\nsecond line" }, { label: "F", message: "fixup! A feature second line" }, C], expected: ["A:pick", "F:fixup", "C:pick"] },
  "exact-before-prefix": {
    rows: [{ label: "A1", message: "A feature longer" }, { label: "A2", message: "A feature" }, { label: "F", message: "fixup! A feature" }, C],
    expected: ["A1:pick", "A2:pick", "F:fixup", "C:pick"],
  },
  "no-space-after-bang": { rows: [A, { label: "F", message: "fixup!A feature" }, C], expected: ["A:pick", "F:pick", "C:pick"] },
  "squash-of-fixup": { rows: [A, { label: "S", message: "squash! fixup! A feature" }, C], expected: ["A:pick", "S:squash", "C:pick"] },
  "first-is-own-target": { rows: [{ label: "F", message: "fixup! fixup! F" }, C] },
  hash: { rows: [A, { label: "F", message: (ids) => `fixup! ${short(ids.A)}` }, C], expected: ["A:pick", "F:fixup", "C:pick"] },
  tag: { rows: [{ ...A, tag: "mytag" }, { label: "F", message: "fixup! mytag" }, C], expected: ["A:pick", "F:fixup", "C:pick"] },
  "fixup-of-fixup-by-hash": { rows: [A, { label: "F1", message: "fixup! A feature" }, C, { label: "F2", message: (ids) => `fixup! ${short(ids.F1)}` }] },
  "self-regex": { rows: [A, { label: "F", message: "fixup! :/^fixup" }, C], expected: ["A:pick", "F:pick", "C:pick"] },
  "regex-names-later": { rows: [A, { label: "F", message: "fixup! :/^C" }, C] },
  // Review finding 4: Git compares title bytes, so U+FFFD of two other bytes does not match, and a byte prefix inside a character does. Probe in local scratch: Git gives these orders.
  "invalid-utf8-no-match": { rows: [{ label: "X", message: bytes([0xfe], "\n") }, { label: "F", message: bytes("fixup! ", [0xff], "\n") }, C], expected: ["X:pick", "F:pick", "C:pick"] },
  "invalid-utf8-byte-prefix": { rows: [{ label: "E", message: bytes([0xc3, 0xa9], "tude\n") }, { label: "F", message: bytes("fixup! ", [0xc3], "\n") }, C], expected: ["E:pick", "F:fixup", "C:pick"] },
  "subject-of-fixup-row": { rows: [A, { label: "F1", message: "fixup! A feature" }, { label: "F2", message: "fixup! fixup! A feature" }, C] },
};

describeGit("autosquash oracle", (git) => {
  useFixtureRoot();

  const run = (cwd: string, args: string[], env: Record<string, string> = {}) => {
    const r = Bun.spawnSync([git, ...args], { cwd, env: { ...ENV, ...env }, stdout: "pipe", stderr: "pipe", timeout: 60_000 });
    return { code: r.exitCode, out: r.stdout.toString() };
  };
  const out = (cwd: string, args: string[]) => {
    const r = run(cwd, args);
    if (r.code !== 0) throw new Error(`git ${args.join(" ")} exit ${r.code}`);
    return r.out.trimEnd();
  };

  for (const [name, { rows, expected }] of Object.entries(CASES)) {
    test(name, async () => {
      const dir = join(FIXTURE_ROOT, `autosquash-${name}`);
      mkdirSync(dir, { recursive: true });
      out(dir, ["init", "-q", "-b", "main"]);
      out(dir, ["commit", "-q", "--allow-empty", "-m", "base"]);
      const base = out(dir, ["rev-parse", "HEAD"]);
      const ids: Ids = {};
      for (const row of rows) {
        const file = join(dir, `${row.label}.txt`);
        writeFileSync(file, row.label);
        out(dir, ["add", "--", `${row.label}.txt`]);
        if (row.message instanceof Uint8Array) {
          const header = `tree ${out(dir, ["write-tree"])}\nparent ${out(dir, ["rev-parse", "HEAD"])}\nauthor N <a@example.invalid> 1700000000 +0000\ncommitter N <a@example.invalid> 1700000000 +0000\n\n`;
          const r = Bun.spawnSync([git, "hash-object", "-t", "commit", "-w", "--stdin"], { cwd: dir, env: ENV, stdin: Buffer.concat([Buffer.from(header), row.message]), stdout: "pipe", timeout: 60_000 });
          out(dir, ["update-ref", "refs/heads/main", r.stdout.toString().trim()]);
        } else {
          const message = join(dir, "..", `autosquash-${name}.msg`);
          writeFileSync(message, typeof row.message === "function" ? row.message(ids) : row.message);
          out(dir, ["commit", "-q", "--cleanup=verbatim", "-F", message]);
        }
        ids[row.label] = out(dir, ["rev-parse", "HEAD"]);
        if (row.tag !== undefined) out(dir, ["tag", row.tag]);
      }
      const label = new Map(Object.entries(ids).map(([k, v]) => [v, k]));

      // Git's todo: the sequence editor copies it and exits 1, so Git changes nothing (research.md R3).
      const capture = join(dir, "..", `autosquash-${name}.todo`);
      const script = join(dir, "..", `autosquash-${name}.sh`);
      writeFileSync(script, `cp "$1" "${capture.replaceAll("\\", "/")}"\nexit 1\n`);
      const head = out(dir, ["rev-parse", "HEAD"]);
      const r = run(dir, ["rebase", "-i", "--autosquash", "--no-update-refs", "--no-rebase-merges", base], { GIT_SEQUENCE_EDITOR: `sh "${script.replaceAll("\\", "/")}"` });
      expect(r.code).toBeGreaterThan(0);
      expect(out(dir, ["rev-parse", "HEAD"])).toBe(head);
      const oracle = readFileSync(capture, "latin1")
        .split("\n")
        .filter((line) => line !== "" && !line.startsWith("#"))
        .map((line) => {
          const m = /^(pick|fixup|squash)( -C)? ([0-9a-f]+) /.exec(line);
          if (m === null) throw new Error(`todo line ${line}`);
          const full = Object.values(ids).find((id) => id.startsWith(m[3]!))!;
          return `${label.get(full)}:${m[1] === "fixup" && m[2] ? "fixup-c" : m[1]}`;
        });

      const log = Bun.spawnSync([git, "log", "-z", "--reverse", "--format=%H%x00%s", `${base}..HEAD`], { cwd: dir, env: ENV, stdout: "pipe", timeout: 60_000 }).stdout;
      const fields = Buffer.from(log).toString("latin1").split("\0").slice(0, -1);
      const keyed = Array.from({ length: fields.length / 2 }, (_, i) => ({ oid: fields[2 * i]!, key: fields[2 * i + 1]! }));
      const names = [...new Set(keyed.map((row) => fixupName(row.key)).filter((n): n is string => n !== null && !n.includes(" ")))];
      const batch = Bun.spawnSync([git, ...autosquashNamesArgs()], { cwd: dir, env: ENV, stdin: namesInput(names), stdout: "pipe", timeout: 60_000 });
      expect(batch.exitCode).toBe(0);
      const resolved = parseNames(batch.stdout, names, /^[0-9a-f]{40}$/);
      if (resolved === null) throw new Error("malformed cat-file output");
      const port = autosquash(keyed, resolved);
      const got = port.map((row) => `${label.get(row.oid)}:${row.action}`);
      expect(got).toEqual(oracle);
      if (expected !== undefined) expect(got).toEqual(expected);
    });
  }
});
