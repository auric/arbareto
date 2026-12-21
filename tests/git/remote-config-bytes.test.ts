// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T098: no remote action that can carry credentials changes a Git configuration file (FR-056, SC-006, constitution I and IV).
// The remote is the loopback HTTP fixture with Basic sign-in, and an owned script answers as the credential helper.
// `setDefaultPullAction` never reaches the service. Its case is `set_default_pull_action_writes_only_the_settings_file_and_no_git_configuration` in `src-tauri/src/service.rs`.

import { expect } from "bun:test";
import { mkdirSync } from "node:fs";
import { printOrigin } from "../origin";
import { startHttpRemote } from "../support/http-remote";
import { FIXTURE_HOME, useFixtureRoot } from "./fixture-root";
import { describeGit, fixtureGitPath } from "./git-binary";
import { buildCredentialRemote, fc, gitOut, gitPaths, gitRun, HTTP_PASSWORD, HTTP_USER, importStream, nativeEnv, refMap, revParse, type GitHost } from "./remote-fixtures";
import { caseTest, type Service } from "./service-harness";
import { gitExe, helperGlobal, hostFor, native, register, run, TIMEOUT_MS, withSync } from "./sync-harness";

useFixtureRoot();
for (const module of ["clone", "remote-delete"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);

const TASK = "T098";
const SHELL = ["shell-double"] as const;
const SUCCEEDED = { state: "succeeded", code: undefined };
const outcome = (r: { state: string; code?: string }) => ({ state: r.state, code: r.code });

interface Site {
  h: GitHost;
  url: string;
  bare: string;
  env: Record<string, string>;
  system: string;
  global: string;
  requests: () => number;
}

// Each scope has its own owned file with content. `nativeEnv` sets `GIT_CONFIG_NOSYSTEM`, which hides the system scope, so this environment drops it.
async function withSite(name: string, body: (s: Site, service: Service) => Promise<void>): Promise<void> {
  const h = hostFor(name);
  const project = `${h.root}/http`;
  mkdirSync(native(project), { recursive: true });
  const bare = buildCredentialRemote(h, project);
  const system = native(`${h.root}/system.gitconfig`);
  h.write(system, "[core]\n\tlongpaths = true\n");
  const global = helperGlobal(h, HTTP_USER, HTTP_PASSWORD);
  const env = nativeEnv({ GIT_CONFIG_GLOBAL: global, GIT_CONFIG_SYSTEM: system, GIT_CONFIG_NOSYSTEM: undefined });
  const server = startHttpRemote({ git: fixtureGitPath(gitExe()), projectRoot: project, user: HTTP_USER, password: HTTP_PASSWORD, env: nativeEnv() });
  try {
    await withSync(name, (service) => body({ h, url: `${server.url}/cred.git`, bare, env, system, global, requests: () => server.requests() }, service), { environment: env });
  } finally {
    await server.stop();
  }
}

// The bytes of each file that Git reads, and of each default path of a scope. Null is an absent file.
function configBytes(s: Site, repo?: string): Record<string, string | null> {
  const fields = gitOut(s.h, repo ?? s.h.root, ["config", "list", "--show-scope", "--show-origin", "-z"], { env: { ...s.env, GIT_CONFIG_NOSYSTEM: undefined } }).split("\0");
  const paths = new Set([s.system, s.global, `${FIXTURE_HOME}/.gitconfig`, `${FIXTURE_HOME}/.config/git/config`].map(native));
  const scopes = new Set<string>();
  // git-config(1) `-z`: scope, origin, and `key\nvalue` each end with a NUL. A `file:` origin of the local scope is relative to the repository.
  for (let i = 0; i + 2 < fields.length; i += 3) {
    scopes.add(fields[i]!);
    const origin = fields[i + 1]!;
    if (!origin.startsWith("file:")) throw new Error(`a configuration origin that is no file: ${origin}`);
    if (fields[i] === "system" || fields[i] === "global") paths.add(native(origin.slice("file:".length)));
  }
  if (repo !== undefined) for (const path of gitPaths(s.h, repo, ["config", "config.worktree"])) paths.add(native(path));
  expect([...scopes].sort()).toEqual(repo === undefined ? ["global", "system"] : ["global", "local", "system", "worktree"]);
  return Object.fromEntries([...paths].map((path) => [path, s.h.read(path)?.toString("latin1") ?? null]));
}

// A clone on `main` with a configuration file in the worktree scope, and the remote branches `main` and `topic`.
function cloneOf(s: Site): string {
  importStream(s.h, s.bare, [fc({ mark: 2, ref: "refs/heads/topic", message: "topic\n", files: { "topic.txt": "topic\n" } })]);
  const repo = `${s.h.root}/repo`;
  gitRun(s.h, s.h.root, ["clone", "-q", "--", s.bare, repo]);
  gitRun(s.h, repo, ["remote", "set-url", "origin", s.url]);
  gitRun(s.h, repo, ["config", "extensions.worktreeConfig", "true"]);
  gitRun(s.h, repo, ["config", "--worktree", "core.quotePath", "false"]);
  return repo;
}

const commit = (s: Site, repo: string, message: string) => gitRun(s.h, repo, ["commit", "-q", "--allow-empty", "-m", message]);
const remoteRef = (s: Site, ref: string) => (refMap(s.h, s.bare) as Record<string, string | undefined>)[ref];

describeGit("remote actions keep every Git configuration byte (T098)", () => {
  caseTest(TASK, "fetch, pull, push, force push with lease, and remote branch delete change no configuration byte in any scope; Set upstream appends only its branch section", SHELL, async () => {
    await withSite("t098-sync", async (s, service) => {
      const repo = cloneOf(s);
      const r = await register(service, repo);
      const before = configBytes(s, repo);
      const local = native(gitPaths(s.h, repo, ["config"])[0]!);
      // The system file, the named global file, `$HOME/.gitconfig`, the local file, and the worktree file. `$XDG_CONFIG_HOME/git/config` is absent.
      expect(Object.values(before).map((bytes) => bytes !== null).sort()).toEqual([false, true, true, true, true, true]);

      // Runs one action over HTTP and gives the configuration after it.
      const act = async (action: string, payload: object) => {
        const requests = s.requests();
        expect({ action, ...outcome(await run(service, r, payload)) }).toEqual({ action, ...SUCCEEDED });
        expect(s.requests()).toBeGreaterThan(requests);
        return { action, config: configBytes(s, repo) };
      };

      const advance = (path: string) => importStream(s.h, s.bare, [fc({ mark: 2, ref: "refs/heads/main", message: `${path}\n`, from: 1, files: { [path]: "x\n" } })], { marksIn: new Map([[1, revParse(s.h, s.bare, "refs/heads/main")]]) }).get(2)!;

      const fetched = advance("fetched.txt");
      expect(await act("fetch", { action: "fetch" })).toEqual({ action: "fetch", config: before });
      expect(revParse(s.h, repo, "refs/remotes/origin/main")).toBe(fetched);

      const pulled = advance("pulled.txt");
      expect(await act("pull", { action: "pull" })).toEqual({ action: "pull", config: before });
      expect(revParse(s.h, repo, "HEAD")).toBe(pulled);

      commit(s, repo, "pushed");
      expect(await act("push", { action: "push" })).toEqual({ action: "push", config: before });
      expect(remoteRef(s, "refs/heads/main")).toBe(revParse(s.h, repo, "HEAD"));

      gitRun(s.h, repo, ["commit", "-q", "--amend", "--allow-empty", "-m", "forced"]);
      expect(await act("force push", { action: "force-push" })).toEqual({ action: "force push", config: before });
      expect(remoteRef(s, "refs/heads/main")).toBe(revParse(s.h, repo, "HEAD"));

      expect(await act("remote branch delete", { action: "delete-remote-branch", ref: "refs/remotes/origin/topic" })).toEqual({ action: "remote branch delete", config: before });
      expect(remoteRef(s, "refs/heads/topic")).toBeUndefined();

      gitRun(s.h, repo, ["checkout", "-q", "-b", "fresh"]);
      const pushed = await act("push with Set upstream", { action: "push", destination: { remote: "origin", branch: "fresh", setUpstream: true } });
      expect(pushed.config).toEqual({ ...before, [local]: `${before[local]}[branch "fresh"]\n\tremote = origin\n\tmerge = refs/heads/fresh\n` });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "clone changes no system or global byte, and the new repository configuration equals the file of Git's own clone", SHELL, async () => {
    await withSite("t098-clone", async (s, service) => {
      const oracle = `${s.h.root}/oracle`;
      // The HTTP fixture answers from this process, so a synchronous Git would wait for itself.
      const git = Bun.spawn([fixtureGitPath(gitExe()), "clone", "-q", "--no-recurse-submodules", "--", s.url, native(oracle)], { cwd: native(s.h.root), env: s.env, stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: 60_000 });
      expect(await git.exited).toBe(0);
      const before = configBytes(s);
      const destination = `${s.h.root}/cloned`;
      const requests = s.requests();
      const ids = service.runner.addClone(native(destination), s.url);
      const response = await service.response(service.send("clone", { url: s.url, ...ids }), 120_000);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(s.requests()).toBeGreaterThan(requests);
      expect(configBytes(s)).toEqual(before);
      const files = (repo: string) => gitPaths(s.h, repo, ["config", "config.worktree"]).map((path) => s.h.read(path)?.toString("latin1") ?? null);
      expect(files(destination)).toEqual(files(oracle));
      expect(files(destination)[0]).toContain(s.url);
    });
  }, TIMEOUT_MS);
});
