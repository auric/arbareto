// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T222: `reviewSubmodules` and the `submoduleNotice` of `readWorkspace` (contract §12 "Discovery notice", "Review reads", "Plan", "Refusals", "Trust").
// `src/git-service/submodule-review.ts` and the notice of `src/git-service/status.ts` come with T229. T229 registers `reviewSubmodules`, and T230 registers `updateSubmodules`.
// The programs, the marks, the bounds, and the 1,024-row reviews are in `submodule-review-*.test.ts`.

import { describe, expect } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { SUBMODULE_REVIEW_SUBMODULES, WINDOWS_COMMAND_LINE_UNITS } from "../../src/contracts/limits";
import { redactUrlUserInfo, type SubmoduleAction } from "../../src/contracts/submodules";
import { printOrigin } from "../origin";
import { FIXTURE_ROOT, ownedGit, useFixtureRoot } from "./fixture-root";
import { reuseFixtures } from "./fixture-template";
import { buildF27, buildF28, buildF29, F27_TOKEN_URL, put, type Built, type F27Variant, type F28Variant } from "./fixtures";
import { rawIndexDigest, refState, workingFileDigests } from "./git-oracle";
import { gitPath, readOk, TIMEOUT_MS, valuesOf } from "./hunk-harness";
import { caseTest, withFsCalls } from "./service-harness";
import {
  actionsOf,
  callsSince,
  commandOf,
  copySuper,
  fixtureGit,
  gitLocation,
  globalEnv,
  invalidGitFolder,
  moduleDirOf,
  NOTES,
  oracleOf,
  ranCanaries,
  reviewSubmodules,
  rowOf,
  saveCommand,
  submoduleCalls,
  superOf,
  TEXTS,
  underTestSubmodule,
  UPDATE_TEXT,
  updateCommand,
  withFixture,
  type SubmoduleRefusal,
} from "./submodule-harness";
import { TASK, SHELL, reviewCase, review, reviewed, gitlinks, expectedNotice, noticeOf, configValue, passReviewBound, unitsOf, fillPatchBatch } from "./submodule-review-harness";

printOrigin("../../src/contracts/submodules.ts", import.meta.dir);

useFixtureRoot();
reuseFixtures();

describe("notice (contract §12 \"Discovery notice\")", () => {
  for (const variant of ["base", "behind-present", "behind-fetch"] as const) {
    caseTest(TASK, `F27 ${variant}: readWorkspace reports the uninitialized and the behind submodules, and starts no Git process inside a submodule`, SHELL, () => {
      const b = buildF27(gitPath(), `t222-notice-${variant}`, variant);
      return withFixture(b, `t222-notice-${variant}`, async (service) => {
        await underTestSubmodule("status");
        const { repositoryId } = await service.register(superOf(b));
        const read = await readOk(service, repositoryId);
        const paths = expectedNotice(b, superOf(b));
        expect(noticeOf(read)).toEqual({ count: paths.length, paths, filter: "applied" });
        expect(submoduleCalls(service, superOf(b)).map((c) => c.arguments)).toEqual([]);
      });
    }, TIMEOUT_MS);
  }

  caseTest(TASK, `F28 inactive: an explicit submodule.<name>.active=false excludes the gitlink from the notice`, SHELL, () => {
    const b = buildF28(gitPath(), "t222-notice-inactive", "inactive");
    return withFixture(b, "t222-notice-inactive", async (service) => {
      await underTestSubmodule("status");
      const { repositoryId } = await service.register(superOf(b));
      const paths = expectedNotice(b, superOf(b), ["solo"]);
      expect(paths).not.toContain("solo");
      expect(noticeOf(await readOk(service, repositoryId))).toEqual({ count: paths.length, paths, filter: "applied" });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, `F29 base: readWorkspace starts no Git process inside a submodule, and no submodule canary runs`, SHELL, () => {
    const b = buildF29(gitPath(), "t222-notice-f29", "base");
    return withFixture(b, "t222-notice-f29", async (service) => {
      await underTestSubmodule("status");
      const { repositoryId } = await service.register(superOf(b));
      const read = await readOk(service, repositoryId);
      expect(ranCanaries(b)).toEqual([]);
      expect(submoduleCalls(service, superOf(b)).map((c) => c.arguments)).toEqual([]);
      const paths = expectedNotice(b, superOf(b));
      expect(paths).toContain("mid");
      expect(noticeOf(read)).toEqual({ count: paths.length, paths, filter: "applied" });
    });
  }, TIMEOUT_MS);
});

describe("plan (contract §12 \"Plan\")", () => {
  // The builder notes of each F27 variant (tests/git/fixtures.ts `buildF27`). Git's own update in a copy confirms each target.
  const ACTIONS: Record<F27Variant, Record<string, SubmoduleAction>> = {
    base: { mid: "clone", solo: "clone" },
    "behind-present": { mid: "clone", solo: "checkout" },
    "behind-fetch": { mid: "clone", solo: "fetch-checkout" },
    "deinit-kept": { mid: "clone", solo: "reuse" },
    "update-none": { mid: "clone", solo: "skip" },
    "literal-paths": { "sub[1]": "clone", sub1: "clone" },
    "kept-remote": { mid: "clone", solo: "reuse" },
    spaces: { mid: "clone", "sub dir/é sub": "clone" },
    "token-url": { mid: "clone", solo: "clone", review: "clone" },
    "unreachable-target": { mid: "clone", solo: "fetch-checkout" },
    "headless-kept": { mid: "reuse", solo: "clone" },
  };
  const FETCHES: Partial<Record<F27Variant, string[]>> = { "behind-fetch": ["solo"], "kept-remote": ["solo"], "unreachable-target": ["solo"] };

  for (const variant of Object.keys(ACTIONS) as F27Variant[]) {
    reviewCase(`F27 ${variant}: each row has the action and the notes that Git's own update in a copy confirms, and each URL equals the configured or .gitmodules value`, () => {
      const b = buildF27(gitPath(), `t222-plan-${variant}`, variant);
      const sup = superOf(b);
      const subs = b.facts.notes.submodules as Record<string, { name: string; url: string; recorded: string; head: string | null }>;
      const before = Object.fromEntries(Object.keys(ACTIONS[variant]).map((p) => [p, configValue(b, sup, ["--local", "--get", `submodule.${subs[p]!.name}.url`])]));
      const oracle = b.facts.notes.oracle === null ? null : oracleOf(b, "oracle-copy");
      return withFixture(b, `t222-plan-${variant}`, async (service) => {
        const { r } = await reviewed(service, b);
        expect(r.response.state).toBe("succeeded");
        expect(actionsOf(r)).toEqual(ACTIONS[variant]);
        for (const [path, action] of Object.entries(ACTIONS[variant])) {
          const row = rowOf(r, path);
          const s = subs[path]!;
          expect({ path, depth: row.depth, target: row.target, url: row.url }).toEqual({ path, depth: 0, target: s.recorded, url: redactUrlUserInfo(before[path] ?? s.url) });
          if (oracle !== null) expect({ path, oracle: action === "skip" ? undefined : s.recorded }).toEqual({ path, oracle: oracle.heads[path] });
          const expected: string[] = [];
          const registered = oracle !== null && before[path] === null && oracle.keys[`submodule.${s.name}.url`] !== undefined;
          if (registered) expected.push(NOTES.registers);
          if (before[path] === null && /^\.\.?\//.test(s.url)) expected.push(NOTES.relative);
          if ((FETCHES[variant] ?? []).includes(path)) expected.push(NOTES.fetches);
          if (s.head !== null && s.head !== s.recorded) expected.push(NOTES.moves(s.head, s.recorded));
          expect({ path, notes: row.notes }).toEqual({ path, notes: expect.arrayContaining(expected) });
        }
        if (variant === "token-url") {
          expect(rowOf(r, "review").url).toBe(redactUrlUserInfo(F27_TOKEN_URL));
          expect(rowOf(r, "review").url).toContain("<redacted>");
          // The token never leaves the service: no response and no log record holds it.
          expect(JSON.stringify(service.responses).includes("TOKEN")).toBe(false);
          expect(JSON.stringify(service.log()).includes("TOKEN")).toBe(false);
        }
      });
    });
  }

  reviewCase(`F27 behind-present at its target and initialized recursively: the row is none, and the nested row has depth 1 and its parent row`, () => {
    const b = buildF27(gitPath(), "t222-plan-none", "behind-present");
    const sup = superOf(b);
    const subs = b.facts.notes.submodules as Record<string, { recorded: string }>;
    fixtureGit(b, sup, ["submodule", "update", "--init", "--recursive", "-q", "--", "mid"]);
    fixtureGit(b, join(sup, "solo"), ["checkout", "-q", "--detach", subs.solo!.recorded]);
    return withFixture(b, "t222-plan-none", async (service) => {
      const { r } = await reviewed(service, b);
      expect(actionsOf(r)).toEqual({ mid: "none", solo: "none", "mid/leaf": "none" });
      const nested = rowOf(r, "mid/leaf");
      expect({ depth: nested.depth, parent: nested.parentRowId }).toEqual({ depth: 1, parent: rowOf(r, "mid").rowId });
    });
  });

  // Git keeps the submodule Git directories of a linked worktree in its own `modules` folder (`rev-parse --git-path modules`), not in the common directory.
  reviewCase(`F27 base in a linked worktree: a kept Git folder of that worktree makes the row reuse`, () => {
    const b = buildF27(gitPath(), "t222-plan-linked", "base");
    const linked = join(b.root, "linked");
    fixtureGit(b, superOf(b), ["worktree", "add", "-q", "--detach", linked]);
    fixtureGit(b, linked, ["submodule", "update", "--init", "-q", "--", "solo"]);
    fixtureGit(b, linked, ["submodule", "deinit", "-q", "-f", "--", "solo"]);
    const modules = fixtureGit(b, linked, ["rev-parse", "--path-format=absolute", "--git-path", "modules"]).trim();
    expect(existsSync(join(modules, "solo"))).toBe(true);
    return withFixture(b, "t222-plan-linked", async (service) => {
      const { r } = await reviewed(service, b, linked);
      expect(actionsOf(r)).toEqual({ mid: "clone", solo: "reuse" });
    });
  });

  reviewCase(`F27 unreachable-target: the row is fetch-checkout, and the runner sees rev-list -n 1 <target> --not --all in that submodule`, () => {
    const b = buildF27(gitPath(), "t222-plan-unreachable", "unreachable-target");
    const { path, target } = b.facts.notes.unreachable as { path: string; target: string };
    return withFixture(b, "t222-plan-unreachable", async (service) => {
      const { r } = await reviewed(service, b);
      expect(rowOf(r, path).action).toBe("fetch-checkout");
      const reach = submoduleCalls(service, superOf(b)).filter((c) => relative(join(superOf(b), path), resolve(superOf(b), gitLocation(c.arguments)!)) === "");
      expect(reach.map((c) => commandOf(c.arguments))).toContainEqual(["rev-list", "-n", "1", target, "--not", "--all"]);
    });
  });

  // The kept `solo` folder of F27 kept-remote: `origin` names a missing folder, and `good` names the `solo` remote.
  const keptRemotes = (b: Built, kept: string) =>
    Object.fromEntries(["origin", "good"].map((n) => [n, configValue(b, b.root, ["--file", join(kept, "config"), "--get", `remote.${n}.url`])]));

  reviewCase(`F27 kept-remote: the reuse row lists both remotes, redacted, and marks origin; without the matching remote it shows the differs note`, () => {
    const b = buildF27(gitPath(), "t222-kept-remotes", "kept-remote");
    const kept = join(b.root, (b.facts.notes.kept as Record<string, string>).solo!);
    const urls = keptRemotes(b, kept);
    const copy = copySuper(b, "super-one-remote");
    fixtureGit(b, b.root, ["--git-dir", moduleDirOf(b, copy, "solo"), "remote", "remove", "good"]);
    return withFixture(b, "t222-kept-remotes", async (service) => {
      const { r } = await reviewed(service, b);
      const row = rowOf(r, "solo");
      expect(row.remotes).toHaveLength(2);
      expect(row.remotes).toEqual(expect.arrayContaining([{ name: "origin", url: urls.origin, default: true }, { name: "good", url: urls.good, default: false }]));
      expect(row.notes).not.toContain(NOTES.remotesDiffer);
      const one = await reviewed(service, b, copy);
      expect(rowOf(one.r, "solo").notes).toContain(NOTES.remotesDiffer);
    });
  });

  reviewCase(`F27 kept-remote: a kept remote URL with a token shows <redacted> in the row, and no response or log holds the token`, () => {
    const b = buildF27(gitPath(), "t222-plan-kept-token", "kept-remote");
    const kept = join(b.root, (b.facts.notes.kept as Record<string, string>).solo!);
    fixtureGit(b, b.root, ["--git-dir", kept, "remote", "set-url", "good", "https://u:TOKEN@host.example/solo.git"]);
    return withFixture(b, "t222-plan-kept-token", async (service) => {
      const { r } = await reviewed(service, b);
      expect(rowOf(r, "solo").remotes).toContainEqual({ name: "good", url: "https://<redacted>@host.example/solo.git", default: false });
      expect(JSON.stringify(service.responses).includes("TOKEN")).toBe(false);
      expect(JSON.stringify(service.log()).includes("TOKEN")).toBe(false);
    });
  });

  reviewCase(`F28 inactive: active=false without submodule.active gives the activation note`, () => {
    const b = buildF28(gitPath(), "t222-plan-inactive", "inactive");
    return withFixture(b, "t222-plan-inactive", async (service) => {
      const { r } = await reviewed(service, b);
      expect(rowOf(r, "solo").notes).toContain(NOTES.activates);
    });
  });

  reviewCase(`F28 active-pathspec: a submodule outside the submodule.active pathspec is skip`, () => {
    const b = buildF28(gitPath(), "t222-plan-active-pathspec", "active-pathspec");
    return withFixture(b, "t222-plan-active-pathspec", async (service) => {
      const { r } = await reviewed(service, b);
      expect(actionsOf(r)).toEqual({ mid: "clone", solo: "skip" });
    });
  });

  reviewCase(`F27 update-none: the uninitialized update = none row is skip with the registration note`, () => {
    const b = buildF27(gitPath(), "t222-skip-update-none", "update-none");
    return withFixture(b, "t222-skip-update-none", async (service) => {
      const { r } = await reviewed(service, b);
      const row = rowOf(r, "solo");
      expect({ action: row.action, refusal: row.refusal }).toEqual({ action: "skip", refusal: null });
      expect(row.notes).toContain(NOTES.registers);
    });
  });

  reviewCase(`F27 base with .gitmodules update = rebase: the clone row does not refuse`, () => {
    const b = buildF27(gitPath(), "t222-plan-clone-rebase", "base");
    fixtureGit(b, superOf(b), ["config", "--file", ".gitmodules", "submodule.solo.update", "rebase"]);
    return withFixture(b, "t222-plan-clone-rebase", async (service) => {
      const { r } = await reviewed(service, b);
      expect({ action: rowOf(r, "solo").action, refusals: r.refusals }).toEqual({ action: "clone", refusals: [] });
    });
  });
});

describe("refusals (contract §12 \"Refusals\")", () => {
  type Expected = { path: string; reason: string; text: string; command: string | null; remedyText?: string };
  const unsaved = (b: Built): string => (b.facts.notes.unsaved as { commit: string }).commit;
  const kept = (b: Built, path: string) => resolve(b.root, (b.facts.notes.kept as Record<string, string>)[path]!);
  const mode = (b: Built, args: string[]) => configValue(b, superOf(b), args)!;
  const remoteName = (b: Built) => {
    const listing = fixtureGit(b, b.root, ["--git-dir", kept(b, "solo"), "config", "list", "-z"]).split("\0");
    const key = listing.map((e) => e.slice(0, e.indexOf("\n"))).find((k) => k.startsWith("remote.--"))!;
    return key.slice("remote.".length, -".url".length);
  };
  const CASES: [F28Variant, (b: Built) => Expected][] = [
    ["detached-unsaved", (b) => ({ path: "solo", reason: "unsaved-commits", text: TEXTS.unsavedCommits("solo", unsaved(b)), command: saveCommand({ worktree: join(superOf(b), "solo") }, unsaved(b)) })],
    ["deinit-unsaved", (b) => ({ path: "solo", reason: "unsaved-commits", text: TEXTS.unsavedCommits("solo", unsaved(b)), command: saveCommand({ gitDir: kept(b, "solo") }, unsaved(b)) })],
    ...(["update-merge", "update-rebase", "update-command"] as const).map(
      (v) => [v, (b: Built) => ({ path: "solo", reason: "update-mode", text: TEXTS.updateMode("solo", mode(b, ["--local", "--get", "submodule.solo.update"])), command: updateCommand(superOf(b), "solo"), remedyText: UPDATE_TEXT })] as [F28Variant, (b: Built) => Expected],
    ),
    ["gitmodules-command", (b) => ({ path: "solo", reason: "update-mode", text: TEXTS.updateMode("solo", mode(b, ["--file", ".gitmodules", "--get", "submodule.solo.update"])), command: updateCommand(superOf(b), "solo"), remedyText: UPDATE_TEXT })],
    ["no-url", () => ({ path: "orphan", reason: "no-url", text: TEXTS.noUrl("orphan"), command: null })],
    ["interrupted", () => ({ path: "solo", reason: "clone-interrupted", text: TEXTS.cloneInterrupted("solo"), command: null })],
    ["folder", () => ({ path: "solo", reason: "folder-not-empty", text: TEXTS.folderNotEmpty("solo"), command: null })],
    ["path", (b) => ({ path: shownPath(b.facts.notes.invalidPath as string), reason: "path", text: TEXTS.path(shownPath(b.facts.notes.invalidPath as string)), command: null })],
    ["remote-name", (b) => ({ path: "solo", reason: "remote-name", text: TEXTS.remoteName("solo", remoteName(b)), command: null })],
  ];
  // Data-model §5: each byte outside a well-formed UTF-8 sequence shows as a `\xNN` escape.
  function shownPath(hex: string): string {
    const bytes = Buffer.from(hex, "hex");
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let out = "";
    for (let at = 0; at < bytes.length; ) {
      const n = [1, 2, 3, 4].find((k) => {
        try {
          return decoder.decode(bytes.subarray(at, at + k)).length > 0;
        } catch {
          return false;
        }
      });
      out += n === undefined ? `\\x${bytes[at]!.toString(16).padStart(2, "0")}` : decoder.decode(bytes.subarray(at, at + n));
      at += n ?? 1;
    }
    return out;
  }
  const shape = (x: SubmoduleRefusal) => ({ path: x.path, reason: x.reason, text: x.text, command: x.remedy?.command ?? null, ...(x.remedy?.text === undefined ? {} : { remedyText: x.remedy.text }) });

  for (const [variant, expected] of CASES) {
    reviewCase(`F28 ${variant}: the review gives UNSUPPORTED_SUBMODULE with its reason, its contract §12 text and remedy, and no canary runs`, () => {
      const b = buildF28(gitPath(), `t222-refuse-${variant}`, variant);
      const want = expected(b);
      return withFixture(b, `t222-refuse-${variant}`, async (service) => {
        const { r } = await reviewed(service, b);
        expect(ranCanaries(b)).toEqual([]);
        expect(r.refusals.map(shape)).toEqual([want]);
        expect(rowOf(r, want.path).refusal).toBe(want.reason as never);
      });
    });
  }

  // Contract §12 "Refusals" `clone-interrupted`: the HEAD read after `rev-parse --verify -q HEAD` fails. F28 interrupted writes `ref: refs/heads/main`, so `show-ref --exists` exits 2.
  for (const [id, head, label, code] of [
    ["placeholder", "ref: refs/heads/.invalid\n", "Git's clone placeholder target fails the ref-name rules, so the review refuses clone-interrupted", undefined],
    ["loop", "ref: refs/heads/loop\n", "a symbolic-ref loop exits 128, and its valid no-recurse target gives GIT_FAILED", "GIT_FAILED"],
    ["no-ref", "no ref\n", "a HEAD file that makes both symbolic-ref reads exit 128 gives GIT_FAILED", "GIT_FAILED"],
  ] as const) {
    reviewCase(`F28 interrupted: ${label}`, () => {
      const name = `t222-interrupted-${id}`;
      const b = buildF28(gitPath(), name, "interrupted");
      const gitDir = resolve(b.root, (b.facts.notes.interrupted as { gitDir: string }).gitDir);
      writeFileSync(join(gitDir, "HEAD"), head);
      if (id === "loop") put(gitDir, "refs/heads/loop", "ref: refs/heads/loop\n");
      return withFixture(b, name, async (service) => {
        const { r } = await reviewed(service, b);
        expect({ code: r.response.code, refusals: r.refusals.map(shape) }).toEqual(code === undefined ? { code: undefined, refusals: [{ path: "solo", reason: "clone-interrupted", text: TEXTS.cloneInterrupted("solo"), command: null }] } : { code, refusals: [] });
      });
    });
  }

  // Contract §12 "Review reads": `--git-dir=.git` after `-C <submodule worktree>`. Without it, Git discovery from that folder finds the superproject.
  caseTest("T231", `a submodule .git folder whose HEAD is not valid ends the review failed with GIT_FAILED; no read in it succeeds, and no token goes out`, SHELL, () => {
    const b = buildF27(gitPath(), "t231-invalid-git", "base");
    const sup = superOf(b);
    invalidGitFolder(join(sup, "solo"));
    expect(fixtureGit(b, join(sup, "solo"), ["rev-parse", "--absolute-git-dir"])).toBe(fixtureGit(b, sup, ["rev-parse", "--absolute-git-dir"]));
    return withFixture(b, "t231-invalid-git", async (service) => {
      const { r } = await reviewed(service, b);
      const inside = submoduleCalls(service, sup);
      expect({ code: r.response.code, token: r.token, reads: inside.length > 0, succeeded: inside.filter((c) => c.exit?.exitCode === 0).map((c) => c.arguments) }).toEqual({ code: "GIT_FAILED", token: undefined, reads: true, succeeded: [] });
    });
  }, TIMEOUT_MS);

  // Git resolves a one-level HEAD target as a ref name (refs.c `refs_resolve_ref_unsafe`, REFNAME_ALLOW_ONELEVEL). Only `reftable` stores `HEAD -> master`: setup.c `validate_headref` refuses a `ref: master` HEAD file.
  for (const present of [false, true]) {
    reviewCase(`F28 detached-unsaved: a reftable HEAD -> master ${present ? "gives the commit of master" : "without master refuses clone-interrupted"}`, () => {
      const name = `t222-onelevel-${present ? "present" : "missing"}`;
      const b = buildF28(gitPath(), name, "detached-unsaved");
      const solo = join(superOf(b), "solo");
      fixtureGit(b, solo, ["refs", "migrate", "--ref-format=reftable"]);
      ownedGit(gitPath(), FIXTURE_ROOT, solo, ["update-ref", "--no-deref", "--stdin"], { env: globalEnv(b), input: Buffer.from("symref-update HEAD master\n") });
      if (present) fixtureGit(b, solo, ["update-ref", "master", unsaved(b)]);
      expect(fixtureGit(b, solo, ["symbolic-ref", "-q", "HEAD"])).toBe("master\n");
      return withFixture(b, name, async (service) => {
        const { r } = await reviewed(service, b);
        expect({ code: r.response.code, head: r.rows.find((row) => row.path === "solo")?.head, reasons: r.refusals.map((x) => x.reason) }).toEqual(present ? { code: undefined, head: unsaved(b), reasons: ["unsaved-commits"] } : { code: undefined, head: null, reasons: ["clone-interrupted"] });
      });
    });
  }

  reviewCase(`F28 path: the review gives reason path, starts no Git process inside a submodule, and every repository digest stays equal`, () => {
    const b = buildF28(gitPath(), "t222-refuse-path-digests", "path");
    const sup = superOf(b);
    const before = { index: rawIndexDigest(gitPath(), sup), files: workingFileDigests(sup), refs: refState(gitPath(), sup) };
    return withFixture(b, "t222-refuse-path-digests", async (service) => {
      const { r } = await reviewed(service, b);
      expect(r.refusals.map((x) => x.reason)).toEqual(["path"]);
      expect(submoduleCalls(service, sup).map((c) => c.arguments)).toEqual([]);
      expect({ index: rawIndexDigest(gitPath(), sup), files: workingFileDigests(sup), refs: refState(gitPath(), sup) }).toEqual(before);
    });
  });

  reviewCase(`F28 folder: the folder check reads no file data; an absent folder and an empty folder pass`, () => {
    const b = buildF28(gitPath(), "t222-folder-reads", "folder");
    const absent = copySuper(b, "super-absent");
    rmSync(join(absent, "solo"), { recursive: true });
    const empty = copySuper(b, "super-empty");
    rmSync(join(empty, "solo"), { recursive: true });
    mkdirSync(join(empty, "solo"));
    return withFixture(b, "t222-folder-reads", async (service) => {
      const folder = join(superOf(b), "solo");
      const { calls } = await withFsCalls(async () => expect((await reviewed(service, b)).r.refusals.map((x) => x.reason)).toEqual(["folder-not-empty"]));
      expect(calls.filter((c) => c.name === "open" && !relative(folder, c.path).startsWith(".."))).toEqual([]);
      for (const dir of [absent, empty]) {
        const { r } = await reviewed(service, b, dir);
        expect({ dir, action: rowOf(r, "solo").action, refusals: r.refusals }).toEqual({ dir, action: "reuse", refusals: [] });
      }
    });
  });

  reviewCase(`F28 prune: the review passes with a fetch-checkout row, because every ref counts; for-each-ref runs without --exclude`, () => {
    const b = buildF28(gitPath(), "t222-refuse-prune", "prune");
    return withFixture(b, "t222-refuse-prune", async (service) => {
      const { r } = await reviewed(service, b);
      expect({ action: rowOf(r, "solo").action, refusals: r.refusals }).toEqual({ action: "fetch-checkout", refusals: [] });
      const refs = callsSince(service).filter((c) => commandOf(c.arguments)[0] === "for-each-ref");
      expect(refs.length).toBeGreaterThan(0);
      expect(refs.flatMap((c) => c.arguments.filter((a) => a.startsWith("--exclude")))).toEqual([]);
    });
  });

  reviewCase(`F28 deinit-unsaved: the kept Git folder is read with --git-dir and --work-tree, and the review gives unsaved-commits`, () => {
    const b = buildF28(gitPath(), "t222-refuse-deinit", "deinit-unsaved");
    const dir = kept(b, "solo");
    return withFixture(b, "t222-refuse-deinit", async (service) => {
      const { r } = await reviewed(service, b);
      expect(r.refusals.map((x) => [x.path, x.reason])).toEqual([["solo", "unsaved-commits"]]);
      const reads = callsSince(service).filter((c) => commandOf(c.arguments)[0] === "for-each-ref" && c.arguments.some((a) => a.startsWith("--git-dir=") && relative(dir, a.slice(10)) === ""));
      expect(reads.map((c) => c.arguments.filter((a) => a.startsWith("--work-tree=")).map((a) => relative(dir, a.slice(12))))).toEqual([[""]]);
    });
  });

  reviewCase(`a nested kept folder with an unsaved HEAD that the walk finds gives unsaved-commits with the --git-dir save command`, () => {
    const b = buildF27(gitPath(), "t222-refuse-nested-kept", "base");
    const sup = superOf(b);
    fixtureGit(b, sup, ["submodule", "update", "--init", "--recursive", "-q", "--", "mid"]);
    const leaf = join(sup, "mid", "leaf");
    put(leaf, "local.txt", "local\n");
    fixtureGit(b, leaf, ["add", "--", "local.txt"]);
    fixtureGit(b, leaf, ["commit", "-q", "-m", "local"]);
    const commit = fixtureGit(b, leaf, ["rev-parse", "HEAD"]).trim();
    const leafDir = resolve(fixtureGit(b, leaf, ["rev-parse", "--absolute-git-dir"]).trim());
    fixtureGit(b, join(sup, "mid"), ["submodule", "deinit", "-q", "-f", "--", "leaf"]);
    return withFixture(b, "t222-refuse-nested-kept", async (service) => {
      const { r } = await reviewed(service, b);
      const found = r.refusals.filter((x) => x.reason === "unsaved-commits");
      expect(found.map((x) => ({ text: x.text, command: x.remedy?.command ?? null }))).toEqual([{ text: TEXTS.unsavedCommits(found[0]?.path ?? "", commit), command: saveCommand({ gitDir: leafDir }, commit) }]);
    });
  });

  reviewCase(`F28 detached-unsaved with update = merge: unsaved-commits comes before update-mode`, () => {
    const b = buildF28(gitPath(), "t222-refuse-two", "detached-unsaved");
    fixtureGit(b, superOf(b), ["config", "submodule.solo.update", "merge"]);
    return withFixture(b, "t222-refuse-two", async (service) => {
      const { r } = await reviewed(service, b);
      expect(r.refusals.map((x) => [x.path, x.reason])).toEqual([
        ["solo", "unsaved-commits"],
        ["solo", "update-mode"],
      ]);
    });
  });

  reviewCase(`a kept Git folder without a plan row that sets submodule.<name>.gitdir gives gitdir-config with its Git folder path and the update command without a path`, () => {
    const b = buildF27(gitPath(), "t222-refuse-kept-gitdir", "base");
    const sup = superOf(b);
    const extra = join(sup, ".git", "modules", "extra");
    fixtureGit(b, sup, ["init", "-q", "--bare", extra]);
    fixtureGit(b, b.root, ["config", "--file", join(extra, "config"), "submodule.x.gitdir", "elsewhere"]);
    return withFixture(b, "t222-refuse-kept-gitdir", async (service) => {
      const { r } = await reviewed(service, b);
      const found = r.refusals.filter((x) => x.reason === "gitdir-config");
      expect(found.map((x) => ({ at: relative(extra, x.path), text: x.text, command: x.remedy?.command ?? null }))).toEqual([{ at: "", text: TEXTS.gitdirConfig, command: updateCommand(sup) }]);
    });
  });

  // Git dies when it parses a `.gitmodules` update value `!command` or an unknown value, whatever the effective value (probe of 2026-10-09: exit 128).
  // The refusal names the value that refuses.
  for (const effective of ["none", "checkout"]) {
    reviewCase(`F28 gitmodules-command with effective update = ${effective}: the row refuses with update-mode and names the .gitmodules value`, () => {
      const b = buildF28(gitPath(), `t222-refuse-gitmodules-${effective}`, "gitmodules-command");
      const sup = superOf(b);
      fixtureGit(b, sup, ["config", "submodule.solo.update", effective]);
      const value = mode(b, ["--file", ".gitmodules", "--get", "submodule.solo.update"]);
      return withFixture(b, `t222-refuse-gitmodules-${effective}`, async (service) => {
        const { r } = await reviewed(service, b);
        expect(r.refusals.map(shape)).toEqual([{ path: "solo", reason: "update-mode", text: TEXTS.updateMode("solo", value), command: updateCommand(sup, "solo"), remedyText: UPDATE_TEXT }]);
        expect(rowOf(r, "solo").refusal).toBe("update-mode");
      });
    });
  }

  // Git `parse_submodule_update_type` knows `none`, `checkout`, `rebase`, `merge`, and `!command`. Another value exits 128 from either source, also for a clone (probe of 2026-10-09).
  for (const source of [".gitmodules", "local"] as const) {
    reviewCase(`F27 base with the ${source} update value foo: the clone row refuses with update-mode`, () => {
      const b = buildF27(gitPath(), `t222-refuse-unknown-${source.replace(".", "")}`, "base");
      const sup = superOf(b);
      fixtureGit(b, sup, ["config", ...(source === "local" ? [] : ["--file", ".gitmodules"]), "submodule.solo.update", "foo"]);
      return withFixture(b, `t222-refuse-unknown-${source.replace(".", "")}`, async (service) => {
        const { r } = await reviewed(service, b);
        expect(r.refusals.map(shape)).toEqual([{ path: "solo", reason: "update-mode", text: TEXTS.updateMode("solo", "foo"), command: updateCommand(sup, "solo"), remedyText: UPDATE_TEXT }]);
        expect({ action: rowOf(r, "solo").action, refusal: rowOf(r, "solo").refusal }).toEqual({ action: "clone", refusal: "update-mode" });
      });
    });
  }

  // The task names a test-injected bound. No seam lowers the §5 bound, so the copy holds one gitlink more than SUBMODULE_REVIEW_SUBMODULES.
  reviewCase(`F27 base with ${SUBMODULE_REVIEW_SUBMODULES + 1} gitlinks gives limit with the update command without a path`, () => {
    const b = buildF27(gitPath(), "t222-refuse-limit", "base");
    passReviewBound(b, superOf(b));
    return withFixture(b, "t222-refuse-limit", async (service) => {
      const { r } = await reviewed(service, b);
      const limit = r.refusals.filter((x) => x.reason === "limit");
      expect(limit.map((x) => ({ text: x.text, command: x.remedy?.command ?? null, remedyText: x.remedy?.text }))).toEqual([{ text: TEXTS.limit, command: updateCommand(superOf(b)), remedyText: UPDATE_TEXT }]);
    });
  });

  // Contract §6 "Process fields": the shell starts `executablePath`, and the command-line bound counts that program.
  // The added gitlinks fill one `diff-files` batch to the bound under `selectedPath`. Under `executablePath`, that batch is too long.
  reviewCase(`a diff-files batch that fits only under the selected Git path splits under the executable path, and the shell refuses no call`, () => {
    const b = buildF27(gitPath(), "t222-batch-units", "base");
    const sup = superOf(b);
    return withFixture(b, "t222-batch-units", async (service) => {
      const env = await service.request<{ selectedPath: string; executablePath: string }>("getEnvironment", {});
      const { selectedPath, executablePath } = env.result!;
      expect(executablePath.length).toBeGreaterThan(selectedPath.length);
      fillPatchBatch(b, sup, selectedPath);
      const from = callsSince(service).length;
      const { r } = await reviewed(service, b);
      const calls = callsSince(service, from);
      expect(calls.filter((c) => c.refused !== undefined).map((c) => c.refused)).toEqual([]);
      expect(r.response.code).not.toBe("INVALID_REQUEST");
      const batches = calls.filter((c) => commandOf(c.arguments)[0] === "diff-files").map((c) => c.arguments);
      const fixed = batches[0]!.slice(0, batches[0]!.indexOf("--") + 1);
      const paths = batches.flatMap((args) => args.slice(args.indexOf("--") + 1));
      expect(unitsOf(selectedPath, [...fixed, ...paths])).toBe(WINDOWS_COMMAND_LINE_UNITS);
      expect(batches.map((args) => unitsOf(executablePath, args) <= WINDOWS_COMMAND_LINE_UNITS)).toEqual([true, true]);
    });
  });

  reviewCase(`a copy with update-mode, gitdir-config, and limit beside unsaved-commits and no-url lists unsaved-commits and no-url first`, () => {
    const b = buildF28(gitPath(), "t222-refuse-order", "detached-unsaved");
    const sup = superOf(b);
    fixtureGit(b, sup, ["config", "submodule.solo.update", "merge"]);
    fixtureGit(b, sup, ["config", "submodule.solo.gitdir", join(b.root, "outside", "solo").replaceAll("\\", "/")]);
    const oid = gitlinks(b, sup).solo!;
    mkdirSync(join(sup, "orphan"));
    ownedGit(gitPath(), FIXTURE_ROOT, sup, ["update-index", "-z", "--index-info"], { input: Buffer.from(`160000 ${oid} 0\torphan\0`) });
    passReviewBound(b, sup);
    return withFixture(b, "t222-refuse-order", async (service) => {
      const { r } = await reviewed(service, b);
      const reasons = r.refusals.map((x) => x.reason);
      expect(reasons).toHaveLength(5);
      expect(reasons.slice(0, 2).sort()).toEqual(["no-url", "unsaved-commits"]);
      expect(reasons.slice(2).sort()).toEqual(["gitdir-config", "limit", "update-mode"]);
      const gitdir = r.refusals.find((x) => x.reason === "gitdir-config")!;
      expect({ text: gitdir.text, command: gitdir.remedy?.command ?? null }).toEqual({ text: TEXTS.gitdirConfig, command: updateCommand(sup) });
    });
  });

  reviewCase(`a test-injected folder read error gives REPOSITORY_UNAVAILABLE with the path, and no token goes out`, () => {
    const b = buildF27(gitPath(), "t222-refuse-folder-error", "deinit-kept");
    const folder = join(superOf(b), "solo");
    return withFixture(b, "t222-refuse-folder-error", async (service) => {
      await review();
      const { repositoryId } = await service.register(superOf(b));
      const read = await readOk(service, repositoryId);
      const { value: r } = await withFsCalls(
        () => reviewSubmodules(service, repositoryId, read),
        (call) => {
          if ((call.name === "lstat" || call.name === "readdir") && relative(folder, call.path) === "") throw Object.assign(new Error(`EACCES: ${call.path}`), { code: "EACCES" });
        },
      );
      expect({ code: r.response.code, token: r.token }).toEqual({ code: "REPOSITORY_UNAVAILABLE", token: undefined });
      expect(valuesOf(r.response.result, "path").map((p) => relative(folder, String(p)))).toContain("");
    });
  });
});
