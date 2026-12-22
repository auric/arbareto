// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { CLONE_URL_BYTES } from "./limits";

// Contract Δ3 `clone`: 1 to 4,096 UTF-8 bytes and no control character (Unicode category Cc).
// This module uses no `process`, so the renderer can load it (tests/git/portable-imports.test.ts).
export const CLONE_URL_TEXT = /^[^\u0000-\u001f\u007f-\u009f]+$/;
/** The full `CloneUrl` rule. */
export const isCloneUrl = (url: string) => CLONE_URL_TEXT.test(url) && url.isWellFormed() && new TextEncoder().encode(url).length <= CLONE_URL_BYTES;
