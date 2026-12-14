// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T015, T021: the shared world of the tag action DOM tests. Every answer passes its contract schema before a test sends it.

import { act } from "react";
import { ReviewSyncResult, ReviewWorkbenchResult, RunWorkbenchResult, SyncResult } from "../../src/contracts/envelope";
import { fixtureId } from "./bridge-contract";
import { click, createWorld, oid, refList, settle, succeeded, type World } from "./sync-fake";

export const TAG_OID = oid(0x7a9);
export const COMMIT = oid(1);
export const TOKEN = fixtureId(0x700);
export const SYNC_TOKEN = fixtureId(0x701);

export function checked<T>(schema: { safeParse(value: unknown): { success: boolean; error?: unknown } }, value: T): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(`fake breaks the contract: ${String(parsed.error)}`);
  return value;
}

/** Contract §3 `RefEntry` of an annotated tag `v1.0` on the checkout commit. */
const tagEntry = (name: string, objectId: string, objectType: string) => ({
  kind: "tag",
  name,
  invalidUtf8: false,
  objectId,
  objectType,
  peeledId: objectType === "tag" ? COMMIT : null,
  peeledType: objectType === "tag" ? "commit" : null,
  symref: null,
  upstream: null,
  upstreamPresent: false,
  commitId: COMMIT,
});

/** The sync-fake world with the tags `v1.0` (annotated) and `v2.0` (lightweight) in `readRefs`. */
export function tagWorld(fields: Partial<World> = {}): World {
  const world = createWorld(fields);
  world.answers.readRefs = () => {
    const list = refList(world);
    return succeeded({ ...list, refs: [...list.refs, tagEntry("v1.0", TAG_OID, "tag"), tagEntry("v2.0", COMMIT, "commit")] });
  };
  return world;
}

/** Data-model §1 `TagTarget`. */
export const target = (fields: Record<string, unknown> = {}) => ({ ref: "refs/tags/v1.0", oid: TAG_OID, type: "tag", commit: COMMIT, subject: "Release 1.0", ...fields });

// ---- delete-tag (workbench) ----

export const deletePlan = (onlyHere: number, tag = target()) => ({ tag, onlyHere, commits: Array.from({ length: Math.min(onlyHere, 100) }, (_, i) => ({ objectId: oid(0x200 + i), subject: `Sample ${i}` })) });
export const deleteReviewed = (plan: ReturnType<typeof deletePlan>) => succeeded(checked(ReviewWorkbenchResult, { action: "delete-tag", plan, workbenchToken: TOKEN }));
export const deleteRun = (state: string, code?: string, result: Record<string, unknown> = { action: "delete-tag", head: { state: "branch", target: "refs/heads/main", oid: COMMIT }, refs: [{ ref: "refs/tags/v1.0" }] }) => ({
  requestId: fixtureId(0x7fe),
  operationId: fixtureId(0x711),
  state,
  ...(code === undefined ? {} : { code }),
  result: checked(RunWorkbenchResult, result),
});

// ---- push-tag and delete-remote-tag (sync) ----

/** Contract Δ2: the open review without a remote gives the tag and the remote choice, and no token. */
export const choiceReviewed = (action: "push-tag" | "delete-remote-tag", remotes: string[], preselected: string | null, tag = target()) =>
  succeeded(checked(ReviewSyncResult, { action, plan: { remotes, tag, remoteChoice: { remotes, preselected } } }));
/** The review with a remote: the plan names the destination and the tag, with a token. */
export const remoteReviewed = (action: "push-tag" | "delete-remote-tag", remote: string, tag = target()) =>
  succeeded(
    checked(ReviewSyncResult, {
      action,
      plan: { remotes: [remote], destination: { remote, ref: "refs/tags/v1.0", trackingRef: null, url: "ssh://example.test/r.git", setUpstream: false, upstreamRebase: false, source: "panel" }, tag },
      syncReviewToken: SYNC_TOKEN,
    }),
  );
export const syncRefused = (code: string, result: Record<string, unknown> = {}) => ({ requestId: fixtureId(0x7ff), state: "failed", code, result: checked(ReviewSyncResult, result) });
export const push = (status: string, lease: boolean, outputTail = "") => ({ status, oldObjectId: null, newObjectId: null, reasonText: null, lease, upstreamWritten: false, upstreamNotSet: false, outputTail });
export const syncEnded = (action: "push-tag" | "delete-remote-tag", state: string, result: Record<string, unknown>, code?: string) => ({
  requestId: fixtureId(0x7fd),
  operationId: fixtureId(0x712),
  state,
  ...(code === undefined ? {} : { code }),
  result: checked(SyncResult, { action, ...result }),
});

// ---- DOM ----

export const footer = () => document.querySelector("footer")!;
export const alertDialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
export const popover = () => document.querySelector<HTMLElement>('[data-slot="popover-content"]');
export const openMenuItems = () => [...document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-content"] [role="menuitem"]')];
export const reviews = (double: { calls: { operation: string; args: unknown[] }[] }, operation: string) => double.calls.filter((c) => c.operation === operation).map((c) => c.args[1]);

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
/** A sidebar row by the start of its accessible name. */
export async function sidebarRow(name: string): Promise<HTMLElement> {
  const toggle = document.querySelector<HTMLElement>('button[aria-label="Show references"]');
  if (toggle !== null && toggle.getAttribute("aria-expanded") !== "true") await click(toggle);
  await type(document.querySelector<HTMLInputElement>('input[aria-label="Filter references"]')!, name);
  const found = [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].filter((e) => (e.getAttribute("aria-label") ?? "").startsWith(`${name},`));
  if (found.length !== 1) throw new Error(`expected one sidebar row "${name}", found ${found.length}`);
  return found[0]!;
}
export async function contextMenu(element: Element) {
  await act(async () => void element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  await settle();
}
/** Opens the tag menu of `name` and selects `label`. */
export async function tagItem(name: string, label: string) {
  await contextMenu(await sidebarRow(name));
  const item = openMenuItems().find((i) => (i.querySelector('[data-slot="menu-label"]')?.textContent ?? "").trim() === label);
  if (item === undefined) throw new Error(`no tag menu item "${label}"`);
  await click(item);
}
