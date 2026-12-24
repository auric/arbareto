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

  // A switch to a branch with an LFS pointer downloads the file (git-lfs-smudge(1)), so the LFS transfer and sign-in programs run there.
  for (const [name, entries] of [
    ["lfs.customtransfer.<name>.path", (f) => [["lfs.standalonetransferagent", "x"], ["lfs.customtransfer.x.path", native(f.canary).replaceAll("\\", "/")]]],
    ["credential.helper", (f) => [["credential.helper", `!'${f.canary}'`]]],
    ["core.sshCommand", (f) => [["remote.origin.url", "ssh://127.0.0.1:1/r.git"], ["core.sshCommand", `sh '${f.canary}'`]]],
    ["core.askPass", (f) => [["core.askPass", native(f.canary).replaceAll("\\", "/")]]],
  ] as [string, (f: Fixture) => [string, string][]][]) {
    programTest(`${name}: a switch that downloads an LFS file`, hasLfs, async () => {
      const f = fixture("lfs-smudge");
      const server = startHttp401();
      try {
        const environment = nativeEnv(globalWith(f.h, LFS_FILTER));
        gitRun(f.h, f.repo, ["checkout", "-q", "-b", "big"]);
        const oid = gitOut(f.h, f.repo, ["hash-object", "-w", "--stdin"], { input: Buffer.from(LFS_POINTER) }).trim();
        const attributes = gitOut(f.h, f.repo, ["hash-object", "-w", "--stdin"], { input: Buffer.from("*.bin filter=lfs\n") }).trim();
        gitRun(f.h, f.repo, ["update-index", "--add", "--cacheinfo", `100644,${attributes},.gitattributes`, "--cacheinfo", `100644,${oid},x.bin`]);
        gitRun(f.h, f.repo, ["commit", "-q", "-m", "big"]);
        gitRun(f.h, f.repo, ["checkout", "-q", "-f", "main"]);
        gitRun(f.h, f.repo, ["remote", "add", "origin", server.url]);
        const [local, ...rest] = entries(f)[0]![0] === "remote.origin.url" ? entries(f) : [null, ...entries(f)];
        if (local) gitRun(f.h, f.repo, ["config", local[0], local[1]]);
        config(f, ...(rest as [string, string][]));
        await asks("lfs-smudge", f, "workbench", switchAct("big"), environment);
      } finally {
        server.stop();
      }
    });
  }
});
