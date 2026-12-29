// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The default response wait of `service-harness.ts`. `waitScale` 0.2 gives 7 s after the last step, and 7 s for a call with a 30 s limit.

import { expect } from "bun:test";
import { RECONCILIATION_TARGET_MS } from "../../src/contracts/limits";
import { printOrigin } from "../origin";
import { linear, SHELL } from "./bisect-harness";
import { useFixtureRoot } from "./fixture-root";
import { caseTest, once, RESPONSE_WAIT_MS, type Service } from "./service-harness";
import { hostFor, register, withSync } from "./sync-harness";

printOrigin("./service-harness.ts", import.meta.dir);

useFixtureRoot();

const SCALE = { waitScale: 0.2 };
const IDLE_MS = RESPONSE_WAIT_MS * SCALE.waitScale;
const CASE_MS = 120_000;

const readBisect = (service: Service, r: { repositoryId: string; generation: number }) => service.send("readBisect", {}, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });

// The error text and the time of a wait that must fail.
async function lost(wait: Promise<unknown>): Promise<{ message: string; ms: number }> {
  const from = performance.now();
  const message = await wait.then(
    (value) => `answered: ${JSON.stringify(value)}`,
    (error: Error) => error.message,
  );
  return { message, ms: performance.now() - from };
}

caseTest("wait", "a chain of slow calls outlasts the idle wait and still gets its answer", SHELL, async () => {
  const f = linear(hostFor("wait-chain"), "l8", 8, 5);
  await withSync("wait-chain", async (service) => {
    let release = service.runner.holdStart();
    const pace = setInterval(() => {
      release();
      setTimeout(() => (release = service.runner.holdStart()), 5);
    }, 2_500);
    const from = performance.now();
    try {
      expect((await service.chooseRepository(f.repo)).state).toBe("succeeded");
    } finally {
      clearInterval(pace);
      await Bun.sleep(20);
      release();
    }
    expect(performance.now() - from).toBeGreaterThan(IDLE_MS);
  }, SCALE);
}, CASE_MS);

caseTest("wait", "a read that expires and then uses its whole re-read time still gets its answer", SHELL, async () => {
  const f = linear(hostFor("wait-tie"), "l8", 8, 5);
  // The re-read target has no seam. The answer comes 1 s after a fixed wait of IDLE_MS, and 2 s before the end of this wait.
  const options = { ...SCALE, readDeadlineMs: IDLE_MS - RECONCILIATION_TARGET_MS + 1_000 };
  await withSync("wait-tie", async (service) => {
    const r = await register(service, f.repo);
    const release = service.runner.holdStart();
    service.runner.inject.holdWalk = () => new Promise(() => {});
    try {
      const from = performance.now();
      const response = await service.response(readBisect(service, r));
      expect({ state: response.state, code: response.code }).toEqual({ state: "failed", code: "DEADLINE" });
      expect(performance.now() - from).toBeGreaterThan(IDLE_MS);
    } finally {
      service.runner.inject.holdWalk = null;
      release();
    }
  }, options);
}, CASE_MS);

caseTest("wait", "a call that never ends fails the wait, and the error names the operation, the call, and its age", SHELL, async () => {
  const f = linear(hostFor("wait-stuck"), "l8", 8, 5);
  await withSync("wait-stuck", async (service) => {
    const release = service.runner.holdStart();
    try {
      const { message, ms } = await lost(service.chooseRepository(f.repo));
      expect(message).toMatch(/^response of chooseRepository \S+: no answer within \d+ ms, open calls: run .*rev-parse.* \(\d+ ms\)$/);
      expect(ms).toBeGreaterThan(IDLE_MS - 100);
    } finally {
      release();
    }
  }, SCALE);
}, CASE_MS);

caseTest("wait", "a dropped response fails the wait after the last step", SHELL, async () => {
  const f = linear(hostFor("wait-drop"), "l8", 8, 5);
  let dropped: string | null = null;
  await withSync("wait-drop", async (service) => {
    const r = await register(service, f.repo);
    dropped = readBisect(service, r);
    const { message, ms } = await lost(service.response(dropped));
    expect(message).toMatch(/^response of readBisect \S+: no answer within \d+ ms, open calls: none$/);
    expect(ms).toBeGreaterThan(IDLE_MS - 100);
    // The service refused both frames of the read: the result, and the OUTPUT_LIMIT frame that replaces it.
    expect(service.refused.length).toBeGreaterThan(0);
  }, { ...SCALE, refuseFrame: (frame) => dropped !== null && (frame.response as { requestId?: unknown } | undefined)?.requestId === dropped });
}, CASE_MS);

caseTest("wait", "the calls of another request do not extend the wait of a stuck request", SHELL, async () => {
  const f = linear(hostFor("wait-other"), "l8", 8, 5);
  await withSync("wait-other", async (service) => {
    const r = await register(service, f.repo);
    const release = service.runner.holdStart(once(() => true));
    let busy = true;
    let others = 0;
    try {
      const stuck = lost(service.response(readBisect(service, r)));
      const load = (async () => {
        for (; busy; others++) expect((await service.readTrust(r.repositoryId)).state).toBe("succeeded");
      })();
      const { message } = await stuck;
      busy = false;
      await load;
      expect(message).toMatch(/^response of readBisect \S+: no answer within /);
      expect(others).toBeGreaterThan(1);
    } finally {
      busy = false;
      release();
    }
  }, SCALE);
}, CASE_MS);
