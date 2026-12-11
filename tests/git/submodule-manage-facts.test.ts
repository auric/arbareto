// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T004: the Git facts of research.md R1 and R2 (submodule add). Each fact prints its OBSERVATION line with the Git version.
// Every repository is a local scratch fixture with an owned global file. No case uses the network.

import { describe, expect } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { FIXTURE_GLOBAL_CONFIG, useFixtureRoot } from "./fixture-root";
import { GIT } from "./git-binary";
import { gitVersion } from "./history-diff-fixtures";
import { caseTest, type Capability } from "./service-harness";
import { bytesBelow, CORE, g, probeGit, subDir, world } from "./submodule-manage-harness";

printOrigin("./submodule-manage-harness.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T004";
const NONE: Capability[] = [];
const TIMEOUT_MS = 120_000;
const version = GIT === null ? "none" : gitVersion(GIT);
const observe = (fact: string, value: unknown) => console.log(`OBSERVATION ${TASK}: ${fact} = ${JSON.stringify(value)} (${version})`);
const size = (path: string) => (existsSync(path) ? statSync(path).size : 0);

describe("T004 research.md R1: submodule add", () => {
  caseTest(TASK, "add without file transport exits 128 and adds nothing", NONE, () => {
    const w = world("f025-r1-transport", { checkout: false });
    const plain = join(w.root, "plain.gitconfig");
    writeFileSync(plain, readFileSync(FIXTURE_GLOBAL_CONFIG));
    const before = bytesBelow(w.sup.dir);
    const r = probeGit(w, w.sup.dir, ["submodule", "add", "--", w.solo.url, "libs/new"], { GIT_CONFIG_GLOBAL: plain });
    observe("add without protocol.file.allow exit", r.code);
    expect(r.code).toBe(128);
    // Git writes `.git/modules` parts before the clone fails.
    const after = bytesBelow(w.sup.dir);
    observe("files changed by the refused add", Object.keys(after).filter((k) => after[k] !== before[k]));
    expect(existsSync(join(w.sup.dir, "libs", "new"))).toBe(false);
  }, TIMEOUT_MS);

  caseTest(TASK, "add stages an unstaged .gitmodules edit with the new section", NONE, () => {
    const w = world("f025-r1-staged", { checkout: false });
    writeFileSync(join(w.sup.dir, ".gitmodules"), `${readFileSync(join(w.sup.dir, ".gitmodules"), "utf8")}# user edit\n`);
    const r = probeGit(w, w.sup.dir, ["submodule", "add", "--", w.solo.url, "libs/new"]);
    const staged = g(w, w.sup.dir, ["show", ":.gitmodules"]);
    const unstaged = probeGit(w, w.sup.dir, ["diff", "--quiet", "--", ".gitmodules"]).code;
    observe("add with an unstaged .gitmodules edit: exit, edit staged, unstaged diff exit", [r.code, staged.includes("# user edit"), unstaged]);
    expect([r.code, staged.includes("# user edit"), unstaged]).toEqual([0, true, 0]);
  }, TIMEOUT_MS);

  caseTest(TASK, "add with an existing stored repository exits 128 and keeps it", NONE, () => {
    const w = world("f025-r1-kept", { checkout: false });
    const stored = join(w.sup.dir, ".git", "modules", "libs", "new");
    mkdirSync(stored, { recursive: true });
    g(w, stored, ["init", "-q", "--bare"]);
    const before = bytesBelow(stored);
    const r = probeGit(w, w.sup.dir, ["submodule", "add", "--", w.solo.url, "libs/new"]);
    observe("add with a stored repository exit", r.code);
    expect(r.code).toBe(128);
    expect(bytesBelow(stored)).toEqual(before);
  }, TIMEOUT_MS);

  caseTest(TASK, "add into an existing empty folder exits 128 and changes nothing", NONE, () => {
    const w = world("f025-r1-empty", { checkout: false });
    mkdirSync(join(w.sup.dir, "libs", "new"), { recursive: true });
    const before = bytesBelow(w.sup.dir);
    const r = probeGit(w, w.sup.dir, ["submodule", "add", "--", w.solo.url, "libs/new"]);
    observe("add into an empty folder: exit, files changed, folder entries", [r.code, Object.keys(bytesBelow(w.sup.dir)).filter((k) => before[k] === undefined), readdirSync(join(w.sup.dir, "libs", "new")).length]);
    expect(r.code).toBe(128);
    expect(bytesBelow(w.sup.dir)).toEqual(before);
  }, TIMEOUT_MS);

  caseTest(TASK, "rev-parse --git-path modules/<name> names the stored repository in the main and in a linked worktree", NONE, () => {
    const w = world("f025-r1-gitpath");
    const main = g(w, w.sup.dir, ["rev-parse", "--path-format=absolute", "--git-path", `modules/${CORE}`]).trim();
    const linked = join(w.root, "linked");
    g(w, w.sup.dir, ["worktree", "add", "-q", "--detach", linked]);
    const other = g(w, linked, ["rev-parse", "--path-format=absolute", "--git-path", `modules/${CORE}`]).trim();
    const gitDir = g(w, subDir(w), ["rev-parse", "--path-format=absolute", "--git-dir"]).trim();
    observe("git-path in the main worktree equals the submodule Git folder", main === gitDir);
    observe("git-path in a linked worktree is below its own Git folder", other.includes("/worktrees/linked/modules/"));
    expect([main === gitDir, other.includes("/worktrees/linked/modules/")]).toEqual([true, true]);
  }, TIMEOUT_MS);

  caseTest(TASK, "a parent-local url.<base>.insteadOf and other clone settings", NONE, () => {
    const w = world("f025-r1-insteadof", { checkout: false });
    g(w, w.sup.dir, ["config", "--local", `url.${w.root.replaceAll("\\", "/")}/missing/.insteadOf`, w.solo.url.slice(0, w.solo.url.lastIndexOf("/") + 1)]);
    const r = probeGit(w, w.sup.dir, ["submodule", "add", "--", w.solo.url, "libs/new"]);
    const url = g(w, w.sup.dir, ["config", "--local", "submodule.libs/new.url"], [0, 1]).trim();
    observe("add with a parent-local insteadOf that names a missing folder: exit, settings URL kept as typed", [r.code, url === w.solo.url]);
    observe("core.sshCommand, http.*, credential.* of the parent in the clone", "not probed: needs an ssh or http endpoint");
  }, TIMEOUT_MS);

  caseTest(TASK, "a parent-local clean filter of .gitmodules runs in add", NONE, () => {
    const w = world("f025-r1-filter", { checkout: false });
    const marker = join(w.root, "clean.marker");
    g(w, w.sup.dir, ["config", "--local", "filter.m.clean", `printf x >> '${marker.replaceAll("\\", "/")}'; cat`]);
    writeFileSync(join(w.sup.dir, ".git", "info", "attributes"), ".gitmodules filter=m\n");
    const r = probeGit(w, w.sup.dir, ["submodule", "add", "--", w.solo.url, "libs/new"]);
    observe("add: exit, clean filter ran", [r.code, size(marker) > 0]);
    expect([r.code, size(marker) > 0]).toEqual([0, true]);
  }, TIMEOUT_MS);
});

describe("T004 research.md R2: the input checks", () => {
  caseTest(TASK, "check-ignore --stdin -z exits 0 for an ignored path, 1 for a path that is not ignored, 128 without --stdin", NONE, () => {
    const w = world("f025-r2-ignore", { checkout: false });
    writeFileSync(join(w.sup.dir, ".git", "info", "exclude"), "vendor/\n");
    const ignored = probeGit(w, w.sup.dir, ["check-ignore", "--stdin", "-z"], {}, "vendor/x\0").code;
    const plain = probeGit(w, w.sup.dir, ["check-ignore", "--stdin", "-z"], {}, "libs/x\0").code;
    const bad = probeGit(w, w.sup.dir, ["check-ignore", "-z", "libs/x"]).code;
    observe("check-ignore exit for ignored, not ignored, -z without --stdin", [ignored, plain, bad]);
    expect([ignored, plain, bad]).toEqual([0, 1, 128]);
  }, TIMEOUT_MS);

  caseTest(TASK, "check-ref-format --branch exits 0 for a valid name and 128 for -x and a..b", NONE, () => {
    const w = world("f025-r2-ref", { checkout: false });
    const codes = ["feat/a", "-x", "a..b"].map((name) => probeGit(w, w.sup.dir, ["check-ref-format", "--branch", name]).code);
    observe("check-ref-format --branch exit for feat/a, -x, a..b", codes);
    expect(codes).toEqual([0, 128, 128]);
  }, TIMEOUT_MS);
});
