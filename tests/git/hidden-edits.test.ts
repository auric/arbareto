// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// git-update-index(1) `--assume-unchanged`: `git status` hides an edit of such a file, but `reset --hard` and `stash push` overwrite the file.
// The oracle is the same Git command on a copy.

import { expect } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { approved, review, SHELL } from "./bisect-harness";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { copyRepo, git, gitText, outcome, readOk, SUCCEEDED, TIMEOUT_MS, withService } from "./hunk-harness";
import { caseTest, type Service } from "./service-harness";

for (const module of ["commit-actions", "stash", "switch"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "W74";
const MINE = "MY LOCAL CONFIG\n";
const local = (repo: string) => readFileSync(join(repo, "local.txt"), "utf8");

// `main` has two commits, and `side` is the first one. Each commit holds the same `local.txt` and `same.txt`, and both files have the assume-unchanged bit. Only `local.txt` has an edit.
function hidden(name: string, edit = true): string {
  const repo = fixtureDir(name);
  const put = (file: string, text: string) => writeFileSync(join(repo, file), text);
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "core.autocrlf", "false"]);
  for (const file of ["local.txt", "same.txt", "open.txt", "b.txt"]) put(file, "1\n");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "one"]);
  git(repo, ["branch", "side"]);
  put("b.txt", "2\n");
  git(repo, ["commit", "-q", "-a", "-m", "two"]);
  git(repo, ["update-index", "--assume-unchanged", "local.txt", "same.txt"]);
  if (edit) put("local.txt", MINE);
  return repo;
}

const reg = async (service: Service, repo: string) => {
  const r = await approved(service, repo);
  return { ...r, generation: (await readOk(service, r.repositoryId)).generation };
};
const ask = async (service: Service, repo: string, payload: object) => {
  const r = await reg(service, repo);
  const response = await review(service, r, payload);
  const result = response.result as { plan?: { trackedChanges?: number }; workbenchToken?: string } | undefined;
  const run = () => service.response(service.send("runWorkbench", { workbenchToken: result!.workbenchToken, start: true }, { repositoryId: r.repositoryId }));
  return { response, plan: result?.plan, run };
};
const REFUSED = { state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "index-flag", files: [{ path: Buffer.from("local.txt").toString("base64"), reason: "index-flag" }], more: 0 } };
const refusal = ({ response }: { response: { state: string; code?: string; result?: unknown } }): unknown => ({ state: response.state, code: response.code, result: response.result });
const PUSH = { action: "stash-push", message: null, includeUntracked: false, keepIndex: false, staged: false };

caseTest(TASK, "Reset (hard) counts the edit of an assume-unchanged file, which Git overwrites", SHELL, async () => {
  const repo = hidden("w74-hidden-reset");
  const copy = copyRepo(repo, "w74-hidden-reset-git");
  git(copy, ["reset", "-q", "--hard", "HEAD~1"]);
  expect(local(copy)).toBe("1\n");
  const target = gitText(repo, ["rev-parse", "HEAD~1"]).trim();
  await withService({ name: "w74-hidden-reset" }, async (service) => {
    for (const [mode, count] of [["soft", 0], ["mixed", 0], ["hard", 1]] as const) expect({ mode, count: (await ask(service, repo, { action: "reset", target, mode })).plan?.trackedChanges }).toEqual({ mode, count });
    const { run } = await ask(service, repo, { action: "reset", target, mode: "hard" });
    expect(outcome(await run())).toEqual(SUCCEEDED);
  });
}, TIMEOUT_MS);

// The count of each plan stays equal, so only the bound paths tell the new edit.
caseTest(TASK, "Reset (hard) and Switch with Discard refuse an edit of an assume-unchanged file that came after the review", SHELL, async () => {
  const repo = hidden("w74-hidden-late", false);
  const target = gitText(repo, ["rev-parse", "HEAD~1"]).trim();
  await withService({ name: "w74-hidden-late" }, async (service) => {
    writeFileSync(join(repo, "open.txt"), "edit\n");
    for (const payload of [{ action: "reset", target, mode: "hard" }, { action: "switch", target: { ref: "refs/heads/side" }, choice: "discard" }]) {
      writeFileSync(join(repo, "same.txt"), "2\n");
      writeFileSync(join(repo, "local.txt"), "1\n");
      const { plan, run } = await ask(service, repo, payload);
      expect(plan?.trackedChanges).toBe(2);
      writeFileSync(join(repo, "same.txt"), "1\n");
      writeFileSync(join(repo, "local.txt"), MINE);
      expect((await run()).code).toBe("STALE_REVIEW");
      expect(local(repo)).toBe(MINE);
    }
  });
}, TIMEOUT_MS);

caseTest(TASK, "Stash changes refuses while Git would lose the edit of an assume-unchanged file", SHELL, async () => {
  const repo = hidden("w74-hidden-stash");
  const lost = copyRepo(repo, "w74-hidden-stash-git");
  writeFileSync(join(lost, "open.txt"), "edit\n");
  git(lost, ["stash", "push", "-q"]);
  expect(local(lost)).toBe("1\n");
  expect(gitText(lost, ["stash", "show", "--name-only", "stash@{0}"])).toBe("open.txt\n");
  await withService({ name: "w74-hidden-stash" }, async (service) => {
    // `git stash push` writes nothing here, so the edit is safe.
    expect((await ask(service, repo, PUSH)).response.result).toMatchObject({ reason: "nothing-to-stash" });
    writeFileSync(join(repo, "new.txt"), "new\n");
    expect(refusal(await ask(service, repo, { ...PUSH, includeUntracked: true }))).toEqual(REFUSED);
    writeFileSync(join(repo, "open.txt"), "edit\n");
    expect(refusal(await ask(service, repo, PUSH))).toEqual(REFUSED);
    expect(refusal(await ask(service, repo, { ...PUSH, keepIndex: true }))).toEqual(REFUSED);
    // `--staged` runs no hard reset.
    git(repo, ["add", "open.txt"]);
    const { run } = await ask(service, repo, { ...PUSH, staged: true });
    expect(outcome(await run())).toEqual(SUCCEEDED);
    expect(local(repo)).toBe(MINE);
  });
}, TIMEOUT_MS);

caseTest(TASK, "Switch counts the edit of an assume-unchanged file for Discard, refuses Stash and reapply, and keeps it with Keep", SHELL, async () => {
  const repo = hidden("w74-hidden-switch");
  const to = (choice: string) => ({ action: "switch", target: { ref: "refs/heads/side" }, choice });
  await withService({ name: "w74-hidden-switch" }, async (service) => {
    // Without another change, `git stash push` resets nothing.
    for (const choice of ["stash", "discard"]) expect((await ask(service, repo, to(choice))).plan?.trackedChanges).toBe(0);
    writeFileSync(join(repo, "open.txt"), "edit\n");
    expect(refusal(await ask(service, repo, to("stash")))).toEqual(REFUSED);
    expect((await ask(service, repo, to("discard"))).plan?.trackedChanges).toBe(2);
    const { plan, run } = await ask(service, repo, to("keep"));
    expect(plan?.trackedChanges).toBe(1);
    expect(outcome(await run())).toEqual(SUCCEEDED);
    expect(local(repo)).toBe(MINE);
  });
}, TIMEOUT_MS);
