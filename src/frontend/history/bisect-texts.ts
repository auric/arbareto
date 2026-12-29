// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { BisectState, WorkspaceSnapshot } from "../../contracts/envelope";
import { blockingText } from "../app/NoticeBand";
import { RUNNING_REASON } from "../components/running-tooltip";
import { shortId } from "./history-revert-text";

// Feature 024 plan.md D11 "Menu", "Reasons", "Start confirmation", "Bar", "Unsupported reasons", "Buttons", "Stop dialog", "Labels", "Outcomes", "Runs", and "Approved texts (late batch)". Counts of 1 take the singular form.

const n = (count: number) => count.toLocaleString("en-US");

export const ITEM_START_BAD = "Start bisect: mark as bad…";
export const ITEM_START_GOOD = "Start bisect: mark as good…";
export const ITEM_BAD = "Mark as bad";
export const ITEM_GOOD = "Mark as good";
export const ITEM_SKIP = "Skip this commit";
export const ITEM_STOP = "Stop bisect…";

export const REASON = {
  "bisect-active": "A bisect is already running.",
  "no-bisect": "No bisect is running.",
  "already-marked": "This commit already has a bisect mark.",
  "needs-both-marks": "Mark a good commit and a bad commit first.",
  "not-markable": "The bisect cannot take more marks. See the bisect bar.",
  "not-testing": "No commit is waiting for a test.",
  unborn: "This branch has no commits.",
  "dirty-tree": "You have changes to tracked files. Commit or stash them first.",
  running: RUNNING_REASON,
  refreshing: "Arbareto is reading the bisect state. Wait for the result.",
  "stop-dirty-tree": "You have changes to tracked files. Git cannot check out the start commit.",
  "bisect-changed": "The current commit changed outside Arbareto. Arbareto marked nothing. Check the bisect bar, then mark again.",
} as const;

/** `OPERATION_IN_PROGRESS` for every bisect item, or null in the `normal` state. Spec FR-006: the state `unknown` gets the NoticeBand sentence alone. */
export function operationReason(state: WorkspaceSnapshot["operationState"]): string | null {
  const sentence = blockingText(state, 0);
  if (sentence === null) return null;
  return state === "unknown" ? sentence : `${sentence} Finish or abort it first.`;
}

export const START = {
  title: "Start bisect?",
  body: "Git checks out commits to test. Your branches do not change. Use Stop bisect to return.",
  button: "Start bisect",
};

/** Plan.md D11 "Runs" (approved 2026-12-12): the close name, which is also the status-bar name, and the running text of each bisect run. */
export const RUN = {
  "bisect-start": ["Start bisect", "Starting bisect"],
  "bisect-mark": ["Mark commit", "Marking commit"],
  "bisect-next": ["Check out next commit", "Checking out next commit"],
  "bisect-stop": ["Stop bisect", "Stopping bisect"],
} as const;

export const BAR_NAME = "Bisect";
export const BUSY = "Bisect step running";
export const WAIT_GOOD = "Bisect: mark a good commit.";
export const WAIT_BAD = "Bisect: mark a bad commit.";
export const WAIT_BOTH = "Bisect: mark a bad commit and a good commit.";
export const TESTING = (head: string, left: number) => `Bisect: test the current commit ${shortId(head)}. ${left === 1 ? "1 commit left" : `${n(left)} commits left`}.`;
export const HEAD_MARKED = "Git did not check out the next commit.";
export const MERGE_BASE = (oid: string) => `Git tests a merge base first: ${shortId(oid)}.`;
export const RESULT = (oid: string, subject: string) => `First bad commit: ${shortId(oid)} ${subject}`;
export const ONLY_SKIPPED = (count: number) => `Bisect cannot find one commit. The first bad commit is one of ${n(count)} commits.`;
export const UNSUPPORTED = (reason: string) => `Continue this bisect in a terminal. Reason: ${reason}.`;
export const INCONSISTENT = "The bisect marks do not agree. A good commit can be newer than the bad commit. Stop the bisect.";
export const UNKNOWN = "Arbareto cannot read the bisect state.";

export const UNSUPPORTED_REASON: Record<NonNullable<BisectState["reason"]>, string> = {
  "too-many-marks": "it has too many good marks for Arbareto",
  "custom-terms": "it uses other terms than good and bad",
  "path-filter": "it uses a path filter",
  "first-parent": "it follows first parents only",
  "no-checkout": "it does not check out commits",
  "reset-when-found": "it stops by itself when it finds the commit",
};

export const BUTTON = { good: "Good", bad: "Bad", skip: "Skip", next: "Check out next commit", select: "Select commit", refresh: "Refresh", stop: "Stop bisect…" } as const;
export const TOOLTIP = { good: "Mark the current commit as good.", bad: "Mark the current commit as bad.", skip: "Skip the current commit. Git selects another commit." } as const;

export const STOP = {
  title: "Stop bisect?",
  body: "Git removes the bisect marks and the bisect log.",
  back: "Return to the start",
  backHint: "Git checks out the branch or commit where the bisect started.",
  stay: "Stay at the current commit",
  button: "Stop bisect",
};

export const LABEL = { "bisect-bad": "bad", "bisect-good": "good", "bisect-skip": "skip" } as const;
export const LABEL_NAME = { "bisect-bad": "Bisect mark: bad", "bisect-good": "Bisect mark: good", "bisect-skip": "Bisect mark: skipped" } as const;
/** Feature 024 contract Δ4: the exact bisect label kinds. */
export const BISECT_KINDS = ["bisect-bad", "bisect-good", "bisect-skip"] as const;
export const isBisect = (kind: string): kind is (typeof BISECT_KINDS)[number] => (BISECT_KINDS as readonly string[]).includes(kind);

const MARK_WORD = { bad: "bad", good: "good", skip: "skipped" } as const;
export const OUTCOME = {
  marked: (oid: string, mark: keyof typeof MARK_WORD) => `Marked ${shortId(oid)} as ${MARK_WORD[mark]}.`,
  started: "Bisect started.",
  stopped: "Bisect stopped.",
  failed: "Git stopped. See the output.",
  canceled: "Canceled. The marks and HEAD show the current state.",
};

/** The bar text of `s` (plan.md D6). Null for the state `none`, which shows no bar. */
export function barText(s: BisectState): string | null {
  switch (s.state) {
    case "none":
      return null;
    case "waiting-good":
      return WAIT_GOOD;
    case "waiting-bad":
      return WAIT_BAD;
    case "waiting-both":
      return WAIT_BOTH;
    case "testing": {
      // Spec FR-023: the range minus the bad commit.
      const parts = [TESTING(s.head!, s.rangeCount! - 1), s.mergeBase === null ? null : MERGE_BASE(s.mergeBase), s.headMarked ? HEAD_MARKED : null];
      return parts.filter((p) => p !== null).join(" ");
    }
    case "result":
      return RESULT(s.firstBad!, s.subject!);
    case "only-skipped":
      return ONLY_SKIPPED(s.possible!.length);
    case "unsupported":
      return UNSUPPORTED(UNSUPPORTED_REASON[s.reason!]);
    case "inconsistent":
      return INCONSISTENT;
    case "unknown":
      return UNKNOWN;
  }
}
