// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 026 T035 smoke part: Find in files on a commit in the packaged app-folder copy (`ARBARETO_APP_DIR`, 012 research.md R7 T041). Spec US1, US3, plan.md D5, D7, D7a. `Local: Windows`, `Local: package`.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the pointer.
// The expected matches are the records of `git grep` with the plan.md D1 argument set. Each expected text is a plan.md D7 text.
// Control mutation: `src/frontend/state/file-search.ts` `step` swaps `at + 1` and `at - 1`. The F3 case must turn red.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { connectPage, freePort, keyEvents, MOD, type Cdp, type KeyEvent } from "./cdp";
import { appEnv, descendants, findInstalledApp, HISTORY_VIEW, PROBE_TIMEOUT_MS, processRecords, readAppFolder, startInstalledApp, WAIT_MS, waitExit, type OwnedProcess } from "./installed-app";
import { close, ControlType, find, invoke, MAX_CALL_MS, MAX_WAIT_MS, setValue, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts"]) printOrigin(helper, import.meta.dir);
for (const source of ["../../src/frontend/history/SearchView.tsx", "../../src/frontend/state/file-search.ts", "../../src/frontend/views/HistoryView.tsx"]) printOrigin(source, import.meta.dir);

const TASK = "T035";
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const caseTimeout = (steps: number) => steps * STEP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS;
const KEY_WAIT_MS = 10_000;
const ACTION_WAIT_MS = 30_000;
const NEEDLE = "needle";

// ---- App texts (plan.md D7; src/frontend/history/SearchView.tsx `T`) ----

const OPEN_FOLDER = "Open folder… (Ctrl+O)";
const short = (oid: string) => oid.slice(0, 12);
const HEADING = (oid: string) => `Find in files: ${short(oid)}`;
const FIELD = "Text to find";
const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const SUMMARY = (matches: number, files: number, oid: string) => `${counted(matches, "match", "matches")} in ${counted(files, "file", "files")} in commit ${short(oid)}. Binary files are not searched.`;

// ---- CDP keys ----

// `cdp.ts` has no D or End key. winuser.h VK_D is 0x44 and VK_END is 0x23.
const LOCAL_KEYS: Record<string, { key: string; code: string; vk: number }> = { d: { key: "d", code: "KeyD", vk: 0x44 }, End: { key: "End", code: "End", vk: 0x23 } };
function eventsOf(name: string, modifiers: number): KeyEvent[] {
  const k = LOCAL_KEYS[name];
  if (k === undefined) return keyEvents(name, modifiers, { typed: true });
  if (modifiers !== 0) throw new Error(`no modifiers for the local key ${name}`);
  return (["rawKeyDown", "keyUp"] as const).map((type) => ({ type, key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, modifiers: 0 }));
}
async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  for (const params of eventsOf(name, modifiers)) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: ${name} mods=${modifiers}`);
}

const js = (value: unknown) => JSON.stringify(value);
const historyList = `document.querySelector('[data-history-list]')`;
const selectedRow = `(document.querySelector('[data-history-list] [role=option][aria-selected=true]')?.dataset.rowId ?? null)`;
const headRow = `(document.querySelector('[data-history-list] [role=option] .badge')?.closest('[role=option]')?.dataset.rowId ?? null)`;
const VIEW = `document.querySelector('[data-slot=search-view]')`;
const SHOWN = `(!!(${VIEW}) && !(${VIEW}).closest('[hidden]'))`;
const HEADING_TEXT = `((${VIEW})?.querySelector('h2')?.textContent ?? null)`;
const field = `(${VIEW})?.querySelector(${js(`input[aria-label="${FIELD}"]`)})`;
const STATUS = `[...((${VIEW})?.querySelectorAll('[role=status] p') ?? [])].map((p) => p.textContent)`;
const TREE = `document.querySelector('[data-slot=file-search-results]')`;
const MATCH_ROWS = `[...((${TREE})?.querySelectorAll('[role=treeitem][aria-level="2"]') ?? [])].map((e) => e.getAttribute('aria-label'))`;
const GROUP_ROWS = `[...((${TREE})?.querySelectorAll('[role=treeitem][aria-level="1"]') ?? [])].map((e) => e.getAttribute('aria-label'))`;
const SELECTED = `((${TREE})?.querySelector('[role=treeitem][aria-selected=true]')?.getAttribute('aria-label') ?? null)`;
const IN_TREE = `!!document.activeElement?.closest('[data-slot=file-search-results]')`;

const FACTS = `(() => {
  const text = (e) => (e?.textContent ?? '').trim().slice(0, 300);
  const a = document.activeElement;
  return { active: a === null ? null : (a.getAttribute('aria-label') ?? a.tagName + ' ' + text(a).slice(0, 60)), status: text(document.querySelector('[data-slot=status-region] footer')), search: ${STATUS}, selected: ${SELECTED}, blame: !!document.querySelector('[data-slot=blame-view]'), field: (${field})?.value ?? null, view: ((${VIEW})?.innerText ?? '').slice(0, 400) };
})()`;
async function until<T>(c: Cdp, what: string, expression: string, done: (value: T) => boolean, ms = KEY_WAIT_MS): Promise<T> {
  const value = await c.poll<T>(expression, done, ms);
  if (!done(value)) throw new Error(`${what} did not happen within ${ms} ms: ${js(value)} ${js(await c.evaluate<unknown>(FACTS).catch((e) => String(e)))}`);
  return value;
}
async function focusOn(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} shows`, `!!(${expression})`, (v) => v, ACTION_WAIT_MS);
  await c.evaluate(`(${expression}).focus(); true`);
  await until<boolean>(c, `${what} has focus`, `document.activeElement === (${expression})`, (v) => v);
}

describe.skipIf(process.platform !== "win32")("T035 packaged Find in files smoke", () => {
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

  // The installed package does not hold feature 026, so the cases run only on an app-folder copy.
  const appDir = process.env.ARBARETO_APP_DIR ? null : "missing capability app-folder: set ARBARETO_APP_DIR to the copied app folder (012 research.md R7 T041)";
  const discovery = appDir === null ? findInstalledApp(readAppFolder) : { skip: appDir };
  const installed = "app" in discovery ? discovery.app : null;
  if (installed !== null) console.log(`APP ${TASK}: exe=${installed.exe} sha256=${installed.sha256}`);
  const others = installed === null ? [] : processRecords().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
  const reason =
    installed === null
      ? (discovery as { skip: string }).skip
      : GIT === null
        ? "Git executable absent"
        : process.env.ARBARETO_LIVE_INPUT !== undefined
          ? "ARBARETO_LIVE_INPUT is set; T035 sends CDP input only"
          : others.length > 0
            ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}`
            : null;
  if (reason !== null) console.log(`SKIP ${TASK} app: ${reason}`);

  const g = (repo: string, args: string[], env: Record<string, string> = {}) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, { env }).toString("utf8");
  const rev = (repo: string, name: string) => g(repo, ["rev-parse", "--verify", "--end-of-options", `${name}^{commit}`]).trim();
  // Plan.md D1 and D2: each record is `<oid>:<path> NUL <line> NUL <column> NUL <text> LF`. The fixture has no LF in a path.
  type Match = { path: string; label: string };
  const grep = (repo: string, oid: string): Match[] =>
    g(repo, ["--literal-pathspecs", "grep", "--no-color", "--no-recurse-submodules", "--no-textconv", "--full-name", "-I", "-n", "--column", "-z", "-i", "-F", "-e", NEEDLE, oid, "--"])
      .split("\n")
      .filter((l) => l !== "")
      .map((record) => {
        const [name, line, column, text] = record.split("\0") as [string, string, string, string];
        if (!name.startsWith(`${oid}:`)) throw new Error(`a record outside the commit: ${js(record)}`);
        return { path: name.slice(oid.length + 1), label: `${line}:${column} ${text}` };
      });

  type World = { repo: string; c1: string };
  let builds = 0;
  // p0 adds a.txt, d.txt, and z.txt. c1 adds one needle line to a.txt and one to z.txt. d.txt holds no needle.
  function build(name: string): World {
    const repo = join(fixtureDir(`${name}-${++builds}`), "repo");
    mkdirSync(repo, { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"]] as const) g(repo, ["config", key, value]);
    let day = 0;
    const commit = (files: Record<string, string>, message: string) => {
      for (const [path, text] of Object.entries(files)) writeFileSync(join(repo, path), text);
      g(repo, ["add", "--", ...Object.keys(files)]);
      const date = `2026-01-0${++day}T00:00:00+0000`;
      g(repo, ["commit", "-q", "--no-verify", "-m", message], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      return rev(repo, "HEAD");
    };
    commit({ "a.txt": "one\nneedle a\nthree\n", "d.txt": "nothing\n", "z.txt": "x\ny\n" }, "p0");
    return { repo, c1: commit({ "a.txt": "one\nneedle a\nthree\nNEEDLE b\n", "z.txt": "x\ny\nzz needle\n" }, "c1") };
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

  type Session = { app: OwnedProcess; c: Cdp; w: World };
  let starts = 0;
  async function session(label: string, w: World): Promise<Session> {
    if (!isAbsolute(w.repo) || relative(FIXTURE_ROOT, w.repo).startsWith("..")) throw new Error(`the repository is outside the fixture root: ${js(w.repo)}`);
    const top = g(w.repo, ["rev-parse", "--show-toplevel"]).trim();
    const env = appEnv(fixtureDir(`${label}-${++starts}-app`), false);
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
    await uia(app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, w.repo));
    await uia(app.pid, "Select Folder", ControlType.Button, invoke);
    try {
      await until<string | null>(c, "the open repository", `document.querySelector('button[aria-keyshortcuts="Control+R"]')?.getAttribute('aria-label') ?? null`, (v) => v === `${basename(top)}, ${top}`, ACTION_WAIT_MS);
    } catch (error) {
      for (const r of descendants(app.pid)) console.log(`CHILD ${TASK}: ${r.pid} ${r.name} ${js(r.commandLine?.slice(0, 400) ?? null)}`);
      throw error;
    }
    if (await c.evaluate<boolean>(`document.querySelector('[data-view="history"]')?.hidden !== false`)) await uia(app.pid, HISTORY_VIEW, ControlType.Button, invoke);
    await until<boolean>(c, "the History rows", `document.querySelector('[data-view="history"]')?.hidden === false && ${headRow} === ${js(w.c1)}`, (v) => v, ACTION_WAIT_MS);
    return { app, c, w };
  }
  async function end(s: Session): Promise<void> {
    s.c.close();
    sockets.delete(s.c);
    s.app.stop();
    owned.delete(s.app);
    expect(await waitExit(s.app)).not.toBeNull();
  }

  // Ctrl+Shift+F on the selected c1 row, then a search for NEEDLE. The summary and the rows equal the `git grep` records.
  async function searchC1(s: Session): Promise<Match[]> {
    await focusOn(s.c, historyList, "the History list");
    // The Working directory and Index rows come before the commit rows.
    await press(s.c, "Home");
    for (let i = 0; i < 4 && (await s.c.evaluate<string | null>(selectedRow)) !== s.w.c1; i++) await press(s.c, "ArrowDown");
    await until<string | null>(s.c, "the selected c1", selectedRow, (v) => v === s.w.c1);
    await press(s.c, "f", MOD.Ctrl | MOD.Shift);
    await until<string | null>(s.c, "the search view heading", `${SHOWN} ? ${HEADING_TEXT} : null`, (v) => v === HEADING(s.w.c1), ACTION_WAIT_MS);
    // SearchView.tsx: the view focuses its text field when it opens.
    await until<boolean>(s.c, "the focus in the text field", `document.activeElement === (${field})`, (v) => v);
    await s.c.send("Input.insertText", { text: NEEDLE });
    // Plan.md D8 board 1: the controls wait while the probe runs, and `search` ignores Enter until it ends. The Search button then becomes available.
    await until<boolean>(s.c, "the available Search button", `(() => { const b = (${VIEW})?.querySelector('button[aria-keyshortcuts="Enter"]'); return !!b && !b.disabled && b.getAttribute('aria-disabled') !== 'true'; })()`, (v) => v, ACTION_WAIT_MS);
    await press(s.c, "Enter");
    const matches = grep(s.w.repo, s.w.c1);
    const files = [...new Set(matches.map((m) => m.path))];
    expect(files).toEqual(["a.txt", "z.txt"]);
    await until<string[]>(s.c, "the search summary", STATUS, (v) => js(v) === js([SUMMARY(matches.length, files.length, s.w.c1)]), ACTION_WAIT_MS);
    expect(await s.c.evaluate<string[]>(GROUP_ROWS)).toEqual(files.map((f) => `${f} (${matches.filter((m) => m.path === f).length})`));
    expect(await s.c.evaluate<string[]>(MATCH_ROWS)).toEqual(matches.map((m) => m.label));
    return matches;
  }
  // The results list by keyboard: the first group row has the Tab stop, and Down selects the first match.
  async function firstMatch(s: Session, matches: Match[]): Promise<void> {
    await focusOn(s.c, `(${TREE})?.querySelector('[role=treeitem][tabindex="0"]')`, "the results list");
    await press(s.c, "ArrowDown");
    await until<string | null>(s.c, "the first selected match", SELECTED, (v) => v === matches[0]!.label);
  }

  test.skipIf(reason !== null)(
    "US1, D7a: Ctrl+Shift+F opens the search for the selected commit; Enter searches; the rows equal git grep; Down selects a match; F3 and Shift+F3 step in the results list and in the text field; Ctrl+Shift+F in the results returns to the field",
    async () => {
      const w = build("search");
      const s = await session("search", w);
      try {
        const matches = await searchC1(s);
        expect(matches.length).toBe(3);
        await firstMatch(s, matches);
        await press(s.c, "F3");
        await until<string | null>(s.c, "F3 in the results list", SELECTED, (v) => v === matches[1]!.label);
        expect(await s.c.evaluate<boolean>(IN_TREE)).toBe(true);
        await press(s.c, "F3");
        await until<string | null>(s.c, "F3 to the next file", SELECTED, (v) => v === matches[2]!.label);
        await press(s.c, "F3", MOD.Shift);
        await until<string | null>(s.c, "Shift+F3 in the results list", SELECTED, (v) => v === matches[1]!.label);
        // Plan.md D7a: in the results list, Ctrl+Shift+F moves the focus to the text field. F3 there steps the matches too.
        await press(s.c, "f", MOD.Ctrl | MOD.Shift);
        await until<boolean>(s.c, "the focus in the text field", `document.activeElement === (${field})`, (v) => v);
        await press(s.c, "F3");
        await until<string | null>(s.c, "F3 in the text field", SELECTED, (v) => v === matches[2]!.label);
        await press(s.c, "F3", MOD.Shift);
        await until<string | null>(s.c, "Shift+F3 in the text field", SELECTED, (v) => v === matches[1]!.label);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );

  test.skipIf(reason !== null)(
    "FR-021, FR-022, D5: B on a commit match opens Blame and Back returns with the match selected; D selects the file in Changed files",
    async () => {
      const w = build("targets");
      const s = await session("targets", w);
      try {
        const matches = await searchC1(s);
        await firstMatch(s, matches);
        const zMatch = matches.find((m) => m.path === "z.txt")!.label;
        await press(s.c, "End");
        await until<string | null>(s.c, "the z.txt match", SELECTED, (v) => v === zMatch);
        await press(s.c, "b");
        await until<boolean>(s.c, "the blame view", `!!document.querySelector('[data-slot=blame-view]')`, (v) => v, ACTION_WAIT_MS);
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the search view after Back", SHOWN, (v) => v, ACTION_WAIT_MS);
        expect(await s.c.evaluate<string | null>(SELECTED)).toBe(zMatch);
        await focusOn(s.c, `(${TREE})?.querySelector('[role=treeitem][tabindex="0"]')`, "the results list");
        await press(s.c, "d");
        // CommitChanges.tsx `rowName`: "<name>, <status word>". The commit selection shows a.txt first, so z.txt proves the D target.
        await until<string | null>(s.c, "the z.txt row in Changed files", `document.querySelector('[data-section=changedFiles] [role=treeitem][aria-selected=true]')?.getAttribute('aria-label') ?? null`, (v) => v === "z.txt, modified", ACTION_WAIT_MS);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30),
  );
});
