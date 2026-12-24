// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 plan.md D2 and D3, data-model §1 to §5, and research R3 to R8: the schedule and the gate rules of the background fetch.
// The gate decides only from the configuration listing, the `ls-remote --get-url` output, the service environment, and the shell facts.

import { hasDosDrivePrefix } from "../contracts/drive-prefix";
import { COMMIT_OUTPUT_TAIL_BYTES, COMMIT_OUTPUT_TAIL_LINES } from "../contracts/limits";
import { tailLines } from "../contracts/operations";
import { redactUrlUserInfo, tailWithin } from "../contracts/submodules";
import type { FrameWriter } from "./transport";
import { displayValue, environmentValue, keyParts, type ConfigEntry, type ServiceEnvironment } from "./trust";

// Data-model §1, and the 003 `sshClient` that the shell forwards with it (contract Δ2, contract gap G1).
export interface BackgroundSettings {
  enabled: boolean;
  minutes: number;
  remotes: "default" | "all";
  sshClient: "git" | "plink";
}

// Data-model §3.
export type SkipReason = "trust" | "review" | "helper" | "remote-helper" | "scheme" | "ssh-program" | "putty" | "git-proxy" | "connection";
export type PauseReason = "offline" | "cost-unknown" | "metered" | "hidden" | "unsupported";

// Data-model §5.
export type NetworkFacts =
  | { profile: boolean; costType: "unrestricted" | "fixed" | "variable" | "unknown"; roaming: boolean; overDataLimit: boolean; backgroundRestricted: boolean; visible: boolean; minimized: boolean }
  | { unsupported: true }
  | { failed: true };

// Research R8: run only for Unrestricted without Roaming, OverDataLimit, and BackgroundDataUsageRestricted.
export function pauseOf(f: NetworkFacts): PauseReason | null {
  if ("unsupported" in f) return "unsupported";
  if ("failed" in f) return "cost-unknown";
  if (!f.visible || f.minimized) return "hidden";
  if (!f.profile) return "offline";
  if (f.costType === "unknown") return "cost-unknown";
  if (f.costType !== "unrestricted" || f.roaming || f.overDataLimit || f.backgroundRestricted) return "metered";
  return null;
}

// Research R3 and FR-012: helpers with a documented non-interactive mode, or that only store credentials.
export const ALLOWED_HELPERS: readonly string[] = ["manager", "store", "cache"];

// FR-012: every `credential.helper` and `credential.<url>.helper` value of every scope, without URL matching. An empty value resets the list.
// Returns the first value outside the list, redacted by 001 contract §7, or null when every value is allowed.
export function helperOutside(entries: readonly ConfigEntry[]): { value: string | null } | null {
  for (const entry of entries) {
    const parts = keyParts(entry.key);
    if (parts === null || parts.section !== "credential" || parts.variable !== "helper" || entry.value === "") continue;
    if (entry.exact && entry.value !== null && ALLOWED_HELPERS.includes(entry.value)) continue;
    return { value: entry.value === null ? null : redactUrlUserInfo(displayValue(parts, entry.value)) };
  }
  return null;
}

// Research R4: the transport that Git starts for a fetch URL (transport.c `transport_get`, connect.c `parse_connect_url`).
export type UrlClass = "remote-helper" | "http" | "ssh" | "git" | "local" | "scheme";
// url.c `is_url`: the first scheme character is alphanumeric.
const URL_SCHEME = /^[A-Za-z0-9][A-Za-z0-9+.-]*/;
const HELPER_PREFIX = /^[A-Za-z0-9][A-Za-z0-9+.-]*::/;

export function urlClass(url: string, windows: boolean): UrlClass {
  if (HELPER_PREFIX.test(url)) return "remote-helper";
  const scheme = URL_SCHEME.exec(url)?.[0];
  if (scheme !== undefined && url.startsWith(`${scheme}://`)) {
    if (scheme === "http" || scheme === "https") return "http";
    if (scheme === "ssh" || scheme === "git+ssh" || scheme === "ssh+git") return "ssh";
    if (scheme === "git") return "git";
    if (scheme === "file") return "local";
    return "scheme";
  }
  return localNotSsh(url, windows) ? "local" : "ssh";
}

// connect.c `url_is_local_not_ssh`: no colon, a slash before the colon, or a valid DOS drive path on Windows.
function localNotSsh(url: string, windows: boolean): boolean {
  const colon = url.indexOf(":");
  const slash = url.indexOf("/");
  if (colon < 0 || (slash >= 0 && slash < colon)) return true;
  return windows && hasDosDrivePrefix(url) && validWin32Path(url.slice(2));
}

// compat/mingw.c `is_valid_win32_path` with `core.protectNTFS` on, the Git for Windows default, after the drive prefix.
const RESERVED = /^(aux|nul|prn|con|conin\$|conout\$|com[1-9]|lpt[1-9])(?=$|[.: ])/i;
function validWin32Path(rest: string): boolean {
  for (const segment of rest.split(/[\\/]/)) {
    if (RESERVED.test(segment)) return false;
    if (/[:<>"|?*\x01-\x1f]/.test(segment)) return false;
    if (/[ .]$/.test(segment) && segment !== "." && segment !== "..") return false;
  }
  return true;
}

// connect.c `parse_connect_url` for a Windows Git: `file://<host>/<share>` and a path that starts with two slashes name a host.
// Windows then connects to that host and can send sign-in data. The path is percent-decoded, as in url.c `url_decode`.
// Contract gap: a mapped drive letter also names a host, and the URL does not show it.
function namesHost(url: string): boolean {
  if (!url.startsWith("file://")) return /^[\\/]{2}/.test(url);
  const path = url.slice("file://".length).replace(/%[0-9a-f]{2}/gi, (code) => String.fromCharCode(parseInt(code.slice(1), 16)));
  return !hasDosDrivePrefix(path) && !/^\/(?![\\/])/.test(path);
}

// git-config(1) documents these `credential` keys, and none changes where the password goes. Each other key belongs to the helper program, for example `credential.httpProxy`.
// `credential.protectProtocol` is not in the list: it lets a URL carry a line break into the helper protocol.
const CREDENTIAL_KEYS: ReadonlySet<string> = new Set(["helper", "username", "usehttppath", "sanitizeprompt", "interactive"]);

// A repository entry that changes where or how the connection goes. A stored password must not go there with no action of the user.
function changesConnection(entry: ConfigEntry, remote: string): boolean {
  if (entry.scope !== "local" && entry.scope !== "worktree") return false;
  const parts = keyParts(entry.key);
  if (parts === null) return false;
  if (parts.section === "http") return true;
  if (parts.section === "remote") return parts.subsection === remote && (parts.variable === "proxy" || parts.variable === "proxyauthmethod");
  if (parts.section === "fetch") return parts.subsection === null && parts.variable === "bundleuri";
  return parts.section === "credential" && !CREDENTIAL_KEYS.has(parts.variable);
}

export interface RemoteFacts {
  environment: ServiceEnvironment;
  sshClient: BackgroundSettings["sshClient"];
  // A Windows Git: the DOS drive rule applies. False for a WSL Git.
  windows: boolean;
  // A WSL Git reads its environment in the distro, so the service has no `GIT_SSH` fact (contract gap G3).
  wsl: boolean;
}

// FR-013 to FR-015 for one remote. `url` is the `ls-remote --get-url` output without its line feed.
export function remoteSkip(entries: readonly ConfigEntry[], remote: string, url: string, f: RemoteFacts): SkipReason | null {
  if (entries.some((e) => e.key === `remote.${remote}.vcs`)) return "remote-helper";
  const kind = urlClass(url, f.windows);
  if (kind === "remote-helper") return "remote-helper";
  if (kind === "scheme") return "scheme";
  // connect.c `git_use_proxy`: GIT_PROXY_COMMAND, then `core.gitProxy`. A WSL Git reads the distro environment (contract gap G3).
  if (kind === "git" && (f.wsl || environmentValue(f.environment, "GIT_PROXY_COMMAND") !== undefined || entries.some((e) => e.key === "core.gitproxy"))) return "git-proxy";
  if (entries.some((e) => changesConnection(e, remote)) || (kind === "local" && f.windows && namesHost(url))) return "connection";
  if (kind !== "ssh") return null;
  // git(1): GIT_SSH_COMMAND and GIT_SSH replace `ssh`. git-config(1): `core.sshCommand` does too. Any of them skips.
  if (f.wsl || environmentValue(f.environment, "GIT_SSH") !== undefined || environmentValue(f.environment, "GIT_SSH_COMMAND") !== undefined) return "ssh-program";
  if (entries.some((e) => e.key === "core.sshcommand")) return "ssh-program";
  if (f.sshClient === "plink") return "putty";
  return null;
}

// Data-model §4.
export interface BackgroundResult {
  repositoryId: string;
  at: string;
  outcome: "running" | "fetched" | "failed" | "stopped" | "skipped" | "paused";
  remote?: string;
  changed?: number;
  exitCode?: number;
  output?: string;
  reason?: SkipReason | PauseReason;
  // Default 2026-12-14: a helper key without a value gives no `value`. ServiceEvent `value` is never null.
  value?: string;
  failures?: BackgroundFailure[];
  // User decision 2026-12-14 (G8): the skipped remotes of the attempt, in fetch order. Orchestrator default 2026-12-14: a `helper` entry keeps its `value`.
  skipped?: { remote: string; reason: SkipReason; value?: string }[];
}

// User decision 2026-12-14 (G7): one failed remote of an attempt. `exitCode` is absent when no exit code exists.
export interface BackgroundFailure {
  remote: string;
  exitCode?: number;
  output: string;
}

// G7: all outputs together keep the bound of one output. The cut keeps the end of the list, as one output keeps its end.
export function boundFailures(failures: readonly BackgroundFailure[]): BackgroundFailure[] {
  let lines = COMMIT_OUTPUT_TAIL_LINES;
  let bytes = COMMIT_OUTPUT_TAIL_BYTES;
  const kept = [...failures].reverse().map((f) => {
    const output = tailWithin(f.output, lines, bytes);
    lines -= tailLines(output);
    bytes -= new TextEncoder().encode(output).length;
    return { ...f, output };
  });
  return kept.reverse();
}

// T052: the production seams of `createSession` option `background`. Each result goes out as the public event frame of contract Δ1.
export function backgroundSeams(runner: { networkFacts(): Promise<NetworkFacts> }, writer: Pick<FrameWriter, "write">) {
  return {
    now: () => performance.now(),
    setTimer(run: () => void, ms: number): () => void {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    networkFacts: () => runner.networkFacts(),
    emit: (result: BackgroundResult) => writer.write({ kind: "public", event: { type: "backgroundFetch", ...result } }),
  };
}

// `silent`: the slot was held (FR-007). `hidden`: the window was hidden or minimized. `done`: any other end.
export type AttemptEnd = "silent" | "hidden" | "done";

export interface ScheduleOptions {
  now(): number;
  setTimer(run: () => void, ms: number): () => void;
  attempt(repositoryId: string, settings: BackgroundSettings): Promise<AttemptEnd>;
}

// Data-model §2: one entry for the active repository. `base` is the time that the next interval counts from.
export function createBackgroundSchedule(o: ScheduleOptions) {
  let settings: BackgroundSettings | null = null;
  let target: string | null = null;
  let entry: { repositoryId: string; base: number; waitSlot: boolean; waitVisible: boolean; fetched: boolean } | null = null;
  let running = false;
  // A `windowShown` during the running attempt. A `hidden` end of that attempt then runs again at once.
  let shownDuring = false;
  let clear: (() => void) | null = null;

  const disarm = () => {
    clear?.();
    clear = null;
  };
  const arm = () => {
    disarm();
    if (entry === null || settings === null || running || entry.waitSlot || entry.waitVisible) return;
    clear = o.setTimer(() => void run(), Math.max(0, entry.base + settings.minutes * 60_000 - o.now()));
  };
  const reset = () => {
    disarm();
    entry = settings?.enabled && target !== null ? { repositoryId: target, base: o.now(), waitSlot: false, waitVisible: false, fetched: false } : null;
    arm();
  };

  async function run(): Promise<void> {
    clear = null;
    if (entry === null || settings === null || running) return;
    const current = entry;
    current.waitSlot = false;
    current.waitVisible = false;
    current.fetched = false;
    running = true;
    shownDuring = false;
    let end: AttemptEnd = "done";
    try {
      end = await o.attempt(current.repositoryId, settings);
    } catch {
      // An unexpected throw counts as `done`, so the next interval tries again. The schedule has no channel for the error.
    } finally {
      running = false;
    }
    if (entry !== current) return arm();
    if (end === "silent") current.waitSlot = true;
    else if (end === "hidden") current.waitVisible = true;
    // A fetch end inside the attempt already moved `base` (data-model §2).
    else if (!current.fetched) current.base = o.now();
    current.fetched = false;
    if (current.waitVisible && shownDuring) return run();
    arm();
  }

  return {
    // `null`: the shell has sent no setting yet, which reads as off (FR-001).
    configure(next: BackgroundSettings | null): void {
      const was = settings;
      settings = next;
      // Edge cases: a new interval counts from the same base.
      if (entry !== null && next?.enabled && was?.enabled) return void arm();
      reset();
    },
    setTarget(repositoryId: string | null): void {
      if (repositoryId === target) return;
      target = repositoryId;
      reset();
    },
    // Data-model §2: any fetch of the repository, by the user or in the background, with any outcome.
    // The syncer calls it before the slot frees, so `slotFreed` finds no wait (data-model §2).
    fetchEnded(repositoryId: string): void {
      if (entry === null || entry.repositoryId !== repositoryId) return;
      entry.base = o.now();
      entry.waitSlot = false;
      if (running) entry.fetched = true;
      arm();
    },
    slotFreed(): void {
      if (entry?.waitSlot && !running) void run();
    },
    windowShown(): void {
      if (running) shownDuring = true;
      else if (entry?.waitVisible) void run();
    },
    // Test view of data-model §2.
    get entry() {
      return entry === null ? null : { repositoryId: entry.repositoryId, due: entry.base + (settings?.minutes ?? 0) * 60_000, waitSlot: entry.waitSlot, waitVisible: entry.waitVisible };
    },
  };
}

export type BackgroundSchedule = ReturnType<typeof createBackgroundSchedule>;
