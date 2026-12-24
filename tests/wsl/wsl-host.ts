// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The WSL2 distro of the WSL tests (tasks.md "Test harness rules"). Every call is a `wsl.exe` argument array without a Linux shell string.
// The tests never install a package, change WSL or distro configuration, or run `--install`, `--update`, `--shutdown`, `--terminate`, or `--unregister`.
// The one exception is `terminateOrderDistro`: T252 ends the two dedicated distros that `ARBARETO_WSL_ORDER_DISTROS` names, and no other distro.

import { afterAll, beforeAll, test } from "bun:test";
import { isUtf8 } from "node:buffer";
import { existsSync } from "node:fs";
import { join } from "node:path";
import rebaseEditor from "../../src/contracts/rebase-editor.json";
import wslProcess from "../../src/contracts/wsl-process.json";
import { WSL_FILE_BOUNDS, type WslFileResult, type WslFilesCall, type WslIndexPart, type WslIndexResult } from "../../src/contracts/channel";
import { COMMIT_MESSAGE_BYTES } from "../../src/contracts/limits";
import { withCaseFacts } from "../git/case-facts";
import { printOrigin } from "../origin";

printOrigin("../../src/contracts/wsl-process.json", import.meta.dir);

export const WSL_EXE = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "wsl.exe");
// Contract §11 "Process launch": strict UTF-8 output, and no Windows variable reaches Linux.
export const WSL_ENV: Record<string, string> = { ...(process.env as Record<string, string>), WSL_UTF8: "1", WSLENV: "" };
export const PROBE_TEXT: string = wslProcess.probe.join("\n");
export const WSL_MINIMUM_GIT = [2, 55, 0] as const;
// Contract §5 WSL distro start: 60 seconds. A cold start of the reference distro took 10 to 13 seconds (2026-10-04).
const START_TIMEOUT_MS = 60_000;
const CALL_TIMEOUT_MS = 30_000;
const OWNED = /^arbareto-fixtures-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class FixtureLost extends Error {
  constructor(readonly path: string) {
    super(`fixture-lost: ${path}`);
  }
}

export interface WslResult {
  exitCode: number | null;
  stdout: string;
  // The raw stdout bytes.
  bytes: Uint8Array;
  stderr: string;
}

// One `wsl.exe` process. `args` follow the program, so `--distribution` selects the distro.
export function wslExec(args: string[], options: { input?: Uint8Array; timeoutMs?: number; env?: Record<string, string> } = {}): WslResult {
  const proc = Bun.spawnSync([WSL_EXE, ...args], {
    env: options.env ?? WSL_ENV,
    stdin: options.input ?? "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: options.timeoutMs ?? CALL_TIMEOUT_MS,
  });
  return { exitCode: proc.exitCode, stdout: proc.stdout.toString(), bytes: new Uint8Array(proc.stdout), stderr: proc.stderr.toString() };
}

// Runs one program in the distro with `--exec`. Throws on a nonzero exit unless `allowExit` names it.
export function inDistro(distro: string, program: string[], options: { input?: Uint8Array; allowExit?: number[]; timeoutMs?: number } = {}): string {
  const result = wslExec(["--distribution", distro, "--cd", "/", "--exec", ...program], options);
  if (!(options.allowExit ?? [0]).includes(result.exitCode ?? -1)) {
    throw new Error(`${program.join(" ")} in ${distro} exited ${result.exitCode}: ${result.stderr}${result.stdout}`);
  }
  return result.stdout;
}

// The facts of the contract §11 Git probe text. The line format is the one of `src/contracts/wsl-process.json` `probe`.
export interface ProbeFacts {
  paths: Record<string, string>;
  magic: Record<string, string>;
  absent: string[];
  version?: string;
  gitfs?: string;
  gitfile?: string;
  pathEnv?: string;
  scope?: string;
  // The value of the first `ID=` line of `/etc/os-release`, as the file holds it.
  osid?: string;
  // The context path facts (gaps.md W1): `stat -f %t:%i`, `stat %i`, and the Perl `stat` result.
  selfs?: string;
  selino?: string;
  selstat?: string;
  // T378: the `$?` of `systemd-run --expand-environment=no --version`, and the verdict of the probe scope with the chosen flag.
  noexpand?: string;
  verbatim?: string;
}

export function parseProbe(text: string): ProbeFacts {
  const facts: ProbeFacts = { paths: {}, magic: {}, absent: [] };
  for (const line of text.split("\n")) {
    const [kind, ...rest] = line.split(" ");
    const value = rest.join(" ");
    if (kind === "path") facts.paths[rest[0]!] = rest.slice(1).join(" ");
    else if (kind === "magic") facts.magic[rest[0]!] = rest[1]!;
    else if (kind === "absent") facts.absent.push(value);
    else if (kind === "version") facts.version = value;
    else if (kind === "gitfs") facts.gitfs = value;
    else if (kind === "gitfile") facts.gitfile = value;
    else if (kind === "pathenv") facts.pathEnv = value;
    else if (kind === "scope") facts.scope = value;
    else if (kind === "osid") facts.osid = value;
    else if (kind === "selfs") facts.selfs = value;
    else if (kind === "selino") facts.selino = value;
    else if (kind === "selstat") facts.selstat = value;
    else if (kind === "noexpand") facts.noexpand = value;
    else if (kind === "verbatim") facts.verbatim = value;
  }
  return facts;
}

// ---- The `fileFacts` Perl probe (gaps.md W3) ----

// The Perl texts start with the shared `perlHead` lines, as `texts` in `src-tauri/src/wsl.rs` joins them.
export const perlText = (name: "fileFacts" | "wslFiles" | "template" | "rebasePlan"): string => [...wslProcess.perlHead, ...wslProcess[name]].join("\n");
export const FACTS_TEXT: string = perlText("fileFacts");
export const IDENTITY_TEXT: string = wslProcess.identity.join("\n");

// One request entry: the root index (0 worktree root, 1 Git directory, 2 common directory) and the components.
export type FactEntry = { root: 0 | 1 | 2; path: string[] };

// Stdin of the probe: each entry as its root index, its component count, and its components, each ended by NUL.
export function factsInput(entries: readonly FactEntry[]): Uint8Array {
  const tokens = entries.flatMap((e) => [String(e.root), String(e.path.length), ...e.path]);
  return new TextEncoder().encode(tokens.map((t) => `${t}\0`).join(""));
}

// Feature 008 contract Δ6: the `detail` and `stream` reads of `src-tauri/src/wsl.rs` `file_facts_command`, which change the record grammar.
export interface FactRead {
  detail?: boolean;
  stream?: boolean;
}
// The `detail` tokens of a file: the whole `st_mode`, `st_uid`, `st_gid`, `st_nlink`, the `xattr` flag, and the `own` flag (`st_uid == $>`).
export interface FactDetail {
  mode: bigint;
  uid: bigint;
  gid: bigint;
  links: bigint;
  xattr: boolean;
  own: boolean;
}

export type FactRecord =
  | { kind: "absent" }
  | { kind: "other" }
  | { kind: "directory"; executable: boolean }
  | { kind: "link"; component: number; target: Uint8Array }
  | { kind: "file"; size: bigint; mtime: bigint; ownerExecute: boolean; executable: boolean; detail?: FactDetail; content: "none" | "file-bytes" | "total-bytes" | "sha256" | Uint8Array; sha256?: string }
  | { kind: "error"; component: number; code: string };

// The record grammar: NUL-ended ASCII tokens, and `N` raw bytes after a length token. Each read gives null when the output breaks it.
class Records {
  at = 0;
  constructor(readonly bytes: Uint8Array) {}
  get done(): boolean {
    return this.at === this.bytes.length;
  }
  token(): string | null {
    const end = this.bytes.indexOf(0, this.at);
    if (end < 0) return null;
    const text = new TextDecoder("latin1").decode(this.bytes.subarray(this.at, end));
    this.at = end + 1;
    return /^[\x21-\x7e]+$/.test(text) ? text : null;
  }
  number(): bigint | null {
    const text = this.token();
    return text !== null && /^(?:0|-?[1-9][0-9]*)$/.test(text) ? BigInt(text) : null;
  }
  flag(): boolean | null {
    const text = this.token();
    return text === "1" ? true : text === "0" ? false : null;
  }
  raw(length: bigint | null): Uint8Array | null {
    if (length === null || length < 0n || this.at + Number(length) > this.bytes.length) return null;
    const out = this.bytes.slice(this.at, this.at + Number(length));
    this.at += Number(length);
    return out;
  }
}

function factRecord(r: Records, read: FactRead = {}): FactRecord | null {
  const kind = r.token();
  if (kind === "absent" || kind === "other") return { kind };
  if (kind === "directory") {
    const executable = r.flag();
    return executable === null ? null : { kind, executable };
  }
  if (kind === "link") {
    const component = r.number();
    const target = r.raw(r.number());
    return component === null || target === null ? null : { kind, component: Number(component), target };
  }
  if (kind === "file") {
    const [size, mtime, ownerExecute, executable] = [r.number(), r.number(), r.flag(), r.flag()];
    if (size === null || mtime === null || ownerExecute === null || executable === null) return null;
    let detail: FactDetail | undefined;
    if (read.detail) {
      const [mode, uid, gid, links, xattr, own] = [r.number(), r.number(), r.number(), r.number(), r.flag(), r.flag()];
      if (mode === null || uid === null || gid === null || links === null || xattr === null || own === null) return null;
      detail = { mode, uid, gid, links, xattr, own };
    }
    const form = r.token();
    let content: Extract<FactRecord, { kind: "file" }>["content"];
    let sha256: string | undefined;
    if (form === "none" || form === "file-bytes" || form === "total-bytes") content = form;
    else if (form === "data") {
      const data = r.raw(r.number());
      if (data === null) return null;
      content = data;
    } else if (form === "sha256" && read.stream) {
      const hex = r.token();
      if (hex === null || !/^[0-9a-f]{64}$/.test(hex)) return null;
      content = form;
      sha256 = hex;
    } else return null;
    return { kind, size, mtime, ownerExecute, executable, ...(detail ? { detail } : {}), content, ...(sha256 === undefined ? {} : { sha256 }) };
  }
  if (kind === "error") {
    const component = r.number();
    const code = r.token();
    return component === null || code === null ? null : { kind, component: Number(component), code };
  }
  return null;
}

export function parseFactRecords(bytes: Uint8Array, read: FactRead = {}): FactRecord[] | null {
  const r = new Records(bytes);
  const records: FactRecord[] = [];
  while (!r.done) {
    const record = factRecord(r, read);
    if (record === null) return null;
    records.push(record);
  }
  return records;
}

// A `fileFacts` output with `index` (contract §6 "Index digest in a read"): `count` fact records, then the index record.
export function parseIndexedFacts(bytes: Uint8Array, count: number, shared: boolean, read: FactRead = {}): { records: FactRecord[]; index: WslIndexResult } | null {
  const r = new Records(bytes);
  const records: FactRecord[] = [];
  for (let i = 0; i < count; i++) {
    const record = factRecord(r, read);
    if (record === null) return null;
    records.push(record);
  }
  const index = indexRecord(r, r.token(), shared);
  return index !== null && r.done ? { records, index } : null;
}

// ---- The `wslFiles` Perl text (contract §6 "WSL file work"). `src-tauri/src/wsl.rs` parses the same records. ----

export const WSL_FILES_TEXT: string = perlText("wslFiles");
const ROOTS = ["worktreeRoot", "gitDirectory", "commonDirectory"] as const;
const LINK_BYTES = 4_095;
// Mirrors `WSL_FILES_OUTPUT_BYTES` of `src-tauri/src/wsl.rs`: 64 link texts and their record tokens.
const WSL_FILES_OUTPUT_BYTES = 64 * (LINK_BYTES + 256);
const POSIX_CODES = ["access-denied", "io-error", "other-error"] as const;
type PosixCode = (typeof POSIX_CODES)[number];
const HEX = /^[0-9a-f]{64}$/;
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const U64 = /^(?:0|[1-9][0-9]{0,19})$/;

// Stdin of the text: the bound in bytes, then the entries and the mode fields, each ended by NUL.
export function wslFilesInput(request: WslFilesCall): Uint8Array {
  if (request.mode === "template") return new Uint8Array();
  if (request.mode === "rebasePlanRemove") return new TextEncoder().encode(`${request.planId}\0`);
  if (request.mode === "rebasePlan") {
    // `editor.sh` comes from the shell. Each file is its name, its size, and its raw bytes.
    const program = new TextEncoder().encode(`${rebaseEditor.program.join("\n")}\n`);
    const files = [{ name: "editor.sh", data: program }, ...request.files.map((f) => ({ name: f.name, data: Uint8Array.fromBase64(f.bytes) }))];
    return Buffer.concat([Buffer.from(`${request.planId}\0${files.length}\0`), ...files.flatMap((f) => [Buffer.from(`${f.name}\0${f.data.length}\0`), f.data])]);
  }
  const entry = (e: { root: (typeof ROOTS)[number]; path: readonly string[] }) => [String(ROOTS.indexOf(e.root)), String(e.path.length), ...e.path];
  // Mode `tool` reads no file bytes. The shell sends the compared bound, and the text ignores it.
  const tokens = [String(WSL_FILE_BOUNDS[request.mode === "tool" ? "COMPARED_RAW_VERSION_BYTES" : request.bound])];
  if (request.mode === "tool") tokens.push(request.name);
  if (request.mode === "digest") tokens.push(...request.files.flatMap(entry));
  if (request.mode === "indexDigest" && request.sharedIndex !== undefined) tokens.push(request.sharedIndex);
  if (request.mode === "hashObject") tokens.push(...entry(request.files[0]!));
  if (request.mode === "catFile") tokens.push(...entry(request.files[0]!), request.oid, String(request.size));
  if (request.mode === "lock") tokens.push(request.token);
  if (request.mode === "candidate") tokens.push(request.candidate);
  if (request.mode === "publish") tokens.push(request.candidate, request.lock.device, request.lock.inode, request.token, request.expected);
  // The token-only lock form sends an empty device and inode.
  if (request.mode === "remove" && request.token !== undefined) tokens.push("index.lock", request.lock?.device ?? "", request.lock?.inode ?? "", request.token);
  if (request.mode === "remove" && request.token === undefined) tokens.push(request.candidate ?? "", request.expected ?? "");
  return new TextEncoder().encode(tokens.map((t) => `${t}\0`).join(""));
}

const count = (n: bigint | null) => (n !== null && n >= 0n && n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null);
const matching = (text: string | null, pattern: RegExp) => (text !== null && pattern.test(text) ? text : null);
const u64 = (text: string | null) => (text !== null && U64.test(text) && BigInt(text) <= 0xffff_ffff_ffff_ffffn ? text : null);
const code = (text: string | null): PosixCode | null => (POSIX_CODES.includes(text as PosixCode) ? (text as PosixCode) : null);
const sha256Of = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

function errorRecord(r: Records, components: number): { kind: "error"; component: number; code: PosixCode } | null {
  const component = count(r.number());
  const found = code(r.token());
  return component !== null && component <= components && found !== null ? { kind: "error", component, code: found } : null;
}

function exitForm(r: Records): { exitCode: number } | { signal: number } | null {
  const form = r.token();
  const n = count(r.number());
  if (n === null) return null;
  if (form === "exit" && n <= 255) return { exitCode: n };
  return form === "signal" && n >= 1 && n <= 127 ? { signal: n } : null;
}

function indexPart(r: Records): WslIndexPart | null {
  const kind = r.token();
  if (kind === "absent" || kind === "bound") return { kind };
  if (kind === "digest") {
    const n = count(r.number());
    const sha256 = matching(r.token(), HEX);
    return n === null || sha256 === null ? null : { kind, size: n, sha256 };
  }
  const found = kind === "error" ? code(r.token()) : null;
  return found === null ? null : { kind: "error", code: found };
}

function indexRecord(r: Records, kind: string | null, shared: boolean): WslIndexResult | null {
  if (kind === "error") return errorRecord(r, 0);
  if (kind !== "index") return null;
  const index = indexPart(r);
  if (index === null) return null;
  if (!shared) return { kind, index };
  const sharedIndex = indexPart(r);
  return sharedIndex === null ? null : { kind, index, sharedIndex };
}

// One result of a walked entry: a fact kind, or a file with its digest or the bound name.
function entryRecord(r: Records, kind: string | null, components: number, bound: string): WslFileResult | null {
  if (kind === "absent" || kind === "other" || kind === "directory") return { kind };
  if (kind === "error") return errorRecord(r, components);
  if (kind === "link") {
    const component = count(r.number());
    const length = count(r.number());
    if (component === null || component < 1 || component > components || length === null || length < 1 || length > LINK_BYTES) return null;
    const target = r.raw(BigInt(length));
    if (target === null) return null;
    return component === components ? { kind, component, targetBytes: target.toBase64(), sha256: sha256Of(target) } : { kind, component };
  }
  if (kind !== "file") return null;
  const n = count(r.number());
  const changed = r.flag();
  const form = r.token();
  if (n === null || changed === null) return null;
  if (form === "bound") return { kind, size: n, changed, bound: bound as "COMPARED_RAW_VERSION_BYTES" | "WHOLE_FILE_STAGE_INPUT_BYTES" };
  const sha256 = form === "sha256" ? matching(r.token(), HEX) : null;
  return sha256 === null ? null : { kind, size: n, changed, sha256 };
}

function modeRecord(r: Records, request: WslFilesCall, i: number): WslFileResult | null {
  const kind = r.token();
  switch (request.mode) {
    case "digest":
      return entryRecord(r, kind, request.files[i]!.path.length, request.bound);
    case "hashObject": {
      if (kind !== "object") {
        const result = entryRecord(r, kind, request.files[0]!.path.length, request.bound);
        return result?.kind === "file" && !("bound" in result) ? null : result;
      }
      const n = count(r.number());
      const sha256 = matching(r.token(), HEX);
      const oid = r.token();
      const [gitExit, hashExit] = [exitForm(r), exitForm(r)];
      if (n === null || sha256 === null || gitExit === null || hashExit === null || oid === null || (oid !== "none" && !OID.test(oid))) return null;
      return { kind, size: n, sha256, ...(oid === "none" ? {} : { oid }), gitExit, hashExit };
    }
    case "catFile": {
      if (kind === "error") return errorRecord(r, 0);
      const n = count(r.number());
      const sha256 = matching(r.token(), HEX);
      const over = r.flag();
      const [gitExit, hashExit] = [exitForm(r), exitForm(r)];
      return kind === "blob" && n !== null && sha256 !== null && over !== null && gitExit !== null && hashExit !== null ? { kind, size: n, sha256, over, gitExit, hashExit } : null;
    }
    case "indexDigest":
      return indexRecord(r, kind, request.sharedIndex !== undefined);
    case "lock": {
      if (kind === "locked") return { kind };
      if (kind === "error") return errorRecord(r, 0);
      const [device, inode] = [u64(r.token()), u64(r.token())];
      return kind === "lock" && device !== null && inode !== null ? { kind, device, inode } : null;
    }
    case "candidate": {
      if (kind === "absent" || kind === "bound") return { kind };
      if (kind === "error") return errorRecord(r, 0);
      const copy = () => {
        const [n, sha256, mtime] = [count(r.number()), matching(r.token(), HEX), r.number()];
        return n === null || sha256 === null || mtime === null || BigInt.asIntN(64, mtime) !== mtime ? null : { size: n, sha256, mtime: String(mtime) };
      };
      const [index, candidate] = [copy(), copy()];
      return kind === "candidate" && index !== null && candidate !== null ? { kind, index, candidate } : null;
    }
    case "remove":
      if (kind === "removed" || kind === "notOwned") return { kind };
      return kind === "error" ? errorRecord(r, 0) : null;
    case "publish": {
      if (kind === "mismatch" || kind === "notOwned") return { kind };
      if (kind === "error") return errorRecord(r, 0);
      const [n, sha256] = [count(r.number()), matching(r.token(), HEX)];
      return kind === "published" && n !== null && sha256 !== null ? { kind, size: n, sha256 } : null;
    }
    case "tool": {
      if (kind === "error") return errorRecord(r, 0);
      const regular = r.flag();
      return kind === "toolFile" && regular !== null ? { kind, regular } : null;
    }
    case "template": {
      if (kind === "absent") return { kind };
      if (kind === "error") return errorRecord(r, 0);
      const length = count(r.number());
      const path = kind === "template" && length !== null && length >= 1 ? r.raw(BigInt(length)) : null;
      const state = r.token();
      if (path === null || !isUtf8(path)) return null;
      const result = { kind: "template" as const, path: Buffer.from(path).toString("utf8") };
      if (state === "missing" || state === "not-file" || state === "too-large" || code(state) !== null) return { ...result, refused: state as "missing" | "not-file" | "too-large" | PosixCode };
      const size = state === "data" ? count(r.number()) : null;
      const data = size !== null && size <= COMMIT_MESSAGE_BYTES ? r.raw(BigInt(size)) : null;
      return data === null ? null : { ...result, bytes: data.toBase64() };
    }
    case "rebasePlan": {
      if (kind === "error") return errorRecord(r, 0);
      const length = count(r.number());
      const folder = kind === "written" && length !== null && length >= 1 && length <= LINK_BYTES ? r.raw(BigInt(length)) : null;
      return folder === null || !isUtf8(folder) ? null : { kind: "written", folder: Buffer.from(folder).toString("utf8") };
    }
    case "rebasePlanRemove":
      return kind === "removed" || kind === "absent" ? { kind } : kind === "error" ? errorRecord(r, 0) : null;
  }
}

// Mirrors `src-tauri/src/wsl.rs` `wsl_files_reply`: one result per entry, or one result for a mode without entries.
// An exit status other than 0, or output that breaks the record form, gives each result `error` 0 `other-error`.
export function wslFilesResults(exitCode: number | null, bytes: Uint8Array, request: WslFilesCall): WslFileResult[] {
  const results: WslFileResult[] = [];
  const entries = request.mode === "digest" ? request.files.length : 1;
  const failed = Array.from({ length: entries }, (): WslFileResult => ({ kind: "error", component: 0, code: "other-error" }));
  if (exitCode !== 0 || bytes.length > WSL_FILES_OUTPUT_BYTES) return failed;
  const r = new Records(bytes);
  for (let i = 0; i < entries; i++) {
    const result = modeRecord(r, request, i);
    if (result === null) return failed;
    results.push(result);
  }
  return r.done ? results : failed;
}

// Contract §11: Ubuntu means `ID=ubuntu`. os-release(5): the value can also stand in double or single quotes.
export const isUbuntu = (facts: ProbeFacts): boolean => ["ubuntu", '"ubuntu"', "'ubuntu'"].includes(facts.osid ?? "");

export interface RegistryKey {
  guid: string;
  name: string;
  version: number;
}

// `reg.exe` prints value names and types untranslated. The shell reads the same key through the registry API (T211).
export function registryKeys(): RegistryKey[] {
  const proc = Bun.spawnSync(["reg.exe", "query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss", "/s"], { stdout: "pipe", stderr: "pipe" });
  if (proc.exitCode !== 0) return [];
  const keys: RegistryKey[] = [];
  let current: Partial<RegistryKey> | null = null;
  for (const line of proc.stdout.toString().split(/\r?\n/)) {
    // Registry key names ignore letter case, so the GUID form folds `A` to `F` (gaps.md W2).
    const guid = /\\Lxss\\(\{[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\})$/.exec(line)?.[1];
    if (guid) {
      current = { guid: guid.toLowerCase() };
      keys.push(current as RegistryKey);
      continue;
    }
    // A subkey of another name form is no distro key.
    if (/^HKEY_CURRENT_USER\\.*\\Lxss\\/.test(line)) current = null;
    const value = /^\s+(DistributionName|Version)\s+REG_(?:SZ|DWORD)\s+(.*)$/.exec(line);
    if (current && value) {
      if (value[1] === "DistributionName") current.name = value[2];
      else current.version = Number.parseInt(value[2]!, 16);
    }
  }
  return keys.filter((k) => typeof k.name === "string" && typeof k.version === "number");
}

export function listDistros(running: boolean): string[] | null {
  const result = wslExec(running ? ["--list", "--running", "--quiet"] : ["--list", "--quiet"]);
  if (result.exitCode !== 0) return null;
  return result.stdout.split(/\r?\n/).filter((name) => name !== "");
}

export interface WslHost {
  distro: string;
  guid: string;
  home: string;
  probe: ProbeFacts;
  gitVersion: string | null;
  // The owned folder name of this test process. `useWslFolder` creates it before the first test of a file.
  folder: string;
}

export type WslCapability = "wsl" | "wsl2-distro" | "systemd-user-manager" | "setsid" | "distro-git-2.55" | "distro-git-below-2.55" | "wsl-fixture-fs-id" | "two-test-distros" | "ubuntu-distro" | "perl" | "non-root-user" | "distro-root" | "supplementary-group" | "user-xattr" | "foreign-group" | "acl-tools";

function gitAtLeastFloor(version: string | null): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? "");
  if (!m) return false;
  const parts = m.slice(1, 4).map(Number);
  for (let i = 0; i < 3; i++) if (parts[i] !== WSL_MINIMUM_GIT[i]) return parts[i]! > WSL_MINIMUM_GIT[i]!;
  return true;
}

// The default distro, or "" without one. Without `--distribution`, wsl.exe runs the default distro.
let defaultName: string | undefined;
function defaultDistro(): string {
  if (defaultName === undefined) {
    const named = existsSync(WSL_EXE) ? wslExec(["--exec", "/usr/bin/printenv", "WSL_DISTRO_NAME"], { timeoutMs: START_TIMEOUT_MS }) : null;
    defaultName = named?.exitCode === 0 ? named.stdout.trim() : "";
  }
  return defaultName;
}

function detect(): WslHost | { missing: WslCapability } {
  if (process.platform !== "win32" || !existsSync(WSL_EXE)) return { missing: "wsl" };
  const listed = listDistros(false);
  if (listed === null) return { missing: "wsl" };
  const distro = process.env.ARBARETO_WSL_DISTRO || defaultDistro();
  const key = registryKeys().find((k) => k.name === distro);
  if (!distro || !listed.includes(distro) || !key || key.version !== 2) return { missing: "wsl2-distro" };
  const probe = wslExec(["--distribution", distro, "--cd", "/", "--exec", "/bin/sh", "-c", PROBE_TEXT, "sh"], { timeoutMs: START_TIMEOUT_MS });
  if (probe.exitCode !== 0) return { missing: "wsl2-distro" };
  const facts = parseProbe(probe.stdout);
  const home = inDistro(distro, ["/usr/bin/printenv", "HOME"]).trim();
  const host: WslHost = {
    distro,
    guid: key.guid,
    home,
    probe: facts,
    gitVersion: /^git version (\S+)$/.exec(facts.version ?? "")?.[1] ?? null,
    folder: `${home}/arbareto-fixtures-${crypto.randomUUID()}`,
  };
  console.log(`WSL ${distro} ${key.guid} home=${home} git=${facts.paths.git ?? "absent"} ${facts.version ?? ""} scope=${facts.scope ?? "absent"} noexpand=${facts.noexpand ?? "absent"} verbatim=${facts.verbatim ?? "absent"}`);
  return host;
}

// Detection starts the distro, so it runs only when a WSL test file asks for it.
let detection: WslHost | { missing: WslCapability } | undefined;
function detected(): WslHost | { missing: WslCapability } {
  detection ??= detect();
  return detection;
}

export function wslHost(): WslHost | null {
  const found = detected();
  return "missing" in found ? null : found;
}

// The capability that a case lacks, or null. Every case needs WSL and a WSL2 distro.
export function missingCapability(needs: readonly WslCapability[] = []): WslCapability | null {
  const host = detected();
  if ("missing" in host) return host.missing;
  for (const need of needs) {
    if (need === "systemd-user-manager" && host.probe.scope !== "0") return need;
    if (need === "setsid" && !host.probe.paths.setsid) return need;
    if (need === "perl" && !host.probe.paths.perl) return need;
    if (need === "distro-git-2.55" && !gitAtLeastFloor(host.gitVersion)) return need;
    // The F24 floor case needs a distro Git below the floor (test harness rules).
    if (need === "distro-git-below-2.55" && (host.gitVersion === null || gitAtLeastFloor(host.gitVersion))) return need;
    if (need === "wsl-fixture-fs-id" && fixtureFileSystem() !== "ef53") return need;
    if (need === "two-test-distros" && orderDistros() === null) return need;
    if (need === "ubuntu-distro" && !isUbuntu(host.probe)) return need;
    // Root passes every permission check, so a mode-000 folder gives no `EACCES`.
    if (need === "non-root-user" && userId(host) === "0") return need;
    // Fixture files of another user or group need a root start of the distro.
    if (need === "distro-root" && rootId(host) !== "0") return need;
    if (need === "supplementary-group" && secondGroup(host) === null) return need;
    if (need === "user-xattr" && !userXattr(host)) return need;
    if (need === "foreign-group" && foreignGroup(host) === null) return need;
    if (need === "acl-tools" && !aclTools(host)) return need;
  }
  return null;
}

// Declares one WSL case. A missing capability declares a skipped case whose name ends with that capability.
export function wslTest(name: string, needs: readonly WslCapability[], body: (host: WslHost) => Promise<void> | void, timeoutMs?: number): void {
  const missing = missingCapability(needs);
  if (missing !== null) {
    console.log(`SKIP ${missing}: ${name}`);
    test.skip(`${name} (SKIP: ${missing})`, () => {});
    return;
  }
  test(name, () => withCaseFacts(() => body(detected() as WslHost)), timeoutMs);
}

// ---- Owned fixture folder ----

export function assertOwned(host: Pick<WslHost, "home">, linuxPath: string): void {
  const prefix = `${host.home}/`;
  if (!linuxPath.startsWith(prefix) || !OWNED.test(linuxPath.slice(prefix.length))) throw new Error(`not an owned WSL fixture folder: ${linuxPath}`);
}

// Research R13 P7: only type ef53 gives a stable file-system ID, so the app refuses other folders (contract §11).
export function fileSystemType(host: Pick<WslHost, "distro">, linuxPath: string): string {
  return inDistro(host.distro, ["/usr/bin/stat", "--file-system", "--format=%t", "--", linuxPath]).trim();
}

export function createOwnedFolder(host: Pick<WslHost, "distro" | "home" | "folder">, linuxPath = host.folder): void {
  assertOwned(host, linuxPath);
  // `mkdir` without `-p` fails when the name exists.
  inDistro(host.distro, ["/usr/bin/mkdir", "--", linuxPath]);
  console.log(`WSL_FIXTURE_ROOT ${host.distro} ${linuxPath}`);
}

export function removeOwnedFolder(host: Pick<WslHost, "distro" | "home" | "folder">, linuxPath = host.folder): void {
  assertOwned(host, linuxPath);
  inDistro(host.distro, ["/usr/bin/rm", "-rf", "--one-file-system", "--", linuxPath]);
  const left = wslExec(["--distribution", host.distro, "--cd", "/", "--exec", "/usr/bin/test", "-e", linuxPath]);
  console.log(`WSL_FIXTURE_ROOT_REMOVED ${host.distro} ${linuxPath} exists=${left.exitCode === 0}`);
}

// The type check of the folder itself, before any fixture exists. Each file creates the folder again.
let fixtureType: string | null | undefined;
// The `id -u` decimal user ID of the default distro user.
let uid: string | undefined;
function userId(host: Pick<WslHost, "distro">): string {
  uid ??= inDistro(host.distro, ["/usr/bin/id", "-u"]).trim();
  return uid;
}
// The `id -u` output of `wsl.exe --user root`, or "" when that start fails.
let rootUid: string | undefined;
function rootId(host: Pick<WslHost, "distro">): string {
  if (rootUid === undefined) {
    const r = wslExec(["--distribution", host.distro, "--user", "root", "--cd", "/", "--exec", "/usr/bin/id", "-u"], { timeoutMs: START_TIMEOUT_MS });
    rootUid = r.exitCode === 0 ? r.stdout.trim() : "";
  }
  return rootUid;
}

// The first `id -G` group of the default distro user that is not its `id -g` group, or null.
let second: number | null | undefined;
export function secondGroup(host: Pick<WslHost, "distro">): number | null {
  if (second === undefined) {
    const groups = inDistro(host.distro, ["/usr/bin/id", "-G"]).trim();
    const own = inDistro(host.distro, ["/usr/bin/id", "-g"]).trim();
    if (!/^\d+( \d+)*$/.test(groups) || !/^\d+$/.test(own)) throw new Error(`id output refused: ${JSON.stringify([groups, own])}`);
    second = groups.split(" ").map(Number).find((g) => g !== Number(own)) ?? null;
  }
  return second;
}

// Probe L5 of `revert-facts.test.ts`: the first of the groups 0 and 65534 that is no `id -G` group of the default distro user, or null.
let foreign: number | null | undefined;
export function foreignGroup(host: Pick<WslHost, "distro">): number | null {
  if (foreign === undefined) {
    const groups = inDistro(host.distro, ["/usr/bin/id", "-G"]).trim();
    if (!/^\d+( \d+)*$/.test(groups)) throw new Error(`id output refused: ${JSON.stringify(groups)}`);
    const mine = groups.split(" ").map(Number);
    foreign = [0, 65534].find((g) => !mine.includes(g)) ?? null;
  }
  return foreign;
}

// Probe L6 of `revert-facts.test.ts`: `-x /usr/bin/setfacl` for the default distro user. test(1) exits 0 for true and 1 for false; any other exit throws.
let setfacl: boolean | undefined;
function aclTools(host: Pick<WslHost, "distro">): boolean {
  if (setfacl === undefined) {
    const r = wslExec(["--distribution", host.distro, "--cd", "/", "--exec", "/usr/bin/test", "-x", "/usr/bin/setfacl"], { timeoutMs: START_TIMEOUT_MS });
    if (r.exitCode !== 0 && r.exitCode !== 1) throw new Error(`test -x probe exited ${r.exitCode}: ${r.stderr}`);
    setfacl = r.exitCode === 0;
  }
  return setfacl;
}

// `SYS_setxattr` from `syscall.ph` sets `user.test`, as probe L6 does (research.md R15). The text exits 1 when the call fails.
export const SET_USER_TEST = 'require "syscall.ph"; my ($path, $name, $value) = (@ARGV, "user.test", "v"); syscall(main::SYS_setxattr(), $path, $name, $value, 1, 0) == 0 or exit 1';
// True when `SET_USER_TEST` succeeds on a file in the owned folder. Any exit other than 0 or 1 throws.
let xattrSet: boolean | undefined;
function userXattr(host: WslHost): boolean {
  if (xattrSet !== undefined) return xattrSet;
  if (!host.probe.paths.perl) return (xattrSet = false);
  createOwnedFolder(host);
  try {
    const file = `${host.folder}/xattr-probe`;
    inDistro(host.distro, ["/usr/bin/touch", "--", file]);
    const r = wslExec(["--distribution", host.distro, "--cd", "/", "--exec", host.probe.paths.perl, "-e", SET_USER_TEST, "--", file]);
    if (r.exitCode !== 0 && r.exitCode !== 1) throw new Error(`setxattr probe exited ${r.exitCode}: ${r.stderr}`);
    xattrSet = r.exitCode === 0;
  } finally {
    removeOwnedFolder(host);
  }
  return xattrSet;
}

function fixtureFileSystem(): string | null {
  if (fixtureType !== undefined) return fixtureType;
  const host = wslHost();
  if (host === null) return (fixtureType = null);
  createOwnedFolder(host);
  try {
    fixtureType = fileSystemType(host, host.folder);
  } finally {
    removeOwnedFolder(host);
  }
  return fixtureType;
}

// Each test file owns the folder from its first test to its last, as `useFixtureRoot` does on Windows.
export function useWslFolder(): void {
  const host = wslHost();
  if (host === null || fixtureFileSystem() !== "ef53") return;
  // The first wsl.exe call can start the stopped WSL VM, so it gets START_TIMEOUT_MS. Two calls of CALL_TIMEOUT_MS follow.
  beforeAll(
    () => {
      // A cleanup hook that timed out leaves its folder. The list names such folders and deletes nothing.
      for (const name of inDistro(host.distro, ["/usr/bin/find", host.home, "-mindepth", "1", "-maxdepth", "1", "-type", "d", "-name", "arbareto-fixtures-*", "-printf", "%f\\n"], { timeoutMs: START_TIMEOUT_MS }).split("\n").filter((n) => n !== "")) console.log(`WSL_STALE_FIXTURE ${name}`);
      createOwnedFolder(host);
      if (fileSystemType(host, host.folder) !== "ef53") throw new Error("the folder type changed");
    },
    { timeout: START_TIMEOUT_MS + 2 * CALL_TIMEOUT_MS + 10_000 },
  );
  // The removal makes two wsl.exe calls of up to CALL_TIMEOUT_MS each. The 5-second default hook timeout leaves the folder.
  afterAll(
    () => {
      removeOwnedFolder(host);
    },
    { timeout: 2 * CALL_TIMEOUT_MS + 10_000 },
  );
}

export function folderInode(host: Pick<WslHost, "distro">, linuxPath: string): string {
  return inDistro(host.distro, ["/usr/bin/stat", "--format=%i", "--", linuxPath]).trim();
}

// The restart check of the test harness rules. A missing folder or another inode stops the step with `fixture-lost`.
export function checkFolderInode(host: WslHost, linuxPath: string, inode: string): void {
  const result = wslExec(["--distribution", host.distro, "--cd", "/", "--exec", "/usr/bin/stat", "--format=%i", "--", linuxPath], { timeoutMs: START_TIMEOUT_MS });
  if (result.exitCode !== 0 || result.stdout.trim() !== inode) throw new FixtureLost(linuxPath);
}

// ---- Paths ----

export function uncPath(host: Pick<WslHost, "distro">, linuxPath: string, prefix = "wsl.localhost", distro = host.distro): string {
  const segments = linuxPath.split("/").filter((s) => s !== "");
  return [`\\\\${prefix}\\${distro}`, ...segments].join("\\");
}

// ---- Scopes and processes ----

// The operation IDs of the scopes that the T316 double of this process started. `tests/git/bun-runner.ts` names each unit `arbareto-<operation ID>-<n>.scope`.
// Other test processes share the distro user manager, so only these units belong to this process.
export const OWN_SCOPE_OPERATIONS = new Set<string>();
const OWN_UNIT = /^arbareto-(.+)-\d+\.scope$/;

export function listScopes(host: WslHost): string[] {
  const out = inDistro(host.distro, [host.probe.paths.systemctl ?? "/usr/bin/systemctl", "--user", "list-units", "--all", "--no-legend", "--plain", "arbareto-*"]);
  const units = out.split("\n").filter((l) => l.trim() !== "").map((l) => l.trim().split(/\s+/)[0]!);
  return units.filter((u) => OWN_SCOPE_OPERATIONS.has(u.match(OWN_UNIT)?.[1] ?? ""));
}

export function pgrep(host: WslHost, pattern: string): string[] {
  const out = inDistro(host.distro, ["/usr/bin/pgrep", "-a", "-f", "--", pattern], { allowExit: [0, 1] });
  return out.split("\n").filter((l) => l.trim() !== "");
}

// ---- T252 start order ----

// The two dedicated distros are never the reference distro or the default distro. `wsl.exe` ignores letter case in a distro name.
export function orderDistros(): [string, string] | null {
  const names = (process.env.ARBARETO_WSL_ORDER_DISTROS ?? "").split(",").map((n) => n.trim()).filter((n) => n !== "");
  if (names.length !== 2 || names[0]!.toLowerCase() === names[1]!.toLowerCase()) return null;
  const reserved = [wslHost()?.distro, process.env.ARBARETO_WSL_DISTRO, defaultDistro()].filter((n) => n).map((n) => n!.toLowerCase());
  if (names.some((n) => reserved.includes(n.toLowerCase()))) return null;
  const listed = listDistros(false) ?? [];
  return names.every((n) => listed.includes(n)) ? [names[0]!, names[1]!] : null;
}

// Only for the two distros that `ARBARETO_WSL_ORDER_DISTROS` names (test harness rules).
export function terminateOrderDistro(distro: string): void {
  const named = orderDistros();
  if (named === null || !named.includes(distro)) throw new Error(`not a dedicated order distro: ${distro}`);
  const result = wslExec(["--terminate", distro]);
  if (result.exitCode !== 0) throw new Error(`--terminate ${distro} exited ${result.exitCode}: ${result.stdout}`);
}
