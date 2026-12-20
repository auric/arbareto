// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T041: `reviewWorkbench` and `runWorkbench` with actions `stash-apply` and `stash-pop` (SC-002, spec US3, FR-014 to FR-019, FR-032, FR-035, FR-036, FR-037, plan.md D6, D8, D11, data-model §6 to §9).
// The oracle is Git's own `stash apply` with the step argv on a copy, then `stash drop refs/stash@{n}` for Pop. Each oracle check runs before the service call.

import { describe, expect } from "bun:test";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { registerWorkbenchAction } from "../../src/git-service/workbench-review";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { git, gitPathOf, gitText, readOk, until, withService } from "./hunk-harness";
import { caseTest, once, siblingDeadline, type Capability, type RegistrationResult } from "./service-harness";
import { approved, blob, committed, copyOf, dropArgs, expectMissing, NON_ZERO, outcome, partialClones, push, refusal, removedItem, review, reviewed, run, stashed, stashOids, stateOf, steps, storeEntry, SUCCEEDED, unavailable, WITH_EFFECTS } from "./stash-harness";

for (const module of ["stash", "workbench-review", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T041";
const T083 = "T083";
const T095 = "T095";
const T098 = "T098";
const T096 = "T096";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 300_000;
const DIFFERING = { state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS" };
const GIT_FAILED = { state: "failed", code: "GIT_FAILED" };
const APPLY = (stash: string, restoreIndex = true) => ({ action: "stash-apply", stash, restoreIndex });
const POP = (stash: string, restoreIndex = true) => ({ action: "stash-pop", stash, restoreIndex });
// Plan.md D6 step argv. git(1) `-c` sets a value for this command only.
const applyArgs = (oid: string, index: boolean) => ["--no-lazy-fetch", "--no-replace-objects", "-c", "submodule.recurse=false", "stash", "apply", "--quiet", ...(index ? ["--index"] : []), oid];
const oracleApply = (c: string, oid: string, index: boolean, allowExit = [0]) => git(c, applyArgs(oid, index), { allowExit });
const listed = (paths: string[]) => ({ count: paths.length, paths });
const NONE = listed([]);
const inTheWay = (paths: string[]) => ({ state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths, more: 0 } });
const MISSING = { state: "failed", code: "UNKNOWN_TARGET", result: { reason: "missing-object" } };
const unmerged = (repo: string) => gitText(repo, ["ls-files", "-z", "--unmerged"]).split("\0").filter((x) => x !== "").length;

interface ApplyRun {
  action: string;
  stash: { oid: string; state: string };
  changed: { count: number; paths: string[] };
  conflicted: { count: number; paths: string[] };
  retryWithoutIndex: boolean;
  removed?: { oid: string; command: string | null }[];
  outputTail?: string;
}

const write = (repo: string, path: string, text: string) => {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
};

let builds = 0;
// One commit H with `a.txt`, `b.txt`, and `t.txt`.
function base(name: string): string {
  const repo = join(fixtureDir(`${name}-${++builds}`), "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  for (const path of ["a.txt", "b.txt", "t.txt"]) write(repo, path, `${path[0]}\n`);
  git(repo, ["add", "--", "a.txt", "b.txt", "t.txt"]);
  git(repo, ["commit", "-q", "--no-verify", "-m", "H"]);
  return repo;
}

// A copy with a fresh index stat cache, so Git reads the same facts as in the original.
const copy = (repo: string) => {
  const c = copyOf(repo);
  git(c, ["update-index", "-q", "--refresh"], { allowExit: [0, 1] });
  return c;
};

// `nested: false` leaves out the files below a nested `.git` folder: Git keeps its own submodule bookkeeping there.
function state(repo: string, nested = true) {
  const s = stateOf(repo);
  return nested ? s : { ...s, files: Object.fromEntries(Object.entries(s.files).filter(([path]) => !path.includes("/.git/"))) };
}

const runApply = (service: Parameters<typeof run>[0], r: RegistrationResult, token: string) => run<ApplyRun>(service, r, token);

// A superproject whose HEAD records `sub` at s1, with the checkout at s1 and `submodule.recurse=true`.
// The one entry records the gitlink s2 in I and in W, plus a change of `f.txt` (research.md R4c).
function superWithGitlinkEntry(name: string): { repo: string; s1: string; s2: string; w: string } {
  const root = fixtureDir(`${name}-${++builds}`);
  const src = join(root, "subsrc");
  mkdirSync(src, { recursive: true });
  git(src, ["init", "-q", "-b", "main"]);
  write(src, "s.txt", "1\n");
  git(src, ["add", "--", "s.txt"]);
  git(src, ["commit", "-q", "--no-verify", "-m", "s1"]);
  const s1 = gitText(src, ["rev-parse", "HEAD"]).trim();
  write(src, "s.txt", "2\n");
  git(src, ["commit", "-q", "--no-verify", "-am", "s2"]);
  const s2 = gitText(src, ["rev-parse", "HEAD"]).trim();
  const repo = join(root, "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  write(repo, ".gitmodules", `[submodule "sub"]\n\tpath = sub\n\turl = ${src.replaceAll("\\", "/")}\n`);
  write(repo, "f.txt", "f\n");
  git(repo, ["add", "--", ".gitmodules", "f.txt"]);
  git(repo, ["update-index", "--add", "--cacheinfo", `160000,${s1},sub`]);
  git(repo, ["commit", "-q", "--no-verify", "-m", "c1"]);
  git(root, ["clone", "-q", "--no-checkout", "--", src, join(repo, "sub")]);
  git(join(repo, "sub"), ["checkout", "-q", "--detach", s1]);
  git(repo, ["submodule", "init"]);
  git(join(repo, "sub"), ["checkout", "-q", "--detach", s2]);
  git(repo, ["add", "--", "sub"]);
  write(repo, "f.txt", "f local\n");
  git(repo, ["stash", "push", "--quiet", "-m", "entry"]);
  const w = stashOids(repo)[0]!;
  git(join(repo, "sub"), ["checkout", "-q", "--detach", s1]);
  git(repo, ["config", "submodule.recurse", "true"]);
  return { repo, s1, s2, w };
}
const subHead = (repo: string) => gitText(join(repo, "sub"), ["rev-parse", "HEAD"]).trim();

describe("stash apply and pop (T041)", () => {
  caseTest(TASK, "SC-002 and US3.1, US3.2: a clean Apply with Restore staged changes and a clean Pop without it equal Git's own steps on a copy; the plan names the entry; Pop removes the entry with its remedy", SHELL, async () => {
    for (const [action, index] of [["stash-apply", true], ["stash-pop", false]] as const) {
      const repo = base(`t041-clean-${action}`);
      write(repo, "a.txt", "a staged\n");
      git(repo, ["add", "--", "a.txt"]);
      write(repo, "b.txt", "b local\n");
      write(repo, "u.txt", "u\n");
      git(repo, ["stash", "push", "--quiet", "--include-untracked", "-m", "entry"]);
      const [w] = stashOids(repo) as [string];
      const c = copy(repo);
      oracleApply(c, w, index);
      if (action === "stash-pop") git(c, ["--no-replace-objects", "stash", "drop", "--quiet", "refs/stash@{0}"]);
      await withService({ name: `t041-clean-${action}` }, async (service) => {
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, { action, stash: w, restoreIndex: index });
        expect({ action, plan: rv.plan }).toEqual({ action, plan: { selector: "stash@{0}", message: "On main: entry", localChanges: false } });
        const from = service.runner.calls.length;
        const response = await runApply(service, r, rv.workbenchToken);
        const pop = action === "stash-pop";
        // Git restores the staged state of `a.txt` only with `--index`. The status lists changed records first, then untracked files.
        expect({ action, ...outcome(response), result: response.result }).toEqual({
          action,
          ...SUCCEEDED,
          result: { action, stash: { oid: w, state: pop ? "dropped" : "kept" }, changed: listed(["a.txt", "b.txt", "u.txt"]), conflicted: NONE, retryWithoutIndex: false, ...(pop ? { removed: [removedItem(r, w)] } : {}) },
        });
        expect({ action, steps: steps(service, from) }).toEqual({ action, steps: pop ? [applyArgs(w, false), dropArgs(0)] : [applyArgs(w, true)] });
      });
      expect({ action, state: state(repo) }).toEqual({ action, state: state(c) });
    }
  }, TIMEOUT_MS);

  // Plan.md D15 control mutation 3 (let Pop drop after an apply with unmerged entries) turns the Pop case red. T083 adds the Apply case.
  caseTest(TASK, "US3.3 and FR-017: an Apply or a Pop with conflicts gives failed-with-effects, keeps the entry as kept-conflicts, runs no drop, and names the conflicted file, as Git's own apply on a copy", SHELL, () =>
    withService({ name: "t041-conflict" }, async (service) => {
      for (const action of ["stash-apply", "stash-pop"] as const) {
        const repo = base(`t041-conflict-${action}`);
        write(repo, "a.txt", "stash\n");
        git(repo, ["stash", "push", "--quiet", "-m", "entry"]);
        const [w] = stashOids(repo) as [string];
        write(repo, "a.txt", "head\n");
        git(repo, ["commit", "-q", "--no-verify", "-am", "H2"]);
        const c = copy(repo);
        oracleApply(c, w, false, NON_ZERO);
        expect({ action, unmerged: unmerged(c) }).toEqual({ action, unmerged: 3 });
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, { action, stash: w, restoreIndex: false });
        const from = service.runner.calls.length;
        const response = await runApply(service, r, rv.workbenchToken);
        expect({ action, ...outcome(response), result: response.result }).toEqual({
          action,
          ...WITH_EFFECTS,
          result: { action, stash: { oid: w, state: "kept-conflicts" }, changed: listed(["a.txt"]), conflicted: listed(["a.txt"]), retryWithoutIndex: false, ...(action === "stash-pop" ? { removed: [] } : {}), outputTail: expect.any(String) },
        });
        expect({ action, steps: steps(service, from) }).toEqual({ action, steps: [applyArgs(w, false)] });
        expect({ action, state: state(repo) }).toEqual({ action, state: state(c) });
        expect({ action, list: stashOids(repo) }).toEqual({ action, list: [w] });
      }
    }),
    TIMEOUT_MS,
  );

  // Git exits non-zero whenever its merge leaves unmerged entries, so the double answers the index read after the apply. The form of control mutation 3 without the unmerged condition turns this case red.
  caseTest(TASK, "FR-017: after an apply with exit 0, a fresh index read with unmerged entries stops the Pop removal; no drop step starts and the entry stays", SHELL, () =>
    withService({ name: "t041-gate" }, async (service) => {
      const repo = stashed("t041-gate", ["entry"]);
      const [w] = stashOids(repo) as [string];
      const blob = gitText(repo, ["rev-parse", "HEAD:f.txt"]).trim();
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, POP(w));
      let applied = false;
      let answered = false;
      service.runner.inject.stdout = (call) => {
        const args = call.arguments.join(" ");
        if (args.includes("stash apply")) applied = true;
        if (!applied || answered || !args.endsWith("ls-files --stage -z")) return undefined;
        answered = true;
        return Buffer.from(`100644 ${blob} 1\tf.txt\x00100644 ${blob} 2\tf.txt\x00`);
      };
      const from = service.runner.calls.length;
      await runApply(service, r, rv.workbenchToken);
      service.runner.inject.stdout = undefined;
      expect({ answered, steps: steps(service, from) }).toEqual({ answered: true, steps: [applyArgs(w, true)] });
      expect(stashOids(repo)).toEqual([w]);
    }),
    TIMEOUT_MS,
  );

  // Plan.md D15 control mutation 4 (skip the parent-3 path check) turns this case red.
  caseTest(TASK, "FR-014 and research.md R10: an untracked file, an ignored file, a folder, and a file at a leading folder in the way of parent 3 refuse Apply and Pop with UNTRACKED_IN_WAY; Git's own apply on a copy fails after it changes a tracked file; no step starts and every byte stays", SHELL, async () => {
    const cases: [string, (repo: string) => void, string[]][] = [
      ["untracked file", (repo) => write(repo, "u.txt", "local\n"), ["u.txt"]],
      [
        "ignored file",
        (repo) => {
          writeFileSync(gitPathOf(repo, "info/exclude"), "a/b.txt\n");
          write(repo, "a/b.txt", "local\n");
        },
        ["a/b.txt"],
      ],
      ["folder", (repo) => write(repo, "a/b.txt/x.txt", "local\n"), ["a/b.txt"]],
      ["file at a leading folder", (repo) => write(repo, "a", "local\n"), ["a"]],
    ];
    for (const [name, prepare, paths] of cases) {
      const repo = base(`t041-way-${paths[0]!.replaceAll("/", "-")}`);
      write(repo, "t.txt", "t local\n");
      write(repo, "a/b.txt", "b\n");
      write(repo, "u.txt", "u\n");
      git(repo, ["stash", "push", "--quiet", "--include-untracked", "-m", "entry"]);
      const [w] = stashOids(repo) as [string];
      prepare(repo);
      const before = state(repo);
      // Research.md R10: Git merges the tracked change first and then refuses the untracked file.
      const c = copy(repo);
      oracleApply(c, w, true, NON_ZERO);
      expect({ name, t: state(c).files["t.txt"] !== before.files["t.txt"] }).toEqual({ name, t: true });
      await withService({ name: `t041-way-${builds}` }, async (service) => {
        const r = await approved(service, repo);
        const from = service.runner.calls.length;
        for (const payload of [APPLY(w), POP(w)]) expect({ name, action: payload.action, ...refusal(await review(service, r, payload)) }).toEqual({ name, action: payload.action, ...inTheWay(paths) });
        expect({ name, steps: steps(service, from) }).toEqual({ name, steps: [] });
      });
      expect({ name, state: state(repo) }).toEqual({ name, state: before });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-019: a failed apply --index changes nothing; Apply and Pop give no-effects with retryWithoutIndex and keep the entry, as Git's own apply on a copy", SHELL, () =>
    withService({ name: "t041-index" }, async (service) => {
      const repo = base("t041-index");
      write(repo, "a.txt", "a1\n");
      git(repo, ["add", "--", "a.txt"]);
      git(repo, ["stash", "push", "--quiet", "-m", "entry"]);
      const [w] = stashOids(repo) as [string];
      write(repo, "a.txt", "x\n");
      git(repo, ["commit", "-q", "--no-verify", "-am", "H2"]);
      const before = state(repo);
      const c = copy(repo);
      oracleApply(c, w, true, NON_ZERO);
      expect(state(c)).toEqual(before);
      const r = await approved(service, repo);
      for (const action of ["stash-apply", "stash-pop"] as const) {
        const rv = await reviewed(service, r, { action, stash: w, restoreIndex: true });
        const from = service.runner.calls.length;
        const response = await runApply(service, r, rv.workbenchToken);
        expect({ action, ...outcome(response), result: response.result }).toEqual({
          action,
          ...GIT_FAILED,
          result: { action, stash: { oid: w, state: "kept-failed-apply" }, changed: NONE, conflicted: NONE, retryWithoutIndex: true, ...(action === "stash-pop" ? { removed: [] } : {}), outputTail: expect.any(String) },
        });
        expect({ action, steps: steps(service, from) }).toEqual({ action, steps: [applyArgs(w, true)] });
        expect({ action, state: state(repo) }).toEqual({ action, state: before });
      }
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "FR-036 and U-1: a local change on a file of the entry makes Git refuse with nothing changed (no-effects, FR-019 retry offer); a local change on another file applies; both equal Git's own apply on a copy; the plan gives localChanges true", SHELL, async () => {
    for (const [name, path] of [["touched", "a.txt"], ["other", "b.txt"]] as const) {
      const repo = base(`t041-local-${name}`);
      write(repo, "a.txt", "stash\n");
      git(repo, ["stash", "push", "--quiet", "-m", "entry"]);
      const [w] = stashOids(repo) as [string];
      write(repo, path, "local\n");
      const before = state(repo);
      const c = copy(repo);
      oracleApply(c, w, true, name === "touched" ? NON_ZERO : [0]);
      if (name === "touched") expect(state(c)).toEqual(before);
      await withService({ name: `t041-local-${name}` }, async (service) => {
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, APPLY(w));
        expect({ name, plan: rv.plan }).toEqual({ name, plan: { selector: "stash@{0}", message: "On main: entry", localChanges: true } });
        const response = await runApply(service, r, rv.workbenchToken);
        const expected =
          name === "touched"
            ? { ...GIT_FAILED, result: { action: "stash-apply", stash: { oid: w, state: "kept-failed-apply" }, changed: NONE, conflicted: NONE, retryWithoutIndex: true, outputTail: expect.any(String) } }
            : { ...SUCCEEDED, result: { action: "stash-apply", stash: { oid: w, state: "kept" }, changed: listed(["a.txt"]), conflicted: NONE, retryWithoutIndex: false } };
        expect({ name, ...outcome(response), result: response.result }).toEqual({ name, ...expected });
      });
      expect({ name, state: state(repo) }).toEqual({ name, state: state(c) });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-035: unmerged index entries refuse Apply and Pop with CONFLICTED; Git's own apply on a copy changes nothing; no step starts and every byte stays", SHELL, () =>
    withService({ name: "t041-conflicted" }, async (service) => {
      const repo = stashed("t041-conflicted", ["entry"]);
      const [w] = stashOids(repo) as [string];
      // Unmerged index entries without a marker (git-update-index(1) `--index-info`).
      const blob = gitText(repo, ["rev-parse", "HEAD:f.txt"]).trim();
      git(repo, ["update-index", "--index-info"], { input: Buffer.from(`0 ${"0".repeat(40)}\tf.txt\n100644 ${blob} 1\tf.txt\n100644 ${blob} 2\tf.txt\n100644 ${blob} 3\tf.txt\n`) });
      const before = state(repo);
      const c = copy(repo);
      oracleApply(c, w, true, NON_ZERO);
      expect(state(c)).toEqual(before);
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      for (const payload of [APPLY(w), POP(w)]) expect({ action: payload.action, ...refusal(await review(service, r, payload)) }).toEqual({ action: payload.action, state: "failed", code: "CONFLICTED", result: { unmerged: 1 } });
      expect(steps(service, from)).toEqual([]);
      expect(state(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "FR-032 and research.md R3: a missing parent-3 blob in a blob:none partial clone refuses Apply and Pop with UNKNOWN_TARGET missing-object; Git's own apply on a copy changes a tracked file before it fails; no step starts, every byte stays, and the blob stays missing", SHELL, () =>
    withService({ name: "t041-partial" }, async (service) => {
      const root = fixtureDir(`t041-partial-${++builds}`);
      const src = join(root, "src");
      mkdirSync(src, { recursive: true });
      git(src, ["init", "-q", "-b", "main"]);
      write(src, "a.txt", "a1\n");
      git(src, ["add", "--", "a.txt"]);
      git(src, ["commit", "-q", "--no-verify", "-m", "base"]);
      git(src, ["switch", "-q", "-c", "other"]);
      write(src, "u.txt", "u-server\n");
      git(src, ["add", "--", "u.txt"]);
      git(src, ["commit", "-q", "--no-verify", "-m", "other"]);
      git(src, ["switch", "-q", "main"]);
      const srv = join(root, "srv.git");
      git(root, ["clone", "-q", "--bare", "--", src, srv]);
      git(srv, ["config", "uploadpack.allowFilter", "true"]);
      const repo = join(root, "pc");
      const nl = (args: string[], options: Parameters<typeof git>[2] = {}) => git(repo, ["--no-lazy-fetch", ...args], options);
      // The checkout of the clone fetches the blobs of HEAD from the server.
      git(root, ["clone", "-q", "--no-local", "--filter=blob:none", "--", pathToFileURL(srv).href, repo]);
      nl(["fetch", "-q", "origin", "other:refs/remotes/origin/other"]);
      // No lazy fetch can reach the server after this.
      rmSync(src, { recursive: true, force: true });
      rmSync(srv, { recursive: true, force: true });
      const bu = nl(["rev-parse", "origin/other:u.txt"]).toString().trim();
      nl(["cat-file", "-e", bu], { allowExit: NON_ZERO });
      // Research.md R3 W3c: a tracked change with a present blob, and parent 3 with the missing blob.
      const h = nl(["rev-parse", "HEAD"]).toString().trim();
      const ba = nl(["hash-object", "-w", "--stdin"], { input: Buffer.from("a local\n") }).toString().trim();
      const tw = nl(["mktree"], { input: Buffer.from(`100644 blob ${ba}\ta.txt\n`) }).toString().trim();
      const i = nl(["commit-tree", "-p", h, "-m", "index on main", `${h}^{tree}`]).toString().trim();
      const tu = nl(["mktree", "--missing"], { input: Buffer.from(`100644 blob ${bu}\tu.txt\n`) }).toString().trim();
      const u = nl(["commit-tree", "-m", "untracked files on main", tu]).toString().trim();
      const w = nl(["commit-tree", "-p", h, "-p", i, "-p", u, "-m", "WIP on main", tw]).toString().trim();
      nl(["update-ref", "--create-reflog", "-m", "WIP on main", "refs/stash", w]);
      const before = state(repo);
      const c = copy(repo);
      oracleApply(c, w, false, NON_ZERO);
      expect({ a: state(c).files["a.txt"] !== before.files["a.txt"], u: "u.txt" in state(c).files }).toEqual({ a: true, u: false });
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      for (const payload of [APPLY(w), POP(w)]) expect({ action: payload.action, ...refusal(await review(service, r, payload)) }).toEqual({ action: payload.action, state: "failed", code: "UNKNOWN_TARGET", result: { reason: "missing-object" } });
      expect(steps(service, from)).toEqual([]);
      expect(state(repo)).toEqual(before);
      for (const at of [repo, c]) git(at, ["--no-lazy-fetch", "cat-file", "-e", bu], { allowExit: NON_ZERO });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "research.md R8b: a replace ref on W does not make the entry non-stash-like; Apply works as Git's own apply with --no-replace-objects on a copy", SHELL, () =>
    withService({ name: "t041-replace" }, async (service) => {
      const repo = stashed("t041-replace", ["entry"]);
      const [w] = stashOids(repo) as [string];
      const replacement = gitText(repo, ["commit-tree", "-p", "HEAD", "-m", "replaced", `${w}^{tree}`]).trim();
      git(repo, ["replace", w, replacement]);
      // With the replace ref, Git reads one parent for W.
      expect(gitText(repo, ["log", "-g", "-1", "--format=%P", "refs/stash", "--"]).trim().split(" ").length).toBe(1);
      const c = copy(repo);
      oracleApply(c, w, true);
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, APPLY(w));
      expect(rv.plan).toEqual({ selector: "stash@{0}", message: "On main: entry", localChanges: false });
      const from = service.runner.calls.length;
      const response = await runApply(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({ ...SUCCEEDED, result: { action: "stash-apply", stash: { oid: w, state: "kept" }, changed: listed(["f.txt"]), conflicted: NONE, retryWithoutIndex: false } });
      expect(steps(service, from)).toEqual([applyArgs(w, true)]);
      expect(state(repo)).toEqual(state(c));
    }),
    TIMEOUT_MS,
  );

  // Research.md R4c ran without `--index` only. Git's own apply keeps the checkout with and without the override, so no control mutation shows the override.
  caseTest(TASK, "FR-037, plan.md D11 and research.md R4c: with submodule.recurse=true and a gitlink change in the entry, Apply keeps the submodule checkout with and without Restore staged changes, as Git's own apply on a copy", SHELL, async () => {
    const f = superWithGitlinkEntry("t041-gitlink");
    expect({ w: gitText(f.repo, ["rev-parse", `${f.w}:sub`]).trim(), i: gitText(f.repo, ["rev-parse", `${f.w}^2:sub`]).trim(), sub: subHead(f.repo) }).toEqual({ w: f.s2, i: f.s2, sub: f.s1 });
    for (const index of [false, true]) {
      const [repo, c, plain] = [copy(f.repo), copy(f.repo), copy(f.repo)];
      oracleApply(c, f.w, index);
      git(plain, ["stash", "apply", "--quiet", ...(index ? ["--index"] : []), f.w]);
      console.log(`OBSERVATION ${TASK}: Git ${gitText(c, ["--version"]).trim()} stash apply${index ? " --index" : ""} of a W with gitlink s2 under submodule.recurse=true: checkout with -c submodule.recurse=false ${subHead(c) === f.s1 ? "stays at s1" : "moved"}, without it ${subHead(plain) === f.s1 ? "stays at s1" : "moved"}`);
      await withService({ name: `t041-gitlink-${index}` }, async (service) => {
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, APPLY(f.w, index));
        const from = service.runner.calls.length;
        const response = await runApply(service, r, rv.workbenchToken);
        // With `--index`, Git puts the gitlink s2 in the index, so `sub` gets a record too.
        expect({ index, ...outcome(response), result: response.result }).toEqual({ index, ...SUCCEEDED, result: { action: "stash-apply", stash: { oid: f.w, state: "kept" }, changed: listed(index ? ["f.txt", "sub"] : ["f.txt"]), conflicted: NONE, retryWithoutIndex: false } });
        expect({ index, steps: steps(service, from) }).toEqual({ index, steps: [applyArgs(f.w, index)] });
      });
      expect({ index, sub: subHead(repo) }).toEqual({ index, sub: f.s1 });
      expect({ index, state: state(repo, false) }).toEqual({ index, state: state(c, false) });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-008, U-7 and plan.md D6 step 1: an entry with one parent refuses Apply and Pop with not-stash-like, and an entry that the list holds twice with stash-duplicate; Git's own apply refuses the one-parent entry on a copy; no step starts and the list stays", SHELL, () =>
    withService({ name: "t041-shape" }, async (service) => {
      const repo = stashed("t041-shape", ["first", "second"]);
      const [second, first] = stashOids(repo) as [string, string];
      // Data-model §2: `stash store` of an older entry writes a second record of it.
      git(repo, ["stash", "store", "-m", "again", first]);
      const single = gitText(repo, ["commit-tree", "-p", "HEAD", "-m", "single", "HEAD^{tree}"]).trim();
      git(repo, ["update-ref", "--create-reflog", "-m", "single", "refs/stash", single]);
      expect(stashOids(repo)).toEqual([single, first, second, first]);
      const before = state(repo);
      const c = copy(repo);
      oracleApply(c, single, true, NON_ZERO);
      expect(state(c)).toEqual(before);
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      for (const make of [APPLY, POP]) {
        expect(refusal(await review(service, r, make(single)))).toEqual(unavailable("not-stash-like"));
        expect(refusal(await review(service, r, make(first)))).toEqual(unavailable("stash-duplicate"));
      }
      expect(steps(service, from)).toEqual([]);
      expect(state(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "US3.5: another entry pushed after the review moves the reviewed entry to stash@{1}; Pop applies it and drops it at the fresh %gD position, as Git's own steps on a copy", SHELL, () =>
    withService({ name: "t041-pushed" }, async (service) => {
      const repo = stashed("t041-pushed", ["reviewed"]);
      const [target] = stashOids(repo) as [string];
      // git-config(1) `status.showStash`: porcelain v2 then prints `# stash <n>`, which the push changes.
      git(repo, ["config", "status.showStash", "true"]);
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, POP(target));
      expect(rv.plan).toEqual({ selector: "stash@{0}", message: "On main: reviewed", localChanges: false });
      const c = copy(repo);
      const newer = push(c, "newer");
      oracleApply(c, target, true);
      git(c, ["--no-replace-objects", "stash", "drop", "--quiet", "refs/stash@{1}"]);
      expect(stashOids(c)).toEqual([newer]);
      expect(push(repo, "newer")).toBe(newer);
      const from = service.runner.calls.length;
      const response = await runApply(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({
        ...SUCCEEDED,
        result: { action: "stash-pop", stash: { oid: target, state: "dropped" }, changed: listed(["f.txt"]), conflicted: NONE, retryWithoutIndex: false, removed: [removedItem(r, target)] },
      });
      expect(steps(service, from)).toEqual([applyArgs(target, true), dropArgs(1)]);
      expect(state(repo)).toEqual(state(c));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "US3.6: the reviewed entry dropped after the review refuses the run with STALE_REVIEW stash-changed; no step starts and every byte stays; a new review gives UNKNOWN_TARGET absent", SHELL, () =>
    withService({ name: "t041-dropped" }, async (service) => {
      const repo = stashed("t041-dropped", ["older", "reviewed"]);
      const [target, older] = stashOids(repo) as [string, string];
      const r = await approved(service, repo);
      const tokens = [await reviewed(service, r, APPLY(target)), await reviewed(service, r, POP(target))];
      git(repo, ["stash", "drop", "--quiet", "refs/stash@{0}"]);
      const before = state(repo);
      const from = service.runner.calls.length;
      for (const rv of tokens) expect(refusal(await runApply(service, r, rv.workbenchToken))).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: rv.action, reason: "stash-changed" } });
      expect(steps(service, from)).toEqual([]);
      expect(state(repo)).toEqual(before);
      expect(stashOids(repo)).toEqual([older]);
      expect(refusal(await review(service, r, APPLY(target)))).toEqual({ state: "failed", code: "UNKNOWN_TARGET", result: { reason: "absent" } });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "O-14: localChanges is false for a clean tree and for an untracked file alone, true for a tracked edit and for a gitlink-only change; a tracked edit after the review gives STALE_REVIEW stash-changed and no step", SHELL, async () => {
    await withService({ name: "t041-local-changes" }, async (service) => {
      const repo = stashed("t041-local-changes", ["entry"]);
      const [w] = stashOids(repo) as [string];
      const r = await approved(service, repo);
      const local = async () => (await reviewed(service, r, APPLY(w))).plan.localChanges;
      expect(await local()).toBe(false);
      write(repo, "x.txt", "x\n");
      const rv = await reviewed(service, r, APPLY(w));
      expect(rv.plan.localChanges).toBe(false);
      write(repo, "f.txt", "local\n");
      const before = state(repo);
      const from = service.runner.calls.length;
      expect(refusal(await runApply(service, r, rv.workbenchToken))).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "stash-apply", reason: "stash-changed" } });
      expect(steps(service, from)).toEqual([]);
      expect(state(repo)).toEqual(before);
      expect(await local()).toBe(true);
    });
    const f = superWithGitlinkEntry("t041-local-gitlink");
    git(join(f.repo, "sub"), ["checkout", "-q", "--detach", f.s2]);
    await withService({ name: "t041-local-gitlink" }, async (service) => {
      const r = await approved(service, f.repo);
      expect((await reviewed(service, r, APPLY(f.w))).plan.localChanges).toBe(true);
    });
  }, TIMEOUT_MS);

  // T095 (packaged K5): a `readWorkspace` after the review raises the generation. The run then compares only the stash bound (plan.md D2).
  caseTest(T095, "US3.5 with a readWorkspace after the push: the generation rises, and Pop still applies the reviewed entry and drops it at the fresh %gD position, as Git's own steps on a copy", SHELL, () =>
    withService({ name: "t095-pop" }, async (service) => {
      const repo = stashed("t095-pop", ["reviewed"]);
      const [target] = stashOids(repo) as [string];
      git(repo, ["config", "status.showStash", "true"]);
      const r = await approved(service, repo);
      const g = (await readOk(service, r.repositoryId)).generation;
      const rv = await reviewed(service, { ...r, generation: g }, POP(target));
      const c = copy(repo);
      const newer = push(c, "newer");
      oracleApply(c, target, true);
      git(c, ["--no-replace-objects", "stash", "drop", "--quiet", "refs/stash@{1}"]);
      expect(push(repo, "newer")).toBe(newer);
      expect((await readOk(service, r.repositoryId)).generation).toBeGreaterThan(g);
      const from = service.runner.calls.length;
      const response = await runApply(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({
        ...SUCCEEDED,
        result: { action: "stash-pop", stash: { oid: target, state: "dropped" }, changed: listed(["f.txt"]), conflicted: NONE, retryWithoutIndex: false, removed: [removedItem(r, target)] },
      });
      expect(steps(service, from)).toEqual([applyArgs(target, true), dropArgs(1)]);
      expect(state(repo)).toEqual(state(c));
    }),
    TIMEOUT_MS,
  );

  caseTest(T095, "control: a tracked edit and a readWorkspace after the review give STALE_REVIEW stash-changed from the status digest; no step starts and every byte stays", SHELL, () =>
    withService({ name: "t095-edit" }, async (service) => {
      const repo = stashed("t095-edit", ["entry"]);
      const [w] = stashOids(repo) as [string];
      const r = await approved(service, repo);
      const g = (await readOk(service, r.repositoryId)).generation;
      const rv = await reviewed(service, { ...r, generation: g }, APPLY(w));
      write(repo, "f.txt", "local\n");
      expect((await readOk(service, r.repositoryId)).generation).toBeGreaterThan(g);
      const before = state(repo);
      const from = service.runner.calls.length;
      expect(refusal(await runApply(service, r, rv.workbenchToken))).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "stash-apply", reason: "stash-changed" } });
      expect(steps(service, from)).toEqual([]);
      expect(state(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  // Plan.md D15 control mutation 51 turns this case red.
  caseTest(T098, "contract Δ8: an outside commit after the review changes HEAD, so the Apply run gives STALE_REVIEW stash-changed; no step starts and only the outside commit changed the repository", SHELL, () =>
    withService({ name: "t098-apply" }, async (service) => {
      const repo = stashed("t098-apply", ["entry"]);
      const [w] = stashOids(repo) as [string];
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, APPLY(w));
      const head = gitText(repo, ["rev-parse", "HEAD"]);
      git(repo, ["commit", "-q", "--no-verify", "--allow-empty", "-m", "outside"]);
      const before = state(repo);
      expect(gitText(repo, ["rev-parse", "HEAD"])).not.toBe(head);
      const from = service.runner.calls.length;
      expect(refusal(await runApply(service, r, rv.workbenchToken))).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "stash-apply", reason: "stash-changed" } });
      expect(steps(service, from)).toEqual([]);
      expect(state(repo)).toEqual(before);
      expect(stashOids(repo)).toEqual([w]);
    }),
    TIMEOUT_MS,
  );

  // Plan.md D8 known limit: only a reviewed entry at position 1 or later gives the exact report, so the fixture puts it there.
  caseTest(TASK, "O-15, O-18 and plan.md D8: another entry stored at the before-drop seam makes the Pop drop remove the entry above the reviewed one; the run gives differing effects with kept-stash-changed, that exact OID and its git stash store remedy, as Git's own steps on a copy", SHELL, async () => {
    const seen: string[] = [];
    let writer: (() => void) | null = null;
    await withService(
      {
        name: "t041-seam",
        stashCheckpoint: (step) => {
          seen.push(step);
          writer?.();
          writer = null;
        },
      },
      async (service) => {
        const repo = stashed("t041-seam", ["reviewed", "above"]);
        // N: a stash commit outside the list, which another writer stores at the seam.
        const n = push(repo, "newer");
        git(repo, ["stash", "drop", "--quiet", "refs/stash@{0}"]);
        const [above, target] = stashOids(repo) as [string, string];
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, POP(target));
        expect(rv.plan).toEqual({ selector: "stash@{1}", message: "On main: reviewed", localChanges: false });
        const c = copy(repo);
        oracleApply(c, target, true);
        git(c, ["stash", "store", "-m", "newer", n]);
        git(c, ["--no-replace-objects", "stash", "drop", "--quiet", "refs/stash@{1}"]);
        expect(stashOids(c)).toEqual([n, target]);
        writer = () => void git(repo, ["stash", "store", "-m", "newer", n]);
        const from = service.runner.calls.length;
        const response = await runApply(service, r, rv.workbenchToken);
        expect(seen).toEqual(["before-drop"]);
        expect({ ...outcome(response), result: response.result }).toEqual({
          ...DIFFERING,
          result: { action: "stash-pop", stash: { oid: target, state: "kept-stash-changed" }, changed: listed(["f.txt"]), conflicted: NONE, retryWithoutIndex: false, removed: [removedItem(r, above)] },
        });
        expect(steps(service, from)).toEqual([applyArgs(target, true), dropArgs(1)]);
        expect(state(repo)).toEqual(state(c));
      },
    );
  }, TIMEOUT_MS);

  // The seam is the exit reply of the apply step: the process ended, and the service has not seen the exit yet.
  caseTest("T121", "plan.md D8 step 1 and data-model §9 (e): another writer drops the reviewed entry after the Pop apply step exits; the list read before the drop starts after the apply, so no drop step starts; the run gives differing effects with kept-stash-changed and the applied changes, as Git's own steps on a copy", SHELL, () =>
    withService({ name: "t121-pop-list" }, async (service) => {
      const repo = stashed("t121-pop-list", ["reviewed"]);
      const [target] = stashOids(repo) as [string];
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, POP(target));
      const c = copy(repo);
      oracleApply(c, target, true);
      git(c, ["stash", "drop", "--quiet", "refs/stash@{0}"]);
      const apply = applyArgs(target, true).join("\0");
      let writes = 0;
      const release = service.runner.holdExit((call) => {
        if (writes === 0 && call.arguments.join("\0") === apply) {
          writes++;
          git(repo, ["stash", "drop", "--quiet", "refs/stash@{0}"]);
        }
        return false;
      });
      try {
        const from = service.runner.calls.length;
        const response = await runApply(service, r, rv.workbenchToken);
        expect(writes).toBe(1);
        expect({ ...outcome(response), result: response.result }).toEqual({
          ...DIFFERING,
          result: { action: "stash-pop", stash: { oid: target, state: "kept-stash-changed" }, changed: listed(["f.txt"]), conflicted: NONE, retryWithoutIndex: false, removed: [] },
        });
        expect(steps(service, from)).toEqual([applyArgs(target, true)]);
        expect(state(repo)).toEqual(state(c));
        expect(stashOids(repo)).toEqual([]);
      } finally {
        release();
      }
    }),
    TIMEOUT_MS,
  );
});

// ---- Feature 015 fix pass, test-first (T083, research.md R18) ----

// The review refuses each payload with `expected`. No step starts, and every byte stays.
async function refuses(name: string, repo: string, payloads: readonly object[], expected: ReturnType<typeof refusal>): Promise<void> {
  const before = state(repo);
  await withService({ name }, async (service) => {
    const r = await approved(service, repo);
    const from = service.runner.calls.length;
    for (const payload of payloads) expect({ payload, ...refusal(await review(service, r, payload)) }).toEqual({ payload, ...expected });
    expect(steps(service, from)).toEqual([]);
  });
  expect(state(repo)).toEqual(before);
}

// The run equals Git's own apply with the step argv on a copy, then Git's own drop at position 0 for Pop.
async function appliesAsGit(name: string, repo: string, payload: { action: string; stash: string; restoreIndex: boolean }, changed: string[]): Promise<void> {
  const { action, stash: w, restoreIndex: index } = payload;
  const pop = action === "stash-pop";
  const c = copy(repo);
  oracleApply(c, w, index);
  if (pop) git(c, ["--no-replace-objects", "stash", "drop", "--quiet", "refs/stash@{0}"]);
  await withService({ name }, async (service) => {
    const r = await approved(service, repo);
    const rv = await reviewed(service, r, payload);
    const from = service.runner.calls.length;
    const response = await runApply(service, r, rv.workbenchToken);
    expect({ payload, ...outcome(response), result: response.result }).toEqual({
      payload,
      ...SUCCEEDED,
      result: { action, stash: { oid: w, state: pop ? "dropped" : "kept" }, changed: listed(changed), conflicted: NONE, retryWithoutIndex: false, ...(pop ? { removed: [removedItem(r, w)] } : {}) },
    });
    expect({ payload, steps: steps(service, from) }).toEqual({ payload, steps: pop ? [applyArgs(w, index), dropArgs(0)] : [applyArgs(w, index)] });
  });
  expect({ payload, state: state(repo) }).toEqual({ payload, state: state(c) });
}

// Research.md R18 M1 fixture (local scratch m1.sh): H holds `f`, `g`, `d/a`, and `d/b`. Branch c1 changes `f`. Branch c2 runs `git mv d e` and edits `e/a` and `e/b`.
// The blob:none clone of a branch lacks each H blob that its checkout did not fetch: the c1 clone lacks H:f, the c2 clone lacks H:d/a and H:d/b.
function m1Clone(name: string, branch: "c1" | "c2"): { repo: string; h: string } {
  const srv = join(fixtureDir(`${name}-${++builds}`), "srv");
  mkdirSync(srv, { recursive: true });
  git(srv, ["init", "-q", "-b", "main"]);
  write(srv, "f", "f-H\n");
  write(srv, "g", "g-H\n");
  // Rename detection compares content, so each file is long and each edit adds one line.
  for (const x of ["a", "b"]) write(srv, `d/${x}`, Array.from({ length: 60 }, (_, n) => `${x} line ${n + 1} of the file\n`).join(""));
  git(srv, ["add", "--", "f", "g", "d"]);
  git(srv, ["commit", "-q", "--no-verify", "-m", "H"]);
  git(srv, ["switch", "-q", "-c", "c1"]);
  write(srv, "f", "f-C\n");
  git(srv, ["commit", "-q", "--no-verify", "-am", "C1"]);
  git(srv, ["switch", "-q", "-c", "c2", "main"]);
  git(srv, ["mv", "--", "d", "e"]);
  for (const x of ["a", "b"]) appendFileSync(join(srv, "e", x), `${x} changed\n`);
  git(srv, ["commit", "-q", "--no-verify", "-am", "C2"]);
  const [repo] = partialClones(srv, [branch]) as [string];
  return { repo, h: gitText(repo, ["rev-parse", "HEAD~1"]).trim() };
}
const blobAt = (repo: string, h: string, path: string) => gitText(repo, ["rev-parse", `${h}:${path}`]).trim();
const changes = (repo: string, path: string, text: string) => [["100644", blob(repo, text), path]] as const;

// Research.md R18 M2 fixture (local scratch m2.sh): H holds `d`, `t`, and `k/y`. The G4 fixture (g4.sh): H holds `p` and `t`.
const m2Base = (name: string) => committed(name, { d: "d-H\n", t: "t-H\n", "k/y": "k-H\n" });
const pBase = (name: string) => committed(name, { p: "p-H\n", t: "t-H\n" });
const pushU = (repo: string) => {
  git(repo, ["stash", "push", "--quiet", "--include-untracked", "-m", "entry"]);
  return stashOids(repo)[0]!;
};

describe("stash apply and pop fix pass (T083)", () => {
  caseTest(T083, "FR-032 and research.md R18 M1-a: W and the current branch both change `f`, and the blob H:f is missing; Apply and Pop refuse with UNKNOWN_TARGET missing-object; Git's own apply on a copy fails and changes nothing; no step starts, every byte stays, and the blob stays missing", SHELL, async () => {
    const { repo, h } = m1Clone("t083-m1a", "c1");
    const hf = blobAt(repo, h, "f");
    expectMissing(repo, hf);
    const { w } = storeEntry(repo, h, { w: changes(repo, "f", "f-W\n") });
    const c = copy(repo);
    oracleApply(c, w, false, NON_ZERO);
    expect(state(c)).toEqual(state(repo));
    await refuses("t083-m1a", repo, [APPLY(w, false), POP(w, false)], MISSING);
    for (const at of [repo, c]) expectMissing(at, hf);
  }, TIMEOUT_MS);

  caseTest(T083, "FR-032 and research.md R18 M1-c: W changes only `g`, whose H blob is present, while H:f is missing; Apply equals Git's own apply on a copy", SHELL, async () => {
    const { repo, h } = m1Clone("t083-m1c", "c1");
    expectMissing(repo, blobAt(repo, h, "f"));
    const { w } = storeEntry(repo, h, { w: changes(repo, "g", "g-W\n") });
    await appliesAsGit("t083-m1c", repo, APPLY(w, false), ["g"]);
  }, TIMEOUT_MS);

  caseTest(T083, "FR-032, FR-019 and research.md R18 M1-d2: I stages `f`, W keeps H:f and changes `g`, and H:f is missing; with Restore staged changes, Apply and Pop refuse with UNKNOWN_TARGET missing-object, as Git's own apply --index on a copy fails and changes nothing; without it, Apply equals Git's own apply", SHELL, async () => {
    const { repo, h } = m1Clone("t083-m1d2", "c1");
    const hf = blobAt(repo, h, "f");
    expectMissing(repo, hf);
    const { w } = storeEntry(repo, h, { w: changes(repo, "g", "g-W\n"), i: changes(repo, "f", "f-I\n") });
    const c = copy(repo);
    oracleApply(c, w, true, NON_ZERO);
    expect(state(c)).toEqual(state(repo));
    await appliesAsGit("t083-m1d2-plain", copy(repo), APPLY(w, false), ["g"]);
    await refuses("t083-m1d2", repo, [APPLY(w), POP(w)], MISSING);
    expectMissing(repo, hf);
  }, TIMEOUT_MS);

  caseTest(T083, "FR-032 and research.md R18 M1-f: the branch moved `d` to `e`, W adds `d/c`, and H:d/a is missing; Git's directory rename detection reads that blob, so Git's own apply on a copy fails and changes nothing; Apply and Pop refuse with UNKNOWN_TARGET missing-object", SHELL, async () => {
    const { repo, h } = m1Clone("t083-m1f", "c2");
    const hda = blobAt(repo, h, "d/a");
    expectMissing(repo, hda);
    const { w } = storeEntry(repo, h, { w: changes(repo, "d/c", "gamma\n") });
    const c = copy(repo);
    oracleApply(c, w, false, NON_ZERO);
    expect(state(c)).toEqual(state(repo));
    await refuses("t083-m1f", repo, [APPLY(w, false), POP(w, false)], MISSING);
    expectMissing(repo, hda);
  }, TIMEOUT_MS);

  caseTest(T083, "FR-032 and research.md R18 M1-f2: the branch moved `d` to `e`, H:d/a is missing, and W changes only `g`; Apply equals Git's own apply on a copy", SHELL, async () => {
    const { repo, h } = m1Clone("t083-m1f2", "c2");
    expectMissing(repo, blobAt(repo, h, "d/a"));
    const { w } = storeEntry(repo, h, { w: changes(repo, "g", "g-W\n") });
    await appliesAsGit("t083-m1f2", repo, APPLY(w, false), ["g"]);
  }, TIMEOUT_MS);

  caseTest(T083, "FR-032 and research.md R18 M1-g2: U holds `u.txt` with the missing blob H:f, which the object walk skips; Git's own apply on a copy changes `g` and then fails on that blob; Apply and Pop refuse with UNKNOWN_TARGET missing-object; no step starts and every byte stays", SHELL, async () => {
    const { repo, h } = m1Clone("t083-m1g2", "c1");
    const hf = blobAt(repo, h, "f");
    expectMissing(repo, hf);
    const { w } = storeEntry(repo, h, { w: changes(repo, "g", "g-W\n"), u: [["100644", hf, "u.txt"]] });
    const before = state(repo);
    const c = copy(repo);
    oracleApply(c, w, false, NON_ZERO);
    expect({ g: state(c).files["g"] !== before.files["g"], u: "u.txt" in state(c).files }).toEqual({ g: true, u: false });
    await refuses("t083-m1g2", repo, [APPLY(w, false), POP(w, false)], MISSING);
    expectMissing(repo, hf);
  }, TIMEOUT_MS);

  caseTest(T083, "FR-032 and research.md R18 M1-h2: W adds the gitlink `sub` at a commit that the repository lacks, and changes `g`; a gitlink names no blob of this repository, so Apply equals Git's own apply on a copy", SHELL, async () => {
    const { repo, h } = m1Clone("t083-m1h2", "c1");
    const gitlink = "1".repeat(40);
    expectMissing(repo, gitlink);
    const { w } = storeEntry(repo, h, { w: [["160000", gitlink, "sub"], ...changes(repo, "g", "g-W\n")] });
    await appliesAsGit("t083-m1h2", repo, APPLY(w, false), ["g", "sub"]);
  }, TIMEOUT_MS);

  caseTest(T083, "FR-014 and research.md R18 M2-a: W deletes the tracked file `d` and U holds `d/x`; Apply with and without Restore staged changes and Pop equal Git's own steps on a copy", SHELL, async () => {
    for (const [action, index] of [["stash-apply", true], ["stash-apply", false], ["stash-pop", true]] as const) {
      const repo = m2Base(`t083-m2a-${action}-${index}`);
      git(repo, ["rm", "-q", "--", "d"]);
      write(repo, "d/x", "x\n");
      write(repo, "t", "t-W\n");
      const w = pushU(repo);
      await appliesAsGit(`t083-m2a-${action}-${index}`, repo, { action, stash: w, restoreIndex: index }, ["d", "t", "d/x"]);
    }
  }, TIMEOUT_MS);

  caseTest(T083, "FR-014 and research.md R18 M2-c2: W deletes `d`, U holds `a/u1` and `d/x`, and a branch commit changes `d`; Git's own apply on a copy conflicts on `d` and restores `a/u1`; Apply and Pop refuse with UNTRACKED_IN_WAY d; no step starts and every byte stays", SHELL, async () => {
    const repo = m2Base("t083-m2b");
    git(repo, ["rm", "-q", "--", "d"]);
    write(repo, "d/x", "x\n");
    write(repo, "a/u1", "u1\n");
    write(repo, "t", "t-W\n");
    const w = pushU(repo);
    write(repo, "d", "d-C\n");
    git(repo, ["commit", "-q", "--no-verify", "-am", "C"]);
    const c = copy(repo);
    oracleApply(c, w, false, NON_ZERO);
    expect({ unmerged: unmerged(c) > 0, u1: "a/u1" in state(c).files }).toEqual({ unmerged: true, u1: true });
    await refuses("t083-m2b", repo, [APPLY(w, false), POP(w, false)], inTheWay(["d"]));
  }, TIMEOUT_MS);

  caseTest(T083, "FR-014 and research.md R18 M2-d2: W deletes `d`, U holds `a/u1` and `d/x`, and `d` has an unstaged edit; Git's own apply on a copy refuses the merge and restores `a/u1`; Apply and Pop refuse with UNTRACKED_IN_WAY d; no step starts and every byte stays", SHELL, async () => {
    const repo = m2Base("t083-m2c");
    git(repo, ["rm", "-q", "--", "d"]);
    write(repo, "d/x", "x\n");
    write(repo, "a/u1", "u1\n");
    write(repo, "t", "t-W\n");
    const w = pushU(repo);
    write(repo, "d", "d-local\n");
    const before = state(repo);
    const c = copy(repo);
    oracleApply(c, w, false, NON_ZERO);
    expect({ u1: "a/u1" in state(c).files, d: state(c).files["d"] }).toEqual({ u1: true, d: before.files["d"] });
    await refuses("t083-m2c", repo, [APPLY(w, false), POP(w, false)], inTheWay(["d"]));
  }, TIMEOUT_MS);

  // Research.md R18 M2-i: status shows no edit of a file with either bit. Git's merge checks the file itself (unpack-trees.c `verify_uptodate_1` ignores both bits).
  caseTest(T083, "FR-014 and research.md R18 M2-i: W deletes `d`, U holds `d/x`, and `d` has the assume-unchanged or the skip-worktree bit and an edit; Git's own apply on a copy, with and without --index, refuses the merge, keeps the edit, and does not restore `d/x`; Apply and Pop refuse with UNTRACKED_IN_WAY d; no step starts and every byte stays", SHELL, async () => {
    for (const bit of ["assume-unchanged", "skip-worktree"]) {
      const repo = m2Base(`t083-m2i-${bit}`);
      git(repo, ["rm", "-q", "--", "d"]);
      write(repo, "d/x", "x\n");
      write(repo, "t", "t-W\n");
      const w = pushU(repo);
      git(repo, ["update-index", `--${bit}`, "--", "d"]);
      write(repo, "d", "d-local\n");
      const before = state(repo);
      expect({ bit, status: gitText(repo, ["--no-optional-locks", "status", "--porcelain=v2", "-z", "--untracked-files=all"]) }).toEqual({ bit, status: "" });
      for (const index of [false, true]) {
        const c = copy(repo);
        oracleApply(c, w, index, NON_ZERO);
        expect({ bit, index, d: state(c).files["d"], dx: "d/x" in state(c).files }).toEqual({ bit, index, d: before.files["d"], dx: false });
      }
      await refuses(`t083-m2i-${bit}`, repo, [APPLY(w, false), APPLY(w), POP(w, false), POP(w)], inTheWay(["d"]));
    }
  }, TIMEOUT_MS);

  // Research.md R18 M2-i known limit: with either bit and no edit, Git's own apply works, but the review cannot prove that the file equals the index.
  caseTest(T083, "FR-014 and research.md R18 M2-i known limit: W deletes `d`, U holds `d/x`, and `d` has the assume-unchanged or the skip-worktree bit and no edit; Git's own apply on a copy works, but Apply refuses with UNTRACKED_IN_WAY d; no step starts and every byte stays", SHELL, async () => {
    for (const bit of ["assume-unchanged", "skip-worktree"]) {
      const repo = m2Base(`t083-m2i-limit-${bit}`);
      git(repo, ["rm", "-q", "--", "d"]);
      write(repo, "d/x", "x\n");
      write(repo, "t", "t-W\n");
      const w = pushU(repo);
      git(repo, ["update-index", `--${bit}`, "--", "d"]);
      const c = copy(repo);
      oracleApply(c, w, true);
      expect({ bit, dx: "d/x" in state(c).files }).toEqual({ bit, dx: true });
      await refuses(`t083-m2i-limit-${bit}`, repo, [APPLY(w)], inTheWay(["d"]));
    }
  }, TIMEOUT_MS);

  caseTest(T083, "FR-014 and research.md R18 G4-d: W changes `p`, U holds `p`, and a branch commit removes `p`; Git's own apply on a copy conflicts on `p` and then refuses to restore `p`; Apply and Pop refuse with UNTRACKED_IN_WAY p; no step starts and every byte stays", SHELL, async () => {
    const repo = pBase("t083-m2d");
    git(repo, ["rm", "-q", "--cached", "--", "p"]);
    write(repo, "p", "p-edit\n");
    write(repo, "t", "t-W\n");
    const w = pushU(repo);
    git(repo, ["rm", "-q", "--", "p"]);
    git(repo, ["commit", "-q", "--no-verify", "-m", "C"]);
    const c = copy(repo);
    oracleApply(c, w, true, NON_ZERO);
    expect(unmerged(c) > 0).toBe(true);
    await refuses("t083-m2d", repo, [APPLY(w), POP(w)], inTheWay(["p"]));
  }, TIMEOUT_MS);

  caseTest(T083, "FR-014 and research.md R18 G4-c: U holds `p`, W keeps `p` at H, and a branch commit removes `p`; Apply equals Git's own apply on a copy, which restores `p`", SHELL, async () => {
    const repo = pBase("t083-m2e");
    git(repo, ["rm", "-q", "--cached", "--", "p"]);
    write(repo, "t", "t-W\n");
    const w = pushU(repo);
    git(repo, ["rm", "-q", "--", "p"]);
    git(repo, ["commit", "-q", "--no-verify", "-m", "C"]);
    await appliesAsGit("t083-m2e", repo, APPLY(w), ["t", "p"]);
  }, TIMEOUT_MS);

  caseTest(T083, "FR-014 and research.md R18 M2-b: after git rm --cached p, W and U both hold `p`, and HEAD tracks `p`; Git's own apply on a copy changes `t` and then refuses to restore `p`; Apply and Pop refuse with UNTRACKED_IN_WAY p; no step starts and every byte stays", SHELL, async () => {
    const repo = pBase("t083-m2f");
    git(repo, ["rm", "-q", "--cached", "--", "p"]);
    write(repo, "t", "t-W\n");
    const w = pushU(repo);
    const before = state(repo);
    const c = copy(repo);
    oracleApply(c, w, true, NON_ZERO);
    expect(state(c).files["t"] !== before.files["t"]).toBe(true);
    await refuses("t083-m2f", repo, [APPLY(w), POP(w)], inTheWay(["p"]));
  }, TIMEOUT_MS);

  // Research.md R18 M2-g known limit: a folder at a U path stays in the way, also when the merge empties it. An exact rule needs every untracked, ignored, and empty folder below it.
  caseTest(T083, "FR-014 and research.md R18 M2-g: W deletes `k/y` and U holds the file `k`; Git's own apply on a copy works, but Apply and Pop refuse with UNTRACKED_IN_WAY k (known limit); no step starts and every byte stays", SHELL, async () => {
    const repo = m2Base("t083-m2g");
    git(repo, ["rm", "-q", "-r", "--", "k"]);
    write(repo, "k", "k-file\n");
    write(repo, "t", "t-W\n");
    const w = pushU(repo);
    const c = copy(repo);
    oracleApply(c, w, true);
    expect("k" in state(c).files).toBe(true);
    await refuses("t083-m2g", repo, [APPLY(w), POP(w)], inTheWay(["k"]));
  }, TIMEOUT_MS);

  // Contract §6 "File facts": a U path that the channel cannot carry as worktree components refuses. Both path rule sets reject `..`.
  caseTest(T083, "FR-014 and contract §6: U holds an entry named `..`; Git's own apply on a copy changes `t.txt` and then refuses the name; Apply and Pop refuse with WORKBENCH_UNAVAILABLE path; no step starts and every byte stays", SHELL, async () => {
    const repo = base("t083-path");
    const h = gitText(repo, ["rev-parse", "HEAD"]).trim();
    // git-update-index(1) refuses the name `..`, so mktree(1) builds the U tree.
    const tu = gitText(repo, ["mktree", "-z"], { input: Buffer.from(`100644 blob ${blob(repo, "u\n")}\t..\0`) }).trim();
    const { w } = storeEntry(repo, h, { w: changes(repo, "t.txt", "t local\n"), u: tu });
    const before = state(repo);
    const c = copy(repo);
    oracleApply(c, w, true, NON_ZERO);
    expect(state(c).files["t.txt"] !== before.files["t.txt"]).toBe(true);
    await refuses("t083-path", repo, [APPLY(w), POP(w)], unavailable("path"));
  }, TIMEOUT_MS);

  // Plan.md D8 step 4 (decision 2026-12-05, O-28): the drop at position 0 removed an entry that no read saw.
  caseTest(T083, "plan.md D8 step 4 and research.md R18 L2: another writer pushes an entry at the before-drop seam, so the Pop drop at position 0 removes it and the reviewed entry stays; the run gives failed-with-effects with kept-stash-changed and an empty removed list, as Git's own steps on a copy", SHELL, async () => {
    let writer: (() => void) | null = null;
    await withService(
      {
        name: "t083-l2a",
        stashCheckpoint: () => {
          writer?.();
          writer = null;
        },
      },
      async (service) => {
        const repo = base("t083-l2a");
        const h = gitText(repo, ["rev-parse", "HEAD"]).trim();
        // R: an entry with no change, so the apply changes no byte and no index entry.
        const { w } = storeEntry(repo, h, {}, "no change");
        const other = (at: string) => {
          write(at, "z.txt", "z\n");
          git(at, ["stash", "push", "--quiet", "--include-untracked", "-m", "N"]);
        };
        const c = copy(repo);
        oracleApply(c, w, true);
        other(c);
        git(c, ["--no-replace-objects", "stash", "drop", "--quiet", "refs/stash@{0}"]);
        expect(stashOids(c)).toEqual([w]);
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, POP(w));
        writer = () => other(repo);
        const from = service.runner.calls.length;
        const response = await runApply(service, r, rv.workbenchToken);
        expect({ ...outcome(response), result: response.result }).toEqual({
          ...WITH_EFFECTS,
          result: { action: "stash-pop", stash: { oid: w, state: "kept-stash-changed" }, changed: NONE, conflicted: NONE, retryWithoutIndex: false, removed: [] },
        });
        expect(steps(service, from)).toEqual([applyArgs(w, true), dropArgs(0)]);
        expect(state(repo)).toEqual(state(c));
      },
    );
  }, TIMEOUT_MS);
});

// T096 fixture (local scratch index-loss.test.ts): I stages `a.txt`, and W changes `b.txt`. Then the local index state:
// `MM` stages `b.txt` and changes it again; `M.` stages `t.txt`, which the entry does not touch; `none` keeps the index at HEAD.
function stagedEntry(name: string, local: "MM" | "M." | "none"): { repo: string; w: string } {
  const repo = base(name);
  write(repo, "a.txt", "aI\n");
  git(repo, ["add", "--", "a.txt"]);
  write(repo, "b.txt", "bW\n");
  git(repo, ["stash", "push", "--quiet", "-m", "entry"]);
  const [w] = stashOids(repo) as [string];
  if (local === "MM") {
    write(repo, "b.txt", "bS\n");
    git(repo, ["add", "--", "b.txt"]);
    write(repo, "b.txt", "bW2\n");
  }
  if (local === "M.") {
    write(repo, "t.txt", "tS\n");
    git(repo, ["add", "--", "t.txt"]);
  }
  return { repo, w };
}
const stagedPaths = (repo: string) => gitText(repo, ["diff", "--cached", "--name-only", "-z"]).split("\0").slice(0, -1);
const STAGED = unavailable("staged-changes");
const KINDS = [["mm", "MM"], ["m", "M."]] as const;

describe("stash apply and pop: staged changes with Restore staged changes (T096)", () => {
  // Plan.md D15 control mutation 49 (remove the step 8 check) turns this case red.
  caseTest(T096, "FR-015 and plan.md D6 step 8: with Restore staged changes, an MM file and an M. file that the entry does not touch refuse Apply and Pop with staged-changes; Git's own apply --index on a copy resets the index to HEAD and exits non-zero; no step starts and every byte stays", SHELL, async () => {
    for (const [name, local] of KINDS) {
      const { repo, w } = stagedEntry(`t096-refuse-${name}`, local);
      const c = copy(repo);
      oracleApply(c, w, true, NON_ZERO);
      expect({ local, staged: stagedPaths(c) }).toEqual({ local, staged: [] });
      await refuses(`t096-refuse-${name}`, repo, [APPLY(w), POP(w)], STAGED);
      expect({ local, staged: stagedPaths(repo) }).toEqual({ local, staged: [local === "MM" ? "b.txt" : "t.txt"] });
    }
  }, TIMEOUT_MS);

  caseTest(T096, "FR-015: without Restore staged changes, the MM fixture makes Git refuse with nothing changed and the M. fixture applies; Apply and Pop equal Git's own apply on a copy", SHELL, async () => {
    for (const action of ["stash-apply", "stash-pop"] as const) {
      const m = stagedEntry(`t096-plain-m-${action}`, "M.");
      await appliesAsGit(`t096-plain-m-${action}`, m.repo, { action, stash: m.w, restoreIndex: false }, ["a.txt", "b.txt"]);
      expect({ action, staged: stagedPaths(m.repo) }).toEqual({ action, staged: ["t.txt"] });
      const { repo, w } = stagedEntry(`t096-plain-mm-${action}`, "MM");
      const before = state(repo);
      const c = copy(repo);
      oracleApply(c, w, false, NON_ZERO);
      expect(state(c)).toEqual(before);
      await withService({ name: `t096-plain-mm-${action}` }, async (service) => {
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, { action, stash: w, restoreIndex: false });
        const from = service.runner.calls.length;
        const response = await runApply(service, r, rv.workbenchToken);
        expect({ action, ...outcome(response), result: response.result }).toEqual({
          action,
          ...GIT_FAILED,
          result: { action, stash: { oid: w, state: "kept-failed-apply" }, changed: NONE, conflicted: NONE, retryWithoutIndex: false, ...(action === "stash-pop" ? { removed: [] } : {}), outputTail: expect.any(String) },
        });
        expect({ action, steps: steps(service, from) }).toEqual({ action, steps: [applyArgs(w, false)] });
      });
      expect({ action, state: state(repo) }).toEqual({ action, state: before });
    }
  }, TIMEOUT_MS);

  caseTest(T096, "FR-015 and plan.md D6 step 8: an entry whose I equals H, and an index whose tree equals I, apply with Restore staged changes as Git's own apply --index on a copy (exit 0); the staged files stay staged", SHELL, async () => {
    for (const action of ["stash-apply", "stash-pop"] as const) {
      // I equals H: the entry holds only a working change of `a.txt`.
      const same = base(`t096-ib-${action}`);
      write(same, "a.txt", "aW\n");
      git(same, ["stash", "push", "--quiet", "-m", "entry"]);
      const [w] = stashOids(same) as [string];
      write(same, "b.txt", "bS\n");
      git(same, ["add", "--", "b.txt"]);
      write(same, "b.txt", "bW2\n");
      write(same, "t.txt", "tS\n");
      git(same, ["add", "--", "t.txt"]);
      await appliesAsGit(`t096-ib-${action}`, same, { action, stash: w, restoreIndex: true }, ["a.txt"]);
      expect({ action, staged: stagedPaths(same) }).toEqual({ action, staged: ["b.txt", "t.txt"] });
      // The index tree equals the tree of I: `a.txt` is staged as in I and then changed again.
      const equal = stagedEntry(`t096-it-${action}`, "none");
      write(equal.repo, "a.txt", "aI\n");
      git(equal.repo, ["add", "--", "a.txt"]);
      write(equal.repo, "a.txt", "aW2\n");
      await appliesAsGit(`t096-it-${action}`, equal.repo, { action, stash: equal.w, restoreIndex: true }, ["b.txt"]);
      expect({ action, staged: stagedPaths(equal.repo) }).toEqual({ action, staged: ["a.txt"] });
    }
  }, TIMEOUT_MS);

  // Git's write-tree skips an intent-to-add entry, and status shows it as `.A`. The step 8 read passes `--ita-invisible-in-index`; without it the second case refuses.
  caseTest(T096, "FR-015 and plan.md D6 step 8: an intent-to-add entry alone applies as Git's own apply --index on a copy; with a staged file equal to I, the review passes and the run equals Git, which refuses with nothing changed and offers the retry", SHELL, async () => {
    const alone = stagedEntry("t096-ita-alone", "none");
    write(alone.repo, "n.txt", "n\n");
    git(alone.repo, ["add", "-N", "--", "n.txt"]);
    await appliesAsGit("t096-ita-alone", alone.repo, APPLY(alone.w), ["a.txt", "b.txt", "n.txt"]);
    const { repo, w } = stagedEntry("t096-ita-equal", "none");
    write(repo, "a.txt", "aI\n");
    git(repo, ["add", "--", "a.txt"]);
    write(repo, "n.txt", "n\n");
    git(repo, ["add", "-N", "--", "n.txt"]);
    const before = state(repo);
    const c = copy(repo);
    oracleApply(c, w, true, NON_ZERO);
    expect(state(c)).toEqual(before);
    await withService({ name: "t096-ita-equal" }, async (service) => {
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, APPLY(w));
      const from = service.runner.calls.length;
      const response = await runApply(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({
        ...GIT_FAILED,
        result: { action: "stash-apply", stash: { oid: w, state: "kept-failed-apply" }, changed: NONE, conflicted: NONE, retryWithoutIndex: true, outputTail: expect.any(String) },
      });
      expect(steps(service, from)).toEqual([applyArgs(w, true)]);
    });
    expect(state(repo)).toEqual(before);
  }, TIMEOUT_MS);

  // The status digest of the bound also changes, so this case stays green under control mutation 49. The fresh review shows the step 8 refusal.
  caseTest(T096, "FR-015 and plan.md D2: a file staged after a review with a clean index stops the run with STALE_REVIEW stash-changed; no step starts, every byte stays, and a fresh review refuses with staged-changes", SHELL, () =>
    withService({ name: "t096-run" }, async (service) => {
      const { repo, w } = stagedEntry("t096-run", "none");
      const r = await approved(service, repo);
      const tokens = [] as [string, string][];
      for (const payload of [APPLY(w), POP(w)]) tokens.push([payload.action, (await reviewed(service, r, payload)).workbenchToken]);
      write(repo, "t.txt", "tS\n");
      git(repo, ["add", "--", "t.txt"]);
      const before = state(repo);
      const from = service.runner.calls.length;
      for (const [action, token] of tokens) expect({ action, ...refusal(await runApply(service, r, token)) }).toEqual({ action, state: "failed", code: "STALE_REVIEW", result: { action, reason: "stash-changed" } });
      expect(steps(service, from)).toEqual([]);
      for (const payload of [APPLY(w), POP(w)]) expect({ payload, ...refusal(await review(service, r, payload)) }).toEqual({ payload, ...STAGED });
      expect(state(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );
});

// ---- T103: the plan.md D6 read waves keep the refusal order ----

type Call = { operationId: string; arguments: readonly string[] };
const has = (c: { arguments: readonly string[] }, ...words: string[]) => c.arguments.join("\0").includes(words.join("\0"));
// Plan.md D6 wave A: the step 1 list read, the step 4 index read (`indexStageArgs`), and the step 7 status read (`stashApplyStatusArgs`).
const isListRead = (c: Call) => has(c, "log", "-g");
const isIndexRead = (c: Call) => has(c, "ls-files", "--stage", "-z");
const isApplyStatus = (c: Call) => has(c, "status", "--porcelain=v2", "-z", "--no-show-stash", "--untracked-files=all");
// Plan.md D6 wave B: the step 3 tree read (`stashTreesArgs`), the walk, and the listings.
const isTreeRead = (c: Call) => has(c, "cat-file", "--batch-command", "-Z");
const isWalk = (c: Call) => has(c, "rev-list", "--objects", "--no-object-names", "--missing=print");
const isListing = (c: Call) => has(c, "diff-tree") || has(c, "diff-index", "--cached") || has(c, "ls-tree") || has(c, "ls-files", "-z", "-v");
const unmerge = (repo: string) => {
  const blob = gitText(repo, ["rev-parse", "HEAD:f.txt"]).trim();
  git(repo, ["update-index", "--index-info"], { input: Buffer.from(`0 ${"0".repeat(40)}\tf.txt\n100644 ${blob} 1\tf.txt\n100644 ${blob} 2\tf.txt\n100644 ${blob} 3\tf.txt\n`) });
};

// Calls `record` at the exit of each review call that `at` accepts. The exit barrier holds no call.
function atExitOf(service: Parameters<typeof run>[0], at: (c: Call) => boolean, record: (requested: Call[]) => void): () => void {
  const from = service.runner.calls.length;
  return service.runner.holdExit((call) => {
    if (at(call)) record(service.runner.calls.slice(from).filter((c) => c.operationId === call.operationId));
    return false;
  });
}

// Holds the exit of the first review call that `held` accepts until `ready` accepts the requested calls. An `until` timeout throws, so the case fails as a harness error.
async function requestedWhileHeld(service: Parameters<typeof run>[0], r: RegistrationResult, payload: object, held: (c: Call) => boolean, ready: (requested: Call[]) => boolean, what: string) {
  const from = service.runner.calls.length;
  const release = service.runner.holdExit(once(held));
  const pending = review(service, r, payload);
  // After an `until` timeout, the service dispose rejects `pending`. The handler keeps the `until` error as the reported failure.
  pending.catch(() => {});
  try {
    await until(() => ready(service.runner.calls.slice(from)), what);
  } finally {
    release();
  }
  return pending;
}

describe("stash apply read waves (T103)", () => {
  caseTest("T103", "plan.md D6 wave A: the step 7 status read and the step 4 index read exist at the exit of the log -g read; the plan equals today's plan", SHELL, () =>
    withService({ name: "t103-wave-a" }, async (service) => {
      const repo = stashed("t103-wave-a", ["entry"]);
      const [w] = stashOids(repo) as [string];
      const r = await approved(service, repo);
      const atExit: { status: boolean; index: boolean }[] = [];
      const release = atExitOf(service, isListRead, (requested) => atExit.push({ status: requested.some(isApplyStatus), index: requested.some(isIndexRead) }));
      const rv = await reviewed(service, r, APPLY(w)).finally(release);
      expect({ atExit, plan: rv.plan }).toEqual({ atExit: [{ status: true, index: true }], plan: { selector: "stash@{0}", message: "On main: entry", localChanges: false } });
    }),
    TIMEOUT_MS,
  );

  // T121: the listings wait for the step 4 index read, and the tree read only for the log -g read. So the case holds the tree read exit.
  caseTest("T103", "plan.md D6 wave B: the walk and the L1 listing are requested while the exit of the step 3 tree read waits; the plan equals today's plan", SHELL, () =>
    withService({ name: "t103-wave-b" }, async (service) => {
      const repo = stashed("t103-wave-b", ["entry"]);
      const [w] = stashOids(repo) as [string];
      const h = gitText(repo, ["rev-parse", "HEAD"]).trim();
      const r = await approved(service, repo);
      const isL1 = (c: Call) => has(c, "diff-tree", "-r", "-z", "--no-renames", "--raw", "--ignore-submodules=dirty", h, w);
      // The first `cat-file` read of the review is the tree read. The blob check comes after the listings.
      const response = await requestedWhileHeld(service, r, APPLY(w), isTreeRead, (requested) => requested.some(isWalk) && requested.some(isL1), "the walk and the L1 listing while the tree read exit waits");
      expect({ ...outcome(response), plan: response.result?.plan }).toEqual({ ...SUCCEEDED, plan: { selector: "stash@{0}", message: "On main: entry", localChanges: false } });
    }),
    TIMEOUT_MS,
  );

  // Plan.md D15 control mutation 60 (check step 4 before the step 3 object reads) turns this case red.
  caseTest("T103", "plan.md D6 steps 3 and 4: a missing W tree plus an unmerged entry gives UNKNOWN_TARGET missing-object for Apply and Pop; the index read was requested; no step starts and every byte stays", SHELL, () =>
    withService({ name: "t103-missing-conflicted" }, async (service) => {
      const repo = stashed("t103-missing-conflicted", ["entry"]);
      const [w] = stashOids(repo) as [string];
      const tree = gitText(repo, ["rev-parse", `${w}^{tree}`]).trim();
      rmSync(gitPathOf(repo, `objects/${tree.slice(0, 2)}/${tree.slice(2)}`));
      expectMissing(repo, tree);
      unmerge(repo);
      const before = state(repo);
      const r = await approved(service, repo);
      for (const payload of [APPLY(w), POP(w)]) {
        const from = service.runner.calls.length;
        expect({ action: payload.action, ...refusal(await review(service, r, payload)) }).toEqual({ action: payload.action, ...MISSING });
        expect({ action: payload.action, index: service.runner.calls.slice(from).filter(isIndexRead).length, steps: steps(service, from) }).toEqual({ action: payload.action, index: 1, steps: [] });
      }
      expect(state(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  caseTest("T103", "plan.md D6 step 4: an unmerged entry starts no listing and gives CONFLICTED for Apply and Pop; the tree read and the walk run; no step starts and every byte stays", SHELL, () =>
    withService({ name: "t103-conflicted" }, async (service) => {
      const repo = stashed("t103-conflicted", ["entry"]);
      const [w] = stashOids(repo) as [string];
      unmerge(repo);
      const before = state(repo);
      const r = await approved(service, repo);
      for (const payload of [APPLY(w), POP(w)]) {
        const from = service.runner.calls.length;
        expect({ action: payload.action, ...refusal(await review(service, r, payload)) }).toEqual({ action: payload.action, state: "failed", code: "CONFLICTED", result: { unmerged: 1 } });
        const calls = service.runner.calls.slice(from);
        expect({ action: payload.action, trees: calls.filter(isTreeRead).length, walk: calls.filter(isWalk).length, listings: calls.filter(isListing).length, steps: steps(service, from) }).toEqual({ action: payload.action, trees: 1, walk: 1, listings: 0, steps: [] });
      }
      expect(state(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );
});

// ---- T121: the B3 review runs the HEAD capture with the action reads, and wave B with the step 7 status read ----

const DROP = (stash: string) => ({ action: "stash-drop", stash });
// Contract Δ3 HEAD capture (`headTargetArgs`).
const isHeadTarget = (c: Call) => has(c, "symbolic-ref", "-q", "HEAD");
// Contract Δ3 HEAD capture (`headOidArgs`).
const isHeadOid = (c: Call) => has(c, "rev-parse", "--verify", "-q", "HEAD");
const ENTRY = { selector: "stash@{0}", message: "On main: entry" };

describe("stash review overlap (T121)", () => {
  caseTest("T121", "B3: the log -g read of Apply, Pop, and Drop is requested while the exit of the HEAD capture symbolic-ref waits; the plan equals today's plan", SHELL, () =>
    withService({ name: "t121-head" }, async (service) => {
      const repo = stashed("t121-head", ["entry"]);
      const [w] = stashOids(repo) as [string];
      const r = await approved(service, repo);
      for (const [payload, plan] of [[APPLY(w), { ...ENTRY, localChanges: false }], [POP(w), { ...ENTRY, localChanges: false }], [DROP(w), ENTRY]] as const) {
        const response = await requestedWhileHeld(service, r, payload, isHeadTarget, (requested) => requested.some(isListRead), `${payload.action}: log -g while the symbolic-ref exit waits`);
        expect({ action: payload.action, ...outcome(response), plan: response.result?.plan }).toEqual({ action: payload.action, ...SUCCEEDED, plan });
      }
    }),
    TIMEOUT_MS,
  );

  caseTest("T121", "B3: the wave B diff-tree H W of Apply and Pop is requested while the exit of the step 7 status read waits; the plan equals today's plan", SHELL, () =>
    withService({ name: "t121-wave-b" }, async (service) => {
      const repo = stashed("t121-wave-b", ["entry"]);
      const [w] = stashOids(repo) as [string];
      const h = gitText(repo, ["rev-parse", "HEAD"]).trim();
      const r = await approved(service, repo);
      const isL1 = (c: Call) => has(c, "diff-tree", "-r", "-z", "--no-renames", "--raw", "--ignore-submodules=dirty", h, w);
      for (const payload of [APPLY(w), POP(w)]) {
        const response = await requestedWhileHeld(service, r, payload, isApplyStatus, (requested) => requested.some(isL1), `${payload.action}: diff-tree H W while the status exit waits`);
        expect({ action: payload.action, ...outcome(response), plan: response.result?.plan }).toEqual({ action: payload.action, ...SUCCEEDED, plan: { ...ENTRY, localChanges: false } });
      }
    }),
    TIMEOUT_MS,
  );

  // Plan.md D4: a deadline decides first. The HEAD capture decides before the observation (handler double).
  // A thrown review also gives GIT_FAILED, so the HEAD capture gets a non-ref name and gives MALFORMED_GIT_OUTPUT.
  caseTest("T121", "B3: a rejected observation of an alone handler gives the HEAD capture MALFORMED_GIT_OUTPUT, and with a HEAD capture deadline gives DEADLINE; the review does not throw", SHELL, () =>
    withService({ name: "t121-rejected" }, async (service) => {
      const repo = stashed("t121-rejected", ["entry"]);
      const [w] = stashOids(repo) as [string];
      const r = await approved(service, repo);
      let observed = 0;
      const restore = registerWorkbenchAction<"stash-apply", Record<string, never>>("stash-apply", {
        alone: true,
        observe: async () => {
          observed += 1;
          throw new Error("observation double");
        },
        started: () => "stash-apply",
        run: async () => {
          throw new Error("no run expected");
        },
      });
      try {
        service.runner.inject.stdout = (call) => (isHeadTarget(call) ? Buffer.from("not a ref\n") : undefined);
        const failed = await review(service, r, APPLY(w));
        service.runner.inject.stdout = undefined;
        const release = siblingDeadline(service, isHeadTarget, isHeadOid);
        const expired = await review(service, r, APPLY(w)).finally(release);
        expect({ failed: outcome(failed), expired: outcome(expired), observed }).toEqual({ failed: { state: "failed", code: "MALFORMED_GIT_OUTPUT" }, expired: { state: "failed", code: "DEADLINE" }, observed: 2 });
      } finally {
        service.runner.inject.stdout = undefined;
        restore();
      }
    }),
    TIMEOUT_MS,
  );
});
