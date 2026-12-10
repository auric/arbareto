// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 013 T013: the Git probes of `tests/git/file-tools-facts.ts` with the Git under test, in real disposable repositories (cases T004 to T007 and T010 to T012).
// Each fact prints `OBSERVATION T013` lines. A `match=false` line is a finding for research.md R8, not a failure. The WSL run is `tests/wsl/file-tools-facts.test.ts`.

import { expect, test } from "bun:test";
import { release } from "node:os";
import { observationLine, obs } from "./fact-runner";
import { FILE_TOOLS_FACTS, fileToolsGitVersion, P2_TOOLS, p2Repo } from "./file-tools-facts";
import { useFixtureRoot } from "./fixture-root";
import { describeGit, fixtureGitPath } from "./git-binary";
import { nativeEnv, nativeHost, type GitHost } from "./remote-fixtures";
import { createSuspended, ownTree } from "./win32";
import { printOrigin } from "../origin";

printOrigin("./file-tools-facts.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T013";
// Plan.md Technical Context names Git for Windows 2.56.0.windows.2 on the reference PC. Other hosts record the version only.
const EXPECTED_VERSION = process.platform === "win32" ? "2.56.0.windows.2" : "record";
const FACT_MS = 120_000;
const JOB_EXIT_MS = 20_000;
const HOST = `os=${process.platform}-${release()}-${process.arch}`;

describeGit("Git facts for the file tools (T013, research.md R7 P1 to P4, P8 to P10)", (git) => {
  let host: GitHost | undefined;
  const h = (): GitHost => (host ??= nativeHost(git, "file-tools-facts"));
  const at = () => `git=${fileToolsGitVersion(h())} ${HOST}`;

  test("Git version", () => {
    const v = fileToolsGitVersion(h());
    console.log(observationLine(TASK, obs("version", EXPECTED_VERSION, v, EXPECTED_VERSION === "record" || v === EXPECTED_VERSION), at()));
  });

  for (const fact of FILE_TOOLS_FACTS) {
    test(`${fact.id}: ${fact.title}`, () => {
      const observations = fact.run(h());
      expect(observations.length).toBeGreaterThan(0);
      for (const o of observations) console.log(observationLine(fact.id, o, at()));
    }, FACT_MS);
  }

  // The Job counts every process that joined it (`TotalProcesses`), also the ended ones. The stub row is the control with one tool launch.
  test.skipIf(process.platform !== "win32")("T005: P2 Job process records", async () => {
    const f = p2Repo(h());
    const counts: Record<string, { exit: number; processes: number; launched: string[] }> = {};
    for (const tool of [...P2_TOOLS, "stub"]) {
      const child = createSuspended([fixtureGitPath(git), ...f.args(tool)], f.dir.replaceAll("/", "\\"), nativeEnv(f.env));
      const tree = ownTree(child.pid, true);
      try {
        child.resume();
        const exit = await Promise.race([child.exited, Bun.sleep(JOB_EXIT_MS).then(() => null)]);
        if (exit === null) throw new Error(`git difftool --tool=${tool} did not exit within ${JOB_EXIT_MS} ms`);
        expect(tree.endAndWait(JOB_EXIT_MS)).toEqual([]);
        counts[tool] = { exit, processes: tree.accounting().processes, launched: f.launched() };
      } finally {
        tree.close();
      }
    }
    console.log(observationLine("T005", obs("P2.job-processes", "record", counts, true), at()));
  }, FACT_MS);
});
