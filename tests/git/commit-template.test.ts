// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T032: `readCommitTemplate` (contract Δ6, plan.md D7, research.md R6 and R7, FR-022 to FR-028).
// Control mutations: resolve a relative path against the process folder. Load a relative value of the global scope without `load`.

import { describe, expect } from "bun:test";
import { appendFileSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join, resolve } from "node:path";
import { COMMIT_MESSAGE_BYTES } from "../../src/contracts/limits";
import { buildRepo, printOrigins, read, SHELL } from "./commit-options-harness";
import { FIXTURE_HOME, fixtureDir, serviceEnv, useFixtureRoot } from "./fixture-root";
import { approve, git, outcome, readOk, SUCCEEDED, TIMEOUT_MS, withService } from "./hunk-harness";
import { caseTest, type Service } from "./service-harness";

printOrigins();
useFixtureRoot();

const TASK = "T032";
const TEXT = "Subject line\n\n# Describe the change.\n";
type Template = { state: string; path?: string; scope?: string; origin?: string; text?: string; reason?: string; errno?: string };

async function template(service: Service, repo: string | { repositoryId: string }, load = false): Promise<Template> {
  const { repositoryId } = typeof repo === "string" ? await service.register(repo) : repo;
  const ws = await readOk(service, repositoryId);
  const response = await read<Template>(service, "readCommitTemplate", repositoryId, ws.generation, load ? { load: true } : {});
  expect(outcome(response)).toEqual(SUCCEEDED);
  return response.result!;
}

const opened: string[] = [];
const counting = { templateOpener: (path: string) => (opened.push(path), open(path, "r")) };

describe("readCommitTemplate (FR-022 to FR-028)", () => {
  caseTest(TASK, "unset gives unset (config get exit 1)", SHELL, () =>
    withService({ name: "t032-unset" }, async (service) => {
      expect(await template(service, buildRepo("t032-unset"))).toEqual({ state: "unset" });
    }), TIMEOUT_MS);

  caseTest(TASK, "global, system, and command scopes load at once; `~` expands to the home folder", SHELL, async () => {
    const dir = fixtureDir("t032-scopes");
    const file = join(dir, "t.txt");
    writeFileSync(file, TEXT);
    writeFileSync(join(FIXTURE_HOME, "home-t.txt"), TEXT);
    const global = join(dir, "global.gitconfig");
    writeFileSync(global, `[user]\n\tname = A\n\temail = a@example.invalid\n[commit]\n\ttemplate = ~/home-t.txt\n`);
    const system = join(dir, "system.gitconfig");
    writeFileSync(system, `[commit]\n\ttemplate = ${file.replaceAll("\\", "/")}\n`);
    for (const [scope, env, path] of [
      ["global", { GIT_CONFIG_GLOBAL: global }, join(FIXTURE_HOME, "home-t.txt")],
      ["system", { GIT_CONFIG_SYSTEM: system }, file],
      ["command", { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "commit.template", GIT_CONFIG_VALUE_0: file.replaceAll("\\", "/") }, file],
    ] as const) {
      await withService({ name: `t032-${scope}`, environment: serviceEnv(env) }, async (service) => {
        const t = await template(service, buildRepo(`t032-${scope}`));
        expect({ scope, t: { ...t, origin: undefined } }).toEqual({ scope, t: { state: "loaded", path: resolve(path), scope, origin: undefined, text: TEXT } });
      });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "local and worktree scopes without load give repositoryScoped and open no file; load reads the file; a relative path resolves from the worktree top", SHELL, () =>
    withService({ name: "t032-repo", ...counting }, async (service) => {
      for (const scope of ["local", "worktree"] as const) {
        const repo = buildRepo(`t032-${scope}`);
        mkdirSync(join(repo, "sub"), { recursive: true });
        writeFileSync(join(repo, "sub", "t.txt"), TEXT);
        if (scope === "worktree") git(repo, ["config", "extensions.worktreeConfig", "true"]);
        git(repo, ["config", ...(scope === "worktree" ? ["--worktree"] : []), "commit.template", "sub/t.txt"]);
        const reg = await service.register(repo);
        const path = resolve(reg.worktreeRoot, "sub", "t.txt");
        opened.length = 0;
        expect({ scope, t: await template(service, reg) }).toEqual({ scope, t: { state: "repositoryScoped", path, scope } });
        expect({ scope, opens: opened.length }).toEqual({ scope, opens: 0 });
        const loaded = await template(service, reg, true);
        expect({ scope, t: { ...loaded, origin: undefined } }).toEqual({ scope, t: { state: "loaded", path, scope, origin: undefined, text: TEXT } });
        expect({ scope, opens: opened }).toEqual({ scope, opens: [path] });
      }
    }), TIMEOUT_MS);

  // FR-028: the repository can ship the file of a relative value, for example as a link to a private file.
  caseTest(TASK, "a relative value of the global, system, and command scopes without load gives repositoryScoped and opens no file; load reads the file", SHELL, async () => {
    const dir = fixtureDir("t032-relative");
    const outside = join(dir, "private.txt");
    writeFileSync(outside, TEXT);
    const file = join(dir, "relative.gitconfig");
    writeFileSync(file, `[commit]\n\ttemplate = .gitmessage\n`);
    for (const [scope, env] of [
      ["global", { GIT_CONFIG_GLOBAL: file }],
      ["system", { GIT_CONFIG_SYSTEM: file }],
      ["command", { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "commit.template", GIT_CONFIG_VALUE_0: ".gitmessage" }],
    ] as const) {
      await withService({ name: `t032-relative-${scope}`, environment: serviceEnv(env), ...counting }, async (service) => {
        const repo = buildRepo(`t032-relative-${scope}`);
        try {
          symlinkSync(outside, join(repo, ".gitmessage"), "file");
        } catch (error) {
          // Windows without the link privilege. The rule reads only the value, so a plain file tests it too.
          if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
          console.log("T032 relative value: plain file, no link privilege");
          writeFileSync(join(repo, ".gitmessage"), TEXT);
        }
        const reg = await service.register(repo);
        const path = resolve(reg.worktreeRoot, ".gitmessage");
        opened.length = 0;
        expect({ scope, t: await template(service, reg), opens: opened.length }).toEqual({ scope, t: { state: "repositoryScoped", path, scope }, opens: 0 });
        const loaded = await template(service, reg, true);
        expect({ scope, t: { ...loaded, origin: undefined }, opens: opened }).toEqual({ scope, t: { state: "loaded", path, scope, origin: undefined, text: TEXT }, opens: [path] });
      });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "an include.path value names the included file as its origin", SHELL, () =>
    withService({ name: "t032-include" }, async (service) => {
      const repo = buildRepo("t032-include");
      const dir = fixtureDir("t032-include-files");
      const file = join(dir, "t.txt");
      writeFileSync(file, TEXT);
      const included = join(dir, "inc.gitconfig");
      writeFileSync(included, `[commit]\n\ttemplate = ${file.replaceAll("\\", "/")}\n`);
      git(repo, ["config", "include.path", included.replaceAll("\\", "/")]);
      const reg = await service.register(repo);
      await approve(service, reg.repositoryId);
      const t = await template(service, reg, true);
      expect({ state: t.state, scope: t.scope, origin: t.origin }).toEqual({ state: "loaded", scope: "local", origin: `file:${included.replaceAll("\\", "/")}` });
    }), TIMEOUT_MS);

  caseTest(TASK, "missing, folder, 64 KiB, 64 KiB + 1, invalid UTF-8, and NUL give their typed results", SHELL, () =>
    withService({ name: "t032-files" }, async (service) => {
      const dir = fixtureDir("t032-files-data");
      const cases: [string, string | Uint8Array | null, Partial<Template>][] = [
        ["missing", null, { state: "refused", reason: "TEMPLATE_MISSING" }],
        ["folder", "dir", { state: "refused", reason: "TEMPLATE_NOT_FILE" }],
        ["max", "x".repeat(COMMIT_MESSAGE_BYTES), { state: "loaded", text: "x".repeat(COMMIT_MESSAGE_BYTES) }],
        ["over", "x".repeat(COMMIT_MESSAGE_BYTES + 1), { state: "refused", reason: "TEMPLATE_TOO_LARGE" }],
        ["utf8", new Uint8Array([0x61, 0xff, 0x0a]), { state: "refused", reason: "TEMPLATE_NOT_TEXT" }],
        // `nul` names the NUL device on Windows, so the file has another name.
        ["nul-byte", new Uint8Array([0x61, 0x00, 0x0a]), { state: "refused", reason: "TEMPLATE_NOT_TEXT" }],
      ];
      for (const [tag, content, want] of cases) {
        const file = join(dir, tag);
        if (content === "dir") mkdirSync(file, { recursive: true });
        else if (content !== null) writeFileSync(file, content);
        const repo = buildRepo(`t032-${tag}`);
        git(repo, ["config", "commit.template", file.replaceAll("\\", "/")]);
        const t = await template(service, repo, true);
        expect({ tag, state: t.state, reason: t.reason, text: t.text, path: t.path }).toEqual({ tag, state: want.state!, reason: want.reason, text: want.text, path: resolve(file) });
      }
    }), TIMEOUT_MS);

  // The first `stat` comes before the read, and the second one after it. Control mutation: drop the check after the read.
  for (const [tag, at] of [["before the read", 1], ["after the read", 2]] as const) {
    let stats = 0;
    const templateOpener = async (path: string) => {
      const handle = await open(path, "r");
      const stat = handle.stat.bind(handle);
      const grow = () => appendFileSync(path, "x".repeat(COMMIT_MESSAGE_BYTES));
      handle.stat = (async () => {
        if (++stats !== at) return stat();
        if (at === 2) grow();
        const facts = await stat();
        if (at === 1) grow();
        return facts;
      }) as typeof handle.stat;
      return handle;
    };
    caseTest(TASK, `a file that grows above 64 KiB ${tag} gives TEMPLATE_TOO_LARGE`, SHELL, () =>
      withService({ name: `t032-grow-${at}`, templateOpener }, async (service) => {
        const file = join(fixtureDir(`t032-grow-${at}-data`), "t.txt");
        writeFileSync(file, TEXT);
        const repo = buildRepo(`t032-grow-${at}`);
        git(repo, ["config", "commit.template", file.replaceAll("\\", "/")]);
        const t = await template(service, repo, true);
        expect({ state: t.state, reason: t.reason, text: t.text, stats: stats >= 1 }).toEqual({ state: "refused", reason: "TEMPLATE_TOO_LARGE", text: undefined, stats: true });
      }), TIMEOUT_MS);
  }

  caseTest(TASK, "a \\\\?\\<drive>: path loads as a file; a \\\\.\\ device path gives TEMPLATE_NOT_FILE and opens nothing", SHELL, () =>
    withService({ name: "t032-namespace", ...counting }, async (service) => {
      if (process.platform !== "win32") return void console.log("SKIP T032 file namespace: Windows paths only");
      const file = resolve(fixtureDir("t032-namespace-data"), "t.txt");
      writeFileSync(file, TEXT);
      for (const [tag, path, want] of [
        ["file", `\\\\?\\${file}`, { state: "loaded", text: TEXT }],
        ["device", "\\\\.\\NUL", { state: "refused", reason: "TEMPLATE_NOT_FILE" }],
      ] as const) {
        const repo = buildRepo(`t032-namespace-${tag}`);
        git(repo, ["config", "commit.template", path]);
        opened.length = 0;
        const t = await template(service, repo, true);
        expect({ tag, state: t.state, text: t.text, reason: t.reason, opens: opened.length }).toEqual({ tag, text: undefined, reason: undefined, ...want, opens: tag === "file" ? 1 : 0 });
      }
    }), TIMEOUT_MS);

  // Microsoft Learn "Naming Files, Paths, and Namespaces" reserves these names. Win32 maps `<folder>\\NUL` to the NUL device, also on Windows 11 (`GetFullPathNameW`).
  // The service opens the entry of the folder and not the device. An open of the NUL device would give TEMPLATE_NOT_FILE.
  caseTest("T047", "a device name in a folder opens no device", SHELL, () =>
    withService({ name: "t047-device-name" }, async (service) => {
      if (process.platform !== "win32") return void console.log("SKIP T047 device name: Windows paths only");
      const dir = fixtureDir("t047-device-name-data");
      for (const name of ["NUL", "COM1", "CON"]) {
        const repo = buildRepo(`t047-${name}`);
        // An absolute path, and a bare name that resolves at the worktree top.
        for (const value of [join(dir, name), name]) {
          git(repo, ["config", "commit.template", value]);
          const t = await template(service, repo, true);
          expect({ value, state: t.state, reason: t.reason }).toEqual({ value, state: "refused", reason: "TEMPLATE_MISSING" });
        }
      }
    }), TIMEOUT_MS);

  caseTest(TASK, "a named pipe gives TEMPLATE_NOT_FILE and never blocks", ["shell-double", "fifo"], () =>
    withService({ name: "t032-fifo" }, async (service) => {
      const pipe = join(fixtureDir("t032-fifo-data"), "pipe");
      expect(Bun.spawnSync(["mkfifo", pipe]).exitCode).toBe(0);
      const repo = buildRepo("t032-fifo");
      git(repo, ["config", "commit.template", pipe]);
      const t = await template(service, repo, true);
      expect({ state: t.state, reason: t.reason }).toEqual({ state: "refused", reason: "TEMPLATE_NOT_FILE" });
    }), TIMEOUT_MS);
});
