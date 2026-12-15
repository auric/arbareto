// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T045 smoke: the tag and branch actions by keyboard in the packaged app-folder copy (`ARBARETO_APP_DIR`). Spec FR-001 to FR-025, FR-030 to FR-045; plan.md D1 to D6, D12. `Local: package`.
// Multi-commit cherry-pick moved to 0.1.9. This file does not cover it.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the pointer.
// Each expected text comes from src/frontend/tags/texts.ts, tags/TagMenu.tsx, and branches/texts.ts, which hold the plan.md D12 values. Each Git fact comes from `git for-each-ref --format` on the repository and its local bare remote.
// Control: TagActions.tsx `SYNC_ACTIONS` swaps "push-tag" and "delete-remote-tag". Push tag… then opens the remote delete, and the tag case turns red.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { connectPage, freePort, keyEvents, MOD, watchIpc, type Cdp, type IpcLog } from "./cdp";
import { appEnv, findInstalledApp, HISTORY_VIEW, PROBE_TIMEOUT_MS, processRecords, readAppFolder, startInstalledApp, WAIT_MS, waitExit, type OwnedProcess } from "./installed-app";
import { appCopy } from "./stash-app";
import { close, ControlType, find, invoke, MAX_WAIT_MS, setValue, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts", "./stash-app.ts"]) printOrigin(helper, import.meta.dir);
for (const source of ["../../src/frontend/tags/TagActions.tsx", "../../src/frontend/tags/TagMenu.tsx", "../../src/frontend/tags/texts.ts", "../../src/frontend/branches/MergedBranchesPanel.tsx", "../../src/frontend/branches/UpstreamPanel.tsx", "../../src/frontend/branches/texts.ts"]) printOrigin(source, import.meta.dir);

const TASK = "017-T045";
const KEY_WAIT_MS = 10_000;
const ACTION_WAIT_MS = 30_000;
const CASE_MS = 300_000;
const WALK = 14;

// ---- App texts (plan.md D12) ----

const OPEN_FOLDER = "Open folder… (Ctrl+O)";
const REMOTE = "origin";
// src/frontend/tags/TagMenu.tsx `TAG_TEXTS`.
const TAG_MENU = (name: string) => `Actions for tag ${name}`;
const PUSH_ITEM = "Push tag…";
const DELETE_REMOTE_ITEM = "Delete tag on remote…";
// src/frontend/tags/texts.ts.
const PUSH = { title: (name: string) => `Push tag ${name} to`, button: "Push", pushed: (name: string, remote: string) => `Pushed tag ${name} to ${remote}.` };
const REMOTE_DELETE = { title: (name: string, remote: string) => `Delete tag ${name} on ${remote}?`, button: "Delete on remote", deleted: (name: string, remote: string) => `Deleted tag ${name} on ${remote}.` };
const DELETE = { title: (name: string) => `Delete tag ${name}?`, button: "Delete tag", deleted: (name: string) => `Deleted tag ${name}.` };
// src/frontend/branches/texts.ts `MERGED` and `UPSTREAM`.
const MERGED = { item: (branch: string) => `Delete branches merged into ${branch}…`, title: (branch: string) => `Branches merged into ${branch}`, open: "Delete… (Ctrl+Enter)", confirmTitle: "Delete 1 branch?", confirm: "Delete branches", deleted: "Deleted 1 branch." };
const UPSTREAM = { item: "Set upstream…", title: (branch: string) => `Upstream of ${branch}`, filter: "Filter remote-tracking branches", remove: "Remove upstream", setButton: "Set upstream (Ctrl+Enter)", tracks: (branch: string, upstream: string) => `${branch} now tracks ${upstream}.`, removed: (branch: string) => `${branch} has no upstream now.` };
const BRANCH_MENU = (branch: string) => `Actions for ${branch}`;

const js = (value: unknown) => JSON.stringify(value);
async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  for (const params of keyEvents(name, modifiers, { typed: true })) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: ${name} mods=${modifiers}`);
}
const statusTexts = `[...(document.querySelector('[data-slot=status-region] footer')?.querySelectorAll('[role=status]') ?? [])].map((e) => e.textContent.trim())`;
const FACTS = `(() => ({ active: document.activeElement?.getAttribute('aria-label') ?? (document.activeElement?.tagName + ' ' + (document.activeElement?.textContent ?? '').slice(0, 60)), status: ${statusTexts}, layers: [...document.querySelectorAll('[role=dialog],[role=alertdialog],[role=menu]')].map((d) => (d.textContent ?? '').slice(0, 200)), panels: [...document.querySelectorAll('[data-slot=upstream-panel],[data-slot=merged-panel]')].map((e) => (e.closest('section')?.textContent ?? '').slice(0, 600)) }))()`;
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
const treeRow = (test: string) => `[...((${REFS})?.querySelectorAll('[role=treeitem]') ?? [])].find((e) => { const n = e.getAttribute('aria-label') ?? ''; return ${test}; })`;
// src/frontend/refs/ReferencesSidebar.tsx: an entry row name starts with the name and the noun.
const tagRow = (name: string) => treeRow(`n === ${js(`${name}, tag`)}`);
const branchRow = (name: string) => treeRow(`n.startsWith(${js(`${name}, local branch`)})`);
const panel = (title: string) => `[...document.querySelectorAll('section')].find((s) => document.getElementById(s.getAttribute('aria-labelledby') ?? '')?.textContent.trim() === ${js(title)})`;

async function focusOn(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} shows`, `!!(${expression})`, (v) => v, ACTION_WAIT_MS);
  await c.evaluate(`(${expression}).scrollIntoView({ block: 'nearest' }); (${expression}).focus(); true`);
  await until<boolean>(c, `${what} has focus`, `document.activeElement === (${expression})`, (v) => v);
}
// docked-panel.tsx: a button with a reason keeps the focus and has aria-disabled. The review of the open panel removes the reason.
async function enabled(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} enabled`, `!!(${expression}) && (${expression}).getAttribute('aria-disabled') !== 'true' && !(${expression}).disabled`, (v) => v, ACTION_WAIT_MS);
}
// Contract �2: each review carries the generation of the newest workspace read. A review of the old generation gets REPOSITORY_CHANGED.
// So the next action waits for a `read_workspace` that the page sent after the reply of run number `runs`.
async function afterRun(ipc: IpcLog, runs: number): Promise<void> {
  const run = (await ipc.wait("run_workbench", runs, ACTION_WAIT_MS))[runs - 1]!;
  const end = ipc.calls().find((t) => t.requestId === run.requestId)!.end!;
  for (const stop = performance.now() + ACTION_WAIT_MS; !ipc.calls().some((t) => t.command === "read_workspace" && t.sent >= end && t.end !== null); await Bun.sleep(100)) {
    if (performance.now() >= stop) throw new Error(`no read_workspace reply after run ${runs} within ${ACTION_WAIT_MS} ms`);
  }
}
// Shift+F10 opens the row menu. Down moves to `label`, and Enter selects it.
async function rowItem(c: Cdp, row: string, menu: string, label: string): Promise<void> {
  await focusOn(c, row, `the row of ${menu}`);
  await press(c, "F10", MOD.Shift);
  await until<string | null>(c, menu, `(${MENU})?.getAttribute('aria-label') ?? null`, (v) => v === menu);
  for (let i = 0; i < WALK && !(await c.evaluate<boolean>(`document.activeElement === (${menuItem(label)})`)); i++) await press(c, "ArrowDown");
  await until<boolean>(c, `the focus on ${label}`, `document.activeElement === (${menuItem(label)})`, (v) => v);
  await press(c, "Enter");
}
// The confirmation opens with Cancel focused. Tab moves to the confirm button, and Enter runs it.
async function confirm(c: Cdp, dialog: string, button: string): Promise<void> {
  await until<boolean>(c, `the dialog with Cancel focused and ${button} available`, `!!(${dialog}) && document.activeElement === (${buttonIn(dialog, "Cancel")}) && (${buttonIn(dialog, button)})?.getAttribute('aria-disabled') !== 'true' && !(${buttonIn(dialog, button)})?.disabled`, (v) => v, ACTION_WAIT_MS);
  await press(c, "Tab");
  await until<boolean>(c, `the focus on ${button}`, `document.activeElement === (${buttonIn(dialog, button)})`, (v) => v);
  await press(c, "Enter");
  await until<boolean>(c, "the closed dialog", nothingOpen, (v) => v, ACTION_WAIT_MS);
}
const outcome = (c: Cdp, text: string) => until<string[]>(c, `the outcome ${text}`, statusTexts, (v) => v.includes(text), ACTION_WAIT_MS);

describe.skipIf(process.platform !== "win32")("017 T045 packaged tags and branches", () => {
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
  const refs = (repo: string, pattern: string) => g(repo, ["for-each-ref", "--format=%(refname) %(objectname) %(upstream)", pattern]);
  const uia = async <T>(pid: number, name: string, type: number | undefined, body: (element: Element) => T): Promise<T> => {
    const found = await find(pid, name, MAX_WAIT_MS, type);
    try {
      return body(found);
    } finally {
      found.release();
    }
  };

  // main: c1 → c2, tag v1 on c2, upstream origin/main. done: on c1, merged. feature: f1 on c2, on origin, no upstream. origin has no tag.
  function build(name: string): { repo: string; remote: string } {
    const root = fixtureDir(name);
    const repo = join(root, "repo");
    const remote = join(root, "remote.git");
    mkdirSync(repo, { recursive: true });
    g(root, ["init", "-q", "--bare", "-b", "main", remote]);
    g(repo, ["init", "-q", "-b", "main"]);
    const commit = (text: string, message: string) => {
      writeFileSync(join(repo, "a.txt"), text);
      g(repo, ["add", "--", "a.txt"]);
      g(repo, ["commit", "-q", "--no-verify", "-m", message]);
    };
    commit("a1\n", "c1");
    g(repo, ["branch", "done"]);
    commit("a2\n", "c2");
    g(repo, ["tag", "v1"]);
    g(repo, ["switch", "-q", "-c", "feature"]);
    commit("f1\n", "f1");
    g(repo, ["switch", "-q", "main"]);
    g(repo, ["remote", "add", REMOTE, remote]);
    g(repo, ["push", "-q", REMOTE, "refs/heads/main:refs/heads/main", "refs/heads/feature:refs/heads/feature"]);
    g(repo, ["fetch", "-q", REMOTE]);
    g(repo, ["remote", "set-head", REMOTE, "main"]);
    g(repo, ["branch", "-q", "--set-upstream-to=refs/remotes/origin/main", "main"]);
    return { repo, remote };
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
    // A narrow window hides the sidebar behind "Show references".
    const show = `[...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Show references' && b.getAttribute('aria-expanded') === 'false')`;
    if (await c.evaluate<boolean>(`!!(${show})`)) {
      await focusOn(c, show, "Show references");
      await press(c, "Enter");
    }
    // The rows open branch menus only after the `readBranches` entries load (Workbench.tsx `onBranchAction`). Before that, the current row opens only the 019 history menu, so a row that is not current is the signal.
    await until<string | null>(c, "the feature row with its menu", `(${branchRow("feature")})?.getAttribute('aria-haspopup') ?? null`, (v) => v === "menu", ACTION_WAIT_MS);
    return { app, c };
  }

  test.skipIf(reason !== null)(
    "Push tag, Delete tag on remote, and Delete tag by Shift+F10, Del, and Enter: each confirmation has Cancel first; the bare remote and the repository refs change as planned",
    async () => {
      const { repo, remote } = build("tags");
      const oid = g(repo, ["rev-parse", "refs/tags/v1"]).trim();
      const { c } = await session("tags", repo);
      // ReferencesSidebar.tsx `defaultExpansion`: Tags starts closed. Right opens it.
      const group = treeRow(`n.startsWith('Tags, ')`);
      await focusOn(c, group, "the Tags group");
      if ((await c.evaluate<string | null>(`(${group}).getAttribute('aria-expanded')`)) !== "true") await press(c, "ArrowRight");
      await until<boolean>(c, "the v1 row", `!!(${tagRow("v1")})`, (v) => v);

      // Push tag: the popover preselects the upstream remote of main (research.md R8).
      await rowItem(c, tagRow("v1"), TAG_MENU("v1"), PUSH_ITEM);
      const push = titled(PUSH.title("v1"));
      await until<string | null>(c, "the checked remote", `(${push})?.querySelector('input[type=radio]:checked')?.parentElement?.textContent ?? null`, (v) => v === REMOTE, ACTION_WAIT_MS);
      await confirm(c, push, PUSH.button);
      await outcome(c, PUSH.pushed("v1", REMOTE));
      expect(refs(remote, "refs/tags")).toBe(`refs/tags/v1 ${oid} \n`);

      // Delete tag on remote: the local tag stays.
      await rowItem(c, tagRow("v1"), TAG_MENU("v1"), DELETE_REMOTE_ITEM);
      await confirm(c, titled(REMOTE_DELETE.title("v1", REMOTE)), REMOTE_DELETE.button);
      await outcome(c, REMOTE_DELETE.deleted("v1", REMOTE));
      expect({ remote: refs(remote, "refs/tags"), local: refs(repo, "refs/tags") }).toEqual({ remote: "", local: `refs/tags/v1 ${oid} \n` });

      // Del on the tag row: the local delete.
      await focusOn(c, tagRow("v1"), "the v1 row");
      await press(c, "Delete");
      await confirm(c, titled(DELETE.title("v1")), DELETE.button);
      await outcome(c, DELETE.deleted("v1"));
      expect(refs(repo, "refs/tags")).toBe("");
    },
    CASE_MS,
  );

  test.skipIf(reason !== null)(
    "Delete branches merged into main deletes done only; Set upstream by the filter and Ctrl+Enter sets origin/feature; Remove upstream clears it",
    async () => {
      const { repo } = build("branches");
      const feature = refs(repo, "refs/heads/feature");
      const { c } = await session("branches", repo);
      const ipc = await watchIpc(c);

      // Delete branches merged into main: the panel lists done, checked. Ctrl+Enter opens the alert dialog.
      await rowItem(c, branchRow("main"), BRANCH_MENU("main"), MERGED.item("main"));
      const merged = panel(MERGED.title("main"));
      const ROWS = `[...((${merged})?.querySelectorAll('[data-slot=merged-panel] label') ?? [])].map((l) => [l.querySelector('span span')?.textContent ?? null, l.querySelector('input')?.checked ?? null])`;
      await until<unknown[]>(c, "the merged rows", ROWS, (v) => js(v) === js([["done", true]]), ACTION_WAIT_MS);
      await until<boolean>(c, "the focus inside the merged panel", `!!(${merged})?.contains(document.activeElement)`, (v) => v);
      await press(c, "Enter", MOD.Ctrl);
      await confirm(c, titled(MERGED.confirmTitle), MERGED.confirm);
      await until<string | null>(c, "the merged outcome", `(${merged})?.querySelector('[data-slot=merged-panel] [role=status] p')?.textContent ?? null`, (v) => v === MERGED.deleted, ACTION_WAIT_MS);
      expect(refs(repo, "refs/heads")).toBe(`${refs(repo, "refs/heads/feature")}${refs(repo, "refs/heads/main")}`);
      expect(refs(repo, "refs/heads/done")).toBe("");
      await press(c, "Escape");
      await until<boolean>(c, "the closed merged panel", `!(${merged})`, (v) => v);
      await afterRun(ipc, 1);

      // Set upstream: the filter has the first focus (plan.md D6). The filter selects origin/feature, and Ctrl+Enter sets it.
      await rowItem(c, branchRow("feature"), BRANCH_MENU("feature"), UPSTREAM.item);
      const up = panel(UPSTREAM.title("feature"));
      const FILTER = `(${up})?.querySelector('input[type=search]')`;
      await until<boolean>(c, "the focus on the filter", `!!(${FILTER}) && document.activeElement === (${FILTER}) && (${FILTER}).getAttribute('aria-label') === ${js(UPSTREAM.filter)}`, (v) => v, ACTION_WAIT_MS);
      await c.send("Input.insertText", { text: "origin/feature" });
      const SELECTED = `(${up})?.querySelector('[role=option][aria-selected=true]')?.textContent ?? null`;
      await until<string | null>(c, "the selected origin/feature", SELECTED, (v) => v === `${REMOTE}/feature`);
      await enabled(c, buttonIn(up, UPSTREAM.setButton), UPSTREAM.setButton);
      await press(c, "Enter", MOD.Ctrl);
      await outcome(c, UPSTREAM.tracks("feature", `${REMOTE}/feature`));
      await until<boolean>(c, "the closed upstream panel", `!(${up})`, (v) => v, ACTION_WAIT_MS);
      await afterRun(ipc, 2);
      expect(refs(repo, "refs/heads/feature")).toBe(feature.replace(/ \n$/, " refs/remotes/origin/feature\n"));

      // Remove upstream: the second action of the panel.
      await rowItem(c, branchRow("feature"), BRANCH_MENU("feature"), UPSTREAM.item);
      const remove = buttonIn(up, UPSTREAM.remove);
      await enabled(c, remove, UPSTREAM.remove);
      await focusOn(c, remove, UPSTREAM.remove);
      await press(c, "Enter");
      await outcome(c, UPSTREAM.removed("feature"));
      expect(refs(repo, "refs/heads/feature")).toBe(feature);
    },
    CASE_MS,
  );
});
