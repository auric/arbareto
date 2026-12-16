// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T064 and the research.md R15 case of T060: the stash budgets B1 to B8 and SC-009e (plan.md "Budgets") in the packaged app-folder copy (`ARBARETO_APP_DIR`). `Local: Windows`, `Local: package`.
// The cases drive the page through the WebView2 CDP endpoint and UI Automation patterns. They send no OS input, never move the pointer, and never take the foreground.
// Page timing: from the `timeStamp` of the input event to the first animation frame whose page holds the result (as 011 T020). B7 starts at the page time of the last `read_refs` reply before the send of the painted `read_stashes` (stash-perf-start.ts). B8 runs from the `open_history` send to the `arbareto:history-painted` mark.
// Each series starts a new app session. Its first sample is the cold run, the second sample is the warm-up run, and the next RUNS samples count. B8 takes one A session and one B session for its cold pair.
// The cold budget is 2 times the warm budget (B2: 2 times the p95 budget). The warm-up run counts for the every-run bound, never for the median.
// Input latency (Event Timing), renderer long tasks, CPU seconds of the owned Job, and process-tree private bytes are records without a budget (constitution VII).
// The app reads outside Git changes again only on a focused poll or F5 (watch.ts, requests.ts). So each outside Git change is followed by F5 through CDP.
// M and H200K build inside the fixture root of this file. No case calls the cache functions of perf-fixtures.ts.
// The WSL cases are records without a budget. They run only when `ARBARETO_WSL_DISTRO` names `Ubuntu-26.04`, and alone on the host. `Local: WSL`.
// Control: set B2_P95_MS to 1 in a scratch copy; the P1 case must fail.

import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { basename, dirname, join } from "node:path";
import { fixtureDir, FIXTURE_ROOT, removeTree, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { sha256 } from "../git/git-oracle";
import { buildLargeRepo, H200K } from "../git/history-fixtures";
import type { GitHost } from "../git/remote-fixtures";
import { processCreationTime, terminateRecorded, type JobAccounting } from "../git/win32";
import { printOrigin } from "../origin";
import { distroGitHost, sh } from "../wsl/fixtures";
import { missingCapability, uncPath, useWslFolder, wslExec, wslHost, type WslHost } from "../wsl/wsl-host";
import { connectPage, freePort, IPC_ORIGIN, MOD, watchIpc, type Cdp, type IpcCall, type IpcLog, type IpcTiming } from "./cdp";
import { EVENT_THRESHOLD_MS, eventTimingPage, keyDurations } from "./event-timing";
import { appEnv, descendants, findInstalledApp, HISTORY_VIEW, powershellJson, PROBE_TIMEOUT_MS, processRecords, readAppFolder, SETTLED, startInstalledApp, WAIT_MS, waitExit, type OwnedProcess } from "./installed-app";
import { buildPerfRepo, PERF_M } from "./perf-fixtures";
import { appCopy } from "./stash-app";
import { b7Start, type IpcRecord } from "./stash-perf-start";
import { bulkRepo, copyRepo, datedEntry, gitText, parseStashList, PERF_BRANCH, restorePerf, sleepHooks, STASH_LIST, stashRows, stateOf, underRoot, wideRepo, windowsRun, type DatedEntry, type GitRun, type PerfState, type StashRow } from "./stash-fixture";
import { close, ControlType, find, invoke, MAX_CALL_MS, MAX_WAIT_MS, setValue, showContextMenu, UiaError, type Element } from "./uia";

for (const helper of ["./cdp.ts", "./uia.ts", "./installed-app.ts", "./event-timing.ts", "./perf-fixtures.ts", "./stash-app.ts", "./stash-fixture.ts", "../git/history-fixtures.ts", "../git/win32.ts", "../wsl/wsl-host.ts", "../wsl/fixtures.ts", "./stash-perf-start.ts"]) printOrigin(helper, import.meta.dir);
// The package under test holds these sources. The `ORIGIN` line of `findInstalledApp` names the app-folder binary and its SHA-256.
for (const source of ["../../src/frontend/stash/StashesGroup.tsx", "../../src/frontend/stash/StashActions.tsx", "../../src/frontend/stash/StashPanel.tsx", "../../src/frontend/stash/StashDetails.tsx", "../../src/frontend/stash/texts.ts", "../../src/frontend/state/requests.ts", "../../src/frontend/app/Workbench.tsx"]) printOrigin(source, import.meta.dir);

const TASK = "T064";
const STEP_MS = MAX_WAIT_MS + MAX_CALL_MS;
const caseTimeout = (steps: number, extraMs = 0) => steps * STEP_MS + 2 * PROBE_TIMEOUT_MS + 2 * WAIT_MS + extraMs;
// Plan.md "Budgets": 10 warm runs and 1 warm-up run per budget, plus one cold run.
const RUNS = 10;
// Plan.md "Budgets" (decision 2026-12-08): the WSL times of B3 and B4 take 1 warm-up run and 3 runs.
const WSL_RUNS = 3;
// SC-009a: 20 right-click opens and 20 Shift+F10 opens on distinct rows.
const OPENS = 20;
// Each page step waits at most this long. A step past it fails the case.
const STEP_LIMIT_MS = 60_000;
const OPEN_WAIT_MS = 300_000;
const ACTION_WAIT_MS = 30_000;
// The build of M or H200K, and the copy of M, in a case that needs them.
const FIXTURE_MS = 30 * 60_000;
const IDLE_POLL_MS = 10;
// SC-009e: at least 20 inputs per run. The probe sends one input to the History filter every PROBE_INTERVAL_MS.
const MIN_INPUTS = 20;
const PROBE_INTERVAL_MS = 2;
// One menu walk ends after this many presses.
const WALK = 12;
// Plan.md "Budgets" B2 and B7: 200 entries. Research.md R15: 10,000 entries.
const BULK = 200;
const LARGE = 10_000;
// Plan.md "Budgets" B1 to B4: M with 100 changed files, 50 of them staged.
const CHANGES = 100;
// Plan.md "Budgets" B8: the stash is 1 day old.
const DAY_S = 86_400;
const WSL_DISTRO = "Ubuntu-26.04";
const WSL_GLOBAL = "[user]\n\tname = Arbareto Fixture\n\temail = fixture@arbareto.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n";
const WSL_CALL_MS = 300_000;

// ---- Budgets (plan.md "Budgets", fixed on 2026-12-04 before any measurement) ----

const B1_MEDIAN_MS = 100;
const B2_P95_MS = 100;
const B2_MAX_MS = 500;
const B3_MEDIAN_MS = 300;
const B3_MAX_MS = 500;
const B4_MEDIAN_MS = 1_500;
const B4_MAX_MS = 3_000;
const B5_LIST_MS = 300;
const B5_DIFF_MS = 150;
const B6_STOP_MS = 1_000;
const B6_OUTCOME_MS = 5_000;
const B7_MEDIAN_MS = 150;
const B7_MAX_MS = 300;
const B8_MEDIAN_MS = 40;
const B8_MAX_MS = 100;
const COLD_FACTOR = 2;
// SC-009e (001 SC-005 targets).
const INPUT_P95_MS = 100;
const INPUT_MAX_MS = 500;

// ---- App texts (plan.md "Texts", word for word; the source of each other value is named) ----

const n = (count: number) => count.toLocaleString("en-US");
const files = (count: number) => (count === 1 ? "1 file" : `${n(count)} files`);
const T = {
  stashButton: "Stash changes",
  heading: "Stashes",
  apply: "Apply",
  pop: "Pop",
  branch: "Create branch from stash…",
  applyTitle: (selector: string) => `Apply ${selector}`,
  popTitle: (selector: string) => `Pop ${selector}`,
  branchTitle: (selector: string) => `Create branch from ${selector}`,
  dropTitle: (selector: string) => `Drop ${selector}?`,
  dropButton: "Drop stash",
  pending: "Arbareto reads the Git facts.",
  working: "Working-file changes",
  reconciling: "Checking the result…",
  stashed: (selector: string, shortId: string) => `Stashed as ${selector} (${shortId}).`,
  applied: (selector: string, count: number) => `Applied ${selector}: ${files(count)} changed. The entry stays in the list.`,
  popped: (selector: string, count: number) => `Popped ${selector}: ${files(count)} changed. The entry left the list.`,
  branched: (branch: string, shortId: string, selector: string) => `Created ${branch} at ${shortId} and applied ${selector}. The entry left the list.`,
  dropped: (selector: string, shortId: string) => `Dropped ${selector} (${shortId}).`,
};
// src/frontend/app/RepositorySwitcher.tsx `OPEN_FOLDER`.
const OPEN_FOLDER = "Open folder… (Ctrl+O)";
// src-tauri/src/dialogs.rs `TRUST_INSTRUCTION` and its approve button.
const TRUST_MAIN = "Do you trust this repository?";
const TRUST = "Trust";
// 001 plan.md "History graph design": a short ID is the first 12 hex digits.
const short = (oid: string) => oid.slice(0, 12);

// ---- CDP keys (as remote-delete-perf.test.ts) ----

const KEYS: Record<string, { key: string; code: string; vk: number; text?: string }> = {
  Enter: { key: "Enter", code: "Enter", vk: 0x0d, text: "\r" },
  Escape: { key: "Escape", code: "Escape", vk: 0x1b },
  Delete: { key: "Delete", code: "Delete", vk: 0x2e },
  Backspace: { key: "Backspace", code: "Backspace", vk: 0x08 },
  Home: { key: "Home", code: "Home", vk: 0x24 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", vk: 0x26 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", vk: 0x28 },
  F5: { key: "F5", code: "F5", vk: 0x74 },
  F10: { key: "F10", code: "F10", vk: 0x79 },
  x: { key: "x", code: "KeyX", vk: 0x58, text: "x" },
};
const MODIFIER_KEYS = [
  { bit: MOD.Alt, key: "Alt", code: "AltLeft", vk: 0x12 },
  { bit: MOD.Ctrl, key: "Control", code: "ControlLeft", vk: 0x11 },
  { bit: MOD.Shift, key: "Shift", code: "ShiftLeft", vk: 0x10 },
];
async function press(c: Cdp, name: string, modifiers = 0): Promise<void> {
  const k = KEYS[name];
  if (k === undefined) throw new Error(`no key ${JSON.stringify(name)}`);
  const held = MODIFIER_KEYS.filter((m) => modifiers & m.bit);
  // A key with text and no modifier goes as `keyDown`, so Chromium also fires the activation of a focused button.
  const typed = k.text !== undefined && modifiers === 0;
  for (const m of held) await c.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: m.key, code: m.code, windowsVirtualKeyCode: m.vk, modifiers });
  await c.send("Input.dispatchKeyEvent", { type: typed ? "keyDown" : "rawKeyDown", key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, modifiers, ...(typed ? { text: k.text, unmodifiedText: k.text } : {}) });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, modifiers });
  for (const m of held.toReversed()) await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: m.key, code: m.code, windowsVirtualKeyCode: m.vk, modifiers: 0 });
}

const js = (value: unknown) => JSON.stringify(value);
const r1 = (x: number) => Math.round(x * 10) / 10;
const median = (xs: number[]) => {
  const s = xs.toSorted((a, b) => a - b);
  return s.length % 2 === 1 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
// 001 plan.md "Responsiveness metrics": the nearest-rank p95.
const p95 = (xs: number[]) => xs.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(0.95 * xs.length) - 1)]!;
const tagOf = (run: number) => (run < 0 ? "cold" : run === 0 ? "warm-up" : `run ${run}`);

// ---- Page expressions (as stash-packaged.test.ts) ----

const open = (selector: string) => `[...document.querySelectorAll(${js(selector)})].filter((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))`;
const DIALOG = `${open("[role=alertdialog]")}[0]`;
const dialogTitle = `(${DIALOG})?.querySelector('[data-slot=dialog-title]')?.textContent ?? null`;
const MENU = `${open("[role=menu]")}[0]`;
const POPOVER = `${open("[data-slot=popover-content]")}[0]`;
// Base UI 1.9.0 `PopoverTitle` renders an `h2`.
const popoverTitle = `(${POPOVER})?.querySelector('h2')?.textContent ?? null`;
const POPOVER_FIELD = `(${POPOVER})?.querySelector('input:not([type=checkbox])') ?? null`;
// confirm-popover.tsx: the confirm button carries `aria-keyshortcuts` of `KEYS.primary`.
const POPOVER_CONFIRM = `((${POPOVER})?.querySelector('button[aria-keyshortcuts="Control+Enter"]') ?? null)`;
const DROP_BUTTON = `([...((${DIALOG})?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === ${js(T.dropButton)}) ?? null)`;
const nothingOpen = `${open("[role=menu]")}.length === 0 && ${open("[role=alertdialog]")}.length === 0 && ${open("[data-slot=popover-content]")}.length === 0`;
const FOCUSED_ITEM = `document.activeElement?.closest('[role=menuitem]')?.querySelector('[data-slot=menu-label]')?.textContent ?? null`;
const footer = `document.querySelector('[data-slot=status-region] footer')`;
const statusTexts = `[...((${footer})?.querySelectorAll('[role=status]') ?? [])].map((e) => e.textContent.trim())`;
// OperationStatus.tsx: the workbench notice is the first footer status element, the one without a tabindex. The operation line has tabindex -1.
const NOTICE = `((${footer})?.querySelector('span[role=status]:not([tabindex])')?.textContent ?? '').trim()`;
const statusText = `((${footer})?.querySelector('span[role=status][tabindex="-1"]')?.textContent ?? '')`;
const cancelButton = `[...((${footer})?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Cancel')`;
const enabled = (button: string) => `(!!(${button}) && !(${button}).disabled && (${button}).getAttribute('aria-disabled') !== 'true')`;
const GROUP_ROOT = `document.querySelector('[data-slot=stashes-group]')`;
const GROUP_HEADING = `((${GROUP_ROOT})?.querySelector('button')?.getAttribute('aria-label') ?? null)`;
const LISTBOX = `document.querySelector('[data-slot=stashes-group] [role=listbox]')`;
const ACTIVE_ROW = `document.getElementById((${LISTBOX})?.getAttribute('aria-activedescendant') ?? '')`;
// Plan.md "Texts" row name: `{selector}, {message}, commit {commit ID}, {absolute date}`.
const selectedIs = (k: number) => `((${ACTIVE_ROW})?.getAttribute('aria-selected') === 'true' && ((${ACTIVE_ROW})?.getAttribute('aria-label') ?? '').startsWith(${js(`stash@{${k}}, `)}))`;
const rowPrefix = (r: StashRow) => `${r.selector}, ${r.message}, commit ${r.oid}, `;
// StashesGroup.tsx `VIRTUAL_MIN`: a list with more rows mounts only a window of options in a `role=presentation` element. Each option then carries `aria-posinset` and `aria-setsize`.
const VIRTUAL_MIN = 200;
const virtualList = (rows: readonly StashRow[]) => rows.length > VIRTUAL_MIN;
// R15: a check that runs in each frame reads the heading count, the first row, and the last row, never every row.
// A virtual list keeps the active row mounted (row 0 without a selection), so its first option must be row 1 of the whole list. Its last row need not be mounted.
function groupShows(rows: readonly StashRow[]): string {
  const head = `(${GROUP_HEADING}) === ${js(`${T.heading}, ${rows.length}`)}`;
  if (rows.length === 0) return head;
  if (virtualList(rows))
    return `${head} && (() => { const e = (${LISTBOX})?.querySelector('[role=option]') ?? null; return e?.getAttribute('aria-posinset') === '1' && e.getAttribute('aria-setsize') === ${js(String(rows.length))} && (e.getAttribute('aria-label') ?? '').startsWith(${js(rowPrefix(rows[0]!))}); })()`;
  const row = (child: string, r: StashRow) => `(() => { const e = (${LISTBOX})?.${child} ?? null; return e?.getAttribute('role') === 'option' && (e.getAttribute('aria-label') ?? '').startsWith(${js(rowPrefix(r))}); })()`;
  return `${head} && ${row("firstElementChild", rows[0]!)} && ${row("lastElementChild", rows.at(-1)!)}`;
}
// StashesGroup.tsx: the row children are the icon, then the selector and message spans (as stash-packaged.test.ts `GROUP_ROWS`).
const GROUP_ROWS = `[...document.querySelectorAll('[data-slot=stashes-group] [role=option]')].map((r) => { const s = r.querySelectorAll(':scope > span'); return { selector: s[0]?.textContent ?? null, message: s[1]?.textContent ?? null, label: r.getAttribute('aria-label'), posinset: r.getAttribute('aria-posinset'), setsize: r.getAttribute('aria-setsize') }; })`;
const PANEL = `(document.querySelector('[data-slot=stash-panel]')?.closest('section') ?? null)`;
const PANEL_FIELD = `document.querySelector('[data-slot=stash-panel] textarea')`;
const STASH_BUTTON = `((${PANEL})?.querySelector('[data-slot=panel-foot] button[aria-keyshortcuts="Control+Enter"]') ?? null)`;
const PANEL_REASON = `(() => { const id = (${STASH_BUTTON})?.getAttribute('aria-describedby'); return id ? (document.getElementById(id)?.textContent ?? null) : null; })()`;
const TOOLBAR_STASH = `document.querySelector(${js(`[data-section=header] button[aria-label="${T.stashButton}"]`)})`;
const DETAILS_TITLE = `(document.querySelector('[data-slot=stash-details]')?.querySelector('h2')?.textContent ?? null)`;
const FILTER_FIELD = `document.querySelector(${js('input[aria-label="Filter commit messages"]')})`;
// Workbench.tsx: one `arbareto:history-painted` mark for each History-ready frame.
const PAINTED = `performance.getEntriesByName('arbareto:history-painted')`;
const HISTORY_PAINTED = `${PAINTED}.length > 0`;
// An outcome text in a footer status cell that changed after `arm`.
const outcomeIs = (text: string) => `[...((${footer})?.querySelectorAll('[role=status]') ?? [])].some((e) => e.textContent.trim() === ${js(text)} && window.__t064.changed.has(e))`;
const outcomeMatches = (re: RegExp) => `[...((${footer})?.querySelectorAll('[role=status]') ?? [])].some((e) => new RegExp(${js(re.source)}).test(e.textContent.trim()) && window.__t064.changed.has(e))`;
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// The new entry ID is unknown before the run, so the page check takes the fixed text around it. The case compares the whole text with Git's read-back after the run.
const STASHED = new RegExp(`^${escaped(T.stashed("stash@{0}", "\0")).replace("\0", "[0-9a-f]{12}")}$`);
// B6 (as history-revert-perf.test.ts): the reconcile text, or the end of the run.
const ended = `!(${cancelButton}) && ${statusText} !== ''`;
const stopped = `${statusText} === ${js(T.reconciling)} || ${ended}`;

const FACTS = `(() => {
  const text = (e) => (e?.textContent ?? '').trim().slice(0, 300);
  const a = document.activeElement;
  return { active: a === null ? null : (a.getAttribute('aria-label') ?? a.tagName + ' ' + text(a).slice(0, 60)), status: text(document.querySelector('[data-slot=status-region] footer')), heading: ${GROUP_HEADING}, menus: [...document.querySelectorAll('[role=menu]')].map(text), dialogs: [...document.querySelectorAll('[role=alertdialog]')].map(text), popovers: [...document.querySelectorAll('[data-slot=popover-content]')].map(text) };
})()`;

// ---- Page timing (the 011 T020 `arm`, with absolute page times) ----

// `arm` records the `timeStamp` of the next `kind` event, or the arm time for a null `kind`, and the page time at which each check first holds in an animation frame callback.
// A check that holds at `arm`, an event before `arm`, or a check before the event gives `ok: false`. The end calls the CDP binding DONE_BINDING.
// `changed` holds each `role=status` cell of the status region that changed after `arm`.
// With `probe`, the first `run_workbench` send after `arm` moves the focus to the History filter in a later task, and a focus loss of the filter puts it back, until the end.
// The fetch patch records each IPC call as [command, send time, reply time]. A `read_stashes` reply adds its entry OIDs, or 'none' for a reply that requests.ts `isStashList` rejects, and the parse time. Tauri 2.12.5 `scripts/ipc-protocol.js` sends each call as a POST through the global `fetch` (history-revert-perf.test.ts T075).
const DONE_BINDING = "__t064Done";
const PAGE = `(() => {
  if (window.__t064 !== undefined) return true;
  ${eventTimingPage("__t064")}
  window.__t064Keys = [];
  window.__t064Probe = [];
  addEventListener('keydown', (e) => { window.__t064Keys.push(e.timeStamp); if (e.target === ${FILTER_FIELD}) window.__t064Probe.push(e.timeStamp); }, { capture: true });
  window.__t064Long = [];
  new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__t064Long.push([e.startTime, e.duration]); }).observe({ type: 'longtask' });
  window.__t064Ipc = [];
  const f = window.fetch;
  window.fetch = function (input, init) {
    const url = input instanceof Request ? input.url : String(input);
    const sent = performance.now();
    const p = f.apply(this, arguments);
    if (init?.method === 'POST' && url.startsWith(${js(`${IPC_ORIGIN}/`)})) {
      const e = [decodeURIComponent(new URL(url).pathname.slice(1)), sent, null];
      window.__t064Ipc.push(e);
      p.then((r) => {
        e[2] = performance.now();
        if (e[0] !== 'read_stashes') return;
        e.push(null, null);
        r.clone().text().then((t) => {
          const t0 = performance.now();
          let b = null;
          try { b = JSON.parse(t); } catch {}
          const x = b?.result;
          e[3] = b?.state === 'succeeded' && x !== null && typeof x === 'object' && Array.isArray(x.entries) && typeof x.complete === 'boolean' && x.views !== null && typeof x.views === 'object' ? x.entries.map((y) => y.oid) : 'none';
          e[4] = performance.now() - t0;
        }, () => {});
      }, () => {});
      if (e[0] === 'run_workbench') window.__t064.probeStart();
    }
    return p;
  };
  window.__t064 = {
    changed: new Set(),
    observer: null,
    value: null,
    probe: null,
    onFocusOut: null,
    probeStart() {
      if (this.probe !== 'armed') return;
      this.probe = 'on';
      const keep = () => { const f = ${FILTER_FIELD}; if (this.probe === 'on' && f !== null && document.activeElement !== f) f.focus(); };
      this.onFocusOut = (e) => { if (e.target === ${FILTER_FIELD}) setTimeout(keep, 0); };
      addEventListener('focusout', this.onFocusOut, { capture: true });
      setTimeout(keep, 0);
    },
    stopProbe() {
      if (this.onFocusOut !== null) removeEventListener('focusout', this.onFocusOut, { capture: true });
      this.onFocusOut = null;
      this.probe = null;
    },
    arm(checks, limit, kind, probe) {
      const armed = performance.now();
      let start = kind === null ? armed : null;
      const onInput = (e) => { if (start === null) start = e.timeStamp; };
      if (kind !== null) addEventListener(kind, onInput, { capture: true });
      this.stopProbe();
      this.probe = probe ? 'armed' : null;
      this.changed = new Set();
      this.observer?.disconnect();
      const region = document.querySelector('[data-slot=status-region]');
      this.observer = new MutationObserver((records) => { const add = (e) => { if (e) this.changed.add(e); }; for (const r of records) { add((r.target.nodeType === 1 ? r.target : r.target.parentElement)?.closest('[role=status]')); for (const n of r.addedNodes) { if (n.nodeType !== 1) continue; add(n.closest('[role=status]')); n.querySelectorAll('[role=status]').forEach(add); } } });
      if (region !== null) this.observer.observe(region, { subtree: true, childList: true, characterData: true });
      window.__t064Keys = [];
      window.__t064Probe = [];
      window.__t064Events = [];
      const done = checks.map(() => null);
      this.value = null;
      const end = (ok, why) => {
        if (kind !== null) removeEventListener(kind, onInput, { capture: true });
        this.observer?.disconnect();
        this.stopProbe();
        const valid = ok && start !== null && start >= armed && done.every((t) => t !== null && t >= start);
        this.value = { ok: valid, why: valid ? null : why ?? 'the event time lies before arm or after a check', armed, start, done };
        if (typeof window.${DONE_BINDING} === 'function') window.${DONE_BINDING}('');
      };
      const held = checks.findIndex((check) => check());
      if (held >= 0) { end(false, 'check ' + held + ' held before the event'); return true; }
      const step = () => {
        const now = performance.now();
        if (start !== null) checks.forEach((check, i) => { if (done[i] === null && check()) done[i] = now; });
        if (start !== null && done.every((t) => t !== null)) return end(true);
        if (now - (start ?? armed) > limit) return end(false, start === null ? 'no input event within the limit' : 'a check did not hold within the limit');
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
      return true;
    },
  };
  return true;
})()`;

// A check is one JavaScript expression. A fragment that does not parse fails the whole CDP evaluate, so each check parses in Bun first.
function parses(check: string): string {
  try {
    new Function(`return (${check});`);
  } catch (e) {
    throw new Error(`a page check does not parse (${(e as Error).message}): ${check}`);
  }
  return check;
}

async function until<T>(c: Cdp, what: string, expression: string, done: (value: T) => boolean, ms = STEP_LIMIT_MS): Promise<T> {
  const value = await c.poll<T>(expression, done, ms);
  if (!done(value)) throw new Error(`${what} did not happen within ${ms} ms: ${js(value)} ${js(await c.evaluate<unknown>(FACTS).catch((e) => String(e)))}`);
  return value;
}
async function focusOn(c: Cdp, expression: string, what: string): Promise<void> {
  await until<boolean>(c, `${what} shows`, `!!(${expression})`, (v) => v, ACTION_WAIT_MS);
  await c.evaluate(`(${expression}).scrollIntoView({ block: 'nearest' }); (${expression}).focus(); true`);
  await until<boolean>(c, `${what} has focus`, `document.activeElement === (${expression})`, (v) => v);
}
const clearFilter = (c: Cdp) => c.evaluate(`(() => { const f = ${FILTER_FIELD}; if (f && f.value !== '') { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(f, ''); f.dispatchEvent(new Event('input', { bubbles: true })); } return true; })()`);

// ---- Records: one line for each run and one record line for each series ----

type Step = { start: number; done: number[]; long: number[]; inputs: (number | null)[]; probes: (number | null)[]; ipc: IpcRecord[]; cpu: number; bytes: number };
type Sample = { ms: number; cpu: number; bytes: number; long: number[]; inputs: (number | null)[] };
// `runs[0]` is the warm-up run.
type Rec = { cold: Sample | null; runs: Sample[] };
type Budget = { median?: number; p95?: number; max?: number; cold: number };
const sampleOf = (step: Step, ms: number): Sample => ({ ms, cpu: step.cpu, bytes: step.bytes, long: step.long, inputs: step.inputs });

function add(recs: Map<string, Rec>, name: string, run: number, x: Sample): void {
  const r = recs.get(name) ?? { cold: null, runs: [] };
  recs.set(name, r);
  if (run < 0) r.cold = x;
  else r.runs.push(x);
  console.log(`RUN ${TASK} ${name} ${tagOf(run)}: ${r1(x.ms)} ms, CPU ${x.cpu.toFixed(3)} s, private bytes ${x.bytes}, long tasks ${js(x.long.map(r1))}, inputs ${js(x.inputs)}`);
}

// The median and p95 take the counted runs. The every-run max takes the warm-up run too. A null budget, or `enforce` false, gives no failure.
function report(name: string, r: Rec | undefined, budget: Budget | null, counted: number, enforce: boolean): string[] {
  if (r === undefined) return [`${name}: no run`];
  const xs = r.runs.slice(1).map((x) => x.ms);
  const all = r.runs.map((x) => x.ms);
  const samples = [...(r.cold === null ? [] : [r.cold]), ...r.runs];
  const m = xs.length === 0 ? NaN : median(xs);
  const q = xs.length === 0 ? NaN : p95(xs);
  const max = all.length === 0 ? NaN : Math.max(...all);
  const fails: string[] = [];
  if (budget !== null) {
    if (xs.length !== counted) fails.push(`${xs.length} counted runs, not ${counted}`);
    if (budget.median !== undefined && !(m <= budget.median)) fails.push(`median ${r1(m)} ms above ${budget.median} ms`);
    if (budget.p95 !== undefined && !(q <= budget.p95)) fails.push(`p95 ${r1(q)} ms above ${budget.p95} ms`);
    if (budget.max !== undefined && !(max <= budget.max)) fails.push(`max ${r1(max)} ms above ${budget.max} ms`);
    if (r.cold === null || !(r.cold.ms <= budget.cold)) fails.push(`cold ${r.cold === null ? "none" : r1(r.cold.ms)} ms above ${budget.cold} ms`);
  }
  const inputs = samples.flatMap((x) => x.inputs).map((d) => d ?? EVENT_THRESHOLD_MS);
  const long = samples.flatMap((x) => x.long);
  const cpu = samples.map((x) => x.cpu);
  const verdict = budget === null ? "record" : fails.length === 0 ? "pass" : `fail (${fails.join("; ")})`;
  console.log(
    `RECORD ${TASK} ${name}: median ${r1(m)} ms, p95 ${r1(q)} ms, max ${r1(max)} ms, cold ${r.cold === null ? "none" : `${r1(r.cold.ms)} ms`}, verdict ${verdict}${enforce ? "" : " (record only)"}, budget ${js(budget)}; ` +
      `input latency ${inputs.length} keys, p95 ${inputs.length === 0 ? "none" : `${p95(inputs)} ms`}, max ${inputs.length === 0 ? "none" : `${Math.max(...inputs)} ms`} (${EVENT_THRESHOLD_MS} ms for a key below the Event Timing threshold); ` +
      `long tasks ${long.length}, max ${long.length === 0 ? "none" : `${r1(Math.max(...long))} ms`}; CPU s median ${cpu.length === 0 ? "none" : median(cpu).toFixed(3)}, max ${cpu.length === 0 ? "none" : Math.max(...cpu).toFixed(3)}; private bytes max ${samples.length === 0 ? "none" : Math.max(...samples.map((x) => x.bytes))}`,
  );
  return enforce && budget !== null ? fails.map((f) => `${name}: ${f}`) : [];
}

// SC-009e: each run gets at least MIN_INPUTS probe inputs with p95 at most INPUT_P95_MS and max at most INPUT_MAX_MS.
function inputsVerdict(name: string, runs: { tag: string; probes: (number | null)[] }[]): string[] {
  const fails: string[] = [];
  const rows = runs.map((r) => {
    const d = r.probes.map((x) => x ?? EVENT_THRESHOLD_MS);
    const row = { tag: r.tag, inputs: d.length, p95: d.length === 0 ? null : p95(d), max: d.length === 0 ? null : Math.max(...d) };
    if (d.length < MIN_INPUTS || (row.p95 ?? 0) > INPUT_P95_MS || (row.max ?? 0) > INPUT_MAX_MS) fails.push(`${name} ${r.tag}: ${js(row)}`);
    return row;
  });
  console.log(`RECORD ${TASK} ${name}: ${js(rows)}, verdict ${fails.length === 0 ? "pass" : "fail"} (at least ${MIN_INPUTS} inputs, p95 at most ${INPUT_P95_MS} ms, max at most ${INPUT_MAX_MS} ms in each run)`);
  return fails;
}

// The tree rule of tests/windows/measure-ram-split.ps1: a child starts after its parent. Get-Process gives PrivateMemorySize64 (remote-delete-perf.test.ts `usage`).
function privateBytes(rootPid: number): number {
  return powershellJson(`$all = Get-CimInstance Win32_Process
$tree = [System.Collections.Generic.List[object]]::new(); $root = $all | Where-Object ProcessId -eq ${rootPid}
if ($root) { $tree.Add($root) }
for ($i = 0; $i -lt $tree.Count; $i++) { $p = $tree[$i]; $all | Where-Object { $_.ParentProcessId -eq $p.ProcessId -and $_.ProcessId -ne $p.ProcessId -and $_.CreationDate -ge $p.CreationDate } | ForEach-Object { $tree.Add($_) } }
$bytes = [int64]0
foreach ($p in $tree) { $gp = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue; if ($gp) { $bytes += [int64]$gp.PrivateMemorySize64 } }
ConvertTo-Json -Compress -InputObject $bytes`) as number;
}
const cpuSeconds = (before: JobAccounting, after: JobAccounting) => (after.userMs + after.kernelMs - before.userMs - before.kernelMs) / 1000;

type RunReply = { state: string; code?: string; result?: { changed?: { count?: number } } };

// ---- Action forms of B1, B3, B4, and B6 ----

type Act = {
  key: "stash" | "apply" | "pop" | "drop" | "branch";
  name: string;
  // The repository state before each run.
  state: PerfState;
  // The B6 hook that the run starts (research.md R16).
  hook: "index" | "ref";
  // The menu item of the B1 input. Drop takes Del, and Stash takes the toolbar Stash button.
  item: string | null;
  // B1: the busy state, or the reviewed state in the same frame. B3: the review or refusal. `ready`: the review that B4 needs.
  busy: string;
  reviewed: string;
  ready: string;
  confirm: string;
  outcome(e: DatedEntry): string;
};
const popoverIs = (title: string) => `(${popoverTitle}) === ${js(title)}`;
const dropIs = `(${dialogTitle}) === ${js(T.dropTitle("stash@{0}"))}`;
const ACTS: Act[] = [
  {
    key: "stash",
    name: "Stash",
    state: "changes",
    hook: "index",
    item: null,
    busy: `!!(${STASH_BUTTON})`,
    reviewed: `!!(${STASH_BUTTON}) && ${PANEL_REASON} !== ${js(T.pending)}`,
    ready: enabled(STASH_BUTTON),
    confirm: STASH_BUTTON,
    outcome: () => outcomeMatches(STASHED),
  },
  ...(["apply", "pop"] as const).map(
    (key): Act => ({
      key,
      name: key === "apply" ? "Apply" : "Pop",
      state: "entry",
      hook: "index",
      item: key === "apply" ? T.apply : T.pop,
      busy: popoverIs((key === "apply" ? T.applyTitle : T.popTitle)("stash@{0}")),
      reviewed: `${popoverIs((key === "apply" ? T.applyTitle : T.popTitle)("stash@{0}"))} && (${enabled(POPOVER_CONFIRM)} || !!(${POPOVER})?.querySelector('[role=alert]'))`,
      ready: `${popoverIs((key === "apply" ? T.applyTitle : T.popTitle)("stash@{0}"))} && ${enabled(POPOVER_CONFIRM)}`,
      confirm: POPOVER_CONFIRM,
      // stash.ts `changedPaths`: from a clean tree, each changed path of W gets a new status record.
      outcome: () => outcomeIs((key === "apply" ? T.applied : T.popped)("stash@{0}", CHANGES)),
    }),
  ),
  {
    key: "drop",
    name: "Drop",
    state: "entry",
    hook: "ref",
    item: null,
    // T093: Del shows the pending notice at once.
    busy: `${NOTICE} === ${js(T.pending)} || ${dropIs}`,
    reviewed: dropIs,
    ready: `${dropIs} && ${enabled(DROP_BUTTON)}`,
    confirm: DROP_BUTTON,
    outcome: (e) => outcomeIs(T.dropped("stash@{0}", short(e.w))),
  },
  {
    key: "branch",
    name: "Create branch",
    state: "entry",
    hook: "index",
    item: T.branch,
    // T118: the review starts at the open. Confirm stays disabled until the review and a name exist, so B1 and B3 end at the popover.
    busy: popoverIs(T.branchTitle("stash@{0}")),
    reviewed: popoverIs(T.branchTitle("stash@{0}")),
    ready: `${popoverIs(T.branchTitle("stash@{0}"))} && document.activeElement === (${POPOVER_FIELD})`,
    confirm: POPOVER_CONFIRM,
    outcome: (e) => outcomeIs(T.branched(PERF_BRANCH, short(e.h), "stash@{0}")),
  },
];

// The static page expressions parse at module load, so a run that skips every case still checks them.
const SAMPLE_ROWS: StashRow[] = [{ selector: "stash@{0}", message: "On main: a", oid: "0".repeat(40) }];
const SAMPLE_ENTRY: DatedEntry = { h: "1".repeat(40), w: "2".repeat(40), message: "On main: t064", paths: [] };
const SAMPLE_VIRTUAL = Array.from({ length: VIRTUAL_MIN + 1 }, (_, k): StashRow => ({ ...SAMPLE_ROWS[0]!, selector: `stash@{${k}}` }));
for (const check of [PAGE, FACTS, nothingOpen, FOCUSED_ITEM, statusTexts, NOTICE, ended, stopped, GROUP_ROWS, HISTORY_PAINTED, DETAILS_TITLE, PANEL_FIELD, TOOLBAR_STASH, selectedIs(0), groupShows(SAMPLE_ROWS), groupShows(SAMPLE_VIRTUAL), groupShows([]), outcomeMatches(STASHED)]) parses(check);
for (const a of ACTS) for (const check of [a.busy, a.reviewed, a.ready, a.confirm, a.outcome(SAMPLE_ENTRY)]) parses(check);

describe.skipIf(process.platform !== "win32")("T064 packaged stash budgets", () => {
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
      console.log(`STOPPED ${TASK}: ${app.pid}`);
    }
  };
  afterEach(stopOwned, 2 * WAIT_MS + PROBE_TIMEOUT_MS);
  afterAll(async () => {
    await stopOwned();
    close();
  }, 2 * WAIT_MS + PROBE_TIMEOUT_MS);
  useFixtureRoot();

  // The 012 discovery form: without `ARBARETO_APP_DIR`, no case starts an app. The installed package does not hold feature 015.
  const appDir = process.env.ARBARETO_APP_DIR ? null : "missing capability app-folder: set ARBARETO_APP_DIR to the copied app folder (012 research.md R7 T041)";
  const discovery = appDir === null ? findInstalledApp(readAppFolder) : { skip: appDir };
  const installed = "app" in discovery ? appCopy(discovery.app) : null;
  if (installed !== null) console.log(`APP ${TASK}: exe=${installed.exe} sha256=${installed.sha256}`);
  const others = installed === null ? [] : processRecords().filter((r) => r.name.toLowerCase() === installed.mainBinaryName.toLowerCase());
  const reason =
    installed === null ? (discovery as { skip: string }).skip : GIT === null ? "Git executable absent" : others.length > 0 ? `another-instance: ${installed.mainBinaryName} runs as PID ${others.map((r) => r.pid).join(", ")}` : null;
  if (reason !== null) console.log(`SKIP ${TASK} app: ${reason}`);

  // WSL detection starts the distro, so it runs only for a WSL run with an app copy.
  const wslWanted = process.env.ARBARETO_WSL_DISTRO;
  const host: WslHost | null = reason === null && wslWanted !== undefined && wslWanted !== "" ? wslHost() : null;
  const wslReason =
    wslWanted === undefined || wslWanted === ""
      ? "ARBARETO_WSL_DISTRO unset"
      : (reason ?? (host === null ? "no WSL host" : (missingCapability(["wsl-fixture-fs-id", "distro-git-2.55"]) ?? (host.distro === WSL_DISTRO ? null : `ubuntu-26.04: the test distro is ${host.distro}`))));
  if (wslReason === null) useWslFolder();

  // Each case prints its own skip reason.
  function kase(id: string, skip: string | null, name: string, body: () => Promise<void>, ms: number): void {
    if (skip !== null) console.log(`SKIP ${TASK} ${id}: ${skip}`);
    test.skipIf(skip !== null)(`${id}: ${name}`, body, ms);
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
  // `uia.ts` `find` waits at most MAX_WAIT_MS, so a longer wait repeats it until `ms` passes (as remote-delete-perf.test.ts).
  async function findWithin(pid: number, name: string, ms: number): Promise<Element> {
    for (const end = performance.now() + ms; ; ) {
      try {
        return await find(pid, name, Math.max(0, Math.min(MAX_WAIT_MS, Math.ceil(end - performance.now()))));
      } catch (error) {
        if (!(error instanceof UiaError && error.code === "TIMEOUT") || performance.now() >= end) throw error;
      }
    }
  }

  // ---- Sessions ----

  type Session = { app: OwnedProcess; c: Cdp; ipc: IpcLog; opened: Step | null };
  let starts = 0;
  // `folder` is a fixture repository, or the UNC path of a distro repository with `wsl`. After the open, the History-painted mark and the `group` check must hold.
  // `paint` arms a watch before the folder opens: the page time of the first frame in which `paint` holds (R15).
  async function session(label: string, folder: string, group: string, o: { wsl?: boolean; paint?: string } = {}): Promise<Session> {
    const wsl = o.wsl === true;
    const top = wsl ? null : gitText(underRoot(folder), ["rev-parse", "--show-toplevel"]).trim();
    const shown = (v: string | null) => (top === null ? v !== null && v.startsWith(`${basename(folder)}, `) : v === `${basename(top)}, ${top}`);
    // One app instance at a time (OS process records).
    const left = processRecords().filter((r) => r.name.toLowerCase() === installed!.mainBinaryName.toLowerCase());
    if (left.length > 0) throw new Error(`another-instance: ${installed!.mainBinaryName} runs as PID ${left.map((r) => r.pid).join(", ")}`);
    const env = appEnv(fixtureDir(`${label}-${++starts}-app`), false);
    const port = freePort();
    env.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
    const app = startInstalledApp(installed!, env);
    owned.add(app);
    console.log(`STARTED ${TASK}: ${app.pid} ${label} port=${port} profile=${env.set.ARBARETO_PROFILE_ROOT}`);
    await uia(app.pid, "Select Git", ControlType.Button, invoke);
    const c = await connectPage(port, MAX_WAIT_MS);
    sockets.add(c);
    const ipc = await watchIpc(c);
    await c.send("Runtime.enable");
    await c.send("Runtime.addBinding", { name: DONE_BINDING });
    expect(await c.evaluate<boolean>(PAGE)).toBe(true);
    await uia(app.pid, "Use this Git", undefined, invoke);
    const before: Mark = { job: app.accounting(), at: performance.now(), page: null };
    if (o.paint !== undefined) await c.evaluate(`window.__t064.arm([() => (${parses(o.paint)})], ${OPEN_WAIT_MS}, null, false)`);
    await uia(app.pid, OPEN_FOLDER, undefined, invoke);
    await uia(app.pid, "Folder:", ControlType.Edit, (field) => setValue(field, folder));
    await uia(app.pid, "Select Folder", ControlType.Button, invoke);
    // A WSL folder asks for its distro Git in a native confirmation (src-tauri/src/dialogs.rs `wsl_git_confirmation`). The first open can start the distro.
    if (wsl) await use(findWithin(app.pid, "Use this Git", OPEN_WAIT_MS), invoke);
    try {
      await until<string | null>(c, "the open repository", `document.querySelector('button[aria-keyshortcuts="Control+R"]')?.getAttribute('aria-label') ?? null`, shown, OPEN_WAIT_MS);
    } catch (error) {
      for (const r of descendants(app.pid)) console.log(`CHILD ${TASK}: ${r.pid} ${r.name} ${js(r.commandLine?.slice(0, 400) ?? null)}`);
      throw error;
    }
    // The page timing needs animation frames, so the page must be visible.
    expect(await c.evaluate<string>("document.visibilityState")).toBe("visible");
    if (await c.evaluate<boolean>(`document.querySelector('[data-view="history"]')?.hidden !== false`)) await uia(app.pid, HISTORY_VIEW, ControlType.Button, invoke);
    await until<{ painted: boolean; group: boolean }>(c, "the open state", `({ painted: ${HISTORY_PAINTED}, group: ${parses(group)} })`, (v) => v.painted && v.group, OPEN_WAIT_MS);
    await until<boolean>(c, "a complete status read", SETTLED, (v) => v, OPEN_WAIT_MS);
    // A focused window polls for outside changes (requests.ts), so a poll chain can run beside F5. The agent session cannot set the focus; this line records it.
    console.log(`OBSERVATION ${TASK}: ${label} document.hasFocus() ${await c.evaluate<boolean>("document.hasFocus()")}`);
    const s: Session = { app, c, ipc, opened: null };
    if (o.paint !== undefined) {
      await until<boolean>(c, "the open paint", "window.__t064.value !== null", (v) => v, OPEN_WAIT_MS);
      s.opened = await collect(s, `${label} open`, before);
    }
    await idle(s, OPEN_WAIT_MS);
    console.log(`READS ${TASK}: ${label} open: ${await reads(s, 0)}`);
    return s;
  }
  async function end(s: Session): Promise<void> {
    s.c.close();
    sockets.delete(s.c);
    s.app.stop();
    owned.delete(s.app);
    expect(await waitExit(s.app)).not.toBeNull();
  }

  // The reads and runs of the page (src-tauri/src/ipc.rs command names in the snake case of the IPC path).
  const IDLE = ["read_workspace", "read_entries", "open_history", "load_history", "read_history_rows", "read_refs", "read_stashes", "read_tracking", "read_branches", "read_worktrees", "read_comparison", "read_commit_changes", "review_workbench", "run_workbench"];
  async function idle(s: Session, ms = STEP_LIMIT_MS): Promise<void> {
    const end = performance.now() + ms;
    while (IDLE.some((command) => s.ipc.pending(command).length > 0) || !(await s.c.evaluate<boolean>(SETTLED))) {
      if (performance.now() >= end) throw new Error(`the app is not idle after ${ms} ms: ${IDLE.map((command) => `${command}=${s.ipc.pending(command).length}`).join(", ")} ${js(await s.c.evaluate<unknown>(FACTS))}`);
      await Bun.sleep(IDLE_POLL_MS);
    }
  }
  // T064: each IPC call since the page time `since`: page send and reply times and the time between them.
  const calls = (ipc: IpcRecord[]) =>
    ipc
      .map(([command, sent, reply, oids, parse]) => `${command} sent ${r1(sent)} end ${reply === null ? "open" : `${r1(reply)} (${r1(reply - sent)} ms)`}${oids === undefined ? "" : `, list ${oids === null ? "unparsed" : oids === "none" ? "none" : oids.length}, parse ${parse == null ? "none" : `${parse.toFixed(2)} ms`}`}`)
      .join("; ") || "none";
  async function reads(s: Session, since: number): Promise<string> {
    return calls(await s.c.evaluate<IpcRecord[]>(`window.__t064Ipc.filter((e) => e[1] >= ${since})`));
  }

  // Arms the page, runs `act`, and waits for the end of the page step. `probe` sends the SC-009e inputs once the page moved the focus to the History filter.
  async function timed(s: Session, name: string, checks: string[], act: () => Promise<unknown>, o: { kind?: "keydown" | "contextmenu"; probe?: boolean; limit?: number; from?: Mark } = {}): Promise<Step> {
    const c = s.c;
    const limit = o.limit ?? STEP_LIMIT_MS;
    console.log(`STEP ${TASK} ${name} ${new Date().toISOString()}`);
    checks.forEach(parses);
    let done = false;
    const off = c.on("Runtime.bindingCalled", (p) => void (p.name === DONE_BINDING && (done = true)));
    const before = o.from ?? { job: s.app.accounting(), at: performance.now(), page: null };
    try {
      await c.evaluate(`window.__t064.arm([${checks.map((check) => `() => (${check})`).join(", ")}], ${limit}, ${js(o.kind ?? "keydown")}, ${o.probe === true})`);
      await act();
      if (o.probe === true) {
        for (const end = performance.now() + limit; !done && !(await c.evaluate<boolean>(`window.__t064.probe === 'on' && document.activeElement === ${FILTER_FIELD}`)); await Bun.sleep(IDLE_POLL_MS)) {
          if (performance.now() >= end) throw new Error(`${name}: the History filter got no focus after the run send within ${limit} ms: ${js(await c.evaluate<unknown>(FACTS))}`);
        }
        let k = 0;
        for (const end = performance.now() + limit; !done; await Bun.sleep(PROBE_INTERVAL_MS)) {
          if (performance.now() >= end) throw new Error(`${name}: the page gave no end within ${limit} ms of the probes`);
          await press(c, k++ % 2 === 0 ? "x" : "Backspace");
        }
      }
      for (const end = performance.now() + limit + 5_000; !done; await Bun.sleep(IDLE_POLL_MS)) {
        if (performance.now() >= end) throw new Error(`${name}: the page gave no ${DONE_BINDING} call within ${limit + 5_000} ms: ${js(await c.evaluate<unknown>(FACTS))}`);
      }
    } finally {
      off();
    }
    return collect(s, name, before);
  }
  // The start of the CPU window and of the IPC window. `page` null takes the page time of the arm.
  type Mark = { job: JobAccounting; at: number; page: number | null };
  async function collect(s: Session, name: string, before: Mark): Promise<Step> {
    const after = s.app.accounting();
    const wall = performance.now() - before.at;
    type Timed = { ok: boolean; why: string | null; armed: number; start: number | null; done: (number | null)[] };
    const r = await s.c.evaluate<Timed | null>("window.__t064.value");
    if (r === null || !r.ok || r.start === null || r.done.some((t) => t === null)) throw new Error(`${name}: the timed step is not valid: ${js(r)} ${js(await s.c.evaluate<unknown>(FACTS))}`);
    const done = r.done as number[];
    const last = Math.max(...done);
    const since = before.page ?? r.armed;
    const page = await s.c.evaluate<{ long: number[]; ipc: IpcRecord[]; probe: number[] }>(
      `({ long: window.__t064Long.filter(([t, d]) => t < ${last} && t + d > ${r.start}).map(([, d]) => d), ipc: window.__t064Ipc.filter((e) => e[1] >= ${since} && e[1] <= ${last}), probe: window.__t064Probe })`,
    );
    const keys = page.probe.length + (await s.c.evaluate<number>("window.__t064Keys.length")) === 0 ? { keys: [], durations: [] } : await keyDurations(s.c, "__t064");
    const probes = new Set(page.probe);
    // Records only (constitution VII): the IPC calls of the CPU window, from `since` to now.
    const w = await s.c.evaluate<{ ipc: IpcRecord[]; focus: boolean }>(`({ ipc: window.__t064Ipc.filter((e) => e[1] >= ${since}), focus: document.hasFocus() })`);
    console.log(`CPU ${TASK} ${name}: window ${r1(wall)} ms, CPU ${cpuSeconds(before.job, after).toFixed(3)} s, job processes +${after.processes - before.job.processes}, document.hasFocus() ${w.focus}; IPC ${calls(w.ipc)}`);
    return {
      start: r.start,
      done,
      long: page.long,
      inputs: keys.durations,
      probes: keys.keys.flatMap((k, i) => (probes.has(k) ? [keys.durations[i]!] : [])),
      ipc: page.ipc,
      cpu: cpuSeconds(before.job, after),
      bytes: privateBytes(s.app.pid),
    };
  }

  // Contract §1 "Renderer request body": the `payload` of the JSON request of a call (as stash-packaged.test.ts).
  async function payloadOf<T>(s: Session, call: IpcCall): Promise<T | undefined> {
    const { postData, base64Encoded } = (await s.c.send("Network.getRequestPostData", { requestId: call.requestId })) as { postData: string; base64Encoded?: boolean };
    return (JSON.parse(Buffer.from(postData, base64Encoded ? "base64" : "utf8").toString("utf8")) as { payload?: T }).payload;
  }
  // requests.ts `refresh`: only F5 sends `readWorkspace` with `refresh: true` (as stash-packaged.test.ts `f5`). Then the group must equal `rows`.
  async function f5(s: Session, rows: readonly StashRow[]): Promise<void> {
    await until<boolean>(s.c, "no open layer before F5", nothingOpen, (v) => v);
    const calls = s.ipc.calls();
    let next = calls.length;
    await press(s.c, "F5");
    let found: IpcTiming | undefined;
    for (const end = performance.now() + STEP_LIMIT_MS; found?.end == null; await Bun.sleep(IDLE_POLL_MS)) {
      for (; found === undefined && next < calls.length; next++) if (calls[next]!.command === "read_workspace" && (await payloadOf<{ refresh?: unknown }>(s, calls[next]!))?.refresh === true) found = calls[next];
      if (performance.now() >= end) throw new Error(`F5: no refresh read_workspace reply within ${STEP_LIMIT_MS} ms`);
    }
    await idle(s);
    await until<boolean>(s.c, "the Stashes group after F5", `${SETTLED} && ${groupShows(rows)}`, (v) => v);
  }
  const sent = (s: Session, command: string) => s.ipc.calls().filter((t) => t.command === command).length;
  async function runReply(s: Session, count: number): Promise<RunReply> {
    const calls = await s.ipc.wait("run_workbench", count, ACTION_WAIT_MS);
    const reply = await s.ipc.body<RunReply>(calls[count - 1]!);
    console.log(`RUN_REPLY ${TASK}: state=${reply.state} code=${reply.code ?? "-"} changed=${js(reply.result?.changed?.count ?? null)}`);
    return reply;
  }
  async function approveTrust(s: Session): Promise<void> {
    await use(findWithin(s.app.pid, TRUST_MAIN, ACTION_WAIT_MS), () => {});
    await uia(s.app.pid, TRUST, ControlType.Button, invoke);
    console.log(`OBSERVATION ${TASK}: the trust question was approved through UIA`);
  }
  // The full group equals `rows`, once, outside every timed window. A virtual list holds only its mounted options: each must equal the row at its `aria-posinset`, and the heading gives the count.
  async function fullList(s: Session, rows: readonly StashRow[]): Promise<void> {
    const dom = await s.c.evaluate<{ selector: string | null; message: string | null; label: string | null; posinset: string | null; setsize: string | null }[]>(GROUP_ROWS);
    const shown = dom.map((r) => ({ selector: r.selector, message: r.message, oid: r.label?.startsWith(`${r.selector}, ${r.message}, commit `) ? r.label.slice(`${r.selector}, ${r.message}, commit `.length).split(", ")[0]! : null }));
    if (!virtualList(rows)) return void expect(shown).toEqual([...rows]);
    expect(await s.c.evaluate<string | null>(GROUP_HEADING)).toBe(`${T.heading}, ${rows.length}`);
    expect(dom.length).toBeGreaterThan(0);
    expect(dom.map((r) => r.setsize)).toEqual(dom.map(() => String(rows.length)));
    expect(shown).toEqual(dom.map((r) => rows[Number(r.posinset) - 1] ?? null));
  }

  // ---- List and menu steps ----

  async function toRow(s: Session, k: number): Promise<void> {
    await focusOn(s.c, LISTBOX, "the Stashes list");
    for (let i = 0; i < 2 * WALK && !(await s.c.evaluate<boolean>(selectedIs(k))); i++) await press(s.c, k === 0 ? "Home" : "ArrowDown");
    await until<boolean>(s.c, `the selected row ${k}`, selectedIs(k), (v) => v);
    await idle(s);
  }
  // Before the B1 input: the focus on the toolbar Stash button, on row 0, or on a menu item of row 0.
  async function startAct(s: Session, a: Act): Promise<void> {
    if (a.key === "stash") {
      if (await s.c.evaluate<boolean>(`!!(${PANEL})`)) {
        await focusOn(s.c, PANEL_FIELD, "the Message field");
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the closed Stash panel", `!(${PANEL})`, (v) => v);
      }
      await focusOn(s.c, TOOLBAR_STASH, "the toolbar Stash button");
      return idle(s);
    }
    await toRow(s, 0);
    if (a.item === null) return;
    await press(s.c, "F10", MOD.Shift);
    await until<string | null>(s.c, "the menu of stash@{0}", `(${MENU})?.getAttribute('aria-label') ?? null`, (v) => v === "stash@{0}");
    for (let i = 0; i < WALK && (await s.c.evaluate<string | null>(FOCUSED_ITEM)) !== a.item; i++) await press(s.c, "ArrowDown");
    await until<string | null>(s.c, `the focus on ${a.item}`, FOCUSED_ITEM, (v) => v === a.item);
  }
  const inputKey = (a: Act) => (a.key === "drop" ? "Delete" : "Enter");
  // T118: Enter does nothing while Confirm is disabled, so the fill waits for the review token.
  async function fillBranch(s: Session): Promise<void> {
    await s.c.send("Input.insertText", { text: PERF_BRANCH });
    await until<string | null>(s.c, "the branch name", `(${POPOVER_FIELD})?.value ?? null`, (v) => v === PERF_BRANCH);
    await until<boolean>(s.c, "the enabled Create branch button", enabled(POPOVER_CONFIRM), (v) => v, ACTION_WAIT_MS);
  }

  // One B1, B3, and B4 run of `a` (the K5 form: the focus on the action button, then Enter). `probe` adds the SC-009e inputs to B4.
  async function actRun(s: Session, a: Act, e: DatedEntry, git: GitRun, run: number, recs: Map<string, Rec>, probes: { tag: string; probes: (number | null)[] }[] | null): Promise<void> {
    const tag = tagOf(run);
    await startAct(s, a);
    const review = await timed(s, `${a.name} review ${tag}`, [a.busy, a.reviewed], () => press(s.c, inputKey(a)));
    add(recs, "B1", run, sampleOf(review, review.done[0]! - review.start));
    add(recs, "B3", run, sampleOf(review, review.done[1]! - review.start));
    await until<boolean>(s.c, `the reviewed ${a.name}`, a.ready, (v) => v, ACTION_WAIT_MS);
    if (a.key === "branch") await fillBranch(s);
    await focusOn(s.c, a.confirm, `the ${a.name} button`);
    // The SC-009e probe must not start inside the frame that the focus change renders.
    await s.c.evaluate("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))");
    const runs = sent(s, "run_workbench");
    const b4 = await timed(s, `${a.name} run ${tag}`, [a.outcome(e)], () => press(s.c, "Enter"), { probe: probes !== null });
    add(recs, "B4", run, sampleOf(b4, b4.done[0]! - b4.start));
    probes?.push({ tag, probes: b4.probes });
    const reply = await runReply(s, runs + 1);
    expect({ tag, state: reply.state }).toEqual({ tag, state: "succeeded" });
    if (a.key === "apply" || a.key === "pop") expect(reply.result?.changed?.count).toBe(CHANGES);
    if (a.key === "stash") expect(await s.c.evaluate<string[]>(statusTexts)).toContain(T.stashed("stash@{0}", short(git(["rev-parse", "--verify", "refs/stash"]).trim())));
    await clearFilter(s.c);
    await idle(s);
  }

  // ---- Fixtures M and H200K: built once, in the first case that needs them ----

  const nowS = () => Math.floor(Date.now() / 1000);
  let mBuilt: { repo: string; e: DatedEntry } | null = null;
  function mFixture(): { repo: string; e: DatedEntry } {
    if (mBuilt !== null) return mBuilt;
    const folder = fixtureDir("m");
    const repo = underRoot(join(folder, "repo"));
    const t0 = performance.now();
    const facts = buildPerfRepo(GIT!, FIXTURE_ROOT, repo, PERF_M, join(folder, "m.fast-import"), false, true);
    expect({ files: facts.counts.files, commits: facts.counts.commits, refs: facts.counts.refs, commitGraph: facts.commitGraph }).toEqual({ files: PERF_M.files, commits: PERF_M.commits, refs: PERF_M.refs, commitGraph: true });
    const paths = gitText(repo, ["ls-files", "-z", "--", "src"]).split("\0").filter((p) => p !== "").slice(0, CHANGES);
    const e = datedEntry(repo, paths, CHANGES / 2, nowS() - DAY_S);
    console.log(`OBSERVATION ${TASK}: fixture M at ${repo} in ${r1((performance.now() - t0) / 1000)} s: ${js({ counts: facts.counts, h: e.h, w: e.w })}`);
    return (mBuilt = { repo, e });
  }
  let hBuilt: { repo: string; e: DatedEntry } | null = null;
  function h200kFixture(): { repo: string; e: DatedEntry } {
    if (hBuilt !== null) return hBuilt;
    const folder = fixtureDir("h200k");
    const repo = underRoot(join(folder, "repo"));
    const t0 = performance.now();
    const facts = buildLargeRepo(GIT!, FIXTURE_ROOT, repo, H200K, join(folder, "h200k.fast-import"), true);
    expect(facts.commits).toBe(H200K.commits);
    // writeLargeStream: README.md is the only file.
    const e = datedEntry(repo, ["README.md"], 0, nowS() - DAY_S);
    console.log(`OBSERVATION ${TASK}: fixture H200K at ${repo} in ${r1((performance.now() - t0) / 1000)} s: ${js({ facts, w: e.w })}`);
    return (hBuilt = { repo, e });
  }
  // Each series gets its own copy of M in `state`, so a failed series leaves the next one a known state.
  function mCopy(state: PerfState): { repo: string; git: GitRun; e: DatedEntry } {
    const m = mFixture();
    const repo = copyRepo(m.repo);
    const git = windowsRun(repo);
    restorePerf(git, m.e, state);
    return { repo, git, e: m.e };
  }

  // ---- WSL repositories (as remote-delete-perf.test.ts: a Windows tar stream to tar in the distro) ----

  let wslGit: GitHost | null = null;
  function toDistro(w: WslHost, from: string, entry: string, linuxDir: string): void {
    const systemRoot = process.env.SystemRoot;
    if (!systemRoot) throw new Error("SystemRoot is not set");
    const tar = Bun.spawnSync([join(systemRoot, "System32", "tar.exe"), "--no-acls", "--no-xattrs", "--no-fflags", "-c", "-f", "-", "-C", from, entry], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: WSL_CALL_MS });
    if (tar.exitCode !== 0) throw new Error(`tar -c of ${from} exited ${tar.exitCode}: ${tar.stderr.toString()}`);
    const x = wslExec(["--distribution", w.distro, "--cd", "/", "--exec", "/usr/bin/tar", "-x", "-f", "-", "-C", linuxDir], { input: new Uint8Array(tar.stdout), timeoutMs: WSL_CALL_MS });
    if (x.exitCode !== 0) throw new Error(`tar -x into ${linuxDir} exited ${x.exitCode}: ${x.stderr}`);
  }
  // A distro copy of the Windows fixture repository `repo`. Each Git call runs in the distro.
  function distroRepo(name: string, repo: string): { folder: string; git: GitRun } {
    const w = host!;
    wslGit ??= distroGitHost(w, "t064", WSL_GLOBAL);
    const h = wslGit;
    const root = `${h.root}/${name}`;
    const dir = `${root}/repo`;
    sh(w, 'mkdir -- "$1"', [root]);
    toDistro(w, dirname(underRoot(repo)), basename(repo), root);
    const git: GitRun = (args, allowExit = [0]) => {
      const r = h.run(dir, args, { timeoutMs: WSL_CALL_MS });
      if (!allowExit.includes(r.exitCode)) throw new Error(`distro git ${args.join(" ")} exited ${r.exitCode}: ${r.stderr.toString()}`);
      return r.stdout.toString("utf8");
    };
    // The tar copy has new stat data. The refresh gives the stat data of a fresh checkout.
    git(["update-index", "-q", "--refresh"], [0, 1]);
    return { folder: uncPath(w, dir), git };
  }
  // The restore check in the distro: Git facts only, so no case reads distro files through the UNC path.
  function gitState(git: GitRun) {
    const stash = git(["rev-parse", "--verify", "-q", "refs/stash"], [0, 1]).trim();
    return {
      head: git(["rev-parse", "--verify", "HEAD"]).trim(),
      branch: git(["symbolic-ref", "-q", "HEAD"], [0, 1]).trim(),
      index: sha256(Buffer.from(git(["ls-files", "--stage", "-z"]))),
      diff: sha256(Buffer.from(git(["--no-optional-locks", "diff", "--binary", "HEAD"]))),
      untracked: git(["ls-files", "-z", "--others", "--exclude-standard"]),
      stash: stash === "" ? "" : git(["log", "-g", "-z", "--format=%H%x00%gd%x00%gs", "refs/stash"]),
    };
  }

  // ---- P1 B2 (SC-009a): input to menu paint on a stash row ----

  kase(
    "P1",
    reason,
    `B2, SC-009a: on ${BULK} entries, 20 right-click and 20 Shift+F10 opens on distinct rows paint the row menu with p95 at most ${B2_P95_MS} ms and each open at most ${B2_MAX_MS} ms; the cold open at most ${COLD_FACTOR * B2_P95_MS} ms`,
    async () => {
      const { repo } = bulkRepo("p1", BULK);
      const rows = stashRows(repo);
      const s = await session("p1", repo, groupShows(rows));
      try {
        const recs = new Map<string, Rec>();
        const menuOf = (k: number) => `(${MENU})?.getAttribute('aria-label') === ${js(`stash@{${k}}`)}`;
        const closeMenu = async () => {
          await press(s.c, "Escape");
          await until<boolean>(s.c, "the closed menu and the focus on the list", `${nothingOpen} && document.activeElement === (${LISTBOX})`, (v) => v);
          await idle(s);
        };
        const byKey = async (k: number) => {
          await toRow(s, k);
          const step = await timed(s, `Shift+F10 stash@{${k}}`, [menuOf(k)], () => press(s.c, "F10", MOD.Shift));
          await closeMenu();
          return step;
        };
        const byMouse = async (k: number) => {
          const name = await s.c.evaluate<string | null>(`(() => { const r = (${LISTBOX})?.children[${k}] ?? null; r?.scrollIntoView({ block: 'nearest' }); return r?.getAttribute('aria-label') ?? null; })()`);
          if (name === null || !name.startsWith(`stash@{${k}}, `)) throw new Error(`row ${k} has the name ${js(name)}`);
          const element = await find(s.app.pid, name, MAX_WAIT_MS);
          try {
            let hr = -1;
            const step = await timed(s, `right-click stash@{${k}}`, [menuOf(k)], async () => void (hr = showContextMenu(element)), { kind: "contextmenu" });
            expect(hr).toBe(0);
            await closeMenu();
            return step;
          } finally {
            element.release();
          }
        };
        const opened = (run: number, step: Step) => add(recs, "B2", run, sampleOf(step, step.done[0]! - step.start));
        // Rows 0 to 41: the cold open, the warm-up open, 20 right-click opens, and 20 Shift+F10 opens.
        opened(-1, await byKey(0));
        opened(0, await byMouse(1));
        for (let k = 2; k < 2 + OPENS; k++) opened(k - 1, await byMouse(k));
        for (let k = 2 + OPENS; k < 2 + 2 * OPENS; k++) opened(k - 1, await byKey(k));
        expect(report("B2 menu paint", recs.get("B2"), { p95: B2_P95_MS, max: B2_MAX_MS, cold: COLD_FACTOR * B2_P95_MS }, 2 * OPENS, true)).toEqual([]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30 + 12 * (2 * OPENS + 2), OPEN_WAIT_MS),
  );

  // ---- P2 B7, and the R15 case of T060 ----

  // Run -1 is the cold run. Even steps drop stash@{0} outside the app; odd steps store it again. Each step ends with F5.
  // B7 starts at the last `read_refs` reply before the send of the painted `read_stashes`, from the F5 chain or the focused-window poll chain (stash-perf-start.ts).
  // The step window runs from a mark before the outside Git command to the paint. The CPU window and the process count start at the same mark.
  async function groupSeries(s: Session, git: GitRun, name: string, recs: Map<string, Rec>): Promise<void> {
    const listed = () => parseStashList(git(STASH_LIST));
    let top = listed()[0]!;
    for (let run = -1; run <= RUNS; run++) {
      const drop = (run + 1) % 2 === 0;
      // A poll chain in flight at the outside change can paint the new list before the F5 arm.
      await pollQuiet(s, s.ipc.calls().length, `${name} quiet ${tagOf(run)}`);
      const from: Mark = { page: await s.c.evaluate<number>("performance.now()"), job: s.app.accounting(), at: performance.now() };
      if (drop) {
        top = listed()[0]!;
        git(["stash", "drop", "-q"]);
      } else git(["stash", "store", "-q", "-m", top.message, top.oid]);
      const rows = listed();
      await until<boolean>(s.c, "no open layer before F5", nothingOpen, (v) => v);
      const step = await timed(s, `${name} ${drop ? "drop" : "store"} ${tagOf(run)}`, [groupShows(rows)], () => press(s.c, "F5"), { from });
      let b7: ReturnType<typeof b7Start>;
      try {
        b7 = b7Start(await s.c.evaluate<IpcRecord[]>(`window.__t064Ipc.filter((e) => e[1] <= ${step.done[0]!})`), step.done[0]!, rows.map((row) => row.oid), from.page!);
      } catch (error) {
        throw new Error(`${name} ${tagOf(run)}: ${(error as Error).message}`);
      }
      console.log(`START ${TASK} ${name} ${tagOf(run)}: read_refs sent ${r1(b7.refs[1])} end ${r1(b7.start)}; painted read_stashes sent ${r1(b7.stashes[1])} end ${r1(b7.stashes[2]!)} parse ${b7.stashes[4]?.toFixed(2)} ms; mark ${r1(from.page!)}; F5 ${r1(step.start)}; paint ${r1(step.done[0]!)}`);
      add(recs, name, run, sampleOf(step, step.done[0]! - b7.start));
      await idle(s);
      console.log(`READS ${TASK}: ${name} ${tagOf(run)}: ${await reads(s, step.start)}`);
    }
  }

  kase(
    "P2",
    reason,
    `B7: on ${BULK} entries, an outside git stash drop or store and F5 update the Stashes group within a median of ${B7_MEDIAN_MS} ms and ${B7_MAX_MS} ms in each run from the read_refs reply before the painted read_stashes send; the cold run at most ${COLD_FACTOR * B7_MEDIAN_MS} ms`,
    async () => {
      const { repo } = bulkRepo("p2", BULK);
      const s = await session("p2", repo, groupShows(stashRows(repo)));
      try {
        const recs = new Map<string, Rec>();
        await groupSeries(s, windowsRun(repo), "B7 group update", recs);
        await fullList(s, stashRows(repo));
        expect(report("B7 group update", recs.get("B7 group update"), { median: B7_MEDIAN_MS, max: B7_MAX_MS, cold: COLD_FACTOR * B7_MEDIAN_MS }, RUNS, true)).toEqual([]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30 + 12 * (RUNS + 2), OPEN_WAIT_MS),
  );

  kase(
    "R15",
    reason,
    `T060 open paint of ${BULK} and ${LARGE} plain rows with long tasks, input latency, and both open read_stashes reads; B7-style group updates at ${LARGE} entries print the B7 verdict as a record (plan.md D10)`,
    async () => {
      for (const count of [BULK, LARGE]) {
        const { repo } = bulkRepo(`r15-${count}`, count);
        const rows = stashRows(repo);
        const s = await session(`r15-${count}`, repo, groupShows(rows), { paint: groupShows(rows) });
        try {
          const o = s.opened!;
          const paint = o.done[0]!;
          const sends = o.ipc.filter(([command]) => command === "read_stashes");
          const last = sends.filter(([, t]) => t <= paint).at(-1);
          if (last === undefined) throw new Error(`R15 ${count}: no read_stashes send before the paint: ${js(o.ipc)}`);
          console.log(
            `RECORD ${TASK} R15 open paint ${count} rows: ${r1(paint - sends[0]![1])} ms from the first read_stashes send, ${r1(paint - last[1])} ms from the last one before the paint; long tasks ${js(o.long.map(r1))}; CPU ${o.cpu.toFixed(3)} s; private bytes ${o.bytes}; read_stashes ${js(sends.map(([, t, reply]) => (reply === null ? null : r1(reply - t))))} ms`,
          );
          if (count === LARGE) {
            const recs = new Map<string, Rec>();
            await groupSeries(s, windowsRun(repo), `R15 B7-style ${LARGE}`, recs);
            report(`R15 B7-style ${LARGE}`, recs.get(`R15 B7-style ${LARGE}`), { median: B7_MEDIAN_MS, max: B7_MAX_MS, cold: COLD_FACTOR * B7_MEDIAN_MS }, RUNS, false);
          }
          await fullList(s, stashRows(repo));
        } finally {
          await end(s);
        }
      }
    },
    caseTimeout(60 + 12 * (RUNS + 2), 2 * OPEN_WAIT_MS),
  );

  // ---- P4 B1, B3, B4, SC-009e: one series for each action on M ----

  for (const a of ACTS) {
    kase(
      `P4 ${a.name}`,
      reason,
      `B1, B3, B4, SC-009e: ${a.name} on M with ${CHANGES} changed files: B1 median at most ${B1_MEDIAN_MS} ms; B3 median at most ${B3_MEDIAN_MS} ms and each run at most ${B3_MAX_MS} ms; B4 median at most ${B4_MEDIAN_MS} ms and each run at most ${B4_MAX_MS} ms; each cold run at most 2 times; the History filter probes keep p95 ${INPUT_P95_MS} ms and max ${INPUT_MAX_MS} ms with at least ${MIN_INPUTS} inputs in each B4 run`,
      async () => {
        const { repo, git, e } = mCopy(a.state);
        const want = stateOf(repo);
        const s = await session(`p4-${a.key}`, repo, groupShows(stashRows(repo)));
        const recs = new Map<string, Rec>();
        const probes: { tag: string; probes: (number | null)[] }[] = [];
        try {
          for (let run = -1; run <= RUNS; run++) {
            await actRun(s, a, e, git, run, recs, probes);
            restorePerf(git, e, a.state);
            await f5(s, stashRows(repo));
            expect(stateOf(repo)).toEqual(want);
          }
        } finally {
          await end(s);
        }
        const fails = [
          ...report(`B1 ${a.name}`, recs.get("B1"), { median: B1_MEDIAN_MS, cold: COLD_FACTOR * B1_MEDIAN_MS }, RUNS, true),
          ...report(`B3 ${a.name}`, recs.get("B3"), { median: B3_MEDIAN_MS, max: B3_MAX_MS, cold: COLD_FACTOR * B3_MEDIAN_MS }, RUNS, true),
          ...report(`B4 ${a.name}`, recs.get("B4"), { median: B4_MEDIAN_MS, max: B4_MAX_MS, cold: COLD_FACTOR * B4_MEDIAN_MS }, RUNS, true),
          ...inputsVerdict(`SC-009e ${a.name}`, probes),
        ];
        removeTree(dirname(repo));
        expect(fails).toEqual([]);
      },
      caseTimeout(40 * (RUNS + 2), FIXTURE_MS),
    );
  }

  // ---- P5 B5: row selection to the first change list and the first diff ----

  kase(
    "P5",
    reason,
    `B5: selecting the 1,000-file entry shows its working-file list within a median of ${B5_LIST_MS} ms and the first diff within ${B5_DIFF_MS} ms more; each cold run at most 2 times`,
    async () => {
      const { repo, paths } = wideRepo("p5");
      const rows = stashRows(repo);
      const s = await session("p5", repo, groupShows(rows));
      try {
        const recs = new Map<string, Rec>();
        // StashDetails.tsx: the details title is the message. CommitChanges.tsx: the list heading ends with the count, and the first file shows its diff (FR-007).
        const listed = (message: string, count: number) =>
          `${DETAILS_TITLE} === ${js(message)} && [...document.querySelectorAll('[data-slot=stash-details] [data-slot=changed-files] h3')].some((h) => h.textContent === ${js(`${T.working} ${n(count)}`)}) && !!document.querySelector('[data-slot=stash-details] [data-section=changedFiles] [role=treeitem]')`;
        const diffOf = (path: string) => `(document.querySelector('[data-slot=stash-details] [data-slot=diff-header]')?.textContent ?? '').includes(${js(path)})`;
        const wide = listed(rows[0]!.message, paths.length);
        for (let run = -1; run <= RUNS; run++) {
          await toRow(s, 1);
          await until<boolean>(s.c, "the one-file entry and its diff", `${listed(rows[1]!.message, 1)} && ${diffOf(paths.at(-1)!)}`, (v) => v);
          await idle(s);
          const step = await timed(s, `B5 ${tagOf(run)}`, [wide, `${wide} && ${diffOf(paths[0]!)}`], () => press(s.c, "ArrowUp"));
          add(recs, "B5 list", run, sampleOf(step, step.done[0]! - step.start));
          add(recs, "B5 first diff", run, sampleOf(step, step.done[1]! - step.done[0]!));
          await idle(s);
        }
        expect([
          ...report("B5 list", recs.get("B5 list"), { median: B5_LIST_MS, cold: COLD_FACTOR * B5_LIST_MS }, RUNS, true),
          ...report("B5 first diff after the list", recs.get("B5 first diff"), { median: B5_DIFF_MS, cold: COLD_FACTOR * B5_DIFF_MS }, RUNS, true),
        ]).toEqual([]);
      } finally {
        await end(s);
      }
    },
    caseTimeout(30 + 12 * (RUNS + 2), OPEN_WAIT_MS),
  );

  // ---- P6 B6: Cancel during each action on M while a hook sleeps ----

  for (const a of ACTS) {
    kase(
      `P6 ${a.name}`,
      reason,
      `B6: Cancel during ${a.name} on M while its ${a.hook === "index" ? "post-index-change" : "reference-transaction"} hook sleeps shows ${js(T.reconciling)} or the outcome within a median of ${B6_STOP_MS} ms and the outcome within ${B6_OUTCOME_MS} ms in each run; the cold run at most 2 times`,
      async () => {
        const { repo, git, e } = mCopy(a.state);
        const hooks = sleepHooks(repo);
        const want = stateOf(repo);
        const s = await session(`p6-${a.key}`, repo, groupShows(stashRows(repo)));
        const recs = new Map<string, Rec>();
        try {
          for (let run = -1; run <= RUNS; run++) {
            const tag = tagOf(run);
            await startAct(s, a);
            await press(s.c, inputKey(a));
            // FR-029: hooks run only after trust. The first review of a session asks once (src/frontend/trust/ask.ts `reviewWithTrust`).
            if (run === -1) await approveTrust(s);
            await until<boolean>(s.c, `the reviewed ${a.name}`, a.ready, (v) => v, ACTION_WAIT_MS);
            if (a.key === "branch") await fillBranch(s);
            await focusOn(s.c, a.confirm, `the ${a.name} button`);
            const runs = await s.c.evaluate<number>("window.__t064Ipc.filter((e) => e[0] === 'run_workbench').length");
            hooks.arm(a.hook);
            await press(s.c, "Enter");
            // The Cancel starts when the hook PID file exists, a file fact. The page sends the run before Git starts the hook.
            let pid: number | null = null;
            for (const end = performance.now() + ACTION_WAIT_MS; (pid = hooks.pid()) === null; await Bun.sleep(IDLE_POLL_MS)) {
              if (performance.now() >= end) throw new Error(`${a.name} ${tag}: no hook sleep within ${ACTION_WAIT_MS} ms: ${js(await s.c.evaluate<unknown>(FACTS))}`);
            }
            if ((await s.c.evaluate<number>("window.__t064Ipc.filter((e) => e[0] === 'run_workbench').length")) <= runs) throw new Error(`${a.name} ${tag}: the hook slept before the run send`);
            const created = processCreationTime(pid);
            await focusOn(s.c, cancelButton, "Cancel");
            const step = await timed(s, `${a.name} Cancel ${tag}`, [stopped, ended], () => press(s.c, "Enter"));
            add(recs, "B6 stop", run, sampleOf(step, step.done[0]! - step.start));
            add(recs, "B6 outcome", run, sampleOf(step, step.done[1]! - step.start));
            const reply = await runReply(s, sent(s, "run_workbench"));
            console.log(`OBSERVATION ${TASK}: B6 ${a.name} ${tag}: state ${reply.state}, code ${reply.code ?? "-"}, status ${js(await s.c.evaluate<string[]>(statusTexts))}`);
            expect(hooks.consumed(a.hook)).toBe(true);
            if (created !== null && terminateRecorded(pid, created)) console.log(`OBSERVATION ${TASK}: B6 ${a.name} ${tag}: the hook sleep ${pid} outlived the Cancel; the case ended it by its PID and creation time`);
            hooks.disarm();
            await idle(s);
            restorePerf(git, e, a.state);
            await f5(s, stashRows(repo));
            expect(stateOf(repo)).toEqual(want);
          }
        } finally {
          await end(s);
        }
        const fails = [
          ...report(`B6 ${a.name}: Cancel to ${T.reconciling} or the outcome`, recs.get("B6 stop"), { median: B6_STOP_MS, cold: COLD_FACTOR * B6_STOP_MS }, RUNS, true),
          ...report(`B6 ${a.name}: Cancel to the outcome`, recs.get("B6 outcome"), { max: B6_OUTCOME_MS, cold: COLD_FACTOR * B6_OUTCOME_MS }, RUNS, true),
        ];
        removeTree(dirname(repo));
        expect(fails).toEqual([]);
      },
      caseTimeout(40 * (RUNS + 2), FIXTURE_MS),
    );
  }

  // ---- P7 B8: the added History open time with a stash present ----

  // Plan.md "Budgets" B8 (decision 2026-12-08): run A after an outside drop, run B after an outside store; the sample is B minus A.
  // The cold pair is one A session and one B session, each from its first `open_history` send. The warm pairs follow in the B session.
  async function openToPaint(s: Session, since: number): Promise<{ open: number; painted: number }> {
    const v = await until<[number, number] | null>(
      s.c,
      "the History paint after an open_history send",
      `(() => { const o = window.__t064Ipc.find((x) => x[0] === 'open_history' && x[1] >= ${since}); if (o === undefined) return null; const m = ${PAINTED}.find((e) => e.startTime > o[1]); return m === undefined ? null : [o[1], m.startTime]; })()`,
      (x) => x !== null,
      OPEN_WAIT_MS,
    );
    return { open: v![0], painted: v![1] };
  }
  // The cold sample takes the CPU seconds of the owned Job since the app start.
  async function coldOpen(label: string, repo: string): Promise<{ ms: number; x: Sample }> {
    const s = await session(label, repo, groupShows(stashRows(repo)));
    try {
      const { open: at, painted } = await openToPaint(s, 0);
      const long = await s.c.evaluate<number[]>(`window.__t064Long.filter(([t, d]) => t < ${painted} && t + d > ${at}).map(([, d]) => d)`);
      const a = s.app.accounting();
      console.log(`READS ${TASK}: ${label}: ${await reads(s, at)}`);
      return { ms: painted - at, x: { ms: painted - at, cpu: (a.userMs + a.kernelMs) / 1000, bytes: privateBytes(s.app.pid), long, inputs: [] } };
    } finally {
      await end(s);
    }
  }
  // `workspace`: the page time from the last `read_workspace` reply to the mark. Near 0 in both runs of a pair, the workspace read and not the History open set the mark.
  async function warmOpen(s: Session, rows: readonly StashRow[], label: string): Promise<{ ms: number; workspace: number | null; step: Step }> {
    await until<boolean>(s.c, "no open layer before F5", nothingOpen, (v) => v);
    const marks = await s.c.evaluate<number>(`${PAINTED}.length`);
    const step = await timed(s, label, [`${PAINTED}.length > ${marks}`], () => press(s.c, "F5"), { limit: OPEN_WAIT_MS });
    const { open: at, painted } = await openToPaint(s, step.start);
    const reply = await s.c.evaluate<number | null>(`window.__t064Ipc.filter((e) => e[0] === 'read_workspace' && e[1] >= ${step.start} && e[2] !== null && e[2] <= ${painted}).map((e) => e[2]).at(-1) ?? null`);
    await idle(s);
    await until<boolean>(s.c, `the Stashes group after ${label}`, `${SETTLED} && ${groupShows(rows)}`, (v) => v);
    console.log(`READS ${TASK}: ${label}: ${await reads(s, step.start)}`);
    return { ms: painted - at, workspace: reply === null ? null : painted - reply, step };
  }
  // User decision 2026-12-15 (T121): B8 waits for idle after the outside change. The 1 s change poll (requests.ts `tick`) ran into a measured open.
  // Unfocused, requests.ts sends no poll. Focused, the change read is the first `read_workspace` sent after `from` that ended.
  // requests.ts `onWorkspace`: a `full` reply sends `read_refs`. `onRefs` sends `read_stashes` only when the page list holds an entry or the refs reply holds a `stash` ref.
  // After the outside drop of the last entry, neither holds, so the chain ends at `read_refs`.
  // Unverified: the start of the `read_submodule_work` page cycle after the change read. The wait checks only that no page read is in flight.
  const QUIET = [...IDLE, "read_submodule_work"];
  async function pollQuiet(s: Session, from: number, label: string): Promise<void> {
    const end = performance.now() + STEP_LIMIT_MS;
    const ended = (command: string, after: number) => s.ipc.calls().slice(from).find((t) => t.command === command && t.sent >= after && t.end !== null) ?? null;
    let full: boolean | null = null;
    for (;; await Bun.sleep(IDLE_POLL_MS)) {
      const quiet = QUIET.every((command) => s.ipc.pending(command).length === 0);
      const focused = await s.c.evaluate<boolean>("document.hasFocus()");
      const change = ended("read_workspace", -Infinity);
      if (change !== null && full === null) full = (await s.ipc.body<{ result?: { readKind?: string } }>(change)).result?.readKind === "full";
      const refs = change !== null && full === true ? ended("read_refs", change.end!) : null;
      const silent = refs !== null && !(await s.ipc.body<{ result?: { refs?: { kind?: string }[] } }>(refs)).result?.refs?.some((ref) => ref.kind === "stash") && (await s.c.evaluate<boolean>(groupShows([])));
      const chainEnded = change !== null && (full === false || (refs !== null && (silent || ended("read_stashes", refs.end!) !== null)));
      if (quiet && (!focused || chainEnded)) return;
      if (performance.now() >= end) throw new Error(`${label}: the change poll chain did not end within ${STEP_LIMIT_MS} ms: focus ${focused}, change read ${change !== null}, full ${full}, read_refs ${refs !== null}, ${QUIET.map((command) => `${command}=${s.ipc.pending(command).length}`).join(", ")}`);
    }
  }
  async function b8(label: string, repo: string, e: DatedEntry, enforce: boolean): Promise<string[]> {
    const git = windowsRun(repo);
    const name = `B8 ${label}`;
    const recs = new Map<string, Rec>();
    restorePerf(git, e, "none");
    const coldA = await coldOpen(`${label}-cold-a`, repo);
    restorePerf(git, e, "entry");
    const coldB = await coldOpen(`${label}-cold-b`, repo);
    console.log(`OBSERVATION ${TASK}: ${name} cold pair: A ${r1(coldA.ms)} ms, B ${r1(coldB.ms)} ms`);
    add(recs, name, -1, { ...coldB.x, ms: coldB.ms - coldA.ms });
    const s = await session(`${label}-warm`, repo, groupShows(stashRows(repo)));
    try {
      for (let run = 0; run <= RUNS; run++) {
        git(["stash", "drop", "-q"]);
        await pollQuiet(s, s.ipc.calls().length, `${name} A ${tagOf(run)}`);
        const a = await warmOpen(s, [], `${name} A ${tagOf(run)}`);
        git(["stash", "store", "-q", "-m", e.message, e.w]);
        await pollQuiet(s, s.ipc.calls().length, `${name} B ${tagOf(run)}`);
        const b = await warmOpen(s, stashRows(repo), `${name} B ${tagOf(run)}`);
        console.log(`OBSERVATION ${TASK}: ${name} ${tagOf(run)} pair: A ${r1(a.ms)} ms, B ${r1(b.ms)} ms; read_workspace reply to the mark: A ${a.workspace === null ? "none" : r1(a.workspace)} ms, B ${b.workspace === null ? "none" : r1(b.workspace)} ms`);
        add(recs, name, run, sampleOf(b.step, b.ms - a.ms));
      }
    } finally {
      await end(s);
    }
    return report(`${name}: B minus A`, recs.get(name), enforce ? { median: B8_MEDIAN_MS, max: B8_MAX_MS, cold: COLD_FACTOR * B8_MEDIAN_MS } : null, RUNS, enforce);
  }

  kase(
    "P7 M",
    reason,
    `B8: on M with a 1-day-old stash, the History open takes at most ${B8_MEDIAN_MS} ms more as a median of 10 pairs and at most ${B8_MAX_MS} ms more in each pair; the cold pair at most ${COLD_FACTOR * B8_MEDIAN_MS} ms more`,
    async () => {
      const { repo, e } = mCopy("entry");
      expect(await b8("M", repo, e, true)).toEqual([]);
      removeTree(dirname(repo));
    },
    caseTimeout(30 + 24 * (RUNS + 2), FIXTURE_MS),
  );

  kase(
    "P7 H200K",
    reason,
    "B8 record: on H200K with a 1-day-old stash, the added History open time of 10 pairs and the cold pair",
    async () => {
      const { repo, e } = h200kFixture();
      await b8("H200K", repo, e, false);
    },
    caseTimeout(30 + 24 * (RUNS + 2), FIXTURE_MS),
  );

  // ---- P8 WSL records (no budget): the open reads, and B1, B3, B4 of each action on M ----

  kase(
    "P8 S200",
    wslReason,
    `WSL record: the open of ${BULK} entries in ${WSL_DISTRO}, with both open read_stashes reads`,
    async () => {
      const { repo } = bulkRepo("p8-s200", BULK);
      const d = distroRepo("p8-s200", repo);
      const s = await session("p8-s200", d.folder, groupShows(parseStashList(d.git(STASH_LIST))), { wsl: true });
      await end(s);
    },
    caseTimeout(30, OPEN_WAIT_MS),
  );

  kase(
    "P8 M",
    wslReason,
    `WSL record: B1, B3, and B4 of each action on M in ${WSL_DISTRO} (1 warm-up run and ${WSL_RUNS} runs), with both open read_stashes reads`,
    async () => {
      const { repo, e } = mCopy("entry");
      const d = distroRepo("p8-m", repo);
      const s = await session("p8-m", d.folder, groupShows(parseStashList(d.git(STASH_LIST))), { wsl: true });
      try {
        for (const a of ACTS) {
          restorePerf(d.git, e, a.state);
          await f5(s, parseStashList(d.git(STASH_LIST)));
          const want = gitState(d.git);
          const recs = new Map<string, Rec>();
          for (let run = 0; run <= WSL_RUNS; run++) {
            await actRun(s, a, e, d.git, run, recs, null);
            restorePerf(d.git, e, a.state);
            await f5(s, parseStashList(d.git(STASH_LIST)));
            expect(gitState(d.git)).toEqual(want);
          }
          for (const b of ["B1", "B3", "B4"]) report(`WSL ${b} ${a.name}`, recs.get(b), null, WSL_RUNS, false);
        }
      } finally {
        await end(s);
      }
    },
    caseTimeout(40 * 5 * (WSL_RUNS + 1), FIXTURE_MS),
  );
});
