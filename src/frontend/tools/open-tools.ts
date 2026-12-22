// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { OpenRepositoryFolderResult, OpenTerminalResult, Terminal, TerminalProgram } from "../../contracts/tools";
import type { BridgeResponse } from "../bridge";

// Feature 018 plan.md D5 and "Visible texts" (board B5 accepted 2026-12-10).

// The app settings page that holds the terminal choice.
export const TOOLS_PAGE = "Tools";
export const TERMINAL_NAMES: Record<Terminal, string> = { windowsTerminal: "Windows Terminal", pwsh: "PowerShell 7", windowsPowerShell: "Windows PowerShell", gitBash: "Git Bash" };
const PROGRAM_NAMES: Record<TerminalProgram, string> = {
  "wt.exe": TERMINAL_NAMES.windowsTerminal,
  "pwsh.exe": TERMINAL_NAMES.pwsh,
  "powershell.exe": TERMINAL_NAMES.windowsPowerShell,
  "git-bash.exe": TERMINAL_NAMES.gitBash,
  "wsl.exe": "wsl.exe",
};

type Operation = "openTerminal" | "openRepositoryFolder";
const ITEM: Record<Operation, string> = { openTerminal: "Open terminal", openRepositoryFolder: "Open in Explorer" };
type Values = Partial<{ path: string; program: TerminalProgram; searched: string | null; code: number }>;

/** The status line text of a refused start, or null after a start. */
export function openToolText(operation: Operation, response: BridgeResponse): string | null {
  if (response.state === "succeeded" || response.state === "canceled") return null;
  const { path, program, searched, code } = (response.result ?? {}) as Values & (OpenTerminalResult | OpenRepositoryFolderResult);
  if (response.code === "PROGRAM_MISSING" && program !== undefined) return `Arbareto did not find ${program}. It searched ${searched ?? "the folders of PATH"}.`;
  if (response.code === "FOLDER_MISSING" && path !== undefined) return `The folder ${path} does not exist.`;
  if (response.code === "FOLDER_REFUSED" && path !== undefined)
    return program === undefined
      ? `Explorer did not open ${path}. Windows shows a special view for this folder, not its files.`
      : `${PROGRAM_NAMES[program]} did not start. The path ${path} has a character that can change its command.${program === "wt.exe" ? ` Select another terminal in Settings > ${TOOLS_PAGE}.` : ""}`;
  if (response.code === "START_FAILED" && code !== undefined) return `${program === undefined ? "Explorer" : PROGRAM_NAMES[program]} did not start. Windows error ${code}.`;
  return `${ITEM[operation]} did not complete: ${response.code ?? response.state}.`;
}
