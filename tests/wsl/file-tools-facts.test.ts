// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 013 T013: the Git probes of `tests/git/file-tools-facts.ts` with the distro Git, in the owned distro folder.
// Each fact prints `OBSERVATION` lines. A `match=false` line is a finding for research.md R8, not a failure. Run this file alone on the host, in `Ubuntu-26.04`.
// No Job exists in the distro, so the P2 process records are a Windows-only case. The empty stub log is the launch signal here.

import { expect } from "bun:test";
import { observationLine } from "../git/fact-runner";
import { FILE_TOOLS_FACTS, fileToolsGitVersion } from "../git/file-tools-facts";
import type { GitHost } from "../git/remote-fixtures";
import { distroGitHost } from "./fixtures";
import { inDistro, useWslFolder, wslTest, type WslCapability, type WslHost } from "./wsl-host";
import { printOrigin } from "../origin";

printOrigin("../git/file-tools-facts.ts", import.meta.dir);
printOrigin("./file-tools-facts.test.ts", import.meta.dir);
useWslFolder();

const NEEDS: WslCapability[] = ["distro-git-2.55", "wsl-fixture-fs-id"];
const FACT_MS = 300_000;

let host: GitHost | undefined;
const hostOf = (w: WslHost): GitHost => (host ??= distroGitHost(w, "file-tools-facts", ""));

for (const fact of FILE_TOOLS_FACTS) {
  wslTest(`${fact.id}: ${fact.title} (distro)`, NEEDS, (w) => {
    const h = hostOf(w);
    const observations = fact.run(h);
    expect(observations.length).toBeGreaterThan(0);
    const at = `git=${fileToolsGitVersion(h)}@${w.distro} os=${inDistro(w.distro, ["/usr/bin/uname", "-rm"]).trim().replaceAll(" ", "-")}`;
    for (const o of observations) console.log(observationLine(fact.id, o, at));
  }, FACT_MS);
}
