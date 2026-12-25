// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 T059 (spec FR-008, FR-014, SC-010): the command log, Open terminal, and Create pull request on a repository of the distro. `Local: WSL`, alone.
// The oracle of the command log is the `trace2.eventTarget` file of the distro Git (git-config(1) `trace2.*`).
// The double starts no terminal. The `wsl.exe` arguments of the request are tested in `src-tauri/src/terminal.rs`.
// Controls: run the Windows Git for `remote` in `bun-runner.ts`; give the UNC folder as `linuxPath`; skip the branch encoding in `pull-request.ts`.

import { expect } from "bun:test";
import type { CommandRecord, ReadCommandLogResult } from "../../src/contracts/command-log";
import { printOrigin } from "../origin";
import { outcome, SUCCEEDED } from "../git/hunk-harness";
import { gitOut, gitRun, setConfig, type GitHost } from "../git/remote-fixtures";
import type { Service } from "../git/service-harness";
import { hostFor } from "../git/sync-harness";
import { hostOf, open, request, useWorkbenchWsl, W, withWsl } from "./workbench-wsl-harness";
import { uncPath } from "./wsl-host";

for (const module of ["command-log", "open-tools", "pull-request"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
printOrigin("./tools-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

const BRANCH = "feature/ї#1";
const PAGE = "https://github.com/o/r/compare/main...feature/%D1%97%231?quick_pull=1";

// `main` and `BRANCH` exist locally and on `origin`. The remote is configuration only, so no test contacts it.
function build(h: GitHost, repo: string): void {
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
  gitRun(h, repo, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "base"]);
  gitRun(h, repo, ["branch", "-q", BRANCH]);
  gitRun(h, repo, ["remote", "add", "--", "origin", "https://github.com/o/r.git"]);
  for (const ref of ["main", BRANCH]) gitRun(h, repo, ["update-ref", `refs/remotes/origin/${ref}`, "refs/heads/main"]);
  gitRun(h, repo, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
  setConfig(h, repo, [[`branch.${BRANCH}.remote`, "origin"], [`branch.${BRANCH}.merge`, `refs/heads/${BRANCH}`]]);
}

const readLog = async (s: Service, after = 0) => (await s.request("readCommandLog", { after })).result as ReadCommandLogResult;
async function pageOf(s: Service, repositoryId: string): Promise<unknown> {
  const response = await request(s, "reviewPullRequest", { branch: BRANCH }, { repositoryId });
  expect(outcome(response)).toEqual(SUCCEEDED);
  return response.result;
}

W("T059: the log holds the Linux Git arguments, Open terminal names the distro and the Linux folder, and the pull request URL equals the one of a Windows copy", async (w) => {
  const root = `${hostOf(w).root}/t059`;
  const trace = `${root}/trace.json`;
  const repo = `${root}/a b`;
  const h = hostOf(w, `[trace2]\n\teventTarget = ${trace}\n`);
  h.write(trace, "");
  build(h, repo);
  const windows = hostFor("t059");
  build(windows, `${windows.root}/repo`);

  await withWsl(w, "t059", async (s) => {
    const { repositoryId } = await open(s, w, repo);
    const after = (await readLog(s)).lastSequence;
    const result = await pageOf(s, repositoryId);
    expect(result).toEqual({ url: PAGE, remote: "origin", pushUrlCount: 1 });
    const { records } = await readLog(s, after);

    type Event = { event: string; sid: string; exe?: string; argv?: string[] };
    const events = h.read(trace)!.toString("utf8").split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as Event);
    const exes = new Map(events.filter((e) => e.event === "version").map((e) => [e.sid, e.exe]));
    const starts = new Set(events.filter((e) => e.event === "start").map((e) => JSON.stringify([exes.get(e.sid), ...e.argv!.slice(1)])));
    const version = gitOut(h, repo, ["version"]).trim().slice("git version ".length);
    // The launch adds `-C <Linux folder>` after `--no-lazy-fetch` (001 contract §11 "Process launch"). The record shows the folder in `repository`.
    const linux = (r: CommandRecord) => JSON.stringify([version, r.arguments[0], "-C", repo, ...r.arguments.slice(1)]);
    expect(records.some((r) => r.arguments.includes("get-url"))).toBe(true);
    expect(records.filter((r) => !starts.has(linux(r)))).toEqual([]);
    expect(records.map((r) => ({ wslDistro: r.wslDistro, repository: r.repository, script: r.script, end: r.end }))).toEqual(records.map(() => ({ wslDistro: w.distro, repository: uncPath(w, repo), script: null, end: "exited" })));

    const from = s.runner.frames.length;
    expect(outcome(await request(s, "openTerminal", {}, { repositoryId }))).toEqual(SUCCEEDED);
    expect(s.runner.frames.slice(from).filter((f) => f.type === "openTerminal")).toEqual([{ type: "openTerminal", folder: uncPath(w, repo), kind: "wsl", distro: w.distro, linuxPath: repo }]);

    const copy = await s.register(`${windows.root}/repo`);
    expect(await pageOf(s, copy.repositoryId)).toEqual(result);
  });
});
