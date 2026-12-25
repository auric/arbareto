// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { sharedFile } from "../branches/texts";
import type { BridgeResponse } from "../bridge";
import { TEXTS as INTEGRATE } from "../integrate/texts";
import { isObject } from "../lib/utils";
import { trustGate } from "../trust/ask";

// Feature 017 plan.md D12 G5 to G27. A text with a count of 1 uses the singular form (plan.md D12 note 2026-12-11).

/** Data-model §1 `TagTarget`. */
export type TagTarget = { ref: string; oid: string; type: "tag" | "commit" | "tree" | "blob"; commit: string | null; subject: string | null };

export const TAG_DELETE = {
  title: (name: string) => `Delete tag ${name}?`,
  // G6, G6a, and G6b to G6d show the object ID in the code font between the parts.
  pointsLead: "The tag points to ",
  pointsCommit: (short: string, subject: string) => `, commit ${short} "${subject}".`,
  pointsCommitOnly: (short: string) => `, commit ${short}.`,
  pointsTree: ", a tree. It points to no commit.",
  pointsBlob: ", a blob. It points to no commit.",
  pointsTag: ", a tag object. It points to no commit.",
  lost: (n: number) => (n === 1 ? "1 commit is only in this tag. Git cannot find it after the delete." : `${n.toLocaleString("en-US")} commits are only in this tag. Git cannot find them after the delete.`),
  noneLost: "No commit is lost.",
  messageLost: "The tag message is lost. The remote keeps its copy of the tag.",
  remoteKeeps: "The remote keeps its copy of the tag.",
  button: "Delete tag",
  running: "Deleting tag",
  runningLine: (name: string) => `Deleting tag ${name}…`,
  deleted: (name: string) => `Deleted tag ${name}.`,
  changed: "The tag changed after the review. Git deleted nothing.",
} as const;

export const TAG_PUSH = {
  title: (name: string) => `Push tag ${name} to`,
  only: "Git pushes only this tag. Branches and other tags stay.",
  select: "Select a remote.",
  button: "Push",
  running: (name: string, remote: string) => `Pushing tag ${name} to ${remote}…`,
  pushed: (name: string, remote: string) => `Pushed tag ${name} to ${remote}.`,
  present: (remote: string) => `${remote} already has this tag.`,
  refused: (remote: string) => `${remote} refused the tag. Git output:`,
  stopped: "Stopped. The remote can hold the change. Fetch to check.",
} as const;

export const TAG_REMOTE_DELETE = {
  title: (name: string, remote: string | null) => (remote === null ? `Delete tag ${name} on a remote?` : `Delete tag ${name} on ${remote}?`),
  // G22 shows the object ID in the code font between the parts.
  leaseLead: "Git deletes the remote tag only when it points to ",
  leaseTail: ". The local tag stays.",
  button: "Delete on remote",
  running: (name: string, remote: string) => `Deleting tag ${name} on ${remote}…`,
  deleted: (name: string, remote: string) => `Deleted tag ${name} on ${remote}.`,
  absent: (name: string, remote: string) => `${remote} has no tag ${name}.`,
  differs: "The remote tag points to another object. Git deleted nothing.",
  refused: (remote: string) => `${remote} refused the delete. Git output:`,
} as const;

// G13b to G13d, G13f, and G21b. Contract Δ6: `push-urls` is the 011 reason for zero push URLs and for several push URLs.
const REMOTE_REFUSALS: Record<string, (remote: string) => string> = {
  mirror: (remote) => `${remote} is a mirror remote. Arbareto does not push one tag to it.`,
  "push-urls": (remote) => `${remote} does not have exactly one push URL. Arbareto does not push one tag to it.`,
  "remote-helper": (remote) => `${remote} uses a remote helper. Arbareto does not push one tag to it.`,
  "no-remote-choice": () => "This remote no longer exists. Select a remote.",
  "tag-fetch-refspec": (remote) => `Delete on remote is not available. The fetch settings of ${remote} map this tag to a local ref. Use a terminal.`,
};

// G13e.
const NO_REMOTES = "This repository has no remotes. Add a remote first.";

/** The plan text of a refused review for `remote`, or null when D12 has none for its reason. */
export function remoteRefusal(response: BridgeResponse, remote: string): string | null {
  const reason = isObject(response.result) ? response.result.reason : undefined;
  return response.code === "SYNC_UNAVAILABLE" && typeof reason === "string" ? (REMOTE_REFUSALS[reason]?.(remote) ?? null) : null;
}

/** G13e, the shared ref file of `name`, or G58 for a declined repository trust. Null keeps the coded form. No repository trust opens the `target` gate, so its refusal keeps the coded form. */
export function tagRefusal(response: BridgeResponse, name: string): string | null {
  if ((response.code === "TRUST_REQUIRED" || response.code === "TRUST_CHANGED") && trustGate(response) !== "target") return INTEGRATE.trust;
  const reason = isObject(response.result) ? response.result.reason : undefined;
  if (response.code === "WORKBENCH_UNAVAILABLE" && reason === "letter-case") return sharedFile("tag", name);
  return response.code === "SYNC_UNAVAILABLE" && reason === "no-remotes" ? NO_REMOTES : null;
}
