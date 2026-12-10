// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T030: a 012 History action refuses a stash listing with UNKNOWN_TARGET (plan.md D5 and O-7, data-model §4).
// The same action on a History listing of the same repository passes its review, so the payload itself is valid.

import { expect } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { withService } from "./hunk-harness";
import { fixture, g, idOf, lines, listingOf, readOk, refusal, review, state, text, TIMEOUT_MS, viewOf, type Listed } from "./history-revert-harness";
import { caseTest, type Capability } from "./service-harness";

for (const module of ["stash", "history-revert", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const SHELL: Capability[] = ["shell-double"];
const ACTION = "history-cherry-pick-files";

caseTest("T030", "history-cherry-pick-files with a stash listing changesId refuses UNKNOWN_TARGET and changes nothing", SHELL, () =>
  withService({ name: "t030-stash" }, async (service) => {
    // C adds g.txt on `side`. `main` stays at P, and the entry holds a change of f.txt.
    const { repo, c } = fixture("stash-listing", { "f.txt": lines(5) }, { "g.txt": "c\n" }, [], [], "side");
    writeFileSync(join(repo, "f.txt"), lines(5, { 2: "stashed" }));
    g(repo, ["stash", "push", "-q", "-m", "entry"]);
    const w = text(repo, ["rev-parse", "refs/stash"]).trim();
    const v = await viewOf(service, repo);

    // A History listing passes the review.
    const history = await listingOf(service, v, c);
    const read = await readOk(service, v.repositoryId);
    const passed = await review(service, v, { action: ACTION, changesId: history.changesId, fileIds: [idOf(history, "g.txt")] }, read);
    expect({ state: passed.state, code: passed.code }).toEqual({ state: "succeeded", code: undefined });

    // The stash listing of W through the working view.
    const generation = (await readOk(service, v.repositoryId)).generation;
    const listed = await service.request<{ views: { working: string } }>("readStashes", {}, { repositoryId: v.repositoryId, repositoryGeneration: generation });
    expect({ state: listed.state, code: listed.code }).toEqual({ state: "succeeded", code: undefined });
    const stash = await service.request<Listed>("readCommitChanges", { viewId: listed.result!.views.working, oid: w, parent: 0 }, { repositoryId: v.repositoryId, repositoryGeneration: generation });
    expect({ state: stash.state, code: stash.code }).toEqual({ state: "succeeded", code: undefined });

    const before = state(repo);
    const refused = await review(service, v, { action: ACTION, changesId: stash.result!.changesId, fileIds: [idOf(stash.result!, "f.txt")] });
    expect(refusal(refused)).toEqual({ state: "failed", code: "UNKNOWN_TARGET", result: undefined });
    expect(state(repo)).toEqual(before);
  }),
  TIMEOUT_MS,
);
