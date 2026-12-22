// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// FR-011, plan.md D3, and research.md R4: the untracked-in-the-way check of Discard. Pure logic, except `pathFacts`; `switch.ts` and `stash.ts` run the other reads.
// Paths are byte strings: `latin1` maps each byte to one code unit, so equal strings mean equal bytes.

import type { FileFact } from "../contracts/channel";
import { DISCARD_CHECK_PATHS } from "../contracts/limits";
import { isObjectId, type ObjectFormat } from "./commands";
import type { Fact, ObserveContext } from "./hunk-publish";
import { latin1 } from "./read-steps";
import { unavailable, type Refused } from "./ref-facts";
import { isComponent, requestFacts } from "./trust";
import { checkIgnoreArgs } from "./workbench-commands";

// Contract Δ5 "In-the-way paths in a result".
export const IN_THE_WAY_PATHS = 100;

const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// Contract §6 "File facts": a path that the channel cannot carry as worktree components refuses with reason `path`.
// `texts` maps each byte path to its UTF-8 text. `facts` holds one reply per path, for the path plus `tail`, read without following links.
export async function pathFacts(ctx: ObserveContext, paths: readonly string[], tail: readonly string[] = [], digest = false): Promise<Fact<{ texts: Map<string, string>; facts: FileFact[] }> | Refused> {
  const texts = new Map<string, string>();
  for (const path of paths) {
    let text: string;
    try {
      text = strict.decode(Buffer.from(path, "latin1"));
    } catch {
      return unavailable("path");
    }
    if (![...text.split("/"), ...tail].every(isComponent)) return unavailable("path");
    texts.set(path, text);
  }
  const facts = await requestFacts(ctx.runner, ctx.operationId, ctx.workspace, digest, paths.map((path) => ({ root: "worktreeRoot", path: [...texts.get(path)!.split("/"), ...tail] })), ctx.signal);
  if (!Array.isArray(facts)) return "stop" in facts ? facts : { code: facts.code };
  return { value: { texts, facts } };
}

// NUL-ended fields. Null when the output does not end with NUL.
function fields(stdout: Uint8Array): string[] | null {
  const raw = latin1(stdout);
  if (raw === "") return [];
  return raw.endsWith("\0") ? raw.slice(0, -1).split("\0") : null;
}

export interface DiscardCandidates {
  // Candidate order: each path, then its leading folders.
  paths: string[];
  // The paths where the target writes a file.
  writes: ReadonlySet<string>;
}

// git-diff(1) "Raw output format" with `-z`: `:<src mode> <dst mode> <src oid> <dst oid> <status>` NUL path NUL. The dst side is the tree that the read names.
const RAW_RECORD = /^:([0-7]{6}) ([0-7]{6}) ([0-9a-f]+) ([0-9a-f]+) ([ADMT])$/;
export const GITLINK = "160000";

export interface RawRecord {
  srcMode: string;
  dstMode: string;
  src: string;
  dst: string;
  status: "A" | "D" | "M" | "T";
  path: string;
}

// The records of a `--raw -z --no-renames` listing. An unmerged `U` record is malformed.
export function rawRecords(stdout: Uint8Array, objectFormat: ObjectFormat): RawRecord[] | "malformed" {
  const f = fields(stdout);
  if (f === null || f.length % 2 !== 0) return "malformed";
  const out: RawRecord[] = [];
  for (let i = 0; i < f.length; i += 2) {
    const m = RAW_RECORD.exec(f[i]!);
    const path = f[i + 1]!;
    if (m === null || !isObjectId(m[3]!, objectFormat) || !isObjectId(m[4]!, objectFormat) || path.split("/").includes("")) return "malformed";
    out.push({ srcMode: m[1]!, dstMode: m[2]!, src: m[3]!, dst: m[4]!, status: m[5] as RawRecord["status"], path });
  }
  return out;
}

// The `--raw -z` listings of `diff-tree -r <HEAD> <target>` and `diff-index -R <target>`. A, M, and T paths and their leading folders are candidates. A D path is a candidate.
// A non-D path is a write unless the target records a gitlink there: entry.c `checkout_entry_ca` keeps a folder at a gitlink path.
// The `-v` read gives no mode, so each `assumed` path counts as a write after the records.
export function discardCandidates(stdout: Uint8Array, objectFormat: ObjectFormat, assumed: readonly string[] = []): DiscardCandidates | "malformed" | "limit" {
  const f = fields(stdout);
  if (f === null || f.length % 2 !== 0) return "malformed";
  const paths = new Set<string>();
  const writes = new Set<string>();
  const add = (status: string, gitlink: boolean, path: string): "malformed" | "limit" | null => {
    if (path.split("/").includes("")) return "malformed";
    paths.add(path);
    if (status !== "D") {
      if (!gitlink) writes.add(path);
      for (let at = path.indexOf("/"); at >= 0; at = path.indexOf("/", at + 1)) paths.add(path.slice(0, at));
    }
    return paths.size > DISCARD_CHECK_PATHS ? "limit" : null;
  };
  for (let i = 0; i < f.length; i += 2) {
    const m = RAW_RECORD.exec(f[i]!);
    if (m === null || !isObjectId(m[3]!, objectFormat) || !isObjectId(m[4]!, objectFormat)) return "malformed";
    const refused = add(m[5]!, m[2] === GITLINK, f[i + 1]!);
    if (refused !== null) return refused;
  }
  for (const path of assumed) {
    const refused = add("M", false, path);
    if (refused !== null) return refused;
  }
  return { paths: [...paths], writes };
}

// `facts` holds one `fileFacts` reply per candidate, in candidate order, read without following links.
// `entries` need the index read. A folder counts only where the target writes a file, which a gitlink path is not.
// Git's checkout refuses any untracked entry in the way that is no folder, so `other` counts as an entry (unpack-trees.c `verify_absent`).
export function sortFacts(c: DiscardCandidates, facts: readonly FileFact[]): { entries: string[]; folders: string[] } | "unknown" {
  if (facts.length !== c.paths.length) throw new TypeError("fact count refused");
  const entries: string[] = [];
  const folders: string[] = [];
  for (const [i, path] of c.paths.entries()) {
    const fact = facts[i]!;
    if (fact.kind === "error") return "unknown";
    // A link at a leading folder hides the path. That folder is a candidate of its own.
    if (fact.kind === "file" || fact.kind === "other" || (fact.kind === "link" && fact.component === path.split("/").length)) entries.push(path);
    else if (fact.kind === "directory" && c.writes.has(path)) folders.push(path);
  }
  return { entries, folders };
}

// git-ls-files(1) OUTPUT, `--stage` with `-z`: `<mode> SP <object> SP <stage> TAB <file> NUL`.
// Research.md R21 F7: an entry counts only when the index has no stage-0 entry at its path.
export function untrackedOf(entries: readonly string[], stdout: Uint8Array, objectFormat: ObjectFormat): string[] | "malformed" {
  const records = fields(stdout);
  if (records === null) return "malformed";
  const tracked = new Set<string>();
  for (const record of records) {
    const m = /^[0-7]{6} ([0-9a-f]+) ([0-3])\t([^]+)$/.exec(record);
    if (m === null || !isObjectId(m[1]!, objectFormat)) return "malformed";
    if (m[2] === "0") tracked.add(m[3]!);
  }
  return entries.filter((path) => !tracked.has(path));
}

// Git finds a file with `core.ignoreCase`, so on a file system without case a tracked file answers for a path that differs only in ASCII case (name-hash.c `index_file_exists`). Such a path is no untracked file.
// `stdout`: `ls-files -t --cached --others` of `entries` in any case. An untracked file of that name counts, as on a file system with case.
export function withoutCaseTwins(entries: readonly string[], stdout: Uint8Array): string[] | "malformed" {
  const records = fields(stdout);
  if (records === null) return "malformed";
  const fold = (path: string) => path.replace(/[A-Z]/g, (c) => c.toLowerCase());
  const tracked = new Map<string, string[]>();
  const others = new Set<string>();
  for (const record of records) {
    if (!/^[HSM?] [^]/.test(record)) return "malformed";
    const path = record.slice(2);
    if (record[0] === "?") others.add(fold(path));
    else tracked.set(fold(path), [...(tracked.get(fold(path)) ?? []), path]);
  }
  return entries.filter((path) => others.has(fold(path)) || !tracked.get(fold(path))?.some((twin) => twin !== path));
}

// git-ls-files(1) `-t` and `-v`: each record is a tag, a space, and the path. A lowercase tag marks the assume-unchanged bit.
// The read lists index entries only, so the tags are `H`, `S`, and `M`. `reset --hard` rewrites a changed `h` entry and keeps a skip-worktree entry (feature 010 research.md R2 P19).
// The result holds each path whose tag `marks` holds: the `h` paths by default.
const INDEX_TAGS = "HSMhsm";
export function assumedOf(stdout: Uint8Array, marks = "h"): string[] | "malformed" {
  const records = fields(stdout);
  if (records === null) return "malformed";
  const out: string[] = [];
  for (const record of records) {
    if (record.length < 3 || record[1] !== " " || !INDEX_TAGS.includes(record[0]!)) return "malformed";
    if (marks.includes(record[0]!)) out.push(record.slice(2));
  }
  return out;
}

// `ls-files -z --others --ignored` below `folders`: one NUL-ended path per file. Each path must lie below one of `folders`.
// Git prints a nested repository as its folder with a trailing `/`, also at a folder itself (feature 010 research.md R2 P18). `nested` holds these folders.
export function ignoredFilesOf(folders: readonly string[], stdout: Uint8Array): { files: number; nested: string[] } | "malformed" {
  const records = fields(stdout);
  if (records === null) return "malformed";
  const nested: string[] = [];
  for (const record of records) {
    const dir = record.endsWith("/");
    const path = dir ? record.slice(0, -1) : record;
    if (path.split("/").includes("") || !folders.some((folder) => (path === folder ? dir : path.startsWith(`${folder}/`)))) return "malformed";
    if (dir) nested.push(path);
  }
  return { files: records.length - nested.length, nested };
}

// `facts` holds one `fileFacts` reply for `<folder>/.git` per nested folder. A file or a folder there marks a repository (gitrepository-layout(5)).
// Another reply kind contradicts the `/` record. An error fact leaves the check without a verdict.
export function nestedVerdict(nested: readonly string[], facts: readonly FileFact[]): { paths: string[]; more: number } | "malformed" | "unknown" {
  if (facts.length !== nested.length) throw new TypeError("fact count refused");
  if (facts.some((fact) => fact.kind === "error")) return "unknown";
  return facts.every((fact) => fact.kind === "file" || fact.kind === "directory") ? shown(nested) : "malformed";
}

// Contract Δ5 "In-the-way paths in a result": UTF-8 text for display.
const shown = (paths: readonly string[]) => ({ paths: paths.slice(0, IN_THE_WAY_PATHS).map((path) => Buffer.from(path, "latin1").toString("utf8")), more: Math.max(0, paths.length - IN_THE_WAY_PATHS) });

// Research.md R21 F1: the read has no `--literal-pathspecs`. Each path goes on stdin with NUL.
// Without that flag, Git can read a leading `:` as pathspec magic. Plan D3 refuses such a path with reason `path` until T081 shows a literal read.
export function ignoreRead(counted: readonly string[]): { args: string[]; input: Uint8Array } | "path" {
  if (counted.some((path) => path.startsWith(":"))) return "path";
  return { args: checkIgnoreArgs(), input: Buffer.from(counted.map((path) => `${path}\0`).join(""), "latin1") };
}

// git-check-ignore(1) EXIT STATUS: 0 when one or more paths are ignored, 1 when none is. With `-z`, each ignored path ends with NUL.
// Git treats ignored files as replaceable (spec Assumptions). Null: no candidate is left. `paths` is UTF-8 text for display.
export function inTheWay(counted: readonly string[], result: { exitCode: number | null; stdout: Uint8Array }): { paths: string[]; more: number } | null | "malformed" | "failed" {
  if (result.exitCode !== 0 && result.exitCode !== 1) return "failed";
  const ignored = fields(result.stdout);
  const input = new Set(counted);
  if (ignored === null || (result.exitCode === 0) !== (ignored.length > 0) || !ignored.every((path) => input.has(path))) return "malformed";
  const skip = new Set(ignored);
  const left = counted.filter((path) => !skip.has(path));
  return left.length === 0 ? null : shown(left);
}
