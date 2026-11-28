// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T018 (SC-001): `openDifftool` with the repository-local stub tool. Plan.md D3: the sides of each variant, the refusals, the equality check,
// one process per file in one Job, the progress counter `open`, Cancel, the 4-hour ceiling, and the result rule for several files (contract Δ7).

import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DIFFTOOL_TAIL_BYTES, DIFFTOOL_TAIL_LINES, SUBMODULE_UPDATE_CEILING_MS, UNEXPECTED_DIAGNOSTIC_BYTES_PER_OPERATION, WINDOWS_COMMAND_LINE_UNITS } from "../../src/contracts/limits";
import { difftoolTail } from "../../src/git-service/file-tools";
import { printOrigin } from "../origin";
import {
  blobSha,
  commitViewTool,
  g,
  historyTool,
  idOfPath,
  init,
  listingOf,
  openCounts,
  outcome,
  repoWithStubs,
  stubCalls,
  temp,
  TIMEOUT_MS,
  toolCalls,
  tools,
  trusted,
  until,
  viewOf,
  withTools,
  workSha,
  type HistoryVariant,
  type Side,
  type Tools,
} from "./file-tools-harness";
import { useFixtureRoot } from "./fixture-root";
import { commit, text } from "./history-revert-harness";
import { entryOf, readOk } from "./hunk-harness";
import { caseTest, type Capability } from "./service-harness";

printOrigin("../../src/git-service/file-tools.ts", import.meta.dir);
printOrigin("../../src/git-service/session.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T018";
const SHELL: Capability[] = ["shell-double"];
const PREFIX = ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs"];
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const OLD_TEXT = Array.from({ length: 30 }, (_, i) => `rename line ${i + 1}\n`).join("");
const NEW_TEXT = OLD_TEXT.replace("rename line 30\n", "rename line 30 changed\n");
const BIN_1 = Uint8Array.from({ length: 300 }, (_, i) => i % 256);
const BIN_2 = Uint8Array.from({ length: 300 }, (_, i) => (i * 7) % 256);
const refused = (reason: string, state = "rejected") => ({ state, code: "WORKBENCH_UNAVAILABLE", result: { reason } });

// c1 (root) and c2: a modified, an added, a deleted, a renamed, and a binary file.
function history(name: string, t: Tools): { repo: string; c1: string; c2: string } {
  const repo = repoWithStubs(name, t);
  const c1 = commit(repo, { "a.txt": "alpha\n", "del.txt": "delete me\n", "old.txt": OLD_TEXT, "bin.dat": BIN_1 }, "c1");
  const c2 = commit(repo, { "a.txt": "alpha changed\n", "added.txt": "added\n", "del.txt": null, "old.txt": null, "new.txt": NEW_TEXT, "bin.dat": BIN_2 }, "c2");
  return { repo, c1, c2 };
}

const merged = (variant: string, side: Side | undefined) => console.log(`OBSERVATION ${TASK}: merged.${variant} name=${side?.name} sha256=${side?.sha256}`);
const sortSides = (calls: Side[][]) => calls.map((c) => JSON.stringify(c)).sort();

describe("openDifftool sides (plan.md D3, SC-001)", () => {
  caseTest(TASK, "Parent → this commit: each row gets its sides, every child runs in one operation with --tool, --no-prompt, a closed stdin, and the ceiling limits", SHELL, async () => {
    const t = tools("parent-commit");
    const { repo, c1, c2 } = history("parent-commit", t);
    await withTools("parent-commit", t, async (service) => {
      const v = await viewOf(service, repo);
      await trusted(service, v.repositoryId);
      const l = await listingOf(service, v, c2);
      const paths = ["a.txt", "added.txt", "del.txt", "new.txt", "bin.dat"];
      const response = await historyTool(service, v, l, paths, "parent-commit");
      expect(outcome(response)).toEqual({ state: "succeeded", code: undefined, result: { exits: [0, 0, 0, 0, 0] } });
      const calls = toolCalls(service, response.operationId);
      // One process per file, all in the one operation Job.
      expect(calls.map((c) => [...c.arguments]).sort()).toEqual(
        [
          [...PREFIX, "difftool", "--tool=stub", "--no-prompt", "-M", "-l1000", c1, c2, "--", "a.txt"],
          [...PREFIX, "difftool", "--tool=stub", "--no-prompt", "-M", "-l1000", c1, c2, "--", "added.txt"],
          [...PREFIX, "difftool", "--tool=stub", "--no-prompt", "-M", "-l1000", c1, c2, "--", "del.txt"],
          [...PREFIX, "difftool", "--tool=stub", "--no-prompt", "-M", "-l1000", c1, c2, "--", "new.txt", "old.txt"],
          [...PREFIX, "difftool", "--tool=stub", "--no-prompt", "-M", "-l1000", c1, c2, "--", "bin.dat"],
        ].sort(),
      );
      for (const c of calls) expect({ policy: c.environmentPolicy, input: c.input, limits: c.limits, refused: c.refused }).toEqual({ policy: "difftool", input: undefined, limits: { ceilingMs: SUBMODULE_UPDATE_CEILING_MS }, refused: undefined });
      const sides = stubCalls(t);
      const rename = sides.find((s) => s[1]?.sha256 === blobSha(repo, c2, "new.txt"));
      merged("parent-commit", rename?.[2]);
      expect(sortSides(sides.filter((s) => s !== rename))).toEqual(
        sortSides([
          [temp(repo, c1, "a.txt"), temp(repo, c2, "a.txt"), { name: "a.txt", sha256: workSha(repo, "a.txt") }],
          [{ name: "/dev/null", sha256: "null" }, temp(repo, c2, "added.txt"), { name: "added.txt", sha256: workSha(repo, "added.txt") }],
          [temp(repo, c1, "del.txt"), { name: "/dev/null", sha256: "null" }, { name: "del.txt", sha256: "absent" }],
          [temp(repo, c1, "bin.dat"), temp(repo, c2, "bin.dat"), { name: "bin.dat", sha256: workSha(repo, "bin.dat") }],
        ]),
      );
      expect(rename?.slice(0, 2)).toEqual([temp(repo, c1, "old.txt"), temp(repo, c2, "new.txt")]);
      // Contract Δ2: `open` rises as each child starts and falls as each child exits.
      const counts = openCounts(service, response.operationId);
      expect({ first: counts[0], peak: Math.max(...counts), last: counts.at(-1), steps: counts.every((n, i) => i === 0 || Math.abs(n - counts[i - 1]!) === 1) }).toEqual({ first: 1, peak: 5, last: 0, steps: true });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "a root commit compares with the empty tree, and a merge row compares with the parent of the listing", SHELL, async () => {
    const t = tools("root-merge");
    const { repo, c1, c2 } = history("root-merge", t);
    g(repo, ["checkout", "-q", "-b", "side", c1]);
    const side = commit(repo, { "a.txt": "side\n" }, "side");
    g(repo, ["checkout", "-q", "main"]);
    const merge = text(repo, ["commit-tree", `${c2}^{tree}`, "-p", c2, "-p", side, "-m", "merge"]).trim();
    g(repo, ["update-ref", "refs/heads/main", merge]);
    await withTools("root-merge", t, async (service) => {
      const v = await viewOf(service, repo);
      await trusted(service, v.repositoryId);
      const root = await historyTool(service, v, await listingOf(service, v, c1), ["a.txt"], "parent-commit");
      expect(outcome(root)).toEqual({ state: "succeeded", code: undefined, result: { exits: [0] } });
      expect(toolCalls(service, root.operationId).map((c) => c.arguments)).toEqual([[...PREFIX, "difftool", "--tool=stub", "--no-prompt", "-M", "-l1000", EMPTY_TREE, c1, "--", "a.txt"]]);
      expect(stubCalls(t)).toEqual([[{ name: "/dev/null", sha256: "null" }, temp(repo, c1, "a.txt"), { name: "a.txt", sha256: workSha(repo, "a.txt") }]]);
      // FR-010: parent 2 of the merge.
      const second = await historyTool(service, v, await listingOf(service, v, merge, 1), ["a.txt"], "parent-commit");
      expect(outcome(second)).toEqual({ state: "succeeded", code: undefined, result: { exits: [0] } });
      expect(stubCalls(t)).toEqual([[temp(repo, side, "a.txt"), temp(repo, merge, "a.txt"), { name: "a.txt", sha256: workSha(repo, "a.txt") }]]);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "the working variants: the equality check, the working file as REMOTE, the rename pairing, and a tool save in the working file", SHELL, async () => {
    const t = tools("working");
    const { repo, c1, c2 } = history("working", t);
    writeFileSync(join(repo, "a.txt"), "alpha working\n");
    await withTools("working", t, async (service) => {
      const v = await viewOf(service, repo);
      await trusted(service, v.repositoryId);
      let l = await listingOf(service, v, c2);
      const work = await historyTool(service, v, l, ["a.txt"], "commit-working");
      expect(outcome(work)).toEqual({ state: "succeeded", code: undefined, result: { exits: [0] } });
      const all = service.runner.calls.filter((c) => c.operationId === work.operationId).map((c) => c.arguments);
      expect(all).toContainEqual([...PREFIX, "diff", "--quiet", "--no-ext-diff", "--no-textconv", "-M", "-l1000", c2, "--", "a.txt"]);
      expect(all).toContainEqual([...PREFIX, "difftool", "--tool=stub", "--no-prompt", "-M", "-l1000", c2, "--", "a.txt"]);
      expect(stubCalls(t)).toEqual([[temp(repo, c2, "a.txt"), { name: "a.txt", sha256: workSha(repo, "a.txt") }, { name: "a.txt", sha256: workSha(repo, "a.txt") }]]);
      // Parent → working file on the renamed row passes both paths (probe P4).
      const pair = await historyTool(service, v, l, ["new.txt"], "parent-working");
      expect(outcome(pair)).toEqual({ state: "succeeded", code: undefined, result: { exits: [0] } });
      expect(toolCalls(service, pair.operationId).map((c) => c.arguments)).toEqual([[...PREFIX, "difftool", "--tool=stub", "--no-prompt", "-M", "-l1000", c1, "--", "new.txt", "old.txt"]]);
      const [sides] = stubCalls(t);
      expect(sides!.slice(0, 2)).toEqual([temp(repo, c1, "old.txt"), { name: "new.txt", sha256: workSha(repo, "new.txt") }]);
      merged("parent-working", sides![2]);
      // This commit → working file on the renamed row passes the new path only.
      const renamedWork = await historyTool(service, v, l, ["new.txt"], "commit-working");
      expect(outcome(renamedWork)).toEqual(refused("no-difference", "failed"));
      expect({ tools: toolCalls(service, renamedWork.operationId).length, log: stubCalls(t) }).toEqual({ tools: 0, log: [] });
      // FR-013: any other exit of the equality check gives GIT_FAILED with the tail.
      service.runner.inject.exit = (call) => (call.arguments.includes("--quiet") ? 128 : undefined);
      service.runner.inject.stderr = (call) => (call.arguments.includes("--quiet") ? new TextEncoder().encode("fatal: equality probe\n") : undefined);
      const broken = await historyTool(service, v, l, ["a.txt"], "commit-working");
      service.runner.inject.exit = undefined;
      service.runner.inject.stderr = undefined;
      expect(outcome(broken)).toEqual({ state: "failed", code: "GIT_FAILED", result: { outputTail: "fatal: equality probe\n" } });
      expect(toolCalls(service, broken.operationId).length).toBe(0);
      // FR-015: a tool save lands in the working file.
      g(repo, ["config", "diff.tool", "save"]);
      l = await listingOf(service, v, c2);
      const saved = await historyTool(service, v, l, ["a.txt"], "commit-working");
      expect(outcome(saved)).toEqual({ state: "succeeded", code: undefined, result: { exits: [0] } });
      expect(toolCalls(service, saved.operationId).map((c) => c.arguments)).toEqual([[...PREFIX, "difftool", "--tool=save", "--no-prompt", "-M", "-l1000", c2, "--", "a.txt"]]);
      expect(text(repo, ["show", ":a.txt"])).toBe("alpha changed\n");
      expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("saved by the stub\n");
      stubCalls(t);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "the Commit view: an unstaged row compares the index with the working file, and a staged rename compares HEAD with the index", SHELL, async () => {
    const t = tools("commit-view");
    const repo = repoWithStubs("commit-view", t);
    commit(repo, { "a.txt": "alpha\n", "n.txt": OLD_TEXT }, "c1");
    writeFileSync(join(repo, "a.txt"), "alpha working\n");
    g(repo, ["mv", "n.txt", "m.txt"]);
    await withTools("commit-view", t, async (service) => {
      const { repositoryId } = await service.register(repo);
      await trusted(service, repositoryId);
      const read = await readOk(service, repositoryId);
      const unstaged = await commitViewTool(service, repositoryId, read.snapshotId, [entryOf(read, "a.txt", "unstaged").entryId], "unstaged");
      expect(outcome(unstaged)).toEqual({ state: "succeeded", code: undefined, result: { exits: [0] } });
      expect(toolCalls(service, unstaged.operationId).map((c) => c.arguments)).toEqual([[...PREFIX, "difftool", "--tool=stub", "--no-prompt", "--", "a.txt"]]);
      expect(stubCalls(t)).toEqual([[temp(repo, ":0", "a.txt"), { name: "a.txt", sha256: workSha(repo, "a.txt") }, { name: "a.txt", sha256: workSha(repo, "a.txt") }]]);
      const staged = await commitViewTool(service, repositoryId, read.snapshotId, [entryOf(read, "m.txt", "staged").entryId], "staged");
      expect(outcome(staged)).toEqual({ state: "succeeded", code: undefined, result: { exits: [0] } });
      expect(toolCalls(service, staged.operationId).map((c) => c.arguments)).toEqual([[...PREFIX, "difftool", "--tool=stub", "--no-prompt", "--cached", "-M", "-l1000", "--", "m.txt", "n.txt"]]);
      const [sides] = stubCalls(t);
      // Git passes the working file in place of a temp copy of the index blob when the two are equal (diff.c `reuse_worktree_file`), so only the bytes count.
      console.log(`OBSERVATION ${TASK}: remote.staged name=${sides?.[1]?.name}`);
      expect([sides![0], sides![1]?.sha256]).toEqual([temp(repo, "HEAD", "n.txt"), temp(repo, ":0", "m.txt").sha256]);
      merged("staged", sides![2]);
    });
  }, TIMEOUT_MS);
});

describe("openDifftool refusals (FR-012, FR-014)", () => {
  caseTest(TASK, "History rows: a submodule, a link, and a type change refuse in all three variants; an added row refuses Parent → working file; a deleted row refuses This commit → working file", SHELL, async () => {
    const t = tools("history-refusals");
    const repo = repoWithStubs("history-refusals", t, [["core.symlinks", "false"]]);
    const c1 = commit(repo, { "t.txt": "plain\n", "keep.txt": "keep\n", "gone.txt": "gone\n" }, "c1");
    const linkBlob = (target: string) => g(repo, ["hash-object", "-w", "--no-filters", "--stdin"], target).toString("utf8").trim();
    g(repo, ["update-index", "--add", "--cacheinfo", `120000,${linkBlob("keep.txt")},l`]);
    g(repo, ["update-index", "--add", "--cacheinfo", `160000,${c1},s`]);
    g(repo, ["commit", "-q", "--no-verify", "-m", "c2"]);
    const c2 = text(repo, ["rev-parse", "HEAD"]).trim();
    g(repo, ["update-index", "--cacheinfo", `120000,${linkBlob("gone.txt")},l`]);
    g(repo, ["update-index", "--cacheinfo", `160000,${c2},s`]);
    g(repo, ["update-index", "--cacheinfo", `120000,${linkBlob("keep.txt")},t.txt`]);
    g(repo, ["update-index", "--add", "--cacheinfo", `100644,${g(repo, ["hash-object", "-w", "--stdin"], "new\n").toString("utf8").trim()},new.txt`]);
    g(repo, ["update-index", "--remove", "--force-remove", "gone.txt"]);
    g(repo, ["commit", "-q", "--no-verify", "-m", "c3"]);
    const c3 = text(repo, ["rev-parse", "HEAD"]).trim();
    g(repo, ["checkout", "-q", "-f", "HEAD"]);
    await withTools("history-refusals", t, async (service) => {
      const v = await viewOf(service, repo);
      await trusted(service, v.repositoryId);
      const l = await listingOf(service, v, c3);
      for (const variant of ["parent-commit", "parent-working", "commit-working"] as HistoryVariant[]) {
        for (const [path, reason] of [
          ["s", "submodule"],
          ["l", "link"],
          ["t.txt", "type-changed"],
        ]) {
          const r = await historyTool(service, v, l, [path!], variant);
          expect({ variant, path, ...outcome(r), tools: toolCalls(service, r.operationId).length }).toEqual({ variant, path, ...refused(reason!), tools: 0 });
        }
      }
      expect(outcome(await historyTool(service, v, l, ["new.txt"], "parent-working"))).toEqual(refused("added"));
      expect(outcome(await historyTool(service, v, l, ["gone.txt"], "commit-working"))).toEqual(refused("deleted"));
      // An added row and a deleted row stay available in Parent → this commit (FR-011).
      expect(outcome(await historyTool(service, v, l, ["new.txt", "gone.txt"], "parent-commit"))).toEqual({ state: "succeeded", code: undefined, result: { exits: [0, 0] } });
      expect(stubCalls(t).length).toBe(2);
      // A shallow root lists no file, so no variant can name a row of it (plan.md D3 `shallow`; feature 005 plan.md D3 step 3).
      const shallow = join(repo, "..", "shallow");
      g(repo, ["clone", "-q", "--depth", "1", `file://${repo.replaceAll("\\", "/")}`, shallow]);
      const sv = await viewOf(service, shallow);
      const sl = await listingOf(service, sv, c3);
      expect({ base: sl.base, files: sl.files }).toEqual({ base: { kind: "shallow" }, files: [] });
      expect(c2).not.toBe(c3);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "Commit-view rows: untracked, conflicted, staged submodule, link, and type-change rows refuse, and so does an unstaged link row", SHELL, async () => {
    const t = tools("commit-view-refusals");
    const repo = repoWithStubs("commit-view-refusals", t, [["core.symlinks", "false"]]);
    const base = commit(repo, { "c.txt": "base\n", "t.txt": "plain\n", "u.txt": "link target\n" }, "c1");
    const blob = (content: string) => g(repo, ["hash-object", "-w", "--no-filters", "--stdin"], content).toString("utf8").trim();
    g(repo, ["update-index", "--add", "--cacheinfo", `120000,${blob("t.txt")},l`]);
    g(repo, ["update-index", "--add", "--cacheinfo", `120000,${blob("u.txt")},ul`]);
    g(repo, ["commit", "-q", "--no-verify", "-m", "c2"]);
    g(repo, ["checkout", "-q", "-f", "HEAD"]);
    g(repo, ["checkout", "-q", "-b", "other", base]);
    commit(repo, { "c.txt": "other\n" }, "other");
    g(repo, ["checkout", "-q", "main"]);
    commit(repo, { "c.txt": "main\n" }, "main");
    g(repo, ["merge", "-q", "--no-edit", "other"], undefined, [1]);
    // Staged rows: a gitlink, a link target change, and a type change. An unstaged row: the link file text.
    g(repo, ["update-index", "--add", "--cacheinfo", `160000,${base},s`]);
    g(repo, ["update-index", "--cacheinfo", `120000,${blob("c.txt")},l`]);
    g(repo, ["update-index", "--cacheinfo", `120000,${blob("u.txt")},t.txt`]);
    writeFileSync(join(repo, "ul"), "other target");
    writeFileSync(join(repo, "untracked.txt"), "untracked\n");
    await withTools("commit-view-refusals", t, async (service) => {
      const { repositoryId } = await service.register(repo);
      await trusted(service, repositoryId);
      const read = await readOk(service, repositoryId);
      const ask = async (path: string, category: "staged" | "unstaged" | "untracked" | "conflicted", list: "staged" | "unstaged") => {
        const r = await commitViewTool(service, repositoryId, read.snapshotId, [entryOf(read, path, category).entryId], list);
        return { path, list, ...outcome(r), tools: toolCalls(service, r.operationId).length };
      };
      expect(await ask("untracked.txt", "untracked", "unstaged")).toEqual({ path: "untracked.txt", list: "unstaged", ...refused("untracked"), tools: 0 });
      expect(await ask("c.txt", "conflicted", "unstaged")).toEqual({ path: "c.txt", list: "unstaged", ...refused("conflicted"), tools: 0 });
      expect(await ask("c.txt", "conflicted", "staged")).toEqual({ path: "c.txt", list: "staged", ...refused("conflicted"), tools: 0 });
      expect(await ask("s", "staged", "staged")).toEqual({ path: "s", list: "staged", ...refused("submodule"), tools: 0 });
      expect(await ask("l", "staged", "staged")).toEqual({ path: "l", list: "staged", ...refused("link"), tools: 0 });
      expect(await ask("t.txt", "staged", "staged")).toEqual({ path: "t.txt", list: "staged", ...refused("type-changed"), tools: 0 });
      expect(await ask("ul", "unstaged", "unstaged")).toEqual({ path: "ul", list: "unstaged", ...refused("link"), tools: 0 });
      expect(stubCalls(t)).toEqual([]);
    });
  }, TIMEOUT_MS);

  // With `core.symlinks=true`, a plain working file over a link entry gives `.T` (porcelain v2 mW 100644), so no link privilege is needed.
  caseTest(TASK, "Commit-view rows: an unstaged type-change row refuses", SHELL, async () => {
    const t = tools("commit-view-type");
    const repo = repoWithStubs("commit-view-type", t, [["core.symlinks", "true"]]);
    commit(repo, { "keep.txt": "keep\n" }, "c1");
    g(repo, ["update-index", "--add", "--cacheinfo", `120000,${g(repo, ["hash-object", "-w", "--no-filters", "--stdin"], "keep.txt").toString("utf8").trim()},l`]);
    g(repo, ["commit", "-q", "--no-verify", "-m", "c2"]);
    writeFileSync(join(repo, "l"), "plain file\n");
    await withTools("commit-view-type", t, async (service) => {
      const { repositoryId } = await service.register(repo);
      await trusted(service, repositoryId);
      const read = await readOk(service, repositoryId);
      const r = await commitViewTool(service, repositoryId, read.snapshotId, [entryOf(read, "l", "unstaged").entryId], "unstaged");
      expect({ ...outcome(r), tools: toolCalls(service, r.operationId).length }).toEqual({ ...refused("type-changed"), tools: 0 });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "Commit-view rows: an unstaged submodule row refuses", SHELL, async () => {
    const t = tools("commit-view-submodule");
    const repo = repoWithStubs("commit-view-submodule", t);
    const sub = join(repo, "sub");
    g(repo, ["init", "-q", "-b", "main", sub]);
    commit(sub, { "s.txt": "s1\n" }, "s1");
    commit(repo, { "top.txt": "top\n" }, "c1");
    commit(sub, { "s.txt": "s2\n" }, "s2");
    await withTools("commit-view-submodule", t, async (service) => {
      const { repositoryId } = await service.register(repo);
      await trusted(service, repositoryId);
      const read = await readOk(service, repositoryId);
      const r = await commitViewTool(service, repositoryId, read.snapshotId, [entryOf(read, "sub", "unstaged").entryId], "unstaged");
      expect({ ...outcome(r), tools: toolCalls(service, r.operationId).length }).toEqual({ ...refused("submodule"), tools: 0 });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "11 file IDs give INVALID_REQUEST at the schema (contract Δ8)", SHELL, async () => {
    const t = tools("eleven");
    const { repo, c2 } = history("eleven", t);
    await withTools("eleven", t, async (service) => {
      const v = await viewOf(service, repo);
      const l = await listingOf(service, v, c2);
      const r = await service.request("openDifftool", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileIds: Array.from({ length: 11 }, (_, i) => i) }, variant: "parent-commit" });
      expect(outcome(r)).toEqual({ state: "rejected", code: "INVALID_REQUEST", result: undefined });
    });
  }, TIMEOUT_MS);
});

describe("openDifftool ends (plan.md D3 and contract Δ7)", () => {
  test("difftoolTail keeps the last lines within the line and byte bounds", () => {
    expect(difftoolTail("")).toBe("");
    expect(difftoolTail("one\ntwo\n")).toBe("one\ntwo\n");
    expect(difftoolTail(Array.from({ length: 30 }, (_, i) => `l${i}\n`).join(""))).toBe(Array.from({ length: DIFFTOOL_TAIL_LINES }, (_, i) => `l${i + 10}\n`).join(""));
    const wide = `${"é".repeat(3000)}\n`;
    const kept = difftoolTail(wide);
    expect({ bytes: Buffer.byteLength(kept) <= DIFFTOOL_TAIL_BYTES, suffix: wide.endsWith(kept), whole: kept.isWellFormed() }).toEqual({ bytes: true, suffix: true, whole: true });
  });

  caseTest(TASK, "several files: one child that exits 128 gives GIT_FAILED with its tail; two failing children give the tail of the first in file order", SHELL, async () => {
    const t = tools("mixed");
    const { repo, c2 } = history("mixed", t);
    await withTools("mixed", t, async (service) => {
      const v = await viewOf(service, repo);
      await trusted(service, v.repositoryId);
      const l = await listingOf(service, v, c2);
      const failing = new Map<string, string>();
      service.runner.inject.exit = (call) => (call.arguments.includes("difftool") && failing.has(call.arguments.at(-1)!) ? 128 : undefined);
      service.runner.inject.stderr = (call) => (call.arguments.includes("difftool") && failing.has(call.arguments.at(-1)!) ? new TextEncoder().encode(failing.get(call.arguments.at(-1)!)) : undefined);
      failing.set("bin.dat", "fatal: second child\n");
      const one = await historyTool(service, v, l, ["a.txt", "bin.dat"], "parent-commit");
      expect(outcome(one)).toEqual({ state: "failed", code: "GIT_FAILED", result: { outputTail: "fatal: second child\n" } });
      failing.set("a.txt", "fatal: first child\n");
      const two = await historyTool(service, v, l, ["a.txt", "bin.dat"], "parent-commit");
      expect(outcome(two)).toEqual({ state: "failed", code: "GIT_FAILED", result: { outputTail: "fatal: first child\n" } });
      // Contract Δ5: the tail keeps the last lines within DIFFTOOL_TAIL_LINES lines and DIFFTOOL_TAIL_BYTES bytes.
      const long = Array.from({ length: 25 }, (_, i) => `fatal: line ${String(i + 1).padStart(2, "0")} ${"x".repeat(280)}\n`).join("");
      failing.set("a.txt", long);
      failing.delete("bin.dat");
      const bounded = await historyTool(service, v, l, ["a.txt", "bin.dat"], "parent-commit");
      const tail = (bounded.result as { outputTail: string }).outputTail;
      expect({ state: bounded.state, code: bounded.code, lines: tail.split("\n").length - 1, small: Buffer.byteLength(tail) <= DIFFTOOL_TAIL_BYTES, suffix: long.endsWith(tail), last: tail.endsWith(`line 25 ${"x".repeat(280)}\n`) }).toEqual({
        state: "failed",
        code: "GIT_FAILED",
        lines: 13,
        small: true,
        suffix: true,
        last: true,
      });
      failing.clear();
      const none = await historyTool(service, v, l, ["a.txt", "bin.dat"], "parent-commit");
      expect(outcome(none)).toEqual({ state: "succeeded", code: undefined, result: { exits: [0, 0] } });
      service.runner.inject.exit = undefined;
      service.runner.inject.stderr = undefined;
      stubCalls(t);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "Cancel ends every child and gives CANCELED", SHELL, async () => {
    const t = tools("cancel");
    const { repo, c2 } = history("cancel", t);
    g(repo, ["config", "diff.tool", "sleepy"]);
    await withTools("cancel", t, async (service) => {
      const v = await viewOf(service, repo);
      await trusted(service, v.repositoryId);
      const l = await listingOf(service, v, c2);
      const requestId = service.send("openDifftool", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileIds: [idOfPath(l, "a.txt"), idOfPath(l, "bin.dat")] }, variant: "parent-commit" });
      const operationId = await service.operationId(requestId);
      await until("two running stubs", () => Bun.file(t.log).size > 0 && readFileSync(t.log, "utf8").split("call\t").length === 3);
      expect(openCounts(service, operationId).slice(0, 2)).toEqual([1, 2]);
      await service.cancel(operationId);
      expect(outcome(await service.response(requestId))).toEqual({ state: "canceled", code: "CANCELED", result: undefined });
      const calls = toolCalls(service, operationId);
      expect(calls.map((c) => c.exit?.exitCode)).toEqual([null, null]);
      stubCalls(t);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "the 4-hour ceiling (test override) ends every child and gives DEADLINE", SHELL, async () => {
    const t = tools("ceiling");
    const { repo, c2 } = history("ceiling", t);
    g(repo, ["config", "diff.tool", "sleepy"]);
    await withTools("ceiling", t, async (service) => {
      const v = await viewOf(service, repo);
      await trusted(service, v.repositoryId);
      const l = await listingOf(service, v, c2);
      service.runner.inject.limits.ceilingMs = 2_000;
      const r = await historyTool(service, v, l, ["a.txt", "bin.dat"], "parent-commit");
      service.runner.inject.limits = {};
      expect(outcome(r)).toEqual({ state: "failed", code: "DEADLINE", result: undefined });
      const calls = toolCalls(service, r.operationId);
      expect({ exits: calls.map((c) => c.exit?.exitCode), ceiling: calls.some((c) => c.exit?.deadline === "ceiling") }).toEqual({ exits: [null, null], ceiling: true });
      stubCalls(t);
    });
  }, TIMEOUT_MS);

  // Contract Δ4 "Byte caps": a diff tool never stops for output volume, so its unsaved edits stay. Its output drains into the bounded tail.
  caseTest(TASK, "a tool that writes more stderr than the operation diagnostic budget and exits 0 ends succeeded", SHELL, async () => {
    const t = tools("chatty");
    const { repo, c2 } = history("chatty", t);
    await withTools("chatty", t, async (service) => {
      const v = await viewOf(service, repo);
      await trusted(service, v.repositoryId);
      const l = await listingOf(service, v, c2);
      const noise = new Uint8Array(UNEXPECTED_DIAGNOSTIC_BYTES_PER_OPERATION + 65_536).fill(0x6e);
      service.runner.inject.stderr = (call) => (call.arguments.includes("difftool") ? noise : undefined);
      const r = await historyTool(service, v, l, ["a.txt", "bin.dat"], "parent-commit");
      service.runner.inject.stderr = undefined;
      expect(outcome(r)).toEqual({ state: "succeeded", code: undefined, result: { exits: [0, 0] } });
    });
  }, TIMEOUT_MS);

  // A throw in one child waits for every sibling child (`settleSteps`), so the operation never ends while a tool still runs.
  caseTest(TASK, "a child whose run throws keeps the operation open while a sibling tool runs; Cancel then ends it CANCELED", SHELL, async () => {
    const t = tools("throw");
    const { repo, c2 } = history("throw", t);
    g(repo, ["config", "diff.tool", "sleepy"]);
    await withTools("throw", t, async (service) => {
      const v = await viewOf(service, repo);
      await trusted(service, v.repositoryId);
      const l = await listingOf(service, v, c2);
      service.runner.inject.stdout = (call) => {
        if (call.arguments.includes("difftool") && call.arguments.at(-1) === "bin.dat") throw new Error("injected runner failure");
        return undefined;
      };
      const requestId = service.send("openDifftool", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileIds: [idOfPath(l, "a.txt"), idOfPath(l, "bin.dat")] }, variant: "parent-commit" });
      const operationId = await service.operationId(requestId);
      await until("one running stub", () => Bun.file(t.log).size > 0);
      await service.cancel(operationId);
      const r = await service.response(requestId);
      service.runner.inject.stdout = undefined;
      expect(outcome(r)).toEqual({ state: "canceled", code: "CANCELED", result: undefined });
      stubCalls(t);
    });
  }, TIMEOUT_MS);

  // T025: the contract §6 command-line bound refuses after the trust listing, before any process of the diff tool.
  caseTest(TASK, "a path above the Windows command-line bound fails WORKBENCH_UNAVAILABLE limit, and a path that is no strict UTF-8 refuses path; no tool starts", SHELL, async () => {
    const t = tools("bounds");
    const repo = repoWithStubs("bounds", t);
    const c1 = commit(repo, { "a.txt": "a\n" }, "c1");
    const blob = g(repo, ["hash-object", "-w", "--no-filters", "--stdin"], "x\n").toString("utf8").trim();
    const long = Array.from({ length: Math.ceil(WINDOWS_COMMAND_LINE_UNITS / 251) + 1 }, (_, i) => `${String(i).padStart(3, "0")}${"d".repeat(247)}`).join("/") + "/f.txt";
    const bad = Buffer.concat([Buffer.from("bad-"), Uint8Array.of(0xff), Buffer.from(".txt")]);
    g(repo, ["update-index", "--index-info"], Buffer.concat([Buffer.from(`100644 ${blob}\t${long}\n100644 ${blob}\t`), bad, Buffer.from("\n")]));
    const tree = g(repo, ["write-tree"]).toString("utf8").trim();
    const c2 = g(repo, ["commit-tree", tree, "-p", c1, "-m", "c2"]).toString("utf8").trim();
    g(repo, ["update-ref", "refs/heads/bounds", c2]);
    await withTools("bounds", t, async (service) => {
      const v = await viewOf(service, repo);
      await trusted(service, v.repositoryId);
      const l = await listingOf(service, v, c2);
      const at = (bytes: Uint8Array) => l.files.find((f) => f.pathBytes === Buffer.from(bytes).toString("base64"))!.fileId;
      const send = (fileId: number) => service.request("openDifftool", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileIds: [fileId] }, variant: "parent-commit" });
      const limit = await send(at(Buffer.from(long)));
      const path = await send(at(bad));
      expect({ limit: outcome(limit), path: outcome(path), tools: [...toolCalls(service, limit.operationId), ...toolCalls(service, path.operationId)].length }).toEqual({
        limit: refused("limit", "failed"),
        path: refused("path"),
        tools: 0,
      });
    });
  }, TIMEOUT_MS);
});
