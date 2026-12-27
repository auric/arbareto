// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T082: the feature 004 checks in the installed package (SC-003, SC-010, SC-014, FR-070, FR-085, research.md R21 N1 to N6).
// The live case "T149" also covers the 001 T149 step "Stage one hunk with the keyboard only".
// The cases without input use UI Automation patterns only. They send no keyboard or pointer input.
// The cases with keyboard or pointer input run only with ARBARETO_LIVE_INPUT=1 in the measurement account. Otherwise they print SKIP with the reason live-input.
// Injected input reaches the foreground window, so each send first checks that the app owns the foreground.

import { afterAll, describe, expect, test } from "bun:test";
import { CFunction, dlopen, FFIType, ptr, read, type Pointer } from "bun:ffi";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { release } from "node:os";
import { basename, isAbsolute, join, relative } from "node:path";
import { KEYS, sectionOrder } from "../../src/frontend/keyboard/shortcuts";
import { REPO } from "../groups";
import { printOrigin } from "../origin";
import { fixtureDir, fixtureGit, useFixtureRoot } from "../git/fixture-root";
import { buildF02 } from "../git/fixtures";
import { GIT } from "../git/git-binary";
import { processCreationTime, processEntries, terminateRecorded } from "../git/win32";
import { buildWorkbench, repoOf, wb, type WbFixture, type WbFixtureName } from "../git/workbench-fixtures";
import { CaptureError, DISPLAY_OFF, displayState, encodePng, keepDisplayOn, openDuplication, releaseDisplay } from "./capture";
import { connectPage, freePort, keyEvents, MOD, showReferences, watchIpc, type Cdp } from "./cdp";
import { decodePng, formatMeasurement, measure, THRESHOLD, type Image } from "./contrast";
import { encodeInputs, INPUT_BYTES, keystroke } from "./inject";
import { appEnv, COMMIT_VIEW, explorerReveal, explorerWindows, findInstalledApp, HOOK_LIMIT_MS, localRow, PROBE_TIMEOUT_MS, processRecords, selectGit, SETTLED, shellOwnerSkip, startInstalledApp, WAIT_MS, waitExit, type OwnedProcess } from "./installed-app";
import { running, TOOL_NAME, TOOL_READY_MS, toolCommand, waitEnded, waitReady, writeGuiCopy, type Member } from "./merge-tool-fixture";
import {
  acceleratorKey,
  boundingRect,
  close,
  expand,
  ControlType,
  descendantNames,
  find,
  focusedWindowClass,
  foregroundPid,
  foregroundSkip,
  hasKeyboardFocus,
  inputDesktopSkip,
  invoke,
  isEnabled,
  isSelected,
  mapWindows,
  MAX_CALL_MS,
  MAX_WAIT_MS,
  readValue,
  select,
  setValue,
  showContextMenu,
  UiaError,
  waitFocus,
  type Element,
  type Rect,
} from "./uia";

for (const helper of ["./uia.ts", "./installed-app.ts", "./inject.ts", "./capture.ts", "./contrast.ts", "./cdp.ts", "./merge-tool-fixture.ts", "./native-facts.test.ts", "../git/win32.ts", "../git/workbench-fixtures.ts", "../git/fixtures.ts", "./make-fixture.ts", "../../src/frontend/keyboard/shortcuts.ts"]) printOrigin(helper, import.meta.dir);

const TASK = "T082";
console.log(`OS ${TASK}: os=${release()}`);
const LIVE = process.env.ARBARETO_LIVE_INPUT === "1";
// One wait of a UIA step can pass its bound by one call.
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const caseTimeout = (steps: number) => steps * STEP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS;
// A Git result after an app action. A hook run and the service round trips stay far below it.
const GIT_WAIT_MS = 30_000;
const POLL_MS = 50;

// ---- App texts (the source of each value is named) ----

// `OPEN_FOLDER` in src/frontend/app/RepositorySwitcher.tsx.
const OPEN_FOLDER = "Open folder… (Ctrl+O)";
// src/frontend/commit/CommitTray.tsx.
const COMMIT = "Commit (Ctrl+Enter)";
const MESSAGE = "Commit message";
const AMEND = "Amend last commit";
const STAGED_EMPTY = "The Staged list is empty.";
const amendStatement = (oid: string) => `Commit replaces commit ${oid.slice(0, 12)}.`;
// src/frontend/changes/ChangesPane.tsx: the Changes list header button. A file row has the path as its name (`aria-label={entry.path}`).
const STAGE_ALL = "Stage all changes";
// src/frontend/branches/BranchButton.tsx: the text, then the counts label of the current branch, which is "No upstream" here.
const BRANCH_BUTTON = "main, No upstream";
// src-tauri/src/dialogs.rs `trust_confirmation` (plan.md D14).
const TRUST_MAIN = "Do you trust this repository?";
const TRUST = "Trust";
const NOT_NOW = "Not now";
const SHOW_DETAILS = "Show details";
const HIDE_DETAILS = "Hide details";
// src/frontend/trust/TrustChip.tsx.
const NOT_TRUSTED_CHIP = "Not trusted. Git does not run this repository's own programs.";
const TRUST_ITEM = "Trust this repository…";
const READS_TRUST_TEXT = "Arbareto reads no changes until you trust this repository.";
const READS_TRUST_BUTTON = "Trust…";
const COMMIT_TRUST_TEXT = "Commit needs trust. Select Not trusted in the status bar to trust this repository.";
// src/frontend/branches/texts.ts and BranchActions.tsx `menuGroups`.
const DELETE_BUTTON = "Delete";
const BRANCH_FILTER = "Find a branch";
const BRANCH_NAME = "Branch name";
const NEW_NAME = "New name";
const SHOW_BRANCH_HISTORY = "Show only this branch's history";
// src/frontend/integrate/texts.ts.
const CLOSE_MERGE = "Close merge panel";
const MERGE = "Merge (Ctrl+Enter)";
// src/frontend/changes/ChangesPane.tsx.
const SHOW_IN_EXPLORER = "Show in Explorer";
// src/frontend/resolve/texts.ts `openTool` and `cancel`.
const OPEN_TOOL = "Open in merge tool";
const CANCEL_TOOL = "Cancel";
// The MenubarTrigger text of src/frontend/app/RepositoryMenu.tsx. The trigger is a menu item with a popup, so UIA gives it ExpandCollapse and no Invoke.
const REPOSITORY = "Repository";

// Spec FR-085: the UIA Name is the label, and AcceleratorKey is the `aria-keyshortcuts` value (research.md R17). An item without a key has an empty AcceleratorKey.
function branchMenu(row: string, current: string, currentRow: boolean): [string, string][] {
  const items: [string, string][] = [
    ["Switch", KEYS.switch.aria],
    [`Merge into current branch (${current})…`, KEYS.merge.aria],
    [`Rebase current branch (${current}) onto ${row}…`, KEYS.rebase.aria],
    ["Create branch here…", KEYS.createBranch.aria],
    ["Add worktree for this branch…", ""],
    ["Rename…", KEYS.rename.aria],
    ["Delete…", KEYS.delete.aria],
    ["Push", ""],
    ["Copy branch name", ""],
  ];
  return [...items, [SHOW_BRANCH_HISTORY, currentRow ? "Control+Shift+B" : ""]];
}
// ChangesPane.tsx `menuGroups` and `ROW_LABEL` for a changed tracked file.
const FILE_MENU: [string, string][] = [["Stage file", KEYS.stageEntry.aria], ["Copy path", ""], [SHOW_IN_EXPLORER, ""]];
// src/frontend/app/RepositoryMenu.tsx.
const REPOSITORY_MENU: [string, string][] = [["Open folder…", "Control+O"], ["Recent repositories", "Control+R"], ["Clone…", ""], ["Select Git", ""], ["Settings…", ""], ["Update submodules", ""]];

// quickstart.md "Manual checks in the packaged build", and the SC-014 visible focus. The tester confirms each line in the package.
const MANUAL = [
  "the trust dialog: Not now is the default button, and Show details lists the folder, the hooks, and the filters by name",
  "the branch button, the branch list search, and the switch confirmation next to a sidebar row, with Cancel focused first",
  "the context menus on branch rows, history labels, Untracked folders, and submodule rows, by right-click and Shift+F10",
  "the merge and rebase panels in the dock, Ctrl+Enter, and Escape",
  "the commit view: the stage button on hover and focus, the hunk buttons, the line selection bar on the left, the 72-column guide, and the counter",
  "the worktree button and the Settings view with its scope bar and Close",
  "SC-014: each control shows visible focus",
];

// ---- Win32 calls that tests/windows/uia.ts and inject.ts do not export ----

const { ptr: P, i32, u32, i64 } = FFIType;
const open = () =>
  dlopen("user32.dll", {
    SendInput: { args: [u32, P, i32], returns: u32 },
    SetCursorPos: { args: [i32, i32], returns: i32 },
    WindowFromPoint: { args: [i64], returns: P },
    GetAncestor: { args: [P, u32], returns: P },
    GetWindowThreadProcessId: { args: [P, P], returns: u32 },
    SetProcessDpiAwarenessContext: { args: [i64], returns: i32 },
  }).symbols;
let user32: ReturnType<typeof open> | undefined;

// The DLLs exist only on Windows, so the import of this file must not open them.
function win(): ReturnType<typeof open> {
  if (process.platform !== "win32") throw new Error("the packaged workbench test needs Windows");
  return (user32 ??= open());
}

const openOleaut32 = () => dlopen("oleaut32.dll", { SafeArrayDestroy: { args: [P], returns: i32 } }).symbols;
let oleaut32: ReturnType<typeof openOleaut32> | undefined;

// Windows SDK 10.0.19041.0 `UIAutomationClient.h`: IUIAutomationElement::GetRuntimeId is vtable slot 4. It gives a SAFEARRAY of VT_I4.
// x64 SAFEARRAY: `pvData` at 16, `rgsabound[0].cElements` at 24. A failed call gives its HRESULT text.
function runtimeId(element: Element): number[] | string {
  const self = element.self;
  const out = new BigUint64Array(1);
  const call = CFunction({ ptr: read.ptr(read.ptr(self, 0) as Pointer, 4 * 8) as Pointer, args: [P, P], returns: i32 });
  const result = call(self, ptr(out)) as number;
  if (result < 0) return `GetRuntimeId 0x${(result >>> 0).toString(16)}`;
  if (out[0] === 0n) return [];
  const array = Number(out[0]) as Pointer;
  try {
    const data = read.ptr(array, 16) as Pointer;
    return Array.from({ length: read.u32(array, 24) }, (_, i) => read.i32(data, i * 4));
  } finally {
    (oleaut32 ??= openOleaut32()).SafeArrayDestroy(array);
  }
}

// Microsoft Learn `GetAncestor`: GA_ROOT. `WindowFromPoint` takes a POINT by value, which x64 passes as one 64-bit register.
const GA_ROOT = 2;
const DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4n;

// True when the top-level window under each corner and the center of `rect` belongs to process `pid`.
function ownsPixels(pid: number, rect: Rect): boolean {
  const owner = new Uint32Array(1);
  const right = rect.x + rect.width - 1;
  const bottom = rect.y + rect.height - 1;
  const points = [[rect.x, rect.y], [right, rect.y], [rect.x, bottom], [right, bottom], [rect.x + (rect.width >> 1), rect.y + (rect.height >> 1)]];
  return points.every(([x, y]) => {
    const hwnd = win().WindowFromPoint((BigInt(y!) << 32n) | (BigInt(x!) & 0xffff_ffffn));
    if (hwnd === null) return false;
    const root = win().GetAncestor(hwnd, GA_ROOT);
    if (root === null) return false;
    win().GetWindowThreadProcessId(root, ptr(owner));
    return owner[0] === pid;
  });
}

// ---- Live input (ARBARETO_LIVE_INPUT=1 only) ----

function insert(events: number, bytes: Buffer, what: string): void {
  // SendInput returns the number of events that it inserted. UIPI blocks give a lower count (Microsoft Learn "SendInput").
  const inserted = win().SendInput(events, ptr(bytes), INPUT_BYTES);
  if (inserted !== events) throw new Error(`SendInput inserted ${inserted} of ${events} events for ${what}`);
}

// Input goes to the foreground window, so a foreground window of another process stops the case before any input.
function requireForeground(pid: number): void {
  const owner = foregroundPid();
  if (owner !== pid) throw new Error(`the app (PID ${pid}) does not own the foreground window (PID ${owner}), so the case sends no input`);
}

// Each argument is a keystroke of tests/windows/inject.ts: a key, a chord such as `Ctrl+B`, or `text:<characters>`.
function keys(pid: number, ...strokes: string[]): void {
  for (const stroke of strokes) {
    requireForeground(pid);
    const events = keystroke(stroke);
    insert(events.length, encodeInputs(events), stroke);
    console.log(`INPUT ${TASK}: ${JSON.stringify(stroke)}`);
  }
}

// winuser.h, x64: INPUT has `type` at 0 and MOUSEINPUT at 8, with `dwFlags` at 12 in MOUSEINPUT.
const INPUT_MOUSE = 0;
// MOUSEEVENTF_LEFTDOWN, _LEFTUP, _RIGHTDOWN, and _RIGHTUP.
const CLICK = { left: [0x2, 0x4], right: [0x8, 0x10] } as const;

// The click goes to the window under the pointer, so that pixel must belong to the app.
function click(pid: number, rect: Rect, button: keyof typeof CLICK): void {
  requireForeground(pid);
  const x = rect.x + (rect.width >> 1);
  const y = rect.y + (rect.height >> 1);
  if (!ownsPixels(pid, { x, y, width: 1, height: 1 })) throw new Error(`the app (PID ${pid}) does not own the pixel ${x},${y}, so the case sends no input`);
  if (!win().SetCursorPos(x, y)) throw new Error(`SetCursorPos(${x}, ${y}) failed`);
  const bytes = Buffer.alloc(2 * INPUT_BYTES);
  for (const [i, flags] of CLICK[button].entries()) {
    bytes.writeUInt32LE(INPUT_MOUSE, i * INPUT_BYTES);
    bytes.writeUInt32LE(flags, i * INPUT_BYTES + 8 + 12);
  }
  insert(2, bytes, `${button}-click`);
  console.log(`INPUT ${TASK}: ${button}-click at ${x},${y}`);
}

// ---- Fixture helpers ----

const git = (f: WbFixture, args: readonly string[]) => wb(repoOf(f), args).stdout.toString().trimEnd();
const head = (f: WbFixture) => git(f, ["rev-parse", "--verify", "HEAD"]);
const branchOid = (f: WbFixture, name: string) => git(f, ["for-each-ref", "--format=%(objectname)", `refs/heads/${name}`]);

// A pre-commit hook that appends one line to its marker file for each run (plan.md D19 canary).
function addHook(f: WbFixture): string {
  const marker = join(f.root, "pre-commit.marker");
  writeFileSync(join(f.repo, ".git", "hooks", "pre-commit"), `#!/bin/sh\necho pre-commit >> '${marker.replaceAll("\\", "/")}'\n`);
  return marker;
}
const hookRuns = (marker: string) => (existsSync(marker) ? readFileSync(marker, "utf8").split("\n").filter((l) => l !== "").length : 0);

// 001 T149: the `SNAPSHOT` line of `bun tests/windows/make-fixture.ts --snapshot <fixture path>`.
interface Snapshot {
  entries: { path: string; stage: number; mode: string; oid: string }[];
  files: Record<string, string>;
  refs: Record<string, string>;
  headTarget: unknown;
  history: unknown;
}
const SNAPSHOT_MS = 60_000;
function snapshot(repo: string): Snapshot {
  const proc = Bun.spawnSync([process.execPath, join(import.meta.dir, "make-fixture.ts"), "--snapshot", repo], { cwd: REPO, stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: SNAPSHOT_MS });
  const lines = proc.stdout.toString().split(/\r?\n/).filter((l) => l.startsWith("SNAPSHOT "));
  if (proc.exitCode !== 0 || lines.length !== 1) throw new Error(`make-fixture.ts --snapshot exited ${proc.exitCode} with ${lines.length} SNAPSHOT lines: ${proc.stderr.toString()}`);
  console.log(`T149 ${lines[0]}`);
  return JSON.parse(lines[0]!.slice("SNAPSHOT ".length)) as Snapshot;
}

async function waitFor<T>(what: string, ms: number, probe: () => T | null | undefined | false): Promise<T> {
  for (const end = performance.now() + ms; ; await Bun.sleep(POLL_MS)) {
    const value = probe();
    if (value !== null && value !== undefined && value !== false) return value;
    if (performance.now() >= end) throw new Error(`${what} did not happen within ${ms} ms`);
  }
}
const waitGit = (what: string, probe: () => boolean) => waitFor(what, GIT_WAIT_MS, probe);

// ---- UIA helpers ----

async function use<T>(element: Promise<Element>, body: (element: Element) => T | Promise<T>): Promise<T> {
  const found = await element;
  try {
    return await body(found);
  } finally {
    found.release();
  }
}

function found(pid: number, name: string, controlType?: number): Promise<void>;
function found<T>(pid: number, name: string, controlType: number | undefined, body: (element: Element) => T | Promise<T>): Promise<T>;
function found(pid: number, name: string, controlType?: number, body: (element: Element) => unknown = () => {}) {
  return use(find(pid, name, MAX_WAIT_MS, controlType), body);
}

// A search with a zero bound reads the tree once.
async function present(pid: number, name: string, controlType?: number): Promise<boolean> {
  try {
    (await find(pid, name, 0, controlType)).release();
    return true;
  } catch (error) {
    if (error instanceof UiaError && error.code === "TIMEOUT") return false;
    throw error;
  }
}

async function gone(pid: number, name: string, controlType?: number): Promise<void> {
  for (const end = performance.now() + MAX_WAIT_MS; await present(pid, name, controlType); await Bun.sleep(10)) {
    if (performance.now() >= end) throw new Error(`${JSON.stringify(name)} stays ${MAX_WAIT_MS} ms`);
  }
}

// UIA_E_ELEMENTNOTAVAILABLE: a render replaced the element.
const UIA_E_ELEMENTNOTAVAILABLE = 0x8004_0201;

// As in uia.test.ts T241: a render can replace an element, so each poll finds it again. `act` runs until `done` holds.
async function actUntil(pid: number, name: string, controlType: number | undefined, done: (element: Element) => boolean, act: (element: Element) => void): Promise<void> {
  for (const end = performance.now() + MAX_WAIT_MS; ; await Bun.sleep(10)) {
    const element = await find(pid, name, Math.max(0, Math.ceil(end - performance.now())), controlType);
    try {
      if (done(element)) return;
      act(element);
      if (done(element)) return;
    } catch (error) {
      if (!(error instanceof UiaError && error.hresult === UIA_E_ELEMENTNOTAVAILABLE)) throw error;
    } finally {
      element.release();
    }
    if (performance.now() >= end) throw new Error(`${JSON.stringify(name)} did not reach its state after ${MAX_WAIT_MS} ms`);
  }
}

function invokeEnabled(pid: number, name: string, controlType: number = ControlType.Button): Promise<void> {
  let invoked = false;
  return actUntil(pid, name, controlType, () => invoked, (element) => {
    if (!isEnabled(element)) return;
    invoke(element);
    invoked = true;
  });
}

// Keyboard focus sits only in a window of the foreground process. Null means the focus check cannot run, and the SKIP line names the facts.
async function focusedOrSkip(pid: number, name: string, label: string): Promise<true | null> {
  try {
    await waitFocus(pid, name, MAX_WAIT_MS);
    return true;
  } catch (error) {
    const skip = error instanceof UiaError && error.code === "TIMEOUT" ? foregroundSkip(pid) : null;
    if (skip === null) throw error;
    console.log(`SKIP ${label}: ${skip}`);
    return null;
  }
}

// A render can replace the row between the search and the call, and then no menu opens. A menu item of that menu in the tree is the open state.
async function openRowMenu(pid: number, row: string, item: string): Promise<void> {
  for (const end = performance.now() + MAX_WAIT_MS; ; ) {
    expect(await found(pid, row, undefined, showContextMenu)).toBe(0);
    try {
      return (await find(pid, item, Math.min(MAX_WAIT_MS, 1_000), ControlType.MenuItem)).release();
    } catch (error) {
      if (!(error instanceof UiaError && error.code === "TIMEOUT") || performance.now() >= end) throw error;
    }
  }
}

// A failed read gives its error text, so the other facts stay.
async function fact<T>(get: () => T | Promise<T>): Promise<T | string> {
  try {
    return await get();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

// T180 (research.md R30): the UIA state when the row menu item does not show. Microsoft Learn `GetRuntimeId`: two different runtime IDs are two different elements.
// Each search has a zero bound and reads the tree once. `before` is the row runtime ID after `showContextMenu`.
// `menuItems` covers every top-level window of the process, the scope of `find`.
async function rowMenuEvidence(pid: number, row: string, before: number[] | string): Promise<void> {
  const now = await fact(() =>
    use(find(pid, row, 0), async (element) => ({ runtimeId: await fact(() => runtimeId(element)), name: await fact(() => element.name), selected: await fact(() => isSelected(element)), focused: await fact(() => hasKeyboardFocus(element)) })),
  );
  const after = typeof now === "string" ? null : now.runtimeId;
  const sameRuntimeId = Array.isArray(before) && Array.isArray(after) ? before.join(".") === after.join(".") : null;
  const sync = <T,>(get: () => T): T | string => {
    try {
      return get();
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  };
  const menuItems = await fact(() => mapWindows(pid, (window) => ({ runtimeId: runtimeId(window), name: sync(() => window.name), items: sync(() => descendantNames(window, ControlType.MenuItem)) })));
  // src/frontend/branches/texts.ts `branchesLoading`: the notice of a row menu request before the `readBranches` entries load.
  const notice = await fact(() => present(pid, "The branches are still loading."));
  console.log(`EVIDENCE T180: ${JSON.stringify({ row, before, now, sameRuntimeId, menuItems, notice, foreground: foregroundSkip(pid) ?? "app" })}`);
}

// The index entry of `file` holds the working bytes of `file`.
const staged = (f: WbFixture, file: string) => git(f, ["ls-files", "-s", "-z", "--", file]).startsWith(`100644 ${git(f, ["hash-object", "--", file])} 0\t`);

// Opens the Commit view, stages every change of the one changed `file`, and commits `message` through UIA patterns. It returns after the Commit invoke.
async function commitByUia(pid: number, f: WbFixture, file: string, message: string): Promise<void> {
  await found(pid, COMMIT_VIEW, ControlType.Button, invoke);
  await invokeEnabled(pid, STAGE_ALL);
  await waitGit(`the stage of ${file}`, () => staged(f, file));
  await actUntil(pid, MESSAGE, ControlType.Edit, (field) => readValue(field) === message, (field) => setValue(field, message));
  await invokeEnabled(pid, COMMIT);
}

// winnt.h `JOB_OBJECT_LIMIT_*`. The shell Job of src-tauri/src/jobs.rs is kill-on-close and allows no breakaway (plan.md D14).
const JOB_OBJECT_LIMIT_BREAKAWAY_OK = 0x800;
const JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK = 0x1000;
const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;

describe.skipIf(process.platform !== "win32")("T082 packaged workbench", () => {
  // Bun 1.5.0 runs `afterAll` hooks in declaration order, also when a test timeout leaves its body running. This hook must come before the fixture root removal.
  const owned = new Set<OwnedProcess>();
  afterAll(() => {
    for (const app of owned) app.stop();
    close();
  }, HOOK_LIMIT_MS);
  useFixtureRoot();
  // UIA rectangles, SetCursorPos, and desktop duplication then share physical pixels.
  win().SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);

  const discovery = findInstalledApp();
  const installed = "app" in discovery ? discovery.app : null;
  const others = installed === null ? [] : processEntries().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
  const reason =
    installed === null ? (discovery as { skip: string }).skip : GIT === null ? "Git executable absent" : others.length > 0 ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}` : null;
  if (reason !== null) console.log(`SKIP installed app: ${reason}`);
  const liveReason = LIVE ? (reason ?? inputDesktopSkip()) : "live-input: set ARBARETO_LIVE_INPUT=1 in the measurement account";
  if (liveReason !== null) console.log(`SKIP live-input cases: ${liveReason}`);
  for (const line of MANUAL) console.log(`MANUAL ${TASK}: ${line}`);

  // `gated`: the repository needs trust for reads. The page then knows no worktree root before the approval, so the trigger has no folder name.
  async function start(fixture: WbFixture, label: string, gated = false): Promise<OwnedProcess> {
    const app = startInstalledApp(installed!, appEnv(fixtureDir(`${label}-app`), false));
    owned.add(app);
    // A new profile holds no Git selection, so the boot view offers Select Git (uia.test.ts T241).
    await selectGit(app.pid);
    await found(app.pid, "Use this Git", undefined, invoke);
    await found(app.pid, OPEN_FOLDER, undefined, invoke);
    // The Windows folder picker: the Edit has the Name of its label, and its dialog window has the Name of the OK button.
    await found(app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, fixture.repo));
    await found(app.pid, "Select Folder", ControlType.Button, invoke);
    if (gated) return app;
    // `RepositorySwitcher.tsx`: the trigger label is the folder name and the Git worktree root.
    const top = git(fixture, ["rev-parse", "--show-toplevel"]);
    await found(app.pid, `${basename(top)}, ${top}`, ControlType.Button);
    return app;
  }

  async function stop(app: OwnedProcess): Promise<void> {
    app.stop();
    owned.delete(app);
    expect(await waitExit(app)).not.toBeNull();
  }

  const fixture = (name: WbFixtureName, folder: string) => buildWorkbench(GIT!, name, folder);

  test.skipIf(reason !== null)(
    "FR-085: each item of the branch, file row, and Repository menus has its label as UIA Name and its shortcut as AcceleratorKey",
    async () => {
      const branches = fixture("branches", "menu-repo");
      const changed = fixture("amend-no-upstream", "menu-file-repo");
      writeFileSync(join(changed.repo, "m.txt"), "3\n");
      const menus = [
        { menu: "merged", f: branches, cdp: true, open: (pid: number) => found(pid, localRow("merged"), undefined, showContextMenu).then((hr) => expect(hr).toBe(0)), items: branchMenu("merged", "main", false) },
        { menu: "main", f: branches, cdp: true, open: (pid: number) => found(pid, localRow("main", true), undefined, showContextMenu).then((hr) => expect(hr).toBe(0)), items: branchMenu("main", "main", true) },
        {
          menu: "m.txt",
          f: changed,
          open: async (pid: number) => {
            await found(pid, COMMIT_VIEW, ControlType.Button, invoke);
            await openRowMenu(pid, "m.txt", "Copy path");
          },
          items: FILE_MENU,
        },
        { menu: REPOSITORY, f: branches, open: (pid: number) => found(pid, REPOSITORY, ControlType.MenuItem, expand), items: REPOSITORY_MENU },
      ];
      // A Base UI menu is modal, and its close needs input, so each menu gets its own session.
      for (const [i, { menu, f, cdp, open, items }] of menus.entries()) {
        const { app, c } = cdp ? await cdpStart(f, `menu-${i}`) : { app: await start(f, `menu-${i}`), c: null };
        try {
          if (c !== null) await branchActions(c);
          await open(app.pid);
          for (const [label, key] of items) {
            const got = await found(app.pid, label, ControlType.MenuItem, acceleratorKey);
            console.log(`MENU_ITEM ${TASK}: ${JSON.stringify({ menu, name: label, acceleratorKey: got })}`);
            expect({ menu, name: label, acceleratorKey: got }).toEqual({ menu, name: label, acceleratorKey: key });
          }
        } finally {
          if (c !== null) {
            c.close();
            sockets.delete(c);
          }
          await stop(app);
        }
      }
    },
    caseTimeout(4 * 18 + 2 * 2),
  );

  test.skipIf(reason !== null)(
    "SC-014: the Delete confirmation focuses Cancel first, and its buttons have a contrast of at least 4.5:1",
    async () => {
      const f = fixture("branches", "danger-repo");
      const before = branchOid(f, "merged");
      const { app, c } = await cdpStart(f, "danger");
      keepDisplayOn();
      try {
        await branchActions(c);
        let rowId: number[] | string = "not read";
        expect(await found(app.pid, localRow("merged"), undefined, async (row) => {
          const result = showContextMenu(row);
          rowId = await fact(() => runtimeId(row));
          return result;
        })).toBe(0);
        try {
          await found(app.pid, "Delete…", ControlType.MenuItem, invoke);
        } catch (error) {
          try {
            if (error instanceof UiaError && error.code === "TIMEOUT") await rowMenuEvidence(app.pid, localRow("merged"), rowId);
          } finally {
            // A failed evidence read must not replace the TIMEOUT.
            throw error;
          }
        }
        await found(app.pid, DELETE_BUTTON, ControlType.Button);
        await focusedOrSkip(app.pid, "Cancel", "Delete confirmation focus");
        const display = (await displayState()) === DISPLAY_OFF ? "display-off" : null;
        for (const [pair, name] of [["danger button", DELETE_BUTTON], ["cancel button", "Cancel"]] as const) {
          const rect = await found(app.pid, name, ControlType.Button, boundingRect);
          const skip = display ?? (ownsPixels(app.pid, rect) ? null : `the app window does not cover the ${pair} at ${JSON.stringify(rect)}`);
          if (skip !== null) {
            console.log(`SKIP ${pair} contrast: missing capability ${skip}`);
            continue;
          }
          let opened: ReturnType<typeof openDuplication>;
          try {
            opened = openDuplication(rect);
          } catch (error) {
            if (!(error instanceof CaptureError)) throw error;
            opened = { skip: error.message, hresult: error.hresult ?? null };
          }
          if ("skip" in opened) {
            console.log(`SKIP ${pair} contrast: missing capability ${opened.skip}`);
            continue;
          }
          let frame = null;
          try {
            // `acquire` skips a pointer-only frame. 20 waits of 100 ms bound the first frame.
            for (let i = 0; i < 20 && frame === null; i++) frame = opened.dup.acquire(100);
          } finally {
            opened.dup.close();
          }
          if (frame === null) throw new Error(`no desktop frame of the ${pair}`);
          const png = join(fixtureDir("evidence"), `${pair.replaceAll(" ", "-")}.png`);
          writeFileSync(png, encodePng(frame.image, rect.width, rect.height));
          console.log(`CAPTURE_PNG ${TASK}: ${png}`);
          // The duplicated image is BGRA.
          const rgb = new Uint8Array(rect.width * rect.height * 3);
          for (let p = 0; p < rect.width * rect.height; p++) rgb.set([frame.image[p * 4 + 2]!, frame.image[p * 4 + 1]!, frame.image[p * 4]!], p * 3);
          const image: Image = { width: rect.width, height: rect.height, rgb };
          const m = measure(image, { pair, kind: "text", box: { x: 0, y: 0, width: rect.width, height: rect.height } });
          console.log(`CONTRAST ${TASK}: ${formatMeasurement(m)}`);
          expect(m.ratio).toBeGreaterThanOrEqual(THRESHOLD.text);
        }
        await found(app.pid, "Cancel", ControlType.Button, invoke);
        await gone(app.pid, DELETE_BUTTON, ControlType.Button);
        expect(branchOid(f, "merged")).toBe(before);
      } finally {
        releaseDisplay();
        c.close();
        sockets.delete(c);
        await stop(app);
      }
    },
    caseTimeout(22),
  );

  test.skipIf(reason !== null)(
    "SC-010: a session without repository programs shows no trust prompt",
    async () => {
      const f = fixture("amend-no-upstream", "plain-repo");
      writeFileSync(join(f.repo, "m.txt"), "3\n");
      const before = head(f);
      const app = await start(f, "plain");
      try {
        await commitByUia(app.pid, f, "m.txt", "T082 plain");
        // The trust dialog is modal for the commit, so a moved HEAD means that no prompt waited.
        await waitGit("the commit", () => head(f) !== before);
        expect(git(f, ["rev-parse", "HEAD^"])).toBe(before);
        expect(await present(app.pid, TRUST_MAIN)).toBe(false);
      } finally {
        await stop(app);
      }
    },
    caseTimeout(14),
  );

  test.skipIf(reason !== null)(
    "SC-010, FR-070, N1: the first commit with a pre-commit hook shows exactly one prompt, and the hook runs only after Trust",
    async () => {
      const f = fixture("amend-no-upstream", "hook-repo");
      const marker = addHook(f);
      writeFileSync(join(f.repo, "m.txt"), "3\n");
      const first = head(f);
      const app = await start(f, "hook");
      try {
        await commitByUia(app.pid, f, "m.txt", "T082 first");
        await found(app.pid, TRUST_MAIN);
        expect(hookRuns(marker)).toBe(0);
        expect(head(f)).toBe(first);
        // N1 in the package: Not now holds the first focus, and Show details expands the details.
        await focusedOrSkip(app.pid, NOT_NOW, "N1 initial focus");
        await found(app.pid, SHOW_DETAILS, undefined, invoke);
        await found(app.pid, HIDE_DETAILS);
        await found(app.pid, TRUST, ControlType.Button, invoke);
        await waitGit("the first commit", () => head(f) !== first);
        expect(hookRuns(marker)).toBe(1);
        expect(await present(app.pid, TRUST_MAIN)).toBe(false);
        // The second commit asks nothing: the modal dialog would hold HEAD.
        writeFileSync(join(f.repo, "m.txt"), "4\n");
        const second = head(f);
        await commitByUia(app.pid, f, "m.txt", "T082 second");
        await waitGit("the second commit", () => head(f) !== second);
        expect(hookRuns(marker)).toBe(2);
        expect(await present(app.pid, TRUST_MAIN)).toBe(false);
      } finally {
        await stop(app);
      }
    },
    caseTimeout(30),
  );

  // 001 operations.md §7 "Include keys". Control mutation for an app build: remove `includes` from `all` in `buildListing` (src/git-service/trust.ts).
  test.skipIf(reason !== null)(
    "001 T453: a repository setting that includes an absent settings file shows the trust notice, the dialog names the key and its settings, and the change shows only after Trust",
    async () => {
      const f = fixture("amend-no-upstream", "include-repo");
      git(f, ["config", "include.path", "../absent.gitconfig"]);
      writeFileSync(join(f.repo, "m.txt"), "3\n");
      expect(existsSync(join(f.repo, "absent.gitconfig"))).toBe(false);
      expect(git(f, ["diff-files", "--name-only"])).toBe("m.txt");
      const app = await start(f, "include", true);
      try {
        await found(app.pid, COMMIT_VIEW, ControlType.Button, invoke);
        await found(app.pid, READS_TRUST_TEXT);
        expect(await present(app.pid, "m.txt", ControlType.TreeItem)).toBe(false);
        await found(app.pid, READS_TRUST_BUTTON, ControlType.Button, invoke);
        await found(app.pid, TRUST_MAIN);
        await found(app.pid, SHOW_DETAILS, undefined, invoke);
        // dialogs.rs `trust_confirmation`: the details are one text, with the worktree root as Git prints it.
        await found(app.pid, `Folder: ${git(f, ["rev-parse", "--show-toplevel"])}\nOther program: include.path (repository settings)\nArbareto remembers your choice for this folder.`);
        await found(app.pid, TRUST, ControlType.Button, invoke);
        await gone(app.pid, TRUST_MAIN);
        await found(app.pid, "m.txt", ControlType.TreeItem);
        await gone(app.pid, READS_TRUST_TEXT);
      } finally {
        await stop(app);
      }
    },
    caseTimeout(16),
  );

  const shellSkip = reason === null ? shellOwnerSkip() : null;
  if (shellSkip !== null) console.log(`SKIP N5: ${shellSkip} (unverified)`);
  test.skipIf(reason !== null || shellSkip !== null)(
    "N5: Show in Explorer on a changed file opens its folder with the file selected",
    async () => {
      const f = fixture("amend-no-upstream", "reveal-repo");
      const target = join(f.repo, "m.txt");
      writeFileSync(target, "3\n");
      const app = await start(f, "reveal");
      try {
        await found(app.pid, COMMIT_VIEW, ControlType.Button, invoke);
        // ChangesPane.tsx `menuGroups`: every file row menu holds Copy path.
        await openRowMenu(app.pid, "m.txt", "Copy path");
        const before = explorerWindows();
        await found(app.pid, SHOW_IN_EXPLORER, ControlType.MenuItem, invoke);
        const state = explorerReveal(f.repo, before);
        if (state.preexisting) console.log(`NOTE ${TASK}: the reveal opened a tab in an existing Explorer window. The test leaves that window open.`);
        // Windows paths ignore case.
        expect({ window: state.found, selected: state.selected.map((p) => p.toLowerCase()) }).toEqual({ window: true, selected: [target.toLowerCase()] });
      } finally {
        await stop(app);
      }
    },
    caseTimeout(12) + 2 * PROBE_TIMEOUT_MS,
  );

  // ---- T135: conflict guidance (spec FR-102 to FR-106, SC-017) ----
  // The keys go through CDP `Input.dispatchKeyEvent`, as tests/windows/inspection-packaged.test.ts does. They send no OS input.
  // Dark and Light are the System theme under the CDP `prefers-color-scheme` emulation. Forced colors is the CDP `forced-colors` emulation.
  // With ARBARETO_WORKBENCH_SHOTS_DIR set, the case also copies its PNG files there. The fixture root is deleted after the file.
  const shotsDir = process.env.ARBARETO_WORKBENCH_SHOTS_DIR || null;
  if (shotsDir !== null && (!isAbsolute(shotsDir) || !relative(REPO, shotsDir).startsWith(".."))) throw new Error(`ARBARETO_WORKBENCH_SHOTS_DIR must be an absolute folder outside the repository: ${JSON.stringify(shotsDir)}`);

  // One real stop: both sides add `a.txt` and `b.txt` with other bytes, so each path is a porcelain v2 `u AA` record.
  function conflictFixture(variant: "merge" | "rebase", folder: string): { f: WbFixture; paths: string[] } {
    const f = fixture("amend-no-upstream", folder);
    const paths = variant === "merge" ? ["a.txt", "b.txt"] : ["a.txt"];
    const commit = (side: string) => {
      for (const p of paths) writeFileSync(join(f.repo, p), `${side}\n`);
      git(f, ["add", "--", ...paths]);
      git(f, ["commit", "-q", "-m", side]);
    };
    git(f, ["switch", "-q", "-c", "topic"]);
    commit("topic");
    git(f, ["switch", "-q", "main"]);
    commit("main");
    if (variant === "merge") wb(repoOf(f), ["merge", "--no-edit", "topic"], { allowExit: [1] });
    else wb(repoOf(f), ["rebase", "main", "topic"], { allowExit: [1] });
    expect(git(f, ["status", "--porcelain=v2", "-z"]).split("\0").filter((r) => r.startsWith("u ")).map((r) => r.split(" ").at(-1))).toEqual(paths);
    return { f, paths };
  }

  async function cdpStart(fixture: WbFixture | { repo: string; top: string }, label: string): Promise<{ app: OwnedProcess; c: Cdp }> {
    const env = appEnv(fixtureDir(`${label}-app`), false);
    const port = freePort();
    env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    const app = startInstalledApp(installed!, env);
    owned.add(app);
    await selectGit(app.pid);
    await found(app.pid, "Use this Git", undefined, invoke);
    await found(app.pid, OPEN_FOLDER, undefined, invoke);
    await found(app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, fixture.repo));
    await found(app.pid, "Select Folder", ControlType.Button, invoke);
    const top = "top" in fixture ? fixture.top : git(fixture, ["rev-parse", "--show-toplevel"]);
    await found(app.pid, `${basename(top)}, ${top}`, ControlType.Button);
    const c = await connectPage(port, MAX_WAIT_MS);
    sockets.add(c);
    return { app, c };
  }
  const sockets = new Set<Cdp>();
  afterAll(() => {
    for (const c of sockets) c.close();
  });

  const js = (value: unknown) => JSON.stringify(value);
  async function until<T>(c: Cdp, what: string, expression: string, done: (value: T) => boolean): Promise<T> {
    const value = await c.poll<T>(expression, done, MAX_WAIT_MS);
    if (!done(value)) throw new Error(`${what} did not happen within ${MAX_WAIT_MS} ms: ${js(value)}`);
    return value;
  }
  // ReferencesSidebar.tsx sets `aria-haspopup="menu"` on a row that is not current only when the newest `readBranches` entries hold its branch. A current row has it also without them.
  // Without its entry, a row menu request shows a status text and opens no menu (BranchActions.tsx `onRef`).
  const rowActions = (branch: string) => `(() => { const r = [...document.querySelectorAll('[role=treeitem]')].find((e) => e.getAttribute('aria-label') === ${js(localRow(branch))}); return r === undefined ? 'no row' : r.getAttribute('aria-haspopup'); })()`;
  const rowReady = (c: Cdp, branch: string) => until<string | null>(c, `the branch actions of the ${branch} row`, rowActions(branch), (v) => v === "menu");
  // Workbench.tsx `mutationReason` refuses each branch action while an operation runs or the state is blocked. Git shows a new ref before the operation ends.
  // The footer has Cancel only while an operation runs (OperationStatus.tsx).
  async function actionsReady(c: Cdp, branch: string): Promise<void> {
    await until<boolean>(c, "the end of the operation", `![...document.querySelectorAll('[data-slot=status-region] footer button')].some((e) => e.textContent.trim() === 'Cancel') && ${SETTLED}`, (v) => v);
    await rowReady(c, branch);
  }
  async function branchActions(c: Cdp, branch = "merged"): Promise<string | null> {
    await showReferences(c, MAX_WAIT_MS);
    return rowReady(c, branch);
  }
  // cdp.ts has no Space key. These are the CDP parameters of one typed Space press.
  async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
    const events =
      name === "Space"
        ? [
            { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 0x20, modifiers: 0, text: " ", unmodifiedText: " " },
            { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 0x20, modifiers: 0 },
          ]
        : keyEvents(name, modifiers, { typed: true });
    for (const params of events) await c.send("Input.dispatchKeyEvent", params);
    console.log(`KEY T135: ${name} mods=${modifiers}`);
  }
  const ACTIVE = `(() => { const a = document.activeElement; return { label: a?.getAttribute('aria-label') ?? null, text: a?.textContent?.trim() ?? null, section: a?.closest('[data-section]')?.dataset.section ?? null, dock: a?.closest('section[aria-label="Dock"]') !== null, band: a?.closest('[data-slot="conflict-row"]') !== null, tree: a?.closest('[data-file-tree]')?.dataset.fileTree ?? null, list: a?.matches('[data-history-list]') === true }; })()`;
  type Active = { label: string | null; text: string | null; section: string | null; dock: boolean; band: boolean; tree: string | null; list: boolean };
  const active = (c: Cdp) => c.evaluate<Active>(ACTIVE);
  // Presses `key` until `done` holds for the focused element. One pass over 40 presses bounds the walk.
  async function keyTo(c: Cdp, key: string, what: string, done: (a: Active) => boolean, modifiers = 0): Promise<void> {
    for (let i = 0; i < 40; i++) {
      if (done(await active(c))) return;
      await press(c, key, modifiers);
    }
    throw new Error(`${what}: 40 presses of ${key} did not reach it, the focus is on ${js(await active(c))}`);
  }
  const RESOLVE_BUTTON = "Resolve conflicts";
  const OPERATION_REASON = "A merge, a rebase, a cherry-pick, or a revert is in progress. Finish it with Mark resolved and the actions in the Notices band.";
  // The Chromium accessibility description is the UIA FullDescription of the control.
  async function description(c: Cdp, expression: string, field: "description" | "name" = "description"): Promise<string | null> {
    await c.send("Accessibility.enable");
    const handle = (await c.send("Runtime.evaluate", { expression, returnByValue: false })) as { result: { objectId?: string } };
    if (handle.result.objectId === undefined) throw new Error(`no element for ${expression}`);
    const { nodes } = (await c.send("Accessibility.getPartialAXTree", { objectId: handle.result.objectId, fetchRelatives: false })) as { nodes: { description?: { value?: string }; name?: { value?: string } }[] };
    return nodes[0]?.[field]?.value ?? null;
  }
  const buttonNamed = (name: string, scope = "document") => `[...${scope}.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === ${js(name)})`;
  type Scheme = "dark" | "light" | "forced";
  const FOCUS_STYLE = `(() => { const s = getComputedStyle(document.activeElement); return { outline: s.outlineStyle, width: s.outlineWidth, shadow: s.boxShadow }; })()`;
  async function contrastOf(c: Cdp, scheme: Scheme, targets: [string, string][]): Promise<void> {
    const features = scheme === "forced" ? [{ name: "forced-colors", value: "active" }] : [{ name: "prefers-color-scheme", value: scheme }, { name: "forced-colors", value: "none" }];
    await c.send("Emulation.setEmulatedMedia", { features });
    await c.evaluate(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`);
    const focus = await c.evaluate<{ outline: string; width: string; shadow: string }>(FOCUS_STYLE);
    expect({ scheme, focusVisible: (focus.outline !== "none" && Number.parseFloat(focus.width) > 0) || focus.shadow !== "none" }).toEqual({ scheme, focusVisible: true });
    const shot = (await c.send("Page.captureScreenshot", { format: "png" })) as { data: string };
    const png = Buffer.from(shot.data, "base64");
    const file = join(fixtureDir("evidence"), `t135-${scheme}-${crypto.randomUUID()}.png`);
    writeFileSync(file, png);
    console.log(`CAPTURE_PNG T135: ${file}`);
    if (shotsDir !== null) {
      mkdirSync(shotsDir, { recursive: true });
      copyFileSync(file, join(shotsDir, basename(file)));
      console.log(`CAPTURE_PNG T135: ${join(shotsDir, basename(file))}`);
    }
    const image = decodePng(new Uint8Array(png));
    for (const [pair, expression] of targets) {
      const r = await c.evaluate<{ x: number; y: number; width: number; height: number; dpr: number } | null>(`(() => { const e = ${expression}; if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height, dpr: devicePixelRatio }; })()`);
      if (r === null) throw new Error(`no element for ${pair}`);
      const x = Math.max(0, Math.round(r.x * r.dpr));
      const y = Math.max(0, Math.round(r.y * r.dpr));
      const box = { x, y, width: Math.min(image.width - x, Math.floor(r.width * r.dpr)), height: Math.min(image.height - y, Math.floor(r.height * r.dpr)) };
      const m = measure(image, { pair: `${scheme} ${pair}`, kind: "text", box });
      console.log(`CONTRAST T135: ${formatMeasurement(m)}`);
      expect({ scheme, pair, pass: m.ratio >= THRESHOLD.text }).toEqual({ scheme, pair, pass: true });
    }
  }
  // `BUSY_REASON` in src/frontend/changes/ChangesPane.tsx. T179 shows it on a Conflicted row.
  const BUSY_REASON = "A file action is running. Wait for its result.";
  // The page facts of the T135 evidence. ChangesPane.tsx sets `aria-selected` on a file row. OperationStatus.tsx renders the only `footer`, the status bar.
  const MARK_PAGE = `(() => { const v = document.querySelector('[data-view="commit"]'); const r = document.querySelector('[data-slot="resolve-view"]'); return { selected: [...document.querySelectorAll('[data-file-tree] [aria-selected="true"]')].map((e) => e.getAttribute('aria-label')), status: document.querySelector('footer')?.textContent ?? null, busyInnerText: v?.innerText.includes(${js(BUSY_REASON)}) ?? null, resolveView: r === null ? null : r.getAttribute('aria-label') }; })()`;
  // T135 (research.md R30): the state when Mark resolved of `path` does not reach the index. Each UIA search has a zero bound and reads the tree once.
  // uia.ts exports no focused-element read, so the UIA focus is `hasKeyboardFocus` of each named row and of the CDP focused element.
  async function markEvidence(pid: number, c: Cdp, paths: readonly string[], path: string): Promise<void> {
    const page = await fact(() => active(c));
    const activeName = await fact(() => description(c, "document.activeElement", "name"));
    const pageFacts = await fact(() => c.evaluate<Record<string, unknown>>(MARK_PAGE));
    const names = [...new Set([...paths.map((p) => `${p}, conflicted, both added`), ...(typeof page === "string" || page.label === null ? [] : [page.label])])];
    const rows = [];
    for (const name of names) rows.push({ name, uia: await fact(() => use(find(pid, name, 0), (e) => ({ runtimeId: runtimeId(e), selected: isSelected(e), focused: hasKeyboardFocus(e) }))) });
    const busyUia = await fact(() => present(pid, BUSY_REASON));
    const resolveUia = await fact(() => present(pid, `Resolve ${path}`));
    console.log(`EVIDENCE T135: ${js({ path, active: page, activeName, page: pageFacts, rows, busyUia, resolveUia, foreground: foregroundSkip(pid) ?? "app" })}`);
  }

  test.skipIf(reason !== null)(
    "T135, SC-017: by keyboard, Resolve conflicts in the dock and in the band focuses the first Conflicted row with its resolve view; no visible operation reason; Mark resolved of each file shows Continue again",
    async () => {
      for (const variant of ["merge", "rebase"] as const) {
        const { f, paths } = conflictFixture(variant, `t135-${variant}-repo`);
        const firstName = `${paths[0]}, conflicted, both added`;
        const { app, c } = await cdpStart(f, `t135-${variant}`);
        // The first Conflicted row has the page focus and the UIA focus, and its resolve view shows.
        const expectFirstRow = async (from: string) => {
          const a = await until<Active>(c, `${from}: the first Conflicted row focus`, ACTIVE, (v) => v.label === firstName);
          expect({ from, tree: a.tree, section: a.section }).toEqual({ from, tree: "conflicted", section: "conflicted" });
          await focusedOrSkip(app.pid, firstName, `T135 ${variant} ${from} UIA focus`);
          await found(app.pid, `Resolve ${paths[0]}`);
          console.log(`FOCUS T135: ${variant} ${from} ${firstName}`);
        };
        const toHistory = async () => {
          await keyTo(c, "F6", "the header", (a) => a.section === "header");
          await keyTo(c, "Tab", "the History view button", (a) => a.text === "History" && a.section === "header");
          await press(c, "Enter");
          await until<boolean>(c, "the History view", `!document.querySelector('[data-view="history"]')?.hidden`, (v) => v);
        };
        try {
          await until<boolean>(c, "the conflict row", `${buttonNamed(RESOLVE_BUTTON, "document.querySelector('[data-slot=\"conflict-row\"]')")} !== undefined`, (v) => v);
          // Dock: the Working directory row is the first row of the History list.
          await keyTo(c, "F6", "the History list", (a) => a.section === "historyList");
          await keyTo(c, "Tab", "the History list rows", (a) => a.list);
          await press(c, "Home");
          await keyTo(c, "Tab", "the dock Resolve conflicts", (a) => a.dock && a.text === RESOLVE_BUTTON);
          await press(c, "Enter");
          await expectFirstRow("dock");
          // Band: the notice heading, then the first band control.
          await toHistory();
          await keyTo(c, "F6", "the notice band", (a) => a.section === "noticeHeading");
          await keyTo(c, "Tab", "the band Resolve conflicts", (a) => a.band && a.text === RESOLVE_BUTTON);
          await press(c, "Enter");
          await expectFirstRow("band");
          // Spec FR-105: no visible reason line, and each unavailable control describes the reason.
          expect(await c.evaluate<boolean>(`document.querySelector('[data-view="commit"]').innerText.includes(${js(OPERATION_REASON)})`)).toBe(false);
          for (const name of ["Stage all changes", "Commit (Ctrl+Enter)"]) {
            const got = await description(c, buttonNamed(name, "document.querySelector('[data-view=\"commit\"]')"));
            console.log(`DESCRIPTION T135: ${js({ variant, name, description: got })}`);
            // FilesButton describes "<action> is unavailable: <reason>" (plan D15 "Commit view texts").
            expect({ name, described: got?.includes(OPERATION_REASON) }).toEqual({ name, described: true });
          }
          const amend = await description(c, `document.querySelector('[data-view="commit"] input[type="checkbox"]')`);
          expect({ name: AMEND, description: amend }).toEqual({ name: AMEND, description: OPERATION_REASON });
          for (const scheme of ["dark", "light", "forced"] as const) {
            await contrastOf(c, scheme, [
              ["Resolve conflicts", buttonNamed(RESOLVE_BUTTON, "document.querySelector('[data-slot=\"conflict-row\"]')")],
              ["focused Conflicted row", "document.activeElement"],
            ]);
          }
          await c.send("Emulation.setEmulatedMedia", { features: [] });
          // Space on the focused row is Mark resolved. Focus then moves to the next Conflicted row.
          for (const path of paths) {
            await until<Active>(c, `the focus on ${path}`, ACTIVE, (v) => v.label === `${path}, conflicted, both added`);
            await press(c, "Space");
            try {
              await waitGit(`Mark resolved of ${path}`, () => git(f, ["ls-files", "-u", "-z", "--", path]) === "");
            } catch (error) {
              try {
                await markEvidence(app.pid, c, paths, path);
              } finally {
                // A failed evidence read must not replace the wait error.
                throw error;
              }
            }
          }
          const band = await until<string[]>(c, "Continue in the band", `[...document.querySelectorAll('[data-slot="conflict-row"] button')].map((b) => b.textContent.trim())`, (v) => v.includes("Continue"));
          expect(band.includes(RESOLVE_BUTTON)).toBe(false);
          expect(git(f, ["ls-files", "-u", "-z"])).toBe("");
        } finally {
          c.close();
          sockets.delete(c);
          await stop(app);
        }
      }
    },
    2 * (caseTimeout(60) + 2 * GIT_WAIT_MS),
  );

  test.skipIf(reason !== null)(
    "004 plan Top bar row: on a detached HEAD at 1280x800 CSS px and Comfortable, the header is one --h-header row",
    async () => {
      const f = fixture("amend-on-upstream", "detached-header-repo");
      git(f, ["switch", "-q", "--detach"]);
      const { app, c } = await cdpStart(f, "detached-header");
      try {
        // A device metrics override sets the CSS viewport. The window size stays.
        await c.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 0, mobile: false });
        await until<number>(c, "the 1280 px viewport", "innerWidth", (v) => v === 1280);
        await found(app.pid, "View", ControlType.MenuItem, expand);
        const item = `[...document.querySelectorAll('[role="menuitemradio"]')].find((e) => e.textContent.trim() === "Comfortable")`;
        await until<boolean>(c, "the Comfortable item", `!!(${item})`, (v) => v);
        await c.evaluate(`(${item}).focus(); true`);
        await press(c, "Enter");
        await until<string | null>(c, "the Comfortable density", "document.documentElement.getAttribute('data-density')", (v) => v === "comfortable");
        await until<boolean>(c, "the detached branch button", `document.querySelector('header [data-slot="branch-button"]')?.textContent.includes('Detached at') ?? false`, (v) => v);
        // `clientHeight` excludes the border. At 125 % scaling Chromium snaps the 1 px border to 1 device px, so the border box is not a whole CSS px.
        // CSS Flexbox §9.4: with row-gap 0 each item lies inside its flex line, and the lines do not overlap. So vertically overlapping items share one line.
        const measure = `new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
          const h = document.querySelector('header[data-section="header"]');
          const boxes = [...h.children].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0).sort((a, b) => a.top - b.top);
          let lines = 0, bottom = -Infinity;
          for (const r of boxes) { if (r.top >= bottom) lines++; bottom = Math.max(bottom, r.bottom); }
          done({ client: h.clientHeight, row: Number.parseFloat(getComputedStyle(h).minHeight), lines, tops: boxes.map((r) => r.top), count: !!h.querySelector('[data-slot="tracking-count"]'), reason: h.textContent.includes('Pull, Push: No branch checked out.') });
        })))`;
        type Header = { client: number; row: number; lines: number; tops: number[]; count: boolean; reason: boolean };
        const header = await c.evaluate<Header>(measure);
        console.log(`HEADER 004: ${js(header)}`);
        expect({ ...header, tops: [] }).toEqual({ client: header.row, row: header.row, lines: 1, tops: [], count: false, reason: true });
        // Control: at 900 CSS px the controls do not fit, so the last controls wrap to a second line.
        await c.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 800, deviceScaleFactor: 0, mobile: false });
        await until<number>(c, "the 900 px viewport", "innerWidth", (v) => v === 900);
        const narrow = await c.evaluate<Header>(measure);
        console.log(`HEADER 004 control 900: ${js(narrow)}`);
        expect(narrow.lines).toBe(2);
      } finally {
        c.close();
        sockets.delete(c);
        await stop(app);
      }
    },
    caseTimeout(12),
  );

  test.skipIf(reason !== null)(
    "plan.md code font note (2026-11-07): the commit message renders in Cascadia Mono, Cascadia Code, or Consolas",
    async () => {
      const f = fixture("amend-no-upstream", "code-font-repo");
      const { app, c } = await cdpStart(f, "code-font");
      try {
        await found(app.pid, COMMIT_VIEW, ControlType.Button, invoke);
        const box = `document.querySelector('[data-view="commit"] textarea[aria-label=${js(MESSAGE)}]')`;
        await until<boolean>(c, "the enabled commit message box", `!!${box} && !${box}.disabled && ${box}.offsetParent !== null`, (v) => v);
        // An empty box lays out no glyphs, so it reports no platform font.
        await c.evaluate(`${box}.focus(); true`);
        const typed = "Font check 0123";
        await c.send("Input.insertText", { text: typed });
        await until<string>(c, "the typed message", `${box}.value`, (v) => v === typed);
        await c.send("DOM.enable");
        await c.send("CSS.enable");
        const { root } = (await c.send("DOM.getDocument", { depth: 0 })) as { root: { nodeId: number } };
        const { nodeId: areaId } = (await c.send("DOM.querySelector", { nodeId: root.nodeId, selector: `[data-view="commit"] textarea[aria-label=${js(MESSAGE)}]` })) as { nodeId: number };
        // CSS.getPlatformFontsForNode reads child text nodes only. The textarea text lives in its user-agent shadow root.
        type DomNode = { nodeType: number; nodeValue: string; backendNodeId: number; children?: DomNode[]; shadowRoots?: DomNode[] };
        const { node: area } = (await c.send("DOM.describeNode", { nodeId: areaId, depth: -1, pierce: true })) as { node: DomNode };
        console.log(`SHADOW code-font: ${js(area.shadowRoots ?? null)}`);
        const holder = (n: DomNode): DomNode | null =>
          n.nodeType === 1 && (n.children ?? []).some((k) => k.nodeType === 3 && k.nodeValue === typed)
            ? n
            : [...(n.shadowRoots ?? []), ...(n.children ?? [])].reduce<DomNode | null>((hit, k) => hit ?? holder(k), null);
        const editor = (area.shadowRoots ?? []).reduce<DomNode | null>((hit, s) => hit ?? holder(s), null);
        expect(editor).not.toBeNull();
        const { nodeIds } = (await c.send("DOM.pushNodesByBackendIdsToFrontend", { backendNodeIds: [editor!.backendNodeId] })) as { nodeIds: number[] };
        const { fonts } = (await c.send("CSS.getPlatformFontsForNode", { nodeId: nodeIds[0] })) as { fonts: { familyName: string; glyphCount: number }[] };
        console.log(`FONTS code-font: ${js(fonts)}`);
        const used = fonts.toSorted((a, b) => b.glyphCount - a.glyphCount)[0]?.familyName ?? null;
        console.log(`RECORD font: ${used}`);
        const windowsFonts = ["Cascadia Mono", "Cascadia Code", "Consolas"];
        expect({ used: used !== null && windowsFonts.includes(used), others: fonts.map((x) => x.familyName).filter((n) => !windowsFonts.includes(n)) }).toEqual({ used: true, others: [] });
      } finally {
        c.close();
        sockets.delete(c);
        await stop(app);
      }
    },
    caseTimeout(12),
  );

  test.skipIf(reason !== null)(
    "Clone panel: Browse… puts the picked folder into the destination, and a relative destination shows its reason and keeps Clone unavailable",
    async () => {
      const f = fixture("amend-no-upstream", "clone-panel-repo");
      const parent = fixtureDir("clone-panel-parent");
      const { app, c } = await cdpStart(f, "clone-panel");
      try {
        await found(app.pid, REPOSITORY, ControlType.MenuItem, expand);
        await found(app.pid, "Clone…", ControlType.MenuItem, invoke);
        const panel = "document.querySelector('[data-slot=clone-panel]')";
        const input = (name: string) => `${panel}?.querySelector('input[name=${name}]')`;
        // The state of the Clone button, and the reason that describes the destination field.
        const STATE = `(() => { const b = ${panel} && ${buttonNamed("Clone", panel)}; const d = ${input("destination")}; return { clone: b ? !b.disabled && b.getAttribute('aria-disabled') !== 'true' : null, reason: document.getElementById(d?.getAttribute('aria-describedby') ?? '')?.textContent ?? null, destination: d?.value ?? null }; })()`;
        type State = { clone: boolean | null; reason: string | null; destination: string | null };
        await until<boolean>(c, "the clone panel", `!!${input("url")}`, (v) => v);
        expect(await found(app.pid, "Browse…", ControlType.Button, isEnabled)).toBe(true);
        // No clone starts, so nothing reads this URL.
        await found(app.pid, "Remote URL", ControlType.Edit, (field) => setValue(field, "https://example.invalid/team/widget.git"));
        await found(app.pid, "Destination folder", ControlType.Edit, (field) => setValue(field, "other"));
        // `FULL_PATH` in src/frontend/clone/CloneDialog.tsx.
        const refused = await until<State>(c, "the reason of a relative destination", STATE, (v) => v.reason !== null && v.destination === "other");
        expect(refused).toEqual({ clone: false, reason: "Enter the full path, for example C:\\Projects\\app.", destination: "other" });
        // The same Windows folder picker as Open folder. The picked parent replaces the typed destination.
        await found(app.pid, "Browse…", ControlType.Button, invoke);
        await found(app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, parent));
        await found(app.pid, "Select Folder", ControlType.Button, invoke);
        const picked = await until<State>(c, "the picked destination", STATE, (v) => v.destination !== "other" && v.clone === true);
        // Windows paths ignore case.
        expect({ ...picked, destination: picked.destination?.toLowerCase() }).toEqual({ clone: true, reason: null, destination: join(parent, "widget").toLowerCase() });
        expect(readdirSync(parent)).toEqual([]);
      } finally {
        c.close();
        sockets.delete(c);
        await stop(app);
      }
    },
    caseTimeout(18),
  );

  const SWITCHER = `document.querySelector('button[aria-keyshortcuts="Control+R"]')`;
  const onSwitcher = (c: Cdp, what: string) => until<string | null>(c, what, `document.activeElement === ${SWITCHER} ? null : (document.activeElement?.outerHTML.slice(0, 200) ?? 'none')`, (v) => v === null);

  test.skipIf(reason !== null)(
    "Focus: after a clone the repository switcher shows the clone and has the focus; Escape in Settings gives the focus back to the control before the menu",
    async () => {
      const f = fixture("amend-no-upstream", "clone-focus-repo");
      const target = join(fixtureDir("clone-focus-parent"), "copy");
      const { app, c } = await cdpStart(f, "clone-focus");
      try {
        await found(app.pid, REPOSITORY, ControlType.MenuItem, expand);
        await found(app.pid, "Clone…", ControlType.MenuItem, invoke);
        await found(app.pid, "Remote URL", ControlType.Edit, (field) => setValue(field, f.repo));
        await found(app.pid, "Destination folder", ControlType.Edit, (field) => setValue(field, target));
        await invokeEnabled(app.pid, "Clone");
        await waitGit("the clone", () => existsSync(join(target, "m.txt")));
        await until<string | null>(c, "the clone in the switcher", `${SWITCHER}?.getAttribute('aria-label') ?? null`, (v) => v?.startsWith("copy, ") === true);
        await onSwitcher(c, "the focus on the switcher after the clone");
        expect(git({ ...f, repo: target }, ["rev-parse", "--verify", "HEAD"])).toBe(head(f));
        const heading = "document.activeElement?.tagName === 'H2'";
        await found(app.pid, REPOSITORY, ControlType.MenuItem, expand);
        await found(app.pid, "Settings…", ControlType.MenuItem, invoke);
        await until<boolean>(c, "the focus on the Settings heading", heading, (v) => v);
        await press(c, "Escape");
        await onSwitcher(c, "the focus on the switcher after Settings");
      } finally {
        c.close();
        sockets.delete(c);
        await stop(app);
      }
    },
    caseTimeout(20),
  );

  test.skipIf(reason !== null)(
    "A held Ctrl+Enter in the Commit box makes one commit and sends one commit request",
    async () => {
      const f = fixture("amend-no-upstream", "held-enter-repo");
      writeFileSync(join(f.repo, "m.txt"), "held\n");
      git(f, ["add", "--", "m.txt"]);
      const [before, tree] = [head(f), git(f, ["write-tree"])];
      const { app, c } = await cdpStart(f, "held-enter");
      try {
        const ipc = await watchIpc(c);
        await found(app.pid, COMMIT_VIEW, ControlType.Button, invoke);
        const field = `document.querySelector('[data-view="commit"] textarea[aria-label="${MESSAGE}"]')`;
        await until<boolean>(c, "the message field", `!!${field}`, (v) => v);
        await c.evaluate(`${field}.focus(); true`);
        await c.send("Input.insertText", { text: "held key" });
        await actUntil(app.pid, COMMIT, ControlType.Button, isEnabled, () => {});
        expect(await c.evaluate<boolean>(`document.activeElement === ${field}`)).toBe(true);
        // Windows repeats only the last key that is down, so Ctrl gives one event.
        const [ctrlDown, enterDown, ...ups] = keyEvents("Enter", MOD.Ctrl);
        for (const params of [ctrlDown!, enterDown!, ...Array.from({ length: 8 }, () => ({ ...enterDown!, autoRepeat: true }))]) await c.send("Input.dispatchKeyEvent", params);
        await waitGit("the commit", () => head(f) !== before);
        // The key stays down until the page shows the end of the commit.
        await until<string | null>(c, "the empty message field", `${field}?.value ?? null`, (v) => v === "");
        await found(app.pid, STAGED_EMPTY);
        for (const params of [{ ...enterDown!, autoRepeat: true }, ...ups]) await c.send("Input.dispatchKeyEvent", params);
        expect({ added: git(f, ["log", "--format=%P %T %s", `${before}..HEAD`]), status: git(f, ["status", "--porcelain"]) }).toEqual({ added: `${before} ${tree} held key`, status: "" });
        expect(ipc.calls().filter((call) => call.command === "commit")).toHaveLength(1);
      } finally {
        c.close();
        sockets.delete(c);
        await stop(app);
      }
    },
    caseTimeout(14),
  );

  // ---- Live input ----

  test.skipIf(liveReason !== null)(
    "N1, FR-070: Enter and Escape on the trust dialog choose Not now, and the hook does not run",
    async () => {
      const f = fixture("amend-no-upstream", "live-trust-repo");
      const marker = addHook(f);
      writeFileSync(join(f.repo, "m.txt"), "3\n");
      const before = head(f);
      const app = await start(f, "live-trust");
      const openFromChip = async () => {
        // TrustChip.tsx: the chip is a menu trigger, so UIA gives it ExpandCollapse and no Invoke.
        await found(app.pid, NOT_TRUSTED_CHIP, ControlType.Button, expand);
        await invokeEnabled(app.pid, TRUST_ITEM, ControlType.MenuItem);
        await found(app.pid, TRUST_MAIN);
      };
      try {
        await commitByUia(app.pid, f, "m.txt", "T082 live");
        await found(app.pid, TRUST_MAIN);
        if ((await focusedOrSkip(app.pid, NOT_NOW, "N1 Enter")) === null) return;
        keys(app.pid, "Enter");
        await gone(app.pid, TRUST_MAIN);
        // Spec US7 scenario 4: only Not now gives the Commit trust reason and an unavailable Commit.
        await found(app.pid, COMMIT_TRUST_TEXT);
        await actUntil(app.pid, COMMIT, ControlType.Button, (button) => !isEnabled(button), () => {});
        expect({ key: "Enter", hookRuns: hookRuns(marker), head: head(f) }).toEqual({ key: "Enter", hookRuns: 0, head: before });
        // Commit is unavailable now, so the second dialog comes from the trust chip.
        await openFromChip();
        if ((await focusedOrSkip(app.pid, NOT_NOW, "N1 Escape")) === null) return;
        keys(app.pid, "Escape");
        await gone(app.pid, TRUST_MAIN);
        // Workbench.tsx `approveTrust`: after Trust, the chip shows Trusted and its Trust item is unavailable. Only Not now gives a new dialog here.
        await openFromChip();
        await found(app.pid, NOT_NOW, ControlType.Button, invoke);
        await gone(app.pid, TRUST_MAIN);
        expect({ key: "Escape", hookRuns: hookRuns(marker), head: head(f) }).toEqual({ key: "Escape", hookRuns: 0, head: before });
      } finally {
        await stop(app);
      }
    },
    caseTimeout(30),
  );

  test.skipIf(liveReason !== null)(
    "N2, FR-014: a right-click and Shift+F10 open the action menu on a branch row, and Shift+F10 focuses its first item",
    async () => {
      const f = fixture("branches", "live-menu-repo");
      const row = localRow("merged");
      const { app, c } = await cdpStart(f, "live-menu");
      try {
        await branchActions(c);
        await pageFocus(app.pid, c, row);
        click(app.pid, await found(app.pid, row, undefined, boundingRect), "right");
        await found(app.pid, "Switch", ControlType.MenuItem);
        keys(app.pid, "Escape");
        await gone(app.pid, "Switch", ControlType.MenuItem);
        await pageFocus(app.pid, c, row);
        keys(app.pid, "Shift+F10");
        await waitFocus(app.pid, "Switch", MAX_WAIT_MS);
        keys(app.pid, "Escape");
        await gone(app.pid, "Switch", ControlType.MenuItem);
      } finally {
        c.close();
        sockets.delete(c);
        await stop(app);
      }
    },
    caseTimeout(16),
  );

  test.skipIf(liveReason !== null)(
    "N3, N4, N6: Open in merge tool runs the fixture tool in the operation Job, Cancel ends the tree, and the tool window comes to the front",
    async () => {
      const f = fixture("conflict-merge", "live-tool-repo");
      const tool = join(fixtureDir("live-tool"), TOOL_NAME);
      writeGuiCopy(process.execPath, tool);
      const ready = fixtureDir("live-tool-ready");
      // A local `mergetool.<tool>.cmd` is a repository program of the class `mergetool` (src/git-service/trust.ts `programKey`), so the first run asks.
      git(f, ["config", "merge.tool", "window"]);
      git(f, ["config", "mergetool.window.cmd", toolCommand(tool, ready)]);
      const app = await start(f, "live-tool");
      const tools: Member[] = [];
      try {
        await found(app.pid, COMMIT_VIEW, ControlType.Button, invoke);
        // The Conflicted row selection opens the resolve view (ResolveView.tsx). The row name states the conflict kind (ChangesPane.tsx `label`).
        await actUntil(app.pid, "uu.txt, conflicted, both modified", ControlType.TreeItem, isSelected, select);
        await invokeEnabled(app.pid, OPEN_TOOL);
        await found(app.pid, TRUST_MAIN);
        // Plan.md D14: the user starts the tool from the Arbareto window, so the app must hold the foreground at the start.
        const noForeground = foregroundSkip(app.pid);
        await found(app.pid, TRUST, ControlType.Button, invoke);
        const facts = await waitReady(ready, TOOL_READY_MS);
        if (facts === null) throw new Error(`the fixture tool did not start within ${TOOL_READY_MS} ms`);
        tools.push({ pid: facts.pid, name: TOOL_NAME, created: processCreationTime(facts.pid) });
        const names = new Map(processRecords().map((r) => [r.pid, r.name]));
        const members: Member[] = facts.job.members.map((m) => ({ pid: m.pid, name: names.get(m.pid) ?? null, created: m.created === null ? null : BigInt(m.created) }));
        const listed = [...new Set(members.map((m) => m.name))].sort();
        const flags = facts.job.limitFlags;
        console.log(`JOB ${TASK}: ${JSON.stringify({ members: members.map((m) => ({ pid: m.pid, name: m.name })), limitFlags: flags })}`);
        // N3: the immediate Job of the tool holds Git, its shell, and the tool, but not the app.
        expect({ tool: members.some((m) => m.pid === facts.pid), app: members.some((m) => m.pid === app.pid), git: listed.includes("git.exe"), sh: listed.includes("sh.exe"), killOnClose: (flags & JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE) !== 0, breakaway: (flags & (JOB_OBJECT_LIMIT_BREAKAWAY_OK | JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK)) !== 0 }).toEqual({
          tool: true,
          app: false,
          git: true,
          sh: true,
          killOnClose: true,
          breakaway: false,
        });
        // N6: the tool records the foreground window right after its `ShowWindow`.
        if (noForeground !== null) console.log(`SKIP N6 ${TASK}: ${noForeground}`);
        else {
          const owner = foregroundPid();
          console.log(`N6 ${TASK}: ${JSON.stringify({ foreground: facts.foreground, foregroundOwnerAtReady: owner === null ? null : (names.get(owner) ?? `pid ${owner}`) })}`);
          expect(facts.foreground).toBe(true);
        }
        // N4: Cancel closes the operation Job, so every member ends.
        await invokeEnabled(app.pid, CANCEL_TOOL);
        const left = await waitEnded(members, WAIT_MS);
        expect({ remaining: left.map((m) => m.name) }).toEqual({ remaining: [] });
      } finally {
        await stop(app);
        // The fixture root holds the tool image, so its removal needs every tool process gone.
        for (const m of await waitEnded(tools, WAIT_MS)) {
          console.log(`LEFT ${TASK}: fixture tool PID ${m.pid} still runs`);
          terminateRecorded(m.pid, m.created!);
        }
        expect(running(tools)).toEqual([]);
      }
    },
    caseTimeout(16) + TOOL_READY_MS + 2 * WAIT_MS,
  );

  test.skipIf(liveReason !== null)(
    "SC-003, SC-014 US1 and US2: a toolbar switch in three inputs, then create, rename, and delete a branch by keyboard",
    async () => {
      const f = fixture("branches", "live-branch-repo");
      const { app, c } = await cdpStart(f, "live-branch");
      try {
        const ipc = await watchIpc(c);
        await branchActions(c);
        // SC-003: open the list, type, and press Enter. The UIA focus on the branch button is the start state, not an input.
        await pageFocus(app.pid, c, BRANCH_BUTTON);
        keys(app.pid, "Enter");
        // The filter sets `aria-activedescendant` (switcher-popover.tsx), so UIA reports the active option as the focus. The page gives the real focus.
        await until<boolean>(c, "the focus on the branch filter", `document.hasFocus() && document.activeElement?.getAttribute('aria-label') === ${js(BRANCH_FILTER)}`, (v) => v);
        keys(app.pid, "text:feature");
        // Enter picks the active option. Before the branches load, that is the footer option.
        await until<string | null>(c, "the active option feature/a/b", `document.getElementById(document.activeElement?.getAttribute('aria-activedescendant') ?? '')?.getAttribute('aria-label') ?? null`, (v) => v === "feature/a/b, local branch, No upstream");
        keys(app.pid, "Enter");
        await waitGit("the switch to feature/a/b", () => git(f, ["symbolic-ref", "HEAD"]) === "refs/heads/feature/a/b");
        // US2: Ctrl+B on a row creates a branch there and switches to it (the default of the create popover).
        await actionsReady(c, "merged");
        await pageFocus(app.pid, c, localRow("merged"));
        keys(app.pid, "Ctrl+B");
        await waitFocus(app.pid, BRANCH_NAME, MAX_WAIT_MS);
        keys(app.pid, "text:t082-new", "Enter");
        await waitGit("the new branch", () => branchOid(f, "t082-new") === f.oids.second && git(f, ["symbolic-ref", "HEAD"]) === "refs/heads/t082-new");
        // F2 renames the row branch.
        await actionsReady(c, "merged");
        await pageFocus(app.pid, c, localRow("merged"));
        keys(app.pid, "F2");
        await waitFocus(app.pid, NEW_NAME, MAX_WAIT_MS);
        keys(app.pid, "Ctrl+A", "text:t082-renamed", "Enter");
        await waitGit("the rename", () => branchOid(f, "merged") === "" && branchOid(f, "t082-renamed") === f.oids.second);
        // Delete opens the confirmation with Cancel focused. Tab moves to Delete.
        await until<(string | null)[]>(c, "the renamed branch in the new branch list", `[${rowActions("merged")}, ${rowActions("t082-renamed")}]`, ([old, renamed]) => old === "no row" && renamed === "menu");
        await actionsReady(c, "t082-renamed");
        await pageFocus(app.pid, c, localRow("t082-renamed"));
        // The status read must not refresh the index of the reviewed repository.
        const status = () => git(f, ["--no-optional-locks", "status", "--porcelain=v2", "-z"]);
        const before = status();
        const runs = ipc.finished("run_workbench").length;
        keys(app.pid, "Delete");
        await waitFocus(app.pid, "Cancel", MAX_WAIT_MS);
        keys(app.pid, "Tab");
        await waitFocus(app.pid, DELETE_BUTTON, MAX_WAIT_MS);
        const windowAtEnter = focusedWindowClass();
        keys(app.pid, "Enter");
        await waitGit("the delete", () => branchOid(f, "t082-renamed") === "").catch(async (error: Error) => {
          const call = ipc.finished("run_workbench")[runs];
          const reply = await fact(async () => (call === undefined ? "no reply" : (({ state, code }) => ({ state, code }))(await ipc.body<{ state?: string; code?: string }>(call))));
          const windowNow = focusedWindowClass();
          const page = await fact(() => c.evaluate<unknown>("({ hasFocus: document.hasFocus(), footer: document.querySelector('[data-slot=status-region] footer')?.textContent ?? null, dialogs: [...document.querySelectorAll('[role=dialog],[role=alertdialog]')].map((d) => d.textContent) })"));
          throw new Error(`${error.message}: ${js({ reply, page, windowAtEnter, windowNow, active: await fact(() => active(c)), before, after: await fact(status) })}`);
        });
      } finally {
        c.close();
        sockets.delete(c);
        await stop(app);
      }
    },
    caseTimeout(30) + 4 * GIT_WAIT_MS,
  );

  test.skipIf(liveReason !== null)(
    "SC-014 US3: Ctrl+M on a branch row opens the merge panel, and Ctrl+Enter fast-forwards",
    async () => {
      const f = fixture("merge-ff", "live-merge-repo");
      const { app, c } = await cdpStart(f, "live-merge");
      try {
        await branchActions(c, "topic");
        await pageFocus(app.pid, c, localRow("topic"));
        keys(app.pid, "Ctrl+M");
        await found(app.pid, CLOSE_MERGE, ControlType.Button);
        // The panel takes Ctrl+Enter only after its review makes Merge available.
        await actUntil(app.pid, MERGE, ControlType.Button, isEnabled, () => {});
        keys(app.pid, "Ctrl+Enter");
        await waitGit("the merge", () => branchOid(f, "main") === f.oids.topic);
        expect(git(f, ["symbolic-ref", "HEAD"])).toBe("refs/heads/main");
      } finally {
        c.close();
        sockets.delete(c);
        await stop(app);
      }
    },
    caseTimeout(12) + GIT_WAIT_MS,
  );

  test.skipIf(liveReason !== null)(
    "SC-014 US4 and US11: Space stages a file, Ctrl+Enter commits, and the amend replaces the commit by keyboard",
    async () => {
      const f = fixture("amend-no-upstream", "live-commit-repo");
      writeFileSync(join(f.repo, "m.txt"), "3\n");
      const base = head(f);
      const { app, c } = await cdpStart(f, "live-commit");
      try {
        await found(app.pid, COMMIT_VIEW, ControlType.Button, invoke);
        await pageFocus(app.pid, c, "m.txt");
        keys(app.pid, "Space");
        await waitGit("the stage", () => staged(f, "m.txt"));
        await pageFocus(app.pid, c, MESSAGE);
        keys(app.pid, "text:T082 keyboard");
        await actUntil(app.pid, COMMIT, ControlType.Button, isEnabled, () => {});
        keys(app.pid, "Ctrl+Enter");
        await waitGit("the commit", () => head(f) !== base);
        const committed = head(f);
        expect({ parent: git(f, ["rev-parse", "HEAD^"]), subject: git(f, ["log", "-1", "--format=%s"]) }).toEqual({ parent: base, subject: "T082 keyboard" });
        // US11: Space checks Amend last commit. The amend statement names the replaced commit.
        // CommitTray.tsx shows this reason only after the status read of the commit.
        await found(app.pid, STAGED_EMPTY);
        await pageFocus(app.pid, c, AMEND);
        keys(app.pid, "Space");
        await found(app.pid, amendStatement(committed));
        await pageFocus(app.pid, c, MESSAGE);
        keys(app.pid, "Ctrl+A", "text:T082 amended");
        await actUntil(app.pid, COMMIT, ControlType.Button, isEnabled, () => {});
        keys(app.pid, "Ctrl+Enter");
        await waitGit("the amend", () => head(f) !== committed);
        expect({ parent: git(f, ["rev-parse", "HEAD^"]), subject: git(f, ["log", "-1", "--format=%s"]), tree: git(f, ["rev-parse", "HEAD^{tree}"]) }).toEqual({
          parent: base,
          subject: "T082 amended",
          tree: git(f, ["rev-parse", `${committed}^{tree}`]),
        });
      } finally {
        c.close();
        sockets.delete(c);
        await stop(app);
      }
    },
    caseTimeout(20) + 3 * GIT_WAIT_MS,
  );

  test.skipIf(liveReason !== null)(
    "SC-014 US4: Space on the shown file, then at once a click into the commit message and typing: only this file gets staged, the message holds the whole text, and the focus stays there",
    async () => {
      const f = fixture("amend-no-upstream", "live-space-click-repo");
      const files = ["f0.txt", "f1.txt", "f2.txt"];
      for (const file of files) writeFileSync(join(f.repo, file), "1\n");
      git(f, ["add", "--", ...files]);
      git(f, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.org", "commit", "-q", "--no-verify", "-m", "three files"]);
      for (const file of files) writeFileSync(join(f.repo, file), "2\n");
      const FOOTER = "(document.querySelector('[data-slot=status-region] footer')?.textContent ?? '')";
      // The outcome of the action and the count of the status read after it.
      const ended = (count: string) => `${FOOTER}.includes('File staged') && ${FOOTER}.includes(${js(count)}) && ${SETTLED}`;
      const { app, c } = await cdpStart(f, "live-space-click");
      try {
        await found(app.pid, COMMIT_VIEW, ControlType.Button, invoke);
        // The stage of f0.txt selects f1.txt and moves the focus to it.
        await pageFocus(app.pid, c, "f0.txt");
        keys(app.pid, "Space");
        // Workbench.tsx `shownComparison`: Stage file is available only while the current comparison of the selected file is shown.
        await until<boolean>(c, "the selected f1.txt with its comparison", `(() => { const a = document.activeElement; return a?.getAttribute('aria-label') === 'f1.txt' && a.getAttribute('aria-selected') === 'true' && [...document.querySelectorAll('[data-view="commit"] button')].some((b) => b.textContent.trim() === 'Stage file (Space)' && !b.disabled && b.getAttribute('aria-disabled') !== 'true') && ${ended("1 staged file.")}; })()`, (v) => v);
        const box = await found(app.pid, MESSAGE, ControlType.Edit, boundingRect);
        const text = "one two three";
        keys(app.pid, "Space");
        click(app.pid, box, "left");
        keys(app.pid, `text:${text}`);
        await until<boolean>(c, "the end of the stage of f1.txt", ended("2 staged files."), (v) => v);
        await c.evaluate("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))");
        const message = `document.querySelector('textarea[aria-label="${MESSAGE}"]')`;
        expect({ staged: git(f, ["diff", "--cached", "--name-only"]).trim().split("\n"), text: await c.evaluate<string>(`${message}.value`), focused: await c.evaluate<boolean>(`document.activeElement === ${message}`) }).toEqual({ staged: ["f0.txt", "f1.txt"], text, focused: true });
      } finally {
        c.close();
        sockets.delete(c);
        await stop(app);
      }
    },
    caseTimeout(20),
  );

  // Injected keys reach the page only while `document.hasFocus()` is true.
  // A Windows Sandbox probe (2026-12-22) found that UIA `SetFocus` can move the Win32 focus to the other WebView2 child window, and then the page has no focus. DOM.focus keeps the Win32 focus.
  async function pageFocus(pid: number, c: Cdp, name: string, role?: string): Promise<void> {
    // CDP `Accessibility.queryAXTree` finds the element by the accessible name that UIA also gives.
    type Node = { ignored: boolean; backendDOMNodeId?: number; properties?: { name: string; value: { value?: unknown } }[] };
    const { root } = (await c.send("DOM.getDocument", { depth: 0 })) as { root: { backendNodeId: number } };
    for (const end = performance.now() + MAX_WAIT_MS; ; await Bun.sleep(50)) {
      const { nodes } = (await c.send("Accessibility.queryAXTree", { backendNodeId: root.backendNodeId, accessibleName: name, ...(role === undefined ? {} : { role }) })) as { nodes: Node[] };
      const targets = nodes.filter((n) => !n.ignored && n.properties?.some((p) => p.name === "focusable" && p.value.value === true));
      if (targets.length > 1) throw new Error(`${targets.length} focusable elements have the name ${js(name)}`);
      if (targets.length === 1) {
        await c.send("DOM.focus", { backendNodeId: targets[0]!.backendDOMNodeId });
        break;
      }
      if (performance.now() >= end) throw new Error(`no focusable element has the name ${js(name)} after ${MAX_WAIT_MS} ms`);
    }
    try {
      await until<boolean>(c, "the page focus", "document.hasFocus()", (v) => v);
    } finally {
      // Without the foreground, the page has no focus. This error names the window owner.
      requireForeground(pid);
    }
    await waitFocus(pid, name, MAX_WAIT_MS);
  }

  interface Focused {
    label: string | null;
    section: string | null;
    moved: boolean;
  }
  // `window.__t149` holds the element that had focus before the last stroke. The label is the accessible name: `aria-label`, else the text.
  const FOCUSED = `(() => { const a = document.activeElement; return { label: a?.getAttribute('aria-label') ?? a?.textContent?.trim() ?? null, section: a?.closest('[data-section]')?.dataset.section ?? null, moved: a !== window.__t149 }; })()`;

  // Sends `stroke` until `done` holds for the focused element. Each stroke must move the DOM focus. `bound` caps the strokes.
  async function walk(pid: number, c: Cdp, stroke: string, bound: number, done: (f: Focused) => boolean): Promise<void> {
    if (done(await c.evaluate<Focused>(FOCUSED))) return;
    for (let i = 0; i < bound; i++) {
      await c.evaluate("window.__t149 = document.activeElement; true");
      keys(pid, stroke);
      const now = await until<Focused>(c, `the focus move after ${stroke}`, FOCUSED, (f) => f.moved);
      console.log(`FOCUS T149: ${stroke} -> ${js(now)}`);
      if (done(now)) return;
    }
    throw new Error(`${bound} strokes of ${stroke} did not reach the target`);
  }

  // The `navButton` labels and the HunkControls `label` in src/frontend/changes/HunkControls.tsx.
  const PREVIOUS_HUNK = "Previous hunk";
  const NEXT_HUNK = "Next hunk";
  const STAGE_SELECTED_HUNK = "Stage selected hunk";
  // The `disabled` or `aria-disabled` state of the comparison buttons with the label, in DOM order. HunkButton sets `focusableWhenDisabled`.
  const hunkButtons = (label: string) =>
    `[...document.querySelectorAll('[data-section=comparison] button')].filter((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === ${js(label)}).map((b) => b.disabled || b.getAttribute('aria-disabled') === 'true')`;

  test.skipIf(liveReason !== null)(
    "T149: injected keys stage one hunk of F02, and --snapshot shows only that hunk in the index and no working-file change",
    async () => {
      const built = buildF02(GIT!, "t149-f02", "base");
      const repo = join(built.root, "repo");
      const top = fixtureGit(GIT!, repo, ["rev-parse", "--show-toplevel"]).trimEnd();
      // tests/git/fixtures.ts `buildF02`: 40 lines, each change is its own hunk. The index holds the `staged` lines, the working file all lines.
      const { staged: inIndex, unstaged } = (built.facts.notes.hunks as Record<string, { staged: number[]; unstaged: number[] }>)["multi.txt"]!;
      // HunkControls.tsx `stepTarget`: from no selection, Next hunk selects the first hunk of the Unstaged diff.
      const changed = [...inIndex, unstaged[0]!];
      const text = Array.from({ length: 40 }, (_, i) => (changed.includes(i + 1) ? `line ${i + 1} changed\n` : `line ${i + 1}\n`)).join("");
      const expected = fixtureGit(GIT!, repo, ["hash-object", "--no-filters", "--stdin"], text).trimEnd();
      const before = snapshot(repo);
      expect(before.entries.find((e) => e.path === "multi.txt")?.oid).not.toBe(expected);
      const { app, c } = await cdpStart({ repo, top }, "t149");
      try {
        await found(app.pid, COMMIT_VIEW, ControlType.Button, invoke);
        await pageFocus(app.pid, c, COMMIT_VIEW, "button");
        // Keys only from here. The Unstaged list holds one row, multi.txt. F6 gives it the focus, and Enter selects it.
        const stops = sectionOrder("commit").length;
        await walk(app.pid, c, "F6", stops, (f) => f.section === "workingChanges" && f.label === "multi.txt");
        keys(app.pid, "Enter");
        // keys-cdp.test.ts T124: the first diff of a session remounts the comparison view, and the focus can go to BODY. So the row state comes from the DOM.
        const row = `[...document.querySelectorAll('[data-file-tree=changes] [role=treeitem]')].filter((e) => e.getAttribute('aria-label') === 'multi.txt').map((e) => e.getAttribute('aria-selected') === 'true')`;
        await until<boolean[]>(c, "the selection of the Unstaged multi.txt row", row, (v) => v.length === 1 && v[0] === true);
        await until<boolean[]>(c, "the hunk controls", hunkButtons(NEXT_HUNK), (v) => v.length === 1 && v[0] === false);
        await walk(app.pid, c, "F6", stops, (f) => f.section === "comparison");
        // The Tab stops of a section, the bound of the walk. A `focusableWhenDisabled` control has `aria-disabled` and stays a Tab stop, so this list holds it.
        // `TABBABLE` in src/frontend/app/Workbench.tsx, the F6 focus target, leaves it out.
        const TABBABLE = 'input:not([disabled]), button:not([disabled]), textarea, [tabindex="0"]:not([disabled]), [role="option"][tabindex="0"]';
        const stopsIn = (section: string) => c.evaluate<number>(`document.querySelectorAll(${js(TABBABLE.split(", ").map((s) => `[data-section=${section}] ${s}`).join(", "))}).length`);
        await walk(app.pid, c, "Tab", await stopsIn("comparison"), (f) => f.section === "comparison" && f.label === NEXT_HUNK);
        await waitFocus(app.pid, NEXT_HUNK, MAX_WAIT_MS);
        keys(app.pid, "Enter");
        // Previous hunk is unavailable only at the first hunk.
        await until<boolean[]>(c, "the selection of the first hunk", `[${hunkButtons(PREVIOUS_HUNK)}, ${hunkButtons(STAGE_SELECTED_HUNK)}].flat()`, (v) => v.length === 2 && v[0] === true && v[1] === false);
        await walk(app.pid, c, "Tab", await stopsIn("comparison"), (f) => f.section === "comparison" && f.label === STAGE_SELECTED_HUNK);
        await waitFocus(app.pid, STAGE_SELECTED_HUNK, MAX_WAIT_MS);
        keys(app.pid, "Enter");
        await waitGit("the hunk stage", () => fixtureGit(GIT!, repo, ["ls-files", "-s", "-z", "--", "multi.txt"]).startsWith(`100644 ${expected} 0\t`));
        // The line 36 hunk stays unstaged. ChangesPane.tsx `TreeList` sets `data-file-tree` to the list name. The workingChanges section also holds the Staged list.
        const rows = `['staged', 'changes'].map((l) => document.querySelectorAll('[data-file-tree=' + l + '] [role=treeitem][aria-label="multi.txt"]').length)`;
        await until<number[]>(c, "multi.txt in Staged and in Unstaged", rows, (v) => v[0] === 1 && v[1] === 1);
      } finally {
        c.close();
        sockets.delete(c);
        await stop(app);
      }
      const after = snapshot(repo);
      const pick = (s: Snapshot) => ({ entries: s.entries, files: s.files, refs: s.refs, headTarget: s.headTarget, history: s.history });
      expect(pick(after)).toEqual({ ...pick(before), entries: before.entries.map((e) => (e.path === "multi.txt" ? { ...e, oid: expected } : e)) });
    },
    caseTimeout(50) + GIT_WAIT_MS + 2 * SNAPSHOT_MS,
  );
});
