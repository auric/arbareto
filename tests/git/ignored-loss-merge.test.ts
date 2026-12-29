// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov
// The outcomes of Create branch, Merge, and Pull. `ignored-loss.test.ts` names the requirements.
// Feature 015 FR-014 and FR-038, feature 010 FR-043 and FR-044, feature 004 FR-011, FR-015, and FR-022, feature 003 FR-027: no ignored file and no submodule of the user goes with no word.

import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { ASKED, GUARDED, GUARDED_PULL, outcomeCases, PULLED } from "./ignored-loss-fixtures";

for (const module of ["in-the-way", "switch", "switch-check", "stash", "commit-actions", "branch-ops", "merge-rebase", "sync-review", "sync-integrate"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

outcomeCases({
  "create branch": GUARDED,
  merge: GUARDED,
  "merge, no fast-forward": ASKED,
  "merge, diverged": ASKED,
  "merge, squash": GUARDED,
  "merge, squash, diverged": ASKED,
  pull: GUARDED_PULL,
  "pull, rebase without own commits": GUARDED_PULL,
  "pull, diverged": { ...ASKED, ...PULLED },
});
