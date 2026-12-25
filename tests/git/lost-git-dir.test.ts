// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// A registered repository whose `.git` is gone or names another repository. Each run then refuses before Git starts.
// Every case nests the repository in a folder of another one, the outer repository. The oracle is the state of the outer repository, read by a fresh Git.
// Control mutations: the double without the identity compare, the double without the ceiling, and `commit` of registration.ts without the path match. Each one turns a case red.

import { expect } from "bun:test";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { isWindows } from "../../src/contracts/native-path";
import { printOrigin } from "../origin";
import type { BackgroundResult } from "../../src/git-service/background-fetch";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { workingFileDigests } from "./git-oracle";
import { git, gitText } from "./hunk-harness";
import { caseTest, type RegistrationResult, type Service, type ServiceResponse, type WorkspaceResult } from "./service-harness";
import { nativeEnv } from "./remote-fixtures";
import { reviewed, sync, until, withSync } from "./sync-harness";

for (const module of ["registration", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const SHELL = ["shell-double"] as const;
const outcome = (r: { state: string; code?: string }) => ({ state: r.state, code: r.code });

let builds = 0;
function repo(dir: string, name: string): string {
  mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  writeFileSync(join(dir, "f.txt"), `${name}\n`);
  git(dir, ["add", "f.txt"]);
  git(dir, ["commit", "-q", "-m", name]);
  return dir;
}

// The outer repository holds a dirty and a staged file, so a stage, a commit, a discard, and a hard reset all have work there.
function dirty(dir: string): void {
  writeFileSync(join(dir, "f.txt"), "edited\n");
  writeFileSync(join(dir, "staged.txt"), "staged\n");
  git(dir, ["add", "staged.txt"]);
}

type Kind = "submodule" | "nested" | "worktree";
interface Fixture {
  outer: string;
  inner: string;
}
function fixture(kind: Kind): Fixture {
  const root = fixtureDir(`lost-git-dir-${++builds}`);
  const outer = repo(join(root, "outer"), "outer");
  const inner = join(outer, "libs", "inner");
  if (kind === "nested") repo(inner, "inner");
  else if (kind === "worktree") git(outer, ["worktree", "add", "-q", "-b", "side", inner]);
  else {
    const source = repo(join(root, "source"), "source");
    git(outer, ["-c", "protocol.file.allow=always", "submodule", "--quiet", "add", source, "libs/inner"]);
    git(outer, ["commit", "-q", "-m", "add"]);
  }
  dirty(outer);
  return { outer, inner };
}

const stateOf = (dir: string) => ({
  head: gitText(dir, ["symbolic-ref", "HEAD"]),
  refs: gitText(dir, ["for-each-ref", "--format=%(refname) %(objectname)"]),
  index: gitText(dir, ["ls-files", "--stage", "-z"]),
  files: workingFileDigests(dir),
});

const read = (service: Service, r: RegistrationResult) => service.readWorkspace(r.repositoryId, { refresh: true, check: "full" });
const at = (r: RegistrationResult, generation: number) => ({ repositoryId: r.repositoryId, repositoryGeneration: generation });

const reviewWorkbench = (service: Service, r: RegistrationResult, generation: number, payload: object) => service.request<{ workbenchToken: string }>("reviewWorkbench", payload, at(r, generation));
const runWorkbench = (service: Service, r: RegistrationResult, workbenchToken: string): Promise<ServiceResponse> => service.request("runWorkbench", { workbenchToken, start: true }, { repositoryId: r.repositoryId });

async function workbench(service: Service, r: RegistrationResult, generation: number, payload: object): Promise<ServiceResponse> {
  const review = await reviewWorkbench(service, r, generation, payload);
  return review.state === "succeeded" ? runWorkbench(service, r, review.result!.workbenchToken) : review;
}

async function commit(service: Service, r: RegistrationResult, w: WorkspaceResult): Promise<ServiceResponse> {
  const review = await service.request<{ reviewToken: string }>("reviewCommit", { snapshotId: w.snapshotId }, at(r, w.generation));
  if (review.state !== "succeeded") return review;
  return service.request("commit", { reviewToken: review.result!.reviewToken, message: "lost", confirmFullScope: true }, at(r, w.generation));
}

// The requests of a window that reads again after the loss, then acts. Each result is `[action, outcome]`.
async function act(service: Service, r: RegistrationResult, before: WorkspaceResult): Promise<[string, { state: string; code?: string }][]> {
  const fresh = await read(service, r);
  const w = fresh.result?.snapshotId === undefined ? before : fresh.result;
  const entry = w.entries.find((e) => e.path === "f.txt" && e.category === "unstaged");
  const ids = entry === undefined ? [] : [entry.entryId];
  const stage = () => service.request("applyFiles", { snapshotId: w.snapshotId, entryIds: ids, direction: "stage", kind: "selected" }, { repositoryId: r.repositoryId });
  const discard = () => workbench(service, r, w.generation, { snapshotId: w.snapshotId, action: "revert-files", entryIds: ids });
  const start = w.head.state === "unborn" ? "" : w.head.oid;
  return [
    ["read", outcome(fresh)],
    ["discard", outcome(await discard())],
    ["stage", outcome(await stage())],
    ["commit", outcome(await commit(service, r, w))],
    ["branch", outcome(await workbench(service, r, w.generation, { action: "create-branch", name: "lost", start, switchTo: false }))],
    ["reset", outcome(await workbench(service, r, w.generation, { action: "reset", target: start, mode: "hard" }))],
    ["history", outcome(await service.openHistory(r.repositoryId, w.generation))],
  ];
}

async function open(service: Service, dir: string): Promise<{ r: RegistrationResult; w: WorkspaceResult }> {
  const r = await service.register(dir);
  const trust = await service.readTrust(r.repositoryId);
  if (Object.values(trust.result!.approvalRequired).some(Boolean)) expect((await service.approveTrust(r.repositoryId)).state).toBe("succeeded");
  const w = await read(service, r);
  expect(outcome(w)).toEqual({ state: "succeeded", code: undefined });
  return { r, w: w.result! };
}

const drop = (f: Fixture) => rmSync(join(f.inner, ".git"), { recursive: true });
// The codes other than REPOSITORY_UNAVAILABLE come last. A damaged Git directory keeps its identity, so Git starts, and the ceiling makes it fail.
const LOSSES: [string, Kind, (f: Fixture) => void, Record<string, string>?][] = [
  ["a submodule after deinit", "submodule", (f) => void git(f.outer, ["submodule", "--quiet", "deinit", "-f", "libs/inner"])],
  ["a submodule without its .git file", "submodule", drop],
  ["a repository without its .git folder", "nested", drop],
  ["a repository with a damaged HEAD", "nested", (f) => renameSync(join(f.inner, ".git", "HEAD"), join(f.inner, ".git", "HEAD-gone")), { stage: "GIT_FAILED" }],
  ["a linked worktree without its .git file", "worktree", drop],
  ["a submodule whose .git is another repository", "submodule", (f) => (drop(f), void repo(f.inner, "other"))],
  ["a repository whose .git folder is another repository", "nested", (f) => (drop(f), void repo(f.inner, "other"))],
];
for (const [name, kind, lose, codes = {}] of LOSSES)
  caseTest("lost-git-dir", `${name} never acts on the outer repository`, SHELL, async () => {
    const f = fixture(kind);
    await withSync(`lost-${builds}`, async (service) => {
      // The dirty file gives the read before the loss an entry to act on.
      writeFileSync(join(f.inner, "f.txt"), "edited inner\n");
      const { r, w } = await open(service, f.inner);
      lose(f);
      expect(existsSync(f.inner)).toBe(true);
      const outer = stateOf(f.outer);
      const results = await act(service, r, w);
      expect({ codes: results.map(([action, { code }]) => [action, code]), outer: stateOf(f.outer) }).toEqual({ codes: results.map(([action]) => [action, codes[action] ?? "REPOSITORY_UNAVAILABLE"]), outer });
    });
  });

// The review comes before the loss, so the run is the first Git after it. `Undo last commit` is a mixed reset.
const second = (dir: string) => (writeFileSync(join(dir, "f.txt"), "second\n"), git(dir, ["commit", "-q", "-am", "second"]));
const REVIEWED: [string, (dir: string) => void, (s: Service, r: RegistrationResult, w: WorkspaceResult) => Promise<() => Promise<ServiceResponse>>][] = [
  [
    "Undo last commit",
    second,
    async (s, r, w) => {
      const review = await reviewWorkbench(s, r, w.generation, { action: "reset", target: gitText(w.identity.worktreeRoot, ["rev-parse", "HEAD~1"]).trim(), mode: "mixed" });
      return () => runWorkbench(s, r, review.result!.workbenchToken);
    },
  ],
  [
    "a bisect mark",
    (dir) => (second(dir), git(dir, ["bisect", "start"]), git(dir, ["bisect", "bad"])),
    async (s, r, w) => {
      const review = await reviewWorkbench(s, r, w.generation, { action: "bisect-mark", commit: gitText(w.identity.worktreeRoot, ["rev-parse", "HEAD~1"]).trim(), mark: "good" });
      return () => runWorkbench(s, r, review.result!.workbenchToken);
    },
  ],
  [
    "a rebase Continue",
    (dir) => {
      git(dir, ["switch", "-q", "-c", "topic"]);
      writeFileSync(join(dir, "f.txt"), "topic\n");
      git(dir, ["commit", "-q", "-am", "topic"]);
      git(dir, ["switch", "-q", "main"]);
      second(dir);
      expect(() => git(dir, ["rebase", "-q", "main", "topic"])).toThrow();
      writeFileSync(join(dir, "f.txt"), "resolved\n");
      git(dir, ["add", "f.txt"]);
    },
    async (s, r) => {
      const { syncReviewToken } = await reviewed(s, r, { action: "continue" });
      return () => sync(s, r, syncReviewToken);
    },
  ],
];
for (const [name, prepare, review] of REVIEWED)
  caseTest("lost-git-dir", `${name} that was reviewed before the loss refuses`, SHELL, async () => {
    const f = fixture("nested");
    prepare(f.inner);
    await withSync(`reviewed-${builds}`, async (service) => {
      const { r, w } = await open(service, f.inner);
      const run = await review(service, r, w);
      drop(f);
      const outer = stateOf(f.outer);
      const { code } = await run();
      expect({ code, outer: stateOf(f.outer) }).toEqual({ code: "REPOSITORY_UNAVAILABLE", outer });
    });
  });

caseTest("lost-git-dir", "a background fetch after the loss skips with one status line for each interval", SHELL, async () => {
  const f = fixture("nested");
  for (const dir of [f.inner, f.outer]) git(dir, ["remote", "add", "origin", f.outer]);
  let due = () => {};
  const results: BackgroundResult[] = [];
  const background = {
    now: () => 0,
    setTimer: (run: () => void) => ((due = run), () => {}),
    networkFacts: async () => ({ profile: true, costType: "unrestricted" as const, roaming: false, overDataLimit: false, backgroundRestricted: false, visible: true, minimized: false }),
    emit: (x: BackgroundResult) => void results.push(x),
  };
  await withSync(
    `background-${builds}`,
    async (service) => {
      const { r } = await open(service, f.inner);
      service.background!.configure({ enabled: true, minutes: 5, remotes: "default", sshClient: "git" });
      service.background!.setTarget(r.repositoryId);
      drop(f);
      const outer = stateOf(f.outer);
      for (const n of [1, 2]) {
        due();
        await until(() => results.length === n, "a background result", 60_000);
      }
      expect(results.map((x) => [x.outcome, x.reason])).toEqual([["skipped", "review"], ["skipped", "review"]]);
      expect(service.runner.calls.some((c) => c.arguments.includes("fetch"))).toBe(false);
      expect(stateOf(f.outer)).toEqual(outer);
    },
    { background },
  );
});

// Each healthy layout still works on its own repository. Each entry builds one and gives the folder to open.
const slashes = (path: string) => path.replaceAll("\\", "/");
function rewriteGitFile(dir: string, edit: (path: string) => string): string {
  const file = join(dir, ".git");
  writeFileSync(file, `gitdir: ${slashes(edit(readFileSync(file, "utf8").slice("gitdir: ".length).trimEnd()))}\n`);
  return dir;
}
function own(extra: string[], name?: string): string {
  const root = fixtureDir(`layout-${++builds}`);
  const dir = join(root, name ?? "own");
  mkdirSync(dir);
  git(dir, ["init", "-q", "-b", "main", ...extra]);
  // An object path below a long folder passes MAX_PATH.
  if (name !== undefined) git(dir, ["config", "core.longpaths", "true"]);
  writeFileSync(join(dir, "f.txt"), "own\n");
  git(dir, ["add", "f.txt"]);
  git(dir, ["commit", "-q", "-m", "own"]);
  return dir;
}
const LAYOUTS: [string, () => string][] = [
  ["a linked worktree", () => fixture("worktree").inner],
  ["a linked worktree with a relative .git file", () => ((dir) => rewriteGitFile(dir, (path) => relative(dir, path)))(fixture("worktree").inner)],
  ["a submodule with a relative .git file", () => fixture("submodule").inner],
  ["a submodule with an absolute .git file", () => ((dir) => rewriteGitFile(dir, (path) => join(dir, path)))(fixture("submodule").inner)],
  [
    "core.worktree in a folder below .git",
    () => {
      const dir = own([]);
      mkdirSync(join(dir, "src"));
      renameSync(join(dir, "f.txt"), join(dir, "src", "f.txt"));
      git(dir, ["config", "core.worktree", "../src"]);
      return join(dir, "src");
    },
  ],
  ["a separate Git folder", () => own(["--separate-git-dir", "../git-folder"])],
  [
    "a worktree of a bare repository",
    () => {
      const dir = own([]);
      git(dir, ["clone", "-q", "--bare", ".", "../bare.git"]);
      git(join(dir, "..", "bare.git"), ["worktree", "add", "-q", "-b", "side", "../bare-side"]);
      return join(dir, "..", "bare-side");
    },
  ],
  ["a reftable repository", () => own(["--ref-format=reftable"])],
  ["a path with 217 characters", () => own([], "n".repeat(217 - fixtureDir(`layout-${builds + 1}`).length - 1))],
  [
    "a junction",
    () => {
      const { outer } = fixture("nested");
      symlinkSync(outer, `${outer}-link`, "junction");
      return join(`${outer}-link`, "libs", "inner");
    },
  ],
];
async function usable(dir: string, local = dir, options: Parameters<typeof withSync>[2] = {}, noDiscard?: string): Promise<void> {
  await withSync(`layout-${builds}`, async (service) => {
    writeFileSync(join(dir, "f.txt"), "edited inner\n");
    const { r, w } = await open(service, dir);
    const codes = Object.fromEntries((await act(service, r, w)).map(([action, { code }]) => [action, code]));
    // The discard leaves no edit, so the stage and the commit after it have no work.
    const { read: first, discard, branch, reset, history } = codes;
    expect({ first, discard, branch, reset, history }).toEqual({ first: undefined, discard: noDiscard, branch: undefined, reset: undefined, history: undefined });
    expect(gitText(local, ["rev-parse", "refs/heads/lost"])).toBe(gitText(local, ["rev-parse", "HEAD"]));
    expect(readFileSync(join(dir, "f.txt"), "utf8")).not.toBe("edited inner\n");
  }, options);
}
for (const [name, build] of LAYOUTS) caseTest("lost-git-dir", `${name} works`, SHELL, () => usable(build()));

if (isWindows) {
  for (const atRoot of [false, true])
    caseTest("lost-git-dir", `a subst drive with the repository ${atRoot ? "at its root" : "in a folder"} works`, SHELL, async () => {
      const { inner } = fixture("nested");
      const drive = [..."ZYXWVUTSRQP"].map((c) => `${c}:`).find((d) => !existsSync(`${d}\\`))!;
      expect(Bun.spawnSync(["subst", drive, atRoot ? inner : join(inner, "..")]).exitCode).toBe(0);
      try {
        await usable(atRoot ? `${drive}\\` : `${drive}\\inner`);
      } finally {
        Bun.spawnSync(["subst", drive, "/D"]);
      }
    });

  caseTest("lost-git-dir", "a UNC path works with its safe.directory entry, and Git refuses it without one", SHELL, async () => {
    const { inner } = fixture("nested");
    const unc = `\\\\localhost\\${inner[0]}$${inner.slice(2)}`;
    if (!existsSync(unc)) return void console.log("SKIP UNC: missing capability administrative-share (unverified)");
    await withSync("unsafe", async (service) => {
      const refused = await service.chooseRepository(unc);
      expect(refused).toMatchObject({ code: "REPOSITORY_UNAVAILABLE", result: { outputTail: expect.stringContaining("safe.directory") } });
    });
    const global = `${inner}-global`;
    writeFileSync(global, "[user]\n\tname = T\n\temail = t@example.invalid\n[safe]\n\tdirectory = *\n");
    // The review of a discard cannot read the file facts of a UNC folder, with or without the repository binding.
    await usable(unc, inner, { environment: nativeEnv({ GIT_CONFIG_GLOBAL: global }) }, "WORKBENCH_UNAVAILABLE");
  });
}

// The registered paths after a move of the same Git directory or worktree. NTFS keeps the file ID on a rename, so an identity match alone returns the old paths.
const MOVES: [string, Kind, (f: Fixture) => string][] = [
  [
    "absorbgitdirs",
    "nested",
    (f) => {
      git(f.outer, ["submodule", "--quiet", "add", "./libs/inner", "libs/inner"]);
      git(f.outer, ["submodule", "absorbgitdirs"]);
      return f.inner;
    },
  ],
  [
    "worktree move",
    "worktree",
    (f) => {
      git(f.outer, ["worktree", "move", "libs/inner", "libs/moved"]);
      return join(f.outer, "libs", "moved");
    },
  ],
];
for (const [name, kind, move] of MOVES)
  caseTest("lost-git-dir", `a new open after ${name} works on the new paths`, SHELL, async () => {
    const f = fixture(kind);
    await withSync(
      `moved-${builds}`,
      async (s) => {
        await open(s, f.inner);
        const { w } = await open(s, move(f));
        const [root, gitDirectory] = gitText(w.identity.worktreeRoot, ["rev-parse", "--show-toplevel", "--absolute-git-dir"]).trim().split("\n");
        expect({ root: w.identity.worktreeRoot, gitDirectory: w.identity.gitDirectory }).toEqual({ root: root!, gitDirectory: gitDirectory! });
      },
      // The watcher holds the worktree folder open on Windows, so Git could not move it.
      { watchHints: false },
    );
  });

caseTest("lost-git-dir", "a submodule update after deinit works without a new open", SHELL, async () => {
  const f = fixture("submodule");
  await withSync(`back-${builds}`, async (service) => {
    const { r, w } = await open(service, f.inner);
    git(f.outer, ["submodule", "--quiet", "deinit", "-f", "libs/inner"]);
    git(f.outer, ["-c", "protocol.file.allow=always", "submodule", "--quiet", "update", "--init"]);
    const again = await read(service, r);
    expect({ ...outcome(again), head: again.result?.head.state }).toEqual({ state: "succeeded", code: undefined, head: "detached" });
    expect(again.result!.identity).toEqual(w.identity);
  });
});
