// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T011 (part): the feature 018 schemas of contract Δ1 `readCommandLog` and `clearCommandLog`, Δ3 `saveTextFile`, Δ4 `checkUpdate`, and Δ6 `http.proxy` (data-model §1, §4).
// T018 (operation part): the service answers `readCommandLog` and `clearCommandLog` from its command log.
// Control mutation: widen the `version` pattern to allow a leading zero. The leading-zero cases turn red.
// Control mutation (T018): the `readCommandLog` handler reads with `after` 0. The "after" case turns red.
// Control mutation (T018): the `clearCommandLog` handler skips `clear()`. The "clear" case turns red.

import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { printOrigin } from "../origin";
import * as log from "../../src/contracts/command-log";
import { ReadGitSettingsResult, validateRequest } from "../../src/contracts/envelope";
import { OPERATIONS, SHELL_ONLY } from "../../src/contracts/operations";
import { createCommandLog, type CommandLog } from "../../src/git-service/command-log";
import { createSession, type SessionOptions } from "../../src/git-service/session";
import { encodeFrame, type Frame } from "../../src/git-service/transport";
import { PIPE_FRAME_BYTES, READ_DEADLINE_MS } from "../../src/contracts/limits";
import type { UpdateFetch } from "../../src/git-service/update-check";
import { WORKBENCH_UNAVAILABLE_REASONS } from "../../src/contracts/errors";
import * as update from "../../src/contracts/update-check";

printOrigin("../../src/contracts/command-log.ts", import.meta.dir);
printOrigin("../../src/contracts/update-check.ts", import.meta.dir);
printOrigin("../../src/contracts/envelope.ts", import.meta.dir);
printOrigin("../../src/git-service/session.ts", import.meta.dir);
printOrigin("../../src/git-service/command-log.ts", import.meta.dir);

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
    [{ result: "available", version: `0.0.${"1".repeat(28)}` }, true],
    [{ result: "available", version: `0.0.${"1".repeat(29)}` }, false],
    [{ result: "failed", code: "TIMEOUT" }, true],
    [{ result: "failed", code: "HTTP_STATUS", status: 403 }, true],
    [{ result: "failed", code: "HTTP_STATUS" }, false],
    [{ result: "failed", code: "TIMEOUT", status: 500 }, false],
    [{ result: "failed", code: "OTHER" }, false],
    [{ result: "notChecked" }, false],
    [{ result: "skipped", reason: "off" }, false],
  ])("%j gives %p", (value, expected) => expect(ok(update.UpdateCheckResult, value)).toBe(expected));
  test("the bounds are 4 MiB and 10 s", () => {
    expect(update.RELEASE_LIST_BYTES).toBe(4_194_304);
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
    expect(ok(log.ReadCommandLogResult, { records: Array(1001).fill(record()), cut: false, firstSequence: 1, lastSequence: 1001 })).toBe(false);
  });
  test("the result needs a boolean `cut`, and a cut result can hold no records", () => {
    expect(log.COMMAND_LOG_RESULT_BYTES).toBe(8 * 1024 * 1024);
    expect(ok(log.ReadCommandLogResult, { records: [record()], cut: false, firstSequence: 1, lastSequence: 1 })).toBe(true);
    expect(ok(log.ReadCommandLogResult, { records: [], cut: true, firstSequence: 1, lastSequence: 1 })).toBe(true);
    for (const cut of [undefined, null, 0, "false"]) expect(ok(log.ReadCommandLogResult, { records: [], cut, firstSequence: 1, lastSequence: 1 })).toBe(false);
  });
});

describe("Δ6 http.proxy", () => {
  test("credentials-in-value is a read-only reason and an unavailable reason", () => {
    expect<readonly string[]>(WORKBENCH_UNAVAILABLE_REASONS).toContain("credentials-in-value");
    const json = JSON.stringify(z.toJSONSchema(ReadGitSettingsResult));
    expect(json).toContain("credentials-in-value");
  });
});

// T046 and T012 (update part): contract Δ3 and Δ4, plan.md D8, and the 2026-12-11 Δ4 note.
describe("Δ3 and Δ4 update operations", () => {
  const envelope = (operation: string, payload: unknown) => ({ version: 1, sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), operation, payload });
  const FACTS = { owner: "auric", repository: "arbareto", version: "0.1.7", preview: true };

  test("the shell answers readUpdateStatus and setUpdateCheck, and the service gets checkForUpdate", () => {
    expect(OPERATIONS).toEqual(expect.arrayContaining(["checkForUpdate", "readUpdateStatus", "setUpdateCheck"]));
    expect(SHELL_ONLY).toEqual(expect.arrayContaining(["readUpdateStatus", "setUpdateCheck"]));
    expect(SHELL_ONLY).not.toContain("checkForUpdate");
    expect(OPERATIONS).not.toContain("checkUpdate");
  });

  test("the renderer sends an empty checkForUpdate payload, and only the service side takes the build facts", () => {
    expect(validateRequest(envelope("checkForUpdate", {}), "renderer").ok).toBe(true);
    for (const payload of [{ owner: "attacker" }, FACTS]) expect(validateRequest(envelope("checkForUpdate", payload), "renderer")).toEqual({ ok: false, code: "INVALID_REQUEST" });
    expect(validateRequest(envelope("checkForUpdate", FACTS), "service").ok).toBe(true);
    expect(validateRequest(envelope("checkForUpdate", {}), "service")).toEqual({ ok: false, code: "INVALID_REQUEST" });
  });

  test("setUpdateCheck takes one boolean, and the service never gets the two shell operations", () => {
    expect(validateRequest(envelope("setUpdateCheck", { enabled: false }), "renderer").ok).toBe(true);
    expect(validateRequest(envelope("setUpdateCheck", { enabled: "yes" }), "renderer").ok).toBe(false);
    expect(validateRequest(envelope("readUpdateStatus", {}), "renderer").ok).toBe(true);
    for (const operation of ["readUpdateStatus", "setUpdateCheck"]) expect(validateRequest(envelope(operation, { enabled: true }), "service")).toEqual({ ok: false, code: "UNKNOWN_OPERATION" });
  });

  test("openReleaseLink target tag needs a version of the FR-033 form", () => {
    expect(validateRequest(envelope("openReleaseLink", { target: "tag", version: "0.1.8" }), "renderer").ok).toBe(true);
    for (const payload of [{ target: "tag" }, { target: "tag", version: "v0.1.8" }, { target: "tag", version: "0.1.8/../x" }, { target: "tag-source", version: "0.1.8" }]) {
      expect(validateRequest(envelope("openReleaseLink", payload), "renderer").ok).toBe(false);
    }
  });

  test("data-model §4 status values", () => {
    for (const value of [{ result: "notChecked" }, { result: "failed", code: "NO_RESULT" }, { result: "skipped", reason: "off" }, { result: "skipped", reason: "local" }, { result: "upToDate" }, { result: "available", version: "0.1.8" }, { result: "failed", code: "TIMEOUT" }]) {
      expect(ok(update.UpdateStatus, value)).toBe(true);
    }
    for (const value of [{ result: "skipped" }, { result: "skipped", reason: "other" }, { result: "notChecked", reason: "off" }]) expect(ok(update.UpdateStatus, value)).toBe(false);
  });

  test("the service runs checkForUpdate with the injected fetch and answers the result", async () => {
    const urls: string[] = [];
    const fetch: UpdateFetch = async (url) => {
      urls.push(url);
      return new Response(JSON.stringify([{ tag_name: "v0.1.8", draft: false, prerelease: true }]), { status: 200 });
    };
    const responses: { requestId: string | null; state: string; code?: string; result?: unknown }[] = [];
    const session = createSession({
      writer: { write: (frame) => void ("response" in frame && responses.push(frame.response as (typeof responses)[number])), flush: async () => {} },
      runner: { closeJob: () => {}, release: () => {}, receive: () => false } as unknown as SessionOptions["runner"],
      fail: () => {},
      fetch,
    });
    const send = (frame: object) => session.receive({ type: "frame", body: new TextEncoder().encode(JSON.stringify(frame)) });
    send({
      kind: "handshake",
      handshake: { version: 1, restarted: false, platformScope: "other", osBuild: 26200, webView2Version: "140.0.0.0", buildIdentity: { version: "0.1.7", commit: "0".repeat(40), channel: "preview" }, markers: [], unloadedMarkers: 0, damagedMarkers: [], trustRecords: [] },
    });
    const sessionId = session.sessionId as string;
    const ask = async (payload: unknown) => {
      const requestId = crypto.randomUUID();
      send({ kind: "public", request: { version: 1, sessionId, requestId, operation: "checkForUpdate", payload } });
      const deadline = Date.now() + READ_DEADLINE_MS;
      for (;;) {
        const found = responses.find((r) => r.requestId === requestId && r.state !== "running");
        if (found !== undefined) return found;
        if (Date.now() > deadline) throw new Error(`no response for ${requestId}`);
        await Bun.sleep(10);
      }
    };
    expect(await ask({})).toMatchObject({ state: "rejected", code: "INVALID_REQUEST" });
    expect(urls).toEqual([]);
    expect(await ask(FACTS)).toMatchObject({ state: "succeeded", result: { result: "available", version: "0.1.8" } });
    expect(urls).toEqual(["https://api.github.com/repos/auric/arbareto/releases?per_page=100"]);
  });
});

// T011 (Δ3 part) and T018: contract Δ1 and Δ3 registration, the 8 MiB `saveTextFile` bound, and the service answers.
describe("Δ1 and Δ3 command log operations", () => {
  const envelope = (operation: string, payload: unknown) => ({ version: 1, sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), operation, payload });
  const save = (text: string, suggestedName = log.SAVE_TEXT_FILE_NAME) => validateRequest(envelope("saveTextFile", { text, suggestedName }), "renderer");

  test("the service gets readCommandLog and clearCommandLog, and only the shell gets saveTextFile", () => {
    expect(OPERATIONS).toEqual(expect.arrayContaining(["readCommandLog", "clearCommandLog", "saveTextFile"]));
    expect(SHELL_ONLY).toContain("saveTextFile");
    for (const operation of ["readCommandLog", "clearCommandLog"]) expect(SHELL_ONLY).not.toContain(operation);
    expect(validateRequest(envelope("readCommandLog", { after: 3 }), "service").ok).toBe(true);
    expect(validateRequest(envelope("clearCommandLog", {}), "service").ok).toBe(true);
    expect(validateRequest(envelope("saveTextFile", { text: "", suggestedName: log.SAVE_TEXT_FILE_NAME }), "service")).toEqual({ ok: false, code: "UNKNOWN_OPERATION" });
  });

  test("saveTextFile takes at most 8 MiB of UTF-8 bytes and the fixed suggested name only", () => {
    expect(log.SAVE_TEXT_FILE_BYTES).toBe(8 * 1024 * 1024);
    expect(ok(log.SaveTextFilePayload, { text: "a".repeat(log.SAVE_TEXT_FILE_BYTES), suggestedName: log.SAVE_TEXT_FILE_NAME })).toBe(true);
    expect(ok(log.SaveTextFilePayload, { text: "a".repeat(log.SAVE_TEXT_FILE_BYTES + 1), suggestedName: log.SAVE_TEXT_FILE_NAME })).toBe(false);
    // U+00E9 takes 2 UTF-8 bytes, so half the bound in code points fills it.
    expect(ok(log.SaveTextFilePayload, { text: "\u00e9".repeat(log.SAVE_TEXT_FILE_BYTES / 2), suggestedName: log.SAVE_TEXT_FILE_NAME })).toBe(true);
    expect(ok(log.SaveTextFilePayload, { text: "\u00e9".repeat(log.SAVE_TEXT_FILE_BYTES / 2) + "a", suggestedName: log.SAVE_TEXT_FILE_NAME })).toBe(false);
    expect(save("git status").ok).toBe(true);
    for (const name of ["other.txt", "", "..\\git-command-log.txt"]) expect(save("git status", name)).toEqual({ ok: false, code: "INVALID_REQUEST" });
    expect(validateRequest(envelope("saveTextFile", { text: "git status", suggestedName: log.SAVE_TEXT_FILE_NAME, path: "C:\\x.txt" }), "renderer")).toEqual({ ok: false, code: "INVALID_REQUEST" });
  });

  test("saveTextFile results: saved with a path, canceled, and failed with a Windows error", () => {
    for (const value of [{ result: "saved", path: "C:\\work\\git-command-log.txt" }, { result: "canceled" }, { result: "failed", code: 5 }, { result: "failed", code: null }]) expect(ok(log.SaveTextFileResult, value)).toBe(true);
    for (const value of [{ result: "saved" }, { result: "saved", path: "relative.txt" }, { result: "failed" }, { result: "failed", code: "ACCESS_DENIED" }, { result: "canceled", path: "C:\\x" }]) expect(ok(log.SaveTextFileResult, value)).toBe(false);
  });

  // `frameBytes`: the `encodeFrame` length of the response frame, or null when `encodeFrame` refuses it.
  type Answer = { requestId: string | null; state: string; code?: string; result?: unknown; frameBytes?: number | null };
  const frameBytes = (frame: Frame) => {
    try {
      return encodeFrame(frame).length;
    } catch {
      return null;
    }
  };
  function session(commandLog: CommandLog) {
    const responses: Answer[] = [];
    const s = createSession({
      writer: { write: (frame) => void ("response" in frame && responses.push({ ...(frame.response as Answer), frameBytes: frameBytes(frame) })), flush: async () => {} },
      runner: { closeJob: () => {}, release: () => {}, receive: () => false } as unknown as SessionOptions["runner"],
      fail: () => {},
      commandLog,
    });
    const send = (frame: object) => s.receive({ type: "frame", body: new TextEncoder().encode(JSON.stringify(frame)) });
    send({
      kind: "handshake",
      handshake: { version: 1, restarted: false, platformScope: "other", osBuild: 26200, webView2Version: "140.0.0.0", buildIdentity: { version: "0.1.7", commit: "0".repeat(40), channel: "preview" }, markers: [], unloadedMarkers: 0, damagedMarkers: [], trustRecords: [] },
    });
    const sessionId = s.sessionId as string;
    return async (operation: string, payload: unknown): Promise<Answer> => {
      const requestId = crypto.randomUUID();
      send({ kind: "public", request: { version: 1, sessionId, requestId, operation, payload } });
      const deadline = Date.now() + READ_DEADLINE_MS;
      for (;;) {
        const found = responses.find((r) => r.requestId === requestId && r.state !== "running" && r.state !== "accepted");
        if (found !== undefined) return found;
        if (Date.now() > deadline) throw new Error(`no response for ${requestId}`);
        await Bun.sleep(10);
      }
    };
  }
  // Three ended records with sequences 1 to 3.
  function filled(): CommandLog {
    const commandLog = createCommandLog();
    for (const args of [["status"], ["log", "-1"], ["fetch", "origin"]]) commandLog.end(commandLog.begin({ arguments: args, environmentPolicy: "read" }, { repository: "C:\\work\\repo", wslDistro: null }), "exited", 0);
    return commandLog;
  }
  const sequences = (answer: Answer) => (answer.result as { records: { sequence: number }[] }).records.map((r) => r.sequence);

  test("readCommandLog answers the records above after, newest first, with firstSequence and lastSequence", async () => {
    const ask = session(filled());
    const all = await ask("readCommandLog", { after: 0 });
    expect(all).toMatchObject({ state: "succeeded", result: { firstSequence: 1, lastSequence: 3 } });
    expect(log.ReadCommandLogResult.safeParse(all.result).success).toBe(true);
    expect(sequences(all)).toEqual([3, 2, 1]);
    expect((all.result as { records: { arguments: string[] }[] }).records[0]!.arguments).toEqual(["fetch", "origin"]);
    const after = await ask("readCommandLog", { after: 2 });
    expect(after).toMatchObject({ state: "succeeded", result: { firstSequence: 1, lastSequence: 3 } });
    expect(sequences(after)).toEqual([3]);
    expect(sequences(await ask("readCommandLog", { after: 3 }))).toEqual([]);
    expect(await ask("readCommandLog", { after: -1 })).toMatchObject({ state: "rejected", code: "INVALID_REQUEST" });
  });

  test("clearCommandLog empties the records and keeps the sequence counter", async () => {
    const commandLog = filled();
    const ask = session(commandLog);
    expect(await ask("clearCommandLog", {})).toMatchObject({ state: "succeeded", result: { cleared: true } });
    const cleared = await ask("readCommandLog", { after: 0 });
    expect(cleared).toMatchObject({ state: "succeeded", result: { records: [], firstSequence: 4, lastSequence: 3 } });
    commandLog.begin({ arguments: ["status"], environmentPolicy: "read" }, { repository: null, wslDistro: null });
    expect(sequences(await ask("readCommandLog", { after: 0 }))).toEqual([4]);
    expect(await ask("clearCommandLog", { all: true })).toMatchObject({ state: "rejected", code: "INVALID_REQUEST" });
  });

  test("an empty log answers no records, firstSequence 1, and lastSequence 0", async () => {
    const ask = session(createCommandLog());
    expect(await ask("readCommandLog", { after: 0 })).toMatchObject({ state: "succeeded", result: { records: [], cut: false, firstSequence: 1, lastSequence: 0 } });
  });

  test("a full ring of the largest records answers succeeded with cut, within the result bound and the pipe frame", async () => {
    // U+0001 encodes as 6 JSON bytes, so 1,000 records of 4 × 1,024 such characters need about 24 MB.
    const commandLog = createCommandLog();
    for (let i = 0; i < log.COMMAND_LOG_RECORDS; i++) commandLog.begin({ arguments: Array(4).fill("\u0001".repeat(log.COMMAND_ARGUMENT_UNITS)), environmentPolicy: "read" }, { repository: null, wslDistro: null });
    const answer = await session(commandLog)("readCommandLog", { after: 0 });
    const result = answer.result as { cut: boolean; firstSequence: number; lastSequence: number };
    // Small facts only: a failed matcher prints its received value, and the result can be 24 MB.
    expect({ state: answer.state, cut: result.cut, first: result.firstSequence, last: result.lastSequence }).toEqual({ state: "succeeded", cut: true, first: 1, last: 1000 });
    expect(log.ReadCommandLogResult.safeParse(answer.result).success).toBe(true);
    const kept = sequences(answer);
    expect(kept.length).toBeLessThan(1000);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept).toEqual(Array.from({ length: kept.length }, (_, i) => 1000 - i));
    expect(Buffer.byteLength(JSON.stringify(answer.result))).toBeLessThanOrEqual(log.COMMAND_LOG_RESULT_BYTES);
    expect(answer.frameBytes).not.toBeNull();
    expect(answer.frameBytes!).toBeLessThanOrEqual(PIPE_FRAME_BYTES);
  });
});
