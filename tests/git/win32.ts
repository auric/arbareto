// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Win32 calls of the `bun-runner.ts` test double. Run as a script, the file is a fixture process that records itself and lingers.

import { dlopen, FFIType, ptr, toArrayBuffer, type Pointer } from "bun:ffi";
import { createHash } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { TRUST_DIGEST_FILE_BYTES, TRUST_DIGEST_TOTAL_BYTES } from "../../src/contracts/limits";
import type { FileFact, FileFactsRequest, FileMoveResult, IndexPublishReply } from "../../src/git-service/git-runner";

const { ptr: P, u32, i32 } = FFIType;
const open = () =>
  dlopen("kernel32.dll", {
    CreateNamedPipeW: { args: [P, u32, u32, u32, u32, u32, u32, P], returns: P },
    PeekNamedPipe: { args: [P, P, u32, P, P, P], returns: i32 },
    ReadFile: { args: [P, P, u32, P, P], returns: i32 },
    CloseHandle: { args: [P], returns: i32 },
    CreateFileW: { args: [P, u32, u32, P, u32, u32, P], returns: P },
    GetFileInformationByHandleEx: { args: [P, i32, P, u32], returns: i32 },
    SetFileInformationByHandle: { args: [P, i32, P, u32], returns: i32 },
    OpenProcess: { args: [u32, i32, u32], returns: P },
    GetProcessTimes: { args: [P, P, P, P, P], returns: i32 },
    TerminateProcess: { args: [P, u32], returns: i32 },
    WaitForSingleObject: { args: [P, u32], returns: u32 },
    GetExitCodeProcess: { args: [P, P], returns: i32 },
    SetFileTime: { args: [P, P, P, P], returns: i32 },
    GetLastError: { args: [], returns: u32 },
    CreateJobObjectW: { args: [P, P], returns: P },
    AssignProcessToJobObject: { args: [P, P], returns: i32 },
    TerminateJobObject: { args: [P, u32], returns: i32 },
    QueryInformationJobObject: { args: [P, i32, P, u32, P], returns: i32 },
    SetInformationJobObject: { args: [P, i32, P, u32], returns: i32 },
    IsProcessInJob: { args: [P, P, P], returns: i32 },
    WaitForMultipleObjects: { args: [u32, P, i32, u32], returns: u32 },
    CreateProcessW: { args: [P, P, P, P, i32, u32, P, P, P, P], returns: i32 },
    ResumeThread: { args: [P], returns: u32 },
    CompareStringOrdinal: { args: [P, i32, P, i32, i32], returns: i32 },
    LocalFree: { args: [P], returns: P },
    CreateToolhelp32Snapshot: { args: [u32, u32], returns: P },
    Process32FirstW: { args: [P, P], returns: i32 },
    Process32NextW: { args: [P, P], returns: i32 },
  }).symbols;
let symbols: ReturnType<typeof open> | undefined;

// `kernel32.dll` exists only on Windows, so the import of this file must not open it (tests/git/portable-imports.test.ts).
function kernel32(): ReturnType<typeof open> {
  if (process.platform !== "win32") throw new Error("tests/git/win32.ts needs Windows");
  return (symbols ??= open());
}

// Microsoft Learn constants of `CreateNamedPipeW`, `CreateFileW`, `OpenProcess`, `WaitForSingleObject`, and `GetExitCodeProcess`.
const PIPE_ACCESS_INBOUND = 0x1;
const PIPE_REJECT_REMOTE_CLIENTS = 0x8;
const FILE_READ_ATTRIBUTES = 0x80;
const FILE_WRITE_ATTRIBUTES = 0x100;
const FILE_SHARE_ALL = 0x7;
const OPEN_EXISTING = 3;
const FILE_FLAG_BACKUP_SEMANTICS = 0x0200_0000;
const FILE_ID_INFO_CLASS = 18;
const FILE_ID_INFO_BYTES = 24;
const PROCESS_TERMINATE = 0x1;
const PROCESS_SET_QUOTA = 0x100;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const SYNCHRONIZE = 0x0010_0000;
const WAIT_TIMEOUT = 0x102;
const STILL_ACTIVE = 259;
const TERMINATE_WAIT_MS = 5000;

// `INVALID_HANDLE_VALUE` comes back as a bigint, and a null handle as null.
const valid = (handle: unknown): handle is Pointer => typeof handle === "number" && handle !== 0;
const wide = (text: string) => ptr(Buffer.from(`${text}\0`, "utf16le"));

export interface InboundPipe {
  name: string;
  handle: Pointer;
}

// A byte-mode server end. A child writes to the client end that `Bun.file(name)` opens.
export function createInboundPipe(bufferBytes: number): InboundPipe {
  const name = `\\\\.\\pipe\\arbareto-bun-runner-${process.pid}-${crypto.randomUUID()}`;
  const handle = kernel32().CreateNamedPipeW(wide(name), PIPE_ACCESS_INBOUND, PIPE_REJECT_REMOTE_CLIENTS, 1, bufferBytes, bufferBytes, 0, null);
  if (!valid(handle)) throw new Error(`CreateNamedPipeW failed for ${name}`);
  return { name, handle };
}

// The bytes that the pipe holds, or null at end-of-file.
export function peekPipe(pipe: InboundPipe): number | null {
  const available = new Uint32Array(1);
  return kernel32().PeekNamedPipe(pipe.handle, null, 0, null, ptr(available), null) ? available[0] : null;
}

// Reads at most `buffer.length` bytes. The caller reads only bytes that `peekPipe` reported, so the call never blocks.
export function readPipe(pipe: InboundPipe, buffer: Uint8Array): number {
  const read = new Uint32Array(1);
  return kernel32().ReadFile(pipe.handle, ptr(buffer), buffer.length, ptr(read), null) ? read[0] : 0;
}

export function closePipe(pipe: InboundPipe): void {
  kernel32().CloseHandle(pipe.handle);
}

export type FileIdentity = { volumeSerial: string; fileId: string } | { code: "UNSUPPORTED_REPOSITORY"; reason?: "absent" };

// Microsoft Learn "System Error Codes (0-499)": the two not-found results of `CreateFileW`.
const ERROR_FILE_NOT_FOUND = 2;
const ERROR_PATH_NOT_FOUND = 3;

// Contract §6 "Process fields": `FILE_ID_INFO` read through a handle with `FILE_READ_ATTRIBUTES`, full sharing, and `FILE_FLAG_BACKUP_SEMANTICS`.
// Only a not-found open gives `reason` `absent`. `GetLastError` must run right after `CreateFileW`.
export function readIdentity(path: string, fileIdOverride?: Uint8Array): FileIdentity {
  const refused = { code: "UNSUPPORTED_REPOSITORY" } as const;
  const handle = kernel32().CreateFileW(wide(path), FILE_READ_ATTRIBUTES, FILE_SHARE_ALL, null, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, null);
  if (!valid(handle)) {
    const error = kernel32().GetLastError();
    return error === ERROR_FILE_NOT_FOUND || error === ERROR_PATH_NOT_FOUND ? { ...refused, reason: "absent" } : refused;
  }
  try {
    const info = new Uint8Array(FILE_ID_INFO_BYTES);
    if (!kernel32().GetFileInformationByHandleEx(handle, FILE_ID_INFO_CLASS, ptr(info), FILE_ID_INFO_BYTES)) return refused;
    const fileId = fileIdOverride ?? info.subarray(8);
    // MS-FSCC: the all-zero and the all-ones file ID name no file (research R2).
    if (fileId.every((b) => b === 0) || fileId.every((b) => b === 0xff)) return refused;
    const volumeSerial = new DataView(info.buffer).getBigUint64(0, true).toString(16).padStart(16, "0");
    return { volumeSerial, fileId: fileId.toHex() };
  } finally {
    kernel32().CloseHandle(handle);
  }
}

// Microsoft Learn `CreateFileW`, `FILE_INFO_BY_HANDLE_CLASS`, "File Attribute Constants", and "System Error Codes".
const DELETE = 0x1_0000;
const FILE_FLAG_OPEN_REPARSE_POINT = 0x20_0000;
const FILE_ATTRIBUTE_TAG_INFO_CLASS = 9;
const FILE_ATTRIBUTE_DIRECTORY = 0x10;
const FILE_ATTRIBUTE_REPARSE_POINT = 0x400;
const FILE_RENAME_INFO_CLASS = 3;
const FILE_RENAME_INFO_EX_CLASS = 22;
const FILE_RENAME_FLAG_REPLACE_IF_EXISTS = 0x1;
const FILE_RENAME_FLAG_POSIX_SEMANTICS = 0x2;
const ERROR_WRITE_PROTECT = 19;
const ERROR_DISK_FULL = 112;
// Git for Windows `mingw_rename` (compat/mingw.c): these errors of the POSIX rename mean "not supported", so the classic replace runs once.
// ERROR_INVALID_PARAMETER, ERROR_NOT_SUPPORTED, and ERROR_INVALID_FUNCTION.
const RENAME_EX_UNSUPPORTED = [87, 50, 1];

// Feature 008 contract Δ6: the reply code of a Win32 error, as `src-tauri/src/file_replace.rs` `win32_reply_code` maps it.
function replaceCode(error: number): Extract<IndexPublishReply, { result: "error" }> {
  const code = error === ERROR_ACCESS_DENIED ? "access-denied" : error === ERROR_SHARING_VIOLATION ? "sharing-violation" : error === ERROR_IO_DEVICE ? "io-error" : error === ERROR_DISK_FULL ? "disk-full" : error === ERROR_WRITE_PROTECT ? "read-only-volume" : "other-error";
  return { result: "error", code };
}

// `FILE_RENAME_INFO` on x64: Flags (or ReplaceIfExists) DWORD at 0, RootDirectory HANDLE at 8, FileNameLength DWORD at 16, FileName at 20.
// Returns 0 or the Windows error. `GetLastError` must be the next FFI call after the failed call.
function renameHandle(handle: Pointer, target: string, infoClass: number, flags: number): number {
  const name = Buffer.from(target, "utf16le");
  const info = Buffer.alloc(20 + name.length + 2);
  info.writeUInt32LE(flags, 0);
  info.writeUInt32LE(name.length, 16);
  name.copy(info, 20);
  return kernel32().SetFileInformationByHandle(handle, infoClass, ptr(info), info.length) ? 0 : kernel32().GetLastError();
}

// 001 contract §6 "Index publication" (T424), as the shell does it: open `index.lock` without following a reparse point, check its `FILE_ID_INFO`
// against `lock`, and rename that handle over `index` with POSIX semantics, once. Only a "not supported" error gives one classic replace.
export function publishIndexLock(gitDir: string, lock: { volumeSerial: string; fileId: string }): IndexPublishReply {
  const notOwned = { result: "notOwned" } as const;
  const handle = kernel32().CreateFileW(wide(join(gitDir, "index.lock")), DELETE | SYNCHRONIZE | FILE_READ_ATTRIBUTES, FILE_SHARE_ALL, null, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, null);
  if (!valid(handle)) {
    const error = kernel32().GetLastError();
    // Contract §6 "Index publication": only a missing name gives `notOwned`. A missing Git directory is an open failure.
    return error === ERROR_FILE_NOT_FOUND ? notOwned : replaceCode(error);
  }
  try {
    const tag = new Uint8Array(8);
    if (!kernel32().GetFileInformationByHandleEx(handle, FILE_ATTRIBUTE_TAG_INFO_CLASS, ptr(tag), tag.length)) return replaceCode(kernel32().GetLastError());
    if ((new DataView(tag.buffer).getUint32(0, true) & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)) !== 0) return notOwned;
    const info = new Uint8Array(FILE_ID_INFO_BYTES);
    if (!kernel32().GetFileInformationByHandleEx(handle, FILE_ID_INFO_CLASS, ptr(info), FILE_ID_INFO_BYTES)) return replaceCode(kernel32().GetLastError());
    const volumeSerial = new DataView(info.buffer).getBigUint64(0, true).toString(16).padStart(16, "0");
    if (volumeSerial !== lock.volumeSerial || info.subarray(8).toHex() !== lock.fileId) return notOwned;
    const target = join(gitDir, "index");
    let error = renameHandle(handle, target, FILE_RENAME_INFO_EX_CLASS, FILE_RENAME_FLAG_REPLACE_IF_EXISTS | FILE_RENAME_FLAG_POSIX_SEMANTICS);
    if (RENAME_EX_UNSUPPORTED.includes(error)) error = renameHandle(handle, target, FILE_RENAME_INFO_CLASS, FILE_RENAME_FLAG_REPLACE_IF_EXISTS);
    return error === 0 ? { result: "published" } : replaceCode(error);
  } finally {
    kernel32().CloseHandle(handle);
  }
}

// Microsoft Learn "System Error Codes": the rename target exists.
const ERROR_FILE_EXISTS = 80;
const ERROR_ALREADY_EXISTS = 183;
const sameIdentity = (a: FileIdentity, b: { volumeSerial: string; fileId: string }) => "fileId" in a && a.volumeSerial === b.volumeSerial && a.fileId === b.fileId;

// Feature 013 contract Δ4 `fileMove`, as the shell does it: open `from` without following a reparse point, check its `FILE_ID_INFO` against `identity`,
// refuse a `to` that opens to the same file, and rename that handle to `to` without replace. A failed rename gives `HRESULT_FROM_WIN32` of its error.
export function moveFile(from: string, to: string, identity: { volumeSerial: string; fileId: string }): FileMoveResult {
  const handle = kernel32().CreateFileW(wide(from), DELETE | SYNCHRONIZE | FILE_READ_ATTRIBUTES, FILE_SHARE_ALL, null, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, null);
  if (!valid(handle)) return { result: "refused", reason: "identity" };
  try {
    const tag = new Uint8Array(8);
    if (!kernel32().GetFileInformationByHandleEx(handle, FILE_ATTRIBUTE_TAG_INFO_CLASS, ptr(tag), tag.length)) return { result: "refused", reason: "identity" };
    if ((new DataView(tag.buffer).getUint32(0, true) & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)) !== 0) return { result: "refused", reason: "identity" };
    const info = new Uint8Array(FILE_ID_INFO_BYTES);
    if (!kernel32().GetFileInformationByHandleEx(handle, FILE_ID_INFO_CLASS, ptr(info), FILE_ID_INFO_BYTES)) return { result: "refused", reason: "identity" };
    const volumeSerial = new DataView(info.buffer).getBigUint64(0, true).toString(16).padStart(16, "0");
    if (volumeSerial !== identity.volumeSerial || info.subarray(8).toHex() !== identity.fileId) return { result: "refused", reason: "identity" };
    if (sameIdentity(readIdentity(to), identity)) return { result: "refused", reason: "case-only" };
    const error = renameHandle(handle, to, FILE_RENAME_INFO_CLASS, 0);
    if (error === 0) return { result: "moved" };
    if (error === ERROR_ALREADY_EXISTS || error === ERROR_FILE_EXISTS) return { result: "refused", reason: "target-exists" };
    return { result: "failed", hresult: (0x8007_0000 | (error & 0xffff)) >>> 0 };
  } finally {
    kernel32().CloseHandle(handle);
  }
}

// `FILETIME` counts 100 ns intervals from 1601-01-01 UTC.
const FILETIME_UNIX_OFFSET_SECONDS = 11_644_473_600n;

// Sets the creation and last-write times. Git for Windows stores them as the index `ctime` and `mtime`.
export function setFileTimes(path: string, unixSeconds: number): void {
  const handle = kernel32().CreateFileW(wide(path), FILE_WRITE_ATTRIBUTES, FILE_SHARE_ALL, null, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, null);
  if (!valid(handle)) throw new Error(`CreateFileW failed for ${path}`);
  try {
    const time = new BigUint64Array([(BigInt(unixSeconds) + FILETIME_UNIX_OFFSET_SECONDS) * 10_000_000n]);
    if (!kernel32().SetFileTime(handle, ptr(time), null, ptr(time))) throw new Error(`SetFileTime failed for ${path}`);
  } finally {
    kernel32().CloseHandle(handle);
  }
}

const GENERIC_READ = 0x8000_0000;

export interface HeldFile {
  // The `code` of a Bun `renameSync` of a byte-identical copy over the held file, or `replaced`. 001 T424: `EPERM` proves the hold.
  probe: string;
  close(): void;
}

// 001 T424: a reader that holds `path` open with `share` (`FileShare` bits), as another program can. Sharing rules apply to each handle, also in this process.
export function holdFile(path: string, share: number): HeldFile {
  const handle = kernel32().CreateFileW(wide(path), GENERIC_READ, share, null, OPEN_EXISTING, 0, null);
  if (!valid(handle)) throw new Error(`CreateFileW failed for ${path} with ${kernel32().GetLastError()}`);
  const copy = `${path}.probe`;
  let probe = "replaced";
  try {
    writeFileSync(copy, readFileSync(path), { flag: "wx" });
    renameSync(copy, path);
  } catch (error) {
    probe = (error as NodeJS.ErrnoException).code ?? "unknown";
  } finally {
    rmSync(copy, { force: true });
  }
  let open = true;
  return {
    probe,
    close() {
      if (open) kernel32().CloseHandle(handle);
      open = false;
    },
  };
}

function openProcess(pid: number, access: number): Pointer | null {
  const handle = kernel32().OpenProcess(access | PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, 0, pid);
  return valid(handle) ? handle : null;
}

function exitCode(handle: Pointer): number | null {
  const code = new Uint32Array(1);
  return kernel32().GetExitCodeProcess(handle, ptr(code)) ? code[0]! : null;
}

// The `FILETIME` of the process start, or null when no live process has this PID.
function creationTime(handle: Pointer): bigint | null {
  const times = new BigUint64Array(4);
  if (!kernel32().GetProcessTimes(handle, ptr(times), ptr(times, 8), ptr(times, 16), ptr(times, 24))) return null;
  return kernel32().WaitForSingleObject(handle, 0) === WAIT_TIMEOUT ? times[0] : null;
}

export interface ProcessEntry {
  pid: number;
  parent: number;
  name: string;
  // A FILETIME in decimal. Null when the process ended or refuses the query.
  created: string | null;
}

const TH32CS_SNAPPROCESS = 0x2;
// tlhelp32.h `PROCESSENTRY32W` on x64: 568 bytes, the process ID at 8, the parent ID at 32, and the name at 44.
const PROCESSENTRY32W_BYTES = 568;

export function processEntries(): ProcessEntry[] {
  const snapshot = kernel32().CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  if (!valid(snapshot)) throw new Error("CreateToolhelp32Snapshot failed");
  const entry = Buffer.alloc(PROCESSENTRY32W_BYTES);
  entry.writeUInt32LE(PROCESSENTRY32W_BYTES, 0);
  const found: ProcessEntry[] = [];
  try {
    for (let more = kernel32().Process32FirstW(snapshot, ptr(entry)); more !== 0; more = kernel32().Process32NextW(snapshot, ptr(entry))) {
      const pid = entry.readUInt32LE(8);
      found.push({ pid, parent: entry.readUInt32LE(32), name: entry.toString("utf16le", 44, 564).split("\0")[0]!, created: processCreationTime(pid)?.toString() ?? null });
    }
  } finally {
    kernel32().CloseHandle(snapshot);
  }
  if (found.length === 0) throw new Error("Process32FirstW gave no process");
  return found;
}

export function processCreationTime(pid: number): bigint | null {
  const handle = openProcess(pid, 0);
  if (!handle) return null;
  try {
    return creationTime(handle);
  } finally {
    kernel32().CloseHandle(handle);
  }
}

// Ends the process only when its creation time still matches, so a reused PID is never ended.
export function terminateRecorded(pid: number, created: bigint): boolean {
  const handle = openProcess(pid, PROCESS_TERMINATE);
  if (!handle) return false;
  try {
    if (creationTime(handle) !== created || !kernel32().TerminateProcess(handle, 1)) return false;
    kernel32().WaitForSingleObject(handle, TERMINATE_WAIT_MS);
    return true;
  } finally {
    kernel32().CloseHandle(handle);
  }
}

// Microsoft Learn `JOBOBJECTINFOCLASS` and `JOBOBJECT_BASIC_ACCOUNTING_INFORMATION`: `TotalUserTime` at byte 0 and `TotalKernelTime` at byte 8 (LARGE_INTEGER, 100 ns units), `TotalProcesses` at byte 36, `ActiveProcesses` at byte 40 of 48.
const JOB_ACCOUNTING_CLASS = 1;
const JOB_ACCOUNTING_BYTES = 48;
const JOB_USER_TIME_OFFSET = 0;
const JOB_KERNEL_TIME_OFFSET = 8;
const JOB_TOTAL_OFFSET = 36;
const JOB_ACTIVE_OFFSET = 40;
const JOB_POLL_MS = 10;
// Microsoft Learn `JOBOBJECT_EXTENDED_LIMIT_INFORMATION`: 144 bytes on x64, `BasicLimitInformation.LimitFlags` at byte 16, `PeakProcessMemoryUsed` at byte 128, `PeakJobMemoryUsed` at byte 136 (SIZE_T, committed bytes).
const JOB_EXTENDED_LIMIT_CLASS = 9;
const JOB_EXTENDED_LIMIT_BYTES = 144;
const JOB_LIMIT_FLAGS_OFFSET = 16;
const JOB_PEAK_PROCESS_OFFSET = 128;
const JOB_PEAK_JOB_OFFSET = 136;
const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;
// Microsoft Learn `JOBOBJECT_BASIC_PROCESS_ID_LIST`: two DWORD counts, then one ULONG_PTR per PID from byte 8 on x64.
const JOB_PID_LIST_CLASS = 3;
const JOB_PID_LIST_OFFSET = 8;
const ERROR_MORE_DATA = 234;
// Microsoft Learn `WaitForMultipleObjects`.
const MAXIMUM_WAIT_OBJECTS = 64;
const WAIT_FAILED = 0xffff_ffff;

// Microsoft Learn "Job Objects": the totals count each process that ever was in the Job, also the ended ones and the members of nested Jobs.
export interface JobAccounting {
  userMs: number;
  kernelMs: number;
  // `TotalProcesses`: every process that joined the Job.
  processes: number;
  peakJobBytes: number;
  peakProcessBytes: number;
}

export interface ProcessTree {
  // True when the live process `pid` is in the Job (`IsProcessInJob`).
  holds(pid: number): boolean;
  accounting(): JobAccounting;
  // Ends every process of the tree and waits a bounded time for their exits.
  end(): void;
  // Ends the Job and waits on the process handles of its members until the Job lists none. Returns the PIDs that the Job still lists at the bound.
  endAndWait(timeoutMs: number): number[];
  close(): void;
}

// The shell Job of contract §6 (src-tauri/src/jobs.rs). A process that the root creates joins the Job, also after the root ends.
// By default no `KILL_ON_JOB_CLOSE`: a child that outlives its root lingers until `end`, as a lingering Job does. With `killOnClose`, the close of the last Job handle also ends the tree, so an ended test process leaves no member.
// A root that runs before the assignment can create a child outside the Job. Assign a root from `createSuspended` before its resume.
export function ownTree(pid: number, killOnClose = false): ProcessTree {
  const job = kernel32().CreateJobObjectW(null, null);
  if (!valid(job)) throw new Error(`CreateJobObjectW failed: ${kernel32().GetLastError()}`);
  if (killOnClose) {
    const limits = new Uint8Array(JOB_EXTENDED_LIMIT_BYTES);
    new DataView(limits.buffer).setUint32(JOB_LIMIT_FLAGS_OFFSET, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, true);
    if (!kernel32().SetInformationJobObject(job, JOB_EXTENDED_LIMIT_CLASS, ptr(limits), JOB_EXTENDED_LIMIT_BYTES)) {
      const error = kernel32().GetLastError();
      kernel32().CloseHandle(job);
      throw new Error(`SetInformationJobObject failed: ${error}`);
    }
  }
  const handle = openProcess(pid, PROCESS_SET_QUOTA | PROCESS_TERMINATE);
  const assigned = handle !== null && kernel32().AssignProcessToJobObject(job, handle) !== 0;
  const error = kernel32().GetLastError();
  // A root that already exited has no tree to own. Per Microsoft Learn, `GetExitCodeProcess` returns STILL_ACTIVE until the process terminates, so a root that exits with 259 is refused.
  const code = handle !== null && !assigned ? exitCode(handle) : null;
  const exited = code !== null && code !== STILL_ACTIVE;
  if (handle) kernel32().CloseHandle(handle);
  if (!assigned && !exited) {
    kernel32().CloseHandle(job);
    throw new Error(`AssignProcessToJobObject failed for ${pid}: ${error}`);
  }
  const active = () => {
    const info = new Uint8Array(JOB_ACCOUNTING_BYTES);
    if (!kernel32().QueryInformationJobObject(job, JOB_ACCOUNTING_CLASS, ptr(info), JOB_ACCOUNTING_BYTES, null)) return 0;
    return new DataView(info.buffer).getUint32(JOB_ACTIVE_OFFSET, true);
  };
  const listed = (): number[] => {
    for (let capacity = MAXIMUM_WAIT_OBJECTS; ; ) {
      const info = new BigUint64Array(1 + capacity);
      if (kernel32().QueryInformationJobObject(job, JOB_PID_LIST_CLASS, ptr(info), info.byteLength, null)) {
        const count = new DataView(info.buffer).getUint32(4, true);
        return [...info.subarray(JOB_PID_LIST_OFFSET / 8, JOB_PID_LIST_OFFSET / 8 + count)].map(Number);
      }
      const error = kernel32().GetLastError();
      if (error !== ERROR_MORE_DATA) throw new Error(`QueryInformationJobObject failed: ${error}`);
      capacity = new DataView(info.buffer).getUint32(0, true);
    }
  };
  // A listed PID can name a process that already left, or a newer process. `IsProcessInJob` checks the handle.
  const members = (pids: number[]): { pid: number; handle: Pointer }[] =>
    pids.flatMap((pid) => {
      const handle = openProcess(pid, 0);
      if (handle === null) return [];
      const member = new Int32Array(1);
      if (kernel32().IsProcessInJob(handle, job, ptr(member)) && member[0] !== 0) return [{ pid, handle }];
      kernel32().CloseHandle(handle);
      return [];
    });
  const query = (infoClass: number, bytes: number) => {
    const info = new Uint8Array(bytes);
    if (!kernel32().QueryInformationJobObject(job, infoClass, ptr(info), bytes, null)) throw new Error(`QueryInformationJobObject ${infoClass} failed: ${kernel32().GetLastError()}`);
    return new DataView(info.buffer);
  };
  return {
    accounting() {
      const basic = query(JOB_ACCOUNTING_CLASS, JOB_ACCOUNTING_BYTES);
      const extended = query(JOB_EXTENDED_LIMIT_CLASS, JOB_EXTENDED_LIMIT_BYTES);
      return {
        userMs: Number(basic.getBigInt64(JOB_USER_TIME_OFFSET, true)) / 10_000,
        kernelMs: Number(basic.getBigInt64(JOB_KERNEL_TIME_OFFSET, true)) / 10_000,
        processes: basic.getUint32(JOB_TOTAL_OFFSET, true),
        peakJobBytes: Number(extended.getBigUint64(JOB_PEAK_JOB_OFFSET, true)),
        peakProcessBytes: Number(extended.getBigUint64(JOB_PEAK_PROCESS_OFFSET, true)),
      };
    },
    holds(pid) {
      const handle = openProcess(pid, 0);
      if (handle === null) return false;
      try {
        const member = new Int32Array(1);
        return kernel32().IsProcessInJob(handle, job, ptr(member)) !== 0 && member[0] !== 0;
      } finally {
        kernel32().CloseHandle(handle);
      }
    },
    end() {
      if (!kernel32().TerminateJobObject(job, 1)) return;
      for (const until = performance.now() + TERMINATE_WAIT_MS; active() > 0 && performance.now() < until; ) Bun.sleepSync(JOB_POLL_MS);
    },
    endAndWait(timeoutMs) {
      const until = performance.now() + timeoutMs;
      // A process can leave the Job list before its process object is signaled, so the handles come before the end.
      const held = members(listed());
      try {
        if (!kernel32().TerminateJobObject(job, 1)) throw new Error(`TerminateJobObject failed: ${kernel32().GetLastError()}`);
        for (;;) {
          for (const { handle } of held) {
            const result = kernel32().WaitForSingleObject(handle, Math.max(0, Math.ceil(until - performance.now())));
            if (result === WAIT_FAILED) throw new Error(`WaitForSingleObject failed: ${kernel32().GetLastError()}`);
            if (result === WAIT_TIMEOUT) return held.filter((m) => kernel32().WaitForSingleObject(m.handle, 0) === WAIT_TIMEOUT).map((m) => m.pid);
          }
          // A process that started after the first list.
          const pids = listed();
          if (pids.length === 0) return [];
          if (performance.now() >= until) return pids;
          const more = members(pids);
          held.push(...more);
          if (more.length === 0) Bun.sleepSync(JOB_POLL_MS);
        }
      } finally {
        for (const { handle } of held) kernel32().CloseHandle(handle);
      }
    },
    close() {
      kernel32().CloseHandle(job);
    },
  };
}

// Microsoft Learn constants of `CreateProcessW`, `STARTUPINFOW`, `CreateFileW`, and `CompareStringOrdinal`.
const CREATE_SUSPENDED = 0x4;
const CREATE_UNICODE_ENVIRONMENT = 0x400;
const STARTF_USESTDHANDLES = 0x100;
const GENERIC_READ_WRITE = 0xc000_0000;
const CSTR_EQUAL = 2;
const RESUME_FAILED = 0xffff_ffff;
// x64 layouts: `STARTUPINFOW` is 104 bytes with `dwFlags` at 60 and the three standard handles from 80. `PROCESS_INFORMATION` is 24 bytes with `dwProcessId` at 16.
// `SECURITY_ATTRIBUTES` is 24 bytes with `bInheritHandle` at 16.
const STARTUPINFO_BYTES = 104;
const PROCESS_INFORMATION_BYTES = 24;
const SECURITY_ATTRIBUTES_BYTES = 24;
// The `CreateProcessW` command-line limit in UTF-16 units, with the terminating null (src-tauri/src/spawn.rs `COMMAND_LINE_UNITS`).
const COMMAND_LINE_UNITS = 32_767;
const EXIT_POLL_MS = 20;

// The rules of src-tauri/src/spawn.rs `command_line` (Rust std `make_command_line`), which `CommandLineToArgvW` parses back.
export function commandLine(argv: readonly string[]): string {
  const [program, ...args] = argv;
  if (program === undefined || program.includes('"') || program.includes("\0")) throw new Error(`the program name is not valid: ${JSON.stringify(program)}`);
  let line = `"${program}"`;
  for (const arg of args) {
    if (arg.includes("\0")) throw new Error("an argument holds NUL");
    const quote = arg === "" || arg.includes(" ") || arg.includes("\t");
    line += quote ? ' "' : " ";
    let backslashes = 0;
    for (const unit of arg) {
      if (unit === "\\") backslashes++;
      else {
        if (unit === '"') line += "\\".repeat(backslashes + 1);
        backslashes = 0;
      }
      line += unit;
    }
    if (quote) line += `${"\\".repeat(backslashes)}"`;
  }
  if (line.length + 1 > COMMAND_LINE_UNITS) throw new Error("the command line is too long");
  return line;
}

// Microsoft Learn "Changing Environment Variables": the block is sorted by name without case, in Unicode order, not by locale.
function environmentBlock(env: Record<string, string>): Buffer {
  const entries = Object.entries(env);
  for (const [name, value] of entries) if (name === "" || name.slice(1).includes("=") || name.includes("\0") || value.includes("\0")) throw new Error(`the environment entry ${JSON.stringify(name)} is not valid`);
  const names = new Map(entries.map(([name]) => [name, Buffer.from(name, "utf16le")]));
  entries.sort(([a], [b]) => kernel32().CompareStringOrdinal(ptr(names.get(a)!), names.get(a)!.length / 2, ptr(names.get(b)!), names.get(b)!.length / 2, 1) - CSTR_EQUAL);
  keepAlive = names;
  return Buffer.from(`${entries.map(([name, value]) => `${name}=${value}\0`).join("") || "\0"}\0`, "utf16le");
}

export interface SuspendedProcess {
  pid: number;
  // The exit code. Polled, because no Bun API waits on a raw process handle.
  exited: Promise<number>;
  // Starts the primary thread. A failed resume ends the process and throws.
  resume(): void;
  // Ends the process before its resume.
  terminate(): void;
}

// Starts `argv` with no thread running, so the caller can assign a Job first, as src-tauri/src/spawn.rs `create_suspended` does.
// The standard handles are `NUL`, as Bun `stdio: "ignore"` gives. `argv[0]` must be an absolute path: no search runs.
export function createSuspended(argv: readonly string[], cwd: string, env: Record<string, string>): SuspendedProcess {
  if (!isAbsolute(argv[0] ?? "")) throw new Error(`the program is not an absolute path: ${JSON.stringify(argv[0])}`);
  const application = Buffer.from(`${argv[0]}\0`, "utf16le");
  const line = Buffer.from(`${commandLine(argv)}\0`, "utf16le");
  const directory = Buffer.from(`${cwd}\0`, "utf16le");
  const block = environmentBlock(env);
  const security = new Uint8Array(SECURITY_ATTRIBUTES_BYTES);
  new DataView(security.buffer).setUint32(0, SECURITY_ATTRIBUTES_BYTES, true);
  new DataView(security.buffer).setInt32(16, 1, true);
  const nulName = Buffer.from("NUL\0", "utf16le");
  const nul = kernel32().CreateFileW(ptr(nulName), GENERIC_READ_WRITE, FILE_SHARE_ALL, ptr(security), OPEN_EXISTING, 0, null);
  if (!valid(nul)) throw new Error(`CreateFileW failed for NUL: ${kernel32().GetLastError()}`);
  const startup = new Uint8Array(STARTUPINFO_BYTES);
  const view = new DataView(startup.buffer);
  view.setUint32(0, STARTUPINFO_BYTES, true);
  view.setUint32(60, STARTF_USESTDHANDLES, true);
  for (const at of [80, 88, 96]) view.setBigUint64(at, BigInt(nul), true);
  const info = new Uint8Array(PROCESS_INFORMATION_BYTES);
  const created = kernel32().CreateProcessW(ptr(application), ptr(line), null, null, 1, CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT, ptr(block), ptr(directory), ptr(startup), ptr(info));
  const error = kernel32().GetLastError();
  keepAlive = [application, line, directory, block, security, nulName, startup, info];
  kernel32().CloseHandle(nul);
  if (!created) throw new Error(`CreateProcessW failed for ${argv[0]}: ${error}`);
  const out = new DataView(info.buffer);
  // Null after the exit poll closed the handle, so a later call never reaches a reused handle value.
  let handle: Pointer | null = Number(out.getBigUint64(0, true)) as Pointer;
  let thread: Pointer | null = Number(out.getBigUint64(8, true)) as Pointer;
  const closeThread = () => {
    if (thread !== null) kernel32().CloseHandle(thread);
    thread = null;
  };
  const exited = new Promise<number>((resolve, reject) => {
    const timer = setInterval(() => {
      if (handle === null || kernel32().WaitForSingleObject(handle, 0) === WAIT_TIMEOUT) return;
      clearInterval(timer);
      const code = exitCode(handle);
      closeThread();
      kernel32().CloseHandle(handle);
      handle = null;
      if (code === null) reject(new Error(`GetExitCodeProcess failed: ${kernel32().GetLastError()}`));
      else resolve(code);
    }, EXIT_POLL_MS);
  });
  return {
    pid: out.getUint32(16, true),
    exited,
    resume() {
      if (thread === null || handle === null) throw new Error("the process was already resumed or ended");
      const failed = kernel32().ResumeThread(thread) === RESUME_FAILED;
      const error = kernel32().GetLastError();
      closeThread();
      if (failed) {
        kernel32().TerminateProcess(handle, 1);
        throw new Error(`ResumeThread failed: ${error}`);
      }
    },
    terminate() {
      if (handle !== null) kernel32().TerminateProcess(handle, 1);
    },
  };
}

const openNt = () =>
  dlopen("ntdll.dll", {
    NtOpenFile: { args: [P, u32, P, P, u32, u32], returns: u32 },
    NtQueryInformationFile: { args: [P, P, P, u32, u32], returns: u32 },
    NtReadFile: { args: [P, P, P, P, P, P, u32, P, P], returns: u32 },
    NtFsControlFile: { args: [P, P, P, P, P, u32, P, u32, P, u32], returns: u32 },
  }).symbols;
let ntSymbols: ReturnType<typeof openNt> | undefined;

const openAdvapi = () =>
  dlopen("advapi32.dll", {
    GetKernelObjectSecurity: { args: [P, u32, P, u32, P], returns: i32 },
    ConvertSecurityDescriptorToStringSecurityDescriptorW: { args: [P, u32, u32, P, P], returns: i32 },
  }).symbols;
let advapiSymbols: ReturnType<typeof openAdvapi> | undefined;

// As `kernel32()`: the import of this file must not open `advapi32.dll`.
function advapi32(): ReturnType<typeof openAdvapi> {
  if (process.platform !== "win32") throw new Error("tests/git/win32.ts needs Windows");
  return (advapiSymbols ??= openAdvapi());
}

// As `kernel32()`: the import of this file must not open `ntdll.dll`.
function ntdll(): ReturnType<typeof openNt> {
  if (process.platform !== "win32") throw new Error("tests/git/win32.ts needs Windows");
  return (ntSymbols ??= openNt());
}

// MS-ERREF 2.3.1 NTSTATUS values, as the unsigned 32-bit numbers that the `u32` returns give.
const STATUS_UNSUCCESSFUL = 0xc000_0001;
const STATUS_END_OF_FILE = 0xc000_0011;
const STATUS_ACCESS_DENIED = 0xc000_0022;
const STATUS_OBJECT_NAME_NOT_FOUND = 0xc000_0034;
const STATUS_OBJECT_PATH_NOT_FOUND = 0xc000_003a;
const STATUS_SHARING_VIOLATION = 0xc000_0043;
const STATUS_IO_DEVICE_ERROR = 0xc000_0185;
const STATUS_IO_REPARSE_TAG_NOT_HANDLED = 0xc000_0279;
const STATUS_REPARSE_POINT_ENCOUNTERED = 0xc000_050b;
// `NT_SUCCESS` is false for a warning or an error status.
const failed = (status: number) => status >= 0x8000_0000;
// Contract §6 "File facts": the open results that mark a reparse point.
const REPARSE = new Set([STATUS_REPARSE_POINT_ENCOUNTERED, STATUS_IO_REPARSE_TAG_NOT_HANDLED]);
// Contract §6 "File facts" pairs each of these Win32 errors of the root open with its status. Microsoft Learn "System Error Codes".
const ERROR_ACCESS_DENIED = 5;
const ERROR_SHARING_VIOLATION = 32;
const ERROR_IO_DEVICE = 1117;
const ROOT_STATUS = new Map([
  [ERROR_FILE_NOT_FOUND, STATUS_OBJECT_NAME_NOT_FOUND],
  [ERROR_PATH_NOT_FOUND, STATUS_OBJECT_PATH_NOT_FOUND],
  [ERROR_ACCESS_DENIED, STATUS_ACCESS_DENIED],
  [ERROR_SHARING_VIOLATION, STATUS_SHARING_VIOLATION],
  [ERROR_IO_DEVICE, STATUS_IO_DEVICE_ERROR],
]);

// Microsoft Learn constants of `NtOpenFile`, `FILE_INFORMATION_CLASS`, `FSCTL_GET_REPARSE_POINT`, and "Reparse Point Tags".
const OBJ_CASE_INSENSITIVE = 0x40;
const OBJ_DONT_REPARSE = 0x1000;
const FILE_READ_DATA = 0x1;
const FILE_SYNCHRONOUS_IO_NONALERT = 0x20;
const FILE_OPEN_REPARSE_POINT = 0x0020_0000;
const FILE_BASIC_INFORMATION = 4;
const FILE_STANDARD_INFORMATION = 5;
const FILE_ATTRIBUTE_TAG_INFORMATION = 35;
const FILE_NORMALIZED_NAME_INFORMATION = 48;
// `FILE_NAME_INFORMATION`: a 4-byte name length in bytes, then at most 32,767 UTF-16 units. The size equals the buffer of src-tauri/src/file_facts.rs `exact`.
const NAME_INFORMATION_BYTES = 4 + 16_384 * 4;
const FSCTL_GET_REPARSE_POINT = 0x0009_00a8;
const MAXIMUM_REPARSE_DATA_BUFFER_SIZE = 16 * 1024;
const IO_REPARSE_TAG_MOUNT_POINT = 0xa000_0003;
const IO_REPARSE_TAG_SYMLINK = 0xa000_000c;
const SYMLINK_FLAG_RELATIVE = 0x1;
// Bit 29 is the name surrogate bit (`IsReparseTagNameSurrogate`).
const NAME_SURROGATE = 0x2000_0000;
// Microsoft Learn "SECURITY_INFORMATION", "ACCESS_MASK", and `ConvertSecurityDescriptorToStringSecurityDescriptorW`.
const READ_CONTROL = 0x0002_0000;
const OWNER_SI = 0x1;
const GROUP_SI = 0x2;
const DACL_SI = 0x4;
const SDDL_REVISION_1 = 1;
const STREAM_CHUNK_BYTES = 1024 * 1024;
// x64 layouts: `UNICODE_STRING` is 16 bytes, `OBJECT_ATTRIBUTES` 48 bytes, and `IO_STATUS_BLOCK` 16 bytes with `Information` at 8.
const UNICODE_STRING_BYTES = 16;
const OBJECT_ATTRIBUTES_BYTES = 48;

type FactRoot = FileFactsRequest["files"][number]["root"];
type Opened = { handle: Pointer } | { status: number };
let keepAlive: unknown;
// The raw NTSTATUS of the last `error` fact. Test diagnostics only; the contract reply holds no status.
let errorStatus: number | null = null;

// Opens `name` relative to `parent`, as src-tauri/src/file_facts.rs `open` does. An empty name opens the same file again.
// `OBJ_DONT_REPARSE` fails the open at each reparse point that the I/O manager would follow.
function ntOpen(parent: Pointer, name: string, read: boolean, reparsePoint: boolean, extraAccess = 0): Opened {
  const units = Buffer.from(`${name}\0`, "utf16le");
  const objectName = new Uint8Array(UNICODE_STRING_BYTES);
  const nameView = new DataView(objectName.buffer);
  nameView.setUint16(0, name.length * 2, true);
  nameView.setUint16(2, name.length * 2, true);
  nameView.setBigUint64(8, BigInt(ptr(units)), true);
  const attributes = new Uint8Array(OBJECT_ATTRIBUTES_BYTES);
  const view = new DataView(attributes.buffer);
  view.setUint32(0, OBJECT_ATTRIBUTES_BYTES, true);
  view.setBigUint64(8, BigInt(parent), true);
  view.setBigUint64(16, BigInt(ptr(objectName)), true);
  // Win32 file names ignore letter case, and Git opens hooks through Win32.
  view.setUint32(24, OBJ_CASE_INSENSITIVE | OBJ_DONT_REPARSE, true);
  const handle = new BigUint64Array(1);
  const access = FILE_READ_ATTRIBUTES | SYNCHRONIZE | (read ? FILE_READ_DATA : 0) | extraAccess;
  const options = FILE_SYNCHRONOUS_IO_NONALERT | (reparsePoint ? FILE_OPEN_REPARSE_POINT : 0);
  const io = new BigUint64Array(2);
  const status = ntdll().NtOpenFile(ptr(handle), access, ptr(attributes), ptr(io), FILE_SHARE_ALL, options);
  // `ptr()` returns a plain number, and `bun:ffi` does not manage memory (Bun docs "FFI", "Memory management").
  // The call reaches `units` and `objectName` only through raw pointers. A store to module state keeps every buffer reachable until the call returns.
  keepAlive = [units, objectName, attributes, io];
  return failed(status) ? { status } : { handle: Number(handle[0]) as Pointer };
}

// Feature 008 contract Δ6 `detail`: the owner, group, and DACL as SDDL, each from its own conversion. The open asks only `READ_CONTROL`.
// SDDL gives `O:<sid>` and `G:<sid>`, so the owner and the group lose their prefix. The DACL keeps `D:` and its flags.
function securityFacts(handle: Pointer, opened: Pointer[]): { owner: string; group: string; dacl: string } | { status: number } {
  const own = ntOpen(handle, "", false, false, READ_CONTROL);
  if ("status" in own) return own;
  opened.push(own.handle);
  const needed = new Uint32Array(1);
  advapi32().GetKernelObjectSecurity(own.handle, OWNER_SI | GROUP_SI | DACL_SI, null, 0, ptr(needed));
  if (needed[0] === 0) return { status: STATUS_UNSUCCESSFUL };
  const sd = new Uint8Array(needed[0]!);
  if (advapi32().GetKernelObjectSecurity(own.handle, OWNER_SI | GROUP_SI | DACL_SI, ptr(sd), sd.length, ptr(needed)) === 0) return { status: STATUS_UNSUCCESSFUL };
  const sddl = (info: number): string | null => {
    const out = new BigUint64Array(1);
    const length = new Uint32Array(1);
    if (advapi32().ConvertSecurityDescriptorToStringSecurityDescriptorW(ptr(sd), SDDL_REVISION_1, info, ptr(out), ptr(length)) === 0) return null;
    const p = Number(out[0]!) as Pointer;
    const text = Buffer.from(toArrayBuffer(p, 0, length[0]! * 2)).toString("utf16le").replace(/\0+$/, "");
    kernel32().LocalFree(p);
    return text;
  };
  const [owner, group, dacl] = [sddl(OWNER_SI), sddl(GROUP_SI), sddl(DACL_SI)];
  if (owner === null || group === null || dacl === null || !owner.startsWith("O:") || !group.startsWith("G:") || !dacl.startsWith("D:")) return { status: STATUS_UNSUCCESSFUL };
  return { owner: owner.slice(2), group: group.slice(2), dacl };
}

function query(handle: Pointer, info: Uint8Array, infoClass: number): number {
  const io = new BigUint64Array(2);
  const status = ntdll().NtQueryInformationFile(handle, ptr(io), ptr(info), info.length, infoClass);
  keepAlive = io;
  return status;
}

// Reads at most `limit` bytes from the current position of a synchronous handle.
function readData(handle: Pointer, limit: number): Uint8Array | { status: number } {
  const bytes = new Uint8Array(limit);
  let filled = 0;
  while (filled < limit) {
    const io = new BigUint64Array(2);
    const status = ntdll().NtReadFile(handle, null, null, null, ptr(io), ptr(bytes, filled), limit - filled, null, null);
    if (status === STATUS_END_OF_FILE || (!failed(status) && io[1] === 0n)) break;
    if (failed(status)) return { status };
    filled += Number(io[1]);
  }
  return bytes.subarray(0, filled);
}

// Contract §6 "File facts": the `error` code of each status.
function errorFact(component: number, status: number): FileFact {
  errorStatus = status;
  const code = status === STATUS_ACCESS_DENIED ? "access-denied" : status === STATUS_SHARING_VIOLATION ? "sharing-violation" : status === STATUS_IO_DEVICE_ERROR ? "io-error" : "other-error";
  return { kind: "error", component, code };
}

// Only `STATUS_OBJECT_NAME_NOT_FOUND` and `STATUS_OBJECT_PATH_NOT_FOUND` mean absent.
function notOpened(status: number, component: number): FileFact {
  return status === STATUS_OBJECT_NAME_NOT_FOUND || status === STATUS_OBJECT_PATH_NOT_FOUND ? { kind: "absent" } : errorFact(component, status);
}

// `SubstituteName` and the relative flag from `REPARSE_DATA_BUFFER` (MS-FSCC 2.1.2.4 and 2.1.2.5).
// Null for data out of bounds, text that is no well-formed UTF-16, or a NUL.
function linkTarget(data: Uint8Array, tag: number): { target: string; relative: boolean } | null {
  if (data.length < 8) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // The 8-byte header holds `ReparseTag` and `ReparseDataLength`.
  const end = 8 + view.getUint16(4, true);
  if (end > data.length || view.getUint32(0, true) !== tag) return null;
  const symlink = tag === IO_REPARSE_TAG_SYMLINK;
  // A symlink holds `Flags` at 16 and its `PathBuffer` at 20. A mount point holds its `PathBuffer` at 16.
  if (end < (symlink ? 20 : 12)) return null;
  const start = (symlink ? 20 : 16) + view.getUint16(8, true);
  const length = view.getUint16(10, true);
  if (start + length > end || length % 2 !== 0) return null;
  let target = "";
  for (let at = start; at < start + length; at += 2) target += String.fromCharCode(view.getUint16(at, true));
  if (!target.isWellFormed() || target.includes("\0")) return null;
  return { target, relative: symlink && (view.getUint32(16, true) & SYMLINK_FLAG_RELATIVE) !== 0 };
}

// A name-surrogate reparse point. Only a symlink or a junction with well-formed text carries `target` and `relative`.
function link(handle: Pointer, tag: number, component: number): FileFact {
  const name = tag === IO_REPARSE_TAG_SYMLINK ? "symlink" : tag === IO_REPARSE_TAG_MOUNT_POINT ? "junction" : null;
  if (name === null) return { kind: "link", component, tag: "other" };
  const data = new Uint8Array(MAXIMUM_REPARSE_DATA_BUFFER_SIZE);
  const io = new BigUint64Array(2);
  const status = ntdll().NtFsControlFile(handle, null, null, null, ptr(io), FSCTL_GET_REPARSE_POINT, null, 0, ptr(data), data.length);
  if (failed(status)) return errorFact(component, status);
  const found = linkTarget(data.subarray(0, Number(io[1])), tag);
  return found === null ? { kind: "link", component, tag: "other" } : { kind: "link", component, tag: name, ...found };
}

// Contract §6 "File facts", by the rules of src-tauri/src/file_facts.rs `walk`. One fact per entry, in request order.
// `bytesRead` counts the file data bytes of each entry. Each component opens relative to its parent handle, so no link below a root is followed.
// `statuses` holds the raw NTSTATUS of each `error` fact, and null for other facts. A root open maps its Win32 error through `ROOT_STATUS`.
export function readFileFacts(
  roots: Record<FactRoot, string>,
  digest: boolean,
  files: FileFactsRequest["files"],
  options: { detail?: boolean; stream?: boolean; nameStatus?: number } = {},
): { facts: FileFact[]; bytesRead: number[]; statuses: (number | null)[] } {
  // The digested bytes that the request can still take. Null after the first file that passed the total.
  let budget: number | null = TRUST_DIGEST_TOTAL_BYTES;
  const facts: FileFact[] = [];
  const bytesRead: number[] = [];
  const statuses: (number | null)[] = [];
  for (const { root, path } of files) {
    const opened: Pointer[] = [];
    const read = { bytes: 0 };
    errorStatus = null;
    try {
      facts.push(entryFact(roots[root], path, opened, read));
    } finally {
      for (const handle of opened) kernel32().CloseHandle(handle);
    }
    bytesRead.push(read.bytes);
    statuses.push(facts.at(-1)!.kind === "error" ? errorStatus : null);
  }
  return { facts, bytesRead, statuses };

  // `component` counts the components of `path` from 1. Component 0 is the root, opened as the identity request opens a path.
  function entryFact(rootPath: string, path: readonly string[], opened: Pointer[], read: { bytes: number }): FileFact {
    const root = kernel32().CreateFileW(wide(rootPath), FILE_READ_ATTRIBUTES, FILE_SHARE_ALL, null, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, null);
    if (!valid(root)) return notOpened(ROOT_STATUS.get(kernel32().GetLastError()) ?? STATUS_UNSUCCESSFUL, 0);
    opened.push(root);
    let parent = root;
    for (const [index, name] of path.entries()) {
      const component = index + 1;
      const last = component === path.length;
      const result = ntOpen(parent, name, false, false);
      if ("status" in result) {
        if (REPARSE.has(result.status)) return reparsePoint(parent, name, component, last ? digest : null, opened, read);
        return notOpened(result.status, component);
      }
      opened.push(result.handle);
      if (last) {
        const fact = fileFact(result.handle, component, digest, opened, read);
        if (options.detail !== true || fact.kind !== "file") return fact;
        const exact = exactName(result.handle, path);
        return typeof exact === "number" ? errorFact(component, exact) : { ...fact, exactName: exact };
      }
      parent = result.handle;
    }
    throw new Error("a file-fact entry holds no component");
  }

  // The first route of src-tauri/src/file_facts.rs `exact`: MS-FSCC 2.4.35 gives each component of the open in the letter case stored on disk.
  // A failed query gives its status, which the caller turns into an `error` fact (feature 008 T075).
  // shortcut: the double has no second route, so each failed query is an unknown. The fixture volumes are NTFS. Add the route for a test on another file system.
  function exactName(handle: Pointer, path: readonly string[]): boolean | number {
    const info = new Uint8Array(NAME_INFORMATION_BYTES);
    const status = options.nameStatus ?? query(handle, info, FILE_NORMALIZED_NAME_INFORMATION);
    if (failed(status)) return status;
    const view = new DataView(info.buffer);
    const length = view.getUint32(0, true);
    if (length % 2 !== 0 || length > info.length - 4) return STATUS_UNSUCCESSFUL;
    let text = "";
    for (let at = 4; at < 4 + length; at += 2) text += String.fromCharCode(view.getUint16(at, true));
    const disk = text.split("\\");
    // The name starts with `\`, so the part before it is empty and never a requested component.
    const start = disk.length - path.length;
    return start >= 1 && path.every((name, i) => disk[start + i] === name);
  }

  // The fact of a final component that the walk opened with attribute access only.
  // With `digest`, a file within the per-file bound is opened again for its data, and the read takes at most the bound plus one byte.
  // Feature 008 contract Δ6: `detail` adds the replace facts, and `stream` digests the whole file in chunks without the bound and the total.
  function fileFact(handle: Pointer, component: number, digest: boolean, opened: Pointer[], read: { bytes: number }): FileFact {
    // `FILE_STANDARD_INFORMATION`: `EndOfFile` at 8, `NumberOfLinks` at 16, `Directory` at 21.
    // `FILE_BASIC_INFORMATION`: `CreationTime` at 0, `LastWriteTime` at 16, `FileAttributes` at 32.
    const standard = new Uint8Array(24);
    let status = query(handle, standard, FILE_STANDARD_INFORMATION);
    if (failed(status)) return errorFact(component, status);
    if (standard[21] !== 0) return { kind: "directory" };
    const basic = new Uint8Array(40);
    status = query(handle, basic, FILE_BASIC_INFORMATION);
    if (failed(status)) return errorFact(component, status);
    const size = Number(new DataView(standard.buffer).getBigInt64(8, true));
    let fact: FileFact = { kind: "file", size, lastWrite: new DataView(basic.buffer).getBigInt64(16, true).toString() };
    if (options.detail === true) {
      const security = securityFacts(handle, opened);
      if ("status" in security) return errorFact(component, security.status);
      const view = new DataView(basic.buffer);
      fact = { ...fact, links: new DataView(standard.buffer).getUint32(16, true), attributes: view.getUint32(32, true), ...security, creationTime: view.getBigInt64(0, true).toString() };
    }
    if (!digest) return fact;
    if (options.stream === true) {
      const data = ntOpen(handle, "", true, false);
      if ("status" in data) return errorFact(component, data.status);
      opened.push(data.handle);
      const hash = createHash("sha256");
      for (;;) {
        const chunk = readData(data.handle, STREAM_CHUNK_BYTES);
        if (!(chunk instanceof Uint8Array)) return errorFact(component, chunk.status);
        if (chunk.length === 0) break;
        read.bytes += chunk.length;
        hash.update(chunk);
      }
      return { ...fact, digest: hash.digest("hex") };
    }
    // Contract §6 "File facts": the per-file bound comes first. Only files within it count toward the request total.
    if (size > TRUST_DIGEST_FILE_BYTES) return { ...fact, bound: "file-bytes" };
    if (budget === null) return { ...fact, bound: "total-bytes" };
    const data = ntOpen(handle, "", true, false);
    if ("status" in data) return errorFact(component, data.status);
    opened.push(data.handle);
    const bytes = readData(data.handle, TRUST_DIGEST_FILE_BYTES + 1);
    if (!(bytes instanceof Uint8Array)) return errorFact(component, bytes.status);
    read.bytes = bytes.length;
    if (bytes.length > TRUST_DIGEST_FILE_BYTES) return { ...fact, bound: "file-bytes" };
    if (bytes.length > budget) {
      budget = null;
      return { ...fact, bound: "total-bytes" };
    }
    budget -= bytes.length;
    return { ...fact, digest: createHash("sha256").update(bytes).digest("hex") };
  }

  // A component whose open stopped at a reparse point. `last` holds `digest` for the final component, and null for a middle one.
  function reparsePoint(parent: Pointer, name: string, component: number, last: boolean | null, opened: Pointer[], read: { bytes: number }): FileFact {
    const result = ntOpen(parent, name, false, true);
    if ("status" in result) return notOpened(result.status, component);
    opened.push(result.handle);
    const info = new Uint8Array(8);
    const status = query(result.handle, info, FILE_ATTRIBUTE_TAG_INFORMATION);
    if (failed(status)) return errorFact(component, status);
    const tag = new DataView(info.buffer).getUint32(4, true);
    if ((tag & NAME_SURROGATE) !== 0) return link(result.handle, tag, component);
    if (last === null) return { kind: "other" };
    const fact = fileFact(result.handle, component, false, opened, read);
    // Logical bytes need an open that follows the reparse point, so a digest is not possible.
    return last && fact.kind === "file" ? errorFact(component, STATUS_REPARSE_POINT_ENCOUNTERED) : fact;
  }
}

// The record name is `<pid>-<creation time>`. `bun-runner.ts` counts these records as the live descendants of a Job.
export function recordProcess(directory: string): void {
  writeFileSync(join(directory, `${process.pid}-${processCreationTime(process.pid)}`), "");
}

// Script mode: `bun win32.ts <records> <hold ms> <ready file>`. The process inherits the pipes of its parent and holds them.
if (import.meta.main) {
  const [records, holdMs, ready] = process.argv.slice(2);
  recordProcess(records);
  writeFileSync(ready, "");
  // Other files load this module with `require`, which refuses a module with a top-level await.
  Bun.sleepSync(Number(holdMs));
  process.stderr.write("late\n");
}
