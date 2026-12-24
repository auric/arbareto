// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { expect, spyOn, test } from "bun:test";
import type { RecordedCall } from "../git/bun-runner";
import { trackSession, withCaseFacts } from "../git/case-facts";
import { printOrigin } from "../origin";

printOrigin("../git/case-facts.ts", import.meta.dir);

const call = (name: string, extra: Partial<RecordedCall>): RecordedCall => ({ at: 1, operationId: "o", contextKind: "registeredOperation", arguments: [name], environmentPolicy: "read", exit: { exitCode: 0, activeDescendants: 0 }, durationMs: 10, ...extra });
const session = {
  responses: [{ state: "succeeded", operationId: "o" }, { state: "unknown", code: "STATE_UNKNOWN", operationId: "u" }],
  runner: {
    calls: [
      call("fast", {}),
      call("step", { operationId: "u" }),
      call("slow", { durationMs: 5_001 }),
      call("late", { exit: { exitCode: null, activeDescendants: null, deadline: "deadline" } }),
      call("no", { exit: undefined, durationMs: undefined, refused: "BUSY" }),
      call("held", { exit: undefined, durationMs: undefined }),
      ...Array.from({ length: 10 }, (_, i) => call(`last${i}`, {})),
      call("https://user:secret@host/x", { input: Buffer.from("typed-text"), stderr: [Buffer.from("fatal: https://user:secret@host/x")] }),
    ],
  },
};

async function printed(body: () => Promise<void>): Promise<string> {
  const log = spyOn(console, "log").mockImplementation(() => {});
  try {
    await withCaseFacts(body).catch((error: Error) => console.log(error.message));
    return log.mock.calls.map((c) => c.join(" ")).join("\n");
  } finally {
    log.mockRestore();
  }
}

test("a failed case prints its responses and its slow, stopped, refused, open, and last calls, and each call of an operation that did not succeed, without input or URL user information", async () => {
  const text = await printed(async () => {
    trackSession(session);
    throw new Error("the case failed");
  });
  expect(text).toContain('"code":"STATE_UNKNOWN"');
  for (const part of ['["step"]', '5001 ms, {"exitCode":0,"activeDescendants":0}, ["slow"]', '"deadline":"deadline"}, ["late"]', 'refused BUSY, ["no"]', 'open, ["held"]', '["last1"]', '["last9"]', "https://<redacted>@host/x", "the case failed"]) expect(text).toContain(part);
  for (const part of ["fast", '["last0"]', "secret", "typed-text"]) expect(text).not.toContain(part);
});

test("a passed case prints nothing, and a session outside a case is not kept", async () => {
  trackSession(session);
  expect(await printed(async () => trackSession(session))).toBe("");
  expect(await printed(() => Promise.reject(new Error("only this")))).toBe("only this");
});
