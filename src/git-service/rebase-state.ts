// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 023 plan.md D8 stop facts and plan.md D5 own-rebase marker. Repository files are untrusted: every read is bounded.

import { constants } from "node:fs";
import { appendFile, open, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { z } from "zod";
import type { RebaseFacts as RebaseFactsSchema } from "../contracts/envelope";
import { COMMIT_MESSAGE_BYTES, REBASE_PLAN_BYTES, REBASE_STATE_LINE_BYTES, SYNC_REBASE_TODO_BYTES } from "../contracts/limits";
import { isObjectId, isRefName, type ObjectFormat } from "./commands";
import { PLAN_ID } from "./git-runner";
import type { Fact, ObserveContext } from "./hunk-publish";
import { gitPathExists, gitPathOf, rebaseHead } from "./sync-review";
import { wslRemovePlan, type WslContext } from "./wsl-files";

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

function linesOf(bytes: Uint8Array): string[] {
  const lines = Buffer.from(bytes).toString("latin1").split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

const wordsOf = (line: string): string[] => line.replace(/\r$/, "").replace(/^[ \t]+/, "").split(/[ \t]/);

function lastWords(done: Uint8Array): string[] | null {
  const line = linesOf(done).at(-1);
  return line === undefined ? null : wordsOf(line);
}

// The commit ID of a todo or `done` line, as the program text reads it. `fixup -C <ID>` holds it in the third word.
function rowOf(line: string): string | undefined {
  const [command, first, second] = wordsOf(line);
  return (command === "fixup" || command === "f") && (first === "-C" || first === "-c") ? second : first;
}

// Plan.md D8 "Step": `msgnum` and `end` each hold decimal digits, then LF.
function stepOf(msgnum: Uint8Array | null | "unreadable", end: Uint8Array | null | "unreadable"): { n: number; m: number } | null {
  const number = (b: typeof msgnum) => (b instanceof Uint8Array && /^[0-9]{1,9}\n$/.test(Buffer.from(b).toString("latin1")) ? Number.parseInt(Buffer.from(b).toString("latin1"), 10) : null);
  const n = number(msgnum);
  const m = number(end);
  return n === null || m === null || n > m ? null : { n, m };
}

export type StopKind = RebaseFacts["kind"];
// `distroFolder`: the UNC form of the plan folder in the distro (plan.md D11). Only a WSL plan has it.
export type PlanMeta = { branch: string; oldTip: string; distroFolder?: string };
// The Windows record of a WSL plan names the folder in the distro in this file.
export const WSL_FOLDER = "wsl-folder";

// Data-model §4: `meta.json` of a plan names the worktree Git directory of its rebase, the branch, and the old tip (plan.md D8). Null: no such plan.
export async function planFor(plans: string | undefined, planId: string, w: { gitDirectory: string; objectFormat: ObjectFormat; wsl?: unknown }, read = readBounded): Promise<PlanMeta | null> {
  if (plans === undefined || !PLAN_ID.test(planId)) return null;
  const meta = await read(join(plans, planId, "meta.json"), REBASE_PLAN_BYTES);
  if (!(meta instanceof Uint8Array)) return null;
  try {
    const value = JSON.parse(Buffer.from(meta).toString("utf8")) as { planId?: unknown; gitDirectory?: unknown; branch?: unknown; oldTip?: unknown };
    const { branch, oldTip } = value;
    if (value.planId !== planId || value.gitDirectory !== w.gitDirectory || typeof branch !== "string" || typeof oldTip !== "string") return null;
    if (!branch.startsWith("refs/heads/") || !isRefName(branch) || !isObjectId(oldTip, w.objectFormat)) return null;
    if (w.wsl === undefined) return { branch, oldTip };
    // The folder in the distro can be gone while the Windows record stays.
    const folder = await read(join(plans, planId, WSL_FOLDER), REBASE_PLAN_BYTES);
    if (!(folder instanceof Uint8Array)) return null;
    const distroFolder = Buffer.from(folder).toString("utf8");
    const id = await read(join(distroFolder, "id"), REBASE_STATE_LINE_BYTES);
    return id instanceof Uint8Array && Buffer.from(id).toString("latin1") === `${planId}\n` ? { branch, oldTip, distroFolder } : null;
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

// builtin/rebase.c stores the edits of Autostash in `autostash`, then runs the `pre-rebase` hook, then writes `head-name`.
// So a stop without `head-name` has no commit to return to, and only `git rebase --quit` ends it. The object ID of that autostash. Null: no such stop.
export async function pendingAutostash(dir: string, objectFormat: ObjectFormat, read = readBounded): Promise<Fact<string | null>> {
  const [name, stash] = await Promise.all(["head-name", "autostash"].map((file) => read(join(dir, file), REBASE_STATE_LINE_BYTES)));
  if (name === "unreadable" || stash === "unreadable") return { code: "GIT_FAILED" };
  if (name !== null || stash == null) return { value: null };
  const oid = Buffer.from(stash).toString("latin1").replace(/\n$/, "");
  return isObjectId(oid, objectFormat) ? { value: oid } : { code: "GIT_FAILED" };
}

// Plan.md D8 "Stop kind" and the stop facts while the state is `rebasing`. `unmerged` comes from the caller's index read.
export async function rebaseFacts(ctx: ObserveContext, unmerged: number, plans: string | undefined, head: string | null): Promise<Fact<RebaseFacts & { planId: string | null }>> {
  const dir = await gitPathOf(ctx, "rebase-merge");
  if (!("value" in dir)) return dir;
  const kind = await stopKind(dir.value, unmerged > 0);
  return "value" in kind ? stopFacts(ctx, dir.value, kind.value, plans, head) : kind;
}

// The files that decide a stop fact, relative to `rebase-merge`.
export const REBASE_FACT_FILES = ["amend", "done", "msgnum", "end", "head-name", "arbareto-plan", "git-rebase-todo", "autostash", "../MERGE_MSG"] as const;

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
export async function stopFacts(ctx: ObserveContext, dir: string, kind: StopKind, plans: string | undefined, head: string | null, cache: StoppedCache = { last: null }): Promise<Fact<RebaseFacts & { planId: string | null }> & { partial?: boolean }> {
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
  const pending = await pendingAutostash(dir, ctx.workspace.objectFormat, tracked);
  // During a run, no fact tells a running row from a lost message. After a crash of the service, `offered` stays and this set is empty.
  const running = planPresent && runningPlans.has(planId);
  const missing = planPresent && !running ? await missingMessages(plans!, planId, dir, head) : { value: {} };
  if (!("value" in missing)) return missing;
  // The plan files are in no stat tuple, so a read during a run keeps none.
  partial ||= running || (planPresent && (await readBounded(join(plans!, planId, "offered"), REBASE_STATE_LINE_BYTES)) !== null);
  return { value: { kind, stopped: stopped.value, step: stepOf(msgnum, end), own: planId !== null, planPresent, planId, ...(kept === undefined ? {} : { kept }), ...(branch === undefined ? {} : { branch }), ...("value" in pending && pending.value !== null ? { autostash: pending.value } : {}), ...missing.value }, partial };
}

// The commit of the Reword line at which Git stopped, or null. sequencer.c `error_with_patch` writes `stopped-sha`; a rescheduled line has none.
async function rewordStop(dir: string): Promise<Fact<string | null>> {
  const [done, stopped] = await Promise.all([readBounded(join(dir, "done"), SYNC_REBASE_TODO_BYTES), readBounded(join(dir, "stopped-sha"), REBASE_STATE_LINE_BYTES)]);
  if (done === "unreadable" || stopped === "unreadable") return { code: "GIT_FAILED" };
  const [command, oid] = (done === null ? null : lastWords(done)) ?? [];
  return { value: oid !== undefined && (command === "reword" || command === "r") && stopped !== null && Buffer.from(stopped).toString("latin1") === `${oid}\n` ? oid : null };
}

// sequencer.c `do_pick_commit`: a Reword first makes its commit, then amends it with the hooks and the editor. After a failed amend, Git stops, and its `--continue` keeps the old message.
// MERGE_MSG exists from the merge until the first commit succeeds, and a fast-forward writes none. So right after the run that reached the stop, its absence means that `head` waits for its message.
// The file `reword` of the plan keeps this fact, because later user commands can move HEAD and remove MERGE_MSG. With MERGE_MSG, the row has no commit, and the file `uncommitted` keeps that fact. An old MERGE_MSG can stay through a fast-forward, and then HEAD is the row.
export async function noteReword(ctx: ObserveContext, plans: string, planId: string, head: string): Promise<Fact<null>> {
  const dir = await gitPathOf(ctx, "rebase-merge");
  if (!("value" in dir)) return dir;
  const [oid, merging] = await Promise.all([rewordStop(dir.value), gitPathExists(ctx, "MERGE_MSG")]);
  if (!("value" in oid)) return oid;
  if (!("value" in merging)) return merging;
  if (oid.value === null) return { value: null };
  try {
    await writeFile(join(plans, planId, merging.value && head !== oid.value ? "uncommitted" : "reword"), `${head} ${oid.value}\n`);
    return { value: null };
  } catch {
    return { code: "GIT_FAILED" };
  }
}

type RewordNote = "reword" | "uncommitted";

// The row of the Reword line that `note` names, while Git still stops there and `head` is unchanged. Else null. After a Skip, HEAD is the same commit at a later line.
export async function notedReword(ctx: ObserveContext, plans: string, planId: string, head: string, note: RewordNote): Promise<Fact<string | null>> {
  const dir = await gitPathOf(ctx, "rebase-merge");
  return "value" in dir ? notedAt(dir.value, plans, planId, head, note) : dir;
}

async function notedAt(dir: string, plans: string, planId: string, head: string | null, note: RewordNote): Promise<Fact<string | null>> {
  const noted = await readBounded(join(plans, planId, note), REBASE_STATE_LINE_BYTES);
  if (noted === "unreadable") return { code: "GIT_FAILED" };
  if (noted === null) return { value: null };
  const oid = await rewordStop(dir);
  if (!("value" in oid)) return oid;
  return { value: Buffer.from(noted).toString("latin1") === `${head} ${oid.value}\n` ? oid.value : null };
}

// The plans whose Git run this service process holds. For a WSL plan, `log` is the `offered` file of the program in the distro.
// The service writes no file there, so `seen` counts the lines from before the run.
export const runningPlans = new Map<string, { log: string; seen: number } | null>();

// Before each own run. The program adds the row of each message that it writes for Git to `offered`. A line of an earlier run proves nothing.
// `dropped`: the row without a commit that a Skip drops. When the run goes past it, its message has no commit to miss.
export async function openOffers(plans: string, planId: string, dropped: string | null = null, distroFolder?: string): Promise<Fact<null>> {
  const log = distroFolder === undefined ? null : join(distroFolder, "offered");
  const before = log === null ? null : await readBounded(log, SYNC_REBASE_TODO_BYTES);
  if (before === "unreadable") return { code: "GIT_FAILED" };
  try {
    await writeFile(join(plans, planId, "offered"), dropped === null ? "" : `${dropped}\n`);
    runningPlans.set(planId, log === null ? null : { log, seen: before === null ? 0 : linesOf(before).length });
    return { value: null };
  } catch {
    return { code: "GIT_FAILED" };
  }
}

// After an own run ended. Git stops at a failed commit, so a run that went past a row made the commit with the offered message. The row of the last `done` line has no such proof.
// `dir`: the `rebase-merge` path, or null when the rebase or its last commit is complete. A failed step leaves the message without proof.
export async function settleOffers(plans: string, planId: string, dir: string | null): Promise<void> {
  const file = (name: string) => join(plans, planId, name);
  const run = runningPlans.get(planId) ?? null;
  const [offered, shared, done] = await Promise.all([readBounded(file("offered"), SYNC_REBASE_TODO_BYTES), run === null ? null : readBounded(run.log, SYNC_REBASE_TODO_BYTES), dir === null ? null : readBounded(join(dir, "done"), SYNC_REBASE_TODO_BYTES)]);
  try {
    if (offered instanceof Uint8Array && shared !== "unreadable" && done !== "unreadable") {
      const rows = [...linesOf(offered), ...(shared === null ? [] : linesOf(shared).slice(run!.seen))];
      const last = done === null ? undefined : rowOf(linesOf(done).at(-1) ?? "");
      await appendFile(file("delivered"), rows.filter((row) => row !== last).map((row) => `${row}\n`).join(""));
    }
    await rm(file("offered"), { force: true });
  } catch {}
  runningPlans.delete(planId);
}

// The rows whose message no run delivered, the row of the last `done` line, and the rows of the todo. `dir`: the `rebase-merge` path, or null when the rebase ended.
async function undelivered(plans: string, planId: string, dir: string | null): Promise<Fact<{ rows: string[]; last?: string; waiting: ReadonlySet<string | undefined> }>> {
  let rows: string[];
  try {
    rows = (await readdir(join(plans, planId, "messages"))).sort();
  } catch {
    return { code: "GIT_FAILED" };
  }
  const delivered = rows.length === 0 ? null : await readBounded(join(plans, planId, "delivered"), SYNC_REBASE_TODO_BYTES);
  const proved = new Set(delivered instanceof Uint8Array ? linesOf(delivered) : []);
  rows = rows.filter((row) => !proved.has(row));
  if (dir === null || rows.length === 0) return { value: { rows, waiting: new Set() } };
  const [done, todo] = await Promise.all(["done", "git-rebase-todo"].map((name) => readBounded(join(dir, name), SYNC_REBASE_TODO_BYTES)));
  if (done === "unreadable" || todo === "unreadable") return { code: "GIT_FAILED" };
  const last = rowOf((done && linesOf(done).at(-1)) || "");
  return { value: { rows, ...(last === undefined ? {} : { last }), waiting: new Set((todo ? linesOf(todo) : []).map(rowOf)) } };
}

// A Continue or a Skip can still write a message of the plan. After a Skip of the last Squash row, Git opens the editor of its group, so the stopped row counts for both.
export async function messagesWait(plans: string, planId: string, dir: string): Promise<Fact<boolean>> {
  const facts = await undelivered(plans, planId, dir);
  return "value" in facts ? { value: facts.value.rows.some((row) => row === facts.value.last || facts.value.waiting.has(row)) } : facts;
}

// Data-model §7 and §8 `messagesMaybeMissing`. `dir`: the `rebase-merge` path, or null when the rebase ended. A row that waits in the todo, or whose message Continue still delivers, is not missing.
export async function missingMessages(plans: string, planId: string, dir: string | null, head: string | null): Promise<Fact<{ messagesMaybeMissing?: string[] }>> {
  const facts = await undelivered(plans, planId, dir);
  if (!("value" in facts)) return facts;
  const { rows, last, waiting } = facts.value;
  let missing = rows.filter((row) => !waiting.has(row));
  if (dir !== null && last !== undefined && missing.includes(last)) {
    // Git keeps MERGE_MSG while the commit of the row does not exist, and its Continue opens the editor.
    const merging = (await readBounded(join(dir, "..", "MERGE_MSG"), COMMIT_MESSAGE_BYTES)) instanceof Uint8Array;
    const noted = merging ? { value: last } : await notedAt(dir, plans, planId, head, "reword");
    if (!("value" in noted)) return noted;
    if (noted.value !== null) missing = missing.filter((row) => row !== last);
  }
  return { value: missing.length === 0 ? {} : { messagesMaybeMissing: missing } };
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
// The service start leaves each WSL plan, because a read of its worktree starts the distro. Plan.md D11: a Start in a WSL worktree gives `ctx`, holds the repository, and removes the ended plans of that worktree.
export async function sweepPlans(plans: string, ctx?: WslContext): Promise<void> {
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
    let wsl: unknown = null;
    try {
      if (meta instanceof Uint8Array) ({ gitDirectory, servicePid, wsl } = JSON.parse(Buffer.from(meta).toString("utf8")) as { gitDirectory?: unknown; servicePid?: unknown; wsl?: unknown });
    } catch {}
    if (ctx === undefined ? typeof wsl === "string" : gitDirectory !== ctx.workspace.gitDirectory) continue;
    if (live(servicePid) && (ctx === undefined || servicePid !== process.pid)) continue;
    if (typeof gitDirectory !== "string" || !(await stat(gitDirectory).then((s) => s.isDirectory(), () => false))) continue;
    const marker = markerPlan(await readBounded(join(gitDirectory, "rebase-merge", "arbareto-plan"), REBASE_STATE_LINE_BYTES));
    if ("value" in marker && marker.value !== name) await removePlan(plans, name, ctx);
  }
}

// The Windows record of a WSL plan goes last, and only when the recorded folder is gone too. So a later Start finds a folder that stayed in the distro.
export async function removePlan(plans: string, planId: string, ctx?: WslContext): Promise<void> {
  if (!PLAN_ID.test(planId)) return;
  if (ctx?.workspace.wsl !== undefined) {
    if (!(await wslRemovePlan(ctx, planId))) return;
    const folder = await readBounded(join(plans, planId, WSL_FOLDER), REBASE_PLAN_BYTES);
    if (folder === "unreadable") return;
    if (folder !== null && (await readBounded(join(Buffer.from(folder).toString("utf8"), "id"), REBASE_STATE_LINE_BYTES)) !== null) return;
  }
  await rm(join(plans, planId), { recursive: true, force: true }).catch(() => {});
}
