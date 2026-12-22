// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T018: feature 026 bounds, Cancel, and the deadline (spec FR-014, FR-019, SC-004; data-model §4 bound order).
// Each case checks the kept count, the reason, and that no Git process of the search remains 5 s later.

import { describe, expect } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { SearchFilesResult } from "../../src/contracts/envelope";
import { SEARCH_MATCHES, SEARCH_OUTPUT_BYTES, SEARCH_RESULT_BYTES } from "../../src/contracts/limits";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { envelope, makeRepo, oracle, payload, registered, rows, search, SHELL, withService } from "./file-search-harness";
import { waitFor } from "./history-view-harness";
import { shortDeadline } from "./hunk-harness";
import { caseTest, RESPONSE_WAIT_MS } from "./service-harness";

printOrigin("../../src/git-service/file-search.ts", import.meta.dir);
printOrigin("../../src/contracts/limits.ts", import.meta.dir);

useFixtureRoot();

const TASK = "T018";
const TIMEOUT_MS = 600_000;
const UNTRACKED = { includeUntracked: true };
const isUserGrep = (c: { arguments: readonly string[] }) => c.arguments.includes("grep") && !c.arguments.some((a) => a.startsWith("--git-dir="));
const lines = (n: number, line: (i: number) => string) => Array.from({ length: n }, (_, i) => line(i)).join("\n") + "\n";
const encoded = (v: unknown) => Buffer.byteLength(JSON.stringify(v));

describe("bounds", () => {
  caseTest(TASK, `10,001 matches keep exactly ${SEARCH_MATCHES} with reason SEARCH_MATCHES (SC-004)`, SHELL, () =>
    withService("t018-matches", async (service) => {
      const { repo } = makeRepo("t018-matches", { "m.txt": lines(SEARCH_MATCHES + 1, () => "m") }, false);
      const v = await registered(service, repo);
      const r = await search(service, v, null, "m", UNTRACKED);
      expect(SearchFilesResult.safeParse(r.result).success).toBe(true);
      expect({ count: r.result!.matchCount, state: r.result!.state }).toEqual({ count: SEARCH_MATCHES, state: { kind: "limited", reason: "SEARCH_MATCHES" } });
      expect(rows(r.result!)).toEqual(oracle(repo, null, "m", UNTRACKED).rows.slice(0, SEARCH_MATCHES));
      await waitFor("no live process", () => service.runner.liveRecorded() === 0, RESPONSE_WAIT_MS);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "65 MiB of Git output keeps the records that end within 64 MiB, with reason SEARCH_OUTPUT_BYTES", SHELL, () =>
    withService("t018-output", async (service) => {
      // Kept lines stop at SEARCH_LINE_BYTES, so about 4,200 long lines reach 64 MiB of output below the 8 MiB result bound.
      const width = 16_000;
      const count = Math.ceil((65 * 1024 * 1024) / width);
      const { repo } = makeRepo("t018-output", { "o.txt": lines(count, () => `o${"p".repeat(width - 1)}`) }, false);
      const v = await registered(service, repo);
      const r = await search(service, v, null, "o", UNTRACKED);
      // Each record: "o.txt" NUL <line> NUL "1" NUL <width bytes> LF.
      let end = 0;
      let kept = 0;
      for (let line = 1; ; line++) {
        end += 5 + 1 + String(line).length + 1 + 1 + 1 + width + 1;
        if (end > SEARCH_OUTPUT_BYTES) break;
        kept++;
      }
      expect({ count: r.result!.matchCount, state: r.result!.state }).toEqual({ count: kept, state: { kind: "limited", reason: "SEARCH_OUTPUT_BYTES" } });
      await waitFor("no live process", () => service.runner.liveRecorded() === 0, RESPONSE_WAIT_MS);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "an encoded result above 8 MiB stops at the last match that fits, with reason SEARCH_RESULT_BYTES", SHELL, () =>
    withService("t018-result", async (service) => {
      const name = `${"long-folder-name/".repeat(6)}r.txt`;
      const { repo } = makeRepo("t018-result", { [name]: lines(SEARCH_MATCHES, (i) => `r${String(i).padStart(1100, "q")}`) }, false);
      const v = await registered(service, repo);
      const r = await search(service, v, null, "r", UNTRACKED);
      const found = r.result!;
      expect(found.state).toEqual({ kind: "limited", reason: "SEARCH_RESULT_BYTES" });
      expect(found.matchCount).toBeGreaterThan(0);
      expect(found.matchCount).toBeLessThan(SEARCH_MATCHES);
      const all = oracle(repo, null, "r", UNTRACKED).rows;
      expect(rows(found)).toEqual(all.slice(0, found.matchCount));
      expect(encoded(found.groups)).toBeLessThanOrEqual(SEARCH_RESULT_BYTES);
      const next = all[found.matchCount]!;
      expect(encoded(found.groups) + encoded({ line: next[1], column: next[2], lineBytes: next[3], shortened: next[4] }) + 1).toBeGreaterThan(SEARCH_RESULT_BYTES);
      await waitFor("no live process", () => service.runner.liveRecorded() === 0, RESPONSE_WAIT_MS);
    }),
    TIMEOUT_MS,
  );
});

describe("Cancel and the deadline (FR-019)", () => {
  caseTest(TASK, "Cancel gives CANCELED with no result and no live process; a 1 ms process deadline gives DEADLINE", SHELL, () =>
    withService("t018-cancel", async (service) => {
      const { repo } = makeRepo("t018-cancel", { "c.txt": lines(5000, (i) => `c ${i}`) }, false);
      const v = await registered(service, repo);
      expect((await search(service, v, null, "c", UNTRACKED)).state).toBe("succeeded");
      const resume = service.runner.pauseStdout((c: { arguments: readonly string[] }) => isUserGrep(c));
      try {
        const request = service.send("searchFiles", payload(v, null, "c", UNTRACKED), envelope(v));
        await waitFor("grep process", () => (service.runner.calls as { arguments: readonly string[]; exit?: unknown }[]).some((c) => isUserGrep(c) && c.exit === undefined), 60_000);
        await service.cancel(await service.operationId(request));
        const response = await service.response(request);
        expect({ state: response.state, result: response.result }).toEqual({ state: "canceled", result: undefined });
        await waitFor("no live process", () => service.runner.liveRecorded() === 0, RESPONSE_WAIT_MS);
      } finally {
        resume();
      }
      shortDeadline(service, isUserGrep).arm();
      const late = await search(service, v, null, "c", UNTRACKED);
      expect({ state: late.state, code: late.code }).toEqual({ state: "failed", code: "DEADLINE" });
      await waitFor("no live process", () => service.runner.liveRecorded() === 0, RESPONSE_WAIT_MS);
    }),
    TIMEOUT_MS,
  );
});
