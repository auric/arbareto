// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 022 T031: `listRemotes`, `remote-change`, `prune-check`, and `remote-prune` through the distro Git of `ARBARETO_WSL_DISTRO` (spec FR-002 to FR-022). `Local: WSL`, alone.
// Run it only in `Ubuntu-26.04` (Git 2.55.0). Never set `ARBARETO_WSL_ORDER_DISTROS`. Never run `wsl --shutdown`, `--terminate`, or `--unregister`.
// The oracle is the distro Git's own command on a `cp -a` copy. Each case compares the configuration bytes, the refs, and the reflog names.
// The `trace2.eventTarget` file of the owned global configuration lies in the distro. Each Git call of the service must appear there with the distro Git version (git-config(1) `trace2.*`).
// The R2 to R4 case prints `OBSERVATION T031` lines. A `match=false` line is a finding for research.md, not a failure.
// Control mutation 1: in `start` of `bun-runner.ts`, run the Windows Git in the UNC folder for each `remote` command. The trace check must fail.
// Control mutation 2: drop `--push` from the `set-push-url` arguments in `remotes.ts`. The state comparison of the change case must fail.

import { describe, expect } from "bun:test";
import { printOrigin } from "../origin";
import { obs, observationLine } from "../git/fact-runner";
import { outcome, readOk, SUCCEEDED } from "../git/hunk-harness";
import { fc, gitOut, gitRun, importStream, type GitHost } from "../git/remote-fixtures";
import type { RegistrationResult, Service } from "../git/service-harness";
import { ANY_EXIT, sendSync, type Reviewed as SyncReviewed } from "../git/sync-harness";
import { hostOf, open, refusalOf, request, RESPONSE_MS, review, runToken, token, unavailable, useWorkbenchWsl, W, withWsl } from "./workbench-wsl-harness";
import type { WslHost } from "./wsl-host";

for (const module of ["remotes", "remotes-prune", "sync"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
printOrigin("./remotes-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

const url = (name: string) => `https://example.invalid/${name}.git`;

interface Fixture {
  w: WslHost;
  h: GitHost;
  root: string;
  repo: string;
  trace: string;
  head: string;
}

let builds = 0;
// `repo` holds one commit on `main` and no remote.
function fixture(w: WslHost, name: string): Fixture {
  const root = `${hostOf(w).root}/t031-${name}-${++builds}`;
  const trace = `${root}/trace.json`;
  const h = hostOf(w, `[trace2]\n\teventTarget = ${trace}\n`);
  h.write(trace, "");
  const repo = `${root}/repo`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
  const marks = importStream(h, repo, [fc({ mark: 1, message: "base\n", files: { "a.txt": "a\n" } })]);
  gitRun(h, repo, ["reset", "-q", "--hard"]);
  return { w, h, root, repo, trace, head: marks.get(1)! };
}
let copies = 0;
function copyOf(f: Fixture): Fixture {
  const repo = `${f.root}/copy-${++copies}`;
  f.h.copy(f.repo, repo);
  return { ...f, repo };
}
const git = (f: Fixture, args: string[]) => gitRun(f.h, f.repo, args);
const state = (f: Fixture) => ({
  config: f.h.read(`${f.repo}/.git/config`)!.toString("utf8"),
  refs: gitOut(f.h, f.repo, ["for-each-ref", "--format=%(refname) %(objectname) %(symref)"]),
  reflogs: gitOut(f.h, f.repo, ["reflog", "list"]),
});
// Two tracking refs with reflogs, and the remote HEAD.
function track(f: Fixture, remote: string): void {
  for (const branch of ["main", "topic"]) git(f, ["update-ref", "--create-reflog", `refs/remotes/${remote}/${branch}`, f.head]);
  git(f, ["symbolic-ref", `refs/remotes/${remote}/HEAD`, `refs/remotes/${remote}/main`]);
}

// ---- The trace of the distro Git ----

const gitVersion = (f: Fixture) => gitOut(f.h, f.repo, ["version"]).trim().slice("git version ".length);
// The event format: the `version` event has `exe`, and the `start` event has `argv`. Both have `sid` (api-trace2 "Event Format").
// The WSL launch adds `-C <Linux folder>` after `--no-lazy-fetch` (contract §11 "Process launch").
function traced(f: Fixture): { exe: string; args: string[] }[] {
  const events = f.h.read(f.trace)!.toString("utf8").split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as { event: string; sid: string; exe?: string; argv?: string[] });
  const exes = new Map(events.filter((e) => e.event === "version").map((e) => [e.sid, e.exe!]));
  return events.filter((e) => e.event === "start").map((e) => ({ exe: exes.get(e.sid)!, args: e.argv!.slice(1).filter((_, i, all) => all[1] !== "-C" || (i !== 1 && i !== 2)) }));
}
// Every ended Git call of the service since `from` ran in the distro. A call with `script` runs no Git directly.
function expectDistroGit(f: Fixture, s: Service, from: number): void {
  const exe = gitVersion(f);
  const seen = new Set(traced(f).map((t) => JSON.stringify([t.exe, t.args])));
  const calls = s.runner.calls.slice(from).filter((c) => c.script === undefined && c.exit !== undefined);
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.map((c) => [...c.arguments]).filter((args) => !seen.has(JSON.stringify([exe, args])))).toEqual([]);
}

// ---- The service ----

type Url = { text: string; hasUserInfo: boolean; helper: string | null };
type Row = { name: string; token: string; trackingCount: number; fetchUrls: Url[]; pushUrls: Url[]; pushDefault: { scope: string; effective: boolean }[]; renameBlocked: string | null };
type View = { rows: Row[] };
type Change = { kind: string; name?: string; url?: string; value?: boolean };

async function list(s: Service, r: RegistrationResult): Promise<View> {
  const read = await readOk(s, r.repositoryId);
  const response = await request<View>(s, "listRemotes", {}, { repositoryId: r.repositoryId, repositoryGeneration: read.generation });
  expect(outcome(response)).toEqual(SUCCEEDED);
  return response.result!;
}
const rowOf = (v: View, name: string) => v.rows.find((row) => row.name === name)!;
async function payloadOf(s: Service, r: RegistrationResult, remote: string | null, change: Change) {
  return remote === null ? { action: "remote-change", change } : { action: "remote-change", remote, token: rowOf(await list(s, r), remote).token, change };
}
async function changed(s: Service, r: RegistrationResult, remote: string | null, change: Change) {
  const reviewed = await token(s, r, await payloadOf(s, r, remote, change));
  return { plan: reviewed.plan as Record<string, unknown>, response: await runToken(s, r, reviewed.workbenchToken) };
}
const refused = async (s: Service, r: RegistrationResult, remote: string | null, change: Change) => refusalOf(await review(s, r, await payloadOf(s, r, remote, change)));

// Each step runs in the service, and `oracle` runs on the copy. The states must be equal after each step.
async function follow(f: Fixture, c: Fixture, s: Service, r: RegistrationResult, steps: [string | null, Change, string[]][]): Promise<void> {
  for (const [remote, change, oracle] of steps) {
    const from = s.runner.calls.length;
    const { response } = await changed(s, r, remote, change);
    expectDistroGit(f, s, from);
    git(c, oracle);
    expect({ change, ...outcome(response), ...state(f) }).toEqual({ change, ...SUCCEEDED, ...state(c) });
  }
  // Spec FR-024: a WSL repository has no key file.
  expect(s.runner.frames.filter((frame) => frame.type === "keyFiles")).toEqual([]);
}

describe("T031 remotes in the distro", () => {
  W("Add, Change URL, the push URL, and the default push remote equal the distro Git's own command on a copy", async (w) => {
    const f = fixture(w, "change");
    const c = copyOf(f);
    await withWsl(w, "t031-change", async (s) => {
      const r = await open(s, w, f.repo);
      await follow(f, c, s, r, [
        [null, { kind: "add", name: "upstream", url: `${f.root}/server.git` }, ["remote", "add", "--", "upstream", `${f.root}/server.git`]],
        ["upstream", { kind: "set-url", url: url("moved") }, ["remote", "set-url", "--", "upstream", url("moved")]],
        ["upstream", { kind: "set-push-url", url: "https://user@example.invalid/push.git" }, ["remote", "set-url", "--push", "--", "upstream", "https://user@example.invalid/push.git"]],
        ["upstream", { kind: "push-default", value: true }, ["config", "set", "--local", "--", "remote.pushDefault", "upstream"]],
      ]);
      expect((await list(s, r)).rows).toMatchObject([
        { name: "upstream", trackingCount: 0, fetchUrls: [{ text: url("moved"), helper: null }], pushUrls: [{ text: "https://<redacted>@example.invalid/push.git", hasUserInfo: true }], pushDefault: [{ scope: "local", effective: true }] },
      ]);
      await follow(f, c, s, r, [
        ["upstream", { kind: "clear-push-url" }, ["config", "unset", "--local", "--all", "--", "remote.upstream.pushurl"]],
        ["upstream", { kind: "push-default", value: false }, ["config", "unset", "--local", "--", "remote.pushDefault"]],
      ]);
    });
  });

  W("Rename and Remove equal the distro Git's own command on a copy: refs, reflogs, the upstream, and the default push remote", async (w) => {
    for (const kind of ["rename", "remove"] as const) {
      const f = fixture(w, kind);
      for (const name of ["fork", "keep"]) {
        git(f, ["remote", "add", "--", name, url(name)]);
        track(f, name);
      }
      git(f, ["branch", "-q", "--set-upstream-to", "fork/main", "main"]);
      git(f, ["config", "set", "--local", "remote.pushDefault", "fork"]);
      const c = copyOf(f);
      await withWsl(w, `t031-${kind}`, async (s) => {
        const r = await open(s, w, f.repo);
        const from = s.runner.calls.length;
        const { plan, response } = await changed(s, r, "fork", kind === "rename" ? { kind, name: "upstream" } : { kind });
        expect(plan).toMatchObject({ kind, remote: "fork", trackingCount: 2, upstreamOf: ["main"], pushDefault: true });
        expectDistroGit(f, s, from);
        git(c, kind === "rename" ? ["remote", "rename", "--", "fork", "upstream"] : ["remote", "remove", "--", "fork"]);
        expect({ kind, ...outcome(response), ...state(f) }).toEqual({ kind, ...SUCCEEDED, ...state(c) });
        expect(s.runner.frames.filter((frame) => frame.type === "keyFiles")).toEqual([]);
      });
    }
  });

  // Each name passes `git check-ref-format refs/remotes/<name>/test`. The characters are special to `sh`, to `cmd.exe`, or to the argument quoting of Windows.
  W("names with a leading dash, a dot, shell characters, and non-ASCII letters: Add, Default push remote, Rename, and Remove equal the distro Git on a copy", async (w) => {
    const f = fixture(w, "names");
    const c = copyOf(f);
    await withWsl(w, "t031-names", async (s) => {
      const r = await open(s, w, f.repo);
      for (const name of ["-dash", "a.b", "q'$x;&%PATH%", "\u00fcber/\u0436"]) {
        const next = `${name}2`;
        await follow(f, c, s, r, [
          [null, { kind: "add", name, url: url("odd") }, ["remote", "add", "--", name, url("odd")]],
          [name, { kind: "push-default", value: true }, ["config", "set", "--local", "--", "remote.pushDefault", name]],
        ]);
        for (const x of [f, c]) track(x, name);
        expect(rowOf(await list(s, r), name)).toMatchObject({ name, trackingCount: 2, fetchUrls: [{ text: url("odd") }] });
        await follow(f, c, s, r, [
          [name, { kind: "rename", name: next }, ["remote", "rename", "--", name, next]],
          [next, { kind: "remove" }, ["remote", "remove", "--", next]],
        ]);
      }
      // Windows cannot store `"` in a file name, and the distro can.
      const quoted = 'q"b';
      await follow(f, c, s, r, [
        [null, { kind: "add", name: quoted, url: url("odd") }, ["remote", "add", "--", quoted, url("odd")]],
        [quoted, { kind: "remove" }, ["remote", "remove", "--", quoted]],
      ]);
    });
  });

  // Spec FR-012: `core.ignoreCase` is not set in the distro, so the names `Fork` and `fork` have two paths.
  W("Rename of Fork to fork works on the case-sensitive file system and equals the distro Git on a copy", async (w) => {
    const f = fixture(w, "case");
    git(f, ["remote", "add", "--", "Fork", url("fork")]);
    track(f, "Fork");
    const c = copyOf(f);
    await withWsl(w, "t031-case", async (s) => {
      const r = await open(s, w, f.repo);
      await follow(f, c, s, r, [["Fork", { kind: "rename", name: "fork" }, ["remote", "rename", "--", "Fork", "fork"]]]);
    });
  });

  // transport.c `transport_get`: `remote.<name>.vcs` names the helper for every URL of the remote.
  W("the plan and the row name the remote helper of `remote.<name>.vcs` and of a `hg::` URL, and the change equals the distro Git on a copy", async (w) => {
    const f = fixture(w, "vcs");
    git(f, ["remote", "add", "--", "a", url("a")]);
    git(f, ["config", "set", "--local", "remote.a.vcs", "sample"]);
    const c = copyOf(f);
    await withWsl(w, "t031-vcs", async (s) => {
      const r = await open(s, w, f.repo);
      const plan = async (remote: string | null, change: Change) => (await token(s, r, await payloadOf(s, r, remote, change))).plan;
      expect(await plan("a", { kind: "set-url", url: url("n") })).toMatchObject({ url: { text: "", hasUserInfo: false, helper: "sample" } });
      expect(await plan(null, { kind: "add", name: "h", url: "hg::https://example.invalid/r" })).toMatchObject({ url: { text: "", hasUserInfo: false, helper: "hg" } });
      await follow(f, c, s, r, [
        ["a", { kind: "set-url", url: url("n") }, ["remote", "set-url", "--", "a", url("n")]],
        [null, { kind: "add", name: "h", url: "hg::https://example.invalid/r" }, ["remote", "add", "--", "h", "hg::https://example.invalid/r"]],
      ]);
      expect(rowOf(await list(s, r), "h").fetchUrls).toMatchObject([{ text: "", helper: "hg" }]);
    });
  });

  W("each refusal gives its code and changes nothing: exists, overlap, invalid name, credentials, custom refspec, leftover refs, and a stale list", async (w) => {
    const f = fixture(w, "refusals");
    git(f, ["remote", "add", "--", "a", url("a")]);
    git(f, ["remote", "add", "--", "b", url("b")]);
    git(f, ["config", "set", "--append", "--local", "remote.b.fetch", "+refs/heads/main:refs/heads/mirror"]);
    git(f, ["update-ref", "refs/remotes/left/main", f.head]);
    await withWsl(w, "t031-refusals", async (s) => {
      const r = await open(s, w, f.repo);
      const before = state(f);
      const add = (name: string, value = url("n")): [null, Change] => [null, { kind: "add", name, url: value }];
      const cases: [string, string | null, Change][] = [
        ["remote-exists", ...add("a")],
        ["remote-name-overlap", ...add("a/b")],
        ["invalid-remote-name", ...add("bad..name")],
        ["credentials-in-url", ...add("n", "https://user:secret@example.invalid/r.git")],
        ["custom-fetch-refspec", "b", { kind: "rename", name: "c" }],
        ["remote-refs-exist", "a", { kind: "rename", name: "left" }],
      ];
      for (const [reason, remote, change] of cases) expect({ reason, ...(await refused(s, r, remote, change)) }).toEqual({ reason, ...unavailable(reason) });
      expect(state(f)).toEqual(before);

      const old = await payloadOf(s, r, "a", { kind: "remove" });
      git(f, ["remote", "set-url", "--", "a", url("other")]);
      const after = state(f);
      expect(refusalOf(await review(s, r, old))).toEqual({ state: "failed", code: "STALE_REVIEW", result: { reason: "stale-remote" } });
      expect(state(f)).toEqual(after);
    });
  });

  W("Prune: the check lists the gone branches and changes nothing, and the run equals `git remote prune` of the distro Git on a copy", async (w) => {
    const seed = fixture(w, "prune");
    for (const branch of ["b1", "b2"]) git(seed, ["branch", "-q", branch]);
    const server = `${seed.root}/server.git`;
    gitRun(seed.h, seed.root, ["clone", "-q", "--bare", "--", seed.repo, server]);
    const f = { ...seed, repo: `${seed.root}/work` };
    gitRun(f.h, f.root, ["clone", "-q", "--", server, f.repo]);
    for (const branch of ["b1", "b2"]) gitRun(f.h, server, ["branch", "-q", "-D", branch]);
    const c = copyOf(f);
    await withWsl(w, "t031-prune", async (s) => {
      const r = await open(s, w, f.repo);
      const before = state(f);
      const from = s.runner.calls.length;
      const check = async () => {
        const read = await readOk(s, r.repositoryId);
        const reviewed = await request<SyncReviewed & { syncReviewToken: string }>(s, "reviewSync", { action: "prune-check", remote: "origin" }, { repositoryId: r.repositoryId, repositoryGeneration: read.generation });
        expect(outcome(reviewed)).toEqual(SUCCEEDED);
        const response = await s.response<{ prune?: { state: string; planId?: string; count?: number; candidates?: { shortName: string }[] } }>(sendSync(s, r, reviewed.result!.syncReviewToken), RESPONSE_MS);
        expect(outcome(response)).toEqual(SUCCEEDED);
        return response.result!.prune!;
      };
      const plan = await check();
      expect(plan).toMatchObject({ state: "ready", count: 2, candidates: [{ shortName: "origin/b1" }, { shortName: "origin/b2" }] });
      expect(state(f)).toEqual(before);
      const reviewed = await token(s, r, { action: "remote-prune", planId: plan.planId, count: plan.count });
      const response = await runToken(s, r, reviewed.workbenchToken);
      expectDistroGit(f, s, from);
      git(c, ["remote", "prune", "origin"]);
      expect({ ...outcome(response), deleted: response.result?.deleted, ...state(f) }).toEqual({ ...SUCCEEDED, deleted: 2, ...state(c) });
      expect(await check()).toEqual({ state: "empty" });
    });
  });

  // The research.md probes on Git 2.56 give the expected values.
  W("research.md R2 to R4 probes with the distro Git", async (w) => {
    const f = fixture(w, "facts");
    console.log(`OBSERVATION T031 git ${gitVersion(f)}`);
    const exit = (args: string[], at = f) => gitRun(at.h, at.repo, args, { allowExit: ANY_EXIT }).exitCode;
    for (const name of ["a", "x/y"]) git(f, ["remote", "add", "--", name, url(name)]);
    const found = [
      obs("R2 Add of an existing name", 3, exit(["remote", "add", "--", "a", url("a")])),
      obs("R2 Add of an invalid name", 128, exit(["remote", "add", "--", "bad..name", url("a")])),
      obs("R2 Add of a name with a leading dash", 0, exit(["remote", "add", "--", "-dash", url("a")])),
      obs("R2 Add of a/b beside a", 128, exit(["remote", "add", "--", "a/b", url("a")])),
      obs("R2 Add of x beside x/y", 128, exit(["remote", "add", "--", "x", url("a")])),
      obs("R2 set-url of a missing remote", 2, exit(["remote", "set-url", "--", "gone", url("a")])),
      obs("R2 config unset of a missing key", 5, exit(["config", "unset", "--local", "--all", "--", "remote.a.pushurl"])),
      obs("R2 check-ref-format of bad..name", 1, exit(["check-ref-format", "refs/remotes/bad..name/test"])),
      obs("R2 Rename of x/y to a/c beside a", 0, exit(["remote", "rename", "--", "x/y", "a/c"])),
    ];
    git(f, ["config", "set", "--append", "--local", "remote.a.url", url("a2")]);
    found.push(obs("R2 set-url of a remote with two URLs", 128, exit(["remote", "set-url", "--", "a", url("n")])));

    const left = fixture(w, "facts-left");
    git(left, ["remote", "add", "--", "origin", url("o")]);
    for (const ref of ["origin/main", "c/main", "d/other"]) git(left, ["update-ref", `refs/remotes/${ref}`, left.head]);
    found.push(obs("R2 Rename to c beside a leftover c/main", 128, exit(["remote", "rename", "--", "origin", "c"], copyOf(left))));
    found.push(obs("R2 Rename to d beside a leftover d/other", 0, exit(["remote", "rename", "--", "origin", "d"], copyOf(left))));

    const side = fixture(w, "facts-side");
    git(side, ["remote", "add", "--", "old", url("o")]);
    git(side, ["config", "set", "--append", "--local", "remote.old.fetch", "+refs/heads/main:refs/heads/mirror"]);
    git(side, ["config", "set", "--local", "remote.pushDefault", "old"]);
    const values = (at: Fixture, key: string) => gitOut(at.h, at.repo, ["config", "get", "--local", "--all", key], { allowExit: [0, 1] }).trimEnd().split("\n");
    found.push(obs("R3 Rename with a custom refspec", 0, exit(["remote", "rename", "--", "old", "new"], side)));
    found.push(obs("R3 the custom refspec stays", ["+refs/heads/*:refs/remotes/new/*", "+refs/heads/main:refs/heads/mirror"], values(side, "remote.new.fetch")));
    found.push(obs("R3 Rename moves remote.pushDefault", ["new"], values(side, "remote.pushDefault")));
    found.push(obs("R3 Remove", 0, exit(["remote", "remove", "--", "new"], side)));
    found.push(obs("R3 Remove drops remote.pushDefault", [""], values(side, "remote.pushDefault")));

    const o2 = fixture(w, "facts-prune");
    gitRun(o2.h, o2.root, ["clone", "-q", "--bare", "--", o2.repo, `${o2.root}/server.git`]);
    git(o2, ["remote", "add", "--", "o2", `${o2.root}/server.git`]);
    git(o2, ["update-ref", "refs/remotes/o2/main", o2.head]);
    git(o2, ["update-ref", "refs/remotes/o2/b2", o2.head]);
    git(o2, ["tag", "local-only"]);
    git(o2, ["config", "set", "--local", "fetch.pruneTags", "true"]);
    const before = state(o2);
    const printed = gitOut(o2.h, o2.repo, ["fetch", "--prune", "--no-prune-tags", "--dry-run", "--porcelain", "--no-recurse-submodules", "--", "o2"]);
    found.push(obs("R4 the pruned lines of --dry-run --porcelain", [`- ${o2.head} ${"0".repeat(o2.head.length)} refs/remotes/o2/b2`], printed.split("\n").filter((line) => line.startsWith("- "))));
    found.push(obs("R4 the dry run changes no ref", [before.refs], [state(o2).refs]));
    for (const o of found) console.log(observationLine("T031", o, f.h.label));
  });
});
