// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 022 T019, T021, T023: a bridge double and contract-valid fixtures for `RemotesPage`. `ListRemotesResult` parses each view, so the double invents no field.
// The test file calls `registerDom()` before it calls `mountPage`.

import { expect } from "bun:test";
import { act, type ComponentType, type ReactNode } from "react";
import { ListRemotesResult } from "../../src/contracts/envelope";
import type { RemotesBridge, RemotesPageProps } from "../../src/frontend/settings/RemotesPage";
import type { StatusOperation } from "../../src/frontend/status/OperationStatus";
import { contractChecked, fixtureId } from "./bridge-contract";
import { settle, succeeded, type Call } from "./sync-fake";

export const TARGET = { repositoryId: fixtureId(1), repositoryGeneration: 1 };
export const WORKTREE_KEY = "a".repeat(64);
/** Spec SC-002: the sign-in data that no DOM text, attribute, or status text may hold. */
export const SECRET = "secret";
export const RAW_URL = `https://user:${SECRET}@example.invalid/r.git`;

const fingerprint = (n: number) => n.toString(16).padStart(64, "0");
type Url = { text: string; hasUserInfo: boolean; helper: string | null; scope: string };
export const url = (text: string, fields: Partial<Url> = {}): Url => ({ text, hasUserInfo: false, helper: null, scope: "local", ...fields });
let next = 1;
export function remote(name: string, fields: Record<string, unknown> = {}) {
  return { name, fetchUrls: [url(`https://git.example.invalid/${name}.git`)], pushUrls: [], trackingCount: 0, tracking: { prefix: `refs/remotes/${name}/` }, pushDefault: [], editable: true, renameBlocked: null, token: fingerprint(next++), ...fields };
}
export type View = ReturnType<typeof ListRemotesResult.parse>;
export function view(rows: unknown[], fields: Record<string, unknown> = {}): View {
  return ListRemotesResult.parse({ rows, overBound: null, rewriteRules: 0, pushDefaultMultiple: [], legacyNames: [], ...fields });
}

/** Plan.md mockup board Remotes-List: a redacted URL with the default push mark, a helper URL with a push URL, and a global read-only remote. */
export const ORIGIN = remote("origin", { fetchUrls: [url("https://<redacted>@git.example.invalid/r.git", { hasUserInfo: true })], trackingCount: 14, pushDefault: [{ scope: "local", effective: true }] });
export const MIRROR = remote("mirror", { fetchUrls: [url("", { helper: "sample" })], pushUrls: [url("ssh://git@mirror.example.invalid/r.git")], trackingCount: 3, tracking: { refused: "custom-destination" }, renameBlocked: "custom-fetch-refspec" });
export const UPSTREAM = remote("upstream", { fetchUrls: [url("https://git.example.invalid/up.git", { scope: "global" })], trackingCount: 38, editable: { reason: "remote-outside-repository-config", source: "global" } });
export const LEGACY = remote("legacy", { trackingCount: 2, tracking: { refused: "custom-destination" }, editable: { reason: "legacy-remote" } });
export const THREE = () => view([ORIGIN, MIRROR, UPSTREAM], { rewriteRules: 2 });

export const reviewed = (plan: Record<string, unknown>) => succeeded({ action: "remote-change", plan, workbenchToken: fixtureId(0x77) });
export const plan = (kind: string, remoteName: string, fields: Record<string, unknown> = {}) => ({ kind, remote: remoteName, ...(["add", "set-url", "set-push-url"].includes(kind) ? { url: { text: "https://git.example.invalid/n.git", hasUserInfo: false, helper: null } } : {}), trackingCount: 0, upstreamOf: [], pushDefault: false, otherPushDefault: [], ...fields });
export const refused = (code: string, result?: Record<string, unknown>) => ({ requestId: crypto.randomUUID(), state: "refused", code, ...(result === undefined ? {} : { result }) });

/** `listRemotes` answers from `world.view` unless `world.holdList` is true. Every other call waits for the test. */
export function createRemotesDouble(initial: View | null) {
  const calls: Call[] = [];
  const world = { view: initial, holdList: initial === null };
  const make =
    (operation: string) =>
    (...args: unknown[]) =>
      new Promise((resolve) => {
        const call: Call = { operation, args, done: false, resolve: (r) => void ((call.done = true), resolve(r)) };
        calls.push(call);
        if (operation === "listRemotes" && !world.holdList) setTimeout(() => call.resolve(succeeded(world.view)), 0);
      });
  const names = ["listRemotes", "reviewWorkbench", "runWorkbench", "reviewSync", "sync", "cancel"];
  const bridge = contractChecked(Object.fromEntries(names.map((n) => [n, make(n)]))) as unknown as RemotesBridge;
  const of = (operation: string) => calls.filter((c) => c.operation === operation);
  return { bridge, calls, world, of, pending: (operation: string) => of(operation).find((c) => !c.done) };
}
export type RemotesDouble = ReturnType<typeof createRemotesDouble>;

const unmounts: (() => Promise<void>)[] = [];
export async function unmountPages() {
  for (const unmount of unmounts.splice(0)) await unmount();
}
/** Mounts `Page` with the double. `props` overrides the defaults: a native repository with no key file entry. */
export async function mountPage(Page: ComponentType<RemotesPageProps>, double: RemotesDouble, props: Partial<RemotesPageProps> = {}) {
  const { createRoot } = await import("react-dom/client");
  const operations: StatusOperation[] = [];
  const ended: unknown[] = [];
  let keyFileOpened = 0;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const node = (extra: Partial<RemotesPageProps>): ReactNode => (
    <Page
      bridge={double.bridge}
      target={TARGET}
      keyFiles={[]}
      worktreeKey={WORKTREE_KEY}
      operationRunning={false}
      onOperation={(op) => void operations.push(op)}
      onEnded={(response) => void ended.push(response)}
      onKeyFile={() => void (keyFileOpened += 1)}
      askTrust={async () => false}
      {...props}
      {...extra}
    />
  );
  await act(async () => root.render(node({})));
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await settle();
  return { host, operations, ended, keyFileOpened: () => keyFileOpened, rerender: async (extra: Partial<RemotesPageProps>) => (await act(async () => root.render(node(extra))), await settle()) };
}

export const page = () => document.querySelector<HTMLElement>('[data-slot="remotes-page"]')!;
export const list = () => page().querySelector<HTMLElement>('[role="listbox"]');
export const toolbar = () => page().querySelector<HTMLElement>('[role="toolbar"]');
export const option = (name: string) => {
  const found = [...page().querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.querySelector('[data-slot="remote-name"]')?.textContent === name);
  if (found === undefined) throw new Error(`no row "${name}"`);
  return found;
};
/** Each element that a Tab key reaches in document order: tabIndex 0 or a native control without a negative tabIndex. */
export const tabStops = (from: ParentNode) =>
  [...from.querySelectorAll<HTMLElement>("button, input, a[href], select, textarea, [tabindex]")].filter((e) => e.tabIndex >= 0 && !(e as HTMLButtonElement).disabled && e.closest("[hidden]") === null);
/** Every text and attribute value under `root`. The `value` of an input is the text that the user typed into it, so it does not count. */
export function everyString(root: Element): string[] {
  const out = [root.textContent ?? ""];
  for (const e of [root, ...root.querySelectorAll("*")]) for (const a of e.attributes) if (!(e instanceof HTMLInputElement && a.name === "value")) out.push(a.value);
  return out;
}
export function expectNoSecret(root: Element, operations: readonly StatusOperation[]) {
  expect(everyString(root).filter((s) => s.includes(SECRET))).toEqual([]);
  expect(JSON.stringify(operations.map((op) => [op.texts, op.outcome, op.lines]))).not.toContain(SECRET);
}
/** Types `value` into the input as React sees a user edit. */
export async function type(element: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
export const field = (label: string) => {
  const found = [...page().querySelectorAll<HTMLLabelElement>("label")].find((l) => (l.firstChild?.textContent ?? "").trim() === label);
  if (found === undefined) throw new Error(`no field "${label}"`);
  return found.querySelector("input")!;
};
