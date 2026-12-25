// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The shared parts of the `submodule-update*.test.ts` files (T223).

import { expect } from "bun:test";
import { relative, resolve } from "node:path";
import type { Built } from "./fixtures";
import type { SubmoduleUpdateResult } from "./git-oracle";
import { TIMEOUT_MS } from "./hunk-harness";
import { caseTest, type Capability, type Service, type ServiceResponse } from "./service-harness";
import {
  commandOf,
  fixtureGit,
  gitLocation,
  oracleExcept,
  reviewSubmodules,
  stateOf,
  superOf,
  underTestSubmodule,
  updateSteps,
  updateSubmodules,
  withFixture,
  type MiniWorld,
  type SubmoduleReview,
} from "./submodule-harness";

export const TASK = "T223";
export const SHELL: Capability[] = ["shell-double"];
export const updateCase = (name: string, needs: readonly Capability[], fn: () => Promise<void>) => caseTest(TASK, name, needs, fn, TIMEOUT_MS);

export const update = () => underTestSubmodule("submodule-update");

// Registers the superproject and reviews it. The review must pass without a refusal.
export async function reviewedOk(service: Service, dir: string): Promise<{ repositoryId: string; r: SubmoduleReview }> {
  const { repositoryId } = await service.register(dir);
  const r = await reviewSubmodules(service, repositoryId);
  expect({ state: r.response.state, refusals: r.refusals.map((x) => [x.path, x.reason]), token: typeof r.token }).toEqual({ state: "succeeded", refusals: [], token: "string" });
  return { repositoryId, r };
}

// Imports the module under test, then registers, reviews, and runs the update.
export async function updated(service: Service, dir: string): Promise<{ repositoryId: string; r: SubmoduleReview; response: ServiceResponse; from: number }> {
  await update();
  const { repositoryId, r } = await reviewedOk(service, dir);
  const from = service.runner.calls.length;
  return { repositoryId, r, response: await updateSubmodules(service, repositoryId, r), from };
}

// The location of a call relative to `base`, with `/`. Null: the registered worktree.
export const at = (base: string, args: readonly string[]) => {
  const location = gitLocation(args);
  return location === null ? null : relative(base, resolve(base, location)).replaceAll("\\", "/");
};
export const isAt = (base: string, path: string) => (c: { arguments: readonly string[] }) => at(base, c.arguments) === path;
export const cmd = (c: { arguments: readonly string[] }) => commandOf(c.arguments).join(" ");
export const confirmRuns = (service: Service) => service.runner.frames.filter((f) => f.type === "confirmRun") as ({ programCount: number; uncheckedCount: number; submodulePaths: string[]; callsBefore: number } & Record<string, unknown>)[];
export const stderrOf = (c: { stderr?: Uint8Array[] }) => Buffer.concat(c.stderr ?? []).toString("utf8");

// Contract §12 "Update protocol" step 5 and "Environment and console": invariants of every update step.
export function checkSteps(service: Service, from: number): void {
  const steps = updateSteps(service, from);
  expect(steps.filter((c) => c.arguments.includes("--recursive")).map((c) => c.arguments)).toEqual([]);
  expect(steps.filter((c) => commandOf(c.arguments)[0] === "fetch" && !c.arguments.includes("--no-recurse-submodules")).map((c) => c.arguments)).toEqual([]);
  expect(steps.filter((c) => c.arguments[0] !== "--no-lazy-fetch" || c.environmentPolicy !== "network").map((c) => [c.environmentPolicy, ...c.arguments])).toEqual([]);
}

export const CLONE = (path: string) => ["submodule", "update", "--init", "--progress", "--", `:(literal)${path}`];
export const CHECKOUT = (path: string) => ["submodule", "update", "--init", "--no-fetch", "--progress", "--", `:(literal)${path}`];
export const FETCH = ["fetch", "--progress", "--no-recurse-submodules"];
export const subsOf = (b: Built) => b.facts.notes.submodules as Record<string, { name: string; url: string; recorded: string; head: string | null }>;
export const headOf = (b: Built, dir: string) => fixtureGit(b, dir, ["rev-parse", "--verify", "-q", "HEAD"], [0, 1]).trim() || null;
export const keptOf = (b: Built, path: string) => resolve(b.root, (b.facts.notes.kept as Record<string, string>)[path]!);
// Contract §12 "Scope": the state after the run equals Git's own update in the copy, with the `except` values, and that update exited `exit`.
export const expectOracle = (b: Built, oracle: SubmoduleUpdateResult, exit: number, except?: Parameters<typeof oracleExcept>[1]) => expect({ oracle: oracle.exitCode, state: stateOf(b) }).toEqual({ oracle: exit, state: oracleExcept(oracle, except) });
// The F29 monitor canaries run on an index read in `mid` or `leaf`. The `-c` value reaches the nested commands of `stateOf`.
export const DISARM = ["-c", "core.fsmonitor=false"];
export const f29State = (b: Built) => stateOf(b, superOf(b), DISARM);

// One service with the owned global file of a mini world.
export function withMini(w: MiniWorld, name: string, body: (service: Service) => Promise<void>, options: Parameters<typeof withFixture>[3] = {}): Promise<void> {
  const b: Built = { id: "mini", variant: name, root: w.root, facts: { repos: {}, canaries: {}, disarm: [], notes: { globalConfig: relative(w.root, w.env.GIT_CONFIG_GLOBAL) } } };
  return withFixture(b, name, body, options);
}
