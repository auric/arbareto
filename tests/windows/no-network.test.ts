// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 003 T079: no network use without a user network action in the installed package. Spec FR-041, SC-013; plan.md P12. `Local: package`.
// Counters decide, never log text: the `git daemon` access-hook lines, the HTTP request counter, and the SSH connection counter (tasks.md "Test harness rules").
// A focus return counts only as a trusted DOM `focus` event on `window` after the app process owns the foreground window again. `window` focus is the FR-041 trigger of src/frontend/app/Workbench.tsx and src/frontend/state/requests.ts.
// The cases send no OS input. UI Automation SetFocus moves the foreground between an owned WPF window and the app window.
// The case takes the foreground and runs 30 minutes, so it runs only with `ARBARETO_LIVE_INPUT=1` in the 001 T165 measurement account. Otherwise it skips with a reason.
// The closing control runs Git with the app environment against the same remote names, so a proxy or URL rewrite that hides a request turns the case red.
// Control mutation: let the Workbench.tsx `onFocus` handler also start Fetch all remotes; the counter assertion must fail.
// Feature 018 T051 (SC-008): the update check (src/git-service/update-check.ts) is the second service `fetch` call site, after the dictionary download. tests/contracts/network-sites.test.ts counts the call sites.
// The T051 case counts TCP connections to its fixed host. It maps the host to 127.0.0.1 in the hosts file, so it runs only in Windows Sandbox. The shell status `skipped` alone is no proof: it does not see a second call in the service.
// One run covers one build. A `preview` build must connect with the setting on. A `local` build must not connect with a stored `true`, so the test process gives its positive control.
// Control mutation: add a second `checkUpdate` call at the service start; the count with the setting off must not be 0.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedPath, useFixtureRoot } from "../git/fixture-root";
import { fixtureGitPath, GIT } from "../git/git-binary";
import { buildCredentialRemote, credentialHelper, gitOut, gitRun, HTTP_PASSWORD, HTTP_USER, nativeEnv, nativeHost, type GitHost } from "../git/remote-fixtures";
import { processEntries } from "../git/win32";
import { printOrigin } from "../origin";
import { startGitDaemon } from "../support/git-daemon";
import { startHttpRemote, within } from "../support/http-remote";
import { makeKeyPair, sshCommand, sshTools, startSshServer, type SshTools } from "../support/ssh-server";
import { UPDATE_CHECK_DEADLINE_MS, type UpdateStatus } from "../../src/contracts/update-check";
import { appRequest } from "./autofetch-app";
import { connectPage, freePort, IPC_ORIGIN, keyEvents, MOD, watchIpc, type Cdp, type IpcLog } from "./cdp";
import { appEnv, findInstalledApp, HOOK_LIMIT_MS, PROBE_TIMEOUT_MS, selectGit, spawnOwned, startInstalledApp, WAIT_MS, waitExit, type AppEnv, type OwnedProcess } from "./installed-app";
import { withProbe } from "./probe-window";
import { close, ControlType, find, findWindow, focus, foregroundPid, foregroundSkip, inputDesktopSkip, invoke, MAX_CALL_MS, MAX_WAIT_MS, setValue, UiaError, type Element } from "./uia";

for (const helper of ["./autofetch-app.ts", "./cdp.ts", "./uia.ts", "./installed-app.ts", "./probe-window.ts", "../support/git-daemon.ts", "../support/http-remote.ts", "../support/ssh-server.ts"]) printOrigin(helper, import.meta.dir);
// The package under test holds these sources. The `ORIGIN` line of `findInstalledApp` names the installed binary and its SHA-256.
for (const source of ["../../src/frontend/app/Workbench.tsx", "../../src/frontend/state/requests.ts", "../../src/git-service/update-check.ts"]) printOrigin(source, import.meta.dir);

const TASK = "T079";
// Spec SC-013: 30 minutes and several focus returns; tasks.md T079: at least five.
const IDLE_MS = 30 * 60_000;
const RETURNS = 5;
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const KEY_WAIT_MS = 10_000;
// An open and its reads, or the end of every IPC call in flight.
const ACTION_WAIT_MS = 30_000;
const GIT_WAIT_MS = 60_000;
// The bound of each server stop (tests/support).
const STOP_MS = 10_000;
// Key generation, the bare remote, and two clones with their configuration.
const SETUP_MS = 5 * 60_000;
const FOREGROUND_POLL_MS = 20;
// The start: 7 UIA steps and the CDP connect. The second open: the folder picker. Each focus return: 2 window finds, 2 foreground waits, 2 page waits. Each control Git: its wait, the Job end, and the process audit.
const CASE_MS = IDLE_MS + SETUP_MS + (10 + RETURNS * 6) * STEP_MS + 3 * ACTION_WAIT_MS + 3 * (GIT_WAIT_MS + WAIT_MS + PROBE_TIMEOUT_MS) + 3 * STOP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS;
// Two application starts, each with 7 UIA steps, the CDP connect, the open, the idle IPC, the check deadline, and the exit. The local control adds one deadline.
const UPDATE_CASE_MS = 2 * (10 * STEP_MS + 3 * ACTION_WAIT_MS + UPDATE_CHECK_DEADLINE_MS + WAIT_MS) + UPDATE_CHECK_DEADLINE_MS + SETUP_MS;

const OPEN_FOLDER = "Open folder… (Ctrl+O)";
const REMOTES = ["daemon", "http", "ssh"] as const;
type RemoteName = (typeof REMOTES)[number];
const PROBE_TITLE = "T079 away";
// An owned WPF window off screen. It takes the foreground only on the UIA SetFocus of the case.
const PROBE = `
Add-Type -AssemblyName PresentationFramework
$w = New-Object Windows.Window
$w.Title = '${PROBE_TITLE}'
$w.ShowActivated = $false
$w.ShowInTaskbar = $false
$w.WindowStartupLocation = 'Manual'
$w.Left = -20000
$w.Top = -20000
$w.Width = 200
$w.Height = 100
$w.Show()
[Windows.Threading.Dispatcher]::Run()
`;

const js = (value: unknown) => JSON.stringify(value);

const UPDATE_HOST = "api.github.com";
const SYSTEM32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
// Null only in Windows Sandbox: the kit variable, and the account of the process token. winnt.h `DOMAIN_USER_RID_WDAG_ACCOUNT` is 504, the Sandbox user `WDAGUtilityAccount`. An environment variable cannot change the token.
function sandboxSkip(): string | null {
  if (process.platform !== "win32" || process.env.ARBARETO_TEST_SANDBOX !== "1") return "missing capability sandbox: run in Windows Sandbox with ARBARETO_TEST_SANDBOX=1";
  const user = Bun.spawnSync([join(SYSTEM32, "whoami.exe"), "/user", "/fo", "csv", "/nh"], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: PROBE_TIMEOUT_MS });
  return user.exitCode === 0 && /,"S-1-5-21-\d+-\d+-\d+-504"\s*$/.test(user.stdout.toString()) ? null : "missing capability sandbox: the process user is not the Windows Sandbox account";
}

// Maps the update host to a local listener on port 443 while `body` runs. The listener ends each connection, so no TLS data leaves.
async function withUpdateHost(body: (connections: () => number) => Promise<void>): Promise<void> {
  const refusal = sandboxSkip();
  if (refusal !== null) throw new Error(refusal);
  const hosts = join(SYSTEM32, "drivers", "etc", "hosts");
  const original = readFileSync(hosts);
  let connections = 0;
  const listener = Bun.listen({ hostname: "127.0.0.1", port: 443, socket: { open: (socket) => { connections++; socket.end(); }, data() {} } });
  try {
    writeFileSync(hosts, Buffer.concat([original, Buffer.from(`\r\n127.0.0.1 ${UPDATE_HOST}\r\n`)]));
    await body(() => connections);
  } finally {
    try {
      writeFileSync(hosts, original);
    } finally {
      listener.stop(true);
    }
  }
  expect(readFileSync(hosts).equals(original)).toBe(true);
}

async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  for (const params of keyEvents(name, modifiers, { typed: true })) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: ${name} mods=${modifiers}`);
}

async function until<T>(c: Cdp, what: string, expression: string, done: (value: T) => boolean, ms = KEY_WAIT_MS): Promise<T> {
  const value = await c.poll<T>(expression, done, ms);
  if (!done(value)) throw new Error(`${what} did not happen within ${ms} ms: ${js(value)}`);
  return value;
}

// Counts the trusted `focus` and `blur` events whose target is `window`. A script `dispatchEvent` has `isTrusted` false.
const FOCUS_COUNTER = `(() => {
  if (!window.__t079) {
    const n = { focus: 0, blur: 0 };
    window.__t079 = n;
    addEventListener('focus', (e) => { if (e.isTrusted && e.target === window) n.focus++; });
    addEventListener('blur', (e) => { if (e.isTrusted && e.target === window) n.blur++; });
  }
  return true;
})()`;
const FOCUS_COUNT = "window.__t079?.focus ?? -1";
const switcher = `document.querySelector('button[aria-keyshortcuts="Control+R"]')?.getAttribute('aria-label') ?? null`;

describe.skipIf(process.platform !== "win32")("T079 packaged no network without a user action", () => {
  // Bun 1.5.0 runs `afterAll` hooks in declaration order. This hook must come before the fixture root removal.
  const owned = new Set<OwnedProcess>();
  const sockets = new Set<Cdp>();
  const stopOwned = async () => {
    for (const c of sockets) c.close();
    sockets.clear();
    for (const app of owned) {
      owned.delete(app);
      app.stop();
      if ((await waitExit(app)) === null) throw new Error(`the app PID ${app.pid} did not exit within ${WAIT_MS} ms of the end`);
    }
  };
  afterEach(stopOwned, HOOK_LIMIT_MS);
  afterAll(async () => {
    await stopOwned();
    close();
  }, HOOK_LIMIT_MS);
  useFixtureRoot();

  const discovery = findInstalledApp();
  const installed = "app" in discovery ? discovery.app : null;
  if (installed !== null) console.log(`APP ${TASK}: exe=${installed.exe} sha256=${installed.sha256}`);
  const others = installed === null ? [] : processEntries().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
  const TOOLS: SshTools | null = GIT === null ? null : sshTools(GIT);
  const reason =
    installed === null
      ? (discovery as { skip: string }).skip
      : GIT === null
        ? "Git executable absent"
        : others.length > 0
          ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}`
          : process.env.ARBARETO_LIVE_INPUT !== "1"
            ? "live input needs the measurement account: set ARBARETO_LIVE_INPUT=1 (001 T165); the case takes the foreground and runs 30 minutes"
            : TOOLS === null
              ? "missing capability local-ssh-server"
              : inputDesktopSkip();
  if (reason !== null) console.log(`SKIP ${TASK}: ${reason}`);
  // The T051 case needs no foreground change and no SSH server.
  const updateReason =
    sandboxSkip() ??
    (installed === null ? (discovery as { skip: string }).skip : GIT === null ? "Git executable absent" : others.length > 0 ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}` : inputDesktopSkip());
  if (updateReason !== null) console.log(`SKIP T051: ${updateReason}`);

  async function use<T>(element: Promise<Element>, body: (element: Element) => T): Promise<T> {
    const found = await element;
    try {
      return body(found);
    } finally {
      found.release();
    }
  }
  const uia = <T>(pid: number, name: string, type: number | undefined, body: (element: Element) => T) => use(find(pid, name, MAX_WAIT_MS, type), body);

  // Git answers through servers on this event loop, so the control Git runs asynchronously.
  // The owned Job ends git-remote-http and ssh.exe with Git after a time-out.
  async function runGit(git: string, args: string[], cwd: string, env: Record<string, string>): Promise<number> {
    const proc = spawnOwned([git, ...args], cwd, env);
    try {
      return await within(proc.exited, GIT_WAIT_MS, `git ${args.join(" ")}`);
    } finally {
      proc.stop();
    }
  }

  class GitMismatch extends Error {}
  // src-tauri/src/settings.rs `SavedGit`: `<profile>/config/settings.json` key `git.executablePath` names the file that runs, `git.exe` of `--exec-path` (001 contract §3).
  // tests/git/git-binary.ts `FIXTURE_GIT` comes from the same `--exec-path` rule.
  function appGit(env: AppEnv): string {
    const file = join(env.set.ARBARETO_PROFILE_ROOT, "config", "settings.json");
    if (!existsSync(file)) throw new GitMismatch(`no saved Git selection: ${file} is absent`);
    const saved = (JSON.parse(readFileSync(file, "utf8")) as { git?: { executablePath?: unknown } }).git?.executablePath;
    if (typeof saved !== "string") throw new GitMismatch(`no saved Git selection: ${file} has no git.executablePath`);
    const app = realpathSync.native(saved);
    const test = realpathSync.native(fixtureGitPath(GIT!));
    // Windows paths ignore case.
    if (app.toLowerCase() !== test.toLowerCase()) throw new GitMismatch(`the app runs ${app}, the control would run ${test}`);
    return app;
  }

  // A clone of the bare remote by its plain path, so the build reaches no server. `main` tracks `daemon/main`, `http-main` tracks `http/main`, and `ssh-main` tracks `ssh/main`.
  function build(h: GitHost, bare: string, name: string, urls: Record<RemoteName, string>): string {
    const repo = `${h.root}/${name}`;
    gitRun(h, h.root, ["clone", "-q", "--", bare, repo]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) gitRun(h, repo, ["config", key, value]);
    gitRun(h, repo, ["remote", "rename", "origin", "daemon"]);
    gitRun(h, repo, ["remote", "set-url", "daemon", urls.daemon]);
    for (const remote of ["http", "ssh"] as const) {
      gitRun(h, repo, ["remote", "add", remote, urls[remote]]);
      gitRun(h, repo, ["fetch", "-q", "--", bare, `+refs/heads/*:refs/remotes/${remote}/*`]);
      gitRun(h, repo, ["branch", "-q", "--track", `${remote}-main`, `refs/remotes/${remote}/main`]);
    }
    expect(gitOut(h, repo, ["for-each-ref", "--format=%(refname) %(upstream)", "refs/heads"]).trim().split("\n").toSorted()).toEqual(
      ["refs/heads/http-main refs/remotes/http/main", "refs/heads/main refs/remotes/daemon/main", "refs/heads/ssh-main refs/remotes/ssh/main"],
    );
    expect(Object.fromEntries(REMOTES.map((r) => [r, gitOut(h, repo, ["remote", "get-url", r]).trim()]))).toEqual(urls);
    return repo;
  }

  type Session = { app: OwnedProcess; c: Cdp; ipc: IpcLog; env: AppEnv };
  const top = (h: GitHost, repo: string) => gitOut(h, repo, ["rev-parse", "--show-toplevel"]).trim();
  const label = (h: GitHost, repo: string) => `${basename(top(h, repo))}, ${top(h, repo)}`;

  // The Windows folder picker: the Edit has the Name of its label, and its dialog window has the Name of the OK button.
  async function pickFolder(pid: number, repo: string): Promise<void> {
    const path = ownedPath(FIXTURE_ROOT, repo);
    await uia(pid, "Folder:", ControlType.Edit, (field) => setValue(field, path));
    await uia(pid, "Select Folder", ControlType.Button, invoke);
  }

  async function session(h: GitHost, repo: string, updateCheck = false): Promise<Session> {
    const env = appEnv(fixtureDir(`${TASK}-app`), false);
    if (updateCheck) {
      const config = join(env.set.ARBARETO_PROFILE_ROOT, "config");
      mkdirSync(config, { recursive: true });
      writeFileSync(join(config, "settings.json"), js({ updateCheck }));
    }
    const port = freePort();
    env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    // An elevated WebView2 host ignores WEBVIEW2_* variables. It reads the HKLM policy (Microsoft Learn, "Develop secure WebView2 apps").
    if (sandboxSkip() === null) {
      const set = Bun.spawnSync([join(SYSTEM32, "reg.exe"), "add", "HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments", "/v", installed!.mainBinaryName, "/t", "REG_SZ", "/d", `--remote-debugging-port=${port}`, "/f"], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: PROBE_TIMEOUT_MS });
      if (set.exitCode !== 0) throw new Error(`reg add exit ${set.exitCode}: ${set.stderr.toString()}`);
    }
    const app = startInstalledApp(installed!, env);
    owned.add(app);
    console.log(`STARTED ${TASK}: ${app.pid} port=${port} profile=${env.set.ARBARETO_PROFILE_ROOT}`);
    // A new profile holds no Git selection, so the boot view offers Select Git (uia.test.ts T241).
    await selectGit(app.pid);
    const c = await connectPage(port, MAX_WAIT_MS);
    sockets.add(c);
    const ipc = await watchIpc(c);
    await c.evaluate(FOCUS_COUNTER);
    await uia(app.pid, "Use this Git", undefined, invoke);
    await uia(app.pid, OPEN_FOLDER, undefined, invoke);
    const expected = label(h, repo);
    await pickFolder(app.pid, repo);
    await until<string | null>(c, `the open ${repo}`, switcher, (v) => v === expected, ACTION_WAIT_MS);
    return { app, c, ipc, env };
  }

  // The keyboard handler takes Ctrl+O only outside an editable element (src/frontend/keyboard/shortcuts.ts).
  async function openFolder(h: GitHost, s: Session, repo: string): Promise<void> {
    const expected = label(h, repo);
    await s.c.evaluate(`(document.activeElement?.blur?.(), true)`);
    await press(s.c, "o", MOD.Ctrl);
    await pickFolder(s.app.pid, repo);
    await until<string | null>(s.c, `the open ${repo}`, switcher, (v) => v === expected, ACTION_WAIT_MS);
  }

  async function foregroundTo(pid: number): Promise<boolean> {
    for (const end = performance.now() + MAX_WAIT_MS; ; await Bun.sleep(FOREGROUND_POLL_MS)) {
      if (foregroundPid() === pid) return true;
      if (performance.now() >= end) return false;
    }
  }

  // UIA SetFocus on the top-level window `title` of `pid`. Returns null when `pid` then owns the foreground window, else the SKIP facts.
  // Microsoft Learn `SetForegroundWindow`: the system can refuse the foreground change, for example after recent user input.
  async function activate(pid: number, title: string): Promise<string | null> {
    const win = await findWindow(pid, title, MAX_WAIT_MS);
    try {
      focus(win);
    } catch (error) {
      if (!(error instanceof UiaError)) throw error;
      console.log(`UIA ${TASK}: SetFocus on ${js(title)} failed: ${error.message}`);
    } finally {
      win.release();
    }
    return (await foregroundTo(pid)) ? null : (foregroundSkip(pid) ?? `missing capability foreground: ${js(title)} lost the foreground`);
  }

  // One focus return: the owned window takes the foreground, then the app window takes it back and the page gets a trusted `focus` event.
  async function focusReturn(s: Session, probePid: number, appTitle: string): Promise<string | null> {
    const away = await activate(probePid, PROBE_TITLE);
    if (away !== null) return away;
    await until<boolean>(s.c, "the page without focus", "document.hasFocus()", (v) => v === false);
    const before = await s.c.evaluate<number>(FOCUS_COUNT);
    const back = await activate(s.app.pid, appTitle);
    if (back !== null) return back;
    await until<number>(s.c, "a trusted window focus event", FOCUS_COUNT, (v) => v > before);
    expect(await s.c.evaluate<boolean>("document.hasFocus()")).toBe(true);
    return null;
  }

  // Waits until every IPC call that the page sent has its reply.
  async function ipcIdle(s: Session): Promise<void> {
    const open = () => [...new Set(s.ipc.calls().map((call) => call.command))].flatMap((command) => s.ipc.pending(command));
    for (const end = performance.now() + ACTION_WAIT_MS; open().length > 0; await Bun.sleep(50)) {
      if (performance.now() >= end) throw new Error(`IPC calls still run after ${ACTION_WAIT_MS} ms: ${js(open())}`);
    }
  }

  async function appResult<R>(s: Session, operation: string): Promise<R> {
    const reply = await appRequest<R>(s.c, operation, {});
    if (reply.state !== "succeeded" || reply.result === undefined) throw new Error(`${operation}: ${js(reply)}`);
    return reply.result;
  }

  test.skipIf(updateReason !== null)(
    "018 T051, SC-008: the app with the update setting off, and a local build with a stored true, open no connection to the update host; a preview build with the setting on opens at least one",
    async () => {
      const h = nativeHost(GIT!, "t051");
      const repo = `${h.root}/repo`;
      gitRun(h, h.root, ["init", "-q", "--", repo]);
      await withUpdateHost(async (connections) => {
        // One application start: the setting, the shell status, and the connections until the check deadline has passed.
        const start = async (stored: boolean) => {
          const before = connections();
          const s = await session(h, repo, stored);
          await ipcIdle(s);
          await Bun.sleep(UPDATE_CHECK_DEADLINE_MS);
          const { updateCheck } = await appResult<{ updateCheck: boolean }>(s, "readToolSettings");
          const { channel } = (await appResult<{ buildIdentity: { channel: "local" | "preview" } }>(s, "getEnvironment")).buildIdentity;
          const status = await appResult<UpdateStatus>(s, "readUpdateStatus");
          // T058, plan.md "Budgets" "Update check": the renderer tasks above 50 ms (W3C Long Tasks) and the time of the `checkForUpdate` call. The page buffers both, because the check can start before the CDP connection.
          const facts = await s.c.evaluate<{ check: { start: number; end: number } | null; long: { start: number; duration: number }[] }>(`new Promise((done) => {
            const long = [];
            new PerformanceObserver((list) => long.push(...list.getEntries().map((e) => ({ start: e.startTime, duration: e.duration })))).observe({ type: 'longtask', buffered: true });
            const e = performance.getEntriesByType('resource').find((e) => e.name.startsWith('${IPC_ORIGIN}/check_for_update'));
            setTimeout(() => done({ check: e ? { start: e.startTime, end: e.responseEnd } : null, long }), 200);
          })`);
          const { check } = facts;
          if (channel !== "preview" || !stored) console.log(`RECORD 018-T058 update check: not measured: channel ${channel}, setting ${stored}; only a preview build with the setting on checks for an update (unverified)`);
          else if (check === null) console.log("RECORD 018-T058 update check: not measured: the page has no resource entry of check_for_update (unverified)");
          // The boot runs beside the check, and Long Tasks names no cause. So this is a record, not a budget check.
          else console.log(`RECORD 018-T058 update check: ${Math.round(check.end - check.start)} ms; budget ${UPDATE_CHECK_DEADLINE_MS} ms; main-thread tasks above 50 ms during the check ${js(facts.long.filter((t) => t.start < check.end && t.start + t.duration > check.start))}, in the session ${facts.long.length}; budget none`);
          await stopOwned();
          const run = { updateCheck, channel, status, connections: connections() - before };
          console.log(`OBSERVATION T051: ${js(run)}`);
          return run;
        };
        const off = await start(false);
        const local = off.channel === "local";
        expect(off).toEqual({ updateCheck: false, channel: off.channel, status: { result: "skipped", reason: local ? "local" : "off" }, connections: 0 });
        const on = await start(true);
        expect(on.updateCheck).toBe(true);
        if (!local) return expect(on.connections).toBeGreaterThanOrEqual(1);
        expect(on).toMatchObject({ status: { result: "skipped", reason: "local" }, connections: 0 });
        // The control of the mapping and the listener: the service request form from this process.
        await fetch(`https://${UPDATE_HOST}/`, { proxy: false, signal: AbortSignal.timeout(UPDATE_CHECK_DEADLINE_MS) } as RequestInit).catch(() => {});
        expect(connections()).toBeGreaterThanOrEqual(1);
      });
    },
    UPDATE_CASE_MS,
  );

  test.skipIf(reason !== null)(
    "SC-013, FR-041: two repositories with remotes on git daemon, HTTP, and SSH open, 30 minutes pass with five focus returns, and the access-hook, request, and connection counters stay at 0; Git with the app environment then raises each counter",
    async () => {
      const git = GIT!;
      const tools = TOOLS!;
      const h = nativeHost(git, "t079");
      const served = `${h.root}/served`;
      mkdirSync(served, { recursive: true });
      const bare = buildCredentialRemote(h, served);
      const hostKey = makeKeyPair(tools, `${h.root}/host_ed25519`);
      const clientKey = makeKeyPair(tools, `${h.root}/client_ed25519`);
      const serverEnv = nativeEnv();
      const servers: { stop(): Promise<void>; ended(): boolean }[] = [];
      let failed = false;
      try {
        const daemon = await startGitDaemon({ git: fixtureGitPath(git), basePath: served, hookFile: `${h.root}/daemon-hook.sh`, counterFile: `${h.root}/daemon-count.txt`, env: serverEnv });
        servers.push(daemon);
        const http = startHttpRemote({ git: fixtureGitPath(git), projectRoot: served, user: HTTP_USER, password: HTTP_PASSWORD, env: serverEnv });
        servers.push(http);
        const ssh = await startSshServer({ git, root: served, hostKey: hostKey.privateKey, clientKey: clientKey.publicKey, env: serverEnv });
        servers.push(ssh);
        console.log(`SERVERS ${TASK}: daemon pid=${daemon.pid} port=${daemon.port}; http port=${http.port}; ssh port=${ssh.port}`);
        const counts = () => ({ daemon: daemon.accessCount(), http: http.requests(), ssh: ssh.connections() });
        const urls: Record<RemoteName, string> = { daemon: `${daemon.url}/cred.git`, http: `${http.url}/cred.git`, ssh: ssh.url("cred.git") };
        const repos = [build(h, bare, "repo-a", urls), build(h, bare, "repo-b", urls)];
        expect(counts()).toEqual({ daemon: 0, http: 0, ssh: 0 });

        const s = await session(h, repos[0]!);
        await openFolder(h, s, repos[1]!);
        const appTitle = await s.c.evaluate<string>("document.title");
        const run: { skip: string | null; returns: number } = { skip: null, returns: 0 };
        await withProbe(PROBE, async (probe) => {
          const start = performance.now();
          for (let k = 1; k <= RETURNS && run.skip === null; k++) {
            const at = start + (k * IDLE_MS) / RETURNS;
            for (let left = at - performance.now(); left > 0; left = at - performance.now()) await Bun.sleep(Math.min(60_000, left));
            run.skip = await focusReturn(s, probe.pid, appTitle);
            if (run.skip === null) run.returns = k;
            console.log(`RETURN ${TASK}: ${k} at ${((performance.now() - start) / 60_000).toFixed(1)} min ${run.skip === null ? "done" : "skipped"} counts=${js(counts())}`);
          }
        });
        const { skip, returns } = run;
        if (skip !== null) {
          console.log(`SKIP ${TASK} focus return ${returns + 1}: ${skip}`);
          console.log(`OBSERVATION ${TASK}: SC-013 unverified; counts=${js(counts())}`);
          throw new Error(`SKIP ${TASK} focus return ${returns + 1}: ${skip}`);
        }
        await ipcIdle(s);
        const trusted = await s.c.evaluate<number>(FOCUS_COUNT);
        const after = counts();
        console.log(`OBSERVATION ${TASK}: focus returns ${returns}, trusted window focus events ${trusted}, counts ${js(after)}`);
        expect(trusted).toBeGreaterThanOrEqual(RETURNS);
        expect(after).toEqual({ daemon: 0, http: 0, ssh: 0 });

        // Control: the same remote names and the app environment reach each counter.
        const knownHosts = `${h.root}/known_hosts`;
        writeFileSync(knownHosts, ssh.knownHostsLine());
        const sshConfig = `${h.root}/ssh_config`;
        writeFileSync(sshConfig, "");
        const env = { ...s.env.env, GIT_TERMINAL_PROMPT: "0" };
        // gitcredentials(7): an empty `credential.helper` resets the list, so no system helper (Git Credential Manager) stores or asks for the fixture credential.
        const helper = ["-c", "credential.helper=", "-c", `credential.helper=${credentialHelper(HTTP_USER, HTTP_PASSWORD)}`];
        const repo = repos[0]!;
        const controlGit = appGit(s.env);
        const exits = {
          daemon: await runGit(controlGit, ["ls-remote", "--heads", "daemon"], repo, env),
          http: await runGit(controlGit, [...helper, "ls-remote", "--heads", "http"], repo, env),
          ssh: await runGit(controlGit, ["ls-remote", "--heads", "ssh"], repo, { ...env, GIT_SSH_COMMAND: sshCommand(tools, { key: clientKey.privateKey, knownHosts, config: sshConfig }) }),
        };
        const control = counts();
        console.log(`CONTROL ${TASK}: exits ${js(exits)} counts ${js(control)}`);
        expect({ exits, daemon: control.daemon, http: control.http > 0, ssh: control.ssh }).toEqual({ exits: { daemon: 0, http: 0, ssh: 0 }, daemon: 1, http: true, ssh: 1 });
      } catch (error) {
        failed = true;
        throw error;
      } finally {
        const errors: unknown[] = [];
        for (const server of servers.toReversed()) await server.stop().catch((error) => void errors.push(error));
        // The body error surfaces. A stop error then only gets a log line.
        if (failed) for (const error of errors) console.log(`STOP_ERROR ${TASK}: ${String(error)}`);
        else {
          if (errors.length > 0) throw new AggregateError(errors, "a local server did not stop");
          expect(servers.map((server) => server.ended())).toEqual(servers.map(() => true));
        }
      }
    },
    CASE_MS,
  );
});
