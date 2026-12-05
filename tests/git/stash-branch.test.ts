// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T043: `reviewWorkbench` and `runWorkbench` with action `stash-branch` (spec US5, FR-014, FR-020, FR-023 to FR-025, FR-037, plan.md D7, D8, D11, data-model §6 to §9).
// The oracle is Git's own `stash branch` on a copy, or the D7 steps with their argv on a copy. Each oracle check runs before the service call.

import { describe, expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { RunWorkbenchResult } from "../../src/contracts/envelope";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { git, gitText, until, withService } from "./hunk-harness";
import { caseTest, type Capability, type RegistrationResult, type Service } from "./service-harness";
import { approved, copyOf, dropArgs, NON_ZERO, outcome, push, refusal, removedItem, review, reviewed, run, stashed, stashOids, stateOf, steps, SUCCEEDED, unavailable, WITH_EFFECTS } from "./stash-harness";

for (const module of ["stash", "workbench-review", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T043";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 300_000;
const DIFFERING = { state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS" };
const NAME = "nb";
const REF = `refs/heads/${NAME}`;
const BRANCH = (stash: string, name = NAME) => ({ action: "stash-branch", stash, name });
// Plan.md D7 steps: the 004 `createSwitchArgs` checkout, then the D6 apply with `--index`. git(1) `-c` sets a value for this command only.
const checkoutArgs = (start: string) => ["--no-lazy-fetch", "checkout", "--no-recurse-submodules", "-b", NAME, start, "--"];
const applyArgs = (oid: string) => ["--no-lazy-fetch", "--no-replace-objects", "-c", "submodule.recurse=false", "stash", "apply", "--quiet", "--index", oid];
const listed = (paths: string[]) => ({ count: paths.length, paths });
const NONE = listed([]);
const onBranch = (oid: string) => ({ state: "branch", target: REF, oid });

interface BranchRun {
  action: string;
  head: unknown;
  refs: { ref: string }[];
  stash: { oid: string; state: string };
  changed: { count: number; paths: string[] };
  conflicted: { count: number; paths: string[] };
  removed: { oid: string; command: string | null }[];
  outputTail?: string;
}

const write = (repo: string, path: string, text: string) => {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
};
const head = (repo: string) => gitText(repo, ["rev-parse", "HEAD"]).trim();
const subHead = (repo: string) => head(join(repo, "sub"));

let builds = 0;
// One commit H with `a.txt`, `f.txt`, `g.txt`, `s.txt`, and `t.txt`.
function base(name: string): string {
  const repo = join(fixtureDir(`${name}-${++builds}`), "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  const paths = ["a.txt", "f.txt", "g.txt", "s.txt", "t.txt"];
  for (const path of paths) write(repo, path, `${path[0]}\n`);
  git(repo, ["add", "--", ...paths]);
  git(repo, ["commit", "-q", "--no-verify", "-m", "H"]);
  return repo;
}

// A copy with a fresh index stat cache in the superproject and, with `sub`, in the submodule (research.md probe run 2 method).
function copy(repo: string, sub = false): string {
  const c = copyOf(repo);
  for (const at of sub ? [c, join(c, "sub")] : [c]) git(at, ["update-index", "-q", "--refresh"], { allowExit: [0, 1] });
  return c;
}

// Plan.md D15 oracle plus the symbolic HEAD and every ref. `nested: false` leaves out the files below a nested `.git` folder.
function full(repo: string, nested = true) {
  const s = stateOf(repo);
  return {
    ...s,
    files: nested ? s.files : Object.fromEntries(Object.entries(s.files).filter(([path]) => !path.includes("/.git/"))),
    symbolic: gitText(repo, ["symbolic-ref", "-q", "HEAD"], { allowExit: [0, 1] }).trim(),
    refs: gitText(repo, ["for-each-ref", "--format=%(refname) %(objectname)"]),
  };
}

const runBranch = (service: Service, r: RegistrationResult, token: string) => run<BranchRun>(service, r, token);
const isCheckout = (call: { arguments: readonly string[] }) => call.arguments[1] === "checkout";
const isApply = (call: { arguments: readonly string[] }) => call.arguments.includes("stash") && call.arguments.includes("apply");

// Starts the run, holds the first step that `match` accepts, runs `between`, then releases that step.
async function heldRun(service: Service, r: RegistrationResult, token: string, match: (call: { arguments: readonly string[] }) => boolean, between: () => void) {
  const release = service.runner.holdStart(match);
  const requestId = service.send("runWorkbench", { workbenchToken: token, start: true }, { repositoryId: r.repositoryId });
  try {
    await until(() => service.runner.calls.some(match), "held step");
    between();
  } finally {
    release();
  }
  const response = await service.response<BranchRun>(requestId);
  expect(RunWorkbenchResult.safeParse(response.result).success).toBe(true);
  return response;
}

// H holds `g.txt`, and HEAD, one commit past H, deletes it. The entry changes `a.txt`.
function deletedAtHead(name: string): { repo: string; w: string; h: string; h2: string } {
  const repo = base(name);
  write(repo, "a.txt", "stash\n");
  git(repo, ["stash", "push", "--quiet", "-m", "entry"]);
  const [w] = stashOids(repo) as [string];
  const h = head(repo);
  git(repo, ["rm", "-q", "--", "g.txt"]);
  git(repo, ["commit", "-q", "--no-verify", "-m", "H2"]);
  return { repo, w, h, h2: head(repo) };
}

// Research.md R4d: H records `sub` at s1. HEAD, one commit past H, records s2 with the checkout at s2. The entry W has parent H and one change of `f.txt`.
function gitlinkAtHead(name: string): { repo: string; s1: string; s2: string; w: string; h: string } {
  const root = fixtureDir(`${name}-${++builds}`);
  const src = join(root, "subsrc");
  mkdirSync(src, { recursive: true });
  git(src, ["init", "-q", "-b", "main"]);
  write(src, "s.txt", "1\n");
  git(src, ["add", "--", "s.txt"]);
  git(src, ["commit", "-q", "--no-verify", "-m", "s1"]);
  const s1 = head(src);
  write(src, "s.txt", "2\n");
  git(src, ["commit", "-q", "--no-verify", "-am", "s2"]);
  const s2 = head(src);
  const repo = join(root, "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  write(repo, ".gitmodules", `[submodule "sub"]\n\tpath = sub\n\turl = ${src.replaceAll("\\", "/")}\n`);
  write(repo, "f.txt", "f\n");
  git(repo, ["add", "--", ".gitmodules", "f.txt"]);
  git(repo, ["update-index", "--add", "--cacheinfo", `160000,${s1},sub`]);
  git(repo, ["commit", "-q", "--no-verify", "-m", "H"]);
  const h = head(repo);
  git(root, ["clone", "-q", "--no-checkout", "--", src, join(repo, "sub")]);
  git(join(repo, "sub"), ["checkout", "-q", "--detach", s1]);
  git(repo, ["submodule", "init"]);
  write(repo, "f.txt", "f local\n");
  git(repo, ["stash", "push", "--quiet", "-m", "entry"]);
  const w = stashOids(repo)[0]!;
  git(join(repo, "sub"), ["checkout", "-q", "--detach", s2]);
  git(repo, ["add", "--", "sub"]);
  git(repo, ["commit", "-q", "--no-verify", "-m", "H2"]);
  git(repo, ["config", "submodule.recurse", "true"]);
  return { repo, s1, s2, w, h };
}

describe("create branch from stash (T043)", () => {
  // T049 control mutation (the apply without `--index`) turns this case red on the index.
  caseTest(TASK, "US5.1, FR-024 and research.md R11: from a clean tree with the entry at stash@{1}, Create branch equals Git's own `stash branch <name> <oid>` on a copy in HEAD, the branch, the index, and the working bytes; the list lacks the entry, as Git's own drop at its position; the plan names the entry and H", SHELL, () =>
    withService({ name: "t043-clean" }, async (service) => {
      const repo = base("t043-clean");
      write(repo, "s.txt", "s staged\n");
      git(repo, ["add", "--", "s.txt"]);
      write(repo, "t.txt", "t local\n");
      git(repo, ["stash", "push", "--quiet", "-m", "reviewed"]);
      const [w] = stashOids(repo) as [string];
      const h = head(repo);
      const newer = push(repo, "newer");
      write(repo, "a.txt", "a2\n");
      git(repo, ["commit", "-q", "--no-verify", "-am", "H2"]);
      expect(stashOids(repo)).toEqual([newer, w]);
      // Research.md R11: Git's own `stash branch` with an object ID removes no entry, so the copy drops it at its position.
      const c = copy(repo);
      git(c, ["stash", "branch", NAME, w]);
      expect(stashOids(c)).toEqual([newer, w]);
      git(c, ["--no-replace-objects", "stash", "drop", "--quiet", "refs/stash@{1}"]);
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, BRANCH(w));
      expect(rv.plan).toEqual({ selector: "stash@{1}", message: "On main: reviewed", start: h });
      const from = service.runner.calls.length;
      const response = await runBranch(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({
        ...SUCCEEDED,
        result: { action: "stash-branch", head: onBranch(h), refs: [{ ref: REF }], stash: { oid: w, state: "dropped" }, changed: listed(["s.txt", "t.txt"]), conflicted: NONE, removed: [removedItem(r, w)] },
      });
      expect(full(repo)).toEqual(full(c));
      expect(steps(service, from)).toEqual([checkoutArgs(h), applyArgs(w), dropArgs(1)]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "FR-023 and US5.2: an existing branch name refuses with name-exists before any step; Git's own `stash branch` with that name fails on a copy and changes nothing", SHELL, () =>
    withService({ name: "t043-name" }, async (service) => {
      const repo = stashed("t043-name", ["entry"]);
      const [w] = stashOids(repo) as [string];
      git(repo, ["branch", "taken"]);
      const before = full(repo);
      const c = copy(repo);
      git(c, ["stash", "branch", "taken", w], { allowExit: NON_ZERO });
      expect(full(c)).toEqual(before);
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      expect(refusal(await review(service, r, BRANCH(w, "taken")))).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "name-exists", ref: "refs/heads/taken" } });
      expect(steps(service, from)).toEqual([]);
      expect(full(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "FR-025, U-5 and O-14: an untracked file alone passes the review; a tracked edit refuses with local-changes, while Git's own `stash branch` on a copy switches and then fails; a gitlink-only change refuses with local-changes", SHELL, async () => {
    await withService({ name: "t043-local" }, async (service) => {
      const repo = base("t043-local");
      write(repo, "t.txt", "t stash\n");
      git(repo, ["stash", "push", "--quiet", "-m", "entry"]);
      const [w] = stashOids(repo) as [string];
      const h = head(repo);
      const r = await approved(service, repo);
      write(repo, "x.txt", "x\n");
      expect((await reviewed(service, r, BRANCH(w))).plan).toEqual({ selector: "stash@{0}", message: "On main: entry", start: h });
      write(repo, "t.txt", "t local\n");
      const before = full(repo);
      // Git carries the edit across the checkout, then refuses the apply on the new branch.
      const c = copy(repo);
      git(c, ["stash", "branch", NAME, w], { allowExit: NON_ZERO });
      const after = full(c);
      expect({ symbolic: after.symbolic, list: stashOids(c), t: after.files["t.txt"] }).toEqual({ symbolic: REF, list: [w], t: before.files["t.txt"] });
      const from = service.runner.calls.length;
      expect(refusal(await review(service, r, BRANCH(w)))).toEqual(unavailable("local-changes"));
      expect(steps(service, from)).toEqual([]);
      expect(full(repo)).toEqual(before);
    });
    const f = gitlinkAtHead("t043-local-gitlink");
    git(join(f.repo, "sub"), ["checkout", "-q", "--detach", f.s1]);
    // Git reports the moved checkout as a tracked record of `sub`.
    expect(gitText(f.repo, ["status", "--porcelain=v2", "--untracked-files=no", "--ignore-submodules=dirty"])).toStartWith("1 .M SC.. 160000 160000 160000 ");
    const before = full(f.repo, false);
    await withService({ name: "t043-local-gitlink" }, async (service) => {
      const r = await approved(service, f.repo);
      const from = service.runner.calls.length;
      expect(refusal(await review(service, r, BRANCH(f.w)))).toEqual(unavailable("local-changes"));
      expect(steps(service, from)).toEqual([]);
    });
    expect(full(f.repo, false)).toEqual(before);
  }, TIMEOUT_MS);

  // Probe 1 (local scratch f015-wp5d): from a clean tracked tree at H, Git's apply cannot conflict, so another writer commits on the new branch while the apply waits.
  caseTest(TASK, "FR-024 and data-model §9: a commit on the new branch while the apply waits makes Git's apply conflict; the entry stays as kept-conflicts, no drop step starts, and the state equals the same steps on a copy", SHELL, () =>
    withService({ name: "t043-conflict" }, async (service) => {
      const repo = base("t043-conflict");
      write(repo, "a.txt", "stash\n");
      git(repo, ["stash", "push", "--quiet", "-m", "entry"]);
      const [w] = stashOids(repo) as [string];
      const h = head(repo);
      write(repo, "t.txt", "t2\n");
      git(repo, ["commit", "-q", "--no-verify", "-am", "H2"]);
      const other = (at: string) => {
        write(at, "a.txt", "external\n");
        git(at, ["commit", "-q", "--no-verify", "-am", "X"]);
      };
      const c = copy(repo);
      git(c, checkoutArgs(h));
      other(c);
      git(c, applyArgs(w), { allowExit: NON_ZERO });
      expect(gitText(c, ["ls-files", "-z", "--unmerged"]).split("\0").filter((x) => x !== "").length).toBe(3);
      const x = head(c);
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, BRANCH(w));
      const from = service.runner.calls.length;
      const response = await heldRun(service, r, rv.workbenchToken, isApply, () => other(repo));
      expect({ ...outcome(response), result: response.result }).toEqual({
        ...WITH_EFFECTS,
        result: { action: "stash-branch", head: onBranch(x), refs: [{ ref: REF }], stash: { oid: w, state: "kept-conflicts" }, changed: listed(["a.txt"]), conflicted: listed(["a.txt"]), removed: [], outputTail: expect.any(String) },
      });
      expect(full(repo)).toEqual(full(c));
      expect(steps(service, from)).toEqual([checkoutArgs(h), applyArgs(w)]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "FR-025 and plan.md D7: an untracked file at a path that the checkout writes refuses with UNTRACKED_IN_WAY; Git's own `stash branch` on a copy fails and changes nothing; no step starts and every byte stays", SHELL, () =>
    withService({ name: "t043-way" }, async (service) => {
      const f = deletedAtHead("t043-way");
      write(f.repo, "g.txt", "local\n");
      const before = full(f.repo);
      const c = copy(f.repo);
      git(c, ["stash", "branch", NAME, f.w], { allowExit: NON_ZERO });
      expect(full(c)).toEqual(before);
      const r = await approved(service, f.repo);
      const from = service.runner.calls.length;
      expect(refusal(await review(service, r, BRANCH(f.w)))).toEqual({ state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths: ["g.txt"], more: 0 } });
      expect(steps(service, from)).toEqual([]);
      expect(full(f.repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "data-model §9 and plan.md Texts N8a: an untracked file that appears in the way while the checkout waits makes Git's checkout fail; no apply starts, the entry stays as kept-failed-checkout, and the state equals Git's own checkout on a copy", SHELL, () =>
    withService({ name: "t043-checkout" }, async (service) => {
      const f = deletedAtHead("t043-checkout");
      const c = copy(f.repo);
      write(c, "g.txt", "local\n");
      const was = full(c);
      git(c, checkoutArgs(f.h), { allowExit: NON_ZERO });
      expect(full(c)).toEqual(was);
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, BRANCH(f.w));
      const from = service.runner.calls.length;
      const response = await heldRun(service, r, rv.workbenchToken, isCheckout, () => write(f.repo, "g.txt", "local\n"));
      expect({ ...outcome(response), result: response.result }).toEqual({
        ...WITH_EFFECTS,
        result: { action: "stash-branch", head: { state: "branch", target: "refs/heads/main", oid: f.h2 }, refs: [], stash: { oid: f.w, state: "kept-failed-checkout" }, changed: listed(["g.txt"]), conflicted: NONE, removed: [], outputTail: expect.any(String) },
      });
      expect(steps(service, from)).toEqual([checkoutArgs(f.h)]);
      expect(full(f.repo)).toEqual(full(c));
    }),
    TIMEOUT_MS,
  );

  // Probe 2 (local scratch f015-wp5d): Git switches, then refuses to overwrite the untracked file, and keeps the entry.
  caseTest(TASK, "data-model §9 and plan.md Texts N8b: an untracked file at a path that the entry adds passes the review; Git's apply then fails after the switch; the entry stays as kept-failed-apply, the new branch counts as an effect, and the state equals Git's own `stash branch` on a copy", SHELL, () =>
    withService({ name: "t043-apply" }, async (service) => {
      const repo = base("t043-apply");
      write(repo, "n.txt", "new\n");
      git(repo, ["add", "--", "n.txt"]);
      write(repo, "a.txt", "stash\n");
      git(repo, ["stash", "push", "--quiet", "-m", "entry"]);
      const [w] = stashOids(repo) as [string];
      const h = head(repo);
      write(repo, "n.txt", "local\n");
      const before = full(repo);
      const c = copy(repo);
      git(c, ["stash", "branch", NAME, w], { allowExit: NON_ZERO });
      const after = full(c);
      expect({ symbolic: after.symbolic, list: stashOids(c), files: after.files }).toEqual({ symbolic: REF, list: [w], files: before.files });
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, BRANCH(w));
      const from = service.runner.calls.length;
      const response = await runBranch(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({
        ...WITH_EFFECTS,
        result: { action: "stash-branch", head: onBranch(h), refs: [{ ref: REF }], stash: { oid: w, state: "kept-failed-apply" }, changed: NONE, conflicted: NONE, removed: [], outputTail: expect.any(String) },
      });
      expect(full(repo)).toEqual(full(c));
      expect(steps(service, from)).toEqual([checkoutArgs(h), applyArgs(w)]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "FR-037, plan.md D7, D11 and research.md R4d: with submodule.recurse=true and a gitlink at H that differs from HEAD, Git's own `stash branch` on a copy moves the submodule checkout; Create branch keeps it, as the D7 argv on a copy", SHELL, async () => {
    const f = gitlinkAtHead("t043-r4d");
    expect({ h: gitText(f.repo, ["rev-parse", `${f.h}:sub`]).trim(), head: gitText(f.repo, ["rev-parse", "HEAD:sub"]).trim(), sub: subHead(f.repo) }).toEqual({ h: f.s1, head: f.s2, sub: f.s2 });
    const [a, b] = [copy(f.repo, true), copy(f.repo, true)];
    git(a, ["stash", "branch", NAME, f.w]);
    expect(subHead(a)).toBe(f.s1);
    git(b, checkoutArgs(f.h));
    git(b, applyArgs(f.w));
    git(b, ["--no-replace-objects", "stash", "drop", "--quiet", "refs/stash@{0}"]);
    expect(subHead(b)).toBe(f.s2);
    await withService({ name: "t043-r4d" }, async (service) => {
      const r = await approved(service, f.repo);
      const rv = await reviewed(service, r, BRANCH(f.w));
      const from = service.runner.calls.length;
      const response = await runBranch(service, r, rv.workbenchToken);
      expect({ ...outcome(response), result: response.result }).toEqual({
        ...SUCCEEDED,
        result: { action: "stash-branch", head: onBranch(f.h), refs: [{ ref: REF }, { ref: "refs/stash" }], stash: { oid: f.w, state: "dropped" }, changed: listed(["f.txt", "sub"]), conflicted: NONE, removed: [removedItem(r, f.w)] },
      });
      expect(steps(service, from)).toEqual([checkoutArgs(f.h), applyArgs(f.w), dropArgs(0)]);
    });
    expect(subHead(f.repo)).toBe(f.s2);
    expect(full(f.repo, false)).toEqual(full(b, false));
  }, TIMEOUT_MS);

  // Plan.md D8 known limit: only a reviewed entry at position 1 or later gives the exact report, so the fixture puts it there.
  caseTest(TASK, "O-15, O-18 and plan.md D8: another entry stored at the before-drop seam makes the drop remove the entry above the reviewed one; the run gives differing effects with kept-stash-changed, that exact OID and its git stash store remedy, as the same steps on a copy", SHELL, async () => {
    const seen: string[] = [];
    let writer: (() => void) | null = null;
    await withService(
      {
        name: "t043-seam",
        stashCheckpoint: (step) => {
          seen.push(step);
          writer?.();
          writer = null;
        },
      },
      async (service) => {
        const repo = stashed("t043-seam", ["reviewed", "above"]);
        // N: a stash commit outside the list, which another writer stores at the seam.
        const n = push(repo, "newer");
        git(repo, ["stash", "drop", "--quiet", "refs/stash@{0}"]);
        const [above, target] = stashOids(repo) as [string, string];
        const h = head(repo);
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, BRANCH(target));
        expect(rv.plan).toEqual({ selector: "stash@{1}", message: "On main: reviewed", start: h });
        const c = copy(repo);
        git(c, checkoutArgs(h));
        git(c, applyArgs(target));
        git(c, ["stash", "store", "-m", "newer", n]);
        git(c, ["--no-replace-objects", "stash", "drop", "--quiet", "refs/stash@{1}"]);
        expect(stashOids(c)).toEqual([n, target]);
        writer = () => void git(repo, ["stash", "store", "-m", "newer", n]);
        const from = service.runner.calls.length;
        const response = await runBranch(service, r, rv.workbenchToken);
        expect(seen).toEqual(["before-drop"]);
        expect({ ...outcome(response), result: response.result }).toEqual({
          ...DIFFERING,
          result: { action: "stash-branch", head: onBranch(h), refs: [{ ref: REF }, { ref: "refs/stash" }], stash: { oid: target, state: "kept-stash-changed" }, changed: listed(["f.txt"]), conflicted: NONE, removed: [removedItem(r, above)] },
        });
        expect(steps(service, from)).toEqual([checkoutArgs(h), applyArgs(target), dropArgs(1)]);
        expect(full(repo)).toEqual(full(c));
      },
    );
  }, TIMEOUT_MS);

  caseTest(TASK, "data-model §9: a commit on the new branch at the before-drop seam moves HEAD off H; the drop removes the entry, and the run gives differing effects with the entry dropped, as the same steps on a copy", SHELL, async () => {
    let writer: (() => void) | null = null;
    await withService(
      {
        name: "t043-moved",
        stashCheckpoint: () => {
          writer?.();
          writer = null;
        },
      },
      async (service) => {
        const repo = stashed("t043-moved", ["entry"]);
        const [w] = stashOids(repo) as [string];
        const h = head(repo);
        const other = (at: string) => void git(at, ["commit", "-q", "--no-verify", "--allow-empty", "-m", "X"]);
        const c = copy(repo);
        git(c, checkoutArgs(h));
        git(c, applyArgs(w));
        other(c);
        git(c, ["--no-replace-objects", "stash", "drop", "--quiet", "refs/stash@{0}"]);
        const x = head(c);
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, BRANCH(w));
        writer = () => other(repo);
        const response = await runBranch(service, r, rv.workbenchToken);
        expect({ ...outcome(response), result: response.result }).toEqual({
          ...DIFFERING,
          result: { action: "stash-branch", head: onBranch(x), refs: [{ ref: REF }, { ref: "refs/stash" }], stash: { oid: w, state: "dropped" }, changed: listed(["f.txt"]), conflicted: NONE, removed: [removedItem(r, w)] },
        });
        expect(full(repo)).toEqual(full(c));
      },
    );
  }, TIMEOUT_MS);

  // Plan.md D7 gap: the in-the-way read compares HEAD with H, and an unborn HEAD has no commit. The review refuses, although Git's own `stash branch` works.
  caseTest(TASK, "plan.md D7 gap: with an unborn HEAD, the review refuses with unborn before any step; Git's own `stash branch` on a copy works from the orphan branch", SHELL, () =>
    withService({ name: "t043-unborn" }, async (service) => {
      const repo = stashed("t043-unborn", ["entry"]);
      const [w] = stashOids(repo) as [string];
      git(repo, ["switch", "-q", "--orphan", "orphan"]);
      const facts = (at: string) => ({ symbolic: gitText(at, ["symbolic-ref", "-q", "HEAD"]).trim(), index: gitText(at, ["ls-files", "-z", "--stage"]), list: stashOids(at), refs: gitText(at, ["for-each-ref", "--format=%(refname) %(objectname)"]) });
      const before = facts(repo);
      const c = copy(repo);
      git(c, ["stash", "branch", NAME, w]);
      expect({ symbolic: facts(c).symbolic, list: facts(c).list }).toEqual({ symbolic: REF, list: [w] });
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      expect(refusal(await review(service, r, BRANCH(w)))).toEqual(unavailable("unborn"));
      expect(steps(service, from)).toEqual([]);
      expect(facts(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );
});
