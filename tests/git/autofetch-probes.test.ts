// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T006, probe P1 of research.md R3: `-c credential.interactive=never` stops Git's own sign-in prompt while `GIT_ASKPASS` is set.
// Oracle: a marker file that the test askpass program writes, the Git exit code, and the request count of a local 401 server.
// The first run uses the 003 user argv and must write the marker, so the askpass runs on this host. The second run uses the Δ5 background argv.

import { expect } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { backgroundFetchArgs, fetchArgs } from "../../src/git-service/sync-commands";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { startHttp401 } from "./http-401";
import { gitOut, gitRun, nativeEnv } from "./remote-fixtures";
import { caseTest } from "./service-harness";
import { gitExe, hostFor, native } from "./sync-harness";

printOrigin("../../src/git-service/sync-commands.ts", import.meta.dir);

useFixtureRoot();

const TASK = "T006";
const RUN_MS = 60_000;

caseTest(TASK, "probe P1: the background argv gives no askpass call and a non-zero exit; the user argv calls the askpass", ["shell-double"], async () => {
  const h = hostFor("t006-p1");
  const repo = `${h.root}/repo`;
  const marker = native(`${h.root}/askpass-marker`);
  const askpass = `${h.root}/askpass.sh`;
  h.write(askpass, `#!/bin/sh\necho called >> '${marker.replaceAll("\\", "/")}'\necho probe\n`);
  gitRun(h, h.root, ["init", "-q", repo]);
  const server = startHttp401();
  try {
    gitRun(h, repo, ["remote", "add", "origin", server.url]);
    // The empty `credential.helper` resets the helper list (gitcredentials(7)), so no helper program can open a window.
    const fetch = async (args: string[]) => {
      rmSync(marker, { force: true });
      const before = server.requests();
      const proc = Bun.spawn([gitExe(), "-c", "credential.helper=", ...args], { cwd: native(repo), env: nativeEnv({ GIT_ASKPASS: native(askpass) }), stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: RUN_MS });
      const exit = await proc.exited;
      return { exit, asked: existsSync(marker), requests: server.requests() - before };
    };
    const user = await fetch(fetchArgs("origin"));
    const background = await fetch(backgroundFetchArgs("origin"));
    console.log(`OBSERVATION T006 ${gitOut(h, repo, ["version"]).trim()}`);
    console.log(`OBSERVATION T006 user argv: exit ${user.exit}, askpass called ${user.asked}, requests ${user.requests}`);
    console.log(`OBSERVATION T006 background argv: exit ${background.exit}, askpass called ${background.asked}, requests ${background.requests}`);
    expect(user.asked).toBe(true);
    expect(background.asked).toBe(false);
    expect(background.exit).not.toBe(0);
    expect(background.requests).toBeGreaterThan(0);
  } finally {
    server.stop();
  }
}, 180_000);
