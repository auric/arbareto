// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T060: the feature 005 checks in the installed package (plan.md P9, WP8). Quickstart.md Q11, Q12, Q31, and "Manual checks in the packaged build".
// Spec FR-018, FR-024, FR-028, FR-051, FR-067, SC-003, SC-007, SC-010. `Local: package`.
// T111: the submodule preview of plan.md D19 in Changes and in History. Spec FR-067, FR-076, SC-010, SC-012.
// T120: the submodule staging of plan.md D20 in Changes. Spec FR-077 to FR-082, SC-010, SC-013.
// 012 T088: the constrained History Dock height while the Changes tab is open. Spec FR-005, 005 plan.md D3 "Layout".
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the pointer.
// CDP keys go through `Input.dispatchKeyEvent`, as tests/windows/keys-cdp.test.ts does (T124). They do not replace one live-input check of the native key path.
// Dark and Light are the System theme under the CDP `prefers-color-scheme` emulation. Forced colors is the CDP `forced-colors` emulation, not a Windows contrast theme.
// A case that moves a Recycle Bin item purges it through the `recycledPath` of the `runWorkbench` reply. A hook on the page invoke records that reply.

import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { printOrigin } from "../origin";
import { buildFiles, buildSubmodules, faGit, write } from "../git/file-actions-fixtures";
import { fixtureDir, FIXTURE_ROOT, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { workingFileDigests } from "../git/git-oracle";
import { buildHistory } from "../git/history-diff-fixtures";
import { processEntries, readIdentity } from "../git/win32";
import { Marker } from "../../src/contracts/channel";
import { clampPanes, headerRows, historyFit, layoutFloor, metrics, NATIVE_MINIMUM, type Density, type Size } from "../../src/frontend/layout/profiles";
import { connectPage, freePort, holdIpc, INSIDE_WINDOW, keyEvents, MOD, showReferences, watchIpc, type Cdp } from "./cdp";
import { copyMr, ensureMr } from "./commit-menu-fixture";
import { decodePng, formatMeasurement, measure, THRESHOLD } from "./contrast";
import { appEnv, COMMIT_VIEW, explorerReveal, explorerWindows, findInstalledApp, HOOK_LIMIT_MS, PROBE_TIMEOUT_MS, selectGit, shellOwnerSkip, startInstalledApp, WAIT_MS, waitExit, type OwnedProcess } from "./installed-app";
import { appCopy } from "./stash-app";
import { close, ControlType, expand, find, invoke, isEnabled, MAX_CALL_MS, MAX_WAIT_MS, setValue, UiaError, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts", "./contrast.ts", "../git/file-actions-fixtures.ts", "../git/history-diff-fixtures.ts", "./commit-menu-fixture.ts", "../../src/frontend/layout/profiles.ts"]) printOrigin(helper, import.meta.dir);

const TASK = "T060";
// One wait of a UIA step can pass its bound by one call.
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const caseTimeout = (steps: number) => steps * STEP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS;
// A view change, a status read, and a service round trip after a key stay far below it.
const KEY_WAIT_MS = 10_000;
// A Recycle Bin batch or a Git read after an action.
const ACTION_WAIT_MS = 30_000;
// SC-007 compares the medians of this many opens of each kind (user decision 2026-11-11). Keep it odd, because `median` takes the middle element.
const OPEN_RUNS = 7;
// Spec SC-007: the parent safety checks before the registration may add at most this time to Open submodule and Open parent repository.
const OPEN_ALLOWANCE_MS = 150;
// Spec SC-012: a submodule preview shows within this time after the selection (warm package, median of 10 after one warm-up run).
const SUBMODULE_PREVIEW_MS = 400;
const PREVIEW_RUNS = 10;
// Ctrl+R (src/frontend/keyboard/shortcuts.ts `openSwitcher`). The `cdp.ts` key table has no R key.
const RECENT_KEYS = [
  { type: "rawKeyDown", key: "Control", code: "ControlLeft", windowsVirtualKeyCode: 0x11, modifiers: MOD.Ctrl },
  { type: "rawKeyDown", key: "r", code: "KeyR", windowsVirtualKeyCode: 0x52, modifiers: MOD.Ctrl },
  { type: "keyUp", key: "r", code: "KeyR", windowsVirtualKeyCode: 0x52, modifiers: MOD.Ctrl },
  { type: "keyUp", key: "Control", code: "ControlLeft", windowsVirtualKeyCode: 0x11, modifiers: 0 },
];
// One typed Space press, as in tests/windows/workbench-packaged.test.ts. The `cdp.ts` key table has no Space key.
const SPACE_KEYS = [
  { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 0x20, modifiers: 0, text: " ", unmodifiedText: " " },
  { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 0x20, modifiers: 0 },
];

// The `cdp.ts` key table has no Page Down key.
const PAGE_DOWN_KEYS = ["rawKeyDown", "keyUp"].map((type) => ({ type, key: "PageDown", code: "PageDown", windowsVirtualKeyCode: 0x22, modifiers: 0 }));

// ---- App texts (the source of each value is named) ----

// `OPEN_FOLDER` in src/frontend/app/RepositorySwitcher.tsx.
const OPEN_FOLDER = "Open folder… (Ctrl+O)";
// src/frontend/changes/ChangesPane.tsx `menuGroups` and src/frontend/changes/file-actions.ts `IGNORE_LABEL`.
const SHOW_IN_EXPLORER = "Show in Explorer";
const DELETE_ITEM = "Delete…";
const DELETE_PERMANENTLY_ITEM = "Delete permanently…";
const ADD_TO_GITIGNORE = "Add to .gitignore…";
// src/frontend/changes/DeleteConfirm.tsx.
const recycleTitle = (n: number) => `Move ${n} files to the Recycle Bin?`;
const RECYCLE_BUTTON = "Move to Recycle Bin";
// src/frontend/changes/file-actions.ts `DELETE_REASON` and the `STALE_REVIEW` text of a delete.
const NESTED_TEXT = "This folder holds another Git repository.";
const CHANGED_TEXT = "The files changed after the review. Arbareto deleted nothing.";
// src/frontend/changes/file-actions.ts `reveal`.
const absentText = (path: string) => `${path} does not exist. Select Refresh (F5).`;
// src/frontend/state/workbench.ts: the discard modal of the ignore editor (D15 "Ignore editor texts").
const DISCARD_TITLE = "Discard changes to .gitignore?";
const DISCARD = "Discard";
// src/frontend/changes/ChangesPane.tsx `ROW_LABEL` with the row name, the `FilesButton` label, and src/frontend/changes/FileControls.tsx `LABEL` in the stage bar.
const rowStage = (name: string) => `Stage file ${name}`;
const rowUnstage = (name: string) => `Unstage file ${name}`;
const STAGE_ALL = "Stage all changes";
const STAGE_FILE_BAR = "Stage file (Space)";

// quickstart.md "Manual checks in the packaged build". The tester confirms each line in the package.
const MANUAL = [
  "History: the three regions with splitters, the parent picker of a merge commit, the two tabs in the constrained window profile",
  "Blame: the gutter, the age shades, the legend, the marks, and Alt+Left; no browser back navigation",
  "Commit view: the Delete from disk group, Del and Shift+Del only in the Changes list, the confirmation with Cancel focused first",
  "the Windows permanent-delete warning on a volume without a Recycle Bin, owned by the Arbareto window",
  "the ignore editor: line numbers, the selected new line, Updating preview…, the discard modal, and Ctrl+S",
  "the parent button after Open submodule, its tooltip with the full path, and one click back",
  "the branch card on hover and on focus, and Escape",
  "forced colors (Aquatic) and Light for the row menu, the card, and the blame view",
];

// ---- CDP keys ----

// `cdp.ts` `keyEvents` with `typed`: Enter goes as `keyDown` with its text, so Chromium also fires the activation of a focused button.
async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  for (const params of keyEvents(name, modifiers, { typed: true })) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: ${name} mods=${modifiers}`);
}

const js = (value: unknown) => JSON.stringify(value);
// Polls a page expression until `done` holds, or fails at the bound with the last value.
async function until<T>(c: Cdp, what: string, expression: string, done: (value: T) => boolean, ms = KEY_WAIT_MS): Promise<T> {
  const value = await c.poll<T>(expression, done, ms);
  if (!done(value)) throw new Error(`${what} did not happen within ${ms} ms: ${js(value)}`);
  return value;
}
// The page waits for the end of every running animation, then for one frame. A closed Base UI popup stays in the DOM until its exit animation ends.
const settle = (c: Cdp) => c.evaluate(`Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))).then(() => new Promise((done) => requestAnimationFrame(() => done(true))))`);

// Feature 014 spec FR-022: the selected tab of the CommitChanges.tsx `FileTabs` strip holds the Changed files heading.
const CHANGED_HEADING = `document.querySelector('[data-section=changedFiles] [role=tab][aria-selected=true]')?.textContent ?? null`;
const ACTIVE = `(() => { const a = document.activeElement; return { tag: a?.tagName ?? null, role: a?.getAttribute('role') ?? null, label: a?.getAttribute('aria-label') ?? null, text: a?.textContent?.trim().slice(0, 80) ?? null, section: a?.closest('[data-section]')?.dataset.section ?? null }; })()`;
type Active = { tag: string | null; role: string | null; label: string | null; text: string | null; section: string | null };

// The rows of the Commit view Changes tree (src/frontend/changes/ChangesPane.tsx `Row`): a file row has its path as its name, a folder row `<path>, <count>`.
const changesRow = (name: string) => `[...document.querySelectorAll('[data-file-tree=changes] [role=treeitem]')].find((e) => e.getAttribute('aria-label') === ${js(name)} || e.getAttribute('aria-label')?.startsWith(${js(`${name}, `)}))`;
const menuItem = (label: string) => `[...document.querySelectorAll('[role=menu] [role=menuitem]')].find((e) => e.querySelector('[data-slot=menu-label]')?.textContent === ${js(label)})`;
const dialogWith = (text: string) => `[...document.querySelectorAll('[role=dialog],[role=alertdialog]')].find((d) => d.textContent.includes(${js(text)}) && !d.hasAttribute('data-closed') && !d.hasAttribute('data-ending-style'))`;

async function focusOn(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} shows`, `!!(${expression})`, (v) => v);
  await c.evaluate(`(${expression}).focus(); true`);
  await until<boolean>(c, `${what} has focus`, `document.activeElement === (${expression})`, (v) => v);
}

// Opens the Untracked section, then each closed folder row on the way to `path`, by keyboard. A folder with one folder child
// joins it into one row, as "deep/nested/inner" (src/frontend/changes/file-tree.ts `treeRows`), so the rows come from the page.
const CLOSED_FOLDERS = `[...document.querySelectorAll('[data-file-tree=changes] [role=treeitem][aria-expanded=false]:not([data-section-row])')].map((e) => e.getAttribute('aria-label').replace(/, [\\d,]+$/, ''))`;
async function revealRow(c: Cdp, path: string): Promise<void> {
  const section = `document.querySelector('[data-file-tree=changes] [data-section-row=untracked]')`;
  await focusOn(c, section, "the Untracked section");
  if ((await c.evaluate<string | null>(`${section}.getAttribute('aria-expanded')`)) !== "true") {
    await press(c, "ArrowRight");
    await until<string | null>(c, "the open Untracked section", `${section}.getAttribute('aria-expanded')`, (v) => v === "true");
  }
  for (let i = 0; i < 8 && !(await c.evaluate<boolean>(`!!(${changesRow(path)})`)); i++) {
    const folder = (await c.evaluate<string[]>(CLOSED_FOLDERS)).filter((p) => path.startsWith(`${p}/`)).sort((a, b) => b.length - a.length)[0];
    if (folder === undefined) throw new Error(`no row and no closed folder row above ${path}`);
    await focusOn(c, changesRow(folder), `the folder row ${folder}`);
    await press(c, "ArrowRight");
    await until<string | null>(c, "the open folder", `(${changesRow(folder)}).getAttribute('aria-expanded')`, (v) => v === "true");
  }
  await until<boolean>(c, `the row ${path}`, `!!(${changesRow(path)})`, (v) => v);
}

// Shift+F10 on the focused row opens its menu with the focus on the first item (spec FR-014). Arrow keys then reach `label`.
async function menuAction(c: Cdp, row: string, label: string): Promise<void> {
  await focusOn(c, row, "the row");
  await press(c, "F10", MOD.Shift);
  await until<boolean>(c, `the menu item ${label}`, `!!(${menuItem(label)})`, (v) => v);
  for (let i = 0; i < 12 && !(await c.evaluate<boolean>(`document.activeElement === (${menuItem(label)})`)); i++) await press(c, "ArrowDown");
  await until<boolean>(c, `the focus on ${label}`, `document.activeElement === (${menuItem(label)})`, (v) => v);
  await press(c, "Enter");
}

// ---- Accessibility, focus, and contrast through CDP (SC-010) ----

// The Chromium accessibility tree gives each computed name. A control of these roles without a name breaks SC-010.
const NAMED_ROLES = ["button", "menuitem", "textbox", "treeitem", "checkbox", "radio", "tab"];
async function unnamed(c: Cdp, root: string): Promise<string[]> {
  await c.send("Accessibility.enable");
  const handle = (await c.send("Runtime.evaluate", { expression: root, returnByValue: false })) as { result: { objectId?: string } };
  const objectId = handle.result.objectId;
  if (objectId === undefined) throw new Error(`no element for ${root}`);
  const missing: string[] = [];
  for (const role of NAMED_ROLES) {
    const { nodes } = (await c.send("Accessibility.queryAXTree", { objectId, role })) as { nodes: { role?: { value?: string }; name?: { value?: string }; ignored?: boolean }[] };
    for (const node of nodes) if (!node.ignored && (node.name?.value ?? "").trim() === "") missing.push(role);
  }
  return missing;
}

// Visible focus: the focused control draws an outline or a box shadow.
const FOCUS_STYLE = `(() => { const s = getComputedStyle(document.activeElement); return { outline: s.outlineStyle, width: s.outlineWidth, shadow: s.boxShadow }; })()`;
const focusVisible = (s: { outline: string; width: string; shadow: string }) => (s.outline !== "none" && Number.parseFloat(s.width) > 0) || s.shadow !== "none";

type Scheme = "dark" | "light" | "forced";
async function emulate(c: Cdp, scheme: Scheme): Promise<void> {
  const features = scheme === "forced" ? [{ name: "forced-colors", value: "active" }] : [{ name: "prefers-color-scheme", value: scheme }, { name: "forced-colors", value: "none" }];
  await c.send("Emulation.setEmulatedMedia", { features });
  await settle(c);
}

// The contrast of the text in each element, measured in a CDP screenshot of the page at device pixels (T179 `measure`).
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

// ---- The Recycle Bin reply and purge ----

type DeleteReply = { state: string; result?: { action: string; entries: { entryId: string; outcome: string; recycledPath?: string }[] } };

// Data-model §5: the test removes each item that it moved, and its `$I` partner beside the `$R` item, below `<drive>\$Recycle.Bin\<SID>\`.
function purge(recycled: string): { inBin: boolean; partner: boolean } {
  const parts = recycled.split("\\");
  if (parts.length !== 4 || parts[1]!.toLowerCase() !== "$recycle.bin" || !basename(recycled).startsWith("$R")) throw new Error(`not a Recycle Bin item: ${recycled}`);
  const inBin = existsSync(recycled);
  rmSync(recycled, { recursive: true, force: true });
  const partner = join(dirname(recycled), `$I${basename(recycled).slice(2)}`);
  const hadPartner = existsSync(partner);
  rmSync(partner, { force: true });
  console.log(`PURGE ${TASK}: item=${inBin} partner=${hadPartner}`);
  return { inBin, partner: hadPartner };
}

describe.skipIf(process.platform !== "win32")("T060 packaged inspection and file actions", () => {
  // Bun 1.5.0 runs `afterAll` hooks in declaration order. This hook must come before the fixture root removal.
  const owned = new Set<OwnedProcess>();
  const sockets = new Set<Cdp>();
  afterAll(() => {
    for (const c of sockets) c.close();
    for (const app of owned) app.stop();
    close();
  }, HOOK_LIMIT_MS);
  useFixtureRoot();

  const discovery = findInstalledApp();
  const installed = "app" in discovery ? discovery.app : null;
  const others = installed === null ? [] : processEntries().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
  const reason =
    installed === null ? (discovery as { skip: string }).skip : GIT === null ? "Git executable absent" : others.length > 0 ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}` : null;
  if (reason !== null) console.log(`SKIP installed app: ${reason}`);
  // The cases of 001 T442, 012 T096, and 025 start only the app-folder copy, never the installed app.
  // `appCopy` throws when ARBARETO_APP_DIR names the installed folder.
  if (reason === null && process.env.ARBARETO_APP_DIR) appCopy(installed!);
  const copyReason = reason ?? (process.env.ARBARETO_APP_DIR ? null : "missing capability app-folder: set ARBARETO_APP_DIR to the copied app folder");
  if (copyReason !== null) console.log(`SKIP app copy: ${copyReason}`);
  for (const line of MANUAL) console.log(`MANUAL ${TASK}: ${line}`);

  const git = (repo: string, args: string[]) => faGit(GIT!, repo, args).toString("utf8");
  const top = (repo: string) => git(repo, ["rev-parse", "--show-toplevel"]).trim();
  // `RepositorySwitcher.tsx`: the trigger label is the folder name and the Git worktree root.
  const switcher = `document.querySelector('button[aria-keyshortcuts="Control+R"]')?.getAttribute('aria-label') ?? null`;
  const switcherLabel = (root: string) => `${basename(root)}, ${root}`;

  async function use<T>(element: Promise<Element>, body: (element: Element) => T): Promise<T> {
    const found = await element;
    try {
      return body(found);
    } finally {
      found.release();
    }
  }
  const uia = <T>(pid: number, name: string, type: number | undefined, body: (element: Element) => T) => use(find(pid, name, MAX_WAIT_MS, type), body);

  // One app session on `repo`: Select Git, then the folder picker. The page then gets a CDP connection. `prepare` writes into the new profile root before the start.
  async function session(label: string, repo: string, prepare?: (profile: string) => void): Promise<{ app: OwnedProcess; c: Cdp }> {
    if (repo === "" || !isAbsolute(repo) || relative(FIXTURE_ROOT, repo).startsWith("..")) throw new Error(`the repository is outside the fixture root: ${JSON.stringify(repo)}`);
    const env = appEnv(fixtureDir(`${label}-app`), false);
    const port = freePort();
    env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    prepare?.(env.set.ARBARETO_PROFILE_ROOT);
    const app = startInstalledApp(installed!, env);
    owned.add(app);
    console.log(`STARTED ${TASK}: ${app.pid} ${label} port=${port} profile=${env.set.ARBARETO_PROFILE_ROOT}`);
    // A new profile holds no Git selection, so the boot view offers Select Git (uia.test.ts T241).
    await selectGit(app.pid);
    await uia(app.pid, "Use this Git", undefined, invoke);
    await uia(app.pid, OPEN_FOLDER, undefined, invoke);
    // The Windows folder picker: the Edit has the Name of its label, and its dialog window has the Name of the OK button.
    await uia(app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, repo));
    await uia(app.pid, "Select Folder", ControlType.Button, invoke);
    const c = await connectPage(port, MAX_WAIT_MS);
    sockets.add(c);
    await showReferences(c, MAX_WAIT_MS);
    await uia(app.pid, "References", ControlType.Tree, () => {});
    await until<string | null>(c, "the open repository", switcher, (v) => v === switcherLabel(top(repo)), ACTION_WAIT_MS);
    return { app, c };
  }

  async function end(s: { app: OwnedProcess; c: Cdp }): Promise<void> {
    s.c.close();
    sockets.delete(s.c);
    s.app.stop();
    owned.delete(s.app);
    expect(await waitExit(s.app)).not.toBeNull();
  }

  // The constrained profile shows Commit and Changes as tabs (001 plan.md "Constrained sizes"), and a hidden Changes tab is no F6 stop. The arrow key moves the tab focus, and Enter selects.
  // The History list has the focus before the call, and F6 goes from it to the commit details.
  const CHANGES_OPEN = "document.querySelector('[data-section=changedFiles]')?.closest('[hidden]') === null";
  async function openChanges(c: Cdp): Promise<void> {
    if ((await until<string | null>(c, "the layout profile", "document.querySelector('[data-profile]')?.dataset.profile ?? null", (v) => v !== null)) !== "constrained") return;
    const tab = (name: string) => `[...document.querySelectorAll('[data-section=commitDetails] [role=tab]')].find((e) => e.textContent.trim() === ${js(name)})`;
    if (await c.evaluate<boolean>(CHANGES_OPEN)) return;
    await press(c, "F6");
    await until<boolean>(c, "the focus on the Commit tab after F6", `document.activeElement === (${tab("Commit")})`, (v) => v);
    await press(c, "ArrowRight");
    await until<boolean>(c, "the focus on the Changes tab", `document.activeElement === (${tab("Changes")})`, (v) => v);
    await press(c, "Enter");
    await until<boolean>(c, "the open Changes tab", CHANGES_OPEN, (v) => v);
  }

  const toCommitView = (pid: number) => uia(pid, COMMIT_VIEW, ControlType.Button, invoke);

  const shellSkip = reason === null ? shellOwnerSkip() : null;
  if (shellSkip !== null) console.log(`SKIP ${TASK} Q11: ${shellSkip} (unverified)`);
  test.skipIf(reason !== null || shellSkip !== null)(
    "Q11, FR-018, FR-019: Show in Explorer on a nested folder, a non-ASCII folder, and a folder link opens the parent with the item selected; a folder deleted after the status read gives the absent text and no window",
    async () => {
      const f = buildFiles(GIT!, "t060-reveal");
      for (const path of ["deep/nested/inner/f.txt", "é dir/f.txt", "gone/f.txt"]) {
        mkdirSync(join(f.repo, dirname(path)), { recursive: true });
        writeFileSync(join(f.repo, path), `${path}\n`);
      }
      // A junction needs no privilege, so it is the folder link of every host.
      symlinkSync(String(f.notes.outside), join(f.repo, "linkdir"), "junction");
      const s = await session("reveal", f.repo);
      try {
        const ipc = await watchIpc(s.c);
        await toCommitView(s.app.pid);
        const cases: [rowPath: string, parent: string, selected: string][] = [
          ["deep/nested/inner", join(f.repo, "deep", "nested"), join(f.repo, "deep", "nested", "inner")],
          ["é dir", f.repo, join(f.repo, "é dir")],
          ["linkdir", f.repo, join(f.repo, "linkdir")],
        ];
        for (const [rowPath, parent, selected] of cases) {
          await revealRow(s.c, rowPath);
          const before = explorerWindows();
          await menuAction(s.c, changesRow(rowPath), SHOW_IN_EXPLORER);
          const state = explorerReveal(parent, before);
          if (state.preexisting) console.log(`NOTE ${TASK}: the reveal opened a tab in an existing Explorer window. The test leaves that window open.`);
          // Windows paths ignore case.
          expect({ rowPath, window: state.found, selected: state.selected.map((p) => p.toLowerCase()) }).toEqual({ rowPath, window: true, selected: [selected.toLowerCase()] });
        }
        // The folder goes after the status read, so the reveal finds no entry (contract Δ6 `reveal` reply `absent`).
        await revealRow(s.c, "gone");
        // A status read after the removal drops the row and its open menu (ChangesPane.tsx). The hold keeps each read of the status open.
        // A held poll read proves that no other read runs: `tick` in src/frontend/state/requests.ts sends only when no read is pending.
        const before = explorerWindows();
        const hold = await holdIpc(s.c, ipc, "read_workspace", KEY_WAIT_MS);
        try {
          rmSync(join(f.repo, "gone"), { recursive: true });
          await menuAction(s.c, changesRow("gone"), SHOW_IN_EXPLORER);
          await until<boolean>(s.c, "the absent text", `document.body.innerText.includes(${js(absentText("gone"))})`, (v) => v, ACTION_WAIT_MS);
        } finally {
          await hold.release();
        }
        expect(explorerReveal(f.repo, before).found).toBe(false);
      } finally {
        await end(s);
      }
    },
    caseTimeout(40) + 8 * PROBE_TIMEOUT_MS,
  );

  test.skipIf(reason !== null)(
    "Q12, SC-003, US2 by keyboard: three marked untracked files go to the Recycle Bin after the confirmation with Cancel focused first; each item is in the Recycle Bin, then purged through recycledPath; the index and every other byte stay",
    async () => {
      const f = buildFiles(GIT!, "t060-recycle");
      const files = ["u1.txt", "u2.txt", "u3.txt"];
      const before = workingFileDigests(f.repo);
      const index = readFileSync(join(f.repo, ".git", "index"));
      const s = await session("recycle", f.repo);
      const recycled: string[] = [];
      try {
        // `window.__TAURI_INTERNALS__.invoke` is read-only and non-configurable, so the reply comes from the CDP `Network` record of the call.
        const ipc = await watchIpc(s.c);
        await toCommitView(s.app.pid);
        await revealRow(s.c, "u1.txt");
        await focusOn(s.c, changesRow("u1.txt"), "u1.txt");
        await press(s.c, "Enter");
        await press(s.c, "ArrowDown", MOD.Shift);
        await press(s.c, "ArrowDown", MOD.Shift);
        const marked = `[...document.querySelectorAll('[data-file-tree=changes] [role=treeitem][aria-selected=true]')].map((e) => e.getAttribute('aria-label'))`;
        expect(await until<string[]>(s.c, "three marked rows", marked, (v) => v.length === 3)).toEqual(files);
        await press(s.c, "Delete");
        await until<boolean>(s.c, "the Delete confirmation", `!!(${dialogWith(recycleTitle(3))})`, (v) => v, ACTION_WAIT_MS);
        expect((await until<Active>(s.c, "the first focus on Cancel", ACTIVE, (a) => a.text === "Cancel")).text).toBe("Cancel");
        expect(await unnamed(s.c, dialogWith(recycleTitle(3)))).toEqual([]);
        expect(focusVisible(await s.c.evaluate(FOCUS_STYLE))).toBe(true);
        await press(s.c, "Tab");
        expect((await until<Active>(s.c, "the focus on the danger button", ACTIVE, (a) => a.text === RECYCLE_BUTTON)).text).toBe(RECYCLE_BUTTON);
        expect(focusVisible(await s.c.evaluate(FOCUS_STYLE))).toBe(true);
        await press(s.c, "Enter");
        const reply = await ipc.body<DeleteReply>((await ipc.wait("run_workbench", 1, ACTION_WAIT_MS))[0]!);
        for (const e of reply.result?.entries ?? []) if (e.recycledPath !== undefined) recycled.push(e.recycledPath);
        console.log(`DELETE_REPLY ${TASK}: state=${reply.state} outcomes=${js(reply.result?.entries.map((e) => e.outcome))}`);
        expect({ state: reply.state, outcomes: reply.result?.entries.map((e) => e.outcome), paths: recycled.length }).toEqual({ state: "succeeded", outcomes: ["recycled", "recycled", "recycled"], paths: 3 });
        expect(files.map((p) => existsSync(join(f.repo, p)))).toEqual([false, false, false]);
        expect(recycled.map((p) => purge(p).inBin)).toEqual([true, true, true]);
        recycled.length = 0;
        expect(readFileSync(join(f.repo, ".git", "index")).equals(index)).toBe(true);
        expect(workingFileDigests(f.repo)).toEqual(Object.fromEntries(Object.entries(before).filter(([p]) => !files.includes(p))));
      } finally {
        for (const p of recycled) purge(p);
        await end(s);
      }
    },
    caseTimeout(30),
  );

  test.skipIf(reason !== null)(
    "T027, FR-021, FR-026, SC-003: Delete permanently through the native shell refuses a folder with a nested repository, changes nothing on Cancel, deletes only the selected file, and keeps a file that changed after the review",
    async () => {
      const f = buildFiles(GIT!, "t027-permanent");
      mkdirSync(join(f.repo, "holder"));
      writeFileSync(join(f.repo, "holder", "note.txt"), "note\n");
      cpSync(join(f.repo, "nested"), join(f.repo, "holder", "inner"), { recursive: true });
      const before = workingFileDigests(f.repo);
      const index = readFileSync(join(f.repo, ".git", "index"));
      const s = await session("permanent", f.repo);
      try {
        const ipc = await watchIpc(s.c);
        const dialog = dialogWith("Delete 1 file permanently?");
        const openOn = async (path: string) => {
          await revealRow(s.c, path);
          await focusOn(s.c, changesRow(path), path);
          await press(s.c, "Delete", MOD.Shift);
          await until<boolean>(s.c, `the confirmation for ${path}`, `!!(${dialog})`, (v) => v, ACTION_WAIT_MS);
          await until<Active>(s.c, "the first focus on Cancel", ACTIVE, (a) => a.text === "Cancel");
        };
        const confirm = async (n: number) => {
          await press(s.c, "Tab");
          await until<Active>(s.c, "the focus on the danger button", ACTIVE, (a) => a.text === "Delete permanently");
          await press(s.c, "Enter");
          const reply = await ipc.body<DeleteReply & { code?: string }>((await ipc.wait("run_workbench", n, ACTION_WAIT_MS))[n - 1]!);
          console.log(`DELETE_REPLY ${TASK}: state=${reply.state} code=${reply.code ?? "-"} outcomes=${js(reply.result?.entries?.map((e) => e.outcome) ?? null)}`);
          return reply;
        };
        await toCommitView(s.app.pid);

        await revealRow(s.c, "holder/note.txt");
        await focusOn(s.c, changesRow("holder"), "the folder row holder");
        await press(s.c, "Delete", MOD.Shift);
        await until<boolean>(s.c, "the nested repository text", `document.body.innerText.includes(${js(NESTED_TEXT)})`, (v) => v, ACTION_WAIT_MS);
        expect(await s.c.evaluate<number>("document.querySelectorAll('[role=dialog],[role=alertdialog]').length")).toBe(0);

        await openOn("u1.txt");
        await press(s.c, "Enter");
        await until<boolean>(s.c, "the closed confirmation", `!(${dialog})`, (v) => v);
        expect(ipc.finished("run_workbench").length).toBe(0);
        expect(workingFileDigests(f.repo)).toEqual(before);

        await openOn("u1.txt");
        const done = await confirm(1);
        expect({ state: done.state, outcomes: done.result?.entries.map((e) => e.outcome) }).toEqual({ state: "succeeded", outcomes: ["deleted"] });
        expect(existsSync(join(f.repo, "u1.txt"))).toBe(false);
        await until<boolean>(s.c, "the row u1.txt is gone", `!(${changesRow("u1.txt")})`, (v) => v, ACTION_WAIT_MS);

        await openOn("u2.txt");
        writeFileSync(join(f.repo, "u2.txt"), "changed after the review\n");
        const stale = await confirm(2);
        expect({ state: stale.state, code: stale.code }).toEqual({ state: "failed", code: "STALE_REVIEW" });
        await until<boolean>(s.c, "the changed-file text", `document.body.innerText.includes(${js(CHANGED_TEXT)})`, (v) => v, ACTION_WAIT_MS);
        expect(readFileSync(join(f.repo, "u2.txt"), "utf8")).toBe("changed after the review\n");

        const others = (files: Record<string, unknown>) => Object.fromEntries(Object.entries(files).filter(([p]) => p !== "u1.txt" && p !== "u2.txt"));
        expect(others(workingFileDigests(f.repo))).toEqual(others(before));
        expect(readFileSync(join(f.repo, ".git", "index")).equals(index)).toBe(true);
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  // Spec FR-028, research.md R16 N2: the warning needs a volume without a Recycle Bin. No probe creates and mounts one without elevation.
  console.log(`SKIP ${TASK} FR-028 N2: missing capability volume-without-recycle-bin (unverified)`);
  test.skip("FR-028, N2: the Windows permanent-delete warning on a volume without a Recycle Bin is owned by the Arbareto window (SKIP: volume-without-recycle-bin)", () => {});

  test.skipIf(reason !== null)(
    "US1 by keyboard: a commit, Changed files, the next file, and its diff; Blame opens with the focus on Back; Alt+Left runs no back navigation; Escape returns to the History list",
    async () => {
      const b = buildHistory(GIT!, "t060-history");
      const s = await session("history", b.repo);
      try {
        const list = `document.querySelector('[data-history-list]')`;
        const activeRow = `document.getElementById(${list}.getAttribute('aria-activedescendant'))?.dataset.rowId ?? null`;
        await focusOn(s.c, list, "the History list");
        await press(s.c, "Home");
        for (let i = 0; i < 20 && (await s.c.evaluate<string | null>(activeRow)) !== b.oids.normal; i++) await press(s.c, "ArrowDown");
        expect(await s.c.evaluate<string | null>(activeRow)).toBe(b.oids.normal!);
        await until<string | null>(s.c, "the Changed files heading", CHANGED_HEADING, (v) => v === "Changed files (6)", ACTION_WAIT_MS);
        await openChanges(s.c);
        for (let i = 0; i < 6 && (await s.c.evaluate<Active>(ACTIVE)).section !== "changedFiles"; i++) await press(s.c, "F6");
        expect((await s.c.evaluate<Active>(ACTIVE)).section).toBe("changedFiles");
        const header = `document.querySelector('[data-section=historyDiff] [data-slot=diff-header]')?.textContent ?? ''`;
        const first = await until<string>(s.c, "the first diff", header, (v) => v !== "", ACTION_WAIT_MS);
        // Spec FR-007: a move to another file shows its diff at once.
        const tree = `document.querySelector('[data-section=changedFiles] [role=tree]')`;
        await focusOn(s.c, `${tree}.querySelector('[role=treeitem][aria-selected=true]')`, "the selected changed file");
        await press(s.c, "ArrowDown");
        const second = await until<string>(s.c, "the next diff", header, (v) => v !== "" && v !== first, ACTION_WAIT_MS);
        console.log(`DIFF_HEADERS ${TASK}: ${js([first, second])}`);
        expect(await unnamed(s.c, `document.querySelector('[data-section=changedFiles]')`)).toEqual([]);
        // The Blame button of the diff header (plan.md D3) opens the blame view, and Back gets the focus (spec FR-054).
        const blame = `[...document.querySelectorAll('[data-section=historyDiff] button')].find((e) => e.textContent.trim() === 'Blame')`;
        await focusOn(s.c, blame, "Blame");
        await press(s.c, "Enter");
        await until<boolean>(s.c, "the blame view", `!!document.querySelector('[data-slot=blame-view]')`, (v) => v, ACTION_WAIT_MS);
        expect((await until<Active>(s.c, "the focus on Back", ACTIVE, (a) => a.label === "Back")).label).toBe("Back");
        expect(await unnamed(s.c, `document.querySelector('[data-slot=blame-view]')`)).toEqual([]);
        // Plan.md D15 "Blame keys": WebView2 maps Alt+Left to back navigation, so the blame view takes the key. A navigation would drop the page state.
        const mark = crypto.randomUUID();
        const url = await s.c.evaluate<string>(`(window.__t060Mark = ${js(mark)}, location.href)`);
        await press(s.c, "ArrowLeft", MOD.Alt);
        await settle(s.c);
        expect({ mark: await s.c.evaluate<string | null>("window.__t060Mark ?? null"), url: await s.c.evaluate<string>("location.href"), blame: await s.c.evaluate<boolean>(`!!document.querySelector('[data-slot=blame-view]')`) }).toEqual({ mark, url, blame: true });
        // Spec FR-054 and T071: Escape returns to the History list, and the list holds the focus.
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the History list", `!document.querySelector('[data-slot=blame-view]') && document.activeElement === ${list}`, (v) => v, ACTION_WAIT_MS);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  test.skipIf(reason !== null)(
    "Track 27 UX9 by keyboard: Blame opens at the selected diff line, and Back returns the focus to the History list",
    async () => {
      const f = buildFiles(GIT!, "t38-blame-line");
      const text = (changed: number[]) => Array.from({ length: 300 }, (_, i) => `line ${i + 1}${changed.includes(i + 1) ? " changed" : ""}\n`).join("");
      write(f.repo, "long.txt", text([]));
      git(f.repo, ["--literal-pathspecs", "add", "--", "long.txt"]);
      git(f.repo, ["commit", "-q", "--no-verify", "-m", "long file"]);
      write(f.repo, "long.txt", text([5, 150]));
      git(f.repo, ["--literal-pathspecs", "add", "--", "long.txt"]);
      git(f.repo, ["commit", "-q", "--no-verify", "-m", "two lines"]);
      const oid = git(f.repo, ["rev-parse", "HEAD"]).trim();
      // The new start line of the second hunk, from Git.
      const line = [...git(f.repo, ["diff", "-U0", "HEAD~1", "HEAD", "--", "long.txt"]).matchAll(/^@@ -\S+ \+(\d+)/gm)][1]![1]!;
      const s = await session("blame-line", f.repo);
      try {
        const list = `document.querySelector('[data-history-list]')`;
        const activeRow = `document.getElementById(${list}.getAttribute('aria-activedescendant'))?.dataset.rowId ?? null`;
        await focusOn(s.c, list, "the History list");
        await press(s.c, "Home");
        for (let i = 0; i < 5 && (await s.c.evaluate<string | null>(activeRow)) !== oid; i++) await press(s.c, "ArrowDown");
        expect(await s.c.evaluate<string | null>(activeRow)).toBe(oid);
        await until<string | null>(s.c, "the Changed files heading", CHANGED_HEADING, (v) => v === "Changed files (1)", ACTION_WAIT_MS);
        await openChanges(s.c);
        // The hunk buttons come with the hunk mapping, which the hunk and line keys need.
        await until<boolean>(s.c, "the two hunks", `document.querySelectorAll('[data-section=historyDiff] button[aria-label="More actions"]').length === 2`, (v) => v, ACTION_WAIT_MS);
        await focusOn(s.c, `document.querySelector('[data-section=historyDiff] [data-slot=diff-body]')`, "the diff body");
        for (let i = 0; i < 2; i++) await press(s.c, "ArrowDown", MOD.Alt);
        await press(s.c, "ArrowDown", MOD.Shift);
        await settle(s.c);
        const blame = `[...document.querySelectorAll('[data-section=historyDiff] button')].find((e) => e.textContent.trim() === 'Blame')`;
        await focusOn(s.c, blame, "Blame");
        await press(s.c, "Enter");
        const view = `document.querySelector('[data-slot=blame-view]')`;
        await until<string | null>(s.c, `the selected blame line ${line}`, `${view}?.querySelector('[role=option][aria-selected=true]')?.dataset.line ?? null`, (v) => v === line, ACTION_WAIT_MS);
        // The line is in the shown part of the list.
        await until<boolean>(s.c, "the visible blame line", `(() => { const r = ${view}.querySelector('[role=option][aria-selected=true]'), l = r.closest('[role=listbox]').getBoundingClientRect(), b = r.getBoundingClientRect(); return b.height > 0 && b.top >= l.top - 1 && b.bottom <= l.bottom + 1; })()`, (v) => v);
        await until<Active>(s.c, "the focus on Back", ACTIVE, (a) => a.label === "Back");
        await press(s.c, "Enter");
        await until<boolean>(s.c, "the focus on the History list", `!${view} && document.activeElement === ${list}`, (v) => v, ACTION_WAIT_MS);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  test.skipIf(reason !== null)(
    "T105, plan.md D3 \"Diff scrolling\": a commit diff with a long line scrolls in both directions in one element of the pane height, so the horizontal scroll bar shows at once",
    async () => {
      const f = buildFiles(GIT!, "t105-long-line");
      const lines = Array.from({ length: 300 }, (_, i) => (i === 4 ? "long_line_".repeat(60) : `line ${i + 1}`));
      write(f.repo, "long.txt", `${lines.join("\n")}\n`);
      git(f.repo, ["--literal-pathspecs", "add", "--", "long.txt"]);
      git(f.repo, ["commit", "-q", "--no-verify", "-m", "long line"]);
      const oid = git(f.repo, ["rev-parse", "HEAD"]).trim();
      const s = await session("long-line", f.repo);
      try {
        const list = `document.querySelector('[data-history-list]')`;
        const activeRow = `document.getElementById(${list}.getAttribute('aria-activedescendant'))?.dataset.rowId ?? null`;
        await focusOn(s.c, list, "the History list");
        await press(s.c, "Home");
        for (let i = 0; i < 5 && (await s.c.evaluate<string | null>(activeRow)) !== oid; i++) await press(s.c, "ArrowDown");
        expect(await s.c.evaluate<string | null>(activeRow)).toBe(oid);
        await until<string | null>(s.c, "the Changed files heading", CHANGED_HEADING, (v) => v === "Changed files (1)", ACTION_WAIT_MS);
        await openChanges(s.c);
        for (let i = 0; i < 6 && (await s.c.evaluate<Active>(ACTIVE)).section !== "changedFiles"; i++) await press(s.c, "F6");
        // Pierre renders the rows in the shadow root of its host. Each overflow-auto element in the diff section is a candidate scroll container.
        const probe = `(() => {
          const section = document.querySelector('[data-section=historyDiff]');
          const body = section?.querySelector('[data-slot=diff-body]');
          const code = [...(body?.querySelectorAll('*') ?? [])].map((e) => e.shadowRoot?.querySelector('[data-code]')).find((e) => e) ?? null;
          if (!section || !body || !code) return null;
          const box = (e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, cw: e.clientWidth, sw: e.scrollWidth, ch: e.clientHeight, sh: e.scrollHeight, st: e.scrollTop }; };
          const scrollers = [...section.querySelectorAll('*')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowX + getComputedStyle(e).overflowY)).map(box);
          const lines = [...code.querySelectorAll('[data-line]:not([data-column-number])')].map((e) => Number(e.getAttribute('data-line'))).filter(Number.isInteger);
          const rows = lines.length ? [Math.min(...lines), Math.max(...lines)] : null;
          return { pane: box(section), code: { ...box(code), overflowX: getComputedStyle(code).overflowX }, scrollers, rows };
        })()`;
        type Box = { top: number; bottom: number; cw: number; sw: number; ch: number; sh: number; st: number };
        // Fixture line 5 is the long line. The wait ends when its row is rendered.
        const m = await until<{ pane: Box; code: Box & { overflowX: string }; scrollers: Box[]; rows: [number, number] | null } | null>(s.c, "the rendered long line", probe, (v) => v !== null && v.rows !== null && v.rows[0] <= 5 && v.rows[1] >= 5, ACTION_WAIT_MS);
        console.log(`DIFF_SCROLL T105: ${js(m)}`);
        // Pierre's code grid scrolls nothing, and exactly one element scrolls in both directions inside the pane bounds.
        expect(m!.code.overflowX).toBe("clip");
        expect(m!.code.sw).toBe(m!.code.cw);
        const both = m!.scrollers.filter((b) => b.sw > b.cw && b.sh > b.ch);
        expect(both.length).toBe(1);
        expect(both[0]!.bottom).toBeLessThanOrEqual(m!.pane.bottom);
        expect(both[0]!.top).toBeGreaterThanOrEqual(m!.pane.top);
      } finally {
        await end(s);
      }
    },
    caseTimeout(20),
  );

  test.skipIf(reason !== null)(
    "012 T088, spec FR-005: in the constrained profile, the open Changes tab leaves the History section its heading and the historyFit list minimum on M-R and on a 2,000-line commit; the Dock takes the rest, the diff reaches its last line, and nothing passes the window; 012 T089: the Commit tab gives the list the rest with a short message, and with a 200-line message the list keeps that minimum and the message scrolls to its last line inside the Dock; 012 T092: the same holds in the blame view; 012 T090: at short sizes the list shrinks toward one row so the diff keeps 5 lines; 012 T091: at 720x480 with References expanded, the Dock ends inside its column; 012 T093: with one notice row at 720x480, the Dock ends inside its column",
    async () => {
      const repo = copyMr(GIT!, ensureMr(GIT!), "t088-mr");
      const tip = git(repo, ["rev-parse", "HEAD"]).trim();
      const lines = (p: string) => Array.from({ length: 2000 }, (_, i) => `${p} line ${i + 1}`).join("\n") + "\n";
      write(repo, "t088-long.txt", lines("old"));
      git(repo, ["--literal-pathspecs", "add", "--", "t088-long.txt"]);
      git(repo, ["commit", "-q", "--no-verify", "-m", "t088 base"]);
      write(repo, "t088-long.txt", lines("new"));
      git(repo, ["commit", "-q", "--no-verify", "-a", "-m", "t088 one long hunk"]);
      const long = git(repo, ["rev-parse", "HEAD"]).trim();
      write(repo, "t089.txt", "t089\n");
      git(repo, ["--literal-pathspecs", "add", "--", "t089.txt"]);
      git(repo, ["commit", "-q", "--no-verify", "-m", `t089 long message\n\n${Array.from({ length: 200 }, (_, i) => `body line ${i + 1}`).join("\n")}`]);
      const message = git(repo, ["rev-parse", "HEAD"]).trim();
      const s = await session("t088", repo);
      try {
        const c = s.c;
        const list = `document.querySelector('[data-history-list]')`;
        const activeRow = `document.getElementById(${list}.getAttribute('aria-activedescendant'))?.dataset.rowId ?? null`;
        const tab = (name: string) => `[...document.querySelectorAll('[data-section=commitDetails] [role=tab]')].find((e) => e.textContent.trim() === ${js(name)})`;
        // PatchView.tsx: the diff scroller. Pierre renders the line numbers in the shadow root of its host.
        const scroller = `([...document.querySelectorAll('[data-slot=history-diff]')].find((e) => e.getBoundingClientRect().height > 0)?.querySelector('div.select-text.overflow-auto.flex-1.min-h-0') ?? null)`;
        const GEOMETRY = `(() => {
          const hist = document.querySelector('section[aria-label="History"]'); const dock = document.querySelector('section[aria-label="Dock"]'); const vz = ${scroller};
          const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, height: r.height, bottom: r.bottom }; };
          const root = document.documentElement;
          return { w: innerWidth, h: innerHeight, profile: document.querySelector('[data-profile]')?.dataset.profile ?? null, density: root.getAttribute('data-density') ?? 'compact', scale: Number.parseFloat(getComputedStyle(root).getPropertyValue('--text-scale')),
            hist: box(hist), dock: box(dock), column: box(dock?.parentElement), heading: box(hist?.querySelector('h2')?.parentElement), histFlex: hist ? getComputedStyle(hist).flex : null, dockFlex: dock ? getComputedStyle(dock).flex : null,
            doc: [document.scrollingElement.scrollHeight, document.scrollingElement.clientHeight], vz: box(vz), contain: vz ? getComputedStyle(vz).contain : null };
        })()`;
        type Box = { top: number; height: number; bottom: number };
        type Geometry = { w: number; h: number; profile: string | null; density: Density; scale: number; hist: Box; dock: Box; column: Box; heading: Box; histFlex: string; dockFlex: string; doc: [number, number]; vz: Box | null; contain: string | null };
        type Last = { end: boolean; visibleMax: number | null } | null;
        // Scrolls the diff scroller to its end, then reads the largest line number inside its visible box.
        const LAST = `(() => { const vz = ${scroller}; if (!vz) return null;
          vz.scrollTop = vz.scrollHeight;
          let host = null; for (const el of vz.querySelectorAll('*')) if (el.shadowRoot) { host = el; break; }
          const b = vz.getBoundingClientRect(); const top = b.top + vz.clientTop, bottom = Math.min(top + vz.clientHeight, innerHeight);
          const seen = [...(host?.shadowRoot?.querySelectorAll('[data-column-number]') ?? [])].map((e) => [e.getBoundingClientRect(), Number.parseInt(e.textContent ?? '', 10)]).filter(([r, n]) => r.height > 0 && r.top >= top - 1 && r.bottom <= bottom + 1 && Number.isFinite(n)).map(([, n]) => n);
          return { end: vz.clientHeight > 0 && Math.abs(vz.scrollTop + vz.clientHeight - vz.scrollHeight) <= 1, visibleMax: seen.length ? Math.max(...seen) : null };
        })()`;
        const expected = (g: Geometry, size: Size) => metrics(g.density, g.scale).paneHeading + historyFit({ client: size, textScale: g.scale, density: g.density, bandRows: 0, statusArea: 0 }).listMin;
        const inWindow = (g: Geometry) => ({ dockInWindow: g.dock.bottom <= g.h + 0.5, documentScrolls: g.doc[0] !== g.doc[1] });
        async function select(oid: string, name: string) {
          await focusOn(c, list, "the History list");
          await press(c, "Home");
          const homeRow = `${list}.querySelector('[role=option][data-item="0"]')?.dataset.rowId ?? null`;
          let at = await until<string | null>(c, "the active Working tree row after Home", `(() => { const a = ${activeRow}; return a !== null && a === (${homeRow}) ? a : null; })()`, (v) => v !== null);
          for (let i = 0; i < 8 && at !== oid; i++) {
            const before = at;
            await press(c, "ArrowDown");
            // A null read is the T090 defect: the active option left the rendered rows.
            at = await until<string | null>(c, `a new active row after ArrowDown ${i + 1} toward ${name}`, activeRow, (v) => v !== before);
            if (at === null) throw new Error(`ArrowDown ${i + 1} toward ${name} left no active option in the History list`);
          }
          expect(at).toBe(oid);
          await until<boolean>(c, `the Changes tab of ${name}`, `!!(${tab("Changes")})`, (v) => v, ACTION_WAIT_MS);
          await c.evaluate(`(${tab("Changes")}).click(); true`);
          await until<boolean>(c, `the diff of ${name}`, `!!${scroller} && (${tab("Changes")}).getAttribute('aria-selected') === 'true'`, (v) => v, ACTION_WAIT_MS);
          await settle(c);
        }
        await c.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 760, deviceScaleFactor: 0, mobile: false });
        await until<string | null>(c, "the constrained profile", `document.querySelector('[data-profile]')?.dataset.profile ?? null`, (v) => v === "constrained");
        // A session that starts constrained has References open (`showReferences`). `expected` and the T091 click need the closed section.
        const toggle = `document.querySelector('[data-section="references"] button[aria-label="Show references"]')`;
        if ((await c.evaluate<string | null>(`${toggle}?.getAttribute('aria-expanded') ?? null`)) === "true") {
          await c.evaluate(`(${toggle}).click(); true`);
          await until<boolean>(c, "the collapsed references", `${toggle}?.getAttribute('aria-expanded') === 'false'`, (v) => v, ACTION_WAIT_MS);
        }
        const heights: number[] = [];
        for (const [name, oid, lastLine] of [["M-R", tip, null], ["2,000 lines", long, 2000]] as const) {
          await select(oid, name);
          const g = await c.evaluate<Geometry>(GEOMETRY);
          const done = (v: Last) => v !== null && v.end && (lastLine === null || v.visibleMax === lastLine);
          const last = await c.poll<Last>(LAST, done, ACTION_WAIT_MS);
          console.log(`T088_GEOMETRY ${name}: ${js(g)} last=${js(last)} expected=${expected(g, { width: 900, height: 760 })}`);
          heights.push(g.hist.height);
          expect({ name, history: Math.abs(g.hist.height - expected(g, { width: 900, height: 760 })) <= 1, ...inWindow(g), contain: g.contain, last: done(last) }).toEqual({ name, history: true, dockInWindow: true, documentScrolls: false, contain: "strict", last: true });
        }
        expect(Math.abs(heights[0]! - heights[1]!)).toBeLessThanOrEqual(1);
        // 001 plan.md "Constrained sizes" (T089): with a short message, the Commit tab keeps the content-height Dock, and the list takes the rest.
        await c.evaluate(`(${tab("Commit")}).click(); true`);
        await settle(c);
        const commit = await c.evaluate<Geometry>(GEOMETRY);
        const listFloor = expected(commit, { width: 900, height: 760 });
        console.log(`T088_GEOMETRY Commit tab: ${js(commit)}`);
        expect({ listFloor: commit.hist.height >= listFloor - 1, rest: Math.abs(commit.hist.height + commit.dock.height - commit.column.height) <= 1, ...inWindow(commit) }).toEqual({ listFloor: true, rest: true, dockInWindow: true, documentScrolls: false });
        // T089: a 200-line message. The list keeps its minimum, and the message body scrolls inside the Dock to its last line.
        await select(message, "the 200-line message");
        await c.evaluate(`(${tab("Commit")}).click(); true`);
        await settle(c);
        const body = `document.querySelector('[data-section=commitDetails] [data-slot=commit-details-body]')`;
        await until<boolean>(c, "the 200-line message", `!!${body}?.querySelector('[data-slot=message]')?.textContent.includes('body line 200')`, (v) => v, ACTION_WAIT_MS);
        const tall = await c.evaluate<Geometry>(GEOMETRY);
        const end = await c.evaluate<{ scrolls: boolean; end: boolean; lastLine: boolean }>(`(() => { const b = ${body}; const before = b.scrollHeight > b.clientHeight; const e = b.querySelector('[data-slot=message]'); e.scrollIntoView({ block: 'end' }); const r = b.getBoundingClientRect(); const m = e.getBoundingClientRect(); b.scrollTop = b.scrollHeight;
          return { scrolls: before, end: Math.abs(b.scrollTop + b.clientHeight - b.scrollHeight) <= 1, lastLine: m.bottom <= Math.min(r.bottom, innerHeight) + 1 && m.bottom > r.top }; })()`);
        console.log(`T089_GEOMETRY 200-line message: ${js(tall)} body=${js(end)} floor=${listFloor}`);
        expect({ listFloor: tall.hist.height >= listFloor - 1, ...inWindow(tall), ...end }).toEqual({ listFloor: true, dockInWindow: true, documentScrolls: false, scrolls: true, end: true, lastLine: true });
        // 012 T092: the blame view shows the details of its selected line in the Dock. The T089 rule applies: the list keeps its minimum, and the message scrolls.
        await select(message, "the 200-line message");
        const blameButton = `[...document.querySelectorAll('[data-slot=history-diff] button')].find((b) => b.getBoundingClientRect().height > 0 && b.textContent.trim() === 'Blame')`;
        await until<boolean>(c, "the Blame button", `!!(${blameButton})`, (v) => v, ACTION_WAIT_MS);
        await c.evaluate(`(${blameButton}).click(); true`);
        await until<boolean>(c, "the blame view with the 200-line message", `!!document.querySelector('section[data-slot=blame-view]') && !!${body}?.querySelector('[data-slot=message]')?.textContent.includes('body line 200')`, (v) => v, ACTION_WAIT_MS);
        await settle(c);
        const blamed = await c.evaluate<Geometry>(GEOMETRY);
        const blamedEnd = await c.evaluate<{ scrolls: boolean; end: boolean; lastLine: boolean }>(`(() => { const b = ${body}; const before = b.scrollHeight > b.clientHeight; const e = b.querySelector('[data-slot=message]'); e.scrollIntoView({ block: 'end' }); const r = b.getBoundingClientRect(); const m = e.getBoundingClientRect(); b.scrollTop = b.scrollHeight;
          return { scrolls: before, end: Math.abs(b.scrollTop + b.clientHeight - b.scrollHeight) <= 1, lastLine: m.bottom <= Math.min(r.bottom, innerHeight) + 1 && m.bottom > r.top }; })()`);
        console.log(`T092_GEOMETRY blame, 200-line message: ${js(blamed)} body=${js(blamedEnd)} floor=${listFloor}`);
        expect({ listFloor: blamed.hist.height >= listFloor - 1, ...inWindow(blamed), ...blamedEnd }).toEqual({ listFloor: true, dockInWindow: true, documentScrolls: false, scrolls: true, end: true, lastLine: true });
        await c.evaluate(`document.querySelector('section[data-slot=blame-view] button[aria-label="Back"]').click(); true`);
        await until<boolean>(c, "the History list after Back", `!document.querySelector('section[data-slot=blame-view]') && !!${list}`, (v) => v, ACTION_WAIT_MS);
        // 012 T090: the list shrinks from its minimum toward one row so the diff keeps 5 lines. With one row and fewer than 5 lines, the diff takes the rest.
        // Sizes: the smallest supported window (src-tauri `min_inner_size`, NATIVE_MINIMUM); a 720 DIP wide window where the list sits between one row and its minimum; 960 DIPs wide at one DIP below the narrow floor, where the height alone selects the constrained profile.
        const m = metrics(commit.density, commit.scale);
        const oneRow = m.paneHeading + m.row;
        const floor = layoutFloor("narrow", commit.scale, commit.density, headerRows(960, commit.scale));
        // The between height comes from the native minimum read: at one width, the column grows 1:1 with the window height.
        let between = 0;
        const sizes: Size[] = [NATIVE_MINIMUM];
        // Every size and commit runs before the one assertion, so a red run logs all reads.
        const checks: { size: string; name: string; ok: Record<string, boolean> }[] = [];
        const done2000 = (v: Last) => v !== null && v.end && v.visibleMax === 2000;
        for (let i = 0; i < 3; i++) {
          const size = sizes[i]!;
          await c.send("Emulation.setDeviceMetricsOverride", { width: size.width, height: size.height, deviceScaleFactor: 0, mobile: false });
          await until<Geometry>(c, `the ${size.width}x${size.height} layout`, GEOMETRY, (v) => v.w === size.width && v.h === size.height && v.profile === "constrained");
          for (const [name, oid] of [["M-R", tip], ["2,000 lines", long]] as const) {
            await select(oid, name);
            const g = await c.evaluate<Geometry>(GEOMETRY);
            const top = expected(g, size);
            const want = Math.max(oneRow, Math.min(top, g.column.height - m.changesDockMin));
            const lines = (g.vz?.height ?? 0) / m.diffLine;
            console.log(`T090_GEOMETRY ${size.width}x${size.height} ${name}: ${js(g)} floor=${top} oneRow=${oneRow} want=${want} lines=${lines.toFixed(2)}`);
            const ok: Record<string, boolean> = { history: Math.abs(g.hist.height - want) <= 1, dockMin: g.dock.height >= m.constrainedDockMin - 0.5, dockInWindow: inWindow(g).dockInWindow, noDocumentScroll: !inWindow(g).documentScrolls };
            if (size === NATIVE_MINIMUM) Object.assign(ok, { oneRow: Math.abs(g.hist.height - oneRow) <= 1, threeLines: lines >= 3 });
            else ok.fiveLines = lines >= 5;
            if (size.height === between) ok.between = g.hist.height > oneRow + 1 && g.hist.height < top - 1;
            // At the floor size, line 2,000 stays reachable.
            if (size.width === 960 && oid === long) ok.line2000 = done2000(await c.poll<Last>(LAST, done2000, ACTION_WAIT_MS));
            checks.push({ size: `${size.width}x${size.height}`, name, ok });
            if (i === 0 && oid === long) between = Math.round(NATIVE_MINIMUM.height + m.changesDockMin + (oneRow + top) / 2 - g.column.height);
          }
          if (i === 0) sizes.push({ width: NATIVE_MINIMUM.width, height: between }, { width: 960, height: floor - 1 });
        }
        expect(checks).toEqual(checks.map((x) => ({ ...x, ok: Object.fromEntries(Object.keys(x.ok).map((k) => [k, true])) })));
        // 012 T091: at the native minimum with the references section expanded, the Dock ends inside its column on both tabs. The expanded state lives in the page only, not in the profile.
        await c.send("Emulation.setDeviceMetricsOverride", { width: NATIVE_MINIMUM.width, height: NATIVE_MINIMUM.height, deviceScaleFactor: 0, mobile: false });
        await until<Geometry>(c, "the 720x480 layout", GEOMETRY, (v) => v.w === NATIVE_MINIMUM.width && v.h === NATIVE_MINIMUM.height && v.profile === "constrained");
        await select(tip, "M-R");
        await c.evaluate(`(${toggle}).click(); true`);
        await until<boolean>(c, "the expanded references", `${toggle}?.getAttribute('aria-expanded') === 'true'`, (v) => v, ACTION_WAIT_MS);
        const refs = `document.querySelector('[data-section="references"]').getBoundingClientRect().height`;
        const fits: Record<string, boolean> = {};
        for (const name of ["Changes", "Commit"]) {
          await c.evaluate(`(${tab(name)}).click(); true`);
          await settle(c);
          const g = await c.evaluate<Geometry>(GEOMETRY);
          console.log(`OBSERVATION ${TASK}: T091 720x480 references expanded, ${name} tab: references ${await c.evaluate<number>(refs)} px, History ${g.hist.height} px, Dock ${g.dock.height} px, column ${g.column.height} px, Dock bottom ${g.dock.bottom} px, column bottom ${g.column.bottom} px`);
          fits[name] = g.dock.bottom <= g.column.bottom + 0.5;
        }
        expect(fits).toEqual({ Changes: true, Commit: true });
        // 012 T093: one notice row at the native minimum. An index gitlink without a `.git` entry at its path gives the submodule row (status.ts `submoduleNotice`).
        git(repo, ["update-index", "--add", "--cacheinfo", `160000,${tip},t093-sub`]);
        await focusOn(c, list, "the History list");
        // The Refresh opens a new History view. Its `arbareto:history-painted` mark comes after the visible rows of that view have their text (Workbench.tsx, history-view.ts).
        const painted = await c.evaluate<number>(`performance.getEntriesByName('arbareto:history-painted').length`);
        await press(c, "F5");
        const band = `document.querySelector('[data-slot="notice-band"]')`;
        await until<boolean>(c, "the submodule notice row", `!!${band}?.querySelector('[data-slot=submodule-notice]')`, (v) => v, ACTION_WAIT_MS);
        await until<boolean>(c, "the History view of the Refresh", `performance.getEntriesByName('arbareto:history-painted').length > ${painted}`, (v) => v, ACTION_WAIT_MS);
        await select(tip, "M-R");
        const notice: Record<string, boolean> = {};
        for (const expanded of [false, true]) {
          if ((await c.evaluate<string | null>(`${toggle}?.getAttribute('aria-expanded') ?? null`)) !== String(expanded)) await c.evaluate(`(${toggle}).click(); true`);
          await until<boolean>(c, `References ${expanded ? "expanded" : "collapsed"}`, `${toggle}?.getAttribute('aria-expanded') === ${js(String(expanded))}`, (v) => v, ACTION_WAIT_MS);
          for (const name of ["Changes", "Commit"]) {
            await c.evaluate(`(${tab(name)}).click(); true`);
            await settle(c);
            const g = await c.evaluate<Geometry>(GEOMETRY);
            const rows = await c.evaluate<number[]>(`[...${band}.querySelectorAll('section > div > *')].map((e) => e.getBoundingClientRect().height)`);
            console.log(`OBSERVATION ${TASK}: T093 720x480 one notice row, References ${expanded ? "expanded" : "collapsed"}, ${name} tab: band ${await c.evaluate<number>(`${band}.getBoundingClientRect().height`)} px (rows ${js(rows)}), references ${await c.evaluate<number>(refs)} px, History ${g.hist.height} px, Dock ${g.dock.height} px, column ${g.column.height} px, Dock bottom ${g.dock.bottom} px, column bottom ${g.column.bottom} px`);
            notice[`${expanded ? "expanded" : "collapsed"} ${name}`] = g.dock.bottom <= g.column.bottom + 0.5;
          }
        }
        expect(notice).toEqual({ "collapsed Changes": true, "collapsed Commit": true, "expanded Changes": true, "expanded Commit": true });
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  // The Commit view at one size: the whole Changes rows, the message field, and the Commit button (CommitTray.tsx).
  const COMMIT_BUTTON = `[...document.querySelectorAll('[data-section=composer] button')].find((b) => b.textContent.trim() === 'Commit (Ctrl+Enter)')`;
  const COMMIT_READ = `(() => {
    const list = document.querySelector('[data-file-tree=changes]');
    // A row counts only when its whole box is inside each ancestor that can clip it.
    const clips = []; for (let e = list; e; e = e.parentElement) if (getComputedStyle(e).overflowY !== 'visible') { const top = e.getBoundingClientRect().top + e.clientTop; clips.push([top, top + e.clientHeight]); }
    const inside = (e) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && clips.every(([top, bottom]) => r.top >= top - 0.5 && r.bottom <= bottom + 0.5); };
    const field = document.querySelector('[data-section=composer] textarea'); const css = getComputedStyle(field);
    const whole = (e) => { if (!e) return false; const r = e.getBoundingClientRect(); for (let a = e.parentElement; a; a = a.parentElement) if (getComputedStyle(a).overflowY !== 'visible') { const top = a.getBoundingClientRect().top + a.clientTop; if (r.top < top - 0.5 || r.bottom > top + a.clientHeight + 0.5) return false; } return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight + 0.5; };
          return { commit: whole(${COMMIT_BUTTON}), w: innerWidth, h: innerHeight, profile: document.querySelector('[data-profile]')?.dataset.profile ?? null, density: document.documentElement.getAttribute('data-density') ?? 'compact', scale: Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--text-scale')), rows: [...list.querySelectorAll('[role=treeitem]')].filter(inside).length, list: list.clientHeight, heading: Math.max(...[...document.querySelectorAll('[data-list-heading=Changes], [data-list-heading=Staged]')].map((e) => e.parentElement.getBoundingClientRect().height + e.parentElement.parentElement.offsetHeight - e.parentElement.parentElement.clientHeight)), field: field.clientHeight, line: Number.parseFloat(css.lineHeight) };
  })()`;
  type CommitRead = { commit: boolean; w: number; h: number; profile: string | null; density: Density; scale: number; rows: number; list: number; heading: number; field: number; line: number };

  test.skipIf(reason !== null)(
    "UX1: with one notice row, the Changes list of the Commit view shows three whole file rows at 1280x640 and 900x600 (at a larger text size, the whole rows that `clampPanes` leaves), and the message field keeps two lines",
    async () => {
      const repo = copyMr(GIT!, ensureMr(GIT!), "ux1-rows");
      const names = Array.from({ length: 5 }, (_, i) => `ux1-${i + 1}.txt`);
      for (const name of names) write(repo, name, "old\n");
      git(repo, ["--literal-pathspecs", "add", "--", ...names]);
      git(repo, ["commit", "-q", "--no-verify", "-m", "ux1 base"]);
      for (const name of names) write(repo, name, "new\n");
      // An index gitlink without a `.git` entry at its path gives the submodule row (status.ts `submoduleNotice`).
      git(repo, ["update-index", "--add", "--cacheinfo", `160000,${git(repo, ["rev-parse", "HEAD"]).trim()},ux1-sub`]);
      const s = await session("ux1", repo);
      try {
        const c = s.c;
        await toCommitView(s.app.pid);
        await until<boolean>(c, "the submodule notice row", `!!document.querySelector('[data-slot="notice-band"] [data-slot=submodule-notice]')`, (v) => v, ACTION_WAIT_MS);
        await until<boolean>(c, "the ux1 rows", `!!(${changesRow(names[4]!)})`, (v) => v, ACTION_WAIT_MS);
        const checks: Record<string, unknown> = {};
        for (const [width, height] of [[1280, 640], [900, 600]] as const) {
          await c.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 0, mobile: false });
          await until<CommitRead>(c, `the ${width}x${height} layout`, COMMIT_READ, (v) => v.w === width && v.h === height && v.profile === "constrained");
          await settle(c);
          const read = await c.evaluate<CommitRead>(COMMIT_READ);
          const m = metrics(read.density, read.scale);
          const { fileBand } = clampPanes({ client: { width, height }, textScale: read.scale, density: read.density, bandRows: 1, statusArea: 0, tray: 0, listHeading: read.heading });
          const want = read.scale === 1 ? 3 : Math.floor((fileBand! - 8 - m.button - Math.max(m.paneHeading, read.heading)) / m.row + 1e-3);
          console.log(`UX1_ROWS ${width}x${height}: ${js(read)} want=${want}`);
          checks[`${width}x${height}`] = { wholeRows: read.rows >= want, twoLines: read.field >= Math.floor(2 * read.line + 8) };
        }
        expect(checks).toEqual({ "1280x640": { wholeRows: true, twoLines: true }, "900x600": { wholeRows: true, twoLines: true } });
      } finally {
        await end(s);
      }
    },
    caseTimeout(20),
  );

  // A commit with five changed files and one staged file.
  function sixFiles(name: string): { repo: string; names: string[] } {
    const repo = copyMr(GIT!, ensureMr(GIT!), name);
    const names = Array.from({ length: 6 }, (_, i) => `gap-${i + 1}.txt`);
    for (const file of names) write(repo, file, "old 1\nold 2\nold 3\n");
    git(repo, ["--literal-pathspecs", "add", "--", ...names]);
    git(repo, ["commit", "-q", "--no-verify", "-m", "gap base"]);
    for (const file of names) write(repo, file, "new 1\nnew 2\nnew 3\n");
    git(repo, ["add", "--", names[5]!]);
    return { repo, names };
  }

  // 001 plan.md "Default sizes" and "Constrained sizes". Each size has its profile (profiles.ts `chooseProfile`). With a marker, the work area can scroll.
  for (const marker of [false, true])
    test.skipIf(copyReason !== null)(
      `001 T442, ${marker ? "one recovery marker" : "no recovery marker"}: the Commit view at 1280x800, 960x884, 1280x640, and 900x600 shows three whole file rows outside the constrained profile, two message lines, and the whole Commit button${marker ? " after Tab" : ""}`,
      async () => {
        const { repo, names } = sixFiles(`t442-${marker}`);
        const s = await session(`t442-${marker}`, repo, (profile) => {
          if (!marker) return;
          // Contract §6: a marker file that does not parse is a damaged marker. It blocks no action and stays until Dismiss.
          mkdirSync(join(profile, "data", "recovery"), { recursive: true });
          writeFileSync(join(profile, "data", "recovery", "broken.json"), "{");
        });
        try {
          const c = s.c;
          const markers = `document.querySelector('[data-slot="recovery-markers"]')?.textContent ?? null`;
          if (marker) await until<string | null>(c, "the damaged marker", markers, (v) => v !== null && v.includes("broken.json"), ACTION_WAIT_MS);
          else expect(await c.evaluate<string | null>(markers)).toBeNull();
          await toCommitView(s.app.pid);
          await until<boolean>(c, "the changed rows", `!!(${changesRow(names[4]!)}) && document.querySelectorAll('[data-file-tree=staged] [role=treeitem]').length > 0`, (v) => v, ACTION_WAIT_MS);
          const field = "document.querySelector('[data-section=composer] textarea')";
          await focusOn(c, field, "the message field");
          await c.send("Input.insertText", { text: "t442" });
          const checks: Record<string, unknown> = {};
          const want: Record<string, unknown> = {};
          for (const [width, height, profile] of [[1280, 800, "wide"], [960, 884, "narrow"], [1280, 640, "constrained"], [900, 600, "constrained"]] as const) {
            await c.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 0, mobile: false });
            await until<CommitRead>(c, `the ${width}x${height} layout`, COMMIT_READ, (v) => v.w === width && v.h === height);
            // The Tab walk of the size before can leave a scroll position.
            await c.evaluate("for (let e = document.querySelector('[data-file-tree=changes]'); e; e = e.parentElement) e.scrollTop = 0; true");
            await settle(c);
            const read = await c.evaluate<CommitRead>(COMMIT_READ);
            let commit = read.commit;
            // A focus move scrolls the button into view, so the wide and narrow sizes also need it in view before Tab.
            const before = commit || profile === "constrained";
            if (marker) {
              await focusOn(c, field, "the message field");
              for (let i = 0; i < 20 && !(await c.evaluate<boolean>(`document.activeElement === (${COMMIT_BUTTON})`)); i++) await press(c, "Tab");
              await settle(c);
              commit = (await c.evaluate<boolean>(`document.activeElement === (${COMMIT_BUTTON})`)) && (await c.evaluate<CommitRead>(COMMIT_READ)).commit;
            }
            console.log(`T442_ROWS ${width}x${height} marker=${marker}: ${js(read)} commitAfterTab=${commit}`);
            const key = `${width}x${height}`;
            checks[key] = { profile: read.profile, rows: profile === "constrained" || read.rows >= 3, twoLines: read.field >= Math.floor(2 * read.line + 8), before, commit };
            want[key] = { profile, rows: true, twoLines: true, before: true, commit: true };
          }
          expect(checks).toEqual(want);
        } finally {
          await end(s);
        }
      },
      caseTimeout(30),
    );

  // A valid marker of this repository keeps the workspace unknown. The first Refresh gives the recovery row and removes the marker (contract §8, recovery.ts).
  // `foreign`: the candidate files beside the index. Each gives one line of the row, so one row fills the band.
  function pendingMarker(repo: string, foreign: number) {
    const id = "00000000-0000-4000-8000-000000000096";
    for (let i = 0; i < foreign; i++) writeFileSync(join(repo, ".git", `arbareto-candidate-t096-${i}`), "");
    const value = { markerId: id, kind: "commit", startedAt: "2026-01-01T00:00:00Z", worktreeRoot: repo, commonDirectory: join(repo, ".git"), commonIdentity: readIdentity(join(repo, ".git")) };
    return { name: `${id}.json`, value };
  }

  // This case starts no app.
  test.skipIf(GIT === null)("012 T096 fixture: the recovery marker has the contract form", () => {
    const { repo } = buildFiles(GIT!, "t096-marker");
    expect(Marker.safeParse(pendingMarker(repo, 1).value).error).toBeUndefined();
  }, HOOK_LIMIT_MS);

  test.skipIf(copyReason !== null)(
    "012 T096: at 1120x710 and 960x800, with the Dock at its minimum and one recovery row that fills the notice band, the Dock keeps its minimum height and ends inside its column",
    async () => {
      const { repo } = sixFiles("t096");
      const { name, value } = pendingMarker(repo, 6);
      const s = await session("t096", repo, (profile) => {
        mkdirSync(join(profile, "data", "recovery"), { recursive: true });
        writeFileSync(join(profile, "data", "recovery", name), js(value));
      });
      try {
        const c = s.c;
        const list = `document.querySelector('[data-history-list]')`;
        const band = `document.querySelector('[data-slot="notice-band"]')`;
        // NoticeBand.tsx `recoverySentences`, reason `no-retained-request`.
        const row = `!!${band}?.textContent.includes('because this Git service session has no record of its request.')`;
        await until<boolean>(c, "the History list", `!!${list}`, (v) => v, ACTION_WAIT_MS);
        if (!(await c.evaluate<boolean>(row))) {
          await focusOn(c, list, "the History list");
          await press(c, "F5");
        }
        await until<boolean>(c, "the recovery row", row, (v) => v, ACTION_WAIT_MS);
        const separator = `document.querySelector('[role=separator][aria-label="Resize dock"]')`;
        type Dock = { w: number; h: number; profile: string | null; now: number; min: number; height: number; bottom: number; column: number; band: number; markers: boolean; density: Density; scale: number };
        const READ = `(() => { const sep = ${separator}; const dock = document.querySelector('section[aria-label="Dock"]'); const r = dock?.getBoundingClientRect(); const root = document.documentElement;
          return { w: innerWidth, h: innerHeight, profile: document.querySelector('[data-profile]')?.dataset.profile ?? null, now: Number(sep?.getAttribute('aria-valuenow') ?? NaN), min: Number(sep?.getAttribute('aria-valuemin') ?? NaN), height: r?.height ?? 0, bottom: r?.bottom ?? 0, column: Math.min(innerHeight, dock?.parentElement.getBoundingClientRect().bottom ?? 0), band: ${band}?.getBoundingClientRect().height ?? 0, markers: document.querySelector('[data-slot="recovery-markers"]') !== null, density: root.getAttribute('data-density') ?? 'compact', scale: Number.parseFloat(getComputedStyle(root).getPropertyValue('--text-scale')) }; })()`;
        const checks: Record<string, unknown> = {};
        const want: Record<string, unknown> = {};
        const sizes = [[1120, 710, "wide"], [960, 800, "narrow"]] as const;
        const resize = async (width: number, height: number, profile: string) => {
          await c.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 0, mobile: false });
          await until<Dock>(c, `the ${width}x${height} layout`, READ, (v) => v.w === width && v.h === height && v.profile === profile, ACTION_WAIT_MS);
          await settle(c);
        };
        // The profile is new, so the splitter has its default value. `aria-valuenow` is a whole number.
        for (const [width, height, profile] of sizes) {
          await resize(width, height, profile);
          const g = await c.evaluate<Dock>(READ);
          console.log(`T096_DEFAULT ${width}x${height}: ${js(g)}`);
          const key = `${width}x${height} default`;
          checks[key] = { row: await c.evaluate<boolean>(row), aboveMinimum: g.now > g.min, splitterValue: Math.abs(g.height - g.now) <= 1 };
          want[key] = { row: true, aboveMinimum: true, splitterValue: true };
        }
        for (const [width, height, profile] of sizes) {
          await resize(width, height, profile);
          await focusOn(c, separator, "the Dock splitter");
          await press(c, "Home");
          await until<Dock>(c, "the Dock minimum", READ, (v) => v.now === v.min);
          await settle(c);
          const g = await c.evaluate<Dock>(READ);
          console.log(`T096_DOCK ${width}x${height}: ${js(g)}`);
          const key = `${width}x${height}`;
          // The marker list stays until the next environment read (contract §6), so its height is a part of this state. The log line records it.
          checks[key] = { row: await c.evaluate<boolean>(row), bandFull: Math.abs(g.band - 2 * metrics(g.density, g.scale).bandRow) <= 1, minimum: g.min > 0 && g.height >= g.min - 0.5, inside: g.bottom <= g.column + 0.5 };
          want[key] = { row: true, bandFull: true, minimum: true, inside: true };
        }
        expect(checks).toEqual(want);
      } finally {
        await end(s);
      }
    },
    caseTimeout(25),
  );

  test.skipIf(copyReason !== null)(
    "Appearance: with Interface and Code text size 20, no text line passes its row in History, the Changes list, the Staged list, and the diff",
    async () => {
      const { repo, names } = sixFiles("fonts20");
      const s = await session("fonts20", repo);
      try {
        const c = s.c;
        await c.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 0, mobile: false });
        await uia(s.app.pid, "View", ControlType.MenuItem, expand);
        await uia(s.app.pid, "Settings…", ControlType.MenuItem, invoke);
        const tab = "[...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.trim() === 'Appearance')";
        const page = "document.querySelector('[data-slot=appearance]')";
        await until<boolean>(c, "the Appearance tab", `!!(${tab})`, (v) => v, ACTION_WAIT_MS);
        await c.evaluate(`(${tab}).click(); true`);
        await until<boolean>(c, "the Appearance page", `!!${page}`, (v) => v, ACTION_WAIT_MS);
        await until<boolean>(c, "the unmounted View menu", "document.querySelector('[role=menu]') === null", (v) => v);
        for (const label of ["Interface text size", "Code text size"]) {
          const select = `[...${page}.querySelectorAll('select')].find((e) => e.labels[0]?.querySelector('span')?.textContent === ${js(label)})`;
          await until<boolean>(c, label, `!!(${select})`, (v) => v);
          await c.evaluate(`(() => { const e = ${select}; e.value = '20'; e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
          await until<string>(c, `${label} 20`, `(${select}).value`, (v) => v === "20");
        }
        await focusOn(c, `[...${page}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Apply')`, "Apply");
        await press(c, "Enter");
        // layout/fonts.ts `applyFonts` writes the two sizes on the root element.
        await until<string[]>(c, "the applied sizes", "['--font-ui', '--font-code'].map((n) => document.documentElement.style.getPropertyValue(n).trim())", (v) => js(v) === js(["20px", "20px"]), ACTION_WAIT_MS);
        await press(c, "Escape");
        await until<boolean>(c, "the closed Settings", `!${page}`, (v) => v, ACTION_WAIT_MS);

        // Each text line box, against its row and each part of the row that clips. A range rectangle is the font box, and half of the leading is on each side of it (CSS 2.1 10.8.1).
        // 1 px is the pixel rounding of the browser. A part of at most 1 px width is text for screen readers only.
        const LINES = (rows: string) => `(() => {
          const out = { rows: 0, texts: 0, size: 0, bad: [] };
          for (const row of ${rows}) {
            if (row.getBoundingClientRect().height === 0) continue;
            out.rows++;
            const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
            for (let n; (n = walk.nextNode()); ) {
              if (n.data.trim() === '') continue;
              const clips = []; let hidden = false;
              for (let a = n.parentElement; ; a = a.parentElement) {
                const b = a.getBoundingClientRect();
                if (a === row || (getComputedStyle(a).overflowY !== 'visible' && a.clientHeight > 0)) { const top = b.top + a.clientTop; clips.push([top, a.clientHeight > 0 ? top + a.clientHeight : b.bottom]); if (b.width <= 1) hidden = true; }
                if (a === row) break;
              }
              if (hidden) continue;
              const css = getComputedStyle(n.parentElement); const range = document.createRange(); range.selectNodeContents(n);
              for (const r of range.getClientRects()) {
                if (r.width === 0) continue;
                const line = Number.parseFloat(css.lineHeight); const half = (Number.isFinite(line) ? line : r.height) / 2; const mid = (r.top + r.bottom) / 2;
                out.texts++; out.size = Math.max(out.size, Number.parseFloat(css.fontSize));
                if (clips.some(([top, bottom]) => mid - half < top - 1 || mid + half > bottom + 1)) out.bad.push({ text: n.data.slice(0, 40), line: [mid - half, mid + half], clips });
              }
            }
          }
          return { ...out, bad: out.bad.slice(0, 5), scale: Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--text-scale')) };
        })()`;
        type Lines = { rows: number; texts: number; size: number; scale: number; bad: unknown[] };
        const checks: Record<string, unknown> = {};
        const want: Record<string, unknown> = {};
        const area = async (name: string, rows: string, least: number) => {
          await until<Lines>(c, `the ${name} rows`, LINES(rows), (v) => v.rows >= least && v.texts >= least, ACTION_WAIT_MS);
          await settle(c);
          const v = await c.evaluate<Lines>(LINES(rows));
          console.log(`FONTS_20 ${name}: ${js(v)}`);
          checks[name] = { size: Math.abs(v.size - 20 * v.scale) < 0.1, bad: v.bad };
          want[name] = { size: true, bad: [] };
        };
        await area("History", "document.querySelectorAll('[data-history-list] [role=option]')", 3);
        await toCommitView(s.app.pid);
        await area("Changes", "document.querySelectorAll('[data-file-tree=changes] [role=treeitem]')", 5);
        await area("Staged", "document.querySelectorAll('[data-file-tree=staged] [role=treeitem]')", 1);
        await focusOn(c, changesRow(names[0]!), names[0]!);
        await press(c, "Enter");
        // Three deleted and three added lines. Pierre renders them in the shadow root of its host.
        await area("diff", "[...document.querySelectorAll('[data-section=comparison] *')].flatMap((e) => [...(e.shadowRoot?.querySelectorAll('[data-line]:not([data-column-number])') ?? [])])", 6);
        expect(checks).toEqual(want);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  test.skipIf(reason !== null)(
    "US5 by keyboard: Add to .gitignore opens the editor with the line selected, and Ctrl+S saves those bytes; with unsaved text, Escape keeps the discard dialog open (T067), and Discard closes the editor without a save",
    async () => {
      const f = buildFiles(GIT!, "t060-ignore");
      const target = join(f.repo, ".gitignore");
      const s = await session("ignore", f.repo);
      try {
        await toCommitView(s.app.pid);
        await revealRow(s.c, "u1.txt");
        await menuAction(s.c, changesRow("u1.txt"), ADD_TO_GITIGNORE);
        const field = `document.querySelector('[data-slot=ignore-editor] textarea')`;
        const editor = await until<{ value: string; selected: string } | null>(
          s.c,
          "the editor with the selected line",
          `document.activeElement === ${field} ? { value: ${field}.value, selected: ${field}.value.slice(${field}.selectionStart, ${field}.selectionEnd) } : null`,
          (v) => v !== null && v.selected === "/u1.txt",
          ACTION_WAIT_MS,
        );
        expect(await unnamed(s.c, `document.querySelector('[data-slot=ignore-editor]')`)).toEqual([]);
        // The file has LF line ends, so Save writes the editor text as it stands (plan.md D10).
        const saved = editor!.value;
        await press(s.c, "s", MOD.Ctrl);
        await until<boolean>(s.c, "the save", "true", () => existsSync(target) && readFileSync(target, "utf8") === saved, ACTION_WAIT_MS);
        // T067: with unsaved text, the Escape that mounts the discard modal must not close it.
        await s.c.send("Input.insertText", { text: "# t060\n" });
        await press(s.c, "Escape");
        await settle(s.c);
        expect(await s.c.evaluate<boolean>(`!!(${dialogWith(DISCARD_TITLE)})`)).toBe(true);
        for (let i = 0; i < 3 && (await s.c.evaluate<Active>(ACTIVE)).text !== DISCARD; i++) await press(s.c, "Tab");
        expect((await s.c.evaluate<Active>(ACTIVE)).text).toBe(DISCARD);
        await press(s.c, "Enter");
        await until<boolean>(s.c, "the closed editor", `!${field}`, (v) => v, ACTION_WAIT_MS);
        expect(readFileSync(target, "utf8")).toBe(saved);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  test.skipIf(reason !== null)(
    "Q35, FR-035, T093: with the caret on the last line of a 200-line .gitignore and the text box at its top, only the text box scrolls; the comparison region and the editor panel have no scroll range",
    async () => {
      const f = buildFiles(GIT!, "t093-scroll");
      // Comment lines ignore nothing, so the Changes rows stay.
      writeFileSync(join(f.repo, ".gitignore"), Array.from({ length: 200 }, (_, i) => `# line ${i + 1}\n`).join(""));
      const s = await session("ignore-scroll", f.repo);
      try {
        await toCommitView(s.app.pid);
        await revealRow(s.c, "u1.txt");
        // The row action adds line 201 and puts the caret on it.
        await menuAction(s.c, changesRow("u1.txt"), ADD_TO_GITIGNORE);
        const field = `document.querySelector('[data-slot=ignore-editor] textarea')`;
        await until<boolean>(s.c, "the editor with the added line", `!!${field} && ${field}.value.endsWith('/u1.txt\\n')`, (v) => v, ACTION_WAIT_MS);
        await s.c.evaluate(`${field}.scrollTop = 0; ${field}.dispatchEvent(new Event('scroll')); true`);
        await settle(s.c);
        const box = (selector: string) => `(() => { const e = document.querySelector(${js(selector)}); return { scrollHeight: e.scrollHeight, clientHeight: e.clientHeight }; })()`;
        const measured = {
          field: await s.c.evaluate<{ scrollHeight: number; clientHeight: number }>(box("[data-slot=ignore-editor] textarea")),
          comparison: await s.c.evaluate<{ scrollHeight: number; clientHeight: number }>(box("[data-section=comparison]")),
          editor: await s.c.evaluate<{ scrollHeight: number; clientHeight: number }>(box("[data-slot=ignore-editor]")),
        };
        console.log(`SCROLL ${TASK}: ${js(measured)}`);
        expect(measured.field.scrollHeight).toBeGreaterThan(measured.field.clientHeight);
        expect(measured.comparison.scrollHeight).toBe(measured.comparison.clientHeight);
        expect(measured.editor.scrollHeight).toBe(measured.editor.clientHeight);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  test.skipIf(reason !== null)(
    "SC-010: the row menu and the Delete confirmation have names, visible focus, and a text contrast of at least 4.5:1 in Dark, Light, and forced colors, also for the danger items",
    async () => {
      const f = buildFiles(GIT!, "t060-contrast");
      const s = await session("contrast", f.repo);
      try {
        await toCommitView(s.app.pid);
        await revealRow(s.c, "u1.txt");
        await focusOn(s.c, changesRow("u1.txt"), "u1.txt");
        await press(s.c, "F10", MOD.Shift);
        await until<boolean>(s.c, "the row menu", `!!(${menuItem(DELETE_ITEM)})`, (v) => v);
        expect(await unnamed(s.c, `document.querySelector('[role=menu]')`)).toEqual([]);
        expect(focusVisible(await s.c.evaluate(FOCUS_STYLE))).toBe(true);
        const label = (item: string) => `(${menuItem(item)})?.querySelector('[data-slot=menu-label]')`;
        for (const scheme of ["dark", "light", "forced"] as const) {
          await emulate(s.c, scheme);
          await contrast(s.c, scheme, [
            ["menu item Show in Explorer", label(SHOW_IN_EXPLORER)],
            ["danger item Delete…", label(DELETE_ITEM)],
            ["danger item Delete permanently…", label(DELETE_PERMANENTLY_ITEM)],
          ]);
        }
        await emulate(s.c, "dark");
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the closed menu", `!document.querySelector('[role=menu]')`, (v) => v);
        await focusOn(s.c, changesRow("u1.txt"), "u1.txt");
        await press(s.c, "Delete");
        const dialog = dialogWith("Move 1 file to the Recycle Bin?");
        await until<boolean>(s.c, "the Delete confirmation", `!!(${dialog})`, (v) => v, ACTION_WAIT_MS);
        const button = (text: string) => `[...(${dialog}).querySelectorAll('button')].find((b) => b.textContent.trim() === ${js(text)})`;
        for (const scheme of ["dark", "light", "forced"] as const) {
          await emulate(s.c, scheme);
          await contrast(s.c, scheme, [
            ["dialog title", `(${dialog}).querySelector('h2')`],
            ["Cancel button", button("Cancel")],
            ["danger button", button(RECYCLE_BUTTON)],
          ]);
        }
        await s.c.send("Emulation.setEmulatedMedia", { features: [] });
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the closed confirmation", `!(${dialog})`, (v) => v);
        expect(existsSync(join(f.repo, "u1.txt"))).toBe(true);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  // 001 plan.md "Every in-app dialog follows one size rule". The case uses the current Windows text size. Run it also at 150% and 225%.
  test.skipIf(reason !== null)(
    "001 dialog height: Delete permanently of 25 files shows both buttons and the file list, and the keyboard reaches the last warning",
    async () => {
      const f = buildFiles(GIT!, "dialog-height");
      const files = Array.from({ length: 25 }, (_, i) => `many/file-${String(i + 1).padStart(2, "0")}.txt`);
      mkdirSync(join(f.repo, "many"));
      for (const path of files) writeFileSync(join(f.repo, path), `${path}\n`);
      const s = await session("dialog-height", f.repo);
      try {
        await toCommitView(s.app.pid);
        await revealRow(s.c, files[0]!);
        await focusOn(s.c, changesRow("many"), "the folder row many");
        await press(s.c, "Delete", MOD.Shift);
        const dialog = dialogWith("Delete 25 files permanently?");
        await until<boolean>(s.c, "the Delete confirmation", `!!(${dialog}) && (${dialog}).getAnimations().length === 0`, (v) => v, ACTION_WAIT_MS);
        await until<string>(s.c, "the focus on Cancel", `document.activeElement.textContent.trim()`, (v) => v === "Cancel");
        await settle(s.c);
        const state = await s.c.evaluate<{ buttons: { text: string; inside: boolean; hit: boolean }[]; list: number; focus: string; scrolled: number }>(`(() => {
          ${INSIDE_WINDOW}
          const d = ${dialog};
          const buttons = [...d.querySelectorAll('button')].map((b) => {
            const r = b.getBoundingClientRect();
            return { text: b.textContent.trim(), inside: inside(r), hit: b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) };
          });
          return { buttons, list: d.querySelector('ul').clientHeight, focus: document.activeElement.textContent.trim(), scrolled: d.scrollTop };
        })()`);
        console.log(`DIALOG ${TASK}: ${js(state)}`);
        expect(state.buttons).toEqual([
          { text: "Cancel", inside: true, hit: true },
          { text: "Delete permanently", inside: true, hit: true },
        ]);
        expect(state.list).toBeGreaterThan(0);
        expect(state.focus).toBe("Cancel");
        // The focus on Cancel must not scroll the title away.
        expect(state.scrolled).toBe(0);
        for (let i = 0; i < 12; i++) for (const params of PAGE_DOWN_KEYS) await s.c.send("Input.dispatchKeyEvent", params);
        const warning = `(() => {
          const d = ${dialog};
          const r = [...d.querySelectorAll('p')].find((p) => p.textContent.trim() === "You cannot undo this.").getBoundingClientRect();
          return r.top >= d.getBoundingClientRect().top && r.bottom <= d.lastElementChild.getBoundingClientRect().top + 1;
        })()`;
        await until<boolean>(s.c, "the last warning above the button row", warning, (v) => v);
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the closed confirmation", `!(${dialog})`, (v) => v);
        expect(files.filter((path) => !existsSync(join(f.repo, path)))).toEqual([]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  test.skipIf(reason !== null)(
    "001 dialog height: Tab in the Remove worktree dialog keeps each check box in the visible part, above the button row",
    async () => {
      const f = buildFiles(GIT!, "dialog-tab");
      const worktree = join(dirname(f.repo), "dialog-tab-wt");
      faGit(GIT!, f.repo, ["worktree", "add", "-q", "-b", "dialog-tab", worktree]);
      writeFileSync(join(worktree, "new.txt"), "new\n");
      const s = await session("dialog-tab", f.repo);
      try {
        const group = `document.querySelector('[data-slot=worktrees-group]')`;
        const heading = `${group}?.querySelector('button[aria-expanded]')`;
        await focusOn(s.c, heading, "the Worktrees heading");
        if ((await s.c.evaluate<string>(`${heading}.getAttribute('aria-expanded')`)) !== "true") await press(s.c, "Enter");
        const list = `${group}?.querySelector('[role=listbox]')`;
        await focusOn(s.c, list, "the Worktrees list");
        const active = `document.getElementById(${list}?.getAttribute('aria-activedescendant') ?? '')?.getAttribute('aria-label') ?? null`;
        for (let i = 0; i < 3 && !(await s.c.evaluate<string | null>(active))?.startsWith("dialog-tab-wt,"); i++) await press(s.c, "ArrowDown");
        await until<string | null>(s.c, "the active linked worktree", active, (v) => v?.startsWith("dialog-tab-wt,") === true);
        await press(s.c, "Delete");
        const dialog = dialogWith("Remove worktree ");
        const boxes = `(${dialog})?.querySelectorAll('input[type=checkbox]').length ?? 0`;
        await until<number>(s.c, "the Remove worktree dialog with both check boxes", boxes, (v) => v === 2, ACTION_WAIT_MS);
        await settle(s.c);
        // One full turn in each direction. An enabled control outside the button row must lie above the row.
        const seen = new Set<string>();
        for (const modifiers of [0, 0, 0, 0, MOD.Shift, MOD.Shift, MOD.Shift, MOD.Shift]) {
          await press(s.c, "Tab", modifiers);
          await settle(s.c);
          const at = await s.c.evaluate<{ name: string; visible: boolean; hit: boolean }>(`(() => {
            ${INSIDE_WINDOW}
            const d = ${dialog};
            const a = document.activeElement;
            const row = d.lastElementChild;
            const r = a.getBoundingClientRect();
            return {
              name: a.type === "checkbox" ? a.closest("label").textContent.trim() : a.textContent.trim(),
              visible: d.contains(a) && inside(r) && r.top >= d.getBoundingClientRect().top && (row.contains(a) || r.bottom <= row.getBoundingClientRect().top),
              hit: a.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)),
            };
          })()`);
          console.log(`TAB ${TASK}: ${js(at)}`);
          expect(at).toEqual({ name: at.name, visible: true, hit: true });
          seen.add(at.name);
        }
        for (const name of ["Delete my uncommitted changes too", "Also delete the branch"]) expect([...seen].some((s) => s.startsWith(name))).toBe(true);
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the closed dialog", `!(${dialog})`, (v) => v);
        expect(existsSync(join(worktree, "new.txt"))).toBe(true);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  test.skipIf(reason !== null)(
    "SC-007, FR-051: Open submodule and Open parent repository each take at most 150 ms more than a normal open of that repository through Recent repositories",
    async () => {
      const w = buildSubmodules(GIT!, "t060-submodule");
      const sub = join(w.sup, "solo");
      const s = await session("submodule", w.sup);
      // Each time is on the page clock, from the Enter keydown to the moment the switcher shows the repository. A MutationObserver records that moment.
      const OPENED = `window.__t060Opened`;
      const armOpened = (label: string) =>
        s.c.evaluate(
          `${OPENED} = null; window.__t060Observer?.disconnect(); window.__t060Observer = new MutationObserver(() => { if (${OPENED} === null && (${switcher}) === ${js(label)}) ${OPENED} = performance.now(); }); window.__t060Observer.observe(document.body, { subtree: true, childList: true, attributes: true }); true`,
        );
      async function opened(repo: string, label: string): Promise<number> {
        await until<string | null>(s.c, `the open ${repo}`, switcher, (v) => v === label, ACTION_WAIT_MS);
        return (await until<number | null>(s.c, `the recorded open of ${repo}`, OPENED, (v) => v !== null))!;
      }
      // A normal open: Ctrl+R, then Enter on the Recent repositories entry of the repository (spec SC-007). An open registers the repository as a recent entry.
      const list = `document.querySelector('[data-history-list]')`;
      const RECENT_FILTER = `document.querySelector('[role=combobox][aria-label="Filter recent repositories"]')`;
      const activeOption = `document.getElementById(${RECENT_FILTER}?.getAttribute('aria-activedescendant') ?? '')?.getAttribute('aria-label') ?? null`;
      async function toRecentEntry(label: string): Promise<void> {
        await focusOn(s.c, list, "the History list");
        for (const params of RECENT_KEYS) await s.c.send("Input.dispatchKeyEvent", params);
        await focusOn(s.c, RECENT_FILTER, "the recent repositories filter");
        await until<boolean>(s.c, `the recent entry ${label}`, `[...document.querySelectorAll('[role=listbox][aria-label="Recent repositories"] [role=option]')].some((e) => e.getAttribute('aria-label') === ${js(label)})`, (v) => v);
        for (let i = 0; i < 8 && (await s.c.evaluate<string | null>(activeOption)) !== label; i++) await press(s.c, "ArrowDown");
        expect(await s.c.evaluate<string | null>(activeOption)).toBe(label);
      }
      // A key open: the time runs from the `timeStamp` of the Enter `keydown`.
      async function keyOpen(target: string, expression: string | null, repo: string): Promise<number> {
        const label = switcherLabel(top(repo));
        if (expression === null) await toRecentEntry(label);
        else await focusOn(s.c, expression, target);
        await armOpened(label);
        await s.c.evaluate(`window.__t060Key = null; window.addEventListener('keydown', (e) => { if (e.key === 'Enter') window.__t060Key = e.timeStamp; }, { capture: true, once: true }); true`);
        await press(s.c, "Enter");
        const end = await opened(repo, label);
        return end - (await until<number | null>(s.c, "the Enter keydown", `window.__t060Key`, (v) => v !== null))!;
      }
      const times = { normalParent: [] as number[], submodule: [] as number[], parentButton: [] as number[], normalSubmodule: [] as number[] };
      try {
        // Each open changes the open repository, so the switcher label marks its end. The session starts on the parent.
        for (let i = 0; i < OPEN_RUNS; i++) {
          times.submodule.push(await keyOpen("the Submodules row solo", `document.querySelector('[data-slot=submodules-group] [role=treeitem][data-path="solo"]')`, sub));
          times.parentButton.push(await keyOpen("the parent button", `document.querySelector('[data-slot=parent-button]')`, w.sup));
          times.normalSubmodule.push(await keyOpen("the recent entry solo", null, sub));
          times.normalParent.push(await keyOpen("the recent entry super", null, w.sup));
        }
        const median = (xs: number[]) => xs.toSorted((a, b) => a - b)[Math.floor(xs.length / 2)]!;
        const report = Object.fromEntries(Object.entries(times).map(([k, v]) => [k, { runs: v.map((ms) => Math.round(ms)), median: Math.round(median(v)) }]));
        console.log(`OBSERVATION ${TASK}: SC-007 open times in ms ${js(report)}, allowance ${OPEN_ALLOWANCE_MS} ms`);
        expect({ submodule: median(times.submodule) <= median(times.normalSubmodule) + OPEN_ALLOWANCE_MS, parent: median(times.parentButton) <= median(times.normalParent) + OPEN_ALLOWANCE_MS }).toEqual({ submodule: true, parent: true });
      } finally {
        await end(s);
      }
    },
    caseTimeout(30 * OPEN_RUNS),
  );

  // ---- T111: the submodule preview (plan.md D19) ----

  const commitIn = (dir: string, message: string) => {
    const file = `${message.replaceAll(" ", "-")}.txt`;
    write(dir, file, `${message}\n`);
    git(dir, ["add", "--", file]);
    git(dir, ["commit", "-q", "--no-verify", "-m", message]);
    return git(dir, ["rev-parse", "HEAD"]).trim();
  };
  // git-status(1) porcelain v2 `1` record, submodule field `S<c><m><u>`: the oracle of each mark (plan.md D19 "Local edits").
  function submoduleMarks(sup: string, paths: string[]): Record<string, string[]> {
    const marks: Record<string, string[]> = {};
    for (const record of git(sup, ["status", "--porcelain=v2", "-z", "--ignore-submodules=none", "--", ...paths]).split("\0")) {
      const m = /^1 \S\S S[C.]([M.])([U.]) \S+ \S+ \S+ \S+ \S+ (.*)$/.exec(record);
      if (m) marks[m[3]!] = [...(m[1] === "M" ? ["modified content"] : []), ...(m[2] === "U" ? ["untracked content"] : [])];
    }
    return marks;
  }

  // `buildSubmodules`, then the commit `moved` takes `solo` and `mid` one commit on. One more commit in each gives two unstaged rows.
  // `solo` also gets an untracked file, so its row has a mark.
  function previewWorld(name: string) {
    const w = buildSubmodules(GIT!, name);
    const dirs = { solo: join(w.sup, "solo"), mid: join(w.sup, "mid") };
    const base = { solo: git(w.sup, ["rev-parse", "HEAD:solo"]).trim(), mid: git(w.sup, ["rev-parse", "HEAD:mid"]).trim() };
    const one = { solo: commitIn(dirs.solo, "t111 solo one"), mid: commitIn(dirs.mid, "t111 mid one") };
    git(w.sup, ["add", "--", "solo", "mid"]);
    git(w.sup, ["commit", "-q", "--no-verify", "-m", "t111 moved"]);
    const moved = git(w.sup, ["rev-parse", "HEAD"]).trim();
    const two = { solo: commitIn(dirs.solo, "t111 solo two"), mid: commitIn(dirs.mid, "t111 mid two") };
    write(dirs.solo, "t111-untracked.txt", "u\n");
    // Spec FR-073: the tag "Submodule" needs a `submodule.<name>.path` entry equal to the path in .gitmodules.
    const named = git(w.sup, ["config", "-z", "--file", ".gitmodules", "--get-regexp", "^submodule\\..*\\.path$"]).split("\0").filter((r) => r !== "").map((r) => r.slice(r.indexOf("\n") + 1));
    expect({ solo: named.includes("solo"), mid: named.includes("mid") }).toEqual({ solo: true, mid: true });
    const marks = submoduleMarks(w.sup, ["solo", "mid"]);
    expect(Object.keys(marks).sort()).toEqual(["mid", "solo"]);
    return { w, base, one, two, moved, marks };
  }

  // 001 plan.md "History graph design": a short ID is the first 12 hex digits.
  const short = (oid: string) => oid.slice(0, 12);
  const previewIn = (scope: string, path: string) => `document.querySelector(${js(`${scope} section[aria-label="Submodule ${path}"]`)})`;
  const COMMIT_SCOPE = "[data-view=commit] [data-section=comparison]";
  const HISTORY_SCOPE = "[data-section=historyDiff]";
  // A preview shows when its Change row holds the text of the finished `readSubmoduleChange` read.
  const previewShown = (scope: string, path: string, change: string) => `[...(${previewIn(scope, path)}?.querySelectorAll('dt') ?? [])].some((dt) => dt.textContent === 'Change' && dt.nextElementSibling?.textContent === ${js(change)})`;
  // Plan D19 "Layout" and "Texts": the heading, the tag, the buttons, each definition term with its value, and the commit lists.
  const previewTexts = (region: string) => `(() => {
    const r = ${region};
    if (!r) return null;
    const value = (term) => [...r.querySelectorAll('dt')].find((dt) => dt.textContent === term)?.nextElementSibling ?? null;
    const commit = value('Commit');
    return {
      heading: r.querySelector('h2')?.textContent ?? null,
      tag: r.querySelector('.badge')?.textContent ?? null,
      buttons: [...r.querySelectorAll('button')].map((b) => b.textContent.trim()),
      terms: [...r.querySelectorAll('dt')].map((dt) => dt.textContent),
      commit: commit && { ids: [...commit.querySelectorAll('code')].map((c) => c.textContent), arrow: commit.querySelector('[aria-hidden=true]')?.textContent ?? null, spoken: commit.querySelector('.sr-only')?.textContent ?? null },
      change: value('Change')?.textContent ?? null,
      work: value('Working tree')?.textContent ?? null,
      lists: [...r.querySelectorAll('h3')].map((h) => ({ heading: h.textContent, items: [...h.parentElement.querySelectorAll('li')].map((li) => ({ id: li.querySelector('code')?.textContent ?? null, subject: li.querySelector('.truncate')?.textContent ?? null })) })),
    };
  })()`;
  // Plan D19 "Working tree row": the marks joined by ", ", or "No local edits.".
  const workText = (marks: string[]) => (marks.length === 0 ? "No local edits." : marks.join(", "));

  // The time from the `timeStamp` of the next keydown to the first animation frame in which `check` holds, on the page clock.
  async function keyToFrame(c: Cdp, check: string, act: () => Promise<void>): Promise<number> {
    await c.evaluate(`(() => {
      window.__t111 = null;
      if (${check}) return (window.__t111 = { ok: false, why: 'the check held before the key', ms: null }), true;
      const armed = performance.now();
      let start = null;
      const onKey = (e) => { if (start === null) start = e.timeStamp; };
      addEventListener('keydown', onKey, { capture: true });
      const step = () => {
        const now = performance.now();
        if (start !== null && (${check})) {
          removeEventListener('keydown', onKey, { capture: true });
          return void (window.__t111 = start >= armed ? { ok: true, why: null, ms: now - start } : { ok: false, why: 'the key came before arm', ms: null });
        }
        if (now - armed > ${ACTION_WAIT_MS}) {
          removeEventListener('keydown', onKey, { capture: true });
          return void (window.__t111 = { ok: false, why: 'the check did not hold within the limit', ms: null });
        }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
      return true;
    })()`);
    await act();
    const r = (await until<{ ok: boolean; why: string | null; ms: number | null } | null>(c, "the timed key", "window.__t111", (v) => v !== null, ACTION_WAIT_MS + 5_000))!;
    if (!r.ok || r.ms === null) throw new Error(`a timed key is not valid: ${js(r)}`);
    return r.ms;
  }

  // Alternates the selection between `mid` (ArrowUp) and `solo` (ArrowDown). Only the `solo` selections count, after one warm-up run.
  // Each row has its own read key, so each selection waits for its own `readSubmoduleChange` (SubmodulePreview.tsx `useSubmoduleChange`).
  async function previewTimes(c: Cdp, scope: string, change: string): Promise<number[]> {
    const times: number[] = [];
    for (let run = 0; run <= PREVIEW_RUNS; run++) {
      await keyToFrame(c, previewShown(scope, "mid", change), () => press(c, "ArrowUp"));
      const ms = await keyToFrame(c, previewShown(scope, "solo", change), () => press(c, "ArrowDown"));
      if (run > 0) times.push(ms);
    }
    const median = times.toSorted((a, b) => a - b);
    const m = (median[PREVIEW_RUNS / 2 - 1]! + median[PREVIEW_RUNS / 2]!) / 2;
    console.log(`OBSERVATION ${TASK}: T111 SC-012 ${scope} preview after the selection: runs ${js(times.map((t) => Math.round(t * 10) / 10))} ms, median ${m.toFixed(1)} ms, budget ${SUBMODULE_PREVIEW_MS} ms`);
    return [m, ...times];
  }

  // Plan D19 "Keyboard": Open submodule is the one Tab stop of the preview, and F6 reaches the preview after the file lists.
  async function toOpenSubmodule(c: Cdp, region: string): Promise<void> {
    const button = `[...((${region})?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Open submodule')`;
    for (let i = 0; i < 8 && !(await c.evaluate<boolean>(`document.activeElement === (${button})`)); i++) {
      await press(c, (await c.evaluate<boolean>(`!!(${region})?.contains(document.activeElement)`)) ? "Tab" : "F6");
    }
    await until<boolean>(c, "the focus on Open submodule", `document.activeElement === (${button})`, (v) => v);
  }

  // T174, 004 plan.md D15 "Text selection": the computed `user-select` of the preview texts and of Open submodule.
  const userSelects = (region: string) => `(() => {
    const style = (e) => (e ? getComputedStyle(e).userSelect : null);
    const r = ${region};
    return { code: style(r.querySelector('dd code')), subject: style(r.querySelector('li .truncate')), button: style([...r.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open submodule')) };
  })()`;
  const SELECTABLE = { code: "text", subject: "text", button: "none" };

  async function previewContrast(c: Cdp, region: string, extra: [string, string][]): Promise<void> {
    const value = (term: string) => `[...(${region}).querySelectorAll('dt')].find((dt) => dt.textContent === ${js(term)})`;
    for (const scheme of ["dark", "light", "forced"] as const) {
      await emulate(c, scheme);
      await contrast(c, scheme, [
        ["preview heading", `(${region}).querySelector('h2')`],
        ["Submodule tag", `(${region}).querySelector('.badge')`],
        ["Open submodule button", `[...(${region}).querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open submodule')`],
        ["term Commit", value("Commit")],
        ["Commit IDs", `${value("Commit")}.nextElementSibling.querySelector('code')`],
        ["Change text", `${value("Change")}.nextElementSibling`],
        ["New commits heading", `(${region}).querySelector('h3')`],
        ["commit list ID", `(${region}).querySelector('li code')`],
        ["commit list subject", `(${region}).querySelector('li .truncate')`],
        ...extra,
      ]);
    }
    await c.send("Emulation.setEmulatedMedia", { features: [] });
    await settle(c);
  }

  test.skipIf(reason !== null)(
    "T111 FR-067, FR-074, SC-010, SC-012 by keyboard: a submodule row of Changes shows the preview texts, the UIA names, visible focus, a text contrast of at least 4.5:1 in Dark, Light, and forced colors, and the preview within 400 ms (median of 10)",
    async () => {
      const f = previewWorld("t111-changes");
      const s = await session("t111-changes", f.w.sup);
      try {
        await toCommitView(s.app.pid);
        const row = (path: string) => changesRow(path);
        await focusOn(s.c, `document.querySelector('[data-file-tree=changes] [role=treeitem]')`, "the first Changes row");
        await press(s.c, "Home");
        for (let i = 0; i < 8 && !(await s.c.evaluate<boolean>(`document.activeElement === (${changesRow("solo")})`)); i++) await press(s.c, "ArrowDown");
        await until<string | null>(s.c, "the selected solo row", `(${changesRow("solo")})?.getAttribute('aria-selected') ?? null`, (v) => v === "true");
        const region = previewIn(COMMIT_SCOPE, "solo");
        await until<boolean>(s.c, "the solo preview", previewShown(COMMIT_SCOPE, "solo", "1 new commit"), (v) => v, ACTION_WAIT_MS);
        await until<string | null>(s.c, "the Working tree row", `(${previewTexts(region)})?.work ?? null`, (v) => v === workText(f.marks.solo!), ACTION_WAIT_MS);
        // An unstaged row: old is the index side `hI`, new is the submodule HEAD (plan.md D19 "Old and new IDs").
        expect(await s.c.evaluate(previewTexts(region))).toEqual({
          heading: "solo",
          tag: "Submodule",
          buttons: ["Open submodule"],
          terms: ["Commit", "Change", "Working tree"],
          commit: { ids: [short(f.one.solo), short(f.two.solo)], arrow: " → ", spoken: " to " },
          change: "1 new commit",
          work: workText(f.marks.solo!),
          lists: [{ heading: "New commits", items: [{ id: short(f.two.solo), subject: "t111 solo two" }] }],
        });
        expect(await s.c.evaluate(userSelects(region))).toEqual(SELECTABLE);
        // Plan D19 "Row accessible name". `find` fails unless a UIA element has that exact Name.
        const soloName = ["solo, submodule, modified", "new commits", ...f.marks.solo!].join(", ");
        const midName = ["mid, submodule, modified", ...f.marks.mid!].join(", ");
        expect(await s.c.evaluate<string | null>(`(${changesRow("solo")}).getAttribute('aria-label')`)).toBe(soloName);
        for (const [name, type] of [[soloName, ControlType.TreeItem], [midName, ControlType.TreeItem], ["Submodule solo", undefined], ["Open submodule", ControlType.Button]] as const) {
          await uia(s.app.pid, name, type, () => {});
        }
        expect(await unnamed(s.c, region)).toEqual([]);
        expect(focusVisible(await s.c.evaluate(FOCUS_STYLE))).toBe(true);
        const marks = `(${changesRow("solo")}).querySelector('[data-slot=submodule-marks]')`;
        const rowChange = `[...(${changesRow("solo")}).querySelectorAll('span')].find((e) => e.textContent === '1 new commit')`;
        await previewContrast(s.c, region, [
          ["term Working tree", `[...(${region}).querySelectorAll('dt')].find((dt) => dt.textContent === 'Working tree')`],
          ["row Change text", rowChange],
          ...(f.marks.solo!.length === 0 ? [] : ([["row marks", marks]] as [string, string][])),
        ]);
        await toOpenSubmodule(s.c, region);
        expect(focusVisible(await s.c.evaluate(FOCUS_STYLE))).toBe(true);
        for (const scheme of ["dark", "light", "forced"] as const) {
          await emulate(s.c, scheme);
          expect({ scheme, visible: focusVisible(await s.c.evaluate(FOCUS_STYLE)) }).toEqual({ scheme, visible: true });
        }
        await s.c.send("Emulation.setEmulatedMedia", { features: [] });
        // Spec SC-012: the timing runs from the row list.
        await focusOn(s.c, changesRow("solo"), "the solo row");
        const [m] = await previewTimes(s.c, COMMIT_SCOPE, "1 new commit");
        expect(m!).toBeLessThanOrEqual(SUBMODULE_PREVIEW_MS);
      } finally {
        await end(s);
      }
    },
    caseTimeout(40 + 4 * PREVIEW_RUNS),
  );

  test.skipIf(reason !== null)(
    "T111 FR-010, FR-069, SC-010, SC-012 by keyboard: a submodule row of Changed files in History shows the preview texts without the Working tree row, the UIA names, visible focus, a text contrast of at least 4.5:1 in Dark, Light, and forced colors, and the preview within 400 ms (median of 10)",
    async () => {
      const f = previewWorld("t111-history");
      const s = await session("t111-history", f.w.sup);
      try {
        const list = `document.querySelector('[data-history-list]')`;
        const activeRow = `document.getElementById(${list}.getAttribute('aria-activedescendant'))?.dataset.rowId ?? null`;
        await focusOn(s.c, list, "the History list");
        await press(s.c, "Home");
        for (let i = 0; i < 20 && (await s.c.evaluate<string | null>(activeRow)) !== f.moved; i++) await press(s.c, "ArrowDown");
        expect(await s.c.evaluate<string | null>(activeRow)).toBe(f.moved);
        await until<string | null>(s.c, "the Changed files heading", CHANGED_HEADING, (v) => v === "Changed files (2)", ACTION_WAIT_MS);
        await openChanges(s.c);
        for (let i = 0; i < 6 && (await s.c.evaluate<Active>(ACTIVE)).section !== "changedFiles"; i++) await press(s.c, "F6");
        expect((await s.c.evaluate<Active>(ACTIVE)).section).toBe("changedFiles");
        const tree = `document.querySelector('[data-section=changedFiles] [role=tree]')`;
        const item = (name: string) => `[...${tree}.querySelectorAll('[role=treeitem]')].find((e) => e.getAttribute('aria-label') === ${js(name)})`;
        // Plan.md D3 "File row name": "<name>, submodule, <status>".
        const soloName = "solo, submodule, modified";
        const midName = "mid, submodule, modified";
        await focusOn(s.c, `${tree}.querySelector('[role=treeitem][aria-selected=true]')`, "the selected changed file");
        await press(s.c, "Home");
        for (let i = 0; i < 4 && !(await s.c.evaluate<boolean>(`document.activeElement === (${item(soloName)})`)); i++) await press(s.c, "ArrowDown");
        await until<string | null>(s.c, "the selected solo row", `(${item(soloName)})?.getAttribute('aria-selected') ?? null`, (v) => v === "true");
        const region = previewIn(HISTORY_SCOPE, "solo");
        await until<boolean>(s.c, "the solo preview", previewShown(HISTORY_SCOPE, "solo", "1 new commit"), (v) => v, ACTION_WAIT_MS);
        // A History row: the two object IDs of its raw record with mode 160000 (plan.md D19 "Old and new IDs").
        expect(await s.c.evaluate(previewTexts(region))).toEqual({
          heading: "solo",
          tag: "Submodule",
          buttons: ["Open submodule"],
          terms: ["Commit", "Change"],
          commit: { ids: [short(f.base.solo), short(f.one.solo)], arrow: " → ", spoken: " to " },
          change: "1 new commit",
          work: null,
          lists: [{ heading: "New commits", items: [{ id: short(f.one.solo), subject: "t111 solo one" }] }],
        });
        expect(await s.c.evaluate(userSelects(region))).toEqual(SELECTABLE);
        for (const [name, type] of [[soloName, ControlType.TreeItem], [midName, ControlType.TreeItem], ["Submodule solo", undefined], ["Open submodule", ControlType.Button]] as const) {
          await uia(s.app.pid, name, type, () => {});
        }
        expect(await unnamed(s.c, region)).toEqual([]);
        expect(focusVisible(await s.c.evaluate(FOCUS_STYLE))).toBe(true);
        await previewContrast(s.c, region, []);
        await toOpenSubmodule(s.c, region);
        for (const scheme of ["dark", "light", "forced"] as const) {
          await emulate(s.c, scheme);
          expect({ scheme, visible: focusVisible(await s.c.evaluate(FOCUS_STYLE)) }).toEqual({ scheme, visible: true });
        }
        await s.c.send("Emulation.setEmulatedMedia", { features: [] });
        await focusOn(s.c, item(soloName), "the solo row");
        const [m] = await previewTimes(s.c, HISTORY_SCOPE, "1 new commit");
        expect(m!).toBeLessThanOrEqual(SUBMODULE_PREVIEW_MS);
      } finally {
        await end(s);
      }
    },
    caseTimeout(40 + 4 * PREVIEW_RUNS),
  );

  // ---- T120: submodule staging (plan.md D20) ----

  const FILE_ALLOW = ["-c", "protocol.file.allow=always"];
  const listing = (repo: string) => git(repo, ["ls-files", "-z", "--stage"]);
  // A `ls-files -z --stage` record is `<mode> SP <object> SP <stage> TAB <path>`.
  const entryOf = (list: string, path: string) => list.split("\0").find((r) => r.endsWith(`\t${path}`)) ?? null;
  let copies = 0;
  // Git's own commands on a disposable copy, and the `ls-files -z --stage` bytes after them (plan.md D20 "Oracle facts").
  function oracle(repo: string, steps: string[][]): string {
    const copy = join(fixtureDir(`t120-oracle-${++copies}`), "repo");
    cpSync(repo, copy, { recursive: true });
    for (const args of steps) git(copy, args);
    return listing(copy);
  }

  // As tests/git/file-publish.test.ts `world` (T118): a library with one commit, and a superproject with the submodules `sub` and `edit` at that commit.
  // Then `sub` moves one commit, `edit` gets only local edits, and `base.txt` changes. The oracles run before the app starts.
  function stageWorld(name: string) {
    const root = fixtureDir(name);
    const lib = join(root, "lib");
    const sup = join(root, "super");
    for (const dir of [lib, sup]) {
      mkdirSync(dir);
      git(dir, ["init", "-q", "-b", "main"]);
    }
    const lone = commitIn(lib, "t120 lib one");
    commitIn(sup, "base");
    for (const path of ["sub", "edit"]) git(sup, [...FILE_ALLOW, "submodule", "add", "-q", "--", lib, path]);
    git(sup, ["commit", "-q", "--no-verify", "-m", "t120 submodules"]);
    const old = git(sup, ["rev-parse", "HEAD:sub"]).trim();
    expect(old).toBe(lone);
    const moved = commitIn(join(sup, "sub"), "t120 sub moved");
    write(sup, "base.txt", "changed\n");
    write(join(sup, "edit"), "t120-lib-one.txt", "edited\n");
    write(join(sup, "edit"), "t120-untracked.txt", "u\n");
    // Plan.md D20 "Status facts": the snapshot holds `SC..` for the moved gitlink and no record for `edit`.
    const records = git(sup, ["status", "--porcelain=v2", "-z", "--ignore-submodules=dirty"])
      .split("\0")
      .map((r) => /^1 (\S\S) (\S{4}) \S+ \S+ \S+ \S+ \S+ (.*)$/.exec(r))
      .filter((m) => m !== null)
      .map((m) => `${m[1]} ${m[2]} ${m[3]}`);
    expect(records.sort()).toEqual([".M N... base.txt", ".M SC.. sub"]);
    const marks = submoduleMarks(sup, ["edit"]).edit!;
    expect(marks).toEqual(["modified content", "untracked content"]);
    const before = listing(sup);
    const staged = oracle(sup, [["--literal-pathspecs", "add", "--", "sub"]]);
    const restored = oracle(sup, [["--literal-pathspecs", "add", "--", "sub"], ["--literal-pathspecs", "restore", "--staged", "--", "sub"]]);
    const all = oracle(sup, [["add", "-A"]]);
    expect({ staged: entryOf(staged, "sub"), restored, allSub: entryOf(all, "sub"), allEdit: entryOf(all, "edit") }).toEqual({ staged: `160000 ${moved} 0\tsub`, restored: before, allSub: `160000 ${moved} 0\tsub`, allEdit: entryOf(before, "edit") });
    expect(entryOf(all, "base.txt")).not.toBe(entryOf(before, "base.txt"));
    return { sup, old, moved, marks, before, staged, restored, all };
  }

  // UIA_E_ELEMENTNOTAVAILABLE: a render replaced the element.
  const UIA_E_ELEMENTNOTAVAILABLE = 0x8004_0201;
  // Polls the UIA IsEnabled of the named button until it equals `want`. Then `act` runs on that element. Each poll finds the element again.
  async function buttonState(pid: number, name: string, want: boolean, act?: (element: Element) => void): Promise<void> {
    let last: boolean | null = null;
    for (const end = performance.now() + ACTION_WAIT_MS; ; await Bun.sleep(50)) {
      try {
        const done = await uia(pid, name, ControlType.Button, (element) => {
          last = isEnabled(element);
          if (last !== want) return false;
          act?.(element);
          return true;
        });
        if (done) return;
      } catch (error) {
        if (!(error instanceof UiaError && error.hresult === UIA_E_ELEMENTNOTAVAILABLE)) throw error;
      }
      if (performance.now() >= end) throw new Error(`the button ${js(name)} has IsEnabled ${last}, not ${want}, after ${ACTION_WAIT_MS} ms`);
    }
  }
  // The listing of the parent index after an app action, polled until it equals `expected` or the bound ends.
  async function indexListing(repo: string, expected: string): Promise<string> {
    let now = listing(repo);
    for (const end = performance.now() + ACTION_WAIT_MS; now !== expected && performance.now() < end; now = listing(repo)) await Bun.sleep(100);
    return now;
  }
  const stagedRow = (name: string) => changesRow(name).replace("[data-file-tree=changes]", "[data-file-tree=staged]");
  const fileRowLabels = (list: string) => `[...document.querySelectorAll('[data-file-tree=${list}] [role=treeitem]:not([data-section-row])')].map((e) => e.getAttribute('aria-label'))`;

  test.skipIf(reason !== null)(
    "T120 FR-077 to FR-082, SC-010, SC-013 by keyboard: Space stages a moved submodule, its row button unstages it, and Stage all changes stages it with a modified file while a submodule with only local edits stays in Changes; the index equals Git's own add, restore --staged, and add -A",
    async () => {
      const f = stageWorld("t120-stage");
      const s = await session("t120-stage", f.sup);
      try {
        const ipc = await watchIpc(s.c);
        await toCommitView(s.app.pid);
        // The `edit` row comes with the submodule work read, after the rows of the status read. It moves the other rows.
        await until<boolean>(s.c, "the edit row", `!!(${changesRow("edit")})`, (v) => v, ACTION_WAIT_MS);
        await focusOn(s.c, `document.querySelector('[data-file-tree=changes] [role=treeitem]')`, "the first Changes row");
        await press(s.c, "Home");
        for (let i = 0; i < 8 && !(await s.c.evaluate<boolean>(`document.activeElement === (${changesRow("sub")})`)); i++) await press(s.c, "ArrowDown");
        await until<string | null>(s.c, "the selected sub row", `(${changesRow("sub")})?.getAttribute('aria-selected') ?? null`, (v) => v === "true");
        // Plan.md D20 "Preview equality": Stage file waits for the preview `new` ID. An unstaged row shows `hI`, then the submodule HEAD.
        const region = previewIn(COMMIT_SCOPE, "sub");
        await until<string[] | null>(s.c, "the sub preview Commit row", `(${previewTexts(region)})?.commit?.ids ?? null`, (v) => js(v) === js([short(f.old), short(f.moved)]), ACTION_WAIT_MS);
        await buttonState(s.app.pid, STAGE_FILE_BAR, true);
        await buttonState(s.app.pid, rowStage("sub"), true);
        // The reason line always mounts, so its text is the fact.
        expect(await s.c.evaluate<string>(`(${region}).querySelector('[data-slot="reason-line"]').innerText.trim()`)).toBe("");
        // The page does not repeat a read that ends BUSY, so Stage file would stay unavailable.
        const busy: string[] = [];
        for (const command of new Set(ipc.calls().map((call) => call.command))) for (const call of ipc.finished(command)) if ((await ipc.body<{ code?: string } | null>(call))?.code === "BUSY") busy.push(command);
        expect(busy).toEqual([]);
        for (const params of SPACE_KEYS) await s.c.send("Input.dispatchKeyEvent", params);
        console.log(`KEY ${TASK}: Space mods=0`);

        // Spec SC-013: Stage file equals `git add -- sub` on a copy.
        const afterStage = await indexListing(f.sup, f.staged);
        expect(afterStage).toBe(f.staged);
        expect(entryOf(afterStage, "sub")).toBe(`160000 ${f.moved} 0\tsub`);
        await until<boolean>(s.c, "the sub row in Staged", `!!(${stagedRow("sub")}) && !(${changesRow("sub")})`, (v) => v, ACTION_WAIT_MS);

        // Spec FR-080: the row button of the staged row unstages it, as `git restore --staged -- sub` on a copy does.
        await focusOn(s.c, stagedRow("sub"), "the staged sub row");
        await buttonState(s.app.pid, rowUnstage("sub"), true, invoke);
        expect(await indexListing(f.sup, f.restored)).toBe(f.restored);
        await until<boolean>(s.c, "the sub row back in Changes", `!!(${changesRow("sub")}) && !(${stagedRow("sub")})`, (v) => v, ACTION_WAIT_MS);

        // Spec FR-075, FR-082: the row with only local edits keeps an unavailable Stage button.
        const editName = ["edit, submodule, modified", ...f.marks].join(", ");
        await focusOn(s.c, changesRow("edit"), "the edit row");
        expect(await s.c.evaluate<string | null>(`(${changesRow("edit")}).getAttribute('aria-label')`)).toBe(editName);
        await buttonState(s.app.pid, rowStage("edit"), false);

        // Spec FR-081, SC-013: Stage all changes equals `git add -A` on a copy. The edit row stays in Changes with its marks.
        await buttonState(s.app.pid, STAGE_ALL, true, invoke);
        expect(await indexListing(f.sup, f.all)).toBe(f.all);
        await until<boolean>(s.c, "base.txt and sub in Staged", `!!(${stagedRow("base.txt")}) && !!(${stagedRow("sub")})`, (v) => v, ACTION_WAIT_MS);
        expect(await s.c.evaluate<(string | null)[]>(fileRowLabels("changes"))).toEqual([editName]);
        expect(await s.c.evaluate<string | null>(`(${changesRow("edit")}).querySelector('[data-slot=submodule-marks]')?.textContent ?? null`)).toBe(f.marks.join(", "));
        await uia(s.app.pid, editName, ControlType.TreeItem, () => {});
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  // 004 T188: Update submodules would move a submodule that is ahead back to its recorded commit.
  test.skipIf(reason !== null)(
    "004 T188: with one submodule ahead of its recorded commit and two behind it, the submodule notice counts only the two behind",
    async () => {
      const root = fixtureDir("t188-notice");
      const lib = join(root, "lib");
      const sup = join(root, "super");
      for (const dir of [lib, sup]) {
        mkdirSync(dir);
        git(dir, ["init", "-q", "-b", "main"]);
      }
      const old = commitIn(lib, "t188 one");
      commitIn(lib, "t188 two");
      for (const path of ["ahead", "behind-a", "behind-b"]) git(sup, [...FILE_ALLOW, "submodule", "add", "-q", "--", lib, path]);
      git(sup, ["commit", "-q", "--no-verify", "-m", "t188 submodules"]);
      commitIn(join(sup, "ahead"), "t188 three");
      for (const path of ["behind-a", "behind-b"]) git(join(sup, path), ["switch", "-q", "--detach", old]);
      // git-status(1) porcelain v2: `SC..` marks each checked-out commit that is not the recorded one.
      expect(git(sup, ["status", "--porcelain=v2", "-z"]).split("\0").filter((r) => r !== "").map((r) => [r.split(" ")[2], r.split(" ").at(-1)])).toEqual([["SC..", "ahead"], ["SC..", "behind-a"], ["SC..", "behind-b"]]);
      const s = await session("t188-notice", sup);
      try {
        // SubmoduleNotice.tsx keeps a moved submodule out of the count until the relation read answers. One read answers all, so the first text is the final one.
        const text = await until<string | null>(s.c, "the submodule notice", "document.querySelector('[data-slot=submodule-notice] > span:not([data-icon])')?.textContent ?? null", (v) => v !== null, ACTION_WAIT_MS);
        expect(text).toBe("Some submodules are not initialized or not at their recorded commit. Count: 2.");
      } finally {
        await end(s);
      }
    },
    caseTimeout(12),
  );
});
