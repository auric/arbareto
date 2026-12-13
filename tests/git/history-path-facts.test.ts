// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T010: the Git facts of `tests/git/history-path-facts.ts` with the Git under test, in real disposable repositories.
// Each fact prints `OBSERVATION T010` lines. A `match=false` line is a finding for research.md R7, not a failure. T011 copies the lines into R7.

import { expect, test } from "bun:test";
import { observationLine } from "./fact-runner";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { HISTORY_PATH_FACTS, pathGitVersion } from "./history-path-facts";
import { nativeHost, type GitHost } from "./remote-fixtures";
import { printOrigin } from "../origin";

printOrigin("./history-path-facts.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T010";
const FACT_MS = 300_000;

describeGit("Git facts for the History path filter (T010, research.md R2, R5)", (git) => {
  let host: GitHost | undefined;
  const h = (): GitHost => (host ??= nativeHost(git, "history-path-facts"));

  for (const fact of HISTORY_PATH_FACTS) {
    test(`${fact.id}: ${fact.title}`, () => {
      const observations = fact.run(h());
      expect(observations.length).toBeGreaterThan(0);
      const v = `git=${pathGitVersion(h())} os=${process.platform}`;
      for (const o of observations) console.log(observationLine(TASK, o, v));
    }, FACT_MS);
  }
});
