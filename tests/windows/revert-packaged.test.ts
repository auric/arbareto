// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 008 T047: the revert actions in the installed package. Spec SC-006, SC-008, SC-009, FR-041; plan.md D8, D9, D11, D12, D13. `Local: package`; the WSL case is also `Local: WSL`, alone.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the pointer.
// CDP keys go through `Input.dispatchKeyEvent`, as tests/windows/inspection-packaged.test.ts does. They do not replace one live-input check of the native key path.
// Dark and Light are the System theme under the CDP `prefers-color-scheme` emulation. Forced colors is the CDP `forced-colors` emulation, not a Windows contrast theme.
// Each expected text is a plan.md D11 text. Each expected byte, mode, and index entry comes from Git's own command on a copy (plan.md D13).
// The app ends through the owned Job of `installed-app.ts` `spawnOwned`, as every packaged test does. The harness has no WM_CLOSE route.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { printOrigin } from "../origin";
import { faGit } from "../git/file-actions-fixtures";
import { fixtureDir, FIXTURE_ROOT, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { sha256 } from "../git/git-oracle";
import type { GitHost } from "../git/remote-fixtures";
import { type HeldFile, holdFile, processEntries } from "../git/win32";
import { distroGitHost, sh } from "../wsl/fixtures";
import { missingCapability, uncPath, useWslFolder, wslHost, type WslCapability, type WslHost } from "../wsl/wsl-host";
import { assertTextScale, connectPage, freePort, INSIDE_WINDOW, keyEvents, MOD, showReferences, watchIpc, type Cdp, type IpcLog } from "./cdp";
import { decodePng, formatMeasurement, measure, THRESHOLD } from "./contrast";
import { appEnv, COMMIT_VIEW, descendants, findInstalledApp, HOOK_LIMIT_MS, powershellJson, PROBE_TIMEOUT_MS, readAppFolder, selectGit, startInstalledApp, WAIT_MS, waitExit, windowsTextSize, type OwnedProcess } from "./installed-app";
import { close, ControlType, find, findAll, findLiveRegions, findWithin, foregroundSkip, hasKeyboardFocus, invoke, MAX_CALL_MS, MAX_WAIT_MS, readText, setValue, waitFocus, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts", "./contrast.ts", "../wsl/wsl-host.ts", "../wsl/fixtures.ts"]) printOrigin(helper, import.meta.dir);
// The package under test holds these sources. The `APP` line names the installed binary and its SHA-256.
for (const source of ["../../src/frontend/changes/RevertConfirm.tsx", "../../src/frontend/changes/revert-text.ts", "../../src/frontend/changes/ComparisonView.tsx", "../../src/frontend/changes/ChangesPane.tsx"]) printOrigin(source, import.meta.dir);

const TASK = "T047";
// One wait of a UIA step can pass its bound by one call.
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const caseTimeout = (steps: number) => steps * STEP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS;
// A view change, a status read, and a service round trip after a key stay far below it.
const KEY_WAIT_MS = 10_000;
// A review, a run, and its reconcile reads.
const ACTION_WAIT_MS = 30_000;
// A WSL step runs several `wsl.exe` processes, and the first open can start the distro.
const WSL_WAIT_MS = 300_000;
const WSL_CASE_MS = 900_000;
// The holder process prints its line after one PowerShell start.
const HOLD_MS = 30_000;
// One pass over 40 presses bounds each keyboard walk.
const WALK = 40;
// Research.md R12 N4 and spec SC-009: the Windows text sizes of the check.
const SCALES = [150, 225] as const;
// Spec SC-008 names this distro.
const DISTRO = "Ubuntu-26.04";
const WSL_NEEDS: WslCapability[] = ["wsl-fixture-fs-id", "distro-git-2.55", "perl", "ubuntu-distro"];

// ---- App texts (the source of each value is named) ----

// `OPEN_FOLDER` in src/frontend/app/RepositorySwitcher.tsx.
const OPEN_FOLDER = "Open folder… (Ctrl+O)";
// src/frontend/changes/ChangesPane.tsx `menuGroups`.
const ADD_TO_GITIGNORE = "Add to .gitignore…";
// Plan.md D11 `NO_UNDO`.
const NO_UNDO = "You cannot undo this.";
// Plan.md D11 "Lines title, unstaged", "Lines body, unstaged", "Lines buttons", `REVERT_DONE` lines.
const linesTitle = (n: number, file: string) => `Revert ${n} lines in ${file}?`;
const LINES_BODY = "Arbareto removes the selected changes from the working file. The index does not change.";
const LINES_BUTTON = "Revert lines";
const linesDone = (n: number, file: string) => `Arbareto reverted ${n} lines in ${file}.`;
// Plan.md D11 "Files title" (`<n>` is "1 file" for a count of 1), "Files body, one file", "Files buttons", `REVERT_DONE` files.
const FILE_TITLE = "Revert 1 file?";
const FILE_BODY = "Arbareto sets the file to its version in the last commit, in the index and in the working file. Its staged and unstaged changes are lost.";
const FILE_BUTTON = "Revert file";
const FILE_DONE = "Arbareto reverted 1 file.";
// Plan.md D11 `REVERT_FAILURE` (spec FR-041): the `sharing-violation` text, and the 005 Delete form for every other code.
const sharingText = (file: string) => `Another program has ${file} open. Arbareto did not change it. Close the file, then try again.`;
const notChanged = (file: string, code: string) => `${file}: Not changed: ${code}`;
// Plan.md D11 item labels and D12 "Changes list row menu"; the 005 group "Delete from disk" (src/frontend/changes/ChangesPane.tsx `menuGroups`).
const REVERT_FILE_ITEM = "Revert file…";
const DELETE_ITEMS = ["Delete…", "Delete permanently…"];
// Plan.md D12 "Keys": `KEYS.revertFiles.aria`.
const REVERT_KEY = "R";

// ---- The fixture file (plan.md D13 line oracle) ----

// 20 lines with a change at line 2 and at line 15. With three context lines, `git diff` gives two hunks.
const PATH = "login.txt";
const BASE = Array.from({ length: 20 }, (_, i) => `l${i + 1}\n`).join("");
const CHANGED = BASE.replace("l2\n", "L2\n").replace("l15\n", "L15\n");
// Shift+Down from no selection selects the first change row of the first hunk (`hunk-mapping.ts` `stepRange`). The next Shift+Down adds the `+L2` row.
const SELECTED = 2;

// The header and the first hunk of a one-file patch (git-diff(1) "Generating patch text with -p": each hunk starts with "@@ ").
function firstHunk(diff: string): string {
  const lines = diff.split("\n");
  const starts = lines.flatMap((l, i) => (l.startsWith("@@ ") ? [i] : []));
  if (starts.length !== 2) throw new Error(`the fixture diff has ${starts.length} hunks, not 2`);
  return `${lines.slice(0, starts[1]).join("\n")}\n`;
}
const DIFF_ARGS = ["diff", "--no-ext-diff", "--no-color", "--no-textconv", "-U3", "--", PATH];

// ---- CDP keys ----

// `cdp.ts` `keyEvents` with `typed`: Enter goes as `keyDown` with its text, so Chromium also fires the activation of a focused button.
async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  for (const params of keyEvents(name, modifiers, { typed: true })) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: ${name} mods=${modifiers}`);
}
// A held R: one key down, then auto-repeat key downs (CDP `Input.dispatchKeyEvent` `autoRepeat`, DOM `KeyboardEvent.repeat`), then one key up.
async function holdR(c: Cdp, repeats: number): Promise<void> {
  const [down, up] = keyEvents("r");
  await c.send("Input.dispatchKeyEvent", down!);
  for (let i = 0; i < repeats; i++) await c.send("Input.dispatchKeyEvent", { ...down!, autoRepeat: true });
  await c.send("Input.dispatchKeyEvent", up!);
  console.log(`KEY ${TASK}: held r repeats=${repeats}`);
}

const js = (value: unknown) => JSON.stringify(value);
async function until<T>(c: Cdp, what: string, expression: string, done: (value: T) => boolean, ms = KEY_WAIT_MS): Promise<T> {
  const value = await c.poll<T>(expression, done, ms);
  if (!done(value)) throw new Error(`${what} did not happen within ${ms} ms: ${js(value)}`);
  return value;
}
// The page waits for the end of every running animation, then for one frame. A closed Base UI popup stays in the DOM until its exit animation ends.
const settle = (c: Cdp) => c.evaluate(`Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))).then(() => new Promise((done) => requestAnimationFrame(() => done(true))))`);

const ACTIVE = `(() => { const a = document.activeElement; return { label: a?.getAttribute('aria-label') ?? null, text: a?.textContent?.trim().slice(0, 80) ?? null, slot: a?.dataset?.slot ?? null, section: a?.closest('[data-section]')?.dataset.section ?? null, tree: a?.closest('[data-file-tree]')?.dataset.fileTree ?? null, dialog: a?.closest('[role=alertdialog]') !== null, guard: a?.hasAttribute('data-base-ui-focus-guard') === true }; })()`;
type Active = { label: string | null; text: string | null; slot: string | null; section: string | null; tree: string | null; dialog: boolean; guard: boolean };
// Base UI 1.9.0 focus guard: a `span` with `data-base-ui-focus-guard` outside the dialog moves the focus into the dialog in a `requestAnimationFrame`. The read waits for that move, at most KEY_WAIT_MS.
const active = (c: Cdp) => c.poll<Active>(ACTIVE, (a) => !a.guard, KEY_WAIT_MS);
// Presses `key` until `done` holds for the focused element.
async function keyTo(c: Cdp, key: string, what: string, done: (a: Active) => boolean, modifiers = 0): Promise<void> {
  for (let i = 0; i < WALK; i++) {
    const now = await active(c);
    if (i > 0) console.log(`WALK ${TASK}: ${key} -> ${js(now)}`);
    if (done(now)) return;
    await press(c, key, modifiers);
  }
  if (done(await active(c))) return;
  throw new Error(`${what}: ${WALK} presses of ${key} did not reach it, the focus is on ${js(await active(c))}`);
}

const DIALOGS = `[...document.querySelectorAll('[role=alertdialog]')].filter((d) => !d.hasAttribute('data-closed') && !d.hasAttribute('data-ending-style'))`;
const DIALOG = `${DIALOGS}[0]`;
const dialogTitle = `(${DIALOG})?.querySelector('[data-slot=dialog-title]')?.textContent ?? null`;
const openDialogs = (c: Cdp) => c.evaluate<number>(`${DIALOGS}.length`);
const MENU = `[...document.querySelectorAll('[role=menu]')].find((m) => !m.hasAttribute('data-closed') && !m.hasAttribute('data-ending-style'))`;
// The status bar lines of src/frontend/status/OperationStatus.tsx: each `role=status` element of the footer.
const STATUS_LINES = `[...document.querySelectorAll('footer [role=status]')].map((e) => e.textContent)`;

// ---- Accessibility, focus, and contrast through CDP (SC-009) ----

const NAMED_ROLES = ["button", "menuitem", "treeitem"];
async function unnamed(c: Cdp, root: string): Promise<string[]> {
  await c.send("Accessibility.enable");
  const handle = (await c.send("Runtime.evaluate", { expression: root, returnByValue: false })) as { result: { objectId?: string } };
  const objectId = handle.result.objectId;
  if (objectId === undefined) throw new Error(`no element for ${root}`);
  const missing: string[] = [];
  for (const role of NAMED_ROLES) {
    const { nodes } = (await c.send("Accessibility.queryAXTree", { objectId, role })) as { nodes: { name?: { value?: string }; ignored?: boolean }[] };
    for (const node of nodes) if (!node.ignored && (node.name?.value ?? "").trim() === "") missing.push(role);
  }
  return missing;
}

const FOCUS_STYLE = `(() => { const s = getComputedStyle(document.activeElement); return { outline: s.outlineStyle, width: s.outlineWidth, shadow: s.boxShadow }; })()`;
const focusVisible = (s: { outline: string; width: string; shadow: string }) => (s.outline !== "none" && Number.parseFloat(s.width) > 0) || s.shadow !== "none";

type Scheme = "dark" | "light" | "forced";
async function emulate(c: Cdp, scheme: Scheme): Promise<void> {
  const features = scheme === "forced" ? [{ name: "forced-colors", value: "active" }] : [{ name: "prefers-color-scheme", value: scheme }, { name: "forced-colors", value: "none" }];
  await c.send("Emulation.setEmulatedMedia", { features });
  await settle(c);
}

async function contrast(c: Cdp, scheme: Scheme, targets: [string, string][]): Promise<void> {
  const shot = (await c.send("Page.captureScreenshot", { format: "png" })) as { data: string };
  const png = Buffer.from(shot.data, "base64");
  const file = join(fixtureDir("evidence"), `${scheme}-${crypto.randomUUID()}.png`);
  writeFileSync(file, png);
  console.log(`CAPTURE_PNG ${TASK}: ${file}`);
  const image = decodePng(new Uint8Array(png));
  for (const [pair, expression] of targets) {
    const r = await c.evaluate<{ x: number; y: number; width: number; height: number; dpr: number } | null>(`(() => { const e = ${expression}; if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height, dpr: devicePixelRatio }; })()`);
    if (r === null) throw new Error(`no element for ${pair}`);
    const x = Math.max(0, Math.round(r.x * r.dpr));
    const y = Math.max(0, Math.round(r.y * r.dpr));
    const box = { x, y, width: Math.min(image.width - x, Math.floor(r.width * r.dpr)), height: Math.min(image.height - y, Math.floor(r.height * r.dpr)) };
    const m = measure(image, { pair: `${scheme} ${pair}`, kind: "text", box });
    console.log(`CONTRAST ${TASK}: ${formatMeasurement(m)}`);
    expect({ scheme, pair, pass: m.ratio >= THRESHOLD.text }).toEqual({ scheme, pair, pass: true });
  }
}

// ---- UI Automation status region ----

// Polls the polite live regions until one reads `text`, and returns the texts that the polls read (tests/windows/uia.test.ts `waitStatus`).
async function waitStatus(processId: number, text: string, ms = ACTION_WAIT_MS): Promise<string[]> {
  const seen = new Set<string>();
  for (const end = performance.now() + ms; performance.now() < end; await Bun.sleep(50)) {
    for (const region of await findLiveRegions(processId, Math.max(0, Math.min(MAX_WAIT_MS, Math.ceil(end - performance.now()))))) {
      try {
        seen.add(readText(region));
      } finally {
        region.release();
      }
    }
    if (seen.has(text)) return [...seen];
  }
  throw new Error(`no status region reads ${js(text)} after ${ms} ms: ${js([...seen])}`);
}

// ---- UI Automation focus on Cancel ----

// GetFocusedElement gives the system focus, which exists only in the foreground window. An agent session never owns the foreground.
// Chromium `AXPlatformNodeWin` sets HasKeyboardFocus on the element with the DOM focus, with no window focus check.
async function uiaFocusOnCancel(processId: number, task: string, other: string): Promise<void> {
  const foreground = foregroundSkip(processId);
  if (foreground === null) {
    await waitFocus(processId, "Cancel", MAX_WAIT_MS);
    return;
  }
  const left = (end: number) => Math.max(0, Math.min(MAX_WAIT_MS, Math.ceil(end - performance.now())));
  let seen: unknown = null;
  for (const end = performance.now() + MAX_WAIT_MS; ; await Bun.sleep(50)) {
    const buttons: Element[] = [];
    try {
      buttons.push(...(await findAll(processId, "Cancel", left(end), ControlType.Button)));
      buttons.push(...(await findAll(processId, other, left(end), ControlType.Button)));
      const count = { cancel: buttons.filter((b) => b.name === "Cancel").length, other: buttons.filter((b) => b.name === other).length };
      if (count.cancel !== 1 || count.other !== 1) throw new Error(`${task}: the dialog needs one Cancel and one ${js(other)} button; process ${processId} has ${js(count)}`);
      seen = buttons.map((b) => ({ name: b.name, hasKeyboardFocus: hasKeyboardFocus(b) }));
      if (js(seen) === js([{ name: "Cancel", hasKeyboardFocus: true }, { name: other, hasKeyboardFocus: false }])) break;
    } finally {
      for (const b of buttons) b.release();
    }
    if (performance.now() >= end) throw new Error(`${task}: no UIA HasKeyboardFocus on Cancel alone after ${MAX_WAIT_MS} ms: ${js(seen)}`);
  }
  console.log(`OBSERVATION ${task}: UIA HasKeyboardFocus on Cancel (provider focus, the DOM focus source); system focus unverified: ${foreground}`);
}

// ---- The run reply ----

type FileOutcome = { entryId: string; outcome: string; code?: string; reason?: string };
// Data-model §9: the count of each outcome, and the files that did not revert.
type RunReply = { state: string; code?: string; result?: { action: string; counts: Record<string, number>; files: FileOutcome[]; index: string } };
const outcomes = (reply: RunReply) => (reply.result?.files ?? []).map((f) => ({ outcome: f.outcome, code: f.code, reason: f.reason }));
const oneFile = (outcome: string) => ({ reverted: 0, "unstaged-only": 0, "not-changed": 0, "changed-outside": 0, "not-started": 0, [outcome]: 1 });
async function runReply(ipc: IpcLog, n: number, ms: number): Promise<RunReply> {
  const calls = await ipc.wait("run_workbench", n, ms);
  const reply = await ipc.body<RunReply>(calls[n - 1]!);
  console.log(`RUN_REPLY ${TASK}: state=${reply.state} code=${reply.code ?? "-"} counts=${js(reply.result?.counts)} files=${js(outcomes(reply))}`);
  return reply;
}
// Research.md R15 probe W9: with Windows Defender on, a rename can fail with STATUS_ACCESS_DENIED, and the file keeps its old bytes. Spec FR-037: no retry.
const W9 = { state: "failed", counts: oneFile("not-changed"), files: [{ outcome: "not-changed", code: "error", reason: "access-denied" }] };
const isW9 = (reply: RunReply) => Bun.deepEquals({ state: reply.state, counts: reply.result?.counts, files: outcomes(reply) }, W9);

// ---- A holder process (research.md R15 probe W8 (b)) ----

// PATH can name a Git for Windows tool first, such as `usr\bin\whoami.exe`, so each Windows tool starts by its System32 path.
function system32(...parts: string[]): string {
  const root = process.env.SystemRoot;
  if (!root) throw new Error("SystemRoot is not set");
  return join(root, "System32", ...parts);
}

// A holder with read access and read and write sharing, but no delete sharing: the check open succeeds, and the rename fails with STATUS_SHARING_VIOLATION.
async function holdOpen(path: string): Promise<{ pid: number; release(): Promise<void> }> {
  const script = "$f = [System.IO.File]::Open($env:T047_HOLD, 'Open', 'Read', 'ReadWrite'); [Console]::Out.WriteLine('HELD'); [Console]::Out.Flush(); [void][Console]::In.ReadLine(); $f.Close()";
  const proc = Bun.spawn([system32("WindowsPowerShell", "v1.0", "powershell.exe"), "-NoProfile", "-NonInteractive", "-Command", script], { env: { ...process.env, T047_HOLD: path }, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  const release = async () => {
    proc.stdin.end();
    if ((await Promise.race([proc.exited, Bun.sleep(HOLD_MS).then(() => null)])) === null) {
      proc.kill();
      await proc.exited;
    }
    console.log(`HOLD_END ${TASK}: pid=${proc.pid} exit=${proc.exitCode}`);
  };
  const reader = proc.stdout.getReader();
  let text = "";
  for (const end = performance.now() + HOLD_MS; !text.includes("HELD\r\n") && !text.includes("HELD\n"); ) {
    const chunk = await Promise.race([reader.read(), Bun.sleep(Math.max(0, end - performance.now())).then(() => null)]);
    if (chunk === null || chunk.done) {
      proc.kill();
      await proc.exited;
      throw new Error(`the holder of ${path} did not start within ${HOLD_MS} ms: ${js(text)}`);
    }
    text += new TextDecoder().decode(chunk.value);
  }
  reader.releaseLock();
  console.log(`HOLD ${TASK}: pid=${proc.pid}`);
  return { pid: proc.pid, release };
}

// ---- icacls(1) deny entries for the access-denied case ----

// .NET `WindowsIdentity.GetCurrent().User.Value`: the SID string of the token user of the process.
function currentSid(): string {
  const sid = powershellJson("ConvertTo-Json -Compress -InputObject ([System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value)");
  if (typeof sid !== "string" || !/^S-1-[0-9-]+$/.test(sid)) throw new Error(`no SID string: ${js(sid)}`);
  return sid;
}
function icacls(path: string, args: string[]): void {
  const r = Bun.spawnSync([system32("icacls.exe"), path, ...args], { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`icacls ${args.join(" ")} exited ${r.exitCode}: ${r.stderr.toString()}`);
}

describe.skipIf(process.platform !== "win32")("T047 packaged revert", () => {
  // Bun 1.5.0 runs `afterAll` hooks in declaration order. This hook must come before the fixture root and the WSL folder removal.
  const owned = new Set<OwnedProcess>();
  const sockets = new Set<Cdp>();
  // Each case ends its own app, also after a failure, so the next start finds no other instance.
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

  // Feature 012 T049: `ARBARETO_APP_DIR` selects the app-folder copy. Without it, `readAppFolder` gives the rule.
  const discovery = findInstalledApp(readAppFolder);
  const installed = "app" in discovery ? discovery.app : null;
  if (installed !== null) console.log(`APP ${TASK}: exe=${installed.exe} sha256=${installed.sha256}`);
  const others = installed === null ? [] : processEntries().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
  const reason =
    installed === null ? (discovery as { skip: string }).skip : GIT === null ? "Git executable absent" : others.length > 0 ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}` : null;
  if (reason !== null) console.log(`SKIP installed app: ${reason}`);

  // The WSL case runs only in the distro of spec SC-008, so the owned folder is created only there.
  const host = reason === null ? wslHost() : null;
  const wslMissing = reason === null ? missingCapability(WSL_NEEDS) : null;
  const wslReason = reason ?? (wslMissing !== null ? `missing capability ${wslMissing}` : host?.distro !== DISTRO ? `missing capability wsl-distro-${DISTRO}: the WSL harness selects ${js(host?.distro ?? null)}` : null);
  if (wslReason === null) useWslFolder();
  else console.log(`SKIP ${TASK} WSL case: ${wslReason}`);

  const g = (repo: string, args: string[], input?: string) => faGit(GIT!, repo, args, input === undefined ? {} : { input });
  const indexOf = (repo: string) => g(repo, ["ls-files", "--stage", "-z"]).toString("latin1");
  const fileDigest = (repo: string, path: string) => sha256(readFileSync(join(repo, path)));
  // `RepositorySwitcher.tsx`: the trigger label is the folder name and the Git worktree root.
  const switcher = `document.querySelector('button[aria-keyshortcuts="Control+R"]')?.getAttribute('aria-label') ?? null`;

  let builds = 0;
  // One repository with `login.txt` changed at lines 2 and 15, unstaged.
  function build(name: string): string {
    const repo = join(fixtureDir(`${name}-${++builds}`), "repo");
    mkdirSync(repo, { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) g(repo, ["config", key, value]);
    writeFileSync(join(repo, PATH), BASE);
    g(repo, ["add", "--", PATH]);
    g(repo, ["commit", "-q", "--no-verify", "-m", "base"]);
    writeFileSync(join(repo, PATH), CHANGED);
    return repo;
  }
  // Plan.md D13 line oracle: `git apply -R` of the selected hunk on a copy. The fixture has no conversion, so the bytes must be equal.
  function linesOracle(repo: string): { digest: string; index: string } {
    const copy = join(fixtureDir(`oracle-${++builds}`), "repo");
    cpSync(repo, copy, { recursive: true });
    g(copy, ["update-index", "-q", "--refresh"]);
    g(copy, ["apply", "-R", "-"], firstHunk(g(copy, DIFF_ARGS).toString("latin1")));
    return { digest: fileDigest(copy, PATH), index: indexOf(copy) };
  }

  async function use<T>(element: Promise<Element>, body: (element: Element) => T): Promise<T> {
    const found = await element;
    try {
      return body(found);
    } finally {
      found.release();
    }
  }
  const uia = <T>(pid: number, name: string, type: number | undefined, body: (element: Element) => T, ms = MAX_WAIT_MS) => use(findWithin(pid, name, type, ms), body);

  type Session = { app: OwnedProcess; c: Cdp; ipc: IpcLog };
  let starts = 0;
  // One app session on `folder`, with a fresh profile root: Select Git, then the folder picker. `top` is the expected switcher root, or null for a WSL folder.
  async function session(label: string, folder: string, top: string | null, ms = ACTION_WAIT_MS): Promise<Session> {
    const env = appEnv(fixtureDir(`${label}-${++starts}-app`), false);
    const port = freePort();
    env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    const app = startInstalledApp(installed!, env);
    owned.add(app);
    console.log(`STARTED ${TASK}: ${app.pid} ${label} port=${port} profile=${env.set.ARBARETO_PROFILE_ROOT}`);
    // A new profile holds no Git selection, so the boot view offers Select Git (uia.test.ts T241).
    await selectGit(app.pid);
    const c = await connectPage(port, MAX_WAIT_MS);
    sockets.add(c);
    // `window.__TAURI_INTERNALS__.invoke` is read-only, so each reply comes from the CDP `Network` record of the call.
    const ipc = await watchIpc(c);
    await uia(app.pid, "Use this Git", undefined, invoke);
    await uia(app.pid, OPEN_FOLDER, undefined, invoke);
    await uia(app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, folder));
    await uia(app.pid, "Select Folder", ControlType.Button, invoke);
    // A WSL folder: the shell asks for the distro Git in a second native "Use this Git?" task dialog, because a fresh profile holds no WSL Git (process_requests.rs `register_wsl`, dialogs.rs).
    if (top === null) {
      const button = await findWithin(app.pid, "Use this Git", undefined, ms);
      try {
        const references = await find(app.pid, "References", 0, ControlType.Tree).then((e) => (e.release(), "present"), () => "absent");
        expect({ beforeWslGit: references }).toEqual({ beforeWslGit: "absent" });
        invoke(button);
      } finally {
        button.release();
      }
    }
    try {
      await showReferences(c, ms);
      await uia(app.pid, "References", ControlType.Tree, () => {}, ms);
    } catch (error) {
      // The page text and the IPC replies name the state that the app shows in place of the repository.
      console.log(`PAGE ${TASK}: ${label} ${js(await c.evaluate<string>("document.body.innerText.slice(0, 2000)").catch((e) => String(e)))}`);
      for (const command of ["choose_repository", "register_repository", "read_workspace"]) {
        for (const call of ipc.finished(command)) console.log(`IPC ${TASK}: ${command} ${js(await ipc.body<unknown>(call).catch((e) => String(e))).slice(0, 2000)}`);
        console.log(`IPC ${TASK}: ${command} pending=${ipc.pending(command).length}`);
      }
      const picker = await find(app.pid, "Select Folder", 0, ControlType.Button).then((e) => (e.release(), true)).catch(() => false);
      console.log(`PICKER ${TASK}: the folder picker is still open: ${picker}`);
      // A message box of the picker or of the shell has one of these button names.
      for (const name of ["OK", "Cancel", "Yes", "No", "Close"]) {
        const shown = await find(app.pid, name, 0, ControlType.Button).then((e) => (e.release(), true)).catch(() => false);
        console.log(`BUTTON ${TASK}: ${name} ${shown}`);
      }
      // .NET UI Automation (UIAutomationClient): each top-level window of the app with its name, class, and the named buttons, texts, and edits below it.
      const windows = powershellJson(`Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]; $T = [System.Windows.Automation.ControlType]
$c = New-Object System.Windows.Automation.PropertyCondition($A::ProcessIdProperty, ${app.pid})
$out = @(foreach ($w in $A::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $c)) {
  # Only a Win32 dialog (class #32770) gets the descendant walk; the WebView2 tree of the main window is large.
  $named = if ($w.Current.ClassName -ne '#32770') { @() } else { @(foreach ($e in $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) { $t = $e.Current.ControlType; if (($t -eq $T::Button -or $t -eq $T::Text -or $t -eq $T::Edit) -and $e.Current.Name) { "$($t.ProgrammaticName): $($e.Current.Name)" } }) | Select-Object -First 40 }
  [pscustomobject]@{ name = $w.Current.Name; class = $w.Current.ClassName; named = $named }
})
ConvertTo-Json -Compress -Depth 4 -InputObject $out`);
      console.log(`WINDOWS ${TASK}: ${js(windows).slice(0, 4000)}`);
      for (const r of descendants(app.pid)) console.log(`CHILD ${TASK}: ${r.pid} ${r.name} ${js(r.commandLine?.slice(0, 400) ?? null)}`);
      throw error;
    }
    if (top !== null) await until<string | null>(c, "the open repository", switcher, (v) => v === `${basename(top)}, ${top}`, ms);
    return { app, c, ipc };
  }
  async function windowsSession(label: string, repo: string): Promise<Session> {
    if (!isAbsolute(repo) || relative(FIXTURE_ROOT, repo).startsWith("..")) throw new Error(`the repository is outside the fixture root: ${js(repo)}`);
    return session(label, repo, g(repo, ["rev-parse", "--show-toplevel"]).toString().trim());
  }
  async function end(s: Session): Promise<void> {
    s.c.close();
    sockets.delete(s.c);
    s.app.stop();
    owned.delete(s.app);
    expect(await waitExit(s.app)).not.toBeNull();
  }

  // The Commit view button, then the row `path` of `list` by keyboard. The view switch focuses the Changes Tab-stop row (Workbench.tsx `focusCommitEntry`).
  async function rowByKeyboard(s: Session, path: string, ms = ACTION_WAIT_MS, list: "changes" | "staged" = "changes"): Promise<void> {
    await uia(s.app.pid, COMMIT_VIEW, ControlType.Button, invoke);
    await until<boolean>(s.c, `the ${list} row ${path}`, `[...document.querySelectorAll('[data-file-tree=${list}] [role=treeitem]')].some((e) => e.getAttribute('aria-label') === ${js(path)})`, (v) => v, ms);
    // `COMMIT_VIEW` is the History/Commit segmented control. It only switches the view and keeps the focus. Only Enter, a double-click, the Commit icon, and Open Commit view move it to the Changes row (004 plan.md "Keyboard and focus", F6 entry rule), so F6 moves it to the Changes Tab-stop row (Workbench.tsx `moveSection`).
    console.log(`OBSERVATION ${TASK}: the focus after the Commit view Invoke: ${js(await active(s.c))}`);
    // The Staged list is the next F6 stop after the Changes list (Workbench.tsx `moveSection` order).
    await keyTo(s.c, "F6", `the ${list} list`, (a) => a.tree === list);
    await press(s.c, "Home");
    await keyTo(s.c, "ArrowDown", `the row ${path}`, (a) => a.tree === list && a.label === path);
    // Enter on a file row selects it (ChangesPane.tsx row keys).
    await press(s.c, "Enter");
  }

  // R on the focused Changes row opens the review; the confirmation then opens with Cancel focused (plan.md D12 "Modal").
  async function fileConfirm(s: Session, ms = ACTION_WAIT_MS): Promise<void> {
    await press(s.c, "r");
    await until<string | null>(s.c, "the Revert file confirmation", dialogTitle, (v) => v === FILE_TITLE, ms);
    await until<Active>(s.c, "the first focus on Cancel", ACTIVE, (a) => a.dialog && a.text === "Cancel");
  }

  // From the selected Changes row to the diff by keyboard: F6 to the comparison section, Tab to the diff body, then two Shift+Down rows.
  const COMPARISON_TEXT = `document.querySelector('[data-section=comparison]')?.innerText.slice(0, 2000) ?? null`;
  // Workbench.tsx `shownComparison`: the hunk actions get a target only when the staging capability binds the shown comparison. A selection key starts a new comparison read, and a pending read keeps no capability (contract §8). Without a target, R gives "The comparison is not current." (run 5 of 2026-11-01).
  const LINE_ACTION = `(() => { const b = document.querySelector('[data-section=comparison] [data-slot=line-action]'); return b === null ? null : { text: b.textContent, enabled: !b.disabled && b.getAttribute('aria-disabled') !== 'true' }; })()`;
  // Prints the comparison text, the status lines, and the review replies when a step fails.
  async function diagnose<T>(s: Session, step: () => Promise<T>): Promise<T> {
    try {
      return await step();
    } catch (error) {
      console.log(`COMPARISON ${TASK}: ${js(await s.c.evaluate<string | null>(COMPARISON_TEXT).catch((e) => String(e)))}`);
      console.log(`STATUS_LINES ${TASK}: ${js(await s.c.evaluate<(string | null)[]>(STATUS_LINES).catch((e) => String(e)))}`);
      for (const call of s.ipc.finished("review_workbench")) console.log(`IPC ${TASK}: review_workbench ${js(await s.ipc.body<unknown>(call).catch((e) => String(e))).slice(0, 2000)}`);
      throw error;
    }
  }
  // The hunk controls render in the comparison heading (HunkControls.tsx "Hunk controls"). The line action shows when the line selection reaches them.
  async function linesSelection(s: Session, ms = ACTION_WAIT_MS): Promise<void> {
    await diagnose(s, async () => {
      await until<boolean>(s.c, "the diff and the hunk controls of the selected file", `!!document.querySelector('[data-section=comparison] [data-slot=diff-body]') && !!document.querySelector('[data-section=comparison] [role=toolbar][aria-label="Hunk controls"]')`, (v) => v, ms);
      await keyTo(s.c, "F6", "the comparison section", (a) => a.section === "comparison");
      await keyTo(s.c, "Tab", "the diff body", (a) => a.slot === "diff-body");
      for (let i = 0; i < SELECTED; i++) await press(s.c, "ArrowDown", MOD.Shift);
      console.log(`LINE_ACTION ${TASK}: ${js(await until<{ text: string; enabled: boolean } | null>(s.c, "the available line action of the selection", LINE_ACTION, (v) => v?.enabled === true, ms))}`);
    });
  }
  // Records each mount of an alert dialog, so a confirmation that closes again before the next poll still counts.
  const ARM_DIALOGS = `(() => { window.__t047Dialogs = []; window.__t047Observer?.disconnect(); window.__t047Observer = new MutationObserver((records) => { for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1 && (n.matches('[role=alertdialog]') || n.querySelector('[role=alertdialog]'))) window.__t047Dialogs.push({ at: performance.now(), title: (n.matches('[role=alertdialog]') ? n : n.querySelector('[role=alertdialog]')).querySelector('[data-slot=dialog-title]')?.textContent ?? null }); }); window.__t047Observer.observe(document.body, { subtree: true, childList: true }); return true; })()`;
  type Read = { command: string; state?: string; snapshotId?: unknown; comparisonId?: unknown };
  async function readsSince(s: Session, counts: Record<string, number>): Promise<Read[]> {
    const out: Read[] = [];
    for (const command of Object.keys(counts)) {
      for (const call of s.ipc.finished(command).slice(counts[command])) {
        const body = await s.ipc.body<{ state?: string; result?: { snapshotId?: unknown; comparisonId?: unknown } }>(call).catch(() => ({}) as { state?: string; result?: { snapshotId?: unknown; comparisonId?: unknown } });
        out.push({ command, state: body.state, snapshotId: body.result?.snapshotId, comparisonId: body.result?.comparisonId });
      }
    }
    return out;
  }
  async function linesConfirm(s: Session, ms = ACTION_WAIT_MS, title = linesTitle(SELECTED, PATH)): Promise<void> {
    const counts = Object.fromEntries(["read_workspace", "read_comparison", "review_workbench"].map((c) => [c, s.ipc.finished(c).length]));
    await s.c.evaluate(ARM_DIALOGS);
    await diagnose(s, async () => {
      try {
        await press(s.c, "r");
        await until<string | null>(s.c, "the Revert lines confirmation", dialogTitle, (v) => v === title, ms);
        await until<Active>(s.c, "the first focus on Cancel", ACTIVE, (a) => a.dialog && a.text === "Cancel");
      } catch (error) {
        console.log(`DIALOG_MOUNTS ${TASK}: ${js(await s.c.evaluate<unknown>("window.__t047Dialogs").catch((e) => String(e)))}`);
        console.log(`READS_AFTER_R ${TASK}: ${js(await readsSince(s, counts))}`);
        throw error;
      }
    });
  }
  // Spec SC-006: the dialog closes, no run starts, and the file and the index keep their state.
  async function closedWithoutRun(s: Session, what: string, state: () => unknown, before: unknown): Promise<void> {
    await until<number>(s.c, `the closed dialog after ${what}`, `${DIALOGS}.length`, (n) => n === 0);
    await settle(s.c);
    expect({ what, runs: s.ipc.finished("run_workbench").length + s.ipc.pending("run_workbench").length, state: state() }).toEqual({ what, runs: 0, state: before });
  }

  // ---- SC-006 and US1 by keyboard ----

  test.skipIf(reason !== null)(
    "SC-006, US1 by keyboard: R opens the modal with Cancel focused for CDP and UI Automation; Enter right after the open, Escape, and a held R change nothing; Tab to Revert lines and Enter reverts; the status region announces the result",
    async () => {
      const repo = build("t047-keys");
      const before = { digest: fileDigest(repo, PATH), index: indexOf(repo) };
      const state = () => ({ digest: fileDigest(repo, PATH), index: indexOf(repo) });
      const oracle = linesOracle(repo);
      const s = await windowsSession("keys", repo);
      try {
        await rowByKeyboard(s, PATH);
        await linesSelection(s);
        await linesConfirm(s);
        const texts = await s.c.evaluate<{ body: string | null; buttons: string[]; notice: boolean }>(
          `(() => { const d = ${DIALOG}; return { body: d.querySelector('[data-slot=dialog-description]')?.textContent ?? null, buttons: [...d.querySelectorAll('button')].map((b) => b.textContent.trim()), notice: [...d.querySelectorAll('span')].some((e) => e.textContent === ${js(NO_UNDO)}) }; })()`,
        );
        expect(texts).toEqual({ body: LINES_BODY, buttons: ["Cancel", LINES_BUTTON], notice: true });
        expect(await unnamed(s.c, DIALOG)).toEqual([]);
        expect(focusVisible(await s.c.evaluate(FOCUS_STYLE))).toBe(true);
        await uiaFocusOnCancel(s.app.pid, "T047", LINES_BUTTON);

        // Enter right after the open activates Cancel.
        await press(s.c, "Enter");
        await closedWithoutRun(s, "Enter", state, before);
        // Plan.md D12 "Modal": `finalFocus` returns the focus to the opener, and the line selection stays.
        await until<Active>(s.c, "the focus back on the diff body", ACTIVE, (a) => a.slot === "diff-body");
        await linesConfirm(s);
        await press(s.c, "Escape");
        await closedWithoutRun(s, "Escape", state, before);
        await until<Active>(s.c, "the focus back on the diff body", ACTIVE, (a) => a.slot === "diff-body");

        // R in the modal does not confirm, and a held R opens no second modal (spec FR-046).
        await linesConfirm(s);
        await holdR(s.c, 5);
        await settle(s.c);
        expect({ dialogs: await openDialogs(s.c), title: await s.c.evaluate<string | null>(dialogTitle), runs: s.ipc.finished("run_workbench").length + s.ipc.pending("run_workbench").length, state: state() }).toEqual({
          dialogs: 1,
          title: linesTitle(SELECTED, PATH),
          runs: 0,
          state: before,
        });
        console.log(`OBSERVATION ${TASK}: review_workbench replies after the held R: ${s.ipc.finished("review_workbench").length}`);

        await keyTo(s.c, "Tab", "the Revert lines button", (a) => a.dialog && a.text === LINES_BUTTON);
        expect(focusVisible(await s.c.evaluate(FOCUS_STYLE))).toBe(true);
        await press(s.c, "Enter");
        const reply = await runReply(s.ipc, 1, ACTION_WAIT_MS);
        if (isW9(reply)) {
          expect(state()).toEqual(before);
          console.log(`OBSERVATION ${TASK}: W9 the rename gave access-denied, and ${PATH} kept its old bytes (typed outcome, research.md R15)`);
          return;
        }
        expect({ state: reply.state, counts: reply.result?.counts, files: outcomes(reply) }).toEqual({ state: "succeeded", counts: oneFile("reverted"), files: [] });
        expect(state()).toEqual(oracle);
        const statusTexts = await waitStatus(s.app.pid, linesDone(SELECTED, PATH));
        console.log(`STATUS ${TASK}: ${js(statusTexts)}`);
        expect((await s.c.evaluate<(string | null)[]>(STATUS_LINES)).includes(linesDone(SELECTED, PATH))).toBe(true);
      } finally {
        await end(s);
      }
    },
    caseTimeout(60),
  );

  // ---- 001 T424 class D: a staged Revert lines while another reader holds the index ----

  // revert-text.ts `revertConfirmTexts`: the title of a staged lines plan.
  const stagedLinesTitle = (n: number, file: string) => `Revert ${n} staged lines in ${file}?`;

  test.skipIf(reason !== null)(
    "T424 held index: Revert lines on a Staged row publishes the index while another reader holds it; the index and the file equal git apply --cached -R and apply -R on a copy",
    async () => {
      const repo = build("t424-staged");
      // The working file has no unstaged change, as in tests/git/revert-staged.test.ts.
      g(repo, ["add", "--", PATH]);
      // Plan.md D13: the reverse of the first staged hunk on a copy, in the index and in the working file.
      const copy = join(fixtureDir(`oracle-${++builds}`), "repo");
      cpSync(repo, copy, { recursive: true });
      const patch = firstHunk(g(copy, ["diff", "--cached", ...DIFF_ARGS.slice(1)]).toString("latin1"));
      g(copy, ["apply", "--cached", "-R", "-"], patch);
      g(copy, ["apply", "-R", "-"], patch);
      const oracle = { digest: fileDigest(copy, PATH), index: indexOf(copy) };
      expect(oracle.index).not.toBe(indexOf(repo));
      const s = await windowsSession("t424-staged", repo);
      let held: HeldFile | null = null;
      try {
        await rowByKeyboard(s, PATH, ACTION_WAIT_MS, "staged");
        await linesSelection(s);
        // A reader with GENERIC_READ and all three share modes, as Git for Windows opens the index (uia.test.ts T241).
        held = holdFile(join(repo, ".git", "index"), 7);
        expect(held.probe).toBe("EPERM");
        console.log(`T424_HELD ${TASK}: the index holder is open`);
        await linesConfirm(s, ACTION_WAIT_MS, stagedLinesTitle(SELECTED, PATH));
        await keyTo(s.c, "Tab", "the Revert lines button", (a) => a.dialog && a.text === LINES_BUTTON);
        await press(s.c, "Enter");
        const reply = await runReply(s.ipc, 1, ACTION_WAIT_MS);
        expect({ state: reply.state, counts: reply.result?.counts, files: outcomes(reply), index: reply.result?.index }).toEqual({ state: "succeeded", counts: oneFile("reverted"), files: [], index: "published" });
        expect({ digest: fileDigest(repo, PATH), index: indexOf(repo) }).toEqual(oracle);
        console.log(`STATUS ${TASK}: ${js(await waitStatus(s.app.pid, linesDone(SELECTED, PATH)))}`);
      } finally {
        held?.close();
        await end(s);
      }
    },
    caseTimeout(40),
  );

  // ---- SC-009: US2 to US4 by keyboard ----

  // src/frontend/changes/revert-text.ts `revertUnstagedTexts` title and button, `REVERT_UNSTAGED_LABEL`, and `MORE_ACTIONS`.
  const UNSTAGED_TITLE = "Revert all unstaged changes?";
  const UNSTAGED_BUTTON = "Revert unstaged changes";
  const REVERT_UNSTAGED_ITEM = "Revert all unstaged changes…";
  const MORE_ACTIONS = "More actions";
  // action-menu.tsx: the accessible name of an item is its `menu-label` text.
  const FOCUSED_ITEM = `document.activeElement?.closest('[role=menuitem]')?.querySelector('[data-slot=menu-label]')?.textContent ?? null`;

  test.skipIf(reason !== null)(
    "SC-009, US2 to US4 by keyboard: R on a Staged row, and Revert all unstaged changes… of the Changes header menu, open the modal with Cancel focused for CDP and UI Automation; Escape changes nothing",
    async () => {
      const repo = build("t079-keys");
      // `login.txt` gets a staged change and a further unstaged change, so it has a row in both lists.
      g(repo, ["add", "--", PATH]);
      writeFileSync(join(repo, PATH), `${CHANGED}l21\n`);
      const before = { digest: fileDigest(repo, PATH), index: indexOf(repo) };
      const state = () => ({ digest: fileDigest(repo, PATH), index: indexOf(repo) });
      const s = await windowsSession("t079-keys", repo);
      const cancelFocused = async (title: string, button: string) => {
        await until<string | null>(s.c, `the confirmation ${title}`, dialogTitle, (v) => v === title, ACTION_WAIT_MS);
        await until<Active>(s.c, "the first focus on Cancel", ACTIVE, (a) => a.dialog && a.text === "Cancel");
        await uiaFocusOnCancel(s.app.pid, "T079", button);
      };
      try {
        await rowByKeyboard(s, PATH, ACTION_WAIT_MS, "staged");
        await press(s.c, "r");
        await cancelFocused(FILE_TITLE, FILE_BUTTON);
        await press(s.c, "Escape");
        await closedWithoutRun(s, "Escape on Revert file", state, before);
        await until<Active>(s.c, "the focus back on the Staged row", ACTIVE, (a) => a.tree === "staged" && a.label === PATH);

        // The header button comes before the Tab stop row of the Changes list in the Tab order.
        await keyTo(s.c, "F6", "the Changes list", (a) => a.tree === "changes");
        await keyTo(s.c, "Tab", "the More actions button", (a) => a.section === "workingChanges" && a.label === MORE_ACTIONS, MOD.Shift);
        await press(s.c, "Enter");
        // action-menu.tsx `focusFirst`: a menu that a key opens focuses its first enabled item.
        await until<string | null>(s.c, `the focus on ${REVERT_UNSTAGED_ITEM}`, FOCUSED_ITEM, (v) => v === REVERT_UNSTAGED_ITEM);
        await press(s.c, "Enter");
        await cancelFocused(UNSTAGED_TITLE, UNSTAGED_BUTTON);
        await press(s.c, "Escape");
        await closedWithoutRun(s, "Escape on Revert all unstaged changes", state, before);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  // ---- SC-009: the row menu, the themes, forced colors, and the text sizes ----

  type Group = { label: string; danger: string | null; keys: string | null }[];
  const GROUPS = `[...(${MENU}).querySelectorAll('[data-slot=dropdown-menu-group]')].map((g) => [...g.querySelectorAll('[role=menuitem]')].map((i) => ({ label: i.querySelector('[data-slot=menu-label]')?.textContent ?? null, danger: i.getAttribute('data-danger'), keys: i.getAttribute('aria-keyshortcuts') })))`;

  test.skipIf(reason !== null)(
    "SC-009, plan.md D12: Shift+F10 on a Changes row opens the row menu with Revert file… (danger, R) in its own group directly above the Delete from disk group; every item has a name",
    async () => {
      const repo = build("t047-menu");
      const s = await windowsSession("menu", repo);
      try {
        await rowByKeyboard(s, PATH);
        await press(s.c, "F10", MOD.Shift);
        const groups = await until<Group[]>(s.c, "the row menu", `(${MENU}) ? ${GROUPS} : []`, (v) => v.length > 0);
        console.log(`MENU ${TASK}: ${js(groups)}`);
        const at = groups.findIndex((group) => group.some((i) => i.label === REVERT_FILE_ITEM));
        expect({ revert: groups[at], next: groups[at + 1]?.map((i) => i.label) }).toEqual({ revert: [{ label: REVERT_FILE_ITEM, danger: "true", keys: REVERT_KEY }], next: DELETE_ITEMS });
        expect(await unnamed(s.c, MENU)).toEqual([]);
        await press(s.c, "Escape");
        await until<Active>(s.c, "the focus back on the row", ACTIVE, (a) => a.tree === "changes" && a.label === PATH);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  test.skipIf(reason !== null)(
    "SC-009, plan.md D12 Forced-colors and Light-theme: in Dark, Light, and forced colors the Revert file modal keeps its texts at 4.5:1, visible focus, named controls, and a danger button with a border; Escape changes nothing",
    async () => {
      const repo = build("t047-themes");
      const before = { digest: fileDigest(repo, PATH), index: indexOf(repo) };
      const s = await windowsSession("themes", repo);
      try {
        await rowByKeyboard(s, PATH);
        await fileConfirm(s);
        const body = await s.c.evaluate<string | null>(`(${DIALOG}).querySelector('[data-slot=dialog-description]')?.textContent ?? null`);
        expect(body).toBe(FILE_BODY);
        const danger = `(${DIALOG}).querySelector('button[data-danger=true]')`;
        expect(await s.c.evaluate<string | null>(`(${danger})?.textContent.trim() ?? null`)).toBe(FILE_BUTTON);
        for (const scheme of ["dark", "light", "forced"] as const) {
          await emulate(s.c, scheme);
          expect({ scheme, unnamed: await unnamed(s.c, DIALOG) }).toEqual({ scheme, unnamed: [] });
          // The focus style can follow the focus move by a frame, so the read waits until it shows, at most KEY_WAIT_MS.
          const cancelFocus = await s.c.poll<{ outline: string; width: string; shadow: string }>(FOCUS_STYLE, focusVisible, KEY_WAIT_MS);
          console.log(`FOCUS_STYLE ${TASK}: ${scheme} cancel ${js(cancelFocus)}`);
          await contrast(s.c, scheme, [
            ["title", `(${DIALOG}).querySelector('[data-slot=dialog-title]')`],
            ["body", `(${DIALOG}).querySelector('[data-slot=dialog-description]')`],
            ["no-undo", `[...(${DIALOG}).querySelectorAll('span')].find((e) => e.textContent === ${js(NO_UNDO)})`],
            ["cancel", `[...(${DIALOG}).querySelectorAll('button')].find((b) => b.textContent.trim() === 'Cancel')`],
            ["danger", danger],
          ]);
          // Plan.md D12 "Modal": in forced colors, the danger button keeps its text and border.
          if (scheme === "forced") {
            const border = await s.c.evaluate<{ style: string; width: number; text: string }>(`(() => { const b = ${danger}; const st = getComputedStyle(b); return { style: st.borderTopStyle, width: Number.parseFloat(st.borderTopWidth), text: b.textContent.trim() }; })()`);
            expect({ style: border.style !== "none", width: border.width > 0, text: border.text }).toEqual({ style: true, width: true, text: FILE_BUTTON });
          }
          await keyTo(s.c, "Tab", "the danger button", (a) => a.dialog && a.text === FILE_BUTTON);
          const dangerFocus = await s.c.poll<{ outline: string; width: string; shadow: string }>(FOCUS_STYLE, focusVisible, KEY_WAIT_MS);
          console.log(`FOCUS_STYLE ${TASK}: ${scheme} danger ${js(dangerFocus)}`);
          // WAI-ARIA APG "Dialog (Modal) Pattern": Tab on the last focusable element of the dialog moves the focus to the first one. The modal has two.
          await press(s.c, "Tab");
          expect({ scheme, afterDanger: await active(s.c) }).toEqual({ scheme, afterDanger: expect.objectContaining({ dialog: true, text: "Cancel" }) });
          // Spec SC-009: visible focus on each control. Both values print first, so one run gives every scheme.
          expect({ scheme, cancel: focusVisible(cancelFocus), danger: focusVisible(dangerFocus) }).toEqual({ scheme, cancel: true, danger: true });
        }
        await emulate(s.c, "dark");
        await press(s.c, "Escape");
        await closedWithoutRun(s, "Escape", () => ({ digest: fileDigest(repo, PATH), index: indexOf(repo) }), before);
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  // Spec SC-009: the text size is a user setting, so the case runs at the current size only.
  const scale = process.platform === "win32" && reason === null ? windowsTextSize() : null;
  if (scale !== null) console.log(`OBSERVATION ${TASK}: text scale ${scale}%`);
  for (const size of SCALES) {
    const scaleReason = reason ?? (scale === size ? null : `missing capability text-scale-${size}: the current text size is ${scale}% (set Settings > Accessibility > Text size to ${size}% and run again)`);
    if (scaleReason !== null && reason === null) console.log(`SKIP ${TASK} text scale ${size}%: ${scaleReason} (unverified)`);
    test.skipIf(scaleReason !== null)(
      `SC-009 at text size ${size}%: the Revert file modal and the row menu lie inside the window, the modal has no horizontal overflow, and Tab reaches the revert button`,
      async () => {
        const repo = build(`t047-scale-${size}`);
        const s = await windowsSession(`scale-${size}`, repo);
        try {
          await assertTextScale(s.c, `${TASK} SC-009 ${size}%`, size);
          await rowByKeyboard(s, PATH);
          await fileConfirm(s);
          const modal = await s.c.evaluate<{ dialog: boolean; overflow: boolean; buttons: { text: string; inside: boolean }[] }>(
            `(() => { ${INSIDE_WINDOW} const d = ${DIALOG}; return { dialog: inside(d.getBoundingClientRect()), overflow: d.scrollWidth > d.clientWidth, buttons: [...d.querySelectorAll('button')].map((b) => ({ text: b.textContent.trim(), inside: inside(b.getBoundingClientRect()) })) }; })()`,
          );
          console.log(`GEOMETRY ${TASK}: ${size}% modal ${js(modal)}`);
          expect(modal).toEqual({ dialog: true, overflow: false, buttons: [{ text: "Cancel", inside: true }, { text: FILE_BUTTON, inside: true }] });
          await keyTo(s.c, "Tab", "the danger button", (a) => a.dialog && a.text === FILE_BUTTON);
          await press(s.c, "Escape");
          await until<number>(s.c, "the closed dialog", `${DIALOGS}.length`, (n) => n === 0);
          await until<Active>(s.c, "the focus back on the row", ACTIVE, (a) => a.tree === "changes" && a.label === PATH);
          await press(s.c, "F10", MOD.Shift);
          await until<boolean>(s.c, "the row menu", `!!(${MENU})`, (v) => v);
          await settle(s.c);
          const menu = await s.c.evaluate<{ menu: boolean; items: { label: string | null; inside: boolean }[] }>(
            `(() => { ${INSIDE_WINDOW} const m = ${MENU}; return { menu: inside(m.getBoundingClientRect()), items: [...m.querySelectorAll('[role=menuitem]')].map((i) => ({ label: i.querySelector('[data-slot=menu-label]')?.textContent ?? null, inside: inside(i.getBoundingClientRect()) })) }; })()`,
          );
          console.log(`GEOMETRY ${TASK}: ${size}% menu ${js(menu)}`);
          expect({ menu: menu.menu, revert: menu.items.some((i) => i.label === REVERT_FILE_ITEM) }).toEqual({ menu: true, revert: true });
          // The menu scrolls when the window is lower than its items. The first Down stays on the first item (Base UI highlights it).
          const reached: { label: string | null; inside: boolean }[] = [];
          for (let i = 0; i <= menu.items.length; i++) {
            await settle(s.c);
            reached.push(await s.c.evaluate<{ label: string | null; inside: boolean }>(`(() => { ${INSIDE_WINDOW} const e = document.activeElement.closest('[role=menuitem]'); return { label: e?.querySelector('[data-slot=menu-label]')?.textContent ?? null, inside: e !== null && inside(e.getBoundingClientRect()) }; })()`));
            await press(s.c, "ArrowDown");
          }
          console.log(`GEOMETRY ${TASK}: ${size}% focused items ${js(reached)}`);
          expect(menu.items.map(({ label }) => ({ label, inside: reached.some((r) => r.label === label) && reached.every((r) => r.label !== label || r.inside) }))).toEqual(menu.items.map(({ label }) => ({ label, inside: true })));
          await press(s.c, "Escape");
        } finally {
          await end(s);
        }
      },
      caseTimeout(30),
    );
  }

  // ---- FR-041: a held file and a file without delete access ----

  test.skipIf(reason !== null)(
    "FR-041, probe W8: a file that another process holds without delete sharing gives the sharing-violation text, and the file and the index keep their state",
    async () => {
      const repo = build("t047-held");
      const before = { digest: fileDigest(repo, PATH), index: indexOf(repo) };
      const s = await windowsSession("held", repo);
      let hold: Awaited<ReturnType<typeof holdOpen>> | null = null;
      try {
        await rowByKeyboard(s, PATH);
        await linesSelection(s);
        await linesConfirm(s);
        hold = await holdOpen(join(repo, PATH));
        await keyTo(s.c, "Tab", "the Revert lines button", (a) => a.dialog && a.text === LINES_BUTTON);
        await press(s.c, "Enter");
        const reply = await runReply(s.ipc, 1, ACTION_WAIT_MS);
        expect({ state: reply.state, counts: reply.result?.counts, files: outcomes(reply) }).toEqual({ state: "failed", counts: oneFile("not-changed"), files: [{ outcome: "not-changed", code: "error", reason: "sharing-violation" }] });
        await until<(string | null)[]>(s.c, "the sharing-violation text", STATUS_LINES, (v) => v.includes(sharingText(PATH)), ACTION_WAIT_MS);
        await waitStatus(s.app.pid, sharingText(PATH));
        expect({ digest: fileDigest(repo, PATH), index: indexOf(repo) }).toEqual(before);
      } finally {
        await hold?.release();
        await end(s);
      }
    },
    caseTimeout(40),
  );

  test.skipIf(reason !== null)(
    "FR-041: a worktree folder without add-file access gives the 005 form with access-denied for the replace beside the target, and the file and the index keep their state",
    async () => {
      const repo = build("t047-denied");
      const before = { digest: fileDigest(repo, PATH), index: indexOf(repo) };
      const sid = currentSid();
      // A delete deny on the file also fails Git's own open of it ("cannot hash", run 4 of 2026-11-01), so the fixture denies only FILE_ADD_FILE (icacls `WD`) on the folder.
      // Plan.md D8: the replace creates its temporary file beside the target, and Git reads need no new file in the worktree root. The ACE is not inherited, so `.git` keeps its access.
      icacls(repo, ["/deny", `*${sid}:(WD)`]);
      const s = await windowsSession("denied", repo).catch((error) => {
        icacls(repo, ["/remove:d", `*${sid}`]);
        throw error;
      });
      try {
        await rowByKeyboard(s, PATH);
        await linesSelection(s);
        await linesConfirm(s);
        await keyTo(s.c, "Tab", "the Revert lines button", (a) => a.dialog && a.text === LINES_BUTTON);
        await press(s.c, "Enter");
        const reply = await runReply(s.ipc, 1, ACTION_WAIT_MS);
        expect({ state: reply.state, counts: reply.result?.counts, files: outcomes(reply) }).toEqual({ state: "failed", counts: oneFile("not-changed"), files: [{ outcome: "not-changed", code: "error", reason: "access-denied" }] });
        await until<(string | null)[]>(s.c, "the access-denied text", STATUS_LINES, (v) => v.includes(notChanged(PATH, "access-denied")), ACTION_WAIT_MS);
        await waitStatus(s.app.pid, notChanged(PATH, "access-denied"));
        expect({ digest: fileDigest(repo, PATH), index: indexOf(repo) }).toEqual(before);
      } finally {
        await end(s);
        icacls(repo, ["/remove:d", `*${sid}`]);
      }
    },
    caseTimeout(40),
  );

  // Spec FR-041: the reference host cannot make a full or a read-only volume without these capabilities. The double replies of T029 cover both texts.
  for (const capability of ["full-volume", "read-only-volume"]) {
    console.log(`SKIP ${TASK} FR-041 ${capability}: missing capability ${capability} (tests/git/revert-files.test.ts T029 covers the text through the double reply)`);
    test.skip(`FR-041: the ${capability} text in the package (SKIP: ${capability})`, () => {});
  }

  // ---- SC-008: the Rust shell `wslFiles` route in the owned folder of Ubuntu-26.04 ----

  test.skipIf(wslReason !== null)(
    "SC-008, plan.md D9: in a repository of Ubuntu-26.04, the package reverts two selected lines and one whole file through the shell wslFiles route; the bytes and the index equal Git's own commands on a copy, and mode, owner, group, and link count stay",
    async () => {
      const w = host as WslHost;
      const GLOBAL = "[user]\n\tname = Arbareto Fixture\n\temail = fixture@arbareto.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n";
      const h: GitHost = distroGitHost(w, "t047", GLOBAL);
      const dir = `${h.root}/repo`;
      if (!dir.startsWith(`${w.folder}/`)) throw new Error(`outside the owned folder: ${dir}`);
      const git = (cwd: string, args: string[], input?: string) => {
        const r = h.run(cwd, args, input === undefined ? {} : { input: Buffer.from(input) });
        if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")} exited ${r.exitCode}: ${r.stderr.toString()}`);
        return r.stdout;
      };
      const TOOL = "tool.sh";
      sh(w, 'mkdir -p -- "$1"', [dir]);
      git(dir, ["init", "-q", "-b", "main"]);
      for (const [key, value] of [["core.eol", "lf"], ["core.safecrlf", "false"]] as const) git(dir, ["config", key, value]);
      // `GitHost.write` gives a file that starts with `#!` the mode 755.
      h.write(`${dir}/${PATH}`, BASE);
      h.write(`${dir}/${TOOL}`, "#!/bin/sh\necho base\n");
      git(dir, ["add", "--", PATH, TOOL]);
      git(dir, ["commit", "-q", "--no-verify", "-m", "base"]);
      h.write(`${dir}/${PATH}`, CHANGED);
      h.write(`${dir}/${TOOL}`, "#!/bin/sh\necho changed\n");
      // GNU stat `%a %u %g %h`: the mode bits, the owner, the group, and the link count.
      const stats = (cwd: string) => sh(w, 'cd -- "$1" && shift && stat -c "%a %u %g %h" -- "$@"', [cwd, PATH, TOOL]).stdout.trim().split("\n");
      const state = (cwd: string) => ({ index: git(cwd, ["ls-files", "--stage", "-z"]).toString("latin1"), files: h.digests(cwd) });
      const statsBefore = stats(dir);
      // Plan.md D13 oracles on a `cp -a` copy in the distro: `apply -R` of the selected hunk, and `restore --staged --worktree --source=HEAD` for Revert file.
      const copy = `${dir}-oracle`;
      h.copy(dir, copy);
      git(copy, ["update-index", "-q", "--refresh"]);
      git(copy, ["apply", "-R", "-"], firstHunk(git(copy, DIFF_ARGS).toString("latin1")));
      const afterLines = state(copy);
      git(copy, ["restore", "--staged", "--worktree", "--source=HEAD", "--", TOOL]);
      const afterFile = state(copy);
      console.log(`WSL ${TASK}: distro=${w.distro} folder=${uncPath(w, dir)} stats=${js(statsBefore)}`);

      const s = await session("wsl", uncPath(w, dir), null, WSL_WAIT_MS);
      try {
        await rowByKeyboard(s, PATH, WSL_WAIT_MS);
        await linesSelection(s, WSL_WAIT_MS);
        await linesConfirm(s, WSL_WAIT_MS);
        await keyTo(s.c, "Tab", "the Revert lines button", (a) => a.dialog && a.text === LINES_BUTTON);
        await press(s.c, "Enter");
        const lines = await runReply(s.ipc, 1, WSL_WAIT_MS);
        expect({ state: lines.state, counts: lines.result?.counts, files: outcomes(lines) }).toEqual({ state: "succeeded", counts: oneFile("reverted"), files: [] });
        await waitStatus(s.app.pid, linesDone(SELECTED, PATH), WSL_WAIT_MS);
        expect(state(dir)).toEqual(afterLines);

        // Revert file of `tool.sh` from its Changes row: Git's temporary file stays in the distro (plan.md D9 "A whole file").
        await keyTo(s.c, "F6", "the Changes list", (a) => a.tree === "changes");
        await press(s.c, "Home");
        await keyTo(s.c, "ArrowDown", `the row ${TOOL}`, (a) => a.tree === "changes" && a.label === TOOL);
        await fileConfirm(s, WSL_WAIT_MS);
        await keyTo(s.c, "Tab", "the Revert file button", (a) => a.dialog && a.text === FILE_BUTTON);
        await press(s.c, "Enter");
        const file = await runReply(s.ipc, 2, WSL_WAIT_MS);
        expect({ state: file.state, counts: file.result?.counts, files: outcomes(file) }).toEqual({ state: "succeeded", counts: oneFile("reverted"), files: [] });
        await waitStatus(s.app.pid, FILE_DONE, WSL_WAIT_MS);
        expect(state(dir)).toEqual(afterFile);
        expect(stats(dir)).toEqual(statsBefore);
      } finally {
        await end(s);
      }
    },
    WSL_CASE_MS,
  );

  // ---- 005 T117 and 006 T069: Save of the ignore editor in the owned folder of Ubuntu-26.04 ----

  test.skipIf(wslReason !== null)(
    "005 FR-040 to FR-043: in a repository of Ubuntu-26.04, Add to .gitignore shows the preview, and Ctrl+S writes the editor bytes; mode, owner, group, link count, the index, and every other file stay",
    async () => {
      const w = host as WslHost;
      const h: GitHost = distroGitHost(w, "t069", "[user]\n\tname = Arbareto Fixture\n\temail = fixture@arbareto.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n");
      const dir = `${h.root}/repo`;
      if (!dir.startsWith(`${w.folder}/`)) throw new Error(`outside the owned folder: ${dir}`);
      const git = (args: string[]) => {
        const r = h.run(dir, args, {});
        if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")} exited ${r.exitCode}: ${r.stderr.toString()}`);
        return r.stdout.toString("latin1");
      };
      const IGNORE = ".gitignore";
      sh(w, 'mkdir -p -- "$1"', [dir]);
      git(["init", "-q", "-b", "main"]);
      h.write(`${dir}/${IGNORE}`, "*.tmp\n");
      git(["add", "--", IGNORE]);
      git(["commit", "-q", "--no-verify", "-m", "base"]);
      for (const name of ["u1.txt", "u2.txt"]) h.write(`${dir}/${name}`, `${name}\n`);
      const stat = () => sh(w, 'stat -c "%a %u %g %h" -- "$1"', [`${dir}/${IGNORE}`]).stdout.trim();
      const others = () => Object.fromEntries(Object.entries(h.digests(dir)).filter(([p]) => p !== IGNORE));
      const before = { stat: stat(), others: others(), index: git(["ls-files", "--stage", "-z"]) };
      expect(Object.keys(before.others).sort()).toEqual(["u1.txt", "u2.txt"]);
      console.log(`WSL ${TASK}: distro=${w.distro} folder=${uncPath(w, dir)} stat=${before.stat}`);

      const s = await session("wsl-ignore", uncPath(w, dir), null, WSL_WAIT_MS);
      try {
        await uia(s.app.pid, COMMIT_VIEW, ControlType.Button, invoke);
        const section = `document.querySelector('[data-file-tree=changes] [data-section-row=untracked]')`;
        await until<boolean>(s.c, "the Untracked section", `!!(${section})`, (v) => v, WSL_WAIT_MS);
        await keyTo(s.c, "F6", "the Changes list", (a) => a.tree === "changes");
        await press(s.c, "Home");
        await until<boolean>(s.c, "the focus on the Untracked section", `document.activeElement === (${section})`, (v) => v);
        if ((await s.c.evaluate<string | null>(`(${section}).getAttribute('aria-expanded')`)) !== "true") await press(s.c, "ArrowRight");
        await keyTo(s.c, "ArrowDown", "the row u1.txt", (a) => a.tree === "changes" && a.label === "u1.txt");
        await press(s.c, "F10", MOD.Shift);
        await until<string | null>(s.c, "the focused menu item", FOCUSED_ITEM, (v) => v !== null);
        for (let i = 0; i < WALK && (await s.c.evaluate<string | null>(FOCUSED_ITEM)) !== ADD_TO_GITIGNORE; i++) await press(s.c, "ArrowDown");
        expect(await s.c.evaluate<string | null>(FOCUSED_ITEM)).toBe(ADD_TO_GITIGNORE);
        await press(s.c, "Enter");
        const editor = "document.querySelector('[data-slot=ignore-editor]')";
        const field = `${editor}?.querySelector('textarea')`;
        await until<string | null>(s.c, "the editor with the selected line", `(() => { const e = ${field}; return e && document.activeElement === e ? e.value.slice(e.selectionStart, e.selectionEnd) : null; })()`, (v) => v === "/u1.txt", WSL_WAIT_MS);
        const preview = `({ groups: [...(${editor}?.querySelectorAll('[data-slot=preview-groups] h3') ?? [])].map((e) => e.textContent.trim()), paths: [...(${editor}?.querySelectorAll('[data-slot=preview-path]') ?? [])].map((e) => e.textContent.trim()) })`;
        const shown = await until<{ groups: string[]; paths: string[] }>(s.c, "the preview", preview, (v) => v.paths.length > 0, WSL_WAIT_MS);
        expect(shown).toEqual({ groups: ["Newly ignored (1)", "No longer ignored (0)"], paths: ["u1.txt"] });
        const text = await s.c.evaluate<string>(`${field}.value`);
        await press(s.c, "s", MOD.Ctrl);
        const reply = await runReply(s.ipc, 1, WSL_WAIT_MS);
        expect(reply.state).toBe("succeeded");
        expect(sh(w, 'cat -- "$1"', [`${dir}/${IGNORE}`]).stdout).toBe(text);
        expect(git(["ls-files", "-z", "--others", "--exclude-standard"])).toBe("u2.txt\0");
        expect({ stat: stat(), others: others(), index: git(["ls-files", "--stage", "-z"]) }).toEqual(before);
      } finally {
        await end(s);
      }
    },
    WSL_CASE_MS,
  );
});
