// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 T025: `openTerminal` and `openRepositoryFolder` (contract Δ1 and Δ2, spec FR-010 and FR-016). The shell double starts nothing.

import { describe, expect, test } from "bun:test";
import { NATIVE } from "../../src/contracts/native-path";
import { OpenRepositoryFolderResult, OpenTerminalResult } from "../../src/contracts/tools";
import { openTerminalRequest } from "../../src/git-service/open-tools";
import type { WslGit } from "../../src/git-service/wsl";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { gitPath, readOk, withService } from "./hunk-harness";
import { caseTest, type Capability } from "./service-harness";
import { buildWorkbench } from "./workbench-fixtures";

printOrigin("../../src/git-service/session.ts", import.meta.dir);
printOrigin("../../src/git-service/open-tools.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T025";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 120_000;
const tree = (tag: string) => buildWorkbench(gitPath(), "staging-tree", tag).repo;
const TOOLS = ["openTerminal", "openRepositoryFolder"] as const;

describe("openTerminal and openRepositoryFolder (contract Δ1)", () => {
  caseTest(TASK, "each request carries only registered facts, and no trust request, Git process, or command record follows", SHELL, () =>
    withService({ name: "t025-start" }, async (service) => {
      const { repositoryId } = await service.register(tree("t025-start"));
      // Git prints `C:/…`. The shell request has the native separators.
      const folder = NATIVE.path.normalize((await readOk(service, repositoryId)).identity.worktreeRoot);
      const log = async () => ((await service.request("readCommandLog", { after: 0 })).result as { lastSequence: number }).lastSequence;
      const before = await log();
      const from = service.runner.frames.length;
      for (const operation of TOOLS) {
        const response = await service.request(operation, {}, { repositoryId });
        expect({ operation, state: response.state, result: response.result }).toEqual({ operation, state: "succeeded", result: undefined });
      }
      // Each ended operation closes its job, also without a process.
      expect(service.runner.frames.slice(from).filter((f) => f.type !== "closeJob")).toEqual([
        { type: "openTerminal", folder, kind: "windows" },
        { type: "openFolder", folder },
      ]);
      expect(await log()).toBe(before);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "an unregistered repository gives UNKNOWN_TARGET before any shell request", SHELL, () =>
    withService({ name: "t025-unknown" }, async (service) => {
      await service.register(tree("t025-unknown"));
      const from = service.runner.frames.length;
      for (const operation of TOOLS) {
        const response = await service.request(operation, {}, { repositoryId: crypto.randomUUID() });
        expect({ state: response.state, code: response.code }).toEqual({ state: "rejected", code: "UNKNOWN_TARGET" });
      }
      expect(service.runner.frames.length).toBe(from);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "each shell refusal gives its code and its contract value", SHELL, () =>
    withService({ name: "t025-refused" }, async (service) => {
      const { repositoryId } = await service.register(tree("t025-refused"));
      const path = NATIVE.path.normalize((await readOk(service, repositoryId)).identity.worktreeRoot);
      const { inject } = service.runner;
      const cases = [
        ["openTerminal", { result: "programMissing", program: "wt.exe", searched: null }, "PROGRAM_MISSING", { program: "wt.exe", searched: null }],
        ["openTerminal", { result: "startFailed", program: "pwsh.exe", code: 5 }, "START_FAILED", { program: "pwsh.exe", code: 5 }],
        ["openTerminal", { result: "folderMissing" }, "FOLDER_MISSING", { path }],
        ["openTerminal", { result: "folderRefused", program: "wt.exe" }, "FOLDER_REFUSED", { path, program: "wt.exe" }],
        ["openRepositoryFolder", { result: "startFailed", code: 5 }, "START_FAILED", { code: 5 }],
        ["openRepositoryFolder", { result: "folderMissing" }, "FOLDER_MISSING", { path }],
        ["openRepositoryFolder", { result: "folderRefused" }, "FOLDER_REFUSED", { path }],
      ] as const;
      for (const [operation, reply, code, result] of cases) {
        if (operation === "openTerminal") inject.openTerminal = reply;
        else inject.openFolder = reply;
        const response = await service.request(operation, {}, { repositoryId });
        expect({ state: response.state, code: response.code, result: response.result }).toEqual({ state: "failed", code, result });
        const schema = operation === "openTerminal" ? OpenTerminalResult : OpenRepositoryFolderResult;
        expect(schema.safeParse(response.result).success).toBe(true);
      }
    }),
    TIMEOUT_MS,
  );
});

// No test here starts a distro.
test.if(process.platform === "win32")("a WSL workspace names its distro and its Linux folder (spec FR-014)", () => {
  const wsl = { distro: "Ubuntu-26.04", guid: "{11111111-1111-4111-8111-111111111111}" } as WslGit;
  const folder = "\\\\wsl.localhost\\Ubuntu-26.04\\home\\me\\a b;c\\Київ";
  expect(openTerminalRequest({ worktreeRoot: folder, wsl })).toEqual({ folder, kind: "wsl", distro: "Ubuntu-26.04", linuxPath: "/home/me/a b;c/Київ" });
  expect(openTerminalRequest({ worktreeRoot: "C:\\repo", wsl })).toBeNull();
});
