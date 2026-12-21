// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 T038: the URL vectors of research.md R5, the encoding rule of contract Δ5, and the schemas of data-model §3 (SC-007).
// Control mutation: accept `gitlab.com` in `githubRepository`. The GitLab vector turns red.

import { describe, expect, test } from "bun:test";
import { PATH_RULES } from "../../src/contracts/native-path";
import { PULL_REQUEST_URL, ReviewPullRequestRequest, ReviewPullRequestResult } from "../../src/contracts/pull-request";
import { githubRepository, pullRequestUrl } from "../../src/git-service/pull-request";
import { printOrigin } from "../origin";

printOrigin("../../src/contracts/pull-request.ts", import.meta.dir);
printOrigin("../../src/git-service/pull-request.ts", import.meta.dir);

const windows = (url: string) => githubRepository(url, PATH_RULES.windows);
const FORM = { code: "UNKNOWN_URL_FORM" } as const;
const OR = { owner: "o", repository: "r" };

describe("push URL vectors (research.md R5)", () => {
  test.each([
    "git@github.com:o/r.git",
    "github.com:o/r",
    "git@GitHub.com:o/r.git/",
    "https://github.com/o/r",
    "https://user:pw@github.com/o/r.git",
    "https://token@github.com:443/o/r",
    "https://GitHub.com/o/r.git/",
    "ssh://git@github.com:22/o/r.git",
    "ssh://github.com/o/r",
    "https://github.com/%6F/r",
  ])("%s names o/r", (url) => {
    expect(windows(url)).toEqual(OR);
    expect(githubRepository(url, PATH_RULES.posix)).toEqual(OR);
  });

  test.each([
    "https://github.com:8443/o/r",
    "https://github.com/o",
    "https://github.com/o/r/extra",
    "https://github.com//r",
    "https://github.com/o/r?x=1",
    "https://github.com/o/r#x",
    "https://github.com/o/.git",
    "https://github.com/o/..",
    "https://github.com/o/%2E%2E",
    "https://github.com/o/...git",
    "https://github.com/o/%zz",
    "http://github.com/o/r",
    "git://github.com/o/r",
    "HTTPS://github.com/o/r",
    "git@github.com:/o/r.git",
    "git@github.com:g/s/r.git",
    "C:/repos/r",
    "C:r",
    "../r",
    "//server/share/r",
    "file:///r",
    "hg::https://github.com/o/r",
    "https:///o/r",
    "",
  ])("%s gives UNKNOWN_URL_FORM", (url) => expect(windows(url)).toEqual(FORM));

  test.each([
    ["https://gitlab.com/g/s/r.git", "gitlab.com"],
    ["https://user:pw@gitlab.com:8443/g/s/r.git", "gitlab.com"],
    ["git@bitbucket.org:o/r.git", "bitbucket.org"],
    ["ssh://git@ssh.github.com:443/o/r.git", "ssh.github.com"],
    ["https://github.com.example.org/o/r", "github.com.example.org"],
    ["https://mygithub.com/o/r", "mygithub.com"],
    ["https://github.com@example.org/o/r", "example.org"],
  ])("%s gives UNKNOWN_HOST with the exact host", (url, host) => expect(windows(url)).toEqual({ code: "UNKNOWN_HOST", host }));

  // Git ends the authority at the first `/` and the scp host at the first `:`. The text before it is then the user name.
  test.each(["https://secretuser:se/cret@github.com/o/r", "https://secretuser:se?cret@gitlab.com/o/r", "secretuser:secret@github.com:o/r", "secretuser:secret@github.com://o/r"])("%s shows no part of the user information", (url) => {
    expect(windows(url)).toEqual(FORM);
  });

  // Control mutation: `githubRepository` checks only `@` in the rest of the URL.
  test.each([
    "ghp_SECRET%40github.com:o/r",
    "https://alice:SEC/RET%40github.com/o/r",
    "https://alice:12/RET%40github.com/o/r",
    "https://alice:SECRET/o/r",
    "ssh://alice:SECRET/o/r",
    "alice:SECRET%40github.com/o/r",
  ])("the malformed URL %p gives UNKNOWN_URL_FORM without a host", (url) => {
    expect(windows(url)).toEqual(FORM);
    expect(githubRepository(url, PATH_RULES.posix)).toEqual(FORM);
  });

  test.each([["https://gitlab.com:/o/r", "gitlab.com"], ["https://u:pw@[::1]:8443/o/r", "[::1]"], ["https://gitlab.com/o/a%20b", "gitlab.com"]])("the valid URL %p keeps its host", (url, host) => {
    expect(windows(url)).toEqual({ code: "UNKNOWN_HOST", host });
  });

  // Git percent-decodes an `ssh://` URL before it finds the host (connect.c `parse_connect_url`, `git fetch-pack --diag-url`).
  // Control mutation: `urlHost` accepts a `%` in the authority.
  test.each([
    "ssh://ghp_TOKEN%40github.com/o/r",
    "ssh://evil.example%2F@github.com/o/r",
    "ssh://github.com%2Fx/o/r",
    "ssh://alice:TOKEN%40gitlab.com/o/r",
    "https://alice:TOKEN%40github.com/o/r",
    "https://alice:p%40ss@github.com/o/r",
    "git://ghp_TOKEN%40github.com/o/r",
    "http://ghp_TOKEN%40gitlab.com/o/r",
  ])("a percent sign in the authority of %p gives UNKNOWN_URL_FORM without a host", (url) => {
    expect(windows(url)).toEqual(FORM);
    expect(githubRepository(url, PATH_RULES.posix)).toEqual(FORM);
  });

  test.each(["https://github.com/o/r\t", "git@github.com:o/r\r", "https://gitlab.com/o\n/r"])("the control character in %j gives UNKNOWN_URL_FORM", (url) => expect(windows(url)).toEqual(FORM));

  test("a drive prefix is a path only for Git for Windows", () => {
    expect(githubRepository("C:o/r", PATH_RULES.posix)).toEqual({ code: "UNKNOWN_HOST", host: "c" });
  });
});

describe("page URL (contract Δ5)", () => {
  test.each([
    ["feature/x", "feature/x"],
    ["feature/a b#c%", "feature/a%20b%23c%25"],
    ["a?b&c+d=e", "a%3Fb%26c%2Bd%3De"],
    ["a!'()*b", "a%21%27%28%29%2Ab"],
    ["гілка/é", "%D0%B3%D1%96%D0%BB%D0%BA%D0%B0/%C3%A9"],
    ["a-._~z", "a-._~z"],
    ["a@b;c,d$", "a%40b%3Bc%2Cd%24"],
  ])("branch %s", (branch, encoded) => {
    const asBranch = pullRequestUrl(OR, "main", branch);
    const asBase = pullRequestUrl(OR, branch, "x");
    expect(asBranch).toBe(`https://github.com/o/r/compare/main...${encoded}?quick_pull=1`);
    expect(asBase).toBe(`https://github.com/o/r/compare/${encoded}...x?quick_pull=1`);
    for (const url of [asBranch, asBase]) expect(url).toMatch(PULL_REQUEST_URL);
  });

  test("a URL path part cannot add a path, a query, or a host", () => {
    const parsed = windows("https://github.com/o/r%3Fy%23z");
    expect(parsed).toEqual({ owner: "o", repository: "r?y#z" });
    expect(pullRequestUrl(parsed as typeof OR, "main", "x")).toBe("https://github.com/o/r%3Fy%23z/compare/main...x?quick_pull=1");
    // Git decodes the path before it splits it, so this is the path `/o/x/r`.
    expect(windows("ssh://git@github.com/o%2Fx/r")).toEqual(FORM);
  });
});

describe("schemas (data-model §3)", () => {
  const ok = { url: "https://github.com/o/r/compare/main...x?quick_pull=1", remote: "origin", pushUrlCount: 1 };
  test("requests", () => {
    for (const branch of ["x", "a/b", "@", "é".repeat(127)]) expect(ReviewPullRequestRequest.safeParse({ branch }).success).toBe(true);
    for (const bad of [{}, { branch: "" }, { branch: "a\0b" }, { branch: "\ud800" }, { branch: "é".repeat(128) }, { branch: "x", url: "https://github.com/" }]) expect(ReviewPullRequestRequest.safeParse(bad).success).toBe(false);
  });
  test("results", () => {
    for (const good of [ok, { code: "NO_PUSH_TARGET" }, { code: "UNKNOWN_HOST", remote: "origin", host: "gitlab.com" }]) expect(ReviewPullRequestResult.safeParse(good).success).toBe(true);
    const urls = ["http://github.com/o/r/compare/a...b?quick_pull=1", "https://u@github.com/o/r/compare/a...b?quick_pull=1", "https://github.com/o/r/compare/a...b?quick_pull=1&x", "https://github.com/o/r/compare/a...b c?quick_pull=1", "https://github.com/o/r/compare/a...b?quick_pull=1\n"];
    for (const bad of [...urls.map((url) => ({ ...ok, url })), { ...ok, pushUrlCount: 0 }, { ...ok, code: "NO_PUSH_TARGET" }, { code: "DETACHED" }]) expect(ReviewPullRequestResult.safeParse(bad).success).toBe(false);
  });
});
