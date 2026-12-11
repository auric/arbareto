// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T016: the `interactive-rebase` run against Git's own `git rebase -i` (plan.md D4, D5, D7, D8 Start table, D15).

import { describe, expect } from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { git, gitText, withService } from "./hunk-harness";
import { commitsAfter, ownRebase, startRebase, twin, type Row } from "./rebase-oracle";
import { caseTest } from "./service-harness";

for (const module of ["interactive-rebase", "rebase-state", "workbench-review"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);

useFixtureRoot();

const TASK = "T016";
const SHELL = ["shell-double"] as const;
const TIMEOUT_MS = 180_000;
const FIVE = ["a", "b", "c", "d", "e"].map((n) => ({ file: `${n}.txt`, text: `${n}\n`, message: `${n.toUpperCase()} commit\n\n${n} body\n` }));
const unavailable = (reason: string) => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason } });
const refusal = (r: { state: string; code?: string; result?: unknown }) => ({ state: r.state, code: r.code, result: r.result });

describe("interactive-rebase run (plan.md D8 Start table)", () => {
  caseTest(TASK, "reorder, Drop, Fixup, and Fixup with message equal Git's own run, and no configured editor runs", SHELL, () =>
    withService({ name: "f023-run" }, async (service) => {
      let marker = "";
      const t = twin("run", FIVE, (repo) => {
        marker = join(repo, "..", "editor-ran");
        const script = join(repo, "..", "editor.sh").replaceAll("\\", "/");
        writeFileSync(script, `echo ran > "${marker.replaceAll("\\", "/")}"\n`);
        for (const key of ["core.editor", "sequence.editor"]) git(repo, ["config", key, `sh "${script}"`]);
      });
      const [a, b, c, d, e] = t.ids as [string, string, string, string, string];
      const rows: Row[] = [
        { oid: c, action: "pick" },
        { oid: a, action: "pick" },
        { oid: b, action: "fixup" },
        { oid: d, action: "fixup-c" },
        { oid: e, action: "drop" },
      ];
      const from = service.runner.calls.length;
      const started = await startRebase(service, t.app, t.base, rows);
      ownRebase(t.own, t.base, rows);
      const tip = gitText(t.app, ["rev-parse", "refs/heads/main"]).trim();
      expect(started.run).toEqual({ state: "succeeded", result: { action: "interactive-rebase", outcome: "done", oldTip: e, newTip: tip } });
      expect(commitsAfter(t.app, t.base)).toEqual(commitsAfter(t.own, t.base));
      expect(commitsAfter(t.app, t.base).length).toBe(2);
      expect(existsSync(marker)).toBe(false);
      const steps = service.runner.calls.slice(from).filter((call) => call.arguments.includes("rebase"));
      expect(steps.map((call) => [call.environmentPolicy, ...call.arguments])).toEqual([["integrate", "--no-lazy-fetch", "rebase", "--interactive", "--no-autosquash", "--no-update-refs", "--no-rebase-merges", "--no-autostash", "--empty=stop", "--end-of-options", t.base]]);
      expect(readdirSync(service.runner.rebasePlans)).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "rows-mismatch, fold-first, nothing-to-change, and dirty-tree refuse before any rebase process", SHELL, () =>
    withService({ name: "f023-refusals" }, async (service) => {
      const t = twin("refusals", FIVE.slice(0, 3));
      const [a, b, c] = t.ids as [string, string, string];
      const pick = (oid: string): Row => ({ oid, action: "pick" });
      const from = service.runner.calls.length;
      expect(refusal((await startRebase(service, t.app, t.base, [pick(a), pick(c)])).review)).toEqual(unavailable("rows-mismatch"));
      expect(refusal((await startRebase(service, t.app, t.base, [{ oid: a, action: "fixup" }, pick(b), pick(c)])).review)).toEqual(unavailable("fold-first"));
      expect(refusal((await startRebase(service, t.app, t.base, [pick(a), pick(b), pick(c)])).review)).toEqual(unavailable("nothing-to-change"));
      writeFileSync(join(t.app, "a.txt"), "changed\n");
      expect(refusal((await startRebase(service, t.app, t.base, [pick(b), pick(a), pick(c)])).review)).toEqual(unavailable("dirty-tree"));
      expect(service.runner.calls.slice(from).some((call) => call.arguments.includes("rebase"))).toBe(false);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a refusing pre-rebase hook gives not-started and no change", SHELL, () =>
    withService({ name: "f023-hook" }, async (service) => {
      const t = twin("hook", FIVE.slice(0, 2), (repo) => {
        mkdirSync(join(repo, ".git", "hooks"), { recursive: true });
        writeFileSync(join(repo, ".git", "hooks", "pre-rebase"), "#!/bin/sh\nexit 1\n");
      });
      const [a, b] = t.ids as [string, string];
      const started = await startRebase(service, t.app, t.base, [{ oid: b, action: "pick" }, { oid: a, action: "pick" }]);
      expect({ state: started.run?.state, outcome: (started.run?.result as { outcome?: string }).outcome }).toEqual({ state: "failed", outcome: "not-started" });
      expect(gitText(t.app, ["rev-parse", "HEAD"]).trim()).toBe(b);
      expect(readdirSync(service.runner.rebasePlans)).toEqual([]);
    }),
    TIMEOUT_MS,
  );
});
