// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Task T067: the association command starts this file. A shell launch passes no `ARBARETO_NATIVE_PROBE`, so this file sets it.
// argv: [bun, this file, readyDir, the file that the shell passes as %1].

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROBE_VARIABLE } from "./merge-tool-fixture";

writeFileSync(join(process.argv[2]!, "argv.json"), JSON.stringify(process.argv.slice(2)));
process.env[PROBE_VARIABLE] = "tool";
await import("./native-facts.test.ts");
