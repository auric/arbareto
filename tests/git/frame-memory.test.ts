// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T070 (0.1.8 WP2): the heap of 1,024 `output` frames of 64 KiB through `readFrames` and `createNativeRunner`, the path of `session.ts` `receive` (plan.md "0.1.8 speed and memory", "Measurement").
// The numbers are for attribution only, not for a budget. Only the JSON frame form exists before T061.

import { expect, test } from "bun:test";
import { DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, NATIVE_CHUNK_BYTES } from "../../src/contracts/limits";
import { decodeStrictJson } from "../../src/contracts/strict-json";
import { createCollector, PROCESS_LIMITS } from "../../src/git-service/git-runner";
import { createNativeRunner } from "../../src/git-service/native-runner";
import { readFrames, type Frame } from "../../src/git-service/transport";
import { printOrigin } from "../origin";
import { heapRecord } from "./heap-record";

for (const source of ["../../src/git-service/transport.ts", "../../src/git-service/native-runner.ts", "../../src/contracts/strict-json.ts"]) printOrigin(source, import.meta.dir);

const TASK = "T070";
const TIMEOUT_MS = 600_000;
const RUNS = 50;
const RECORDED = [5, RUNS];
const FRAMES = 1_024;
const STDOUT_BYTES = FRAMES * NATIVE_CHUNK_BYTES;
const DATA = new Uint8Array(NATIVE_CHUNK_BYTES).fill(0x61).toBase64();

// Contract §1: a four-byte unsigned little-endian length, then the UTF-8 JSON body.
function encoded(frame: object): Uint8Array {
  const body = new TextEncoder().encode(JSON.stringify(frame));
  const bytes = new Uint8Array(4 + body.length);
  new DataView(bytes.buffer).setUint32(0, body.length, true);
  bytes.set(body, 4);
  return bytes;
}

// One `run` call: FRAMES stdout frames and the exit frame, made one at a time as the stream pulls.
async function run(): Promise<number> {
  let callId: unknown = null;
  const write = (frame: Frame) => {
    const body = frame[frame.kind] as { type?: string; callId?: unknown };
    if (body.type === "run") callId = body.callId;
  };
  const runner = createNativeRunner({ write, flush: async () => {} });
  const stdout = createCollector({ maxBytes: STDOUT_BYTES });
  const result = runner.run({
    operationId: crypto.randomUUID(),
    context: { contextKind: "registeredOperation", gitInstallationId: crypto.randomUUID(), repositoryId: crypto.randomUUID() },
    arguments: ["--no-lazy-fetch", "cat-file", "--batch"],
    environmentPolicy: "read",
    limits: PROCESS_LIMITS.git,
    stdout,
    stderr: createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM }),
    signal: new AbortController().signal,
  });
  expect(typeof callId).toBe("string");
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent < FRAMES) controller.enqueue(encoded({ kind: "process", process: { type: "output", callId, stream: "stdout", data: DATA } }));
      else if (sent === FRAMES) controller.enqueue(encoded({ kind: "process", process: { type: "exit", callId, exitCode: 0, activeDescendants: 0 } }));
      else controller.close();
      sent++;
    },
  });
  for await (const incoming of readFrames(stream)) {
    if (incoming.type !== "frame") throw new Error("an oversize frame");
    const decoded = decodeStrictJson(incoming.body);
    if (!decoded.ok || !runner.receive(decoded.value as Frame)) throw new Error("a refused frame");
  }
  expect(await result).toEqual({ exitCode: 0, activeDescendants: 0 });
  return stdout.bytes;
}

test(
  `OBSERVATION: the heap after run 5 and run 50 of ${RUNS} calls of ${FRAMES} JSON output frames of ${NATIVE_CHUNK_BYTES} bytes`,
  async () => {
    await heapRecord(TASK, "frames, before run 1");
    for (let i = 1; i <= RUNS; i++) {
      expect({ run: i, bytes: await run() }).toEqual({ run: i, bytes: STDOUT_BYTES });
      if (RECORDED.includes(i)) await heapRecord(TASK, `frames, run ${i} of ${FRAMES} output frames`);
    }
  },
  TIMEOUT_MS,
);
