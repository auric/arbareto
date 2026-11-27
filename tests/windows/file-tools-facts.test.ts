// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 013 T008, T009, and T079: the Windows API probes P5, U3, P6, and P11 of research.md R7, through FFI. `Local: Windows`; the WSL cases are `Local: WSL`.
// Each probe prints `OBSERVATION <task>` lines. A `match=false` line is a finding for research.md R8, not a failure. A case that lacks a capability skips and names it.
// No case opens or runs a file, and no case calls ShellExecute. The OneDrive cases only open existing folders for their attributes and create nothing there.
// The lines carry no local path: each final path is printed relative to a token whose own final path the case read the same way.

import { afterAll, describe, expect, test } from "bun:test";
import { dlopen, FFIType, ptr, read, toArrayBuffer, type Pointer } from "bun:ffi";
import { existsSync, mkdirSync, readdirSync, rmdirSync, symlinkSync } from "node:fs";
import { release } from "node:os";
import { basename, dirname, join, win32 } from "node:path";
import { obs, observationLine } from "../git/fact-runner";
import { fixtureDir, useFixtureRoot } from "../git/fixture-root";
import { inDistro, uncPath, useWslFolder, wslTest, type WslCapability } from "../wsl/wsl-host";
import { printOrigin } from "../origin";

printOrigin("./file-tools-facts.test.ts", import.meta.dir);

const WIN = process.platform === "win32";
const { ptr: P, u32, i32, i8 } = FFIType;
const open = () => ({
  kernel32: dlopen("kernel32.dll", {
    CreateFileW: { args: [P, u32, u32, P, u32, u32, P], returns: P },
    CloseHandle: { args: [P], returns: i32 },
    GetLastError: { args: [], returns: u32 },
    GetFinalPathNameByHandleW: { args: [P, P, u32, u32], returns: u32 },
    GetFileInformationByHandleEx: { args: [P, i32, P, u32], returns: i32 },
    FindFirstVolumeW: { args: [P, u32], returns: P },
    FindNextVolumeW: { args: [P, P, u32], returns: i32 },
    FindVolumeClose: { args: [P], returns: i32 },
    GetVolumePathNamesForVolumeNameW: { args: [P, P, u32, P], returns: i32 },
    LocalFree: { args: [P], returns: P },
    lstrlenW: { args: [P], returns: i32 },
  }).symbols,
  shlwapi: dlopen("shlwapi.dll", {
    AssocIsDangerous: { args: [P], returns: i32 },
    AssocQueryStringW: { args: [u32, u32, P, P, P, P], returns: i32 },
  }).symbols,
  shell32: dlopen("shell32.dll", {
    CommandLineToArgvW: { args: [P, P], returns: P },
  }).symbols,
  ntdll: dlopen("ntdll.dll", {
    RtlQueryProcessPlaceholderCompatibilityMode: { args: [], returns: i8 },
  }).symbols,
});
let dlls: ReturnType<typeof open> | undefined;
const win = () => (dlls ??= open());

// Bun FFI passes a pointer to these bytes. The array keeps them alive until the file ends.
const pinned: Uint8Array[] = [];
const wide = (text: string) => {
  const bytes = new Uint8Array(Buffer.from(`${text}\0`, "utf16le"));
  pinned.push(bytes);
  return ptr(bytes);
};
const utf16 = (buffer: Uint8Array, units: number) => Buffer.from(buffer.buffer, 0, units * 2).toString("utf16le");
type Handle = Pointer | bigint | null;
const valid = (handle: Handle): handle is Pointer => typeof handle === "number" && handle !== 0;
const hex = (n: number) => `0x${(n >>> 0).toString(16).padStart(8, "0")}`;

// Microsoft Learn constants.
const ASSOCF_NONE = 0;
const ASSOCSTR_COMMAND = 1;
const FILE_READ_ATTRIBUTES = 0x80;
const FILE_SHARE_ALL = 7;
const OPEN_EXISTING = 3;
const FILE_FLAG_BACKUP_SEMANTICS = 0x0200_0000;
const FILE_FLAG_OPEN_REPARSE_POINT = 0x0020_0000;
const FILE_NAME_NORMALIZED = 0;
const VOLUME_NAME_DOS = 0;
const VOLUME_NAME_GUID = 1;
const FileAttributeTagInfo = 9;
const FILE_ATTRIBUTE_DIRECTORY = 0x10;
const FILE_ATTRIBUTE_REPARSE_POINT = 0x400;
// winnt.h: `IO_REPARSE_TAG_CLOUD` and `IO_REPARSE_TAG_CLOUD_MASK` (the `CLOUD_1` to `CLOUD_F` tags differ only in the mask bits).
const IO_REPARSE_TAG_CLOUD = 0x9000_001a;
const IO_REPARSE_TAG_CLOUD_MASK = 0x0000_f000;
const PATH_UNITS = 32_768;
const MAX_PATH = 260;

// The OS build with the update build revision (UBR) from the registry, and the architecture.
function osBuild(): string {
  if (!WIN) return `${process.platform}-${release()}-${process.arch}`;
  const q = Bun.spawnSync(["reg.exe", "query", "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion", "/v", "UBR"], { stdout: "pipe", stderr: "pipe", timeout: 10_000 });
  const m = /^\s+UBR\s+REG_DWORD\s+0x([0-9a-f]+)\r?$/im.exec(q.stdout.toString());
  return `windows-${release()}.${m === null ? "unknown" : parseInt(m[1]!, 16)}-${process.env.PROCESSOR_ARCHITECTURE ?? process.arch}`;
}
const HOST = `os=${osBuild()}`;
const line = (task: string, fact: string, expected: unknown, observed: unknown, match?: boolean) => console.log(observationLine(task, obs(fact, expected, observed, match), HOST));

// ---- T008: P5 and U3 ----

const EXTENSIONS = [".bat", ".cmd", ".exe", ".lnk", ".url", ".js", ".ps1", ".hta", ".txt", ".docm", ".vbs", ".msi"] as const;
// research.md R8, scratch run of 2026-11-25 on the reference PC: [AssocIsDangerous, edit HRESULT, edit program file name].
const P5_SCRATCH: Record<(typeof EXTENSIONS)[number], [number, string, string | null]> = {
  ".bat": [1, "0x00000000", "NOTEPAD.EXE"],
  ".cmd": [1, "0x00000000", "NOTEPAD.EXE"],
  ".exe": [1, "0x80070483", null],
  ".lnk": [1, "0x80070483", null],
  ".url": [1, "0x80070483", null],
  ".js": [1, "0x00000000", "NOTEPAD.EXE"],
  ".ps1": [1, "0x00000000", "powershell_ise.exe"],
  ".hta": [1, "0x80070483", null],
  ".txt": [0, "0x00000000", "NOTEPAD.EXE"],
  ".docm": [0, "0x80070483", null],
  ".vbs": [1, "0x00000000", "Notepad.exe"],
  ".msi": [1, "0x80070483", null],
};

// The program of a command line: `CommandLineToArgvW` argument 0, then its file name only, so no folder reaches the line.
function programName(command: string): string {
  const count = new Int32Array(1);
  const argv = win().shell32.CommandLineToArgvW(wide(command), ptr(count)) as Handle;
  if (!valid(argv) || count[0]! < 1) throw new Error(`CommandLineToArgvW failed: ${win().kernel32.GetLastError()}`);
  try {
    const first = read.ptr(argv, 0) as Pointer;
    const units = win().kernel32.lstrlenW(first);
    return win32.basename(Buffer.from(toArrayBuffer(first, 0, units * 2)).toString("utf16le"));
  } finally {
    win().kernel32.LocalFree(argv);
  }
}

// ---- T079: P11 ----

type Final = { path: string } | { error: number; at: "open" | "final" };

function finalPath(path: string, volume: number, flags = FILE_FLAG_BACKUP_SEMANTICS): Final {
  const handle = win().kernel32.CreateFileW(wide(path), FILE_READ_ATTRIBUTES, FILE_SHARE_ALL, null, OPEN_EXISTING, flags, null) as Handle;
  if (!valid(handle)) return { error: win().kernel32.GetLastError(), at: "open" };
  try {
    const buffer = new Uint8Array(PATH_UNITS * 2);
    const units = win().kernel32.GetFinalPathNameByHandleW(handle, ptr(buffer), PATH_UNITS, FILE_NAME_NORMALIZED | volume);
    if (units === 0 || units >= PATH_UNITS) return { error: win().kernel32.GetLastError(), at: "final" };
    return { path: utf16(buffer, units) };
  } finally {
    win().kernel32.CloseHandle(handle);
  }
}

function tagInfo(path: string): { attributes: string; tag: string; directory: boolean; cloud: boolean } | { error: number } {
  const handle = win().kernel32.CreateFileW(wide(path), FILE_READ_ATTRIBUTES, FILE_SHARE_ALL, null, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, null) as Handle;
  if (!valid(handle)) return { error: win().kernel32.GetLastError() };
  try {
    const info = new Uint8Array(8);
    if (!win().kernel32.GetFileInformationByHandleEx(handle, FileAttributeTagInfo, ptr(info), 8)) return { error: win().kernel32.GetLastError() };
    const view = new DataView(info.buffer);
    const attributes = view.getUint32(0, true);
    const tag = view.getUint32(4, true);
    return {
      attributes: hex(attributes),
      tag: hex(tag),
      directory: (attributes & FILE_ATTRIBUTE_DIRECTORY) !== 0,
      cloud: (attributes & FILE_ATTRIBUTE_REPARSE_POINT) !== 0 && ((tag & ~IO_REPARSE_TAG_CLOUD_MASK) >>> 0) === IO_REPARSE_TAG_CLOUD,
    };
  } finally {
    win().kernel32.CloseHandle(handle);
  }
}

// The documented name forms of `GetFinalPathNameByHandleW`, for a path that starts with no token.
function form(path: string): string {
  if (path.startsWith("\\\\?\\Volume{")) return "guid";
  if (path.startsWith("\\\\?\\UNC\\")) return "unc";
  if (/^\\\\\?\\[A-Za-z]:\\/.test(path)) return "dos";
  return "other";
}

// A final path relative to the first token whose base path equals it or is a component prefix of it.
function redact(f: Final, bases: [string, Final][]): string {
  if ("error" in f) return `error-${f.at}-${f.error}`;
  for (const [token, base] of bases) {
    if ("error" in base) continue;
    if (f.path === base.path) return token;
    const prefix = base.path.endsWith("\\") ? base.path : `${base.path}\\`;
    if (f.path.startsWith(prefix)) return `${token}\\${f.path.slice(prefix.length)}`;
  }
  return `unmatched-${form(f.path)}`;
}

function mklinkJunction(link: string, target: string): number {
  const r = Bun.spawnSync([join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe"), "/d", "/c", "mklink", "/J", link, target], { stdout: "pipe", stderr: "pipe", timeout: 20_000 });
  return r.exitCode ?? -1;
}

// The parent listing names the link itself, also when its target is gone.
const symlinkPresent = (link: string) => readdirSync(dirname(link)).includes(basename(link));

function removeLink(link: string): void {
  // `rmdir` removes a junction or a directory symlink itself, never its target.
  if (symlinkPresent(link)) rmdirSync(link);
}

function errorCode(e: unknown): string {
  return typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : "unknown";
}

useFixtureRoot();

describe.skipIf(!WIN)("T008, T009, T079 Windows file-tool facts", () => {
  afterAll(() => {
    pinned.splice(0);
  });

  test("T008: P5 AssocIsDangerous and the edit verb (U3)", () => {
    for (const ext of EXTENSIONS) {
      const dangerous = win().shlwapi.AssocIsDangerous(wide(ext));
      const out = new Uint8Array(PATH_UNITS * 2);
      const units = new Uint32Array([PATH_UNITS]);
      const hr = hex(win().shlwapi.AssocQueryStringW(ASSOCF_NONE, ASSOCSTR_COMMAND, wide(ext), wide("edit"), ptr(out), ptr(units)));
      const command = hr === "0x00000000" ? utf16(out, units[0]! - 1) : null;
      if (command !== null) console.log(`DETAIL T008: ${ext} edit command ${JSON.stringify(command)}`);
      const [d, h, p] = P5_SCRATCH[ext];
      line("T008", `P5.${ext}`, { dangerous: d, editHr: h, program: p }, { dangerous: dangerous === 0 ? 0 : 1, editHr: hr, program: command === null ? null : programName(command) });
    }
    expect(EXTENSIONS.length).toBe(12);
  });

  // T009: tasks.md lets the case run only when it cannot open the file. `SHOpenWithDialog` with `OAIF_EXEC` opens the file for any choice but Cancel,
  // and the chosen handler can start outside a Job (COM or packaged-app activation). So no harness can show that the case never opens the file.
  test.skip("T009: P6 SHOpenWithDialog Cancel (dropped: the case cannot exclude an open)", () => {});
  console.log("OBSERVATION T009: P6 unverified reason=open-not-excluded: SHOpenWithDialog(OAIF_EXEC) opens the file for any choice but Cancel, and a handler can start outside the Job. The case did not run.");

  test("T079: P11 junction (mklink /J)", () => {
    const root = fixtureDir("p11-junction");
    const target = join(root, "target");
    const link = join(root, "junction");
    mkdirSync(target);
    const base: [string, Final][] = [["<root>", finalPath(root, VOLUME_NAME_GUID)]];
    try {
      const made = mklinkJunction(link, target);
      line("T079", "P11.junction-mklink-exit", 0, made);
      expect(made).toBe(0);
      line("T079", "P11.junction-guid", "<root>\\target", redact(finalPath(link, VOLUME_NAME_GUID), base));
    } finally {
      removeLink(link);
    }
    line("T079", "P11.junction-removed", false, symlinkPresent(link));
  });

  test("T079: P11 symbolic-link folder", () => {
    const root = fixtureDir("p11-symlink");
    const target = join(root, "target");
    const link = join(root, "symlink");
    mkdirSync(target);
    const base: [string, Final][] = [["<root>", finalPath(root, VOLUME_NAME_GUID)]];
    try {
      try {
        symlinkSync(target, link, "dir");
      } catch (e) {
        console.log(`SKIP T079 symbolic-link folder: the host cannot create one (${errorCode(e)})`);
        line("T079", "P11.symlink-folder", "<root>\\target", `unverified-create-${errorCode(e)}`, false);
        return;
      }
      line("T079", "P11.symlink-folder-guid", "<root>\\target", redact(finalPath(link, VOLUME_NAME_GUID), base));
    } finally {
      removeLink(link);
    }
    line("T079", "P11.symlink-removed", false, symlinkPresent(link));
  });

  test("T079: P11 mounted-volume folder", () => {
    const name = new Uint8Array((MAX_PATH + 1) * 2);
    const find = win().kernel32.FindFirstVolumeW(ptr(name), MAX_PATH + 1) as Handle;
    if (!valid(find)) throw new Error(`FindFirstVolumeW failed: ${win().kernel32.GetLastError()}`);
    let found: { volume: string; folder: string } | null = null;
    try {
      do {
        const volume = utf16(name, new Uint16Array(name.buffer).indexOf(0));
        const list = new Uint8Array(PATH_UNITS * 2);
        const length = new Uint32Array(1);
        if (!win().kernel32.GetVolumePathNamesForVolumeNameW(wide(volume), ptr(list), PATH_UNITS, ptr(length))) continue;
        // A REG_MULTI_SZ-style list: each name ends with NUL, and an empty name ends the list.
        const names = utf16(list, length[0]!).split("\0").filter((n) => n !== "");
        const folder = names.find((n) => !/^[A-Za-z]:\\$/.test(n));
        if (folder !== undefined) {
          found = { volume, folder };
          break;
        }
      } while (win().kernel32.FindNextVolumeW(find, ptr(name), MAX_PATH + 1));
    } finally {
      win().kernel32.FindVolumeClose(find);
    }
    if (found === null) {
      console.log("SKIP T079 mounted-volume folder: no volume has a folder mount point on this host");
      line("T079", "P11.mounted-volume-folder", "the volume GUID path", "unverified-none", false);
      return;
    }
    const f = finalPath(found.folder, VOLUME_NAME_GUID);
    line("T079", "P11.mounted-volume-folder-guid", "<volume>", redact(f, [["<volume>", { path: found.volume }]]));
  });

  test("T079: P11 SMB share (the fixture root through \\\\localhost\\<drive>$)", () => {
    const root = fixtureDir("p11-smb");
    const target = join(root, "target");
    mkdirSync(target);
    const dos = finalPath(root, VOLUME_NAME_DOS);
    if ("error" in dos || !/^\\\\\?\\[A-Za-z]:\\/.test(dos.path)) throw new Error("the fixture root has no DOS final path");
    const unc = `\\\\localhost\\${dos.path[4]}$\\${dos.path.slice(7)}\\target`;
    const guid = finalPath(unc, VOLUME_NAME_GUID);
    if ("error" in guid && guid.at === "open") {
      console.log(`SKIP T079 SMB share: \\\\localhost\\<drive>$ is not reachable (Win32 ${guid.error})`);
      line("T079", "P11.smb", "a final path or an error", `unverified-open-${guid.error}`, false);
      return;
    }
    const uncBase: Final = { path: `\\\\?\\UNC\\localhost\\${dos.path[4]}$\\${dos.path.slice(7)}` };
    const bases: [string, Final][] = [["<root-unc>", uncBase], ["<root>", finalPath(root, VOLUME_NAME_GUID)]];
    line("T079", "P11.smb-guid", "record", redact(guid, bases), true);
    line("T079", "P11.smb-dos", "<root-unc>\\target", redact(finalPath(unc, VOLUME_NAME_DOS), bases));
  });

  test("T079: P11 OneDrive folder and placeholder mode", () => {
    const mode = win().ntdll.RtlQueryProcessPlaceholderCompatibilityMode();
    const root = process.env.OneDrive;
    if (root === undefined || root === "" || !existsSync(root)) {
      console.log("SKIP T079 OneDrive folder: no OneDrive folder on this host");
      line("T079", "P11.onedrive", "a OneDrive folder", `unverified-none mode=${mode}`, false);
      return;
    }
    const rootGuid = finalPath(root, VOLUME_NAME_GUID);
    line("T079", "P11.onedrive-root-guid", "<onedrive>", redact(rootGuid, [["<onedrive>", finalPath(root, VOLUME_NAME_GUID)]]));
    line("T079", "P11.onedrive-root-tag", "record", { ...tagInfo(root), mode }, true);
    // Only the names of the root are read. No folder below the root is listed, so no placeholder gets populated.
    const folders: { info: ReturnType<typeof tagInfo>; path: string }[] = [];
    for (const name of readdirSync(root)) {
      const path = join(root, name);
      const info = tagInfo(path);
      if (!("error" in info) && info.directory) folders.push({ info, path });
    }
    const placeholder = folders.find((f) => !("error" in f.info) && f.info.cloud);
    const cloud = folders.filter((f) => !("error" in f.info) && f.info.cloud).length;
    line("T079", "P11.onedrive-subfolders", "record", { folders: folders.length, cloudTagged: cloud, mode }, true);
    if (placeholder === undefined) {
      console.log(`SKIP T079 OneDrive placeholder subfolder: no subfolder of the OneDrive root has a cloud reparse tag in this process (mode ${mode})`);
      line("T079", "P11.onedrive-placeholder", "a placeholder subfolder", `unverified-none mode=${mode}`, false);
      return;
    }
    const { attributes, tag } = placeholder.info as { attributes: string; tag: string };
    line("T079", "P11.onedrive-placeholder-tag", "record", { attributes, tag, mode }, true);
    line("T079", "P11.onedrive-placeholder-guid", "<onedrive>\\<placeholder>", redact(finalPath(placeholder.path, VOLUME_NAME_GUID), [["<onedrive>", rootGuid]]).replace(/^<onedrive>\\[^\\]+$/, "<onedrive>\\<placeholder>"));
  });
});

// ---- T079 WSL cases ----

const NEEDS: WslCapability[] = ["wsl-fixture-fs-id"];
describe.skipIf(!WIN)("T079 WSL share facts", () => {
  useWslFolder();

  wslTest("T079: P11 distro symlinks over the WSL share", NEEDS, (w) => {
    const dir = `${w.folder}/p11`;
    const at = `${HOST} distro=${w.distro}`;
    const say = (fact: string, expected: unknown, observed: unknown, match?: boolean) => console.log(observationLine("T079", obs(fact, expected, observed, match), at));
    try {
      inDistro(w.distro, ["/usr/bin/mkdir", "-p", "--", `${dir}/target`]);
      inDistro(w.distro, ["/usr/bin/ln", "-s", "--", "target", `${dir}/rel`]);
      inDistro(w.distro, ["/usr/bin/ln", "-s", "--", `${dir}/target`, `${dir}/abs`]);
      const folderDos = finalPath(uncPath(w, w.folder), VOLUME_NAME_DOS);
      const bases: [string, Final][] = [["<wsl-folder>", folderDos]];
      say("P11.wsl-folder-dos", "<wsl-folder>", redact(folderDos, bases));
      say("P11.wsl-folder-dos-form", "unc", "error" in folderDos ? `error-${folderDos.at}-${folderDos.error}` : form(folderDos.path));
      say("P11.wsl-target-guid", "record", redact(finalPath(uncPath(w, `${dir}/target`), VOLUME_NAME_GUID), bases), true);
      for (const link of ["rel", "abs"]) {
        say(`P11.wsl-${link}-guid`, "record", redact(finalPath(uncPath(w, `${dir}/${link}`), VOLUME_NAME_GUID), bases), true);
        say(`P11.wsl-${link}-dos`, "<wsl-folder>\\p11\\target", redact(finalPath(uncPath(w, `${dir}/${link}`), VOLUME_NAME_DOS), bases));
      }
    } finally {
      inDistro(w.distro, ["/usr/bin/rm", "-rf", "--one-file-system", "--", dir]);
    }
  }, 120_000);

  wslTest("T079: P11 Windows directory symlink to the distro share root", NEEDS, (w) => {
    const at = `${HOST} distro=${w.distro}`;
    const say = (fact: string, expected: unknown, observed: unknown, match?: boolean) => console.log(observationLine("T079", obs(fact, expected, observed, match), at));
    const share = uncPath(w, "/");
    const link = join(fixtureDir("p11-wsl-root"), "distro-root");
    const bases: [string, Final][] = [["<wsl-root>", finalPath(share, VOLUME_NAME_DOS)]];
    say("P11.wsl-root-dos", "<wsl-root>", redact(finalPath(share, VOLUME_NAME_DOS), bases));
    try {
      try {
        symlinkSync(share, link, "dir");
      } catch (e) {
        console.log(`SKIP T079 Windows symlink to the distro share root: the host cannot create one (${errorCode(e)})`);
        say("P11.wsl-root-symlink", "record", `unverified-create-${errorCode(e)}`, false);
        return;
      }
      say("P11.wsl-root-symlink-guid", "record", redact(finalPath(link, VOLUME_NAME_GUID), bases), true);
      say("P11.wsl-root-symlink-dos", "<wsl-root>", redact(finalPath(link, VOLUME_NAME_DOS), bases));
    } finally {
      removeLink(link);
    }
    say("P11.wsl-root-symlink-removed", false, symlinkPresent(link));
  }, 120_000);
});
