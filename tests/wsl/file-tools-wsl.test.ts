// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 013 T070 (SC-011): the file tools in a repository of the distro of `ARBARETO_WSL_DISTRO` (plan.md D8, D9, D13). `Local: WSL`, alone.
// The service runs on the `tests/git/bun-runner.ts` shell double, which runs the real distro scripts of `src/contracts/wsl-process.json`.
// The shell Save as check of plan.md D13 is Rust code: `wsl::tests::the_real_save_as_check_selects_the_distro_rule_and_refuses_the_repository_folders` tests it.
// Oracles: the distro Git, GNU `find -printf`, and `sha256sum` inside the distro. The stub diff tool logs its arguments and the SHA-256 of each side.
// Control (T073): replace `link($name, $new)` by `rename($name, $new)` in the `move_one` Perl text; the target case must turn red.

import { describe, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { release } from "node:os";
import { linuxPathOf } from "../../src/contracts/wsl-route";
import { printOrigin } from "../origin";
import { fixtureDir, serviceEnv } from "../git/fixture-root";
import { b64, idOf, sha256, type Listed } from "../git/history-revert-harness";
import { readOk } from "../git/hunk-harness";
import { fiModes, gitOut, gitRun, importStream } from "../git/remote-fixtures";
import { openService, type Service, type ServiceResponse } from "../git/service-harness";
import { gitExe } from "../git/sync-harness";
import { globalConfig, sh } from "./fixtures";
import { hostOf, nul, open, type Repo, request, RESPONSE_MS, useWorkbenchWsl, W, WITH_EFFECTS } from "./workbench-wsl-harness";
import { listScopes, uncPath, type WslHost } from "./wsl-host";

for (const module of ["file-move", "file-tools", "wsl-files", "workbench-review", "revert", "history-revert"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
printOrigin("../../src/contracts/wsl-route.ts", import.meta.dir);
printOrigin("./file-tools-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

// ---- The distro fixtures ----

type Entry = string | [mode: string, content: string];
let builds = 0;
const git = (r: Repo, args: string[], allowExit = [0]) => gitRun(r.h, r.dir, args, { allowExit });
const owned = (r: Repo, path: string) => {
  if (!path.startsWith(`${r.w.folder}/`)) throw new Error(`outside the owned folder: ${path}`);
  return path;
};

// One commit P, then one commit C on main. HEAD is C, checked out by `reset --hard`.
function build(w: WslHost, name: string, p: Record<string, Entry>, c: Record<string, Entry | null>, config: [string, string][] = []): { r: Repo; oids: [string, string] } {
  const h = hostOf(w);
  const r: Repo = { w, h, dir: `${h.root}/t070-${name}-${++builds}` };
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", owned(r, r.dir)]);
  for (const [key, value] of [["core.autocrlf", "false"], ...config]) git(r, ["config", key!, value!]);
  const entries = (files: Record<string, Entry | null>) => Object.fromEntries(Object.entries(files).map(([path, e]) => [path, e === null ? null : typeof e === "string" ? (["100644", e] as [string, string]) : e]));
  const stream = [fiModes({ mark: 1, ref: "refs/heads/main", message: "P\n", entries: entries(p) }), fiModes({ mark: 2, ref: "refs/heads/main", message: "C\n", from: 1, entries: entries(c) })];
  const marks = importStream(h, r.dir, stream);
  git(r, ["reset", "-q", "--hard", "main"]);
  return { r, oids: [marks.get(1)!, marks.get(2)!] };
}

const put = (r: Repo, path: string, content: string) => sh(r.w, 'mkdir -p -- "$(dirname -- "$1")" && cat > "$1"', [owned(r, `${r.dir}/${path}`)], { input: Buffer.from(content) });
const entryOf = (r: Repo, path: string) => gitOut(r.h, r.dir, ["ls-files", "--stage", "-z", "--", path]);
const digestOf = (r: Repo, path: string) => r.h.digests(r.dir)[path] ?? "absent";
// SC-011: GNU find `%m %U %G %n %i`: the mode bits, the owner, the group, the link count, and the inode of each working file.
function stats(r: Repo): Record<string, string> {
  const fields = nul(Buffer.from(sh(r.w, 'cd -- "$1" && find . -path ./.git -prune -o -type f -printf "%P\\0%m %U %G %n %i\\0"', [owned(r, r.dir)]).bytes).toString("utf8"));
  const out: Record<string, string> = {};
  for (let i = 0; i + 1 < fields.length; i += 2) out[fields[i]!] = fields[i + 1]!;
  return out;
}
// ---- Service steps ----

interface Viewed {
  repositoryId: string;
  generation: number;
  viewId: string;
}

// One service with the owned distro global file and an owned revisions folder. After the close, no scope of this process remains.
async function withTools(w: WslHost, name: string, body: (s: Service) => Promise<void>): Promise<void> {
  const s = await openService({ git: gitExe(), name, environment: serviceEnv(), wslGlobalConfig: globalConfig(w), revisionsFolder: fixtureDir(`t070-revisions-${name}`) });
  try {
    await body(s);
  } finally {
    await s.dispose();
  }
  expect(listScopes(w)).toEqual([]);
}

async function viewOf(s: Service, r: Repo): Promise<Viewed> {
  const { repositoryId, generation } = await open(s, r.w, r.dir);
  const opened = await request<{ viewId: string }>(s, "openHistory", { scope: "all" }, { repositoryId, repositoryGeneration: generation });
  expect({ state: opened.state, code: opened.code }).toEqual({ state: "succeeded", code: undefined });
  const loaded = await request(s, "loadHistory", { viewId: opened.result!.viewId, need: { end: true } }, { repositoryId });
  expect({ state: loaded.state, code: loaded.code }).toEqual({ state: "succeeded", code: undefined });
  return { repositoryId, generation, viewId: opened.result!.viewId };
}

async function listingOf(s: Service, v: Viewed, oid: string): Promise<Listed> {
  const read = await readOk(s, v.repositoryId);
  if (read.generation !== v.generation) {
    const again = await request<{ viewId: string }>(s, "openHistory", { scope: "all" }, { repositoryId: v.repositoryId, repositoryGeneration: read.generation });
    await request(s, "loadHistory", { viewId: again.result!.viewId, need: { end: true } }, { repositoryId: v.repositoryId });
    Object.assign(v, { generation: read.generation, viewId: again.result!.viewId });
  }
  const res = await request<Listed>(s, "readCommitChanges", { viewId: v.viewId, oid, parent: 0 }, { repositoryId: v.repositoryId, repositoryGeneration: v.generation });
  expect({ state: res.state, code: res.code }).toEqual({ state: "succeeded", code: undefined });
  return res.result!;
}

const outcome = (r: ServiceResponse<unknown>) => ({ state: r.state, code: r.code, result: r.result });
// The file-tool operations carry `repositoryId` in the payload, so the envelope names none (contract Δ3).
const call = (s: Service, v: Viewed, operation: string, payload: object) => s.response<Record<string, unknown>>(s.send(operation, { repositoryId: v.repositoryId, ...payload }), RESPONSE_MS);
async function trusted(s: Service, v: Viewed, ...actions: ("difftool" | "revision" | "open")[]) {
  for (const action of actions) expect(outcome(await s.approveTrust(v.repositoryId, action))).toMatchObject({ state: "succeeded", code: undefined });
}

// The review of one workbench action from a fresh read, and its run.
async function reviewOf(s: Service, v: Viewed, oid: string, payload: (l: Listed) => object) {
  const l = await listingOf(s, v, oid);
  const read = await readOk(s, v.repositoryId);
  return request<{ workbenchToken: string; plan: unknown }>(s, "reviewWorkbench", { snapshotId: read.snapshotId, ...payload(l) }, { repositoryId: v.repositoryId, repositoryGeneration: read.generation });
}
async function act(s: Service, v: Viewed, oid: string, payload: (l: Listed) => object) {
  const reviewed = await reviewOf(s, v, oid, payload);
  expect({ state: reviewed.state, code: reviewed.code, result: reviewed.state === "succeeded" ? "plan" : reviewed.result }).toEqual({ state: "succeeded", code: undefined, result: "plan" });
  return outcome(await request(s, "runWorkbench", { workbenchToken: reviewed.result!.workbenchToken, start: true }, { repositoryId: v.repositoryId }));
}
const rename = (path: string, to: string) => (l: Listed) => ({ action: "rename-file", changesId: l.changesId, fileId: idOf(l, path), to: b64(to) });
const stopTracking = (path: string) => (l: Listed) => ({ action: "stop-tracking", changesId: l.changesId, fileId: idOf(l, path) });
const unavailable = (reason: string) => ({ state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason } });
const moves = (s: Service, from: number) => s.runner.frames.slice(from).filter((f) => f.type === "fileMove") as Record<string, unknown>[];

// ---- The stub diff tool in the distro (tasks.md "Harness and tick rules") ----

// Each call writes its own block `<log>.<ns>.<pid>`: the argument count, `GIT_EDITOR`, then the name class and SHA-256 of each argument.
const STUB = `#!/bin/sh
log="$1"; shift
out="call\\t$#\\neditor\\t\${GIT_EDITOR-unset}\\n"
for p in "$@"; do
  case "$p" in /dev/null) n=/dev/null ;; /*) n=temp ;; *) n="$p" ;; esac
  if [ "$p" = /dev/null ]; then s=null; elif [ -f "$p" ]; then s=$(sha256sum < "$p"); s=\${s%% *}; else s=absent; fi
  out="$out""arg\\t$n\\t$s\\n"
done
printf '%b' "$out" > "$log.$(date +%s%N).$$"
exit 0
`;

function useStub(r: Repo): string {
  const stub = owned(r, `${r.dir}-tools/stub.sh`);
  const log = `${r.dir}-tools/stub.log`;
  r.h.write(stub, STUB);
  git(r, ["config", "difftool.stub.cmd", `sh '${stub}' '${log}' "$LOCAL" "$REMOTE" "$MERGED"`]);
  git(r, ["config", "diff.tool", "stub"]);
  return log;
}

// The stub blocks in start order, read and removed inside the distro.
function stubCalls(r: Repo, log: string): string[][] {
  const text = sh(r.w, 'for f in "$1".*; do [ -f "$f" ] || continue; cat -- "$f"; rm -f -- "$f"; done', [log]).stdout;
  const calls: string[][] = [];
  for (const line of text.split("\n").filter((l) => l !== "")) {
    if (line.startsWith("call\t")) calls.push([]);
    else calls.at(-1)!.push(line);
  }
  return calls;
}
const blobSha = (r: Repo, rev: string) => sha256(gitRun(r.h, r.dir, ["cat-file", "blob", rev]).stdout);
const filtered = (r: Repo, oid: string, path: string) => gitRun(r.h, r.dir, ["cat-file", "--filters", `--path=${path}`, gitOut(r.h, r.dir, ["rev-parse", `${oid}:${path}`]).trim()]).stdout;
// `test -f "$(git --exec-path)/mergetools/<name>"` with the distro Git of the fixtures, the oracle of plan.md D2.
const toolFile = (r: Repo, name: string) => sh(r.w, 'd=$("$1" --exec-path)/mergetools; test -f "$d/$2"', [r.w.probe.paths.git!, name], { allowExit: [0, 1] }).exitCode === 0;

describe("T070 the file tools in the distro (spec US7, SC-011)", () => {
  W("rename-file: the ln and rm move keeps mode 0755, the owner, the inode, and the link count; the index moves; an existing target refuses", async (w) => {
    const { r, oids } = build(w, "move", { "run.sh": ["100755", "#!/bin/sh\necho run\n"], "a.txt": "a\n", "taken.txt": "t\n", "bin/keep.txt": "k\n" }, {});
    // A second link outside the worktree, so the link count is 2.
    sh(w, 'ln -- "$1/run.sh" "$1-link"', [owned(r, r.dir)]);
    put(r, "loose.txt", "l\n");
    const before = stats(r);
    const entry = entryOf(r, "run.sh").split("\t")[0];
    const [mode, , , links, inode] = before["run.sh"]!.split(" ");
    expect({ mode, links }).toEqual({ mode: "755", links: "2" });
    await withTools(w, "t070-move", async (s) => {
      const v = await viewOf(s, r);
      expect(outcome(await reviewOf(s, v, oids[0], rename("a.txt", "taken.txt")))).toMatchObject(unavailable("target-tracked"));
      expect(outcome(await reviewOf(s, v, oids[0], rename("a.txt", "loose.txt")))).toMatchObject(unavailable("target-exists"));
      const from = s.runner.frames.length;
      expect(await act(s, v, oids[0], rename("run.sh", "bin/run.sh"))).toEqual({ state: "succeeded", code: undefined, result: { action: "rename-file", outcome: "renamed" } });
      // Plan.md D13: the frame carries the distro identity and the bound size.
      const [frame] = moves(s, from);
      expect(frame!.identity).toMatchObject({ distroGuid: w.guid, inode });
      expect(frame!.size).toBe("#!/bin/sh\necho run\n".length);
    });
    const after = stats(r);
    expect({ old: "run.sh" in after, moved: after["bin/run.sh"], oldEntry: entryOf(r, "run.sh") }).toEqual({ old: false, moved: before["run.sh"]!, oldEntry: "" });
    expect(entryOf(r, "bin/run.sh").split("\t")[0]).toBe(entry);
    expect(digestOf(r, "bin/run.sh")).toBe(sha256("#!/bin/sh\necho run\n"));
    expect({ taken: digestOf(r, "taken.txt"), a: digestOf(r, "a.txt"), loose: digestOf(r, "loose.txt") }).toEqual({ taken: sha256("t\n"), a: sha256("a\n"), loose: sha256("l\n") });
  });

  W("rename-file: a changed inode or size refuses identity, a new target refuses target-exists, and a failed rm keeps both names", async (w) => {
    const { r, oids } = build(w, "seams", { "d/a.txt": "a\n", "d/b.txt": "b\n", "d/c.txt": "c\n", "e/keep.txt": "k\n" }, {});
    const path = (p: string) => owned(r, `${r.dir}/${p}`);
    const cases: [string, string, string, () => void, Record<string, unknown>][] = [
      ["inode", "d/a.txt", "e/a.txt", () => void sh(w, 'cp -p -- "$1" "$1.new" && mv -- "$1.new" "$1"', [path("d/a.txt")]), { outcome: "index-only", reason: "identity" }],
      ["size", "d/b.txt", "e/b.txt", () => void sh(w, 'printf x >> "$1"', [path("d/b.txt")]), { outcome: "index-only", reason: "identity" }],
      ["target", "d/c.txt", "e/c.txt", () => void put(r, "e/c.txt", "new\n"), { outcome: "index-only", reason: "target-exists" }],
    ];
    await withTools(w, "t070-seams", async (s) => {
      const v = await viewOf(s, r);
      for (const [name, from, to, seam, result] of cases) {
        // The double calls the seam after the index publication and before the move script.
        s.runner.inject.fileMove = () => {
          seam();
          return undefined;
        };
        expect({ name, ...(await act(s, v, oids[0], rename(from, to))) }).toEqual({ name, ...WITH_EFFECTS, result: { action: "rename-file", ...result } });
        expect({ name, oldEntry: entryOf(r, from), newEntry: entryOf(r, to) !== "" }).toEqual({ name, oldEntry: "", newEntry: true });
      }
      s.runner.inject.fileMove = null;
    });
    expect({ a: digestOf(r, "d/a.txt"), b: digestOf(r, "d/b.txt"), c: digestOf(r, "d/c.txt"), newC: digestOf(r, "e/c.txt"), movedA: digestOf(r, "e/a.txt") }).toEqual({ a: sha256("a\n"), b: sha256("b\nx"), c: sha256("c\n"), newC: sha256("new\n"), movedA: "absent" });
  });

  W(
    "rename-file: an rm that fails after a good ln gives both-names, and both names hold the one inode",
    async (w) => {
      const { r, oids } = build(w, "both", { "ro/a.txt": "a\n", "rw/keep.txt": "k\n" }, {});
      const folder = owned(r, `${r.dir}/ro`);
      await withTools(w, "t070-both", async (s) => {
        const v = await viewOf(s, r);
        // Without write access to the source folder, `link` into `rw` works and `unlink` fails (spec FR-057).
        s.runner.inject.fileMove = () => {
          sh(w, 'chmod 0555 -- "$1"', [folder]);
          return undefined;
        };
        try {
          expect(await act(s, v, oids[0], rename("ro/a.txt", "rw/a.txt"))).toEqual({ ...WITH_EFFECTS, result: { action: "rename-file", outcome: "both-names" } });
        } finally {
          s.runner.inject.fileMove = null;
          sh(w, 'chmod 0755 -- "$1"', [folder]);
        }
      });
      const after = stats(r);
      const [ro, rw] = [after["ro/a.txt"]!.split(" "), after["rw/a.txt"]!.split(" ")];
      expect({ sameInode: ro[4] === rw[4], links: [ro[3], rw[3]] }).toEqual({ sameInode: true, links: ["2", "2"] });
      expect({ oldEntry: entryOf(r, "ro/a.txt"), newEntry: entryOf(r, "rw/a.txt") !== "" }).toEqual({ oldEntry: "", newEntry: true });
    },
    ["non-root-user"],
  );

  W("stop-tracking and rename-file refuse an intent-to-add entry with index-flag, both the DA and the .A form (research R8, T082)", async (w) => {
    // HEAD holds x.txt, so its entry shows `DA`. C deleted y.txt, so its entry shows `.A`. The P listing names both.
    const { r, oids } = build(w, "ita", { "x.txt": "x\n", "y.txt": "y\n", "keep.txt": "k\n" }, { "y.txt": null });
    git(r, ["rm", "-q", "--cached", "--", "x.txt"]);
    put(r, "y.txt", "y\n");
    git(r, ["add", "-N", "--", "x.txt", "y.txt"]);
    const status = gitOut(r.h, r.dir, ["status", "--porcelain=v2", "-z"]);
    expect(nul(status).filter((rec) => rec.startsWith("1 ")).map((rec) => `${rec.slice(2, 4)} ${rec.split(" ")[4]}`)).toEqual(["DA 000000", ".A 000000"]);
    await withTools(w, "t070-ita", async (s) => {
      const v = await viewOf(s, r);
      for (const path of ["x.txt", "y.txt"]) {
        expect({ path, stop: outcome(await reviewOf(s, v, oids[0], stopTracking(path))) }).toMatchObject({ path, stop: unavailable("index-flag") });
        expect({ path, rename: outcome(await reviewOf(s, v, oids[0], rename(path, `new-${path}`))) }).toMatchObject({ path, rename: unavailable("index-flag") });
      }
    });
  });

  W("stop-tracking and rename-file refuse an intent-to-add entry that status pairs with a deleted path as a rename (T085)", async (w) => {
    // HEAD holds a.txt and b.txt. b.txt becomes an intent-to-add entry with the bytes of a.txt, and a.txt leaves the working tree.
    const same = "same content line\nsecond line\n";
    const { r, oids } = build(w, "ita-rename", { "a.txt": same, "b.txt": "b old\n", "keep.txt": "k\n" }, {});
    git(r, ["rm", "-q", "--cached", "--", "b.txt"]);
    put(r, "b.txt", same);
    git(r, ["add", "-N", "--", "b.txt"]);
    sh(w, 'rm -- "$1"', [owned(r, `${r.dir}/a.txt`)]);
    // The precondition: the snapshot read pairs both paths, and `mI` holds the source mode, not 000000.
    const status = gitOut(r.h, r.dir, ["status", "--porcelain=v2", "-z", "--find-renames"]);
    expect(nul(status).filter((rec) => rec.startsWith("2 ")).map((rec) => `${rec.slice(2, 4)} ${rec.split(" ")[4]}`)).toEqual(["DR 100644"]);
    await withTools(w, "t085-ita-rename", async (s) => {
      const v = await viewOf(s, r);
      expect(outcome(await reviewOf(s, v, oids[0], stopTracking("b.txt")))).toMatchObject(unavailable("index-flag"));
      expect(outcome(await reviewOf(s, v, oids[0], rename("b.txt", "new-b.txt")))).toMatchObject(unavailable("index-flag"));
    });
  });

  W("stop-tracking refuses an intent-to-add entry without its working file with index-flag, and keeps a deleted empty file of HEAD (T095)", async (w) => {
    // C deleted z.txt, so its intent-to-add entry shows `.D`. HEAD holds x.txt, so its entry shows `DD`. e.txt is an empty file of HEAD.
    const { r, oids } = build(w, "ita-deleted", { "z.txt": "z\n", "x.txt": "x\n", "e.txt": "", "keep.txt": "k\n" }, { "z.txt": null });
    put(r, "z.txt", "z\n");
    git(r, ["rm", "-q", "--cached", "--", "x.txt"]);
    git(r, ["add", "-N", "--", "x.txt", "z.txt"]);
    sh(w, 'rm -- "$1" "$2" "$3"', ["e.txt", "x.txt", "z.txt"].map((p) => owned(r, `${r.dir}/${p}`)));
    // The precondition: status gives the entry of z.txt and the entry of e.txt the same fields.
    const status = gitOut(r.h, r.dir, ["status", "--porcelain=v2", "-z", "--no-renames"]);
    const fields = Object.fromEntries(nul(status).filter((rec) => rec.startsWith("1 ")).map((rec) => [rec.split(" ").at(-1)!, rec.split(" ").slice(1, 8).join(" ")]));
    expect({ same: fields["e.txt"] === fields["z.txt"], e: fields["e.txt"]?.slice(0, 2), x: fields["x.txt"]?.slice(0, 2) }).toEqual({ same: true, e: ".D", x: "DD" });
    await withTools(w, "t095-ita-deleted", async (s) => {
      const v = await viewOf(s, r);
      for (const path of ["z.txt", "x.txt"]) expect({ path, stop: outcome(await reviewOf(s, v, oids[0], stopTracking(path))) }).toMatchObject({ path, stop: unavailable("index-flag") });
      expect(outcome(await reviewOf(s, v, oids[0], stopTracking("e.txt")))).toMatchObject({ state: "succeeded", code: undefined });
    });
  });

  W("Discard and History reset refuse an intent-to-add entry without its working file with index-flag, and keep a deleted empty file of HEAD (T097)", async (w) => {
    // C deleted z.txt, so its intent-to-add entry shows `.D`. e.txt is an empty file of HEAD with the same `.D` fields.
    const { r, oids } = build(w, "ita-discard", { "z.txt": "z\n", "e.txt": "", "keep.txt": "k\n" }, { "z.txt": null });
    put(r, "z.txt", "z\n");
    git(r, ["add", "-N", "--", "z.txt"]);
    sh(w, 'rm -- "$1" "$2"', ["e.txt", "z.txt"].map((p) => owned(r, `${r.dir}/${p}`)));
    const status = gitOut(r.h, r.dir, ["status", "--porcelain=v2", "-z", "--no-renames"]);
    const fields = Object.fromEntries(nul(status).filter((rec) => rec.startsWith("1 ")).map((rec) => [rec.split(" ").at(-1)!, rec.split(" ").slice(1, 8).join(" ")]));
    expect({ same: fields["e.txt"] === fields["z.txt"], z: fields["z.txt"]?.slice(0, 2) }).toEqual({ same: true, z: ".D" });
    const discardOf = async (s: Service, v: Viewed, path: string) => {
      const read = await readOk(s, v.repositoryId);
      const entry = read.entries.find((e) => e.pathBytes === b64(path) && e.category === "unstaged")!;
      return outcome(await request(s, "reviewWorkbench", { snapshotId: read.snapshotId, action: "revert-files", entryIds: [entry.entryId] }, { repositoryId: v.repositoryId, repositoryGeneration: read.generation }));
    };
    const reset = (path: string) => (l: Listed) => ({ action: "history-reset-files", changesId: l.changesId, fileIds: [idOf(l, path)] });
    const flagged = { state: "failed", code: "UNSUPPORTED_COMPARISON", result: { reason: "index-flag", files: [{ path: b64("z.txt"), reason: "index-flag" }], more: 0 } };
    await withTools(w, "t097-ita-discard", async (s) => {
      const v = await viewOf(s, r);
      expect(await discardOf(s, v, "z.txt")).toEqual(flagged);
      expect(outcome(await reviewOf(s, v, oids[0], reset("z.txt")))).toEqual(flagged);
      expect(await discardOf(s, v, "e.txt")).toMatchObject({ state: "succeeded", code: undefined });
      expect(outcome(await reviewOf(s, v, oids[0], reset("e.txt")))).toMatchObject({ state: "succeeded", code: undefined });
    });
    expect({ entry: entryOf(r, "z.txt").length > 0, z: digestOf(r, "z.txt"), e: digestOf(r, "e.txt") }).toEqual({ entry: true, z: "absent", e: "absent" });
  });

  W("Discard all of 50 intent-to-add entries without working files reads the HEAD tree once, in one ls-tree batch (T097)", async (w) => {
    const names = Array.from({ length: 50 }, (_, i) => `n${String(i).padStart(2, "0")}.txt`);
    const { r } = build(w, "ita-many", { "keep.txt": "k\n" }, { "keep.txt": "k2\n" });
    sh(w, 'cd -- "$1" && shift && for p in "$@"; do printf x > "$p"; done', [owned(r, r.dir), ...names]);
    git(r, ["add", "-N", "--", ...names]);
    sh(w, 'cd -- "$1" && shift && rm -- "$@"', [owned(r, r.dir), ...names]);
    await withTools(w, "t097-ita-many", async (s) => {
      const v = await viewOf(s, r);
      const read = await readOk(s, v.repositoryId);
      const from = s.runner.calls.length;
      const res = outcome(await request(s, "reviewWorkbench", { snapshotId: read.snapshotId, action: "revert-unstaged" }, { repositoryId: v.repositoryId, repositoryGeneration: read.generation }));
      const listed = res.result as { reason?: string; files?: { reason: string }[]; more?: number };
      const trees = s.runner.calls.slice(from).filter((x) => x.arguments.includes("ls-tree")).length;
      expect({ code: res.code, reason: listed.reason, count: (listed.files?.length ?? 0) + (listed.more ?? 0), trees }).toEqual({ code: "UNSUPPORTED_COMPARISON", reason: "index-flag", count: 50, trees: 1 });
    });
  });

  W("openDifftool: the stub gets each variant's sides from the distro Git with GIT_EDITOR=:, and the exec-path check uses test -f", async (w) => {
    const P = "one\ntwo\n";
    const C = "one\nTWO\n";
    const { r, oids } = build(w, "tool", { "m.txt": P, "k.txt": "k\n" }, { "m.txt": C });
    const log = useStub(r);
    put(r, "m.txt", "one\nTWO\nwork\n");
    const working = sha256("one\nTWO\nwork\n");
    const [p, c] = [blobSha(r, `${oids[0]}:m.txt`), blobSha(r, `${oids[1]}:m.txt`)];
    await withTools(w, "t070-tool", async (s) => {
      const v = await viewOf(s, r);
      await trusted(s, v, "difftool");
      const l = await listingOf(s, v, oids[1]);
      const from = s.runner.calls.length;
      for (const variant of ["parent-commit", "parent-working", "commit-working"]) {
        expect({ variant, ...outcome(await call(s, v, "openDifftool", { source: { changesId: l.changesId, fileIds: [idOf(l, "m.txt")] }, variant })) }).toEqual({ variant, state: "succeeded", code: undefined, result: { exits: [0] } });
      }
      const read = await readOk(s, v.repositoryId);
      const unstaged = read.entries.find((e) => e.pathBytes === b64("m.txt") && e.category === "unstaged")!;
      expect(outcome(await call(s, v, "openDifftool", { source: { snapshotId: read.snapshotId, entryIds: [unstaged.entryId], list: "unstaged" } }))).toEqual({ state: "succeeded", code: undefined, result: { exits: [0] } });
      const tools = s.runner.calls.slice(from).filter((x) => x.arguments.includes("difftool"));
      expect(tools.map((x) => x.environmentPolicy)).toEqual(["difftool", "difftool", "difftool", "difftool"]);
    });
    const temp = (sha: string) => `arg\ttemp\t${sha}`;
    expect(stubCalls(r, log)).toEqual([
      ["editor\t:", temp(p), temp(c), `arg\tm.txt\t${working}`],
      ["editor\t:", temp(p), `arg\tm.txt\t${working}`, `arg\tm.txt\t${working}`],
      ["editor\t:", temp(c), `arg\tm.txt\t${working}`, `arg\tm.txt\t${working}`],
      ["editor\t:", temp(c), `arg\tm.txt\t${working}`, `arg\tm.txt\t${working}`],
    ]);
    // Plan.md D2: a name without a command resolves through `test -f` in the distro. An untrusted repository stops at the trust gate, so no tool starts.
    const plain = build(w, "exec", { "m.txt": P }, { "m.txt": C });
    await withTools(w, "t070-exec", async (s) => {
      const v = await viewOf(s, plain.r);
      const l = await listingOf(s, v, plain.oids[1]);
      const from = s.runner.calls.length;
      for (const name of ["nosuch", "vimdiff", "bc3", "meld"]) {
        git(plain.r, ["config", "diff.tool", name]);
        const found = toolFile(plain.r, name) || (/[0-9]$/.test(name) && toolFile(plain.r, name.slice(0, -1)));
        const expected = found ? { state: "failed", code: "TRUST_REQUIRED", result: undefined } : unavailable("unknown-difftool");
        expect({ name, ...outcome(await call(s, v, "openDifftool", { source: { changesId: l.changesId, fileIds: [idOf(l, "m.txt")] }, variant: "parent-commit" })) }).toEqual({ name, ...expected });
      }
      expect(s.runner.calls.slice(from).filter((x) => x.arguments.includes("difftool"))).toEqual([]);
    });
  });

  // T071 probe U1 without a window: the display facts of the diff tool child, the WSLg and interop facts of the distro,
  // the installed GUI diff tools, and the Git result for a tool program that cannot start. No case starts a GUI program.
  W("T071 probe U1: the display environment of the diff tool child and the Git result for a tool that cannot start", async (w) => {
    const { r, oids } = build(w, "u1", { "m.txt": "a\n" }, { "m.txt": "b\n" });
    const log = `${r.dir}-tools/env.log`;
    const probe = owned(r, `${r.dir}-tools/env.sh`);
    r.h.write(probe, `#!/bin/sh\nfor k in DISPLAY WAYLAND_DISPLAY XDG_RUNTIME_DIR WSL_INTEROP PULSE_SERVER; do eval "v=\\\${$k-unset}"; printf '%s=%s\\n' "$k" "$v"; done > "$1"\nexit 0\n`);
    git(r, ["config", "difftool.envprobe.cmd", `sh '${probe}' '${log}'`]);
    git(r, ["config", "difftool.gone.cmd", `'${r.dir}-tools/no-such-gui-tool' "$LOCAL" "$REMOTE"`]);
    const os = `os=windows-${release()}-${process.arch} distro=${w.distro} git=${w.probe.version ?? "unknown"}`;
    const results: Record<string, unknown> = {};
    await withTools(w, "t070-u1", async (s) => {
      const v = await viewOf(s, r);
      await trusted(s, v, "difftool");
      const l = await listingOf(s, v, oids[1]);
      for (const tool of ["envprobe", "gone"]) {
        git(r, ["config", "diff.tool", tool]);
        results[tool] = outcome(await call(s, v, "openDifftool", { source: { changesId: l.changesId, fileIds: [idOf(l, "m.txt")] }, variant: "parent-commit" }));
      }
    });
    const env = sh(w, 'cat -- "$1"', [log]).stdout.trim().split("\n");
    for (const line of env) console.log(`OBSERVATION T071: U1.child-env ${line} ${os}`);
    const facts = sh(
      w,
      [
        'for p in /mnt/wslg/.X11-unix/X0 /tmp/.X11-unix/X0 /mnt/wslg/runtime-dir/wayland-0 "${XDG_RUNTIME_DIR:-/nonexistent}/wayland-0"; do if [ -S "$p" ]; then echo "socket $p"; elif [ -e "$p" ]; then echo "other $p"; else echo "absent $p"; fi; done',
        'if [ -r /proc/sys/fs/binfmt_misc/WSLInterop ]; then echo "interop $(head -n 1 /proc/sys/fs/binfmt_misc/WSLInterop)"; else echo "interop absent"; fi',
        "for t in meld kdiff3 kompare tkdiff xxdiff diffuse gvim nvim-qt; do command -v \"$t\" >/dev/null 2>&1 && echo \"tool $t\" || echo \"no-tool $t\"; done",
      ].join("\n"),
    ).stdout.trim().split("\n");
    for (const line of facts) console.log(`OBSERVATION T071: U1.distro ${line} ${os}`);
    console.log(`OBSERVATION T071: U1.missing-program ${JSON.stringify(results.gone)} ${os}`);
    expect(results.envprobe).toEqual({ state: "succeeded", code: undefined, result: { exits: [0] } });
    expect(env.map((line) => line.split("=")[0])).toEqual(["DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "WSL_INTEROP", "PULSE_SERVER"]);
  });

  W("the revision copy and the Save as bytes equal the distro cat-file --filters with core.autocrlf, eol=crlf, and a smudge filter", async (w) => {
    const files = { ".gitattributes": "*.crlf eol=crlf\n*.flt filter=x\n", "a.txt": "line one\nline two\n", "b.crlf": "x\ny\n", "c.flt": "smudge me\n" };
    const { r, oids } = build(w, "bytes", files, {}, [["core.autocrlf", "true"]]);
    git(r, ["config", "filter.x.smudge", "tr a-z A-Z"]);
    await withTools(w, "t070-bytes", async (s) => {
      const v = await viewOf(s, r);
      await trusted(s, v, "revision", "open");
      const l = await listingOf(s, v, oids[0]);
      for (const path of ["a.txt", "b.crlf", "c.flt"]) {
        const oracle = sha256(filtered(r, oids[0], path));
        const from = s.runner.frames.length;
        expect({ path, ...outcome(await call(s, v, "openFile", { source: { changesId: l.changesId, fileId: idOf(l, path) }, version: "revision", verb: "open" })) }).toEqual({ path, state: "succeeded", code: undefined, result: undefined });
        const opened = s.runner.frames.slice(from).find((f) => f.type === "shellOpen") as { path: string };
        expect({ path, copy: sha256(readFileSync(opened.path)) }).toEqual({ path, copy: oracle });
        const target = `${fixtureDir(`t070-save-${crypto.randomUUID()}`)}\\${path}`;
        const saved = await call(s, v, "saveFiles", { changesId: l.changesId, fileIds: [idOf(l, path)], target });
        expect({ path, ...outcome(saved) }).toEqual({ path, state: "succeeded", code: undefined, result: { saved: 1 } });
        const writes = s.runner.frames.slice(from).filter((f) => f.type === "saveWrite") as { data: string }[];
        expect({ path, streamed: sha256(Buffer.concat(writes.map((f) => Buffer.from(f.data, "base64")))) }).toEqual({ path, streamed: oracle });
      }
    });
    // `core.autocrlf=true` turns the line end into CRLF, and the smudge filter turns the letters into capitals.
    expect(filtered(r, oids[0], "c.flt").toString("utf8")).toBe("SMUDGE ME\r\n");
  });

  // Spec FR-026 (T086): Windows reaches these files through UNC paths, so a name that fails the Windows component rule (aux, a trailing dot) also refuses.
  W("path forms: a Linux name without an exact Windows form, aux, and a trailing dot refuse openFile and revealPath with path before any shell frame; Copy WSL path gives the Linux path", async (w) => {
    const { r, oids } = build(w, "names", { "a:b.txt": "c\n", aux: "x\n", "dot.": "d\n", "sub/x.txt": "x\n" }, {});
    await withTools(w, "t070-names", async (s) => {
      const v = await viewOf(s, r);
      await trusted(s, v, "open");
      const l = await listingOf(s, v, oids[0]);
      const source = (path: string) => ({ changesId: l.changesId, fileId: idOf(l, path) });
      const from = s.runner.frames.length;
      for (const path of ["a:b.txt", "aux", "dot."]) {
        expect({ path, ...outcome(await call(s, v, "openFile", { source: source(path), version: "working", verb: "open" })) }).toMatchObject({ path, code: "WORKBENCH_UNAVAILABLE", result: { reason: "path" } });
        expect({ path, ...outcome(await call(s, v, "revealPath", { source: source(path) })) }).toMatchObject({ path, code: "UNKNOWN_TARGET", result: { reason: "path" } });
      }
      expect(s.runner.frames.slice(from).filter((f) => f.type === "shellOpen" || f.type === "reveal")).toEqual([]);
    });
    expect(linuxPathOf(uncPath(w, `${r.dir}/sub/x.txt`))).toBe(`${r.dir}/sub/x.txt`);
    expect(linuxPathOf(`${uncPath(w, r.dir)}\\ab.txt`)).toBeNull();
  });
});
