// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 001 plan.md "Typed text in the WebView2 profile", in the packaged app-folder copy (`ARBARETO_APP_DIR`).
// WebView2 stores typed form text in `EBWebView\Default\Web Data`, table `autofill_edge_field_values`, also for a field with `autocomplete="off"`.
// The byte search covers more than the rows: SQLite can keep deleted text in free pages and in the journal.
// `Local: package`. The cases send CDP input and UI Automation patterns, and no OS input. The clone URL names a closed local port, so no case needs a network.
// Controls on a changed app build: general autofill on fails the first case; no `ClearBrowsingData` call fails the second case.
// `ARBARETO_TEST_OLD_APP_DIR` names a copied app folder of 0.1.8 or earlier. It writes the old profile.

import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { cpSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fixtureDir, fixtureGit, FIXTURE_ROOT, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { ACTION_WAIT_MS, appGate, END_MS, js, START_MS, STEP_MS, uia, until, useApps, type Session } from "./autofetch-app";
import { descendants, findInstalledApp, processRecords, readAppFolder, waitExit } from "./installed-app";
import { focusOn, openSettings, press, typeInto } from "./packaged-access";
import { appCopy } from "./stash-app";
import { closeWindow, ControlType, expand, findWindow, invoke, MAX_WAIT_MS } from "./uia";

for (const helper of ["./autofetch-app.ts", "./packaged-access.ts"]) printOrigin(helper, import.meta.dir);

const TASK = "001-typed-text";
const gate = appGate(TASK);
const OLD_DIR = process.env.ARBARETO_TEST_OLD_APP_DIR ?? "";
const old = () => {
  const found = findInstalledApp(() => readAppFolder({ ARBARETO_APP_DIR: OLD_DIR }));
  if (!("app" in found)) throw new Error("ARBARETO_TEST_OLD_APP_DIR: " + found.skip);
  return appCopy(found.app, undefined, OLD_DIR);
};
const oldReason = gate.reason ?? (OLD_DIR === "" ? "missing capability old app: set ARBARETO_TEST_OLD_APP_DIR to a copied app folder of 0.1.8" : null);
if (gate.reason === null && oldReason !== null) console.log("SKIP " + TASK + " old profile: " + oldReason + " (unverified)");

// WebView2 writes the stored text after the submit, so a run waits before it reads the files.
const STORE_MS = 10_000;
const POLL_MS = 200;
const CLONE = "document.querySelector('[data-slot=clone-panel]')";
const REMOTES = "document.querySelector('[data-slot=remotes-page]')";
const FORM = "document.querySelector('[data-slot=remote-form]')";
const formField = (label: string) => "([...(" + FORM + "?.querySelectorAll('label') ?? [])].find((l) => l.firstChild?.textContent === " + js(label) + ")?.querySelector('input') ?? null)";
const PROXY = "document.querySelector('[data-key=\"http.proxy\"] input')";
const FILTER = "document.querySelector('input[aria-label=\"Filter commit messages\"]')";
const NEEDLES = { filter: "needle-filter", clone: "needle-clone", remote: "needle-remote", proxy: "needle-proxy" };
const NONE = { filter: [], clone: [], remote: [], proxy: [] };

// Windows can hold a file for a short time after the exit of its last process.
async function readEnded(path: string): Promise<Buffer> {
  for (const end = performance.now() + ACTION_WAIT_MS; ; await Bun.sleep(POLL_MS)) {
    try {
      return readFileSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EBUSY" || performance.now() >= end) throw error;
    }
  }
}
// For each field, the profile files that hold its needle in UTF-8 or UTF-16. Read them after the end of the app.
async function allHolders(root: string): Promise<Record<keyof typeof NEEDLES, string[]>> {
  const found: Record<keyof typeof NEEDLES, string[]> = { filter: [], clone: [], remote: [], proxy: [] };
  for (const e of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const path = join(e.parentPath, e.name);
    const bytes = await readEnded(path);
    for (const field of Object.keys(NEEDLES) as (keyof typeof NEEDLES)[]) {
      if (bytes.includes(NEEDLES[field]) || bytes.includes(Buffer.from(NEEDLES[field], "utf16le"))) found[field].push(path.slice(root.length + 1));
    }
  }
  return found;
}
// The row count of each autofill table that has rows. Read it after the end of the app.
function autofillRows(root: string): Record<string, number> {
  const db = new Database(join(root, "webview2", "EBWebView", "Default", "Web Data"), { readonly: true });
  try {
    const tables = db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB 'autofill*'").all();
    return Object.fromEntries(tables.map(({ name }) => [name, db.query<{ n: number }, []>(`SELECT count(*) AS n FROM "${name}"`).get()!.n]).filter(([, n]) => n !== 0));
  } finally {
    db.close();
  }
}
const profileOf = (s: Session) => s.env.set.ARBARETO_PROFILE_ROOT;

function repository(label: string): string {
  const repo = fixtureDir(label);
  fixtureGit(GIT!, repo, ["init", "-q", "-b", "main"]);
  fixtureGit(GIT!, repo, ["commit", "-q", "--allow-empty", "-m", "one"]);
  return repo;
}

// Types one needle in each field and submits it. 0.1.8 has no HTTP proxy field.
async function typeNeedles(s: Session, label: string, proxy: boolean): Promise<void> {
  await focusOn(s.c, FILTER, "the History filter");
  await typeInto(s.c, FILTER, NEEDLES.filter);
  await press(s.c, "Enter");

  await uia(s.app.pid, "Repository", ControlType.MenuItem, expand);
  await uia(s.app.pid, "Clone…", ControlType.MenuItem, invoke);
  await focusOn(s.c, CLONE + "?.querySelector('input[name=url]')", "the Remote URL field");
  await typeInto(s.c, CLONE + ".querySelector('input[name=destination]')", join(FIXTURE_ROOT, label + "-clone"));
  await typeInto(s.c, CLONE + ".querySelector('input[name=url]')", "http://user:" + NEEDLES.clone + "@127.0.0.1:1/r.git");
  await press(s.c, "Enter");
  await until<boolean>(s.c, "the failed clone", "!!" + CLONE + "?.querySelector('[role=alert]')", (v) => v, ACTION_WAIT_MS);
  await s.c.evaluate(CLONE + ".querySelector('button[aria-label=\"Close clone panel\"]').click(); true");
  await until<boolean>(s.c, "the closed clone panel", CLONE + " === null", (v) => v);

  await openSettings(s, "Remotes", "[...(" + REMOTES + "?.querySelectorAll('[role=toolbar] button') ?? [])].find((b) => b.textContent.trim() === 'Add remote' && b.getAttribute('aria-disabled') !== 'true')");
  await s.c.evaluate("[..." + REMOTES + ".querySelectorAll('[role=toolbar] button')].find((b) => b.textContent.trim() === 'Add remote').click(); true");
  await focusOn(s.c, formField("Name"), "the Name field");
  await typeInto(s.c, formField("Name"), "third");
  await typeInto(s.c, formField("URL"), "http://user:" + NEEDLES.remote + "@127.0.0.1:1/r.git");
  await press(s.c, "Enter");
  await until<boolean>(s.c, "the refused Add", "!!" + FORM + "?.querySelector('[role=alert]')", (v) => v, ACTION_WAIT_MS);
  await press(s.c, "Escape");
  await until<boolean>(s.c, "the closed form", FORM + " === null", (v) => v);

  if (proxy) {
    await openSettings(s, "Advanced", PROXY);
    await typeInto(s.c, PROXY, "http://user:" + NEEDLES.proxy + "@127.0.0.1:1");
    await until<string>(s.c, "the typed proxy", PROXY + ".value", (v) => v.includes(NEEDLES.proxy));
    await press(s.c, "Enter");
    // WebView2 can also store the text of a field that leaves the page.
    await openSettings(s, "SSH", "document.querySelector('[data-key=\"http.proxy\"]') === null && document.querySelector('[role=tabpanel]')");
  }
  await Bun.sleep(STORE_MS);
}

const apps = useApps(TASK);

// Closes the window as a user does, and waits until no process of the app runs. Then no process holds or writes a profile file.
async function closeApp(s: Session): Promise<void> {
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

describe("feature 001 typed text and the WebView2 profile", () => {
  useFixtureRoot();

  (gate.reason === null ? test : test.skip)(
    "the text of the History filter, the Clone URL, a new remote URL, and the HTTP proxy reaches no profile file",
    async () => {
      const s = await apps.start(gate.installed!, "typed", repository("typed"));
      await typeNeedles(s, "typed", true);
      await closeApp(s);
      console.log("OBSERVATION " + TASK + " autofill rows: " + js(autofillRows(profileOf(s))));
      expect(await allHolders(profileOf(s))).toEqual(NONE);
    },
    START_MS + 45 * STEP_MS + 4 * ACTION_WAIT_MS + STORE_MS + END_MS,
  );

  (oldReason === null ? test : test.skip)(
    "the first start on a 0.1.8 profile removes the stored text and keeps the local storage",
    async () => {
      const repo = repository("old");
      const before = await apps.start(old(), "old", repo);
      await before.c.evaluate("localStorage.setItem('typed-text-probe', 'kept'); true");
      await typeNeedles(before, "old", false);
      await closeApp(before);
      const stored = await allHolders(profileOf(before));
      console.log("OBSERVATION " + TASK + " old profile: " + js(stored) + " rows " + js(autofillRows(profileOf(before))));
      expect(Object.values(stored).flat().map((f) => basename(f))).toContain("Web Data");

      const s = await apps.start(gate.installed!, "new", repo, { prepare: (env) => cpSync(join(profileOf(before), "webview2"), join(env.set.ARBARETO_PROFILE_ROOT, "webview2"), { recursive: true }) });
      const from = performance.now();
      const webData = join(profileOf(s), "webview2", "EBWebView", "Default", "Web Data");
      while (readFileSync(webData).includes("needle-") && performance.now() - from < ACTION_WAIT_MS) await Bun.sleep(POLL_MS);
      console.log("OBSERVATION " + TASK + " Web Data without the text: " + Math.round(performance.now() - from) + " ms after the open repository");
      expect(await s.c.evaluate<string | null>("localStorage.getItem('typed-text-probe')")).toBe("kept");
      await closeApp(s);
      console.log("OBSERVATION " + TASK + " autofill rows after the clear: " + js(autofillRows(profileOf(s))));
      // WebView2 locks some profile files, so the search of all files comes after the end of the app.
      expect(await allHolders(profileOf(s))).toEqual(NONE);
    },
    2 * (START_MS + END_MS) + 45 * STEP_MS + 8 * ACTION_WAIT_MS + STORE_MS,
  );
});
