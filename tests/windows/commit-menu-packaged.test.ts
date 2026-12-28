// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 010 T017: the History commit menu in the installed package. Spec FR-010, FR-014, FR-020, FR-044, SC-009; research.md R5 U2. `Local: package`.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the pointer.
// A right-click is the UIA ShowContextMenu call, which Chromium sends to the page as a `contextmenu` event (uia.ts `showContextMenu`).
// Dark and Light are the System theme under the CDP `prefers-color-scheme` emulation. Forced colors is the CDP `forced-colors` emulation, not a Windows contrast theme.
// Each expected text is a plan.md D11 text. Each expected Git result comes from Git's own command on a copy.
// Control: let `AlertConfirm` focus the danger button first; the Hard Cancel focus case must fail.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { sha256 } from "../git/git-oracle";
import { processEntries } from "../git/win32";
import { printOrigin } from "../origin";
import { assertTextScale, connectPage, freePort, INSIDE_WINDOW, keyEvents, MOD, stillPicture, watchIpc, type Cdp, type IpcLog } from "./cdp";
import { decodePng, formatMeasurement, measure, THRESHOLD } from "./contrast";
import { appEnv, descendants, findInstalledApp, HISTORY_VIEW, HOOK_LIMIT_MS, PROBE_TIMEOUT_MS, readAppFolder, selectGit, startInstalledApp, WAIT_MS, waitExit, windowsTextSize, type OwnedProcess } from "./installed-app";
import { close, ControlType, expand, find, findAll, foregroundSkip, hasKeyboardFocus, invoke, isEnabled, MAX_CALL_MS, MAX_WAIT_MS, setValue, showContextMenu, UiaError, waitFocus, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts", "./contrast.ts"]) printOrigin(helper, import.meta.dir);
// The package under test holds these sources. The `ORIGIN` line of `findInstalledApp` names the installed binary and its SHA-256.
for (const source of ["../../src/frontend/history/CommitActions.tsx", "../../src/frontend/history/commit-texts.ts", "../../src/frontend/history/HistoryList.tsx", "../../src/frontend/changes/RevertConfirm.tsx", "../../src/frontend/branches/BranchActions.tsx", "../../src/frontend/rebase/RebaseEditor.tsx", "../../src/frontend/rebase/texts.ts", "../../src/frontend/sync/ConflictActions.tsx", "../../src/frontend/sync/conflict-texts.ts"]) printOrigin(source, import.meta.dir);

const TASK = "T017";
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const caseTimeout = (steps: number) => steps * STEP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS;
const KEY_WAIT_MS = 10_000;
// A review, a run, and its reconcile reads.
const ACTION_WAIT_MS = 30_000;
// One keyboard walk ends after this many presses.
const WALK = 40;
// Spec FR-014 and SC-009: the Windows text sizes of the check.
const SCALES = [150, 225] as const;

// ---- App texts (plan.md D11, src/frontend/history/commit-texts.ts) ----

const OPEN_FOLDER = "Open folder… (Ctrl+O)";
// src/frontend/status/OperationStatus.tsx `shortId`: the first 12 hex digits.
const short = (oid: string) => oid.slice(0, 12);
const MENU_NAME = (oid: string) => `Actions for commit ${short(oid)}`;
const ITEM_CHECKOUT = "Check out this commit (detached HEAD)…";
const ITEM_BRANCH = "Create branch here…";
const ITEM_TAG = "Create tag here…";
const ITEM_PICK = "Cherry-pick commit…";
const ITEM_REVERT = "Revert commit…";
const ITEM_RESET = "Reset current branch (main) to here…";
// Feature 023 spec FR-001.
const ITEM_REBASE = "Rebase current branch (main) interactively onto here…";
const ITEM_COPY = "Copy commit ID";
// Feature 024 plan.md D11: with no bisect running, the Bisect group shows the two start items.
const ITEM_START_BAD = "Start bisect: mark as bad…";
const ITEM_START_GOOD = "Start bisect: mark as good…";
// Feature 026 spec FR-002: its own group, just before Copy commit ID.
const ITEM_FIND = "Find in files…";
// Feature 016 spec FR-030: the Compare group follows Bisect. With no mark, Compare with marked commit has no short ID.
const ITEM_MARK = "Mark for comparison";
const ITEM_CMP_MARKED = "Compare with marked commit";
const ITEM_CMP_WORKTREE = "Compare with working tree";
const ITEM_FIXUP = "Create fixup commit";
const GROUPS = [[ITEM_CHECKOUT, ITEM_BRANCH, ITEM_TAG], [ITEM_PICK, ITEM_REVERT, ITEM_FIXUP, "Create squash commit"], [ITEM_RESET, ITEM_REBASE], [ITEM_START_BAD, ITEM_START_GOOD], [ITEM_MARK, ITEM_CMP_MARKED, ITEM_CMP_WORKTREE], [ITEM_FIND], [ITEM_COPY]];
const CHECKOUT_TITLE = (oid: string) => `Check out commit ${short(oid)}?`;
const CHECKOUT_BUTTON = "Check out";
const CHECKOUT_DONE = (oid: string) => `Checked out ${short(oid)}. HEAD is detached.`;
const TAG_TITLE = (oid: string) => `Create tag at ${short(oid)}`;
const TAG_BUTTON = "Create tag";
const TAG_DONE = (name: string, oid: string) => `Created tag ${name} at ${short(oid)}.`;
const RESET_TITLE = (oid: string) => `Reset main to ${short(oid)}?`;
const RESET_BUTTON = "Reset";
const HARD_BUTTON = "Reset hard…";
const HARD_TITLE = (oid: string) => `Reset main hard to ${short(oid)}?`;
const HARD_CONFIRM = "Reset hard";
const RESET_DONE = (oid: string) => `Reset main to ${short(oid)}.`;
const PICK_TITLE = (oid: string) => `Cherry-pick ${short(oid)} to main?`;
const PICK_BUTTON = "Cherry-pick";
const PICK_DONE = (oid: string) => `Cherry-picked ${short(oid)} to main.`;
// Feature 017 FR-051: commit-texts.ts `SEVERAL`.
const SEVERAL_MENU = (count: number) => `Actions for ${count} commits`;
const SEVERAL_ITEM = (count: number) => `Cherry-pick ${count} commits…`;
const SEVERAL_COPY = "Copy commit IDs";
const SELECT_ONE = "Select one commit.";
const SEVERAL_TITLE = (count: number) => `Cherry-pick ${count} commits to main?`;
const SEVERAL_ORDER = (oids: string[]) => `Git applies the commits oldest first: ${oids.map(short).join(", ")}.`;
const PICK_CONFLICT = "The cherry-pick stopped with 1 conflicted file. Resolve it, then select Continue in the Notices band.";
const ABORT_PICK = "Abort cherry-pick";
// src/frontend/sync/conflict-texts.ts `IGNORED`. The question gives the count, not the name.
const ABORT_IGNORED = "Git replaces 1 ignored file with a tracked file.";
// Feature 023: src/frontend/rebase/texts.ts.
const REBASE_DONE = (from: string, to: string) => `Rebased main. It moved from ${short(from)} to ${short(to)}. The reflog keeps the old commits.`;
const DISCARD_TITLE = "Discard your changes to the list?";
const MISSING = (oid: string) => `The new message of ${short(oid)} may be missing.`;
// src-tauri/src/dialogs.rs `TRUST_INSTRUCTION` and its approve button.
const TRUST_MAIN = "Do you trust this repository?";
const TRUST = "Trust";
const COMMIT_BUTTON = "Commit (Ctrl+Enter)";
// Feature 018 FR-024.
const NO_DEFAULT_BRANCH = "Arbareto does not know the default branch of origin. Run this command: git remote set-head origin --auto";
// src/frontend/changes/revert-text.ts `NO_UNDO`.
const NO_UNDO = "You cannot undo this.";

// ---- CDP keys ----

async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  for (const params of keyEvents(name, modifiers, { typed: true })) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: ${name} mods=${modifiers}`);
}

const js = (value: unknown) => JSON.stringify(value);
async function until<T>(c: Cdp, what: string, expression: string, done: (value: T) => boolean, ms = KEY_WAIT_MS): Promise<T> {
  const value = await c.poll<T>(expression, done, ms);
  if (!done(value)) throw new Error(`${what} did not happen within ${ms} ms: ${js(value)} ${js(await c.evaluate<unknown>(FACTS).catch((e) => String(e)))}`);
  return value;
}
// The page waits for the end of every running animation, then for one frame. A closed Base UI popup stays in the DOM until its exit animation ends.
const settle = (c: Cdp) => c.evaluate(`Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))).then(() => new Promise((done) => requestAnimationFrame(() => done(true))))`);

const open = (selector: string) => `[...document.querySelectorAll(${js(selector)})].filter((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))`;
const MENU = `${open("[role=menu]")}[0]`;
const popover = (title: string) => `${open("[data-slot=popover-content]")}.find((p) => p.textContent.includes(${js(title)}))`;
const dialogWith = (title: string) => `${open("[role=alertdialog],[role=dialog]")}.find((d) => d.textContent.includes(${js(title)}))`;
const nothingOpen = `${open("[role=menu]")}.length === 0 && ${open("[data-slot=popover-content]")}.length === 0 && ${open("[role=alertdialog],[role=dialog]")}.length === 0`;
const enabledButton = (scope: string, text: string) => `[...((${scope})?.querySelectorAll('button') ?? [])].some((b) => b.textContent.trim() === ${js(text)} && !b.disabled && b.getAttribute('aria-disabled') !== 'true')`;
const buttonIn = (scope: string, text: string) => `[...((${scope})?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === ${js(text)})`;
const reviewed = (title: string, button: string) => `!!(${popover(title)}) && (!!(${popover(title)}).querySelector('[role=alert]') || ${enabledButton(popover(title), button)})`;
const menuItem = (label: string) => `[...((${MENU})?.querySelectorAll('[role=menuitem]') ?? [])].find((i) => i.querySelector('[data-slot=menu-label]')?.textContent === ${js(label)})`;
const list = `document.querySelector('[data-history-list]')`;
const selectedRow = `(document.querySelector('[data-history-list] [role=option][aria-selected=true]')?.dataset.rowId ?? null)`;
const headRow = `(document.querySelector('[data-history-list] [role=option] .badge')?.closest('[role=option]')?.dataset.rowId ?? null)`;
const rowById = (oid: string) => `document.querySelector('[data-history-list] [role=option][data-row-id="${oid}"]')`;
// OperationStatus.tsx footer: the workbench notice cell (the 004 switch outcome) and the operation line (every other outcome) are `role=status` cells.
const statusTexts = `[...(document.querySelector('[data-slot=status-region] footer')?.querySelectorAll('[role=status]') ?? [])].map((e) => e.textContent.trim())`;
const GROUP_LABELS = `[...((${MENU})?.querySelectorAll('[data-slot=dropdown-menu-group]') ?? [])].map((g) => [...g.querySelectorAll('[role=menuitem]')].map((i) => i.querySelector('[data-slot=menu-label]')?.textContent ?? null))`;
// Every item has its icon (plan.md D1).
const ICONS = `[...((${MENU})?.querySelectorAll('[role=menuitem]') ?? [])].map((i) => !!i.querySelector('[data-slot=menu-icon] svg'))`;

// The Notices band row of a stopped operation (ConflictActions.tsx).
const BAND_ROW = `document.querySelector('[data-slot=notice-band] [data-slot=conflict-row]')`;
const bandButtons = `[...(${BAND_ROW}?.querySelectorAll('button') ?? [])].map((b) => b.textContent.trim())`;
const TODO = `document.querySelector('[data-slot=todo-list]')`;
const todoRows = `[...(${TODO}?.querySelectorAll('[data-oid]') ?? [])].map((r) => [r.dataset.oid, r.dataset.action])`;
// The History list is virtual and can be one row high. The page scrolls until it draws the row, and null means that the list does not hold it.
const drawnRow = (oid: string) => `(async () => {
  const list = ${list};
  const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  for (let top = 0; ; top += list.clientHeight / 2) {
    list.scrollTop = top;
    await frame();
    const row = ${rowById(oid)};
    if (row !== null) {
      row.scrollIntoView({ block: 'nearest' });
      await frame();
      const b = row.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
      return { x, y, hit: row.contains(document.elementFromPoint(x, y)), selected: row.getAttribute('aria-selected') === 'true' };
    }
    if (top + list.clientHeight >= list.scrollHeight) return null;
  }
})()`;

const FACTS = `(() => {
  const text = (e) => (e?.textContent ?? '').trim().slice(0, 300);
  const a = document.activeElement;
  return {
    active: a === null ? null : (a.getAttribute('aria-label') ?? a.tagName + ' ' + text(a).slice(0, 60)),
    status: text(document.querySelector('[data-slot=status-region] footer')),
    menus: [...document.querySelectorAll('[role=menu]')].map((m) => m.getAttribute('aria-label') + ': ' + text(m)),
    popovers: [...document.querySelectorAll('[data-slot=popover-content]')].map(text),
    dialogs: [...document.querySelectorAll('[role=alertdialog],[role=dialog]')].map(text),
    selected: ${selectedRow},
    head: ${headRow},
    band: text(${BAND_ROW}),
    todo: ${todoRows},
  };
})()`;

async function focusOn(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} shows`, `!!(${expression})`, (v) => v);
  await c.evaluate(`(${expression}).focus(); true`);
  await until<boolean>(c, `${what} has focus`, `document.activeElement === (${expression})`, (v) => v);
}

// ---- Accessibility, focus, and contrast through CDP (SC-009) ----

const NAMED_ROLES = ["button", "menuitem", "radio", "textbox"];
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
  const { data, places } = await stillPicture(c, `${TASK} ${scheme}`, targets);
  const png = Buffer.from(data, "base64");
  const file = join(fixtureDir("evidence"), `${scheme}-${crypto.randomUUID()}.png`);
  writeFileSync(file, png);
  console.log(`CAPTURE_PNG ${TASK}: ${file}`);
  const image = decodePng(new Uint8Array(png));
  for (const [i, [pair]] of targets.entries()) {
    const r = places[i] ?? null;
    if (r === null) throw new Error(`no element for ${pair}`);
    const x = Math.max(0, Math.round(r.x * r.dpr));
    const y = Math.max(0, Math.round(r.y * r.dpr));
    const box = { x, y, width: Math.min(image.width - x, Math.floor(r.width * r.dpr)), height: Math.min(image.height - y, Math.floor(r.height * r.dpr)) };
    const m = measure(image, { pair: `${scheme} ${pair}`, kind: "text", box });
    console.log(`CONTRAST ${TASK}: ${formatMeasurement(m)}`);
    expect({ scheme, pair, pass: m.ratio >= THRESHOLD.text }).toEqual({ scheme, pair, pass: true });
  }
}

// ---- UI Automation focus on Cancel (the 008 T047 method) ----

// GetFocusedElement gives the system focus, which exists only in the foreground window. An agent session never owns the foreground.
// Chromium `AXPlatformNodeWin` sets HasKeyboardFocus on the element with the DOM focus, with no window focus check.
// UIA_E_ELEMENTNOTAVAILABLE: a render removed or replaced the element after FindAll.
const UIA_E_ELEMENTNOTAVAILABLE = 0x8004_0201;
const UIA_IO = { findAll, hasKeyboardFocus, foregroundSkip, waitFocus };
async function uiaFocusOnCancel(processId: number, what: string, other: string, io = UIA_IO): Promise<void> {
  const foreground = io.foregroundSkip(processId);
  if (foreground === null) {
    await io.waitFocus(processId, "Cancel", MAX_WAIT_MS);
    return;
  }
  const left = (end: number) => Math.max(0, Math.min(MAX_WAIT_MS, Math.ceil(end - performance.now())));
  let seen: unknown = null;
  for (const end = performance.now() + MAX_WAIT_MS; ; await Bun.sleep(50)) {
    const buttons: Element[] = [];
    try {
      buttons.push(...(await io.findAll(processId, "Cancel", left(end), ControlType.Button)));
      buttons.push(...(await io.findAll(processId, other, left(end), ControlType.Button)));
      const count = { cancel: buttons.filter((b) => b.name === "Cancel").length, other: buttons.filter((b) => b.name === other).length };
      if (count.cancel !== 1 || count.other !== 1) throw new Error(`${what}: the confirmation needs one Cancel and one ${js(other)} button; process ${processId} has ${js(count)}`);
      seen = buttons.map((b) => ({ name: b.name, hasKeyboardFocus: io.hasKeyboardFocus(b) }));
      if (js(seen) === js([{ name: "Cancel", hasKeyboardFocus: true }, { name: other, hasKeyboardFocus: false }])) break;
    } catch (error) {
      if (!(error instanceof UiaError && error.hresult === UIA_E_ELEMENTNOTAVAILABLE)) throw error;
    } finally {
      for (const b of buttons) b.release();
    }
    if (performance.now() >= end) throw new Error(`${what}: no UIA HasKeyboardFocus on Cancel alone after ${MAX_WAIT_MS} ms: ${js(seen)}`);
  }
  console.log(`OBSERVATION ${TASK}: ${what}: UIA HasKeyboardFocus on Cancel (provider focus, the DOM focus source); system focus unverified: ${foreground}`);
}

describe.skipIf(process.platform !== "win32")("T017 packaged commit menu", () => {
  // Bun 1.5.0 runs `afterAll` hooks in declaration order. This hook must come before the fixture root removal.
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

  const g = (repo: string, args: string[], allowExit = [0], env: Record<string, string> = {}) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, { allowExit, env }).toString("utf8");
  const rev = (repo: string, name: string) => g(repo, ["rev-parse", "--verify", "--end-of-options", `${name}^{commit}`]).trim();
  // The Git facts that a run changes: HEAD, its symbolic ref, the refs, the index, and the working bytes of the fixture files.
  const FILES = ["a.txt", "b.txt", "t.txt", "u.txt"];
  const state = (repo: string) => ({
    head: rev(repo, "HEAD"),
    symbolic: g(repo, ["symbolic-ref", "-q", "HEAD"], [0, 1]).trim(),
    refs: g(repo, ["for-each-ref", "--format=%(objectname) %(refname)"]),
    index: g(repo, ["ls-files", "-s", "-z"]),
    files: Object.fromEntries(FILES.map((p) => [p, (() => { try { return sha256(readFileSync(join(repo, p))); } catch { return null; } })()])),
  });

  type World = { repo: string; c1: string; c2: string; c3: string; t1: string };
  let builds = 0;
  // main: c1 (a.txt, b.txt) → c2 (a.txt) → c3 (b.txt). topic: t1 (t.txt) on c1. One untracked u.txt. Each commit has its own date.
  function build(name: string): World {
    const { repo, commit } = empty(name);
    const c1 = commit({ "a.txt": "a1\n", "b.txt": "b1\n" }, "c1");
    const c2 = commit({ "a.txt": "a2\n" }, "c2");
    const c3 = commit({ "b.txt": "b3\n" }, "c3");
    g(repo, ["switch", "-q", "-c", "topic", c1]);
    const t1 = commit({ "t.txt": "t\n" }, "t1");
    g(repo, ["switch", "-q", "main"]);
    writeFileSync(join(repo, "u.txt"), "untracked\n");
    return { repo, c1, c2, c3, t1 };
  }
  // A new repository on main. `commit` writes each file, or removes it for null, and gives each commit its own date.
  function empty(name: string) {
    const repo = join(fixtureDir(`${name}-${++builds}`), "repo");
    mkdirSync(repo, { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) g(repo, ["config", key, value]);
    let day = 0;
    const commit = (files: Record<string, string | null>, message: string) => {
      for (const [path, text] of Object.entries(files)) text === null ? rmSync(join(repo, path)) : writeFileSync(join(repo, path), text);
      g(repo, ["add", "-A", "--", ...Object.keys(files)]);
      const date = `2026-01-0${++day}T00:00:00+0000`;
      g(repo, ["commit", "-q", "--no-verify", "-m", message], [0], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      return rev(repo, "HEAD");
    };
    return { repo, commit };
  }
  // main: base (f.txt, u.txt) → m1 (f.txt). topic: four commits on base. With `conflict`, p1 deletes u.txt and p2 conflicts with m1.
  function buildPicks(name: string, conflict: boolean) {
    const { repo, commit } = empty(name);
    const base = commit({ "f.txt": "base\n", "u.txt": "tracked\n" }, "base");
    g(repo, ["switch", "-q", "-c", "topic"]);
    const p1 = commit(conflict ? { "u.txt": null } : { "p1.txt": "1\n" }, "p1");
    const p2 = commit(conflict ? { "f.txt": "topic\n" } : { "p2.txt": "2\n" }, "p2");
    const p3 = commit({ "p3.txt": "3\n" }, "p3");
    const p4 = commit({ "p4.txt": "4\n" }, "p4");
    g(repo, ["switch", "-q", "main"]);
    const m1 = commit({ "f.txt": "main\n" }, "m1");
    return { repo, base, p1, p2, p3, p4, m1 };
  }
  // main: base, then one commit with its own file for each name.
  function buildLine(name: string, names: string[]) {
    const { repo, commit } = empty(name);
    return { repo, base: commit({ "base.txt": "base\n" }, "base"), oids: names.map((n) => commit({ [`${n}.txt`]: `${n}\n` }, n)) };
  }
  // The committer date and the commit IDs differ between two runs, so the trees, authors, and messages count.
  const line = (repo: string, base: string) => ({
    log: g(repo, ["log", "--format=%T %an <%ae> %ad%n%B", `${base}..HEAD`]),
    symbolic: g(repo, ["symbolic-ref", "-q", "HEAD"], [0, 1]).trim(),
    index: g(repo, ["ls-files", "-s", "-z"]),
    status: g(repo, ["status", "--porcelain=v2", "-z", "--untracked-files=all", "--ignored"]),
  });
  const messages = (repo: string, base: string) => g(repo, ["log", "--format=%B%x00", `${base}..HEAD`]).split("\0").map((m) => m.trim()).filter((m) => m !== "");
  const gitFile = (repo: string, name: string) => existsSync(join(repo, ".git", name));
  async function waitRepo(what: string, probe: () => boolean): Promise<void> {
    for (const end = performance.now() + ACTION_WAIT_MS; !probe(); await Bun.sleep(50)) if (performance.now() >= end) throw new Error(`${what} did not happen within ${ACTION_WAIT_MS} ms`);
  }
  // An oracle copy of `w`. A copy gets new stat data, so the refresh restores the stat data of a fresh checkout.
  function oracle(w: { repo: string }): string {
    const copy = join(fixtureDir(`oracle-${++builds}`), "repo");
    cpSync(w.repo, copy, { recursive: true });
    g(copy, ["update-index", "-q", "--refresh"], [0, 1]);
    return copy;
  }

  async function use<T>(element: Promise<Element>, body: (element: Element) => T): Promise<T> {
    const found = await element;
    try {
      return body(found);
    } finally {
      found.release();
    }
  }
  const uia = <T>(pid: number, name: string, type: number | undefined, body: (element: Element) => T) => use(find(pid, name, MAX_WAIT_MS, type), body);

  type Session = { app: OwnedProcess; c: Cdp; ipc: IpcLog; w: { repo: string } };
  let starts = 0;
  async function session(label: string, w: { repo: string }): Promise<Session> {
    if (!isAbsolute(w.repo) || relative(FIXTURE_ROOT, w.repo).startsWith("..")) throw new Error(`the repository is outside the fixture root: ${js(w.repo)}`);
    const top = g(w.repo, ["rev-parse", "--show-toplevel"]).trim();
    const env = appEnv(fixtureDir(`${label}-${++starts}-app`), false);
    const port = freePort();
    env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    const app = startInstalledApp(installed!, env);
    owned.add(app);
    console.log(`STARTED ${TASK}: ${app.pid} ${label} port=${port} profile=${env.set.ARBARETO_PROFILE_ROOT}`);
    await selectGit(app.pid);
    const c = await connectPage(port, MAX_WAIT_MS);
    sockets.add(c);
    const ipc = await watchIpc(c);
    await uia(app.pid, "Use this Git", undefined, invoke);
    await uia(app.pid, OPEN_FOLDER, undefined, invoke);
    await uia(app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, w.repo));
    await uia(app.pid, "Select Folder", ControlType.Button, invoke);
    try {
      await until<string | null>(c, "the open repository", `document.querySelector('button[aria-keyshortcuts="Control+R"]')?.getAttribute('aria-label') ?? null`, (v) => v === `${basename(top)}, ${top}`, ACTION_WAIT_MS);
    } catch (error) {
      for (const r of descendants(app.pid)) console.log(`CHILD ${TASK}: ${r.pid} ${r.name} ${js(r.commandLine?.slice(0, 400) ?? null)}`);
      throw error;
    }
    if (await c.evaluate<boolean>(`document.querySelector('[data-view="history"]')?.hidden !== false`)) await uia(app.pid, HISTORY_VIEW, ControlType.Button, invoke);
    await until<boolean>(c, "the History rows", `document.querySelector('[data-view="history"]')?.hidden === false && ${headRow} === ${js(rev(w.repo, "HEAD"))}`, (v) => v, ACTION_WAIT_MS);
    return { app, c, ipc, w };
  }
  async function end(s: Session): Promise<void> {
    s.c.close();
    sockets.delete(s.c);
    s.app.stop();
    owned.delete(s.app);
    expect(await waitExit(s.app)).not.toBeNull();
  }

  // Selects the row `oid` by keyboard: Home, then Down until it is the selected row.
  async function selectRow(s: Session, oid: string): Promise<void> {
    await focusOn(s.c, list, "the History list");
    await press(s.c, "Home");
    for (let i = 0; i < WALK && (await s.c.evaluate<string | null>(selectedRow)) !== oid; i++) await press(s.c, "ArrowDown");
    await until<string | null>(s.c, `the selected row ${short(oid)}`, selectedRow, (v) => v === oid);
  }
  // Shift+F10 opens the menu with the focus on its first item (spec FR-010). Down moves to `label`.
  async function menuByKey(s: Session, oid: string): Promise<void> {
    await selectRow(s, oid);
    await press(s.c, "F10", MOD.Shift);
    await until<string | null>(s.c, "the commit menu", `(${MENU})?.getAttribute('aria-label') ?? null`, (v) => v === MENU_NAME(oid));
  }
  async function toItem(s: Session, oid: string, label: string): Promise<void> {
    await menuByKey(s, oid);
    await menuTo(s, label);
  }
  async function menuTo(s: Session, label: string): Promise<void> {
    for (let i = 0; i < 12 && !(await s.c.evaluate<boolean>(`document.activeElement === (${menuItem(label)})`)); i++) await press(s.c, "ArrowDown");
    await until<boolean>(s.c, `the focus on ${label}`, `document.activeElement === (${menuItem(label)})`, (v) => v);
    // Some items wait for a read of the commit. An unavailable item ignores Enter.
    await until<boolean>(s.c, `the available item ${label}`, `(${menuItem(label)})?.getAttribute('aria-disabled') !== 'true'`, (v) => v, ACTION_WAIT_MS);
    await press(s.c, "Enter");
  }
  // A real click with the given modifiers. Then the row has the state `selected`.
  async function clickRow(s: Session, oid: string, modifiers: number, selected: boolean): Promise<void> {
    await settle(s.c);
    const at = await s.c.evaluate<{ x: number; y: number; hit: boolean } | null>(drawnRow(oid));
    if (at?.hit !== true) throw new Error(`the row ${short(oid)} is not in the shown list: ${js(at)}`);
    for (const type of ["mousePressed", "mouseReleased"]) await s.c.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1, modifiers });
    await until<{ selected: boolean } | null>(s.c, `the state of the row ${short(oid)}`, drawnRow(oid), (v) => v?.selected === selected);
  }
  // Shift+F10 on the selected rows.
  async function severalMenu(s: Session, count: number): Promise<void> {
    await until<boolean>(s.c, "the focus on the History list", `document.activeElement === ${list}`, (v) => v);
    await press(s.c, "F10", MOD.Shift);
    await until<string | null>(s.c, "the menu of the selection", `(${MENU})?.getAttribute('aria-label') ?? null`, (v) => v === SEVERAL_MENU(count));
  }
  // The confirmation of `oids`, oldest first. Cancel has the first focus.
  async function pickSeveral(s: Session, oids: string[]): Promise<void> {
    await menuTo(s, SEVERAL_ITEM(oids.length));
    const title = SEVERAL_TITLE(oids.length);
    await until<boolean>(s.c, "the review of the commits", reviewed(title, PICK_BUTTON), (v) => v, ACTION_WAIT_MS);
    expect(await s.c.evaluate<boolean>(`(${popover(title)}).textContent.includes(${js(SEVERAL_ORDER(oids))})`)).toBe(true);
    await until<string | null>(s.c, "the DOM focus on Cancel", `(document.activeElement?.closest('[data-slot=popover-content]') ? document.activeElement.textContent.trim() : null)`, (v) => v === "Cancel");
    await focusButton(s, popover(title), PICK_BUTTON);
    await press(s.c, "Enter");
  }
  // Selects p1 to p3 with Shift, picks them, and stops at the conflict of p2.
  async function stopAtConflict(s: Session, w: ReturnType<typeof buildPicks>): Promise<void> {
    await clickRow(s, w.p3, 0, true);
    await clickRow(s, w.p1, MOD.Shift, true);
    await severalMenu(s, 3);
    await pickSeveral(s, [w.p1, w.p2, w.p3]);
    await outcome(s, PICK_CONFLICT);
    await until<string[]>(s.c, "the actions of the stop", bandButtons, (v) => js(v) === js(["Resolve conflicts", `${ABORT_PICK}…`, "Skip commit"]), ACTION_WAIT_MS);
    expect(g(w.repo, ["rev-parse", "--verify", "CHERRY_PICK_HEAD"]).trim()).toBe(w.p2);
  }
  const bandGone = (s: Session) => until<boolean>(s.c, "the end of the band row", `${BAND_ROW} === null`, (v) => v, ACTION_WAIT_MS);
  // The interactive rebase editor on `base`. The focus goes to its list.
  async function openEditor(s: Session, base: string, rows: [string, string][]): Promise<void> {
    await toItem(s, base, ITEM_REBASE);
    await todoIs(s, rows);
    await until<boolean>(s.c, "the focus on the todo list", `document.activeElement === ${TODO}`, (v) => v);
  }
  const todoIs = (s: Session, rows: [string, string][]) => until<[string, string][]>(s.c, "the todo rows", todoRows, (v) => js(v) === js(rows), ACTION_WAIT_MS);
  // Enter on a Reword row moves the focus to its message field. The text replaces the shown message.
  async function reword(s: Session, oid: string, text: string): Promise<void> {
    await press(s.c, "Enter");
    const field = `([...document.querySelectorAll('textarea')].find((e) => e.labels[0]?.textContent === ${js(`Message of ${short(oid)}`)}) ?? null)`;
    await until<boolean>(s.c, "the focus on the message field", `${field} !== null && document.activeElement === ${field}`, (v) => v);
    await s.c.evaluate(`${field}.select(); true`);
    await s.c.send("Input.insertText", { text });
    await until<string>(s.c, "the typed message", `${field}.value`, (v) => v === text);
  }
  async function focusButton(s: Session, scope: string, text: string): Promise<void> {
    const button = buttonIn(scope, text);
    await until<boolean>(s.c, `the available ${text} button`, `!!(${button}) && !(${button}).disabled && (${button}).getAttribute('aria-disabled') !== 'true'`, (v) => v, ACTION_WAIT_MS);
    await focusOn(s.c, button, `the ${text} button`);
  }
  // Escape closes the open layer. The focus then returns to the History list (spec FR-010, FR-014).
  async function escapeToList(s: Session): Promise<void> {
    await press(s.c, "Escape");
    await until<boolean>(s.c, "the closed layer and the focus on the list", `${nothingOpen} && document.activeElement === ${list}`, (v) => v);
  }
  // The Reset popover on `oid` with the Hard plan, then the Hard dialog.
  async function hardDialog(s: Session, oid: string): Promise<string> {
    await toItem(s, oid, ITEM_RESET);
    await until<boolean>(s.c, "the Mixed plan", reviewed(RESET_TITLE(oid), RESET_BUTTON), (v) => v, ACTION_WAIT_MS);
    // The Mixed radio has the first focus. Down checks Hard, the next radio of the group.
    await press(s.c, "ArrowDown");
    await until<boolean>(s.c, "the Hard plan", reviewed(RESET_TITLE(oid), HARD_BUTTON), (v) => v, ACTION_WAIT_MS);
    await focusButton(s, popover(RESET_TITLE(oid)), HARD_BUTTON);
    await press(s.c, "Enter");
    const dialog = dialogWith(HARD_TITLE(oid));
    await until<boolean>(s.c, "the Hard dialog", `!!(${dialog})`, (v) => v);
    return dialog;
  }
  async function outcome(s: Session, text: string): Promise<void> {
    await until<string[]>(s.c, `the outcome ${text}`, statusTexts, (v) => v.includes(text), ACTION_WAIT_MS);
  }

  // ---- FR-010, FR-014, U2: the menu, its names, its keys, and its place ----

  test.skipIf(reason !== null)(
    "FR-010, FR-014, U2: Shift+F10 and a right-click open the menu named MENU_NAME beside the full-width row and inside the window; UIA names of the menu and its items; the first item has the focus; Escape returns the focus to the list",
    async () => {
      const w = build("t017-menu");
      const s = await session("menu", w);
      try {
        const place = async (path: string) => {
          await settle(s.c);
          const geometry = await s.c.evaluate<{ overflowY: string; menu: { left: number; right: number; top: number; bottom: number }; window: { width: number; height: number }; inside: boolean; items: { label: string | null; inside: boolean }[] }>(
            `(() => { ${INSIDE_WINDOW} const within = (a, b) => a.top >= b.top && a.bottom <= b.bottom; const m = ${MENU}; const b = m.getBoundingClientRect(); return { overflowY: getComputedStyle(m).overflowY, menu: { left: b.left, right: b.right, top: b.top, bottom: b.bottom }, window: { width: innerWidth, height: innerHeight }, inside: inside(b), items: [...m.querySelectorAll('[role=menuitem]')].map((i) => (i.scrollIntoView({ block: 'center' }), { label: i.querySelector('[data-slot=menu-label]')?.textContent ?? null, inside: inside(i.getBoundingClientRect()) && within(i.getBoundingClientRect(), m.getBoundingClientRect()) })) }; })()`,
          );
          console.log(`GEOMETRY ${TASK}: ${path} ${js(geometry)}`);
          // `scrollIntoView` also scrolls a menu that the user cannot scroll.
          expect({ path, overflowY: geometry.overflowY, inside: geometry.inside, outside: geometry.items.filter((i) => !i.inside).map((i) => i.label) }).toEqual({ path, overflowY: "auto", inside: true, outside: [] });
        };
        const names = async (oid: string, path: string) => {
          await uia(s.app.pid, MENU_NAME(oid), undefined, () => {});
          for (const label of GROUPS.flat()) await uia(s.app.pid, label, ControlType.MenuItem, () => {});
          expect({ path, groups: await s.c.evaluate<string[][]>(GROUP_LABELS), icons: await s.c.evaluate<boolean[]>(ICONS), unnamed: await unnamed(s.c, MENU) }).toEqual({ path, groups: GROUPS, icons: GROUPS.flat().map(() => true), unnamed: [] });
        };
        // Shift+F10: the focus goes to the first item (spec FR-010).
        await menuByKey(s, w.c2);
        await until<boolean>(s.c, "the focus on the first item", `document.activeElement === (${menuItem(ITEM_CHECKOUT)})`, (v) => v);
        await names(w.c2, "Shift+F10");
        await place("Shift+F10");
        await escapeToList(s);
        // A right-click selects the row as a click does, then opens the menu at it.
        const name = (await s.c.evaluate<string | null>(`(${rowById(w.c1)})?.getAttribute('aria-label') ?? null`))!;
        await uia(s.app.pid, name, undefined, (row) => expect(showContextMenu(row)).toBe(0));
        await until<string | null>(s.c, "the right-click menu", `(${MENU})?.getAttribute('aria-label') ?? null`, (v) => v === MENU_NAME(w.c1));
        expect(await s.c.evaluate<string | null>(selectedRow)).toBe(w.c1);
        await names(w.c1, "right-click");
        await place("right-click");
        await escapeToList(s);
        expect(await s.c.evaluate<string | null>(selectedRow)).toBe(w.c1);
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  // ---- FR-044: the Hard dialog ----

  test.skipIf(reason !== null)(
    "FR-044: the Hard dialog gives Cancel the first focus (UIA HasKeyboardFocus), has no default button, states NO_UNDO, and Escape changes nothing",
    async () => {
      const w = build("t017-hard-focus");
      writeFileSync(join(w.repo, "a.txt"), "changed\n");
      const before = state(w.repo);
      const s = await session("hard-focus", w);
      try {
        const dialog = await hardDialog(s, w.c1);
        await until<string | null>(s.c, "the DOM focus on Cancel", `(document.activeElement?.closest('[role=alertdialog]') ? document.activeElement.textContent.trim() : null)`, (v) => v === "Cancel");
        await uiaFocusOnCancel(s.app.pid, "Hard dialog", HARD_CONFIRM);
        // No default button: no submit button and no form, so only the focused button reacts to Enter.
        expect(await s.c.evaluate<{ submit: number; forms: number; noUndo: boolean }>(`(() => { const d = ${dialog}; return { submit: d.querySelectorAll('button[type=submit],input[type=submit]').length, forms: d.querySelectorAll('form').length, noUndo: d.textContent.includes(${js(NO_UNDO)}) }; })()`)).toEqual({ submit: 0, forms: 0, noUndo: true });
        await escapeToList(s);
        expect(state(w.repo)).toEqual(before);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  // ---- FR-020: the Check out confirmation ----

  test.skipIf(reason !== null)(
    "FR-020: the Check out confirmation gives Cancel the first focus (UIA HasKeyboardFocus), and Escape changes nothing",
    async () => {
      const w = build("t017-checkout-focus");
      const before = state(w.repo);
      const s = await session("checkout-focus", w);
      try {
        await toItem(s, w.c2, ITEM_CHECKOUT);
        await until<boolean>(s.c, "the checkout plan", reviewed(CHECKOUT_TITLE(w.c2), CHECKOUT_BUTTON), (v) => v, ACTION_WAIT_MS);
        await until<string | null>(s.c, "the DOM focus on Cancel", `(document.activeElement?.closest('[data-slot=popover-content]') ? document.activeElement.textContent.trim() : null)`, (v) => v === "Cancel");
        await uiaFocusOnCancel(s.app.pid, "Check out confirmation", CHECKOUT_BUTTON);
        await escapeToList(s);
        expect(state(w.repo)).toEqual(before);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  // ---- SC-009: themes and forced colors ----

  test.skipIf(reason !== null)(
    "SC-009: in Dark, Light, and forced colors the commit menu and the Hard dialog keep named controls, visible focus, and texts at 4.5:1; the danger button keeps a border in forced colors",
    async () => {
      const w = build("t017-themes");
      const before = state(w.repo);
      const s = await session("themes", w);
      try {
        await menuByKey(s, w.c2);
        const label = (item: string) => `(${menuItem(item)})?.querySelector('[data-slot=menu-label]')`;
        for (const scheme of ["dark", "light", "forced"] as const) {
          await emulate(s.c, scheme);
          expect({ scheme, overflowY: await s.c.evaluate<string>(`getComputedStyle(${MENU}).overflowY`), unnamed: await unnamed(s.c, MENU) }).toEqual({ scheme, overflowY: "auto", unnamed: [] });
          expect({ scheme, focus: focusVisible(await s.c.poll(FOCUS_STYLE, focusVisible, KEY_WAIT_MS)) }).toEqual({ scheme, focus: true });
          // The menu scrolls in a small window, and the capture holds only the shown items.
          // `nearest` can stop a part of a pixel before the edge at 125 % scaling, so both cases use `center`.
          for (const item of GROUPS.flat()) {
            expect(await s.c.evaluate<boolean>(`(() => { ${INSIDE_WINDOW} const e = ${label(item)}; if (!e) return false; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); const m = (${MENU}).getBoundingClientRect(); return inside(b) && b.top >= m.top && b.bottom <= m.bottom; })()`)).toBe(true);
            await settle(s.c);
            await contrast(s.c, scheme, [[`menu item ${item}`, label(item)]]);
          }
        }
        await emulate(s.c, "dark");
        await escapeToList(s);
        const dialog = await hardDialog(s, w.c1);
        const danger = buttonIn(dialog, HARD_CONFIRM);
        for (const scheme of ["dark", "light", "forced"] as const) {
          await emulate(s.c, scheme);
          expect({ scheme, unnamed: await unnamed(s.c, dialog) }).toEqual({ scheme, unnamed: [] });
          const cancelFocus = await s.c.poll<{ outline: string; width: string; shadow: string }>(FOCUS_STYLE, focusVisible, KEY_WAIT_MS);
          await contrast(s.c, scheme, [
            ["title", `(${dialog}).querySelector('[data-slot=dialog-title]')`],
            ["no-undo", `[...(${dialog}).querySelectorAll('span')].find((e) => e.textContent === ${js(NO_UNDO)})`],
            ["cancel", buttonIn(dialog, "Cancel")],
            ["danger", danger],
          ]);
          if (scheme === "forced") {
            const border = await s.c.evaluate<{ style: string; width: number }>(`(() => { const st = getComputedStyle(${danger}); return { style: st.borderTopStyle, width: Number.parseFloat(st.borderTopWidth) }; })()`);
            expect({ style: border.style !== "none", width: border.width > 0 }).toEqual({ style: true, width: true });
          }
          await focusOn(s.c, danger, "the danger button");
          const dangerFocus = await s.c.poll<{ outline: string; width: string; shadow: string }>(FOCUS_STYLE, focusVisible, KEY_WAIT_MS);
          expect({ scheme, cancel: focusVisible(cancelFocus), danger: focusVisible(dangerFocus) }).toEqual({ scheme, cancel: true, danger: true });
          await focusOn(s.c, buttonIn(dialog, "Cancel"), "Cancel");
        }
        await emulate(s.c, "dark");
        await escapeToList(s);
        expect(state(w.repo)).toEqual(before);
      } finally {
        await end(s);
      }
    },
    caseTimeout(50),
  );

  // Spec SC-009: the text size is a user setting, so the case runs at the current size only.
  const scale = process.platform === "win32" && reason === null ? windowsTextSize() : null;
  if (scale !== null) console.log(`OBSERVATION ${TASK}: text scale ${scale}%`);
  for (const size of SCALES) {
    const scaleReason = reason ?? (scale === size ? null : `missing capability text-scale-${size}: the current text size is ${scale}% (set Settings > Accessibility > Text size to ${size}% and run again)`);
    if (scaleReason !== null && reason === null) console.log(`SKIP ${TASK} text scale ${size}%: ${scaleReason} (unverified)`);
    test.skipIf(scaleReason !== null)(
      `SC-009 at text size ${size}%: the commit menu, the Reset popover, and the Hard dialog lie inside the window with no horizontal overflow`,
      async () => {
        const w = build(`t017-scale-${size}`);
        const s = await session(`scale-${size}`, w);
        try {
          await assertTextScale(s.c, `${TASK} SC-009 ${size}%`, size);
          const box = async (what: string, expression: string) => {
            await settle(s.c);
            const r = await s.c.evaluate<{ inside: boolean; overflow: boolean }>(`(() => { ${INSIDE_WINDOW} const e = ${expression}; return { inside: inside(e.getBoundingClientRect()), overflow: e.scrollWidth > e.clientWidth }; })()`);
            console.log(`GEOMETRY ${TASK}: ${size}% ${what} ${js(r)}`);
            expect({ what, ...r }).toEqual({ what, inside: true, overflow: false });
          };
          await menuByKey(s, w.c1);
          await box("menu", MENU);
          await escapeToList(s);
          const dialog = await hardDialog(s, w.c1);
          await box("Hard dialog", dialog);
          await escapeToList(s);
          await toItem(s, w.c1, ITEM_RESET);
          await until<boolean>(s.c, "the Mixed plan", reviewed(RESET_TITLE(w.c1), RESET_BUTTON), (v) => v, ACTION_WAIT_MS);
          await box("Reset popover", popover(RESET_TITLE(w.c1)));
          await escapeToList(s);
        } finally {
          await end(s);
        }
      },
      caseTimeout(40),
    );
  }

  // ---- Real Git results, one action of each story (US1 to US4) ----

  test.skipIf(reason !== null)(
    "US1 to US4 by keyboard: the detached checkout, Create tag, Hard reset, and Cherry-pick each give the state of Git's own command on a copy",
    async () => {
      const w = build("t017-git");
      const s = await session("git", w);
      try {
        // US1: Check out c2 (detached HEAD). Oracle: git switch --detach.
        let copy = oracle(w);
        g(copy, ["switch", "-q", "--detach", w.c2]);
        await toItem(s, w.c2, ITEM_CHECKOUT);
        await focusButton(s, popover(CHECKOUT_TITLE(w.c2)), CHECKOUT_BUTTON);
        await press(s.c, "Enter");
        await outcome(s, CHECKOUT_DONE(w.c2));
        expect(state(w.repo)).toEqual(state(copy));
        g(w.repo, ["switch", "-q", "main"]);
        await press(s.c, "F5");
        await until<string | null>(s.c, "the HEAD row c3", headRow, (v) => v === w.c3, ACTION_WAIT_MS);
        // US2: a lightweight tag at c1. Oracle: git tag.
        copy = oracle(w);
        g(copy, ["tag", "t017-tag", w.c1]);
        await toItem(s, w.c1, ITEM_TAG);
        const field = `(${popover(TAG_TITLE(w.c1))})?.querySelector('input')`;
        await until<boolean>(s.c, "the tag name field", `document.activeElement === ${field}`, (v) => v);
        await s.c.send("Input.insertText", { text: "t017-tag" });
        await focusButton(s, popover(TAG_TITLE(w.c1)), TAG_BUTTON);
        await press(s.c, "Enter");
        await outcome(s, TAG_DONE("t017-tag", w.c1));
        expect(state(w.repo)).toEqual(state(copy));
        // US3: Hard reset to c1 with a changed tracked file and an untracked file. Oracle: git reset --hard.
        writeFileSync(join(w.repo, "a.txt"), "changed\n");
        await press(s.c, "F5");
        await until<boolean>(s.c, "the changed working tree", `${headRow} === ${js(w.c3)}`, (v) => v, ACTION_WAIT_MS);
        copy = oracle(w);
        g(copy, ["reset", "-q", "--hard", w.c1]);
        const dialog = await hardDialog(s, w.c1);
        await focusButton(s, dialog, HARD_CONFIRM);
        await press(s.c, "Enter");
        await outcome(s, RESET_DONE(w.c1));
        expect(state(w.repo)).toEqual(state(copy));
        // US4: Cherry-pick t1 onto main. Oracle: git cherry-pick. The new commits differ in their committer dates, so the tree, the parent, and the message count.
        copy = oracle(w);
        g(copy, ["cherry-pick", w.t1]);
        await until<string | null>(s.c, "the HEAD row c1", headRow, (v) => v === w.c1, ACTION_WAIT_MS);
        await toItem(s, w.t1, ITEM_PICK);
        await focusButton(s, popover(PICK_TITLE(w.t1)), PICK_BUTTON);
        await press(s.c, "Enter");
        await outcome(s, PICK_DONE(w.t1));
        const shape = (repo: string) => ({ commit: g(repo, ["log", "-1", "--format=%T %P %an <%ae> %B"]), symbolic: g(repo, ["symbolic-ref", "-q", "HEAD"]).trim(), index: g(repo, ["ls-files", "-s", "-z"]), files: state(repo).files });
        expect(shape(w.repo)).toEqual(shape(copy));
      } finally {
        await end(s);
      }
    },
    caseTimeout(80),
  );

  // ---- Feature 017 FR-051: several commits ----

  test.skipIf(reason !== null)(
    "017 FR-051: a click, Shift+click, and Ctrl+click select three commits; their menu keeps only Cherry-pick and Copy available; the pick gives the commits of Git's own command, oldest first",
    async () => {
      const w = buildPicks("t38-several", false);
      const copy = oracle(w);
      g(copy, ["cherry-pick", w.p1, w.p3, w.p4]);
      const s = await session("several", w);
      try {
        await clickRow(s, w.p3, 0, true);
        await clickRow(s, w.p1, MOD.Shift, true);
        await clickRow(s, w.p2, MOD.Ctrl, false);
        await clickRow(s, w.p4, MOD.Ctrl, true);
        await severalMenu(s, 3);
        const renamed: Record<string, string> = { [ITEM_PICK]: SEVERAL_ITEM(3), [ITEM_COPY]: SEVERAL_COPY };
        expect(await s.c.evaluate<string[][]>(GROUP_LABELS)).toEqual(GROUPS.map((group) => group.map((label) => renamed[label] ?? label)));
        const facts = await s.c.evaluate<{ label: string; reason: string | null; off: boolean }[]>(`[...(${MENU}).querySelectorAll('[role=menuitem]')].map((i) => ({ label: i.querySelector('[data-slot=menu-label]').textContent, reason: i.querySelector('[data-slot=menu-reason]')?.textContent ?? null, off: i.getAttribute('aria-disabled') === 'true' }))`);
        expect(facts).toEqual(GROUPS.flat().map((label) => (label in renamed ? { label: renamed[label]!, reason: null, off: false } : { label, reason: SELECT_ONE, off: true })));
        await pickSeveral(s, [w.p1, w.p3, w.p4]);
        await outcome(s, "Cherry-picked 3 commits.");
        expect(line(w.repo, w.m1)).toEqual(line(copy, w.m1));
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  test.skipIf(reason !== null)(
    "017: a pick of three commits stops at a conflict, and Continue after the resolution gives the result of git cherry-pick --continue",
    async () => {
      const w = buildPicks("t38-continue", true);
      const resolve = (repo: string) => {
        const paths = [...new Set(g(repo, ["ls-files", "-u", "-z"]).split("\0").filter((x) => x !== "").map((x) => x.slice(x.indexOf("\t") + 1)))];
        expect(paths.length).toBeGreaterThan(0);
        for (const path of paths) writeFileSync(join(repo, path), "resolved\n");
        g(repo, ["add", "--", ...paths]);
      };
      const copy = oracle(w);
      g(copy, ["cherry-pick", w.p1, w.p2, w.p3], [1]);
      resolve(copy);
      g(copy, ["-c", "core.editor=true", "cherry-pick", "--continue"]);
      const s = await session("continue", w);
      try {
        await stopAtConflict(s, w);
        resolve(w.repo);
        await focusButton(s, BAND_ROW, "Continue");
        await press(s.c, "Enter");
        await waitRepo("the end of the cherry-pick", () => !gitFile(w.repo, "CHERRY_PICK_HEAD") && !gitFile(w.repo, "sequencer"));
        await bandGone(s);
        expect(messages(w.repo, w.m1)).toEqual(messages(copy, w.m1));
        expect(line(w.repo, w.m1)).toEqual(line(copy, w.m1));
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  test.skipIf(reason !== null)(
    "017: a pick of three commits stops at a conflict, and Skip commit gives the result of git cherry-pick --skip",
    async () => {
      const w = buildPicks("t38-skip", true);
      const copy = oracle(w);
      g(copy, ["cherry-pick", w.p1, w.p2, w.p3], [1]);
      g(copy, ["cherry-pick", "--skip"]);
      const s = await session("skip", w);
      try {
        await stopAtConflict(s, w);
        await focusButton(s, BAND_ROW, "Skip commit");
        await press(s.c, "Enter");
        await waitRepo("the end of the cherry-pick", () => !gitFile(w.repo, "CHERRY_PICK_HEAD") && !gitFile(w.repo, "sequencer"));
        await bandGone(s);
        expect(messages(w.repo, w.m1)).toEqual(["p3", "p1"]);
        expect(line(w.repo, w.m1)).toEqual(line(copy, w.m1));
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  test.skipIf(reason !== null)(
    "017: Abort of a stopped pick with an own ignored file in the way asks with Cancel focused; Cancel keeps the file; Abort gives the result of git cherry-pick --abort",
    async () => {
      const w = buildPicks("t38-abort", true);
      const s = await session("abort", w);
      try {
        await stopAtConflict(s, w);
        // p1 removed the tracked u.txt, so this file is the user's own. The abort restores the tracked one.
        appendFileSync(join(w.repo, ".git", "info", "exclude"), "\nu.txt\n");
        writeFileSync(join(w.repo, "u.txt"), "mine\n");
        const stopped = line(w.repo, w.m1);
        const copy = oracle(w);
        g(copy, ["cherry-pick", "--abort"]);
        const dialog = dialogWith("Abort the cherry-pick");
        const ask = async () => {
          await focusButton(s, BAND_ROW, `${ABORT_PICK}…`);
          await press(s.c, "Enter");
          await until<boolean>(s.c, "the abort question with the ignored file", `(${dialog})?.textContent.includes(${js(ABORT_IGNORED)}) === true`, (v) => v, ACTION_WAIT_MS);
          await until<boolean>(s.c, "the DOM focus on Cancel", `document.activeElement === ${buttonIn(dialog, "Cancel")}`, (v) => v);
        };
        await ask();
        await uiaFocusOnCancel(s.app.pid, "Abort question", ABORT_PICK);
        await press(s.c, "Enter");
        await until<boolean>(s.c, "the closed question", nothingOpen, (v) => v);
        expect({ line: line(w.repo, w.m1), own: readFileSync(join(w.repo, "u.txt"), "utf8"), at: g(w.repo, ["rev-parse", "CHERRY_PICK_HEAD"]).trim() }).toEqual({ line: stopped, own: "mine\n", at: w.p2 });
        await ask();
        await focusButton(s, dialog, ABORT_PICK);
        await press(s.c, "Enter");
        await waitRepo("the abort", () => !gitFile(w.repo, "CHERRY_PICK_HEAD") && !gitFile(w.repo, "sequencer") && rev(w.repo, "HEAD") === w.m1);
        await bandGone(s);
        expect({ line: line(w.repo, w.base), u: readFileSync(join(w.repo, "u.txt"), "utf8") }).toEqual({ line: line(copy, w.base), u: readFileSync(join(copy, "u.txt"), "utf8") });
      } finally {
        await end(s);
      }
    },
    caseTimeout(50),
  );

  // ---- Feature 023: interactive rebase, and feature 021 Autosquash ----

  test.skipIf(reason !== null)(
    "023 by keyboard: a changed list asks before it closes; reorder, squash, reword, and edit; the stop; Continue; the log and the tree in Git",
    async () => {
      const w = buildLine("t38-rebase", ["A", "B", "C", "D"]);
      const [a, b, c, d] = w.oids as [string, string, string, string];
      const picks = w.oids.map((oid): [string, string] => [oid, "pick"]);
      const before = line(w.repo, w.base);
      const s = await session("rebase", w);
      try {
        await openEditor(s, w.base, picks);
        await press(s.c, "Home");
        await press(s.c, "ArrowDown", MOD.Alt);
        const moved: [string, string][] = [[b, "pick"], [a, "pick"], [c, "pick"], [d, "pick"]];
        await todoIs(s, moved);
        const question = dialogWith(DISCARD_TITLE);
        const ask = async () => {
          await press(s.c, "Escape");
          await until<boolean>(s.c, "the question with the focus on Cancel", `!!(${question}) && document.activeElement === ${buttonIn(question, "Cancel")}`, (v) => v);
        };
        await ask();
        await press(s.c, "Enter");
        await until<boolean>(s.c, "the focus back on the todo list", `${nothingOpen} && document.activeElement === ${TODO}`, (v) => v);
        await todoIs(s, moved);
        await ask();
        await focusButton(s, question, "Discard");
        await press(s.c, "Enter");
        await until<boolean>(s.c, "the closed editor and the focus on the History list", `${TODO} === null && ${nothingOpen} && document.activeElement === ${list}`, (v) => v);
        expect({ line: line(w.repo, w.base), tip: rev(w.repo, "HEAD") }).toEqual({ line: before, tip: d });

        // A, B squash, D reword, C edit.
        await openEditor(s, w.base, picks);
        await press(s.c, "Home");
        await press(s.c, "ArrowDown");
        await press(s.c, "s");
        await press(s.c, "ArrowDown");
        await press(s.c, "e");
        await press(s.c, "ArrowDown");
        await press(s.c, "ArrowUp", MOD.Alt);
        await press(s.c, "r");
        await todoIs(s, [[a, "pick"], [b, "squash"], [d, "reword"], [c, "edit"]]);
        await reword(s, d, "D reworded");
        await press(s.c, "Enter", MOD.Ctrl);
        await until<string>(s.c, "the stop at C", `${BAND_ROW}?.textContent ?? ''`, (v) => v.includes("Stopped to edit ") && v.includes(" C."), ACTION_WAIT_MS);
        expect({ running: gitFile(w.repo, "rebase-merge"), messages: messages(w.repo, w.base) }).toEqual({ running: true, messages: ["C", "D reworded", "A\n\nB"] });
        await focusButton(s, BAND_ROW, "Continue");
        await press(s.c, "Enter");
        await waitRepo("the end of the rebase", () => !gitFile(w.repo, "rebase-merge"));
        await outcome(s, REBASE_DONE(d, rev(w.repo, "HEAD")));
        await bandGone(s);
        const after = line(w.repo, w.base);
        expect(messages(w.repo, w.base)).toEqual(["C", "D reworded", "A\n\nB"]);
        // No commit left the list, so the files and the index stay the same.
        expect({ symbolic: after.symbolic, index: after.index, status: after.status, tree: g(w.repo, ["rev-parse", "HEAD^{tree}"]) }).toEqual({ symbolic: before.symbolic, index: before.index, status: before.status, tree: g(w.repo, ["rev-parse", `${d}^{tree}`]) });
      } finally {
        await end(s);
      }
    },
    caseTimeout(60),
  );

  test.skipIf(reason !== null)(
    "Create fixup commit from History makes fixup! of the commit, and Autosquash in the rebase editor folds it into that commit",
    async () => {
      const w = buildLine("t38-fixup", ["A", "B"]);
      const [a, b] = w.oids as [string, string];
      writeFileSync(join(w.repo, "A.txt"), "A fixed\n");
      g(w.repo, ["add", "--", "A.txt"]);
      const s = await session("fixup", w);
      try {
        await toItem(s, a, ITEM_FIXUP);
        await until<string>(s.c, "the target of the fixup", `document.querySelector('[data-view="commit"] [data-slot=target-chip]')?.textContent ?? ''`, (v) => v.includes(`Fixup for ${short(a)} A`), ACTION_WAIT_MS);
        const commit = `[...document.querySelectorAll('[data-view="commit"] button')].find((e) => (e.getAttribute('aria-label') ?? e.textContent.trim()) === ${js(COMMIT_BUTTON)})`;
        await until<boolean>(s.c, "the available Commit button", `!!(${commit}) && !(${commit}).disabled && (${commit}).getAttribute('aria-disabled') !== 'true'`, (v) => v, ACTION_WAIT_MS);
        await focusOn(s.c, commit, "Commit");
        await press(s.c, "Enter");
        await waitRepo("the fixup commit", () => rev(w.repo, "HEAD") !== b);
        const fixup = rev(w.repo, "HEAD");
        expect(g(w.repo, ["log", "-1", "--format=%s %P"]).trim()).toBe(`fixup! A ${b}`);
        await uia(s.app.pid, HISTORY_VIEW, ControlType.Button, invoke);
        await until<string | null>(s.c, "the HEAD row of the fixup", headRow, (v) => v === fixup, ACTION_WAIT_MS);
        await openEditor(s, w.base, [[a, "pick"], [b, "pick"], [fixup, "pick"]]);
        // The fixture sets no `rebase.autoSquash`, so the switch starts off.
        const autosquash = `document.querySelector('[data-slot=rebase-options] [role=switch]')`;
        expect(await s.c.evaluate<string | null>(`${autosquash}?.getAttribute('aria-checked') ?? null`)).toBe("false");
        await focusOn(s.c, autosquash, "Autosquash");
        await press(s.c, "Enter");
        await todoIs(s, [[a, "pick"], [fixup, "fixup"], [b, "pick"]]);
        await press(s.c, "Enter", MOD.Ctrl);
        await waitRepo("the rebased branch", () => !gitFile(w.repo, "rebase-merge") && rev(w.repo, "HEAD") !== fixup);
        await outcome(s, REBASE_DONE(fixup, rev(w.repo, "HEAD")));
        expect({ messages: messages(w.repo, w.base), a: g(w.repo, ["show", "HEAD~1:A.txt"]), tree: g(w.repo, ["rev-parse", "HEAD^{tree}"]), status: g(w.repo, ["status", "--porcelain"]) }).toEqual({ messages: ["B", "A"], a: "A fixed\n", tree: g(w.repo, ["rev-parse", `${fixup}^{tree}`]), status: "" });
      } finally {
        await end(s);
      }
    },
    caseTimeout(50),
  );

  test.skipIf(reason !== null)(
    "023: a hook that refuses a reword shows its output in the band; after a commit outside Arbareto the band shows its three lines without a scroll",
    async () => {
      const w = buildLine("t38-missing", ["A", "B"]);
      const [a, b] = w.oids as [string, string];
      const block = join(w.repo, ".git", "block");
      writeFileSync(join(w.repo, ".git", "hooks", "pre-commit"), "#!/bin/sh\nif [ -f .git/block ]; then echo 'refused by the hook' >&2; exit 1; fi\n");
      writeFileSync(block, "");
      const s = await session("missing", w);
      try {
        await openEditor(s, w.base, [[a, "pick"], [b, "pick"]]);
        await press(s.c, "Home");
        await press(s.c, "r");
        await todoIs(s, [[a, "reword"], [b, "pick"]]);
        await reword(s, a, "A reworded");
        await press(s.c, "Enter", MOD.Ctrl);
        await uia(s.app.pid, TRUST_MAIN, undefined, () => {});
        await uia(s.app.pid, TRUST, ControlType.Button, invoke);
        await until<string>(s.c, "the hook output in the band", `${BAND_ROW}?.querySelector('pre[aria-label="Git output"]')?.textContent ?? ''`, (v) => v.includes("refused by the hook"), ACTION_WAIT_MS);
        expect(gitFile(w.repo, "rebase-merge")).toBe(true);
        rmSync(block);
        g(w.repo, ["commit", "-q", "--allow-empty", "-m", "mine"]);
        await press(s.c, "F5");
        await until<boolean>(s.c, "the missing-message line", `[...(${BAND_ROW}?.children ?? [])].some((e) => e.textContent === ${js(MISSING(a))})`, (v) => v, ACTION_WAIT_MS);
        await settle(s.c);
        // The sentence, the actions, and the missing-message line lie in the shown part of the band.
        const band = await s.c.evaluate<{ profile: string | null; scrollTop: number; lines: { text: string; shown: boolean }[] }>(`(() => {
          const box = document.querySelector('[data-slot=notice-band]');
          const area = box.getBoundingClientRect();
          const row = ${BAND_ROW};
          const at = [...row.children].findIndex((e) => e.textContent === ${js(MISSING(a))});
          return { profile: document.querySelector('[data-profile]')?.dataset.profile ?? null, scrollTop: box.scrollTop, lines: [...row.children].slice(at - 2, at + 1).map((e) => { const b = e.getBoundingClientRect(); return { text: e.textContent, shown: b.height > 0 && b.top >= area.top - 1 && b.bottom <= area.bottom + 1 && b.bottom <= innerHeight + 1 }; }) };
        })()`);
        console.log(`GEOMETRY ${TASK}: band ${js(band)}`);
        expect({ scrollTop: band.scrollTop, shown: band.lines.map((l) => l.shown), actions: band.lines[1]?.text.includes("Continue"), last: band.lines[2]?.text }).toEqual({ scrollTop: 0, shown: [true, true, true], actions: true, last: MISSING(a) });
      } finally {
        await end(s);
      }
    },
    caseTimeout(50),
  );

  // ---- Feature 018: Create pull request ----

  // The case never chooses the item: with a known default branch it opens the browser.
  test.skipIf(reason !== null)(
    "018: Create pull request is in the Repository menu; without a known default branch it is unavailable and names the push remote and the command",
    async () => {
      const w = buildLine("t38-pull-request", ["A"]);
      g(w.repo, ["remote", "add", "origin", "https://github.com/o/r.git"]);
      g(w.repo, ["update-ref", "refs/remotes/origin/main", "main"]);
      g(w.repo, ["switch", "-q", "-c", "topic"]);
      g(w.repo, ["update-ref", "refs/remotes/origin/topic", "topic"]);
      g(w.repo, ["config", "branch.topic.remote", "origin"]);
      g(w.repo, ["config", "branch.topic.merge", "refs/heads/topic"]);
      const s = await session("pull-request", w);
      try {
        await uia(s.app.pid, "Repository", ControlType.MenuItem, expand);
        const item = `[...document.querySelectorAll('[role=menuitem]')].find((i) => i.textContent.trim() === 'Create pull request')`;
        await until<string | null>(s.c, "the refusal of Create pull request", `document.getElementById((${item})?.getAttribute('aria-describedby') ?? '')?.textContent ?? null`, (v) => v === NO_DEFAULT_BRANCH, ACTION_WAIT_MS);
        expect(await s.c.evaluate<string | null>(`(${item}).getAttribute('aria-disabled')`)).toBe("true");
        // UI Automation gets a change of the page later than the page shows it.
        for (const end = performance.now() + KEY_WAIT_MS; await uia(s.app.pid, "Create pull request", ControlType.MenuItem, isEnabled); await Bun.sleep(10)) {
          if (performance.now() >= end) throw new Error(`UI Automation says that Create pull request is available for ${KEY_WAIT_MS} ms`);
        }
      } finally {
        await end(s);
      }
    },
    caseTimeout(12),
  );
});

describe("uiaFocusOnCancel with fake elements", () => {
  const named = (name: string) => ({ name, release() {} }) as unknown as Element;
  const throwing = (error: Error) => ({ get name(): string { throw error; }, release() {} }) as unknown as Element;
  const gone = () => throwing(new UiaError("COM_FAILED", "get_CurrentName returned 0x80040201", 0x8004_0201));
  const cancel = named("Cancel");
  const hard = named(HARD_CONFIRM);
  // `cancels(pass)` gives the "Cancel" FindAll result of each pass, from 1.
  function fake(cancels: (pass: number) => Element[]) {
    const run = { passes: 0 };
    const io = { ...UIA_IO, foregroundSkip: () => "fake foreground", hasKeyboardFocus: (b: Element) => b === cancel, findAll: async (_pid: number, name: string) => (name === "Cancel" ? cancels(++run.passes) : [hard]) };
    return { run, io };
  }

  test("a gone element fails only its pass; a later pass finds Cancel again", async () => {
    const { run, io } = fake((pass) => (pass === 1 ? [gone(), cancel] : [cancel]));
    await uiaFocusOnCancel(1, "fake", HARD_CONFIRM, io);
    expect(run.passes).toBeGreaterThanOrEqual(2);
  });

  test("a Cancel that stays gone never passes", async () => {
    const { io } = fake(() => [gone()]);
    await expect(uiaFocusOnCancel(1, "fake", HARD_CONFIRM, io)).rejects.toThrow(`fake: no UIA HasKeyboardFocus on Cancel alone after ${MAX_WAIT_MS} ms`);
  }, MAX_WAIT_MS + 5_000);

  test("another HRESULT fails at once", async () => {
    const { run, io } = fake(() => [throwing(new UiaError("COM_FAILED", "get_CurrentName returned 0x80131505", 0x8013_1505)), cancel]);
    await expect(uiaFocusOnCancel(1, "fake", HARD_CONFIRM, io)).rejects.toMatchObject({ hresult: 0x8013_1505 });
    expect(run.passes).toBe(1);
  });

  test("a plain Error fails at once", async () => {
    const { run, io } = fake(() => [throwing(new Error("plain")), cancel]);
    await expect(uiaFocusOnCancel(1, "fake", HARD_CONFIRM, io)).rejects.toThrow("plain");
    expect(run.passes).toBe(1);
    const twice = fake(() => [cancel, cancel]);
    await expect(uiaFocusOnCancel(1, "fake", HARD_CONFIRM, twice.io)).rejects.toThrow("fake: the confirmation needs one Cancel and one");
    expect(twice.run.passes).toBe(1);
  });
});
