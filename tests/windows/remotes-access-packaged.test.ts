// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 022 in the packaged app-folder copy (`ARBARETO_APP_DIR`), the parts that remotes-packaged.test.ts does not hold:
// T026 names, visible focus, contrast, forced colors, and both densities (FR-026). T027 no credential in the output of the app (FR-003, SC-002).
// T039 the quickstart.md steps 1, 3, 5, and 8. T028 the Prune check under "PuTTY (plink)" (FR-018, FR-024, 003 FR-037). T030 IME evidence for the Name, URL, and New name fields (constitution VI).
// `Local: package`. The cases send CDP input and UI Automation patterns, and no OS input.
// T027 asks the DNS resolver for `example.invalid`. RFC 6761 section 6.4 gives that name no address.
// Controls on a changed app build: T026 `initialFocus` on the confirm button; T027 keep the user information in the `listRemotes` URL text.
// Controls on a changed app build: T028 run the check without the `pageant` step; T030 send the review from `onChange`.

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureDir, fixtureGit, FIXTURE_ROOT, ownedGit, useFixtureRoot } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { makeKeyPair, sshTools } from "../support/ssh-server";
import { ACTION_WAIT_MS, appGate, commandLog, END_MS, js, START_MS, STEP_MS, uia, until, useApps, type Session } from "./autofetch-app";
import { keyEvents, MOD, type Cdp } from "./cdp";
import { PROBE_TIMEOUT_MS, processRecords, SETTLED, type ProcessRecord } from "./installed-app";
import { chooseItem, contrast, DENSITIES, density, emulate, focusOn, focusShows, keyboardWalk, openSettings, press, SCHEMES, settle, themeSkip, typeInto, unnamed, type Scheme } from "./packaged-access";
import { ControlType, invoke } from "./uia";

for (const helper of ["./autofetch-app.ts", "./packaged-access.ts"]) printOrigin(helper, import.meta.dir);

const TASK = "022-T026";
const gate = appGate(TASK);
const kase = gate.reason === null ? test : test.skip;
// A DNS answer can take longer than one action.
const NETWORK_WAIT_MS = 120_000;
const POLL_MS = 200;

// ---- Page expressions (src/frontend/settings/RemotesPage.tsx) ----

const PAGE = "document.querySelector('[data-slot=remotes-page]')";
const LIST = "(" + PAGE + ")?.querySelector('[role=listbox]')";
const FORM = "document.querySelector('[data-slot=remote-form]')";
const ALERT = "(" + FORM + ")?.querySelector('[role=alert]')";
const DIALOG = "[...document.querySelectorAll('[role=alertdialog],[role=dialog]')].find((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))";
const TOOL_STOP = "(" + PAGE + ")?.querySelector('[role=toolbar] [tabindex=\"0\"]')";
const button = (scope: string, text: string) => "[...((" + scope + ")?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === " + js(text) + ")";
const tool = (text: string) => button("(" + PAGE + ")?.querySelector('[role=toolbar]')", text);
const field = (label: string) => "([...((" + FORM + ")?.querySelectorAll('label') ?? [])].find((l) => l.firstChild?.textContent === " + js(label) + ")?.querySelector('input') ?? null)";
const row = (remote: string) => "(" + PAGE + ")?.querySelector('[data-remote=" + js(remote) + "]')";
const NOTICE = "[...((" + PAGE + ")?.querySelectorAll('[role=status] p') ?? [])].map((p) => p.textContent)";
const T = {
  add: "Add remote",
  changeUrl: "Change URL…",
  rename: "Rename…",
  remove: "Remove…",
  prune: "Prune…",
  password: "Remove the password from the URL. Arbareto does not store passwords in Git configuration.",
  pruneFailed: (remote: string) => "Arbareto cannot check " + remote + ". No branch is deleted. Select Details for the Git output.",
  pruneCanceled: "The check stopped. No branch is deleted.",
};

const g = (cwd: string, args: string[], allowExit = [0]) => ownedGit(GIT!, FIXTURE_ROOT, cwd, args, { allowExit }).toString("utf8");
const remoteConfig = (repo: string) => g(repo, ["config", "--local", "--get-regexp", "^remote\\."], [0, 1]);
function repoWith(label: string, remotes: Record<string, string>): string {
  const repo = fixtureDir(label);
  fixtureGit(GIT!, repo, ["init", "-q", "-b", "main"]);
  fixtureGit(GIT!, repo, ["commit", "-q", "--allow-empty", "-m", "one"]);
  for (const [name, url] of Object.entries(remotes)) fixtureGit(GIT!, repo, ["remote", "add", name, url]);
  return repo;
}
// Selects `remote` and starts the toolbar action `label` by keyboard.
async function act(s: Session, remote: string | null, label: string): Promise<void> {
  await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
  if (remote !== null) {
    await until<boolean>(s.c, "the row " + remote, "!!(" + row(remote) + ")", (v) => v, ACTION_WAIT_MS);
    await s.c.evaluate("(" + row(remote) + ").click(); true");
    await until<string | null>(s.c, "the selected row " + remote, "(" + row(remote) + ")?.getAttribute('aria-selected') ?? null", (v) => v === "true");
  }
  await until<boolean>(s.c, label + " available", "!!(" + tool(label) + ") && (" + tool(label) + ").getAttribute('aria-disabled') !== 'true'", (v) => v, ACTION_WAIT_MS);
  await focusOn(s.c, tool(label), label);
  await press(s.c, "Enter");
}
const openRemotes = (s: Session) => openSettings(s, "Remotes", LIST);
const openDetails = async (s: Session) => {
  const toggle = "document.querySelector('[data-slot=status-region] footer button[aria-expanded]')";
  await until<boolean>(s.c, "the status Details button", "!!(" + toggle + ")", (v) => v, ACTION_WAIT_MS);
  await s.c.evaluate("(" + toggle + ").getAttribute('aria-expanded') === 'true' || (" + toggle + ").click(); true");
  await until<boolean>(s.c, "the status Details", "document.querySelector('[data-slot=status-area]') !== null", (v) => v);
};

// ---- T027: the outputs of the app ----

const NEEDLE = "secret-t027";
const SECRET_URL = "https://user:" + NEEDLE + "@example.invalid/r.git";
const holds = (b: Buffer) => b.includes(NEEDLE) || b.includes(Buffer.from(NEEDLE, "utf16le"));
function fileHits(root: string): { files: number; hits: string[] } {
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
  return { files: files.length, hits: files.filter((f) => holds(readFileSync(f))) };
}
async function pageHits(c: Cdp): Promise<string[]> {
  await c.send("Accessibility.enable");
  const tree = js(await c.send("Accessibility.getFullAXTree"));
  if (!tree.includes("example.invalid")) throw new Error("the accessible tree does not hold the remote rows");
  const page = await c.evaluate<string>("document.documentElement.outerHTML + [...document.querySelectorAll('input,textarea')].map((e) => e.value).join('\\n')");
  return [...(tree.includes(NEEDLE) ? ["accessible tree"] : []), ...(page.includes(NEEDLE) ? ["page"] : [])];
}
async function replyHits(s: Session): Promise<string[]> {
  const hits: string[] = [];
  for (const call of s.ipc.calls().filter((x) => x.end !== null)) {
    const r = (await s.c.send("Network.getResponseBody", { requestId: call.requestId })) as { body: string; base64Encoded: boolean };
    if (holds(Buffer.from(r.body, r.base64Encoded ? "base64" : "utf8"))) hits.push(call.command);
  }
  return hits;
}

// ---- T028: PuTTY ----

const PUTTY_DIR = process.env.ARBARETO_TEST_PUTTY_DIR ?? "";
const HAS_PUTTY = PUTTY_DIR !== "" && ["plink.exe", "pageant.exe", "puttygen.exe"].every((p) => existsSync(join(PUTTY_DIR, p)));
const tools = gate.reason === null && HAS_PUTTY ? sshTools(GIT!) : null;
const puttyReason =
  gate.reason ??
  (process.env.ARBARETO_TEST_SANDBOX !== "1" ? "missing capability sandbox: the case starts PuTTY programs (set ARBARETO_TEST_SANDBOX=1 in Windows Sandbox)"
  : !HAS_PUTTY ? "missing capability putty: set ARBARETO_TEST_PUTTY_DIR to a folder with plink.exe, pageant.exe, and puttygen.exe"
  : tools === null ? "missing capability ssh-tools: no ssh-keygen next to Git"
  : null);
if (gate.reason === null && puttyReason !== null) console.log("SKIP " + TASK + " T028 real PuTTY: " + puttyReason + " (unverified)");

// The key of data-model §10 comes from the registration reply, as the app itself gets it.
async function worktreeKey(s: Session): Promise<string> {
  for (const call of s.ipc.calls().filter((x) => x.end !== null)) {
    const reply = await s.ipc.body<{ result?: { worktreeKey?: unknown } | null }>(call).catch(() => null);
    if (typeof reply?.result?.worktreeKey === "string") return reply.result.worktreeKey;
  }
  throw new Error("no IPC reply holds a worktreeKey");
}
async function processUntil(what: string, match: (r: ProcessRecord) => boolean, ms: number): Promise<ProcessRecord> {
  for (const end = performance.now() + ms; ; await Bun.sleep(POLL_MS)) {
    const found = processRecords().find(match);
    if (found !== undefined) return found;
    if (performance.now() >= end) throw new Error("no " + what + " process within " + ms + " ms");
  }
}

describe("feature 022 Remotes page, access and output", () => {
  const apps = useApps(TASK);
  useFixtureRoot();

  // One state in one scheme: names, contrast of the visible texts, and the keyboard walk.
  async function check(s: Session, scheme: Scheme, state: string, root: string, texts: [string, string][], walk: [string, string]): Promise<void> {
    await emulate(s.c, scheme);
    expect({ state, scheme, unnamed: await unnamed(s.c, root) }).toEqual({ state, scheme, unnamed: [] });
    await contrast(TASK, s.c, scheme, texts.map(([name, e]) => [state + " " + name, e]));
    await keyboardWalk(s.c, walk[0], walk[1], state + " " + scheme);
  }
  const listTexts: [string, string][] = [
    ["remote name", "(" + row("origin") + ").querySelector('[data-slot=remote-name]')"],
    ["muted push line", "[...(" + row("origin") + ").querySelectorAll('span')].find((e) => e.textContent === 'Push: same as fetch')"],
    ["toolbar button", tool(T.add)],
  ];
  const all = async (s: Session, schemes: readonly Scheme[], name: string) => {
    for (const scheme of schemes) await check(s, scheme, name + " list", PAGE, listTexts, [TOOL_STOP, LIST]);
    await act(s, null, T.add);
    await until<boolean>(s.c, "the Add form", "!!(" + field("Name") + ")", (v) => v);
    await press(s.c, "Enter");
    await until<boolean>(s.c, "the refusal", "!!(" + ALERT + ")", (v) => v);
    for (const scheme of schemes) await check(s, scheme, name + " form", FORM, [["refusal", ALERT], ["note", "(" + FORM + ").querySelector('p:not([role])')"]], [field("Name"), button(FORM, "Add")]);
    await focusOn(s.c, field("Name"), "the Name field");
    await press(s.c, "Escape");
    await until<boolean>(s.c, "the closed form", "!(" + FORM + ")", (v) => v);
    await act(s, "origin", T.remove);
    await until<boolean>(s.c, "the Remove dialog with Cancel focused", "!!(" + DIALOG + ") && document.activeElement === (" + button(DIALOG, "Cancel") + ")", (v) => v, ACTION_WAIT_MS);
    expect({ name, visible: await focusShows(s.c) }).toEqual({ name, visible: true });
    const title = "document.getElementById((" + DIALOG + ").getAttribute('aria-labelledby'))";
    const body = "document.getElementById((" + DIALOG + ").getAttribute('aria-describedby'))";
    for (const scheme of schemes) await check(s, scheme, name + " Remove dialog", DIALOG, [["title", title], ["body", body], ["confirm button", button(DIALOG, "Remove remote")]], [button(DIALOG, "Cancel"), button(DIALOG, "Remove remote")]);
    await press(s.c, "Escape");
    await until<boolean>(s.c, "the closed dialog", "!(" + DIALOG + ")", (v) => v);
  };

  kase(
    "T026: names, visible focus, and 4.5:1 texts of the list, the Add form with a refusal, and the Remove dialog in dark, light, and forced colors and in both densities",
    async () => {
      const repo = repoWith("t026", { origin: join(FIXTURE_ROOT, "t026-origin.git") });
      const s = await apps.start(gate.installed!, "t026", repo);
      for (const d of DENSITIES) {
        await density(s, d);
        await openRemotes(s);
        await all(s, SCHEMES, d);
      }
      expect(remoteConfig(repo)).toContain("remote.origin.url ");
      await apps.end(s);
    },
    START_MS + 300 * STEP_MS + END_MS,
  );

  const themeReason = themeSkip(TASK, gate.reason);
  (themeReason === null ? test : test.skip)(
    "T026 in a Windows contrast theme (user-attended): forced colors are active, and names, focus, and 4.5:1 texts hold",
    async () => {
      const s = await apps.start(gate.installed!, "t026-theme", repoWith("t026-theme", { origin: join(FIXTURE_ROOT, "t026-origin.git") }));
      await openRemotes(s);
      await emulate(s.c, "windows-contrast");
      expect(await s.c.evaluate<boolean>("matchMedia('(forced-colors: active)').matches")).toBe(true);
      await all(s, ["windows-contrast"], "theme");
      await apps.end(s);
    },
    START_MS + 80 * STEP_MS + END_MS,
  );

  kase(
    "T027: after the list, an Add refusal, Change URL, and a failed Prune check, no page text, accessible name, IPC reply, command record, or profile file holds the password",
    async () => {
      const repo = repoWith("t027", { origin: SECRET_URL, old: SECRET_URL });
      // The control of the search: the Git configuration of the user holds the password.
      expect(fileHits(join(repo, ".git")).hits).toEqual([join(repo, ".git", "config")]);
      const s = await apps.start(gate.installed!, "t027", repo);
      await openRemotes(s);
      const hits: Record<string, string[]> = { list: await pageHits(s.c) };

      await act(s, null, T.add);
      await until<boolean>(s.c, "the Add form", "!!(" + field("URL") + ")", (v) => v);
      await typeInto(s.c, field("Name"), "third");
      await typeInto(s.c, field("URL"), SECRET_URL);
      await press(s.c, "Enter");
      await until<string | null>(s.c, "the password refusal", "(" + ALERT + ")?.textContent ?? null", (v) => v === T.password, ACTION_WAIT_MS);
      // The field keeps the text that the user typed. The page may not hold it after the form closes.
      await press(s.c, "Escape");
      await until<boolean>(s.c, "the closed form", "!(" + FORM + ")", (v) => v);
      hits.refusal = await pageHits(s.c);

      await act(s, "old", T.changeUrl);
      await until<string | null>(s.c, "the empty URL field", "(" + field("URL") + ")?.value ?? null", (v) => v === "");
      await typeInto(s.c, field("URL"), "https://example.invalid/new.git");
      await press(s.c, "Enter");
      await until<boolean>(s.c, "the new URL in the row", "((" + row("old") + ")?.textContent ?? '').includes('https://example.invalid/new.git')", (v) => v, ACTION_WAIT_MS);
      hits.changeUrl = await pageHits(s.c);

      await act(s, "origin", T.prune);
      await until<string[]>(s.c, "the failed check", NOTICE, (v) => v.includes(T.pruneFailed("origin")), NETWORK_WAIT_MS);
      await openDetails(s);
      hits.prune = await pageHits(s.c);
      hits.replies = await replyHits(s);
      const records = await commandLog(s.c);
      expect(records.some((r) => r.policy === "remote")).toBe(true);
      hits.commandLog = records.filter((r) => js(r).includes(NEEDLE)).map((r) => r.policy);
      await apps.end(s);
      const profile = fileHits(s.env.set.ARBARETO_PROFILE_ROOT);
      console.log("OBSERVATION " + TASK + " T027: " + s.ipc.calls().length + " IPC calls, " + records.length + " command records, " + profile.files + " profile files searched");
      hits.profile = profile.hits;
      expect(hits).toEqual({ list: [], refusal: [], changeUrl: [], prune: [], replies: [], commandLog: [], profile: [] });
    },
    START_MS + 40 * STEP_MS + NETWORK_WAIT_MS + END_MS,
  );

  kase(
    "T028: with a missing plink the Prune check starts no remote Git process, and the app names the missing program path (003 FR-037)",
    async () => {
      const plink = join(fixtureDir("t028-empty"), "plink.exe");
      const repo = repoWith("t028-missing", { origin: "ssh://git@127.0.0.1:9/r.git" });
      const s = await apps.start(gate.installed!, "t028-missing", repo, { settings: { sshClient: "plink", plinkPath: plink } });
      await openRemotes(s);
      await act(s, "origin", T.prune);
      await until<string[]>(s.c, "the failed check", NOTICE, (v) => v.includes(T.pruneFailed("origin")), ACTION_WAIT_MS);
      expect((await commandLog(s.c)).filter((r) => r.policy === "remote").map((r) => r.arguments)).toEqual([]);
      await openDetails(s);
      expect(await s.c.evaluate<string>("document.querySelector('[data-slot=status-region]')?.textContent ?? ''")).toContain(plink);
      await apps.end(s);
    },
    START_MS + 12 * STEP_MS + END_MS,
  );

  (puttyReason === null ? test : test.skip)(
    "T028: Pageant starts with the key file of the remote, and Git runs plink -batch for the Prune check",
    async () => {
      const dir = fixtureDir("t028-keys");
      const passphrase = join(dir, "passphrase");
      writeFileSync(passphrase, "t028-passphrase\n");
      const ppk = join(dir, "client.ppk");
      const gen = Bun.spawnSync([join(PUTTY_DIR, "puttygen.exe"), makeKeyPair(tools!, join(dir, "client")).privateKey, "-O", "private", "-o", ppk, "--new-passphrase", passphrase], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: PROBE_TIMEOUT_MS });
      if (gen.exitCode !== 0) throw new Error("puttygen exited " + gen.exitCode + ": " + gen.stderr.toString());
      // The server accepts the connection and sends no SSH banner, so plink stays alive until Cancel.
      const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
      let pageant: ProcessRecord | null = null;
      try {
        const repo = repoWith("t028-putty", { origin: "ssh://git@127.0.0.1:" + server.port + "/r.git" });
        const plink = { sshClient: "plink", plinkPath: join(PUTTY_DIR, "plink.exe") };
        const first = await apps.start(gate.installed!, "t028-key", repo, { settings: plink });
        const key = await worktreeKey(first);
        await apps.end(first);
        const s = await apps.start(gate.installed!, "t028-putty", repo, { settings: { ...plink, remoteKeyFiles: [{ worktreeKey: key, remote: "origin", path: ppk }] } });
        await openRemotes(s);
        expect(await s.c.evaluate<string>("(" + row("origin") + ").textContent")).toContain(ppk);
        await act(s, "origin", T.prune);
        pageant = await processUntil("Pageant", (r) => r.name.toLowerCase() === "pageant.exe" && (r.commandLine ?? "").includes(ppk), ACTION_WAIT_MS);
        const run = await processUntil("plink", (r) => r.name.toLowerCase() === "plink.exe" && (r.commandLine ?? "").includes(String(server.port)), ACTION_WAIT_MS);
        console.log("OBSERVATION " + TASK + " T028: pageant " + js(pageant.commandLine) + "; plink " + js(run.commandLine));
        expect(run.commandLine).toContain(" -batch ");
        await s.c.evaluate("(" + button(PAGE, "Cancel") + ").click(); true");
        await until<string[]>(s.c, "the canceled check", NOTICE, (v) => v.includes(T.pruneCanceled), ACTION_WAIT_MS);
        await apps.end(s);
      } finally {
        server.stop(true);
        // Pageant lives outside the Job of the app (plan.md D9 of feature 003). So the test ends it by its PID.
        pageant ??= processRecords().find((r) => r.name.toLowerCase() === "pageant.exe" && (r.commandLine ?? "").includes(ppk)) ?? null;
        if (pageant !== null) process.kill(pageant.pid);
      }
    },
    2 * (START_MS + END_MS) + 12 * STEP_MS + 2 * PROBE_TIMEOUT_MS,
  );

  kase(
    "T039, quickstart steps 1, 3, 5, and 8: a helper remote names its program; Git refuses a bad name; Clear push URL equals the state before Set push URL; a branch that moves after the Prune check stops the prune",
    async () => {
      const origin = fixtureDir("t039-origin.git");
      const repo = repoWith("t039", { origin, hg: "hg::https://example.invalid/r" });
      g(origin, ["init", "-q", "--bare", "-b", "main"]);
      const c1 = g(repo, ["rev-parse", "HEAD"]).trim();
      fixtureGit(GIT!, repo, ["commit", "-q", "--allow-empty", "-m", "two"]);
      g(repo, ["push", "-q", "origin", "refs/heads/main:refs/heads/main", "refs/heads/main:refs/heads/b2"]);
      g(repo, ["fetch", "-q", "origin"]);
      g(origin, ["update-ref", "-d", "refs/heads/b2"]);
      const s = await apps.start(gate.installed!, "t039", repo);
      await openRemotes(s);
      await until<boolean>(s.c, "the helper line of hg", "(" + row("hg") + ")?.textContent.includes('Git runs the program git-remote-hg for this remote.') === true", (v) => v, ACTION_WAIT_MS);

      const before = remoteConfig(repo);
      await act(s, null, T.add);
      await until<boolean>(s.c, "the Add form", "!!(" + field("URL") + ")", (v) => v);
      await typeInto(s.c, field("URL"), join(FIXTURE_ROOT, "t039-other.git"));
      await typeInto(s.c, field("Name"), "bad..name");
      await press(s.c, "Enter");
      await until<string | null>(s.c, "the refusal of the name", "(" + ALERT + ")?.textContent.trim() ?? null", (v) => v === "Git does not accept this name for a remote.", ACTION_WAIT_MS);
      await press(s.c, "Escape");
      await until<boolean>(s.c, "the closed form", "!(" + FORM + ")", (v) => v);
      expect(remoteConfig(repo)).toBe(before);

      const pushUrl = () => g(repo, ["config", "--local", "--get-all", "remote.origin.pushurl"], [0, 1]).trim();
      const rowItem = async (label: string) => {
        await until<boolean>(s.c, "a complete status read", SETTLED, (v) => v, ACTION_WAIT_MS);
        await s.c.evaluate("(" + row("origin") + ").click(); true");
        await until<string | null>(s.c, "the selected row origin", "(" + row("origin") + ")?.getAttribute('aria-selected') ?? null", (v) => v === "true");
        await focusOn(s.c, LIST, "the remote list");
        await press(s.c, "F10", MOD.Shift);
        await chooseItem(s.c, "origin", label);
      };
      await rowItem("Set push URL…");
      await until<boolean>(s.c, "the push URL form", "!!(" + field("Push URL") + ")", (v) => v);
      await typeInto(s.c, field("Push URL"), join(FIXTURE_ROOT, "t039-push.git"));
      await press(s.c, "Enter");
      const shows = "(" + row("origin") + ")?.textContent.includes('t039-push.git') === true";
      await until<boolean>(s.c, "the push URL in the row", shows, (v) => v, ACTION_WAIT_MS);
      expect(pushUrl()).toBe(join(FIXTURE_ROOT, "t039-push.git"));
      await rowItem("Clear push URL");
      await until<boolean>(s.c, "the row without the push URL", shows, (v) => !v, ACTION_WAIT_MS);
      expect(remoteConfig(repo)).toBe(before);

      await act(s, "origin", T.prune);
      // Spec 022 Edge Cases: the 004 trust rules apply before the check starts. The helper URL of hg needs the approval.
      await uia(s.app.pid, "Do you trust this repository?", undefined, () => {});
      await uia(s.app.pid, "Trust", ControlType.Button, invoke);
      const prune = button(DIALOG, "Prune branches");
      const question = "({ shown: !!(" + prune + ") && document.activeElement === (" + button(DIALOG, "Cancel") + "), dialog: (" + DIALOG + ")?.textContent ?? null, focus: document.activeElement?.textContent.slice(0, 60), notice: " + NOTICE + " })";
      await until<{ shown: boolean }>(s.c, "the Prune question with Cancel focused", question, (v) => v.shown, ACTION_WAIT_MS);
      g(repo, ["update-ref", "refs/remotes/origin/b2", c1]);
      await press(s.c, "Tab");
      await until<boolean>(s.c, "the focus on Prune branches", "document.activeElement === (" + prune + ")", (v) => v);
      await press(s.c, "Enter");
      await until<string[]>(s.c, "the stale notice", NOTICE, (v) => v.includes("The remote-tracking branches changed since the check. Nothing was deleted. Select Prune… again."), ACTION_WAIT_MS);
      expect(g(repo, ["rev-parse", "refs/remotes/origin/b2"]).trim()).toBe(c1);
      await apps.end(s);
    },
    START_MS + 60 * STEP_MS + END_MS,
  );

  kase(
    "T030: a composition in Name, URL, and New name submits nothing on Enter; the committed text then submits on Enter",
    async () => {
      const url = join(FIXTURE_ROOT, "t030-other.git");
      const repo = repoWith("t030", { origin: join(FIXTURE_ROOT, "t030-origin.git") });
      const s = await apps.start(gate.installed!, "t030", repo);
      await openRemotes(s);
      await s.c.evaluate("(() => { window.__t030 = []; for (const type of ['keydown', 'compositionstart', 'compositionend']) window.addEventListener(type, (e) => window.__t030.push({ type: e.type, key: e.key ?? null, isComposing: e.isComposing ?? null }), true); return true; })()");
      const reviews = () => s.ipc.calls().filter((x) => x.command === "review_workbench").length;
      const composed = async (label: string, text: string) => {
        await focusOn(s.c, field(label), "the " + label + " field");
        await s.c.evaluate("(" + field(label) + ").select(); window.__t030.length = 0; true");
        const before = { config: remoteConfig(repo), reviews: reviews() };
        await s.c.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
        // An input method consumes this Enter: the page gets the key down, and no character event.
        for (const params of keyEvents("Enter")) await s.c.send("Input.dispatchKeyEvent", params);
        await settle(s.c);
        const events = await s.c.evaluate<{ type: string; key: string | null; isComposing: boolean | null }[]>("window.__t030");
        console.log("OBSERVATION " + TASK + " T030 " + label + ": " + js(events));
        expect({ label, started: events.some((e) => e.type === "compositionstart"), composing: events.find((e) => e.type === "keydown" && e.key === "Enter")?.isComposing }).toEqual({ label, started: true, composing: true });
        expect({ label, reviews: reviews(), config: remoteConfig(repo), form: await s.c.evaluate<boolean>("!!(" + FORM + ")"), refusal: await s.c.evaluate<boolean>("!!(" + ALERT + ")") }).toEqual({ label, ...before, form: true, refusal: false });
        await s.c.send("Input.insertText", { text });
        await until<string | null>(s.c, "the committed " + label, "(" + field(label) + ")?.value ?? null", (v) => v === text);
        return before.reviews;
      };

      await act(s, null, T.add);
      await composed("Name", "imename");
      const added = await composed("URL", url);
      await press(s.c, "Enter");
      await until<boolean>(s.c, "the new row", "!!(" + row("imename") + ")", (v) => v, ACTION_WAIT_MS);
      expect(reviews()).toBe(added + 1);
      expect(g(repo, ["config", "--local", "--get", "remote.imename.url"])).toBe(url + "\n");

      await act(s, "imename", T.rename);
      const renamed = await composed("New name", "imenew");
      await press(s.c, "Enter");
      await until<boolean>(s.c, "the renamed row", "!!(" + row("imenew") + ")", (v) => v, ACTION_WAIT_MS);
      expect(reviews()).toBe(renamed + 1);
      expect(g(repo, ["remote"])).toBe("imenew\norigin\n");
      await apps.end(s);
    },
    START_MS + 30 * STEP_MS + END_MS,
  );
});
