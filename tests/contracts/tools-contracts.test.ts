// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T011 (part): the feature 018 schemas of contract Δ1 `readCommandLog` and `clearCommandLog`, Δ4 `checkUpdate`, and Δ6 `http.proxy` (data-model §1, §4).
// Control mutation: widen the `version` pattern to allow a leading zero. The leading-zero cases turn red.

import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { printOrigin } from "../origin";
import * as log from "../../src/contracts/command-log";
import { ReadGitSettingsResult } from "../../src/contracts/envelope";
import { WORKBENCH_UNAVAILABLE_REASONS } from "../../src/contracts/errors";
import * as update from "../../src/contracts/update-check";

printOrigin("../../src/contracts/command-log.ts", import.meta.dir);
printOrigin("../../src/contracts/update-check.ts", import.meta.dir);
printOrigin("../../src/contracts/envelope.ts", import.meta.dir);

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) => schema.safeParse(value).success;
const check = (overrides: Record<string, unknown>) => ok(update.CheckUpdateRequest, { owner: "auric", repository: "arbareto", version: "0.1.6", preview: true, ...overrides });

describe("Δ4 checkUpdate request", () => {
  test("a valid request passes", () => expect(check({})).toBe(true));
  test.each(["0.1.6", "10.20.30", "0.0.0"])("version %s passes", (version) => expect(check({ version })).toBe(true));
  test.each(["01.1.6", "0.01.6", "0.1.06", "00.0.0", "v0.1.6", "0.1", "0.1.6.1", "0.1.6-rc1", " 0.1.6", "0.1.6\n", ""])("version %j is refused", (version) => expect(check({ version })).toBe(false));
  test.each(["a", "A-b_c.d", "x".repeat(100)])("owner %j passes", (owner) => expect(check({ owner, repository: owner })).toBe(true));
  test.each(["", "x".repeat(101), "a/b", "a b", "ä", "a?b", "a%2fb"])("owner and repository %j are refused", (name) => {
    expect(check({ owner: name })).toBe(false);
    expect(check({ repository: name })).toBe(false);
  });
  test("preview is a boolean, and no other field passes", () => {
    expect(check({ preview: "true" })).toBe(false);
    expect(check({ url: "https://example.invalid" })).toBe(false);
  });
});

describe("Δ4 checkUpdate result", () => {
  test("the codes are a closed enum", () => expect([...update.UPDATE_CHECK_CODES]).toEqual(["NETWORK", "TIMEOUT", "REDIRECT", "HTTP_STATUS", "TOO_LARGE", "BAD_RESPONSE"]));
  test.each([
    [{ result: "upToDate" }, true],
    [{ result: "available", version: "0.2.0" }, true],
    [{ result: "available", version: "0.02.0" }, false],
    [{ result: "failed", code: "TIMEOUT" }, true],
    [{ result: "failed", code: "HTTP_STATUS", status: 403 }, true],
    [{ result: "failed", code: "HTTP_STATUS" }, false],
    [{ result: "failed", code: "TIMEOUT", status: 500 }, false],
    [{ result: "failed", code: "OTHER" }, false],
    [{ result: "notChecked" }, false],
    [{ result: "skipped", reason: "off" }, false],
  ])("%j gives %p", (value, expected) => expect(ok(update.UpdateCheckResult, value)).toBe(expected));
  test("the bounds are 1 MiB and 10 s", () => {
    expect(update.RELEASE_LIST_BYTES).toBe(1_048_576);
    expect(update.UPDATE_CHECK_DEADLINE_MS).toBe(10_000);
  });
});

describe("Δ1 command log", () => {
  const record = (overrides: Record<string, unknown> = {}) => ({
    sequence: 1,
    startedAt: 1_765_000_000_000,
    repository: null,
    wslDistro: null,
    script: null,
    arguments: ["status"],
    hiddenArguments: 0,
    hiddenCharacters: [0],
    policy: "read",
    end: "exited",
    exitCode: 0,
    durationMs: 3,
    ...overrides,
  });
  test("a record passes, and the end is a closed enum", () => {
    expect(ok(log.CommandRecord, record())).toBe(true);
    for (const end of log.COMMAND_ENDS) expect(ok(log.CommandRecord, record({ end }))).toBe(true);
    expect(ok(log.CommandRecord, record({ end: "killed" }))).toBe(false);
    expect(ok(log.CommandRecord, record({ policy: "shell" }))).toBe(false);
  });
  test("the cuts bound each argument and the total", () => {
    expect(ok(log.CommandRecord, record({ arguments: ["a".repeat(1024)] }))).toBe(true);
    expect(ok(log.CommandRecord, record({ arguments: ["a".repeat(1025)] }))).toBe(false);
    expect(ok(log.CommandRecord, record({ arguments: Array(4).fill("a".repeat(1024)), hiddenCharacters: [0, 0, 0, 0] }))).toBe(true);
    expect(ok(log.CommandRecord, record({ arguments: [...Array(4).fill("a".repeat(1024)), "b"], hiddenCharacters: [0, 0, 0, 0, 0] }))).toBe(false);
    expect(ok(log.CommandRecord, record({ hiddenCharacters: [] }))).toBe(false);
  });
  test("readCommandLog takes a non-negative integer `after` only", () => {
    expect(ok(log.ReadCommandLogPayload, { after: 0 })).toBe(true);
    for (const after of [-1, 1.5, "1", null]) expect(ok(log.ReadCommandLogPayload, { after })).toBe(false);
    expect(ok(log.ReadCommandLogPayload, {})).toBe(false);
    expect(ok(log.ClearCommandLogPayload, {})).toBe(true);
    expect(ok(log.ClearCommandLogPayload, { all: true })).toBe(false);
    expect(ok(log.ClearCommandLogResult, { cleared: true })).toBe(true);
  });
  test("the ring holds 1,000 records", () => {
    expect(log.COMMAND_LOG_RECORDS).toBe(1000);
    expect(ok(log.ReadCommandLogResult, { records: Array(1001).fill(record()), firstSequence: 1, lastSequence: 1001 })).toBe(false);
  });
});

describe("Δ6 http.proxy", () => {
  test("credentials-in-value is a read-only reason and an unavailable reason", () => {
    expect<readonly string[]>(WORKBENCH_UNAVAILABLE_REASONS).toContain("credentials-in-value");
    const json = JSON.stringify(z.toJSONSchema(ReadGitSettingsResult));
    expect(json).toContain("credentials-in-value");
  });
});
