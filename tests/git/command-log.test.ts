// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T013, T014, T015: the feature 018 command log (plan.md D2, data-model §1, spec FR-001 to FR-003, FR-007, FR-008, SC-001, SC-002).
// The oracle is the call list of a runner test double. No Git process runs.
// Control mutations: drop the oldest record only at 1,002 (T013); cut before redact (T014); skip `end()` for `notStarted` (T015).

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import { commandSource, createCommandLog, recordCalls, type CommandSource } from "../../src/git-service/command-log";
import { createCollector, RunnerRefusal, type GitCall, type GitExit, type GitRunner, type WslProbeRun } from "../../src/git-service/git-runner";

printOrigin("../../src/git-service/command-log.ts", import.meta.dir);

const REPO_ID = "0b6c1f7e-2d4a-4b8e-9c3f-5a7d1e2f3a4b";
const CONTEXT = { contextKind: "registeredOperation", gitInstallationId: "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", repositoryId: REPO_ID } as const;

function call(args: readonly string[], extra: Partial<GitCall> = {}): GitCall {
  return {
    operationId: crypto.randomUUID(),
    context: CONTEXT,
    arguments: args,
    environmentPolicy: "read",
    limits: { deadlineMs: 30_000 },
    stdout: createCollector({ maxBytes: 16 }),
    stderr: createCollector({ maxBytes: 16 }),
    signal: new AbortController().signal,
    ...extra,
  };
}

// The runner test double: each `run` records its call and ends by the planned step.
type Step = (c: GitCall) => Promise<GitExit>;
function double(step: Step = async () => ({ exitCode: 0, activeDescendants: 0 })) {
  const calls: GitCall[] = [];
  const runner = {
    step,
    async run(c: GitCall) {
      calls.push(c);
      return runner.step(c);
    },
    closeJob: (operationId: string) => void calls.push({ operationId } as GitCall),
    async wslProbe(probe: WslProbeRun) {
      calls.push(probe as unknown as GitCall);
      return runner.step(probe as unknown as GitCall);
    },
  };
  return { runner, calls };
}

const source: CommandSource = (context) => ("repositoryId" in context && context.repositoryId === REPO_ID ? { repository: "C:/work/repo", wslDistro: null } : { repository: null, wslDistro: null });

function setup(step?: Step, from: CommandSource = source) {
  let t = 0;
  const log = createCommandLog(() => 1_765_000_000_000 + t, () => t);
  const d = double(step);
  const runner = recordCalls(d.runner as unknown as GitRunner, log, from);
  return { log, runner, calls: d.calls, d, tick: (ms: number) => void (t += ms) };
}

describe("T013 the ring (SC-001)", () => {
  test("each run gives one record in sequence order, with the arguments of the call", async () => {
    const s = setup();
    for (let i = 0; i < 5; i++) await s.runner.run(call(["--no-lazy-fetch", "status", `-${i}`]));
    const read = s.log.read(0);
    expect(read.records.map((r) => r.sequence)).toEqual([5, 4, 3, 2, 1]);
    expect(read.records.map((r) => r.arguments)).toEqual(s.calls.map((c) => [...c.arguments]).reverse());
    expect(read.records.every((r) => r.repository === "C:/work/repo" && r.policy === "read" && r.end === "exited" && r.exitCode === 0)).toBe(true);
    expect({ first: read.firstSequence, last: read.lastSequence }).toEqual({ first: 1, last: 5 });
  });

  test("the 1,001st record drops the first, and `after` gives only newer records", async () => {
    const s = setup();
    for (let i = 0; i < 1000; i++) await s.runner.run(call(["status"]));
    expect(s.log.read(0).firstSequence).toBe(1);
    await s.runner.run(call(["status"]));
    const all = s.log.read(0);
    expect(all.records).toHaveLength(1000);
    expect({ first: all.firstSequence, last: all.lastSequence, newest: all.records[0]!.sequence, oldest: all.records.at(-1)!.sequence }).toEqual({ first: 2, last: 1001, newest: 1001, oldest: 2 });
    expect(s.log.read(998).records.map((r) => r.sequence)).toEqual([1001, 1000, 999]);
    expect(s.log.read(1001).records).toEqual([]);
  });

  test("Clear empties the ring and keeps the counter", async () => {
    const s = setup();
    for (let i = 0; i < 3; i++) await s.runner.run(call(["status"]));
    s.log.clear();
    expect(s.log.read(0)).toEqual({ records: [], firstSequence: 4, lastSequence: 3 });
    await s.runner.run(call(["status"]));
    expect(s.log.read(0).records.map((r) => r.sequence)).toEqual([4]);
  });

  test("a read gives copies: a later end does not change an earlier read", async () => {
    let release!: (e: GitExit) => void;
    const s = setup(() => new Promise((r) => (release = r)));
    const running = s.runner.run(call(["status"]));
    const before = s.log.read(0).records[0]!;
    expect({ end: before.end, exitCode: before.exitCode, durationMs: before.durationMs }).toEqual({ end: "running", exitCode: null, durationMs: null });
    release({ exitCode: 0, activeDescendants: 0 });
    await running;
    expect(before.end).toBe("running");
    expect(s.log.read(0).records[0]!.end).toBe("exited");
  });
});

describe("T014 redaction and cuts (FR-003, FR-007, SC-002)", () => {
  const planted = "https://u:secretpw@example.invalid/r.git";

  test("a URL password in clone, ls-remote, and remote arguments never enters a record", async () => {
    const s = setup();
    await s.runner.run(call(["--no-lazy-fetch", "clone", "--", planted, "dest"]));
    await s.runner.run(call(["--no-lazy-fetch", "ls-remote", planted]));
    await s.runner.run(call(["--no-lazy-fetch", "remote", "add", "origin", planted]));
    const text = JSON.stringify(s.log.read(0));
    expect(text).not.toContain("secretpw");
    expect(text).not.toContain("u:");
    expect(s.log.read(0).records[2]!.arguments[3]).toBe("https://<redacted>@example.invalid/r.git");
  });

  test("redaction comes before the cut: a password longer than the cut stays hidden", async () => {
    const s = setup();
    const long = `https://u:secretpw${"x".repeat(1100)}@example.invalid/r`;
    await s.runner.run(call(["ls-remote", long]));
    const r = s.log.read(0).records[0]!;
    expect(JSON.stringify(r)).not.toContain("secretpw");
    expect(r.arguments[1]).toBe("https://<redacted>@example.invalid/r");
    expect(r.hiddenCharacters).toEqual([0, 0]);
  });

  test("an argument keeps 1,024 characters, and a record keeps 4,096 characters in total", async () => {
    const s = setup();
    await s.runner.run(call(["a".repeat(1500), ...Array(4).fill("b".repeat(1000)), "c"]));
    const r = s.log.read(0).records[0]!;
    expect(r.arguments.map((a) => a.length)).toEqual([1024, 1000, 1000, 1000]);
    expect(r.hiddenCharacters).toEqual([476, 0, 0, 0]);
    expect(r.hiddenArguments).toBe(2);
  });

  test("a cut never splits a surrogate pair", async () => {
    const s = setup();
    await s.runner.run(call([`${"a".repeat(1023)}😀tail`]));
    const r = s.log.read(0).records[0]!;
    expect(r.arguments[0]).toBe("a".repeat(1023));
    expect(r.arguments[0]!.isWellFormed()).toBe(true);
    expect(r.hiddenCharacters).toEqual([6]);
  });

  test("standard input, output, and environment values never enter a record", async () => {
    const s = setup(async (c) => {
      c.stdout.push(new TextEncoder().encode("stdout-secret"));
      return { exitCode: 0, activeDescendants: 0 };
    });
    await s.runner.run(call(["commit", "--file=-"], { input: new TextEncoder().encode("input-secret") }));
    const text = JSON.stringify(s.log.read(0));
    expect(text).not.toContain("input-secret");
    expect(text).not.toContain("stdout-secret");
    expect(Object.keys(s.log.read(0).records[0]!).toSorted()).toEqual(
      ["arguments", "durationMs", "end", "exitCode", "hiddenArguments", "hiddenCharacters", "policy", "repository", "script", "sequence", "startedAt", "wslDistro"].toSorted(),
    );
  });
});

describe("T015 the runner hook (FR-001, FR-008)", () => {
  const exit = (e: Partial<GitExit>): Step => async () => ({ exitCode: null, activeDescendants: 0, ...e });

  test.each([
    ["exited", exit({ exitCode: 1 }), 1],
    ["deadline", exit({ deadline: "deadline" }), null],
    ["jobClosed", exit({}), null],
    ["stopped", exit({ diagnosticLimit: true }), null],
  ] as const)("end %s", async (end, step, exitCode) => {
    const s = setup(step);
    await s.runner.run(call(["status"]));
    const r = s.log.read(0).records[0]!;
    expect({ end: r.end, exitCode: r.exitCode }).toEqual({ end, exitCode });
  });

  test("end stopped: a full stdout collector of a `read` call without an exit code", async () => {
    const s = setup(async (c) => {
      c.stdout.push(new Uint8Array(32));
      return { exitCode: null, activeDescendants: 0 };
    });
    await s.runner.run(call(["cat-file"]));
    expect(s.log.read(0).records[0]!.end).toBe("stopped");
  });

  test("end canceled: the call's signal aborted before the exit, with or without an exit reply", async () => {
    const a = new AbortController();
    const s = setup(async () => {
      a.abort();
      return { exitCode: null, activeDescendants: 0 };
    });
    await s.runner.run(call(["fetch"], { signal: a.signal }));
    const b = new AbortController();
    s.d.runner.step = async () => {
      b.abort();
      throw new Error("canceled walk");
    };
    await expect(s.runner.run(call(["fetch"], { signal: b.signal }))).rejects.toThrow("canceled walk");
    expect(s.log.read(0).records.map((r) => r.end)).toEqual(["canceled", "canceled"]);
  });

  test("end notStarted: a call that `checkCall` refuses never reaches the shell, and the record has no exit code", async () => {
    const s = setup(async () => {
      throw new RunnerRefusal("INVALID_REQUEST");
    });
    await expect(s.runner.run(call(["status"], { operationId: "not-an-identifier" }))).rejects.toBeInstanceOf(RunnerRefusal);
    await expect(s.runner.run(call(["--no-lazy-fetch", "status", "a\u0000b"]))).rejects.toBeInstanceOf(RunnerRefusal);
    const records = s.log.read(0).records;
    expect(records.map((r) => ({ end: r.end, exitCode: r.exitCode, durationMs: r.durationMs }))).toEqual([
      { end: "notStarted", exitCode: null, durationMs: 0 },
      { end: "notStarted", exitCode: null, durationMs: 0 },
    ]);
  });

  // `checkCall` accepts these calls: a registered call starts with `--no-lazy-fetch`.
  test("end unknown: a valid call that the runner rejects may have started Git, so the end is never notStarted", async () => {
    const s = setup(async () => {
      throw new RunnerRefusal("PROCESS_OWNERSHIP_FAILED");
    });
    await expect(s.runner.run(call(["--no-lazy-fetch", "push", "origin", "main"]))).rejects.toBeInstanceOf(RunnerRefusal);
    s.d.runner.step = async () => {
      throw new Error("channel closed");
    };
    await expect(s.runner.run(call(["--no-lazy-fetch", "status"]))).rejects.toThrow("channel closed");
    expect(s.log.read(0).records.map((r) => ({ end: r.end, exitCode: r.exitCode }))).toEqual([
      { end: "unknown", exitCode: null },
      { end: "unknown", exitCode: null },
    ]);
  });

  test("the duration is the clock difference in whole milliseconds, and the start time comes from the service clock", async () => {
    const s = setup(async () => {
      s.tick(41.6);
      return { exitCode: 0, activeDescendants: 0 };
    });
    await s.runner.run(call(["status"]));
    const r = s.log.read(0).records[0]!;
    expect({ durationMs: r.durationMs, startedAt: r.startedAt }).toEqual({ durationMs: 42, startedAt: 1_765_000_000_000 });
  });

  test("a WSL call records the distro, and a script call records the script name with its own arguments", async () => {
    const s = setup(undefined, () => ({ repository: "\\\\wsl.localhost\\Ubuntu-26.04\\home\\u\\r", wslDistro: "Ubuntu-26.04" }));
    await s.runner.run(call(["--no-lazy-fetch", "status", "--porcelain=v2"]));
    await s.runner.run(call(["7", "1"], { script: "matchingProbe" }));
    const [script, git] = s.log.read(0).records;
    expect({ distro: git!.wslDistro, script: git!.script, args: git!.arguments }).toEqual({ distro: "Ubuntu-26.04", script: null, args: ["--no-lazy-fetch", "status", "--porcelain=v2"] });
    expect({ distro: script!.wslDistro, script: script!.script, args: script!.arguments }).toEqual({ distro: "Ubuntu-26.04", script: "matchingProbe", args: ["7", "1"] });
  });

  test("a context without a registered repository records null", async () => {
    const s = setup();
    await s.runner.run(call(["version"], { context: { contextKind: "gitProbe", bootstrapId: crypto.randomUUID() } }));
    expect(s.log.read(0).records[0]!.repository).toBeNull();
  });

  test("other runner methods pass through, and a later change of `run` still records", async () => {
    const s = setup();
    (s.runner as unknown as { closeJob(id: string): void }).closeJob("x");
    expect(s.calls.at(-1)!.operationId).toBe("x");
    expect(s.log.read(0).records).toEqual([]);
    s.d.runner.run = async () => ({ exitCode: 128, activeDescendants: 0 });
    await s.runner.run(call(["status"]));
    expect(s.log.read(0).records[0]!.exitCode).toBe(128);
  });

  test("a WSL Git probe gives a record with its distro, no arguments, and the probe policy", async () => {
    const s = setup(async () => ({ exitCode: 0, activeDescendants: 0 }));
    const probe = { operationId: crypto.randomUUID(), bootstrapId: crypto.randomUUID(), distro: "Ubuntu-26.04", limits: { deadlineMs: 30_000 }, stdout: createCollector({ maxBytes: 16 }), stderr: createCollector({ maxBytes: 16 }), signal: new AbortController().signal } as unknown as WslProbeRun;
    await (s.runner as unknown as { wslProbe(p: WslProbeRun): Promise<GitExit> }).wslProbe(probe);
    const r = s.log.read(0).records[0]!;
    expect({ distro: r.wslDistro, repository: r.repository, args: r.arguments, policy: r.policy, end: r.end }).toEqual({ distro: "Ubuntu-26.04", repository: null, args: [], policy: "probe", end: "exited" });
  });
});

describe("commandSource (FR-004, FR-008)", () => {
  const WSL_GIT = "2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f";
  const from = commandSource(
    (id) => (id === REPO_ID ? { worktreeRoot: "\\\\wsl.localhost\\Ubuntu-26.04\\home\\u\\r", wsl: { distro: "Ubuntu-26.04" } } : undefined),
    (id) => (id === WSL_GIT ? "Debian" : undefined),
  );
  test("a registered context gives its workspace and distro", () => expect(from(CONTEXT).wslDistro).toBe("Ubuntu-26.04"));
  test("a globalConfig or clone context of a WSL Git gives the distro of that Git", () => {
    expect(from({ contextKind: "globalConfig", gitInstallationId: WSL_GIT })).toEqual({ repository: null, wslDistro: "Debian" });
    expect(from({ contextKind: "clone", cloneId: crypto.randomUUID(), gitInstallationId: WSL_GIT })).toEqual({ repository: null, wslDistro: "Debian" });
  });
  test("a Windows Git context gives no distro", () => {
    expect(from({ contextKind: "globalConfig", gitInstallationId: crypto.randomUUID() })).toEqual({ repository: null, wslDistro: null });
    expect(from({ contextKind: "gitProbe", bootstrapId: crypto.randomUUID() })).toEqual({ repository: null, wslDistro: null });
  });
});
