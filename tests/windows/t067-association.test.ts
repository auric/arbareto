// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Task T067, probe U2 (research.md): a test-only HKCU association reaches `ShellExecuteExW` without a restart.
// The probe writes HKCU\Software\Classes, so it runs only inside Windows Sandbox. Only the Sandbox logon script sets `ARBARETO_T067_SANDBOX=1`.
// `T067_OUT` names a writable folder on a Sandbox-local volume. A mapped host folder gives no file identity, so the case fails there.

import { expect, test } from "bun:test";
import { dlopen, FFIType, ptr } from "bun:ffi";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { processCreationTime, readIdentity, terminateRecorded } from "../git/win32";
import { waitReady, writeGuiCopy, type ToolReady } from "./merge-tool-fixture";

const EXTENSION = ".arbt067";
const PROG_ID = "Arbareto.T067Probe";
const KEYS = [`Software\\Classes\\${EXTENSION}`, `Software\\Classes\\${PROG_ID}`, `Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\${EXTENSION}`];
const READY_MS = 60_000;

// Microsoft Learn "Predefined Keys": HKEY_CURRENT_USER is `(HKEY)(ULONG_PTR)((LONG)0x80000001)`, so it is sign-extended on x64.
const HKCU = -2147483647n;
const KEY_READ = 0x20019;
const REG_SZ = 1;
const ERROR_SUCCESS = 0;
const ERROR_FILE_NOT_FOUND = 2;
const S_OK = 0;
const ASSOCF_NONE = 0;
const ASSOCSTR_COMMAND = 1;
const PATH_UNITS = 32_768;
const COINIT_APARTMENTTHREADED = 0x2;
const COINIT_DISABLE_OLE1DDE = 0x4;
// The mask of src-tauri/src/open_file.rs.
const SEE_MASK_NOASYNC = 0x100;
const SW_SHOWNORMAL = 1;
// Microsoft Learn SHELLEXECUTEINFOW on x64: 112 bytes; fMask at 4, lpVerb at 16, lpFile at 24, lpDirectory at 40, nShow at 48, hInstApp at 56.
const SEI_BYTES = 112;
const SHCNE_ASSOCCHANGED = 0x08000000;
const SHCNF_IDLIST = 0;
// Microsoft Learn JOBOBJECT_BASIC_PROCESS_ID_LIST: two DWORD counts, then ULONG_PTR process IDs.
const JOB_PID_LIST_CLASS = 3;
const JOB_PID_CAPACITY = 64;

const win = () => ({
  advapi32: dlopen("advapi32.dll", {
    RegSetKeyValueW: { args: [FFIType.i64, FFIType.ptr, FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
    RegDeleteTreeW: { args: [FFIType.i64, FFIType.ptr], returns: FFIType.i32 },
    RegOpenKeyExW: { args: [FFIType.i64, FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr], returns: FFIType.i32 },
    RegCloseKey: { args: [FFIType.u64], returns: FFIType.i32 },
  }).symbols,
  shlwapi: dlopen("shlwapi.dll", {
    AssocQueryStringW: { args: [FFIType.u32, FFIType.u32, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    AssocIsDangerous: { args: [FFIType.ptr], returns: FFIType.i32 },
  }).symbols,
  shell32: dlopen("shell32.dll", {
    ShellExecuteExW: { args: [FFIType.ptr], returns: FFIType.i32 },
    SHChangeNotify: { args: [FFIType.i32, FFIType.u32, FFIType.ptr, FFIType.ptr], returns: FFIType.void },
  }).symbols,
  ole32: dlopen("ole32.dll", { CoInitializeEx: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.i32 } }).symbols,
  kernel32: dlopen("kernel32.dll", {
    CreateJobObjectW: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.ptr },
    AssignProcessToJobObject: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    GetCurrentProcess: { args: [], returns: FFIType.ptr },
    QueryInformationJobObject: { args: [FFIType.ptr, FFIType.i32, FFIType.ptr, FFIType.u32, FFIType.ptr], returns: FFIType.i32 },
  }).symbols,
});

const wide = (s: string) => Buffer.from(`${s}\0`, "utf16le");
const hex = (n: number) => `0x${(n >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const log = (label: string, value: unknown) => console.log(`OBSERVATION T067 ${label}: ${JSON.stringify(value)}`);

function keyStatus(w: ReturnType<typeof win>, subKey: string): number {
  const handle = new BigUint64Array(1);
  const status = w.advapi32.RegOpenKeyExW(HKCU, ptr(wide(subKey)), 0, KEY_READ, ptr(handle));
  if (status === ERROR_SUCCESS) w.advapi32.RegCloseKey(handle[0]!);
  return status;
}

function setDefault(w: ReturnType<typeof win>, subKey: string, value: string): number {
  const data = wide(value);
  return w.advapi32.RegSetKeyValueW(HKCU, ptr(wide(subKey)), null, REG_SZ, ptr(data), data.byteLength);
}

function command(w: ReturnType<typeof win>, verb: string): { hr: string; command: string | null } {
  const out = new Uint16Array(PATH_UNITS);
  const units = new Uint32Array([PATH_UNITS]);
  const hr = w.shlwapi.AssocQueryStringW(ASSOCF_NONE, ASSOCSTR_COMMAND, ptr(wide(EXTENSION)), ptr(wide(verb)), ptr(out), ptr(units));
  return { hr: hex(hr), command: hr === S_OK ? Buffer.from(out.buffer, 0, (units[0]! - 1) * 2).toString("utf16le") : null };
}

// The arguments of open_file.rs `run`: the verb (null = default), the file, no working folder, SW_SHOWNORMAL.
function execute(w: ReturnType<typeof win>, verb: string | null, file: string): boolean {
  const info = new Uint8Array(SEI_BYTES);
  const view = new DataView(info.buffer);
  const verbText = verb === null ? null : wide(verb);
  const fileText = wide(file);
  view.setUint32(0, SEI_BYTES, true);
  view.setUint32(4, SEE_MASK_NOASYNC, true);
  view.setBigUint64(16, verbText === null ? 0n : BigInt(ptr(verbText)), true);
  view.setBigUint64(24, BigInt(ptr(fileText)), true);
  view.setInt32(48, SW_SHOWNORMAL, true);
  const ok = w.shell32.ShellExecuteExW(ptr(info)) !== 0;
  log(`ShellExecuteExW ${verb ?? "(default)"}`, { ok, hInstApp: Number(view.getBigUint64(56, true)) });
  // Keep the strings alive across the call.
  void verbText;
  void fileText;
  return ok;
}

// The gate comes before any registry call. Without it, the file never opens a DLL.
const reason = process.platform !== "win32" ? "not Windows" : process.env.ARBARETO_T067_SANDBOX !== "1" ? "ARBARETO_T067_SANDBOX is not 1; the probe writes HKCU and runs only inside Windows Sandbox" : null;
if (reason !== null) console.log(`SKIP T067 U2: ${reason}`);

test.skipIf(reason !== null)(
  "T067 U2: a test-only HKCU association with an edit verb reaches ShellExecuteExW without a restart, and its removal leaves no key",
  async () => {
    const out = process.env.T067_OUT;
    if (out === undefined) throw new Error("set T067_OUT to a writable scratch folder");
    for (const f of ["t067-association.test.ts", "t067-stub.ts", "native-facts.test.ts", "merge-tool-fixture.ts"]) console.log(`ORIGIN ${join(import.meta.dir, f)} sha256 ${sha(join(import.meta.dir, f))}`);
    console.log(`ORIGIN bun ${process.execPath} ${Bun.version} sha256 ${sha(process.execPath)}`);
    const w = win();
    const before = KEYS.map((k) => keyStatus(w, k));
    log("keys before", Object.fromEntries(KEYS.map((k, i) => [k, before[i]])));
    // The keys must not exist, so the finally block deletes only keys that this test made.
    expect(before.every((s) => s === ERROR_FILE_NOT_FOUND)).toBe(true);

    const tool = join(out, "t067-gui-bun.exe");
    writeGuiCopy(process.execPath, tool);
    const stub = join(import.meta.dir, "t067-stub.ts");
    const ready = { open: join(out, "ready-open"), edit: join(out, "ready-edit"), notify: join(out, "ready-edit-notify") };
    for (const dir of Object.values(ready)) mkdirSync(dir, { recursive: true });
    const sample = join(out, `sample${EXTENSION}`);
    writeFileSync(sample, "T067\n");
    log("CoInitializeEx", hex(w.ole32.CoInitializeEx(null, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE)));
    // native-facts.test.ts toolProbe queries its own Job, so the stub must start inside one. Children inherit the Job.
    const job = w.kernel32.CreateJobObjectW(null, null);
    expect(job).not.toBeNull();
    expect(w.kernel32.AssignProcessToJobObject(job, w.kernel32.GetCurrentProcess())).not.toBe(0);

    const members = () => {
      const list = new Uint8Array(8 + 8 * JOB_PID_CAPACITY);
      const view = new DataView(list.buffer);
      if (!w.kernel32.QueryInformationJobObject(job, JOB_PID_LIST_CLASS, ptr(list), list.byteLength, null)) throw new Error("QueryInformationJobObject failed");
      if (view.getUint32(0, true) !== view.getUint32(4, true)) throw new Error(`the Job lists ${view.getUint32(4, true)} of ${view.getUint32(0, true)} processes`);
      return Array.from({ length: view.getUint32(4, true) }, (_, i) => Number(view.getBigUint64(8 + 8 * i, true)));
    };
    // Each process that a launch adds to the Job, with its creation time read while it is a Job member.
    const launched: { pid: number; created: bigint }[] = [];
    const sampleIdentity = readIdentity(sample);
    log("sample identity", sampleIdentity);
    const results: Record<string, unknown> = {};
    // The checks of open_file.rs `run`: Edit needs an edit command, Open needs AssocIsDangerous false.
    // Without them, ShellExecuteExW shows a modal shell dialog, and the synchronous call never returns.
    const launch = async (name: keyof typeof ready, verb: string | null) => {
      const check = verb === "edit" ? command(w, "edit") : { dangerous: w.shlwapi.AssocIsDangerous(ptr(wide(EXTENSION))) };
      log(`check ${name}`, check);
      if ("hr" in check ? check.hr !== hex(S_OK) : check.dangerous !== 0) {
        results[name] = { executed: false, refused: "hr" in check ? "NoEditVerb" : "Dangerous" };
        log(`launch ${name}`, results[name]);
        return false;
      }
      const known = new Set(members());
      const ok = execute(w, verb, sample);
      // Microsoft Learn SEE_MASK_NOASYNC: the call returns after the launch, so a started stub is a Job member now.
      const added = members().filter((pid) => !known.has(pid));
      for (const pid of added) {
        const created = processCreationTime(pid);
        if (created !== null) launched.push({ pid, created });
      }
      log(`new Job members ${name}`, added);
      let facts: ToolReady | null = null;
      try {
        facts = ok ? await waitReady(ready[name], READY_MS) : null;
      } catch (error) {
        log(`stub error ${name}`, String(error));
      }
      const argv = facts === null ? null : (JSON.parse(readFileSync(join(ready[name], "argv.json"), "utf8")) as string[]);
      // CLAUDE.md "No heuristics": the volume serial and the file ID name the file, never the path text. A failed identity read fails the case.
      const identity = argv?.[1] === undefined ? null : readIdentity(argv[1]);
      const sameFile = identity !== null && "fileId" in identity && "fileId" in sampleIdentity && identity.volumeSerial === sampleIdentity.volumeSerial && identity.fileId === sampleIdentity.fileId;
      const stubInLaunch = facts !== null && added.includes(facts.pid);
      results[name] = { executed: ok, started: facts !== null, stubPid: facts?.pid ?? null, stubInLaunch, argv, identity, sameFile };
      log(`launch ${name}`, results[name]);
      return stubInLaunch && sameFile;
    };

    let editSeen = false;
    let openSeen = false;
    let notifySeen: boolean | null = null;
    const after: Record<string, number> = {};
    let editAfterRemoval: { hr: string; command: string | null } | null = null;
    try {
      const line = (dir: string) => `"${tool}" "${stub}" "${dir}" "%1"`;
      const writes = {
        extension: setDefault(w, KEYS[0]!, PROG_ID),
        open: setDefault(w, `${KEYS[1]}\\shell\\open\\command`, line(ready.open)),
        edit: setDefault(w, `${KEYS[1]}\\shell\\edit\\command`, line(ready.edit)),
      };
      log("RegSetKeyValueW", writes);
      expect(Object.values(writes).every((s) => s === ERROR_SUCCESS)).toBe(true);
      // No SHChangeNotify before the first launches: the probe asks whether the shell reads the new keys at once.
      log("AssocQueryStringW open", command(w, "open"));
      editSeen = await launch("edit", "edit");
      openSeen = await launch("open", null);
      if (!editSeen) {
        w.shell32.SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, null, null);
        setDefault(w, `${KEYS[1]}\\shell\\edit\\command`, line(ready.notify));
        notifySeen = await launch("notify", "edit");
      }
    } finally {
      // terminateRecorded gives false for a process that is gone or whose PID now names another process.
      for (const s of launched) log(`process ${s.pid} ended by this test`, terminateRecorded(s.pid, s.created));
      const deletes = Object.fromEntries(KEYS.map((k) => [k, w.advapi32.RegDeleteTreeW(HKCU, ptr(wide(k)))]));
      log("RegDeleteTreeW", deletes);
      for (const k of KEYS) after[k] = keyStatus(w, k);
      log("keys after", after);
      editAfterRemoval = command(w, "edit");
      log("AssocQueryStringW edit after removal", editAfterRemoval);
    }
    log("result", { editSeen, openSeen, notifySeen });
    expect(editSeen).toBe(true);
    expect(openSeen).toBe(true);
    expect(Object.values(after).every((s) => s === ERROR_FILE_NOT_FOUND)).toBe(true);
    expect(editAfterRemoval!.hr).not.toBe(hex(S_OK));
  },
  { timeout: 5 * READY_MS },
);
