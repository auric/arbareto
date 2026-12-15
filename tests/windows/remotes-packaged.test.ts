// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 022 T026 smoke: the Settings ▸ Remotes page and the References sidebar remote menu by keyboard in the packaged app-folder copy (`ARBARETO_APP_DIR`). Spec FR-001 to FR-026; plan.md D10 to D16. `Local: package`.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the pointer.
// Each expected text comes from src/frontend/settings/RemotesPage.tsx `T` and refs/ReferencesSidebar.tsx, which hold the plan.md "Texts approved with text pack 3" values. Each Git fact comes from `git config --get` and `git for-each-ref --format`.
// All remotes are local bare repositories. No case uses the network.
// Control: "Use as default push remote" sends `value: false` (RemotesPage.tsx `actionsOf` `pushDefault`). The `remote.pushDefault` check then turns red. T026 names the confirm-first focus control, which sits in the shared AlertConfirm; this smoke file uses a feature-owned mutation instead.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { connectPage, freePort, keyEvents, MOD, watchIpc, type Cdp, type IpcLog } from "./cdp";
import { appEnv, findInstalledApp, HISTORY_VIEW, SETTLED, PROBE_TIMEOUT_MS, processRecords, readAppFolder, startInstalledApp, WAIT_MS, waitExit, type OwnedProcess } from "./installed-app";
import { appCopy } from "./stash-app";
import { close, ControlType, find, invoke, MAX_WAIT_MS, setValue, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts", "./stash-app.ts"]) printOrigin(helper, import.meta.dir);
for (const source of ["../../src/frontend/settings/RemotesPage.tsx", "../../src/frontend/settings/remote-texts.ts", "../../src/frontend/refs/ReferencesSidebar.tsx"]) printOrigin(source, import.meta.dir);

const TASK = "022-T026";
const KEY_WAIT_MS = 10_000;
const ACTION_WAIT_MS = 30_000;
const CASE_MS = 300_000;
const WALK = 10;

// ---- App texts (RemotesPage.tsx `T`, ReferencesSidebar.tsx) ----

const OPEN_FOLDER = "Open folder… (Ctrl+O)";
const SIDEBAR = { menu: (remote: string) => `Actions for ${remote}`, prune: "Prune…" };
const T = {
  add: "Add remote",
  changeUrl: "Change URL…",
  setPushUrl: "Set push URL…",
  rename: "Rename…",
  remove: "Remove…",
  usePushDefault: "Use as default push remote",
  pushDefault: "Default push remote",
  name: "Name",
  url: "URL",
  pushUrl: "Push URL",
  newName: "New name",
  removed: (name: string) => `Removed remote ${name}.`,
  removeTitle: (name: string) => `Remove remote ${name}?`,
  removeButton: "Remove remote",
  pruneTitle: (n: number, remote: string) => `Prune ${n.toLocaleString("en-US")} remote-tracking branches of ${remote}?`,
  pruneButton: "Prune branches",
  pruned: (n: number, remote: string) => `Pruned ${n.toLocaleString("en-US")} remote-tracking branches of ${remote}.`,
};

const js = (value: unknown) => JSON.stringify(value);
async function press(c: Cdp, name: string, modifiers = 0, commands?: string[]): Promise<void> {
  for (const params of keyEvents(name, modifiers, { typed: true, commands })) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: ${name} mods=${modifiers}`);
}
const PAGE = `document.querySelector('[data-slot=remotes-page]')`;
const FACTS = `(() => ({ active: document.activeElement?.getAttribute('aria-label') ?? (document.activeElement?.tagName + ' ' + (document.activeElement?.textContent ?? '').slice(0, 60)), page: ((${PAGE})?.textContent ?? '').slice(0, 1500), layers: [...document.querySelectorAll('[role=dialog],[role=alertdialog],[role=menu]')].map((d) => (d.textContent ?? '').slice(0, 200)) }))()`;
async function until<T>(c: Cdp, what: string, expression: string, done: (value: T) => boolean, ms = KEY_WAIT_MS): Promise<T> {
  const value = await c.poll<T>(expression, done, ms);
  if (!done(value)) throw new Error(`${what} did not happen within ${ms} ms: ${js(value)} ${js(await c.evaluate<unknown>(FACTS).catch((e) => String(e)))}`);
  return value;
}

const open = (selector: string) => `[...document.querySelectorAll(${js(selector)})].filter((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))`;
const MENU = `${open("[role=menu]")}[0]`;
const menuItem = (label: string) => `[...((${MENU})?.querySelectorAll('[role=menuitem]') ?? [])].find((i) => i.querySelector('[data-slot=menu-label]')?.textContent === ${js(label)})`;
const titled = (title: string) => `${open("[role=alertdialog],[role=dialog]")}.find((d) => document.getElementById(d.getAttribute('aria-labelledby') ?? '')?.textContent.trim() === ${js(title)})`;
const buttonIn = (scope: string, text: string) => `[...((${scope})?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === ${js(text)})`;
const nothingOpen = `${open("[role=menu]")}.length === 0 && ${open("[role=alertdialog],[role=dialog]")}.length === 0`;
const REFS = `[...document.querySelectorAll('[role=tree]')].find((t) => document.getElementById(t.getAttribute('aria-labelledby') ?? '')?.textContent.trim() === 'References')`;
const treeRow = (prefix: string) => `[...((${REFS})?.querySelectorAll('[role=treeitem]') ?? [])].find((e) => (e.getAttribute('aria-label') ?? '').startsWith(${js(prefix)}))`;
const LIST = `(${PAGE})?.querySelector('[role=listbox]')`;
const selectedRemote = `(${LIST})?.querySelector('[role=option][aria-selected=true]')?.dataset.remote ?? null`;
const tool = (label: string) => `[...((${PAGE})?.querySelectorAll('[role=toolbar] button') ?? [])].find((b) => b.textContent.trim() === ${js(label)})`;
// RemotesPage.tsx `RemoteForm`: each field is a label with its input.
const formField = (label: string) => `[...((${PAGE})?.querySelectorAll('[data-slot=remote-form] label') ?? [])].find((l) => l.firstChild?.textContent === ${js(label)})?.querySelector('input') ?? null`;

async function focusOn(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} shows`, `!!(${expression})`, (v) => v, ACTION_WAIT_MS);
  await c.evaluate(`(${expression}).scrollIntoView({ block: 'nearest' }); (${expression}).focus(); true`);
  await until<boolean>(c, `${what} has focus`, `document.activeElement === (${expression})`, (v) => v);
}
// The menu opens with the focus on an item. Down moves to `label`, and Enter selects it.
async function menuSelect(c: Cdp, menu: string, label: string): Promise<void> {
  await until<string | null>(c, menu, `(${MENU})?.getAttribute('aria-label') ?? null`, (v) => v === menu);
  for (let i = 0; i < WALK && !(await c.evaluate<boolean>(`document.activeElement === (${menuItem(label)})`)); i++) await press(c, "ArrowDown");
  await until<boolean>(c, `the focus on ${label}`, `document.activeElement === (${menuItem(label)})`, (v) => v);
  await press(c, "Enter");
}
// The alert dialog opens with Cancel focused (FR-026). Tab moves to the confirm button, and Enter runs it.
async function confirm(c: Cdp, dialog: string, button: string): Promise<void> {
  await until<boolean>(c, `the dialog with Cancel focused`, `!!(${dialog}) && document.activeElement === (${buttonIn(dialog, "Cancel")})`, (v) => v, ACTION_WAIT_MS);
  await press(c, "Tab");
  await until<boolean>(c, `the focus on ${button}`, `document.activeElement === (${buttonIn(dialog, button)})`, (v) => v);
  await press(c, "Enter");
  await until<boolean>(c, "the closed dialog", nothingOpen, (v) => v, ACTION_WAIT_MS);
}
// A row action makes the row actions unavailable until it ends (RemotesPage.tsx `actionsOf`).
const available = (c: Cdp, label: string) => until<boolean>(c, `${label} available`, `!!(${tool(label)}) && (${tool(label)}).getAttribute('aria-disabled') !== 'true'`, (v) => v, ACTION_WAIT_MS);
// Contract �2: each review carries the generation of the newest workspace read. A review of the old generation makes the run refuse with STALE_REVIEW.
// So the next action waits for a `read_workspace` that the page sent after the reply of run number `runs`.
async function afterRun(ipc: IpcLog, runs: number): Promise<void> {
  const run = (await ipc.wait("run_workbench", runs, ACTION_WAIT_MS))[runs - 1]!;
  const end = ipc.calls().find((t) => t.requestId === run.requestId)!.end!;
  for (const stop = performance.now() + ACTION_WAIT_MS; !ipc.calls().some((t) => t.command === "read_workspace" && t.sent >= end && t.end !== null); await Bun.sleep(100)) {
    if (performance.now() >= stop) throw new Error(`no read_workspace reply after run ${runs} within ${ACTION_WAIT_MS} ms`);
  }
}
// A toolbar button acts on the selected row. Enter on the focused button opens its inline form.
async function toolForm(c: Cdp, label: string, field: string): Promise<void> {
  await until<boolean>(c, "the settled workbench", SETTLED, (v) => v, ACTION_WAIT_MS);
  await available(c, label);
  await focusOn(c, tool(label), label);
  await press(c, "Enter");
  await until<boolean>(c, `the focused ${field} field`, `!!(${formField(field)}) && document.activeElement === (${formField(field)})`, (v) => v, ACTION_WAIT_MS);
}
// Ctrl+A selects the field text, the typed text replaces it, and Enter submits the form.
async function typeSubmit(c: Cdp, text: string): Promise<void> {
  await press(c, "a", MOD.Ctrl, ["selectAll"]);
  await c.send("Input.insertText", { text });
  await press(c, "Enter");
}

describe.skipIf(process.platform !== "win32")("022 T026 packaged remotes management", () => {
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

  const g = (cwd: string, args: string[], allowExit = [0]) => ownedGit(GIT!, FIXTURE_ROOT, cwd, args, { allowExit }).toString("utf8");
  // `git config --get` exits 1 for an unset key.
  const config = (repo: string, key: string) => g(repo, ["config", "--local", "--get", key], [0, 1]);
  const uia = async <T>(pid: number, name: string, type: number | undefined, body: (element: Element) => T): Promise<T> => {
    const found = await find(pid, name, MAX_WAIT_MS, type);
    try {
      return body(found);
    } finally {
      found.release();
    }
  };
  // The Git fact after an app action. The read repeats until it equals `want` or the bound passes.
  async function gitUntil(c: Cdp, what: string, read: () => string, want: string): Promise<void> {
    const end = performance.now() + ACTION_WAIT_MS;
    let seen = read();
    while (seen !== want && performance.now() < end) {
      await Bun.sleep(100);
      seen = read();
    }
    if (seen !== want) console.log(`FACTS ${TASK}: ${what}: ${js(await c.evaluate<unknown>(FACTS).catch((e) => String(e)))}`);
    expect({ what, seen }).toEqual({ what, seen: want });
  }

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
    if (await c.evaluate<boolean>(`document.querySelector('[data-view="history"]')?.hidden !== false`)) await uia(app.pid, HISTORY_VIEW, ControlType.Button, invoke);
    const show = `[...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Show references' && b.getAttribute('aria-expanded') === 'false')`;
    if (await c.evaluate<boolean>(`!!(${show})`)) {
      await focusOn(c, show, "Show references");
      await press(c, "Enter");
    }
    return { app, c };
  }

  test.skipIf(reason !== null)(
    "the sidebar Prune… opens the page and prunes origin/gone; Add, Rename, Change URL, Set push URL, Use as default push remote, and Remove change only the planned Git keys; each confirmation has Cancel first",
    async () => {
      const root = fixtureDir("remotes");
      const repo = join(root, "repo");
      const origin = join(root, "origin.git");
      const other = join(root, "other.git");
      const moved = join(root, "moved.git");
      const pushed = join(root, "pushed.git");
      mkdirSync(repo, { recursive: true });
      for (const bare of [origin, other, moved, pushed]) g(root, ["init", "-q", "--bare", "-b", "main", bare]);
      g(repo, ["init", "-q", "-b", "main"]);
      writeFileSync(join(repo, "a.txt"), "a\n");
      g(repo, ["add", "--", "a.txt"]);
      g(repo, ["commit", "-q", "--no-verify", "-m", "c1"]);
      g(repo, ["remote", "add", "origin", origin]);
      g(repo, ["push", "-q", "origin", "refs/heads/main:refs/heads/main", "refs/heads/main:refs/heads/gone"]);
      g(repo, ["fetch", "-q", "origin"]);
      // origin/gone is stale: the branch no longer exists on the remote.
      g(origin, ["update-ref", "-d", "refs/heads/gone"]);
      const tracking = () => g(repo, ["for-each-ref", "--format=%(refname)", "refs/remotes/origin"]);
      // Git 2.48 and later write refs/remotes/origin/HEAD on the first fetch (`remote.<name>.followRemoteHEAD`).
      expect(tracking()).toBe("refs/remotes/origin/HEAD\nrefs/remotes/origin/gone\nrefs/remotes/origin/main\n");

      const { c } = await session("remotes", repo);
      const ipc = await watchIpc(c);

      // The sidebar remote menu: Shift+F10 on the origin node, then Prune…. The page opens and checks origin.
      const group = treeRow("Remotes, ");
      await focusOn(c, group, "the Remotes group");
      if ((await c.evaluate<string | null>(`(${group}).getAttribute('aria-expanded')`)) !== "true") await press(c, "ArrowRight");
      const node = treeRow("origin, folder, ");
      await until<string | null>(c, "the origin node with its menu", `(${node})?.getAttribute('aria-haspopup') ?? null`, (v) => v === "menu", ACTION_WAIT_MS);
      await focusOn(c, node, "the origin node");
      await press(c, "F10", MOD.Shift);
      await menuSelect(c, SIDEBAR.menu("origin"), SIDEBAR.prune);
      await confirm(c, titled(T.pruneTitle(1, "origin")), T.pruneButton);
      await until<boolean>(c, "the prune notice", `[...((${PAGE})?.querySelectorAll('[role=status] p') ?? [])].some((p) => p.textContent === ${js(T.pruned(1, "origin"))})`, (v) => v, ACTION_WAIT_MS);
      expect(tracking()).toBe("refs/remotes/origin/HEAD\nrefs/remotes/origin/main\n");
      await afterRun(ipc, 1);

      // Add remote: the Name field has the first focus.
      await toolForm(c, T.add, T.name);
      await c.send("Input.insertText", { text: "upstream" });
      await press(c, "Tab");
      await until<boolean>(c, "the focus on the URL field", `document.activeElement === (${formField(T.url)})`, (v) => v);
      await c.send("Input.insertText", { text: other });
      await press(c, "Enter");
      await gitUntil(c, "remote.upstream.url", () => config(repo, "remote.upstream.url"), `${other}\n`);
      await until<string | null>(c, "upstream selected", selectedRemote, (v) => v === "upstream", ACTION_WAIT_MS);
      await afterRun(ipc, 2);

      // Rename: New name has the first focus.
      await toolForm(c, T.rename, T.newName);
      await typeSubmit(c, "backup");
      await gitUntil(c, "remote.backup.url after the rename", () => `${config(repo, "remote.upstream.url")}|${config(repo, "remote.backup.url")}`, `|${other}\n`);
      await until<string | null>(c, "backup selected", selectedRemote, (v) => v === "backup", ACTION_WAIT_MS);
      await afterRun(ipc, 3);

      // Change URL: the URL field holds the old URL.
      await toolForm(c, T.changeUrl, T.url);
      await typeSubmit(c, moved);
      await gitUntil(c, "remote.backup.url after Change URL", () => config(repo, "remote.backup.url"), `${moved}\n`);
      await until<boolean>(c, "the new URL in the backup row", `((${LIST})?.querySelector('[data-remote="backup"]')?.textContent ?? '').includes(${js(`Fetch: ${moved}`)})`, (v) => v, ACTION_WAIT_MS);
      await afterRun(ipc, 4);

      // Set push URL.
      await toolForm(c, T.setPushUrl, T.pushUrl);
      await typeSubmit(c, pushed);
      await gitUntil(c, "remote.backup.pushurl", () => config(repo, "remote.backup.pushurl"), `${pushed}\n`);
      await until<boolean>(c, "the push URL in the backup row", `((${LIST})?.querySelector('[data-remote="backup"]')?.textContent ?? '').includes(${js(`Push: ${pushed}`)})`, (v) => v, ACTION_WAIT_MS);
      await afterRun(ipc, 5);

      // Use as default push remote: Shift+F10 on the list opens the row menu.
      await available(c, T.remove);
      await focusOn(c, LIST, "the remote list");
      await press(c, "F10", MOD.Shift);
      await menuSelect(c, "backup", T.usePushDefault);
      await gitUntil(c, "remote.pushDefault", () => config(repo, "remote.pushDefault"), "backup\n");
      await until<string | null>(c, "the default push remote mark", `(${LIST})?.querySelector('[data-remote="backup"] [data-slot=push-default]')?.textContent ?? null`, (v) => v === T.pushDefault, ACTION_WAIT_MS);
      await afterRun(ipc, 6);

      // Remove: the alert dialog has Cancel first. Git removes the remote and the default push remote setting.
      await available(c, T.remove);
      await focusOn(c, tool(T.remove), T.remove);
      await press(c, "Enter");
      await confirm(c, titled(T.removeTitle("backup")), T.removeButton);
      // RemotesPage.tsx `confirmRemove`: the outcome text of a removal shows in the status bar, and the page notice stays empty.
      await until<boolean>(c, "the remove outcome", `[...(document.querySelector('[data-slot=status-region] footer')?.querySelectorAll('[role=status]') ?? [])].some((e) => e.textContent.trim() === ${js(T.removed("backup"))})`, (v) => v, ACTION_WAIT_MS);
      await gitUntil(c, "the remote keys after Remove", () => g(repo, ["config", "--local", "--get-regexp", "^remote\\."], [0, 1]), `remote.origin.url ${origin}\nremote.origin.fetch +refs/heads/*:refs/remotes/origin/*\n`);
    },
    CASE_MS,
  );
});
