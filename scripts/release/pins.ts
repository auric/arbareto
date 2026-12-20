// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T008: the pinned release tools (data-model §5, plan.md D2). tests/contracts/release-pins.test.ts compares each value with the files that use it.

export const PINS = {
  bun: "1.5.0",
  // https://github.com/oven-sh/bun/releases/download/bun-v1.5.0/SHASUMS256.txt, line `bun-windows-x64.zip`.
  bunWindowsZipSha256: "a0d14cdac6a3b97cb232fa0786fd371f2634241067e3e6b7f0ed73dcb3054511",
  rust: "1.99.0",
  tauriCli: "2.13.0",
  // GitHub asset digest of `cargo-tauri-x86_64-pc-windows-msvc.zip` in release `tauri-cli-v2.13.0`. tauri-apps publishes no checksum file.
  tauriCliWindowsZipSha256: "bc23ef46bd4fa12d8492a7b47c671b3da91aaff1599d127a39782d6fbd87d154",
  nsis: "v3.13",
  runner: "windows-2025",
  hunspell: "edb619100791110d3e34f09ec35392ad327c1135",
  hunspellWasm: "8f755ef64e8b047b77b676f9698b3dfa5cb1887d",
} as const;

export const BUN_WINDOWS_ZIP_URL = `https://github.com/oven-sh/bun/releases/download/bun-v${PINS.bun}/bun-windows-x64.zip`;
export const TAURI_CLI_WINDOWS_ZIP_URL = `https://github.com/tauri-apps/tauri/releases/download/tauri-cli-v${PINS.tauriCli}/cargo-tauri-x86_64-pc-windows-msvc.zip`;
