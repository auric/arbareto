// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 026 contract Δ2 `readWorkingFile` and data-model §6. It runs no Git process and makes no binary decision.
// The no-follow file facts decide the path state. A link in any component gives `link` and reads no target.

import { lstat } from "node:fs/promises";
import type { ErrorCode } from "../contracts/errors";
import { BLAME_FILE_BYTES, BLAME_FILE_LINES, SEARCH_LINE_BYTES } from "../contracts/limits";
import { NATIVE } from "../contracts/native-path";
import { repoPathRefusal } from "../contracts/repo-path";
import { countLines } from "./blame-parser";
import { RunnerRefusal, type GitRunner } from "./git-runner";
import { isStop } from "./hunk-publish";
import { sha256 } from "./dictionary-store";
import { contextOf, isMissing, readHandleBounded, strictUtf8 } from "./read-steps";
import type { Workspace } from "./registration";
import { openRegular } from "./snapshot";

export interface WorkingFileRequest {
  pathBytes: Uint8Array;
  line: number;
  expectedLineBytes: Uint8Array;
  shortened: boolean;
}
type Outcome = { result: "succeeded" | "failed"; code?: ErrorCode; value?: unknown } | { result: "canceled" } | { result: "deadline" };
type Target = { operationId: string; signal: AbortSignal; workspace: Workspace; runner: GitRunner };

const LF = 0x0a;
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

// Git path.c `is_ntfs_dotgit` (`core.protectNTFS`): NTFS also opens the Git folder by its short name `git~1`, with trailing spaces and periods, and by a stream name.
const DOT_GIT = /^(?:\.git|git~1)[ .]*(?:[:\\]|$)/i;

/** The path names of a request, or null when the bytes are no valid UTF-8 `RepoPath` (014 data-model §1), or name the Git folder. No search result lies there. */
export function workingNames(pathBytes: Uint8Array): string[] | null {
  let text: string;
  try {
    text = strictUtf8.decode(pathBytes);
  } catch {
    return null;
  }
  if (repoPathRefusal(text) !== null) return null;
  const names = text.split("/");
  return names.some((name) => DOT_GIT.test(name)) ? null : names;
}

// Line `n` (1-based) of `bytes` without its LF. Null: the file has fewer lines.
function lineAt(bytes: Uint8Array, n: number): Uint8Array | null {
  let start = 0;
  for (let i = 1; i < n; i++) {
    const lf = bytes.indexOf(LF, start);
    if (lf === -1) return null;
    start = lf + 1;
  }
  if (start >= bytes.length) return null;
  const lf = bytes.indexOf(LF, start);
  return bytes.subarray(start, lf === -1 ? bytes.length : lf);
}

// Spec FR-021: an exact byte compare. A shortened kept line held the first SEARCH_LINE_BYTES of a longer line.
export function lineState(bytes: Uint8Array, r: Pick<WorkingFileRequest, "line" | "expectedLineBytes" | "shortened">): "same" | "changed" | "beyond" {
  const found = lineAt(bytes, r.line);
  if (found === null) return "beyond";
  const same = r.shortened ? found.length > SEARCH_LINE_BYTES && Buffer.compare(found.subarray(0, SEARCH_LINE_BYTES), r.expectedLineBytes) === 0 : Buffer.compare(found, r.expectedLineBytes) === 0;
  return same ? "same" : "changed";
}

export async function readWorkingFile(t: Target, names: string[], r: WorkingFileRequest): Promise<Outcome> {
  const w = t.workspace;
  const state = (s: string) => ({ result: "succeeded" as const, value: { pathBytes: b64(r.pathBytes), state: s } });
  let facts;
  try {
    facts = await t.runner.fileFacts({ operationId: t.operationId, ...contextOf(w), digest: true, files: [{ root: "worktreeRoot", path: names }], ...(w.wsl === undefined ? {} : { content: true, large: true }) }, t.signal);
  } catch (error) {
    if (error instanceof RunnerRefusal) return { result: "failed", code: error.code };
    throw error;
  }
  if (isStop(facts)) return { result: facts.stop };
  if (facts.length !== 1) return { result: "failed", code: "MALFORMED_GIT_OUTPUT" };
  const fact = facts[0]!;
  if (fact.kind === "link") return state("link");
  if (fact.kind === "absent" || fact.kind === "directory" || fact.kind === "other") return state("missing");
  if (fact.kind === "error") return { result: "failed", code: "REPOSITORY_UNAVAILABLE" };
  if (fact.size > BLAME_FILE_BYTES) return state("tooLarge");
  let bytes: Uint8Array;
  if (w.wsl !== undefined) {
    // Contract Δ2: `large` gives the bytes of a file up to BLAME_FILE_BYTES. No bytes: the file grew above the bound after its size.
    if (fact.bytes === undefined) return { result: "failed", code: "WORKTREE_CHANGING", value: { reason: "size" } };
    bytes = new Uint8Array(Buffer.from(fact.bytes, "base64"));
  } else {
    const path = NATIVE.path.join(w.worktreeRoot, ...names);
    // The `lstat` identity proves that the opened file is the regular file that the facts found, not a link put in its place.
    let opened: Awaited<ReturnType<typeof openRegular>>;
    try {
      const st = await lstat(path, { bigint: true });
      if (!st.isFile()) return { result: "failed", code: "WORKTREE_CHANGING" };
      opened = await openRegular(path, st);
    } catch (error) {
      if (isMissing(error) || (error as NodeJS.ErrnoException).code === "ELOOP") return { result: "failed", code: "WORKTREE_CHANGING" };
      return { result: "failed", code: "REPOSITORY_UNAVAILABLE" };
    }
    if (opened === null || opened === "swapped") return { result: "failed", code: "WORKTREE_CHANGING" };
    // Contract gap: a file system without file IDs cannot prove the identity. The read refuses.
    if (opened === "no-identity") return { result: "failed", code: "UNSUPPORTED_REPOSITORY" };
    try {
      const read = await readHandleBounded(opened.handle, BLAME_FILE_BYTES);
      if (read === "over") return state("tooLarge");
      bytes = read;
    } catch {
      return { result: "failed", code: "REPOSITORY_UNAVAILABLE" };
    } finally {
      await opened.handle.close();
    }
  }
  // The read bytes must equal the no-follow facts. `lstat` and `openRegular` do not check the parent components for links.
  // shortcut: the facts hold a digest only up to TRUST_DIGEST_FILE_BYTES (1 MiB), so a native file from 1 to 4 MiB gets the size check only; add a no-follow read in the shell to close it.
  if (bytes.length !== fact.size) return { result: "failed", code: "WORKTREE_CHANGING", value: { reason: "size" } };
  if (fact.digest !== undefined && sha256(bytes) !== fact.digest) return { result: "failed", code: "WORKTREE_CHANGING", value: { reason: "digest" } };
  const lines = countLines(bytes);
  if (lines > BLAME_FILE_LINES) return state("tooManyLines");
  return { result: "succeeded", value: { pathBytes: b64(r.pathBytes), state: "text", content: b64(bytes), lines, lineState: lineState(bytes, r) } };
}
