// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T029: fixup and squash commits (FR-013 to FR-016, plan.md D2 and D3, research.md R12), and `readFixupTarget` (contract Δ7).
// The oracle is Git's own `commit --fixup` and `--squash`, then `rebase --autosquash`, on a copy. The service side runs the 004 rebase with Autosquash. Control mutation: skip the run-time ancestor check.

import { describe, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AUTHOR, buildRepo, commit, commitRuns, count, oid, oracle, printOrigins, read, review, reviewOk, SHELL } from "./commit-options-harness";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { put } from "./fixtures";
import { approve, barrier, commitFacts, copyRepo, git, gitText, outcome, putHook, readOk, shQuote, SUCCEEDED, TIMEOUT_MS, until, withService } from "./hunk-harness";
import { caseTest, type Service } from "./service-harness";

printOrigins();
useFixtureRoot();

const TASK = "T029";
const facts = (f: ReturnType<typeof commitFacts>) => ({ tree: f.tree, parents: f.parents, author: f.author, committer: f.committer, body: f.body });
const target = (kind: "fixup" | "squash", at: string) => ({ options: { fixup: { kind, oid: at } } });

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// The commit deadline also ends the run, and the response is then the same. Only its exit names a deadline.
const commitEnds = (service: Service) => commitRuns(service).map((c) => ({ exitCode: c.exit?.exitCode, deadline: c.exit?.deadline }));
const CANCEL_END = [{ exitCode: null, deadline: undefined }];

async function contained(service: Service, repositoryId: string, at: string) {
  const ws = await readOk(service, repositoryId);
  return read<{ contained: boolean }>(service, "readFixupTarget", repositoryId, ws.generation, { oid: at });
}

describe("fixup and squash commits (FR-013 to FR-016)", () => {
  caseTest(TASK, "a fixup equals Git's own commit --no-edit --fixup on a copy, with and without sign-off and author, and gets no standard input", SHELL, () =>
    withService({ name: "t029-fixup" }, async (service) => {
      for (const [tag, extra, args] of [
        ["plain", {}, []],
        ["options", { signoff: true, author: AUTHOR }, ["--signoff", `--author=${AUTHOR.name} <${AUTHOR.email}>`]],
      ] as const) {
        const repo = buildRepo(`t029-fixup-${tag}`);
        const at = oid(repo, "HEAD");
        const want = oracle(repo, `t029-fixup-${tag}-oracle`, ["--no-edit", `--fixup=${at}`, ...args]);
        const { repositoryId } = await service.register(repo);
        const payload = { options: { ...extra, fixup: { kind: "fixup", oid: at } } };
        const from = service.runner.calls.length;
        const r = await reviewOk(service, repositoryId, payload);
        expect(outcome(await commit(service, repositoryId, r, "", payload))).toEqual(SUCCEEDED);
        expect({ tag, facts: facts(commitFacts(repo)) }).toEqual({ tag, facts: facts(want) });
        const runs = commitRuns(service, from);
        expect({ tag, runs: runs.length, input: runs[0]?.input, file: runs[0]?.arguments.includes("--file=-") }).toEqual({ tag, runs: 1, input: undefined, file: false });
      }
    }), TIMEOUT_MS);

  caseTest(TASK, "a squash with an empty and with a non-empty text equals Git's own commit --squash --file=-, with and without sign-off and author", SHELL, () =>
    withService({ name: "t029-squash" }, async (service) => {
      for (const message of ["", "extra text\n"]) {
        for (const [tag, extra, args] of [
          ["plain", {}, []],
          ["options", { signoff: true, author: AUTHOR }, ["--signoff", `--author=${AUTHOR.name} <${AUTHOR.email}>`]],
        ] as const) {
          const repo = buildRepo(`t029-squash-${tag}-${message.length}`);
          const at = oid(repo, "HEAD");
          const want = oracle(repo, `t029-squash-${tag}-${message.length}-oracle`, [`--squash=${at}`, "--file=-", ...args], message);
          const { repositoryId } = await service.register(repo);
          const payload = { options: { ...extra, fixup: { kind: "squash", oid: at } } };
          const r = await reviewOk(service, repositoryId, payload);
          expect({ tag, message, ...outcome(await commit(service, repositoryId, r, message, payload)) }).toEqual({ tag, message, ...SUCCEEDED });
          expect({ tag, message, facts: facts(commitFacts(repo)) }).toEqual({ tag, message, facts: facts(want) });
        }
      }
    }), TIMEOUT_MS);

  caseTest(TASK, "a root target and a merge target work as in Git", SHELL, () =>
    withService({ name: "t029-targets" }, async (service) => {
      const repo = buildRepo("t029-targets", false);
      git(repo, ["switch", "-q", "-c", "side", "HEAD~1"]);
      put(repo, "b.txt", "side\n");
      git(repo, ["add", "--", "b.txt"]);
      git(repo, ["commit", "-q", "--no-verify", "-m", "side"]);
      git(repo, ["switch", "-q", "main"]);
      git(repo, ["merge", "-q", "--no-ff", "--no-verify", "-m", "merge side", "side"]);
      put(repo, "a.txt", "four\n");
      git(repo, ["add", "--", "a.txt"]);
      const { repositoryId } = await service.register(repo);
      for (const [tag, at] of [["root", oid(repo, "HEAD~1~1")], ["merge", oid(repo, "HEAD")]] as const) {
        const want = oracle(repo, `t029-targets-${tag}-oracle`, ["--no-edit", `--fixup=${at}`]);
        const r = await reviewOk(service, repositoryId, target("fixup", at));
        expect(outcome(await commit(service, repositoryId, r, "", target("fixup", at)))).toEqual(SUCCEEDED);
        expect({ tag, body: commitFacts(repo).body, tree: commitFacts(repo).tree }).toEqual({ tag, body: want.body, tree: want.tree });
        // The next case needs a staged change again.
        put(repo, "a.txt", `${tag}\n`);
        git(repo, ["add", "--", "a.txt"]);
      }
    }), TIMEOUT_MS);

  caseTest(TASK, "readFixupTarget gives contained true and false; another exit gives GIT_FAILED; the review refuses a target outside HEAD with FIXUP_NOT_CONTAINED", SHELL, () =>
    withService({ name: "t029-contained" }, async (service) => {
      const repo = buildRepo("t029-contained");
      const tree = oid(repo, "HEAD^{tree}");
      const other = gitText(repo, ["commit-tree", "-m", "elsewhere", tree]).trim();
      const blob = oid(repo, "HEAD:a.txt");
      const { repositoryId } = await service.register(repo);
      expect((await contained(service, repositoryId, oid(repo, "HEAD~1"))).result).toEqual({ contained: true });
      expect((await contained(service, repositoryId, other)).result).toEqual({ contained: false });
      expect(outcome(await contained(service, repositoryId, blob))).toEqual({ state: "failed", code: "GIT_FAILED" });
      const r = await review(service, repositoryId, target("fixup", other));
      expect({ ...outcome(r.response), token: r.token }).toEqual({ state: "failed", code: "FIXUP_NOT_CONTAINED", token: undefined });
    }), TIMEOUT_MS);

  caseTest(TASK, "FR-016: a failed ancestor check at the run gives STALE_REVIEW and zero new commits (test seam: the run check gets exit 1)", SHELL, () =>
    withService({ name: "t029-stale" }, async (service) => {
      const repo = buildRepo("t029-stale");
      const at = oid(repo, "HEAD~1");
      const before = count(repo);
      const { repositoryId } = await service.register(repo);
      const r = await reviewOk(service, repositoryId, target("fixup", at));
      // git-merge-base(1): exit 1 is "not an ancestor". The review check already ran.
      service.runner.inject.exit = (call) => (call.arguments.includes("--is-ancestor") ? 1 : undefined);
      const response = await commit(service, repositoryId, r, "", target("fixup", at));
      expect(outcome(response)).toEqual({ state: "failed", code: "STALE_REVIEW" });
      expect({ commits: count(repo), runs: commitRuns(service).length }).toEqual({ commits: before, runs: 0 });
    }), TIMEOUT_MS);

  caseTest(TASK, "FR-016: a HEAD that moves off the target after the preflight reads gives STALE_REVIEW and zero new commits (test seam: the run check waits)", SHELL, () =>
    withService({ name: "t029-moved" }, async (service) => {
      const repo = buildRepo("t029-moved");
      const [at, parent] = [oid(repo, "HEAD"), oid(repo, "HEAD~1")];
      const { repositoryId } = await service.register(repo);
      const r = await reviewOk(service, repositoryId, target("fixup", at));
      const from = service.runner.calls.length;
      const isCheck = (call: { arguments: readonly string[] }) => call.arguments.includes("--is-ancestor");
      const release = service.runner.holdStart(isCheck);
      const pending = commit(service, repositoryId, r, "", target("fixup", at));
      try {
        await until(() => service.runner.calls.slice(from).some(isCheck), "held run check");
        git(repo, ["update-ref", "refs/heads/main", parent, at]);
      } finally {
        release();
      }
      expect(outcome(await pending)).toEqual({ state: "failed", code: "STALE_REVIEW" });
      expect({ head: oid(repo, "HEAD"), runs: commitRuns(service).length }).toEqual({ head: parent, runs: 0 });
    }), TIMEOUT_MS);

  caseTest(TASK, "Cancel during a fixup run ends the process tree, and the 001 reconcile reports no new commit", SHELL, () =>
    withService({ name: "t029-cancel" }, async (service) => {
      const repo = buildRepo("t029-cancel");
      const at = oid(repo, "HEAD~1");
      const before = oid(repo, "HEAD");
      const gate = barrier(fixtureDir("t029-cancel"), "t029-pre-commit");
      putHook(repo, "pre-commit", gate.body);
      const { repositoryId } = await service.register(repo);
      await approve(service, repositoryId);
      const r = await reviewOk(service, repositoryId, target("fixup", at));
      const requestId = service.send("commit", { reviewToken: r.token, message: "", confirmFullScope: true, ...target("fixup", at) }, { repositoryId, repositoryGeneration: r.read.generation });
      const operationId = await service.operationId(requestId);
      await gate.reached();
      await service.cancel(operationId);
      gate.release();
      const response = await service.response(requestId);
      expect(outcome(response)).toEqual({ state: "canceled", code: "CANCELED" });
      expect(commitEnds(service)).toEqual(CANCEL_END);
      expect(oid(repo, "HEAD")).toBe(before);
    }), TIMEOUT_MS);

  caseTest(TASK, "Cancel after Git created the fixup commit ends the hook process, and the 001 reconcile reports that commit", SHELL, () =>
    withService({ name: "t029-cancel-late" }, async (service) => {
      const repo = buildRepo("t029-cancel-late");
      const at = oid(repo, "HEAD~1");
      const before = oid(repo, "HEAD");
      const dir = fixtureDir("t029-cancel-late");
      const pidFile = join(dir, "hook.pid");
      const gate = barrier(dir, "t029-post-commit");
      // MSYS gives the Windows PID in `/proc/<pid>/winpid`. Other systems have no such file.
      putHook(repo, "post-commit", `{ cat "/proc/$$/winpid" 2>/dev/null || echo $$; } > ${shQuote(pidFile)}\n${gate.body}`);
      const { repositoryId } = await service.register(repo);
      await approve(service, repositoryId);
      const r = await reviewOk(service, repositoryId, target("fixup", at));
      const requestId = service.send("commit", { reviewToken: r.token, message: "", confirmFullScope: true, ...target("fixup", at) }, { repositoryId, repositoryGeneration: r.read.generation });
      try {
        const operationId = await service.operationId(requestId);
        await gate.reached();
        await service.cancel(operationId);
        const response = await service.response<{ commitOid?: string }>(requestId);
        const head = oid(repo, "HEAD");
        expect({ ...outcome(response), commitOid: response.result?.commitOid }).toEqual({ ...SUCCEEDED, commitOid: head });
        expect(oid(repo, "HEAD~1")).toBe(before);
        // The gate is still closed, so only the Cancel can end the hook.
        const pid = Number(readFileSync(pidFile, "utf8").trim());
        await until(() => !alive(pid), "hook end");
        expect(commitEnds(service)).toEqual(CANCEL_END);
      } finally {
        gate.release();
      }
    }), TIMEOUT_MS);

  caseTest(TASK, "an unborn branch, a merge in progress, and an empty Staged list refuse the review", SHELL, () =>
    withService({ name: "t029-refuse" }, async (service) => {
      const busy = buildRepo("t029-busy", false);
      const at = oid(busy, "HEAD");
      git(busy, ["switch", "-q", "-c", "side", "HEAD~1"]);
      put(busy, "b.txt", "side\n");
      git(busy, ["add", "--", "b.txt"]);
      git(busy, ["commit", "-q", "--no-verify", "-m", "side"]);
      git(busy, ["switch", "-q", "main"]);
      git(busy, ["merge", "-q", "--no-ff", "--no-commit", "side"]);
      const b = await service.register(busy);
      expect(outcome((await review(service, b.repositoryId, target("fixup", at))).response)).toEqual({ state: "failed", code: "OPERATION_IN_PROGRESS" });

      const empty = buildRepo("t029-empty", false);
      const e = await service.register(empty);
      const r = await review(service, e.repositoryId, target("squash", oid(empty, "HEAD")));
      expect({ ...outcome(r.response), token: r.token }).toEqual({ ...SUCCEEDED, token: undefined });

      const unbornRepo = join(fixtureDir("t029-unborn"), "repo");
      git(fixtureDir("t029-unborn"), ["init", "-q", "-b", "main", unbornRepo]);
      put(unbornRepo, "a.txt", "x\n");
      git(unbornRepo, ["add", "--", "a.txt"]);
      const u = await service.register(unbornRepo);
      const ru = await review(service, u.repositoryId, target("fixup", at));
      expect({ ...outcome(ru.response), result: ru.response.result }).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "unborn" } });
    }), TIMEOUT_MS);

  caseTest(TASK, "the 004 rebase with Autosquash on the service fixup and squash commits equals Git's own rebase --autosquash on Git's own commits", SHELL, () =>
    withService({ name: "t029-autosquash" }, async (service) => {
      for (const [kind, message, own] of [
        ["fixup", "", (at: string) => ["--no-edit", `--fixup=${at}`]],
        ["squash", "extra text\n", (at: string) => [`--squash=${at}`, "--file=-"]],
      ] as const) {
        const repo = buildRepo(`t029-autosquash-${kind}`, false);
        git(repo, ["switch", "-q", "-c", "up", "HEAD~1"]);
        put(repo, "b.txt", "up\n");
        git(repo, ["add", "--", "b.txt"]);
        git(repo, ["commit", "-q", "--no-verify", "-m", "up"]);
        git(repo, ["switch", "-q", "main"]);
        put(repo, "a.txt", "three\n");
        git(repo, ["add", "--", "a.txt"]);
        const at = oid(repo, "HEAD");
        const copy = copyRepo(repo, `t029-autosquash-${kind}-oracle`);
        git(copy, ["commit", "-q", "--no-verify", ...own(at)], { input: Buffer.from(message) });
        // GIT_EDITOR=":" is the integrate policy of the service (sync-harness INTEGRATE_ENV).
        git(copy, ["rebase", "--no-autostash", "--autosquash", "up"], { env: { GIT_EDITOR: ":" } });
        const { repositoryId } = await service.register(repo);
        const r = await reviewOk(service, repositoryId, target(kind, at));
        expect({ kind, ...outcome(await commit(service, repositoryId, r, message, target(kind, at))) }).toEqual({ kind, ...SUCCEEDED });
        const ws = await readOk(service, repositoryId);
        const plan = await service.request<{ workbenchToken: string }>("reviewWorkbench", { action: "rebase", ref: "refs/heads/up", autostash: false, autosquash: true }, { repositoryId, repositoryGeneration: ws.generation });
        expect({ kind, ...outcome(plan) }).toEqual({ kind, ...SUCCEEDED });
        const run = await service.request("runWorkbench", { workbenchToken: plan.result!.workbenchToken, start: true }, { repositoryId });
        expect({ kind, ...outcome(run) }).toEqual({ kind, ...SUCCEEDED });
        const shape = (dir: string) => ({ kind, log: gitText(dir, ["log", "--format=%T%x00%an%x00%B%x00", "HEAD"]), count: count(dir) });
        expect(shape(repo)).toEqual(shape(copy));
        expect({ kind, count: count(repo) }).toEqual({ kind, count: 3 });
      }
    }), TIMEOUT_MS);
});
