// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T006: the Git facts of research.md R5 (submodule sync). Each fact prints its OBSERVATION line with the Git version.
// Every repository is a local scratch fixture with an owned global file. No case uses the network.

import { describe, expect } from "bun:test";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { GIT } from "./git-binary";
import { gitVersion } from "./history-diff-fixtures";
import { caseTest, type Capability } from "./service-harness";
import { CORE, g, localConfig, probeGit, subDir, world } from "./submodule-manage-harness";

printOrigin("./submodule-manage-harness.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T006";
const NONE: Capability[] = [];
const TIMEOUT_MS = 120_000;
const version = GIT === null ? "none" : gitVersion(GIT);
const observe = (fact: string, value: unknown) => console.log(`OBSERVATION ${TASK}: ${fact} = ${JSON.stringify(value)} (${version})`);
const size = (path: string) => (existsSync(path) ? statSync(path).size : 0);
const slash = (path: string) => path.replaceAll("\\", "/");
const moved = (w: ReturnType<typeof world>) => {
  const path = join(w.sup.dir, ".gitmodules");
  writeFileSync(path, readFileSync(path, "utf8").replace("../solo.git", "../moved.git"));
  return `${slash(w.root)}/moved.git`;
};

describe("T006 research.md R5: submodule sync", () => {
  caseTest(TASK, "sync writes the settings URL and the submodule remote URL", NONE, () => {
    const w = world("f025-r5-sync");
    const url = moved(w);
    const r = probeGit(w, w.sup.dir, ["submodule", "sync", "--recursive", "--", CORE]);
    const settings = localConfig(w, w.sup.dir)[`submodule.${CORE}.url`]?.at(-1);
    const remote = g(w, subDir(w), ["config", "--local", "remote.origin.url"]).trim();
    observe("sync: exit, settings URL, remote URL equal the resolved .gitmodules URL", [r.code, settings === url, remote === url]);
    expect([r.code, settings, remote]).toEqual([0, url, url]);
  }, TIMEOUT_MS);

  caseTest(TASK, "sync skips an inactive row", NONE, () => {
    const w = world("f025-r5-inactive");
    g(w, w.sup.dir, ["config", "--local", "submodule.active", "nomatch"]);
    g(w, w.sup.dir, ["config", "--local", `submodule.${CORE}.active`, "false"]);
    const before = localConfig(w, w.sup.dir)[`submodule.${CORE}.url`];
    moved(w);
    const r = probeGit(w, w.sup.dir, ["submodule", "sync", "--recursive"]);
    const after = localConfig(w, w.sup.dir)[`submodule.${CORE}.url`];
    observe("sync of an inactive row: exit, settings URL unchanged", [r.code, Bun.deepEquals(after, before)]);
    expect([r.code, after]).toEqual([0, before]);
  }, TIMEOUT_MS);

  caseTest(TASK, "which programs sync starts", NONE, () => {
    const w = world("f025-r5-programs");
    const marks = { parentClean: join(w.root, "clean.marker"), parentFsmonitor: join(w.root, "fsmonitor.marker"), subFsmonitor: join(w.root, "sub-fsmonitor.marker") };
    g(w, w.sup.dir, ["config", "--local", "filter.m.clean", `printf x >> '${slash(marks.parentClean)}'; cat`]);
    g(w, w.sup.dir, ["config", "--local", "core.fsmonitor", `printf x >> '${slash(marks.parentFsmonitor)}'`]);
    g(w, subDir(w), ["config", "--local", "core.fsmonitor", `printf x >> '${slash(marks.subFsmonitor)}'`]);
    writeFileSync(join(w.sup.dir, ".git", "info", "attributes"), ".gitmodules filter=m\n");
    const r = probeGit(w, w.sup.dir, ["submodule", "sync", "--recursive"]);
    observe("sync: exit and the programs that ran", [r.code, Object.fromEntries(Object.entries(marks).map(([k, p]) => [k, size(p) > 0]))]);
    expect(r.code).toBe(0);
  }, TIMEOUT_MS);
});
