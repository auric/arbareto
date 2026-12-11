// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 023 plan.md D8 stop facts and plan.md D5 own-rebase marker. Repository files are untrusted: every read is bounded.

import { constants } from "node:fs";
import { open, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { z } from "zod";
import type { RebaseFacts as RebaseFactsSchema } from "../contracts/envelope";
import { REBASE_STATE_LINE_BYTES, SYNC_REBASE_TODO_BYTES } from "../contracts/limits";
import { PLAN_ID } from "./git-runner";
import type { Fact, ObserveContext } from "./hunk-publish";
import { gitPathOf, rebaseHead } from "./sync-review";

export type RebaseFacts = z.infer<typeof RebaseFactsSchema>;

// The bytes of a regular file up to `max`. Null: no file. "unreadable": another type, a larger file, or an I/O error.
export async function readBounded(path: string, max: number): Promise<Uint8Array | null | "unreadable"> {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : "unreadable";
  }
  try {
    if (!(await handle.stat()).isFile()) return "unreadable";
    const buffer = Buffer.alloc(max + 1);
    let size = 0;
    for (let n = -1; n !== 0 && size < buffer.length; size += n) n = (await handle.read(buffer, size, buffer.length - size, null)).bytesRead;
    return size > max ? "unreadable" : buffer.subarray(0, size);
  } catch {
    return "unreadable";
  } finally {
    await handle.close();
  }
}

// Research.md R4: the command word of the last `done` line. Leading spaces and tabs go, a final CR goes, and the word ends at a space, a tab, or the line end.
export function lastCommand(done: Uint8Array): string | null {
  const lines = Buffer.from(done).toString("latin1").split("\n");
  if (lines.at(-1) === "") lines.pop();
  const line = lines.at(-1);
  if (line === undefined) return null;
  return line.replace(/\r$/, "").replace(/^[ \t]+/, "").split(/[ \t]/, 1)[0]!;
}

// Plan.md D8 "Step": `msgnum` and `end` each hold decimal digits, then LF.
function stepOf(msgnum: Uint8Array | null | "unreadable", end: Uint8Array | null | "unreadable"): { n: number; m: number } | null {
  const number = (b: typeof msgnum) => (b instanceof Uint8Array && /^[0-9]{1,9}\n$/.test(Buffer.from(b).toString("latin1")) ? Number.parseInt(Buffer.from(b).toString("latin1"), 10) : null);
  const n = number(msgnum);
  const m = number(end);
  return n === null || m === null || n > m ? null : { n, m };
}

// Data-model §4: `meta.json` of a plan names the worktree Git directory of its rebase.
export async function planFor(plans: string | undefined, planId: string, gitDirectory: string): Promise<boolean> {
  if (plans === undefined || !PLAN_ID.test(planId)) return false;
  const meta = await readBounded(join(plans, planId, "meta.json"), REBASE_STATE_LINE_BYTES * 64);
  if (!(meta instanceof Uint8Array)) return false;
  try {
    const value = JSON.parse(Buffer.from(meta).toString("utf8")) as { planId?: unknown; gitDirectory?: unknown };
    return value.planId === planId && value.gitDirectory === gitDirectory;
  } catch {
    return false;
  }
}

// Plan.md D5: the plan ID of the marker `rebase-merge/arbareto-plan`, or null when no marker names a plan.
export function markerPlan(marker: Uint8Array | null | "unreadable"): string | null {
  if (!(marker instanceof Uint8Array)) return null;
  const text = Buffer.from(marker).toString("latin1");
  return text.endsWith("\n") && PLAN_ID.test(text.slice(0, -1)) ? text.slice(0, -1) : null;
}

// Plan.md D8 "Stop kind" and the stop facts while the state is `rebasing`. `unmerged` comes from the caller's index read.
export async function rebaseFacts(ctx: ObserveContext, unmerged: number, plans: string | undefined): Promise<Fact<RebaseFacts & { planId: string | null }>> {
  const dir = await gitPathOf(ctx, "rebase-merge");
  if (!("value" in dir)) return dir;
  const read = (name: string, max = REBASE_STATE_LINE_BYTES) => readBounded(join(dir.value, name), max);
  const [amend, done, msgnum, end, marker] = await Promise.all([read("amend"), read("done", SYNC_REBASE_TODO_BYTES), read("msgnum"), read("end"), read("arbareto-plan")]);
  const command = done instanceof Uint8Array ? lastCommand(done) : null;
  const kind = unmerged > 0 ? "conflict" : amend instanceof Uint8Array && (command === "edit" || command === "e") ? "edit" : "stopped";
  const head = await rebaseHead(ctx);
  if (!("value" in head) && !("refused" in head)) return head;
  const stopped = "value" in head ? { oid: head.value.objectId, title: head.value.subject ?? "" } : null;
  const planId = markerPlan(marker);
  const planPresent = planId !== null && (await planFor(plans, planId, ctx.workspace.gitDirectory));
  return { value: { kind, stopped, step: stepOf(msgnum, end), own: planId !== null, planPresent, planId } };
}

// Plan.md D5 "Removal" at service start: a plan stays only while its worktree holds a marker with its ID. Only UUID-named children of `plans` go.
export async function sweepPlans(plans: string): Promise<void> {
  let names: string[];
  try {
    names = await readdir(plans);
  } catch {
    return;
  }
  for (const name of names) {
    if (!PLAN_ID.test(name)) continue;
    const meta = await readBounded(join(plans, name, "meta.json"), REBASE_STATE_LINE_BYTES * 64);
    let gitDirectory: unknown = null;
    try {
      gitDirectory = meta instanceof Uint8Array ? (JSON.parse(Buffer.from(meta).toString("utf8")) as { gitDirectory?: unknown }).gitDirectory : null;
    } catch {}
    const marker = typeof gitDirectory === "string" ? markerPlan(await readBounded(join(gitDirectory, "rebase-merge", "arbareto-plan"), REBASE_STATE_LINE_BYTES)) : null;
    if (marker !== name) await removePlan(plans, name);
  }
}

export async function removePlan(plans: string, planId: string): Promise<void> {
  if (PLAN_ID.test(planId)) await rm(join(plans, planId), { recursive: true, force: true }).catch(() => {});
}
