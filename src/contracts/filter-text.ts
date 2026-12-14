// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Contract Δ3 `searchHistory`: the filter-text refusals. The service and the renderer run the same checks before any Git process.

import type { UnsupportedFilterTextReason } from "./errors";

// `maxBytes` is `FILTER_TEXT_BYTES`. The caller passes it, so this module stays a leaf contract that the renderer may load (tests/git/portable-imports.test.ts).
// `reason` is the contract Δ9 reason of `UNSUPPORTED_FILTER_TEXT`. `found` names the refused characters. It is null for the byte bound.
export type FilterText = { kind: "none" } | { kind: "search"; text: string } | { kind: "refused"; reason: UnsupportedFilterTextReason; found: string | null };

// Feature 026 FR-010: a regex search passes `quoteEnd` false, because there `\E` is the user's Perl syntax.
export function filterText(text: string, maxBytes: number, quoteEnd = true): FilterText {
  // Spec FR-027: empty text is no filter.
  if (text === "") return { kind: "none" };
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) i++;
    // Text that is not well-formed has no UTF-8 form, so the byte bound refuses it.
    else if (c >= 0xd800 && c <= 0xdfff) return { kind: "refused", reason: "length", found: text[i]! };
    else if (c === 0x0a || c === 0x0d) return { kind: "refused", reason: "line-break", found: text[i]! };
    else if (c === 0x00) return { kind: "refused", reason: "nul", found: text[i]! };
    // Spec "Assumptions": PCRE2 literal matching quotes the text with \Q and \E, so a \E ends the quote.
    else if (quoteEnd && c === 0x5c && text.charCodeAt(i + 1) === 0x45) return { kind: "refused", reason: "quote-end", found: "\\E" };
  }
  if (new TextEncoder().encode(text).length > maxBytes) return { kind: "refused", reason: "length", found: null };
  return { kind: "search", text };
}

// Feature 019 contract Δ3 `resolveRevision`: the INVALID_REVISION_TEXT reason of `text`, or null. `maxBytes` is HISTORY_REVISION_TEXT_BYTES.
export function revisionTextRefusal(text: string, maxBytes: number): "length" | "line-break" | "nul" | null {
  if (text === "" || !text.isWellFormed()) return "length";
  if (/[\n\r]/.test(text)) return "line-break";
  if (text.includes("\0")) return "nul";
  return new TextEncoder().encode(text).length > maxBytes ? "length" : null;
}
