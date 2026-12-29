// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 spec FR-017 and FR-018: the font settings rules. No schema library, so the renderer can import them.

// Spec FR-017: the whole pixel sizes of both text sizes. `src-tauri/src/settings.rs` holds the same values.
export const FONT_SIZE_MIN = 10;
export const FONT_SIZE_MAX = 20;
// Spec FR-018. The count is in code points.
export const FONT_NAME_CHARACTERS = 64;
const FORBIDDEN = /["\\;{}<>\p{Cc}]/u;

export type FontNameRefusal = { code: "FONT_NAME_CHARACTER"; character: string } | { code: "FONT_NAME_LENGTH" | "FONT_NAME_SPACE" };
/** Spec FR-018: why a code font name is refused, or null. The shell applies the same checks in the same order. */
export function fontNameRefusal(name: string): FontNameRefusal | null {
  const character = FORBIDDEN.exec(name)?.[0];
  if (character !== undefined) return { code: "FONT_NAME_CHARACTER", character };
  const { length } = [...name];
  if (length < 1 || length > FONT_NAME_CHARACTERS) return { code: "FONT_NAME_LENGTH" };
  return name.startsWith(" ") || name.endsWith(" ") ? { code: "FONT_NAME_SPACE" } : null;
}
