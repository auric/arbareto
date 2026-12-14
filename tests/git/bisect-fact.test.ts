// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T030: the bisect fact of the workspace read (feature 024 spec FR-001, data-model §1, research.md R2).
// Control: decide the fact from `BISECT_LOG` alone; the `BISECT_LOG` without `BISECT_START` case and the empty `BISECT_START` case must fail.

import { expect } from "bun:test";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { gitOut, gitRun, type GitHost } from "./remote-fixtures";
import { caseTest, type Service } from "./service-harness";
import { hostFor, register, TIMEOUT_MS, withSync } from "./sync-harness";
import { linear, SHELL } from "./bisect-harness";

for (const module of ["status", "commands", "bisect"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T030";

const gitPath = (h: GitHost, repo: string, name: string) => gitOut(h, repo, ["rev-parse", "--path-format=absolute", "--git-path", name]).trim();

async function factOf(service: Service, repo: string): Promise<string> {
  const r = await register(service, repo);
  const response = await service.readWorkspace(r.repositoryId);
  expect(response.state).toBe("succeeded");
  return response.result!.bisect;
}

describeGit("bisect fact (T030)", () => {
  caseTest(TASK, "FR-001: each file combination of research.md R2 gives none, active, or unknown", SHELL, async () => {
    const h = hostFor("t030-files");
    // [name, the files to write with their bytes (null: no file), the fact].
    const cases: [string, Record<string, string | null>, string][] = [
      ["no file", {}, "none"],
      ["both", { BISECT_START: "main\n", BISECT_LOG: "" }, "active"],
      ["log only", { BISECT_LOG: "" }, "unknown"],
      ["start only", { BISECT_START: "main\n" }, "unknown"],
      ["empty start, no log", { BISECT_START: "" }, "none"],
      ["empty start and log", { BISECT_START: "", BISECT_LOG: "" }, "unknown"],
    ];
    for (const [name, files, fact] of cases) {
      const f = linear(h, `files-${cases.findIndex((c) => c[0] === name)}`, 3, 2);
      for (const [file, bytes] of Object.entries(files)) if (bytes !== null) h.write(gitPath(h, f.repo, file), bytes);
      await withSync(`t030-${name.replaceAll(" ", "-").replaceAll(",", "")}`, async (service) => {
        expect({ name, fact: await factOf(service, f.repo) }).toEqual({ name, fact });
      });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-001: a bisect from a terminal gives active, and it changes no operation state", SHELL, async () => {
    const h = hostFor("t030-terminal");
    const f = linear(h, "terminal", 8, 5);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    await withSync("t030-terminal", async (service) => {
      const r = await register(service, f.repo);
      const response = await service.readWorkspace(r.repositoryId);
      const result = response.result!;
      expect({ bisect: result.bisect, operationState: result.operationState }).toEqual({ bisect: "active", operationState: "normal" });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "US2 scenario 4: a linked worktree reads its own bisect files through rev-parse --git-path", SHELL, async () => {
    const h = hostFor("t030-worktree");
    const f = linear(h, "main-wt", 8, 5);
    const linked = `${h.root}/linked`;
    gitRun(h, f.repo, ["worktree", "add", "-q", "--detach", linked, f.c.c2!]);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    expect(gitPath(h, linked, "BISECT_START")).not.toBe(gitPath(h, f.repo, "BISECT_START"));
    await withSync("t030-worktree", async (service) => {
      expect({ main: await factOf(service, f.repo), linked: await factOf(service, linked) }).toEqual({ main: "active", linked: "none" });
    });
    gitRun(h, f.repo, ["bisect", "reset"]);
    gitRun(h, linked, ["bisect", "start", f.c.c8!, f.root]);
    await withSync("t030-worktree-2", async (service) => {
      expect({ main: await factOf(service, f.repo), linked: await factOf(service, linked) }).toEqual({ main: "none", linked: "active" });
    });
  }, TIMEOUT_MS);
});
