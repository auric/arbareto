// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 016 contract Δ1 and data-model §1: the runtime values of the diff view options.
// The renderer and the service share this module, so it holds no runtime import except leaf contracts (`tests/git/portable-imports.test.ts` leaf rule).

import type { DiffView } from "./diff-view";
import { DIFF_CONTEXT_DEFAULT } from "./limits";

export const DIFF_WHITESPACE = ["all", "eol", "change", "ignore-all"] as const;

// Data-model §1: an absent `view` in a request means this view.
export const DEFAULT_VIEW: DiffView = Object.freeze({ whitespace: "all", context: DIFF_CONTEXT_DEFAULT, words: false });

export const isDefaultView = (v: DiffView): boolean => v.whitespace === "all" && v.context === DIFF_CONTEXT_DEFAULT && !v.words;
