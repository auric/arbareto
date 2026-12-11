// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { needsCliPin, systemNsisProblem } from "./notices";

// tauri.conf.json beforeBundleCommand runs this file. `cargo tauri bundle` runs only that hook (tauri-cli 2.13.0 bundle.rs:199-203), not beforeBuildCommand.
// The hook gets TAURI_ENV_PLATFORM from the target triple (tauri-cli 2.13.0 helpers/mod.rs:84-85, interface/rust.rs:325).
const problems = needsCliPin(process.env) ? systemNsisProblem(process.env.NSIS_PATH, Bun.which("makensis.exe")) : [];
for (const problem of problems) console.error(`NOTICE_PROBLEM ${problem}`);
process.exit(problems.length === 0 ? 0 : 1);
