// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T009, probe P4 of research.md R4: the URL class of `urlClass` equals the transport that Git starts.
// Oracle: `GIT_TRACE=1` `run_command` lines of a real `git ls-remote`, and marker files that `GIT_SSH_COMMAND` and `core.gitProxy` write.
// Local only: every ssh, git, and http URL names 127.0.0.1 port 1 or a host that the marker command never contacts.

import { expect } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { isWindows } from "../../src/contracts/native-path";
import { urlClass } from "../../src/git-service/background-fetch";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { gitRun, type GitHost } from "./remote-fixtures";
import { caseTest } from "./service-harness";
import { hostFor, native } from "./sync-harness";

printOrigin("../../src/git-service/background-fetch.ts", import.meta.dir);

useFixtureRoot();

const TASK = "T009";
const ANY = Array.from({ length: 256 }, (_, i) => i);

// The transport class that Git's own trace and markers show for one URL.
function observed(h: GitHost, repo: string, url: string): string {
  const marker = native(`${h.root}/marker`);
  rmSync(marker, { force: true });
  const touch = `touch '${marker.replaceAll("\\", "/")}'; false`;
  const result = gitRun(h, repo, ["-c", `core.gitProxy=${touch}`, "ls-remote", "--", url], { env: { GIT_TRACE: "1", GIT_SSH_COMMAND: touch }, allowExit: ANY, timeoutMs: 60_000 });
  const trace = result.stderr.toString("utf8");
  const ran = (program: RegExp) => trace.split("\n").some((l) => l.includes("run_command:") && program.test(l));
  const scheme = /^([A-Za-z0-9][A-Za-z0-9+.-]*)(::|:\/\/)/.exec(url);
  if (scheme?.[2] === "::" && ran(new RegExp(`remote-${scheme[1]}\\b`))) return "remote-helper";
  if (ran(/remote-https?\b/)) return "http";
  if (scheme?.[2] === "://" && ran(new RegExp(`remote-${scheme[1]}\\b`))) return "scheme";
  // GIT_SSH_COMMAND runs through the shell and writes the marker. connect.c `git_proxy_connect` starts `core.gitProxy` without a shell, so only its trace line shows.
  if (url.startsWith("git://") && ran(/touch/)) return "git";
  if (existsSync(marker)) return "ssh";
  if (ran(/git-upload-pack/)) return "local";
  return `none (exit ${result.exitCode})`;
}

caseTest(TASK, "probe P4: each R4 vector class equals Git's trace", ["shell-double"], () => {
  const h = hostFor("t009-url");
  const repo = `${h.root}/repo`;
  const bare = `${h.root}/bare.git`;
  gitRun(h, h.root, ["init", "-q", repo]);
  gitRun(h, h.root, ["init", "-q", "--bare", bare]);
  const bareSlash = native(bare).replaceAll("\\", "/");
  const vectors = [
    "foo::bar",
    "http://127.0.0.1:1/r.git",
    "https://127.0.0.1:1/r.git",
    "ssh://127.0.0.1:1/r.git",
    "git+ssh://127.0.0.1:1/r.git",
    "ssh+git://127.0.0.1:1/r.git",
    "git://127.0.0.1:1/r.git",
    `file://${bareSlash.startsWith("/") ? "" : "/"}${bareSlash}`,
    "foo://127.0.0.1:1/r.git",
    "localhost:r.git",
    "user@localhost:r.git",
    "../bare.git",
    ...(isWindows ? [bareSlash, native(bare), `${bareSlash.slice(0, 2)}/con/r.git`] : [bareSlash]),
  ];
  const rows = vectors.map((url) => ({ url, classified: urlClass(url, isWindows), git: observed(h, repo, url) }));
  const root = native(h.root);
  const shown = (url: string) => url.replaceAll(root, "<fixture>").replaceAll(root.replaceAll("\\", "/"), "<fixture>");
  for (const row of rows) console.log(`OBSERVATION T009 ${shown(row.url)} class=${row.classified} git=${row.git}`);
  expect(rows.filter((r) => r.classified !== r.git)).toEqual([]);
}, 300_000);

