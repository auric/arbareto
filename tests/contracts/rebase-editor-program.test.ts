// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T010: the rebase editor program (plan.md D6, data-model §5) under real `git rebase -i` runs. Git starts the program with its own `sh`.
// A test wrapper records the program exit code. Contract Δ10 also asks for a WSL `/bin/sh` run, which T043 owns.

import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { printOrigin } from "../origin";
import editor from "../../src/contracts/rebase-editor.json";
import { FIXED_IDENTITY, FIXED_TIMESTAMPS, FIXTURE_ROOT, fixtureEnv, useFixtureRoot } from "../git/fixture-root";
import { describeGit } from "../git/git-binary";

printOrigin("../../src/contracts/rebase-editor.json", import.meta.dir);

// Each test starts about 20 Git processes, which takes more than the default 5 s on a busy machine.
setDefaultTimeout(60_000);

const PROGRAM = `${editor.program.join("\n")}\n`;
// The test wrapper. `pre-dir` names a folder to create first, so the marker write fails.
const WRAP = [
  'if [ -f "$ARBARETO_REBASE_PLAN/pre-dir" ]; then IFS= read -r d < "$ARBARETO_REBASE_PLAN/pre-dir"; mkdir "$d"; fi',
  'sh "$ARBARETO_REBASE_PLAN/editor.sh" "$@"',
  "c=$?",
  'printf \'%s\\n\' "$c" > "$ARBARETO_REBASE_PLAN/code"',
  'exit "$c"',
  "",
].join("\n");
// A sequence editor without the marker write. `$1` is the mode word `todo`, `$2` is Git's todo path.
const FOREIGN = 'cp "$ARBARETO_REBASE_PLAN/todo" "$2"\n';

const ENV = fixtureEnv({
  GIT_AUTHOR_NAME: FIXED_IDENTITY.name,
  GIT_AUTHOR_EMAIL: FIXED_IDENTITY.email,
  GIT_COMMITTER_NAME: FIXED_IDENTITY.name,
  GIT_COMMITTER_EMAIL: FIXED_IDENTITY.email,
  GIT_TERMINAL_PROMPT: "0",
  ...FIXED_TIMESTAMPS,
});

describeGit("rebase editor program", (git) => {
  useFixtureRoot();

  const run = (cwd: string, args: string[], env: Record<string, string> = {}) => {
    const r = Bun.spawnSync([git, ...args], { cwd, env: { ...ENV, ...env }, stdout: "pipe", stderr: "pipe", timeout: 60_000 });
    return { code: r.exitCode, out: r.stdout.toString() };
  };
  const out = (cwd: string, args: string[]) => {
    const r = run(cwd, args);
    if (r.code !== 0) throw new Error(`git ${args.join(" ")} exit ${r.code}`);
    return r.out.trimEnd();
  };

  // base, then c1 to c4, each with its own file.
  const repo = (name: string) => {
    const dir = join(FIXTURE_ROOT, name);
    mkdirSync(dir, { recursive: true });
    out(dir, ["init", "-q", "-b", "main"]);
    for (const n of ["base", "c1", "c2", "c3", "c4"]) {
      writeFileSync(join(dir, `${n}.txt`), `${n}\n`);
      out(dir, ["add", "--", `${n}.txt`]);
      out(dir, ["commit", "-q", "-m", n]);
    }
    const ids = out(dir, ["rev-list", "--reverse", "HEAD"]).split("\n");
    return { dir, base: ids[0]!, c: ids.slice(1), head: ids[4]! };
  };
  const rebaseDir = (dir: string) => out(dir, ["rev-parse", "--path-format=absolute", "--git-path", "rebase-merge"]);

  const plan = (r: ReturnType<typeof repo>, files: Record<string, string>, parent = "plans") => {
    const id = crypto.randomUUID();
    const path = join(FIXTURE_ROOT, parent, id);
    const all: Record<string, string> = { "editor.sh": PROGRAM, "wrap.sh": WRAP, "foreign.sh": FOREIGN, id: `${id}\n`, expect: `refs/heads/main\n${r.base}\n${r.head}\n`, "rebase-dir": `${rebaseDir(r.dir)}\n`, ...files };
    for (const [name, text] of Object.entries(all)) {
      if (text === "") continue;
      mkdirSync(dirname(join(path, name)), { recursive: true });
      writeFileSync(join(path, name), text);
    }
    return { id, path, read: (name: string) => (existsSync(join(path, name)) ? readFileSync(join(path, name), "utf8") : null) };
  };

  const rebase = (r: ReturnType<typeof repo>, p: { path: string }, options: { merges?: boolean; config?: string[]; sequence?: string; editor?: string } = {}) =>
    run(
      r.dir,
      [
        ...(options.config ?? []).flatMap((c) => ["-c", c]),
        "rebase",
        "--interactive",
        "--no-autosquash",
        "--no-update-refs",
        options.merges ? "--rebase-merges" : "--no-rebase-merges",
        "--no-autostash",
        "--empty=stop",
        "--end-of-options",
        r.base,
      ],
      {
        ARBARETO_REBASE_PLAN: p.path.replaceAll("\\", "/"),
        GIT_SEQUENCE_EDITOR: `sh "$ARBARETO_REBASE_PLAN/${options.sequence ?? "wrap.sh"}" todo`,
        GIT_EDITOR: `sh "$ARBARETO_REBASE_PLAN/${options.editor ?? "editor.sh"}" message`,
      },
    );
  const subjects = (dir: string) => out(dir, ["log", "--reverse", "--format=%s", "HEAD"]).split("\n").slice(1);
  const unchanged = (r: ReturnType<typeof repo>) => {
    expect(out(r.dir, ["rev-parse", "HEAD"])).toBe(r.head);
    expect(out(r.dir, ["symbolic-ref", "HEAD"])).toBe("refs/heads/main");
    expect(existsSync(rebaseDir(r.dir))).toBe(false);
  };

  test("todo mode writes the plan todo and exits 0", () => {
    const r = repo("written");
    const p = plan(r, { todo: `pick ${r.c[2]}\npick ${r.c[0]}\ndrop ${r.c[1]}\npick ${r.c[3]}\n` });
    expect(rebase(r, p).code).toBe(0);
    expect(p.read("code")).toBe("0\n");
    expect(p.read("result")).toBe("written\n");
    expect(subjects(r.dir)).toEqual(["c3", "c1", "c4"]);
    expect(existsSync(rebaseDir(r.dir))).toBe(false);
  });

  test("the marker holds the plan ID while the rebase stops", () => {
    const r = repo("marker");
    const p = plan(r, { todo: `pick ${r.c[0]}\nedit ${r.c[1]}\npick ${r.c[2]}\npick ${r.c[3]}\n` });
    expect(rebase(r, p).code).toBe(0);
    expect(readFileSync(join(rebaseDir(r.dir), "arbareto-plan"), "utf8")).toBe(`${p.id}\n`);
    expect(run(r.dir, ["rebase", "--abort"]).code).toBe(0);
    unchanged(r);
  });

  test("a HEAD that differs from `expect` gives stale, exit 3, and no change", () => {
    const r = repo("stale");
    const p = plan(r, { expect: `refs/heads/main\n${r.base}\n${r.c[2]}\n`, todo: `drop ${r.c[0]}\npick ${r.c[1]}\npick ${r.c[2]}\npick ${r.c[3]}\n` });
    expect(rebase(r, p).code).toBeGreaterThan(0);
    expect(p.read("code")).toBe("3\n");
    expect(p.read("result")).toBe("stale\n");
    unchanged(r);
  });

  test("a missing plan file gives unreadable, exit 5, and no change", () => {
    const r = repo("unreadable");
    const p = plan(r, { id: "", todo: `drop ${r.c[0]}\npick ${r.c[1]}\npick ${r.c[2]}\npick ${r.c[3]}\n` });
    expect(rebase(r, p).code).toBeGreaterThan(0);
    expect(p.read("code")).toBe("5\n");
    expect(p.read("result")).toBe("unreadable\n");
    unchanged(r);
  });

  test("a plan without `todo` and without `commands` gives unreadable", () => {
    const r = repo("no-source");
    const p = plan(r, {});
    expect(rebase(r, p).code).toBeGreaterThan(0);
    expect(p.read("result")).toBe("unreadable\n");
    unchanged(r);
  });

  test("a failed marker write gives unwritten, exit 6, and no change", () => {
    const r = repo("unwritten");
    const p = plan(r, { "pre-dir": `${rebaseDir(r.dir)}/arbareto-plan\n`, todo: `drop ${r.c[0]}\npick ${r.c[1]}\npick ${r.c[2]}\npick ${r.c[3]}\n` });
    expect(rebase(r, p).code).toBeGreaterThan(0);
    expect(p.read("code")).toBe("6\n");
    expect(p.read("result")).toBe("unwritten\n");
    unchanged(r);
  });

  test("message mode writes the prepared message bytes of a reword", () => {
    const r = repo("reword");
    const text = "new \\ title\r\n\n  body\twith é\nlast line";
    const p = plan(r, { todo: `pick ${r.c[0]}\nreword ${r.c[1]}\npick ${r.c[2]}\npick ${r.c[3]}\n`, [`messages/${r.c[1]}`]: text });
    expect(rebase(r, p, { config: ["commit.cleanup=verbatim"] }).code).toBe(0);
    const body = out(r.dir, ["cat-file", "commit", "HEAD~2"]);
    expect(body.slice(body.indexOf("\n\n") + 2)).toBe(text);
    expect(p.read("offered")).toBe(`${r.c[1]}\n`);
  });

  test("message mode at a group end takes the message of the `fixup -C` row", () => {
    const r = repo("group");
    const p = plan(r, { todo: `pick ${r.c[0]}\nsquash ${r.c[1]}\nfixup -C ${r.c[2]}\npick ${r.c[3]}\n`, [`messages/${r.c[2]}`]: "group message\n" });
    expect(rebase(r, p).code).toBe(0);
    expect(out(r.dir, ["log", "-1", "--format=%B", "HEAD~1"])).toBe("group message");
    expect(p.read("offered")).toBe(`${r.c[2]}\n`);
  });

  test("message mode without a message file keeps Git's prepared message", () => {
    const r = repo("no-message");
    const p = plan(r, { todo: `pick ${r.c[0]}\nreword ${r.c[1]}\npick ${r.c[2]}\npick ${r.c[3]}\n` });
    expect(rebase(r, p).code).toBe(0);
    expect(subjects(r.dir)).toEqual(["c1", "c2", "c3", "c4"]);
  });

  test("message mode of a rebase without this plan's marker changes nothing", () => {
    const r = repo("foreign");
    const p = plan(r, { todo: `pick ${r.c[0]}\nreword ${r.c[1]}\npick ${r.c[2]}\npick ${r.c[3]}\n`, [`messages/${r.c[1]}`]: "not used\n" });
    expect(rebase(r, p, { sequence: "foreign.sh" }).code).toBe(0);
    expect(subjects(r.dir)).toEqual(["c1", "c2", "c3", "c4"]);
  });

  test("message mode under a marker that holds another plan ID exits 0 and changes nothing", () => {
    const r = repo("other-marker");
    const other = crypto.randomUUID();
    const sequence = `IFS= read -r d < "$ARBARETO_REBASE_PLAN/rebase-dir"\nprintf '%s\\n' ${other} > "$d/arbareto-plan"\ncp "$ARBARETO_REBASE_PLAN/todo" "$2"\n`;
    const p = plan(r, { "other.sh": sequence, todo: `pick ${r.c[0]}\nreword ${r.c[1]}\npick ${r.c[2]}\npick ${r.c[3]}\n`, [`messages/${r.c[1]}`]: "not used\n" });
    expect(rebase(r, p, { sequence: "other.sh", editor: "wrap.sh" }).code).toBe(0);
    expect(p.read("code")).toBe("0\n");
    expect(subjects(r.dir)).toEqual(["c1", "c2", "c3", "c4"]);
  });

  // `git rev-parse --local-env-vars`: a hook inherits `GIT_DIR`, and `-C` does not change it.
  const nested = (other: string) => `#!/bin/sh\n[ -f "$ARBARETO_REBASE_PLAN/nested" ] && exit 0\n: > "$ARBARETO_REBASE_PLAN/nested"\nunset $(git rev-parse --local-env-vars)\ngit -C "${other.replaceAll("\\", "/")}" commit -q --allow-empty -e -m own\n`;

  test("a post-commit hook that commits in another repository during a reword gets no prepared message", () => {
    const r = repo("nested");
    const other = repo("nested-other");
    writeFileSync(join(r.dir, ".git", "hooks", "post-commit"), nested(other.dir), { mode: 0o755 });
    const p = plan(r, { todo: `pick ${r.c[0]}\nreword ${r.c[1]}\npick ${r.c[2]}\npick ${r.c[3]}\n`, [`messages/${r.c[1]}`]: "reworded\n" });
    expect(rebase(r, p).code).toBe(0);
    expect(subjects(other.dir)).toEqual(["c1", "c2", "c3", "c4", "own"]);
    expect(subjects(r.dir)).toEqual(["c1", "reworded", "c3", "c4"]);
  });

  test("in a linked worktree the reword gets the prepared message, and a hook commit in the main worktree does not", () => {
    const r = repo("nested-main");
    const dir = join(FIXTURE_ROOT, "nested linked");
    out(r.dir, ["worktree", "add", "-q", "-b", "linked", dir]);
    writeFileSync(join(r.dir, ".git", "hooks", "post-commit"), nested(r.dir), { mode: 0o755 });
    const linked = { ...r, dir };
    const p = plan(linked, { expect: `refs/heads/linked\n${r.base}\n${r.head}\n`, todo: `reword ${r.c[0]}\npick ${r.c[1]}\npick ${r.c[2]}\npick ${r.c[3]}\n`, [`messages/${r.c[0]}`]: "reworded\n" });
    expect(rebase(linked, p).code).toBe(0);
    expect(subjects(r.dir)).toEqual(["c1", "c2", "c3", "c4", "own"]);
    expect(subjects(dir)).toEqual(["reworded", "c2", "c3", "c4"]);
  });

  test.skipIf(process.platform !== "win32")("a rebase-dir in another letter case still names the message file", () => {
    const r = repo("letter-case");
    const p = plan(r, { "rebase-dir": `${rebaseDir(r.dir).toUpperCase()}\n`, todo: `reword ${r.c[0]}\npick ${r.c[1]}\npick ${r.c[2]}\npick ${r.c[3]}\n`, [`messages/${r.c[0]}`]: "reworded\n" });
    expect(rebase(r, p).code).toBe(0);
    expect(subjects(r.dir)).toEqual(["reworded", "c2", "c3", "c4"]);
  });

  // NTFS refuses `"` in a name, so the quote is `'`.
  test("a plan path with a space, a quote, and non-ASCII characters works in both modes", () => {
    const r = repo("odd-path");
    const p = plan(r, { todo: `pick ${r.c[2]}\nreword ${r.c[0]}\npick ${r.c[1]}\npick ${r.c[3]}\n`, [`messages/${r.c[0]}`]: "odd path reword\n" }, "plans it's é ж");
    expect(p.path).toContain(" it's é ж");
    expect(rebase(r, p).code).toBe(0);
    expect(p.read("code")).toBe("0\n");
    expect(p.read("result")).toBe("written\n");
    expect(subjects(r.dir)).toEqual(["c3", "odd path reword", "c2", "c4"]);
    expect(existsSync(rebaseDir(r.dir))).toBe(false);
  });

  test("Rebase merges mode changes the `p` lines of the backup by `commands`", () => {
    const r = repo("merges");
    const p = plan(r, { [`commands/${r.c[1]}`]: "reword\n", [`commands/${r.c[2]}`]: "drop\n", [`messages/${r.c[1]}`]: "merges reword\n" });
    expect(rebase(r, p, { merges: true, config: ["rebase.abbreviateCommands=true"] }).code).toBe(0);
    expect(p.read("result")).toBe("written\n");
    expect(subjects(r.dir)).toEqual(["c1", "merges reword", "c4"]);
  });

  test("a `commands` file without its pick line gives mismatch, exit 4, and no change", () => {
    const r = repo("mismatch");
    const p = plan(r, { [`commands/${r.c[1]}`]: "drop\n", [`commands/${r.base}`]: "drop\n" });
    expect(rebase(r, p, { merges: true }).code).toBeGreaterThan(0);
    expect(p.read("code")).toBe("4\n");
    expect(p.read("result")).toBe("mismatch\n");
    unchanged(r);
  });
});

describe("rebase editor program text", () => {
  test("it uses no command substitution, no eval, and no external program", () => {
    expect(PROGRAM).not.toMatch(/\$\((?!\()|`|\beval\b|\bexec\b|\bsed\b|\bcat\b|\bmv\b|\bcp\b|\brm\b/);
    expect(PROGRAM.startsWith("set -f\n")).toBe(true);
  });
});
