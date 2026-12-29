// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 024 T070 in the packaged app-folder copy (`ARBARETO_APP_DIR`), the parts that bisect-packaged.test.ts does not hold:
// US4 "Check out next commit" by keyboard. Names, visible focus, and contrast in dark, light, and forced colors (FR-041).
// The bisect labels in History. Both densities, and 150% and 225% text size (SC-009). `Local: package`. The cases send CDP input and UI Automation patterns, and no OS input.
// Control on a changed app build (tasks.md T070): BisectBar.tsx drops `aria-label={BAR_NAME}`. Every case must fail at the bar.

import { describe, expect, test } from "bun:test";
import { useFixtureRoot } from "../git/fixture-root";
import { type Fixture, headOid, linear } from "../git/bisect-harness";
import { gitRun, refMap, type GitHost } from "../git/remote-fixtures";
import { ANY_EXIT, hostFor } from "../git/sync-harness";
import { printOrigin } from "../origin";
import { ACTION_WAIT_MS, appGate, END_MS, js, START_MS, STEP_MS, until, useApps, type Session } from "./autofetch-app";
import { assertTextScale, INSIDE_WINDOW } from "./cdp";
import { SETTLED, windowsTextSize } from "./installed-app";
import { contrast, DENSITIES, density, emulate, focusOn, keyboardWalk, press, SCHEMES, themeSkip, unnamed, type Scheme } from "./packaged-access";

for (const helper of ["./autofetch-app.ts", "./packaged-access.ts", "../../src/frontend/history/bisect-texts.ts"]) printOrigin(helper, import.meta.dir);

const TASK = "T070";
const gate = appGate(TASK);
const kase = gate.reason === null ? test : test.skip;

// ---- App texts (plan.md D11) and page expressions ----

const HEAD_MARKED = "Git did not check out the next commit.";
const ALREADY = "This commit already has a bisect mark.";
const BAR = "document.querySelector('section[aria-label=\"Bisect\"]')";
const BAR_TEXT = "((" + BAR + ")?.querySelector('p[role=status]')?.textContent ?? null)";
const IDLE_TEXT = "(!!(" + BAR + ") && !(" + BAR + ").hasAttribute('aria-busy') ? " + BAR_TEXT + " : null)";
const DIALOG = "[...document.querySelectorAll('[role=alertdialog],[role=dialog]')].find((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))";
const button = (scope: string, text: string) => "[...((" + scope + ")?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === " + js(text) + ")";
const reasonOf = (text: string) => "document.getElementById((" + button(BAR, text) + ")?.getAttribute('aria-describedby') ?? '')?.textContent ?? null";

// A bisect of 16 commits by Git itself. The first bad commit is c9.
function started(h: GitHost, name: string): Fixture {
  const f = linear(h, name, 16, 9);
  gitRun(h, f.repo, ["bisect", "start", f.tip, f.root], { allowExit: ANY_EXIT });
  return f;
}
const mark = (h: GitHost, f: Fixture) => gitRun(h, f.repo, ["bisect", f.isBad(h, headOid(h, f.repo)) ? "bad" : "good"], { allowExit: ANY_EXIT });
// research.md R7: a tracked change stops the checkout after the ref write. Then the change goes away, so the next step can run.
function halfStep(h: GitHost, name: string): Fixture {
  const f = started(h, name);
  const head = headOid(h, f.repo);
  h.write(f.repo + "/f.txt", "changed\n");
  mark(h, f);
  gitRun(h, f.repo, ["checkout", "-q", "--", "f.txt"]);
  expect(headOid(h, f.repo)).toBe(head);
  return f;
}
function result(h: GitHost, name: string): Fixture {
  const f = started(h, name);
  // A bisect of 16 commits needs at most 4 marks. A mark after the result changes no ref.
  for (let i = 0; i < 5; i++) mark(h, f);
  return f;
}
const barWith = (s: Session, text: string) => until<string | null>(s.c, "the bar with " + js(text), IDLE_TEXT, (v) => v !== null && v.includes(text), ACTION_WAIT_MS);

describe("feature 024 bisect bar, access", () => {
  const apps = useApps(TASK);
  useFixtureRoot();

  kase(
    "US4: after a half step the marks give their reason, and Check out next commit runs by keyboard; HEAD moves and no mark changes",
    async () => {
      const h = hostFor("t070-half");
      const f = halfStep(h, "half");
      const before = { head: headOid(h, f.repo), refs: refMap(h, f.repo, ["refs/bisect/"]) };
      const s = await apps.start(gate.installed!, "t070-half", f.repo);
      await barWith(s, HEAD_MARKED);
      for (const text of ["Good", "Bad", "Skip"]) expect({ text, reason: await s.c.evaluate<string | null>(reasonOf(text)) }).toEqual({ text, reason: ALREADY });
      await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
      await focusOn(s.c, button(BAR, "Check out next commit"), "Check out next commit");
      await press(s.c, "Enter");
      const text = await until<string | null>(s.c, "the bar after the checkout", IDLE_TEXT, (v) => v !== null && !v.includes(HEAD_MARKED), ACTION_WAIT_MS);
      const head = headOid(h, f.repo);
      expect(head).not.toBe(before.head);
      expect(text).toContain("Bisect: test the current commit " + head.slice(0, 12) + ".");
      expect(refMap(h, f.repo, ["refs/bisect/"])).toEqual(before.refs);
      await apps.end(s);
    },
    START_MS + 12 * STEP_MS + END_MS,
  );

  async function checkBar(s: Session, scheme: Scheme, state: string, first: string): Promise<void> {
    await emulate(s.c, scheme);
    expect({ state, scheme, unnamed: await unnamed(s.c, BAR) }).toEqual({ state, scheme, unnamed: [] });
    await contrast(TASK, s.c, scheme, [[state + " bar text", "(" + BAR + ").querySelector('p[role=status]')"], [state + " Stop button", button(BAR, "Stop bisect…")]]);
    await keyboardWalk(s.c, button(BAR, first), button(BAR, "Stop bisect…"), state + " " + scheme);
  }
  async function checkStop(s: Session, schemes: readonly Scheme[], state: string): Promise<void> {
    await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
    await focusOn(s.c, button(BAR, "Stop bisect…"), "Stop bisect…");
    await press(s.c, "Enter");
    const cancel = button(DIALOG, "Cancel");
    await until<boolean>(s.c, "the Stop dialog with Cancel focused", "!!(" + DIALOG + ") && document.activeElement === (" + cancel + ")", (v) => v);
    for (const scheme of schemes) {
      await emulate(s.c, scheme);
      expect({ state, scheme, unnamed: await unnamed(s.c, DIALOG) }).toEqual({ state, scheme, unnamed: [] });
      await contrast(TASK, s.c, scheme, [[state + " Stop title", "document.getElementById((" + DIALOG + ").getAttribute('aria-labelledby'))"], [state + " Stop choice", "(" + DIALOG + ").querySelector('input[type=radio]').closest('label')"]]);
      await keyboardWalk(s.c, cancel, button(DIALOG, "Stop bisect"), state + " Stop " + scheme);
    }
    await press(s.c, "Escape");
    await until<boolean>(s.c, "the closed Stop dialog", "!(" + DIALOG + ")", (v) => v);
  }

  for (const [state, build, text, first] of [["testing", started, "Bisect: test the current commit", "Good"], ["result", result, "First bad commit: ", "Select commit"]] as const)
    kase(
      "FR-041 and SC-009, state " + state + ": names, visible focus, and 4.5:1 texts of the bar and the Stop dialog in dark, light, and forced colors and in both densities",
      async () => {
        const h = hostFor("t070-" + state);
        const f = build(h, state);
        const refs = refMap(h, f.repo, ["refs/bisect/"]);
        const s = await apps.start(gate.installed!, "t070-" + state, f.repo);
        await barWith(s, text);
        for (const d of DENSITIES) {
          await density(s, d);
          for (const scheme of SCHEMES) await checkBar(s, scheme, d + " " + state, first);
          await checkStop(s, SCHEMES, d + " " + state);
        }
        expect(refMap(h, f.repo, ["refs/bisect/"])).toEqual(refs);
        await apps.end(s);
      },
      START_MS + 200 * STEP_MS + END_MS,
    );

  kase(
    "FR-041: the bad, good, and skip labels in History have 4.5:1 texts in dark, light, and forced colors; the bad and good colors differ in dark and light, and only the skip label has a dashed border",
    async () => {
      const h = hostFor("t070-labels");
      const f = linear(h, "labels", 6, 3);
      gitRun(h, f.repo, ["bisect", "start", f.tip, f.root], { allowExit: ANY_EXIT });
      gitRun(h, f.repo, ["bisect", "skip"], { allowExit: ANY_EXIT });
      const s = await apps.start(gate.installed!, "t070-labels", f.repo);
      await barWith(s, "Bisect: ");
      const label = (kind: string) => "document.querySelector('[data-history-list] .chip[data-kind=bisect-" + kind + "]')";
      for (const kind of ["bad", "good", "skip"]) await until<string | null>(s.c, "the label " + kind, "(" + label(kind) + ")?.querySelector('[data-chip-name]')?.textContent ?? null", (v) => v === kind, ACTION_WAIT_MS);
      for (const scheme of SCHEMES) {
        await emulate(s.c, scheme);
        await contrast(TASK, s.c, scheme, ["bad", "good", "skip"].map((kind) => ["label " + kind, "(" + label(kind) + ").querySelector('[data-chip-name]')"]));
        const styles = await s.c.evaluate<{ color: string; border: string }[]>("[" + ["bad", "good", "skip"].map(label).join(",") + "].map((e) => { const c = getComputedStyle(e); return { color: c.color, border: c.borderTopStyle }; })");
        console.log("OBSERVATION " + TASK + " labels " + scheme + ": " + js(styles));
        expect({ scheme, borders: styles.map((x) => x.border) }).toEqual({ scheme, borders: ["solid", "solid", "dashed"] });
        if (scheme !== "forced") expect(styles[0]!.color).not.toBe(styles[1]!.color);
      }
      await apps.end(s);
    },
    START_MS + 20 * STEP_MS + END_MS,
  );

  const size = gate.reason === null ? windowsTextSize() : null;
  for (const target of [150, 225]) {
    const reason = gate.reason ?? (size === target ? null : "missing capability text-scale-" + target + ": the current text size is " + size + "% (set Settings > Accessibility > Text size to " + target + "% and run again)");
    if (gate.reason === null && reason !== null) console.log("SKIP " + TASK + " text size " + target + "%: " + reason + " (unverified)");
    (reason === null ? test : test.skip)(
      "SC-009 at text size " + target + "%: the bar text is complete, and each bar button and Stop dialog control lies inside the window in both densities",
      async () => {
        const h = hostFor("t070-scale-" + target);
        const s = await apps.start(gate.installed!, "t070-scale-" + target, started(h, "scale").repo);
        await assertTextScale(s.c, TASK + " " + target + "%", target);
        await barWith(s, "Bisect: test the current commit");
        const outside = (root: string) => s.c.evaluate<string[]>("(() => { " + INSIDE_WINDOW + " return [...(" + root + ").querySelectorAll('button,p,label')].filter((e) => e.checkVisibility() && !(inside(e.getBoundingClientRect()) && e.scrollWidth <= e.clientWidth + 1)).map((e) => e.textContent.trim().slice(0, 60)); })()");
        for (const d of DENSITIES) {
          await density(s, d);
          expect({ d, outside: await outside(BAR) }).toEqual({ d, outside: [] });
          await focusOn(s.c, button(BAR, "Stop bisect…"), "Stop bisect…");
          await press(s.c, "Enter");
          await until<boolean>(s.c, "the Stop dialog", "!!(" + DIALOG + ")", (v) => v);
          expect({ d, outside: await outside(DIALOG) }).toEqual({ d, outside: [] });
          await press(s.c, "Escape");
          await until<boolean>(s.c, "the closed Stop dialog", "!(" + DIALOG + ")", (v) => v);
        }
        await apps.end(s);
      },
      START_MS + 30 * STEP_MS + END_MS,
    );
  }

  const themeReason = themeSkip(TASK, gate.reason);
  (themeReason === null ? test : test.skip)(
    "FR-041 in a Windows contrast theme (user-attended): forced colors are active, and names, focus, and 4.5:1 texts of the bar and the Stop dialog hold",
    async () => {
      const h = hostFor("t070-theme");
      const s = await apps.start(gate.installed!, "t070-theme", started(h, "theme").repo);
      await barWith(s, "Bisect: test the current commit");
      await emulate(s.c, "windows-contrast");
      expect(await s.c.evaluate<boolean>("matchMedia('(forced-colors: active)').matches")).toBe(true);
      await checkBar(s, "windows-contrast", "theme", "Good");
      await checkStop(s, ["windows-contrast"], "theme");
      await apps.end(s);
    },
    START_MS + 40 * STEP_MS + END_MS,
  );
});
