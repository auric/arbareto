// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T021: feature 026 contract Δ2 `readWorkingFile` (data-model §6; spec FR-021). It runs no Git process.

import { describe, expect } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ReadWorkingFileResult } from "../../src/contracts/envelope";
import { BLAME_FILE_BYTES, BLAME_FILE_LINES, SEARCH_LINE_BYTES } from "../../src/contracts/limits";
import type { GitRunner } from "../../src/git-service/git-runner";
import type { Workspace } from "../../src/git-service/registration";
import { readWorkingFile } from "../../src/git-service/working-file";
import { printOrigin } from "../origin";
import { fixturePath, useFixtureRoot } from "./fixture-root";
import { b64, envelope, makeRepo, registered, SHELL, withService, type Viewed } from "./file-search-harness";
import { caseTest, type Service } from "./service-harness";

printOrigin("../../src/git-service/working-file.ts", import.meta.dir);
printOrigin("../../src/git-service/session.ts", import.meta.dir);

useFixtureRoot();

const TASK = "T021";
const TIMEOUT_MS = 300_000;
type WorkingFile = { pathBytes: string; state: string; content?: string; lines?: number; lineState?: string };

async function read(service: Service, v: Viewed, path: string | Uint8Array, line: number, expected: string | Uint8Array, shortened = false) {
  const r = await service.request<WorkingFile>("readWorkingFile", { pathBytes: b64(path), line, expectedLineBytes: b64(expected), shortened }, envelope(v));
  if (r.state === "succeeded") expect(ReadWorkingFileResult.safeParse(r.result).success).toBe(true);
  return r;
}
const state = async (...args: Parameters<typeof read>) => {
  const r = await read(...args);
  return r.result?.lineState ?? r.result?.state ?? r.code;
};

describe("line states and bounds", () => {
  caseTest(TASK, "same, changed, beyond, a shortened line, CRLF, a missing file, and the byte and line bounds; no Git process runs", SHELL, () =>
    withService("t021-states", async (service) => {
      const long = `${"L".repeat(2000)}`;
      const { repo } = makeRepo("t021-states", {
        "a.txt": "one\r\nfind me\nlast",
        "long.txt": `${long}\n`,
        "big.txt": new Uint8Array(BLAME_FILE_BYTES + 1).fill(0x61),
        "many.txt": "\n".repeat(BLAME_FILE_LINES + 1),
        "zero.txt": Buffer.from([0x61, 0x00, 0x62, 0x0a]),
      }, false);
      const v = await registered(service, repo);
      const before = service.runner.calls.length;
      const same = await read(service, v, "a.txt", 2, "find me");
      expect(same.result).toEqual({ pathBytes: b64("a.txt"), state: "text", content: b64("one\r\nfind me\nlast"), lines: 3, lineState: "same" });
      expect(await state(service, v, "a.txt", 1, "one\r")).toBe("same");
      expect(await state(service, v, "a.txt", 1, "one")).toBe("changed");
      expect(await state(service, v, "a.txt", 3, "last")).toBe("same");
      expect(await state(service, v, "a.txt", 2, "find you")).toBe("changed");
      expect(await state(service, v, "a.txt", 4, "x")).toBe("beyond");
      expect(await state(service, v, "zero.txt", 1, Buffer.from([0x61, 0x00, 0x62]))).toBe("same");
      // FR-021: a shortened kept line compares its first 1,024 bytes only, and the line must still be longer.
      const kept = long.slice(0, SEARCH_LINE_BYTES);
      expect(await state(service, v, "long.txt", 1, kept, true)).toBe("same");
      writeFileSync(join(repo, "long.txt"), `${kept}${"M".repeat(500)}\n`);
      expect(await state(service, v, "long.txt", 1, kept, true)).toBe("same");
      writeFileSync(join(repo, "long.txt"), `${kept}\n`);
      expect(await state(service, v, "long.txt", 1, kept, true)).toBe("changed");
      writeFileSync(join(repo, "long.txt"), `x${long.slice(1)}\n`);
      expect(await state(service, v, "long.txt", 1, kept, true)).toBe("changed");
      expect(await state(service, v, "big.txt", 1, "a")).toBe("tooLarge");
      expect(await state(service, v, "many.txt", 1, "")).toBe("tooManyLines");
      expect(await state(service, v, "gone.txt", 1, "a")).toBe("missing");
      expect(service.runner.calls.slice(before).filter((c) => (c as { arguments?: readonly string[] }).arguments !== undefined)).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a path outside the work tree, a non-UTF-8 path, and a stale generation refuse at acceptance", SHELL, () =>
    withService("t021-refuse", async (service) => {
      const { repo } = makeRepo("t021-refuse", { "a.txt": "a\n", ".gitignore": "a\n", ".github/w.yml": "a\n", "git~10.txt": "a\n" }, false);
      const v = await registered(service, repo);
      for (const path of ["../a.txt", "/a.txt", "a/../a.txt", "a//b", ".", ".git/config", "sub/.GIT/config", "git~1/config", "sub/GIT~1/config", ".git./config", ".git /config", ".git::$INDEX_ALLOCATION/x", "a\0b", Uint8Array.from([0x61, 0xff])]) expect({ path: String(path), code: (await read(service, v, path, 1, "a")).code }).toEqual({ path: String(path), code: "INVALID_REQUEST" });
      // These names only start like `.git`.
      for (const path of [".gitignore", ".github/w.yml", "git~10.txt"]) expect({ path, result: (await read(service, v, path, 1, "a")).result }).toMatchObject({ path, result: { state: "text", lineState: "same" } });
      const stale = await service.request("readWorkingFile", { pathBytes: b64("a.txt"), line: 1, expectedLineBytes: b64("a"), shortened: false }, { ...envelope(v), repositoryGeneration: v.repositoryGeneration + 1 });
      expect(stale.code).toBe("REPOSITORY_CHANGED");
    }),
    TIMEOUT_MS,
  );
});

describe("bytes against the file facts (contract Δ2)", () => {
  // The session gets a copy of the runner, so a stub runner calls `readWorkingFile` directly. The stub facts stand for a file that changed after the facts.
  caseTest(TASK, "read bytes that differ from the facts in size or digest refuse with WORKTREE_CHANGING and a typed reason", SHELL, async () => {
    const { repo } = makeRepo("t021-facts", { "a.txt": "find me\n" }, false);
    const bytes = Buffer.from("find me\n");
    const sha = (b: Uint8Array) => new Bun.CryptoHasher("sha256").update(b).digest("hex");
    const run = (fact: object) =>
      readWorkingFile(
        { operationId: "op-t021-facts", signal: new AbortController().signal, workspace: { worktreeRoot: repo, gitInstallationId: "g", repositoryId: "r" } as unknown as Workspace, runner: { fileFacts: async () => [fact] } as unknown as GitRunner },
        ["a.txt"],
        { pathBytes: bytes.subarray(0, 0), line: 1, expectedLineBytes: Buffer.from("find me"), shortened: false },
      );
    const file = { kind: "file", lastWrite: "0" };
    const outcomes = await Promise.all([run({ ...file, size: bytes.length, digest: sha(Buffer.from("find us\n")) }), run({ ...file, size: bytes.length + 1 }), run({ ...file, size: bytes.length, digest: sha(bytes) })]);
    expect(outcomes.map((o) => ({ result: o.result, code: "code" in o ? o.code : undefined, value: "value" in o ? o.value : undefined }))).toEqual([
      { result: "failed", code: "WORKTREE_CHANGING", value: { reason: "digest" } },
      { result: "failed", code: "WORKTREE_CHANGING", value: { reason: "size" } },
      { result: "succeeded", code: undefined, value: { pathBytes: "", state: "text", content: bytes.toString("base64"), lines: 1, lineState: "same" } },
    ]);
    // A WSL read takes the bytes of the same walk, up to the 4 MiB bound. A file that grew above the bound after its size gives no bytes.
    const big = Buffer.alloc(BLAME_FILE_BYTES, "a\n");
    const requests: unknown[] = [];
    const wsl = (fact: object, line = "a") =>
      readWorkingFile(
        { operationId: "op-t021-wsl", signal: new AbortController().signal, workspace: { worktreeRoot: "x", gitInstallationId: "g", repositoryId: "r", wsl: {} } as unknown as Workspace, runner: { fileFacts: async (r: object) => (requests.push(r), [fact]) } as unknown as GitRunner },
        ["a.txt"],
        { pathBytes: bytes.subarray(0, 0), line: 1, expectedLineBytes: Buffer.from(line), shortened: false },
      );
    const short = Buffer.alloc(2 * 1_048_576, `${"b".repeat(1023)}\n`);
    expect(await wsl({ ...file, size: short.length, digest: sha(short), bytes: short.toString("base64") }, "b".repeat(1023))).toMatchObject({ result: "succeeded", value: { state: "text", lines: 2048, lineState: "same" } });
    expect(await wsl({ ...file, size: big.length, digest: sha(big), bytes: big.toString("base64") })).toMatchObject({ result: "succeeded", value: { state: "tooManyLines" } });
    expect(await wsl({ ...file, size: 5, bound: "file-bytes" })).toEqual({ result: "failed", code: "WORKTREE_CHANGING", value: { reason: "size" } });
    expect(await wsl({ ...file, size: BLAME_FILE_BYTES + 1, bound: "file-bytes" })).toMatchObject({ value: { state: "tooLarge" } });
    expect(requests[0]).toMatchObject({ digest: true, content: true, large: true, files: [{ root: "worktreeRoot", path: ["a.txt"] }] });
    for (const o of outcomes.slice(0, 2)) expect(ReadWorkingFileResult.safeParse((o as { value: unknown }).value).success).toBe(true);
  }, TIMEOUT_MS);
});

describe("links (contract Δ2)", () => {
  caseTest(TASK, "a path through a junction gives link and reads no target", ["shell-double", "ntfs-junction"], () =>
    withService("t021-junction", async (service) => {
      const { repo } = makeRepo("t021-junction", { "a.txt": "a\n" }, false);
      const outside = fixturePath("t021-junction/outside");
      mkdirSync(outside, { recursive: true });
      writeFileSync(join(outside, "secret.txt"), "secret\n");
      symlinkSync(outside, join(repo, "j"), "junction");
      const v = await registered(service, repo);
      const r = await read(service, v, "j/secret.txt", 1, "secret");
      expect(r.result).toEqual({ pathBytes: b64("j/secret.txt"), state: "link" });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a symbolic link file gives link and reads no target", ["shell-double", "symlink"], () =>
    withService("t021-symlink", async (service) => {
      const { repo } = makeRepo("t021-symlink", { "a.txt": "a\n" }, false);
      writeFileSync(fixturePath("t021-symlink/target.txt"), "secret\n");
      symlinkSync(fixturePath("t021-symlink/target.txt"), join(repo, "l.txt"), "file");
      const v = await registered(service, repo);
      expect((await read(service, v, "l.txt", 1, "secret")).result).toEqual({ pathBytes: b64("l.txt"), state: "link" });
    }),
    TIMEOUT_MS,
  );
});
