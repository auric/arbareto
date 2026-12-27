// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T030: `reviewWorkbench` and `runWorkbench` with `set-upstream` and `unset-upstream` (plan.md D6, research.md R4, data-model §4, spec FR-040 to FR-046).
// The oracle is a second build of the same fixture with Git's own `branch --set-upstream-to` and `branch --unset-upstream`.

import { expect } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { FIXTURE_GLOBAL_CONFIG, useFixtureRoot } from "./fixture-root";
import { nativeEnv } from "./remote-fixtures";
import { caseTest, type RegistrationResult, type Service, type ServiceResponse } from "./service-harness";
import { gitExe, native, TIMEOUT_MS, withSync } from "./sync-harness";
import { buildWorkbench, canary, hookEvents, logHooks, repoOf, wb, type WbFixture } from "./workbench-fixtures";

for (const module of ["upstream", "workbench-review", "session"]) {
  printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
}
useFixtureRoot();

const TASK = "T030";
const SHELL = ["shell-double"] as const;
const SUCCEEDED = { state: "succeeded", code: undefined };
const outcome = (r: { state: string; code?: string }) => ({ state: r.state, code: r.code });
const unavailable = (reason: string) => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason } });

interface Reviewed {
  action: string;
  plan: Record<string, unknown>;
  workbenchToken?: string;
}

let builds = 0;
// The `branches` fixture: `unmerged` has the upstream `origin/unmerged`, and `refs/remotes/origin/held` exists.
const build = (): WbFixture => buildWorkbench(gitExe(), "branches", `t030-upstream-${++builds}`);
const git = (f: WbFixture, args: string[], allowExit: number[] = [0]) => wb(repoOf(f), args, { allowExit }).stdout.toString("utf8");
const config = (f: WbFixture) => readFileSync(f.configs.local!, "utf8");
const upstreamOf = (f: WbFixture, branch: string) => git(f, ["for-each-ref", "--format=%(upstream)", `refs/heads/${branch}`]).trim();
const refs = (f: WbFixture) => git(f, ["for-each-ref", "--format=%(refname) %(objectname)"]);

async function open(service: Service, dir: string): Promise<RegistrationResult> {
  return service.register(native(dir));
}

const review = (service: Service, r: RegistrationResult, payload: object): Promise<ServiceResponse<unknown>> => service.request("reviewWorkbench", payload, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
const sendRun = (service: Service, r: RegistrationResult, token: string) => service.send("runWorkbench", { workbenchToken: token, start: true }, { repositoryId: r.repositoryId });
const refused = (response: ServiceResponse<unknown>) => ({ ...outcome(response), result: response.result });
const steps = (service: Service, from = 0) => service.runner.calls.slice(from).filter((c) => c.environmentPolicy === "integrate").map((c) => [...c.arguments]);

async function reviewed(service: Service, r: RegistrationResult, payload: object): Promise<Reviewed> {
  const response = await review(service, r, payload);
  expect({ ...outcome(response), result: response.state === "succeeded" ? "result" : response.result }).toEqual({ ...SUCCEEDED, result: "result" });
  return response.result as Reviewed;
}

caseTest(TASK, "FR-040 and FR-043: the open review shows the current upstream and its keys with no token, and writes nothing", SHELL, async () => {
  const f = build();
  const before = config(f);
  await withSync("t030-open", async (service) => {
    const r = await open(service, f.repo);
    const from = service.runner.calls.length;
    const rv = await reviewed(service, r, { action: "set-upstream", branch: "refs/heads/unmerged", upstream: null });
    expect(rv).toEqual({ action: "set-upstream", plan: { branch: "refs/heads/unmerged", upstream: "refs/remotes/origin/unmerged", remote: "origin", merge: "refs/heads/unmerged", remoteMissing: false, chosen: null } });
    const none = await reviewed(service, r, { action: "set-upstream", branch: "refs/heads/held", upstream: null });
    expect(none.plan).toEqual({ branch: "refs/heads/held", upstream: "", remote: null, merge: null, remoteMissing: false, chosen: null });
    expect(steps(service, from)).toEqual([]);
  });
  expect(config(f)).toBe(before);
}, TIMEOUT_MS);

caseTest(TASK, "FR-041 and FR-045: Set upstream runs one branch --set-upstream-to and equals Git's own command on a copy; the fresh upstream confirms", SHELL, async () => {
  const f = build();
  const o = build();
  await withSync("t030-set", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, { action: "set-upstream", branch: "refs/heads/held", upstream: "refs/remotes/origin/held" });
    expect(rv.plan).toEqual({ branch: "refs/heads/held", upstream: "", remote: null, merge: null, remoteMissing: false, chosen: "refs/remotes/origin/held" });
    const from = service.runner.calls.length;
    const response = await service.response(sendRun(service, r, rv.workbenchToken!));
    expect(refused(response)).toEqual({ ...SUCCEEDED, result: { action: "set-upstream", branch: "refs/heads/held", upstream: "refs/remotes/origin/held" } });
    expect(steps(service, from)).toEqual([["--no-lazy-fetch", "branch", "--set-upstream-to=refs/remotes/origin/held", "--end-of-options", "held"]]);
  });
  git(o, ["branch", "--set-upstream-to=refs/remotes/origin/held", "--end-of-options", "held"]);
  expect({ config: config(f), refs: refs(f) }).toEqual({ config: config(o), refs: refs(o) });
  expect(upstreamOf(f, "held")).toBe("refs/remotes/origin/held");
}, TIMEOUT_MS);

caseTest(TASK, "FR-043: Remove upstream removes branch.<name>.remote and branch.<name>.merge alone, keeps pushRemote and rebase, and equals Git's own command on a copy", SHELL, async () => {
  const f = build();
  const o = build();
  for (const g of [f, o]) {
    git(g, ["config", "branch.unmerged.pushRemote", "origin"]);
    git(g, ["config", "branch.unmerged.rebase", "true"]);
  }
  await withSync("t030-unset", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, { action: "unset-upstream", branch: "refs/heads/unmerged" });
    expect(rv.plan).toEqual({ branch: "refs/heads/unmerged", upstream: "refs/remotes/origin/unmerged", remote: "origin", merge: "refs/heads/unmerged", remoteMissing: false, chosen: null });
    const from = service.runner.calls.length;
    const response = await service.response(sendRun(service, r, rv.workbenchToken!));
    expect(refused(response)).toEqual({ ...SUCCEEDED, result: { action: "unset-upstream", branch: "refs/heads/unmerged", upstream: "" } });
    expect(steps(service, from)).toEqual([["--no-lazy-fetch", "branch", "--unset-upstream", "--end-of-options", "unmerged"]]);
  });
  git(o, ["branch", "--unset-upstream", "--end-of-options", "unmerged"]);
  expect({ config: config(f), refs: refs(f) }).toEqual({ config: config(o), refs: refs(o) });
  expect(git(f, ["config", "get", "branch.unmerged.pushRemote"])).toBe("origin\n");
  expect(git(f, ["config", "get", "branch.unmerged.rebase"])).toBe("true\n");
}, TIMEOUT_MS);

caseTest(TASK, "FR-041 and FR-043: refusals before any step: no upstream to remove, a ref that no fetch refspec maps, a ref that two remotes map, a missing ref, and a remote that git remote does not list", SHELL, async () => {
  const f = build();
  git(f, ["update-ref", "refs/remotes/stray/x", f.oids.main!]);
  git(f, ["config", "--add", "remote.mirror.url", "https://host.invalid/mirror.git"]);
  git(f, ["config", "--add", "remote.mirror.fetch", "+refs/heads/*:refs/remotes/origin/*"]);
  git(f, ["config", "branch.held.remote", "gone"]);
  git(f, ["config", "branch.held.merge", "refs/heads/held"]);
  const before = { config: config(f), refs: refs(f) };
  await withSync("t030-refusals", async (service) => {
    const r = await open(service, f.repo);
    const from = service.runner.calls.length;
    expect(refused(await review(service, r, { action: "unset-upstream", branch: "refs/heads/main" }))).toEqual(unavailable("no-upstream"));
    expect(refused(await review(service, r, { action: "set-upstream", branch: "refs/heads/main", upstream: "refs/remotes/stray/x" }))).toEqual(unavailable("no-remote-branch"));
    expect(refused(await review(service, r, { action: "set-upstream", branch: "refs/heads/main", upstream: "refs/remotes/origin/held" }))).toEqual(unavailable("no-remote-branch"));
    expect(outcome(await review(service, r, { action: "set-upstream", branch: "refs/heads/main", upstream: "refs/remotes/origin/absent" }))).toEqual({ state: "failed", code: "UNKNOWN_TARGET" });
    expect(outcome(await review(service, r, { action: "unset-upstream", branch: "refs/heads/absent" }))).toEqual({ state: "failed", code: "UNKNOWN_TARGET" });
    // git-config(1) `branch.<name>.remote`: `gone` is no configured remote, so %(upstream) is empty.
    const gone = await reviewed(service, r, { action: "unset-upstream", branch: "refs/heads/held" });
    expect(gone.plan).toEqual({ branch: "refs/heads/held", upstream: "", remote: "gone", merge: "refs/heads/held", remoteMissing: true, chosen: null });
    // git-config(1) `branch.<name>.remote`: the value can be a URL.
    git(f, ["config", "branch.held.remote", "ssh://SAMPLE%40example.invalid/r.git"]);
    const url = await reviewed(service, r, { action: "unset-upstream", branch: "refs/heads/held" });
    expect(url.plan).toMatchObject({ remote: "ssh://<redacted>%40example.invalid/r.git", remoteMissing: true });
    git(f, ["config", "branch.held.remote", "gone"]);
    expect(steps(service, from)).toEqual([]);
  });
  expect({ config: config(f), refs: refs(f) }).toEqual(before);
}, TIMEOUT_MS);

caseTest(TASK, "FR-045: Remove upstream with a remote that git remote does not list is confirmed by the removed keys, as %(upstream) is empty before and after", SHELL, async () => {
  const f = build();
  const o = build();
  for (const g of [f, o]) {
    git(g, ["config", "branch.held.remote", "gone"]);
    git(g, ["config", "branch.held.merge", "refs/heads/held"]);
  }
  await withSync("t030-unset-gone", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, { action: "unset-upstream", branch: "refs/heads/held" });
    expect(refused(await service.response(sendRun(service, r, rv.workbenchToken!)))).toEqual({ ...SUCCEEDED, result: { action: "unset-upstream", branch: "refs/heads/held", upstream: "" } });
  });
  git(o, ["branch", "--unset-upstream", "--end-of-options", "held"]);
  expect(config(f)).toBe(config(o));
  expect(git(f, ["config", "get", "--all", "branch.held.remote"], [1])).toBe("");
}, TIMEOUT_MS);

caseTest(TASK, "FR-044: a change of branch.<name>.merge after the review gives STALE_REVIEW and runs no step", SHELL, async () => {
  for (const action of ["set-upstream", "unset-upstream"] as const) {
    const f = build();
    await withSync(`t030-stale-${action}`, async (service) => {
      const r = await open(service, f.repo);
      const payload = action === "set-upstream" ? { action, branch: "refs/heads/unmerged", upstream: "refs/remotes/origin/held" } : { action, branch: "refs/heads/unmerged" };
      const rv = await reviewed(service, r, payload);
      git(f, ["config", "branch.unmerged.merge", "refs/heads/other"]);
      const before = config(f);
      const from = service.runner.calls.length;
      expect({ action, ...outcome(await service.response(sendRun(service, r, rv.workbenchToken!))) }).toEqual({ action, state: "failed", code: "STALE_REVIEW" });
      expect(steps(service, from)).toEqual([]);
      expect(config(f)).toBe(before);
    });
  }
}, TIMEOUT_MS);

caseTest(TASK, "research.md P7: a branch key outside the local file refuses Set upstream and Remove upstream with config-in-include before any step", SHELL, async () => {
  const payloads = [
    { action: "set-upstream", branch: "refs/heads/held", upstream: null },
    { action: "set-upstream", branch: "refs/heads/held", upstream: "refs/remotes/origin/held" },
    { action: "unset-upstream", branch: "refs/heads/held" },
  ];
  // P7 U1: the local file holds `remote` and an included file holds `merge`.
  const f = build();
  writeFileSync(join(f.repo, ".git", "upstream.inc"), "[branch \"held\"]\n\tmerge = refs/heads/held\n");
  git(f, ["config", "branch.held.remote", "origin"]);
  git(f, ["config", "include.path", "upstream.inc"]);
  // P7 S2: an owned global file holds `merge`.
  const g = build();
  const global = join(g.root, "global.gitconfig");
  writeFileSync(global, `${readFileSync(FIXTURE_GLOBAL_CONFIG, "utf8")}[branch "held"]\n\tmerge = refs/heads/main\n`);
  for (const [fixture, environment] of [[f, nativeEnv()], [g, nativeEnv({ GIT_CONFIG_GLOBAL: global })]] as const) {
    const before = config(fixture);
    await withSync(`t030-outside-${fixture.name}`, async (service) => {
      const r = await open(service, fixture.repo);
      const from = service.runner.calls.length;
      for (const payload of payloads) expect({ payload, ...refused(await review(service, r, payload)) }).toEqual({ payload, ...unavailable("config-in-include") });
      expect(steps(service, from)).toEqual([]);
    }, { environment });
    expect(config(fixture)).toBe(before);
  }
}, TIMEOUT_MS);

caseTest(TASK, "FR-046 and research.md P2: a repository with hooks asks no trust for Set upstream and Remove upstream, and no hook runs", SHELL, async () => {
  const f = build();
  const log = join(f.root, "hooks.log");
  logHooks(join(f.root, "hooks"), log);
  git(f, ["config", "core.hooksPath", join(f.root, "hooks").replaceAll("\\", "/")]);
  await withSync("t030-trust", async (service) => {
    const r = await open(service, f.repo);
    expect((await service.readTrust(r.repositoryId)).result!.approvalRequired.workbench).toBe(true);
    for (const payload of [{ action: "set-upstream", branch: "refs/heads/held", upstream: "refs/remotes/origin/held" }, { action: "unset-upstream", branch: "refs/heads/held" }]) {
      const rv = await reviewed(service, r, payload);
      expect({ payload, ...outcome(await service.response(sendRun(service, r, rv.workbenchToken!))) }).toEqual({ payload, ...SUCCEEDED });
    }
  });
  expect(hookEvents(log)).toEqual([]);
  expect(upstreamOf(f, "held")).toBe("");
}, TIMEOUT_MS);

caseTest(TASK, "FR-046: Set upstream and Remove upstream never run an unapproved core.fsmonitor program, set before the open or after the review", SHELL, async () => {
  for (const late of [false, true]) {
    const f = build();
    const monitor = canary(f.root, "monitor");
    const arm = () => git(f, ["config", "core.fsmonitor", monitor.command]);
    if (!late) arm();
    await withSync(`t030-monitor-${late}`, async (service) => {
      const r = await open(service, f.repo);
      for (const payload of [{ action: "set-upstream", branch: "refs/heads/held", upstream: "refs/remotes/origin/held" }, { action: "unset-upstream", branch: "refs/heads/held" }]) {
        const rv = await reviewed(service, r, payload);
        if (late) arm();
        expect({ late, payload, ...outcome(await service.response(sendRun(service, r, rv.workbenchToken!))) }).toEqual({ late, payload, ...SUCCEEDED });
        expect({ late, payload, ran: existsSync(monitor.log) }).toEqual({ late, payload, ran: false });
      }
      expect((await service.readTrust(r.repositoryId)).result).toMatchObject({ state: "untrusted", approvalRequired: { reads: true } });
    });
    // The control: an index load of plain Git runs the program.
    git(f, ["ls-files", "--stage"]);
    expect({ late, ran: existsSync(monitor.log) }).toEqual({ late, ran: true });
  }
}, TIMEOUT_MS);

caseTest(TASK, "FR-041 and FR-045: Set upstream on a branch with an upstream changes the two keys, keeps pushRemote and rebase, and equals Git's own command on a copy", SHELL, async () => {
  const f = build();
  const o = build();
  for (const g of [f, o]) {
    git(g, ["config", "branch.unmerged.pushRemote", "origin"]);
    git(g, ["config", "branch.unmerged.rebase", "true"]);
  }
  await withSync("t030-change", async (service) => {
    const r = await open(service, f.repo);
    const rv = await reviewed(service, r, { action: "set-upstream", branch: "refs/heads/unmerged", upstream: "refs/remotes/origin/held" });
    expect(rv.plan).toEqual({ branch: "refs/heads/unmerged", upstream: "refs/remotes/origin/unmerged", remote: "origin", merge: "refs/heads/unmerged", remoteMissing: false, chosen: "refs/remotes/origin/held" });
    const response = await service.response(sendRun(service, r, rv.workbenchToken!));
    expect(refused(response)).toEqual({ ...SUCCEEDED, result: { action: "set-upstream", branch: "refs/heads/unmerged", upstream: "refs/remotes/origin/held" } });
  });
  git(o, ["branch", "--set-upstream-to=refs/remotes/origin/held", "--end-of-options", "unmerged"]);
  expect({ config: config(f), refs: refs(f) }).toEqual({ config: config(o), refs: refs(o) });
  expect(git(f, ["config", "get", "--all", "branch.unmerged.merge"])).toBe("refs/heads/held\n");
  expect(git(f, ["config", "get", "branch.unmerged.pushRemote"])).toBe("origin\n");
}, TIMEOUT_MS);

// git-check-ref-format(1) `--branch` refuses a leading `-`, but `update-ref` and a fetch can create such a ref.
caseTest(TASK, "FR-040 to FR-045: Set upstream and Remove upstream work on a branch name that starts with - and equal Git's own commands on a copy", SHELL, async () => {
  for (const name of ["-x", "--unset-upstream"]) {
    const f = build();
    const o = build();
    for (const g of [f, o]) git(g, ["update-ref", `refs/heads/${name}`, g.oids.main!]);
    await withSync("t030-dash", async (service) => {
      const r = await open(service, f.repo);
      const branch = `refs/heads/${name}`;
      const upstream = "refs/remotes/origin/held";
      for (const [payload, args, shown] of [
        [{ action: "set-upstream", branch, upstream }, `--set-upstream-to=${upstream}`, upstream],
        [{ action: "unset-upstream", branch }, "--unset-upstream", ""],
      ] as const) {
        const rv = await reviewed(service, r, payload);
        const response = await service.response(sendRun(service, r, rv.workbenchToken!));
        expect(refused(response)).toEqual({ ...SUCCEEDED, result: { action: payload.action, branch, upstream: shown } });
        git(o, ["branch", args, "--end-of-options", name]);
        expect({ name, args, config: config(f), refs: refs(f) }).toEqual({ name, args, config: config(o), refs: refs(o) });
        expect(upstreamOf(f, name)).toBe(shown);
      }
    });
  }
}, TIMEOUT_MS);
