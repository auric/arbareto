// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useRef, useState } from "react";
import type { WorkspaceSnapshot } from "../../contracts/envelope";
import type { OpenPullRequestResult, PullRequestRefusal } from "../../contracts/pull-request";
import type { BridgeResponse, createBridge } from "../bridge";
import { TEXTS } from "../integrate/texts";
import { isObject, isPlainName } from "../lib/utils";

// Feature 018 plan.md D6 and "Create pull request" texts (board B2 accepted 2026-12-10). The renderer never sends a URL.

export const CREATE_PULL_REQUEST = "Create pull request";
export const DETACHED = "HEAD is not on a branch.";

/** The text of one service refusal. `remote` is absent when the push remote is not a valid remote name (data-model §3). */
export function pullRequestText({ code, remote, host, ref }: PullRequestRefusal): string {
  const named = remote ?? "the push remote";
  switch (code) {
    case "NO_PUSH_TARGET":
      return "This branch has no push target. Push it first.";
    case "NOT_PUSHED":
      return remote === undefined ? "This branch has no named push remote. Set a push remote first." : `This branch is not on ${remote}. Push it first.`;
    case "NOT_A_BRANCH":
      return ref === undefined ? "The push target is not a branch." : `The push target ${ref} is not a branch.`;
    case "NO_REMOTE_HEAD":
      return `Arbareto does not know the default branch of ${named}.${remote === undefined || !isPlainName(remote) ? "" : ` Run this command: git remote set-head ${remote} --auto`}`;
    case "SAME_BRANCH":
      return `This branch is the default branch of ${named}.`;
    case "UNKNOWN_HOST":
      return `Arbareto opens pull requests only on github.com.${remote === undefined || host === undefined ? "" : ` ${remote} is on ${host}.`}`;
    case "UNKNOWN_URL_FORM":
      return `Arbareto cannot find a GitHub repository in the URL of ${named}.`;
  }
}

const refusalOf = (response: BridgeResponse): string | null => (response.state === "succeeded" && isObject(response.result) && typeof response.result.code === "string" ? pullRequestText(response.result as PullRequestRefusal) : null);

export type PullRequests = {
  /** The unavailable reason of the newest check, when it was for `branch`. A check that runs or failed gives null, and the item then checks again. */
  reasonOf(branch: string): string | null;
  /** Reads the reason. A menu calls it when it opens. */
  check(branch: string): void;
  open(branch: string): void;
};

export type PullRequestOptions = {
  bridge: Pick<ReturnType<typeof createBridge>, "reviewPullRequest" | "openPullRequest">;
  repositoryId: string | null;
  /** Shows a text in the status bar. Null clears it. */
  onNotice(text: string | null): void;
  /** Shows a refusal in the status bar refusal slot. Null clears it. */
  onRefusal(text: string | null): void;
};

export function usePullRequests({ bridge, repositoryId, onNotice, onRefusal }: PullRequestOptions): PullRequests {
  const [checked, setChecked] = useState<{ repositoryId: string; branch: string; reason: string } | null>(null);
  const newest = useRef(0);
  return {
    reasonOf: (branch) => (checked !== null && checked.repositoryId === repositoryId && checked.branch === branch ? checked.reason : null),
    async check(branch) {
      if (repositoryId === null) return;
      const request = ++newest.current;
      setChecked(null);
      const reason = refusalOf(await bridge.reviewPullRequest({ repositoryId }, { branch }));
      if (reason !== null && request === newest.current) setChecked({ repositoryId, branch, reason });
    },
    async open(branch) {
      if (repositoryId === null) return;
      onNotice(null);
      onRefusal(null);
      const response = await bridge.openPullRequest({ repositoryId }, { branch });
      if (response.state === "canceled") return;
      const result = response.result as OpenPullRequestResult | undefined;
      if (response.state === "succeeded" && isObject(result) && "result" in result)
        return onNotice(`Opened ${result.url} in the browser.${result.pushUrlCount > 1 ? ` ${result.remote} has ${result.pushUrlCount} push URLs. Arbareto used the first.` : ""}`);
      const windowsError = response.code === "START_FAILED" && isObject(response.result) && typeof response.result.code === "number" ? response.result.code : null;
      onRefusal(refusalOf(response) ?? (windowsError === null ? `${CREATE_PULL_REQUEST} did not complete: ${response.code ?? response.state}.` : `The browser did not start. Windows error ${windowsError}.`));
    },
  };
}

/** The Repository menu item: the branch of HEAD, or the reason without one. Null before the first workspace read. */
export function headPullRequest(head: WorkspaceSnapshot["head"] | null, branchName: (ref: string) => string, requests: PullRequests): { reason: string | null; check(): void; open(): void } | null {
  if (head === null) return null;
  if (head.state !== "branch") return { reason: head.state === "detached" ? DETACHED : TEXTS.unborn, check: () => {}, open: () => {} };
  const branch = branchName(head.target);
  return { reason: requests.reasonOf(branch), check: () => requests.check(branch), open: () => requests.open(branch) };
}
