// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 contract Δ1: the commit options and the author rule (research.md R3, FR-008). The renderer field and the service use the same functions.

import { z } from "zod";
import { AUTHOR_BYTES } from "./limits";

// Git `ident.c` `crud()`: Git removes these bytes from both edges of a name and an email. The T010 probe confirmed each byte below 0x21.
const isCrud = (code: number) => code <= 0x20 || ",:;<>\"\\'".includes(String.fromCharCode(code));

export type AuthorRefusal = "empty" | "form" | "edge" | "long";

// Null: Git stores exactly `name <email>`. The reasons map to the plan.md texts T-author-empty, T-author-form, T-author-edge, and T-author-long.
export function authorRefusal(name: string, email: string): AuthorRefusal | null {
  if (name === "" || email === "") return "empty";
  // `split_ident_line` reads `name <email>` back. These characters break that grammar or the commit header.
  if (!name.isWellFormed() || !email.isWellFormed() || /[<>\n\r\0]/.test(name + email)) return "form";
  for (const part of [name, email]) if (isCrud(part.charCodeAt(0)) || isCrud(part.charCodeAt(part.length - 1))) return "edge";
  return new TextEncoder().encode(`${name} <${email}>`).length > AUTHOR_BYTES ? "long" : null;
}

export const validAuthor = (a: { name: string; email: string }): boolean => authorRefusal(a.name, a.email) === null;

// Research.md R3 grammar: `name SP "<" email ">"`. "form": the text has another shape.
export function parseAuthor(text: string): { name: string; email: string } | AuthorRefusal {
  const m = /^([^<>]*) <([^<>]*)>$/s.exec(text);
  if (m === null) return "form";
  const refused = authorRefusal(m[1]!, m[2]!);
  return refused ?? { name: m[1]!, email: m[2]! };
}

// The `--author` value. Research.md R3: it always holds `>`, so Git never takes it as a search pattern.
export const authorValue = (a: { name: string; email: string }) => `${a.name} <${a.email}>`;

const ObjectId = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);

export const AuthorOverride = z.strictObject({ name: z.string(), email: z.string() }).refine(validAuthor).meta({ title: "AuthorOverride" });
export const FixupTarget = z.strictObject({ kind: z.enum(["fixup", "squash"]), oid: ObjectId }).meta({ title: "FixupTarget" });
// Contract Δ1: no field passes `--no-verify` or `-n` (constitution I).
export const CommitOptions = z
  .strictObject({ signoff: z.literal(true).optional(), author: AuthorOverride.optional(), fixup: FixupTarget.optional() })
  .meta({ title: "CommitOptions" });
export type CommitOptions = z.infer<typeof CommitOptions>;
