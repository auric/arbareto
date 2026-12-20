// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T022 (SC-007): the Save as service part (plan.md D7, contract Δ4). The shell double stands in for the native runner:
// it records the `saveOpen`, `saveWrite`, and `saveClose` frames and returns the replies that a case sets. It writes no file.
// T038 tests the shell check and the writes.

import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { SaveFilesResult } from "../../src/contracts/envelope";
import { INLINE_PROCESS_INPUT_BYTES } from "../../src/contracts/limits";
import * as fileTools from "../../src/git-service/file-tools";
import { printOrigin } from "../origin";
import { FAULT_ERRORS, filesBelow, g, injectFault, listingOf, outcome, TIMEOUT_MS, tools, until, viewOf, withTools, type Listed, type LocalFault, type Viewed } from "./file-tools-harness";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { commit, init, text } from "./history-revert-harness";
import { readOk } from "./hunk-harness";
import { caseTest, type Capability, type Service } from "./service-harness";

printOrigin("../../src/git-service/file-tools.ts", import.meta.dir);
printOrigin("../../src/git-service/native-runner.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T022";
const SHELL: Capability[] = ["shell-double"];

type Frame = Record<string, unknown> & { type: string };
const saveFrames = (service: Service, from: number) => service.runner.frames.slice(from).filter((f) => ["saveOpen", "saveWrite", "saveClose"].includes(String(f.type))) as Frame[];
const decoded = (f: Frame) => Buffer.from(String(f.data), "base64");
const streamed = (frames: Frame[], item: number) => Buffer.concat(frames.filter((f) => f.type === "saveWrite" && f.item === item).map(decoded));
const idsOf = (l: Listed, paths: string[]) =>
  paths.map((p) => {
    const f = l.files.find((x) => x.pathBytes === Buffer.from(p).toString("base64"));
    if (f === undefined) throw new Error(`no listing file ${p}`);
    return f.fileId;
  });
const oracle = (repo: string, oid: string, path: string) => g(repo, ["cat-file", "--filters", `--path=${path}`, text(repo, ["rev-parse", `${oid}:${path}`]).trim()]);
const checked = (r: Awaited<ReturnType<Service["request"]>>) => {
  if (r.result !== undefined) expect({ result: r.result, valid: SaveFilesResult.safeParse(r.result).success }).toEqual({ result: r.result, valid: true });
  return r;
};
const save = async (service: Service, v: Viewed, l: Listed, paths: string[], where: { target: string } | { folder: string }) =>
  checked(await service.request("saveFiles", { repositoryId: v.repositoryId, changesId: l.changesId, fileIds: idsOf(l, paths), ...where }));

const BIG = Buffer.from(Array.from({ length: 150 * 1024 }, (_, i) => String.fromCharCode(97 + (i % 26))).join(""));
const target = () => ({ target: join(fixtureDir(`f013-save-target-${crypto.randomUUID()}`), "picked.txt") });
const folder = () => ({ folder: fixtureDir(`f013-save-folder-${crypto.randomUUID()}`) });

function repoOf(name: string): { repo: string; c1: string } {
  const repo = init(`f013-save-${name}`);
  g(repo, ["config", "core.autocrlf", "true"]);
  const c1 = commit(repo, { "big.txt": BIG, "dir/sub/x.txt": "x line\n", "dir/y.txt": "y line\n", "dir/sub/deep/z.bin": Uint8Array.of(0, 1, 2, 3), "empty.txt": "", "a.txt": "a\n", "b.txt": "b\n", "c.txt": "c\n" }, "c1");
  return { repo, c1 };
}

const extra = (limits?: { revisionFileBytes?: number; saveTotalBytes?: number }) => ({ revisionsFolder: fixtureDir(`f013-save-revisions-${crypto.randomUUID()}`), ...(limits === undefined ? {} : { fileToolLimits: limits }) });

describe("Save as frames (contract Δ4)", () => {
  caseTest(TASK, "one file: saveOpen holds the repository paths and the target, the frames stay within 64 KiB, follow each acknowledgement, and carry Git's working form", SHELL, async () => {
    const t = tools("one");
    const { repo, c1 } = repoOf("one");
    await withTools(
      "one",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        const read = await readOk(service, v.repositoryId);
        const l = await listingOf(service, v, c1);
        let inFlight = false;
        let overlaps = 0;
        service.runner.inject.save = async (frame) => {
          if (frame.type !== "saveWrite") return undefined;
          if (inFlight) overlaps++;
          inFlight = true;
          await Bun.sleep(1);
          inFlight = false;
          return undefined;
        };
        const before = service.runner.frames.length;
        const where = target();
        expect(outcome(await save(service, v, l, ["big.txt"], where))).toEqual({ state: "succeeded", code: undefined, result: { saved: 1 } });
        const frames = saveFrames(service, before);
        const open = frames[0]!;
        expect({ type: open.type, repository: open.repository, target: open.target, folder: open.folder, items: open.items }).toEqual({
          type: "saveOpen",
          repository: { worktreeRoot: read.identity.worktreeRoot, gitDirectory: read.identity.gitDirectory, commonDirectory: read.identity.commonDirectory },
          target: where.target,
          folder: undefined,
          items: undefined,
        });
        const writes = frames.filter((f) => f.type === "saveWrite");
        const expected = oracle(repo, c1, "big.txt");
        expect({ equal: Buffer.compare(streamed(frames, 0), expected) === 0, size: expected.length, crlf: expected.includes("\r\n") }).toEqual({ equal: true, size: BIG.length, crlf: false });
        expect({ bound: writes.every((f) => decoded(f).length <= INLINE_PROCESS_INPUT_BYTES), frames: writes.length, ends: writes.map((f) => f.end).filter(Boolean).length, lastEnd: writes.at(-1)!.end, overlaps }).toEqual({ bound: true, frames: 3, ends: 1, lastEnd: true, overlaps: 0 });
        expect(frames.at(-1)).toMatchObject({ type: "saveClose", end: "done" });
      },
      extra(),
    );
  }, TIMEOUT_MS);

  caseTest(TASK, "several files: items are the component arrays below the longest common folder, in stream order; an empty file sends one empty end frame", SHELL, async () => {
    const t = tools("several");
    const { repo, c1 } = repoOf("several");
    await withTools(
      "several",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c1);
        const before = service.runner.frames.length;
        const where = folder();
        const paths = ["dir/sub/x.txt", "dir/y.txt", "dir/sub/deep/z.bin"];
        expect(outcome(await save(service, v, l, paths, where))).toEqual({ state: "succeeded", code: undefined, result: { saved: 3 } });
        const frames = saveFrames(service, before);
        expect({ folder: frames[0]!.folder, target: frames[0]!.target, items: frames[0]!.items }).toEqual({ folder: where.folder, target: undefined, items: [["sub", "x.txt"], ["y.txt"], ["sub", "deep", "z.bin"]] });
        for (const [i, path] of paths.entries()) expect({ path, equal: Buffer.compare(streamed(frames, i), oracle(repo, c1, path)) === 0 }).toEqual({ path, equal: true });
        const order = frames.filter((f) => f.type === "saveWrite").map((f) => f.item);
        expect(order).toEqual([...order].sort());
        const empty = service.runner.frames.length;
        expect(outcome(await save(service, v, l, ["empty.txt", "a.txt"], folder()))).toEqual({ state: "succeeded", code: undefined, result: { saved: 2 } });
        expect(saveFrames(service, empty).filter((f) => f.type === "saveWrite" && f.item === 0).map((f) => ({ data: f.data, end: f.end }))).toEqual([{ data: "", end: true }]);
      },
      extra(),
    );
  }, TIMEOUT_MS);

  caseTest(TASK, "a layout component that fails the channel Component schema refuses name with state rejected and sends no saveOpen", SHELL, async () => {
    const t = tools("component");
    const repo = init("f013-save-component");
    const long = `${"n".repeat(252)}.txt`;
    const blob = g(repo, ["hash-object", "-w", "--no-filters", "--stdin"], "x\n").toString("utf8").trim();
    commit(repo, { "keep.txt": "keep\n" }, "c0");
    g(repo, ["update-index", "--add", "--cacheinfo", `100644,${blob},d/${long}`]);
    g(repo, ["update-index", "--add", "--cacheinfo", `100644,${blob},e/ok.txt`]);
    g(repo, ["commit", "-q", "--no-verify", "-m", "c1"]);
    const c1 = text(repo, ["rev-parse", "HEAD"]).trim();
    await withTools(
      "component",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c1);
        const before = service.runner.frames.length;
        expect(outcome(await save(service, v, l, [`d/${long}`, "e/ok.txt"], folder()))).toEqual({ state: "rejected", code: "WORKBENCH_UNAVAILABLE", result: { reason: "name" } });
        expect(saveFrames(service, before)).toEqual([]);
      },
      extra(),
    );
  }, TIMEOUT_MS);

  caseTest(TASK, "the shell refusals in-repository, unreadable, name, and exists reach the result, and no byte streams", SHELL, async () => {
    const t = tools("shell-refusals");
    const { repo, c1 } = repoOf("shell-refusals");
    await withTools(
      "shell-refusals",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c1);
        const paths = [Buffer.from("a.txt").toString("base64"), Buffer.from("b.txt").toString("base64")];
        for (const reply of [
          { result: "refused", reason: "in-repository" },
          { result: "refused", reason: "unreadable" },
          { result: "refused", reason: "name" },
          { result: "refused", reason: "exists", paths, more: 3 },
        ] as const) {
          service.runner.inject.save = (frame) => (frame.type === "saveOpen" ? reply : undefined);
          const before = service.runner.frames.length;
          const r = await save(service, v, l, ["a.txt", "b.txt"], folder());
          const { result: _result, ...value } = reply;
          expect({ ...outcome(r), writes: saveFrames(service, before).filter((f) => f.type === "saveWrite").length }).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: value, writes: 0 });
        }
      },
      extra(),
    );
  }, TIMEOUT_MS);

  caseTest(TASK, "Cancel in the middle of a file sends no saveWrite after the Cancel, then one saveClose cancel, and gives canceled with removed", SHELL, async () => {
    const t = tools("cancel");
    const { repo, c1 } = repoOf("cancel");
    await withTools(
      "cancel",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c1);
        const before = service.runner.frames.length;
        let canceledAt = -1;
        let writes = 0;
        const requestId = service.send("saveFiles", { repositoryId: v.repositoryId, changesId: l.changesId, fileIds: idsOf(l, ["big.txt"]), ...target() });
        const operationId = await service.operationId(requestId);
        service.runner.inject.save = async (frame) => {
          if (frame.type === "saveWrite" && ++writes === 2) {
            await service.cancel(operationId);
            canceledAt = service.runner.frames.length;
          }
          return frame.type === "saveClose" ? { result: "removed", count: 1 } : undefined;
        };
        const r = await service.response(requestId);
        expect(outcome(r)).toEqual({ state: "canceled", code: "CANCELED", result: { removed: 1 } });
        const after = service.runner.frames.slice(canceledAt).filter((f) => String(f.type).startsWith("save"));
        expect(after.map((f) => [f.type, f.end])).toEqual([["saveClose", "cancel"]]);
        expect(saveFrames(service, before).filter((f) => f.type === "saveWrite").length).toBe(2);
      },
      extra(),
    );
  }, TIMEOUT_MS);

  caseTest(TASK, "the per-file and total limits (test override) send no further frame and give OUTPUT_LIMIT; 1,001 file IDs give INVALID_REQUEST", SHELL, async () => {
    const t = tools("limits");
    const repo = init("f013-save-limits");
    const c1 = commit(repo, { "a.txt": "a".repeat(50), "b.txt": "b".repeat(200), "c.txt": "c".repeat(50), "d.txt": "d".repeat(50) }, "c1");
    for (const [label, limits, paths, sent] of [
      ["file", { revisionFileBytes: 100 }, ["a.txt", "b.txt"], [0]],
      ["total", { saveTotalBytes: 120 }, ["a.txt", "c.txt", "d.txt"], [0, 1]],
    ] as const) {
      await withTools(
        `limits-${label}`,
        t,
        async (service) => {
          const v = await viewOf(service, repo);
          const l = await listingOf(service, v, c1);
          const before = service.runner.frames.length;
          const r = await save(service, v, l, [...paths], folder());
          const frames = saveFrames(service, before);
          expect({ label, ...outcome(r), items: [...new Set(frames.filter((f) => f.type === "saveWrite").map((f) => f.item))], close: frames.at(-1)?.end }).toEqual({ label, state: "failed", code: "OUTPUT_LIMIT", result: undefined, items: [...sent], close: "cancel" });
          if (label === "file") {
            const many = await service.request("saveFiles", { repositoryId: v.repositoryId, changesId: l.changesId, fileIds: Array.from({ length: 1001 }, (_, i) => i), ...folder() });
            expect(outcome(many)).toEqual({ state: "rejected", code: "INVALID_REQUEST", result: undefined });
          }
        },
        extra(limits),
      );
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "after a shell refused or error reply to saveWrite, the service sends saveClose cancel and reports the removed count", SHELL, async () => {
    const t = tools("write-replies");
    const { repo, c1 } = repoOf("write-replies");
    await withTools(
      "write-replies",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c1);
        for (const [reply, expected] of [
          [{ result: "refused", reason: "limit" }, { state: "failed", code: "OUTPUT_LIMIT", result: undefined }],
          [{ result: "error", code: "disk-full" }, { state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { error: "disk-full", removed: 2 } }],
          // T089: the plan.md D7 check of a folder that the write opens.
          [{ result: "refused", reason: "in-repository" }, { state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "in-repository" } }],
          [{ result: "refused", reason: "unreadable" }, { state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "unreadable" } }],
        ] as const) {
          service.runner.inject.save = (frame) => (frame.type === "saveWrite" ? reply : frame.type === "saveClose" ? { result: "removed", count: 2 } : undefined);
          const before = service.runner.frames.length;
          const r = await save(service, v, l, ["a.txt", "b.txt"], folder());
          const frames = saveFrames(service, before);
          expect({ ...outcome(r), writes: frames.filter((f) => f.type === "saveWrite").length, close: frames.at(-1)?.end }).toEqual({ ...expected, writes: 1, close: "cancel" });
        }
      },
      extra(),
    );
  }, TIMEOUT_MS);

  // Contract Δ4 `saveClose`: after a `saveOpen` refusal, the service sends `saveClose cancel`. Only the result `{error, removed}` carries the count; the refusal results keep their shapes.
  caseTest(TASK, "after a saveOpen refused reply, the service sends saveClose cancel", SHELL, async () => {
    const t = tools("open-replies");
    const { repo, c1 } = repoOf("open-replies");
    await withTools(
      "open-replies",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c1);
        for (const [reply, expected] of [
          [{ result: "refused", reason: "unreadable" }, { state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "unreadable" } }],
          [{ result: "refused", reason: "in-repository" }, { state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "in-repository" } }],
        ] as const) {
          service.runner.inject.save = (frame) => (frame.type === "saveOpen" ? reply : frame.type === "saveClose" ? { result: "removed", count: 4 } : undefined);
          const before = service.runner.frames.length;
          const r = await save(service, v, l, ["a.txt", "b.txt"], folder());
          expect({ ...outcome(r), frames: saveFrames(service, before).map((f) => [f.type, f.end]) }).toEqual({ ...expected, frames: [["saveOpen", undefined], ["saveClose", "cancel"]] });
        }
      },
      extra(),
    );
  }, TIMEOUT_MS);

  // Contract Δ7: Cancel before `saveClose done` gives `{removed}`; Cancel after `saveClose done` went out gives `{saved}`, because the files exist.
  // T093: Cancel while `saveOpen` waits ends the wait at once (the shell stops its layout walk), and the action ends by `saveClose cancel`.
  caseTest(TASK, "Cancel during saveOpen or at the last saveWrite sends saveClose cancel and gives canceled {removed}; Cancel during saveClose done gives canceled {saved}", SHELL, async () => {
    const t = tools("cancel-end");
    const { repo, c1 } = repoOf("cancel-end");
    await withTools(
      "cancel-end",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c1);
        for (const [at, expected, close] of [
          ["open", { removed: 2 }, "cancel"],
          ["last-write", { removed: 2 }, "cancel"],
          ["close", { saved: 2 }, "done"],
        ] as const) {
          const before = service.runner.frames.length;
          const requestId = service.send("saveFiles", { repositoryId: v.repositoryId, changesId: l.changesId, fileIds: idsOf(l, ["a.txt", "b.txt"]), ...folder() });
          const operationId = await service.operationId(requestId);
          service.runner.inject.save = async (frame) => {
            const last = frame.type === "saveWrite" && frame.item === 1 && frame.end === true;
            if ((at === "last-write" && last) || (at === "close" && frame.type === "saveClose")) await service.cancel(operationId);
            if (at === "open" && frame.type === "saveOpen") {
              await service.cancel(operationId);
              // The shell sends no `saveOpen` reply after a stop.
              return new Promise(() => {});
            }
            if (frame.type !== "saveClose") return undefined;
            return frame.end === "done" ? { result: "saved", count: 2 } : { result: "removed", count: 2 };
          };
          const r = checked(await service.response(requestId));
          service.runner.inject.save = null;
          const frames = saveFrames(service, before);
          expect({ at, ...outcome(r), close: frames.filter((f) => f.type === "saveClose").map((f) => f.end), writes: frames.some((f) => f.type === "saveWrite") }).toEqual({ at, state: "canceled", code: "CANCELED", result: expected, close: [close], writes: at !== "open" });
        }
      },
      extra(),
    );
  }, TIMEOUT_MS);

  // Tasks.md T108 (spec User Story 3 scenario 5): Cancel during the Git read of item 1. "running": its `cat-file` runs with the stdout drain paused,
  // so the 150 KiB output fills the pipe and the process cannot end. "start": its `cat-file` waits at the start barrier, so `run` throws for the aborted signal.
  caseTest("T108", "Cancel during the Git read of a later item starts no later read, sends one saveClose cancel, and gives canceled with the shell's removed count and no spool", SHELL, async () => {
    const t = tools("cancel-read");
    const { repo, c1 } = repoOf("cancel-read");
    const revisions = fixtureDir(`f013-save-cancel-read-revisions-${crypto.randomUUID()}`);
    await withTools(
      "cancel-read",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c1);
        const isRead = (path: string) => (c: { arguments: readonly string[] }) => c.arguments.includes("cat-file") && c.arguments.includes(`--path=${path}`);
        const reads = (path: string) => service.runner.calls.filter(isRead(path)).length;
        for (const at of ["start", "running"] as const) {
          const before = service.runner.frames.length;
          const seen = reads("big.txt");
          const release = at === "start" ? service.runner.holdStart(isRead("big.txt")) : service.runner.pauseStdout(isRead("big.txt"));
          service.runner.inject.save = (frame) => (frame.type === "saveClose" ? { result: "removed", count: 1 } : undefined);
          try {
            const requestId = service.send("saveFiles", { repositoryId: v.repositoryId, changesId: l.changesId, fileIds: idsOf(l, ["a.txt", "big.txt", "c.txt"]), ...folder() });
            const operationId = await service.operationId(requestId);
            await until("the big.txt read", () => reads("big.txt") > seen);
            await service.cancel(operationId);
            release();
            const r = checked(await service.response(requestId));
            const frames = saveFrames(service, before);
            expect({
              at,
              ...outcome(r),
              items: [...new Set(frames.filter((f) => f.type === "saveWrite").map((f) => f.item))],
              close: frames.filter((f) => f.type === "saveClose").map((f) => f.end),
              laterReads: reads("c.txt"),
              left: filesBelow(revisions),
            }).toEqual({ at, state: "canceled", code: "CANCELED", result: { removed: 1 }, items: [0], close: ["cancel"], laterReads: 0, left: [] });
          } finally {
            release();
            service.runner.inject.save = null;
          }
        }
      },
      { revisionsFolder: revisions },
    );
  }, TIMEOUT_MS);

  // Contract Δ7: a local write failure after `ready` ends through `saveClose cancel` with WORKBENCH_UNAVAILABLE {error, removed}, never GIT_FAILED.
  caseTest(TASK, "a revisions folder below a regular file (ENOTDIR) after ready gives WORKBENCH_UNAVAILABLE {error: other-error, removed} through saveClose cancel", SHELL, async () => {
    const t = tools("local-write");
    const { repo, c1 } = repoOf("local-write");
    const blocker = join(fixtureDir("f013-save-local-write-blocker"), "file");
    writeFileSync(blocker, "");
    await withTools(
      "local-write",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c1);
        service.runner.inject.save = (frame) => (frame.type === "saveClose" ? { result: "removed", count: 0 } : undefined);
        const before = service.runner.frames.length;
        const r = await save(service, v, l, ["a.txt", "b.txt"], folder());
        expect({ ...outcome(r), frames: saveFrames(service, before).map((f) => [f.type, f.end]) }).toEqual({
          state: "failed",
          code: "WORKBENCH_UNAVAILABLE",
          result: { error: "other-error", removed: 0 },
          frames: [["saveOpen", undefined], ["saveClose", "cancel"]],
        });
      },
      { revisionsFolder: join(blocker, "revisions") },
    );
  }, TIMEOUT_MS);

  // Contract Δ7: each local fs fault after `ready` ends through one `saveClose cancel` with WORKBENCH_UNAVAILABLE {error, removed}. No spool stays.
  caseTest(TASK, "each injected spool fault (open, write, close, read open, read, early end) gives {error, removed} through one saveClose cancel, with no saveWrite and no spool left", SHELL, async () => {
    const t = tools("faults");
    const { repo, c1 } = repoOf("faults");
    const revisions = fixtureDir(`f013-save-faults-revisions-${crypto.randomUUID()}`);
    await withTools(
      "faults",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c1);
        service.runner.inject.save = (frame) => (frame.type === "saveClose" ? { result: "removed", count: 1 } : undefined);
        for (const fault of Object.keys(FAULT_ERRORS) as LocalFault[]) {
          const before = service.runner.frames.length;
          const restore = injectFault(revisions, fault);
          let r;
          try {
            r = await save(service, v, l, ["a.txt", "b.txt"], folder());
          } finally {
            restore();
          }
          expect({ fault, ...outcome(r), frames: saveFrames(service, before).map((f) => [f.type, f.end]), left: filesBelow(revisions) }).toEqual({
            fault,
            state: "failed",
            code: "WORKBENCH_UNAVAILABLE",
            result: { error: FAULT_ERRORS[fault], removed: 1 },
            frames: [["saveOpen", undefined], ["saveClose", "cancel"]],
            left: [],
          });
        }
        service.runner.inject.save = null;
      },
      { revisionsFolder: revisions },
    );
  }, TIMEOUT_MS);

  caseTest(TASK, "submodule, link, and deleted rows refuse before any frame", SHELL, async () => {
    const t = tools("rows");
    const repo = init("f013-save-rows", [["core.symlinks", "false"]]);
    const c0 = commit(repo, { "gone.txt": "gone\n", "keep.txt": "keep\n" }, "c0");
    const blob = g(repo, ["hash-object", "-w", "--no-filters", "--stdin"], "keep.txt").toString("utf8").trim();
    g(repo, ["update-index", "--add", "--cacheinfo", `160000,${c0},s`]);
    g(repo, ["update-index", "--add", "--cacheinfo", `120000,${blob},l`]);
    g(repo, ["update-index", "--force-remove", "gone.txt"]);
    g(repo, ["commit", "-q", "--no-verify", "-m", "c1"]);
    const c1 = text(repo, ["rev-parse", "HEAD"]).trim();
    await withTools(
      "rows",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c1);
        const before = service.runner.frames.length;
        for (const [path, reason] of [
          ["s", "submodule"],
          ["l", "link"],
          ["gone.txt", "deleted"],
        ]) {
          expect({ path, ...outcome(await save(service, v, l, [path!], target())) }).toEqual({ path, state: "rejected", code: "WORKBENCH_UNAVAILABLE", result: { reason } });
        }
        expect(saveFrames(service, before)).toEqual([]);
      },
      extra(),
    );
  }, TIMEOUT_MS);
});

// Research R8: the errno table of the local writes. libuv `uv_translate_sys_error` gives EPERM for ERROR_ACCESS_DENIED and EBUSY for ERROR_SHARING_VIOLATION.
test("writeError maps each errno of the table exactly, and any other or missing errno to other-error", () => {
  const writeError = (fileTools as { writeError?: (error: unknown) => string }).writeError;
  if (writeError === undefined) throw new Error("file-tools.ts exports no writeError");
  const of = (code: unknown) => writeError(Object.assign(new Error("x"), { code }));
  expect(["EACCES", "EPERM", "EBUSY", "EIO", "ENOSPC", "EROFS", "ENOTDIR", "EEXIST", "constructor", undefined].map(of)).toEqual([
    "access-denied",
    "access-denied",
    "sharing-violation",
    "io-error",
    "disk-full",
    "read-only-volume",
    "other-error",
    "other-error",
    "other-error",
    "other-error",
  ]);
  expect([writeError(undefined), writeError(null), writeError("EACCES")]).toEqual(["other-error", "other-error", "other-error"]);
});
