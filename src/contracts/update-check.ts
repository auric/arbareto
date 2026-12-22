// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 contract Δ4 `checkUpdate`, data-model §4 and §5, plan.md D8, and spec FR-032 and FR-033.

import { z } from "zod";

// Spec FR-032: the request ends after 10 s, and the service reads at most 4 MiB of the body.
export const UPDATE_CHECK_DEADLINE_MS = 10_000;
export const RELEASE_LIST_BYTES = 4_194_304;

// Spec FR-033: three decimal parts without leading zeros.
// A longer version is no release version. The limit keeps the notice on one line: ten digits for each part and two dots.
export const VERSION_CHARS = 32;
export const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export const ReleaseVersion = z.string().max(VERSION_CHARS).regex(VERSION_PATTERN);
const NAME_PATTERN = /^[A-Za-z0-9_.-]{1,100}$/;

export const CheckUpdateRequest = z
  .strictObject({ owner: z.string().regex(NAME_PATTERN), repository: z.string().regex(NAME_PATTERN), version: ReleaseVersion, preview: z.boolean() })
  .meta({ title: "CheckUpdatePayload" });
export type CheckUpdateRequest = z.infer<typeof CheckUpdateRequest>;

export const UPDATE_CHECK_CODES = ["NETWORK", "TIMEOUT", "REDIRECT", "HTTP_STATUS", "TOO_LARGE", "BAD_RESPONSE"] as const;

// Data-model §4 without `notChecked`, `checking`, and `skipped`: the shell adds those. `status` comes only with `HTTP_STATUS`.
export const UpdateCheckResult = z
  .discriminatedUnion("result", [
    z.strictObject({ result: z.literal("upToDate") }),
    z.strictObject({ result: z.literal("available"), version: ReleaseVersion }),
    z.strictObject({ result: z.literal("failed"), code: z.enum(UPDATE_CHECK_CODES), status: z.int().min(100).max(599).optional() }),
  ])
  .refine((r) => r.result !== "failed" || (r.code === "HTTP_STATUS") === (r.status !== undefined))
  .meta({ title: "CheckUpdateResult" });
export type UpdateCheckResult = z.infer<typeof UpdateCheckResult>;

// Data-model §4: the shell keeps one value per application start. `readUpdateStatus` and `checkForUpdate` answer with it.
export const UpdateStatus = z
  .union([
    z.strictObject({ result: z.literal("notChecked") }),
    // The service has the request of this start and has not answered.
    z.strictObject({ result: z.literal("checking") }),
    z.strictObject({ result: z.literal("skipped"), reason: z.enum(["off", "local"]) }),
    UpdateCheckResult,
    // Data-model §4, user decision 2026-12-11: the check ended without a service result. Only the shell gives it.
    z.strictObject({ result: z.literal("failed"), code: z.literal("NO_RESULT") }),
  ])
  .meta({ title: "UpdateStatus" });
export type UpdateStatus = z.infer<typeof UpdateStatus>;

// Data-model §5: an element without these three typed fields is ignored.
export const ReleaseEntry = z.object({ tag_name: z.string(), draft: z.boolean(), prerelease: z.boolean() });
