// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 016 T014: the view options of the Commit view and History diff reads (spec FR-010 to FR-014, SC-001, SC-002).
// Oracle: Git's own patch read with the documented short options (`-b`, `-w`, `-U<n>`) on the same fixture.

import { describe, expect } from "bun:test";
import { ReadCommitFileResult, ReadComparisonResult } from "../../src/contracts/envelope";
import type { DiffView } from "../../src/contracts/diff-view";
import { printOrigin } from "../origin";
import { useFixtureRoot } from "./fixture-root";
import { approve, withService } from "./hunk-harness";
import { commit, g, idOf, init, lines, listingOf, put, readOk, stage, text, TIMEOUT_MS, viewOf } from "./history-revert-harness";
import { caseTest, type Service } from "./service-harness";

for (const module of ["diff-view", "comparison", "commit-changes", "diff-parser"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T014";
// FR-006: this text is in every fixture file, so a log line with file content shows it.
const MARK = "f016-fixture-text";
const PATCH = ["-p", "--no-textconv", "--no-ext-diff", "--no-relative", "--src-prefix=a/", "--dst-prefix=b/", "--ignore-submodules=dirty"];
const WS: Record<DiffView["whitespace"], string[]> = { all: [], eol: ["--ignore-space-at-eol"], change: ["-b"], "ignore-all": ["-w"] };
const MODES = Object.keys(WS) as DiffView["whitespace"][];
const view = (whitespace: DiffView["whitespace"], context = 3, words = false): DiffView => ({ whitespace, context, words });
const oracleArgs = (v: DiffView) => [...WS[v.whitespace], `-U${v.context}`];
const GITLINKS = ["1".repeat(40), "2".repeat(40)] as const;
// The gitlink has no folder, so git add -A would drop it. This commit takes the index as it is.
const link = (repo: string) => (g(repo, ["commit", "-q", "--no-verify", "-m", "link"]), text(repo, ["rev-parse", "HEAD"]).trim());
const decode = (b64: string | null | undefined) => Buffer.from(b64 ?? "", "base64");

type Category = "staged" | "unstaged" | "untracked";
type Cmp = { state: string; code?: string; result?: Record<string, unknown> };

async function compare(service: Service, repositoryId: string, path: string, category: Category, v?: DiffView): Promise<Cmp> {
  const read = await readOk(service, repositoryId);
  const entry = read.entries.find((e) => e.path === path && e.category === category);
  expect({ path, category, listed: entry !== undefined }).toEqual({ path, category, listed: true });
  const response = await service.request<Record<string, unknown>>("readComparison", { snapshotId: read.snapshotId, entryId: entry!.entryId, ...(v === undefined ? {} : { view: v }) }, { repositoryId, repositoryGeneration: read.generation, selectionId: crypto.randomUUID() });
  if (response.result !== undefined) expect(ReadComparisonResult.safeParse(response.result).success).toBe(true);
  return response;
}

function oracle(repo: string, category: Category, path: string, v: DiffView): Buffer {
  const base = ["--no-optional-locks", "--literal-pathspecs"];
  if (category === "untracked") return g(repo, [...base, "diff", "--no-index", "--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/", ...oracleArgs(v), "--", "/dev/null", path], undefined, [1]);
  if (category === "staged") return g(repo, [...base, "diff-index", "--cached", ...PATCH, ...oracleArgs(v), "HEAD", "--", path]);
  return g(repo, [...base, "diff-files", ...PATCH, ...oracleArgs(v), "--", path]);
}

// a.txt: a content change and a whitespace change. s.txt: a staged change. u.txt: untracked. ws.txt: a whitespace-only change.
function commitViewFixture(name: string): string {
  const repo = init(`t014-${name}`);
  // Line 15 loses its whitespace, so only `-w` ignores the change (git-diff(1)).
  const base = lines(30, { 1: MARK, 10: "alpha beta", 15: "jo in", 20: "gamma  delta", 25: "tail" });
  commit(repo, { "a.txt": base, "s.txt": base, "ws.txt": `${MARK}\na b \nline3\n`, "bin.dat": new Uint8Array([0, 1, 2, 3]) });
  put(repo, { "s.txt": lines(30, { 1: MARK, 10: "alpha  beta ", 15: "join", 25: "TAIL" }) });
  stage(repo, "s.txt");
  put(repo, {
    "a.txt": lines(30, { 1: MARK, 5: "changed five", 10: "alpha beta  ", 15: "join", 20: "gamma delta", 25: "tail" }),
    "u.txt": `${MARK}\nx  y\n z\n`,
    "ws.txt": `${MARK}\na  b\nline3\n`,
    "bin.dat": new Uint8Array([0, 1, 2, 4]),
  });
  return repo;
}

describe("Commit view reads with a view (SC-001, SC-002)", () => {
  caseTest(
    TASK,
    "each whitespace mode equals Git's patch for unstaged, staged, and untracked rows; the result names the view",
    [],
    () =>
      withService({ name: "t014-modes" }, async (service) => {
        const repo = commitViewFixture("modes");
        const { repositoryId } = await service.register(repo);
        await approve(service, repositoryId);
        for (const [path, category] of [["a.txt", "unstaged"], ["s.txt", "staged"], ["u.txt", "untracked"]] as const)
          for (const mode of MODES) {
            const v = view(mode);
            const r = await compare(service, repositoryId, path, category, v);
            const where = { path, mode };
            expect({ ...where, state: r.state, view: r.result?.view }).toEqual({ ...where, state: "succeeded", view: v });
            expect({ ...where, patch: decode(r.result?.patch as string).toString("latin1") }).toEqual({ ...where, patch: oracle(repo, category, path, v).toString("latin1") });
          }
        expect(JSON.stringify(service.log()).includes(MARK)).toBe(false);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "context counts 0, 1, 3, 10, and 20,000 equal Git's --unified=<n>; the default view equals the read without a view",
    [],
    () =>
      withService({ name: "t014-context" }, async (service) => {
        const repo = commitViewFixture("context");
        const { repositoryId } = await service.register(repo);
        await approve(service, repositoryId);
        for (const context of [0, 1, 3, 10, 20000]) {
          const v = view("all", context);
          const r = await compare(service, repositoryId, "a.txt", "unstaged", v);
          expect({ context, patch: decode(r.result?.patch as string).toString("latin1") }).toEqual({ context, patch: oracle(repo, "unstaged", "a.txt", v).toString("latin1") });
        }
        for (const [path, category] of [["a.txt", "unstaged"], ["s.txt", "staged"], ["u.txt", "untracked"]] as const) {
          const without = await compare(service, repositoryId, path, category);
          const withDefault = await compare(service, repositoryId, path, category, view("all"));
          const digests = (r: Cmp) => (r.result?.hunks as { digest: string }[]).map((h) => h.digest);
          expect({ path, patch: withDefault.result?.patch, hunks: digests(withDefault) }).toEqual({ path, patch: without.result?.patch, hunks: digests(without) });
          expect(without.result?.view).toEqual(view("all"));
        }
        expect(JSON.stringify(service.log()).includes(MARK)).toBe(false);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "a whitespace-only change gives the state whitespace-only under -b and -w, and hunks under the other modes; a binary file keeps its support reason",
    [],
    () =>
      withService({ name: "t014-ws-only" }, async (service) => {
        const repo = commitViewFixture("ws-only");
        const { repositoryId } = await service.register(repo);
        await approve(service, repositoryId);
        for (const mode of MODES) {
          const r = await compare(service, repositoryId, "ws.txt", "unstaged", view(mode));
          const empty = mode === "change" || mode === "ignore-all";
          expect({ mode, whitespaceOnly: r.result?.whitespaceOnly, hunks: (r.result?.hunks as unknown[]).length }).toEqual({ mode, whitespaceOnly: empty ? true : undefined, hunks: empty ? 0 : 1 });
          const bin = await compare(service, repositoryId, "bin.dat", "unstaged", view(mode, 0, true));
          expect({ mode, support: bin.result?.support, hunks: (bin.result?.hunks as unknown[]).length, words: bin.result?.words }).toEqual({ mode, support: "binary", hunks: 0, words: undefined });
        }
        // FR-006: no fixture text in the service log.
        expect(JSON.stringify(service.log()).includes(MARK)).toBe(false);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "entire file: 400 and 19,990 lines give one hunk of the whole file; 20,000 lines with one modified line, 20,001, and 30,000 lines give the 001 limit",
    [],
    () =>
      withService({ name: "t014-entire" }, async (service) => {
        const repo = init("t014-entire");
        const sizes = [400, 19990, 20000, 20001, 30000];
        commit(repo, Object.fromEntries(sizes.map((n) => [`n${n}.txt`, lines(n, { 1: MARK })])));
        put(repo, Object.fromEntries(sizes.map((n) => [`n${n}.txt`, lines(n, { 1: MARK, [Math.floor(n / 2)]: "changed" })])));
        const { repositoryId } = await service.register(repo);
        await approve(service, repositoryId);
        for (const n of sizes) {
          const r = await compare(service, repositoryId, `n${n}.txt`, "unstaged", view("all", 20000));
          const hunks = (r.result?.hunks ?? []) as { oldStart: number; oldCount: number }[];
          if (n < 20000) expect({ n, state: r.state, hunks: hunks.map((h) => [h.oldStart, h.oldCount]) }).toEqual({ n, state: "succeeded", hunks: [[1, n]] });
          else expect({ n, state: r.state, code: r.code, completeness: r.result?.completeness }).toEqual({ n, state: "limited", code: "OUTPUT_LIMIT", completeness: { state: "limited", code: "OUTPUT_LIMIT", reason: "CANONICAL_DIFF_LINES" } });
        }
        expect(JSON.stringify(service.log()).includes(MARK)).toBe(false);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "a staged submodule change keeps the 005 support reason with every view",
    [],
    () =>
      withService({ name: "t014-gitlink" }, async (service) => {
        const repo = init("t014-gitlink");
        commit(repo, { "a.txt": `${MARK}\n` });
        g(repo, ["update-index", "--add", "--cacheinfo", `160000,${GITLINKS[0]},lib`]);
        link(repo);
        g(repo, ["update-index", "--cacheinfo", `160000,${GITLINKS[1]},lib`]);
        const { repositoryId } = await service.register(repo);
        await approve(service, repositoryId);
        for (const mode of MODES) {
          const r = await compare(service, repositoryId, "lib", "staged", view(mode, 0, true));
          expect({ mode, state: r.state, support: r.result?.support, hunks: r.result?.hunks, words: r.result?.words }).toEqual({ mode, state: "succeeded", support: "submodule", hunks: [], words: undefined });
        }
        expect(JSON.stringify(service.log()).includes(MARK)).toBe(false);
      }),
    TIMEOUT_MS,
  );
});

describe("History file reads with a view", () => {
  caseTest(
    TASK,
    "readCommitFile equals diff-tree with each mode; whitespace-only modification, rename, and mode change give the state with their facts",
    [],
    () =>
      withService({ name: "t014-history" }, async (service) => {
        const repo = init("t014-history");
        const body = lines(30, { 1: MARK, 12: "one two" });
        const p = commit(repo, { "c.txt": body, "w.txt": `${MARK}\na b \n`, "r.txt": body, "m.sh": `${MARK}\nx\n` });
        g(repo, ["mv", "r.txt", "r2.txt"]);
        put(repo, { "c.txt": lines(30, { 1: MARK, 12: "one  TWO", 20: "x" }), "w.txt": `${MARK}\na  b\n`, "r2.txt": lines(30, { 1: MARK, 12: "one  two " }), "m.sh": `${MARK}\nx \n` });
        g(repo, ["update-index", "--chmod=+x", "m.sh"]);
        const c = commit(repo, {});
        const v = await viewOf(service, repo);
        const l = await listingOf(service, v, c);
        const read = async (path: string, dv: DiffView) => {
          const response = await service.request<Record<string, unknown>>("readCommitFile", { changesId: l.changesId, fileId: idOf(l, path), view: dv }, { repositoryId: v.repositoryId, repositoryGeneration: v.generation });
          expect({ path, state: response.state, fits: ReadCommitFileResult.safeParse(response.result).success }).toEqual({ path, state: "succeeded", fits: true });
          return response.result!;
        };
        for (const mode of MODES) {
          const dv = view(mode);
          const got = await read("c.txt", dv);
          const want = g(repo, ["--no-optional-locks", "--literal-pathspecs", "diff-tree", ...PATCH, ...oracleArgs(dv), "-M", "-l1000", p, c, "--", "c.txt"]);
          expect({ mode, patch: decode(got.patch as string).toString("latin1"), view: got.view }).toEqual({ mode, patch: want.toString("latin1"), view: dv });
          const empty = mode === "change" || mode === "ignore-all";
          const w = await read("w.txt", dv);
          expect({ mode, ws: w.whitespaceOnly, patch: w.patch === null }).toEqual({ mode, ws: empty ? true : undefined, patch: empty });
          const r = await read("r2.txt", dv);
          expect({ mode, ws: r.whitespaceOnly, rename: (r.facts as { rename?: unknown }).rename !== undefined }).toEqual({ mode, ws: empty ? true : undefined, rename: true });
          // m.sh changes only a line end, so --ignore-space-at-eol also leaves no hunk (git-diff(1)).
          const m = await read("m.sh", dv);
          expect({ mode, ws: m.whitespaceOnly, mode_: (m.facts as { mode?: unknown }).mode }).toEqual({ mode, ws: mode !== "all" ? true : undefined, mode_: { old: "100644", new: "100755" } });
        }
        expect(JSON.stringify(service.log()).includes(MARK)).toBe(false);
      }),
    TIMEOUT_MS,
  );

  caseTest(
    TASK,
    "a stash entry equals diff-tree of its base and its working commit with each mode; a submodule row keeps its object IDs and gives no patch",
    [],
    () =>
      withService({ name: "t014-stash" }, async (service) => {
        const repo = init("t014-stash");
        commit(repo, { "s.txt": lines(30, { 1: MARK, 12: "one two" }) });
        put(repo, { "s.txt": lines(30, { 1: MARK, 12: "one  two ", 20: "x" }) });
        g(repo, ["stash", "push", "-q"]);
        const [w, h] = text(repo, ["rev-list", "--parents", "-n", "1", "refs/stash"]).trim().split(" ") as [string, string];
        g(repo, ["update-index", "--add", "--cacheinfo", `160000,${GITLINKS[0]},lib`]);
        link(repo);
        g(repo, ["update-index", "--cacheinfo", `160000,${GITLINKS[1]},lib`]);
        const moved = link(repo);
        const v = await viewOf(service, repo);
        const envelope = { repositoryId: v.repositoryId, repositoryGeneration: v.generation };
        const stashes = await service.request<{ views: { working: string } }>("readStashes", {}, envelope);
        expect(stashes.state).toBe("succeeded");
        const stash = await listingOf(service, { ...v, viewId: stashes.result!.views.working }, w);
        const read = async (l: typeof stash, path: string, dv: DiffView) => {
          const response = await service.request<Record<string, unknown>>("readCommitFile", { changesId: l.changesId, fileId: idOf(l, path), view: dv }, envelope);
          expect({ path, state: response.state, fits: ReadCommitFileResult.safeParse(response.result).success }).toEqual({ path, state: "succeeded", fits: true });
          return response.result!;
        };
        for (const mode of MODES) {
          const dv = view(mode);
          const got = await read(stash, "s.txt", dv);
          const want = g(repo, ["--no-optional-locks", "--literal-pathspecs", "diff-tree", ...PATCH, ...oracleArgs(dv), "-M", "-l1000", h, w, "--", "s.txt"]);
          expect({ mode, patch: decode(got.patch as string).toString("latin1"), view: got.view }).toEqual({ mode, patch: want.toString("latin1"), view: dv });
        }
        // The stash read released no view. The submodule row comes from the History view.
        const links = await listingOf(service, v, moved);
        for (const mode of MODES) {
          const got = await read(links, "lib", view(mode, 0, true));
          expect({ mode, link: (got.facts as { submodule?: unknown }).submodule, patch: got.patch, words: got.words, ws: got.whitespaceOnly }).toEqual({ mode, link: { old: GITLINKS[0], new: GITLINKS[1] }, patch: null, words: undefined, ws: undefined });
        }
        expect(JSON.stringify(service.log()).includes(MARK)).toBe(false);
      }),
    TIMEOUT_MS,
  );
});
