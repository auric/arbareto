// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T070: the heap record of the in-process memory cases, from `bun:jsc` (as commit-changes-memory.test.ts). The numbers are for attribution only, not for a budget.

import { heapStats, memoryUsage } from "bun:jsc";

const MIB = 1024 * 1024;
const mib = (bytes: number) => (bytes / MIB).toFixed(1);

export type HeapRecord = { heapSize: number; objectCount: number; peakCommit: number };

// Two full collections, as one can leave objects that a finalizer frees.
export async function heapRecord(task: string, label: string): Promise<HeapRecord> {
  await Bun.sleep(0);
  Bun.gc(true);
  Bun.gc(true);
  const s = heapStats();
  const peakCommit = memoryUsage().peakCommit;
  const types = Object.entries(s.objectTypeCounts).toSorted((a, b) => b[1] - a[1]);
  console.log(`OBSERVATION ${task}: ${label}: heapSize ${mib(s.heapSize)} MiB, extra memory ${mib(s.extraMemorySize)} MiB, objects ${s.objectCount}, mimalloc peak commit ${mib(peakCommit)} MiB; object counts by type ${JSON.stringify(Object.fromEntries(types))}`);
  return { heapSize: s.heapSize, objectCount: s.objectCount, peakCommit };
}
