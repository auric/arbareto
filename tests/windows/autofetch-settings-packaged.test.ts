// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T041 (IME evidence, constitution VI) and T046 (accessibility on the B1 and B2 states of plan.md) in the packaged app copy.
// T041: a CDP composition in the minutes field applies no value and starts no action. The committed text then applies on Enter (the positive control).
// T046: names, keyboard walk with visible focus, 4.5:1 text contrast in dark, light, and forced colors, and both densities.
// B1 is the Settings page "Background fetch": on, an out-of-range value, and off. The unavailable state exists only on a platform without a network cost check, so a Windows run cannot show it.
// B2 is the status line after real attempts: fetched, skipped for trust, and failed with Details. Each attempt takes one interval (5 minutes).
// The Windows contrast theme case runs only when the user turned a contrast theme on before the run.

import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureDir, fixtureGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { startHttp401 } from "../git/http-401";
import { printOrigin } from "../origin";
import { keyEvents, MOD, type Cdp, type KeyEvent } from "./cdp";
import { decodePng, formatMeasurement, measure, THRESHOLD } from "./contrast";
import { ACTION_WAIT_MS, appGate, ATTEMPT_MS, backgroundOn, connectionProfile, END_MS, isEnd, js, LINE, START_MS, STEP_MS, tapped, uia, until, useApps, waitEvent, type Session } from "./autofetch-app";
import { contrastThemeOn, ControlType, expand, invoke } from "./uia";

printOrigin("./autofetch-app.ts", import.meta.dir);

const TASK = "T046";
const IME = "T041";
const gate = appGate(TASK);
const kase = gate.reason === null ? test : test.skip;

// src/frontend/settings/BackgroundFetchPage.tsx `BACKGROUND_PAGE` and `T`.
const PAGE_TAB = "Background fetch";
const RANGE = "Type a whole number from 5 to 1,440.";
const PAGE = "document.querySelector('[data-slot=background-fetch]')";
const FIELD = `${PAGE}?.querySelector('input[type=text]')`;
const CHECKBOX = `${PAGE}?.querySelector('input[type=checkbox]')`;
const ALERT = `${PAGE}?.querySelector('[role=alert]')`;
const LINE_STATUS = "document.querySelector('[data-slot=background-line] [role=status]')";
const DETAILS_BUTTON = `document.querySelector('[data-slot=background-line] button[aria-label="Background fetch details"]')`;
const DETAILS = "document.querySelector('[data-slot=background-details]')";

// ---- Keys, settle, names, focus, and contrast (the stash-packaged.test.ts method) ----

const SPACE: KeyEvent[] = [
  { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 0x20, modifiers: 0, text: " ", unmodifiedText: " " },
  { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 0x20, modifiers: 0 },
];
async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  for (const params of name === "Space" ? SPACE : keyEvents(name, modifiers, { typed: true })) await c.send("Input.dispatchKeyEvent", params);
}
const settle = (c: Cdp) => c.evaluate(`Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))).then(() => new Promise((done) => requestAnimationFrame(() => done(true))))`);

const NAMED_ROLES = ["button", "checkbox", "textbox", "radio", "radiogroup", "tab"];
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

// Tab walks forward from `first` and every stop shows a visible focus indicator, until the focus reaches `last`.
const WALK = 12;
async function keyboardWalk(c: Cdp, first: string, last: string, what: string): Promise<void> {
  // A script focus sets no keyboard modality, so :focus-visible needs a Tab step. Tab, then Shift+Tab, puts the focus back on `first` by keyboard.
  await c.evaluate(`(${first}).focus(); true`);
  await press(c, "Tab");
  await press(c, "Tab", MOD.Shift);
  expect(await c.evaluate<boolean>(`document.activeElement === (${first})`)).toBe(true);
  for (let i = 0; i <= WALK; i++) {
    const style = await c.evaluate<FocusStyle>(FOCUS_STYLE);
    const label = await c.evaluate<string>(`document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.closest('label')?.textContent?.trim() ?? document.activeElement?.tagName ?? ''`);
    expect({ what, label, visible: focusVisible(style) }).toEqual({ what, label, visible: true });
    if (await c.evaluate<boolean>(`document.activeElement === (${last})`)) return;
    await press(c, "Tab");
  }
  throw new Error(`${what}: ${WALK} presses of Tab did not reach the last control`);
}

// The View menu radio items of src/frontend/app/Workbench.tsx. Workbench.tsx writes no `data-density` for Compact.
async function density(s: Session, name: "Compact" | "Comfortable"): Promise<void> {
  await uia(s.app.pid, "View", ControlType.MenuItem, expand);
  const item = `[...document.querySelectorAll('[role="menuitemradio"]')].find((e) => e.textContent.trim() === ${js(name)})`;
  await until<boolean>(s.c, `the ${name} item`, `!!(${item})`, (v) => v, ACTION_WAIT_MS);
  await s.c.evaluate(`(${item}).focus(); true`);
  await press(s.c, "Enter");
  await until<string | null>(s.c, `the checked ${name} item`, `(${item})?.getAttribute('aria-checked') ?? null`, (v) => v === "true");
  expect(await s.c.evaluate<string | null>("document.documentElement.getAttribute('data-density')")).toBe(name === "Compact" ? null : "comfortable");
  await press(s.c, "Escape");
  await until<boolean>(s.c, "the closed View menu", "document.querySelector('[role=menu]') === null", (v) => v);
  await settle(s.c);
}

async function openPage(s: Session): Promise<void> {
  await uia(s.app.pid, "View", ControlType.MenuItem, expand);
  await uia(s.app.pid, "Settings…", ControlType.MenuItem, invoke);
  const tab = `[...document.querySelectorAll('[role=tab]')].find((t) => t.textContent.trim() === ${js(PAGE_TAB)})`;
  await until<boolean>(s.c, "the Background fetch tab", `!!(${tab})`, (v) => v, ACTION_WAIT_MS);
  await s.c.evaluate(`(${tab}).click(); true`);
  await until<boolean>(s.c, "the Background fetch page", `!!(${PAGE})`, (v) => v);
  // The View menu returns the focus to its trigger when it unmounts, so no step may focus a field before that.
  await until<boolean>(s.c, "the unmounted View menu", "document.querySelector('[role=menu]') === null", (v) => v);
  await settle(s.c);
}

const settingsFile = (s: Session) => join(s.env.set.ARBARETO_PROFILE_ROOT, "config", "settings.json");
const stored = (s: Session) => JSON.parse(readFileSync(settingsFile(s), "utf8")) as { backgroundFetch?: boolean; backgroundFetchMinutes?: number };
const setCalls = (s: Session) => s.ipc.calls().filter((c) => c.command === "set_background_fetch").length;

// Replaces the field text as a user does: select all, then commit `text` as an IME does.
async function typeMinutes(c: Cdp, text: string): Promise<void> {
  await c.evaluate(`(${FIELD}).focus(); (${FIELD}).select(); true`);
  await c.send("Input.insertText", { text });
}

function smallRepo(label: string): { repo: string; origin: string; seed: string } {
  const origin = fixtureDir(`${label}-origin.git`);
  fixtureGit(GIT!, origin, ["init", "-q", "--bare", "-b", "main"]);
  const seed = fixtureDir(`${label}-seed`);
  fixtureGit(GIT!, seed, ["init", "-q", "-b", "main"]);
  fixtureGit(GIT!, seed, ["commit", "-q", "--allow-empty", "-m", "one"]);
  fixtureGit(GIT!, seed, ["push", "-q", origin, "main"]);
  const parent = fixtureDir(label);
  fixtureGit(GIT!, parent, ["clone", "-q", origin, "work"]);
  return { repo: join(parent, "work"), origin, seed };
}

// B1 checks in one scheme: names, the keyboard walk, and the contrast of the visible texts.
async function b1(s: Session, scheme: Exclude<Scheme, "windows-contrast">, state: string): Promise<void> {
  await emulate(s.c, scheme);
  expect({ state, scheme, unnamed: await unnamed(s.c, PAGE) }).toEqual({ state, scheme, unnamed: [] });
  const targets: [string, string][] = [
    [`${state} checkbox label`, `${CHECKBOX}?.closest('label')`],
    [`${state} help`, `${PAGE}?.querySelector('p')`],
  ];
  if (await s.c.evaluate<boolean>(`!!(${ALERT})`)) targets.push([`${state} refusal`, ALERT]);
  await contrast(s.c, scheme, targets);
  if (await s.c.evaluate<boolean>(`!(${CHECKBOX}).checked`)) await keyboardWalk(s.c, CHECKBOX, CHECKBOX, `${state} ${scheme}`);
  else await keyboardWalk(s.c, CHECKBOX, `${PAGE}?.querySelector('input[type=radio]:checked')`, `${state} ${scheme}`);
}

// B2 checks in one scheme: the line text contrast, and for a failed line the named Details button and view by keyboard.
async function b2(s: Session, scheme: Exclude<Scheme, "windows-contrast">, state: string): Promise<void> {
  await emulate(s.c, scheme);
  await contrast(s.c, scheme, [[`${state} line`, LINE_STATUS]]);
  if (!(await s.c.evaluate<boolean>(`!!(${DETAILS_BUTTON})`))) return;
  await s.c.evaluate(`(${DETAILS_BUTTON}).focus(); true`);
  expect(focusVisible(await s.c.evaluate<FocusStyle>(FOCUS_STYLE))).toBe(true);
  await press(s.c, "Enter");
  await until<boolean>(s.c, "the Details view", `!!(${DETAILS})`, (v) => v);
  expect({ state, scheme, unnamed: await unnamed(s.c, DETAILS) }).toEqual({ state, scheme, unnamed: [] });
  await contrast(s.c, scheme, [[`${state} details`, DETAILS]]);
  // BackgroundFetchStatus.tsx: the Details section handles Escape, and opening it keeps the focus on the button.
  await s.c.evaluate(`(${DETAILS}).querySelector('[tabindex="0"]').focus(); true`);
  await press(s.c, "Escape");
  await until<boolean>(s.c, "the closed Details view", `(${DETAILS}) === null`, (v) => v);
  await until<boolean>(s.c, "the focus back on Details", `document.activeElement === (${DETAILS_BUTTON})`, (v) => v);
}

describe("feature 027 settings page and status line", () => {
  const apps = useApps(TASK);
  useFixtureRoot();

  kase(
    "T041: a composition in the minutes field applies no value on Enter; the committed text applies on Enter",
    async () => {
      const { repo } = smallRepo("t041");
      const s = await apps.start(gate.installed!, "t041", repo, { settings: backgroundOn() });
      await openPage(s);
      await s.c.evaluate(`(() => { window.__t041 = []; for (const type of ['keydown', 'compositionstart', 'compositionend', 'input', 'focusout']) window.addEventListener(type, (e) => window.__t041.push({ type: e.type, key: e.key ?? null, isComposing: e.isComposing ?? null, target: e.target?.tagName ?? null, value: e.target?.value ?? null }), true); return true; })()`);
      await s.c.evaluate(`(${FIELD}).focus(); (${FIELD}).select(); true`);
      const before = { file: readFileSync(settingsFile(s), "utf8"), calls: setCalls(s) };
      await s.c.send("Input.imeSetComposition", { text: "30", selectionStart: 2, selectionEnd: 2 });
      await press(s.c, "Enter");
      await settle(s.c);
      const events = await s.c.evaluate<{ type: string; key: string | null; isComposing: boolean | null }[]>("window.__t041");
      const enter = events.find((e) => e.type === "keydown" && e.key === "Enter");
      console.log(`OBSERVATION ${IME}: events during the composition ${js(events)}; focus on ${await s.c.evaluate<string>(`(() => { const e = document.activeElement; return e === null ? "null" : e.tagName + " " + (e.getAttribute("aria-label") ?? e.getAttribute("data-slot") ?? e.textContent.trim().slice(0, 40)); })()`)}; IPC ${js(s.ipc.calls().slice(-4).map((c) => c.command))}`);
      expect(events.some((e) => e.type === "compositionstart")).toBe(true);
      expect(enter?.isComposing).toBe(true);
      expect([setCalls(s), readFileSync(settingsFile(s), "utf8"), await s.c.evaluate<boolean>(`!!(${ALERT})`)]).toEqual([before.calls, before.file, false]);

      // Positive control: the committed text applies on Enter.
      await s.c.send("Input.insertText", { text: "30" });
      await press(s.c, "Enter");
      await until<boolean>(s.c, "the stored value", `true`, () => stored(s).backgroundFetchMinutes === 30, ACTION_WAIT_MS);
      expect(setCalls(s)).toBe(before.calls + 1);
      await apps.end(s);
    },
    START_MS + 10 * STEP_MS + END_MS,
  );

  kase(
    "T046 B1: names, keyboard, contrast, and forced colors in both densities",
    async () => {
      const { repo } = smallRepo("t046-b1");
      const s = await apps.start(gate.installed!, "t046-b1", repo, { settings: backgroundOn() });
      for (const d of ["Compact", "Comfortable"] as const) {
        await density(s, d);
        await openPage(s);
        for (const scheme of ["dark", "light", "forced"] as const) await b1(s, scheme, `${d} on`);
        await typeMinutes(s.c, "3");
        await press(s.c, "Enter");
        await until<string | null>(s.c, "the refusal", `(${ALERT})?.textContent.trim() ?? null`, (v) => v === RANGE);
        for (const scheme of ["dark", "light", "forced"] as const) await b1(s, scheme, `${d} out of range`);
        await typeMinutes(s.c, "5");
        await press(s.c, "Enter");
        await until<boolean>(s.c, "the cleared refusal", `!(${ALERT})`, (v) => v);
        await s.c.evaluate(`(${CHECKBOX}).focus(); true`);
        await press(s.c, "Space");
        await until<boolean>(s.c, "the off state", `!(${CHECKBOX}).checked`, (v) => v, ACTION_WAIT_MS);
        for (const scheme of ["dark", "light", "forced"] as const) await b1(s, scheme, `${d} off`);
        await press(s.c, "Space");
        await until<boolean>(s.c, "the on state", `(${CHECKBOX}).checked`, (v) => v, ACTION_WAIT_MS);
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the closed Settings", `!(${PAGE})`, (v) => v, ACTION_WAIT_MS);
      }
      await apps.end(s);
    },
    START_MS + 300 * STEP_MS + END_MS,
  );

  // src-tauri/src/network.rs reads the same profile. Without one, each attempt pauses with the reason `offline` (autofetch-facts.test.ts P7), so no B2 state can show.
  const offline = gate.reason === null && connectionProfile() === "null" ? "missing capability network-profile: GetInternetConnectionProfile gives null" : null;
  if (offline !== null) console.log(`SKIP ${TASK} B2: ${offline} (unverified)`);
  (gate.reason === null && offline === null ? test : test.skip)(
    "T046 B2: names, keyboard, contrast, and forced colors in both densities",
    async () => {
      const { repo, origin, seed } = smallRepo("t046-b2");
      const s = await apps.start(gate.installed!, "t046-b2", repo, { settings: backgroundOn() });
      // Three real attempts. Each state stays on the line until the next attempt, so both densities use the same attempt.
      const steps: [string, () => (() => void) | void, (e: { outcome: string; reason?: string }) => boolean, string | null][] = [
        ["fetched", () => {
          fixtureGit(GIT!, seed, ["commit", "-q", "--allow-empty", "-m", "two"]);
          fixtureGit(GIT!, seed, ["push", "-q", origin, "main"]);
        }, (e) => e.outcome === "fetched", null],
        ["skipped trust", () => {
          fixtureGit(GIT!, repo, ["config", "remote.origin.uploadpack", "git-upload-pack"]);
          return () => fixtureGit(GIT!, repo, ["config", "--unset", "remote.origin.uploadpack"]);
        }, (e) => e.outcome === "skipped" && e.reason === "trust", LINE.trust],
        ["failed", () => {
          const server = startHttp401();
          fixtureGit(GIT!, repo, ["remote", "set-url", "origin", server.url]);
          return () => server.stop();
        }, (e) => e.outcome === "failed", null],
      ];
      for (const [state, prepare, expected, text] of steps) {
        const undo = prepare();
        try {
          const from = (await tapped(s.c)).length;
          const end = await waitEvent(s.c, `B2 ${state}`, from, isEnd, ATTEMPT_MS);
          expect(expected(end.payload)).toBe(true);
          if (text !== null) await until<string | null>(s.c, `the ${state} line`, `(${LINE_STATUS})?.textContent.trim() ?? null`, (v) => v === text);
          for (const d of ["Compact", "Comfortable"] as const) {
            await density(s, d);
            for (const scheme of ["dark", "light", "forced"] as const) await b2(s, scheme, `${d} ${state}`);
          }
        } finally {
          undo?.();
        }
      }
      await apps.end(s);
    },
    START_MS + 3 * ATTEMPT_MS + 300 * STEP_MS + END_MS,
  );

  // SC-008 method in a real Windows contrast theme, without the CDP emulation. The user turns the theme on before the run.
  const contrastOn = gate.reason === null ? contrastThemeOn() : null;
  const themeReason = gate.reason ?? (contrastOn === true ? null : "missing capability contrast-theme: no Windows contrast theme is on (turn one on in Settings > Accessibility > Contrast themes and run again)");
  if (gate.reason === null && themeReason !== null) console.log(`SKIP ${TASK} windows-contrast: ${themeReason}`);
  (themeReason === null ? test : test.skip)(
    "T046 B1 in a Windows contrast theme (user-attended): forced colors are active, names, keyboard, and 4.5:1 texts hold",
    async () => {
      const { repo } = smallRepo("t046-theme");
      const s = await apps.start(gate.installed!, "t046-theme", repo, { settings: backgroundOn() });
      await openPage(s);
      // CDP Emulation.setEmulatedMedia: an empty feature list clears every emulated media feature.
      await s.c.send("Emulation.setEmulatedMedia", { features: [] });
      await settle(s.c);
      expect(await s.c.evaluate<boolean>("matchMedia('(forced-colors: active)').matches")).toBe(true);
      expect(await unnamed(s.c, PAGE)).toEqual([]);
      await contrast(s.c, "windows-contrast", [["checkbox label", `${CHECKBOX}?.closest('label')`], ["help", `${PAGE}?.querySelector('p')`]]);
      await keyboardWalk(s.c, CHECKBOX, `${PAGE}?.querySelector('input[type=radio]:checked')`, "windows-contrast");
      await apps.end(s);
    },
    START_MS + 40 * STEP_MS + END_MS,
  );
});
