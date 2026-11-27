// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 T062: the refusals of the forward direction in the plan.md D7 order (SC-006, spec FR-003, FR-049, FR-050, FR-051, FR-056 to FR-060).
// Each refusal leaves the index digest and every working byte unchanged (`refused` checks it).

import { describe, expect } from "bun:test";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROFILE_TEXTS } from "../../src/git-service/hunk-publish";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { withService } from "./hunk-harness";
import { act, b64, commit, g, gitPathOf, init, lines, MIB, put, refused, TIMEOUT_MS, viewOf, visible, type Files } from "./history-revert-harness";
import { caseTest, type Capability } from "./service-harness";

for (const module of ["history-revert", "revert", "workbench-review", "commit-changes", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T062";
const SHELL: Capability[] = ["shell-double"];
const ACTION = "history-cherry-pick-files";
const LINES = "history-cherry-pick-lines";
const BASE = lines(20);
const C_TEXT = lines(20, { 5: "c five" });
const unavailableOf = (reason: string, path?: string) => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: path === undefined ? { reason } : { reason, files: [{ path: b64(path), reason }], more: 0 } });
const unsupportedOf = (reason: string, path: string) => ({ state: "failed", code: "UNSUPPORTED_COMPARISON", result: { reason, files: [{ path: b64(path), reason }], more: 0 } });

function pickFixture(name: string, before: Files, change: Files, later: Files[] = [], config: [string, string][] = []): { repo: string; c: string } {
  const repo = init(name, config);
  commit(repo, before, "P");
  g(repo, ["checkout", "-q", "-b", "side"]);
  const c = commit(repo, change, "C");
  g(repo, ["checkout", "-q", "main"]);
  for (const files of later) commit(repo, files, "later");
  return { repo, c };
}

describe("forward refusals (plan.md D7 step 7, data-model §5.4)", () => {
  caseTest(TASK, "state rules: in-the-way, nested-repository, untracked, unstaged-changes, not-tracked, a new path in the way, and overlap", SHELL, () =>
    withService({ name: "t062-state" }, async (service) => {
      const { repo, c } = pickFixture(
        "state",
        { "d.txt": "d\n", "o1.txt": lines(12), "o2.txt": lines(13), "o3.txt": lines(14), "m.txt": BASE, "keep.txt": "k\n" },
        { "a.txt": "a\n", "sub/n.txt": "n\n", "d.txt": null, "o1.txt": null, "n1.txt": lines(12, { 2: "c" }), "o2.txt": null, "n2.txt": lines(13, { 2: "c" }), "o3.txt": null, "n3.txt": lines(14, { 2: "c" }), "m.txt": C_TEXT },
      );
      put(repo, { "a.txt": "in the way\n", "sub/other.txt": "o\n", "o1.txt": lines(12, { 9: "unstaged" }), "n3.txt": "in the way\n", "m.txt": lines(20, { 5: "local five" }) });
      g(join(repo, "sub"), ["init", "-q"]);
      g(repo, ["rm", "-q", "--cached", "d.txt", "o2.txt"]);
      const v = await viewOf(service, repo);
      const expected: [string, string, string][] = [
        ["a.txt", "in-the-way", "a.txt"],
        ["sub/n.txt", "nested-repository", ""],
        ["d.txt", "untracked", "d.txt"],
        ["n1.txt", "unstaged-changes", "o1.txt"],
        ["n2.txt", "not-tracked", "o2.txt"],
        ["n3.txt", "in-the-way", "n3.txt"],
        ["m.txt", "overlap", "m.txt"],
      ];
      for (const [path, reason, at] of expected) expect({ path, refusal: await refused(service, v, repo, ACTION, c, [path]) }).toEqual({ path, refusal: unavailableOf(reason, at === "" ? undefined : at) });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "an added path that holds other content refuses overlap; a deleted path that differs from P refuses overlap; a deleted file above 1 MiB refuses size", SHELL, () =>
    withService({ name: "t062-ad" }, async (service) => {
      const big = new Uint8Array(MIB + 1).fill(5);
      const { repo, c } = pickFixture("ad", { "d.txt": BASE, "big.bin": big, "keep.txt": "k\n" }, { "a.txt": "from C\n", "d.txt": null, "big.bin": null }, [{ "a.txt": "from main\n", "d.txt": lines(20, { 1: "main" }) }]);
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["a.txt"])).toEqual(unavailableOf("overlap", "a.txt"));
      expect(await refused(service, v, repo, ACTION, c, ["d.txt"])).toEqual(unavailableOf("overlap", "d.txt"));
      expect(await refused(service, v, repo, ACTION, c, ["big.bin"])).toEqual(unsupportedOf("size", "big.bin"));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "ident with unstaged changes, working-tree-encoding, and P above 1 MiB refuse ident, encoding, and size", SHELL, () =>
    withService({ name: "t062-forms" }, async (service) => {
      const big = (edit: string) => `${"x".repeat(MIB)}\n${edit}\n`;
      const { repo, c } = pickFixture(
        "forms",
        { ".gitattributes": "i.txt ident\nw.txt working-tree-encoding=UTF-16LE\n", "i.txt": `$Id$\n${BASE}`, "w.txt": Buffer.from(BASE, "utf16le"), "p.txt": big("p") },
        { "i.txt": `$Id$\n${C_TEXT}`, "w.txt": Buffer.from(C_TEXT, "utf16le"), "p.txt": big("c") },
      );
      put(repo, { "i.txt": `$Id$\n${lines(20, { 18: "edit" })}` });
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["i.txt"])).toEqual(unavailableOf("ident", "i.txt"));
      expect(await refused(service, v, repo, ACTION, c, ["w.txt"])).toEqual(unsupportedOf("encoding", "w.txt"));
      expect(await refused(service, v, repo, ACTION, c, ["p.txt"])).toEqual(unsupportedOf("size", "p.txt"));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "merge.renormalize=true refuses merge-renormalize for action 3 and forward lines; action 4 stays available", SHELL, () =>
    withService({ name: "t062-renorm" }, async (service) => {
      const { repo, c } = pickFixture("renorm", { "f.txt": BASE }, { "f.txt": C_TEXT }, [], [["merge.renormalize", "true"]]);
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["f.txt"])).toEqual(unavailableOf("merge-renormalize"));
      expect(await refused(service, v, repo, LINES, c, ["f.txt"], { line: { hunk: 0 } })).toEqual(unavailableOf("merge-renormalize"));
      expect((await act(service, v, "history-reset-to-commit-files", c, ["f.txt"])).ran.state).toBe("succeeded");
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "*.png binary equal to P picks exactly; changed since P refuses merge-attribute; a third binary content refuses binary (spec FR-050, FR-059)", SHELL, () =>
    withService({ name: "t062-png" }, async (service) => {
      const png = (b: number) => Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0, b, 0, 1);
      const { repo, c } = pickFixture("png", { ".gitattributes": "*.png binary\n", "a.png": png(1), "b.png": png(1), "c.bin": png(1) }, { "a.png": png(2), "b.png": png(2), "c.bin": png(2) }, [{ "b.png": png(3), "c.bin": png(3) }]);
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, ACTION, c, ["b.png"])).toEqual(unavailableOf("merge-attribute", "b.png"));
      expect(await refused(service, v, repo, ACTION, c, ["c.bin"])).toEqual(unsupportedOf("binary", "c.bin"));
      expect((await act(service, v, ACTION, c, ["a.png"])).ran.state).toBe("succeeded");
      expect(visible(repo).files["a.png"]).toBe(new Bun.CryptoHasher("sha256").update(png(2)).digest("hex"));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a forward line review whose change is already applied refuses nothing-to-revert, not merge-attribute (spec FR-050)", SHELL, () =>
    withService({ name: "t062-line-attr" }, async (service) => {
      const { repo, c } = pickFixture("line-attr", { ".gitattributes": "*.txt merge=union\n", "f.txt": BASE }, { "f.txt": lines(20, { 5: "c5", 15: "c15" }) }, [{ "f.txt": lines(20, { 5: "c5", 15: "c15" }) }]);
      const v = await viewOf(service, repo);
      expect(await refused(service, v, repo, LINES, c, ["f.txt"], { line: { hunk: 0 } })).toEqual(unavailableOf("nothing-to-revert"));
      commit(repo, { "f.txt": lines(20, { 15: "c15", 19: "main" }) }, "main");
      expect(await refused(service, v, repo, LINES, c, ["f.txt"], { line: { hunk: 0 } })).toEqual(unavailableOf("merge-attribute"));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a target path in a staged rename outside the row's own pair gives STALE_SELECTION for action 3 and forward lines, and nothing changes (contract Δ3 status re-read)", SHELL, () =>
    withService({ name: "t062-rename-out" }, async (service) => {
      const { repo, c } = pickFixture("rename-out", { "x.txt": BASE, "keep.txt": "k\n" }, { "x.txt": C_TEXT });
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

const writeAt = (dir: string, name: string, content: string) => {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
};

describe("repository programs and logs (spec FR-003, FR-049)", () => {
  caseTest(TASK, "a post-index-change hook refuses action 3, action 4, and forward lines with index-change-hook, and no marker file appears", SHELL, () =>
    withService({ name: "t062-hook" }, async (service) => {
      const marker = join(fixtureDir(`t062-hook-${crypto.randomUUID().slice(0, 8)}`), "marker");
      const { repo, c } = pickFixture("hook", { "f.txt": BASE }, { "f.txt": C_TEXT });
      chmodSync(writeAt(gitPathOf(repo, "hooks"), "post-index-change", `#!/bin/sh\necho hook > '${marker.replaceAll("\\", "/")}'\n`), 0o755);
      const v = await viewOf(service, repo);
      const value = { reason: "index-change-hook", remedy: { text: PROFILE_TEXTS["index-change-hook"] } };
      for (const [action, line] of [[ACTION, undefined], ["history-reset-to-commit-files", undefined], [LINES, { hunk: 0 }]] as const)
        expect({ action, refusal: await refused(service, v, repo, action, c, ["f.txt"], line === undefined ? {} : { line }) }).toEqual({ action, refusal: { state: "failed", code: "UNSUPPORTED_HUNK_PROFILE", result: value } });
      expect(existsSync(marker)).toBe(false);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "hooks and a textconv driver run nowhere in action 3, action 4, and forward lines; no marker file appears; the log holds no content", SHELL, () =>
    withService({ name: "t062-programs" }, async (service) => {
      const secret = "SECRET-FORWARD-91c2";
      const marker = join(fixtureDir(`t062-marker-${crypto.randomUUID().slice(0, 8)}`), "marker");
      const m = marker.replaceAll("\\", "/");
      const { repo, c } = pickFixture("programs", { ".gitattributes": "*.txt diff=mark\n", "f.txt": BASE, "g.txt": BASE, "h.txt": BASE }, { "f.txt": lines(20, { 5: secret }), "g.txt": lines(20, { 5: secret }), "h.txt": lines(20, { 5: secret }) }, [], [["diff.mark.textconv", `sh -c 'echo textconv > "${m}"; cat "$1"' -`]]);
      for (const name of ["pre-commit", "reference-transaction", "post-checkout"]) chmodSync(writeAt(gitPathOf(repo, "hooks"), name, `#!/bin/sh\necho ${name} > '${m}'\n`), 0o755);
      const v = await viewOf(service, repo);
      expect((await act(service, v, ACTION, c, ["f.txt"])).ran.state).toBe("succeeded");
      expect((await act(service, v, "history-reset-to-commit-files", c, ["g.txt"])).ran.state).toBe("succeeded");
      expect((await act(service, v, LINES, c, ["h.txt"], { line: { hunk: 0 } })).ran.state).toBe("succeeded");
      expect(existsSync(marker)).toBe(false);
      const log = JSON.stringify(service.log());
      expect({ secret: log.includes(secret), line: log.includes("line 5") }).toEqual({ secret: false, line: false });
    }),
    TIMEOUT_MS,
  );
});
