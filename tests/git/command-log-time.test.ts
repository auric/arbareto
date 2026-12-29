// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 T016 and T058 (plan.md "Budgets", SC-003): the append time, the poll read time, and the heap growth of the command log. No Git process runs.
// It runs in the serial step. A time counts only from a quiet PC.
// Controls: wait 0.2 ms in `begin()`; wait 10 ms in `read()`; keep a 4,096-character copy in each record.

import { describe, expect, test } from "bun:test";
import { COMMAND_LOG_RECORDS } from "../../src/contracts/command-log";
import { createCommandLog } from "../../src/git-service/command-log";
import { statusArgs } from "../../src/git-service/commands";
import { printOrigin } from "../origin";
import { heapRecord } from "./heap-record";

printOrigin("../../src/git-service/command-log.ts", import.meta.dir);

const TASK = "T016";
const APPENDS = 10_000;
const APPEND_P95_MS = 0.1;
// The budget names a limit and no statistic. The accepted reading of 022 T029: each warm run meets the limit, and the cold run takes at most 2 times the limit.
const POLL_MS = 5;
const COLD = 2;
const POLL_RECORDS = 50;
const POLL_RUNS = 10;
const HEAP_GROWTH_BYTES = 2 * 1024 * 1024;
// Research.md R1: a typical record is below 300 characters.
const TYPICAL_UNITS = 299;
const SOURCE = { repository: "C:\\repositories\\typical", wslDistro: null };

// A status call with one path. The buffer copy gives each record its own path text.
const FIXED = [...statusArgs(), "--"];
const PATH_UNITS = TYPICAL_UNITS - FIXED.join("").length;
const typical = (i: number) => ({ arguments: [...FIXED, Buffer.from(String(i).padStart(PATH_UNITS, "p")).toString("latin1")], environmentPolicy: "read" as const });

function append(log: ReturnType<typeof createCommandLog>, call: ReturnType<typeof typical>): void {
  log.end(log.begin(call, SOURCE), "exited", 0);
}

describe("command log budgets (T016)", () => {
  test(`one record append takes at most ${APPEND_P95_MS} ms at the 95th percentile over ${APPENDS} appends`, () => {
    const calls = Array.from({ length: APPENDS }, (_, i) => typical(i));
    const log = createCommandLog();
    const times = calls.map((call) => {
      const start = performance.now();
      append(log, call);
      return performance.now() - start;
    });
    // 001 plan.md "Responsiveness metrics": the nearest-rank p95.
    const p95 = times.toSorted((a, b) => a - b)[Math.ceil(0.95 * APPENDS) - 1]!;
    console.log(`FACTS ${TASK} append: p95 ${p95.toFixed(4)} ms, max ${Math.max(...times).toFixed(4)} ms, ${APPENDS} appends`);
    expect(log.read(0).lastSequence).toBe(APPENDS);
    expect(p95).toBeLessThanOrEqual(APPEND_P95_MS);
  });

  test(`one poll read of ${POLL_RECORDS} new records from a full log takes at most ${POLL_MS} ms in each of ${POLL_RUNS} warm runs`, () => {
    const log = createCommandLog();
    for (let i = 0; i < COMMAND_LOG_RECORDS; i++) append(log, typical(i));
    const after = COMMAND_LOG_RECORDS - POLL_RECORDS;
    const [cold, ...warm] = Array.from({ length: POLL_RUNS + 1 }, () => {
      const start = performance.now();
      const read = log.read(after);
      const ms = performance.now() - start;
      expect(read.records.length).toBe(POLL_RECORDS);
      return ms;
    }) as [number, ...number[]];
    console.log(`FACTS T058 poll read: cold ${cold.toFixed(4)} ms, slowest warm run ${Math.max(...warm).toFixed(4)} ms, ${POLL_RUNS} warm runs`);
    expect(cold).toBeLessThanOrEqual(COLD * POLL_MS);
    expect(Math.max(...warm)).toBeLessThanOrEqual(POLL_MS);
  });

  test(`${COMMAND_LOG_RECORDS} typical records grow the heap by at most ${HEAP_GROWTH_BYTES} bytes`, async () => {
    expect(PATH_UNITS).toBeGreaterThan(0);
    const log = createCommandLog();
    const before = await heapRecord(TASK, "before the records");
    for (let i = 0; i < COMMAND_LOG_RECORDS; i++) append(log, typical(i));
    const after = await heapRecord(TASK, `after ${COMMAND_LOG_RECORDS} records`);
    const growth = after.heapSize - before.heapSize;
    console.log(`FACTS ${TASK} heap: growth ${growth} bytes`);
    // This read keeps the log alive until the second heap record.
    expect(log.read(0).records.length).toBe(COMMAND_LOG_RECORDS);
    // Each record holds its own path text, so a smaller growth means that the heap record missed the log.
    expect(growth).toBeGreaterThan(COMMAND_LOG_RECORDS * PATH_UNITS);
    expect(growth).toBeLessThanOrEqual(HEAP_GROWTH_BYTES);
  });
});
