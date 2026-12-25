// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The configuration keys that start a program (001 contract §7, 001 research R16).
// Each case runs one real action with a canary in `.git/config`. It refuses before the approval, and the canary does not run. After the approval, the same action runs the canary.
// Control mutation for each case: remove the key from `programKey`. For the two cases with an empty last value, remove `remote` and `gc` from `each` in `buildListing`.

import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { describeGit, GIT } from "./git-binary";
import { startHttp401 } from "./http-401";
import { approve, commit, reviewOk } from "./hunk-harness";
import { gitOut, gitRun, nativeEnv, revParse, type GitHost } from "./remote-fixtures";
import { startRebase } from "./rebase-oracle";
import { caseTest, type Service } from "./service-harness";
import { ANY_EXIT, hostFor, native, register, reviewSync, sync, TIMEOUT_MS, withSync } from "./sync-harness";

printOrigin("../../src/git-service/trust.ts", import.meta.dir);
useFixtureRoot();

const TASK = "program-keys";
type Registered = Awaited<ReturnType<typeof register>>;
interface Fixture {
  h: GitHost;
  repo: string;
  // A shell script that writes `log`.
  canary: string;
  log: string;
}

function fixture(tag: string): Fixture {
  const h = hostFor(tag);
  const repo = `${h.root}/repo`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
  h.write(`${repo}/f`, "base\n");
  gitRun(h, repo, ["add", "f"]);
  gitRun(h, repo, ["commit", "-q", "-m", "base"]);
  const log = `${h.root}/canary.log`;
  const canary = `${h.root}/canary.sh`;
  h.write(canary, `#!/bin/sh\necho ran >> '${log}'\nexit 0\n`);
  return { h, repo, canary, log };
}

const config = (f: Fixture, ...entries: [string, string][]) => {
  for (const [key, value] of entries) gitRun(f.h, f.repo, ["config", "--add", key, value]);
};

// `act` gives the code of a refusal, or null when the action started.
async function asks(name: string, f: Fixture, cls: "reads" | "commit" | "sync" | "workbench", act: (service: Service, r: Registered) => Promise<string | null>, environment = nativeEnv()): Promise<void> {
  await withSync(name, async (service) => {
    const r = await register(service, f.repo);
    const code = await act(service, r);
    expect({ code, ran: existsSync(native(f.log)) }).toEqual({ code: "TRUST_REQUIRED", ran: false });
    expect((await service.readTrust(r.repositoryId)).result!.approvalRequired[cls]).toBe(true);
    await approve(service, r.repositoryId);
    await act(service, r);
    // The positive control: the action reaches the program.
    expect(existsSync(native(f.log))).toBe(true);
  }, { environment });
}

const syncAct = (payload: object) => async (service: Service, r: Registered): Promise<string | null> => {
  const review = await reviewSync(service, r, payload);
  if (review.state !== "succeeded") return review.code ?? "failed";
  await sync(service, r, review.result!.syncReviewToken!);
  return null;
};
const switchAct = (branch: string) => async (service: Service, r: Registered): Promise<string | null> => {
  const at = { repositoryId: r.repositoryId, repositoryGeneration: (await service.readWorkspace(r.repositoryId)).result?.generation ?? r.generation };
  const review = await service.request<{ workbenchToken: string }>("reviewWorkbench", { action: "switch", target: { ref: `refs/heads/${branch}` }, choice: "keep" }, at);
  if (review.state !== "succeeded") return review.code ?? "failed";
  const ran = await service.response(service.send("runWorkbench", { workbenchToken: review.result!.workbenchToken, start: true }, { repositoryId: r.repositoryId }));
  return ran.code === "TRUST_REQUIRED" ? ran.code : null;
};

// A loopback server in the place of another server. It writes `log` when the stored password of the user arrives.
function startOther(f: Fixture): { proxy: string; stop(): void } {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      if (request.headers.get("authorization") === `Basic ${btoa("fake:FAKE")}`) f.h.write(f.log, "password\n");
      return new Response("", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="other"' } });
    },
  });
  return { proxy: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}
// The user has a stored password for `stored.invalid`. No name server knows that host.
function storedPassword(f: Fixture, global = ""): Record<string, string> {
  const home = `${f.h.root}/home`;
  f.h.write(`${home}/.git-credentials`, "http://fake:FAKE@stored.invalid\n");
  return nativeEnv({ ...globalWith(f.h, `[credential]\n\thelper = store\n${global}`), HOME: native(home), USERPROFILE: native(home), XDG_CONFIG_HOME: native(`${home}/.config`) });
}

const REMOTE_ACTIONS = [
  { action: "fetch" },
  { action: "fetch-all" },
  { action: "pull", mode: "merge" },
  { action: "push" },
  { action: "force-push" },
  { action: "push-tag", ref: "refs/tags/v1", remote: "origin" },
  { action: "delete-remote-branch", ref: "refs/remotes/origin/topic" },
  { action: "delete-remote-tag", ref: "refs/tags/v1", remote: "origin" },
  { action: "prune-check", remote: "origin" },
];

const LFS_POINTER = `version https://git-lfs.github.com/spec/v1\noid sha256:${"4d7a2146".repeat(8)}\nsize 12345\n`;
// The entries that the Git for Windows installer writes to the system configuration. They come from the owned global file here.
const LFS_FILTER = '[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\tsmudge = git-lfs smudge -- %f\n\tprocess = git-lfs filter-process\n\trequired = true\n';
function globalWith(h: GitHost, text: string): Record<string, string> {
  const path = `${h.root}/case.gitconfig`;
  h.write(path, `[user]\n\tname = T\n\temail = t@example.invalid\n${text}`);
  return { GIT_CONFIG_GLOBAL: native(path) };
}
const gitText = (...args: string[]) => (GIT === null ? "" : Bun.spawnSync([GIT, ...args], { stdout: "pipe", stderr: "ignore" }).stdout.toString().trim());
const hasLfs = gitText("lfs", "version") !== "";
const beside = (path: string) => [resolve(gitText("--exec-path"), path)].find((p) => GIT !== null && existsSync(p));
const manager = beside("../../bin/git-credential-manager.exe");
const shell = beside("../../../usr/bin/sh.exe");
// A program outside Git itself. The case skips when this Git installation has none.
function programTest(name: string, found: boolean, body: () => Promise<void>): void {
  if (found) return caseTest(TASK, name, ["shell-double"], body, TIMEOUT_MS);
  console.log(`SKIP ${TASK} ${name}: the program is absent (unverified)`);
  test.skip(name, body);
}

describeGit("each program key asks the trust question", () => {
  // git-config(1): "Multiple hooks are supported". The empty second value names no program, and Git still runs the first one.
  for (const values of [1, 2]) {
    caseTest(TASK, `gc.recentObjectsHook with ${values} value(s): a commit whose automatic maintenance prunes objects`, ["shell-double"], async () => {
      const f = fixture(`gc-hook-${values}`);
      f.h.write(`${f.repo}/f`, "two\n");
      gitRun(f.h, f.repo, ["commit", "-q", "-a", "-m", "two"]);
      gitRun(f.h, f.repo, ["reset", "-q", "--hard", "HEAD~1"]);
      gitRun(f.h, f.repo, ["reflog", "expire", "--expire=now", "--all"]);
      for (let i = 0; i < 300; i++) f.h.write(`${f.h.root}/loose/${i}`, `loose ${i}\n`);
      gitRun(f.h, f.repo, ["hash-object", "-w", "--stdin-paths"], { input: Buffer.from(Array.from({ length: 300 }, (_, i) => `${f.h.root}/loose/${i}\n`).join("")) });
      config(f, ["maintenance.strategy", "gc"], ["maintenance.autoDetach", "false"], ["gc.auto", "1"], ["gc.pruneExpire", "now"], ["gc.recentObjectsHook", `'${f.canary}'`]);
      if (values === 2) config(f, ["gc.recentObjectsHook", ""]);
      await asks(`gc-hook-${values}`, f, "commit", async (service, r) => {
        f.h.write(`${f.repo}/f`, "staged\n");
        gitRun(f.h, f.repo, ["add", "f"]);
        const done = await commit(service, r.repositoryId, await reviewOk(service, r.repositoryId), "m\n");
        return done.state === "succeeded" || done.state === "completed-with-effects" ? null : done.code ?? "failed";
      });
    }, TIMEOUT_MS);
  }

  // remote.c `handle_config`: "more than one uploadpack given, using the first".
  for (const [key, payload] of [["uploadpack", { action: "fetch" }], ["receivepack", { action: "push", destination: { remote: "origin", branch: "side", setUpstream: false } }]] as const) {
    caseTest(TASK, `remote.<name>.${key} with an empty second value: Git runs the first one`, ["shell-double"], async () => {
      const f = fixture(`double-${key}`);
      const origin = `${f.h.root}/origin.git`;
      gitRun(f.h, f.h.root, ["init", "-q", "--bare", "-b", "main", "--", origin]);
      gitRun(f.h, f.repo, ["remote", "add", "origin", native(origin)]);
      gitRun(f.h, f.repo, ["push", "-q", "origin", "main"]);
      gitRun(f.h, f.repo, ["checkout", "-q", "-b", "side"]);
      config(f, [`remote.origin.${key}`, `'${f.canary}'`], [`remote.origin.${key}`, ""]);
      await asks(`double-${key}`, f, "sync", syncAct(payload));
    }, TIMEOUT_MS);
  }

  // wt-status.c `wt_longstatus_print_verbose` turns textconv on for the message file of `commit.verbose`.
  caseTest(TASK, "diff.<driver>.textconv: Continue of a merge with commit.verbose", ["shell-double"], async () => {
    const f = fixture("textconv");
    f.h.write(`${f.repo}/.gitattributes`, "f diff=x\n");
    gitRun(f.h, f.repo, ["add", "."]);
    gitRun(f.h, f.repo, ["commit", "-q", "-m", "attributes"]);
    gitRun(f.h, f.repo, ["checkout", "-q", "-b", "other"]);
    f.h.write(`${f.repo}/f`, "other\n");
    gitRun(f.h, f.repo, ["commit", "-q", "-a", "-m", "other"]);
    gitRun(f.h, f.repo, ["checkout", "-q", "main"]);
    f.h.write(`${f.repo}/f`, "main\n");
    gitRun(f.h, f.repo, ["commit", "-q", "-a", "-m", "main"]);
    gitRun(f.h, f.repo, ["merge", "-q", "other"], { allowExit: ANY_EXIT });
    f.h.write(`${f.repo}/f`, "resolved\n");
    gitRun(f.h, f.repo, ["add", "f"]);
    config(f, ["commit.verbose", "true"], ["diff.x.textconv", `'${f.canary}'`]);
    await asks("textconv", f, "sync", syncAct({ action: "continue" }));
  }, TIMEOUT_MS);

  // git-config(1) `log.showSignature`: `git log` runs `gpg.program` for a commit with a signature. A history copy can hold any signature text.
  // Control mutation: remove `--no-show-signature` from `rangeLogArgs`.
  caseTest(TASK, "gpg.program with log.showSignature: the commit list of an interactive rebase does not run it", ["shell-double"], async () => {
    const f = fixture("show-signature");
    const base = revParse(f.h, f.repo, "HEAD");
    const who = "T <t@example.invalid> 1700000000 +0000";
    const signed = `tree ${revParse(f.h, f.repo, "HEAD^{tree}")}\nparent ${base}\nauthor ${who}\ncommitter ${who}\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n AAAA\n -----END PGP SIGNATURE-----\n\nsigned\n`;
    const tip = gitOut(f.h, f.repo, ["hash-object", "-t", "commit", "-w", "--stdin"], { input: Buffer.from(signed) }).trim();
    gitRun(f.h, f.repo, ["update-ref", "refs/heads/main", tip]);
    config(f, ["log.showSignature", "true"], ["gpg.program", native(f.canary).replaceAll("\\", "/")]);
    await withSync("show-signature", async (service) => {
      const r = await register(service, f.repo);
      const read = await service.request("readRebaseRange", { base }, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
      expect({ state: read.state, ran: existsSync(native(f.log)) }).toEqual({ state: "succeeded", ran: false });
      // The positive control: the same configuration reaches the program.
      gitRun(f.h, f.repo, ["log", "-1", "--format=%H"], { allowExit: ANY_EXIT });
      expect(existsSync(native(f.log))).toBe(true);
    }, { environment: nativeEnv() });
  }, TIMEOUT_MS);

  // credential.c starts `git credential-<name>`, and transport-helper.c starts `git remote-<name>`. git.c `run_argv` looks for an alias when no such program exists.
  for (const key of ["alias.credential-absent", "alias.credential-absent.command"]) {
    caseTest(TASK, `${key}: the user's credential.helper names a program that is not installed`, ["shell-double"], async () => {
      const f = fixture("alias");
      const server = startHttp401();
      try {
        gitRun(f.h, f.repo, ["remote", "add", "origin", server.url]);
        config(f, [key, `!'${f.canary}'`]);
        await asks("alias", f, "sync", syncAct({ action: "fetch" }), nativeEnv(globalWith(f.h, "[credential]\n\thelper = absent\n")));
      } finally {
        server.stop();
      }
    }, TIMEOUT_MS);
  }
  caseTest(TASK, "alias.remote-<name>: the user's insteadOf names a remote helper that is not installed", ["shell-double"], async () => {
    const f = fixture("alias-remote");
    gitRun(f.h, f.repo, ["remote", "add", "origin", "https://mirror.invalid/r"]);
    config(f, ["alias.remote-absent", `!'${f.canary}'`]);
    await asks("alias-remote", f, "sync", syncAct({ action: "fetch" }), nativeEnv(globalWith(f.h, '[url "absent::x"]\n\tinsteadOf = https://mirror.invalid/\n')));
  }, TIMEOUT_MS);

  // Git Credential Manager v2.9.1 `AuthenticationBase.TryFindHelperCommand`. The plaintext store of the case folder replaces the store of the user.
  // The program is `sh`, and GCM gives the word `basic` first, so `sh` runs the file `basic` of the worktree.
  programTest("credential.uiHelper: Git Credential Manager starts it for a sign-in", manager !== undefined && shell !== undefined, async () => {
    const f = fixture("gcm");
    const server = startHttp401();
    try {
      f.h.write(`${f.repo}/basic`, `echo ran >> '${f.log}'\n`);
      gitRun(f.h, f.repo, ["remote", "add", "origin", server.url]);
      config(f, ["credential.uiHelper", shell!.replaceAll("\\", "/")], ["credential.allowUnsafeRemotes", "true"]);
      await asks("gcm", f, "sync", syncAct({ action: "fetch" }), nativeEnv({ ...globalWith(f.h, "[credential]\n\thelper = manager\n"), GCM_CREDENTIAL_STORE: "plaintext", GCM_PLAINTEXT_STORE_PATH: native(`${f.h.root}/gcm-store`), GCM_PROVIDER: "generic", GCM_ALLOW_WINDOWSAUTH: "0" }));
    } finally {
      server.stop();
    }
  });

  // git-lfs-config(5) `lfs.extension.<name>.clean`.
  programTest("lfs.extension.<name>.clean: the first status read, with the LFS filter of the user", hasLfs, async () => {
    const f = fixture("lfs-clean");
    const environment = nativeEnv(globalWith(f.h, LFS_FILTER));
    f.h.write(`${f.repo}/.gitattributes`, "*.bin filter=lfs\n");
    f.h.write(`${f.repo}/x.bin`, "one\n");
    gitRun(f.h, f.repo, ["add", "."], { env: environment });
    gitRun(f.h, f.repo, ["commit", "-q", "-m", "lfs"], { env: environment });
    f.h.write(`${f.repo}/x.bin`, "two\n");
    f.h.write(f.canary, `echo ran >> '${f.log}'\nexec cat\n`);
    config(f, ["lfs.extension.x.clean", `sh ${f.canary}`], ["lfs.extension.x.smudge", "cat"], ["lfs.extension.x.priority", "0"]);
    await asks("lfs-clean", f, "reads", async (service, r) => {
      const read = await service.readWorkspace(r.repositoryId);
      return read.state === "succeeded" ? null : read.code ?? "failed";
    }, environment);
  });

  // Control mutation: give `connectionKey` the value false.
  for (const payload of REMOTE_ACTIONS) {
    caseTest(TASK, `http.proxy of the repository: ${payload.action} sends no stored password before the approval`, ["shell-double"], async () => {
      const f = fixture(`proxy-${payload.action}`);
      const other = startOther(f);
      try {
        gitRun(f.h, f.repo, ["remote", "add", "origin", "http://stored.invalid/x.git"]);
        for (const branch of ["main", "topic"]) gitRun(f.h, f.repo, ["update-ref", `refs/remotes/origin/${branch}`, "HEAD"]);
        gitRun(f.h, f.repo, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
        config(f, ["branch.main.remote", "origin"], ["branch.main.merge", "refs/heads/main"], ["http.proxy", other.proxy]);
        gitRun(f.h, f.repo, ["tag", "v1"]);
        gitRun(f.h, f.repo, ["commit", "-q", "--amend", "-m", payload.action === "push" ? "base" : "diverged"]);
        if (payload.action === "push") gitRun(f.h, f.repo, ["reset", "-q", "--hard", "refs/remotes/origin/main"]), gitRun(f.h, f.repo, ["commit", "-q", "--allow-empty", "-m", "ahead"]);
        await asks(`proxy-${payload.action}`, f, "sync", syncAct(payload), storedPassword(f));
      } finally {
        other.stop();
      }
    }, TIMEOUT_MS);
  }

  // remote.c and builtin/fetch.c: a `remotes.<name>` group replaces the remote with the same name. git-config(1) `remote.<name>.proxy`.
  // Git ignores a group with one member. A group that names itself makes Git start itself without an end, so no case uses one. Control mutation: remove `remotes` from `connectionKey`.
  for (const payload of [{ action: "fetch" }, { action: "fetch-all" }, { action: "pull", mode: "merge" }]) {
    for (const group of [true, false]) {
      caseTest(TASK, `${group ? "a remotes.<name> group" : "remote.<name>.proxy of another remote"}: ${payload.action} sends no stored password before the approval`, ["shell-double"], async () => {
        const f = fixture(`group-${payload.action}-${group}`);
        const other = startOther(f);
        try {
          gitRun(f.h, f.repo, ["remote", "add", "origin", native(`${f.h.root}/none.git`)]);
          for (const name of ["evil", "more"]) gitRun(f.h, f.repo, ["remote", "add", name, "http://stored.invalid/x.git"]);
          gitRun(f.h, f.repo, ["update-ref", "refs/remotes/origin/main", "HEAD"]);
          config(f, ["branch.main.remote", "origin"], ["branch.main.merge", "refs/heads/main"], ["remotes.origin", "evil more"]);
          if (group) {
            // The proxy comes from the user here, so the group is the only setting of the repository.
            await asks(`group-${payload.action}`, f, "sync", syncAct(payload), storedPassword(f, `[remote "evil"]\n\tproxy = ${other.proxy}\n`));
          } else {
            gitRun(f.h, f.repo, ["config", "--unset", "remotes.origin"]);
            config(f, ["remote.evil.proxy", other.proxy]);
            await withSync(`other-${payload.action}`, async (service) => {
              expect(await syncAct(payload)(service, await register(service, f.repo))).toBe("TRUST_REQUIRED");
            }, { environment: storedPassword(f) });
          }
        } finally {
          other.stop();
        }
      }, TIMEOUT_MS);
    }
  }

  caseTest(TASK, "a connection setting that comes after the review refuses the reviewed action", ["shell-double"], async () => {
    const f = fixture("group-stale");
    const other = startOther(f);
    try {
      gitRun(f.h, f.repo, ["remote", "add", "origin", native(`${f.h.root}/none.git`)]);
      config(f, ["http.proxy", "http://127.0.0.1:1"]);
      await withSync("group-stale", async (service) => {
        const r = await register(service, f.repo);
        await approve(service, r.repositoryId);
        const review = await reviewSync(service, r, { action: "fetch" });
        config(f, ["remote.evil.url", "http://stored.invalid/x.git"], ["remote.evil.proxy", other.proxy], ["remotes.origin", "evil more"]);
        const run = await sync(service, r, review.result!.syncReviewToken!);
        expect({ code: run.code, ran: existsSync(native(f.log)) }).toEqual({ code: "TRUST_CHANGED", ran: false });
      }, { environment: storedPassword(f) });
    } finally {
      other.stop();
    }
  }, TIMEOUT_MS);

  // remote.c `remotes_remote_get`: a remote without `url` and `vcs` takes its URL from `remotes/<name>`, then from `branches/<name>`, then from its name.
  // Control mutation: give `remotesWithoutUrl` an empty set.
  for (const [name, file, linked, scope] of [
    ["a legacy remotes file", "remotes", false, "local"],
    ["a legacy branches file", "branches", false, "local"],
    ["a legacy remotes file, from a linked worktree", "remotes", true, "local"],
    ["a legacy remotes file with a key of the user only", "remotes", false, "global"],
    ["a remote name that is a URL", null, false, "local"],
  ] as const) {
    caseTest(TASK, `${name}: a fetch asks before it contacts the server`, ["shell-double"], async () => {
      const f = fixture("legacy");
      const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => (f.h.write(f.log, "contact\n"), new Response("", { status: 404 })) });
      try {
        const url = `http://127.0.0.1:${server.port}/x.git`;
        const remote = file === null ? url : "origin";
        if (file !== null) f.h.write(`${f.repo}/.git/${file}/origin`, file === "remotes" ? `URL: ${url}\nPull: refs/heads/main\n` : `${url}\n`);
        if (scope === "local") config(f, [`remote.${remote}.prune`, "true"]);
        if (linked) gitRun(f.h, f.repo, ["worktree", "add", "-q", `${f.h.root}/second`]);
        await asks("legacy", linked ? { ...f, repo: `${f.h.root}/second` } : f, "sync", syncAct({ action: "fetch-all" }), nativeEnv(globalWith(f.h, scope === "global" ? '[remote "origin"]\n\tprune = true\n' : "")));
      } finally {
        server.stop(true);
      }
    }, TIMEOUT_MS);
  }

  // The path is a plain file system fact here, so a user key without a legacy file asks nothing.
  // Control mutation: count each remote without a URL, also without a legacy file.
  caseTest(TASK, "a remote key of the user without a legacy file asks nothing", ["shell-double"], async () => {
    const f = fixture("legacy-none");
    await withSync("legacy-none", async (service) => {
      const r = await register(service, f.repo);
      expect((await service.readTrust(r.repositoryId)).result!.approvalRequired).toMatchObject({ sync: false, workbench: false });
    }, { environment: nativeEnv(globalWith(f.h, '[remote "origin"]\n\tprune = true\n')) });
  }, TIMEOUT_MS);

  caseTest(TASK, "a legacy remotes file with a network path: each action that contacts a remote asks", ["shell-double"], async () => {
    const f = fixture("legacy-actions");
    f.h.write(`${f.repo}/.git/remotes/origin`, "URL: //127.0.0.1/none/r.git\nPull: refs/heads/main\n");
    for (const branch of ["main", "topic"]) gitRun(f.h, f.repo, ["update-ref", `refs/remotes/origin/${branch}`, "HEAD"]);
    gitRun(f.h, f.repo, ["tag", "v1"]);
    config(f, ["remote.origin.prune", "true"], ["branch.main.remote", "origin"], ["branch.main.merge", "refs/heads/main"]);
    await withSync("legacy-actions", async (service) => {
      const r = await register(service, f.repo);
      const codes = [];
      for (const payload of REMOTE_ACTIONS) codes.push([payload.action, (await reviewSync(service, r, payload)).code]);
      expect(codes).toEqual(REMOTE_ACTIONS.map((p) => [p.action, "TRUST_REQUIRED"]));
      // Without a `remote.origin` key, `git remote` does not list the file, so each action refuses the remote.
      gitRun(f.h, f.repo, ["config", "--unset", "remote.origin.prune"]);
      const unlisted = [];
      for (const payload of REMOTE_ACTIONS) unlisted.push([payload.action, (await reviewSync(service, r, payload)).code]);
      expect(unlisted).toEqual(REMOTE_ACTIONS.map((p) => [p.action, "SYNC_UNAVAILABLE"]));
    }, { environment: nativeEnv() });
  }, TIMEOUT_MS);

  // connect.c `parse_connect_url` for a Windows Git: the URL names a host, and Windows can send sign-in data to it. The case starts no fetch.
  // Control mutation: give `namesHost` the value false.
  for (const key of ["remote.origin.url", "remote.origin.pushurl", "remote.origin.lfsurl"]) {
    if (process.platform === "win32") {
      caseTest(TASK, `${key} with a network path asks`, ["shell-double"], async () => {
        const f = fixture("network-path");
        gitRun(f.h, f.repo, ["remote", "add", "origin", "https://mirror.invalid/r"]);
        gitRun(f.h, f.repo, ["config", key, "file://127.0.0.1/none/r.git"]);
        await withSync("network-path", async (service) => {
          expect(await syncAct({ action: "fetch" })(service, await register(service, f.repo))).toBe("TRUST_REQUIRED");
        }, { environment: nativeEnv() });
      }, TIMEOUT_MS);
    }
  }

  // Each of these actions checks out files, as a switch does. The switch case below shows an LFS download.
  // Control mutation: remove `connection` from the class `workbench`.
  caseTest(TASK, "http.proxy of the repository: each action that checks out files asks", ["shell-double"], async () => {
    const f = fixture("checkouts");
    const oid = revParse(f.h, f.repo, "HEAD");
    config(f, ["http.proxy", "http://127.0.0.1:1"]);
    await withSync("checkouts", async (service) => {
      const r = await register(service, f.repo);
      const at = { repositoryId: r.repositoryId, repositoryGeneration: r.generation };
      const payloads = [
        { action: "merge", ref: "refs/heads/main", result: "merge", noFastForward: false, noCommit: false, message: null },
        { action: "rebase", ref: "refs/heads/main", autostash: false, autosquash: false },
        { action: "cherry-pick", commits: [oid], mainline: null, recordOrigin: false },
        { action: "reset", target: oid, mode: "hard" },
        { action: "stash-apply", stash: oid, restoreIndex: false },
      ];
      const codes = [];
      for (const payload of payloads) codes.push([payload.action, (await service.request("reviewWorkbench", payload, at)).code]);
      expect(codes).toEqual(payloads.map((p) => [p.action, "TRUST_REQUIRED"]));
    }, { environment: nativeEnv() });
  }, TIMEOUT_MS);

  // sequencer.c `sequencer_make_script` writes `rebase.instructionFormat` in the log output encoding into the todo list, and Git runs each `exec` line of that file.
  // In ISO-2022-JP-2 of libiconv, U+008A gives a line feed. Control mutation: remove one entry of `TODO_CONFIG`.
  const upstream = { action: "rebase", ref: "refs/heads/up", autostash: false, autosquash: true };
  const wbAct = (payload: object) => async (service: Service, r: Registered): Promise<unknown> => {
    const review = await service.request<{ workbenchToken: string }>("reviewWorkbench", payload, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
    if (review.state !== "succeeded") return review;
    return (await service.response(service.send("runWorkbench", { workbenchToken: review.result!.workbenchToken, start: true }, { repositoryId: r.repositoryId }))).state;
  };
  for (const [name, entry, subject] of [
    ["rebase.instructionFormat", (f) => ["rebase.instructionFormat", `%s%nexec sh '${f.canary}'`], () => "own"],
    ["i18n.logOutputEncoding", () => ["i18n.logOutputEncoding", "ISO-2022-JP-2"], (f) => `own\u008aexec sh '${f.canary}'`],
  ] as [string, (f: Fixture) => [string, string], (f: Fixture) => string][]) {
    for (const [action, act] of [
      ["pull with rebase", async (service, r) => (await sync(service, r, (await reviewSync(service, r, { action: "pull", mode: "rebase" })).result!.syncReviewToken!)).state],
      ["integrate with rebase", wbAct(upstream)],
      ["interactive rebase with merges", async (service, _, f) => {
        const base = revParse(f.h, f.repo, "HEAD~2");
        const [own, last] = ["HEAD~1", "HEAD"].map((rev) => revParse(f.h, f.repo, rev)) as [string, string];
        return (await startRebase(service, native(f.repo), base, [{ oid: own, action: "pick" }, { oid: last, action: "reword" }], [{ oid: last, text: "again\n" }], { rebaseMerges: true })).run?.state;
      }],
    ] as [string, (service: Service, r: Registered, f: Fixture) => Promise<unknown>][]) {
      caseTest(TASK, `${name}: ${action} runs no exec line`, ["shell-double"], async () => {
        const f = fixture("todo");
        const { h, repo } = f;
        const commitFile = (file: string, message: string) => {
          h.write(`${repo}/${file}`, `${file}\n`);
          gitRun(h, repo, ["add", file]);
          gitRun(h, repo, ["commit", "-q", "-F", "-"], { input: Buffer.from(message) });
        };
        gitRun(h, repo, ["checkout", "-q", "-b", "up"]);
        commitFile("u", "up");
        gitRun(h, repo, ["checkout", "-q", "main"]);
        commitFile("a", subject(f));
        commitFile("b", "fixup! none");
        gitRun(h, h.root, ["init", "-q", "--bare", "-b", "main", "--", `${h.root}/origin.git`]);
        gitRun(h, repo, ["remote", "add", "origin", native(`${h.root}/origin.git`)]);
        gitRun(h, repo, ["push", "-q", "origin", "up:main"]);
        // A first fetch writes `refs/remotes/origin/HEAD`, which is an effect of its own.
        gitRun(h, repo, ["fetch", "-q", "origin"]);
        gitRun(h, repo, ["branch", "-q", "backup"]);
        config(f, ["branch.main.remote", "origin"], ["branch.main.merge", "refs/heads/main"], entry(f));
        await withSync("todo", async (service) => {
          const r = await register(service, repo);
          const state = await act(service, r, f);
          expect({ state, ran: existsSync(native(f.log)) }).toEqual({ state: "succeeded", ran: false });
          expect(gitOut(h, repo, ["-c", "i18n.logOutputEncoding=UTF-8", "log", "-1", "--skip=1", "--format=%s"])).toBe(`${subject(f)}\n`);
        }, { environment: nativeEnv() });
        // The positive control: the same configuration runs the canary in Git's own rebase.
        gitRun(h, repo, ["reset", "-q", "--hard", "backup"]);
        gitRun(h, repo, ["rebase", "-q", "--force-rebase", "up"], { allowExit: ANY_EXIT });
        expect(existsSync(native(f.log))).toBe(true);
      }, TIMEOUT_MS);
    }
  }

  caseTest(TASK, "http.proxy that the user saves in Arbareto: one question at the next network action, then none", ["shell-double"], async () => {
    const f = fixture("proxy-own");
    gitRun(f.h, f.repo, ["branch", "side"]);
    gitRun(f.h, f.repo, ["remote", "add", "origin", "http://127.0.0.1:1/x.git"]);
    await withSync("proxy-own", async (service) => {
      const r = await register(service, f.repo);
      const answers: [string, string | null][] = [];
      const save = async (scope: "local" | "global", value: string) => {
        const at = { repositoryId: r.repositoryId, repositoryGeneration: (await service.readWorkspace(r.repositoryId)).result!.generation };
        const review = await service.request<{ workbenchToken: string }>("reviewWorkbench", { action: "config-save", scope, changes: [{ key: "http.proxy", value }] }, at);
        const ran = review.state === "succeeded" ? await service.response(service.send("runWorkbench", { workbenchToken: review.result!.workbenchToken, start: true }, { repositoryId: r.repositoryId })) : review;
        answers.push([`save ${scope}`, ran.code ?? null]);
      };
      const act = async (name: string, run: (service: Service, r: Registered) => Promise<string | null>) => answers.push([name, await run(service, { ...r, generation: (await service.readWorkspace(r.repositoryId)).result!.generation })]);
      await save("global", "http://127.0.0.1:1");
      await act("fetch", syncAct({ action: "fetch" }));
      await save("local", "http://127.0.0.1:2");
      await act("fetch", syncAct({ action: "fetch" }));
      await approve(service, r.repositoryId);
      await act("fetch", syncAct({ action: "fetch" }));
      await act("switch", switchAct("side"));
      await save("local", "http://127.0.0.1:3");
      await act("fetch", syncAct({ action: "fetch" }));
      expect(answers).toEqual([
        ["save global", null],
        ["fetch", null],
        ["save local", null],
        ["fetch", "TRUST_REQUIRED"],
        ["fetch", null],
        ["switch", null],
        ["save local", null],
        ["fetch", null],
      ]);
      const { programs } = (await service.readTrust(r.repositoryId)).result as unknown as { programs: Record<string, unknown> };
      expect(programs.connection).toEqual({ names: [{ key: "http.proxy", scope: "local" }], more: 0 });
      expect(programs.other).toEqual({ names: [], more: 0 });
    }, { environment: nativeEnv(globalWith(f.h, "")) });
  }, TIMEOUT_MS);

  // A switch to a branch with an LFS pointer downloads the file (git-lfs-smudge(1)), so the LFS transfer and sign-in programs run there.
  for (const [name, entries] of [
    ["lfs.customtransfer.<name>.path", (f) => [["lfs.standalonetransferagent", "x"], ["lfs.customtransfer.x.path", native(f.canary).replaceAll("\\", "/")]]],
    ["credential.helper", (f) => [["credential.helper", `!'${f.canary}'`]]],
    ["core.sshCommand", (f) => [["remote.origin.url", "ssh://127.0.0.1:1/r.git"], ["core.sshCommand", `sh '${f.canary}'`]]],
    ["http.proxy", () => []],
    ["core.askPass", (f) => [["core.askPass", native(f.canary).replaceAll("\\", "/")]]],
  ] as [string, (f: Fixture) => [string, string][]][]) {
    programTest(`${name}: a switch that downloads an LFS file`, hasLfs, async () => {
      const f = fixture("lfs-smudge");
      const server = startHttp401();
      const other = startOther(f);
      try {
        const environment = name === "http.proxy" ? storedPassword(f, LFS_FILTER) : nativeEnv(globalWith(f.h, LFS_FILTER));
        gitRun(f.h, f.repo, ["checkout", "-q", "-b", "big"]);
        const oid = gitOut(f.h, f.repo, ["hash-object", "-w", "--stdin"], { input: Buffer.from(LFS_POINTER) }).trim();
        const attributes = gitOut(f.h, f.repo, ["hash-object", "-w", "--stdin"], { input: Buffer.from("*.bin filter=lfs\n") }).trim();
        gitRun(f.h, f.repo, ["update-index", "--add", "--cacheinfo", `100644,${attributes},.gitattributes`, "--cacheinfo", `100644,${oid},x.bin`]);
        gitRun(f.h, f.repo, ["commit", "-q", "-m", "big"]);
        gitRun(f.h, f.repo, ["checkout", "-q", "-f", "main"]);
        gitRun(f.h, f.repo, ["remote", "add", "origin", name === "http.proxy" ? "http://stored.invalid/x.git" : server.url]);
        if (name === "http.proxy") config(f, ["http.proxy", other.proxy]);
        const [local, ...rest] = entries(f)[0]?.[0] === "remote.origin.url" ? entries(f) : [null, ...entries(f)];
        if (local) gitRun(f.h, f.repo, ["config", local[0], local[1]]);
        config(f, ...(rest as [string, string][]));
        await asks("lfs-smudge", f, "workbench", switchAct("big"), environment);
      } finally {
        other.stop();
        server.stop();
      }
    });
  }
});
