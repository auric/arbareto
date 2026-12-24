// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T044 (spec US7, FR-004, SC-011; contract Δ1 to Δ5): the T015 to T019 oracle cases in a repository of the distro of `ARBARETO_WSL_DISTRO`. `Local: WSL`, alone.
// The service runs on the `tests/git/bun-runner.ts` shell double, which runs the real wrapper of `src/contracts/wsl-process.json`. The header and date probes run as its `matchingProbe` script.
// Oracles: the distro Git `rev-parse`, `rev-list`, and `log` on the same fixtures as the native cases.
// Control: make `probeFields` in `history-search.ts` return "SEARCH_UNSUPPORTED" for a WSL workspace; the field cases must fail.

import { describe, expect } from "bun:test";
import { DATE_PROBE_RUNS, DATE_PROBE_TIP, HEADER_PROBE_RUNS, HEADER_PROBE_TIP } from "../../src/contracts/nav-probes";
import { historySearchArgs } from "../../src/git-service/commands";
import { printOrigin } from "../origin";
import { FIRST_PARENT_COMMITS, gotoRepo, importNav, lines, must, RESOLVE } from "../git/history-nav-facts";
import { DATED_COMMITS, FIELD_CASES, type Fields, FIND_ROWS, findCommits, type Found, MERGE_COMMITS, reference, SUBJECT_ARGS, subjectsOf } from "../git/history-nav-harness";
import { fold, type OracleRow, type ViewRow } from "../git/history-view-harness";
import type { GitHost } from "../git/remote-fixtures";
import type { Service } from "../git/service-harness";
import { until } from "../git/sync-harness";
import { sh } from "./fixtures";
import { AFTER_CLOSE_MS, hostOf, open, request, useWorkbenchWsl, W, withWsl } from "./workbench-wsl-harness";
import { listScopes, pgrep, type WslHost } from "./wsl-host";

for (const module of ["history-view", "history-search", "commands"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
printOrigin("../git/history-nav-harness.ts", import.meta.dir);
printOrigin("./history-nav-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

const START_MS = 60_000;

// `systemd-run` expands `$` without `--expand-environment=no`. Each text matches only the literal name or message of "marks".
const MARKS = '$HOME ${HOME} "quoted" 100% %h $$ end';
const MARK_CASES: readonly Fields[] = ["$HOME", "${HOME}", '"quoted" 100%', "%h $$ end"].flatMap((t) => [{ author: t }, { committer: t }, { text: t }]);

interface Viewed {
  repositoryId: string;
  viewId: string;
  opened: { startCount: number; missingRefs: string[]; firstParent: boolean };
  rows: ViewRow[];
}
async function viewOf(s: Service, w: WslHost, dir: string, payload: object): Promise<Viewed> {
  const { repositoryId, generation } = await open(s, w, dir);
  const opened = await request<Viewed["opened"] & { viewId: string }>(s, "openHistory", payload, { repositoryId, repositoryGeneration: generation });
  expect({ state: opened.state, code: opened.code }).toEqual({ state: "succeeded", code: undefined });
  const viewId = opened.result!.viewId;
  const loaded = await request<{ rows: number; complete: boolean }>(s, "loadHistory", { viewId, need: { end: true } }, { repositoryId });
  expect({ state: loaded.state, code: loaded.code, complete: loaded.result?.complete }).toEqual({ state: "succeeded", code: undefined, complete: true });
  return { repositoryId, viewId, opened: opened.result!, rows: await pages(s, repositoryId, { viewId, mode: "full" }, loaded.result!.rows) };
}
async function pages(s: Service, repositoryId: string, payload: object, count: number): Promise<ViewRow[]> {
  const out: ViewRow[] = [];
  while (out.length < count) {
    const page = await request<{ rows: ViewRow[] }>(s, "readHistoryRows", { ...payload, at: { row: out.length }, count: 512, text: "none" }, { repositoryId });
    expect(page.state).toBe("succeeded");
    out.push(...page.result!.rows);
  }
  return out;
}

// Git's own `rev-list <args>` over `starts`. `-i` folds Cyrillic letters only in a UTF-8 locale, as in the mode `search` of the wrapper.
const revList = (h: GitHost, dir: string, args: string[], starts: string[]) => lines(must(h, dir, [...args, "--stdin"], Buffer.from(starts.map((o) => `${o}\n`).join("")), { LC_ALL: "C.UTF-8" }));
const tips = (h: GitHost, dir: string) => lines(must(h, dir, ["for-each-ref", "--format=%(objectname)", "refs/heads"]));

W("T015: each Go to case equals the distro rev-parse steps", async (w) => {
  const h = hostOf(w);
  const g = gotoRepo(h);
  await withWsl(w, "t044-goto", async (s) => {
    const { repositoryId } = await open(s, w, g.dir);
    for (const [name, text, label] of g.cases) {
      const first = h.run(g.dir, [...RESOLVE, text]);
      const second = first.exitCode === 0 ? h.run(g.dir, [...RESOLVE, `${first.stdout.toString().trim()}^{commit}`]) : first;
      const want = second.exitCode === 0 ? { state: "succeeded", code: undefined, oid: second.stdout.toString().trim() } : { state: "failed", code: "REVISION_NOT_RESOLVED", oid: undefined };
      const got = await request<{ oid?: string }>(s, "resolveRevision", { text }, { repositoryId });
      expect({ name, state: got.state, code: got.code, oid: got.result?.oid }).toEqual({ name, ...want });
      expect({ name, label: got.result?.oid === undefined ? null : g.label(got.result.oid) }).toEqual({ name, label });
    }
  });
});

W("T016: each author, committer, and date search equals the distro rev-list; the header and date probes run as matchingProbe scripts and leave no folder", async (w) => {
  const h = hostOf(w);
  const r = importNav(h, "fields", [...DATED_COMMITS, { mark: 40, ref: "refs/heads/marks", label: "marks", time: 1_700_002_000, from: 1, author: `${MARKS} <m@example.org>`, committer: `${MARKS} <m@example.org>`, message: MARKS }], true);
  const starts = tips(h, r.dir);
  const label = (o: string) => r.label.get(o) ?? o;
  const oracle = ({ text, paths, ...fields }: Fields) => {
    const set = new Set(revList(h, r.dir, historySearchArgs(text ?? null, paths ?? null, fields).filter((a) => a !== "--stdin"), starts));
    return revList(h, r.dir, ["rev-list", "--date-order"], starts).filter((o) => set.has(o));
  };
  await withWsl(w, "t044-fields", async (s) => {
    const v = await viewOf(s, w, r.dir, { scope: "all" });
    for (const f of [...FIELD_CASES, ...MARK_CASES]) {
      const got = await request<{ searchId?: string; matches?: number }>(s, "searchHistory", { viewId: v.viewId, ...f }, { repositoryId: v.repositoryId });
      expect({ f, state: got.state, code: got.code, matches: got.result?.matches }).toEqual({ f, state: "succeeded", code: undefined, matches: oracle(f).length });
      const rows = await pages(s, v.repositoryId, { viewId: v.viewId, mode: "filter", searchId: got.operationId }, got.result!.matches!);
      expect({ f, rows: rows.map((x) => label(x.oid)) }).toEqual({ f, rows: oracle(f).map(label) });
      if (MARK_CASES.includes(f)) expect({ f, rows: rows.map((x) => label(x.oid)) }).toEqual({ f, rows: ["marks"] });
    }
    const probes = s.runner.calls.filter((c) => c.script === "matchingProbe");
    // Arguments: the folder, the tip, the item count of one run, then the items of each run.
    const runs = (tip: string) => probes.filter((c) => c.arguments[1] === tip).reduce((n, c) => n + (c.arguments.length - 3) / Number(c.arguments[2]), 0);
    expect({ header: runs(HEADER_PROBE_TIP), date: runs(DATE_PROBE_TIP) }).toEqual({ header: HEADER_PROBE_RUNS.length, date: DATE_PROBE_RUNS.length });
    const left = sh(w, 'for p; do [ ! -e "$p" ] || printf "%s\\n" "$p"; done', probes.map((c) => c.arguments[0]!));
    expect(Buffer.from(left.bytes).toString()).toBe("");
  });
});

W("T017: the first-parent view equals the distro rev-list --first-parent, and each edge is the first parent", async (w) => {
  const h = hostOf(w);
  const r = importNav(h, "first-parent", MERGE_COMMITS, true);
  await withWsl(w, "t044-first-parent", async (s) => {
    for (const [payload, starts] of [
      [{ scope: "all" }, tips(h, r.dir)],
      [{ scope: "current" }, [r.oid.get("C")!]],
      [{ scope: "selected", refs: ["refs/heads/feat"] }, [r.oid.get("F2")!]],
    ] as const) {
      const full: OracleRow[] = revList(h, r.dir, ["rev-list", "--parents", "--date-order", "--first-parent"], [...starts]).map((l) => {
        const [oid, ...parents] = l.split(" ");
        return { oid: oid!, parents };
      });
      const v = await viewOf(s, w, r.dir, { ...payload, firstParent: true });
      expect({ payload, firstParent: v.opened.firstParent, rows: v.rows.map((x) => [x.oid, x.parents]) }).toEqual({ payload, firstParent: true, rows: full.map((x) => [x.oid, x.parents]) });
      expect(v.rows.map((x) => x.cell)).toEqual(fold(full.map((x) => ({ oid: x.oid, parents: x.parents.slice(0, 1) }))));
    }
  });
});

W("T018: the selected scope equals the distro rev-list, keeps the labels of every ref, and names a deleted ref", async (w) => {
  const h = hostOf(w);
  const r = importNav(h, "selected", FIRST_PARENT_COMMITS, true);
  must(h, r.dir, ["tag", "v1", r.oid.get("B")!]);
  must(h, r.dir, ["tag", "treetag", "main^{tree}"]);
  must(h, r.dir, ["update-ref", "refs/remotes/origin/feat", r.oid.get("F1")!]);
  await withWsl(w, "t044-selected", async (s) => {
    for (const [refs, missing, labels] of [
      [["refs/heads/feat"], [], ["feat", "origin/feat"]],
      [["refs/tags/v1", "refs/remotes/origin/feat"], [], ["origin/feat", "v1"]],
      [["refs/heads/gone", "refs/tags/treetag"], ["refs/heads/gone"], []],
    ] as [string[], string[], string[]][]) {
      const v = await viewOf(s, w, r.dir, { scope: "selected", refs });
      const starts = refs.filter((ref) => !missing.includes(ref) && ref !== "refs/tags/treetag").map((ref) => must(h, r.dir, ["rev-parse", `${ref}^{commit}`]).trim());
      const want = starts.length === 0 ? [] : revList(h, r.dir, ["rev-list", "--date-order"], starts);
      expect({ refs, missing: v.opened.missingRefs, starts: v.opened.startCount, rows: v.rows.map((x) => x.oid) }).toEqual({ refs, missing, starts: new Set(starts).size, rows: want });
      expect(v.rows.flatMap((x) => x.labels.map((l: { name: string }) => l.name)).sort()).toEqual(labels);
    }
  });
});

W("T019: findHistoryRow equals the reference function over the distro log subjects", async (w) => {
  const h = hostOf(w);
  const r = importNav(h, "find", findCommits(), true);
  const list = subjectsOf(h.run(r.dir, SUBJECT_ARGS, { timeoutMs: 300_000 }).stdout).map((x) => (x.startsWith("huge ") ? null : x));
  expect(list.length).toBe(FIND_ROWS);
  await withWsl(w, "t044-find", async (s) => {
    const v = await viewOf(s, w, r.dir, { scope: "current" });
    for (const [from, prefix, direction] of [
      [0, "BETA 9", "down"],
      [5000, "gamma", "up"],
      [FIND_ROWS - 5, "wrapme", "down"],
      [10, "wrapme", "up"],
      [0, "nothing starts so", "down"],
      [0, "��ab", "down"],
      [0, "ẞ", "down"],
      [0, "huge", "down"],
    ] as const) {
      const got = await request<Found>(s, "findHistoryRow", { viewId: v.viewId, mode: "full", prefix, from, direction }, { repositoryId: v.repositoryId });
      expect({ prefix, from, direction, state: got.state, result: got.result }).toEqual({ prefix, from, direction, state: "succeeded", result: reference(list, from, prefix, direction) });
    }
  });
});

// packfile.c `prepare_packed_git` reads `objects/info/alternates` before the first object lookup. A FIFO without a writer blocks its open, so the Git process of the operation waits.
describe("Cancel ends the distro process", () => {
  for (const [operation, payload, mark] of [
    ["searchHistory", { author: "t044-cancel-mark" }, "--author=t044-cancel-mark"],
    ["resolveRevision", { text: "HEAD~1" }, "--end-of-options HEAD~1"],
    ["findHistoryRow", { mode: "full", prefix: "nothing starts so", from: 0, direction: "down" }, "cat-file --batch-command"],
  ] as [string, object, string][]) {
    W(`${operation}: no process of the operation and no scope remains`, async (w) => {
      const h = hostOf(w);
      const r = importNav(h, "cancel", DATED_COMMITS, true);
      const fifo = `${r.dir}/.git/objects/info/alternates`;
      await withWsl(w, `t044-cancel-${operation}`, async (s) => {
        const v = await viewOf(s, w, r.dir, { scope: "all" });
        // The probes of the installation and of the view pass here, so the blocked process is the operation itself.
        const warm = await request(s, "searchHistory", { viewId: v.viewId, author: "a" }, { repositoryId: v.repositoryId });
        expect(warm.state).toBe("succeeded");
        sh(w, 'mkfifo -- "$1"', [fifo]);
        try {
          const id = s.send(operation, { ...(operation === "resolveRevision" ? {} : { viewId: v.viewId }), ...payload }, { repositoryId: v.repositoryId });
          const operationId = await s.operationId(id);
          await until(() => pgrep(w, mark).length > 0, `the ${operation} process`, START_MS);
          expect(listScopes(w).length).toBeGreaterThan(0);
          await s.cancel(operationId);
          expect((await s.response(id, START_MS)).state).toBe("canceled");
          await Bun.sleep(AFTER_CLOSE_MS);
          expect({ git: pgrep(w, mark), operation: pgrep(w, operationId), scopes: listScopes(w) }).toEqual({ git: [], operation: [], scopes: [] });
        } finally {
          sh(w, 'rm -f -- "$1"', [fifo]);
        }
      });
    });
  }
});
