// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 T009: the Git facts of `tests/git/history-revert-facts.ts` with the Git under test, in real disposable repositories.
// Each fact prints `OBSERVATION T009` lines. A `match=false` line is a finding for research.md R7, not a failure. T010 copies the lines into R7.

import { expect, test } from "bun:test";
import { observationLine } from "./fact-runner";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { HISTORY_REVERT_FACTS, historyGitVersion } from "./history-revert-facts";
import { nativeHost, type GitHost } from "./remote-fixtures";
import { printOrigin } from "../origin";

printOrigin("./history-revert-facts.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T009";
// Plan.md Technical Context names Git for Windows 2.56.0.windows.2 on the reference PC. Other hosts record the version only.
const EXPECTED_VERSION = process.platform === "win32" ? "2.56.0.windows.2" : "record";
const FACT_MS = 600_000;

describeGit("Git facts for History revert and cherry-pick (T009, research.md R2, R6)", (git) => {
  let host: GitHost | undefined;
  const h = (): GitHost => (host ??= nativeHost(git, "history-revert-facts"));

  test("Git version", () => {
    const v = historyGitVersion(h());
    console.log(observationLine(TASK, { fact: "version", expected: EXPECTED_VERSION, observed: v, match: EXPECTED_VERSION === "record" || v === EXPECTED_VERSION }, `git=${v}`));
  });

  for (const fact of HISTORY_REVERT_FACTS) {
    test(`${fact.id}: ${fact.title}`, () => {
      const observations = fact.run(h());
      expect(observations.length).toBeGreaterThan(0);
      const v = historyGitVersion(h());
      for (const o of observations) console.log(observationLine(fact.task ?? TASK, o, `git=${v}`));
    }, FACT_MS);
  }
});
