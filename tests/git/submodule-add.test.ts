// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 T015: the `submodule-add` action (spec FR-010 to FR-018, plan.md D3, research.md R1 and R2).
// Each refusal keeps every byte of the fixture. An input refusal starts no Git process.

import { describe, expect } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { caseTest, type Capability } from "./service-harness";
import { bytesBelow, CORE, expectSafeSteps, g, localConfig, outcome, refusalOf, refused, review, reviewed, run, statusOf, stepsOf, SUCCEEDED, withWorld, world } from "./submodule-manage-harness";
import { actionsOf, reviewOk, updateSubmodules } from "./submodule-harness";

printOrigin("../../src/git-service/submodule-manage.ts", import.meta.dir);
useFixtureRoot();

const TASK = "T015";
const SHELL: Capability[] = ["shell-double"];
const WINDOWS_PATHS: Capability[] = ["shell-double", "windows-path-rules"];
const TIMEOUT_MS = 180_000;
const NEW = "libs/new";
const add = (url: string, path = NEW, branch: string | null = null) => ({ action: "submodule-add", url, path, branch });
type AddRun = { action: string; added: boolean; parts: Record<string, boolean>; nested: boolean; exitCode?: number | null };
const gitDirOf = (w: ReturnType<typeof world>, path: string) => `${w.sup.dir.replaceAll("\\", "/")}/.git/modules/${path}`;

async function expectRefused(w: ReturnType<typeof world>, name: string, payload: object, expected: object, noProcess = false): Promise<void> {
  const before = bytesBelow(w.root);
  await withWorld(w, name, async (service, r) => {
    const from = service.runner.calls.length;
    expect<unknown>(refusalOf(await review(service, r, payload))).toEqual(expected);
    if (noProcess) expect(service.runner.calls.length).toBe(from);
    expect(stepsOf(service, from)).toEqual([]);
  });
  expect(bytesBelow(w.root)).toEqual(before);
}

describe("T015 Add success", () => {
  caseTest(TASK, "Add clones, stages the gitlink and .gitmodules, and writes the settings URL", SHELL, async () => {
    const w = world("f025-add-ok");
    await withWorld(w, "f025-add-ok", async (service, r) => {
      const rv = await reviewed(service, r, add(w.solo.url, NEW, "main"));
      expect(rv.plan).toEqual({ path: NEW, relativeUrl: false, storedRepository: gitDirOf(w, NEW), recordedAbsent: ["folder", "stored-repository"] });
      const from = service.runner.calls.length;
      const response = await run<AddRun>(service, r, rv.workbenchToken);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(response.result).toEqual({ action: "submodule-add", added: true, parts: { storedRepository: true, folder: true, modulesSection: true, indexEntry: true, settingsSection: true }, nested: false, exitCode: 0 });
      const steps = stepsOf(service, from);
      expect(steps.map((a) => a.slice(1))).toEqual([["submodule", "add", "--progress", "--branch=main", "--", w.solo.url, NEW]]);
      expect(service.runner.calls.slice(from).filter((c) => c.environmentPolicy === "network").length).toBe(1);
      expectSafeSteps(steps);
    });
    expect(statusOf(w).map((rec) => rec.slice(0, 5) + rec.slice(rec.lastIndexOf(" ") + 1)).sort()).toEqual(["1 A. libs/new", "1 M. .gitmodules"]);
    expect(g(w, w.sup.dir, ["ls-files", "-s", "--", NEW]).startsWith("160000 ")).toBe(true);
    expect(g(w, w.sup.dir, ["show", ":.gitmodules"])).toContain(`[submodule "${NEW}"]`);
    expect(localConfig(w, w.sup.dir)[`submodule.${NEW}.url`]).toEqual([w.solo.url]);
    expect(existsSync(join(w.sup.dir, "libs", "new", "solo.txt"))).toBe(true);
  }, TIMEOUT_MS);

  caseTest(TASK, "a relative URL gets the note", SHELL, async () => {
    const w = world("f025-add-relative");
    await withWorld(w, "f025-add-relative", async (service, r) => {
      const rv = await reviewed(service, r, add("../solo.git"));
      expect(rv.plan).toEqual({ path: NEW, relativeUrl: true, storedRepository: gitDirOf(w, NEW), recordedAbsent: ["folder", "stored-repository"] });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "Add initializes no nested submodule of the new submodule, and the result names it (FR-017)", SHELL, async () => {
    const w = world("f025-add-nested");
    const superUrl = `${w.root.replaceAll("\\", "/")}/super.git`;
    await withWorld(w, "f025-add-nested", async (service, r) => {
      const rv = await reviewed(service, r, add(superUrl, "libs/sup"));
      const response = await run<AddRun>(service, r, rv.workbenchToken);
      expect({ ...outcome(response), nested: response.result!.nested }).toEqual({ ...SUCCEEDED, nested: true });
      expect(readdirSync(join(w.sup.dir, "libs", "sup", "libs", "core"))).toEqual([]);
      // The 001 FR-053 notice counts this row. The Update of the notice clones it, and the equal full read keeps the snapshot ID (T049).
      const full = async () => (await service.readWorkspace(r.repositoryId, { refresh: false, check: "full" })).result!;
      const before = await full();
      const plan = await reviewOk(service, r.repositoryId, before);
      expect(actionsOf(plan)).toMatchObject({ "libs/sup": "none", "libs/sup/libs/core": "clone" });
      expect(outcome(await updateSubmodules(service, r.repositoryId, plan))).toEqual(SUCCEEDED);
      const after = await full();
      expect(after.snapshotId).toBe(before.snapshotId);
      expect(actionsOf(await reviewOk(service, r.repositoryId, after))).toMatchObject({ "libs/sup": "none", "libs/sup/libs/core": "none" });
    });
  }, TIMEOUT_MS);
});

describe("T015 Add input refusals start no Git process", () => {
  const cases: [string, (w: ReturnType<typeof world>) => object, object, Capability[]][] = [
    ["a URL with a password", () => add("https://u:secret@example.invalid/r.git"), refused("url-password"), SHELL],
    ["a URL with a password before an escaped @", () => add("https://u:SAMPLE%40example.invalid/r.git"), refused("url-password"), SHELL],
    ["an ssh URL with an escaped password", () => add("ssh://u%3ASAMPLE%40example.invalid/r.git"), refused("url-password"), SHELL],
    ["a helper URL with a password", () => add("https::https://u:SAMPLE@example.invalid/r.git"), refused("url-password"), SHELL],
    ["an http URL with an escaped colon in the user name", () => add("https://u%3Aname@example.invalid/r.git"), refused("url-user-info"), SHELL],
    ["an http URL with three slashes", () => add("https:///SAMPLE@example.invalid/r.git"), refused("url-user-info"), SHELL],
    ["an http URL with an escaped @", () => add("https://SAMPLE%40example.invalid/r.git"), refused("url-user-info"), SHELL],
    ["an http URL with user information", () => add("https://u@example.invalid/r.git"), refused("url-user-info"), SHELL],
    ["a URL with a control character", () => add("https://example.invalid/r\u0007.git"), refused("url-control"), SHELL],
    ["a URL that starts with -", () => add("-uhttps://example.invalid/r.git"), refused("url-option"), SHELL],
    ["a path with ..", (w) => add(w.solo.url, "libs/../x"), refused("path"), SHELL],
    ["a path part .git", (w) => add(w.solo.url, "libs/.GIT"), refused("path"), SHELL],
    ["a reserved Windows name", (w) => add(w.solo.url, "con/x"), refused("path-name", { part: "con" }), WINDOWS_PATHS],
    // T051: `git submodule add` reads its path as a pathspec, so pathspec magic must not reach Git.
    ["a path that starts with pathspec magic", (w) => add(w.solo.url, ":(glob)libs/new"), refused("path-name", { part: ":(glob)libs" }), WINDOWS_PATHS],
    ["a branch that starts with -", (w) => add(w.solo.url, NEW, "-x"), refused("branch"), SHELL],
  ];
  for (const [label, payload, expected, needs] of cases) {
    caseTest(TASK, label, needs, async () => {
      const w = world(`f025-add-input-${cases.findIndex((c) => c[0] === label)}`, { checkout: false });
      await expectRefused(w, `f025-add-input-${label.length}`, payload(w), expected, true);
    }, TIMEOUT_MS);
  }
});

describe("T015 Add state refusals keep every byte", () => {
  caseTest(TASK, "a branch name that Git refuses refuses branch", SHELL, async () => {
    const w = world("f025-add-branch");
    await expectRefused(w, "f025-add-branch", add(w.solo.url, NEW, "a..b"), refused("branch"));
  }, TIMEOUT_MS);

  caseTest(TASK, "an unstaged .gitmodules change refuses gitmodules-changed", SHELL, async () => {
    const w = world("f025-add-gitmodules");
    writeFileSync(join(w.sup.dir, ".gitmodules"), "# edit\n", { flag: "a" });
    await expectRefused(w, "f025-add-gitmodules", add(w.solo.url), refused("gitmodules-changed"));
  }, TIMEOUT_MS);

  caseTest(TASK, "an index entry at or below the path refuses tracked", SHELL, async () => {
    const w = world("f025-add-tracked");
    await expectRefused(w, "f025-add-tracked", add(w.solo.url, "libs"), refused("tracked"));
  }, TIMEOUT_MS);

  caseTest(TASK, "a path inside another submodule refuses inside-submodule", SHELL, async () => {
    const w = world("f025-add-inside");
    await expectRefused(w, "f025-add-inside", add(w.solo.url, `${CORE}/inner`), refused("inside-submodule", { path: CORE }));
  }, TIMEOUT_MS);

  caseTest(TASK, "an ignored path refuses ignored", SHELL, async () => {
    const w = world("f025-add-ignored");
    writeFileSync(join(w.sup.dir, ".git", "info", "exclude"), "vendor/\n");
    await expectRefused(w, "f025-add-ignored", add(w.solo.url, "vendor/lib"), refused("ignored"));
  }, TIMEOUT_MS);

  // Research.md R1 probe: Git 2.56 `submodule add` exits 128 for an existing empty folder ("already exists and is not a valid git repo").
  caseTest(TASK, "an empty existing folder refuses folder-exists", SHELL, async () => {
    const w = world("f025-add-empty");
    mkdirSync(join(w.sup.dir, "libs", "new"), { recursive: true });
    await expectRefused(w, "f025-add-empty", add(w.solo.url), refused("folder-exists", { path: NEW }));
    expect(readdirSync(join(w.sup.dir, "libs", "new"))).toEqual([]);
  }, TIMEOUT_MS);

  caseTest(TASK, "a folder with an entry refuses folder-exists", SHELL, async () => {
    const w = world("f025-add-folder");
    mkdirSync(join(w.sup.dir, "libs", "new"), { recursive: true });
    writeFileSync(join(w.sup.dir, "libs", "new", "user.txt"), "user work\n");
    await expectRefused(w, "f025-add-folder", add(w.solo.url), refused("folder-exists", { path: NEW }));
  }, TIMEOUT_MS);

  // A junction needs no privilege on Windows. POSIX ignores the type.
  caseTest(TASK, "a folder link on the path, or at the path, refuses path-link", SHELL, async () => {
    const w = world("f025-add-link");
    const outside = join(w.root, "outside");
    mkdirSync(outside);
    symlinkSync(outside, join(w.sup.dir, "linked"), "junction");
    await expectRefused(w, "f025-add-link-part", add(w.solo.url, "linked/new"), refused("path-link"));
    await expectRefused(w, "f025-add-link-leaf", add(w.solo.url, "linked"), refused("path-link"));
  }, TIMEOUT_MS);

  caseTest(TASK, "a kept stored repository refuses kept-git-folder with its folder", SHELL, async () => {
    const w = world("f025-add-kept");
    const kept = join(w.sup.dir, ".git", "modules", "libs", "new");
    mkdirSync(kept, { recursive: true });
    g(w, kept, ["init", "-q", "--bare"]);
    await expectRefused(w, "f025-add-kept", add(w.solo.url), refused("kept-git-folder", { folder: gitDirOf(w, NEW) }));
  }, TIMEOUT_MS);

  caseTest(TASK, "a .gitmodules section with the same name refuses name-taken", SHELL, async () => {
    const w = world("f025-add-name");
    const path = join(w.sup.dir, ".gitmodules");
    writeFileSync(path, `${readFileSync(path, "utf8")}[submodule "${NEW}"]\n\tpath = other\n\turl = ../solo.git\n`);
    g(w, w.sup.dir, ["commit", "-q", "-a", "-m", "name"]);
    await expectRefused(w, "f025-add-name", add(w.solo.url), refused("name-taken", { name: NEW }));
  }, TIMEOUT_MS);

  caseTest(TASK, "a submodule.<name>.gitdir setting refuses gitdir-config", SHELL, async () => {
    const w = world("f025-add-gitdir");
    g(w, w.sup.dir, ["config", "--local", `submodule.${CORE}.gitdir`, "elsewhere"]);
    await expectRefused(w, "f025-add-gitdir", add(w.solo.url), refused("gitdir-config"));
  }, TIMEOUT_MS);
});
