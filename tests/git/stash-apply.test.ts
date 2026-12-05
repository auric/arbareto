// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T041: `reviewWorkbench` and `runWorkbench` with actions `stash-apply` and `stash-pop` (SC-002, spec US3, FR-014 to FR-019, FR-032, FR-035, FR-036, FR-037, plan.md D6, D8, D11, data-model §6 to §9).
// The oracle is Git's own `stash apply` with the step argv on a copy, then `stash drop refs/stash@{n}` for Pop. Each oracle check runs before the service call.

import { describe, expect } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { git, gitPathOf, gitText, withService } from "./hunk-harness";
import { caseTest, type Capability, type RegistrationResult } from "./service-harness";
import { approved, copyOf, dropArgs, NON_ZERO, outcome, push, refusal, removedItem, review, reviewed, run, stashed, stashOids, stateOf, steps, SUCCEEDED, unavailable, WITH_EFFECTS } from "./stash-harness";

for (const module of ["stash", "workbench-review", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T041";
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

  // Plan.md D15 control mutation 3 (let Pop drop after an apply with unmerged entries) turns this case red.
  caseTest(TASK, "US3.3 and FR-017: a Pop with conflicts keeps the entry as kept-conflicts, runs no drop, and names the conflicted file, as Git's own apply on a copy", SHELL, () =>
    withService({ name: "t041-conflict" }, async (service) => {
      const repo = base("t041-conflict");
      write(repo, "a.txt", "stash\n");
      git(repo, ["stash", "push", "--quiet", "-m", "entry"]);
      const [w] = stashOids(repo) as [string];
      write(repo, "a.txt", "head\n");
      git(repo, ["commit", "-q", "--no-verify", "-am", "H2"]);
      const c = copy(repo);
      oracleApply(c, w, false, NON_ZERO);
      expect(gitText(c, ["ls-files", "-z", "--unmerged"]).split("\0").filter((x) => x !== "").length).toBe(3);
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, POP(w, false));
      const from = service.runner.calls.length;
      const response = await runApply(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({
        ...WITH_EFFECTS,
        result: { action: "stash-pop", stash: { oid: w, state: "kept-conflicts" }, changed: listed(["a.txt"]), conflicted: listed(["a.txt"]), retryWithoutIndex: false, removed: [], outputTail: expect.any(String) },
      });
      expect(steps(service, from)).toEqual([applyArgs(w, false)]);
      expect(state(repo)).toEqual(state(c));
      expect(stashOids(repo)).toEqual([w]);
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
});
