// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { BridgeResponse } from "../bridge";
import { refusalText } from "../commit/texts";
import { NOT_STARTED, SEQUENCE_STOPPED, stoppedText, TEXTS } from "../integrate/texts";
import { isObject } from "../lib/utils";
import type { StatusOperation } from "../status/OperationStatus";
import type { ConflictPlan } from "./ConflictActions";

// Feature 017 spec FR-060 to FR-062, contract Δ4: the texts of Skip, Abort, and the end of a sequence.

export const QUIT = {
  button: "End cherry-pick or revert",
  tooltip: "Commits already made stay. Git does not apply the remaining commits.",
  texts: ["End cherry-pick or revert", "Ending cherry-pick or revert", "End cherry-pick or revert details"] as [string, string, string],
  done: "The operation ended. Commits already made stay.",
};
/** A rebase that stopped before its start, after Autostash stored the edits (`rebase.autostash`). */
export const EARLY = {
  note: "Abort rebase puts your changes into the stash list.",
  done: `${NOT_STARTED} Your changes are in the stash list.`,
};
export const DISCARDS = "Git discards your changes in these files:";
export const MORE = (n: number) => `and ${n.toLocaleString("en-US")} more`;
export const IGNORED = (n: number) => (n === 1 ? "Git replaces 1 ignored file with a tracked file." : `Git replaces ${n.toLocaleString("en-US")} ignored files with tracked files.`);
/** Contract Δ4 `laterUnchecked`, plan.md D12 G60. It can stand below `IGNORED`, which counts only the files that the check found. */
export const UNCHECKED = "Arbareto could not check all files. Git can delete files that it does not track. This includes nested repositories and submodules.";
export const NO_SKIP = "Skip is unavailable: Git names no commit at this stop.";
const SKIPPED = "The commit was skipped. Git stopped again at the next commit.";
const SAME_STOP = "Git did not go on. It stopped at the same commit.";
const FAILED = "Git reported an error. Check the history.";
const NOT_BACK = "Git did not return the branch to its old commit. Check the history.";
/** Contract Δ4 `abortEnd`. `operation-left` has the text of a stop. */
const ABORT_ENDS = new Map<unknown, string>([
  ["head-moved", "HEAD moved outside Arbareto, so Git did not return the branch to its old commit. Check the history."],
  ["no-operation-left", "Git reported an error, but no operation is in progress. Check the history."],
]);

/** The status text of a finished Skip, Abort, Continue, or end of a sequence. Empty: the general sync texts apply. */
export function conflictOutcome(action: string, plan: ConflictPlan, response: BridgeResponse): Pick<StatusOperation, "outcome" | "opens"> {
  if (plan.quit === true) return response.state === "succeeded" ? { outcome: plan.operationState === "rebasing" ? EARLY.done : QUIT.done } : {};
  const result = isObject(response.result) ? response.result : {};
  const integration = isObject(result.integration) ? result.integration : null;
  if (plan.operationState === undefined || integration === null) return {};
  const opens = typeof integration.outputTail === "string" && integration.outputTail !== "";
  const effects = response.state === "failed-with-effects";
  if (action === "abort") {
    const end = effects ? ABORT_ENDS.get(result.abortEnd) : undefined;
    if (end !== undefined) return { outcome: end, opens };
    if (integration.state === "stopped" && (effects || response.state === "failed")) return { outcome: opens ? "Git did not abort. Git's message:" : "Git did not abort.", opens };
    // The service checks the HEAD of every Abort but the Abort of a rebase.
    return integration.state === "refused" && effects && plan.operationState !== "rebasing" ? { outcome: NOT_BACK, opens } : {};
  }
  // Without effects, only these codes tell that Git ran.
  if (!effects && !(response.state === "failed" && (response.code === "GIT_FAILED" || response.code === "OUTPUT_LIMIT"))) return {};
  if (integration.state === "refused" && effects) return { outcome: FAILED, opens };
  if (integration.state !== "stopped") return {};
  // Contract Δ4 `stopCommits`. A null ID gives no fact. `advanced` also marks a next step that names the same commit.
  const { before, after, advanced } = isObject(result.stopCommits) ? result.stopCommits : {};
  const named = typeof before === "string" && typeof after === "string";
  const moved = advanced === true || (named && before !== after);
  if (named && !moved && (action === "skip" || integration.unmerged === 0)) return { outcome: SAME_STOP, opens };
  if (action === "skip" && plan.sequence === true && moved && typeof after === "string") return { outcome: SKIPPED, opens };
  const stopped = integration.unmerged !== 0 ? null : plan.sequence === true ? SEQUENCE_STOPPED : stoppedText(integration.operation);
  return stopped === null ? {} : { outcome: stopped, opens };
}

/** The status text of a Skip, Abort, or Continue that the service refused before Git ran. Null: the code shows. */
export function conflictRefusal(name: string, response: BridgeResponse): string | null {
  const r = isObject(response.result) ? response.result : {};
  if ((response.state !== "failed" && response.state !== "rejected") || r.integration !== undefined) return null;
  if (response.code === "OUTPUT_LIMIT") return `${name} is unavailable: Git lists more than Arbareto reads for its check. Finish the operation in a terminal.`;
  if (response.code === "UNSUPPORTED_REPOSITORY" && r.reason === undefined) return `${name} is unavailable: Arbareto cannot check the files of this repository. Finish the operation in a terminal.`;
  if (response.code === "CONFLICTED" && typeof r.unmerged === "number") return TEXTS.conflicted(r.unmerged);
  if (response.code === "COMMIT_ENCODING_UNSUPPORTED") return refusalText(name, response);
  if (response.code !== "SYNC_UNAVAILABLE") return null;
  switch (r.reason) {
    case "unknown-operation":
      return TEXTS.unknownOperation;
    // The row offers no such action, so the shown state is over.
    case "no-operation":
    case "not-rebasing":
      return TEXTS.stale;
    case "nothing-to-commit":
      return `${name} is unavailable: there is no change to commit.`;
    case "no-skip-commit":
      return NO_SKIP;
    case "rebase-exec":
      return isObject(r.remedy) && typeof r.remedy.text === "string" ? r.remedy.text : null;
    default:
      return null;
  }
}
