// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T016: the `interactive-rebase` run against Git's own `git rebase -i` (plan.md D4, D5, D7, D8 Start table, D15).

import { describe, expect, spyOn } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import * as fsp from "node:fs/promises";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { git, gitText, putHook, repoState, withService } from "./hunk-harness";
import { commitsAfter, ownRebase, reviewRebase, sendRun, startRebase, twin, type Row } from "./rebase-oracle";
import { caseTest, keepConfigs } from "./service-harness";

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
      expect(steps.map((call) => [call.environmentPolicy, ...call.arguments])).toEqual([["rebase", "--no-lazy-fetch", "-c", "rebase.instructionFormat=", "-c", "i18n.logOutputEncoding=UTF-8", "rebase", "--interactive", "--no-autosquash", "--no-update-refs", "--no-rebase-merges", "--no-autostash", "--empty=stop", "--end-of-options", t.base]]);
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

  // A regular file at the plans path makes every plan write fail.
  caseTest("T063", "a plan that the file system refuses gives not-started with GIT_FAILED, starts no rebase, and changes nothing", SHELL, () =>
    withService({ name: "f023-plan-write" }, async (service) => {
      const t = twin("plan-write", FIVE.slice(0, 2));
      const [a, b] = t.ids as [string, string];
      const { repositoryId, review } = await reviewRebase(service, t.app, t.base, [{ oid: b, action: "pick" }, { oid: a, action: "pick" }]);
      writeFileSync(service.runner.rebasePlans, "in the way");
      const before = repoState(t.app);
      expect(refusal(await service.response(sendRun(service, repositoryId, review)))).toEqual({ state: "failed", code: "GIT_FAILED", result: { action: "interactive-rebase", outcome: "not-started" } });
      expect(service.runner.calls.filter((call) => call.arguments.includes("rebase"))).toEqual([]);
      expect(repoState(t.app)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  // `todo` is the last file of this plan, so its failed write leaves a partly written plan.
  caseTest("T063", "a plan write that fails part way removes the partly written plan", SHELL, () =>
    withService({ name: "f023-plan-partial" }, async (service) => {
      const t = twin("plan-partial", FIVE.slice(0, 2));
      const [a, b] = t.ids as [string, string];
      const { repositoryId, review } = await reviewRebase(service, t.app, t.base, [{ oid: b, action: "pick" }, { oid: a, action: "pick" }]);
      const before = repoState(t.app);
      const real = fsp.writeFile;
      let written: string[] = [];
      const spy = spyOn(fsp, "writeFile").mockImplementation(((path: string, ...rest: unknown[]) => {
        if (!String(path).endsWith("todo")) return (real as (...args: unknown[]) => Promise<void>)(path, ...rest);
        written = readdirSync(join(path, "..")).sort();
        return Promise.reject(Object.assign(new Error("ENOSPC"), { code: "ENOSPC" }));
      }) as never);
      try {
        expect(refusal(await service.response(sendRun(service, repositoryId, review)))).toEqual({ state: "failed", code: "GIT_FAILED", result: { action: "interactive-rebase", outcome: "not-started" } });
      } finally {
        spy.mockRestore();
      }
      expect(written).toEqual(["commands", "expect", "id", "messages", "meta.json", "rebase-dir"]);
      expect(readdirSync(service.runner.rebasePlans)).toEqual([]);
      expect(service.runner.calls.filter((call) => call.arguments.includes("rebase"))).toEqual([]);
      expect(repoState(t.app)).toEqual(before);
    }),
    TIMEOUT_MS,
  );
});

describe("interactive-rebase run oracle cases (SC-001, SC-008)", () => {
  caseTest(TASK, "all rows dropped and a Drop inside a fold run equal Git's own run, and the configuration files keep their bytes", SHELL, () =>
    withService({ name: "f023-drops" }, (service) =>
      keepConfigs(service, async () => {
        const all = twin("all-drop", FIVE.slice(0, 2));
        const rows: Row[] = all.ids.map((oid) => ({ oid, action: "drop" }));
        const started = await startRebase(service, all.app, all.base, rows);
        ownRebase(all.own, all.base, rows);
        expect(started.run).toEqual({ state: "succeeded", result: { action: "interactive-rebase", outcome: "done", oldTip: all.ids[1], newTip: all.base } });
        expect(gitText(all.own, ["rev-parse", "HEAD"]).trim()).toBe(all.base);

        // Research.md R4: Git skips a Drop line, so the Fixup after it folds into the same group.
        const t = twin("drop-in-group", FIVE);
        const [a, b, c, d, e] = t.ids as [string, string, string, string, string];
        const group: Row[] = [{ oid: a, action: "pick" }, { oid: b, action: "fixup" }, { oid: c, action: "drop" }, { oid: d, action: "fixup" }, { oid: e, action: "pick" }];
        expect((await startRebase(service, t.app, t.base, group)).run?.state).toBe("succeeded");
        ownRebase(t.own, t.base, group);
        expect(commitsAfter(t.app, t.base)).toEqual(commitsAfter(t.own, t.base));
        expect(commitsAfter(t.app, t.base).length).toBe(2);
      }),
    ),
    TIMEOUT_MS,
  );

  caseTest(TASK, "an empty commit moves as Git moves it", SHELL, () =>
    withService({ name: "f023-empty" }, async (service) => {
      const t = twin("empty", FIVE.slice(0, 2));
      for (const repo of [t.app, t.own]) git(repo, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "empty"]);
      const empty = gitText(t.app, ["rev-parse", "HEAD"]).trim();
      expect(gitText(t.own, ["rev-parse", "HEAD"]).trim()).toBe(empty);
      const [a, b] = t.ids as [string, string];
      const rows: Row[] = [{ oid: empty, action: "pick" }, { oid: b, action: "pick" }, { oid: a, action: "pick" }];
      expect((await startRebase(service, t.app, t.base, rows)).run?.state).toBe("succeeded");
      ownRebase(t.own, t.base, rows);
      expect(commitsAfter(t.app, t.base)).toEqual(commitsAfter(t.own, t.base));
      expect(commitsAfter(t.app, t.base).length).toBe(3);
    }),
    TIMEOUT_MS,
  );

  // Plan.md D13: a Reword step runs `pre-commit`, and no other workbench action does.
  caseTest("T013", "a repository pre-commit hook alone needs an approval at the review and at the run", SHELL, () =>
    withService({ name: "f023-pre-commit" }, async (service) => {
      const t = twin("pre-commit", FIVE.slice(0, 2));
      const [a, b] = t.ids as [string, string];
      const log = join(t.app, ".git", "pre-commit.log");
      const review = () => reviewRebase(service, t.app, t.base, [{ oid: a, action: "reword" }, { oid: b, action: "pick" }], [{ oid: a, text: "A again\n" }]);
      const required = { state: "failed", code: "TRUST_REQUIRED" };
      const clean = await review();
      expect(clean.review.state).toBe("succeeded");
      const from = service.runner.calls.length;
      putHook(t.app, "pre-commit", "echo ran >> .git/pre-commit.log\n");
      expect(await service.response(sendRun(service, clean.repositoryId, clean.review))).toMatchObject(required);
      expect(refusal((await review()).review)).toEqual({ ...required, result: { trustGate: "repository" } });
      expect(service.runner.calls.slice(from).some((call) => call.arguments.includes("rebase"))).toBe(false);
      expect(existsSync(log)).toBe(false);
      expect((await service.approveTrust(clean.repositoryId, "rebase")).state).toBe("succeeded");
      const again = await review();
      expect((await service.response(sendRun(service, again.repositoryId, again.review))).state).toBe("succeeded");
      expect(readFileSync(log, "utf8")).toBe("ran\n");
    }),
    TIMEOUT_MS,
  );

  // FR-035: hooks run as Git runs them. Each hook logs its name and its arguments. `post-rewrite` logs the original IDs of a `rebase` input. Other IDs hold the committer time of the run.
  caseTest(TASK, "repository hooks log the same calls as in Git's own run", SHELL, () =>
    withService({ name: "f023-hooks" }, async (service) => {
      const t = twin("hooks", FIVE.slice(0, 3));
      const events = ["pre-rebase", "post-checkout", "pre-commit", "prepare-commit-msg", "commit-msg", "post-commit", "post-rewrite"];
      for (const repo of [t.app, t.own]) for (const event of events) putHook(repo, event, `printf '%s %s\\n' ${event} "$*" >> .git/hooks.log\n${event === "post-rewrite" ? "while read -r old new rest; do if [ \"$1\" = rebase ]; then printf '%s\\n' \"$old\"; else printf 'pair\\n'; fi >> .git/hooks.log; done\n" : ""}exit 0\n`);
      const [a, b, c] = t.ids as [string, string, string];
      const rows: Row[] = [{ oid: b, action: "reword" }, { oid: a, action: "pick" }, { oid: c, action: "pick" }];
      const started = await startRebase(service, t.app, t.base, rows, [{ oid: b, text: "B again\n" }]);
      expect(started.run?.state).toBe("succeeded");
      ownRebase(t.own, t.base, rows, { [b]: "B again\n" });
      const log = (repo: string) => readFileSync(join(repo, ".git", "hooks.log"), "utf8");
      expect(log(t.app)).toBe(log(t.own));
      expect(log(t.app)).toContain("commit-msg");
      expect(commitsAfter(t.app, t.base)).toEqual(commitsAfter(t.own, t.base));
    }),
    TIMEOUT_MS,
  );
});
