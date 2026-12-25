// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// A commit that the user makes during a bisect is on the detached HEAD. The next checkout of the bisect leaves it on no branch and no tag.
// `refs/bisect/*` does not count: `git bisect reset` deletes these refs.

import { expect } from "bun:test";
import { printOrigin } from "../origin";
import { approved, linear, review, run, SHELL, type Fixture } from "./bisect-harness";
import { useFixtureRoot } from "./fixture-root";
import { gitOut, gitRun, type GitHost } from "./remote-fixtures";
import { caseTest, type Service } from "./service-harness";
import { hostFor, TIMEOUT_MS, withSync } from "./sync-harness";

printOrigin("../../src/git-service/bisect.ts", import.meta.dir);
useFixtureRoot();

const TASK = "W74";
const head = (h: GitHost, repo: string) => gitOut(h, repo, ["rev-parse", "HEAD"]).trim();

function testing(h: GitHost, name: string): Fixture {
  const f = linear(h, name, 16, 9);
  gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
  return f;
}
const planOf = async (service: Service, r: Awaited<ReturnType<typeof approved>>, payload: object) => ((await review(service, r, payload)).result as { plan?: unknown }).plan;

caseTest(TASK, "The bisect reviews name a commit of the user that only HEAD and the bisect refs hold", SHELL, async () => {
  const h = hostFor("w74-bisect-commit");
  const f = testing(h, "own");
  await withSync("w74-bisect-commit", async (service) => {
    const r = await approved(service, f.repo);
    // The control: the bisect checked out this commit, and `main` holds it.
    const clean = head(h, f.repo);
    expect(await planOf(service, r, { action: "bisect-mark", commit: clean, mark: "good" })).toEqual({ commit: clean, mark: "good" });
    expect(await planOf(service, r, { action: "bisect-stop", stay: false })).toEqual({ stay: false });

    gitRun(h, f.repo, ["commit", "-q", "--allow-empty", "-m", "mine"]);
    const mine = head(h, f.repo);
    for (const mark of ["good", "bad", "skip"]) expect(await planOf(service, r, { action: "bisect-mark", commit: mine, mark })).toEqual({ commit: mine, mark, unreachable: mine });
    expect(await planOf(service, r, { action: "bisect-mark", commit: clean, mark: "good" })).toEqual({ commit: clean, mark: "good", unreachable: mine });
    expect(await planOf(service, r, { action: "bisect-next" })).toEqual({ unreachable: mine });
    expect(await planOf(service, r, { action: "bisect-stop", stay: false })).toEqual({ stay: false, unreachable: mine });
    // HEAD does not move.
    expect(await planOf(service, r, { action: "bisect-stop", stay: true })).toEqual({ stay: true });

    // The oracle: after the mark, HEAD is another commit, and only a bisect ref holds the commit of the user.
    expect((await run(service, r, { action: "bisect-mark", commit: mine, mark: "good" })).state).toBe("succeeded");
    expect(head(h, f.repo)).not.toBe(mine);
    expect(gitOut(h, f.repo, ["for-each-ref", "--contains", mine, "--format=%(refname)"])).toBe(`refs/bisect/good-${mine}\n`);

    // Only the bisect ref holds HEAD now, and Stop deletes that ref.
    // Control: drop `--exclude=refs/bisect/` from `containsOutsideBisectArgs`; this check must fail.
    gitRun(h, f.repo, ["checkout", "-q", mine]);
    expect(await planOf(service, r, { action: "bisect-stop", stay: false })).toEqual({ stay: false, unreachable: mine });

    // A branch holds the commit.
    gitRun(h, f.repo, ["commit", "-q", "--allow-empty", "-m", "mine too"]);
    gitRun(h, f.repo, ["branch", "keep"]);
    const kept = head(h, f.repo);
    expect(await planOf(service, r, { action: "bisect-mark", commit: kept, mark: "good" })).toEqual({ commit: kept, mark: "good" });
  });
}, TIMEOUT_MS);

caseTest(TASK, "A mark before both marks exist names no commit, because Git moves no HEAD", SHELL, async () => {
  const h = hostFor("w74-bisect-waiting");
  const f = linear(h, "waiting", 16, 9);
  gitRun(h, f.repo, ["checkout", "-q", "--detach"]);
  gitRun(h, f.repo, ["bisect", "start"]);
  gitRun(h, f.repo, ["bisect", "bad", f.tip]);
  gitRun(h, f.repo, ["commit", "-q", "--allow-empty", "-m", "mine"]);
  const mine = head(h, f.repo);
  await withSync("w74-bisect-waiting", async (service) => {
    const r = await approved(service, f.repo);
    expect(await planOf(service, r, { action: "bisect-mark", commit: mine, mark: "bad" })).toEqual({ commit: mine, mark: "bad" });
    expect(await planOf(service, r, { action: "bisect-mark", commit: f.root, mark: "good" })).toEqual({ commit: f.root, mark: "good", unreachable: mine });
  });
  // The oracle: the first mark leaves HEAD, and the second mark moves it.
  gitRun(h, f.repo, ["bisect", "bad", mine]);
  expect(head(h, f.repo)).toBe(mine);
  gitRun(h, f.repo, ["bisect", "good", f.root]);
  expect(head(h, f.repo)).not.toBe(mine);
}, TIMEOUT_MS);
