// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov
// The outcomes of Switch, Reset, and the stash actions. `ignored-loss.test.ts` names the requirements.
// Feature 015 FR-014 and FR-038, feature 010 FR-043 and FR-044, feature 004 FR-011, FR-015, and FR-022, feature 003 FR-027: no ignored file and no submodule of the user goes with no word.

import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { ASKED, FOLDERS, GUARDED, outcomeCases, STRICT } from "./ignored-loss-fixtures";

for (const module of ["in-the-way", "switch", "switch-check", "stash", "commit-actions", "branch-ops", "merge-rebase", "sync-review", "sync-integrate"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

outcomeCases({
  "switch, keep": { ...GUARDED, deep: "succeeded, counts 1, LOST", "same accent": "succeeded, counts 1, LOST", "same bytes": "succeeded, counts 1, kept", unborn: "succeeded, counts 1, LOST" },
  reset: { ...STRICT, deep: "succeeded, counts 1, LOST", "same accent": "succeeded, counts 1, LOST" },
  "switch, discard": STRICT,
  "switch, stash": FOLDERS,
  "stash push": STRICT,
  "stash apply": ASKED,
  "stash pop": ASKED,
  "stash branch": { ...ASKED, untracked: "failed-with-effects, kept", "upper untracked": "failed-with-effects, kept", umlaut: "failed-with-effects, unchecked, kept", "repository umlaut": "failed-with-effects, unchecked, kept", "submodule umlaut": "failed-with-effects, unchecked, kept" },
});
