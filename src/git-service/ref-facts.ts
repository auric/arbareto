// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 011 plan.md D15 "Side-effect-free fact module": the ref, worktree, and local branch reads of the workbench and the remote branch delete.
// This module registers nothing at load time, so `sync-review.ts` can import it without the load order of `branch-ops.ts`.

import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ErrorCode, WorkbenchUnavailableReason } from "../contracts/errors";
import { DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, REFLOG_SCAN_ENTRIES, SYNC_REBASE_TODO_BYTES, TRUST_INPUT_BYTES, WORKTREE_LISTING_BYTES, WORKTREE_RECORDS } from "../contracts/limits";
import { wslIdentityPath } from "../contracts/wsl-route";
import { batchCommandArgs, isObjectId } from "./commands";
import { createCollector } from "./git-runner";
import { objectStream } from "./history-view";
import { isStop, stepOf, type Fact, type ObserveContext } from "./hunk-publish";
import { isMissing, latin1 } from "./read-steps";
import { readBounded } from "./rebase-state";
import type { Head } from "./snapshot";
import { parseRevListCount } from "./sync-parsers";
import { listRefs, readOut, readWave, refKey, refText } from "./sync-review";
import { parseConfigListing, type ConfigEntry, type TrustListing } from "./trust";
import { headReflogArgs, headReflogExistsArgs, localConfigArgs, unmergedCountArgs, worktreeListArgs } from "./workbench-commands";
import { oidList, parseWorktrees, type WorktreeRecord } from "./workbench-parsers";

const HEADS = "refs/heads/";
const short = (ref: string) => ref.slice(HEADS.length);

// A refusal before any token. `result` holds the reason and its facts.
export type Refused = { refused: ErrorCode; result?: Record<string, unknown> };

export const unavailable = (reason: WorkbenchUnavailableReason, extra: Record<string, unknown> = {}): Refused => ({ refused: "WORKBENCH_UNAVAILABLE", result: { reason, ...extra } });

// The exact listing lookup of one ref, as `merge` and `rebase` read their source. A missing ref gives UNKNOWN_TARGET (contract Δ3).
export async function refTarget(ctx: ObserveContext, ref: string): Promise<Fact<string> | Refused> {
  const refs = await listRefs(ctx, ref);
  if (!("value" in refs)) return refs;
  const oid = refs.value.oids.get(refKey(ref));
  return oid === undefined ? { refused: "UNKNOWN_TARGET" } : { value: oid };
}

// One `rev-list --count` read. Its output is one count and LF, so more bytes break the grammar.
export async function revCount(ctx: ObserveContext, args: string[]): Promise<Fact<number>> {
  const out = await readOut(ctx, args, DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
  if ("limited" in out) return { code: "MALFORMED_GIT_OUTPUT" };
  if (!("value" in out)) return out;
  const n = parseRevListCount(out.value);
  return n === null ? { code: "MALFORMED_GIT_OUTPUT" } : { value: n };
}

// A branch that a rebase or a bisect of one worktree uses while HEAD is detached. `key` null: a state file is unreadable, so that worktree can use any branch.
interface Hold {
  key: string | null;
  worktree: string;
  operation: "rebase" | "bisect";
  // `rebase-merge/update-refs` names it: Git refuses only its delete.
  updateRef: boolean;
  current: boolean;
  detached: boolean;
  // The listed name of another hold. Git compares names as text, so Git itself does not see this one.
  listed?: true;
}

// The holds of each listed record, from the read of that list.
const HOLDS = new WeakMap<WorktreeRecord, readonly Hold[]>();
// The listed name of the HEAD branch, only when HEAD names it in another way. Null: unreadable, so that HEAD can hold any branch.
const LISTED = new WeakMap<WorktreeRecord, string | null>();

// On a case-insensitive file system, Git opens the file of `main` for `refs/heads/MAIN`, and its listing gives the name of the file, `main`. The real path gives the same name.
// Undefined: the listing has this exact name, or the ref has no file. Git finds a packed ref and a reftable ref by its exact name only. Null: unreadable.
// The folder `Topic` of `Topic/x` is no ref file. `refs` can be a link to another repository, so both paths start there.
// Git reads the target of a link, so a link to the file of `main` gives `main`.
async function listedKey(common: string, key: string): Promise<string | null | undefined> {
  try {
    const path = join(common, refText(key));
    if (!(await stat(path)).isFile()) return undefined;
    const [root, file] = await Promise.all([realpath(join(common, "refs")), realpath(path)]);
    const listed = refKey(`refs/${relative(root, file).replaceAll(sep, "/")}`);
    return listed === key ? undefined : listed;
  } catch (error) {
    return isMissing(error) ? undefined : null;
  }
}

const present = (path: string): Promise<boolean | null> => stat(path).then(() => true, (error: unknown) => (isMissing(error) ? false : null));

// Git v2.55.0 and v2.56.0 branch.c `prepare_checked_out_branches`, wt-status.c `wt_status_check_rebase`, `wt_status_check_bisect`, and `get_branch`,
// and sequencer.c `sequencer_get_update_refs_state`. `admin` is the administration folder of one worktree.
async function stateHolds(admin: string, objectFormat: "sha1" | "sha256"): Promise<Pick<Hold, "key" | "operation" | "updateRef">[]> {
  const named = async (name: string, operation: Hold["operation"]) => {
    const bytes = await readBounded(join(admin, name), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
    if (bytes === "unreadable") return [{ key: null, operation, updateRef: false }];
    const text = bytes === null ? "" : latin1(bytes).replace(/\n+$/, "");
    const branch = text.startsWith(HEADS) ? short(text) : text;
    // `detached HEAD` and the object ID of a start on a commit name no branch, so their keys match no ref that Git lists for them.
    return branch === "" ? [] : [{ key: `${HEADS}${branch}`, operation, updateRef: false }];
  };
  const rebase = async () => {
    for (const dir of ["rebase-apply", "rebase-merge"]) {
      const at = await present(join(admin, dir));
      if (at === false) continue;
      // `git am` uses the same folder and holds no branch.
      const am = at !== null && dir === "rebase-apply" ? await present(join(admin, dir, "applying")) : false;
      if (at === null || am === null) return [{ key: null, operation: "rebase" as const, updateRef: false }];
      return am ? [] : named(`${dir}/head-name`, "rebase");
    }
    return [];
  };
  const bisect = async () => {
    const log = await present(join(admin, "BISECT_LOG"));
    return log === null ? [{ key: null, operation: "bisect" as const, updateRef: false }] : log ? named("BISECT_START", "bisect") : [];
  };
  // Three lines for each ref: the name, the object ID before, and the object ID after. Git ignores a broken file, and the rebase can still write its refs.
  const updates = async () => {
    const bytes = await readBounded(join(admin, "rebase-merge", "update-refs"), SYNC_REBASE_TODO_BYTES);
    if (bytes === null) return [];
    const lines = bytes === "unreadable" ? null : latin1(bytes).split("\n");
    const whole = lines !== null && lines.pop() === "" && lines.length % 3 === 0 && lines.every((line, i) => (i % 3 === 0 ? line.startsWith("refs/") : isObjectId(line, objectFormat)));
    return whole ? lines.filter((_, i) => i % 3 === 0).map((key) => ({ key, operation: "rebase" as const, updateRef: true })) : [{ key: null, operation: "rebase" as const, updateRef: true }];
  };
  return (await Promise.all([rebase(), bisect(), updates()])).flat();
}

// worktree.c `get_worktrees_internal`: the common folder, then each `worktrees/<id>` of it with a `gitdir` file. Git reads them also when the folder of the worktree is gone.
async function readHolds({ workspace: w }: ObserveContext, records: readonly WorktreeRecord[]): Promise<void> {
  const main = records[0];
  if (main === undefined) return;
  // Contract §11: Linux Git prints Linux paths, and the workspace roots are their UNC identity forms.
  const place = (path: string) => (w.wsl === undefined ? path : (wslIdentityPath(w.wsl.distro, path) ?? path));
  const add = async (admin: string, record: WorktreeRecord | undefined, worktree: string) => {
    const facts = { worktree, current: resolve(admin) === resolve(w.gitDirectory), detached: record?.detached ?? true };
    const holds: Hold[] = (await stateHolds(admin, w.objectFormat)).map((h) => ({ ...h, ...facts }));
    const listed = await Promise.all(holds.map(async (h) => (h.key === null ? undefined : await listedKey(w.commonDirectory, h.key))));
    const at = record ?? main;
    HOLDS.set(at, [...(HOLDS.get(at) ?? []), ...holds, ...holds.flatMap((h, i) => (listed[i] === undefined ? [] : [{ ...h, key: listed[i], listed: true as const }]))]);
  };
  const root = join(w.commonDirectory, "worktrees");
  let ids: string[] = [];
  try {
    ids = await readdir(root);
  } catch (error) {
    if (!isMissing(error)) HOLDS.set(main, [{ key: null, worktree: main.path, operation: "rebase", updateRef: true, current: false, detached: true }]);
  }
  await Promise.all([
    ...records.map(async (r) => {
      const listed = r.branchKey === null ? undefined : await listedKey(w.commonDirectory, r.branchKey);
      if (listed !== undefined) LISTED.set(r, listed);
    }),
    // branch.c skips a bare main worktree.
    ...(main.bare ? [] : [add(w.commonDirectory, main, main.path)]),
    ...ids.map(async (id) => {
      const admin = join(root, id);
      const link = await readBounded(join(admin, "gitdir"), DIAGNOSTIC_RETAINED_BYTES_PER_STREAM);
      if (link === null || (link instanceof Uint8Array && link.length === 0)) return;
      const text = link === "unreadable" ? admin : Buffer.from(link).toString("utf8").trimEnd().replace(/\/\.git$/, "");
      const path = resolve((w.wsl === undefined ? isAbsolute(text) : text.startsWith("/")) ? place(text) : join(admin, text));
      // An unmatched folder keeps its holds, and the main record then names them.
      const record = records.find((r) => !r.main && resolve(place(r.path)) === path);
      await add(admin, record, record?.path ?? text);
    }),
  ]);
}

// Contract Δ3 `readWorktrees` with its Δ5 bounds. `digest` binds the listing bytes.
export async function readWorktrees(ctx: ObserveContext): Promise<Fact<{ records: WorktreeRecord[]; digest: string }>> {
  const read = await readOut(ctx, worktreeListArgs(), WORKTREE_LISTING_BYTES);
  if ("limited" in read) return { code: "OUTPUT_LIMIT", reason: "WORKTREE_LISTING_BYTES" };
  if (!("value" in read)) return read;
  const records = parseWorktrees(read.value, ctx.workspace.objectFormat);
  if (records === null) return { code: "MALFORMED_GIT_OUTPUT" };
  if (records.length > WORKTREE_RECORDS) return { code: "OUTPUT_LIMIT", reason: "WORKTREE_RECORDS" };
  await readHolds(ctx, records);
  return { value: { records, digest: new Bun.CryptoHasher("sha256").update(read.value).digest("hex") } };
}

// Data-model §8: Git names no branch for a `headUnresolved` record, so that record can hold any branch.
export function unresolvedRefusal(records: readonly WorktreeRecord[]): Refused | null {
  const unknown = records.find((r) => r.headUnresolved || LISTED.get(r) === null);
  return unknown === undefined ? null : unavailable("head-unresolved", { worktree: unknown.path });
}

// What Git refuses for a branch that a rebase or a bisect uses. `delete`: branch.c `branch_checked_out`. `checkout`: worktree.c `is_shared_symref`, with a detached HEAD only
// and without the update-refs list. `switch`: as `checkout`, but branch.c `die_if_checked_out` leaves the current worktree out.
export type HoldUse = "delete" | "checkout" | "switch";
const holdsOf = (records: readonly WorktreeRecord[], use: HoldUse) => records.flatMap((r) => HOLDS.get(r) ?? []).filter((h) => use === "delete" || (h.key !== null && h.detached && !h.updateRef && (use === "checkout" || !h.current)));

// The keys of the branches that a rebase or a bisect of any worktree uses, for branch.c `branch_checked_out`.
export const operationKeys = (records: readonly WorktreeRecord[]): string[] => holdsOf(records, "delete").flatMap((h) => (h.key === null || h.listed ? [] : [h.key]));

// The refusal for a `ref` that a rebase or a bisect uses, or null. The app deletes with `update-ref`, which checks no worktree, so an unreadable state refuses a delete.
export function operationRefusal(records: readonly WorktreeRecord[], ref: string, use: HoldUse): Refused | null {
  const holds = holdsOf(records, use);
  const hold = holds.find((h) => h.key === refKey(ref));
  if (hold !== undefined) return unavailable("other-worktree", { worktree: hold.worktree, operation: hold.operation });
  const unknown = holds.find((h) => h.key === null);
  return unknown === undefined ? null : unavailable("head-unresolved", { worktree: unknown.worktree });
}

// Spec 017 FR-031: the branch of HEAD, also when HEAD names it in another letter case.
export const isHeadBranch = (records: readonly WorktreeRecord[], head: Head, key: string): boolean =>
  head.state !== "detached" && (refKey(head.target) === key || records.some((r) => r.branchKey === refKey(head.target) && LISTED.get(r) === key));

// builtin/branch.c `replace_each_worktree_head_symref` compares names as text, so a rename leaves such a HEAD without a commit.
export function listedElsewhere(records: readonly WorktreeRecord[], ref: string): Refused | null {
  const holder = records.find((r) => LISTED.get(r) === refKey(ref));
  return holder === undefined ? null : unavailable("other-worktree", { worktree: holder.path });
}

// The refusal for a `ref` that another worktree holds, or null. A worktree record holds one branch, so the current record holds only the HEAD branch.
export function heldElsewhere(records: readonly WorktreeRecord[], ref: string, head: Head, use: HoldUse = "delete"): Refused | null {
  if (head.state !== "detached" && head.target === ref) return null;
  const own = isHeadBranch(records, head, refKey(ref));
  if (own && use === "delete") return unavailable("current-branch");
  const held = records.find((r) => r.branchKey === refKey(ref));
  if (held !== undefined) return unavailable("other-worktree", { worktree: held.path });
  // A switch to the listed name keeps the branch of this HEAD.
  return (own && use === "switch" ? null : listedElsewhere(records, ref)) ?? unresolvedRefusal(records) ?? operationRefusal(records, ref, use);
}

// refs/files-backend.c opens the file of `Topic` for a packed `topic`, so a delete or a rename of the listed `topic` removes both branches. Tags and tracking branches are the same.
// Git removes a link and keeps its target, so a link with this exact name shares nothing.
export async function fileCheck(ctx: ObserveContext, ref: string): Promise<Fact<null> | Refused> {
  const path = join(ctx.workspace.commonDirectory, ref);
  const link = await lstat(path).then((s) => s.isSymbolicLink(), () => false);
  if (link && (await readdir(dirname(path)).catch((): string[] => [])).includes(basename(path))) return { value: null };
  const listed = await listedKey(ctx.workspace.commonDirectory, refKey(ref));
  return listed === undefined ? { value: null } : listed === null ? { code: "REPOSITORY_UNAVAILABLE" } : unavailable("letter-case");
}

// Data-model §4 `reflogKeeps`: the entries of the HEAD reflog. builtin/reflog.c `cmd_reflog_exists`: exit 0 when the reflog exists, 1 when it does not.
async function headReflog(ctx: ObserveContext): Promise<Fact<string[]>> {
  const out = createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM });
  const exists = await stepOf(ctx, headReflogExistsArgs(), out);
  if (!("exit" in exists)) return exists;
  // Only exit 1 with no output is the absent answer.
  if (exists.exit.exitCode === 1) return out.bytes === 0 && exists.stderrBytes === 0 ? { value: [] } : { code: "GIT_FAILED" };
  if (exists.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  // `-n` caps the entries at REFLOG_SCAN_ENTRIES, so more bytes break the grammar.
  const read = await readOut(ctx, headReflogArgs(), REFLOG_SCAN_ENTRIES * 65);
  if ("limited" in read) return { code: "MALFORMED_GIT_OUTPUT" };
  if (!("value" in read)) return read;
  const oids = oidList(read.value, ctx.workspace.objectFormat);
  return oids === null ? { code: "MALFORMED_GIT_OUTPUT" } : { value: oids };
}

// The count of local file keys that `keep` takes. The listing of the review counts the included files too (git-config(1) `--no-includes`).
export async function localSectionKeys(ctx: ObserveContext, keep: (e: ConfigEntry) => boolean): Promise<Fact<number>> {
  const read = await readOut(ctx, localConfigArgs(), TRUST_INPUT_BYTES);
  if ("limited" in read) return { code: "OUTPUT_LIMIT" };
  if (!("value" in read)) return read;
  const entries = parseConfigListing(read.value, false, ctx.workspace.repositoryId);
  return entries === null ? { code: "MALFORMED_GIT_OUTPUT" } : { value: entries.filter(keep).length };
}

// Data-model §4 facts of one local branch. `section`: the local file holds a `branch.<name>` key.
export interface DeleteFacts {
  oid: string;
  onlyHere: number;
  reflogKeeps: boolean;
  section: boolean;
}

// Plan.md D4 delete reads after the worktree check. Feature 004 plan.md D10 "Also delete the branch" reads them too. `known`: the tip from a `refTarget` read of the caller.
// The reads run together in one `readWave`. Then the checks keep the read order, so the first failing check decides.
export async function deleteFacts(ctx: ObserveContext, ref: string, listing: Pick<TrustListing, "entries">, known?: string): Promise<Fact<DeleteFacts> | Refused> {
  // builtin/branch.c `delete_branch_config` removes the `branch.<name>` section. A key prints as section, subsection, and a variable without a dot.
  const inSection = (e: ConfigEntry) => e.scope === "local" && e.key.slice(0, e.key.lastIndexOf(".")) === `branch.${short(ref)}`;
  const listed = listing.entries.filter(inSection).length;
  const tipRead: Promise<Fact<string> | Refused> = known === undefined ? refTarget(ctx, ref) : Promise.resolve({ value: known });
  const reads = await readWave([
    tipRead,
    tipRead.then<Fact<number> | Refused>((t) => ("value" in t ? revCount(ctx, unmergedCountArgs(t.value, short(ref), ctx.workspace.objectFormat)) : t)),
    headReflog(ctx),
    listed === 0 ? { value: 0 } : localSectionKeys(ctx, inSection),
    fileCheck(ctx, ref),
  ]);
  if (isStop(reads)) return reads;
  const [tip, count, reflog, own, file] = reads;
  if (!("value" in tip)) return tip;
  if (!("value" in file)) return file;
  if (!("value" in count)) return count;
  if (!("value" in reflog)) return reflog;
  if (!("value" in own)) return own;
  // `config --local --remove-section` changes the local file alone. A key of an included file would stay, and Git exits 128 when the local file holds no key.
  if (own.value < listed) return unavailable("config-in-include");
  return { value: { oid: tip.value, onlyHere: count.value, reflogKeeps: reflog.value.includes(tip.value), section: own.value > 0 } };
}

// The subject of each commit from `cat-file --batch-command -Z`. Null: the object is above HISTORY_COMMIT_OBJECT_BYTES.
export async function subjectsOf(ctx: ObserveContext, oids: readonly string[]): Promise<Fact<(string | null)[]>> {
  if (oids.length === 0) return { value: [] };
  const stream = objectStream(oids, ctx.workspace.objectFormat);
  const step = await stepOf(ctx, batchCommandArgs(), stream, new TextEncoder().encode(oids.map((oid) => `contents ${oid}\0`).join("")));
  if (!("exit" in step)) return step;
  const answers = stream.result();
  if (answers === "MALFORMED_GIT_OUTPUT") return { code: step.exit.exitCode !== 0 && !stream.limited ? "GIT_FAILED" : "MALFORMED_GIT_OUTPUT" };
  if (step.exit.exitCode !== 0) return { code: "GIT_FAILED" };
  const subjects: (string | null)[] = [];
  for (const answer of answers) {
    if (answer === "missing") return { code: "OBJECT_MISSING" };
    subjects.push(answer === "large" ? null : answer.subject);
  }
  return { value: subjects };
}
