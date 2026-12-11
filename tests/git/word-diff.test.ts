// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 016 T016 (SC-003, spec FR-015): word rows of the Commit view and History reads against Git's porcelain word diff.

import { describe, expect } from "bun:test";
import { writeFileSync } from "node:fs";
import { ReadCommitFileResult, ReadComparisonResult } from "../../src/contracts/envelope";
import type { DiffView } from "../../src/contracts/diff-view";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { approve, gitPathOf, withService } from "./hunk-harness";
import { commit, g, idOf, init, listingOf, put, readOk, stage, TIMEOUT_MS, viewOf } from "./history-revert-harness";
import { caseTest, type Service } from "./service-harness";

for (const module of ["word-diff-parser", "diff-view", "comparison", "commit-changes"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T016";
const WORDS: DiffView = { whitespace: "all", context: 3, words: true };
const PATCH = ["-p", "--no-textconv", "--no-ext-diff", "--no-relative", "--src-prefix=a/", "--dst-prefix=b/", "--ignore-submodules=dirty"];
type Segment = { kind: "same" | "removed" | "added"; text: string };
type Hunk = { oldStart: number; oldCount: number; newStart: number; newCount: number; rows: Segment[][] };

async function wordsOf(service: Service, repositoryId: string, path: string, view: DiffView = WORDS, category = "unstaged") {
  const read = await readOk(service, repositoryId);
  const entry = read.entries.find((e) => e.path === path && e.category === category)!;
  const response = await service.request<{ patch: string; words?: Hunk[]; whitespaceOnly?: true }>("readComparison", { snapshotId: read.snapshotId, entryId: entry.entryId, view }, { repositoryId, repositoryGeneration: read.generation, selectionId: crypto.randomUUID() });
  expect({ path, state: response.state, fits: ReadComparisonResult.safeParse(response.result).success }).toEqual({ path, state: "succeeded", fits: true });
  return response.result!;
}

// Without whitespace, the old side of the rows is the old text of the hunk, and the new side the new text.
const squeeze = (s: string) => s.replace(/\s+/g, "");
function sides(h: Hunk) {
  const of = (keep: Segment["kind"]) => squeeze(h.rows.flatMap((r) => r.filter((s) => s.kind === "same" || s.kind === keep).map((s) => s.text)).join(""));
  return { old: of("removed"), new: of("added") };
}
const range = (text: string, start: number, count: number) => squeeze(text.split("\n").slice(start - 1, start - 1 + count).join("\n"));

describe("word rows (SC-003)", () => {
  caseTest(
    TASK,
    "changed words, joined lines, split lines, CRLF, and Unicode give Git's porcelain bytes and rows that rebuild both sides",
    [],
    () =>
      withService({ name: "t016-words" }, async (service) => {
        const repo = init("t016-words");
        const before: Record<string, string> = {
          "w.txt": "one two three\nfour five\nremoved line\n",
          "split.txt": "alpha beta gamma delta\n",
          "crlf.txt": "alpha beta\r\ngamma\r\n",
          "uni.txt": "Привіт світ\nzz\n",
        };
        const after: Record<string, string> = {
          "w.txt": "one TWO three\nfour five six\nadded line\n",
          "split.txt": "alpha beta\ngamma DELTA\n",
          "crlf.txt": "alpha BETA\r\ngamma\r\n",
          "uni.txt": "Привіт дім\nzz\n",
        };
        commit(repo, before);
        put(repo, after);
        const { repositoryId } = await service.register(repo);
        await approve(service, repositoryId);
        for (const path of Object.keys(before)) {
          const r = await wordsOf(service, repositoryId, path);
          const want = g(repo, ["--no-optional-locks", "--literal-pathspecs", "diff-files", ...PATCH, "--word-diff=porcelain", "--word-diff-regex=[^[:space:]]+", "--", path]);
          expect({ path, patch: Buffer.from(r.patch, "base64").toString("latin1") }).toEqual({ path, patch: want.toString("latin1") });
          for (const h of r.words!) expect({ path, ...sides(h) }).toEqual({ path, old: range(before[path]!, h.oldStart, h.oldCount), new: range(after[path]!, h.newStart, h.newCount) });
        }
        const w = await wordsOf(service, repositoryId, "w.txt");
        expect(w.words!.map((h) => h.rows)).toEqual([
          [
            [{ kind: "same", text: "one " }, { kind: "removed", text: "two" }, { kind: "added", text: "TWO" }, { kind: "same", text: " three" }],
            [{ kind: "same", text: "four five " }, { kind: "removed", text: "removed" }, { kind: "added", text: "six" }],
            [{ kind: "added", text: "added" }, { kind: "same", text: " line" }],
          ],
        ]);
        const crlf = await wordsOf(service, repositoryId, "crlf.txt");
        expect(crlf.words![0]!.rows[0]).toEqual([{ kind: "same", text: "alpha " }, { kind: "removed", text: "beta" }, { kind: "added", text: "BETA" }, { kind: "same", text: "\r" }]);
        const uni = await wordsOf(service, repositoryId, "uni.txt");
        expect(uni.words![0]!.rows[0]).toEqual([{ kind: "same", text: "Привіт " }, { kind: "removed", text: "світ" }, { kind: "added", text: "дім" }]);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "an attribute wordRegex gives the default segments (research.md P5); word diff combines with a whitespace mode; History reads give the words form",
    [],
    () =>
      withService({ name: "t016-attribute" }, async (service) => {
        const repo = init("t016-attribute");
        const p = commit(repo, { "x.txt": "twX here\n", "s.txt": "a b c\n" });
        writeFileSync(gitPathOf(repo, "info/attributes"), "x.txt diff=chars\n");
        g(repo, ["config", "diff.chars.wordRegex", "."]);
        put(repo, { "x.txt": "twY here\n", "s.txt": "a  b C\n" });
        const { repositoryId } = await service.register(repo);
        await approve(service, repositoryId);
        const x = await wordsOf(service, repositoryId, "x.txt");
        expect(x.words!.map((h) => h.rows)).toEqual([[[{ kind: "removed", text: "twX" }, { kind: "added", text: "twY" }, { kind: "same", text: " here" }]]]);
        const s = await wordsOf(service, repositoryId, "s.txt", { whitespace: "change", context: 3, words: true });
        const want = g(repo, ["--no-optional-locks", "--literal-pathspecs", "diff-files", ...PATCH, "-b", "--word-diff=porcelain", "--word-diff-regex=[^[:space:]]+", "--", "s.txt"]);
        expect(Buffer.from(s.patch, "base64").toString("latin1")).toBe(want.toString("latin1"));
        const c = commit(repo, { "x.txt": "twY here\n", "s.txt": "a  b C\n" });
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c);
        const file = await service.request<{ words?: Hunk[]; patch: string }>("readCommitFile", { changesId: l.changesId, fileId: idOf(l, "x.txt"), view: WORDS }, { repositoryId: v.repositoryId, repositoryGeneration: v.generation });
        expect({ state: file.state, fits: ReadCommitFileResult.safeParse(file.result).success }).toEqual({ state: "succeeded", fits: true });
        expect(file.result!.words!.map((h) => h.rows)).toEqual([[[{ kind: "removed", text: "twX" }, { kind: "added", text: "twY" }, { kind: "same", text: " here" }]]]);
        expect(p).not.toBe(c);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "a last line without LF, changed or as context, gives rows from diff-files, diff-index --cached, and diff-tree",
    [],
    () =>
      withService({ name: "t016-no-lf" }, async (service) => {
        const repo = init("t016-no-lf");
        const text = (word: string, last: string) => ({ "ch.txt": `a b\nc d\nlast ${last}`, "ctx.txt": `a ${word}\nc d\nlast` });
        commit(repo, text("b", "x"));
        const c = commit(repo, text("B", "y"));
        put(repo, text("C", "z"));
        stage(repo, "ch.txt", "ctx.txt");
        put(repo, text("D", "w"));
        const { repositoryId } = await service.register(repo);
        await approve(service, repositoryId);
        const lastRows = (hunks: Hunk[]) => hunks.map((h) => ({ count: h.rows.length, last: h.rows.at(-1) }));
        const want = (from: string, to: string): Record<"ch.txt" | "ctx.txt", { count: number; last: Segment[] | undefined }[]> => ({
          "ch.txt": [{ count: 3, last: [{ kind: "same", text: "last " }, { kind: "removed", text: from }, { kind: "added", text: to }] }],
          "ctx.txt": [{ count: 3, last: [{ kind: "same", text: "last" }] }],
        });
        for (const [category, from, to] of [["staged", "y", "z"], ["unstaged", "z", "w"]] as const) {
          const got = { "ch.txt": lastRows((await wordsOf(service, repositoryId, "ch.txt", WORDS, category)).words!), "ctx.txt": lastRows((await wordsOf(service, repositoryId, "ctx.txt", WORDS, category)).words!) };
          expect({ category, got }).toEqual({ category, got: want(from, to) });
        }
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c);
        const got: Record<string, unknown> = {};
        for (const path of ["ch.txt", "ctx.txt"]) {
          const file = await service.request<{ words?: Hunk[] }>("readCommitFile", { changesId: l.changesId, fileId: idOf(l, path), view: WORDS }, { repositoryId: v.repositoryId, repositoryGeneration: v.generation });
          expect({ path, state: file.state, fits: ReadCommitFileResult.safeParse(file.result).success }).toEqual({ path, state: "succeeded", fits: true });
          got[path] = lastRows(file.result!.words!);
        }
        expect(got).toEqual(want("x", "y"));
      }),
    TIMEOUT_MS,
  );
});
