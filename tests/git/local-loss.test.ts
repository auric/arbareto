// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 010 FR-043 and FR-044, feature 004 FR-011, feature 017 contract Δ4: no action deletes a file of the user with no word.
// Each case puts local files where the action, or a commit that Git applies later, writes a file. The review refuses or counts them, or Git keeps them.
// Control: give `folders: []` from `sortFacts`; the refusal cases must fail.

import { expect, mock } from "bun:test";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import * as limits from "../../src/contracts/limits";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { fc, gitOut, gitRun, importStream, type GitHost } from "./remote-fixtures";
import { caseTest, type RegistrationResult, type Service } from "./service-harness";
import { hostFor, INTEGRATE_ENV, native, refreshIndex, register, repoShape, reviewSync, sendSync, TIMEOUT_MS, unmergedPaths, withSync } from "./sync-harness";

for (const module of ["switch", "switch-check", "stash", "commit-actions", "sync-review"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const SHELL = ["shell-double"] as const;
// `case`: a folder in another case replaces a tracked file. `excluded`: the ignore rule names the folder and not its files. `repository`: the same, with a nested repository.
type Kind = "untracked" | "ignored" | "excluded" | "repository" | "submodule" | "case";
const FILES: Record<Kind, string> = { untracked: "d/mine.txt", ignored: "d/mine.log", excluded: "d/mine.txt", repository: "d/inner/mine.txt", submodule: "d/sub/s.txt", case: "KEEP.txt/mine.txt" };

// `target` writes the file `D`, or the file `d` in place of the folder of the submodule. `late` does so after a commit that conflicts, `two` after a clean commit.
// `gone` undoes `target` in a commit that conflicts with `top`.
function template(h: GitHost, submodule: boolean): string {
  const sub = `${h.root}/sub`;
  const repo = `${h.root}/repo-${submodule}`;
  const init = (path: string) => {
    gitRun(h, h.root, ["init", "-q", "-b", "main", "--", path]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) gitRun(h, path, ["config", key, value]);
  };
  // git-fast-import(1): file commands before the blank line that ends the commit.
  const plus = (commit: Buffer, ...lines: string[]) => Buffer.concat([commit.subarray(0, -1), Buffer.from(lines.map((line) => `${line}\n`).join("")), Buffer.from("\n")]);
  let link = "";
  if (submodule) {
    init(sub);
    importStream(h, sub, [fc({ mark: 1, message: "sub\n", files: { "s.txt": "s\n" } })]);
    link = `M 160000 ${gitOut(h, sub, ["rev-parse", "main"]).trim()} d/sub`;
  }
  init(repo);
  const write = (commit: Parameters<typeof fc>[0]) => (submodule ? plus(fc(commit), "D d", "M 100644 inline d", "data 5", "file") : fc({ ...commit, files: { ...commit.files, D: "file\n" } }));
  const undo = (commit: Parameters<typeof fc>[0]) => (submodule ? plus(fc(commit), "D d", link) : plus(fc(commit), "D D"));
  const base = fc({ mark: 1, message: "base\n", files: { "f.txt": "b\n", "keep.txt": "k\n", ...(submodule ? { ".gitmodules": `[submodule "sub"]\n\tpath = d/sub\n\turl = ${sub}\n` } : {}) } });
  importStream(h, repo, [
    submodule ? plus(base, link) : base,
    fc({ mark: 2, message: "main\n", from: 1, files: { "f.txt": "m\n" } }),
    write({ mark: 3, ref: "refs/heads/target", message: "target\n", from: 2 }),
    fc({ mark: 4, ref: "refs/heads/late", message: "conflict\n", from: 1, files: { "f.txt": "s\n" } }),
    write({ mark: 5, ref: "refs/heads/late", message: "late\n", from: 4 }),
    fc({ mark: 6, ref: "refs/heads/top", message: "top\n", from: 3, files: { "f.txt": "t\n" } }),
    undo({ mark: 7, ref: "refs/heads/gone", message: "undo\n", from: 3, files: { "f.txt": "s\n" } }),
    fc({ mark: 8, ref: "refs/heads/gone", message: "z\n", from: 7, files: { "z.txt": "z\n" } }),
    fc({ mark: 9, ref: "refs/heads/two", message: "y\n", from: 2, files: { "y.txt": "y\n" } }),
    write({ mark: 10, ref: "refs/heads/two", message: "two\n", from: 9 }),
  ]);
  gitRun(h, repo, ["reset", "-q", "--hard", "main"]);
  if (submodule) gitRun(h, repo, ["-c", "protocol.file.allow=always", "submodule", "--quiet", "update", "--init"]);
  return repo;
}

type Sync = "skip" | "continue" | "abort";
interface Action {
  prepare(git: (...args: string[]) => void, oid: (rev: string) => string): void;
  payload: ((oid: (rev: string) => string) => object) | Sync;
}
const stop = (from: string, args: string[]) => (git: (...a: string[]) => void) => (git("checkout", "-q", "-f", from), git(...args));
const nothing = () => {};
// `git stash push` rolls the working files back to HEAD, so HEAD is `target`, and the index and the files are those of `main`.
const headOnly = (git: (...a: string[]) => void) => git("symbolic-ref", "HEAD", "refs/heads/target");
const stashed = (git: (...a: string[]) => void, oid: (rev: string) => string) => {
  const commit = (...parents: string[]) => oid(`:commit ${["commit-tree", "target^{tree}", ...parents.flatMap((p) => ["-p", p]), "-m", "stash"].join(" ")}`);
  git("stash", "store", "-m", "stash", commit(oid("main"), commit(oid("main"))));
};
const PICK = (...commits: string[]) => (oid: (rev: string) => string) => ({ action: "cherry-pick", commits: commits.map(oid), mainline: null, recordOrigin: false });
const ACTIONS: Record<string, Action> = {
  reset: { prepare: nothing, payload: (oid) => ({ action: "reset", target: oid("target"), mode: "hard" }) },
  switch: { prepare: nothing, payload: () => ({ action: "switch", target: { ref: "refs/heads/target" }, choice: "discard" }) },
  checkout: { prepare: nothing, payload: (oid) => ({ action: "switch", target: { detach: oid("target") }, choice: "discard" }) },
  "stash push": { prepare: headOnly, payload: () => ({ action: "stash-push", message: null, includeUntracked: false, keepIndex: false, staged: false }) },
  "stash apply": { prepare: stashed, payload: (oid) => ({ action: "stash-apply", stash: oid("refs/stash"), restoreIndex: false }) },
  "stash pop": { prepare: stashed, payload: (oid) => ({ action: "stash-pop", stash: oid("refs/stash"), restoreIndex: false }) },
  pick: { prepare: nothing, payload: PICK("target") },
  "pick, first of two": { prepare: nothing, payload: PICK("target", "top") },
  "pick, second of two": { prepare: nothing, payload: PICK("two~1", "two") },
  revert: { prepare: (git) => git("checkout", "-q", "-B", "undo", "gone~1"), payload: (oid) => ({ action: "revert-commit", commit: oid("gone~1"), mainline: null }) },
  "pick, Skip": { prepare: stop("top", ["cherry-pick", "target..gone"]), payload: "skip" },
  "pick, Abort": { prepare: stop("top", ["cherry-pick", "target..gone"]), payload: "abort" },
  "pick, Skip before the commit": { prepare: stop("main", ["cherry-pick", "main..late"]), payload: "skip" },
  "pick, Continue before the commit": { prepare: stop("main", ["cherry-pick", "main..late"]), payload: "continue" },
  "rebase, Skip": { prepare: stop("gone", ["rebase", "top"]), payload: "skip" },
  "rebase, Abort": { prepare: stop("late", ["rebase", "main"]), payload: "abort" },
  "rebase, Skip before the commit": { prepare: stop("late", ["rebase", "main"]), payload: "skip" },
  "rebase, Continue before the commit": { prepare: stop("late", ["rebase", "main"]), payload: "continue" },
};

let copies = 0;
async function outcomeOf(h: GitHost, from: string, name: string, kind: Kind): Promise<string> {
  const repo = `${h.root}/copy-${++copies}`;
  h.copy(from, repo);
  refreshIndex(h, repo);
  const git = (...args: string[]) => void gitRun(h, repo, args, { allowExit: [0, 1], env: INTEGRATE_ENV });
  const oid = (rev: string) => gitOut(h, repo, rev.startsWith(":commit ") ? rev.slice(8).split(" ") : ["rev-parse", "--verify", rev]).trim();
  const { prepare, payload } = ACTIONS[name]!;
  prepare(git, oid);
  if (kind === "submodule") gitRun(h, repo, ["-c", "protocol.file.allow=always", "submodule", "--quiet", "update", "--init"], { allowExit: [0, 1] });
  if (kind === "ignored" || kind === "excluded" || kind === "repository") h.write(`${repo}/.git/info/exclude`, kind === "ignored" ? "*.log\n" : "d/\n");
  if (kind === "case") rmSync(native(`${repo}/keep.txt`));
  mkdirSync(native(`${repo}/${FILES[kind].slice(0, FILES[kind].lastIndexOf("/"))}`), { recursive: true });
  if (kind === "repository") gitRun(h, repo, ["init", "-q", "d/inner"]);
  h.write(`${repo}/${FILES[kind]}`, "mine\n");
  if (payload === "continue") {
    h.write(`${repo}/f.txt`, "resolved\n");
    git("add", "--", "f.txt");
  }
  let said = "";
  await withSync(`loss-${copies}`, async (service: Service) => {
    const r: RegistrationResult = await register(service, repo);
    const context = { repositoryId: r.repositoryId, repositoryGeneration: r.generation };
    type Review = { plan?: { ignoredReplaced?: number; laterUnchecked?: true }; reason?: string; paths?: string[]; workbenchToken: string; syncReviewToken: string };
    const review = typeof payload === "string" ? await reviewSync(service, r, { action: payload }) : await service.request<Review>("reviewWorkbench", payload(oid), context);
    const result = review.result as unknown as Review;
    if (review.state !== "succeeded") {
      said = `refused ${result?.paths?.join(" ") ?? result?.reason ?? review.code}`;
      return;
    }
    const { ignoredReplaced, laterUnchecked } = result.plan ?? {};
    const id = typeof payload === "string" ? sendSync(service, r, result.syncReviewToken) : service.send("runWorkbench", { workbenchToken: result.workbenchToken, start: true }, { repositoryId: r.repositoryId });
    const run = await service.response(id);
    said = `${run.state}${ignoredReplaced ? `, counts ${ignoredReplaced}` : ""}${laterUnchecked ? ", unchecked" : ""}`;
  });
  return `${said}, ${h.read(`${repo}/${FILES[kind]}`)?.toString() === "mine\n" ? "kept" : "LOST"}`;
}

const REFUSED = { untracked: "refused D, kept", ignored: "refused D, kept", submodule: "refused d, kept", case: "refused keep.txt, kept" };
// The review finds the repository, and it counts a file that only the rule for the folder ignores.
const STEP = { ...REFUSED, excluded: "succeeded, counts 1, LOST", repository: "refused d/inner, kept" };
// Git stops at the commit and keeps the untracked file.
const LATER = { ...STEP, untracked: "failed-with-effects, kept", ignored: "succeeded, counts 1, LOST", submodule: "refused d/sub, kept" };
// Skip and Abort name the submodule, and not its folder.
const RESET = { ...STEP, submodule: LATER.submodule };
// `reset --merge` keeps a changed file that the index holds as HEAD does.
const KEPT = { case: "succeeded, kept" };
const DIRTY = { case: "refused dirty-tree, kept" };
// The shared check does not see the row `excluded` of Reset, Switch, and Stash changes. Git replaces an ignored file, and a submodule, at an Apply or a Pop. These known limits have no row.
const GROUPS: Record<string, Record<string, Partial<Record<Kind, string>>>> = {
  "Hard reset, Switch, and Stash refuse a folder in the way": {
    reset: REFUSED,
    switch: REFUSED,
    checkout: REFUSED,
    "stash push": REFUSED,
    "stash apply": { untracked: "failed, kept", case: "succeeded, kept" },
    "stash pop": { untracked: "failed, kept", case: "succeeded, kept" },
  },
  "a pick and a revert": {
    pick: { ...STEP, ...DIRTY },
    "pick, first of two": { ...STEP, ...DIRTY },
    "pick, second of two": { ...LATER, ...DIRTY },
    revert: { ...STEP, ...DIRTY },
  },
  "Skip, Continue, and Abort of a pick": {
    "pick, Skip": { ...RESET, ...KEPT },
    "pick, Abort": { ...RESET, ...KEPT },
    "pick, Skip before the commit": { ...LATER, ...KEPT },
    "pick, Continue before the commit": { ...LATER, ...KEPT },
  },
  "Skip, Continue, and Abort of a rebase": {
    "rebase, Skip": RESET,
    "rebase, Abort": RESET,
    "rebase, Skip before the commit": LATER,
    "rebase, Continue before the commit": { ...LATER, case: "refused unstaged-changes, kept" },
  },
};

for (const [group, actions] of Object.entries(GROUPS)) {
  caseTest("T035", `no file of the user goes with no word: ${group}`, SHELL, async () => {
    const h = hostFor("loss");
    const [folder, sub] = [template(h, false), template(h, true)];
    const got: typeof actions = {};
    for (const [name, kinds] of Object.entries(actions)) {
      got[name] = {};
      for (const kind of Object.keys(kinds) as Kind[]) got[name][kind] = await outcomeOf(h, kind === "submodule" ? sub : folder, name, kind);
    }
    expect(got).toEqual(actions);
  }, TIMEOUT_MS);
}

// ---- The way out of a stop ----

// The stopped commit changes only the case of a file, only the case of a folder, or a file into a folder. `edited`: the tracked file that it wrote. `untracked`: a file of the user in the way of the reset.
const CHANGES = {
  "case of a file": { move: [["keep.txt", "KEEP.txt"]], edited: "KEEP.txt", untracked: "KEEP.txt/mine.txt" },
  "case of a folder": { move: [["dir", "tmp"], ["tmp", "Dir"]], edited: "Dir/a.txt", untracked: "Dir/a.txt/mine.txt" },
  "file to folder": { move: [["file", "tmp"], ["tmp", "file/x.txt"]], edited: "file/x.txt", untracked: "file/mine.txt" },
} as const;
type Change = keyof typeof CHANGES;
const OLD: Record<Change, string> = { "case of a file": "keep.txt", "case of a folder": "dir/a.txt", "file to folder": "file" };
const STOPS: Record<string, { stop: string[][]; actions: ("skip" | "abort")[] }> = {
  "pick of several": { stop: [["cherry-pick", "main..topic"]], actions: ["skip", "abort"] },
  "pick of one": { stop: [["cherry-pick", "topic~1"]], actions: ["abort"] },
  merge: { stop: [["merge", "topic"]], actions: ["abort"] },
  rebase: { stop: [["checkout", "-q", "topic"], ["rebase", "main"]], actions: ["skip", "abort"] },
  // The revert gives the old name back, so its Abort restores the new name.
  revert: { stop: [["checkout", "-q", "undo"], ["revert", "--no-edit", "topic~1"]], actions: ["abort"] },
};
const OWN: Record<string, string> = { "pick of several": "cherry-pick", "pick of one": "cherry-pick", merge: "merge", rebase: "rebase", revert: "revert" };

function wayRepo(h: GitHost, change: Change): string {
  const repo = `${h.root}/way-${change.replaceAll(" ", "-")}`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
  for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) gitRun(h, repo, ["config", key, value]);
  const git = (...args: string[]) => void gitRun(h, repo, args);
  const commit = (message: string, text: string) => (h.write(`${repo}/f.txt`, text), git("add", "-A"), git("commit", "-q", "-m", message));
  h.write(`${repo}/keep.txt`, "k\n");
  h.write(`${repo}/dir/a.txt`, "a\n");
  h.write(`${repo}/file`, "file\n");
  commit("base", "b\n");
  git("checkout", "-q", "-b", "topic");
  for (const [from, to] of CHANGES[change].move) {
    if (to.includes("/")) mkdirSync(native(`${repo}/${to.slice(0, to.lastIndexOf("/"))}`));
    git("mv", from, to);
  }
  commit("change", "s\n");
  h.write(`${repo}/z.txt`, "z\n");
  commit("z", "s\n");
  git("checkout", "-q", "-b", "undo");
  commit("later", "u\n");
  git("checkout", "-q", "main");
  commit("main", "m\n");
  return repo;
}

async function wayOf(h: GitHost, from: string, change: Change, stop: string, action: "skip" | "abort", local: "none" | "edited" | "untracked"): Promise<string> {
  const repo = `${h.root}/way-copy-${++copies}`;
  h.copy(from, repo);
  refreshIndex(h, repo);
  for (const args of STOPS[stop]!.stop) gitRun(h, repo, args, { allowExit: [0, 1], env: INTEGRATE_ENV });
  expect(unmergedPaths(h, repo)).toEqual(["f.txt"]);
  // After the revert, the tree holds the old name again.
  const target = local === "edited" && stop === "revert" ? OLD[change] : CHANGES[change][local === "none" ? "edited" : local];
  if (local === "untracked") {
    if (change !== "file to folder") rmSync(native(`${repo}/${target.slice(0, target.lastIndexOf("/"))}`));
    mkdirSync(native(`${repo}/${target.slice(0, target.lastIndexOf("/"))}`), { recursive: true });
  }
  if (local !== "none") h.write(`${repo}/${target}`, "mine\n");
  const oracle = `${repo}-oracle`;
  h.copy(repo, oracle);
  refreshIndex(h, oracle);
  let said = "";
  await withSync(`way-${copies}`, async (service) => {
    const r = await register(service, repo);
    const review = await reviewSync(service, r, { action });
    const result = review.result as { reason?: string; paths?: string[]; plan?: { discards?: { paths: string[] }; laterUnchecked?: true }; syncReviewToken?: string } | undefined;
    if (review.state !== "succeeded") said = `refused ${result?.paths?.join(" ") ?? result?.reason ?? review.code}`;
    else said = `${(await service.response(sendSync(service, r, result!.syncReviewToken!))).state}${result?.plan?.discards ? `, names ${result.plan.discards.paths.join(" ")}` : ""}${result?.plan?.laterUnchecked ? ", unchecked" : ""}`;
  });
  if (local !== "none") return `${said}, ${h.read(`${repo}/${target}`)?.toString() === "mine\n" ? "kept" : "LOST"}`;
  gitRun(h, oracle, [OWN[stop]!, `--${action}`], { env: INTEGRATE_ENV });
  expect(repoShape(h, repo)).toEqual(repoShape(h, oracle));
  return `${said}, as Git`;
}

for (const change of Object.keys(CHANGES) as Change[]) {
  caseTest("T035", `010 FR-044: Skip and Abort leave a stop whose commit changed the ${change} as Git does, and keep or name the user's file`, SHELL, async () => {
    const h = hostFor("way");
    const from = wayRepo(h, change);
    // The review of a rebase names the edit. Git refuses a `reset --merge`, and the hard reset of Skip that changes only a case.
    const { edited } = CHANGES[change];
    for (const [stop, { actions }] of Object.entries(STOPS)) {
      for (const action of actions) {
        const at = { stop, action };
        expect({ ...at, clean: await wayOf(h, from, change, stop, action, "none") }).toEqual({ ...at, clean: "succeeded, as Git" });
        expect({ ...at, edited: await wayOf(h, from, change, stop, action, "edited") }).toEqual({ ...at, edited: stop !== "rebase" ? "failed, kept" : change === "file to folder" || action === "abort" ? `succeeded, names ${edited}, LOST` : `failed, names ${edited}, kept` });
        // These resets go back to the new name. A folder then takes the untracked file, and after the revert `file` is a tracked file.
        const back = action === "abort" && (stop === "rebase" || stop === "revert");
        if (back && stop === "revert" && change === "file to folder") continue;
        const untracked = back ? (change === "file to folder" ? "succeeded, kept" : `refused ${edited}, kept`) : `refused ${OLD[change]}, kept`;
        expect({ ...at, untracked: await wayOf(h, from, change, stop, action, "untracked") }).toEqual({ ...at, untracked });
      }
    }
  }, TIMEOUT_MS);
}

// Each reason that refuses Skip or Abort, with the actions that the review still allows. The conflict is resolved first, so Continue has its own answer.
// A damaged state folder of Git has no row.
type Answers = Record<"skip" | "abort" | "continue", string>;
const EXITS: Record<string, { stop: string; then?(h: GitHost, repo: string): void; leaveConflict?: true; answers: Answers }> = {
  "no reason": { stop: "pick of several", leaveConflict: true, answers: { skip: "works", abort: "works", continue: "CONFLICTED" } },
  "a file in the way": { stop: "pick of several", then: (h, repo) => h.write(`${repo}/file/mine.txt`, "mine\n"), answers: { skip: "UNTRACKED_IN_WAY", abort: "UNTRACKED_IN_WAY", continue: "works" } },
  merge: { stop: "merge", answers: { skip: "not-rebasing", abort: "works", continue: "works" } },
  "one pick": { stop: "pick of one", answers: { skip: "not-rebasing", abort: "works", continue: "works" } },
  revert: { stop: "revert", answers: { skip: "not-rebasing", abort: "works", continue: "works" } },
  "an exec line": { stop: "exec", answers: { skip: "rebase-exec", abort: "works", continue: "rebase-exec" } },
  "no plan": { stop: "rebase", then: (h, repo) => h.write(`${repo}/.git/rebase-merge/arbareto-plan`, "00000000-0000-4000-8000-000000000000\n"), answers: { skip: "rebase-plan-missing", abort: "works", continue: "rebase-plan-missing" } },
  "no REBASE_HEAD": { stop: "rebase", then: (_, repo) => rmSync(native(`${repo}/.git/REBASE_HEAD`)), answers: { skip: "no-skip-commit", abort: "works", continue: "works" } },
  "more paths than the check reads": { stop: "many", answers: { skip: "not-rebasing", abort: "works, unchecked", continue: "works" } },
  // The app starts neither of these, and it offers no action for them. The notice of the first names a terminal.
  "a revert sequence": { stop: "reverts", answers: { skip: "not-rebasing", abort: "sequence", continue: "sequence" } },
  "an am": { stop: "am", answers: { skip: "unknown-operation", abort: "unknown-operation", continue: "unknown-operation" } },
};

caseTest("T035", "010 FR-044: each reason that refuses Skip or Abort of a stop that the app can start leaves another action", SHELL, async () => {
  const h = hostFor("exits");
  const from = wayRepo(h, "file to folder");
  const got: Record<string, Answers> = {};
  const ran: Record<string, string> = {};
  for (const [name, { stop, then, leaveConflict }] of Object.entries(EXITS)) {
    const repo = `${h.root}/exit-${++copies}`;
    h.copy(from, repo);
    refreshIndex(h, repo);
    const git = (...args: string[]) => void gitRun(h, repo, args, { allowExit: [0, 1, 128], env: INTEGRATE_ENV });
    if (stop === "many") {
      const paths = Array.from({ length: limits.DISCARD_CHECK_PATHS + 100 }, (_, i) => `M 100644 :1 many/${i}\n`).join("");
      const commit = (ref: string, from: string, changes: string) => `commit refs/heads/${ref}\ncommitter a <a@example.invalid> 1 +0000\ndata 0\n${from}${changes}\n`;
      const text = (value: string) => `M 100644 inline f.txt\ndata ${value.length}\n${value}\n`;
      importStream(h, repo, [Buffer.from(`blob\nmark :1\ndata 0\n\n${commit("many", "from refs/heads/main\n", paths)}${commit("few", "from refs/heads/many\n", `D many\n${text("few\n")}`)}${commit("many", "", text("many\n"))}`)]);
      git("checkout", "-q", "many");
      git("merge", "few");
    }
    if (stop === "exec") (git("checkout", "-q", "topic"), git("rebase", "-x", "true", "main"));
    else if (stop === "reverts") (git("checkout", "-q", "undo"), git("revert", "--no-edit", "topic~1", "undo~1"));
    else if (stop === "am") {
      h.write(`${repo}/.git/one.patch`, gitOut(h, repo, ["format-patch", "--stdout", "-1", "topic~1"]));
      git("am", "--3way", ".git/one.patch");
    } else for (const args of STOPS[stop]?.stop ?? []) git(...args);
    if (!leaveConflict) {
      h.write(`${repo}/f.txt`, "resolved\n");
      git("add", "--", "f.txt");
    }
    then?.(h, repo);
    await withSync(`exit-${copies}`, async (service) => {
      const r = await register(service, repo);
      const answers = {} as Answers;
      let token: string | undefined;
      for (const action of ["continue", "skip", "abort"] as const) {
        const review = await reviewSync(service, r, { action });
        answers[action] = review.state === "succeeded" ? `works${(review.result!.plan as { laterUnchecked?: true }).laterUnchecked ? ", unchecked" : ""}` : review.code === "SYNC_UNAVAILABLE" ? review.result!.reason! : review.code!;
        token = review.result?.syncReviewToken ?? token;
      }
      got[name] = answers;
      // The default wait is the deadline of a read. This run can write 20,100 files.
      ran[name] = token === undefined ? "none" : (await service.response(sendSync(service, r, token), 120_000)).state;
    });
  }
  expect(got).toEqual(Object.fromEntries(Object.entries(EXITS).map(([name, { answers }]) => [name, answers])));
  // The last allowed action runs.
  expect(ran).toEqual(Object.fromEntries(Object.entries(EXITS).map(([name, { answers }]) => [name, Object.values(answers).some((answer) => answer.startsWith("works")) ? "succeeded" : "none"])));
}, TIMEOUT_MS);

// `switch-check.ts` reads the limit through a live import binding.
async function withPathLimit(paths: number, body: () => Promise<void>): Promise<void> {
  const real = { ...limits };
  mock.module("../../src/contracts/limits", () => ({ ...real, DISCARD_CHECK_PATHS: paths }));
  try {
    await body();
  } finally {
    mock.module("../../src/contracts/limits", () => real);
  }
}

caseTest("T035", "017 contract Δ4: above the path limit, Skip and Abort say that the check is incomplete, name the edits, and refuse a stale review", SHELL, async () => {
  const h = hostFor("limit");
  const from = wayRepo(h, "case of a file");
  await withPathLimit(0, async () => {
    const got: Record<string, string[]> = {};
    for (const [stop, { actions }] of Object.entries(STOPS)) for (const action of actions) {
      got[`${stop}, ${action}`] = [];
      for (const local of ["none", "edited", "untracked"] as const) got[`${stop}, ${action}`]!.push(await wayOf(h, from, "case of a file", stop, action, local));
    }
    // Git refuses a file in the way, except at the hard reset of a rebase.
    const kept = ["succeeded, unchecked, as Git", "failed, unchecked, kept", "failed, unchecked, kept"];
    expect(got).toEqual({
      "pick of several, skip": kept,
      "pick of several, abort": kept,
      "pick of one, abort": kept,
      "merge, abort": kept,
      "rebase, skip": [kept[0]!, "failed, names KEEP.txt, unchecked, kept", "failed, names KEEP.txt, unchecked, kept"],
      "rebase, abort": [kept[0]!, "succeeded, names KEEP.txt, unchecked, LOST", "succeeded, names KEEP.txt, unchecked, LOST"],
      "revert, abort": kept,
    });

    const repo = `${h.root}/stale`;
    h.copy(from, repo);
    refreshIndex(h, repo);
    gitRun(h, repo, ["merge", "topic"], { allowExit: [1], env: INTEGRATE_ENV });
    await withSync("limit-stale", async (service) => {
      const r = await register(service, repo);
      const review = await reviewSync(service, r, { action: "abort" });
      expect(review.result!.plan).toMatchObject({ laterUnchecked: true });
      h.write(`${repo}/f.txt`, "later\n");
      const run = await service.response(sendSync(service, r, review.result!.syncReviewToken!));
      expect({ state: run.state, code: run.code, file: h.read(`${repo}/f.txt`)!.toString() }).toEqual({ state: "failed", code: "STALE_REVIEW", file: "later\n" });
    });
  });
}, TIMEOUT_MS);

// Git matches only ASCII letters in any case, and the file system also matches other letters. So Git lists nothing below `ä` for the path `Ä`.
// `gone`: the stopped commit deletes the file `Ä`. `folder`: it makes `Ä` a folder. `short`: as `gone`, for a file whose name is the short name of the folder of the user. The Abort of a revert writes the state before the revert, so its commit goes the other way.
async function letterOf(h: GitHost, letter: "gone" | "folder" | "short", stop: string, action: "skip" | "abort", local: "none" | "ignored" | "repository"): Promise<string> {
  const repo = `${h.root}/letter-${++copies}`;
  const [name, twin] = letter === "short" ? ["LONGNA~1", "longname folder"] : ["Ä", "ä"];
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
  for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) gitRun(h, repo, ["config", key, value]);
  h.write(`${repo}/.git/info/exclude`, "*.log\ninner/\n");
  const git = (...args: string[]) => void gitRun(h, repo, args);
  const commit = (text: string) => (h.write(`${repo}/f.txt`, text), git("add", "-A"), git("commit", "-q", "-m", text.trim()));
  const file = () => (rmSync(native(`${repo}/${name}`), { recursive: true, force: true }), h.write(`${repo}/${name}`, "a\n"));
  const other = () => (rmSync(native(`${repo}/${name}`), { recursive: true, force: true }), letter === "folder" && (mkdirSync(native(`${repo}/${name}`)), h.write(`${repo}/${name}/x.txt`, "x\n")));
  const [before, after] = stop === "revert" ? [other, file] : [file, other];
  mkdirSync(native(`${repo}/Ü`));
  h.write(`${repo}/Ü/ö.txt`, "o\n");
  before();
  commit("b\n");
  git("checkout", "-q", "-b", "topic");
  after();
  rmSync(native(`${repo}/Ü/ö.txt`));
  h.write(`${repo}/Ü.txt`, "u\n");
  commit("s\n");
  h.write(`${repo}/z.txt`, "z\n");
  commit("s\n");
  git("checkout", "-q", "-b", "undo");
  commit("u\n");
  git("checkout", "-q", "main");
  commit("m\n");
  for (const args of STOPS[stop]!.stop) gitRun(h, repo, args, { allowExit: [0, 1], env: INTEGRATE_ENV });
  expect(unmergedPaths(h, repo)).toEqual(["f.txt"]);
  const mine = `${repo}/${twin}/${local === "repository" ? "inner/mine.txt" : "mine.log"}`;
  if (local !== "none") {
    if (existsSync(native(`${repo}/${name}`))) {
      renameSync(native(`${repo}/${name}`), native(`${repo}/tmp`));
      renameSync(native(`${repo}/tmp`), native(`${repo}/${twin}`));
    } else mkdirSync(native(`${repo}/${twin}`));
    if (local === "repository") gitRun(h, repo, ["init", "-q", `${twin}/inner`]);
    h.write(mine, "mine\n");
  }
  let said = "";
  await withSync(`letter-${copies}`, async (service) => {
    const r = await register(service, repo);
    const review = await reviewSync(service, r, { action });
    const result = review.result as { reason?: string; paths?: string[]; plan?: { laterUnchecked?: true }; syncReviewToken?: string };
    if (review.state !== "succeeded") said = `refused ${result.paths?.join(" ") ?? result.reason ?? review.code}`;
    else said = `${(await service.response(sendSync(service, r, result.syncReviewToken!))).state}${result.plan!.laterUnchecked ? ", unchecked" : ""}`;
  });
  return local === "none" ? said : `${said}, ${h.read(mine)?.toString() === "mine\n" ? "kept" : "LOST"}`;
}

for (const letter of ["gone", "folder", "short"] as const) {
  caseTest("T035", `010 FR-044: Skip and Abort ask when a folder in the way has the name under another spelling: ${letter}`, SHELL, async () => {
    const h = hostFor("letters");
    if (letter === "short") {
      mkdirSync(native(`${h.root}/longname folder`));
      if (!existsSync(native(`${h.root}/LONGNA~1`))) return console.log("SKIP: this drive makes no short names");
    }
    // Without a folder at the path, the other names that are not ASCII give no warning. Git does not tell the spelling of a folder that it tracks, so that folder always asks.
    const want = { none: letter === "folder" ? "succeeded, unchecked" : "succeeded", ignored: "succeeded, unchecked, LOST", repository: "succeeded, unchecked, LOST" };
    for (const [stop, action] of [["pick of several", "skip"], ["pick of several", "abort"], ["rebase", "skip"], ["merge", "abort"], ["revert", "abort"]] as const) {
      const at = { stop, action };
      expect({ ...at, none: await letterOf(h, letter, stop, action, "none"), ignored: await letterOf(h, letter, stop, action, "ignored"), repository: await letterOf(h, letter, stop, action, "repository") }).toEqual({ ...at, ...want });
    }
  }, TIMEOUT_MS);
}
