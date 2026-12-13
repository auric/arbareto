// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T021 (SC-006): "Open this version" (plan.md D6). The copy equals Git's own `cat-file --filters --path=<p> <blob>` output byte for byte.
// The shell double opens nothing. It records the `shellOpen` frame, so the case reads the copy at the path that the service sent.

import { describe, expect } from "bun:test";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { OpenFileResult } from "../../src/contracts/envelope";
import { printOrigin } from "../origin";
import { g, injectFault, listingOf, outcome, TIMEOUT_MS, tools, trusted, viewOf, withTools, type Listed } from "./file-tools-harness";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { commit, init, readOk, text } from "./history-revert-harness";
import { caseTest, type Capability, type Service } from "./service-harness";

printOrigin("../../src/git-service/file-tools.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T021";
const SHELL: Capability[] = ["shell-double"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const fileIdOf = (l: Listed, bytes: Uint8Array) => {
  const f = l.files.find((x) => x.pathBytes === Buffer.from(bytes).toString("base64"));
  if (f === undefined) throw new Error("no listing file");
  return f.fileId;
};
const openVersion = async (service: Service, repositoryId: string, l: Listed, path: string | Uint8Array, verb = "open") => {
  const r = await service.request("openFile", { repositoryId, source: { changesId: l.changesId, fileId: fileIdOf(l, typeof path === "string" ? Buffer.from(path) : path) }, version: "revision", verb });
  if (r.result !== undefined) expect(OpenFileResult.safeParse(r.result).success).toBe(true);
  return r;
};
const lastOpen = (service: Service) => service.runner.frames.filter((f) => f.type === "shellOpen").at(-1) as { path: string; verb: string; repositoryId?: string } | undefined;
const filesBelow = (dir: string): string[] => readdirSync(dir, { recursive: true }).map(String).filter((p) => statSync(join(dir, p)).isFile());

describe("revision copies (plan.md D6, SC-006)", () => {
  caseTest(TASK, "the copy bytes equal cat-file --filters with core.autocrlf=true, eol=crlf, and a smudge filter, at revisions/<sessionId>/<uuid>/<name>", SHELL, async () => {
    const t = tools("copy");
    const repo = init("f013-copy");
    const c2 = commit(repo, { ".gitattributes": "*.crlf eol=crlf\n*.flt filter=x\n", "a.txt": "line one\nline two\n", "b.crlf": "x\ny\n", "c.flt": "smudge me\n" }, "c1");
    g(repo, ["config", "core.autocrlf", "true"]);
    g(repo, ["config", "filter.x.smudge", "tr a-z A-Z"]);
    const revisionsFolder = fixtureDir("f013-copy-revisions");
    await withTools(
      "copy",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        await trusted(service, v.repositoryId, "open");
        const l = await listingOf(service, v, c2);
        for (const [path, verb] of [
          ["a.txt", "open"],
          ["b.crlf", "openWith"],
          ["c.flt", "open"],
        ] as const) {
          const r = await openVersion(service, v.repositoryId, l, path, verb);
          expect({ path, ...outcome(r) }).toEqual({ path, state: "succeeded", code: undefined, result: undefined });
          const frame = lastOpen(service)!;
          const parts = relative(revisionsFolder, frame.path).split(sep);
          expect({ path, verb: frame.verb, repositoryId: frame.repositoryId, session: parts[0], uuid: UUID.test(parts[1] ?? ""), name: parts[2], depth: parts.length }).toEqual({
            path,
            verb,
            repositoryId: undefined,
            session: service.sessionId,
            uuid: true,
            name: path,
            depth: 3,
          });
          const blob = text(repo, ["rev-parse", `${c2}:${path}`]).trim();
          const oracle = g(repo, ["cat-file", "--filters", `--path=${path}`, blob]);
          expect({ path, equal: Buffer.compare(readFileSync(frame.path), oracle) === 0, size: oracle.length }).toEqual({ path, equal: true, size: oracle.length });
        }
        expect(readFileSync(lastOpen(service)!.path, "utf8")).toContain("SMUDGE ME");
        // FR-004: the service log holds no file content.
        expect(JSON.stringify(service.log()).includes("SMUDGE ME")).toBe(false);
      },
      { revisionsFolder },
    );
  }, TIMEOUT_MS);

  // T099 (spec FR-061): a read-only tool reads the blob of a stash entry listing.
  caseTest("T099", "Open this version on a stash entry listing copies the stash entry blob, not the HEAD blob", SHELL, async () => {
    const t = tools("stash");
    const repo = init("f013-stash-copy");
    commit(repo, { "f.txt": "base\n" }, "c1");
    writeFileSync(join(repo, "f.txt"), "stashed\n");
    g(repo, ["stash", "push", "-q", "-m", "entry"]);
    const w = text(repo, ["rev-parse", "refs/stash"]).trim();
    const stashBlob = text(repo, ["rev-parse", `${w}:f.txt`]).trim();
    expect(stashBlob).not.toBe(text(repo, ["rev-parse", "HEAD:f.txt"]).trim());
    const revisionsFolder = fixtureDir("f013-stash-copy-revisions");
    await withTools(
      "stash",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        await trusted(service, v.repositoryId, "open");
        const target = { repositoryId: v.repositoryId, repositoryGeneration: (await readOk(service, v.repositoryId)).generation };
        const listed = await service.request<{ views: { working: string } }>("readStashes", {}, target);
        expect({ state: listed.state, code: listed.code }).toEqual({ state: "succeeded", code: undefined });
        const stash = await service.request<Listed>("readCommitChanges", { viewId: listed.result!.views.working, oid: w, parent: 0 }, target);
        expect({ state: stash.state, code: stash.code }).toEqual({ state: "succeeded", code: undefined });
        expect(outcome(await openVersion(service, v.repositoryId, stash.result!, "f.txt"))).toEqual({ state: "succeeded", code: undefined, result: undefined });
        const oracle = g(repo, ["cat-file", "--filters", "--path=f.txt", stashBlob]);
        expect(Buffer.compare(readFileSync(lastOpen(service)!.path), oracle)).toBe(0);
      },
      { revisionsFolder },
    );
  }, TIMEOUT_MS);

  caseTest(TASK, "a blob above REVISION_FILE_BYTES (test override) gives OUTPUT_LIMIT and leaves no file", SHELL, async () => {
    const t = tools("limit");
    const repo = init("f013-limit");
    const c1 = commit(repo, { "big.txt": "x".repeat(4096), "small.txt": "y".repeat(1024) }, "c1");
    const revisionsFolder = fixtureDir("f013-limit-revisions");
    await withTools(
      "limit",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        await trusted(service, v.repositoryId, "open");
        const l = await listingOf(service, v, c1);
        const before = service.runner.frames.length;
        expect(outcome(await openVersion(service, v.repositoryId, l, "big.txt"))).toEqual({ state: "failed", code: "OUTPUT_LIMIT", result: undefined });
        expect({ opens: service.runner.frames.slice(before).filter((f) => f.type === "shellOpen").length, files: filesBelow(revisionsFolder) }).toEqual({ opens: 0, files: [] });
        // The bound admits a file of exactly that size.
        expect(outcome(await openVersion(service, v.repositoryId, l, "small.txt"))).toEqual({ state: "succeeded", code: undefined, result: undefined });
      },
      { revisionsFolder, fileToolLimits: { revisionFileBytes: 1024 } },
    );
  }, TIMEOUT_MS);

  // Contract Δ7: a shell refusal and a failed shell call end `failed` with WORKBENCH_UNAVAILABLE; a canceled dialog ends `canceled` with no value.
  caseTest(TASK, "the shellOpen replies refused, absent, failed, and canceled reach the openFile result", SHELL, async () => {
    const t = tools("replies");
    const repo = init("f013-replies");
    const c1 = commit(repo, { "a.txt": "a\n" }, "c1");
    await withTools(
      "replies",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        await trusted(service, v.repositoryId, "open");
        const l = await listingOf(service, v, c1);
        const failedWith = (result: object) => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result });
        for (const [reply, expected] of [
          [{ result: "refused", reason: "dangerous" }, failedWith({ reason: "dangerous" })],
          [{ result: "refused", reason: "link" }, failedWith({ reason: "link" })],
          [{ result: "absent" }, failedWith({ reason: "absent" })],
          [{ result: "failed", hresult: 0x80070005 }, failedWith({ hresult: 0x80070005 })],
          [{ result: "canceled" }, { state: "canceled", code: "CANCELED", result: undefined }],
        ] as const) {
          service.runner.inject.shellOpen = () => reply;
          for (const version of ["working", "revision"] as const) {
            const r = await service.request("openFile", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileId: fileIdOf(l, Buffer.from("a.txt")) }, version, verb: "open" });
            expect({ reply, version, ...outcome(r), valid: r.result === undefined || OpenFileResult.safeParse(r.result).success }).toEqual({ reply, version, ...expected, valid: true });
          }
        }
        service.runner.inject.shellOpen = null;
      },
      { revisionsFolder: fixtureDir("f013-replies-revisions") },
    );
  }, TIMEOUT_MS);

  caseTest(TASK, "deleted, submodule, and link rows refuse; a name that is no strict UTF-8, or no native component, refuses name", SHELL, async () => {
    const t = tools("rows");
    const repo = init("f013-rows", [["core.symlinks", "false"]]);
    const c1 = commit(repo, { "gone.txt": "gone\n", "keep.txt": "keep\n" }, "c1");
    const blob = g(repo, ["hash-object", "-w", "--no-filters", "--stdin"], "content\n").toString("utf8").trim();
    const bad = Buffer.concat([Buffer.from("bad-"), Uint8Array.of(0xff), Buffer.from(".txt")]);
    const long = `${"n".repeat(252)}.txt`;
    const lines = [`160000 ${c1}\ts`, `120000 ${blob}\tl`, `100644 ${blob}\t${long}`, ...(process.platform === "win32" ? [`100644 ${blob}\tCON.txt`] : [])];
    g(repo, ["-c", "core.protectNTFS=false", "update-index", "--index-info"], Buffer.concat([...lines.map((line) => Buffer.from(`${line}\n`)), Buffer.from(`100644 ${blob}\t`), bad, Buffer.from("\n")]));
    g(repo, ["update-index", "--force-remove", "gone.txt"]);
    g(repo, ["-c", "core.protectNTFS=false", "commit", "-q", "--no-verify", "-m", "c2"]);
    const c2 = text(repo, ["rev-parse", "HEAD"]).trim();
    await withTools(
      "rows",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        await trusted(service, v.repositoryId, "open");
        const l = await listingOf(service, v, c2);
        const refusal = (reason: string) => ({ state: "rejected", code: "WORKBENCH_UNAVAILABLE", result: { reason } });
        const cases: [string | Uint8Array, string][] = [
          ["gone.txt", "deleted"],
          ["s", "submodule"],
          ["l", "link"],
          [bad, "name"],
          [long, "name"],
          ...(process.platform === "win32" ? ([["CON.txt", "name"]] as [string, string][]) : []),
        ];
        for (const [path, reason] of cases) expect({ path: String(path), ...outcome(await openVersion(service, v.repositoryId, l, path)) }).toEqual({ path: String(path), ...refusal(reason) });
        expect(service.runner.calls.filter((c) => c.arguments.includes("cat-file")).length).toBe(0);
      },
      { revisionsFolder: fixtureDir("f013-rows-revisions") },
    );
  }, TIMEOUT_MS);

  // Contract Δ7: a listing path with a component that fails the channel `Component` schema refuses before any shell frame.
  caseTest(TASK, "a crafted tree entry a\\..\\..\\y.exe refuses UNKNOWN_TARGET path for Open working file and for reveal, with no shellOpen and no reveal frame", SHELL, async () => {
    const t = tools("crafted");
    const repo = init("f013-crafted");
    const c1 = commit(repo, { "a.txt": "a\n" }, "c1");
    const blob = g(repo, ["hash-object", "-w", "--no-filters", "--stdin"], "x\n").toString("utf8").trim();
    const crafted = "a\\..\\..\\y.exe";
    const tree = g(repo, ["mktree"], `100644 blob ${blob}\t${crafted}\n`).toString("utf8").trim();
    const c2 = g(repo, ["commit-tree", tree, "-p", c1, "-m", "c2"]).toString("utf8").trim();
    g(repo, ["update-ref", "refs/heads/crafted", c2]);
    await withTools(
      "crafted",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        await trusted(service, v.repositoryId, "open");
        const l = await listingOf(service, v, c2);
        const fileId = fileIdOf(l, Buffer.from(crafted));
        const before = service.runner.frames.length;
        const open = await service.request("openFile", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileId }, version: "working", verb: "open" });
        const reveal = await service.request("revealPath", { repositoryId: v.repositoryId, source: { changesId: l.changesId, fileId } });
        expect({ open: outcome(open), reveal: outcome(reveal) }).toEqual({
          open: { state: "rejected", code: "UNKNOWN_TARGET", result: { reason: "path" } },
          reveal: { state: "rejected", code: "UNKNOWN_TARGET", result: { reason: "path" } },
        });
        expect(service.runner.frames.slice(before).filter((f) => f.type === "shellOpen" || f.type === "reveal")).toEqual([]);
      },
      { revisionsFolder: fixtureDir("f013-crafted-revisions") },
    );
  }, TIMEOUT_MS);

  // Contract Δ7: a local write failure gives WORKBENCH_UNAVAILABLE with the REPLACE_ERRORS code of its errno, never GIT_FAILED.
  caseTest(TASK, "a revisions folder below a regular file (ENOTDIR) gives WORKBENCH_UNAVAILABLE {error: other-error} and no shellOpen", SHELL, async () => {
    const t = tools("local-write");
    const repo = init("f013-local-write");
    const c1 = commit(repo, { "a.txt": "a\n" }, "c1");
    const blocker = join(fixtureDir("f013-local-write-blocker"), "file");
    writeFileSync(blocker, "");
    await withTools(
      "local-write",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        await trusted(service, v.repositoryId, "open");
        const l = await listingOf(service, v, c1);
        const before = service.runner.frames.length;
        expect(outcome(await openVersion(service, v.repositoryId, l, "a.txt"))).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { error: "other-error" } });
        expect(service.runner.frames.slice(before).filter((f) => f.type === "shellOpen")).toEqual([]);
      },
      { revisionsFolder: join(blocker, "revisions") },
    );
  }, TIMEOUT_MS);

  // Contract Δ7: a write fault of the revision copy gives WORKBENCH_UNAVAILABLE {error}, sends no shellOpen, and leaves no copy.
  caseTest(TASK, "an injected ENOSPC write fault of the revision copy gives WORKBENCH_UNAVAILABLE {error: disk-full}, no shellOpen, and no copy left", SHELL, async () => {
    const t = tools("write-fault");
    const repo = init("f013-write-fault");
    const c1 = commit(repo, { "a.txt": "a\n" }, "c1");
    const revisionsFolder = fixtureDir("f013-write-fault-revisions");
    await withTools(
      "write-fault",
      t,
      async (service) => {
        const v = await viewOf(service, repo);
        await trusted(service, v.repositoryId, "open");
        const l = await listingOf(service, v, c1);
        const before = service.runner.frames.length;
        const restore = injectFault(revisionsFolder, "spool-write");
        let r;
        try {
          r = await openVersion(service, v.repositoryId, l, "a.txt");
        } finally {
          restore();
        }
        expect({ ...outcome(r), opens: service.runner.frames.slice(before).filter((f) => f.type === "shellOpen").length, left: filesBelow(revisionsFolder) }).toEqual({
          state: "failed",
          code: "WORKBENCH_UNAVAILABLE",
          result: { error: "disk-full" },
          opens: 0,
          left: [],
        });
      },
      { revisionsFolder },
    );
  }, TIMEOUT_MS);
});
