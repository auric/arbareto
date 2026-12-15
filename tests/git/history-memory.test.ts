// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T070 (0.1.8 WP2): the heap of one H200KP load and 50 path searches on its view, in the in-process service (plan.md "0.1.8 speed and memory", "Measurement").
// The numbers are for attribution only, not for a budget. They also give data for 002 T054. The case uses the cached fixture and skips without it.

import { expect } from "bun:test";
import { printOrigin } from "../origin";
import { serviceEnv, useFixtureRoot } from "./fixture-root";
import { heapRecord } from "./heap-record";
import { copyRepo } from "./history-diff-fixtures";
import { H200KP, HOT_PATH, pathCase, pathFixture } from "./history-path-fixtures";
import { gitPath, load } from "./history-view-harness";
import { openService } from "./service-harness";

for (const source of ["../../src/git-service/history-view.ts", "../../src/git-service/history-search.ts"]) printOrigin(source, import.meta.dir);

useFixtureRoot();

const TASK = "T070";
const TIMEOUT_MS = 30 * 60_000;
const RUNS = 50;
const RECORDED = [5, RUNS];

pathCase(
  TASK,
  `OBSERVATION: the heap after the ${H200KP.name} load, and after run 5 and run 50 of ${RUNS} path searches of ${HOT_PATH} on one view`,
  H200KP,
  async () => {
    const fixture = pathFixture(gitPath(), H200KP, false);
    const repo = copyRepo(fixture.repo, "t070-h200kp");
    const service = await openService({ git: gitPath(), name: "t070-history", watchHints: false, environment: serviceEnv({ GIT_CONFIG_NOSYSTEM: "1" }) });
    const clear = () => {
      service.responses.length = 0;
      service.progress.length = 0;
      service.progressAt.length = 0;
    };
    try {
      const { repositoryId, generation } = await service.register(repo);
      const viewId = (await service.request<{ viewId: string }>("openHistory", { scope: "all" }, { repositoryId, repositoryGeneration: generation })).result!.viewId;
      await heapRecord(TASK, `${H200KP.name} before the load`);
      const loaded = await load(service, repositoryId, viewId, { end: true });
      expect({ state: loaded.state, rows: loaded.result?.rows }).toEqual({ state: "succeeded", rows: fixture.manifest.facts.commits });
      clear();
      await heapRecord(TASK, `${H200KP.name} after the load`);
      for (let run = 1; run <= RUNS; run++) {
        const response = await service.request<{ matches: number }>("searchHistory", { viewId, paths: [HOT_PATH] }, { repositoryId });
        expect({ run, state: response.state, matches: response.result?.matches }).toEqual({ run, state: "succeeded", matches: fixture.manifest.facts.hotCommits });
        delete response.result;
        clear();
        if (RECORDED.includes(run)) await heapRecord(TASK, `${H200KP.name} path search of ${HOT_PATH}, run ${run}`);
      }
    } finally {
      await service.dispose();
    }
  },
  TIMEOUT_MS,
);
