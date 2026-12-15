// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T040 (File tree part): the budgets B5, B6, B8, B9, and B10 of plan.md "Budgets" (spec SC-007) in the packaged app-folder copy (`ARBARETO_APP_DIR`). `Local: Windows`, `Local: package`. T037 measures B7.
// One fixture, built with `git mktree -z` as tests/git/commit-tree.test.ts `buildLarge` does. Every name has at most 21 bytes (plan.md D5).
// Branch big: Q has a root of 99,999 entries. P, its child, adds the 4 MiB text file. B, the child of P, has a root of 100,000 entries with folder d first.
// So the Changed files lists of P and B stay small, and the History walk to K2 passes only B and P.
// Branch k: K1 has a root of 1,000 entries with folder d (1,000 entries). K2, the child of K1, has folder e in place of d.
// Branch main: S, one small file, is HEAD and the working tree. The other trees never reach the disk.
// Cold is the first tree read and the first content read of a new app session. A cold run after a reboot is unverified.
// Git's time for B8 is the wall time of the four service steps of contract Δ3 `readTreeFile` (commit-tree.ts): size, empty tree, binary check, and read.

import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { blameNumstatArgs, blobArgs, blobSizeArgs, emptyTreeArgs } from "../../src/git-service/commands";
import { fixturePath, FIXTURE_ROOT, ownedGit } from "../git/fixture-root";
import { GIT } from "../git/git-binary";
import { printOrigin } from "../origin";
import { median, mib, splitText } from "./perf-memory";
import { baseWindow, caseTimeout, cpuRecord, focusOn, gitRun, held, historyList, ipcOf, js, MEMORY_RUNS, MIB, packaged, peak, plateau, press, probing, r1, record, RUNS, snapshot, startSampler, TASK, timed, until, WINDOW_MS, type Held, type Sampler, type Session } from "./path-tree-perf";

for (const source of ["../../src/git-service/commands.ts", "../../src/frontend/history/TreeBrowser.tsx", "../../src/frontend/history/TreeFileView.tsx", "../../src/frontend/state/commit-tree.ts"]) printOrigin(source, import.meta.dir);

// ---- Budgets (plan.md "Budgets", fixed 2026-11-26) ----

const B5_MS = 300;
const B6_MS = 1_000;
const B8_EXTRA_MS = 150;
// B10, and "Memory within B10" of B5, B6, and B8. B10 counts the renderer held after a forced garbage collection (plan.md "Budget rules", user decision 2026-12-14).
const B10_BYTES = 64 * MIB;
// T069 instrument control: B5 reads no IPC call, so it runs without the CDP Network domain. "on" runs it with the domain, for the comparison of both modes.
const B5_NETWORK = (() => {
  const text = process.env.ARBARETO_T069_NETWORK ?? "off";
  if (text !== "on" && text !== "off") throw new Error(`ARBARETO_T069_NETWORK must be "on" or "off": ${JSON.stringify(text)}`);
  return text === "on";
})();

// ---- The fixture ----

const BIG = "a-4mib.txt";
// 65,536 lines of 64 bytes: 4 MiB, within BLAME_FILE_BYTES and BLAME_FILE_LINES (src/contracts/limits.ts).
const BIG_LINES = 65_536;
const bigLine = (i: number) => `L${String(i + 1).padStart(6, "0")} `.padEnd(63, "x");
const BIG_TEXT = Array.from({ length: BIG_LINES }, (_, i) => `${bigLine(i)}\n`).join("");
const names = (count: number) => Array.from({ length: count }, (_, i) => `f${String(i).padStart(6, "0")}`.padEnd(21, "x"));

// ---- Page expressions (TreeBrowser.tsx, TreeFileView.tsx) ----

const BUSY = `!!document.querySelector('[data-slot=file-tree] [aria-busy=true]')`;
const row = (level: number, pos: number) => `document.querySelector('[data-slot=file-tree] [role=tree] [role=treeitem][aria-level="${level}"][aria-posinset="${pos}"]')`;
const rootShown = (first: string, size: number) => `!${BUSY} && (${row(1, 1)})?.getAttribute('aria-label') === ${js(first)} && (${row(1, 1)})?.getAttribute('aria-setsize') === '${size}'`;
const folderShown = (size: number) => `(${row(1, 1)})?.getAttribute('aria-expanded') === 'true' && (${row(2, 1)})?.getAttribute('aria-setsize') === '${size}'`;
const CONTENT_FIRST = `(document.querySelector('[data-slot=tree-file] [role=region][aria-label="File content"] .select-text')?.textContent ?? null)`;
const bigShown = `${CONTENT_FIRST} === ${js(bigLine(0))}`;
const tab = (start: string) => `[...document.querySelectorAll('[role=tablist][aria-label="Files of the commit"] [role=tab]')].find((t) => t.textContent.startsWith(${js(start)}))`;
const changedShown = `${tab("Changed files")}?.getAttribute('aria-selected') === 'true' && !!document.querySelector('[data-section=changedFiles] [role=treeitem]')`;

describe.skipIf(process.platform !== "win32")("T040 packaged File tree budgets", () => {
  const { reason, session, end, toCommit } = packaged();
  const g = (repo: string, args: string[], input?: string | Uint8Array) => ownedGit(GIT!, FIXTURE_ROOT, repo, args, input === undefined ? {} : { input: Buffer.from(input) }).toString("utf8").trim();

  type World = { repo: string; top: string; big: string; S: string; K1: string; K2: string; P: string; B: string };
  let built: World | null = null;
  function world(): World {
    if (built !== null) return built;
    const started = performance.now();
    const repo = fixturePath("tree-perf");
    mkdirSync(repo, { recursive: true });
    g(repo, ["init", "-q", "-b", "main"]);
    for (const [key, value] of [["core.autocrlf", "false"], ["core.eol", "lf"], ["core.safecrlf", "false"]] as const) g(repo, ["config", key, value]);
    let day = 0;
    const env = () => {
      const date = `2026-01-0${++day}T00:00:00+0000`;
      return { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
    };
    writeFileSync(join(repo, "readme.txt"), "s\n");
    g(repo, ["add", "--", "readme.txt"]);
    ownedGit(GIT!, FIXTURE_ROOT, repo, ["commit", "-q", "--no-verify", "-m", "S"], { env: env() });
    const S = g(repo, ["rev-parse", "HEAD"]);
    const empty = g(repo, ["hash-object", "-w", "--stdin"], new Uint8Array());
    const big = g(repo, ["hash-object", "-w", "--stdin"], BIG_TEXT);
    const mktree = (lines: string[]) => g(repo, ["mktree", "-z"], lines.map((l) => `${l}\0`).join(""));
    const blobs = (list: string[]) => list.map((n) => `100644 blob ${empty}\t${n}`);
    const commit = (tree: string, message: string, parent?: string) => ownedGit(GIT!, FIXTURE_ROOT, repo, ["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", message], { env: env() }).toString("utf8").trim();
    const root = mktree(blobs(names(99_999)));
    const Q = commit(root, "Q");
    const dir = mktree(blobs(names(1_000)));
    const K1 = commit(mktree([`040000 tree ${dir}\td`, ...blobs(names(999))]), "K1");
    const K2 = commit(mktree([`040000 tree ${dir}\te`, ...blobs(names(999))]), "K2", K1);
    const P = commit(mktree([`100644 blob ${big}\t${BIG}`, ...blobs(names(99_999))]), "P", Q);
    const B = commit(mktree([`040000 tree ${mktree(blobs(["x.txt"]))}\td`, `100644 blob ${big}\t${BIG}`, ...blobs(names(99_998))]), "B", P);
    g(repo, ["update-ref", "refs/heads/k", K2]);
    g(repo, ["update-ref", "refs/heads/big", B]);
    // The oracle of each root: `ls-tree` lists every entry once.
    const count = (oid: string) => g(repo, ["ls-tree", "-z", "--name-only", oid]).split("\0").filter((n) => n !== "").length;
    expect({ K1: count(K1), K2: count(K2), P: count(P), B: count(B), big: Number(g(repo, ["cat-file", "-s", big])) }).toEqual({ K1: 1_000, K2: 1_000, P: 100_000, B: 100_000, big: 4 * MIB });
    console.log(`OBSERVATION ${TASK}: the tree fixture built in ${r1((performance.now() - started) / 1000)} s`);
    built = { repo, top: g(repo, ["rev-parse", "--show-toplevel"]), big, S, K1, K2, P, B };
    return built;
  }

  // B8: Git's time of the four readTreeFile steps of `BIG` in B, run 0 and RUNS counted runs.
  function contentOracle(w: World): { cold: number; warm: number } {
    const runs = Array.from({ length: RUNS + 1 }, () => {
      const size = gitRun(w.repo, blobSizeArgs(), Buffer.from(`${w.big}\n`));
      const tree = gitRun(w.repo, emptyTreeArgs(), new Uint8Array());
      const numstat = gitRun(w.repo, blameNumstatArgs(tree.out.toString("latin1").trim(), w.B, "sha1", BIG));
      const blob = gitRun(w.repo, blobArgs(w.big, "sha1"));
      if (blob.out.length !== 4 * MIB) throw new Error(`cat-file blob gave ${blob.out.length} bytes`);
      return size.ms + tree.ms + numstat.ms + blob.ms;
    });
    const warm = median(runs.slice(1));
    console.log(`OBSERVATION ${TASK}: B8 Git's time of the four readTreeFile steps: run 0 ${r1(runs[0]!)} ms, runs 1 to ${RUNS} ${js(runs.slice(1).map(r1))} ms, median ${r1(warm)} ms`);
    return { cold: runs[0]!, warm };
  }

  // The B10 base: the same view and commit with the Changed files tab (plan.md B10).
  async function base(s: Session, sampler: Sampler, oid: string, label: string): Promise<number> {
    await toCommit(s, oid);
    await until<boolean>(s.c, "the Changed files tab with its rows", changedShown, (v) => v);
    const { bytes, kinds } = await baseWindow(sampler);
    console.log(`OBSERVATION ${TASK}: ${label} memory base (Changed files tab): Arbareto ${mib(bytes)} MiB, median of ${WINDOW_MS / 1000} s; split MiB: ${splitText(kinds)}`);
    return bytes;
  }
  // One measured step: the CPU record, the page time, and the memory peak against the base.
  async function measure(s: Session, sampler: Sampler, baseBytes: number, what: string, check: string, act: () => Promise<void>): Promise<{ ms: number; grown: number }> {
    const cpu = cpuRecord(s.app.pid);
    const from = Date.now();
    const [ms] = await timed(s.c, what, [check], act);
    const p = await peak(sampler, from, Date.now());
    cpu(what);
    console.log(`OBSERVATION ${TASK}: ${what}: ${r1(ms!)} ms; peak Arbareto ${mib(p.bytes)} MiB, minus the base ${mib(p.bytes - baseBytes)} MiB, budget ${mib(B10_BYTES)} MiB; Git apart, peak ${mib(p.git)} MiB; split MiB: ${p.split}`);
    return { ms: ms!, grown: p.bytes - baseBytes };
  }
  const memoryOk = (failures: string[], what: string, grown: number) => void (grown > B10_BYTES && failures.push(`${what}: memory ${mib(grown)} MiB`));
  const timeOk = (failures: string[], what: string, ms: number, budget: number) => {
    console.log(`OBSERVATION ${TASK}: ${what}: ${r1(ms)} ms, budget ${r1(budget)} ms`);
    if (ms > budget) failures.push(`${what}: ${r1(ms)} ms`);
  };

  // ---- B5, B9: a root and a folder of 1,000 entries ----

  test.skipIf(reason !== null)(
    `B5, B9: on a root of 1,000 entries and its folder of 1,000 entries the File tree shows the rows within 300 ms, cold and warm (median of ${RUNS}); the File tree adds at most 64 MiB; the SC-005 input targets hold`,
    async () => {
      const w = world();
      const s = await session("b5", w.repo, w.top, w.B, B5_NETWORK);
      const sampler = startSampler(s.app.pid);
      const failures: string[] = [];
      try {
        const baseBytes = await base(s, sampler, w.K2, "B5");
        await focusOn(s.c, tab("File tree"), "the File tree tab");
        const coldRoot = await measure(s, sampler, baseBytes, "B5 cold root of K2", rootShown("e", 1_000), () => press(s.c, "Enter"));
        await focusOn(s.c, row(1, 1), "the folder e");
        const coldFolder = await measure(s, sampler, baseBytes, "B5 cold folder e", folderShown(1_000), () => press(s.c, "ArrowRight"));
        timeOk(failures, "B5 cold root", coldRoot.ms, B5_MS);
        timeOk(failures, "B5 cold folder", coldFolder.ms, B5_MS);
        const roots: number[] = [];
        const folders: number[] = [];
        for (const m of [coldRoot, coldFolder]) memoryOk(failures, "B5 cold", m.grown);
        // Down selects K1, Up selects K2. Each new commit loads its tree (spec FR-025).
        for (let run = 0; run <= RUNS + 1; run++) {
          const [key, first] = run % 2 === 0 ? ["ArrowDown", "d"] : ["ArrowUp", "e"];
          await focusOn(s.c, historyList, "the History list");
          if (run === RUNS + 1) {
            const root = await probing(s.c, "B5 root", () => press(s.c, key), () => until<boolean>(s.c, "the root", rootShown(first, 1_000), (v) => v));
            await focusOn(s.c, row(1, 1), `the folder ${first}`);
            const folder = await probing(s.c, "B5 folder", () => press(s.c, "ArrowRight"), () => until<boolean>(s.c, "the folder", folderShown(1_000), (v) => v));
            for (const p of [root, folder]) if (!p.pass) failures.push(`B9 ${p.label}`);
            break;
          }
          const r = await measure(s, sampler, baseBytes, `B5 root run ${run}`, rootShown(first, 1_000), () => press(s.c, key));
          await focusOn(s.c, row(1, 1), `the folder ${first}`);
          const f = await measure(s, sampler, baseBytes, `B5 folder run ${run}`, folderShown(1_000), () => press(s.c, "ArrowRight"));
          memoryOk(failures, `B5 run ${run}`, Math.max(r.grown, f.grown));
          if (run > 0) (roots.push(r.ms), folders.push(f.ms));
        }
        if (record("B5 warm root", roots, B5_MS) > B5_MS) failures.push("B5 warm root median");
        if (record("B5 warm folder", folders, B5_MS) > B5_MS) failures.push("B5 warm folder median");
        expect(failures).toEqual([]);
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(20),
  );

  // ---- B6, B8, B9, B10: the root of 100,000 entries and the 4 MiB content ----

  test.skipIf(reason !== null)(
    `B6, B8, B9, B10: the root of 100,000 entries shows within 1 s, the 4 MiB content within 150 ms plus Git's time, cold and warm (median of ${RUNS}); the File tree adds at most 64 MiB; the SC-005 input targets hold`,
    async () => {
      const w = world();
      const git = contentOracle(w);
      const s = await session("b6", w.repo, w.top, w.B);
      const sampler = startSampler(s.app.pid);
      const failures: string[] = [];
      try {
        const baseBytes = await base(s, sampler, w.B, "B6");
        const baseHeld = await held(s.c, sampler, "B10 base (Changed files tab)");
        const from = Date.now();
        await focusOn(s.c, tab("File tree"), "the File tree tab");
        const coldRoot = await measure(s, sampler, baseBytes, "B6 cold root of B", rootShown("d", 100_000), () => press(s.c, "Enter"));
        timeOk(failures, "B6 cold root", coldRoot.ms, B6_MS);
        // Row 2 is BIG and row 3 is the first empty file: folders come first (data-model §4.1).
        await focusOn(s.c, row(1, 3), "the row after the 4 MiB file");
        const coldContent = await measure(s, sampler, baseBytes, "B8 cold content", bigShown, () => press(s.c, "ArrowUp"));
        timeOk(failures, "B8 cold content", coldContent.ms, git.cold + B8_EXTRA_MS);
        // B10: 100,000 retained records and one 4 MiB content read. The service and the shell count by their private-bytes peak, recorded apart.
        const top = await peak(sampler, from, Date.now());
        const after = await held(s.c, sampler, "B10 after the root and the 4 MiB content");
        const renderer = after.window.kinds.wvRenderer - baseHeld.window.kinds.wvRenderer;
        console.log(`OBSERVATION ${TASK}: B10: the renderer held ${mib(renderer)} MiB more after a forced garbage collection, budget ${mib(B10_BYTES)} MiB; V8 heap used ${mib(after.heap.usedSize - baseHeld.heap.usedSize)} MiB more`);
        console.log(`OBSERVATION ${TASK}: B10 apart: service peak ${mib(top.service - baseHeld.window.kinds.service)} MiB, shell peak ${mib(top.shell - baseHeld.window.kinds.shell)} MiB over the held base; record only: the Arbareto peak minus the base ${mib(top.bytes - baseBytes)} MiB, the Arbareto held window minus the held base ${mib(after.window.bytes - baseHeld.window.bytes)} MiB`);
        memoryOk(failures, "B10 renderer held", renderer);
        const contents: number[] = [];
        for (let run = 0; run <= RUNS + 1; run++) {
          const reads = ipcOf(s).finished("read_tree_file").length;
          await press(s.c, "ArrowDown");
          await ipcOf(s).wait("read_tree_file", reads + 1, 60_000);
          await until<boolean>(s.c, "the empty file content", `!(${bigShown})`, (v) => v);
          if (run === RUNS + 1) {
            const p = await probing(s.c, "B8 content", () => press(s.c, "ArrowUp"), () => until<boolean>(s.c, "the content", bigShown, (v) => v));
            if (!p.pass) failures.push(`B9 ${p.label}`);
            break;
          }
          const m = await measure(s, sampler, baseBytes, `B8 content run ${run}`, bigShown, () => press(s.c, "ArrowUp"));
          memoryOk(failures, `B8 run ${run}`, m.grown);
          if (run > 0) contents.push(m.ms);
        }
        if (record("B8 warm content", contents, git.warm + B8_EXTRA_MS) > git.warm + B8_EXTRA_MS) failures.push("B8 warm content median");
        // Down selects P, Up selects B. Each new commit loads its tree and reveals BIG again (spec FR-025).
        const roots: number[] = [];
        for (let run = 0; run <= RUNS + 1; run++) {
          const [key, first] = run % 2 === 0 ? ["ArrowDown", BIG] : ["ArrowUp", "d"];
          await focusOn(s.c, historyList, "the History list");
          if (run === RUNS + 1) {
            const p = await probing(s.c, "B6 root", () => press(s.c, key), () => until<boolean>(s.c, "the root", rootShown(first, 100_000), (v) => v));
            if (!p.pass) failures.push(`B9 ${p.label}`);
            break;
          }
          const m = await measure(s, sampler, baseBytes, `B6 root run ${run}`, rootShown(first, 100_000), () => press(s.c, key));
          await until<boolean>(s.c, "the revealed 4 MiB content", bigShown, (v) => v);
          memoryOk(failures, `B6 run ${run}`, m.grown);
          if (run > 0) roots.push(m.ms);
        }
        if (record("B6 warm root", roots, B6_MS) > B6_MS) failures.push("B6 warm root median");
        // T069: the untimed memory runs, apart from the timed series, because a forced garbage collection changes timing.
        const runs: Held[] = [];
        for (let run = 1; run <= MEMORY_RUNS; run++) {
          const [key, first] = run % 2 === 1 ? ["ArrowDown", BIG] : ["ArrowUp", "d"];
          await focusOn(s.c, historyList, "the History list");
          await press(s.c, key);
          await until<boolean>(s.c, "the root", rootShown(first, 100_000), (v) => v);
          await until<boolean>(s.c, "the revealed 4 MiB content", bigShown, (v) => v);
          runs.push(await held(s.c, sampler, `B10 memory run ${run}`));
        }
        if (runs.length > 0) {
          plateau("B10", runs);
          await snapshot(s.c, "B10, the root of 100,000 entries and the 4 MiB content");
        }
        expect(failures).toEqual([]);
      } finally {
        await sampler.stop();
        await end(s);
      }
    },
    caseTimeout(30),
  );
});
