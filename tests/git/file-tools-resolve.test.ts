// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T019 (SC-002): diff tool resolution of plan.md D2. The resolver runs on parsed `config list` entries, so its exec-path branch starts no tool.
// The service cases refuse before any diff tool process: the operation records only the trust listing calls, and the stub log stays empty.

import { describe, expect, test } from "bun:test";
import { appendFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { NATIVE } from "../../src/contracts/native-path";
import { resolveDifftool } from "../../src/git-service/file-tools";
import { parseConfigListing } from "../../src/git-service/trust";
import { printOrigin } from "../origin";
import { g, historyTool, listingOf, opCalls, outcome, repoWithStubs, stubCalls, TIMEOUT_MS, tools, viewOf, withTools } from "./file-tools-harness";
import { fixtureGitPath, GIT } from "./git-binary";
import { useFixtureRoot } from "./fixture-root";
import { commit } from "./history-revert-harness";
import { caseTest, type Capability } from "./service-harness";

printOrigin("../../src/git-service/file-tools.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T019";
const SHELL: Capability[] = ["shell-double"];

// `config list --show-scope --show-origin -z` records: scope NUL origin NUL key, LF and the value when it has one, NUL.
function entries(...items: [key: string, value: string | Uint8Array | null, scope?: string][]) {
  const parts = items.map(([key, value, scope = "local"]) => {
    const keyValue = value === null ? Buffer.from(key) : Buffer.concat([Buffer.from(`${key}\n`), Buffer.from(value)]);
    return Buffer.concat([Buffer.from(`${scope}\0file:.git/config\0`), keyValue, Buffer.from("\0")]);
  });
  const parsed = parseConfigListing(Buffer.concat(parts), false, null);
  if (parsed === null) throw new Error("fixture listing refused");
  return parsed;
}

const none = () => false;
const cmd = (name: string): [string, string] => [`difftool.${name}.cmd`, "sh stub.sh"];

describe("resolveDifftool (plan.md D2)", () => {
  test("the key order is diff.guitool, merge.guitool, diff.tool, merge.tool", () => {
    const all: [string, string][] = [["merge.tool", "m"], ["diff.tool", "d"], ["merge.guitool", "mg"], ["diff.guitool", "dg"], cmd("m"), cmd("d"), cmd("mg"), cmd("dg")];
    expect(resolveDifftool(entries(...all), none)).toEqual({ name: "dg", source: "cmd" });
    expect(resolveDifftool(entries(...all.filter(([k]) => k !== "diff.guitool")), none)).toEqual({ name: "mg", source: "cmd" });
    expect(resolveDifftool(entries(...all.filter(([k]) => !k.endsWith("guitool"))), none)).toEqual({ name: "d", source: "cmd" });
    expect(resolveDifftool(entries(["merge.tool", "m"], cmd("m")), none)).toEqual({ name: "m", source: "cmd" });
  });

  test("the last entry of a key wins, and an empty or valueless last entry skips to the next key", () => {
    expect(resolveDifftool(entries(["diff.tool", "first", "global"], ["diff.tool", "last"], cmd("first"), cmd("last")), none)).toEqual({ name: "last", source: "cmd" });
    expect(resolveDifftool(entries(["diff.guitool", "gui"], ["diff.guitool", ""], ["diff.tool", "d"], cmd("gui"), cmd("d")), none)).toEqual({ name: "d", source: "cmd" });
    expect(resolveDifftool(entries(["diff.guitool", null], ["merge.tool", "m"], cmd("m")), none)).toEqual({ name: "m", source: "cmd" });
  });

  test("an inexact entry refuses unreadable, and no name refuses no-difftool", () => {
    expect(resolveDifftool(entries(["diff.tool", Uint8Array.of(0x73, 0xff)]), none)).toEqual({ refused: "unreadable" });
    expect(resolveDifftool(entries(cmd("stub")), none)).toEqual({ refused: "no-difftool" });
    expect(resolveDifftool(entries(["diff.tool", ""]), none)).toEqual({ refused: "no-difftool" });
  });

  test("a separator, `.`, `..`, and a name that is no native component refuse difftool-name", () => {
    const names = ["a/b", "a\\b", ".", ".."];
    if (process.platform === "win32") names.push("CON");
    for (const name of names) expect({ name, r: resolveDifftool(entries(["diff.tool", name], cmd(name)), () => true) }).toEqual({ name, r: { refused: "difftool-name" } });
    expect(NATIVE.isComponent("stub")).toBe(true);
  });

  test("the command decides: difftool.<name>.cmd, else mergetool.<name>.cmd; a path key alone refuses unknown-difftool", () => {
    expect(resolveDifftool(entries(["diff.tool", "x"], ["mergetool.x.cmd", "sh m.sh"]), none)).toEqual({ name: "x", source: "cmd" });
    // git-mergetool--lib `get_merge_tool_cmd`: an existing empty `difftool.<name>.cmd` gives an empty command, with no fallback.
    expect(resolveDifftool(entries(["diff.tool", "x"], ["difftool.x.cmd", ""], ["mergetool.x.cmd", "sh m.sh"]), none)).toEqual({ refused: "unknown-difftool" });
    expect(resolveDifftool(entries(["diff.tool", "x"], ["difftool.x.path", "/usr/bin/x"]), none)).toEqual({ refused: "unknown-difftool" });
  });

  // The exec-path branch with the `mergetools` folder of the test Git. Only the resolver runs, so no tool starts.
  test.skipIf(GIT === null)("the exec-path branch: bc3 resolves through mergetools/bc, and a name without a file refuses", () => {
    const proc = Bun.spawnSync([fixtureGitPath(GIT!), "--exec-path"], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const folder = join(proc.stdout.toString().trim(), "mergetools");
    const builtin = (name: string) => statSync(join(folder, name), { throwIfNoEntry: false })?.isFile() === true;
    console.log(`OBSERVATION ${TASK}: mergetools/bc file=${builtin("bc")}`);
    expect(builtin("bc")).toBe(true);
    expect(resolveDifftool(entries(["diff.tool", "bc3"]), builtin)).toEqual({ name: "bc3", source: "builtin" });
    expect(resolveDifftool(entries(["diff.tool", "bc"]), builtin)).toEqual({ name: "bc", source: "builtin" });
    expect(resolveDifftool(entries(["diff.tool", "nosuch3"]), builtin)).toEqual({ refused: "unknown-difftool" });
  });
});

describe("openDifftool resolution refusals start no tool (SC-002)", () => {
  caseTest(TASK, "no tool, a bad name, a path key alone, and an unreadable entry refuse after the trust listing alone", SHELL, async () => {
    const t = tools("refusals");
    const repo = repoWithStubs("refusals", t);
    commit(repo, { "a.txt": "one\n" }, "c1");
    const c2 = commit(repo, { "a.txt": "two\n" }, "c2");
    g(repo, ["config", "--unset", "diff.tool"]);
    await withTools("refusals", t, async (service) => {
      const v = await viewOf(service, repo);
      const l = await listingOf(service, v, c2);
      const check = async (label: string, reason: string) => {
        const r = await historyTool(service, v, l, ["a.txt"], "parent-commit");
        const words = opCalls(service, r.operationId).map((c) => c.arguments[3]);
        expect({ label, ...outcome(r), words: [...words].sort(), log: stubCalls(t) }).toEqual({ label, state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason }, words: ["config", "rev-parse"], log: [] });
      };
      await check("unset", "no-difftool");
      const names = ["a/b", "a\\b", ".", ".."];
      if (process.platform === "win32") names.push("CON");
      for (const name of names) {
        g(repo, ["config", "diff.tool", name]);
        await check(name, "difftool-name");
      }
      g(repo, ["config", "diff.tool", "nosuch"]);
      g(repo, ["config", "difftool.nosuch.path", "/usr/bin/nosuch"]);
      await check("path only", "unknown-difftool");
      g(repo, ["config", "--unset", "diff.tool"]);
      appendFileSync(join(repo, ".git", "config"), Buffer.concat([Buffer.from("[diff]\n\ttool = s"), Uint8Array.of(0xff), Buffer.from("\n")]));
      await check("inexact", "unreadable");
    });
  }, TIMEOUT_MS);
});
