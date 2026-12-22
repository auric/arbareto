// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// A branch or a tag can have the 40-hex name of a commit. `git checkout`, `git branch`, and `git worktree add -b` then take that ref in place of the object ID.
// Each case runs one service operation and reads the commit that Git reached.

import { expect } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { git, gitText, withService } from "./hunk-harness";
import { caseTest, type RegistrationResult, type Service } from "./service-harness";
import { approved, outcome, reviewed, run } from "./stash-harness";

printOrigin("../../src/git-service/workbench-commands.ts", import.meta.dir);
useFixtureRoot();

const TIMEOUT_MS = 120_000;
const NEW = "new-b";
type Case = { service: Service; r: RegistrationResult; repo: string; reviewed: string; stash: string };

/** `main` holds c1, c2, and c3. The stash starts at c2, and the reviewed commit is c2. The hex-named ref points at c3. */
function build(under: string, name: string) {
  const repo = fixtureDir(join(`hex-${name}-${under}`, "repo"));
  git(repo, ["init", "-q", "-b", "main"]);
  // With `always`, Git writes an upstream when the start is a local branch.
  for (const [key, value] of [["branch.autoSetupMerge", "always"], ["core.autocrlf", "false"]]) git(repo, ["config", key!, value!]);
  const write = (text: string) => writeFileSync(join(repo, "f.txt"), text);
  for (const n of [1, 2, 3]) {
    write(`c${n}\n`);
    git(repo, ["add", "f.txt"]);
    git(repo, ["commit", "-q", "-m", `c${n}`]);
    if (n !== 2) continue;
    write("stashed\n");
    git(repo, ["stash", "push", "-q"]);
  }
  const at = (rev: string) => gitText(repo, ["rev-parse", rev]).trim();
  const commit = at("main~1");
  git(repo, ["update-ref", `refs/${under}/${commit}`, "main"]);
  return { repo, reviewed: commit, stash: at("refs/stash") };
}

const read = (repo: string, args: string[]) => gitText(repo, args).trim();
const config = (repo: string) => read(repo, ["config", "--local", "--name-only", "--list"]);

function hexCase(name: string, body: (c: Case) => Promise<void>) {
  for (const under of ["heads", "tags"]) {
    caseTest("hex-named refs", `${name}: a refs/${under} name equal to the reviewed object ID does not replace the reviewed commit`, ["shell-double"], () =>
      withService({ name: `hex-service-${name.replaceAll(" ", "-")}-${under}` }, async (service) => {
        const f = build(under, name.replaceAll(" ", "-"));
        const r = await approved(service, f.repo);
        await body({ service, r, ...f });
        expect(config(f.repo)).not.toContain(`branch.${NEW}.`);
      }), TIMEOUT_MS);
  }
}

async function done({ service, r }: Case, payload: object) {
  expect(outcome(await run(service, r, (await reviewed(service, r, payload)).workbenchToken))).toEqual({ state: "succeeded", code: undefined });
}

hexCase("checkout this revision", async (c) => {
  await done(c, { action: "switch", target: { detach: c.reviewed }, choice: "keep" });
  expect(read(c.repo, ["rev-parse", "HEAD"])).toBe(c.reviewed);
  // Git names a detached HEAD from the reflog. The name is the short object ID, not the ref.
  expect(read(c.repo, ["branch", "--format=%(refname)", "--points-at", "HEAD"])).toContain(`(HEAD detached at ${c.reviewed.slice(0, 7)}`);
});

hexCase("create branch here", async (c) => {
  await done(c, { action: "create-branch", name: NEW, start: c.reviewed, switchTo: false });
  expect(read(c.repo, ["rev-parse", `refs/heads/${NEW}`])).toBe(c.reviewed);
});

hexCase("create and switch", async (c) => {
  await done(c, { action: "create-branch", name: NEW, start: c.reviewed, switchTo: true });
  expect([read(c.repo, ["symbolic-ref", "HEAD"]), read(c.repo, ["rev-parse", "HEAD"])]).toEqual([`refs/heads/${NEW}`, c.reviewed]);
});

hexCase("stash branch", async (c) => {
  await done(c, { action: "stash-branch", stash: c.stash, name: NEW });
  expect([read(c.repo, ["symbolic-ref", "HEAD"]), read(c.repo, ["rev-parse", "HEAD"])]).toEqual([`refs/heads/${NEW}`, c.reviewed]);
});

hexCase("add worktree with a new branch", async (c) => {
  const path = join(c.repo, "..", "wt");
  await done(c, { action: "worktree-add", branch: { new: NEW, start: c.reviewed }, bootstrapId: c.service.runner.addWorktreeAdd(path, c.r.repositoryId) });
  expect([read(c.repo, ["rev-parse", `refs/heads/${NEW}`]), read(path, ["rev-parse", "HEAD"])]).toEqual([c.reviewed, c.reviewed]);
});
