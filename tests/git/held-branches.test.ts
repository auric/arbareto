// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The branches that a stopped rebase or a bisect of any worktree uses (Git branch.c `branch_checked_out`, worktree.c `is_shared_symref`).
// The oracle is Git's own refusal of the same command.

import { expect } from "bun:test";
import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { approved, review } from "./bisect-harness";
import { useFixtureRoot } from "./fixture-root";
import { git, gitPathOf, gitText, outcome, readOk, SUCCEEDED, TIMEOUT_MS, withService } from "./hunk-harness";
import { twin, type Twin } from "./rebase-oracle";
import { buildBase, copyOf, payloadOf } from "./remote-delete-harness";
import { gitRun } from "./remote-fixtures";
import { caseTest, type Service } from "./service-harness";
import { native, refusalOf, register, reviewSync } from "./sync-harness";

for (const module of ["ref-facts", "branch-ops", "merged-branches", "worktrees"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const SHELL = ["shell-double"] as const;
const FILES = ["a", "b", "c", "d"].map((n) => ({ file: `${n}.txt`, text: `${n}\n`, message: `${n}\n` }));
const held = (worktree: string, operation: "rebase" | "bisect") => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "other-worktree", worktree, operation } });

// True: Git ran the command. `codes` lists the refusal exit codes of that command.
function gitRuns(repo: string, args: string[], codes: number[]): boolean {
  try {
    git(repo, args);
    return true;
  } catch (error) {
    if (!codes.some((code) => String(error).includes(`exited ${code}:`))) throw error;
    return false;
  }
}

const ask = async (service: Service, repo: string, payload: object) => {
  const r = await approved(service, repo);
  const response = await review(service, { ...r, generation: (await readOk(service, r.repositoryId)).generation }, payload);
  return { ...outcome(response), result: response.state === "succeeded" ? "plan" : response.result, plan: (response.result as { plan?: unknown } | undefined)?.plan };
};
const answer = async (service: Service, repo: string, payload: object): Promise<unknown> => {
  const { state, code, result } = await ask(service, repo, payload);
  return { state, code, result };
};
const PLAN = { ...SUCCEEDED, result: "plan" };

interface Stopped {
  t: Twin;
  // The worktree path as Git prints it.
  at: Record<"main" | "topic" | "search", string>;
}

// `app` has the branch `other` checked out. Three linked worktrees hold: a stopped merge-backend rebase of `main` that also moves `mid`,
// a stopped apply-backend rebase of `topic`, and a bisect that started from `search`. Each HEAD is detached.
function stopped(name: string, relative = false): Stopped {
  const t = twin(name, FILES);
  const app = t.app;
  if (relative) git(app, ["config", "worktree.useRelativePaths", "true"]);
  git(app, ["branch", "mid", t.ids[1]!]);
  git(app, ["branch", "search", t.ids[3]!]);
  git(app, ["branch", "all", t.ids[3]!]);
  git(app, ["branch", "free", t.base]);
  git(app, ["checkout", "-q", "-b", "topic", t.base]);
  writeFileSync(join(app, "a.txt"), "topic\n");
  git(app, ["add", "a.txt"]);
  git(app, ["commit", "-q", "-m", "topic"]);
  git(app, ["checkout", "-q", "-b", "other", t.base]);
  const add = (branch: string) => {
    const path = join(app, "..", `wt-${branch}`);
    git(app, ["worktree", "add", "-q", path, branch]);
    return gitText(path, ["rev-parse", "--show-toplevel"]).trim();
  };
  const at = { main: add("main"), topic: add("topic"), search: add("search") };
  git(at.main, ["rebase", "-q", "-i", "--update-refs", t.base], { env: { GIT_SEQUENCE_EDITOR: "sed -i '1s/^pick/edit/'" } });
  git(at.topic, ["rebase", "-q", "--apply", t.ids[3]!], { allowExit: [1] });
  git(at.search, ["bisect", "start", t.ids[3]!, t.ids[0]!]);
  for (const path of Object.values(at)) expect(gitText(path, ["rev-parse", "--abbrev-ref", "HEAD"]).trim()).toBe("HEAD");
  expect(readFileSync(gitPathOf(at.main, "rebase-merge/update-refs"), "utf8")).toContain("refs/heads/mid\n");
  return { t, at };
}

for (const relative of [false, true]) {
  caseTest("W74", `Delete refuses each branch that a rebase or a bisect of another worktree uses, as git branch -D does, also when the worktree folder is gone (relative worktree paths: ${relative})`, SHELL, async () => {
    const { t, at } = stopped(`held-${relative}`, relative);
    const cases = [["main", at.main, "rebase"], ["mid", at.main, "rebase"], ["topic", at.topic, "rebase"], ["search", at.search, "bisect"]] as const;
    await withService({ name: `held-delete-${relative}` }, async (service) => {
      for (const gone of [false, true]) {
        if (gone) for (const path of Object.values(at)) rmSync(path, { recursive: true, force: true });
        for (const [branch, worktree, operation] of cases) {
          expect({ branch, gone, git: gitRuns(t.app, ["branch", "-D", branch], [1]) }).toEqual({ branch, gone, git: false });
          expect({ branch, gone, answer: await answer(service, t.app, { action: "delete-branch", ref: `refs/heads/${branch}` }) }).toEqual({ branch, gone, answer: held(worktree, operation) });
        }
      }
      expect(await answer(service, t.app, { action: "delete-branch", ref: "refs/heads/free" })).toEqual(PLAN);
    });
    expect(gitRuns(t.app, ["branch", "-D", "free"], [1])).toBe(true);
  }, TIMEOUT_MS);
}

caseTest("W74", "Delete branches merged into offers no row for a branch that a rebase or a bisect uses, and Delete works after the abort and the reset", SHELL, async () => {
  const { t, at } = stopped("held-merged");
  await withService({ name: "held-merged" }, async (service) => {
    const { plan } = await ask(service, t.app, { action: "delete-merged-branches", target: "refs/heads/all" });
    const rows = (plan as { rows: { ref: string; available: boolean; checked: boolean; reason: string | null; worktree: string | null; operation?: string }[] }).rows;
    const row = (branch: string, worktree: string, operation: string) => ({ ref: `refs/heads/${branch}`, available: false, checked: false, reason: "other-worktree", worktree, operation });
    expect(rows.map(({ ref, available, checked, reason, worktree, operation }) => ({ ref, available, checked, reason, worktree, ...(operation === undefined ? {} : { operation }) }))).toEqual([
      { ref: "refs/heads/free", available: true, checked: true, reason: null, worktree: null },
      row("main", at.main, "rebase"),
      row("mid", at.main, "rebase"),
      row("search", at.search, "bisect"),
    ]);
    git(at.main, ["rebase", "--abort"]);
    git(at.main, ["checkout", "-q", "--detach"]);
    git(at.search, ["bisect", "reset"]);
    git(at.search, ["checkout", "-q", "--detach"]);
    for (const branch of ["main", "mid", "search"]) expect({ branch, answer: await answer(service, t.app, { action: "delete-branch", ref: `refs/heads/${branch}` }) }).toEqual({ branch, answer: PLAN });
  });
}, TIMEOUT_MS);

caseTest("W74", "Switch, Rename, and Add worktree refuse where Git refuses: a branch of the update-refs list stays free for Switch and Rename", SHELL, async () => {
  const { t, at } = stopped("held-others");
  await withService({ name: "held-others" }, async (service) => {
    for (const [branch, worktree, operation] of [["main", at.main, "rebase"], ["topic", at.topic, "rebase"], ["search", at.search, "bisect"]] as const) {
      const ref = `refs/heads/${branch}`;
      expect({ branch, switch: gitRuns(t.app, ["checkout", "-q", branch, "--"], [128]), rename: gitRuns(t.app, ["branch", "-m", branch, `${branch}-x`], [128]), add: gitRuns(t.app, ["worktree", "add", join(t.app, "..", "new"), branch], [128]) }).toEqual({ branch, switch: false, rename: false, add: false });
      expect({ branch, answer: await answer(service, t.app, { action: "switch", target: { ref }, choice: "keep" }) }).toEqual({ branch, answer: held(worktree, operation) });
      expect({ branch, answer: await answer(service, t.app, { action: "rename-branch", ref, name: `${branch}-x` }) }).toEqual({ branch, answer: held(worktree, operation) });
      const bootstrapId = service.runner.addContext("repositoryDiscovery", native(join(t.app, "..", "new")));
      expect({ branch, answer: await answer(service, t.app, { action: "worktree-add", branch: { existing: ref }, bootstrapId }) }).toEqual({ branch, answer: held(worktree, operation) });
    }
    expect(await answer(service, t.app, { action: "switch", target: { ref: "refs/heads/mid" }, choice: "keep" })).toEqual(PLAN);
    expect(await answer(service, t.app, { action: "rename-branch", ref: "refs/heads/mid", name: "mid-x" })).toEqual(PLAN);
  });
  expect(gitRuns(t.app, ["checkout", "-q", "mid", "--"], [128])).toBe(true);
  git(t.app, ["checkout", "-q", "other"]);
  expect(gitRuns(t.app, ["branch", "-m", "mid", "mid-x"], [128])).toBe(true);
}, TIMEOUT_MS);

caseTest("W74", "The start branch of a bisect in the open worktree: Delete and Rename refuse, and Switch back to it is free, as in Git", SHELL, async () => {
  const t = twin("held-own", FILES);
  const top = gitText(t.app, ["rev-parse", "--show-toplevel"]).trim();
  git(t.app, ["bisect", "start", t.ids[3]!, t.ids[0]!]);
  await withService({ name: "held-own" }, async (service) => {
    expect({ delete: gitRuns(t.app, ["branch", "-D", "main"], [1]), rename: gitRuns(t.app, ["branch", "-m", "main", "x"], [128]) }).toEqual({ delete: false, rename: false });
    expect(await answer(service, t.app, { action: "delete-branch", ref: "refs/heads/main" })).toEqual(held(top, "bisect"));
    expect(await answer(service, t.app, { action: "rename-branch", ref: "refs/heads/main", name: "x" })).toEqual(held(top, "bisect"));
    expect(await answer(service, t.app, { action: "switch", target: { ref: "refs/heads/main" }, choice: "keep" })).toEqual(PLAN);
    // A start on a commit: BISECT_START holds an object ID, and Git holds no branch.
    git(t.app, ["bisect", "reset", t.ids[1]!]);
    git(t.app, ["bisect", "start", t.ids[3]!, t.ids[0]!]);
    expect(await answer(service, t.app, { action: "delete-branch", ref: "refs/heads/main" })).toEqual(PLAN);
  });
  expect(gitRuns(t.app, ["branch", "-D", "main"], [1])).toBe(true);
}, TIMEOUT_MS);

caseTest("W74", "A broken update-refs file gives no delete, because it can name any branch", SHELL, async () => {
  const { t, at } = stopped("held-broken");
  writeFileSync(gitPathOf(at.main, "rebase-merge/update-refs"), "refs/heads/mid\nno-object-id\n");
  await withService({ name: "held-broken" }, async (service) => {
    expect(await answer(service, t.app, { action: "delete-branch", ref: "refs/heads/free" })).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "head-unresolved", worktree: at.main } });
    expect(await answer(service, t.app, { action: "switch", target: { ref: "refs/heads/free" }, choice: "keep" })).toEqual(PLAN);
  });
}, TIMEOUT_MS);

caseTest("W74", "The combined remote and local delete refuses the start branch of a bisect", SHELL, async () => {
  const c = copyOf(buildBase("held-remote"));
  gitRun(c.h, c.repo, ["checkout", "-q", "--track", "-b", "feature", "origin/feature"]);
  gitRun(c.h, c.repo, ["bisect", "start"]);
  gitRun(c.h, c.repo, ["checkout", "-q", "--detach"]);
  await withService({ name: "held-remote" }, async (service) => {
    const r = await register(service, c.repo);
    const response = await reviewSync(service, r, payloadOf("refs/remotes/origin/feature", "refs/heads/feature"));
    expect<unknown>(refusalOf(response)).toEqual(held(gitRun(c.h, c.repo, ["rev-parse", "--show-toplevel"]).stdout.toString("utf8").trim(), "bisect"));
  });
}, TIMEOUT_MS);

// `git checkout MAIN` with the loose branch `main` on a case-insensitive file system: HEAD names `refs/heads/MAIN`, Git opens the file of `main`, and lists only `main`.
// Git v2.56.0 compares the names as text, so `branch -D main` and `branch -m main new` run and leave HEAD without a commit.
caseTest("W89", "A branch that a HEAD or a rebase names in another letter case is the held branch: Delete, the merged list, Rename, Switch, and Add worktree do not take it", SHELL, async () => {
  const t = twin("held-case", FILES);
  const app = t.app;
  git(app, ["checkout", "-q", "main"]);
  if (!existsSync(join(app, ".git", "refs", "heads", "MAIN"))) return console.log("SKIP: the file system is case-sensitive");
  for (const branch of ["same", "side", "topic", "all"]) git(app, ["branch", branch]);
  const add = (branch: string) => {
    const path = join(app, "..", `wt-${branch}`);
    git(app, ["worktree", "add", "-q", "--detach", path]);
    git(path, ["checkout", "-q", branch.toUpperCase()]);
    return gitText(path, ["rev-parse", "--show-toplevel"]).trim();
  };
  const at = { side: add("side"), topic: add("topic") };
  git(at.topic, ["rebase", "-q", "-i", t.base], { env: { GIT_SEQUENCE_EDITOR: "sed -i '1s/^pick/edit/'" } });
  git(app, ["checkout", "-q", "MAIN"]);
  // The fixture proof.
  expect(gitText(app, ["symbolic-ref", "HEAD"])).toBe("refs/heads/MAIN\n");
  expect(gitText(app, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]).split("\n")).toEqual(expect.arrayContaining(["main", "side", "topic"]));
  const holder = (worktree: string) => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "other-worktree", worktree } });
  const root = gitText(app, ["rev-parse", "--show-toplevel"]).trim();
  await withService({ name: "held-case" }, async (service) => {
    const of = (action: string, branch: string, more: object = {}) => answer(service, app, { action, ref: `refs/heads/${branch}`, ...more });
    expect(await of("delete-branch", "main")).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "current-branch" } });
    expect(await of("delete-branch", "side")).toEqual(holder(at.side));
    expect(await of("delete-branch", "topic")).toEqual(held(at.topic, "rebase"));
    // Another branch at the same commit stays free.
    expect(await of("delete-branch", "same")).toEqual(PLAN);
    const { plan } = await ask(service, app, { action: "delete-merged-branches", target: "refs/heads/all" });
    expect((plan as { rows: { ref: string; checked: boolean }[] }).rows.map(({ ref, checked }) => ({ ref, checked }))).toEqual([
      { ref: "refs/heads/same", checked: true },
      { ref: "refs/heads/side", checked: false },
      { ref: "refs/heads/topic", checked: false },
    ]);
    expect(await of("rename-branch", "main", { name: "new" })).toEqual(holder(root));
    expect(await of("rename-branch", "side", { name: "new" })).toEqual(holder(at.side));
    expect(await answer(service, app, { action: "switch", target: { ref: "refs/heads/side" }, choice: "keep" })).toEqual(holder(at.side));
    // Switch to the listed name repairs HEAD.
    expect(await answer(service, app, { action: "switch", target: { ref: "refs/heads/main" }, choice: "keep" })).toEqual(PLAN);
    // The oracle: Git deletes the branch of its own HEAD.
    expect(gitRuns(app, ["branch", "-D", "main"], [1])).toBe(true);
    expect(gitRuns(app, ["rev-parse", "-q", "--verify", "HEAD"], [1])).toBe(false);
  });
}, TIMEOUT_MS);

const TWIN = { state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "letter-case" } };
const rowsOf = async (service: Service, repo: string) => {
  const { plan } = await ask(service, repo, { action: "delete-merged-branches", target: "refs/heads/all" });
  return (plan as { rows: { ref: string; checked: boolean; reason: string | null }[] }).rows.map(({ ref, checked, reason }) => ({ ref: ref.slice("refs/heads/".length), checked, reason }));
};
const refsOf = (repo: string) => gitText(repo, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]).trimEnd().split("\n");

// refs/files-backend.c: Git creates `Topic` beside a packed `topic`, and then opens the file of `Topic` for both names. A delete or a rename of `topic` takes that file and the packed entry.
caseTest("W89", "A packed branch that shares the file of a branch in other letter case refuses Delete, the merged list, and Rename until git pack-refs", SHELL, async () => {
  const t = twin("case-twin", FILES);
  const app = t.app;
  // The reflog folder of `Folder/x` would stop the creation of `folder`.
  git(app, ["config", "core.logAllRefUpdates", "false"]);
  git(app, ["branch", "topic", t.base]);
  git(app, ["branch", "Folder/x", t.base]);
  git(app, ["pack-refs", "--all"]);
  for (const branch of ["all", "both", "folder", "plain"]) git(app, ["branch", branch, branch === "all" ? "main" : t.base]);
  git(app, ["pack-refs", "--all"]);
  git(app, ["branch", "Topic", t.base]);
  if (!existsSync(join(app, ".git", "refs", "heads", "topic"))) return console.log("SKIP: the file system is case-sensitive");
  // `both` has a file and a packed entry. `folder` has a packed entry beside the folder of `Folder/x`.
  for (const branch of ["both", "Folder/x"]) git(app, ["update-ref", `refs/heads/${branch}`, t.ids[0]!]);
  expect(refsOf(app)).toEqual(["Folder/x", "Topic", "all", "both", "folder", "main", "plain", "topic"]);
  const free = (ref: string) => ({ ref, checked: true, reason: null });
  await withService({ name: "case-twin" }, async (service) => {
    const of = (action: string, branch: string, more: object = {}) => answer(service, app, { action, ref: `refs/heads/${branch}`, ...more });
    expect(await rowsOf(service, app)).toEqual([free("Folder/x"), free("Topic"), free("both"), free("folder"), free("plain"), { ref: "topic", checked: false, reason: "letter-case" }]);
    expect(await of("delete-branch", "topic")).toEqual(TWIN);
    expect(await of("rename-branch", "topic", { name: "new" })).toEqual(TWIN);
    for (const branch of ["Folder/x", "Topic", "both", "folder", "plain"]) {
      expect({ branch, answer: await of("delete-branch", branch) }).toEqual({ branch, answer: PLAN });
      expect({ branch, answer: await of("rename-branch", branch, { name: "new" }) }).toEqual({ branch, answer: PLAN });
    }
    // The advice of the refusal: two packed names share no file.
    git(app, ["pack-refs", "--all"]);
    expect(await of("delete-branch", "topic")).toEqual(PLAN);
    expect(await of("rename-branch", "topic", { name: "new" })).toEqual(PLAN);
  });
  // The oracle: Git removes both names.
  git(app, ["branch", "-D", "Topic"]);
  git(app, ["branch", "Topic", "topic"]);
  git(app, ["branch", "-D", "topic"]);
  expect(refsOf(app).filter((ref) => ref.toLowerCase() === "topic")).toEqual([]);
}, TIMEOUT_MS);

caseTest("W89", "HEAD on MAIN with a packed main at the same commit: Delete, the merged list, and Rename do not take main", SHELL, async () => {
  const t = twin("case-head", FILES);
  const app = t.app;
  git(app, ["branch", "all"]);
  git(app, ["checkout", "-q", "main"]);
  if (!existsSync(join(app, ".git", "refs", "heads", "MAIN"))) return console.log("SKIP: the file system is case-sensitive");
  git(app, ["checkout", "-q", "MAIN"]);
  // `git gc` runs this step. It leaves HEAD without a commit, and the reset writes the file `MAIN`.
  git(app, ["pack-refs", "--all"]);
  expect(gitRuns(app, ["rev-parse", "-q", "--verify", "HEAD"], [1])).toBe(false);
  git(app, ["reset", "-q", "--hard", t.ids.at(-1)!]);
  expect(refsOf(app)).toEqual(["MAIN", "all", "main"]);
  await withService({ name: "case-head" }, async (service) => {
    const of = (action: string, branch: string, more: object = {}) => answer(service, app, { action, ref: `refs/heads/${branch}`, ...more });
    expect(await rowsOf(service, app)).toEqual([{ ref: "main", checked: false, reason: "letter-case" }]);
    expect(await of("delete-branch", "main")).toEqual(TWIN);
    expect(await of("rename-branch", "main", { name: "new" })).toEqual(TWIN);
  });
  // The oracle: Git deletes the branch of its own HEAD.
  git(app, ["branch", "-D", "main"]);
  expect(gitRuns(app, ["rev-parse", "-q", "--verify", "HEAD"], [1])).toBe(false);
}, TIMEOUT_MS);

// Git reads a link in `refs/heads` as a branch, and a delete of that branch removes the link only.
caseTest("W101", "HEAD on a link to the file of main holds main; the link itself stays free for Delete and Rename", SHELL, async () => {
  const t = twin("case-link", FILES);
  const app = t.app;
  git(app, ["branch", "all"]);
  try {
    symlinkSync("main", join(app, ".git", "refs", "heads", "alias"), "file");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
    return console.log("SKIP: this account cannot make a symbolic link");
  }
  git(app, ["checkout", "-q", "alias"]);
  expect(refsOf(app)).toEqual(["alias", "all", "main"]);
  const root = gitText(app, ["rev-parse", "--show-toplevel"]).trim();
  await withService({ name: "case-link" }, async (service) => {
    const of = (action: string, branch: string, more: object = {}) => answer(service, app, { action, ref: `refs/heads/${branch}`, ...more });
    expect(await rowsOf(service, app)).toEqual([]);
    expect(await of("delete-branch", "main")).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "current-branch" } });
    expect(await of("rename-branch", "main", { name: "new" })).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "other-worktree", worktree: root } });
    git(app, ["checkout", "-q", "main"]);
    expect(await of("delete-branch", "alias")).toEqual(PLAN);
    expect(await of("rename-branch", "alias", { name: "new" })).toEqual(PLAN);
  });
  // The oracle: the delete of the link keeps `main`, and the delete of `main` leaves HEAD on the link without a commit.
  git(app, ["branch", "-D", "alias"]);
  expect(refsOf(app)).toEqual(["all", "main"]);
  symlinkSync("main", join(app, ".git", "refs", "heads", "alias"), "file");
  git(app, ["checkout", "-q", "alias"]);
  git(app, ["branch", "-D", "main"]);
  expect(gitRuns(app, ["rev-parse", "-q", "--verify", "HEAD"], [1])).toBe(false);
}, TIMEOUT_MS);

caseTest("W89", "A reftable repository keeps topic and Topic apart, so both stay free for Delete, the merged list, and Rename", SHELL, async () => {
  const t = twin("case-reftable", FILES);
  const app = t.app;
  if (!gitRuns(app, ["refs", "migrate", "--ref-format=reftable"], [1, 129])) return console.log("SKIP: this Git has no reftable migration");
  for (const branch of ["all", "topic", "Topic"]) git(app, ["branch", branch]);
  expect(gitText(app, ["rev-parse", "--show-ref-format"])).toBe("reftable\n");
  await withService({ name: "case-reftable" }, async (service) => {
    expect(await rowsOf(service, app)).toEqual(["Topic", "topic"].map((ref) => ({ ref, checked: true, reason: null })));
    expect(await answer(service, app, { action: "delete-branch", ref: "refs/heads/topic" })).toEqual(PLAN);
    expect(await answer(service, app, { action: "rename-branch", ref: "refs/heads/topic", name: "new" })).toEqual(PLAN);
  });
  git(app, ["branch", "-D", "topic"]);
  expect(refsOf(app)).toEqual(["Topic", "all", "main"]);
}, TIMEOUT_MS);

caseTest("W89", "The combined remote and local delete refuses a packed local branch that shares its file", SHELL, async () => {
  const c = copyOf(buildBase("case-remote"));
  gitRun(c.h, c.repo, ["branch", "-q", "--track", "feature", "origin/feature"]);
  gitRun(c.h, c.repo, ["pack-refs", "--all"]);
  gitRun(c.h, c.repo, ["branch", "-q", "--no-track", "Feature", "feature"]);
  if (gitRun(c.h, c.repo, ["config", "--bool", "core.ignorecase"]).stdout.toString("utf8").trim() !== "true") return console.log("SKIP: the file system is case-sensitive");
  await withService({ name: "case-remote" }, async (service) => {
    const r = await register(service, c.repo);
    expect<unknown>(refusalOf(await reviewSync(service, r, payloadOf("refs/remotes/origin/feature", "refs/heads/feature")))).toEqual(TWIN);
    gitRun(c.h, c.repo, ["pack-refs", "--all"]);
    expect((await reviewSync(service, r, payloadOf("refs/remotes/origin/feature", "refs/heads/feature"))).state).toBe("succeeded");
  });
}, TIMEOUT_MS);

// The server can have deleted `Feature`, so its tracking branch here can be the last ref of a commit.
caseTest("W101", "The remote delete refuses a packed tracking branch that shares its file with another tracking branch", SHELL, async () => {
  const c = copyOf(buildBase("case-tracking"));
  gitRun(c.h, c.repo, ["pack-refs", "--all"]);
  gitRun(c.h, c.repo, ["update-ref", "refs/remotes/origin/Feature", "refs/remotes/origin/feature"]);
  if (gitRun(c.h, c.repo, ["config", "--bool", "core.ignorecase"]).stdout.toString("utf8").trim() !== "true") return console.log("SKIP: the file system is case-sensitive");
  const tracking = () => gitRun(c.h, c.repo, ["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin"]).stdout.toString("utf8").split("\n").filter((ref) => ref.toLowerCase() === "origin/feature");
  expect(tracking()).toEqual(["origin/Feature", "origin/feature"]);
  await withService({ name: "case-tracking" }, async (service) => {
    const r = await register(service, c.repo);
    expect<unknown>(refusalOf(await reviewSync(service, r, payloadOf("refs/remotes/origin/feature")))).toEqual(TWIN);
    gitRun(c.h, c.repo, ["pack-refs", "--all"]);
    expect((await reviewSync(service, r, payloadOf("refs/remotes/origin/feature"))).state).toBe("succeeded");
  });
  // The oracle: the push removes both tracking branches.
  gitRun(c.h, c.repo, ["update-ref", "-d", "refs/remotes/origin/Feature"]);
  gitRun(c.h, c.repo, ["update-ref", "refs/remotes/origin/Feature", "refs/remotes/origin/feature"]);
  gitRun(c.h, c.repo, ["push", "-q", "origin", "--delete", "feature"]);
  expect(tracking()).toEqual([]);
}, TIMEOUT_MS);
