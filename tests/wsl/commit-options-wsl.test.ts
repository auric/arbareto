// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T039: the commit options through the distro Git (spec User Story 7). `Local: WSL`, alone.
// The oracle is the distro Git's own `commit` on a `cp -a` copy. The Windows files hold the bounds and the refused forms.
// Controls: drop `--signoff` and the author from the arguments of the commit, and give `--fixup` the target `HEAD`.
// Accept each fixup target in commit-review.ts, and load each template scope in commit-options.ts.
// For the template file: refuse a link in the `template` text, drop its `chdir` or its compare with `$want`, and skip the path compare in wsl-files.ts.
// Load a relative value of the global scope without `load` in commit-options.ts.
// Compare the emails without case, and accept every sign-off and author after the commit.
// Skip the ancestor check of the run, drop `--autosquash` from the rebase, and ignore Cancel in the commit.
// No case holds the `system` and `command` scopes: the runner double sets `GIT_CONFIG_NOSYSTEM=1` and forwards no other scope.

import { describe, expect } from "bun:test";
import { printOrigin } from "../origin";
import { AUTHOR, commit, commitRuns, printOrigins, read, review, reviewOk } from "../git/commit-options-harness";
import { approve, outcome, readOk, SUCCEEDED, until } from "../git/hunk-harness";
import { fc, gitOut, gitRun, importStream, type GitHost } from "../git/remote-fixtures";
import { ANY_EXIT, sendSync } from "../git/sync-harness";
import { COMMIT_MESSAGE_BYTES } from "../../src/contracts/limits";
import { sh } from "./fixtures";
import { hostOf, open, request, RESPONSE_MS, reviewRun, useWorkbenchWsl, W, withWsl } from "./workbench-wsl-harness";
import type { WslHost } from "./wsl-host";

printOrigins();
printOrigin("./commit-options-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

const VALUE = `${AUTHOR.name} <${AUTHOR.email}>`;
const FIXTURE = "Arbareto Fixture <fixture@arbareto.invalid>";
const OLD = "Old Author <old@example.invalid>";
const HOOK_START_MS = 120_000;
const HOOK_END_MS = 60_000;

type Built = { h: GitHost; repo: string; git: (...args: string[]) => string };
let builds = 0;
function init(w: WslHost): Built {
  const h = hostOf(w);
  const repo = `${h.root}/t039-${++builds}`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
  return { h, repo, git: (...args) => gitOut(h, repo, args).trim() };
}
// `base`, then `second`, then one staged change. `other` holds a commit that `main` does not hold.
function build(w: WslHost): Built {
  const { h, repo, git } = init(w);
  importStream(h, repo, [
    fc({ mark: 1, message: "base\n", files: { "a.txt": "one\n" } }),
    fc({ mark: 2, message: "second subject\n\nsecond body\n", from: 1, files: { "a.txt": "two\n" } }),
    fc({ mark: 3, ref: "refs/heads/other", message: "other\n", from: 1, files: { "b.txt": "b\n" } }),
  ]);
  gitRun(h, repo, ["reset", "-q", "--hard", "main"]);
  h.write(`${repo}/a.txt`, "three\n");
  git("add", "--", "a.txt");
  return { h, repo, git };
}
// The times differ per run.
const facts = (h: GitHost, repo: string, rev = "HEAD") => gitOut(h, repo, ["log", "-1", "--format=%T%n%P%n%an <%ae>%n%cn <%ce>%n%B", rev, "--"]);

type Entry = { oid: string; text: string };
// FR-017 on an independent `git log` read of the newest 500 commits. Each own text counts once, newest first, at most 30.
function ownMessages(h: GitHost, repo: string, email: string): Entry[] {
  const out = gitOut(h, repo, ["log", "-z", "--max-count=500", "--format=%H%x00%ae%x00%B", "HEAD", "--"]).split("\0");
  const entries: Entry[] = [];
  for (let i = 0; i + 2 < out.length; i += 3) if (out[i + 1] === email && entries.length < 30 && !entries.some((e) => e.text === out[i + 2])) entries.push({ oid: out[i]!, text: out[i + 2]! });
  return entries;
}

const CASES: Record<string, { amend?: true; options: (target: string) => object; message: string; own: (target: string) => string[] }> = {
  "sign-off": { options: () => ({ signoff: true }), message: "Subject\n\nBody\n", own: () => ["--file=-", "--signoff"] },
  "another author": { options: () => ({ author: AUTHOR }), message: "Subject\n", own: () => ["--file=-", `--author=${VALUE}`] },
  "a fixup": { options: (oid) => ({ fixup: { kind: "fixup", oid } }), message: "", own: (oid) => ["--no-edit", `--fixup=${oid}`] },
  "a squash with sign-off and author": {
    options: (oid) => ({ signoff: true, author: AUTHOR, fixup: { kind: "squash", oid } }),
    message: "extra text\n",
    own: (oid) => [`--squash=${oid}`, "--file=-", "--signoff", `--author=${VALUE}`],
  },
  "amend and sign-off": { amend: true, options: () => ({ signoff: true }), message: "Amended\n", own: () => ["--amend", "--file=-", "--signoff"] },
  "amend and another author": { amend: true, options: () => ({ author: AUTHOR }), message: "Amended\n", own: () => ["--amend", "--file=-", `--author=${VALUE}`] },
};

describe("020 T039 commit options in the distro", () => {
  for (const [name, c] of Object.entries(CASES)) {
    W(`a commit with ${name} equals the distro Git's own commit on a copy`, async (w) => {
      const { h, repo, git } = build(w);
      // The amended commit has its own author. `--only` without paths keeps the staged change out.
      if (c.amend) git("commit", "-q", "--amend", "--only", "--no-edit", `--author=${OLD}`);
      const oracle = `${repo}-oracle`;
      h.copy(repo, oracle);
      gitRun(h, oracle, ["update-index", "-q", "--refresh"], { allowExit: ANY_EXIT });
      const target = git("rev-parse", "HEAD~1");
      await withWsl(w, `t039-${builds}`, async (s) => {
        const { repositoryId } = await open(s, w, repo);
        const payload = { ...(c.amend ? { amend: true } : {}), options: c.options(target) };
        expect(outcome(await commit(s, repositoryId, await reviewOk(s, repositoryId, payload), c.message, payload))).toEqual(SUCCEEDED);
      });
      gitRun(h, oracle, ["commit", "-q", ...c.own(target)], { input: Buffer.from(c.message) });
      expect(facts(h, repo)).toBe(facts(h, oracle));
      if (name === "amend and sign-off") expect(git("log", "-1", "--format=%an <%ae>")).toBe(OLD);
      expect(git("rev-list", "--count", "HEAD")).toBe(c.amend ? "2" : "3");
    });
  }

  W("approved hooks: a removed sign-off and another author give completed-with-effects, and two reflog records give unknown", async (w) => {
    const bot = "Hook Bot <hook@example.invalid>";
    // The amend in the hook runs `post-commit` again, so the variable stops the second run.
    const amend = `[ -n "$T039_HOOK" ] && exit 0\nT039_HOOK=1 '${w.probe.paths.git}' commit -q --amend --no-edit '--author=${bot}' || exit 1\n`;
    const effects = { state: "completed-with-effects", code: "COMPLETED_WITH_EFFECTS", reason: undefined };
    for (const [event, body, options, want] of [
      ["commit-msg", `sed -i '/^Signed-off-by:/d' "$1"\n`, { signoff: true }, { ...effects, changed: [{ reason: "SIGNOFF_MISSING", expected: FIXTURE }] }],
      ["post-commit", `${amend}'${w.probe.paths.git}' reflog delete --rewrite 'HEAD@{1}'\n`, { author: AUTHOR }, { ...effects, changed: [{ reason: "AUTHOR_DIFFERS", expected: VALUE, actual: bot }] }],
      // 001 contract §8 "Attribution window": two records are ambiguous.
      ["post-commit", amend, { author: AUTHOR }, { state: "unknown", code: "STATE_UNKNOWN", reason: "ambiguous", changed: undefined }],
    ] as const) {
      const { h, repo, git } = build(w);
      h.write(`${repo}/.git/hooks/${event}`, `#!/bin/sh\n${body}`);
      await withWsl(w, `t039-${builds}`, async (s) => {
        const { repositoryId } = await open(s, w, repo);
        await approve(s, repositoryId);
        const response = await commit(s, repositoryId, await reviewOk(s, repositoryId, { options }), "Subject\n", { options });
        const result = response.result as { commitOid?: string; reason?: string; changed?: unknown[] } | undefined;
        expect<unknown>({ ...outcome(response), reason: result?.reason, changed: result?.changed }).toEqual(want);
        expect(result?.commitOid).toBe(want.changed === undefined ? undefined : git("rev-parse", "HEAD"));
      });
      expect(git("log", "-1", "--format=%an <%ae>%n%B")).toBe(`${event === "post-commit" ? bot : FIXTURE}\nSubject`);
      expect(git("rev-list", "--count", "HEAD")).toBe("3");
    }
  });

  W("a fixup of the root commit and of a merge commit equals the distro Git's own commit on a copy", async (w) => {
    const { h, repo, git } = build(w);
    git("commit", "-q", "-m", "third");
    git("merge", "-q", "--no-ff", "-m", "merge other", "other");
    const [root, merge] = [git("rev-list", "--max-parents=0", "HEAD"), git("rev-parse", "HEAD")];
    expect(git("log", "-1", "--format=%P", merge).split(" ").length).toBe(2);
    await withWsl(w, `t039-${builds}`, async (s) => {
      const { repositoryId } = await open(s, w, repo);
      for (const [name, oid] of [["root", root], ["merge", merge]] as const) {
        h.write(`${repo}/a.txt`, `${name}\n`);
        git("add", "--", "a.txt");
        const oracle = `${repo}-${name}`;
        h.copy(repo, oracle);
        const payload = { options: { fixup: { kind: "fixup", oid } } };
        expect({ name, ...outcome(await commit(s, repositoryId, await reviewOk(s, repositoryId, payload), "", payload)) }).toEqual({ name, ...SUCCEEDED });
        gitRun(h, oracle, ["commit", "-q", "--no-edit", `--fixup=${oid}`]);
        expect({ name, facts: facts(h, repo) }).toEqual({ name, facts: facts(h, oracle) });
      }
    });
  });

  W("FR-016: a HEAD that moves off the fixup target before the check of the run gives STALE_REVIEW and no commit", async (w) => {
    const { repo, git } = build(w);
    const [oid, parent] = [git("rev-parse", "HEAD"), git("rev-parse", "HEAD~1")];
    const payload = { options: { fixup: { kind: "fixup", oid } } };
    await withWsl(w, `t039-${builds}`, async (s) => {
      const { repositoryId } = await open(s, w, repo);
      const reviewed = await reviewOk(s, repositoryId, payload);
      const from = s.runner.calls.length;
      const isCheck = (call: { arguments: readonly string[] }) => call.arguments.includes("--is-ancestor");
      const release = s.runner.holdStart(isCheck);
      const pending = commit(s, repositoryId, reviewed, "", payload);
      try {
        await until(() => s.runner.calls.slice(from).some(isCheck), "the check of the run", RESPONSE_MS);
        git("update-ref", "refs/heads/main", parent, oid);
      } finally {
        release();
      }
      expect(outcome(await pending)).toEqual({ state: "failed", code: "STALE_REVIEW" });
      expect({ head: git("rev-parse", "HEAD"), runs: commitRuns(s, from).length }).toEqual({ head: parent, runs: 0 });
    });
  });

  W("Cancel of a fixup run ends its hook: before the commit it reports canceled, and after the commit it reports that commit", async (w) => {
    for (const [event, created] of [["pre-commit", false], ["post-commit", true]] as const) {
      const { h, repo, git } = build(w);
      const [before, oid] = [git("rev-parse", "HEAD"), git("rev-parse", "HEAD~1")];
      const pidFile = `${repo}.pid`;
      // The hook keeps its PID through `exec`, so the file names the sleeping process and its parent, the `git commit` process.
      h.write(`${repo}/.git/hooks/${event}`, `#!/bin/sh\necho $$ $PPID > '${pidFile}'\nexec /usr/bin/sleep 600\n`);
      const payload = { options: { fixup: { kind: "fixup", oid } } };
      await withWsl(w, `t039-${builds}`, async (s) => {
        const { repositoryId } = await open(s, w, repo);
        await approve(s, repositoryId);
        const reviewed = await reviewOk(s, repositoryId, payload);
        const requestId = s.send("commit", { reviewToken: reviewed.token, message: "", confirmFullScope: true, ...payload }, { repositoryId, repositoryGeneration: reviewed.read.generation });
        const operationId = await s.operationId(requestId);
        const started = () => /^(\d+) (\d+)\n$/.exec(h.read(pidFile)?.toString("utf8") ?? "")?.slice(1);
        await until(() => started() !== undefined, `the ${event} hook`, HOOK_START_MS);
        const [pid, parent] = started() as [string, string];
        // proc(5): `/proc/<pid>` exists while the process exists.
        const alive = (id = pid) => sh(w, '[ -e "/proc/$1" ]', [id], { allowExit: [0, 1] }).exitCode === 0;
        try {
          expect({ event, parent: Buffer.from(sh(w, 'cat "/proc/$1/cmdline"', [parent]).bytes).toString("utf8").split("\0").includes(`--fixup=${oid}`), hook: alive() }).toEqual({ event, parent: true, hook: true });
          await s.cancel(operationId);
          const response = await s.response<{ commitOid?: string }>(requestId, RESPONSE_MS);
          expect({ event, ...outcome(response), commitOid: response.result?.commitOid }).toEqual({ event, ...(created ? { ...SUCCEEDED, commitOid: git("rev-parse", "HEAD") } : { state: "canceled", code: "CANCELED", commitOid: undefined }) });
          expect({ event, before: git("rev-parse", created ? "HEAD~1" : "HEAD") }).toEqual({ event, before });
          await until(() => !alive() && !alive(parent), `the end of Git and of the ${event} hook`, HOOK_END_MS);
          // The commit deadline also ends the run, and the response is then the same. Only its exit names a deadline.
          expect({ event, exits: commitRuns(s).map((c) => ({ exitCode: c.exit?.exitCode, deadline: c.exit?.deadline })) }).toEqual({ event, exits: [{ exitCode: null, deadline: undefined }] });
          const objects = git("cat-file", "--batch-all-objects", "--batch-check=%(objecttype)").split("\n");
          expect({ event, commits: objects.filter((type) => type === "commit").length, status: git("status", "--porcelain") }).toEqual({ event, commits: created ? 4 : 3, status: created ? "" : "M  a.txt" });
        } finally {
          if (alive()) sh(w, 'kill -KILL "$1"', [pid], { allowExit: [0, 1] });
        }
      });
    }
  });

  W("a rebase with Autosquash on a fixup and on a squash equals the distro Git's own rebase --autosquash on a copy", async (w) => {
    for (const [kind, message, own] of [["fixup", "", ["--no-edit"]], ["squash", "extra text\n", ["--file=-"]]] as const) {
      const { h, repo, git } = build(w);
      const oid = git("rev-parse", "HEAD");
      const oracle = `${repo}-oracle`;
      h.copy(repo, oracle);
      gitRun(h, oracle, ["commit", "-q", `--${kind}=${oid}`, ...own], { input: Buffer.from(message) });
      gitRun(h, oracle, ["rebase", "-q", "--no-autostash", "--autosquash", "other"]);
      const payload = { options: { fixup: { kind, oid } } };
      await withWsl(w, `t039-${builds}`, async (s) => {
        const r = await open(s, w, repo);
        expect({ kind, ...outcome(await commit(s, r.repositoryId, await reviewOk(s, r.repositoryId, payload), message, payload)) }).toEqual({ kind, ...SUCCEEDED });
        expect({ kind, ...outcome(await reviewRun(s, r, { action: "rebase", ref: "refs/heads/other", autostash: false, autosquash: true })) }).toEqual({ kind, ...SUCCEEDED });
      });
      const shape = (dir: string) => ({ kind, log: gitOut(h, dir, ["log", "--format=%T%x00%an%x00%B%x00", "HEAD", "--"]) });
      expect(shape(repo)).toEqual(shape(oracle));
      expect(git("rev-list", "--count", "HEAD")).toBe("3");
    }
  });

  W("the earlier messages: an unborn branch, the bounds of the scan, a text, and the output, an exact email, Cancel, and no identity", async (w) => {
    const { h, repo, git } = init(w);
    const isLog = (call: { arguments: readonly string[] }) => call.arguments.includes("--format=%H%x00%ae%x00%B");
    // Each commit has the one before it as its parent. `force` replaces the branch.
    const history = (commits: { message: string | Uint8Array; author?: string }[]) => {
      const marks = importStream(h, repo, commits.map((c, i) => fc({ mark: i + 1, ...c, ...(i === 0 ? {} : { from: i }) })), { force: true });
      return (index: number) => marks.get(index + 1)!;
    };
    await withWsl(w, `t039-${builds}`, async (s) => {
      const { repositoryId } = await open(s, w, repo);
      type Earlier = { state: string; entries: Entry[]; scanned: number; partial: boolean; excluded: number; keys?: string[] };
      const earlier = async () => {
        const response = await read<Earlier>(s, "readEarlierMessages", repositoryId, (await readOk(s, repositoryId)).generation);
        expect(outcome(response)).toEqual(SUCCEEDED);
        return response.result!;
      };
      expect((await earlier()).state).toBe("unborn");
      expect(s.runner.calls.some(isLog)).toBe(false);

      const email = git("config", "user.email");
      history([
        ...Array.from({ length: 497 }, (_, i) => ({ message: `own ${i}\n\nbody ${i}\n` })),
        { message: "duplicate\n" },
        { message: "duplicate\n" },
        { message: "other author\n", author: "Other <other@example.invalid>" },
        { message: "case only\n", author: `Case <${email.toUpperCase()}>` },
      ]);
      expect(git("rev-list", "--count", "HEAD")).toBe("501");
      const listed = await earlier();
      expect(listed).toMatchObject({ state: "listed", entries: ownMessages(h, repo, email), scanned: 500, partial: false, excluded: 0 });
      expect({ count: listed.entries.length, newest: listed.entries.slice(0, 2).map((e) => e.text) }).toEqual({ count: 30, newest: ["duplicate\n", "own 496\n\nbody 496\n"] });

      const oid = history([{ message: "plain\n" }, { message: `${"x".repeat(COMMIT_MESSAGE_BYTES)}\n` }, { message: new Uint8Array([0x62, 0xff, 0x0a]) }, { message: "ab\0cd\n" }]);
      const kept = [oid(3), oid(0)];
      const forms = await earlier();
      expect({ excluded: forms.excluded, oids: forms.entries.map((e) => e.oid) }).toEqual({ excluded: 2, oids: kept });
      expect(forms.entries).toEqual(ownMessages(h, repo, email).filter((e) => kept.includes(e.oid)));

      // 70 messages of 63 KiB exceed the 4 MiB bound of the log output.
      history(Array.from({ length: 70 }, (_, i) => ({ message: `${String(i).padStart(3, "0")}${"y".repeat(63 * 1024)}\n` })));
      const bounded = await earlier();
      expect({ partial: bounded.partial, below: bounded.scanned < 70, count: bounded.entries.length }).toEqual({ partial: true, below: true, count: 30 });
      expect(bounded.entries).toEqual(ownMessages(h, repo, email));

      const { generation } = await readOk(s, repositoryId);
      const from = s.runner.calls.length;
      const release = s.runner.holdStart(isLog);
      const requestId = s.send("readEarlierMessages", {}, { repositoryId, repositoryGeneration: generation });
      try {
        await until(() => s.runner.calls.slice(from).some(isLog), "the held log", RESPONSE_MS);
        await s.cancel(await s.operationId(requestId));
      } finally {
        release();
      }
      expect((await s.response(requestId, RESPONSE_MS)).state).toBe("canceled");

      h.write(h.globalConfig, "[user]\n\tname = Only Name\n\tuseConfigOnly = true\n");
      const calls = s.runner.calls.length;
      expect(await earlier()).toMatchObject({ state: "noIdentity", keys: ["user.email"] });
      expect(s.runner.calls.slice(calls).some(isLog)).toBe(false);
    });
  });

  W("a fixup target outside HEAD refuses with FIXUP_NOT_CONTAINED, and the earlier messages are the own messages of the distro Git's log", async (w) => {
    const { h, repo, git } = build(w);
    for (const args of [["--author", VALUE, "-m", "another author"], ["-m", "second subject", "-m", "second body"]]) git("commit", "-q", "--allow-empty", ...args);
    h.write(`${repo}/a.txt`, "four\n");
    git("add", "--", "a.txt");
    await withWsl(w, `t039-${builds}`, async (s) => {
      const { repositoryId } = await open(s, w, repo);
      for (const [rev, contained] of [["HEAD~1", true], ["other", false]] as const) {
        const oid = git("rev-parse", rev);
        const { generation } = await readOk(s, repositoryId);
        const found = await read<{ contained: boolean }>(s, "readFixupTarget", repositoryId, generation, { oid });
        expect({ rev, result: found.result }).toEqual({ rev, result: { contained } });
        const asked = await review(s, repositoryId, { options: { fixup: { kind: "fixup", oid } } });
        expect({ rev, ...outcome(asked.response) }).toEqual({ rev, ...(contained ? SUCCEEDED : { state: "failed", code: "FIXUP_NOT_CONTAINED" }) });
      }
      const email = git("config", "user.email");
      const entries = ownMessages(h, repo, email);
      const { generation } = await readOk(s, repositoryId);
      const earlier = await read<{ state: string; entries: object[]; scanned: number }>(s, "readEarlierMessages", repositoryId, generation);
      expect(earlier.result).toMatchObject({ state: "listed", entries, scanned: 4 });
      expect(entries.length).toBe(2);
    });
  });

  W("Commit and push refuses an amend of a pushed commit, and the sign-off and the author reach the remote", async (w) => {
    const { h, repo, git } = build(w);
    const bare = `${repo}.git`;
    gitRun(h, h.root, ["init", "-q", "--bare", "-b", "main", "--", bare]);
    git("remote", "add", "origin", bare);
    git("push", "-q", "-u", "origin", "main");
    await withWsl(w, `t039-${builds}`, async (s) => {
      const r = await open(s, w, repo);
      const id = r.repositoryId;
      const refused = await review(s, id, { amend: true, push: true });
      expect({ ...outcome(refused.response), result: refused.response.result, token: refused.token }).toEqual({ state: "failed", code: "AMEND_PUSH_REFUSED", result: { rewritesUpstream: true }, token: undefined });
      const options = { signoff: true, author: AUTHOR };
      expect(outcome(await commit(s, id, await reviewOk(s, id, { push: true, options }), "With options\n", { options }))).toEqual(SUCCEEDED);
      const { generation } = await readOk(s, id);
      const reviewed = await request<{ syncReviewToken?: string }>(s, "reviewSync", { action: "push" }, { repositoryId: id, repositoryGeneration: generation });
      expect(outcome(reviewed)).toEqual(SUCCEEDED);
      expect(outcome(await s.response(sendSync(s, { ...r, generation }, reviewed.result!.syncReviewToken!), RESPONSE_MS))).toEqual(SUCCEEDED);
    });
    expect(gitOut(h, bare, ["log", "-1", "--format=%an <%ae>%n%(trailers:key=Signed-off-by,valueonly)", "main", "--"]).trim()).toBe(`${VALUE}\n${git("log", "-1", "--format=%cn <%ce>")}`);
  });

  W("commit.template: an unset key gives unset, and a Linux path of the repository settings waits for the user", async (w) => {
    const { repo, git } = build(w);
    await withWsl(w, `t039-${builds}`, async (s) => {
      const { repositoryId } = await open(s, w, repo);
      const template = async () => read<object>(s, "readCommitTemplate", repositoryId, (await readOk(s, repositoryId)).generation);
      expect((await template()).result).toEqual({ state: "unset" });
      git("config", "commit.template", "/home/u/t.txt");
      expect((await template()).result).toEqual({ state: "repositoryScoped", path: "/home/u/t.txt", scope: "local" });
      git("config", "commit.template", "sub/../t.txt");
      expect((await template()).result).toEqual({ state: "repositoryScoped", path: `${repo}/sub/../t.txt`, scope: "local" });
    });
  });

  W("commit.template: the worktree scope waits for the user, and an include.path value names the included file as its origin", async (w) => {
    const { h, repo, git } = build(w);
    const [path, included] = [`${repo}-t.txt`, `${repo}-inc.gitconfig`];
    h.write(path, "Subject\n");
    h.write(included, `[commit]\n\ttemplate = ${path}\n`);
    await withWsl(w, `t039-${builds}`, async (s) => {
      const { repositoryId } = await open(s, w, repo);
      await approve(s, repositoryId);
      for (const [scope, set, origin] of [
        ["local", [["include.path", included]], `file:${included}`],
        ["worktree", [["--unset", "include.path"], ["extensions.worktreeConfig", "true"], ["--worktree", "commit.template", path]], "file:.git/config.worktree"],
      ] as const) {
        for (const args of set) git("config", ...args);
        // The oracle is the origin that the distro Git prints.
        expect(git("config", "--show-origin", "--get", "commit.template").split("\t")[0]).toBe(origin);
        const { generation } = await readOk(s, repositoryId);
        const template = async (payload: object = {}) => (await read<object>(s, "readCommitTemplate", repositoryId, generation, payload)).result;
        expect(await template()).toEqual({ state: "repositoryScoped", path, scope });
        expect(await template({ load: true })).toEqual({ state: "loaded", path, scope, origin, text: "Subject\n" });
      }
    });
  });

  W("commit.template: the distro reads the file that its Git names, with the bound and the refusals of Windows", async (w) => {
    const { h, repo, git } = build(w);
    const dir = `${repo}-t`;
    const TEXT = "Subject \u0457\n\n# Describe the change.\n";
    const max = "x".repeat(COMMIT_MESSAGE_BYTES);
    // `wsl.exe` sets `HOME` to the home of the distro user, and the owned folder lies below it.
    const below = dir.slice(w.home.length + 1);
    h.write(`${dir}/t.txt`, TEXT);
    h.write(`${repo}/sub/t.txt`, TEXT);
    h.write(`${dir}/empty`, "");
    h.write(`${dir}/max`, max);
    h.write(`${dir}/over`, `${max}x`);
    h.write(`${dir}/utf8`, new Uint8Array([0x61, 0xff, 0x0a]));
    h.write(`${dir}/nul`, new Uint8Array([0x61, 0x00, 0x0a]));
    h.write(`${dir}/closed`, TEXT);
    // The reviewed path crosses `wsl.exe` and the wrapper as one argument.
    const odd = 'a $HOME ${HOME} %n \\ "q" \u0457.txt';
    sh(w, 'mkdir "$1/folder" && ln -s t.txt "$1/link" && ln -s none "$1/broken" && mkfifo "$1/pipe" && chmod 000 "$1/closed" && cp "$1/t.txt" "$1/$2"', [dir, odd]);
    const loaded = (text: string) => ({ state: "loaded", scope: "local", origin: "file:.git/config", text });
    const refused = (reason: string, errno?: string) => ({ state: "refused", scope: "local", reason, ...(errno === undefined ? {} : { errno }) });
    await withWsl(w, `t039-${builds}`, async (s) => {
      const { repositoryId } = await open(s, w, repo);
      const { generation } = await readOk(s, repositoryId);
      const walks: string[] = [];
      s.runner.inject.holdWalk = async (kind) => void (kind === "wslFiles" && walks.push(kind));
      for (const [value, path, want] of [
        [`${dir}/t.txt`, null, loaded(TEXT)],
        ["sub/t.txt", `${repo}/sub/t.txt`, loaded(TEXT)],
        [`~/${below}/t.txt`, `${dir}/t.txt`, loaded(TEXT)],
        [`${dir}/link`, null, loaded(TEXT)],
        [`${dir}/${odd}`, null, loaded(TEXT)],
        [`${dir}/empty`, null, loaded("")],
        [`${dir}/max`, null, loaded(max)],
        [`${dir}/over`, null, refused("TEMPLATE_TOO_LARGE")],
        [`${dir}/none`, null, refused("TEMPLATE_MISSING")],
        [`${dir}/t.txt/none`, null, refused("TEMPLATE_MISSING")],
        [`${dir}/broken`, null, refused("TEMPLATE_MISSING")],
        [`${dir}/folder`, null, refused("TEMPLATE_NOT_FILE")],
        [`${dir}/pipe`, null, refused("TEMPLATE_NOT_FILE")],
        ["/dev/null", null, refused("TEMPLATE_NOT_FILE")],
        [`${dir}/utf8`, null, refused("TEMPLATE_NOT_TEXT")],
        [`${dir}/nul`, null, refused("TEMPLATE_NOT_TEXT")],
        [`${dir}/closed`, null, refused("TEMPLATE_READ_FAILED", "EACCES")],
        [`:(optional)${dir}/t.txt`, `${dir}/t.txt`, loaded(TEXT)],
        [`:(optional)${dir}/none`, null, { state: "unset" }],
      ] as const) {
        git("config", "commit.template", value);
        walks.length = 0;
        const response = await read<object>(s, "readCommitTemplate", repositoryId, generation, { load: true });
        const unset = want.state === "unset";
        expect({ value, ...outcome(response), result: response.result, walks }).toEqual({
          value,
          ...SUCCEEDED,
          result: unset ? want : { path: path ?? value, ...want },
          walks: unset ? [] : ["wslFiles"],
        });
      }

      // The repository scope waits for the user, so no walk starts.
      walks.length = 0;
      git("config", "commit.template", `${dir}/t.txt`);
      const waiting = await read<object>(s, "readCommitTemplate", repositoryId, generation);
      expect({ result: waiting.result, walks }).toEqual({ result: { state: "repositoryScoped", path: `${dir}/t.txt`, scope: "local" }, walks: [] });

      // The settings change between the review of the path and the walk. A read moves the access time below, so an equal time proves no read.
      const accessed = () => sh(w, 'stat -c %X "$1"', [`${dir}/max`]).stdout.trim();
      sh(w, 'touch -a -d @1 "$1"', [`${dir}/max`]);
      for (const change of [["config", "commit.template", `${dir}/max`], ["config", "--unset", "commit.template"]]) {
        git("config", "commit.template", `${dir}/t.txt`);
        s.runner.inject.holdWalk = async (kind) => void (kind === "wslFiles" && git(...change));
        const changed = await read<object>(s, "readCommitTemplate", repositoryId, generation, { load: true });
        expect({ change, ...outcome(changed), result: changed.result }).toEqual({ change, state: "failed", code: "REPOSITORY_CHANGED", result: undefined });
      }
      expect(accessed()).toBe("1");
      sh(w, 'cat "$1" > /dev/null', [`${dir}/max`]);
      expect(accessed()).not.toBe("1");
      s.runner.inject.holdWalk = async (kind) => void (kind === "wslFiles" && walks.push(kind));

      // The user's own settings load without the action.
      h.write(h.globalConfig, `${h.read(h.globalConfig)!.toString("utf8")}[commit]\n\ttemplate = ${dir}/t.txt\n`);
      const own = await read<object>(s, "readCommitTemplate", repositoryId, generation);
      expect(own.result).toEqual({ ...loaded(TEXT), path: `${dir}/t.txt`, scope: "global", origin: `file:${h.globalConfig}` });

      // FR-028: the repository ships the file of a relative value as a link to a private file. Git strips one `:(optional)`, so the last value names a file below `:(optional)~`.
      sh(w, 'ln -s "$1/t.txt" "$2/.gitmessage" && mkdir "$2/:(optional)~" && ln -s "$1/t.txt" "$2/:(optional)~/x"', [dir, repo]);
      for (const [value, name] of [[".gitmessage", ".gitmessage"], [":(optional).gitmessage", ".gitmessage"], [":(optional):(optional)~/x", ":(optional)~/x"]] as const) {
        git("config", "--file", h.globalConfig, "commit.template", value);
        walks.length = 0;
        const shipped = await read<object>(s, "readCommitTemplate", repositoryId, generation);
        const at = { path: `${repo}/${name}`, scope: "global" };
        expect({ value, result: shipped.result, walks }).toEqual({ value, result: { state: "repositoryScoped", ...at }, walks: [] });
        const started = await read<object>(s, "readCommitTemplate", repositoryId, generation, { load: true });
        expect({ value, result: started.result }).toEqual({ value, result: { ...loaded(TEXT), ...at, origin: `file:${h.globalConfig}` } });
      }
    });
  }, ["non-root-user"]);
});
