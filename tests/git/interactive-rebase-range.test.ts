// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T014: `readRebaseRange` (feature 023 contract Δ3, data-model §2 and §6, plan.md D2 steps 1 to 9).

import { describe, expect } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COMMIT_MESSAGE_BYTES } from "../../src/contracts/limits";
import { submoduleCountArgs } from "../../src/git-service/commands";
import { aheadBehindArgs } from "../../src/git-service/sync-commands";
import { firstParentCountArgs, forceNoteCountArgs, heldCountArgs, mergeCountsArgs, movedCountArgs, rangeCountArgs, rebaseWalkArgs, rewrittenCountArgs, unpublishedArgs } from "../../src/git-service/workbench-commands";
import { printOrigin } from "../origin";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { git, gitText, outcome, readOk, SUCCEEDED, withService } from "./hunk-harness";
import { caseTest, type Service } from "./service-harness";

for (const module of ["interactive-rebase", "autosquash", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);

useFixtureRoot();

const TASK = "T014";
const SHELL = ["shell-double"] as const;
const TIMEOUT_MS = 120_000;
const READ = ["--no-lazy-fetch", "--no-optional-locks", "--literal-pathspecs"];
const unavailable = (reason: string) => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason } });

interface Range {
  head: { branch: string; oid: string };
  base: string;
  commits: { oid: string; parents: string[]; title: string; author: { name: string; email: string }; message: string; messageCut: boolean; invalidUtf8: boolean }[];
  merges: number;
  published: { count: number; ids: string[] };
  otherBranches: string[];
  clean: boolean;
  autoSquash: { value: boolean; scope: string; file: string } | null;
  autosquashOrder: { oid: string; action: string }[] | null;
  digest: string;
}

let builds = 0;
const rev = (repo: string, name: string) => gitText(repo, ["rev-parse", name]).trim();

// base, then one commit per message. A Uint8Array message goes in as raw bytes through `hash-object`: `git commit` turns invalid UTF-8 into UTF-8 (commit.c `verify_utf8`).
function build(name: string, messages: readonly (string | Uint8Array)[]): { repo: string; base: string; ids: string[] } {
  const repo = join(fixtureDir(`t014-${name}-${++builds}`), "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "base"]);
  const base = rev(repo, "HEAD");
  const ids: string[] = [];
  messages.forEach((message, i) => {
    writeFileSync(join(repo, `f${i}.txt`), `${i}\n`);
    git(repo, ["add", `f${i}.txt`]);
    const file = join(repo, "..", "message");
    if (message instanceof Uint8Array) return void ids.push(rawCommit(repo, Buffer.from("N"), message, gitText(repo, ["write-tree"]).trim()));
    writeFileSync(file, message);
    git(repo, ["commit", "-q", "--no-verify", "--cleanup=verbatim", "-F", file]);
    ids.push(rev(repo, "HEAD"));
  });
  return { repo, base, ids };
}

// One commit with raw author and message bytes on top of `main`. The default tree is the tree of its parent.
function rawCommit(repo: string, author: Uint8Array, message: Uint8Array, tree = rev(repo, "HEAD^{tree}")): string {
  const parent = rev(repo, "HEAD");
  const head = `tree ${tree}\nparent ${parent}\nauthor `;
  const tail = " <a@example.invalid> 1700000000 +0000\ncommitter C <c@example.invalid> 1700000000 +0000\n\n";
  const id = gitText(repo, ["hash-object", "-t", "commit", "-w", "--stdin"], { input: Buffer.concat([Buffer.from(head), author, Buffer.from(tail), message]) }).trim();
  git(repo, ["update-ref", "refs/heads/main", id, parent]);
  return id;
}

// The generation can change after an outside edit, so each later request reads it again.
async function again(service: Service, repositoryId: string, base: string) {
  const target = { repositoryId, repositoryGeneration: (await readOk(service, repositoryId)).generation };
  return service.request<Range>("readRebaseRange", { base }, target);
}

async function read(service: Service, repo: string, base: string) {
  const { repositoryId } = await service.register(repo);
  const target = { repositoryId, repositoryGeneration: (await readOk(service, repositoryId)).generation };
  return { target, response: await service.request<Range>("readRebaseRange", { base }, target) };
}

describe("readRebaseRange facts (plan.md D2)", () => {
  caseTest(TASK, "the commit list, titles, cut and invalid messages, other branches, published IDs, and the digest", SHELL, () =>
    withService({ name: "t014-facts" }, async (service) => {
      const big = `big\n\n${"x".repeat(COMMIT_MESSAGE_BYTES)}\n`;
      const latin1 = Uint8Array.from([0x63, 0xe9, 0x0a]);
      const f = build("facts", ["first line\nsecond line\n\nbody\n", big, latin1, "last\n"]);
      git(f.repo, ["branch", "topic", f.ids[1]!]);
      git(f.repo, ["update-ref", "refs/remotes/origin/main", f.ids[0]!]);
      const { target, response } = await read(service, f.repo, f.base);
      expect(outcome(response)).toEqual(SUCCEEDED);
      const r = response.result!;
      expect(r.head).toEqual({ branch: "refs/heads/main", oid: f.ids[3]! });
      expect(r.commits.map((c) => [c.oid, c.parents, c.title, c.messageCut, c.invalidUtf8])).toEqual([
        [f.ids[0], [f.base], "first line second line", false, false],
        [f.ids[1], [f.ids[0]], "big", true, false],
        [f.ids[2], [f.ids[1]], "c�", false, true],
        [f.ids[3], [f.ids[2]], "last", false, false],
      ]);
      expect(r.commits[0]!.message).toBe("first line\nsecond line\n\nbody\n");
      expect(new TextEncoder().encode(r.commits[1]!.message).length).toBe(COMMIT_MESSAGE_BYTES);
      expect(r.merges).toBe(0);
      expect(r.published).toEqual({ count: 1, ids: [f.ids[0]!] });
      expect(r.otherBranches).toEqual(["refs/heads/topic"]);
      expect(r.clean).toBe(true);
      expect(r.autoSquash).toBeNull();
      expect(r.autosquashOrder).toEqual(f.ids.map((oid) => ({ oid, action: "pick" })));
      expect(r.digest).toMatch(/^[0-9a-f]{64}$/);
      const again = await service.request<Range>("readRebaseRange", { base: f.base }, target);
      expect(again.result?.digest).toBe(r.digest);
      const log = service.runner.calls.map((c) => c.arguments).find((a) => a.includes("--topo-order"));
      expect(log).toEqual([...READ, "log", "-z", "--no-show-signature", "--reverse", "--topo-order", "--format=%H%x00%P%x00%an%x00%ae%x00%s%x00%B", `${f.base}..${f.ids[3]}`, "--"]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a dirty tree gives clean false and the same digest", SHELL, () =>
    withService({ name: "t014-dirty" }, async (service) => {
      const f = build("dirty", ["a\n", "b\n"]);
      const { target, response } = await read(service, f.repo, f.base);
      writeFileSync(join(f.repo, "f0.txt"), "changed\n");
      const dirty = await again(service, target.repositoryId, f.base);
      expect({ before: response.result?.clean, after: dirty.result?.clean, same: dirty.result?.digest === response.result?.digest }).toEqual({ before: true, after: false, same: true });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a merge in the range gives Git's merge count", SHELL, () =>
    withService({ name: "t014-merges" }, async (service) => {
      const f = build("merges", ["a\n"]);
      git(f.repo, ["switch", "-q", "-c", "side", f.base]);
      writeFileSync(join(f.repo, "side.txt"), "s\n");
      git(f.repo, ["add", "side.txt"]);
      git(f.repo, ["commit", "-q", "--no-verify", "-m", "side"]);
      git(f.repo, ["switch", "-q", "main"]);
      git(f.repo, ["merge", "-q", "--no-ff", "--no-verify", "-m", "merge side", "side"]);
      const own = Number(gitText(f.repo, ["rev-list", "--count", "--min-parents=2", `${f.base}..HEAD`]).trim());
      expect(own).toBe(1);
      const { response } = await read(service, f.repo, f.base);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect({ merges: response.result?.merges, commits: response.result?.commits.length }).toEqual({ merges: own, commits: 3 });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "untracked files and submodule changes keep clean true (FR-023)", SHELL, () =>
    withService({ name: "t014-clean" }, async (service) => {
      const f = build("clean", ["a\n"]);
      const sub = join(f.repo, "sub");
      mkdirSync(sub);
      git(sub, ["init", "-q", "-b", "main"]);
      git(sub, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "s1"]);
      git(f.repo, ["add", "sub"]);
      git(f.repo, ["commit", "-q", "--no-verify", "-m", "sub"]);
      const { target, response } = await read(service, f.repo, f.base);
      expect(response.result?.clean).toBe(true);
      writeFileSync(join(f.repo, "new.txt"), "untracked\n");
      const untracked = await again(service, target.repositoryId, f.base);
      git(sub, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "s2"]);
      // Git's own records prove both changes: `?` for the file and a submodule record with a new commit (`S C..`).
      const records = gitText(f.repo, ["status", "--porcelain=v2", "-z"]).split("\0").filter((r) => r !== "");
      expect(records.map((r) => r.split(" ").slice(0, 3).join(" "))).toEqual(["1 .M SC..", "? new.txt"]);
      const submodule = await again(service, target.repositoryId, f.base);
      expect({ untracked: untracked.result?.clean, submodule: submodule.result?.clean }).toEqual({ untracked: true, submodule: true });
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "rebase.autoSquash gives the value and its scope, and fixup titles give Git's autosquash order", SHELL, () =>
    withService({ name: "t014-autosquash" }, async (service) => {
      const f = build("autosquash", ["A feature\n", "C other\n", "fixup! A feature\n", "amend! C other\n\nnew\n"]);
      git(f.repo, ["config", "rebase.autoSquash", "true"]);
      const { response } = await read(service, f.repo, f.base);
      expect(outcome(response)).toEqual(SUCCEEDED);
      // T031: the file is the origin field of Git's own `--show-origin` record.
      const [file] = gitText(f.repo, ["config", "--show-origin", "-z", "--get", "rebase.autoSquash"]).split("\0");
      expect(response.result?.autoSquash).toEqual({ value: true, scope: "local", file: file! });
      expect(response.result?.autosquashOrder).toEqual([
        { oid: f.ids[0], action: "pick" },
        { oid: f.ids[2], action: "fixup" },
        { oid: f.ids[1], action: "pick" },
        { oid: f.ids[3], action: "fixup-c" },
      ]);
    }),
    TIMEOUT_MS,
  );
});

describe("readRebaseRange title bytes (review findings 1 to 4)", () => {
  caseTest(TASK, "a BOM, a Latin-1 author, and a cut inside a character keep Git's bytes", SHELL, () =>
    withService({ name: "t014-bytes" }, async (service) => {
      const f = build("bytes", ["A feature\n", "C other\n"]);
      const [a, c] = f.ids as [string, string];
      const byHash = rawCommit(f.repo, Uint8Array.of(0x4e, 0xe9), Buffer.from(`fixup! ${a.slice(0, 10)}\n`));
      const bom = rawCommit(f.repo, Buffer.from("N"), Buffer.from("\ufefffixup! A feature\n"));
      const big = Buffer.from(`big\n\n${"é".repeat(COMMIT_MESSAGE_BYTES)}\n`);
      expect(big[COMMIT_MESSAGE_BYTES - 1]).toBe(0xc3);
      const cut = rawCommit(f.repo, Buffer.from("N"), big);
      // Lossy text makes both titles U+FFFD. Git compares bytes and finds no target.
      const xfe = rawCommit(f.repo, Buffer.from("N"), Uint8Array.of(0xfe, 0x0a));
      const xff = rawCommit(f.repo, Buffer.from("N"), Buffer.from([...Buffer.from("fixup! "), 0xff, 0x0a]));
      const { repositoryId } = await service.register(f.repo);
      const target = { repositoryId, repositoryGeneration: (await readOk(service, repositoryId)).generation };
      const from = service.runner.calls.length;
      const response = await service.request<Range>("readRebaseRange", { base: f.base }, target);
      expect(outcome(response)).toEqual(SUCCEEDED);
      const r = response.result!;
      expect(r.commits.slice(2).map((x) => [x.title, x.messageCut, x.invalidUtf8])).toEqual([
        [`fixup! ${a.slice(0, 10)}`, false, true],
        ["\ufefffixup! A feature", false, false],
        ["big", true, false],
        ["\ufffd", false, true],
        ["fixup! \ufffd", false, true],
      ]);
      expect(r.commits[3]!.message).toBe("\ufefffixup! A feature\n");
      expect(r.autosquashOrder).toEqual([
        { oid: a, action: "pick" },
        { oid: byHash, action: "fixup" },
        { oid: c, action: "pick" },
        { oid: bom, action: "pick" },
        { oid: cut, action: "pick" },
        { oid: xfe, action: "pick" },
        { oid: xff, action: "pick" },
      ]);
      const names = service.runner.calls.slice(from).filter((call) => call.arguments.includes("cat-file"));
      expect(names.map((call) => call.arguments)).toEqual([[...READ, "cat-file", "--batch-check", "-Z"]]);
    }),
    TIMEOUT_MS,
  );

  // Probe in local scratch: `git rebase -i --autosquash` exits 128 on this title too.
  caseTest(TASK, "a name that stops Git gives no autosquash order", SHELL, () =>
    withService({ name: "t014-stop" }, async (service) => {
      const f = build("stop", ["A feature\n", "fixup! @{upstream}\n"]);
      const { response } = await read(service, f.repo, f.base);
      expect(outcome(response)).toEqual(SUCCEEDED);
      expect(response.result?.autosquashOrder).toBeNull();
    }),
    TIMEOUT_MS,
  );
});

describe("readRebaseRange refusals (data-model §6)", () => {
  caseTest(TASK, "at-head, not-ancestor, detached, and invalid-config", SHELL, () =>
    withService({ name: "t014-refusals" }, async (service) => {
      const f = build("refusals", ["a\n", "b\n"]);
      git(f.repo, ["switch", "-q", "-c", "side", f.base]);
      writeFileSync(join(f.repo, "side.txt"), "s\n");
      git(f.repo, ["add", "side.txt"]);
      git(f.repo, ["commit", "-q", "--no-verify", "-m", "side"]);
      const side = rev(f.repo, "HEAD");
      git(f.repo, ["switch", "-q", "main"]);
      const { target, response } = await read(service, f.repo, f.ids[1]!);
      expect({ ...outcome(response), result: response.result as unknown }).toEqual(unavailable("at-head"));
      const other = await service.request("readRebaseRange", { base: side }, target);
      expect({ ...outcome(other), result: other.result as unknown }).toEqual(unavailable("not-ancestor"));
      git(f.repo, ["config", "rebase.autoSquash", "maybe"]);
      const config = await again(service, target.repositoryId, f.base);
      expect({ ...outcome(config), result: config.result as unknown }).toEqual(unavailable("invalid-config"));
      git(f.repo, ["config", "--unset", "rebase.autoSquash"]);
      git(f.repo, ["switch", "-q", "--detach", "HEAD"]);
      const detached = await again(service, target.repositoryId, f.base);
      expect({ ...outcome(detached), result: detached.result as unknown }).toEqual(unavailable("detached"));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a range count above INTERACTIVE_REBASE_COMMITS gives range-limit before the commit list", SHELL, () =>
    withService({ name: "t014-limit" }, async (service) => {
      const f = build("limit", ["a\n"]);
      const { repositoryId } = await service.register(f.repo);
      const target = { repositoryId, repositoryGeneration: (await readOk(service, repositoryId)).generation };
      service.runner.inject.stdout = (c) => (c.arguments.includes("--count") && !c.arguments.includes("--min-parents=2") && c.arguments.some((a) => a.startsWith(`${f.base}..`)) ? Buffer.from("1001\n") : undefined);
      const from = service.runner.calls.length;
      const response = await service.request("readRebaseRange", { base: f.base }, target);
      service.runner.inject.stdout = undefined;
      expect({ ...outcome(response), result: response.result as unknown }).toEqual(unavailable("range-limit"));
      expect(service.runner.calls.slice(from).some((c) => c.arguments.includes("log"))).toBe(false);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a branch without commits gives unborn", SHELL, () =>
    withService({ name: "t014-unborn" }, async (service) => {
      const repo = join(fixtureDir(`t014-unborn-${++builds}`), "repo");
      mkdirSync(repo, { recursive: true });
      git(repo, ["init", "-q", "-b", "main"]);
      const { response } = await read(service, repo, "1".repeat(40));
      expect({ ...outcome(response), result: response.result as unknown }).toEqual(unavailable("unborn"));
    }),
    TIMEOUT_MS,
  );

  // Feature 003 plan.md D7: a `git am` stop (`rebase-apply/applying`) is no known operation.
  caseTest(TASK, "a git am stop gives unknown-operation", SHELL, () =>
    withService({ name: "t014-am" }, async (service) => {
      const f = build("am", ["a\n"]);
      git(f.repo, ["switch", "-q", "-c", "side", f.base]);
      writeFileSync(join(f.repo, "f0.txt"), "side\n");
      git(f.repo, ["add", "f0.txt"]);
      git(f.repo, ["commit", "-q", "--no-verify", "-m", "side"]);
      const patch = gitText(f.repo, ["format-patch", "-1", "--stdout", "HEAD"]);
      git(f.repo, ["switch", "-q", "main"]);
      git(f.repo, ["am", "--3way"], { input: Buffer.from(patch), allowExit: [128] });
      const applying = join(gitText(f.repo, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-apply"]).trim(), "applying");
      expect(existsSync(applying)).toBe(true);
      const { response } = await read(service, f.repo, f.base);
      expect({ ...outcome(response), result: response.result as unknown }).toEqual(unavailable("unknown-operation"));
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a merge in progress gives OPERATION_IN_PROGRESS", SHELL, () =>
    withService({ name: "t014-busy" }, async (service) => {
      const f = build("busy", ["a\n"]);
      git(f.repo, ["switch", "-q", "-c", "side", f.base]);
      writeFileSync(join(f.repo, "f0.txt"), "side\n");
      git(f.repo, ["add", "f0.txt"]);
      git(f.repo, ["commit", "-q", "--no-verify", "-m", "side"]);
      git(f.repo, ["switch", "-q", "main"]);
      git(f.repo, ["merge", "--no-edit", "side"], { allowExit: [1] });
      const { response } = await read(service, f.repo, f.base);
      expect(outcome(response)).toEqual({ state: "failed", code: "OPERATION_IN_PROGRESS" });
    }),
    TIMEOUT_MS,
  );
});

// Without a closing `--`, revision.c `handle_revision_arg` looks for a file with the name of the range. On Windows, a path of 260 characters or more fails unless `core.longpaths` is set.
caseTest("W89", "Each range count runs in a linked worktree with a root of 214 characters, and the range read of the rebase editor succeeds in a root of 190", SHELL, async () => {
  const f = build("long-root", ["one\n", "two\n"]);
  // `git` runs with the repository folder as its working directory, so the folder names stay short of its own limit.
  const long = (length: number) => {
    let path = join(f.repo, "..", `n${length}`);
    while (path.length < length) path = length - path.length > 60 ? join(path, "x".repeat(50)) : join(path, "x".repeat(length - path.length - 1));
    expect(path.length).toBe(length);
    git(f.repo, ["worktree", "add", "-q", "-b", `w${length}`, path]);
    return path;
  };
  const deep = long(214);
  const head = f.ids[1]!;
  const ranges = [
    aheadBehindArgs(head, f.base, "sha1"),
    mergeCountsArgs(f.base, "sha1"),
    movedCountArgs(f.base, false, "sha1"),
    rewrittenCountArgs(f.base, "sha1"),
    heldCountArgs(f.base, "sha1"),
    forceNoteCountArgs(f.base, "refs/heads/main", "sha1"),
    rebaseWalkArgs(f.base, false, "sha1"),
    firstParentCountArgs(f.base, "sha1"),
    rangeCountArgs(f.base, head, "sha1", false),
    unpublishedArgs(f.base, head, "sha1"),
    submoduleCountArgs({ worktree: deep }, f.base, head, "sha1"),
  ];
  const runs = ranges.map((args) => {
    try {
      git(deep, args);
      return [args.join(" "), true];
    } catch {
      return [args.join(" "), false];
    }
  });
  expect(runs).toEqual(ranges.map((args) => [args.join(" "), true]));
  if (process.platform === "win32") expect(() => git(deep, ["rev-list", "--count", `${f.base}..${head}`])).toThrow("Filename too long");
  const root = long(190);
  await withService({ name: "w89-long-root" }, async (service) => {
    const { response } = await read(service, root, f.base);
    expect(outcome(response)).toEqual(SUCCEEDED);
    expect(response.result?.commits.map((c) => c.oid)).toEqual(f.ids);
  });
}, TIMEOUT_MS);
