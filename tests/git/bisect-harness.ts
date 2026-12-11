// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 024 plan.md D10: the fixtures L64 and MG, the oracle, and the request helpers of the bisect tests.
// The oracle is Git's own `git bisect` with the same marks on a copy. No helper reads a Git message text.

import { expect } from "bun:test";
import type { BisectState } from "../../src/contracts/envelope";
import { fc, gitOut, gitRun, importStream, refMap, stageEntries, type GitHost } from "./remote-fixtures";
import type { RegistrationResult, Service, ServiceResponse } from "./service-harness";
import { register } from "./sync-harness";

export const SHELL = ["shell-double"] as const;
export const L = "--no-lazy-fetch";
// The files that `builtin/bisect.c` writes (research.md R4, R5), and the BISECT_HEAD of `--no-checkout`.
export const BISECT_FILES = ["BISECT_START", "BISECT_LOG", "BISECT_NAMES", "BISECT_TERMS", "BISECT_FIRST_PARENT", "BISECT_RESET_WHEN_FOUND", "BISECT_ANCESTORS_OK", "BISECT_EXPECTED_REV", "BISECT_HEAD"];

export const outcome = (r: { state: string; code?: string }) => ({ state: r.state, code: r.code });
export const unavailable = (reason: string) => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason } });

function initRepo(h: GitHost, path: string, extra: string[] = []): string {
  gitRun(h, h.root, ["init", "-q", "-b", "main", ...extra, "--", path]);
  for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["advice.detachedHead", "false"]] as const) gitRun(h, path, ["config", key, value]);
  return path;
}

export interface Fixture {
  repo: string;
  // Commit object IDs by label.
  c: Record<string, string>;
  // The first bad commit.
  firstBad: string;
  // The fixture rule: true for a commit that has the bug.
  isBad: (h: GitHost, oid: string) => boolean;
  root: string;
  tip: string;
}

// L64: 64 linear commits on main, c1 to c64. The first bad commit is c37.
export function linear(h: GitHost, name: string, n = 64, first = 37, extra: string[] = []): Fixture {
  const repo = initRepo(h, `${h.root}/${name}`, extra);
  const marks = importStream(h, repo, Array.from({ length: n }, (_, i) => fc({ mark: i + 1, message: `c${i + 1}\n`, ...(i === 0 ? {} : { from: i }), files: { "f.txt": `${i + 1}\n` } })));
  gitRun(h, repo, ["reset", "-q", "--hard", "main"]);
  const c = Object.fromEntries([...marks].map(([m, oid]) => [`c${m}`, oid]));
  const index = new Map([...marks].map(([m, oid]) => [oid, m]));
  return { repo, c, firstBad: c[`c${first}`]!, isBad: (_h, oid) => index.get(oid)! >= first, root: c.c1!, tip: c[`c${n}`]! };
}

// MG: G0, then a1 and a2 on `a`, b1 and b2 on `b`, the merges m1 (a) and m2 (b) on main, then d1 to d3. The first bad commit is b1.
// Merges sit on both sides of b1: m1 does not contain it, m2 and d1 to d3 do.
export function merges(h: GitHost, name: string): Fixture {
  const repo = initRepo(h, `${h.root}/${name}`);
  const marks = importStream(h, repo, [
    fc({ mark: 1, message: "G0\n", files: { "g.txt": "0\n" } }),
    fc({ mark: 2, ref: "refs/heads/a", message: "a1\n", from: 1, files: { "a.txt": "1\n" } }),
    fc({ mark: 3, ref: "refs/heads/a", message: "a2\n", from: 2, files: { "a.txt": "2\n" } }),
    fc({ mark: 4, ref: "refs/heads/b", message: "b1\n", from: 1, files: { "b.txt": "1\n" } }),
    fc({ mark: 5, ref: "refs/heads/b", message: "b2\n", from: 4, files: { "b.txt": "2\n" } }),
    fc({ mark: 6, message: "m1\n", from: 1, merge: [3], files: { "a.txt": "2\n" } }),
    fc({ mark: 7, message: "m2\n", from: 6, merge: [5], files: { "b.txt": "2\n" } }),
    fc({ mark: 8, message: "d1\n", from: 7, files: { "g.txt": "1\n" } }),
    fc({ mark: 9, message: "d2\n", from: 8, files: { "g.txt": "2\n" } }),
    fc({ mark: 10, message: "d3\n", from: 9, files: { "g.txt": "3\n" } }),
  ]);
  gitRun(h, repo, ["reset", "-q", "--hard", "main"]);
  const names = ["G0", "a1", "a2", "b1", "b2", "m1", "m2", "d1", "d2", "d3"];
  const c = Object.fromEntries(names.map((n, i) => [n, marks.get(i + 1)!]));
  const isBad = (hh: GitHost, oid: string) => gitRun(hh, repo, ["merge-base", "--is-ancestor", c.b1!, oid], { allowExit: [0, 1] }).exitCode === 0;
  return { repo, c, firstBad: c.b1!, isBad, root: c.G0!, tip: c.d3! };
}

// An unborn HEAD gives "".
export const headOid = (h: GitHost, repo: string): string => gitOut(h, repo, ["rev-parse", "--verify", "-q", "HEAD"], { allowExit: [0, 1] }).trim();

// Plan.md D10 compare set: the bisect refs, HEAD, `ls-files -z --stage`, the working-file SHA-256, and the existing bisect files.
export function bisectShape(h: GitHost, repo: string) {
  const paths = gitOut(h, repo, ["rev-parse", "--path-format=absolute", ...BISECT_FILES.flatMap((f) => ["--git-path", f])]).trimEnd().split("\n");
  const present = new Set(h.existing(paths));
  return {
    refs: refMap(h, repo, ["refs/bisect/"]),
    symbolic: gitRun(h, repo, ["symbolic-ref", "-q", "HEAD"], { allowExit: [0, 1] }).stdout.toString("utf8").trim(),
    head: headOid(h, repo),
    index: stageEntries(h, repo),
    files: h.digests(repo),
    bisectFiles: BISECT_FILES.filter((_, i) => present.has(paths[i]!)),
  };
}

// Every ref, HEAD, the index, and the working files (SC-003).
export const repoState = (h: GitHost, repo: string) => ({ ...bisectShape(h, repo), all: refMap(h, repo) });

export async function approved(service: Service, repo: string): Promise<RegistrationResult> {
  const r = await register(service, repo);
  const trust = await service.readTrust(r.repositoryId);
  if (trust.result!.approvalRequired.workbench) expect((await service.approveTrust(r.repositoryId, "switch")).state).toBe("succeeded");
  return r;
}

export interface Reviewed {
  action: string;
  plan: Record<string, unknown>;
  workbenchToken: string;
}
export interface BisectRun {
  action: string;
  head: { state: string; target?: string; oid?: string };
  refs: { ref: string }[];
  bisect: BisectState;
  outputTail?: string;
}

export const review = (service: Service, r: RegistrationResult, payload: object) => service.request<Reviewed>("reviewWorkbench", payload, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });
export const sendRun = (service: Service, r: RegistrationResult, token: string) => service.send("runWorkbench", { workbenchToken: token, start: true }, { repositoryId: r.repositoryId });

export async function reviewed(service: Service, r: RegistrationResult, payload: object): Promise<Reviewed> {
  const response = await review(service, r, payload);
  expect({ ...outcome(response), result: response.state === "succeeded" ? "result" : response.result }).toEqual({ state: "succeeded", code: undefined, result: "result" });
  return response.result!;
}

export async function run(service: Service, r: RegistrationResult, payload: object): Promise<ServiceResponse<BisectRun>> {
  return service.response<BisectRun>(sendRun(service, r, (await reviewed(service, r, payload)).workbenchToken));
}

export const readBisect = (service: Service, r: RegistrationResult) => service.request<BisectState>("readBisect", {}, { repositoryId: r.repositoryId, repositoryGeneration: r.generation });

export async function state(service: Service, r: RegistrationResult): Promise<BisectState> {
  const response = await readBisect(service, r);
  expect(outcome(response)).toEqual({ state: "succeeded", code: undefined });
  return response.result!;
}

// The bisect steps of the service, in order.
export const bisectSteps = (service: Service, from = 0) => service.runner.calls.slice(from).filter((c) => c.arguments.includes("bisect") && c.environmentPolicy === "integrate").map((c) => [...c.arguments]);

// SC-001: the app marks each tested commit by the fixture rule. The oracle runs Git's own `git bisect` with the same marks on `copy`.
// Each step compares HEAD and the bisect refs. The end compares the full shape and returns the last app state.
export async function bisectTo(h: GitHost, service: Service, r: RegistrationResult, f: Fixture, copy: string, marks: { bad: string; good: string }): Promise<BisectState> {
  const START = { action: "bisect-start", commit: marks.bad, mark: "bad" };
  const started = await run(service, r, START);
  expect(outcome(started)).toEqual({ state: "succeeded", code: undefined });
  expect(started.result!.bisect.state).toBe("waiting-good");
  gitRun(h, copy, ["bisect", "start"]);
  gitRun(h, copy, ["bisect", "bad", marks.bad]);
  expect(bisectShape(h, f.repo)).toEqual(bisectShape(h, copy));
  let s = (await run(service, r, { action: "bisect-mark", commit: marks.good, mark: "good" })).result!.bisect;
  gitRun(h, copy, ["bisect", "good", marks.good], { allowExit: [0, 1, 2, 3, 4] });
  expect(bisectShape(h, f.repo)).toEqual(bisectShape(h, copy));
  for (let i = 0; i < 64 && s.state === "testing"; i++) {
    const head = s.head!;
    const mark = f.isBad(h, head) ? "bad" : "good";
    const response = await run(service, r, { action: "bisect-mark", commit: head, mark });
    expect({ i, ...outcome(response) }).toEqual({ i, state: "succeeded", code: undefined });
    gitRun(h, copy, ["bisect", mark, head], { allowExit: [0, 1, 2, 3, 4] });
    expect({ i, shape: bisectShape(h, f.repo) }).toEqual({ i, shape: bisectShape(h, copy) });
    s = response.result!.bisect;
  }
  return s;
}
