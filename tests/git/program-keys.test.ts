// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The configuration keys that start a program (001 contract §7, 001 research R16).
// Each case runs one real action with a canary in `.git/config`. It refuses before the approval, and the canary does not run. After the approval, the same action runs the canary.
// Control mutation for each case: remove the key from `programKey`. For the two cases with an empty last value, remove `remote` and `gc` from `each` in `buildListing`.

import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { resolve } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { describeGit, GIT } from "./git-binary";
import { listingOf, viewOf } from "./history-revert-harness";
import { startHttp401 } from "./http-401";
import { approve, commit, entryOf, reviewOk } from "./hunk-harness";
import { gitOut, gitRun, nativeEnv, revParse, type GitHost } from "./remote-fixtures";
import { startRebase } from "./rebase-oracle";
import { caseTest, type Service } from "./service-harness";
import { miniGit, miniWorld, reviewSubmodules, updateSubmodules } from "./submodule-harness";
import { withMini } from "./submodule-update-harness";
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

// Contract §7 "Repository-controlled resolution": an include entry of the repository asks in each class, because an action can make its target active.
// Control mutations: remove `includes` from `all` in `buildListing`, accept only the section `include`, replace `entryControlled` with `repositoryScope` in `includes`, or keep `inputLimited` for `reads`.
describeGit("include keys and a hooks folder of the repository need approval", () => {
  const LATE = "late.gitconfig";
  const ran = (f: Fixture) => existsSync(native(f.log));
  const monitorText = (f: Fixture) => `[core]\n\tfsmonitor = '${f.canary}'\n`;
  // A relative target resolves from `.git/config`, so it is a file of the worktree. Only some commits hold it.
  const INCLUDE: [string, string] = ["include.path", `../${LATE}`];
  const absolute = (f: Fixture) => `${f.h.root}/${LATE}`;
  const absoluteIn = (f: Fixture) => `${f.repo}/${LATE}`;
  // `side` is `main` and one commit that adds the target.
  function late(tag: string, text = monitorText): Fixture {
    const f = fixture(tag);
    gitRun(f.h, f.repo, ["checkout", "-q", "-b", "side"]);
    f.h.write(`${f.repo}/${LATE}`, text(f));
    gitRun(f.h, f.repo, ["add", "."]);
    gitRun(f.h, f.repo, ["commit", "-q", "-m", "late"]);
    gitRun(f.h, f.repo, ["checkout", "-q", "main"]);
    return f;
  }
  const generationOf = async (service: Service, r: Registered) => (await service.readWorkspace(r.repositoryId)).result?.generation ?? r.generation;
  const act = (payload: object | ((f: Fixture, service: Service, r: Registered) => object)) => async (service: Service, r: Registered, f: Fixture): Promise<string | null> => {
    const at = { repositoryId: r.repositoryId, repositoryGeneration: await generationOf(service, r) };
    const review = await service.request<{ workbenchToken: string }>("reviewWorkbench", typeof payload === "function" ? payload(f, service, r) : payload, at);
    if (review.state !== "succeeded") return review.code ?? "failed";
    const done = await service.response(service.send("runWorkbench", { workbenchToken: review.result!.workbenchToken, start: true }, { repositoryId: r.repositoryId }));
    return done.state === "succeeded" ? null : done.code ?? done.state;
  };
  const oid = (f: Fixture, rev: string) => revParse(f.h, f.repo, rev);
  const dirty = (f: Fixture) => f.h.write(`${f.repo}/f`, "dirty\n");
  const stashed = (f: Fixture) => {
    f.h.write(`${f.repo}/${LATE}`, monitorText(f));
    gitRun(f.h, f.repo, ["add", "."]);
    gitRun(f.h, f.repo, ["stash", "push", "-q"]);
  };
  const branchInclude = (branch: string) => (f: Fixture) => {
    f.h.write(absolute(f), monitorText(f));
    config(f, [`includeIf.onbranch:${branch}.path`, absolute(f)]);
  };
  const plain = (f: Fixture) => config(f, INCLUDE);
  type Family = [string, (f: Fixture) => void, (service: Service, r: Registered, f: Fixture) => Promise<string | null>, ((f: Fixture) => void)?];
  const switchTo = (choice: string) => act({ action: "switch", target: { ref: "refs/heads/side" }, choice });
  const nothing = () => {};
  const FAMILIES: Family[] = [
    ["switch keep", nothing, switchTo("keep")],
    ["switch stash", dirty, switchTo("stash")],
    ["switch discard", dirty, switchTo("discard")],
    ["create with switch", nothing, act((f) => ({ action: "create-branch", name: "new", start: oid(f, "side"), switchTo: true }))],
    ["rename of the current branch", nothing, act({ action: "rename-branch", ref: "refs/heads/main", name: "renamed" }), branchInclude("renamed")],
    ["pull", (f) => {
      gitRun(f.h, f.h.root, ["init", "-q", "--bare", "-b", "main", "--", `${f.h.root}/origin.git`]);
      gitRun(f.h, f.repo, ["remote", "add", "origin", native(`${f.h.root}/origin.git`)]);
      gitRun(f.h, f.repo, ["push", "-q", "origin", "side:main"]);
      config(f, ["branch.main.remote", "origin"], ["branch.main.merge", "refs/heads/main"]);
    }, async (service, r) => {
      const review = await reviewSync(service, { ...r, generation: await generationOf(service, r) }, { action: "pull", mode: "merge" });
      if (review.state !== "succeeded") return review.code ?? "failed";
      const done = await sync(service, r, review.result!.syncReviewToken!);
      return ["succeeded", "completed-with-effects"].includes(done.state) ? null : done.code ?? done.state;
    }],
    ["merge", nothing, act({ action: "merge", ref: "refs/heads/side", result: "merge", noFastForward: true, noCommit: false, message: null })],
    ["rebase with autostash", (f) => {
      f.h.write(`${f.repo}/own`, "own\n");
      gitRun(f.h, f.repo, ["add", "."]);
      gitRun(f.h, f.repo, ["commit", "-q", "-m", "own"]);
      dirty(f);
    }, act({ action: "rebase", ref: "refs/heads/side", autostash: true, autosquash: false })],
    ["hard reset", nothing, act((f) => ({ action: "reset", target: oid(f, "side"), mode: "hard" }))],
    ["cherry-pick", nothing, act((f) => ({ action: "cherry-pick", commits: [oid(f, "side")], mainline: null, recordOrigin: false }))],
    ["revert", (f) => {
      gitRun(f.h, f.repo, ["merge", "-q", "--ff-only", "side"]);
      gitRun(f.h, f.repo, ["rm", "-q", LATE]);
      gitRun(f.h, f.repo, ["commit", "-q", "-m", "gone"]);
    }, act((f) => ({ action: "revert-commit", commit: oid(f, "HEAD"), mainline: null }))],
    ["stash apply", stashed, act((f) => ({ action: "stash-apply", stash: oid(f, "refs/stash"), restoreIndex: false }))],
    ["stash pop", stashed, act((f) => ({ action: "stash-pop", stash: oid(f, "refs/stash"), restoreIndex: false }))],
    // The two commits between the marks hold the target, and the two marks do not.
    ["bisect mark", (f) => {
      gitRun(f.h, f.repo, ["merge", "-q", "--ff-only", "side"]);
      gitRun(f.h, f.repo, ["commit", "-q", "--allow-empty", "-m", "between"]);
      gitRun(f.h, f.repo, ["rm", "-q", LATE]);
      gitRun(f.h, f.repo, ["commit", "-q", "-m", "gone"]);
      gitRun(f.h, f.repo, ["bisect", "start"]);
      gitRun(f.h, f.repo, ["bisect", "bad", "HEAD"]);
    }, act((f) => ({ action: "bisect-mark", commit: oid(f, "HEAD~3"), mark: "good" }))],
    ["Add worktree", nothing, act((f, service, r) => ({ action: "worktree-add", branch: { new: "added", start: oid(f, "main") }, bootstrapId: service.runner.addWorktreeAdd(native(`${f.h.root}/added`), r.repositoryId) })), branchInclude("added")],
  ];

  caseTest(TASK, "an include key needs approval for each action family", ["shell-double"], async () => {
    await withSync("include-families", async (service) => {
      const rows: unknown[] = [];
      for (const [name, prepare, run, include = plain] of FAMILIES) {
        const f = late("include-family");
        prepare(f);
        include(f);
        const r = await register(service, f.repo);
        const refused = await run(service, r, f);
        const early = ran(f);
        await approve(service, r.repositoryId);
        const done = refused === null ? "no question" : await run(service, r, f);
        // The positive control: the include is active now, so a plain status runs the program.
        if (done === null) gitRun(f.h, name === "Add worktree" ? `${f.h.root}/added` : f.repo, ["status"]);
        rows.push({ name, refused, early, done, control: ran(f) });
      }
      expect(rows).toEqual(FAMILIES.map(([name]) => ({ name, refused: "TRUST_REQUIRED", early: false, done: null, control: true })));
    }, { environment: nativeEnv() });
  }, TIMEOUT_MS);

  // Contract Δ7: these actions have no trust class. A read of the workspace gives their snapshot, so the read refuses first.
  caseTest(TASK, "an include key needs approval for the file actions without a class", ["shell-double"], async () => {
    const f = late("include-classless");
    const change = oid(f, "side");
    await withSync("include-classless", async (service) => {
      dirty(f);
      const v = await viewOf(service, native(f.repo));
      const listed = await listingOf(service, v, change);
      const old = (await service.readWorkspace(v.repositoryId)).result!;
      const at = { repositoryId: v.repositoryId, repositoryGeneration: old.generation };
      const payloads = [
        { action: "revert-files", snapshotId: old.snapshotId, entryIds: [entryOf(old, "f", "unstaged").entryId] },
        { action: "revert-unstaged", snapshotId: old.snapshotId },
        ...(["history-revert-files", "history-cherry-pick-files", "history-reset-files"] as const).map((action) => ({ action, snapshotId: old.snapshotId, changesId: listed.changesId, fileIds: listed.files.map((x) => x.fileId) })),
      ];
      const reviewed = await service.request<{ workbenchToken: string }>("reviewWorkbench", payloads[0]!, at);
      config(f, ["include.path", absolute(f)]);
      const codes = async () => {
        const all = [];
        for (const payload of payloads) all.push([payload.action, (await service.request("reviewWorkbench", payload, at)).code, ran(f)]);
        return all;
      };
      expect(await codes()).toEqual(payloads.map((p) => [p.action, "STALE_SELECTION", false]));
      // With the target, the 001 profile refuses the program first.
      f.h.write(absolute(f), monitorText(f));
      expect(await codes()).toEqual(payloads.map((p) => [p.action, "UNSUPPORTED_HUNK_PROFILE", false]));
      const run = await service.response(service.send("runWorkbench", { workbenchToken: reviewed.result!.workbenchToken, start: true }, { repositoryId: v.repositoryId }));
      expect({ code: run.code, ran: ran(f), text: readFileSync(native(`${f.repo}/f`), "utf8") }).toEqual({ code: "STALE_REVIEW", ran: false, text: "dirty\n" });
      rmSync(native(absolute(f)));
      expect((await service.readWorkspace(v.repositoryId)).code).toBe("TRUST_REQUIRED");
      f.h.write(absolute(f), monitorText(f));
    }, { environment: nativeEnv() });
    gitRun(f.h, f.repo, ["status"]);
    expect(ran(f)).toBe(true);
  }, TIMEOUT_MS);

  // The included file names the program. The control runs plain Git after the switch.
  caseTest(TASK, "an include key needs approval for each program type", ["shell-double"], async () => {
    const TYPES: [string, (f: Fixture) => string, (f: Fixture) => void][] = [
      ["core.fsmonitor", monitorText, (f) => void gitRun(f.h, f.repo, ["status"])],
      ["filter.<driver>.clean", (f) => `[filter "x"]\n\tclean = '${f.canary}'\n`, (f) => (dirty(f), void gitRun(f.h, f.repo, ["add", "f"]))],
      ["filter.<driver>.smudge", (f) => `[filter "x"]\n\tsmudge = '${f.canary}'\n`, (f) => (rmSync(native(`${f.repo}/f`)), void gitRun(f.h, f.repo, ["checkout", "--", "f"]))],
      ["core.hooksPath", (f) => `[core]\n\thooksPath = ${f.h.root}/hooks\n`, (f) => void gitRun(f.h, f.repo, ["checkout", "-q", "main"])],
    ];
    await withSync("include-types", async (service) => {
      const rows: unknown[] = [];
      for (const [name, text, control] of TYPES) {
        const f = late("include-type", text);
        f.h.write(`${f.h.root}/hooks/post-checkout`, `#!/bin/sh\necho ran >> '${f.log}'\n`);
        f.h.write(`${f.repo}/.git/info/attributes`, "f filter=x\n");
        plain(f);
        const r = await register(service, f.repo);
        const refused = await switchTo("keep")(service, r, f);
        const early = ran(f);
        await approve(service, r.repositoryId);
        const done = await switchTo("keep")(service, r, f);
        control(f);
        rows.push({ name, refused, early, done, control: ran(f) });
      }
      expect(rows).toEqual(TYPES.map(([name]) => ({ name, refused: "TRUST_REQUIRED", early: false, done: null, control: true })));
    }, { environment: nativeEnv() });
  }, TIMEOUT_MS);

  // git-config(1) "Includes" and "Conditional includes". `none` needs no question.
  const ALL = { reads: true, commit: true, sync: true, workbench: true, mergetool: true };
  const NONE = { reads: false, commit: false, sync: false, workbench: false, mergetool: false };
  const answerOf = async (service: Service, r: Registered) => {
    const trust = (await service.readTrust(r.repositoryId)).result as unknown as { approvalRequired: object; programs: { other: { names: object[] } } };
    return { read: (await service.readWorkspace(r.repositoryId)).code ?? null, approvalRequired: trust.approvalRequired, other: trust.programs.other.names };
  };
  caseTest(TASK, "each include key needs approval in each class, and the report names the key", ["shell-double"], async () => {
    const f = fixture("include-forms");
    const missing = `${f.h.root}/missing.gitconfig`;
    await withSync("include-forms", async (service) => {
      const r = await register(service, f.repo);
      expect(await answerOf(service, r)).toEqual({ read: null, approvalRequired: NONE, other: [] });
      gitRun(f.h, f.repo, ["config", "extensions.worktreeConfig", "true"]);
      for (const [key, shown, scope] of [
        ["include.path", "include.path", "local"],
        ["includeIf.onbranch:never.path", "includeif.onbranch:never.path", "local"],
        ["includeIf.gitdir:/never/.path", "includeif.gitdir:/never/.path", "local"],
        ["includeIf.hasconfig:remote.*.url:https://never.invalid/**.path", "includeif.hasconfig:remote.*.url:https://never.invalid/**.path", "local"],
        ["include.path", "include.path", "worktree"],
        ["includeIf.onbranch:never.path", "includeif.onbranch:never.path", "worktree"],
      ] as const) {
        gitRun(f.h, f.repo, ["config", `--${scope}`, key, missing]);
        expect({ key, scope, ...(await answerOf(service, r)) }).toEqual({ key, scope, read: "TRUST_REQUIRED", approvalRequired: ALL, other: [{ key: shown, scope }] });
        gitRun(f.h, f.repo, ["config", `--${scope}`, "--unset", key]);
      }
      // Git reads neither key as an include.
      for (const key of ["include.x.path", "includeIf.path"]) {
        gitRun(f.h, f.repo, ["config", key, missing]);
        expect({ key, ...(await answerOf(service, r)) }).toEqual({ key, read: null, approvalRequired: NONE, other: [] });
      }
    }, { environment: nativeEnv() });
  }, TIMEOUT_MS);

  caseTest(TASK, "an include key of the user with a target outside the repository needs no approval, and one in a file of the worktree does", ["shell-double"], async () => {
    for (const inside of [false, true]) {
      const f = fixture(`include-user-${inside}`);
      const outer = `${inside ? f.repo : f.h.root}/outer.gitconfig`;
      f.h.write(outer, `[includeIf "onbranch:never"]\n\tpath = ${f.h.root}/missing.gitconfig\n`);
      await withSync("include-user", async (service) => {
        const answer = await answerOf(service, await register(service, f.repo));
        expect({ inside, ...answer }).toEqual(inside ? { inside, read: "TRUST_REQUIRED", approvalRequired: ALL, other: ["include.path", "includeif.onbranch:never.path"].map((key) => ({ key, scope: "global" })) } : { inside, read: null, approvalRequired: NONE, other: [] });
      }, { environment: nativeEnv(globalWith(f.h, `[include]\n\tpath = ${outer}\n`)) });
    }
  }, TIMEOUT_MS);

  // Control mutation: remove the target check from `includes` in `buildListing`.
  caseTest(TASK, "an include key of the user with a target inside the repository needs approval", ["shell-double"], async () => {
    for (const [key, target] of [
      ["include", (f) => absoluteIn(f)],
      // Git resolves a relative target from the folder of the global file.
      ["include", (f) => absoluteIn(f).slice(f.h.root.length + 1)],
      ['includeIf "gitdir:never/"', (f) => absoluteIn(f)],
    ] as [string, (f: Fixture) => string][]) {
      const f = late("include-target");
      const shown = key === "include" ? "include.path" : "includeif.gitdir:never/.path";
      await withSync("include-target", async (service) => {
        const r = await register(service, f.repo);
        expect({ key, ...(await answerOf(service, r)) }).toEqual({ key, read: "TRUST_REQUIRED", approvalRequired: ALL, other: [{ key: shown, scope: "global" }] });
        const refused = await switchTo("keep")(service, r, f);
        const early = ran(f);
        await approve(service, r.repositoryId);
        expect({ refused, early, done: await switchTo("keep")(service, r, f) }).toEqual({ refused: "TRUST_REQUIRED", early: false, done: null });
      }, { environment: nativeEnv(globalWith(f.h, `[${key}]\n\tpath = ${target(f)}\n`)) });
    }
  }, TIMEOUT_MS);

  // Git reads no target of an inactive condition, so an unreadable one must not end the listing. Control mutation: return the failure of each target in `buildListing`.
  caseTest(TASK, "an include key of the user with a target of unknown location needs approval", ["shell-double"], async () => {
    const f = fixture("include-unknown");
    const target = `${f.h.root}/locked/user.gitconfig`;
    await withSync("include-unknown", async (service) => {
      // An identity error without the reason `absent`, such as a drive that is not ready.
      service.runner.inject.identities.set(native(target), { code: "UNSUPPORTED_REPOSITORY" });
      const r = await register(service, f.repo);
      expect(await answerOf(service, r)).toEqual({ read: "TRUST_REQUIRED", approvalRequired: ALL, other: [{ key: "includeif.gitdir:never/.path", scope: "global" }] });
      await approve(service, r.repositoryId);
      expect((await service.readWorkspace(r.repositoryId)).state).toBe("succeeded");
    }, { environment: nativeEnv(globalWith(f.h, `[includeIf "gitdir:never/"]\n\tpath = ${target}\n`)) });
  }, TIMEOUT_MS);

  // Without HOME, as in a normal Windows start, Git takes the folder of HOMEDRIVE and HOMEPATH. Control mutation: remove the `gitHome` read from `buildListing`.
  caseTest(TASK, "a ~/ value of the user takes the home folder of Git when the environment has no HOME", ["shell-double", "windows-path-rules"], async () => {
    const f = fixture("include-home");
    const homeOf = (path: string) => nativeEnv({ ...globalWith(f.h, `[gpg]\n\tprogram = ~/bin/gpg\n[include]\n\tpath = ~/${path}\n`), HOME: undefined, HOMEDRIVE: native(f.h.root).slice(0, 2), HOMEPATH: native(f.h.root).slice(2), USERPROFILE: native(f.h.root) });
    for (const [path, approvalRequired, other] of [
      ["repo/absent.gitconfig", ALL, [{ key: "include.path", scope: "global" }]],
      ["absent.gitconfig", NONE, []],
    ] as const) {
      const environment = homeOf(path);
      expect(Object.keys(environment)).not.toContain("HOME");
      await withSync("include-home", async (service) => {
        const r = await register(service, f.repo);
        // The value of the repository never answers for the home folder.
        gitRun(f.h, f.repo, ["config", "arbareto.home", "elsewhere"]);
        expect({ path, ...(await answerOf(service, r)) }).toEqual({ path, read: approvalRequired === ALL ? "TRUST_REQUIRED" : null, approvalRequired, other: [...other] });
        await service.readTrust(r.repositoryId);
        expect(service.runner.calls.filter((c) => c.arguments.includes("arbareto.home")).length).toBe(1);
      }, { environment });
    }
  }, TIMEOUT_MS);

  // Control mutation: give `decide` no bound, or forget the path.
  caseTest(TASK, "an include key of the user with a target that gives no answer needs approval, and only the first listing waits", ["shell-double"], async () => {
    const f = fixture("include-slow");
    const target = `${f.h.root}/slow/user.gitconfig`;
    await withSync("include-slow", async (service) => {
      const asked = () => service.runner.identityCalls.filter((call) => call.paths.includes(native(target))).length;
      // Only a stop ends an identity request for the target.
      service.runner.inject.holdWalk = (kind) => (kind === "identity" && service.runner.identityCalls.at(-1)?.paths.includes(native(target)) ? new Promise(() => {}) : Promise.resolve());
      const r = await register(service, f.repo);
      // The bound of the target ends before the read deadline.
      expect((await service.readWorkspace(r.repositoryId)).code).toBe("TRUST_REQUIRED");
      const other = [{ key: "include.path", scope: "global" }];
      expect(await answerOf(service, r)).toEqual({ read: "TRUST_REQUIRED", approvalRequired: ALL, other });
      await approve(service, r.repositoryId);
      expect((await service.readWorkspace(r.repositoryId)).state).toBe("succeeded");
      expect(asked()).toBe(1);
    }, { environment: nativeEnv(globalWith(f.h, `[include]\n\tpath = ${target}\n`)) });
  }, TIMEOUT_MS);

  // Control mutation: decide each target in its own call.
  caseTest(TASK, "the targets of all user includes take one identity request", ["shell-double"], async () => {
    const f = fixture("include-many");
    const targets = ["a", "b", "c"].map((name) => `${f.h.root}/${name}.gitconfig`);
    await withSync("include-many", async (service) => {
      const r = await register(service, f.repo);
      const from = service.runner.identityCalls.length;
      await service.readTrust(r.repositoryId);
      expect(service.runner.identityCalls.slice(from).map((call) => targets.filter((target) => call.paths.includes(native(target))).length).filter((n) => n > 0)).toEqual([3]);
    }, { environment: nativeEnv(globalWith(f.h, targets.map((target) => `[include]\n\tpath = ${target}\n`).join(""))) });
  }, TIMEOUT_MS);

  // Git `read-cache.c` `verify_path` keeps the name `.git` out of a commit, and no other folder name. Control mutation: remove `openStore` from `all`.
  caseTest(TASK, "a Git folder inside the worktree needs approval in each class, unless .git is a part of its path", ["shell-double"], async () => {
    const f = fixture("store");
    const root = f.h.root;
    const git = (cwd: string, ...args: string[]) => gitRun(f.h, cwd, args);
    git(root, "init", "-q", "-b", "main", "--separate-git-dir", `${root}/plain/store`, "--", `${root}/plain`);
    git(root, "init", "-q", "-b", "main", "--separate-git-dir", `${root}/named/store`, "--", `${root}/named`);
    git(`${root}/named`, "config", "core.worktree", `${root}/named`);
    // A bare folder beside its worktrees, a linked worktree inside its main worktree, and a submodule.
    git(root, "clone", "-q", "--bare", "--", f.repo, `${root}/side/.bare`);
    git(`${root}/side/.bare`, "worktree", "add", "-q", "--detach", `${root}/side/tree`);
    git(f.repo, "worktree", "add", "-q", "--detach", `${f.repo}/linked`);
    git(f.repo, "-c", "protocol.file.allow=always", "submodule", "add", "-q", "--", `${root}/side/.bare`, "sub");
    await withSync("store", async (service) => {
      for (const [path, approvalRequired, other] of [
        [`${root}/plain`, ALL, []],
        [`${root}/named`, ALL, [{ key: "core.worktree", scope: "local" }]],
        [`${root}/side/tree`, NONE, []],
        [`${f.repo}/linked`, NONE, []],
        [`${f.repo}/sub`, NONE, []],
        [f.repo, NONE, []],
      ] as const) {
        const r = await register(service, path);
        const read = approvalRequired === ALL ? "TRUST_REQUIRED" : null;
        expect({ path, ...(await answerOf(service, r)) }).toEqual({ path, read, approvalRequired, other: [...other] });
        if (read !== null) await approve(service, r.repositoryId);
        expect({ path, state: (await service.readWorkspace(r.repositoryId)).state }).toEqual({ path, state: "succeeded" });
      }
    }, { environment: nativeEnv() });
  }, TIMEOUT_MS);

  // Control mutation: compare only an entry of an unlinked hooks folder, or count only a target of the worktree.
  caseTest(TASK, "a hook link counts in a linked hooks folder and with a target in the Git folder", ["shell-double", "symlink"], async () => {
    await withSync("hooks-link-git", async (service) => {
      for (const [name, link] of Object.entries({
        "linked folder": (f: Fixture, hooks: string) => {
          mkdirSync(native(`${f.repo}/tools`));
          symlinkSync(native(`${f.repo}/late`), native(`${f.repo}/tools/post-checkout`), "file");
          symlinkSync(native(`${f.repo}/tools`), hooks, "dir");
        },
        "entry into the Git folder": (f: Fixture, hooks: string) => (mkdirSync(hooks), symlinkSync(native(`${f.repo}/.git/late`), resolve(hooks, "post-checkout"), "file")),
        "folder into the Git folder": (f: Fixture, hooks: string) => symlinkSync(native(`${f.repo}/.git/late`), hooks, "dir"),
      })) {
        const f = fixture("hooks-link-git");
        const hooks = native(`${f.repo}/.git/hooks`);
        rmSync(hooks, { recursive: true, force: true });
        link(f, hooks);
        const r = await register(service, f.repo);
        const { approvalRequired } = (await service.readTrust(r.repositoryId)).result as unknown as { approvalRequired: object };
        expect({ name, approvalRequired }).toEqual({ name, approvalRequired: { reads: false, commit: name === "folder into the Git folder", sync: true, workbench: true, mergetool: name === "folder into the Git folder" } });
      }
    }, { environment: nativeEnv() });
  }, TIMEOUT_MS);

  // Contract §7 "Hooks folder inside the repository". Control mutation: remove the `hooksPath` term from `hooksFolder` in `buildListing`.
  caseTest(TASK, "a core.hooksPath folder inside the repository needs approval, also when it is absent or empty", ["shell-double"], async () => {
    const HOOKS = { ...ALL, reads: false };
    const hook = (f: Fixture) => `#!/bin/sh\necho ran >> '${f.log}'\n`;
    // `side` brings the hooks. In `git worktree add`, the inner `git reset` runs in the new worktree, so `post-index-change` comes from there.
    const events = ["post-checkout", "post-merge", "post-index-change"];
    const hooked = (tag: string, readme = false): Fixture => {
      const f = fixture(tag);
      if (readme) {
        f.h.write(`${f.repo}/.githooks/README`, "no hook\n");
        gitRun(f.h, f.repo, ["add", "."]);
        gitRun(f.h, f.repo, ["commit", "-q", "-m", "readme"]);
      }
      gitRun(f.h, f.repo, ["checkout", "-q", "-b", "side"]);
      for (const event of events) f.h.write(`${f.repo}/.githooks/${event}`, hook(f));
      gitRun(f.h, f.repo, ["add", "."]);
      gitRun(f.h, f.repo, ["update-index", "--chmod=+x", ...events.map((event) => `.githooks/${event}`)]);
      gitRun(f.h, f.repo, ["commit", "-q", "-m", "hooks"]);
      gitRun(f.h, f.repo, ["checkout", "-q", "main"]);
      return f;
    };
    const family = (name: string) => FAMILIES.find((x) => x[0] === name)!;
    const addSide = act((f, service, r) => ({ action: "worktree-add", branch: { new: "added", start: oid(f, "side") }, bootstrapId: service.runner.addWorktreeAdd(native(`${f.h.root}/added`), r.repositoryId) }));
    const rows: unknown[] = [];
    const wanted: unknown[] = [];
    for (const [name, value, readme, prepare, run, asked] of [
      ["switch, absent folder", ".githooks", false, nothing, switchTo("keep"), true],
      ["switch, folder without a hook", ".githooks", true, nothing, switchTo("keep"), true],
      ["pull, absent folder", ".githooks", false, family("pull")[1], family("pull")[2], true],
      ["Add worktree, absent folder", ".githooks", false, nothing, addSide, true],
      ["switch, no setting", null, false, nothing, switchTo("keep"), false],
      ["switch, folder outside", "outside", false, nothing, switchTo("keep"), false],
    ] as [string, string | null, boolean, (f: Fixture) => void, Family[2], boolean][]) {
      const f = hooked("hooks-inside", readme);
      prepare(f);
      const path = value === "outside" ? `${f.h.root}/no-hooks` : value;
      await withSync("hooks-inside", async (service) => {
        const r = await register(service, f.repo);
        const answer = await answerOf(service, r);
        const refused = await run(service, r, f);
        const early = ran(f);
        if (asked) await approve(service, r.repositoryId);
        const done = asked && refused !== null ? await run(service, r, f) : "no question";
        rows.push({ name, answer, refused, early, done, ran: ran(f) });
        wanted.push(asked
          ? { name, answer: { read: null, approvalRequired: HOOKS, other: [{ key: "core.hookspath", scope: "global" }] }, refused: "TRUST_REQUIRED", early: false, done: null, ran: true }
          : { name, answer: { read: null, approvalRequired: NONE, other: [] }, refused: null, early: false, done: "no question", ran: false });
      }, { environment: nativeEnv(globalWith(f.h, path === null ? "" : `[core]\n\thooksPath = ${path}\n`)) });
    }
    expect(rows).toEqual(wanted);
  }, TIMEOUT_MS);

  // Control mutation: give `linked`, or `folderUnlisted`, the value false.
  caseTest(TASK, "a hook link without a target counts as a hook", ["shell-double", "symlink"], async () => {
    await withSync("hooks-link", async (service) => {
      for (const folder of [false, true]) {
        const f = fixture("hooks-link");
        gitRun(f.h, f.repo, ["checkout", "-q", "-b", "side"]);
        f.h.write(`${f.repo}/tools/post-checkout`, `#!/bin/sh\necho ran >> '${f.log}'\n`);
        gitRun(f.h, f.repo, ["add", "."]);
        gitRun(f.h, f.repo, ["commit", "-q", "-m", "tools"]);
        gitRun(f.h, f.repo, ["checkout", "-q", "main"]);
        const hooks = native(`${f.repo}/.git/hooks`);
        rmSync(hooks, { recursive: true, force: true });
        if (folder) symlinkSync(native(`${f.repo}/tools`), hooks, "dir");
        else (mkdirSync(hooks), symlinkSync(native(`${f.repo}/tools/post-checkout`), resolve(hooks, "post-checkout"), "file"));
        const r = await register(service, f.repo);
        const { approvalRequired, programs } = (await service.readTrust(r.repositoryId)).result as unknown as { approvalRequired: { reads: boolean; workbench: boolean }; programs: { hooks: { names: object[] } } };
        expect({ folder, reads: approvalRequired.reads, workbench: approvalRequired.workbench, names: programs.hooks.names }).toMatchObject({ folder, reads: false, workbench: true, names: [folder ? { unlisted: true } : { event: "post-checkout" }] });
        const refused = await switchTo("keep")(service, r, f);
        const early = ran(f);
        await approve(service, r.repositoryId);
        expect({ folder, refused, early, done: await switchTo("keep")(service, r, f), ran: ran(f) }).toEqual({ folder, refused: "TRUST_REQUIRED", early: false, done: null, ran: true });
      }
    }, { environment: nativeEnv() });
  }, TIMEOUT_MS);

  caseTest(TASK, "each run checks the include keys", ["shell-double"], async () => {
    const f = late("include-race");
    gitRun(f.h, f.h.root, ["init", "-q", "--bare", "-b", "main", "--", `${f.h.root}/origin.git`]);
    gitRun(f.h, f.repo, ["remote", "add", "origin", native(`${f.h.root}/origin.git`)]);
    await withSync("include-race", async (service) => {
      const r = await register(service, f.repo);
      const codes: unknown[] = [];
      for (const approved of [false, true]) {
        if (approved) await approve(service, r.repositoryId);
        const generation = await generationOf(service, r);
        const at = { repositoryId: r.repositoryId, repositoryGeneration: generation };
        const switching = await service.request<{ workbenchToken: string }>("reviewWorkbench", { action: "switch", target: { ref: "refs/heads/side" }, choice: "keep" }, at);
        const fetching = await reviewSync(service, { ...r, generation }, { action: "fetch" });
        plain(f);
        const switched = await service.response(service.send("runWorkbench", { workbenchToken: switching.result!.workbenchToken, start: true }, { repositoryId: r.repositoryId }));
        const fetched = await sync(service, r, fetching.result!.syncReviewToken!);
        codes.push({ approved, switched: switched.code, fetched: fetched.code, ran: ran(f), branch: gitOut(f.h, f.repo, ["symbolic-ref", "HEAD"]).trim() });
        gitRun(f.h, f.repo, ["config", "--unset", "include.path"]);
      }
      expect(codes).toEqual([
        { approved: false, switched: "TRUST_REQUIRED", fetched: "TRUST_REQUIRED", ran: false, branch: "refs/heads/main" },
        { approved: true, switched: "TRUST_CHANGED", fetched: "TRUST_CHANGED", ran: false, branch: "refs/heads/main" },
      ]);
    }, { environment: nativeEnv() });
  }, TIMEOUT_MS);

  // Contract §3 `reviewSubmodules`: the read rule gates the superproject. A changed listing refuses a reviewed update.
  caseTest(TASK, "an include key of the superproject needs approval for a submodule update", ["shell-double"], async () => {
    const w = miniWorld("include-submodules", [{ name: "solo", path: "solo", url: "../solo.git" }]);
    const include = (value: string) => miniGit(w, w.sup.dir, ["config", "include.path", value]);
    await withMini(w, "include-submodules", async (service) => {
      const { repositoryId } = await service.register(w.sup.dir);
      const old = (await service.readWorkspace(repositoryId)).result!;
      include("../missing.gitconfig");
      expect((await reviewSubmodules(service, repositoryId, old)).response.code).toBe("TRUST_REQUIRED");
      await approve(service, repositoryId);
      const stale = await reviewSubmodules(service, repositoryId);
      include("../other.gitconfig");
      expect((await updateSubmodules(service, repositoryId, stale)).code).toBe("TRUST_CHANGED");
      expect((await updateSubmodules(service, repositoryId, await reviewSubmodules(service, repositoryId))).state).toBe("succeeded");
      expect(existsSync(resolve(w.sup.dir, "solo/solo.txt"))).toBe(true);
    });
  }, TIMEOUT_MS);
});
