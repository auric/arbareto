// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { CHANNEL_PATH_UNITS } from "./limits";

// Contract §6 "Channel frames": the rules of an absolute path text. `native-path.ts` and `ChannelPath` take them from here.
// This module uses no `process`, so the renderer can load it (tests/git/portable-imports.test.ts).

// Microsoft Learn "File path formats on Windows systems": a drive letter and a separator, or a UNC server and share.
// Rust `Path::is_absolute` needs a nonempty server and share. `win32.isAbsolute` accepts `\x` and `\\?\C:\x`, so it cannot serve here.
// The same page names the `\\.\` and `\\?\` device paths. A device such as a pipe can block a read without end.
export const isAbsoluteWindowsPath = (path: string) => /^(?:[A-Za-z]:[\\/]|[\\/]{2}(?![.?][\\/])[^\\/]+[\\/][^\\/])/.test(path);
// POSIX.1-2024 XBD 4.16 "Pathname Resolution": an absolute pathname begins with a slash.
export const isAbsolutePosixPath = (path: string) => path.startsWith("/");

/** The full `ChannelPath` rule: the length in UTF-16 units, no NUL, no lone surrogate, and an absolute path. */
export const isPathText = (value: string, isAbsolute: (path: string) => boolean) =>
  value.length <= CHANNEL_PATH_UNITS && !value.includes("\0") && value.isWellFormed() && isAbsolute(value);
