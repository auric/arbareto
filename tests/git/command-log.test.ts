// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T013, T014, T015: the feature 018 command log (plan.md D2, data-model §1, spec FR-001 to FR-003, FR-007, FR-008, SC-001, SC-002).
// The oracle is the call list of a runner test double. No Git process runs.
// Control mutations: drop the oldest record only at 1,002 (T013); cut before redact (T014); skip `end()` for `notStarted` (T015).
// Result bound controls (contract Δ1): return the whole result; measure the base with `"cut":false`; keep the oldest records.
// T047 controls (feature 026): show the `-e` value unchanged; show the History filter item unchanged.

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import { commandSource, createCommandLog, recordCalls, type CommandSource } from "../../src/git-service/command-log";
import { createCollector, RunnerRefusal, type GitCall, type GitExit, type GitRunner, type WslProbeRun } from "../../src/git-service/git-runner";
import { encodedBytes } from "../../src/git-service/read-steps";
import { grepArgs, historySearchArgs, probeScriptArgs } from "../../src/git-service/commands";
import { COMMAND_LOG_RECORDS, COMMAND_LOG_RESULT_BYTES } from "../../src/contracts/command-log";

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
    expect(s.log.read(0)).toEqual({ records: [], cut: false, firstSequence: 4, lastSequence: 3 });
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

describe("the read result bound (contract Δ1)", () => {
  const LIMIT = COMMAND_LOG_RESULT_BYTES;
  // Records with ASCII repository paths of the given lengths, oldest first. The clocks stay 0, so each path character adds exactly 1 encoded byte.
  function sized(lengths: number[]) {
    const log = createCommandLog(() => 0, () => 0);
    for (const n of lengths) log.begin({ arguments: ["status"], environmentPolicy: "read" }, { repository: "r".repeat(n), wslDistro: null });
    return log;
  }
  // The uncut result of three records with empty paths, and its oldest record.
  const small = sized([0, 0, 0]).read(0);
  const whole = encodedBytes(small);
  const oldest = encodedBytes(small.records[2]);
  // The result with the next older record added. `cut` keeps its value, so the result only grows.
  const plusNext = (read: { records: unknown[] }, next: unknown) => encodedBytes({ ...read, records: [...read.records, next] });
  const newestFirst = (sequences: number[], last: number) => expect(sequences).toEqual(Array.from({ length: sequences.length }, (_, i) => last - i));

  test("a result of exactly the bound is not cut", () => {
    expect(small.cut).toBe(false);
    const read = sized([LIMIT - whole, 0, 0]).read(0);
    expect(read.cut).toBe(false);
    expect(read.records.map((r) => r.sequence)).toEqual([3, 2, 1]);
    expect(encodedBytes(read)).toBe(LIMIT);
  });

  test("one byte more cuts the result, and the oldest record leaves", () => {
    // With `"cut":true`, all three records are exactly the bound. A cut result must still drop a record.
    const read = sized([LIMIT - whole + 1, 0, 0]).read(0);
    expect({ cut: read.cut, first: read.firstSequence, last: read.lastSequence, sequences: read.records.map((r) => r.sequence) }).toEqual({ cut: true, first: 1, last: 3, sequences: [3, 2] });
    expect(encodedBytes(read)).toBeLessThanOrEqual(LIMIT);
  });

  test("a window that fits only with the shorter `\"cut\":true` is kept whole, and the result is exactly the bound", () => {
    // Records 3 and 2 with `"cut":true`: the uncut size without the oldest record and its comma, and 1 byte less for `true`.
    const read = sized([0, LIMIT - (whole - oldest - 1 - 1), 0]).read(0);
    expect(read.cut).toBe(true);
    expect(read.records.map((r) => r.sequence)).toEqual([3, 2]);
    expect(encodedBytes(read)).toBe(LIMIT);
  });

  test("a newest record above the bound gives no records and cut", () => {
    const read = sized([0, 9 * 1024 * 1024]).read(0);
    expect({ cut: read.cut, first: read.firstSequence, last: read.lastSequence, sequences: read.records.map((r) => r.sequence) }).toEqual({ cut: true, first: 1, last: 2, sequences: [] });
  });

  test("a full ring keeps the newest records only, newest first and without gaps, and no older record fits", () => {
    const log = sized(Array(COMMAND_LOG_RECORDS).fill(20_000));
    const read = log.read(0);
    expect(read.cut).toBe(true);
    newestFirst(read.records.map((r) => r.sequence), 1000);
    expect(read.records.length).toBeGreaterThan(0);
    expect(encodedBytes(read)).toBeLessThanOrEqual(LIMIT);
    // The next older record is a copy of any kept record with the next lower sequence.
    expect(plusNext(read, { ...read.records[0]!, sequence: read.records.at(-1)!.sequence - 1 })).toBeGreaterThan(LIMIT);
    // `after` moves the window: only records above it count.
    const newer = log.read(990);
    expect(newer.cut).toBe(false);
    newestFirst(newer.records.map((r) => r.sequence), 1000);
    expect(newer.records).toHaveLength(10);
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

  test("a URL with an escaped `@`, alone or inside an argument, never enters a record", async () => {
    const s = setup();
    await s.runner.run(call(["remote", "add", "--", "origin", "ssh://SAMPLE%40example.invalid/r.git", "https://u:SAMPLE%40example.invalid/r.git"]));
    await s.runner.run(call(["-c", "url.ssh://SAMPLE%40example.invalid/.insteadOf=https://u:SAMPLE%2540example.invalid/", "fetch"]));
    expect(s.log.read(0).records.map((r) => r.arguments)).toEqual([
      ["-c", "url.ssh://<redacted>%40example.invalid/.insteadOf=https://<redacted>%2540example.invalid/", "fetch"],
      ["remote", "add", "--", "origin", "ssh://<redacted>%40example.invalid/r.git", "https://<redacted>%40example.invalid/r.git"],
    ]);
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

describe("T047 the search text (feature 026 FR-028, plan.md D7)", () => {
  const T = "(search text)";
  const grep = (patterns: string[]) => grepArgs({ oid: null, mode: "fixed", matchCase: false, includeUntracked: true, patterns });
  const logged = async (args: readonly string[], environmentPolicy: GitCall["environmentPolicy"] = "search", extra: Partial<GitCall> = {}) => {
    const s = setup();
    await s.runner.run(call(args, { environmentPolicy, ...extra }));
    return { text: JSON.stringify(s.log.read(0)), record: s.log.read(0).records[0]! };
  };

  test("a search call with one `-e` shows its value as (search text)", async () => {
    const args = grep(["sk_live_abc123"]);
    const { text, record } = await logged(args);
    expect(text).not.toContain("sk_live_abc123");
    expect(record.arguments).toEqual(args.map((a) => (a === "sk_live_abc123" ? T : a)));
    expect(record.hiddenCharacters.every((n) => n === 0)).toBe(true);
  });

  test("a search call with two `-e` hides both values, also the values `-e` and `--`", async () => {
    const args = grep(["-e", "--"]);
    const { record } = await logged([...args, "path-a", "-e", "path-b"]);
    expect(record.arguments).toEqual([...args.slice(0, -6), "-e", T, "-e", T, "--untracked", "--", "path-a", "-e", "path-b"]);
  });

  test("a long search text gives no hidden characters and no length", async () => {
    const { text, record } = await logged(grep(["x".repeat(5000)]));
    expect(text).not.toContain("xxxx");
    expect(record.hiddenArguments).toBe(0);
    expect(record.hiddenCharacters.every((n) => n === 0)).toBe(true);
  });

  test("a value as the last argument is hidden, and a last `-e` stays", async () => {
    expect((await logged(["grep", "-e", "secret-last"])).record.arguments).toEqual(["grep", "-e", T]);
    expect((await logged(["grep", "-e"])).record.arguments).toEqual(["grep", "-e"]);
  });

  test("a History filter shows its message, author, and committer values as (search text)", async () => {
    const args = historySearchArgs("msg-secret", null, { author: "auth-secret", committer: "comm-secret", since: 5 });
    const { text, record } = await logged(args);
    expect(text).not.toMatch(/msg-secret|auth-secret|comm-secret/);
    const secret: Record<string, string> = { "--grep=msg-secret": `--grep=${T}`, "--author=auth-secret": `--author=${T}`, "--committer=comm-secret": `--committer=${T}` };
    expect(record.arguments).toEqual(args.map((a) => secret[a] ?? a));
    expect(record.arguments).toContain("--since-as-filter=@5 +0000");
  });

  test("a History value with `=` and `--` is hidden, and paths after `--` stay", async () => {
    const args = historySearchArgs("a=b -- --grep=x", ["--grep=keep"]);
    const { text, record } = await logged(args);
    expect(text).not.toContain("a=b");
    const end = args.indexOf("--");
    expect(record.arguments.slice(0, end).filter((a) => a.startsWith("--grep="))).toEqual([`--grep=${T}`]);
    expect(record.arguments.slice(end)).toEqual(["--", "--grep=keep"]);
  });

  test("the WSL matching probe script records only its name, and its `--grep=` values are hidden", async () => {
    const args = probeScriptArgs("/tmp/probe", "a".repeat(40), [["probe-one"], ["probe-two"]]);
    const { text, record } = await logged(args, "search", { script: "matchingProbe" });
    expect(record.script).toBe("matchingProbe");
    expect(text).not.toMatch(/probe-one|probe-two/);
    expect(record.arguments.filter((a) => a === `--grep=${T}`)).toHaveLength(2);
  });

  test("a call without the search policy keeps its `--grep=` value", async () => {
    const args = historySearchArgs("msg-visible");
    expect((await logged(args, "read")).record.arguments).toEqual(args);
  });

  test("a call without the search policy keeps its `-e` value", async () => {
    const { record } = await logged(["cat-file", "-e", "abc^{commit}"], "read");
    expect(record.arguments).toEqual(["cat-file", "-e", "abc^{commit}"]);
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
