// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T015: `resolveRevision` through the in-process service (contract Δ3, plan.md D2, D13; spec FR-011, FR-012, SC-001, SC-009, SC-012).
// The oracle is Git's own two `rev-parse --verify -q --end-of-options` steps of plan.md D2 in the same repository.

import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { HISTORY_REVISION_TEXT_BYTES } from "../../src/contracts/limits";
import { peelCommitArgs, resolveRevisionArgs } from "../../src/git-service/commands";
import type { GitCall } from "../../src/git-service/git-runner";
import { createHistoryViews } from "../../src/git-service/history-view";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { ambiguousRepo, gotoRepo, RESOLVE } from "./history-nav-facts";
import { repoBytes, resolveNav, withService } from "./history-nav-harness";
import { gitPath } from "./history-view-harness";
import { nativeHost, type GitHost } from "./remote-fixtures";

printOrigin("../../src/git-service/history-view.ts", import.meta.dir);
printOrigin("../../src/git-service/commands.ts", import.meta.dir);

useFixtureRoot();
const TIMEOUT_MS = 300_000;
let host: GitHost | undefined;
const h = () => (host ??= nativeHost(gitPath(), "history-goto"));

// Git's answer: step 1 resolves the text, step 2 peels the exact step 1 ID. The OID for exit 0 in both steps, else null.
function oracle(repo: string, text: string): string | null {
  const first = h().run(repo, [...RESOLVE, text]);
  if (first.exitCode !== 0) return null;
  const res = h().run(repo, [...RESOLVE, `${first.stdout.toString("utf8").trim()}^{commit}`]);
  return res.exitCode === 0 ? res.stdout.toString("utf8").trim() : null;
}

describe("contract Δ3 resolveRevision argv (plan.md D2)", () => {
  test("the argv holds --end-of-options before the text, and no --literal-pathspecs", () => {
    expect(resolveRevisionArgs("-x")).toEqual(["--no-lazy-fetch", "--no-optional-locks", "rev-parse", "--verify", "-q", "--end-of-options", "-x"]);
    expect(peelCommitArgs("ab12")).toEqual(["--no-lazy-fetch", "--no-optional-locks", "rev-parse", "--verify", "-q", "--end-of-options", "ab12^{commit}"]);
  });

  // The WSL route runs the same argv array through the 006 route; no WSL-only form exists (plan.md D2).
  test("the text reaches Git unchanged, without trimming (FR-012)", () => {
    expect(resolveRevisionArgs(" main ").at(-1)).toBe(" main ");
  });

  // The recording runner stands in for the shell, so no distro starts. A second run with a native workspace gives the reference.
  test("a WSL workspace runs the same two argv arrays as a native workspace", async () => {
    const oid = "a".repeat(40);
    const sent = async (wsl: object | undefined) => {
      const calls: { args: readonly string[]; policy: string }[] = [];
      const runner = {
        run: async (call: GitCall) => {
          calls.push({ args: call.arguments, policy: call.environmentPolicy });
          call.stdout.push(Buffer.from(`${oid}\n`));
          return { exitCode: 0, activeDescendants: 0 };
        },
      };
      const trust = { listTrust: async () => ({ ok: true, listing: {} }), gate: () => null, shared: { reuse: async () => null } };
      const views = createHistoryViews({ runner, trust, listingTuple: async () => null } as never);
      const workspace = { gitInstallationId: "i", repositoryId: "r", objectFormat: "sha1", ...(wsl === undefined ? {} : { wsl }) };
      const answer = await views.resolveRevision({ operationId: "o", signal: new AbortController().signal, installation: {}, workspace, generation: 1 } as never, " -x ");
      expect(answer).toEqual({ result: "succeeded", value: { oid } });
      return calls;
    };
    const native = await sent(undefined);
    expect(native.map((c) => c.args)).toEqual([resolveRevisionArgs(" -x "), peelCommitArgs(oid)]);
    expect(await sent({ distro: "Ubuntu-26.04", path: "/usr/bin/git" })).toEqual(native);
  });
});

describe("resolveRevision equals the rev-parse oracle (SC-001)", () => {
  test(
    "each plan.md D13 Go to case",
    async () => {
      const g = gotoRepo(h());
      const repo = resolve(g.dir);
      const before = repoBytes(repo);
      await withService("goto-cases", async (service) => {
        const { repositoryId } = await service.register(repo);
        let steps = 0;
        for (const [name, text, label] of g.cases) {
          const want = oracle(repo, text);
          const got = await resolveNav(service, repositoryId, text);
          const shape = want === null ? { state: "failed", code: "REVISION_NOT_RESOLVED", oid: undefined } : { state: "succeeded", code: undefined, oid: want };
          expect({ name, state: got.state, code: got.code, oid: got.result?.oid }).toEqual({ name, ...shape });
          // Plan.md D13: `:/<subject>` resolves, an annotated tag peels to its commit, and `HEAD:<file>` refuses.
          expect({ name, label: got.state === "succeeded" ? g.label(got.result!.oid!) : null }).toEqual({ name, label });
          steps += h().run(repo, [...RESOLVE, text]).exitCode === 0 ? 2 : 1;
        }
        // Step 1 carries the text unchanged. Step 2 runs only after step 1 exits 0, and peels its exact ID.
        const calls = service.runner.calls.filter((c) => c.arguments.includes("rev-parse") && c.arguments.includes("--verify"));
        expect(calls.length).toBe(steps);
        for (const c of calls) expect(c.arguments.indexOf("--end-of-options")).toBe(c.arguments.length - 2);
      });
      expect(repoBytes(repo)).toEqual(before);
    },
    TIMEOUT_MS,
  );

  // gitrevisions(7): `^<rev>` excludes commits. git-rev-parse(1) prints such a name as `^<oid>` with exit 0, so it names no commit to go to (T055).
  test(
    "an exclusion ^<rev> gives REVISION_NOT_RESOLVED after one Git step",
    async () => {
      const repo = resolve(gotoRepo(h()).dir);
      for (const text of ["^HEAD", "^HEAD^{tree}"]) {
        const first = h().run(repo, [...RESOLVE, text]);
        expect({ exit: first.exitCode, out: first.stdout.toString("utf8") }).toEqual({ exit: 0, out: expect.stringMatching(/^\^[0-9a-f]{40}\n$/) });
      }
      await withService("goto-exclusion", async (service) => {
        const { repositoryId } = await service.register(repo);
        for (const text of ["^HEAD", "^HEAD^{tree}", "^nosuch"]) {
          const before = service.runner.calls.filter((c) => c.arguments.includes("--verify")).length;
          const got = await resolveNav(service, repositoryId, text);
          expect({ text, state: got.state, code: got.code }).toEqual({ text, state: "failed", code: "REVISION_NOT_RESOLVED" });
          expect(service.runner.calls.filter((c) => c.arguments.includes("--verify")).length - before).toBe(1);
        }
      });
    },
    TIMEOUT_MS,
  );

  test(
    "an ambiguous short ID gives REVISION_NOT_RESOLVED",
    async () => {
      const a = ambiguousRepo(h());
      expect(a.prefix).not.toBeNull();
      // The ambiguous repository is bare; a worktree clone keeps the objects.
      const repo = resolve(`${h().root}/ambiguous-work`);
      h().run(h().root, ["clone", "-q", a.dir, repo]);
      expect(oracle(repo, a.prefix!)).toBeNull();
      await withService("goto-ambiguous", async (service) => {
        const { repositoryId } = await service.register(repo);
        const got = await resolveNav(service, repositoryId, a.prefix!);
        expect({ state: got.state, code: got.code }).toEqual({ state: "failed", code: "REVISION_NOT_RESOLVED" });
      });
    },
    TIMEOUT_MS,
  );
});

describe("refusals start no Git process (FR-012, SC-009)", () => {
  test(
    "empty, line breaks, NUL, not well-formed, and 1,025 bytes give INVALID_REVISION_TEXT with the reason",
    async () => {
      const g = gotoRepo(h());
      await withService("goto-refusals", async (service) => {
        const { repositoryId } = await service.register(resolve(g.dir));
        const cases: [string, string][] = [
          ["", "length"],
          ["a\nb", "line-break"],
          ["a\rb", "line-break"],
          ["a\0b", "nul"],
          ["\ud800", "length"],
          ["x".repeat(HISTORY_REVISION_TEXT_BYTES + 1), "length"],
          ["є".repeat(HISTORY_REVISION_TEXT_BYTES / 2 + 1), "length"],
        ];
        const before = service.runner.calls.length;
        for (const [text, reason] of cases) {
          const got = await resolveNav(service, repositoryId, text);
          expect({ text: text.slice(0, 8), state: got.state, code: got.code, reason: got.result?.reason }).toEqual({ text: text.slice(0, 8), state: "rejected", code: "INVALID_REVISION_TEXT", reason });
        }
        expect(service.runner.calls.length).toBe(before);
        // The bound is in bytes: 1,024 bytes pass the checks and reach Git.
        const edge = await resolveNav(service, repositoryId, "x".repeat(HISTORY_REVISION_TEXT_BYTES));
        expect({ state: edge.state, code: edge.code }).toEqual({ state: "failed", code: "REVISION_NOT_RESOLVED" });
      });
    },
    TIMEOUT_MS,
  );
});
