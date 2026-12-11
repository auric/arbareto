// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 016 contract Δ1 and data-model §1: the view options of a diff read.

import { z } from "zod";
import { DIFF_CONTEXT_DEFAULT, DIFF_CONTEXT_MAX } from "./limits";

export const DIFF_WHITESPACE = ["all", "eol", "change", "ignore-all"] as const;

export const DiffView = z
  .strictObject({ whitespace: z.enum(DIFF_WHITESPACE), context: z.int().min(0).max(DIFF_CONTEXT_MAX), words: z.boolean() })
  .meta({ title: "DiffView" });
export type DiffView = z.infer<typeof DiffView>;

// Data-model §1: an absent `view` in a request means this view.
export const DEFAULT_VIEW: DiffView = Object.freeze({ whitespace: "all", context: DIFF_CONTEXT_DEFAULT, words: false });

export const isDefaultView = (v: DiffView): boolean => v.whitespace === "all" && v.context === DIFF_CONTEXT_DEFAULT && !v.words;
