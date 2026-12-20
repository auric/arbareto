// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 024 T070 smoke part: a bisect from start to result and Stop in the packaged app-folder copy (`ARBARETO_APP_DIR`, 012 research.md R7 T041). Spec US1 to US3, plan.md D6 to D8, D11. `Local: Windows`, `Local: package`.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input and never move the pointer.
// Each step reads the Git facts of the fixture: HEAD, `refs/bisect/`, and `rev-list --count` of the range (bisect.ts `readBisect`). Each expected text is a plan.md D11 text.
// Control mutation (tasks.md T070): `src/frontend/history/BisectBar.tsx` drops `aria-label={BAR_NAME}` from the bar region. The case must turn red.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { connectPage, freePort, keyEvents, MOD, type Cdp } from "./cdp";
import { appEnv, descendants, findInstalledApp, HISTORY_VIEW, PROBE_TIMEOUT_MS, processRecords, readAppFolder, SETTLED, startInstalledApp, WAIT_MS, waitExit, type OwnedProcess } from "./installed-app";
import { close, ControlType, find, invoke, MAX_CALL_MS, MAX_WAIT_MS, setValue, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts"]) printOrigin(helper, import.meta.dir);
for (const source of ["../../src/frontend/history/BisectBar.tsx", "../../src/frontend/history/CommitActions.tsx", "../../src/frontend/history/bisect-texts.ts"]) printOrigin(source, import.meta.dir);

const TASK = "T070";
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const caseTimeout = (steps: number) => steps * STEP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS;
const KEY_WAIT_MS = 10_000;
const ACTION_WAIT_MS = 30_000;
const WALK = 20;
// Git halves the range at each step. 16 commits and one Skip need at most 6 steps.
const MAX_STEPS = 8;

// ---- App texts (plan.md D11; src/frontend/history/bisect-texts.ts) ----

const OPEN_FOLDER = "Open folder… (Ctrl+O)";
const short = (oid: string) => oid.slice(0, 12);
const MENU_NAME = (oid: string) => `Actions for commit ${short(oid)}`;
const ITEM_START_BAD = "Start bisect: mark as bad…";
const ITEM_GOOD = "Mark as good";
const START_TITLE = "Start bisect?";
const START_BUTTON = "Start bisect";
const WAIT_GOOD = "Bisect: mark a good commit.";
const TESTING = (head: string, left: number) => `Bisect: test the current commit ${short(head)}. ${left === 1 ? "1 commit left" : `${left} commits left`}.`;
const RESULT = (oid: string, subject: string) => `First bad commit: ${short(oid)} ${subject}`;
const BUTTON = { good: "Good", bad: "Bad", skip: "Skip", stop: "Stop bisect…" } as const;
const STOP_TITLE = "Stop bisect?";
const STOP_BUTTON = "Stop bisect";
const STOPPED = "Bisect stopped.";

async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  for (const params of keyEvents(name, modifiers, { typed: true })) await c.send("Input.dispatchKeyEvent", params);
  console.log(`KEY ${TASK}: ${name} mods=${modifiers}`);
}

const js = (value: unknown) => JSON.stringify(value);
const open = (selector: string) => `[...document.querySelectorAll(${js(selector)})].filter((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))`;
const MENU = `${open("[role=menu]")}[0]`;
const menuItem = (label: string) => `[...((${MENU})?.querySelectorAll('[role=menuitem]') ?? [])].find((i) => i.querySelector('[data-slot=menu-label]')?.textContent === ${js(label)})`;
const popover = (title: string) => `${open("[data-slot=popover-content]")}.find((p) => p.textContent.includes(${js(title)}))`;
const dialogWith = (title: string) => `${open("[role=alertdialog],[role=dialog]")}.find((d) => d.textContent.includes(${js(title)}))`;
const buttonIn = (scope: string, text: string) => `[...((${scope})?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === ${js(text)})`;
const historyList = `document.querySelector('[data-history-list]')`;
const selectedRow = `(document.querySelector('[data-history-list] [role=option][aria-selected=true]')?.dataset.rowId ?? null)`;
const headRow = `(document.querySelector('[data-history-list] [role=option] .badge')?.closest('[role=option]')?.dataset.rowId ?? null)`;
// Plan.md D6: the bar is a region named "Bisect".
const BAR = `document.querySelector('section[aria-label="Bisect"]')`;
const BAR_TEXT = `((${BAR})?.querySelector('p[role=status]')?.textContent ?? null)`;
const BAR_IDLE = `!!(${BAR}) && !(${BAR}).hasAttribute('aria-busy')`;
const statusTexts = `[...(document.querySelector('[data-slot=status-region] footer')?.querySelectorAll('[role=status]') ?? [])].map((e) => e.textContent.trim())`;

const FACTS = `(() => {
  const text = (e) => (e?.textContent ?? '').trim().slice(0, 300);
  const a = document.activeElement;
  return { active: a === null ? null : (a.getAttribute('aria-label') ?? a.tagName + ' ' + text(a).slice(0, 60)), status: text(document.querySelector('[data-slot=status-region] footer')), bar: ${BAR_TEXT}, menus: [...document.querySelectorAll('[role=menu]')].map(text), selected: ${selectedRow}, views: [...document.querySelectorAll('[data-view]')].map((v) => v.dataset.view + (v.hidden ? ' hidden' : '')), body: (document.body?.innerText ?? '').slice(0, 600), location: location.href };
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

describe.skipIf(process.platform !== "win32")("T070 packaged bisect smoke", () => {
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

  // The installed package does not hold feature 024, so the cases run only on an app-folder copy.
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
          ? "ARBARETO_LIVE_INPUT is set; T070 sends CDP input only"
          : others.length > 0
            ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}`
            : null;
  if (reason !== null) console.log(`SKIP ${TASK} app: ${reason}`);

  const g = (repo: string, args: string[], env: Record<string, string> = {}) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, { env }).toString("utf8");
  const rev = (repo: string, name: string) => g(repo, ["rev-parse", "--verify", "--end-of-options", `${name}^{commit}`]).trim();
  const bisectRefs = (repo: string) => g(repo, ["for-each-ref", "--format=%(refname) %(objectname)", "refs/bisect/"]).split("\n").filter((l) => l !== "");
  // bisect.ts `readBisect`: the range count is `rev-list --count <bad> ^<good>...`. The bar shows the count less one.
  const left = (repo: string) => {
    const refs = bisectRefs(repo).map((l) => l.split(" ") as [string, string]);
    const bad = refs.find(([name]) => name === "refs/bisect/bad")![1];
    const good = refs.filter(([name]) => name.startsWith("refs/bisect/good-")).map(([, oid]) => `^${oid}`);
    return Number(g(repo, ["rev-list", "--count", bad, ...good]).trim()) - 1;
  };

  type World = { repo: string; c: string[] };
  let builds = 0;
  // One branch of 16 commits c1 to c16. The first bad commit is c11: it writes bug.txt.
  function build(name: string): World {
    const repo = join(fixtureDir(`${name}-${++builds}`), "repo");
    mkdirSync(repo, { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"]] as const) g(repo, ["config", key, value]);
    const c: string[] = [];
    for (let i = 1; i <= 16; i++) {
      writeFileSync(join(repo, "n.txt"), `${i}\n`);
      const files = ["n.txt"];
      if (i === 11) {
        writeFileSync(join(repo, "bug.txt"), "bad\n");
        files.push("bug.txt");
      }
      g(repo, ["add", "--", ...files]);
      const date = `2026-01-${String(i).padStart(2, "0")}T00:00:00+0000`;
      g(repo, ["commit", "-q", "--no-verify", "-m", `c${i}`], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      c.push(rev(repo, "HEAD"));
    }
    return { repo, c };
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
    // Renderer errors go to the log, so a blank page has its cause next to the failure.
    c.on("Runtime.exceptionThrown", (p) => console.log(`EXCEPTION ${TASK}: ${js(p).slice(0, 2000)}`));
    c.on("Runtime.consoleAPICalled", (p) => p.type === "error" && console.log(`CONSOLE_ERROR ${TASK}: ${js(p).slice(0, 2000)}`));
    await c.send("Runtime.enable");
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
    await until<boolean>(c, "the History rows", `document.querySelector('[data-view="history"]')?.hidden === false && ${headRow} === ${js(w.c.at(-1)!)}`, (v) => v, ACTION_WAIT_MS);
    return { app, c, w };
  }
  async function end(s: Session): Promise<void> {
    s.c.close();
    sockets.delete(s.c);
    s.app.stop();
    owned.delete(s.app);
    expect(await waitExit(s.app)).not.toBeNull();
  }

  // Shift+F10 on the row `oid` opens the commit menu. Down moves to `label`, and Enter selects it.
  async function menuItemByKey(s: Session, oid: string, label: string): Promise<void> {
    // A bisect step refreshes the list. The walk starts after the status read ends.
    await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
    await focusOn(s.c, historyList, "the History list");
    await press(s.c, "Home");
    for (let i = 0, at = await s.c.poll<string | null>(selectedRow, (v) => v !== null, KEY_WAIT_MS); i < WALK && at !== oid; i++) {
      await press(s.c, "ArrowDown");
      const before = at;
      at = await s.c.poll<string | null>(selectedRow, (v) => v !== before, KEY_WAIT_MS);
    }
    await until<string | null>(s.c, `the selected row ${short(oid)}`, selectedRow, (v) => v === oid);
    await press(s.c, "F10", MOD.Shift);
    await until<string | null>(s.c, "the commit menu", `(${MENU})?.getAttribute('aria-label') ?? null`, (v) => v === MENU_NAME(oid));
    for (let i = 0; i < 20 && !(await s.c.evaluate<boolean>(`document.activeElement === (${menuItem(label)})`)); i++) await press(s.c, "ArrowDown");
    await until<boolean>(s.c, `the focus on ${label}`, `document.activeElement === (${menuItem(label)})`, (v) => v);
    await press(s.c, "Enter");
  }
  // Each bar button acts by keyboard: the focus, then Enter.
  async function barButton(s: Session, text: string): Promise<void> {
    const button = buttonIn(BAR, text);
    await until<boolean>(s.c, `the available ${text} button`, `!!(${button}) && !(${button}).disabled && (${button}).getAttribute('aria-disabled') !== 'true'`, (v) => v, ACTION_WAIT_MS);
    await focusOn(s.c, button, `the ${text} button`);
    await press(s.c, "Enter");
  }

  test.skipIf(reason !== null)(
    "US1 to US3: start from the commit menu, mark good from the menu, then Skip, Good, and Bad on the bar by keyboard until the first bad commit; Stop bisect with its default choice returns to the start and removes every bisect ref",
    async () => {
      const w = build("bisect");
      const [c10, c11, c16] = [w.c[9]!, w.c[10]!, w.c[15]!];
      const s = await session("bisect", w);
      try {
        await menuItemByKey(s, c16, ITEM_START_BAD);
        const confirm = popover(START_TITLE);
        await until<boolean>(s.c, "the start confirmation", `!!(${confirm})`, (v) => v);
        await focusOn(s.c, buttonIn(confirm, START_BUTTON), "the Start bisect button");
        await press(s.c, "Enter");
        await until<string | null>(s.c, "the waiting-good bar", BAR_TEXT, (v) => v === WAIT_GOOD, ACTION_WAIT_MS);
        expect(bisectRefs(w.repo)).toEqual([`refs/bisect/bad ${c16}`]);

        await menuItemByKey(s, w.c[0]!, ITEM_GOOD);
        let skipped = false;
        let text = await until<string | null>(s.c, "the testing bar", `${BAR_IDLE} ? ${BAR_TEXT} : null`, (v) => v !== null && v !== WAIT_GOOD, ACTION_WAIT_MS);
        for (let step = 0; step < MAX_STEPS && text !== RESULT(c11, "c11"); step++) {
          const head = rev(w.repo, "HEAD");
          const expected = TESTING(head, left(w.repo));
          text = await until<string | null>(s.c, `the bar of step ${step}`, `${BAR_IDLE} ? ${BAR_TEXT} : null`, (v) => v === expected, ACTION_WAIT_MS);
          // One Skip, never on c10 or c11: a skip next to the first bad commit gives `only-skipped`.
          // A linear history: HEAD holds c11 exactly when their merge base is c11.
          const bad = g(w.repo, ["merge-base", c11, head]).trim() === c11;
          const mark: "skip" | "bad" | "good" = !skipped && head !== c10 && head !== c11 ? "skip" : bad ? "bad" : "good";
          skipped ||= mark === "skip";
          console.log(`STEP ${TASK}: ${step} head=${short(head)} mark=${mark}`);
          await barButton(s, BUTTON[mark]);
          const before = text;
          text = await until<string | null>(s.c, `the bar after ${mark}`, `${BAR_IDLE} ? ${BAR_TEXT} : null`, (v) => v !== null && v !== before, ACTION_WAIT_MS);
        }
        expect(skipped).toBe(true);
        expect(text).toBe(RESULT(c11, "c11"));
        expect(bisectRefs(w.repo).find((l) => l.startsWith("refs/bisect/bad "))).toBe(`refs/bisect/bad ${c11}`);

        await barButton(s, BUTTON.stop);
        const dialog = dialogWith(STOP_TITLE);
        await until<boolean>(s.c, "the Stop dialog with Cancel focused", `!!(${dialog}) && document.activeElement === (${buttonIn(dialog, "Cancel")})`, (v) => v);
        await focusOn(s.c, buttonIn(dialog, STOP_BUTTON), "the Stop bisect button");
        await press(s.c, "Enter");
        await until<boolean>(s.c, "the removed bar", `${BAR} === null`, (v) => v, ACTION_WAIT_MS);
        await until<string[]>(s.c, `the outcome ${STOPPED}`, statusTexts, (v) => v.includes(STOPPED), ACTION_WAIT_MS);
        expect(bisectRefs(w.repo)).toEqual([]);
        expect(g(w.repo, ["symbolic-ref", "HEAD"]).trim()).toBe("refs/heads/main");
        expect(rev(w.repo, "HEAD")).toBe(c16);
      } catch (error) {
        console.log(`GIT_FACTS ${TASK}: HEAD=${g(w.repo, ["rev-parse", "HEAD"]).trim()} refs=${js(bisectRefs(w.repo))} status=${js(g(w.repo, ["status", "--porcelain=v2", "--branch"]))}`);
        throw error;
      } finally {
        await end(s);
      }
    },
    caseTimeout(60),
  );
});
