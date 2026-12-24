// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// builtin/rebase.c: Autostash stores the edits in `rebase-merge/autostash` before the `pre-rebase` hook runs and before Git writes `head-name`.
// A stop in between has no commit to continue, to skip, or to return to. Only `git rebase --quit` ends it, and it stores the edits as a stash entry.

import { expect } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { approved, review, SHELL } from "./bisect-harness";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { git, gitText, outcome, putHook, readOk, SUCCEEDED, TIMEOUT_MS, withService } from "./hunk-harness";
import { caseTest, type Service } from "./service-harness";
import { reviewSync, sendSync } from "./sync-harness";

for (const module of ["merge-rebase", "rebase-state", "sync-review", "sync-integrate"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "W74";
const MINE = "MY WORK\n";

// `topic` and `main` each have one own commit. The conflict variant writes the same file in both.
function diverged(name: string, conflict = false): string {
  const repo = fixtureDir(name);
  const commit = (file: string, text: string) => {
    writeFileSync(join(repo, file), text);
    git(repo, ["add", "-A"]);
    git(repo, ["commit", "-q", "-m", text]);
  };
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "core.autocrlf", "false"]);
  commit("a.txt", "a\n");
  git(repo, ["checkout", "-q", "-b", "topic"]);
  commit("t.txt", "topic\n");
  git(repo, ["checkout", "-q", "main"]);
  commit(conflict ? "t.txt" : "m.txt", "main\n");
  git(repo, ["checkout", "-q", "topic"]);
  writeFileSync(join(repo, "a.txt"), MINE);
  return repo;
}

const reg = async (service: Service, repo: string) => {
  const r = await approved(service, repo);
  return { ...r, generation: (await readOk(service, r.repositoryId)).generation };
};
const REBASE = { action: "rebase", ref: "refs/heads/main", autostash: true, autosquash: false };
const NONE = { state: "failed", code: "SYNC_UNAVAILABLE", result: { reason: "no-operation" } };
const answer = async (service: Service, repo: string, payload: object): Promise<unknown> => {
  const { state, code, result } = await reviewSync(service, await reg(service, repo), payload as never);
  return { state, code, result };
};

caseTest(TASK, "Cancel during the pre-rebase hook names the autostash, and the end of the rebase puts it into the stash list", SHELL, async () => {
  const repo = diverged("w74-autostash-cancel");
  putHook(repo, "pre-rebase", 'echo x > "$(git rev-parse --git-dir)/hook-ran"\nsleep 20\n');
  await withService({ name: "w74-autostash-cancel" }, async (service) => {
    const r = await reg(service, repo);
    const reviewed = await review(service, r, REBASE);
    const id = service.send("runWorkbench", { workbenchToken: reviewed.result!.workbenchToken, start: true }, { repositoryId: r.repositoryId });
    const operation = await service.operationId(id);
    for (let i = 0; i < 300 && !existsSync(join(repo, ".git", "hook-ran")); i++) await Bun.sleep(100);
    await service.cancel(operation);
    const ended = await service.response(id);
    // The fixture proof: the edits are in no working file and in no stash entry.
    expect(readdirSync(join(repo, ".git", "rebase-merge"))).toEqual(["autostash"]);
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("a\n");
    expect(gitText(repo, ["stash", "list"])).toBe("");
    const oid = readFileSync(join(repo, ".git", "rebase-merge", "autostash"), "utf8").trim();
    expect(gitText(repo, ["show", `${oid}:a.txt`])).toBe(MINE);

    expect({ ...outcome(ended), stash: (ended.result as { stash?: unknown }).stash }).toEqual({ state: "failed-with-effects", code: "FAILED_WITH_EFFECTS", stash: { oid } });
    expect(((await readOk(service, r.repositoryId)) as { rebase?: unknown }).rebase).toMatchObject({ kind: "stopped", autostash: oid });
    for (const action of ["abort", "continue", "skip"]) expect({ action, answer: await answer(service, repo, { action }) }).toEqual({ action, answer: NONE });

    const again = await reg(service, repo);
    const quit = await reviewSync(service, again, { action: "abort", quit: true } as never);
    expect((quit.result as { plan?: unknown }).plan).toMatchObject({ quit: true });
    const done = await service.response(sendSync(service, again, (quit.result as { syncReviewToken: string }).syncReviewToken));
    expect(outcome(done)).toEqual(SUCCEEDED);
    expect((await readOk(service, again.repositoryId)).operationState).toBe("normal");
    expect(gitText(repo, ["rev-parse", "stash@{0}"]).trim()).toBe(oid);
    git(repo, ["stash", "pop", "-q"]);
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe(MINE);
  });
}, TIMEOUT_MS);

caseTest(TASK, "A rebase that stopped at a conflict keeps Abort, and it has no end of its own", SHELL, async () => {
  const repo = diverged("w74-autostash-conflict", true);
  await withService({ name: "w74-autostash-conflict" }, async (service) => {
    const r = await reg(service, repo);
    const reviewed = await review(service, r, REBASE);
    const ended = await service.response(service.send("runWorkbench", { workbenchToken: reviewed.result!.workbenchToken, start: true }, { repositoryId: r.repositoryId }));
    expect(existsSync(join(repo, ".git", "rebase-merge", "autostash"))).toBe(true);
    expect((ended.result as { stash?: unknown }).stash).toBeNull();
    expect(((await readOk(service, r.repositoryId)) as { rebase?: unknown }).rebase).not.toHaveProperty("autostash");
    expect(await answer(service, repo, { action: "abort", quit: true })).toEqual(NONE);
    const again = await reg(service, repo);
    const abort = await reviewSync(service, again, { action: "abort" });
    expect(outcome(await service.response(sendSync(service, again, (abort.result as { syncReviewToken: string }).syncReviewToken)))).toEqual(SUCCEEDED);
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe(MINE);
  });
}, TIMEOUT_MS);
