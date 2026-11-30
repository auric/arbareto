// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 013 plan.md D2, D3, D6, and D7: the diff tool, the revision copies with `openFile`, and the service part of Save as.
// Every path and object comes from a retained read (spec FR-002). Exit codes, `-z` listings, and OS facts decide, never message text (FR-001).
// A refusal that the retained reads decide ends `rejected` before any process. A refusal after the trust listing ends `failed` (contract Δ7).

import { closeSync, mkdirSync, openSync, readSync, rmSync, statSync, writeSync } from "node:fs";
import { Component } from "../contracts/channel";
import type { ChangeEntry, ServiceRequest } from "../contracts/envelope";
import type { ErrorCode } from "../contracts/errors";
import {
  DIAGNOSTIC_RETAINED_BYTES_PER_STREAM,
  DIFFTOOL_TAIL_BYTES,
  DIFFTOOL_TAIL_LINES,
  GIT_PROCESS_DEADLINE_MS,
  INLINE_PROCESS_INPUT_BYTES,
  REVISION_FILE_BYTES,
  SAVE_TOTAL_BYTES,
  SUBMODULE_UPDATE_CEILING_MS,
  WINDOWS_COMMAND_LINE_UNITS,
} from "../contracts/limits";
import { isWindows, NATIVE } from "../contracts/native-path";
import { windowsPathspecRefusal } from "../contracts/pathspec-name";
import { wslIdentityPath } from "../contracts/wsl-route";
import { blobFilterProofArgs, diffQuietArgs, difftoolArgs } from "./commands";
import type { CommitChanges, RawEntry } from "./commit-changes";
import { createTailCollector } from "./discovery";
import { createCollector, isDeadlineStop, RunnerRefusal, settleSteps, stepUnits, type Collector, type FileToolsRunner, type GitExit, type GitRunner, type ReplaceError, type WslRunner } from "./git-runner";
import type { OperationRegistry } from "./operations";
import { contextOf, strictUtf8 } from "./read-steps";
import type { Workspace } from "./registration";
import type { ReadInstallation } from "./snapshot";
import type { WorkspaceReader } from "./status";
import type { ConfigEntry, Trust, TrustListing } from "./trust";

type Request<K extends "openDifftool" | "openFile" | "saveFiles"> = Extract<ServiceRequest, { operation: K }>;

// gitformat-index(5): the modes of a gitlink and a symbolic link.
const GITLINK = "160000";
const SYMLINK = "120000";

// ---- Plan.md D2: tool resolution ----

export type ToolResolution = { name: string; source: "cmd" | "builtin" } | { refused: "no-difftool" | "difftool-name" | "unknown-difftool" | "unreadable" };

// Spec FR-005 and git-mergetool--lib `get_configured_merge_tool` (Git 2.56.0.windows.2, lib:438-475).
const TOOL_KEYS = ["diff.guitool", "merge.guitool", "diff.tool", "merge.tool"] as const;

// `builtin(name)`: `<exec-path>/mergetools/<name>` is a regular file, as `test -f` decides in `setup_tool` (lib:245-257).
export function resolveDifftool(entries: readonly ConfigEntry[], builtin: (name: string) => boolean): ToolResolution {
  let name: string | null = null;
  for (const key of TOOL_KEYS) {
    // git-config(1): the last entry of a one-value key wins. `git config <key>` prints nothing for a key without `=`, so it skips too.
    const entry = entries.findLast((e) => e.key === key);
    if (entry === undefined) continue;
    // The decoded text of an inexact entry is not the value that Git reads. Its bytes are never empty.
    if (!entry.exact) return { refused: "unreadable" };
    if (entry.value === null || entry.value === "") continue;
    name = entry.value;
    break;
  }
  if (name === null) return { refused: "no-difftool" };
  // `setup_tool` sources "$MERGE_TOOLS_DIR/$tool", so a separator can name a file outside that folder (resolve.ts precedent).
  if (name === "." || name === ".." || name.includes("/") || name.includes("\\") || !Component.safeParse(name).success) return { refused: "difftool-name" };
  // `get_merge_tool_cmd` in diff mode: `git config difftool.<name>.cmd || git config mergetool.<name>.cmd`. An existing key decides, also an empty one.
  const cmd = entries.findLast((e) => e.key === `difftool.${name}.cmd`) ?? entries.findLast((e) => e.key === `mergetool.${name}.cmd`);
  // `setup_tool` tries `$tool`, then `${tool%[0-9]}`, which drops one last digit.
  if (builtin(name) || (/[0-9]$/.test(name) && builtin(name.slice(0, -1)))) return { name, source: "builtin" };
  if (cmd?.value) return { name, source: "cmd" };
  return { refused: "unknown-difftool" };
}

// ---- Contract Δ5: the `outputTail` of `openDifftool` ----

const utf8Bytes = (text: string) => Buffer.byteLength(text, "utf8");

// The last DIFFTOOL_TAIL_LINES lines within DIFFTOOL_TAIL_BYTES bytes. A longer single line keeps its last code points.
export function difftoolTail(tail: string): string {
  const trailing = tail.endsWith("\n");
  let lines = (trailing ? tail.slice(0, -1) : tail).split("\n").slice(-DIFFTOOL_TAIL_LINES);
  const text = () => (tail === "" ? "" : lines.join("\n") + (trailing ? "\n" : ""));
  while (lines.length > 1 && utf8Bytes(text()) > DIFFTOOL_TAIL_BYTES) lines = lines.slice(1);
  let kept = text();
  while (utf8Bytes(kept) > DIFFTOOL_TAIL_BYTES) kept = Array.from(kept).slice(1).join("");
  return kept;
}

// ---- Operation ends ----

type End = { kind: "succeeded"; value?: unknown } | { kind: "failed"; code: ErrorCode; value?: unknown } | { kind: "canceled"; value?: unknown } | { kind: "deadline" };
type Refusal = { code: ErrorCode; value?: unknown };

const failed = (code: ErrorCode, value?: unknown): End => ({ kind: "failed", code, ...(value === undefined ? {} : { value }) });
const unavailable = (reason: string): Refusal => ({ code: "WORKBENCH_UNAVAILABLE", value: { reason } });

// Research R8 errno table. libuv `uv_translate_sys_error` gives EPERM for ERROR_ACCESS_DENIED and EBUSY for ERROR_SHARING_VIOLATION.
const WRITE_ERRORS = new Map<string, ReplaceError>([
  ["EACCES", "access-denied"],
  ["EPERM", "access-denied"],
  ["EBUSY", "sharing-violation"],
  ["EIO", "io-error"],
  ["ENOSPC", "disk-full"],
  ["EROFS", "read-only-volume"],
]);

// The REPLACE_ERRORS code of a local fs error. Any other errno, and a missing errno, gives `other-error`.
export function writeError(error: unknown): ReplaceError {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return (typeof code === "string" ? WRITE_ERRORS.get(code) : undefined) ?? "other-error";
}

// Contract Δ7: a local write failure gives WORKBENCH_UNAVAILABLE with its code, never GIT_FAILED.
const local = (code: ReplaceError): End => failed("WORKBENCH_UNAVAILABLE", { error: code });

// The shell removes the revisions folder of the session at its next start (contract Δ4), so a failed removal here changes no end.
function discard(path: string, recursive = false): void {
  try {
    rmSync(path, { recursive, force: true });
  } catch {}
}

// 005 contract Δ3 "Windows path names": on the native Windows route, Git for Windows reads such a name as path syntax and resolves it on disk.
// Every path of a Git listing that becomes an argv item or `--path=` passes this check before the process (contract Δ7 `path`).
const pathspecRefused = (w: Pick<Workspace, "wsl">, paths: readonly string[]): boolean => isWindows && w.wsl === undefined && paths.some(windowsPathspecRefusal);

// Contract Δ7 and plan.md D5: the components of a Git listing path, checked for the route of the workspace, so a join cannot leave the root.
// Each component passes the channel `Component` schema. Windows reaches WSL files through UNC paths, so a WSL route takes that rule too (spec FR-026).
// A WSL path also needs an exact UNC form (`wslIdentityPath`).
export function listingParts(w: Pick<Workspace, "wsl">, rel: string): { parts: string[] } | { refused: "wsl" | "native" } {
  const parts = rel.split("/");
  const named = parts.every((part) => Component.safeParse(part).success);
  if (w.wsl !== undefined) return named && wslIdentityPath(w.wsl.distro, `/${rel}`) !== null ? { parts } : { refused: "wsl" };
  return named ? { parts } : { refused: "native" };
}

// The end of a process step. `null`: the step exited 0.
function stepEnd(exit: GitExit, signal: AbortSignal): End | null {
  if (signal.aborted) return { kind: "canceled" };
  if (exit.deadline !== undefined) return { kind: "deadline" };
  if (exit.diagnosticLimit) return failed("OUTPUT_LIMIT");
  return exit.exitCode === 0 ? null : failed("GIT_FAILED");
}

export interface FileToolsOptions {
  runner: GitRunner & FileToolsRunner & Pick<WslRunner, "wslFiles">;
  trust: Trust;
  reader: Pick<WorkspaceReader, "entry" | "currentEntry">;
  commits: Pick<CommitChanges, "entry">;
  registry: OperationRegistry;
  sessionId: () => string | null;
  // Plan.md D6: `<service cwd>/revisions`. Without it, "Open this version" and Save as get SERVICE_UNAVAILABLE.
  revisionsFolder?: string;
  // Test seam only. Production uses REVISION_FILE_BYTES and SAVE_TOTAL_BYTES.
  limits?: { revisionFileBytes?: number; saveTotalBytes?: number };
}

interface Run {
  operationId: string;
  signal: AbortSignal;
  w: Workspace;
  installation: ReadInstallation;
}

export function createFileTools(o: FileToolsOptions) {
  const revisionFileBytes = o.limits?.revisionFileBytes ?? REVISION_FILE_BYTES;
  const saveTotalBytes = o.limits?.saveTotalBytes ?? SAVE_TOTAL_BYTES;

  // Contract Δ7 and data-model §3: a Cancel that the registry holds wins over every other end.
  function finish(operationId: string, end: End): void {
    const state = o.registry.get(operationId)?.state;
    if (state === "cancel-requested" || end.kind === "canceled") {
      if (state === "running") o.registry.apply(operationId, { type: "cancel" });
      return void o.registry.apply(operationId, { type: "processes-stopped" }, end.kind === "canceled" ? end.value : undefined);
    }
    if (end.kind === "deadline") return void o.registry.apply(operationId, { type: "read-deadline" });
    if (end.kind === "succeeded") return void o.registry.apply(operationId, { type: "read-complete", result: "succeeded" }, end.value);
    o.registry.apply(operationId, { type: "read-complete", result: "failed", code: end.code }, end.value);
  }

  // Starts the operation. A refusal from the retained reads ends it `rejected`; else `work` runs, and its end, or a runner refusal, ends it.
  function operate(operation: "openDifftool" | "openFile" | "saveFiles", requestId: string, w: Workspace, installation: ReadInstallation, check: () => Refusal | null, work: (r: Run) => Promise<End>): void {
    const { operationId, signal } = o.registry.start(operation, requestId);
    const refusal = check();
    if (refusal !== null) return void o.registry.apply(operationId, { type: "invalid-approval", code: refusal.code }, refusal.value);
    o.registry.apply(operationId, { type: "valid-read" });
    work({ operationId, signal, w, installation }).then(
      (end) => finish(operationId, end),
      (error: unknown) => finish(operationId, error instanceof RunnerRefusal ? failed(error.code) : signal.aborted ? { kind: "canceled" } : failed("GIT_FAILED")),
    );
  }

  // Contract §7: the trust listing of the run.
  async function listing(r: Run): Promise<{ listing: TrustListing } | End> {
    const listed = await o.trust.listTrust({ operationId: r.operationId, signal: r.signal, workspace: r.w });
    if (!listed.ok) return "stop" in listed ? (listed.stop === "deadline" ? { kind: "deadline" } : { kind: "canceled" }) : failed(listed.code);
    return { listing: listed.listing };
  }

  // Contract §7: the listing of the run, then the gate of `kind`.
  async function gate(r: Run, kind: keyof TrustListing["approvalRequired"]): Promise<{ listing: TrustListing } | End> {
    const listed = await listing(r);
    if (!("listing" in listed)) return listed;
    const refused = o.trust.gate(r.w, listed.listing, r.installation, kind);
    return refused === null ? listed : failed(refused);
  }

  // A History file of a retained listing. Contract Δ3: an unknown listing gives UNKNOWN_TARGET, and a `fileId` outside it INVALID_REQUEST.
  function historyRows(repositoryId: string, changesId: string, fileIds: readonly number[]): { rows: { entry: RawEntry; base: string | null; oid: string }[] } | Refusal {
    const rows = [];
    for (const fileId of fileIds) {
      const found = o.commits.entry(changesId, fileId);
      if ("refused" in found) return { code: found.refused };
      if (found.listing.repositoryId !== repositoryId) return { code: "UNKNOWN_TARGET" };
      rows.push({ entry: found.entry, base: found.listing.base, oid: found.listing.oid });
    }
    return { rows };
  }

  const decode = (bytes: Uint8Array): string | null => {
    try {
      return strictUtf8.decode(bytes);
    } catch {
      return null;
    }
  };

  // ---- Plan.md D3: `openDifftool` ----

  type Variant = "parent-commit" | "parent-working" | "commit-working";
  interface ToolFile {
    args: (tool: string) => string[];
    // The working variants: the revision and the paths of the equality check.
    quiet?: string[];
  }

  // Spec FR-012 and plan.md D3 table, in the order submodule, type change, link, then the variant rules.
  function historyRefusal(e: RawEntry, base: string | null, variant: Variant): string | null {
    if (e.kind === "submodule") return "submodule";
    if (e.status === "T") return "type-changed";
    if (e.kind === "link") return "link";
    if (variant !== "commit-working" && base === null) return "shallow";
    if (variant === "commit-working" && e.status === "D") return "deleted";
    if (variant === "parent-working" && e.status === "A") return "added";
    return null;
  }

  // Spec FR-014: the sides of a staged row are HEAD and the index, of an unstaged row the index and the working file (porcelain v2 modes mH mI mW).
  function entryRefusal(e: ChangeEntry, list: "unstaged" | "staged"): Refusal | null {
    if (e.category === "untracked") return unavailable("untracked");
    if (e.category === "conflicted") return unavailable("conflicted");
    if (e.category !== list || e.modes === undefined || e.xy === undefined) return { code: "INVALID_REQUEST" };
    const sides = list === "staged" ? [e.modes[0], e.modes[1]] : [e.modes[1], e.modes[2]];
    if (sides.includes(GITLINK)) return unavailable("submodule");
    if (e.xy[list === "staged" ? 0 : 1] === "T") return unavailable("type-changed");
    if (sides.includes(SYMLINK)) return unavailable("link");
    return null;
  }

  function openDifftool(request: Request<"openDifftool">, w: Workspace, installation: ReadInstallation): void {
    const payload = request.payload;
    const files: ToolFile[] = [];
    operate(
      "openDifftool",
      request.requestId,
      w,
      installation,
      () => {
        if ("variant" in payload) {
          const found = historyRows(w.repositoryId, payload.source.changesId, payload.source.fileIds);
          if ("code" in found) return found;
          for (const { entry, base, oid } of found.rows) {
            const reason = historyRefusal(entry, base, payload.variant);
            if (reason !== null) return unavailable(reason);
            const path = decode(entry.path);
            const old = entry.oldPath === undefined ? undefined : decode(entry.oldPath);
            // An argv item is text (contract Δ7 `path`).
            if (path === null || old === null) return unavailable("path");
            // Spec FR-011: a variant that compares the parent pairs the rename. "This commit → working file" passes the new path only.
            const paths = payload.variant === "commit-working" || old === undefined ? [path] : [path, old];
            if (pathspecRefused(w, paths)) return unavailable("path");
            const revs = payload.variant === "parent-commit" ? [base!, oid] : payload.variant === "parent-working" ? [base!] : [oid];
            files.push({ args: (tool) => difftoolArgs(tool, { revs }, paths), ...(payload.variant === "parent-commit" ? {} : { quiet: diffQuietArgs(revs[0]!, paths) }) });
          }
          return null;
        }
        const { snapshotId, entryIds, list } = payload.source;
        for (const entryId of entryIds) {
          const found = o.reader.entry(w.repositoryId, w.generation, snapshotId, entryId);
          if (!found.ok) return { code: found.code };
          const refused = entryRefusal(found.entry, list);
          if (refused !== null) return refused;
          const path = decode(new Uint8Array(Buffer.from(found.entry.pathBytes, "base64")));
          const source = list === "staged" && found.entry.sourcePathBytes !== undefined ? decode(new Uint8Array(Buffer.from(found.entry.sourcePathBytes, "base64"))) : undefined;
          if (path === null || source === null) return unavailable("path");
          const paths = source === undefined ? [path] : [path, source];
          if (pathspecRefused(w, paths)) return unavailable("path");
          files.push({ args: (tool) => difftoolArgs(tool, list === "staged" ? { cached: true } : null, paths) });
        }
        return null;
      },
      (r) => runDifftool(r, files),
    );
  }

  // Plan.md D2 and D13: `test -f "$(git --exec-path)/mergetools/<name>"` in the distro, through the `wslFiles` mode `tool`.
  async function wslTool(r: Run, name: string): Promise<boolean | End> {
    let results;
    try {
      results = await o.runner.wslFiles({ operationId: r.operationId, ...contextOf(r.w), mode: "tool", name }, r.signal);
    } catch (error) {
      if (error instanceof RunnerRefusal) return failed(error.code);
      throw error;
    }
    if (!Array.isArray(results)) return results.stop === "canceled" ? { kind: "canceled" } : { kind: "deadline" };
    const result = results[0];
    // Contract Δ7: without the exec path of the distro Git, no tool fact exists.
    return results.length === 1 && result?.kind === "toolFile" ? result.regular : failed("UNSUPPORTED_REPOSITORY");
  }

  async function runDifftool(r: Run, files: readonly ToolFile[]): Promise<End> {
    const { w, installation, signal, operationId } = r;
    const listed = await listing(r);
    if (!("listing" in listed)) return listed;
    let builtin: (name: string) => boolean;
    if (w.wsl === undefined) {
      const execPath = NATIVE.path.dirname(installation.executablePath);
      builtin = (name) => {
        try {
          return statSync(NATIVE.path.join(execPath, "mergetools", name), { throwIfNoEntry: false })?.isFile() === true;
        } catch {
          // `test -f` is false when the stat fails.
          return false;
        }
      };
    } else {
      // Plan.md D13: the distro answers `test -f`. A first pass that answers false collects the names that `setup_tool` tries.
      const asked: string[] = [];
      resolveDifftool(listed.listing.entries, (name) => (asked.push(name), false));
      const regular = new Set<string>();
      // An empty, `.`, or `..` name names the `mergetools` folder or a parent, so `test -f` is false.
      for (const name of asked.filter((n) => n !== "" && n !== "." && n !== "..")) {
        const found = await wslTool(r, name);
        if (typeof found !== "boolean") return found;
        if (found) regular.add(name);
      }
      builtin = (name) => regular.has(name);
    }
    const tool = resolveDifftool(listed.listing.entries, builtin);
    if ("refused" in tool) return failed("WORKBENCH_UNAVAILABLE", { reason: tool.refused });
    const calls = files.map((f) => f.args(tool.name));
    // Contract §6 command-line bound, measured for the route of each process (contract Δ7 `limit`).
    const ctx = { operationId, workspace: w, installation };
    if (calls.some((args) => stepUnits(ctx, "difftool", args) > WINDOWS_COMMAND_LINE_UNITS) || files.some((f) => f.quiet !== undefined && stepUnits(ctx, "read", f.quiet) > WINDOWS_COMMAND_LINE_UNITS)) return failed("WORKBENCH_UNAVAILABLE", { reason: "limit" });
    const refused = o.trust.gate(w, listed.listing, installation, "difftool");
    if (refused !== null) return failed(refused);
    // Spec FR-013: `git-diff(1)` `--quiet` exits 0 for equal sides and 1 for different sides. Every check runs before any tool starts.
    for (const f of files) {
      if (f.quiet === undefined) continue;
      const tail = createTailCollector("plain");
      const exit = await o.runner.run({ operationId, context: contextOf(w), arguments: f.quiet, environmentPolicy: "read", limits: { deadlineMs: GIT_PROCESS_DEADLINE_MS }, stdout: createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM }), stderr: tail, signal });
      if (signal.aborted) return { kind: "canceled" };
      if (exit.deadline !== undefined) return { kind: "deadline" };
      if (exit.diagnosticLimit) return failed("OUTPUT_LIMIT");
      if (exit.exitCode === 0) return failed("WORKBENCH_UNAVAILABLE", { reason: "no-difference" });
      if (exit.exitCode !== 1) return failed("GIT_FAILED", { outputTail: difftoolTail(tail.outputTail()) });
    }
    // Contract Δ2: `open` counts the running children. A progress event goes out only while the operation runs.
    let open = 0;
    const report = () => {
      if (o.registry.get(operationId)?.state === "running") o.registry.progress(operationId, "difftool", { open });
    };
    const child = async (args: string[]): Promise<{ exit: GitExit | null; refused?: ErrorCode; tail: string }> => {
      open++;
      report();
      const stderr = createTailCollector("plain");
      try {
        // Plan.md D3: a closed stdin and the ceiling alone, as for `mergetool`. Each child of the operation shares its one Job.
        const exit = await o.runner.run({ operationId, context: contextOf(w), arguments: args, environmentPolicy: "difftool", limits: { ceilingMs: SUBMODULE_UPDATE_CEILING_MS }, stdout: createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM }), stderr, signal });
        return { exit, tail: stderr.outputTail() };
      } catch (error) {
        if (error instanceof RunnerRefusal) return { exit: null, refused: error.code, tail: "" };
        if (signal.aborted) return { exit: null, tail: "" };
        throw error;
      } finally {
        open--;
        report();
      }
    };
    // Every child ends before a throw propagates, so the operation never ends while a tool runs.
    const ends = await settleSteps(calls.map(child), isDeadlineStop);
    // Data-model §3 and contract Δ7: Cancel and the ceiling win. Then the first failing child in file order decides. A success holds only zeros.
    // Contract Δ4 "Byte caps": a `difftool` child never counts toward the diagnostic budget, so it never gives OUTPUT_LIMIT.
    if (signal.aborted) return { kind: "canceled" };
    if (ends.some((e) => e.exit?.deadline !== undefined)) return { kind: "deadline" };
    const refusal = ends.find((e) => e.refused !== undefined);
    if (refusal !== undefined) return failed(refusal.refused!);
    const first = ends.find((e) => e.exit?.exitCode !== 0);
    if (first !== undefined) return failed("GIT_FAILED", { outputTail: difftoolTail(first.tail) });
    return { kind: "succeeded", value: { exits: ends.map(() => 0) } };
  }

  // ---- Plan.md D6: revision copies ----

  // Streams `cat-file --filters --path=<path> <oid>` into a new file. Above `max` bytes, the runner stops Git. Every end but `null` removes the file.
  async function writeVersion(r: Run, path: string, oid: string, file: string, max: number): Promise<{ size: number } | End> {
    let fd: number;
    try {
      fd = openSync(file, "wx");
    } catch (error) {
      return local(writeError(error));
    }
    let size = 0;
    let over = false;
    const write: { failed: ReplaceError | null } = { failed: null };
    const stdout: Collector = {
      push(chunk) {
        size += chunk.length;
        if (over || write.failed !== null) return;
        if (size > max) return void (over = true);
        try {
          for (let at = 0; at < chunk.length; ) at += writeSync(fd, chunk, at, chunk.length - at);
        } catch (error) {
          write.failed = writeError(error);
        }
      },
      get bytes() {
        return size;
      },
      records: 0,
      // A full or failed file stops Git (contract §6 "Byte caps" for the `read` policy).
      get limited() {
        return over || write.failed !== null;
      },
    };
    let exit: GitExit | null = null;
    try {
      exit = await o.runner.run({ operationId: r.operationId, context: contextOf(r.w), arguments: blobFilterProofArgs(path, oid, r.w.objectFormat), environmentPolicy: "read", limits: { deadlineMs: GIT_PROCESS_DEADLINE_MS }, stdout, stderr: createCollector({ maxBytes: DIAGNOSTIC_RETAINED_BYTES_PER_STREAM }), signal: r.signal });
    } catch (error) {
      try {
        closeSync(fd);
      } catch {}
      discard(file);
      if (error instanceof RunnerRefusal) return failed(error.code);
      if (r.signal.aborted) return { kind: "canceled" };
      throw error;
    }
    try {
      closeSync(fd);
    } catch (error) {
      write.failed ??= writeError(error);
    }
    const end = write.failed !== null && !r.signal.aborted ? local(write.failed) : over && !r.signal.aborted ? failed("OUTPUT_LIMIT") : stepEnd(exit!, r.signal);
    if (end === null) return { size };
    discard(file);
    return end;
  }

  // A new folder `<revisions>/<sessionId>/<uuid>` (plan.md D6).
  function newFolder(): string {
    const folder = NATIVE.path.join(o.revisionsFolder!, o.sessionId()!, crypto.randomUUID());
    mkdirSync(folder, { recursive: true });
    return folder;
  }

  // ---- Plan.md D5 and D6: `openFile` ----

  function openFile(request: Request<"openFile">, w: Workspace, installation: ReadInstallation): void {
    const { source, version, verb } = request.payload;
    let target: { path: string; repositoryId?: string } | { blob: { path: string; oid: string; name: string } } | null = null;
    operate(
      "openFile",
      request.requestId,
      w,
      installation,
      () => {
        let bytes: Uint8Array;
        if ("changesId" in source) {
          const found = historyRows(w.repositoryId, source.changesId, [source.fileId]);
          if ("code" in found) return found;
          const e = found.rows[0]!.entry;
          bytes = e.path;
          if (version === "revision") {
            // Spec FR-028.
            if (e.status === "D") return unavailable("deleted");
            if (e.kind === "submodule") return unavailable("submodule");
            if (e.kind === "link") return unavailable("link");
            const path = decode(bytes);
            const name = path?.split("/").at(-1);
            if (path === null || name === undefined || !Component.safeParse(name).success) return unavailable("name");
            if (pathspecRefused(w, [path])) return unavailable("path");
            if (o.revisionsFolder === undefined || o.sessionId() === null) return { code: "SERVICE_UNAVAILABLE" };
            target = { blob: { path, oid: e.oids[1], name } };
            return null;
          }
        } else {
          const e = o.reader.currentEntry(w.repositoryId, source.entryId);
          if (e === null) return { code: "UNKNOWN_TARGET" };
          bytes = new Uint8Array(Buffer.from(e.pathBytes, "base64"));
        }
        const text = decode(bytes);
        // git-status(1): a folder record ends with `/`. Plan.md D5: on WSL, a Linux name without an exact UNC form refuses `path`.
        const rel = text === null ? null : text.endsWith("/") ? text.slice(0, -1) : text;
        if (rel === null) return unavailable("path");
        const checked = listingParts(w, rel);
        if ("refused" in checked) return checked.refused === "wsl" ? unavailable("path") : { code: "UNKNOWN_TARGET", value: { reason: "path" } };
        target = { path: NATIVE.path.join(w.worktreeRoot, ...checked.parts), repositoryId: w.repositoryId };
        return null;
      },
      async (r) => {
        // Spec FR-059: the trust action `open` before any process. It also covers the class `revision`, because `open` always asks.
        const gated = await gate(r, "open");
        if (!("listing" in gated)) return gated;
        let open: { path: string; repositoryId?: string };
        if ("blob" in target!) {
          const { blob } = target;
          let folder: string;
          try {
            folder = newFolder();
          } catch (error) {
            return local(writeError(error));
          }
          const file = NATIVE.path.join(folder, blob.name);
          const written = await writeVersion(r, blob.path, blob.oid, file, revisionFileBytes);
          if (!("size" in written)) {
            discard(folder, true);
            return written;
          }
          // Contract Δ4: without `repositoryId`, the root is the revisions folder of this session.
          open = { path: file };
        } else open = target!;
        const reply = await o.runner.shellOpen({ operationId: r.operationId, ...open, verb });
        if (reply.result === "opened") return { kind: "succeeded" };
        if (reply.result === "canceled") return { kind: "canceled" };
        if (reply.result === "absent") return failed("WORKBENCH_UNAVAILABLE", { reason: "absent" });
        // Contract Δ7: a shell refusal keeps its reason, and a failed shell call its HRESULT, with WORKBENCH_UNAVAILABLE.
        const { result: _result, ...value } = reply;
        return failed("WORKBENCH_UNAVAILABLE", value);
      },
    );
  }

  // ---- Plan.md D7: the service part of Save as ----

  // Data-model §6: the paths below the longest common folder, by component.
  function layout(paths: readonly string[][]): string[][] {
    const folders = paths.map((p) => p.slice(0, -1));
    let common = folders[0]!.length;
    for (const f of folders) {
      let i = 0;
      while (i < common && i < f.length && f[i] === folders[0]![i]) i++;
      common = i;
    }
    return paths.map((p) => p.slice(common));
  }

  function saveFiles(request: Request<"saveFiles">, w: Workspace, installation: ReadInstallation): void {
    const payload = request.payload;
    const items: { path: string; oid: string }[] = [];
    let place: { target: string } | { folder: string; items: string[][] } | undefined;
    operate(
      "saveFiles",
      request.requestId,
      w,
      installation,
      () => {
        const found = historyRows(w.repositoryId, payload.changesId, payload.fileIds);
        if ("code" in found) return found;
        const parts: string[][] = [];
        for (const { entry } of found.rows) {
          // Spec FR-034.
          if (entry.status === "D") return unavailable("deleted");
          if (entry.kind === "submodule") return unavailable("submodule");
          if (entry.kind === "link") return unavailable("link");
          const path = decode(entry.path);
          if (path === null) return unavailable("name");
          items.push({ path, oid: entry.oids[1] });
          parts.push(path.split("/"));
        }
        if (payload.target !== undefined) place = { target: payload.target };
        else {
          const below = layout(parts);
          // Data-model §6: the channel `Component` schema decides, before any frame.
          if (below.some((p) => p.some((c) => !Component.safeParse(c).success))) return unavailable("name");
          place = { folder: payload.folder!, items: below };
        }
        // Spec FR-033: `name` comes first. A one-file target and a shared folder above the layout get no component check.
        if (pathspecRefused(w, items.map((i) => i.path))) return unavailable("path");
        if (o.revisionsFolder === undefined || o.sessionId() === null) return { code: "SERVICE_UNAVAILABLE" };
        return null;
      },
      async (r) => {
        const gated = await gate(r, "revision");
        if (!("listing" in gated)) return gated;
        // Contract Δ4: every end but `done`, also a `saveOpen` refusal or error, sends `saveClose` with `cancel`. Only `{error}` takes the count.
        const cancel = async (end: End): Promise<End> => {
          const closed = await o.runner.saveClose({ operationId: r.operationId, end: "cancel" });
          if (closed.result !== "removed") return failed("PROCESS_OWNERSHIP_FAILED");
          if (end.kind === "canceled") return { kind: "canceled", value: { removed: closed.count } };
          if (end.kind === "failed" && end.code === "WORKBENCH_UNAVAILABLE" && "error" in (end.value as object)) return failed("WORKBENCH_UNAVAILABLE", { ...(end.value as object), removed: closed.count });
          return end;
        };
        // `ask` sends no `saveOpen` for an aborted signal, so the shell holds no action. Nothing runs between this check and the send.
        if (r.signal.aborted) return { kind: "canceled", value: { removed: 0 } };
        const opened = await o.runner.saveOpen({ operationId: r.operationId, repositoryId: w.repositoryId, repository: { worktreeRoot: w.worktreeRoot, gitDirectory: w.gitDirectory, commonDirectory: w.commonDirectory }, ...place! }, r.signal);
        if ("stop" in opened) return await cancel({ kind: "canceled" });
        if (opened.result === "refused") return await cancel(opened.reason === "limit" ? failed("OUTPUT_LIMIT") : failed("WORKBENCH_UNAVAILABLE", opened.reason === "exists" ? { reason: "exists", paths: opened.paths, more: opened.more } : { reason: opened.reason }));
        if (opened.result === "error") return await cancel(local(opened.code));
        let folder: string;
        try {
          folder = newFolder();
        } catch (error) {
          return await cancel(local(writeError(error)));
        }
        try {
          let total = 0;
          for (const [i, item] of items.entries()) {
            if (r.signal.aborted) return await cancel({ kind: "canceled" });
            // The bytes wait in a file of this session, so the acknowledged frames hold no copy in memory.
            const spool = NATIVE.path.join(folder, String(i));
            const written = await writeVersion(r, item.path, item.oid, spool, revisionFileBytes);
            if (!("size" in written)) return await cancel(written);
            total += written.size;
            if (total > saveTotalBytes) return await cancel(failed("OUTPUT_LIMIT"));
            const end = await stream(r, i, spool, written.size);
            discard(spool);
            if (end !== null) return await cancel(end);
          }
          if (r.signal.aborted) return await cancel({ kind: "canceled" });
          const closed = await o.runner.saveClose({ operationId: r.operationId, end: "done" });
          // Contract Δ7: a Cancel after `done` went out keeps the shell's count. `{saved}` says that the files exist.
          if (r.signal.aborted) return { kind: "canceled", value: closed.result === "saved" ? { saved: closed.count } : { removed: closed.count } };
          return closed.result === "saved" ? { kind: "succeeded", value: { saved: closed.count } } : failed("PROCESS_OWNERSHIP_FAILED");
        } finally {
          discard(folder, true);
        }
      },
    );
  }

  // Contract Δ4 `saveWrite`: frames of at most INLINE_PROCESS_INPUT_BYTES. The next frame goes only after `written`. Null: the item ended.
  async function stream(r: Run, item: number, spool: string, size: number): Promise<End | null> {
    let fd: number;
    try {
      fd = openSync(spool, "r");
    } catch (error) {
      return local(writeError(error));
    }
    try {
      const chunk = Buffer.alloc(Math.min(INLINE_PROCESS_INPUT_BYTES, Math.max(size, 1)));
      for (let at = 0; ; ) {
        if (r.signal.aborted) return { kind: "canceled" };
        let n: number;
        try {
          n = size === 0 ? 0 : readSync(fd, chunk, 0, Math.min(chunk.length, size - at), at);
        } catch (error) {
          return local(writeError(error));
        }
        // A spool that ends early has no errno.
        if (size > 0 && n === 0) return local("other-error");
        at += n;
        const reply = await o.runner.saveWrite({ operationId: r.operationId, item, data: chunk.subarray(0, n).toString("base64"), end: at >= size });
        if (reply.result === "refused") return reply.reason === "limit" ? failed("OUTPUT_LIMIT") : failed("WORKBENCH_UNAVAILABLE", { reason: reply.reason });
        if (reply.result === "error") return failed("WORKBENCH_UNAVAILABLE", { error: reply.code });
        if (at >= size) return null;
      }
    } finally {
      try {
        closeSync(fd);
      } catch {}
    }
  }

  return { openDifftool, openFile, saveFiles };
}

export type FileTools = ReturnType<typeof createFileTools>;
