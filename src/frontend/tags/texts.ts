// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { BridgeResponse } from "../bridge";
import { isObject } from "../lib/utils";

// Feature 017 plan.md D12 G5 to G27. A text with a count of 1 uses the singular form (plan.md D12 note 2026-12-11).

/** Data-model §1 `TagTarget`. */
export type TagTarget = { ref: string; oid: string; type: "tag" | "commit" | "tree" | "blob"; commit: string | null; subject: string | null };

export const TAG_DELETE = {
  title: (name: string) => `Delete tag ${name}?`,
  // G6 and G6a show the object ID in the code font between the parts.
  pointsLead: "The tag points to ",
  pointsCommit: (short: string, subject: string) => `, commit ${short} "${subject}".`,
  pointsTree: ", a tree. It points to no commit.",
  lost: (n: number) => (n === 1 ? "1 commit is only in this tag. Git cannot find it after the delete." : `${n.toLocaleString("en-US")} commits are only in this tag. Git cannot find them after the delete.`),
  noneLost: "No commit is lost.",
  messageLost: "The tag message is lost. The remote keeps its copy of the tag.",
  remoteKeeps: "The remote keeps its copy of the tag.",
  button: "Delete tag",
  deleted: (name: string) => `Deleted tag ${name}.`,
  changed: "The tag changed after the review. Git deleted nothing.",
} as const;

export const TAG_PUSH = {
  title: (name: string) => `Push tag ${name} to`,
  only: "Git pushes only this tag. Branches and other tags stay.",
  select: "Select a remote.",
  button: "Push",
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
  deleted: (name: string, remote: string) => `Deleted tag ${name} on ${remote}.`,
  absent: (name: string, remote: string) => `${remote} has no tag ${name}.`,
  differs: "The remote tag points to another object. Git deleted nothing.",
  refused: (remote: string) => `${remote} refused the delete. Git output:`,
} as const;

// G13b to G13d. Contract Δ6: `push-urls` is the 011 reason of the push URL count.
const REMOTE_REFUSALS: Record<string, (remote: string) => string> = {
  mirror: (remote) => `${remote} is a mirror remote. Arbareto does not push one tag to it.`,
  "push-urls": (remote) => `${remote} has several push URLs. Arbareto does not push one tag to it.`,
  "remote-helper": (remote) => `${remote} uses a remote helper. Arbareto does not push one tag to it.`,
};

/** The plan text of a refused review for `remote`, or null when D12 has none for its reason. */
export function remoteRefusal(response: BridgeResponse, remote: string): string | null {
  const reason = isObject(response.result) ? response.result.reason : undefined;
  return response.code === "SYNC_UNAVAILABLE" && typeof reason === "string" ? (REMOTE_REFUSALS[reason]?.(remote) ?? null) : null;
}
