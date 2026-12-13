// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T020 (SC-003): the trust classes `difftool` and `revision` and the trust action `open` of plan.md D4.
// A refused item starts no diff tool, runs no `cat-file`, and sends no `shellOpen`.

import { describe, expect } from "bun:test";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { g, historyTool, idOfPath, listingOf, opCalls, outcome, repoWithStubs, stubCalls, TIMEOUT_MS, toolCalls, tools, trusted, viewOf, withTools, type Tools } from "./file-tools-harness";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { commit, init } from "./history-revert-harness";
import { entryOf, readOk } from "./hunk-harness";
import { caseTest, type Capability, type Service } from "./service-harness";

printOrigin("../../src/git-service/trust.ts", import.meta.dir);
printOrigin("../../src/git-service/file-tools.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T020";
const SHELL: Capability[] = ["shell-double"];
const TRUST = (code: string) => ({ state: "failed", code, result: undefined });

const shellOpens = (service: Service) => service.runner.frames.filter((f) => f.type === "shellOpen");
const catFiles = (service: Service, operationId: string | undefined) => opCalls(service, operationId).filter((c) => c.arguments.includes("cat-file"));
const revisions = () => ({ revisionsFolder: fixtureDir(`f013-revisions-${crypto.randomUUID()}`) });

// The global lines of a usable stub tool.
const globalTool = (t: Tools) => `[diff]\n\ttool = stub\n[difftool "stub"]\n\tcmd = ${t.cmd("log").replaceAll("\\", "\\\\").replaceAll('"', '\\"')}\n`;

function twoCommits(name: string, t: Tools, local = true): { repo: string; c2: string } {
  const repo = local ? repoWithStubs(name, t) : init(`f013-${name}`);
  commit(repo, { "a.txt": "one\n" }, "c1");
  return { repo, c2: commit(repo, { "a.txt": "two\n" }, "c2") };
}

describe("trust class difftool (FR-016)", () => {
  caseTest(TASK, "a local tool command, diff.tool, smudge filter, core.fsmonitor, and diff.<x>.command ask; the same keys from the global file do not", SHELL, async () => {
    const cases: { label: string; local: [string, string][]; global: boolean }[] = [
      { label: "difftool.stub.cmd", local: [], global: false },
      { label: "diff.tool", local: [["diff.tool", "stub"]], global: true },
      { label: "filter.x.smudge", local: [["filter.x.smudge", "cat"]], global: true },
      { label: "core.fsmonitor", local: [["core.fsmonitor", "fsmonitor-hook"]], global: true },
      { label: "diff.x.command", local: [["diff.x.command", "cat"]], global: true },
    ];
    for (const c of cases) {
      const t = tools(`ask-${c.label}`);
      if (c.global) writeFileSync(t.global, globalTool(t));
      const { repo, c2 } = twoCommits(`ask-${c.label}`, t, !c.global);
      await withTools(`ask-${c.label}`, t, async (service) => {
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c2);
        for (const [key, value] of c.local) g(repo, ["config", key, value]);
        const r = await historyTool(service, v, l, ["a.txt"], "parent-commit");
        expect({ label: c.label, ...outcome(r), tools: toolCalls(service, r.operationId).length, log: stubCalls(t) }).toEqual({ label: c.label, ...TRUST("TRUST_REQUIRED"), tools: 0, log: [] });
      });
    }
    const t = tools("global-keys");
    const hook = join(t.dir, "fsmonitor.sh");
    writeFileSync(hook, "#!/bin/sh\nexit 1\n");
    writeFileSync(t.global, `${globalTool(t)}[filter "x"]\n\tsmudge = cat\n[diff "x"]\n\tcommand = cat\n[core]\n\tfsmonitor = ${hook.replaceAll("\\", "/")}\n`);
    const { repo, c2 } = twoCommits("global-keys", t, false);
    await withTools("global-keys", t, async (service) => {
      const v = await viewOf(service, repo);
      const r = await historyTool(service, v, await listingOf(service, v, c2), ["a.txt"], "parent-commit");
      expect({ ...outcome(r), calls: stubCalls(t).length }).toEqual({ state: "succeeded", code: undefined, result: { exits: [0] }, calls: 1 });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "valueShown lists diff.guitool, merge.guitool, difftool.<x>.cmd, and difftool.<x>.path", SHELL, async () => {
    const t = tools("value-shown");
    const { repo } = twoCommits("value-shown", t);
    g(repo, ["config", "diff.guitool", "stub"]);
    g(repo, ["config", "merge.guitool", "stub"]);
    g(repo, ["config", "difftool.stub.path", "/usr/bin/stub"]);
    await withTools("value-shown", t, async (service) => {
      const { repositoryId } = await service.register(repo);
      const read = await service.readTrust(repositoryId);
      const shown = (key: string) => read.result!.entries.find((e) => e.key === key)?.value;
      expect({ guitool: shown("diff.guitool"), mergeGuitool: shown("merge.guitool"), cmd: shown("difftool.stub.cmd"), path: shown("difftool.stub.path") }).toEqual({
        guitool: "stub",
        mergeGuitool: "stub",
        cmd: t.cmd("log"),
        path: "/usr/bin/stub",
      });
    });
  }, TIMEOUT_MS);
});

describe("trust class revision (FR-022, FR-031)", () => {
  caseTest(TASK, "Open this version in an untrusted repository with a local smudge filter gives one prompt that names the filter and the action open; a denial starts nothing", SHELL, async () => {
    const t = tools("revision-open");
    const { repo, c2 } = twoCommits("revision-open", t, false);
    g(repo, ["config", "filter.x.smudge", "cat"]);
    await withTools(
      "revision-open",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c2);
        const before = service.runner.frames.length;
        const r = await service.request("openFile", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileId: idOfPath(l, "a.txt") }, version: "revision", verb: "open" });
        expect({ ...outcome(r), catFiles: catFiles(service, r.operationId).length }).toEqual({ ...TRUST("TRUST_REQUIRED"), catFiles: 0 });
        service.runner.inject.confirmResult = "declined";
        const denied = await service.approveTrust(v.repositoryId, "open");
        expect(denied.state).toBe("canceled");
        const confirms = service.runner.frames.slice(before).filter((f) => f.type === "confirm") as { action?: string; details?: { filters: { names: unknown[] } } }[];
        expect(confirms.map((f) => ({ action: f.action, filters: f.details?.filters.names }))).toEqual([{ action: "open", filters: [{ driver: "x", scope: "local" }] }]);
        expect({ shellOpens: shellOpens(service).length, catFiles: service.runner.calls.filter((c) => c.arguments.includes("cat-file")).length }).toEqual({ shellOpens: 0, catFiles: 0 });
      },
      revisions(),
    );
  }, TIMEOUT_MS);

  caseTest(TASK, "Save as asks for class revision with a local smudge filter, and an untrusted repository without one does not ask", SHELL, async () => {
    const t = tools("revision-save");
    const { repo, c2 } = twoCommits("revision-save", t, false);
    const target = join(fixtureDir("f013-save-target"), "a.txt");
    await withTools(
      "revision-save",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c2);
        const payload = { repositoryId: v.repositoryId, changesId: l.changesId, fileIds: [idOfPath(l, "a.txt")], target };
        const plain = await service.request("saveFiles", payload);
        expect(outcome(plain)).toEqual({ state: "succeeded", code: undefined, result: { saved: 1 } });
        g(repo, ["config", "filter.x.smudge", "cat"]);
        const before = service.runner.frames.length;
        const smudged = await service.request("saveFiles", payload);
        expect({ ...outcome(smudged), saveOpens: service.runner.frames.slice(before).filter((f) => f.type === "saveOpen").length }).toEqual({ ...TRUST("TRUST_REQUIRED"), saveOpens: 0 });
      },
      revisions(),
    );
  }, TIMEOUT_MS);
});

describe("trust action open (FR-059)", () => {
  type Item = { label: string; payload: (ids: { changesId: string; fileId: number; entryId: string }) => object };
  const ITEMS: Item[] = [
    { label: "Open working file", payload: (i) => ({ source: { changesId: i.changesId, fileId: i.fileId }, version: "working", verb: "open" }) },
    { label: "Open working file with", payload: (i) => ({ source: { changesId: i.changesId, fileId: i.fileId }, version: "working", verb: "openWith" }) },
    { label: "Edit working file", payload: (i) => ({ source: { changesId: i.changesId, fileId: i.fileId }, version: "working", verb: "edit" }) },
    { label: "Open this version", payload: (i) => ({ source: { changesId: i.changesId, fileId: i.fileId }, version: "revision", verb: "open" }) },
    { label: "Open this version with", payload: (i) => ({ source: { changesId: i.changesId, fileId: i.fileId }, version: "revision", verb: "openWith" }) },
    { label: "Edit file", payload: (i) => ({ source: { entryId: i.entryId }, version: "working", verb: "edit" }) },
    { label: "Open file", payload: (i) => ({ source: { entryId: i.entryId }, version: "working", verb: "open" }) },
    { label: "Open file with", payload: (i) => ({ source: { entryId: i.entryId }, version: "working", verb: "openWith" }) },
  ];

  async function idsOf(service: Service, repo: string, c2: string) {
    const v = await viewOf(service, repo);
    const l = await listingOf(service, v, c2);
    const read = await readOk(service, v.repositoryId);
    return { v, ids: { changesId: l.changesId, fileId: idOfPath(l, "a.txt"), entryId: entryOf(read, "a.txt", "unstaged").entryId } };
  }

  async function each(service: Service, repositoryId: string, ids: { changesId: string; fileId: number; entryId: string }, expected: { state: string; code: string | undefined; result: unknown }, opens: number) {
    for (const item of ITEMS) {
      const before = shellOpens(service).length;
      const r = await service.request("openFile", { repositoryId, ...item.payload(ids) });
      expect({ item: item.label, ...outcome(r), shellOpens: shellOpens(service).length - before }).toEqual({ item: item.label, ...expected, shellOpens: opens });
    }
  }

  caseTest(TASK, "untrusted and changed ask; a stored and a session approval act without a prompt; an input-limited listing refuses", SHELL, async () => {
    const t = tools("open-states");
    const { repo, c2 } = twoCommits("open-states", t, false);
    writeFileSync(join(repo, "a.txt"), "working\n");
    await withTools(
      "open-states",
      t,
      async (service) => {
        const { v, ids } = await idsOf(service, repo, c2);
        await each(service, v.repositoryId, ids, TRUST("TRUST_REQUIRED"), 0);
        expect(service.runner.calls.filter((c) => c.arguments.includes("cat-file")).length).toBe(0);
        await trusted(service, v.repositoryId, "open");
        await each(service, v.repositoryId, ids, { state: "succeeded", code: undefined, result: undefined }, 1);
        // Contract §5 "Effective configuration/trust input": a listing above the bound never passes.
        appendFileSync(join(repo, ".git", "config"), `[x]\n\tbig = ${"a".repeat(4 * 1024 * 1024 + 1)}\n`);
        await each(service, v.repositoryId, ids, TRUST("TRUST_REQUIRED"), 0);
      },
      revisions(),
    );
    const t2 = tools("open-changed");
    const { repo: repo2, c2: c22 } = twoCommits("open-changed", t2, false);
    writeFileSync(join(repo2, "a.txt"), "working\n");
    await withTools(
      "open-session",
      t2,
      async (service) => {
        const { v, ids } = await idsOf(service, repo2, c22);
        service.runner.inject.trustStoreFails = true;
        const approved = await service.approveTrust(v.repositoryId, "open");
        expect((approved.result as { persistence?: string }).persistence).toBe("session");
        await each(service, v.repositoryId, ids, { state: "succeeded", code: undefined, result: undefined }, 1);
      },
      revisions(),
    );
    // Feature 004 plan.md D12 "State": a record of the worktree for another selected Git gives `changed`.
    const t3 = tools("open-changed-state");
    await withTools(
      "open-changed-state",
      t3,
      async (first) => {
        const { v } = await idsOf(first, repo2, c22);
        await trusted(first, v.repositoryId, "open");
        const stored = first.trustStore.records[0] as { gitSelectedPath: string };
        const store = { records: [{ ...stored, gitSelectedPath: `${stored.gitSelectedPath}.other` }] } as typeof first.trustStore;
        await withTools(
          "open-changed-state-2",
          t3,
          async (service) => {
            const { v: v2, ids } = await idsOf(service, repo2, c22);
            await each(service, v2.repositoryId, ids, TRUST("TRUST_CHANGED"), 0);
          },
          { trustStore: store, ...revisions() },
        );
      },
      revisions(),
    );
  }, TIMEOUT_MS);
});
