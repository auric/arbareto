// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T040 smoke: the commit options main flow by keyboard in the packaged app-folder copy (`ARBARETO_APP_DIR`). Spec FR-003, FR-017 to FR-028; plan.md D8 "Focus", "Texts". `Local: package`.
// Fixup and squash moved to 0.1.9. This file does not cover them.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the pointer.
// Each expected text comes from src/frontend/commit/texts.ts, which holds the plan.md "Texts" values. Each commit fact comes from `git log --format`.
// Control: Add Signed-off-by selects nothing (CommitOptionsMenu.tsx `onSelect: onSignoff` becomes a no-op). The sign-off line step then turns red.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { FIXED_IDENTITY, fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { connectPage, freePort, keyEvents, MOD, type Cdp } from "./cdp";
import { appEnv, COMMIT_VIEW, findInstalledApp, PROBE_TIMEOUT_MS, processRecords, readAppFolder, startInstalledApp, WAIT_MS, waitExit, type OwnedProcess } from "./installed-app";
import { appCopy } from "./stash-app";
import { close, ControlType, find, invoke, MAX_WAIT_MS, setValue, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts", "./stash-app.ts"]) printOrigin(helper, import.meta.dir);
for (const source of ["../../src/frontend/commit/CommitTray.tsx", "../../src/frontend/commit/CommitOptionsMenu.tsx", "../../src/frontend/commit/EarlierMessages.tsx", "../../src/frontend/commit/texts.ts"]) printOrigin(source, import.meta.dir);

const TASK = "020-T040";
const KEY_WAIT_MS = 10_000;
const ACTION_WAIT_MS = 30_000;
const CASE_MS = 300_000;
const WALK = 8;

// ---- App texts (src/frontend/commit/texts.ts, plan.md "Texts") ----

const OPEN_FOLDER = "Open folder… (Ctrl+O)";
const EARLIER_BUTTON = "Earlier messages";
const EARLIER_HEADING = "Your recent messages";
const OPTIONS_BUTTON = "Commit options";
const SIGNOFF_ITEM = "Add Signed-off-by";
const signoffLine = (name: string, email: string) => `Commit adds "Signed-off-by: ${name} <${email}>".`;
const AUTHOR_ITEM = "Set author…";
const AUTHOR_LABEL = "Author for this commit";
const authorChip = (value: string) => `Author: ${value}`;
const TEMPLATE_ITEM = "Start from template";
const templateNote = (path: string, scope: string) => `The message starts from the template ${path} (${scope} settings).`;
const templateRepository = (path: string, scope: string) => `This repository sets the template ${path} (${scope} settings). Select Start from template to load it.`;
const REPLACE_TITLE = "Replace the message?";
const REPLACE_CONFIRM = "Replace";

// ---- Fixture values ----

const EARLIER = "Earlier subject\n\nEarlier body.";
const TEMPLATE = "Template subject\n\nTemplate body.\n";
const AUTHOR = { name: "Other Person", email: "other@example.invalid" };

const js = (value: unknown) => JSON.stringify(value);
async function press(c: Cdp, name: string, modifiers = 0, commands?: string[]): Promise<void> {
  for (const params of keyEvents(name, modifiers, { typed: true, commands })) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: ${name} mods=${modifiers}`);
}
const FACTS = `(() => ({ active: document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName ?? null, dialogs: [...document.querySelectorAll('[role=dialog],[role=alertdialog],[role=menu]')].map((d) => (d.textContent ?? '').slice(0, 200)) }))()`;
async function until<T>(c: Cdp, what: string, expression: string, done: (value: T) => boolean, ms = KEY_WAIT_MS): Promise<T> {
  const value = await c.poll<T>(expression, done, ms);
  if (!done(value)) throw new Error(`${what} did not happen within ${ms} ms: ${js(value)} ${js(await c.evaluate<unknown>(FACTS).catch((e) => String(e)))}`);
  return value;
}

const open = (selector: string) => `[...document.querySelectorAll(${js(selector)})].filter((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))`;
const MENU = `${open("[role=menu]")}[0]`;
const menuItem = (label: string) => `[...((${MENU})?.querySelectorAll('[role=menuitem],[role=menuitemcheckbox]') ?? [])].find((i) => i.querySelector('[data-slot=menu-label]')?.textContent === ${js(label)})`;
const titled = (title: string) => `${open("[role=alertdialog],[role=dialog]")}.find((d) => document.getElementById(d.getAttribute('aria-labelledby') ?? '')?.textContent.trim() === ${js(title)})`;
const buttonIn = (scope: string, text: string) => `[...((${scope})?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === ${js(text)})`;
const FIELD = `document.querySelector('textarea[aria-label="Commit message"]')`;
const button = (label: string) => `document.querySelector('button[aria-label=${js(label)}]')`;
const OPTION_LINE = `[...(document.querySelector('[data-slot=option-line]')?.querySelectorAll('p') ?? [])].map((p) => p.textContent)`;
const CHIP = `document.querySelector('[data-slot=author-chip]')?.textContent ?? null`;

async function focusOn(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} shows`, `!!(${expression})`, (v) => v, ACTION_WAIT_MS);
  await c.evaluate(`(${expression}).focus(); true`);
  await until<boolean>(c, `${what} has focus`, `document.activeElement === (${expression})`, (v) => v);
}
// Enter on the Commit options button opens its menu. Down moves to `label`, and Enter selects it.
async function selectOption(c: Cdp, label: string): Promise<void> {
  await focusOn(c, button(OPTIONS_BUTTON), OPTIONS_BUTTON);
  await press(c, "Enter");
  await until<string | null>(c, "the Commit options menu", `(${MENU})?.getAttribute('aria-label') ?? null`, (v) => v === OPTIONS_BUTTON);
  for (let i = 0; i < WALK && !(await c.evaluate<boolean>(`document.activeElement === (${menuItem(label)})`)); i++) await press(c, "ArrowDown");
  await until<boolean>(c, `the focus on ${label}`, `document.activeElement === (${menuItem(label)})`, (v) => v);
  await press(c, "Enter");
}

describe.skipIf(process.platform !== "win32")("020 T040 packaged commit options", () => {
  // Bun 1.4.5 runs `afterAll` hooks in declaration order. This hook must come before the fixture root removal.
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

  // The 012 discovery form: without `ARBARETO_APP_DIR`, no case starts an app.
  const appDir = process.env.ARBARETO_APP_DIR ? null : "missing capability app-folder: set ARBARETO_APP_DIR to the copied app folder (012 research.md R7 T041)";
  const discovery = appDir === null ? findInstalledApp(readAppFolder) : { skip: appDir };
  const installed = "app" in discovery ? appCopy(discovery.app) : null;
  const others = installed === null ? [] : processRecords().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
  const reason =
    installed === null ? (discovery as { skip: string }).skip : GIT === null ? "Git executable absent" : others.length > 0 ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}` : null;
  if (reason !== null) console.log(`SKIP ${TASK} app: ${reason}`);

  const g = (cwd: string, args: string[]) => ownedGit(GIT!, FIXTURE_ROOT, cwd, args).toString("utf8");
  const uia = async <T>(pid: number, name: string, type: number | undefined, body: (element: Element) => T): Promise<T> => {
    const found = await find(pid, name, MAX_WAIT_MS, type);
    try {
      return body(found);
    } finally {
      found.release();
    }
  };

  async function session(label: string, repo: string): Promise<{ app: OwnedProcess; c: Cdp }> {
    const top = g(repo, ["rev-parse", "--show-toplevel"]).trim();
    const env = appEnv(fixtureDir(`${label}-app`), false);
    const port = freePort();
    env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    const app = startInstalledApp(installed!, env);
    owned.add(app);
    console.log(`STARTED ${TASK}: ${app.pid} ${label} port=${port} profile=${env.set.ARBARETO_PROFILE_ROOT}`);
    await uia(app.pid, "Select Git", ControlType.Button, invoke);
    const c = await connectPage(port, MAX_WAIT_MS);
    sockets.add(c);
    await uia(app.pid, "Use this Git", undefined, invoke);
    await uia(app.pid, OPEN_FOLDER, undefined, invoke);
    await uia(app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, repo));
    await uia(app.pid, "Select Folder", ControlType.Button, invoke);
    await until<string | null>(c, "the open repository", `document.querySelector('button[aria-keyshortcuts="Control+R"]')?.getAttribute('aria-label') ?? null`, (v) => v === `${basename(top)}, ${top}`, ACTION_WAIT_MS);
    return { app, c };
  }

  test.skipIf(reason !== null)(
    "Start from template, Earlier messages with Replace, Add Signed-off-by, and Set author by keyboard; Ctrl+Enter commits the picked message with the trailer and the author",
    async () => {
      const root = fixtureDir("commit-options");
      const repo = join(root, "repo");
      g(root, ["init", "-q", "-b", "main", repo]);
      writeFileSync(join(repo, "a.txt"), "a1\n");
      g(repo, ["add", "--", "a.txt"]);
      g(repo, ["commit", "-q", "--no-verify", "-m", "c1"]);
      writeFileSync(join(repo, "a.txt"), "a2\n");
      g(repo, ["commit", "-q", "--no-verify", "-a", "-m", EARLIER]);
      // A relative value resolves at the worktree top (commit-options.ts `readCommitTemplate`, research.md R6).
      writeFileSync(join(root, "template.txt"), TEMPLATE);
      g(repo, ["config", "commit.template", "../template.txt"]);
      writeFileSync(join(repo, "b.txt"), "b\n");
      g(repo, ["add", "--", "b.txt"]);
      const head = g(repo, ["rev-parse", "HEAD"]).trim();
      const templatePath = resolve(g(repo, ["rev-parse", "--show-toplevel"]).trim(), "../template.txt");

      const { app, c } = await session("commit-options", repo);
      if (await c.evaluate<boolean>(`document.querySelector('[data-view="commit"]')?.hidden !== false`)) await uia(app.pid, COMMIT_VIEW, ControlType.Button, invoke);
      // FR-025: a template of the local scope does not load without the action.
      await until<string[]>(c, "the repository template line", OPTION_LINE, (v) => js(v) === js([templateRepository(templatePath, "local")]), ACTION_WAIT_MS);
      expect(await c.evaluate<string>(`(${FIELD}).value`)).toBe("");

      // Start from template: the empty box takes the template, and the editor takes the focus (plan.md D8 "Focus").
      await selectOption(c, TEMPLATE_ITEM);
      await until<string>(c, "the template in the message box", `(${FIELD}).value`, (v) => v === TEMPLATE, ACTION_WAIT_MS);
      await until<string[]>(c, "the template note", OPTION_LINE, (v) => js(v) === js([templateNote(templatePath, "local")]));
      await until<boolean>(c, "the focus on the editor after the template", `document.activeElement === (${FIELD})`, (v) => v);

      // Earlier messages: the list takes the focus, Enter picks the newest message, and the Replace dialog opens with Cancel focused.
      await focusOn(c, button(EARLIER_BUTTON), EARLIER_BUTTON);
      await press(c, "Enter");
      const LIST = `document.querySelector('[role=listbox][aria-label=${js(EARLIER_HEADING)}]')`;
      await until<boolean>(c, "the focused list of earlier messages", `!!(${LIST}) && document.activeElement === (${LIST}) && (${LIST}).querySelectorAll('[role=option]').length === 2`, (v) => v, ACTION_WAIT_MS);
      expect(await c.evaluate<string[]>(`[...(${LIST}).querySelectorAll('[role=option]')].map((o) => o.textContent)`)).toEqual(["Earlier subject", "c1"]);
      await press(c, "Enter");
      const replace = titled(REPLACE_TITLE);
      await until<string | null>(c, "the Replace dialog with Cancel focused", `(${replace}) && document.activeElement === (${buttonIn(replace, "Cancel")}) ? 'cancel' : null`, (v) => v === "cancel");
      await press(c, "Tab");
      await until<boolean>(c, "the focus on Replace", `document.activeElement === (${buttonIn(replace, REPLACE_CONFIRM)})`, (v) => v);
      await press(c, "Enter");
      // The picker inserts the raw commit message, which ends with LF (`git cat-file commit`).
      await until<string>(c, "the picked message in the box", `(${FIELD}).value`, (v) => v === `${EARLIER}\n`, ACTION_WAIT_MS);
      await until<boolean>(c, "the focus on the editor after Replace", `document.activeElement === (${FIELD})`, (v) => v);

      // Add Signed-off-by: a check item. Escape closes the menu and returns the focus to the editor.
      await selectOption(c, SIGNOFF_ITEM);
      await until<string[]>(c, "the sign-off line", OPTION_LINE, (v) => v.includes(signoffLine(FIXED_IDENTITY.name, FIXED_IDENTITY.email)), ACTION_WAIT_MS);
      if (await c.evaluate<boolean>(`!!(${MENU})`)) {
        expect(await c.evaluate<string | null>(`(${menuItem(SIGNOFF_ITEM)})?.getAttribute('aria-checked') ?? null`)).toBe("true");
        await press(c, "Escape");
      }
      await until<boolean>(c, "the focus on the editor after the menu", `!(${MENU}) && document.activeElement === (${FIELD})`, (v) => v);

      // Set author: the field takes the focus; Enter applies a valid value and shows the chip.
      await selectOption(c, AUTHOR_ITEM);
      const AUTHOR_FIELD = `[...document.querySelectorAll('label')].find((l) => l.textContent === ${js(AUTHOR_LABEL)})?.control ?? null`;
      await until<boolean>(c, "the focused author field", `!!(${AUTHOR_FIELD}) && document.activeElement === (${AUTHOR_FIELD})`, (v) => v);
      await press(c, "a", MOD.Ctrl, ["selectAll"]);
      await c.send("Input.insertText", { text: `${AUTHOR.name} <${AUTHOR.email}>` });
      await press(c, "Enter");
      await until<string | null>(c, "the author chip", CHIP, (v) => v === authorChip(`${AUTHOR.name} <${AUTHOR.email}>`), ACTION_WAIT_MS);

      // Ctrl+Enter in the editor commits.
      await focusOn(c, FIELD, "the message editor");
      await press(c, "Enter", MOD.Ctrl);
      const end = performance.now() + ACTION_WAIT_MS;
      while (g(repo, ["rev-parse", "HEAD"]).trim() === head && performance.now() < end) await Bun.sleep(100);
      const log = g(repo, ["log", "-1", "--format=%P%x00%an%x00%ae%x00%cn%x00%ce%x00%s%x00%b%x00%(trailers:key=Signed-off-by,valueonly)"]).split("\0");
      expect(log).toEqual([head, AUTHOR.name, AUTHOR.email, FIXED_IDENTITY.name, FIXED_IDENTITY.email, "Earlier subject", `Earlier body.\n\nSigned-off-by: ${FIXED_IDENTITY.name} <${FIXED_IDENTITY.email}>\n`, `${FIXED_IDENTITY.name} <${FIXED_IDENTITY.email}>\n\n`]);
      expect(g(repo, ["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"])).toBe("b.txt\n");
    },
    CASE_MS,
  );
});
