// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T043: `reviewWorkbench` and `runWorkbench` with action `stash-branch` (spec US5, FR-014, FR-020, FR-023 to FR-025, FR-037, plan.md D7, D8, D11, data-model §6 to §9).
// The oracle is Git's own `stash branch` on a copy, or the D7 steps with their argv on a copy. Each oracle check runs before the service call.

import { describe, expect } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { RunWorkbenchResult } from "../../src/contracts/envelope";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { git, gitText, until, withService } from "./hunk-harness";
import { caseTest, once, type Capability, type RegistrationResult, type Service } from "./service-harness";
import { workingFileDigests } from "./git-oracle";
import { approved, blob, committed, copyOf, dropArgs, expectMissing, NON_ZERO, outcome, partialClones, push, refusal, removedItem, review, reviewed, run, stashed, stashOids, stateOf, steps, storeEntry, SUCCEEDED, treeWith, unavailable, WITH_EFFECTS } from "./stash-harness";

for (const module of ["stash", "workbench-review", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T043";
const T083 = "T083";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 300_000;
const DIFFERING = { state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS" };
const NAME = "nb";
const REF = `refs/heads/${NAME}`;
// `name: null` is the 0.1.8 open review of the popover (T116).
const BRANCH = (stash: string, name: string | null = NAME) => ({ action: "stash-branch", stash, name });
// Plan.md D7 steps: the `createSwitchArgs` checkout without replace refs (research.md R18 G3), then the D6 apply with `--index`. git(1) `-c` sets a value for this command only.
const checkoutArgs = (start: string) => ["--no-lazy-fetch", "--no-replace-objects", "checkout", "--no-recurse-submodules", "-b", NAME, `${start}^{commit}`, "--"];
const applyArgs = (oid: string) => ["--no-lazy-fetch", "--no-replace-objects", "-c", "submodule.recurse=false", "stash", "apply", "--quiet", "--index", oid];
const listed = (paths: string[]) => ({ count: paths.length, paths });
const NONE = listed([]);
const onBranch = (oid: string) => ({ state: "branch", target: REF, oid });
const inTheWay = (paths: string[]) => ({ state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths, more: 0 } });
const MISSING = { state: "failed", code: "UNKNOWN_TARGET", result: { reason: "missing-object" } };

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

const runBranch = (service: Service, r: RegistrationResult, token: string, carried: object = {}) => run<BranchRun>(service, r, token, carried);
const isCheckout = (call: { arguments: readonly string[] }) => call.arguments.includes("checkout");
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
});

// ---- Feature 015 fix pass, test-first (T083, research.md R18) ----

// The run equals Git's own `stash branch <name> <oid>` on a copy, then Git's own drop at position 0 (research.md R11: the OID form removes no entry).
async function branchesAsGit(name: string, repo: string, w: string, changed: string[], gitOptions: string[] = []): Promise<void> {
  const h = gitText(repo, ["--no-replace-objects", "rev-parse", `${w}^1`]).trim();
  const c = copy(repo);
  git(c, [...gitOptions, "stash", "branch", NAME, w]);
  git(c, ["--no-replace-objects", "stash", "drop", "--quiet", "refs/stash@{0}"]);
  await withService({ name }, async (service) => {
    const r = await approved(service, repo);
    const rv = await reviewed(service, r, BRANCH(w));
    const from = service.runner.calls.length;
    const response = await runBranch(service, r, rv.workbenchToken);
    expect({ ...outcome(response), result: response.result }).toEqual({
      ...SUCCEEDED,
      result: { action: "stash-branch", head: onBranch(h), refs: [{ ref: REF }, { ref: "refs/stash" }], stash: { oid: w, state: "dropped" }, changed: listed(changed), conflicted: NONE, removed: [removedItem(r, w)] },
    });
    expect(steps(service, from)).toEqual([checkoutArgs(h), applyArgs(w), dropArgs(0)]);
  });
  expect(full(repo)).toEqual(full(c));
}

// The review refuses with `expected`. No step starts, and every byte stays.
async function branchRefuses(name: string, repo: string, w: string, expected: ReturnType<typeof refusal>): Promise<void> {
  const before = full(repo);
  await withService({ name }, async (service) => {
    const r = await approved(service, repo);
    const from = service.runner.calls.length;
    expect(refusal(await review(service, r, BRANCH(w)))).toEqual(expected);
    expect(steps(service, from)).toEqual([]);
  });
  expect(full(repo)).toEqual(before);
}

const pushU = (repo: string) => {
  git(repo, ["stash", "push", "--quiet", "--include-untracked", "-m", "entry"]);
  return stashOids(repo)[0]!;
};
const commitAll = (repo: string, message: string) => void git(repo, ["commit", "-q", "--no-verify", "-am", message]);

// Research.md R18 G4 fixture (local scratch g4.sh): H holds `p` and `t`. `git rm --cached p` leaves the file, so W and U both hold `p`.
function cachedRemoval(name: string): { repo: string; w: string } {
  const repo = committed(name, { p: "p-H\n", t: "t-H\n" });
  git(repo, ["rm", "-q", "--cached", "--", "p"]);
  write(repo, "t", "t-W\n");
  return { repo, w: pushU(repo) };
}

// Research.md R18 G1 fixture (local scratch g13.sh): the entry stages `s.txt`, changes `a.txt`, and holds the untracked `u.txt`; then switch --orphan clears the index and the tracked files.
function orphan(name: string): { repo: string; w: string } {
  const repo = committed(name, { "a.txt": "1\n", "s.txt": "s\n" });
  write(repo, "s.txt", "staged\n");
  git(repo, ["add", "--", "s.txt"]);
  write(repo, "a.txt", "x\n");
  write(repo, "u.txt", "u\n");
  const w = pushU(repo);
  git(repo, ["switch", "-q", "--orphan", "orphan"]);
  return { repo, w };
}
// An unborn HEAD has no commit, so `full` cannot read it.
const unbornFacts = (at: string) => ({ symbolic: gitText(at, ["symbolic-ref", "-q", "HEAD"]).trim(), index: gitText(at, ["ls-files", "-z", "--stage"]), files: workingFileDigests(at), list: stashOids(at), refs: gitText(at, ["for-each-ref", "--format=%(refname) %(objectname)"]) });

// Research.md R18 G3 (probe 1 B): H holds `a.txt` and `s.txt`. The entry stages `s.txt` and changes `a.txt`. HEAD, one commit past H, changes `a.txt`.
// A replace ref swaps H for a root commit whose tree changes `a.txt`, and with `addR` adds `r.txt`.
function replacedStart(name: string, addR: boolean): { repo: string; w: string } {
  const repo = committed(name, { "a.txt": "1\n", "s.txt": "s\n" });
  const h = head(repo);
  write(repo, "s.txt", "staged\n");
  git(repo, ["add", "--", "s.txt"]);
  write(repo, "a.txt", "x\n");
  git(repo, ["stash", "push", "--quiet", "-m", "entry"]);
  const [w] = stashOids(repo) as [string];
  write(repo, "a.txt", "head2\n");
  commitAll(repo, "H2");
  const tree = treeWith(repo, h, [["100644", blob(repo, "replaced\n"), "a.txt"], ...(addR ? ([["100644", blob(repo, "r\n"), "r.txt"]] as const) : [])]);
  git(repo, ["replace", h, gitText(repo, ["commit-tree", "-m", "Hr", tree]).trim()]);
  return { repo, w };
}

describe("create branch from stash fix pass (T083)", () => {
  caseTest(T083, "FR-014 and research.md R18 G4-a: HEAD tracks `u.txt`, H does not, and U holds `u.txt`; the checkout to H removes `u.txt`, so Create branch equals Git's own `stash branch` on a copy", SHELL, async () => {
    const repo = committed("t083-g4a", { "a.txt": "1\n" });
    write(repo, "a.txt", "x\n");
    write(repo, "u.txt", "stashed u\n");
    const w = pushU(repo);
    write(repo, "u.txt", "tracked u\n");
    git(repo, ["add", "--", "u.txt"]);
    git(repo, ["commit", "-q", "--no-verify", "-m", "H2"]);
    await branchesAsGit("t083-g4a", repo, w, ["a.txt", "u.txt"]);
  }, TIMEOUT_MS);

  caseTest(T083, "FR-014 and research.md R18 G4-b: W deletes the tracked file `d`, U holds `d/x`, and HEAD is one commit past H; Create branch equals Git's own `stash branch` on a copy", SHELL, async () => {
    const repo = committed("t083-g4b", { d: "d-H\n", t: "t-H\n" });
    git(repo, ["rm", "-q", "--", "d"]);
    write(repo, "d/x", "x\n");
    write(repo, "t", "t-W\n");
    const w = pushU(repo);
    write(repo, "other", "o\n");
    git(repo, ["add", "--", "other"]);
    git(repo, ["commit", "-q", "--no-verify", "-m", "H2"]);
    await branchesAsGit("t083-g4b", repo, w, ["d", "t", "d/x"]);
  }, TIMEOUT_MS);

  // Research.md R18 M2-i: status shows no edit of a file with either bit, so `local-changes` passes. The checkout from H to H keeps `d`.
  caseTest(T083, "FR-014 and research.md R18 M2-i: W deletes `d`, U holds `d/x`, HEAD is H, and `d` has the assume-unchanged or the skip-worktree bit and an edit; Git's own `stash branch` on a copy switches, then refuses the merge, keeps the edit, and does not restore `d/x`; Create branch refuses with UNTRACKED_IN_WAY d; no step starts and every byte stays", SHELL, async () => {
    for (const bit of ["assume-unchanged", "skip-worktree"]) {
      const repo = committed(`t083-m2i-${bit}`, { d: "d-H\n", t: "t-H\n" });
      git(repo, ["rm", "-q", "--", "d"]);
      write(repo, "d/x", "x\n");
      write(repo, "t", "t-W\n");
      const w = pushU(repo);
      git(repo, ["update-index", `--${bit}`, "--", "d"]);
      write(repo, "d", "d-local\n");
      const before = full(repo);
      const c = copy(repo);
      git(c, ["stash", "branch", NAME, w], { allowExit: NON_ZERO });
      expect({ bit, symbolic: full(c).symbolic, list: stashOids(c), d: full(c).files["d"], dx: "d/x" in full(c).files }).toEqual({ bit, symbolic: REF, list: [w], d: before.files["d"], dx: false });
      await branchRefuses(`t083-m2i-${bit}`, repo, w, inTheWay(["d"]));
    }
  }, TIMEOUT_MS);

  caseTest(T083, "FR-014 and research.md R18 G4-c: U holds `p`, H tracks `p`, and HEAD does not; the checkout to H writes `p`, so Git's own `stash branch` on a copy switches and then refuses to restore `p`; Create branch refuses with UNTRACKED_IN_WAY p; no step starts and every byte stays", SHELL, async () => {
    const { repo, w } = cachedRemoval("t083-g4c");
    git(repo, ["rm", "-q", "--", "p"]);
    git(repo, ["commit", "-q", "--no-verify", "-m", "C"]);
    const c = copy(repo);
    git(c, ["stash", "branch", NAME, w], { allowExit: NON_ZERO });
    expect({ symbolic: full(c).symbolic, list: stashOids(c) }).toEqual({ symbolic: REF, list: [w] });
    await branchRefuses("t083-g4c", repo, w, inTheWay(["p"]));
  }, TIMEOUT_MS);

  caseTest(T083, "FR-014 and research.md R18 G4-e: U holds `p`, and HEAD and H both track `p`; Git's own `stash branch` on a copy switches and then refuses to restore `p`; Create branch refuses with UNTRACKED_IN_WAY p; no step starts and every byte stays", SHELL, async () => {
    const { repo, w } = cachedRemoval("t083-g4e");
    write(repo, "other", "o\n");
    git(repo, ["add", "--", "other"]);
    git(repo, ["commit", "-q", "--no-verify", "-m", "H2"]);
    const c = copy(repo);
    git(c, ["stash", "branch", NAME, w], { allowExit: NON_ZERO });
    expect({ symbolic: full(c).symbolic, list: stashOids(c) }).toEqual({ symbolic: REF, list: [w] });
    await branchRefuses("t083-g4e", repo, w, inTheWay(["p"]));
  }, TIMEOUT_MS);

  // Builtin/checkout.c `merge_working_tree`: with no old commit, Git checks out from the empty tree.
  caseTest(T083, "research.md R18 G1-a: with an unborn HEAD after switch --orphan, Create branch equals Git's own `stash branch` on a copy in HEAD, the branch, the index, the working bytes, and the list", SHELL, async () => {
    const { repo, w } = orphan("t083-g1a");
    await branchesAsGit("t083-g1a", repo, w, ["a.txt", "s.txt", "u.txt"]);
  }, TIMEOUT_MS);

  caseTest(T083, "research.md R18 G1-b: with an unborn HEAD and an untracked `a.txt` at a path of H, Git's own `stash branch` on a copy fails and changes nothing; Create branch refuses with UNTRACKED_IN_WAY a.txt; no step starts and every byte stays", SHELL, async () => {
    const { repo, w } = orphan("t083-g1b");
    write(repo, "a.txt", "mine\n");
    const before = unbornFacts(repo);
    const c = copy(repo);
    git(c, ["stash", "branch", NAME, w], { allowExit: NON_ZERO });
    expect(unbornFacts(c)).toEqual(before);
    await withService({ name: "t083-g1b" }, async (service) => {
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      expect(refusal(await review(service, r, BRANCH(w)))).toEqual(inTheWay(["a.txt"]));
      expect(steps(service, from)).toEqual([]);
    });
    expect(unbornFacts(repo)).toEqual(before);
  }, TIMEOUT_MS);

  // The status read follows the replace ref on H, so after the run `a.txt` holds a staged record too (research.md R18 G3: no action).
  caseTest(T083, "research.md R18 G3: with a replace ref on H, Create branch checks out the raw tree of H and equals Git's own `git --no-replace-objects stash branch` on a copy; Git's own `stash branch` gives the same index", SHELL, async () => {
    const { repo, w } = replacedStart("t083-g3", false);
    const [raw, plain] = [copy(repo), copy(repo)];
    git(raw, ["--no-replace-objects", "stash", "branch", NAME, w]);
    git(plain, ["stash", "branch", NAME, w]);
    expect(full(plain).index).toEqual(full(raw).index);
    await branchesAsGit("t083-g3", repo, w, ["a.txt", "s.txt"], ["--no-replace-objects"]);
  }, TIMEOUT_MS);

  // The status read follows the replace ref on H, so after the run `r.txt` holds a staged deletion record beside its untracked record.
  caseTest(T083, "research.md R18 G3b: the replacement tree of H adds `r.txt`, and an untracked `r.txt` exists; Git's own `stash branch` on a copy refuses it, but the raw tree of H lacks it; Create branch passes the review and equals Git's own `git --no-replace-objects stash branch` on a copy", SHELL, async () => {
    const { repo, w } = replacedStart("t083-g3b", true);
    write(repo, "r.txt", "mine\n");
    const before = full(repo);
    const plain = copy(repo);
    git(plain, ["stash", "branch", NAME, w], { allowExit: NON_ZERO });
    expect(full(plain)).toEqual(before);
    await branchesAsGit("t083-g3b", repo, w, ["a.txt", "r.txt", "s.txt"], ["--no-replace-objects"]);
  }, TIMEOUT_MS);

  caseTest(T083, "FR-032 and research.md R18 M1-e2: in a blob:none clone, the checkout from HEAD to H needs the missing blobs H:f and H:r; Git's own `stash branch` on a copy fails after it deletes `n`; Create branch refuses with UNKNOWN_TARGET missing-object; no step starts, HEAD and `n` stay, and the blobs stay missing", SHELL, async () => {
    const srv = join(fixtureDir(`t083-m1e2-${++builds}`), "srv");
    mkdirSync(srv, { recursive: true });
    git(srv, ["init", "-q", "-b", "main"]);
    for (const x of ["a", "f", "z", "r"]) write(srv, x, `${x}-H\n`);
    git(srv, ["add", "--", "a", "f", "z", "r"]);
    git(srv, ["commit", "-q", "--no-verify", "-m", "H"]);
    git(srv, ["switch", "-q", "-c", "c1"]);
    for (const x of ["a", "f", "z"]) write(srv, x, `${x}-C\n`);
    git(srv, ["rm", "-q", "--", "r"]);
    write(srv, "n", "n\n");
    git(srv, ["add", "--", "a", "f", "z", "n"]);
    git(srv, ["commit", "-q", "--no-verify", "-m", "C1"]);
    const [repo] = partialClones(srv, ["c1"]) as [string];
    const h = gitText(repo, ["rev-parse", "HEAD~1"]).trim();
    // The clone gets H:a and H:z back; H:f and H:r stay missing (local scratch m1e2.sh).
    for (const x of ["a", "z"]) blob(repo, `${x}-H\n`);
    const missing = ["f", "r"].map((x) => gitText(repo, ["rev-parse", `${h}:${x}`]).trim());
    for (const oid of missing) expectMissing(repo, oid);
    const { w } = storeEntry(repo, h, { w: [["100644", blob(repo, "a-W\n"), "a"]] });
    const c = copy(repo);
    git(c, ["--no-lazy-fetch", "stash", "branch", NAME, w], { allowExit: NON_ZERO });
    const after = full(c);
    expect({ symbolic: after.symbolic, n: "n" in after.files, branch: after.refs.includes(`${REF} `) }).toEqual({ symbolic: "refs/heads/c1", n: false, branch: false });
    await branchRefuses("t083-m1e2", repo, w, MISSING);
    for (const oid of missing) expectMissing(repo, oid);
  }, TIMEOUT_MS);

  // Plan.md D8 step 4 (decision 2026-12-05, O-28): the drop at position 0 removed an entry that no read saw.
  caseTest(T083, "plan.md D8 step 4 and research.md R18 L2: another entry stored at the before-drop seam sits above the reviewed entry at position 0, so the drop removes it and the reviewed entry stays; the run gives failed-with-effects with kept-stash-changed and an empty removed list, as the same steps on a copy", SHELL, async () => {
    let writer: (() => void) | null = null;
    await withService(
      {
        name: "t083-l2b",
        stashCheckpoint: () => {
          writer?.();
          writer = null;
        },
      },
      async (service) => {
        const repo = stashed("t083-l2b", ["reviewed"]);
        // N: a stash commit outside the list, which another writer stores at the seam.
        const n = push(repo, "newer");
        git(repo, ["stash", "drop", "--quiet", "refs/stash@{0}"]);
        const [target] = stashOids(repo) as [string];
        const h = head(repo);
        const c = copy(repo);
        git(c, checkoutArgs(h));
        git(c, applyArgs(target));
        git(c, ["stash", "store", "-m", "newer", n]);
        git(c, ["--no-replace-objects", "stash", "drop", "--quiet", "refs/stash@{0}"]);
        expect(stashOids(c)).toEqual([target]);
        const r = await approved(service, repo);
        const rv = await reviewed(service, r, BRANCH(target));
        expect(rv.plan).toEqual({ selector: "stash@{0}", message: "On main: reviewed", start: h });
        writer = () => void git(repo, ["stash", "store", "-m", "newer", n]);
        const from = service.runner.calls.length;
        const response = await runBranch(service, r, rv.workbenchToken);
        expect({ ...outcome(response), result: response.result }).toEqual({
          ...WITH_EFFECTS,
          result: { action: "stash-branch", head: onBranch(h), refs: [{ ref: REF }], stash: { oid: target, state: "kept-stash-changed" }, changed: listed(["f.txt"]), conflicted: NONE, removed: [] },
        });
        expect(steps(service, from)).toEqual([checkoutArgs(h), applyArgs(target), dropArgs(0)]);
        expect(full(repo)).toEqual(full(c));
      },
    );
  }, TIMEOUT_MS);
});

// ---- T103: the plan.md D6 and D7 read waves keep the refusal order ----

describe("create branch read waves (T103)", () => {
  // `refExists` argv of the plan.md D3 step 1 ref check.
  const isStashCheck = (c: { arguments: readonly string[] }) => c.arguments.join("\0").endsWith("show-ref\0--exists\0refs/stash");

  caseTest("T103", "plan.md D7: name-exists plus exit 128 of show-ref --exists refs/stash gives name-exists; the ref check was requested; no step starts and every byte stays", SHELL, () =>
    withService({ name: "t103-name" }, async (service) => {
      const repo = stashed("t103-name", ["entry"]);
      const [w] = stashOids(repo) as [string];
      git(repo, ["branch", "taken"]);
      const before = full(repo);
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      service.runner.inject.exit = (c) => (isStashCheck(c) ? 128 : undefined);
      const response = await review(service, r, BRANCH(w, "taken")).finally(() => void (service.runner.inject.exit = undefined));
      expect(refusal(response)).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "name-exists", ref: "refs/heads/taken" } });
      expect({ checks: service.runner.calls.slice(from).filter(isStashCheck).map((c) => c.exit?.exitCode), steps: steps(service, from) }).toEqual({ checks: [128], steps: [] });
      expect(full(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  // The barriers hold the start of the newName ref read and the exit of the `log -g` read. In wave A, neither read waits for the other. An `until` timeout throws, so the case fails as a harness error.
  caseTest("T103", "plan.md D7 wave A: the log -g read and the newName show-ref --exists refs/heads/nb read are both requested while the log -g exit and the refs/heads/nb start wait; the plan equals today's plan", SHELL, () =>
    withService({ name: "t103-name-wave" }, async (service) => {
      const repo = stashed("t103-name-wave", ["entry"]);
      const [w] = stashOids(repo) as [string];
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      const own = () => service.runner.calls.slice(from);
      const isListRead = (c: { arguments: readonly string[] }) => c.arguments.join("\0").includes("log\0-g");
      const isNameRead = (c: { arguments: readonly string[] }) => c.arguments.join("\0").endsWith(`show-ref\0--exists\0${REF}`);
      const releaseName = service.runner.holdStart(once(isNameRead));
      const releaseList = service.runner.holdExit(once(isListRead));
      const pending = review(service, r, BRANCH(w));
      // After an `until` timeout, the service dispose rejects `pending`. The handler keeps the `until` error as the reported failure.
      pending.catch(() => {});
      try {
        await until(() => own().some(isNameRead) && own().some(isListRead), "log -g and refs/heads/nb read requests");
      } finally {
        releaseName();
        releaseList();
      }
      const response = await pending;
      expect({ ...outcome(response), plan: response.result?.plan }).toEqual({ ...SUCCEEDED, plan: { selector: "stash@{0}", message: "On main: entry", start: head(repo) } });
    }),
    TIMEOUT_MS,
  );

  caseTest("T103", "plan.md D7 and FR-025: a tracked edit gives local-changes and runs the L4 listing once, because the checkout in-the-way check does not start; no step starts and every byte stays", SHELL, () =>
    withService({ name: "t103-local" }, async (service) => {
      const repo = base("t103-local");
      write(repo, "t.txt", "t stash\n");
      git(repo, ["stash", "push", "--quiet", "-m", "entry"]);
      const [w] = stashOids(repo) as [string];
      const h = head(repo);
      write(repo, "t.txt", "t local\n");
      const before = full(repo);
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      expect(refusal(await review(service, r, BRANCH(w)))).toEqual(unavailable("local-changes"));
      // HEAD is H, so L4 is `diff-tree H H`.
      const l4 = service.runner.calls.slice(from).filter((c) => c.arguments.includes("diff-tree") && c.arguments.at(-2) === h && c.arguments.at(-1) === h);
      expect({ l4: l4.length, steps: steps(service, from) }).toEqual({ l4: 1, steps: [] });
      expect(full(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );
});

// ---- 0.1.8 run input (T116, contract Δ3 `runWorkbench` "Run input", user decision 2026-12-11, option B) ----

describe("create branch run input (T116)", () => {
  const NAMELESS = (stash: string) => BRANCH(stash, null);
  // A run request whose response can be a `rejected` one with no result.
  const sendRun = (service: Service, r: RegistrationResult, token: string, carried: object = {}) => service.response(service.send("runWorkbench", { workbenchToken: token, start: true, ...carried }, { repositoryId: r.repositoryId }));
  const isNameRead = (c: { arguments: readonly string[] }) => c.arguments.includes("check-ref-format") || c.arguments.join("\0").includes("show-ref\0--exists\0refs/heads/");
  // One entry at stash@{0} that changes `t.txt`, from a clean tree at H.
  const entry = (name: string) => {
    const repo = base(name);
    write(repo, "t.txt", "t stash\n");
    git(repo, ["stash", "push", "--quiet", "-m", "entry"]);
    return { repo, w: stashOids(repo)[0]!, h: head(repo) };
  };
  // A run that carries NAME succeeds with the D7 steps and leaves HEAD on the new branch.
  const runsWithName = async (service: Service, r: RegistrationResult, token: string, w: string, h: string) => {
    const from = service.runner.calls.length;
    const response = await runBranch(service, r, token, { name: NAME });
    expect({ ...outcome(response), action: response.result?.action, head: response.result?.head, stash: response.result?.stash }).toEqual({ ...SUCCEEDED, action: "stash-branch", head: onBranch(h), stash: { oid: w, state: "dropped" } });
    expect(steps(service, from)).toEqual([checkoutArgs(h), applyArgs(w), dropArgs(0)]);
  };

  // Plan.md D15 control mutation 73 (keep `name` in the bound) turns this case red.
  caseTest("T116", "option B and R11: a nameless review gives the plan and a token and runs no name read; a run that carries the name equals Git's own `stash branch <name> <oid>` on a copy, with the entry dropped at its position", SHELL, () =>
    withService({ name: "t116-nameless" }, async (service) => {
      const { repo, w, h } = entry("t116-nameless");
      const c = copy(repo);
      git(c, ["stash", "branch", NAME, w]);
      git(c, ["--no-replace-objects", "stash", "drop", "--quiet", "refs/stash@{0}"]);
      const r = await approved(service, repo);
      const from = service.runner.calls.length;
      const rv = await reviewed(service, r, NAMELESS(w));
      expect({ plan: rv.plan, nameReads: service.runner.calls.slice(from).filter(isNameRead).length }).toEqual({ plan: { selector: "stash@{0}", message: "On main: entry", start: h }, nameReads: 0 });
      await runsWithName(service, r, rv.workbenchToken, w, h);
      expect(full(repo)).toEqual(full(c));
    }),
    TIMEOUT_MS,
  );

  // Plan.md D15 control mutation 68 (`observeAll` takes the reviewed payload) turns this case red.
  caseTest("T116", "contract Δ3 Run input rule 6: name-exists at the run comes typed with ref, starts no step, and leaves the token unused; the same token then runs with another name", SHELL, () =>
    withService({ name: "t116-name-exists" }, async (service) => {
      const { repo, w, h } = entry("t116-name-exists");
      git(repo, ["branch", "taken"]);
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, NAMELESS(w));
      const before = full(repo);
      const from = service.runner.calls.length;
      expect(refusal(await runBranch(service, r, rv.workbenchToken, { name: "taken" }))).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "name-exists", ref: "refs/heads/taken" } });
      expect(steps(service, from)).toEqual([]);
      expect(full(repo)).toEqual(before);
      await runsWithName(service, r, rv.workbenchToken, w, h);
    }),
    TIMEOUT_MS,
  );

  // Plan.md D15 control mutation 72 (skip the precheck of a carried name) turns this case red.
  caseTest("T116", "contract Δ3 Run input rule 5: `@` gives reserved-name with no Git process of the run; a name that check-ref-format refuses gives invalid-name; neither starts a step, and the token then runs with a valid name", SHELL, () =>
    withService({ name: "t116-reserved" }, async (service) => {
      const { repo, w, h } = entry("t116-reserved");
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, NAMELESS(w));
      const before = full(repo);
      const from = service.runner.calls.length;
      const reserved = await runBranch(service, r, rv.workbenchToken, { name: "@" });
      expect({ ...refusal(reserved), runCalls: service.runner.calls.slice(from).filter((c) => c.operationId === reserved.operationId).length }).toEqual({ ...unavailable("reserved-name"), runCalls: 0 });
      const at = service.runner.calls.length;
      expect(refusal(await runBranch(service, r, rv.workbenchToken, { name: "a..b" }))).toEqual(unavailable("invalid-name"));
      expect(steps(service, at)).toEqual([]);
      expect(full(repo)).toEqual(before);
      await runsWithName(service, r, rv.workbenchToken, w, h);
    }),
    TIMEOUT_MS,
  );

  // Plan.md D15 control mutations 74 (accept a nameless run) and 87 (leave `digest` out of the bound) turn this case red.
  caseTest("T116", "contract Δ3 Run input rule 2: a nameless token with no carried name gives INVALID_REQUEST with no operation and no Git process; an untracked file added after the nameless review gives STALE_REVIEW stash-changed with no step phase and leaves the token unused; after its removal the same token runs with a name", SHELL, () =>
    withService({ name: "t116-no-name" }, async (service) => {
      const { repo, w, h } = entry("t116-no-name");
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, NAMELESS(w));
      const calls = service.runner.calls.length;
      const bare = await sendRun(service, r, rv.workbenchToken);
      expect({ ...outcome(bare), operationId: bare.operationId, calls: service.runner.calls.length - calls }).toEqual({ state: "rejected", code: "INVALID_REQUEST", operationId: undefined, calls: 0 });
      write(repo, "x.txt", "x\n");
      const from = service.runner.calls.length;
      const staleId = service.send("runWorkbench", { workbenchToken: rv.workbenchToken, start: true, name: NAME }, { repositoryId: r.repositoryId });
      expect(refusal(await service.response(staleId))).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "stash-branch", reason: "stash-changed" } });
      expect(steps(service, from)).toEqual([]);
      // Contract Δ3 "Run input" rule 8: the step phases follow the consumption, so a stale run sends none.
      expect((service.progress as { requestId?: string; phase?: string }[]).filter((p) => p.requestId === staleId && (p.phase === "branch" || p.phase === "stash-apply"))).toEqual([]);
      rmSync(join(repo, "x.txt"));
      await runsWithName(service, r, rv.workbenchToken, w, h);
    }),
    TIMEOUT_MS,
  );

  // Plan.md D15 control mutation 70 (pass every WORKBENCH_UNAVAILABLE through) turns this case red.
  caseTest("T116", "plan.md D2 option A of 2026-12-08: a tracked edit after the nameless review gives STALE_REVIEW stash-changed at the run that carries a name, not local-changes; no step starts and every byte stays", SHELL, () =>
    withService({ name: "t116-local" }, async (service) => {
      const { repo, w } = entry("t116-local");
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, NAMELESS(w));
      write(repo, "t.txt", "t local\n");
      const before = full(repo);
      const from = service.runner.calls.length;
      expect(refusal(await runBranch(service, r, rv.workbenchToken, { name: NAME }))).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "stash-branch", reason: "stash-changed" } });
      expect(steps(service, from)).toEqual([]);
      expect(full(repo)).toEqual(before);
    }),
    TIMEOUT_MS,
  );

  // Plan.md D15 control mutation 71 (pass the input reasons through without a carried field) turns this case red.
  caseTest("T116", "contract Δ3 Run input rule 7: with a reviewed name, a branch of that name made after the review gives STALE_REVIEW stash-changed for a run without a field, as before 0.1.8; no step starts", SHELL, () =>
    withService({ name: "t116-reviewed-name" }, async (service) => {
      const { repo, w } = entry("t116-reviewed-name");
      const r = await approved(service, repo);
      const rv = await reviewed(service, r, BRANCH(w));
      git(repo, ["branch", NAME]);
      const from = service.runner.calls.length;
      expect(refusal(await runBranch(service, r, rv.workbenchToken))).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "stash-branch", reason: "stash-changed" } });
      expect(steps(service, from)).toEqual([]);
    }),
    TIMEOUT_MS,
  );
});
