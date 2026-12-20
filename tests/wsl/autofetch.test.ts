// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T047: background fetch of a WSL repository through the distro Git. `Local: WSL`, alone.
// Run it only in `Ubuntu-26.04`. Never set `ARBARETO_WSL_ORDER_DISTROS`. Never run `wsl --shutdown`, `--terminate`, or `--unregister`.
// The service runs with a fake clock and injected host facts (plan.md D3: WSL 2 uses the host network, so the host cost fact applies).
// The remotes lie in the owned distro folder. The fixtures run no Linux tool on `/mnt`; the `/mnt/c` helper path is a config value that never runs.
// Control: drop `GCM_INTERACTIVE` from the `background` export of src/contracts/wsl-process.json. The export case must turn red.

import { expect } from "bun:test";
import wslProcess from "../../src/contracts/wsl-process.json";
import type { BackgroundResult, NetworkFacts } from "../../src/git-service/background-fetch";
import { serviceEnv } from "../git/fixture-root";
import { gitOut, gitRun, type GitHost } from "../git/remote-fixtures";
import { openService, type Service } from "../git/service-harness";
import { gitExe, reviewed, sendSync, until } from "../git/sync-harness";
import { printOrigin } from "../origin";
import { globalConfig, sh } from "./fixtures";
import { hostOf, open, useWorkbenchWsl, W } from "./workbench-wsl-harness";
import { listScopes, type WslHost } from "./wsl-host";

printOrigin("../../src/git-service/background-fetch.ts", import.meta.dir);
useWorkbenchWsl();

const TASK = "T047";
const FACTS: NetworkFacts = { profile: true, costType: "unrestricted", roaming: false, overDataLimit: false, backgroundRestricted: false, visible: true, minimized: false };
const METERED: NetworkFacts = { ...FACTS, costType: "fixed" };
// Contract Δ5 and src/contracts/wsl-process.json: the `background` policy adds these to the `GIT_TERMINAL_PROMPT=0` of every remote policy.
const BACKGROUND_ONLY = ["GCM_INTERACTIVE", "SSH_ASKPASS_REQUIRE"];
// Contract Δ5: only the background argv carries `-c credential.interactive=never`, and Git exports `-c` values to its children in this variable.
const FROM_ARGV = "GIT_CONFIG_PARAMETERS";
// The names that an `export` of the wrapper text sets. Each wsl.exe start has its own INVOCATION_ID and WSL_INTEROP, so the compare uses only these.
const WRAPPER_EXPORTS = new Set(wslProcess.wrapper.flatMap((line) => [...(line.split(/\bexport /)[1] ?? "").matchAll(/\b([A-Z_][A-Z0-9_]*)=/g)].map((m) => m[1]!)));
const EVENT_MS = 60_000;

function fakeClock() {
  let now = 0;
  const timers = new Set<{ at: number; run: () => void }>();
  return {
    now: () => now,
    setTimer(run: () => void, ms: number) {
      const t = { at: now + ms, run };
      timers.add(t);
      return () => void timers.delete(t);
    },
    advance(ms: number) {
      now += ms;
      for (const t of [...timers]) if (t.at <= now) (timers.delete(t), t.run());
    },
  };
}

// A service with the background seams, on the WSL global file of the fixture host.
async function withBackground(w: WslHost, name: string, facts: NetworkFacts, body: (s: Service, fire: () => void, results: BackgroundResult[]) => Promise<void>): Promise<void> {
  const clock = fakeClock();
  const results: BackgroundResult[] = [];
  const s = await openService({
    git: gitExe(),
    name,
    environment: serviceEnv(),
    wslGlobalConfig: globalConfig(w),
    background: { now: clock.now, setTimer: clock.setTimer, networkFacts: async () => facts, emit: (x) => void results.push(x) },
  });
  try {
    await body(s, () => clock.advance(5 * 60_000), results);
  } finally {
    await s.dispose();
  }
  expect(listScopes(w)).toEqual([]);
}

// A bare remote with two commits and a clone that has the first one, so a fetch has work.
let fixtures = 0;
function remote(h: GitHost, label: string): { origin: string; clone: string } {
  const root = `${h.root}/${label}-${++fixtures}`;
  const origin = `${root}/origin.git`;
  const seed = `${root}/seed`;
  const clone = `${root}/clone`;
  h.write(`${root}/.keep`, "");
  gitRun(h, root, ["init", "-q", "--bare", "-b", "main", origin]);
  gitRun(h, root, ["init", "-q", "-b", "main", seed]);
  gitRun(h, seed, ["commit", "-q", "--allow-empty", "-m", "one"]);
  gitRun(h, seed, ["push", "-q", origin, "main"]);
  gitRun(h, root, ["clone", "-q", origin, clone]);
  gitRun(h, seed, ["commit", "-q", "--allow-empty", "-m", "two"]);
  gitRun(h, seed, ["push", "-q", origin, "main"]);
  return { origin, clone };
}

const backgroundCalls = (s: Service) => s.runner.calls.filter((c) => c.environmentPolicy === "background");
const ends = (results: BackgroundResult[]) => results.filter((x) => x.outcome !== "running");

// Starts one attempt and waits for its end.
async function attempt(s: Service, repositoryId: string, fire: () => void, results: BackgroundResult[], remotes: "default" | "all" = "default"): Promise<BackgroundResult> {
  s.background!.configure({ enabled: true, minutes: 5, remotes, sshClient: "git" });
  s.background!.setTarget(repositoryId);
  const from = ends(results).length;
  fire();
  await until(() => ends(results).length > from, "background attempt end", EVENT_MS);
  return ends(results)[from]!;
}

function envOf(text: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const at = line.indexOf("=");
    if (at > 0) vars[line.slice(0, at)] = line.slice(at + 1);
  }
  return vars;
}

W("the `background` wrapper mode exports GCM_INTERACTIVE and SSH_ASKPASS_REQUIRE beside GIT_TERMINAL_PROMPT=0; a user Fetch gets neither", async (w) => {
  const h = hostOf(w);
  const { clone } = remote(h, "export");
  const dumps = `${h.root}/export-dumps`;
  const script = `${h.root}/export-dump.sh`;
  // git-config(1) `remote.<name>.uploadpack`: the local transport starts it with the environment of `git fetch`.
  h.write(script, `#!/bin/sh\nmkdir -p '${dumps}'\nenv > '${dumps}/'"$$"\nexec git-upload-pack "$@"\n`);
  gitRun(h, clone, ["config", "remote.origin.uploadpack", script]);
  const read = (pid: string) => envOf(h.read(`${dumps}/${pid}`)!.toString("utf8"));
  await withBackground(w, "t047-export", FACTS, async (s, fire, results) => {
    const r = await open(s, w, clone);
    expect((await s.approveTrust(r.repositoryId, "fetch")).state).toBe("succeeded");
    const end = await attempt(s, r.repositoryId, fire, results);
    expect(end.outcome).toBe("fetched");
    const first = dumpNames(w, h, dumps);
    expect(first).toHaveLength(1);
    const response = await s.response<{ state: string }>(sendSync(s, r, (await reviewed(s, r, { action: "fetch" })).syncReviewToken), EVENT_MS);
    expect(response.state).toBe("succeeded");
    const second = dumpNames(w, h, dumps).filter((p) => !first.includes(p));
    expect(second).toHaveLength(1);
    const background = read(first[0]!);
    const user = read(second[0]!);
    const differing = [...new Set([...Object.keys(background), ...Object.keys(user)])].filter((k) => background[k] !== user[k]).toSorted();
    console.log(`OBSERVATION ${TASK}: background ${BACKGROUND_ONLY.map((k) => `${k}=${background[k]}`).join(" ")} GIT_TERMINAL_PROMPT=${background.GIT_TERMINAL_PROMPT}; user GIT_TERMINAL_PROMPT=${user.GIT_TERMINAL_PROMPT}; differing ${JSON.stringify(differing)}`);
    expect([background.GIT_TERMINAL_PROMPT, user.GIT_TERMINAL_PROMPT]).toEqual(["0", "0"]);
    expect(BACKGROUND_ONLY.map((k) => background[k])).toEqual(["never", "never"]);
    expect(BACKGROUND_ONLY.map((k) => k in user)).toEqual([false, false]);
    expect(differing.filter((k) => k !== FROM_ARGV && WRAPPER_EXPORTS.has(k))).toEqual(BACKGROUND_ONLY.toSorted());
  });
});

// The dump files of the export case. GNU find `-printf "%f\\0"` gives exact names inside the owned distro folder.
function dumpNames(w: WslHost, h: GitHost, dumps: string): string[] {
  if (h.existing([dumps]).length === 0) return [];
  return Buffer.from(sh(w, 'find "$1" -mindepth 1 -maxdepth 1 -type f -printf "%f\\0"', [dumps]).bytes).toString("utf8").split("\0").filter((n) => n !== "");
}

W("gate reasons in a WSL repository: an SSH URL gives `ssh-program`, the `/mnt/c` GCM path gives `helper`, an unapproved upload program gives `trust`", async (w) => {
  const h = hostOf(w);
  const ssh = remote(h, "ssh");
  gitRun(h, ssh.clone, ["remote", "set-url", "origin", "ssh://git@127.0.0.1:1/r.git"]);
  const helper = remote(h, "helper");
  const GCM = "/mnt/c/Program Files/Git/mingw64/bin/git-credential-manager.exe";
  // gitcredentials(7): Git runs an absolute helper path through the shell, so the space needs a backslash (GCM WSL docs form).
  const GCM_VALUE = "/mnt/c/Program\\ Files/Git/mingw64/bin/git-credential-manager.exe";
  gitRun(h, helper.clone, ["remote", "set-url", "origin", "http://127.0.0.1:1/r.git"]);
  gitRun(h, helper.clone, ["config", "credential.helper", GCM_VALUE]);
  expect(gitOut(h, helper.clone, ["config", "--get", "credential.helper"]).trim()).toBe(GCM_VALUE);
  const trust = remote(h, "trust");
  gitRun(h, trust.clone, ["config", "remote.origin.uploadpack", "git-upload-pack"]);
  await withBackground(w, "t047-gates", FACTS, async (s, fire, results) => {
    for (const [clone, expected] of [
      [ssh.clone, { outcome: "skipped", reason: "ssh-program", remote: "origin" }],
      [helper.clone, { outcome: "skipped", reason: "helper", value: GCM }],
      [trust.clone, { outcome: "skipped", reason: "trust" }],
    ] as const) {
      const r = await open(s, w, clone);
      const end = await attempt(s, r.repositoryId, fire, results);
      console.log(`OBSERVATION ${TASK}: ${clone} ${JSON.stringify(end)}`);
      expect(end).toMatchObject(expected);
    }
    expect(backgroundCalls(s).filter((c) => c.arguments.includes("fetch"))).toEqual([]);
  });
});

W("a user Fetch during a background fetch of a WSL repository starts within 5 s and gets no BUSY", async (w) => {
  const h = hostOf(w);
  const { clone } = remote(h, "yield");
  gitRun(h, clone, ["config", "remote.origin.uploadpack", "sleep 60; git-upload-pack"]);
  await withBackground(w, "t047-yield", FACTS, async (s, fire, results) => {
    const r = await open(s, w, clone);
    expect((await s.approveTrust(r.repositoryId, "fetch")).state).toBe("succeeded");
    s.background!.configure({ enabled: true, minutes: 5, remotes: "default", sshClient: "git" });
    s.background!.setTarget(r.repositoryId);
    fire();
    await until(() => results.some((x) => x.outcome === "running") && backgroundCalls(s).length > 0, "background fetch start", EVENT_MS);
    const review = await reviewed(s, r, { action: "fetch" });
    const asked = performance.now();
    const requestId = sendSync(s, r, review.syncReviewToken);
    const preflight = () => s.progress.some((p) => (p as { requestId?: string; phase?: string }).requestId === requestId && (p as { phase?: string }).phase === "preflight");
    await until(preflight, "user mutation start", 10_000);
    const started = performance.now() - asked;
    console.log(`OBSERVATION ${TASK}: WSL yield start ${Math.round(started)} ms`);
    expect(started).toBeLessThan(5_000);
    await until(() => results.some((x) => x.outcome === "stopped"), "background stop", 10_000);
    // The user fetch waits for the slow upload program too, so the case cancels it after the start.
    await s.cancel(await s.operationId(requestId));
    const response = await s.response(requestId, EVENT_MS);
    expect(response.code).not.toBe("BUSY");
    expect(ends(results).map((x) => x.outcome)).toEqual(["stopped"]);
  });
});

W("the host cost fact applies to a WSL repository: a metered connection pauses with reason `metered` and runs no Git", async (w) => {
  const h = hostOf(w);
  const { clone } = remote(h, "metered");
  await withBackground(w, "t047-metered", METERED, async (s, fire, results) => {
    const r = await open(s, w, clone);
    const end = await attempt(s, r.repositoryId, fire, results);
    expect([end.outcome, end.reason]).toEqual(["paused", "metered"]);
    expect(backgroundCalls(s)).toEqual([]);
  });
});
