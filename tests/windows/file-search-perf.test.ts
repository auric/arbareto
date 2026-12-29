// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 026 T039: the budgets B1 to B7 of plan.md "Budgets" in the packaged app-folder copy (`ARBARETO_APP_DIR`). `Local: package`.
// Fixture T100K: 100,000 files of 1 KiB, each text in 1% of them. 026 T017 owns it and is open, so this file builds it.
// Three more files serve B5 and B6: a 4 MiB file, a small file, and a file above the match limit. The first two hold one same match each. The tip commit changes one small file.
// Git's own time is one `git grep` with the arguments of commands.ts `grepArgs`, from spawn to exit. Cold is the first search of a new app session and the first `git grep`. A cold run after a reboot is unverified.
// Each run searches the other of two texts, so the old summary never counts as the result.
// B5 opens the File tree target of a commit match. Its Git time is the four `readTreeFile` steps, as in 014 B8. The working-tree target has no measurement here.
// B6 follows the 014 "Budget rules": the renderer held after a forced garbage collection counts. The other processes are a record.
// Control: a wait of 1 s before the answer of `searchFiles` must fail B2.

import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { blameNumstatArgs, blobArgs, blobSizeArgs, emptyTreeArgs, grepArgs } from "../../src/git-service/commands";
import { fixturePath, FIXTURE_ROOT, ownedGit } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { MOD } from "./cdp";
import { descendants } from "./installed-app";
import { caseTimeout, focusOn, gitRun, held, js, MIB, packaged, press, probing, r1, RUNS, startSampler, timed, until, type Session } from "./path-tree-perf";
import { holds, judge, series, usable } from "./perf-page";
import { median, mib } from "./perf-memory";

for (const source of ["./perf-page.ts", "./path-tree-perf.ts", "../../src/git-service/commands.ts", "../../src/git-service/file-search.ts", "../../src/frontend/history/SearchView.tsx", "../../src/frontend/state/file-search.ts"]) printOrigin(source, import.meta.dir);

const B1 = { p95: 100, max: 500 };
const allowed = (gitMs: number) => gitMs + Math.max(gitMs / 10, 500);
const CANCEL_MS = 1_000;
const GONE_MS = 5_000;
const B5_EXTRA_MS = 150;
const B6_BYTES = 64 * MIB;
const LIMIT = 10_000;

// ---- Fixture T100K ----

const FILES = 100_000;
const TEXTS = [{ text: "needle", every: 100, at: 0 }, { text: "pinned", every: 100, at: 50 }] as const;
const DEEP = "deepmark";
const PLENTY = "plenty";
const BIG = "extra/a-4mib.txt";
const BIG_LINES = 65_536;
const DEEP_LINE = 60_000;
const line = (text: string) => text.padEnd(63, ".");
const DEEP_BIG = line(`${DEEP} in the large file`);
const DEEP_SMALL = line(`${DEEP} in the small file`);
const FILE = (i: number) => Array.from({ length: 16 }, (_, k) => line(`${i} ${k}${k === 8 ? TEXTS.filter((t) => i % t.every === t.at).map((t) => ` ${t.text}`).join("") : ""}`)).join("\n") + "\n";

// ---- Page expressions (src/frontend/history/SearchView.tsx, TreeFileView.tsx) ----

const VIEW = `document.querySelector('[data-slot=search-view]')`;
const FIELD = `${VIEW}?.querySelector('input[aria-label="Text to find"]')`;
const STATUS = `[...(${VIEW}?.querySelectorAll('[role=status] p') ?? [])].map((p) => p.textContent)`;
const shows = (text: string) => `${STATUS}.includes(${js(text)})`;
const SEARCHING = shows("Searching…");
const number = (n: number) => n.toLocaleString("en-US");
const summary = (matches: number, files: number, scope: string) => shows(`${number(matches)} matches in ${number(files)} files in ${scope}. Binary files are not searched.`);
const contentLine = (at: number, text: string) => `document.querySelector('[data-slot=tree-file] [role=region][aria-label="File content"] [data-line="${at}"] .select-text')?.textContent === ${js(text)}`;

describe.skipIf(process.platform !== "win32")("026 T039 packaged Find in files budgets", () => {
  const { reason, session, end, toCommit } = packaged();
  const g = (repo: string, args: string[], input?: Buffer) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, input === undefined ? {} : { input }).toString("utf8").trim();

  type World = { repo: string; top: string; tip: string; big: string };
  const worlds = new Map<number, World>();
  function build(files: number): World {
    const known = worlds.get(files);
    if (known !== undefined) return known;
    const started = performance.now();
    const repo = fixturePath(`t${files}`);
    mkdirSync(repo, { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    const commit = (second: number, message: string) => `commit refs/heads/main\ncommitter Arbareto Fixture <fixture@arbareto.invalid> ${1_577_836_800 + second} +0000\ndata ${message.length}\n${message}\n`;
    const file = (path: string, text: string) => `M 100644 inline ${path}\ndata ${text.length}\n${text}\n`;
    const parts = [Buffer.from(commit(0, "files"))];
    for (let i = 0; i < files; i++) parts.push(Buffer.from(file(`d${String(Math.floor(i / 1_000)).padStart(3, "0")}/f${String(i).padStart(6, "0")}.txt`, FILE(i))));
    parts.push(Buffer.from(file(BIG, Array.from({ length: BIG_LINES }, (_, i) => `${i + 1 === DEEP_LINE ? DEEP_BIG : line(`L${i + 1}`)}\n`).join(""))));
    parts.push(Buffer.from(file("extra/b-plenty.txt", Array.from({ length: LIMIT + 2_000 }, (_, i) => `${PLENTY} ${i}\n`).join(""))));
    parts.push(Buffer.from(file("extra/c-small.txt", `${DEEP_SMALL}\n`)));
    parts.push(Buffer.from(`${commit(1, "tip")}${file("tip.txt", "tip\n")}`));
    g(repo, ["fast-import", "--quiet"], Buffer.concat(parts));
    g(repo, ["reset", "-q", "--hard", "main"]);
    const tip = g(repo, ["rev-parse", "HEAD"]);
    const w = { repo, top: g(repo, ["rev-parse", "--show-toplevel"]), tip, big: g(repo, ["rev-parse", `${tip}:${BIG}`]) };
    worlds.set(files, w);
    console.log(`OBSERVATION PERF: the fixture of ${files} files built in ${r1((performance.now() - started) / 1000)} s`);
    return w;
  }
  // One `git grep`, its time and its matches. Each record ends with LF, and the fixture has no LF in a path.
  function grep(repo: string, oid: string | null, text: string): { ms: number; matches: number; files: number } {
    const { ms, out } = gitRun(repo, grepArgs({ oid, mode: "fixed", matchCase: false, includeUntracked: false, patterns: [text] }));
    const records = out.toString("utf8").split("\n").filter((l) => l !== "");
    return { ms, matches: records.length, files: new Set(records.map((l) => l.slice(0, l.indexOf("\0")))).size };
  }

  // This case starts no app. It builds a small fixture with the same builder.
  test.skipIf(GIT === null)(
    "fixture: each file has 1 KiB, 1% of the files hold each text in the commit and in the working tree, one file has 4 MiB, and one text passes the match limit",
    () => {
      const w = build(2_000);
      const sizes = new Set(g(w.repo, ["ls-tree", "-r", "-l", w.tip, "d000/", "d001/"]).split("\n").map((l) => l.split(/\s+/)[3]));
      const found = (oid: string | null) => TEXTS.map((t) => grep(w.repo, oid, t.text)).map(({ matches, files }) => ({ matches, files }));
      expect({ sizes: [...sizes], commit: found(w.tip), tree: found(null), deep: grep(w.repo, w.tip, DEEP).matches, plenty: grep(w.repo, w.tip, PLENTY).matches > LIMIT, big: g(w.repo, ["cat-file", "-s", w.big]) }).toEqual({
        sizes: ["1024"],
        commit: [{ matches: 20, files: 20 }, { matches: 20, files: 20 }],
        tree: [{ matches: 20, files: 20 }, { matches: 20, files: 20 }],
        deep: 2,
        plenty: true,
        big: `${4 * MIB}`,
      });
    },
    120_000,
  );

  async function openSearch(s: Session, w: World): Promise<void> {
    await toCommit(s, w.tip);
    await press(s.c, "f", MOD.Ctrl | MOD.Shift);
    await holds(s.c, "the focus in the search field", `!!(${FIELD}) && document.activeElement === (${FIELD})`);
  }
  // Puts `text` into the field. Search becomes available after the matching probe of the view.
  async function type(s: Session, text: string): Promise<void> {
    await focusOn(s.c, FIELD, "the search field");
    await s.c.evaluate(`(${FIELD}).select(); true`);
    await s.c.send("Input.insertText", { text });
    await until<string>(s.c, "the search text", `(${FIELD}).value`, (v) => v === text);
    await holds(s.c, "the available Search button", usable(`${VIEW}?.querySelector('button[aria-keyshortcuts="Enter"]')`));
  }

  test.skipIf(reason !== null)(
    `B1, B2, B3, B4, B7: on ${FILES} files a commit search and a working-tree search end within Git's own time plus max(10%, 500 ms), cold and warm (median of ${RUNS}); Searching… shows within the SC-005 target; Cancel stops within ${CANCEL_MS} ms and leaves no process`,
    async () => {
      const w = build(FILES);
      const scopes = [
        { id: "B2", oid: w.tip as string | null, name: `commit ${w.tip.slice(0, 12)}`, value: `commit ${w.tip}` },
        { id: "B3", oid: null, name: "the working tree", value: "workingTree" },
      ];
      const oracles = scopes.map((scope) => {
        const runs = Array.from({ length: RUNS + 1 }, (_, run) => grep(w.repo, scope.oid, TEXTS[run % 2]!.text));
        for (const r of runs) expect({ matches: r.matches, files: r.files }).toEqual({ matches: FILES / 100, files: FILES / 100 });
        const warm = median(runs.slice(1).map((r) => r.ms));
        console.log(`OBSERVATION PERF: 026 ${scope.id} git grep: run 0 ${r1(runs[0]!.ms)} ms, warm ${js(runs.slice(1).map((r) => r1(r.ms)))} ms, median ${r1(warm)} ms`);
        return { cold: runs[0]!.ms, warm };
      });
      const s = await session("f026", w.repo, w.top, w.tip);
      const sampler = startSampler(s.app.pid);
      const failures: string[] = [];
      try {
        await openSearch(s, w);
        const started: number[] = [];
        for (const [i, scope] of scopes.entries()) {
          await s.c.evaluate(`(() => { const e = ${VIEW}.querySelector('select[aria-label="Search in"]'); e.value = ${js(scope.value)}; e.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
          await until<string | null>(s.c, `the scope ${scope.name}`, `${VIEW}?.querySelector('select[aria-label="Search in"]')?.value ?? null`, (v) => v === scope.value);
          // Both texts have the same counts, so the check also needs the start of its own search.
          const done = `window.__f026 && ${summary(FILES / 100, FILES / 100, scope.name)}`;
          const running = `(window.__f026 ||= ${SEARCHING})`;
          const { value } = await series(s, sampler, `026 ${scope.id}`, async () => {
            const runs: number[] = [];
            for (let run = 0; run <= RUNS; run++) {
              await type(s, TEXTS[run % 2]!.text);
              await s.c.evaluate("(window.__f026 = false, true)");
              const [first, final] = await timed(s.c, `026 ${scope.id} run ${run}`, [running, done], () => press(s.c, "Enter"));
              started.push(first!);
              runs.push(final!);
            }
            return runs;
          });
          judge(failures, `026 ${scope.id} cold`, value.slice(0, 1), { max: allowed(oracles[i]!.cold) });
          judge(failures, `026 ${scope.id} warm`, value.slice(1), { median: allowed(oracles[i]!.warm) });

          await type(s, TEXTS[1]!.text);
          const probe = await probing(s.c, `026 B7 ${scope.id}`, () => press(s.c, "Enter"), async () => {
            await holds(s.c, "the running search", SEARCHING);
            await holds(s.c, "the end of the search", `!${SEARCHING}`);
          }, FIELD);
          if (!probe.pass) failures.push(probe.label);

          const cancels: number[] = [];
          for (let run = 0; run < RUNS; run++) {
            await type(s, TEXTS[run % 2]!.text);
            await press(s.c, "Enter");
            await holds(s.c, "the running search", SEARCHING);
            const [ms] = await timed(s.c, `026 B4 ${scope.id} run ${run}`, [shows("Search canceled.")], () => press(s.c, "Escape"));
            cancels.push(ms!);
          }
          judge(failures, `026 B4 ${scope.id}`, cancels, { max: CANCEL_MS });
          await Bun.sleep(GONE_MS);
          const left = descendants(s.app.pid).filter((p) => /\sgrep\s/.test(p.commandLine ?? ""));
          if (left.length > 0) failures.push(`B4 ${scope.id}: ${left.length} git grep processes ${GONE_MS} ms after Cancel`);
        }
        judge(failures, "026 B1", started, B1);
        expect(failures).toEqual([]);
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(60),
  );

  test.skipIf(reason !== null)(
    `B5, B6: a selected match in a 4 MiB file shows its line within ${B5_EXTRA_MS} ms plus Git's time, cold and warm (median of ${RUNS}); a result of ${LIMIT} matches adds at most 64 MiB`,
    async () => {
      const w = build(FILES);
      const git = Array.from({ length: RUNS + 1 }, () => {
        const size = gitRun(w.repo, blobSizeArgs(), Buffer.from(`${w.big}\n`));
        const tree = gitRun(w.repo, emptyTreeArgs(), new Uint8Array());
        const numstat = gitRun(w.repo, blameNumstatArgs(tree.out.toString("latin1").trim(), w.tip, "sha1", BIG));
        const blob = gitRun(w.repo, blobArgs(w.big, "sha1"));
        return size.ms + tree.ms + numstat.ms + blob.ms;
      });
      const s = await session("f026-b5", w.repo, w.top, w.tip);
      const sampler = startSampler(s.app.pid);
      const failures: string[] = [];
      try {
        await openSearch(s, w);
        const before = await held(s.c, sampler, "026 B6 base (the empty search view)");
        await type(s, PLENTY);
        await series(s, sampler, "026 B6 limited search", async () => {
          await press(s.c, "Enter");
          await holds(s.c, "the limit", shows("Search stopped at 10,000 matches."));
        });
        const after = await held(s.c, sampler, "026 B6 after the limited result");
        const grown = after.window.kinds.wvRenderer - before.window.kinds.wvRenderer;
        console.log(`OBSERVATION PERF: 026 B6: the renderer held ${mib(grown)} MiB more, budget ${mib(B6_BYTES)} MiB; all Arbareto processes ${mib(after.window.bytes - before.window.bytes)} MiB more (record only)`);
        if (grown > B6_BYTES) failures.push(`B6: ${mib(grown)} MiB`);

        await type(s, DEEP);
        await press(s.c, "Enter");
        await holds(s.c, "the two matches", summary(2, 2, `commit ${w.tip.slice(0, 12)}`));
        const big = contentLine(DEEP_LINE, DEEP_BIG);
        const { value } = await series(s, sampler, "026 B5", async () => {
          const runs: number[] = [];
          // F3 selects the match in the 4 MiB file, then the match in the small file. Shift+F3 goes back.
          for (let run = 0; run <= RUNS; run++) {
            const [ms] = await timed(s.c, `026 B5 run ${run}`, [big], () => press(s.c, "F3", run === 0 ? 0 : MOD.Shift));
            runs.push(ms!);
            await press(s.c, "F3");
            await holds(s.c, "the match of the small file", `${contentLine(1, DEEP_SMALL)} && !(${big})`);
          }
          return runs;
        });
        judge(failures, "026 B5 cold", value.slice(0, 1), { max: git[0]! + B5_EXTRA_MS });
        judge(failures, "026 B5 warm", value.slice(1), { median: median(git.slice(1)) + B5_EXTRA_MS });
        expect(failures).toEqual([]);
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(45),
  );
});
