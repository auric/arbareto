// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T015: the path search argv (contract Δ3 `searchHistory` command; plan.md D1 and D2; research.md R2 and R4.5).

import { describe, expect, test } from "bun:test";
import { historySearchArgs } from "../../src/git-service/commands";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { IMPORT, pathStream, type PathCommit } from "./history-path-facts";
import { git, gitPath, isProbe, opened, type Searched } from "./history-view-harness";
import { caseTest, openService } from "./service-harness";

printOrigin("../../src/git-service/commands.ts", import.meta.dir);
printOrigin("../../src/git-service/history-view.ts", import.meta.dir);

const TASK = "T015";
const READ = ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs"];
const TEXT = ["-c", "i18n.logOutputEncoding=UTF-8"];
const GREP = (text: string) => ["--fixed-strings", "--regexp-ignore-case", `--grep=${text}`];
// Research.md R2: no rename following, no rewritten parents, and only Git's default simplification.
const NEVER = ["--follow", "--parents", "--full-history", "--simplify-merges"];
const PATHS = ["-x", ":(glob)x", "a*b[1].txt", "dir"];

useFixtureRoot();

describe("the path search arrays (contract Δ3)", () => {
  test("a path-only search: the read options, rev-list --date-order --stdin, then -- and the paths; no grep items", () => {
    expect(historySearchArgs(null, PATHS)).toEqual([...READ, "rev-list", "--date-order", "--stdin", "--", ...PATHS]);
  });

  test("text and paths: the encoding and grep items, --stdin, then -- and the paths", () => {
    expect(historySearchArgs("fix", PATHS)).toEqual([...READ, ...TEXT, "rev-list", "--date-order", ...GREP("fix"), "--stdin", "--", ...PATHS]);
  });

  test("a text-only search keeps the 002 array, with no --", () => {
    expect(historySearchArgs("fix", null)).toEqual([...READ, ...TEXT, "rev-list", "--date-order", ...GREP("fix"), "--stdin"]);
  });

  test("no path search holds --follow, --parents, --full-history, or --simplify-merges", () => {
    for (const args of [historySearchArgs(null, PATHS), historySearchArgs("fix", PATHS)]) expect(args.filter((a) => NEVER.includes(a))).toEqual([]);
  });

  test.each([[[]], [[""]], [["a\0b"]]] as string[][][])("the builder refuses the paths %j, which no argv item can hold", (paths) => {
    expect(() => historySearchArgs(null, paths)).toThrow(TypeError);
  });
});

describe("the recorded path search process (contract Δ3, Δ7)", () => {
  const COMMITS: PathCommit[] = [
    { mark: 1, time: 100, label: "one", changes: [["-x", "1\n"], ["dir/a.txt", "a\n"]] },
    { mark: 2, time: 200, label: "two", from: 1, changes: [["-x", "2\n"]] },
  ];

  caseTest(
    TASK,
    "each search sends the builder array under policy search, with the view start points on stdin",
    ["shell-double"],
    async () => {
      const service = await openService({ git: gitPath(), name: "t015-argv", watchHints: false });
      try {
        const repo = fixtureDir("t015-argv/repo");
        git(repo, ["init", "-q", "-b", "main"]);
        git(repo, IMPORT, { input: pathStream(COMMITS) });
        git(repo, ["reset", "-q", "--hard"]);
        const { repositoryId, generation } = await service.register(repo);
        const opening = await opened(service, repositoryId, generation);
        for (const [paths, text] of [[["-x", "dir"], undefined], [["-x"], "two"]] as [string[], string | undefined][]) {
          const before = service.runner.calls.length;
          const done = await service.request<Searched>("searchHistory", { viewId: opening.viewId, paths, ...(text === undefined ? {} : { text }) }, { repositoryId });
          expect(done.state).toBe("succeeded");
          const searches = service.runner.calls.slice(before).filter((c) => !isProbe(c) && c.arguments.includes("rev-list") && !c.arguments.includes("--parents"));
          expect(searches.map((c) => ({ args: c.arguments, policy: c.environmentPolicy }))).toEqual([{ args: historySearchArgs(text ?? null, paths), policy: "search" }]);
          expect(Buffer.from(searches[0]!.input ?? new Uint8Array()).toString("utf8")).toBe(`${git(repo, ["rev-parse", "main"]).toString("utf8").trim()}\n`);
        }
      } finally {
        await service.dispose();
      }
    },
    300_000,
  );
});
