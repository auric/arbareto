// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T047 and T063: the compare of the wrapper environment of two WSL starts.

import wslProcess from "../../src/contracts/wsl-process.json";

// The names that an `export` of the wrapper text sets. Each wsl.exe start has its own INVOCATION_ID and WSL_INTEROP, so the compare uses only these.
export const WRAPPER_EXPORTS: ReadonlySet<string> = new Set(wslProcess.wrapper.flatMap((line) => [...(line.split(/\bexport /)[1] ?? "").matchAll(/\b([A-Z_][A-Z0-9_]*)=/g)].map((m) => m[1]!)));

/** The wrapper exports with different values in the two starts, sorted. */
export const differingExports = (a: Record<string, string>, b: Record<string, string>): string[] =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => WRAPPER_EXPORTS.has(k) && a[k] !== b[k]).toSorted();
