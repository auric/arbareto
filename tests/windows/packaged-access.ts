// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The accessibility steps of the packaged cases: names, keyboard focus, contrast, density, and the Settings pages.
// The method is the one of autofetch-settings-packaged.test.ts (027 T046). The steps send CDP input and no OS input.

import { expect } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureDir } from "../git/fixture-root";
import { ACTION_WAIT_MS, js, uia, until, type Session, type useApps } from "./autofetch-app";
import { keyEvents, MOD, type Cdp } from "./cdp";
import { decodePng, formatMeasurement, measure, THRESHOLD } from "./contrast";
import { descendants, processRecords, waitExit } from "./installed-app";
import { closeWindow, contrastThemeOn, ControlType, expand, findWindow, invoke, MAX_WAIT_MS } from "./uia";

export async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  for (const params of keyEvents(name, modifiers, { typed: true })) await c.send("Input.dispatchKeyEvent", params);
}
export const settle = (c: Cdp) => c.evaluate("Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => null))).then(() => new Promise((done) => requestAnimationFrame(() => done(true))))");

export async function focusOn(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, what + " shows", "!!(" + expression + ")", (v) => v, ACTION_WAIT_MS);
  await c.evaluate("(" + expression + ").focus(); true");
  await until<boolean>(c, what + " has focus", "document.activeElement === (" + expression + ")", (v) => v);
}
// Replaces the text of the focused field as one commit of an IME does.
export async function typeInto(c: Cdp, field: string, text: string): Promise<void> {
  await c.evaluate("(" + field + ").focus(); (" + field + ").select(); true");
  await c.send("Input.insertText", { text });
}

// ---- Names ----

const NAMED_ROLES = ["button", "checkbox", "textbox", "radio", "radiogroup", "tab", "listbox", "option", "toolbar", "menuitem", "alertdialog", "dialog"];
// The roles under `root` that have no accessible name. A `root` without any node of these roles proves nothing, so it fails. The browser computes the names (CDP `Accessibility.queryAXTree`).
export async function unnamed(c: Cdp, root: string): Promise<string[]> {
  await c.send("Accessibility.enable");
  const handle = (await c.send("Runtime.evaluate", { expression: root, returnByValue: false })) as { result: { objectId?: string } };
  const objectId = handle.result.objectId;
  if (objectId === undefined) throw new Error("no element for " + root);
  const missing: string[] = [];
  let seen = 0;
  for (const role of NAMED_ROLES) {
    const { nodes } = (await c.send("Accessibility.queryAXTree", { objectId, role })) as { nodes: { name?: { value?: string }; ignored?: boolean }[] };
    const shown = nodes.filter((node) => !node.ignored);
    seen += shown.length;
    for (const node of shown) if ((node.name?.value ?? "").trim() === "") missing.push(role);
  }
  if (seen === 0) throw new Error("the accessibility tree has no node with a checked role under " + root);
  return missing;
}

// ---- Focus ----

type FocusStyle = { outline: string; width: string; shadow: string };
export async function focusShows(c: Cdp): Promise<boolean> {
  const s = await c.evaluate<FocusStyle>("(() => { const s = getComputedStyle(document.activeElement); return { outline: s.outlineStyle, width: s.outlineWidth, shadow: s.boxShadow }; })()");
  return (s.outline !== "none" && Number.parseFloat(s.width) > 0) || s.shadow !== "none";
}
const WALK = 12;
// Tab walks from `first` to `last`. Every stop shows a visible focus indicator.
export async function keyboardWalk(c: Cdp, first: string, last: string, what: string): Promise<void> {
  // A script focus sets no keyboard modality, so :focus-visible needs a Tab step.
  await focusOn(c, first, what);
  await press(c, "Tab");
  await press(c, "Tab", MOD.Shift);
  expect(await c.evaluate<boolean>("document.activeElement === (" + first + ")")).toBe(true);
  for (let i = 0; i <= WALK; i++) {
    const label = await c.evaluate<string>("document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent?.trim().slice(0, 60) ?? ''");
    expect({ what, label, visible: await focusShows(c) }).toEqual({ what, label, visible: true });
    if (await c.evaluate<boolean>("document.activeElement === (" + last + ")")) return;
    await press(c, "Tab");
  }
  throw new Error(what + ": " + WALK + " presses of Tab did not reach the last control");
}

// ---- Color schemes and contrast ----

export type Scheme = "dark" | "light" | "forced" | "windows-contrast";
export const SCHEMES = ["dark", "light", "forced"] as const;
export async function emulate(c: Cdp, scheme: Scheme): Promise<void> {
  // CDP `Emulation.setEmulatedMedia`: an empty list clears every emulated feature, so the real Windows theme applies.
  const features = scheme === "windows-contrast" ? [] : scheme === "forced" ? [{ name: "forced-colors", value: "active" }] : [{ name: "prefers-color-scheme", value: scheme }, { name: "forced-colors", value: "none" }];
  await c.send("Emulation.setEmulatedMedia", { features });
  await settle(c);
}
export async function contrast(task: string, c: Cdp, scheme: Scheme, targets: [string, string][]): Promise<void> {
  for (const [pair, expression] of targets) {
    // The capture holds only the visible part of a scroll area.
    await c.evaluate("((" + expression + ")?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' }), true)");
    const shot = (await c.send("Page.captureScreenshot", { format: "png" })) as { data: string };
    const png = Buffer.from(shot.data, "base64");
    const file = join(fixtureDir("evidence"), scheme + "-" + crypto.randomUUID() + ".png");
    writeFileSync(file, png);
    console.log("CAPTURE_PNG " + task + ": " + file);
    const image = decodePng(new Uint8Array(png));
    const r = await c.evaluate<{ x: number; y: number; width: number; height: number; dpr: number } | null>("(() => { const e = " + expression + "; if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height, dpr: devicePixelRatio }; })()");
    if (r === null) throw new Error("no element for " + pair);
    const x = Math.max(0, Math.round(r.x * r.dpr));
    const y = Math.max(0, Math.round(r.y * r.dpr));
    const box = { x, y, width: Math.min(image.width - x, Math.floor(r.width * r.dpr)), height: Math.min(image.height - y, Math.floor(r.height * r.dpr)) };
    const m = measure(image, { pair: scheme + " " + pair, kind: "text", box });
    console.log("CONTRAST " + task + ": " + formatMeasurement(m));
    expect({ scheme, pair, pass: m.ratio >= THRESHOLD.text }).toEqual({ scheme, pair, pass: true });
  }
}
// The skip reason of a case that needs the real Windows contrast theme. The user turns it on before the run.
export function themeSkip(task: string, gate: string | null): string | null {
  const reason = gate ?? (contrastThemeOn() === true ? null : "missing capability contrast-theme: no Windows contrast theme is on (turn one on in Settings > Accessibility > Contrast themes and run again)");
  if (gate === null && reason !== null) console.log("SKIP " + task + " windows-contrast: " + reason);
  return reason;
}

// ---- View menu ----

export const DENSITIES = ["Compact", "Comfortable"] as const;
// The View menu radio items of src/frontend/app/Workbench.tsx, which writes no `data-density` for Compact.
export async function density(s: Session, name: (typeof DENSITIES)[number]): Promise<void> {
  await uia(s.app.pid, "View", ControlType.MenuItem, expand);
  const item = "[...document.querySelectorAll('[role=\"menuitemradio\"]')].find((e) => e.textContent.trim() === " + js(name) + ")";
  await focusOn(s.c, item, "the " + name + " item");
  await press(s.c, "Enter");
  await until<string | null>(s.c, "the checked " + name + " item", "(" + item + ")?.getAttribute('aria-checked') ?? null", (v) => v === "true");
  expect(await s.c.evaluate<string | null>("document.documentElement.getAttribute('data-density')")).toBe(name === "Compact" ? null : "comfortable");
  await press(s.c, "Escape");
  await until<boolean>(s.c, "the closed View menu", "document.querySelector('[role=menu]') === null", (v) => v);
  await settle(s.c);
}
// Opens the Settings page `name` and waits for `page`, the element of the page.
export async function openSettings(s: Pick<Session, "app" | "c">, name: string, page: string): Promise<void> {
  await uia(s.app.pid, "View", ControlType.MenuItem, expand);
  await uia(s.app.pid, "Settings…", ControlType.MenuItem, invoke);
  const tab = "[...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.trim() === " + js(name) + ")";
  await until<boolean>(s.c, "the " + name + " tab", "!!(" + tab + ")", (v) => v, ACTION_WAIT_MS);
  await s.c.evaluate("(" + tab + ").click(); true");
  await until<boolean>(s.c, "the " + name + " page", "!!(" + page + ")", (v) => v, ACTION_WAIT_MS);
  // The View menu returns the focus to its trigger when it unmounts. No step may focus a field before that.
  await until<boolean>(s.c, "the unmounted View menu", "document.querySelector('[role=menu]') === null", (v) => v);
  await settle(s.c);
}

// ---- Commit rows and menus ----

const HISTORY_LIST = "document.querySelector('[data-history-list]')";
export const SELECTED_ROW = "(document.querySelector('[data-history-list] [role=option][aria-selected=true]')?.dataset.rowId ?? null)";
// Selects the commit row `oid` by keyboard: Home, then Down. The fixtures hold fewer than 20 rows.
export async function selectCommit(c: Cdp, oid: string): Promise<void> {
  // The list ignores Down while the history opens (HistoryList.tsx `state.opening`).
  await until<boolean>(c, "the row of " + oid, "!!document.querySelector('[data-history-list] [data-row-id=\"" + oid + "\"]')", (v) => v, ACTION_WAIT_MS);
  await focusOn(c, HISTORY_LIST, "the History list");
  await press(c, "Home");
  await until<boolean>(c, "the selected first row", "document.querySelector('[data-history-list] [data-item=\"0\"]')?.getAttribute('aria-selected') === 'true'", (v) => v, ACTION_WAIT_MS);
  for (let i = 0; i < 20; i++) {
    const before = await c.evaluate<string | null>(SELECTED_ROW);
    if (before === oid) return;
    await press(c, "ArrowDown");
    await until<string | null>(c, "the next row", SELECTED_ROW, (v) => v !== null && v !== before);
  }
  await until<string | null>(c, "the selected row " + oid, SELECTED_ROW, (v) => v === oid);
}
export async function rightClick(c: Cdp, element: string): Promise<void> {
  const at = await c.evaluate<{ x: number; y: number }>("(() => { const r = (" + element + ").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
  for (const type of ["mousePressed", "mouseReleased"]) await c.send("Input.dispatchMouseEvent", { type, ...at, button: "right", clickCount: 1 });
}
export const openMenu = (name: string) => "[...document.querySelectorAll('[role=menu]')].find((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style') && e.getAttribute('aria-label') === " + js(name) + ")";
const itemsOf = (name: string) => "[...((" + openMenu(name) + ")?.querySelectorAll('[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio]') ?? [])]";
export const menuItem = (name: string, label: string) => itemsOf(name) + ".find((i) => i.querySelector('[data-slot=menu-label]')?.textContent === " + js(label) + ")";
// Opens the menu `name` by Shift+F10, by the Menu key, and by a right click on `at`. Each way gives `labels`, and Escape returns the focus to `back`.
// `ready` puts the focus where the keys act. A key opens the menu with the first item focused.
export async function menuWays(c: Cdp, name: string, labels: readonly string[], at: string, back: string, ready: () => Promise<void>): Promise<void> {
  for (const way of ["Shift+F10", "Menu key", "right click"]) {
    await ready();
    if (way === "right click") await rightClick(c, at);
    else if (way === "Menu key") await press(c, "ContextMenu");
    else await press(c, "F10", MOD.Shift);
    const shown = await until<string[]>(c, name + " by " + way, itemsOf(name) + ".map((i) => i.querySelector('[data-slot=menu-label]')?.textContent ?? '')", (v) => labels.every((l) => v.includes(l)), ACTION_WAIT_MS);
    console.log("OBSERVATION " + name + " by " + way + ": " + js(shown));
    if (way !== "right click") await until<boolean>(c, "the focus on the first item by " + way, "document.activeElement === " + itemsOf(name) + "[0]", (v) => v);
    // Before the menu takes the focus, Escape goes to the view below it.
    else await until<boolean>(c, "the focus in the menu by " + way, "(" + openMenu(name) + ")?.contains(document.activeElement) === true", (v) => v);
    await press(c, "Escape");
    await until<boolean>(c, "the closed menu with the focus back after " + way, "document.querySelector('[role=menu]') === null && document.activeElement === (" + back + ")", (v) => v);
  }
}
// Down moves to the item `label` of the open menu `name`, and Enter selects it.
export async function chooseItem(c: Cdp, name: string, label: string): Promise<void> {
  const item = menuItem(name, label);
  const focused = "document.activeElement === (" + item + ")";
  await until<boolean>(c, "the item " + label + " available", "!!(" + item + ") && (" + item + ").getAttribute('aria-disabled') !== 'true'", (v) => v, ACTION_WAIT_MS);
  for (let i = 0; i < 20 && !(await c.evaluate<boolean>(focused)); i++) await press(c, "ArrowDown");
  await until<boolean>(c, "the focus on " + label, focused, (v) => v);
  await press(c, "Enter");
}

// ---- IME (constitution VI) ----

type InputRecord = { type: string; key: string | null; ctrl: boolean; shift: boolean; repeat: boolean; isComposing: boolean };
// Records each key and composition event in the capture phase, without the modifier keys.
const ARM =
  "(() => { if (window.__ime !== undefined) return (window.__ime.length = 0), true; window.__ime = []; for (const type of ['keydown', 'compositionstart', 'compositionend']) window.addEventListener(type, (e) => { if (!['Control', 'Shift', 'Alt'].includes(e.key)) window.__ime.push({ type: e.type, key: e.key ?? null, ctrl: e.ctrlKey === true, shift: e.shiftKey === true, repeat: e.repeat === true, isComposing: e.isComposing === true }); }, true); return true; })()";
// The record of a non-editable focus: a composition starts nothing, and the key arrives with `isComposing` false. `scope` is true while the intended element has the focus.
// Engine source (012 research.md R7): Chromium `ui/base/ime/win/tsf_bridge.cc` disables the TSF context for `TEXT_INPUT_TYPE_NONE`.
export async function noComposition(task: string, c: Cdp, what: string, scope: string, key: string, modifiers = 0): Promise<void> {
  const focus = "(() => { const e = document.activeElement; return { scope: !!(" + scope + "), editable: e.isContentEditable || e.matches('input,textarea,select') }; })()";
  expect({ what, focus: await c.evaluate<unknown>(focus) }).toEqual({ what, focus: { scope: true, editable: false } });
  await c.evaluate(ARM);
  // CDP composes at the page caret, not at the focus. The caret can stay in a field that had the focus before.
  await c.evaluate("(getSelection().removeAllRanges(), true)");
  await c.send("Input.imeSetComposition", { text: "\uff46", selectionStart: 1, selectionEnd: 1 });
  await settle(c);
  await press(c, key, modifiers);
  await settle(c);
  const events = await c.evaluate<InputRecord[]>("window.__ime.splice(0)");
  console.log("OBSERVATION " + task + " IME " + what + ": " + js(events));
  expect({ what, events }).toEqual({ what, events: [{ type: "keydown", key, ctrl: (modifiers & MOD.Ctrl) !== 0, shift: (modifiers & MOD.Shift) !== 0, repeat: false, isComposing: false }] });
}
// An editable target: replaces the text of `field` by the composition `text`, waits for `ready`, and presses `key` during the composition. The caller checks that nothing happened.
// `Input.insertText` with the same text then ends the composition.
export async function duringComposition(task: string, c: Cdp, what: string, field: string, text: string, key: string, modifiers = 0, ready = "true"): Promise<void> {
  await focusOn(c, field, what);
  await c.evaluate("(" + field + ").select(); " + ARM);
  await c.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
  await until<string>(c, "the composed text in " + what, "(" + field + ").value", (v) => v === text);
  await until<boolean>(c, what + " ready for the key", "!!(" + ready + ")", (v) => v, ACTION_WAIT_MS);
  await press(c, key, modifiers);
  await settle(c);
  const events = await c.evaluate<InputRecord[]>("window.__ime.splice(0)");
  console.log("OBSERVATION " + task + " IME " + what + " " + key + ": " + js(events));
  expect({ what, started: events.some((e) => e.type === "compositionstart"), composing: events.find((e) => e.type === "keydown" && e.key === key)?.isComposing }).toEqual({ what, started: true, composing: true });
}

// ---- The profile files after a normal close ----

// WebView2 writes the stored text after the submit, so a run waits before it reads the files.
export const STORE_MS = 10_000;
const POLL_MS = 200;
// Windows can hold a file for a short time after the exit of its last process.
export async function readEnded(path: string): Promise<Buffer> {
  for (const end = performance.now() + ACTION_WAIT_MS; ; await Bun.sleep(POLL_MS)) {
    try {
      return readFileSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EBUSY" || performance.now() >= end) throw error;
    }
  }
}
// Closes the window as a user does, and waits until no process of the app runs. Then no process holds or writes a profile file.
export async function closeApp(apps: ReturnType<typeof useApps>, s: Session): Promise<void> {
  const own = descendants(s.app.pid);
  const window = await findWindow(s.app.pid, await s.c.evaluate<string>("document.title"), MAX_WAIT_MS);
  try {
    closeWindow(window);
  } finally {
    window.release();
  }
  expect(await waitExit(s.app, ACTION_WAIT_MS)).toBe(0);
  const live = () => {
    const now = processRecords();
    return own.filter((o) => now.some((n) => n.pid === o.pid && n.created === o.created)).map((o) => o.pid + " " + o.name);
  };
  for (const end = performance.now() + ACTION_WAIT_MS; live().length > 0; await Bun.sleep(POLL_MS)) {
    if (performance.now() >= end) throw new Error("processes of the closed app still run: " + live().join(", "));
  }
  await apps.end(s);
}
