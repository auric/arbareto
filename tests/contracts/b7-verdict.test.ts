// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// 012 SC-010 B7 retained over runs 1 to 10 (user decision 2026-12-03, specs/012-revert-from-history/research.md R7 "User decisions (2026-12-03)").

import { expect, test } from "bun:test";
import { printOrigin } from "../origin";
import { b7Verdict, B7VerdictError } from "../windows/perf-memory";

printOrigin("../windows/perf-memory.ts", import.meta.dir);

// R7 "B7 margins (2026-12-03)": the T094 session on copy m3, runs 1 to 10, MiB. Runs 3 and 5 keep more than 32 MiB.
const T094 = [21.3, -20.2, 39.4, 14.8, 47.5, 6.5, 30.8, 4.2, 1.8, 27.1];

test("B7: the T094 session passes, with median 18.05 MiB and max 47.5 MiB", () => {
  const v = b7Verdict(T094);
  expect(v.median).toBeCloseTo(18.05, 10);
  expect(v.max).toBe(47.5);
  expect(v.pass).toBe(true);
  expect(v.reasons).toEqual([]);
});

test("B7: the T094 values plus 20 MiB each fail on the median", () => {
  const v = b7Verdict(T094.map((x) => x + 20));
  expect(v.median).toBeCloseTo(38.05, 10);
  expect(v.pass).toBe(false);
  expect(v.reasons.length).toBeGreaterThan(0);
});

test("B7: one run at 70 MiB fails on the max while the median passes", () => {
  const v = b7Verdict(T094.map((x) => (x === 47.5 ? 70 : x)));
  expect(v.median).toBeCloseTo(18.05, 10);
  expect(v.max).toBe(70);
  expect(v.pass).toBe(false);
  expect(v.reasons.length).toBe(1);
});

test("B7: a median of exactly 32 MiB and a max of exactly 64 MiB pass", () => {
  const v = b7Verdict([0, 0, 0, 0, 32, 32, 32, 32, 32, 64]);
  expect(v.median).toBe(32);
  expect(v.max).toBe(64);
  expect(v.pass).toBe(true);
});

test("B7: 9 values, 11 values, or a value that is not finite are refused", () => {
  expect(() => b7Verdict(T094.slice(0, 9))).toThrow(B7VerdictError);
  expect(() => b7Verdict([...T094, 0])).toThrow(B7VerdictError);
  expect(() => b7Verdict(T094.map((x, i) => (i === 0 ? Number.NaN : x)))).toThrow(B7VerdictError);
  expect(() => b7Verdict(T094.map((x, i) => (i === 0 ? Number.POSITIVE_INFINITY : x)))).toThrow(B7VerdictError);
});
