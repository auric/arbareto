// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T025 and T026: the plan.md D8 stop kinds of an own rebase, and the plan.md D9 Continue, Skip, and Abort rules.

import { describe, expect } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { fixtureDir, serviceEnv, useFixtureRoot } from "./fixture-root";
import { git, gitText, putHook, readOk, repoState, until, withService } from "./hunk-harness";
import { ownRebase, reviewRebase, sendRun, startRebase, twin, type Row } from "./rebase-oracle";
import { caseTest, type RegistrationResult, type Service } from "./service-harness";
import { reviewed, reviewSync, sendSync } from "./sync-harness";

for (const module of ["status", "interactive-rebase", "rebase-state", "sync-review", "sync-integrate"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);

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
      expect({ state: started.run?.state, code: started.run?.code, result: stop }).toEqual({ state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", result: { action: "interactive-rebase", outcome: "stopped", rebase: { kind: "edit", stopped: { oid: b, title: "b" }, step: { n: 2, m: 3 }, own: true, planPresent: true, kept: true, branch: "refs/heads/main" } } });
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

// `kept` against what `git rebase --skip` of the real Git does. Each case changes the repository at an Edit stop of the first of three commits to one file.
describe("Skip at an Edit stop (data-model §7 `kept`)", () => {
  const amend = (repo: string) => gitText(repo, ["commit", "-q", "--amend", "-m", "x split"]);
  const cases: [name: string, change: (repo: string, z: string) => void, kind: string, kept: boolean, after: string[]][] = [
    ["an unchanged HEAD keeps the commit", () => {}, "edit", true, ["x"]],
    ["a split by reset HEAD^ loses the commit", (repo) => void gitText(repo, ["reset", "-q", "HEAD^"]), "edit", false, []],
    ["a conflict of the user keeps the commit", (repo, z) => void git(repo, ["cherry-pick", "-n", z], { allowExit: [1] }), "conflict", true, ["x"]],
    ["an amended HEAD with a conflict of the user gives no promise", (repo, z) => (amend(repo), void git(repo, ["cherry-pick", "-n", z], { allowExit: [1] })), "conflict", false, ["x split"]],
  ];
  for (const [name, change, kind, kept, after] of cases)
    caseTest(TASK, name, SHELL, () =>
      withService({ name: "f023-kept" }, async (service) => {
        const t = twin("kept", ["x", "y", "z"].map((text) => ({ file: "f.txt", text: `${text}\n`, message: `${text}\n` })));
        const [x, y, z] = t.ids as [string, string, string];
        await startRebase(service, t.app, t.base, [{ oid: x, action: "edit" }, { oid: y, action: "drop" }, { oid: z, action: "drop" }]);
        change(t.app, z);
        const facts = await rebaseOf(service, t.app);
        expect({ kind: facts?.kind, stopped: facts?.stopped?.oid, kept: facts?.kept }).toEqual({ kind, stopped: x, kept });
        const r = await target(service, t.app);
        expect((await service.response(sendSync(service, r, (await reviewed(service, r, { action: "skip" })).syncReviewToken))).state).toBe("succeeded");
        expect(gitText(t.app, ["log", "--format=%s", `${t.base}..HEAD`]).trim().split("\n").filter(Boolean)).toEqual(after);
      }),
      TIMEOUT_MS,
    );

  caseTest(TASK, "a conflict that Git made at an Edit row has no kept fact, and Skip loses the commit", SHELL, () =>
    withService({ name: "f023-kept-pick" }, async (service) => {
      const t = twin("kept-pick", ["x", "y"].map((text) => ({ file: "f.txt", text: `${text}\n`, message: `${text}\n` })));
      const [x, y] = t.ids as [string, string];
      await startRebase(service, t.app, t.base, [{ oid: x, action: "drop" }, { oid: y, action: "edit" }]);
      const facts = await rebaseOf(service, t.app);
      expect({ kind: facts?.kind, has: facts !== undefined && "kept" in facts }).toEqual({ kind: "conflict", has: false });
      const r = await target(service, t.app);
      await service.response(sendSync(service, r, (await reviewed(service, r, { action: "skip" })).syncReviewToken));
      expect(gitText(t.app, ["log", "--format=%s", `${t.base}..HEAD`]).trim()).toBe("");
    }),
    TIMEOUT_MS,
  );
});

type Stop = { outcome: string; outputTail?: string; rebase: { kind: string; stopped: { oid: string; title: string } | null; step: { n: number; m: number } | null; own: boolean; planPresent: boolean; kept?: boolean; branch?: string } };
const stopOf = (started: Awaited<ReturnType<typeof startRebase>>) => started.run?.result as Stop;
const rebaseDir = (repo: string) => gitText(repo, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-merge"]).trim();
const XY = [{ file: "f.txt", text: "x\n", message: "x\n" }, { file: "f.txt", text: "y\n", message: "y\n" }];

// The `rebase` object of a fresh `readWorkspace` (contract Δ2, data-model §7).
const rebaseOf = async (service: Service, repo: string) => ((await readOk(service, (await service.register(repo)).repositoryId)) as { rebase?: Stop["rebase"] }).rebase;

// GNU gettext "The Format of GNU MO Files": Git reads `<GIT_TEXTDOMAINDIR>/de/LC_MESSAGES/git.mo` (Git `gettext.c`). Git for Windows ships no catalog.
// The format needs the message IDs in byte order.
const GERMAN: [string, string][] = [
  ["", "Content-Type: text/plain; charset=UTF-8\n"],
  ["Could not apply %s... %.*s", "Konnte %s... %.*s nicht anwenden"],
  ["Stopped at %s...  %.*s\n", "Angehalten bei %s... %.*s\n"],
  ["The following untracked working tree files would be overwritten by merge:\n%%sPlease move or remove them before you merge.", "Die folgenden unversionierten Dateien würden durch den Merge überschrieben werden:\n%%sBitte verschieben oder entfernen Sie sie."],
  ["could not apply %s... %s", "konnte %s... %s nicht anwenden"],
];
function germanEnv(): Record<string, string> {
  const folder = fixtureDir("f023-german");
  const header = 28 + 16 * GERMAN.length;
  const head = new Uint32Array(header / 4);
  head.set([0x950412de, 0, GERMAN.length, 28, 28 + 8 * GERMAN.length, 0, header]);
  const texts: Buffer[] = [];
  let at = header;
  for (const side of [0, 1] as const)
    for (const [i, entry] of GERMAN.entries()) {
      const bytes = Buffer.from(`${entry[side]}\0`);
      head.set([bytes.length - 1, at], 7 + 2 * (side * GERMAN.length + i));
      texts.push(bytes);
      at += bytes.length;
    }
  mkdirSync(join(folder, "de", "LC_MESSAGES"), { recursive: true });
  writeFileSync(join(folder, "de", "LC_MESSAGES", "git.mo"), Buffer.concat([Buffer.from(head.buffer), ...texts]));
  return serviceEnv({ GIT_TEXTDOMAINDIR: folder, LANGUAGE: "de", LANG: "de_DE.UTF-8", LC_ALL: "de_DE.UTF-8" });
}

// SC-004: the kinds of the same fixtures under a German Git locale. The output tail proves that Git printed German.
for (const german of [false, true]) {
  const locale = german ? "German Git locale: " : "";
  const options = (name: string) => ({ name: german ? `${name}-de` : name, ...(german ? { environment: germanEnv() } : {}) });
  const tailHas = (stop: Stop, english: string, translated: string) =>
    expect({ english: stop.outputTail?.includes(english), translated: stop.outputTail?.includes(translated) }).toEqual({ english: !german, translated: german });

  describe(`${locale}interactive-rebase stop kinds (plan.md D8 kind table)`, () => {
    caseTest(TASK, `${locale}a conflict at a Pick, a Reword, and a Squash gives kind conflict with the stopped commit, and an Edit stop gives kind edit; readWorkspace gives the same facts`, SHELL, () =>
      withService(options("f023-conflicts"), async (service) => {
        const p = twin("conflict-pick", XY);
        const [px, py] = p.ids as [string, string];
        const pick = stopOf(await startRebase(service, p.app, p.base, [{ oid: px, action: "drop" }, { oid: py, action: "pick" }]));
        expect({ outcome: pick.outcome, kind: pick.rebase.kind, stopped: pick.rebase.stopped }).toEqual({ outcome: "stopped", kind: "conflict", stopped: { oid: py, title: "y" } });
        tailHas(pick, "error: could not apply ", " nicht anwenden");
        expect(await rebaseOf(service, p.app)).toEqual(pick.rebase);

        const r = twin("conflict-reword", XY);
        const [rx, ry] = r.ids as [string, string];
        const reword = stopOf(await startRebase(service, r.app, r.base, [{ oid: rx, action: "drop" }, { oid: ry, action: "reword" }], [{ oid: ry, text: "Y\n" }]));
        expect({ outcome: reword.outcome, kind: reword.rebase.kind, stopped: reword.rebase.stopped }).toEqual({ outcome: "stopped", kind: "conflict", stopped: { oid: ry, title: "y" } });
        expect(await rebaseOf(service, r.app)).toEqual(reword.rebase);

        const q = twin("conflict-squash", [{ file: "a.txt", text: "a\n", message: "a\n" }, ...XY]);
        const [qa, qx, qy] = q.ids as [string, string, string];
        const squash = stopOf(await startRebase(service, q.app, q.base, [{ oid: qa, action: "pick" }, { oid: qx, action: "drop" }, { oid: qy, action: "squash" }], [{ oid: qy, text: "A and Y\n" }]));
        expect({ outcome: squash.outcome, kind: squash.rebase.kind, stopped: squash.rebase.stopped }).toEqual({ outcome: "stopped", kind: "conflict", stopped: { oid: qy, title: "y" } });
        expect(await rebaseOf(service, q.app)).toEqual(squash.rebase);

        const d = twin("kind-edit", THREE);
        const [da, db, dc] = d.ids as [string, string, string];
        const edit = stopOf(await startRebase(service, d.app, d.base, [{ oid: da, action: "pick" }, { oid: db, action: "edit" }, { oid: dc, action: "pick" }]));
        expect(edit.rebase).toEqual({ kind: "edit", stopped: { oid: db, title: "b" }, step: { n: 2, m: 3 }, own: true, planPresent: true, kept: true, branch: "refs/heads/main" });
        tailHas(edit, "Stopped at ", "Angehalten bei ");
        expect(await rebaseOf(service, d.app)).toEqual(edit.rebase);
      }),
      TIMEOUT_MS,
    );

    caseTest(TASK, `${locale}Stopped stops: a commit that becomes empty, a failing commit-msg hook at a Reword, and an untracked file in the way at an Edit row`, SHELL, () =>
      withService(options("f023-stopped"), async (service) => {
        // `--empty=stop`: c makes the change that a already made, so its pick is empty.
        const e = twin("stopped-empty", [{ file: "f.txt", text: "x\n", message: "a\n" }, { file: "f.txt", text: "y\n", message: "b\n" }, { file: "f.txt", text: "x\n", message: "c\n" }]);
        const [ea, eb, ec] = e.ids as [string, string, string];
        const empty = stopOf(await startRebase(service, e.app, e.base, [{ oid: ea, action: "pick" }, { oid: ec, action: "pick" }, { oid: eb, action: "drop" }]));
        expect({ outcome: empty.outcome, kind: empty.rebase.kind }).toEqual({ outcome: "stopped", kind: "stopped" });
        expect(await rebaseOf(service, e.app)).toEqual(empty.rebase);

        const h = twin("stopped-hook", THREE);
        putHook(h.app, "commit-msg", "exit 1\n");
        const [ha, hb, hc] = h.ids as [string, string, string];
        const hook = stopOf(await startRebase(service, h.app, h.base, [{ oid: hb, action: "reword" }, { oid: ha, action: "pick" }, { oid: hc, action: "pick" }], [{ oid: hb, text: "B\n" }]));
        expect({ outcome: hook.outcome, kind: hook.rebase.kind }).toEqual({ outcome: "stopped", kind: "stopped" });
        tailHas(hook, "Could not apply ", "Konnte ");
        expect(await rebaseOf(service, h.app)).toEqual(hook.rebase);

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
        tailHas(untracked, "untracked working tree files", "unversionierten Dateien");
        expect(await rebaseOf(service, u.app)).toEqual(untracked.rebase);
        expect(readFileSync(join(u.app, "n.txt"), "utf8")).toBe("mine\n");
      }),
      TIMEOUT_MS,
    );
  });
}

describe("interactive-rebase step facts (plan.md D8)", () => {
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

describe("readWorkspace rebase facts (contract Δ2, data-model §7)", () => {
  const FULL = { refresh: false, check: "full" } as const;
  const CHANGES = { refresh: false, check: "changes" } as const;

  // Watcher hints are off, so only the stat tuple can show an outside change of the state files.
  caseTest(TASK, "a check \"changes\" read keeps the facts of a stop, and a change of a rebase-merge file or of REBASE_HEAD shows after the next one; a removed plan shows after the next full read; Abort removes the object", SHELL, () =>
    withService({ name: "f023-facts", watchHints: false }, async (service) => {
      const t = twin("facts", THREE);
      const [a, b, c] = t.ids as [string, string, string];
      const facts = stopOf(await startRebase(service, t.app, t.base, [{ oid: a, action: "pick" }, { oid: b, action: "edit" }, { oid: c, action: "pick" }])).rebase;
      const { repositoryId } = await service.register(t.app);
      const read = async (payload: typeof FULL | typeof CHANGES) => {
        const { operationState, readKind, rebase } = (await service.readWorkspace(repositoryId, payload)).result as unknown as { operationState: string; readKind: string; rebase?: Stop["rebase"] };
        return { operationState, readKind, rebase };
      };
      const settle = async () => {
        await read(FULL);
        await read(CHANGES);
        return read(CHANGES);
      };
      expect(await settle()).toEqual({ operationState: "rebasing", readKind: "retained", rebase: facts });

      const dir = rebaseDir(t.app);
      const at = (name: string) => (name.endsWith("HEAD") ? join(t.app, ".git", name) : join(dir, name));
      const changes: [string, string | null, Partial<Stop["rebase"]>][] = [
        ["msgnum", "two\n", { step: null }],
        ["end", "1\n", { step: null }],
        ["amend", null, { kind: "stopped", kept: undefined }],
        ["done", `pick ${a} # a\npick ${b} # b\n`, { kind: "stopped", kept: undefined }],
        ["HEAD", `${a}\n`, { kept: false }],
        ["arbareto-plan", null, { own: false, planPresent: false }],
        ["git-rebase-todo", "", {}],
        ["head-name", "detached HEAD\n", { branch: undefined }],
        ["REBASE_HEAD", null, { stopped: null }],
        ["REBASE_HEAD", `${a}\n`, { stopped: { oid: a, title: "a" } }],
      ];
      for (const [name, text, expected] of changes) {
        const before = readFileSync(at(name));
        if (text === null) rmSync(at(name));
        else writeFileSync(at(name), text);
        expect({ name, ...(await read(CHANGES)) }).toEqual({ name, operationState: "rebasing", readKind: "full", rebase: { ...facts, ...expected } });
        writeFileSync(at(name), before);
        expect({ name, ...(await settle()) }).toEqual({ name, operationState: "rebasing", readKind: "retained", rebase: facts });
      }

      // An equal `REBASE_HEAD` file needs no Git process for the stopped commit.
      const from = service.runner.calls.length;
      expect((await read(FULL)).rebase).toEqual(facts);
      expect(service.runner.calls.slice(from).filter((call) => call.arguments.includes("REBASE_HEAD") || call.arguments.includes("--batch-command")).map((call) => call.arguments)).toEqual([]);

      // An unreadable file is no fact, so the object is absent and the state stays. Each poll reads in full until the fact is back.
      for (const name of ["amend", "arbareto-plan", "REBASE_HEAD"]) {
        const before = readFileSync(at(name));
        rmSync(at(name));
        // git-show-ref(1) `--exists` gives status 2 for a folder, so a broken value makes the `REBASE_HEAD` read fail.
        if (name === "REBASE_HEAD") writeFileSync(at(name), "broken\n");
        else mkdirSync(at(name));
        for (const payload of [FULL, CHANGES, CHANGES]) expect({ name, ...(await read(payload)) }).toEqual({ name, operationState: "rebasing", readKind: "full", rebase: undefined });
        rmSync(at(name), { recursive: true });
        writeFileSync(at(name), before);
        expect({ name, ...(await settle()) }).toEqual({ name, operationState: "rebasing", readKind: "retained", rebase: facts });
      }

      // An unreadable file behind an optional fact keeps the object with its default. Each poll still reads in full until the file is back.
      const meta = join(service.runner.rebasePlans, readdirSync(service.runner.rebasePlans)[0]!, "meta.json");
      for (const [path, expected] of [
        [at("msgnum"), { step: null }],
        [at("end"), { step: null }],
        [meta, { planPresent: false }],
        [at("head-name"), { branch: undefined }],
      ] as const) {
        const before = readFileSync(path);
        rmSync(path);
        mkdirSync(path);
        const reads = [];
        for (const payload of [FULL, CHANGES, CHANGES]) reads.push(await read(payload));
        expect({ path, reads }).toEqual({ path, reads: Array.from({ length: 3 }, () => ({ operationState: "rebasing", readKind: "full", rebase: { ...facts, ...expected } })) });
        rmSync(path, { recursive: true });
        writeFileSync(path, before);
        expect({ path, ...(await settle()) }).toEqual({ path, operationState: "rebasing", readKind: "retained", rebase: facts });
      }

      for (const name of readdirSync(service.runner.rebasePlans)) rmSync(join(service.runner.rebasePlans, name), { recursive: true });
      expect((await read(FULL)).rebase).toEqual({ ...facts, planPresent: false });

      const r = await target(service, t.app);
      expect((await service.response(sendSync(service, r, (await reviewed(service, r, { action: "abort" })).syncReviewToken))).state).toBe("succeeded");
      expect(await read(FULL)).toEqual({ operationState: "normal", readKind: "full", rebase: undefined });
    }),
    TIMEOUT_MS,
  );

  // git-rebase(1), git-merge(1), git-cherry-pick(1): `--quit` removes the state files and keeps HEAD, the index, and the working files.
  caseTest(TASK, "without watcher hints, an outside --quit of a rebase, a merge, or a cherry-pick shows after the next check \"changes\" read", SHELL, () =>
    withService({ name: "f023-quit", watchHints: false }, async (service) => {
      const after: unknown[] = [];
      for (const [state, start, quit] of [
        ["rebasing", ["rebase", "--apply", "other"], ["rebase", "--quit"]],
        ["merging", ["merge", "other"], ["merge", "--quit"]],
        ["cherry-picking", ["cherry-pick", "other"], ["cherry-pick", "--quit"]],
      ] as const) {
        const { app, base } = twin("quit", XY.slice(0, 1));
        git(app, ["checkout", "-q", "-b", "other", base]);
        writeFileSync(join(app, "f.txt"), "other\n");
        git(app, ["add", "--", "f.txt"]);
        git(app, ["commit", "-q", "--no-verify", "-m", "other"]);
        git(app, ["checkout", "-q", "main"]);
        git(app, [...start], { allowExit: [1] });
        git(app, ["add", "--", "f.txt"]);
        const { repositoryId } = await service.register(app);
        const read = async (check: "full" | "changes") => {
          const { operationState, readKind } = (await service.readWorkspace(repositoryId, { refresh: false, check })).result as unknown as { operationState: string; readKind: string };
          return { operationState, readKind };
        };
        for (const check of ["full", "changes"] as const) await read(check);
        expect(await read("changes")).toEqual({ operationState: state, readKind: "retained" });
        git(app, [...quit]);
        after.push({ state, ...(await read("changes")) });
      }
      expect(after).toEqual(["rebasing", "merging", "cherry-picking"].map((state) => ({ state, operationState: "normal", readKind: "full" })));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a foreign rebase of the merge backend and of the apply backend gives own false and no plan", SHELL, () =>
    withService({ name: "f023-facts-foreign" }, async (service) => {
      const t = twin("facts-foreign", THREE);
      const [a, b, c] = t.ids as [string, string, string];
      ownRebase(t.own, t.base, [{ oid: a, action: "pick" }, { oid: b, action: "edit" }, { oid: c, action: "pick" }]);
      expect(await rebaseOf(service, t.own)).toEqual({ kind: "edit", stopped: { oid: b, title: "b" }, step: { n: 2, m: 3 }, own: false, planPresent: false, kept: true, branch: "refs/heads/main" });

      // git-rebase(1) `--apply` keeps its state in `rebase-apply`, which has none of the D8 step files.
      const x = twin("facts-apply", XY.slice(0, 1));
      git(x.own, ["checkout", "-q", "-b", "other", x.base]);
      writeFileSync(join(x.own, "f.txt"), "other\n");
      git(x.own, ["add", "--", "f.txt"]);
      git(x.own, ["commit", "-q", "--no-verify", "-m", "other"]);
      git(x.own, ["checkout", "-q", "main"]);
      git(x.own, ["rebase", "--apply", "other"], { allowExit: [1] });
      expect(await rebaseOf(service, x.own)).toEqual({ kind: "conflict", stopped: { oid: x.ids[0]!, title: "x" }, step: null, own: false, planPresent: false, branch: "refs/heads/main" });
    }),
    TIMEOUT_MS,
  );

  // UX14: `branch` comes from `head-name`. "changes" reads show that no retained read keeps the name of an older rebase.
  caseTest(TASK, "branch names the branch of both backends, also in a linked worktree and after a new rebase of another branch with the same step", SHELL, () =>
    withService({ name: "f023-branch", watchHints: false }, async (service) => {
      const t = twin("branch", XY.slice(0, 1));
      const own = t.own;
      git(own, ["checkout", "-q", "-b", "onto", t.base]);
      writeFileSync(join(own, "f.txt"), "onto\n");
      git(own, ["add", "--", "f.txt"]);
      git(own, ["commit", "-q", "--no-verify", "-m", "onto"]);
      git(own, ["branch", "topic/a", "main"]);
      const linked = join(own, "..", "linked");
      git(own, ["worktree", "add", "-q", "--detach", linked, "main"]);
      for (const repo of [own, linked]) {
        const { repositoryId } = await service.register(repo);
        const branchAt = async (payload: typeof FULL | typeof CHANGES) => {
          const { operationState, rebase } = (await service.readWorkspace(repositoryId, payload)).result as unknown as { operationState: string; rebase?: Stop["rebase"] };
          return { operationState, present: rebase !== undefined, branch: rebase?.branch };
        };
        for (const backend of ["--merge", "--apply"]) {
          await branchAt(FULL);
          for (const name of repo === own ? ["main", "topic/a"] : ["topic/a", "main"]) {
            git(repo, ["checkout", "-q", name]);
            git(repo, ["rebase", backend, "onto"], { allowExit: [1] });
            expect({ backend, ...(await branchAt(CHANGES)) }).toEqual({ backend, operationState: "rebasing", present: true, branch: `refs/heads/${name}` });
            await branchAt(CHANGES);
            git(repo, ["rebase", "--abort"]);
          }
          git(repo, ["checkout", "-q", "--detach", "main"]);
          git(repo, ["rebase", backend, "onto"], { allowExit: [1] });
          expect({ backend, ...(await branchAt(CHANGES)) }).toEqual({ backend, operationState: "rebasing", present: true, branch: undefined });
          git(repo, ["rebase", "--abort"]);
        }
      }
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a missing, oversized, or invalid head-name leaves branch out and keeps the other facts", SHELL, () =>
    withService({ name: "f023-head-name" }, async (service) => {
      const t = twin("head-name", THREE);
      ownRebase(t.own, t.base, [{ oid: t.ids[0]!, action: "pick" }, { oid: t.ids[1]!, action: "edit" }, { oid: t.ids[2]!, action: "pick" }]);
      const { branch, ...others } = (await rebaseOf(service, t.own))!;
      expect(branch).toBe("refs/heads/main");
      const file = join(rebaseDir(t.own), "head-name");
      rmSync(file);
      expect(await rebaseOf(service, t.own)).toEqual(others);
      writeFileSync(file, "refs/heads/тема/ü\n");
      expect(await rebaseOf(service, t.own)).toEqual({ ...others, branch: "refs/heads/тема/ü" });
      const invalid = ["", "detached HEAD\n", "refs/heads/main", "refs/heads/\n", "refs/remotes/origin/main\n", "refs/heads/a..b\n", "refs/heads/a\nb\n", Buffer.from("refs/heads/\xff\n", "latin1"), `refs/heads/${"a".repeat(1024)}\n`];
      for (const content of invalid) {
        writeFileSync(file, content);
        expect(await rebaseOf(service, t.own)).toEqual(others);
      }
    }),
    TIMEOUT_MS,
  );
});
