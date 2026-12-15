// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T043, SC-002: the US2 matrix in the packaged app copy. Each row is one repository and one background attempt.
// Every row watches the visible top-level windows of every process in the app Job (the fetch tree) and the prompt marker program.
// Rows: no trust, GCM without a credential, other helper, unknown host key, passphrase key, custom SSH program, PuTTY.
// A row that lacks a tool skips with a named capability. The PuTTY row reads `ARBARETO_TEST_PUTTY_DIR` and starts no PuTTY program.

import { describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureDir, fixtureEnv, fixtureGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { gitOpenssl, loopbackCertificate, startHttp401, type Http401 } from "../git/http-401";
import { printOrigin } from "../origin";
import { makeKeyPair, sshTools, startSshServer, type SshServer } from "../support/ssh-server";
import { appendGlobal, appGate, ATTEMPT_MS, backgroundOn, END_MS, gcmPath, isEnd, LINE, LINE_NOW, prompts, START_MS, until, useApps, waitEvent, watchWindows, windowCheckControl, type BackgroundEvent, type StartOptions } from "./autofetch-app";
import { PROBE_TIMEOUT_MS } from "./installed-app";

printOrigin("./autofetch-app.ts", import.meta.dir);

const TASK = "T043";
const gate = appGate(TASK);
const gcm = GIT === null ? null : gcmPath(GIT);
const openssl = GIT === null ? null : gitOpenssl(GIT);
const tools = GIT === null ? null : sshTools(GIT);
const PUTTY_DIR = process.env.ARBARETO_TEST_PUTTY_DIR ?? "";
const plink = PUTTY_DIR === "" ? null : join(PUTTY_DIR, "plink.exe");
const PASSPHRASE = "t043-passphrase";
const ROW_MS = START_MS + ATTEMPT_MS + END_MS;

type Need = "gcm" | "openssl" | "local-ssh-server" | "putty";
function missing(needs: Need[]): Need | null {
  for (const need of needs) {
    if (need === "gcm" && gcm === null) return need;
    if (need === "openssl" && openssl === null) return need;
    if (need === "local-ssh-server" && tools === null) return need;
    if (need === "putty" && (plink === null || !existsSync(plink))) return need;
  }
  return null;
}

describe("SC-002: no window and no prompt in a background attempt", () => {
  const apps = useApps(TASK);
  useFixtureRoot();
  let rows = 0;

  // One row: a repository with `remotes`, the app options, and the check of the end event.
  function row(name: string, needs: Need[], build: (repo: string) => Promise<{ options: StartOptions; stop?: () => Promise<void> | void }>, check: (e: BackgroundEvent) => void, line?: string) {
    const lacking = gate.reason ?? missing(needs);
    if (lacking !== null && gate.reason === null) console.log(`SKIP ${TASK} ${name}: missing capability ${lacking}`);
    (lacking === null ? test : test.skip)(
      name,
      async () => {
        const repo = fixtureDir(`t043-row-${++rows}`);
        fixtureGit(GIT!, repo, ["init", "-q", "-b", "main"]);
        fixtureGit(GIT!, repo, ["commit", "-q", "--allow-empty", "-m", "one"]);
        const built = await build(repo);
        try {
          const s = await apps.start(gate.installed!, `t043-${rows}`, repo, built.options);
          const watch = watchWindows((pid) => s.app.holds(pid));
          const end = await waitEvent(s.c, name, 0, isEnd, ATTEMPT_MS);
          const windows = watch.stop();
          console.log(`OBSERVATION ${TASK} ${name}: new windows ${JSON.stringify(windows)}, prompts ${JSON.stringify(prompts(s.marker))}, attempt ${JSON.stringify(end.payload)}`);
          expect(windows).toEqual([]);
          expect(prompts(s.marker)).toEqual([]);
          check(end.payload);
          if (line !== undefined) await until<{ text: string } | null>(s.c, `the line of ${name}`, LINE_NOW, (v) => v?.text === line);
          await apps.end(s);
        } finally {
          await built.stop?.();
        }
      },
      ROW_MS,
    );
  }

  const failedWithExit = (remotes: string[]) => (e: BackgroundEvent) => {
    expect(e.outcome).toBe("failed");
    expect(e.failures?.map((f) => f.remote).toSorted()).toEqual(remotes.toSorted());
    for (const f of e.failures!) expect([f.exitCode === undefined, f.exitCode === 0]).toEqual([false, false]);
  };

  const http401 = (repo: string, cert?: { key: string; cert: string }): Http401 => {
    const server = startHttp401(cert);
    fixtureGit(GIT!, repo, ["remote", "add", "origin", server.url]);
    return server;
  };

  // An ssh2 server whose only client key is `<keys>/client.pub`.
  async function sshServer(keys: string, served: string, name: string): Promise<SshServer> {
    const host = makeKeyPair(tools!, join(keys, `host-${name}`));
    return startSshServer({ git: GIT!, root: served, hostKey: host.privateKey, clientKey: join(keys, "client.pub"), env: fixtureEnv() });
  }
  function sshKeys(label: string, passphrase: string): { keys: string; served: string } {
    const keys = fixtureDir(`${label}-keys`);
    const keygen = Bun.spawnSync([tools!.keygen, "-q", "-t", "ed25519", "-N", passphrase, "-C", "arbareto-test", "-f", join(keys, "client").replaceAll("\\", "/")], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    if (keygen.exitCode !== 0) throw new Error(`ssh-keygen exited ${keygen.exitCode}: ${keygen.stderr.toString()}`);
    const served = fixtureDir(`${label}-served`);
    fixtureGit(GIT!, served, ["init", "-q", "--bare", "-b", "main", "r.git"]);
    return { keys, served };
  }
  const homeSsh = (keys: string, knownHosts: string) => (env: { set: { HOME: string } }) => {
    const ssh = join(env.set.HOME, ".ssh");
    mkdirSync(ssh, { recursive: true });
    copyFileSync(join(keys, "client"), join(ssh, "id_ed25519"));
    writeFileSync(join(ssh, "known_hosts"), knownHosts);
  };

  test.skipIf(gate.reason !== null)("control: the window watch sees a new window of a watched process", () => windowCheckControl(TASK), PROBE_TIMEOUT_MS * 2);

  row(
    "no trust: a repository-controlled upload program skips with reason `trust`",
    [],
    async (repo) => {
      const origin = fixtureDir("t043-trust-origin.git");
      fixtureGit(GIT!, origin, ["init", "-q", "--bare", "-b", "main"]);
      fixtureGit(GIT!, repo, ["remote", "add", "origin", origin]);
      fixtureGit(GIT!, repo, ["config", "remote.origin.uploadpack", "git-upload-pack"]);
      return { options: { settings: backgroundOn() } };
    },
    (e) => expect([e.outcome, e.reason]).toEqual(["skipped", "trust"]),
    LINE.trust,
  );

  row(
    "GCM without a credential: the attempt fails with a non-zero exit code",
    ["gcm", "openssl"],
    async (repo) => {
      const cert = loopbackCertificate(openssl!, fixtureDir("t043-tls"));
      const server = http401(repo, cert);
      return {
        options: { settings: backgroundOn(), prepare: (env) => appendGlobal(env, `[credential]\n\thelper =\n\thelper = manager\n[http]\n\tschannelUseSSLCAInfo = true\n\tsslCAInfo = ${cert.cert.replaceAll("\\", "/")}\n`) },
        stop: () => server.stop(),
      };
    },
    failedWithExit(["origin"]),
  );

  row(
    "other helper: a shell-snippet helper skips with reason `helper` and never runs",
    [],
    async (repo) => {
      const server = http401(repo);
      const ran = join(fixtureDir("t043-helper"), "helper-ran");
      fixtureGit(GIT!, repo, ["config", "credential.helper", `!f() { echo ran >> '${ran.replaceAll("\\", "/")}'; }; f`]);
      return {
        options: { settings: backgroundOn() },
        stop: () => {
          server.stop();
          expect([existsSync(ran), server.requests()]).toEqual([false, 0]);
        },
      };
    },
    (e) => {
      expect([e.outcome, e.reason]).toEqual(["skipped", "helper"]);
      // Feature 003 contract Δ7 (src/git-service/trust.ts `SHELL_COMMAND`): a `!` helper shows only this placeholder, because the snippet can hold a secret.
      expect(e.value).toBe("<shell command>");
    },
  );

  row(
    "unknown host key and passphrase key: both remotes fail with non-zero exit codes",
    ["local-ssh-server"],
    async (repo) => {
      const { keys, served } = sshKeys("t043-ssh", PASSPHRASE);
      const unknown = await sshServer(keys, served, "unknown");
      const keyed = await sshServer(keys, served, "keyed");
      fixtureGit(GIT!, repo, ["remote", "add", "origin", unknown.url("r.git")]);
      fixtureGit(GIT!, repo, ["remote", "add", "keyed", keyed.url("r.git")]);
      return {
        options: { settings: backgroundOn("all"), prepare: homeSsh(keys, `${keyed.knownHostsLine()}\n`) },
        stop: async () => {
          expect([unknown.spawned(), keyed.spawned()]).toEqual([0, 0]);
          await unknown.stop();
          await keyed.stop();
        },
      };
    },
    failedWithExit(["keyed", "origin"]),
  );

  row(
    "custom SSH program: `core.sshCommand` skips the SSH remote with reason `ssh-program`",
    ["local-ssh-server"],
    async (repo) => {
      const { keys, served } = sshKeys("t043-program", "");
      const server = await sshServer(keys, served, "program");
      fixtureGit(GIT!, repo, ["remote", "add", "origin", server.url("r.git")]);
      return {
        // A repository-local `core.sshCommand` needs a trust approval first, and the review gives `trust` before the URL rule. The user file holds no such value.
        options: {
          settings: backgroundOn(),
          prepare: (env) => {
            homeSsh(keys, `${server.knownHostsLine()}\n`)(env);
            appendGlobal(env, "[core]\n\tsshCommand = ssh\n");
          },
        },
        stop: async () => {
          expect(server.connections()).toBe(0);
          await server.stop();
        },
      };
    },
    (e) => expect([e.outcome, e.reason, e.remote]).toEqual(["skipped", "ssh-program", "origin"]),
    LINE.sshProgram("origin"),
  );

  row(
    "PuTTY: plink as the SSH client skips the SSH remote with reason `putty`",
    ["local-ssh-server", "putty"],
    async (repo) => {
      const { keys, served } = sshKeys("t043-putty", "");
      const server = await sshServer(keys, served, "putty");
      fixtureGit(GIT!, repo, ["remote", "add", "origin", server.url("r.git")]);
      return {
        options: { settings: { ...backgroundOn(), sshClient: "plink", plinkPath: plink } },
        stop: async () => {
          expect(server.connections()).toBe(0);
          await server.stop();
        },
      };
    },
    (e) => expect([e.outcome, e.reason, e.remote]).toEqual(["skipped", "putty", "origin"]),
    LINE.putty("origin"),
  );
});
