// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 T012: the 008 run of `revert.ts` with the 012 write kinds (data-model §4, §9, contract Δ2, Δ3 `runWorkbench`), through the in-process service and the shell double.
// A test handler registers each History action with `registerHistoryRun`. Its review gives a bound that `boundOf` builds from the repository, so only the run is under test.
// Control (T015): fold a file `reverted` when any of its paths reverted. The fold case must fail.

import { describe, expect } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MutationStarted } from "../../src/contracts/channel";
import { RunWorkbenchResult } from "../../src/contracts/envelope";
import { deleteFact, registerHistoryRun, targetFacts, workingOf, type FilePlan, type RevertBound } from "../../src/git-service/revert";
import { HISTORY_MARKERS, type HistoryAction, type RevertCheckpoint, type WorkbenchContext } from "../../src/git-service/workbench-review";
import { printOrigin } from "../origin";
import { faGit, write } from "./file-actions-fixtures";
import { fixtureDir, useFixtureRoot } from "./fixture-root";
import { gitPath, readOk, withService } from "./hunk-harness";
import { caseTest, type Capability, type RegistrationResult, type Service, type ServiceResponse, type WorkspaceResult } from "./service-harness";

for (const module of ["revert", "workbench-review", "multi-publish", "session"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
useFixtureRoot();

const TASK = "T012";
const SHELL: Capability[] = ["shell-double"];
const TIMEOUT_MS = 300_000;
const NONE = { reverted: 0, "unstaged-only": 0, "not-changed": 0, "changed-outside": 0, "not-started": 0 };
// The line-ending keys and `core.filemode` of `tests/git/fixtures.ts` `lineEndings`.
const LINE_ENDINGS: [string, string][] = [
  ["core.autocrlf", "false"],
  ["core.eol", "lf"],
  ["core.safecrlf", "false"],
  ["core.filemode", "false"],
];

type HistoryRun = { action: string; counts: typeof NONE; files: { fileId: number; outcome: string; code?: string; reason?: string }[]; foldersCreated: string[]; index: string; reason?: string };

let builds = 0;
const g = (repo: string, args: string[], input?: string | Uint8Array) => faGit(gitPath(), repo, args, input === undefined ? {} : { input });
const b64 = (text: string) => Buffer.from(text).toString("base64");
const sha256 = (bytes: Uint8Array | string) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
const blob = (repo: string, content: string) => g(repo, ["hash-object", "-w", "--no-filters", "--stdin"], content).toString("utf8").trim();
const indexOf = (repo: string) => g(repo, ["ls-files", "--stage", "-z"]).toString("latin1");
const entryOf = (repo: string, path: string) => {
  const m = /^([0-7]{6}) ([0-9a-f]{40}) 0\t/.exec(g(repo, ["ls-files", "--stage", "-z", "--", path]).toString("latin1"));
  return m === null ? ("absent" as const) : { mode: m[1]!, oid: m[2]! };
};

function build(name: string, files: Record<string, string>): string {
  const repo = join(fixtureDir(`t012-${name}-${++builds}`), "repo");
  mkdirSync(repo, { recursive: true });
  g(repo, ["init", "-q", "-b", "main"]);
  for (const [key, value] of LINE_ENDINGS) g(repo, ["config", key, value]);
  for (const [path, content] of Object.entries(files)) write(repo, path, content);
  g(repo, ["add", "-A"]);
  g(repo, ["commit", "-q", "--no-verify", "-m", "base"]);
  return repo;
}

// One path of a bound. `index` is the new index content, `remove`, or `keep`.
interface PathSpec {
  fileId: number;
  path: string;
  index: string | "remove" | "keep";
  write: "checkout" | "bytes" | "delete";
  // A `bytes` write with a SHA-256 that the smudged result does not have.
  badDigest?: boolean;
}

// The bound of `specs` in tree order, from the repository and the review reads of `targetFacts` (data-model §4).
function boundOf(repo: string, action: HistoryAction, specs: PathSpec[]): (ctx: WorkbenchContext, snapshotId: string) => Promise<RevertBound> {
  const sorted = [...specs].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const known = sorted.map((s) => {
    const indexEntry = entryOf(repo, s.path);
    const newIndex: FilePlan["newIndex"] = s.index === "remove" || s.index === "keep" ? s.index : { mode: "100644", oid: blob(repo, s.index) };
    const target = typeof newIndex === "object" ? newIndex : indexEntry;
    const size = target === "absent" ? 0 : Number(g(repo, ["cat-file", "-s", target.oid]).toString("utf8").trim());
    const smudged = typeof newIndex === "object" ? g(repo, ["cat-file", "--filters", `--path=${s.path}`, newIndex.oid]) : null;
    return { s, indexEntry, newIndex, target, size, smudged };
  });
  return async (ctx, snapshotId) => {
    const found = ctx.reader.selection(ctx.workspace.repositoryId, ctx.workspace.generation, snapshotId);
    if (!found.ok) throw new Error(`no snapshot ${snapshotId}`);
    const facts = await targetFacts(
      ctx,
      known.map(({ s }) => ({ path: new Uint8Array(Buffer.from(s.path)), names: s.path.split("/"), write: s.write !== "delete" })),
    );
    if (!("value" in facts)) throw new Error(`targetFacts: ${JSON.stringify(facts)}`);
    const files: FilePlan[] = known.map(({ s, indexEntry, newIndex, target, size, smudged }, i) => {
      const fact = facts.value[i]!.fact;
      const working = fact.kind === "file" ? workingOf(fact)! : "absent";
      const source = s.write === "checkout" && typeof target === "object" ? { ...target, size } : null;
      const write =
        s.write === "bytes"
          ? { kind: "bytes" as const, oid: (newIndex as { oid: string }).oid, size: smudged!.length, sha256: s.badDigest === true ? "0".repeat(64) : sha256(smudged!) }
          : s.write === "delete" && fact.kind === "file"
            ? { kind: "delete" as const, expected: deleteFact(fact) }
            : null;
      return { entryId: String(s.fileId), pathBytes: b64(s.path), headEntry: indexEntry, indexEntry, newIndex, working, folders: [], source, write };
    });
    return {
      action,
      snapshotId,
      policyFingerprint: found.snapshot.policyFingerprint!,
      indexLock: "absent",
      index: null,
      files,
      attributes: facts.value.map((t) => ({ working: t.working, index: t.index })),
      line: null,
    };
  };
}

const LINES: ReadonlySet<string> = new Set(["history-revert-lines", "history-cherry-pick-lines"]);

// A plan of the action's review schema (contract Δ3, dm §7). The run reads none of it.
function planOf(action: HistoryAction, head: string, specs: PathSpec[]): Record<string, unknown> {
  const history = { commit: head, base: head, parent: null, outside: false };
  const ids = [...new Set(specs.map((s) => s.fileId))];
  const paths = ids.map((id) => b64(specs.find((s) => s.fileId === id)!.path)).slice(0, 20);
  const none = { count: 0, paths: [] };
  if (LINES.has(action)) return { ...history, fileBytes: paths[0]!, lines: null };
  if (action === "history-reset-files") return { ...history, count: ids.length, paths, added: 0, renamed: 0, local: none, later: none };
  if (action === "history-reset-to-commit-files") return { ...history, count: ids.length, paths, deleted: 0, renamed: 0, unchanged: 0, local: none };
  return { ...history, count: ids.length, paths, added: 0, deleted: 0, renamed: 0, unchanged: 0 };
}

const payloadOf = (action: HistoryAction, snapshotId: string, specs: PathSpec[]) =>
  LINES.has(action)
    ? { action, snapshotId, changesId: crypto.randomUUID(), fileId: specs[0]!.fileId, patchId: crypto.randomUUID(), hunk: 0 }
    : { action, snapshotId, changesId: crypto.randomUUID(), fileIds: [...new Set(specs.map((s) => s.fileId))] };

// Registers the action with the bound of `specs`, reviews, and runs. The registration ends with the run.
async function runBound(service: Service, r: RegistrationResult, repo: string, action: HistoryAction, specs: PathSpec[]): Promise<ServiceResponse<HistoryRun>> {
  const read: WorkspaceResult = await readOk(service, r.repositoryId);
  const head = g(repo, ["rev-parse", "HEAD"]).toString("utf8").trim();
  const bound = boundOf(repo, action, specs);
  const restore = registerHistoryRun(action, async (ctx, p) => ({ bound: await bound(ctx, p.snapshotId), plan: planOf(action, head, specs) }));
  try {
    const reviewed = await service.request<{ workbenchToken: string }>("reviewWorkbench", payloadOf(action, read.snapshotId, specs), { repositoryId: r.repositoryId, repositoryGeneration: read.generation });
    expect({ state: reviewed.state, code: reviewed.code }).toEqual({ state: "succeeded", code: undefined });
    const response = await service.request<HistoryRun>("runWorkbench", { workbenchToken: reviewed.result!.workbenchToken, start: true }, { repositoryId: r.repositoryId });
    if (response.result !== undefined) expect(RunWorkbenchResult.safeParse(response.result).success).toBe(true);
    return response;
  } finally {
    restore();
  }
}

const frames = (service: Service, ...types: string[]) => service.runner.frames.filter((f) => types.includes(f.type as string)) as Record<string, unknown>[];
const nameOf = (path: unknown) => String(path).split(/[\\/]/).at(-1);

describe("History write kinds in the 008 run (feature 012 data-model §4, §9, plan.md D8)", () => {
  caseTest(TASK, "a bytes write sends the smudged result, a delete runs last as a permanent fileDelete, and clean paths enter the index part without a snapshot entry", SHELL, () =>
    withService({ name: "t012-kinds" }, async (service) => {
      const repo = build("kinds", { "a.txt": "a1\n", "b.txt": "b1\n", "keep.txt": "keep\n" });
      const r = await service.register(repo);
      const response = await runBound(service, r, repo, "history-revert-files", [
        { fileId: 1, path: "b.txt", index: "remove", write: "delete" },
        { fileId: 0, path: "a.txt", index: "a2\n", write: "bytes" },
      ]);
      expect({ state: response.state, code: response.code, result: response.result }).toEqual({
        state: "succeeded",
        code: undefined,
        result: { action: "history-revert-files", counts: { ...NONE, reverted: 2 }, files: [], foldersCreated: [], index: "published" },
      });
      expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("a2\n");
      expect(entryOf(repo, "a.txt")).toEqual({ mode: "100644", oid: blob(repo, "a2\n") });
      expect({ b: entryOf(repo, "b.txt"), file: existsSync(join(repo, "b.txt")), keep: entryOf(repo, "keep.txt") }).toEqual({ b: "absent", file: false, keep: { mode: "100644", oid: blob(repo, "keep\n") } });
      // Contract Δ3 `runWorkbench` working part: the bytes write, then the delete. No Git temporary file, and no folder request.
      const writes = frames(service, "fileReplace", "fileDelete", "tempRemove").map((f) => ({ type: f.type, mode: f.mode, bytes: f.bytes, source: f.source, entries: (f.entries as { path: string }[] | undefined)?.map((e) => nameOf(e.path)), folders: f.folders }));
      expect(writes).toEqual([
        { type: "fileReplace", mode: undefined, bytes: b64("a2\n"), source: undefined, entries: undefined, folders: undefined },
        { type: "fileDelete", mode: "permanent", bytes: undefined, source: undefined, entries: ["b.txt"], folders: [] },
      ]);
    }),
    TIMEOUT_MS,
  );

  caseTest(TASK, "a bytes write whose smudged result differs from the bound SHA-256 sends nothing and ends unstaged-only with stale", SHELL, () =>
    withService({ name: "t012-digest" }, async (service) => {
      const repo = build("digest", { "a.txt": "a1\n" });
      const r = await service.register(repo);
      const response = await runBound(service, r, repo, "history-revert-files", [{ fileId: 3, path: "a.txt", index: "a2\n", write: "bytes", badDigest: true }]);
      expect({ state: response.state, files: response.result?.files, counts: response.result?.counts }).toEqual({
        state: "failed-with-effects",
        files: [{ fileId: 3, outcome: "unstaged-only", code: "stale" }],
        counts: { ...NONE, "unstaged-only": 1 },
      });
      expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("a1\n");
      expect(frames(service, "fileReplace")).toEqual([]);
    }),
    TIMEOUT_MS,
  );

  // Without the item, no index part runs (`index: "none"`), and the checkout write reaches the shell.
  caseTest(TASK, "a path whose entry stays is an index-part item, so its status change before the index part refuses the index part and every write (plan.md invariant 2)", SHELL, () => {
    let hook: ((c: RevertCheckpoint) => void) | null = null;
    return withService({ name: "t012-stays", revertCheckpoint: (c: RevertCheckpoint) => hook?.(c) }, async (service) => {
      const repo = build("stays", { "c.txt": "c1\n", "d.txt": "d1\n" });
      const r = await service.register(repo);
      const index = indexOf(repo);
      hook = (c) => {
        if (c.step === "before-index") writeFileSync(join(repo, "c.txt"), "c changed\n");
      };
      const response = await runBound(service, r, repo, "history-reset-files", [{ fileId: 0, path: "c.txt", index: "keep", write: "checkout" }]);
      expect({ state: response.state, result: response.result }).toEqual({
        state: "failed-with-effects",
        result: { action: "history-reset-files", counts: { ...NONE, "changed-outside": 1 }, files: [{ fileId: 0, outcome: "changed-outside" }], foldersCreated: [], index: "refused" },
      });
      expect({ c: readFileSync(join(repo, "c.txt"), "utf8"), index: indexOf(repo) }).toEqual({ c: "c changed\n", index });
      expect(frames(service, "fileReplace", "fileDelete")).toEqual([]);
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "the outcome folds per fileId: a rename with one reverted path and one changed path is changed-outside (data-model §9)", SHELL, () => {
    let hook: ((c: RevertCheckpoint) => void) | null = null;
    return withService({ name: "t012-fold", revertCheckpoint: (c: RevertCheckpoint) => hook?.(c) }, async (service) => {
      const repo = build("fold", { "new.txt": "n1\n", "other.txt": "x1\n" });
      const r = await service.register(repo);
      // The first working write changes new.txt, so its delete gets `stale` from the shell.
      let changed = false;
      hook = (c) => {
        if (c.step !== "before-write" || changed) return;
        changed = true;
        writeFileSync(join(repo, "new.txt"), "n2 changed\n");
      };
      const response = await runBound(service, r, repo, "history-revert-files", [
        { fileId: 0, path: "new.txt", index: "remove", write: "delete" },
        { fileId: 0, path: "old.txt", index: "o1\n", write: "checkout" },
        { fileId: 1, path: "other.txt", index: "x2\n", write: "bytes" },
      ]);
      expect({ state: response.state, counts: response.result?.counts, files: response.result?.files }).toEqual({
        state: "failed-with-effects",
        counts: { ...NONE, reverted: 1, "changed-outside": 1 },
        files: [{ fileId: 0, outcome: "changed-outside" }],
      });
      expect({ old: readFileSync(join(repo, "old.txt"), "utf8"), other: readFileSync(join(repo, "other.txt"), "utf8"), next: readFileSync(join(repo, "new.txt"), "utf8") }).toEqual({ old: "o1\n", other: "x2\n", next: "n2 changed\n" });
      expect({ old: entryOf(repo, "old.txt"), next: entryOf(repo, "new.txt") }).toEqual({ old: { mode: "100644", oid: blob(repo, "o1\n") }, next: "absent" });
    });
  }, TIMEOUT_MS);

  caseTest(TASK, "started() gives revert-files to the four file actions and revert-lines to the two line actions (contract Δ2)", SHELL, () => {
    const started: MutationStarted[] = [];
    return withService({ name: "t012-markers", onStarted: (frame: MutationStarted) => void started.push(frame) }, async (service) => {
      const repo = build("markers", { "a.txt": "a0\n" });
      const r = await service.register(repo);
      const actions = Object.keys(HISTORY_MARKERS) as HistoryAction[];
      for (const [i, action] of actions.entries()) {
        const response = await runBound(service, r, repo, action, [{ fileId: 0, path: "a.txt", index: `a${i + 1}\n`, write: "bytes" }]);
        expect({ action, state: response.state }).toEqual({ action, state: "succeeded" });
      }
      expect(Object.fromEntries(started.filter((f) => f.kind === "workbench").map((f, i) => [actions[i], f.action]))).toEqual({
        "history-revert-files": "revert-files",
        "history-reset-files": "revert-files",
        "history-revert-lines": "revert-lines",
        "history-cherry-pick-files": "revert-files",
        "history-reset-to-commit-files": "revert-files",
        "history-cherry-pick-lines": "revert-lines",
      });
      expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe(`a${actions.length}\n`);
    });
  }, TIMEOUT_MS);
});
