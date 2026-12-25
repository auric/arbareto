// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// A Workbench bridge double for the feature 003 sync tests. The read operations answer from `world`; every other operation waits until the test answers it.
// The results follow contract Δ3 and data-model §1 to §10. The double invents no field.

import { expect } from "bun:test";
import type { Clock } from "../../src/frontend/state/requests";
import { act } from "react";
import type { WorkspaceSnapshot } from "../../src/contracts/envelope";
import { contractChecked, fixtureId } from "./bridge-contract";
import { stubLayout } from "./history-fake";
import { latinKeyCode } from "./key-codes";

export const oid = (n: number) => n.toString(16).padStart(40, "0");
export const REGISTRATION = { repositoryId: fixtureId(1), generation: 1, worktreeKey: "a".repeat(64) };
export const succeeded = (result: unknown, fields: Record<string, unknown> = {}) => ({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "succeeded", repositoryGeneration: 1, result, ...fields });

type Head = WorkspaceSnapshot["head"];
type Track = { state: "none" } | { state: "gone" } | { state: "counts"; ahead: number; behind: number };
export type World = {
  head: Head;
  operationState: WorkspaceSnapshot["operationState"];
  /** Feature 017 contract Δ4: a stopped cherry-pick of several commits. */
  sequence?: true;
  entries: WorkspaceSnapshot["entries"];
  /** History commits, newest first. Row 0 is the checkout. */
  oids: string[];
  /** Local branches: name, objectId, upstream (full name), upstream objectId, track, current. */
  branches: { name: string; objectId: string; upstream: string | null; upstreamObjectId: string | null; track: Track; current: boolean }[];
  /** `refs/remotes/<name>` entries of `readRefs`. */
  remotes: { name: string; objectId: string }[];
  refsDigest: string;
  /** Feature 010: the parents of a history commit by object ID. A commit without an entry has the next commit as its only parent. */
  parents?: Record<string, string[]>;
  /** Feature 011: the history rows also label the `remotes` entries at their object IDs. */
  remoteLabels?: boolean;
  defaultPullAction: "pull" | "pull-merge" | "pull-rebase" | "fetch" | "fetch-all";
  /** Overrides of the automatic answers. `undefined` keeps the call pending. */
  answers: Record<string, ((args: unknown[]) => unknown) | undefined>;
};

export function createWorld(fields: Partial<World> = {}): World {
  const head = oid(1);
  return {
    head: { state: "branch", target: "refs/heads/main", oid: head },
    operationState: "normal",
    entries: [],
    oids: [head, oid(2), oid(3)],
    branches: [{ name: "main", objectId: head, upstream: "refs/remotes/origin/main", upstreamObjectId: oid(9), track: { state: "counts", ahead: 2, behind: 3 }, current: true }],
    remotes: [{ name: "origin/main", objectId: oid(9) }],
    refsDigest: "d".repeat(64),
    defaultPullAction: "pull",
    answers: {},
    ...fields,
  };
}

export function snapshot(world: World): WorkspaceSnapshot {
  return {
    generation: 1,
    snapshotId: crypto.randomUUID(),
    readKind: "full",
    identity: { worktreeRoot: "C:\\repo", gitDirectory: "C:\\repo\\.git", commonDirectory: "C:\\repo\\.git", indexPath: "C:\\repo\\.git\\index", objectFormat: "sha1", refFormat: "files" },
    head: world.head,
    operationState: world.operationState,
    ...(world.sequence === undefined ? {} : { sequence: world.sequence }),
    bisect: "none",
    recoveryState: "ready",
    completeness: { state: "complete" },
    hunkEligibility: { eligible: true },
    location: { kind: "native" },
    submoduleNotice: { count: 0, paths: [], filter: "applied" },
    entryCount: world.entries.length,
    entries: world.entries,
    cursor: null,
  } as WorkspaceSnapshot;
}

const refEntry = (kind: "branch" | "remote", name: string, objectId: string, upstream: string | null = null) => ({
  kind,
  name,
  invalidUtf8: false,
  objectId,
  objectType: "commit",
  peeledId: null,
  peeledType: null,
  symref: null,
  upstream,
  upstreamPresent: upstream !== null,
  commitId: objectId,
});

/** Contract §3 `RefList` (feature 002 Δ3 `refsDigest`). */
export function refList(world: World) {
  const current = world.branches.find((b) => b.current) ?? null;
  return {
    generation: 1,
    refs: [...world.branches.map((b) => refEntry("branch", b.name, b.objectId, b.upstream)), ...world.remotes.map((r) => refEntry("remote", r.name, r.objectId))],
    refsDigest: world.refsDigest,
    current: current === null ? null : { name: current.name, objectId: current.objectId },
    completeness: { state: "complete" },
  };
}

/** Data-model §1 `readTracking` entries. */
export function trackingList(world: World) {
  return { entries: world.branches.map((b) => ({ name: b.name, invalidUtf8: false, objectId: b.objectId, upstream: b.upstream, upstreamObjectId: b.upstreamObjectId, track: b.track, current: b.current })) };
}

/** Data-model §10 `readSyncSettings`. Feature 006 contract Δ12 adds `spelling`. Feature 027 contract Δ2 adds `backgroundFetch`. */
export const settings = (defaultPullAction: World["defaultPullAction"]) => ({
  sshClient: "git",
  defaultPullAction,
  switchChoice: "keep",
  plinkPath: null,
  programs: [],
  remoteKeyFiles: [],
  defaultCloneFolder: null,
  lastCloneParent: null,
  spelling: { enabled: true, languages: ["en"] },
  backgroundFetch: { enabled: false, minutes: 15, remotes: "default", available: true },
});

// Feature 002 contract Δ3: a linear history of `world.oids` with the checkout at row 0.
export function history(world: World, operation: string, args: unknown[]): unknown {
  const oids = world.oids;
  const person = { name: "A", email: "a@example.invalid" };
  const payload = (args[1] ?? {}) as { scope?: string; at?: Record<string, unknown>; count?: number; text?: string };
  const viewRow = (i: number, text: string) => ({
    index: i,
    oid: oids[i]!,
    parents: world.parents?.[oids[i]!] ?? (i + 1 < oids.length ? [oids[i + 1]!] : []),
    cell: { node: 0, color: 0, merge: false, limited: false, segments: [], marks: i + 1 < oids.length ? [] : ["root"] },
    labels: [
      ...world.branches.filter((b) => b.objectId === oids[i]).map((b) => ({ kind: "branch", name: b.name, invalidUtf8: false })),
      ...(world.remoteLabels ? world.remotes.filter((r) => r.objectId === oids[i]).map((r) => ({ kind: "remote", name: r.name, invalidUtf8: false })) : []),
    ],
    checkout: i === 0,
    ...(text === "none" ? {} : { subject: `Commit ${i}`, author: person, date: 1_700_000_000, encoding: null, invalidUtf8: false }),
    ...(text === "details" ? { body: "", bodyCut: false, committer: person, committerDate: 1_700_000_000, children: i > 0 ? [oids[i - 1]!] : [] } : {}),
  });
  const counts = { rowCount: oids.length, lanes: 1, complete: true, bytes: 1024 };
  if (operation === "openHistory") return succeeded({ viewId: crypto.randomUUID(), scope: payload.scope, generation: 1, head: world.head, startCount: 1, refsDigest: world.refsDigest, shallow: false });
  if (operation === "loadHistory") return succeeded({ rows: oids.length, complete: true });
  if (operation === "closeHistory") return succeeded({});
  const at = payload.at!;
  const first = "row" in at ? (at.row as number) : "oid" in at ? oids.indexOf(at.oid as string) : oids.length - 1;
  const rows = first < 0 || first >= oids.length ? [] : Array.from({ length: Math.min(payload.count!, oids.length - first) }, (_, k) => viewRow(first + k, payload.text!));
  return succeeded(rows.length === 0 ? { target: "none", ...counts } : { target: "found", rows, cut: false, ...counts });
}

export type Call = { operation: string; args: unknown[]; resolve(response: unknown): void; done: boolean };

/** The bridge double. Reads answer after one macrotask, so React sees them as ordinary async results. */
export function createSyncBridge(world: World) {
  const calls: Call[] = [];
  const auto: Record<string, (args: unknown[]) => unknown> = {
    readWorkspace: () => succeeded(snapshot(world)),
    readRefs: () => succeeded(refList(world)),
    readTracking: () => succeeded(trackingList(world)),
    // Feature 020 contract Δ7: the commit menu reads it at each open.
    readFixupTarget: () => succeeded({ contained: true }),
    readSyncSettings: () => succeeded(settings(world.defaultPullAction)),
    openHistory: (args) => history(world, "openHistory", args),
    loadHistory: (args) => history(world, "loadHistory", args),
    readHistoryRows: (args) => history(world, "readHistoryRows", args),
    closeHistory: (args) => history(world, "closeHistory", args),
  };
  const bridge = contractChecked(new Proxy(
    {},
    {
      get: (_, name) =>
        (...args: unknown[]) =>
          new Promise((resolve) => {
            const operation = String(name);
            const call: Call = { operation, args, done: false, resolve: (response) => ((call.done = true), resolve(response)) };
            calls.push(call);
            const answer = operation in world.answers ? world.answers[operation] : auto[operation];
            if (answer !== undefined) setTimeout(() => call.resolve(answer(args)), 0);
          }),
    },
  ));
  return {
    bridge,
    calls,
    /** The operation names in call order. */
    names: () => calls.map((c) => c.operation),
    count: (operation: string) => calls.filter((c) => c.operation === operation).length,
    /** The newest call of `operation` that has no answer yet. */
    pending: (operation: string) => calls.findLast((c) => c.operation === operation && !c.done),
  };
}

// The change poll never fires, so a test that counts reads sees only the reads it starts.
export const NO_POLL = { setInterval: () => 0, clearInterval: () => {}, setTimeout: (run: () => void, ms: number) => setTimeout(run, ms), clearTimeout: (id: unknown) => clearTimeout(id as number) };

type WorkbenchModule = typeof import("../../src/frontend/app/Workbench");
const unmounts: (() => Promise<void>)[] = [];
/** Unmounts every Workbench of `mountWorkbench`. Call it in `afterEach`. */
export async function unmountAll() {
  for (const unmount of unmounts.splice(0)) await unmount();
  localStorage.clear();
}

/** Mounts the Workbench with a restored registration of `world`. The caller registers the DOM and imports the module first. */
// `rerender` renders the same Workbench again with changed props, such as a feature 027 `backgroundFetch` event or a new `session`.
type MountProps = { environment?: Parameters<WorkbenchModule["Workbench"]>[0]["environment"]; textScale?: number; clock?: Clock; backgroundFetch?: unknown; session?: number; drafts?: Parameters<WorkbenchModule["Workbench"]>[0]["drafts"] };
export async function mountWorkbench(module: WorkbenchModule, world: World, HistoryView: WorkbenchModule["HistoryViewMount"] = module.HistoryViewMount, props: MountProps = {}) {
  const { createRoot } = await import("react-dom/client");
  const double = createSyncBridge(world);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const restored = Promise.resolve(succeeded(REGISTRATION));
  let current = props;
  const render = () =>
    root.render(
      <module.Workbench
        bridge={double.bridge as never}
        restored={restored as never}
        ChangesPane={module.ChangesPaneMount}
        ComparisonView={module.ComparisonViewMount}
        HistoryView={HistoryView}
        clock={NO_POLL}
        {...current}
      />,
    );
  await act(async () => render());
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await settle();
  await settle();
  const rerender = async (next: MountProps) => {
    current = { ...current, ...next };
    await act(async () => render());
    await settle();
  };
  return Object.assign(double, { rerender });
}

/**
 * Loads the `lazy()` views of the Workbench and mounts it once. A test file awaits it at its top level, after `registerDom()` and its `mock.module()` calls.
 * On a busy computer the first mount takes seconds, and a lazy view can load later than `settle()` waits. Inside a case, both count against the case limit.
 */
export async function warmWorkbench(module: WorkbenchModule) {
  await Promise.all([
    import("../../src/frontend/changes/PatchPool"),
    import("../../src/frontend/changes/PatchView"),
    import("../../src/frontend/settings/SettingsView"),
    import("../../src/frontend/about/AboutMount"),
  ]);
  const restoreLayout = stubLayout(800);
  try {
    await mountWorkbench(module, createWorld());
  } finally {
    await unmountAll();
    restoreLayout();
  }
}

// Lets the responses settle, React commit, and the next animation frame run.
export const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 30))));

export async function answer(call: Call | undefined, response: unknown) {
  if (call === undefined) throw new Error("no pending call");
  await act(async () => call.resolve(response));
  await settle();
}

export const text = (element: Element = document.body) => (element.textContent ?? "").replace(/\s+/g, " ").trim();
export async function click(element: Element) {
  await act(async () => (element as HTMLElement).click());
  await settle();
}
export async function press(target: Element | Window, key: string, init: KeyboardEventInit = {}) {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, keyCode: latinKeyCode(key), bubbles: true, cancelable: true, ...init }));
    target.dispatchEvent(new KeyboardEvent("keyup", { key, code: key, keyCode: latinKeyCode(key), bubbles: true, cancelable: true, ...init }));
  });
  await settle();
}
// The Chromium focus rules that happy-dom does not apply. happy-dom focuses a plain `div` and keeps focus inside a newly hidden ancestor.
// Headless Edge 155 (2026-10-22) refused `focus()` on a `display: contents` box, under `visibility: hidden`, and under `inert`.
// The tests load no Tailwind CSS, so the `hidden` class (`display: none`) counts by its name. happy-dom computes the inline `display` and the inherited `visibility`.
const TABBABLE = 'input:not([disabled]), button:not([disabled]), textarea, [tabindex="0"]';
export function expectChromiumFocus(element: Element | null) {
  expect(element === null || element === document.body).toBe(false);
  expect(element!.matches(TABBABLE) || element!.hasAttribute("tabindex")).toBe(true);
  expect(element!.closest("[hidden], [inert], .hidden")).toBeNull();
  expect(getComputedStyle(element!).visibility).not.toBe("hidden");
  expect(getComputedStyle(element!).display).not.toBe("contents");
  for (let e: Element | null = element; e !== null; e = e.parentElement) expect(getComputedStyle(e).display).not.toBe("none");
}
/** A button by its accessible name: `aria-label`, else its text. */
export function buttons(label: string, from: ParentNode = document): HTMLElement[] {
  return [...from.querySelectorAll<HTMLElement>("button")].filter((b) => (b.getAttribute("aria-label") ?? text(b)) === label);
}
export function button(label: string, from: ParentNode = document): HTMLElement {
  const found = buttons(label, from);
  if (found.length !== 1) throw new Error(`expected one button "${label}", found ${found.length}: ${[...from.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? text(b)).join(" | ")}`);
  return found[0]!;
}
/** The text of a menu item without its key column and its inline reason (plan D16). */
export function itemLabel(item: Element): string {
  const copy = item.cloneNode(true) as Element;
  for (const key of copy.querySelectorAll('[data-slot$="shortcut"], [data-slot="menu-reason"]')) key.remove();
  return text(copy);
}
/** An open menu item by its label text. */
export function menuItem(label: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')].filter((e) => itemLabel(e) === label);
  if (found.length !== 1) throw new Error(`expected one menu item "${label}", found ${found.length}`);
  return found[0]!;
}
/** Base UI opens a tooltip only when its trigger matches `:focus-visible`. */
export async function keyboardFocus(element: HTMLElement) {
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", code: "Tab", bubbles: true }));
    element.focus();
  });
  await settle();
}
/** Gives the listbox of an open switcher popover a height and a scroll offset, so TanStack Virtual sees a viewport. Returns the restore function. */
export function sizeSwitcherList(height: number): () => void {
  const proto = HTMLElement.prototype;
  const keys = ["offsetHeight", "clientHeight", "scrollTop"] as const;
  const saved = keys.map((key) => [key, Object.getOwnPropertyDescriptor(proto, key)] as const);
  const base = (key: (typeof keys)[number]) => saved.find(([k]) => k === key)![1];
  const tops = new WeakMap<Element, number>();
  const sized = (e: Element) => e.getAttribute("role") === "listbox" && e.closest('[data-slot="popover-content"]') !== null;
  for (const key of ["offsetHeight", "clientHeight"] as const)
    Object.defineProperty(proto, key, { configurable: true, get: function (this: Element) { return sized(this) ? height : (base(key)?.get?.call(this) ?? 0); } });
  Object.defineProperty(proto, "scrollTop", {
    configurable: true,
    get: function (this: Element) { return sized(this) ? (tops.get(this) ?? 0) : (base("scrollTop")?.get?.call(this) ?? 0); },
    set: function (this: Element, value: number) { if (sized(this)) tops.set(this, Math.max(0, value)); else base("scrollTop")?.set?.call(this, value); },
  });
  return () => {
    for (const [key, descriptor] of saved) {
      if (descriptor === undefined) delete (proto as unknown as Record<string, unknown>)[key];
      else Object.defineProperty(proto, key, descriptor);
    }
  };
}
export const tooltipText = () => document.querySelector('[data-slot="tooltip-content"]')?.textContent ?? null;
/** Hovers `element` with a mouse past the Base UI Tooltip `OPEN_DELAY` of 600 ms (tooltip/utils/constants.mjs), reads the tooltip lines, and leaves. Null: no tooltip opened. */
export async function hoverTooltip(element: Element): Promise<string[] | null> {
  await act(async () => {
    element.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
    element.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    element.dispatchEvent(new MouseEvent("mouseenter"));
    element.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
  });
  await act(async () => void (await new Promise((done) => setTimeout(done, 700))));
  const tip = document.querySelector('[data-slot="tooltip-content"]:not([data-ending-style])');
  const spans = tip === null ? [] : [...tip.querySelectorAll(":scope > span")];
  const lines = tip === null ? null : spans.length > 0 ? spans.map((s) => text(s)) : [text(tip)];
  await act(async () => {
    element.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
    element.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
    element.dispatchEvent(new MouseEvent("mouseleave"));
  });
  await settle();
  return lines;
}
