// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// A Git path (data-model §5, `ChangeEntry.path`) separates components with "/" only. "\" is a name byte, and the `\xNN` display escapes hold it too.
export const GIT_SEPARATORS = ["/"] as const;
// A native absolute path on Windows (contract §6 "Channel frames", `worktreeRoot`) takes "\" and "/".
export const WINDOWS_SEPARATORS = ["/", "\\"] as const;

/** A name from the repository is untrusted. A control character or a bidirectional control shows in the 018 plan.md D3 form. */
export const visiblePath = (path: string) => path.replace(/\p{Cc}|\p{Bidi_Control}/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16).toUpperCase().padStart(2, "0")}}`);

/** Splits a path after its last separator. The folder part keeps that separator. */
export function splitPath(path: string, separators: readonly string[]): [string, string] {
  const cut = Math.max(...separators.map((s) => path.lastIndexOf(s))) + 1;
  return [path.slice(0, cut), path.slice(cut)];
}
