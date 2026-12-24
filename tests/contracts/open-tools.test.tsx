// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { OpenRepositoryFolderResult, OpenTerminalResult } from "../../src/contracts/tools";
import type { BridgeResponse } from "../../src/frontend/bridge";
import { openToolText } from "../../src/frontend/tools/open-tools";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";
import { entry, menuItem, menuItems, statusBar } from "./commit-fake";
import { stubLayout } from "./history-fake";
import { answer, click, createWorld, mountWorkbench, settle, succeeded, text, unmountAll, warmWorkbench } from "./sync-fake";

// Feature 018 T028 and T030. Spec FR-010 to FR-016. Plan D5, "Visible texts", boards B2, B3, and B5.

printOrigin("../../src/frontend/app/RepositoryMenu.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/settings/ToolsPage.tsx", import.meta.dir);
printOrigin("../../src/frontend/tools/open-tools.ts", import.meta.dir);

mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children?: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre data-slot="patch-double">{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");
await warmWorkbench(workbench);

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(() => unmountAll());

const setup = () => mountWorkbench(workbench, createWorld({ entries: [entry("untracked", "notes.txt")] }));
async function choose(label: string) {
  const trigger = [...document.querySelectorAll<HTMLElement>('[role="menubar"] [role="menuitem"]')].find((e) => text(e) === "Repository")!;
  await act(async () => trigger.focus());
  await click(trigger);
  const groups = [...document.querySelectorAll('[data-slot="menubar-content"] [role="group"]')].map((g) => [...g.querySelectorAll('[role="menuitem"]')].map((i) => text(i)));
  await click(menuItem(label));
  return groups;
}
const failed = (code: string, result: unknown) => ({ requestId: fixtureId(0x181), operationId: fixtureId(0x182), state: "failed", code, result });
const settingsButton = () => [...document.querySelectorAll("footer button")].find((b) => text(b) === "Terminal settings") as HTMLElement | undefined;

describe("Repository menu (board B2)", () => {
  test("Open terminal and Open in Explorer send only the repository, and a start shows no status text", async () => {
    const double = await setup();
    const before = statusBar();
    expect((await choose("Open terminal")).at(-2)).toEqual(["Open terminal", "Open in Explorer"]);
    expect(double.pending("openTerminal")!.args.slice(0, 1)).toEqual([{ repositoryId: fixtureId(1) }]);
    await answer(double.pending("openTerminal"), succeeded(undefined));
    await choose("Open in Explorer");
    expect(double.pending("openRepositoryFolder")!.args.slice(0, 1)).toEqual([{ repositoryId: fixtureId(1) }]);
    await answer(double.pending("openRepositoryFolder"), succeeded(undefined));
    expect(statusBar()).toBe(before);
    expect(menuItems()).toEqual([]);
  });
});

describe("Refusals in the status line (board B5)", () => {
  test.each([
    ["Open terminal", "openTerminal", "PROGRAM_MISSING", { program: "wt.exe", searched: null }, "Arbareto did not find wt.exe. It searched the folders of PATH.", true],
    ["Open terminal", "openTerminal", "PROGRAM_MISSING", { program: "git-bash.exe", searched: "C:\\Git\\git-bash.exe" }, "Arbareto did not find git-bash.exe. It searched C:\\Git\\git-bash.exe.", true],
    ["Open terminal", "openTerminal", "FOLDER_MISSING", { path: "C:\\repo" }, "The folder C:\\repo does not exist.", false],
    ["Open terminal", "openTerminal", "START_FAILED", { program: "wt.exe", code: 2 }, "Windows Terminal did not start. Windows error 2.", false],
    ["Open terminal", "openTerminal", "FOLDER_REFUSED", { path: "C:\\a%b", program: "wt.exe" }, "Windows Terminal did not start. The path C:\\a%b has a character that can change its command. Select another terminal in Settings > Tools.", false],
    ["Open terminal", "openTerminal", "STATE_UNKNOWN", undefined, "Open terminal did not complete: STATE_UNKNOWN.", false],
    ["Open in Explorer", "openRepositoryFolder", "START_FAILED", { code: 5 }, "Explorer did not start. Windows error 5.", false],
    ["Open in Explorer", "openRepositoryFolder", "FOLDER_MISSING", { path: "C:\\repo" }, "The folder C:\\repo does not exist.", false],
    ["Open in Explorer", "openRepositoryFolder", "FOLDER_REFUSED", { path: "C:\\repo" }, "Explorer did not open C:\\repo. Windows shows a special view for this folder, not its files.", false],
  ] as const)("%s, %s %s %j", async (label, operation, code, result, shown, action) => {
    if (result !== undefined) expect((operation === "openTerminal" ? OpenTerminalResult : OpenRepositoryFolderResult).safeParse(result).success).toBe(true);
    const double = await setup();
    await choose(label);
    await answer(double.pending(operation), failed(code, result));
    expect(statusBar()).toContain(shown);
    expect(settingsButton() !== undefined).toBe(action);
    // A new start clears the text and its action.
    await choose(label);
    expect(statusBar()).not.toContain(shown);
    expect(settingsButton()).toBeUndefined();
  });
});

test("a path that wsl.exe refuses names no other terminal, because each choice uses wsl.exe", () => {
  expect(openToolText("openTerminal", failed("FOLDER_REFUSED", { path: "C:\\a", program: "wsl.exe" }) as BridgeResponse)).toBe("wsl.exe did not start. The path C:\\a has a character that can change its command.");
});

describe("Settings page Tools (board B3)", () => {
  const radios = () => [...document.querySelectorAll<HTMLInputElement>('[data-slot="terminal-choice"] input[type="radio"]')];
  const checked = () => radios().filter((r) => r.checked).map((r) => text(r.closest("label")!));

  test("Terminal settings opens the page, which stores one of four choices and keeps the earlier one after a failure", async () => {
    const double = await setup();
    await choose("Open terminal");
    await answer(double.pending("openTerminal"), failed("PROGRAM_MISSING", { program: "wt.exe", searched: null }));
    await click(settingsButton()!);
    // The settings view is a lazy chunk.
    await settle();
    expect(settingsButton()).toBeUndefined();
    expect(text(document.querySelector('[data-section="pageList"] [role="tab"][aria-selected="true"]')!)).toBe("Tools");
    expect(radios()).toEqual([]);
    await answer(double.pending("readToolSettings"), succeeded({ terminal: "windowsTerminal", fonts: { uiSize: null, codeSize: null, codeFont: null }, updateCheck: false }));
    const group = document.querySelector('[data-slot="terminal-choice"]')!;
    expect(text(group.querySelector("h3")!)).toBe("Terminal");
    expect(text(group)).toContain("A WSL repository opens the shell of its distro.");
    expect(radios().map((r) => text(r.closest("label")!))).toEqual(["Windows Terminal", "PowerShell 7", "Windows PowerShell", "Git Bash"]);
    expect(checked()).toEqual(["Windows Terminal"]);

    await click(radios()[3]!);
    expect(double.pending("setTerminal")!.args.slice(0, 1)).toEqual([{ terminal: "gitBash" }]);
    await answer(double.pending("setTerminal"), succeeded({ ok: true }));
    expect(checked()).toEqual(["Git Bash"]);

    await click(radios()[1]!);
    await answer(double.pending("setTerminal"), { requestId: fixtureId(0x183), state: "rejected", code: "SETTINGS_NOT_SAVED" });
    expect(checked()).toEqual(["Git Bash"]);
    expect(text(document.querySelector('[data-section="pageContent"] [role="alert"]')!)).toBe("Arbareto could not save the setting. The setting did not change.");
  });

  test.each([
    [{ requestId: fixtureId(0x184), state: "rejected", code: "SERVICE_UNAVAILABLE" }, "The settings did not load: SERVICE_UNAVAILABLE."],
    [succeeded({ terminal: "cmd", fonts: { uiSize: null, codeSize: null, codeFont: null }, updateCheck: false }), "The settings did not load: the result has an unknown form."],
  ])("a failed or malformed read shows its text and no choice: %j", async (response, shown) => {
    const double = await setup();
    await choose("Settings…");
    await settle();
    await click([...document.querySelectorAll<HTMLElement>('[data-section="pageList"] [role="tab"]')].find((t) => text(t) === "Tools")!);
    await answer(double.pending("readToolSettings"), response);
    expect(radios()).toEqual([]);
    expect(text(document.querySelector('[data-section="pageContent"] [role="alert"]')!)).toBe(shown);
  });
});
