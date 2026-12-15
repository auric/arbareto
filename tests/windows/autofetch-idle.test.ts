// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T042, SC-001: the packaged app copy with the setting off runs no network Git command in 60 minutes.
// The CIM process records of the app tree are the oracle. The control is one user Fetch before the idle time, which the same records must show.

import { describe, expect, test } from "bun:test";
import { fixtureDir, fixtureGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { ACTION_WAIT_MS, appGate, END_MS, inTree, recordArgv, START_MS, subcommandOf, useApps } from "./autofetch-app";
import { PROBE_TIMEOUT_MS, processRecords, type ProcessRecord } from "./installed-app";
import { goneAt, seen, startPoller, type Sample } from "./process-poller";

printOrigin("./autofetch-app.ts", import.meta.dir);

const TASK = "T042";
const IDLE_MS = 60 * 60_000;
const ALIVE_CHECK_MS = 60_000;
const NETWORK = ["fetch", "ls-remote"];
const gate = appGate(TASK);
const kase = gate.reason === null ? test : test.skip;

describe("SC-001: no network Git command with the setting off", () => {
  const apps = useApps(TASK);
  useFixtureRoot();

  kase(
    "a user Fetch shows in the CIM records; then 60 minutes with the setting off start no `git fetch` and no `git ls-remote`",
    async () => {
      const origin = fixtureDir("t042-origin.git");
      fixtureGit(GIT!, origin, ["init", "-q", "--bare", "-b", "main"]);
      const repo = fixtureDir("t042-repo");
      fixtureGit(GIT!, repo, ["init", "-q", "-b", "main"]);
      fixtureGit(GIT!, repo, ["commit", "-q", "--allow-empty", "-m", "one"]);
      fixtureGit(GIT!, repo, ["remote", "add", "origin", origin]);
      fixtureGit(GIT!, repo, ["push", "-q", "origin", "main"]);
      const poller = await startPoller("git.exe", START_MS + IDLE_MS + 2 * ACTION_WAIT_MS, PROBE_TIMEOUT_MS);
      try {
        const s = await apps.start(gate.installed!, "t042", repo, { settings: { backgroundFetch: false } });
        const base = processRecords();
        const network = (samples: Sample[]) => seen(samples, (r, sample) => inTree(s.app.pid, base, sample.records, r) && NETWORK.includes(subcommandOf(recordArgv(r)) ?? ""));

        // Control first: a user Fetch must show as a `fetch` process of the app tree. A broken observer fails here, not after the idle time.
        await s.c.evaluate(`document.querySelector('[data-sync-slot=fetch] button').click()`);
        const fetched = await poller.until((samples) => {
          const found = network(samples);
          return found.length > 0 ? found : null;
        }, ACTION_WAIT_MS);
        expect(fetched.map((r) => subcommandOf(recordArgv(r)))).toContain("fetch");
        const found = poller.samples().at(-1)!.time;
        // The idle time starts at the first sample without the control processes.
        const idleFrom = await poller.until((samples) => goneAt(samples, fetched, found), ACTION_WAIT_MS);
        const idleEnd = performance.now() + IDLE_MS;
        while (performance.now() < idleEnd) {
          await Bun.sleep(Math.min(ALIVE_CHECK_MS, idleEnd - performance.now()));
          if (!base.some((r) => r.pid === s.app.pid) || !processRecords().some((r) => r.pid === s.app.pid)) throw new Error(`the app PID ${s.app.pid} ended during the idle time`);
        }
        const idle: ProcessRecord[] = network(poller.samples().filter((sample) => sample.time >= idleFrom));
        console.log(`OBSERVATION ${TASK} SC-001: samples ${poller.samples().length}, network Git processes in the app tree ${idle.length}: ${JSON.stringify(idle.map((r) => r.commandLine))}`);
        expect(idle).toEqual([]);
        await apps.end(s);
      } finally {
        poller.stop();
      }
    },
    START_MS + IDLE_MS + 2 * ACTION_WAIT_MS + END_MS,
  );
});
