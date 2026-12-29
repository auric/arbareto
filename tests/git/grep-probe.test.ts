// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T012: feature 026 contract Δ3 "Grep probe" and plan.md D4. The direct runs use the host Git; the service runs use the in-process service.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GREP_PROBE_COMMIT, GREP_PROBE_LINES, GREP_PROBE_PATH, GREP_PROBE_RUNS, GREP_PROBE_STREAM, type GrepProbeRun } from "../../src/contracts/grep-probe";
import { MATCHING_PROBE_WSL_FOLDER } from "../../src/contracts/matching-probe";
import { isIdentifier } from "../../src/contracts/operations";
import { grepProbeArgs } from "../../src/git-service/commands";
import { createFileSearch } from "../../src/git-service/file-search";
import type { GitCall, GitRunner } from "../../src/git-service/git-runner";
import { printOrigin } from "../origin";
import { FIXTURE_ROOT, useFixtureRoot } from "./fixture-root";
import { makeRepo, search, SHELL, viewOf, withService } from "./file-search-harness";
import { gitExit } from "./history-diff-fixtures";
import { gitPath } from "./history-view-harness";
import { caseTest } from "./service-harness";

printOrigin("../../src/contracts/grep-probe.ts", import.meta.dir);
printOrigin("../../src/git-service/file-search.ts", import.meta.dir);

useFixtureRoot();

const TASK = "T012";
const TIMEOUT_MS = 300_000;
const isProbe = (c: { arguments: readonly string[] }) => c.arguments.some((a) => a.startsWith("--git-dir="));
const isProbeGrep = (c: { arguments: readonly string[] }) => isProbe(c) && c.arguments.includes("grep");
const isUserGrep = (c: { arguments: readonly string[] }) => !isProbe(c) && c.arguments.includes("grep");
const probes = () => readdirSync(tmpdir()).filter((n) => n.startsWith("arbareto-probe-")).sort();
const record = (line: number, text: string) => Buffer.concat([Buffer.from(`${GREP_PROBE_COMMIT}:${GREP_PROBE_PATH}\u0000${line}\u00001\u0000`), Buffer.from(text), Buffer.from("\n")]);

test("the stream imports into an empty bare repository; each run gives exactly its contract records on the host Git", () => {
  const dir = mkdtempSync(join(FIXTURE_ROOT, "probe-"));
  expect(gitExit(gitPath(), FIXTURE_ROOT, dir, ["init", "--bare", "-q", "--template=", "--object-format=sha1", dir]).exitCode).toBe(0);
  expect(gitExit(gitPath(), FIXTURE_ROOT, dir, [`--git-dir=${dir}`, "fast-import", "--quiet"], {}, GREP_PROBE_STREAM).exitCode).toBe(0);
  expect(gitExit(gitPath(), FIXTURE_ROOT, dir, [`--git-dir=${dir}`, "rev-parse", "refs/heads/probe"]).stdout.toString().trim()).toBe(GREP_PROBE_COMMIT);
  for (const run of GREP_PROBE_RUNS) {
    const r = gitExit(gitPath(), FIXTURE_ROOT, dir, grepProbeArgs(dir, GREP_PROBE_COMMIT, run.mode, run.patterns), { LC_ALL: "C.UTF-8" });
    expect({ run: run.patterns, exit: r.exitCode, err: r.stderr.toString() }).toEqual({ run: run.patterns, exit: 0, err: "" });
    expect(r.stdout).toEqual(Buffer.concat(run.lines.map((l) => record(l, GREP_PROBE_LINES[l - 1]!))));
  }
});

caseTest(TASK, "probeOnly gives pass for both parts, runs once per session, and removes its folder", SHELL, () =>
  withService("t012-pass", async (service) => {
    const { repo } = makeRepo("t012-pass", { "a.txt": "x\n" });
    const v = await viewOf(service, repo);
    const before = probes();
    const r = await service.request<{ installationId: string; fixed: string; regex: string }>("searchFiles", { probeOnly: true }, { repositoryId: v.repositoryId, repositoryGeneration: v.repositoryGeneration });
    expect({ state: r.state, fixed: r.result?.fixed, regex: r.result?.regex }).toEqual({ state: "succeeded", fixed: "pass", regex: "pass" });
    expect(probes()).toEqual(before);
    const calls = service.runner.calls.filter(isProbeGrep).length;
    expect(calls).toBe(GREP_PROBE_RUNS.length);
    await service.request("searchFiles", { probeOnly: true }, { repositoryId: v.repositoryId, repositoryGeneration: v.repositoryGeneration });
    expect((await search(service, v, null, "x")).state).toBe("succeeded");
    expect(service.runner.calls.filter(isProbeGrep).length).toBe(calls);
  }),
  TIMEOUT_MS,
);

caseTest(TASK, "a doctored fixed record gives fixed fail, and every search refuses with SEARCH_UNSUPPORTED matching before Git starts", SHELL, () =>
  withService("t012-fixed", async (service) => {
    const { repo, oid } = makeRepo("t012-fixed", { "a.txt": "x\n" });
    const v = await viewOf(service, repo);
    // Line 13 "SS" must never match. The doctored output adds it to the first fixed run.
    service.runner.inject.stdout = (c) => (isProbeGrep(c) && c.arguments.includes("ß") ? Buffer.concat([...GREP_PROBE_RUNS[0]!.lines.map((l) => record(l, GREP_PROBE_LINES[l - 1]!)), record(13, "SS")]) : undefined);
    const r = await service.request<{ fixed: string; regex: string }>("searchFiles", { probeOnly: true }, { repositoryId: v.repositoryId, repositoryGeneration: v.repositoryGeneration });
    expect({ fixed: r.result?.fixed, regex: r.result?.regex }).toEqual({ fixed: "fail", regex: "pass" });
    service.runner.inject.stdout = undefined;
    for (const scope of [oid, null]) {
      const s = await search(service, v, scope, "x");
      expect({ state: s.state, code: s.code, result: s.result as unknown }).toEqual({ state: "failed", code: "SEARCH_UNSUPPORTED", result: { reason: "matching" } });
    }
    expect(service.runner.calls.filter(isUserGrep)).toEqual([]);
  }),
  TIMEOUT_MS,
);

caseTest(TASK, "a failed -P run gives regex fail: a regex search refuses with reason regex, and a fixed search runs", SHELL, () =>
  withService("t012-regex", async (service) => {
    const { repo } = makeRepo("t012-regex", { "a.txt": "x\n" });
    const v = await viewOf(service, repo);
    service.runner.inject.exit = (c) => (isProbeGrep(c as never) && c.arguments.includes("-P") ? 128 : undefined);
    service.runner.inject.stderr = (c) => (isProbeGrep(c) && c.arguments.includes("-P") ? Buffer.from("fatal: cannot use Perl-compatible regexes\n") : undefined);
    const r = await service.request<{ fixed: string; regex: string }>("searchFiles", { probeOnly: true }, { repositoryId: v.repositoryId, repositoryGeneration: v.repositoryGeneration });
    service.runner.inject.exit = undefined;
    service.runner.inject.stderr = undefined;
    expect({ fixed: r.result?.fixed, regex: r.result?.regex }).toEqual({ fixed: "pass", regex: "fail" });
    const regex = await search(service, v, null, "x", { mode: "regex" });
    expect({ code: regex.code, result: regex.result as unknown }).toEqual({ code: "SEARCH_UNSUPPORTED", result: { reason: "regex" } });
    expect((await search(service, v, null, "x")).state).toBe("succeeded");
  }),
  TIMEOUT_MS,
);

// Contract Δ3 WSL: a stub runner gives the output of each `grepProbe` script run. tests/wsl/file-search-wsl.test.ts runs the script in a distro.
describe("WSL grep probe script (contract Δ3)", () => {
  const workspace = { repositoryId: crypto.randomUUID(), gitInstallationId: crypto.randomUUID(), wsl: { distro: "Ubuntu-26.04", path: "/usr/bin/git" } };
  const target = () => ({ operationId: crypto.randomUUID(), signal: new AbortController().signal, workspace, installation: {} }) as never;
  const passed = (run: GrepProbeRun) => Buffer.concat(run.lines.map((l) => record(l, GREP_PROBE_LINES[l - 1]!)));
  type Reply = { stdout?: Uint8Array; stderr?: string; exitCode?: number | null };
  // The stub gives the contract output of the run that the arguments name. `edit` changes the reply of call `i`.
  function stub(edit: (i: number) => Reply = () => ({})) {
    const calls: GitCall[] = [];
    const runner = {
      async run(call: GitCall) {
        const i = calls.push(call) - 1;
        const run = GREP_PROBE_RUNS.find((r) => r.patterns.every((p) => call.arguments.includes(p)))!;
        const reply = { stdout: passed(run), stderr: "", exitCode: 0, ...edit(i) };
        call.stdout.push(reply.stdout);
        if (reply.stderr !== "") call.stderr.push(Buffer.from(reply.stderr));
        return { exitCode: reply.exitCode, activeDescendants: 0 };
      },
    } as unknown as GitRunner;
    return { calls, files: createFileSearch({ runner, trust: {} as never }) };
  }

  test("each probe run is one search run of the grepProbe script with the fixed stream and a new folder, and the answer is kept", async () => {
    const before = probes();
    const { calls, files } = stub();
    expect(await files.probeOnly(target())).toEqual({ result: "succeeded", value: { installationId: workspace.gitInstallationId, fixed: "pass", regex: "pass" } });
    expect(probes()).toEqual(before);
    const dirs = calls.map((c) => c.arguments[0]!);
    expect(dirs.every((dir) => dir.startsWith(MATCHING_PROBE_WSL_FOLDER) && isIdentifier(dir.slice(MATCHING_PROBE_WSL_FOLDER.length)))).toBe(true);
    expect(new Set(dirs).size).toBe(GREP_PROBE_RUNS.length);
    expect(calls.map((c) => ({ script: c.script, policy: c.environmentPolicy, arguments: [...c.arguments], stream: Buffer.from(c.input!).equals(Buffer.from(GREP_PROBE_STREAM)) }))).toEqual(
      GREP_PROBE_RUNS.map((run, i) => ({ script: "grepProbe", policy: "search", arguments: [dirs[i]!, ...grepProbeArgs(dirs[i]!, GREP_PROBE_COMMIT, run.mode, run.patterns)], stream: true })),
    );
    await files.probeOnly(target());
    expect(calls.length).toBe(GREP_PROBE_RUNS.length);
  });

  test("a wrong record, an exit 128, and a stderr line give fail for their mode only", async () => {
    const answer = async (at: number, reply: Reply) => ((await stub((i) => (i === at ? reply : {})).files.probeOnly(target())) as { value?: object }).value;
    expect(await answer(0, { stdout: Buffer.concat([passed(GREP_PROBE_RUNS[0]!), record(13, "SS")]) })).toMatchObject({ fixed: "fail", regex: "pass" });
    expect(await answer(1, { stderr: "warning: x\n" })).toMatchObject({ fixed: "fail", regex: "pass" });
    expect(await answer(2, { stdout: Buffer.alloc(0), stderr: "fatal: x\n", exitCode: 128 })).toMatchObject({ fixed: "pass", regex: "fail" });
  });

  // 125: a failed setup step of the script. 137: a killed process. Null: a closed Job.
  test.each([125, 137, null])("exit %p gives GIT_FAILED and keeps no answer", async (exitCode) => {
    const { calls, files } = stub((i) => (i === 0 ? { stdout: Buffer.alloc(0), exitCode } : {}));
    expect(await files.probeOnly(target())).toEqual({ result: "failed", code: "GIT_FAILED" });
    expect(calls.length).toBe(1);
    expect(await files.probeOnly(target())).toMatchObject({ result: "succeeded", value: { fixed: "pass", regex: "pass" } });
  });

  // Contract Δ3: the fixed search does not use `-P`, so a crash of the regex run leaves it available.
  test("a killed regex run gives regex unknown, a regex search then gives GIT_FAILED, and the next request probes again", async () => {
    const { calls, files } = stub((i) => (i === 2 || i === 5 ? { stdout: Buffer.alloc(0), exitCode: 139 } : {}));
    expect(await files.probeOnly(target())).toMatchObject({ result: "succeeded", value: { fixed: "pass", regex: "unknown" } });
    const regex = { scope: { kind: "commit", viewId: crypto.randomUUID(), oid: "1".repeat(40) }, text: "x", mode: "regex", matchCase: false, includeUntracked: false } as const;
    expect(await files.search(target(), regex)).toEqual({ result: "failed", code: "GIT_FAILED" });
    expect(await files.probeOnly(target())).toMatchObject({ result: "succeeded", value: { fixed: "pass", regex: "pass" } });
    expect(calls.length).toBe(3 * GREP_PROBE_RUNS.length);
  });
});
