// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T019: `findHistoryRow` through the in-process service (contract Δ5, plan.md D10, D13; research.md R6).
// Spec FR-061 to FR-065, SC-007. The oracle is a reference function over the subjects that `git log --format=%s` gives for the loaded rows.

import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { HISTORY_COMMIT_OBJECT_BYTES, HISTORY_FIND_DEADLINE_MS, HISTORY_TEXT_DEADLINE_MS } from "../../src/contracts/limits";
import { objectStream } from "../../src/git-service/history-view";
import { printOrigin } from "../origin";
import type { CallMatch, RecordedCall } from "./bun-runner";
import { fixtureDir, serviceEnv, useFixtureRoot } from "./fixture-root";
import { FIND_ROWS as ROWS, findCommits, findNav, loadAll, navRepo, openNav, reference, searchNav, SUBJECT_ARGS, subjectsOf, withService } from "./history-nav-harness";
import { IDENT } from "./history-nav-facts";
import { git, gitPath, type ViewRow } from "./history-view-harness";
import type { Service } from "./service-harness";

printOrigin("../../src/git-service/history-view.ts", import.meta.dir);

useFixtureRoot();
const TIMEOUT_MS = 600_000;

const subjects = (repo: string) => subjectsOf(git(repo, SUBJECT_ARGS));

let fixture: ReturnType<typeof navRepo> | null = null;
const repo = () => (fixture ??= navRepo("find", findCommits()));

describe("findHistoryRow equals the reference function (SC-007)", () => {
  test(
    "down, up, wrap, no match, invalid UTF-8, ẞ against ß and SS, and a row above the object bound",
    async () => {
      const r = repo();
      const list = subjects(r.repo).map((s) => (s.startsWith("huge ") ? null : s));
      expect(list.length).toBe(ROWS);
      await withService("find", async (service) => {
        const { repositoryId, generation } = await service.register(r.repo);
        const opened = await openNav(service, repositoryId, generation, { scope: "current" });
        const viewId = opened.result!.viewId;
        await loadAll(service, repositoryId, viewId);
        const cases: [number, string, "down" | "up"][] = [
          [0, "beta", "down"],
          [0, "BETA 9", "down"],
          [5000, "gamma", "up"],
          [5000, "delta", "down"],
          [ROWS - 5, "wrapme", "down"],
          [10, "wrapme", "up"],
          [ROWS - 11, "wrapme", "down"],
          [0, "nothing starts so", "down"],
          [0, "��ab", "down"],
          [0, "ẞ", "down"],
          [0, "ss", "down"],
          [0, "huge", "down"],
        ];
        for (const [from, prefix, direction] of cases) {
          const got = await findNav(service, repositoryId, { viewId, mode: "full", prefix, from, direction });
          expect({ prefix, from, direction, state: got.state, result: got.result }).toEqual({ prefix, from, direction, state: "succeeded", result: reference(list, from, prefix, direction) });
        }
        const sharp = await findNav(service, repositoryId, { viewId, mode: "full", prefix: "ẞ", from: 0, direction: "down" });
        expect(sharp.result).toEqual({ target: "found", row: ROWS - 1 - 30, wrapped: false });
        // `from` must be below the loaded row count.
        const outside = await findNav(service, repositoryId, { viewId, mode: "full", prefix: "a", from: ROWS, direction: "down" });
        expect(outside.code).toBe("INVALID_REQUEST");
      });
    },
    TIMEOUT_MS,
  );

  test(
    "filter mode and an incomplete view",
    async () => {
      const r = repo();
      const list = subjects(r.repo).map((s) => (s.startsWith("huge ") ? null : s));
      await withService("find-modes", async (service) => {
        const { repositoryId, generation } = await service.register(r.repo);
        const opened = await openNav(service, repositoryId, generation, { scope: "current" });
        const viewId = opened.result!.viewId;
        const first = await service.request<{ rows: number; complete: boolean }>("loadHistory", { viewId, need: { row: 100 } }, { repositoryId });
        expect(first.result!.complete).toBe(false);
        const partial = await findNav(service, repositoryId, { viewId, mode: "full", prefix: "nothing starts so", from: 0, direction: "down" });
        expect(partial.result).toEqual({ target: "none", searched: first.result!.rows, complete: false });
        const { searchId, response } = await searchNav(service, repositoryId, { viewId, text: "alpha" });
        expect(response.state).toBe("succeeded");
        const matched = list.filter((s): s is string => s !== null && s.toLowerCase().includes("alpha"));
        expect(response.result!.matches).toBe(matched.length);
        for (const [from, prefix, direction] of [[0, "alpha 1", "down"], [3, "alpha 2", "up"], [matched.length - 1, "alpha 5", "down"]] as const) {
          const got = await findNav(service, repositoryId, { viewId, mode: "filter", searchId, prefix, from, direction });
          expect({ prefix, result: got.result }).toEqual({ prefix, result: reference(matched, from, prefix, direction) });
        }
      });
    },
    TIMEOUT_MS,
  );
});

describe("Cancel (FR-065)", () => {
  async function started(service: Service, repositoryId: string, viewId: string): Promise<{ request: string; operationId: string }> {
    const request = service.send("findHistoryRow", { viewId, mode: "full", prefix: "nothing starts so", from: 0, direction: "down" }, { repositoryId });
    return { request, operationId: await service.operationId(request) };
  }

  test(
    "Cancel ends a find within one second; a newer find cancels the older one",
    async () => {
      const r = repo();
      await withService("find-cancel", async (service) => {
        const { repositoryId, generation } = await service.register(r.repo);
        const opened = await openNav(service, repositoryId, generation, { scope: "current" });
        const viewId = opened.result!.viewId;
        await loadAll(service, repositoryId, viewId);
        const one = await started(service, repositoryId, viewId);
        const at = performance.now();
        await service.cancel(one.operationId);
        const ended = await service.response(one.request);
        expect({ state: ended.state, fast: performance.now() - at < 1_000 }).toEqual({ state: "canceled", fast: true });
        const older = await started(service, repositoryId, viewId);
        const newer = await started(service, repositoryId, viewId);
        expect((await service.response(older.request)).state).toBe("canceled");
        expect((await service.response(newer.request)).state).toBe("succeeded");
      });
    },
    TIMEOUT_MS,
  );
});

// The page sizes of contract Δ5. The rows below `PAGES[0] + PAGES[1]` visits fill the third page.
const PAGES = [1_024, 4_096, 16_384];
const LARGE_START = 5_120;
const LARGE_ROWS = 21_504;
const LEGACY_ROW = 6_000;
const EMPTY_ROW = 6_001;
// "Євген" in ISO-8859-5, then ASCII text.
const LEGACY = Buffer.concat([Buffer.from([0xa4, 0xd2, 0xd3, 0xd5, 0xdd]), Buffer.from(" legacy")]);

const messageOf = (row: number) => (row === LEGACY_ROW ? LEGACY : Buffer.from(row === EMPTY_ROW ? "" : `Row ${row}.`));

// Adds the commits of the rows `first` down to `last` to `main`, the oldest first. Rows count from the newest commit.
function addRows(repo: string, first: number, last: number, onto: boolean): void {
  const parts: Buffer[] = [];
  for (let row = first; row >= last; row--) {
    const message = messageOf(row);
    parts.push(Buffer.from(`commit refs/heads/main\ncommitter ${IDENT} ${2_000_000 - row} +0000\n${row === LEGACY_ROW ? "encoding ISO-8859-5\n" : ""}data ${message.length}\n`), message, Buffer.from("\n"));
    if (onto && row === first) parts.push(Buffer.from("from refs/heads/main^0\n"));
  }
  git(repo, ["fast-import", "--quiet"], { input: Buffer.concat(parts) });
}

function newRepo(name: string): string {
  const repo = fixtureDir(`${name}/repo`);
  git(repo, ["init", "-q", "-b", "main"]);
  return repo;
}

let large: string | null = null;
function largeRepo(): string {
  if (large !== null) return large;
  const repo = newRepo("find-large");
  addRows(repo, LARGE_ROWS - 1, 0, false);
  git(repo, ["reset", "-q", "--hard"]);
  return (large = repo);
}

// Each SHA-1 command is `contents <40 hex>` and NUL: 50 bytes. A find read adds `flush` and NUL, 6 bytes, after each block of 1,024 commands and at the end.
// 0: no text read.
function rowsRead(call: Pick<RecordedCall, "arguments" | "input">): number {
  const bytes = call.arguments.includes("--batch-command") ? (call.input?.length ?? 0) : 0;
  return (bytes - (call.arguments.includes("--buffer") ? 6 * Math.ceil(bytes / (1_024 * 50 + 6)) : 0)) / 50;
}
const textReads = (service: Service) => service.runner.calls.filter((call) => rowsRead(call) > 0);

// 10,000 rows with the hand-made loose commit of `content` at row ODD_ROW. Its block starts at row 7,168.
const ODD_ROW = 8_000;
function oddRepo(name: string, content: (tree: string, parent: string) => string): { repo: string; loose: string } {
  const repo = newRepo(name);
  addRows(repo, 9_999, ODD_ROW + 1, false);
  const [parent, tree] = git(repo, ["rev-parse", "main", "main^{tree}"]).toString("utf8").trim().split("\n") as [string, string];
  const oid = git(repo, ["hash-object", "-t", "commit", "--literally", "-w", "--stdin"], { input: Buffer.from(content(tree, parent)) }).toString("utf8").trim();
  git(repo, ["update-ref", "refs/heads/main", oid]);
  addRows(repo, ODD_ROW - 1, 0, true);
  git(repo, ["reset", "-q", "--hard"]);
  return { repo, loose: join(repo, ".git", "objects", oid.slice(0, 2), oid.slice(2)) };
}
const ODD_IDENT = `${IDENT} ${2_000_000 - ODD_ROW} +0000`;

async function openLoaded(service: Service, repo: string): Promise<{ repositoryId: string; viewId: string; reopen(): Promise<string> }> {
  const { repositoryId, generation } = await service.register(repo);
  const reopen = async () => {
    const opened = await openNav(service, repositoryId, generation, { scope: "current" });
    const viewId = opened.result!.viewId;
    const loaded = await service.request<{ complete: boolean }>("loadHistory", { viewId, need: { end: true } }, { repositoryId });
    expect(loaded.result?.complete).toBe(true);
    return viewId;
  };
  return { repositoryId, viewId: await reopen(), reopen };
}

describe("large pages (contract Δ5)", () => {
  // Mutations that turn it red: a fixed page size (the page sizes); `page[at + 1]`, or `wrappedAt(at)` without `searched` (the rows);
  // a decode by the `encoding` header (the legacy row); null for an empty subject (the empty row); no `enough` in `limited` (`stdoutLimited`).
  test(
    "the first, middle, and last row of each page, both directions, another encoding, an empty subject, and the page sizes",
    async () => {
      const list = Array.from({ length: LARGE_ROWS }, (_, row) => new TextDecoder().decode(messageOf(row)));
      await withService("find-pages", async (service) => {
        const { repositoryId, viewId } = await openLoaded(service, largeRepo());
        const find = (prefix: string, from: number, direction: "down" | "up") => findNav(service, repositoryId, { viewId, mode: "full", prefix, from, direction });
        for (const direction of ["down", "up"] as const) {
          for (const visit of [0, 1_023, 1_024, LARGE_START - 1, LARGE_START, 13_312, LARGE_ROWS - 1]) {
            const from = 100;
            const row = (from + (direction === "down" ? visit : LARGE_ROWS - visit)) % LARGE_ROWS;
            const got = await find(`ROW ${row}.`, from, direction);
            expect({ visit, direction, state: got.state, result: got.result }).toEqual({ visit, direction, state: "succeeded", result: reference(list, from, `ROW ${row}.`, direction) });
            expect(got.result).toMatchObject({ target: "found", row });
          }
        }

        // The find text of the legacy row is the subject that the list shows, not the text of its encoding.
        const page = await service.request<{ rows: ViewRow[] }>("readHistoryRows", { viewId, mode: "full", at: { row: LEGACY_ROW }, count: 2, text: "rows" }, { repositoryId });
        expect(page.result!.rows.map((row) => row.subject)).toEqual([list[LEGACY_ROW]!, ""]);
        expect((await find(list[LEGACY_ROW]!, 0, "down")).result).toEqual({ target: "found", row: LEGACY_ROW, wrapped: false });

        const before = textReads(service).length;
        expect((await find("Євген", 0, "down")).result).toEqual({ target: "none", searched: LARGE_ROWS, complete: true });
        expect(textReads(service).slice(before).map(rowsRead)).toEqual(PAGES);

        // A match in the first block of a large page ends that read.
        expect((await find(`row ${LARGE_START + 10}.`, 0, "down")).result).toEqual({ target: "found", row: LARGE_START + 10, wrapped: false });
        const last = textReads(service).at(-1)!;
        expect({ rows: rowsRead(last), limited: last.stdoutLimited }).toEqual({ rows: PAGES[2]!, limited: true });
        // The rest of the output does not fit in the pipe, so a stopped Git has not answered every command.
        expect(last.exit!.exitCode).toBeNull();
      });
    },
    TIMEOUT_MS,
  );

  // Mutations that turn it red: no `enough` in `add` (the match before the malformed block fails); `subjectTextOf` that gives "" without an ident (both failures become a success);
  // `enough` at the match instead of the end of its block (the match in the malformed block is found).
  test(
    "a malformed commit fails a find only when no earlier block of 1,024 rows has a match",
    async () => {
      // The author line has no mail, so Git finds no ident.
      const { repo } = oddRepo("find-malformed", (tree, parent) => `tree ${tree}\nparent ${parent}\nauthor nobody\ncommitter ${ODD_IDENT}\n\nRow ${ODD_ROW}.\n`);
      await withService("find-malformed-run", async (service) => {
        const { repositoryId, viewId, reopen } = await openLoaded(service, repo);
        const find = (view: string, row: number) => findNav(service, repositoryId, { viewId: view, mode: "full", prefix: `row ${row}.`, from: 0, direction: "down" });
        // The view stays fresh, so the second find runs too.
        for (const row of [LARGE_START, 7_167]) {
          const got = await find(viewId, row);
          expect({ state: got.state, result: got.result }).toEqual({ state: "succeeded", result: { target: "found", row, wrapped: false } });
        }
        for (const row of [7_168, 9_000]) {
          const got = await find(await reopen(), row);
          expect({ row, state: got.state, code: got.code }).toEqual({ row, state: "failed", code: "MALFORMED_GIT_OUTPUT" });
        }
      });
    },
    TIMEOUT_MS,
  );

  // Mutations that turn it red: `size < HISTORY_COMMIT_OBJECT_BYTES` in `onHeader` (the commit at the bound); no `enough` in `add` (the match before the missing block fails);
  // no `answers.includes("missing")` check in `readText` (the match in the missing block is found).
  test(
    "a commit of exactly HISTORY_COMMIT_OBJECT_BYTES matches; a missing commit fails a find only when no earlier block has a match",
    async () => {
      const { repo, loose } = oddRepo("find-missing", (tree, parent) =>
        `tree ${tree}\nparent ${parent}\nauthor ${ODD_IDENT}\ncommitter ${ODD_IDENT}\n\nRow ${ODD_ROW}.\n\n`.padEnd(HISTORY_COMMIT_OBJECT_BYTES, "x"),
      );
      expect(git(repo, ["cat-file", "-s", `main~${ODD_ROW}`]).toString("utf8").trim()).toBe(String(HISTORY_COMMIT_OBJECT_BYTES));
      await withService("find-missing-run", async (service) => {
        const { repositoryId, viewId } = await openLoaded(service, repo);
        const find = (row: number) => findNav(service, repositoryId, { viewId, mode: "full", prefix: `row ${row}.`, from: 0, direction: "down" });
        expect((await find(ODD_ROW)).result).toEqual({ target: "found", row: ODD_ROW, wrapped: false });
        rmSync(loose, { force: true });
        expect((await find(7_167)).result).toEqual({ target: "found", row: 7_167, wrapped: false });
        // The repository has no promisor remote, so a missing object is a damaged store.
        const failed = await find(7_168);
        expect({ state: failed.state, code: failed.code }).toEqual({ state: "failed", code: "REPOSITORY_UNAVAILABLE" });
      });
    },
    TIMEOUT_MS,
  );

  // Mutations that turn it red: HISTORY_TEXT_DEADLINE_MS for a find read; the full HISTORY_FIND_DEADLINE_MS for each read; the find deadline for `readHistoryRows`.
  test(
    "each read of a find gets the time that is left of the find deadline, and a row text read keeps 30 s",
    async () => {
      await withService("find-deadline", async (service) => {
        const { repositoryId, viewId } = await openLoaded(service, repo().repo);
        expect((await findNav(service, repositoryId, { viewId, mode: "full", prefix: "nothing starts so", from: 0, direction: "down" })).result).toMatchObject({ target: "none" });
        const reads = textReads(service);
        expect(reads.length).toBe(3);
        reads.forEach((read, i) => {
          const deadline = read.limits!.deadlineMs as number;
          // The find started before its first read, and this read started after the end of the read before.
          const before = reads[i - 1];
          const elapsed = before === undefined ? 0 : before.at + before.durationMs! - reads[0]!.at;
          expect(Number.isInteger(deadline)).toBe(true);
          expect(deadline).toBeGreaterThan(HISTORY_TEXT_DEADLINE_MS);
          expect(deadline).toBeLessThanOrEqual(HISTORY_FIND_DEADLINE_MS - elapsed);
        });
        await service.request("readHistoryRows", { viewId, mode: "full", at: { row: 0 }, count: 2, text: "rows" }, { repositoryId });
        expect(textReads(service).at(-1)!.limits).toEqual({ deadlineMs: HISTORY_TEXT_DEADLINE_MS });
      });
    },
    TIMEOUT_MS,
  );

  // Mutations that turn it red: no `flush` at the end of the input (the last block does not arrive before ARRIVAL_MS); only that `flush` (the blocks);
  // no `--buffer` (the arguments).
  test(
    "Git answers the last row of each block and of the read while the input stays open",
    async () => {
      const ARRIVAL_MS = 20_000;
      const r = repo();
      let read: RecordedCall | undefined;
      await withService("find-flush", async (service) => {
        const { repositoryId, viewId } = await openLoaded(service, r.repo);
        await findNav(service, repositoryId, { viewId, mode: "full", prefix: "nothing starts so", from: 0, direction: "down" });
        read = textReads(service).at(-1);
      });
      const input = read!.input!;
      expect(read!.arguments.slice(-4)).toEqual(["cat-file", "--batch-command", "-Z", "--buffer"]);
      const blocks = Buffer.from(input).toString("latin1").split("flush\0").map((block) => block.split("\0").filter((line) => line !== ""));
      // An end of the input makes Git answer without a `flush`, which git-cat-file(1) does not promise. So stdin stays open.
      const proc = Bun.spawn([gitPath(), ...read!.arguments], { cwd: r.repo, env: serviceEnv(), stdin: "pipe", stdout: "pipe", stderr: "ignore" });
      const timer = setTimeout(() => proc.kill(), ARRIVAL_MS);
      const oids = blocks.flat().map((line) => line.slice("contents ".length));
      const answers = objectStream(oids, "sha1");
      try {
        proc.stdin.write(input);
        await proc.stdin.flush();
        for await (const chunk of proc.stdout) {
          answers.push(chunk);
          if (answers.result() !== "MALFORMED_GIT_OUTPUT") break;
        }
        expect(answers.result().length).toBe(oids.length);
      } finally {
        clearTimeout(timer);
        proc.kill();
        await proc.exited;
      }
      expect(blocks.map((block) => block.length)).toEqual([1_024, 1_024, 1_024, 1_024, 784, 0]);
    },
    TIMEOUT_MS,
  );

  // Mutation that turns it red: no `view.search !== filter` check after the read (the find gives a row of the old list).
  test(
    "a newer search during a read of a filter-mode find cancels the find",
    async () => {
      await withService("find-replaced", async (service) => {
        const { repositoryId, viewId } = await openLoaded(service, repo().repo);
        const { searchId } = await searchNav(service, repositoryId, { viewId, text: "alpha" });
        const release = service.runner.pauseStdout((call) => rowsRead(call as RecordedCall) > 0);
        try {
          const request = service.send("findHistoryRow", { viewId, mode: "filter", searchId, prefix: "alpha", from: 0, direction: "down" }, { repositoryId });
          await service.operationId(request);
          const limit = performance.now() + 60_000;
          while (textReads(service).length === 0) {
            if (performance.now() > limit) throw new Error("the read did not start");
            await Bun.sleep(5);
          }
          expect((await searchNav(service, repositoryId, { viewId, text: "beta" })).response.state).toBe("succeeded");
          expect(textReads(service)[0]!.exit).toBeUndefined();
          release();
          expect((await service.response(request)).state).toBe("canceled");
        } finally {
          release();
        }
      });
    },
    TIMEOUT_MS,
  );

  // Mutation that turns it red: `readText` gives the runner a signal that never aborts.
  test(
    "Cancel during a page of 16,384 rows ends the find within 500 ms and leaves no Git process",
    async () => {
      await withService("find-large-cancel", async (service) => {
        const { repositoryId, viewId } = await openLoaded(service, largeRepo());
        const isLarge: CallMatch = (call) => rowsRead(call as RecordedCall) === PAGES[2];
        // The full pipe blocks Git, so the large read cannot end before the Cancel.
        const release = service.runner.pauseStdout(isLarge);
        try {
          const spawned = service.runner.spawned;
          const request = service.send("findHistoryRow", { viewId, mode: "full", prefix: "nothing starts so", from: 0, direction: "down" }, { repositoryId });
          const operationId = await service.operationId(request);
          const limit = performance.now() + 60_000;
          while (service.runner.spawned < spawned + PAGES.length) {
            if (performance.now() > limit) throw new Error("the large read did not start");
            await Bun.sleep(5);
          }
          const read = service.runner.calls.find(isLarge)!;
          expect(read.exit).toBeUndefined();
          const at = performance.now();
          await service.cancel(operationId);
          const ended = await service.response(request);
          const ms = performance.now() - at;
          expect({ state: ended.state, fast: ms < 500 }).toEqual({ state: "canceled", fast: true });
          // The double records an exit only after the process ended.
          expect(textReads(service).map((call) => call.exit !== undefined)).toEqual(PAGES.map(() => true));
        } finally {
          release();
        }
        const next = await findNav(service, repositoryId, { viewId, mode: "full", prefix: "row 7.", from: 0, direction: "down" });
        expect(next.result).toEqual({ target: "found", row: 7, wrapped: false });
      });
    },
    TIMEOUT_MS,
  );
});
