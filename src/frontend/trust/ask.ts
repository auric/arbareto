// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { SYNC_ACTIONS, TrustAction, WORKBENCH_ACTIONS } from "../../contracts/channel";
import type { BridgeResponse } from "../bridge";
import { isObject } from "../lib/utils";

// Feature 004 plan.md D12 "Ask", spec FR-069 and FR-072. Contract Δ6 names the dialog action, Δ7 the refusal codes.

/** Asks through the shell task dialog. True after an approval and the full read that follows it. */
export type AskTrust = (action: TrustAction) => Promise<boolean>;

/** Contract Δ7: a class that needs approval without one refuses with one of these codes before any process. */
export const needsTrust = (response: BridgeResponse) => response.code === "TRUST_REQUIRED" || response.code === "TRUST_CHANGED";

/** Feature 004 contract Δ3 `reviewWorkbench`: the gate of a trust refusal (plan.md O-20), or null when the result names none. */
export function trustGate(response: BridgeResponse): "repository" | "target" | null {
  const gate = isObject(response.result) ? response.result.trustGate : undefined;
  return gate === "repository" || gate === "target" ? gate : null;
}

/** Feature 003 contract Δ3: `abort`, `continue`, and `skip` act on the integration of a pull. */
export const SYNC_TRUST: Record<(typeof SYNC_ACTIONS)[number], TrustAction> = {
  "fetch": "fetch",
  "fetch-all": "fetch",
  pull: "pull",
  integrate: "pull",
  push: "push",
  "force-push": "push",
  abort: "pull",
  continue: "pull",
  skip: "pull",
  // Feature 011 plan.md D9: the trust ask names the push.
  "delete-remote-branch": "push",
  // Feature 022 contract Δ1: `prune-check` asks through the 003 "fetch" trust action.
  "prune-check": "fetch",
  // Feature 017 plan.md D9: the trust ask names the push.
  "push-tag": "push",
  "delete-remote-tag": "push",
};

/** Feature 010 plan.md D6: Abort, Continue, and the feature 017 Skip of a stopped cherry-pick or revert ask with that action. Every other sync action keeps `SYNC_TRUST`. */
export function syncTrust(action: (typeof SYNC_ACTIONS)[number], operationState: string | undefined): TrustAction {
  if (action === "abort" || action === "continue" || action === "skip") {
    // Feature 017 contract Δ4: `git cherry-pick --quit` ends a `sequencer-active` state.
    if (operationState === "cherry-picking" || operationState === "sequencer-active") return "cherry-pick";
    if (operationState === "reverting") return "revert";
  }
  return SYNC_TRUST[action];
}

/** Contract Δ7 "Mutation trust": `config-save` uses no class, so it never asks. Feature 005 contract Δ7: `delete` and `ignore-save` too. Feature 008 contract Δ7: the three revert actions too. */
export const WORKBENCH_TRUST: Record<(typeof WORKBENCH_ACTIONS)[number], TrustAction | null> = {
  switch: "switch",
  "create-branch": "branch",
  "rename-branch": "branch",
  "delete-branch": "branch",
  merge: "merge",
  rebase: "rebase",
  "choose-side": "resolve",
  mergetool: "mergetool",
  "worktree-add": "worktree",
  "worktree-remove": "worktree",
  "worktree-prune": "worktree",
  "config-save": null,
  delete: null,
  "ignore-save": null,
  "revert-lines": null,
  "revert-files": null,
  "revert-unstaged": null,
  // Feature 010 contract Δ6 and Δ7.
  reset: "reset",
  "create-tag": "tag",
  "cherry-pick": "cherry-pick",
  "revert-commit": "revert",
  // Feature 012 contract Δ7.
  "history-revert-files": null,
  "history-reset-files": null,
  "history-revert-lines": null,
  "history-cherry-pick-files": null,
  "history-reset-to-commit-files": null,
  "history-cherry-pick-lines": null,
  // Feature 013 contract Δ2.
  "rename-file": null,
  "stop-tracking": null,
  // Feature 015 contract Δ7.
  "stash-push": "stash",
  "stash-apply": "stash",
  "stash-pop": "stash",
  "stash-drop": "stash",
  "stash-branch": "stash",
  // Feature 024 contract Δ3: each bisect step can check out a commit. TRUST_ACTIONS has no bisect name, so the ask names the switch until the T005 review.
  "bisect-start": "switch",
  "bisect-mark": "switch",
  "bisect-next": "switch",
  "bisect-stop": "switch",
  // Feature 025 spec FR-007: parent-repository trust covers these four actions. The leftover delete starts no Git process.
  "submodule-add": "submodules",
  "submodule-sync": "submodules",
  "submodule-init": "submodules",
  "submodule-remove": "submodules",
  "submodule-leftovers": null,
  // Feature 023 plan.md D13: the rebase sentence. T013 owns the dedicated hook sentence.
  "interactive-rebase": "rebase",
  // Feature 022 research.md R6: Rename and Remove run the `reference-transaction` hook, as a branch delete does. The service gives TRUST_REQUIRED only for these two kinds.
  "remote-change": "branch",
  "remote-prune": "branch",
  // Feature 017 plan.md D9 and research.md R4: an upstream write runs no repository program.
  "delete-tag": "tag",
  "delete-merged-branches": "branch",
  "set-upstream": null,
  "unset-upstream": null,
};

/** Feature 013 plan.md D4: the trust action of each file tool. A version copy asks `open`; the service adds `revision` to the same prompt. */
export const FILE_TOOL_TRUST = { openDifftool: "difftool", openFile: "open", saveFiles: "revision" } as const satisfies Record<string, TrustAction>;

/**
 * Runs `review`. A trust refusal asks once for `action`. After an approval and the full read, `review` runs once more and so takes a new token.
 * Not now, a failed approval, or no `ask` returns the first refusal, so the caller shows its inline reason.
 * Plan.md O-20: a refusal of the `target` gate never asks. No approval of this repository opens that gate.
 * `open` turns false when the user closes the form of the review. No question opens then.
 */
export async function reviewWithTrust(review: () => Promise<BridgeResponse>, action: TrustAction | null, ask: AskTrust | undefined, open: () => boolean = () => true): Promise<BridgeResponse> {
  const first = await review();
  if (!needsTrust(first) || trustGate(first) === "target" || action === null || ask === undefined || !open()) return first;
  return (await ask(action)) ? review() : first;
}

type Target = { repositoryId: string; repositoryGeneration: number };
/** True after another repository opened. That repository shows and starts nothing of `t` (001 plan.md "Closing"). A closed service session has no repository and keeps `t`. */
export const leftRepository = (now: Target | null, t: Pick<Target, "repositoryId">) => now !== null && now.repositoryId !== t.repositoryId;

/** `reviewWithTrust` for the open repository. Null without one, and null when another repository opened during the review: the caller then does nothing. */
export async function reviewHere(target: () => Target | null, review: (t: Target) => Promise<BridgeResponse>, action: TrustAction | null, ask: AskTrust | undefined, open?: () => boolean): Promise<BridgeResponse | null> {
  const t = target();
  if (t === null) return null;
  // The second review takes the generation of the full read after the approval.
  const current = () => {
    const now = target();
    return now === null || leftRepository(now, t) ? t : now;
  };
  // The question names the open repository, so it never opens for `t` in another one.
  const askHere = ask && ((a: TrustAction) => (leftRepository(target(), t) ? Promise.resolve(false) : ask(a)));
  const response = await reviewWithTrust(() => review(current()), action, askHere, open);
  return leftRepository(target(), t) ? null : response;
}
