// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 plan.md D6 and D7, contract Δ4: the header probe and the date probe. These values are contract values. This module starts no process.
// Each probe imports its stream into an empty bare repository. Each run takes the `searchHistory` argv with its fields and the tip on stdin.

const IDENT = "Arbareto Probe <probe@arbareto.invalid>";
const REF = "refs/heads/probe";
const utf8 = (text: string) => new TextEncoder().encode(text);

export interface NavProbeCommit {
  readonly label: string;
  readonly author: Uint8Array;
  readonly authorTime: number;
  readonly committer: string;
  readonly committerTime: number;
  readonly encoding: "ISO-8859-5" | null;
  readonly message: string;
  // The SHA-1 OID of the commit object that the stream gives (tests/git/history-filter-fields.test.ts checks each one).
  readonly oid: string;
}

/** One probe run: the `searchHistory` fields, and the labels of the commits that the run must list. */
export interface NavProbeRun {
  readonly text?: string;
  readonly author?: string;
  readonly committer?: string;
  readonly since?: number;
  readonly until?: number;
  readonly matches: readonly string[];
}

// git-fast-import(1) commands: one `commit` per probe commit, each on REF with the previous commit as `from`.
function stream(commits: readonly NavProbeCommit[]): Uint8Array {
  const parts: Uint8Array[] = [];
  commits.forEach((c, i) => {
    const message = utf8(`${c.message}\n`);
    parts.push(utf8(`commit ${REF}\nmark :${i + 1}\nauthor `), c.author, utf8(` ${c.authorTime} +0000\ncommitter ${c.committer} ${c.committerTime} +0000\n`));
    parts.push(utf8(`${c.encoding === null ? "" : `encoding ${c.encoding}\n`}data ${message.length}\n`), message, utf8(`\n${i === 0 ? "" : `from :${i}\n`}\n`));
  });
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out;
}

const TIME = 1_700_000_000;
// Research.md R3 (d): the author time digits of the `time` commit. The `timestamp` run searches for them.
const AUTHOR_DIGITS = 1_234_567_890;
const plain = (label: string, author: string, message: string, oid: string, committer = IDENT, authorTime = TIME): NavProbeCommit => ({
  label,
  author: utf8(author),
  authorTime,
  committer,
  committerTime: TIME,
  encoding: null,
  message,
  oid,
});

// Plan.md D6: the header cases.
export const HEADER_PROBE_COMMITS: readonly NavProbeCommit[] = [
  plain("lower", "Євген <e@probe.invalid>", "probe fix", "dded292a452993b78909f6d989697f36eb0c9297"),
  plain("upper", "ЄВГЕН <E2@probe.invalid>", "probe other", "0532e9536595d8557f6b011684d479633324beac", "ҐАННА <g@probe.invalid>"),
  {
    label: "legacy",
    // "Євген" in ISO-8859-5 (ISO/IEC 8859-5 table: Є 0xA4, в 0xD2, г 0xD3, е 0xD5, н 0xDD).
    author: Uint8Array.from([0xa4, 0xd2, 0xd3, 0xd5, 0xdd, ...utf8(" <l@probe.invalid>")]),
    authorTime: TIME,
    committer: IDENT,
    committerTime: TIME,
    encoding: "ISO-8859-5",
    message: "probe legacy",
    oid: "2547e5aeafac5b0e4126d251a206b678f8d74ec5",
  },
  plain("pattern", "a.*b [x] <p@probe.invalid>", "probe pattern", "3ec55a70e99ae1f9d10472e272c33887cf3326ae"),
  plain("time", IDENT, "probe time", "0da46380c247298cd4c996869d72bcdade98e667", IDENT, AUTHOR_DIGITS),
];

export const HEADER_PROBE_RUNS: readonly NavProbeRun[] = [
  { author: "євген", matches: ["lower", "upper", "legacy"] },
  { author: "ЄВГЕН", matches: ["lower", "upper", "legacy"] },
  { committer: "ґанна", matches: ["upper"] },
  { author: "a.*b [x]", matches: ["pattern"] },
  { author: String(AUTHOR_DIGITS), matches: [] },
  { text: "fix", author: "євген", matches: ["lower"] },
  { author: "ЄВГЕН", committer: "ҐАННА", matches: ["upper"] },
];

// Contract Δ4: committer times T-1, T, and T+1, author times 1,000,000,000.
export const DATE_PROBE_T = 1_700_000_000;
const dated = (label: string, committerTime: number, oid: string): NavProbeCommit => ({ ...plain(label, IDENT, `probe ${label}`, oid, IDENT, 1_000_000_000), committerTime });
export const DATE_PROBE_COMMITS: readonly NavProbeCommit[] = [
  dated("before", DATE_PROBE_T - 1, "360218ae441630b9fd38ee24be4635d503aa5c6f"),
  dated("at", DATE_PROBE_T, "717357552399d0dfbbe8edb3349ec3b82e12b47e"),
  dated("after", DATE_PROBE_T + 1, "7194cdc8d2100e2a0fd6f85c136f2f6eb69ea59a"),
];
export const DATE_PROBE_RUNS: readonly NavProbeRun[] = [
  { since: DATE_PROBE_T, matches: ["at", "after"] },
  { until: DATE_PROBE_T, matches: ["before", "at"] },
];

export const HEADER_PROBE_STREAM = stream(HEADER_PROBE_COMMITS);
export const DATE_PROBE_STREAM = stream(DATE_PROBE_COMMITS);
export const HEADER_PROBE_TIP = HEADER_PROBE_COMMITS[HEADER_PROBE_COMMITS.length - 1]!.oid;
export const DATE_PROBE_TIP = DATE_PROBE_COMMITS[DATE_PROBE_COMMITS.length - 1]!.oid;

/** The OIDs that `run` must list. */
export const probeMatches = (commits: readonly NavProbeCommit[], run: NavProbeRun): string[] => run.matches.map((label) => commits.find((c) => c.label === label)!.oid);
