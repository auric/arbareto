// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 026 contract Δ3 "Grep probe". These values are contract values. This module starts no process.
// The probe imports the stream into an empty bare repository. Each run is the `searchFiles` commit argv on GREP_PROBE_COMMIT.

import { MATCHING_PROBE_GREPS } from "./matching-probe";

const IDENT = "Arbareto Probe <probe@arbareto.invalid> 1700000000 +0000";

// The lines of `probe.txt`, line 1 first. Each holds one FR-007 case. "SS" must never match "ß" (002 FR-023).
export const GREP_PROBE_LINES = ["виправлення", "ВИПРАВЛЕННЯ", "є", "Є", "і", "І", "ї", "Ї", "ґ", "Ґ", "ß", "ẞ", "SS"] as const;
export const GREP_PROBE_PATH = "probe.txt";
// The SHA-1 OID of the commit that the stream gives.
export const GREP_PROBE_COMMIT = "7d55566fcb61bb5e3c7b445a7d881cffb4489407";

export interface GrepProbeRun {
  readonly mode: "fixed" | "regex";
  readonly patterns: readonly string[];
  // The 1-based lines that the run must list, each at column 1.
  readonly lines: readonly number[];
}

// Fixed runs: `-F -i` with one `-e` per pattern, lower case first, then upper case. Each run matches lines 1 to 12 and not line 13.
// Regex run: `-P -i` must match "Виправлення" in both cases by characters, not bytes (research R3).
export const GREP_PROBE_RUNS: readonly GrepProbeRun[] = [
  ...MATCHING_PROBE_GREPS.map((patterns) => ({ mode: "fixed" as const, patterns, lines: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] })),
  { mode: "regex", patterns: ["вИпр.вл"], lines: [1, 2] },
];

// git-fast-import(1): one commit on `refs/heads/probe` with one inline file.
export const GREP_PROBE_STREAM: Uint8Array = (() => {
  const utf8 = (text: string) => new TextEncoder().encode(text);
  const file = utf8(`${GREP_PROBE_LINES.join("\n")}\n`);
  const message = utf8("probe\n");
  const head = utf8(`commit refs/heads/probe\nauthor ${IDENT}\ncommitter ${IDENT}\ndata ${message.length}\n`);
  const mid = utf8(`M 100644 inline ${GREP_PROBE_PATH}\ndata ${file.length}\n`);
  const parts = [head, message, mid, file, utf8("\n")];
  const stream = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (stream.set(p, at), at + p.length), 0);
  return stream;
})();
