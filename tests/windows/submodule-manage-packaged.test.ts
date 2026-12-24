// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T040 smoke: Add, Synchronize URL, Initialize, and Remove submodule by keyboard in the packaged app-folder copy (`ARBARETO_APP_DIR`). Spec FR-001 to FR-040; plan.md D1 to D6, "Texts". `Local: package`.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the pointer.
// Each expected text comes from src/frontend/submodules/texts.ts, which holds the plan.md "Texts" values. Each Git fact comes from `git ls-files --stage`, `git config --get`, and `git log --format`.
// The submodule URLs are local bare repositories. Git refuses a local submodule clone unless `protocol.file.allow` is `always`. Only the test-owned global configuration of the app sets it.
// The shell part that deletes a leftover folder (025 T010, T011) is not built. The Remove case logs the folder state as an OBSERVATION and asserts only Git facts.
// Control: Remove submodule in the alert dialog runs Cancel (SubmoduleConfirm.tsx `RemoveConfirm` `onConfirm`). The Remove step then turns red. T042 names the confirm-first focus control, which sits in the shared AlertConfirm; this smoke file uses a feature-owned mutation instead.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { connectPage, freePort, keyEvents, MOD, type Cdp } from "./cdp";
import { appEnv, COMMIT_VIEW, findInstalledApp, HISTORY_VIEW, HOOK_LIMIT_MS, processRecords, readAppFolder, START_WAIT_MS, startInstalledApp, WAIT_MS, waitExit, type OwnedProcess } from "./installed-app";
import { appCopy } from "./stash-app";
import { close, ControlType, findWithin, invoke, MAX_WAIT_MS, setValue, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts", "./stash-app.ts"]) printOrigin(helper, import.meta.dir);
for (const source of ["../../src/frontend/submodules/manage.tsx", "../../src/frontend/submodules/AddSubmodulePanel.tsx", "../../src/frontend/submodules/SubmoduleConfirm.tsx", "../../src/frontend/submodules/texts.ts"]) printOrigin(source, import.meta.dir);

const TASK = "025-T040";
const KEY_WAIT_MS = 10_000;
const ACTION_WAIT_MS = 60_000;
const CASE_MS = 420_000;
const WALK = 10;

// ---- App texts (src/frontend/submodules/texts.ts, plan.md "Texts") ----

const OPEN_FOLDER = "Open folder… (Ctrl+O)";
const S = {
  addButton: "Add submodule",
  addTitle: "Add submodule",
  fieldUrl: "URL",
  fieldPath: "Path",
  added: (path: string) => `Added submodule ${path}. Commit the change to finish.`,
  rowInit: "Initialize…",
  rowSync: "Synchronize URL…",
  rowRemove: "Remove submodule…",
  syncRowTitle: (path: string) => `Synchronize the URL of ${path}?`,
  syncConfirm: "Synchronize",
  synced: "Git changed 1 URL.",
  initTitle: (path: string) => `Initialize submodule ${path}?`,
  initConfirm: "Initialize",
  initialized: (path: string) => `Initialized submodule ${path}. Select Update to check it out.`,
  removeTitle: (path: string) => `Remove submodule ${path}?`,
  removeConfirm: "Remove submodule",
  removed: (path: string) => `Removed submodule ${path}. Commit the change to finish.`,
  removeIncomplete: "Arbareto did not finish the removal. Run the commands for the open steps.",
};
const ROW_MENU = (path: string) => `Actions for ${path}`;

const js = (value: unknown) => JSON.stringify(value);
async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  for (const params of keyEvents(name, modifiers, { typed: true })) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: ${name} mods=${modifiers}`);
}
const statusTexts = `[...(document.querySelector('[data-slot=status-region] footer')?.querySelectorAll('[role=status]') ?? [])].map((e) => e.textContent.trim())`;
// A hidden view keeps its group in the DOM. Only the rendered group takes the focus.
const GROUP = `[...document.querySelectorAll('[data-slot=submodules-group]')].find((g) => g.checkVisibility())`;
const LINES = `[...((${GROUP})?.querySelectorAll('[data-slot=manage-line],[data-slot=manage-refusal]') ?? [])].map((e) => e.getAttribute('aria-label'))`;
const FACTS = `(() => ({ active: document.activeElement?.getAttribute('aria-label') ?? (document.activeElement?.tagName + ' ' + (document.activeElement?.textContent ?? '').slice(0, 60)), status: ${statusTexts}, lines: ${LINES}, groups: [...document.querySelectorAll('[data-slot=submodules-group]')].map((g) => [g.checkVisibility(), g.closest('[data-view]')?.dataset.view ?? null]), add: (${GROUP})?.querySelector('[data-submodules-add]')?.outerHTML.slice(0, 200) ?? null, group: ((${GROUP})?.textContent ?? '').slice(0, 400), layers: [...document.querySelectorAll('[role=dialog],[role=alertdialog],[role=menu]')].map((d) => (d.textContent ?? '').slice(0, 300)) }))()`;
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
const row = (path: string) => `(${GROUP})?.querySelector(${js(`[data-path="${path}"]`)})`;
const panel = (title: string) => `[...document.querySelectorAll('section')].find((s) => document.getElementById(s.getAttribute('aria-labelledby') ?? '')?.textContent.trim() === ${js(title)})`;
const fieldOf = (scope: string, label: string) => `[...((${scope})?.querySelectorAll('label') ?? [])].find((l) => l.textContent === ${js(label)})?.control ?? null`;
const FIELD = `document.querySelector('textarea[aria-label="Commit message"]')`;

async function focusOn(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} shows`, `!!(${expression})`, (v) => v, ACTION_WAIT_MS);
  await c.evaluate(`(${expression}).scrollIntoView({ block: 'nearest' }); (${expression}).focus(); true`);
  await until<boolean>(c, `${what} has focus`, `document.activeElement === (${expression})`, (v) => v);
}
// Shift+F10 on the row opens its menu. Down moves to `label`, and Enter selects it.
async function rowItem(c: Cdp, path: string, label: string): Promise<void> {
  await focusOn(c, row(path), `the ${path} row`);
  await press(c, "F10", MOD.Shift);
  await until<string | null>(c, `the ${path} menu`, `(${MENU})?.getAttribute('aria-label') ?? null`, (v) => v === ROW_MENU(path));
  for (let i = 0; i < WALK && !(await c.evaluate<boolean>(`document.activeElement === (${menuItem(label)})`)); i++) await press(c, "ArrowDown");
  await until<boolean>(c, `the focus on ${label}`, `document.activeElement === (${menuItem(label)})`, (v) => v);
  // 003 plan.md D12: during the status read after a run, the item is unavailable and names the reconcile reason. A user waits for it, so the press waits too.
  await until<boolean>(c, `${label} available`, `(${menuItem(label)})?.getAttribute('aria-disabled') !== 'true'`, (v) => v, ACTION_WAIT_MS);
  await press(c, "Enter");
}
// The confirmation opens with Cancel focused (plan.md D4 to D6). Tab moves to the confirm button, and Enter runs it.
async function confirm(c: Cdp, dialog: string, button: string): Promise<void> {
  await until<boolean>(c, "the dialog with Cancel focused", `!!(${dialog}) && document.activeElement === (${buttonIn(dialog, "Cancel")})`, (v) => v, ACTION_WAIT_MS);
  await press(c, "Tab");
  await until<boolean>(c, `the focus on ${button}`, `document.activeElement === (${buttonIn(dialog, button)})`, (v) => v);
  await press(c, "Enter");
  await until<boolean>(c, "the closed dialog", nothingOpen, (v) => v, ACTION_WAIT_MS);
}
const outcome = (c: Cdp, text: string) => until<string[]>(c, `the outcome ${text}`, statusTexts, (v) => v.includes(text), ACTION_WAIT_MS);

describe.skipIf(process.platform !== "win32")("025 T040 packaged submodule add and remove", () => {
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
  afterEach(stopOwned, HOOK_LIMIT_MS);
  afterAll(async () => {
    await stopOwned();
    close();
  }, HOOK_LIMIT_MS);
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
  const config = (repo: string, key: string, file?: string) => g(repo, ["config", ...(file === undefined ? ["--local"] : ["--file", file]), "--get-regexp", key], [0, 1]);
  const uia = async <T>(pid: number, name: string, type: number | undefined, body: (element: Element) => T, ms = MAX_WAIT_MS): Promise<T> => {
    const found = await findWithin(pid, name, type, ms);
    try {
      return body(found);
    } finally {
      found.release();
    }
  };

  async function session(label: string, repo: string): Promise<{ app: OwnedProcess; c: Cdp }> {
    const top = g(repo, ["rev-parse", "--show-toplevel"]).trim();
    const env = appEnv(fixtureDir(`${label}-app`), false);
    // Git 2.38.1 (CVE-2022-39253): `protocol.file.allow` defaults to `user`, so a submodule clone of a local path needs `always`.
    appendFileSync(env.set.GIT_CONFIG_GLOBAL, '[protocol "file"]\n\tallow = always\n');
    const port = freePort();
    env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    const app = startInstalledApp(installed!, env);
    owned.add(app);
    console.log(`STARTED ${TASK}: ${app.pid} ${label} port=${port} profile=${env.set.ARBARETO_PROFILE_ROOT}`);
    await uia(app.pid, "Select Git", ControlType.Button, invoke, START_WAIT_MS);
    const c = await connectPage(port, MAX_WAIT_MS);
    sockets.add(c);
    await uia(app.pid, "Use this Git", undefined, invoke);
    await uia(app.pid, OPEN_FOLDER, undefined, invoke);
    await uia(app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, repo));
    await uia(app.pid, "Select Folder", ControlType.Button, invoke);
    await until<string | null>(c, "the open repository", `document.querySelector('button[aria-keyshortcuts="Control+R"]')?.getAttribute('aria-label') ?? null`, (v) => v === `${basename(top)}, ${top}`, ACTION_WAIT_MS);
    return { app, c };
  }
  // The Submodules group sits in the History view sidebar. A narrow window hides the sidebar behind "Show references".
  async function toGroup(c: Cdp, pid: number): Promise<void> {
    if (await c.evaluate<boolean>(`document.querySelector('[data-view="history"]')?.hidden !== false`)) await uia(pid, HISTORY_VIEW, ControlType.Button, invoke);
    const show = `[...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Show references' && b.getAttribute('aria-expanded') === 'false')`;
    if (await c.evaluate<boolean>(`!!(${show})`)) {
      await focusOn(c, show, "Show references");
      await press(c, "Enter");
    }
    await until<boolean>(c, "the Submodules group", `!!(${GROUP})`, (v) => v, ACTION_WAIT_MS);
  }
  async function toCommitView(c: Cdp, pid: number): Promise<void> {
    if (await c.evaluate<boolean>(`document.querySelector('[data-view="commit"]')?.hidden !== false`)) await uia(pid, COMMIT_VIEW, ControlType.Button, invoke);
    await until<boolean>(c, "the message editor", `!!(${FIELD})?.checkVisibility()`, (v) => v, ACTION_WAIT_MS);
  }

  async function addByKeys(c: Cdp, url: string, path: string): Promise<void> {
    const button = `(${GROUP})?.querySelector('[data-submodules-add]')`;
    await focusOn(c, button, S.addButton);
    await until<boolean>(c, `${S.addButton} available`, `(${button})?.getAttribute('aria-disabled') !== 'true'`, (v) => v, ACTION_WAIT_MS);
    await press(c, "Enter");
    const add = panel(S.addTitle);
    await until<boolean>(c, "the focused URL field", `!!(${fieldOf(add, S.fieldUrl)}) && document.activeElement === (${fieldOf(add, S.fieldUrl)})`, (v) => v, ACTION_WAIT_MS);
    await c.send("Input.insertText", { text: url });
    await press(c, "Tab");
    await until<boolean>(c, "the focus on the Path field", `document.activeElement === (${fieldOf(add, S.fieldPath)})`, (v) => v);
    await c.send("Input.insertText", { text: path });
    await press(c, "Enter", MOD.Ctrl);
  }

  // The outer submodule holds the submodule inner. Git clones outer and leaves inner without a checkout.
  function nested(name: string): { repo: string; url: string } {
    const root = fixtureDir(name);
    const init = (dir: string) => {
      const path = join(root, dir);
      g(root, ["init", "-q", "-b", "main", path]);
      writeFileSync(join(path, "s.txt"), `${dir}\n`);
      g(path, ["add", "--", "s.txt"]);
      g(path, ["commit", "-q", "--no-verify", "-m", `${dir} c1`]);
      return path;
    };
    const url = (path: string) => path.replaceAll("\\", "/");
    const inner = init("inner");
    const outer = init("outer");
    g(outer, ["-c", "protocol.file.allow=always", "submodule", "--quiet", "add", "--", url(inner), "inner"]);
    g(outer, ["commit", "-q", "--no-verify", "-m", "outer c2"]);
    return { repo: init("repo"), url: url(outer) };
  }
  // git-submodule(1) `status`: the prefix - marks a submodule that is not initialized.
  const innerIsAbsent = (repo: string) => g(join(repo, "outer"), ["submodule", "status"]).startsWith("-");

  // This case starts no app.
  test.skipIf(GIT === null)("nested submodule fixture: after `git submodule add`, outer is checked out, and inner is not initialized", () => {
    const { repo, url } = nested("nested-plain");
    g(repo, ["-c", "protocol.file.allow=always", "submodule", "--quiet", "add", "--", url, "outer"]);
    expect({ outer: existsSync(join(repo, "outer", "s.txt")), inner: innerIsAbsent(repo) }).toEqual({ outer: true, inner: true });
  }, HOOK_LIMIT_MS);

  // Workbench.tsx counts nested submodules only for an Add of this session (001 FR-053), so the case adds outer in the app.
  test.skipIf(reason !== null)(
    "after Add submodule of a repository with its own submodule, the submodule notice shows and counts the nested submodule that needs an update",
    async () => {
      const { repo, url } = nested("nested");
      const { app, c } = await session("nested", repo);
      const NOTICE = `document.querySelector('[data-slot=notice-band] [data-slot=submodule-notice] > span:not([data-icon])')?.textContent ?? null`;
      await toGroup(c, app.pid);
      expect(await c.evaluate<string | null>(NOTICE)).toBeNull();
      await addByKeys(c, url, "outer");
      // The URL check of the panel can take the time of one Git read, so the wait is for the notice.
      const text = await until<string | null>(c, "the submodule notice", NOTICE, (v) => v !== null, 2 * ACTION_WAIT_MS);
      expect(text).toBe("Some submodules are not initialized or not at their recorded commit. Count: 1.");
      expect({ index: g(repo, ["ls-files", "--stage", "--", "outer"]).startsWith("160000 "), outer: existsSync(join(repo, "outer", "s.txt")), inner: innerIsAbsent(repo) }).toEqual({ index: true, outer: true, inner: true });
    },
    CASE_MS,
  );

  test.skipIf(reason !== null)(
    "Add submodule from a local bare repository, commit, Synchronize URL, Initialize an inactive submodule, and Remove submodule by keyboard; Git records each change",
    async () => {
      const root = fixtureDir("submodules");
      const repo = join(root, "repo");
      // A forward-slash absolute path is a local Git URL on Windows.
      const url = (path: string) => path.replaceAll("\\", "/");
      const bare = (name: string) => {
        const seed = join(root, `${name}-seed`);
        g(root, ["init", "-q", "-b", "main", seed]);
        writeFileSync(join(seed, "s.txt"), `${name}\n`);
        g(seed, ["add", "--", "s.txt"]);
        g(seed, ["commit", "-q", "--no-verify", "-m", `${name} c1`]);
        g(root, ["clone", "-q", "--bare", seed, join(root, `${name}.git`)]);
        return url(join(root, `${name}.git`));
      };
      const subUrl = bare("sub");
      const libUrl = bare("lib");
      mkdirSync(repo, { recursive: true });
      g(repo, ["init", "-q", "-b", "main"]);
      writeFileSync(join(repo, "a.txt"), "a\n");
      g(repo, ["add", "--", "a.txt"]);
      g(repo, ["commit", "-q", "--no-verify", "-m", "c1"]);
      // lib: committed, then deinitialized, so its row is not active (plan.md D6).
      g(repo, ["-c", "protocol.file.allow=always", "submodule", "--quiet", "add", "--", libUrl, "lib"]);
      g(repo, ["commit", "-q", "--no-verify", "-m", "add lib"]);
      g(repo, ["submodule", "--quiet", "deinit", "-f", "--", "lib"]);
      expect(config(repo, "^submodule\\.")).toBe("");

      const { app, c } = await session("submodules", repo);
      await toGroup(c, app.pid);
      await until<boolean>(c, "the lib row", `!!(${row("lib")})`, (v) => v, ACTION_WAIT_MS);

      // Add: the group button opens the docked panel with the URL field focused. Ctrl+Enter runs the add.
      await addByKeys(c, subUrl, "sub");
      await outcome(c, S.added("sub"));
      const gitlink = g(join(root, "sub-seed"), ["rev-parse", "HEAD"]).trim();
      expect(g(repo, ["ls-files", "--stage", "--", "sub"])).toBe(`160000 ${gitlink} 0\tsub\n`);
      expect(config(repo, "^submodule\\.sub\\.", ".gitmodules")).toBe(`submodule.sub.path sub\nsubmodule.sub.url ${subUrl}\n`);
      // Spec FR-006: the reconcile read after the add lists the rows again, without F5 and without an app restart.
      await toGroup(c, app.pid);
      await until<boolean>(c, "the sub row after Add", `!!(${row("sub")})`, (v) => v, ACTION_WAIT_MS);

      // Commit: Ctrl+Enter in the message editor.
      await toCommitView(c, app.pid);
      const head = g(repo, ["rev-parse", "HEAD"]).trim();
      await focusOn(c, FIELD, "the message editor");
      await c.send("Input.insertText", { text: "add sub" });
      await press(c, "Enter", MOD.Ctrl);
      const end = performance.now() + ACTION_WAIT_MS;
      while (g(repo, ["rev-parse", "HEAD"]).trim() === head && performance.now() < end) await Bun.sleep(100);
      expect(g(repo, ["log", "-1", "--format=%P%x00%s"])).toBe(`${head}\0add sub\n`);
      expect(g(repo, ["ls-tree", "HEAD", "--", "sub"])).toBe(`160000 commit ${gitlink}\tsub\n`);

      await toGroup(c, app.pid);
      await until<boolean>(c, "the sub row", `!!(${row("sub")})`, (v) => v, ACTION_WAIT_MS);
      // Synchronize URL: an outside change of the settings URL; Synchronize writes the .gitmodules URL back.
      g(repo, ["config", "submodule.sub.url", url(join(root, "elsewhere.git"))]);
      await rowItem(c, "sub", S.rowSync);
      await confirm(c, titled(S.syncRowTitle("sub")), S.syncConfirm);
      await outcome(c, S.synced);
      expect(config(repo, "^submodule\\.sub\\.url$")).toBe(`submodule.sub.url ${subUrl}\n`);

      // Initialize: lib gets its settings and stays not checked out.
      await rowItem(c, "lib", S.rowInit);
      await confirm(c, titled(S.initTitle("lib")), S.initConfirm);
      await outcome(c, S.initialized("lib"));
      expect(config(repo, "^submodule\\.lib\\.")).toBe(`submodule.lib.active true\nsubmodule.lib.url ${libUrl}\n`);

      // Remove: the alert dialog has Cancel first. Git removes the index entry, the .gitmodules section, and the settings.
      await rowItem(c, "sub", S.rowRemove);
      await confirm(c, titled(S.removeTitle("sub")), S.removeConfirm);
      const shown = await until<string[]>(c, "the remove outcome", statusTexts, (v) => v.some((t) => t === S.removed("sub") || t === S.removeIncomplete), ACTION_WAIT_MS);
      const folder = join(repo, "sub");
      const stored = join(repo, ".git", "modules", "sub");
      console.log(
        `OBSERVATION ${TASK}: after Remove: status ${js(shown)}; group lines ${js(await c.evaluate<unknown>(LINES))}; folder sub ${existsSync(folder) ? `exists with ${js(readdirSync(folder))}` : "absent"}; stored repository .git/modules/sub ${existsSync(stored) ? "exists" : "absent"}; git status ${js(g(repo, ["status", "--porcelain=v2", "-z", "--untracked-files=all"]))}`,
      );
      expect(shown).toContain(S.removed("sub"));
      expect({
        index: g(repo, ["ls-files", "--stage", "--", "sub"]),
        modules: config(repo, "^submodule\\.sub\\.", ".gitmodules"),
        settings: config(repo, "^submodule\\.sub\\."),
        staged: g(repo, ["diff", "--cached", "--name-status"]),
      }).toEqual({ index: "", modules: "", settings: "", staged: "M\t.gitmodules\nD\tsub\n" });
    },
    CASE_MS,
  );
});
