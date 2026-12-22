// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T015: feature 026 plan.md D1 `grepArgs`, the hostile configuration fixture of plan.md D9 item 3, and the repository program canaries (spec FR-004 to FR-006).

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { grepArgs, grepProbeArgs } from "../../src/git-service/commands";
import { printOrigin } from "../origin";
import { fixturePath, useFixtureRoot } from "./fixture-root";
import { git, makeRepo, oracle, rows, search, SHELL, viewOf, withService } from "./file-search-harness";
import { caseTest } from "./service-harness";
import { canary } from "./workbench-fixtures";

printOrigin("../../src/git-service/commands.ts", import.meta.dir);
printOrigin("../../src/git-service/file-search.ts", import.meta.dir);

useFixtureRoot();

const TASK = "T015";
const TIMEOUT_MS = 300_000;
const OID = "0123456789abcdef0123456789abcdef01234567";
const FIXED = ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs", "grep", "--no-color", "--no-recurse-submodules", "--no-textconv", "--full-name", "-I", "-n", "--column", "-z"];
const isGrep = (c: { arguments: readonly string[] }) => c.arguments.includes("grep") && !c.arguments.some((a) => a.startsWith("--git-dir="));

describe("grepArgs (plan.md D1)", () => {
  test("the exact argv of each scope, mode, and option, with -e before the text and the full OID", () => {
    expect(grepArgs({ oid: OID, mode: "fixed", matchCase: false, includeUntracked: false, patterns: ["-x"] })).toEqual([...FIXED, "-i", "-F", "-e", "-x", OID, "--"]);
    expect(grepArgs({ oid: OID, mode: "regex", matchCase: true, includeUntracked: false, patterns: ["a(b"] })).toEqual([...FIXED, "-P", "-e", "a(b", OID, "--"]);
    expect(grepArgs({ oid: null, mode: "fixed", matchCase: true, includeUntracked: false, patterns: ["t"] })).toEqual([...FIXED, "-F", "-e", "t", "--"]);
    expect(grepArgs({ oid: null, mode: "regex", matchCase: false, includeUntracked: true, patterns: ["t"] })).toEqual([...FIXED, "-i", "-P", "-e", "t", "--untracked", "--"]);
    // The probe argv is the search argv with `--git-dir` and one `-e` per pattern.
    expect(grepProbeArgs("p", OID, "fixed", ["a", "b"])).toEqual([FIXED[0], "--git-dir=p", ...FIXED.slice(1), "-i", "-F", "-e", "a", "-e", "b", OID, "--"]);
  });
});

const FILES = { "a.txt": "Needle one\r\nno\nneedle two\n", "sub/b.txt": "x needle y\n", "c.bin": Buffer.concat([Buffer.from("needle"), Buffer.from([0, 1, 2]), Buffer.from(" needle\n")]) };
const HOSTILE: [string, string][] = [
  ["color.grep", "always"],
  ["color.ui", "always"],
  ["grep.patternType", "perl"],
  ["grep.extendedRegexp", "true"],
  ["grep.fullName", "false"],
  ["grep.lineNumber", "false"],
  ["grep.column", "false"],
  ["submodule.recurse", "true"],
  ["core.quotePath", "true"],
];

describe("hostile configuration (plan.md D9 item 3)", () => {
  caseTest(TASK, "each scope and mode gives the clean fixture's records and the oracle's records under the hostile configuration", SHELL, () =>
    withService("t015-hostile", async (service) => {
      const clean = makeRepo("t015-clean", FILES);
      const hostile = makeRepo("t015-hostile", FILES);
      for (const [k, v] of HOSTILE) git(hostile.repo, ["config", k, v]);
      const cases = [[clean.oid, {}], [null, {}], [null, { includeUntracked: true }], [clean.oid, { mode: "regex" as const }], [null, { matchCase: true }]] as const;
      const check = (o: object, oid: string | null, r: Awaited<ReturnType<typeof search>>, want: ReturnType<typeof rows>) =>
        expect({ o, oid, state: r.state, code: r.code, failure: r.result?.groups === undefined ? r.result : undefined, rows: r.result?.groups === undefined ? null : rows(r.result) }).toEqual({ o, oid, state: "succeeded", code: undefined, failure: undefined, rows: want });
      // 002 contract Δ3: a new `openHistory` releases the older view, so each repository searches while its own view is open.
      const cv = await viewOf(service, clean.repo);
      for (const [oid, o] of cases) check(o, oid, await search(service, cv, oid, "needle", o), oracle(clean.repo, oid, "needle", o).rows);
      const hv = await viewOf(service, hostile.repo);
      for (const [oid, o] of cases) check(o, oid, await search(service, hv, oid === null ? null : hostile.oid, "needle", o), oracle(clean.repo, oid, "needle", o).rows);
      // Literal "." under grep.patternType=perl: "e." matches nothing.
      expect((await search(service, hv, hostile.oid, "e.")).result!.state).toEqual({ kind: "noMatches" });
    }),
    TIMEOUT_MS,
  );
});

describe("repository programs (spec FR-005, FR-006)", () => {
  caseTest(TASK, "untrusted core.fsmonitor: the working-tree search refuses before Git starts; filter, smudge, and textconv canaries never run in either scope", SHELL, () =>
    withService("t015-canary", async (service) => {
      const built = makeRepo("t015-canary", { "a.txt": "needle\n", ".gitattributes": "*.txt filter=x diff=x\n" });
      const root = fixturePath("t015-canary");
      const c = { fsmonitor: canary(root, "fsmonitor"), clean: canary(root, "clean", "cat\n"), smudge: canary(root, "smudge", "cat\n"), textconv: canary(root, "textconv", "cat \"$1\"\n") };
      const v = await viewOf(service, built.repo);
      for (const [k, value] of [["core.fsmonitor", c.fsmonitor.command], ["filter.x.clean", c.clean.command], ["filter.x.smudge", c.smudge.command], ["diff.x.textconv", c.textconv.command]] as const) git(built.repo, ["config", k, value]);
      const before = service.runner.calls.length;
      const refused = await search(service, v, null, "needle");
      expect({ state: refused.state, code: refused.code }).toEqual({ state: "failed", code: "TRUST_REQUIRED" });
      expect(service.runner.calls.slice(before).filter(isGrep)).toEqual([]);
      const untracked = await search(service, v, null, "needle", { includeUntracked: true });
      expect(untracked.code).toBe("TRUST_REQUIRED");
      const ran = () => Object.entries(c).filter(([, x]) => existsSync(x.log) && readFileSync(x.log, "utf8").length > 0).map(([k]) => k);
      expect(ran()).toEqual([]);
      // The commit scope needs no approval and runs no repository program (research R2).
      const commit = await search(service, v, built.oid, "needle");
      expect({ state: commit.state, rows: rows(commit.result!).length }).toEqual({ state: "succeeded", rows: 1 });
      expect(ran()).toEqual([]);
      expect((await service.approveTrust(v.repositoryId, "read")).state).toBe("succeeded");
      const work = await search(service, v, null, "needle");
      expect({ state: work.state, rows: rows(work.result!).length }).toEqual({ state: "succeeded", rows: 1 });
      // After approval, only the approved fsmonitor program may run.
      expect(ran().filter((k) => k !== "fsmonitor")).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  // git-config(1) core.fsmonitor: the working-tree search runs the approved program, so the program sees the environment of the search process.
  caseTest(TASK, "the search process has LC_ALL=C.UTF-8 (plan.md D1)", SHELL, () =>
    withService("t015-locale", async (service) => {
      const built = makeRepo("t015-locale", { "a.txt": "needle\n" });
      const locale = canary(fixturePath("t015-locale"), "locale", 'echo "LC_ALL=$LC_ALL" >> "$0.env"\n');
      const seen = `${locale.command.slice(1, -1)}.env`;
      git(built.repo, ["config", "core.fsmonitor", locale.command]);
      const v = await viewOf(service, built.repo);
      expect((await service.approveTrust(v.repositoryId, "read")).state).toBe("succeeded");
      rmSync(seen, { force: true });
      const from = service.runner.calls.length;
      expect((await search(service, v, null, "needle")).state).toBe("succeeded");
      expect(service.runner.calls.slice(from).filter(isGrep)).toHaveLength(1);
      expect(new Set(readFileSync(seen, "utf8").trim().split("\n"))).toEqual(new Set(["LC_ALL=C.UTF-8"]));
    }),
    TIMEOUT_MS,
  );
});
