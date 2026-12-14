// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T029: the same-instance yield of plan.md D5 and FR-018 to FR-020.
// Part 1 drives `exclusion.ts` with a shell double. Part 2 runs a real background fetch against a slow local remote.

import { describe, expect, test } from "bun:test";
import { createExclusion, CROSS_INSTANCE_REMEDY, CROSS_INSTANCE_YIELD_TEXT, YIELD_TIMEOUT_TEXT, type MutationEntry } from "../../src/git-service/exclusion";
import type { MutationStarted } from "../../src/git-service/git-runner";
import type { BackgroundResult, NetworkFacts } from "../../src/git-service/background-fetch";
import type { ObserveContext } from "../../src/git-service/hunk-publish";
import { createSessionLog } from "../../src/git-service/log";
import { createOperationRegistry } from "../../src/git-service/operations";
import { runMarked } from "../../src/git-service/sync";
import type { Response } from "../../src/contracts/envelope";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { gitOut, gitRun, refMap, type GitHost } from "./remote-fixtures";
import { caseTest, type RegistrationResult, type Service } from "./service-harness";
import { gitExe, hostFor, native, register, reviewed, sendSync, until, withSync } from "./sync-harness";

printOrigin("../../src/git-service/exclusion.ts", import.meta.dir);
printOrigin("../../src/git-service/background-fetch.ts", import.meta.dir);
printOrigin("../../src/git-service/session.ts", import.meta.dir);
printOrigin("../../src/git-service/operations.ts", import.meta.dir);

useFixtureRoot();

const TASK = "T029";
const COMMON = { volumeSerial: "0".repeat(15) + "1", fileId: "0".repeat(31) + "1" };
const MARKER = "m".repeat(8) + "-0000-4000-8000-000000000000";

function shell() {
  const frames: MutationStarted[] = [];
  return {
    frames,
    runner: {
      async started(frame: MutationStarted) {
        frames.push(frame);
        return { markerId: MARKER };
      },
      ended() {},
      closeJob() {},
    },
  };
}

const workspace = { repositoryId: "r1", worktreeRoot: "C:\\r", commonDirectory: "C:\\r\\.git", commonIdentity: COMMON };
const user = (): MutationEntry => ({ operationId: crypto.randomUUID(), kind: "commit", workspace });
const fetchEntry = (cancel: () => void): MutationEntry => ({ operationId: crypto.randomUUID(), kind: "sync", action: "fetch", workspace, background: { cancel } });

describe("exclusion yield (plan.md D5)", () => {
  test("a user mutation cancels the background holder, waits for its end, and enters without BUSY", async () => {
    const { runner, frames } = shell();
    const exclusion = createExclusion(runner);
    let canceled = 0;
    const held = await exclusion.enter(fetchEntry(() => canceled++));
    if (!held.ok) throw new Error("background not entered");
    expect(frames[0]!.background).toBe(true);
    const asking = exclusion.enter(user());
    await Bun.sleep(20);
    expect(canceled).toBe(1);
    // The user slot is reserved during the wait.
    expect(await exclusion.enter(user())).toEqual({ ok: false, code: "BUSY" });
    held.end(false);
    const entered = await asking;
    expect(entered.ok).toBe(true);
    expect(frames.map((f) => f.background)).toEqual([true, undefined]);
  });

  test("a holder that does not end within the bound gives BUSY reason `yield`", async () => {
    const { runner } = shell();
    const exclusion = createExclusion(runner, undefined, undefined, 50);
    const held = await exclusion.enter(fetchEntry(() => {}));
    if (!held.ok) throw new Error("background not entered");
    const started = performance.now();
    const refused = await exclusion.enter(user());
    expect(refused).toMatchObject({ ok: false, code: "BUSY", reason: "yield", remedy: { text: YIELD_TIMEOUT_TEXT } });
    expect(performance.now() - started).toBeGreaterThanOrEqual(45);
    // The refused user mutation holds no slot, so the background run keeps its own.
    expect(exclusion.running(COMMON)).toHaveLength(1);
  });

  test("a background run never makes another holder yield", async () => {
    const { runner } = shell();
    const exclusion = createExclusion(runner);
    const first = await exclusion.enter(user());
    if (!first.ok) throw new Error("user not entered");
    let canceled = 0;
    expect(await exclusion.enter(fetchEntry(() => canceled++))).toEqual({ ok: false, code: "BUSY" });
    first.end(false);
    const bg = await exclusion.enter(fetchEntry(() => canceled++));
    expect(await exclusion.enter(fetchEntry(() => canceled++))).toEqual({ ok: false, code: "BUSY" });
    expect([bg.ok, canceled]).toEqual([true, 0]);
  });
});

describe("`yield` signal and busy reason (contract Δ4, plan step 5)", () => {
  test("a `yield` for a background slot cancels it once; a late `yield` after its end cancels nothing", async () => {
    const { runner } = shell();
    const exclusion = createExclusion(runner);
    let canceled = 0;
    const entry = fetchEntry(() => canceled++);
    const held = await exclusion.enter(entry);
    if (!held.ok) throw new Error("background not entered");
    expect(exclusion.yield(entry.operationId)).toBe(true);
    expect(canceled).toBe(1);
    held.end(false);
    expect(exclusion.yield(entry.operationId)).toBe(false);
    expect(canceled).toBe(1);
  });

  test("a `yield` before the `started` reply cancels the `sync` in `accepted`; no process runs and the slot frees", async () => {
    const responses: Response[] = [];
    const ops = createOperationRegistry((r) => void responses.push(r), () => {}, createSessionLog(), { closeJob() {}, ended() {} });
    let reply!: (value: { markerId: string }) => void;
    const exclusion = createExclusion({ started: () => new Promise((resolve) => (reply = resolve)), ended() {}, closeJob() {} });
    const { operationId, signal } = ops.start("sync", crypto.randomUUID());
    let processRan = false;
    const entry: MutationEntry = { operationId, kind: "sync", action: "fetch", workspace, background: { cancel: () => void ops.cancel(operationId) } };
    const run = runMarked({ registry: ops, exclusion, runner: { resolved() {} } }, entry, { signal } as unknown as ObserveContext, async ({ refuse }) => {
      if (signal.aborted) return refuse({ stop: "canceled" });
      processRan = true;
    });
    expect(exclusion.yield(operationId)).toBe(true);
    expect(ops.get(operationId)?.state).toBe("cancel-requested");
    expect(signal.aborted).toBe(true);
    reply({ markerId: MARKER });
    await run;
    expect(responses).toMatchObject([{ operationId, state: "canceled" }]);
    expect(processRan).toBe(false);
    expect(exclusion.running(COMMON)).toEqual([]);
  });

  test("a `yield` for a user mutation or an unknown operation ID cancels nothing", async () => {
    const { runner } = shell();
    const exclusion = createExclusion(runner);
    const mutation = user();
    const held = await exclusion.enter(mutation);
    if (!held.ok) throw new Error("user not entered");
    expect([exclusion.yield(mutation.operationId), exclusion.yield(crypto.randomUUID())]).toEqual([false, false]);
    expect(exclusion.running(COMMON)).toEqual([mutation.operationId]);
  });

  test("a `busy` reply with reason `yield` gives BUSY reason `yield`; without it, the cross-instance remedy", async () => {
    for (const [reply, expected] of [
      [{ busy: true, reason: "yield" }, { ok: false, code: "BUSY", reason: "yield", remedy: { text: CROSS_INSTANCE_YIELD_TEXT } }],
      [{ busy: true }, { ok: false, code: "BUSY", remedy: { text: CROSS_INSTANCE_REMEDY } }],
    ] as const) {
      const exclusion = createExclusion({ started: async () => reply, ended() {}, closeJob() {} });
      expect(await exclusion.enter(user())).toEqual(expected);
      // The refused mutation frees its slot.
      expect(exclusion.running(COMMON)).toEqual([]);
    }
  });
});

describe("yieldBackground (spec Q3: registration, openSubmodule, Stop trusting)", () => {
  const match = (s: { repositoryId: string }) => s.repositoryId === "r1";

  test("cancels the background holder and gives true after its slot frees", async () => {
    const { runner } = shell();
    const exclusion = createExclusion(runner);
    let canceled = 0;
    const held = await exclusion.enter(fetchEntry(() => canceled++));
    if (!held.ok) throw new Error("background not entered");
    const asking = exclusion.yieldBackground(match);
    await Bun.sleep(20);
    expect(canceled).toBe(1);
    held.end(false);
    expect(await asking).toBe(true);
    expect(exclusion.holds("r1")).toBe(false);
  });

  test("a user mutation gives false at once and cancels nothing", async () => {
    const { runner } = shell();
    const exclusion = createExclusion(runner);
    expect(await exclusion.yieldBackground(match)).toBe(true);
    const first = await exclusion.enter(user());
    if (!first.ok) throw new Error("user not entered");
    expect(await exclusion.yieldBackground(match)).toBe(false);
  });

  test("a holder that does not end within the bound gives false and keeps its slot", async () => {
    const { runner } = shell();
    const exclusion = createExclusion(runner, undefined, undefined, 50);
    const held = await exclusion.enter(fetchEntry(() => {}));
    if (!held.ok) throw new Error("background not entered");
    expect(await exclusion.yieldBackground(match)).toBe(false);
    expect(exclusion.holds("r1")).toBe(true);
  });
});

// ---- Part 2: a real background fetch against a slow local remote ----

// A clone of a bare remote with one commit. The remote gets a second commit, so a fetch has work.
function slowFixture(h: GitHost): { origin: string; clone: string } {
  const origin = `${h.root}/origin.git`;
  const seed = `${h.root}/seed`;
  gitRun(h, h.root, ["init", "-q", "--bare", "-b", "main", origin]);
  gitRun(h, h.root, ["init", "-q", "-b", "main", seed]);
  gitRun(h, seed, ["commit", "-q", "--allow-empty", "-m", "one"]);
  gitRun(h, seed, ["push", "-q", native(origin), "main"]);
  const clone = `${h.root}/clone`;
  gitRun(h, h.root, ["clone", "-q", native(origin), clone]);
  gitRun(h, seed, ["commit", "-q", "--allow-empty", "-m", "two"]);
  gitRun(h, seed, ["push", "-q", native(origin), "main"]);
  // git-config(1) `remote.<name>.uploadpack`: Git runs the value through the shell, so the sleep delays the transport.
  gitRun(h, clone, ["config", "remote.origin.uploadpack", "sleep 60; git-upload-pack"]);
  return { origin, clone };
}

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

const FACTS: NetworkFacts = { profile: true, costType: "unrestricted", roaming: false, overDataLimit: false, backgroundRestricted: false, visible: true, minimized: false };

caseTest(TASK, "a user Fetch during a background fetch starts within 5 s, gets no BUSY, and the refs equal Git's listing", ["shell-double"], async () => {
  const h = hostFor("t029-yield");
  const { clone } = slowFixture(h);
  const clock = fakeClock();
  const results: BackgroundResult[] = [];
  await withSync(
    "t029-yield",
    async (service: Service) => {
      const r = await register(service, clone);
      // The uploadpack value is a repository-controlled program, so the test approves it as the user would.
      expect((await service.approveTrust(r.repositoryId, "fetch")).state).toBe("succeeded");
      service.background!.configure({ enabled: true, minutes: 5, remotes: "default", sshClient: "git" });
      service.background!.setTarget(r.repositoryId);
      clock.advance(5 * 60_000);
      await until(() => results.some((x) => x.outcome === "running") && service.runner.calls.some((c) => c.environmentPolicy === "background"), "background fetch start", 30_000);
      const review = await reviewed(service, r, { action: "fetch" });
      const asked = performance.now();
      const requestId = sendSync(service, r, review.syncReviewToken);
      await until(() => results.some((x) => x.outcome === "stopped"), "background stop", 10_000);
      const accepted = service.progress.find((p) => (p as { requestId?: string; phase?: string }).requestId === requestId && (p as { phase?: string }).phase === "preflight");
      await until(() => service.progress.some((p) => (p as { requestId?: string; phase?: string }).requestId === requestId && (p as { phase?: string }).phase === "preflight"), "user mutation start", 10_000);
      const startedAt = performance.now() - asked;
      expect(startedAt).toBeLessThan(5_000);
      console.log(`OBSERVATION T029 yield start ${Math.round(startedAt)} ms, preflight seen at first poll ${accepted !== undefined}`);
      // The user fetch itself waits for the slow transport, so the test cancels it after the start.
      const operationId = await service.operationId(requestId);
      await service.cancel(operationId);
      const response = await service.response(requestId, 30_000);
      expect(response.code).not.toBe("BUSY");
      expect(results.filter((x) => x.outcome !== "running").map((x) => [x.outcome, x.remote])).toEqual([["stopped", "origin"]]);
      const listed = gitOut(h, clone, ["for-each-ref", "--format=%(refname) %(objectname)"]).split("\n").filter((l) => l !== "").map((l) => l.split(" "));
      expect(refMap(h, clone)).toEqual(Object.fromEntries(listed));
    },
    { background: { now: clock.now, setTimer: clock.setTimer, networkFacts: async () => FACTS, emit: (x) => void results.push(x) } },
  );
}, 120_000);

caseTest(TASK, "FR-018: a background fetch that does not end within the injected bound gives the user mutation BUSY reason `yield`", ["shell-double"], async () => {
  const h = hostFor("t029-bound");
  const { clone } = slowFixture(h);
  const clock = fakeClock();
  const results: BackgroundResult[] = [];
  await withSync(
    "t029-bound",
    async (service: Service) => {
      const r = await register(service, clone);
      expect((await service.approveTrust(r.repositoryId, "fetch")).state).toBe("succeeded");
      service.background!.configure({ enabled: true, minutes: 5, remotes: "default", sshClient: "git" });
      service.background!.setTarget(r.repositoryId);
      clock.advance(5 * 60_000);
      await until(() => service.runner.calls.some((c) => c.environmentPolicy === "background"), "background fetch start", 30_000);
      const review = await reviewed(service, r, { action: "fetch" });
      const response = await service.response<{ reason?: string }>(sendSync(service, r, review.syncReviewToken), 30_000);
      expect([response.code, response.result?.reason]).toEqual(["BUSY", "yield"]);
      await until(() => results.some((x) => x.outcome === "stopped"), "background stop", 30_000);
    },
    { background: { now: clock.now, setTimer: clock.setTimer, networkFacts: async () => FACTS, emit: (x) => void results.push(x), yieldMs: 1 } },
  );
}, 120_000);

caseTest(TASK, "contract Δ4: a shell `busy` reply with reason `yield` gives the user Fetch BUSY reason `yield` and starts no fetch", ["shell-double"], async () => {
  const h = hostFor("t029-shell-yield");
  const { clone } = slowFixture(h);
  await withSync(
    "t029-shell-yield",
    async (service: Service) => {
      const r = await register(service, clone);
      expect((await service.approveTrust(r.repositoryId, "fetch")).state).toBe("succeeded");
      const review = await reviewed(service, r, { action: "fetch" });
      const from = service.runner.calls.length;
      const response = await service.response<{ reason?: string; remedy?: { text: string } }>(sendSync(service, r, review.syncReviewToken), 30_000);
      expect([response.code, response.result?.reason, response.result?.remedy?.text]).toEqual(["BUSY", "yield", CROSS_INSTANCE_YIELD_TEXT]);
      expect(service.runner.calls.slice(from).some((c) => c.arguments.includes("fetch"))).toBe(false);
    },
    { onStarted: async () => ({ busy: true as const, reason: "yield" as const }) },
  );
}, 120_000);

// Spec Q3: a user action that needs the slot cancels the running background fetch and gets no BUSY.
async function actionCase(name: string, act: (service: Service, h: GitHost, r: RegistrationResult, trustId: string) => Promise<{ state: string; code?: string }>): Promise<void> {
  const h = hostFor(name);
  const { clone } = slowFixture(h);
  const clock = fakeClock();
  const results: BackgroundResult[] = [];
  await withSync(
    name,
    async (service: Service) => {
      const r = await register(service, clone);
      const approved = await service.approveTrust(r.repositoryId, "fetch");
      expect(approved.state).toBe("succeeded");
      service.background!.configure({ enabled: true, minutes: 5, remotes: "default", sshClient: "git" });
      service.background!.setTarget(r.repositoryId);
      clock.advance(5 * 60_000);
      await until(() => results.some((x) => x.outcome === "running") && service.runner.calls.some((c) => c.environmentPolicy === "background"), "background fetch start", 30_000);
      const response = await act(service, h, r, approved.result!.trustId);
      expect(response.code).not.toBe("BUSY");
      await until(() => results.some((x) => x.outcome === "stopped"), "background stop", 10_000);
      expect(results.filter((x) => x.outcome !== "running").map((x) => x.outcome)).toEqual(["stopped"]);
    },
    { background: { now: clock.now, setTimer: clock.setTimer, networkFacts: async () => FACTS, emit: (x) => void results.push(x) } },
  );
}

caseTest(TASK, "spec Q3: Stop trusting makes a background fetch yield, without BUSY", ["shell-double"], async () => {
  await actionCase("t029-revoke", async (service, _h, r, trustId) => {
    const revoked = await service.revokeTrust(r.repositoryId, trustId);
    expect(revoked.state).toBe("succeeded");
    return revoked;
  });
}, 120_000);

caseTest(TASK, "spec Q3: a registration that releases the workspace makes a background fetch yield, without BUSY", ["shell-double"], async () => {
  await actionCase("t029-release", async (service, h) => {
    const other = `${h.root}/other`;
    gitRun(h, h.root, ["init", "-q", "-b", "main", other]);
    // Contract §6: a registration of another common directory releases this workspace.
    const registered = await service.chooseRepository(native(other));
    expect(registered.state).toBe("succeeded");
    return registered;
  });
}, 120_000);

caseTest(TASK, "spec Q3: openSubmodule makes a background fetch of the parent yield, then runs its own checks", ["shell-double"], async () => {
  await actionCase("t029-submodule", async (service, h, r) => {
    const bootstrapId = service.runner.addContext("repositoryDiscovery", native(`${h.root}/clone/none`));
    // The path is no gitlink, so the 005 check refuses after the yield (005 contract Δ3).
    const opened = await service.request("openSubmodule", { repositoryId: r.repositoryId, bootstrapId, path: "none" });
    expect(opened.state).toBe("failed");
    return opened;
  });
}, 120_000);

// Feature 017 contract Δ2: `push-tag` is a user `sync` mutation, so it enters through `exclusion.enter` and the background fetch yields.
caseTest(TASK, "features 027 and 017: a tag push during a background fetch makes it yield, gets no BUSY, and the remote gets the tag", ["shell-double"], async () => {
  await actionCase("t029-push-tag", async (service, h, r) => {
    const clone = `${h.root}/clone`;
    gitRun(h, clone, ["tag", "v1", "main"]);
    const review = await reviewed(service, r, { action: "push-tag", ref: "refs/tags/v1", remote: "origin" });
    const response = await service.response(sendSync(service, r, review.syncReviewToken), 30_000);
    expect([response.state, response.code]).toEqual(["succeeded", undefined]);
    expect(refMap(h, `${h.root}/origin.git`, ["refs/tags"])).toEqual(refMap(h, clone, ["refs/tags"]));
    return response;
  });
}, 120_000);

void gitExe;
