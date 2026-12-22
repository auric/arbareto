// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 contract Δ1 `reviewPullRequest`, contract Δ5, and data-model §3.

import { z } from "zod";
import { BRANCH_NAME_BYTES, branchNameRefusal } from "./branch-name";

// `branch` is a local branch name without `refs/heads/`. The service also checks the ref name rules.
export const ReviewPullRequestRequest = z
  .strictObject({ branch: z.string().min(1).max(BRANCH_NAME_BYTES).refine((name) => branchNameRefusal(name)?.code !== "INVALID_REQUEST") })
  .meta({ title: "ReviewPullRequestPayload" });
export type ReviewPullRequestRequest = z.infer<typeof ReviewPullRequestRequest>;

// Contract Δ1: `DETACHED` comes from the Repository menu, not from the service.
export const PULL_REQUEST_REFUSALS = ["NO_PUSH_TARGET", "NOT_PUSHED", "NOT_A_BRANCH", "NO_REMOTE_HEAD", "SAME_BRANCH", "UNKNOWN_HOST", "UNKNOWN_URL_FORM"] as const;

// Contract Δ5 and plan.md D6: only RFC 3986 unreserved characters, percent escapes, and the `/` of a branch name.
export const PULL_REQUEST_URL = /^https:\/\/github\.com\/(?:[\w.~-]|%[0-9A-F]{2})+\/(?:[\w.~-]|%[0-9A-F]{2})+\/compare\/(?:[\w.~/-]|%[0-9A-F]{2})+\?quick_pull=1$/;

const TARGET = { url: z.string().regex(PULL_REQUEST_URL), remote: z.string().min(1), pushUrlCount: z.int().min(1) };
export const PullRequestTarget = z.strictObject(TARGET).meta({ title: "PullRequestTarget" });

// `remote` is absent when the configured push remote is not a remote name, such as a URL that can hold a password.
export const PullRequestRefusal = z
  .strictObject({ code: z.enum(PULL_REQUEST_REFUSALS), remote: z.string().min(1).optional(), host: z.string().min(1).optional(), ref: z.string().min(1).optional() })
  .meta({ title: "PullRequestRefusal" });
export type PullRequestRefusal = z.infer<typeof PullRequestRefusal>;

export const ReviewPullRequestResult = z.union([PullRequestTarget, PullRequestRefusal]).meta({ title: "ReviewPullRequestResult" });
export type ReviewPullRequestResult = z.infer<typeof ReviewPullRequestResult>;

// Contract Δ3 `openPullRequest`: only the shell adds `result`, after the browser start.
export const PullRequestOpened = z.strictObject({ result: z.literal("opened"), ...TARGET }).meta({ title: "PullRequestOpened" });
export const OpenPullRequestResult = z.union([PullRequestOpened, PullRequestRefusal]).meta({ title: "OpenPullRequestResult" });
export type OpenPullRequestResult = z.infer<typeof OpenPullRequestResult>;
