// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { DiffHunksRenderer } from "@pierre/diffs";
import { WorkerPoolManager } from "@pierre/diffs/worker";
import { READ_DEADLINE_MS } from "../../src/contracts/limits";
import { singularPatch } from "../../src/frontend/changes/hunk-mapping";
import { DIFF_THEME } from "../../src/frontend/highlight/set";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";

// 016 T039 and T040, 005 T139: `PoolReady` of PatchView.tsx relies on these facts of the installed `@pierre/diffs`. An upgrade that changes one turns this file red.

printOrigin("../../node_modules/@pierre/diffs/dist/worker/WorkerPoolManager.js", import.meta.dir);
printOrigin("../../src/frontend/changes/PatchPool.tsx", import.meta.dir);
// Only Vite resolves the worker URL.
mock.module("@pierre/diffs/worker/worker.js?worker&url", () => ({ default: "worker.js" }));
registerDom();
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const PatchPool = (await import("../../src/frontend/changes/PatchPool")).default;

const PATCH = ["diff --git a/a.txt b/a.txt", "index 1..2 100644", "--- a/a.txt", "+++ b/a.txt", "@@ -1 +1 @@", "-a", "+b", ""].join("\n");
type Message = { type: string; id: string };
let workers: FakeWorker[] = [];
/** A worker that answers `initialize` only when `answers` is true. */
class FakeWorker extends EventTarget {
  sent: Message[] = [];
  ended = false;
  constructor(readonly answers: boolean) {
    super();
    workers.push(this);
  }
  postMessage(message: Message) {
    this.sent.push(message);
    if (this.answers) queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data: { type: "success", requestType: message.type, id: message.id } })));
  }
  terminate() {
    this.ended = true;
  }
}
let pool: WorkerPoolManager | null = null;
/** The constructor starts the pool, as the provider does. */
const start = (answers: boolean, workerInitializationTimeout?: number) =>
  (pool = new WorkerPoolManager(
    { workerFactory: () => new FakeWorker(answers) as unknown as Worker, poolSize: 2, ...(workerInitializationTimeout === undefined ? {} : { workerInitializationTimeout }) },
    { preferredHighlighter: "shiki-js", theme: DIFF_THEME },
  ));
afterEach(() => {
  pool?.terminate();
  pool = null;
  workers = [];
});

describe("the start of the Pierre worker pool", () => {
  test("a second initialize joins the running start: one set of workers, one initialize message each (T040, 005 T139)", async () => {
    const p = start(true);
    expect(p.isInitialized()).toBe(false);
    await Promise.all([p.initialize(), p.initialize()]);
    expect(p.isInitialized()).toBe(true);
    await p.initialize();
    expect(workers.map((w) => w.sent.map((m) => m.type))).toEqual([["initialize"], ["initialize"]]);
    expect(workers.some((w) => w.ended)).toBe(false);
  });

  test("workers that never answer: the pool itself rejects each waiting start, and the diff renders without a worker (T039)", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {});
    try {
      const p = start(false, 50);
      const results = await Promise.allSettled([p.initialize(), p.initialize()]);
      expect(results.map((r) => (r.status === "rejected" ? (r.reason as Error).message : r.status))).toEqual(Array(2).fill("WorkerPoolManager: worker initialization timed out after 50ms"));
      expect(p.isWorkingPool()).toBe(false);
      expect(workers.map((w) => w.ended)).toEqual([true, true]);
      // PatchView draws through `renderDiff`. The update call comes when the main thread has the highlighter.
      const file = singularPatch(PATCH);
      const updated = Promise.withResolvers<void>();
      const renderer = new DiffHunksRenderer({ theme: DIFF_THEME, diffStyle: "unified", preferredHighlighter: "shiki-js" }, undefined, updated.resolve, p);
      if (renderer.renderDiff(file) === undefined) await updated.promise;
      expect(JSON.stringify(renderer.renderDiff(file)?.unifiedContentAST)).toContain('"value":"b"');
    } finally {
      log.mockRestore();
    }
  });

  test("PatchPool starts two workers with the 10 second limit of Pierre (T039)", async () => {
    const timer = spyOn(globalThis, "setTimeout");
    const original = globalThis.Worker;
    globalThis.Worker = class extends FakeWorker {
      constructor() {
        super(true);
      }
    } as unknown as typeof Worker;
    const root = createRoot(document.createElement("div"));
    try {
      await act(async () => root.render(createElement(PatchPool)));
      for (const end = performance.now() + READ_DEADLINE_MS; !timer.mock.calls.some((c) => c[1] === 10_000) && performance.now() < end; ) await Bun.sleep(10);
      expect(workers).toHaveLength(2);
      expect(timer.mock.calls.filter((c) => c[1] === 10_000)).toHaveLength(1);
    } finally {
      await act(async () => root.unmount());
      globalThis.Worker = original;
      timer.mockRestore();
    }
  });
});
