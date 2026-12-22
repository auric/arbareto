// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { FileTree, TreeFile } from "../../contracts/envelope";
import type { BlameUnavailableReason } from "../../contracts/errors";
import { repoPathRefusal } from "../../contracts/repo-path";
import type { BridgeResponse, createBridge } from "../bridge";
import type { BlameRequest, Inspection } from "./history-view";

// Feature 014 plan.md D5 "File tree" and "Renderer after a failed tree read", data-model §4 to §8, spec FR-023 to FR-030.

export type TreeBridge = Pick<ReturnType<typeof createBridge>, "readTree" | "readTreeFile" | "cancel">;
type WireFolder = FileTree["folders"][number];
export type TreeKind = WireFolder["entries"][number]["kind"];
/** The wire entry. Plan.md C3: only shown rows and the selection decode `nameBytes` (`nameOf`, `displayOf`). */
export type TreeEntry = WireFolder["entries"][number];
export type TreeFolder = { folderId: string; pathBytes: Uint8Array; entries: readonly TreeEntry[]; limited: boolean };
/** `code` null: a `succeeded` response with a result of unknown form (feature 004 plan.md D15 "Malformed result"). */
export type TreeFailure = { code: string | null; remedy?: { text: string } };
/** Plan.md D9 texts above the tree. `path` is the display text of the path. */
export type TreeNotice = { kind: "missing" | "stopped" | "revealLimit" | "reloaded"; path: string };
/** The selected entry (data-model §8 `treeSelection`). `blameReason`: a Blame result of this selection wins over the content read (spec Edge Cases). */
export type TreeSelection = { key: string; folderId: string; record: number; kind: TreeKind; pathBytes: Uint8Array; display: string; blameReason: BlameUnavailableReason | null };
export type TreeFileRead = { key: string } & ({ state: "loading" } | { state: "loaded"; result: TreeFile } | ({ state: "failed" } & TreeFailure));
export type CommitTreeState = {
  commit: { viewId: string; oid: string } | null;
  /** The shown tree. Null while a `readTree {viewId, oid}` is pending, except after a Refresh with the same commit: the older tree then stays until the new one answers, but its `treeId` is void (data-model §8). */
  tree: { treeId: string; root: string } | null;
  status: "idle" | "loading" | "loaded" | "failed";
  failure: TreeFailure | null;
  folders: ReadonlyMap<string, TreeFolder>;
  /** The listed folder of each folder entry, by entry key. */
  children: ReadonlyMap<string, string>;
  expanded: ReadonlySet<string>;
  folderFailures: ReadonlyMap<string, TreeFailure>;
  selection: TreeSelection | null;
  /** The row that the tree must scroll to and focus. `seq` changes with each request. */
  focus: { key: string; seq: number } | null;
  notice: TreeNotice | null;
  file: TreeFileRead | null;
  /** Data-model §8 `changesTab`. It stays when the selected commit changes. */
  tab: "changed" | "tree";
  /** Feature 026 plan.md D5: the line that the content marks for a search match, by entry key. A user selection ends it. */
  mark: { key: string; line: number } | null;
};

const SLASH = 0x2f;
// `ignoreBOM` keeps a leading U+FEFF, which is part of the name.
const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const lossy = new TextDecoder("utf-8", { ignoreBOM: true });
export function bytesOf(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
export const displayOf = (bytes: Uint8Array) => lossy.decode(bytes);
/** The shown text of an entry name. */
export const nameOf = (entry: TreeEntry) => displayOf(bytesOf(entry.nameBytes));
export const entryKey = (folderId: string, record: number) => `${folderId}:${record}`;
export const noteKey = (folderId: string) => `note:${folderId}`;
const join = (folder: Uint8Array, name: Uint8Array) => {
  if (folder.length === 0) return name;
  const out = new Uint8Array(folder.length + 1 + name.length);
  out.set(folder);
  out[folder.length] = SLASH;
  out.set(name, folder.length + 1);
  return out;
};
export const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

/** The text of bytes, or null when they are no valid UTF-8 (feature 014 spec FR-005). */
export function strictText(bytes: Uint8Array): string | null {
  try {
    return strict.decode(bytes);
  } catch {
    return null;
  }
}

/** Data-model §8: the `reveal` of a path, or null when the bytes are no valid UTF-8 or `repoPathRefusal` refuses them. */
export function revealOf(path: Uint8Array): string | null {
  const text = strictText(path);
  return text !== null && repoPathRefusal(text) === null ? text : null;
}

const isTree = (value: unknown): value is FileTree => typeof value === "object" && value !== null && typeof (value as FileTree).treeId === "string" && Array.isArray((value as FileTree).folders);
type Listed = BridgeResponse & { result: FileTree };
const isListed = (response: BridgeResponse): response is Listed => (response.state === "succeeded" || response.state === "limited") && isTree(response.result) && response.result.folders.length > 0;
const isTreeFile = (value: unknown): value is TreeFile => typeof value === "object" && value !== null && typeof (value as TreeFile).kind === "string" && typeof (value as TreeFile).pathBytes === "string";
const failureOf = (response: BridgeResponse): TreeFailure => {
  const remedy = (response.result as { remedy?: { text?: unknown } } | undefined)?.remedy;
  return { code: response.state === "succeeded" ? null : (response.code ?? response.state), ...(response.code === "OBJECT_MISSING" && typeof remedy?.text === "string" ? { remedy: { text: remedy.text } } : {}) };
};
const folderOf = (f: WireFolder): TreeFolder => ({
  folderId: f.folderId,
  pathBytes: bytesOf(f.pathBytes),
  entries: f.entries,
  limited: f.completeness.state === "limited",
});

const INITIAL: CommitTreeState = { commit: null, tree: null, status: "idle", failure: null, folders: new Map(), children: new Map(), expanded: new Set(), folderFailures: new Map(), selection: null, focus: null, notice: null, file: null, tab: "changed", mark: null };

/** The File tree of the selected commit of one repository. `readsSettled` resolves when no workspace read is in flight (requests.ts). */
export function createCommitTree(bridge: TreeBridge, target: () => { repositoryId: string; repositoryGeneration: number }, readsSettled: () => Promise<void> = () => Promise.resolve()) {
  let state: CommitTreeState = INITIAL;
  const listeners = new Set<() => void>();
  const set = (next: Partial<CommitTreeState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  let focusSeq = 0;
  // Spec FR-028: a focus request moves the focus once. A tree that mounts again on the same commit keeps the focus where it is (plan.md D5).
  let focusTaken = 0;
  // The path of the pending or failed `readTree {viewId, oid}`. The selection is void then. A loaded tree and `reset` clear it.
  let loadingPath: Uint8Array | null = null;
  // Spec FR-025 (tasks.md T074): the path the user chose last, by T or by a tree selection. It stays the reveal target after an `absent` reveal. A closed File tree tab, a "Reveal limit" result, and `reset` end it.
  let tPath: Uint8Array | null = null;
  // Tasks.md T074: true from a closed File tree tab until the next `open` or `select`. No path is the reveal target then, also not the selection.
  let tabClosed = false;
  // Each `readTree {viewId, oid}` gets a new number. Only the newest one is current (plan.md D5).
  let loadSeq = 0;
  let loadOperation: string | null = null;
  let fileOperation: string | null = null;
  // Spec FR-030: true from a reload until a load that is not a reload. A second UNKNOWN_TARGET then fails.
  let reloadedTree = false;
  // The folder IDs of the current tree, by the retained folder ID. Null: the retained IDs are those of the current tree. A listing record is the same in each tree of one commit.
  let wire: Map<string, string> | null = null;
  // The pending `readTree` of `keep`.
  let kept: Promise<void> = Promise.resolve();
  const cancel = (operationId: string | null) => void (operationId === null ? undefined : bridge.cancel({ operationId }));

  /** The path of the current selection, as bytes. While a load is pending or after it failed, the path that load reveals. Else the path of the last T request, or null. Null after a closed File tree tab. */
  const currentPath = () => (tabClosed ? null : (state.selection?.pathBytes ?? loadingPath ?? tPath));

  /** Sends one `readTree {viewId, oid}`. Null: a newer load or `reset` replaced it. */
  async function request(mine: number, viewId: string, oid: string, reveal: string | null): Promise<BridgeResponse | null> {
    const send = () =>
      bridge.readTree(target(), { viewId, oid, ...(reveal === null ? {} : { reveal }) }, (event) => {
        if (mine === loadSeq) loadOperation = event.operationId;
      });
    let response = await send();
    if (mine !== loadSeq) return null;
    // Feature 001 contract §9 rule: REPOSITORY_CHANGED sends one new request with the current generation. A second one fails (spec FR-030).
    if (response.code === "REPOSITORY_CHANGED") {
      await readsSettled();
      if (mine !== loadSeq) return null;
      response = await send();
      if (mine !== loadSeq) return null;
    }
    loadOperation = null;
    return response;
  }

  /** As `shownChanges` for the Changed files tab: after a Refresh with the same commit, the shown tree stays until its new tree has loaded, and its keys stay after that. */
  async function keep(viewId: string, oid: string) {
    const mine = ++loadSeq;
    reloadedTree = false;
    cancel(loadOperation);
    loadOperation = null;
    const ids = (wire = new Map<string, string>());
    set({ commit: { viewId, oid } });
    kept = request(mine, viewId, oid, null).then((response) => {
      if (response === null) return;
      if (isListed(response)) {
        ids.set(state.tree!.root, response.result.folders[0]!.folderId);
        return set({ tree: { treeId: response.result.treeId, root: state.tree!.root } });
      }
      loadingPath = currentPath();
      set({ ...INITIAL, tab: state.tab, commit: { viewId, oid }, status: "failed", failure: failureOf(response) });
    });
    // The older tree is void, so a content read that has no result starts again.
    const { file, selection } = state;
    if (file !== null && file.state !== "loaded" && selection !== null) void readFile(file.key, selection.folderId, selection.record);
    await kept;
  }

  /** The ID of a retained folder in the current tree. It lists the folder there first when needed. A response: that listing failed. Null: a newer load replaced the tree. */
  async function wireOf(folderId: string, seq: number): Promise<string | BridgeResponse | null> {
    await kept;
    if (seq !== loadSeq || state.tree === null) return null;
    const known = knownId(folderId);
    if (known !== undefined) return known;
    const { folder, entry } = entryAt([...state.children].find(([, id]) => id === folderId)![0])!;
    const parent = await wireOf(folder.folderId, seq);
    if (typeof parent !== "string") return parent;
    const response = await bridge.readTree(target(), { treeId: state.tree.treeId, folderId: parent, record: entry.record });
    if (seq !== loadSeq) return null;
    if (!isListed(response)) return response;
    const id = response.result.folders[0]!.folderId;
    wire?.set(folderId, id);
    return id;
  }
  const knownId = (folderId: string) => (wire === null ? folderId : wire.get(folderId));

  /**
   * Plan.md D5: a new `readTree {viewId, oid}`. `path` undefined keeps the shown tree of the same commit, else it reveals the current path. Null reveals nothing.
   * `focus`: only T moves the focus to the revealed entry (plan.md D5). A commit change and a reload keep the focus where it is.
   */
  async function open(viewId: string, oid: string, path?: Uint8Array | null, { reloaded = false, focus = false, line }: { reloaded?: boolean; focus?: boolean; line?: number } = {}) {
    if (path === undefined) {
      if (state.commit?.oid === oid && state.tree !== null && state.status === "loaded") return keep(viewId, oid);
      path = currentPath();
    }
    const mine = ++loadSeq;
    wire = null;
    tabClosed = false;
    loadingPath = path;
    if (focus) tPath = path;
    reloadedTree = reloaded;
    cancel(loadOperation);
    loadOperation = null;
    cancel(fileOperation);
    fileOperation = null;
    const reveal = path === null ? null : revealOf(path);
    // Data-model §8: a path that cannot be a `reveal` loads the root and shows "Path missing".
    const unsent: TreeNotice | null = path !== null && reveal === null ? { kind: "missing", path: displayOf(path) } : null;
    set({ ...INITIAL, tab: state.tab, commit: { viewId, oid }, status: "loading" });
    const response = await request(mine, viewId, oid, reveal);
    if (response === null) return;
    const result = response.result;
    if (response.code === "OUTPUT_LIMIT" && (result as { reason?: unknown } | undefined)?.reason === "FILE_TREE_REVEAL_DEPTH") {
      // Plan.md D5: the root without a `reveal`, then the "Reveal limit" text. The chain ends there.
      // The limit depends on the path depth only, so no later commit can reveal this path.
      tPath = null;
      await open(viewId, oid, null, { focus, reloaded });
      if (loadSeq === mine + 1 && state.status === "loaded" && reveal !== null) set({ notice: { kind: "revealLimit", path: reveal } });
      return;
    }
    if ((response.state !== "succeeded" && response.state !== "limited") || !isTree(result)) return set({ status: "failed", failure: failureOf(response) });
    install(result, unsent ?? (reloaded ? { kind: "reloaded", path: "" } : null), reveal, focus);
    const shown = state.selection;
    if (line !== undefined && shown !== null && shown.kind !== "folder" && path !== null && sameBytes(shown.pathBytes, path)) set({ mark: { key: shown.key, line } });
  }

  /** Adds the listed folders. The first folder is the parent of the second, and so on, as a reveal lists them (data-model §5). */
  function addFolders(folders: Map<string, TreeFolder>, children: Map<string, string>, listed: readonly TreeFolder[], parentKey: string | null) {
    let parent: TreeFolder | null = null;
    for (const folder of listed) {
      folders.set(folder.folderId, folder);
      const entry = parent?.entries.find((e) => e.kind === "folder" && sameBytes(join(parent!.pathBytes, bytesOf(e.nameBytes)), folder.pathBytes));
      const key = parent !== null && entry !== undefined ? entryKey(parent.folderId, entry.record) : parentKey;
      if (key !== null) children.set(key, folder.folderId);
      parent = folder;
      parentKey = null;
    }
  }

  function install(result: FileTree, notice: TreeNotice | null, reveal: string | null, focus: boolean) {
    loadingPath = null;
    const listed = result.folders.map(folderOf);
    const root = listed[0]!;
    const folders = new Map<string, TreeFolder>();
    const children = new Map<string, string>();
    addFolders(folders, children, listed, null);
    // The reveal expands every listed folder below the root: each one is a folder of the path.
    const expanded = new Set([...children.keys()]);
    set({ tree: { treeId: result.treeId, root: root.folderId }, status: "loaded", folders, children, expanded, notice });
    const revealed = result.revealed;
    if (revealed === undefined) return;
    if (revealed === "absent") return set({ notice: { kind: "missing", path: reveal ?? "" } });
    if ("state" in revealed) {
      if (revealed.folderId === root.folderId) return focus ? set({ focus: { key: noteKey(root.folderId), seq: ++focusSeq } }) : undefined;
      const key = [...children].find(([, id]) => id === revealed.folderId)?.[0];
      if (key !== undefined) choose(key, focus);
      return set({ notice: { kind: "stopped", path: reveal ?? "" } });
    }
    choose(entryKey(revealed.folderId, revealed.record), focus);
  }

  /** The folder and entry of an entry key, or null. */
  function entryAt(key: string): { folder: TreeFolder; entry: TreeEntry } | null {
    const at = key.lastIndexOf(":");
    const folder = state.folders.get(key.slice(0, at));
    const record = Number(key.slice(at + 1));
    const entry = folder?.entries.find((e) => e.record === record);
    return folder === undefined || entry === undefined ? null : { folder, entry };
  }

  /** Selects an entry. A file entry reads its content at once (spec FR-007, FR-026). `focus` scrolls to it and focuses it. */
  function choose(key: string, focus = false) {
    const found = entryAt(key);
    if (found === null) return;
    const { folder, entry } = found;
    const pathBytes = join(folder.pathBytes, bytesOf(entry.nameBytes));
    set({ selection: { key, folderId: folder.folderId, record: entry.record, kind: entry.kind, pathBytes, display: displayOf(pathBytes), blameReason: null }, ...(focus ? { focus: { key, seq: ++focusSeq } } : {}) });
    if (entry.kind === "folder") {
      cancel(fileOperation);
      fileOperation = null;
      return set({ file: null });
    }
    void readFile(key, folder.folderId, entry.record);
  }

  async function readFile(key: string, folderId: string, record: number) {
    if (state.tree === null) return;
    const seq = loadSeq;
    cancel(fileOperation);
    fileOperation = null;
    const loading: TreeFileRead = { key, state: "loading" };
    set({ file: loading });
    const id = knownId(folderId) ?? (await wireOf(folderId, seq));
    if (id === null || state.file !== loading) return;
    const response =
      typeof id !== "string" ? id
      : await bridge.readTreeFile(target(), { treeId: state.tree.treeId, folderId: id, record }, (event) => {
          if (state.file === loading) fileOperation = event.operationId;
          else cancel(event.operationId);
        });
    if (state.file !== loading) return;
    fileOperation = null;
    if (response.code === "UNKNOWN_TARGET") return lost();
    if ((response.state === "succeeded" || response.state === "limited") && isTreeFile(response.result)) return set({ file: { key, state: "loaded", result: response.result } });
    set({ file: { key, state: "failed", ...failureOf(response) } });
  }

  /** Plan.md D5: `UNKNOWN_TARGET` inside the current tree while no `readTree {viewId, oid}` is pending. A second one after the reload fails, so no loop starts. */
  function lost() {
    const commit = state.commit;
    if (commit === null || state.tree === null) return;
    if (reloadedTree) return set({ status: "failed", failure: { code: "UNKNOWN_TARGET" } });
    void open(commit.viewId, commit.oid, currentPath(), { reloaded: true });
  }

  /** Right and Left on a folder entry (spec FR-028). A folder loads once, when it opens first (spec FR-023). */
  async function toggle(key: string, open?: boolean) {
    const expand = open ?? !state.expanded.has(key);
    if (!expand) {
      const expanded = new Set(state.expanded);
      expanded.delete(key);
      return set({ expanded });
    }
    if (state.children.has(key)) return set({ expanded: new Set(state.expanded).add(key) });
    const seq = loadSeq;
    const found = entryAt(key);
    // Data-model: a folder ID is unique only inside its tree, so the load number is part of the key.
    const read = `${seq} ${key}`;
    if (state.tree === null || found === null || found.entry.kind !== "folder" || pending.has(read)) return;
    pending.add(read);
    const id = knownId(found.folder.folderId) ?? (await wireOf(found.folder.folderId, seq));
    const response = typeof id !== "string" ? id : await bridge.readTree(target(), { treeId: state.tree.treeId, folderId: id, record: found.entry.record });
    pending.delete(read);
    if (response === null || seq !== loadSeq) return;
    if (response.code === "UNKNOWN_TARGET") return lost();
    const result = response.result;
    const folderFailures = new Map(state.folderFailures);
    if ((response.state === "succeeded" || response.state === "limited") && isTree(result) && result.treeId === state.tree.treeId && result.folders.length > 0) {
      for (const f of result.folders) wire?.set(f.folderId, f.folderId);
      const folders = new Map(state.folders);
      const children = new Map(state.children);
      addFolders(folders, children, result.folders.map(folderOf), key);
      folderFailures.delete(key);
      return set({ folders, children, folderFailures, expanded: new Set(state.expanded).add(key) });
    }
    folderFailures.set(key, failureOf(response));
    set({ folderFailures, expanded: new Set(state.expanded).add(key) });
  }
  const pending = new Set<string>();

  /** Spec FR-027: Blame of the selected entry with the `BlameTreeFile` source. A refusal of this run stays until the user selects the entry again. */
  async function blame(inspection: Pick<Inspection, "openBlame" | "subscribe" | "getState">, line?: number) {
    const selection = state.selection;
    const commit = state.commit;
    if (selection === null || state.tree === null || commit === null || selection.kind === "folder") return;
    const folderId = knownId(selection.folderId) ?? (await wireOf(selection.folderId, loadSeq));
    if (folderId === null || state.selection !== selection) return;
    if (typeof folderId !== "string") return folderId.code === "UNKNOWN_TARGET" ? lost() : set({ file: { key: selection.key, state: "failed", ...failureOf(folderId) } });
    const request: BlameRequest = { source: { treeId: state.tree.treeId, folderId, record: selection.record }, path: selection.display, oid: commit.oid };
    inspection.openBlame(request, line);
    const stop = inspection.subscribe(() => {
      const run = inspection.getState().blame;
      if (run?.request !== request) return stop();
      if (run.run.state === "running") return;
      stop();
      if (run.run.state === "refused" && state.selection === selection) set({ selection: { ...selection, blameReason: run.run.reason } });
    });
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    open,
    toggle,
    /** A user selection of a tree entry. Its path becomes the reveal target (tasks.md T074). */
    select(key: string) {
      tabClosed = false;
      set({ mark: null });
      choose(key);
      if (state.selection?.key === key) tPath = state.selection.pathBytes;
    },
    setTab(tab: CommitTreeState["tab"]) {
      if (tab !== "tree") {
        tPath = null;
        tabClosed = true;
      }
      set({ tab });
    },
    /** True once for each `focus.seq`. The caller then moves the focus. */
    takeFocus(seq: number) {
      if (seq <= focusTaken) return false;
      focusTaken = seq;
      return true;
    },
    blame,
    /** Another repository, a service restart, or a closed view: every retained ID is void. */
    reset() {
      loadSeq++;
      cancel(loadOperation);
      cancel(fileOperation);
      loadOperation = fileOperation = null;
      loadingPath = tPath = null;
      reloadedTree = false;
      set(INITIAL);
    },
  };
}
export type CommitTree = ReturnType<typeof createCommitTree>;
