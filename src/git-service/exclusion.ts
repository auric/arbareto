// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T106: contract §5 "Mutations" and §6 "Recovery markers", "Cross-instance exclusion", and "Mutation frames".
// `applyHunk`, `applyFile`, and `commit` enter a mutation only through this module.

import type { MarkerFailure, MutationStarted } from "../contracts/channel";
import { BACKGROUND_YIELD_MS } from "../contracts/limits";
import { RunnerRefusal, type GitRunner, type RefusedCode } from "./git-runner";
import { sameIdentity } from "./identity";
import type { Workspace } from "./registration";

// Contract §6 "Cross-instance exclusion".
export const CROSS_INSTANCE_REMEDY = "Another Arbareto window runs a change in this repository. Wait until it ends, then try again.";
// Contract §9.
export const MARKER_FAILED_REMEDY = "Arbareto could not save its recovery record. Free disk space or restore write access to this folder, then try again.";
// Feature 027 plan.md "Texts": BUSY reason `yield`.
export const YIELD_TIMEOUT_TEXT = "The background fetch did not stop in 5 seconds. Try again.";
// Feature 027 plan.md "Texts": a `busy` reply with reason `yield`. The shell gives plain `busy` for a mutex name that its own instance holds (settings.rs `take`).
export const CROSS_INSTANCE_YIELD_TEXT = "Another Arbareto window did not release this repository in 5 seconds. Try again.";

export interface MutationEntry {
  operationId: string;
  kind: MutationStarted["kind"];
  // Only `applyHunk` and `applyFile` carry it (contract §6 "Mutation frames").
  direction?: MutationStarted["direction"];
  // Only `sync` carries it (feature 003 contract Δ6).
  action?: MutationStarted["action"];
  workspace: Pick<Workspace, "repositoryId" | "worktreeRoot" | "commonDirectory" | "commonIdentity">;
  // Feature 027 contract Δ4: a background fetch. A user mutation of the same common directory calls `cancel`.
  background?: { cancel(): void };
}

// `end` sends the `ended` frame after the terminal response and releases the exclusion.
export type Entered = { ok: true; markerId: string; end(endProcesses: boolean): void };
export type NotEntered =
  | { ok: false; code: "BUSY"; remedy?: { text: string }; reason?: "yield" | "cross-instance" }
  | { ok: false; code: "RECOVERY_MARKER_FAILED"; failure: MarkerFailure; folder: string; remedy: { text: string } }
  | { ok: false; code: "DEADLINE" }
  | { ok: false; code: "STATE_UNKNOWN" }
  | { ok: false; code: RefusedCode };

// Contract §8 and §9 (T114): `blocked` refuses entry with STATE_UNKNOWN. `settled` records the outcome before the slot frees.
export interface RecoveryGate {
  blocked(w: MutationEntry["workspace"]): boolean;
  settled(entry: MutationEntry, markerId: string): void;
}

type Slot = Pick<Workspace, "repositoryId" | "commonIdentity"> & { operationId: string; background?: MutationEntry["background"]; freed: PromiseWithResolvers<void> };

// `freed`: a slot of that workspace ended (contract §6 "Registration reuse and release").
// `yieldMs`: feature 027 plan.md D5 bound. Tests lower it.
export function createExclusion(runner: Pick<GitRunner, "started" | "ended" | "closeJob">, gate?: RecoveryGate, freed?: (repositoryId: string) => void, yieldMs = BACKGROUND_YIELD_MS) {
  // Contract §5: one mutation per common repository. A slot lives from `enter` to `end` or to a refusal.
  const slots = new Set<Slot>();
  const free = (slot: Slot) => {
    slots.delete(slot);
    slot.freed.resolve();
    freed?.(slot.repositoryId);
  };
  // Feature 027 plan.md D5: cancel each background holder, then wait at most `yieldMs` for every slot to free.
  const yieldOf = async (held: Slot[]): Promise<boolean> => {
    for (const s of held) s.background!.cancel();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ended = await Promise.race([Promise.all(held.map((s) => s.freed.promise)).then(() => true), new Promise<false>((done) => (timer = setTimeout(done, yieldMs, false)))]);
    clearTimeout(timer);
    return ended;
  };

  async function enter(entry: MutationEntry): Promise<Entered | NotEntered> {
    const w = entry.workspace;
    // Contract §9: the refusal comes before `started`, so no approval, lock, or Git process follows.
    if (gate?.blocked(w)) return { ok: false, code: "STATE_UNKNOWN" };
    const held = [...slots].filter((s) => sameIdentity(s.commonIdentity, w.commonIdentity));
    // Feature 027 plan.md D5: only a user mutation makes a background fetch yield. Any other overlap is BUSY.
    if (held.length > 0 && (entry.background !== undefined || held.some((s) => s.background === undefined))) return { ok: false, code: "BUSY" };
    const slot: Slot = { repositoryId: w.repositoryId, commonIdentity: w.commonIdentity, operationId: entry.operationId, background: entry.background, freed: Promise.withResolvers<void>() };
    // The slot is reserved before the wait, so a second user mutation gets BUSY.
    slots.add(slot);
    if (held.length > 0) {
      if (!(await yieldOf(held))) {
        free(slot);
        runner.closeJob(entry.operationId);
        return { ok: false, code: "BUSY", reason: "yield", remedy: { text: YIELD_TIMEOUT_TEXT } };
      }
      // Contract §9: the ended background run can leave an unknown outcome.
      if (gate?.blocked(w)) {
        free(slot);
        runner.closeJob(entry.operationId);
        return { ok: false, code: "STATE_UNKNOWN" };
      }
    }
    // Contract §6: a reply without a marker ID holds no mutex and no marker, so the service sends `closeJob`, not `ended`.
    const refuse = (result: NotEntered): NotEntered => {
      free(slot);
      runner.closeJob(entry.operationId);
      return result;
    };
    let reply;
    try {
      reply = await runner.started({
        operationId: entry.operationId,
        repositoryId: w.repositoryId,
        kind: entry.kind,
        ...(entry.direction === undefined ? {} : { direction: entry.direction }),
        ...(entry.action === undefined ? {} : { action: entry.action }),
        ...(entry.background === undefined ? {} : { background: true as const }),
        worktreeRoot: w.worktreeRoot,
        commonDirectory: w.commonDirectory,
      });
    } catch (error) {
      if (error instanceof RunnerRefusal) return refuse({ ok: false, code: error.code });
      free(slot);
      throw error;
    }
    if ("stop" in reply) return refuse({ ok: false, code: "DEADLINE" });
    // Feature 027 FR-007: only a background run gets this reason. It has no `freed` signal, so the schedule must not wait for one.
    if ("busy" in reply && entry.background !== undefined) return refuse({ ok: false, code: "BUSY", reason: "cross-instance", remedy: { text: CROSS_INSTANCE_REMEDY } });
    // Contract Δ4: the shell of another instance waited BACKGROUND_YIELD_MS for its background fetch.
    if ("busy" in reply) return refuse(reply.reason === "yield" ? { ok: false, code: "BUSY", reason: "yield", remedy: { text: CROSS_INSTANCE_YIELD_TEXT } } : { ok: false, code: "BUSY", remedy: { text: CROSS_INSTANCE_REMEDY } });
    if ("failure" in reply) return refuse({ ok: false, code: "RECOVERY_MARKER_FAILED", failure: reply.failure, folder: reply.folder, remedy: { text: MARKER_FAILED_REMEDY } });
    let ended = false;
    return {
      ok: true,
      markerId: reply.markerId,
      end(endProcesses: boolean): void {
        if (ended) return;
        ended = true;
        runner.ended(entry.operationId, endProcesses);
        gate?.settled(entry, reply.markerId);
        free(slot);
      },
    };
  }

  return {
    enter,
    // Contract §6 "Registration reuse and release" `unfinishedMutation`: a mutation of this workspace holds its slot.
    holds: (repositoryId: string): boolean => [...slots].some((s) => s.repositoryId === repositoryId),
    // The operation IDs that hold a slot of this common-directory identity.
    running: (commonIdentity: Workspace["commonIdentity"]): string[] => [...slots].filter((s) => sameIdentity(s.commonIdentity, commonIdentity)).map((s) => s.operationId),
    // Feature 027 contract Δ4 `yield` signal: cancel the background holder of `operationId`. True: a cancel went out.
    // A user mutation, an unknown ID, and an ended run get no cancel.
    yield(operationId: string): boolean {
      const slot = [...slots].find((s) => s.operationId === operationId && s.background !== undefined);
      slot?.background!.cancel();
      return slot !== undefined;
    },
    // Feature 027 spec Q3: a user action that needs the matching slots free makes their background holders yield, as `enter` does.
    // True: no matching slot is held after the wait. A user mutation that holds a slot gives false at once.
    async yieldBackground(match: (slot: Pick<Slot, "repositoryId" | "commonIdentity">) => boolean): Promise<boolean> {
      const held = [...slots].filter(match);
      if (held.some((s) => s.background === undefined)) return false;
      return held.length === 0 || ((await yieldOf(held)) && ![...slots].some(match));
    },
  };
}

export type Exclusion = ReturnType<typeof createExclusion>;
