// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 026 T031: the service side of the match targets (spec FR-021, FR-022, FR-024, SC-007; plan.md D5).
// Each target of a commit match must give the line that Git gives: the stored blob line, the `git blame` line commit, and a `git diff-tree` hunk.
// The working-file target has its cases in `working-file.test.ts` (T021).

import { describe, expect } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { b64, envelope, git, makeRepo, search, SHELL, text, viewOf, withService, type Found } from "./file-search-harness";
import { caseTest } from "./service-harness";

printOrigin("../../src/git-service/file-search.ts", import.meta.dir);
printOrigin("../../src/git-service/commit-tree.ts", import.meta.dir);
printOrigin("../../src/git-service/blame.ts", import.meta.dir);

useFixtureRoot();

const TASK = "T031";
const TIMEOUT_MS = 300_000;
const OFF = { ignoreWhitespace: false, detectMoves: false, detectCopies: false, ignoreList: false };
const lines = (n: number, at: number, line: string) => Array.from({ length: n }, (_, i) => (i + 1 === at ? line : `line ${i + 1}`)).join("\n") + "\n";
const lineOf = (contentB64: string, line: number) => {
  const bytes = Buffer.from(contentB64, "base64");
  return b64(bytes.subarray(...lineRange(bytes, line)));
};
/** The byte range of 1-based `line` without its LF. */
function lineRange(bytes: Buffer, line: number): [number, number] {
  let start = 0;
  for (let n = 1; n < line; n++) start = bytes.indexOf(0x0a, start) + 1;
  const end = bytes.indexOf(0x0a, start);
  return [start, end < 0 ? bytes.length : end];
}

describe("026 commit match targets against Git (SC-007)", () => {
  caseTest(
    TASK,
    "the File tree line, the blame line, and the Show diff hunk of a commit match equal Git's records",
    SHELL,
    () =>
      withService("search-targets", async (service) => {
        const { repo } = makeRepo("search-targets", { "a.txt": lines(20, 12, "line 12"), "keep.txt": lines(3, 2, "keep needle") });
        writeFileSync(join(repo, "a.txt"), lines(20, 12, "the needle line"));
        git(repo, ["commit", "-q", "-am", "change a"]);
        const oid = text(repo, ["rev-parse", "HEAD"]);
        const v = await viewOf(service, repo);
        const found = (await search(service, v, oid, "needle")).result as Found;
        const [a, keep] = ["a.txt", "keep.txt"].map((p) => found.groups.find((g) => g.pathBytes === b64(p))!);
        expect([a!.matches[0]!.line, keep!.matches[0]!.line]).toEqual([12, 2]);

        // FR-021: the File tree reveal and the content line.
        const tree = await service.request<{ treeId: string; revealed: { folderId: string; record: number } }>("readTree", { viewId: v.viewId, oid, reveal: "a.txt" }, envelope(v));
        const at = { treeId: tree.result!.treeId, folderId: tree.result!.revealed.folderId, record: tree.result!.revealed.record };
        const file = await service.request<{ content: string; lines: number }>("readTreeFile", at, envelope(v));
        expect(lineOf(file.result!.content, 12)).toBe(a!.matches[0]!.lineBytes);
        expect(lineOf(b64(git(repo, ["cat-file", "blob", `${oid}:a.txt`])), 12)).toBe(a!.matches[0]!.lineBytes);

        // FR-022: Blame of the tree entry, at the match line, names the commit that `git blame` names for that line.
        const blame = await service.request<{ content: string; groups: { commit: number; finalStart: number; count: number }[]; commits: { oid: string }[] }>("readBlame", { source: at, options: OFF }, envelope(v));
        const group = blame.result!.groups.find((g) => g.finalStart <= 12 && 12 < g.finalStart + g.count)!;
        const porcelain = text(repo, ["blame", "--porcelain", "-L", "12,12", oid, "--", "a.txt"]);
        expect(blame.result!.commits[group.commit]!.oid).toBe(porcelain.slice(0, 40));
        expect(lineOf(blame.result!.content, 12)).toBe(a!.matches[0]!.lineBytes);

        // FR-024: the listing holds the changed file only, and one hunk header range `+start,count` holds the new-side line.
        const changes = await service.request<{ changesId: string; files: { fileId: number; pathBytes: string }[] }>("readCommitChanges", { viewId: v.viewId, oid, parent: 0 }, envelope(v));
        const changed = text(repo, ["diff-tree", "--no-commit-id", "-r", "--name-only", oid]).split("\n");
        expect(changes.result!.files.map((f) => Buffer.from(f.pathBytes, "base64").toString())).toEqual(changed);
        expect(changes.result!.files.some((f) => f.pathBytes === keep!.pathBytes)).toBe(false);
        const entry = changes.result!.files.find((f) => f.pathBytes === a!.pathBytes)!;
        const patch = await service.request<{ patch: string }>("readCommitFile", { changesId: changes.result!.changesId, fileId: entry.fileId }, envelope(v));
        const ranges = [...Buffer.from(patch.result!.patch, "base64").toString().matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)].map((h) => [Number(h[1]), h[2] === undefined ? 1 : Number(h[2])]);
        expect(ranges.some(([start, count]) => start! <= 12 && 12 < start! + count!)).toBe(true);
      }),
    TIMEOUT_MS,
  );
});
