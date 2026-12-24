// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T041 (spec US4, FR-035, SC-009): `readTree`, `readTreeFile`, and `readBlame` `BlameTreeFile` in a repository of the distro of `ARBARETO_WSL_DISTRO`. `Local: WSL`, alone.
// The service runs on the `tests/git/bun-runner.ts` shell double, which runs the real wrapper of `src/contracts/wsl-process.json`. Each fixture is one `fast-import` stream of the distro Git, so the modes are exact.
// Oracles: the distro Git `ls-tree -z`, `cat-file blob`, and `blame --porcelain`. A partial clone takes only `--no-lazy-fetch` reads, so it stays partial.
// Control: map `100755 blob` to `file` in `lsTreeOracle`; the root listing comparison must fail on `run.sh`.

import { describe, expect } from "bun:test";
import { compareNames } from "../../src/contracts/tree-order";
import { OBJECT_MISSING_REMEDY } from "../../src/git-service/status";
import { printOrigin } from "../origin";
import { sha256 } from "../git/git-oracle";
import { fiModes, gitOut, gitRun, importStream } from "../git/remote-fixtures";
import type { Service } from "../git/service-harness";
import { hostOf, open, type Repo, request, useWorkbenchWsl, W, withWsl } from "./workbench-wsl-harness";
import type { WslHost } from "./wsl-host";

for (const module of ["commit-tree", "blame", "commands"]) printOrigin(`../../src/git-service/${module}.ts`, import.meta.dir);
printOrigin("../../src/contracts/repo-path.ts", import.meta.dir);
printOrigin("./file-tree-wsl.test.ts", import.meta.dir);
useWorkbenchWsl();

const OFF = { ignoreWhitespace: false, detectMoves: false, detectCopies: false, ignoreList: true };

interface Entry {
  record: number;
  kind: string;
  nameBytes: string;
}
interface Folder {
  folderId: string;
  pathBytes: string;
  entries: Entry[];
  completeness: { state: string };
}
interface Tree {
  treeId: string;
  oid: string;
  folders: Folder[];
}
interface TreeFile {
  commit: string;
  pathBytes: string;
  kind: string;
  content?: string;
  reason?: string;
  oid?: string;
}
interface Blamed {
  groups: { commit: number; finalStart: number; count: number }[];
  commits: { oid: string }[];
}
type At = { treeId: string; folderId: string; record: number };

const b64 = (bytes: Uint8Array | string) => Buffer.from(bytes).toString("base64");

// ---- The distro fixture: base, then tip on main ----

type ModeEntry = [mode: string, content: string];
// `sub\b` is one Linux file name beside the folder file `sub/b` with other bytes (contract Δ3 "Path names").
const BASE: Record<string, ModeEntry> = {
  "a.txt": ["100644", "alpha\n"],
  "run.sh": ["100755", "#!/bin/sh\necho run\n"],
  lnk: ["120000", "a.txt"],
  "d/in.txt": ["100644", "in\n"],
  "sub\\b": ["100644", "backslash 1\nline 2\n"],
  "sub/b": ["100644", "slash 1\n"],
  lib: ["160000", "1".repeat(40)],
};
const TIP: Record<string, ModeEntry> = { "a.txt": ["100644", "alpha 2\n"], "sub\\b": ["100644", "backslash 1\nline 2 changed\n"] };

let builds = 0;
function build(w: WslHost, name: string): { r: Repo; base: string; tip: string } {
  const h = hostOf(w);
  const r: Repo = { w, h, dir: `${h.root}/t041-${name}-${++builds}` };
  gitRun(h, h.root, ["init", "-q", "-b", "main", "--", r.dir]);
  const marks = importStream(h, r.dir, [fiModes({ mark: 1, ref: "refs/heads/main", message: "base\n", entries: BASE }), fiModes({ mark: 2, ref: "refs/heads/main", message: "tip\n", from: 1, entries: TIP })]);
  gitRun(h, r.dir, ["reset", "-q", "--hard", "main"]);
  return { r, base: marks.get(1)!, tip: marks.get(2)! };
}

function cloneOf(source: Repo, name: string, filter: string): Repo {
  gitRun(source.h, source.dir, ["config", "uploadpack.allowFilter", "true"]);
  const dir = `${source.h.root}/t041-${name}-${++builds}`;
  gitRun(source.h, source.h.root, ["clone", "-q", "--no-local", `--filter=${filter}`, "--no-checkout", `file://${source.dir}`, dir]);
  return { ...source, dir };
}

// The distro Git `ls-tree -z` of `rev`, as test entries in Git order.
function lsTreeOracle(r: Repo, rev: string): { record: number; kind: string; name: Buffer }[] {
  const raw = gitRun(r.h, r.dir, ["--no-lazy-fetch", "ls-tree", "-z", rev]).stdout;
  const kinds: Record<string, string> = { "040000 tree": "folder", "100644 blob": "file", "100755 blob": "executable", "120000 blob": "link", "160000 commit": "submodule" };
  const out: { record: number; kind: string; name: Buffer }[] = [];
  for (let at = 0; at < raw.length; ) {
    const end = raw.indexOf(0, at);
    const tab = raw.indexOf(9, at);
    const [mode, type] = raw.subarray(at, tab).toString("latin1").split(" ");
    out.push({ record: out.length, kind: kinds[`${mode} ${type}`]!, name: raw.subarray(tab + 1, end) });
    at = end + 1;
  }
  return out;
}
const folderFirst = (kind: string) => kind === "folder" || kind === "submodule";
function expectListing(folder: Folder, oracle: { record: number; kind: string; name: Buffer }[], where: object): void {
  const sorted = oracle.toSorted((a, b) => Number(folderFirst(b.kind)) - Number(folderFirst(a.kind)) || compareNames(a.name, b.name));
  expect({ ...where, entries: folder.entries, completeness: folder.completeness }).toEqual({ ...where, entries: sorted.map((e) => ({ record: e.record, kind: e.kind, nameBytes: b64(e.name) })), completeness: { state: "complete" } });
}
const blobSha = (r: Repo, rev: string) => sha256(gitRun(r.h, r.dir, ["--no-lazy-fetch", "cat-file", "blob", rev]).stdout);
// git-cat-file(1) `-e`: exit 0 only when the object exists.
const present = (r: Repo, oid: string) => gitRun(r.h, r.dir, ["--no-lazy-fetch", "cat-file", "-e", oid], { allowExit: [0, 1, 128] }).exitCode === 0;

// git-blame(1) "THE PORCELAIN FORMAT": each line starts with a header `<40-hex oid> <orig line> <final line>[ <count>]`.
function blameOracle(r: Repo, rev: string, path: string): string[] {
  const out: string[] = [];
  for (const line of gitOut(r.h, r.dir, ["blame", "--porcelain", rev, "--", path]).split("\n")) {
    const m = /^([0-9a-f]{40}) \d+ (\d+)( \d+)?$/.exec(line);
    if (m) out[Number(m[2]) - 1] = m[1]!;
  }
  return out;
}
const perLine = (b: Blamed) => b.groups.flatMap((g) => Array.from({ length: g.count }, () => b.commits[g.commit]!.oid));

// ---- Service steps ----

interface Viewed {
  repositoryId: string;
  repositoryGeneration: number;
  viewId: string;
}
async function viewOf(s: Service, r: Repo): Promise<Viewed> {
  const { repositoryId, generation } = await open(s, r.w, r.dir);
  const opened = await request<{ viewId: string }>(s, "openHistory", { scope: "all" }, { repositoryId, repositoryGeneration: generation });
  expect({ state: opened.state, code: opened.code }).toEqual({ state: "succeeded", code: undefined });
  const loaded = await request(s, "loadHistory", { viewId: opened.result!.viewId, need: { end: true } }, { repositoryId });
  expect({ state: loaded.state, code: loaded.code }).toEqual({ state: "succeeded", code: undefined });
  return { repositoryId, repositoryGeneration: generation, viewId: opened.result!.viewId };
}
const envelope = (v: Viewed) => ({ repositoryId: v.repositoryId, repositoryGeneration: v.repositoryGeneration });
const readTree = (s: Service, v: Viewed, payload: object) => request<Tree>(s, "readTree", payload, envelope(v));
const readFile = (s: Service, v: Viewed, at: At) => request<TreeFile>(s, "readTreeFile", at, envelope(v));
const readBlame = (s: Service, v: Viewed, at: At) => request<Blamed>(s, "readBlame", { source: at, options: OFF }, envelope(v));
function entryAt(tree: Tree, folder: Folder, name: string): At {
  const e = folder.entries.find((x) => Buffer.from(x.nameBytes, "base64").equals(Buffer.from(name)));
  if (e === undefined) throw new Error(`${name} is not in the folder`);
  return { treeId: tree.treeId, folderId: folder.folderId, record: e.record };
}
const root = (tree: Tree) => tree.folders[0]!;
const outcome = (r: { state: string; code?: string; result?: unknown }) => ({ state: r.state, code: r.code, result: r.result });

describe("tree reads against the distro Git (SC-009)", () => {
  W("each root and folder listing equals the distro ls-tree -z; mode 100755 lists as executable; content equals cat-file blob; a link reads its target", (w) =>
    withWsl(w, "t041-tree", async (s) => {
      const { r, base, tip } = build(w, "tree");
      const v = await viewOf(s, r);
      for (const oid of [base, tip]) {
        const listed = await readTree(s, v, { viewId: v.viewId, oid });
        expect({ state: listed.state, code: listed.code, oid: listed.result?.oid }).toEqual({ state: "succeeded", code: undefined, oid });
        const tree = listed.result!;
        expectListing(root(tree), lsTreeOracle(r, oid), { oid, folder: "" });
        for (const name of ["d", "sub"]) {
          const sub = await readTree(s, v, entryAt(tree, root(tree), name));
          expect({ name, state: sub.state, path: Buffer.from(sub.result!.folders[0]!.pathBytes, "base64").toString() }).toEqual({ name, state: "succeeded", path: name });
          expectListing(sub.result!.folders[0]!, lsTreeOracle(r, `${oid}:${name}`), { oid, folder: name });
        }
      }
      expect(gitOut(r.h, r.dir, ["ls-tree", tip, "--", "run.sh"]).split(" ")[0]).toBe("100755");
      const tree = (await readTree(s, v, { viewId: v.viewId, oid: tip })).result!;
      for (const [name, kind] of [["a.txt", "file"], ["run.sh", "executable"], ["lnk", "link"], ["sub\\b", "file"]] as const) {
        const read = await readFile(s, v, entryAt(tree, root(tree), name));
        expect({ name, state: read.state, kind: read.result?.kind, commit: read.result?.commit, path: read.result?.pathBytes }).toEqual({ name, state: "succeeded", kind, commit: tip, path: b64(name) });
        expect({ name, sha: sha256(Buffer.from(read.result!.content!, "base64")) }).toEqual({ name, sha: blobSha(r, `${tip}:${name}`) });
      }
      expect(Buffer.from((await readFile(s, v, entryAt(tree, root(tree), "lnk"))).result!.content!, "base64").toString()).toBe("a.txt");
      const sub = await readFile(s, v, entryAt(tree, root(tree), "lib"));
      expect(outcome(sub)).toEqual({ state: "succeeded", code: undefined, result: { commit: tip, pathBytes: b64("lib"), kind: "submodule", reason: "submodule", oid: "1".repeat(40) } });
    }),
  );

  W("a name with a backslash (sub\\b) reads on the WSL route: readTreeFile gives its bytes, not sub/b, and BlameTreeFile equals the distro blame", (w) =>
    withWsl(w, "t041-backslash", async (s) => {
      const { r, base, tip } = build(w, "backslash");
      const v = await viewOf(s, r);
      const tree = (await readTree(s, v, { viewId: v.viewId, oid: tip })).result!;
      const at = entryAt(tree, root(tree), "sub\\b");
      const read = await readFile(s, v, at);
      expect({ state: read.state, sha: read.result?.content === undefined ? null : sha256(Buffer.from(read.result.content, "base64")) }).toEqual({ state: "succeeded", sha: blobSha(r, `${tip}:sub\\b`) });
      expect(blobSha(r, `${tip}:sub\\b`)).not.toBe(blobSha(r, `${tip}:sub/b`));
      const blamed = await readBlame(s, v, at);
      expect({ state: blamed.state, code: blamed.code }).toEqual({ state: "succeeded", code: undefined });
      const oracle = blameOracle(r, tip, "sub\\b");
      expect(perLine(blamed.result!)).toEqual(oracle);
      expect(oracle).toEqual([base, tip]);
    }),
  );

  W("a blobless clone: the listing of an old commit shows; a missing blob gives OBJECT_MISSING for the content and for BlameTreeFile, and nothing fetches", (w) =>
    withWsl(w, "t041-blobless", async (s) => {
      const source = build(w, "blobless-source");
      const clone = cloneOf(source.r, "blobless", "blob:none");
      const blob = gitOut(source.r.h, source.r.dir, ["rev-parse", `${source.base}:a.txt`]).trim();
      expect(present(clone, blob)).toBe(false);
      const v = await viewOf(s, clone);
      const listed = await readTree(s, v, { viewId: v.viewId, oid: source.base });
      expect({ state: listed.state, code: listed.code }).toEqual({ state: "succeeded", code: undefined });
      expectListing(root(listed.result!), lsTreeOracle(source.r, source.base), { clone: "blob:none" });
      const at = entryAt(listed.result!, root(listed.result!), "a.txt");
      const from = s.runner.calls.length;
      expect(outcome(await readFile(s, v, at))).toEqual({ state: "failed", code: "OBJECT_MISSING", result: { remedy: { text: OBJECT_MISSING_REMEDY } } });
      expect(outcome(await readBlame(s, v, at))).toEqual({ state: "failed", code: "OBJECT_MISSING", result: { remedy: { text: OBJECT_MISSING_REMEDY } } });
      const calls = s.runner.calls.slice(from);
      expect(calls.filter((c) => c.arguments.includes("cat-file") && c.arguments.includes("blob"))).toEqual([]);
      expect(calls.filter((c) => c.arguments.includes("ls-tree") && c.arguments.includes("-l"))).toEqual([]);
      expect(s.runner.calls.filter((c) => c.arguments.includes("fetch") || c.environmentPolicy === "network" || c.environmentPolicy === "remote")).toEqual([]);
      expect(present(clone, blob)).toBe(false);
    }),
  );

  W("a treeless clone: the listing of an old commit gives OBJECT_MISSING with the remedy, and nothing fetches", (w) =>
    withWsl(w, "t041-treeless", async (s) => {
      const source = build(w, "treeless-source");
      const clone = cloneOf(source.r, "treeless", "tree:0");
      const rootTree = gitOut(source.r.h, source.r.dir, ["rev-parse", `${source.base}^{tree}`]).trim();
      expect(present(clone, rootTree)).toBe(false);
      const v = await viewOf(s, clone);
      expect(outcome(await readTree(s, v, { viewId: v.viewId, oid: source.base }))).toEqual({ state: "failed", code: "OBJECT_MISSING", result: { remedy: { text: OBJECT_MISSING_REMEDY } } });
      expect(s.runner.calls.filter((c) => c.arguments.includes("fetch") || c.environmentPolicy === "network" || c.environmentPolicy === "remote")).toEqual([]);
      expect(present(clone, rootTree)).toBe(false);
    }),
  );
});
