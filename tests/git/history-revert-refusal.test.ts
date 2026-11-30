// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 T019: the refusals of the revert direction in the plan.md D7 order (SC-006, spec FR-002, FR-003, FR-016, FR-019 to FR-021, FR-034, FR-036, FR-049 to FR-051).
// Each refusal leaves the index digest and every working byte unchanged (`refused` checks it). A refusal is asserted by its code and reason, never by a text.

import { describe, expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROFILE_TEXTS } from "../../src/git-service/hunk-publish";
import { observeHistory } from "../../src/git-service/history-revert";
import { namesOf, registerHistoryRun } from "../../src/git-service/revert";
import { windowsPathspecRefusal } from "../../src/contracts/pathspec-name";
import { OBJECT_MISSING_REMEDY } from "../../src/git-service/status";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot, WINDOWS_NAME, WINDOWS_PATH_NAMES } from "./fixture-root";
import { approve, subcommand, withService } from "./hunk-harness";
import { act, b64, blob, commit, fixture, g, gitPathOf, init, lines, listingOf, MIB, payloadOf, put, readOk, refused, review, text, TIMEOUT_MS, viewOf, visible, type Files, type HistoryAction } from "./history-revert-harness";
import { caseTest, type Capability, type Service } from "./service-harness";

for (const module of ["history-revert", "revert", "workbench-review", "commit-changes", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T019";
const SHELL: Capability[] = ["shell-double"];
const ACTION = "history-revert-files";
const LINES = "history-revert-lines";
const BASE = lines(20);
const C_TEXT = lines(20, { 5: "c five" });
const unavailableOf = (reason: string, path?: string) => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: path === undefined ? { reason } : { reason, files: [{ path: b64(path), reason }], more: 0 } });
const unsupportedOf = (reason: string, path: string) => ({ state: "failed", code: "UNSUPPORTED_COMPARISON", result: { reason, files: [{ path: b64(path), reason }], more: 0 } });
const calls = (service: Service, from = 0) => service.runner.calls.slice(from).map((c) => [...c.arguments]);
const ran = (service: Service, name: string, from = 0) => calls(service, from).some((a) => subcommand(a) === name);

async function refusedOf(service: Service, repo: string, c: string, paths: string[], action: HistoryAction = ACTION, line?: { hunk: number }) {
  const v = await viewOf(service, repo);
  return refused(service, v, repo, action, c, paths, line === undefined ? {} : { line });
}

describe("frame, snapshot, and repository refusals (plan.md D7 steps 1 to 6)", () => {
  caseTest(TASK, "an unfinished merge refuses OPERATION_IN_PROGRESS, and unmerged entries refuse CONFLICTED (spec FR-002)", SHELL, () =>
    withService({ name: "t019-merge" }, async (service) => {
      const { repo, c } = fixture("merging", { "f.txt": BASE, "u.txt": "u\n" }, { "f.txt": C_TEXT });
      g(repo, ["checkout", "-q", "-b", "side"]);
      commit(repo, { "u.txt": "side\n" });
      g(repo, ["checkout", "-q", "main"]);
      commit(repo, { "u.txt": "main\n" });
      g(repo, ["merge", "-q", "--no-commit", "--no-ff", "side"], undefined, [1]);
      expect(await refusedOf(service, repo, c, ["f.txt"])).toEqual({ state: "failed", code: "OPERATION_IN_PROGRESS", result: undefined });
      // Without MERGE_HEAD, the unmerged entries alone refuse.
      rmSync(gitPathOf(repo, "MERGE_HEAD"));
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["f.txt"])).toEqual({ state: "failed", code: "CONFLICTED", result: { unmerged: 1 } });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a shallow listing refuses shallow, before its file IDs (spec FR-004)", SHELL, () =>
    withService({ name: "t019-shallow" }, async (service) => {
      const origin = init("shallow-origin");
      commit(origin, { "f.txt": BASE });
      const c = commit(origin, { "f.txt": C_TEXT });
      g(origin, ["config", "uploadpack.allowFilter", "true"]);
      const root = fixtureDir(`t019-shallow-${crypto.randomUUID().slice(0, 8)}`);
      g(root, ["clone", "-q", "--no-local", "--depth", "1", `file://${origin.replaceAll("\\", "/")}`, "repo"]);
      const repo = join(root, "repo");
      const v = await viewOf(service, repo);
      const l = await listingOf(service, v, c);
      expect({ base: l.base.kind, files: l.files.length }).toEqual({ base: "shallow", files: 0 });
      const read = await readOk(service, v.repositoryId);
      const response = await review(service, v, { action: ACTION, changesId: l.changesId, fileIds: [0] }, read);
      expect({ state: response.state, code: response.code, result: response.result as unknown }).toEqual(unavailableOf("shallow"));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "merge.renormalize=true refuses merge-renormalize for action 1 and lines; action 2 stays available (spec FR-051)", SHELL, () =>
    withService({ name: "t019-renorm" }, async (service) => {
      const { repo, c } = fixture("renorm", { "f.txt": BASE }, { "f.txt": C_TEXT }, [], [["merge.renormalize", "true"]]);
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["f.txt"])).toEqual(unavailableOf("merge-renormalize"));
      expect(await refused(service, v, repo, LINES, c, ["f.txt"], { line: { hunk: 0 } })).toEqual(unavailableOf("merge-renormalize"));
      expect((await act(service, v, "history-reset-files", c, ["f.txt"])).ran.state).toBe("succeeded");
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "10,001 file IDs break the payload schema before any Git process (spec FR-034)", SHELL, () =>
    withService({ name: "t019-limit" }, async (service) => {
      const { repo, c } = fixture("limit", { "f.txt": BASE }, { "f.txt": C_TEXT });
      const v = await viewOf(service, repo);
      const l = await listingOf(service, v, c);
      const read = await readOk(service, v.repositoryId);
      const from = service.runner.calls.length;
      const response = await review(service, v, { action: ACTION, changesId: l.changesId, fileIds: Array.from({ length: 10_001 }, (_, i) => i) }, read);
      expect({ state: response.state, code: response.code }).toEqual({ state: "rejected", code: "INVALID_REQUEST" });
      expect(calls(service, from)).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a post-index-change hook and an executable core.fsmonitor give their profile refusals, and no marker file appears (spec FR-003)", SHELL, () =>
    withService({ name: "t019-programs" }, async (service) => {
      const hook = fixture("hook", { "f.txt": BASE }, { "f.txt": C_TEXT });
      const marker = join(fixtureDir(`t019-marker-${crypto.randomUUID().slice(0, 8)}`), "marker");
      chmodSync(writeAt(gitPathOf(hook.repo, "hooks"), "post-index-change", `#!/bin/sh\necho hook > '${marker.replaceAll("\\", "/")}'\n`), 0o755);
      expect(await refusedOf(service, hook.repo, hook.c, ["f.txt"])).toEqual({ state: "failed", code: "UNSUPPORTED_HUNK_PROFILE", result: { reason: "index-change-hook", remedy: { text: PROFILE_TEXTS["index-change-hook"] } } });
      expect(existsSync(marker)).toBe(false);
      // The approved snapshot reads run the monitor, so only the review counts: the marker goes right before it.
      const monitor = fixture("monitor", { "f.txt": BASE }, { "f.txt": C_TEXT });
      g(monitor.repo, ["config", "core.fsmonitor", `echo monitor > '${marker.replaceAll("\\", "/")}'; exit 1`]);
      const r = await service.register(monitor.repo);
      await approve(service, r.repositoryId);
      const v = await viewOf(service, monitor.repo);
      const l = await listingOf(service, v, monitor.c);
      const read = await readOk(service, v.repositoryId);
      rmSync(marker, { force: true });
      const response = await review(service, v, await payloadOf(service, v, ACTION, l, ["f.txt"], read), read);
      expect({ state: response.state, code: response.code, result: response.result as unknown }).toEqual({ state: "failed", code: "UNSUPPORTED_HUNK_PROFILE", result: { reason: "executable-monitor", remedy: { text: PROFILE_TEXTS["executable-monitor"] } } });
      expect(existsSync(marker)).toBe(false);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a pre-commit and a reference-transaction hook and a textconv driver run nowhere: the action completes, and no marker file appears (spec FR-003)", SHELL, () =>
    withService({ name: "t019-quiet" }, async (service) => {
      const marker = join(fixtureDir(`t019-quiet-${crypto.randomUUID().slice(0, 8)}`), "marker");
      const m = marker.replaceAll("\\", "/");
      const { repo, c } = fixture("quiet", { ".gitattributes": "*.txt diff=mark\n", "f.txt": BASE, "g.txt": BASE }, { "f.txt": C_TEXT, "g.txt": C_TEXT }, [], [["diff.mark.textconv", `sh -c 'echo textconv > "${m}"; cat "$1"' -`]]);
      for (const name of ["pre-commit", "reference-transaction", "post-checkout"]) chmodSync(writeAt(gitPathOf(repo, "hooks"), name, `#!/bin/sh\necho ${name} > '${m}'\n`), 0o755);
      const v = await viewOf(service, repo);
      expect((await act(service, v, ACTION, c, ["f.txt"])).ran.state).toBe("succeeded");
      expect((await act(service, v, "history-reset-files", c, ["g.txt"])).ran.state).toBe("succeeded");
      expect(existsSync(marker)).toBe(false);
    }),
    TIMEOUT_MS,
  );
});

const writeAt = (dir: string, name: string, content: string) => {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
};

describe("file refusals (plan.md D7 step 7)", () => {
  caseTest(TASK, "not-tracked, in-the-way, untracked, unstaged-changes, and a blocked rename back (data-model §5.1)", SHELL, () =>
    withService({ name: "t019-state" }, async (service) => {
      const { repo, c } = fixture("state", { "m.txt": BASE, "d.txt": "d\n", "old.txt": lines(12), "o2.txt": lines(14), "keep.txt": "k\n" }, { "m.txt": C_TEXT, "a.txt": "a\n", "d.txt": null, "old.txt": null, "new.txt": lines(12, { 3: "c3" }), "o2.txt": null, "n2.txt": lines(14, { 4: "c4" }) });
      g(repo, ["rm", "-q", "--cached", "m.txt", "a.txt"]);
      put(repo, { "d.txt": "in the way\n", "old.txt": "blocks the rename back\n", "n2.txt": lines(14, { 4: "c4", 10: "unstaged" }) });
      const v = await viewOf(service, repo);
      const expected = { "a.txt": "untracked", "d.txt": "in-the-way", "m.txt": "not-tracked", "n2.txt": "unstaged-changes", "new.txt": "in-the-way" };
      for (const [path, reason] of Object.entries(expected)) expect({ path, refusal: await refused(service, v, repo, ACTION, c, [path]) }).toEqual({ path, refusal: unavailableOf(reason, path === "new.txt" ? "old.txt" : path) });
    }),
    TIMEOUT_MS,
  );

  // 013 T097: an intent-to-add entry without its working file and without a HEAD file shows `.D`, as a deleted empty file of HEAD does.
  caseTest("T097", "an intent-to-add entry without its working file refuses index-flag for revert and reset; a deleted empty file of HEAD does not", SHELL, () =>
    withService({ name: "t097-ita-deleted" }, async (service) => {
      const { repo, c } = fixture("ita-deleted", { "z.txt": "z\n", "e.txt": "", "keep.txt": "k\n" }, { "z.txt": null, "e.txt": null });
      put(repo, { "z.txt": "z\n", "e.txt": "" });
      g(repo, ["--literal-pathspecs", "add", "-N", "--", "z.txt"]);
      g(repo, ["--literal-pathspecs", "add", "--", "e.txt"]);
      g(repo, ["commit", "-q", "--no-verify", "-m", "e"]);
      rmSync(join(repo, "z.txt"));
      rmSync(join(repo, "e.txt"));
      const fields = (path: string) => text(repo, ["status", "--porcelain=v2", "--no-renames", "--", path]).split(" ").slice(1, 8).join(" ");
      expect({ same: fields("z.txt") === fields("e.txt"), xy: fields("z.txt").slice(0, 2) }).toEqual({ same: true, xy: ".D" });
      const v = await viewOf(service, repo);
      for (const action of [ACTION, "history-reset-files"] as const) {
        expect({ action, refusal: await refused(service, v, repo, action, c, ["z.txt"]) }).toEqual({ action, refusal: unsupportedOf("index-flag", "z.txt") });
        const twin = (await refused(service, v, repo, action, c, ["e.txt"])).result as { reason?: string } | undefined;
        expect({ action, twin: twin?.reason === "index-flag" }).toEqual({ action, twin: false });
      }
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a nested .git in an existing parent folder refuses nested-repository; an index folder and file conflict refuses in-the-way (spec FR-036)", SHELL, () =>
    withService({ name: "t019-nested" }, async (service) => {
      const nested = fixture("nested", { "sub/x.txt": BASE, "keep.txt": "k\n" }, { "sub/x.txt": null }, [{ "sub/y.txt": "y\n" }]);
      g(join(nested.repo, "sub"), ["init", "-q"]);
      expect(await refusedOf(service, nested.repo, nested.c, ["sub/x.txt"])).toEqual(unavailableOf("nested-repository"));
      // The index holds the file `a`, and the disk lacks it, so only the index shows the conflict with the folder `a/`.
      const dirFile = fixture("dirfile", { "a/b.txt": BASE, "keep.txt": "k\n" }, { "a/b.txt": null });
      put(dirFile.repo, { a: null });
      commit(dirFile.repo, { a: "a file now\n" }, "later");
      rmSync(join(dirFile.repo, "a"));
      expect(await refusedOf(service, dirFile.repo, dirFile.c, ["a/b.txt"])).toEqual(unavailableOf("in-the-way", "a/b.txt"));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a name that differs only in letter case refuses path", [...SHELL, "windows-path-rules"], () =>
    withService({ name: "t019-case" }, async (service) => {
      const { repo, c } = fixture("case", { "Readme.txt": BASE, "keep.txt": "k\n" }, { "Readme.txt": null }, [{ "README.txt": "other\n" }]);
      expect(await refusedOf(service, repo, c, ["Readme.txt"])).toEqual(unsupportedOf("path", "Readme.txt"));
    }),
    TIMEOUT_MS,
  );

  caseTest("T071", "005 contract Δ3 Windows path names: a commit name with \\, a drive prefix, or a . or .. component refuses path for every file action, and no Git process or file call takes the name", [...SHELL, "windows-path-rules"], () =>
    withService({ name: "t071-names" }, async (service) => {
      const names = [...WINDOWS_PATH_NAMES, WINDOWS_NAME.dotDot, "..", WINDOWS_NAME.driveRelative];
      expect(names.map((n) => ({ n, refused: windowsPathspecRefusal(n), names: namesOf(Buffer.from(n)) }))).toEqual(names.map((n) => ({ n, refused: true, names: null })));
      const repo = init("win-names");
      const p = commit(repo, { "f.txt": BASE }, "P");
      const tree = (entries: [string, string][]) => g(repo, ["mktree", "-z"], entries.map(([n, oid]) => `100644 blob ${oid}\t${n}\0`).join("")).toString("utf8").trim();
      const commitOf = (t: string, parent: string) => text(repo, ["commit-tree", t, "-p", parent, "-m", "c"]).trim();
      const plain = blob(repo, "one\n");
      const c = commitOf(tree([["f.txt", blob(repo, C_TEXT)], ...names.map((n): [string, string] => [n, plain])]), p);
      // A rename from `sub\b` to `ren.txt`: the row path is valid, and its old path is not.
      const x = commitOf(tree([["f.txt", blob(repo, BASE)], [names[2]!, plain]]), p);
      const y = commitOf(tree([["f.txt", blob(repo, BASE)], ["ren.txt", plain]]), x);
      g(repo, ["update-ref", "refs/heads/names", c]);
      g(repo, ["update-ref", "refs/heads/renamed", y]);
      const v = await viewOf(service, repo);
      const touches = (name: string, from: number, facts: number) => ({
        git: service.runner.calls.slice(from).filter((call) => call.arguments.some((a) => a === name || a.endsWith(`=${name}`)) || (call.input !== undefined && Buffer.from(call.input).toString("utf8").split(/[\0\n]/).includes(name))).length,
        files: service.runner.fileFactCalls.slice(facts).filter((call) => call.files.some((f) => f.path.join("/") === name || f.path.includes(name))).length,
      });
      const review1 = async (oid: string, action: HistoryAction, path: string, checked: string) => {
        const l = await listingOf(service, v, oid);
        const read = await readOk(service, v.repositoryId);
        const payload = await payloadOf(service, v, action, l, [path], read);
        const [from, facts] = [service.runner.calls.length, service.runner.fileFactCalls.length];
        const response = await review(service, v, payload, read);
        return { action, path, refusal: { state: response.state, code: response.code, result: response.result }, ...touches(checked, from, facts) };
      };
      const actions: HistoryAction[] = ["history-revert-files", "history-cherry-pick-files", "history-reset-files", "history-reset-to-commit-files"];
      const before = visible(repo);
      const results: unknown[] = [];
      const expected: unknown[] = [];
      for (const action of actions) {
        for (const n of names) {
          results.push(await review1(c, action, n, n));
          expected.push({ action, path: n, refusal: unsupportedOf("path", n), git: 0, files: 0 });
        }
        results.push(await review1(y, action, "ren.txt", names[2]!));
        expected.push({ action, path: "ren.txt", refusal: unsupportedOf("path", "ren.txt"), git: 0, files: 0 });
      }
      expect(results).toEqual(expected);
      expect(visible(repo)).toEqual(before);
      // The plain row of the same commit reaches the plan.
      expect((await review1(c, "history-cherry-pick-files", "f.txt", "f.txt")).refusal.state).toBe("succeeded");
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "ident with unstaged changes refuses ident; working-tree-encoding refuses encoding; action 2 stays available (spec FR-014, FR-020)", SHELL, () =>
    withService({ name: "t019-ident" }, async (service) => {
      const { repo, c } = fixture("ident", { ".gitattributes": "i.txt ident\nw.txt working-tree-encoding=UTF-16LE\n", "i.txt": `$Id$\n${BASE}`, "w.txt": Buffer.from(BASE, "utf16le") }, { "i.txt": `$Id$\n${C_TEXT}`, "w.txt": Buffer.from(C_TEXT, "utf16le") });
      put(repo, { "i.txt": `$Id$\n${lines(20, { 5: "c five", 18: "edit" })}` });
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["i.txt"])).toEqual(unavailableOf("ident", "i.txt"));
      expect(await refused(service, v, repo, ACTION, c, ["w.txt"])).toEqual(unsupportedOf("encoding", "w.txt"));
      expect((await act(service, v, "history-reset-files", c, ["w.txt"])).ran.state).toBe("succeeded");
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "size: P, C, or the index blob above 1 MiB, and an unstaged working file above 1 MiB (spec FR-021)", SHELL, () =>
    withService({ name: "t019-size" }, async (service) => {
      const big = (edit: string) => `${"x".repeat(MIB)}\n${edit}\n`;
      const { repo, c } = fixture("size", { "p.txt": big("p"), "w.txt": BASE }, { "p.txt": big("c"), "w.txt": C_TEXT });
      put(repo, { "w.txt": `${C_TEXT}${"y".repeat(MIB)}\n` });
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["p.txt"])).toEqual(unsupportedOf("size", "p.txt"));
      expect(await refused(service, v, repo, ACTION, c, ["w.txt"])).toEqual(unsupportedOf("size", "w.txt"));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a partial clone without the C blob refuses OBJECT_MISSING with the 001 remedy, and nothing fetches (spec FR-003)", SHELL, () =>
    withService({ name: "t019-promisor" }, async (service) => {
      const origin = init("promisor-origin");
      commit(origin, { "f.txt": BASE, "keep.txt": "k\n" });
      const c = commit(origin, { "f.txt": C_TEXT });
      g(origin, ["config", "uploadpack.allowFilter", "true"]);
      const root = fixtureDir(`t019-promisor-${crypto.randomUUID().slice(0, 8)}`);
      g(root, ["clone", "-q", "--no-local", "--filter=blob:none", "--no-checkout", `file://${origin.replaceAll("\\", "/")}`, "repo"]);
      const repo = join(root, "repo");
      g(repo, ["--no-lazy-fetch", "read-tree", "HEAD"]);
      put(repo, { "f.txt": "local\n", "keep.txt": "k\n" });
      const v = await viewOf(service, repo);
      const from = service.runner.calls.length;
      const refusal = await refused(service, v, repo, ACTION, c, ["f.txt"]);
      expect(refusal).toEqual({ state: "failed", code: "OBJECT_MISSING", result: { path: expect.stringMatching(/f\.txt$/), remedy: { text: OBJECT_MISSING_REMEDY } } });
      expect(calls(service, from).filter((a) => subcommand(a) === "fetch" || a[0] !== "--no-lazy-fetch")).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "one refused file refuses the whole set and lists the first 20 refused files in tree order (spec FR-034)", SHELL, () =>
    withService({ name: "t019-set" }, async (service) => {
      const names = Array.from({ length: 22 }, (_, i) => `f${String(i).padStart(2, "0")}.txt`);
      const { repo, c } = fixture("set", Object.fromEntries([...names, "ok.txt"].map((n) => [n, BASE])), Object.fromEntries([...names, "ok.txt"].map((n) => [n, C_TEXT])));
      for (const n of names) put(repo, { [n]: lines(20, { 5: "local five" }) });
      const v = await viewOf(service, repo);
      const refusal = await refused(service, v, repo, ACTION, c, ["ok.txt", ...[...names].reverse()]);
      expect(refusal).toEqual({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "overlap", files: names.slice(0, 20).map((n) => ({ path: b64(n), reason: "overlap" })), more: 2 } });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a target path in a staged rename outside the row's own pair gives STALE_SELECTION for action 1 and revert lines, and nothing changes (contract Δ3 status re-read)", SHELL, () =>
    withService({ name: "t019-rename-out" }, async (service) => {
      const { repo, c } = fixture("rename-out", { "x.txt": BASE, "keep.txt": "k\n" }, { "x.txt": C_TEXT });
      g(repo, ["mv", "x.txt", "moved.txt"]);
      expect(g(repo, ["status", "--porcelain=v2"]).toString("utf8").split("\n").filter((l) => l.startsWith("2 R")).length).toBe(1);
      const v = await viewOf(service, repo);
      // `refused` compares the index digest and every working-file digest before and after.
      expect(await refused(service, v, repo, ACTION, c, ["x.txt"])).toEqual({ state: "failed", code: "STALE_SELECTION", result: undefined });
      expect(await refused(service, v, repo, LINES, c, ["x.txt"], { line: { hunk: 0 } })).toEqual({ state: "failed", code: "STALE_SELECTION", result: undefined });
    }),
    TIMEOUT_MS,
  );
});

describe("merge step refusals (plan.md D7: proofs, shortcuts, merge attribute, merge results)", () => {
  caseTest(TASK, "the round-trip proof refuses line-endings before the merge step: a mixed-EOL working file under a merge attribute runs no merge-file", SHELL, () =>
    withService({ name: "t019-roundtrip" }, async (service) => {
      for (const attributes of [{}, { ".gitattributes": "*.txt merge=union\n" }] as Files[]) {
        const { repo, c } = fixture("roundtrip", { ...attributes, "f.txt": BASE }, { "f.txt": C_TEXT }, [], [["core.autocrlf", "true"]]);
        g(repo, ["rm", "-q", "--cached", "-r", "."]);
        g(repo, ["reset", "-q", "--hard"]);
        // CRLF lines from the checkout, and one LF line from the edit.
        put(repo, { "f.txt": lines(20, { 5: "c five" }, "\r\n").replace("line 18\r\n", "edit 18\n") });
        const v = await viewOf(service, repo);
        const from = service.runner.calls.length;
        expect(await refused(service, v, repo, ACTION, c, ["f.txt"])).toEqual(unsupportedOf("line-endings", "f.txt"));
        expect(ran(service, "merge-file", from)).toBe(false);
      }
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "an overlap refusal runs no check-in proof: the proof comes only after the merge results", SHELL, () =>
    withService({ name: "t019-checkin" }, async (service) => {
      const { repo, c } = fixture("checkin", { "f.txt": BASE }, { "f.txt": C_TEXT });
      put(repo, { "f.txt": lines(20, { 5: "local five" }) });
      const v = await viewOf(service, repo);
      const from = service.runner.calls.length;
      expect(await refused(service, v, repo, ACTION, c, ["f.txt"])).toEqual(unavailableOf("overlap", "f.txt"));
      const hashes = calls(service, from).filter((a) => subcommand(a) === "hash-object");
      expect({ merged: ran(service, "merge-file", from), proofs: hashes.filter((a) => !a.includes("-w")).length }).toEqual({ merged: true, proofs: 0 });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "*.png binary unchanged since C reverts exactly; changed since C refuses merge-attribute; merge=union refuses merge-attribute (spec FR-050)", SHELL, () =>
    withService({ name: "t019-attr" }, async (service) => {
      const png = (b: number) => Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0, b, 0, 1);
      const { repo, c } = fixture("attr", { ".gitattributes": "*.png binary\n*.txt merge=union\n", "a.png": png(1), "b.png": png(1), "u.txt": BASE }, { "a.png": png(2), "b.png": png(2), "u.txt": C_TEXT }, [{ "b.png": png(3), "u.txt": lines(20, { 5: "c five", 15: "later" }) }]);
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["b.png"])).toEqual(unavailableOf("merge-attribute", "b.png"));
      expect(await refused(service, v, repo, ACTION, c, ["u.txt"])).toEqual(unavailableOf("merge-attribute", "u.txt"));
      expect((await act(service, v, ACTION, c, ["a.png"])).ran.state).toBe("succeeded");
      expect(visible(repo).files["a.png"]).toBe(new Bun.CryptoHasher("sha256").update(png(1)).digest("hex"));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a line review whose change is already reverted refuses nothing-to-revert, not merge-attribute (spec FR-050, plan.md D7)", SHELL, () =>
    withService({ name: "t019-line-attr" }, async (service) => {
      const { repo, c } = fixture("line-attr", { ".gitattributes": "*.txt merge=union\n", "f.txt": BASE }, { "f.txt": lines(20, { 5: "c5", 15: "c15" }) }, [{ "f.txt": lines(20, { 15: "c15" }) }]);
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, LINES, c, ["f.txt"], { line: { hunk: 0 } })).toEqual(unavailableOf("nothing-to-revert"));
      expect(await refused(service, v, repo, LINES, c, ["f.txt"], { line: { hunk: 1 } })).toEqual(unavailableOf("merge-attribute"));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "the T010 trial 15 fixture: histogram conflicts, so the revert refuses overlap (research.md R7 algorithms.verdict-differs)", SHELL, () =>
    withService({ name: "t019-histogram" }, async (service) => {
      // merge(ours, base = C, theirs = P): P is the probe's theirs, C its base, and the later commit its ours.
      const { repo, c } = fixture("histogram", { "f.txt": "a\n{\n\n{1\na\nb\na\nb\n" }, { "f.txt": "a\n{\n\nb\na\nb\nx\na\nb\n" }, [{ "f.txt": "a\n{\n\nb\na\nb\nx\na\na\nb\n" }]);
      expect(await refusedOf(service, repo, c, ["f.txt"])).toEqual(unavailableOf("overlap", "f.txt"));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "binary rule (T067): a binary row with a later change refuses binary; -diff and diff=<driver> binary rows refuse cannot-merge; a -diff text file completes (spec FR-019)", SHELL, () =>
    withService({ name: "t019-binary" }, async (service) => {
      const bin = (b: number) => Uint8Array.of(1, 0, 2, b, 0, 3);
      const { repo, c } = fixture(
        "binary",
        { ".gitattributes": "n*.bin -diff\nd*.bin diff=drv\nt.txt -diff\n", "b.bin": bin(1), "n.bin": bin(1), "d.bin": bin(1), "t.txt": BASE },
        { "b.bin": bin(2), "n.bin": bin(2), "d.bin": bin(2), "t.txt": C_TEXT },
        [{ "b.bin": bin(3), "n.bin": bin(3), "d.bin": bin(3), "t.txt": lines(20, { 5: "c five", 15: "later" }) }],
      );
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["b.bin"])).toEqual(unsupportedOf("binary", "b.bin"));
      expect(await refused(service, v, repo, ACTION, c, ["n.bin"])).toEqual(unavailableOf("cannot-merge", "n.bin"));
      expect(await refused(service, v, repo, ACTION, c, ["d.bin"])).toEqual(unavailableOf("cannot-merge", "d.bin"));
      expect((await act(service, v, ACTION, c, ["t.txt"])).ran.state).toBe("succeeded");
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a numstat output without the record of the row gives MALFORMED_GIT_OUTPUT", SHELL, () =>
    withService({ name: "t019-numstat" }, async (service) => {
      const bin = (b: number) => Uint8Array.of(1, 0, 2, b, 0, 3);
      const { repo, c } = fixture("numstat", { "b.bin": bin(1) }, { "b.bin": bin(2) }, [{ "b.bin": bin(3) }]);
      const v = await viewOf(service, repo);
      // The numstat step reads another path, so its output holds no record of the row.
      const restore = registerHistoryRun(ACTION, (ctx, p, common) => {
        const runner = Object.create(ctx.runner) as typeof ctx.runner;
        runner.run = (request) => ctx.runner.run(request.arguments.includes("--numstat") ? { ...request, arguments: [...request.arguments.slice(0, request.arguments.indexOf("--") + 1), "no-such-path"] } : request);
        return observeHistory({ ...ctx, runner }, p, common);
      });
      try {
        const l = await listingOf(service, v, c);
        const read = await readOk(service, v.repositoryId);
        const response = await review(service, v, await payloadOf(service, v, ACTION, l, ["b.bin"], read), read);
        expect({ state: response.state, code: response.code }).toEqual({ state: "failed", code: "MALFORMED_GIT_OUTPUT" });
      } finally {
        restore();
      }
    }),
    TIMEOUT_MS,
  );
});

describe("logs (spec FR-049)", () => {
  caseTest(TASK, "the service log of a review, a refusal, and a run holds no file content and no diff text", SHELL, () =>
    withService({ name: "t019-log" }, async (service) => {
      const secret = "SECRET-CONTENT-7f3a";
      const { repo, c } = fixture("log", { "f.txt": BASE, "g.txt": `${secret}\n${BASE}` }, { "f.txt": lines(20, { 5: `${secret} c` }), "g.txt": `${secret}\n${C_TEXT}` });
      put(repo, { "g.txt": `${secret}\n${lines(20, { 5: "local" })}` });
      const v = await viewOf(service, repo);
      expect((await act(service, v, ACTION, c, ["f.txt"])).ran.state).toBe("succeeded");
      expect((await refused(service, v, repo, ACTION, c, ["g.txt"])).code).toBe("WORKBENCH_UNAVAILABLE");
      expect((await act(service, v, "history-reset-files", c, ["g.txt"])).ran.state).toBe("succeeded");
      const log = JSON.stringify(service.log());
      expect({ secret: log.includes(secret), line: log.includes("line 5"), b64: log.includes(Buffer.from(secret).toString("base64").slice(0, 12)) }).toEqual({ secret: false, line: false, b64: false });
    }),
    TIMEOUT_MS,
  );
});
