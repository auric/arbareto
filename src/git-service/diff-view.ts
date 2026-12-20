// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 016 plan.md D1: the view arguments of a patch read, in a fixed order. Research.md R2 "Common argument rules".

import type { DiffView } from "../contracts/diff-view";

const WHITESPACE: Record<DiffView["whitespace"], readonly string[]> = {
  all: [],
  eol: ["--ignore-space-at-eol"],
  change: ["--ignore-space-change"],
  "ignore-all": ["--ignore-all-space"],
};

// Research.md P5: an explicit word definition keeps an attribute-selected `wordRegex` out. git-diff(1): "a word is a sequence of non-whitespace characters".
export const WORD_DIFF_REGEX = "[^[:space:]]+";

// `--inter-hunk-context=0` keeps the documented default explicit, so `diff.interHunkContext` cannot change a porcelain read.
export function diffViewArgs(view: DiffView): string[] {
  return [...WHITESPACE[view.whitespace], `--unified=${view.context}`, "--inter-hunk-context=0", ...(view.words ? ["--word-diff=porcelain", `--word-diff-regex=${WORD_DIFF_REGEX}`] : [])];
}
