// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import type { ChangeEntry } from "../../src/contracts/envelope";
import { PENDING_READS_GLOBAL } from "../../src/contracts/limits";
import { createReadScheduler } from "../../src/git-service/read-scheduler";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";
import { stubLayout } from "./history-fake";
import { answer, button, click, createWorld, history, mountWorkbench, press, REGISTRATION, refList, settle, snapshot, succeeded, trackingList, unmountAll, type World } from "./sync-fake";

// Contract §2 and §5 "Pending reads": the reads of the window against a moved generation and against the read queue.

printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/state/workbench.ts", import.meta.dir);
printOrigin("../../src/frontend/worktrees/WorktreeActions.tsx", import.meta.dir);
printOrigin("../../src/git-service/read-scheduler.ts", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(async () => unmountAll());

const slot = (name: string) => document.querySelector<HTMLElement>(`header [data-slot="${name}"]`)!;
const showCommit = () => click(button("Commit", document.querySelector('header nav[aria-label="Views"]')!));
type Target = { repositoryId: string; repositoryGeneration: number };

describe("a read of an older generation is read once more", () => {
  const READS: [string, unknown, () => Promise<unknown>][] = [
    ["readBranches", { entries: [] }, () => click(slot("branch-button"))],
    ["readWorktrees", { entries: [] }, () => click(slot("worktree-button"))],
    ["readTracking", { entries: [] }, () => act(async () => void window.dispatchEvent(new Event("focus")))],
    ["readCommitIdentity", { author: null, committer: null, keys: [] }, showCommit],
    ["readCommitTemplate", { state: "unset" }, showCommit],
  ];

  /** The generations that `operation` names after a Refresh moves the generation from 1 to 2 while the read is open. */
  async function sent(operation: string, start: () => Promise<unknown>, reply: (generation: number) => unknown) {
    const world = createWorld();
    const double = await mountWorkbench(workbench, world);
    world.answers.readWorkspace = undefined;
    await click(button("Refresh"));
    const refresh = double.pending("readWorkspace");
    const from = double.calls.length;
    world.answers[operation] = undefined;
    await start();
    const first = double.pending(operation);
    // Contract §3: a retained list keeps its digest, so no new `readRefs` starts these reads.
    world.answers[operation] = (args) => reply((args[0] as Target).repositoryGeneration);
    const next = succeeded({ ...snapshot(world), generation: 2 }, { repositoryGeneration: 2 });
    return { double, first, refresh, next, generations: () => double.calls.slice(from).filter((c) => c.operation === operation).map((c) => (c.args[0] as Target).repositoryGeneration) };
  }
  const refused = (generation: number) => ({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "rejected", code: "REPOSITORY_CHANGED", repositoryGeneration: generation });

  test.each(READS)("%s: a refusal before the window knows the new generation", async (operation, result, start) => {
    const s = await sent(operation, start, (generation) => (generation === 1 ? refused(1) : succeeded(result, { repositoryGeneration: generation })));
    await answer(s.first, refused(1));
    await answer(s.refresh, s.next);
    await settle();
    expect(s.generations()).toEqual([1, 2]);
    expect(document.body.textContent).not.toContain("REPOSITORY_CHANGED");
  });

  test.each(READS)("%s: a refusal after the window knows the new generation", async (operation, result, start) => {
    const s = await sent(operation, start, (generation) => succeeded(result, { repositoryGeneration: generation }));
    await answer(s.refresh, s.next);
    await answer(s.first, refused(1));
    await settle();
    expect(s.generations()).toEqual([1, 2]);
    expect(document.body.textContent).not.toContain("REPOSITORY_CHANGED");
  });

  // Contract §5: the service checks the generation when it accepts a read. A read that waited ends `succeeded` with its old generation.
  test.each(READS.slice(0, 2))("%s: a result of the older generation", async (operation, result, start) => {
    const s = await sent(operation, start, (generation) => succeeded(result, { repositoryGeneration: generation }));
    await answer(s.refresh, s.next);
    await answer(s.first, succeeded(result, { repositoryGeneration: 1 }));
    await settle();
    expect(s.generations()).toEqual([1, 2]);
  });
});

/** The reads that take a read slot, and the reads that cancel an older one of their kind (`session.ts` `scheduleRead`). */
const QUEUED = ["readWorkspace", "openHistory", "readRefs", "readTrust", "readComparison", "reviewSubmodules", "readTracking", "readBranches", "readWorktrees", "readStashes", "readCommitIdentity", "readCommitTemplate", "readBisect", "listRemotes", "readSubmoduleChange", "readSubmoduleWork", "readCommitChanges", "readCommitFile"];
const NEWEST = new Set(["readRefs", "readComparison", "readStashes", "listRemotes", "readSubmoduleChange", "readSubmoduleWork", "readCommitChanges", "readCommitFile"]);
/** The answers of these reads start more reads. */
const STARTERS = new Set(["readWorkspace", "readRefs", "openHistory"]);

describe("the full load of the window against the real read queue (contract §5)", () => {
  type Run = { operation: string; end(): void };

  /** `slots` false: each read runs at once, so `open` counts the reads that the window has open. */
  function queue(world: World, slots: boolean) {
    const running: Run[] = [];
    const open = new Map<object, string>();
    const peak = { count: 0, reads: [] as string[] };
    const refused: string[] = [];
    const aborts = new Map<string, AbortController>();
    const scheduler = createReadScheduler({ closeJob: () => {}, cancel: (operationId) => aborts.get(operationId)?.abort() });
    const value = (operation: string, args: unknown[]): unknown => {
      if (operation === "readWorkspace") return succeeded(snapshot(world));
      if (operation === "readRefs") return succeeded(refList(world));
      if (operation === "readTracking") return succeeded(trackingList(world));
      if (operation === "openHistory") return history(world, operation, args);
      if (operation === "readBranches" || operation === "readWorktrees") return succeeded({ entries: [] });
      return { requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "failed", code: "GIT_FAILED", repositoryGeneration: 1 };
    };
    const newest = new Map<string, () => void>();
    for (const operation of QUEUED) {
      world.answers[operation] = (args) => {
        const { repositoryId, background = false } = args[0] as Target & { background?: boolean };
        const canceled = { requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "canceled", code: "CANCELED" };
        const token = {};
        const enter = () => {
          open.set(token, `${operation}${background ? " (background)" : ""}`);
          if (open.size > peak.count) Object.assign(peak, { count: open.size, reads: [...open.values()].sort() });
        };
        return new Promise((resolve) => {
          const leave = (response: unknown) => (open.delete(token), resolve(response));
          if (!slots) {
            const key = `${repositoryId} ${operation}`;
            if (NEWEST.has(operation)) {
              newest.get(key)?.();
              newest.set(key, () => leave(canceled));
            }
            enter();
            return void (STARTERS.has(operation) && setTimeout(() => leave(value(operation, args)), 0));
          }
          if (!scheduler.accepts(repositoryId, background)) {
            refused.push(operation);
            return resolve({ requestId: crypto.randomUUID(), state: "rejected", code: "BUSY" });
          }
          const operationId = crypto.randomUUID();
          const abort = new AbortController();
          aborts.set(operationId, abort);
          enter();
          scheduler.schedule<unknown, null>({
            operationId,
            repositoryId,
            signal: abort.signal,
            ...(NEWEST.has(operation) ? { selection: operation } : {}),
            background,
            deadline: false,
            run: (signal) =>
              new Promise((done) => {
                const run = { operation, end: () => (running.splice(running.indexOf(run), 1), done(value(operation, args))) };
                running.push(run);
                signal.addEventListener("abort", () => run.end(), { once: true });
              }),
            failed: () => false,
            reread: async () => null,
            end: (end) => leave(end.kind === "outcome" ? end.outcome : canceled),
          });
        });
      };
    }
    /** Ends one read at a time until `idle` or until no read is open. A read that starts more reads ends first, so the queue grows as much as it can. */
    const drain = async (idle: () => boolean = () => false) => {
      for (let step = 0; running.length > 0 && !idle(); step++) {
        if (step > 500) throw new Error(`the reads do not end: ${[...open.values()].join(", ")}`);
        await act(async () => (running.find((r) => STARTERS.has(r.operation)) ?? running[0]!).end());
        await settle();
      }
    };
    return { open, peak, refused, drain };
  }

  const b64 = (path: string) => Buffer.from(path).toString("base64");
  const file = (n: number, path: string, fields: object = {}) => ({ entryId: fixtureId(0x900 + n), category: "unstaged", path, pathBytes: b64(path), xy: ".M", ...fields }) as ChangeEntry;
  const loaded = () => createWorld({ entries: [file(1, "f.ts"), file(2, "libs/sub", { submodule: "SC..", modes: ["160000", "160000", "160000"] })] });
  const row = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((e) => (e.getAttribute("aria-label") ?? "").startsWith(label))!;
  const focus = () => act(async () => void window.dispatchEvent(new Event("focus")));

  /** The Commit view with a comparison, a Refresh, a focus return, another repository, and the same there. `next` runs between two steps. */
  async function useWindow(double: Awaited<ReturnType<typeof mountWorkbench>>, next: () => Promise<void>) {
    const load = async () => {
      await showCommit();
      await click(row("f.ts"));
      await press(window, "F5");
      await focus();
      await click(slot("branch-button"));
      await press(document.activeElement ?? window, "Escape");
      await click(slot("worktree-button"));
      await press(document.activeElement ?? window, "Escape");
    };
    await next();
    await load();
    await press(window, "o", { ctrlKey: true, code: "KeyO" });
    await answer(double.pending("chooseRepository"), succeeded({ ...REGISTRATION, repositoryId: fixtureId(2), worktreeKey: "b".repeat(64) }));
    await next();
    await load();
  }

  test("a Refresh and a repository switch with a comparison read get no BUSY", async () => {
    const world = loaded();
    const q = queue(world, true);
    const double = await mountWorkbench(workbench, world);
    await useWindow(double, () => q.drain(() => double.names().filter((n) => n === "readWorkspace").length > 0 && row("f.ts") !== undefined));
    await q.drain();
    console.log(`PEAK queued=${q.peak.count} ${q.peak.reads.join(", ")}`);
    expect(q.refused).toEqual([]);
    expect(q.open.size).toBe(0);
    expect(double.count("readComparison")).toBeGreaterThan(0);
  }, 30_000);

  test("the reads that the window has open at once fit in the queue", async () => {
    const world = loaded();
    const q = queue(world, false);
    const double = await mountWorkbench(workbench, world);
    await useWindow(double, settle);
    console.log(`PEAK held=${q.peak.count} ${q.peak.reads.join(", ")}`);
    expect(q.peak.count).toBeGreaterThan(8 + 2);
    expect(q.peak.count).toBeLessThanOrEqual(PENDING_READS_GLOBAL);
  }, 30_000);
});
