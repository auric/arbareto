// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 026 contract Δ1 `searchFiles` and Δ3 "Grep probe". Plan.md D1 to D4. Data-model §2 to §5. Research R2 to R5.
// The search text travels only in the argv. The 018 command log shows each `-e` value as "(search text)" (spec FR-028).

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import type { ErrorCode } from "../contracts/errors";
import { GREP_PROBE_COMMIT, GREP_PROBE_LINES, GREP_PROBE_PATH, GREP_PROBE_RUNS, GREP_PROBE_STREAM } from "../contracts/grep-probe";
import { DIAGNOSTIC_RETAINED_BYTES_PER_STREAM, GIT_PROCESS_DEADLINE_MS, SEARCH_MATCHES, SEARCH_OUTPUT_BYTES, SEARCH_RESULT_BYTES, SEARCH_STDERR_BYTES } from "../contracts/limits";
import { MATCHING_PROBE_WSL_FOLDER } from "../contracts/matching-probe";
import { NATIVE } from "../contracts/native-path";
import { redactUrlUserInfo } from "../contracts/submodules";
import { argsOf, type InspectionTarget } from "./commit-changes";
import { grepArgs, grepProbeArgs, probeImportArgs, probeInitArgs } from "./commands";
import { createCollector, RunnerRefusal, type Collector, type GitExit, type GitRunner } from "./git-runner";
import { grepParser, type GrepRecord } from "./grep-parser";
import { contextOf, strictUtf8 } from "./read-steps";
import type { Trust } from "./trust";

export type SearchScope = { kind: "commit"; viewId: string; oid: string } | { kind: "workingTree" };
export interface SearchRequest {
  scope: SearchScope;
  text: string;
  mode: "fixed" | "regex";
  matchCase: boolean;
  includeUntracked: boolean;
}
type Outcome = { result: "succeeded" | "failed"; code?: ErrorCode; value?: unknown } | { result: "canceled" } | { result: "deadline" };
type Answer = { fixed: "pass" | "fail"; regex: "pass" | "fail" | "unknown" };
type Run = { exit: GitExit; stderr: ReturnType<typeof createCollector> } | Outcome;

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const utf8 = new TextEncoder();
const lossy = new TextDecoder("utf-8");
const encoded = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const failed = (code: ErrorCode, value?: unknown): Outcome => ({ result: "failed", code, ...(value === undefined ? {} : { value }) });
// 001 contract §7 "URL user information". The byte limit can cut the last URL before its `@`, so a cut authority goes whole. The redaction can lengthen the text.
const stderrText = (stderr: ReturnType<typeof createCollector>) => {
  if (stderr.bytes === 0) return null;
  const text = lossy.decode(stderr.take());
  return redactUrlUserInfo(stderr.limited ? text.replace(/:\/\/[/\\]*[^/\r\n]*$/, "://<redacted>") : text).slice(0, SEARCH_STDERR_BYTES);
};

export function createFileSearch({ runner, trust }: { runner: GitRunner; trust: Trust }) {
  // Contract Δ3: one answer per Git installation per service session. A stop or a failed setup step keeps no answer.
  const answers = new Map<string, Answer>();

  async function run(t: InspectionTarget, args: string[], stdout: Collector, input?: Uint8Array, script?: "grepProbe"): Promise<Run> {
    if (t.signal.aborted) return { result: "canceled" };
    const stderr = createCollector({ maxBytes: SEARCH_STDERR_BYTES });
    try {
      const exit = await runner.run({
        operationId: t.operationId,
        context: contextOf(t.workspace),
        arguments: args,
        ...(input === undefined ? {} : { input }),
        ...(script === undefined ? {} : { script }),
        environmentPolicy: "search",
        limits: { deadlineMs: GIT_PROCESS_DEADLINE_MS },
        stdout,
        stderr,
        signal: t.signal,
      });
      if (t.signal.aborted) return { result: "canceled" };
      if (exit.deadline !== undefined) return { result: "deadline" };
      if (exit.diagnosticLimit) return failed("OUTPUT_LIMIT");
      return { exit, stderr };
    } catch (error) {
      if (error instanceof RunnerRefusal) return failed(error.code);
      if (t.signal.aborted) return { result: "canceled" };
      throw error;
    }
  }

  // One probe run: exit 0, empty stderr, and exactly the contract records in order.
  // In WSL the `grepProbe` script also makes the repository and removes it. Its exit 125 is a failed setup step.
  async function probeRun(t: InspectionTarget, dir: string, probe: (typeof GREP_PROBE_RUNS)[number]): Promise<"pass" | "fail" | Outcome> {
    const found: GrepRecord[] = [];
    const parser = grepParser(utf8.encode(`${GREP_PROBE_COMMIT}:`), (r) => found.push(r) <= GREP_PROBE_LINES.length);
    let bytes = 0;
    // The contract records take far less than DIAGNOSTIC_RETAINED_BYTES_PER_STREAM. More output, or more records, stops Git.
    const out: Collector = {
      push(chunk) {
        bytes += chunk.length;
        if (bytes <= DIAGNOSTIC_RETAINED_BYTES_PER_STREAM) parser.push(chunk);
      },
      get bytes() {
        return bytes;
      },
      get records() {
        return parser.records;
      },
      get limited() {
        return parser.malformed || found.length > GREP_PROBE_LINES.length || bytes > DIAGNOSTIC_RETAINED_BYTES_PER_STREAM;
      },
    };
    const args = grepProbeArgs(dir, GREP_PROBE_COMMIT, probe.mode, probe.patterns);
    const step = t.workspace.wsl === undefined ? await run(t, args, out) : await run(t, [dir, ...args], out, GREP_PROBE_STREAM, "grepProbe");
    if (!("exit" in step)) return step;
    // git-grep(1) gives 0 or 1, and `usage.c` gives 128 or 129. Another code proves nothing about the search.
    if (![0, 1, 128, 129].includes(step.exit.exitCode ?? -1)) return failed("GIT_FAILED");
    parser.end();
    const expected = probe.lines.map((line) => `${GREP_PROBE_PATH} ${line} 1 ${GREP_PROBE_LINES[line - 1]}`);
    const got = found.map((r) => `${lossy.decode(r.path)} ${r.line} ${r.column} ${lossy.decode(r.lineBytes)}`);
    const same = step.exit.exitCode === 0 && step.stderr.bytes === 0 && !out.limited && !parser.malformed && got.join("\n") === expected.join("\n");
    return same ? "pass" : "fail";
  }

  async function probeRuns(t: InspectionTarget, dirOf: () => string): Promise<Answer | Outcome> {
    const answer: Answer = { fixed: "pass", regex: "pass" };
    let keep = true;
    for (const p of GREP_PROBE_RUNS) {
      const result = await probeRun(t, dirOf(), p);
      if (typeof result === "object") {
        // The fixed search does not use `-P`. A failed regex run proves nothing, so the next request probes again.
        if (p.mode !== "regex" || result.result !== "failed" || result.code !== "GIT_FAILED") return result;
        keep = false;
        answer.regex = "unknown";
      } else if (result === "fail") answer[p.mode] = "fail";
    }
    if (keep) answers.set(t.workspace.gitInstallationId, answer);
    return answer;
  }

  // Contract Δ3 on the service host: a new folder in `os.tmpdir()`, the stream, the runs, and the removal of the folder.
  async function probe(t: InspectionTarget): Promise<Answer | Outcome> {
    const known = answers.get(t.workspace.gitInstallationId);
    if (known !== undefined) return known;
    if (t.workspace.wsl !== undefined) return probeRuns(t, () => `${MATCHING_PROBE_WSL_FOLDER}${crypto.randomUUID()}`);
    let dir: string;
    try {
      dir = await mkdtemp(NATIVE.path.join(tmpdir(), "arbareto-probe-"));
    } catch {
      // Contract gap: no code names a failed probe folder. GIT_FAILED is the generic failure of a read (002 `probeMatching`).
      return failed("GIT_FAILED");
    }
    try {
      for (const [args, input] of [
        [probeInitArgs(dir), undefined],
        [probeImportArgs(dir), GREP_PROBE_STREAM],
      ] as const) {
        const step = await run(t, args, createCollector({ maxBytes: SEARCH_STDERR_BYTES }), input);
        if (!("exit" in step)) return step;
        if (step.exit.exitCode !== 0) return failed("GIT_FAILED");
      }
      return await probeRuns(t, () => dir);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function probeOnly(t: InspectionTarget): Promise<Outcome> {
    const answer = await probe(t);
    return "result" in answer ? answer : { result: "succeeded", value: { installationId: t.workspace.gitInstallationId, ...answer } };
  }

  // Contract Δ1 steps 2 to 6. The handler already validated the request (step 1).
  async function search(t: InspectionTarget, request: SearchRequest): Promise<Outcome> {
    const answer = await probe(t);
    if ("result" in answer) return answer;
    if (answer.fixed === "fail") return failed("SEARCH_UNSUPPORTED", { reason: "matching" });
    if (request.mode === "regex" && answer.regex === "fail") return failed("SEARCH_UNSUPPORTED", { reason: "regex" });
    if (request.mode === "regex" && answer.regex === "unknown") return failed("GIT_FAILED");
    const scope = request.scope;
    if (scope.kind === "workingTree") {
      // Research R2: the working-tree search can run `core.fsmonitor`. The 001 `reads` gate decides before Git starts.
      const listed = await trust.listTrust({ operationId: t.operationId, signal: t.signal, workspace: t.workspace });
      if (!listed.ok) return "stop" in listed ? { result: listed.stop } : failed(listed.code);
      const refused = trust.gate(t.workspace, listed.listing, t.installation, "reads");
      if (refused !== null) return failed(refused);
    }
    const oid = scope.kind === "commit" ? scope.oid : null;
    const groups: { pathBytes: string; pathText: string | null; matches: object[] }[] = [];
    let last: Uint8Array | null = null;
    let matchCount = 0;
    // The encoded `groups` array: "[]" plus each item and its comma.
    let groupBytes = 2;
    let reason: "SEARCH_MATCHES" | "SEARCH_OUTPUT_BYTES" | "SEARCH_RESULT_BYTES" | null = null;
    const parser = grepParser(oid === null ? null : utf8.encode(`${oid}:`), (r) => {
      if (matchCount === SEARCH_MATCHES) {
        reason = "SEARCH_MATCHES";
        return false;
      }
      const match = { line: r.line, column: r.column, lineBytes: b64(r.lineBytes), shortened: r.shortened };
      const same = last !== null && Buffer.compare(last, r.path) === 0;
      let pathText: string | null = null;
      if (!same) {
        try {
          pathText = strictUtf8.decode(r.path);
        } catch {
          pathText = null;
        }
      }
      const add = same ? encoded(match) + 1 : encoded({ pathBytes: b64(r.path), pathText, matches: [match] }) + 1;
      if (groupBytes + add > SEARCH_RESULT_BYTES) {
        reason = "SEARCH_RESULT_BYTES";
        return false;
      }
      groupBytes += add;
      matchCount++;
      if (same) groups[groups.length - 1]!.matches.push(match);
      else groups.push({ pathBytes: b64(r.path), pathText, matches: [match] });
      last = r.path;
      return true;
    });
    let bytes = 0;
    // Data-model §4 order: the output bound first. Only the bytes below it reach the parser, so a record that crosses it is not kept.
    const stdout: Collector = {
      push(chunk) {
        const room = SEARCH_OUTPUT_BYTES - bytes;
        bytes += chunk.length;
        if (reason !== null || parser.malformed) return;
        parser.push(chunk.length > room ? chunk.subarray(0, Math.max(room, 0)) : chunk);
        if (chunk.length > room && reason === null && !parser.malformed) reason = "SEARCH_OUTPUT_BYTES";
      },
      get bytes() {
        return bytes;
      },
      get records() {
        return parser.records;
      },
      get limited() {
        return reason !== null || parser.malformed;
      },
    };
    const step = await run(t, argsOf(t, grepArgs({ oid, mode: request.mode, matchCase: request.matchCase, includeUntracked: request.includeUntracked, patterns: [request.text] })), stdout);
    if (!("exit" in step)) return step;
    if (parser.malformed) return failed("MALFORMED_GIT_OUTPUT");
    const value = (state: object) => ({ searchId: crypto.randomUUID(), scope, groups, matchCount, fileCount: groups.length, state, stderrText: stderrText(step.stderr) });
    // Contract §5: a reached bound stops Git, so its exit code proves nothing.
    if (reason !== null) return { result: "succeeded", value: value({ kind: "limited", reason }) };
    const code = step.exit.exitCode;
    if (code === null) return failed("GIT_FAILED", { stderrText: stderrText(step.stderr) });
    parser.end();
    if (parser.malformed) return failed("MALFORMED_GIT_OUTPUT");
    // Research R4: `builtin/grep.c` sets `ret = !hit`. An `error()` line does not change it, so exit 1 with stderr proves no "no match".
    if (code === 0 && matchCount > 0) return { result: "succeeded", value: value({ kind: "complete" }) };
    if (code === 1 && parser.records === 0 && step.stderr.bytes === 0) return { result: "succeeded", value: value({ kind: "noMatches" }) };
    return failed("GIT_FAILED", { stderrText: stderrText(step.stderr) });
  }

  return { probeOnly, search };
}
