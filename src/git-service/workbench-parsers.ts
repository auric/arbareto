// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Contract Δ3 grammars, data-model §1, §8, §9, research.md R2, and plan.md D11, D13. A null result means `MALFORMED_GIT_OUTPUT`.

import { isUtf8 } from "node:buffer";
import type { ConfigScope } from "../contracts/envelope";
import { REFLOG_SCAN_ENTRIES } from "../contracts/limits";
import { hasUrlUserInfo, redactUrlUserInfo } from "../contracts/submodules";
import { isObjectId, type ObjectFormat } from "./commands";
import { latin1 } from "./read-steps";
import { parseMaybeBool, urlHelper, type ConfigEntry } from "./trust";

// Byte strings: `latin1` maps each byte to one code unit, so equal strings mean equal bytes.
type Decoded = { text: string; exact: boolean };
const decoded = (raw: string): Decoded => {
  const bytes = Buffer.from(raw, "latin1");
  return { text: bytes.toString("utf8"), exact: isUtf8(bytes) };
};

// ---- readBranches (contract Δ3) ----

export interface BranchRecord {
  ref: string;
  kind: "local" | "remote";
  name: string;
  // True when the ref bytes are no valid UTF-8, so `ref` is not the name that Git uses.
  invalidUtf8: boolean;
  // Data-model §1: the commit of the ref. An annotated tag gives its peeled commit.
  oid: string;
  // `%(objectname)`: the ref value. Feature 003 `readTracking` pairs on this value.
  object: string;
  upstream: string | null;
  current: boolean;
}

const HEADS = "refs/heads/";
const REMOTES = "refs/remotes/";
const isRefField = (field: string) => field === "" || field.startsWith("refs/");
// git-cat-file(1) `objecttype` values.
const OBJECT_TYPES: readonly string[] = ["commit", "tree", "blob", "tag"];

// Eight fields with seven NUL bytes and LF. A record with a non-empty `symref`, and a record whose object peels to no commit, is no branch entry.
// git-for-each-ref(1): a `*` field holds the value of the peeled object of a tag, and Git peels nested tags fully, so a peeled type is never `tag`.
export function parseBranches(stdout: Uint8Array, objectFormat: ObjectFormat): BranchRecord[] | null {
  const raw = latin1(stdout);
  if (raw === "") return [];
  if (!raw.endsWith("\n")) return null;
  const entries: BranchRecord[] = [];
  let current = 0;
  for (const line of raw.slice(0, -1).split("\n")) {
    const f = line.split("\0");
    if (f.length !== 8) return null;
    const [refname, object, upstream, head, symref, type, peeled, peeledType] = f as [string, string, string, string, string, string, string, string];
    const prefix = refname.startsWith(HEADS) ? HEADS : refname.startsWith(REMOTES) ? REMOTES : null;
    if (prefix === null || refname.length === prefix.length || !isObjectId(object, objectFormat) || !isRefField(upstream) || !isRefField(symref)) return null;
    const peel = type === "tag" ? isObjectId(peeled, objectFormat) && OBJECT_TYPES.includes(peeledType) && peeledType !== "tag" : OBJECT_TYPES.includes(type) && peeled === "" && peeledType === "";
    if (!peel) return null;
    if (head !== " " && !(head === "*" && prefix === HEADS && ++current === 1)) return null;
    const oid = type === "commit" ? object : peeledType === "commit" ? peeled : null;
    if (symref !== "" || oid === null) continue;
    const ref = decoded(refname);
    entries.push({
      ref: ref.text,
      kind: prefix === HEADS ? "local" : "remote",
      name: ref.text.slice(prefix.length),
      invalidUtf8: !ref.exact,
      oid,
      object,
      upstream: upstream === "" ? null : decoded(upstream).text,
      current: head === "*",
    });
  }
  return entries;
}

// ---- readWorktrees (data-model §8) ----

export interface WorktreeRecord {
  path: string;
  // True when the path or the branch bytes are no valid UTF-8.
  invalidUtf8: boolean;
  head: string | null;
  branch: string | null;
  // The raw bytes of the `branch` value as a listing key (`refKey`), so that a compare with a listing key is exact.
  branchKey: string | null;
  bare: boolean;
  detached: boolean;
  // Data-model §8: Git could not resolve the HEAD of the record.
  headUnresolved: boolean;
  // `reason` is untrusted text.
  locked: { reason: string | null } | null;
  prunable: { reason: string | null } | null;
  main: boolean;
}

// git-worktree(1) "Porcelain Format": an attribute is a label, or a label, a space, and a value.
function labelled(line: string, label: string): { reason: string | null } | undefined {
  if (line === label) return { reason: null };
  if (!line.startsWith(`${label} `) || line.length === label.length + 1) return undefined;
  return { reason: decoded(line.slice(label.length + 1)).text };
}

function worktreeRecord(lines: string[], objectFormat: ObjectFormat, main: boolean): WorktreeRecord | null {
  const first = lines[0]!;
  if (!first.startsWith("worktree ") || first.length === "worktree ".length) return null;
  const path = decoded(first.slice("worktree ".length));
  const r: WorktreeRecord = { path: path.text, invalidUtf8: !path.exact, head: null, branch: null, branchKey: null, bare: false, detached: false, headUnresolved: false, locked: null, prunable: null, main };
  const seen = new Set<string>();
  for (const line of lines.slice(1)) {
    const label = line.split(" ", 1)[0]!;
    if (seen.has(label)) return null;
    seen.add(label);
    const reason = label === "locked" || label === "prunable" ? labelled(line, label) : undefined;
    if (label === "HEAD" && isObjectId(line.slice(5), objectFormat)) r.head = line.slice(5);
    else if (label === "branch" && line.startsWith("branch refs/")) {
      const branch = decoded(line.slice(7));
      r.branch = branch.text;
      r.branchKey = line.slice(7);
      r.invalidUtf8 ||= !branch.exact;
    } else if (line === "bare") r.bare = true;
    else if (line === "detached") r.detached = true;
    else if (reason !== undefined) r[label as "locked" | "prunable"] = reason;
    else return null;
  }
  // builtin/worktree.c `show_worktree_porcelain`: `bare`, or `HEAD` with at most one of `detached` and `branch`.
  if (r.bare === (r.head !== null) || (r.branch !== null && r.detached)) return null;
  if (r.bare && (r.branch !== null || r.detached)) return null;
  // worktree.c `add_head_info`: Git prints neither `branch` nor `detached` when it cannot resolve HEAD, and `HEAD` then holds the null object ID.
  if (!r.bare && r.branch === null && !r.detached) {
    r.head = null;
    r.headUnresolved = true;
  }
  return r;
}

// `worktree list --porcelain -z`: each attribute line ends with NUL, and one more NUL ends the record.
export function parseWorktrees(stdout: Uint8Array, objectFormat: ObjectFormat): WorktreeRecord[] | null {
  const raw = latin1(stdout);
  if (raw === "") return [];
  if (!raw.endsWith("\0")) return null;
  const records: WorktreeRecord[] = [];
  let lines: string[] = [];
  for (const line of raw.slice(0, -1).split("\0")) {
    if (line !== "") {
      lines.push(line);
      continue;
    }
    const record = lines.length === 0 ? null : worktreeRecord(lines, objectFormat, records.length === 0);
    if (record === null) return null;
    records.push(record);
    lines = [];
  }
  return lines.length === 0 ? records : null;
}

// ---- Object ID lists (`stashReflogArgs` and `headReflogArgs`, plan.md D3 and D4) ----

// `-z` with `--format=%H`: each object ID ends with NUL (git-log(1)).
export function oidList(stdout: Uint8Array, objectFormat: ObjectFormat): string[] | null {
  const text = latin1(stdout);
  const oids = text === "" ? [] : text.endsWith("\0") ? text.slice(0, -1).split("\0") : null;
  return oids !== null && oids.every((oid) => isObjectId(oid, objectFormat)) ? oids : null;
}

// ---- Stash list (`stashListArgs`, feature 015 plan.md D3, data-model §1 and §2) ----

export interface StashRecord {
  oid: string;
  position: number;
  selector: string;
  message: string;
  invalidUtf8: boolean;
  time: number;
  parents: string[];
  author: { name: string; email: string };
}

const STASH_POSITION = /^refs\/stash@\{(0|[1-9][0-9]*)\}$/;
const DECIMAL = /^(0|[1-9][0-9]*)$/;

// Eight fields per record, each ended by NUL. The read asks for REFLOG_SCAN_ENTRIES + 1 records, so more records break the grammar.
// Research.md R2: `log -g` skips unreadable records, so only `%gD` gives the position that `stash drop` counts.
export function parseStashList(stdout: Uint8Array, objectFormat: ObjectFormat): { entries: StashRecord[]; complete: boolean } | null {
  const raw = latin1(stdout);
  if (raw === "") return { entries: [], complete: true };
  if (!raw.endsWith("\0")) return null;
  const fields = raw.slice(0, -1).split("\0");
  if (fields.length % 8 !== 0 || fields.length / 8 > REFLOG_SCAN_ENTRIES + 1) return null;
  const entries: StashRecord[] = [];
  for (let at = 0; at < fields.length; at += 8) {
    const [oid, gD, gd, gs, ct, parents, an, ae] = fields.slice(at, at + 8) as [string, string, string, string, string, string, string, string];
    const position = Number(STASH_POSITION.exec(gD)?.[1]);
    const time = DECIMAL.test(ct) ? Number(ct) : NaN;
    const parentList = parents === "" ? [] : parents.split(" ");
    if (!isObjectId(oid, objectFormat) || !Number.isSafeInteger(position) || !Number.isSafeInteger(time) || gd === "" || !parentList.every((p) => isObjectId(p, objectFormat))) return null;
    const [selector, message, name, email] = [gd, gs, an, ae].map(decoded) as [Decoded, Decoded, Decoded, Decoded];
    entries.push({
      oid,
      position,
      selector: selector.text,
      message: message.text,
      invalidUtf8: ![selector, message, name, email].every((d) => d.exact),
      time,
      parents: parentList,
      author: { name: name.text, email: email.text },
    });
  }
  const complete = entries.length <= REFLOG_SCAN_ENTRIES;
  return { entries: complete ? entries : entries.slice(0, REFLOG_SCAN_ENTRIES), complete };
}

// `stashHeadsArgs` (plan.md D4, 0.1.8): `%H`, `%gD`, and `%gd` of each record, each field ended with NUL. `%gD` has the `parseStashList` grammar.
export function parseStashHeads(stdout: Uint8Array, objectFormat: ObjectFormat): { oid: string; selector: string }[] | null {
  const raw = latin1(stdout);
  if (raw === "") return [];
  if (!raw.endsWith("\0")) return null;
  const fields = raw.slice(0, -1).split("\0");
  if (fields.length % 3 !== 0) return null;
  const heads: { oid: string; selector: string }[] = [];
  for (let at = 0; at < fields.length; at += 3) {
    const [oid, gD, gd] = fields.slice(at, at + 3) as [string, string, string];
    if (!isObjectId(oid, objectFormat) || !STASH_POSITION.test(gD) || gd === "") return null;
    heads.push({ oid, selector: decoded(gd).text });
  }
  return heads;
}

// ---- Rebase walk (`rebaseWalkArgs`, plan.md D6) ----

export interface WalkCommit {
  oid: string;
  // `=`: a patch-same commit (git-rev-list(1) `--cherry-mark`).
  same: boolean;
  // Null for a root commit.
  parent: string | null;
}

// `rev-list --cherry-mark --parents`: the mark `+` or `=`, the commit, and a space before each parent, then LF.
export function parseRebaseWalk(stdout: Uint8Array, objectFormat: ObjectFormat): WalkCommit[] | null {
  const raw = latin1(stdout);
  if (raw === "") return [];
  if (!raw.endsWith("\n")) return null;
  const commits: WalkCommit[] = [];
  for (const line of raw.slice(0, -1).split("\n")) {
    const [first = "", ...parents] = line.split(" ");
    const oid = first.slice(1);
    if ((first[0] !== "+" && first[0] !== "=") || ![oid, ...parents].every((o) => isObjectId(o, objectFormat))) return null;
    commits.push({ oid, same: first[0] === "=", parent: parents[0] ?? null });
  }
  return commits;
}

// ---- Tracked status (`trackedStatusArgs` and `rebaseStatusArgs`, plan.md D3 and D6) ----

const statusRecord = (kind: string, modes: number, oids: number, score: string, hex: number) => new RegExp(`^${kind} \\S\\S \\S{4}(?: [0-7]{6}){${modes}}(?: [0-9a-f]{${hex}}){${oids}}${score} ([^]+)$`);
const STATUS_RECORDS = new Map(
  (["sha1", "sha256"] as const).map((format) => {
    const hex = format === "sha1" ? 40 : 64;
    return [format, { ordinary: statusRecord("1", 3, 2, "", hex), renamed: statusRecord("2", 3, 2, " [RC][0-9]{1,3}", hex), unmerged: statusRecord("u", 4, 3, "", hex) }];
  }),
);

// git-status(1) "Porcelain Format Version 2" with `-z`. A `2` record has one more NUL field, the original path.
// Header lines start with `# ` and come before the entries. Parsers ignore headers they do not know, such as `# stash <n>` of `status.showStash`.
// `untrackedRecords`: the read lists untracked files, so `? <path>` records are valid. Otherwise such a record breaks the grammar.
export interface StatusRecord {
  kind: "1" | "2" | "u" | "?";
  // Byte strings. The `record` of a `2` record holds NUL and the original path after the record.
  path: string;
  record: string;
}

export function statusRecords(stdout: Uint8Array, objectFormat: ObjectFormat, untrackedRecords: boolean): StatusRecord[] | null {
  const raw = latin1(stdout);
  if (raw === "") return [];
  if (!raw.endsWith("\0")) return null;
  const { ordinary, renamed, unmerged } = STATUS_RECORDS.get(objectFormat)!;
  const fields = raw.slice(0, -1).split("\0");
  const records: StatusRecord[] = [];
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i]!;
    if (/^# [^ ]/.test(field) && records.length === 0) continue;
    if (untrackedRecords && /^\? [^]+$/.test(field)) {
      records.push({ kind: "?", path: field.slice(2), record: field });
      continue;
    }
    const match = renamed.exec(field) ?? unmerged.exec(field) ?? ordinary.exec(field);
    if (match === null) return null;
    const kind = field[0] as "1" | "2" | "u";
    if (kind === "2" && ++i >= fields.length) return null;
    records.push({ kind, path: match[1]!, record: kind === "2" ? `${field}\0${fields[i]}` : field });
  }
  return records;
}

const gitlinkOrAbsent = (mode: string) => mode === "000000" || mode === "160000";

// Plan.md D4 steps 2 and 4. git-status(1): a `1` or `2` record holds `XY <sub> <mH> <mI> <mW>`. The `<sub>` letter does not decide.
// `outOfScope`: `builtin/stash.c` `check_changes` skips the record (research.md R4e). `submodules`: out of scope with `<mW>` 160000.
// `staged`: `X` other than `.`, a staged gitlink included, because `stash_staged` does not skip it.
export function statusCounts(stdout: Uint8Array, objectFormat: ObjectFormat, untrackedRecords: boolean): { records: number; unmerged: number; untracked: number; outOfScope: number; submodules: number; staged: number } | null {
  const list = statusRecords(stdout, objectFormat, untrackedRecords);
  if (list === null) return null;
  const counts = { records: 0, unmerged: 0, untracked: 0, outOfScope: 0, submodules: 0, staged: 0 };
  for (const { kind, record } of list) {
    if (kind === "?") {
      counts.untracked++;
      continue;
    }
    counts.records++;
    if (record[2] !== ".") counts.staged++;
    if (kind === "u") {
      counts.unmerged++;
      continue;
    }
    const [, xy, , mH, mI, mW] = record.split(" ", 6) as [string, string, string, string, string, string];
    if ((xy[0] === "." || (gitlinkOrAbsent(mH) && gitlinkOrAbsent(mI))) && (xy[1] === "." || mI === "160000")) {
      counts.outOfScope++;
      if (mW === "160000") counts.submodules++;
    }
  }
  return counts;
}

// Without untracked entries (plan.md D3 and D6).
export function parseTrackedStatus(stdout: Uint8Array, objectFormat: ObjectFormat): { records: number; unmerged: number } | null {
  const counts = statusCounts(stdout, objectFormat, false);
  return counts && { records: counts.records, unmerged: counts.unmerged };
}

// Feature 023 plan.md D9: the changed records with a worktree column other than `.` (git-status(1) "Changed Tracked Entries").
export function unstagedRecords(stdout: Uint8Array, objectFormat: ObjectFormat): number | null {
  const list = statusRecords(stdout, objectFormat, false);
  return list && list.filter(({ kind, record }) => kind !== "u" && record[3] !== ".").length;
}

// Contract Δ3 `worktree-remove`: `--untracked-files=all` and no `--ignored`. Changed, renamed, and unmerged records are tracked changes.
export function parseWorktreeStatus(stdout: Uint8Array, objectFormat: ObjectFormat): { tracked: number; untracked: number } | null {
  const counts = statusCounts(stdout, objectFormat, true);
  return counts && { tracked: counts.records, untracked: counts.untracked };
}

// ---- Configuration value view (data-model §9, plan.md D11) ----

export type ConfigType = { kind: "bool" } | { kind: "enum"; values: readonly string[] } | { kind: "text" };

export interface ConfigViewEntry {
  scope: ConfigScope;
  origin: string;
  value: string | null;
  // The value as Git reads it for the key type. Null: Git cannot read it, or a text key has no value.
  reading: string | null;
}

export interface ConfigView {
  key: string;
  type: ConfigType;
  // Listing order.
  entries: ConfigViewEntry[];
  effective: ConfigViewEntry | null;
  // Data-model §9 `scopes`: the entries of each scope, in listing order.
  scopes: Record<(typeof VIEW_SCOPES)[number], ConfigViewEntry[]>;
  // Data-model §9 `readOnly`: the contract Δ9 reason that makes a writable scope read-only, or null.
  readOnly: { local: ConfigReadOnly; global: ConfigReadOnly };
}

export type ConfigReadOnly = "multi-value" | "included" | "unreadable-value" | "credentials-in-value" | null;

const VIEW_SCOPES = ["system", "global", "local", "worktree", "command"] as const;

// FR-060 boolean keys, as Git prints them: section and variable in lowercase.
const BOOL_KEYS: ReadonlySet<string> = new Set(["fetch.prune", "merge.autostash", "rebase.autostash", "rebase.autosquash", "rebase.updaterefs", "rerere.enabled", "rerere.autoupdate", "push.autosetupremote"]);

const boolReading = (value: string | null): string | null => ["false", "true"][parseMaybeBool(value)] ?? null;
const PUSH_DEFAULTS = ["nothing", "current", "upstream", "simple", "matching", "tracking"];

// Plan.md D11 enumerations with Git's readers: config.c `core.autocrlf` (`strcasecmp` "input", then `git_config_bool`),
// rebase.c `rebase_parse_value`, builtin/pull.c `config_get_ff`, and config.c `git_default_push_config` (`strcmp`).
const ENUMS: ReadonlyMap<string, { values: readonly string[]; read: (value: string | null) => string | null }> = new Map([
  ["core.autocrlf", { values: ["true", "false", "input"], read: (v) => (v !== null && /^input$/i.test(v) ? "input" : boolReading(v)) }],
  ["pull.rebase", { values: ["true", "false", "merges", "interactive"], read: (v) => boolReading(v) ?? (v === "merges" || v === "m" ? "merges" : v === "interactive" || v === "i" ? "interactive" : null) }],
  ["pull.ff", { values: ["true", "false", "only"], read: (v) => boolReading(v) ?? (v === "only" ? "only" : null) }],
  ["push.default", { values: PUSH_DEFAULTS, read: (v) => (v !== null && PUSH_DEFAULTS.includes(v) ? v : null) }],
]);

// The value as Git reads it for the type of `key`. Null: Git cannot read it, or a text key has no value.
export function configReading(key: string, value: string | null): string | null {
  return BOOL_KEYS.has(key) ? boolReading(value) : (ENUMS.get(key)?.read ?? ((v: string | null) => v))(value);
}

// Feature 018 contract Δ6. Git `Documentation/config/http.adoc` gives the `http.proxy` form `[protocol://][user[:password]@]proxyhost[:port][/path]`.
// So a value without `://` starts with its authority. The added prefix lets the 001 §7 parse see that authority, and leaves every other `://` to the parse.
const PROXY_PREFIX = "x://";
export const redactProxy = (value: string): string => redactUrlUserInfo(PROXY_PREFIX + value).slice(PROXY_PREFIX.length);
export const proxyHasUserInfo = (value: string | null): boolean => value !== null && hasUrlUserInfo(PROXY_PREFIX + value);

const sameBytes = (a: Uint8Array, b: Uint8Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(b);

// The one entry of a scope comes from a file that the scope file includes: it is no entry of the `--no-includes` listing, and it comes after the first one.
// git-config(1) reads the XDG file before `~/.gitconfig`, so an XDG entry comes before every entry of `~/.gitconfig`, and a write there takes effect.
function fromInclude(listing: readonly ConfigEntry[], entry: ConfigEntry, file: readonly ConfigEntry[]): boolean {
  const own = file[0];
  if (own === undefined || sameBytes(entry.originBytes, own.originBytes)) return false;
  const first = listing.findIndex((e) => e.scope === own.scope && sameBytes(e.originBytes, own.originBytes));
  return first >= 0 && listing.indexOf(entry) > first;
}

// `key` is the canonical key as Git prints it. The effective value is the last entry (git-config(1)).
// `files` holds the `config list --<scope> --no-includes` entries of each scope that has entries. Without them, no entry counts as included.
export function configView(listing: readonly ConfigEntry[], key: string, files: Partial<Record<"local" | "global", readonly ConfigEntry[]>> = {}): ConfigView {
  const kind = ENUMS.get(key);
  const type: ConfigType = BOOL_KEYS.has(key) ? { kind: "bool" } : kind ? { kind: "enum", values: kind.values } : { kind: "text" };
  const own = listing.filter((e) => e.key === key);
  const entries = own.map(({ scope, origin, value }) => ({ scope, origin, value, reading: configReading(key, value) }));
  // Spec FR-063: several entries in one scope. Plan.md D11: an entry from an included file, or a boolean that Git cannot read.
  const readOnly = (scope: "local" | "global"): ConfigReadOnly => {
    const inScope = own.filter((e) => e.scope === scope);
    if (inScope.length > 1) return "multi-value";
    if (inScope.length === 0) return null;
    if (fromInclude(listing, inScope[0]!, files[scope] ?? [])) return "included";
    if (key === "http.proxy" && proxyHasUserInfo(inScope[0]!.value)) return "credentials-in-value";
    return type.kind === "bool" && configReading(key, inScope[0]!.value) === null ? "unreadable-value" : null;
  };
  const scopes = Object.fromEntries(VIEW_SCOPES.map((scope) => [scope, entries.filter((e) => e.scope === scope)])) as ConfigView["scopes"];
  return { key, type, entries, effective: entries.at(-1) ?? null, scopes, readOnly: { local: readOnly("local"), global: readOnly("global") } };
}

// ---- Refspec map (research.md R2, remote.c `query_refspecs`) ----

interface Refspec {
  negative: boolean;
  src: string;
  // Null for a refspec without `:`, which stores no ref.
  dst: string | null;
  pattern: boolean;
}

// refs.c `refname_disposition` for ASCII: 1 ends a component, 2 is `.`, 3 is `{`, 4 is refused, and 5 is `*`. Every other byte is 0.
function disposition(code: number): number {
  if (code === 0x2f) return 1;
  if (code < 0x20 || code === 0x7f || " :?[\\^~".includes(String.fromCharCode(code))) return 4;
  return code === 0x2e ? 2 : code === 0x7b ? 3 : code === 0x2a ? 5 : 0;
}

// refs.c `check_refname_format` with REFNAME_ALLOW_ONELEVEL. `pattern` is REFNAME_REFSPEC_PATTERN: one `*` in the whole name.
function refnameOk(name: string, pattern: boolean): boolean {
  if (name === "@") return false;
  let star = pattern;
  for (const component of name.split("/")) {
    if (component === "" || component.startsWith(".") || component.endsWith(".lock")) return false;
    let last = 0;
    for (let i = 0; i < component.length; i++) {
      const code = component.charCodeAt(i);
      const d = disposition(code);
      if (d === 4 || (d === 2 && last === 0x2e) || (d === 3 && last === 0x40)) return false;
      if (d === 5) {
        if (!star) return false;
        star = false;
      }
      last = code;
    }
  }
  return !name.endsWith(".");
}

const HEX_LENGTH: Record<ObjectFormat, number> = { sha1: 40, sha256: 64 };

// refspec.c `parse_refspec` for fetch. Null: Git refuses the refspec, so every Git command that reads the remotes stops.
function parseFetchRefspec(value: string | null, objectFormat: ObjectFormat): Refspec | null {
  if (value === null) return null;
  const negative = value.startsWith("^");
  const lhs = negative || value.startsWith("+") ? value.slice(1) : value;
  const colon = lhs.lastIndexOf(":");
  if (negative && colon >= 0) return null;
  const left = colon < 0 ? lhs : lhs.slice(0, colon);
  const dst = colon < 0 ? null : lhs.slice(colon + 1);
  let pattern = dst !== null && dst.includes("*");
  if (left.includes("*")) {
    if ((dst !== null && !pattern) || (dst === null && !negative)) return null;
    pattern = true;
  } else if (pattern) return null;
  const src = left === "@" ? "HEAD" : left;
  // `get_oid_hex` reads upper and lower case.
  const hex = left.length === HEX_LENGTH[objectFormat] && /^[0-9a-fA-F]+$/.test(left);
  if (negative) return src !== "" && !hex && refnameOk(src, pattern) ? { negative, src, dst, pattern } : null;
  if (src !== "" && !hex && !refnameOk(src, pattern)) return null;
  if (dst !== null && dst !== "" && !refnameOk(dst, pattern)) return null;
  return { negative, src, dst, pattern };
}

// remote.c `match_name_with_pattern`: the text that the `*` of `key` matches, put into the `*` of `value`.
function matchPattern(key: string, name: string, value: string): string | null {
  const star = key.indexOf("*");
  const prefix = key.slice(0, star);
  const suffix = key.slice(star + 1);
  if (!name.startsWith(prefix) || name.length < prefix.length + suffix.length || !name.endsWith(suffix)) return null;
  const valueStar = value.indexOf("*");
  return value.slice(0, valueStar) + name.slice(prefix.length, name.length - suffix.length) + value.slice(valueStar + 1);
}

const matchesNegative = (name: string, negatives: readonly Refspec[]) => negatives.some((n) => (n.pattern ? matchPattern(n.src, name, n.src) !== null : n.src === name));

// The sources that the refspecs of one remote map `remoteRef` to.
function remoteSources(remoteRef: string, specs: readonly Refspec[]): string[] {
  const positive = specs.filter((s) => !s.negative);
  const negatives = specs.filter((s) => s.negative);
  // remote.c `query_matches_negative_refspec`: the reversed names of the positive refspecs, checked against each negative one.
  const reversed = positive.flatMap((s) => (s.pattern ? (matchPattern(s.dst ?? s.src, remoteRef, s.src) ?? []) : remoteRef === s.src ? [s.src] : []));
  if (reversed.some((name) => matchesNegative(name, negatives))) return [];
  return positive.flatMap((s) => (s.dst === null ? [] : s.pattern ? (matchPattern(s.dst, remoteRef, s.src) ?? []) : remoteRef === s.dst ? [s.src] : []));
}

type ConfigLines = readonly { key: string; value: string | null }[];

// remote.c `handle_config`: the fetch refspecs of each remote. Null: Git refuses one of them.
function fetchRefspecs(config: ConfigLines, objectFormat: ObjectFormat): Map<string, Refspec[]> | null {
  const remotes = new Map<string, Refspec[]>();
  for (const { key, value } of config) {
    if (!key.startsWith("remote.") || !key.endsWith(".fetch") || key.length < "remote..fetch".length) continue;
    const name = key.slice("remote.".length, -".fetch".length);
    // remote.c `handle_config` skips a remote name that starts with `/`.
    if (name.startsWith("/")) continue;
    const spec = parseFetchRefspec(value, objectFormat);
    if (spec === null) return null;
    remotes.set(name, [...(remotes.get(name) ?? []), spec]);
  }
  return remotes;
}

// Exactly one mapping to a `refs/heads/` source gives the local name. Zero or several give null (spec FR-013).
export function localNameOf(remoteRef: string, config: ConfigLines, objectFormat: ObjectFormat): string | null {
  const remotes = fetchRefspecs(config, objectFormat);
  if (remotes === null) return null;
  const sources = [...remotes.values()].flatMap((specs) => remoteSources(remoteRef, specs));
  return sources.length === 1 && sources[0]!.startsWith(HEADS) && sources[0]!.length > HEADS.length ? sources[0]!.slice(HEADS.length) : null;
}

// The branch on `remote` that `trackingRef` tracks. Several refspecs with the same source count once.
// Null: another remote also maps to the ref, or the sources are not one `refs/heads/` name.
export function remoteBranchOf(trackingRef: string, remote: string, config: ConfigLines, objectFormat: ObjectFormat): string | null {
  const mapped = [...(fetchRefspecs(config, objectFormat) ?? [])].flatMap(([name, specs]) => remoteSources(trackingRef, specs).map((source) => ({ name, source })));
  const source = mapped[0]?.source;
  if (source === undefined || mapped.some((m) => m.name !== remote || m.source !== source)) return null;
  return source.startsWith(HEADS) && source.length > HEADS.length ? source.slice(HEADS.length) : null;
}

// branch.c `dwim_branch_start` and `setup_tracking`: `--track` needs exactly one remote whose fetch refspecs map the start point (remote.c `query_refspecs`).
// Returns those remotes in configuration order. Null: Git refuses a fetch refspec.
export function trackingRemotes(remoteRef: string, config: ConfigLines, objectFormat: ObjectFormat): string[] | null {
  const remotes = fetchRefspecs(config, objectFormat);
  if (remotes === null) return null;
  return [...remotes].filter(([, specs]) => remoteSources(remoteRef, specs).length > 0).map(([name]) => name);
}

// ---- URL host (plan.md D13, git-fetch(1) "GIT URLS") ----

// `local`: "this computer". Null: no host from the URL grammar, such as a remote helper URL.
export type UrlHost = { host: string } | { local: true } | null;

const lowerAscii = (text: string) => text.replace(/[A-Z]/g, (c) => c.toLowerCase());

// The host of `[user@]host[:port]`, with brackets around an IPv6 address kept.
function authorityHost(authority: string): string {
  const hostPort = authority.slice(authority.lastIndexOf("@") + 1);
  const close = hostPort.startsWith("[") ? hostPort.indexOf("]") : -1;
  const end = close >= 0 ? close + 1 : hostPort.indexOf(":");
  return lowerAscii(end < 0 ? hostPort : hostPort.slice(0, end));
}

// `rules.hasDrivePrefix` is the rule of the Git platform: Git for Windows reads `C:` as a drive, POSIX Git does not.
// shortcut: Git for Windows also needs `is_valid_path` for a drive path; a path that it refuses reads as local here.
export function urlHost(url: string, rules: { hasDrivePrefix(path: string): boolean }): UrlHost {
  // transport.c `transport_get`: a remote helper URL (`urlHelper`) has no host that Git connects to, and `rsync:` stops Git.
  if (urlHelper(url) !== null || url.startsWith("rsync:")) return null;
  const scheme = /^[A-Za-z0-9][A-Za-z0-9+.-]*:\/\//.exec(url);
  if (scheme) {
    if (url.startsWith("file://")) return { local: true };
    const authority = /^[^/?#]*/.exec(url.slice(scheme[0].length))![0];
    // connect.c `parse_connect_url` percent-decodes an `ssh://` URL first, so an escape can hold the `@` or the `/` that ends the user information or the host.
    // Git splits an `https` URL before it decodes. The refusal is the safe side there.
    return authority.includes("%") ? null : { host: authorityHost(authority) };
  }
  // connect.c `url_is_local_not_ssh`: the scp form holds only when no slash comes before the first colon.
  const colon = url.indexOf(":");
  const slash = url.indexOf("/");
  if (colon < 0 || (slash >= 0 && slash < colon) || rules.hasDrivePrefix(url)) return { local: true };
  // connect.c `host_end` and `parse_connect_url`: a host that starts with `[`, also after the first `@[`, ends at `]`.
  // The path starts at the next `:`. Null: no `:` right after `]`, or a `:` before the `[`, gives no host that the grammar names.
  const open = url.indexOf("@[") + 1;
  if (url[open] === "[") {
    const close = url.indexOf("]", open);
    return close > 0 && url[close + 1] === ":" && !url.slice(0, open).includes(":") ? { host: lowerAscii(url.slice(open, close + 1)) } : null;
  }
  return { host: authorityHost(url.slice(0, colon)) };
}

// RFC 4343: hosts compare without regard to ASCII letter case. A URL without a host compares as different.
export function sameHost(a: UrlHost, b: UrlHost): boolean {
  if (a === null || b === null) return false;
  if ("local" in a || "local" in b) return "local" in a && "local" in b;
  return a.host === b.host;
}
