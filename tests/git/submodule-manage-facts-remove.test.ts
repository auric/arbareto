// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T005: the Git facts of research.md R3, R4, R6, and R7 (deinit, rm, init). Each fact prints its OBSERVATION line with the Git version.
// Every repository is a local scratch fixture with an owned global file. No case uses the network.

import { describe, expect } from "bun:test";
import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { GIT } from "./git-binary";
import { gitVersion } from "./history-diff-fixtures";
import { caseTest, type Capability } from "./service-harness";
import { bytesBelow, CORE, g, localConfig, probeGit, statusOf, subDir, world } from "./submodule-manage-harness";

printOrigin("./submodule-manage-harness.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T005";
const NONE: Capability[] = [];
const TIMEOUT_MS = 120_000;
const version = GIT === null ? "none" : gitVersion(GIT);
const observe = (fact: string, value: unknown) => console.log(`OBSERVATION ${TASK}: ${fact} = ${JSON.stringify(value)} (${version})`);
const size = (path: string) => (existsSync(path) ? statSync(path).size : 0);
const slash = (path: string) => path.replaceAll("\\", "/");
const stored = (w: ReturnType<typeof world>) => join(w.sup.dir, ".git", "modules", ...CORE.split("/"));

describe("T005 research.md R3: deinit refusals and deletions", () => {
  caseTest(TASK, "deinit deletes an ignored file and exits 0", NONE, () => {
    const w = world("f025-r3-ignored");
    writeFileSync(join(stored(w), "info", "exclude"), "*.log\n");
    writeFileSync(join(subDir(w), "build.log"), "log\n");
    const r = probeGit(w, w.sup.dir, ["submodule", "deinit", "--", CORE]);
    observe("deinit with an ignored file: exit, file left", [r.code, existsSync(join(subDir(w), "build.log"))]);
    expect([r.code, existsSync(join(subDir(w), "build.log"))]).toEqual([0, false]);
  }, TIMEOUT_MS);

  for (const kind of ["untracked", "modified"] as const) {
    caseTest(TASK, `deinit refuses a ${kind} file and changes no byte`, NONE, () => {
      const w = world(`f025-r3-${kind}`);
      writeFileSync(join(subDir(w), kind === "untracked" ? "new.txt" : "solo.txt"), "user work\n");
      const before = bytesBelow(w.root);
      const r = probeGit(w, w.sup.dir, ["submodule", "deinit", "--", CORE]);
      observe(`deinit with a ${kind} file: exit, bytes unchanged`, [r.code, Bun.deepEquals(bytesBelow(w.root), before)]);
      expect(r.code).toBeGreaterThan(0);
      expect(bytesBelow(w.root)).toEqual(before);
    }, TIMEOUT_MS);
  }

  caseTest(TASK, "deinit runs the submodule core.fsmonitor", NONE, () => {
    const w = world("f025-r3-fsmonitor");
    const marker = join(w.root, "sub-fsmonitor.marker");
    g(w, subDir(w), ["config", "--local", "core.fsmonitor", `printf x >> '${slash(marker)}'`]);
    const r = probeGit(w, w.sup.dir, ["submodule", "deinit", "--", CORE]);
    observe("deinit: exit, submodule core.fsmonitor ran", [r.code, size(marker) > 0]);
    expect([r.code, size(marker) > 0]).toEqual([0, true]);
  }, TIMEOUT_MS);

  caseTest(TASK, "deinit of a submodule with a .git directory", NONE, () => {
    const w = world("f025-r3-gitdir", { checkout: false });
    g(w, w.sup.dir, ["clone", "-q", w.solo.url, CORE]);
    const absent = !existsSync(stored(w));
    const r = probeGit(w, w.sup.dir, ["submodule", "deinit", "--", CORE]);
    const fact = [r.code, existsSync(stored(w)), existsSync(subDir(w)) ? readdirSync(subDir(w)).length : null];
    observe("deinit with a .git directory: exit, stored repository created, folder entries", fact);
    // Research.md R3 "Git directory inside": deinit absorbs the directory into the stored repository and exits 0.
    expect([absent, ...fact]).toEqual([true, 0, true, 0]);
  }, TIMEOUT_MS);

  caseTest(TASK, "deinit of a submodule that is not checked out exits 0 with an error line", NONE, () => {
    const w = world("f025-r3-unpopulated", { checkout: false });
    g(w, w.sup.dir, ["submodule", "init", "--", CORE]);
    const r = probeGit(w, w.sup.dir, ["submodule", "deinit", "--", CORE], { LC_ALL: "C" });
    observe("deinit of a row that is not checked out: exit, stderr has an error line", [r.code, r.err.split("\n").some((l) => l.startsWith("error:"))]);
    expect([r.code, r.err.split("\n").some((l) => l.startsWith("error:"))]).toEqual([0, true]);
  }, TIMEOUT_MS);

  caseTest(TASK, "rev-list --count HEAD --not --remotes counts the local commits", NONE, () => {
    const w = world("f025-r3-unpushed");
    const count = () => g(w, subDir(w), ["rev-list", "--count", "HEAD", "--not", "--remotes"]).trim();
    const fresh = count();
    g(w, subDir(w), ["commit", "-q", "--allow-empty", "-m", "local"]);
    observe("rev-list --count after the clone and after one commit", [fresh, count()]);
    expect([fresh, count()]).toEqual(["0", "1"]);
  }, TIMEOUT_MS);
});

describe("T005 research.md R4: the remove steps", () => {
  caseTest(TASK, "git rm after deinit gives 1 D. and 1 M. and keeps every file of the stored repository", NONE, () => {
    const w = world("f025-r4-rm");
    const before = bytesBelow(stored(w));
    const deinit = probeGit(w, w.sup.dir, ["submodule", "deinit", "--", CORE]).code;
    const afterDeinit = bytesBelow(stored(w));
    const rm = probeGit(w, w.sup.dir, ["rm", "-q", "--", CORE]).code;
    const after = bytesBelow(stored(w));
    const records = statusOf(w).map((r) => r.slice(0, 5) + r.slice(r.lastIndexOf(" ") + 1));
    observe("deinit and rm exits", [deinit, rm]);
    observe("stored repository files changed by deinit", Object.keys(before).filter((k) => afterDeinit[k] !== before[k]));
    observe("stored repository files changed by rm", Object.keys(afterDeinit).filter((k) => after[k] !== afterDeinit[k]));
    observe("parent records after rm", records);
    expect([deinit, rm]).toEqual([0, 0]);
    expect(after).toEqual(afterDeinit);
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    expect(records.sort()).toEqual(["1 D. libs/core", "1 M. .gitmodules"]);
  }, TIMEOUT_MS);

  caseTest(TASK, "git rm exits non-zero for an added gitlink and for an unstaged .gitmodules edit", NONE, () => {
    const added = world("f025-r4-added", { checkout: false });
    g(added, added.sup.dir, ["submodule", "add", "-q", "--", added.solo.url, "libs/new"]);
    const before = bytesBelow(added.sup.dir);
    const a = probeGit(added, added.sup.dir, ["rm", "-q", "--", "libs/new"]).code;
    const edited = world("f025-r4-edited");
    writeFileSync(join(edited.sup.dir, ".gitmodules"), "# edit\n", { flag: "a" });
    const b = probeGit(edited, edited.sup.dir, ["rm", "-q", "--", CORE]).code;
    observe("git rm exit for an added gitlink and for an unstaged .gitmodules edit", [a, b]);
    expect([typeof a === "number" && a !== 0, typeof b === "number" && b !== 0]).toEqual([true, true]);
    expect(bytesBelow(added.sup.dir)).toEqual(before);
  }, TIMEOUT_MS);

  caseTest(TASK, "which parent programs deinit, rm, and init start", NONE, () => {
    const w = world("f025-r4-programs");
    const clean = join(w.root, "clean.marker");
    const fsmonitor = join(w.root, "fsmonitor.marker");
    g(w, w.sup.dir, ["config", "--local", "filter.m.clean", `printf x >> '${slash(clean)}'; cat`]);
    g(w, w.sup.dir, ["config", "--local", "core.fsmonitor", `printf x >> '${slash(fsmonitor)}'`]);
    writeFileSync(join(w.sup.dir, ".git", "info", "attributes"), ".gitmodules filter=m\n");
    const ran: Record<string, [number | null, boolean, boolean]> = {};
    const step = (name: string, args: string[]) => {
      const [c, f] = [size(clean), size(fsmonitor)];
      const code = probeGit(w, w.sup.dir, args).code;
      ran[name] = [code, size(clean) > c, size(fsmonitor) > f];
    };
    step("init", ["submodule", "init", "--", CORE]);
    step("deinit", ["submodule", "deinit", "--", CORE]);
    step("rm", ["rm", "-q", "--", CORE]);
    observe("step: [exit, parent clean filter ran, parent core.fsmonitor ran]", ran);
    // Research.md "Probes (T005, T006)": init runs the parent core.fsmonitor only; deinit and rm run both parent programs.
    expect(ran).toEqual({ init: [0, false, true], deinit: [0, true, true], rm: [0, true, true] });
  }, TIMEOUT_MS);
});

describe("T005 research.md R6 and R7: init and update --init", () => {
  caseTest(TASK, "init sets active=true over false outside a submodule.active pathspec", NONE, () => {
    const w = world("f025-r6-init", { checkout: false });
    g(w, w.sup.dir, ["config", "--local", "submodule.active", "nomatch"]);
    g(w, w.sup.dir, ["config", "--local", `submodule.${CORE}.active`, "false"]);
    const r = probeGit(w, w.sup.dir, ["submodule", "init", "--", CORE]);
    const config = localConfig(w, w.sup.dir);
    observe("init: exit, active values, url set", [r.code, config[`submodule.${CORE}.active`], config[`submodule.${CORE}.url`] !== undefined]);
    expect([r.code, config[`submodule.${CORE}.active`]?.at(-1), config[`submodule.${CORE}.url`] !== undefined]).toEqual([0, "true", true]);
  }, TIMEOUT_MS);

  caseTest(TASK, "update --init initializes a deinitialized row again", NONE, () => {
    const w = world("f025-r7-update");
    g(w, w.sup.dir, ["submodule", "deinit", "-q", "--", CORE]);
    const r = probeGit(w, w.sup.dir, ["submodule", "update", "--init", "-q", "--", CORE]);
    observe("update --init after deinit: exit, files back", [r.code, existsSync(join(subDir(w), "solo.txt"))]);
    expect([r.code, existsSync(join(subDir(w), "solo.txt"))]).toEqual([0, true]);
  }, TIMEOUT_MS);
});
