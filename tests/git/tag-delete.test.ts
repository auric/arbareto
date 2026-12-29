// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T011: `reviewWorkbench` and `runWorkbench` with `delete-tag` (plan.md D2, data-model §1, research.md R2, spec FR-003 to FR-006).
// The oracle is a second build of the same fixture with Git's own `update-ref -d`.

import { expect } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { sha256, workingFileDigests } from "./git-oracle";
import { caseTest, type RegistrationResult, type Service, type ServiceResponse } from "./service-harness";
import { gitExe, native, TIMEOUT_MS, until, withSync } from "./sync-harness";
import { buildWorkbench, repoOf, wb, type WbFixture } from "./workbench-fixtures";

for (const module of ["tag-ops", "tag-sync", "workbench-review", "session"]) {
  printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
}
useFixtureRoot();

const TASK = "T011";
const SHELL = ["shell-double"] as const;
const SUCCEEDED = { state: "succeeded", code: undefined };
const outcome = (r: { state: string; code?: string }) => ({ state: r.state, code: r.code });

interface Reviewed {
  action: string;
  plan: { tag: Record<string, unknown>; onlyHere: number; commits: { objectId: string; subject: string | null }[] };
  workbenchToken: string;
}

interface TagRun {
  action: string;
  head: { state: string; target?: string; oid?: string };
  refs: { ref: string }[];
  outputTail?: string;
}

let builds = 0;
// The `branches` fixture with an annotated tag on a commit that no ref holds, and a tag of a tree.
function build(): WbFixture {
  const f = buildWorkbench(gitExe(), "branches", `t011-tags-${++builds}`);
  git(f, ["tag", "-a", "-m", "annotated", "vA", f.oids.unreachable!]);
  git(f, ["tag", "vT", `${f.oids.main}^{tree}`]);
  return f;
}
const git = (f: WbFixture, args: string[], allowExit: number[] = [0]) => wb(repoOf(f), args, { allowExit }).stdout.toString("utf8");
const oid = (f: WbFixture, rev: string) => git(f, ["rev-parse", "--verify", "-q", rev]).trim();

// SC-009: every ref, HEAD, the index, every working byte, the local configuration bytes, and the HEAD reflog.
function stateOf(f: WbFixture) {
  return {
    head: git(f, ["symbolic-ref", "-q", "HEAD"], [0, 1]).trim(),
    refs: git(f, ["for-each-ref", "--format=%(refname) %(objectname)"]),
    index: git(f, ["ls-files", "-s", "-z"]),
    files: workingFileDigests(f.repo),
    config: sha256(readFileSync(f.configs.local!)),
    headLog: git(f, ["log", "-g", "--format=%H%x00%gs", "HEAD", "--"]),
  };
}

async function open(service: Service, dir: string): Promise<RegistrationResult> {
  const r = await service.register(native(dir));
  const trust = await service.readTrust(r.repositoryId);
  if (trust.result!.approvalRequired.sync) expect((await service.approveTrust(r.repositoryId)).state).toBe("succeeded");
  return r;
}

const review = (service: Service, r: RegistrationResult, payload: object): Promise<ServiceResponse<unknown>> => service.request("reviewWorkbench", payload, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
const sendRun = (service: Service, r: RegistrationResult, token: string) => service.send("runWorkbench", { workbenchToken: token, start: true }, { repositoryId: r.repositoryId });

async function reviewed(service: Service, r: RegistrationResult, ref: string): Promise<Reviewed> {
  const response = await review(service, r, { action: "delete-tag", ref });
  expect({ ...outcome(response), result: response.state === "succeeded" ? "result" : response.result }).toEqual({ ...SUCCEEDED, result: "result" });
  return response.result as Reviewed;
}

const steps = (service: Service, from = 0) => service.runner.calls.slice(from).filter((c) => c.environmentPolicy === "integrate").map((c) => [...c.arguments]);
const isDelete = (call: { arguments: readonly string[] }) => call.arguments[1] === "update-ref";

caseTest(TASK, "FR-003 and FR-004: the review names the object ID, the type, the commit, and the commits that only the tag holds, for a lightweight, an annotated, and a tree tag", SHELL, async () => {
  const f = build();
  const before = stateOf(f);
  await withSync("t011-review", async (service) => {
    const r = await open(service, f.repo);
    const from = service.runner.calls.length;
    const light = await reviewed(service, r, "refs/tags/v1");
    // `refs/heads/unmerged` holds `tagged`, so the tag holds no commit alone.
    expect(light.plan).toEqual({ tag: { ref: "refs/tags/v1", oid: f.oids.tagged!, type: "commit", commit: f.oids.tagged!, subject: "tagged" }, onlyHere: 0, commits: [] });
    const annotated = await reviewed(service, r, "refs/tags/vA");
    expect(annotated.plan).toEqual({ tag: { ref: "refs/tags/vA", oid: oid(f, "refs/tags/vA"), type: "tag", commit: f.oids.unreachable!, subject: "unreachable" }, onlyHere: 1, commits: [{ objectId: f.oids.unreachable!, subject: "unreachable" }] });
    expect(annotated.plan.tag.oid).not.toBe(f.oids.unreachable);
    const tree = await reviewed(service, r, "refs/tags/vT");
    expect(tree.plan).toEqual({ tag: { ref: "refs/tags/vT", oid: oid(f, `${f.oids.main}^{tree}`), type: "tree", commit: null, subject: null }, onlyHere: 0, commits: [] });
    // The review writes nothing.
    expect(steps(service, from)).toEqual([]);
  });
  expect(stateOf(f)).toEqual(before);
}, TIMEOUT_MS);

caseTest(TASK, "FR-005: Delete runs one update-ref with the reviewed object ID and equals Git's own update-ref -d on a copy; no other ref changes", SHELL, async () => {
  for (const name of ["v1", "vA", "vT"]) {
    const f = build();
    const o = build();
    const ref = `refs/tags/${name}`;
    const tip = oid(f, ref);
    await withSync(`t011-delete-${name}`, async (service) => {
      const r = await open(service, f.repo);
      const rv = await reviewed(service, r, ref);
      const from = service.runner.calls.length;
      const response = await service.response<TagRun>(sendRun(service, r, rv.workbenchToken));
      expect({ name, ...outcome(response) }).toEqual({ name, ...SUCCEEDED });
      expect(response.result!.refs).toEqual([{ ref }]);
      expect(response.result!.head).toEqual({ state: "branch", target: "refs/heads/main", oid: f.oids.main });
      expect(steps(service, from)).toEqual([["--no-lazy-fetch", "update-ref", "--no-deref", "-d", ref, tip]]);
    });
    git(o, ["update-ref", "--no-deref", "-d", ref, tip]);
    expect({ name, state: stateOf(f) }).toEqual({ name, state: stateOf(o) });
  }
}, TIMEOUT_MS);

caseTest(TASK, "service rule (T053): another commit after the review gives STALE_REVIEW without tag-changed, the tag stays, and a new review deletes it", SHELL, async () => {
  const f = build();
  await withSync("t053-head", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, "refs/tags/v1");
    git(f, ["commit", "-q", "--allow-empty", "-m", "later"]);
    const before = stateOf(f);
    const from = service.runner.calls.length;
    const response = await service.response(sendRun(service, r, rv.workbenchToken));
    expect({ ...outcome(response), result: response.result }).toEqual({ state: "failed", code: "STALE_REVIEW", result: undefined });
    expect(steps(service, from)).toEqual([]);
    expect(stateOf(f)).toEqual(before);
    const again = await reviewed(service, r, "refs/tags/v1");
    expect(outcome(await service.response(sendRun(service, r, again.workbenchToken)))).toEqual(SUCCEEDED);
  });
}, TIMEOUT_MS);

caseTest(TASK, "FR-005: a tag that moved after the review is never deleted; before the run it gives STALE_REVIEW tag-changed, during the run update-ref refuses", SHELL, async () => {
  const f = build();
  await withSync("t011-moved-before", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, "refs/tags/v1");
    git(f, ["update-ref", "refs/tags/v1", f.oids.main!]);
    const before = stateOf(f);
    const from = service.runner.calls.length;
    const response = await service.response(sendRun(service, r, rv.workbenchToken));
    expect({ ...outcome(response), result: response.result }).toEqual({ state: "failed", code: "STALE_REVIEW", result: { action: "delete-tag", reason: "tag-changed" } });
    expect(steps(service, from)).toEqual([]);
    expect(stateOf(f)).toEqual(before);
  });
  const g = build();
  await withSync("t011-moved-during", async (service) => {
    const r = await open(service, g.repo);
    const rv = await reviewed(service, r, "refs/tags/v1");
    const release = service.runner.holdStart(isDelete);
    const requestId = sendRun(service, r, rv.workbenchToken);
    try {
      await until(() => service.runner.calls.some(isDelete), "held update-ref");
      git(g, ["update-ref", "refs/tags/v1", g.oids.main!]);
    } finally {
      release();
    }
    const before = stateOf(g);
    const response = await service.response<TagRun>(requestId);
    // The fresh reads see the external move as an effect, and `update-ref` exited nonzero.
    expect(outcome(response)).toEqual({ state: "failed-with-effects", code: "FAILED_WITH_EFFECTS" });
    expect(response.result!.refs).toEqual([{ ref: "refs/tags/v1" }]);
    expect(service.runner.calls.find(isDelete)!.exit!.exitCode).toBeGreaterThan(0);
    expect(stateOf(g)).toEqual(before);
    expect(oid(g, "refs/tags/v1")).toBe(g.oids.main!);
  });
}, TIMEOUT_MS);

caseTest(TASK, "plan.md D2 precheck: a ref outside refs/tags/ gives INVALID_REQUEST before any Git process, and a missing tag gives UNKNOWN_TARGET; no ref changes", SHELL, async () => {
  const f = build();
  const before = stateOf(f);
  await withSync("t011-refusals", async (service) => {
    const r = await open(service, f.repo);
    const from = service.runner.calls.length;
    for (const ref of ["refs/heads/main", "refs/tags/", "refs/tags/a..b", "v1"]) expect({ ref, ...outcome(await review(service, r, { action: "delete-tag", ref })) }).toEqual({ ref, state: "rejected", code: "INVALID_REQUEST" });
    expect(service.runner.calls.length).toBe(from);
    expect(outcome(await review(service, r, { action: "delete-tag", ref: "refs/tags/missing" }))).toEqual({ state: "failed", code: "UNKNOWN_TARGET" });
  });
  expect(stateOf(f)).toEqual(before);
}, TIMEOUT_MS);

caseTest(TASK, "plan.md D2: Cancel before update-ref starts deletes nothing", SHELL, async () => {
  const f = build();
  await withSync("t011-cancel", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, "refs/tags/v1");
    const before = stateOf(f);
    const release = service.runner.holdStart(isDelete);
    const requestId = sendRun(service, r, rv.workbenchToken);
    try {
      await until(() => service.runner.calls.some(isDelete), "held update-ref");
      await service.cancel(await service.operationId(requestId));
    } finally {
      release();
    }
    const response = await service.response<TagRun>(requestId);
    expect({ ...outcome(response), refs: response.result!.refs }).toEqual({ state: "canceled", code: "CANCELED", refs: [] });
    expect(service.runner.calls.find(isDelete)!.exit?.exitCode ?? null).toBeNull();
    expect(stateOf(f)).toEqual(before);
  });
}, TIMEOUT_MS);

caseTest(TASK, "FR-003 to FR-005: a nested tag and a tag named like a branch delete by their full tag ref and equal Git's own update-ref -d on a copy; the inner tag and the branch stay", SHELL, async () => {
  const nested = () => {
    const f = build();
    git(f, ["tag", "-a", "-m", "nested", "vNested", "refs/tags/vA"]);
    git(f, ["tag", "merged", f.oids.unreachable!]);
    return f;
  };
  const f = nested();
  const o = nested();
  await withSync("t011-nested", async (service) => {
    const r = await open(service, f.repo);
    for (const [name, type] of [["vNested", "tag"], ["merged", "commit"]] as const) {
      const ref = `refs/tags/${name}`;
      const tip = oid(f, ref);
      const rv = await reviewed(service, r, ref);
      // gitrevisions(7) `^{}`: the chain of the nested tag ends at the commit. `vA` holds that commit too.
      expect(rv.plan).toEqual({ tag: { ref, oid: tip, type, commit: f.oids.unreachable!, subject: "unreachable" }, onlyHere: 0, commits: [] });
      const from = service.runner.calls.length;
      const response = await service.response<TagRun>(sendRun(service, r, rv.workbenchToken));
      expect({ name, ...outcome(response), refs: response.result!.refs }).toEqual({ name, ...SUCCEEDED, refs: [{ ref }] });
      expect(steps(service, from)).toEqual([["--no-lazy-fetch", "update-ref", "--no-deref", "-d", ref, tip]]);
      git(o, ["update-ref", "--no-deref", "-d", ref, tip]);
      expect({ name, state: stateOf(f) }).toEqual({ name, state: stateOf(o) });
    }
  });
  expect(git(f, ["cat-file", "-t", "refs/tags/vA"])).toBe("tag\n");
  expect(oid(f, "refs/heads/merged")).toBe(f.oids.second!);
}, TIMEOUT_MS);

caseTest(TASK, "FR-071: a review runs at 60 s and gives APPROVAL_EXPIRED after 60 s; the expired run starts no step and the tag stays", SHELL, async () => {
  const f = build();
  let clock = 0;
  await withSync("t011-expiry", async (service) => {
    const r = await open(service, f.repo);
    const old = await reviewed(service, r, "refs/tags/v1");
    const before = stateOf(f);
    const from = service.runner.calls.length;
    clock = 60_001;
    expect(outcome(await service.response(sendRun(service, r, old.workbenchToken)))).toEqual({ state: "rejected", code: "APPROVAL_EXPIRED" });
    expect(steps(service, from)).toEqual([]);
    expect(stateOf(f)).toEqual(before);
    const fresh = await reviewed(service, r, "refs/tags/v1");
    clock += 60_000;
    expect(outcome(await service.response(sendRun(service, r, fresh.workbenchToken)))).toEqual(SUCCEEDED);
  }, { approvalClock: () => clock });
}, TIMEOUT_MS);

// Spec FR-073 allows 64 KiB. The 001 contract §5 "Commit failure output tail" bound is lower: the last 16 KiB.
caseTest(TASK, "FR-073: a hook that refuses the delete with more than 64 KiB of output gives the last whole lines within 16 KiB; the tag stays", SHELL, async () => {
  const f = build();
  const output = join(f.root, "hook-output.txt");
  const lines = Array.from({ length: 400 }, (_, i) => `L${String(i).padStart(3, "0")} ${"x".repeat(200)}`);
  writeFileSync(output, `${lines.join("\n")}\n`);
  expect(readFileSync(output).length).toBeGreaterThan(65_536);
  const hooks = git(f, ["rev-parse", "--path-format=absolute", "--git-path", "hooks"]).trim();
  // githooks(5) reference-transaction: a nonzero exit in the state `prepared` aborts the transaction.
  writeFileSync(join(hooks, "reference-transaction"), `#!/bin/sh\n[ "$1" = prepared ] || exit 0\ncat '${output.replaceAll("\\", "/")}' >&2\nexit 1\n`, { mode: 0o755 });
  const before = stateOf(f);
  await withSync("t011-tail", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, "refs/tags/v1");
    const response = await service.response<TagRun>(sendRun(service, r, rv.workbenchToken));
    expect(outcome(response)).toEqual({ state: "failed", code: "GIT_FAILED" });
    const tail = response.result!.outputTail!;
    const shown = tail.split("\n").filter((l) => /^L\d/.test(l));
    expect({ bytes: Buffer.byteLength(tail) <= 16_384, last: shown.at(-1), whole: shown.every((l) => lines.includes(l)), many: shown.length > 50 }).toEqual({ bytes: true, last: lines.at(-1), whole: true, many: true });
  });
  expect(stateOf(f)).toEqual(before);
}, TIMEOUT_MS);

// Spec FR-006 and research.md R2: `update-ref` runs the `reference-transaction` hook (githooks(5)), so the delete waits for the `workbench` approval.
caseTest(TASK, "FR-006: the reference-transaction hook of a tag delete runs only after workbench approval and gets the delete line; before it the review refuses with TRUST_REQUIRED, runs no step, and the hook log stays empty", SHELL, async () => {
  const f = build();
  const ref = "refs/tags/v1";
  const tip = oid(f, ref);
  const log = join(f.root, "reference-transaction.log").replaceAll("\\", "/");
  const hooks = git(f, ["rev-parse", "--path-format=absolute", "--git-path", "hooks"]).trim();
  writeFileSync(join(hooks, "reference-transaction"), `#!/bin/sh\ncat >> '${log}'\necho "$1" >> '${log}'\n`, { mode: 0o755 });
  const before = stateOf(f);
  await withSync("t011-hook", async (service) => {
    const r = await service.register(native(f.repo));
    expect((await service.readTrust(r.repositoryId)).result!.approvalRequired.workbench).toBe(true);
    const from = service.runner.calls.length;
    const refused = await review(service, r, { action: "delete-tag", ref });
    expect({ ...outcome(refused), result: refused.result }).toEqual({ state: "failed", code: "TRUST_REQUIRED", result: { trustGate: "repository" } });
    expect(steps(service, from)).toEqual([]);
    expect(existsSync(log)).toBe(false);
    expect(stateOf(f)).toEqual(before);
    expect((await service.approveTrust(r.repositoryId)).state).toBe("succeeded");
    const rv = await reviewed(service, r, ref);
    expect(outcome(await service.response<TagRun>(sendRun(service, r, rv.workbenchToken)))).toEqual(SUCCEEDED);
  });
  expect(readFileSync(log, "utf8")).toContain(`${tip} ${"0".repeat(tip.length)} ${ref}\ncommitted\n`);
}, TIMEOUT_MS);

// refs/files-backend.c opens the file of `ONLY` for a packed `only`.
caseTest("W101", "A packed tag that shares the file of a tag in other letter case refuses Delete until git pack-refs, and the other tags stay free", SHELL, async () => {
  const f = build();
  git(f, ["tag", "only", f.oids.unreachable!]);
  git(f, ["tag", "-d", "vA"]);
  git(f, ["pack-refs", "--all"]);
  git(f, ["tag", "ONLY", "only"]);
  if (!existsSync(join(f.repo, ".git", "refs", "tags", "only"))) return console.log("SKIP: the file system is case-sensitive");
  const twins = () => git(f, ["for-each-ref", "--format=%(refname:short)", "refs/tags"]).split("\n").filter((name) => name.toLowerCase() === "only");
  expect(twins()).toEqual(["ONLY", "only"]);
  await withSync("w101-tag-case", async (service) => {
    const r = await open(service, f.repo);
    const refused = await review(service, r, { action: "delete-tag", ref: "refs/tags/only" });
    expect({ ...outcome(refused), result: refused.result }).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "letter-case" } });
    for (const name of ["ONLY", "v1"]) await reviewed(service, r, `refs/tags/${name}`);
    git(f, ["pack-refs", "--all"]);
    await reviewed(service, r, "refs/tags/only");
  });
  // The oracle: Git removes both tags, and no ref holds the commit.
  git(f, ["tag", "-d", "ONLY"]);
  git(f, ["tag", "ONLY", "only"]);
  git(f, ["update-ref", "--no-deref", "-d", "refs/tags/only"]);
  expect(twins()).toEqual([]);
  expect(git(f, ["for-each-ref", `--contains=${f.oids.unreachable}`])).toBe("");
}, TIMEOUT_MS);
