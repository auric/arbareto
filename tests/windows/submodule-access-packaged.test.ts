// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T040 in the packaged app-folder copy (`ARBARETO_APP_DIR`), the parts that submodule-manage-packaged.test.ts does not hold:
// names, visible focus, and contrast of the Add panel and the Remove dialog (all schemes, both densities);
// the full IME rule for the URL and Path fields (constitution VI); Remove leftovers with the Recycle Bin.
// `Local: package`. The cases send CDP input and UI Automation patterns, and no OS input.
// The leftovers case fills the Recycle Bin of the session, so it runs only in Windows Sandbox (`ARBARETO_TEST_SANDBOX=1`).
// Controls on a changed app build: RevertConfirm.tsx `initialFocus` on the confirm button (the access case); docked-panel.tsx runs `primary` without `scopedAction` (the Ctrl+Enter case).
// The Escape case holds the correct rule: docked-panel.tsx must not close the panel on Escape during a composition.

import { describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, readdirSync, writeFileSync } from "node:fs";
import { join, parse } from "node:path";
import { fixtureDir, fixtureGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { ACTION_WAIT_MS, appGate, END_MS, js, START_MS, STEP_MS, until, useApps, type Session } from "./autofetch-app";
import { MOD, showReferences } from "./cdp";
import { chooseItem, contrast, DENSITIES, density, duringComposition, emulate, focusOn, focusShows, keyboardWalk, press, SCHEMES, settle, typeInto, unnamed } from "./packaged-access";

for (const helper of ["./autofetch-app.ts", "./packaged-access.ts", "../../src/frontend/submodules/AddSubmodulePanel.tsx", "../../src/frontend/components/docked-panel.tsx", "../../src/frontend/submodules/texts.ts"]) printOrigin(helper, import.meta.dir);

const TASK = "025-T040";
const gate = appGate(TASK);
const kase = gate.reason === null ? test : test.skip;
const sandboxReason = gate.reason ?? (process.env.ARBARETO_TEST_SANDBOX === "1" ? null : "missing capability sandbox: the case fills the Recycle Bin (set ARBARETO_TEST_SANDBOX=1 in Windows Sandbox)");
if (gate.reason === null && sandboxReason !== null) console.log("SKIP " + TASK + " leftovers: " + sandboxReason + " (unverified)");

// ---- Page expressions (src/frontend/submodules/) ----

const GROUP = "[...document.querySelectorAll('[data-slot=submodules-group]')].find((e) => e.checkVisibility())";
const ADD = "(" + GROUP + ")?.querySelector('[data-submodules-add]')";
const ROW = "(" + GROUP + ")?.querySelector('[data-path=\"lib\"]')";
const PANEL = "[...document.querySelectorAll('section')].find((e) => document.getElementById(e.getAttribute('aria-labelledby') ?? '')?.textContent.trim() === 'Add submodule')";
const field = (label: string) => "([...((" + PANEL + ")?.querySelectorAll('label') ?? [])].find((l) => l.textContent === " + js(label) + ")?.control ?? null)";
const REASON = "(" + PANEL + ")?.querySelector('[data-slot=panel-foot] > span')";
const DIALOG = "[...document.querySelectorAll('[role=alertdialog],[role=dialog]')].find((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))";
const TITLE = "document.getElementById((" + DIALOG + ")?.getAttribute('aria-labelledby') ?? '')";
const button = (scope: string, text: string) => "[...((" + scope + ")?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === " + js(text) + ")";
const LINES = "[...((" + GROUP + ")?.querySelectorAll('[data-slot=manage-line],[data-slot=manage-refusal]') ?? [])].map((e) => e.textContent)";

const g = (repo: string, args: string[]) => fixtureGit(GIT!, repo, args).trim();
const FILE = ["-c", "protocol.file.allow=always"];
// Git 2.38.1 (CVE-2022-39253): a submodule clone of a local path needs `protocol.file.allow` with the value `always`.
const START = { prepare: (env: { set: { GIT_CONFIG_GLOBAL: string } }) => appendFileSync(env.set.GIT_CONFIG_GLOBAL, '[protocol "file"]\n\tallow = always\n') };
// `repo` holds the submodule lib. `url` is a local repository for a new submodule.
function build(name: string): { repo: string; url: string } {
  const root = fixtureDir(name);
  const make = (dir: string) => {
    const path = join(root, dir);
    g(root, ["init", "-q", "-b", "main", path]);
    writeFileSync(join(path, "s.txt"), dir + "\n");
    g(path, ["add", "--", "s.txt"]);
    g(path, ["commit", "-q", "--no-verify", "-m", dir]);
    return path;
  };
  const url = make("source").replaceAll("\\", "/");
  const repo = make("repo");
  g(repo, [...FILE, "submodule", "--quiet", "add", "--", url, "lib"]);
  g(repo, ["commit", "-q", "--no-verify", "-m", "add lib"]);
  return { repo, url };
}
const indexed = (repo: string, path: string) => g(repo, ["ls-files", "--stage", "--", path]).startsWith("160000 ");

describe("025 T040 submodule management, access", () => {
  const apps = useApps(TASK);
  useFixtureRoot();

  async function start(label: string, repo: string): Promise<Session> {
    const s = await apps.start(gate.installed!, label, repo, START);
    await showReferences(s.c, ACTION_WAIT_MS);
    await until<boolean>(s.c, "the lib row", "!!(" + ROW + ")", (v) => v, ACTION_WAIT_MS);
    return s;
  }
  async function openPanel(s: Session): Promise<void> {
    await until<boolean>(s.c, "Add submodule available", "!!(" + ADD + ") && (" + ADD + ").getAttribute('aria-disabled') !== 'true'", (v) => v, ACTION_WAIT_MS);
    await focusOn(s.c, ADD, "Add submodule");
    await press(s.c, "Enter");
    await until<boolean>(s.c, "the panel with the URL field focused", field("URL") + " !== null && document.activeElement === " + field("URL"), (v) => v, ACTION_WAIT_MS);
  }
  const closedPanel = (s: Session) => until<boolean>(s.c, "the closed panel with the focus on Add submodule", "!(" + PANEL + ") && document.activeElement === (" + ADD + ")", (v) => v);
  const cancelFocused = (s: Session, title: string) => until<boolean>(s.c, "the dialog " + title + " with Cancel focused", TITLE + "?.textContent.trim() === " + js(title) + " && document.activeElement === (" + button(DIALOG, "Cancel") + ")", (v) => v, ACTION_WAIT_MS);

  kase(
    "names, visible focus, and 4.5:1 texts of the Add panel with each missing-field reason and of the Remove dialog in dark, light, and forced colors and in both densities; Cancel has the focus first; Escape changes nothing and returns the focus",
    async () => {
      const w = build("access");
      const s = await start("access", w.repo);
      const before = { status: g(w.repo, ["status", "--porcelain"]), index: g(w.repo, ["ls-files", "--stage"]) };
      for (const d of DENSITIES) {
        await density(s, d);
        await openPanel(s);
        for (const [text, url] of [["Enter a URL.", ""], ["Enter a path.", w.url]] as const) {
          if (url !== "") await typeInto(s.c, field("URL"), url);
          await until<string | null>(s.c, "the reason " + text, "(" + REASON + ")?.textContent ?? null", (v) => v === text);
          for (const scheme of SCHEMES) {
            await emulate(s.c, scheme);
            expect({ d, scheme, unnamed: await unnamed(s.c, PANEL) }).toEqual({ d, scheme, unnamed: [] });
            await contrast(TASK, s.c, scheme, [[d + " reason " + text, REASON], [d + " URL label", "[...(" + PANEL + ").querySelectorAll('label')].find((l) => l.textContent === 'URL')"]]);
            await keyboardWalk(s.c, field("URL"), button(PANEL, "Cancel"), d + " Add panel " + scheme);
          }
        }
        await focusOn(s.c, field("Path"), "the Path field");
        await press(s.c, "Escape");
        await closedPanel(s);

        await focusOn(s.c, ROW, "the lib row");
        await press(s.c, "F10", MOD.Shift);
        await chooseItem(s.c, "Actions for lib", "Remove submodule…");
        await cancelFocused(s, "Remove submodule lib?");
        expect(await focusShows(s.c)).toBe(true);
        for (const scheme of SCHEMES) {
          await emulate(s.c, scheme);
          expect({ d, scheme, unnamed: await unnamed(s.c, DIALOG) }).toEqual({ d, scheme, unnamed: [] });
          await contrast(TASK, s.c, scheme, [[d + " Remove title", TITLE], [d + " Remove change", "(" + DIALOG + ").querySelector('[data-slot=remove-changes] li')"], [d + " Remove button", button(DIALOG, "Remove submodule")]]);
          await keyboardWalk(s.c, button(DIALOG, "Cancel"), button(DIALOG, "Remove submodule"), d + " Remove dialog " + scheme);
        }
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the closed dialog with the focus on the lib row", "!(" + DIALOG + ") && document.activeElement === (" + ROW + ")", (v) => v);
      }
      expect({ status: g(w.repo, ["status", "--porcelain"]), index: g(w.repo, ["ls-files", "--stage"]) }).toEqual(before);
      await apps.end(s);
    },
    START_MS + 160 * STEP_MS + END_MS,
  );

  kase(
    "constitution VI: Ctrl+Enter during a composition in URL and in Path adds nothing; the committed texts then add the submodule",
    async () => {
      const w = build("ime");
      const s = await start("ime", w.repo);
      await openPanel(s);
      // Both fields hold a value, so only the composition stops the primary action.
      await typeInto(s.c, field("Path"), "new");
      const calls = () => s.ipc.calls().filter((x) => /^(review|run)_workbench$/.test(x.command)).length;
      const before = calls();
      for (const [label, text] of [["URL", w.url], ["Path", "新しい"]] as const) {
        await duringComposition(TASK, s.c, "the " + label + " field", field(label), text, "Enter", MOD.Ctrl, "(" + REASON + ") == null");
        expect({ label, calls: calls(), open: await s.c.evaluate<string | null>(field(label) + "?.value ?? null"), url: indexed(w.repo, "new") }).toEqual({ label, calls: before, open: text, url: false });
        await s.c.send("Input.insertText", { text });
      }
      await press(s.c, "Enter", MOD.Ctrl);
      await until<boolean>(s.c, "the closed panel after the add", "!(" + PANEL + ")", (v) => v, 2 * ACTION_WAIT_MS);
      expect(g(w.repo, ["config", "--file", ".gitmodules", "--get-regexp", "^submodule\\..*\\.path$"]).split("\n").map((l) => l.split(" ").at(-1))).toEqual(["lib", "新しい"]);
      await apps.end(s);
    },
    START_MS + 40 * STEP_MS + END_MS,
  );

  kase(
    "constitution VI: Escape during a composition in URL and in Path keeps the Add panel open with its text",
    async () => {
      const w = build("ime-escape");
      const s = await start("ime-escape", w.repo);
      const kept: Record<string, string | null> = {};
      for (const label of ["URL", "Path"]) {
        if (!(await s.c.evaluate<boolean>("!!(" + PANEL + ")"))) await openPanel(s);
        await duringComposition(TASK, s.c, "the " + label + " field", field(label), "新しい", "Escape");
        kept[label] = await s.c.evaluate<string | null>(field(label) + "?.value ?? null");
      }
      console.log("OBSERVATION " + TASK + " fields after Escape during a composition: " + js(kept));
      expect(kept).toEqual({ URL: "新しい", Path: "新しい" });
      await apps.end(s);
    },
    START_MS + 30 * STEP_MS + END_MS,
  );

  (sandboxReason === null ? test : test.skip)(
    "Remove leftovers after a failed add: the dialog names both folders with Cancel focused; Escape deletes nothing; Remove leftovers moves each file to the Recycle Bin and keeps the index entry",
    async () => {
      const w = build("leftovers");
      // The lock stops Git after its clone and its `git add` of the folder. So the folder, the stored repository, and the index entry stay.
      // The lock exists before the app starts, so no file change falls between the open panel and Add.
      writeFileSync(join(w.repo, ".gitmodules.lock"), "");
      const s = await start("leftovers", w.repo);
      await openPanel(s);
      await typeInto(s.c, field("URL"), w.url);
      await typeInto(s.c, field("Path"), "new");
      const add = button(PANEL, "Add (Ctrl+Enter)");
      await until<{ ready: boolean }>(s.c, "Add available", "({ ready: !!(" + add + ") && (" + add + ").getAttribute('aria-disabled') !== 'true', reason: (" + REASON + ")?.textContent ?? null })", (v) => v.ready, ACTION_WAIT_MS);
      await press(s.c, "Enter", MOD.Ctrl);
      const leftovers = button(GROUP, "Remove leftovers…");
      const offered = "({ ready: !!(" + leftovers + ") && (" + leftovers + ").getAttribute('aria-disabled') !== 'true', panel: (" + PANEL + ")?.textContent ?? null, group: (" + GROUP + ")?.textContent ?? null })";
      await until<{ ready: boolean }>(s.c, "Remove leftovers available", offered, (v) => v.ready, 2 * ACTION_WAIT_MS);
      const folders = [join(w.repo, "new"), join(w.repo, ".git", "modules", "new")];
      const files = (dir: string) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory()).length;
      const counts = folders.map(files);
      const ask = async () => {
        await focusOn(s.c, leftovers, "Remove leftovers…");
        await press(s.c, "Enter");
        await cancelFocused(s, "Remove the leftovers of the add?");
      };
      await ask();
      const list = await s.c.evaluate<string[]>("[...(" + DIALOG + ").querySelectorAll('[data-slot=leftovers-folders] li')].map((e) => e.textContent)");
      expect(list.map((t) => Number(/\((\d+) files?\)$/.exec(t)?.[1]))).toEqual(counts);
      for (const scheme of SCHEMES) {
        await emulate(s.c, scheme);
        await contrast(TASK, s.c, scheme, [["leftovers title", TITLE], ["leftovers folder", "(" + DIALOG + ").querySelector('[data-slot=leftovers-folders] li')"]]);
      }
      await press(s.c, "Escape");
      await until<boolean>(s.c, "the closed dialog", "!(" + DIALOG + ")", (v) => v);
      await settle(s.c);
      expect(folders.map(files)).toEqual(counts);

      // `$I<name>` holds the record of one deleted item, below `<drive>\$Recycle.Bin\<SID>`.
      const bin = join(parse(w.repo).root, "$Recycle.Bin");
      const items = () => (existsSync(bin) ? readdirSync(bin, { recursive: true, withFileTypes: true }).filter((e) => e.name.startsWith("$I")).length : 0);
      const recycled = items();
      await ask();
      await press(s.c, "Tab");
      await until<boolean>(s.c, "the focus on Remove leftovers", "document.activeElement === (" + button(DIALOG, "Remove leftovers") + ")", (v) => v);
      await press(s.c, "Enter");
      const lines = await until<string[]>(s.c, "the outcome line", LINES, (v) => v.some((t) => t.includes("Arbareto removed the leftovers.")), 2 * ACTION_WAIT_MS);
      console.log("OBSERVATION " + TASK + " leftovers: files " + js(counts) + ", Recycle Bin items " + recycled + " to " + items() + ", lines " + js(lines));
      expect({ folders: folders.map((f) => existsSync(f)), recycled: items() - recycled, index: indexed(w.repo, "new"), named: lines.some((t) => t.includes("the index entry")) }).toEqual({ folders: [false, false], recycled: counts[0]! + counts[1]!, index: true, named: true });
      await apps.end(s);
    },
    START_MS + 40 * STEP_MS + END_MS,
  );
});
