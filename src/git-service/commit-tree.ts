// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 contract Δ3 `readTree` and `readTreeFile`, Δ5 bounds, Δ8 lifetime, data-model §4 to §6, plan.md D5.
// No read gate: no command of these reads loads the index (005 plan.md D2), as for 005 `readBlame`.

import { BLAME_FILE_BYTES, BLAME_FILE_LINES, COMMIT_CHANGES_RESULT_BYTES, FILE_TREE_RETAINED_RECORDS, STATUS_LISTING_BYTES, STATUS_LISTING_RECORDS } from "../contracts/limits";
import { compareNames } from "../contracts/tree-order";
import { blobSize, promisorFailure, treeHeader } from "./blame";
import { countLines } from "./blame-parser";
import { blameNumstatArgs, blobArgs, treeListArgs, type ObjectFormat } from "./commands";
import { b64, CLOSED, emptyTreeOf, fail, Stop, type InspectionOutcome, type InspectionTarget } from "./commit-changes";
import { parseNumstat } from "./diff-parser";
import { createCollector, exitKind, type Collector, type GitExit, type GitRunner } from "./git-runner";
import { encodedBytes, latin1, runRead, strictUtf8 } from "./read-steps";
import type { Trust } from "./trust";

export type TreeKind = "folder" | "file" | "executable" | "link" | "submodule";
type FolderReason = "STATUS_LISTING_BYTES" | "STATUS_LISTING_RECORDS" | "FILE_TREE_RETAINED_RECORDS" | "COMMIT_CHANGES_RESULT_BYTES";

// Data-model §4.2: one record of the folder listing. `record` is its index in Git's listing.
export interface TreeEntry {
  record: number;
  kind: TreeKind;
  name: Uint8Array;
  oid: string;
}

// Data-model §4.1. A limited folder holds no entries.
interface Folder {
  folderId: string;
  path: Uint8Array;
  entries: TreeEntry[];
  reason: FolderReason | null;
}

interface Tree {
  treeId: string;
  repositoryId: string;
  viewId: string;
  commit: string;
  objectFormat: ObjectFormat;
  folders: Map<string, Folder>;
  // The folder ID of each listed folder entry, by `<parent folderId>/<record>`.
  children: Map<string, string>;
  // Data-model §4: the retained records, the root entries included.
  records: number;
}

const NUL = 0x00;
const TAB = 0x09;
const SLASH = 0x2f;
// Data-model §4.2: the accepted mode and type pairs.
const KINDS: Readonly<Record<string, TreeKind>> = { "040000 tree": "folder", "100644 blob": "file", "100755 blob": "executable", "120000 blob": "link", "160000 commit": "submodule" };

const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;
const join = (folder: Uint8Array, name: Uint8Array) => (folder.length === 0 ? name.slice() : Buffer.concat([folder, Uint8Array.of(SLASH), name]));
// 005 FR-015: a submodule sorts as a folder.
const folderSide = (kind: TreeKind) => kind === "folder" || kind === "submodule";

// Contract Δ3 "Parse": `<mode> SP <type> SP <oid> TAB <name> NUL` (git-ls-tree(1) default format). Null for any other form.
export function parseTreeListing(raw: Uint8Array, objectFormat: ObjectFormat): TreeEntry[] | null {
  if (raw.length > 0 && raw[raw.length - 1] !== NUL) return null;
  const entries: TreeEntry[] = [];
  for (let at = 0; at < raw.length; ) {
    const end = raw.indexOf(NUL, at);
    const tab = raw.indexOf(TAB, at);
    if (tab < 0 || tab > end) return null;
    const header = treeHeader(latin1(raw.subarray(at, tab)), objectFormat, false);
    const name = raw.subarray(tab + 1, end);
    const kind = header === null ? undefined : KINDS[`${header.mode} ${header.type}`];
    if (kind === undefined || name.length === 0 || name.includes(SLASH)) return null;
    entries.push({ record: entries.length, kind, name: name.slice(), oid: header!.oid });
    at = end + 1;
  }
  return entries;
}

export interface CommitTreesOptions {
  runner: GitRunner;
  trust: Trust;
}

export function createCommitTrees({ runner, trust }: CommitTreesOptions) {
  // Contract Δ5 "Retained tree records": one tree per view.
  const byView = new Map<string, Tree>();
  const byId = new Map<string, Tree>();
  const drop = (viewId: string) => {
    const kept = byView.get(viewId);
    if (kept === undefined) return;
    byView.delete(viewId);
    byId.delete(kept.treeId);
  };

  async function step(t: InspectionTarget, args: string[], out: Collector, input?: Uint8Array): Promise<GitExit> {
    const s = await runRead(runner, t, args, out, input);
    if (t.signal.aborted) throw new Stop({ result: "canceled" });
    if ("refused" in s) throw fail(s.refused);
    if (s.exit.deadline !== undefined) throw new Stop({ result: "deadline" });
    if (s.exit.diagnosticLimit) throw fail("OUTPUT_LIMIT");
    if (exitKind(s.exit, "read", out) === "jobClosed") throw CLOSED;
    return s.exit;
  }
  const run = (t: InspectionTarget) => (args: string[], out: Collector, input?: Uint8Array) => step(t, args, out, input);

  // Plan.md D5 bounds 1 and 2: the bytes bound first, then the record count. A nonzero exit takes the 001 §7 missing-object rule.
  async function listing(t: InspectionTarget, oid: string, objectFormat: ObjectFormat): Promise<TreeEntry[] | "STATUS_LISTING_BYTES" | "STATUS_LISTING_RECORDS"> {
    let out: ReturnType<typeof createCollector> | null = createCollector({ maxBytes: STATUS_LISTING_BYTES });
    const exit = await step(t, treeListArgs(oid, objectFormat), out);
    // Contract §5: a reached bound stops the process, so its exit status proves nothing.
    if (out.limited) return "STATUS_LISTING_BYTES";
    if (exit.exitCode !== 0) return promisorFailure(runner, trust, t);
    const raw = out.take();
    out = null;
    let records = 0;
    for (let at = raw.indexOf(NUL); at >= 0; at = raw.indexOf(NUL, at + 1)) records++;
    if (records > STATUS_LISTING_RECORDS) return "STATUS_LISTING_RECORDS";
    const entries = parseTreeListing(raw, objectFormat);
    if (entries === null) throw fail("MALFORMED_GIT_OUTPUT");
    return entries;
  }

  // Data-model §4.1: the folder value. Folders first, then `compareNames` (005 FR-015). The record keeps its Git index.
  const folderValue = (f: Folder) => ({
    folderId: f.folderId,
    pathBytes: b64(f.path),
    entries: f.entries
      .toSorted((a, b) => Number(folderSide(b.kind)) - Number(folderSide(a.kind)) || compareNames(a.name, b.name))
      .map((e) => ({ record: e.record, kind: e.kind, nameBytes: b64(e.name) })),
    completeness: f.reason === null ? { state: "complete" } : { state: "limited", code: "OUTPUT_LIMIT", reason: f.reason, shown: 0 },
  });

  // One result: the encoded size so far and the folder values in path order (contract Δ3 "Bounds").
  interface Result {
    bytes: number;
    folders: ReturnType<typeof folderValue>[];
  }
  // The frame holds the largest `revealed` form, so the bound never depends on the reveal outcome.
  const newResult = (tree: Tree): Result => ({
    bytes: encodedBytes({ treeId: tree.treeId, oid: tree.commit, folders: [], revealed: { state: "limited", folderId: tree.treeId, record: STATUS_LISTING_RECORDS } }),
    folders: [],
  });

  // Adds one listed folder to `tree` and `result`, with bounds 3 and 4 of plan.md D5. A listed folder entry keeps its folder ID.
  function admit(tree: Tree, result: Result, listed: Awaited<ReturnType<typeof listing>>, path: Uint8Array, key: string | null): Folder {
    const old = key === null ? undefined : tree.folders.get(tree.children.get(key) ?? "");
    const kept = tree.records - (old?.entries.length ?? 0);
    const folder: Folder = { folderId: old?.folderId ?? crypto.randomUUID(), path, entries: [], reason: null };
    if (typeof listed === "string") folder.reason = listed;
    else if (kept + listed.length > FILE_TREE_RETAINED_RECORDS) folder.reason = "FILE_TREE_RETAINED_RECORDS";
    else folder.entries = listed;
    let value = folderValue(folder);
    let bytes = encodedBytes(value) + (result.folders.length === 0 ? 0 : 1);
    if (folder.reason === null && result.bytes + bytes > COMMIT_CHANGES_RESULT_BYTES) {
      folder.entries = [];
      folder.reason = "COMMIT_CHANGES_RESULT_BYTES";
      value = folderValue(folder);
      bytes = encodedBytes(value) + (result.folders.length === 0 ? 0 : 1);
    }
    result.bytes += bytes;
    result.folders.push(value);
    tree.records = kept + folder.entries.length;
    tree.folders.set(folder.folderId, folder);
    if (key !== null) tree.children.set(key, folder.folderId);
    return folder;
  }

  const outcome = (tree: Tree, result: Result, revealed?: object | "absent"): InspectionOutcome => {
    const value = { treeId: tree.treeId, oid: tree.commit, folders: result.folders, ...(revealed === undefined ? {} : { revealed }) };
    return result.folders.some((f) => f.completeness.state === "limited") ? { result: "limited", code: "OUTPUT_LIMIT", value } : { result: "succeeded", value };
  };

  // Contract Δ3 `readTree {viewId, oid, reveal?}`. The caller checked `reveal` by data-model §5 before this call.
  async function readTree(t: InspectionTarget, viewId: string, commit: string, reveal?: string): Promise<InspectionOutcome> {
    drop(viewId);
    try {
      const tree: Tree = { treeId: crypto.randomUUID(), repositoryId: t.workspace.repositoryId, viewId, commit, objectFormat: t.workspace.objectFormat, folders: new Map(), children: new Map(), records: 0 };
      const result = newResult(tree);
      let folder = admit(tree, result, await listing(t, commit, tree.objectFormat), new Uint8Array(), null);
      let revealed: object | "absent" | undefined;
      if (reveal !== undefined) {
        const parts = reveal.split("/").map((p) => new TextEncoder().encode(p));
        // Data-model §5: at most depth + 1 listings, the root and each component that is a folder.
        if (folder.reason !== null) revealed = { state: "limited", folderId: folder.folderId };
        for (let i = 0; revealed === undefined; i++) {
          const entry = folder.entries.find((e) => same(e.name, parts[i]!));
          const last = i === parts.length - 1;
          if (entry === undefined || (!last && entry.kind !== "folder")) revealed = "absent";
          else if (entry.kind !== "folder") revealed = { folderId: folder.folderId, record: entry.record };
          else {
            const child = admit(tree, result, await listing(t, entry.oid, tree.objectFormat), join(folder.path, entry.name), `${folder.folderId}/${entry.record}`);
            if (child.reason !== null) revealed = { state: "limited", folderId: child.folderId };
            else if (last) revealed = { folderId: folder.folderId, record: entry.record };
            folder = child;
          }
        }
      }
      if (t.signal.aborted) return { result: "canceled" };
      byView.set(viewId, tree);
      byId.set(tree.treeId, tree);
      return outcome(tree, result, revealed);
    } catch (error) {
      if (error instanceof Stop) return error.outcome;
      throw error;
    }
  }

  // Contract Δ3 `readTree {treeId, folderId, record}`. The caller checked that the record is a folder entry of a retained tree.
  async function readFolder(t: InspectionTarget, treeId: string, folderId: string, record: number): Promise<InspectionOutcome> {
    try {
      const tree = byId.get(treeId);
      const parent = tree?.folders.get(folderId);
      const entry = parent?.entries[record];
      if (tree === undefined || parent === undefined || entry?.kind !== "folder") return { result: "failed", code: "UNKNOWN_TARGET" };
      const listed = await listing(t, entry.oid, tree.objectFormat);
      if (t.signal.aborted) return { result: "canceled" };
      // Contract Δ8: a view release or a new tree of the view during the listing dropped this tree.
      if (byId.get(treeId) !== tree) return { result: "failed", code: "UNKNOWN_TARGET" };
      const result = newResult(tree);
      admit(tree, result, listed, join(parent.path, entry.name), `${folderId}/${record}`);
      return outcome(tree, result);
    } catch (error) {
      if (error instanceof Stop) return error.outcome;
      throw error;
    }
  }

  // The retained entry `record` of `folderId`, with its commit and path. Null for an unknown tree, folder, or record (contract Δ8).
  function entryOf(repositoryId: string, treeId: string, folderId: string, record: number): { commit: string; path: Uint8Array; entry: TreeEntry } | null {
    const tree = byId.get(treeId);
    const folder = tree?.folders.get(folderId);
    const entry = folder?.entries[record];
    if (tree === undefined || tree.repositoryId !== repositoryId || folder === undefined || entry === undefined) return null;
    return { commit: tree.commit, path: join(folder.path, entry.name), entry };
  }

  // Contract Δ3 `readTreeFile`: size, binary, read, in this order. Data-model §6.
  async function readTreeFile(t: InspectionTarget, target: { commit: string; path: Uint8Array; entry: TreeEntry }): Promise<InspectionOutcome> {
    const { commit, path, entry } = target;
    const fmt = t.workspace.objectFormat;
    const done = (rest: object): InspectionOutcome => ({ result: "succeeded", value: { commit, pathBytes: b64(path), kind: entry.kind, ...rest } });
    try {
      if (entry.kind === "submodule") return done({ reason: "submodule" });
      // An argv item is text, so a path that is no valid UTF-8 gets the 001 reason `path` before any Git process.
      let text: string;
      try {
        text = strictUtf8.decode(path);
      } catch {
        return done({ reason: "path" });
      }
      const size = await blobSize(run(t), entry.oid, fmt);
      if (size === "missing") return await promisorFailure(runner, trust, t);
      if (size > BLAME_FILE_BYTES) return done({ reason: "size" });
      // A link shows its target as text, so it skips the binary step.
      if (entry.kind !== "link") {
        const emptyTree = await emptyTreeOf(run(t), fmt);
        const numstat = createCollector({ maxBytes: STATUS_LISTING_BYTES });
        const exit = await step(t, blameNumstatArgs(emptyTree, commit, fmt, text), numstat);
        if (numstat.limited) throw fail("MALFORMED_GIT_OUTPUT");
        if (exit.exitCode !== 0) return await promisorFailure(runner, trust, t);
        const binary = parseNumstat(numstat.take(), path, null);
        if (!binary.ok) throw fail("MALFORMED_GIT_OUTPUT");
        if (binary.binary) return done({ reason: "binary" });
      }
      const content = createCollector({ maxBytes: BLAME_FILE_BYTES });
      const exit = await step(t, blobArgs(entry.oid, fmt), content);
      if (content.limited) throw fail("MALFORMED_GIT_OUTPUT");
      if (exit.exitCode !== 0) return await promisorFailure(runner, trust, t);
      const bytes = content.take();
      if (bytes.length !== size) throw fail("MALFORMED_GIT_OUTPUT");
      const lines = countLines(bytes);
      if (lines > BLAME_FILE_LINES) return done({ reason: "lines" });
      if (t.signal.aborted) return { result: "canceled" };
      return done({ content: b64(bytes), lines });
    } catch (error) {
      if (error instanceof Stop) return error.outcome;
      throw error;
    }
  }

  return {
    readTree,
    readFolder,
    readTreeFile,
    entry: entryOf,
    // Contract Δ8: a new tree or a view release drops the tree of that view.
    dropView: drop,
    release(repositoryId: string): void {
      for (const [viewId, tree] of byView) if (tree.repositoryId === repositoryId) drop(viewId);
    },
  };
}

export type CommitTrees = ReturnType<typeof createCommitTrees>;
