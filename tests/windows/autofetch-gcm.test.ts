// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T007, probe P2 (research.md R3): one background fetch of the packaged app copy runs the real Git Credential Manager of the selected Git.
// The remote is a loopback HTTPS server that answers 401 to every request, so GCM finds no credential. The app sets `GCM_INTERACTIVE=never` (contract Δ5).
// Pass: zero new visible windows of the app tree, no prompt marker, and a failed attempt with a non-zero exit code.

import { describe, expect, test } from "bun:test";
import { fixtureDir, fixtureGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { gitOpenssl, loopbackCertificate, startHttp401 } from "../git/http-401";
import { printOrigin } from "../origin";
import { appendGlobal, appGate, ATTEMPT_MS, backgroundOn, END_MS, gcmPath, isEnd, jobMembers, prompts, START_MS, useApps, waitEvent, watchWindows, windowCheckControl } from "./autofetch-app";
import { PROBE_TIMEOUT_MS } from "./installed-app";
import { startPoller } from "./process-poller";

printOrigin("./autofetch-app.ts", import.meta.dir);

const TASK = "T007";
const gate = appGate(TASK);
const gcm = GIT === null ? null : gcmPath(GIT);
const openssl = GIT === null ? null : gitOpenssl(GIT);
const reason = gate.reason ?? (gcm === null ? "missing capability gcm: the selected Git has no git-credential-manager.exe" : openssl === null ? "missing capability openssl" : null);
if (reason !== null && gate.reason === null) console.log(`SKIP ${TASK}: ${reason}`);
const kase = reason === null ? test : test.skip;

describe("probe P2: GCM in a background fetch", () => {
  const apps = useApps(TASK);
  useFixtureRoot();

  kase("control: the window watch sees a new window of a watched process", () => windowCheckControl(TASK), PROBE_TIMEOUT_MS * 2);

  kase(
    "GCM without a stored credential opens no window, and the background fetch fails with a non-zero exit code",
    async () => {
      const version = Bun.spawnSync([gcm!, "--version"], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      console.log(`OBSERVATION ${TASK} P2: ${gcm} --version exit ${version.exitCode}: ${version.stdout.toString().trim()}`);
      const cert = loopbackCertificate(openssl!, fixtureDir("t007-tls"));
      const server = startHttp401(cert);
      try {
        const repo = fixtureDir("t007-repo");
        fixtureGit(GIT!, repo, ["init", "-q", "-b", "main"]);
        fixtureGit(GIT!, repo, ["commit", "-q", "--allow-empty", "-m", "one"]);
        fixtureGit(GIT!, repo, ["remote", "add", "origin", server.url]);
        const poller = await startPoller("git-credential-manager.exe", START_MS + ATTEMPT_MS, PROBE_TIMEOUT_MS);
        try {
          const s = await apps.start(gate.installed!, "t007", repo, {
            settings: backgroundOn(),
            // gitcredentials(7): an empty value resets the helper list. git-config(1): the system file of Git for Windows sets `http.sslBackend=schannel`, which ignores `http.sslCAInfo` without `http.schannelUseSSLCAInfo`.
            prepare: (env) => appendGlobal(env, `[credential]\n\thelper =\n\thelper = manager\n[http]\n\tschannelUseSSLCAInfo = true\n\tsslCAInfo = ${cert.cert.replaceAll("\\", "/")}\n`),
          });
          const members = jobMembers(poller, s.app);
          const watch = watchWindows((pid) => s.app.holds(pid));
          const end = await waitEvent(s.c, "P2 attempt", 0, isEnd, ATTEMPT_MS);
          const windows = watch.stop();
          const helpers = members.stop();
          console.log(`OBSERVATION ${TASK} P2: server requests ${server.requests()}, GCM processes in the app Job ${helpers.length} of ${members.seen()} seen, new windows ${JSON.stringify(windows)}, prompts ${JSON.stringify(prompts(s.marker))}`);
          console.log(`OBSERVATION ${TASK} P2: attempt ${JSON.stringify(end.payload)}`);
          expect(helpers.length).toBeGreaterThan(0);
          expect(server.requests()).toBeGreaterThan(0);
          expect(windows).toEqual([]);
          expect(prompts(s.marker)).toEqual([]);
          expect(end.payload.outcome).toBe("failed");
          expect(end.payload.failures?.map((f) => f.remote)).toEqual(["origin"]);
          expect(end.payload.failures![0]!.exitCode).toBeDefined();
          expect(end.payload.failures![0]!.exitCode).toBeGreaterThan(0);
          await apps.end(s);
        } finally {
          poller.stop();
        }
      } finally {
        server.stop();
      }
    },
    START_MS + ATTEMPT_MS + END_MS,
  );
});
