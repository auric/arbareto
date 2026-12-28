// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T018: the parent programs that Add can start follow 001 FR-025 (spec FR-016, research.md R1 probe).

import { describe, expect } from "bun:test";
import { existsSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { caseTest, type Capability } from "./service-harness";
import { bytesBelow, g, outcome, review, reviewed, run, stepsOf, SUCCEEDED, withWorld, world } from "./submodule-manage-harness";

printOrigin("../../src/git-service/submodule-manage.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T018";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 180_000;
const size = (path: string) => (existsSync(path) ? statSync(path).size : 0);
const slash = (path: string) => path.replaceAll("\\", "/");

const PROGRAMS = {
  "a clean filter of .gitmodules": (w: ReturnType<typeof world>, marker: string) => {
    g(w, w.sup.dir, ["config", "--local", "filter.m.clean", `printf x >> '${slash(marker)}'; cat`]);
    writeFileSync(join(w.sup.dir, ".git", "info", "attributes"), ".gitmodules filter=m\n");
  },
  "a command-valued core.fsmonitor": (w: ReturnType<typeof world>, marker: string) => g(w, w.sup.dir, ["config", "--local", "core.fsmonitor", `printf x >> '${slash(marker)}'`]),
  "a hooks folder path of the user that names the new submodule": (w: ReturnType<typeof world>, marker: string) => {
    const src = join(w.root, "src");
    writeFileSync(join(src, "post-checkout"), `#!/bin/sh\nprintf x >> '${slash(marker)}'\n`);
    g(w, src, ["add", "--chmod=+x", "--", "post-checkout"]);
    g(w, src, ["commit", "-q", "-m", "solo 3"]);
    g(w, src, ["push", "-q", w.solo.url, "HEAD:refs/heads/main"]);
    g(w, w.sup.dir, ["config", "--global", "core.hooksPath", slash(join(w.sup.dir, "libs/new"))]);
  },
};

describe("T018 Add and parent programs", () => {
  for (const [label, arm] of Object.entries(PROGRAMS)) {
    caseTest(TASK, `${label}: without trust the review refuses and starts no program; with trust Add runs`, SHELL, async () => {
      const w = world(`f025-add-trust-${label.length}`);
      const marker = join(w.root, "program.marker");
      arm(w, marker);
      const payload = { action: "submodule-add", url: w.solo.url, path: "libs/new", branch: null };
      const before = bytesBelow(w.root);
      await withWorld(
        w,
        `f025-add-trust-${label.length}`,
        async (service, r) => {
          const from = service.runner.calls.length;
          const response = await review(service, r, payload);
          expect<unknown>({ ...outcome(response), result: response.result }).toEqual({ state: "failed", code: "TRUST_REQUIRED", result: { trustGate: "repository" } });
          expect(stepsOf(service, from)).toEqual([]);
          // The trust check itself reads the settings and the hooks path. No other Git process starts, and none of them reads the working tree.
          expect(service.runner.calls.slice(from).map((c) => c.arguments.filter((a) => !a.startsWith("--no-") && a !== "--literal-pathspecs").slice(0, 3))).toEqual([
            ["config", "list", "--show-scope"],
            ["rev-parse", "--git-path", "hooks"],
            ["rev-parse", "--is-bare-repository", "--is-inside-git-dir"],
          ]);
        },
        {},
        false,
      );
      expect(bytesBelow(w.root)).toEqual(before);
      await withWorld(w, `f025-add-trusted-${label.length}`, async (service, r) => {
        const rv = await reviewed(service, r, payload);
        expect(outcome(await run(service, r, rv.workbenchToken))).toEqual(SUCCEEDED);
      });
      expect(size(marker) > 0).toBe(true);
    }, TIMEOUT_MS);
  }
});
