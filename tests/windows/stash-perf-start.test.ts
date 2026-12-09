// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T064: the self-check of the B7 start rule. It starts no app. The records come from the shakedown READS and RUN lines of P2: reply = send + the logged time, paint = the read_stashes send + the logged run time.

import { expect, test } from "bun:test";
import { printOrigin } from "../origin";
import { b7Start, type IpcRecord } from "./stash-perf-start";

printOrigin("./stash-perf-start.ts", import.meta.dir);

test("B7 start: warm run 1 starts at the read_refs reply before the painted read_stashes", () => {
  // run 1: 252.2 ms; read_refs at 7237.8 for 78.6 ms; read_stashes at 7335 for 229.5 ms; read_refs at 7733.6 for 63 ms; read_stashes at 7815.8 for 156.8 ms
  const ipc: IpcRecord[] = [
    ["read_refs", 7237.8, 7316.4],
    ["read_stashes", 7335, 7564.5],
    ["read_refs", 7733.6, 7796.6],
    ["read_stashes", 7815.8, 7972.6],
  ];
  const paint = 7587.2;
  const r = b7Start(ipc, paint);
  expect(r.stashes).toEqual(ipc[1]!);
  expect(r.refs).toEqual(ipc[0]!);
  expect(r.start).toBe(7316.4);
  expect(paint - r.start).toBeCloseTo(270.8, 6);
});

test("B7 start: the cold run as logged has no read_refs reply before the painted read_stashes, so the rule refuses", () => {
  // cold: 381.1 ms; read_stashes at 3614.6 for 358 ms; read_refs at 3847.8 for 199.6 ms; read_stashes at 4065.8 for 139.9 ms; read_refs at 4497.6 for 98.8 ms; read_stashes at 4614.3 for 141 ms
  const ipc: IpcRecord[] = [
    ["read_stashes", 3614.6, 3972.6],
    ["read_refs", 3847.8, 4047.4],
    ["read_stashes", 4065.8, 4205.7],
    ["read_refs", 4497.6, 4596.4],
    ["read_stashes", 4614.3, 4755.3],
  ];
  expect(() => b7Start(ipc, 3995.7)).toThrow("B7: no read_refs reply in the step before the send of the painted read_stashes at 3614.6");
});

test("B7 start: the cold run with a poll-chain read_refs after the mark starts at that reply", () => {
  // Constructed: the cold sequence of run.log:144-145 plus one poll-chain read_refs. Its times are not measured.
  const ipc: IpcRecord[] = [
    ["read_refs", 3480, 3600],
    ["read_stashes", 3614.6, 3972.6],
    ["read_refs", 3847.8, 4047.4],
    ["read_stashes", 4065.8, 4205.7],
    ["read_refs", 4497.6, 4596.4],
    ["read_stashes", 4614.3, 4755.3],
  ];
  const r = b7Start(ipc, 3995.7);
  expect(r.stashes).toEqual(ipc[1]!);
  expect(r.refs).toEqual(ipc[0]!);
  expect(r.start).toBe(3600);
});

test("B7 start: a painted read_stashes without a reply before the paint refuses", () => {
  expect(() => b7Start([["read_refs", 10, 20], ["read_stashes", 30, null]], 50)).toThrow("has no reply before the paint");
});
