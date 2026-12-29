// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 023 contract Δ3 `readRebaseRange` and plan.md D2. Every read names the HEAD ID of step 1, never `HEAD`.

import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { OperationEvent } from "../contracts/outcome";
import { linuxPathOf } from "../contracts/wsl-route";
import { countsOf, commandsOf, reviewRule, todoText } from "../contracts/rebase-todo";
import type { RANGE_REFUSALS, RebaseRange } from "../contracts/envelope";
import { COMMIT_MESSAGE_BYTES, DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, INTERACTIVE_REBASE_COMMITS, REBASE_PLAN_BYTES, REBASE_RANGE_BYTES, REBASE_STATE_LINE_BYTES } from "../contracts/limits";
import { autosquash, fixupName } from "./autosquash";
import { TODO_CONFIG } from "./commands";
import { utf8Commits } from "./commit";
import { createCollector } from "./git-runner";
import { sharedListing, type HistoryReaderOptions } from "./history";
import { lastBool, type TrustListing } from "./trust";
import { failureOf, isStop, stepOf, type Fact, type Failure, type ObserveContext, type Stop } from "./hunk-publish";
import { forceNoteOf } from "./merge-rebase";
import { encodedBytes } from "./read-steps";
import { revCount } from "./ref-facts";
import { observe } from "./sync-integrate";
import { gitPathOf, readOut, refKey, refText, trackedChanges } from "./sync-review";
import { missingMessages, noteReword, openOffers, readBounded, rebaseFacts, removePlan, runningPlans, settleOffers, sweepPlans, WSL_FOLDER } from "./rebase-state";
import { killed, registerWorkbenchAction, type PayloadOf, type StepEnd, type WorkbenchContext } from "./workbench-review";
import { processEnd, wslWritePlan } from "./wsl-files";
import { autosquashNamesArgs, rangeAncestorArgs, rangeCountArgs, rangeLogArgs, unpublishedArgs } from "./workbench-commands";

type RangeRefusal = (typeof RANGE_REFUSALS)[number];
const refuse = (reason: RangeRefusal): Failure => ({ code: "WORKBENCH_UNAVAILABLE", reason }) as unknown as Failure;
const RANGE_LIMIT = refuse("range-limit");
const HEADS = "refs/heads/";
const FIELDS = 6;
// A BOM is message content, so the decoder keeps it (as `history.ts`).
const lossy = new TextDecoder("utf-8", { ignoreBOM: true });
// Git compares titles and names as bytes (`strhash`, `starts_with`). One byte per UTF-16 unit keeps that order.
const bytesKey = (bytes: Uint8Array): string => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");

type Commit = RebaseRange["commits"][number];

// The `rangeLogArgs` output: six NUL-ended fields per commit. `keys` holds the title bytes of each commit. Null: another shape.
export function parseRangeLog(stdout: Uint8Array, idPattern: RegExp): { commits: Commit[]; keys: string[] } | null {
  const fields: Uint8Array[] = [];
  let start = 0;
  for (let i = 0; i < stdout.length; i++) {
    if (stdout[i] !== 0) continue;
    fields.push(stdout.subarray(start, i));
    start = i + 1;
  }
  if (start !== stdout.length || fields.length % FIELDS !== 0) return null;
  const commits: Commit[] = [];
  const keys: string[] = [];
  for (let i = 0; i < fields.length; i += FIELDS) {
    const [oidBytes, parentBytes, name, email, title, raw] = fields.slice(i, i + FIELDS) as [Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array];
    const oid = lossy.decode(oidBytes);
    const parentText = lossy.decode(parentBytes);
    const parents = parentText === "" ? [] : parentText.split(" ");
    if (!idPattern.test(oid) || !parents.every((p) => idPattern.test(p))) return null;
    const invalidUtf8 = ![name, email, title, raw].every((bytes) => isUtf8(bytes));
    const messageCut = raw.length > COMMIT_MESSAGE_BYTES;
    const message = lossy.decode(messageCut ? raw.subarray(0, COMMIT_MESSAGE_BYTES) : raw);
    commits.push({ oid, parents, title: lossy.decode(title), author: { name: lossy.decode(name), email: lossy.decode(email) }, message, messageCut, invalidUtf8, ...(isUtf8(raw) ? {} : { encodingUnsupported: true as const }) });
    keys.push(bytesKey(title));
  }
  return { commits, keys };
}

// Research.md R6: the query of a name. A `:/` name takes no peel suffix (P8).
const queryOf = (name: string): string => (name.startsWith(":/") ? name : `${name}^{commit}`);

export const namesInput = (names: readonly string[]): Uint8Array => Buffer.from(names.map((name) => `${queryOf(name)}\0`).join(""), "latin1");

// gitdoc git-cat-file "BATCH OUTPUT": `<oid> SP <type> SP <size>`, or `<object> SP missing` and `<object> SP ambiguous`. With `-Z`, NUL ends each record.
export function parseNames(stdout: Uint8Array, names: readonly string[], idPattern: RegExp): Map<string, string> | null {
  const records = bytesKey(stdout).split("\0");
  if (records.pop() !== "" || records.length !== names.length) return null;
  const found = new Map<string, string>();
  for (const [i, record] of records.entries()) {
    const query = queryOf(names[i]!);
    if (record === `${query} missing` || record === `${query} ambiguous`) continue;
    const m = /^([0-9a-f]+) commit (0|[1-9][0-9]*)$/.exec(record);
    if (m === null || !idPattern.test(m[1]!)) return null;
    found.set(names[i]!, m[1]!);
  }
  return found;
}

// One `cat-file --batch-check -Z` read for every candidate name. Stdin carries the raw title bytes, so no name passes through argv.
// Null: Git stopped. Git's own `--autosquash` then stops too, for example on a name `@{u}` without an upstream (research.md R6).
async function resolveNames(ctx: ObserveContext, names: readonly string[], idPattern: RegExp): Promise<Fact<Map<string, string> | null>> {
  if (names.length === 0) return { value: new Map() };
  const input = namesInput(names);
  const out = createCollector({ maxBytes: input.length + names.length * NAME_RECORD_BYTES });
  const step = await stepOf(ctx, autosquashNamesArgs(), out, input);
  if (!("exit" in step)) return step;
  if (step.exit.exitCode === null) return { code: "GIT_FAILED" };
  if (step.exit.exitCode !== 0) return { value: null };
  const found = out.limited ? null : parseNames(out.take(), names, idPattern);
  return found === null ? { code: "MALFORMED_GIT_OUTPUT" } : { value: found };
}
// `<64-hex oid> commit <size>`, a 20-digit size, and the record end, above the echoed query of a missing name.
const NAME_RECORD_BYTES = 64 + " commit ".length + 20 + 1;

export async function readRebaseRange(
  ctx: ObserveContext & { generation: number; listingTuple: HistoryReaderOptions["listingTuple"] },
  base: string,
): Promise<Fact<RebaseRange>> {
  const listed = await sharedListing({ trust: ctx.trust, listingTuple: ctx.listingTuple }, ctx);
  if (!listed.ok) return "stop" in listed ? { stop: listed.stop } : failureOf(listed.code);
  const gate = ctx.trust.gate(ctx.workspace, listed.listing, ctx.installation, "reads");
  if (gate !== null) return { code: gate };
  return rangeFacts(ctx, listed.listing.entries, base);
}

// Plan.md D2 steps 1 to 9 with the trust listing entries of the caller.
async function rangeFacts(ctx: ObserveContext, entries: TrustListing["entries"], base: string): Promise<Fact<RebaseRange>> {
  const objectFormat = ctx.workspace.objectFormat;
  const idPattern = objectFormat === "sha256" ? /^[0-9a-f]{64}$/ : /^[0-9a-f]{40}$/;
  if (!idPattern.test(base)) return { code: "INVALID_REQUEST" };

  // Step 1.
  const o = await observe(ctx, false);
  if (!("value" in o)) return o;
  const { head, state } = o.value;
  if (state === "unknown") return refuse("unknown-operation");
  if (state !== "normal") return { code: "OPERATION_IN_PROGRESS" };
  if (head.state === "unborn") return refuse("unborn");
  if (head.state === "detached") return refuse("detached");
  if (head.oid === base) return refuse("at-head");

  // Step 2: research.md R10.
  const ancestor = await stepOf(ctx, rangeAncestorArgs(base, head.oid, objectFormat), createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM }));
  if (!("exit" in ancestor)) return ancestor;
  if (ancestor.exit.exitCode === 1) return refuse("not-ancestor");
  if (ancestor.exit.exitCode !== 0) return { code: "GIT_FAILED" };

  // Step 3.
  const count = await revCount(ctx, rangeCountArgs(base, head.oid, objectFormat, false));
  if (!("value" in count)) return count;
  if (count.value > INTERACTIVE_REBASE_COMMITS) return RANGE_LIMIT;
  const merges = await revCount(ctx, rangeCountArgs(base, head.oid, objectFormat, true));
  if (!("value" in merges)) return merges;

  // Step 4. shortcut: a raw log above REBASE_RANGE_BYTES refuses, also when the cut messages would fit; read each message alone to lift it.
  // shortcut: `%B` ends at a NUL byte of the message, so a NUL does not set `messageCut` (data-model §2); add a `cat-file` read of each message to close it.
  const log = await readOut(ctx, rangeLogArgs(base, head.oid, objectFormat), REBASE_RANGE_BYTES);
  if ("limited" in log) return RANGE_LIMIT;
  if (!("value" in log)) return log;
  const parsed = parseRangeLog(log.value, idPattern);
  if (parsed === null || parsed.commits.length !== count.value) return { code: "MALFORMED_GIT_OUTPUT" };
  const { commits, keys } = parsed;
  const ids = new Set(commits.map((c) => c.oid));

  // Step 5.
  const unpublished = await readOut(ctx, unpublishedArgs(base, head.oid, objectFormat), (count.value + 1) * 65);
  if ("limited" in unpublished) return { code: "MALFORMED_GIT_OUTPUT" };
  if (!("value" in unpublished)) return unpublished;
  const kept = lossy.decode(unpublished.value).split("\n");
  if (kept.pop() !== "" || !kept.every((id) => ids.has(id))) return { code: "MALFORMED_GIT_OUTPUT" };
  const held = new Set(kept);
  const publishedIds = commits.filter((c) => !held.has(c.oid)).map((c) => c.oid);
  const force = await forceNoteOf(ctx, head, base, commits.length, entries);
  if (!("value" in force)) return "refused" in force ? { code: force.refused } : force;

  // Step 6: the refs of the step 1 listing.
  const current = refKey(head.target);
  const otherBranches = [...o.value.refs.oids].filter(([key, oid]) => key.startsWith(HEADS) && key !== current && ids.has(oid)).map(([key]) => refText(key));

  // Step 7.
  const tracked = await trackedChanges(ctx);
  if (!("value" in tracked)) return tracked;

  // Step 8: builtin/rebase.c `rebase_config` reads `rebase.autoSquash` with `git_config_bool`.
  const autoSquash = lastBool(entries, "rebase.autosquash");
  if (autoSquash === null) return refuse("invalid-config");

  // Step 9: research.md R6. Only a name without a space goes to Git.
  const rows = commits.map((c, i) => ({ oid: c.oid, key: keys[i]! }));
  const names = [...new Set(keys.map(fixupName).filter((name): name is string => name !== null && !name.includes(" ")))];
  const resolved = await resolveNames(ctx, names, idPattern);
  if (!("value" in resolved)) return resolved;

  const bound = {
    head: { branch: head.target, oid: head.oid },
    base,
    commits,
    merges: merges.value,
    published: { count: publishedIds.length, ids: publishedIds },
    forceNote: force.value === null ? null : { tracking: force.value.trackingRef },
    otherBranches,
    autoSquash: autoSquash.source === "default" ? null : { value: autoSquash.value, scope: autoSquash.source.scope, file: autoSquash.source.origin },
  };
  const digest = createHash("sha256").update(JSON.stringify(bound)).digest("hex");
  // Outside the digest: a setting that changed after the read gives its own refusal, and stops no plan without a message.
  const marked = utf8Commits(entries) ? commits : commits.map((c) => ({ ...c, encodingUnsupported: true as const }));
  const value: RebaseRange = { ...bound, commits: marked, clean: !tracked.value, autosquashOrder: resolved.value === null ? null : autosquash(rows, resolved.value), digest };
  return encodedBytes(value) > REBASE_RANGE_BYTES ? RANGE_LIMIT : { value };
}

// ---- Feature 023 plan.md D4 to D8: the `interactive-rebase` workbench action ----

type RebasePayload = PayloadOf<"interactive-rebase">;
interface RebaseBound {
  head: RebaseRange["head"];
  base: string;
  digest: string;
  rows: RebasePayload["rows"];
  messages: RebasePayload["messages"];
  rebaseMerges: boolean;
}
const ACTION = "interactive-rebase" as const;

// Plan.md D7 (research R13). The runner adds `-C <root>`.
export const rebaseArgs = (base: string, rebaseMerges: boolean): string[] => [
  "--no-lazy-fetch",
  ...TODO_CONFIG,
  "rebase",
  "--interactive",
  "--no-autosquash",
  "--no-update-refs",
  rebaseMerges ? "--rebase-merges" : "--no-rebase-merges",
  "--no-autostash",
  "--empty=stop",
  "--end-of-options",
  base,
];

// Data-model §4. The `todo` file comes only from `todoText` of the reviewed rows, and `editor.sh` comes from the shell.
export function planFiles(planId: string, rebaseDir: string, bound: RebaseBound): Map<string, Uint8Array> {
  const text = (value: string) => new TextEncoder().encode(value);
  const files = new Map<string, Uint8Array>([
    ["id", text(`${planId}\n`)],
    ["expect", text(`${bound.head.branch}\n${bound.base}\n${bound.head.oid}\n`)],
    ["rebase-dir", text(`${rebaseDir}\n`)],
  ]);
  if (bound.rebaseMerges) for (const [oid, word] of commandsOf(bound.rows)) files.set(`commands/${oid}`, text(`${word}\n`));
  else files.set("todo", text(todoText(bound.rows)));
  for (const m of bound.messages) files.set(`messages/${m.oid}`, text(m.text));
  return files;
}

// Gives the folder of the program. 001 contract §9: a failed file step gives GIT_FAILED.
// Plan.md D11: the files of a WSL plan go into the distro. Its Windows record holds `meta.json`, the row of each message without its text, and the notes of the service.
async function writePlan(ctx: WorkbenchContext, plans: string, planId: string, files: Map<string, Uint8Array>, meta: Record<string, unknown>): Promise<Fact<string>> {
  const folder = join(plans, planId);
  const wsl = ctx.workspace.wsl !== undefined;
  const record = new TextEncoder().encode(JSON.stringify(meta));
  if ([...files.values()].reduce((sum, bytes) => sum + bytes.length, record.length) > REBASE_PLAN_BYTES) return { code: "INVALID_REQUEST" };
  const write = (name: string, bytes: Uint8Array) => writeFile(join(folder, name), bytes, { flag: "wx" });
  try {
    await mkdir(folder, { recursive: true });
    // First: its `servicePid` keeps the plan from the start sweep of another application process.
    await write("meta.json", record);
    for (const child of ["commands", "messages"]) await mkdir(join(folder, child));
    for (const [name, bytes] of files) {
      if (!wsl) await write(name, bytes);
      else if (name.startsWith("messages/")) await write(name, new Uint8Array());
    }
    const program = wsl ? await wslWritePlan(ctx, planId, files) : { value: folder };
    if (!("value" in program)) return program;
    if (wsl) await write(WSL_FOLDER, new TextEncoder().encode(program.value));
    const opened = await openOffers(plans, planId, null, wsl ? program.value : undefined);
    return "value" in opened ? program : opened;
  } catch {
    return { code: "GIT_FAILED" };
  }
}

registerWorkbenchAction<typeof ACTION, RebaseBound>(ACTION, {
  async observe(ctx, p, common) {
    if (ctx.rebasePlans === undefined) return { refused: "SERVICE_UNAVAILABLE" };
    const range = await rangeFacts(ctx, common.listing.entries, p.base);
    if (!("value" in range)) {
      const reason = (range as { reason?: string }).reason;
      return reason === undefined ? range : { refused: "WORKBENCH_UNAVAILABLE", result: { reason } };
    }
    if (range.value.digest !== p.digest) return { refused: "STALE_REVIEW", result: { reason: "range-changed" } };
    const rule = reviewRule(range.value, p);
    if (rule === "COMMIT_ENCODING_UNSUPPORTED") return { refused: rule };
    if (rule !== null) return { refused: "WORKBENCH_UNAVAILABLE", result: { reason: rule } };
    const { head } = range.value;
    return {
      bound: { head, base: p.base, digest: p.digest, rows: p.rows, messages: p.messages, rebaseMerges: p.rebaseMerges },
      plan: { branch: head.branch, head: head.oid, base: p.base, rebaseMerges: p.rebaseMerges, counts: countsOf(p.rows) },
    };
  },
  started: () => ACTION,
  async run(r, _p, bound) {
    const { ctx, q } = r;
    const plans = ctx.rebasePlans!;
    const planId = crypto.randomUUID();
    const notStarted = async (f: Failure | Stop) => {
      // `reconcile` gives null only for a stopped step, and this path passes none.
      const settled = (await r.reconcile([]))!;
      const canceled = settled.canceled || (isStop(f) && f.stop === "canceled");
      const code = isStop(f) ? "DEADLINE" : f.code;
      r.finish(canceled ? { type: "no-effects", observed: "canceled" } : { type: "no-effects", observed: "failed", code }, { action: ACTION, outcome: "not-started" });
    };
    const rebaseDir = await gitPathOf(ctx, "rebase-merge");
    if (!("value" in rebaseDir)) return notStarted(rebaseDir);
    const wsl = ctx.workspace.wsl;
    if (wsl !== undefined) await sweepPlans(plans, q);
    const dir = wsl === undefined ? rebaseDir.value : linuxPathOf(rebaseDir.value);
    if (dir === null) return notStarted({ code: "MALFORMED_GIT_OUTPUT" });
    const meta = { planId, gitDirectory: ctx.workspace.gitDirectory, branch: bound.head.branch, base: bound.base, oldTip: bound.head.oid, rows: bound.rows, rebaseMerges: bound.rebaseMerges, wsl: wsl === undefined ? null : wsl.distro, servicePid: process.pid, created: new Date().toISOString() };
    const program = await writePlan(ctx, plans, planId, planFiles(planId, dir, bound), meta);
    if (!("value" in program)) {
      // 001 contract §12: after a stopped write, the Linux process can still write. Without the process-end fact, the record stays for the next Start.
      if (wsl === undefined || (await processEnd(q)) === "fact") await removePlan(plans, planId, q);
      return notStarted(program);
    }
    try {
      await ctx.rebaseCheckpoint?.("before-git");
      const end = await r.step(rebaseArgs(bound.base, bound.rebaseMerges), "interactive-rebase", { rebasePlan: planId });
      const reconciled = await r.reconcile([end]);
      if (reconciled === null) return r.unknown({ code: "GIT_FAILED" }, { action: ACTION });
      const decided = await startOutcome(q, plans, planId, program.value, bound, end, reconciled.canceled);
      if ("unknown" in decided) return r.unknown(decided.unknown, { action: ACTION });
      r.finish(decided.event, decided.result);
    } finally {
      runningPlans.delete(planId);
    }
  },
});

type Decided = { event: OperationEvent; result: Record<string, unknown> & { outcome?: string } } | { unknown: Failure | Stop; result: { outcome?: string } };

// Plan.md D8 Start table. The first row that matches decides. No row reads the `rebase` exit code.
async function startOutcome(q: WorkbenchContext, plans: string, planId: string, programFolder: string, bound: RebaseBound, end: StepEnd, canceled: boolean): Promise<Decided> {
  const o = await observe(q, killed([end]));
  if (!("value" in o)) return { unknown: o, result: {} };
  const tail = end.outputTail === "" ? {} : { outputTail: end.outputTail };
  if (o.value.state === "rebasing") {
    const head = "oid" in o.value.head ? o.value.head.oid : null;
    const noted = head === null ? { value: null } : await noteReword(q, plans, planId, head);
    if (!("value" in noted)) return { unknown: noted, result: { outcome: "stopped" } };
    const dir = await gitPathOf(q, "rebase-merge");
    if (!("value" in dir)) return { unknown: dir, result: { outcome: "stopped" } };
    await settleOffers(plans, planId, dir.value);
    const facts = await rebaseFacts(q, o.value.index.unmerged, plans, head);
    if (!("value" in facts)) return { unknown: facts, result: { outcome: "stopped" } };
    const { planId: _id, ...rebase } = facts.value;
    return { event: { type: "failed-with-effects" }, result: { action: ACTION, outcome: "stopped", rebase, ...tail } };
  }
  if (o.value.state !== "normal") return { unknown: { code: "GIT_FAILED" }, result: {} };
  const result = await readBounded(join(programFolder, "result"), REBASE_STATE_LINE_BYTES);
  // The file exists, so the program ran, and Git can have moved the branch.
  if (result === "unreadable") return { unknown: { code: "GIT_FAILED" }, result: {} };
  await settleOffers(plans, planId, null);
  const missing = await missingMessages(plans, planId, null, null);
  // Plan.md D5 "Removal": only a fresh read without `rebase-merge` removes the plan. A failed read or an `unknown` state keeps it.
  await removePlan(plans, planId, q);
  const text = result instanceof Uint8Array ? Buffer.from(result).toString("latin1") : null;
  if (text === "stale\n") return { event: { type: "no-effects", observed: "failed", code: "STALE_REVIEW" }, result: { action: ACTION, reason: "range-changed" } };
  if (text !== "written\n") {
    if (end.refused !== null) return { event: { type: "no-effects", observed: "failed", code: end.refused }, result: { action: ACTION, outcome: "not-started" } };
    return { event: canceled ? { type: "no-effects", observed: "canceled" } : { type: "no-effects", observed: "failed", code: "GIT_FAILED" }, result: { action: ACTION, outcome: "not-started", ...tail } };
  }
  const tip = o.value.refs.oids.get(refKey(bound.head.branch));
  if (tip === undefined) return { unknown: { code: "GIT_FAILED" }, result: {} };
  if (!("value" in missing)) return { unknown: missing, result: {} };
  if (tip !== bound.head.oid) return { event: { type: "intended-effects-confirmed" }, result: { action: ACTION, outcome: "done", oldTip: bound.head.oid, newTip: tip, ...missing.value } };
  return { event: { type: "intended-effects-confirmed" }, result: { action: ACTION, outcome: "unchanged", tip, ...missing.value } };
}
