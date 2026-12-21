// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T068: the stash actions through the distro Git of `ARBARETO_WSL_DISTRO` (spec US6, FR-033, SC-010; plan.md D15). `Local: WSL`, alone.
// The oracle is the distro Git's own command on a `cp -a` copy in the same distro. The harness is `workbench-wsl-harness.ts`.
// The service gives the distro Git no fixed commit dates, so a new stash commit counts as its tree, subject, and parent shapes (`shapeState`).
// Control (T069, plan.md D15 mutation 4): skip the parent-3 path check; the in-the-way Apply case must fail.

import { expect } from "bun:test";
import { MERGE_MESSAGE_BYTES, WINDOWS_COMMAND_LINE_UNITS } from "../../src/contracts/limits";
import { wslIdentityPath } from "../../src/contracts/wsl-route";
import { LOCKED_REMEDY } from "../../src/git-service/index-lock";
import { wslCommandLineUnits, type WslLaunch } from "../../src/git-service/git-runner";
import { stashCreateArgs } from "../../src/git-service/workbench-commands";
import { printOrigin } from "../origin";
import { outcome, readOk, SUCCEEDED, until } from "../git/hunk-harness";
import { allRows, load, opened, type ViewRow } from "../git/history-view-harness";
import { gitOut, gitRun, type GitHost } from "../git/remote-fixtures";
import type { RegistrationResult, Service, ServiceResponse } from "../git/service-harness";
import { dropArgs, NON_ZERO } from "../git/stash-harness";
import { refreshIndex } from "../git/sync-harness";
import { AFTER_CLOSE_MS, hostOf, L, open, refusalOf, request, RESPONSE_MS, review, type Repo, sendRun, shapeState, stashReflog, stashValue, steps, token, useWorkbenchWsl, W, WITH_EFFECTS, withWsl } from "./workbench-wsl-harness";
import { sh } from "./fixtures";
import { listScopes, pgrep, WSL_EXE, type WslHost } from "./wsl-host";

for (const module of ["stash", "workbench-review", "history-view", "history-topology"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
printOrigin("./stash-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

const TASK = "T068";
const NAME = "nb";
const CANCELED = { state: "canceled", code: "CANCELED" };

interface Options {
  message: string | null;
  includeUntracked: boolean;
  keepIndex: boolean;
  staged: boolean;
}
const DEFAULT: Options = { message: null, includeUntracked: false, keepIndex: false, staged: false };
// US1.1 to US1.4: the defaults, Include untracked files, Keep staged changes, and Stash staged changes only (FR-012).
const OPTION_SETS: [string, Options][] = [
  ["default", DEFAULT],
  ["untracked", { ...DEFAULT, includeUntracked: true }],
  ["keep", { ...DEFAULT, keepIndex: true }],
  ["staged", { ...DEFAULT, staged: true }],
];
const PUSH = (o: Options = DEFAULT) => ({ action: "stash-push", ...o });
const APPLY = (stash: string, restoreIndex = true) => ({ action: "stash-apply", stash, restoreIndex });
const POP = (stash: string, restoreIndex = true) => ({ action: "stash-pop", stash, restoreIndex });
const DROP = (stash: string) => ({ action: "stash-drop", stash });
const BRANCH = (stash: string) => ({ action: "stash-branch", stash, name: NAME });

// Plan.md D4, D6, and D7 step argv.
const flags = (o: Options) => ["--quiet", ...(o.includeUntracked ? ["--include-untracked"] : []), o.keepIndex ? "--keep-index" : "--no-keep-index", ...(o.staged ? ["--staged"] : []), ...(o.message === null ? [] : [`--message=${o.message}`])];
const pushArgs = (o: Options) => [L, "-c", "submodule.recurse=false", "stash", "push", ...flags(o)];
const applyArgs = (oid: string, index: boolean) => [L, "--no-replace-objects", "-c", "submodule.recurse=false", "stash", "apply", "--quiet", ...(index ? ["--index"] : []), oid];
const checkoutArgs = (start: string) => [L, "--no-replace-objects", "checkout", "--no-recurse-submodules", "-b", NAME, `${start}^{commit}`, "--"];
const listed = (paths: string[]) => ({ count: paths.length, paths });
const NONE = listed([]);
const inTheWay = (paths: string[]) => ({ state: "failed", code: "UNTRACKED_IN_WAY", result: { reason: "untracked-in-way", paths, more: 0 } });

type Run = Record<string, unknown> & { stash?: { oid: string; state: string } };
// Data-model §8 removal remedy item: for a WSL Git, `command` is null.
const removedItem = (oid: string) => ({ oid, command: null });

let builds = 0;
// One commit H with `files`. The owned global file sets `core.autocrlf` false; the local values keep LF bytes.
function base(h: GitHost, name: string, files: Record<string, string> = { "a.txt": "a\n", "b.txt": "b\n", "t.txt": "t\n" }): string {
  const repo = `${h.root}/t068-${name}-${++builds}`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
  for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) gitRun(h, repo, ["config", key, value]);
  for (const [path, text] of Object.entries(files)) h.write(`${repo}/${path}`, text);
  gitRun(h, repo, ["add", "--", ...Object.keys(files)]);
  gitRun(h, repo, ["commit", "-q", "--no-verify", "-m", "H"]);
  return repo;
}

const own = (h: GitHost, dir: string, args: string[], allowExit = [0]) => gitRun(h, dir, args, { allowExit });
const repoAt = (w: WslHost, h: GitHost, dir: string): Repo => ({ w, h, dir });
const headOid = (h: GitHost, dir: string) => gitOut(h, dir, ["rev-parse", "HEAD"]).trim();
const entries = (w: WslHost, h: GitHost, dir: string) => stashReflog(repoAt(w, h, dir));

// Git's own push of one entry, with the message in `f.txt`, so no two entries are equal. The result is the new `refs/stash` value.
function push(w: WslHost, h: GitHost, repo: string, message: string): string {
  h.write(`${repo}/f.txt`, `${message}\n`);
  own(h, repo, ["stash", "push", "--quiet", "-m", message]);
  return entries(w, h, repo)[0]!;
}

let copies = 0;
// `cp -a` gives new inodes and change times, so the copy refreshes its index stat data (git-update-index(1) `--refresh`).
function copyOf(h: GitHost, repo: string): string {
  const to = `${repo}-oracle-${++copies}`;
  h.copy(repo, to);
  return refreshIndex(h, to);
}

// Plan.md D15: the shapes of HEAD, the refs, and the stash entries, the index, the working bytes, the untracked files, and the stash reflog subjects.
function full(w: WslHost, h: GitHost, dir: string) {
  const r = repoAt(w, h, dir);
  return {
    ...shapeState(r),
    untracked: gitOut(h, dir, ["ls-files", "-z", "--others", "--exclude-standard"]),
    reflog: stashValue(r) === null ? null : gitOut(h, dir, ["log", "-g", "-z", "--format=%gd%x00%gs", "refs/stash", "--"]),
  };
}

async function approved(s: Service, w: WslHost, dir: string): Promise<RegistrationResult> {
  const r = await open(s, w, dir);
  const trust = await request<{ approvalRequired: { workbench: boolean } }>(s, "readTrust", {}, { repositoryId: r.repositoryId });
  if (trust.result!.approvalRequired.workbench) expect((await request(s, "approveTrust", { action: "stash" }, { repositoryId: r.repositoryId })).state).toBe("succeeded");
  return r;
}

async function runOf(s: Service, r: RegistrationResult, workbenchToken: string): Promise<{ response: ServiceResponse<Run>; operationId: string }> {
  const requestId = sendRun(s, r, workbenchToken);
  const operationId = await s.operationId(requestId);
  return { response: await s.response<Run>(requestId, RESPONSE_MS), operationId };
}

// The staged change of `a.txt`, the unstaged change of `b.txt`, and the untracked file `u.txt`.
function dirty(h: GitHost, repo: string): void {
  h.write(`${repo}/a.txt`, "a staged\n");
  own(h, repo, ["add", "--", "a.txt"]);
  h.write(`${repo}/b.txt`, "b local\n");
  h.write(`${repo}/u.txt`, "u\n");
}

W(`${TASK} SC-010, SC-001, US1.1 to US1.4 (FR-011, FR-012, FR-033): each option set of Push equals the distro Git's own stash push on a copy; the result names the new entry`, async (w) => {
  const h = hostOf(w);
  for (const [name, o] of OPTION_SETS) {
    const repo = base(h, `push-${name}`);
    dirty(h, repo);
    const c = copyOf(h, repo);
    own(h, c, ["stash", "push", ...flags(o)]);
    await withWsl(w, `t068-push-${name}`, async (s) => {
      const r = await approved(s, w, repo);
      const rv = await token(s, r, PUSH(o));
      expect({ name, plan: rv.plan }).toEqual({ name, plan: { submodules: false, ignoredReplaced: 0 } });
      const from = s.runner.calls.length;
      const { response } = await runOf(s, r, rv.workbenchToken);
      expect({ name, ...outcome(response), result: response.result }).toEqual({ name, ...SUCCEEDED, result: { action: "stash-push", created: stashValue(repoAt(w, h, repo)), selector: "stash@{0}", workingUnchanged: false, remaining: { submodules: 0 } } });
      expect({ name, steps: steps(s, from) }).toEqual({ name, steps: [pushArgs(o)] });
    });
    expect({ name, ...full(w, h, repo) }).toEqual({ name, ...full(w, h, c) });
  }
});

// Research.md R9: `stepUnits` of a WSL workspace counts the `wsl.exe` command line of the wrapper (`wslCommandLineUnits`). An escaped `"` takes 2 units, the most of any character.
W(`${TASK} research.md R9, plan.md D4 step 5 (FR-013, FR-033): MERGE_MESSAGE_BYTES of the widest argv character stays below the WSL message-size bound and equals the distro Git's own push --message on a copy; one more byte gives INVALID_REQUEST before any process`, async (w) => {
  const h = hostOf(w);
  const o: Options = { ...DEFAULT, message: '"'.repeat(MERGE_MESSAGE_BYTES) };
  const repo = base(h, "message");
  h.write(`${repo}/b.txt`, "b local\n");
  const c = copyOf(h, repo);
  own(h, c, ["stash", "push", ...flags(o)]);
  const p = w.probe.paths;
  const launch: WslLaunch = { wslExecutable: WSL_EXE, distro: w.distro, git: p.git!, systemdRun: p["systemd-run"]!, systemctl: p.systemctl!, setsid: p.setsid!, noexpand: w.probe.noexpand === "0" };
  await withWsl(w, "t068-message", async (s) => {
    const r = await approved(s, w, repo);
    const rv = await token(s, r, PUSH(o));
    const from = s.runner.calls.length;
    const { response, operationId } = await runOf(s, r, rv.workbenchToken);
    expect(outcome(response)).toEqual(SUCCEEDED);
    expect(steps(s, from)).toEqual([pushArgs(o)]);
    const units = (message: string) => wslCommandLineUnits(launch, operationId, "integrate", "", repo, stashCreateArgs({ ...DEFAULT, message }));
    // A message without a space or a quote adds 1 unit per character; a space adds the 2 quotes of the argument.
    const longest = WINDOWS_COMMAND_LINE_UNITS - units("");
    expect([units("m".repeat(longest)), units("m".repeat(longest + 1)), units(`${"m".repeat(longest - 3)} `)]).toEqual([WINDOWS_COMMAND_LINE_UNITS, WINDOWS_COMMAND_LINE_UNITS + 1, WINDOWS_COMMAND_LINE_UNITS]);
    const widest = units(o.message!);
    expect(widest).toBeLessThanOrEqual(WINDOWS_COMMAND_LINE_UNITS);
    console.log(`OBSERVATION ${TASK}: wsl-step-units distro=${w.distro} git=${w.gitVersion ?? "unknown"} directoryLength=${repo.length} widest8KiB=${widest} longestNoSpace=${longest} longestWithSpace=${longest - 2} limit=${WINDOWS_COMMAND_LINE_UNITS}`);
    const read = await readOk(s, r.repositoryId);
    const before = s.runner.calls.length;
    const longer = await request(s, "reviewWorkbench", PUSH({ ...DEFAULT, message: "m".repeat(MERGE_MESSAGE_BYTES + 1) }), { repositoryId: r.repositoryId, repositoryGeneration: read.generation });
    expect({ ...outcome(longer), calls: s.runner.calls.length - before }).toEqual({ state: "rejected", code: "INVALID_REQUEST", calls: 0 });
  });
  expect(full(w, h, repo)).toEqual(full(w, h, c));
});

// An entry with the staged change of `a.txt`, the unstaged change of `b.txt`, and the untracked file `u.txt` (parent 3).
function withEntry(w: WslHost, h: GitHost, name: string): { repo: string; w: string } {
  const repo = base(h, name);
  dirty(h, repo);
  own(h, repo, ["stash", "push", "--quiet", "--include-untracked", "-m", "entry"]);
  return { repo, w: entries(w, h, repo)[0]! };
}

W(`${TASK} SC-010, SC-002, US3.1 and US3.2 (FR-014, FR-015, FR-033): a clean Apply with Restore staged changes and a clean Pop without it equal the distro Git's own steps on a copy; Pop removes the entry`, async (w) => {
  const h = hostOf(w);
  for (const [action, index] of [["stash-apply", true], ["stash-pop", false]] as const) {
    const e = withEntry(w, h, `clean-${action}`);
    const c = copyOf(h, e.repo);
    own(h, c, applyArgs(e.w, index));
    const pop = action === "stash-pop";
    if (pop) own(h, c, dropArgs(0));
    await withWsl(w, `t068-clean-${action}`, async (s) => {
      const r = await approved(s, w, e.repo);
      const rv = await token(s, r, { action, stash: e.w, restoreIndex: index });
      expect({ action, plan: rv.plan }).toEqual({ action, plan: { selector: "stash@{0}", message: "On main: entry", localChanges: false } });
      const from = s.runner.calls.length;
      const { response } = await runOf(s, r, rv.workbenchToken);
      expect({ action, ...outcome(response), result: response.result }).toEqual({
        action,
        ...SUCCEEDED,
        result: { action, stash: { oid: e.w, state: pop ? "dropped" : "kept" }, changed: listed(["a.txt", "b.txt", "u.txt"]), conflicted: NONE, retryWithoutIndex: false, ...(pop ? { removed: [removedItem(e.w)] } : {}) },
      });
      expect({ action, steps: steps(s, from) }).toEqual({ action, steps: pop ? [applyArgs(e.w, false), dropArgs(0)] : [applyArgs(e.w, true)] });
    });
    expect({ action, ...full(w, h, e.repo) }).toEqual({ action, ...full(w, h, c) });
  }
});

// Plan.md D15 control mutation 4 (skip the parent-3 path check) turns this case red (T069).
W(`${TASK} SC-010, SC-004, FR-014 and research.md R10 (FR-033): a Linux untracked file in the way of parent 3 refuses Apply and Pop with UNTRACKED_IN_WAY; the distro Git's own apply on a copy fails after it changes a tracked file; no step starts and every byte stays`, async (w) => {
  const h = hostOf(w);
  const repo = base(h, "way");
  h.write(`${repo}/t.txt`, "t local\n");
  h.write(`${repo}/u.txt`, "u\n");
  own(h, repo, ["stash", "push", "--quiet", "--include-untracked", "-m", "entry"]);
  const [oid] = entries(w, h, repo) as [string];
  h.write(`${repo}/u.txt`, "local\n");
  const before = full(w, h, repo);
  // Research.md R10: Git merges the tracked change first and then refuses the untracked file.
  const c = copyOf(h, repo);
  own(h, c, applyArgs(oid, true), NON_ZERO);
  expect(full(w, h, c).files["t.txt"]).not.toBe(before.files["t.txt"]);
  await withWsl(w, "t068-way", async (s) => {
    const r = await approved(s, w, repo);
    const from = s.runner.calls.length;
    for (const payload of [APPLY(oid), POP(oid)]) expect({ action: payload.action, ...refusalOf(await review(s, r, payload)) }).toEqual({ action: payload.action, ...inTheWay(["u.txt"]) });
    expect(steps(s, from)).toEqual([]);
  });
  expect(full(w, h, repo)).toEqual(before);
});

// SC-005: the distro Git's own `git stash list` as {selector, message, ID}, newest first.
function listOracle(h: GitHost, repo: string): { selector: string; message: string; oid: string }[] {
  const fields = gitOut(h, repo, ["stash", "list", "-z", "--format=%gd%x00%gs%x00%H"]).split("\0");
  const rows: { selector: string; message: string; oid: string }[] = [];
  for (let k = 0; k + 2 < fields.length; k += 3) rows.push({ selector: fields[k]!, message: fields[k + 1]!, oid: fields[k + 2]! });
  return rows;
}

W(`${TASK} SC-010, SC-005, SC-003, US2.1 and US4 (FR-001, FR-020, FR-033): readStashes equals the distro Git's stash list; a drop of stash@{1} equals the distro Git's own stash drop on a copy; the result names the removed entry`, async (w) => {
  const h = hostOf(w);
  const repo = base(h, "drop", { "f.txt": "base\n" });
  for (const message of ["first", "second", "third"]) push(w, h, repo, message);
  const second = entries(w, h, repo)[1]!;
  const c = copyOf(h, repo);
  own(h, c, dropArgs(1));
  await withWsl(w, "t068-drop", async (s) => {
    const r = await approved(s, w, repo);
    const read = await readOk(s, r.repositoryId);
    const list = await request<{ entries: { selector: string; message: string; oid: string }[]; complete: boolean }>(s, "readStashes", {}, { repositoryId: r.repositoryId, repositoryGeneration: read.generation });
    expect(outcome(list)).toEqual(SUCCEEDED);
    expect({ rows: list.result!.entries.map((e) => ({ selector: e.selector, message: e.message, oid: e.oid })), complete: list.result!.complete }).toEqual({ rows: listOracle(h, repo), complete: true });
    expect(list.result!.entries.length).toBe(3);
    const rv = await token(s, r, DROP(second));
    expect(rv.plan).toEqual({ selector: "stash@{1}", message: "On main: second" });
    const from = s.runner.calls.length;
    const { response } = await runOf(s, r, rv.workbenchToken);
    expect({ ...outcome(response), result: response.result }).toEqual({ ...SUCCEEDED, result: { action: "stash-drop", removed: [removedItem(second)], reviewedRemoved: true } });
    expect(steps(s, from)).toEqual([dropArgs(1)]);
  });
  expect(full(w, h, repo)).toEqual(full(w, h, c));
});

W(`${TASK} SC-010, SC-002, US5.1 and FR-024 (FR-033): from a clean tree with the entry at stash@{1}, Create branch equals the distro Git's own stash branch <name> <oid> and the drop at its position on a copy`, async (w) => {
  const h = hostOf(w);
  const repo = base(h, "branch", Object.fromEntries(["a.txt", "f.txt", "g.txt", "s.txt", "t.txt"].map((p) => [p, `${p[0]}\n`])));
  h.write(`${repo}/s.txt`, "s staged\n");
  own(h, repo, ["add", "--", "s.txt"]);
  h.write(`${repo}/t.txt`, "t local\n");
  own(h, repo, ["stash", "push", "--quiet", "-m", "reviewed"]);
  const [oid] = entries(w, h, repo) as [string];
  const start = headOid(h, repo);
  const newer = push(w, h, repo, "newer");
  h.write(`${repo}/a.txt`, "a2\n");
  own(h, repo, ["commit", "-q", "--no-verify", "-am", "H2"]);
  expect(entries(w, h, repo)).toEqual([newer, oid]);
  // Research.md R11: Git's own `stash branch` with an object ID removes no entry, so the copy drops it at its position.
  const c = copyOf(h, repo);
  own(h, c, ["stash", "branch", NAME, oid]);
  own(h, c, dropArgs(1));
  await withWsl(w, "t068-branch", async (s) => {
    const r = await approved(s, w, repo);
    const rv = await token(s, r, BRANCH(oid));
    expect(rv.plan).toEqual({ selector: "stash@{1}", message: "On main: reviewed", start });
    const from = s.runner.calls.length;
    const { response } = await runOf(s, r, rv.workbenchToken);
    expect({ ...outcome(response), result: response.result }).toEqual({
      ...SUCCEEDED,
      result: { action: "stash-branch", head: { state: "branch", target: `refs/heads/${NAME}`, oid: start }, refs: [{ ref: `refs/heads/${NAME}` }], stash: { oid, state: "dropped" }, changed: listed(["s.txt", "t.txt"]), conflicted: NONE, removed: [removedItem(oid)] },
    });
    expect(steps(s, from)).toEqual([checkoutArgs(start), applyArgs(oid, true), dropArgs(1)]);
  });
  expect(full(w, h, repo)).toEqual(full(w, h, c));
});

type Call = { operationId: string; arguments: readonly string[] };
const has = (call: Call, ...words: string[]) => call.arguments.join("\0").includes(words.join("\0"));

// Plan.md D12 and SC-010: Cancel while the first step of each action waits to start. Data-model §11 gives the entry state.
W(`${TASK} SC-010, FR-030 and plan.md D12 (FR-033): Cancel before the first step of Push, Apply, Pop, Drop, and Create branch gives canceled, starts no step, keeps every byte and the list, and leaves no process of the operation and no arbareto-* scope in the distro`, async (w) => {
  const h = hostOf(w);
  const kept = (state: string) => (oid: string) => ({ oid, state });
  const cases = [
    { name: "push", at: (c: Call) => has(c, "stash", "push"), payload: () => PUSH(), stash: () => undefined },
    { name: "apply", at: (c: Call) => has(c, "stash", "apply"), payload: (oid: string) => APPLY(oid), stash: kept("kept-failed-apply") },
    { name: "pop", at: (c: Call) => has(c, "stash", "apply"), payload: (oid: string) => POP(oid), stash: kept("kept-failed-apply") },
    { name: "drop", at: (c: Call) => has(c, "stash", "drop"), payload: (oid: string) => DROP(oid), stash: () => undefined },
    { name: "branch", at: (c: Call) => has(c, "checkout", "--no-recurse-submodules", "-b"), payload: (oid: string) => BRANCH(oid), stash: kept("kept-failed-checkout") },
  ];
  await withWsl(w, "t068-cancel", async (s) => {
    for (const c of cases) {
      const e = withEntry(w, h, `cancel-${c.name}`);
      if (c.name === "push") h.write(`${e.repo}/a.txt`, "a local\n");
      const before = full(w, h, e.repo);
      const r = await approved(s, w, e.repo);
      const rv = await token(s, r, c.payload(e.w));
      const known = new Set(s.runner.calls.map((x) => x.operationId));
      let held: Call | null = null;
      const release = s.runner.holdStart((call: Call) => {
        if (held === null && !known.has(call.operationId) && c.at(call)) held = call;
        return call === held;
      });
      const from = s.runner.calls.length;
      const requestId = sendRun(s, r, rv.workbenchToken);
      let operationId = "";
      try {
        operationId = await s.operationId(requestId);
        const deadline = Date.now() + RESPONSE_MS;
        while (held === null && Date.now() < deadline) await Bun.sleep(50);
        expect({ name: c.name, held: held !== null }).toEqual({ name: c.name, held: true });
        expect((await s.cancel(operationId)).state).toBe("succeeded");
      } finally {
        release();
      }
      const response = await s.response<Run>(requestId, RESPONSE_MS);
      expect({ name: c.name, ...outcome(response), stash: response.result?.stash }).toEqual({ name: c.name, ...CANCELED, stash: c.stash(e.w) });
      expect({ name: c.name, later: steps(s, from).filter((args) => !c.at({ operationId: "", arguments: args })) }).toEqual({ name: c.name, later: [] });
      await Bun.sleep(AFTER_CLOSE_MS);
      expect({ name: c.name, operation: pgrep(w, operationId), scopes: listScopes(w) }).toEqual({ name: c.name, operation: [], scopes: [] });
      expect({ name: c.name, ...full(w, h, e.repo) }).toEqual({ name: c.name, ...before });
    }
  });
});

// The hook keeps its PID through `exec`, so the PID file names the sleeping process (the `sync-wsl.test.ts` T075 method).
const HOOK_START_MS = 120_000;
// `phases` gets each hook phase (`$1`). The hook sleeps in phase `at`, or at its first call when `at` is null.
const sleepingHook = (pidFile: string, phases = "/dev/null", at: string | null = null) =>
  `#!/bin/sh\necho "$1" >> '${phases}'\n${at === null ? "" : `[ "$1" = ${at} ] || exit 0\n`}echo $$ > '${pidFile}'\nexec /usr/bin/sleep 600\n`;
const phasesOf = (h: GitHost, file: string) => (h.read(file)?.toString("utf8") ?? "").split("\n").filter((l) => l !== "");
// Plan.md D12 (T091): the files-backend ref locks of a killed `stash drop`.
const REF_LOCKS = ["refs/stash.lock", "logs/refs/stash.lock", "packed-refs.lock"];
const gitPathIn = (h: GitHost, repo: string, name: string) => gitOut(h, repo, ["rev-parse", "--path-format=absolute", "--git-path", name]).trimEnd();
// proc(5) `/proc/<pid>/stat`: field 22 is the start time. The `comm` field can hold spaces, so the fields count after its closing `) `.
const START_TIME = 's=$(cat "/proc/$1/stat" 2>/dev/null) || exit 3; s=${s##*) }; set -- $s; shift 19; printf %s "$1"';
// The kill happens only while the PID still has the recorded start time, so a reused PID gets no signal. Exit 1: the hook is gone.
const KILL_SAME = 'p=$1; t=$2; s=$(cat "/proc/$p/stat" 2>/dev/null) || exit 1; s=${s##*) }; set -- $s; shift 19; [ "$1" = "$t" ] || exit 1; kill -KILL "$p"; exit 0';
interface Hook {
  pid: string;
  // Null: the hook ended before its start time was read.
  start: string | null;
}
async function hookOf(w: WslHost, h: GitHost, pidFile: string): Promise<Hook> {
  await until(() => /^\d+\n$/.test(h.read(pidFile)?.toString("utf8") ?? ""), "hook start", HOOK_START_MS);
  const pid = h.read(pidFile)!.toString("utf8").trim();
  const read = sh(w, START_TIME, [pid], { allowExit: [0, 3] });
  return { pid, start: read.exitCode === 0 ? Buffer.from(read.bytes).toString("utf8") : null };
}
// Exit 0: the hook was alive and got SIGKILL. Exit 1: the hook was gone.
const hookExit = (w: WslHost, hook: Hook): number | null => (hook.start === null ? 1 : sh(w, KILL_SAME, [hook.pid, hook.start], { allowExit: [0, 1] }).exitCode);

// Research.md R16: the first hook of each step. Push, Apply, Pop, and the Create branch checkout write the index first.
// Only a drop of the last entry runs a hook, `reference-transaction` for `refs/stash`; the `withEntry` fixture holds one entry.
// A killed step has no Git oracle, so the outcome class follows the fresh state (plan.md D12, `conclude`): unchanged gives canceled, changed gives failed-with-effects.
W(`${TASK} SC-010, FR-030, FR-031 and plan.md D12 (FR-033): Cancel while the step of Push, Apply, Pop, Drop, and Create branch runs a sleeping hook in the distro leaves no process of the operation, no hook process, and no arbareto-* scope; the outcome class matches the fresh state`, async (w) => {
  const h = hostOf(w);
  const cases = [
    { name: "push", hook: "post-index-change", payload: () => PUSH() },
    { name: "apply", hook: "post-index-change", payload: (oid: string) => APPLY(oid) },
    { name: "pop", hook: "post-index-change", payload: (oid: string) => POP(oid) },
    { name: "drop", hook: "reference-transaction", payload: (oid: string) => DROP(oid) },
    { name: "branch", hook: "post-index-change", payload: (oid: string) => BRANCH(oid) },
  ];
  await withWsl(w, "t068-cancel-live", async (s) => {
    for (const c of cases) {
      const e = withEntry(w, h, `live-${c.name}`);
      if (c.name === "push") h.write(`${e.repo}/a.txt`, "a local\n");
      // The hook exists before the trust read, so the approval covers it. No read of the review writes the index or a ref.
      const pidFile = `${e.repo}-hook.pid`;
      const phases = `${e.repo}-phases.txt`;
      h.write(`${e.repo}/.git/hooks/${c.hook}`, sleepingHook(pidFile, phases));
      const before = full(w, h, e.repo);
      const r = await approved(s, w, e.repo);
      const rv = await token(s, r, c.payload(e.w));
      expect({ name: c.name, early: h.read(pidFile) }).toEqual({ name: c.name, early: null });
      let hook: Hook | undefined;
      try {
        const requestId = sendRun(s, r, rv.workbenchToken);
        const operationId = await s.operationId(requestId);
        hook = await hookOf(w, h, pidFile);
        expect((await s.cancel(operationId)).state).toBe("succeeded");
        const response = await s.response<Run>(requestId, RESPONSE_MS);
        await Bun.sleep(AFTER_CLOSE_MS);
        const [operation, scopes, alive] = [pgrep(w, operationId), listScopes(w), hookExit(w, hook)];
        hook = undefined;
        expect({ name: c.name, operation, scopes, hook: alive }).toEqual({ name: c.name, operation: [], scopes: [], hook: 1 });
        const after = full(w, h, e.repo);
        const unchanged = Bun.deepEquals(after, before, true);
        const facts = c.name === "drop" ? `removed=${JSON.stringify(response.result?.removed ?? null)} reviewedRemoved=${String(response.result?.reviewedRemoved)} locks=${JSON.stringify(response.result?.locks ?? null)}` : `stash=${JSON.stringify(response.result?.stash ?? null)}`;
        console.log(`OBSERVATION ${TASK}: live-cancel ${c.name} hook=${c.hook} phases=${phasesOf(h, phases).join(",")} state=${response.state} code=${response.code ?? "none"} unchanged=${unchanged} ${facts} git=${w.gitVersion ?? "unknown"}`);
        expect({ name: c.name, ...outcome(response) }).toEqual({ name: c.name, ...(unchanged ? CANCELED : WITH_EFFECTS) });
        // T091, data-model §8 ref-kept: Git emptied the reflog and kept `refs/stash` at W. A WSL Git gets no command.
        if (c.name === "drop") {
          const r = repoAt(w, h, e.repo);
          expect({ phases: phasesOf(h, phases), removed: response.result?.removed, reviewedRemoved: response.result?.reviewedRemoved, locks: response.result?.locks ?? null }).toEqual({ phases: ["preparing"], removed: [{ oid: e.w, command: null, state: "ref-kept" }], reviewedRemoved: true, locks: null });
          expect({ ref: stashValue(r), records: entries(w, h, e.repo).length, locks: h.existing(["index.lock", ...REF_LOCKS].map((name) => gitPathIn(h, e.repo, name))) }).toEqual({ ref: e.w, records: 0, locks: [] });
        }
      } finally {
        if (hook !== undefined) hookExit(w, hook);
      }
      h.write(`${e.repo}/.git/hooks/${c.hook}`, "#!/bin/sh\nexit 0\n");
    }
  });
});

// T091: the hook passes `preparing` and sleeps in `prepared`, when Git holds `refs/stash.lock` and `packed-refs.lock` (probe 2026-12-06, Git 2.55).
W(`${TASK} T091 plan.md D12 (FR-033): Cancel while the reference-transaction hook of the last-entry drop sleeps in prepared gives failed-with-effects with the ref locks that the distro Git left and the ref-kept item; the next Stash review refuses LOCKED with the refs/stash.lock path`, async (w) => {
  const h = hostOf(w);
  await withWsl(w, "t091-prepared", async (s) => {
    const e = withEntry(w, h, "t091-prepared");
    const pidFile = `${e.repo}-hook.pid`;
    const phases = `${e.repo}-phases.txt`;
    h.write(`${e.repo}/.git/hooks/reference-transaction`, sleepingHook(pidFile, phases, "prepared"));
    const r = await approved(s, w, e.repo);
    const rv = await token(s, r, DROP(e.w));
    let hook: Hook | undefined;
    try {
      const requestId = sendRun(s, r, rv.workbenchToken);
      const operationId = await s.operationId(requestId);
      hook = await hookOf(w, h, pidFile);
      expect((await s.cancel(operationId)).state).toBe("succeeded");
      const response = await s.response<Run>(requestId, RESPONSE_MS);
      await Bun.sleep(AFTER_CLOSE_MS);
      const alive = hookExit(w, hook);
      hook = undefined;
      const left = REF_LOCKS.filter((name) => h.existing([gitPathIn(h, e.repo, name)]).length === 1);
      const pathOf = (name: string) => wslIdentityPath(w.distro, gitPathIn(h, e.repo, name));
      console.log(`OBSERVATION ${TASK}: T091 prepared phases=${phasesOf(h, phases).join(",")} state=${response.state} removed=${JSON.stringify(response.result?.removed ?? null)} reviewedRemoved=${String(response.result?.reviewedRemoved)} locks=${JSON.stringify(response.result?.locks ?? null)} left=${left.join(",")} git=${w.gitVersion ?? "unknown"}`);
      expect({ hook: alive, last: phasesOf(h, phases).at(-1), left: left.includes("refs/stash.lock"), ref: stashValue(repoAt(w, h, e.repo)) }).toEqual({ hook: 1, last: "prepared", left: true, ref: e.w });
      expect({ ...outcome(response), removed: response.result?.removed, reviewedRemoved: response.result?.reviewedRemoved, locks: response.result?.locks }).toEqual({
        ...WITH_EFFECTS,
        removed: [{ oid: e.w, command: null, state: "ref-kept" }],
        reviewedRemoved: true,
        locks: left.map((name) => ({ path: pathOf(name), remedy: { text: LOCKED_REMEDY } })),
      });
      h.write(`${e.repo}/a.txt`, "a local\n");
      expect(refusalOf(await review(s, r, PUSH()))).toEqual({ state: "failed", code: "LOCKED", result: { path: pathOf("refs/stash.lock"), remedy: { text: LOCKED_REMEDY } } });
    } finally {
      if (hook !== undefined) hookExit(w, hook);
    }
  });
});

// T092: a hook that rejects `prepared` stops the distro Git after the reflog rewrite and before the ref delete. Git exits non-zero, and the fresh reads equal the `preparing` case.
W(`${TASK} T092 data-model §8 ref-kept (FR-022, FR-033): a reference-transaction hook that rejects the last-entry drop in prepared gives failed-with-effects; refs/stash keeps W with no record; the removed item is ref-kept with no command, because the Git is a WSL Git`, async (w) => {
  const h = hostOf(w);
  await withWsl(w, "t092-hook", async (s) => {
    const e = withEntry(w, h, "t092-hook");
    h.write(`${e.repo}/.git/hooks/reference-transaction`, '#!/bin/sh\nif [ "$1" = prepared ]; then exit 1; fi\nexit 0\n');
    const r = await approved(s, w, e.repo);
    const rv = await token(s, r, DROP(e.w));
    const { response } = await runOf(s, r, rv.workbenchToken);
    console.log(`OBSERVATION ${TASK}: T092 hook state=${response.state} removed=${JSON.stringify(response.result?.removed ?? null)} git=${w.gitVersion ?? "unknown"}`);
    expect({ ...outcome(response), removed: response.result?.removed, reviewedRemoved: response.result?.reviewedRemoved, locks: response.result?.locks ?? null }).toEqual({ ...WITH_EFFECTS, removed: [{ oid: e.w, command: null, state: "ref-kept" }], reviewedRemoved: true, locks: null });
    expect({ ref: stashValue(repoAt(w, h, e.repo)), records: entries(w, h, e.repo).length }).toEqual({ ref: e.w, records: 0 });
  });
});

// The FR-026 hidden parents: parent 2 and parent 3 of W that no other start reaches (plan.md D9 step 2). The other starts are each ref of
// `refs/heads`, `refs/remotes`, and `refs/tags` that peels to a commit, HEAD, parent 1 of W, and the other candidate parent. Plain `rev-list` only.
function hiddenParents(h: GitHost, repo: string, oid: string): string[] {
  const parents = gitOut(h, repo, ["rev-list", "--parents", "-n", "1", oid]).trim().split(" ").slice(1);
  const names = gitOut(h, repo, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes", "refs/tags"]).split("\n").filter((l) => l !== "");
  const peeled = gitOut(h, repo, ["cat-file", "--batch-check=%(objectname) %(objecttype)"], { input: Buffer.from(names.map((n) => `${n}^{}\n`).join("")) })
    .split("\n")
    .filter((l) => l.endsWith(" commit"))
    .map((l) => l.split(" ")[0]!);
  const others = [...peeled, headOid(h, repo), ...parents.slice(0, 1)];
  const candidates = parents.slice(1, 3);
  return candidates.filter((k) => !gitOut(h, repo, ["rev-list", ...others, ...candidates.filter((x) => x !== k), "--"]).split("\n").includes(k));
}

// Distinct commit dates keep the `--date-order` result free of ties (git-rev-list(1) `--date-order`).
const at = (seconds: number) => ({ env: { GIT_AUTHOR_DATE: `${1_600_000_000 + seconds} +0000`, GIT_COMMITTER_DATE: `${1_600_000_000 + seconds} +0000` } });

W(`${TASK} SC-006, FR-026 and FR-027, plan.md D9 (FR-033): in scope all, the History rows of a distro repository with one stash entry equal the distro Git's rev-list without I and U; the W row keeps its stash label and its real parents`, async (w) => {
  const h = hostOf(w);
  const repo = `${h.root}/t068-history-${++builds}`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
  h.write(`${repo}/f.txt`, "1\n");
  own(h, repo, ["add", "--", "f.txt"]);
  gitRun(h, repo, ["commit", "-q", "--no-verify", "-m", "R"], at(1));
  h.write(`${repo}/f.txt`, "2\n");
  gitRun(h, repo, ["commit", "-q", "--no-verify", "-am", "H"], at(2));
  h.write(`${repo}/f.txt`, "staged\n");
  own(h, repo, ["add", "--", "f.txt"]);
  h.write(`${repo}/f.txt`, "working\n");
  h.write(`${repo}/u.txt`, "untracked\n");
  gitRun(h, repo, ["stash", "push", "-q", "-u", "-m", "entry"], at(3));
  const [oid, start, i, u] = gitOut(h, repo, ["rev-list", "--parents", "-n", "1", "refs/stash"]).trim().split(" ") as [string, string, string, string];
  const hidden = hiddenParents(h, repo, oid);
  expect(hidden.sort()).toEqual([i, u].sort());
  // The contract Δ3 view order: one `rev-list --parents --date-order --stdin` of the sorted start points (`startPoints`).
  const starts = [...new Set([oid, start, headOid(h, repo)])].sort();
  const rows = gitOut(h, repo, ["--no-optional-locks", "rev-list", "--parents", "--date-order", "--stdin"], { input: Buffer.from(starts.map((x) => `${x}\n`).join("")) })
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => {
      const [row, ...parents] = l.split(" ");
      return { oid: row!, parents };
    })
    .filter((row) => !hidden.includes(row.oid));
  await withWsl(w, "t068-history", async (s) => {
    const r = await open(s, w, repo);
    const view = await opened(s, r.repositoryId, r.generation, "all");
    const loaded = await load(s, r.repositoryId, view.viewId, { end: true });
    expect(outcome(loaded)).toEqual(SUCCEEDED);
    const got: ViewRow[] = await allRows(s, r.repositoryId, view.viewId, loaded.result!.rows);
    expect(got.map((x) => ({ oid: x.oid, parents: x.parents }))).toEqual(rows);
    const top = got.find((x) => x.oid === oid)!;
    expect(top.labels).toContainEqual({ kind: "stash", name: "stash", invalidUtf8: false });
    expect(top.parents).toEqual([start, i, u]);
  });
});
