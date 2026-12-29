// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 on the packaged app: T052 terminal starts (SC-004), T053 Open in Explorer, T054 fonts and the font name IME record (SC-005), T057 access (SC-009).
// `Local: package`. CDP input and UI Automation patterns only, no OS input. T052 opens console windows and T053 an Explorer window. Each case closes its own windows.
// T058 budgets (plan.md "Budgets"): the T052 to T054 cases also measure the starts and the font change. Windows Sandbox gives no valid times, so a run there prints RECORD lines and checks no budget (`ARBARETO_TEST_SANDBOX=1`).
// Control on a changed app build: AppearancePage.tsx drops `isComposing` from the Enter handler. The T054 case turns red.

import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Terminal } from "../../src/contracts/tools";
import { fixtureDir, fixtureGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { processEntries } from "../git/win32";
import { printOrigin } from "../origin";
import { ACTION_WAIT_MS, appGate, END_MS, js, longTasks, START_MS, STEP_MS, uia, until, useApps, type Session } from "./autofetch-app";
import type { Cdp } from "./cdp";
import { COMMIT_VIEW, descendants, explorerReveal, explorerWindows, PROBE_TIMEOUT_MS, processRecords, shellOwnerSkip } from "./installed-app";
import { contrast, DENSITIES, density, duringComposition, emulate, focusOn, keyboardWalk, openSettings, press, SCHEMES, selectCommit, settle, typeInto, unnamed } from "./packaged-access";
import { PAGE, r1, RUNS, STEP_LIMIT_MS, timed } from "./path-tree-perf";
import { ControlType, expand, invoke } from "./uia";

for (const helper of ["./autofetch-app.ts", "./packaged-access.ts", "./installed-app.ts", "../../src/frontend/tools/open-tools.ts"]) printOrigin(helper, import.meta.dir);

const TASK = "018-T052";
const gate = appGate(TASK);
const kase = gate.reason === null ? test : test.skip;

// ---- App texts (018 plan.md) and page expressions ----

const TOOLS = "document.querySelector('[data-slot=terminal-choice]')";
const APPEARANCE = "document.querySelector('[data-slot=appearance]')";
const UPDATES = "document.querySelector('[data-slot=updates]')";
const PROXY = "document.querySelector('[data-key=\"http.proxy\"]')";
const LOG = "[...document.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent === 'Git command log')";
const MENU = "[...document.querySelectorAll('[role=menu]')].find((m) => !m.hasAttribute('data-closed') && m.textContent.includes('Open terminal'))";
const item = (label: string) => "[...((" + MENU + ")?.querySelectorAll('[role=menuitem]') ?? [])].find((i) => i.textContent.trim() === " + js(label) + ")";
const option = (root: string, label: string) => "[...((" + root + ")?.querySelectorAll('label') ?? [])].find((l) => l.textContent.trim() === " + js(label) + ")?.querySelector('input')";
const button = (root: string, label: string) => "[...((" + root + ")?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === " + js(label) + ")";
const FONT_FIELD = "(" + APPEARANCE + ")?.querySelector('input[type=text]')";
const REFUSAL = "(" + APPEARANCE + ")?.querySelector('p[role=alert]')";

const g = (repo: string, args: string[]) => fixtureGit(GIT!, repo, args).trim();
function build(name: string): { repo: string; c1: string } {
  const repo = fixtureDir(name);
  g(repo, ["init", "-q", "-b", "main"]);
  writeFileSync(join(repo, "a.txt"), "one\n");
  g(repo, ["add", "--", "a.txt"]);
  g(repo, ["commit", "-q", "--no-verify", "-m", "c1"]);
  return { repo, c1: g(repo, ["rev-parse", "HEAD"]) };
}
async function openMenu(s: Session): Promise<void> {
  await uia(s.app.pid, "Repository", ControlType.MenuItem, expand);
  await until<boolean>(s.c, "the Repository menu", "!!(" + item("Open terminal") + ")", (v) => v, ACTION_WAIT_MS);
}

// ---- T058 ----

const IN_SANDBOX = process.env.ARBARETO_TEST_SANDBOX === "1";
const OPEN_MS = 1_000;
const FONT_MS = 100;
const WARM = 3;
// The budgets name a limit and no statistic. The accepted reading of 022 T029: each warm run meets the limit, and the cold run takes at most 2 times the limit.
const COLD = 2;
function budget(what: string, runs: number[], limit: number): void {
  const [cold, ...warm] = runs as [number, ...number[]];
  console.log(`RECORD 018-T058 ${what}: cold ${r1(cold)} ms, warm ${js(warm.map(r1))} ms; budget ${limit} ms${IN_SANDBOX ? "; Windows Sandbox: not checked" : ""}`);
  if (!IN_SANDBOX) expect({ what, cold: cold <= COLD * limit, warm: Math.max(...warm) <= limit }).toEqual({ what, cold: true, warm: true });
}

// ---- T052 ----

const SYSTEM32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
// The installation root of Git for Windows is the first folder above `git.exe` that holds `git-bash.exe`.
function gitBash(): string | null {
  for (let dir = GIT ?? ""; dir !== "" && dir !== dirname(dir); dir = dirname(dir)) if (existsSync(join(dir, "git-bash.exe"))) return join(dir, "git-bash.exe");
  return null;
}
// The programs of 018 research.md R2. Null: the program is not on this PC.
const PROGRAMS: [Terminal, string, string | null][] = [
  ["windowsPowerShell", "powershell.exe", join(SYSTEM32, "WindowsPowerShell", "v1.0", "powershell.exe")],
  ["gitBash", "git-bash.exe", gitBash()],
  ["windowsTerminal", "wt.exe", Bun.which("wt.exe")],
  ["pwsh", "pwsh.exe", Bun.which("pwsh.exe")],
];

type Started = { pid: number; created: number; path: string | null; line: string | null };
// Watches CIM from before the click, so a program that ends early still shows. The script ends at the first match or after ACTION_WAIT_MS.
async function watchChild(parent: number, name: string): Promise<{ started: Promise<Started>; stop(): void }> {
  const script = `[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
[void](Get-CimInstance Win32_Process -Filter "ProcessId=${parent}")
# A program of an earlier run can still be in the list.
$old = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=${parent} AND Name='${name}'" | ForEach-Object { $_.ProcessId })
[Console]::Out.WriteLine('ready')
$end = [DateTime]::UtcNow.AddMilliseconds(${ACTION_WAIT_MS})
while ([DateTime]::UtcNow -lt $end) {
  $p = Get-CimInstance Win32_Process -Filter "ParentProcessId=${parent} AND Name='${name}'" | Where-Object { $old -notcontains $_.ProcessId } | Select-Object -First 1
  if ($null -ne $p) { ConvertTo-Json -Compress -InputObject @{ pid = $p.ProcessId; created = [DateTimeOffset]::new($p.CreationDate).ToUnixTimeMilliseconds(); path = $p.ExecutablePath; line = $p.CommandLine }; exit 0 }
}
exit 3`;
  const proc = Bun.spawn([join(SYSTEM32, "WindowsPowerShell", "v1.0", "powershell.exe"), "-NoProfile", "-NonInteractive", "-Command", script], { stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: ACTION_WAIT_MS + PROBE_TIMEOUT_MS });
  const reader = proc.stdout.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  while (!text.includes("\n")) {
    const { value, done } = await reader.read();
    if (done) throw new Error("the process watch ended before it was ready");
    text += value;
  }
  const started = (async () => {
    for (let r = await reader.read(); !r.done; r = await reader.read()) text += r.value;
    if ((await proc.exited) !== 0) throw new Error(`no ${name} with the parent ${parent} started within ${ACTION_WAIT_MS} ms`);
    return JSON.parse(text.slice(text.indexOf("\n") + 1)) as Started;
  })();
  // The caller reads the result after its click. A rejection before that is not unhandled.
  started.catch(() => undefined);
  return { started, stop: () => proc.kill() };
}
// A running Windows Terminal takes the new tab into its own process, and no documented command closes one tab of it.
const terminalRuns = () => processEntries().some((p) => p.name.toLowerCase() === "windowsterminal.exe");
// `wt.exe` starts `WindowsTerminal.exe` with its own arguments and ends, so CIM can show no path and no command line for `wt.exe`.
async function terminalOf(wt: Started): Promise<{ pid: number; commandLine: string | null }> {
  for (const end = performance.now() + ACTION_WAIT_MS; ; await Bun.sleep(100)) {
    const own = processRecords().find((r) => r.parent === wt.pid && r.name.toLowerCase() === "windowsterminal.exe");
    if (own) return own;
    if (performance.now() >= end) throw new Error(`no WindowsTerminal.exe with the parent ${wt.pid} within ${ACTION_WAIT_MS} ms`);
  }
}
const fold = (path: string | null) => (path === null ? null : path.toLowerCase());

// ---- T054 ----

type FontFacts = Record<"message" | "id" | "diff", { family: string; size: number }>;
async function fonts(s: Session, c1: string): Promise<FontFacts> {
  await uia(s.app.pid, COMMIT_VIEW, ControlType.Button, invoke);
  const message = "document.querySelector('[data-view=commit] textarea[aria-label=\"Commit message\"]')";
  await until<boolean>(s.c, "the message box", "!!(" + message + ")?.checkVisibility()", (v) => v, ACTION_WAIT_MS);
  const read = (e: string) => s.c.evaluate<{ family: string; size: number }>("(() => { const s = getComputedStyle(" + e + "); return { family: s.fontFamily, size: Number.parseFloat(s.fontSize) }; })()");
  const box = await read(message);
  await uia(s.app.pid, "History", ControlType.Button, invoke);
  await selectCommit(s.c, c1);
  const id = "document.querySelector('[data-history-list] [data-row-id=" + js(c1) + "] span.font-mono')";
  const diff = "[...document.querySelectorAll('[data-slot=\"history-diff\"] *')].map((e) => e.shadowRoot?.querySelector('[data-line-type]')).find((e) => e)";
  await until<boolean>(s.c, "the diff line", "!!(" + diff + ")", (v) => v, ACTION_WAIT_MS);
  return { message: box, id: await read(id), diff: await read(diff) };
}
const setSize = (c: Cdp, label: string, value: string) =>
  c.evaluate("(() => { const s = [...(" + APPEARANCE + ").querySelectorAll('label')].find((l) => l.querySelector('span')?.textContent === " + js(label) + ").querySelector('select'); s.value = " + js(value) + "; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");

describe("018 tools in the packaged app", () => {
  const apps = useApps(TASK);
  useFixtureRoot();

  for (const [choice, program, found] of PROGRAMS) {
    const absent =
      gate.reason !== null ? null : found === null ? "missing capability " + program : choice === "windowsTerminal" && terminalRuns() ? "a WindowsTerminal.exe already runs and would take the new tab" : null;
    if (absent !== null) console.log(`SKIP ${TASK} ${choice}: ${absent} (unverified)`);
    (absent === null ? kase : test.skip)(
      `T052, SC-004: Open terminal with the choice ${choice} starts ${program} as a child of the app`,
      async () => {
        const w = build(choice);
        const s = await apps.start(gate.installed!, choice, w.repo, {
          settings: { terminal: choice },
          prepare: ({ env }) => {
            if (choice !== "gitBash") return;
            // Select Git finds Git through PATH. 018 research.md R2: the app looks two levels above that file, so `ucrt64\bin\git.exe` of a Git Bash PATH names the wrong root.
            const path = Object.keys(env).find((key) => key.toLowerCase() === "path") ?? "Path";
            env[path] = join(dirname(found!), "cmd") + ";" + (env[path] ?? "");
          },
        });
        const starts: number[] = [];
        for (let run = 0; run <= WARM; run++) {
          if (choice === "windowsTerminal") {
            for (const end = performance.now() + ACTION_WAIT_MS; terminalRuns(); await Bun.sleep(100))
              if (performance.now() >= end) throw new Error("a WindowsTerminal.exe that this case did not start runs, so the case opens no tab");
          }
          await openMenu(s);
          const watch = await watchChild(s.app.pid, program);
          try {
            const clicked = await s.c.evaluate<number>("(() => { const t = Date.now(); (" + item("Open terminal") + ").click(); return t; })()");
            const started = await watch.started;
            starts.push(started.created - clicked);
            console.log(`OBSERVATION ${TASK} ${choice}: ${js(started)}`);
            const terminal = choice === "windowsTerminal" ? await terminalOf(started) : null;
            const top = terminal?.pid ?? started.pid;
            const tree = [top, ...descendants(top).map((r) => r.pid)];
            for (const pid of tree) {
              try {
                process.kill(pid);
              } catch (error) {
                // The program can end between the read and this call.
                if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
              }
            }
            // An App Execution Alias starts a packaged file, so its image path is not the path of the alias.
            if (choice === "windowsPowerShell" || choice === "gitBash") expect(fold(started.path)).toBe(fold(found));
            else if (terminal === null) expect(started.path).not.toBeNull();
            if (choice === "gitBash") expect(started.line).toContain("--cd=" + realpathSync.native(w.repo));
            if (terminal !== null) expect(terminal.commandLine).toMatch(/ -d \.\s*$/);
          } finally {
            watch.stop();
          }
        }
        budget("Open terminal, " + choice + ", click to process start", starts, OPEN_MS);
        await apps.end(s);
      },
      START_MS + (WARM + 1) * (10 * STEP_MS + 2 * PROBE_TIMEOUT_MS + ACTION_WAIT_MS) + END_MS,
    );
  }

  kase(
    "T052, SC-004: with no pwsh.exe in PATH, Open terminal names the missing program within 1 s and starts nothing",
    async () => {
      const w = build("missing");
      const s = await apps.start(gate.installed!, "missing", w.repo, {
        settings: { terminal: "pwsh" },
        prepare: ({ env }) => {
          for (const key of Object.keys(env)) if (key.toLowerCase() === "path") delete env[key];
          // Select Git finds Git through PATH.
          env.Path = SYSTEM32 + ";" + dirname(GIT!);
        },
      });
      await openMenu(s);
      const text = "Arbareto did not find pwsh.exe. It searched the folders of PATH.";
      await s.c.evaluate("window.__ms = null; const t0 = performance.now(); new MutationObserver(() => { if (window.__ms === null && document.body.textContent.includes(" + js(text) + ")) window.__ms = performance.now() - t0; }).observe(document.body, { subtree: true, childList: true, characterData: true }); (" + item("Open terminal") + ").click(); true");
      const ms = await until<number | null>(s.c, "the text of the missing program", "window.__ms", (v) => v !== null, ACTION_WAIT_MS);
      console.log(`RECORD ${TASK} missing program: ${ms!.toFixed(1)} ms`);
      expect(ms!).toBeLessThanOrEqual(1_000);
      expect(descendants(s.app.pid).filter((r) => r.name.toLowerCase() === "pwsh.exe")).toEqual([]);
      await apps.end(s);
    },
    START_MS + 10 * STEP_MS + END_MS,
  );

  const shell = gate.reason === null ? shellOwnerSkip() : null;
  if (shell !== null) console.log(`SKIP ${TASK} T053: ${shell} (unverified)`);
  (shell === null ? kase : test.skip)(
    "T053: Open in Explorer opens a new Explorer window on the repository folder",
    async () => {
      const w = build("explorer");
      const s = await apps.start(gate.installed!, "explorer", w.repo);
      for (let run = 0; run <= WARM; run++) {
        await openMenu(s);
        const before = explorerWindows();
        await s.c.evaluate("(" + item("Open in Explorer") + ").click(); true");
        // The probe closes only the window that is not in `before`.
        const { found, preexisting } = explorerReveal(realpathSync.native(w.repo), before);
        expect({ run, found, preexisting }).toEqual({ run, found: true, preexisting: false });
      }
      // Explorer can serve the start in a process that runs already, so no process record marks it. The shell answers after `ShellExecuteExW` with SEE_MASK_NOASYNC returns, so the end of the call bounds the start.
      await s.ipc.wait("open_repository_folder", WARM + 1, ACTION_WAIT_MS);
      const calls = s.ipc.calls().filter((call) => call.command === "open_repository_folder");
      budget("Open in Explorer, request to the end of ShellExecuteExW", calls.map((call) => (call.end! - call.sent) * 1000), OPEN_MS);
      await apps.end(s);
    },
    START_MS + (WARM + 1) * (10 * STEP_MS + 3 * PROBE_TIMEOUT_MS) + END_MS,
  );

  kase(
    "T054, SC-005: Enter during a composition in the font name applies nothing; the committed name and the sizes reach the message box, the diff line, and the ID cell, also after a restart",
    async () => {
      const w = build("fonts");
      const s = await apps.start(gate.installed!, "fonts", w.repo);
      const before = await fonts(s, w.c1);
      await openSettings(s, "Appearance", option(APPEARANCE, "Font name"));
      await setSize(s.c, "Code text size", "17");
      await s.c.evaluate("(" + option(APPEARANCE, "Font name") + ").click(); true");
      await duringComposition(TASK, s.c, "Font name", FONT_FIELD, "Consolas", "Enter");
      expect(s.ipc.calls().filter((call) => call.command === "set_fonts")).toEqual([]);
      expect(await s.c.evaluate<string>("document.documentElement.style.getPropertyValue('--font-code')")).toBe("");
      await s.c.send("Input.insertText", { text: "Consolas" });
      await until<string>(s.c, "the committed name", "(" + FONT_FIELD + ").value", (v) => v === "Consolas");
      await press(s.c, "Enter");
      await s.ipc.wait("set_fonts", 1, ACTION_WAIT_MS);
      const scale = await s.c.evaluate<number>("Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--text-scale'))");
      const check = (what: string, now: FontFacts) => {
        console.log(`OBSERVATION ${TASK} fonts ${what}: ${js(now)}`);
        for (const [part, { family, size }] of Object.entries(now)) {
          expect({ what, part, family: family.split(",")[0]!.replaceAll('"', "") }).toEqual({ what, part, family: "Consolas" });
          if (part !== "id") expect(size).toBeCloseTo(17 * scale, 1);
        }
      };
      for (const [part, { family }] of Object.entries(before)) expect({ part, consolas: family.startsWith("Consolas") || family.startsWith('"Consolas"') }).toEqual({ part, consolas: false });
      check("after Apply", await fonts(s, w.c1));
      const stored = join(s.env.set.ARBARETO_PROFILE_ROOT, "config", "settings.json");
      await apps.end(s);
      // The second start has its own profile folder. It gets the settings that the app wrote.
      // `start` selects Git and opens the repository, so these two keys stay out.
      const { git: _, lastRepository: __, ...settings } = JSON.parse(readFileSync(stored, "utf8")) as Record<string, unknown>;
      const again = await apps.start(gate.installed!, "fonts-again", w.repo, { settings });
      check("after a restart", await fonts(again, w.c1));

      // T058: Enter in the font name to the first frame after the new font reaches the History list and the diff. They stay mounted behind the settings, so the time holds no paint of them. The Commit view is not mounted there.
      expect(await again.c.evaluate<boolean>(PAGE)).toBe(true);
      await openSettings(again, "Appearance", FONT_FIELD);
      const roots = [["document.querySelector('[data-history-list]')", "--font-mono"], ["document.querySelector('[data-slot=\"history-diff\"]')", "--diffs-font-family"]] as const;
      for (const [root] of roots) await until<boolean>(again.c, root, "!!(" + root + ")", (v) => v, ACTION_WAIT_MS);
      const times: number[] = [];
      const long: number[] = [];
      for (let run = 0; run <= RUNS; run++) {
        const name = run % 2 === 0 ? "Courier New" : "Consolas";
        await focusOn(again.c, FONT_FIELD, "the font name");
        await typeInto(again.c, FONT_FIELD, name);
        await settle(again.c);
        const from = await again.c.evaluate<number>("performance.now()");
        const applied = roots.map(([root, property]) => "getComputedStyle(" + root + ").getPropertyValue('" + property + "').trim().startsWith(" + js(js(name)) + ")").join(" && ");
        // The first frame runs its callbacks before its paint, so the check holds one frame longer. `arm` calls it once with the old font, which resets the mark.
        const [ms] = await timed(again.c, `font change run ${run}`, ["((ok) => { const seen = window.__fontSeen === true; window.__fontSeen = ok; return ok && seen; })(" + applied + ")"], () => press(again.c, "Enter"), STEP_LIMIT_MS);
        times.push(ms!);
        await settle(again.c);
        // The Long Tasks observer reports in a later task.
        await Bun.sleep(100);
        long.push(...(await longTasks(again.c)).filter((t) => t.start >= from).map((t) => t.duration));
      }
      console.log(`RECORD 018-T058 font change: main-thread tasks above 50 ms: ${js(long.map(r1))}; budget none`);
      budget("font change", times, FONT_MS);
      if (!IN_SANDBOX) expect(long).toEqual([]);
      await apps.end(again);
    },
    2 * START_MS + 40 * STEP_MS + (RUNS + 1) * 3 * ACTION_WAIT_MS + 2 * END_MS,
  );

  kase(
    "T057, SC-009: names, visible focus, and 4.5:1 texts of the Repository menu, the Tools, Appearance, and Updates pages, the proxy key, and the Git command log in each scheme and density",
    async () => {
      const w = build("access");
      const s = await apps.start(gate.installed!, "access", w.repo);
      const texts = (root: string, selector: string) => "(" + root + ").querySelector(" + js(selector) + ")";
      const schemes = async (what: string, root: string, targets: [string, string][]) => {
        await s.c.evaluate("(" + targets[0]![1] + ").scrollIntoView({ block: 'nearest' }); true");
        for (const scheme of SCHEMES) {
          await emulate(s.c, scheme);
          expect({ what, scheme, unnamed: await unnamed(s.c, root) }).toEqual({ what, scheme, unnamed: [] });
          await contrast(TASK, s.c, scheme, targets.map(([name, e]) => [what + " " + name, e]));
        }
        await s.c.send("Emulation.setEmulatedMedia", { features: [] });
      };
      for (const d of DENSITIES) {
        await density(s, d);
        await openMenu(s);
        await settle(s.c);
        await schemes(d + " Repository menu", MENU, [["Open terminal", item("Open terminal")], ["Open in Explorer", item("Open in Explorer")]]);
        await press(s.c, "Escape");
        await until<boolean>(s.c, "the closed menu", "document.querySelector('[role=menu]') === null", (v) => v);

        await openSettings(s, "Tools", TOOLS);
        // One Tab stop holds the radio group, so the walk ends where it starts.
        await keyboardWalk(s.c, option(TOOLS, "Windows Terminal"), option(TOOLS, "Windows Terminal"), "Tools");
        await schemes(d + " Tools", TOOLS, [["heading", texts(TOOLS, "h3")], ["option", texts(TOOLS, "label")], ["note", texts(TOOLS, "p:last-child")]]);

        await openSettings(s, "Appearance", option(APPEARANCE, "Font name"));
        await s.c.evaluate("(" + option(APPEARANCE, "Font name") + ").click(); true");
        await typeInto(s.c, FONT_FIELD, " a");
        await press(s.c, "Enter");
        await until<string | null>(s.c, "the refusal", "(" + REFUSAL + ")?.textContent.trim() ?? null", (v) => v === "Remove the space at the start or the end.", ACTION_WAIT_MS);
        await keyboardWalk(s.c, FONT_FIELD, button(APPEARANCE, "Reset"), "Appearance");
        await schemes(d + " Appearance", APPEARANCE, [["heading", texts(APPEARANCE, "h3")], ["refusal", REFUSAL], ["preview", texts(APPEARANCE, "[data-slot=code-preview]")], ["Apply", button(APPEARANCE, "Apply")], ["Reset", button(APPEARANCE, "Reset")]]);

        await openSettings(s, "Updates", UPDATES);
        await schemes(d + " Updates", UPDATES, [["heading", texts(UPDATES, "h3")], ["note", texts(UPDATES, "p:last-child")]]);

        await openSettings(s, "Advanced", PROXY);
        await schemes(d + " proxy key", "(" + PROXY + ").closest('[data-view=settings]')", [["label", texts(PROXY, "span")], ["key", texts(PROXY, ".font-mono")]]);

        await uia(s.app.pid, "View", ControlType.MenuItem, expand);
        await uia(s.app.pid, "Git command log", ControlType.MenuItem, invoke);
        await until<boolean>(s.c, "the log rows", "!!(" + LOG + ")?.querySelector('[role=option]')", (v) => v, ACTION_WAIT_MS);
        await until<boolean>(s.c, "the unmounted View menu", "document.querySelector('[role=menu]') === null", (v) => v);
        await focusOn(s.c, "(" + LOG + ").querySelector('[role=listbox]')", "the log list");
        await schemes(d + " command log", LOG, [["heading", texts(LOG, "h2")], ["row", texts(LOG, "[role=option]")]]);
        await s.c.evaluate("(" + LOG + ").querySelector('button[aria-label^=Close]').click(); true");
        await until<boolean>(s.c, "the closed log", "!(" + LOG + ")", (v) => v);
      }
      await apps.end(s);
    },
    START_MS + 60 * STEP_MS + END_MS,
  );
});
