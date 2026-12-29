// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T040 in the packaged app-folder copy (`ARBARETO_APP_DIR`), the parts that commit-options-packaged.test.ts does not hold:
// names, visible focus, and contrast of the menu, the picker, and the author refusal (SC-009, all schemes, both densities);
// the composition record of the menu and picker keys; the full IME rule for the squash text and the author field (constitution VI).
// `Local: package`. The cases send CDP input and UI Automation patterns, and no OS input. The editor font has its own case in commit-menu-packaged.test.ts.
// Controls on a changed app build: EarlierMessages.tsx `finalFocus` returns false (the access case). CommitTray.tsx `onKeyDown` drops `isComposing` and `composing` (the squash case).
// The author case holds the correct rule: CommitTray.tsx `AuthorField` must not act on Enter or Escape during a composition.

import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureDir, fixtureGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { ACTION_WAIT_MS, appGate, END_MS, js, START_MS, STEP_MS, uia, until, useApps, type Session } from "./autofetch-app";
import { MOD } from "./cdp";
import { COMMIT_VIEW } from "./installed-app";
import { chooseItem, contrast, DENSITIES, density, duringComposition, emulate, focusOn, focusShows, menuItem, noComposition, openMenu, press, SCHEMES, selectCommit, typeInto, unnamed } from "./packaged-access";
import { ControlType, invoke } from "./uia";

for (const helper of ["./autofetch-app.ts", "./packaged-access.ts", "../../src/frontend/commit/CommitTray.tsx", "../../src/frontend/commit/EarlierMessages.tsx", "../../src/frontend/commit/texts.ts"]) printOrigin(helper, import.meta.dir);

const TASK = "020-T040";
const gate = appGate(TASK);
const kase = gate.reason === null ? test : test.skip;

// ---- App texts (src/frontend/commit/texts.ts) and page expressions ----

const OPTIONS = "Commit options";
const AUTHOR_ITEM = "Set author…";
const REFUSAL = "Type the author as Name <email>.";
const AUTHOR = "Zoe Example <zoe@example.invalid>";
const FIELD = "document.querySelector('textarea[aria-label=\"Commit message\"]')";
const named = (label: string) => "document.querySelector('button[aria-label=\"" + label + "\"]')";
const LIST = "document.querySelector('[role=listbox][aria-label=\"Your recent messages\"]')";
const LINE = "document.querySelector('[data-slot=option-line]')";
const AUTHOR_FIELD = "([...document.querySelectorAll('label')].find((l) => l.textContent === 'Author for this commit')?.control ?? null)";
const ALERT = "(" + LINE + ")?.querySelector('[role=alert]')";
const AUTHOR_CHIP = "document.querySelector('[data-slot=author-chip]')?.textContent ?? null";
const COMMIT = "[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Commit (Ctrl+Enter)')";

const g = (repo: string, args: string[]) => fixtureGit(GIT!, repo, args).trim();
// Two commits, and a new file in the index.
function build(name: string): { repo: string; c2: string } {
  const repo = fixtureDir(name);
  g(repo, ["init", "-q", "-b", "main"]);
  for (const n of ["c1", "c2"]) {
    writeFileSync(join(repo, n + ".txt"), n + "\n");
    g(repo, ["add", "--", n + ".txt"]);
    g(repo, ["commit", "-q", "--no-verify", "-m", n]);
  }
  writeFileSync(join(repo, "staged.txt"), "staged\n");
  g(repo, ["add", "--", "staged.txt"]);
  return { repo, c2: g(repo, ["rev-parse", "HEAD"]) };
}
async function toCommitView(s: Session): Promise<void> {
  if (await s.c.evaluate<boolean>("document.querySelector('[data-view=commit]')?.hidden !== false")) await uia(s.app.pid, COMMIT_VIEW, ControlType.Button, invoke);
  await until<boolean>(s.c, "the message editor", "!!(" + FIELD + ")?.checkVisibility() && !(" + FIELD + ").disabled", (v) => v, ACTION_WAIT_MS);
}
async function openOptions(s: Session): Promise<void> {
  await focusOn(s.c, named(OPTIONS), OPTIONS);
  await press(s.c, "Enter");
  await until<boolean>(s.c, "the focus in the options menu", "!!(" + openMenu(OPTIONS) + ")?.contains(document.activeElement)", (v) => v);
}
async function openAuthor(s: Session): Promise<void> {
  await openOptions(s);
  await chooseItem(s.c, OPTIONS, AUTHOR_ITEM);
  await until<boolean>(s.c, "the focused author field", "!!(" + AUTHOR_FIELD + ") && document.activeElement === " + AUTHOR_FIELD, (v) => v);
}
async function openPicker(s: Session): Promise<void> {
  await until<boolean>(s.c, "Earlier messages available", "!!(" + named("Earlier messages") + ") && (" + named("Earlier messages") + ").getAttribute('aria-disabled') !== 'true'", (v) => v, ACTION_WAIT_MS);
  await focusOn(s.c, named("Earlier messages"), "Earlier messages");
  await press(s.c, "Enter");
  await until<boolean>(s.c, "the focused list of earlier messages", "!!(" + LIST + ") && document.activeElement === (" + LIST + ")", (v) => v, ACTION_WAIT_MS);
}
const inEditor = (s: Session, what: string) => until<boolean>(s.c, "the focus on the editor after " + what, "document.activeElement === (" + FIELD + ")", (v) => v);

describe("020 T040 commit options, access", () => {
  const apps = useApps(TASK);
  useFixtureRoot();

  kase(
    "SC-009: names, visible focus, and 4.5:1 texts of the options menu, the picker, and the author refusal in dark, light, and forced colors and in both densities; the refusal is an alert; the menu and picker keys start no composition; the focus returns",
    async () => {
      const s = await apps.start(gate.installed!, "access", build("access").repo);
      await toCommitView(s);
      const inMenu = "(" + openMenu(OPTIONS) + ")?.contains(document.activeElement)";
      await focusOn(s.c, named(OPTIONS), OPTIONS);
      await noComposition(TASK, s.c, "Enter on Commit options", "document.activeElement === (" + named(OPTIONS) + ")", "Enter");
      await until<boolean>(s.c, "the focus in the options menu", "!!(" + inMenu + ")", (v) => v);
      for (const key of ["ArrowDown", "ArrowUp", "Escape"]) await noComposition(TASK, s.c, key + " in the options menu", inMenu, key);
      await inEditor(s, "the menu");
      await openPicker(s);
      const inList = "document.activeElement === " + LIST;
      for (const key of ["ArrowDown", "ArrowUp", "Escape"]) await noComposition(TASK, s.c, key + " in the picker", inList, key);
      await inEditor(s, "Escape in the picker");

      for (const d of DENSITIES) {
        await density(s, d);
        await openOptions(s);
        for (const scheme of SCHEMES) {
          await emulate(s.c, scheme);
          expect({ d, scheme, unnamed: await unnamed(s.c, openMenu(OPTIONS)) }).toEqual({ d, scheme, unnamed: [] });
          await contrast(TASK, s.c, scheme, [[d + " menu item", "(" + menuItem(OPTIONS, AUTHOR_ITEM) + ").querySelector('[data-slot=menu-label]')"]]);
        }
        await press(s.c, "Escape");
        await inEditor(s, "the menu");
        await openPicker(s);
        for (const scheme of SCHEMES) {
          await emulate(s.c, scheme);
          expect({ d, scheme, focus: await focusShows(s.c), unnamed: await unnamed(s.c, "(" + LIST + ").closest('[role=dialog]')") }).toEqual({ d, scheme, focus: true, unnamed: [] });
          await contrast(TASK, s.c, scheme, [[d + " active message", "(" + LIST + ").querySelectorAll('[role=option]')[0]"], [d + " other message", "(" + LIST + ").querySelectorAll('[role=option]')[1]"]]);
        }
        await press(s.c, "Escape");
        await inEditor(s, "the picker");

        await openAuthor(s);
        await typeInto(s.c, AUTHOR_FIELD, "Zoe");
        // An invalid value gives an alert that describes the field, and Enter applies nothing.
        await until<string | null>(s.c, "the author refusal", ALERT + "?.textContent ?? null", (v) => v === REFUSAL);
        await press(s.c, "Enter");
        expect(await s.c.evaluate<unknown>("(() => { const f = " + AUTHOR_FIELD + "; return { invalid: f?.getAttribute('aria-invalid'), described: document.getElementById(f?.getAttribute('aria-describedby') ?? '')?.textContent, focused: document.activeElement === f, chip: " + AUTHOR_CHIP + " }; })()")).toEqual({ invalid: "true", described: REFUSAL, focused: true, chip: null });
        for (const scheme of SCHEMES) {
          await emulate(s.c, scheme);
          expect({ d, scheme, focus: await focusShows(s.c), unnamed: await unnamed(s.c, LINE) }).toEqual({ d, scheme, focus: true, unnamed: [] });
          await contrast(TASK, s.c, scheme, [[d + " author label", "[...document.querySelectorAll('label')].find((l) => l.textContent === 'Author for this commit')"], [d + " author refusal", "(" + ALERT + ").querySelector('span')"]]);
        }
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the closed author field with the focus on Commit options", AUTHOR_FIELD + " === null && document.activeElement === (" + named(OPTIONS) + ")", (v) => v);
      }

      await openPicker(s);
      await press(s.c, "Enter");
      await until<string>(s.c, "the picked message", "(" + FIELD + ").value", (v) => v.trim() === "c2", ACTION_WAIT_MS);
      await inEditor(s, "the pick");
      await apps.end(s);
    },
    START_MS + 160 * STEP_MS + END_MS,
  );

  kase(
    "Create squash commit from History by keyboard: Ctrl+Enter during a composition in the squash text commits nothing; the committed text then goes into the squash! commit",
    async () => {
      const w = build("squash");
      const s = await apps.start(gate.installed!, "squash", w.repo);
      await selectCommit(s.c, w.c2);
      await press(s.c, "F10", MOD.Shift);
      await chooseItem(s.c, "Actions for commit " + w.c2.slice(0, 12), "Create squash commit");
      await until<string>(s.c, "the squash target", "document.querySelector('[data-slot=target-chip]')?.textContent ?? ''", (v) => v.includes("Squash into " + w.c2.slice(0, 12) + " c2"), ACTION_WAIT_MS);
      expect(await s.c.evaluate<string>("(" + LINE + ").textContent")).toContain('Optional. Git adds this text after "squash! c2".');
      // Without a composition, the squash commit is available, so Ctrl+Enter would act.
      await until<boolean>(s.c, "the available Commit button", "!!(" + COMMIT + ") && !(" + COMMIT + ").disabled && (" + COMMIT + ").getAttribute('aria-disabled') !== 'true'", (v) => v, ACTION_WAIT_MS);
      const text = "更に小さく";
      const calls = () => s.ipc.calls().filter((x) => /^(review_commit|commit)$/.test(x.command)).length;
      const before = calls();
      await duringComposition(TASK, s.c, "the squash text", FIELD, text, "Enter", MOD.Ctrl);
      expect({ calls: calls(), head: g(w.repo, ["rev-parse", "HEAD"]), value: await s.c.evaluate<string>("(" + FIELD + ").value") }).toEqual({ calls: before, head: w.c2, value: text });
      await s.c.send("Input.insertText", { text });
      await until<boolean>(s.c, "the available Commit button after the composition", "(" + COMMIT + ")?.getAttribute('aria-disabled') !== 'true' && !(" + COMMIT + ")?.disabled", (v) => v, ACTION_WAIT_MS);
      await press(s.c, "Enter", MOD.Ctrl);
      await until<string>(s.c, "the empty editor after the commit", "(" + FIELD + ").value", (v) => v === "", ACTION_WAIT_MS);
      expect(g(w.repo, ["log", "-1", "--format=%P%n%s%n%b"])).toBe(w.c2 + "\nsquash! c2\n" + text);
      await apps.end(s);
    },
    START_MS + 40 * STEP_MS + END_MS,
  );

  kase(
    "constitution VI: Enter and Escape during a composition in the author field do nothing; Enter after the composition applies the author",
    async () => {
      const s = await apps.start(gate.installed!, "author-ime", build("author-ime").repo);
      await toCommitView(s);
      const kept: Record<string, unknown> = {};
      for (const key of ["Enter", "Escape"]) {
        await openAuthor(s);
        // The composed text is a valid author, so an unguarded Enter would apply it.
        await duringComposition(TASK, s.c, "the author field", AUTHOR_FIELD, AUTHOR, key, 0, ALERT + " == null");
        kept[key] = await s.c.evaluate<unknown>("({ field: " + AUTHOR_FIELD + "?.value ?? null, chip: " + AUTHOR_CHIP + " })");
        if (await s.c.evaluate<boolean>(AUTHOR_FIELD + " !== null")) {
          await s.c.send("Input.insertText", { text: AUTHOR });
          await press(s.c, "Escape");
          await until<boolean>(s.c, "the closed author field", AUTHOR_FIELD + " === null", (v) => v);
        }
      }
      console.log("OBSERVATION " + TASK + " author field after the key: " + js(kept));
      expect(kept).toEqual({ Enter: { field: AUTHOR, chip: null }, Escape: { field: AUTHOR, chip: null } });
      await openAuthor(s);
      await typeInto(s.c, AUTHOR_FIELD, AUTHOR);
      await press(s.c, "Enter");
      await until<string | null>(s.c, "the applied author", AUTHOR_CHIP, (v) => v === "Author: " + AUTHOR);
      await apps.end(s);
    },
    START_MS + 40 * STEP_MS + END_MS,
  );
});
