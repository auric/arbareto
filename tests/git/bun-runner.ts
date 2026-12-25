// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// A test double of the shell end of `src/git-service/git-runner.ts`. It runs real Git through `Bun.spawn` argument arrays.
// It does not reproduce the shell console flags or Jobs. T024 and T027 cover them.
// T206 adds the contract §11 WSL process requests. T212 takes their types from the zod frames of `src/contracts/channel.ts`.

import { chmodSync, chownSync, closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, opendirSync, readdirSync, readFileSync, readSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Subprocess } from "bun";
import policyFile from "../../src/contracts/git-environment.json";
import wslProcess from "../../src/contracts/wsl-process.json";
import rebaseEditor from "../../src/contracts/rebase-editor.json";
import { decodeStrictJson, isObject } from "../../src/contracts/strict-json";
import { GIT_PROCESS_DEADLINE_MS, IGNORE_TARGET_BYTES, NATIVE_CHUNK_BYTES, WINDOWS_COMMAND_LINE_UNITS } from "../../src/contracts/limits";
import { NATIVE } from "../../src/contracts/native-path";
import { isIdentifier } from "../../src/contracts/operations";
import type { IdentityReply as IdentityReplyFrame, RegisterWslCall, WslDistrosResult, WslSavedGit as WslSavedGitFrame } from "../../src/contracts/channel";
import {
  checkCall,
  checkContext,
  checkFileFacts,
  checkIdentityPaths,
  checkPageant,
  checkRegister,
  checkRelease,
  checkResolveGit,
  checkStarted,
  checkSyncRequest,
  checkTrust,
  checkWslFiles,
  commandLineUnits,
  type Collector,
  createDiagnosticCounter,
  type DeleteEntryReply,
  type DeleteFolderReply,
  type DestinationFactsReply,
  type FileDeleteExpected,
  type FileDeleteReply,
  type FileReplaceReply,
  type FileReplaceRequest,
  type TempRemoveReply,
  type TempRemoveRequest,
  type WorkingReplaceReply,
  type WorkingReplaceRequest,
  type ShadowReply,
  type FileFact,
  type FileFactsRequest,
  type IndexedFileFactsRequest,
  type IndexPublishReply,
  type IndexPublishRequest,
  type FileToolsRunner,
  type FileMoveRequest,
  type KeyFilesRequest,
  type FileMoveResult,
  type SaveCloseRequest,
  type OpenFolderReply,
  type OpenTerminalReply,
  type SaveOpenRequest,
  type SaveWriteRequest,
  type ShellOpenRequest,
  type ShellOpenResult,
  isChannelPath,
  RunnerRefusal,
  stopsAtBound,
  type GitCall,
  type GitExit,
  type GitRunner,
  type IdentityReply,
  type MarkerFailure,
  type MutationStarted,
  type PageantReply,
  type ProcessContext,
  type RefusedCode,
  type RegisterReply,
  type SyncRunner,
  type TerminalReply,
  type TrustRecord,
  type TrustRequest,
  type WalkDeadline,
  type WalkStop,
  type WslDistrosCall,
  type WslFileResult,
  type WslFilesCall,
  type WslIndexResult,
  type WorktreeAddFactsReply,
  type WslProbeRun,
  shadowArrayFits,
} from "../../src/git-service/git-runner";
import type { FILE_FACT_ERRORS } from "../../src/contracts/channel";
import { printOrigin } from "../origin";
import {
  FACTS_TEXT,
  factsInput,
  IDENTITY_TEXT,
  listDistros,
  OWN_SCOPE_OPERATIONS,
  parseFactRecords,
  parseIndexedFacts,
  registryKeys,
  WSL_EXE,
  WSL_FILES_TEXT,
  wslExec,
  perlText,
  wslFilesInput,
  wslFilesResults,
  type FactEntry,
  type FactRead,
  type FactRecord,
} from "../wsl/wsl-host";
import type { InboundPipe } from "./win32";

// Feature 005 contract Δ6: the codes of a file that exists but cannot be opened or read.
type FileFactError = (typeof FILE_FACT_ERRORS)[number];
// Feature 008: the seams of a `working` replace. `checked`: after every check, before the write. `written`: the temporary file holds the new bytes.
// `cleared`: the delete disposition is clear, before the rename. `renamed`: after the rename, before the source goes.
export type ReplaceStep = "checked" | "written" | "cleared" | "renamed";
type ReplaceSeam = "stop" | "crash" | "keep-source" | undefined;

// The host module of the double. The generic harness loads it only through this path (tests/git/portable-imports.test.ts).
export const HOST_SCRIPT = join(import.meta.dir, process.platform === "win32" ? "win32.ts" : "linux.ts");
const { closePipe, createInboundPipe, moveFile, ownTree, peekPipe, processCreationTime, publishIndexLock, readFileFacts, readIdentity, readPipe, terminateRecorded } = require(HOST_SCRIPT) as typeof import("./win32");

printOrigin("../../src/contracts/git-environment.json", import.meta.dir);
printOrigin("../../src/contracts/wsl-process.json", import.meta.dir);
printOrigin("../../src/contracts/limits.ts", import.meta.dir);
printOrigin("../../src/contracts/operations.ts", import.meta.dir);
printOrigin("../../src/git-service/git-runner.ts", import.meta.dir);

// The shell polls a silent pipe every 10 ms (src-tauri/src/process_requests.rs `POLL`).
const POLL_MS = 10;
const DISPOSE_WAIT_MS = 10_000;

type Policy = { remove: string[]; removePrefixes: string[]; set: Record<string, string>; indexFileVariable: string | null; planVariable?: string };
const POLICIES: Record<string, Policy> = policyFile.policies;
const REBASE_PROGRAM = `${rebaseEditor.program.join("\n")}\n`;

// The handshake records. A test can put a version 1 record here (feature 004 plan.md O-5).
export interface TrustStore {
  records: TrustRecord[];
}

// Pass one store to a second runner to simulate a new service session.
export const createTrustStore = (): TrustStore => ({ records: [] });

// Feature 023: the state folder of a test in the owned distro folder. Its name proves that a space and a non-ASCII letter work.
export const WSL_STATE_HOME = (folder: string) => `${folder}/home/state ї`;

export interface BunRunnerOptions {
  git: string;
  // An owned directory for the `gitProbe` launch directory, the process records, and the recovery folder.
  directory: string;
  // The service environment. Each policy of `src/contracts/git-environment.json` starts from it.
  environment: Record<string, string>;
  trustStore?: TrustStore;
  // Fixture isolation for WSL processes only: the Linux path `<home>/.gitconfig` of the owned global configuration.
  // The double forwards it, `GIT_CONFIG_NOSYSTEM=1`, and `XDG_CONFIG_HOME=<home>/.config` through `WSLENV`. The product shell forwards nothing (T205).
  // `wsl.exe` sets `HOME` from the distro user and ignores a `HOME` in `WSLENV`, so `XDG_CONFIG_HOME` replaces the default `core.excludesFile` and `core.attributesFile` (git-config(1)).
  // Without it, the WSL `globalConfig`, `worktreeAdd`, `clone`, and `destinationFacts` routes refuse before any process (feature 006 contract Δ11).
  wslGlobalConfig?: string;
  // Test only: the Linux `LOCPATH` of WSL processes, forwarded through `WSLENV` as `wslGlobalConfig` is. The product shell forwards nothing.
  wslLocalePath?: string;
}

// ---- Contract §11 process requests. The shell side is `src-tauri/src/wsl.rs`. ----

const WSL_TEXTS = { wrapper: wslProcess.wrapper.join("\n"), anchor: wslProcess.anchor.join("\n"), probe: wslProcess.probe.join("\n"), matchingProbe: wslProcess.matchingProbe.join("\n"), submoduleWork: wslProcess.submoduleWork.join("\n"), grepProbe: wslProcess.grepProbe.join("\n") };
// Feature 002 contract Δ6, feature 005 contract Δ6: the wrapper mode of each fixed script (`src-tauri/src/wsl.rs`).
const SCRIPT_MODES = { matchingProbe: "search", submoduleWork: "read", grepProbe: "search" } as const;
// Contract §5: a WSL distro start probe has at most 60 seconds.
const WSL_START_CAP_MS = 60_000;
const WSL_PREFIX = /^\\\\(?:wsl\$|wsl\.localhost)\\([^\\/]+)(?:[\\/](.*))?$/i;

export type WslMode = "probe" | "read" | "mutation" | "network" | "search" | "remote" | "integrate" | "mergetool" | "difftool" | "background" | "rebase";

// The approved Linux Git of one distro (data-model §1). The shell takes it from its own parse of the probe output.
export interface WslInstallation {
  distro: string;
  guid: string;
  git: string;
  systemdRun: string;
  systemctl: string;
  setsid: string;
  // Contract §11 "Git per distro": the approved `/usr/bin/sha256sum` target of the `wslFiles` digests.
  sha256sum: string;
  // The probe fact `noexpand 0`. The wrapper then gets `noexp` 1 (contract §11 "Process launch").
  noexpand: boolean;
}

// The native settings record of one approved WSL Git (contract §11 "Git per distro").
export type WslSavedGit = WslSavedGitFrame;

// The facts that the shell parsed from one successful probe of a `repositoryDiscovery` context, with the context identity (gaps.md W1).
// Feature 003 contract Δ6: a clone destination binds its Git facts with a null identity before the clone, and its identity after exit 0.
type WslBound = WslInstallation & { version: string; gitIdentity: string; identity: WslIdentityReply | null };

// A WSL identity reply (contract §11 "Paths and file access"). It holds no device number.
export type WslIdentityReply = Exclude<IdentityReplyFrame, { volumeSerial: string }>;

// A seam result that replaces the real probe. No process starts for it.
export interface WslProbeSeam {
  stdout?: string;
  stderr?: string;
  exitCode?: number | null;
  deadline?: true;
}

// The Linux path of a UNC WSL path, folded as `linux_path` of `src-tauri/src/wsl.rs`. After the prefix, `\` and `/` both separate segments, as in `src/contracts/wsl-route.ts`.
// `reserved`: a segment has a character in U+F000 to U+F0FF, which `linux_path` refuses.
function wslParts(path: string): { distro: string; linux: string; reserved: boolean } | null {
  const m = WSL_PREFIX.exec(path);
  if (!m) return null;
  const segments: string[] = [];
  let reserved = false;
  for (const segment of (m[2] ?? "").split(/[\\/]/)) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") segments.pop();
    else {
      reserved ||= /[\uf000-\uf0ff]/.test(segment);
      segments.push(segment);
    }
  }
  return { distro: m[1]!, linux: `/${segments.join("/")}`, reserved };
}

// Mirrors `git_form` of `src-tauri/src/process_requests.rs`: a Windows Git takes a path without a WSL prefix as it is, and a WSL Git the Linux path
// of a UNC path of its own distro. `wsl::linux_path` compares the distro name without ASCII case. Null: the path has no form for that Git.
export function gitForm(path: string, wsl: Pick<WslInstallation, "distro"> | undefined): string | null {
  const parts = wslParts(path);
  if (wsl === undefined) return parts === null ? path : null;
  const fold = (s: string) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
  return parts !== null && !parts.reserved && fold(parts.distro) === fold(wsl.distro) ? parts.linux : null;
}

// Mirrors `RETAINED_BYTES` of `src-tauri/src/wsl.rs`: the shell parses at most 64 KiB of probe output.
const WSL_PROBE_RETAINED_BYTES = 64 * 1024;
// Feature 013 contract Δ6: `realpath` is pinned but not required. Only the shell Save as check reads it.
const WSL_PROBED = ["git", "systemd-run", "systemctl", "setsid", "stat", "env", "perl", "sha256sum", "realpath"];
const WSL_PROBE_FACTS = ["pathenv", "osid", "version", "gitfs", "gitfile", "scope", "selfs", "selino", "selstat", "noexpand", "verbatim"];
const WSL_FLOOR = [2n, 55n, 0n];
// Contract §11 "Process launch": the wrapper writes this byte to stdout inside a started scope, before the program starts.
const STARTED = 0x53;
const UNBOUND = 0x55;
// Mirrors `src-tauri/src/wsl.rs` `started`: the stdout of a wrapped process after its start byte. Null: the scope did not start.
const started = (bytes: Uint8Array): Uint8Array | null => (bytes[0] === STARTED ? bytes.subarray(1) : null);
// gaps.md W3 and W4: the fixed programs of the identity and `fileFacts` probes.
const WSL_STAT = "/usr/bin/stat";
const WSL_PERL = "/usr/bin/perl";
const MAX_INODE = 0xffff_ffff_ffff_ffffn;
// Feature 005 `src-tauri/src/wsl.rs:1569` and `:1571`: the stdout caps after the start byte of a `delete` or `replace` request and of a `scratch` request.
const WSL_DELETE_OUTPUT_BYTES = 64 * (64 + 64);
const WSL_SCRATCH_OUTPUT_BYTES = 64 * (4_095 + 64);
// `src-tauri/src/wsl.rs:1033` `FACT_ERRORS`: the codes of a WSL file record.
const WSL_FACT_ERRORS: readonly string[] = ["access-denied", "io-error", "other-error"];
// `src-tauri/src/process_requests.rs:70`. `walk_bound` (:2818) adds it to the walk deadline, and it bounds each internal `scratch` run.
const BOOTSTRAP_DEADLINE_MS = 30_000;
// `src-tauri/src/process_requests.rs:1614`: the WSL shadow folder `/tmp/arbareto-preview-<shadow.rs folder_name>`.
const WSL_SHADOW_PREFIX = "arbareto-preview-";

// Mirrors `src-tauri/src/wsl.rs:1091` `Records::token`: NUL-ended tokens, each non-empty and of ASCII graphic bytes only. Null: another form.
function wslTokens(bytes: Uint8Array): string[] | null {
  const tokens: string[] = [];
  for (let at = 0; at < bytes.length; ) {
    const end = bytes.indexOf(0, at);
    if (end < 0 || end === at || bytes.subarray(at, end).some((b) => b < 0x21 || b > 0x7e)) return null;
    tokens.push(Buffer.from(bytes.subarray(at, end)).toString("latin1"));
    at = end + 1;
  }
  return tokens;
}

// One collected `wsl.exe` run. Null: no output, as `Ended.output` `None`.
type WslOut = { exitCode: number | null; bytes: Uint8Array } | null;

// `src-tauri/src/wsl.rs:1645`: exit status 0, the start byte, and at most `cap` bytes after it. The shell collects `cap + 2` bytes (process_requests.rs:1425).
function wslRecords(out: WslOut, cap: number): string[] | null {
  if (out === null || out.exitCode !== 0) return null;
  const body = started(out.bytes.subarray(0, cap + 2));
  return body === null || body.length > cap ? null : wslTokens(body);
}

// Mirrors `src-tauri/src/wsl.rs:1636` `delete_reply` with `:1657` and `:1669`. Any other form leaves the outcome unknown, so the reply is `interrupted`.
function wslDeleteReply(out: WslOut, entries: number, folders: number): FileDeleteReply {
  const tokens = wslRecords(out, WSL_DELETE_OUTPUT_BYTES);
  if (tokens === null) return { result: "interrupted" };
  let at = 0;
  const record = <R extends string>(kinds: readonly R[]): { result: R } | { result: "error"; code: FileFactError } | null => {
    const kind = tokens[at++];
    if (kind !== "error") return kinds.includes(kind as R) ? { result: kind as R } : null;
    const code = tokens[at++];
    return code !== undefined && WSL_FACT_ERRORS.includes(code) ? { result: "error", code: code as FileFactError } : null;
  };
  const e = Array.from({ length: entries }, () => record(["deleted", "stale", "absent", "not-regular"] as const));
  const f = Array.from({ length: folders }, () => record(["removed", "kept", "absent", "not-regular"] as const));
  if (e.includes(null) || f.includes(null) || at !== tokens.length) return { result: "interrupted" };
  return { entries: e as DeleteEntryReply[], folders: f as DeleteFolderReply[] };
}

// Mirrors `src-tauri/src/wsl.rs:1718` `replace_reply`.
function wslReplaceReply(out: WslOut): FileReplaceReply {
  const t = wslRecords(out, WSL_DELETE_OUTPUT_BYTES);
  if (t?.length === 1 && (t[0] === "replaced" || t[0] === "stale")) return { result: t[0] };
  if (t?.length === 1 && t[0] === "refused") return { result: "refused", reason: "not-regular" };
  if (t?.length === 2 && t[0] === "error" && WSL_FACT_ERRORS.includes(t[1]!)) return { result: "error", code: t[1] as FileFactError };
  return { result: "interrupted" };
}

// Mirrors `src-tauri/src/wsl.rs` `working_reply`: the result, the reason or code, the count of the created folders, and for `replaced` the source state.
// The created folders are the first ones of `folders`. Another form gives `interrupted`, because the process can rename before it ends.
const WORKING_REFUSALS: readonly string[] = ["not-regular", "hard-link", "owner", "xattr"];
const decimal = (text: string | undefined) => (text !== undefined && /^(0|[1-9][0-9]*)$/.test(text) ? Number(text) : null);
function wslWorkingReply(out: WslOut, folders: readonly string[]): WorkingReplaceReply | "invalid" {
  const t = wslRecords(out, WSL_DELETE_OUTPUT_BYTES);
  const interrupted = { result: "interrupted" } as const;
  if (t === null || t.length < 2) return interrupted;
  const [kind, ...rest] = t;
  const coded = kind === "refused" || kind === "error";
  const made = decimal(rest[coded ? 1 : 0]);
  if (made === null || made > folders.length) return interrupted;
  const created = made === 0 ? {} : { folders: folders.slice(0, made) };
  if (kind === "replaced" && rest.length === 2 && made === folders.length && ["none", "removed", "kept"].includes(rest[1]!)) return { result: "replaced", ...created, ...(rest[1] === "kept" ? { source: "kept" as const } : {}) };
  if (kind === "stale" && rest.length === 1) return { result: "stale", ...created };
  if (kind === "invalid" && rest.length === 1 && made === 0) return "invalid";
  if (kind === "refused" && rest.length === 2 && WORKING_REFUSALS.includes(rest[0]!)) return { result: "refused", reason: rest[0] as Extract<WorkingReplaceReply, { result: "refused" }>["reason"], ...created };
  if (kind === "error" && rest.length === 2 && WSL_FACT_ERRORS.includes(rest[0]!)) return { result: "error", code: rest[0] as FileFactError, ...created };
  return interrupted;
}

// Mirrors `src-tauri/src/wsl.rs` `MOVE_OUTPUT_BYTES`, `move_reply`, and `schema.rs` `file_move_wsl` (feature 013 plan.md D13).
// Another form leaves the outcome unknown, so the shell gives the walk deadline frame: a `RunnerRefusal` with UNKNOWN_TARGET.
const WSL_MOVE_OUTPUT_BYTES = 64;
function wslMoveReply(out: WslOut): FileMoveResult {
  const t = wslRecords(out, WSL_MOVE_OUTPUT_BYTES);
  if (t?.length === 1 && (t[0] === "moved" || t[0] === "both-names")) return { result: t[0] };
  if (t?.length === 2 && t[0] === "refused" && (t[1] === "target-exists" || t[1] === "identity")) return { result: "refused", reason: t[1] };
  if (t?.length === 2 && t[0] === "error" && WSL_FACT_ERRORS.includes(t[1]!)) return { result: "error", code: t[1] as "access-denied" | "io-error" | "other-error" };
  throw new RunnerRefusal("UNKNOWN_TARGET", "fileMove outcome");
}

// Mirrors `src-tauri/src/wsl.rs` `DESTINATION_OUTPUT_BYTES` and `destination_reply`: one record of a kind, or `error 0 <code>`.
// Another form, another exit, or no start byte gives `error other-error`.
const WSL_DESTINATION_OUTPUT_BYTES = 64;
const DESTINATION_KINDS: readonly string[] = ["absent", "empty", "not-empty", "file", "other"];
function wslDestinationReply(out: WslOut): DestinationFactsReply {
  const t = wslRecords(out, WSL_DESTINATION_OUTPUT_BYTES);
  if (t?.length === 1 && DESTINATION_KINDS.includes(t[0]!)) return { result: t[0] as "absent" | "empty" | "not-empty" | "file" | "other" };
  if (t?.length === 3 && t[0] === "error" && t[1] === "0" && WSL_FACT_ERRORS.includes(t[2]!)) return { result: "error", code: t[2] as FileFactError };
  return { result: "error", code: "other-error" };
}

type ScratchReply = { result: "created" | "removed" } | { result: "swept"; names: string[] } | { result: "error"; code: FileFactError };
// Mirrors `src-tauri/src/wsl.rs:1779` `scratch_reply`. Another form is `error other-error`.
function wslScratchReply(out: WslOut, op: "create" | "remove" | "sweep"): ScratchReply {
  const t = wslRecords(out, WSL_SCRATCH_OUTPUT_BYTES);
  if (t?.[0] === "error") return t.length === 2 && WSL_FACT_ERRORS.includes(t[1]!) ? { result: "error", code: t[1] as FileFactError } : { result: "error", code: "other-error" };
  if (op === "create" && t?.length === 1 && t[0] === "created") return { result: "created" };
  if (op === "remove" && t?.length === 1 && t[0] === "removed") return { result: "removed" };
  if (op === "sweep" && t?.[0] === "swept") return { result: "swept", names: t.slice(1) };
  return { result: "error", code: "other-error" };
}

// Mirrors `src-tauri/src/shadow.rs:56` `parse_name`: `<pid>-<creation time>-<16 hex>`. Rust integer `FromStr` takes one leading `+`.
function shadowOwner(name: string): { pid: number; created: bigint } | null {
  const m = /^(\+?\d+)-(\+?\d+)-[0-9A-Fa-f]{16}$/.exec(name);
  if (m === null || BigInt(m[1]!) > 0xffff_ffffn || BigInt(m[2]!) > 0xffff_ffff_ffff_ffffn) return null;
  return { pid: Number(m[1]), created: BigInt(m[2]!) };
}

// Mirrors `src-tauri/src/shadow.rs:138` `leftover`: an own folder that no live shadow holds, or a folder whose owner process is gone.
// `processCreationTime` gives null for any failed open, so the double counts such an owner as gone. The shell keeps that folder (shadow.rs:89).
function leftoverShadow(name: string, held: boolean): boolean {
  const owner = shadowOwner(name);
  if (owner === null) return false;
  if (owner.pid === process.pid && owner.created === processCreationTime(process.pid)) return !held;
  return processCreationTime(owner.pid) !== owner.created;
}

// The fields of `src-tauri/src/wsl.rs:340` `Installation`, which the shell compares with `==`.
const sameInstallation = (a: WslInstallation, b: WslInstallation) => (["distro", "guid", "git", "systemdRun", "systemctl", "setsid", "sha256sum", "noexpand"] as const).every((k) => a[k] === b[k]);
// The three Git-resolved roots of a registered repository, in the order of the Perl texts.
const ROOT_ORDER = ["worktreeRoot", "gitDirectory", "commonDirectory"] as const;
type Roots = Record<(typeof ROOT_ORDER)[number], string>;

// Mirrors `src-tauri/src/wsl.rs` `bind_probe`: strict UTF-8 lines, each line kind at most once, and every §11 rule. Output that fails a rule binds nothing.
function bindProbe(distro: string, bytes: Uint8Array, withIdentity: boolean): WslBound | null {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
  if (!text.endsWith("\n")) return null;
  const facts = new Map<string, string>();
  for (const line of text.slice(0, -1).split("\n")) {
    const [kind = "", ...rest] = line.split(" ");
    let key: string | undefined;
    let value = rest.join(" ");
    if (kind === "path" || kind === "magic") {
      key = WSL_PROBED.includes(rest[0] ?? "") && rest.length > 1 ? `${kind} ${rest[0]}` : undefined;
      value = rest.slice(1).join(" ");
    } else if (kind === "absent") key = WSL_PROBED.includes(value) ? `absent ${value}` : undefined;
    else if (WSL_PROBE_FACTS.includes(kind) && rest.length > 0) key = kind;
    if (key === undefined || facts.has(key)) return null;
    facts.set(key, value);
  }
  // The probe prints `absent` only for a program without `path` and `magic` lines.
  if (WSL_PROBED.some((name) => facts.has(`absent ${name}`) && (facts.has(`path ${name}`) || facts.has(`magic ${name}`)))) return null;
  const program = (name: string) => {
    const path = facts.get(`path ${name}`);
    return path?.startsWith("/") && facts.get(`magic ${name}`) === "ELF" ? path : undefined;
  };
  const [git, systemdRun, systemctl, setsid, stat, env, perl, sha256sum] = WSL_PROBED.map(program);
  // Contract §11 "Git per distro": the floor.
  const version = /^git version ((\d+)\.(\d+)\.(\d+)\S*)$/.exec(facts.get("version") ?? "");
  const parts = version?.slice(2, 5).map(BigInt) ?? [];
  const differs = WSL_FLOOR.findIndex((min, i) => parts[i] !== min);
  const floor = version !== null && (differs < 0 || parts[differs]! > WSL_FLOOR[differs]!);
  const fileSystem = /^ef53:([0-9a-f]+)$/.exec(facts.get("gitfs") ?? "")?.[1];
  const gitfile = facts.get("gitfile") ?? "";
  const guid = registryKeys().find((k) => k.name === distro && k.version === 2)?.guid;
  // T378: `noexpand` is a decimal `$?` from 0 to 255, and only `verbatim 0` binds.
  const status = facts.get("noexpand") ?? "";
  if (!/^(?:0|[1-9][0-9]{0,2})$/.test(status) || Number(status) > 255 || facts.get("verbatim") !== "0") return null;
  if (!git || !systemdRun || !systemctl || !setsid || !stat || !env || !perl || !sha256sum || facts.get("scope") !== "0" || !floor || !guid) return null;
  if (!fileSystem || /^0+$/.test(fileSystem) || !/^\d+:\d+:\d+$/.test(gitfile)) return null;
  // gaps.md W1: the context identity binds with the Git facts, or nothing binds.
  const identity = !withIdentity ? null : facts.get("selstat") === "ok" ? classifyIdentity(guid, facts.get("selino") ?? "", facts.get("selfs") ?? "") : null;
  if (withIdentity && (identity === null || "code" in identity)) return null;
  return { distro, guid, git, systemdRun, systemctl, setsid, sha256sum, noexpand: status === "0", version: version[1]!, gitIdentity: `${fileSystem}:${gitfile}`, identity };
}

// Mirrors `src-tauri/src/wsl.rs` `classify`: only type `ef53` with a nonzero ID, in the canonical form of gaps.md W2.
function classifyIdentity(guid: string, inode: string, fileSystem: string): WslIdentityReply {
  const fs = /^([0-9a-f]+):([0-9a-f]+)$/.exec(fileSystem);
  if (!fs) return { code: "UNSUPPORTED_REPOSITORY" };
  if (fs[1] === "1021997") return { code: "UNSUPPORTED_REPOSITORY", reason: "mixed-location" };
  if (fs[1] !== "ef53" || /^0+$/.test(fs[2]!)) return { code: "UNSUPPORTED_REPOSITORY", reason: "no-fs-uuid" };
  if (!/^[1-9a-f][0-9a-f]{0,15}$/.test(fs[2]!) || !/^[1-9][0-9]{0,19}$/.test(inode) || BigInt(inode) > MAX_INODE) return { code: "UNSUPPORTED_REPOSITORY" };
  return { distroGuid: guid, fileSystemId: fs[2]!, inode };
}

// gaps.md W4: one line per path of the identity probe. `id <inode> <type>:<ID>`, or the Perl `stat` result `absent` or `fail`.
function identityLine(guid: string, line: string | undefined): WslIdentityReply {
  if (line === "absent") return { code: "UNSUPPORTED_REPOSITORY", reason: "absent" };
  const id = /^id (\S+) (\S+)$/.exec(line ?? "");
  return id ? classifyIdentity(guid, id[1]!, id[2]!) : { code: "UNSUPPORTED_REPOSITORY" };
}

// Mirrors the `src-tauri/src/wsl.rs` record checks of gaps.md W3. A failed check gives every entry `error` 0 `other-error`.
const FILE_BOUND = 1_048_576n;
const LARGE_BOUND = 4_194_304n;
const TOTAL_BOUND = 8_388_608n;
const LINK_BYTES = 4_095;
// The read options of one WSL `fileFacts` request: feature 008 `detail` and `stream`, feature 005 `content`, and feature 026 `large`.
type WslFactRead = FactRead & { content?: boolean; large?: boolean };
// `wsl.rs` `detail_record`: `mode`, `uid`, and `gid` are 32-bit values, and `links` is from 1 to 2^53 - 1.
const U32_MAX = 0xffff_ffffn;

export function mapFacts(records: FactRecord[] | null, entries: readonly FactEntry[], digest: boolean, read: WslFactRead = {}): FileFact[] {
  return (records && checkFacts(records, entries, digest, read)) ?? entries.map(() => ({ kind: "error", component: 0, code: "other-error" }));
}

// Null: a record breaks a check. `read.content`: feature 005 contract Δ6, a digested file also carries its bytes.
// `read.stream`: the digest comes from the distro (`sha256`), with no data bytes and no bound.
function checkFacts(records: FactRecord[], entries: readonly FactEntry[], digest: boolean, read: WslFactRead = {}): FileFact[] | null {
  if (records.length !== entries.length) return null;
  let total = 0n;
  const facts: FileFact[] = [];
  for (const [i, record] of records.entries()) {
    const length = entries[i]!.path.length;
    if (record.kind === "absent" || record.kind === "other") facts.push({ kind: record.kind });
    else if (record.kind === "directory") facts.push({ kind: "directory", executable: record.executable });
    else if (record.kind === "error") {
      if (record.component > length || !["access-denied", "io-error", "other-error"].includes(record.code)) return null;
      facts.push({ kind: "error", component: record.component, code: record.code as "access-denied" });
    } else if (record.kind === "link") {
      if (record.component < 1 || record.component > length || record.target.length < 1 || record.target.length > LINK_BYTES) return null;
      let target: string | null = null;
      try {
        target = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(record.target);
      } catch {}
      facts.push(target === null ? { kind: "link", component: record.component, tag: "other" } : { kind: "link", component: record.component, tag: "symlink", target, relative: !target.startsWith("/") });
    } else {
      const lastWrite = record.mtime * 1_000_000_000n;
      if (record.size > BigInt(Number.MAX_SAFE_INTEGER) || BigInt.asIntN(64, lastWrite) !== lastWrite) return null;
      const d = record.detail;
      if (Boolean(read.detail) !== (d !== undefined)) return null;
      if (d && (d.mode < 0n || d.mode > U32_MAX || d.uid < 0n || d.uid > U32_MAX || d.gid < 0n || d.gid > U32_MAX || d.links < 1n || d.links > BigInt(Number.MAX_SAFE_INTEGER))) return null;
      const detail = d ? { mode: Number(d.mode), uid: Number(d.uid), gid: Number(d.gid), links: Number(d.links), xattr: d.xattr, own: d.own } : {};
      const base = { kind: "file" as const, size: Number(record.size), lastWrite: String(lastWrite), ownerExecute: record.ownerExecute, executable: record.executable, ...detail };
      if (record.content === "none") {
        if (digest) return null;
        facts.push(base);
      } else if (!digest) return null;
      else if (record.content instanceof Uint8Array) {
        if (read.stream) return null;
        total += BigInt(record.content.length);
        if (BigInt(record.content.length) > (read.large ? LARGE_BOUND : FILE_BOUND) || total > TOTAL_BOUND) return null;
        facts.push({ ...base, digest: new Bun.CryptoHasher("sha256").update(record.content).digest("hex"), ...(read.content ? { bytes: Buffer.from(record.content).toString("base64") } : {}) });
      } else if (record.content === "sha256") {
        if (!read.stream || record.sha256 === undefined) return null;
        facts.push({ ...base, digest: record.sha256 });
      } else {
        if (read.stream) return null;
        facts.push({ ...base, bound: record.content });
      }
    }
  }
  return facts;
}

interface WslAnchor {
  proc: Subprocess<"pipe", "pipe", "ignore">;
  // The answer to one stdin line: the process count and the CPU-time sum of the operation scopes. A null part is unknown.
  ask(): Promise<[number | null, number | null] | null>;
  // The newest answer with a known count (contract §11 "Process ownership").
  last: [number, number | null] | null;
  close(): void;
}

// One `run` request, recorded before the checks. `refused` names the error of a request that started nothing.
export interface RecordedCall {
  at: number;
  operationId: string;
  contextKind: string;
  repositoryId?: string;
  arguments: readonly string[];
  environmentPolicy: string;
  // Feature 002 contract Δ6: the `run` field `script`.
  script?: string;
  // The request `limits`, as the service sent them (contract §6 "Process fields").
  limits?: Record<string, unknown>;
  input?: Uint8Array;
  refused?: string;
  exit?: GitExit;
  // The `limited` state of the stdout collector at the exit.
  stdoutLimited?: boolean;
  // Microseconds from `Subprocess.resourceUsage()`. A call without a process has none.
  cpuMicros?: number;
  // Milliseconds from `at` to the resolved exit. A refused call has none.
  durationMs?: number;
  // The stderr chunks of the process, as the double forwarded them.
  stderr?: Uint8Array[];
}

export type CallMatch = (call: { operationId: string; arguments: readonly string[] }) => boolean;

interface ProcessRecord {
  pid: number;
  created: bigint;
  operationId?: string;
  // The common directory of the mutation that started the process.
  tag?: string;
}

type Gate = { promise: Promise<void>; open: () => void } | null;

function gate(): NonNullable<Gate> {
  let open = () => {};
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
}

// A barrier without a match holds every call, and a new one replaces it. Barriers with a match add up.
type Barriers = { every: Gate; matched: (NonNullable<Gate> & { match: CallMatch })[] };

function hold(barriers: Barriers, match?: CallMatch): () => void {
  const held = gate();
  if (match === undefined) {
    barriers.every = held;
    return () => {
      if (barriers.every === held) barriers.every = null;
      held.open();
    };
  }
  const barrier = { ...held, match };
  barriers.matched.push(barrier);
  return () => {
    barriers.matched = barriers.matched.filter((b) => b !== barrier);
    held.open();
  };
}

const holding = (barriers: Barriers, call: GitCall): Gate => barriers.every ?? barriers.matched.find((b) => b.match(call)) ?? null;
const text = (value: unknown) => (typeof value === "string" ? value : "");

const unknownTarget = () => new RunnerRefusal("UNKNOWN_TARGET");
const invalidRequest = (detail: string): never => {
  throw new RunnerRefusal("INVALID_REQUEST", detail);
};
const sameIdentity = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// `src-tauri/src/file_facts.rs` `below`: the names of `path` below `root`. Each name passes the native component rule. Null: no such names.
function below(root: string, path: string): string[] | null {
  const rel = relative(root, path);
  if (rel === "" || isAbsolute(rel)) return null;
  const names = rel.split(sep);
  return names.every((name) => name !== ".." && NATIVE.isComponent(name)) ? names : null;
}

// Mirrors `CLONE_ARGUMENTS` of `src-tauri/src/process_requests.rs`: the fixed items before the URL and the destination.
const CLONE_ARGUMENTS = ["--no-lazy-fetch", "clone", "--progress", "--no-recurse-submodules", "--"];

// Mirrors `destination` and `destination_error` of `src-tauri/src/process_requests.rs`. A link or a junction gives `other`.
function destinationOf(path: string): DestinationFactsReply {
  const failed = (error: unknown): DestinationFactsReply => {
    const code = (error as NodeJS.ErrnoException).code;
    return { result: "error", code: code === "EACCES" || code === "EPERM" ? "access-denied" : code === "EBUSY" ? "sharing-violation" : code === "EIO" ? "io-error" : "other-error" };
  };
  let stat;
  try {
    stat = lstatSync(path);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? { result: "absent" } : failed(error);
  }
  if (stat.isSymbolicLink()) return { result: "other" };
  if (stat.isFile()) return { result: "file" };
  if (!stat.isDirectory()) return { result: "other" };
  try {
    const dir = opendirSync(path);
    try {
      return dir.readSync() === null ? { result: "empty" } : { result: "not-empty" };
    } finally {
      dir.closeSync();
    }
  } catch (error) {
    return failed(error);
  }
}

export function createBunRunner(options: BunRunnerOptions) {
  if (options.wslGlobalConfig !== undefined && !options.wslGlobalConfig.endsWith("/.gitconfig")) throw new Error(`wslGlobalConfig is not <home>/.gitconfig: ${options.wslGlobalConfig}`);
  const launchDirectory = join(options.directory, "launch");
  // Each `wsl.exe` starts here, as the shell starts it in its own launch folder (src-tauri/src/process_requests.rs).
  // Its `wslhost.exe` inherits the folder and lives until WSL closes the interop channel, with no bound. So no test deletes this folder.
  const wslDirectory = tmpdir();
  // A fixture process writes `<pid>-<creation time>` here (`recordProcess` of `HOST_SCRIPT`).
  const recordsDirectory = join(options.directory, "processes");
  const recoveryFolder = join(options.directory, "recovery");
  // Feature 023 plan.md D5: the service writes each plan below it. The product shell uses `<launch>/rebase-plans`.
  const rebasePlans = join(launchDirectory, "rebase-plans");
  for (const dir of [launchDirectory, recordsDirectory, recoveryFolder]) mkdirSync(dir, { recursive: true });

  const trustStore = options.trustStore ?? createTrustStore();
  // Feature 003 contract Δ6: a `clone` context and its `repositoryDiscovery` peer. The peer binds its identity only after the clone exits with status 0.
  // Feature 004 contract Δ6: a `worktreeAdd` context binds a path and the repository of its review. It holds no identity and no owner.
  type Context = { kind: "gitProbe" | "repositoryDiscovery" | "clone" | "worktreeAdd"; path: string; owner?: string; identity?: IdentityReply; peer?: string; url?: string; key?: string; pending?: true; repositoryId?: string };
  const contexts = new Map<string, Context>();
  const gits = new Map<string, string>();
  const repositories = new Map<string, { worktreeRoot: string; gitDirectory: string; commonDirectory: string; gitInstallationId: string }>();
  // Contract §6 "Repository binding": the identity of each registered Git directory, read at `register`.
  const gitIdentities = new Map<string, IdentityReply>();
  const issued = new Set<string>();
  const inactive = new Set<string>();
  const running = new Map<string, Set<Subprocess>>();
  // The Job emulation of each spawned process outside WSL. `dispose` also ends the trees of ended roots.
  const trees = new Map<Subprocess, ReturnType<typeof ownTree>>();
  const records = new Map<string, ProcessRecord>();
  const tags = new Map<string, string>();
  const markers = new Map<string, MutationStarted>();
  const frames: Record<string, unknown>[] = [];
  // Each run `cancel` frame, in order. They stay out of `frames`, which holds the other shell frames.
  const cancels: { operationId: string; callsBefore: number }[] = [];
  const calls: RecordedCall[] = [];
  const identityCalls: { at: number; operationId: string; paths: string[]; replies: unknown[] }[] = [];
  // Each answered `fileFacts` request, with its entries and the file data bytes that the walk read for each entry. A refused request is not recorded.
  const fileFactCalls: {
    operationId: string;
    repositoryId: string;
    digest: boolean;
    files: { root: FileFactsRequest["files"][number]["root"]; path: string[] }[];
    facts: FileFact[];
    bytesRead: number[];
    // The raw NTSTATUS of each `error` fact on Windows (`win32.ts`). Absent on Linux and for WSL.
    statuses?: (number | null)[];
  }[] = [];
  // The functions that stop the running calls of each operation.
  const halts = new Map<string, Set<() => void>>();
  // Contract §6 `cancel`: the native runner sends it at an abort and at the 4 MiB stderr bound. The shell then closes the Job of the operation that owns the call.
  // So each running call of that operation ends with exitCode null, and the operation stays active.
  const jobs = new Map<string, Set<() => void>>();
  const joinJob = (operationId: string, end: () => void) => {
    const job = jobs.get(operationId) ?? new Set<() => void>();
    jobs.set(operationId, job.add(end));
    return () => void job.delete(end);
  };
  // Contract §6 `stop`: a descendant of a stopped process stays in the operation Job, so a Job close ends it.
  const stoppedTrees = new Map<string, Set<ReturnType<typeof ownTree>>>();
  const endStopped = (operationId: string) => {
    for (const tree of stoppedTrees.get(operationId) ?? []) tree.end();
    stoppedTrees.delete(operationId);
  };
  const cancelRun = (operationId: string) => {
    for (const end of [...(jobs.get(operationId) ?? [])]) end();
    endStopped(operationId);
    // Mirrors `close_job_of`: the Job close also ends the recorded descendants of calls that exited. The `scan` at each exit sets `operationId`.
    // `end` is not used here: its `scan` without an operation would claim the records of running calls of other operations.
    for (const r of records.values()) if (r.operationId === operationId) terminateRecorded(r.pid, r.created);
  };
  const drains = new Set<Promise<void>>();
  const diagnostics = createDiagnosticCounter();
  const inject = {
    // The Git selection confirmation result of a Git `register` with `confirm: true`.
    registerResult: { result: "approved" } as RegisterReply,
    markerFailure: undefined as MarkerFailure | undefined,
    confirmResult: "approved" as "approved" | "declined",
    // A failed record write: the shell replies `approved` with `stored: false` (contract §7 "Trust approval store").
    trustStoreFails: false,
    // Identity replies by path. They take precedence over the `FileIdInfo` call.
    identities: new Map<string, IdentityReply>(),
    // Rejections by path. An identity call with one of these paths rejects with the error.
    identityErrors: new Map<string, Error>(),
    // The volume has no Recycle Bin, and the user answers Yes to the permanent-delete question of Windows (005 FR-028).
    noRecycleBin: false,
    // File IDs by path, such as all zeros or all ones, that replace the `FileIdInfo` result.
    fileIds: new Map<string, Uint8Array>(),
    // WSL seams (T207, T209): a probe result, a running list, identity probe results by UNC path, and the WSL Git confirmation result.
    // A `wslStat` entry is the `stat %i` and `stat -f %t:%i` texts of the identity probe, or the Perl `stat` result `absent` (gaps.md W4).
    wslProbe: null as WslProbeSeam | null,
    wslRunning: null as string[] | null,
    wslStat: new Map<string, { inode: string; fileSystem: string } | "absent">(),
    wslConfirm: "approved" as "approved" | "declined",
    // A test-injected deadline. A shorter value than the request limit ends the process as the shell deadline does.
    deadlineMs: null as number | null,
    // Runs after each WSL process exits, before its exit reply.
    afterWslExit: null as ((call: GitCall) => Promise<void>) | null,
    // Each walk waits for this promise before it reads (contract §6 "Walks"). `kind` names the request type, such as `fileFacts` or `fileDelete`.
    // A `fileFacts` walk also gives its request. The call is synchronous from the `fileFacts` call.
    holdWalk: null as ((kind: string, request?: FileFactsRequest) => Promise<void>) | null,
    // Bytes replace the process of a call. No process starts, and the bytes go to stdout in 64 KiB chunks. The exit code is 0, or null after abort, closeJob, or a limited stdout collector of a `read` or `search` call.
    stdout: undefined as ((call: { operationId: string; arguments: readonly string[]; input?: Uint8Array }) => Uint8Array | undefined) | undefined,
    // Bytes replace the process of a call and go to stderr in 64 KiB chunks. They count toward the operation stderr bound, which closes the Job (contract §5, §6).
    stderr: undefined as ((call: { operationId: string; arguments: readonly string[] }) => Uint8Array | undefined) | undefined,
    // An exit code replaces the process of a call. No process starts, and no byte goes out (T223 read failures).
    // With an injected `stderr` of the same call, the stderr bytes go out first, and then the call ends with this code.
    // Null is the exit of a call that a Job close ended, without `deadline` (contract §6 `exit`).
    exit: undefined as ((call: { arguments: readonly string[] }) => number | null | undefined) | undefined,
    // A code refuses a call as the shell refuses it. No process starts (T377).
    refuse: undefined as ((call: { operationId: string; arguments: readonly string[] }) => RefusedCode | undefined) | undefined,
    // A path replaces the approved `systemd-run` of one WSL call, such as `/usr/bin/false` for a scope that does not start (T377).
    wslRun: undefined as ((call: { operationId: string; arguments: readonly string[] }) => string | undefined) | undefined,
    // The `confirmRun` reply (contract §12 "Trust"). A function can hold the reply on a test barrier.
    confirmRun: "approved" as "approved" | "declined" | ((request: TrustRequest) => Promise<"approved" | "declined">),
    // A matching call reports `stalled` through `onActivity` before it starts (contract §6 "Activity and stall notice").
    stall: null as CallMatch | null,
    // Shorter activity limits than the request (contract §6 "Activity and stall notice", §12 "Deadlines and Cancel").
    // Only a forwarded output byte, or a changed anchor CPU-time sum of a WSL call, is activity.
    limits: {} as { inactivityMs?: number; ceilingMs?: number; stallMs?: number },
    // The shell setting `sshClient` (feature 003 data-model §10). The double holds no key file, so `plink` replies `none` or `failed`.
    sshClient: "git" as "git" | { plink: string },
    // Runs before each `destinationFacts` reply. A throw replaces the reply, as a broken channel does.
    destinationFacts: null as ((request: { operationId: string; cloneId: string }) => void) | null,
    // Replaces the OS facts of a `worktreeAdd` binding, such as an `error` result that the double cannot produce by itself.
    worktreeAddFacts: null as ((path: string) => DestinationFactsReply) | null,
    // A repository `register` waits for this promise before its reply.
    holdRegister: null as ((request: { repositoryId: string }) => Promise<void>) | null,
    // A Linux path replaces the approved `sha256sum` of each WSL `fileDelete`, `fileReplace`, and `shadow` process, such as a test seam that holds the walk.
    wslSha256sum: null as string | null,
    // Feature 008: at a named step of a `working` replace, `stop` stops the request before the write, and `crash` ends it as a shell end does.
    // A stop after `checked` is no stop, because a started write runs to its end (contract Δ3).
    // `keep-source` at `renamed` makes the delete of Git's temporary file fail, so the reply carries `source: "kept"`.
    replaceStep: null as ((step: ReplaceStep, path: string) => ReplaceSeam | Promise<ReplaceSeam>) | null,
    // Feature 008: a synthetic `tempRemove` reply in place of the removal, after the request checks.
    tempRemoveReply: null as ((request: TempRemoveRequest) => TempRemoveReply | undefined) | null,
    // Feature 008: a synthetic reply of a `working` replace in place of the write, after the request checks and the walk hold.
    workingReply: null as ((request: WorkingReplaceRequest) => WorkingReplaceReply | undefined) | null,
    // Feature 008: the wait for a `working` replace reply after `cancel`, as the native runner has it. Null: the reply always arrives.
    cancelWaitMs: null as number | null,
    // Feature 008 T075: a failure NTSTATUS in place of the on-disk name query of each Windows `fileFacts` request with `detail`.
    exactNameStatus: null as number | null,
    // Feature 018 contract Δ2: the `openTerminal` and `openFolder` replies. The double starts nothing.
    openTerminal: { result: "started" } as OpenTerminalReply,
    openFolder: { result: "started" } as OpenFolderReply,
    // Feature 013 contract Δ4: the `shellOpen` reply. The double opens nothing. Undefined gives `opened`.
    shellOpen: null as ((request: ShellOpenRequest) => ShellOpenResult | undefined | Promise<ShellOpenResult | undefined>) | null,
    // Feature 013 contract Δ4: the reply to a Save as frame. The double writes nothing. Undefined gives `ready`, `written`,
    // and for `saveClose` either `saved` with the count of ended items or `removed` with 0.
    save: null as ((frame: { type: "saveOpen" | "saveWrite" | "saveClose" } & Record<string, unknown>) => unknown | Promise<unknown>) | null,
    // Feature 013 contract Δ4: a synthetic `fileMove` reply in place of the rename, after the request checks. Undefined renames.
    fileMove: null as ((request: FileMoveRequest) => FileMoveResult | undefined) | null,
    // Feature 022 contract Δ5: the shell setting `remoteKeyFiles` (feature 003 data-model §10). `keyFilesFail` makes the settings write fail.
    keyFiles: [] as { worktreeKey: string; remote: string; path: string }[],
    keyFilesFail: false,
  };
  // Each WSL identity reply with its UNC path, in order.
  const wslIdentityLog: { path: string; reply: WslIdentityReply }[] = [];
  const wslGits = new Map<string, WslInstallation>();
  // The probe facts that the shell bound to each `repositoryDiscovery` bootstrap ID.
  const wslBound = new Map<string, WslBound>();
  // The unit counter of each operation that started a wrapped process, with its installation.
  const wslUnits = new Map<string, { inst: WslInstallation; n: number }>();
  const wslAnchors = new Map<string, WslAnchor>();
  // The native confirmations that a WSL `register` showed, in order.
  const wslConfirmations: { distro: string; path: string; version: string }[] = [];
  // Native settings: the approved Git of each distro GUID (contract §11 "Git per distro").
  const wslSaved = new Map<string, Omit<WslSavedGit, "guid">>();
  const startBarriers: Barriers = { every: null, matched: [] };
  const stdoutBarriers: Barriers = { every: null, matched: [] };
  const exitBarriers: Barriers = { every: null, matched: [] };
  // The `run` calls that have no exit reply yet, and the activity input of each spawned one.
  const inflight = new Set<GitCall>();
  const samples = new Map<GitCall, (sum: number | null) => void>();
  let spawned = 0;
  let disposed = false;
  // Set when `dispose` starts. A call that a start barrier held then starts no process.
  let closing = false;

  const identityOfWindows = (path: string): IdentityReply => inject.identities.get(path) ?? readIdentity(path, inject.fileIds.get(path));

  // ---- Feature 005 contract Δ6 file requests ----

  // The owned folder that stands in for the Windows Recycle Bin. Each recycled item gets its own name there.
  const recycleBin = join(options.directory, "recycle-bin");
  // `src-tauri/src/shadow.rs` `PREVIEW`: the shadow folders below the launch folder, by `shadowId`.
  const previewFolder = join(launchDirectory, "preview");
  // `src-tauri/src/shadow.rs` `EMPTY_CONFIG`: the empty configuration file of each Windows shadow folder.
  const SHADOW_CONFIG = "empty.gitconfig";
  // `process_requests.rs` `ShadowFolder`: a Windows folder, or a WSL folder `/tmp/<name>` of one installation.
  type Shadow = { operationId: string; folder: string } | { operationId: string; wsl: WslInstallation; name: string };
  const shadows = new Map<string, Shadow>();
  // `std::fs::remove_dir_all` never follows a link. `rmSync` with `recursive` removes a link itself, too.
  const removeShadow = (folder: string) => rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  // The `scratch remove` runs of `remove_wsl_shadow`. `dispose` waits for them before it ends the scopes.
  const wslRemovals = new Set<Promise<void>>();
  // `process_requests.rs:3888` `remove_shadows`.
  const dropShadow = (shadow: Shadow) => ("wsl" in shadow ? removeWslShadow(shadow.wsl, shadow.name) : removeShadow(shadow.folder));
  const errorCode = (error: unknown): FileFactError => {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "EBUSY" ? "sharing-violation" : code === "EACCES" || code === "EPERM" ? "access-denied" : code === "EIO" ? "io-error" : "other-error";
  };

  type DeleteRoot = "worktreeRoot" | "gitDirectory";
  // `file_delete.rs` `check_entry`: the target fact against the review fact. A link on the way, a folder, and a special file are not regular.
  function deleteCheck(roots: Roots, root: DeleteRoot, names: string[], expected: FileDeleteExpected): DeleteEntryReply | null {
    const digest = expected.kind === "file" && expected.digest !== undefined;
    const fact = readFileFacts(roots, digest, [{ root, path: names }]).facts[0]!;
    if (fact.kind === "absent") return { result: "absent" };
    if (fact.kind === "error") return { result: "error", code: fact.code };
    if (fact.kind === "link") {
      if (fact.component < names.length) return { result: "not-regular" };
      return expected.kind === "link" && fact.tag === expected.tag && fact.target === expected.target ? null : { result: "stale" };
    }
    if (fact.kind !== "file") return { result: "not-regular" };
    if (expected.kind !== "file" || fact.size !== expected.size || fact.lastWrite !== expected.lastWrite) return { result: "stale" };
    return expected.digest === undefined || fact.digest === expected.digest ? null : { result: "stale" };
  }

  // Recycle moves the item into the owned bin. A failed move keeps the item with the HRESULT of its Win32 error.
  // Permanent: `FileDispositionInfoEx` without `FILE_DISPOSITION_FLAG_IGNORE_READONLY_ATTRIBUTE` keeps a read-only file.
  // libuv clears the read-only attribute itself before an unlink, so the double checks the attribute first.
  function deleteEntry(path: string, mode: "recycle" | "permanent"): DeleteEntryReply {
    try {
      const st = lstatSync(path);
      if (mode === "recycle" && inject.noRecycleBin) {
        chmodSync(path, 0o666);
        unlinkSync(path);
        return { result: "deleted" };
      }
      if (mode === "recycle") {
        mkdirSync(recycleBin, { recursive: true });
        const recycledPath = join(recycleBin, `${crypto.randomUUID()}-${basename(path)}`);
        renameSync(path, recycledPath);
        return { result: "recycled", recycledPath };
      }
      if (process.platform === "win32" && !st.isSymbolicLink() && (st.mode & 0o200) === 0) return { result: "error", code: "access-denied" };
      try {
        unlinkSync(path);
      } catch (error) {
        if (!st.isSymbolicLink()) throw error;
        rmdirSync(path);
      }
      return { result: "deleted" };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { result: "absent" };
      const code = errorCode(error);
      // HRESULT_FROM_WIN32 of ERROR_SHARING_VIOLATION (32) and ERROR_ACCESS_DENIED (5), else E_FAIL.
      return mode === "recycle" ? { result: "kept", hresult: code === "sharing-violation" ? 0x8007_0020 : code === "access-denied" ? 0x8007_0005 : 0x8000_4005 } : { result: "error", code };
    }
  }

  // `file_delete.rs` folder phase: a folder through its held handle, deepest first. A folder that is not empty stays.
  function removeFolder(roots: Roots, root: DeleteRoot, names: string[], path: string): DeleteFolderReply {
    const fact = readFileFacts(roots, false, [{ root, path: names }]).facts[0]!;
    if (fact.kind === "absent") return { result: "absent" };
    if (fact.kind === "error") return { result: "error", code: fact.code };
    if (fact.kind !== "directory") return { result: "not-regular" };
    try {
      rmdirSync(path);
      return { result: "removed" };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return code === "ENOTEMPTY" || code === "EEXIST" ? { result: "kept" } : { result: "error", code: errorCode(error) };
    }
  }

  // `file_replace.rs`: a temporary file in the target folder, then one rename over the target. An absent target takes a link, so an existing name gives `stale`.
  function replaceFile(root: string, names: string[], expected: FileReplaceRequest["expected"], bytes: Uint8Array): FileReplaceReply {
    let at = root;
    for (const [i, name] of names.entries()) {
      at = join(at, name);
      const last = i === names.length - 1;
      const st = lstatSync(at, { throwIfNoEntry: false });
      if (st === undefined) {
        if (!last) return { result: "error", code: "other-error" };
        if (expected !== "absent") return { result: "stale" };
        const temp = join(dirname(at), `.arbareto-${crypto.randomUUID().replaceAll("-", "")}.tmp`);
        writeFileSync(temp, bytes, { flag: "wx" });
        try {
          linkSync(temp, at);
          return { result: "replaced" };
        } catch (error) {
          return (error as NodeJS.ErrnoException).code === "EEXIST" ? { result: "stale" } : { result: "error", code: errorCode(error) };
        } finally {
          unlinkSync(temp);
        }
      }
      if (st.isSymbolicLink() || (!last && !st.isDirectory()) || (last && (!st.isFile() || st.nlink !== 1))) return { result: "refused", reason: "not-regular" };
    }
    const old = readFileSync(at);
    if (expected === "absent" || old.length !== expected.size || new Bun.CryptoHasher("sha256").update(old).digest("hex") !== expected.sha256) return { result: "stale" };
    const temp = join(dirname(at), `.arbareto-${crypto.randomUUID().replaceAll("-", "")}.tmp`);
    writeFileSync(temp, bytes, { flag: "wx" });
    renameSync(temp, at);
    return { result: "replaced" };
  }

  // ---- Feature 008 contract Δ6 `fileReplace` `working` and `tempRemove` (plan.md D8, D5a) ----

  type Repository = { worktreeRoot: string; gitDirectory: string; commonDirectory: string; gitInstallationId: string };
  type FileFactOf = Extract<FileFact, { kind: "file" }>;
  const REVERT_ACTIONS: readonly string[] = ["revert-lines", "revert-files", "revert-unstaged"];
  const revertMarked = (operationId: string) => [...markers.values()].some((m) => m.operationId === operationId && m.kind === "workbench" && REVERT_ACTIONS.includes(m.action ?? ""));
  // 001 contract §6 "Index publication": a `started` marker of an action that publishes the index. Feature 013 contract Δ2 adds `rename-file` and `stop-tracking`.
  const INDEX_KINDS: readonly string[] = ["applyHunk", "applyFile", "applyFiles"];
  const workbenchMarked = (operationId: string, actions: readonly string[]) => [...markers.values()].some((m) => m.operationId === operationId && m.kind === "workbench" && actions.includes(m.action ?? ""));
  const indexMarked = (operationId: string) =>
    revertMarked(operationId) || workbenchMarked(operationId, ["rename-file", "stop-tracking"]) || [...markers.values()].some((m) => m.operationId === operationId && INDEX_KINDS.includes(m.kind));
  // Each answered `indexPublish` request with its reply, in order. They stay out of `frames`, as the identity requests do.
  const indexPublishes: { request: IndexPublishRequest; reply: IndexPublishReply | WalkDeadline }[] = [];
  // Research.md R8: the write keeps hidden, system, and not-content-indexed. Archive and normal are no compared fact. Read-only and encrypted refuse by their own reason.
  // FILE_ATTRIBUTE_READONLY, _HIDDEN, _SYSTEM, _ARCHIVE, _NORMAL, _NOT_CONTENT_INDEXED, and _ENCRYPTED (Microsoft Learn "File Attribute Constants").
  const READ_ONLY = 0x1;
  const ENCRYPTED = 0x4000;
  const KEPT_ATTRIBUTES = READ_ONLY | 0x2 | 0x4 | 0x20 | 0x80 | 0x2000 | ENCRYPTED;
  const STREAM_BYTES = 1024 * 1024;
  const replaceError = (error: unknown): WorkingReplaceReply & { result: "error" } => {
    const code = (error as NodeJS.ErrnoException).code;
    return { result: "error", code: code === "ENOSPC" ? "disk-full" : code === "EROFS" ? "read-only-volume" : errorCode(error) };
  };
  const asciiLower = (name: string) => name.replace(/[A-Z]/g, (c) => c.toLowerCase());

  // Data-model §3 `working`: the facts that `facts` binds. A Windows host gives the Windows form, and a Linux host the WSL form.
  function workingFactsOf(f: FileFactOf): WorkingReplaceRequest["facts"] {
    if (f.attributes !== undefined) return { size: f.size, sha256: f.digest!, attributes: f.attributes, links: f.links!, owner: f.owner!, group: f.group!, dacl: f.dacl!, creationTime: f.creationTime! };
    // A fact with `xattr: true` refuses before this compare, so the compare can only fail for it.
    return { size: f.size, sha256: f.digest!, mode: f.mode!, uid: f.uid!, gid: f.gid!, links: f.links!, xattr: f.xattr as false };
  }

  // The refusal of a target by its own facts, in the order of contract Δ6.
  function factRefusal(f: FileFactOf): WorkingReplaceReply | null {
    const refused = (reason: Extract<WorkingReplaceReply, { result: "refused" }>["reason"]): WorkingReplaceReply => ({ result: "refused", reason });
    if (f.links !== 1) return refused("hard-link");
    if (f.attributes !== undefined) {
      if ((f.attributes & READ_ONLY) !== 0) return refused("read-only");
      if ((f.attributes & ENCRYPTED) !== 0) return refused("encrypted");
      if ((f.attributes & ~KEPT_ATTRIBUTES) !== 0) return refused("file-attributes");
      return null;
    }
    if (f.xattr === true) return refused("xattr");
    return f.uid !== process.getuid?.() ? refused("owner") : null;
  }

  // The size and SHA-256 of a file, read in chunks. `to` receives a copy of the bytes, opened with `wx`.
  function streamed(from: string, to?: string, mode = 0o666): { size: number; sha256: string } {
    const hash = new Bun.CryptoHasher("sha256");
    const input = openSync(from, "r");
    const output = to === undefined ? null : openSync(to, "wx", mode);
    try {
      const chunk = new Uint8Array(STREAM_BYTES);
      let size = 0;
      for (let n = readSync(input, chunk); n > 0; n = readSync(input, chunk)) {
        hash.update(chunk.subarray(0, n));
        if (output !== null) writeSync(output, chunk, 0, n);
        size += n;
      }
      if (output !== null) fsyncSync(output);
      return { size, sha256: hash.digest("hex") };
    } finally {
      closeSync(input);
      if (output !== null) closeSync(output);
    }
  }

  // Contract Δ6 `path`: a first name `.git` in any ASCII case, or a folder of the Git directory or the common directory by identity.
  function insideGit(repository: Repository, names: readonly string[]): boolean {
    if (asciiLower(names[0]!) === ".git") return true;
    const ids = [repository.gitDirectory, repository.commonDirectory].map((path) => readIdentity(path)).filter((id) => !("code" in id)).map((id) => JSON.stringify(id));
    let at = repository.worktreeRoot;
    for (const name of names.slice(0, -1)) {
      at = join(at, name);
      if (lstatSync(at, { throwIfNoEntry: false })?.isDirectory() !== true) return false;
      if (ids.includes(JSON.stringify(readIdentity(at)))) return true;
    }
    return false;
  }

  // Plan.md D8 on the host file system: the walk, the expected and facts checks, the folders, a temporary file beside the target, and one rename.
  // The double keeps no attribute, creation time, or DACL, and makes no owner or `security` check of the new file. The shell does (T012 to T014).
  async function replaceWorking(repository: Repository, names: string[], request: WorkingReplaceRequest): Promise<WorkingReplaceReply> {
    const root = repository.worktreeRoot;
    const { gitInstallationId: _git, ...roots } = repository;
    const step = async (name: ReplaceStep) => (await inject.replaceStep?.(name, request.path)) ?? undefined;
    const ended = (name: ReplaceStep): never => {
      throw new Error(`the shell ended at the replace step ${name}`);
    };
    const missing: string[] = [];
    let parent = root;
    for (const name of names.slice(0, -1)) {
      if (missing.length > 0) {
        missing.push(name);
        continue;
      }
      const st = lstatSync(join(parent, name), { throwIfNoEntry: false });
      if (st === undefined) missing.push(name);
      else if (st.isSymbolicLink() || !st.isDirectory()) return { result: "refused", reason: "not-regular" };
      else parent = join(parent, name);
    }
    // Contract Δ6 `folders`: exactly the missing folders below the deepest existing folder.
    if (!Bun.deepEquals(missing, request.folders ?? [])) return { result: "stale" };
    const target = join(root, ...names);
    let old: FileFactOf | null = null;
    if (missing.length === 0) {
      const fact = readFileFacts(roots, true, [{ root: "worktreeRoot", path: names }], { detail: true, stream: true }).facts[0]!;
      if (fact.kind === "error") return { result: "error", code: fact.code };
      if (fact.kind === "file") old = fact;
      else if (fact.kind !== "absent") return { result: "refused", reason: "not-regular" };
    }
    if (old === null) {
      if (request.expected !== "absent" || request.facts !== "absent") return { result: "stale" };
    } else {
      if (request.expected === "absent") return { result: "stale" };
      const refused = factRefusal(old);
      if (refused !== null) return refused;
      if (old.size !== request.expected.size || old.digest !== request.expected.sha256 || !Bun.deepEquals(workingFactsOf(old), request.facts, true)) return { result: "stale" };
    }
    // Contract Δ6 `source`: only a matched streamed SHA-256 proves Git's temporary file. So the source goes only after that match: after the rename,
    // or after a later failure. A size or digest mismatch, `not-regular`, `hard-link`, and every earlier failure keep it for `tempRemove`.
    let source: string | null = null;
    let matched = false;
    // Contract Δ6 `folders` of a failure reply: the folders that this write created before the failure. They stay.
    const made: string[] = [];
    const fail = (reply: WorkingReplaceReply): WorkingReplaceReply => {
      if (source !== null && matched) rmSync(source, { force: true });
      return made.length > 0 && (reply.result === "stale" || reply.result === "refused" || reply.result === "error") ? { ...reply, folders: [...made] } : reply;
    };
    if (request.source !== undefined) {
      const path = join(root, request.source.name);
      const st = lstatSync(path, { throwIfNoEntry: false });
      if (st === undefined) return { result: "stale" };
      if (st.isSymbolicLink() || !st.isFile()) return { result: "refused", reason: "not-regular" };
      if (st.nlink !== 1) return { result: "refused", reason: "hard-link" };
      if (st.size !== request.source.size) return { result: "stale" };
      source = path;
    }
    const checked = await step("checked");
    if (checked === "crash") ended("checked");
    if (checked === "stop") return fail({ result: "stopped" });
    let folder = parent;
    for (const name of missing) {
      folder = join(folder, name);
      try {
        mkdirSync(folder);
        made.push(name);
      } catch (error) {
        return fail((error as NodeJS.ErrnoException).code === "EEXIST" ? { result: "stale" } : replaceError(error));
      }
    }
    const temp = join(dirname(target), `.arbareto-${crypto.randomUUID().replaceAll("-", "")}.tmp`);
    // Contract Δ6 `gitMode`: a Linux host creates an absent target as Git's checkout does, with 0666 or 0777 minus the umask. Windows ignores it.
    const createMode = request.gitMode === "100755" ? 0o777 : 0o666;
    try {
      if (request.bytes !== undefined) writeFileSync(temp, Buffer.from(request.bytes, "base64"), { flag: "wx", mode: createMode });
      else {
        const copied = streamed(source!, temp, createMode);
        if (copied.size !== request.source!.size || copied.sha256 !== request.source!.sha256) {
          rmSync(temp, { force: true });
          return fail({ result: "stale" });
        }
        matched = true;
      }
      // Plan.md D9 order on a Linux host: the gid copy, the write, then the mode bits of the old file.
      if (old !== null && old.mode !== undefined) {
        chownSync(temp, -1, old.gid!);
        chmodSync(temp, old.mode & 0o7777);
      }
    } catch (error) {
      rmSync(temp, { force: true });
      return fail((error as NodeJS.ErrnoException).code === "EPERM" && old?.mode !== undefined ? { result: "refused", reason: "owner" } : replaceError(error));
    }
    // Research.md R8 W6: the delete disposition removes the temporary file at a shell end before the clear.
    if ((await step("written")) === "crash") {
      rmSync(temp, { force: true });
      ended("written");
    }
    if ((await step("cleared")) === "crash") ended("cleared");
    try {
      if (old === null) {
        // An absent target takes a link, so an existing name gives `stale` (005 N7).
        linkSync(temp, target);
        rmSync(temp);
      } else {
        // The shell holds the target without write sharing from the check to the rename. The double checks the digest once more instead.
        const again = readFileFacts(roots, true, [{ root: "worktreeRoot", path: names }], { stream: true }).facts[0]!;
        if (again.kind !== "file" || again.digest !== old.digest) {
          rmSync(temp, { force: true });
          return fail({ result: "stale" });
        }
        renameSync(temp, target);
      }
    } catch (error) {
      rmSync(temp, { force: true });
      return fail((error as NodeJS.ErrnoException).code === "EEXIST" ? { result: "stale" } : replaceError(error));
    }
    const renamed = await step("renamed");
    if (renamed === "crash") ended("renamed");
    let kept = renamed === "keep-source";
    if (source !== null && !kept) {
      try {
        unlinkSync(source);
      } catch {
        kept = true;
      }
    }
    // Contract Δ6 `source: "kept"`: the rename landed, but Git's temporary file stays at its name.
    return { result: "replaced", ...(made.length > 0 ? { folders: [...made] } : {}), ...(source !== null && kept ? { source: "kept" as const } : {}) };
  }

  // Contract Δ6 `tempRemove`: one file in the worktree root, removed only while its facts equal `expected`.
  function removeTemp(root: string, request: TempRemoveRequest): TempRemoveReply {
    const path = join(root, request.name);
    const st = lstatSync(path, { throwIfNoEntry: false });
    if (st === undefined) return { result: "absent" };
    if (st.isSymbolicLink() || !st.isFile() || st.nlink !== 1 || st.size !== request.expected.size) return { result: "stale" };
    try {
      if (streamed(path).sha256 !== request.expected.sha256) return { result: "stale" };
      unlinkSync(path);
      return { result: "removed" };
    } catch (error) {
      return replaceError(error) as TempRemoveReply;
    }
  }

  // Contract §6 "Walks": the walk deadline and an abort end the hold without a value. A Windows read stays synchronous, as in the shell, so no stop interrupts it.
  // A WSL read gets `stopped`, as `run_walk` gets the stop Event (src-tauri/src/wsl.rs:2144).
  async function walk<T>(signal: AbortSignal, read: (stopped: Promise<WalkStop>) => T | Promise<T>, kind = "walk", request?: FileFactsRequest): Promise<T | WalkStop> {
    if (signal.aborted) return { stop: "canceled" };
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abort = () => {};
    const stopped = new Promise<WalkStop>((resolve) => {
      // Contract §5 "Walk deadline": it equals the other Git process deadline.
      timer = setTimeout(() => resolve({ stop: "deadline" }), inject.deadlineMs ?? GIT_PROCESS_DEADLINE_MS);
      abort = () => resolve({ stop: "canceled" });
      signal.addEventListener("abort", abort, { once: true });
    });
    try {
      const stop = await Promise.race([(inject.holdWalk?.(kind, request) ?? Promise.resolve()).then(() => null), stopped]);
      return stop ?? (await read(stopped));
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
  }

  function scan(operationId?: string): void {
    for (const name of readdirSync(recordsDirectory)) {
      const match = /^(\d+)-(\d+)$/.exec(name);
      if (!match || records.has(name)) continue;
      records.set(name, { pid: Number(match[1]), created: BigInt(match[2]), operationId, tag: operationId && tags.get(operationId) });
    }
  }

  const live = (keep: (record: ProcessRecord) => boolean) => {
    scan();
    return [...records.values()].filter((r) => keep(r) && processCreationTime(r.pid) === r.created);
  };
  const end = (keep: (record: ProcessRecord) => boolean) => live(keep).filter((r) => terminateRecorded(r.pid, r.created)).length;

  // src-tauri/src/bootstrap.rs `revalidate`: the selected path must read as the identity of context creation.
  // Otherwise the shell destroys the `repositoryDiscovery` context and refuses with `UNKNOWN_TARGET`.
  function revalidate(bootstrapId: string): void {
    const now = readIdentity(contexts.get(bootstrapId)!.path);
    if (!("code" in now) && sameIdentity(now, contexts.get(bootstrapId)!.identity)) return;
    contexts.delete(bootstrapId);
    throw unknownTarget();
  }

  const unbound = () => new RunnerRefusal("REPOSITORY_UNAVAILABLE", "repository binding");

  // Mirrors `git_holder` of `src-tauri/src/bootstrap.rs`: the folder whose `.git` gives Git the registered Git directory for the cwd `root`.
  function gitHolder(root: string, expected: IdentityReply): string {
    let holder = root;
    let dot = join(holder, ".git");
    for (; !existsSync(dot); dot = join(holder, ".git")) {
      const above = dirname(holder);
      if (above === holder) throw unbound();
      holder = above;
    }
    let found = dot;
    if (statSync(dot).isFile()) {
      const target = /^gitdir: ([^]*?)[\r\n]*$/.exec(readFileSync(dot, "utf8"))?.[1];
      if (!target) throw unbound();
      found = isAbsolute(target) ? target : join(holder, target);
    }
    const now = readIdentity(found);
    if ("code" in now || "code" in expected || !sameIdentity(now, expected)) throw unbound();
    return holder;
  }

  // Contract §6 "Context rules": the first `operationId` of a `bootstrapId` owns it.
  // Mirrors `own` of `src-tauri/src/process_requests.rs`: a clone context and its peer have one owner.
  function own(id: string, operationId: string): void {
    const peer = contexts.get(id)?.peer;
    const ids = peer === undefined ? [id] : [id, peer];
    if (ids.some((i) => (contexts.get(i)?.owner ?? operationId) !== operationId)) throw unknownTarget();
    for (const i of ids) {
      const context = contexts.get(i);
      if (context) context.owner = operationId;
    }
  }

  // A WSL Git target carries its installation. Its `cwd` is the UNC directory that becomes the Linux `-C` directory.
  // `args`: a `clone` context admits only its fixed array (feature 003 contract Δ6), and only a `run` names it.
  // `shadow`: the Linux `-C` directory of a WSL shadow run. Its `cwd` is the launch folder.
  function resolveTarget(operationId: string, context: ProcessContext, args?: readonly string[]): { program: string; cwd: string; wsl?: WslInstallation; shadow?: string } {
    if (inactive.has(operationId)) throw unknownTarget();
    if (context.contextKind === "registeredOperation") {
      const program = gits.get(context.gitInstallationId);
      const repository = repositories.get(context.repositoryId);
      if (!program || !repository) throw unknownTarget();
      const wsl = wslGits.get(context.gitInstallationId);
      // Contract §11: a WSL repository never runs Git for Windows.
      if (!wsl && wslParts(repository.worktreeRoot) !== null) throw new RunnerRefusal("INVALID_REQUEST", "Windows Git in a WSL repository");
      return { program, cwd: repository.worktreeRoot, wsl };
    }
    if (context.contextKind === "clone") {
      const bound = contexts.get(context.cloneId);
      const program = gits.get(context.gitInstallationId);
      if (bound?.kind !== "clone" || program === undefined) throw unknownTarget();
      own(context.cloneId, operationId);
      // process_requests.rs `target` Kind::Clone: a Windows Git refuses a WSL path. A WSL Git takes the Linux path of its own distro and runs at `/`.
      const wsl = wslGits.get(context.gitInstallationId);
      const destination = gitForm(bound.path, wsl);
      if (destination === null) throw new RunnerRefusal("INVALID_REQUEST", "WSL clone");
      if (wsl !== undefined && options.wslGlobalConfig === undefined) throw new RunnerRefusal("INVALID_REQUEST", "WSL clone without wslGlobalConfig");
      const fixed = [...CLONE_ARGUMENTS, bound.url!, destination];
      if (args === undefined || args.length !== fixed.length || args.some((arg, i) => arg !== fixed[i])) throw new RunnerRefusal("INVALID_REQUEST", "clone arguments");
      return wsl === undefined ? { program, cwd: launchDirectory } : { program, cwd: `\\\\wsl.localhost\\${wsl.distro}\\`, wsl };
    }
    // Feature 004 contract Δ6, as `src-tauri/src/process_requests.rs` resolves it: the admitted Git in the launch folder.
    // Feature 006 contract Δ11: a WSL Git runs at `/` of its distro, so `cwd` is the UNC root of `/`. Without the owned global file, the route
    // would write the global file of the distro user (spec FR-025), so it refuses before any process.
    if (context.contextKind === "globalConfig") {
      const program = gits.get(context.gitInstallationId);
      if (program === undefined) throw unknownTarget();
      const wsl = wslGits.get(context.gitInstallationId);
      if (wsl === undefined) return { program, cwd: launchDirectory };
      if (options.wslGlobalConfig === undefined) throw new RunnerRefusal("INVALID_REQUEST", "WSL globalConfig without wslGlobalConfig");
      return { program, cwd: `\\\\wsl.localhost\\${wsl.distro}\\`, wsl };
    }
    // Feature 004 contract Δ6, as src-tauri/src/process_requests.rs `target`, `git_form`, and `worktree_add_fits` check it: only a `run` of the three
    // `worktree add` forms with the bound path in Git's form, in the registered repository of the review. A WSL Git takes the Linux path of a
    // UNC path of its own distro (feature 006 contract Δ11), and refuses without `wslGlobalConfig` before any process.
    if (context.contextKind === "worktreeAdd") {
      const bound = contexts.get(context.bootstrapId);
      const program = gits.get(context.gitInstallationId);
      const repository = repositories.get(context.repositoryId);
      if (bound?.kind !== "worktreeAdd" || bound.repositoryId !== context.repositoryId || program === undefined || repository === undefined || args === undefined) throw unknownTarget();
      const wsl = wslGits.get(context.gitInstallationId);
      if (wsl !== undefined && options.wslGlobalConfig === undefined) throw new RunnerRefusal("INVALID_REQUEST", "WSL worktreeAdd without wslGlobalConfig");
      // Contract §11: a WSL repository never runs Git for Windows.
      if (!wsl && wslParts(repository.worktreeRoot) !== null) throw new RunnerRefusal("INVALID_REQUEST", "Windows Git in a WSL repository");
      const path = gitForm(bound.path, wsl);
      if (path === null) throw new RunnerRefusal("INVALID_REQUEST", "worktreeAdd path");
      const fits =
        (args.length === 6 && args[3] === "--" && args[4] === path) ||
        (args.length === 8 && args[3] === "-b" && args[5] === "--" && args[6] === path) ||
        (args.length === 9 && args[3] === "--track" && args[4] === "-b" && args[6] === "--" && args[7] === path && args[8]!.length > 13 && args[8]!.startsWith("refs/remotes/"));
      if (!fits) throw new RunnerRefusal("INVALID_REQUEST", "worktree add arguments");
      return { program, cwd: repository.worktreeRoot, wsl };
    }
    // Feature 005 contract Δ6, as src-tauri/src/process_requests.rs `ignore_preview_target` (:2450) and `shadow::fits` (:2002) check it: the shadow of this operation,
    // the Git of its route, and the fixed shadow arrays. The cwd is `<shadow>/s` or `<shadow>/c`.
    if (context.contextKind === "ignorePreview") {
      const shadow = shadows.get(context.shadowId);
      if (shadow === undefined || shadow.operationId !== operationId) throw unknownTarget();
      const program = gits.get(context.gitInstallationId);
      if (program === undefined) throw unknownTarget();
      const wsl = wslGits.get(context.gitInstallationId);
      // :2470: a Windows shadow runs only a Windows Git, and a WSL shadow only the WSL Git that made it.
      if ("wsl" in shadow ? wsl === undefined || !sameInstallation(shadow.wsl, wsl) : wsl !== undefined) throw new RunnerRefusal("INVALID_REQUEST", "ignorePreview Git");
      if (args === undefined || !shadowArrayFits(args, wsl === undefined && process.platform === "win32")) throw new RunnerRefusal("INVALID_REQUEST", "ignorePreview arguments");
      // :2474: `wsl.exe` runs in the launch folder, and `-C` takes `/tmp/<shadow>/<s|c>`.
      if ("wsl" in shadow) return { program, cwd: launchDirectory, wsl, shadow: `/tmp/${shadow.name}/${context.shadowRepository}` };
      return { program, cwd: join(shadow.folder, context.shadowRepository) };
    }
    const bound = contexts.get(context.bootstrapId);
    // Feature 003 contract Δ6: before its clone exits with status 0, a clone destination has no identity.
    if (!bound || bound.kind !== context.contextKind || bound.pending) throw unknownTarget();
    own(context.bootstrapId, operationId);
    if (context.contextKind === "gitProbe") return { program: bound.path, cwd: launchDirectory };
    const program = gits.get(context.gitInstallationId);
    if (!program) throw unknownTarget();
    // gaps.md W1: a WSL context runs only the WSL Git of its bound distro, and a Windows context only a Windows Git.
    const wsl = wslGits.get(context.gitInstallationId);
    const parts = wslParts(bound.path);
    if ((parts === null) !== (wsl === undefined) || (wsl && wslBound.get(context.bootstrapId)?.guid !== wsl.guid)) throw new RunnerRefusal("INVALID_REQUEST", "WSL context");
    return { program, cwd: bound.path, wsl };
  }

  // Contract §11 "Process launch". Only the fixture isolation of `wslGlobalConfig` and `wslLocalePath` reaches Linux.
  function wslEnvironment(): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [name, value] of Object.entries(options.environment)) {
      if (!["WSL_UTF8", "WSLENV", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "XDG_CONFIG_HOME", "XDG_STATE_HOME", "LOCPATH"].includes(name.toUpperCase())) env[name] = value;
    }
    const forwarded: Record<string, string> = {
      ...(options.wslGlobalConfig ? { GIT_CONFIG_GLOBAL: options.wslGlobalConfig, GIT_CONFIG_NOSYSTEM: "1", XDG_CONFIG_HOME: `${options.wslGlobalConfig.slice(0, -"/.gitconfig".length)}/.config`, XDG_STATE_HOME: WSL_STATE_HOME(options.wslGlobalConfig.slice(0, -"/home/.gitconfig".length)) } : {}),
      ...(options.wslLocalePath ? { LOCPATH: options.wslLocalePath } : {}),
    };
    return { ...env, ...forwarded, WSL_UTF8: "1", WSLENV: Object.keys(forwarded).join(":") };
  }

  const wslHead = (distro: string) => ["--distribution", distro, "--cd", "/", "--exec", "/bin/sh", "-c"];

  function wslWrapped(inst: WslInstallation, operationId: string, mode: WslMode, index: string, program: string, args: readonly string[], bind: readonly string[] = []): string[] {
    const n = (wslUnits.get(operationId)?.n ?? 0) + 1;
    wslUnits.set(operationId, { inst, n });
    OWN_SCOPE_OPERATIONS.add(operationId);
    const unit = `arbareto-${operationId}-${n}.scope`;
    return [...wslHead(inst.distro), WSL_TEXTS.wrapper, "sh", ...bind, unit, mode, index, inst.systemdRun, inst.systemctl, inst.setsid, inst.noexpand ? "1" : "", program, ...args];
  }

  // Starts the anchor of a WSL mutation or submodule update before its first Git process, in the operation's process set.
  function wslAnchor(operationId: string, inst: WslInstallation): WslAnchor {
    const existing = wslAnchors.get(operationId);
    if (existing) return existing;
    const proc = Bun.spawn([WSL_EXE, ...wslHead(inst.distro), WSL_TEXTS.anchor, "sh", inst.systemctl, operationId], {
      cwd: wslDirectory,
      env: wslEnvironment(),
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
    });
    const own = running.get(operationId) ?? new Set();
    running.set(operationId, own.add(proc as unknown as Subprocess));
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let buffered = "";
    const waiting: ((line: [number | null, number | null] | null) => void)[] = [];
    // After the anchor stdout ends, no answer can come.
    let ended = false;
    const anchor: WslAnchor = {
      proc,
      last: null,
      ask: () => {
        if (ended) return Promise.resolve(null);
        const answer = new Promise<[number | null, number | null] | null>((resolve) => waiting.push(resolve));
        proc.stdin.write("\n");
        void proc.stdin.flush();
        return answer;
      },
      close: () => void proc.stdin.end(),
    };
    void (async () => {
      for (;;) {
        const chunk = await reader.read().catch(() => ({ done: true, value: undefined }));
        if (chunk.done) break;
        buffered += decoder.decode(chunk.value);
        for (let nl = buffered.indexOf("\n"); nl >= 0; nl = buffered.indexOf("\n")) {
          const line = buffered.slice(0, nl);
          const m = /^(\d+) (\d+|-)$/.exec(line);
          buffered = buffered.slice(nl + 1);
          if (line === "- -") {
            waiting.shift()?.([null, null]);
            continue;
          }
          if (!m) continue;
          anchor.last = [Number(m[1]), m[2] === "-" ? null : Number(m[2])];
          waiting.shift()?.(anchor.last);
        }
      }
      ended = true;
      for (const resolve of waiting.splice(0)) resolve(null);
    })();
    wslAnchors.set(operationId, anchor);
    return anchor;
  }

  // gaps.md W4: one identity probe per request through the wrapper in `probe` mode, with one output line per path.
  // An injected path takes its seam result. A path outside the distro of the installation gets the refusal alone.
  function wslIdentities(operationId: string, inst: WslInstallation, paths: readonly string[]): WslIdentityReply[] {
    const linux = paths.map((path) => {
      const parts = wslParts(path);
      return !inject.wslStat.has(path) && parts && parts.distro.toLowerCase() === inst.distro.toLowerCase() ? parts.linux : null;
    });
    const probed = linux.filter((p): p is string => p !== null);
    let lines: string[] = [];
    if (probed.length > 0) {
      const result = wslExec(wslWrapped(inst, operationId, "probe", "", "/bin/sh", ["-c", IDENTITY_TEXT, "sh", WSL_STAT, WSL_PERL, ...probed]), { env: wslEnvironment() });
      // A missing start byte fails every probed path, as in the shell.
      const out = result.exitCode === 0 ? started(result.bytes) : null;
      const text = out === null ? "" : new TextDecoder().decode(out);
      lines = text.endsWith("\n") ? text.slice(0, -1).split("\n") : [];
      if (lines.length !== probed.length) lines = [];
    }
    let next = 0;
    return paths.map((path, i) => {
      const injected = inject.wslStat.get(path);
      let reply: WslIdentityReply;
      if (injected === "absent") reply = { code: "UNSUPPORTED_REPOSITORY", reason: "absent" };
      else if (injected) reply = classifyIdentity(inst.guid, injected.inode.trimEnd(), injected.fileSystem.trimEnd());
      else reply = linux[i] === null ? { code: "UNSUPPORTED_REPOSITORY" } : identityLine(inst.guid, lines[next++]);
      wslIdentityLog.push({ path, reply });
      return reply;
    });
  }

  // The Linux forms of the three roots, or null for a root outside the distro of the installation.
  function linuxRoots(inst: WslInstallation, roots: Roots): string[] | null {
    const linux = ROOT_ORDER.map((name) => wslParts(roots[name]));
    return linux.some((parts) => !parts || parts.distro.toLowerCase() !== inst.distro.toLowerCase()) ? null : linux.map((parts) => parts!.linux);
  }

  // gaps.md W3: the fixed Perl probe through the wrapper in `probe` mode. The three roots go as Linux paths.
  // The first argument holds the read bits of `wsl.rs` `file_facts_command`: `digest` 1, `detail` 2, `stream` 4, `large` 8. A stream gets the sha256sum path.
  // With `index`, the probe also gets the sha256sum path and the shared hash, and gives the index result (contract §6 "Index digest in a read").
  // The shell runs a size pass before a stream for the size-rule deadline. The double has no such deadline, so it runs the digest pass only.
  function wslFileFacts(operationId: string, inst: WslInstallation, roots: Roots, digest: boolean, files: FileFactsRequest["files"], index?: { sharedIndex?: string }, read: WslFactRead = {}): { facts: FileFact[]; index?: WslIndexResult } {
    const entries: FactEntry[] = files.map(({ root, path }) => ({ root: ROOT_ORDER.indexOf(root) as 0 | 1 | 2, path: [...path] }));
    const failed = { kind: "error", component: 0, code: "other-error" } as const;
    const linux = linuxRoots(inst, roots);
    if (linux === null) return { facts: mapFacts(null, entries, digest), ...(index ? { index: failed } : {}) };
    const extra = read.stream ? [inst.sha256sum] : index ? [inst.sha256sum, ...(index.sharedIndex === undefined ? [] : [index.sharedIndex])] : [];
    const bits = (digest ? 1 : 0) | (read.detail ? 2 : 0) | (read.stream ? 4 : 0) | (read.large ? 8 : 0);
    const args = ["-e", FACTS_TEXT, "--", String(bits), ...linux, ...extra];
    const result = wslExec(wslWrapped(inst, operationId, "probe", "", WSL_PERL, args), { env: wslEnvironment(), input: factsInput(entries) });
    const out = result.exitCode === 0 ? started(result.bytes) : null;
    if (!index) return { facts: mapFacts(out === null ? null : parseFactRecords(out, read), entries, digest, read) };
    const parsed = out === null ? null : parseIndexedFacts(out, entries.length, index.sharedIndex !== undefined, read);
    // A failed fact check fails the index too, as in the shell.
    const facts = parsed === null ? null : checkFacts(parsed.records, entries, digest, read);
    return facts === null ? { facts: mapFacts(null, entries, digest), index: failed } : { facts, index: parsed!.index };
  }

  // Contract §6 "WSL file work": the fixed Perl text through the wrapper in `probe` mode, with the same records as the shell.
  function wslFilesWalk(operationId: string, inst: WslInstallation, roots: Roots, request: WslFilesCall): WslFileResult[] {
    const linux = linuxRoots(inst, roots);
    if (linux === null) return wslFilesResults(null, new Uint8Array(), request);
    // Feature 023 contract Δ6: the plan modes have their own text and read no root.
    const plan = request.mode === "rebasePlan" || request.mode === "rebasePlanRemove";
    // Feature 020 contract Δ6: `template` has its own text too. It gets the worktree root, Git, and the expected path.
    const args = plan
      ? ["-e", perlText("rebasePlan"), "--", request.mode]
      : request.mode === "template"
        ? ["-e", perlText("template"), "--", linux[0]!, inst.git, request.expected]
        : ["-e", WSL_FILES_TEXT, "--", request.mode, ...linux, inst.git, inst.sha256sum];
    const result = wslExec(wslWrapped(inst, operationId, "probe", "", WSL_PERL, args), { env: wslEnvironment(), input: wslFilesInput(request) });
    const out = started(result.bytes);
    return wslFilesResults(out === null ? null : result.exitCode, out ?? result.bytes, request);
  }

  // ---- Feature 005 WSL `fileDelete`, `fileReplace`, and `shadow` (contract Δ6, Δ11) ----

  // Mirrors `src-tauri/src/wsl.rs:1805` `files_perl`: the `wslFiles` text in `mode` through the wrapper in mode `probe`, the three Linux roots,
  // the Git and `sha256sum` programs, and NUL-ended tokens on stdin. A request checks the command line (process_requests.rs:1407); an internal run does not.
  function wslFilesCommand(inst: WslInstallation, operationId: string, mode: "delete" | "replace" | "scratch" | "destination" | "tempRemove" | "move", roots: readonly string[], tokens: readonly string[], request = true): { args: string[]; input: Uint8Array } {
    const args = wslWrapped(inst, operationId, "probe", "", WSL_PERL, ["-e", WSL_FILES_TEXT, "--", mode, ...roots, inst.git, inject.wslSha256sum ?? inst.sha256sum]);
    if (request && commandLineUnits(WSL_EXE, args) > WINDOWS_COMMAND_LINE_UNITS) throw new RunnerRefusal("INVALID_REQUEST", "command line");
    return { args, input: Buffer.from(tokens.map((token) => `${token}\0`).join("")) };
  }
  // `src-tauri/src/wsl.rs:1763`: the `scratch` mode reads no root, so the roots are `/`.
  const scratchCommand = (inst: WslInstallation, operationId: string, tokens: string[], request = true) => wslFilesCommand(inst, operationId, "scratch", ["/", "/", "/"], tokens, request);
  const walkBoundMs = () => (inject.deadlineMs ?? GIT_PROCESS_DEADLINE_MS) + BOOTSTRAP_DEADLINE_MS;

  // One `wsl.exe` process in the set of `operationId`, so `closeJob` ends it. `stopped` or the bound ends it too, as the stop Event of `run_walk`
  // (src-tauri/src/wsl.rs:2144) or the deadline of `run_until` (:2140) does. Null: no output.
  async function wslRun(operationId: string, command: { args: string[]; input: Uint8Array }, stopped: Promise<unknown> | null, boundMs: number | null): Promise<WslOut> {
    const proc = Bun.spawn([WSL_EXE, ...command.args], { cwd: wslDirectory, env: wslEnvironment(), stdin: "pipe", stdout: "pipe", stderr: "ignore" });
    const own = running.get(operationId) ?? new Set();
    running.set(operationId, own.add(proc as unknown as Subprocess));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ends = [stopped, boundMs === null ? null : new Promise<void>((resolve) => (timer = setTimeout(resolve, boundMs)))].filter((p) => p !== null).map((p) => p.then(() => null));
    void (async () => {
      proc.stdin.write(command.input);
      await proc.stdin.end();
    })().catch(() => {});
    try {
      const done = Promise.all([new Response(proc.stdout).bytes(), proc.exited]).then(([bytes, exitCode]) => ({ exitCode, bytes }));
      const out = await Promise.race([done, ...ends]);
      if (out === null) proc.kill();
      return out;
    } finally {
      clearTimeout(timer);
      own.delete(proc as unknown as Subprocess);
    }
  }

  // Mirrors `src-tauri/src/process_requests.rs:1680` `remove_wsl_shadow`: `scratch remove` in an internal operation, within the walk bound.
  function removeWslShadow(inst: WslInstallation, name: string): void {
    const operation = crypto.randomUUID();
    const removed = wslRun(operation, scratchCommand(inst, operation, ["remove", name], false), null, walkBoundMs()).then(() => {});
    wslRemovals.add(removed);
    void removed.finally(() => wslRemovals.delete(removed));
  }

  // Mirrors `src-tauri/src/process_requests.rs:1707` `sweep_wsl_shadows`: in an internal operation, `scratch sweep`, then `scratch remove` of each leftover.
  async function sweepWslShadows(inst: WslInstallation, live: ReadonlySet<string>): Promise<void> {
    const operation = crypto.randomUUID();
    const swept = wslScratchReply(await wslRun(operation, scratchCommand(inst, operation, ["sweep"], false), null, walkBoundMs()), "sweep");
    if (swept.result !== "swept") return;
    for (const name of swept.names) {
      if (!name.startsWith(WSL_SHADOW_PREFIX) || !leftoverShadow(name.slice(WSL_SHADOW_PREFIX.length), live.has(name))) continue;
      await wslRun(operation, scratchCommand(inst, operation, ["remove", name], false), null, walkBoundMs());
    }
  }

  // Mirrors `src-tauri/src/process_requests.rs:1611` to `:1675`: the `live` names and the create unit at the request, then in the walk the sweep and `scratch create`.
  // A stop or the deadline gives `error other-error` (`shadow_deadline`, :4385). A folder that the create made then is a leftover of the next sweep.
  async function wslShadow(operationId: string, inst: WslInstallation, name: string): Promise<ShadowReply> {
    const live = new Set([...shadows.values()].flatMap((s) => ("wsl" in s ? [s.name] : [])));
    const command = scratchCommand(inst, operationId, ["create", name]);
    const ended = await walk(
      new AbortController().signal,
      async (stopped) => {
        let stop = false;
        void stopped.then(() => (stop = true));
        await sweepWslShadows(inst, live);
        return stop ? null : wslRun(operationId, command, stopped, null);
      },
      "shadow",
    );
    if (ended === null || "stop" in ended) return { result: "error", code: "other-error" };
    const created = wslScratchReply(ended, "create");
    if (created.result === "error") return created;
    if (created.result !== "created") return { result: "error", code: "other-error" };
    const shadowId = crypto.randomUUID();
    shadows.set(shadowId, { operationId, wsl: inst, name });
    return { shadowId };
  }

  // ---- Feature 008 WSL `fileReplace` `working` and `tempRemove` (contract Δ6, Δ11, plan.md D9) ----

  // Mirrors `src-tauri/src/process_requests.rs` `file_replace_working` for a WSL Git: a first name `.git` in any ASCII case, a path below a Git root,
  // other `folders` than the names before the last one, and Windows facts give INVALID_REQUEST. Then `wsl.rs` `working_command` runs in the walk.
  // The process can rename inside the walk, so a stop or the deadline gives `interrupted`. The Perl reply `invalid` (a folder with a Git root identity) is INVALID_REQUEST.
  async function wslWorking(inst: WslInstallation, repository: Repository, names: string[], request: WorkingReplaceRequest, signal: AbortSignal): Promise<WorkingReplaceReply | WalkStop> {
    const { gitInstallationId: _git, ...roots } = repository;
    if (asciiLower(names[0]!) === ".git" || [roots.gitDirectory, roots.commonDirectory].some((root) => below(root, request.path) !== null)) throw new RunnerRefusal("INVALID_REQUEST", "fileReplace Git directory");
    const folders = request.folders ?? [];
    if (folders.length >= names.length || !Bun.deepEquals(names.slice(names.length - 1 - folders.length, -1), folders)) throw new RunnerRefusal("INVALID_REQUEST", "fileReplace folders");
    const linux = linuxRoots(inst, roots) ?? invalidRequest("WSL roots");
    const f = request.facts;
    let state: string[];
    if (request.expected === "absent") state = ["absent", request.gitMode === "100755" ? "100755" : "100644"];
    else if (f !== "absent" && "mode" in f) state = ["present", String(request.expected.size), request.expected.sha256, String(f.mode), String(f.uid), String(f.gid), String(f.links)];
    else throw new RunnerRefusal("INVALID_REQUEST", "WSL facts");
    const content = request.bytes !== undefined ? ["bytes", Buffer.from(request.bytes, "base64").toString("hex")] : ["source", request.source!.name, String(request.source!.size), request.source!.sha256];
    const tokens = ["0", "0", String(names.length), ...names, "working", ...state, String(folders.length), ...folders, ...content];
    const command = wslFilesCommand(inst, request.operationId, "replace", linux, tokens);
    const ended = await walk(signal, (stopped) => wslRun(request.operationId, command, stopped, null), "fileReplace");
    if (ended !== null && "stop" in ended) return { result: "interrupted" };
    const reply = wslWorkingReply(ended, folders);
    if (reply === "invalid") throw new RunnerRefusal("INVALID_REQUEST", "fileReplace Git directory identity");
    return reply;
  }

  // Mirrors `process_requests.rs` `temp_remove` and `wsl.rs` `temp_remove_command` for a WSL Git. A stop or the deadline gives `interrupted`.
  async function wslTempRemove(inst: WslInstallation, repository: Repository, request: TempRemoveRequest, signal: AbortSignal): Promise<TempRemoveReply | WalkStop> {
    const { gitInstallationId: _git, ...roots } = repository;
    const linux = linuxRoots(inst, roots) ?? invalidRequest("WSL roots");
    const command = wslFilesCommand(inst, request.operationId, "tempRemove", linux, [request.name, String(request.expected.size), request.expected.sha256]);
    const ended = await walk(signal, (stopped) => wslRun(request.operationId, command, stopped, null), "tempRemove");
    if (ended !== null && "stop" in ended) return { result: "interrupted" };
    const t = wslRecords(ended, WSL_DELETE_OUTPUT_BYTES);
    if (t?.length === 1 && (t[0] === "removed" || t[0] === "stale" || t[0] === "absent")) return { result: t[0] };
    if (t?.length === 2 && t[0] === "error" && WSL_FACT_ERRORS.includes(t[1]!)) return { result: "error", code: t[1] as FileFactError };
    return { result: "interrupted" };
  }

  // Test end: ends every scope of an operation that this double started.
  function endWslScopes(operationId: string): void {
    const inst = wslUnits.get(operationId)?.inst;
    if (!inst) return;
    wslExec(["--distribution", inst.distro, "--cd", "/", "--exec", inst.systemctl, "--user", "kill", "--signal=SIGKILL", "--", `arbareto-${operationId}-*.scope`]);
  }

  // Mirrors `src-tauri/src/git_env.rs` `child_environment`. Windows variable names ignore case.
  function environment(call: GitCall): Record<string, string> {
    const policy = Object.hasOwn(POLICIES, call.environmentPolicy) ? POLICIES[call.environmentPolicy] : undefined;
    const env = policyEnvironment(call, policy);
    if (policy?.planVariable !== undefined) env[policy.planVariable] = rebasePlanFolder(call);
    return env;
  }

  // Mirrors `src-tauri/src/rebase_plan.rs` `hold` and, without the program, `check`: the folder `<launch>/rebase-plans/<planId>` must exist with no link in it, and its `meta.json` must name
  // the plan and the Git directory of the registered repository. The shell replaces `editor.sh` from its embedded copy.
  function rebasePlanFolder(call: GitCall, program = true): string {
    const planId = call.planId!;
    const folder = join(rebasePlans, planId);
    for (const part of [rebasePlans, folder]) {
      const st = lstatSync(part, { throwIfNoEntry: false });
      if (st === undefined || !st.isDirectory() || st.isSymbolicLink()) throw new RunnerRefusal("INVALID_REQUEST", "rebase plan folder");
    }
    const context = call.context as { repositoryId: string };
    const file = join(folder, "meta.json");
    // The strict decoder of the shell. So a run test also proves that the shell can read the file of the service.
    const decoded = existsSync(file) ? decodeStrictJson(readFileSync(file)) : null;
    const meta = decoded?.ok && isObject(decoded.value) ? decoded.value : {};
    if (meta.planId !== planId || meta.gitDirectory !== repositories.get(context.repositoryId)?.gitDirectory) throw new RunnerRefusal("INVALID_REQUEST", "rebase plan repository");
    if (program) writeFileSync(join(folder, "editor.sh"), REBASE_PROGRAM);
    return folder.replaceAll("\\", "/");
  }

  function policyEnvironment(call: GitCall, policy: Policy | undefined): Record<string, string> {
    if (!policy || (call.transaction && !policy.indexFileVariable)) throw new RunnerRefusal("INVALID_REQUEST", "environment policy");
    const removed = new Set([...policy.remove, ...Object.keys(policy.set)].map((n) => n.toUpperCase()));
    const prefixes = policy.removePrefixes.map((p) => p.toUpperCase());
    const env: Record<string, string> = {};
    for (const [name, value] of Object.entries(options.environment)) {
      const upper = name.toUpperCase();
      if (!removed.has(upper) && !prefixes.some((p) => upper.startsWith(p))) env[name] = value;
    }
    Object.assign(env, policy.set);
    if (call.transaction && policy.indexFileVariable) env[policy.indexFileVariable] = call.transaction.indexFile;
    return env;
  }

  // Contract §6 "Completion signal". Until `exit`, the drain forwards every byte. At `exit`, it forwards the bytes that the pipe holds, then discards the rest until end-of-file.
  // `held` returns a promise while a barrier holds the stream.
  function drain(pipe: InboundPipe, forward: (chunk: Uint8Array) => void, held: () => Promise<unknown> | null) {
    // `exit` sets the budget from a closure, so the type stays wide.
    let budget = null as number | null;
    let forwarded = () => {};
    const done = new Promise<void>((resolve) => (forwarded = resolve));
    const buffer = new Uint8Array(NATIVE_CHUNK_BYTES);
    const loop = (async () => {
      let forwarding = true;
      try {
        for (;;) {
          if (forwarding && budget === 0) {
            forwarding = false;
            forwarded();
          }
          const barrier = forwarding ? held() : null;
          if (barrier) {
            await barrier;
            continue;
          }
          const available = peekPipe(pipe);
          if (available === null) break;
          if (available === 0) {
            if (disposed) break;
            await Bun.sleep(POLL_MS);
            continue;
          }
          const limit = forwarding && budget !== null ? budget : buffer.length;
          const read = readPipe(pipe, buffer.subarray(0, Math.min(available, limit)));
          if (forwarding) {
            if (budget !== null) budget -= read;
            forward(buffer.slice(0, read));
          }
          // The shell reads each pipe on its own thread. A yield per chunk lets the exit, the deadline, and the other pipe run.
          await new Promise((resolve) => setImmediate(resolve));
        }
      } finally {
        forwarded();
        closePipe(pipe);
      }
    })();
    drains.add(loop);
    void loop.finally(() => drains.delete(loop));
    return {
      exit: () => {
        budget ??= peekPipe(pipe) ?? 0;
      },
      done,
    };
  }

  // Starts one process after the start barriers and drains it as the shell does. `wrapped`: a WSL process of the §11 wrapper.
  async function execute(call: GitCall, argv: string[], cwd: string, env: Record<string, string>, recorded?: RecordedCall, wrapped = false): Promise<GitExit> {
    for (let held = holding(startBarriers, call); held; held = holding(startBarriers, call)) await held.promise;
    if (closing) throw unknownTarget();
    call.signal.throwIfAborted();
    // Contract §6 "Channel frames": the service sends the run `cancel` at the abort. `callsBefore` orders it against the recorded calls.
    const cancel = () => cancels.push({ operationId: call.operationId, callsBefore: calls.length });
    call.signal.addEventListener("abort", cancel, { once: true });
    // Abort, a kill, and closeJob stop the call. A stopped call leaves the stdout barrier.
    const stopped = gate();
    let halted = false;
    const halt = () => {
      halted = true;
      stopped.open();
    };
    const own = halts.get(call.operationId) ?? new Set<() => void>();
    halts.set(call.operationId, own.add(halt));
    call.signal.addEventListener("abort", halt, { once: true });
    const cancelJob = () => cancelRun(call.operationId);
    call.signal.addEventListener("abort", cancelJob, { once: true });
    const heldStdout = () => {
      const barrier = halted ? null : holding(stdoutBarriers, call);
      return barrier && Promise.race([barrier.promise, stopped.promise]);
    };
    let leave = () => {};
    try {
      const refused = inject.refuse?.(call);
      if (refused !== undefined) throw new RunnerRefusal(refused, "injected");
      const exitCode = inject.exit?.({ arguments: call.arguments });
      const injectedErr = inject.stderr?.({ operationId: call.operationId, arguments: call.arguments });
      if (exitCode !== undefined && injectedErr === undefined) return { exitCode, activeDescendants: 0 };
      const injected = inject.stdout?.({ operationId: call.operationId, arguments: call.arguments, input: call.input });
      if (injected === undefined && injectedErr === undefined) return await spawn(call, argv, cwd, env, recorded, halt, heldStdout, wrapped);
      leave = joinJob(call.operationId, halt);
      for (let at = 0; injectedErr !== undefined && at < injectedErr.length && !halted; at += NATIVE_CHUNK_BYTES) {
        const chunk = injectedErr.subarray(at, at + NATIVE_CHUNK_BYTES);
        call.stderr.push(chunk);
        recorded?.stderr?.push(chunk);
        if (diagnostics.add(call, chunk.length)) cancelRun(call.operationId);
        await new Promise((resolve) => setImmediate(resolve));
      }
      const bytes = injected ?? new Uint8Array();
      // Contract §5 "Native stdout/stderr chunk": at most 64 KiB in one chunk.
      for (let at = 0; at < bytes.length && !halted; at += NATIVE_CHUNK_BYTES) {
        for (let barrier = heldStdout(); barrier; barrier = heldStdout()) await barrier;
        if (halted) break;
        call.stdout.push(bytes.subarray(at, at + NATIVE_CHUNK_BYTES));
        // Contract §6 `stop`: a limited stdout ends only this call.
        if (call.stdout.limited && stopsAtBound(call.environmentPolicy)) halt();
        await new Promise((resolve) => setImmediate(resolve));
      }
      // src/git-service/native-runner.ts: each exit after the operation stderr bound carries `diagnosticLimit`.
      return { exitCode: halted ? null : exitCode === undefined ? 0 : exitCode, activeDescendants: 0, ...(diagnostics.reached(call) ? { diagnosticLimit: true as const } : {}) };
    } finally {
      leave();
      call.signal.removeEventListener("abort", halt);
      call.signal.removeEventListener("abort", cancelJob);
      call.signal.removeEventListener("abort", cancel);
      own.delete(halt);
    }
  }

  async function spawn(
    call: GitCall,
    argv: string[],
    cwd: string,
    env: Record<string, string>,
    recorded: RecordedCall | undefined,
    halt: () => void,
    heldStdout: () => Promise<unknown> | null,
    wrapped: boolean,
  ): Promise<GitExit> {
    const pipes = [createInboundPipe(NATIVE_CHUNK_BYTES), createInboundPipe(NATIVE_CHUNK_BYTES)];
    let proc: Subprocess<"pipe", "ignore", "ignore">;
    try {
      proc = Bun.spawn(argv, {
        cwd,
        env,
        stdin: "pipe",
        stdout: Bun.file(pipes[0].name),
        stderr: Bun.file(pipes[1].name),
      }) as unknown as Subprocess<"pipe", "ignore", "ignore">;
    } catch {
      pipes.forEach(closePipe);
      throw new RunnerRefusal("PROCESS_OWNERSHIP_FAILED");
    }
    // A WSL call keeps its own end path: a killed `wsl.exe` ends its scopes (contract §11). It gets no Job.
    let tree: ReturnType<typeof ownTree> | undefined;
    try {
      if (argv[0] !== WSL_EXE) tree = ownTree(proc.pid);
    } catch (error) {
      proc.kill();
      pipes.forEach(closePipe);
      throw error;
    }
    if (tree) trees.set(proc, tree);
    spawned++;
    const own = running.get(call.operationId) ?? new Set();
    running.set(call.operationId, own.add(proc));
    // Contract §6 "Console and input": stdin closes after the bounded input, or at once.
    void (async () => {
      if (call.input?.length) proc.stdin.write(call.input);
      await proc.stdin.end();
    })().catch(() => {});

    let killed = false;
    let stopped = false;
    let expired: GitExit["deadline"];
    // Contract §6 and §11: the shell closes the Job at a run `cancel`, a deadline, and the stderr bound, with every descendant.
    const kill = () => {
      halt();
      if (killed) return;
      killed = true;
      tree?.end();
      proc.kill();
    };
    // Contract §6 `stop`: the shell ends only this process. Its descendants stay, as after an exit by itself. A process that already ended keeps its exit code.
    const stop = () => {
      halt();
      if (killed || stopped || proc.exitCode !== null) return;
      stopped = true;
      proc.kill();
      if (tree) stoppedTrees.set(call.operationId, (stoppedTrees.get(call.operationId) ?? new Set()).add(tree));
    };
    const leave = joinJob(call.operationId, kill);
    // `watch` and the activity sink of src-tauri/src/process_requests.rs close the operation Job at a deadline and at an inactivity end.
    const expire = (reason: NonNullable<GitExit["deadline"]>) => {
      expired ??= reason;
      kill();
      cancelRun(call.operationId);
    };
    const shorter = (limit: number, injected: number | null | undefined) => Math.min(limit, injected ?? limit);
    // Contract §6 "Process fields": a `network` request has an inactivity limit and a ceiling, every other request a deadline.
    const limits = call.limits;
    const network = "inactivityMs" in limits ? limits : null;
    // Feature 004 contract Δ6: a `mergetool` run carries the ceiling alone.
    const timer =
      "ceilingMs" in limits
        ? setTimeout(() => expire("ceiling"), shorter(limits.ceilingMs, inject.limits.ceilingMs))
        : setTimeout(() => expire("deadline"), shorter(limits.deadlineMs, inject.deadlineMs));
    // The exit can reach the loop before a due timer callback. A test-injected deadline then still ends the call.
    const injectedEnd = "ceilingMs" in limits || inject.deadlineMs == null ? null : performance.now() + shorter(limits.deadlineMs, inject.deadlineMs);
    // Contract §6 "Activity and stall notice": only a call with `stallMs` gets activity events, and only at a state change.
    const stallMs = call.limits.stallMs === undefined ? undefined : shorter(call.limits.stallMs, inject.limits.stallMs);
    let inactivity: ReturnType<typeof setTimeout> | undefined;
    let stall: ReturnType<typeof setTimeout> | undefined;
    let stalled = false;
    let exited = false;
    // Contract §6 "Unknown sample": idle time counts only between known samples. undefined: no sample yet. null: the last sample was unknown.
    let sum: number | null | undefined;
    // Restarts idle time at 0. A stalled call stays stalled.
    const rebase = () => {
      clearTimeout(inactivity);
      clearTimeout(stall);
      if (sum === null) return;
      if (network) inactivity = setTimeout(() => expire("inactivity"), shorter(network.inactivityMs, inject.limits.inactivityMs));
      if (stallMs === undefined || stalled) return;
      stall = setTimeout(() => {
        stalled = true;
        call.onActivity?.("stalled");
      }, stallMs);
    };
    const touch = () => {
      if (exited) return;
      if (stalled) {
        stalled = false;
        call.onActivity?.("active");
      }
      rebase();
    };
    // An unknown sum stops idle time, and the next known sum is the new base.
    const sample = (next: number | null) => {
      if (exited) return;
      const last = sum;
      sum = next;
      if (next === null || last === null) rebase();
      else if (last !== undefined && last !== next) touch();
    };
    touch();
    samples.set(call, sample);
    call.signal.addEventListener("abort", kill, { once: true });
    // Mirrors `src-tauri/src/process_requests.rs` `read_stream`: the first stdout chunk of a wrapped run loses its start byte.
    let first: number | undefined;
    const streams = [
      drain(
        pipes[0],
        (chunk) => {
          let data = chunk;
          if (wrapped && first === undefined) {
            first = chunk[0];
            if (first === STARTED || first === UNBOUND) data = chunk.subarray(1);
          }
          if (data.length === 0) return;
          touch();
          call.stdout.push(data);
          if (call.stdout.limited && stopsAtBound(call.environmentPolicy)) stop();
        },
        heldStdout,
      ),
      drain(
        pipes[1],
        (chunk) => {
          touch();
          call.stderr.push(chunk);
          recorded?.stderr?.push(chunk);
          if (diagnostics.add(call, chunk.length)) cancelRun(call.operationId);
        },
        () => null,
      ),
    ];

    await proc.exited;
    leave();
    if (injectedEnd !== null && performance.now() >= injectedEnd) expire("deadline");
    exited = true;
    samples.delete(call);
    for (const t of [timer, inactivity, stall]) clearTimeout(t);
    call.signal.removeEventListener("abort", kill);
    own.delete(proc);
    const usage = proc.resourceUsage();
    if (usage && recorded) recorded.cpuMicros = Number(usage.cpuTime.total);
    for (const stream of streams) stream.exit();
    await Promise.all(streams.map((s) => s.done));
    scan(call.operationId);
    // Mirrors `src-tauri/src/process_requests.rs` `watch`: a wrapped process that ended by itself without the start byte did not start in its scope.
    const exitCode = killed || stopped ? null : proc.exitCode;
    if (wrapped && first !== STARTED && exitCode !== null && expired === undefined) throw first === UNBOUND ? unbound() : new RunnerRefusal("PROCESS_OWNERSHIP_FAILED", "no start byte");
    return {
      exitCode,
      // Contract §6: a closed Job gives no count.
      activeDescendants: killed ? null : live((r) => r.operationId === call.operationId).length,
      ...(expired ? { deadline: expired } : {}),
      ...(diagnostics.reached(call) ? { diagnosticLimit: true as const } : {}),
    };
  }

  // The last anchor count of each WSL mutation with this tag (contract §11 "Process ownership").
  const wslLingering = (tag: string) => [...wslAnchors].filter(([op]) => tags.get(op) === tag).reduce((sum, [, a]) => sum + (a.proc.exitCode === null ? (a.last?.[0] ?? 0) : 0), 0);

  function endAnchor(operationId: string): void {
    wslAnchors.get(operationId)?.proc.kill();
    wslAnchors.delete(operationId);
  }

  async function registerWsl(request: RegisterWslCall): Promise<RegisterReply> {
    const fields = Object.keys(request).sort().join(",");
    const ids = [request.operationId, request.bootstrapId, request.gitInstallationId].every(isIdentifier);
    if (fields !== "bootstrapId,confirm,gitInstallationId,operationId" || !ids || typeof request.confirm !== "boolean") throw new RunnerRefusal("INVALID_REQUEST", "WSL register");
    const bound = contexts.get(request.bootstrapId);
    if (inactive.has(request.operationId) || bound?.kind !== "repositoryDiscovery" || (bound.owner ?? request.operationId) !== request.operationId) throw unknownTarget();
    const facts = wslBound.get(request.bootstrapId);
    if (!facts || issued.has(request.gitInstallationId)) throw new RunnerRefusal("INVALID_REQUEST", "WSL register");
    bound.owner = request.operationId;
    const { version, gitIdentity, ...inst } = facts;
    if (!request.confirm) {
      // Mirrors `register_wsl`: only a saved match in the shell's own settings admits `confirm: false` (contract §11 "Git per distro").
      const saved = wslSaved.get(inst.guid);
      if (saved?.git !== inst.git || saved.version !== version || saved.gitIdentity !== gitIdentity) throw new RunnerRefusal("INVALID_REQUEST", "WSL register");
    } else {
      // The native confirmation shows the distro, the Git path, and the version. Cancel is its default (contract §11).
      wslConfirmations.push({ distro: inst.distro, path: inst.git, version });
      if (inject.wslConfirm === "declined") return { result: "declined" };
      wslSaved.set(inst.guid, { distro: inst.distro, git: inst.git, version, gitIdentity });
    }
    issued.add(request.gitInstallationId);
    gits.set(request.gitInstallationId, inst.git);
    wslGits.set(request.gitInstallationId, inst);
    return { result: "approved" };
  }

  async function start(call: GitCall, recorded: RecordedCall): Promise<GitExit> {
    checkCall(call);
    const target = resolveTarget(call.operationId, call.context, call.arguments);
    if (!target.wsl) {
      if (call.script) throw new RunnerRefusal("INVALID_REQUEST", "script needs a WSL Git");
      const env = environment(call);
      // Feature 005 contract Δ6, as `src-tauri/src/process_requests.rs` sets it: `GIT_INDEX_FILE` names `<cwd>\.git\index` or `<cwd>\.git\exclude.index`,
      // and `GIT_DIR=.git`, so `git init` makes a repository with a work tree (T030 F14). An inherited `GIT_CONFIG_GLOBAL` or `GIT_CONFIG_SYSTEM` goes,
      // and both name the empty file of the shadow folder (F15). `environment` already drops an inherited `GIT_DIR` and `GIT_INDEX_FILE`, as `child_environment` does.
      if (call.context.contextKind === "ignorePreview") {
        for (const key of Object.keys(env)) if (["GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM"].includes(key.toUpperCase())) delete env[key];
        env.GIT_INDEX_FILE = join(target.cwd, ".git", call.context.shadowIndex === "exclude" ? "exclude.index" : "index");
        env.GIT_DIR = ".git";
        env.GIT_CONFIG_GLOBAL = env.GIT_CONFIG_SYSTEM = join(target.cwd, "..", SHADOW_CONFIG);
      }
      if (commandLineUnits(target.program, call.arguments) > WINDOWS_COMMAND_LINE_UNITS) throw new RunnerRefusal("INVALID_REQUEST", "command line");
      if (call.context.contextKind === "repositoryDiscovery") revalidate(call.context.bootstrapId);
      if ("repositoryId" in call.context) {
        const holder = gitHolder(target.cwd, gitIdentities.get(call.context.repositoryId)!);
        if (dirname(holder) !== holder) env.GIT_CEILING_DIRECTORIES = dirname(holder);
      }
      // Feature 004 contract Δ6: the admitted `worktree add` run consumes its binding.
      if (call.context.contextKind === "worktreeAdd") contexts.delete(call.context.bootstrapId);
      return execute(call, [target.program, ...call.arguments], target.cwd, env, recorded);
    }
    // Feature 023 plan.md D11: the Windows record must name the repository. The wrapper derives the folder of the program in the distro.
    if (call.planId !== undefined) rebasePlanFolder(call, false);
    // Contract §11 "Process launch": `--no-lazy-fetch` stays first, and `-C` takes the Linux directory.
    // Feature 002 contract Δ6: a script run gets `/bin/sh`, the script text, and the approved Git from the shell. `checkCall` checked its arguments.
    const run = inject.wslRun?.(call);
    const inst = run === undefined ? target.wsl : { ...target.wsl, systemdRun: run };
    const dir = target.shadow ?? wslParts(target.cwd)?.linux;
    const index = call.transaction ? wslParts(call.transaction.indexFile)?.linux : "";
    if (!dir || index === undefined) throw new RunnerRefusal("INVALID_REQUEST", "WSL path");
    // Feature 005 `src-tauri/src/wsl.rs:535` `shadow_command`: mode `read`, `--git-dir=.git` after `-C`, and the wrapper index `<dir>/.git/<index>`.
    const shadowIndex = call.context.contextKind === "ignorePreview" ? `${dir}/.git/${call.context.shadowIndex === "exclude" ? "exclude.index" : "index"}` : null;
    const identity = "repositoryId" in call.context ? gitIdentities.get(call.context.repositoryId) : undefined;
    const bind = identity !== undefined && "inode" in identity ? ["bind", WSL_STAT, dir, `${identity.inode} ef53:${identity.fileSystemId}`] : [];
    const args = call.script
      ? wslWrapped(inst, call.operationId, SCRIPT_MODES[call.script], "", "/bin/sh", ["-c", WSL_TEXTS[call.script], "sh", inst.git, ...call.arguments])
      : shadowIndex !== null
        ? wslWrapped(inst, call.operationId, "read", shadowIndex, inst.git, ["--no-lazy-fetch", "-C", dir, "--git-dir=.git", ...call.arguments.slice(1)])
        : call.planId !== undefined
          ? wslWrapped(inst, call.operationId, "rebase", "", call.planId, [inst.git, "--no-lazy-fetch", "-C", dir, ...call.arguments.slice(1)], bind)
          : wslWrapped(inst, call.operationId, call.environmentPolicy, index, inst.git, ["--no-lazy-fetch", "-C", dir, ...call.arguments.slice(1)], bind);
    if (commandLineUnits(WSL_EXE, args) > WINDOWS_COMMAND_LINE_UNITS) throw new RunnerRefusal("INVALID_REQUEST", "command line");
    if (call.context.contextKind === "worktreeAdd") contexts.delete(call.context.bootstrapId);
    const anchor = call.environmentPolicy === "mutation" || call.environmentPolicy === "network" ? wslAnchor(call.operationId, inst) : null;
    // Contract §6 "Activity and stall notice": one anchor line each second while a tracked process runs. Any change of the CPU-time sum is activity.
    // A missing answer is an unknown sample.
    const poll =
      anchor && call.limits.stallMs !== undefined
        ? setInterval(() => {
            void anchor.ask().then((answer) => samples.get(call)?.(answer?.[1] ?? null));
          }, 1_000)
        : undefined;
    const exit = await execute(call, [WSL_EXE, ...args], wslDirectory, wslEnvironment(), recorded, true).finally(() => clearInterval(poll));
    await inject.afterWslExit?.(call);
    // The anchor count after the exit of an execution process becomes `activeDescendants`.
    // Without an answer, or with an unknown count, the exit carries no count (contract §6).
    return anchor ? { ...exit, activeDescendants: (await anchor.ask())?.[0] ?? null } : exit;
  }

  // Feature 013: the ended items of each Save as action.
  const saves = new Map<string, number>();
  const saveReply = async <T>(frame: { type: "saveOpen" | "saveWrite" | "saveClose" } & Record<string, unknown>, fallback: () => T): Promise<T> => {
    frames.push(structuredClone(frame));
    if (inactive.has(String(frame.operationId))) throw unknownTarget();
    const injected = await inject.save?.(frame);
    return injected === undefined ? fallback() : (injected as T);
  };

  const runner: GitRunner & SyncRunner & FileToolsRunner = {
    async run(call: GitCall): Promise<GitExit> {
      const context: Record<string, unknown> = typeof call.context === "object" && call.context !== null ? call.context : {};
      const recorded: RecordedCall = {
        at: performance.now(),
        operationId: text(call.operationId),
        contextKind: text(context.contextKind),
        ...(typeof context.repositoryId === "string" ? { repositoryId: context.repositoryId } : {}),
        arguments: Array.isArray(call.arguments) ? [...call.arguments] : [],
        environmentPolicy: text(call.environmentPolicy),
        ...(call.script === undefined ? {} : { script: text(call.script) }),
        ...(typeof call.limits === "object" && call.limits !== null ? { limits: { ...call.limits } } : {}),
        ...(call.input instanceof Uint8Array ? { input: call.input } : {}),
        stderr: [],
      };
      calls.push(recorded);
      if (inject.stall?.(recorded)) call.onActivity?.("stalled");
      inflight.add(call);
      try {
        recorded.exit = await start(call, recorded);
        for (let held = holding(exitBarriers, call); held; held = holding(exitBarriers, call)) await held.promise;
        recorded.durationMs = performance.now() - recorded.at;
        recorded.stdoutLimited = call.stdout.limited;
        // Mirrors `watch` of `src-tauri/src/process_requests.rs`: the destination identity binds only after exit status 0. A failed read binds nothing.
        const peer = call.context.contextKind === "clone" ? contexts.get(call.context.cloneId)?.peer : undefined;
        const discovery = peer === undefined ? undefined : contexts.get(peer);
        if (discovery?.pending && recorded.exit.exitCode === 0 && recorded.exit.deadline === undefined) {
          // bootstrap.rs `bind_clone`: a WSL destination binds no identity here. Its next `wslProbe` binds it.
          if (wslParts(discovery.path) !== null) delete discovery.pending;
          else {
            const identity = readIdentity(discovery.path);
            if (!("code" in identity)) {
              discovery.identity = identity;
              delete discovery.pending;
            }
          }
        }
        return recorded.exit;
      } catch (error) {
        recorded.refused = error instanceof RunnerRefusal ? error.code : error instanceof Error ? error.name : "unknown";
        throw error;
      } finally {
        inflight.delete(call);
      }
    },

    // A refused or stopped request keeps an empty `replies` list.
    async identities(operationId, context, paths, signal) {
      const recorded = { at: performance.now(), operationId: text(operationId), paths: Array.isArray(paths) ? [...paths] : [], replies: [] as unknown[] };
      identityCalls.push(recorded);
      if (!isIdentifier(operationId) || !checkContext(context)) throw new RunnerRefusal("INVALID_REQUEST", "identity context");
      checkIdentityPaths(paths);
      const rejection = paths.map((p) => inject.identityErrors.get(p)).find((e) => e !== undefined);
      if (rejection !== undefined) throw rejection;
      const target = resolveTarget(operationId, context);
      return walk(
        signal,
        () => {
          if (!target.wsl) {
            const replies = paths.map(identityOfWindows);
            recorded.replies = replies;
            return replies;
          }
          const replies = wslIdentities(operationId, target.wsl, paths);
          recorded.replies = replies;
          return replies;
        },
        "identity",
      );
    },

    // src-tauri/src/process_requests.rs `file_facts`: the fields, the target, then the WSL roots. The walk is synchronous, as in the shell.
    // Feature 005 contract Δ6: `content` passes only for a WSL repository, and the `file` fact then adds the bytes that the probe digested.
    async fileFacts(request, signal) {
      checkFileFacts(request);
      const { operationId, contextKind, gitInstallationId, repositoryId } = request;
      resolveTarget(operationId, { contextKind, gitInstallationId, repositoryId });
      const { gitInstallationId: _git, ...roots } = repositories.get(repositoryId)!;
      const files = request.files.map(({ root, path }) => ({ root, path: [...path] }));
      // gaps.md W3: a WSL repository gets the Perl probe of its installation. The double records no read bytes for it.
      const wsl = wslGits.get(gitInstallationId);
      // Contract Δ6: a `detail` request or a request under a revert marker may ask for `stream`, on both routes.
      if (request.stream === true && request.detail !== true && !revertMarked(operationId)) throw new RunnerRefusal("INVALID_REQUEST", "fileFacts stream");
      if (request.content === true && !wsl) throw new RunnerRefusal("INVALID_REQUEST", "content outside WSL");
      return walk(
        signal,
        () => {
          if (wsl) {
            const read = { detail: request.detail === true, stream: request.stream === true, content: request.content === true, large: request.large === true };
            const { facts } = wslFileFacts(operationId, wsl, roots, request.digest, request.files, undefined, read);
            fileFactCalls.push({ operationId, repositoryId, digest: request.digest, files, facts, bytesRead: facts.map(() => 0) });
            return facts;
          }
          const { facts, bytesRead, statuses } = readFileFacts(roots, request.digest, request.files, { detail: request.detail === true, stream: request.stream === true, nameStatus: inject.exactNameStatus ?? undefined });
          fileFactCalls.push({ operationId, repositoryId, digest: request.digest, files, facts, bytesRead, statuses });
          return facts;
        },
        "fileFacts",
        request,
      );
    },

    async lingeringCount(operationId, commonDirectory) {
      if (!isIdentifier(operationId) || !isChannelPath(commonDirectory)) throw new RunnerRefusal("INVALID_REQUEST", "lingering count");
      if (inactive.has(operationId)) throw unknownTarget();
      return live((r) => r.tag === commonDirectory).length + wslLingering(commonDirectory);
    },

    async register(request) {
      if (!("version" in request) && !("repositoryId" in request)) return registerWsl(request);
      const confirm = checkRegister(request) === "confirm";
      const bound = contexts.get(request.bootstrapId);
      if (inactive.has(request.operationId) || !bound || (bound.owner ?? request.operationId) !== request.operationId) throw unknownTarget();
      if ("version" in request) {
        if (bound.kind !== "gitProbe") throw unknownTarget();
        if (issued.has(request.gitInstallationId)) throw new RunnerRefusal("INVALID_REQUEST", "issued ID");
        contexts.delete(request.bootstrapId);
        const reply = confirm ? inject.registerResult : ({ result: "approved" } as const);
        if (reply.result === "approved") {
          issued.add(request.gitInstallationId);
          gits.set(request.gitInstallationId, bound.path);
        }
        return reply;
      }
      if (bound.kind !== "repositoryDiscovery" || !gits.has(request.gitInstallationId)) throw unknownTarget();
      if (issued.has(request.repositoryId)) throw new RunnerRefusal("INVALID_REQUEST", "issued ID");
      await inject.holdRegister?.(request);
      const { worktreeRoot, gitDirectory, commonDirectory, gitInstallationId } = request;
      const parts = wslParts(bound.path);
      if (parts) {
        // gaps.md W1: the three paths lie in the bound distro, the Git is the WSL Git of the bound GUID, and the context identity reads again.
        const facts = wslBound.get(request.bootstrapId);
        const wsl = wslGits.get(gitInstallationId);
        const prefix = `\\\\wsl.localhost\\${facts?.distro}\\`;
        if (!facts || !wsl || wsl.guid !== facts.guid || ![worktreeRoot, gitDirectory, commonDirectory].every((p) => p.startsWith(prefix))) throw new RunnerRefusal("INVALID_REQUEST", "WSL register");
        const [now, git] = wslIdentities(request.operationId, wsl, [bound.path, gitDirectory]);
        if (!sameIdentity(now, facts.identity) || "code" in git!) {
          contexts.delete(request.bootstrapId);
          wslBound.delete(request.bootstrapId);
          throw unknownTarget();
        }
        gitIdentities.set(request.repositoryId, git!);
      } else {
        const git = readIdentity(gitDirectory);
        if ("code" in git) throw unbound();
        gitIdentities.set(request.repositoryId, git);
      }
      contexts.delete(request.bootstrapId);
      wslBound.delete(request.bootstrapId);
      issued.add(request.repositoryId);
      repositories.set(request.repositoryId, { worktreeRoot, gitDirectory, commonDirectory, gitInstallationId });
      return { result: "approved" };
    },

    // The double has no startup context. So it skips the native rule that limits a startup context move.
    async resolveGit(request) {
      checkResolveGit(request);
      const bound = contexts.get(request.bootstrapId);
      if (inactive.has(request.operationId) || bound?.kind !== "gitProbe" || (bound.owner ?? request.operationId) !== request.operationId) throw unknownTarget();
      if (!statSync(request.executablePath, { throwIfNoEntry: false })?.isFile()) throw new RunnerRefusal("INVALID_REQUEST", "resolved file");
      contexts.delete(request.bootstrapId);
      const bootstrapId = crypto.randomUUID();
      contexts.set(bootstrapId, { kind: "gitProbe", path: request.executablePath, owner: request.operationId });
      return { bootstrapId };
    },

    release(target) {
      checkRelease(target);
      frames.push({ type: "release", ...target });
      if ("repositoryId" in target) {
        repositories.delete(target.repositoryId);
        gitIdentities.delete(target.repositoryId);
        // Feature 004 contract Δ6: the release of a repository ends its `worktreeAdd` contexts.
        for (const [id, context] of contexts) if (context.kind === "worktreeAdd" && context.repositoryId === target.repositoryId) contexts.delete(id);
      } else {
        gits.delete(target.gitInstallationId);
        wslGits.delete(target.gitInstallationId);
      }
    },

    closeJob(operationId) {
      if (!isIdentifier(operationId)) throw new RunnerRefusal("INVALID_REQUEST", "closeJob");
      frames.push({ type: "closeJob", operationId });
      // A killed `wsl.exe` gives its command `SIGHUP`, and the wrapper and anchor traps end the scopes (contract §11).
      for (const proc of running.get(operationId) ?? []) {
        trees.get(proc)?.end();
        proc.kill();
      }
      for (const halt of halts.get(operationId) ?? []) halt();
      endStopped(operationId);
      wslAnchors.delete(operationId);
      end((r) => r.operationId === operationId);
      inactive.add(operationId);
      diagnostics.clear(operationId);
      // Mirrors `close_job` of `src-tauri/src/process_requests.rs`: the end of a clone operation destroys its contexts.
      for (const [id, context] of contexts) if (context.peer !== undefined && context.owner === operationId) contexts.delete(id);
      // Feature 005 contract Δ6: the end of a preview operation removes its shadow folder.
      for (const [id, shadow] of shadows) {
        if (shadow.operationId !== operationId) continue;
        shadows.delete(id);
        dropShadow(shadow);
      }
    },

    async started(frame) {
      checkStarted(frame);
      if (inject.markerFailure) {
        frames.push({ type: "started", ...frame });
        return { failure: inject.markerFailure, folder: recoveryFolder };
      }
      const markerId = crypto.randomUUID();
      frames.push({ type: "started", ...frame, markerId });
      markers.set(markerId, { ...frame });
      tags.set(frame.operationId, frame.commonDirectory);
      return { markerId };
    },

    ended(operationId, endProcesses) {
      if (!isIdentifier(operationId) || typeof endProcesses !== "boolean") throw new RunnerRefusal("INVALID_REQUEST", "ended");
      frames.push({ type: "ended", operationId, endProcesses });
      if (endProcesses) end((r) => r.operationId === operationId);
      // `ended` closes the anchor stdin. The anchor then prints its count each second and exits at 0.
      if (endProcesses) endAnchor(operationId);
      else wslAnchors.get(operationId)?.close();
      inactive.add(operationId);
      diagnostics.clear(operationId);
    },

    resolved(markerId) {
      if (!isIdentifier(markerId)) throw new RunnerRefusal("INVALID_REQUEST", "resolved");
      frames.push({ type: "resolved", markerId });
      markers.delete(markerId);
    },

    // Feature 003 contract Δ6 `pageant`, as T027 states the shell side: `git` starts no process, a missing `plink.exe` gives `failed` with `missing`,
    // and no key file gives `none`. A WSL target is refused. The double starts no Pageant, so the picked key file of a clone gives `ready`.
    async pageant(request): Promise<PageantReply> {
      checkPageant(request);
      frames.push({ type: "pageant", ...request });
      if (inactive.has(request.operationId)) throw unknownTarget();
      let key: string | undefined;
      if ("cloneId" in request) {
        const bound = contexts.get(request.cloneId);
        if (bound?.kind !== "clone") throw unknownTarget();
        own(request.cloneId, request.operationId);
        if (wslParts(bound.path) !== null) throw new RunnerRefusal("INVALID_REQUEST", "WSL pageant");
        key = bound.key;
      } else {
        const repository = repositories.get(request.repositoryId);
        if (repository === undefined) throw unknownTarget();
        if (wslGits.has(repository.gitInstallationId)) throw new RunnerRefusal("INVALID_REQUEST", "WSL pageant");
      }
      const client = inject.sshClient;
      if (client === "git") return { result: "git" };
      if (!statSync(client.plink, { throwIfNoEntry: false })?.isFile()) return { result: "failed", reason: "missing", program: "plink", path: client.plink };
      return { result: key === undefined ? "none" : "ready" };
    },

    // Feature 003 contract Δ6 `destinationFacts`: the OS facts of the bound destination. The request carries no path.
    async destinationFacts(request): Promise<DestinationFactsReply | WorktreeAddFactsReply> {
      checkSyncRequest("destinationFacts", request);
      frames.push({ type: "destinationFacts", ...request });
      // Feature 004 contract Δ6: the review and the run of one `worktree-add` read the binding, so no operation owns it.
      // The reply adds the bound path in Git's form: the Windows path for a Windows Git, and the Linux path for a WSL Git.
      if (!("cloneId" in request)) {
        const bound = contexts.get(request.bootstrapId);
        const repository = bound?.kind === "worktreeAdd" ? repositories.get(bound.repositoryId!) : undefined;
        if (inactive.has(request.operationId) || bound?.kind !== "worktreeAdd" || repository === undefined) throw unknownTarget();
        const wsl = wslGits.get(repository.gitInstallationId);
        const path = gitForm(bound.path, wsl);
        if (path === null) throw new RunnerRefusal("INVALID_REQUEST", "WSL destination");
        if (wsl === undefined) return { ...(inject.worktreeAddFacts?.(bound.path) ?? destinationOf(bound.path)), path };
        // Feature 006 contract Δ11, as process_requests.rs `destination_facts` and `wsl.rs` `destination_command` run it: the `wslFiles` text in mode
        // `destination` through the wrapper in mode `probe`, with the roots `/` and the Linux path on stdin. Without the owned global file, it starts no process.
        if (options.wslGlobalConfig === undefined) throw new RunnerRefusal("INVALID_REQUEST", "WSL destination without wslGlobalConfig");
        const facts = inject.worktreeAddFacts?.(bound.path) ?? wslDestinationReply(await wslRun(request.operationId, wslFilesCommand(wsl, request.operationId, "destination", ["/", "/", "/"], [path]), null, walkBoundMs()));
        return { ...facts, path };
      }
      inject.destinationFacts?.(request);
      const bound = contexts.get(request.cloneId);
      if (inactive.has(request.operationId) || bound?.kind !== "clone") throw unknownTarget();
      own(request.cloneId, request.operationId);
      if (wslParts(bound.path) === null) return destinationOf(bound.path);
      // process_requests.rs `destination_facts`: the Perl text runs only with an approved WSL Git equal to the Git facts of the clone probe.
      const facts = bound.peer === undefined ? undefined : wslBound.get(bound.peer);
      const wsl = facts === undefined ? undefined : [...wslGits.values()].find((known) => sameInstallation(known, facts));
      const path = gitForm(bound.path, wsl);
      if (wsl === undefined || path === null) throw new RunnerRefusal("INVALID_REQUEST", "WSL destination");
      if (options.wslGlobalConfig === undefined) throw new RunnerRefusal("INVALID_REQUEST", "WSL destination without wslGlobalConfig");
      return wslDestinationReply(await wslRun(request.operationId, wslFilesCommand(wsl, request.operationId, "destination", ["/", "/", "/"], [path]), null, walkBoundMs()));
    },

    // Feature 004 contract Δ3 `revealPath`, as `src-tauri/src/process_requests.rs` `reveal` checks it: the path lies below the worktree root by text,
    // the walk meets no link on the way, and the entry is a file, a folder, or a final link. Each failure gives UNKNOWN_TARGET. The double shows nothing.
    // Feature 005 contract Δ6: the shell takes the fact of its `file_facts` walk, and an absent component replies `absent`.
    async reveal(request, signal): Promise<"shown" | "absent" | WalkStop> {
      checkSyncRequest("reveal", request);
      frames.push({ type: "reveal", ...request });
      if (inactive.has(request.operationId)) throw unknownTarget();
      const repository = repositories.get(request.repositoryId);
      if (repository === undefined) throw unknownTarget();
      if (wslGits.has(repository.gitInstallationId)) throw new RunnerRefusal("INVALID_REQUEST", "WSL reveal");
      const names = below(repository.worktreeRoot, request.path);
      if (names === null) throw unknownTarget();
      const { gitInstallationId: _git, ...roots } = repository;
      const reply = await walk(signal, () => readFileFacts(roots, false, [{ root: "worktreeRoot", path: names }]).facts[0]!, "reveal");
      // src-tauri `reveal_deadline`: the deadline gives UNKNOWN_TARGET too.
      if ("stop" in reply) {
        if (reply.stop === "deadline") throw unknownTarget();
        return reply;
      }
      if (reply.kind === "file" || reply.kind === "directory" || (reply.kind === "link" && reply.component === names.length)) return "shown";
      if (reply.kind === "absent") return "absent";
      throw unknownTarget();
    },

    // Feature 005 contract Δ6 `fileDelete`, as `src-tauri/src/process_requests.rs` `file_delete` (:1285) and `file_delete.rs` check it:
    // a `started` marker of action `delete-files`, each path below the worktree root, the folder rule, the `recycle` rules, then the checks and the delete.
    // The double moves a Recycle Bin item into its owned `recycle-bin` folder, so no test touches the Windows Recycle Bin.
    async fileDelete(request, signal): Promise<FileDeleteReply | WalkStop> {
      checkSyncRequest("fileDelete", request);
      frames.push({ type: "fileDelete", ...structuredClone(request) });
      if (inactive.has(request.operationId)) throw unknownTarget();
      // process_requests.rs (feature 012 contract Δ6): `delete-files`, or `revert-files` for `permanent`.
      // `file_delete.rs` `admit` (feature 025 contract Δ6): `submodule-leftovers` with a `tree`, and no other marker with one.
      const { tree } = request;
      const gate = (action: string | undefined) => (tree !== undefined ? action === "submodule-leftovers" : action === "delete-files" || (action === "revert-files" && request.mode === "permanent"));
      if (![...markers.values()].some((m) => m.operationId === request.operationId && m.kind === "workbench" && gate(m.action))) throw new RunnerRefusal("INVALID_REQUEST", "fileDelete action");
      const repository = repositories.get(request.repositoryId);
      if (repository === undefined) throw unknownTarget();
      const root: DeleteRoot = tree?.root === "gitDirectory" ? "gitDirectory" : "worktreeRoot";
      const namesOf = (path: string) => below(repository[root], path) ?? invalidRequest("fileDelete path");
      const entries = request.entries.map((e) => ({ names: namesOf(e.path), path: e.path, expected: e.expected }));
      const folders = request.folders.map((path) => ({ names: namesOf(path), path }));
      const shallowest = folders.reduce<(typeof folders)[number] | null>((top, f) => (top === null || f.names.length < top.names.length ? f : top), null);
      if (shallowest !== null && !folders.every((f) => shallowest.names.every((name, i) => f.names[i] === name))) throw new RunnerRefusal("INVALID_REQUEST", "fileDelete folders");
      const wsl = wslGits.get(repository.gitInstallationId);
      const top = tree === undefined ? null : namesOf(tree.path);
      if (tree !== undefined && top !== null) {
        const allowed = root === "gitDirectory" ? top[0] === "modules" && top.length > 1 : !top.some((n) => n.toLowerCase() === ".git");
        const inside = (names: string[], least: number) => names.length >= least && top.every((name, i) => names[i] === name);
        const fits = wsl === undefined ? request.mode === "recycle" && "fileId" in tree.identity : request.mode === "permanent" && "distroGuid" in tree.identity;
        if (!allowed || !fits || !entries.every((e) => inside(e.names, top.length + 1)) || !folders.every((f) => inside(f.names, top.length))) throw new RunnerRefusal("INVALID_REQUEST", "fileDelete tree");
      }
      // :1327: a Windows Git never deletes below a WSL root.
      if (wsl === undefined && wslParts(repository.worktreeRoot) !== null) throw new RunnerRefusal("INVALID_REQUEST", "Windows Git in a WSL repository");
      // :1332: a WSL workspace has no Recycle Bin. `file_delete::MAX_PATH`: a `recycle` path of 260 or more UTF-16 units.
      if (request.mode === "recycle" && wsl !== undefined) throw new RunnerRefusal("INVALID_REQUEST", "WSL recycle");
      if (request.mode === "recycle" && entries.some((e) => e.path.length >= 260)) throw new RunnerRefusal("INVALID_REQUEST", "fileDelete long path");
      const { gitInstallationId: _git, ...roots } = repository;
      if (wsl !== undefined) {
        // :1366: the `wslFiles` mode `delete` with the three Linux roots.
        const linux = linuxRoots(wsl, roots) ?? invalidRequest("WSL roots");
        // `src-tauri/src/wsl.rs:1602` `delete_command`: the entry count, each entry with root 0, its components, and its review fact, then the folders.
        // process_requests.rs:1378: a file gives its size, `lastWrite`, and digest or `-`; a link gives its target, or an empty one.
        // Feature 025 contract Δ6: the depth and the inode of the tree folder, or `0` and `-`.
        const tokens = [String(entries.length), ...(top !== null && tree !== undefined && "inode" in tree.identity ? [String(top.length), tree.identity.inode] : ["0", "-"])];
        for (const { names, expected } of entries) {
          tokens.push(root === "gitDirectory" ? "1" : "0", String(names.length), ...names);
          if (expected.kind === "file") tokens.push("file", String(expected.size), BigInt(expected.lastWrite).toString(), expected.digest ?? "-");
          else tokens.push("link", expected.target ?? "");
        }
        tokens.push(String(folders.length));
        for (const { names } of folders) tokens.push(root === "gitDirectory" ? "1" : "0", String(names.length), ...names);
        const command = wslFilesCommand(wsl, request.operationId, "delete", linux, tokens);
        const ended = await walk(signal, (stopped) => wslRun(request.operationId, command, stopped, null), "fileDelete");
        // :1414: the process unlinks inside the walk, so a stop or the deadline replies `interrupted`, as a broken output does.
        return ended !== null && "stop" in ended ? { result: "interrupted" } : wslDeleteReply(ended, entries.length, folders.length);
      }
      const reply = await walk(
        signal,
        (): FileDeleteReply => {
          // `file_delete.rs` `open_tree`: the tree folder opens without a link on its way, and its identity decides before any entry.
          if (tree !== undefined) {
            const fact = readFileFacts(roots, false, [{ root, path: top! }]).facts[0]!;
            const [entry, folder]: [DeleteEntryReply, DeleteFolderReply] | [null, null] =
              fact.kind === "absent" ? [{ result: "absent" }, { result: "absent" }] : fact.kind !== "directory" ? [{ result: "not-regular" }, { result: "not-regular" }] : Bun.deepEquals(identityOfWindows(tree.path), tree.identity) ? [null, null] : [{ result: "stale" }, { result: "kept" }];
            if (entry !== null) return { entries: entries.map(() => entry), folders: folders.map(() => folder) };
          }
          // The checks come first. The delete runs only for the entries that passed (plan.md D7).
          const checked = entries.map((e) => deleteCheck(roots, root, e.names, e.expected));
          const results: DeleteEntryReply[] = entries.map((e, i) => checked[i] ?? deleteEntry(e.path, request.mode));
          return { entries: results, folders: folders.map((f) => removeFolder(roots, root, f.names, f.path)) };
        },
        "fileDelete",
      );
      // src-tauri `file_delete_stopped`: a stop or a deadline before the delete phase changes nothing.
      return "stop" in reply ? { result: "stopped" } : reply;
    },

    // Feature 005 contract Δ6 `fileReplace`, as `src-tauri/src/process_requests.rs` `file_replace` (:1441) and `file_replace.rs` check it: a `started` marker of the target's action,
    // the exact target, no link on the way, a regular file with one link or an absent file, the expected state, then one atomic replace.
    async fileReplace(request, signal): Promise<FileReplaceReply | WalkStop> {
      checkSyncRequest("fileReplace", request);
      frames.push({ type: "fileReplace", ...request });
      if (inactive.has(request.operationId)) throw unknownTarget();
      const action = request.target === "gitignore" ? "ignore-save-gitignore" : "ignore-save-exclude";
      if (![...markers.values()].some((m) => m.operationId === request.operationId && m.kind === "workbench" && m.action === action)) throw new RunnerRefusal("INVALID_REQUEST", "fileReplace action");
      const repository = repositories.get(request.repositoryId);
      if (repository === undefined) throw unknownTarget();
      const root = request.target === "gitignore" ? repository.worktreeRoot : repository.commonDirectory;
      const names = request.target === "gitignore" ? [".gitignore"] : ["info", "exclude"];
      if (resolve(request.path) !== resolve(join(root, ...names))) throw new RunnerRefusal("INVALID_REQUEST", "fileReplace path");
      const bytes = Buffer.from(request.bytes, "base64");
      const { gitInstallationId: _git, ...roots } = repository;
      const wsl = wslGits.get(repository.gitInstallationId);
      // :1479: a Windows Git never replaces a file when a root is a WSL path.
      if (wsl === undefined && ROOT_ORDER.some((name) => wslParts(roots[name]) !== null)) throw new RunnerRefusal("INVALID_REQUEST", "Windows Git in a WSL repository");
      if (wsl !== undefined) {
        // :1508: the `wslFiles` mode `replace` with the three Linux roots.
        const linux = linuxRoots(wsl, roots) ?? invalidRequest("WSL roots");
        // `src-tauri/src/wsl.rs:1698` `replace_command`: the byte bound, root 0 or 2 (process_requests.rs:1464), the components, the expected state, and the bytes in lowercase hex.
        const expected = request.expected === "absent" ? ["absent"] : ["present", String(request.expected.size), request.expected.sha256];
        const tokens = [String(IGNORE_TARGET_BYTES), request.target === "gitignore" ? "0" : "2", String(names.length), ...names, ...expected, bytes.toString("hex")];
        const command = wslFilesCommand(wsl, request.operationId, "replace", linux, tokens);
        const ended = await walk(signal, (stopped) => wslRun(request.operationId, command, stopped, null), "fileReplace");
        // :1533: the process can rename inside the walk, so a stop or the deadline replies `interrupted`.
        return ended !== null && "stop" in ended ? { result: "interrupted" } : wslReplaceReply(ended);
      }
      const reply = await walk(signal, () => replaceFile(root, names, request.expected, bytes), "fileReplace");
      // `file_replace_stopped`: a stop or a deadline before the write writes nothing.
      return "stop" in reply ? { result: "stopped" } : reply;
    },

    // Feature 008 contract Δ6 `fileReplace` `working`: a `started` marker of a revert action, a path below the worktree root outside the Git directory,
    // then the checks and the write of plan.md D8 on the host file system, or for a WSL Git the `wslFiles` mode `replace` (contract Δ11).
    async fileReplaceWorking(request, signal): Promise<WorkingReplaceReply | WalkStop> {
      checkSyncRequest("fileReplace", request);
      frames.push({ type: "fileReplace", ...structuredClone(request) });
      if (inactive.has(request.operationId)) throw unknownTarget();
      if (request.target !== "working") throw new RunnerRefusal("INVALID_REQUEST", "fileReplace target");
      if (!revertMarked(request.operationId)) throw new RunnerRefusal("INVALID_REQUEST", "fileReplace action");
      const repository = repositories.get(request.repositoryId);
      if (repository === undefined) throw unknownTarget();
      const names = below(repository.worktreeRoot, request.path) ?? invalidRequest("fileReplace path");
      const wsl = wslGits.get(repository.gitInstallationId);
      if (wsl !== undefined) return wslWorking(wsl, repository, names, request, signal);
      if (insideGit(repository, names)) throw new RunnerRefusal("INVALID_REQUEST", "fileReplace Git directory");
      // process_requests.rs `file_replace_working`: a Windows Git never replaces a file when a root is a WSL path.
      if (ROOT_ORDER.some((name) => wslParts(repository[name]) !== null)) throw new RunnerRefusal("INVALID_REQUEST", "Windows Git in a WSL repository");
      // A stop or a deadline before the write writes nothing.
      const write = walk(signal, () => inject.workingReply?.(request) ?? replaceWorking(repository, names, request), "fileReplace").then((reply): WorkingReplaceReply => ("stop" in reply ? { result: "stopped" } : reply));
      const wait = inject.cancelWaitMs;
      if (wait === null) return write;
      // Contract §6 "Walks": after `cancel`, `native-runner.ts` `ask` waits only `wait` ms for the reply and then resolves `canceled`. The write still runs to its end.
      const late = new Promise<WalkStop>((resolve) => {
        const fire = () => setTimeout(() => resolve({ stop: "canceled" }), wait);
        if (signal.aborted) fire();
        else signal.addEventListener("abort", fire, { once: true });
      });
      return Promise.race([write, late]);
    },

    async tempRemove(request, signal): Promise<TempRemoveReply | WalkStop> {
      checkSyncRequest("tempRemove", request);
      frames.push({ type: "tempRemove", ...structuredClone(request) });
      if (inactive.has(request.operationId)) throw unknownTarget();
      if (!revertMarked(request.operationId)) throw new RunnerRefusal("INVALID_REQUEST", "tempRemove action");
      const repository = repositories.get(request.repositoryId);
      if (repository === undefined) throw unknownTarget();
      const wsl = wslGits.get(repository.gitInstallationId);
      if (wsl !== undefined) return wslTempRemove(wsl, repository, request, signal);
      if (wslParts(repository.worktreeRoot) !== null) throw new RunnerRefusal("INVALID_REQUEST", "Windows Git in a WSL repository");
      const reply = await walk(signal, () => inject.tempRemoveReply?.(request) ?? removeTemp(repository.worktreeRoot, request), "tempRemove");
      // Contract Δ6: a Windows stop or deadline before the delete removes nothing.
      return "stop" in reply ? { result: "stopped" } : reply;
    },

    // Feature 005 contract Δ6 `shadow`, as `src-tauri/src/process_requests.rs` `shadow` (:1558) and `src-tauri/src/shadow.rs` `create` make it: a new
    // `<pid>-<creation time>-<16 hex>` folder with `s` and `c` below `<launch>/preview`. The leftovers of gone processes and the own folders without a live context go after the reply.
    async shadow(request): Promise<ShadowReply> {
      checkSyncRequest("shadow", request);
      frames.push({ type: "shadow", ...request });
      if (inactive.has(request.operationId)) throw unknownTarget();
      const repository = repositories.get(request.repositoryId);
      if (repository === undefined) throw unknownTarget();
      const wsl = wslGits.get(repository.gitInstallationId);
      // :1573: a Windows Git never makes a shadow for a WSL root.
      if (wsl === undefined && wslParts(repository.worktreeRoot) !== null) throw new RunnerRefusal("INVALID_REQUEST", "Windows Git in a WSL repository");
      const me = `${process.pid}-${processCreationTime(process.pid)}`;
      const id16 = () => crypto.randomUUID().replaceAll("-", "").slice(0, 16);
      if (wsl !== undefined) return wslShadow(request.operationId, wsl, `${WSL_SHADOW_PREFIX}${me}-${id16()}`);
      mkdirSync(previewFolder, { recursive: true });
      const live = new Set([...shadows.values()].flatMap((s) => ("folder" in s ? [s.folder] : [])));
      const leftovers = readdirSync(previewFolder)
        .filter((name) => leftoverShadow(name, live.has(join(previewFolder, name))))
        .map((name) => join(previewFolder, name));
      const folder = join(previewFolder, `${me}-${id16()}`);
      try {
        mkdirSync(folder);
        mkdirSync(join(folder, "s"));
        mkdirSync(join(folder, "c"));
        writeFileSync(join(folder, SHADOW_CONFIG), "", { flag: "wx" });
      } catch {
        return { result: "error", code: "other-error" };
      }
      const shadowId = crypto.randomUUID();
      shadows.set(shadowId, { operationId: request.operationId, folder });
      setImmediate(() => leftovers.forEach(removeShadow));
      return { shadowId };
    },

    // 001 contract §6 "Index publication" (T424): a Windows Git repository outside WSL, under a marker of an action that publishes the index.
    // The check and the rename run in one synchronous read, so a stop or a deadline before the read renames nothing.
    async indexPublish(request: IndexPublishRequest): Promise<IndexPublishReply | WalkDeadline> {
      checkSyncRequest("indexPublish", request);
      if (inactive.has(request.operationId)) throw unknownTarget();
      if (!indexMarked(request.operationId)) throw new RunnerRefusal("INVALID_REQUEST", "indexPublish action");
      const repository = repositories.get(request.repositoryId);
      if (repository === undefined) throw unknownTarget();
      if (process.platform !== "win32" || wslGits.has(repository.gitInstallationId) || ROOT_ORDER.some((name) => wslParts(repository[name]) !== null)) {
        throw new RunnerRefusal("INVALID_REQUEST", "indexPublish outside a Windows repository");
      }
      const read = await walk(new AbortController().signal, () => publishIndexLock(repository.gitDirectory, request.lock), "indexPublish");
      const reply: IndexPublishReply | WalkDeadline = "stop" in read ? { stop: "deadline" } : read;
      indexPublishes.push({ request: structuredClone(request), reply });
      return reply;
    },

    // Feature 003 contract Δ6 `terminal`: a registered Windows Git and, for a `sync` target, a repository of that Git. The double opens no console.
    async terminal(request): Promise<TerminalReply> {
      checkSyncRequest("terminal", request);
      frames.push({ type: "terminal", ...request });
      if (inactive.has(request.operationId) || !gits.has(request.gitInstallationId) || wslGits.has(request.gitInstallationId)) throw unknownTarget();
      if (request.repositoryId !== undefined && repositories.get(request.repositoryId)?.gitInstallationId !== request.gitInstallationId) throw unknownTarget();
      const client = inject.sshClient;
      if (client === "git") throw new RunnerRefusal("INVALID_REQUEST", "terminal needs plink");
      if (!statSync(client.plink, { throwIfNoEntry: false })?.isFile()) return { result: "failed", reason: "missing", program: "plink", path: client.plink };
      return { result: "started" };
    },

    // Feature 013 contract Δ4 `shellOpen`, after the request checks. The double opens and starts nothing.
    async shellOpen(request) {
      checkSyncRequest("shellOpen", request);
      frames.push({ type: "shellOpen", ...request });
      if (inactive.has(request.operationId)) throw unknownTarget();
      return (await inject.shellOpen?.(request)) ?? { result: "opened" };
    },

    // Feature 018 contract Δ2, as `process_requests.rs` `open_terminal` and `open_folder`: only a registered worktree root.
    async openTerminal(request) {
      checkSyncRequest("openTerminal", request);
      frames.push({ type: "openTerminal", ...request });
      if (![...repositories.values()].some((r) => NATIVE.path.normalize(r.worktreeRoot) === request.folder)) throw unknownTarget();
      return inject.openTerminal;
    },
    async openFolder(request) {
      checkSyncRequest("openFolder", request);
      frames.push({ type: "openFolder", ...request });
      if (![...repositories.values()].some((r) => NATIVE.path.normalize(r.worktreeRoot) === request.folder)) throw unknownTarget();
      return inject.openFolder;
    },

    // Feature 013 contract Δ4 `fileMove`, under a `started` `rename-file` marker, with both paths below the worktree root.
    // A Windows Git outside WSL renames on the host. A WSL Git runs the `wslFiles` mode `move` (plan.md D13), as `process_requests.rs` `file_move` does.
    async fileMove(request) {
      checkSyncRequest("fileMove", request);
      frames.push({ type: "fileMove", ...structuredClone(request) });
      if (inactive.has(request.operationId)) throw unknownTarget();
      if (!workbenchMarked(request.operationId, ["rename-file"])) throw new RunnerRefusal("INVALID_REQUEST", "fileMove action");
      const repository = repositories.get(request.repositoryId);
      if (repository === undefined) throw unknownTarget();
      const wsl = wslGits.get(repository.gitInstallationId);
      if (wsl === undefined && (process.platform !== "win32" || ROOT_ORDER.some((name) => wslParts(repository[name]) !== null))) {
        throw new RunnerRefusal("INVALID_REQUEST", "fileMove outside a Windows repository");
      }
      const [from, to] = [request.from, request.to].map((path) => {
        const names = below(repository.worktreeRoot, path) ?? invalidRequest("fileMove path");
        if (insideGit(repository, names)) throw new RunnerRefusal("INVALID_REQUEST", "fileMove Git directory");
        return names;
      });
      if (wsl === undefined) {
        if (!("fileId" in request.identity) || request.size !== undefined) throw new RunnerRefusal("INVALID_REQUEST", "fileMove identity");
        return inject.fileMove?.(request) ?? moveFile(request.from, request.to, request.identity);
      }
      if (!("inode" in request.identity) || request.identity.distroGuid !== wsl.guid || request.size === undefined) throw new RunnerRefusal("INVALID_REQUEST", "fileMove identity");
      const injected = inject.fileMove?.(request);
      if (injected !== undefined) return injected;
      const { gitInstallationId: _git, ...roots } = repository;
      const linux = linuxRoots(wsl, roots) ?? invalidRequest("WSL roots");
      const tokens = [request.identity.inode, String(request.size), String(from!.length), ...from!, String(to!.length), ...to!];
      const command = wslFilesCommand(wsl, request.operationId, "move", linux, tokens);
      return wslMoveReply(await wslRun(request.operationId, command, null, walkBoundMs()));
    },

    // Feature 022 contract Δ5 `keyFiles`, as the shell side must run it: only under a `started` `remote-change` marker, only for a Windows repository outside WSL.
    // A move replaces the entry of the same worktree key and new name, as `settings.rs` `set_key_file` does, so the count never grows. A failed write keeps every entry.
    async keyFiles(request: KeyFilesRequest) {
      checkSyncRequest("keyFiles", request);
      frames.push({ type: "keyFiles", ...structuredClone(request) });
      if (inactive.has(request.operationId)) throw unknownTarget();
      if (!workbenchMarked(request.operationId, ["remote-change"])) throw new RunnerRefusal("INVALID_REQUEST", "keyFiles action");
      const repository = repositories.get(request.repositoryId);
      if (repository === undefined) throw unknownTarget();
      if (wslGits.has(repository.gitInstallationId) || process.platform !== "win32") throw new RunnerRefusal("INVALID_REQUEST", "keyFiles outside a Windows repository");
      if (inject.keyFilesFail) return { result: "failed" as const };
      const keys = new Set(request.worktreeKeys);
      const hit = (k: { worktreeKey: string; remote: string }, remote: string) => keys.has(k.worktreeKey) && k.remote === remote;
      const moved = new Set(inject.keyFiles.filter((k) => hit(k, request.remote)).map((k) => k.worktreeKey));
      const to = request.to;
      inject.keyFiles = inject.keyFiles.flatMap((k) => {
        if (hit(k, request.remote)) return to === null ? [] : [{ ...k, remote: to }];
        return to !== null && k.remote === to && moved.has(k.worktreeKey) ? [] : [k];
      });
      return { result: "saved" as const, count: moved.size };
    },

    // Feature 013 contract Δ4 Save as frames, after the request checks. T038 tests the shell writes.
    // `native-runner.ts` `ask`: an abort resolves the stop at once, and an aborted signal sends nothing.
    async saveOpen(request: SaveOpenRequest, signal: AbortSignal) {
      checkSyncRequest("saveOpen", request);
      if (signal.aborted) return { stop: "canceled" as const };
      saves.set(request.operationId, 0);
      let abort = () => {};
      const stopped = new Promise<WalkStop>((resolve) => {
        abort = () => resolve({ stop: "canceled" });
        signal.addEventListener("abort", abort, { once: true });
      });
      try {
        return await Promise.race([saveReply({ type: "saveOpen", ...request }, () => ({ result: "ready" as const })), stopped]);
      } finally {
        signal.removeEventListener("abort", abort);
      }
    },

    async saveWrite(request: SaveWriteRequest) {
      checkSyncRequest("saveWrite", request);
      return saveReply({ type: "saveWrite", ...request }, () => {
        if (request.end) saves.set(request.operationId, (saves.get(request.operationId) ?? 0) + 1);
        return { result: "written" as const };
      });
    },

    async saveClose(request: SaveCloseRequest) {
      checkSyncRequest("saveClose", request);
      const count = saves.get(request.operationId) ?? 0;
      saves.delete(request.operationId);
      return saveReply({ type: "saveClose", ...request }, () => (request.end === "done" ? { result: "saved" as const, count } : { result: "removed" as const, count: 0 }));
    },

    async trust(request) {
      checkTrust(request);
      // gaps.md W2: a WSL path reads through the identity probe of the registered repository whose stored paths hold it. Otherwise it is unreadable.
      const identityOf = (path: string): IdentityReply => {
        if (!WSL_PREFIX.test(path)) return identityOfWindows(path);
        const repository = [...repositories.values()].find((r) => [r.worktreeRoot, r.gitDirectory, r.commonDirectory].includes(path));
        const wsl = repository && wslGits.get(repository.gitInstallationId);
        return wsl ? wslIdentities(crypto.randomUUID(), wsl, [path])[0]! : { code: "UNSUPPORTED_REPOSITORY" };
      };
      if (request.type === "revoke") {
        const identity = identityOf(request.commonDirectory);
        trustStore.records = trustStore.records.filter((r) => r.commonDirectory !== request.commonDirectory && !sameIdentity(r.commonIdentity, identity));
        const wslCount = wslLingering(request.commonDirectory);
        for (const [op] of [...wslAnchors].filter(([op]) => tags.get(op) === request.commonDirectory)) endAnchor(op);
        return { endedProcesses: end((r) => r.tag === request.commonDirectory) + wslCount };
      }
      if (request.type === "confirmRun") {
        // `callsBefore` orders the frame against the recorded Git calls.
        frames.push({ ...request, callsBefore: calls.length });
        const result = typeof inject.confirmRun === "function" ? await inject.confirmRun(request) : inject.confirmRun;
        return result === "approved" ? { result: "approved" } : { result: "declined" };
      }
      // `callsBefore` orders the frame against the recorded Git calls.
      frames.push({ ...request, callsBefore: calls.length });
      if (inject.confirmResult === "declined") return { result: "declined" };
      const commonIdentity = identityOf(request.commonDirectory);
      const worktreeIdentity = [identityOf(request.worktreeRoot), identityOf(request.adminDirectory)];
      const readable = [commonIdentity, ...worktreeIdentity].every((i) => !("code" in i));
      // Contract §7 "Trust approval store": a failed store leaves the records unchanged.
      if (!readable || inject.trustStoreFails) return { result: "approved", stored: false };
      // A record of the same worktree matches by both identities or by both paths. A version 1 record goes too (feature 004 plan.md O-5).
      trustStore.records = trustStore.records.filter(
        (r) =>
          !(sameIdentity(r.commonIdentity, commonIdentity) && sameIdentity(r.worktreeIdentity, worktreeIdentity)) &&
          !(r.commonDirectory === request.commonDirectory && r.worktreeRoot === request.worktreeRoot),
      );
      // Feature 004 data-model §10.
      const record = {
        policyVersion: 2,
        commonDirectory: request.commonDirectory,
        commonIdentity,
        worktreeRoot: request.worktreeRoot,
        adminDirectory: request.adminDirectory,
        worktreeIdentity,
        gitSelectedPath: request.gitSelectedPath,
        approvedAt: new Date().toISOString(),
      } as Extract<TrustRecord, { policyVersion: 2 }>;
      trustStore.records.push(record);
      return { result: "approved", stored: true, record };
    },
  };

  // Contract §6 `wslDistros`: any live `repositoryDiscovery` context of the operation. Only a path with a WSL prefix runs the list calls.
  // src-tauri/src/process_requests.rs `file_facts` with `index`: only a WSL repository takes it.
  async function indexedFileFacts(request: IndexedFileFactsRequest, signal: AbortSignal): Promise<{ facts: FileFact[]; index: WslIndexResult } | WalkStop> {
    checkFileFacts(request, true);
    const { operationId, contextKind, gitInstallationId, repositoryId } = request;
    resolveTarget(operationId, { contextKind, gitInstallationId, repositoryId });
    const wsl = wslGits.get(gitInstallationId);
    if (!wsl) throw new RunnerRefusal("INVALID_REQUEST", "index outside WSL");
    const { gitInstallationId: _git, ...roots } = repositories.get(repositoryId)!;
    return walk(
      signal,
      () => {
        const { facts, index } = wslFileFacts(operationId, wsl, roots, request.digest, request.files, request.index, { detail: request.detail === true });
        return { facts, index: index! };
      },
      "fileFacts",
    );
  }

  // src-tauri/src/process_requests.rs `wsl_files`: the fields, the target, then the WSL refusal.
  async function wslFiles(request: WslFilesCall, signal: AbortSignal): Promise<WslFileResult[] | WalkStop> {
    checkWslFiles(request);
    const { operationId, contextKind, gitInstallationId, repositoryId } = request;
    resolveTarget(operationId, { contextKind, gitInstallationId, repositoryId });
    const wsl = wslGits.get(gitInstallationId);
    if (!wsl) throw new RunnerRefusal("INVALID_REQUEST", "wslFiles outside WSL");
    const { gitInstallationId: _git, ...roots } = repositories.get(repositoryId)!;
    return walk(signal, () => wslFilesWalk(operationId, wsl, roots, request), "wslFiles");
  }

  async function wslDistros({ operationId, bootstrapId }: WslDistrosCall): Promise<WslDistrosResult> {
    const bound = contexts.get(bootstrapId);
    if (!isIdentifier(operationId) || !isIdentifier(bootstrapId)) throw new RunnerRefusal("INVALID_REQUEST", "wslDistros");
    if (inactive.has(operationId) || bound?.kind !== "repositoryDiscovery") throw unknownTarget();
    own(bootstrapId, operationId);
    const path = bound.path;
    if (!WSL_PREFIX.test(path)) return { path };
    const listed = listDistros(false);
    const running = inject.wslRunning ?? listDistros(true);
    if (listed === null || running === null) return { path, code: "WSL_UNAVAILABLE", reason: "wsl-missing" };
    const keys = registryKeys().filter((k) => listed.includes(k.name));
    const saved = keys.flatMap((k) => {
      const git = wslSaved.get(k.guid);
      return git ? [{ guid: k.guid, ...git }] : [];
    });
    return { path, wslExecutable: WSL_EXE, listed, running, keys, saved };
  }

  const wslProbing = new Set<string>();
  // Contract §6 `wslProbe` (contract §11 "Git per distro"). It runs without the wrapper and without `--no-lazy-fetch`.
  async function wslProbe(call: WslProbeRun): Promise<GitExit> {
    const bound = contexts.get(call.bootstrapId);
    if (inactive.has(call.operationId) || bound?.kind !== "repositoryDiscovery" || (bound.owner ?? call.operationId) !== call.operationId) throw unknownTarget();
    const parts = wslParts(bound.path);
    const deadline = call.limits?.deadlineMs;
    if (!parts || parts.distro.toLowerCase() !== call.distro.toLowerCase() || !Number.isSafeInteger(deadline) || deadline < 1 || deadline > WSL_START_CAP_MS) {
      throw new RunnerRefusal("INVALID_REQUEST", "wslProbe");
    }
    // gaps.md W1: a context binds once, because a rebind would defeat the revalidation at `register`.
    // The shell reserves the bind when the probe arrives, so a second probe in flight cannot bind again.
    // Feature 003 contract Δ6, as process_requests.rs `wsl_probe` checks it: a pending clone destination binds its Git facts without an identity.
    // After the clone exits 0, one more probe binds the identity beside those facts.
    const earlier = wslBound.get(call.bootstrapId);
    const withIdentity = !bound.pending;
    if ((earlier !== undefined && (bound.pending || bound.peer === undefined || earlier.identity !== null)) || wslProbing.has(call.bootstrapId)) throw new RunnerRefusal("INVALID_REQUEST", "bound WSL context");
    bound.owner = call.operationId;
    wslProbing.add(call.bootstrapId);
    try {
      // The shell keeps its own copy of the forwarded stdout and parses it at the exit.
      const seen: Uint8Array[] = [];
      let seenBytes = 0;
      const stdout: Collector = {
        push(chunk) {
          const kept = chunk.slice(0, WSL_PROBE_RETAINED_BYTES - seenBytes);
          seen.push(kept);
          seenBytes += kept.length;
          call.stdout.push(chunk);
          // Contract §6 "Byte caps": the native runner sends `cancel` for a limited `wslProbe` stream.
          if (call.stdout.limited) cancelRun(call.operationId);
        },
        get bytes() {
          return call.stdout.bytes;
        },
        get records() {
          return call.stdout.records;
        },
        get limited() {
          return call.stdout.limited;
        },
      };
      const asCall = { ...call, stdout, context: { contextKind: "repositoryDiscovery", bootstrapId: call.bootstrapId }, arguments: [], environmentPolicy: "probe" } as unknown as GitCall;
      const seam = inject.wslProbe;
      let exit: GitExit;
      // The probe takes the Linux path of the context (gaps.md W1).
      if (!seam) exit = await execute(asCall, [WSL_EXE, ...wslHead(call.distro), WSL_TEXTS.probe, "sh", parts.linux], wslDirectory, wslEnvironment());
      else {
        for (let held = holding(startBarriers, asCall); held; held = holding(startBarriers, asCall)) await held.promise;
        if (closing) throw unknownTarget();
        call.signal.throwIfAborted();
        if (seam.stdout) stdout.push(new TextEncoder().encode(seam.stdout));
        if (seam.stderr) call.stderr.push(new TextEncoder().encode(seam.stderr));
        exit = seam.deadline ? { exitCode: null, activeDescendants: 0, deadline: "deadline" } : { exitCode: seam.exitCode ?? 0, activeDescendants: 0 };
      }
      const facts = exit.exitCode === 0 && !exit.deadline ? bindProbe(call.distro, Buffer.concat(seen), withIdentity) : null;
      // The destination identity binds only beside the same Git facts of the first probe.
      if (facts && earlier === undefined) wslBound.set(call.bootstrapId, facts);
      else if (facts && earlier!.identity === null && sameInstallation(earlier!, facts) && earlier!.version === facts.version && earlier!.gitIdentity === facts.gitIdentity) earlier!.identity = facts.identity;
      return exit;
    } finally {
      wslProbing.delete(call.bootstrapId);
    }
  }

  return {
    ...runner,
    wslDistros,
    wslProbe,
    wslFiles,
    indexedFileFacts,
    inject,
    frames,
    cancels,
    // Feature 005: the owned stand-in of the Recycle Bin, and the folder of the shadow folders.
    recycleBin,
    previewFolder,
    rebasePlans,
    markers,
    trustStore,
    recordsDirectory,
    // Every `run` and identity request in arrival order.
    calls,
    identityCalls,
    fileFactCalls,
    indexPublishes,
    // The WSL Git confirmations in order, the approved Git of each distro GUID, and the WSL identity replies.
    wslConfirmations,
    wslSaved,
    wslIdentityLog,
    // A simulated service failure: the shell closes every operation Job outside the lingering set (contract §6).
    failService(): void {
      for (const operationId of running.keys()) if (!tags.has(operationId) || !inactive.has(operationId)) runner.closeJob(operationId);
    },
    get spawned() {
      return spawned;
    },
    // The count of recorded fixture processes that still run.
    liveRecorded(): number {
      return live(() => true).length;
    },
    // Returns the bootstrap ID of a new native context.
    addContext(kind: "gitProbe" | "repositoryDiscovery", path: string): string {
      const bootstrapId = crypto.randomUUID();
      // gaps.md W1: a WSL path binds no identity and starts no process at creation.
      contexts.set(bootstrapId, { kind, path, ...(kind === "repositoryDiscovery" && !WSL_PREFIX.test(path) ? { identity: readIdentity(path) } : {}) });
      return bootstrapId;
    },
    // Feature 003 contract Δ3 `clone` native step: one `clone` and one `repositoryDiscovery` context for the checked path. Neither holds an identity.
    // `key` is the picked `.ppk` path. The shell keeps it only in the context (FR-049).
    addClone(path: string, url: string, key?: string): { cloneId: string; bootstrapId: string } {
      const [cloneId, bootstrapId] = [crypto.randomUUID(), crypto.randomUUID()];
      contexts.set(bootstrapId, { kind: "repositoryDiscovery", path, peer: cloneId, pending: true });
      contexts.set(cloneId, { kind: "clone", path, peer: bootstrapId, url, ...(key === undefined ? {} : { key }) });
      return { cloneId, bootstrapId };
    },
    // Feature 004 contract Δ6: the native step of a `worktree-add` review. It replaces each earlier binding of the repository (src-tauri/src/bootstrap.rs `create_worktree_add`).
    addWorktreeAdd(path: string, repositoryId: string): string {
      for (const [id, context] of contexts) if (context.kind === "worktreeAdd" && context.repositoryId === repositoryId) contexts.delete(id);
      const bootstrapId = crypto.randomUUID();
      contexts.set(bootstrapId, { kind: "worktreeAdd", path, repositoryId });
      return bootstrapId;
    },
    // The path of a live native context, or `undefined` after its end.
    contextPath(bootstrapId: string): string | undefined {
      return contexts.get(bootstrapId)?.path;
    },
    // Sends one activity event to each `run` call without an exit reply that `match` accepts, as the shell does (T255). Only a call with `stallMs` gets it.
    // Returns the count of calls that got the event.
    activity(match: CallMatch, state: "stalled" | "active"): number {
      const reached = [...inflight].filter((call) => call.limits.stallMs !== undefined && match(call));
      for (const call of reached) call.onActivity?.(state);
      return reached.length;
    },
    // Test barrier: no matching process starts until the returned function runs. Without `match`, it holds every call.
    holdStart(match?: CallMatch): () => void {
      return hold(startBarriers, match);
    },
    // Test barrier: stdout draining of each matching call stops until the returned function runs. A full pipe then blocks the child.
    // Without `match`, it holds every call. Abort, a kill, or closeJob releases the stopped call.
    pauseStdout(match?: CallMatch): () => void {
      return hold(stdoutBarriers, match);
    },
    // Test barrier: the exit reply of each matching call waits after its process ended, with its exit recorded, until the returned function runs.
    // A Cancel in that time does not change the reply, as the shell replies the exit of a process that ended before the Cancel. Without `match`, it holds every call.
    holdExit(match?: CallMatch): () => void {
      return hold(exitBarriers, match);
    },
    // Ends every recorded live process by PID and every running process, then waits a bounded time for their exits and the drains.
    async dispose(): Promise<void> {
      closing = true;
      // Contract Δ6: a service exit removes every shadow folder.
      for (const shadow of shadows.values()) dropShadow(shadow);
      shadows.clear();
      // The `scratch remove` runs end before the scope cleanup below ends their scopes.
      if (wslRemovals.size > 0) await Promise.race([Promise.all([...wslRemovals]), Bun.sleep(DISPOSE_WAIT_MS)]);
      end(() => true);
      for (const operationId of wslUnits.keys()) endWslScopes(operationId);
      const anchors = [...wslAnchors.values()];
      for (const anchor of anchors) anchor.close();
      await Promise.race([Promise.all(anchors.map((anchor) => anchor.proc.exited)), Bun.sleep(DISPOSE_WAIT_MS)]);
      // A child that outlives its ended root, such as a hook `sleep`, keeps its folder open. Windows then refuses the fixture removal.
      for (const tree of trees.values()) tree.end();
      const procs = [...running.values()].flatMap((set) => [...set]);
      for (const proc of procs) proc.kill();
      await Promise.race([Promise.all(procs.map((proc) => proc.exited)), Bun.sleep(DISPOSE_WAIT_MS)]);
      wslAnchors.clear();
      for (const barriers of [startBarriers, stdoutBarriers, exitBarriers]) {
        barriers.every?.open();
        barriers.every = null;
        for (const barrier of barriers.matched.splice(0)) barrier.open();
      }
      await Promise.race([Promise.all([...drains]), Bun.sleep(DISPOSE_WAIT_MS)]);
      disposed = true;
      await Promise.race([Promise.all([...drains]), Bun.sleep(DISPOSE_WAIT_MS)]);
      for (const tree of trees.values()) tree.close();
      trees.clear();
    },
  };
}

export type BunRunner = ReturnType<typeof createBunRunner>;
