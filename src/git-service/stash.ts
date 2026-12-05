// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 contract Δ3 `readStashes` and the stash views of `readCommitChanges` (plan.md D3, D5, data-model §1 to §4).

import { HISTORY_PARENTS_PER_COMMIT, STASH_LISTING_BYTES } from "../contracts/limits";
import { refExists } from "./branch-ops";
import { createCollector } from "./git-runner";
import { observePolicy, stepOf, type Fact, type ObserveContext } from "./hunk-publish";
import { encodedBytes } from "./read-steps";
import { stashListArgs } from "./workbench-commands";
import { parseStashList, type StashRecord } from "./workbench-parsers";

const STASH = "refs/stash";
const EMPTY = { value: { entries: [] as StashRecord[], complete: true } };

export type StashViews = { working: string; staged: string; untracked: string };
type List = { entries: StashRecord[]; complete: boolean };

// Plan.md D3 steps 1 and 2. A failed log read with an absent `refs/stash` gives the empty list.
export async function stashList(ctx: ObserveContext): Promise<Fact<List>> {
  const exists = await refExists(ctx, STASH);
  if (!("value" in exists)) return exists;
  if (!exists.value) return EMPTY;
  const out = createCollector({ maxBytes: STASH_LISTING_BYTES });
  const step = await stepOf(ctx, stashListArgs(), out);
  if (!("exit" in step)) return step;
  // Contract §5: a reached bound stops the process, so its exit status proves nothing.
  if (out.limited) return { code: "OUTPUT_LIMIT", reason: "STASH_LISTING_BYTES" };
  if (step.exit.exitCode !== 0) {
    const again = await refExists(ctx, STASH);
    if (!("value" in again)) return again;
    return again.value ? { code: "GIT_FAILED" } : EMPTY;
  }
  const parsed = parseStashList(out.take(), ctx.workspace.objectFormat);
  return parsed === null ? { code: "MALFORMED_GIT_OUTPUT" } : { value: parsed };
}

// The commit of each part (data-model §3). Only an entry with 2 or more parents has parts.
const PARTS = { working: (e: StashRecord) => e.oid, staged: (e: StashRecord) => e.parents[1], untracked: (e: StashRecord) => e.parents[2] } as const;

export function createStashes() {
  const served = new Map<string, StashRecord[]>();
  const views = new Map<string, StashViews>();
  const viewsOf = (repositoryId: string): StashViews => {
    let v = views.get(repositoryId);
    if (v === undefined) views.set(repositoryId, (v = { working: crypto.randomUUID(), staged: crypto.randomUUID(), untracked: crypto.randomUUID() }));
    return v;
  };
  return {
    // Contract Δ2: `readStashes` takes the `reads` trust gate before the first Git process. Only a succeeded read replaces the served list (data-model §4).
    async readStashes(ctx: ObserveContext): Promise<Fact<List & { views: StashViews }>> {
      const policy = await observePolicy(ctx, null);
      if (!("listing" in policy)) return policy;
      if (policy.gate !== null) return { code: policy.gate };
      const list = await stashList(ctx);
      if (!("value" in list)) return list;
      if (list.value.entries.some((e) => e.parents.length > HISTORY_PARENTS_PER_COMMIT)) return { code: "OUTPUT_LIMIT", reason: "HISTORY_PARENTS_PER_COMMIT" };
      const value = { ...list.value, views: viewsOf(ctx.workspace.repositoryId) };
      // JSON escapes can make the result larger than the Git output.
      if (encodedBytes(value) > STASH_LISTING_BYTES) return { code: "OUTPUT_LIMIT", reason: "STASH_LISTING_BYTES" };
      served.set(ctx.workspace.repositoryId, list.value.entries);
      return { value };
    },

    // Plan.md D5 second resolver. Null for another view, a wrong part, or an OID outside the last served list.
    commitTarget(repositoryId: string, viewId: string, oid: string): { parents: string[]; shallow: false; noReplace: true } | null {
      const v = views.get(repositoryId);
      const part = v === undefined ? undefined : (Object.keys(PARTS) as (keyof typeof PARTS)[]).find((p) => v[p] === viewId);
      if (part === undefined) return null;
      const holders = (served.get(repositoryId) ?? []).filter((e) => e.parents.length >= 2 && PARTS[part](e) === oid);
      if (holders.length === 0) return null;
      if (part === "untracked") return { parents: [], shallow: false, noReplace: true };
      // Crafted entries can hold one index commit under two parent-1 commits.
      const bases = new Set(holders.map((e) => e.parents[0]!));
      return bases.size === 1 ? { parents: [...bases], shallow: false, noReplace: true } : null;
    },

    isView: (viewId: string) => [...views.values()].some((v) => v.working === viewId || v.staged === viewId || v.untracked === viewId),

    release(repositoryId: string): void {
      served.delete(repositoryId);
      views.delete(repositoryId);
    },
  };
}
