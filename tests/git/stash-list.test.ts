// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T028: `readStashes` through the in-process service (SC-005, spec FR-001, FR-002, FR-007, FR-008, plan.md D3, data-model §1 and §2).
// The oracle is Git's own `git stash list`. The large fixtures write the reflog records, because 10,001 `stash store` runs take too long.

import { describe, expect } from "bun:test";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ReadStashesResult } from "../../src/contracts/envelope";
import { REFLOG_SCAN_ENTRIES, STASH_LISTING_BYTES, UNEXPECTED_DIAGNOSTIC_BYTES_PER_OPERATION } from "../../src/contracts/limits";
import { isIdentifier } from "../../src/contracts/operations";
import { configListArgs, hooksPathArgs } from "../../src/git-service/commands";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { git, gitPathOf, gitText, outcome, readOk, SUCCEEDED, subcommand, withService } from "./hunk-harness";
import { caseTest, siblingDeadline, type Capability, type Service, type ServiceResponse } from "./service-harness";

for (const module of ["stash", "session", "history", "trust"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T028";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 300_000;
const ZERO = "0".repeat(40);

interface Entry {
  oid: string;
  position: number;
  selector: string;
  message: string;
  invalidUtf8: boolean;
  time: number;
  parents: string[];
  author: { name: string; email: string };
}
interface StashList {
  entries: Entry[];
  complete: boolean;
  views: { working: string; staged: string; untracked: string };
}

let builds = 0;
const head = (repo: string) => gitText(repo, ["rev-parse", "HEAD"]).trim();
const parentsOf = (repo: string, oid: string) => gitText(repo, ["--no-replace-objects", "rev-list", "--parents", "-n", "1", oid]).trim().split(" ").slice(1);

// A repository with one commit H and one entry from `git stash push`: W with parents H and I.
function build(name: string): { repo: string; h: string; w: string; i: string } {
  const repo = join(fixtureDir(`t028-${name}-${++builds}`), "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  writeFileSync(join(repo, "f.txt"), "1\n");
  git(repo, ["add", "f.txt"]);
  git(repo, ["commit", "-q", "--no-verify", "-m", "H"]);
  writeFileSync(join(repo, "f.txt"), "2\n");
  git(repo, ["stash", "push", "-q", "-m", "first"]);
  const [w, h, i] = gitText(repo, ["rev-list", "--parents", "-n", "1", "refs/stash"]).trim().split(" ") as [string, string, string];
  expect(head(repo)).toBe(h);
  return { repo, h, w, i };
}

// Each test gets a byte copy of one build. The build holds no absolute path.
let template: ReturnType<typeof build> | undefined;
function stashed(name: string): { repo: string; h: string; w: string; i: string } {
  template ??= build("template");
  const repo = join(fixtureDir(`t028-${name}-${++builds}`), "repo");
  cpSync(template.repo, repo, { recursive: true });
  // A copy gets new file times. The refresh restores the index stat cache, as `tests/git/stash-apply.test.ts` `copy` does.
  git(repo, ["update-index", "-q", "--refresh"], { allowExit: [0, 1] });
  return { ...template, repo };
}

// `count` new commits with `parents`, in one fast-import run. Commit k has the message `<prefix> k`.
function commits(repo: string, count: number, parents: string[], prefix = "entry"): string[] {
  let stream = "";
  for (let k = 1; k <= count; k++) {
    const message = `${prefix} ${k}`;
    stream += `commit refs/fixture/w\nmark :${k}\ncommitter A U Thor <a@example.com> ${1_700_000_000 + k} +0000\ndata ${Buffer.byteLength(message)}\n${message}\nfrom ${parents[0]}\n${parents
      .slice(1)
      .map((p) => `merge ${p}\n`)
      .join("")}\n`;
  }
  const marks = join(dirname(repo), `marks-${++builds}.txt`);
  git(repo, ["fast-import", "--quiet", `--export-marks=${marks}`], { input: Buffer.from(stream) });
  git(repo, ["update-ref", "-d", "refs/fixture/w"]);
  const oids = new Map(readFileSync(marks, "latin1").trim().split("\n").map((l) => l.split(" ") as [string, string]));
  return Array.from({ length: count }, (_, k) => oids.get(`:${k + 1}`)!);
}

// Writes the `refs/stash` reflog with `records`, oldest first, and points `refs/stash` at the last one. `message` holds the raw record bytes.
function writeStash(repo: string, records: { oid: string; message: Uint8Array | string }[]): void {
  const parts: Buffer[] = [];
  let old = ZERO;
  for (const [k, r] of records.entries()) {
    parts.push(Buffer.from(`${old} ${r.oid} A U Thor <a@example.com> ${1_700_000_000 + k} +0000\t`, "latin1"), Buffer.from(r.message), Buffer.from("\n"));
    old = r.oid;
  }
  const log = gitPathOf(repo, "logs/refs/stash");
  mkdirSync(dirname(log), { recursive: true });
  writeFileSync(log, Buffer.concat(parts));
  writeFileSync(gitPathOf(repo, "refs/stash"), `${old}\n`);
}

// SC-005: Git's own `git stash list` as {selector, message bytes, ID}, newest first.
function oracle(repo: string): { selector: string; message: Buffer; oid: string }[] {
  const out = git(repo, ["stash", "list", "-z", "--format=%gd%x00%gs%x00%H"]);
  if (out.length === 0) return [];
  const fields: Buffer[] = [];
  for (let at = 0; at < out.length; ) {
    const nul = out.indexOf(0, at);
    fields.push(out.subarray(at, nul));
    at = nul + 1;
  }
  const rows: { selector: string; message: Buffer; oid: string }[] = [];
  for (let k = 0; k + 2 < fields.length; k += 3) rows.push({ selector: fields[k]!.toString("latin1"), message: fields[k + 1]!, oid: fields[k + 2]!.toString("latin1") });
  return rows;
}
const oracleRows = (repo: string) => oracle(repo).map((r) => ({ selector: r.selector, message: r.message.toString("utf8"), oid: r.oid }));
const rowsOf = (entries: Entry[]) => entries.map((e) => ({ selector: e.selector, message: e.message, oid: e.oid }));

async function readStashes(service: Service, repo: string): Promise<{ response: ServiceResponse<StashList>; repositoryId: string }> {
  const { repositoryId } = await service.register(repo);
  const generation = (await readOk(service, repositoryId)).generation;
  const response = await service.request<StashList>("readStashes", {}, { repositoryId, repositoryGeneration: generation });
  return { response, repositoryId };
}
function listed(response: ServiceResponse<StashList>): StashList {
  expect(outcome(response)).toEqual(SUCCEEDED);
  expect(ReadStashesResult.safeParse(response.result).success).toBe(true);
  return response.result!;
}
const isReflogRead = (args: readonly string[]) => subcommand(args) === "log" && args.includes("-g");
const isStashCheck = (args: readonly string[]) => subcommand(args) === "show-ref" && args.includes("refs/stash");
function limited(response: ServiceResponse<StashList>, reason: string): void {
  expect({ ...outcome(response), result: response.result as unknown }).toEqual({ state: "failed", code: "OUTPUT_LIMIT", result: { reason } });
  expect(ReadStashesResult.safeParse(response.result).success).toBe(true);
}

describe("readStashes equals git stash list (SC-005, plan.md D3)", () => {
  caseTest(TASK, "an absent refs/stash gives an empty complete list with three view IDs; the failed reflog read beside the ref check decides nothing (T099)", SHELL, () =>
    withService({ name: "t028-absent" }, async (service) => {
      const { repo } = stashed("absent");
      git(repo, ["stash", "drop", "-q"]);
      expect(git(repo, ["show-ref", "--exists", "refs/stash"], { allowExit: [2] }).length).toBe(0);
      const from = service.runner.calls.length;
      const list = listed((await readStashes(service, repo)).response);
      expect({ entries: list.entries, complete: list.complete }).toEqual({ entries: [], complete: true });
      const views = [list.views.working, list.views.staged, list.views.untracked];
      expect({ ids: views.every(isIdentifier), distinct: new Set(views).size }).toEqual({ ids: true, distinct: 3 });
      const calls = service.runner.calls.slice(from);
      expect({ checks: calls.filter((c) => isStashCheck(c.arguments)).map((c) => c.exit?.exitCode), failedLogs: calls.filter((c) => isReflogRead(c.arguments)).map((c) => (c.exit?.exitCode ?? 0) > 0) }).toEqual({ checks: [2], failedLogs: [true] });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "one entry gives every data-model §1 field; the view IDs stay for the workspace", SHELL, () =>
    withService({ name: "t028-one" }, async (service) => {
      const { repo, h, w, i } = stashed("one");
      const { response, repositoryId } = await readStashes(service, repo);
      const list = listed(response);
      const [name, email, time] = gitText(repo, ["log", "-1", "--format=%an%x00%ae%x00%ct", w]).trim().split("\0") as [string, string, string];
      expect(list).toEqual({
        entries: [{ oid: w, position: 0, selector: "stash@{0}", message: "On main: first", invalidUtf8: false, time: Number(time), parents: [h, i], author: { name, email } }],
        complete: true,
        views: list.views,
      });
      expect(rowsOf(list.entries)).toEqual(oracleRows(repo));
      const generation = (await readOk(service, repositoryId)).generation;
      const again = listed(await service.request<StashList>("readStashes", {}, { repositoryId, repositoryGeneration: generation }));
      expect(again.views).toEqual(list.views);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "200 entries equal git stash list in order, selector, message, and ID", SHELL, () =>
    withService({ name: "t028-200" }, async (service) => {
      const { repo, h, i } = stashed("two-hundred");
      const ws = commits(repo, 200, [h, i]);
      writeStash(repo, ws.map((oid, k) => ({ oid, message: `On main: entry ${k + 1}` })));
      const list = listed((await readStashes(service, repo)).response);
      expect(list.entries.length).toBe(200);
      expect(list.complete).toBe(true);
      expect(rowsOf(list.entries)).toEqual(oracleRows(repo));
      expect(list.entries.map((e) => e.position)).toEqual(Array.from({ length: 200 }, (_, k) => k));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "10,001 entries give the first 10,000 and complete false", SHELL, () =>
    withService({ name: "t028-limit" }, async (service) => {
      const { repo, h, i } = stashed("limit");
      const ws = commits(repo, REFLOG_SCAN_ENTRIES + 1, [h, i]);
      writeStash(repo, ws.map((oid, k) => ({ oid, message: `On main: entry ${k + 1}` })));
      const list = listed((await readStashes(service, repo)).response);
      expect({ count: list.entries.length, complete: list.complete }).toEqual({ count: REFLOG_SCAN_ENTRIES, complete: false });
      expect(rowsOf(list.entries)).toEqual(oracleRows(repo).slice(0, REFLOG_SCAN_ENTRIES));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a linked worktree shows the same list", SHELL, () =>
    withService({ name: "t028-worktree" }, async (service) => {
      const { repo } = stashed("worktree");
      const linked = join(dirname(repo), "linked");
      git(repo, ["worktree", "add", "-q", "--detach", linked]);
      const main = listed((await readStashes(service, repo)).response);
      const other = listed((await readStashes(service, linked)).response);
      expect(rowsOf(other.entries)).toEqual(rowsOf(main.entries));
      expect(rowsOf(other.entries)).toEqual(oracleRows(linked));
    }),
    TIMEOUT_MS,
  );
});

describe("entry facts (data-model §1, research.md R6, R6b, R6e, R7, R8)", () => {
  caseTest(TASK, "a non-stash-like entry stays listed with its one parent", SHELL, () =>
    withService({ name: "t028-not-stash-like" }, async (service) => {
      const { repo, w, h } = stashed("not-stash-like");
      const [single] = commits(repo, 1, [h], "single");
      writeStash(repo, [
        { oid: w, message: "On main: first" },
        { oid: single!, message: "On main: single" },
      ]);
      const list = listed((await readStashes(service, repo)).response);
      expect(rowsOf(list.entries)).toEqual(oracleRows(repo));
      expect(list.entries.map((e) => e.parents)).toEqual([[h], parentsOf(repo, w)]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a duplicate entry shows twice with its own position", SHELL, () =>
    withService({ name: "t028-duplicate" }, async (service) => {
      const { repo, w } = stashed("duplicate");
      // Git writes no reflog record for a `stash store` of the current `refs/stash` value, so the fixture writes both records.
      writeStash(repo, [
        { oid: w, message: "On main: first" },
        { oid: w, message: "On main: again" },
      ]);
      const list = listed((await readStashes(service, repo)).response);
      expect(rowsOf(list.entries)).toEqual(oracleRows(repo));
      expect(list.entries.map((e) => [e.oid, e.position])).toEqual([
        [w, 0],
        [w, 1],
      ]);
    }),
    TIMEOUT_MS,
  );

  // Research.md R6b: on Windows the argv turns byte FF into UTF-8, so the fixture writes the reflog record bytes.
  caseTest(TASK, "invalid UTF-8 in %gs gives the replacement form and invalidUtf8 true", SHELL, () =>
    withService({ name: "t028-utf8" }, async (service) => {
      const { repo, w } = stashed("utf8");
      const raw = Buffer.concat([Buffer.from("On main: bad "), Buffer.from([0xff, 0xfe]), Buffer.from(" end")]);
      writeStash(repo, [{ oid: w, message: raw }]);
      expect(oracle(repo).map((r) => r.message)).toEqual([raw]);
      const list = listed((await readStashes(service, repo)).response);
      expect(list.entries.map((e) => [e.message, e.invalidUtf8])).toEqual([[raw.toString("utf8"), true]]);
    }),
    TIMEOUT_MS,
  );

  // Research.md R6 (e): `%gd` stays `stash@{n}` with a branch and a tag named `stash`.
  caseTest(TASK, "a branch and a tag named stash keep the selector stash@{n}", SHELL, () =>
    withService({ name: "t028-names" }, async (service) => {
      const { repo } = stashed("names");
      writeFileSync(join(repo, "f.txt"), "3\n");
      git(repo, ["stash", "push", "-q", "-m", "second"]);
      git(repo, ["branch", "stash"]);
      git(repo, ["tag", "stash"]);
      const list = listed((await readStashes(service, repo)).response);
      expect(list.entries.map((e) => e.selector)).toEqual(["stash@{0}", "stash@{1}"]);
      expect(rowsOf(list.entries)).toEqual(oracleRows(repo));
    }),
    TIMEOUT_MS,
  );

  // Research.md R8: under a replace ref on W, `%P` without `--no-replace-objects` gives the parents of the replacement.
  caseTest(TASK, "a replace ref on W keeps the real parents", SHELL, () =>
    withService({ name: "t028-replace" }, async (service) => {
      const { repo, w, h, i } = stashed("replace");
      const [replacement] = commits(repo, 1, [h], "replacement");
      git(repo, ["replace", w, replacement!]);
      expect(gitText(repo, ["rev-list", "--parents", "-n", "1", w]).trim().split(" ").slice(1)).toEqual([h]);
      const list = listed((await readStashes(service, repo)).response);
      expect(list.entries.map((e) => [e.oid, e.parents])).toEqual([[w, [h, i]]]);
    }),
    TIMEOUT_MS,
  );

  // Data-model §1 parent bound: the contract caps `parents` at HISTORY_PARENTS_PER_COMMIT (64).
  caseTest(TASK, "an entry with 65 parents gives OUTPUT_LIMIT reason HISTORY_PARENTS_PER_COMMIT", SHELL, () =>
    withService({ name: "t028-parents" }, async (service) => {
      const { repo, w, h } = stashed("parents");
      const extra = commits(repo, 64, [h], "side");
      const [octopus] = commits(repo, 1, [h, ...extra], "octopus");
      expect(parentsOf(repo, octopus!).length).toBe(65);
      writeStash(repo, [
        { oid: w, message: "On main: first" },
        { oid: octopus!, message: "On main: octopus" },
      ]);
      const { response } = await readStashes(service, repo);
      limited(response, "HISTORY_PARENTS_PER_COMMIT");
    }),
    TIMEOUT_MS,
  );
});

// Plan.md D3 steps 1 and 2: the second `show-ref --exists` decides a failed log read. A parse failure refuses the list.
describe("failed and malformed log reads (plan.md D3)", () => {
  caseTest(TASK, "log -g exit 1 with an absent refs/stash at the second check gives the empty complete list; log -g stdout x NUL gives MALFORMED_GIT_OUTPUT", SHELL, () =>
    withService({ name: "t028-vanished" }, async (service) => {
      const { repo } = stashed("vanished");
      const { repositoryId } = await service.register(repo);
      const target = { repositoryId, repositoryGeneration: (await readOk(service, repositoryId)).generation };
      let checks = 0;
      service.runner.inject.exit = (c) => (isReflogRead(c.arguments) ? 1 : isStashCheck(c.arguments) && ++checks === 2 ? 2 : undefined);
      const list = listed(await service.request<StashList>("readStashes", {}, target));
      service.runner.inject.exit = undefined;
      expect({ checks, entries: list.entries, complete: list.complete }).toEqual({ checks: 2, entries: [], complete: true });
      service.runner.inject.stdout = (c) => (isReflogRead(c.arguments) ? Buffer.from("x\0", "latin1") : undefined);
      const malformed = await service.request("readStashes", {}, target);
      service.runner.inject.stdout = undefined;
      expect(outcome(malformed)).toEqual({ state: "failed", code: "MALFORMED_GIT_OUTPUT" });
    }),
    TIMEOUT_MS,
  );
});

// T099, plan.md D3: the ref check and the log read start together. An absent ref discards the log read, whatever its exit code.
describe("parallel ref check and log read (T099, plan.md D3)", () => {
  const target = async (service: Service, repo: string) => {
    const { repositoryId } = await service.register(repo);
    return { repositoryId, repositoryGeneration: (await readOk(service, repositoryId)).generation };
  };

  caseTest("T099", "the log -g request exists at the exit of show-ref --exists refs/stash, and the list equals git stash list", SHELL, () =>
    withService({ name: "t099-parallel" }, async (service) => {
      const { repo } = stashed("parallel");
      const envelope = await target(service, repo);
      const from = service.runner.calls.length;
      // This exit barrier holds no call. At each ref check exit, it records the count of log -g requests.
      const atExit: number[] = [];
      const release = service.runner.holdExit((call) => {
        if (isStashCheck(call.arguments)) atExit.push(service.runner.calls.slice(from).filter((c) => isReflogRead(c.arguments)).length);
        return false;
      });
      const list = listed(await service.request<StashList>("readStashes", {}, envelope).finally(release));
      expect({ atExit, rows: rowsOf(list.entries) }).toEqual({ atExit: [1], rows: oracleRows(repo) });
    }),
    TIMEOUT_MS,
  );

  caseTest("T099", "show-ref --exists refs/stash exit 2 gives the empty complete list and discards a log -g read that exits 0 with one entry", SHELL, () =>
    withService({ name: "t099-discard" }, async (service) => {
      const { repo } = stashed("discard");
      const envelope = await target(service, repo);
      const from = service.runner.calls.length;
      service.runner.inject.exit = (c) => (isStashCheck(c.arguments) ? 2 : undefined);
      const response = await service.request<StashList>("readStashes", {}, envelope).finally(() => void (service.runner.inject.exit = undefined));
      const list = listed(response);
      const logs = service.runner.calls.slice(from).filter((c) => isReflogRead(c.arguments));
      expect({ entries: list.entries, complete: list.complete, logs: logs.map((c) => c.exit?.exitCode), oracle: oracleRows(repo).length }).toEqual({ entries: [], complete: true, logs: [0], oracle: 1 });
    }),
    TIMEOUT_MS,
  );

  // 001 contract §5 "Deadline outcomes": the log read at its deadline closes the operation Job, so the ref check ends with exit code null and no deadline.
  caseTest("T099", "readStashes gives DEADLINE when log -g expires and the Job close ends show-ref --exists refs/stash", SHELL, () =>
    withService({ name: "t099-deadline" }, async (service) => {
      const { repo } = stashed("deadline");
      const envelope = await target(service, repo);
      const from = service.runner.calls.length;
      const release = siblingDeadline(service, (c) => isReflogRead(c.arguments), (c) => isStashCheck(c.arguments));
      const response = await service.request("readStashes", {}, envelope).finally(release);
      const exits = service.runner.calls
        .slice(from)
        .filter((c) => isReflogRead(c.arguments) || isStashCheck(c.arguments))
        .map(({ exit }) => exit?.deadline ?? (exit?.exitCode === null ? "closed" : String(exit?.exitCode)));
      expect({ exits: exits.toSorted(), ...outcome(response) }).toEqual({ exits: ["closed", "deadline"], state: "failed", code: "DEADLINE" });
    }),
    TIMEOUT_MS,
  );
});

// T100, contract Δ7 and 001 contract §7 "Shared listing": `readStashes` reuses the listing of a `readWorkspace` of its generation after the tuple recheck.
describe("shared trust listing (T100, contract Δ7)", () => {
  // The two Git processes of one own trust listing (001 contract §7 "Hook registrations").
  const isListing = (args: readonly string[]) => [configListArgs(), hooksPathArgs()].some((l) => l.length === args.length && l.every((a, i) => a === args[i]));

  caseTest("T100", "readStashes reuses the listing of a readWorkspace of its generation and runs only the two list reads; a configuration edit after that read, or a listing of an older generation, makes it list itself", SHELL, () =>
    withService({ name: "t100-shared" }, async (service) => {
      const { repo } = stashed("shared");
      const { repositoryId } = await service.register(repo);
      // The first read after registration records no listing (001 contract §7 "Shared listing").
      await readOk(service, repositoryId);
      const read = async (repositoryGeneration: number) => {
        const from = service.runner.calls.length;
        const facts = service.runner.fileFactCalls.length;
        const list = listed(await service.request<StashList>("readStashes", {}, { repositoryId, repositoryGeneration }));
        expect(rowsOf(list.entries)).toEqual(oracleRows(repo));
        const calls = service.runner.calls.slice(from);
        return { listing: calls.filter((c) => isListing(c.arguments)).length, processes: calls.length, fileFacts: service.runner.fileFactCalls.length - facts };
      };
      const shared = await read((await readOk(service, repositoryId)).generation);
      const before = (await readOk(service, repositoryId)).generation;
      git(repo, ["config", "t100.note", "edited"]);
      const edited = await read(before);
      const owner = (await readOk(service, repositoryId)).generation;
      writeFileSync(join(repo, "f.txt"), "3\n");
      // This listing belongs to the request generation. The working change gives the result a newer one.
      const later = await service.readWorkspace(repositoryId, { refresh: false, check: "full" }, owner);
      expect(outcome(later)).toEqual(SUCCEEDED);
      expect(later.result!.generation).toBeGreaterThan(owner);
      const older = await read(later.result!.generation);
      console.log(`OBSERVATION T100: readStashes fileFacts requests shared=${shared.fileFacts} edited=${edited.fileFacts} older=${older.fileFacts}`);
      const counts = (r: { listing: number; processes: number }) => ({ listing: r.listing, processes: r.processes });
      expect({ shared: counts(shared), edited: counts(edited), older: counts(older) }).toEqual({ shared: { listing: 0, processes: 2 }, edited: { listing: 2, processes: 4 }, older: { listing: 2, processes: 4 } });
    }),
    TIMEOUT_MS,
  );

  // Contract Δ2: the `reads` gate decides on the shared listing before the first list process. A revoke keeps the slot and the generation.
  caseTest("T100", "after revokeTrust, readStashes on the shared listing of its generation gives TRUST_REQUIRED and starts no listing, show-ref, or log -g process", SHELL, () =>
    withService({ name: "t100-gate" }, async (service) => {
      const { repo } = stashed("gate");
      git(repo, ["config", "filter.t100.clean", "t100-never-runs"]);
      const { repositoryId } = await service.register(repo);
      await service.readTrust(repositoryId);
      const approved = await service.approveTrust(repositoryId);
      expect(approved.state).toBe("succeeded");
      // The first read after registration records no listing (001 contract §7 "Shared listing").
      await readOk(service, repositoryId);
      const generation = (await readOk(service, repositoryId)).generation;
      expect((await service.revokeTrust(repositoryId, approved.result!.trustId)).state).toBe("succeeded");
      const from = service.runner.calls.length;
      const response = await service.request("readStashes", {}, { repositoryId, repositoryGeneration: generation });
      const calls = service.runner.calls.slice(from);
      const count = (match: (args: readonly string[]) => boolean) => calls.filter((c) => match(c.arguments)).length;
      expect({ ...outcome(response), listing: count(isListing), checks: count(isStashCheck), logs: count(isReflogRead) }).toEqual({ state: "failed", code: "TRUST_REQUIRED", listing: 0, checks: 0, logs: 0 });
    }),
    TIMEOUT_MS,
  );
});

// Plan.md D3 byte bound and data-model §2: either bound refuses the whole list.
describe("byte bounds (plan.md D3, data-model §2)", () => {
  caseTest(TASK, "a log -g output of STASH_LISTING_BYTES + 1 bytes gives OUTPUT_LIMIT reason STASH_LISTING_BYTES", SHELL, () =>
    withService({ name: "t028-bytes" }, async (service) => {
      const { repo } = stashed("bytes");
      service.runner.inject.stdout = (c) => (isReflogRead(c.arguments) ? new Uint8Array(STASH_LISTING_BYTES + 1).fill(0x61) : undefined);
      limited((await readStashes(service, repo)).response, "STASH_LISTING_BYTES");
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a log -g output of exactly STASH_LISTING_BYTES bytes is no OUTPUT_LIMIT: filler bytes give MALFORMED_GIT_OUTPUT", SHELL, () =>
    withService({ name: "t028-bytes-exact" }, async (service) => {
      const { repo } = stashed("bytes-exact");
      service.runner.inject.stdout = (c) => (isReflogRead(c.arguments) ? new Uint8Array(STASH_LISTING_BYTES).fill(0x61) : undefined);
      expect(outcome((await readStashes(service, repo)).response)).toEqual({ state: "failed", code: "MALFORMED_GIT_OUTPUT" });
    }),
    TIMEOUT_MS,
  );

  // 0x01 is valid UTF-8 and JSON writes it as `\u0001`, so about 2 MiB of output encode to about 12 MiB.
  caseTest(TASK, "a %gs of STASH_LISTING_BYTES / 4 bytes 0x01 gives OUTPUT_LIMIT reason STASH_LISTING_BYTES from the encoded result", SHELL, () =>
    withService({ name: "t028-encoded" }, async (service) => {
      const { repo, h, w, i } = stashed("encoded");
      const record = [w, "refs/stash@{0}", "stash@{0}", "\x01".repeat(STASH_LISTING_BYTES / 4), "1700000000", `${h} ${i}`, "A U Thor", "a@example.com"].map((f) => `${f}\0`).join("");
      const bytes = Buffer.from(record, "latin1");
      expect(bytes.length).toBeLessThan(STASH_LISTING_BYTES);
      service.runner.inject.stdout = (c) => (isReflogRead(c.arguments) ? bytes : undefined);
      limited((await readStashes(service, repo)).response, "STASH_LISTING_BYTES");
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "diagnostic output of UNEXPECTED_DIAGNOSTIC_BYTES_PER_OPERATION bytes on the log -g call gives OUTPUT_LIMIT with that reason", SHELL, () =>
    withService({ name: "t028-diagnostic" }, async (service) => {
      const { repo } = stashed("diagnostic");
      service.runner.inject.stderr = (c) => (isReflogRead(c.arguments) ? new Uint8Array(UNEXPECTED_DIAGNOSTIC_BYTES_PER_OPERATION) : undefined);
      limited((await readStashes(service, repo)).response, "UNEXPECTED_DIAGNOSTIC_BYTES_PER_OPERATION");
    }),
    TIMEOUT_MS,
  );
});
