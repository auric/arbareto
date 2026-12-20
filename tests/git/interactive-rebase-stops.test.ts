// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T025 and T026: the plan.md D8 stop kinds of an own rebase, and the plan.md D9 Continue, Skip, and Abort rules.

import { describe, expect } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { git, gitText, putHook, readOk, repoState, until, withService } from "./hunk-harness";
import { ownRebase, reviewRebase, sendRun, startRebase, twin, type Row } from "./rebase-oracle";
import { caseTest, type RegistrationResult, type Service } from "./service-harness";
import { reviewed, reviewSync, sendSync } from "./sync-harness";

for (const module of ["interactive-rebase", "rebase-state", "sync-review", "sync-integrate"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);

useFixtureRoot();

const TASK = "T025";
const SHELL = ["shell-double"] as const;
const TIMEOUT_MS = 180_000;
const THREE = ["a", "b", "c"].map((n) => ({ file: `${n}.txt`, text: `${n}\n`, message: `${n}\n` }));
const unavailable = (reason: string) => ({ state: "failed", code: "SYNC_UNAVAILABLE", result: { reason } });

async function target(service: Service, repo: string): Promise<RegistrationResult> {
  const r = await service.register(repo);
  return { ...r, generation: (await readOk(service, r.repositoryId)).generation };
}
const refusal = (r: { state: string; code?: string; result?: unknown }) => ({ state: r.state, code: r.code, result: r.result });

describe("interactive-rebase stops (plan.md D8, D9)", () => {
  caseTest(TASK, "an Edit stop gives kind edit with the step and its plan; unstaged changes refuse Continue; Continue ends the rebase and removes the plan", SHELL, () =>
    withService({ name: "f023-edit" }, async (service) => {
      const t = twin("edit", THREE);
      const [a, b, c] = t.ids as [string, string, string];
      const rows: Row[] = [{ oid: a, action: "pick" }, { oid: b, action: "edit" }, { oid: c, action: "pick" }];
      const started = await startRebase(service, t.app, t.base, rows);
      const { outputTail: _tail, ...stop } = started.run?.result as { outputTail?: string };
      expect({ state: started.run?.state, code: started.run?.code, result: stop }).toEqual({ state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", result: { action: "interactive-rebase", outcome: "stopped", rebase: { kind: "edit", stopped: { oid: b, title: "b" }, step: { n: 2, m: 3 }, own: true, planPresent: true } } });
      expect(readdirSync(service.runner.rebasePlans).length).toBe(1);
      writeFileSync(join(t.app, "a.txt"), "unstaged\n");
      expect(refusal(await reviewSync(service, await target(service, t.app), { action: "continue" }))).toEqual(unavailable("unstaged-changes"));
      writeFileSync(join(t.app, "a.txt"), "a\n");
      const r = await target(service, t.app);
      const done = await service.response(sendSync(service, r, (await reviewed(service, r, { action: "continue" })).syncReviewToken));
      expect(done.state).toBe("succeeded");
      expect(existsSync(join(t.app, ".git", "rebase-merge"))).toBe(false);
      expect(gitText(t.app, ["log", "--format=%s", "-3"]).trim().split("\n")).toEqual(["c", "b", "a"]);
      expect(readdirSync(service.runner.rebasePlans)).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a conflict at a moved row gives kind conflict; a missing plan refuses Continue and Skip with rebase-plan-missing, and Abort stays", SHELL, () =>
    withService({ name: "f023-conflict" }, async (service) => {
      const t = twin("conflict", [
        { file: "f.txt", text: "one\n", message: "one\n" },
        { file: "f.txt", text: "two\n", message: "two\n" },
      ]);
      const [one, two] = t.ids as [string, string];
      const started = await startRebase(service, t.app, t.base, [{ oid: two, action: "pick" }, { oid: one, action: "pick" }]);
      const result = started.run?.result as { outcome: string; rebase: { kind: string; own: boolean; planPresent: boolean } };
      expect({ outcome: result.outcome, kind: result.rebase.kind, own: result.rebase.own, planPresent: result.rebase.planPresent }).toEqual({ outcome: "stopped", kind: "conflict", own: true, planPresent: true });
      for (const name of readdirSync(service.runner.rebasePlans)) rmSync(join(service.runner.rebasePlans, name), { recursive: true });
      gitText(t.app, ["checkout", "--theirs", "--", "f.txt"]);
      gitText(t.app, ["add", "--", "f.txt"]);
      for (const action of ["continue", "skip"]) expect({ action, ...refusal(await reviewSync(service, await target(service, t.app), { action })) }).toEqual({ action, ...unavailable("rebase-plan-missing") });
      expect((await reviewSync(service, await target(service, t.app), { action: "abort" })).state).toBe("succeeded");
    }),
    TIMEOUT_MS,
  );
});

type Stop = { outcome: string; rebase: { kind: string; stopped: { oid: string; title: string } | null; step: { n: number; m: number } | null; own: boolean; planPresent: boolean } };
const stopOf = (started: Awaited<ReturnType<typeof startRebase>>) => started.run?.result as Stop;
const rebaseDir = (repo: string) => gitText(repo, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-merge"]).trim();
const XY = [{ file: "f.txt", text: "x\n", message: "x\n" }, { file: "f.txt", text: "y\n", message: "y\n" }];

describe("interactive-rebase stop kinds (plan.md D8 kind table)", () => {
  caseTest(TASK, "a conflict at a Reword and at a Squash gives kind conflict with the stopped commit", SHELL, () =>
    withService({ name: "f023-conflicts" }, async (service) => {
      const r = twin("conflict-reword", XY);
      const [rx, ry] = r.ids as [string, string];
      const reword = stopOf(await startRebase(service, r.app, r.base, [{ oid: rx, action: "drop" }, { oid: ry, action: "reword" }], [{ oid: ry, text: "Y\n" }]));
      expect({ outcome: reword.outcome, kind: reword.rebase.kind, stopped: reword.rebase.stopped }).toEqual({ outcome: "stopped", kind: "conflict", stopped: { oid: ry, title: "y" } });

      const q = twin("conflict-squash", [{ file: "a.txt", text: "a\n", message: "a\n" }, ...XY]);
      const [qa, qx, qy] = q.ids as [string, string, string];
      const squash = stopOf(await startRebase(service, q.app, q.base, [{ oid: qa, action: "pick" }, { oid: qx, action: "drop" }, { oid: qy, action: "squash" }], [{ oid: qy, text: "A and Y\n" }]));
      expect({ outcome: squash.outcome, kind: squash.rebase.kind, stopped: squash.rebase.stopped }).toEqual({ outcome: "stopped", kind: "conflict", stopped: { oid: qy, title: "y" } });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "Stopped stops: a commit that becomes empty, a failing commit-msg hook at a Reword, and an untracked file in the way at an Edit row", SHELL, () =>
    withService({ name: "f023-stopped" }, async (service) => {
      // `--empty=stop`: c makes the change that a already made, so its pick is empty.
      const e = twin("stopped-empty", [{ file: "f.txt", text: "x\n", message: "a\n" }, { file: "f.txt", text: "y\n", message: "b\n" }, { file: "f.txt", text: "x\n", message: "c\n" }]);
      const [ea, eb, ec] = e.ids as [string, string, string];
      const empty = stopOf(await startRebase(service, e.app, e.base, [{ oid: ea, action: "pick" }, { oid: ec, action: "pick" }, { oid: eb, action: "drop" }]));
      expect({ outcome: empty.outcome, kind: empty.rebase.kind }).toEqual({ outcome: "stopped", kind: "stopped" });

      const h = twin("stopped-hook", THREE);
      putHook(h.app, "commit-msg", "exit 1\n");
      const [ha, hb, hc] = h.ids as [string, string, string];
      const hook = stopOf(await startRebase(service, h.app, h.base, [{ oid: hb, action: "reword" }, { oid: ha, action: "pick" }, { oid: hc, action: "pick" }], [{ oid: hb, text: "B\n" }]));
      expect({ outcome: hook.outcome, kind: hook.rebase.kind }).toEqual({ outcome: "stopped", kind: "stopped" });

      // The Edit row stops before its commit exists, so `rebase-merge/amend` is absent and the kind is not `edit`.
      const u = twin("stopped-untracked", [{ file: "n.txt", text: "n\n", message: "n\n" }, { file: "b.txt", text: "b\n", message: "b\n" }]);
      git(u.app, ["rm", "-q", "--", "n.txt"]);
      git(u.app, ["commit", "-q", "--no-verify", "-m", "rm"]);
      const rm = gitText(u.app, ["rev-parse", "HEAD"]).trim();
      const [un, ub] = u.ids as [string, string];
      writeFileSync(join(u.app, "n.txt"), "mine\n");
      const untracked = stopOf(await startRebase(service, u.app, u.base, [{ oid: ub, action: "pick" }, { oid: un, action: "edit" }, { oid: rm, action: "pick" }]));
      expect(readFileSync(join(rebaseDir(u.app), "done"), "latin1").trim().split("\n").at(-1)!.split(" ")[0]).toBe("edit");
      expect(existsSync(join(rebaseDir(u.app), "amend"))).toBe(false);
      expect({ outcome: untracked.outcome, kind: untracked.rebase.kind }).toEqual({ outcome: "stopped", kind: "stopped" });
      expect(readFileSync(join(u.app, "n.txt"), "utf8")).toBe("mine\n");
    }),
    TIMEOUT_MS,
  );

  // The run holds its first conclude read, so the step files change at a known point before the D8 facts read.
  caseTest(TASK, "unreadable step files give no step", SHELL, () =>
    withService({ name: "f023-step" }, async (service) => {
      const t = twin("step", THREE);
      const [a, b, c] = t.ids as [string, string, string];
      const { repositoryId, review } = await reviewRebase(service, t.app, t.base, [{ oid: a, action: "pick" }, { oid: b, action: "edit" }, { oid: c, action: "pick" }]);
      let operationId = "";
      let held = false;
      const ended = () => service.runner.calls.some((call) => call.arguments.includes("rebase") && call.exit !== undefined);
      const release = service.runner.holdStart((call) => operationId !== "" && call.operationId === operationId && !call.arguments.includes("rebase") && ended() && (held = true));
      let requestId = "";
      try {
        requestId = sendRun(service, repositoryId, review);
        operationId = await service.operationId(requestId);
        await until(() => held, "the first conclude read", 60_000);
        writeFileSync(join(rebaseDir(t.app), "msgnum"), "two\n");
      } finally {
        release();
      }
      const result = (await service.response<Stop>(requestId)).result!;
      expect({ kind: result.rebase.kind, step: result.rebase.step }).toEqual({ kind: "edit", step: null });
    }),
    TIMEOUT_MS,
  );
});

describe("interactive-rebase restart and foreign rebases (plan.md D5, D9)", () => {
  caseTest(TASK, "a new service instance on the same repository keeps the plan of a stop, and Continue uses it", SHELL, async () => {
    const t = twin("restart", THREE);
    const [a, b, c] = t.ids as [string, string, string];
    const name = "f023-restart";
    await withService({ name }, async (service) => {
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "edit" }, { oid: b, action: "reword" }, { oid: c, action: "pick" }], [{ oid: b, text: "B prepared\n" }])).rebase.kind).toBe("edit");
    });
    // The Reword after the Edit stop needs the plan message, so only a reused plan gives "B prepared".
    await withService({ name }, async (service) => {
      expect(readdirSync(service.runner.rebasePlans).length).toBe(1);
      const from = service.runner.calls.length;
      const r = await target(service, t.app);
      const done = await service.response(sendSync(service, r, (await reviewed(service, r, { action: "continue" })).syncReviewToken));
      expect(done.state).toBe("succeeded");
      expect(service.runner.calls.slice(from).filter((call) => call.arguments.includes("rebase")).length).toBe(1);
      expect(readdirSync(service.runner.rebasePlans)).toEqual([]);
      expect(gitText(t.app, ["log", "--format=%s", "-3"]).trim().split("\n")).toEqual(["c", "B prepared", "a"]);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a foreign rebase keeps the 003 integrate policy without a plan, and its exec lines keep the 003 refusal", SHELL, () =>
    withService({ name: "f023-foreign" }, async (service) => {
      const t = twin("foreign", THREE);
      const [a, b, c] = t.ids as [string, string, string];
      ownRebase(t.own, t.base, [{ oid: a, action: "edit" }, { oid: b, action: "reword" }, { oid: c, action: "pick" }]);
      const from = service.runner.calls.length;
      const r = await target(service, t.own);
      expect((await service.response(sendSync(service, r, (await reviewed(service, r, { action: "continue" })).syncReviewToken))).state).toBe("succeeded");
      const steps = service.runner.calls.slice(from).filter((call) => call.arguments.includes("rebase"));
      expect(steps.map((call) => call.environmentPolicy)).toEqual(["integrate"]);
      // Without a plan, the 003 policy sets `GIT_EDITOR=:`, so the Reword after the stop keeps Git's message.
      expect(gitText(t.own, ["log", "--format=%s", "-3"]).trim().split("\n")).toEqual(["c", "b", "a"]);
      expect(existsSync(service.runner.rebasePlans) ? readdirSync(service.runner.rebasePlans) : []).toEqual([]);

      // Git's own todo with an `exec` line after an Edit stop.
      const x = twin("foreign-exec", THREE);
      const dir = join(x.own, "..", "exec");
      mkdirSync(dir, { recursive: true });
      const slash = (p: string) => p.replaceAll("\\", "/");
      writeFileSync(join(dir, "todo"), `pick ${x.ids[0]}\nedit ${x.ids[1]}\nexec true\npick ${x.ids[2]}\n`);
      writeFileSync(join(dir, "seq.sh"), `cp "${slash(join(dir, "todo"))}" "$1"\n`);
      git(x.own, ["rebase", "--interactive", "--no-autosquash", "--end-of-options", x.base], { env: { GIT_SEQUENCE_EDITOR: `sh "${slash(join(dir, "seq.sh"))}"` } });
      const before = repoState(x.own);
      const response = await reviewSync(service, await target(service, x.own), { action: "continue" });
      expect({ state: response.state, code: response.code, reason: (response.result as { reason?: string } | undefined)?.reason }).toEqual({ state: "failed", code: "SYNC_UNAVAILABLE", reason: "rebase-exec" });
      expect(repoState(x.own)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "Abort of an own stop returns the branch, the index, and the working files byte for byte (SC-005)", SHELL, () =>
    withService({ name: "f023-abort" }, async (service) => {
      const t = twin("abort", [{ file: "a.txt", text: "a\n", message: "a\n" }, ...XY]);
      const [a, x, y] = t.ids as [string, string, string];
      const before = repoState(t.app);
      const tip = gitText(t.app, ["rev-parse", "refs/heads/main"]).trim();
      expect(stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "pick" }, { oid: x, action: "drop" }, { oid: y, action: "pick" }])).rebase.kind).toBe("conflict");
      const r = await target(service, t.app);
      expect((await service.response(sendSync(service, r, (await reviewed(service, r, { action: "abort" })).syncReviewToken))).state).toBe("succeeded");
      // Git's own Abort writes a new index file, so the index entries, not the raw index bytes, are the fact.
      const content = ({ entries, files, markers }: ReturnType<typeof repoState>) => ({ entries, files, markers });
      expect({ tip: gitText(t.app, ["rev-parse", "refs/heads/main"]).trim(), head: gitText(t.app, ["symbolic-ref", "HEAD"]).trim(), ...content(repoState(t.app)) }).toEqual({ tip, head: "refs/heads/main", ...content(before) });
      expect(readdirSync(service.runner.rebasePlans)).toEqual([]);
    }),
    TIMEOUT_MS,
  );
});
