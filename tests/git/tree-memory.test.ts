// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T070 (0.1.8 WP2): the heap of 50 `readTree` calls of a 100,000-entry root on one view, in the in-process service (plan.md "0.1.8 speed and memory", "Measurement").
// The numbers are for attribution only, not for a budget. The control arm keeps each result and must show the growth of the kept entries.

import { expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { printOrigin } from "../origin";
import { fixturePath, serviceEnv, useFixtureRoot } from "./fixture-root";
import { heapRecord, type HeapRecord } from "./heap-record";
import { git, gitPath, load } from "./history-view-harness";
import { openService } from "./service-harness";

printOrigin("../../src/git-service/commit-tree.ts", import.meta.dir);

useFixtureRoot();

const TASK = "T070";
const TIMEOUT_MS = 600_000;
const RUNS = 50;
const RECORDED = [5, RUNS];
const ENTRIES = 100_000;
const IDENT_ENV = { GIT_AUTHOR_NAME: "F", GIT_AUTHOR_EMAIL: "f@x.invalid", GIT_COMMITTER_NAME: "F", GIT_COMMITTER_EMAIL: "f@x.invalid", GIT_AUTHOR_DATE: "1767225600 +0000", GIT_COMMITTER_DATE: "1767225600 +0000" };

type Tree = { folders: { entries: unknown[] }[] };

// One commit whose root holds 100,000 empty files with 21-byte names (commit-tree.test.ts `buildLarge` root100k).
let built: { repo: string; oid: string } | null = null;
function build(): { repo: string; oid: string } {
  if (built !== null) return built;
  const repo = fixturePath("t070-tree/repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  const blob = git(repo, ["hash-object", "-w", "--stdin"], { input: Buffer.alloc(0) }).toString().trim();
  const lines = Array.from({ length: ENTRIES }, (_, i) => `100644 blob ${blob}\t${`f${String(i).padStart(6, "0")}`.padEnd(21, "x")}\0`);
  const tree = git(repo, ["mktree", "-z"], { input: Buffer.from(lines.join("")) }).toString().trim();
  const oid = git(repo, ["commit-tree", tree, "-m", "root100k"], { env: IDENT_ENV }).toString().trim();
  git(repo, ["update-ref", "refs/heads/main", oid]);
  built = { repo, oid };
  return built;
}

// `keep` is the control: the test keeps each result, as a service that kept each old tree would.
async function arm(name: string, keep: boolean): Promise<Map<number, HeapRecord>> {
  const { repo, oid } = build();
  const service = await openService({ git: gitPath(), name, watchHints: false, environment: serviceEnv({ GIT_CONFIG_NOSYSTEM: "1" }) });
  const kept: unknown[] = [];
  const records = new Map<number, HeapRecord>();
  try {
    const { repositoryId, generation } = await service.register(repo);
    const envelope = { repositoryId, repositoryGeneration: generation };
    const viewId = (await service.request<{ viewId: string }>("openHistory", { scope: "all" }, envelope)).result!.viewId;
    expect((await load(service, repositoryId, viewId, { end: true })).state).toBe("succeeded");
    for (let run = 1; run <= RUNS; run++) {
      const response = await service.request<Tree>("readTree", { viewId, oid }, envelope);
      expect({ run, state: response.state, entries: response.result?.folders[0]?.entries.length }).toEqual({ run, state: "succeeded", entries: ENTRIES });
      if (keep) kept.push(response.result);
      delete response.result;
      // The harness keeps each response and progress event.
      service.responses.length = 0;
      service.progress.length = 0;
      service.progressAt.length = 0;
      if (RECORDED.includes(run)) records.set(run, await heapRecord(TASK, `${keep ? "control (each result kept)" : "readTree"}, run ${run} of ${ENTRIES} entries`));
    }
    expect(kept.length).toBe(keep ? RUNS : 0);
    return records;
  } finally {
    await service.dispose();
  }
}

test(
  `OBSERVATION: the heap after run 5 and run 50 of ${RUNS} readTree calls of a ${ENTRIES}-entry root on one view; the control that keeps each result grows by at least its kept entries`,
  async () => {
    const measured = await arm("t070-tree", false);
    const control = await arm("t070-tree-control", true);
    const growth = (r: Map<number, HeapRecord>) => r.get(RUNS)!.objectCount - r.get(5)!.objectCount;
    console.log(`OBSERVATION ${TASK}: objects from run 5 to run ${RUNS}: readTree ${growth(measured)}, control ${growth(control)}`);
    // Each kept result holds its own ENTRIES entry objects. The control keeps RUNS - 5 more results at run RUNS than at run 5.
    expect(growth(control) - growth(measured)).toBeGreaterThanOrEqual((RUNS - 5) * ENTRIES);
  },
  TIMEOUT_MS,
);
