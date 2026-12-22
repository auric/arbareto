// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 023 plan.md D8 stop facts and plan.md D5 own-rebase marker. Repository files are untrusted: every read is bounded.

import { constants } from "node:fs";
import { open, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { z } from "zod";
import type { RebaseFacts as RebaseFactsSchema } from "../contracts/envelope";
import { REBASE_PLAN_BYTES, REBASE_STATE_LINE_BYTES, SYNC_REBASE_TODO_BYTES } from "../contracts/limits";
import { isObjectId, isRefName, type ObjectFormat } from "./commands";
import { PLAN_ID } from "./git-runner";
import type { Fact, ObserveContext } from "./hunk-publish";
import { gitPathExists, gitPathOf, rebaseHead } from "./sync-review";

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
export const lastCommand = (done: Uint8Array): string | null => lastWords(done)?.[0] ?? null;

function lastWords(done: Uint8Array): string[] | null {
  const lines = Buffer.from(done).toString("latin1").split("\n");
  if (lines.at(-1) === "") lines.pop();
  const line = lines.at(-1);
  if (line === undefined) return null;
  return line.replace(/\r$/, "").replace(/^[ \t]+/, "").split(/[ \t]/);
}

// Plan.md D8 "Step": `msgnum` and `end` each hold decimal digits, then LF.
function stepOf(msgnum: Uint8Array | null | "unreadable", end: Uint8Array | null | "unreadable"): { n: number; m: number } | null {
  const number = (b: typeof msgnum) => (b instanceof Uint8Array && /^[0-9]{1,9}\n$/.test(Buffer.from(b).toString("latin1")) ? Number.parseInt(Buffer.from(b).toString("latin1"), 10) : null);
  const n = number(msgnum);
  const m = number(end);
  return n === null || m === null || n > m ? null : { n, m };
}

export type StopKind = RebaseFacts["kind"];
export type PlanMeta = { branch: string; oldTip: string };

// Data-model §4: `meta.json` of a plan names the worktree Git directory of its rebase, the branch, and the old tip (plan.md D8). Null: no such plan.
export async function planFor(plans: string | undefined, planId: string, w: { gitDirectory: string; objectFormat: ObjectFormat }, read = readBounded): Promise<PlanMeta | null> {
  if (plans === undefined || !PLAN_ID.test(planId)) return null;
  const meta = await read(join(plans, planId, "meta.json"), REBASE_PLAN_BYTES);
  if (!(meta instanceof Uint8Array)) return null;
  try {
    const value = JSON.parse(Buffer.from(meta).toString("utf8")) as { planId?: unknown; gitDirectory?: unknown; branch?: unknown; oldTip?: unknown };
    const { branch, oldTip } = value;
    if (value.planId !== planId || value.gitDirectory !== w.gitDirectory || typeof branch !== "string" || typeof oldTip !== "string") return null;
    return branch.startsWith("refs/heads/") && isRefName(branch) && isObjectId(oldTip, w.objectFormat) ? { branch, oldTip } : null;
  } catch {
    return null;
  }
}

// Plan.md D8 "Stop kind". `dir` is the absolute `rebase-merge` path. `unmerged`: at least one `u` record. An unreadable `amend` or `done` gives no kind.
export async function stopKind(dir: string, unmerged: boolean): Promise<Fact<StopKind>> {
  if (unmerged) return { value: "conflict" };
  const [amend, done] = await Promise.all([readBounded(join(dir, "amend"), REBASE_STATE_LINE_BYTES), readBounded(join(dir, "done"), SYNC_REBASE_TODO_BYTES)]);
  if (amend === "unreadable" || done === "unreadable") return { code: "GIT_FAILED" };
  const command = done === null ? null : lastCommand(done);
  return { value: amend !== null && (command === "edit" || command === "e") ? "edit" : "stopped" };
}

// The stop kind of the current rebase, for the plan.md D10 staging checkpoints.
export async function stopKindOf(ctx: ObserveContext, unmerged: boolean): Promise<Fact<StopKind>> {
  const dir = await gitPathOf(ctx, "rebase-merge");
  return "value" in dir ? stopKind(dir.value, unmerged) : dir;
}

// Plan.md D5 "Marker": the plan ID of `rebase-merge/arbareto-plan`, or null when no marker names a plan. An unreadable marker gives no fact.
export function markerPlan(marker: Uint8Array | null | "unreadable"): Fact<string | null> {
  if (marker === "unreadable") return { code: "GIT_FAILED" };
  if (marker === null) return { value: null };
  const text = Buffer.from(marker).toString("latin1");
  return { value: text.endsWith("\n") && PLAN_ID.test(text.slice(0, -1)) ? text.slice(0, -1) : null };
}

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// 023 research.md R1: `head-name` holds the full branch name or `detached HEAD`, then LF. `dir` is the absolute `rebase-merge` path.
// Git path.c keeps `rebase-merge` and `rebase-apply` in the same worktree Git directory. Undefined: no valid branch name.
async function branchOf(dir: string, read: typeof readBounded): Promise<string | undefined> {
  const bytes = (await read(join(dir, "head-name"), REBASE_STATE_LINE_BYTES)) ?? (await read(join(dir, "..", "rebase-apply", "head-name"), REBASE_STATE_LINE_BYTES));
  if (!(bytes instanceof Uint8Array) || bytes.at(-1) !== 0x0a) return undefined;
  try {
    const name = utf8.decode(bytes.subarray(0, -1));
    return name.startsWith("refs/heads/") && isRefName(name) ? name : undefined;
  } catch {
    return undefined;
  }
}

// Plan.md D8 "Stop kind" and the stop facts while the state is `rebasing`. `unmerged` comes from the caller's index read.
export async function rebaseFacts(ctx: ObserveContext, unmerged: number, plans: string | undefined): Promise<Fact<RebaseFacts & { planId: string | null }>> {
  const dir = await gitPathOf(ctx, "rebase-merge");
  if (!("value" in dir)) return dir;
  const kind = await stopKind(dir.value, unmerged > 0);
  return "value" in kind ? stopFacts(ctx, dir.value, kind.value, plans) : kind;
}

// The files of `rebase-merge` that decide a stop fact.
export const REBASE_FACT_FILES = ["amend", "done", "msgnum", "end", "head-name", "arbareto-plan"] as const;

type Stopped = NonNullable<RebaseFacts["stopped"]>;
export type StoppedCache = { last: Stopped | null };

// The commit of `REBASE_HEAD`. Null: no such ref. The `files` format stores the ref as its object ID, then LF.
// So equal file bytes name the commit of the last Git answer, and no Git process starts.
async function stoppedOf(ctx: ObserveContext, cache: StoppedCache): Promise<Fact<Stopped | null>> {
  const { gitDirectory, refFormat } = ctx.workspace;
  if (cache.last !== null && refFormat === "files") {
    const bytes = await readBounded(join(gitDirectory, "REBASE_HEAD"), REBASE_STATE_LINE_BYTES);
    if (bytes instanceof Uint8Array && Buffer.from(bytes).toString("latin1") === `${cache.last.oid}\n`) return { value: cache.last };
  }
  const head = await rebaseHead(ctx);
  if ("refused" in head) return { value: null };
  if (!("value" in head)) return head;
  cache.last = { oid: head.value.objectId, title: head.value.subject ?? "" };
  return { value: cache.last };
}

// Git sequencer.c writes HEAD to `amend` at an Edit stop, and `git rebase --skip` resets to HEAD. So an equal HEAD still holds the commit.
// Undefined: no Edit stop. An unreadable file gives no proof, so false. During a rebase, the detached `HEAD` file holds its object ID, then LF.
async function keptOf(dir: string, gitDirectory: string, read: typeof readBounded): Promise<boolean | undefined> {
  const amend = await read(join(dir, "amend"), REBASE_STATE_LINE_BYTES);
  if (amend === null) return undefined;
  const done = await read(join(dir, "done"), SYNC_REBASE_TODO_BYTES);
  const command = done instanceof Uint8Array ? lastCommand(done) : null;
  if (done !== "unreadable" && command !== "edit" && command !== "e") return undefined;
  const head = await read(join(gitDirectory, "HEAD"), REBASE_STATE_LINE_BYTES);
  return amend instanceof Uint8Array && done instanceof Uint8Array && head instanceof Uint8Array && Buffer.compare(amend, head) === 0;
}

// The stop facts of a known kind. `dir` is the absolute `rebase-merge` path. `cache` holds the last stopped commit of the workspace.
// `partial`: a file was unreadable, so a fact can hold its default. An absent file is a fact.
export async function stopFacts(ctx: ObserveContext, dir: string, kind: StopKind, plans: string | undefined, cache: StoppedCache = { last: null }): Promise<Fact<RebaseFacts & { planId: string | null }> & { partial?: boolean }> {
  let partial = false;
  const tracked: typeof readBounded = async (path, max) => {
    const bytes = await readBounded(path, max);
    partial ||= bytes === "unreadable";
    return bytes;
  };
  const read = (name: (typeof REBASE_FACT_FILES)[number]) => tracked(join(dir, name), REBASE_STATE_LINE_BYTES);
  const [msgnum, end, marker] = await Promise.all([read("msgnum"), read("end"), read("arbareto-plan")]);
  const stopped = await stoppedOf(ctx, cache);
  if (!("value" in stopped)) return stopped;
  const own = markerPlan(marker);
  if (!("value" in own)) return own;
  const planId = own.value;
  const planPresent = planId !== null && (await planFor(plans, planId, ctx.workspace, tracked)) !== null;
  const branch = await branchOf(dir, tracked);
  const kept = await keptOf(dir, ctx.workspace.gitDirectory, tracked);
  return { value: { kind, stopped: stopped.value, step: stepOf(msgnum, end), own: planId !== null, planPresent, planId, ...(kept === undefined ? {} : { kept }), ...(branch === undefined ? {} : { branch }) }, partial };
}

// The commit of the Reword line at which Git stopped, or null. sequencer.c `error_with_patch` writes `stopped-sha`; a rescheduled line has none.
async function rewordStop(ctx: ObserveContext): Promise<Fact<string | null>> {
  const dir = await gitPathOf(ctx, "rebase-merge");
  if (!("value" in dir)) return dir;
  const [done, stopped] = await Promise.all([readBounded(join(dir.value, "done"), SYNC_REBASE_TODO_BYTES), readBounded(join(dir.value, "stopped-sha"), REBASE_STATE_LINE_BYTES)]);
  if (done === "unreadable" || stopped === "unreadable") return { code: "GIT_FAILED" };
  const [command, oid] = (done === null ? null : lastWords(done)) ?? [];
  return { value: oid !== undefined && (command === "reword" || command === "r") && stopped !== null && Buffer.from(stopped).toString("latin1") === `${oid}\n` ? oid : null };
}

// sequencer.c `do_pick_commit`: a Reword first makes its commit, then amends it with the hooks and the editor. After a failed amend, Git stops, and its `--continue` keeps the old message.
// MERGE_MSG exists from the merge until the first commit succeeds, and a fast-forward writes none. So right after the run that reached the stop, its absence means that `head` waits for its message.
// The file `reword` of the plan keeps this fact, because later user commands can move HEAD and remove MERGE_MSG.
export async function noteReword(ctx: ObserveContext, plans: string, planId: string, head: string): Promise<Fact<null>> {
  const [oid, merging] = await Promise.all([rewordStop(ctx), gitPathExists(ctx, "MERGE_MSG")]);
  if (!("value" in oid)) return oid;
  if (!("value" in merging)) return merging;
  if (oid.value === null || merging.value) return { value: null };
  try {
    await writeFile(join(plans, planId, "reword"), `${head} ${oid.value}\n`);
    return { value: null };
  } catch {
    return { code: "GIT_FAILED" };
  }
}

// True: Git still stops at the noted Reword line, and `head` is still its commit. After a Skip, HEAD is the same commit at a later line.
export async function rewordWaits(ctx: ObserveContext, plans: string, planId: string, head: string): Promise<Fact<boolean>> {
  const noted = await readBounded(join(plans, planId, "reword"), REBASE_STATE_LINE_BYTES);
  if (noted === "unreadable") return { code: "GIT_FAILED" };
  if (noted === null) return { value: false };
  const oid = await rewordStop(ctx);
  return "value" in oid ? { value: oid.value !== null && Buffer.from(noted).toString("latin1") === `${head} ${oid.value}\n` } : oid;
}

// Signal 0 only tests the process. Each error except ESRCH leaves its existence open, so the process counts as live.
// shortcut: another process with a reused ID keeps a dead plan until a later start, store the process start time when plans pile up.
function live(pid: unknown): boolean {
  if (!Number.isSafeInteger(pid) || (pid as number) <= 0) return false;
  try {
    process.kill(pid as number, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

// Plan.md D5 "Removal" at service start: a plan goes only when its worktree Git directory exists and holds no marker with its ID. Only UUID-named children of `plans` go.
// An absent drive, or a plan without a readable `meta.json`, proves nothing, so the plan stays.
// shortcut: no limit on the plans of deleted repositories, add a user action when they take much space.
// Each application process shares `plans`. A plan has no marker before the sequence editor runs, so the plan of a live service process stays.
export async function sweepPlans(plans: string): Promise<void> {
  let names: string[];
  try {
    names = await readdir(plans);
  } catch {
    return;
  }
  for (const name of names) {
    if (!PLAN_ID.test(name)) continue;
    const meta = await readBounded(join(plans, name, "meta.json"), REBASE_PLAN_BYTES);
    let gitDirectory: unknown = null;
    let servicePid: unknown = null;
    try {
      if (meta instanceof Uint8Array) ({ gitDirectory, servicePid } = JSON.parse(Buffer.from(meta).toString("utf8")) as { gitDirectory?: unknown; servicePid?: unknown });
    } catch {}
    if (live(servicePid)) continue;
    if (typeof gitDirectory !== "string" || !(await stat(gitDirectory).then((s) => s.isDirectory(), () => false))) continue;
    const marker = markerPlan(await readBounded(join(gitDirectory, "rebase-merge", "arbareto-plan"), REBASE_STATE_LINE_BYTES));
    if ("value" in marker && marker.value !== name) await removePlan(plans, name);
  }
}

export async function removePlan(plans: string, planId: string): Promise<void> {
  if (PLAN_ID.test(planId)) await rm(join(plans, planId), { recursive: true, force: true }).catch(() => {});
}
