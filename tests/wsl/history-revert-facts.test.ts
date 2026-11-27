// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 T010: the T009 Git facts of `tests/git/history-revert-facts.ts` with the distro Git, in the owned distro folder.
// Each fact prints `OBSERVATION T010` lines. A `match=false` line is a finding for research.md R7, not a failure. Run this file alone on the host, in `Ubuntu-26.04`.

import { expect } from "bun:test";
import { observationLine } from "../git/fact-runner";
import { HISTORY_REVERT_FACTS, historyGitVersion } from "../git/history-revert-facts";
import type { GitHost } from "../git/remote-fixtures";
import { distroGitHost } from "./fixtures";
import { useWslFolder, wslTest, type WslCapability, type WslHost } from "./wsl-host";
import { printOrigin } from "../origin";

printOrigin("../git/history-revert-facts.ts", import.meta.dir);
printOrigin("./history-revert-facts.test.ts", import.meta.dir);
useWslFolder();

const TASK = "T010";
const NEEDS: WslCapability[] = ["distro-git-2.55", "wsl-fixture-fs-id"];
const FACT_MS = 1_800_000;
const GLOBAL_TEXT = "[user]\n\tname = Arbareto Fixture\n\temail = fixture@arbareto.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n";

let host: GitHost | undefined;
const hostOf = (w: WslHost): GitHost => (host ??= distroGitHost(w, "history-revert-facts", GLOBAL_TEXT));

for (const fact of HISTORY_REVERT_FACTS) {
  wslTest(`${fact.id}: ${fact.title} (distro)`, NEEDS, (w) => {
    const h = hostOf(w);
    const observations = fact.run(h);
    expect(observations.length).toBeGreaterThan(0);
    const v = `git=${historyGitVersion(h)}@${w.distro}`;
    for (const o of observations) console.log(observationLine(fact.task ?? TASK, o, v));
  }, FACT_MS);
}
