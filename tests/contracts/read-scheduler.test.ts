// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The read end of `src/git-service/read-scheduler.ts` with the real operation registry (data-model §7, contract §2 "one terminal response").
// A read end that the registry refuses, such as `failed` with SERVICE_UNAVAILABLE (contract §9), must still give one terminal response.

import { describe, expect, test } from "bun:test";
import type { Response } from "../../src/contracts/envelope";
import { CONCURRENT_READS_GLOBAL, PENDING_READS_GLOBAL, READ_DEADLINE_MS } from "../../src/contracts/limits";
import { createSessionLog } from "../../src/git-service/log";
import { createOperationRegistry } from "../../src/git-service/operations";
import { createReadScheduler, type ReadEnd } from "../../src/git-service/read-scheduler";
import { printOrigin } from "../origin";

for (const module of ["read-scheduler", "operations"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);

type Outcome = { code: "SERVICE_UNAVAILABLE" | "GIT_FAILED" };

// One review read whose outcome names `code`. `end` maps each scheduler end to a registry event, as `session.ts` `endRead` does.
function harness(options: { pipeFails?: boolean; endThrows?: boolean } = {}) {
  const responses: Response[] = [];
  const closed: string[] = [];
  const kinds: string[] = [];
  const registry = createOperationRegistry(
    (response) => {
      if (options.pipeFails) throw new Error("pipe write failed");
      responses.push(response);
    },
    () => {},
    createSessionLog(),
    { closeJob: () => {}, ended: () => {} },
  );
  const scheduler = createReadScheduler({ closeJob: (operationId) => void closed.push(operationId), cancel: () => {} });
  const start = (code: Outcome["code"]) => {
    const { operationId, signal } = registry.start("reviewWorkbench", crypto.randomUUID());
    registry.apply(operationId, { type: "valid-read" });
    scheduler.schedule<Outcome, null>({
      operationId,
      repositoryId: "r",
      signal,
      run: async () => ({ code }),
      failed: () => false,
      reread: async () => null,
      end: (end: ReadEnd<Outcome, null>) => {
        kinds.push(end.kind);
        if (options.endThrows) throw new Error("end failed");
        if (end.kind === "outcome") return void registry.apply(operationId, { type: "read-complete", result: "failed", code: end.outcome.code });
        if (end.kind === "failed") return void registry.apply(operationId, { type: "read-complete", result: "failed", code: "GIT_FAILED" });
      },
    });
    return operationId;
  };
  return { registry, responses, closed, kinds, start };
}

// Bounded wait for the asynchronous read end.
async function settle(done: () => boolean): Promise<void> {
  for (const end = performance.now() + READ_DEADLINE_MS; !done() && performance.now() < end; ) await Bun.sleep(5);
}

describe("read end (data-model §7, contract §2 and §9)", () => {
  test("an end that does not fit its state still gives one terminal response: failed with GIT_FAILED", async () => {
    const h = harness();
    const operationId = h.start("SERVICE_UNAVAILABLE");
    await settle(() => h.responses.length > 0);
    expect(h.kinds).toEqual(["outcome", "failed"]);
    expect(h.responses.map(({ operationId: id, state, code }) => ({ id, state, code }))).toEqual([{ id: operationId, state: "failed", code: "GIT_FAILED" }]);
    expect(h.registry.get(operationId)?.state).toBe("failed");
    // A fitting end needs no fallback.
    const second = h.start("GIT_FAILED");
    await settle(() => h.responses.length > 1);
    expect(h.responses.map((r) => r.operationId)).toEqual([operationId, second]);
    expect(h.kinds).toEqual(["outcome", "failed", "outcome"]);
  });

  test("a fallback end that also throws closes the Job, and the next read still runs", async () => {
    const h = harness({ endThrows: true });
    const first = h.start("GIT_FAILED");
    await settle(() => h.closed.length > 0);
    expect({ kinds: h.kinds, closed: h.closed }).toEqual({ kinds: ["outcome", "failed"], closed: [first] });
    const second = h.start("GIT_FAILED");
    await settle(() => h.closed.length > 1);
    expect(h.closed).toEqual([first, second]);
  });

  test("a failed pipe write leaves the terminal state, and the scheduler closes the Job", async () => {
    const h = harness({ pipeFails: true });
    const operationId = h.start("GIT_FAILED");
    await settle(() => h.closed.length > 0);
    expect({ state: h.registry.get(operationId)?.state, closed: h.closed, responses: h.responses.length }).toEqual({ state: "failed", closed: [operationId], responses: 0 });
  });
});

// Contract §5 "Concurrent reads" and "Pending reads". Each read runs until `finish` or its abort.
// Control mutation: drop the background term of `hasSlot`. The "background" cases then turn red.
describe("background reads (contract §5)", () => {
  function classes(readDeadlineMs?: number) {
    const started: string[] = [];
    const ended: string[] = [];
    const finishers = new Map<string, () => void>();
    const ids = new Map<string, string>();
    const names = new Map<string, string>();
    const registry = createOperationRegistry(
      (response) => void ended.push(`${names.get(response.operationId!)} ${response.state}${response.code === undefined ? "" : ` ${response.code}`}`),
      () => {},
      createSessionLog(),
      { closeJob: () => {}, ended: () => {} },
    );
    const scheduler = createReadScheduler({ closeJob: () => {}, cancel: (operationId) => void registry.cancel(operationId), ...(readDeadlineMs === undefined ? {} : { readDeadlineMs }) });
    const read = (name: string, options: { background?: boolean; repositoryId?: string; selection?: string } = {}) => {
      const { operationId, signal } = registry.start("listRemotes", crypto.randomUUID());
      ids.set(name, operationId);
      names.set(operationId, name);
      registry.apply(operationId, { type: "valid-read" });
      scheduler.schedule<null, null>({
        operationId,
        repositoryId: options.repositoryId ?? "r",
        signal,
        background: options.background ?? false,
        ...(options.selection === undefined ? {} : { selection: options.selection }),
        run: (work) => {
          started.push(name);
          return new Promise((resolve) => {
            finishers.set(name, () => resolve(null));
            work.addEventListener("abort", () => resolve(null), { once: true });
          });
        },
        failed: () => false,
        reread: async () => null,
        end: (end) => {
          registry.apply(operationId, end.kind === "outcome" ? { type: "read-complete", result: "succeeded" } : end.kind === "deadline" ? { type: "read-deadline" } : { type: "processes-stopped" });
        },
      });
    };
    const background = (name: string, options: { repositoryId?: string; selection?: string } = {}) => read(name, { ...options, background: true });
    const finish = async (name: string) => {
      finishers.get(name)!();
      await settle(() => ended.some((e) => e.startsWith(`${name} `)));
    };
    return { scheduler, started, ended, read, background, finish, cancel: (name: string) => void registry.cancel(ids.get(name)!) };
  }

  test("a user read starts beside a slow background read, and a second background read waits with a free slot", async () => {
    const h = classes();
    h.background("b1");
    h.background("b2");
    expect(h.started).toEqual(["b1"]);
    h.read("u1");
    expect(h.started).toEqual(["b1", "u1"]);
    await h.finish("u1");
    expect(h.started).toEqual(["b1", "u1"]);
    await h.finish("b1");
    expect(h.started).toEqual(["b1", "u1", "b2"]);
  });

  test("a waiting user read takes the last slot before an older background read, which runs when no user read waits", async () => {
    const h = classes();
    h.read("u1");
    h.read("u2");
    h.background("b1");
    for (let i = 3; i < 8; i++) {
      h.read(`u${i}`);
      await h.finish(`u${i - 1}`);
      expect(h.started.at(-1)).toBe(`u${i}`);
    }
    expect(h.started).not.toContain("b1");
    await h.finish("u7");
    expect(h.started.at(-1)).toBe("b1");
    await h.finish("b1");
    expect(h.ended.at(-1)).toBe("b1 succeeded");
  });

  test("each class keeps its arrival order", async () => {
    const h = classes();
    for (const name of ["b1", "b2", "b3"]) h.background(name);
    for (const name of ["u1", "u2", "u3"]) h.read(name);
    for (const name of ["u1", "u2", "u3"]) await h.finish(name);
    expect(h.started).toEqual(["b1", "u1", "u2", "u3"]);
    for (const name of ["b1", "b2", "b3"]) await h.finish(name);
    expect(h.started).toEqual(["b1", "u1", "u2", "u3", "b2", "b3"]);
  });

  test("Cancel ends a waiting and a running background read, and the next one starts", async () => {
    const h = classes();
    for (const name of ["b1", "b2", "b3"]) h.background(name);
    h.cancel("b2");
    await settle(() => h.ended.length > 0);
    expect({ started: h.started, ended: h.ended }).toEqual({ started: ["b1"], ended: ["b2 canceled CANCELED"] });
    h.cancel("b1");
    await settle(() => h.ended.length > 1);
    expect({ started: h.started, ended: h.ended }).toEqual({ started: ["b1", "b3"], ended: ["b2 canceled CANCELED", "b1 canceled CANCELED"] });
  });

  // A worktree switch and a close of the repository both release the workspace.
  test("a release ends the waiting and the running background read, and the next workspace has its own background slot", async () => {
    const h = classes();
    h.background("b1");
    h.background("b2");
    h.background("other", { repositoryId: "s" });
    h.scheduler.release("r");
    await settle(() => h.ended.length > 1);
    expect(h.ended.toSorted()).toEqual(["b1 canceled CANCELED", "b2 canceled CANCELED"]);
    expect(h.started).toEqual(["b1", "other"]);
    h.background("b3");
    expect(h.started).toEqual(["b1", "other", "b3"]);
  });

  test("the read deadline ends a running background read, and the time of a waiting one starts at its slot", async () => {
    const h = classes(100);
    h.background("b1");
    h.background("b2");
    expect(h.started).toEqual(["b1"]);
    await settle(() => h.ended.length > 0);
    expect({ started: h.started, ended: h.ended }).toEqual({ started: ["b1", "b2"], ended: ["b1 failed DEADLINE"] });
    await settle(() => h.ended.length > 1);
    expect(h.ended).toEqual(["b1 failed DEADLINE", "b2 failed DEADLINE"]);
  });

  test("a user read of the same data cancels the waiting and the running background read, and starts at once", async () => {
    const h = classes();
    h.background("list");
    h.background("waits", { selection: "listRemotes" });
    h.read("user", { selection: "listRemotes" });
    expect(h.started).toEqual(["list", "user"]);
    await settle(() => h.ended.length > 0);
    expect(h.ended).toEqual(["waits canceled CANCELED"]);
    await h.finish("user");
    await h.finish("list");

    h.background("runs", { selection: "listRemotes" });
    h.read("again", { selection: "listRemotes" });
    expect(h.started.slice(2)).toEqual(["runs", "again"]);
    await settle(() => h.ended.includes("runs canceled CANCELED"));
    await h.finish("again");
    expect(h.ended.at(-1)).toBe("again succeeded");
  });

  test(`the limits of ${CONCURRENT_READS_GLOBAL} running and ${PENDING_READS_GLOBAL} waiting reads count both classes`, () => {
    const h = classes();
    for (const repositoryId of ["r", "s", "t"]) {
      h.background(`${repositoryId} b`, { repositoryId });
      h.read(`${repositoryId} u`, { repositoryId });
    }
    expect(h.started).toEqual(["r b", "r u", "s b", "s u"]);

    const w = classes();
    w.background("b0");
    for (let i = 1; i <= PENDING_READS_GLOBAL; i++) {
      expect(w.scheduler.accepts("r", true)).toBe(true);
      w.background(`b${i}`);
    }
    // One slot of the workspace is free, but only for a user read.
    expect({ background: w.scheduler.accepts("r", true), user: w.scheduler.accepts("r") }).toEqual({ background: false, user: true });
    w.read("u");
    expect(w.started).toEqual(["b0", "u"]);
  });
});
