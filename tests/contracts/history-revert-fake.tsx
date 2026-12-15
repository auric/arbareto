// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 012 T031 to T033: a Workbench mount with the History dock of one commit, for the History revert keys, menus, and modals.
// The caller registers the DOM and mocks PatchView (PatchDouble) and PatchPool before it loads this module. Based on inspection-workbench.tsx.

import { act } from "react";
import type { WorkspaceSnapshot } from "../../src/contracts/envelope";
import type { OnProgress } from "../../src/frontend/bridge";
import { contractChecked, fixtureId } from "./bridge-contract";
import { latinKeyCode } from "./key-codes";

const { createRoot } = await import("react-dom/client");
const { ChangesPaneMount, ComparisonViewMount, HistoryViewMount, Workbench } = await import("../../src/frontend/app/Workbench");

type Call = { operation: string; args: unknown[]; resolve(response: unknown): void };
export const HEAD = "1".repeat(40);
export const PARENT = "2".repeat(40);
export const TOKEN = fixtureId(0x8e0);
export const PATCH_ID = fixtureId(0x8e1);
const OIDS = [HEAD, PARENT];
const REGISTRATION = { repositoryId: crypto.randomUUID(), generation: 1, worktreeKey: "a".repeat(64) };
export const succeeded = (result: unknown) => ({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "succeeded", repositoryGeneration: 1, result });
export const failed = (code: string, result?: unknown) => ({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "failed", code, repositoryGeneration: 1, ...(result === undefined ? {} : { result }) });
export const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
export const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
const NO_POLL = { setInterval: () => 0, clearInterval: () => {}, setTimeout: (run: () => void, ms: number) => setTimeout(run, ms), clearTimeout: (id: unknown) => clearTimeout(id as number) };
const HISTORY_CALLS = new Set(["openHistory", "loadHistory", "readHistoryRows", "searchHistory", "closeHistory"]);
// Two hunks: line ordinals 1 to 5 in hunk 0 (" a", "-b", "+B", "+C", " d"), and 1 to 3 in hunk 1.
export const PATCH = ["diff --git a/src/a.txt b/src/a.txt", "index 1..2 100644", "--- a/src/a.txt", "+++ b/src/a.txt", "@@ -1,4 +1,5 @@", " a", "-b", "+B", "+C", " d", " e", "@@ -10,2 +11,3 @@", " x", "+y", " z", ""].join("\n");

/** `bytes`: raw path bytes that replace the UTF-8 form of `path`, for a name that is no valid UTF-8. */
export type FileSpec = { path: string; status?: "added" | "deleted" | "modified" | "renamed" | "type-changed"; kind?: "file" | "link" | "submodule"; oldPath?: string; bytes?: number[] };
// Tree order: docs/c.txt, src/a.txt, src/b.txt.
export const FILES: FileSpec[] = [{ path: "src/a.txt" }, { path: "src/b.txt" }, { path: "docs/c.txt" }];

export function snapshot(fields: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot {
  return {
    generation: 1,
    snapshotId: crypto.randomUUID(),
    readKind: "full",
    identity: { worktreeRoot: "C:\\repo", gitDirectory: "C:\\repo\\.git", commonDirectory: "C:\\repo\\.git", indexPath: "C:\\repo\\.git\\index", objectFormat: "sha1", refFormat: "files" },
    head: { state: "branch", target: "refs/heads/main", oid: HEAD },
    operationState: "normal",
    bisect: "none",
    recoveryState: "ready",
    completeness: { state: "complete" },
    hunkEligibility: { eligible: true },
    location: { kind: "native" },
    submoduleNotice: { count: 0, paths: [], filter: "applied" },
    entryCount: 0,
    entries: [],
    cursor: null,
    ...fields,
  };
}

export type MountOptions = { files?: FileSpec[]; patch?: string; fileFields?: (fileId: number, payload: Record<string, unknown>) => Record<string, unknown>; parents?: string[]; workspace?: WorkspaceSnapshot | "hold"; changesCompleteness?: Record<string, unknown> };

/** Mounts the Workbench, opens History, and selects HEAD. Without `workspace: "hold"`, the first status read gives `workspace` or an empty snapshot. */
export async function mountHistory(options: MountOptions = {}) {
  const files = options.files ?? FILES;
  const parents = options.parents ?? [PARENT];
  const calls: Call[] = [];
  const answered = new WeakSet<object>();
  const bridge = new Proxy({}, { get: (_, name) => (...args: unknown[]) => new Promise((resolve) => calls.push({ operation: String(name), args, resolve })) });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const checked = contractChecked(bridge);
  const restored = Promise.resolve(succeeded(REGISTRATION));
  await act(async () =>
    root.render(<Workbench bridge={checked as never} restored={restored as never} session={0} ChangesPane={ChangesPaneMount} ComparisonView={ComparisonViewMount} HistoryView={HistoryViewMount} clock={NO_POLL} />),
  );
  await settle();
  let changesId = "";
  async function serve() {
    const person = { name: "A", email: "a@example.invalid" };
    for (let round = 0; round < 20; round++) {
      const open = calls.filter((c) => !answered.has(c) && (HISTORY_CALLS.has(c.operation) || c.operation === "readCommitChanges" || c.operation === "readCommitFile"));
      if (open.length === 0) return;
      for (const call of open) {
        answered.add(call);
        const payload = call.args[1] as Record<string, unknown> & { at?: Record<string, unknown>; count?: number; text?: string };
        let result: unknown = {};
        if (call.operation === "openHistory")
          result = { viewId: crypto.randomUUID(), scope: payload.scope, generation: 1, head: { state: "branch", target: "refs/heads/main", oid: HEAD }, startCount: 1, refsDigest: "0".repeat(64), shallow: false };
        else if (call.operation === "loadHistory") result = { rows: OIDS.length, complete: true };
        else if (call.operation === "readHistoryRows") {
          const at = payload.at!;
          const first = "row" in at ? (at.row as number) : "oid" in at ? OIDS.indexOf(at.oid as string) : OIDS.length - 1;
          const row = (i: number) => ({
            index: i,
            oid: OIDS[i]!,
            parents: i + 1 < OIDS.length ? [OIDS[i + 1]!] : [],
            cell: { node: 0, color: 0, merge: false, limited: false, segments: [], marks: i + 1 < OIDS.length ? [] : ["root"] },
            labels: [],
            checkout: i === 0,
            ...(payload.text === "none" ? {} : { subject: `Commit ${i}`, author: person, date: 1_700_000_000, encoding: null, invalidUtf8: false }),
            ...(payload.text === "details" ? { body: "", bodyCut: false, committer: person, committerDate: 1_700_000_000, children: [] } : {}),
          });
          const rows = first < 0 || first >= OIDS.length ? [] : Array.from({ length: Math.min(payload.count!, OIDS.length - first) }, (_, k) => row(first + k));
          const counts = { rowCount: OIDS.length, lanes: 1, complete: true, bytes: 1024 };
          result = rows.length === 0 ? { target: "none", ...counts } : { target: "found", rows, cut: false, ...counts };
        } else if (call.operation === "readCommitChanges") {
          changesId = fixtureId(0x6000 + calls.length);
          result = {
            changesId,
            viewId: payload.viewId,
            oid: payload.oid,
            parents,
            // A root commit compares with the empty tree (contract `EmptyTreeBase`).
            base: parents.length === 0 ? { kind: "empty-tree", oid: "4b825dc642cb6eb9a060e54bf8d69288fbee4904" } : { kind: "parent", index: payload.parent, oid: parents[payload.parent as number] },
            files: files.map((f, fileId) => ({ fileId, status: f.status ?? "modified", pathBytes: f.bytes === undefined ? b64(f.path) : Buffer.from(f.bytes).toString("base64"), kind: f.kind ?? "file", ...(f.oldPath === undefined ? {} : { oldPathBytes: b64(f.oldPath) }) })),
            completeness: options.changesCompleteness ?? { state: "complete" },
          };
        } else if (call.operation === "readCommitFile") {
          const fileId = payload.fileId as number;
          result = { changesId: payload.changesId, fileId, patchId: PATCH_ID, facts: {}, binary: false, patch: b64(options.patch ?? PATCH), completeness: { state: "complete" }, ...options.fileFields?.(fileId, payload) };
        }
        (call.args[2] as OnProgress | undefined)?.({ requestId: "r", operationId: fixtureId(0x7000 + calls.indexOf(call)), state: "accepted", counters: {} } as never);
        await act(async () => call.resolve(succeeded(result)));
      }
      await settle();
    }
    throw new Error("the inspection calls did not settle");
  }
  await serve();
  const first = calls.find((c) => c.operation === "readWorkspace")!;
  const shown = options.workspace === undefined || options.workspace === "hold" ? snapshot() : options.workspace;
  async function resolveWorkspace() {
    answered.add(first);
    await act(async () => first.resolve(succeeded(shown)));
    await settle();
    await serve();
  }
  if (options.workspace !== "hold") await resolveWorkspace();
  const option = document.querySelector<HTMLElement>(`section[aria-label="History"] [role="option"][data-row-id="${HEAD}"]`)!;
  await act(async () => option.click());
  await settle();
  await serve();
  return {
    calls,
    serve,
    snapshot: shown,
    resolveWorkspace,
    changesId: () => changesId,
    /** The last call of `operation` that is not answered yet. */
    pending: (operation: string) => calls.filter((c) => c.operation === operation && !answered.has(c)).at(-1),
    sent: (operation: string) => calls.filter((c) => c.operation === operation),
    async answer(call: Call | undefined, response: unknown) {
      if (call === undefined) throw new Error("no pending call");
      answered.add(call);
      await act(async () => call.resolve(response));
      await settle();
    },
    async unmount() {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
export type Mounted = Awaited<ReturnType<typeof mountHistory>>;

export const files = () => document.querySelector<HTMLElement>('[data-slot="changed-files"] [role="tree"]')!;
export const historyDiff = () => document.querySelector<HTMLElement>('[data-slot="history-diff"]')!;
export const historyBody = () => historyDiff().querySelector<HTMLElement>('[data-slot="diff-body"]')!;
/** A row of the History file list by the name before its first comma. */
export function row(name: string): HTMLElement {
  const found = [...files().querySelectorAll<HTMLElement>('[role="treeitem"]')].filter((i) => i.getAttribute("aria-label") === name || i.getAttribute("aria-label")?.startsWith(`${name}, `));
  if (found.length !== 1) throw new Error(`expected one row "${name}", found ${found.length}`);
  return found[0]!;
}
export const marked = () => [...files().querySelectorAll<HTMLElement>('[role="treeitem"][aria-selected="true"]')].map((i) => i.getAttribute("aria-label")!.split(", ")[0]);
export async function key(target: Element, k: string, init: KeyboardEventInit = {}) {
  let event: KeyboardEvent | null = null;
  await act(async () => {
    event = new KeyboardEvent("keydown", { key: k, code: k, keyCode: latinKeyCode(k), bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
  });
  await settle();
  return event as unknown as KeyboardEvent;
}
export async function clickWith(target: HTMLElement, init: MouseEventInit = {}) {
  await act(async () => void target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init })));
  await settle();
}
/** The status bar and the status area lines (feature 008 REVERT_UNAVAILABLE opens the area). */
export const statusBar = () => `${document.querySelector("footer")?.textContent ?? ""} ${document.querySelector('section[data-slot="status-area"]')?.textContent ?? ""}`;
export const alertDialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
export const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
export const menuItems = () => [...(menu()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
export const itemText = (item: HTMLElement) => item.querySelector("span")?.textContent ?? item.textContent ?? "";

// Feature 012 data-model §7 plans.
const paths = (list: string[]) => ({ count: list.length, paths: list.slice(0, 20).map(b64) });
export const filesPlan = (list: string[], fields: Record<string, unknown> = {}) => ({ commit: HEAD, base: PARENT, parent: null, outside: false, ...paths(list), added: 0, deleted: 0, renamed: 0, unchanged: 0, ...fields });
export const resetPlan = (list: string[], fields: Record<string, unknown> = {}) => ({ commit: HEAD, base: PARENT, parent: null, outside: false, ...paths(list), added: 0, renamed: 0, local: paths([]), later: paths([]), ...fields });
export const resetCommitPlan = (list: string[], fields: Record<string, unknown> = {}) => ({ commit: HEAD, base: PARENT, parent: null, outside: false, ...paths(list), deleted: 0, renamed: 0, unchanged: 0, local: paths([]), ...fields });
export const linesPlan = (lines: number | null, fields: Record<string, unknown> = {}) => ({ commit: HEAD, base: PARENT, parent: null, outside: false, fileBytes: b64("src/a.txt"), lines, ...fields });
export const pathsOf = paths;
export const reviewed = (action: string, plan: unknown) => succeeded({ action, plan, workbenchToken: TOKEN });
const NONE = { reverted: 0, "unstaged-only": 0, "not-changed": 0, "changed-outside": 0, "not-started": 0 };
export const runResult = (action: string, counts: Partial<typeof NONE>, list: unknown[] = []) => ({ action, counts: { ...NONE, ...counts }, files: list, foldersCreated: [], index: "published" });
