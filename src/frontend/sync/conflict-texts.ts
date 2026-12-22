// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { BridgeResponse } from "../bridge";
import { stoppedText } from "../integrate/texts";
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
export const DISCARDS = "Git discards your changes in these files:";
export const MORE = (n: number) => `and ${n.toLocaleString("en-US")} more`;
export const IGNORED = (n: number) => (n === 1 ? "Git replaces 1 ignored file with a tracked file." : `Git replaces ${n.toLocaleString("en-US")} ignored files with tracked files.`);
const SKIPPED = "The commit was skipped. Git stopped again at the next commit.";
const NOT_BACK = "Git did not return the branch to its old commit. Check the history.";

/** The status text of a finished Skip, Abort, Continue, or end of a sequence. Empty: the general sync texts apply. */
export function conflictOutcome(action: string, plan: ConflictPlan, response: BridgeResponse): Pick<StatusOperation, "outcome" | "opens"> {
  if (plan.quit === true) return response.state === "succeeded" ? { outcome: QUIT.done } : {};
  const integration = isObject(response.result) && isObject(response.result.integration) ? response.result.integration : null;
  if (plan.operationState === undefined || integration === null) return {};
  const opens = typeof integration.outputTail === "string" && integration.outputTail !== "";
  const effects = response.state === "failed-with-effects";
  if (action === "abort") {
    if (integration.state === "stopped" && (effects || response.state === "failed")) return { outcome: opens ? "Git did not abort. Git's message:" : "Git did not abort.", opens };
    // The service checks the HEAD of every Abort but the Abort of a rebase.
    return integration.state === "refused" && effects && plan.operationState !== "rebasing" ? { outcome: NOT_BACK, opens } : {};
  }
  if (integration.state !== "stopped" || !effects) return {};
  if (action === "skip" && plan.sequence === true) return { outcome: SKIPPED, opens };
  const stopped = integration.unmerged === 0 ? stoppedText(integration.operation) : null;
  return stopped === null ? {} : { outcome: stopped, opens };
}
