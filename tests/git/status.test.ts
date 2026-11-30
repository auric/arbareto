// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import * as LIMITS from "../../src/contracts/limits";
import { probeGit, type GitInstallation } from "../../src/git-service/git-installation";
import { createRegistrations, type Workspace } from "../../src/git-service/registration";
import { readWorkingVersion } from "../../src/git-service/snapshot";
import { createWorkspaceReader, hasPromisor, policyOf } from "../../src/git-service/status";
import { createTrust, type ConfigEntry } from "../../src/git-service/trust";
import { printOrigin } from "../origin";
import { FIXTURE_ROOT, ownedGit, serviceEnv, useFixtureRoot } from "./fixture-root";
import { cachedF16Status } from "../windows/fixture-cache";
import { buildF01, buildF02, buildF03, buildF05, buildF06, buildF10, buildF17, F16_STATUS_RECORDS, put, type Built } from "./fixtures";
import { GIT } from "./git-binary";
import type { CallMatch } from "./bun-runner";
import { indexEntries, rawIndexDigest } from "./git-oracle";
import { markerPathArgs, statusArgs } from "../../src/git-service/commands";
import { caseTest, once, openService, siblingDeadline, withFsCalls, type ChangeEntry, type Service, type ServiceResponse, type WorkspaceResult } from "./service-harness";

printOrigin("../../src/contracts/limits.ts", import.meta.dir);
printOrigin("../../src/git-service/status.ts", import.meta.dir);
printOrigin("../../src/git-service/registration.ts", import.meta.dir);
printOrigin("../../src/git-service/trust.ts", import.meta.dir);

const TASK = "T069";
const PAGING = "T284";
const TIMEOUT_MS = 120_000;
// A `siblingDeadline` case that never releases its target ends here, not at the read timeout.
const SIBLING_TIMEOUT_MS = 120_000;
const F16_TIMEOUT_MS = 600_000;
const HELD_WAIT_MS = 30_000;

useFixtureRoot();

const gitPath = (): string => {
  if (GIT === null) throw new Error("Git executable absent");
  return GIT;
};

// Contract §9: a `limited` result carries `OUTPUT_LIMIT` with the reached §5 bound as its reason. The reason is the export name in `limits.ts`.
const limitName = <K extends keyof typeof LIMITS>(name: K): K => name;

async function withService(name: string, body: (service: Service) => Promise<void>): Promise<void> {
  const service = await openService({ git: gitPath(), name });
  try {
    await body(service);
  } finally {
    await service.dispose();
  }
}

async function read(service: Service, repo: string): Promise<ServiceResponse<WorkspaceResult>> {
  const { repositoryId } = await service.register(repo);
  return service.readWorkspace(repositoryId);
}

async function readSucceeded(service: Service, repo: string): Promise<WorkspaceResult> {
  const response = await read(service, repo);
  expect({ state: response.state, code: response.code }).toEqual({ state: "succeeded", code: undefined });
  return response.result!;
}

// F05 holds a local `filter.custom.clean`, which blocks reads until approval (contract §7).
async function approve(service: Service, repositoryId: string): Promise<void> {
  const trust = await service.readTrust(repositoryId);
  expect(trust.state).toBe("succeeded");
  expect((await service.approveTrust(repositoryId)).state).toBe("succeeded");
}

const b64 = (bytes: Uint8Array | string) => Buffer.from(bytes).toString("base64");
const outcome = (response: ServiceResponse) => ({ state: response.state, code: response.code });

// Contract §5 "Status page": the encoded result of one page.
const pageBytes = (result: unknown) => Buffer.byteLength(JSON.stringify(result));
// Contract §3 `readWorkspace`: `full` or `retained`.
const readKind = (result: WorkspaceResult) => (result as WorkspaceResult & { readKind?: string }).readKind;

// Contract §3: `readWorkspace` returns the first page, and `readEntries` serves each later page from the retained snapshot.
// Each page must hold an entry, so the loop ends after at most `entryCount` pages.
async function allEntries(service: Service, repositoryId: string, first: WorkspaceResult, pageStates: readonly string[]): Promise<ChangeEntry[]> {
  expect(pageBytes(first)).toBeLessThanOrEqual(LIMITS.STATUS_PAGE_BYTES);
  const entries = [...first.entries];
  for (let cursor = first.cursor; cursor !== null; ) {
    const page = await service.readEntries(repositoryId, first.generation, first.snapshotId, cursor);
    expect(pageStates).toContain(page.state);
    expect(page.result!.entries.length).toBeGreaterThan(0);
    expect(pageBytes(page.result)).toBeLessThanOrEqual(LIMITS.STATUS_PAGE_BYTES);
    entries.push(...page.result!.entries);
    expect(entries.length).toBeLessThanOrEqual(first.entryCount);
    cursor = page.result!.cursor;
  }
  expect(entries.length).toBe(first.entryCount);
  expect(new Set(entries.map((e) => e.entryId)).size).toBe(entries.length);
  return entries;
}

const statusCall: CallMatch = (call) => call.arguments.includes("status");
// The held ref listing of `openHistory` (feature 002 contract Δ3 capture step 2).
const refListingCall: CallMatch = (call) => call.arguments.includes("for-each-ref");

// Waits until the double records a call of `operationId` that `match` accepts.
async function heldCall(service: Service, operationId: string, match: CallMatch): Promise<void> {
  const until = performance.now() + HELD_WAIT_MS;
  while (!service.runner.calls.some((c) => c.operationId === operationId && match(c))) {
    if (performance.now() > until) throw new Error(`no held call of ${operationId} within ${HELD_WAIT_MS} ms`);
    await Bun.sleep(10);
  }
}

type Category = ChangeEntry["category"];

// The categories of each path, keyed by the base64 of the literal path bytes.
function byPath(entries: { pathBytes: string; category: Category }[]): Record<string, Category[]> {
  const out: Record<string, Category[]> = {};
  for (const e of entries) (out[e.pathBytes] ??= []).push(e.category);
  for (const list of Object.values(out)) list.sort();
  return out;
}

// git-status(1) "Porcelain Format Version 2": the space-separated fields before the path of each record type.
const FIELDS_BEFORE_PATH: Record<string, number> = { "1": 8, "2": 9, u: 10 };

// Oracle: Git's own porcelain v2 records of the same status options, parsed by the git-status(1) record rules.
function oracleCategories(git: string, repo: string, pre: string[] = []): Record<string, Category[]> {
  const out = ownedGit(git, FIXTURE_ROOT, repo, [...pre, "--no-optional-locks", "status", "--porcelain=v2", "-z", "--untracked-files=all", "--find-renames", "--ignore-submodules=dirty"]);
  const records: Buffer[] = [];
  for (let at = 0; at < out.length; ) {
    const nul = out.indexOf(0, at);
    records.push(out.subarray(at, nul));
    at = nul + 1;
  }
  const entries: { pathBytes: string; category: Category }[] = [];
  for (let i = 0; i < records.length; i++) {
    const record = records[i]!;
    const kind = String.fromCharCode(record[0]!);
    if (kind === "#" || kind === "!") continue;
    if (kind === "?") {
      entries.push({ pathBytes: b64(record.subarray(2)), category: "untracked" });
      continue;
    }
    const fields = FIELDS_BEFORE_PATH[kind];
    if (fields === undefined) throw new Error(`oracle: unknown status record ${JSON.stringify(record.toString("utf8"))}`);
    let start = 0;
    for (let f = 0; f < fields; f++) start = record.indexOf(0x20, start) + 1;
    const pathBytes = b64(record.subarray(start));
    if (kind === "2") i++;
    if (kind === "u") {
      entries.push({ pathBytes, category: "conflicted" });
      continue;
    }
    const [x, y] = record.subarray(2, 4).toString("latin1");
    if (x !== ".") entries.push({ pathBytes, category: "staged" });
    if (y !== ".") entries.push({ pathBytes, category: "unstaged" });
  }
  return byPath(entries);
}

const f = (built: Built, repo = "repo") => join(built.root, repo);

describe("categories (data-model §5)", () => {
  caseTest(
    TASK,
    "F02: one path appears in Staged and in Unstaged",
    ["shell-double"],
    () =>
      withService("t069-f02", async (service) => {
        const git = gitPath();
        const built = buildF02(git, "t069-f02");
        const result = await readSucceeded(service, f(built));
        const categories = byPath(result.entries);
        expect(categories[b64("multi.txt")]).toEqual(["staged", "unstaged"]);
        expect(categories).toEqual(oracleCategories(git, f(built)));
        const multi = result.entries.filter((e) => e.path === "multi.txt");
        expect(new Set(multi.map((e) => e.entryId)).size).toBe(2);
        expect(result.completeness.state).toBe("complete");
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "F06: a staged deletion and an untracked replacement are separate entries",
    ["shell-double"],
    () =>
      withService("t069-f06", async (service) => {
        const git = gitPath();
        const built = buildF06(git, "t069-f06");
        const result = await readSucceeded(service, f(built));
        const replaced = result.entries.filter((e) => e.pathBytes === b64("replaced.txt"));
        expect(replaced.map((e) => e.category).sort()).toEqual(["staged", "untracked"]);
        expect(replaced[0]!.entryId).not.toBe(replaced[1]!.entryId);
        expect(byPath(result.entries)).toEqual(oracleCategories(git, f(built)));
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "F01: an empty repository gives a complete clean result",
    ["shell-double"],
    () =>
      withService("t069-f01", async (service) => {
        const built = buildF01(gitPath(), "t069-f01", "empty");
        const result = await readSucceeded(service, f(built));
        expect({ completeness: result.completeness.state, entries: result.entries, head: result.head }).toEqual({
          completeness: "complete",
          entries: [],
          head: { state: "unborn", target: "refs/heads/main" },
        });
        // T339 (a): data-model §2 `location`. The renderer reads it instead of the identity path.
        expect(result.location).toEqual({ kind: "native" });
      }),
    TIMEOUT_MS,
  );
});

describe("F03 path identity (data-model §5)", () => {
  // The F03 builder names: Unicode with a space, a bracket name, and the changed option-like name.
  const LITERAL = ["space dir/雪 café.txt", "[abc].txt", "-rf"];

  caseTest(
    TASK,
    "F03: Unicode, spaced, bracket, and option-like names keep their literal identity",
    ["shell-double"],
    () =>
      withService("t069-f03-names", async (service) => {
        const git = gitPath();
        const built = buildF03(git, "t069-f03-names");
        const result = await readSucceeded(service, f(built));
        const oracle = oracleCategories(git, f(built));
        const categories = byPath(result.entries);
        for (const name of LITERAL) {
          const entries = result.entries.filter((e) => e.pathBytes === b64(name));
          expect({ name, count: entries.length > 0 }).toEqual({ name, count: true });
          expect({ name, paths: entries.map((e) => e.path), categories: categories[b64(name)] }).toEqual({
            name,
            paths: entries.map(() => name),
            categories: oracle[b64(name)],
          });
        }
        // `[abc].txt` stays literal, so its glob match `a.txt` gets no entry. The unchanged `--output=x` gets none either.
        expect({ glob: categories[b64("a.txt")], option: categories[b64("--output=x")] }).toEqual({ glob: oracle[b64("a.txt")], option: oracle[b64("--output=x")] });
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "F03: an index path with invalid UTF-8 bytes displays \\xNN escapes and keeps its raw bytes",
    ["shell-double"],
    () =>
      withService("t069-f03-invalid", async (service) => {
        const git = gitPath();
        const built = buildF03(git, "t069-f03-invalid");
        const raw = Buffer.from(built.facts.notes.invalidUtf8IndexPath as string, "hex");
        expect(raw.includes(0xff)).toBe(true);
        const result = await readSucceeded(service, f(built));
        const entries = result.entries.filter((e) => e.pathBytes === b64(raw));
        expect(entries.map((e) => e.category).sort()).toEqual(oracleCategories(git, f(built))[b64(raw)]!);
        // Data-model §5 fixes the `\xNN` form, not the letter case of the hex digits.
        for (const e of entries) expect(e.path).toMatch(/^bad-\\x(ff|FF)\.txt$/);
      }),
    TIMEOUT_MS,
  );
});

describe("F10 conflicts and index flags", () => {
  // Data-model §2 lists the `operationState` values. It fixes no precedence between "conflicted" and the operation value.
  const OPERATIONS = [
    ["merge", "merging"],
    ["rebase", "rebasing"],
    ["cherry-pick", "cherry-picking"],
    ["revert", "reverting"],
  ] as const;

  for (const [variant, operation] of OPERATIONS) {
    caseTest(
      TASK,
      `F10 ${variant}: conflicted entries go to Conflicted, and operationState names the unfinished operation`,
      ["shell-double"],
      () =>
        withService(`t069-f10-${variant}`, async (service) => {
          const git = gitPath();
          const built = buildF10(git, `t069-f10-${variant}`, variant);
          const result = await readSucceeded(service, f(built));
          const categories = byPath(result.entries);
          for (const path of built.facts.repos.repo!.conflicted) expect({ path, categories: categories[b64(path)] }).toEqual({ path, categories: ["conflicted"] });
          expect(categories).toEqual(oracleCategories(git, f(built)));
          expect(["conflicted", operation]).toContain(result.operationState);
        }),
      TIMEOUT_MS,
    );
  }

  // Git `wt-status.c` `wt_status_get_state` reads these Git-directory paths. Data-model §2 has no value for `git am`.
  const MARKERS = ["MERGE_HEAD", "rebase-apply", "rebase-apply/applying", "rebase-merge", "CHERRY_PICK_HEAD", "REVERT_HEAD", "sequencer"] as const;
  const STATES = [
    { label: "F02 clean copy", name: "t322-normal", build: (git: string, name: string) => buildF02(git, name), present: [], expected: "normal" },
    { label: "F10 sequencer", name: "t322-sequencer", build: (git: string, name: string) => buildF10(git, name, "sequencer"), present: ["sequencer"], expected: "sequencer-active" },
    { label: "F10 am", name: "t322-am", build: (git: string, name: string) => buildF10(git, name, "am"), present: ["rebase-apply", "rebase-apply/applying"], expected: "unknown" },
  ] as const;

  for (const { label, name, build, present, expected } of STATES) {
    caseTest(
      "T322",
      `${label}: the Git-directory markers ${present.length === 0 ? "are absent" : present.join(" and ")} and no unmerged entry give operationState ${expected}`,
      ["shell-double"],
      () =>
        withService(name, async (service) => {
          const git = gitPath();
          const repo = f(build(git, name));
          const paths = ownedGit(git, FIXTURE_ROOT, repo, ["rev-parse", ...MARKERS.flatMap((m) => ["--git-path", m])]).toString("utf8").trimEnd().split("\n");
          expect(paths.length).toBe(MARKERS.length);
          const exists = MARKERS.filter((_, i) => existsSync(resolve(repo, paths[i]!)));
          expect(exists).toEqual([...present]);
          if (exists.includes("sequencer")) expect(statSync(resolve(repo, paths[MARKERS.indexOf("sequencer")]!)).isDirectory()).toBe(true);
          expect(indexEntries(git, repo).filter((e) => e.stage !== 0)).toEqual([]);
          expect((await readSucceeded(service, repo)).operationState).toBe(expected);
        }),
      TIMEOUT_MS,
    );
  }

  caseTest(
    TASK,
    "F10 flags: intent-to-add, assume-unchanged, and skip-worktree entries show their Git status and flags",
    ["shell-double"],
    () =>
      withService("t069-f10-flags", async (service) => {
        const git = gitPath();
        const built = buildF10(git, "t069-f10-flags", "flags");
        const repo = f(built);
        // Git status hides an assume-unchanged or skip-worktree change. The service must follow Git, not the file system.
        writeFileSync(join(repo, "keep.txt"), "keep changed\n");
        rmSync(join(repo, "conflict.txt"), { force: true });
        const result = await readSucceeded(service, repo);
        expect(byPath(result.entries)).toEqual(oracleCategories(git, repo));
        const oracle = new Map(indexEntries(git, repo).filter((e) => e.stage === 0).map((e) => [b64(e.path), e]));
        for (const e of result.entries) {
          const index = oracle.get(e.pathBytes);
          if (index === undefined) continue;
          expect({ path: e.path, flags: e.flags }).toEqual({
            path: e.path,
            flags: { intentToAdd: index.intentToAdd, assumeUnchanged: index.assumeUnchanged, skipWorktree: index.skipWorktree },
          });
        }
        expect(result.entries.find((e) => e.path === "ita.txt")?.flags.intentToAdd).toBe(true);
      }),
    TIMEOUT_MS,
  );

  // 013 T082: Git v2.55.0 hides an intent-to-add entry from the HEAD-to-index diff and adds it in the index-to-worktree diff.
  caseTest(
    "T082",
    "F10 intent-to-add forms DA and DD carry the flag of the index bytes, and .R keeps its rename remedy",
    ["shell-double"],
    () =>
      withService("t082-ita-forms", async (service) => {
        const git = gitPath();
        const repo = f(buildF10(git, "t082-ita-forms", "flags"));
        const same = "rename source line\nsecond line\nthird line\n";
        put(repo, "da.txt", "da\n");
        put(repo, "dd.txt", "dd\n");
        put(repo, "src.txt", same);
        ownedGit(git, FIXTURE_ROOT, repo, ["add", "--", "da.txt", "dd.txt", "src.txt"]);
        ownedGit(git, FIXTURE_ROOT, repo, ["commit", "-q", "--no-verify", "-m", "forms"]);
        ownedGit(git, FIXTURE_ROOT, repo, ["rm", "-q", "--cached", "--", "da.txt", "dd.txt"]);
        ownedGit(git, FIXTURE_ROOT, repo, ["add", "-N", "--", "da.txt", "dd.txt"]);
        rmSync(join(repo, "dd.txt"));
        renameSync(join(repo, "src.txt"), join(repo, "dst.txt"));
        ownedGit(git, FIXTURE_ROOT, repo, ["add", "-N", "--", "dst.txt"]);
        const result = await readSucceeded(service, repo);
        const xy = (path: string) => [...new Set(result.entries.filter((e) => e.path === path).map((e) => e.xy))];
        expect({ da: xy("da.txt"), dd: xy("dd.txt"), dst: xy("dst.txt") }).toEqual({ da: ["DA"], dd: ["DD"], dst: [".R"] });
        const oracle = new Map(indexEntries(git, repo).filter((e) => e.stage === 0).map((e) => [b64(e.path), e.intentToAdd]));
        expect(["da.txt", "dd.txt", "dst.txt"].map((p) => oracle.get(b64(p)))).toEqual([true, true, true]);
        // The worktree rename `.R` keeps the 001 add remedy (comparison.test.ts T093), so the snapshot leaves its flag unset.
        for (const e of result.entries) {
          if (!oracle.has(e.pathBytes)) continue;
          const want = e.path === "dst.txt" ? false : oracle.get(e.pathBytes)!;
          expect({ path: e.path, ita: e.flags.intentToAdd }).toEqual({ path: e.path, ita: want });
        }
      }),
    TIMEOUT_MS,
  );
});

describe("F05 submodules (contract §7)", () => {
  const submoduleCanaries = (built: Built) =>
    Object.entries(built.facts.canaries)
      .filter(([name]) => name.startsWith("super-sub-"))
      .map(([, log]) => join(built.root, log));

  caseTest(
    TASK,
    "F05: a gitlink appears only when its checked-out or staged commit differs from the recorded commit, and no submodule canary runs",
    ["shell-double"],
    () =>
      withService("t069-f05", async (service) => {
        const git = gitPath();
        const built = buildF05(git, "t069-f05");
        const repo = f(built, "super");
        const logs = submoduleCanaries(built);
        expect(logs.length).toBe(4);
        const subs = built.facts.notes.submodules as Record<"sub-same" | "sub-moved", { recorded: string; checkedOut: string }>;
        const { repositoryId } = await service.register(repo);
        await approve(service, repositoryId);
        const first = await service.readWorkspace(repositoryId);
        expect(first.state).toBe("succeeded");
        expect(logs.filter((log) => existsSync(log))).toEqual([]);
        const categories = byPath(first.result!.entries);
        // `sub-moved` has another checked-out commit, so it is unstaged. `sub-same` matches.
        expect({ moved: categories[b64("sub-moved")], same: b64("sub-same") in categories }).toEqual({ moved: ["unstaged"], same: false });

        // With the Git for Windows system configuration, `git-lfs filter-process` runs during read 1. It writes `lfs.repositoryformatversion` into the local configuration and installs hooks.
        // git-config(1): `--get` exits 0 for a found key and 1 for a missing key.
        const lfsWrote = ownedGit(git, FIXTURE_ROOT, repo, ["config", "--local", "--get", "lfs.repositoryformatversion"], { allowExit: [0, 1] }).length > 0;
        console.log(`OBSERVATION ${TASK}: F05 read 1 left lfs.repositoryformatversion in the local configuration: ${lfsWrote}`);

        // A staged gitlink commit that differs from HEAD. `update-index --cacheinfo` starts no Git inside the submodule.
        ownedGit(git, FIXTURE_ROOT, repo, ["update-index", "--cacheinfo", `160000,${subs["sub-moved"].checkedOut},sub-moved`]);
        // Feature 004 spec FR-071: the changed local configuration and hooks of Git LFS need no new approval.
        const second = await service.readWorkspace(repositoryId);
        expect(second.state).toBe("succeeded");
        expect(logs.filter((log) => existsSync(log))).toEqual([]);
        const after = byPath(second.result!.entries);
        expect({ moved: after[b64("sub-moved")], same: b64("sub-same") in after }).toEqual({ moved: ["staged"], same: false });
        for (const call of service.runner.calls.filter((c) => c.arguments.includes("status") || c.arguments.includes("diff-files"))) {
          expect(call.arguments).toContain("--ignore-submodules=dirty");
        }
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "OBSERVATION: whether diff-files -z --ignore-submodules=dirty starts no child when the submodule HEAD matches",
    [],
    () => {
      const git = gitPath();
      const built = buildF05(git, "t069-trace2");
      const repo = f(built, "super");
      const version = ownedGit(git, FIXTURE_ROOT, repo, ["version"]).toString().trim();
      // `facts.disarm` keeps the superproject clean filter canary from starting a child.
      const childStarts = (label: string, args: string[]) => {
        const trace = join(built.root, `trace2-${label}.json`);
        ownedGit(git, FIXTURE_ROOT, repo, [...built.facts.disarm, "--no-optional-locks", "--literal-pathspecs", ...args], { env: { GIT_TRACE2_EVENT: trace } });
        const events = readFileSync(trace, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { event: string; argv?: string[] });
        expect(events.some((e) => e.event === "start")).toBe(true);
        return events.filter((e) => e.event === "child_start").map((e) => (e.argv ?? []).join(" "));
      };
      const matched = childStarts("matched", ["diff-files", "-z", "--ignore-submodules=dirty", "--", "sub-same"]);
      const whole = childStarts("whole", ["diff-files", "-z", "--ignore-submodules=dirty"]);
      // Control: without the option, Git checks the submodule worktree through a child, so the trace sees children.
      const control = childStarts("control", ["diff-files", "-z", "--", "sub-same"]);
      expect(control.length).toBeGreaterThan(0);
      console.log(`OBSERVATION ${TASK}: ${version}: diff-files -z --ignore-submodules=dirty on F05 sub-same (submodule HEAD matches) started ${matched.length} child processes${matched.length > 0 ? `: ${matched.join(" | ")}` : ""}`);
      console.log(`OBSERVATION ${TASK}: ${version}: diff-files -z --ignore-submodules=dirty on all of F05 (sub-moved HEAD differs) started ${whole.length} child processes`);
      console.log(`OBSERVATION ${TASK}: ${version}: control diff-files -z without --ignore-submodules=dirty on sub-same started ${control.length} child processes`);
    },
    TIMEOUT_MS,
  );
});

describe("F16 status bounds (contract §5)", () => {
  caseTest(
    TASK,
    `F16: more than ${LIMITS.STATUS_LISTING_RECORDS} records give completeness limited with reason STATUS_LISTING_RECORDS, never an empty success, in pages within the Status page bound`,
    ["shell-double"],
    () =>
      withService("t069-f16-over", async (service) => {
        const built = cachedF16Status(gitPath(), "t069-f16-over", "over-limit").built;
        expect(built.facts.notes.records).toBe(LIMITS.STATUS_LISTING_RECORDS + 1);
        const { repositoryId } = await service.register(f(built));
        const response = await service.readWorkspace(repositoryId);
        expect(outcome(response)).toEqual({ state: "limited", code: "OUTPUT_LIMIT" });
        expect(response.result!.completeness).toMatchObject({ state: "limited", reason: limitName("STATUS_LISTING_RECORDS") });
        // Contract §3 fixes no page state for a limited snapshot.
        const entries = await allEntries(service, repositoryId, response.result!, ["succeeded", "limited"]);
        expect(entries.length).toBeGreaterThan(0);
        expect(entries.length).toBeLessThanOrEqual(LIMITS.STATUS_LISTING_RECORDS);
      }),
    F16_TIMEOUT_MS,
  );

  caseTest(
    TASK,
    `F16: exactly ${LIMITS.STATUS_LISTING_RECORDS} records give a complete result in pages within the Status page bound; each readEntries page ends succeeded while an openHistory and a readWorkspace of the workspace wait at the stdout barrier`,
    ["shell-double"],
    () =>
      withService("t069-f16-at", async (service) => {
        const built = cachedF16Status(gitPath(), "t069-f16-at", "at-limit").built;
        expect(F16_STATUS_RECORDS).toBe(LIMITS.STATUS_LISTING_RECORDS);
        const { repositoryId } = await service.register(f(built));
        const first = await service.readWorkspace(repositoryId);
        expect(outcome(first)).toEqual({ state: "succeeded", code: undefined });
        const result = first.result!;
        expect({ completeness: result.completeness.state, entryCount: result.entryCount }).toEqual({ completeness: "complete", entryCount: LIMITS.STATUS_LISTING_RECORDS });
        // Contract §5 "Concurrent reads": the two held reads take both read slots of the workspace. `readEntries` takes no slot and never waits in the pending queue.
        const releaseStatus = service.runner.pauseStdout(once(statusCall));
        const releaseHistory = service.runner.pauseStdout(once(refListingCall));
        let held: string[] = [];
        try {
          held = [
            service.send("openHistory", { scope: "current" }, { repositoryId, repositoryGeneration: result.generation }),
            service.send("readWorkspace", { refresh: false, check: "full" }, { repositoryId }),
          ];
          const [history, workspace] = await Promise.all(held.map((requestId) => service.operationId(requestId)));
          await heldCall(service, history!, refListingCall);
          await heldCall(service, workspace!, statusCall);
          const calls = service.runner.calls.length;
          const entries = await allEntries(service, repositoryId, result, ["succeeded"]);
          expect(entries.length).toBe(LIMITS.STATUS_LISTING_RECORDS);
          // Contract §3: `readEntries` starts no Git process.
          expect(service.runner.calls.slice(calls).filter((c) => c.operationId !== history && c.operationId !== workspace)).toEqual([]);
          expect(held.map((requestId) => service.responseAt.has(requestId))).toEqual([false, false]);
        } finally {
          releaseStatus();
          releaseHistory();
        }
        for (const requestId of held) expect(outcome(await service.response(requestId))).toEqual({ state: "succeeded", code: undefined });
      }),
    F16_TIMEOUT_MS,
  );

  // Real Git headers of the repository, so only the injected records differ from a real listing.
  const headers = (git: string, repo: string): Buffer => {
    const out = ownedGit(git, FIXTURE_ROOT, repo, ["--no-optional-locks", "status", "--porcelain=v2", "-z", "--branch", "--untracked-files=no"]);
    return Buffer.concat(out.toString("latin1").split("\0").filter((r) => r.startsWith("# ")).map((r) => Buffer.from(`${r}\0`, "latin1")));
  };
  const isStatus = (args: readonly string[]) => args.includes("status") && args.includes("--porcelain=v2");

  caseTest(
    TASK,
    `a status listing of ${LIMITS.STATUS_LISTING_BYTES} bytes plus one gives completeness limited with reason STATUS_LISTING_BYTES`,
    ["shell-double"],
    () =>
      withService("t069-bytes", async (service) => {
        const git = gitPath();
        const built = buildF02(git, "t069-bytes");
        const head = headers(git, f(built));
        // Untracked records of 4,096 bytes each stay far below the record bound. The last record fills the total to the bound plus one byte.
        const RECORD = 4096;
        const body = LIMITS.STATUS_LISTING_BYTES + 1 - head.length;
        const count = Math.floor(body / RECORD) - 1;
        const records: Buffer[] = [head];
        for (let i = 0; i < count; i++) records.push(Buffer.from(`? u/${String(i).padStart(6, "0")}${"a".repeat(RECORD - 11)}\0`));
        records.push(Buffer.from(`? v/${"b".repeat(body - count * RECORD - 5)}\0`));
        const listing = Buffer.concat(records);
        expect(listing.length).toBe(LIMITS.STATUS_LISTING_BYTES + 1);
        expect(count + 1).toBeLessThan(LIMITS.STATUS_LISTING_RECORDS);
        // More records follow the bound, so only a stop at the bound ends the call without an exit status.
        const tail = Buffer.concat(Array.from({ length: 256 }, (_, i) => Buffer.from(`? w/${String(i).padStart(6, "0")}${"c".repeat(RECORD - 11)}\0`)));
        let injected = 0;
        service.runner.inject.stdout = (call) => (isStatus(call.arguments) ? (injected++, Buffer.concat([listing, tail])) : undefined);
        const response = await read(service, f(built));
        expect(injected).toBeGreaterThan(0);
        expect({ state: response.state, code: response.code }).toEqual({ state: "limited", code: "OUTPUT_LIMIT" });
        expect(response.result!.completeness).toMatchObject({ state: "limited", reason: limitName("STATUS_LISTING_BYTES") });
        // Contract §5 and §6 "Byte caps": the service stops `git status` when the parser reaches its byte bound.
        expect(service.runner.calls.filter((c) => isStatus(c.arguments)).map((c) => c.exit?.exitCode)).toEqual([null]);
      }),
    TIMEOUT_MS,
  );

  // T402, contract §8 "Change check": a read limited with OUTPUT_LIMIT keeps the stat tuple, as a complete read does.
  // Contract §8 "New candidates": the first listing can name candidates that its earlier tuple did not hold. So the second full read makes the compared tuple.
  caseTest(
    "T402",
    `a check "changes" poll after a read limited with STATUS_LISTING_RECORDS gives retained with the same snapshot and starts no Git process`,
    ["shell-double"],
    async () => {
      const service = await openService({ git: gitPath(), name: "t402-limited-poll", watchHints: false });
      try {
        const git = gitPath();
        const repo = f(buildF02(git, "t402-limited-poll"));
        const over = LIMITS.STATUS_LISTING_RECORDS + 16;
        const listing = Buffer.concat([headers(git, repo), ...Array.from({ length: over }, (_, i) => Buffer.from(`? u/${String(i).padStart(6, "0")}\0`))]);
        service.runner.inject.stdout = (call) => (isStatus(call.arguments) ? listing : undefined);
        const { repositoryId } = await service.register(repo);
        const read = async (check: "full" | "changes") => {
          const before = service.runner.calls.length;
          const started = performance.now();
          const response = await service.readWorkspace(repositoryId, { refresh: false, check });
          const ms = Math.round(performance.now() - started);
          const result = response.result!;
          return { response, result, ms, runs: service.runner.calls.length - before, bytes: pageBytes(result) };
        };
        await read("full");
        const full = await read("full");
        expect({ ...outcome(full.response), reason: (full.result.completeness as { reason?: string }).reason, readKind: readKind(full.result) }).toEqual({
          state: "limited",
          code: "OUTPUT_LIMIT",
          reason: limitName("STATUS_LISTING_RECORDS"),
          readKind: "full",
        });
        const poll = await read("changes");
        console.log(`OBSERVATION T402: full read ms=${full.ms} runs=${full.runs} bytes=${full.bytes}; poll readKind=${readKind(poll.result)} ms=${poll.ms} runs=${poll.runs} bytes=${poll.bytes}`);
        expect({ ...outcome(poll.response), readKind: readKind(poll.result), runs: poll.runs, snapshotId: poll.result.snapshotId, generation: poll.result.generation, completeness: poll.result.completeness }).toEqual({
          ...outcome(full.response),
          readKind: "retained",
          runs: 0,
          snapshotId: full.result.snapshotId,
          generation: full.result.generation,
          completeness: full.result.completeness,
        });
      } finally {
        await service.dispose();
      }
    },
    TIMEOUT_MS,
  );

  // T408, contract §8 "Change check": a failed read and a read limited with OBJECT_MISSING clear the kept tuple.
  // The tuple holds no object store file, so a moved pack folder keeps the tuple equal.
  for (const [variant, expected] of [
    ["partial", { state: "limited", code: "OBJECT_MISSING" }],
    ["plain", { state: "failed", code: "GIT_FAILED" }],
  ] as const) {
    caseTest(
      "T408",
      `${variant}: a check "changes" poll after a read that ends ${expected.state} with ${expected.code} runs Git and gives ${expected.code} again`,
      ["shell-double"],
      async () => {
        const service = await openService({ git: gitPath(), name: `t408-${variant}`, watchHints: false });
        try {
          const git = gitPath();
          const repo = variant === "partial" ? f(buildF17(git, "t408-partial", "partial-reset-soft"), "clone") : f(buildF02(git, "t408-plain"));
          // Without a promisor remote, a status that cannot read an object gives GIT_FAILED (contract §7 "Missing objects").
          if (variant === "plain") ownedGit(git, FIXTURE_ROOT, repo, ["repack", "-a", "-d", "-q"]);
          const { repositoryId } = await service.register(repo);
          const read = async (payload: { refresh: boolean; check: "full" | "changes" }) => {
            const before = service.runner.calls.length;
            const response = await service.readWorkspace(repositoryId, payload);
            return { response, runs: service.runner.calls.length - before };
          };
          // Contract §8 "New candidates": the second full read makes the compared tuple.
          await read({ refresh: false, check: "full" });
          expect(outcome((await read({ refresh: false, check: "full" })).response)).toEqual({ state: "succeeded", code: undefined });
          const pack = join(repo, ".git", "objects", "pack");
          renameSync(pack, `${pack}.moved`);
          mkdirSync(pack);
          expect(outcome((await read({ refresh: true, check: "full" })).response)).toEqual(expected);
          const poll = await read({ refresh: false, check: "changes" });
          expect({ ...outcome(poll.response), git: poll.runs > 0 }).toEqual({ ...expected, git: true });
        } finally {
          await service.dispose();
        }
      },
      TIMEOUT_MS,
    );
  }

  // T403, contract §3 `readWorkspace`: a `retained` result holds the summary and `entryCount`, and no entries page.
  caseTest(
    "T403",
    'a retained check "changes" result holds entryCount, an empty entries array, and cursor null',
    ["shell-double"],
    async () => {
      const service = await openService({ git: gitPath(), name: "t403-retained-page", watchHints: false });
      try {
        const { repositoryId } = await service.register(f(buildF02(gitPath(), "t403-retained-page")));
        await service.readWorkspace(repositoryId, { refresh: false, check: "full" });
        const full = (await service.readWorkspace(repositoryId, { refresh: false, check: "full" })).result!;
        expect(full.entries.length).toBeGreaterThan(0);
        const poll = (await service.readWorkspace(repositoryId, { refresh: false, check: "changes" })).result!;
        expect({ readKind: readKind(poll), snapshotId: poll.snapshotId, entryCount: poll.entryCount, entries: poll.entries, cursor: poll.cursor }).toEqual({
          readKind: "retained",
          snapshotId: full.snapshotId,
          entryCount: full.entryCount,
          entries: [],
          cursor: null,
        });
      } finally {
        await service.dispose();
      }
    },
    TIMEOUT_MS,
  );

  // Contract §3 `readWorkspace` and data-model §2 `recoveryState`: a read that ends while a `refresh: true` read runs gives `refreshing`.
  caseTest(
    "T414",
    'a check "changes" read that runs Git while a refresh: true read is held gives recoveryState refreshing, and the Refresh read then gives ready',
    ["shell-double"],
    async () => {
      const service = await openService({ git: gitPath(), name: "t414-refreshing-check", watchHints: false });
      try {
        const git = gitPath();
        const repo = f(buildF02(git, "t414-refreshing-check"));
        const { repositoryId } = await service.register(repo);
        // Contract §8 "New candidates": the second full read makes the compared tuple.
        await service.readWorkspace(repositoryId, { refresh: false, check: "full" });
        const before = (await service.readWorkspace(repositoryId, { refresh: false, check: "full" })).result!;
        // A new index file changes the tuple, so the change check runs Git.
        put(repo, "keep.txt", "keep changed\n");
        ownedGit(git, FIXTURE_ROOT, repo, ["add", "keep.txt"]);
        const release = service.runner.pauseStdout(once(statusCall));
        try {
          const refresh = service.send("readWorkspace", { refresh: true, check: "full" }, { repositoryId });
          await heldCall(service, await service.operationId(refresh), statusCall);
          const check = await service.readWorkspace(repositoryId, { refresh: false, check: "changes" });
          expect({ ...outcome(check), readKind: readKind(check.result!), recoveryState: check.result!.recoveryState, newer: check.result!.generation > before.generation }).toEqual({
            state: "succeeded",
            code: undefined,
            readKind: "full",
            recoveryState: "refreshing",
            newer: true,
          });
          release();
          const late = await service.response<WorkspaceResult>(refresh);
          expect({ ...outcome(late), recoveryState: late.result!.recoveryState, older: late.result!.generation <= check.result!.generation }).toEqual({ state: "succeeded", code: undefined, recoveryState: "ready", older: true });
        } finally {
          release();
        }
      } finally {
        await service.dispose();
      }
    },
    TIMEOUT_MS,
  );

  // Contract §2 and §8: a late read that records nothing returns the first page of the snapshot that a newer read retained with an equal observation.
  caseTest(
    PAGING,
    "a readWorkspace that ends after a newer read with an equal observation returns the first page of the retained snapshot, and readEntries accepts its cursor",
    ["shell-double"],
    () =>
      withService("t284-late-equal", async (service) => {
        const git = gitPath();
        const repo = f(buildF02(git, "t284-late-equal"));
        // Untracked records with 4,000-byte names fill more than one Status page.
        const listing = Buffer.concat([headers(git, repo), ...Array.from({ length: 1200 }, (_, i) => Buffer.from(`? u/${String(i).padStart(4, "0")}${"n".repeat(4000)}\0`))]);
        service.runner.inject.stdout = (call) => (isStatus(call.arguments) ? listing : undefined);
        const { repositoryId } = await service.register(repo);
        const release = service.runner.pauseStdout(once((call) => isStatus(call.arguments)));
        try {
          const late = service.send("readWorkspace", { refresh: false, check: "full" }, { repositoryId });
          await heldCall(service, await service.operationId(late), (call) => isStatus(call.arguments));
          const newer = await service.readWorkspace(repositoryId);
          expect({ ...outcome(newer), paged: newer.result?.cursor !== null }).toEqual({ state: "succeeded", code: undefined, paged: true });
          release();
          const result = (await service.response<WorkspaceResult>(late)).result!;
          expect({ generation: result.generation, snapshotId: result.snapshotId, cursor: result.cursor, entries: result.entries.length }).toEqual({
            generation: newer.result!.generation,
            snapshotId: newer.result!.snapshotId,
            cursor: newer.result!.cursor,
            entries: newer.result!.entries.length,
          });
          const page = await service.readEntries(repositoryId, result.generation, result.snapshotId, result.cursor!);
          expect(page.state).toBe("succeeded");
        } finally {
          release();
        }
      }),
    TIMEOUT_MS,
  );

  // git-status(1) porcelain v2: each malformed record breaks one record rule.
  const MALFORMED: [string, string][] = [
    ["an unknown record type", "Z junk\0"],
    ["a changed record with non-hex object IDs", "1 .M N... 100644 100644 100644 zzzz yyyy multi.txt\0"],
    ["a changed record with too few fields", "1 .M N...\0"],
    ["a final record without its NUL terminator", "? unterminated.txt"],
  ];

  for (const [label, record] of MALFORMED) {
    caseTest(
      TASK,
      `a malformed status record (${label}) gives MALFORMED_GIT_OUTPUT, never a clean result`,
      ["shell-double"],
      () =>
        withService(`t069-malformed-${label.replaceAll(" ", "-")}`, async (service) => {
          const git = gitPath();
          const built = buildF02(git, `t069-malformed-${label.replaceAll(" ", "-")}`);
          const listing = Buffer.concat([headers(git, f(built)), Buffer.from(record)]);
          service.runner.inject.stdout = (call) => (isStatus(call.arguments) ? listing : undefined);
          const response = await read(service, f(built));
          expect({ state: response.state, code: response.code }).toEqual({ state: "failed", code: "MALFORMED_GIT_OUTPUT" });
          if (response.result !== undefined) expect(response.result.completeness.state).not.toBe("complete");
        }),
      TIMEOUT_MS,
    );
  }
});

// Git `promisor-remote.c` `promisor_remote_config` and `setup.c` `read_repository_format` (git-for-windows v2.56.0.windows.1).
describe("promisor remote rule (contract §7 \"Missing objects\")", () => {
  const w = { worktreeRoot: join(FIXTURE_ROOT, "repo"), commonDirectory: join(FIXTURE_ROOT, "repo", ".git") } as Workspace;
  const entry = (key: string, value: string | null, origin = "file:.git/config", scope = "local"): ConfigEntry => ({
    scope: scope as ConfigEntry["scope"],
    origin,
    key,
    value,
    exact: true,
    originBytes: new Uint8Array(),
    keyValueBytes: new Uint8Array(),
  });
  const version = entry("core.repositoryformatversion", "1");
  // Identity replies by path text. The common config and the local origin name one file. Another path names another file.
  const COMMON = { volumeSerial: "00000000000000c6", fileId: "000000000000000000000000000000c6" };
  const OTHER = { volumeSerial: "00000000000000c6", fileId: "000000000000000000000000000000c7" };
  const identify = (unknown: boolean) => async (paths: string[]) =>
    paths.map((path) => (unknown ? { code: "UNSUPPORTED_REPOSITORY" } : path === join(w.commonDirectory, "config") ? COMMON : OTHER));

  test.each([
    ["a true remote.<name>.promisor", [entry("remote.origin.promisor", "true")], true],
    ["a true remote.promisor without a subsection, which names the empty remote", [entry("remote.promisor", "true")], true],
    ["a remote.<name>.partialclonefilter without promisor", [entry("remote.origin.partialclonefilter", "blob:none")], true],
    ["a false remote.<name>.promisor", [entry("remote.origin.promisor", "false")], false],
    ["a remote name that starts with /", [entry("remote./x.promisor", "true"), entry("remote./x.partialclonefilter", "blob:none")], false],
    ["extensions.partialclone in the common config with core.repositoryformatversion", [version, entry("extensions.partialclone", "origin")], true],
    ["extensions.partialclone without core.repositoryformatversion", [entry("extensions.partialclone", "origin")], false],
    ["extensions.partialclone from the global file", [version, entry("extensions.partialclone", "origin", `file:${join(FIXTURE_ROOT, "home", ".gitconfig")}`, "global")], false],
    ["extensions.partialclone that starts with /", [version, entry("extensions.partialclone", "/origin")], false],
  ] as const)("%s gives %p", async (_label, entries, expected) => {
    expect(await hasPromisor(entries, w, identify(false))).toBe(expected);
  });

  // Contract §7 "Missing objects": without an identity, no fact decides the origin file.
  test("an origin file without a shell identity gives unknown, never false", async () => {
    expect(await hasPromisor([version, entry("extensions.partialclone", "origin")], w, identify(true))).toBe("unknown");
  });
});

describe("readEntries (contract §3, data-model §4)", () => {
  caseTest(
    PAGING,
    "readEntries checks the generation first, then the snapshot, then the cursor, and starts no Git process",
    ["shell-double"],
    () =>
      withService("t284-checks", async (service) => {
        const git = gitPath();
        const repo = f(buildF02(git, "t284-checks"));
        const { repositoryId } = await service.register(repo);
        const fullRead = async () => {
          const response = await service.readWorkspace(repositoryId);
          expect(outcome(response)).toEqual({ state: "succeeded", code: undefined });
          return response.result!;
        };
        const old = await fullRead();
        expect({ cursor: old.cursor, entryCount: old.entryCount }).toEqual({ cursor: null, entryCount: old.entries.length });
        const entries = async (generation: number, snapshotId: string) => {
          const calls = service.runner.calls.length;
          const response = await service.readEntries(repositoryId, generation, snapshotId, crypto.randomUUID());
          expect(service.runner.calls.length).toBe(calls);
          return response.code;
        };
        // T400: an equal full read keeps the retained snapshot, its entry IDs, and the generation.
        const same = await fullRead();
        expect({ generation: same.generation, snapshotId: same.snapshotId, entries: same.entries }).toEqual({ generation: old.generation, snapshotId: old.snapshotId, entries: old.entries });
        expect(await entries(same.generation, crypto.randomUUID())).toBe("UNKNOWN_TARGET");
        // Contract §2: a well-formed cursor that this snapshot did not issue.
        expect(await entries(same.generation, same.snapshotId)).toBe("UNKNOWN_TARGET");
        // A staged change advances the generation. The generation check comes before the snapshot check.
        writeFileSync(join(repo, "keep.txt"), "keep staged\n");
        ownedGit(git, FIXTURE_ROOT, repo, ["add", "--", "keep.txt"]);
        const changed = await fullRead();
        expect(changed.generation).toBe(same.generation + 1);
        // T400: a changed read replaces the snapshot and its entry IDs.
        expect(changed.snapshotId).not.toBe(same.snapshotId);
        expect(changed.entries.map((e) => e.entryId).filter((id) => same.entries.some((e) => e.entryId === id))).toEqual([]);
        expect(await entries(same.generation, changed.snapshotId)).toBe("REPOSITORY_CHANGED");
        expect(await entries(same.generation, crypto.randomUUID())).toBe("REPOSITORY_CHANGED");
      }),
    TIMEOUT_MS,
  );
});

describe("index bytes (contract §7)", () => {
  caseTest(
    TASK,
    "a status read leaves the raw index bytes unchanged, also with stat-dirty files that Git could refresh",
    ["shell-double"],
    () =>
      withService("t069-index-bytes", async (service) => {
        const git = gitPath();
        const built = buildF02(git, "t069-index-bytes");
        const repo = f(built);
        // Same content with a new time: a status without --no-optional-locks would rewrite the index.
        const later = new Date(Date.now() + 60_000);
        for (const path of ["keep.txt", "other-a.txt"]) utimesSync(join(repo, path), later, later);
        const before = rawIndexDigest(git, repo);
        expect(before).not.toBeNull();
        const { repositoryId } = await service.register(repo);
        for (let i = 0; i < 2; i++) expect((await service.readWorkspace(repositoryId, { refresh: i === 1, check: "full" })).state).toBe("succeeded");
        expect(rawIndexDigest(git, repo)).toBe(before);
      }),
    TIMEOUT_MS,
  );
});

describe("changing working file (contract §8 \"Changing working file\")", () => {
  // An atomic save writes a temporary file and renames it over the original.
  const atomicSave = (repo: string, name: string, content: string) => {
    put(repo, `${name}.tmp`, content);
    renameSync(join(repo, `${name}.tmp`), join(repo, name));
  };

  // No public operation binds a working file before T105, so this case drives `status.ts` directly with the service runner and a bound path.
  caseTest(
    "T085",
    "a bound working file that changes during both read attempts gives limited with WORKTREE_CHANGING and keeps the entries; a change during the first attempt only gives a complete result with a new generation",
    ["shell-double"],
    () =>
      withService("t085-changing", async (service) => {
        const git = gitPath();
        const repo = f(buildF02(git, "t085-changing"));
        put(repo, "swap.txt", "save 0\n");
        const chosen = service.responses.map((r) => r.result).find((r): r is Pick<GitInstallation, "gitInstallationId" | "selectedPath" | "executablePath" | "version"> & { digest: string } => typeof r === "object" && r !== null && "gitInstallationId" in r)!;
        const installation: GitInstallation = {
          gitInstallationId: chosen.gitInstallationId,
          selectedPath: chosen.selectedPath,
          executablePath: chosen.executablePath,
          version: chosen.version,
          admission: "admitted",
          executableIdentity: { file: { volumeSerial: "0".repeat(16), fileId: "0".repeat(31) + "1" }, versionOutput: chosen.version, digest: chosen.digest },
        };
        const signal = new AbortController().signal;
        const registrations = createRegistrations({ runner: service.runner, unfinishedMutation: () => false });
        const registered = await registrations.register({ operationId: crypto.randomUUID(), bootstrapId: service.runner.addContext("repositoryDiscovery", repo), installation, signal });
        if (!registered.ok || !("repositoryId" in registered.result)) throw new Error(`registration failed: ${JSON.stringify(registered)}`);
        const workspace = registrations.get(registered.result.repositoryId)!;
        let saves = 0;
        let savesLeft = 0;
        const reader = createWorkspaceReader({
          runner: service.runner,
          trust: createTrust({ runner: service.runner, environment: serviceEnv() }),
          workingVersion: {
            afterLstat: async () => {
              if (savesLeft === 0) return;
              savesLeft--;
              atomicSave(repo, "swap.txt", `save ${++saves}\n`);
            },
          },
        });
        const read = () => reader.readWorkspace({ operationId: crypto.randomUUID(), signal, installation, workspace, refresh: false, bound: [new Uint8Array(Buffer.from("swap.txt"))] });

        // The T081 read retries one swap, so four saves change the file during both full reads.
        savesLeft = 4;
        const changing = await read();
        expect({ savesLeft, result: changing.result, code: "code" in changing ? changing.code : undefined }).toEqual({ savesLeft: 0, result: "limited", code: "WORKTREE_CHANGING" });
        const kept = (changing as { value: WorkspaceResult }).value;
        expect(kept.completeness).toEqual({ state: "limited", code: "WORKTREE_CHANGING" });
        expect(byPath(kept.entries)).toEqual(oracleCategories(git, repo));
        // Contract §8: the second full read gets a new generation.
        expect(kept.generation).toBe(registered.result.generation + 1);

        savesLeft = 2;
        const recovered = await read();
        expect({ savesLeft, result: recovered.result }).toEqual({ savesLeft: 0, result: "succeeded" });
        const complete = (recovered as { value: WorkspaceResult }).value;
        expect({ completeness: complete.completeness, generation: complete.generation }).toEqual({ completeness: { state: "complete" }, generation: kept.generation + 1 });
      }),
    TIMEOUT_MS,
  );
});

// Contract §6 "Registration reuse and release" (D3b): a read that a release cancels records nothing for the released `repositoryId`.
describe("release during a read (contract §6 \"Registration reuse and release\")", () => {
  caseTest(
    TASK,
    "a readWorkspace whose workspace is released while it opens the raw index ends canceled and records no snapshot",
    ["shell-double"],
    () =>
      withService("t069-release-index", async (service) => {
        const git = gitPath();
        const repo = f(buildF02(git, "t069-release-index"));
        const probed = await probeGit(service.runner, { bootstrapId: service.runner.addContext("gitProbe", git), executablePath: git });
        if (!("installation" in probed)) throw new Error(`probe failed: ${JSON.stringify(probed)}`);
        const { installation } = probed;
        const registrations = createRegistrations({ runner: service.runner, unfinishedMutation: () => false });
        const registered = await registrations.register({ operationId: crypto.randomUUID(), bootstrapId: service.runner.addContext("repositoryDiscovery", repo), installation, signal: new AbortController().signal });
        if (!registered.ok || !("repositoryId" in registered.result)) throw new Error(`registration failed: ${JSON.stringify(registered)}`);
        const workspace = registrations.get(registered.result.repositoryId)!;
        const reader = createWorkspaceReader({ runner: service.runner, trust: createTrust({ runner: service.runner, environment: serviceEnv() }) });
        const controller = new AbortController();
        const index = workspace.indexPath.replaceAll("\\", "/").toLowerCase();
        // The release comes after every Git step of the read, so only the record step can see it.
        const { value } = await withFsCalls(
          () => reader.readWorkspace({ operationId: crypto.randomUUID(), signal: controller.signal, installation, workspace, refresh: false }),
          (call) => {
            if (call.name !== "open" || call.path.replaceAll("\\", "/").toLowerCase() !== index || controller.signal.aborted) return;
            reader.release(workspace.repositoryId);
            controller.abort();
          },
        );
        expect(value).toEqual({ result: "canceled" });
      }),
    TIMEOUT_MS,
  );
});

// T110: `bind` folds a selected working version into the retained observation (WP1 step 5).
describe("bound working versions (contract §8 \"Token invalidation\")", () => {
  caseTest(
    "T110",
    "a bound working version keeps the generation on equal reads, a working-file-only change advances it once, and the advance drops the binding",
    ["shell-double"],
    () =>
      withService("t110-bind", async (service) => {
        const git = gitPath();
        const repo = f(buildF02(git, "t110-bind"));
        const probed = await probeGit(service.runner, { bootstrapId: service.runner.addContext("gitProbe", git), executablePath: git });
        if (!("installation" in probed)) throw new Error(`probe failed: ${JSON.stringify(probed)}`);
        const { installation } = probed;
        const registrations = createRegistrations({ runner: service.runner, unfinishedMutation: () => false });
        const registered = await registrations.register({ operationId: crypto.randomUUID(), bootstrapId: service.runner.addContext("repositoryDiscovery", repo), installation, signal: new AbortController().signal });
        if (!registered.ok || !("repositoryId" in registered.result)) throw new Error(`registration failed: ${JSON.stringify(registered)}`);
        const workspace = registrations.get(registered.result.repositoryId)!;
        const reader = createWorkspaceReader({ runner: service.runner, trust: createTrust({ runner: service.runner, environment: serviceEnv() }) });
        const signal = new AbortController().signal;
        const read = async () => {
          const outcome = await reader.readWorkspace({ operationId: crypto.randomUUID(), signal, installation, workspace, refresh: false });
          if (outcome.result !== "succeeded") throw new Error(`read failed: ${JSON.stringify(outcome)}`);
          return outcome.value.generation;
        };
        const version = async () => {
          const read = await readWorkingVersion(workspace.worktreeRoot, new Uint8Array(Buffer.from("multi.txt")), "COMPARED_RAW_VERSION_BYTES", null);
          if (!read.ok) throw new Error("working version");
          return read.value;
        };

        const base = await read();
        expect(reader.bind(workspace.repositoryId, base + 1, await version())).toBe(false);
        expect(reader.bind(workspace.repositoryId, base, await version())).toBe(true);
        // The reads fold the bound version into their observation, so an equal state keeps the generation.
        expect([await read(), await read()]).toEqual([base, base]);

        // A working-file-only change advances the generation once. The advance drops the binding, so the next read advances nothing.
        put(repo, "multi.txt", "changed after bind\n");
        expect([await read(), await read()]).toEqual([base + 1, base + 1]);
        put(repo, "multi.txt", "changed again\n");
        expect(await read()).toBe(base + 1);
        expect(reader.bind(workspace.repositoryId, base, await version())).toBe(false);

        // The checkpoint helpers: the operation state from the marker facts, and the policy fingerprint of the reader.
        const t = { operationId: crypto.randomUUID(), signal, workspace };
        expect([await reader.operationState(t, false), await reader.operationState(t, true)]).toEqual(["normal", "conflicted"]);
        const trust = createTrust({ runner: service.runner, environment: serviceEnv() });
        const listing = await trust.listTrust(t);
        if (!listing.ok) throw new Error(`listing failed: ${JSON.stringify(listing)}`);
        expect(policyOf(trust, workspace, listing.listing, installation)).toMatch(/^[0-9a-f]{64}$/);
      }),
    TIMEOUT_MS,
  );
});

// T399, 001 contract §5 "Deadline outcomes": the marker path step at its deadline closes the operation Job, so the status step ends with `exitCode` null and no `deadline`.
describe("parallel step deadline (T399)", () => {
  caseTest(
    "T399",
    "the first read of a workspace gives DEADLINE when the marker path step expires and the Job close ends the status step first",
    ["shell-double"],
    () =>
      withService("t399-status", async (service) => {
        const built = buildF02(gitPath(), "t399-status");
        const { repositoryId } = await service.register(f(built));
        const isArgs = (args: readonly string[]) => (call: { arguments: readonly string[] }) => call.arguments.length === args.length && call.arguments.every((a, i) => a === args[i]);
        const [isMarkerPaths, isStatus] = [isArgs(markerPathArgs()), isArgs(statusArgs())];
        const from = service.runner.calls.length;
        const release = siblingDeadline(service, isMarkerPaths, isStatus);
        const response = await service.readWorkspace(repositoryId).finally(release);
        const exits = service.runner.calls.slice(from).filter((c) => isMarkerPaths(c) || isStatus(c)).map(({ exit }) => exit?.deadline ?? (exit?.exitCode === null ? "closed" : String(exit?.exitCode)));
        console.log(`OBSERVATION T399: readWorkspace exits=${exits.join(",")} state=${response.state} code=${response.code}`);
        expect({ exits: exits.toSorted(), state: response.state, code: response.code }).toEqual({ exits: ["closed", "deadline"], state: "failed", code: "DEADLINE" });
      }),
    SIBLING_TIMEOUT_MS,
  );

  caseTest(
    "T401",
    "an operation that shares a marker path step at its deadline runs its own step, not an unknown state without a cause",
    ["shell-double"],
    () =>
      withService("t401-markers", async (service) => {
        const git = gitPath();
        const repo = f(buildF02(git, "t401-markers"));
        const probed = await probeGit(service.runner, { bootstrapId: service.runner.addContext("gitProbe", git), executablePath: git });
        if (!("installation" in probed)) throw new Error(`probe failed: ${JSON.stringify(probed)}`);
        const registrations = createRegistrations({ runner: service.runner, unfinishedMutation: () => false });
        const registered = await registrations.register({ operationId: crypto.randomUUID(), bootstrapId: service.runner.addContext("repositoryDiscovery", repo), installation: probed.installation, signal: new AbortController().signal });
        if (!registered.ok || !("repositoryId" in registered.result)) throw new Error(`registration failed: ${JSON.stringify(registered)}`);
        const workspace = registrations.get(registered.result.repositoryId)!;
        const reader = createWorkspaceReader({ runner: service.runner, trust: createTrust({ runner: service.runner, environment: serviceEnv() }) });
        const signal = new AbortController().signal;
        const args = markerPathArgs();
        const isFirst = once((call) => call.arguments.length === args.length && call.arguments.every((a, i) => a === args[i]));
        const releaseHook = service.runner.holdStart((call) => {
          if (isFirst(call)) {
            // `spawn` reads the deadline synchronously after this check.
            service.runner.inject.deadlineMs = 1;
            queueMicrotask(() => void (service.runner.inject.deadlineMs = null));
          }
          return false;
        });
        const from = service.runner.calls.length;
        const states = await Promise.all([reader.operationState({ operationId: crypto.randomUUID(), signal, workspace }, false), reader.operationState({ operationId: crypto.randomUUID(), signal, workspace }, false)]).finally(releaseHook);
        const exits = service.runner.calls.slice(from).map(({ exit }) => exit?.deadline ?? String(exit?.exitCode));
        console.log(`OBSERVATION T401: operationState states=${states.join(",")} exits=${exits.join(",")}`);
        expect({ states, exits }).toEqual({ states: ["deadline", "normal"], exits: ["deadline", "0"] });
      }),
    SIBLING_TIMEOUT_MS,
  );
});
