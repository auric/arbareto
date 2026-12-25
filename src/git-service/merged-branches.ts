// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 plan.md D5, research.md R5, data-model §3, and spec FR-030 to FR-039: Delete branches merged into a target.
// The listing binds the target object ID, and each delete binds the listed tip (004 FR-019). Commits never change, so a listed tip stays merged.

import { DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, MERGED_BATCH_ROWS, SYNC_REFS_BYTES, TRUST_INPUT_BYTES } from "../contracts/limits";
import { deleteSteps } from "./branch-ops";
import { isObjectId, isRefName } from "./commands";
import { createCollector } from "./git-runner";
import { isStop, stepOf, type Fact, type ObserveContext } from "./hunk-publish";
import { fileCheck, heldElsewhere, isHeadBranch, readWorktrees, refTarget, unavailable } from "./ref-facts";
import type { Head } from "./snapshot";
import { changedRefs, changes } from "./sync";
import { remoteHeadArgs } from "./sync-commands";
import { observe } from "./sync-integrate";
import { parseSymref } from "./sync-parsers";
import { copyRefs, dropRef, readOut, readWave, refKey, refText } from "./sync-review";
import { parseConfigListing, type ConfigEntry } from "./trust";
import { localConfigArgs, mergedArgs } from "./workbench-commands";
import { conclude, killed, registerWorkbenchAction, type StepEnd } from "./workbench-review";

const HEADS = "refs/heads/";
type Operation = "rebase" | "bisect";
type Reason = "other-worktree" | "head-unresolved" | "config-in-include" | "letter-case" | "invalid-name";

interface Row {
  ref: string;
  oid: string;
  section: boolean;
  reason: Reason | null;
  worktree: string | null;
  operation?: Operation;
  defaultOf: string | null;
}

type MergedBound = { targetOid: string; rows: Row[]; branches: string[] | null };

interface Listed {
  key: string;
  oid: string;
  upstream: string;
  remote: string;
}

// The listing keys of `mergedArgs`. Null: the output breaks the format.
function parseMerged(bytes: Uint8Array, objectFormat: Parameters<typeof isObjectId>[1]): Listed[] | null {
  const text = Buffer.from(bytes).toString("latin1");
  if (text === "") return [];
  if (!text.endsWith("\n")) return null;
  const rows: Listed[] = [];
  for (const line of text.slice(0, -1).split("\n")) {
    const f = line.split("\0");
    if (f.length !== 4 || !f[0]!.startsWith(HEADS) || !isObjectId(f[1]!, objectFormat) || (f[2] !== "" && !f[2]!.startsWith("refs/"))) return null;
    rows.push({ key: f[0]!, oid: f[1]!, upstream: f[2]!, remote: f[3]! });
  }
  return rows;
}

// A key that names a ref in UTF-8, so the payload can name it again.
const named = (key: string): boolean => refKey(refText(key)) === key;

// Research.md R5 default-branch note: `symbolic-ref -q` of each remote that an upstream names. builtin/symbolic-ref.c `check_symref`: `-q` exits 1 for an absent or a non-symbolic ref.
async function defaultRef(ctx: ObserveContext, remote: string): Promise<Fact<string | null>> {
  if (!isRefName(`refs/remotes/${remote}/HEAD`)) return { value: null };
  const out = createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM });
  const step = await stepOf(ctx, remoteHeadArgs(remote), out);
  if (!("exit" in step)) return step;
  if (step.exit.exitCode === 1) return { value: null };
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const target = out.limited ? null : parseSymref(out.take());
  return target === null ? { code: "MALFORMED_GIT_OUTPUT" } : { value: target };
}

// Feature 004 `deleteFacts`: the local file keys of each `branch.<name>` section. A key of an included file stays after `--remove-section`.
async function sections(ctx: ObserveContext, names: readonly string[], entries: readonly ConfigEntry[]): Promise<Fact<Map<string, { listed: number; own: number }>>> {
  const of = (list: readonly ConfigEntry[], name: string) => list.filter((e) => e.scope === "local" && e.key.slice(0, e.key.lastIndexOf(".")) === `branch.${name}`).length;
  const counts = new Map(names.map((name) => [name, { listed: of(entries, name), own: 0 }]));
  if ([...counts.values()].every((c) => c.listed === 0)) return { value: counts };
  const read = await readOut(ctx, localConfigArgs(), TRUST_INPUT_BYTES);
  if ("limited" in read) return { code: "OUTPUT_LIMIT" };
  if (!("value" in read)) return read;
  const local = parseConfigListing(read.value, false, ctx.workspace.repositoryId);
  if (local === null) return { code: "MALFORMED_GIT_OUTPUT" };
  for (const [name, c] of counts) c.own = of(local, name);
  return { value: counts };
}

registerWorkbenchAction<"delete-merged-branches", MergedBound>("delete-merged-branches", {
  precheck: (p) => (isRefName(p.target) && (p.branches ?? []).every(isRefName) ? null : { refused: "INVALID_REQUEST" }),
  async observe(ctx, p, common) {
    const head: Head = common.head;
    const of = ctx.workspace.objectFormat;
    const target = await refTarget(ctx, p.target);
    if (!("value" in target)) return target;
    const reads = await readWave([readOut(ctx, mergedArgs(target.value, of), SYNC_REFS_BYTES), readWorktrees(ctx)]);
    if (isStop(reads)) return reads;
    const [listing, worktrees] = reads;
    if ("limited" in listing) return { code: "OUTPUT_LIMIT" };
    if (!("value" in listing)) return listing;
    if (!("value" in worktrees)) return worktrees;
    const parsed = parseMerged(listing.value, of);
    if (parsed === null) return { code: "MALFORMED_GIT_OUTPUT" };
    // Spec FR-031: the current branch and the target are not listed.
    const { records } = worktrees.value;
    const listed = parsed.filter((l) => !isHeadBranch(records, head, l.key) && l.key !== refKey(p.target));
    // Spec FR-033: `mergedArgs` stops the read one row above the bound.
    if (listed.length > MERGED_BATCH_ROWS) return unavailable("limit");

    const valid = listed.filter((l) => named(l.key) && (l.remote === "" || named(l.remote)));
    const remotes = [...new Set(valid.filter((l) => l.upstream !== "" && l.remote !== "" && l.remote !== ".").map((l) => refText(l.remote)))];
    const names = valid.map((l) => refText(l.key).slice(HEADS.length));
    const second = await readWave([Promise.all(remotes.map((remote) => defaultRef(ctx, remote))), sections(ctx, names, common.listing.entries), Promise.all(names.map((name) => fileCheck(ctx, `${HEADS}${name}`)))]);
    if (isStop(second)) return second;
    const [defaults, counts, files] = second;
    const failed = defaults.find((d) => !("value" in d));
    if (failed !== undefined && !("value" in failed)) return failed;
    if (!("value" in counts)) return counts;
    const unreadable = files.find((f) => !("value" in f) && !("refused" in f));
    if (unreadable !== undefined && !("value" in unreadable)) return unreadable;
    const twins = new Set(names.filter((_, i) => "refused" in files[i]!));
    const defaultKeys = new Map(remotes.map((remote, i) => [remote, (defaults[i] as { value: string | null }).value]));

    const rows: Row[] = listed.map((l) => {
      const ref = refText(l.key);
      const remote = l.remote === "" ? null : refText(l.remote);
      if (!named(l.key) || (l.remote !== "" && !named(l.remote))) return { ref, oid: l.oid, section: false, reason: "invalid-name", worktree: null, defaultOf: null };
      const held = heldElsewhere(records, ref, head);
      const count = counts.value.get(ref.slice(HEADS.length))!;
      const reason = (held?.result?.reason as Reason | undefined) ?? (twins.has(ref.slice(HEADS.length)) ? "letter-case" : count.own < count.listed ? "config-in-include" : null);
      const worktree = typeof held?.result?.worktree === "string" ? held.result.worktree : null;
      const operation = held?.result?.operation as Operation | undefined;
      const defaultOf = remote !== null && l.upstream !== "" && defaultKeys.get(remote) === l.upstream ? remote : null;
      return { ref, oid: l.oid, section: count.own > 0, reason, worktree, ...(operation === undefined ? {} : { operation }), defaultOf };
    });
    const plan = {
      target: p.target,
      targetOid: target.value,
      rows: rows.map((r) => ({ ref: r.ref, oid: r.oid, available: r.reason === null, reason: r.reason, worktree: r.worktree, ...(r.operation === undefined ? {} : { operation: r.operation }), checked: r.reason === null && r.defaultOf === null, defaultOf: r.defaultOf })),
    };
    // Plan.md D5: the open review gives the rows and no token.
    if (p.branches === undefined) return { bound: { targetOid: target.value, rows, branches: null }, plan, token: false };
    // A checked branch that is no longer an available row: the rows changed after the open review.
    const available = new Set(rows.filter((r) => r.reason === null).map((r) => r.ref));
    if (!p.branches.every((b) => available.has(b))) return { refused: "STALE_REVIEW" };
    return { bound: { targetOid: target.value, rows, branches: [...p.branches] }, plan };
  },
  started: () => "delete-merged-branches",
  async run(r, p, b) {
    const chosen = new Set(b.branches!);
    // Spec FR-036: list order. Spec FR-039: `r.step` starts no process after Cancel.
    const order = b.rows.filter((row) => chosen.has(row.ref));
    const ends: StepEnd[] = [];
    let stop: { row: Row; end: StepEnd } | null = null;
    for (const [i, row] of order.entries()) {
      const steps = await deleteSteps(r, row.ref, row);
      ends.push(...steps);
      const bad = steps.find((end) => end.exit?.exitCode !== 0);
      if (bad !== undefined) {
        stop = { row, end: bad };
        break;
      }
      // Plan.md D5 G34a: a count only after every step of the branch exits 0.
      r.progress("delete-merged-branches", { branchIndex: i + 1, branchCount: order.length });
    }
    const action = "delete-merged-branches";
    const settled = await r.reconcile(ends);
    if (settled === null) return r.unknown({ code: "GIT_FAILED" }, { action });
    const o = await observe(r.q, killed(ends));
    if (!("value" in o)) return r.unknown(o, { action });
    const { refs, head, state, lock } = o.value;
    // Spec FR-039: the fresh listing gives the lists.
    const fresh = (row: Row) => refs.oids.get(refKey(row.ref));
    const failed = stop === null || stop.end.canceled ? null : { ref: stop.row.ref, reason: fresh(stop.row) !== undefined && fresh(stop.row) !== stop.row.oid ? ("moved" as const) : ("step-failed" as const) };
    const result = {
      action,
      // A failed section step can follow a done ref delete, so a ref can be in `deleted` and in `failed`.
      deleted: order.filter((row) => fresh(row) === undefined).map((row) => row.ref),
      failed,
      untouched: order.filter((row) => fresh(row) !== undefined && row.ref !== failed?.ref).map((row) => row.ref),
    };
    const expected = copyRefs(r.before.refs);
    for (const row of order) dropRef(expected, refKey(row.ref));
    const sameState = !lock && Bun.deepEquals(head, r.common.head, true) && state === r.common.operationState;
    conclude(
      r,
      {
        done: stop === null,
        intended: changes(expected, refs).length === 0 && sameState,
        changed: changedRefs(r.before.refs, refs).length > 0 || !sameState,
        canceled: settled.canceled,
        failed: stop?.end ?? null,
      },
      result,
    );
  },
});
