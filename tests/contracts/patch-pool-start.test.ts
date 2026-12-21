// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { DiffHunksRenderer } from "@pierre/diffs";
import { WorkerPoolManager } from "@pierre/diffs/worker";
import { singularPatch } from "../../src/frontend/changes/hunk-mapping";
import { DIFF_THEME } from "../../src/frontend/highlight/set";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";

// 016 T039 and T040, 005 T139: `PoolReady` of PatchView.tsx relies on these facts of the installed `@pierre/diffs`. An upgrade that changes one turns this file red.

printOrigin("../../node_modules/@pierre/diffs/dist/worker/WorkerPoolManager.js", import.meta.dir);
registerDom();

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

  test("the default limit of the worker start is 10 seconds. PatchPool sets no other limit (T039)", async () => {
    const timer = spyOn(globalThis, "setTimeout");
    try {
      const p = start(true);
      await p.initialize();
      expect(timer.mock.calls.map((c) => c[1])).toContain(10_000);
    } finally {
      timer.mockRestore();
    }
  });
});
