// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025: the fixtures and requests of the submodule Add, Remove, Sync, and Initialize tests (plan.md D3 to D6).
// The super clone records `libs/core` with the relative URL `../solo.git`. Git resolves it against `super.git`, so no network is used.

import { expect } from "bun:test";
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { FIXTURE_ROOT, fixtureDir, fixtureEnv, serviceEnv } from "./fixture-root";
import { reused } from "./fixture-template";
import { fixtureGitPath } from "./git-binary";
import { gitPath } from "./hunk-harness";
import { withService } from "./hunk-harness";
import type { RegistrationResult, Service, ServiceResponse } from "./service-harness";
import { outcome, review, reviewed, run, type Reviewed } from "./stash-harness";
import { miniGit, miniWorld, refreshIndex, type MiniWorld, type MiniSub } from "./submodule-harness";

export { outcome, review, reviewed, run, type Reviewed };

export const CORE = "libs/core";
export const SUCCEEDED = { state: "succeeded", code: undefined };
export const WITH_EFFECTS = { state: "failed-with-effects", code: "FAILED_WITH_EFFECTS" };

// `checkout`: Git's own `submodule update --init` checks out each row.
export function world(name: string, o: { checkout?: boolean; subs?: readonly MiniSub[]; extraGlobal?: (root: string) => string } = {}): MiniWorld {
  const subs = o.subs ?? [{ name: CORE, path: CORE, url: "../solo.git" }];
  if (o.checkout === false) return miniWorld(name, subs, o.extraGlobal);
  const build = (root: string) => {
    const w = miniWorld(relative(FIXTURE_ROOT, root), subs, o.extraGlobal);
    miniGit(w, w.sup.dir, ["submodule", "update", "--init", "-q"]);
    return w;
  };
  const root = fixtureDir(name);
  if (o.extraGlobal !== undefined) return build(root);
  return reused(`world ${JSON.stringify(subs)}`, root, build, (w) => [w.sup.dir, ...subs.map((s) => subDir(w, s.path))].forEach(refreshIndex));
}

// One Git process with the owned environment. It returns the exit code also for a nonzero exit.
export function probeGit(w: MiniWorld, cwd: string, args: string[], env: Record<string, string> = {}, input?: string): { code: number | null; out: string; err: string } {
  const p = Bun.spawnSync([fixtureGitPath(gitPath()), ...args], { cwd, env: fixtureEnv({ ...w.env, ...env }), stdin: input === undefined ? "ignore" : Buffer.from(input), stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
}

export const g = (w: MiniWorld, cwd: string, args: string[], allowExit = [0]) => miniGit(w, cwd, args, allowExit);
export const subDir = (w: MiniWorld, path = CORE) => join(w.sup.dir, ...path.split("/"));
export const put = (dir: string, name: string, text: string) => writeFileSync(join(dir, name), text);

export type Seams = Parameters<typeof withService>[0];

// Registers the super clone and approves the parent trust (spec FR-007).
export async function withWorld(w: MiniWorld, name: string, body: (service: Service, r: RegistrationResult) => Promise<void>, seams: Partial<Seams> = {}, approve = true): Promise<void> {
  await withService({ name, environment: serviceEnv({ ...w.env, GIT_CONFIG_NOSYSTEM: "1" }), ...seams }, async (service) => {
    const r = await service.register(w.sup.dir);
    if (approve) {
      const trust = await service.readTrust(r.repositoryId);
      if (trust.result!.approvalRequired.workbench) expect((await service.approveTrust(r.repositoryId, "submodules")).state).toBe("succeeded");
    }
    await body(service, r);
  });
}

// The review refusal of contract Δ3.
export const refused = (reason: string, extra: Record<string, unknown> = {}) => ({ state: "failed", code: "UNSUPPORTED_SUBMODULE", result: { reason, ...extra } });
export const refusalOf = (response: ServiceResponse<unknown>) => ({ ...outcome(response), result: response.result });

// The SHA-256 of every file below `dir`, `.git` included, by relative path.
export function bytesBelow(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (at: string, prefix: string) => {
    for (const name of readdirSync(at).sort()) {
      const path = join(at, name);
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) out[prefix + name] = `link:${readlinkSync(path)}`;
      else if (stat.isDirectory()) walk(path, `${prefix}${name}/`);
      else out[prefix + name] = createHash("sha256").update(readFileSync(path)).digest("hex");
    }
  };
  walk(dir, "");
  return out;
}

// The Git processes that are no reads: each step of a run.
export const stepsOf = (service: Service, from = 0) =>
  service.runner.calls
    .slice(from)
    .filter((c) => c.environmentPolicy === "integrate" || c.environmentPolicy === "network")
    .map((c) => [...c.arguments]);

// Spec FR-005: no step holds a force option or a `-c protocol.` value.
export function expectSafeSteps(steps: readonly (readonly string[])[]): void {
  for (const args of steps) {
    const end = args.indexOf("--");
    const options = end < 0 ? args : args.slice(0, end);
    expect(options.filter((a) => a === "-f" || a === "--force" || a.startsWith("--force") || a.startsWith("protocol."))).toEqual([]);
    expect(options.includes("-c")).toBe(false);
  }
}

// `config --local -z --list` of a repository as key to values.
export function localConfig(w: MiniWorld, dir: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const entry of g(w, dir, ["config", "--local", "-z", "--list"]).split("\0").slice(0, -1)) {
    const at = entry.indexOf("\n");
    const key = at < 0 ? entry : entry.slice(0, at);
    (out[key] ??= []).push(at < 0 ? "" : entry.slice(at + 1));
  }
  return out;
}

// The porcelain v2 records of the parent, without the header lines.
export const statusOf = (w: MiniWorld, dir = w.sup.dir) =>
  g(w, dir, ["status", "--porcelain=v2", "-z", "--untracked-files=all"])
    .split("\0")
    .slice(0, -1)
    .filter((r) => !r.startsWith("#"));
