// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T064: the self-check of the B7 start rule. It starts no app. The logged records come from the shakedown READS and RUN lines of P2: reply = send + the logged time, paint = the read_stashes send + the logged run time.
// The shakedown recorded no lists, so each read_stashes list below is constructed. NEW is the expected list, OLD the list before the outside change.

import { expect, test } from "bun:test";
import { printOrigin } from "../origin";
import { b7Start, type IpcRecord } from "./stash-perf-start";

printOrigin("./stash-perf-start.ts", import.meta.dir);

const OLD = ["a".repeat(40), "b".repeat(40)];
const NEW = ["b".repeat(40)];

test("B7 start: warm run 1 starts at the read_refs reply before the painted read_stashes", () => {
  // run 1: 252.2 ms; read_refs at 7237.8 for 78.6 ms; read_stashes at 7335 for 229.5 ms; read_refs at 7733.6 for 63 ms; read_stashes at 7815.8 for 156.8 ms
  const ipc: IpcRecord[] = [
    ["read_refs", 7237.8, 7316.4],
    ["read_stashes", 7335, 7564.5, NEW, 0.1],
    ["read_refs", 7733.6, 7796.6],
    ["read_stashes", 7815.8, 7972.6, NEW, 0.1],
  ];
  const paint = 7587.2;
  const r = b7Start(ipc, paint, NEW, 0);
  expect(r.stashes).toEqual(ipc[1]!);
  expect(r.refs).toEqual(ipc[0]!);
  expect(r.start).toBe(7316.4);
  expect(paint - r.start).toBeCloseTo(270.8, 6);
});

test("B7 start: the cold run as logged has no read_refs reply before the painted read_stashes, so the rule refuses", () => {
  // cold: 381.1 ms; read_stashes at 3614.6 for 358 ms; read_refs at 3847.8 for 199.6 ms; read_stashes at 4065.8 for 139.9 ms; read_refs at 4497.6 for 98.8 ms; read_stashes at 4614.3 for 141 ms
  const ipc: IpcRecord[] = [
    ["read_stashes", 3614.6, 3972.6, NEW, 0.1],
    ["read_refs", 3847.8, 4047.4],
    ["read_stashes", 4065.8, 4205.7, NEW, 0.1],
    ["read_refs", 4497.6, 4596.4],
    ["read_stashes", 4614.3, 4755.3, NEW, 0.1],
  ];
  expect(() => b7Start(ipc, 3995.7, NEW, 0)).toThrow("B7: no read_refs reply in the step before the send of the painted read_stashes at 3614.6");
});

test("B7 start: the cold run with a poll-chain read_refs after the mark starts at that reply", () => {
  // Constructed: the cold sequence of run.log:144-145 plus one poll-chain read_refs. Its times are not measured.
  const ipc: IpcRecord[] = [
    ["read_refs", 3480, 3600],
    ["read_stashes", 3614.6, 3972.6, NEW, 0.1],
    ["read_refs", 3847.8, 4047.4],
    ["read_stashes", 4065.8, 4205.7, NEW, 0.1],
    ["read_refs", 4497.6, 4596.4],
    ["read_stashes", 4614.3, 4755.3, NEW, 0.1],
  ];
  const r = b7Start(ipc, 3995.7, NEW, 0);
  expect(r.stashes).toEqual(ipc[1]!);
  expect(r.refs).toEqual(ipc[0]!);
  expect(r.start).toBe(3600);
});

test("B7 start: a read_stashes without a reply before the paint refuses", () => {
  expect(() => b7Start([["read_refs", 10, 20], ["read_stashes", 30, null, null, null]], 50, NEW, 0)).toThrow("no applied read_stashes reply before the paint at 50 carries the expected list");
});

// The cases below are constructed. Their times are not measured. requests.ts drops a reply when a later call of the same command was sent first.

test("B7 start: (a) a second read_stashes sent after the first reply and answered after the paint leaves the first one painted", () => {
  const ipc: IpcRecord[] = [
    ["read_refs", 100, 170],
    ["read_stashes", 180, 300, NEW, 0.1],
    ["read_refs", 230, 305],
    ["read_stashes", 310, 420, NEW, 0.1],
  ];
  const r = b7Start(ipc, 320, NEW, 0);
  expect(r.stashes).toEqual(ipc[1]!);
  expect(r.refs).toEqual(ipc[0]!);
  expect(r.start).toBe(170);
});

test("B7 start: (a) twin: a second read_stashes sent before the first reply supersedes it, and its reply comes after the paint, so the rule refuses", () => {
  const ipc: IpcRecord[] = [
    ["read_refs", 100, 170],
    ["read_stashes", 180, 300, NEW, 0.1],
    ["read_refs", 200, 245],
    ["read_stashes", 250, 420, NEW, 0.1],
  ];
  expect(() => b7Start(ipc, 320, NEW, 0)).toThrow("no applied read_stashes reply before the paint at 320 carries the expected list");
});

test("B7 start: (b) an older read_refs answered after the newer one is dropped, so the newer reply is the start", () => {
  const ipc: IpcRecord[] = [
    ["read_refs", 100, 235],
    ["read_refs", 150, 230],
    ["read_stashes", 240, 380, NEW, 0.1],
  ];
  const r = b7Start(ipc, 400, NEW, 0);
  expect(r.refs).toEqual(ipc[1]!);
  expect(r.start).toBe(230);
});

test("B7 start: (c) a superseded read_stashes answered after the newer one and before the paint does not count", () => {
  const ipc: IpcRecord[] = [
    ["read_refs", 20, 90],
    ["read_refs", 95, 140],
    ["read_stashes", 100, 260, NEW, 0.1],
    ["read_stashes", 150, 250, NEW, 0.1],
  ];
  const r = b7Start(ipc, 280, NEW, 0);
  expect(r.stashes).toEqual(ipc[3]!);
  expect(r.refs).toEqual(ipc[1]!);
  expect(r.start).toBe(140);
});

test("B7 start: two applied replies, the first with the old list: the second one painted", () => {
  const ipc: IpcRecord[] = [
    ["read_refs", 100, 170],
    ["read_stashes", 180, 300, OLD, 0.1],
    ["read_refs", 320, 390],
    ["read_stashes", 400, 520, NEW, 0.1],
  ];
  const r = b7Start(ipc, 540, NEW, 0);
  expect(r.stashes).toEqual(ipc[3]!);
  expect(r.refs).toEqual(ipc[2]!);
  expect(r.start).toBe(390);
});

test("B7 start: two applied replies, the first with the expected list: the first one painted", () => {
  const ipc: IpcRecord[] = [
    ["read_refs", 100, 170],
    ["read_stashes", 180, 300, NEW, 0.1],
    ["read_refs", 320, 390],
    ["read_stashes", 400, 520, NEW, 0.1],
  ];
  const r = b7Start(ipc, 540, NEW, 0);
  expect(r.stashes).toEqual(ipc[1]!);
  expect(r.start).toBe(170);
});

test("B7 start: an applied reply that is no list result does not count", () => {
  const ipc: IpcRecord[] = [
    ["read_refs", 100, 170],
    ["read_stashes", 180, 300, "none", 0.1],
  ];
  expect(() => b7Start(ipc, 320, NEW, 0)).toThrow("carries the expected list");
});

test("B7 start: an applied reply before the match without a parsed list refuses", () => {
  const ipc: IpcRecord[] = [
    ["read_refs", 100, 170],
    ["read_stashes", 180, 300, null, null],
    ["read_refs", 320, 390],
    ["read_stashes", 400, 520, NEW, 0.1],
  ];
  expect(() => b7Start(ipc, 540, NEW, 0)).toThrow("has no recorded list");
});

test("B7 start: a superseded last read_refs reply before the painted send refuses", () => {
  const ipc: IpcRecord[] = [
    ["read_refs", 100, 170],
    ["read_refs", 160, 400],
    ["read_stashes", 180, 300, NEW, 0.1],
  ];
  expect(() => b7Start(ipc, 320, NEW, 0)).toThrow("is superseded");
});

test("B7 start: g1 run 4: the poll-chain read_refs sent before the mark starts B7", () => {
  // The send and reply times come from the g1 run 4 log. The read_refs reply time 11949 is constructed: the log has no reply time for it.
  const list = Array.from({ length: 200 }, (_, i) => i.toString(16).padStart(40, "0"));
  const ipc: IpcRecord[] = [
    ["read_workspace", 11696.8, 11849.1],
    ["read_refs", 11862, 11949],
    ["read_submodule_work", 11862.6, 11950],
    ["read_stashes", 11949.9, 12046.7, list, 0.2],
    ["read_workspace", 12021.7, null],
    ["open_history", 12022.3, null],
  ];
  const r = b7Start(ipc, 12060, list, 11900);
  expect(r.stashes).toEqual(ipc[3]!);
  expect(r.refs).toEqual(ipc[1]!);
  expect(r.start).toBe(11949);
});

test("B7 start: a reply with the expected list before the mark does not count", () => {
  // Constructed: the reply at 300 is from two steps earlier and carries the same list.
  const ipc: IpcRecord[] = [
    ["read_refs", 100, 170],
    ["read_stashes", 180, 300, NEW, 0.1],
    ["read_refs", 320, 390],
    ["read_stashes", 400, 520, NEW, 0.1],
  ];
  const r = b7Start(ipc, 540, NEW, 310);
  expect(r.stashes).toEqual(ipc[3]!);
  expect(r.start).toBe(390);
});
