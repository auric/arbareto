// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 022 T023: the References sidebar items "Manage remotes…", Prune…, Rename…, and Remove… with the page availability rules.
// Spec FR-025, FR-026; plan.md D11 (no split of a remote name at "/"), D12 (Prune… on a read-only remote), mockup board Remotes-Sidebar.
// T024 adds the props `remotes` and `onRemoteAction`. Until then, these cases fail at the first menu or row lookup.

import { afterEach, describe, expect, test } from "bun:test";
import { act, type ComponentType } from "react";
import type { RefEntry, RefsResult } from "../../src/contracts/envelope";
import type { ReferencesSidebarProps } from "../../src/frontend/refs/ReferencesSidebar";
import type { View } from "./remotes-fake";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { itemLabel, menuItem, settle, text } from "./sync-fake";

printOrigin("../../src/frontend/refs/ReferencesSidebar.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { ReferencesSidebar } = await import("../../src/frontend/refs/ReferencesSidebar");
const fake = await import("./remotes-fake");
const { view, remote, UPSTREAM } = fake;

type RemoteAction = "manage" | "prune" | "rename" | "remove";
/** The T024 props: the last `listRemotes` view, and the action of a sidebar item with its remote name (null for the group item). */
type RemoteProps = { remotes: View | null; onRemoteAction(action: RemoteAction, remote: string | null): void };
const Sidebar = ReferencesSidebar as unknown as ComponentType<ReferencesSidebarProps & RemoteProps>;

const A = "a".repeat(40);
const ref = (name: string): RefEntry => ({ kind: "remote", name, invalidUtf8: false, objectId: A, objectType: "commit", peeledId: null, peeledType: null, symref: null, upstream: null, upstreamPresent: false, commitId: A });
const REFS: RefsResult = {
  generation: 1,
  refs: [ref("origin/main"), ref("team/fork/main"), ref("team/fork/topic/x"), ref("upstream/main")],
  current: null,
  refsDigest: "0".repeat(64),
  completeness: { state: "complete" },
};
const VIEW = view([remote("origin"), remote("team/fork"), UPSTREAM]);
const GLOBAL_REASON = "Defined in the global Git configuration. Arbareto changes only this repository's configuration.";

const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
});
let repositories = 0;
async function sidebar() {
  const actions: [RemoteAction, string | null][] = [];
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <Sidebar
        refs={REFS}
        failure={null}
        onSelectCommit={async () => "unknown" as const}
        onRefresh={() => {}}
        repository={`remotes-${++repositories}`}
        remotes={VIEW}
        onRemoteAction={(action, name) => void actions.push([action, name])}
      />,
    ),
  );
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await settle();
  return { host, actions };
}
const items = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')];
const item = (host: HTMLElement, start: string) => {
  const found = items(host).filter((i) => (i.getAttribute("aria-label") ?? "").startsWith(start));
  if (found.length !== 1) throw new Error(`expected one row "${start}", found: ${items(host).map((i) => i.getAttribute("aria-label")).join(" | ")}`);
  return found[0]!;
};
async function shiftF10(row: HTMLElement) {
  await act(async () => {
    row.focus();
    row.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", code: "F10", shiftKey: true, bubbles: true, cancelable: true }));
  });
  await settle();
}
const menuLabels = () => [...document.querySelectorAll('[role="menuitem"]')].map((i) => itemLabel(i));
const reasonOf = (label: string) => text(menuItem(label).querySelector('[data-slot="menu-reason"]') ?? document.createElement("span"));
async function openRemotes(host: HTMLElement) {
  await act(async () => item(host, "Remotes").click());
  await settle();
}

describe("References sidebar remote items (FR-025, D11, D12)", () => {
  test("the Remotes group menu offers Manage remotes…, which opens the page", async () => {
    const { host, actions } = await sidebar();
    await shiftF10(item(host, "Remotes"));
    expect(menuLabels()).toContain("Manage remotes…");
    await act(async () => menuItem("Manage remotes…").click());
    await settle();
    expect(actions).toEqual([["manage", null]]);
  });

  test("a remote row offers Manage remotes…, Prune…, Rename…, and Remove…, and each item names the remote", async () => {
    const { host, actions } = await sidebar();
    await openRemotes(host);
    await shiftF10(item(host, "origin,"));
    expect(menuLabels()).toEqual(["Manage remotes…", "Prune…", "Rename…", "Remove…"]);
    await act(async () => menuItem("Prune…").click());
    await settle();
    expect(actions).toEqual([["prune", "origin"]]);
  });

  test("a read-only remote keeps Prune… and shows Rename… and Remove… unavailable with the page reason", async () => {
    const { host } = await sidebar();
    await openRemotes(host);
    await shiftF10(item(host, "upstream,"));
    expect(menuItem("Prune…").getAttribute("aria-disabled")).toBeNull();
    for (const label of ["Rename…", "Remove…"]) {
      expect(menuItem(label).getAttribute("aria-disabled")).toBe("true");
      expect(reasonOf(label)).toBe(GLOBAL_REASON);
    }
  });

  test("a remote name with a slash is one row; only the branch names below it split at /", async () => {
    const { host } = await sidebar();
    await openRemotes(host);
    const fork = item(host, "team/fork,");
    expect(items(host).filter((i) => (i.getAttribute("aria-label") ?? "").startsWith("team,"))).toEqual([]);
    await act(async () => fork.click());
    await settle();
    expect(item(host, "topic,").getAttribute("aria-level")).toBe(String(Number(fork.getAttribute("aria-level")) + 1));
  });
});
