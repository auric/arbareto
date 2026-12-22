// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T020: the network call sites (006 spec FR-007, SC-001; contract Δ10). `src/frontend` holds no `fetch(` call. `src/git-service` holds two, one in `dictionaries.ts` and one in `update-check.ts`.
// The 018 update check (`update-check.ts`) is the second network site. It is opt-in and off by default (user decision 2026-12-10).

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";

const ROOT = join(import.meta.dir, "..", "..");
printOrigin("../../src/git-service/dictionaries.ts", import.meta.dir);
printOrigin("../../src/git-service/update-check.ts", import.meta.dir);

// A call of `fetch`: a `fetch` identifier that is called, or `fetch` read from a global object. The transpiler drops comments, as in portable-imports.test.ts.
// A local binding named `fetch` counts too, so a new one fails the test.
const CALL = /(?<![\w$.])fetch\s*\(|\b(?:globalThis|window|self)\s*\.\s*fetch\b/g;
const count = (file: string, source: string, pattern = CALL) => (new Bun.Transpiler({ loader: file.endsWith(".tsx") ? "tsx" : "ts" }).transformSync(source).match(pattern) ?? []).length;

function sites(dir: string, pattern = CALL): Record<string, number> {
  const cwd = join(ROOT, "src", dir);
  const found: Record<string, number> = {};
  let scanned = 0;
  for (const file of new Bun.Glob("**/*.{ts,tsx}").scanSync({ cwd })) {
    if (file.endsWith(".d.ts")) continue;
    scanned += 1;
    const n = count(file, readFileSync(join(cwd, file), "utf8"), pattern);
    if (n > 0) found[file.replaceAll("\\", "/")] = n;
  }
  if (scanned === 0) throw new Error(`no source files under src/${dir}`);
  return found;
}
// 001 T421: the scans run at load, outside the per-test timeout.
const frontend = sites("frontend");
const service = sites("git-service");
// Each use of the name counts: a call, an import, an alias, and a reference.
const updateCheck = sites("git-service", /\bcheckUpdate\b/g);

test.each([
  ["export const a = (u: string) => fetch(u);", 1],
  ["export const b = (u: string) => globalThis.fetch(u);", 1],
  ["export const c = (f: { fetch(u: string): void }) => f.fetch(\"x\");", 0],
  ["// git-fetch(1)\n/** fetch(x) */\nexport const d = 1;", 0],
  ["const fetch = (x: number) => x;\nexport const e = fetch(1);", 1],
] as const)("T020: the rule counts %j as %d", (source, n) => {
  expect(count("x.ts", source)).toBe(n);
});

test("T020: src/frontend holds no fetch call", () => {
  expect(frontend).toEqual({});
});

test("T020: src/git-service holds exactly two fetch calls, one in dictionaries.ts and one in update-check.ts", () => {
  expect(service).toEqual({ "dictionaries.ts": 1, "update-check.ts": 1 });
});

// 018 T051: only the `checkForUpdate` handler of session.ts may call `checkUpdate`. The shell sends that request only when the setting is on (src-tauri/src/update_check.rs).
test("018 SC-008: session.ts imports checkUpdate and calls it once; no other service file uses it", () => {
  expect(updateCheck).toEqual({ "session.ts": 2, "update-check.ts": 1 });
  expect(readFileSync(join(ROOT, "src/git-service/session.ts"), "utf8").match(/^    checkForUpdate: \(request\) => \{\r?\n(?:      .*\r?\n)*?      checkUpdate\(request\.payload, /gm)?.length).toBe(1);
});
