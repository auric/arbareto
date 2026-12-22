// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 contract Δ1 to Δ3 and data-model §2: the terminal choice, the fonts, Open terminal, and Open in Explorer.

import { z } from "zod";
import { FONT_SIZE_MAX, FONT_SIZE_MIN } from "./font-name";
import { ChannelPath } from "./operations";

// Data-model §2 `terminal`. The first entry is the default.
export const TERMINALS = ["windowsTerminal", "pwsh", "windowsPowerShell", "gitBash"] as const;
export type Terminal = (typeof TERMINALS)[number];
// Research R2: the file that each choice starts. A WSL repository also starts `wsl.exe`.
export const TERMINAL_PROGRAMS = ["wt.exe", "pwsh.exe", "powershell.exe", "git-bash.exe", "wsl.exe"] as const;
export type TerminalProgram = (typeof TERMINAL_PROGRAMS)[number];

export const SetTerminalPayload = z.strictObject({ terminal: z.enum(TERMINALS) }).meta({ title: "SetTerminalPayload" });

// Data-model §2 `fonts`: null is the density default, and the default code font list. The shell refuses a bad name with its own code, so this form takes any text.
const FontSize = z.int().min(FONT_SIZE_MIN).max(FONT_SIZE_MAX).nullable();
export const Fonts = z.strictObject({ uiSize: FontSize, codeSize: FontSize, codeFont: z.string().nullable() }).meta({ title: "SetFontsPayload" });
export type Fonts = z.infer<typeof Fonts>;
// FONT_NAME_CHARACTER gives the first forbidden character. FONT_NAME_LENGTH and FONT_NAME_SPACE give no value.
export const SetFontsRefusal = z.strictObject({ character: z.string() }).meta({ title: "SetFontsRefusal" });

// Data-model §2.
export const ToolSettings = z.strictObject({ terminal: z.enum(TERMINALS), fonts: Fonts, updateCheck: z.boolean() }).meta({ title: "ToolSettings" });
export type ToolSettings = z.infer<typeof ToolSettings>;

export const Win32Code = z.int().min(0).max(0xffff_ffff);
// `searched` is the file that must exist, or null for a search of the PATH folders.
export const programMissing = { program: z.enum(TERMINAL_PROGRAMS), searched: ChannelPath.nullable() };
export const startFailed = { program: z.enum(TERMINAL_PROGRAMS), code: Win32Code };
// The folder path or the distro name has a character that can change the command. `program` reads that command. `wt.exe`: another terminal can open the folder.
export const folderRefused = { program: z.enum(TERMINAL_PROGRAMS) };
const FolderMissing = z.strictObject({ path: ChannelPath });

// A start gives no value. PROGRAM_MISSING, FOLDER_MISSING, FOLDER_REFUSED, and START_FAILED give these values in this order.
export const OpenTerminalResult = z
  .union([
    z.strictObject(programMissing).meta({ title: "TerminalProgramMissing" }),
    FolderMissing.meta({ title: "TerminalFolderMissing" }),
    z.strictObject({ path: ChannelPath, ...folderRefused }).meta({ title: "TerminalFolderRefused" }),
    z.strictObject(startFailed).meta({ title: "TerminalStartFailed" }),
  ])
  .meta({ title: "OpenTerminalResult" });
export type OpenTerminalResult = z.infer<typeof OpenTerminalResult>;
// FOLDER_MISSING and FOLDER_REFUSED give the path.
export const OpenRepositoryFolderResult = z
  .union([FolderMissing.meta({ title: "ExplorerFolderMissing" }), z.strictObject({ code: Win32Code }).meta({ title: "ExplorerStartFailed" })])
  .meta({ title: "OpenRepositoryFolderResult" });
export type OpenRepositoryFolderResult = z.infer<typeof OpenRepositoryFolderResult>;
