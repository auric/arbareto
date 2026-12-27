// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T015, T019, T024, T025, T029 (stale review), T031, and T035 (service parts): the schedule, the gate, and the pause rules with an injected clock, injected
// network facts, and real disposable repositories with local remotes. No case contacts a network: ssh, git, and ftp URLs name port 1 of
// 127.0.0.1, and the gate skips them before any transport starts. Each case asserts its typed reason and the started `fetch` processes.

import { expect, test } from "bun:test";
import { SYNC_FETCH_LISTED_REFS } from "../../src/contracts/limits";
import { isWindows } from "../../src/contracts/native-path";
import { RunnerRefusal, type MutationStarted, type StartedReply } from "../../src/git-service/git-runner";
import type { BackgroundResult, BackgroundSettings, NetworkFacts } from "../../src/git-service/background-fetch";
import { backgroundLine } from "../../src/frontend/status/BackgroundFetchStatus";
import { createNativeRunner } from "../../src/git-service/native-runner";
import { createSession, type SessionOptions } from "../../src/git-service/session";
import type { Frame } from "../../src/git-service/transport";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { gitRun, nativeEnv, refMap, revParse, type GitHost } from "./remote-fixtures";
import { caseTest, type Service } from "./service-harness";
import { hostFor, native, register, reviewed, run, sync, until, withSync } from "./sync-harness";

printOrigin("../../src/git-service/background-fetch.ts", import.meta.dir);
printOrigin("../../src/git-service/session.ts", import.meta.dir);
printOrigin("../../src/git-service/sync.ts", import.meta.dir);
printOrigin("../../src/git-service/native-runner.ts", import.meta.dir);
printOrigin("../../src/frontend/status/BackgroundFetchStatus.tsx", import.meta.dir);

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
  // Runs after the registration and the approval, before the setting turns on.
  before?: (service: Service) => void;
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
  // The trust prompt requests (`confirmRun`) after the registration and the approval.
  prompts: number;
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
      let prompts = 0;
      service.runner.inject.confirmRun = async () => (prompts++, "declined");
      c.before?.(service);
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
        prompts,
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
      const failed = runs.map((x) => x.arguments.at(-1)!).filter((name) => (exits.get(name) ?? 0) > 0);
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

// Control mutation: `done` in place of `silent` after a BUSY in `fetchEach`.
caseTest(TASK, "FR-007: a user action that takes the slot during the gate read makes the attempt wait for the slot, not for the next interval", ["shell-double"], async () => {
  const h = hostFor("t027-gate-slot");
  const { clone } = fixture(h, "repo");
  const clock = fakeClock();
  const results: BackgroundResult[] = [];
  const user = Promise.withResolvers<StartedReply>();
  await withSync(
    "t027-gate-slot",
    async (service) => {
      const r = await register(service, clone);
      const review = await reviewed(service, r, { action: "fetch" });
      let asked: ReturnType<typeof sync> | null = null;
      // The first read of the gate starts the user Fetch. The attempt checked the slot before that read.
      service.runner.inject.stdout = () => {
        asked ??= sync(service, r, review.syncReviewToken);
        return undefined;
      };
      service.background!.configure(ON);
      service.background!.setTarget(r.repositoryId);
      clock.advance(5 * MIN);
      await until(() => service.background!.entry?.waitSlot === true, "wait for the slot", 60_000);
      expect(results).toEqual([]);
      // A refused user Fetch frees the slot and counts as no fetch end. The clock stays.
      user.resolve({ busy: true });
      expect((await asked!).code).toBe("BUSY");
      await until(() => results.some((x) => x.outcome !== "running"), "attempt after the slot", 60_000);
      expect(outcomes(results)).toEqual([["fetched", null]]);
    },
    {
      onStarted: (frame) => (frame.background ? undefined : user.promise),
      background: { now: clock.now, setTimer: clock.setTimer, networkFacts: async () => FACTS, emit: (x) => void results.push(x) },
    },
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

caseTest(TASK, "data-model §2: after a pause or a skip, the next attempt comes one interval later and runs", ["shell-double"], async () => {
  const clock = fakeClock();
  let facts: NetworkFacts = { ...FACTS, costType: "variable" };
  await gateCase(
    "t015-after-pause",
    { networkFacts: async () => facts },
    async ({ results, calls, service }) => {
      expect([outcomes(results), calls]).toEqual([[["paused", "metered"]], 0]);
      await until(() => service.background!.entry?.due === 10 * MIN, "next interval after the pause", 10_000);
      expect(service.background!.entry).toMatchObject({ waitSlot: false, waitVisible: false });
      facts = FACTS;
      clock.advance(5 * MIN);
      await until(() => outcomes(results).length === 2, "attempt after the pause", 60_000);
      expect(outcomes(results)).toEqual([["paused", "metered"], ["fetched", null]]);
    },
    true,
    clock,
  );
  const skipClock = fakeClock();
  await gateCase(
    "t015-after-skip",
    { setup: (h, clone) => gitRun(h, clone, ["config", "remote.origin.uploadpack", "git-upload-pack"]) },
    async ({ results, fetches, service }) => {
      expect([outcomes(results), fetches]).toEqual([[["skipped", "trust"]], []]);
      await until(() => service.background!.entry?.due === 10 * MIN, "next interval after the skip", 10_000);
      service.runner.inject.confirmRun = "approved";
      expect((await service.approveTrust(service.background!.entry!.repositoryId, "fetch")).state).toBe("succeeded");
      skipClock.advance(5 * MIN);
      await until(() => outcomes(results).length === 2, "attempt after the skip", 60_000);
      expect(outcomes(results)).toEqual([["skipped", "trust"], ["fetched", null]]);
    },
    true,
    skipClock,
  );
}, 240_000);

caseTest(TASK, "plan.md D2 (decision 2026-12-14): the end of a 022 prune-check leaves `due` unchanged", ["shell-double"], async () => {
  const h = hostFor("t015-prune-check");
  const { clone } = fixture(h, "repo");
  const clock = fakeClock();
  const results: BackgroundResult[] = [];
  await withSync(
    "t015-prune-check",
    async (service) => {
      const r = await register(service, clone);
      service.background!.configure(ON);
      service.background!.setTarget(r.repositoryId);
      clock.advance(3 * MIN);
      const checked = await sync(service, r, (await reviewed(service, r, { action: "prune-check", remote: "origin" })).syncReviewToken);
      expect(checked.state).not.toBe("failed");
      expect(service.runner.calls.some((c) => c.arguments.includes("--dry-run"))).toBe(true);
      expect([service.background!.entry?.due, results]).toEqual([5 * MIN, []]);
    },
    { background: { now: clock.now, setTimer: clock.setTimer, networkFacts: async () => FACTS, emit: (x) => void results.push(x) } },
  );
}, 120_000);

// ---- T024 and T025: gate reasons ----

const noFetch = (reason: string, value?: string) => (ran: Ran) => {
  expect(outcomes(ran.results)).toEqual([["skipped", reason]]);
  if (value !== undefined) expect(ran.results.at(-1)!.value).toBe(value);
  expect([ran.fetches, ran.prompts]).toEqual([[], 0]);
};

caseTest(TASK, "`trust`: a program without approval skips without a prompt or a fetch", ["shell-double"], async () => {
  await gateCase("t027-trust", { setup: (h, clone) => gitRun(h, clone, ["config", "remote.origin.uploadpack", "git-upload-pack"]) }, noFetch("trust"));
  await gateCase("t453-include", { setup: (h, clone) => gitRun(h, clone, ["config", "includeIf.onbranch:never.path", "missing.gitconfig"]) }, noFetch("trust"));
}, 120_000);

// 003 contract Δ3 `sync` step 2: with `approvalRequired.sync`, a changed fingerprint after the review gives TRUST_CHANGED.
caseTest(TASK, "`trust`: an approved program that changes before the run skips with `trust` without a prompt or a fetch", ["shell-double"], async () => {
  let changed = false;
  let repo: { h: GitHost; clone: string } | undefined;
  await gateCase(
    "t024-trust-changed",
    {
      approve: true,
      setup: (h, clone) => {
        repo = { h, clone };
        gitRun(h, clone, ["config", "remote.origin.uploadpack", "git-upload-pack"]);
      },
      started: (frame) => {
        if (frame.background !== true || changed) return undefined;
        changed = true;
        gitRun(repo!.h, repo!.clone, ["config", "remote.origin.uploadpack", "git-upload-pack --strict"]);
        return undefined;
      },
    },
    (ran) => {
      expect(changed).toBe(true);
      noFetch("trust")(ran);
    },
  );
}, 120_000);

caseTest(TASK, "`review`: a failed gate read skips with `review` without a prompt or a fetch", ["shell-double"], async () => {
  await gateCase(
    "t024-review",
    { before: (service) => void (service.runner.inject.exit = (call) => (call.arguments.includes("--get-url") ? 1 : undefined)) },
    noFetch("review"),
  );
}, 120_000);

// Data-model §2 binding: a changed HEAD after the review gives STALE_REVIEW. The schedule takes a new review at each attempt.
caseTest("T029", "a repository change between the background review and its run gives `review` and no write; the next attempt fetches", ["shell-double"], async () => {
  const clock = fakeClock();
  let committed = false;
  let repo: { h: GitHost; clone: string } | undefined;
  let before: Record<string, string> = {};
  await gateCase(
    "t029-stale-review",
    {
      setup: (h, clone) => {
        repo = { h, clone };
        before = refMap(h, clone, ["refs/remotes"]);
      },
      started: (frame) => {
        if (frame.background !== true || committed) return undefined;
        committed = true;
        gitRun(repo!.h, repo!.clone, ["commit", "-q", "--allow-empty", "-m", "after the review"]);
        return undefined;
      },
    },
    async ({ h, clone, results, fetches, service }) => {
      expect([committed, outcomes(results), fetches]).toEqual([true, [["skipped", "review"]], []]);
      await until(() => service.background!.entry?.due === 10 * MIN, "next interval", 10_000);
      expect(refMap(h, clone, ["refs/remotes"])).toEqual(before);
      clock.advance(5 * MIN);
      await until(() => outcomes(results).length === 2, "next attempt", 60_000);
      expect(outcomes(results)).toEqual([["skipped", "review"], ["fetched", null]]);
    },
    true,
    clock,
  );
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
  // XCU 2.2.1: the backslash quotes the space, so the program word is the full path.
  await gateCase("t027-helper-escaped-space", { setup: (h, clone) => gitRun(h, clone, ["config", "credential.helper", "C:/Program\\ Files/Git/mingw64/bin/git-credential-manager.exe"]) }, noFetch("helper", "C:/Program Files/Git/mingw64/bin/git-credential-manager.exe"));
}, 320_000);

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

// Control mutation: give `connectionKey` in `trust.ts` the value false. The first control below shows that this fixture reaches the server with the stored password.
caseTest(TASK, "`trust`: a connection setting of the repository sends no stored password in the background before the approval, and it runs after it", ["shell-double"], async () => {
  const seen: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      seen.push(request.headers.get("authorization") ?? "none");
      return new Response("", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="other"' } });
    },
  });
  try {
    const at = `stored.invalid:${server.port}`;
    // The user has a stored password for `stored.invalid`. No name server knows that host.
    const home = `${hostFor("t027-connection-home").root}/home`;
    const stored = (name: string, scope: "local" | "global", key: string, value: string, body: (ran: Ran) => void, approve = false) =>
      gateCase(
        name,
        {
          approve,
          env: { HOME: native(home), USERPROFILE: native(home), XDG_CONFIG_HOME: native(`${home}/.config`) },
          global: `[credential]\n\thelper = store\n${scope === "global" ? `[http]\n\t${key.slice("http.".length)} = ${value}\n` : ""}`,
          setup: (h, clone) => {
            h.write(`${home}/.git-credentials`, `http://fake:FAKE@${at.replace(":", "%3a")}\n`);
            gitRun(h, clone, ["remote", "set-url", "origin", `http://${at}/x.git`]);
            if (scope === "local") gitRun(h, clone, ["config", key, value]);
          },
        },
        body,
      );
    const resolve = `${at}:127.0.0.1`;
    const proxy = `http://127.0.0.1:${server.port}`;
    await stored("t027-connection-user", "global", "http.curloptResolve", resolve, ({ fetches }) => expect(fetches).toHaveLength(1));
    expect(seen).toContain(`Basic ${btoa("fake:FAKE")}`);
    seen.length = 0;
    await stored("t027-connection-resolve", "local", "http.curloptResolve", resolve, noFetch("trust"));
    await stored("t027-connection-proxy", "local", "http.proxy", proxy, noFetch("trust"));
    await stored("t027-connection-url", "local", `http.http://${at}/.proxy`, proxy, noFetch("trust"));
    await stored("t027-connection-remote", "local", "remote.origin.proxy", proxy, noFetch("trust"));
    // builtin/fetch.c: the group replaces `origin`. The user approved nothing here.
    await stored("t027-connection-group", "local", "remotes.origin", "other more", noFetch("trust"));
    expect(seen).toEqual([]);
    const fetched = ({ fetches }: Ran) => expect(fetches).toHaveLength(1);
    await stored("t027-connection-approved", "local", "remote.origin.proxy", proxy, fetched, true);
    expect(seen).toContain(`Basic ${btoa("fake:FAKE")}`);
    // git-config(1) `http.postBuffer` changes no destination, so it needs no approval.
    await stored("t027-connection-buffer", "local", "http.postBuffer", "1048576", fetched);
  } finally {
    server.stop(true);
  }
  // Port 445 of the loopback address answers on Windows, so the URL is the only fact here.
  if (isWindows) await gateCase("t027-connection-unc", { setup: (h, clone) => gitRun(h, clone, ["remote", "set-url", "origin", "file://127.0.0.1/none/r.git"]) }, noFetch("trust"));
  // remote.c reads the legacy file, because the configuration holds no URL.
  const legacy = (h: GitHost, clone: string) => {
    gitRun(h, clone, ["config", "--unset", "remote.origin.url"]);
    h.write(`${clone}/.git/remotes/origin`, "URL: //127.0.0.1/none/r.git\nPull: refs/heads/main\n");
  };
  await gateCase("t027-connection-legacy", { setup: legacy }, noFetch("trust"));
  if (isWindows) {
    // The `insteadOf` entry of the user names the host, so no repository setting asks. Control mutation: remove `namesHost` from `remoteSkip`.
    const mirror = { global: '[url "//127.0.0.1/none/"]\n\tinsteadOf = https://mirror.invalid/\n', setup: (h: GitHost, clone: string) => gitRun(h, clone, ["remote", "set-url", "origin", "https://mirror.invalid/r.git"]) };
    await gateCase("t027-connection-user-path", mirror, noFetch("connection"));
    // An approval, for the URL or for another reason, changes nothing. The control mutation above covers these cases too.
    const to = (url: string) => (h: GitHost, clone: string) => gitRun(h, clone, ["remote", "set-url", "origin", url]);
    const hooked = (h: GitHost, clone: string) => (mirror.setup(h, clone), h.write(`${clone}/.git/hooks/reference-transaction`, "#!/bin/sh\nexit 0\n"));
    await gateCase("t027-connection-path-approved", { setup: legacy, approve: true }, noFetch("connection"));
    await gateCase("t027-connection-url-approved", { setup: to("//127.0.0.1/none/r.git"), approve: true }, noFetch("connection"));
    await gateCase("t027-connection-hook-approved", { ...mirror, setup: hooked, approve: true }, noFetch("connection"));
    // An NT path. Control mutation: `namesHost` accepts each path with one leading slash.
    await gateCase("t027-connection-nt", { setup: to("\\??\\UNC\\127.0.0.1\\none\\r.git") }, noFetch("trust"));
    await gateCase("t027-connection-nt-approved", { setup: to("/??/UNC/127.0.0.1/none/r.git"), approve: true }, noFetch("connection"));
  }
  // builtin/fetch.c: the group with the name of the remote replaces it, so its members are the servers. Control mutation: remove the group rule from `remoteSkip`.
  const group = { setup: (h: GitHost, clone: string) => gitRun(h, clone, ["config", "remotes.origin", "//127.0.0.1/none/a //127.0.0.1/none/b"]) };
  await gateCase("t027-group", group, noFetch("trust"));
  await gateCase("t027-group-approved", { ...group, approve: true }, noFetch("review"));
  await gateCase("t027-group-user", { global: "[remotes]\n\torigin = other more\n" }, noFetch("review"));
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

caseTest(TASK, "T035: each data-model §5 fact gives its §3 pause through the service, with no Git process; `hidden` sends no event", ["shell-double"], async () => {
  const h = hostFor("t035-pauses");
  const { clone } = fixture(h, "repo");
  const clock = fakeClock();
  const results: BackgroundResult[] = [];
  const rows: [NetworkFacts, string][] = [
    [{ ...FACTS, costType: "unknown" }, "cost-unknown"],
    [{ failed: true }, "cost-unknown"],
    [{ ...FACTS, costType: "variable" }, "metered"],
    [{ ...FACTS, roaming: true }, "metered"],
    [{ ...FACTS, overDataLimit: true }, "metered"],
    [{ ...FACTS, backgroundRestricted: true }, "metered"],
    [{ unsupported: true }, "unsupported"],
  ];
  let facts: NetworkFacts = FACTS;
  await withSync(
    "t035-pauses",
    async (service) => {
      const r = await register(service, clone);
      const from = service.runner.calls.length;
      service.background!.configure(ON);
      service.background!.setTarget(r.repositoryId);
      for (const [i, [next]] of rows.entries()) {
        facts = next;
        clock.advance(5 * MIN);
        await until(() => results.length === i + 1 && service.background!.entry?.due === (i + 2) * 5 * MIN, `pause ${i}`, 10_000);
      }
      expect(outcomes(results)).toEqual(rows.map(([, reason]) => ["paused", reason]));
      facts = { ...FACTS, visible: false };
      clock.advance(5 * MIN);
      await until(() => service.background!.entry?.waitVisible === true, "hidden wait", 10_000);
      expect([results.length, service.runner.calls.length - from]).toEqual([rows.length, 0]);
    },
    { background: { now: clock.now, setTimer: clock.setTimer, networkFacts: async () => facts, emit: (x) => void results.push(x) } },
  );
}, 120_000);

// ---- T025: redaction (FR-012, FR-027, 001 contract §7) ----

caseTest("T025", "a helper token reaches neither the event, its status line, the service log, nor the command log", ["shell-double"], async () => {
  const SECRET = "s3cr3t-t025";
  const rows: [string, string, string][] = [
    ["t025-arguments", `[credential]\n\thelper = C:/tools/helper.exe --token=${SECRET}\n`, "C:/tools/helper.exe"],
    ["t025-user-info", `[credential]\n\thelper = https://user:${SECRET}@h.example/helper\n`, "https://<redacted>@h.example/helper"],
    ["t025-shell", `[credential]\n\thelper = "!f() { echo password=${SECRET}; }; f"\n`, "<shell command>"],
    ["t025-section", `[credential "https://user:${SECRET}@h.example"]\n\thelper = osxkeychain\n`, "osxkeychain"],
  ];
  for (const [name, global, value] of rows) {
    await gateCase(name, { global }, async (ran) => {
      noFetch("helper", value)(ran);
      const event = ran.results.at(-1)!;
      expect(backgroundLine(event)?.text).toBe(`Background fetch skipped. The credential helper ${value} can open a sign-in window.`);
      const log = await ran.service.request<{ records: unknown[] }>("readCommandLog", { after: 0 });
      expect(log.state).toBe("succeeded");
      expect(log.result!.records.length).toBeGreaterThan(0);
      expect(JSON.stringify([ran.results, ran.service.log(), log.result])).not.toContain(SECRET);
    });
  }
}, 480_000);

// ---- T062: the time of the network facts request (plan.md "Budgets") ----

caseTest("T062", "readCommandLog gives the start and the time of the last network facts request, and none of its facts; a clear removes them", ["shell-double"], async () => {
  const seen = { from: 0, to: 0, spent: 0 };
  const networkFacts = async () => {
    [seen.from, seen.spent] = [Date.now(), performance.now()];
    await Bun.sleep(80);
    [seen.to, seen.spent] = [Date.now(), performance.now() - seen.spent];
    return FACTS;
  };
  await gateCase("t062-facts-time", { networkFacts }, async ({ service }) => {
    const read = async () => (await service.request<{ networkFacts?: { startedAt: number; durationMs: number } }>("readCommandLog", { after: 0 })).result!.networkFacts;
    const time = (await read())!;
    expect(Object.keys(time).sort()).toEqual(["durationMs", "startedAt"]);
    // The packaged case compares this time with the 50 ms budget, so a slow request must show.
    expect(time.durationMs).toBeGreaterThan(50);
    expect(time.durationMs).toBeGreaterThanOrEqual(Math.round(seen.spent));
    expect(time.startedAt).toBeLessThanOrEqual(seen.from);
    expect(time.startedAt + time.durationMs).toBeGreaterThanOrEqual(seen.to - 1);
    expect((await service.request("clearCommandLog", {})).state).toBe("succeeded");
    expect(await read()).toBeUndefined();
  });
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
