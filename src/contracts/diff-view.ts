// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 016 contract Δ1 and data-model §1: the view options of a diff read.
// The renderer imports the runtime values from `diff-view-values.ts`, because this module loads `zod`.

import { z } from "zod";
import { DIFF_WHITESPACE } from "./diff-view-values";
import { DIFF_CONTEXT_MAX } from "./limits";

export { DEFAULT_VIEW, DIFF_WHITESPACE, isDefaultView } from "./diff-view-values";

export const DiffView = z
  .strictObject({ whitespace: z.enum(DIFF_WHITESPACE), context: z.int().min(0).max(DIFF_CONTEXT_MAX), words: z.boolean() })
  .meta({ title: "DiffView" });
export type DiffView = z.infer<typeof DiffView>;
