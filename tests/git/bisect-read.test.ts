// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// T031: `readBisect` (feature 024 contract Δ2, data-model §2 and §3, research.md R3, R4, R6).
// Each session comes from Git's own `git bisect` in a terminal. The marks and counts come from `for-each-ref` and `rev-list` on the same repository.
// Control: give `result` at `rangeCount === 2`; the "one step before the result" case must fail.

import { expect } from "bun:test";
import { rmSync } from "node:fs";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { describeGit } from "./git-binary";
import { fc, gitOut, gitRun, importStream, type GitHost } from "./remote-fixtures";
import { caseTest } from "./service-harness";
import { hostFor, register, TIMEOUT_MS, withSync } from "./sync-harness";
import { headOid, linear, merges, outcome, readBisect, SHELL, state, type Fixture } from "./bisect-harness";

for (const module of ["bisect", "status", "commands"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T031";
const ANY = [0, 1, 2, 3, 4];

// The marks of `for-each-ref refs/bisect/` (research.md R6), ascending.
function marksOf(h: GitHost, repo: string) {
  const refs = gitOut(h, repo, ["for-each-ref", "--format=%(refname) %(objectname)", "refs/bisect/"]).split("\n").filter((l) => l !== "").map((l) => l.split(" ") as [string, string]);
  return {
    bad: refs.find(([n]) => n === "refs/bisect/bad")?.[1] ?? null,
    good: refs.filter(([n]) => n.startsWith("refs/bisect/good-")).map(([, o]) => o).toSorted(),
    skip: refs.filter(([n]) => n.startsWith("refs/bisect/skip-")).map(([, o]) => o).toSorted(),
  };
}

// Decision 2026-12-11: the subject oracle is `show -s --format=%s`, a command other than the service read.
const subjectOf = (h: GitHost, repo: string, oid: string) => gitOut(h, repo, ["show", "-s", "--format=%s", oid]).replace(/\n$/, "");

const rangeCount = (h: GitHost, repo: string, bad: string, good: string[]) => Number(gitOut(h, repo, ["rev-list", "--count", bad, "--not", ...good]).trim());

async function stateOf(name: string, repo: string) {
  let s: Awaited<ReturnType<typeof state>> | undefined;
  await withSync(name, async (service) => {
    s = await state(service, await register(service, repo));
  });
  return s!;
}

// Git marks each tested commit by the fixture rule until `stop` marks remain to the result.
function terminalBisect(h: GitHost, f: Fixture, stop = 0): void {
  gitRun(h, f.repo, ["bisect", "start", f.tip, f.root], { allowExit: ANY });
  for (let i = 0; i < 64; i++) {
    const m = marksOf(h, f.repo);
    if (rangeCount(h, f.repo, m.bad!, m.good) <= 1 + stop) return;
    const head = headOid(h, f.repo);
    gitRun(h, f.repo, ["bisect", f.isBad(h, head) ? "bad" : "good", head], { allowExit: ANY });
  }
}

describeGit("readBisect (T031)", () => {
  caseTest(TASK, "SC-001: the result on L64 and on MG is refs/bisect/bad at range count 1; HEAD stays at the last tested commit", SHELL, async () => {
    const h = hostFor("t031-result");
    for (const [name, f] of [["l64", linear(h, "l64")], ["mg", merges(h, "mg")]] as const) {
      terminalBisect(h, f);
      const s = await stateOf(`t031-result-${name}`, f.repo);
      const m = marksOf(h, f.repo);
      expect(s).toEqual({ state: "result", ...m, head: headOid(h, f.repo), rangeCount: 1, ancestorsOk: true, mergeBase: null, firstBad: f.firstBad, subject: subjectOf(h, f.repo, f.firstBad), possible: null, headMarked: s.headMarked });
      expect(m.bad).toBe(f.firstBad);
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "data-model §3: one step before the result is testing, with the range count of rev-list --count", SHELL, async () => {
    const h = hostFor("t031-before");
    const f = linear(h, "l64");
    terminalBisect(h, f, 1);
    const m = marksOf(h, f.repo);
    const s = await stateOf("t031-before", f.repo);
    expect({ state: s.state, rangeCount: s.rangeCount, firstBad: s.firstBad }).toEqual({ state: "testing", rangeCount: rangeCount(h, f.repo, m.bad!, m.good), firstBad: null });
    expect(s.rangeCount).toBe(2);
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-024: only skipped commits left gives only-skipped with the range commits; testing before the last skip", SHELL, async () => {
    const h = hostFor("t031-skipped");
    const f = linear(h, "l8", 8, 5);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root], { allowExit: ANY });
    for (let i = 0; i < 5; i++) gitRun(h, f.repo, ["bisect", "skip"], { allowExit: ANY });
    expect((await stateOf("t031-skipped-5", f.repo)).state).toBe("testing");
    gitRun(h, f.repo, ["bisect", "skip"], { allowExit: ANY });
    const s = await stateOf("t031-skipped-6", f.repo);
    const range = gitOut(h, f.repo, ["rev-list", f.tip, "--not", f.root]).trim().split("\n").toSorted();
    expect({ state: s.state, possible: s.possible, rangeCount: s.rangeCount, skip: s.skip.length }).toEqual({ state: "only-skipped", possible: range, rangeCount: 7, skip: 6 });
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-024 and research.md R3 P2: on MG without BISECT_ANCESTORS_OK the state is testing with the merge base; after good it is testing without it", SHELL, async () => {
    const h = hostFor("t031-mergebase");
    const f = merges(h, "mg");
    gitRun(h, f.repo, ["bisect", "start", f.c.b2!, f.c.a2!], { allowExit: ANY });
    const first = await stateOf("t031-mergebase-1", f.repo);
    expect({ state: first.state, ancestorsOk: first.ancestorsOk, mergeBase: first.mergeBase, head: first.head, headMarked: first.headMarked }).toEqual({ state: "testing", ancestorsOk: false, mergeBase: f.c.G0!, head: headOid(h, f.repo), headMarked: false });
    expect(first.head).toBe(f.c.G0!);
    gitRun(h, f.repo, ["bisect", "good"], { allowExit: ANY });
    const second = await stateOf("t031-mergebase-2", f.repo);
    expect({ state: second.state, ancestorsOk: second.ancestorsOk, mergeBase: second.mergeBase }).toEqual({ state: "testing", ancestorsOk: true, mergeBase: null });
  }, TIMEOUT_MS);

  caseTest(TASK, "research.md R3: three merge bases of one good and the bad commit give testing with the merge base that Git checks out", SHELL, async () => {
    const h = hostFor("t031-crisscross");
    const repo = `${h.root}/cc`;
    gitRun(h, h.root, ["init", "-q", "-b", "main", "--", repo]);
    // x1, y1, and z1 on G0. A and B are octopus merges of all three, so merge-base --all A B prints three commits.
    const marks = importStream(h, repo, [
      fc({ mark: 1, message: "G0\n", files: { "g.txt": "0\n" } }),
      fc({ mark: 2, ref: "refs/heads/x", message: "x1\n", from: 1, files: { "x.txt": "1\n" } }),
      fc({ mark: 3, ref: "refs/heads/y", message: "y1\n", from: 1, files: { "y.txt": "1\n" } }),
      fc({ mark: 4, ref: "refs/heads/z", message: "z1\n", from: 1, files: { "z.txt": "1\n" } }),
      fc({ mark: 5, message: "A\n", from: 2, merge: [3, 4], files: { "y.txt": "1\n", "z.txt": "1\n" } }),
      fc({ mark: 6, ref: "refs/heads/b", message: "B\n", from: 3, merge: [4, 2], files: { "x.txt": "1\n", "z.txt": "1\n" } }),
    ]);
    gitRun(h, repo, ["reset", "-q", "--hard", "main"]);
    const bases = gitOut(h, repo, ["merge-base", "--all", marks.get(5)!, marks.get(6)!]).trim().split("\n");
    expect(bases.length).toBe(3);
    gitRun(h, repo, ["bisect", "start", marks.get(5)!, marks.get(6)!], { allowExit: ANY });
    const s = await stateOf("t031-crisscross", repo);
    expect({ state: s.state, ancestorsOk: s.ancestorsOk, mergeBase: s.mergeBase }).toEqual({ state: "testing", ancestorsOk: false, mergeBase: headOid(h, repo) });
    expect(bases).toContain(s.mergeBase!);
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-026: a bad commit that is a merge base of the good commits, and an empty range, give inconsistent", SHELL, async () => {
    const h = hostFor("t031-inconsistent");
    const f = merges(h, "mg");
    gitRun(h, f.repo, ["bisect", "start", f.c.a2!, f.c.b1!], { allowExit: ANY });
    gitRun(h, f.repo, ["bisect", "bad", f.c.G0!], { allowExit: ANY });
    expect((await stateOf("t031-inconsistent-1", f.repo)).state).toBe("inconsistent");
    const g = linear(h, "l8", 8, 5);
    gitRun(h, g.repo, ["bisect", "start"]);
    gitRun(h, g.repo, ["bisect", "good", g.tip], { allowExit: ANY });
    gitRun(h, g.repo, ["bisect", "bad", g.root], { allowExit: ANY });
    const s = await stateOf("t031-inconsistent-2", g.repo);
    expect({ state: s.state, rangeCount: s.rangeCount }).toEqual({ state: "inconsistent", rangeCount: 0 });
  }, TIMEOUT_MS);

  caseTest(TASK, "research.md R4: a bare git bisect start gives waiting-both; one mark gives waiting-good or waiting-bad", SHELL, async () => {
    const h = hostFor("t031-waiting");
    const f = linear(h, "l8", 8, 5);
    gitRun(h, f.repo, ["bisect", "start"]);
    expect((await stateOf("t031-waiting-both", f.repo)).state).toBe("waiting-both");
    gitRun(h, f.repo, ["bisect", "bad", f.tip]);
    expect((await stateOf("t031-waiting-good", f.repo)).state).toBe("waiting-good");
    gitRun(h, f.repo, ["bisect", "reset"]);
    gitRun(h, f.repo, ["bisect", "start"]);
    gitRun(h, f.repo, ["bisect", "good", f.root]);
    expect((await stateOf("t031-waiting-bad", f.repo)).state).toBe("waiting-bad");
  }, TIMEOUT_MS);

  caseTest(TASK, "FR-025: each session shape of research.md R4 gives unsupported with its reason", SHELL, async () => {
    const h = hostFor("t031-shapes");
    const shapes: [string, (repo: string, f: Fixture) => void][] = [
      ["custom-terms", (repo, f) => gitRun(h, repo, ["bisect", "start", "--term-old=old", "--term-new=new", f.tip, f.root])],
      ["path-filter", (repo, f) => gitRun(h, repo, ["bisect", "start", f.tip, f.root, "--", "f.txt"])],
      ["first-parent", (repo, f) => gitRun(h, repo, ["bisect", "start", "--first-parent", f.tip, f.root])],
      ["no-checkout", (repo, f) => gitRun(h, repo, ["bisect", "start", "--no-checkout", f.tip, f.root])],
      // Git 2.56 writes this file for `--reset-when-found` (research.md R4). Git 2.55 has no such option, so the case writes the probed bytes.
      [
        "reset-when-found",
        (repo, f) => {
          gitRun(h, repo, ["bisect", "start", f.tip, f.root]);
          h.write(gitOut(h, repo, ["rev-parse", "--path-format=absolute", "--git-path", "BISECT_RESET_WHEN_FOUND"]).trim(), "original\n");
        },
      ],
    ];
    for (const [reason, start] of shapes) {
      const f = linear(h, `shape-${reason}`, 8, 5);
      start(f.repo, f);
      const s = await stateOf(`t031-shape-${reason}`, f.repo);
      expect<unknown>({ state: s.state, reason: s.reason }).toEqual({ state: "unsupported", reason });
    }
  }, TIMEOUT_MS);

  caseTest(TASK, "data-model §3 rule 1: bisect refs without BISECT_TERMS, and a fourth ref name, give unknown", SHELL, async () => {
    const h = hostFor("t031-unknown");
    const f = linear(h, "l8", 8, 5);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    const terms = gitOut(h, f.repo, ["rev-parse", "--path-format=absolute", "--git-path", "BISECT_TERMS"]).trim();
    gitRun(h, f.repo, ["update-ref", "refs/bisect/other", f.root]);
    expect((await stateOf("t031-unknown-name", f.repo)).state).toBe("unknown");
    gitRun(h, f.repo, ["update-ref", "-d", "refs/bisect/other"]);
    rmSync(terms);
    expect((await stateOf("t031-unknown-terms", f.repo)).state).toBe("unknown");
  }, TIMEOUT_MS);

  caseTest(TASK, "research.md R6: the reftable format gives the same state as the files format", SHELL, async () => {
    const h = hostFor("t031-reftable");
    const files = linear(h, "files", 16, 9);
    const table = linear(h, "table", 16, 9, ["--ref-format=reftable"]);
    for (const f of [files, table]) terminalBisect(h, f, 2);
    const [a, b] = [await stateOf("t031-files", files.repo), await stateOf("t031-table", table.repo)];
    expect({ ...b, head: null }).toEqual({ ...a, head: null });
    expect(a.state).toBe("testing");
  }, TIMEOUT_MS);

  caseTest(TASK, "contract Δ2: more than REF_LISTING_RECORDS bisect refs give OUTPUT_LIMIT", SHELL, async () => {
    const h = hostFor("t031-limit");
    const f = linear(h, "l8", 8, 5);
    gitRun(h, f.repo, ["bisect", "start", f.tip, f.root]);
    const { REF_LISTING_RECORDS } = await import("../../src/contracts/limits");
    const lines = Array.from({ length: REF_LISTING_RECORDS + 1 }, (_, i) => `create refs/bisect/skip-${i.toString(16).padStart(40, "0")} ${f.root}\n`).join("");
    gitRun(h, f.repo, ["update-ref", "--stdin"], { input: Buffer.from(lines) });
    gitRun(h, f.repo, ["pack-refs", "--all"]);
    await withSync("t031-limit", async (service) => {
      const response = await readBisect(service, await register(service, f.repo));
      expect({ ...outcome(response), result: response.result }).toEqual({ state: "limited", code: "OUTPUT_LIMIT", result: { reason: "REF_LISTING_RECORDS" } as never });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "data-model §3: no bisect gives none", SHELL, async () => {
    const h = hostFor("t031-none");
    const f = linear(h, "l8", 8, 5);
    const s = await stateOf("t031-none", f.repo);
    expect({ state: s.state, head: s.head }).toEqual({ state: "none", head: f.tip });
  }, TIMEOUT_MS);

  // Tasks.md T031: the states of data-model §3 other than `result` and `testing`, on L64 and on MG. The oracle is `for-each-ref`, `rev-list`, and HEAD of the same repository.
  caseTest(TASK, "data-model §3: none, waiting, only-skipped, inconsistent, unsupported, and unknown on L64 and on MG", SHELL, async () => {
    const h = hostFor("t031-states");
    for (const [name, f, file] of [["l64", linear(h, "l64"), "f.txt"], ["mg", merges(h, "mg"), "g.txt"]] as const) {
      let step = 0;
      const check = async (expected: object) => {
        const s = await stateOf(`t031-states-${name}-${++step}`, f.repo);
        const facts = Object.fromEntries(Object.keys(expected).map((k) => [k, s[k as keyof typeof s]]));
        expect<unknown>({ name, step, ...facts, head: s.head }).toEqual({ name, step, ...expected, head: headOid(h, f.repo) });
      };
      const bisect = (...args: string[]) => gitRun(h, f.repo, ["bisect", ...args], { allowExit: ANY });
      const path = (file: string) => gitOut(h, f.repo, ["rev-parse", "--path-format=absolute", "--git-path", file]).trim();
      const marks = () => marksOf(h, f.repo);

      await check({ state: "none", bad: null, good: [], skip: [] });
      bisect("start");
      await check({ state: "waiting-both", ...marks() });
      bisect("bad", f.tip);
      await check({ state: "waiting-good", ...marks(), bad: f.tip });
      bisect("reset");
      bisect("start");
      bisect("good", f.root);
      await check({ state: "waiting-bad", ...marks(), good: [f.root] });

      // Every commit between the two marks is a skip, so only the range stays.
      bisect("bad", f.tip);
      bisect("skip", `${f.root}..${f.tip}~1`);
      const range = gitOut(h, f.repo, ["rev-list", f.tip, "--not", f.root]).trim().split("\n").toSorted();
      expect(marks().skip.length).toBe(range.length - 1);
      await check({ state: "only-skipped", ...marks(), possible: range, rangeCount: range.length });
      bisect("reset");

      bisect("start");
      bisect("good", f.tip);
      bisect("bad", f.root);
      await check({ state: "inconsistent", ...marks(), rangeCount: 0 });
      bisect("reset");

      const shapes: [string, string[]][] = [
        ["custom-terms", ["--term-old=old", "--term-new=new", f.tip, f.root]],
        ["path-filter", [f.tip, f.root, "--", file]],
        ["first-parent", ["--first-parent", f.tip, f.root]],
        ["no-checkout", ["--no-checkout", f.tip, f.root]],
      ];
      for (const [reason, args] of shapes) {
        bisect("start", ...args);
        await check({ state: "unsupported", reason });
        bisect("reset");
      }
      bisect("start", f.tip, f.root);
      h.write(path("BISECT_RESET_WHEN_FOUND"), "original\n");
      await check({ state: "unsupported", reason: "reset-when-found" });
      rmSync(path("BISECT_RESET_WHEN_FOUND"));

      gitRun(h, f.repo, ["update-ref", "refs/bisect/other", f.root]);
      await check({ state: "unknown" });
      gitRun(h, f.repo, ["update-ref", "-d", "refs/bisect/other"]);
      rmSync(path("BISECT_TERMS"));
      await check({ state: "unknown" });
    }
  }, TIMEOUT_MS * 2);
});
