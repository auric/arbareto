// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 data-model §1 and §5: the `RepoPath` form and the byte bound of one path.
// The service and the renderer import this module. It imports only `limits.ts`, loads no zod, and does not use `process`.

import { REPO_PATH_BYTES } from "./limits";

// `path`: a form fault. `length`: more than REPO_PATH_BYTES UTF-8 bytes. Null: a valid path.
export function repoPathRefusal(path: string): "path" | "length" | null {
  if (typeof path !== "string" || !path.isWellFormed() || path.includes("\0") || path.split("/").some((c) => c === "" || c === "." || c === "..")) return "path";
  return new TextEncoder().encode(path).length > REPO_PATH_BYTES ? "length" : null;
}
