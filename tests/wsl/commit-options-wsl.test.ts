// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T039: the commit options through the distro Git (spec User Story 7). `Local: WSL`, alone.
// The oracle is the distro Git's own `commit` on a `cp -a` copy. The Windows files hold the bounds and the refused forms.
// Controls: drop `--signoff` and the author from the arguments of the commit, and give `--fixup` the target `HEAD`.
// Accept each fixup target in commit-review.ts, and load each template scope in commit-options.ts.
// For the template file: refuse a link in the `template` text, drop its `chdir` or its compare with `$want`, and skip the path compare in wsl-files.ts.
// Load a relative value of the global scope without `load` in commit-options.ts.

import { describe, expect } from "bun:test";
import { printOrigin } from "../origin";
import { AUTHOR, commit, printOrigins, read, review, reviewOk } from "../git/commit-options-harness";
import { outcome, readOk, SUCCEEDED } from "../git/hunk-harness";
import { fc, gitOut, gitRun, importStream, type GitHost } from "../git/remote-fixtures";
import { ANY_EXIT, sendSync } from "../git/sync-harness";
import { COMMIT_MESSAGE_BYTES } from "../../src/contracts/limits";
import { sh } from "./fixtures";
import { hostOf, open, request, RESPONSE_MS, useWorkbenchWsl, W, withWsl } from "./workbench-wsl-harness";
import type { WslHost } from "./wsl-host";

printOrigins();
printOrigin("./commit-options-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

const VALUE = `${AUTHOR.name} <${AUTHOR.email}>`;

let builds = 0;
// `base`, then `second`, then one staged change. `other` holds a commit that `main` does not hold.
function build(w: WslHost): { h: GitHost; repo: string; git: (...args: string[]) => string } {
  const h = hostOf(w);
  const repo = `${h.root}/t039-${++builds}`;
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
  importStream(h, repo, [
    fc({ mark: 1, message: "base\n", files: { "a.txt": "one\n" } }),
    fc({ mark: 2, message: "second subject\n\nsecond body\n", from: 1, files: { "a.txt": "two\n" } }),
    fc({ mark: 3, ref: "refs/heads/other", message: "other\n", from: 1, files: { "b.txt": "b\n" } }),
  ]);
  gitRun(h, repo, ["reset", "-q", "--hard", "main"]);
  h.write(`${repo}/a.txt`, "three\n");
  gitRun(h, repo, ["add", "--", "a.txt"]);
  return { h, repo, git: (...args) => gitOut(h, repo, args).trim() };
}
// The times differ per run.
const facts = (h: GitHost, repo: string, rev = "HEAD") => gitOut(h, repo, ["log", "-1", "--format=%T%n%P%n%an <%ae>%n%cn <%ce>%n%B", rev, "--"]);

const CASES: Record<string, { options: (target: string) => object; message: string; own: (target: string) => string[] }> = {
  "sign-off": { options: () => ({ signoff: true }), message: "Subject\n\nBody\n", own: () => ["--file=-", "--signoff"] },
  "another author": { options: () => ({ author: AUTHOR }), message: "Subject\n", own: () => ["--file=-", `--author=${VALUE}`] },
  "a fixup": { options: (oid) => ({ fixup: { kind: "fixup", oid } }), message: "", own: (oid) => ["--no-edit", `--fixup=${oid}`] },
  "a squash with sign-off and author": {
    options: (oid) => ({ signoff: true, author: AUTHOR, fixup: { kind: "squash", oid } }),
    message: "extra text\n",
    own: (oid) => [`--squash=${oid}`, "--file=-", "--signoff", `--author=${VALUE}`],
  },
};

describe("020 T039 commit options in the distro", () => {
  for (const [name, c] of Object.entries(CASES)) {
    W(`a commit with ${name} equals the distro Git's own commit on a copy`, async (w) => {
      const { h, repo, git } = build(w);
      const oracle = `${repo}-oracle`;
      h.copy(repo, oracle);
      gitRun(h, oracle, ["update-index", "-q", "--refresh"], { allowExit: ANY_EXIT });
      const target = git("rev-parse", "HEAD~1");
      await withWsl(w, `t039-${builds}`, async (s) => {
        const { repositoryId } = await open(s, w, repo);
        const payload = { options: c.options(target) };
        expect(outcome(await commit(s, repositoryId, await reviewOk(s, repositoryId, payload), c.message, payload))).toEqual(SUCCEEDED);
      });
      gitRun(h, oracle, ["commit", "-q", ...c.own(target)], { input: Buffer.from(c.message) });
      expect(facts(h, repo)).toBe(facts(h, oracle));
      expect(git("rev-list", "--count", "HEAD")).toBe("3");
    });
  }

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
      const own = gitOut(h, repo, ["log", "-z", "--format=%H%x00%ae%x00%B", "HEAD", "--"]).split("\0");
      const entries: { oid: string; text: string }[] = [];
      for (let i = 0; i + 2 < own.length; i += 3) if (own[i + 1] === email && !entries.some((e) => e.text === own[i + 2])) entries.push({ oid: own[i]!, text: own[i + 2]! });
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
