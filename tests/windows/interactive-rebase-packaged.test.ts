// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 023 T045, T046, and T047: the interactive rebase in the packaged app-folder copy (`ARBARETO_APP_DIR`). Spec FR-001, FR-012 to FR-014, FR-020, FR-035, FR-037, FR-040 to FR-044, FR-063, SC-009. `Local: package`.
// commit-menu-packaged.test.ts holds the discard question, Continue after an Edit stop, the Stopped band, and Autosquash. This file does not repeat them.
// The cases use CDP input and UI Automation patterns. They send no OS input and never move the pointer.
// The texts come from src/frontend/rebase/texts.ts, app/NoticeBand.tsx, commit/CommitTray.tsx, and src-tauri/src/close.rs. Each Git fact comes from the repository.
// CDP compositions reach the page as an IME does, but the key code of a real IME is 229. A run with a real IME is a manual check.
// Control: remove the `rebase-live` region of RebaseEditor.tsx. The keys case must turn red.

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureDir, FIXTURE_ROOT, ownedGit } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { MOD, type Cdp } from "./cdp";
import { COMMIT_VIEW, descendants } from "./installed-app";
import { caseTimeout, focusOn, js, packaged, press, STEP_LIMIT_MS, until, type Session } from "./path-tree-perf";
import { buttonIn, holds, menuTo, outcomeShown, showView, toButton, usable } from "./perf-page";
import { closeWindow, ControlType, findWindow, findWithin, invoke, MAX_WAIT_MS, type Element } from "./uia";

for (const source of ["./perf-page.ts", "./path-tree-perf.ts", "../../src/frontend/rebase/RebaseEditor.tsx", "../../src/frontend/rebase/TodoList.tsx", "../../src/frontend/rebase/texts.ts", "../../src/frontend/app/NoticeBand.tsx"]) printOrigin(source, import.meta.dir);

const TASK = "023-T045";
const QUIET_MS = 3_000;
const HOLD_S = 120;

// ---- App texts ----

const short = (oid: string) => oid.slice(0, 12);
const MENU_NAME = (oid: string) => `Actions for commit ${short(oid)}`;
const ITEM = "Rebase current branch (main) interactively onto here…";
const MOVED = (oid: string, position: number, count: number) => `Moved ${short(oid)} to position ${position} of ${count}.`;
const CHANGED = (oid: string, label: string) => `${short(oid)}: ${label}.`;
const DONE = (from: string, to: string) => `Rebased main. It moved from ${short(from)} to ${short(to)}. The reflog keeps the old commits.`;
const START = "Start rebase (Ctrl+Enter)";
const PUBLISHED = "2 of these commits are on a remote-tracking branch.";
const CONFIRM_PUBLISHED = "Rewrite published commits";
const PUBLISHED_FIRST = "Select Rewrite published commits first.";
const COMPOSING = "Text input is still composing.";
const EDIT_STOP = "Continue the rebase to amend the stopped commit with the staged changes.";
const COMMIT = "Commit (Ctrl+Enter)";
const TRUST_MAIN = "Do you trust this repository?";
const CLOSE_PROMPT = "Interactive rebase is running. Arbareto cannot guarantee a rollback if you interrupt it. The repository can keep a part of the change.";

// ---- Page expressions ----

const TODO = `document.querySelector('[data-slot=todo-list]')`;
const todoRows = `[...(${TODO}?.querySelectorAll('[data-oid]') ?? [])].map((r) => [r.dataset.oid, r.dataset.action])`;
const LIVE = `(document.querySelector('[data-slot=rebase-live]')?.textContent ?? null)`;
const REASONS = `[...(document.querySelector('[data-slot=rebase-reasons]')?.children ?? [])].map((e) => e.textContent)`;
const FACTS = `(document.querySelector('[data-slot=rebase-facts]')?.textContent ?? '')`;
const BAND = `document.querySelector('[data-slot=notice-band] [data-slot=conflict-row]')`;
const FOOTER = `document.querySelector('[data-slot=status-region] footer')`;
const DIALOG = "[...document.querySelectorAll('[role=dialog]')].find((d) => !d.hasAttribute('data-closed') && !d.hasAttribute('data-ending-style'))";
const COMPOSER = `document.querySelector('[data-section=composer]')`;
const startButton = buttonIn("document", START);
const field = (label: string) => `([...document.querySelectorAll('textarea')].find((e) => e.labels[0]?.textContent === ${js(label)}) ?? null)`;

// winuser.h VK_P 0x50, VK_C 0x43, VK_D 0x44, VK_SPACE 0x20. cdp.ts has no such keys.
const MORE_KEYS: Record<string, { code: string; vk: number }> = { p: { code: "KeyP", vk: 0x50 }, c: { code: "KeyC", vk: 0x43 }, d: { code: "KeyD", vk: 0x44 }, " ": { code: "Space", vk: 0x20 } };
async function key(c: Cdp, name: string): Promise<void> {
  const more = MORE_KEYS[name];
  if (more === undefined) return press(c, name);
  const base = { key: name, code: more.code, windowsVirtualKeyCode: more.vk, modifiers: 0 };
  await c.send("Input.dispatchKeyEvent", { ...base, type: "keyDown", text: name, unmodifiedText: name });
  await c.send("Input.dispatchKeyEvent", { ...base, type: "keyUp" });
}

// ---- Constitution VI records ----

const ARM = `(() => { window.__t046 = []; for (const type of ['keydown', 'compositionstart', 'compositionend']) window.addEventListener(type, (e) => window.__t046.push({ type: e.type, key: e.key ?? null, keyCode: e.keyCode ?? null, isComposing: e.isComposing ?? null, slot: e.target?.dataset?.slot ?? e.target?.tagName ?? null }), true); return true; })()`;
type ImeEvent = { type: string; key: string | null; keyCode: number | null; isComposing: boolean | null; slot: string | null };
// The events since the last call, without the modifier keys. Two frames pass first, so the page handled the input.
async function imeEvents(c: Cdp, what: string): Promise<ImeEvent[]> {
  const events = (await c.evaluate<ImeEvent[]>(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(window.__t046.splice(0)))))`)).filter((e) => !["Alt", "Control", "Shift"].includes(e.key ?? ""));
  console.log(`OBSERVATION ${TASK}: ${what}: ${js(events)}`);
  return events;
}
const composition = (c: Cdp, text: string) => c.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });

describe.skipIf(process.platform !== "win32")("023 T045 to T047 packaged interactive rebase", () => {
  const { reason, session, end, toCommit } = packaged();
  const g = (repo: string, args: string[]) => ownedGit(GIT!, FIXTURE_ROOT, repo, args).toString("utf8").trim();
  const use = async <T>(element: Promise<Element>, body: (element: Element) => T): Promise<T> => {
    const found = await element;
    try {
      return body(found);
    } finally {
      found.release();
    }
  };
  const uia = <T>(pid: number, name: string, type: number | undefined, body: (element: Element) => T) => use(findWithin(pid, name, type, MAX_WAIT_MS), body);
  const waitFile = async (what: string, done: () => boolean) => {
    for (const until = performance.now() + STEP_LIMIT_MS; !done(); await Bun.sleep(50)) if (performance.now() > until) throw new Error(`${what} did not happen within ${STEP_LIMIT_MS} ms`);
  };

  // main: base, then one commit for each file set. Each set has its own files, unless a case needs a conflict.
  type World = { repo: string; base: string; oids: string[]; rebasing(): boolean; tip(): string };
  function build(name: string, files: Record<string, string>[]): World {
    const repo = join(fixtureDir(`f023-${name}`), "repo");
    mkdirSync(repo, { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    g(repo, ["config", "core.autocrlf", "false"]);
    const oids = [{ "f.txt": "base\n" }, ...files].map((set, i) => {
      for (const [path, text] of Object.entries(set)) writeFileSync(join(repo, path), text);
      g(repo, ["add", "-A"]);
      g(repo, ["commit", "-q", "--no-verify", "-m", i === 0 ? "base" : String.fromCharCode(64 + i)]);
      return g(repo, ["rev-parse", "HEAD"]);
    });
    return { repo, base: oids[0]!, oids: oids.slice(1), rebasing: () => existsSync(join(repo, ".git", "rebase-merge")), tip: () => g(repo, ["rev-parse", "refs/heads/main"]) };
  }
  const own = (count: number) => Array.from({ length: count }, (_, i) => ({ [`own${i}.txt`]: `${i}\n` }));
  const preCommit = (w: World, script: string) => writeFileSync(join(w.repo, ".git", "hooks", "pre-commit"), `#!/bin/sh\n${script}\n`);
  const messages = (w: World) => g(w.repo, ["log", "--reverse", "--format=%s", `${w.base}..refs/heads/main`]).split("\n");

  // The Skip case: B moves before A and conflicts. After Skip of B, A and C apply.
  const SKIP_FILES: Record<string, string>[] = [{ "f.txt": "A\n" }, { "f.txt": "B\n" }, { "own.txt": "C\n" }];
  const SKIP_RESULT = { messages: ["A", "C"], file: "A", files: ["f.txt", "own.txt"], head: "refs/heads/main", status: "" };
  const skipped = (w: World) => ({
    messages: messages(w),
    file: g(w.repo, ["show", "refs/heads/main:f.txt"]),
    files: g(w.repo, ["ls-tree", "--name-only", "refs/heads/main"]).split("\n"),
    head: g(w.repo, ["symbolic-ref", "HEAD"]),
    status: g(w.repo, ["status", "--porcelain", "--untracked-files=no"]),
  });

  const todoIs = (s: Session, rows: [string, string][]) => until<[string, string][]>(s.c, "the todo rows", todoRows, (v) => js(v) === js(rows));
  const picks = (w: World) => w.oids.map((oid): [string, string] => [oid, "pick"]);
  // Opens the editor from the commit menu of the base commit. The first row gets the focus.
  async function open(name: string, w: World): Promise<Session> {
    const s = await session(name, w.repo, g(w.repo, ["rev-parse", "--show-toplevel"]), w.tip());
    try {
      await toCommit(s, w.base);
      await menuTo(s.c, MENU_NAME(w.base), ITEM);
      await press(s.c, "Enter");
      await todoIs(s, picks(w));
      await holds(s.c, "the focus on the todo list", `document.activeElement === ${TODO}`);
      await press(s.c, "Home");
      return s;
    } catch (error) {
      await end(s);
      throw error;
    }
  }
  // Enter on a row with a message field moves the focus into it.
  async function toField(s: Session, label: string): Promise<void> {
    await press(s.c, "Enter");
    await holds(s.c, `the focus on ${label}`, `${field(label)} !== null && document.activeElement === ${field(label)}`);
    await s.c.evaluate(`${field(label)}.select(); true`);
  }
  async function trust(s: Session): Promise<void> {
    await uia(s.app.pid, TRUST_MAIN, undefined, () => {});
    await uia(s.app.pid, "Trust", ControlType.Button, invoke);
  }
  const bandShows = (s: Session, text: string) => until<string>(s.c, `the band text ${text}`, `(${BAND}?.textContent ?? '')`, (v) => v.includes(text));

  test.skipIf(reason !== null)(
    "T045 FR-001, FR-012: the menu item opens the editor; Alt+Up, Alt+Down, the action keys, and a drag of the handle change the list, and the live region tells each change",
    async () => {
      const w = build("keys", own(4));
      const [a, b, c, d] = w.oids as [string, string, string, string];
      const s = await open("f023-keys", w);
      try {
        const said = (text: string) => until<string | null>(s.c, `the announcement ${text}`, LIVE, (v) => v === text);
        await press(s.c, "ArrowDown", MOD.Alt);
        await said(MOVED(a, 2, 4));
        await todoIs(s, [[b, "pick"], [a, "pick"], [c, "pick"], [d, "pick"]]);
        for (const [name, label, action] of [["s", "Squash", "squash"], ["f", "Fixup", "fixup"], ["c", "Fixup, use message", "fixup-c"], ["r", "Reword", "reword"], ["e", "Edit", "edit"], ["d", "Drop", "drop"], ["p", "Pick", "pick"]] as const) {
          await key(s.c, name);
          await said(CHANGED(a, label));
          await todoIs(s, [[b, "pick"], [a, action], [c, "pick"], [d, "pick"]]);
        }
        await press(s.c, "ArrowUp", MOD.Alt);
        await said(MOVED(a, 1, 4));
        await todoIs(s, picks(w));

        // A drop on the boundary below row 3 puts the first row at position 3.
        const at = await s.c.evaluate<{ x: number; y: number; height: number; hit: boolean }>(`(() => { const row = ${TODO}.querySelector('[data-oid="${a}"]'), handle = row.querySelector('[data-slot=todo-handle]'), b = handle.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2; return { x, y, height: row.offsetHeight, hit: handle.contains(document.elementFromPoint(x, y)) }; })()`);
        expect(at.hit).toBe(true);
        const mouse = (type: string, y: number, buttons: number) => s.c.send("Input.dispatchMouseEvent", { type, x: at.x, y, button: type === "mouseMoved" && buttons === 0 ? "none" : "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 });
        const target = at.y + 2.5 * at.height;
        await mouse("mouseMoved", at.y, 0);
        await mouse("mousePressed", at.y, 1);
        await mouse("mouseMoved", at.y + at.height, 1);
        await mouse("mouseMoved", target, 1);
        await until<number | null>(s.c, "the drop line below row 3", `(() => { const l = document.querySelector('[data-slot=drop-line]'); return l === null ? null : Math.round((l.getBoundingClientRect().top - ${TODO}.getBoundingClientRect().top + ${TODO}.scrollTop) / ${at.height}); })()`, (v) => v === 3);
        await mouse("mouseReleased", target, 0);
        await said(MOVED(a, 3, 4));
        await todoIs(s, [[b, "pick"], [c, "pick"], [a, "pick"], [d, "pick"]]);
        expect(await s.c.evaluate<boolean>(`document.activeElement === ${TODO} && ${TODO}.querySelector('[aria-selected=true]')?.dataset.oid === ${js(a)}`)).toBe(true);
        expect({ tip: w.tip(), rebasing: w.rebasing() }).toEqual({ tip: d, rebasing: false });
      } finally {
        await end(s);
      }
    },
    caseTimeout(5),
  );

  test.skipIf(reason !== null)(
    "T045 FR-020, FR-035: published commits need the check box before Start; the trust prompt comes before Git and the hook run; after Trust the rebase ends with the new message",
    async () => {
      const w = build("published", own(3));
      const [a, b, c] = w.oids as [string, string, string];
      g(w.repo, ["update-ref", "refs/remotes/origin/main", b]);
      const ran = join(w.repo, ".git", "hook-ran");
      preCommit(w, "echo ran >> .git/hook-ran");
      const s = await open("f023-published", w);
      try {
        await press(s.c, "r");
        await todoIs(s, [[a, "reword"], [b, "pick"], [c, "pick"]]);
        await toField(s, `Message of ${short(a)}`);
        await s.c.send("Input.insertText", { text: "A reworded" });
        await until<string[]>(s.c, "the reason for the check box", REASONS, (v) => js(v) === js([PUBLISHED_FIRST]));
        expect({ fact: (await s.c.evaluate<string>(FACTS)).includes(PUBLISHED), start: await s.c.evaluate<boolean>(usable(startButton)) }).toEqual({ fact: true, start: false });
        await press(s.c, "Enter", MOD.Ctrl);

        const box = `([...document.querySelectorAll('[data-slot=rebase-facts] label')].find((l) => l.textContent.trim() === ${js(CONFIRM_PUBLISHED)})?.control ?? null)`;
        await focusOn(s.c, box, CONFIRM_PUBLISHED);
        expect({ checked: await s.c.evaluate<boolean>(`${box}.checked`), rebasing: w.rebasing(), tip: w.tip() }).toEqual({ checked: false, rebasing: false, tip: c });
        await key(s.c, " ");
        await until<string[]>(s.c, "no reason", REASONS, (v) => v.length === 0);
        await toButton(s.c, startButton, START);
        await press(s.c, "Enter");
        await uia(s.app.pid, TRUST_MAIN, undefined, () => {});
        expect({ hook: existsSync(ran), rebasing: w.rebasing(), tip: w.tip() }).toEqual({ hook: false, rebasing: false, tip: c });
        await trust(s);
        await waitFile("the end of the rebase", () => w.tip() !== c && !w.rebasing());
        await holds(s.c, "the outcome", outcomeShown(DONE(c, w.tip())));
        expect({ hook: existsSync(ran), messages: messages(w) }).toEqual({ hook: true, messages: ["A reworded", "B", "C"] });
      } finally {
        await end(s);
      }
    },
    caseTimeout(5),
  );

  test.skipIf(reason !== null)(
    "T045 FR-040, FR-041, FR-043: an Edit stop shows the commit and the step; the Commit view stages but has no Commit; Continue amends the stopped commit",
    async () => {
      const w = build("edit", own(2));
      const [a, b] = w.oids as [string, string];
      const s = await open("f023-edit", w);
      try {
        await press(s.c, "e");
        await todoIs(s, [[a, "edit"], [b, "pick"]]);
        await press(s.c, "Enter", MOD.Ctrl);
        await bandShows(s, `Stopped to edit ${short(a)} A. Step 1 of 2.`);
        writeFileSync(join(w.repo, "own0.txt"), "changed\n");
        await showView(s, COMMIT_VIEW, "commit");
        await press(s.c, "F5");
        const stage = `[...document.querySelectorAll('[data-view="commit"] button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === 'Stage all changes')`;
        await toButton(s.c, stage, "Stage all changes");
        await press(s.c, "Enter");
        await waitFile("the staged file", () => g(w.repo, ["diff", "--cached", "--name-only"]) === "own0.txt");
        await until<string>(s.c, "the reason of the Commit button", `(${COMPOSER}?.textContent ?? '')`, (v) => v.includes(EDIT_STOP));
        expect(await s.c.evaluate<{ shown: boolean; usable: boolean }>(`({ shown: !!(${buttonIn(COMPOSER, COMMIT)}), usable: ${usable(buttonIn(COMPOSER, COMMIT))} })`)).toEqual({ shown: true, usable: false });
        await toButton(s.c, buttonIn(BAND, "Continue"), "Continue");
        await press(s.c, "Enter");
        await waitFile("the end of the rebase", () => !w.rebasing());
        await holds(s.c, "the outcome", outcomeShown(DONE(b, w.tip())));
        expect({ messages: messages(w), amended: g(w.repo, ["show", "refs/heads/main~1:own0.txt"]) }).toEqual({ messages: ["A", "B"], amended: "changed" });
      } finally {
        await end(s);
      }
    },
    caseTimeout(5),
  );

  test.skipIf(reason !== null)(
    "T045 FR-040 to FR-042: a Conflict stop shows the conflict row with the step, and the Conflicted section; Abort asks with Cancel focused and returns main to its old commit",
    async () => {
      const w = build("conflict", [{ "f.txt": "A\n" }, { "f.txt": "B\n" }]);
      const [a, b] = w.oids as [string, string];
      const s = await open("f023-conflict", w);
      try {
        await press(s.c, "ArrowDown", MOD.Alt);
        await todoIs(s, [[b, "pick"], [a, "pick"]]);
        await press(s.c, "Enter", MOD.Ctrl);
        await bandShows(s, "A rebase is in progress, with 1 conflicted file. Step 1 of 2.");
        await holds(s.c, "Resolve conflicts in the band", usable(buttonIn(BAND, "Resolve conflicts")));
        await showView(s, COMMIT_VIEW, "commit");
        await holds(s.c, "the Conflicted section", `[...document.querySelectorAll('[data-view="commit"] h2')].some((h) => h.checkVisibility() && h.textContent.trim().startsWith('Conflicted'))`);
        expect({ unmerged: g(w.repo, ["diff", "--name-only", "--diff-filter=U"]), rebasing: w.rebasing() }).toEqual({ unmerged: "f.txt", rebasing: true });
        // quickstart.md step 8 (T050).
        await toButton(s.c, buttonIn(BAND, "Abort rebase…"), "Abort rebase…");
        await press(s.c, "Enter");
        await holds(s.c, "the abort question with Cancel focused", `document.activeElement === ${buttonIn(DIALOG, "Cancel")}`);
        expect({ rebasing: w.rebasing(), tip: w.tip() }).toEqual({ rebasing: true, tip: b });
        await toButton(s.c, buttonIn(DIALOG, "Abort rebase"), "Abort rebase");
        await press(s.c, "Enter");
        await waitFile("the abort", () => !w.rebasing());
        expect({ tip: w.tip(), head: g(w.repo, ["symbolic-ref", "HEAD"]).trim(), status: g(w.repo, ["status", "--porcelain", "--untracked-files=no"]) }).toEqual({ tip: b, head: "refs/heads/main", status: "" });
      } finally {
        await end(s);
      }
    },
    caseTimeout(5),
  );

  test.skipIf(reason !== null)(
    "FR-044: Skip at a Conflict stop asks with Cancel focused, leaves the stopped commit out, and applies the rest of the commits",
    async () => {
      const w = build("skip", SKIP_FILES);
      const [a, b, c] = w.oids as [string, string, string];
      const s = await open("f023-skip", w);
      try {
        await press(s.c, "ArrowDown", MOD.Alt);
        await todoIs(s, [[b, "pick"], [a, "pick"], [c, "pick"]]);
        await press(s.c, "Enter", MOD.Ctrl);
        await bandShows(s, "A rebase is in progress, with 1 conflicted file. Step 1 of 3.");
        await toButton(s.c, buttonIn(BAND, "Skip…"), "Skip…");
        await press(s.c, "Enter");
        await holds(s.c, "the skip question with Cancel focused", `document.activeElement === ${buttonIn(DIALOG, "Cancel")}`);
        expect(await s.c.evaluate<string>(`${DIALOG}.textContent`)).toContain(`Skip leaves commit ${short(b)} out of the rebased branch.`);
        expect({ rebasing: w.rebasing(), tip: w.tip() }).toEqual({ rebasing: true, tip: c });
        await toButton(s.c, buttonIn(DIALOG, "Skip commit"), "Skip commit");
        await press(s.c, "Enter");
        await waitFile("the end of the rebase", () => w.tip() !== c && !w.rebasing());
        await holds(s.c, "the outcome", outcomeShown(DONE(c, w.tip())));
        await holds(s.c, "the end of the band", `${BAND} === null`);
        expect(skipped(w)).toEqual(SKIP_RESULT);
      } finally {
        await end(s);
      }
    },
    caseTimeout(5),
  );

  test.skipIf(reason !== null)(
    "T045 FR-037, SC-009: the window close of a running rebase asks first; Stay open keeps it running; Cancel stops the Git tree, and the band shows the real state without a rollback claim",
    async () => {
      const w = build("cancel", own(2));
      const [a, b] = w.oids as [string, string];
      const beats = join(w.repo, ".git", "beats");
      const size = () => (existsSync(beats) ? statSync(beats).size : 0);
      preCommit(w, `n=0\nwhile [ $n -lt ${HOLD_S} ]; do echo x >> .git/beats; sleep 1; n=$((n+1)); done\nexit 1`);
      const s = await open("f023-cancel", w);
      try {
        await press(s.c, "r");
        await todoIs(s, [[a, "reword"], [b, "pick"]]);
        await toField(s, `Message of ${short(a)}`);
        await s.c.send("Input.insertText", { text: "A reworded" });
        await until<string[]>(s.c, "no reason", REASONS, (v) => v.length === 0);
        await press(s.c, "Enter", MOD.Ctrl);
        await trust(s);
        await waitFile("the running hook", () => size() > 0);

        const title = await s.c.evaluate<string>("document.title");
        await use(findWindow(s.app.pid, title, MAX_WAIT_MS), closeWindow);
        await uia(s.app.pid, CLOSE_PROMPT, undefined, () => {});
        await uia(s.app.pid, "Interrupt and close", ControlType.Button, () => {});
        await uia(s.app.pid, "Stay open", ControlType.Button, invoke);
        const kept = size();
        await waitFile("a later beat of the hook after Stay open", () => size() > kept);

        await toButton(s.c, buttonIn(FOOTER, "Cancel"), "Cancel");
        await press(s.c, "Enter");
        await bandShows(s, "Git stopped the rebase");
        await holds(s.c, "no running operation", `!(${buttonIn(FOOTER, "Cancel")})`);
        // Msys programs can leave the parent chain of the app, so the beats of the hook also count.
        const rebases = () => descendants(s.app.pid).filter((p) => p.name.toLowerCase() === "git.exe" && /\srebase\s/.test(p.commandLine ?? ""));
        await waitFile("the end of each git rebase process", () => rebases().length === 0);
        const stopped = size();
        await Bun.sleep(QUIET_MS);
        expect(size()).toBe(stopped);
        const texts = await s.c.evaluate<string>(`(${BAND}?.textContent ?? '') + ' ' + ${FOOTER}.textContent`);
        console.log(`OBSERVATION ${TASK}: the texts after Cancel ${js(texts)}`);
        expect({ rollback: /roll(ed)?[ -]?back/i.test(texts), rebasing: w.rebasing(), tip: w.tip() }).toEqual({ rollback: false, rebasing: true, tip: b });
      } finally {
        await end(s);
      }
    },
    caseTimeout(5),
  );

  test.skipIf(reason !== null)(
    "T046 FR-012, constitution VI: CDP Input.imeSetComposition on the todo list starts no composition, and E, Alt+Down, and Ctrl+Enter arrive with isComposing false and act",
    async () => {
      const w = build("ime-list", own(2));
      const [a, b] = w.oids as [string, string];
      const s = await open("f023-ime-list", w);
      try {
        await s.c.evaluate(ARM);
        const down = (name: string, keyCode: number): ImeEvent => ({ type: "keydown", key: name, keyCode, isComposing: false, slot: "todo-list" });
        const during = async (what: string, act: () => Promise<void>) => {
          // CDP composes at the page caret, not at the focus. The caret stays in the History filter of `session`.
          await s.c.evaluate("(getSelection().removeAllRanges(), true)");
          await composition(s.c, "か");
          await act();
          const events = await imeEvents(s.c, what);
          await composition(s.c, "");
          return [...events, ...(await imeEvents(s.c, `${what}, after the composition ends`))];
        };
        expect(await during("E on the list", () => press(s.c, "e"))).toEqual([down("e", 0x45)]);
        await todoIs(s, [[a, "edit"], [b, "pick"]]);
        expect(await during("Alt+Down on the list", () => press(s.c, "ArrowDown", MOD.Alt))).toEqual([down("ArrowDown", 0x28)]);
        await todoIs(s, [[b, "pick"], [a, "edit"]]);
        expect(await during("Ctrl+Enter on the list", () => press(s.c, "Enter", MOD.Ctrl))).toEqual([down("Enter", 0x0d)]);
        await bandShows(s, `Stopped to edit ${short(a)} A. Step 2 of 2.`);
      } finally {
        await end(s);
      }
    },
    caseTimeout(5),
  );

  for (const kind of ["Reword", "group"] as const) {
    test.skipIf(reason !== null)(
      `T047 FR-013, FR-014, constitution VI: in the ${kind} message field Ctrl+Enter starts nothing during a composition, and starts the rebase after the text is committed`,
      async () => {
        const w = build(`ime-${kind}`, own(2));
        const [a, b] = w.oids as [string, string];
        const s = await open(`f023-ime-${kind}`, w);
        try {
          if (kind === "group") await press(s.c, "ArrowDown");
          await press(s.c, kind === "group" ? "s" : "r");
          await todoIs(s, kind === "group" ? [[a, "pick"], [b, "squash"]] : [[a, "reword"], [b, "pick"]]);
          await toField(s, kind === "group" ? "Message of the combined commit" : `Message of ${short(a)}`);
          await s.c.evaluate(ARM);
          await composition(s.c, "か");
          await until<string[]>(s.c, "the composing reason", REASONS, (v) => js(v) === js([COMPOSING]));
          await press(s.c, "Enter", MOD.Ctrl);
          const events = await imeEvents(s.c, `Ctrl+Enter during a composition in the ${kind} field`);
          expect({ started: events.some((e) => e.type === "compositionstart"), ended: events.some((e) => e.type === "compositionend"), enter: events.find((e) => e.key === "Enter")?.isComposing }).toEqual({ started: true, ended: false, enter: true });
          expect({ rebasing: w.rebasing(), tip: w.tip(), reasons: await s.c.evaluate<string[]>(REASONS) }).toEqual({ rebasing: false, tip: b, reasons: [COMPOSING] });

          // The composition text differs from the committed text. An early start would leave its text in the commit.
          await s.c.send("Input.insertText", { text: "かな" });
          await until<string[]>(s.c, "no reason", REASONS, (v) => v.length === 0);
          await press(s.c, "Enter", MOD.Ctrl);
          const after = await imeEvents(s.c, `Ctrl+Enter after the composition in the ${kind} field`);
          expect(after.find((e) => e.key === "Enter")?.isComposing).toBe(false);
          await waitFile("the end of the rebase", () => w.tip() !== b && !w.rebasing());
          expect(messages(w)).toEqual(kind === "group" ? ["かな"] : ["かな", "B"]);
        } finally {
          await end(s);
        }
      },
      caseTimeout(5),
    );
  }

  // This case starts no app. It proves with Git that the fixtures give the planned stops.
  test.skipIf(GIT === null)(
    "fixture: the swap of the conflict fixture stops at a conflict, a moved Edit commit keeps its old ID, and the own files of the other fixtures rebase without one",
    () => {
      const swap = (w: World, last = "pick") => {
        const todo = join(w.repo, ".git", "swap-todo");
        writeFileSync(todo, w.oids.toReversed().map((oid, i) => `${i === 0 ? "pick" : last} ${oid}\n`).join(""));
        ownedGit(GIT!, FIXTURE_ROOT, w.repo, ["-c", `sequence.editor=cp '${todo.replaceAll("\\", "/")}'`, "rebase", "-i", w.base], { allowExit: [0, 1] });
        return { rebasing: w.rebasing(), unmerged: g(w.repo, ["diff", "--name-only", "--diff-filter=U"]) };
      };
      expect(swap(build("proof-conflict", [{ "f.txt": "A\n" }, { "f.txt": "B\n" }]))).toEqual({ rebasing: true, unmerged: "f.txt" });
      // `swap` reverses the list: B, A, C.
      const skip = build("proof-skip", SKIP_FILES);
      const [a, b, c] = skip.oids as [string, string, string];
      expect(swap({ ...skip, oids: [c, a, b] })).toEqual({ rebasing: true, unmerged: "f.txt" });
      g(skip.repo, ["rebase", "--skip"]);
      expect({ rebasing: skip.rebasing(), ...skipped(skip) }).toEqual({ rebasing: false, ...SKIP_RESULT });
      expect(swap(build("proof-own", own(2)))).toEqual({ rebasing: false, unmerged: "" });
      // The T046 band text names the old ID of the moved Edit commit.
      const moved = build("proof-edit", own(2));
      expect(swap(moved, "edit")).toEqual({ rebasing: true, unmerged: "" });
      expect({ stopped: g(moved.repo, ["rev-parse", "REBASE_HEAD"]), rewritten: g(moved.repo, ["rev-parse", "HEAD"]) !== moved.oids[0] }).toEqual({ stopped: moved.oids[0]!, rewritten: true });
    },
    60_000,
  );
});
