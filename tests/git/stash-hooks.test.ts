// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T045: the stash actions run hooks only after the trust approval (SC-007, FR-029, research.md R16).
// Logging hooks write `<event> <arguments>` lines. The oracle is the same Git steps with the same hooks on a copy, made before the hooks.

import { describe, expect } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { git, gitPathOf, gitText, withService } from "./hunk-harness";
import { caseTest, type Capability, type RegistrationResult, type Service } from "./service-harness";
import { copyOf, dropArgs, outcome, refusal, review, reviewed, run, stashed, stashOids, SUCCEEDED } from "./stash-harness";
import { hookEvents, logHooks } from "./workbench-fixtures";

for (const module of ["stash", "workbench-review", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T045";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 300_000;
const NAME = "nb";
const TRUST_REQUIRED = { state: "failed", code: "TRUST_REQUIRED", result: { trustGate: "repository" } };
// Research.md R16, and FR-029 for Create branch: the events of each action.
const INDEX_AND_REFS = ["post-index-change", "reference-transaction"];
// Plan.md D4, D6, and D7 step argv. git(1) `-c` sets a value for this command only.
const pushArgs = ["--no-lazy-fetch", "-c", "submodule.recurse=false", "stash", "push", "--quiet", "--no-keep-index"];
const applyArgs = (oid: string, index: boolean) => ["--no-lazy-fetch", "--no-replace-objects", "-c", "submodule.recurse=false", "stash", "apply", "--quiet", ...(index ? ["--index"] : []), oid];
const checkoutArgs = (start: string) => ["--no-lazy-fetch", "--no-replace-objects", "checkout", "--no-recurse-submodules", "-b", NAME, `${start}^{commit}`, "--"];

const logOf = (log: string) => (existsSync(log) ? readFileSync(log, "utf8") : null);

interface Hooked {
  repo: string;
  copy: string;
  log: string;
  oracleLog: string;
}

// Makes the copy first, then puts logging hooks into both, each with its own log. So no fixture step writes a marker.
function hooked(repo: string): Hooked {
  const c = copyOf(repo);
  git(c, ["update-index", "-q", "--refresh"], { allowExit: [0, 1] });
  const log = join(dirname(repo), "hooks.log");
  const oracleLog = join(dirname(c), "hooks-oracle.log");
  logHooks(gitPathOf(repo, "hooks"), log);
  logHooks(gitPathOf(c, "hooks"), oracleLog);
  return { repo, copy: c, log, oracleLog };
}

// SC-007: each review before the approval refuses with TRUST_REQUIRED, and no hook writes a marker. Then the approval for the trust action `stash`.
async function approveAfterRefusals(service: Service, f: Hooked, payloads: readonly object[]): Promise<RegistrationResult> {
  const r = await service.register(f.repo);
  expect((await service.readTrust(r.repositoryId)).result!.approvalRequired.workbench).toBe(true);
  for (const payload of payloads) expect({ payload, ...refusal(await review(service, r, payload)) }).toEqual({ payload, ...TRUST_REQUIRED });
  expect(logOf(f.log)).toBeNull();
  expect((await service.approveTrust(r.repositoryId, "stash")).state).toBe("succeeded");
  return r;
}

const runOk = async (service: Service, r: RegistrationResult, payload: object) => outcome(await run(service, r, (await reviewed(service, r, payload)).workbenchToken));

describe("stash hooks (T045, SC-007)", () => {
  caseTest(TASK, "SC-007 and research.md R16: Push runs post-index-change and reference-transaction only after the approval; the hook log equals Git's own push with the step argv on a copy", SHELL, () =>
    withService({ name: "t045-push" }, async (service) => {
      const repo = stashed("t045-push", []);
      writeFileSync(join(repo, "f.txt"), "local\n");
      const f = hooked(repo);
      const payload = { action: "stash-push", message: null, includeUntracked: false, keepIndex: false, staged: false };
      const r = await approveAfterRefusals(service, f, [payload]);
      expect(await runOk(service, r, payload)).toEqual(SUCCEEDED);
      git(f.copy, pushArgs);
      expect({ events: hookEvents(f.log), log: logOf(f.log) }).toEqual({ events: INDEX_AND_REFS, log: logOf(f.oracleLog) });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "SC-007 and research.md R16: Apply with Restore staged changes and Pop without it run post-index-change and reference-transaction only after the approval; each hook log equals Git's own steps on a copy", SHELL, () =>
    withService({ name: "t045-apply-pop" }, async (service) => {
      for (const action of ["stash-apply", "stash-pop"] as const) {
        const repo = stashed(`t045-${action}`, ["entry"]);
        const [w] = stashOids(repo) as [string];
        const f = hooked(repo);
        const index = action === "stash-apply";
        const payload = { action, stash: w, restoreIndex: index };
        const r = await approveAfterRefusals(service, f, [payload]);
        expect({ action, ...(await runOk(service, r, payload)) }).toEqual({ action, ...SUCCEEDED });
        git(f.copy, applyArgs(w, index));
        if (action === "stash-pop") git(f.copy, dropArgs(0));
        expect({ action, events: hookEvents(f.log), log: logOf(f.log) }).toEqual({ action, events: INDEX_AND_REFS, log: logOf(f.oracleLog) });
      }
    }),
    TIMEOUT_MS,
  );

  // Research.md R16: a drop that leaves entries runs no hook. The drop of the last entry in the same repository proves that the hooks run.
  caseTest(TASK, "SC-007 and research.md R16: a Drop that leaves entries writes no marker; the Drop of the last entry then runs reference-transaction only; each hook log equals Git's own drop on a copy", SHELL, () =>
    withService({ name: "t045-drop" }, async (service) => {
      const repo = stashed("t045-drop", ["older", "entry"]);
      const [top, older] = stashOids(repo) as [string, string];
      const f = hooked(repo);
      const r = await approveAfterRefusals(service, f, [{ action: "stash-drop", stash: older }, { action: "stash-drop", stash: top }]);
      expect(await runOk(service, r, { action: "stash-drop", stash: older })).toEqual(SUCCEEDED);
      git(f.copy, dropArgs(1));
      expect({ log: logOf(f.log), oracle: logOf(f.oracleLog), list: stashOids(repo) }).toEqual({ log: null, oracle: null, list: [top] });
      expect(await runOk(service, r, { action: "stash-drop", stash: top })).toEqual(SUCCEEDED);
      git(f.copy, dropArgs(0));
      expect({ events: hookEvents(f.log), log: logOf(f.log) }).toEqual({ events: ["reference-transaction"], log: logOf(f.oracleLog) });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "SC-007 and FR-029: Create branch runs post-checkout, post-index-change, and reference-transaction only after the approval; the hook log equals the plan.md D7 steps on a copy", SHELL, () =>
    withService({ name: "t045-branch" }, async (service) => {
      const repo = stashed("t045-branch", ["entry"]);
      const [w] = stashOids(repo) as [string];
      const h = gitText(repo, ["rev-parse", "HEAD"]).trim();
      const f = hooked(repo);
      const payload = { action: "stash-branch", stash: w, name: NAME };
      const r = await approveAfterRefusals(service, f, [payload]);
      expect(await runOk(service, r, payload)).toEqual(SUCCEEDED);
      git(f.copy, checkoutArgs(h));
      git(f.copy, applyArgs(w, true));
      git(f.copy, dropArgs(0));
      expect({ events: hookEvents(f.log), log: logOf(f.log) }).toEqual({ events: ["post-checkout", ...INDEX_AND_REFS], log: logOf(f.oracleLog) });
    }),
    TIMEOUT_MS,
  );
});
