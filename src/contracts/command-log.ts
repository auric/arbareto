// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 contract Δ1 `readCommandLog` and `clearCommandLog`, data-model §1, plan.md D2, and spec FR-001 to FR-008.

import { z } from "zod";
import { EnvironmentPolicy } from "./channel";
import { HISTORY_PAGE_BYTES } from "./limits";
import { ChannelPath, Count } from "./operations";

// Spec FR-002: the 001 session log bound (001 contracts/operations.md §5 "Session log entries").
export const COMMAND_LOG_RECORDS = 1_000;
// Spec FR-007: UTF-16 code units per kept argument, and for all kept arguments of one record.
export const COMMAND_ARGUMENT_UNITS = 1_024;
export const COMMAND_ARGUMENTS_UNITS = 4_096;

// `unknown`: the runner refused the call after a possible start, so it is open whether Git ran (plan.md D2).
export const COMMAND_ENDS = ["running", "exited", "canceled", "deadline", "stopped", "jobClosed", "notStarted", "unknown"] as const;
export type CommandEnd = (typeof COMMAND_ENDS)[number];

export const CommandRecord = z
  .strictObject({
    sequence: z.int().min(1),
    startedAt: Count,
    // Null: the call names no registered repository, such as a Git probe or a clone.
    repository: z.string().nullable(),
    wslDistro: z.string().nullable(),
    script: z.enum(["matchingProbe", "submoduleWork", "grepProbe"]).nullable(),
    arguments: z.array(z.string().max(COMMAND_ARGUMENT_UNITS)),
    hiddenArguments: Count,
    hiddenCharacters: z.array(Count),
    policy: EnvironmentPolicy,
    end: z.enum(COMMAND_ENDS),
    exitCode: z.int().nullable(),
    durationMs: Count.nullable(),
  })
  .refine((r) => r.hiddenCharacters.length === r.arguments.length && r.arguments.reduce((n, a) => n + a.length, 0) <= COMMAND_ARGUMENTS_UNITS)
  .meta({ title: "CommandRecord" });
export type CommandRecord = z.infer<typeof CommandRecord>;

// Contract Δ1: the encoded result bound. It stays out of `limits.ts`, because each `limits.ts` name is an OUTPUT_LIMIT reason (envelope.ts `LIMIT_NAMES`).
export const COMMAND_LOG_RESULT_BYTES = HISTORY_PAGE_BYTES;

export const ReadCommandLogPayload = z.strictObject({ after: Count }).meta({ title: "ReadCommandLogPayload" });
// `firstSequence`: the lowest kept sequence, or `lastSequence + 1` when the ring is empty. `lastSequence`: 0 before the first record.
// `cut`: older records above `after` do not fit in COMMAND_LOG_RESULT_BYTES. `records` can then be empty.
// `networkFacts`: the time of the last feature 027 `networkFacts` request (027 plan.md "Budgets"). It is absent before the first request and after a clear. It never holds a fact.
export const ReadCommandLogResult = z
  .strictObject({ records: z.array(CommandRecord).max(COMMAND_LOG_RECORDS), cut: z.boolean(), firstSequence: z.int().min(1), lastSequence: Count, networkFacts: z.strictObject({ startedAt: Count, durationMs: Count }).optional() })
  .meta({ title: "ReadCommandLogResult" });
export type ReadCommandLogResult = z.infer<typeof ReadCommandLogResult>;
export const ClearCommandLogPayload = z.strictObject({}).meta({ title: "ClearCommandLogPayload" });
export const ClearCommandLogResult = z.strictObject({ cleared: z.literal(true) }).meta({ title: "ClearCommandLogResult" });

// Contract Δ3 `saveTextFile`: UTF-8 bytes. zod `max` counts code points, which never exceed UTF-8 bytes, so the refinement checks the byte bound.
export const SAVE_TEXT_FILE_BYTES = 8 * 1024 * 1024;
export const SAVE_TEXT_FILE_NAME = "git-command-log.txt";
export const SaveTextFilePayload = z
  .strictObject({
    text: z
      .string()
      .max(SAVE_TEXT_FILE_BYTES)
      .refine((t) => new TextEncoder().encode(t).length <= SAVE_TEXT_FILE_BYTES),
    suggestedName: z.literal(SAVE_TEXT_FILE_NAME),
  })
  .meta({ title: "SaveTextFilePayload" });
// `failed.code`: the Windows error of the write. Null: the OS error has no code.
export const SaveTextFileResult = z
  .discriminatedUnion("result", [
    z.strictObject({ result: z.literal("saved"), path: ChannelPath }).meta({ title: "SaveTextFileSaved" }),
    z.strictObject({ result: z.literal("canceled") }).meta({ title: "SaveTextFileCanceled" }),
    z.strictObject({ result: z.literal("failed"), code: z.int().nullable() }).meta({ title: "SaveTextFileFailed" }),
  ])
  .meta({ title: "SaveTextFileResult" });
