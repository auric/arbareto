// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T061 to T063: the stash actions in the packaged app-folder copy (`ARBARETO_APP_DIR`). Spec US1 to US5, FR-034, SC-008; plan.md D10, D15, "Texts"; research.md R12. `Local: Windows`, `Local: package`.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input, never move the pointer, and never take the foreground.
// The app reads outside Git changes again only on a focused poll or F5 (watch.ts, requests.ts). So each outside Git change is followed by F5 through CDP.
// A right-click is the UIA ShowContextMenu call, which Chromium sends to the page as a `contextmenu` event (uia.ts `showContextMenu`).
// Each expected text is a literal copy of a plan.md "Texts" text. Each expected byte, index entry, and list comes from Git's own command on a copy (plan.md D15).
// No case invokes Copy commit ID or Copy command: the clipboard belongs to the user.
// Control mutation 9 (plan.md D15): Enter on the open Drop dialog runs "Drop stash". The K5 case then turns red.
// Controls T063-a (`scopedAction` without its `isComposing` check) and T063-b (`ctrlEnter` without its `isComposing` check) turn K9a and K9b red. Each control runs on its own mutated app copy.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fixtureDir, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { distroGitHost } from "../wsl/fixtures";
import { missingCapability, uncPath, useWslFolder, wslHost, type WslHost } from "../wsl/wsl-host";
import { assertTextScale, connectPage, freePort, holdIpc, keyEvents, MOD, watchIpc, type Cdp, type IpcCall, type IpcLog, type IpcTiming, type KeyEvent } from "./cdp";
import { decodePng, formatMeasurement, measure, THRESHOLD } from "./contrast";
import { appEnv, descendants, findInstalledApp, HISTORY_VIEW, PROBE_TIMEOUT_MS, processRecords, readAppFolder, SETTLED, startInstalledApp, WAIT_MS, waitExit, windowsTextSize, type OwnedProcess } from "./installed-app";
import { appCopy } from "./stash-app";
import { appendRecords, commit, copyRepo, entries, entryShape, gitText, initRepo, parseStashList, STASH_LIST, stashPush, stashRows, stateOf, writeFiles, type StashRow, type State } from "./stash-fixture";
import { acceleratorKey, close, contrastThemeOn, ControlType, expand, find, findAll, findLiveRegions, foregroundSkip, hasKeyboardFocus, invoke, MAX_CALL_MS, MAX_WAIT_MS, readText, setValue, showContextMenu, waitFocus, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts", "./contrast.ts", "./stash-app.ts", "./stash-fixture.ts", "../wsl/wsl-host.ts", "../wsl/fixtures.ts"]) printOrigin(helper, import.meta.dir);
// The package under test holds these sources. The `ORIGIN` line of `findInstalledApp` names the app-folder binary and its SHA-256.
for (const source of ["../../src/frontend/stash/StashesGroup.tsx", "../../src/frontend/stash/StashActions.tsx", "../../src/frontend/stash/StashPanel.tsx", "../../src/frontend/stash/StashDetails.tsx", "../../src/frontend/stash/texts.ts", "../../src/frontend/keyboard/shortcuts.ts"]) printOrigin(source, import.meta.dir);

const TASK = "T061";
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const caseTimeout = (steps: number) => steps * STEP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS;
const KEY_WAIT_MS = 10_000;
// A review, a run, and its reconcile reads.
const ACTION_WAIT_MS = 30_000;
const WALK = 40;
// Shortcuts.ts `sectionOrder`: one F6 pass visits at most 17 sections.
const F6_PASS = 17;
// Spec SC-008: the Windows text sizes of the check.
const SCALES = [150, 225] as const;
const WSL_DISTRO = "Ubuntu-26.04";
const WSL_GLOBAL = "[user]\n\tname = Arbareto Fixture\n\temail = fixture@arbareto.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n";

// ---- App texts (plan.md "Texts", word for word) ----

const n = (count: number) => count.toLocaleString("en-US");
// Plan.md "Texts" count rule (2026-12-06): a count of 1 takes the singular noun.
const files = (count: number) => (count === 1 ? "1 file" : `${n(count)} files`);
const T = {
  stashButton: "Stash changes",
  heading: "Stashes",
  apply: "Apply",
  pop: "Pop",
  branch: "Create branch from stash…",
  copy: "Copy commit ID",
  drop: "Drop stash…",
  dropKey: "Del",
  notStashLike: "This entry is not a stash commit. It has no index commit.",
  panelHeading: "Stash changes",
  message: "Message",
  includeUntracked: "Include untracked files",
  keepIndex: "Keep staged changes",
  staged: "Stash staged changes only",
  notWithStaged: 'Not available with "Stash staged changes only".',
  stagedNote: "The unstaged changes stay in the working files.",
  stash: "Stash",
  nothingToStash: 'Nothing to stash. Untracked files go into a stash only with "Include untracked files".',
  unborn: "The current branch has no commit yet. Git can stash only after the first commit.",
  applyTitle: (selector: string) => `Apply ${selector}`,
  popTitle: (selector: string) => `Pop ${selector}`,
  restoreIndex: "Restore staged changes",
  localChanges: "The working tree has local changes. Git stops and changes nothing when the entry touches a changed file.",
  inTheWaySummary: "Untracked files are in the way.",
  inTheWayBody: "The entry writes files at or above these paths, and other files exist there:",
  inTheWayRemedy: "Move or delete these files, then try again.",
  stagedChanges: (selector: string) => `Git cannot restore the staged state of ${selector} while other changes are staged. Nothing changed.`,
  stagedChangesRemedy: 'Commit or unstage your staged changes first. Or clear "Restore staged changes".',
  branchTitle: (selector: string) => `Create branch from ${selector}`,
  nameExists: (name: string) => `The branch ${name} exists. Use another name.`,
  branchButton: "Create branch",
  dropTitle: (selector: string) => `Drop ${selector}?`,
  dropLead: "Arbareto drops this stash entry:",
  dropWarning: "Arbareto cannot restore a dropped entry. Git can store it again by its commit ID, until Git removes unreachable objects.",
  dropButton: "Drop stash",
  pending: "Arbareto reads the Git facts.",
  stagedList: "Staged changes",
  workingList: "Working-file changes",
  untrackedList: "Untracked files",
  stashed: (selector: string, shortId: string) => `Stashed as ${selector} (${shortId}).`,
  applied: (selector: string, count: number) => `Applied ${selector}: ${files(count)} changed. The entry stays in the list.`,
  popped: (selector: string, count: number) => `Popped ${selector}: ${files(count)} changed. The entry left the list.`,
  branched: (branch: string, shortId: string, selector: string) => `Created ${branch} at ${shortId} and applied ${selector}. The entry left the list.`,
  dropped: (selector: string, shortId: string) => `Dropped ${selector} (${shortId}).`,
};
// The 015 key text of `KEYS.primary` (shortcuts.ts) on each confirm button.
const ctrlEnter = (label: string) => `${label} (Ctrl+Enter)`;
// 001 plan.md "History graph design": a short ID is the first 12 hex digits.
const short = (oid: string) => oid.slice(0, 12);
// Plan.md "Row menu": Apply, Pop, Create branch from stash…, then Copy commit ID, then the danger group with the key Del.
const STASH_MENU = [
  { label: null, items: [T.apply, T.pop, T.branch].map((label) => ({ label, danger: null, keys: null })) },
  { label: null, items: [{ label: T.copy, danger: null, keys: null }] },
  { label: null, items: [{ label: T.drop, danger: "true", keys: "Delete" }] },
];
const MENU_LABELS = STASH_MENU.flatMap((g) => g.items.map((i) => i.label));

// ---- CDP keys ----

// `cdp.ts` has no End, Space, or Menu key. winuser.h: VK_END 0x23, VK_SPACE 0x20, VK_APPS 0x5D.
const EXTRA: Record<string, { key: string; code: string; vk: number; text?: string }> = {
  End: { key: "End", code: "End", vk: 0x23 },
  Space: { key: " ", code: "Space", vk: 0x20, text: " " },
  ContextMenu: { key: "ContextMenu", code: "ContextMenu", vk: 0x5d },
};
function events(name: string, modifiers = 0): KeyEvent[] {
  const k = EXTRA[name];
  if (k === undefined) return keyEvents(name, modifiers, { typed: true, ...(name === "a" && modifiers === MOD.Ctrl ? { commands: ["selectAll"] } : {}) });
  if (modifiers !== 0) throw new Error(`no modifier form for ${name}`);
  const down: KeyEvent = { type: k.text === undefined ? "rawKeyDown" : "keyDown", key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, modifiers: 0, ...(k.text === undefined ? {} : { text: k.text, unmodifiedText: k.text }) };
  return [down, { type: "keyUp", key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, modifiers: 0 }];
}
async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  for (const params of events(name, modifiers)) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: ${name} mods=${modifiers}`);
}
// CDP `Input.insertText` commits text as an IME does. It sends no key event.
async function type(c: Cdp, text: string): Promise<void> {
  await c.send("Input.insertText", { text });
  console.log(`TEXT ${TASK}: ${JSON.stringify(text)}`);
}

const js = (value: unknown) => JSON.stringify(value);
const settle = (c: Cdp) => c.evaluate(`Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))).then(() => new Promise((done) => requestAnimationFrame(() => done(true))))`);

// ---- Page expressions ----

const open = (selector: string) => `[...document.querySelectorAll(${js(selector)})].filter((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))`;
const DIALOG = `${open("[role=alertdialog]")}[0]`;
const dialogTitle = `(${DIALOG})?.querySelector('[data-slot=dialog-title]')?.textContent ?? null`;
const MENU = `${open("[role=menu]")}[0]`;
const POPOVER = `${open("[data-slot=popover-content]")}[0]`;
// Base UI 1.9.0 `PopoverTitle` renders an `h2`.
const popoverTitle = `(${POPOVER})?.querySelector('h2')?.textContent ?? null`;
const popoverButton = (text: string) => `[...((${POPOVER})?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === ${js(text)})`;
const POPOVER_FIELD = `(${POPOVER})?.querySelector('input:not([type=checkbox])') ?? null`;
const nothingOpen = `${open("[role=menu]")}.length === 0 && ${open("[role=alertdialog]")}.length === 0 && ${open("[data-slot=popover-content]")}.length === 0`;
const GROUPS = `[...((${MENU})?.querySelectorAll('[data-slot=dropdown-menu-group]') ?? [])].map((g) => ({ label: g.querySelector('[data-slot=dropdown-menu-label]')?.textContent ?? null, items: [...g.querySelectorAll('[role=menuitem]')].map((i) => ({ label: i.querySelector('[data-slot=menu-label]')?.textContent ?? null, danger: i.getAttribute('data-danger'), keys: i.getAttribute('aria-keyshortcuts') })) }))`;
const REASONS = `[...((${MENU})?.querySelectorAll('[role=menuitem]') ?? [])].map((i) => ({ label: i.querySelector('[data-slot=menu-label]')?.textContent ?? null, reason: i.querySelector('[data-slot=menu-reason]')?.textContent ?? null, disabled: i.getAttribute('aria-disabled') === 'true' }))`;
const FOCUSED_ITEM = `document.activeElement?.closest('[role=menuitem]')?.querySelector('[data-slot=menu-label]')?.textContent ?? null`;
const menuItem = (label: string) => `[...((${MENU})?.querySelectorAll('[role=menuitem]') ?? [])].find((i) => i.querySelector('[data-slot=menu-label]')?.textContent === ${js(label)})`;
const statusTexts = `[...(document.querySelector('[data-slot=status-region] footer')?.querySelectorAll('[role=status]') ?? [])].map((e) => e.textContent.trim())`;
// OperationStatus.tsx: the workbench notice is the first footer status element, the one without a tabindex.
const NOTICE = `(document.querySelector('[data-slot=status-region] footer span[role=status]:not([tabindex])')?.textContent ?? '').trim()`;
const enabled = (button: string) => `(!!(${button}) && !(${button}).disabled && (${button}).getAttribute('aria-disabled') !== 'true')`;

const GROUP_ROOT = `document.querySelector('[data-slot=stashes-group]')`;
const GROUP_HEADING = `(${GROUP_ROOT})?.querySelector('button')?.getAttribute('aria-label') ?? null`;
const LISTBOX = `document.querySelector('[data-slot=stashes-group] [role=listbox]')`;
const OPTIONS = `[...document.querySelectorAll('[data-slot=stashes-group] [role=option]')]`;
// StashesGroup.tsx: the row children are the icon, then the selector, message, and relative date spans.
const GROUP_ROWS = `${OPTIONS}.map((r) => { const s = r.querySelectorAll(':scope > span'); return { selector: s[0]?.textContent ?? null, message: s[1]?.textContent ?? null, label: r.getAttribute('aria-label'), selected: r.getAttribute('aria-selected') === 'true', id: r.id, tabindex: r.getAttribute('tabindex') }; })`;
type DomRow = { selector: string | null; message: string | null; label: string | null; selected: boolean; id: string; tabindex: string | null };
// Plan.md "Texts" row name: `{selector}, {message}, commit {commit ID}, {absolute date}`. The date is a locale form, so the check stops at the commit ID.
const rowsOf = (dom: DomRow[]) =>
  dom.map((r) => {
    const prefix = `${r.selector}, ${r.message}, commit `;
    return { selector: r.selector, message: r.message, oid: r.label?.startsWith(prefix) ? r.label.slice(prefix.length).split(", ")[0]! : null };
  });
const SELECTION = `(() => { const l = ${LISTBOX}; const rows = ${OPTIONS}; return { active: l?.getAttribute('aria-activedescendant') ?? null, selected: rows.flatMap((r, i) => (r.getAttribute('aria-selected') === 'true' ? [i] : [])), ids: rows.map((r) => r.id) }; })()`;

const PANEL = `(document.querySelector('[data-slot=stash-panel]')?.closest('section') ?? null)`;
const PANEL_FIELD = `document.querySelector('[data-slot=stash-panel] textarea')`;
const STASH_BUTTON = `((${PANEL})?.querySelector('[data-slot=panel-foot] button[aria-keyshortcuts="Control+Enter"]') ?? null)`;
const PANEL_REASON = `(() => { const id = (${STASH_BUTTON})?.getAttribute('aria-describedby'); return id ? (document.getElementById(id)?.textContent ?? null) : null; })()`;
const checkbox = (label: string) => `[...document.querySelectorAll('[data-slot=stash-panel] input[type=checkbox]')].find((i) => i.closest('label')?.textContent.trim() === ${js(label)})`;
const BOXES = `[...document.querySelectorAll('[data-slot=stash-panel] input[type=checkbox]')].map((i) => { const id = i.getAttribute('aria-describedby'); return { label: i.closest('label')?.textContent.trim() ?? null, checked: i.checked, disabled: i.disabled, note: id ? (document.getElementById(id)?.textContent ?? null) : null }; })`;
const TOOLBAR_STASH = `document.querySelector(${js(`[data-section=header] button[aria-label="${T.stashButton}"]`)})`;

const DETAILS = `document.querySelector('[data-slot=stash-details]')`;
const DETAILS_TITLE = `(${DETAILS})?.querySelector('h2')?.textContent ?? null`;
const DETAIL_LISTS = `[...document.querySelectorAll('[data-slot=stash-details] [data-slot=changed-files]')].map((s) => ({ heading: s.querySelector('h3')?.firstChild?.textContent ?? null, rows: [...s.querySelectorAll('[role=treeitem]')].map((r) => r.getAttribute('aria-label')).sort() }))`;

const historyRow = (oid: string) => `document.querySelector(${js(`[data-history-list] [role=option][data-row-id="${oid}"]`)})`;
const selectedRow = `(document.querySelector('[data-history-list] [role=option][aria-selected=true]')?.dataset.rowId ?? null)`;
const historyList = `document.querySelector('[data-history-list]')`;
const FILTER_FIELD = `document.querySelector(${js('input[aria-label="Filter commit messages"]')})`;
const SECTION = `(document.activeElement?.closest('[data-section]')?.getAttribute('data-section') ?? null)`;
const ACTIVE = `(() => { const a = document.activeElement; return { label: a?.getAttribute('aria-label') ?? null, text: a?.textContent?.trim().slice(0, 80) ?? null, tag: a?.tagName ?? null, dialog: a?.closest('[role=alertdialog]') !== null, guard: a?.hasAttribute('data-base-ui-focus-guard') === true }; })()`;
type Active = { label: string | null; text: string | null; tag: string | null; dialog: boolean; guard: boolean };

const FACTS = `(() => {
  const text = (e) => (e?.textContent ?? '').trim().slice(0, 300);
  const a = document.activeElement;
  return { active: a === null ? null : (a.getAttribute('aria-label') ?? a.tagName + ' ' + text(a).slice(0, 60)), status: text(document.querySelector('[data-slot=status-region] footer')), menus: [...document.querySelectorAll('[role=menu]')].map(text), dialogs: [...document.querySelectorAll('[role=alertdialog]')].map(text), popovers: [...document.querySelectorAll('[data-slot=popover-content]')].map(text) };
})()`;
async function until<T>(c: Cdp, what: string, expression: string, done: (value: T) => boolean, ms = KEY_WAIT_MS): Promise<T> {
  const value = await c.poll<T>(expression, done, ms);
  if (!done(value)) throw new Error(`${what} did not happen within ${ms} ms: ${js(value)} ${js(await c.evaluate<unknown>(FACTS).catch((e) => String(e)))}`);
  return value;
}
const active = (c: Cdp) => c.poll<Active>(ACTIVE, (a) => !a.guard, KEY_WAIT_MS);
async function keyTo(c: Cdp, key: string, what: string, done: (a: Active) => boolean): Promise<void> {
  for (let i = 0; i < WALK; i++) {
    if (done(await active(c))) return;
    await press(c, key);
  }
  if (done(await active(c))) return;
  throw new Error(`${what}: ${WALK} presses of ${key} did not reach it, the focus is on ${js(await active(c))}`);
}
// Tab or Shift+Tab until `target` has the focus.
async function tabTo(c: Cdp, target: string, what: string, modifiers = 0): Promise<void> {
  for (let i = 0; i <= WALK; i++) {
    await active(c);
    if (await c.evaluate<boolean>(`document.activeElement === (${target}) && document.activeElement !== null`)) return;
    if (i < WALK) await press(c, "Tab", modifiers);
  }
  throw new Error(`${what}: ${WALK} presses of Tab did not reach it, the focus is on ${js(await active(c))}`);
}
async function f6To(c: Cdp, section: string): Promise<void> {
  for (let i = 0; i < F6_PASS && (await c.evaluate<string | null>(SECTION)) !== section; i++) await press(c, "F6");
  await until<string | null>(c, `the focus in the ${section} section`, SECTION, (v) => v === section);
}
async function focusOn(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} shows`, `!!(${expression})`, (v) => v, ACTION_WAIT_MS);
  await c.evaluate(`(${expression}).focus(); true`);
  await until<boolean>(c, `${what} has focus`, `document.activeElement === (${expression})`, (v) => v);
}

// ---- Accessibility, focus, and contrast through CDP (SC-008, the 012 T045 method) ----

// No list role: a list is no control (SC-008), and the details parents list (StashDetails.tsx) has no name.
const NAMED_ROLES = ["button", "menuitem", "treeitem", "option", "listbox", "checkbox", "textbox"];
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
type FocusStyle = { outline: string; width: string; shadow: string };
const focusVisible = (s: FocusStyle) => (s.outline !== "none" && Number.parseFloat(s.width) > 0) || s.shadow !== "none";
type Scheme = "dark" | "light" | "forced" | "windows-contrast";
async function emulate(c: Cdp, scheme: Exclude<Scheme, "windows-contrast">): Promise<void> {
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

// GetFocusedElement gives the system focus, which exists only in the foreground window. An agent session never owns the foreground.
// Chromium `AXPlatformNodeWin` sets HasKeyboardFocus on the element with the DOM focus, with no window focus check.
async function uiaFocusOnCancel(processId: number, what: string, other: string): Promise<void> {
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
      seen = buttons.map((b) => ({ name: b.name, hasKeyboardFocus: hasKeyboardFocus(b) }));
      if (js(seen) === js([{ name: "Cancel", hasKeyboardFocus: true }, { name: other, hasKeyboardFocus: false }])) break;
    } finally {
      for (const b of buttons) b.release();
    }
    if (performance.now() >= end) throw new Error(`${what}: no UIA HasKeyboardFocus on Cancel alone after ${MAX_WAIT_MS} ms: ${js(seen)}`);
  }
  console.log(`OBSERVATION ${TASK}: ${what}: UIA HasKeyboardFocus on Cancel (provider focus, the DOM focus source); system focus unverified: ${foreground}`);
}

// Polls the polite live regions until one reads `text` (tests/windows/uia.test.ts `waitStatus`).
async function waitStatus(processId: number, text: string, ms = ACTION_WAIT_MS): Promise<void> {
  const seen = new Set<string>();
  for (const end = performance.now() + ms; performance.now() < end; await Bun.sleep(50)) {
    for (const region of await findLiveRegions(processId, Math.max(0, Math.min(MAX_WAIT_MS, Math.ceil(end - performance.now()))))) {
      try {
        seen.add(readText(region));
      } finally {
        region.release();
      }
    }
    if (seen.has(text)) return;
  }
  throw new Error(`no status region reads ${js(text)} after ${ms} ms: ${js([...seen])}`);
}

// ---- The run reply (data-model §9) ----

type RunReply = { state: string; code?: string; result?: { changed?: { count?: number } } };
async function runReply(ipc: IpcLog, count: number): Promise<RunReply> {
  const calls = await ipc.wait("run_workbench", count, ACTION_WAIT_MS);
  const reply = await ipc.body<RunReply>(calls[count - 1]!);
  console.log(`RUN_REPLY ${TASK}: state=${reply.state} code=${reply.code ?? "-"} changed=${js(reply.result?.changed?.count ?? null)}`);
  return reply;
}
const sent = (ipc: IpcLog, command: string) => ipc.calls().filter((t) => t.command === command).length;

// ---- Git facts of the cases ----

// git-diff-tree(1) `--name-status` letters, and CommitChanges.tsx `STATUS_WORD`.
const WORD: Record<string, string> = { A: "added", D: "deleted", M: "modified", T: "type changed" };
function diffRows(repo: string, from: string, to: string): string[] {
  const f = gitText(repo, ["diff-tree", "-r", "-z", "--no-renames", "--name-status", from, to]).split("\0");
  f.pop();
  const rows: string[] = [];
  for (let k = 0; k + 1 < f.length; k += 2) rows.push(`${f[k + 1]}, ${WORD[f[k]!] ?? `status ${f[k]}`}`);
  return rows.sort();
}
// Plan.md D5: the untracked part compares parent 3 with the empty tree, so each path is added.
const addedRows = (repo: string, commitId: string) =>
  gitText(repo, ["ls-tree", "-r", "-z", "--name-only", commitId])
    .split("\0")
    .filter((p) => p !== "")
    .map((p) => `${p}, added`)
    .sort();
const parentsOf = (repo: string, oid: string) => gitText(repo, ["--no-replace-objects", "rev-list", "--parents", "-n", "1", oid]).trim().split(" ").slice(1);

// H with a.txt and b.txt on main.
function base(name: string): { repo: string; h: string } {
  const repo = initRepo(name);
  const h = commit(repo, { "a.txt": "a\n", "b.txt": "b\n" }, "H");
  return { repo, h };
}
// Entries e1 to e<count>, oldest first. Each has a staged a.txt change, an unstaged b.txt change, and the untracked u<k>.txt.
function threeParts(repo: string, count: number): string[] {
  const oids: string[] = [];
  for (let k = 1; k <= count; k++) {
    writeFiles(repo, { "a.txt": `a${k}\n`, "b.txt": `b${k}\n`, [`u${k}.txt`]: `u${k}\n` });
    gitText(repo, ["add", "--", "a.txt"]);
    oids.push(stashPush(repo, ["-u", "-m", `e${k}`]));
  }
  return oids;
}

describe.skipIf(process.platform !== "win32")("T061 to T063 packaged stash actions", () => {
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
  afterEach(stopOwned, 2 * WAIT_MS + PROBE_TIMEOUT_MS);
  afterAll(async () => {
    await stopOwned();
    close();
  }, 2 * WAIT_MS + PROBE_TIMEOUT_MS);
  useFixtureRoot();

  // The 012 discovery form: without `ARBARETO_APP_DIR`, no case starts an app. The installed package does not hold feature 015.
  const appDir = process.env.ARBARETO_APP_DIR ? null : "missing capability app-folder: set ARBARETO_APP_DIR to the copied app folder (012 research.md R7 T041)";
  const discovery = appDir === null ? findInstalledApp(readAppFolder) : { skip: appDir };
  const installed = "app" in discovery ? appCopy(discovery.app) : null;
  if (installed !== null) console.log(`APP ${TASK}: exe=${installed.exe} sha256=${installed.sha256}`);
  const others = installed === null ? [] : processRecords().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
  const reason =
    installed === null ? (discovery as { skip: string }).skip : GIT === null ? "Git executable absent" : others.length > 0 ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}` : null;
  if (reason !== null) console.log(`SKIP ${TASK} app: ${reason}`);

  // Each case prints its own skip reason.
  function kase(id: string, skip: string | null, name: string, body: () => Promise<void>, ms: number): void {
    if (skip !== null) console.log(`SKIP ${TASK} ${id}: ${skip}`);
    test.skipIf(skip !== null)(`${id}: ${name}`, body, ms);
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

  type Session = { app: OwnedProcess; c: Cdp; ipc: IpcLog };
  let starts = 0;
  // `folder` is a fixture repository, or the UNC path of a distro repository with `wsl`. `ready` is the page condition after the open.
  async function session(label: string, folder: string, ready: string, wsl = false): Promise<Session> {
    const top = wsl ? null : gitText(folder, ["rev-parse", "--show-toplevel"]).trim();
    const shown = (v: string | null) => (top === null ? v !== null && v.startsWith(`${basename(folder)}, `) : v === `${basename(top)}, ${top}`);
    const env = appEnv(fixtureDir(`${label}-${++starts}-app`), false);
    const port = freePort();
    env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    const app = startInstalledApp(installed!, env);
    owned.add(app);
    console.log(`STARTED ${TASK}: ${app.pid} ${label} port=${port} profile=${env.set.ARBARETO_PROFILE_ROOT}`);
    await uia(app.pid, "Select Git", ControlType.Button, invoke);
    const c = await connectPage(port, MAX_WAIT_MS);
    sockets.add(c);
    const ipc = await watchIpc(c);
    await uia(app.pid, "Use this Git", undefined, invoke);
    await uia(app.pid, "Open folder… (Ctrl+O)", undefined, invoke);
    await uia(app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, folder));
    await uia(app.pid, "Select Folder", ControlType.Button, invoke);
    // A WSL folder asks for its distro Git in a native confirmation (src-tauri/src/dialogs.rs `wsl_git_confirmation`).
    if (wsl) await uia(app.pid, "Use this Git", undefined, invoke);
    try {
      await until<string | null>(c, "the open repository", `document.querySelector('button[aria-keyshortcuts="Control+R"]')?.getAttribute('aria-label') ?? null`, shown, ACTION_WAIT_MS);
    } catch (error) {
      for (const r of descendants(app.pid)) console.log(`CHILD ${TASK}: ${r.pid} ${r.name} ${js(r.commandLine?.slice(0, 400) ?? null)}`);
      throw error;
    }
    if (await c.evaluate<boolean>(`document.querySelector('[data-view="history"]')?.hidden !== false`)) await uia(app.pid, HISTORY_VIEW, ControlType.Button, invoke);
    await until<boolean>(c, "the open state", ready, (v) => v, ACTION_WAIT_MS);
    await until<boolean>(c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
    // The constrained profile starts with the References section closed (001 plan "References sidebar").
    if ((await c.evaluate<string | null>(`document.querySelector('[data-profile]')?.getAttribute('data-profile') ?? null`)) === "constrained") {
      const toggle = `document.querySelector('button[aria-label="Show references"]')`;
      await focusOn(c, toggle, "the Show references toggle");
      await press(c, "Enter");
      await until<string | null>(c, "the open References section", `(${toggle})?.getAttribute('aria-expanded') ?? null`, (v) => v === "true");
      console.log(`OBSERVATION ${TASK}: ${label} constrained profile, References section opened`);
    }
    // A focused window polls for outside changes (requests.ts). The cases assume no focus and send F5.
    console.log(`OBSERVATION ${TASK}: ${label} document.hasFocus() ${await c.evaluate<boolean>("document.hasFocus()")}`);
    return { app, c, ipc };
  }
  const headShown = (head: string) => `document.querySelector('[data-view="history"]')?.hidden === false && !!(${historyRow(head)})`;
  async function end(s: Session): Promise<void> {
    s.c.close();
    sockets.delete(s.c);
    s.app.stop();
    owned.delete(s.app);
    expect(await waitExit(s.app)).not.toBeNull();
  }

  // ---- Steps ----

  // The heading names the count only after the first `readStashes` result, so an empty list waits for it too.
  async function groupIs(s: Session, rows: StashRow[], what: string): Promise<void> {
    const want = js({ heading: `${T.heading}, ${rows.length}`, rows });
    await until<{ heading: string | null; rows: DomRow[] }>(s.c, `${what}: the Stashes group equals git stash list`, `({ heading: ${GROUP_HEADING}, rows: ${GROUP_ROWS} })`, (v) => js({ heading: v.heading, rows: rowsOf(v.rows) }) === want, ACTION_WAIT_MS);
  }
  async function toStashes(s: Session): Promise<void> {
    if (await s.c.evaluate<boolean>(`document.activeElement === (${LISTBOX}) && document.activeElement !== null`)) return;
    await f6To(s.c, "references");
    await tabTo(s.c, LISTBOX, "the Stashes list");
  }
  async function toToolbarStash(s: Session): Promise<void> {
    await f6To(s.c, "header");
    await tabTo(s.c, TOOLBAR_STASH, "the toolbar Stash button");
  }
  async function selectRow(s: Session, index: number): Promise<void> {
    await until<{ active: string | null; selected: number[]; ids: string[] }>(s.c, `the selected row ${index}`, SELECTION, (v) => js(v.selected) === js([index]) && v.active === v.ids[index], KEY_WAIT_MS);
  }
  async function openPanel(s: Session): Promise<void> {
    await toToolbarStash(s);
    await press(s.c, "Enter");
    await until<boolean>(s.c, "the first focus on the Message field", `document.activeElement === (${PANEL_FIELD}) && document.activeElement !== null`, (v) => v);
  }
  // Shift+F10 on the list opens the menu of the selected row with the focus on its first item. ArrowDown walks to `label`.
  async function toItem(s: Session, selector: string, label: string): Promise<void> {
    await press(s.c, "F10", MOD.Shift);
    await until<string | null>(s.c, `the menu ${selector}`, `(${MENU})?.getAttribute('aria-label') ?? null`, (v) => v === selector);
    await until<string | null>(s.c, "the focus on the first item", FOCUSED_ITEM, (v) => v === T.apply);
    for (let i = 0; i < MENU_LABELS.length && (await s.c.evaluate<string | null>(FOCUSED_ITEM)) !== label; i++) await press(s.c, "ArrowDown");
    await until<string | null>(s.c, `the focus on ${label}`, FOCUSED_ITEM, (v) => v === label);
  }
  async function escapeToList(s: Session, what: string): Promise<void> {
    await press(s.c, "Escape");
    await until<boolean>(s.c, `the closed layer and the focus on the Stashes list after ${what}`, `${nothingOpen} && document.activeElement === (${LISTBOX})`, (v) => v);
  }
  async function closedWithoutRun(s: Session, repo: string, what: string, before: State): Promise<void> {
    await until<boolean>(s.c, `the closed dialog after ${what}`, `${open("[role=alertdialog]")}.length === 0`, (v) => v);
    await settle(s.c);
    expect({ what, runs: sent(s.ipc, "run_workbench"), state: stateOf(repo) }).toEqual({ what, runs: 0, state: before });
  }
  async function dropOpen(s: Session, row: StashRow): Promise<void> {
    await until<string | null>(s.c, `the Drop dialog of ${row.selector}`, dialogTitle, (v) => v === T.dropTitle(row.selector), ACTION_WAIT_MS);
    await until<Active>(s.c, "the first focus on Cancel", ACTIVE, (a) => a.dialog && a.text === "Cancel");
    const facts = await s.c.evaluate<{ buttons: string[]; lead: string | null; warning: boolean; facts: string[] }>(
      `(() => { const d = ${DIALOG}; return { buttons: [...d.querySelectorAll('button')].map((b) => b.textContent.trim()), lead: d.querySelector('[data-slot=dialog-description]')?.textContent ?? null, warning: [...d.querySelectorAll('span')].some((e) => e.textContent === ${js(T.dropWarning)}), facts: [...d.querySelectorAll('dt, dd')].map((e) => e.textContent) }; })()`,
    );
    expect(facts).toEqual({ buttons: ["Cancel", T.dropButton], lead: T.dropLead, warning: true, facts: ["Entry", row.selector, "Message", row.message, "ID", row.oid] });
  }
  async function outcome(s: Session, text: string): Promise<void> {
    await until<string[]>(s.c, `the outcome ${text}`, statusTexts, (v) => v.includes(text), ACTION_WAIT_MS);
    await waitStatus(s.app.pid, text);
  }
  async function payloadOf<T>(s: Session, call: IpcCall): Promise<T | undefined> {
    const { postData, base64Encoded } = (await s.c.send("Network.getRequestPostData", { requestId: call.requestId })) as { postData: string; base64Encoded?: boolean };
    return (JSON.parse(Buffer.from(postData, base64Encoded ? "base64" : "utf8").toString("utf8")) as { payload?: T }).payload;
  }
  // requests.ts `refresh`: only F5 sends `readWorkspace` with `refresh: true` (as history-revert-perf.test.ts `refreshed`).
  async function f5(s: Session): Promise<void> {
    await until<boolean>(s.c, "no open layer before F5", nothingOpen, (v) => v);
    const calls = s.ipc.calls();
    let next = calls.length;
    await press(s.c, "F5");
    let found: IpcTiming | undefined;
    for (const end = performance.now() + ACTION_WAIT_MS; found?.end == null; await Bun.sleep(50)) {
      for (; found === undefined && next < calls.length; next++) if (calls[next]!.command === "read_workspace" && (await payloadOf<{ refresh?: unknown }>(s, calls[next]!))?.refresh === true) found = calls[next];
      if (performance.now() >= end) throw new Error(`F5: no refresh read_workspace reply within ${ACTION_WAIT_MS} ms`);
    }
    await until<boolean>(s.c, "a complete status read after F5", SETTLED, (v) => v, ACTION_WAIT_MS);
  }

  // ---- K1 to K7: User Stories 1 to 5 by keyboard only (SC-008) ----

  kase(
    "K1",
    reason,
    "US1.1 to US1.5, FR-003, FR-011, FR-012: F6 and Tab reach the toolbar Stash button; the panel opens on the Message field; Stash staged changes only turns off the two others; wip with Include untracked files and Ctrl+Enter equals git stash push -u -m wip on a copy; the focus returns to the button; a clean tree gives the nothing-to-stash reason",
    async () => {
      const { repo, h } = base("k1");
      writeFiles(repo, { "a.txt": "a1\n", "b.txt": "b1\n", "u.txt": "u\n" });
      gitText(repo, ["add", "--", "a.txt"]);
      const s = await session("k1", repo, headShown(h));
      try {
        await groupIs(s, [], "the empty list");
        await openPanel(s);
        await until<boolean>(s.c, "the available Stash button", enabled(STASH_BUTTON), (v) => v, ACTION_WAIT_MS);
        expect(await s.c.evaluate<string | null>(`(${STASH_BUTTON})?.textContent ?? null`)).toBe(ctrlEnter(T.stash));
        await type(s.c, "wip");
        await until<string | null>(s.c, "the message wip", `(${PANEL_FIELD})?.value ?? null`, (v) => v === "wip");
        // FR-012: the staged option turns off and clears the two others.
        await tabTo(s.c, checkbox(T.staged), T.staged);
        await press(s.c, "Space");
        const off = { checked: false, disabled: true, note: T.notWithStaged };
        await until<unknown>(s.c, "the staged-only state", BOXES, (v) => js(v) === js([{ label: T.includeUntracked, ...off }, { label: T.keepIndex, ...off }, { label: T.staged, checked: true, disabled: false, note: T.stagedNote }]));
        await press(s.c, "Space");
        const free = { checked: false, disabled: false, note: null };
        await until<unknown>(s.c, "the default options", BOXES, (v) => js(v) === js([{ label: T.includeUntracked, ...free }, { label: T.keepIndex, ...free }, { label: T.staged, ...free }]));
        await tabTo(s.c, checkbox(T.includeUntracked), T.includeUntracked, MOD.Shift);
        await press(s.c, "Space");
        await until<boolean>(s.c, "the checked Include untracked files", `(${checkbox(T.includeUntracked)})?.checked === true`, (v) => v);
        await until<boolean>(s.c, "the reviewed options", enabled(STASH_BUTTON), (v) => v, ACTION_WAIT_MS);
        const copy = copyRepo(repo);
        gitText(copy, ["stash", "push", "-q", "-u", "-m", "wip"]);
        const expected = stateOf(copy);
        await press(s.c, "Enter", MOD.Ctrl);
        expect((await runReply(s.ipc, 1)).state).toBe("succeeded");
        const { stash: _a, ...got } = stateOf(repo);
        const { stash: _b, ...want } = expected;
        expect(got).toEqual(want);
        const rows = stashRows(repo);
        expect(rows.map((r) => r.message)).toEqual(stashRows(copy).map((r) => r.message));
        const w = rows[0]!.oid;
        expect(entryShape(repo, w)).toEqual(entryShape(copy, stashRows(copy)[0]!.oid));
        expect(entryShape(repo, w)).toMatchObject({ parents: 3, parent1: h });
        await groupIs(s, rows, "after Stash");
        await outcome(s, T.stashed("stash@{0}", short(w)));
        // The closed panel returns the focus to its opener (DockedPanel).
        await until<boolean>(s.c, "the focus back on the toolbar Stash button", `document.activeElement === (${TOOLBAR_STASH})`, (v) => v);
        // US1.5: a clean tree.
        await press(s.c, "Enter");
        await until<string | null>(s.c, "the nothing-to-stash reason", PANEL_REASON, (v) => v === T.nothingToStash, ACTION_WAIT_MS);
        expect(await s.c.evaluate<string | null>(`(${STASH_BUTTON})?.getAttribute('aria-disabled') ?? null`)).toBe("true");
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the closed panel and the focus on the toolbar button", `(${PANEL}) === null && document.activeElement === (${TOOLBAR_STASH})`, (v) => v);
      } finally {
        await end(s);
      }
    },
    caseTimeout(60),
  );

  kase(
    "K2",
    reason,
    "US1.6: on a branch with no commit, the panel opened by keyboard shows Stash unavailable with the unborn reason; Escape changes nothing",
    async () => {
      const repo = initRepo("k2");
      writeFiles(repo, { "u.txt": "u\n" });
      const before = stateOf(repo);
      const s = await session("k2", repo, "true");
      try {
        await openPanel(s);
        await until<string | null>(s.c, "the unborn reason", PANEL_REASON, (v) => v === T.unborn, ACTION_WAIT_MS);
        expect(await s.c.evaluate<string | null>(`(${STASH_BUTTON})?.getAttribute('aria-disabled') ?? null`)).toBe("true");
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the closed panel", `(${PANEL}) === null`, (v) => v);
        expect({ runs: sent(s.ipc, "run_workbench"), state: stateOf(repo) }).toEqual({ runs: 0, state: before });
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  kase(
    "K3",
    reason,
    "US2.1, US2.3 to US2.5, FR-001, FR-002, FR-005, FR-009, FR-010, SC-005: the Stashes group equals git stash list and is one Tab stop; arrows, Home, and End move the selection; Enter sends no review; the details lists equal Git; History shows W with its stash label and no I or U row; Shift+F10 on the W row shows the stash@{0} group",
    async () => {
      const { repo, h } = base("k3");
      const [, e2, e3] = threeParts(repo, 3);
      const rows = stashRows(repo);
      const before = stateOf(repo);
      const s = await session("k3", repo, headShown(h));
      try {
        await groupIs(s, rows, "three entries");
        await toStashes(s);
        // FR-034: one Tab stop. The rows take no focus; the list holds `aria-activedescendant`.
        expect((await s.c.evaluate<DomRow[]>(GROUP_ROWS)).map((r) => r.tabindex)).toEqual([null, null, null]);
        expect(await s.c.evaluate<number>(`(${LISTBOX}).tabIndex`)).toBe(0);
        await press(s.c, "Tab");
        await until<boolean>(s.c, "the focus out of the Stashes group after Tab", `!(${GROUP_ROOT}).contains(document.activeElement)`, (v) => v);
        await press(s.c, "Tab", MOD.Shift);
        await until<boolean>(s.c, "the focus back on the list after Shift+Tab", `document.activeElement === (${LISTBOX})`, (v) => v);
        await selectRow(s, 0);
        for (const [key, index] of [["ArrowDown", 1], ["End", 2], ["Home", 0], ["ArrowUp", 0], ["ArrowDown", 1]] as const) {
          await press(s.c, key);
          await selectRow(s, index);
        }
        // M5: Enter does nothing.
        const reviews = sent(s.ipc, "review_workbench");
        await press(s.c, "Enter");
        await settle(s.c);
        expect({ reviews: sent(s.ipc, "review_workbench"), open: await s.c.evaluate<boolean>(nothingOpen) }).toEqual({ reviews, open: true });
        // US2.3: the details of stash@{1}.
        const [w2h, i2, u2] = parentsOf(repo, e2!);
        expect(w2h).toBe(h);
        const lists = [
          { heading: T.stagedList, rows: diffRows(repo, h, i2!) },
          { heading: T.workingList, rows: diffRows(repo, h, e2!) },
          { heading: T.untrackedList, rows: addedRows(repo, u2!) },
        ];
        await until<string | null>(s.c, "the details title", DETAILS_TITLE, (v) => v === rows[1]!.message, ACTION_WAIT_MS);
        await until<unknown>(s.c, "the three details lists", DETAIL_LISTS, (v) => js(v) === js(lists), ACTION_WAIT_MS);
        // US2.5: W shows with its stash label; I and U show no row.
        const [, i3, u3] = parentsOf(repo, e3!);
        const history = await s.c.evaluate<{ chip: string | null; i: boolean; u: boolean }>(`({ chip: (${historyRow(e3!)})?.querySelector('.chip[data-kind=stash] [data-chip-name]')?.textContent ?? null, i: !!(${historyRow(i3!)}), u: !!(${historyRow(u3!)}) })`);
        expect(history).toEqual({ chip: "stash", i: false, u: false });
        // Plan.md D10, M3: the History row menu of W holds the stash@{0} group.
        await focusOn(s.c, historyList, "the History list");
        await press(s.c, "Home");
        for (let i = 0; i < WALK && (await s.c.evaluate<string | null>(selectedRow)) !== e3; i++) await press(s.c, "ArrowDown");
        await until<string | null>(s.c, "the selected W row", selectedRow, (v) => v === e3);
        await press(s.c, "F10", MOD.Shift);
        const groups = await until<{ label: string | null; items: { label: string | null }[] }[]>(s.c, "the History row menu", GROUPS, (v) => v.length > 0);
        console.log(`MENU ${TASK}: History W row ${js(groups)}`);
        expect(groups.filter((g) => g.label === "stash@{0}").map((g) => g.items.map((i) => i.label))).toEqual([[T.apply, T.pop, T.branch, T.drop]]);
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the closed History menu", nothingOpen, (v) => v);
        expect(stateOf(repo)).toEqual(before);
      } finally {
        await end(s);
      }
    },
    caseTimeout(70),
  );

  kase(
    "K4",
    reason,
    "FR-004, FR-006, U-7: a right-click, Shift+F10, and the Menu key open the row menu named by the selector with the plan.md items; Drop stash… is danger with Del and UIA AcceleratorKey Delete; Escape returns the focus to the list; a one-parent entry gives the not-stash-like reasons and N11",
    async () => {
      const { repo, h } = base("k4");
      writeFiles(repo, { "a.txt": "a1\n" });
      stashPush(repo, ["-m", "e1"]);
      writeFiles(repo, { "a.txt": "a2\n" });
      stashPush(repo, ["-m", "e2"]);
      // Research.md R7: a one-parent commit on top. `git stash store` refuses it, so the record is written directly.
      const [one] = entries(repo, 1, [h], "one parent");
      appendRecords(repo, [{ oid: one!, message: "On main: one parent" }]);
      const rows = stashRows(repo);
      const before = stateOf(repo);
      const s = await session("k4", repo, headShown(h));
      try {
        await groupIs(s, rows, "two entries and a one-parent entry");
        const name = (await s.c.evaluate<DomRow[]>(GROUP_ROWS))[1]!.label!;
        const check = async (how: string, byKey: boolean) => {
          await until<string | null>(s.c, `the menu by ${how}`, `(${MENU})?.getAttribute('aria-label') ?? null`, (v) => v === "stash@{1}");
          const groups = await s.c.evaluate<unknown>(GROUPS);
          console.log(`MENU ${TASK}: ${how} ${js(groups)}`);
          expect({ how, groups }).toEqual({ how, groups: STASH_MENU });
          expect(await unnamed(s.c, MENU)).toEqual([]);
          if (byKey) await until<string | null>(s.c, "the focus on the first item", FOCUSED_ITEM, (v) => v === T.apply);
          await escapeToList(s, how);
        };
        await uia(s.app.pid, name, undefined, (row) => expect(showContextMenu(row)).toBe(0));
        await until<string | null>(s.c, "the menu of the right-clicked row", `(${MENU})?.getAttribute('aria-label') ?? null`, (v) => v === "stash@{1}");
        const drop = await s.c.evaluate<{ danger: string | null; keys: string | null; aria: string | null }>(`(() => { const i = ${menuItem(T.drop)}; return { danger: i.getAttribute('data-danger'), keys: i.querySelector('[data-slot=dropdown-menu-shortcut]')?.textContent ?? null, aria: i.getAttribute('aria-keyshortcuts') }; })()`);
        expect(drop).toEqual({ danger: "true", keys: T.dropKey, aria: "Delete" });
        expect(await uia(s.app.pid, T.drop, ControlType.MenuItem, acceleratorKey)).toBe("Delete");
        await check("a right-click", false);
        await selectRow(s, 1);
        await press(s.c, "F10", MOD.Shift);
        await check("Shift+F10", true);
        await press(s.c, "ContextMenu");
        await check("the Menu key", true);
        // U-7: the one-parent entry at stash@{0}.
        await press(s.c, "Home");
        await selectRow(s, 0);
        await until<string | null>(s.c, "the N11 details text", `(${DETAILS})?.querySelector(':scope > p')?.textContent ?? null`, (v) => v === T.notStashLike, ACTION_WAIT_MS);
        await press(s.c, "F10", MOD.Shift);
        await until<string | null>(s.c, "the menu of the one-parent entry", `(${MENU})?.getAttribute('aria-label') ?? null`, (v) => v === "stash@{0}");
        const reasons = await s.c.evaluate<unknown>(REASONS);
        console.log(`MENU ${TASK}: one-parent ${js(reasons)}`);
        const refused = { reason: T.notStashLike, disabled: true };
        expect(reasons).toEqual([
          { label: T.apply, ...refused },
          { label: T.pop, ...refused },
          { label: T.branch, ...refused },
          { label: T.copy, reason: null, disabled: false },
          { label: T.drop, ...refused },
        ]);
        await escapeToList(s, "the one-parent menu");
        await press(s.c, "Delete");
        await until<string>(s.c, "the not-stash-like notice after Del", NOTICE, (v) => v === T.notStashLike, ACTION_WAIT_MS);
        expect(await s.c.evaluate<boolean>(nothingOpen)).toBe(true);
        expect({ reviews: sent(s.ipc, "review_workbench"), runs: sent(s.ipc, "run_workbench"), state: stateOf(repo) }).toEqual({ reviews: 0, runs: 0, state: before });
      } finally {
        await end(s);
      }
    },
    caseTimeout(60),
  );

  kase(
    "K5",
    reason,
    "US4.1 to US4.4, FR-021, FR-022, SC-003, T093, mutation 9: Del shows the pending notice until the review returns, then the Drop dialog opens with Cancel focused for CDP and UIA; Enter right after the open and Escape change nothing; after an outside push, Tab and Enter on Drop stash remove only the reviewed entry as git stash drop does on a copy",
    async () => {
      const { repo, h } = base("k5");
      for (const k of [1, 2, 3]) {
        writeFiles(repo, { "a.txt": `a${k}\n` });
        stashPush(repo, ["-m", `e${k}`]);
      }
      const rows = stashRows(repo);
      const target = rows[1]!;
      const before = stateOf(repo);
      const s = await session("k5", repo, headShown(h));
      try {
        await groupIs(s, rows, "three entries");
        await toStashes(s);
        await press(s.c, "ArrowDown");
        await selectRow(s, 1);
        await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
        // T093, plan.md "Budgets" B1: the notice shows while the review is held in the page network layer.
        const hold = await holdIpc(s.c, s.ipc, "review_workbench", ACTION_WAIT_MS, () => press(s.c, "Delete"));
        try {
          await until<string>(s.c, "the pending notice while the review is held", NOTICE, (v) => v === T.pending);
          expect(await s.c.evaluate<number>(`${open("[role=alertdialog]")}.length`)).toBe(0);
        } finally {
          await hold.release();
        }
        await dropOpen(s, target);
        await until<string[]>(s.c, "the cleared pending notice", statusTexts, (v) => !v.includes(T.pending));
        expect(await unnamed(s.c, DIALOG)).toEqual([]);
        await uiaFocusOnCancel(s.app.pid, "Drop dialog", T.dropButton);
        // FR-021: Enter right after the open activates Cancel.
        await press(s.c, "Enter");
        await closedWithoutRun(s, repo, "Enter", before);
        await until<boolean>(s.c, "the focus back on the list", `document.activeElement === (${LISTBOX})`, (v) => v);
        await press(s.c, "Delete");
        await dropOpen(s, target);
        await press(s.c, "Escape");
        await closedWithoutRun(s, repo, "Escape", before);
        await until<boolean>(s.c, "the focus back on the list", `document.activeElement === (${LISTBOX})`, (v) => v);
        await press(s.c, "Delete");
        await dropOpen(s, target);
        // US4.4: another program pushes an entry after the review. The reviewed entry moves to stash@{2}.
        writeFiles(repo, { "a.txt": "outside\n" });
        stashPush(repo, ["-m", "outside"]);
        expect(stashRows(repo)[2]!.oid).toBe(target.oid);
        const copy = copyRepo(repo);
        gitText(copy, ["stash", "drop", "-q", "stash@{2}"]);
        const expected = stateOf(copy);
        await keyTo(s.c, "Tab", "the Drop stash button", (a) => a.dialog && a.text === T.dropButton);
        expect(focusVisible(await s.c.poll(FOCUS_STYLE, focusVisible, KEY_WAIT_MS))).toBe(true);
        await press(s.c, "Enter");
        expect((await runReply(s.ipc, 1)).state).toBe("succeeded");
        expect(stateOf(repo)).toEqual(expected);
        await outcome(s, T.dropped(target.selector, short(target.oid)));
        await groupIs(s, stashRows(repo), "after the drop");
      } finally {
        await end(s);
      }
    },
    caseTimeout(70),
  );

  kase(
    "K6",
    reason,
    "US3.1, US3.2, US3.4, FR-015: with an outside untracked c.txt and F5, Apply refuses with the path list and changes nothing; after its removal and F5, Pop with Ctrl+Enter equals git stash pop --index; with the popped b.txt staged, Apply refuses with the staged-changes texts; after git reset of b.txt and F5, Apply equals git stash apply --index on a copy",
    async () => {
      const { repo, h } = base("k6");
      writeFiles(repo, { "a.txt": "a1\n" });
      gitText(repo, ["add", "--", "a.txt"]);
      stashPush(repo, ["-m", "e1"]);
      writeFiles(repo, { "b.txt": "b2\n", "c.txt": "c2\n" });
      gitText(repo, ["add", "--", "b.txt"]);
      stashPush(repo, ["-u", "-m", "e2"]);
      const s = await session("k6", repo, headShown(h));
      try {
        await groupIs(s, stashRows(repo), "two entries");
        // US3.4: an untracked c.txt is in the way of the entry's parent 3.
        writeFiles(repo, { "c.txt": "outside\n" });
        await f5(s);
        const blocked = stateOf(repo);
        await toStashes(s);
        await press(s.c, "Home");
        await selectRow(s, 0);
        await toItem(s, "stash@{0}", T.apply);
        await press(s.c, "Enter");
        await until<string | null>(s.c, "the Apply popover", popoverTitle, (v) => v === T.applyTitle("stash@{0}"), ACTION_WAIT_MS);
        const refusal = await until<{ alert: string | null; paths: string[]; texts: string[]; buttons: string[] } | null>(
          s.c,
          "the in-the-way refusal",
          `(() => { const p = ${POPOVER}; if (!p) return null; return { alert: p.querySelector('[role=alert]')?.textContent ?? null, paths: [...p.querySelectorAll('ul li')].map((l) => l.textContent), texts: [...p.querySelectorAll('p')].map((e) => e.textContent), buttons: [...p.querySelectorAll('button')].map((b) => b.textContent.trim()) }; })()`,
          (v) => v?.alert === T.inTheWaySummary,
          ACTION_WAIT_MS,
        );
        expect({ paths: refusal!.paths, body: refusal!.texts.includes(T.inTheWayBody), remedy: refusal!.texts.includes(T.inTheWayRemedy), buttons: refusal!.buttons }).toEqual({ paths: ["c.txt"], body: true, remedy: true, buttons: ["Cancel"] });
        expect({ runs: sent(s.ipc, "run_workbench"), state: stateOf(repo) }).toEqual({ runs: 0, state: blocked });
        await escapeToList(s, "the refused Apply popover");
        writeFiles(repo, { "c.txt": null });
        await f5(s);
        // US3.2: Pop with Ctrl+Enter.
        await toStashes(s);
        await toItem(s, "stash@{0}", T.pop);
        await press(s.c, "Enter");
        await until<string | null>(s.c, "the Pop popover", popoverTitle, (v) => v === T.popTitle("stash@{0}"), ACTION_WAIT_MS);
        await until<boolean>(s.c, "the reviewed Pop", enabled(popoverButton(ctrlEnter(T.pop))), (v) => v, ACTION_WAIT_MS);
        expect(await s.c.evaluate<unknown>(`(() => { const i = (${POPOVER}).querySelector('input[type=checkbox]'); return { label: i.closest('label').textContent.trim(), checked: i.checked }; })()`)).toEqual({ label: T.restoreIndex, checked: true });
        let copy = copyRepo(repo);
        gitText(copy, ["stash", "pop", "-q", "--index"]);
        let expected = stateOf(copy);
        await press(s.c, "Enter", MOD.Ctrl);
        let reply = await runReply(s.ipc, 1);
        expect(reply.state).toBe("succeeded");
        expect(stateOf(repo)).toEqual(expected);
        await outcome(s, T.popped("stash@{0}", reply.result?.changed?.count ?? -1));
        await groupIs(s, stashRows(repo), "after Pop");
        // T096, D6 step 8: the Pop restored the staged b.txt, so Apply with "Restore staged changes" refuses.
        const popped = stateOf(repo);
        await toStashes(s);
        await press(s.c, "Home");
        await selectRow(s, 0);
        await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
        await toItem(s, "stash@{0}", T.apply);
        await press(s.c, "Enter");
        await until<string | null>(s.c, "the Apply popover", popoverTitle, (v) => v === T.applyTitle("stash@{0}"), ACTION_WAIT_MS);
        const stagedRefusal = await until<{ alert: string | null; texts: string[]; buttons: string[] } | null>(
          s.c,
          "the staged-changes refusal",
          `(() => { const p = ${POPOVER}; if (!p) return null; return { alert: p.querySelector('[role=alert]')?.textContent ?? null, texts: [...p.querySelectorAll('p')].map((e) => e.textContent), buttons: [...p.querySelectorAll('button')].map((b) => b.textContent.trim()) }; })()`,
          (v) => v?.alert === T.stagedChanges("stash@{0}"),
          ACTION_WAIT_MS,
        );
        expect({ remedy: stagedRefusal!.texts.includes(T.stagedChangesRemedy), buttons: stagedRefusal!.buttons }).toEqual({ remedy: true, buttons: ["Cancel"] });
        expect({ runs: sent(s.ipc, "run_workbench"), state: stateOf(repo) }).toEqual({ runs: 1, state: popped });
        await escapeToList(s, "the staged-changes refusal");
        // The oracle copy below starts from this reset state too.
        gitText(repo, ["reset", "-q", "--", "b.txt"]);
        await f5(s);
        // US3.1: Apply of e1 with local changes on other files (FR-036).
        await toStashes(s);
        await press(s.c, "Home");
        await selectRow(s, 0);
        await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
        await toItem(s, "stash@{0}", T.apply);
        await press(s.c, "Enter");
        await until<string | null>(s.c, "the Apply popover", popoverTitle, (v) => v === T.applyTitle("stash@{0}"), ACTION_WAIT_MS);
        await until<boolean>(s.c, "the reviewed Apply", enabled(popoverButton(ctrlEnter(T.apply))), (v) => v, ACTION_WAIT_MS);
        expect(await s.c.evaluate<string[]>(`[...(${POPOVER}).querySelectorAll('p')].map((e) => e.textContent)`)).toContain(T.localChanges);
        copy = copyRepo(repo);
        gitText(copy, ["stash", "apply", "-q", "--index"]);
        expected = stateOf(copy);
        await press(s.c, "Enter", MOD.Ctrl);
        reply = await runReply(s.ipc, 2);
        expect(reply.state).toBe("succeeded");
        expect(stateOf(repo)).toEqual(expected);
        await outcome(s, T.applied("stash@{0}", reply.result?.changed?.count ?? -1));
      } finally {
        await end(s);
      }
    },
    caseTimeout(80),
  );

  kase(
    "K7",
    reason,
    "US5.1, US5.2: the Create branch popover opens on the name field; main gives the name-exists refusal; rescue with Ctrl+Enter equals git stash branch rescue stash@{0} on a copy",
    async () => {
      const { repo, h } = base("k7");
      writeFiles(repo, { "a.txt": "a1\n", "b.txt": "b1\n" });
      gitText(repo, ["add", "--", "a.txt"]);
      stashPush(repo, ["-m", "e1"]);
      const s = await session("k7", repo, headShown(h));
      try {
        await groupIs(s, stashRows(repo), "one entry");
        await toStashes(s);
        await press(s.c, "Home");
        await selectRow(s, 0);
        await toItem(s, "stash@{0}", T.branch);
        await press(s.c, "Enter");
        await until<string | null>(s.c, "the Create branch popover", popoverTitle, (v) => v === T.branchTitle("stash@{0}"), ACTION_WAIT_MS);
        await until<boolean>(s.c, "the first focus on the name field", `document.activeElement === (${POPOVER_FIELD}) && document.activeElement !== null`, (v) => v);
        const before = stateOf(repo);
        await type(s.c, "main");
        await until<string | null>(s.c, "the name main", `(${POPOVER_FIELD})?.value ?? null`, (v) => v === "main");
        // StashActions.tsx BranchPopover: Ctrl+Enter does nothing until the open review returns.
        await until<boolean>(s.c, "the enabled Create branch button", enabled(popoverButton(ctrlEnter(T.branchButton))), (v) => v, ACTION_WAIT_MS);
        await press(s.c, "Enter", MOD.Ctrl);
        // Plan.md D10 0.1.8 flow: the run gives the name-exists refusal.
        await until<unknown>(s.c, "the name-exists refusal", `({ alert: (${POPOVER})?.querySelector('[role=alert]')?.textContent ?? null, invalid: (${POPOVER_FIELD})?.getAttribute('aria-invalid') ?? null })`, (v) => js(v) === js({ alert: T.nameExists("main"), invalid: "true" }), ACTION_WAIT_MS);
        const reviews = sent(s.ipc, "review_workbench");
        expect({ runs: sent(s.ipc, "run_workbench"), state: stateOf(repo) }).toEqual({ runs: 1, state: before });
        await press(s.c, "a", MOD.Ctrl);
        await type(s.c, "rescue");
        await until<string | null>(s.c, "the name rescue", `(${POPOVER_FIELD})?.value ?? null`, (v) => v === "rescue");
        const copy = copyRepo(repo);
        gitText(copy, ["stash", "branch", "rescue", "stash@{0}"]);
        const expected = stateOf(copy);
        await press(s.c, "Enter", MOD.Ctrl);
        expect((await runReply(s.ipc, 2)).state).toBe("succeeded");
        // Contract Δ3 "Run input" rule 6: the rescue uses the unused token, so no review goes out.
        expect(sent(s.ipc, "review_workbench")).toBe(reviews);
        expect(stateOf(repo)).toEqual(expected);
        await outcome(s, T.branched("rescue", short(h), "stash@{0}"));
      } finally {
        await end(s);
      }
    },
    caseTimeout(50),
  );

  // ---- K8, K9: constitution VI IME records (tasks T062, T063) ----

  // Each composition and key event in the capture phase, with the fields that `scopedAction` and the Stashes group read.
  const ARM_IME = `(() => { window.__t061 = []; if (!window.__t061Armed) { window.__t061Armed = true; for (const type of ['keydown', 'keyup', 'compositionstart', 'compositionupdate', 'compositionend', 'beforeinput', 'input']) window.addEventListener(type, (e) => { const t = e.target; const d = t?.getAttribute?.('aria-activedescendant') ?? null; window.__t061.push({ type: e.type, key: e.key ?? null, isComposing: e.isComposing ?? null, data: e.data ?? null, role: t?.getAttribute?.('role') ?? null, tag: t?.tagName ?? null, active: d, activeRole: d === null ? null : (document.getElementById(d)?.getAttribute('role') ?? null) }); }, true); } return true; })()`;
  type ImeEvent = { type: string; key: string | null; isComposing: boolean | null; data: string | null; role: string | null; tag: string | null; active: string | null; activeRole: string | null };
  const imeEvents = (c: Cdp) => c.evaluate<ImeEvent[]>("window.__t061.splice(0)");
  const compose = (c: Cdp, text: string) => c.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
  async function webView2(c: Cdp): Promise<void> {
    const version = String(((await c.send("Browser.getVersion")) as { product?: string }).product);
    console.log(`OBSERVATION ${TASK}: versions: WebView2 ${version} (major ${/\/(\d+)\./.exec(version)?.[1] ?? "unknown"}), Bun ${Bun.version}`);
  }
  // Each key of T062, its modifiers, and the layer it opens on the 3-entry fixture.
  const NON_EDITABLE_KEYS: [name: string, mods: number, label: string, opens: "dialog" | "menu" | null][] = [
    ["Delete", 0, "Del", "dialog"],
    ["ArrowDown", 0, "ArrowDown", null],
    ["ArrowUp", 0, "ArrowUp", null],
    ["End", 0, "End", null],
    ["Home", 0, "Home", null],
    ["F10", MOD.Shift, "Shift+F10", "menu"],
    ["ContextMenu", 0, "ContextMenu", "menu"],
  ];

  kase(
    "K8",
    reason,
    "T062, constitution 4.1.0 VI: a control composition in the History filter starts; on the Stashes list, CDP Input.imeSetComposition starts no composition, and Del, the arrows, Home, End, Shift+F10, and the Menu key arrive with isComposing false; the list stays unchanged",
    async () => {
      const { repo, h } = base("k8");
      for (const k of [1, 2, 3]) {
        writeFiles(repo, { "a.txt": `a${k}\n` });
        stashPush(repo, ["-m", `e${k}`]);
      }
      const rows = stashRows(repo);
      const before = stateOf(repo);
      const s = await session("k8", repo, headShown(h));
      try {
        await groupIs(s, rows, "three entries");
        await webView2(s.c);
        await s.c.evaluate(ARM_IME);
        // Harness control: the same CDP call composes in an editable field.
        await focusOn(s.c, FILTER_FIELD, "the History filter");
        await imeEvents(s.c);
        await compose(s.c, "ｒ");
        await settle(s.c);
        const control = (await imeEvents(s.c)).map((e) => e.type);
        await compose(s.c, "");
        await settle(s.c);
        const cleared = (await imeEvents(s.c)).map((e) => e.type);
        console.log(`OBSERVATION ${TASK}: control composition in the History filter: ${js(control)}; cleared: ${js(cleared)}`);
        expect(control).toContain("compositionstart");
        await until<string | null>(s.c, "the empty History filter", `(${FILTER_FIELD})?.value ?? null`, (v) => v === "");
        await toStashes(s);
        await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
        const record: Record<string, { composition: string[]; keydowns: { key: string | null; isComposing: boolean | null; role: string | null; activeRole: string | null }[] }> = {};
        for (const [key, mods, label, opens] of NON_EDITABLE_KEYS) {
          await until<boolean>(s.c, "the focus on the Stashes list", `document.activeElement === (${LISTBOX})`, (v) => v);
          // The case proves no composition on a non-editable focus when the page holds no stale caret.
          const selection = await s.c.evaluate<string>(`(() => { const g = getSelection(); const before = g.rangeCount + ":" + g.type; g.removeAllRanges(); return before + " -> " + g.rangeCount + ":" + g.type; })()`);
          console.log(`OBSERVATION ${TASK}: ${label}: page selection ${selection}`);
          await imeEvents(s.c);
          await compose(s.c, "ｒ");
          await settle(s.c);
          const started = await imeEvents(s.c);
          for (const params of events(key, mods)) await s.c.send("Input.dispatchKeyEvent", params);
          await settle(s.c);
          const during = await imeEvents(s.c);
          await compose(s.c, "");
          await settle(s.c);
          const all = [...started, ...during, ...(await imeEvents(s.c))];
          const downs = all.filter((e) => e.type === "keydown" && e.key !== "Shift");
          record[label] = { composition: all.filter((e) => e.type.startsWith("composition")).map((e) => e.type), keydowns: downs.map(({ key: k, isComposing, role, activeRole }) => ({ key: k, isComposing, role, activeRole })) };
          console.log(`OBSERVATION ${TASK}: ${label} with Input.imeSetComposition on the Stashes list: composition events ${js(record[label]!.composition)}; ${downs.map((e) => `keydown key=${js(e.key)} isComposing=${e.isComposing} role=${js(e.role)} aria-activedescendant=${js(e.active)} (${js(e.activeRole)})`).join("; ") || "no keydown"}`);
          if (opens === "dialog") {
            await until<number>(s.c, `the Drop dialog after ${label}`, `${open("[role=alertdialog]")}.length`, (v) => v === 1, ACTION_WAIT_MS);
            await press(s.c, "Escape");
            await until<boolean>(s.c, `the closed dialog after ${label}`, `${nothingOpen} && document.activeElement === (${LISTBOX})`, (v) => v);
          } else if (opens === "menu") {
            await until<boolean>(s.c, `the menu after ${label}`, `!!(${MENU})`, (v) => v);
            await escapeToList(s, label);
          }
        }
        // Constitution VI, non-editable focus: no composition starts, and each key reaches the list with `isComposing` false.
        console.log(`OBSERVATION ${TASK}: engine source of the non-editable IME state: specs/012-revert-from-history/research.md:448 (Chromium ui/base/ime/win tsf_bridge.cc, input_method_win_base.cc for TEXT_INPUT_TYPE_NONE)`);
        expect(record).toEqual(Object.fromEntries(NON_EDITABLE_KEYS.map(([key, , label]) => [label, { composition: [], keydowns: [{ key, isComposing: false, role: "listbox", activeRole: "option" }] }])));
        expect({ runs: sent(s.ipc, "run_workbench"), rows: stashRows(repo), state: stateOf(repo) }).toEqual({ runs: 0, rows, state: before });
      } finally {
        await end(s);
      }
    },
    caseTimeout(70),
  );

  kase(
    "K9a",
    reason,
    "T063, control T063-a: during a composition in the Message field, Ctrl+Enter sends no review and no run; the committed text 暫定 lands, and Ctrl+Enter stores the entry On main: 暫定",
    async () => {
      const { repo, h } = base("k9a");
      writeFiles(repo, { "a.txt": "a1\n" });
      const s = await session("k9a", repo, headShown(h));
      try {
        await webView2(s.c);
        await openPanel(s);
        await until<boolean>(s.c, "the available Stash button", enabled(STASH_BUTTON), (v) => v, ACTION_WAIT_MS);
        const reviews = sent(s.ipc, "review_workbench");
        await s.c.evaluate(ARM_IME);
        await compose(s.c, "ざんてい");
        await settle(s.c);
        const started = await imeEvents(s.c);
        for (const params of keyEvents("Enter", MOD.Ctrl)) await s.c.send("Input.dispatchKeyEvent", params);
        await settle(s.c);
        const during = await imeEvents(s.c);
        const enter = during.find((e) => e.type === "keydown" && e.key === "Enter") ?? null;
        console.log(`OBSERVATION ${TASK}: Message field: composition ${js(started.map((e) => e.type))}; Ctrl+Enter keydown isComposing=${enter?.isComposing ?? "no keydown"}`);
        expect(started.map((e) => e.type)).toContain("compositionstart");
        expect({ isComposing: enter?.isComposing ?? null, reviews: sent(s.ipc, "review_workbench"), runs: sent(s.ipc, "run_workbench"), panel: await s.c.evaluate<boolean>(`(${PANEL}) !== null`) }).toEqual({ isComposing: true, reviews, runs: 0, panel: true });
        await type(s.c, "暫定");
        await settle(s.c);
        const committed = await imeEvents(s.c);
        console.log(`OBSERVATION ${TASK}: Message field after Input.insertText: ${js(committed.map((e) => e.type))}`);
        await until<string | null>(s.c, "the committed message", `(${PANEL_FIELD})?.value ?? null`, (v) => v === "暫定");
        await until<boolean>(s.c, "the available Stash button", enabled(STASH_BUTTON), (v) => v, ACTION_WAIT_MS);
        await press(s.c, "Enter", MOD.Ctrl);
        expect((await runReply(s.ipc, 1)).state).toBe("succeeded");
        expect(stashRows(repo).map((r) => r.message)).toEqual(["On main: 暫定"]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  kase(
    "K9b",
    reason,
    "T063, control T063-b: during a composition in the Create branch name field, Ctrl+Enter sends no review and no run; the committed text rescue lands, and Ctrl+Enter equals git stash branch rescue stash@{0} on a copy",
    async () => {
      const { repo, h } = base("k9b");
      writeFiles(repo, { "a.txt": "a1\n" });
      stashPush(repo, ["-m", "e1"]);
      const s = await session("k9b", repo, headShown(h));
      try {
        await groupIs(s, stashRows(repo), "one entry");
        await webView2(s.c);
        await toStashes(s);
        await press(s.c, "Home");
        await selectRow(s, 0);
        await toItem(s, "stash@{0}", T.branch);
        await press(s.c, "Enter");
        await until<boolean>(s.c, "the first focus on the name field", `document.activeElement === (${POPOVER_FIELD}) && document.activeElement !== null`, (v) => v, ACTION_WAIT_MS);
        const reviews = sent(s.ipc, "review_workbench");
        await s.c.evaluate(ARM_IME);
        await compose(s.c, "れすきゅ");
        await settle(s.c);
        const started = await imeEvents(s.c);
        for (const params of keyEvents("Enter", MOD.Ctrl)) await s.c.send("Input.dispatchKeyEvent", params);
        await settle(s.c);
        const during = await imeEvents(s.c);
        const enter = during.find((e) => e.type === "keydown" && e.key === "Enter") ?? null;
        console.log(`OBSERVATION ${TASK}: name field: composition ${js(started.map((e) => e.type))}; Ctrl+Enter keydown isComposing=${enter?.isComposing ?? "no keydown"}`);
        expect(started.map((e) => e.type)).toContain("compositionstart");
        expect({ isComposing: enter?.isComposing ?? null, reviews: sent(s.ipc, "review_workbench"), runs: sent(s.ipc, "run_workbench"), title: await s.c.evaluate<string | null>(popoverTitle) }).toEqual({ isComposing: true, reviews, runs: 0, title: T.branchTitle("stash@{0}") });
        await type(s.c, "rescue");
        await settle(s.c);
        console.log(`OBSERVATION ${TASK}: name field after Input.insertText: ${js((await imeEvents(s.c)).map((e) => e.type))}`);
        await until<string | null>(s.c, "the committed name", `(${POPOVER_FIELD})?.value ?? null`, (v) => v === "rescue");
        const copy = copyRepo(repo);
        gitText(copy, ["stash", "branch", "rescue", "stash@{0}"]);
        const expected = stateOf(copy);
        await until<boolean>(s.c, "the enabled Create branch button", enabled(popoverButton(ctrlEnter(T.branchButton))), (v) => v, ACTION_WAIT_MS);
        await press(s.c, "Enter", MOD.Ctrl);
        expect((await runReply(s.ipc, 1)).state).toBe("succeeded");
        expect(stateOf(repo)).toEqual(expected);
      } finally {
        await end(s);
      }
    },
    caseTimeout(50),
  );

  // ---- K10 to K14: SC-008 and FR-034 (themes, contrast theme, densities, text sizes) ----

  // One entry with all three parts. The tree is clean, so the panel shows the nothing-to-stash reason.
  function themeRepo(name: string): { repo: string; h: string; row: StashRow; before: State } {
    const { repo, h } = base(name);
    threeParts(repo, 1);
    return { repo, h, row: stashRows(repo)[0]!, before: stateOf(repo) };
  }
  // SC-008 checks in one scheme: names, visible focus, 4.5:1 texts, the danger border in forced colors, and the Tab cycle of the modal layers.
  async function surfaces(s: Session, scheme: Scheme, repo: string, row: StashRow, before: State): Promise<void> {
    const styles: Record<string, boolean> = {};
    const focused = async (what: string) => (styles[what] = focusVisible(await s.c.poll<FocusStyle>(FOCUS_STYLE, focusVisible, KEY_WAIT_MS)));
    // The group and the details.
    await toStashes(s);
    await press(s.c, "Home");
    await selectRow(s, 0);
    await until<string | null>(s.c, "the details title", DETAILS_TITLE, (v) => v === row.message, ACTION_WAIT_MS);
    expect({ scheme, group: await unnamed(s.c, GROUP_ROOT), details: await unnamed(s.c, DETAILS) }).toEqual({ scheme, group: [], details: [] });
    await focused("list");
    await contrast(s.c, scheme, [
      ["group heading", `(${GROUP_ROOT}).querySelector('button')`],
      ["selected row", `${OPTIONS}.find((r) => r.getAttribute('aria-selected') === 'true')`],
      ["details title", `(${DETAILS}).querySelector('h2')`],
    ]);
    // The row menu.
    await press(s.c, "F10", MOD.Shift);
    await until<string | null>(s.c, "the focus on the first item", FOCUSED_ITEM, (v) => v === T.apply);
    expect({ scheme, menu: await unnamed(s.c, MENU) }).toEqual({ scheme, menu: [] });
    await focused("menu item");
    await contrast(s.c, scheme, [
      ["menu item", `document.activeElement.closest('[role=menuitem]')`],
      ["danger item", menuItem(T.drop)],
    ]);
    await escapeToList(s, `the ${scheme} menu`);
    // The Drop dialog.
    await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
    await press(s.c, "Delete");
    await dropOpen(s, row);
    expect({ scheme, dialog: await unnamed(s.c, DIALOG) }).toEqual({ scheme, dialog: [] });
    await focused("dialog Cancel");
    const danger = `(${DIALOG}).querySelector('button[data-danger=true]')`;
    await contrast(s.c, scheme, [
      ["dialog title", `(${DIALOG}).querySelector('[data-slot=dialog-title]')`],
      ["dialog lead", `(${DIALOG}).querySelector('[data-slot=dialog-description]')`],
      ["dialog warning", `[...(${DIALOG}).querySelectorAll('span')].find((e) => e.textContent === ${js(T.dropWarning)})`],
      ["dialog Cancel", `[...(${DIALOG}).querySelectorAll('button')].find((b) => b.textContent.trim() === 'Cancel')`],
      ["dialog danger", danger],
    ]);
    if (scheme === "forced" || scheme === "windows-contrast") {
      const border = await s.c.evaluate<{ style: string; width: number }>(`(() => { const st = getComputedStyle(${danger}); return { style: st.borderTopStyle, width: Number.parseFloat(st.borderTopWidth) }; })()`);
      expect({ scheme, style: border.style !== "none", width: border.width > 0 }).toEqual({ scheme, style: true, width: true });
    }
    await keyTo(s.c, "Tab", "the Drop stash button", (a) => a.dialog && a.text === T.dropButton);
    await focused("dialog danger");
    // WAI-ARIA APG "Dialog (Modal) Pattern": Tab stays in the dialog and comes back to Cancel.
    await press(s.c, "Tab");
    expect({ scheme, inDialog: (await active(s.c)).dialog }).toEqual({ scheme, inDialog: true });
    await keyTo(s.c, "Tab", "Cancel again", (a) => a.dialog && a.text === "Cancel");
    await press(s.c, "Escape");
    await closedWithoutRun(s, repo, `Escape in ${scheme}`, before);
    // The Apply popover.
    await toStashes(s);
    await toItem(s, row.selector, T.apply);
    await press(s.c, "Enter");
    await until<string | null>(s.c, "the Apply popover", popoverTitle, (v) => v === T.applyTitle(row.selector), ACTION_WAIT_MS);
    await until<boolean>(s.c, "the reviewed Apply", enabled(popoverButton(ctrlEnter(T.apply))), (v) => v, ACTION_WAIT_MS);
    expect({ scheme, popover: await unnamed(s.c, POPOVER) }).toEqual({ scheme, popover: [] });
    await focused("popover Cancel");
    await contrast(s.c, scheme, [
      ["popover title", `(${POPOVER}).querySelector('h2')`],
      ["popover entry line", `(${POPOVER}).querySelector('[data-slot=popover-body] p')`],
      ["popover Cancel", popoverButton("Cancel")],
      ["popover Apply", popoverButton(ctrlEnter(T.apply))],
    ]);
    // A modal popover keeps the Tab focus inside.
    for (let i = 0; i < 4; i++) {
      await press(s.c, "Tab");
      await active(s.c);
      expect({ scheme, step: i, inside: await s.c.evaluate<boolean>(`(${POPOVER}).contains(document.activeElement)`) }).toEqual({ scheme, step: i, inside: true });
    }
    await escapeToList(s, `the ${scheme} popover`);
    // The Stash panel.
    await openPanel(s);
    await until<string | null>(s.c, "the nothing-to-stash reason", PANEL_REASON, (v) => v === T.nothingToStash, ACTION_WAIT_MS);
    expect({ scheme, panel: await unnamed(s.c, PANEL) }).toEqual({ scheme, panel: [] });
    await focused("panel Message field");
    await contrast(s.c, scheme, [
      ["panel heading", `(${PANEL}).querySelector('h2')`],
      ["panel field label", `(${PANEL}).querySelector('[data-slot=stash-panel] label')`],
      ["panel option", `(${checkbox(T.includeUntracked)}).closest('label')`],
      ["panel reason", `document.getElementById((${STASH_BUTTON}).getAttribute('aria-describedby'))`],
      ["panel Cancel", `[...(${PANEL}).querySelectorAll('[data-slot=panel-foot] button')].find((b) => b.textContent.trim() === 'Cancel')`],
    ]);
    await press(s.c, "Escape");
    await until<boolean>(s.c, "the closed panel", `(${PANEL}) === null`, (v) => v);
    expect({ scheme, styles }).toEqual({ scheme, styles: Object.fromEntries(Object.keys(styles).map((k) => [k, true])) });
    expect(stateOf(repo)).toEqual(before);
  }

  kase(
    "K10",
    reason,
    "SC-008, FR-034: in Dark, Light, and forced colors the Stashes group, the details, the row menu, the Drop dialog, the Apply popover, and the Stash panel keep named controls, visible focus, 4.5:1 texts, and the modal Tab cycle; the Drop danger button has a border in forced colors",
    async () => {
      const { repo, h, row, before } = themeRepo("k10");
      const s = await session("k10", repo, headShown(h));
      try {
        await groupIs(s, [row], "one entry");
        for (const scheme of ["dark", "light", "forced"] as const) {
          await emulate(s.c, scheme);
          await surfaces(s, scheme, repo, row, before);
        }
      } finally {
        await end(s);
      }
    },
    caseTimeout(150),
  );

  // SC-008 in a real Windows contrast theme, without the CDP emulation. The user turns the theme on before the run (plan section 3).
  const contrastOn = process.platform === "win32" && reason === null ? contrastThemeOn() : null;
  if (process.platform === "win32" && reason === null) console.log(`OBSERVATION ${TASK}: contrast theme ${contrastOn === null ? "unknown" : contrastOn ? "on" : "off"} (source: user32 SystemParametersInfoW SPI_GETHIGHCONTRAST, HIGHCONTRASTW.dwFlags HCF_HIGHCONTRASTON)`);
  const contrastReason = reason ?? (contrastOn === true ? null : contrastOn === null ? "contrast theme state unknown: SystemParametersInfoW(SPI_GETHIGHCONTRAST) returned 0" : "missing capability contrast-theme: no Windows contrast theme is on (turn one on in Settings > Accessibility > Contrast themes and run again)");
  kase(
    "K11",
    contrastReason,
    "SC-008 in a Windows contrast theme (user-attended): without emulation, forced-colors is active, and the stash surfaces keep their names, visible focus, 4.5:1 texts, the danger border, and the Tab cycle",
    async () => {
      const { repo, h, row, before } = themeRepo("k11");
      const s = await session("k11", repo, headShown(h));
      try {
        await groupIs(s, [row], "one entry");
        // CDP Emulation.setEmulatedMedia: an empty feature list clears every emulated media feature.
        await s.c.send("Emulation.setEmulatedMedia", { features: [] });
        await settle(s.c);
        const forced = await s.c.evaluate<boolean>("matchMedia('(forced-colors: active)').matches");
        console.log(`OBSERVATION ${TASK}: windows-contrast matchMedia (forced-colors: active) ${forced}`);
        expect(forced).toBe(true);
        await surfaces(s, "windows-contrast", repo, row, before);
      } finally {
        await end(s);
      }
    },
    caseTimeout(60),
  );

  const inside = "const inside = (b) => b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight;";
  // The group, the menu, the Drop dialog, the Apply popover, and the Stash panel lie inside the window with no horizontal overflow.
  async function geometry(s: Session, label: string, repo: string, row: StashRow, before: State): Promise<void> {
    const box = async (what: string, expression: string) => {
      await settle(s.c);
      const r = await s.c.evaluate<{ inside: boolean; overflow: boolean } | null>(`(() => { ${inside} const e = ${expression}; if (!e) return null; return { inside: inside(e.getBoundingClientRect()), overflow: e.scrollWidth > e.clientWidth }; })()`);
      console.log(`GEOMETRY ${TASK}: ${label} ${what} ${js(r)}`);
      expect({ label, what, r }).toEqual({ label, what, r: { inside: true, overflow: false } });
    };
    await toStashes(s);
    await press(s.c, "Home");
    await selectRow(s, 0);
    await box("Stashes group", GROUP_ROOT);
    await press(s.c, "F10", MOD.Shift);
    await until<boolean>(s.c, "the row menu", `!!(${MENU})`, (v) => v);
    await box("row menu", MENU);
    await escapeToList(s, `the ${label} menu`);
    await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
    await press(s.c, "Delete");
    await dropOpen(s, row);
    await box("Drop dialog", DIALOG);
    await press(s.c, "Escape");
    await closedWithoutRun(s, repo, `Escape at ${label}`, before);
    await toStashes(s);
    await toItem(s, row.selector, T.apply);
    await press(s.c, "Enter");
    await until<string | null>(s.c, "the Apply popover", popoverTitle, (v) => v === T.applyTitle(row.selector), ACTION_WAIT_MS);
    await box("Apply popover", POPOVER);
    await escapeToList(s, `the ${label} popover`);
    await openPanel(s);
    await box("Stash panel", PANEL);
    await press(s.c, "Escape");
    await until<boolean>(s.c, "the closed panel", `(${PANEL}) === null`, (v) => v);
  }

  kase(
    "K12",
    reason,
    "FR-034: in Compact and Comfortable the Stashes group, the row menu, the Drop dialog, the Apply popover, and the Stash panel lie inside the window with no horizontal overflow",
    async () => {
      const { repo, h, row, before } = themeRepo("k12");
      const s = await session("k12", repo, headShown(h));
      try {
        await groupIs(s, [row], "one entry");
        for (const density of ["Compact", "Comfortable"] as const) {
          // The View menu radio items of src/frontend/app/Workbench.tsx (as remote-delete-packaged.test.ts).
          await uia(s.app.pid, "View", ControlType.MenuItem, expand);
          const item = `[...document.querySelectorAll('[role="menuitemradio"]')].find((e) => e.textContent.trim() === ${js(density)})`;
          await focusOn(s.c, item, `the ${density} item`);
          await press(s.c, "Enter");
          await until<string | null>(s.c, `the checked ${density} item`, `(${item})?.getAttribute('aria-checked') ?? null`, (v) => v === "true");
          // Workbench.tsx writes no `data-density` for Compact. A Base UI radio item keeps the menu open.
          expect(await s.c.evaluate<string | null>("document.documentElement.getAttribute('data-density')")).toBe(density === "Compact" ? null : "comfortable");
          await press(s.c, "Escape");
          await until<boolean>(s.c, "the unmounted View menu", "document.querySelector('[role=menu]') === null", (v) => v);
          await settle(s.c);
          await geometry(s, density, repo, row, before);
        }
      } finally {
        await end(s);
      }
    },
    caseTimeout(90),
  );

  // Spec SC-008: the text size is a user setting, so each case runs only at its size (plan section 3, user-attended).
  const scale = process.platform === "win32" && reason === null ? windowsTextSize() : null;
  if (scale !== null) console.log(`OBSERVATION ${TASK}: text scale ${scale}%`);
  for (const [id, size] of [["K13", SCALES[0]], ["K14", SCALES[1]]] as const) {
    const scaleReason = reason ?? (scale === size ? null : `missing capability text-scale-${size}: the current text size is ${scale}% (set Settings > Accessibility > Text size to ${size}% and run again)`);
    kase(
      id,
      scaleReason,
      `SC-008 at text size ${size}% (user-attended): the stash surfaces lie inside the window with no horizontal overflow, and each keyboard-highlighted row menu item shows inside the menu and the window`,
      async () => {
        const { repo, h, row, before } = themeRepo(`k-scale-${size}`);
        const s = await session(`scale-${size}`, repo, headShown(h));
        try {
          await assertTextScale(s.c, `${TASK} ${id}`, size);
          await groupIs(s, [row], "one entry");
          await geometry(s, `${size}%`, repo, row, before);
          await toStashes(s);
          await press(s.c, "F10", MOD.Shift);
          await until<string | null>(s.c, "the focus on the first item", FOCUSED_ITEM, (v) => v === T.apply);
          // 004 plan.md D16: a menu taller than the space beside its row scrolls. Chromium ScrollIntoView rounds to whole device pixels, so an item edge can pass the popup edge by at most 0.5 device pixel.
          const geometryOf = `(() => { ${inside} const box = (e) => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right }; }; const half = 0.5 / devicePixelRatio; const m = ${MENU}; const p = box(m); const r = box(document.activeElement.closest('[role=menuitem]')); return { menu: inside(p), item: inside(r) && p.top - r.top <= half && r.bottom - p.bottom <= half, dpr: devicePixelRatio, popup: p, itemRect: r }; })()`;
          const highlighted = `(${MENU})?.querySelector('[role=menuitem][data-highlighted]')?.querySelector('[data-slot=menu-label]')?.textContent ?? null`;
          const outside: string[] = [];
          for (const [index, label] of MENU_LABELS.entries()) {
            // Base UI 1.9.0: a key-opened menu focuses its first item but highlights no item. The first ArrowDown highlights the first item.
            if (index > 0 || (await s.c.evaluate<string | null>(highlighted)) !== label) await press(s.c, "ArrowDown");
            await until<string | null>(s.c, `the focus and highlight on ${label}`, `(${FOCUSED_ITEM}) === (${highlighted}) ? ${FOCUSED_ITEM} : null`, (v) => v === label);
            await settle(s.c);
            const g = await s.c.evaluate<{ menu: boolean; item: boolean }>(geometryOf);
            console.log(`GEOMETRY ${TASK}: ${size}% menu item ${js(label)} ${js(g)}`);
            if (!g.menu || !g.item) outside.push(label);
          }
          expect({ size, outside }).toEqual({ size, outside: [] });
          await escapeToList(s, `the ${size}% menu`);
          expect(stateOf(repo)).toEqual(before);
        } finally {
          await end(s);
        }
      },
      caseTimeout(60),
    );
  }

  // ---- K15, K16: research.md R12 freshness (task T067) ----

  // CDP `Network` MonotonicTime seconds, relative to the first call after `from`.
  function readOrder(s: Session, from: number) {
    const calls = s.ipc.calls().slice(from);
    const t0 = calls[0]?.sent ?? 0;
    return calls.filter((t) => ["read_workspace", "read_refs", "read_stashes"].includes(t.command)).map((t) => ({ command: t.command, sentMs: Math.round((t.sent - t0) * 1000), endMs: t.end === null ? null : Math.round((t.end - t0) * 1000) }));
  }

  kase(
    "K15",
    reason,
    "R12 on Windows (T067): after an outside git stash drop stash@{1} and F5 without window focus, the Stashes group equals git stash list; the read_workspace, read_refs, and read_stashes order is recorded",
    async () => {
      const { repo, h } = base("k15");
      for (const k of [1, 2, 3]) {
        writeFiles(repo, { "a.txt": `a${k}\n` });
        stashPush(repo, ["-m", `e${k}`]);
      }
      const s = await session("k15", repo, headShown(h));
      try {
        await groupIs(s, stashRows(repo), "three entries");
        await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
        const from = s.ipc.calls().length;
        gitText(repo, ["stash", "drop", "-q", "stash@{1}"]);
        const focus = await s.c.evaluate<boolean>("document.hasFocus()");
        console.log(`OBSERVATION T067: Windows document.hasFocus() ${focus}`);
        if (!focus) await f5(s);
        await groupIs(s, stashRows(repo), "after the outside drop");
        // A `readStashes` sent before the drop can already show the new list. Wait for one sent after it.
        for (const deadline = performance.now() + ACTION_WAIT_MS; !readOrder(s, from).some((r) => r.command === "read_stashes" && r.endMs !== null) && performance.now() < deadline; ) await Bun.sleep(50);
        const order = readOrder(s, from);
        console.log(`OBSERVATION T067: Windows reads after the outside drop (ms from the first call): ${js(order)}`);
        expect(order.some((r) => r.command === "read_stashes" && r.endMs !== null)).toBe(true);
        await groupIs(s, stashRows(repo), "after a read sent after the outside drop");
      } finally {
        await end(s);
      }
    },
    caseTimeout(40),
  );

  // WSL detection starts the distro, so it runs only for a WSL run with an app copy.
  const wslWanted = process.env.ARBARETO_WSL_DISTRO;
  const host: WslHost | null = reason === null && wslWanted !== undefined && wslWanted !== "" ? wslHost() : null;
  const wslReason =
    wslWanted === undefined || wslWanted === ""
      ? "ARBARETO_WSL_DISTRO unset"
      : (reason ?? (host === null ? "no WSL host" : (missingCapability(["wsl-fixture-fs-id", "distro-git-2.55"]) ?? (host.distro === WSL_DISTRO ? null : `ubuntu-26.04: the test distro is ${host.distro}`))));
  if (wslReason === null) useWslFolder();

  kase(
    "K16",
    wslReason,
    "R12 in WSL (T067): after an outside git stash drop stash@{1} in the distro and F5, the Stashes group equals the distro git stash list; the update at focus return stays unverified",
    async () => {
      const w = host!;
      const g = distroGitHost(w, "t061", WSL_GLOBAL);
      const dir = `${g.root}/k16`;
      const run = (args: string[]) => {
        const r = g.run(dir, args);
        if (r.exitCode !== 0) throw new Error(`distro git ${args.join(" ")} exited ${r.exitCode}: ${r.stderr.toString()}`);
        return r.stdout.toString("utf8");
      };
      const init = g.run(g.root, ["init", "-q", "--ref-format=files", "-b", "main", "k16"]);
      if (init.exitCode !== 0) throw new Error(`distro git init exited ${init.exitCode}: ${init.stderr.toString()}`);
      g.write(`${dir}/a.txt`, "a\n");
      run(["add", "--", "a.txt"]);
      run(["commit", "-q", "--no-verify", "-m", "H"]);
      for (const k of [1, 2, 3]) {
        g.write(`${dir}/a.txt`, `a${k}\n`);
        run(["stash", "push", "-q", "-m", `e${k}`]);
      }
      const head = run(["rev-parse", "--verify", "HEAD^{commit}"]).trim();
      const s = await session("k16", uncPath(w, dir), headShown(head), true);
      try {
        await groupIs(s, parseStashList(run(STASH_LIST)), "three distro entries");
        await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
        const from = s.ipc.calls().length;
        run(["stash", "drop", "-q", "stash@{1}"]);
        console.log(`OBSERVATION T067: WSL document.hasFocus() ${await s.c.evaluate<boolean>("document.hasFocus()")}; the update at focus return stays unverified, because an agent session never owns the foreground`);
        await f5(s);
        await groupIs(s, parseStashList(run(STASH_LIST)), "after the outside distro drop");
        console.log(`OBSERVATION T067: WSL reads after the outside drop (ms from the first call): ${js(readOrder(s, from))}`);
      } finally {
        await end(s);
      }
    },
    caseTimeout(60),
  );
});
