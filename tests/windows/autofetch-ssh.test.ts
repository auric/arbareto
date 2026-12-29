// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T008, probe P3 (research.md R5): a background fetch of the packaged app copy with the OpenSSH of the selected Git.
// Remote `origin` has a host key that `known_hosts` does not hold. Remote `keyed` has a known host key, and the only client key has a passphrase.
// The app sets `SSH_ASKPASS_REQUIRE=never` (contract Δ5). Pass: zero new visible windows of the app tree, no prompt marker, non-zero exit codes.
// The servers are the loopback ssh2 servers of tests/support/ssh-server.ts. The client side, which holds both prompts, is the OpenSSH of Git for Windows.

import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureDir, fixtureEnv, fixtureGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { makeKeyPair, sshTools, startSshServer, type SshServer } from "../support/ssh-server";
import { appGate, ATTEMPT_MS, backgroundOn, END_MS, isEnd, prompts, START_MS, useApps, waitEvent, watchWindows, windowCheckControl } from "./autofetch-app";
import { PROBE_TIMEOUT_MS } from "./installed-app";

printOrigin("./autofetch-app.ts", import.meta.dir);

const TASK = "T008";
const gate = appGate(TASK);
const tools = GIT === null ? null : sshTools(GIT);
const reason = gate.reason ?? (tools === null ? "missing capability local-ssh-server: the selected Git has no ssh.exe or ssh-keygen.exe" : null);
if (reason !== null && gate.reason === null) console.log(`SKIP ${TASK}: ${reason}`);
const kase = reason === null ? test : test.skip;
const PASSPHRASE = "t008-passphrase";

describe("probe P3: OpenSSH prompts in a background fetch", () => {
  const apps = useApps(TASK);
  useFixtureRoot();

  kase("control: the window watch sees a new window of a watched process", () => windowCheckControl(TASK), PROBE_TIMEOUT_MS * 2);

  kase(
    "an unknown host key and a passphrase key fail without a window and without the prompt program",
    async () => {
      const version = Bun.spawnSync([tools!.ssh, "-V"], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      console.log(`OBSERVATION ${TASK} P3: ssh -V exit ${version.exitCode}: ${(version.stderr.toString() + version.stdout.toString()).trim()}`);
      const keys = fixtureDir("t008-keys");
      const client = join(keys, "client");
      const keygen = Bun.spawnSync([tools!.keygen, "-q", "-t", "ed25519", "-N", PASSPHRASE, "-C", "arbareto-test", "-f", client.replaceAll("\\", "/")], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      if (keygen.exitCode !== 0) throw new Error(`ssh-keygen exited ${keygen.exitCode}: ${keygen.stderr.toString()}`);
      const served = fixtureDir("t008-served");
      fixtureGit(GIT!, served, ["init", "-q", "--bare", "-b", "main", "r.git"]);
      const servers: SshServer[] = [];
      try {
        for (const name of ["unknown", "keyed"]) {
          const host = makeKeyPair(tools!, join(keys, `host-${name}`));
          servers.push(await startSshServer({ git: GIT!, root: served, hostKey: host.privateKey, clientKey: `${client}.pub`, env: fixtureEnv() }));
        }
        const [unknown, keyed] = servers as [SshServer, SshServer];
        const repo = fixtureDir("t008-repo");
        fixtureGit(GIT!, repo, ["init", "-q", "-b", "main"]);
        fixtureGit(GIT!, repo, ["commit", "-q", "--allow-empty", "-m", "one"]);
        fixtureGit(GIT!, repo, ["remote", "add", "origin", unknown.url("r.git")]);
        fixtureGit(GIT!, repo, ["remote", "add", "keyed", keyed.url("r.git")]);
        const s = await apps.start(gate.installed!, "t008", repo, {
          settings: backgroundOn("all"),
          // The OpenSSH of Git for Windows reads `~/.ssh` under HOME, which `appEnv` owns.
          prepare: (env) => {
            const ssh = join(env.set.HOME, ".ssh");
            mkdirSync(ssh, { recursive: true });
            copyFileSync(client, join(ssh, "id_ed25519"));
            writeFileSync(join(ssh, "known_hosts"), `${keyed.knownHostsLine()}\n`);
          },
        });
        const watch = watchWindows((pid) => s.app.holds(pid));
        const end = await waitEvent(s.c, "P3 attempt", 0, isEnd, ATTEMPT_MS);
        const windows = watch.stop();
        console.log(`OBSERVATION ${TASK} P3: connections unknown ${unknown.connections()} keyed ${keyed.connections()}, Git children unknown ${unknown.spawned()} keyed ${keyed.spawned()}, new windows ${JSON.stringify(windows)}, prompts ${JSON.stringify(prompts(s.marker))}`);
        console.log(`OBSERVATION ${TASK} P3: attempt ${JSON.stringify(end.payload)}`);
        expect([unknown.connections() > 0, keyed.connections() > 0]).toEqual([true, true]);
        // No Git child: neither connection passed the host key check and the sign-in.
        expect([unknown.spawned(), keyed.spawned()]).toEqual([0, 0]);
        expect(windows).toEqual([]);
        expect(prompts(s.marker)).toEqual([]);
        expect(end.payload.outcome).toBe("failed");
        expect(end.payload.failures?.map((f) => f.remote).toSorted()).toEqual(["keyed", "origin"]);
        for (const f of end.payload.failures!) {
          expect(f.exitCode).toBeDefined();
          expect(f.exitCode).toBeGreaterThan(0);
        }
        await apps.end(s);
      } finally {
        for (const server of servers) await server.stop();
      }
    },
    START_MS + ATTEMPT_MS + END_MS,
  );
});
