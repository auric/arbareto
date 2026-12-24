// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T017: feature 026 `searchFiles` against Git's own `git grep -z -n --column -I` (spec SC-001, SC-002; plan.md D9 items 2 and 4).
// Fixture T100K of plan.md B2 and B3 comes from `makeT100K`. The budget runs of task T039 use it too.

import { describe, expect } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SearchFilesResult } from "../../src/contracts/envelope";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { b64, commitNames, git, makeRepo, makeT100K, oracle, rows, search, SHELL, viewOf, withService, type Found, type Options } from "./file-search-harness";
import { caseTest, type Service } from "./service-harness";
import type { Viewed } from "./file-search-harness";

printOrigin("../../src/git-service/file-search.ts", import.meta.dir);
printOrigin("../../src/git-service/grep-parser.ts", import.meta.dir);
printOrigin("../../src/git-service/session.ts", import.meta.dir);

useFixtureRoot();

const TASK = "T017";
const TIMEOUT_MS = 300_000;
const CASES = ["Виправлення", "ВИПРАВЛЕННЯ", "є", "Є", "і", "І", "ї", "Ї", "ґ", "Ґ", "straße", "STRAẞE", "STRASSE"];
const FILES: Record<string, string | Uint8Array> = {
  "a.txt": "find me\r\nnothing\nFIND upper\n",
  "long.txt": `find ${"z".repeat(70_000)}\n`,
  "late.txt": Buffer.concat([Buffer.from(`${"x".repeat(9000)} find `), Buffer.from([0]), Buffer.from(" tail\n")]),
  "bin.dat": Buffer.concat([Buffer.from("x".repeat(10)), Buffer.from([0]), Buffer.from(" find\n")]),
  "dir/sub file.txt": "a find b\n",
  "-lead.txt": "find\n",
  "case.txt": `${CASES.join("\n")}\n`,
  "code.ts": "login(x)\nlogout(y)\nlog(z)\nlogin x\n",
};

// The service result equals the oracle, fits the contract, and keeps one group per run of equal paths in Git's order.
async function agrees(service: Service, v: Viewed, repo: string, oid: string | null, searchText: string, o: Options = {}): Promise<Found> {
  const want = oracle(repo, oid, searchText, o);
  const r = await search(service, v, oid, searchText, o);
  expect(SearchFilesResult.safeParse(r.result).success).toBe(true);
  const found = r.result!;
  expect({ searchText, o, state: r.state, rows: rows(found) }).toEqual({ searchText, o, state: "succeeded", rows: want.rows });
  expect(found.state).toEqual(want.rows.length === 0 ? { kind: "noMatches" } : { kind: "complete" });
  expect(found.groups.every((g, i) => i === 0 || g.pathBytes !== found.groups[i - 1]!.pathBytes)).toBe(true);
  expect([found.matchCount, found.fileCount]).toEqual([want.rows.length, found.groups.length]);
  return found;
}
const paths = (found: Found) => found.groups.map((g) => g.pathText);

describe("commit scope (US1, US4)", () => {
  caseTest(TASK, "fixed, case, regex, special names, a submodule, binary, CRLF, long lines, and no match equal the oracle", SHELL, () =>
    withService("t017-commit", async (service) => {
      const built = makeRepo("t017-commit", FILES);
      const special = commitNames(
        built.repo,
        "special",
        [["a:b.txt", "needle\n"], ["new\nline.txt", "needle\n"], ["-x.txt", "needle\n"], ["sp ace.txt", "needle\n"], [Uint8Array.from([0x62, 0xff, 0x2e, 0x74]), "needle\n"]],
        { lib: "1".repeat(40) },
      );
      const v = await viewOf(service, built.repo);
      const oid = built.oid!;
      const found = await agrees(service, v, built.repo, oid, "find");
      // US1 scenario 5: the binary file holds the text and does not show. Late NUL keeps late.txt as text (research R2).
      expect(paths(found)).not.toContain("bin.dat");
      expect(paths(found)).toContain("late.txt");
      expect(rows(found).find((r) => r[0] === b64("long.txt"))?.[4]).toBe(true);
      expect(rows(found).find((r) => r[0] === b64("a.txt"))?.[3]).toBe(b64("find me\r"));
      await agrees(service, v, built.repo, oid, "FIND", { matchCase: true });
      await agrees(service, v, built.repo, oid, "absent-text-zz");
      // SC-002: the case fixture.
      for (const t of ["виправлення", "ВИПРАВЛЕННЯ", "є", "Ї", "ґ", "ß", "STRAẞE", "SS"]) await agrees(service, v, built.repo, oid, t);
      const ss = await agrees(service, v, built.repo, oid, "STRASSE");
      expect(rows(ss).map((r) => r[1])).toEqual([13]);
      // US4 scenario 3.
      await agrees(service, v, built.repo, oid, "log(in|out)\\(", { mode: "regex" });
      await agrees(service, v, built.repo, oid, "вИпр.вл", { mode: "regex" });
      // Special names keep their exact bytes; the gitlink is not searched; a non-UTF-8 name has no text.
      const names = await agrees(service, v, built.repo, special, "needle");
      expect(names.groups.map((g) => Buffer.from(g.pathBytes, "base64").toString("latin1")).sort()).toEqual(["-x.txt", "a:b.txt", "b\xff.t", "new\nline.txt", "sp ace.txt"]);
      expect(names.groups.find((g) => g.pathText === null)?.pathBytes).toBe(b64(Uint8Array.from([0x62, 0xff, 0x2e, 0x74])));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "fixture T100K gives its 1,000 files of 100,000 in Git's order", SHELL, () =>
    withService("t017-100k", async (service) => {
      const { repo, oid } = makeT100K("t017-100k", false);
      const v = await viewOf(service, repo);
      const found = await agrees(service, v, repo, oid, "NEEDLE");
      expect({ files: found.fileCount, lines: new Set(rows(found).map((r) => r[1])) }).toEqual({ files: 1000, lines: new Set([2]) });
    }),
    TIMEOUT_MS,
  );
});

describe("working-tree scope (US2)", () => {
  caseTest(TASK, "changed, staged, deleted, untracked, and ignored files equal the oracle with and without untracked files", SHELL, () =>
    withService("t017-work", async (service) => {
      const built = makeRepo("t017-work", { ...FILES, ".gitignore": "*.log\n" });
      const repo = built.repo;
      writeFileSync(join(repo, "a.txt"), "find me\r\nfind added\n");
      writeFileSync(join(repo, "dir/sub file.txt"), "staged find\n");
      git(repo, ["add", "dir/sub file.txt"]);
      rmSync(join(repo, "late.txt"));
      writeFileSync(join(repo, "new.txt"), "find untracked\n");
      writeFileSync(join(repo, "x.log"), "find ignored\n");
      const v = await viewOf(service, repo);
      const tracked = await agrees(service, v, repo, null, "find");
      expect(rows(tracked).filter((r) => r[0] === b64("a.txt")).map((r) => r[1])).toEqual([1, 2]);
      expect(paths(tracked)).not.toContain("late.txt");
      expect(paths(tracked)).not.toContain("new.txt");
      const all = await agrees(service, v, repo, null, "find", { includeUntracked: true });
      expect(paths(all)).toContain("new.txt");
      expect(paths(all)).not.toContain("x.log");
      await agrees(service, v, repo, null, "absent-text-zz", { includeUntracked: true });
      await agrees(service, v, repo, null, "Find", { matchCase: true });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a checked-out submodule is not searched, also with submodule.recurse", SHELL, () =>
    withService("t017-sub", async (service) => {
      const sub = makeRepo("t017-sub/inner", { "s.txt": "find inside\n" });
      const { repo } = makeRepo("t017-sub", { "a.txt": "find outside\n" });
      git(repo, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", sub.repo, "lib"]);
      const v = await viewOf(service, repo);
      for (const o of [{}, { includeUntracked: true }]) expect(paths(await agrees(service, v, repo, null, "find", o))).toEqual(["a.txt"]);
      // The oracle has no `--no-recurse-submodules`, so it finds the inner file with this key. The service does not.
      git(repo, ["config", "submodule.recurse", "true"]);
      expect(oracle(repo, null, "find").rows.length).toBe(2);
      expect(paths((await search(service, v, null, "find")).result!)).toEqual(["a.txt"]);
    }),
    TIMEOUT_MS,
  );
});
