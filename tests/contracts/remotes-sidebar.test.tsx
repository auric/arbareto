// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 022 T023: the References sidebar items "Manage remotes…", Prune…, Rename…, and Remove… with the page availability rules.
// Spec FR-025, FR-026; plan.md D11 (no split of a remote name at "/"), D12 (Prune… on a read-only remote), D15 (sidebar tree), D16 (sidebar items), mockup board Remotes-Sidebar.

import { afterEach, describe, expect, test } from "bun:test";
import { act } from "react";
import type { RefEntry, RefsResult } from "../../src/contracts/envelope";
import type { ReferencesSidebarProps } from "../../src/frontend/refs/ReferencesSidebar";
import type { RemoteAction } from "../../src/frontend/settings/remote-texts";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { itemLabel, menuItem, settle, text } from "./sync-fake";

printOrigin("../../src/frontend/refs/ReferencesSidebar.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { ReferencesSidebar } = await import("../../src/frontend/refs/ReferencesSidebar");
const { RUNNING_REASON } = await import("../../src/frontend/components/running-tooltip");
const fake = await import("./remotes-fake");
const { view, remote, MIRROR, UPSTREAM } = fake;

const A = "a".repeat(40);
const ref = (name: string, fields: Partial<RefEntry> = {}): RefEntry => ({ kind: "remote", name, invalidUtf8: false, objectId: A, objectType: "commit", peeledId: null, peeledType: null, symref: null, upstream: null, upstreamPresent: false, commitId: A, ...fields });
const refsOf = (refs: RefEntry[]): RefsResult => ({ generation: 1, refs, current: null, refsDigest: "0".repeat(64), completeness: { state: "complete" } });
const REFS = refsOf([ref("origin/main"), ref("team/fork/main"), ref("team/fork/topic/x"), ref("upstream/main")]);
const VIEW = view([remote("origin"), remote("team/fork"), UPSTREAM]);
const GLOBAL_REASON = "Defined in the global Git configuration. Arbareto changes only this repository's configuration.";

const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
});
let repositories = 0;
async function sidebar(props: Partial<ReferencesSidebarProps> = {}) {
  const actions: [RemoteAction, string | null][] = [];
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <ReferencesSidebar
        refs={REFS}
        failure={null}
        onSelectCommit={async () => "unknown" as const}
        onRefresh={() => {}}
        repository={`remotes-${++repositories}`}
        remotes={VIEW}
        onRemoteAction={(action, name) => void actions.push([action, name])}
        {...props}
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
/** The rows directly below "Remotes". REFS has no branch or tag, so each level-2 row belongs to Remotes. */
const level2 = (host: HTMLElement) => items(host).filter((i) => i.getAttribute("aria-level") === "2").map((i) => i.getAttribute("aria-label")!);
async function shiftF10(row: HTMLElement) {
  await act(async () => {
    row.focus();
    row.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", code: "F10", shiftKey: true, bubbles: true, cancelable: true }));
  });
  await settle();
}
const menuLabels = () => [...document.querySelectorAll('[role="menuitem"]')].map((i) => itemLabel(i));
const reasonOf = (label: string) => text(menuItem(label).querySelector('[data-slot="menu-reason"]') ?? document.createElement("span"));
const describedBy = (element: Element) => text(document.getElementById(element.getAttribute("aria-describedby") ?? "") ?? document.createElement("span"));
async function openRemotes(host: HTMLElement) {
  await act(async () => item(host, "Remotes").click());
  await settle();
}

describe("References sidebar remote items (FR-025, D11, D12, D16)", () => {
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
    const origin = item(host, "origin,");
    expect(origin.getAttribute("aria-haspopup")).toBe("menu");
    await shiftF10(origin);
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

  test("S1: without a view, each remote-tracking ref is one row below Remotes with its full name, and the group menu stays", async () => {
    const { host, actions } = await sidebar({ remotes: null });
    await openRemotes(host);
    expect(level2(host)).toEqual(["origin/main, remote-tracking branch", "team/fork/main, remote-tracking branch", "team/fork/topic/x, remote-tracking branch", "upstream/main, remote-tracking branch"]);
    expect(items(host).filter((i) => (i.getAttribute("aria-label") ?? "").includes(", folder,"))).toEqual([]);
    await shiftF10(item(host, "Remotes"));
    expect(menuLabels()).toEqual(["Manage remotes…"]);
    await act(async () => menuItem("Manage remotes…").click());
    await settle();
    expect(actions).toEqual([["manage", null]]);
  });

  test("S2: a refused row gets no node; its refs are flat rows after the nodes", async () => {
    const { host } = await sidebar({ refs: refsOf([ref("mirror/main"), ref("mirror/x"), ref("origin/main")]), remotes: view([remote("origin"), MIRROR]) });
    await openRemotes(host);
    expect(level2(host)).toEqual(["origin, folder, 1", "mirror/main, remote-tracking branch", "mirror/x, remote-tracking branch"]);
  });

  test("S3: a ref below no prefix is one flat row after the nodes, not split at /", async () => {
    const { host } = await sidebar({ refs: refsOf([ref("origin/main"), ref("stray/x")]), remotes: view([remote("origin")]) });
    await openRemotes(host);
    expect(level2(host)).toEqual(["origin, folder, 1", "stray/x, remote-tracking branch"]);
  });

  test("S4: a prefix row without refs gets a node with a count of 0 and the four items", async () => {
    const { host } = await sidebar({ refs: refsOf([ref("origin/main")]), remotes: view([remote("fresh"), remote("origin")]) });
    await openRemotes(host);
    expect(level2(host)).toEqual(["fresh, folder, 0", "origin, folder, 1"]);
    await shiftF10(item(host, "fresh,"));
    expect(menuLabels()).toEqual(["Manage remotes…", "Prune…", "Rename…", "Remove…"]);
  });

  test("S5: a ref name that is not valid UTF-8 is one flat row, also below a known prefix", async () => {
    const bad = ref("origin/�", { invalidUtf8: true, nameBytes: btoa("origin/\xff") });
    const { host } = await sidebar({ refs: refsOf([ref("origin/main"), bad]), remotes: view([remote("origin")]) });
    await openRemotes(host);
    expect(level2(host)).toEqual(["origin, folder, 1", "origin/�, remote-tracking branch"]);
  });

  test("S6: an operation in progress when the menu opens gives Prune…, Rename…, and Remove… the busy reason", async () => {
    const { host } = await sidebar({ operationRunning: () => true });
    await openRemotes(host);
    await shiftF10(item(host, "origin,"));
    expect(menuItem("Manage remotes…").getAttribute("aria-disabled")).toBeNull();
    for (const label of ["Prune…", "Rename…", "Remove…"]) {
      expect(menuItem(label).getAttribute("aria-disabled")).toBe("true");
      expect(describedBy(menuItem(label))).toBe(RUNNING_REASON);
    }
  });

  test("S7: a rename-blocked row keeps Rename… available, so the page shows the refusal", async () => {
    const { host } = await sidebar({ refs: refsOf([ref("origin/main")]), remotes: view([remote("origin", { renameBlocked: "custom-fetch-refspec" })]) });
    await openRemotes(host);
    await shiftF10(item(host, "origin,"));
    expect(menuItem("Rename…").getAttribute("aria-disabled")).toBeNull();
  });

  test("S8: the node menu name is Actions for <remote>", async () => {
    const { host } = await sidebar();
    await openRemotes(host);
    await shiftF10(item(host, "origin,"));
    expect(document.querySelector('[role="menu"]')?.getAttribute("aria-label")).toBe("Actions for origin");
  });

  test("the nodes sort by name whatever the row order, and the flat rows follow them", async () => {
    const { host } = await sidebar({ refs: refsOf([ref("alpha/x"), ref("origin/main"), ref("upstream/main")]), remotes: view([UPSTREAM, remote("origin")]) });
    await openRemotes(host);
    expect(level2(host)).toEqual(["origin, folder, 1", "upstream, folder, 1", "alpha/x, remote-tracking branch"]);
  });
});
