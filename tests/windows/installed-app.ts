// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T151: find, isolate, and start the installed Arbareto package. Run as `bun tests/windows/installed-app.ts --launch <root> [--no-identity]`.

import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, sep } from "node:path";
import tauri from "../../src-tauri/tauri.conf.json";
import { FIXED_IDENTITY, ownedPath, removedByT043 } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { createSuspended, ownTree, processCreationTime, processEntries, type JobAccounting, type ProcessEntry, type ProcessTree } from "../git/win32";
import { ControlType, findWithin, invoke } from "./uia";

export type RefusalCode = "ENTRY_INVALID" | "OUTSIDE_LOCALAPPDATA" | "BAD_ROOT" | "ANOTHER_INSTANCE" | "APP_ABSENT";

export class InstalledAppRefusal extends Error {
  constructor(
    readonly code: RefusalCode,
    detail: string,
  ) {
    super(`${code}: ${detail}`);
  }
}

// The values that the Tauri NSIS template writes under `UNINSTKEY` (tauri-bundler 2.11.0 `installer.nsi`:460 and 467).
export interface UninstallEntry {
  installLocation: unknown;
  mainBinaryName: unknown;
}

export interface InstalledApp {
  exe: string;
  mainBinaryName: string;
  sha256: string;
}

export type Discovery = { app: InstalledApp } | { skip: string };

// Bounds of the PowerShell probes.
export const PROBE_TIMEOUT_MS = 30_000;
const PROBE_MAX_BYTES = 16 * 1024 * 1024;
export const WAIT_MS = 10_000;
// The time limit of a hook that stops owned applications.
export const HOOK_LIMIT_MS = 2 * WAIT_MS + PROBE_TIMEOUT_MS;

// App texts that several packaged tests use.
// `VIEW_OPTIONS` of src/frontend/app/Workbench.tsx: the buttons of the Views control. The Commit view holds the file lists and the message editor (plan.md D15). The History view leaves the UIA tree while it is hidden.
export const HISTORY_VIEW = "History";
// The first window of a cold app start on a loaded PC can take longer than one `find`.
export const START_WAIT_MS = 60_000;
/** A new profile holds no Git selection, so the boot view offers Select Git (uia.test.ts T241). This is the first element of the window, so its wait covers the app start. */
export async function selectGit(pid: number): Promise<void> {
  const button = await findWithin(pid, "Select Git", ControlType.Button, START_WAIT_MS);
  try {
    invoke(button);
  } finally {
    button.release();
  }
}
export const COMMIT_VIEW = "Commit";
// A page expression. src/frontend/app/Workbench.tsx `statusText`: the first status cell of the footer shows these texts while a read runs or the state is blocked.
// T411: a reconcile block shows counts there. The Remote sync group then holds its reason (SyncToolbar.tsx `quietText`).
export const SETTLED = `!['Refreshing…', 'State unknown'].includes((document.querySelector('[data-slot=status-region] footer')?.querySelector('span[role=status]:not([tabindex])')?.textContent ?? '').trim()) && !(document.querySelector('[role=group][aria-label="Remote sync"]')?.textContent ?? '').includes('The status read after the last operation is still running.')`;
// The local branch row name of src/frontend/refs/ReferencesSidebar.tsx for a branch without an upstream.
export const localRow = (name: string, current = false) => [name, "local branch", ...(current ? ["Current"] : []), "No upstream"].join(", ");

export function powershellJson(script: string): unknown {
  const root = process.env.SystemRoot;
  if (!root) throw new Error("SystemRoot is not set");
  const proc = Bun.spawnSync(
    [join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), "-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n${script}`],
    { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: PROBE_TIMEOUT_MS, maxBuffer: PROBE_MAX_BYTES },
  );
  if (proc.exitCode !== 0) throw new Error(`powershell exited ${proc.exitCode}: ${proc.stderr.toString()}`);
  return JSON.parse(proc.stdout.toString());
}

// Microsoft Learn "Make text bigger": HKCU\Software\Microsoft\Accessibility `TextScaleFactor` (DWORD, 100 to 225). An absent value is 100.
export const windowsTextSize = () =>
  powershellJson(`$v = (Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Accessibility' -Name TextScaleFactor -ErrorAction SilentlyContinue).TextScaleFactor
ConvertTo-Json -Compress -InputObject $(if ($null -eq $v) { 100 } else { [int]$v })`) as number;

const quoted = (text: string) => `'${text.replaceAll("'", "''")}'`;

// The HWND of each Explorer window that Shell.Application lists.
export function explorerWindows(): number[] {
  return powershellJson("ConvertTo-Json -Compress -InputObject @(@((New-Object -ComObject Shell.Application).Windows() | ForEach-Object { [int64]$_.HWND }))") as number[];
}

// Explorer opens a reveal in the shell process, and Shell.Application reads the windows of that process. Another user cannot reach either one.
// Microsoft Learn `GetShellWindow` gives the shell window. CIM `GetOwnerSid` gives the owner of its process.
// The result is a skip reason only when both SIDs are known and differ. An unknown owner gives null, so the case runs.
export function shellOwnerSkip(): string | null {
  const facts = powershellJson(`$u = Add-Type -PassThru -Namespace Arbareto -Name Shell -MemberDefinition '[DllImport("user32.dll")] public static extern System.IntPtr GetShellWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr window, out uint id);'
$id = [uint32]0
$window = $u::GetShellWindow()
if ($window -ne [IntPtr]::Zero) { [void]$u::GetWindowThreadProcessId($window, [ref]$id) }
$owner = $null
if ($id -ne 0) {
  $process = Get-CimInstance Win32_Process -Filter "ProcessId=$id"
  if ($null -ne $process) { $r = Invoke-CimMethod -InputObject $process -MethodName GetOwnerSid; if ($r.ReturnValue -eq 0) { $owner = $r.Sid } }
}
ConvertTo-Json -Compress -InputObject @{ pid = $id; owner = $owner; self = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value }`) as { pid: number; owner: string | null; self: string };
  console.log(`OBSERVATION shell process: ${JSON.stringify(facts)}`);
  return facts.owner === null || facts.owner === facts.self ? null : `missing capability own-shell: the shell process ${facts.pid} belongs to ${facts.owner}, and the test runs as ${facts.self}`;
}

const REVEAL_WAIT_MS = 15_000;
const REVEAL_POLL_MS = 20;

export interface Reveal {
  found: boolean;
  selected: string[];
  preexisting: boolean;
}

// Shell.Application gives the folder path and the selected items of each Explorer window. Only a window on `dir` whose HWND is not in `before` closes, also after a failed probe.
export function explorerReveal(dir: string, before: readonly number[]): Reveal {
  const head = `$dir = ${quoted(dir)}
$before = @(${before.join(",")})
$shell = New-Object -ComObject Shell.Application
`;
  try {
    return powershellJson(`${head}$found = $null
$selected = @()
$end = [DateTime]::UtcNow.AddMilliseconds(${REVEAL_WAIT_MS})
while ([DateTime]::UtcNow -lt $end) {
  foreach ($w in @($shell.Windows())) { try { if ($w.Document.Folder.Self.Path -eq $dir) { $found = $w } } catch {} }
  if ($null -ne $found) { $selected = @($found.Document.SelectedItems() | ForEach-Object { $_.Path }); if ($selected.Count -gt 0) { break } }
  Start-Sleep -Milliseconds ${REVEAL_POLL_MS}
}
$hwnd = if ($null -ne $found) { [int64]$found.HWND } else { $null }
$preexisting = $null -ne $found -and $before -contains $hwnd
if ($null -ne $found -and -not $preexisting) { $found.Quit() }
ConvertTo-Json -Compress -InputObject @{ found = $null -ne $found; selected = $selected; preexisting = $preexisting }`) as Reveal;
  } catch (error) {
    try {
      powershellJson(`${head}foreach ($w in @($shell.Windows())) { try { if ($w.Document.Folder.Self.Path -eq $dir -and $before -notcontains [int64]$w.HWND) { $w.Quit() } } catch {} }
'null'`);
    } catch (cleanup) {
      throw new AggregateError([error, cleanup], "the Explorer probe and its cleanup failed");
    }
    throw error;
  }
}

// SHCTX is HKCU for `installMode` `currentUser` (src-tauri/tauri.conf.json). The key name is `${PRODUCTNAME}`.
export function readUninstallEntry(): UninstallEntry | null {
  const key = `Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${tauri.productName}`;
  return powershellJson(
    `$k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('${key}')
if ($null -eq $k) { 'null' } else { ConvertTo-Json -Compress -InputObject @{ installLocation = $k.GetValue('InstallLocation'); mainBinaryName = $k.GetValue('MainBinaryName') } }`,
  ) as UninstallEntry | null;
}

// Feature 012 T044: `ARBARETO_APP_DIR` names a copied app folder (research.md R7 T041). It holds `arbareto.exe` and its `arbareto-git.exe` sidecar, as the installer does.
// Without it, only `ARBARETO_INSTALLED_APP=1` names the installed app. Set that variable only in Windows Sandbox. Null means that no app is under test.
export function readAppFolder(env: Record<string, string | undefined> = process.env, readEntry = readUninstallEntry): UninstallEntry | null {
  const dir = env.ARBARETO_APP_DIR;
  if (dir) return { installLocation: `"${dir}"`, mainBinaryName: "arbareto.exe" };
  if (env.ARBARETO_INSTALLED_APP !== "1") return null;
  const entry = readEntry();
  // A requested app that is absent fails, so a release run never passes by a skip.
  if (entry === null) throw new InstalledAppRefusal("APP_ABSENT", `no uninstall entry HKCU\\...\\Uninstall\\${tauri.productName}`);
  return entry;
}

const fold = (path: string) => path.toLowerCase();
const sha256 = (path: string) => new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex");

// The template writes `InstallLocation` as `"$INSTDIR"` and `MainBinaryName` as `${MAINBINARYNAME}.exe`.
// `findInstalledApp` without the hash, so a cold run does not read the executable before its start.
export function locateInstalledApp(read: () => UninstallEntry | null = readAppFolder, localAppData = process.env.LOCALAPPDATA): Discovery {
  if (process.platform !== "win32") return { skip: "the installed package exists only on Windows" };
  const entry = read();
  if (entry === null) return { skip: "no app under test: set ARBARETO_APP_DIR to a copied app folder (012 research.md R7 T041), or ARBARETO_INSTALLED_APP=1 in Windows Sandbox" };
  const { installLocation: location, mainBinaryName: name } = entry;
  if (typeof location !== "string" || location.length < 3 || !location.startsWith('"') || !location.endsWith('"')) {
    throw new InstalledAppRefusal("ENTRY_INVALID", `InstallLocation is not a quoted path: ${JSON.stringify(location)}`);
  }
  if (typeof name !== "string" || name === "" || basename(name) !== name) {
    throw new InstalledAppRefusal("ENTRY_INVALID", `MainBinaryName is not a file name: ${JSON.stringify(name)}`);
  }
  const exe = join(location.slice(1, -1), name);
  if (!isAbsolute(exe)) throw new InstalledAppRefusal("ENTRY_INVALID", `InstallLocation is not absolute: ${location}`);
  if (!existsSync(exe) || !statSync(exe).isFile()) throw new InstalledAppRefusal("APP_ABSENT", `no app at ${exe}`);
  if (!localAppData) throw new InstalledAppRefusal("OUTSIDE_LOCALAPPDATA", "LOCALAPPDATA is not set");
  const real = realpathSync.native(exe);
  // Windows paths ignore case.
  if (!fold(real).startsWith(fold(realpathSync.native(localAppData) + sep))) {
    throw new InstalledAppRefusal("OUTSIDE_LOCALAPPDATA", `${real} is outside ${localAppData}`);
  }
  return { app: { exe: real, mainBinaryName: name, sha256: "not hashed before the cold run" } };
}

// The default honors `ARBARETO_APP_DIR`, so no packaged test starts the installed app while it is set (T086).
export function findInstalledApp(read: () => UninstallEntry | null = readAppFolder, localAppData = process.env.LOCALAPPDATA): Discovery {
  const found = locateInstalledApp(read, localAppData);
  if ("skip" in found) return found;
  const app = { ...found.app, sha256: sha256(found.app.exe) };
  console.log(`ORIGIN ${app.exe} sha256=${app.sha256}`);
  return { app };
}

export interface AppEnv {
  env: Record<string, string>;
  set: { HOME: string; XDG_CONFIG_HOME: string; GIT_CONFIG_GLOBAL: string; ARBARETO_PROFILE_ROOT: string };
  removed: string[];
}

// `USERPROFILE` stays, and no `GIT_CONFIG_NOSYSTEM` applies, so system configuration stays active.
// `ARBARETO_PROFILE_ROOT` (T360, src-tauri/src/profile.rs) must name an existing folder, or the app exits with code 2.
export function appEnv(root: string, noIdentity: boolean, base: Record<string, string | undefined> = process.env): AppEnv {
  if (!isAbsolute(root) || !existsSync(root) || !statSync(root).isDirectory()) throw new InstalledAppRefusal("BAD_ROOT", `not an existing absolute folder: ${root}`);
  const owned = realpathSync.native(root);
  const home = ownedPath(owned, "home");
  const set = {
    HOME: home,
    XDG_CONFIG_HOME: ownedPath(owned, "home", ".config"),
    GIT_CONFIG_GLOBAL: ownedPath(owned, "home", ".gitconfig"),
    ARBARETO_PROFILE_ROOT: ownedPath(owned, "profile"),
  };
  mkdirSync(set.XDG_CONFIG_HOME, { recursive: true });
  mkdirSync(set.ARBARETO_PROFILE_ROOT, { recursive: true });
  writeFileSync(set.GIT_CONFIG_GLOBAL, noIdentity ? "[user]\n\tuseConfigOnly = true\n" : `[user]\n\tname = ${FIXED_IDENTITY.name}\n\temail = ${FIXED_IDENTITY.email}\n`);
  const env: Record<string, string> = {};
  const removed: string[] = [];
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined || key.toUpperCase() in set) continue;
    if (removedByT043(key) || key.toUpperCase() === "GIT_CONFIG_NOSYSTEM") removed.push(key);
    else env[key] = value;
  }
  return { env: { ...env, ...set }, set, removed };
}

// Prints names and owned values only. A removed value can hold a credential.
export function printEnv(result: AppEnv): void {
  for (const [key, value] of Object.entries(result.set)) console.log(`ENV set ${key}=${value}`);
  for (const key of result.removed) console.log(`ENV removed ${key}`);
}

// `git config list -z --show-origin` prints `<origin>NUL<key>LF<value>NUL` for each entry.
export function printSystemConfig(git: string, env: Record<string, string>): void {
  const proc = Bun.spawnSync([git, "config", "list", "--system", "--show-origin", "-z"], { env, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: PROBE_TIMEOUT_MS, maxBuffer: PROBE_MAX_BYTES });
  if (proc.exitCode !== 0) throw new Error(`git config list --system exited ${proc.exitCode}: ${proc.stderr.toString()}`);
  const fields = proc.stdout.toString().split("\0");
  const files = new Set<string>();
  for (let i = 0; i + 1 < fields.length; i += 2) {
    console.log(`SYSTEM_CONFIG ${fields[i]} ${fields[i + 1]!.replace("\n", "=")}`);
    if (fields[i]!.startsWith("file:")) files.add(fields[i]!.slice("file:".length));
  }
  for (const file of files) console.log(`SYSTEM_CONFIG_SHA256 ${file} ${existsSync(file) ? sha256(file) : "missing"}`);
}

// `created` is `CreationDate`. CIM keeps microseconds only.
export interface ProcessRecord extends ProcessEntry {
  commandLine: string | null;
}

// Each call starts PowerShell, which can take more than its limit on a loaded PC. Use `processEntries` when no command line is necessary.
export function processRecords(): ProcessRecord[] {
  return powershellJson(
    `$r = @(Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ pid = $_.ProcessId; parent = $_.ParentProcessId; name = $_.Name; commandLine = $_.CommandLine; created = if ($_.CreationDate) { $_.CreationDate.ToFileTimeUtc().ToString() } else { $null } } })
ConvertTo-Json -Compress -InputObject $r`,
  ) as ProcessRecord[];
}

// A parent PID can belong to a newer process after the parent exits. A child is never older than its parent.
export function descendants(rootPid: number): ProcessRecord[];
export function descendants<R extends ProcessEntry>(rootPid: number, records: R[]): R[];
export function descendants(rootPid: number, records: ProcessEntry[] = processRecords()): ProcessEntry[] {
  const root = records.find((r) => r.pid === rootPid);
  if (!root) return [];
  const found: ProcessEntry[] = [];
  const queue = [root];
  for (let parent = queue.shift(); parent; parent = queue.shift()) {
    for (const r of records) {
      if (r.parent !== parent.pid || r.pid === parent.pid || r.created === null || parent.created === null || BigInt(r.created) < BigInt(parent.created)) continue;
      if (found.includes(r)) continue;
      found.push(r);
      queue.push(r);
    }
  }
  return found;
}

// Each record file is `<pid>-<FILETIME>` (`recordProcess` of tests/git/win32.ts). A process survives when that PID still has that creation time.
export function survivingRecords(directory: string): string[] {
  return readdirSync(directory).filter((name) => {
    const match = /^(\d+)-(\d+)$/.exec(name);
    return match !== null && processCreationTime(Number(match[1])) === BigInt(match[2]!);
  });
}

export interface OwnedProcess {
  pid: number;
  exited: Promise<number>;
  // True when the live process `pid` is in the owned Job, before `stop`.
  holds(pid: number): boolean;
  // The CPU, process, and peak committed memory totals of the owned Job, before `stop`.
  accounting(): JobAccounting;
  // Ends the owned tree only.
  stop(): void;
}

// The app is a GUI process, so no output is read. The root joins the Job before its first instruction, so each child joins it too.
// The Job ends the tree when its last handle closes, as the libuv Job of `Bun.spawn` did, so a test process that dies leaves no tree.
// `beforeAssign` runs while the suspended root is outside the Job.
export function spawnOwned(argv: string[], cwd: string, env: Record<string, string>, beforeAssign?: () => void): OwnedProcess {
  const proc = createSuspended(argv, cwd, env);
  let tree: ProcessTree;
  try {
    beforeAssign?.();
    tree = ownTree(proc.pid, true);
  } catch (error) {
    proc.terminate();
    throw error;
  }
  const created = processCreationTime(proc.pid);
  try {
    proc.resume();
  } catch (error) {
    tree.close();
    throw error;
  }
  let open = true;
  return {
    pid: proc.pid,
    exited: proc.exited,
    holds: (pid) => open && tree.holds(pid),
    accounting() {
      if (!open) throw new Error("the owned Job is closed");
      return tree.accounting();
    },
    stop() {
      if (!open) return;
      open = false;
      // Microsoft Learn "Terminating a Process": the process object is signaled only after the system closes its handles. A file of the tree is free only then.
      let left: number[];
      try {
        left = tree.endAndWait(WAIT_MS);
      } finally {
        tree.close();
      }
      if (left.length > 0) throw new Error(`processes of the owned Job still run ${WAIT_MS} ms after the end: ${left.join(", ")}`);
      // Audit for a child that escaped the Job (see `ownTree`). The root is gone, so its record comes from the start. CIM keeps microseconds only.
      if (created === null) return;
      const root: ProcessEntry = { pid: proc.pid, parent: 0, name: "", created: ((created / 10n) * 10n).toString() };
      const childrenIn = (records: ProcessEntry[]) => descendants(proc.pid, [root, ...records.filter((r) => r.pid !== proc.pid)]);
      const entries = processEntries();
      let escaped = childrenIn(entries);
      // `descendants` drops a child without a creation time. CIM can read the time of a process that refuses the query.
      if (entries.some((r) => r.created === null && (r.parent === proc.pid || escaped.some((e) => e.pid === r.parent)))) escaped = childrenIn(processRecords());
      if (escaped.length > 0) throw new Error(`processes outside the owned Job still run: ${escaped.map((r) => `${r.pid} ${r.name}`).join(", ")}`);
    },
  };
}

// The exit code, or null at the bound.
export function waitExit(owned: OwnedProcess, ms = WAIT_MS): Promise<number | null> {
  return Promise.race([owned.exited, Bun.sleep(ms).then(() => null)]);
}

// An instance without the override uses the default WebView2 user-data folder (identifier `io.github.auric.arbareto`), so any other instance refuses the start.
export function startInstalledApp(app: InstalledApp, env: AppEnv, records: ProcessEntry[] = processEntries()): OwnedProcess {
  const others = records.filter((r) => fold(r.name) === fold(app.mainBinaryName));
  if (others.length > 0) throw new InstalledAppRefusal("ANOTHER_INSTANCE", `${app.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}`);
  return spawnOwned([app.exe], env.set.ARBARETO_PROFILE_ROOT, env.env);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const root = args[1];
  const noIdentity = args[2] === "--no-identity";
  if (args[0] !== "--launch" || root === undefined || args.length > (noIdentity ? 3 : 2)) {
    console.error("usage: bun tests/windows/installed-app.ts --launch <root> [--no-identity]");
    process.exit(2);
  }
  try {
    const found = findInstalledApp();
    if ("skip" in found) {
      console.log(`SKIP ${found.skip}`);
      process.exit(1);
    }
    const result = appEnv(root, noIdentity);
    printEnv(result);
    if (GIT === null) console.log("SKIP system configuration: Git executable absent");
    else printSystemConfig(GIT, result.env);
    const owned = startInstalledApp(found.app, result);
    console.log(`STARTED ${owned.pid}`);
    // A Bun 1.5.0 child ends when the Bun process exits, so the launcher stays until the app exits.
    console.log(`EXITED ${await owned.exited}`);
  } catch (error) {
    if (!(error instanceof InstalledAppRefusal)) throw error;
    console.log(`REFUSED ${error.message}`);
    process.exit(1);
  }
}
