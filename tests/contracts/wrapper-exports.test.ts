// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 027 T063 (FR-028): the control for the wrapper export compare of tests/wsl/autofetch.test.ts. No distro starts.
// Control mutations: an empty `WRAPPER_EXPORTS`, and `differingExports` without the `WRAPPER_EXPORTS` filter. Each one turns a case red.

import { expect, test } from "bun:test";
import { printOrigin } from "../origin";
import { differingExports, WRAPPER_EXPORTS } from "../support/wrapper-exports";

printOrigin("../support/wrapper-exports.ts", import.meta.dir);
printOrigin("../../src/contracts/wsl-process.json", import.meta.dir);

test("WRAPPER_EXPORTS holds the exact names that the wrapper exports", () => {
  expect([...WRAPPER_EXPORTS].sort()).toEqual(["ARBARETO_REBASE_PLAN", "GCM_INTERACTIVE", "GIT_CEILING_DIRECTORIES", "GIT_EDITOR", "GIT_INDEX_FILE", "GIT_PROTOCOL_FROM_USER", "GIT_SEQUENCE_EDITOR", "GIT_TERMINAL_PROMPT", "LC_ALL", "SSH_ASKPASS_REQUIRE"]);
});

test("the compare names each wrapper export that differs or is absent, and ignores the names that each wsl.exe start sets", () => {
  const user = { HOME: "/home/u", INVOCATION_ID: "1", WSL_INTEROP: "/run/WSL/1_interop", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C.UTF-8" };
  const other = { ...user, INVOCATION_ID: "2", WSL_INTEROP: "/run/WSL/2_interop", EXTRA: "x" };
  expect(differingExports(user, other)).toEqual([]);
  expect(differingExports({ ...other, GCM_INTERACTIVE: "never", SSH_ASKPASS_REQUIRE: "never" }, user)).toEqual(["GCM_INTERACTIVE", "SSH_ASKPASS_REQUIRE"]);
  expect(differingExports({ ...other, GIT_TERMINAL_PROMPT: "1" }, user)).toEqual(["GIT_TERMINAL_PROMPT"]);
});
