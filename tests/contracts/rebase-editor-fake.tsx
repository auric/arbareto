// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach } from "bun:test";
import { act } from "react";
import { RebaseRange, RendererEnvelope, type RebaseRowAction } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import type { RebaseEditorProps, StartPayload } from "../../src/frontend/rebase/RebaseEditor";
import { oid, settle, text } from "./sync-fake";

// The mount helper of the rebase editor tests (feature 023, tasks.md T019, T023, T033, T037, T041).

printOrigin("../../src/frontend/rebase/RebaseEditor.tsx", import.meta.dir);
printOrigin("../../src/contracts/rebase-todo.ts", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { RebaseEditor } = await import("../../src/frontend/rebase/RebaseEditor");

/** True when the contract accepts the payload in a `reviewWorkbench` request. */
export const accepts = (payload: StartPayload) =>
  RendererEnvelope.safeParse({ version: 1, sessionId: crypto.randomUUID(), requestId: crypto.randomUUID(), operation: "reviewWorkbench", repositoryId: crypto.randomUUID(), repositoryGeneration: 1, payload }).success;

/** Short IDs differ in the first characters. */
export const id = (n: number) => n.toString(16).padStart(4, "0").repeat(10);
export const short = (n: number) => id(n).slice(0, 12);
type Commit = RebaseRange["commits"][number];
export const commit = (n: number, over: Partial<Commit> = {}): Commit => ({ oid: id(n), parents: [oid(n)], title: `Title ${n}`, author: { name: `Author ${n}`, email: "a@example.invalid" }, message: `Title ${n}\n\nBody ${n}\n`, messageCut: false, invalidUtf8: false, ...over });
/** Each fixture range passes the contract schema. */
export const range = (over: Partial<RebaseRange> = {}, count = 5): RebaseRange =>
  RebaseRange.parse({
    head: { branch: "refs/heads/topic", oid: id(count) },
    base: oid(1),
    commits: Array.from({ length: count }, (_, i) => commit(i + 1)),
    merges: 0,
    published: { count: 0, ids: [] },
    forceNote: null,
    otherBranches: [],
    clean: true,
    autoSquash: null,
    autosquashOrder: Array.from({ length: count }, (_, i) => ({ oid: id(i + 1), action: "pick" })),
    digest: "a".repeat(64),
    ...over,
  });
export const order = (...rows: [number, RebaseRowAction][]) => rows.map(([n, action]) => ({ oid: id(n), action }));

const roots: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of roots.splice(0)) await unmount();
  document.body.replaceChildren();
});

export async function mount(first: RebaseRange | RebaseEditorProps["state"] = range(), over: Partial<RebaseEditorProps> = {}) {
  const started: StartPayload[] = [];
  const events: string[] = [];
  const edits: boolean[] = [];
  const opener = document.body.appendChild(document.createElement("button"));
  opener.focus();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  let props: RebaseEditorProps = {
    branch: "topic",
    base: { oid: oid(1), title: "Base" },
    state: "kind" in first ? first : { kind: "ready", range: first },
    running: false,
    stale: false,
    failure: null,
    blockedReason: null,
    operationRunning: false,
    rowHeight: 26,
    generation: 1,
    onEdited: (edited) => void edits.push(edited),
    textScale: 1,
    // A payload outside the contract is missing here, so each start test fails on it.
    onStart: (payload) => void (accepts(payload) && started.push(payload)),
    onReload: () => void events.push("reload"),
    onClose: () => {
      events.push("close");
      root.render(null);
    },
    opener,
    ...over,
  };
  const update = async (next: Partial<RebaseEditorProps> = {}) => {
    props = { ...props, ...next };
    await act(async () => root.render(<RebaseEditor {...props} />));
    await settle();
  };
  await update();
  roots.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  return { started, events, edits, opener, update, unmount: () => act(async () => root.unmount()) };
}

/** happy-dom has no layout. Gives each element a height and a box at the top of the page, and returns the restore function. */
export function sizeList(height: number): () => void {
  const proto = HTMLElement.prototype;
  const box = proto.getBoundingClientRect;
  const saved = (["offsetHeight", "clientHeight"] as const).map((key) => [key, Object.getOwnPropertyDescriptor(proto, key)] as const);
  for (const [key] of saved) Object.defineProperty(proto, key, { configurable: true, get: () => height });
  proto.getBoundingClientRect = () => new DOMRect(0, 0, 400, height);
  return () => {
    proto.getBoundingClientRect = box;
    for (const [key, descriptor] of saved) descriptor === undefined ? Reflect.deleteProperty(proto, key) : Object.defineProperty(proto, key, descriptor);
  };
}

export const list = () => document.querySelector<HTMLElement>('[role="listbox"]')!;
export const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
export const option = (n: number) => document.querySelector<HTMLElement>(`[data-oid="${id(n)}"]`)!;
/** `<number>:<action>` of each row, in list order. */
export const rows = () => options().map((o) => `${Number.parseInt(o.dataset.oid!.slice(0, 4), 16)}:${o.dataset.action}`);
/** The number of the row that `aria-activedescendant` names. The list must hold the focus. */
export function focused(): number | null {
  if (document.activeElement !== list()) return null;
  const at = document.getElementById(list().getAttribute("aria-activedescendant")!);
  return at === null ? null : Number.parseInt(at.dataset.oid!.slice(0, 4), 16);
}
export const slot = (name: string) => document.querySelector<HTMLElement>(`[data-slot="${name}"]`);
export const slotText = (name: string) => (slot(name) === null ? null : text(slot(name)!));
export const live = () => slotText("rebase-live");
export const reasons = () => [...slot("rebase-reasons")!.children].map((e) => text(e));
export const field = () => document.querySelector<HTMLTextAreaElement>("textarea");
export const off = (element: Element) => element.getAttribute("aria-disabled") === "true" || element.hasAttribute("data-disabled");
export const checkbox = (label: string) => [...document.querySelectorAll("label")].find((l) => text(l) === label)!.querySelector("input")!;
export const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
export async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field()!, value);
    field()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
