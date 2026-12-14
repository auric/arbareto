// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 contract Δ1: the commit options. `author.ts` holds the author rule (research.md R3, FR-008).

import { z } from "zod";
import { validAuthor } from "./author";

export { authorRefusal, authorValue, parseAuthor, validAuthor, type AuthorRefusal } from "./author";

const ObjectId = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);

export const AuthorOverride = z.strictObject({ name: z.string(), email: z.string() }).refine(validAuthor).meta({ title: "AuthorOverride" });
export const FixupTarget = z.strictObject({ kind: z.enum(["fixup", "squash"]), oid: ObjectId }).meta({ title: "FixupTarget" });
// Contract Δ1: no field passes `--no-verify` or `-n` (constitution I).
export const CommitOptions = z
  .strictObject({ signoff: z.literal(true).optional(), author: AuthorOverride.optional(), fixup: FixupTarget.optional() })
  .meta({ title: "CommitOptions" });
export type CommitOptions = z.infer<typeof CommitOptions>;

// Contract Δ3: the `changedResult` reasons in `result.changed` of a `completed-with-effects` commit (plan.md D4). Each value is `name <email>` as Git wrote it.
export const ChangedResult = z
  .discriminatedUnion("reason", [
    z.strictObject({ reason: z.literal("SIGNOFF_MISSING"), expected: z.string() }).meta({ title: "SignoffMissing" }),
    z.strictObject({ reason: z.literal("AUTHOR_DIFFERS"), expected: z.string(), actual: z.string() }).meta({ title: "AuthorDiffers" }),
  ])
  .meta({ title: "ChangedResult" });
export type ChangedResult = z.infer<typeof ChangedResult>;
