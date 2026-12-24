// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The accessibility steps of the packaged cases: names, keyboard focus, contrast, density, and the Settings pages.
// The method is the one of autofetch-settings-packaged.test.ts (027 T046). The steps send CDP input and no OS input.

import { expect } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureDir } from "../git/fixture-root";
import { ACTION_WAIT_MS, js, uia, until, type Session } from "./autofetch-app";
import { keyEvents, MOD, type Cdp } from "./cdp";
import { decodePng, formatMeasurement, measure, THRESHOLD } from "./contrast";
import { contrastThemeOn, ControlType, expand, invoke } from "./uia";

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
  const shot = (await c.send("Page.captureScreenshot", { format: "png" })) as { data: string };
  const png = Buffer.from(shot.data, "base64");
  const file = join(fixtureDir("evidence"), scheme + "-" + crypto.randomUUID() + ".png");
  writeFileSync(file, png);
  console.log("CAPTURE_PNG " + task + ": " + file);
  const image = decodePng(new Uint8Array(png));
  for (const [pair, expression] of targets) {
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
