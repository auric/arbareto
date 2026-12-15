// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T051: probe P7 (research.md R8) and probe P8 (research.md R5).
// P7 needs a host without a connection: the user disables the network adapters and sets `ARBARETO_TEST_OFFLINE=1`. Loopback stays up.
// The case records the WinRT `GetInternetConnectionProfile` result and expects the `offline` pause of the packaged app copy.
// P8 starts PuTTY programs, so it runs only in Windows Sandbox (`ARBARETO_TEST_SANDBOX=1`, `ARBARETO_TEST_PUTTY_DIR`), as putty-facts.test.ts does.
// It records whether Pageant with an `--encrypted` key opens a window on the first use through `plink -batch`.

import { describe, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureDir, fixtureEnv, fixtureGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { makeKeyPair, sshTools, startSshServer } from "../support/ssh-server";
import { appGate, ATTEMPT_MS, backgroundOn, END_MS, isEnd, LINE, LINE_NOW, START_MS, until, useApps, waitEvent, watchWindows, windowCheckControl, type TopWindow } from "./autofetch-app";
import { PROBE_TIMEOUT_MS } from "./installed-app";

printOrigin("./autofetch-app.ts", import.meta.dir);

const TASK = "T051";
const gate = appGate(TASK);
const OFFLINE = process.env.ARBARETO_TEST_OFFLINE === "1";
const PUTTY_DIR = process.env.ARBARETO_TEST_PUTTY_DIR ?? "";
const IN_SANDBOX = process.env.ARBARETO_TEST_SANDBOX === "1";
const PROGRAMS = ["plink.exe", "pageant.exe", "puttygen.exe"] as const;
const HAS_PUTTY = PUTTY_DIR !== "" && PROGRAMS.every((p) => existsSync(join(PUTTY_DIR, p)));
const tools = GIT === null ? null : sshTools(GIT);
// The plink run waits at most this long for Pageant. A passphrase window holds the agent reply until the end.
const PLINK_MS = 20_000;

// Microsoft Learn `NetworkInformation.GetInternetConnectionProfile`. Windows PowerShell 5.1 loads WinRT types; PowerShell 7 does not.
const PROFILE_SCRIPT = `[void][Windows.Networking.Connectivity.NetworkInformation,Windows.Networking.Connectivity,ContentType=WindowsRuntime]; if ($null -eq [Windows.Networking.Connectivity.NetworkInformation]::GetInternetConnectionProfile()) { 'null' } else { 'profile' }`;
function connectionProfile(): "null" | "profile" {
  const powershell = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const proc = Bun.spawnSync([powershell, "-NoProfile", "-NonInteractive", "-Command", PROFILE_SCRIPT], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: PROBE_TIMEOUT_MS });
  const out = proc.stdout.toString().trim();
  if (proc.exitCode !== 0 || (out !== "null" && out !== "profile")) throw new Error(`the profile read exited ${proc.exitCode}: ${JSON.stringify(out)} ${proc.stderr.toString()}`);
  return out;
}

describe("probes P7 and P8", () => {
  const apps = useApps(TASK);
  useFixtureRoot();

  const p7 = gate.reason ?? (OFFLINE ? null : "missing capability offline-host: disable the network adapters, then set ARBARETO_TEST_OFFLINE=1");
  if (gate.reason === null && p7 !== null) console.log(`SKIP ${TASK} P7: ${p7}`);
  (p7 === null ? test : test.skip)(
    "P7: without a connection the profile is null and the attempt pauses with reason `offline`",
    async () => {
      const profile = connectionProfile();
      console.log(`OBSERVATION ${TASK} P7: GetInternetConnectionProfile ${profile}`);
      const origin = fixtureDir("t051-origin.git");
      fixtureGit(GIT!, origin, ["init", "-q", "--bare", "-b", "main"]);
      const repo = fixtureDir("t051-repo");
      fixtureGit(GIT!, repo, ["init", "-q", "-b", "main"]);
      fixtureGit(GIT!, repo, ["commit", "-q", "--allow-empty", "-m", "one"]);
      fixtureGit(GIT!, repo, ["remote", "add", "origin", origin]);
      const s = await apps.start(gate.installed!, "t051-p7", repo, { settings: backgroundOn() });
      const end = await waitEvent(s.c, "P7 attempt", 0, isEnd, ATTEMPT_MS);
      console.log(`OBSERVATION ${TASK} P7: attempt ${JSON.stringify(end.payload)}`);
      expect(profile).toBe("null");
      expect([end.payload.outcome, end.payload.reason]).toEqual(["paused", "offline"]);
      await until<{ text: string } | null>(s.c, "the offline line", LINE_NOW, (v) => v?.text === LINE.offline);
      await apps.end(s);
    },
    START_MS + ATTEMPT_MS + END_MS,
  );

  const p8 = !IN_SANDBOX ? "missing capability sandbox: P8 starts PuTTY programs (set ARBARETO_TEST_SANDBOX=1 in Windows Sandbox)" : !HAS_PUTTY ? "missing capability putty: set ARBARETO_TEST_PUTTY_DIR to a folder with plink.exe, pageant.exe, and puttygen.exe" : tools === null ? "missing capability local-ssh-server" : null;
  if (p8 !== null) console.log(`SKIP ${TASK} P8: ${p8}`);
  (p8 === null ? test : test.skip)("control: the window watch sees a new window of a watched process", () => windowCheckControl(TASK), PROBE_TIMEOUT_MS * 2);
  (p8 === null ? test : test.skip)(
    "P8: Pageant with an `--encrypted` key and the first use through `plink -batch` (recorded)",
    async () => {
      const keys = fixtureDir("t051-keys");
      const client = makeKeyPair(tools!, join(keys, "client"));
      const host = makeKeyPair(tools!, join(keys, "host"));
      const passphrase = join(keys, "passphrase");
      writeFileSync(passphrase, "t051-passphrase\n");
      const ppk = join(keys, "client.ppk");
      const gen = Bun.spawnSync([join(PUTTY_DIR, "puttygen.exe"), client.privateKey, "-O", "private", "-o", ppk, "--new-passphrase", passphrase], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: PROBE_TIMEOUT_MS });
      if (gen.exitCode !== 0) throw new Error(`puttygen exited ${gen.exitCode}: ${gen.stderr.toString()}`);
      // ssh-keygen(1) `-l -E sha256`: "<bits> SHA256:<hash> <comment> (<type>)". plink `-hostkey` takes the SHA256 form.
      const print = Bun.spawnSync([tools!.keygen, "-l", "-E", "sha256", "-f", host.publicKey.replaceAll("\\", "/")], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      const fingerprint = print.stdout.toString().trim().split(" ")[1] ?? "";
      if (print.exitCode !== 0 || !fingerprint.startsWith("SHA256:")) throw new Error(`ssh-keygen -l exited ${print.exitCode}: ${print.stdout.toString()}`);
      const served = fixtureDir("t051-served");
      fixtureGit(GIT!, served, ["init", "-q", "--bare", "-b", "main", "r.git"]);
      const server = await startSshServer({ git: GIT!, root: served, hostKey: host.privateKey, clientKey: client.publicKey, env: fixtureEnv() });
      // src-tauri/src/putty.rs: the `pageant` step runs `pageant --encrypted <key>` for an encrypted PPK file.
      const pageant = Bun.spawn([join(PUTTY_DIR, "pageant.exe"), "--encrypted", ppk], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
      let plinkPid: number | null = null;
      try {
        await Bun.sleep(PROBE_TIMEOUT_MS / 10);
        const watch = watchWindows((pid) => pid === pageant.pid || pid === plinkPid);
        const plink = Bun.spawn([join(PUTTY_DIR, "plink.exe"), "-batch", "-agent", "-ssh", "-P", String(server.port), "-hostkey", fingerprint, "git@127.0.0.1", "git-upload-pack '/r.git'"], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
        plinkPid = plink.pid;
        plink.stdin.end();
        const timer = setTimeout(() => plink.kill(), PLINK_MS);
        const code = await plink.exited;
        clearTimeout(timer);
        const windows: TopWindow[] = watch.stop();
        console.log(`OBSERVATION ${TASK} P8: plink exit ${code}${plink.signalCode === null ? "" : ` (ended by the test after ${PLINK_MS} ms)`}, server connections ${server.connections()}, Git children ${server.spawned()}, new visible windows of Pageant and plink ${JSON.stringify(windows)}`);
      } finally {
        pageant.kill();
        await pageant.exited;
        await server.stop();
      }
    },
    PROBE_TIMEOUT_MS * 2 + PLINK_MS,
  );
});
