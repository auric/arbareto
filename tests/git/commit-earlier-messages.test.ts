// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T020: `readEarlierMessages` (contract Δ5, plan.md D6, research.md R5, FR-017 to FR-021).
// Oracle: an independent `git log` read and the FR-017 rules in this file. Control mutation: compare emails case-insensitively.

import { describe, expect } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COMMIT_MESSAGE_BYTES } from "../../src/contracts/limits";
import { buildRepo, oid, printOrigins, read, SHELL } from "./commit-options-harness";
import { FIXED_IDENTITY, fixtureDir, serviceEnv, useFixtureRoot } from "./fixture-root";
import { git, gitText, outcome, readOk, SUCCEEDED, TIMEOUT_MS, until, withService } from "./hunk-harness";
import { caseTest, type Service, type ServiceResponse } from "./service-harness";

printOrigins();
useFixtureRoot();

const TASK = "T020";
type Earlier = { state: string; entries: { oid: string; text: string }[]; scanned: number; partial: boolean; excluded: number; keys?: string[] };

async function earlier(service: Service, repo: string): Promise<ServiceResponse<Earlier>> {
  const { repositoryId } = await service.register(repo);
  const ws = await readOk(service, repositoryId);
  return read<Earlier>(service, "readEarlierMessages", repositoryId, ws.generation);
}

// An empty commit with `message` by `email`. `--cleanup=verbatim` keeps the message bytes.
function commitAs(repo: string, message: string, email: string = FIXED_IDENTITY.email): void {
  git(repo, ["commit", "-q", "--no-verify", "--allow-empty", "--cleanup=verbatim", "--file=-"], { input: Buffer.from(message), env: { GIT_AUTHOR_EMAIL: email } });
}

// FR-017 on an independent `git log` read: own email bytes, newest first, each text once, at most 30, of the newest 500 commits.
function expected(repo: string, email: string): { oid: string; text: string }[] {
  const out = git(repo, ["log", "-z", "--max-count=500", "--format=%H%x00%ae%x00%B", "HEAD", "--"]).toString("utf8").split("\0");
  const entries: { oid: string; text: string }[] = [];
  for (let i = 0; i + 2 < out.length; i += 3) {
    if (out[i + 1] !== email || entries.some((e) => e.text === out[i + 2]) || entries.length === 30) continue;
    entries.push({ oid: out[i]!, text: out[i + 2]! });
  }
  return entries;
}

describe("readEarlierMessages (FR-017 to FR-021)", () => {
  caseTest(TASK, "two authors, a case-only email difference, duplicate texts, and 31 own messages: own exact email only, each text once, newest first, at most 30", SHELL, () =>
    withService({ name: "t020-list" }, async (service) => {
      const repo = buildRepo("t020-list", false);
      // The other authors and the duplicates are the newest commits, so the 30-entry cap cannot hide them.
      for (let i = 0; i < 31; i++) commitAs(repo, `own ${i}\n\nbody ${i}\n`);
      commitAs(repo, "duplicate\n");
      commitAs(repo, "duplicate\n");
      commitAs(repo, "other author\n", "other@example.invalid");
      commitAs(repo, "case only\n", FIXED_IDENTITY.email.toUpperCase());
      const response = await earlier(service, repo);
      expect(outcome(response)).toEqual(SUCCEEDED);
      const r = response.result!;
      expect(r.entries).toEqual(expected(repo, FIXED_IDENTITY.email));
      expect({ state: r.state, count: r.entries.length, scanned: r.scanned, partial: r.partial, excluded: r.excluded }).toEqual({ state: "listed", count: 30, scanned: 37, partial: false, excluded: 0 });
      expect(r.entries.some((e) => e.text === "case only\n" || e.text === "other author\n")).toBe(false);
      expect(r.entries.filter((e) => e.text === "duplicate\n").length).toBe(1);
    }), TIMEOUT_MS);

  caseTest(TASK, "501 commits: the read scans 500", SHELL, () =>
    withService({ name: "t020-501" }, async (service) => {
      const repo = buildRepo("t020-501", false);
      // `fast-import` writes 499 more commits in one process.
      const lines: string[] = [];
      for (let i = 0; i < 499; i++) lines.push(`commit refs/heads/main\ncommitter ${FIXED_IDENTITY.name} <${FIXED_IDENTITY.email}> 1767225600 +0000\ndata ${`m${i}\n`.length}\nm${i}\n${i === 0 ? `from ${oid(repo, "HEAD")}\n` : ""}`);
      git(repo, ["fast-import", "--quiet"], { input: Buffer.from(lines.join("\n")) });
      expect(gitText(repo, ["rev-list", "--count", "HEAD"]).trim()).toBe("501");
      const r = (await earlier(service, repo)).result!;
      expect({ scanned: r.scanned, entries: r.entries }).toEqual({ scanned: 500, entries: expected(repo, FIXED_IDENTITY.email) });
    }), TIMEOUT_MS);

  caseTest(TASK, "a NUL message shows the text that git log prints; a 64 KiB + 1 message and a message that is not UTF-8 count in excluded", SHELL, () =>
    withService({ name: "t020-forms" }, async (service) => {
      const repo = buildRepo("t020-forms", false);
      const head = oid(repo, "HEAD");
      const tree = oid(repo, "HEAD^{tree}");
      const raw = Buffer.concat([Buffer.from(`tree ${tree}\nparent ${head}\nauthor A <${FIXED_IDENTITY.email}> 1767225600 +0000\ncommitter A <${FIXED_IDENTITY.email}> 1767225600 +0000\n\nab`), Buffer.from([0]), Buffer.from("cd\n")]);
      const nul = gitText(repo, ["hash-object", "-t", "commit", "-w", "--literally", "--stdin"], { input: raw }).trim();
      git(repo, ["update-ref", "refs/heads/main", nul]);
      commitAs(repo, `${"x".repeat(COMMIT_MESSAGE_BYTES)}\n`);
      // `git commit` turns bytes that are no UTF-8 into UTF-8 (`commit.c` `verify_utf8`), so the object is written directly.
      const top = oid(repo, "HEAD");
      const bad = Buffer.concat([Buffer.from(`tree ${tree}\nparent ${top}\nauthor A <${FIXED_IDENTITY.email}> 1767225600 +0000\ncommitter A <${FIXED_IDENTITY.email}> 1767225600 +0000\n\nb`), Buffer.from([0xff, 0x0a])]);
      git(repo, ["update-ref", "refs/heads/main", gitText(repo, ["hash-object", "-t", "commit", "-w", "--literally", "--stdin"], { input: bad }).trim()]);
      const r = (await earlier(service, repo)).result!;
      const shown = git(repo, ["log", "-1", "--format=%B", nul]).toString("utf8").replace(/\n$/, "");
      expect({ excluded: r.excluded, entries: r.entries.map((e) => e.oid) }).toEqual({ excluded: 2, entries: [nul, oid(repo, "HEAD~3"), oid(repo, "HEAD~4")] });
      expect(r.entries[0]!.text).toBe(shown);
    }), TIMEOUT_MS);

  caseTest(TASK, "the 4 MiB bound gives partial with complete records only", SHELL, () =>
    withService({ name: "t020-bound" }, async (service) => {
      const repo = buildRepo("t020-bound", false);
      // 70 messages of 63 KiB each exceed 4 MiB. Each is unique, so the newest 30 fit.
      for (let i = 0; i < 70; i++) commitAs(repo, `${String(i).padStart(3, "0")}${"y".repeat(63 * 1024)}\n`);
      const r = (await earlier(service, repo)).result!;
      expect(r.partial).toBe(true);
      expect(r.scanned).toBeLessThan(72);
      expect(r.entries).toEqual(expected(repo, FIXED_IDENTITY.email).slice(0, r.entries.length));
      expect(r.entries.length).toBe(30);
    }), TIMEOUT_MS);

  caseTest(TASK, "contract Δ5: a broken field count, a missing NUL end, and a first field that is no object ID give MALFORMED_GIT_OUTPUT and no entries (test seam: the log output)", SHELL, () =>
    withService({ name: "t020-malformed" }, async (service) => {
      const repo = buildRepo("t020-malformed", false);
      const record = `${oid(repo, "HEAD")}\0${FIXED_IDENTITY.email}\0text\n\0`;
      let output = record;
      service.runner.inject.stdout = (call) => (call.arguments.includes("--format=%H%x00%ae%x00%B") ? Buffer.from(output) : undefined);
      // The intact record proves that the seam reaches the parser.
      expect((await earlier(service, repo)).result?.entries).toEqual([{ oid: oid(repo, "HEAD"), text: "text\n" }]);
      for (const [form, bytes] of [
        ["field count", `${record}${oid(repo, "HEAD~1")}\0${FIXED_IDENTITY.email}\0`],
        ["NUL end", record.slice(0, -1)],
        ["object ID", `${record}no-oid\0${FIXED_IDENTITY.email}\0text\0`],
      ] as const) {
        output = bytes;
        const r = await earlier(service, repo);
        expect({ form, ...outcome(r), entries: r.result?.entries }).toEqual({ form, state: "failed", code: "MALFORMED_GIT_OUTPUT", entries: undefined });
      }
    }), TIMEOUT_MS);

  caseTest(TASK, "an unborn branch gives unborn and runs no log", SHELL, () =>
    withService({ name: "t020-unborn" }, async (service) => {
      const repo = join(fixtureDir("t020-unborn"), "repo");
      mkdirSync(repo, { recursive: true });
      git(repo, ["init", "-q", "-b", "main"]);
      const from = service.runner.calls.length;
      const r = await earlier(service, repo);
      expect({ ...outcome(r), state: r.result?.state }).toEqual({ ...SUCCEEDED, state: "unborn" });
      expect(service.runner.calls.slice(from).some((c) => c.arguments.includes("log"))).toBe(false);
    }), TIMEOUT_MS);

  caseTest(TASK, "a missing author email gives noIdentity with user.email and runs no log", SHELL, async () => {
    const config = join(fixtureDir("t020-noident"), "no-email.gitconfig");
    writeFileSync(config, "[user]\n\tname = Only Name\n\tuseConfigOnly = true\n");
    await withService({ name: "t020-noident", environment: serviceEnv({ GIT_CONFIG_GLOBAL: config }) }, async (service) => {
      const repo = buildRepo("t020-noident", false);
      const r = await earlier(service, repo);
      expect({ ...outcome(r), state: r.result?.state, keys: r.result?.keys }).toEqual({ ...SUCCEEDED, state: "noIdentity", keys: ["user.email"] });
      expect(service.runner.calls.some((c) => c.arguments.includes("log"))).toBe(false);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "Cancel ends the log process and the read ends canceled", SHELL, () =>
    withService({ name: "t020-cancel" }, async (service) => {
      const repo = buildRepo("t020-cancel", false);
      const { repositoryId } = await service.register(repo);
      const ws = await readOk(service, repositoryId);
      const isLog = (call: { arguments: readonly string[] }) => call.arguments.includes("--format=%H%x00%ae%x00%B");
      const release = service.runner.holdStart(isLog);
      const requestId = service.send("readEarlierMessages", {}, { repositoryId, repositoryGeneration: ws.generation });
      try {
        await until(() => service.runner.calls.some(isLog), "held log");
        await service.cancel(await service.operationId(requestId));
      } finally {
        release();
      }
      const response = await service.response(requestId);
      expect(response.state).toBe("canceled");
      expect(service.runner.calls.find(isLog)!.exit?.exitCode ?? null).toBe(null);
    }), TIMEOUT_MS);
});
