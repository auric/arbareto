// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 018 plan.md D2, data-model §1, and spec FR-001 to FR-009: the in-memory Git command log.
// The log is no 001 session log. It never holds standard input, output, or environment values (spec FR-003).

import type { ProcessContext } from "../contracts/channel";
import { COMMAND_ARGUMENT_UNITS, COMMAND_ARGUMENTS_UNITS, COMMAND_LOG_RECORDS, COMMAND_LOG_RESULT_BYTES, type CommandEnd, type CommandRecord, type ReadCommandLogResult } from "../contracts/command-log";
import { redactUrlUserInfo } from "../contracts/submodules";
import { checkCall, checkWslProbe, exitKind, type GitCall, type GitExit, type GitRunner, type WslProbeRun } from "./git-runner";
import { hideProxies, proxyValues } from "./proxy-output";
import { encodedBytes } from "./read-steps";

// The registration facts of a call context. Null fields: the context names no registered repository, or no WSL Git.
export type CommandSource = (context: ProcessContext) => { repository: string | null; wslDistro: string | null };

// A registered context gives its workspace. A context with only `gitInstallationId` (`globalConfig`, `clone`, discovery) gives the distro of that WSL Git.
export function commandSource(workspace: (repositoryId: string) => { worktreeRoot: string; wsl?: { distro: string } } | undefined, wslDistro: (gitInstallationId: string) => string | undefined): CommandSource {
  return (context) => {
    const w = "repositoryId" in context ? workspace(context.repositoryId) : undefined;
    const installation = "gitInstallationId" in context ? context.gitInstallationId : undefined;
    return { repository: w?.worktreeRoot ?? null, wslDistro: w?.wsl?.distro ?? (installation === undefined ? undefined : wslDistro(installation)) ?? null };
  };
}

// The record fields of one process start.
type Started = Pick<GitCall, "arguments" | "environmentPolicy" | "script"> & Partial<Pick<GitCall, "context">>;

// Plan.md D2: redact first, then cut. A cut never splits a surrogate pair.
// Feature 026 FR-028 and plan.md D7: a `search` call shows each `-e` value as "(search text)". Options end at the first `--`.
// User decision 2026-12-21 (026 T047): the History filter items of `historySearchArgs` and the History probes (`probeSearchArgs`, `probeFieldArgs`, `probeScriptArgs`) show their values the same way.
const SEARCH_TEXT = "(search text)";
const FILTER_OPTIONS = ["--grep=", "--author=", "--committer="] as const;
function cutArguments({ arguments: args, environmentPolicy: policy, context }: Started): Pick<CommandRecord, "arguments" | "hiddenArguments" | "hiddenCharacters"> {
  const kept: string[] = [];
  const hidden: number[] = [];
  let total = 0;
  let options = policy === "search";
  const owner = proxyValues(context !== undefined && "repositoryId" in context ? context.repositoryId : null);
  let value = false;
  for (const [i, arg] of args.entries()) {
    const filter = options && !value ? FILTER_OPTIONS.find((o) => arg.startsWith(o)) : undefined;
    const shown = value ? SEARCH_TEXT : filter !== undefined ? filter + SEARCH_TEXT : redactUrlUserInfo(hideProxies(arg, owner));
    if (!value && arg === "--") options = false;
    value = options && !value && arg === "-e";
    let cut = shown.slice(0, COMMAND_ARGUMENT_UNITS);
    if (cut.length < shown.length && /[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
    if (total + cut.length > COMMAND_ARGUMENTS_UNITS) return { arguments: kept, hiddenArguments: args.length - i, hiddenCharacters: hidden };
    kept.push(cut);
    hidden.push(shown.length - cut.length);
    total += cut.length;
  }
  return { arguments: kept, hiddenArguments: 0, hiddenCharacters: hidden };
}

export function createCommandLog(now: () => number = Date.now, clock: () => number = () => performance.now()) {
  const records: CommandRecord[] = [];
  let last = 0;
  let networkFacts: ReadCommandLogResult["networkFacts"];
  return {
    begin(call: Started, source: ReturnType<CommandSource>): { record: CommandRecord; started: number } {
      const record: CommandRecord = {
        sequence: ++last,
        startedAt: now(),
        repository: source.repository,
        wslDistro: source.wslDistro,
        script: call.script ?? null,
        ...cutArguments(call),
        policy: call.environmentPolicy,
        end: "running",
        exitCode: null,
        durationMs: null,
      };
      records.push(record);
      if (records.length > COMMAND_LOG_RECORDS) records.shift();
      return { record, started: clock() };
    },
    end(handle: { record: CommandRecord; started: number }, end: Exclude<CommandEnd, "running">, exitCode: number | null): void {
      handle.record.end = end;
      handle.record.exitCode = exitCode;
      handle.record.durationMs = Math.max(0, Math.round(clock() - handle.started));
    },
    // Feature 027 T062: `networkFacts` starts no process, so it gives no record. Only its time stays here.
    async timeNetworkFacts<T>(request: () => Promise<T>): Promise<T> {
      const startedAt = now();
      const started = clock();
      try {
        return await request();
      } finally {
        networkFacts = { startedAt, durationMs: Math.max(0, Math.round(clock() - started)) };
      }
    },
    // Contract Δ1 `readCommandLog`: newest first, the newest records that fit in COMMAND_LOG_RESULT_BYTES.
    read(after: number): ReadCommandLogResult {
      const out: CommandRecord[] = [];
      for (let i = records.length - 1; i >= 0 && records[i]!.sequence > after; i--) out.push({ ...records[i]! });
      const facts = { firstSequence: records[0]?.sequence ?? last + 1, lastSequence: last, ...(networkFacts === undefined ? {} : { networkFacts }) };
      // Each record adds its bytes and one comma. `"cut":true` encodes 1 byte shorter than `"cut":false`.
      let size = encodedBytes({ records: [], cut: true, ...facts });
      let kept = 0;
      for (const record of out) {
        const next = size + encodedBytes(record) + (kept > 0 ? 1 : 0);
        if (next > COMMAND_LOG_RESULT_BYTES) break;
        size = next;
        kept++;
      }
      if (kept === out.length && size + 1 <= COMMAND_LOG_RESULT_BYTES) return { records: out, cut: false, ...facts };
      // A cut result always drops at least the oldest record.
      return { records: out.slice(0, Math.min(kept, out.length - 1)), cut: true, ...facts };
    },
    // Contract Δ1 `clearCommandLog`: the sequence counter stays.
    clear(): void {
      records.length = 0;
      networkFacts = undefined;
    },
  };
}
export type CommandLog = ReturnType<typeof createCommandLog>;

// Plan.md D2 end rule: a deadline first, then the call's own cancel, then `exitKind`. `diagnosticLimit` is `stopped`.
function endOf(call: Pick<GitCall, "environmentPolicy" | "stdout" | "signal">, exit: GitExit): Exclude<CommandEnd, "running"> {
  const kind = exitKind(exit, call.environmentPolicy, call.stdout);
  if (kind === "deadline") return kind;
  if (call.signal.aborted) return "canceled";
  return kind === "diagnosticLimit" ? "stopped" : kind;
}

// Plan.md D2: a rejected call. Only a call that `checkCall` refuses never reached the shell, so it is `notStarted`.
// Every other rejection can come after the start (a malformed exit reply, a broken channel), so Git may have run.
function rejectedEnd(signal: AbortSignal, valid: () => void): Exclude<CommandEnd, "running"> {
  if (signal.aborted) return "canceled";
  try {
    valid();
  } catch {
    return "notStarted";
  }
  return "unknown";
}

async function recorded(log: CommandLog, fields: Started, source: ReturnType<CommandSource>, call: Pick<GitCall, "environmentPolicy" | "stdout" | "signal">, valid: () => void, start: () => Promise<GitExit>): Promise<GitExit> {
  const handle = log.begin(fields, source);
  let exit: GitExit;
  try {
    exit = await start();
  } catch (error) {
    log.end(handle, rejectedEnd(call.signal, valid), null);
    throw error;
  }
  log.end(handle, endOf(call, exit), exit.exitCode);
  return exit;
}

// Spec FR-001: every `run` and every WSL Git probe of the runner gives one record. The other runner methods stay unchanged.
// The proxy reads each method at call time, so a later change of a runner method still applies.
export function recordCalls<R extends GitRunner>(runner: R, log: CommandLog, source: CommandSource): R {
  const run = (call: GitCall): Promise<GitExit> => recorded(log, call, source(call.context), call, () => checkCall(call), () => runner.run(call));
  // Contract §11 "Git per distro": the probe runs the distro Git without arguments, under the `probe` policy.
  const wslProbe = (probe: WslProbeRun): Promise<GitExit> =>
    recorded(log, { arguments: [], environmentPolicy: "probe" }, { repository: null, wslDistro: probe.distro }, { ...probe, environmentPolicy: "probe" }, () => checkWslProbe(probe), () => (runner as unknown as { wslProbe(p: WslProbeRun): Promise<GitExit> }).wslProbe(probe));
  return new Proxy(runner, {
    get: (target, key) => (key === "run" ? run : key === "wslProbe" && typeof Reflect.get(target, key, target) === "function" ? wslProbe : Reflect.get(target, key, target)),
  });
}
