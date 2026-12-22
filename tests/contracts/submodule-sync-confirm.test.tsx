// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 tasks.md T032. Spec FR-040 to FR-044, FR-062. Plan.md D1, D5, "Texts", board M6, and the decisions of 2026-12-11 (literal `syncRow` text that wraps; the remote form of `syncChange`).
//
// - `SyncConfirm` ({ path, rows, onConfirm, onCancel }) in `SubmoduleConfirm.tsx` is the Synchronize modal. `path` null: every row.
// - The row menu item Synchronize URL… calls `manage.onSync` with the row. The Repository menu item is a T021 case.
// - `syncOutcome(response)` in `lines.tsx` gives the result line.

import { afterEach, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { button, click, menuItem, settle, text } from "./sync-fake";

printOrigin("../../src/frontend/submodules/SubmoduleConfirm.tsx", import.meta.dir);
printOrigin("../../src/frontend/submodules/SubmodulesGroup.tsx", import.meta.dir);
printOrigin("../../src/frontend/submodules/lines.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { SyncConfirm } = await import("../../src/frontend/submodules/SubmoduleConfirm");
const { SubmodulesGroup } = await import("../../src/frontend/submodules/SubmodulesGroup");
const { refusalLine, syncOutcome, ManageLineView } = await import("../../src/frontend/submodules/lines");
type SyncRow = import("../../src/contracts/submodules").SubmoduleSyncRow;

const roots: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of roots.splice(0)) await unmount();
});
async function render(node: ReactNode) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(node));
  await settle();
  roots.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  return host;
}

const UI = "https://example.invalid/ui.git";
const OLD_UI = "https://example.invalid/old/ui.git";
const CHANGE: SyncRow = { path: "lib/ui", urlModules: UI, urlSettings: OLD_UI, remote: { name: "origin", url: OLD_UI }, state: "change" };
const SAME: SyncRow = { path: "tools/cli", urlModules: "https://example.invalid/cli.git", urlSettings: "https://example.invalid/cli.git", remote: { name: "origin", url: "https://example.invalid/cli.git" }, state: "same" };
const INACTIVE: SyncRow = { path: "vendor/parser", urlModules: "https://example.invalid/parser.git", urlSettings: "https://example.invalid/parser.git", remote: null, state: "inactive" };
const RELATIVE: SyncRow = { path: "docs/theme", urlModules: "../theme.git", urlSettings: "https://example.invalid/theme.git", remote: { name: "origin", url: "https://example.invalid/theme.git" }, state: "relative" };
// The settings URL equals .gitmodules, but the submodule remote differs, so the row is no "same" row (FR-041).
const REMOTE_ONLY: SyncRow = { path: "lib/remote", urlModules: UI, urlSettings: UI, remote: { name: "origin", url: OLD_UI }, state: "change" };

async function confirm(path: string | null, rows: SyncRow[]) {
  const calls = { confirms: 0, cancels: 0 };
  await render(<SyncConfirm path={path} rows={rows} onConfirm={() => void calls.confirms++} onCancel={() => void calls.cancels++} />);
  return calls;
}
const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"], [role="dialog"]')!;
const rowItems = () => [...dialog().querySelectorAll('[data-slot="sync-rows"] > li')].map((li) => [...li.children].map((c) => text(c)));

describe("the Synchronize confirmation (plan.md D5, board M6)", () => {
  test("all rows: the title, the body, one literal syncRow per row, and the note of each state", async () => {
    await confirm(null, [CHANGE, SAME, INACTIVE, RELATIVE]);
    expect(text(dialog())).toContain("Synchronize submodule URLs?");
    expect(text(dialog())).toContain("Git writes these URLs into the repository settings and into the remote of each checked-out submodule.");
    expect(rowItems()).toEqual([
      [`lib/ui: .gitmodules ${UI}, settings ${OLD_UI}, remote origin ${OLD_UI}`],
      ["tools/cli: .gitmodules https://example.invalid/cli.git, settings https://example.invalid/cli.git, remote origin https://example.invalid/cli.git", "No change."],
      ["vendor/parser: .gitmodules https://example.invalid/parser.git, settings https://example.invalid/parser.git", "Git skips this submodule because it is not active."],
      ["docs/theme: .gitmodules ../theme.git, settings https://example.invalid/theme.git, remote origin https://example.invalid/theme.git", "Git resolves this URL from the remote of the current branch."],
    ]);
  });

  test("a row whose only difference is the submodule remote shows no No change.", async () => {
    await confirm(null, [REMOTE_ONLY]);
    expect(text(dialog())).not.toContain("No change.");
  });

  test("one row: the row title", async () => {
    await confirm("lib/ui", [CHANGE]);
    expect(text(dialog())).toContain("Synchronize the URL of lib/ui?");
  });

  test("Cancel has the first focus and comes before Synchronize, which has the primary style", async () => {
    const calls = await confirm(null, [CHANGE]);
    const cancel = button("Cancel", dialog());
    const sync = button("Synchronize", dialog());
    expect(document.activeElement).toBe(cancel);
    expect(cancel.compareDocumentPosition(sync) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(sync.dataset.danger).toBeUndefined();
    await click(sync);
    await click(cancel);
    expect(calls).toEqual({ confirms: 1, cancels: 1 });
  });
});

describe("the row item and the result line (plan.md D1, board M6)", () => {
  const ROW = { rowId: crypto.randomUUID(), pathBytes: btoa("lib/ui"), path: "lib/ui", name: "lib/ui", depth: 0, parentRowId: null, url: null, head: null, target: null, remotes: [], action: "none" as const, active: true, notes: [], refusal: null };
  const update = { rows: [ROW], branches: new Map(), results: new Map(), run: null, refusals: [], hosts: null, summary: null, listing: false, listFailure: null, attention: false, update: () => {}, confirmHosts: () => {}, dismissHosts: () => {}, refreshed: () => {}, attended: () => {} };

  test("the row menu holds Synchronize URL… after Update, before Copy path, and it names the row", async () => {
    const synced: unknown[] = [];
    await render(<SubmodulesGroup update={update} repository="sync-r1" runningReason={null} blockedReason={null} onCancel={() => {}} onTrustReads={() => {}} manage={{ onAdd: () => {}, onInit: () => {}, onSync: (r) => void synced.push(r), onRemove: () => {}, lines: [] }} />);
    await act(async () => void document.querySelector('[role="treeitem"][data-path="lib/ui"]')!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    await settle();
    const labels = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((e) => e.querySelector('[data-slot="menu-label"]')?.textContent);
    expect(labels).toEqual(["Update", "Synchronize URL…", "Copy path", "Remove submodule…"]);
    await click(menuItem("Synchronize URL…"));
    expect(synced).toEqual([{ path: "lib/ui", name: "lib/ui" }]);
  });

  const ran = (changes: unknown[]) => ({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "succeeded", result: { action: "submodule-sync", changes } });

  test("the result counts the changed URLs and lists each one; a remote change uses the remote form", async () => {
    const line = syncOutcome(
      ran([
        { path: "lib/ui", where: "settings", old: OLD_UI, new: UI },
        { path: "lib/ui", where: "remote", remote: "origin", old: OLD_UI, new: UI },
      ]) as never,
    );
    const host = await render(<ManageLineView line={line} />);
    expect([...host.querySelectorAll("p")].map((p) => text(p))).toEqual(["Git changed 2 URLs.", `lib/ui: ${OLD_UI} → ${UI}`, `lib/ui, remote origin: ${OLD_UI} → ${UI}`]);
  });

  test("no change gives Git changed no URL.", () => {
    expect(syncOutcome(ran([]) as never).text).toBe("Git changed no URL.");
  });

  test("one change gives the singular form, and a null URL shows as no URL (approved 2026-12-12)", async () => {
    const line = syncOutcome(ran([{ path: "lib/ui", where: "settings", old: null, new: UI }]) as never);
    const host = await render(<ManageLineView line={line} />);
    expect([...host.querySelectorAll("p")].map((p) => text(p))).toEqual(["Git changed 1 URL.", `lib/ui: no URL → ${UI}`]);
  });

  test("a null URL in the confirmation shows as no URL (approved 2026-12-12)", async () => {
    await confirm(null, [{ path: "lib/ui", urlModules: null, urlSettings: UI, remote: { name: "origin", url: null }, state: "change" }]);
    expect(rowItems()).toEqual([[`lib/ui: .gitmodules no URL, settings ${UI}, remote origin no URL`]]);
  });

  test.each([
    ["limit", {}, "The repository has more than 1,024 submodules. Use Git in a terminal."],
    // Plan.md note 2026-12-11: `branch` fills `<name>`. Without `branch` (an empty branch name), the text keeps `branch.<name>.remote`.
    ["remote-config", { path: "lib/ui", branch: "main" }, "The branch settings of the submodule lib/ui name no remote. Correct the setting branch.main.remote first."],
    ["remote-config", { path: "lib/ui" }, "The branch settings of the submodule lib/ui name no remote. Correct the setting branch.<name>.remote first."],
  ])("the refusal %s gives its plan.md text", (reason, extra, expected) => {
    expect(refusalLine({ requestId: crypto.randomUUID(), state: "failed", code: "UNSUPPORTED_SUBMODULE", result: { reason, ...extra } } as never, null)).toBe(expected);
  });
});

test("a stale submodule action states a repository change, not a file change (track 41)", async () => {
  const { initOutcome, refusalLine, removeOutcome, syncOutcome } = await import("../../src/frontend/submodules/lines");
  for (const state of ["rejected", "failed"] as const) {
    const r = { requestId: null, state, code: "STALE_SELECTION", result: { action: "submodule-remove" } } as const;
    const STALE = "The repository changed before the action started. Arbareto changed nothing. Try again.";
    expect([refusalLine(r, null), syncOutcome(r).text, initOutcome("lib/ui", r).text, removeOutcome("lib/ui", r).text]).toEqual([STALE, STALE, STALE, STALE]);
  }
});
