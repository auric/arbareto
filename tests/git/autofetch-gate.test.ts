// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T015, T019, T024, T025, T031, and T035 (service parts): the schedule, the gate, and the pause rules with an injected clock, injected
// network facts, and real disposable repositories with local remotes. No case contacts a network: ssh, git, and ftp URLs name port 1 of
// 127.0.0.1, and the gate skips them before any transport starts. Each case asserts its typed reason and the started `fetch` processes.

import { expect, test } from "bun:test";
import { SYNC_FETCH_LISTED_REFS } from "../../src/contracts/limits";
import { RunnerRefusal, type MutationStarted, type StartedReply } from "../../src/git-service/git-runner";
import type { BackgroundResult, BackgroundSettings, NetworkFacts } from "../../src/git-service/background-fetch";
import { createNativeRunner } from "../../src/git-service/native-runner";
import { createSession, type SessionOptions } from "../../src/git-service/session";
import type { Frame } from "../../src/git-service/transport";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { gitRun, nativeEnv, refMap, revParse, type GitHost } from "./remote-fixtures";
import { caseTest, type Service } from "./service-harness";
import { hostFor, native, register, run, until, withSync } from "./sync-harness";

printOrigin("../../src/git-service/background-fetch.ts", import.meta.dir);
printOrigin("../../src/git-service/session.ts", import.meta.dir);
printOrigin("../../src/git-service/sync.ts", import.meta.dir);
printOrigin("../../src/git-service/native-runner.ts", import.meta.dir);

useFixtureRoot();

const TASK = "T024";
const MIN = 60_000;
const ON: BackgroundSettings = { enabled: true, minutes: 5, remotes: "default", sshClient: "git" };
const FACTS: NetworkFacts = { profile: true, costType: "unrestricted", roaming: false, overDataLimit: false, backgroundRestricted: false, visible: true, minimized: false };
const BACKGROUND_ARGV = ["--no-lazy-fetch", "-c", "credential.interactive=never", "fetch", "--porcelain", "--progress", "--no-recurse-submodules", "--no-auto-maintenance", "--", "origin"];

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

// A bare remote with one commit, and a clone of it. Then the remote gets a second commit on `main`.
function fixture(h: GitHost, tag: string): { origin: string; clone: string } {
  const origin = `${h.root}/${tag}-origin.git`;
  const seed = `${h.root}/${tag}-seed`;
  gitRun(h, h.root, ["init", "-q", "--bare", "-b", "main", origin]);
  gitRun(h, h.root, ["init", "-q", "-b", "main", seed]);
  gitRun(h, seed, ["commit", "-q", "--allow-empty", "-m", "one"]);
  gitRun(h, seed, ["push", "-q", native(origin), "main"]);
  const clone = `${h.root}/${tag}`;
  gitRun(h, h.root, ["clone", "-q", native(origin), clone]);
  gitRun(h, seed, ["commit", "-q", "--allow-empty", "-m", "two"]);
  gitRun(h, seed, ["push", "-q", native(origin), "main"]);
  return { origin, clone };
}

interface Case {
  settings?: Partial<BackgroundSettings>;
  facts?: NetworkFacts;
  // Replaces `facts` with the seam call itself.
  networkFacts?: () => Promise<NetworkFacts>;
  global?: string;
  env?: Record<string, string>;
  approve?: boolean;
  setup?: (h: GitHost, clone: string) => void;
  // The shell double reply to a `started` frame. Undefined lets the double reply.
  started?: (frame: MutationStarted) => Promise<StartedReply> | undefined;
}

interface Ran {
  h: GitHost;
  clone: string;
  origin: string;
  results: BackgroundResult[];
  fetches: (readonly string[])[];
  calls: number;
  frames: MutationStarted[];
  service: Service;
}

// Opens a service with the case configuration, turns the setting on for the clone, and advances the clock by one interval.
async function gateCase(name: string, c: Case, body: (ran: Ran) => Promise<void> | void, settle = true, clock = fakeClock()): Promise<void> {
  const h = hostFor(name);
  const { origin, clone } = fixture(h, "repo");
  c.setup?.(h, clone);
  const environment = c.global === undefined ? nativeEnv(c.env) : nativeEnv({ ...c.env, GIT_CONFIG_GLOBAL: native(writeGlobal(h, c.global)) });
  const results: BackgroundResult[] = [];
  const frames: MutationStarted[] = [];
  const facts = c.facts ?? FACTS;
  await withSync(
    name,
    async (service) => {
      const r = await register(service, clone);
      if (c.approve) expect((await service.approveTrust(r.repositoryId, "fetch")).state).toBe("succeeded");
      const from = service.runner.calls.length;
      service.background!.configure({ ...ON, ...c.settings });
      service.background!.setTarget(r.repositoryId);
      clock.advance(5 * MIN);
      if (settle) await until(() => results.some((x) => x.outcome !== "running"), `${name}: a background result`, 60_000);
      const calls = service.runner.calls.slice(from);
      await body({
        h,
        clone,
        origin,
        results,
        fetches: calls.filter((x) => x.arguments.includes("fetch")).map((x) => x.arguments),
        calls: calls.length,
        frames,
        service,
      });
    },
    { environment, onStarted: (frame) => (frames.push(frame), c.started?.(frame)), background: { now: clock.now, setTimer: clock.setTimer, networkFacts: c.networkFacts ?? (async () => facts), emit: (x) => void results.push(x) } },
  );
}

function writeGlobal(h: GitHost, body: string): string {
  const path = `${h.root}/case.gitconfig`;
  h.write(path, `[user]\n\tname = T\n\temail = t@example.invalid\n${body}`);
  return path;
}

const outcomes = (results: readonly BackgroundResult[]): (string | null)[][] => results.filter((x) => x.outcome !== "running").map((x) => [x.outcome, x.reason ?? null]);

// ---- T015: schedule and run ----

caseTest(TASK, "T015: the first run comes one interval after activation and fetches the default remote with the background policy and argv", ["shell-double"], async () => {
  await gateCase("t027-run", {}, ({ h, clone, origin, results, fetches, frames, service }) => {
    expect(outcomes(results)).toEqual([["fetched", null]]);
    expect(results.at(-1)).toMatchObject({ outcome: "fetched", remote: "origin", changed: 1 });
    expect(revParse(h, clone, "refs/remotes/origin/main")).toBe(revParse(h, origin, "main"));
    expect(fetches).toEqual([BACKGROUND_ARGV]);
    expect(service.runner.calls.filter((x) => x.arguments.includes("fetch")).map((x) => x.environmentPolicy)).toEqual(["background"]);
    expect(frames.filter((f) => f.kind === "sync").map((f) => [f.action, f.background])).toEqual([["fetch", true]]);
  });
}, 120_000);

caseTest(TASK, "T015: off starts no process; a user Fetch end moves the next attempt", ["shell-double"], async () => {
  await gateCase(
    "t027-off",
    { settings: { enabled: false } },
    async ({ results, calls }) => {
      await Bun.sleep(200);
      expect([results, calls]).toEqual([[], 0]);
    },
    false,
  );
  const h = hostFor("t027-due");
  const { clone } = fixture(h, "repo");
  const clock = fakeClock();
  const results: BackgroundResult[] = [];
  await withSync(
    "t027-due",
    async (service) => {
      const r = await register(service, clone);
      service.background!.configure(ON);
      service.background!.setTarget(r.repositoryId);
      clock.advance(3 * MIN);
      // 001 contract: a fetch that moves refs ends `completed-with-effects`.
      expect(["succeeded", "completed-with-effects"]).toContain((await run(service, r, { action: "fetch" })).state);
      clock.advance(2 * MIN);
      await Bun.sleep(200);
      expect(results).toEqual([]);
      expect(service.background!.entry?.due).toBe(8 * MIN);
      clock.advance(3 * MIN);
      await until(() => results.some((x) => x.outcome !== "running"), "attempt after the user fetch", 60_000);
      expect(outcomes(results)).toEqual([["fetched", null]]);
      expect(results.at(-1)!.changed).toBe(0);
    },
    { background: { now: clock.now, setTimer: clock.setTimer, networkFacts: async () => FACTS, emit: (x) => void results.push(x) } },
  );
}, 120_000);

caseTest(TASK, "T015: All remotes fetches each remote of 003 Fetch all remotes, one review and one run each", ["shell-double"], async () => {
  await gateCase(
    "t027-all",
    {
      settings: { remotes: "all" },
      setup: (h, clone) => {
        gitRun(h, clone, ["remote", "add", "up", native(`${h.root}/repo-origin.git`)]);
        // git-config(1) `remote.<name>.followRemoteHEAD`: no `refs/remotes/up/HEAD` write, so `up` gives one porcelain line.
        gitRun(h, clone, ["config", "remote.up.followRemoteHEAD", "never"]);
        gitRun(h, clone, ["remote", "add", "skipped", native(`${h.root}/repo-origin.git`)]);
        gitRun(h, clone, ["config", "remote.skipped.skipFetchAll", "true"]);
      },
    },
    async ({ results, fetches }) => {
      // User decision 2026-12-14: one result event per attempt with the sum over all remotes.
      // `origin/main` moves (1) and `up/main` is new (1).
      expect(fetches.map((args) => args.at(-1))).toEqual(["origin", "up"]);
      expect(results.map((x) => [x.outcome, x.remote ?? null])).toEqual([
        ["running", "origin"],
        ["running", "up"],
        ["fetched", null],
      ]);
      expect(results.at(-1)!.changed).toBe(2);
    },
  );
}, 120_000);

caseTest(TASK, "decision 2026-12-14: with All remotes, a failed remote makes the one result a failure that lists each failed remote with its exit code and output",["shell-double"], async () => {
  await gateCase(
    "t027-all-failed",
    {
      settings: { remotes: "all" },
      setup: (h, clone) => {
        for (const name of ["bad1", "bad2"]) gitRun(h, clone, ["remote", "add", name, "http://127.0.0.1:1/none.git"]);
      },
    },
    async ({ results, service }) => {
      const runs = service.runner.calls.filter((x) => x.environmentPolicy === "background");
      const exits = new Map(runs.map((x) => [x.arguments.at(-1)!, x.exit?.exitCode ?? null]));
      const failed = runs.map((x) => x.arguments.at(-1)!).filter((name) => exits.get(name) !== 0);
      expect([...exits.keys()].sort()).toEqual(["bad1", "bad2", "origin"]);
      expect(failed.sort()).toEqual(["bad1", "bad2"]);
      const ends = results.filter((x) => x.outcome !== "running");
      expect(ends).toHaveLength(1);
      const end = ends[0]!;
      expect(end.outcome).toBe("failed");
      // G7 (user decision 2026-12-14): each failed remote in fetch order, with its Git exit code and output.
      const order = runs.map((x) => x.arguments.at(-1)!).filter((name) => name !== "origin");
      expect(end.failures!.map((f) => [f.remote, f.exitCode])).toEqual(order.map((name) => [name, exits.get(name)!]));
      for (const f of end.failures!) expect(f.output).not.toBe("");
      expect(end.failures![0] as object).toEqual({ remote: end.remote, exitCode: end.exitCode, output: end.output });
      expect(end.changed).toBeUndefined();
    },
  );
}, 120_000);

caseTest(TASK, `FR-026: the count covers every porcelain line, also above the ${SYNC_FETCH_LISTED_REFS} listed lines`, ["shell-double"], async () => {
  await gateCase(
    "t027-many-lines",
    {
      setup: (h) => {
        const origin = `${h.root}/repo-origin.git`;
        const base = revParse(h, origin, "refs/heads/main");
        const lines = Array.from({ length: SYNC_FETCH_LISTED_REFS + 1 }, (_, i) => `create refs/heads/n${String(i).padStart(4, "0")} ${base}\n`).join("");
        gitRun(h, origin, ["update-ref", "--stdin"], { input: Buffer.from(lines) });
      },
    },
    ({ results }) => {
      expect(outcomes(results)).toEqual([["fetched", null]]);
      // `origin/main` moves, and each new branch gives one `*` line.
      expect(results.at(-1)!.changed).toBe(SYNC_FETCH_LISTED_REFS + 2);
    },
  );
}, 120_000);

caseTest(TASK, "T015: All remotes shows the skip line of a remote whose URL skips", ["shell-double"], async () => {
  await gateCase(
    "t027-all-skip",
    { settings: { remotes: "all" }, setup: (h, clone) => gitRun(h, clone, ["remote", "add", "ftp", "ftp://127.0.0.1:1/r.git"]) },
    async ({ results, service }) => {
      await until(() => results.filter((x) => x.outcome !== "running").length === 2, "two remotes", 60_000);
      const lines = results.filter((x) => x.outcome !== "running").map((x) => [x.outcome, x.remote, x.reason ?? null]);
      expect(lines.sort((a, b) => String(a[1]).localeCompare(String(b[1])))).toEqual([
        ["skipped", "ftp", "scheme"],
        ["fetched", "origin", null],
      ]);
      expect(service.runner.calls.filter((x) => x.environmentPolicy === "background")).toHaveLength(1);
      // G8 (user decision 2026-12-14): the end event lists the skipped remote, so the fetched line does not hide it.
      expect(results.at(-1)).toMatchObject({ outcome: "fetched", remote: "origin", skipped: [{ remote: "ftp", reason: "scheme" }] });
      expect("value" in results.at(-1)!.skipped![0]!).toBe(false);
    },
  );
}, 120_000);

caseTest(TASK, "G8: when 2 remotes of All remotes skip, one end event follows the skip lines and lists both in fetch order", ["shell-double"], async () => {
  await gateCase(
    "t027-all-skipped",
    {
      settings: { remotes: "all" },
      setup: (h, clone) => {
        gitRun(h, clone, ["remote", "set-url", "origin", "ftp://127.0.0.1:1/o.git"]);
        gitRun(h, clone, ["remote", "add", "ftp", "ftp://127.0.0.1:1/r.git"]);
      },
    },
    async ({ results, fetches }) => {
      await until(() => results.length === 3, "two skip lines and the end event", 60_000);
      await Bun.sleep(200);
      const lines = results.slice(0, 2).map((x) => ({ remote: x.remote!, reason: x.reason! }));
      expect(results.slice(0, 2).map((x) => x.outcome)).toEqual(["skipped", "skipped"]);
      expect(lines.map((x) => x.remote).sort()).toEqual(["ftp", "origin"]);
      expect(results).toHaveLength(3);
      expect(results[2]).toMatchObject({ outcome: "skipped", ...lines[0], skipped: lines });
      expect(fetches).toEqual([]);
    },
  );
}, 120_000);

caseTest(TASK, "FR-007: a cross-instance BUSY shows no line and counts the next interval from its end", ["shell-double"], async () => {
  const clock = fakeClock();
  let busy = true;
  await gateCase(
    "t027-busy",
    { started: (frame) => (busy && frame.background === true ? Promise.resolve({ busy: true as const }) : undefined) },
    async ({ results, frames, service }) => {
      await until(() => frames.length === 1, "background started frame", 60_000);
      await until(() => service.background!.entry?.due === 10 * MIN, "next interval", 10_000);
      expect([results, service.background!.entry?.waitSlot]).toEqual([[], false]);
      busy = false;
      clock.advance(5 * MIN);
      await until(() => results.some((x) => x.outcome !== "running"), "attempt after the interval", 60_000);
      expect(results.map((x) => x.outcome)).toEqual(["running", "fetched"]);
    },
    false,
    clock,
  );
}, 120_000);

caseTest(TASK, "FR-026: a rejected update (`!`) makes Git exit 1, so the run fails and shows no count", ["shell-double"], async () => {
  await gateCase(
    "t027-rejected",
    {
      setup: (h, clone) => {
        gitRun(h, clone, ["config", "remote.origin.fetch", "refs/heads/*:refs/remotes/origin/*"]);
        const seed = `${h.root}/repo-seed`;
        // An unrelated history on `main`, so the non-forced refspec rejects the update.
        gitRun(h, seed, ["checkout", "-q", "--orphan", "other"]);
        gitRun(h, seed, ["commit", "-q", "--allow-empty", "-m", "unrelated"]);
        gitRun(h, seed, ["push", "-q", "-f", native(`${h.root}/repo-origin.git`), "other:main"]);
      },
    },
    ({ results }) => {
      expect(outcomes(results)).toEqual([["failed", null]]);
      expect(results.at(-1)!.changed).toBeUndefined();
      // 027 G4: the event carries Git's exit code.
      const end = results.at(-1)!;
      expect(end).toMatchObject({ remote: "origin", exitCode: 1 });
      expect(end.failures).toEqual([{ remote: "origin", exitCode: 1, output: end.output! }]);
    },
  );
}, 120_000);

// ---- T024 and T025: gate reasons ----

const noFetch = (reason: string, value?: string) => (ran: Ran) => {
  expect(outcomes(ran.results)).toEqual([["skipped", reason]]);
  if (value !== undefined) expect(ran.results.at(-1)!.value).toBe(value);
  expect(ran.fetches).toEqual([]);
};

caseTest(TASK, "`trust`: a program without approval skips without a prompt or a fetch", ["shell-double"], async () => {
  await gateCase("t027-trust", { setup: (h, clone) => gitRun(h, clone, ["config", "remote.origin.uploadpack", "git-upload-pack"]) }, noFetch("trust"));
}, 120_000);

caseTest(TASK, "`helper`: a path, arguments, a shell snippet, and a URL section skip; the redacted value names no token", ["shell-double"], async () => {
  await gateCase("t027-helper-path", { global: "[credential]\n\thelper = C:/tools/helper.exe --token=s3cr3t\n" }, (ran) => {
    noFetch("helper", "C:/tools/helper.exe")(ran);
    expect(JSON.stringify([ran.results, ran.service.log()])).not.toContain("s3cr3t");
  });
  await gateCase("t027-helper-shell", { setup: (h, clone) => gitRun(h, clone, ["config", "credential.helper", "!f() { echo password=s3cr3t; }; f"]) }, (ran) => {
    noFetch("helper", "<shell command>")(ran);
    expect(JSON.stringify([ran.results, ran.service.log()])).not.toContain("s3cr3t");
  });
  await gateCase("t027-helper-url", { global: '[credential "https://h.example"]\n\thelper = osxkeychain\n' }, noFetch("helper", "osxkeychain"));
}, 240_000);

caseTest(TASK, "default 2026-12-14: a `credential.helper` key without a value skips with `helper` and the event has no value", ["shell-double"], async () => {
  // git-config(1): a key without `=` is a boolean true. The listing gives it no value.
  await gateCase("t027-helper-novalue", { global: "[credential]\n\thelper\n" }, (ran) => {
    noFetch("helper")(ran);
    expect("value" in ran.results.at(-1)!).toBe(false);
  });
}, 120_000);

caseTest(TASK, "allowed helpers `manager`, `store`, and `cache` pass", ["shell-double"], async () => {
  await gateCase("t027-helper-ok", { global: "[credential]\n\thelper = manager\n\thelper = store\n\thelper = cache\n\thelper =\n" }, ({ results, fetches }) => {
    expect(outcomes(results)).toEqual([["fetched", null]]);
    expect(fetches).toHaveLength(1);
  });
}, 120_000);

caseTest(TASK, "`remote-helper`, `scheme`, `ssh-program`, `putty`, and `git-proxy` skip the remote before any transport", ["shell-double"], async () => {
  await gateCase("t027-vcs", { approve: true, setup: (h, clone) => gitRun(h, clone, ["config", "remote.origin.vcs", "foo"]) }, noFetch("remote-helper"));
  await gateCase("t027-transport", { approve: true, setup: (h, clone) => gitRun(h, clone, ["remote", "set-url", "origin", "foo::bar"]) }, noFetch("remote-helper"));
  await gateCase("t027-scheme", { setup: (h, clone) => gitRun(h, clone, ["remote", "set-url", "origin", "ftp://127.0.0.1:1/r.git"]) }, noFetch("scheme"));
  const ssh = (h: GitHost, clone: string) => gitRun(h, clone, ["remote", "set-url", "origin", "ssh://127.0.0.1:1/r.git"]);
  await gateCase("t027-sshcommand", { global: "[core]\n\tsshCommand = ssh -i k\n", setup: ssh }, noFetch("ssh-program"));
  await gateCase("t027-git-ssh", { env: { GIT_SSH: "C:/tools/plink.exe" }, setup: (h, clone) => gitRun(h, clone, ["remote", "set-url", "origin", "localhost:r.git"]) }, noFetch("ssh-program"));
  await gateCase("t027-git-ssh-command", { env: { GIT_SSH_COMMAND: "ssh -v" }, setup: ssh }, noFetch("ssh-program"));
  await gateCase("t027-putty", { settings: { sshClient: "plink" }, setup: ssh }, noFetch("putty"));
  await gateCase("t027-git-proxy", { global: "[core]\n\tgitProxy = proxy-program\n", setup: (h, clone) => gitRun(h, clone, ["remote", "set-url", "origin", "git://127.0.0.1:1/r.git"]) }, noFetch("git-proxy"));
}, 600_000);

// ---- T035: pauses ----

caseTest(TASK, "T035: a pause starts no Git process; `hidden` shows no line and runs on `windowShown`", ["shell-double"], async () => {
  await gateCase("t027-metered", { facts: { ...FACTS, costType: "fixed" } }, ({ results, calls }) => {
    expect(outcomes(results)).toEqual([["paused", "metered"]]);
    expect(calls).toBe(0);
  });
  await gateCase("t027-offline", { facts: { ...FACTS, profile: false } }, ({ results, calls }) => {
    expect([outcomes(results), calls]).toEqual([[["paused", "offline"]], 0]);
  });
  const h = hostFor("t027-hidden");
  const { clone } = fixture(h, "repo");
  const clock = fakeClock();
  const results: BackgroundResult[] = [];
  let facts: NetworkFacts = { ...FACTS, minimized: true };
  await withSync(
    "t027-hidden",
    async (service) => {
      const r = await register(service, clone);
      service.background!.configure(ON);
      service.background!.setTarget(r.repositoryId);
      clock.advance(5 * MIN);
      await until(() => service.background!.entry?.waitVisible === true, "hidden wait", 10_000);
      expect(results).toEqual([]);
      facts = FACTS;
      service.background!.windowShown();
      await until(() => results.some((x) => x.outcome !== "running"), "run after restore", 60_000);
      expect(outcomes(results)).toEqual([["fetched", null]]);
      expect(refMap(h, clone, ["refs/remotes"])).toMatchObject({ "refs/remotes/origin/main": expect.any(String) });
    },
    { background: { now: clock.now, setTimer: clock.setTimer, networkFacts: async () => facts, emit: (x) => void results.push(x) } },
  );
}, 240_000);

caseTest(TASK, "T035: a `windowShown` during the facts read of a `hidden` attempt runs the entry at once", ["shell-double"], async () => {
  const h = hostFor("t027-shown-during");
  const { clone } = fixture(h, "repo");
  const clock = fakeClock();
  const results: BackgroundResult[] = [];
  let service: Service | undefined;
  let reads = 0;
  const networkFacts = async (): Promise<NetworkFacts> => {
    reads++;
    if (reads > 1) return FACTS;
    // The shell restores the window while the first read waits for its reply.
    service!.background!.windowShown();
    return { ...FACTS, minimized: true };
  };
  await withSync(
    "t027-shown-during",
    async (s) => {
      service = s;
      const r = await register(s, clone);
      s.background!.configure(ON);
      s.background!.setTarget(r.repositoryId);
      clock.advance(5 * MIN);
      await until(() => results.some((x) => x.outcome !== "running"), "run after the restore", 60_000);
      expect([reads, outcomes(results), s.background!.entry?.waitVisible]).toEqual([2, [["fetched", null]], false]);
    },
    { background: { now: clock.now, setTimer: clock.setTimer, networkFacts, emit: (x) => void results.push(x) } },
  );
}, 120_000);

// ---- T052: command log (FR-027, plan.md D4) ----

caseTest("T052", "FR-027: each background Git process gives a command record with policy `background` and no credential", ["shell-double"], async () => {
  const SECRET = "s3cr3t-pw";
  await gateCase(
    "t052-command-log",
    { setup: (h, clone) => gitRun(h, clone, ["remote", "set-url", "origin", `http://user:${SECRET}@127.0.0.1:1/none.git`]) },
    async ({ results, service }) => {
      expect(outcomes(results)).toEqual([["failed", null]]);
      const log = await service.request<{ records: { arguments: string[]; policy: string }[] }>("readCommandLog", { after: 0 });
      expect(log.state).toBe("succeeded");
      const records = log.result!.records;
      expect(records.filter((x) => x.policy === "background").map((x) => x.arguments)).toEqual([BACKGROUND_ARGV]);
      expect(JSON.stringify([records, results])).not.toContain(SECRET);
    },
  );
}, 120_000);

// ---- T019: `setBackgroundTarget` (contract Δ1) ----

caseTest("T019", "`setBackgroundTarget` names the schedule entry; an unknown ID gives UNKNOWN_TARGET; `null` ends the entry", ["shell-double"], async () => {
  const h = hostFor("t019-target");
  const { clone } = fixture(h, "repo");
  const clock = fakeClock();
  await withSync(
    "t019-target",
    async (service) => {
      const r = await register(service, clone);
      service.background!.configure(ON);
      const named = await service.request("setBackgroundTarget", { repositoryId: r.repositoryId });
      expect([named.state, named.result]).toEqual(["succeeded", undefined]);
      expect(service.background!.entry?.repositoryId).toBe(r.repositoryId);
      const unknown = await service.request("setBackgroundTarget", { repositoryId: crypto.randomUUID() });
      expect([unknown.state, unknown.code]).toEqual(["rejected", "UNKNOWN_TARGET"]);
      expect(service.background!.entry?.repositoryId).toBe(r.repositoryId);
      expect((await service.request("setBackgroundTarget", { repositoryId: null })).state).toBe("succeeded");
      expect(service.background!.entry).toBeNull();
      expect(service.runner.calls.filter((x) => x.arguments.includes("fetch"))).toEqual([]);
    },
    { background: { now: clock.now, setTimer: clock.setTimer, networkFacts: async () => FACTS, emit: () => {} } },
  );
  // Without the background seams, no schedule exists, so the service reports no false success.
  await withSync("t019-no-schedule", async (service) => {
    const r = await register(service, clone);
    const refused = await service.request("setBackgroundTarget", { repositoryId: r.repositoryId });
    expect([refused.state, refused.code]).toEqual(["rejected", "SERVICE_UNAVAILABLE"]);
  });
}, 120_000);

// ---- T031: the `signal` frame (contract Δ3) ----

const encoder = new TextEncoder();
const HANDSHAKE = {
  kind: "handshake",
  handshake: {
    version: 1,
    restarted: false,
    platformScope: "other",
    osBuild: 26200,
    webView2Version: "140.0.0.0",
    buildIdentity: { version: "0.1.0", commit: "0".repeat(40), channel: "local" },
    markers: [],
    unloadedMarkers: 0,
    damagedMarkers: [],
    trustRecords: [],
  },
};

// A session with no Git runner. Only the handshake reply and the refusals write frames.
function signalSession(background?: SessionOptions["background"]) {
  const frames: Frame[] = [];
  const session = createSession({
    writer: { write: (frame) => void frames.push(frame as Frame), flush: async () => {} },
    runner: { receive: () => false, closeJob: () => {} } as unknown as SessionOptions["runner"],
    fail: () => {},
    ...(background === undefined ? {} : { background }),
  });
  const send = (frame: unknown) => session.receive({ type: "frame", body: encoder.encode(JSON.stringify(frame)) });
  send(HANDSHAKE);
  frames.length = 0;
  return { session, frames, send };
}

const SETTINGS = { type: "backgroundSettings", enabled: true, minutes: 5, remotes: "default", sshClient: "git" };

test("T031: a valid `backgroundSettings` signal configures the schedule and gets no reply", () => {
  const clock = fakeClock();
  const { session, frames, send } = signalSession({ now: clock.now, setTimer: clock.setTimer, networkFacts: async () => FACTS, emit: () => {} });
  session.background!.setTarget(crypto.randomUUID());
  expect(session.background!.entry).toBeNull();
  send({ kind: "signal", signal: SETTINGS });
  expect(session.background!.entry?.due).toBe(5 * MIN);
  send({ kind: "signal", signal: { ...SETTINGS, minutes: 10 } });
  expect(session.background!.entry?.due).toBe(10 * MIN);
  send({ kind: "signal", signal: { ...SETTINGS, enabled: false } });
  expect(session.background!.entry).toBeNull();
  expect(frames).toEqual([]);
});

test("T031: valid `windowShown` and `yield` signals get no reply, also without a schedule", () => {
  for (const background of [undefined, { now: () => 0, setTimer: () => () => {}, networkFacts: async () => FACTS, emit: () => {} }]) {
    const { frames, send } = signalSession(background);
    send({ kind: "signal", signal: { type: "windowShown" } });
    send({ kind: "signal", signal: { type: "yield", operationId: crypto.randomUUID() } });
    send({ kind: "signal", signal: SETTINGS });
    expect(frames).toEqual([]);
  }
});

test("T031: a signal outside the schema gives INVALID_REQUEST and changes no state", () => {
  const clock = fakeClock();
  const { session, frames, send } = signalSession({ now: clock.now, setTimer: clock.setTimer, networkFacts: async () => FACTS, emit: () => {} });
  send({ kind: "signal", signal: SETTINGS });
  session.background!.setTarget(crypto.randomUUID());
  const before = session.background!.entry;
  const invalid = [
    { kind: "signal" },
    { kind: "signal", signal: null },
    { kind: "signal", signal: { type: "pause" } },
    { kind: "signal", signal: { type: "windowShown", callId: crypto.randomUUID() } },
    { kind: "signal", signal: { type: "yield" } },
    { kind: "signal", signal: { type: "yield", operationId: "op" } },
    { kind: "signal", signal: { ...SETTINGS, enabled: false, minutes: 4 } },
    { kind: "signal", signal: { ...SETTINGS, enabled: false, minutes: 1_441 } },
    { kind: "signal", signal: { ...SETTINGS, enabled: false, remotes: "some" } },
    { kind: "signal", signal: { ...SETTINGS, enabled: false, sshClient: "putty" } },
    { kind: "signal", signal: { ...SETTINGS, enabled: false, extra: 1 } },
    { kind: "signal", signal: { ...SETTINGS, enabled: false }, callId: crypto.randomUUID() },
  ];
  for (const frame of invalid) send(frame);
  expect(frames).toEqual(invalid.map(() => ({ kind: "public", response: { requestId: null, state: "rejected", code: "INVALID_REQUEST" } })));
  expect(session.background!.entry).toEqual(before);
});

// ---- Plan step 5: `networkFacts` (contract Δ3, data-model §5) ----

test("plan D5: the native runner sends `networkFacts` with only `callId` and returns the reply facts", async () => {
  const sent: Frame[] = [];
  const runner = createNativeRunner({ write: (frame: Frame) => void sent.push(frame), flush: async () => {} } as unknown as Parameters<typeof createNativeRunner>[0]);
  const reply = (body: object) => {
    const callId = (sent.at(-1)!.process as { callId: string }).callId;
    expect(runner.receive({ kind: "process", process: { type: "networkFacts", callId, ...body } })).toBe(true);
  };
  const facts = runner.networkFacts();
  expect(Object.keys(sent[0]!.process as object).sort()).toEqual(["callId", "type"]);
  reply(FACTS);
  expect(await facts).toEqual(FACTS);
  const unsupported = runner.networkFacts();
  reply({ unsupported: true });
  expect(await unsupported).toEqual({ unsupported: true });
  const failed = runner.networkFacts();
  reply({ failed: true });
  expect(await failed).toEqual({ failed: true });
  const refused = runner.networkFacts();
  const callId = (sent.at(-1)!.process as { callId: string }).callId;
  runner.receive({ kind: "process", process: { type: "refused", callId, code: "INVALID_REQUEST" } });
  expect(await refused.catch((error: unknown) => error)).toBeInstanceOf(RunnerRefusal);
});

caseTest("T038", "data-model §5: a refused `networkFacts` call gives the pause `cost-unknown` and starts no Git process", ["shell-double"], async () => {
  await gateCase("t038-refused", { networkFacts: () => Promise.reject(new RunnerRefusal("INVALID_REQUEST")) }, ({ results, calls }) => {
    expect([outcomes(results), calls]).toEqual([[["paused", "cost-unknown"]], 0]);
  });
}, 120_000);
