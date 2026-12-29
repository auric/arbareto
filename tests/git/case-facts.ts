// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// A failed case prints the last responses and the notable runner calls of its sessions.
// Never print `input` or an environment. Each text hides URL user information.

import { redactUrlUserInfo } from "../../src/contracts/submodules";
import type { RecordedCall } from "./bun-runner";

export interface SessionFacts {
  runner: { calls: readonly RecordedCall[] };
  responses: readonly { state: string; operationId?: string }[];
}

const SLOW_MS = 5_000;
const LAST_RESPONSES = 5;
const LAST_CALLS = 10;
const RESPONSE_UNITS = 8_000;
const ARGUMENT_UNITS = 300;

// Null outside a `withCaseFacts` case, so no other test keeps a session.
let sessions: SessionFacts[] | null = null;
export const trackSession = (session: SessionFacts): void => void sessions?.push(session);

const shown = (text: string, units: number) => redactUrlUserInfo(text).slice(0, units);

export function caseFacts({ runner, responses }: SessionFacts): string[] {
  const last = responses.slice(-LAST_RESPONSES);
  const ended = new Set(last.filter((r) => r.state !== "succeeded").map((r) => r.operationId));
  const calls = runner.calls.filter((c, i) => ended.has(c.operationId) || i >= runner.calls.length - LAST_CALLS || c.exit === undefined || c.exit.deadline !== undefined || (c.durationMs ?? 0) > SLOW_MS);
  return [
    ...last.map((r) => `CASE_RESPONSE ${shown(JSON.stringify(r), RESPONSE_UNITS)}`),
    ...calls.map((c) => {
      const end = c.exit === undefined ? (c.refused === undefined ? "open" : `refused ${c.refused}`) : JSON.stringify(c.exit);
      return `CASE_CALL at ${Math.round(c.at)} ms, ${c.durationMs === undefined ? "no duration" : `${Math.round(c.durationMs)} ms`}, ${end}, ${shown(JSON.stringify(c.arguments), ARGUMENT_UNITS)}, stderr ${shown(JSON.stringify(Buffer.concat(c.stderr ?? []).toString("utf8")), ARGUMENT_UNITS)}`;
    }),
  ];
}

export async function withCaseFacts(body: () => Promise<void> | void): Promise<void> {
  const own: SessionFacts[] = (sessions = []);
  try {
    await body();
  } catch (error) {
    for (const session of own) for (const line of caseFacts(session)) console.log(line);
    throw error;
  } finally {
    if (sessions === own) sessions = null;
  }
}
