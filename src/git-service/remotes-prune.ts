// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 022 contract Δ3 `prune-check` and `remote-prune`, data-model §4, and research.md R4. This module registers nothing at load time,
// so `sync.ts` can import it.

import { PRUNE_CANDIDATES } from "../contracts/limits";
import { isRefName } from "./commands";
import type { Workspace } from "./registration";

const L = "--no-lazy-fetch";

export const pruneCheckArgs = (remote: string): string[] => {
  if (remote.length === 0 || remote.includes("\0")) throw new TypeError("argument refused");
  return [L, "fetch", "--prune", "--no-prune-tags", "--dry-run", "--porcelain", "--no-recurse-submodules", "--", remote];
};
export const pruneApplyArgs = (): string[] => [L, "update-ref", "--stdin", "-z"];

// git-update-ref(1) `--stdin -z`: `option SP no-deref NUL`, then `delete SP <ref> NUL <old-oid> NUL`. `option` applies to the next command only.
export function pruneInput(candidates: readonly PruneCandidate[]): Uint8Array {
  const parts = candidates.map((c) => `option no-deref\0delete ${c.ref}\0${c.oldOid}\0`);
  return new Uint8Array(Buffer.from(parts.join(""), "utf8"));
}

// ---- Prune plans (data-model §4) ----

export interface PruneCandidate {
  ref: string;
  oldOid: string;
}

interface PrunePlan {
  repositoryId: string;
  remote: string;
  candidates: PruneCandidate[];
}

// The service holds the refs and object IDs. One plan per repository: a newer check replaces it, and a run uses it once.
export const plans = new Map<string, PrunePlan>();

export type PruneOutcome =
  | { state: "empty" }
  | { state: "ready"; planId: string; count: number; candidates: { shortName: string }[] }
  | { state: "refused"; reason: "prune-outside-remote-tracking" | "prune-too-many"; count: number };

// Spec FR-019: the candidates are the porcelain lines with the flag `-` (git-fetch(1) "OUTPUT").
export function prunePlan(w: Pick<Workspace, "repositoryId">, remote: string, lines: readonly { flag: string; oldObjectId: string; ref: string }[]): PruneOutcome {
  const candidates = lines.filter((l) => l.flag === "-").map((l) => ({ ref: l.ref, oldOid: l.oldObjectId }));
  for (const [id, plan] of plans) if (plan.repositoryId === w.repositoryId) plans.delete(id);
  if (candidates.length === 0) return { state: "empty" };
  // gitglossary(7): `refs/remotes/` is the remote-tracking namespace (research.md R4).
  if (candidates.some((c) => !c.ref.startsWith("refs/remotes/") || !isRefName(c.ref))) return { state: "refused", reason: "prune-outside-remote-tracking", count: candidates.length };
  if (candidates.length > PRUNE_CANDIDATES) return { state: "refused", reason: "prune-too-many", count: candidates.length };
  const planId = crypto.randomUUID();
  plans.set(planId, { repositoryId: w.repositoryId, remote, candidates });
  return { state: "ready", planId, count: candidates.length, candidates: candidates.map((c) => ({ shortName: c.ref.slice("refs/remotes/".length) })) };
}

// Test seam: the held plans of one repository.
export const heldPlans = (repositoryId: string): number => [...plans.values()].filter((p) => p.repositoryId === repositoryId).length;

// Contract Δ3: a plan expires when its repository closes.
export function releasePlans(repositoryId: string): void {
  for (const [planId, plan] of plans) if (plan.repositoryId === repositoryId) plans.delete(planId);
}
