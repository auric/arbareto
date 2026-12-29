// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 022 T007, T009, T010, T012, T024: `listRemotes` and the `remote-change` workbench action through the in-process service (spec US1 to US4).
// Oracles: Git's own `git remote` and `git config` on a copy. The tests compare the configuration bytes and the `for-each-ref` output, and refusal codes only.
// Control mutations: T007 removes the `redactUrlUserInfo` call of `shownUrl`; T009 adds `-f` to `remote add`; T010 skips the token compare; T012 drops the refspec check; T024 drops the other-remote check of `trackingMapOf`. Fix round 1: no trust class for Rename and Remove; the raw tail to `conclude`; the stall command with a user name; the `!changed` condition on exit codes; `inLocalFile` by scope alone; no pushurl count for Clear.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, rmSync } from "node:fs";
import { printOrigin } from "../origin";
import { samePath } from "../../src/contracts/remote-names";
import { exitReason, matchesDestination, overlaps, readOnlyOf, refspecDestination, urlRefusal, type RemotesState } from "../../src/git-service/remotes";
import { parseConfigListing } from "../../src/git-service/trust";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { gitOut, gitRun, type GitHost } from "./remote-fixtures";
import { caseTest, type RegistrationResult, type Service } from "./service-harness";
import { hostFor, register, TIMEOUT_MS, until, withSync } from "./sync-harness";

printOrigin("../../src/git-service/remotes.ts", import.meta.dir);
printOrigin("../../src/git-service/workbench-review.ts", import.meta.dir);
useFixtureRoot();

const SHELL = ["shell-double"] as const;
const SECRET_URL = "https://user:secret@example.invalid/r.git";

interface Fixture {
  h: GitHost;
  repo: string;
}

let copies = 0;
function fixture(name: string): Fixture {
  const h = hostFor(name);
  const repo = `${h.root}/repo`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
  gitRun(h, repo, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "base"]);
  return { h, repo };
}
const copyOf = (f: Fixture): Fixture => {
  const repo = `${f.h.root}/copy-${++copies}`;
  f.h.copy(f.repo, repo);
  return { h: f.h, repo };
};
const git = (f: Fixture, args: string[]) => gitRun(f.h, f.repo, args);
const config = (f: Fixture) => f.h.read(`${f.repo}/.git/config`)!.toString("utf8");
const refs = (f: Fixture) => gitOut(f.h, f.repo, ["for-each-ref", "--format=%(refname) %(objectname) %(symref)"]);
const head = (f: Fixture) => gitOut(f.h, f.repo, ["rev-parse", "HEAD"]).trim();
const state = (f: Fixture) => ({ config: config(f), refs: refs(f) });

type View = { rows: Row[]; overBound: { count: number } | null; rewriteRules: number; pushDefaultMultiple: string[]; legacyNames: string[] };
type Row = { name: string; fetchUrls: { text: string; hasUserInfo: boolean; helper: string | null; scope: string }[]; pushUrls: { text: string; scope: string }[]; trackingCount: number; tracking: { prefix: string } | { refused: string }; pushDefault: { scope: string; effective: boolean }[]; editable: true | { reason: string; source?: string }; renameBlocked: string | null; token: string };

async function generation(service: Service, r: RegistrationResult): Promise<number> {
  return (await service.readWorkspace(r.repositoryId)).result!.generation;
}
async function list(service: Service, r: RegistrationResult): Promise<View> {
  const response = await service.request<View>("listRemotes", {}, { repositoryId: r.repositoryId, repositoryGeneration: await generation(service, r) });
  expect({ state: response.state, code: response.code }).toEqual({ state: "succeeded", code: undefined });
  return response.result!;
}
const rowOf = (v: View, name: string) => v.rows.find((row) => row.name === name)!;
async function review(service: Service, r: RegistrationResult, payload: object) {
  return service.request<{ action: string; plan: Record<string, unknown>; workbenchToken: string; reason?: string }>("reviewWorkbench", payload, { repositoryId: r.repositoryId, repositoryGeneration: await generation(service, r) });
}
const run = (service: Service, r: RegistrationResult, token: string) => service.response<{ action: string; view?: View; reason?: string }>(service.send("runWorkbench", { workbenchToken: token, start: true }, { repositoryId: r.repositoryId }));
const refusal = (response: { state: string; code?: string; result?: unknown }) => ({ state: response.state, code: response.code, reason: (response.result as { reason?: string } | undefined)?.reason });
const unavailable = (reason: string) => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", reason });
const sendRun = (service: Service, r: RegistrationResult, token: string) => service.send("runWorkbench", { workbenchToken: token, start: true }, { repositoryId: r.repositoryId });
const isRemote = (sub: string) => (call: { arguments: readonly string[] }) => call.arguments[1] === "remote" && call.arguments[2] === sub;

// One review and one run of a change on the remote of the current list.
async function changed(service: Service, r: RegistrationResult, remote: string | null, change: Record<string, unknown>) {
  const payload = remote === null ? { action: "remote-change", change } : { action: "remote-change", remote, token: rowOf(await list(service, r), remote).token, change };
  const reviewed = await review(service, r, payload);
  expect(refusal(reviewed)).toEqual({ state: "succeeded", code: undefined, reason: undefined });
  const response = await run(service, r, reviewed.result!.workbenchToken);
  return { plan: reviewed.result!.plan, response };
}

describe("refspec and URL rules (research.md R1, R2, R5)", () => {
  test("refspec destinations follow refspec.c and remote.c get_local_ref", () => {
    expect(refspecDestination("+refs/heads/*:refs/remotes/o/*")).toBe("refs/remotes/o/*");
    expect(refspecDestination("^refs/heads/x")).toBeNull();
    expect(refspecDestination("refs/heads/x")).toBeNull();
    expect(refspecDestination("refs/heads/x:")).toBeNull();
    expect(matchesDestination("refs/remotes/a/*", "refs/remotes/a/b/y")).toBe(true);
    expect(matchesDestination("refs/remotes/a/*", "refs/remotes/ab/y")).toBe(false);
    expect(matchesDestination("remotes/o/x", "refs/remotes/o/x")).toBe(true);
    expect(matchesDestination("x", "refs/heads/x")).toBe(true);
  });

  test("a password in any authority refuses; a user name alone passes", () => {
    expect(urlRefusal(SECRET_URL)).toBe("credentials-in-url");
    expect(urlRefusal("hg::https://u:p@example.invalid/r")).toBe("credentials-in-url");
    expect(urlRefusal("https://user@example.invalid/r.git")).toBeNull();
    expect(urlRefusal("git@example.invalid:r.git")).toBeNull();
    expect(urlRefusal("https://example.invalid/a:b@c")).toBeNull();
  });

  test("an empty URL and a URL with NUL, CR, or LF give invalid-url (spec FR-011)", () => {
    expect(["", "a\0b", "a\rb", "a\nb", "a b"].map(urlRefusal)).toEqual(["invalid-url", "invalid-url", "invalid-url", "invalid-url", null]);
  });

  // Controls: read the user information only up to a raw `@`; drop `%3A` from the password check; count `%3A` for every scheme; keep the slashes after `https://`.
  test("an escaped `@` or `:` hides no password, and a valid host or IPv6 zone passes", () => {
    for (const url of [
      "ssh://user:SAMPLE%40example.invalid/r.git",
      "ssh://user%3ASAMPLE%40example.invalid/r.git",
      "ssh://user%3aSAMPLE@example.invalid/r.git",
      "https://user:SAMPLE%40example.invalid/r.git",
      "https::https://user:SAMPLE%40example.invalid/r.git",
      "ssh://user:SAM/PLE@[example.invalid]/r.git",
      "https:///user:SAMPLE@example.invalid/r.git",
      "http:///\\user:SAMPLE@example.invalid/r.git",
    ])
      expect({ url, refusal: urlRefusal(url) }).toEqual({ url, refusal: "credentials-in-url" });
    for (const url of ["ssh://user%40example.invalid/r.git", "ssh://user@[fe80::1%2540]:22/r.git", "https://[fe80::1%2540]:8443/r.git", "ssh://[fe80::1%25eth0]:22/r.git", "https://12%37.0.0.1:8443/r.git", "https://example.invalid:8443/a%40b", "https:///example.invalid:8443/a@b", "https://user%3Aname@example.invalid/r.git"])
      expect({ url, refusal: urlRefusal(url) }).toEqual({ url, refusal: null });
  });

  test("names overlap by one slash step either way (spec FR-012)", () => {
    expect([overlaps(["a"], "a/b"), overlaps(["x/y"], "x"), overlaps(["a"], "ab"), overlaps(["a/b"], "a/c")]).toEqual([true, true, false, false]);
  });

  test("a case-insensitive file system can store two names at one path: ASCII letters fold, and a non-ASCII unit against another unit stays undecided", () => {
    expect([samePath("Fork", "fork"), samePath("a/B", "A/b"), samePath("\u00dc", "\u00fc"), samePath("x\u00e9", "X\u00fc")]).toEqual([true, true, true, true]);
    expect([samePath("fork", "forks"), samePath("fork", "work"), samePath("origin", "\u00fcber"), samePath("a\u00e9", "b\u00e9")]).toEqual([false, false, false, false]);
  });

  // Text pack 3 `editable.source` for the scopes that the real-repository case cannot build: the fixture sets GIT_CONFIG_NOSYSTEM=1, and the service gets no `-c`.
  test("editable.source: a system file entry gives system, a system include gives include, the command scope gives other", () => {
    const listing = (records: [string, string, string][]) => parseConfigListing(new TextEncoder().encode(records.map((r) => r.join("\0") + "\0").join("")), false, null)!;
    const entries = listing([
      ["system", "file:sys.gitconfig", "remote.s.url\nhttps://example.invalid/s.git"],
      ["system", "file:sys-inc.gitconfig", "remote.si.url\nhttps://example.invalid/si.git"],
      ["command", "command line:", "remote.c.url\nhttps://example.invalid/c.git"],
    ]);
    const s: RemotesState = { entries, localFile: [], scopeFiles: listing([["system", "file:sys.gitconfig", "include.path\nsys-inc.gitconfig"]]), names: ["s", "si", "c"], refs: [] };
    expect(["s", "si", "c"].map((n) => readOnlyOf(s, n))).toEqual([
      { reason: "remote-outside-repository-config", source: "system" },
      { reason: "remote-outside-repository-config", source: "include" },
      { reason: "remote-outside-repository-config", source: "other" },
    ]);
    expect(readOnlyOf({ ...s, names: ["x"] }, "x")).toEqual({ reason: "legacy-remote" });
  });

  test("the documented exit codes map, and other codes give none (spec FR-010)", () => {
    expect([exitReason({ kind: "remove" }, 2), exitReason({ kind: "add", name: "x", url: "u" }, 3), exitReason({ kind: "clear-push-url" }, 5)]).toEqual(["remote-missing", "remote-exists", "stale-remote"]);
    expect([exitReason({ kind: "remove" }, 128), exitReason({ kind: "clear-push-url" }, 2), exitReason({ kind: "push-default", value: false }, 1)]).toEqual([null, null, null]);
  });
});

describeGit("listRemotes (T007)", () => {

  caseTest("T007", "US1 and SC-002: scopes, read-only reasons, helper, push URLs, pushDefault scopes, rewrite rules, tracking counts by refspec, and no secret in the result", SHELL, async () => {
    const f = fixture("t007-list");
    const oid = head(f);
    git(f, ["remote", "add", "--", "origin", SECRET_URL]);
    git(f, ["remote", "add", "--", "-dash", "https://example.invalid/dash.git"]);
    git(f, ["remote", "add", "--", "a.b", "https://example.invalid/ab.git"]);
    git(f, ["remote", "add", "--", "fork", "https://example.invalid/fork.git"]);
    git(f, ["remote", "set-url", "--push", "--", "fork", "https://example.invalid/fork-push.git"]);
    git(f, ["config", "--add", "remote.fork.url", "https://example.invalid/fork2.git"]);
    git(f, ["remote", "add", "--", "hg", "hg::https://example.invalid/r"]);
    git(f, ["remote", "add", "--", "a", "https://example.invalid/a.git"]);
    git(f, ["config", "--add", "remote.a/b.url", "https://example.invalid/ab2.git"]);
    git(f, ["config", "--add", "remote.a/b.fetch", "+refs/heads/*:refs/remotes/a/b/*"]);
    git(f, ["config", "remote.pushDefault", "origin"]);
    git(f, ["config", "url.https://example.invalid/.insteadOf", "ex:"]);
    git(f, ["config", "url.https://example.invalid/.pushInsteadOf", "exp:"]);
    for (const ref of ["refs/remotes/a/x", "refs/remotes/a/b/y", "refs/remotes/origin/main"]) git(f, ["update-ref", ref, oid]);
    git(f, ["symbolic-ref", "refs/remotes/a/HEAD", "refs/remotes/a/x"]);
    f.h.write(`${f.repo}/.git/remotes/legacy`, "URL: https://example.invalid/legacy.git\nPull: refs/heads/main:refs/remotes/legacy/main\n");
    const global = f.h.read(f.h.globalConfig)?.toString("utf8") ?? "";
    f.h.write(f.h.globalConfig, `${global}[remote "glob"]\n\turl = https://example.invalid/glob.git\n[remote]\n\tpushDefault = fork\n`);
    await withSync("t007-list", async (service) => {
      const r = await register(service, f.repo);
      const v = await list(service, r);
      expect(JSON.stringify(v)).not.toContain("secret");
      expect(JSON.stringify(v)).not.toContain("user:");
      const names = v.rows.map((row) => row.name);
      expect(names).toEqual(gitOut(f.h, f.repo, ["remote"]).split("\n").filter((n) => n !== ""));
      expect(rowOf(v, "origin").fetchUrls).toEqual([{ text: "https://<redacted>@example.invalid/r.git", hasUserInfo: true, helper: null, scope: "local" }]);
      expect(rowOf(v, "origin").pushDefault).toEqual([{ scope: "local", effective: true }]);
      expect(rowOf(v, "fork").pushDefault).toEqual([{ scope: "global", effective: false }]);
      expect(rowOf(v, "fork").fetchUrls.length).toBe(2);
      expect(rowOf(v, "fork").pushUrls.map((u) => u.text)).toEqual(["https://example.invalid/fork-push.git"]);
      expect(rowOf(v, "hg").fetchUrls).toEqual([{ text: "", hasUserInfo: false, helper: "hg", scope: "local" }]);
      expect(rowOf(v, "-dash").editable).toBe(true);
      expect(rowOf(v, "a.b").editable).toBe(true);
      expect(rowOf(v, "glob").editable).toEqual({ reason: "remote-outside-repository-config", source: "global" });
      // Probe on Git 2.56: `git remote` lists no `.git/remotes` file. Git reads such a file only on a lookup by name (research.md R8).
      expect(names).not.toContain("legacy");
      expect(v.legacyNames).toEqual([]);
      expect(v.rewriteRules).toBe(2);
      // builtin/remote.c `rm` keeps a ref that another remote also fetches into: `a/b/y` counts for neither `a` nor `a/b`. The symbolic `a/HEAD` counts for none.
      expect([rowOf(v, "a").trackingCount, rowOf(v, "a/b").trackingCount, rowOf(v, "origin").trackingCount]).toEqual([1, 0, 1]);
      expect(rowOf(v, "origin").renameBlocked).toBeNull();
    }).finally(() => f.h.write(f.h.globalConfig, global));
  }, TIMEOUT_MS);

  caseTest("T024", "data-model §1 tracking: a prefix only for the `remote add` destination that no other remote can reach; `a` and `a/b` share, a custom refspec refuses", SHELL, async () => {
    const f = fixture("t024-tracking");
    for (const name of ["a", "origin", "c", "mirror", "solo"]) git(f, ["remote", "add", "--", name, `https://example.invalid/${name}.git`]);
    git(f, ["config", "--add", "remote.a/b.url", "https://example.invalid/ab.git"]);
    git(f, ["config", "--add", "remote.a/b.fetch", "+refs/heads/*:refs/remotes/a/b/*"]);
    // `c` adds an exact destination below `origin`; `mirror` has a destination other than `refs/remotes/mirror/*`.
    git(f, ["config", "--add", "remote.c.fetch", "refs/heads/main:refs/remotes/origin/pinned"]);
    git(f, ["config", "--replace-all", "remote.mirror.fetch", "+refs/heads/*:refs/remotes/m/*"]);
    await withSync("t024-tracking", async (service) => {
      const r = await register(service, f.repo);
      const v = await list(service, r);
      const tracking = Object.fromEntries(v.rows.map((row) => [row.name, row.tracking]));
      expect(tracking).toEqual({
        a: { refused: "shared-destination" },
        "a/b": { refused: "shared-destination" },
        origin: { refused: "shared-destination" },
        c: { refused: "custom-destination" },
        mirror: { refused: "custom-destination" },
        solo: { prefix: "refs/remotes/solo/" },
      });
    });
  }, TIMEOUT_MS);

  caseTest("T007", "spec FR-004: a remote in an included file is read-only, though `--show-scope` gives it the local scope", SHELL, async () => {
    const f = fixture("t007-include");
    git(f, ["remote", "add", "--", "own", "https://example.invalid/own.git"]);
    f.h.write(`${f.repo}/.git/extra.config`, '[remote "inc"]\n\turl = https://example.invalid/inc.git\n');
    git(f, ["config", "include.path", "extra.config"]);
    await withSync("t007-include", async (service) => {
      const r = await register(service, f.repo);
      expect((await service.approveTrust(r.repositoryId)).state).toBe("succeeded");
      const v = await list(service, r);
      expect(rowOf(v, "inc").fetchUrls.map((u) => u.scope)).toEqual(["local"]);
      expect(rowOf(v, "inc").editable).toEqual({ reason: "remote-outside-repository-config", source: "include" });
      expect(rowOf(v, "own").editable).toBe(true);
    });
  }, TIMEOUT_MS);

  // Text pack 3 (approved 2026-12-12) `editable.source`. Oracle: `git config list --show-scope --show-origin` on the same files.
  caseTest("T007", "editable.source: global file, a file that the global file includes, worktree file; the refusal carries the source", SHELL, async () => {
    const f = fixture("t007-source");
    const global = f.h.read(f.h.globalConfig)?.toString("utf8") ?? "";
    f.h.write(`${f.h.root}/included.gitconfig`, '[remote "ginc"]\n\turl = https://example.invalid/ginc.git\n');
    f.h.write(f.h.globalConfig, `${global}[remote "glob"]\n\turl = https://example.invalid/glob.git\n[include]\n\tpath = ${f.h.root}/included.gitconfig\n`);
    git(f, ["config", "extensions.worktreeConfig", "true"]);
    git(f, ["config", "--worktree", "remote.wt.url", "https://example.invalid/wt.git"]);
    // `split` keeps its URL in the repository file and its fetch key in the worktree file: the URL scope is not the reason scope.
    git(f, ["remote", "add", "--", "split", "https://example.invalid/split.git"]);
    git(f, ["config", "--worktree", "remote.split.pushurl", "https://example.invalid/split-push.git"]);
    // No system case: the harness sets GIT_CONFIG_NOSYSTEM=1, so Git reads no system file.
    console.log("skip: editable.source system (GIT_CONFIG_NOSYSTEM=1 in the fixture environment)");
    await withSync("t007-source", async (service) => {
      const r = await register(service, f.repo);
      const v = await list(service, r);
      const scopes = gitOut(f.h, f.repo, ["config", "list", "--show-scope", "--show-origin", "-z"]).split("\0");
      expect(scopes).toContain("worktree");
      expect(rowOf(v, "glob").editable).toEqual({ reason: "remote-outside-repository-config", source: "global" });
      expect(rowOf(v, "ginc").fetchUrls.map((u) => u.scope)).toEqual(["global"]);
      expect(rowOf(v, "ginc").editable).toEqual({ reason: "remote-outside-repository-config", source: "include" });
      expect(rowOf(v, "wt").editable).toEqual({ reason: "remote-outside-repository-config", source: "worktree" });
      expect(rowOf(v, "split").fetchUrls.map((u) => u.scope)).toEqual(["local"]);
      expect(rowOf(v, "split").editable).toEqual({ reason: "remote-outside-repository-config", source: "worktree" });
      const refused = await review(service, r, { action: "remote-change", remote: "ginc", token: rowOf(v, "ginc").token, change: { kind: "set-url", url: "https://example.invalid/x.git" } });
      expect({ ...refusal(refused), source: (refused.result as { source?: string } | undefined)?.source }).toEqual({ ...unavailable("remote-outside-repository-config"), source: "include" });
    }).finally(() => f.h.write(f.h.globalConfig, global));
  }, TIMEOUT_MS);

  caseTest("T007", "data-model §2: above 256 remotes the view gives the count and no rows", SHELL, async () => {
    const f = fixture("t007-bound");
    f.h.write(`${f.repo}/.git/config`, config(f) + Array.from({ length: 257 }, (_, i) => `[remote "r${i}"]\n\turl = https://example.invalid/${i}.git\n`).join(""));
    await withSync("t007-bound", async (service) => {
      const v = await list(service, await register(service, f.repo));
      expect({ rows: v.rows.length, overBound: v.overBound }).toEqual({ rows: 0, overBound: { count: 257 } });
    });
  }, TIMEOUT_MS);
});

describeGit("remote-change: Add, URLs, default push remote (T009)", () => {
  let global = "";
  let h: GitHost | null = null;
  beforeAll(() => {
    h = hostFor("t009-global");
    global = h.read(h.globalConfig)?.toString("utf8") ?? "";
    // SC-006: any transport refuses, so a fetch would fail the run.
    h.write(h.globalConfig, `${global}[protocol]\n\tallow = never\n`);
  });
  afterAll(() => h!.write(h!.globalConfig, global));

  caseTest("T009", "SC-001 and SC-006: each change equals Git's own command on a copy, and no remote-tracking ref appears", SHELL, async () => {
    const f = fixture("t009-oracle");
    const bare = `${f.h.root}/server.git`;
    gitRun(f.h, f.h.root, ["init", "-q", "--bare", "--", bare]);
    const c = copyOf(f);
    const steps: [string | null, Record<string, unknown>, string[]][] = [
      [null, { kind: "add", name: "upstream", url: bare }, ["remote", "add", "--", "upstream", bare]],
      ["upstream", { kind: "set-url", url: "https://example.invalid/moved.git" }, ["remote", "set-url", "--", "upstream", "https://example.invalid/moved.git"]],
      ["upstream", { kind: "set-push-url", url: "https://user@example.invalid/push.git" }, ["remote", "set-url", "--push", "--", "upstream", "https://user@example.invalid/push.git"]],
      ["upstream", { kind: "push-default", value: true }, ["config", "set", "--local", "--", "remote.pushDefault", "upstream"]],
      ["upstream", { kind: "clear-push-url" }, ["config", "unset", "--local", "--all", "--", "remote.upstream.pushurl"]],
      ["upstream", { kind: "push-default", value: false }, ["config", "unset", "--local", "--", "remote.pushDefault"]],
    ];
    await withSync("t009-oracle", async (service) => {
      const r = await register(service, f.repo);
      for (const [remote, change, oracle] of steps) {
        const { response } = await changed(service, r, remote, change);
        git(c, oracle);
        expect({ change, state: response.state, ...state(f) }).toEqual({ change, state: "succeeded", ...state(c) });
        expect(response.result!.view!.rows.map((row) => row.name)).toEqual(["upstream"]);
      }
      expect(refs(f)).not.toContain("refs/remotes/upstream/");
    });
  }, TIMEOUT_MS);

  // transport.c `transport_get`: `remote.<name>.vcs` selects the helper for any URL. Control mutation: drop `vcs` from the plan in `remotes.ts`.
  caseTest("T009", "spec FR-008: the URL plan names the helper of remote.<name>.vcs, the last value", SHELL, async () => {
    const f = fixture("t009-vcs");
    git(f, ["remote", "add", "--", "a", "https://example.invalid/a.git"]);
    git(f, ["remote", "add", "--", "b", "https://example.invalid/b.git"]);
    git(f, ["config", "--add", "remote.a.vcs", "first"]);
    git(f, ["config", "--add", "remote.a.vcs", "sample"]);
    git(f, ["config", "remote.c.url", "https://example.invalid/c.git"]);
    git(f, ["config", "remote.c.vcs", "https://u:secretpw@example.invalid/x"]);
    await withSync("t009-vcs", async (service) => {
      const r = await register(service, f.repo);
      const v = await list(service, r);
      for (const kind of ["set-url", "set-push-url"])
        for (const [remote, expected] of [["a", { text: "", hasUserInfo: false, helper: "sample" }], ["b", { text: "https://example.invalid/n.git", hasUserInfo: false, helper: null }], ["c", { text: "", hasUserInfo: false, helper: "https://<redacted>@example.invalid/x" }]] as const) {
          const response = await review(service, r, { action: "remote-change", remote, token: rowOf(v, remote).token, change: { kind, url: "https://example.invalid/n.git" } });
          expect(response.result!.plan.url).toEqual(expected);
        }
    });
  }, TIMEOUT_MS);

  caseTest("T009", "spec FR-008: the Add plan names the helper program and shows only the redacted URL", SHELL, async () => {
    const f = fixture("t009-plan");
    await withSync("t009-plan", async (service) => {
      const r = await register(service, f.repo);
      const helper = await review(service, r, { action: "remote-change", change: { kind: "add", name: "h", url: "hg::https://example.invalid/r" } });
      expect(helper.result!.plan.url).toEqual({ text: "", hasUserInfo: false, helper: "hg" });
      const user = await review(service, r, { action: "remote-change", change: { kind: "add", name: "u", url: "https://user@example.invalid/r.git" } });
      expect(user.result!.plan.url).toEqual({ text: "https://<redacted>@example.invalid/r.git", hasUserInfo: true, helper: null });
    });
  }, TIMEOUT_MS);

  caseTest("T009", "data-model §5: exists, overlap, invalid name, credentials, and multiple values refuse by code and change nothing", SHELL, async () => {
    const f = fixture("t009-refusals");
    git(f, ["remote", "add", "--", "a", "https://example.invalid/a.git"]);
    git(f, ["remote", "add", "--", "x/y", "https://example.invalid/x.git"]);
    git(f, ["config", "--add", "remote.a.url", "https://example.invalid/a2.git"]);
    git(f, ["config", "--add", "remote.a.pushurl", "https://example.invalid/p1.git"]);
    git(f, ["config", "--add", "remote.a.pushurl", "https://example.invalid/p2.git"]);
    git(f, ["config", "--add", "remote.pushDefault", "a"]);
    git(f, ["config", "--add", "remote.pushDefault", "x/y"]);
    const before = state(f);
    await withSync("t009-refusals", async (service) => {
      const r = await register(service, f.repo);
      const add = (name: string, url = "https://example.invalid/n.git") => review(service, r, { action: "remote-change", change: { kind: "add", name, url } });
      expect(refusal(await add("a"))).toEqual(unavailable("remote-exists"));
      expect(refusal(await add("a/b"))).toEqual(unavailable("remote-name-overlap"));
      expect(refusal(await add("x"))).toEqual(unavailable("remote-name-overlap"));
      expect(refusal(await add("bad..name"))).toEqual(unavailable("invalid-remote-name"));
      expect(refusal(await add("n", SECRET_URL))).toEqual(unavailable("credentials-in-url"));
      const token = rowOf(await list(service, r), "a").token;
      const on = (change: object, remote = "a") => review(service, r, { action: "remote-change", remote, token, change });
      expect(refusal(await on({ kind: "set-url", url: "https://example.invalid/b.git" }))).toEqual(unavailable("multiple-values"));
      expect(refusal(await on({ kind: "push-default", value: true }))).toEqual(unavailable("multiple-values"));
      expect(refusal(await on({ kind: "set-push-url", url: "https://example.invalid/b.git" }))).toEqual(unavailable("multiple-values"));
      expect(refusal(await on({ kind: "clear-push-url" }))).toEqual(unavailable("multiple-values"));
      expect(refusal(await on({ kind: "rename", name: "x" }))).toEqual(unavailable("remote-name-overlap"));
      expect(refusal(await on({ kind: "remove" }, "gone"))).toEqual(unavailable("remote-missing"));
      expect(state(f)).toEqual(before);
    });
  }, TIMEOUT_MS);
});

describeGit("remote-change: external changes (T010)", () => {
  caseTest("T010", "SC-004: a change after the list read refuses with stale-remote, and a change after the review stops the run; bytes stay", SHELL, async () => {
    const f = fixture("t010-stale");
    git(f, ["remote", "add", "--", "origin", "https://example.invalid/o.git"]);
    await withSync("t010-stale", async (service) => {
      const r = await register(service, f.repo);
      const token = rowOf(await list(service, r), "origin").token;
      git(f, ["config", "remote.origin.pushurl", "https://example.invalid/outside.git"]);
      const after = state(f);
      const stale = await review(service, r, { action: "remote-change", remote: "origin", token, change: { kind: "set-url", url: "https://example.invalid/n.git" } });
      expect(refusal(stale)).toEqual({ state: "failed", code: "STALE_REVIEW", reason: "stale-remote" });
      const fresh = rowOf(await list(service, r), "origin").token;
      const reviewed = await review(service, r, { action: "remote-change", remote: "origin", token: fresh, change: { kind: "set-url", url: "https://example.invalid/n.git" } });
      git(f, ["config", "remote.origin.tagOpt", "--no-tags"]);
      const outside = state(f);
      const response = await run(service, r, reviewed.result!.workbenchToken);
      expect(refusal(response)).toEqual({ state: "failed", code: "STALE_REVIEW", reason: "stale-remote" });
      expect(state(f)).toEqual(outside);
      expect(after.config).not.toEqual(outside.config);
    });
  }, TIMEOUT_MS);

  // Spec FR-009: only a bound token difference gives stale-remote. A working-file change gives a new workspace generation but no token difference.
  caseTest("T010", "spec FR-009: a working-file change after the review lets the run succeed, and the config equals Git's own command on a copy", SHELL, async () => {
    const f = fixture("t010-generation");
    git(f, ["remote", "add", "--", "origin", "https://example.invalid/o.git"]);
    const c = copyOf(f);
    gitRun(c.h, c.repo, ["remote", "set-url", "--push", "--", "origin", "https://example.invalid/p.git"]);
    await withSync("t010-generation", async (service) => {
      const r = await register(service, f.repo);
      const token = rowOf(await list(service, r), "origin").token;
      const reviewed = await review(service, r, { action: "remote-change", remote: "origin", token, change: { kind: "set-push-url", url: "https://example.invalid/p.git" } });
      expect(refusal(reviewed)).toEqual({ state: "succeeded", code: undefined, reason: undefined });
      const bound = await generation(service, r);
      f.h.write(`${f.repo}/new.txt`, "new\n");
      expect(await generation(service, r)).toBe(bound + 1);
      const response = await run(service, r, reviewed.result!.workbenchToken);
      expect(refusal(response)).toEqual({ state: "succeeded", code: undefined, reason: undefined });
      expect(config(f)).toBe(config(c));
    });
  }, TIMEOUT_MS);

  // Control mutation: drop the `branch.<b>.remote` entries from `configToken`.
  caseTest("T010", "data-model §3: a new branch.<b>.remote that names the remote between the review and the run gives stale-remote; bytes stay", SHELL, async () => {
    const f = fixture("t010-branch");
    git(f, ["remote", "add", "--", "origin", "https://example.invalid/o.git"]);
    await withSync("t010-branch", async (service) => {
      const r = await register(service, f.repo);
      const token = rowOf(await list(service, r), "origin").token;
      const reviewed = await review(service, r, { action: "remote-change", remote: "origin", token, change: { kind: "set-url", url: "https://example.invalid/n.git" } });
      expect(reviewed.state).toBe("succeeded");
      git(f, ["config", "branch.side.remote", "origin"]);
      const outside = state(f);
      expect(refusal(await run(service, r, reviewed.result!.workbenchToken))).toEqual({ state: "failed", code: "STALE_REVIEW", reason: "stale-remote" });
      expect(state(f)).toEqual(outside);
    });
  }, TIMEOUT_MS);

  // Control mutation: drop the "Stop using" check of `observeChange`. The fresh token then passes the token compare.
  caseTest("T010", "Stop using on a default that now names another remote gives stale-remote, with the old and with a fresh token; bytes stay", SHELL, async () => {
    const f = fixture("t010-stop");
    for (const name of ["origin", "fork"]) git(f, ["remote", "add", "--", name, `https://example.invalid/${name}.git`]);
    git(f, ["config", "remote.pushDefault", "origin"]);
    await withSync("t010-stop", async (service) => {
      const r = await register(service, f.repo);
      const old = rowOf(await list(service, r), "origin").token;
      git(f, ["config", "remote.pushDefault", "fork"]);
      const outside = state(f);
      for (const token of [old, rowOf(await list(service, r), "origin").token])
        expect({ old: token === old, ...refusal(await review(service, r, { action: "remote-change", remote: "origin", token, change: { kind: "push-default", value: false } })) }).toEqual({ old: token === old, state: "failed", code: "STALE_REVIEW", reason: "stale-remote" });
      expect(state(f)).toEqual(outside);
    });
  }, TIMEOUT_MS);

  // Control mutation: drop the `limit` check of `observeChange`.
  caseTest("T009", "plan.md D6: a review with 256 remotes passes, and one with 257 refuses with limit", SHELL, async () => {
    const f = fixture("t009-limit");
    f.h.write(`${f.repo}/.git/config`, config(f) + Array.from({ length: 256 }, (_, i) => `[remote "r${i}"]\n\turl = https://example.invalid/${i}.git\n`).join(""));
    await withSync("t009-limit", async (service) => {
      const r = await register(service, f.repo);
      const add = () => review(service, r, { action: "remote-change", change: { kind: "add", name: "n", url: "https://example.invalid/n.git" } });
      expect(refusal(await add())).toEqual({ state: "succeeded", code: undefined, reason: undefined });
      git(f, ["config", "remote.r256.url", "https://example.invalid/256.git"]);
      expect(refusal(await add())).toEqual(unavailable("limit"));
    });
  }, TIMEOUT_MS);

  caseTest("T010", "spec FR-010: a remote removed between the run check and Git gives STALE_REVIEW remote-missing with the fresh view", SHELL, async () => {
    const f = fixture("t010-race");
    git(f, ["remote", "add", "--", "origin", "https://example.invalid/o.git"]);
    await withSync("t010-race", async (service) => {
      const r = await register(service, f.repo);
      const token = rowOf(await list(service, r), "origin").token;
      const reviewed = await review(service, r, { action: "remote-change", remote: "origin", token, change: { kind: "set-url", url: "https://example.invalid/n.git" } });
      const release = service.runner.holdStart(isRemote("set-url"));
      const requestId = sendRun(service, r, reviewed.result!.workbenchToken);
      await until(() => service.runner.calls.some(isRemote("set-url")), "held set-url");
      git(f, ["remote", "remove", "--", "origin"]);
      const before = state(f);
      release();
      const response = await service.response<{ view?: View; reason?: string }>(requestId);
      expect(service.runner.calls.find(isRemote("set-url"))!.exit!.exitCode).toBe(2);
      expect(refusal(response)).toEqual({ state: "failed", code: "STALE_REVIEW", reason: "remote-missing" });
      expect(response.result!.view!.rows).toEqual([]);
      expect(state(f)).toEqual(before);
    });
  }, TIMEOUT_MS);

  // The contract schema refuses these URLs, so the review starts no Git process.
  caseTest("T009", "data-model §5: an Add with an invalid URL refuses before Git and changes nothing", SHELL, async () => {
    const f = fixture("t009-invalid-url");
    await withSync("t009-invalid-url", async (service) => {
      const r = await register(service, f.repo);
      const before = state(f);
      const repositoryGeneration = await generation(service, r);
      const calls = service.runner.calls.length;
      for (const url of ["", "https://example.invalid/a\nb", "https://example.invalid/a\rb", "https://example.invalid/a\0b"]) {
        const response = await service.request("reviewWorkbench", { action: "remote-change", change: { kind: "add", name: "x", url } }, { repositoryId: r.repositoryId, repositoryGeneration });
        expect({ url, state: response.state, code: response.code }).toEqual({ url, state: "rejected", code: "INVALID_REQUEST" });
      }
      expect(service.runner.calls.length).toBe(calls);
      expect(state(f)).toEqual(before);
    });
  }, TIMEOUT_MS);

  caseTest("T010", "spec FR-013: a second mutation during a change gives BUSY, and the first change succeeds", SHELL, async () => {
    const f = fixture("t010-busy");
    git(f, ["remote", "add", "--", "origin", "https://example.invalid/o.git"]);
    await withSync("t010-busy", async (service) => {
      const r = await register(service, f.repo);
      const token = rowOf(await list(service, r), "origin").token;
      const [first, second] = [
        await review(service, r, { action: "remote-change", remote: "origin", token, change: { kind: "set-url", url: "https://example.invalid/first.git" } }),
        await review(service, r, { action: "remote-change", change: { kind: "add", name: "other", url: "https://example.invalid/second.git" } }),
      ];
      const release = service.runner.holdStart(isRemote("set-url"));
      const requestId = sendRun(service, r, first.result!.workbenchToken);
      await until(() => service.runner.calls.some(isRemote("set-url")), "held set-url");
      const before = state(f);
      const busy = await run(service, r, second.result!.workbenchToken);
      expect({ state: busy.state, code: busy.code }).toEqual({ state: "rejected", code: "BUSY" });
      expect(state(f)).toEqual(before);
      release();
      expect((await service.response(requestId)).state).toBe("succeeded");
      expect(gitOut(f.h, f.repo, ["remote", "get-url", "origin"]).trim()).toBe("https://example.invalid/first.git");
      expect(gitOut(f.h, f.repo, ["remote"]).trim()).toBe("origin");
    });
  }, TIMEOUT_MS);

  caseTest("T010", "spec FR-003: a failed run tail and a stall notice hold no URL user name", SHELL, async () => {
    const f = fixture("t010-redact");
    await withSync("t010-redact", async (service) => {
      const r = await register(service, f.repo);
      const add = async (name: string, url: string) => (await review(service, r, { action: "remote-change", change: { kind: "add", name, url } })).result!.workbenchToken;
      // The injected stderr stands in for a Git message that quotes the URL.
      service.runner.inject.stderr = (call) => (isRemote("add")(call) ? Buffer.from("fatal: https://user@example.invalid/t.git\n") : undefined);
      service.runner.inject.exit = (call) => (isRemote("add")(call) ? 128 : undefined);
      const failed = await run(service, r, await add("t", "https://user@example.invalid/t.git"));
      service.runner.inject.stderr = undefined;
      service.runner.inject.exit = undefined;
      expect({ state: failed.state, code: failed.code }).toEqual({ state: "failed", code: "GIT_FAILED" });
      expect((failed.result as { outputTail?: string }).outputTail).toContain("https://<redacted>@example.invalid/t.git");
      expect(JSON.stringify(failed)).not.toContain("user@");
      // A stall of an Add without user information keeps the command, so the check below is not vacuous.
      service.runner.inject.stall = isRemote("add");
      for (const [name, url, command] of [["s1", "https://example.invalid/s.git", true], ["s2", "https://user@example.invalid/s.git", false]] as const) {
        const release = service.runner.holdStart(isRemote("add"));
        const requestId = sendRun(service, r, await add(name, url));
        await until(() => (service.progress as { requestId?: string; stalled?: boolean }[]).some((e) => e.requestId === requestId && e.stalled === true), "stalled event");
        const remedy = (await service.getOperation(await service.operationId(requestId))).result as { stallRemedy?: { command?: string } };
        expect({ name, command: remedy.stallRemedy?.command !== undefined }).toEqual({ name, command });
        expect(JSON.stringify(remedy)).not.toContain("user@");
        release();
        expect((await service.response(requestId)).state).toBe("succeeded");
      }
      service.runner.inject.stall = null;
    });
  }, TIMEOUT_MS);

  caseTest("T010", "spec FR-013: a merge in progress refuses with OPERATION_IN_PROGRESS", SHELL, async () => {
    const f = fixture("t010-merge");
    git(f, ["remote", "add", "--", "origin", "https://example.invalid/o.git"]);
    f.h.write(`${f.repo}/.git/MERGE_HEAD`, `${head(f)}\n`);
    await withSync("t010-merge", async (service) => {
      const r = await register(service, f.repo);
      const token = rowOf(await list(service, r), "origin").token;
      const response = await review(service, r, { action: "remote-change", remote: "origin", token, change: { kind: "remove" } });
      expect({ state: response.state, code: response.code }).toEqual({ state: "failed", code: "OPERATION_IN_PROGRESS" });
    });
  }, TIMEOUT_MS);

  // Control mutation: drop the `remote-change` entry of FACT_REFUSALS. The run then gives STALE_REVIEW stale-remote.
  caseTest("T010", "spec FR-013: a merge that starts after the review refuses the run with OPERATION_IN_PROGRESS; the config stays", SHELL, async () => {
    const f = fixture("t010-merge-run");
    git(f, ["remote", "add", "--", "origin", "https://example.invalid/o.git"]);
    await withSync("t010-merge-run", async (service) => {
      const r = await register(service, f.repo);
      const token = rowOf(await list(service, r), "origin").token;
      const reviewed = await review(service, r, { action: "remote-change", remote: "origin", token, change: { kind: "set-url", url: "https://example.invalid/n.git" } });
      expect(reviewed.state).toBe("succeeded");
      const before = config(f);
      f.h.write(`${f.repo}/.git/MERGE_HEAD`, `${head(f)}\n`);
      const response = await run(service, r, reviewed.result!.workbenchToken);
      expect({ state: response.state, code: response.code }).toEqual({ state: "failed", code: "OPERATION_IN_PROGRESS" });
      expect(config(f)).toBe(before);
    });
  }, TIMEOUT_MS);
});

describeGit("remote-change: Rename and Remove (T012)", () => {
  let global = "";
  let h: GitHost | null = null;
  beforeAll(() => {
    h = hostFor("t012-global");
    global = h.read(h.globalConfig)?.toString("utf8") ?? "";
  });
  afterAll(() => h!.write(h!.globalConfig, global));

  function tracked(name: string): Fixture {
    const f = fixture(name);
    const oid = head(f);
    git(f, ["remote", "add", "--", "fork", "https://example.invalid/fork.git"]);
    git(f, ["remote", "add", "--", "keep", "https://example.invalid/keep.git"]);
    for (const ref of ["refs/remotes/fork/main", "refs/remotes/fork/topic", "refs/remotes/keep/main"]) git(f, ["update-ref", ref, oid]);
    git(f, ["symbolic-ref", "refs/remotes/fork/HEAD", "refs/remotes/fork/main"]);
    git(f, ["branch", "-q", "--set-upstream-to", "fork/main", "main"]);
    git(f, ["config", "remote.pushDefault", "fork"]);
    return f;
  }

  caseTest("T012", "SC-001: Rename and Remove equal Git's own commands on a copy; the Remove review lists the branches, the count, and the default push remote", SHELL, async () => {
    for (const kind of ["rename", "remove"] as const) {
      const f = tracked(`t012-${kind}`);
      const c = copyOf(f);
      f.h.write(f.h.globalConfig, `${global}[remote]\n\tpushDefault = fork\n`);
      await withSync(`t012-${kind}`, async (service) => {
        const r = await register(service, f.repo);
        const change = kind === "rename" ? { kind, name: "upstream" } : { kind };
        const { plan, response } = await changed(service, r, "fork", change);
        expect(plan).toMatchObject({ kind, remote: "fork", trackingCount: 2, upstreamOf: ["main"], pushDefault: true, otherPushDefault: ["global"] });
        git(c, kind === "rename" ? ["remote", "rename", "--", "fork", "upstream"] : ["remote", "remove", "--", "fork"]);
        expect({ state: response.state, ...state(f) }).toEqual({ state: "succeeded", ...state(c) });
      });
      f.h.write(f.h.globalConfig, global);
    }
  }, TIMEOUT_MS);

  caseTest("T012", "research.md R6: Rename and Remove need workbench trust, as Git runs the reference-transaction hook; a URL change needs none", SHELL, async () => {
    const f = tracked("t012-trust");
    const log = `${f.h.root}/hook.log`;
    const hook = `${f.repo}/.git/hooks/reference-transaction`;
    f.h.write(hook, `#!/bin/sh\necho "$1" >> '${log}'\n`);
    chmodSync(hook, 0o755);
    await withSync("t012-trust", async (service) => {
      const r = await register(service, f.repo);
      expect((await service.readTrust(r.repositoryId)).result!.approvalRequired.workbench).toBe(true);
      const token = () => list(service, r).then((v) => rowOf(v, "fork").token);
      for (const change of [{ kind: "rename", name: "upstream" }, { kind: "remove" }]) {
        const refused = await review(service, r, { action: "remote-change", remote: "fork", token: await token(), change });
        expect({ change, state: refused.state, code: refused.code }).toEqual({ change, state: "failed", code: "TRUST_REQUIRED" });
      }
      expect(f.h.read(log)).toBeNull();
      const { response } = await changed(service, r, "fork", { kind: "set-url", url: "https://example.invalid/moved.git" });
      expect(response.state).toBe("succeeded");
      expect((await service.approveTrust(r.repositoryId, "branch")).state).toBe("succeeded");
      expect((await changed(service, r, "fork", { kind: "rename", name: "upstream" })).response.state).toBe("succeeded");
      expect(f.h.read(log)?.toString("utf8")).toContain("committed");
    });
  }, TIMEOUT_MS);

  caseTest("T012", "spec FR-014: a fetch refspec without :refs/remotes/<old>/ blocks Rename with custom-fetch-refspec and changes nothing", SHELL, async () => {
    const f = tracked("t012-refspec");
    git(f, ["config", "--add", "remote.fork.fetch", "+refs/heads/main:refs/heads/mirror"]);
    const before = state(f);
    await withSync("t012-refspec", async (service) => {
      const r = await register(service, f.repo);
      const v = await list(service, r);
      expect(rowOf(v, "fork").renameBlocked).toBe("custom-fetch-refspec");
      const response = await review(service, r, { action: "remote-change", remote: "fork", token: rowOf(v, "fork").token, change: { kind: "rename", name: "upstream" } });
      expect(refusal(response)).toEqual(unavailable("custom-fetch-refspec"));
      expect(state(f)).toEqual(before);
    });
  }, TIMEOUT_MS);

  // T046. Git moves the config section before it prepares the ref transaction, so its exit 128 leaves half a rename (builtin/remote.c `mv`).
  // Control mutation: skip the renamed remote in `overlaps`.
  caseTest("T046", "spec FR-012: Rename a to a/b with a branch b, and a/b to a, refuse with remote-name-overlap and change nothing; Git's own command on a copy stops halfway", SHELL, async () => {
    for (const [name, from, to] of [["nest", "a", "a/b"], ["unnest", "a/b", "a"]] as const) {
      const f = fixture(`t046-${name}`);
      git(f, ["remote", "add", "--", from, "https://example.invalid/a.git"]);
      for (const branch of ["b", "c"]) git(f, ["update-ref", `refs/remotes/${from}/${branch}`, head(f)]);
      const before = state(f);
      const c = copyOf(f);
      expect(gitRun(c.h, c.repo, ["remote", "rename", "--", from, to], { allowExit: [128] }).exitCode).toBe(128);
      expect(refs(c)).toBe(before.refs);
      expect(config(c)).not.toBe(before.config);
      await withSync(`t046-${name}`, async (service) => {
        const r = await register(service, f.repo);
        const token = rowOf(await list(service, r), from).token;
        expect(refusal(await review(service, r, { action: "remote-change", remote: from, token, change: { kind: "rename", name: to } }))).toEqual(unavailable("remote-name-overlap"));
        expect(state(f)).toEqual(before);
      });
    }
  }, TIMEOUT_MS);

  // A case-insensitive file system gives one lock path to both names. Control mutation: compare the names as on a case-sensitive file system.
  caseTest("T046", "spec FR-012: Rename Fork to fork refuses with remote-name-case; Git's own command on a copy stops halfway; Rename to tmp and then to fork works", [...SHELL, "windows-path-rules"], async () => {
    const f = fixture("t046-case");
    git(f, ["remote", "add", "--", "Fork", "https://example.invalid/fork.git"]);
    git(f, ["update-ref", "refs/remotes/Fork/main", head(f)]);
    git(f, ["branch", "-q", "--set-upstream-to", "Fork/main", "main"]);
    expect(gitOut(f.h, f.repo, ["config", "get", "--type=bool", "core.ignorecase"]).trim()).toBe("true");
    const before = state(f);
    const c = copyOf(f);
    expect(gitRun(c.h, c.repo, ["remote", "rename", "--", "Fork", "fork"], { allowExit: [128] }).exitCode).toBe(128);
    expect(refs(c)).toBe(before.refs);
    expect(config(c)).not.toBe(before.config);
    await withSync("t046-case", async (service) => {
      const r = await register(service, f.repo);
      const token = rowOf(await list(service, r), "Fork").token;
      expect(refusal(await review(service, r, { action: "remote-change", remote: "Fork", token, change: { kind: "rename", name: "fork" } }))).toEqual(unavailable("remote-name-case"));
      expect(state(f)).toEqual(before);
      for (const [from, name] of [["Fork", "tmp"], ["tmp", "fork"]] as const) expect((await changed(service, r, from, { kind: "rename", name })).response.state).toBe("succeeded");
      expect(refs(f)).toBe(before.refs.replace("refs/remotes/Fork/main", "refs/remotes/fork/main"));
      expect(gitOut(f.h, f.repo, ["rev-parse", "--abbrev-ref", "main@{upstream}"]).trim()).toBe("fork/main");
    });
  }, TIMEOUT_MS);

  caseTest("T046", "spec FR-012: a change to the reftable format after the registration counts, so Rename Fork to fork equals Git's own command on a copy", [...SHELL, "windows-path-rules"], async () => {
    const f = fixture("t046-reftable");
    git(f, ["remote", "add", "--", "Fork", "https://example.invalid/fork.git"]);
    git(f, ["update-ref", "refs/remotes/Fork/main", head(f)]);
    await withSync("t046-reftable", async (service) => {
      const r = await register(service, f.repo);
      git(f, ["refs", "migrate", "--ref-format=reftable"]);
      const c = copyOf(f);
      git(c, ["remote", "rename", "--", "Fork", "fork"]);
      expect((await changed(service, r, "Fork", { kind: "rename", name: "fork" })).response.state).toBe("succeeded");
      expect(state(f)).toEqual(state(c));
    });
  }, TIMEOUT_MS);

  // Control mutation: skip the ref check of `renameConflict`.
  caseTest("T046", "spec FR-012: Rename refuses with remote-refs-exist when a ref exists at, below, or above the new name; Git's own command stops halfway or adopts the ref", SHELL, async () => {
    for (const [name, to, leftover, exit] of [["same", "c", "c/main", 128], ["other", "c", "c/old", 0], ["at", "c", "c", 128], ["above", "c/d", "c", 128]] as const) {
      const f = fixture(`t046-left-${name}`);
      git(f, ["remote", "add", "--", "origin", "https://example.invalid/o.git"]);
      for (const ref of ["origin/main", leftover]) git(f, ["update-ref", `refs/remotes/${ref}`, head(f)]);
      const before = state(f);
      const c = copyOf(f);
      expect({ name, exit: gitRun(c.h, c.repo, ["remote", "rename", "--", "origin", to], { allowExit: [0, 128] }).exitCode }).toEqual({ name, exit });
      expect(config(c)).not.toBe(before.config);
      await withSync(`t046-left-${name}`, async (service) => {
        const r = await register(service, f.repo);
        const token = rowOf(await list(service, r), "origin").token;
        expect({ name, ...refusal(await review(service, r, { action: "remote-change", remote: "origin", token, change: { kind: "rename", name: to } })) }).toEqual({ name, ...unavailable("remote-refs-exist") });
        expect(state(f)).toEqual(before);
      });
    }
  }, TIMEOUT_MS);

  caseTest("T046", "spec FR-012: refs of the remote Fork refuse Rename origin to fork with remote-refs-exist on a case-insensitive file system", [...SHELL, "windows-path-rules"], async () => {
    const f = fixture("t046-left-case");
    for (const name of ["origin", "Fork"]) git(f, ["remote", "add", "--", name, "https://example.invalid/o.git"]);
    for (const ref of ["origin/main", "Fork/main"]) git(f, ["update-ref", `refs/remotes/${ref}`, head(f)]);
    const before = state(f);
    await withSync("t046-left-case", async (service) => {
      const r = await register(service, f.repo);
      const token = rowOf(await list(service, r), "origin").token;
      expect(refusal(await review(service, r, { action: "remote-change", remote: "origin", token, change: { kind: "rename", name: "fork" } }))).toEqual(unavailable("remote-refs-exist"));
      expect(state(f)).toEqual(before);
    });
  }, TIMEOUT_MS);

  // Git stores the refs of both names at one path. Control mutation: compare the names as on a case-sensitive file system.
  caseTest("T046", "spec FR-012: Add and Rename to fork or fork/x beside Fork refuse with remote-name-overlap; Git's own Add on a copy lets a fork ref overwrite the Fork ref", [...SHELL, "windows-path-rules"], async () => {
    const f = fixture("t046-add-case");
    for (const name of ["origin", "Fork"]) git(f, ["remote", "add", "--", name, "https://example.invalid/o.git"]);
    const c = copyOf(f);
    git(c, ["update-ref", "refs/remotes/Fork/main", head(c)]);
    git(c, ["remote", "add", "--", "fork", "https://example.invalid/f.git"]);
    git(c, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "later"]);
    git(c, ["update-ref", "refs/remotes/fork/main", head(c)]);
    expect(gitOut(c.h, c.repo, ["rev-parse", "refs/remotes/Fork/main"]).trim()).toBe(head(c));
    const before = state(f);
    await withSync("t046-add-case", async (service) => {
      const r = await register(service, f.repo);
      const token = rowOf(await list(service, r), "origin").token;
      for (const name of ["fork", "fork/x"]) {
        expect({ name, ...refusal(await review(service, r, { action: "remote-change", change: { kind: "add", name, url: "https://example.invalid/f.git" } })) }).toEqual({ name, ...unavailable("remote-name-overlap") });
        expect({ name, ...refusal(await review(service, r, { action: "remote-change", remote: "origin", token, change: { kind: "rename", name } })) }).toEqual({ name, ...unavailable("remote-name-overlap") });
      }
      expect(state(f)).toEqual(before);
      // The `reftable` format keeps the names apart.
      git(f, ["refs", "migrate", "--ref-format=reftable"]);
      expect((await changed(service, r, null, { kind: "add", name: "fork", url: "https://example.invalid/f.git" })).response.state).toBe("succeeded");
    });
  }, TIMEOUT_MS);

  // Control mutation: check the refs for Add too in `pathConflict`.
  caseTest("T046", "spec FR-012: Add of c beside leftover refs of c equals Git's own command on a copy", SHELL, async () => {
    const f = fixture("t046-add-left");
    git(f, ["update-ref", "refs/remotes/c/main", head(f)]);
    const c = copyOf(f);
    git(c, ["remote", "add", "--", "c", "https://example.invalid/c.git"]);
    await withSync("t046-add-left", async (service) => {
      const r = await register(service, f.repo);
      expect((await changed(service, r, null, { kind: "add", name: "c", url: "https://example.invalid/c.git" })).response.state).toBe("succeeded");
      expect(state(f)).toEqual(state(c));
    });
  }, TIMEOUT_MS);

  // Control mutation: keep the renamed remote in the name search of `pathConflict`.
  caseTest("T046", "spec FR-012: Rename of Fork without refs to fork/x is no overlap with Fork itself and equals Git's own command on a copy", [...SHELL, "windows-path-rules"], async () => {
    const f = fixture("t046-self-case");
    git(f, ["remote", "add", "--", "Fork", "https://example.invalid/f.git"]);
    const c = copyOf(f);
    git(c, ["remote", "rename", "--", "Fork", "fork/x"]);
    await withSync("t046-self-case", async (service) => {
      const r = await register(service, f.repo);
      expect((await changed(service, r, "Fork", { kind: "rename", name: "fork/x" })).response.state).toBe("succeeded");
      expect(state(f)).toEqual(state(c));
    });
  }, TIMEOUT_MS);

  caseTest("T012", "spec FR-009: a ref change after the Remove review stops the run with stale-remote", SHELL, async () => {
    const f = tracked("t012-ref-stale");
    await withSync("t012-ref-stale", async (service) => {
      const r = await register(service, f.repo);
      const token = rowOf(await list(service, r), "fork").token;
      const reviewed = await review(service, r, { action: "remote-change", remote: "fork", token, change: { kind: "remove" } });
      git(f, ["update-ref", "refs/remotes/fork/new", head(f)]);
      const before = state(f);
      expect(refusal(await run(service, r, reviewed.result!.workbenchToken))).toEqual({ state: "failed", code: "STALE_REVIEW", reason: "stale-remote" });
      expect(state(f)).toEqual(before);
    });
  }, TIMEOUT_MS);
});

describeGit("remote-change: key file entries (T012, T013)", () => {
  // Spec FR-024: key files exist only for a Windows repository. The T012 SC-001 case on Linux proves that a non-Windows service sends no `keyFiles`.
  const WINDOWS_SHELL = ["shell-double", "windows-path-rules"] as const;
  const UNKNOWN_KEY = "c".repeat(64);
  type Entry = { worktreeKey: string; remote: string; path: string };
  const entry = (worktreeKey: string, remote: string): Entry => ({ worktreeKey, remote, path: `C:\\keys\\${remote}-${worktreeKey.slice(0, 8)}.ppk` });
  const sorted = (entries: readonly Entry[]) => entries.map((e) => JSON.stringify(e)).sort();
  const keyFrames = (service: Service) => service.runner.frames.filter((frame) => frame.type === "keyFiles") as { remote: string; to: string | null; worktreeKeys: string[] }[];

  // A repository with remotes `fork` and `keep` and a linked worktree `side`.
  function linked(name: string): { f: Fixture; side: string } {
    const f = fixture(name);
    git(f, ["remote", "add", "--", "fork", "https://example.invalid/fork.git"]);
    git(f, ["remote", "add", "--", "keep", "https://example.invalid/keep.git"]);
    const side = `${f.h.root}/side`;
    git(f, ["worktree", "add", "-q", "-b", "side", "--", side]);
    return { f, side };
  }
  // The worktree key from a registration in its own service, so a later folder removal meets no open workspace.
  async function keyOf(name: string, path: string): Promise<string> {
    let key = "";
    await withSync(name, async (service) => void (key = (await register(service, path)).worktreeKey));
    return key;
  }

  caseTest("T013", "spec FR-024: Rename moves and Remove deletes the entries of every listed worktree; entries of other remotes and unknown worktrees stay", WINDOWS_SHELL, async () => {
    for (const kind of ["rename", "remove"] as const) {
      const { f, side } = linked(`t013-${kind}`);
      const sideKey = await keyOf(`t013-${kind}-side`, side);
      await withSync(`t013-${kind}`, async (service) => {
        const r = await register(service, f.repo);
        expect(sideKey).not.toBe(r.worktreeKey);
        // `side`/`upstream` is an old entry of the new name. The moved entry replaces it.
        service.runner.inject.keyFiles = [entry(r.worktreeKey, "fork"), entry(sideKey, "fork"), entry(UNKNOWN_KEY, "fork"), entry(r.worktreeKey, "keep"), entry(sideKey, "upstream")];
        const { response } = await changed(service, r, "fork", kind === "rename" ? { kind, name: "upstream" } : { kind });
        expect({ state: response.state, code: response.code }).toEqual({ state: "succeeded", code: undefined });
        expect(gitOut(f.h, f.repo, ["remote"]).split("\n").filter((n) => n !== "")).toEqual(kind === "rename" ? ["keep", "upstream"] : ["keep"]);
        const frames = keyFrames(service);
        expect(frames.map((frame) => ({ remote: frame.remote, to: frame.to, keys: [...frame.worktreeKeys].sort() }))).toEqual([{ remote: "fork", to: kind === "rename" ? "upstream" : null, keys: [r.worktreeKey, sideKey].sort() }]);
        const moved = (e: Entry) => ({ ...e, remote: "upstream" });
        const expected =
          kind === "rename"
            ? [moved(entry(r.worktreeKey, "fork")), moved(entry(sideKey, "fork")), entry(UNKNOWN_KEY, "fork"), entry(r.worktreeKey, "keep")]
            : [entry(UNKNOWN_KEY, "fork"), entry(r.worktreeKey, "keep"), entry(sideKey, "upstream")];
        expect(sorted(service.runner.inject.keyFiles)).toEqual(sorted(expected));
      });
    }
  }, TIMEOUT_MS);

  caseTest("T013", "research.md R7: a listed worktree whose folder is missing has no key, so its entries stay", WINDOWS_SHELL, async () => {
    const { f, side } = linked("t013-missing");
    const sideKey = await keyOf("t013-missing-side", side);
    rmSync(side, { recursive: true, force: true });
    expect(gitOut(f.h, f.repo, ["worktree", "list", "--porcelain"])).toContain("\nprunable ");
    await withSync("t013-missing", async (service) => {
      const r = await register(service, f.repo);
      service.runner.inject.keyFiles = [entry(r.worktreeKey, "fork"), entry(sideKey, "fork")];
      const { response } = await changed(service, r, "fork", { kind: "rename", name: "upstream" });
      expect(response.state).toBe("succeeded");
      expect(keyFrames(service).map((frame) => frame.worktreeKeys)).toEqual([[r.worktreeKey]]);
      expect(sorted(service.runner.inject.keyFiles)).toEqual(sorted([{ ...entry(r.worktreeKey, "fork"), remote: "upstream" }, entry(sideKey, "fork")]));
    });
  }, TIMEOUT_MS);

  caseTest("T013", "spec FR-024: a failed Rename or Remove sends no keyFiles request and keeps the entries", WINDOWS_SHELL, async () => {
    for (const kind of ["rename", "remove"] as const) {
      const { f } = linked(`t013-failed-${kind}`);
      const before = state(f);
      await withSync(`t013-failed-${kind}`, async (service) => {
        const r = await register(service, f.repo);
        const seeded = [entry(r.worktreeKey, "fork"), entry(r.worktreeKey, "keep")];
        service.runner.inject.keyFiles = structuredClone(seeded);
        service.runner.inject.exit = (call) => (isRemote(kind)(call) ? 1 : undefined);
        const { response } = await changed(service, r, "fork", kind === "rename" ? { kind, name: "upstream" } : { kind });
        service.runner.inject.exit = undefined;
        expect({ state: response.state, code: response.code }).toEqual({ state: "failed", code: "GIT_FAILED" });
        expect(state(f)).toEqual(before);
        expect(keyFrames(service)).toEqual([]);
        expect(service.runner.inject.keyFiles).toEqual(seeded);
      });
    }
  }, TIMEOUT_MS);

  // Another program ends the Rename process and its hook. The process is a child of this test process.
  function killRename(): void {
    const query = `Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid} AND Name='git.exe' AND CommandLine LIKE '% remote rename %'" | ForEach-Object ProcessId`;
    const listed = Bun.spawnSync(["powershell.exe", "-NoProfile", "-Command", query], { timeout: 30_000 });
    const pids = listed.stdout.toString().split(/\s+/).filter((pid) => pid !== "");
    expect(pids).toHaveLength(1);
    expect(Bun.spawnSync(["taskkill.exe", "/F", "/T", "/PID", pids[0]!], { timeout: 30_000 }).exitCode).toBe(0);
  }

  // git-remote(1) Rename writes the configuration first. Then the hook holds the ref transaction, so Git ends between the two writes.
  for (const end of ["Cancel", "a process kill"] as const)
    caseTest("T014", `spec FR-010 and FR-017: ${end} during Rename of a remote with 10,000 branches reports the re-read state, and the key file entries stay`, WINDOWS_SHELL, async () => {
      const name = end === "Cancel" ? "t014-cancel" : "t014-kill";
      const { f } = linked(name);
      const oid = head(f);
      // refs/packed-backend.c format. Git needs minutes to create this many loose refs on Windows.
      const branches = Array.from({ length: 10_000 }, (_, i) => `${oid} refs/remotes/fork/b${10_000 + i}\n`);
      f.h.write(`${f.repo}/.git/packed-refs`, `# pack-refs with: peeled fully-peeled sorted \n${branches.join("")}`);
      const reached = `${f.h.root}/reached`;
      const hook = `${f.repo}/.git/hooks/reference-transaction`;
      f.h.write(hook, `#!/bin/sh\necho $PPID >> '${reached}'\nfor i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do sleep 1; done\nexit 1\n`);
      chmodSync(hook, 0o755);
      await withSync(name, async (service) => {
        const r = await register(service, f.repo);
        expect((await service.approveTrust(r.repositoryId, "branch")).state).toBe("succeeded");
        const seeded = [entry(r.worktreeKey, "fork"), entry(r.worktreeKey, "keep")];
        service.runner.inject.keyFiles = structuredClone(seeded);
        const token = rowOf(await list(service, r), "fork").token;
        const reviewed = await review(service, r, { action: "remote-change", remote: "fork", token, change: { kind: "rename", name: "upstream" } });
        expect(reviewed.state).toBe("succeeded");
        const requestId = sendRun(service, r, reviewed.result!.workbenchToken);
        await until(() => f.h.read(reached) !== null, "the held ref transaction", 60_000);
        const operationId = await service.operationId(requestId);
        if (end === "Cancel") await service.cancel(operationId);
        else killRename();
        const response = await service.response<{ view?: View }>(requestId, 60_000);
        // Windows gives a process that another process ended an exit code. A canceled call has none.
        const { exitCode } = service.runner.calls.find(isRemote("rename"))!.exit!;
        expect(end === "Cancel" ? exitCode === null : exitCode !== null && exitCode !== 0).toBe(true);
        expect({ state: response.state, view: response.result?.view !== undefined }).toEqual({ state: "failed-with-effects", view: true });
        const { view } = response.result!;
        rmSync(hook);
        // The view is the state on disk, not the reviewed target: Git changed the configuration and no ref.
        const names = gitOut(f.h, f.repo, ["remote"]).trim().split("\n");
        expect(names).toEqual(["keep", "upstream"]);
        const refsAt = (prefix: string) => gitOut(f.h, f.repo, ["for-each-ref", "--format=%(refname)", prefix]).split("\n").filter((l) => l !== "").length;
        expect([refsAt("refs/remotes/fork/"), refsAt("refs/remotes/upstream/")]).toEqual([10_000, 0]);
        const fetch = gitOut(f.h, f.repo, ["config", "--get-all", "remote.upstream.fetch"]).trim();
        const tracking = refsAt(fetch.slice(fetch.indexOf(":") + 1, -1));
        expect({ names: view!.rows.map((row) => row.name), tracking: rowOf(view!, "upstream").trackingCount }).toEqual({ names, tracking });
        expect(view).toEqual(await list(service, r));
        expect(keyFrames(service)).toEqual([]);
        expect(service.runner.inject.keyFiles).toEqual(seeded);
      });
    }, TIMEOUT_MS);

  caseTest("T013", "spec FR-024: Git renamed the remote but the settings write failed: completed-with-effects with keyFiles save-failed, and the entries stay", WINDOWS_SHELL, async () => {
    const { f } = linked("t013-write");
    const c = copyOf(f);
    await withSync("t013-write", async (service) => {
      const r = await register(service, f.repo);
      const seeded = [entry(r.worktreeKey, "fork")];
      service.runner.inject.keyFiles = structuredClone(seeded);
      service.runner.inject.keyFilesFail = true;
      const { response } = await changed(service, r, "fork", { kind: "rename", name: "upstream" });
      git(c, ["remote", "rename", "--", "fork", "upstream"]);
      expect({ state: response.state, code: response.code, keyFiles: (response.result as { keyFiles?: string } | undefined)?.keyFiles }).toEqual({
        state: "completed-with-effects",
        code: "COMPLETED_WITH_EFFECTS",
        keyFiles: "save-failed",
      });
      expect(config(f)).toEqual(config(c));
      expect(keyFrames(service)).toHaveLength(1);
      expect(service.runner.inject.keyFiles).toEqual(seeded);
    });
  }, TIMEOUT_MS);

  // T047: an entry holds no URL, and Settings accepts an entry for a name without a remote. So no fact tells an old entry from a prepared one.
  caseTest("T047", "spec FR-024 limit: after a removal outside Arbareto, Add with the old name sends no keyFiles request and keeps the entry", WINDOWS_SHELL, async () => {
    const { f } = linked("t047-add");
    await withSync("t047-add", async (service) => {
      const r = await register(service, f.repo);
      const seeded = [entry(r.worktreeKey, "fork")];
      service.runner.inject.keyFiles = structuredClone(seeded);
      git(f, ["remote", "remove", "--", "fork"]);
      expect((await changed(service, r, null, { kind: "add", name: "fork", url: "https://example.invalid/other.git" })).response.state).toBe("succeeded");
      expect(keyFrames(service)).toEqual([]);
      expect(service.runner.inject.keyFiles).toEqual(seeded);
    });
  }, TIMEOUT_MS);

  caseTest("T013", "spec FR-024: a URL change sends no keyFiles request", WINDOWS_SHELL, async () => {
    const { f } = linked("t013-url");
    await withSync("t013-url", async (service) => {
      const r = await register(service, f.repo);
      expect((await changed(service, r, "fork", { kind: "set-url", url: "https://example.invalid/moved.git" })).response.state).toBe("succeeded");
      expect(keyFrames(service)).toEqual([]);
    });
  }, TIMEOUT_MS);
});
