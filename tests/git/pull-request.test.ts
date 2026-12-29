// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 T010 (Windows part) and T039: `reviewPullRequest` on real disposable repositories (spec FR-024 to FR-028). No test contacts a remote.
// Every remote URL is configuration only, and every remote-tracking ref comes from `update-ref`.
// Control mutation: `tracking` is `record.push || null`, the `%(push)` rule. The fork case with `simple` turns red.

import { expect, test } from "bun:test";
import { ReviewPullRequestResult } from "../../src/contracts/pull-request";
import type { GitCall, GitExit, GitRunner } from "../../src/git-service/git-runner";
import type { ObserveContext } from "../../src/git-service/hunk-publish";
import { reviewPullRequest } from "../../src/git-service/pull-request";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { withService } from "./hunk-harness";
import { caseTest } from "./service-harness";
import { describeGit } from "./git-binary";
import { gitOut, gitRun, setConfig, type GitHost } from "./remote-fixtures";
import { hostFor, TIMEOUT_MS } from "./sync-harness";

printOrigin("../../src/git-service/pull-request.ts", import.meta.dir);
printOrigin("../../src/git-service/session.ts", import.meta.dir);
useFixtureRoot();

type Config = readonly (readonly [string, string])[];
const URL_OR = "https://github.com/o/r.git";
const page = (branch: string, base = "main", repo = "o/r") => `https://github.com/${repo}/compare/${base}...${branch}?quick_pull=1`;
const TRACKS: Config = [["branch.topic.remote", "origin"], ["branch.topic.merge", "refs/heads/topic"]];

// `main` and `topic` exist locally and on `origin`. `origin/HEAD` names `main`.
function fixture(name: string, config: Config = TRACKS, url = URL_OR): { h: GitHost; repo: string } {
  const h = hostFor(`pr-${name}`);
  const repo = `${h.root}/repo`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
  gitRun(h, repo, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "base"]);
  gitRun(h, repo, ["branch", "-q", "topic"]);
  gitRun(h, repo, ["remote", "add", "--", "origin", url]);
  for (const ref of ["main", "topic"]) gitRun(h, repo, ["update-ref", `refs/remotes/origin/${ref}`, "refs/heads/main"]);
  gitRun(h, repo, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
  setConfig(h, repo, config);
  return { h, repo };
}

// T010: the push fields that Git gives for `topic`.
function pushFields({ h, repo }: { h: GitHost; repo: string }, label: string): string {
  const fields = gitOut(h, repo, ["for-each-ref", "--format=%(push:remotename)|%(push:remoteref)|%(push)", "refs/heads/topic"]).trim();
  console.log(`OBSERVATION T010: ${label} ${fields}`);
  return fields;
}

const READS = ["for-each-ref", "config list", "symbolic-ref", "remote get-url", "remote"];

// The runner starts the fixture Git with the arguments of the service. Each call must be one of the local reads.
async function review({ h, repo }: { h: GitHost; repo: string }, branch = "topic") {
  const runner = {
    async run(call: GitCall): Promise<GitExit> {
      const [command, sub] = call.arguments.filter((a) => a !== "--no-lazy-fetch" && a !== "--no-optional-locks") as [string, string?];
      expect(READS).toContain(["config", "remote"].includes(command) && sub !== undefined ? `${command} ${sub}` : command);
      expect(call.environmentPolicy).toBe("read");
      const { exitCode, stdout } = h.run(repo, [...call.arguments]);
      call.stdout.push(stdout);
      return { exitCode, activeDescendants: 0 };
    },
  } as unknown as GitRunner;
  const workspace = { objectFormat: "sha1", gitInstallationId: crypto.randomUUID(), repositoryId: crypto.randomUUID() };
  const fact = await reviewPullRequest({ runner, operationId: crypto.randomUUID(), signal: new AbortController().signal, workspace } as unknown as ObserveContext, branch);
  if (!("value" in fact)) return fact;
  expect(ReviewPullRequestResult.safeParse(fact.value).success).toBe(true);
  return fact.value;
}

const FORK: Config = [["remote.fork.url", "git@github.com:me/r.git"], ["remote.fork.fetch", "+refs/heads/*:refs/remotes/fork/*"]];
function withFork(name: string, config: Config) {
  const f = fixture(name, [...TRACKS, ...FORK, ...config]);
  for (const ref of ["main", "topic"]) gitRun(f.h, f.repo, ["update-ref", `refs/remotes/fork/${ref}`, "refs/heads/main"]);
  gitRun(f.h, f.repo, ["symbolic-ref", "refs/remotes/fork/HEAD", "refs/remotes/fork/main"]);
  return f;
}

describeGit("create pull request on real repositories", () => {
  test("a pushed branch gives the page URL, also with a detached HEAD", async () => {
    const f = fixture("plain");
    const expected = { url: page("topic"), remote: "origin", pushUrlCount: 1 };
    expect(await review(f)).toEqual(expected);
    gitRun(f.h, f.repo, ["checkout", "-q", "--detach"]);
    expect(await review(f)).toEqual(expected);
  }, TIMEOUT_MS);

  test("T010: the push fields of Git for each push.default value", async () => {
    const f = fixture("probe");
    console.log(`OBSERVATION T010: ${gitOut(f.h, f.repo, ["version"]).trim()}`);
    for (const [mode, push] of [["simple", "refs/remotes/origin/topic"], ["current", "refs/remotes/origin/topic"], ["upstream", "refs/remotes/origin/topic"], ["matching", "refs/remotes/origin/topic"], ["nothing", ""]] as const) {
      gitRun(f.h, f.repo, ["config", "push.default", mode]);
      expect(pushFields(f, `push.default=${mode}`)).toBe(`origin||${push}`);
      expect(await review(f)).toEqual(["matching", "nothing"].includes(mode) ? { code: "NO_PUSH_TARGET", remote: "origin" } : { url: page("topic"), remote: "origin", pushUrlCount: 1 });
    }
  }, TIMEOUT_MS);

  test("push.default upstream takes the name of the upstream branch", async () => {
    const f = fixture("upstream-name", [["branch.topic.remote", "origin"], ["branch.topic.merge", "refs/heads/other"], ["push.default", "upstream"]]);
    gitRun(f.h, f.repo, ["update-ref", "refs/remotes/origin/other", "refs/heads/main"]);
    expect(await review(f)).toMatchObject({ url: page("other") });
  }, TIMEOUT_MS);

  test("a push refspec and a fetch refspec with another destination give the name on the remote", async () => {
    const f = fixture("refspecs", [...TRACKS, ["remote.origin.push", "refs/heads/*:refs/heads/me/*"]]);
    gitRun(f.h, f.repo, ["update-ref", "refs/remotes/origin/me/topic", "refs/heads/main"]);
    expect(await review(f)).toMatchObject({ url: page("me/topic") });

    const g = fixture("fetch-map", TRACKS);
    gitRun(g.h, g.repo, ["config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/x/*"]);
    for (const ref of ["main", "topic"]) gitRun(g.h, g.repo, ["update-ref", `refs/remotes/origin/x/${ref}`, "refs/heads/main"]);
    // No fetch refspec maps the present target of `origin/HEAD`.
    expect(await review(g)).toEqual({ code: "NO_REMOTE_HEAD", remote: "origin" });
    gitRun(g.h, g.repo, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/x/main"]);
    expect(await review(g)).toMatchObject({ url: page("topic") });
    expect(await review(g, "main")).toEqual({ code: "NO_PUSH_TARGET" });
    setConfig(g.h, g.repo, [["branch.main.remote", "origin"], ["branch.main.merge", "refs/heads/main"]]);
    expect(await review(g, "main")).toEqual({ code: "SAME_BRANCH", remote: "origin" });
  }, TIMEOUT_MS);

  test("a fork as the push remote for each push.default value", async () => {
    const onFork = { url: page("topic", "main", "me/r"), remote: "fork", pushUrlCount: 1 };
    // `git push` refuses `upstream` here. The remote decides the target of `matching` at push time.
    const none = { code: "NO_PUSH_TARGET" as const, remote: "fork" };
    const cases = [["", "", onFork], ["simple", "", onFork], ["current", "refs/remotes/fork/topic", onFork], ["upstream", "refs/remotes/origin/topic", none], ["matching", "refs/remotes/fork/topic", none]] as const;
    for (const key of ["branch.topic.pushRemote", "remote.pushDefault"]) {
      const f = withFork(key === "remote.pushDefault" ? "default" : "branch", [[key, "fork"]]);
      for (const [mode, push, expected] of cases) {
        if (mode !== "") gitRun(f.h, f.repo, ["config", "push.default", mode]);
        expect(pushFields(f, `${key}=fork push.default=${mode || "unset"}`)).toBe(`fork||${push}`);
        expect(await review(f)).toEqual(expected);
      }
    }
  }, TIMEOUT_MS);

  test("a branch that is not on the fork gives NOT_PUSHED", async () => {
    const f = withFork("fork-gone", [["branch.topic.pushRemote", "fork"]]);
    gitRun(f.h, f.repo, ["update-ref", "-d", "refs/remotes/fork/topic"]);
    expect(await review(f)).toEqual({ code: "NOT_PUSHED", remote: "fork" });
    // No fetch refspec maps the branch.
    gitRun(f.h, f.repo, ["config", "remote.fork.fetch", "+refs/heads/main:refs/remotes/fork/main"]);
    expect(await review(f)).toEqual({ code: "NOT_PUSHED", remote: "fork" });
  }, TIMEOUT_MS);

  test("a branch without an upstream: the tracking ref of the proposal decides", async () => {
    const f = fixture("no-upstream", [["push.default", "current"]]);
    expect(await review(f)).toEqual({ url: page("topic"), remote: "origin", pushUrlCount: 1 });
    gitRun(f.h, f.repo, ["update-ref", "-d", "refs/remotes/origin/topic"]);
    expect(await review(f)).toEqual({ code: "NOT_PUSHED", remote: "origin" });
  }, TIMEOUT_MS);

  test("a tracking ref with two sources gives NO_PUSH_TARGET", async () => {
    const f = withFork("two-remotes", [["branch.topic.pushRemote", "fork"]]);
    gitRun(f.h, f.repo, ["config", "remote.fork.fetch", "+refs/heads/*:refs/remotes/origin/*"]);
    expect(await review(f)).toEqual({ code: "NO_PUSH_TARGET", remote: "fork" });
    const g = fixture("two-branches", [...TRACKS, ["remote.origin.fetch", "+refs/heads/other:refs/remotes/origin/topic"]]);
    gitRun(g.h, g.repo, ["config", "--add", "remote.origin.fetch", "+refs/heads/topic:refs/remotes/origin/topic"]);
    expect(await review(g)).toEqual({ code: "NO_PUSH_TARGET", remote: "origin" });
  }, TIMEOUT_MS);

  // Control mutation: skip the read of `refs/remotes/<remote>/HEAD`.
  test("a default branch that is gone after a prune gives NO_REMOTE_HEAD", async () => {
    const f = fixture("dangling");
    gitRun(f.h, f.repo, ["update-ref", "-d", "refs/remotes/origin/main"]);
    expect(await review(f)).toEqual({ code: "NO_REMOTE_HEAD", remote: "origin" });
  }, TIMEOUT_MS);

  // Control mutation: count each refspec in `remoteBranchOf`.
  test("two fetch refspecs that map one branch are one source", async () => {
    const f = fixture("set-branches");
    for (const ref of ["topic", "main"]) gitRun(f.h, f.repo, ["remote", "set-branches", "--add", "origin", ref]);
    expect(await review(f)).toEqual({ url: page("topic"), remote: "origin", pushUrlCount: 1 });
  }, TIMEOUT_MS);

  // Control mutations: refuse each U+FFFD, and skip the line feed check.
  test("U+FFFD is a valid character, and an invalid UTF-8 name is not a branch name", async () => {
    const name = "a\uFFFDb";
    const f = fixture("replacement", []);
    gitRun(f.h, f.repo, ["branch", "-q", name]);
    setConfig(f.h, f.repo, [[`branch.${name}.remote`, "origin"], [`branch.${name}.merge`, `refs/heads/${name}`]]);
    gitRun(f.h, f.repo, ["update-ref", `refs/remotes/origin/${name}`, "refs/heads/main"]);
    expect(await review(f, name)).toMatchObject({ url: page("a%EF%BF%BDb") });
    const oid = gitOut(f.h, f.repo, ["rev-parse", "main"]).trim();
    f.h.write(`${f.repo}/.git/packed-refs`, Buffer.from(`${oid} refs/remotes/origin/b\xff\n`, "latin1"));
    f.h.write(`${f.repo}/.git/refs/remotes/origin/HEAD`, Buffer.from("ref: refs/remotes/origin/b\xff\n", "latin1"));
    expect(await review(f, name)).toEqual({ code: "MALFORMED_GIT_OUTPUT" });
  }, TIMEOUT_MS);

  test("a line feed in a push URL gives UNKNOWN_URL_FORM", async () => {
    for (const key of ["url", "pushurl"]) {
      const f = fixture(`line-feed-${key}`);
      gitRun(f.h, f.repo, ["config", `remote.origin.${key}`, "https://github.com/o/r\nhttps://github.com/x/y"]);
      expect(await review(f)).toEqual({ code: "UNKNOWN_URL_FORM", remote: "origin" });
    }
  }, TIMEOUT_MS);

  test("pushInsteadOf, insteadOf, and several push URLs", async () => {
    const urls = (f: { h: GitHost; repo: string }, label: string) => {
      const lines = gitOut(f.h, f.repo, ["remote", "get-url", "--push", "--all", "--", "origin"]).trimEnd().split("\n");
      console.log(`OBSERVATION T010: get-url --push --all ${label} ${JSON.stringify(lines)}`);
      return lines;
    };
    for (const key of ["pushInsteadOf", "insteadOf"]) {
      const f = fixture(key, [...TRACKS, [`url.git@github.com:.${key}`, "gh:"]], "gh:o/r");
      expect(urls(f, key)).toEqual(["git@github.com:o/r"]);
      expect(await review(f)).toMatchObject({ url: page("topic") });
    }
    // Git applies `pushInsteadOf` only to a remote without `pushurl`.
    const f = fixture("several", [...TRACKS, ["url.git@github.com:x/.pushInsteadOf", "https://github.com/"]]);
    for (const url of ["https://github.com/a/b", "https://gitlab.com/c/d"]) gitRun(f.h, f.repo, ["config", "--add", "remote.origin.pushurl", url]);
    expect(urls(f, "two pushurl values and pushInsteadOf")).toEqual(["https://github.com/a/b", "https://gitlab.com/c/d"]);
    expect(await review(f)).toEqual({ url: page("topic", "main", "a/b"), remote: "origin", pushUrlCount: 2 });
  }, TIMEOUT_MS);

  test("a branch name and a default branch with special characters", async () => {
    const f = fixture("names", []);
    const name = "гілка/a#b%c&d+e$&f";
    const base = "dévelop!";
    gitRun(f.h, f.repo, ["branch", "-q", name]);
    setConfig(f.h, f.repo, [[`branch.${name}.remote`, "origin"], [`branch.${name}.merge`, `refs/heads/${name}`]]);
    for (const ref of [name, base]) gitRun(f.h, f.repo, ["update-ref", `refs/remotes/origin/${ref}`, "refs/heads/main"]);
    gitRun(f.h, f.repo, ["symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${base}`]);
    expect(await review(f, name)).toMatchObject({ url: page("%D0%B3%D1%96%D0%BB%D0%BA%D0%B0/a%23b%25c%26d%2Be%24%26f", "d%C3%A9velop%21") });
  }, TIMEOUT_MS);

  test("each refusal code", async () => {
    expect(await review(fixture("no-target", []))).toEqual({ code: "NO_PUSH_TARGET" });
    // Git refuses a `simple` push to an upstream with another name.
    expect(await review(fixture("other-name", [["branch.topic.remote", "origin"], ["branch.topic.merge", "refs/heads/main"]]))).toEqual({ code: "NO_PUSH_TARGET", remote: "origin" });
    expect(await review(fixture("mirror", [...TRACKS, ["remote.origin.mirror", "true"]]))).toEqual({ code: "NO_PUSH_TARGET", remote: "origin" });
    expect(await review(fixture("not-a-branch", [...TRACKS, ["remote.origin.push", "refs/heads/topic:refs/for/topic"]]))).toEqual({ code: "NOT_A_BRANCH", remote: "origin", ref: "refs/for/topic" });

    const mapped = fixture("not-a-branch-upstream", [["branch.topic.remote", "origin"], ["branch.topic.merge", "refs/for/x"], ["push.default", "upstream"]]);
    gitRun(mapped.h, mapped.repo, ["config", "--add", "remote.origin.fetch", "+refs/for/*:refs/remotes/origin/for/*"]);
    expect(await review(mapped)).toEqual({ code: "NOT_A_BRANCH", remote: "origin", ref: "refs/for/x" });

    const gone = fixture("gone");
    gitRun(gone.h, gone.repo, ["update-ref", "-d", "refs/remotes/origin/topic"]);
    // The pattern of `for-each-ref` also matches a ref below the name.
    gitRun(gone.h, gone.repo, ["update-ref", "refs/remotes/origin/topic/below", "refs/heads/main"]);
    expect(await review(gone)).toEqual({ code: "NOT_PUSHED", remote: "origin" });

    const noHead = fixture("no-head");
    gitRun(noHead.h, noHead.repo, ["symbolic-ref", "--delete", "refs/remotes/origin/HEAD"]);
    expect(await review(noHead)).toEqual({ code: "NO_REMOTE_HEAD", remote: "origin" });

    expect(await review(fixture("same", [["branch.main.remote", "origin"], ["branch.main.merge", "refs/heads/main"]]), "main")).toEqual({ code: "SAME_BRANCH", remote: "origin" });
    expect(await review(fixture("host", TRACKS, "https://u:secretpw@gitlab.com/g/s/r.git"))).toEqual({ code: "UNKNOWN_HOST", remote: "origin", host: "gitlab.com" });
    expect(await review(fixture("form", TRACKS, "https://u:secretpw@github.com/o"))).toEqual({ code: "UNKNOWN_URL_FORM", remote: "origin" });
  }, TIMEOUT_MS);

  test("a push remote that is a URL with a password does not reach the result", async () => {
    expect(await review(fixture("url-remote", [...TRACKS, ["branch.topic.pushRemote", "https://u:secretpw@github.com/o/r"]]))).toEqual({ code: "NOT_PUSHED" });
    expect(await review(fixture("url-remote-only", [["branch.topic.remote", "https://u:secretpw@github.com/o/r"], ["branch.topic.merge", "refs/heads/topic"]]))).toEqual({ code: "NOT_PUSHED" });
    expect(await review(fixture("userinfo", TRACKS, "https://u:secretpw@github.com/o/r.git"))).toEqual({ url: page("topic"), remote: "origin", pushUrlCount: 1 });
  }, TIMEOUT_MS);

  test("an absent and an invalid branch name fail with a typed code", async () => {
    const f = fixture("absent");
    expect(await review(f, "none")).toEqual({ code: "UNKNOWN_TARGET" });
    expect(await review(f, "a..b")).toEqual({ code: "INVALID_REQUEST" });
  }, TIMEOUT_MS);
});

// Contract Δ1: the registered operation, through a real session.
caseTest("T040", "a session answers the page, a refusal, and an unregistered repository", ["shell-double"], () =>
  withService({ name: "pr-session" }, async (service) => {
    const { repositoryId } = await service.register(fixture("session").repo);
    const ask = async (branch: string, id = repositoryId) => {
      const { state, code, result } = await service.request("reviewPullRequest", { branch }, { repositoryId: id });
      return { state, code, result };
    };
    expect(await ask("topic")).toEqual({ state: "succeeded", code: undefined, result: { url: page("topic"), remote: "origin", pushUrlCount: 1 } });
    expect(await ask("main")).toEqual({ state: "succeeded", code: undefined, result: { code: "NO_PUSH_TARGET" } });
    expect(await ask("absent")).toEqual({ state: "failed", code: "UNKNOWN_TARGET", result: undefined });
    expect(await ask("topic", crypto.randomUUID())).toMatchObject({ state: "rejected", code: "UNKNOWN_TARGET" });
    // The shell answers `openPullRequest` itself, so the service knows no such operation.
    expect(await service.request("openPullRequest", { branch: "topic" }, { repositoryId })).toMatchObject({ state: "rejected", code: "UNKNOWN_OPERATION" });
  }),
  TIMEOUT_MS,
);
