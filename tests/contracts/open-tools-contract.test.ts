// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 T011: the schemas of `openTerminal`, `openRepositoryFolder`, `readToolSettings`, `setTerminal`, and the `saveTextFile` bound (contract Δ1 to Δ3).

import { describe, expect, test } from "bun:test";
import { ProcessReply, ProcessRequest } from "../../src/contracts/channel";
import { SAVE_TEXT_FILE_BYTES, SAVE_TEXT_FILE_NAME, SaveTextFilePayload } from "../../src/contracts/command-log";
import { validateRequest } from "../../src/contracts/envelope";
import { ERROR_CODES_BY_CATEGORY } from "../../src/contracts/errors";
import { fontNameRefusal } from "../../src/contracts/font-name";
import { OpenRepositoryFolderResult, OpenTerminalResult, TERMINALS, ToolSettings } from "../../src/contracts/tools";
import { printOrigin } from "../origin";
import FONT_NAMES from "../vectors/font-names.json";

printOrigin("../../src/contracts/tools.ts", import.meta.dir);
printOrigin("../../src/contracts/channel.ts", import.meta.dir);

const ID = "0f0f0f0f-0000-4000-8000-000000000001";
const ok = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) => schema.safeParse(value).success;
const envelope = (operation: string, payload: unknown, target: object = {}) => ({ version: 1, sessionId: ID, requestId: ID, operation, ...target, payload });
const fonts = { uiSize: null, codeSize: null, codeFont: null };
const code = (request: unknown, side: "renderer" | "service") => {
  const result = validateRequest(request, side);
  return result.ok ? "ok" : result.code;
};

describe("Δ1 and Δ3 renderer operations", () => {
  test.each(["openTerminal", "openRepositoryFolder"])("%s takes a repository and nothing else", (operation) => {
    for (const side of ["renderer", "service"] as const) {
      expect(code(envelope(operation, {}, { repositoryId: ID }), side)).toBe("ok");
      expect(code(envelope(operation, {}), side)).toBe("INVALID_REQUEST");
      for (const extra of [{ program: "cmd.exe" }, { folder: "C:\\repo" }, { arguments: ["/c"] }, { terminal: "pwsh" }]) expect(code(envelope(operation, extra, { repositoryId: ID }), side)).toBe("INVALID_REQUEST");
    }
  });
  test("setTerminal takes one of four names, and the service gets no settings operation", () => {
    expect([...TERMINALS]).toEqual(["windowsTerminal", "pwsh", "windowsPowerShell", "gitBash"]);
    for (const terminal of TERMINALS) expect(code(envelope("setTerminal", { terminal }), "renderer")).toBe("ok");
    for (const payload of [{ terminal: "cmd.exe" }, { terminal: "C:\\a.exe" }, {}, { terminal: "pwsh", path: "x" }]) expect(code(envelope("setTerminal", payload), "renderer")).toBe("INVALID_REQUEST");
    expect(code(envelope("readToolSettings", {}), "renderer")).toBe("ok");
    expect(code(envelope("setTerminal", { terminal: "pwsh" }), "service")).toBe("UNKNOWN_OPERATION");
    expect(code(envelope("readToolSettings", {}), "service")).toBe("UNKNOWN_OPERATION");
    expect(ok(ToolSettings, { terminal: "pwsh", fonts, updateCheck: false })).toBe(true);
    expect(ok(ToolSettings, { terminal: "cmd", fonts, updateCheck: false })).toBe(false);
    expect(ok(ToolSettings, { terminal: "pwsh", updateCheck: false })).toBe(false);
  });
  // The shell answers a bad name with its own code, so the envelope takes any text.
  test("setFonts takes whole sizes of 10 to 20, and any font name text", () => {
    for (const size of [null, 10, 20]) expect(code(envelope("setFonts", { ...fonts, uiSize: size, codeSize: size }), "renderer")).toBe("ok");
    for (const size of [9, 21, 12.5, "12", undefined]) {
      expect(code(envelope("setFonts", { ...fonts, uiSize: size }), "renderer")).toBe("INVALID_REQUEST");
      expect(code(envelope("setFonts", { ...fonts, codeSize: size }), "renderer")).toBe("INVALID_REQUEST");
    }
    expect(code(envelope("setFonts", { ...fonts, codeFont: "a;b" }), "renderer")).toBe("ok");
    expect(code(envelope("setFonts", fonts), "service")).toBe("UNKNOWN_OPERATION");
  });
  test.each(FONT_NAMES.filter((v) => v.name !== null))("the font name %j", ({ name, refusal }) => expect<unknown>(fontNameRefusal(name!)).toEqual(refusal));
  test("each refusal value is closed", () => {
    expect([...ERROR_CODES_BY_CATEGORY.tools]).toEqual(["PROGRAM_MISSING", "FOLDER_MISSING", "FOLDER_REFUSED", "START_FAILED", "SETTINGS_NOT_SAVED"]);
    for (const value of [{ program: "wt.exe", searched: null }, { program: "git-bash.exe", searched: "C:\\Git\\git-bash.exe" }, { path: "C:\\repo" }, { path: "C:\\repo", program: "wt.exe" }, { program: "wsl.exe", code: 5 }]) expect(ok(OpenTerminalResult, value)).toBe(true);
    for (const value of [{ program: "wt.exe" }, { program: "cmd.exe", searched: null }, { program: "wt.exe", code: -1 }, { code: 5 }]) expect(ok(OpenTerminalResult, value)).toBe(false);
    for (const value of [{ path: "C:\\repo" }, { code: 5 }]) expect(ok(OpenRepositoryFolderResult, value)).toBe(true);
    expect(ok(OpenRepositoryFolderResult, { code: 0x1_0000_0000 })).toBe(false);
  });
});

describe("Δ2 process requests", () => {
  const call = { type: "openTerminal", callId: ID };
  const windows = { ...call, folder: "C:\\a b;c", kind: "windows" };
  const wsl = { ...call, folder: "\\\\wsl.localhost\\Ubuntu\\a", kind: "wsl", distro: "Ubuntu", linuxPath: "/a" };
  test("the WSL fields come with kind wsl only, and no request names the Git root", () => {
    for (const request of [windows, wsl]) expect(ok(ProcessRequest, request)).toBe(true);
    for (const request of [
      { ...windows, distro: "Ubuntu", linuxPath: "/a" },
      { ...windows, gitRoot: "C:\\Git" },
      { ...wsl, kind: "windows" },
      { ...call, folder: wsl.folder, kind: "wsl", distro: "Ubuntu" },
      { ...wsl, linuxPath: "a" },
      { ...windows, program: "cmd.exe" },
      { ...windows, arguments: [] },
    ])
      expect(ok(ProcessRequest, request)).toBe(false);
    expect(ok(ProcessRequest, { type: "openFolder", callId: ID, folder: "C:\\repo" })).toBe(true);
    expect(ok(ProcessRequest, { type: "openFolder", callId: ID, folder: "C:\\repo", verb: "open" })).toBe(false);
  });
  test("the replies are closed", () => {
    for (const reply of [{ result: "started" }, { result: "folderMissing" }, { result: "programMissing", program: "wt.exe", searched: null }, { result: "folderRefused", program: "wt.exe" }, { result: "startFailed", program: "wt.exe", code: 2 }]) expect(ok(ProcessReply, { ...call, ...reply })).toBe(true);
    for (const reply of [{ result: "opened" }, { result: "programMissing", program: "wt.exe" }, { result: "folderRefused" }, { result: "startFailed", code: 2 }]) expect(ok(ProcessReply, { ...call, ...reply })).toBe(false);
    for (const reply of [{ result: "folderRefused" }, { result: "startFailed", code: 2 }]) expect(ok(ProcessReply, { type: "openFolder", callId: ID, ...reply })).toBe(true);
    expect(ok(ProcessReply, { type: "openFolder", callId: ID, result: "programMissing", program: "wt.exe", searched: null })).toBe(false);
  });
});

test("Δ3 saveTextFile takes at most 8 MiB of UTF-8 text and only the fixed name", () => {
  expect(SAVE_TEXT_FILE_BYTES).toBe(8_388_608);
  const payload = (text: string, suggestedName: string = SAVE_TEXT_FILE_NAME) => ok(SaveTextFilePayload, { text, suggestedName });
  expect(payload("a".repeat(SAVE_TEXT_FILE_BYTES))).toBe(true);
  expect(payload("a".repeat(SAVE_TEXT_FILE_BYTES + 1))).toBe(false);
  // Two bytes per character: the bound counts bytes.
  expect(payload("é".repeat(SAVE_TEXT_FILE_BYTES / 2))).toBe(true);
  expect(payload("é".repeat(SAVE_TEXT_FILE_BYTES / 2 + 1))).toBe(false);
  expect(payload("a", "other.txt")).toBe(false);
});
