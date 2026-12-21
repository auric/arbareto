// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 tasks.md T036. Spec FR-050 to FR-052, FR-062, and the 005 changes of spec "Changed earlier specs" (FR-021, FR-048, FR-073). Plan.md D1, D6, "Texts", board M7, and the decisions of 2026-12-11 (contract Δ7 `active`).
//
// - `InitConfirm` ({ path, plan, onConfirm, onCancel }) in `SubmoduleConfirm.tsx` is the Initialize modal.
// - The row menu item Initialize… calls `manage.onInit` with the row. It shows only for a list row with `active: false`.
// - `initOutcome(path, response)` in `lines.tsx` gives the result line.
// - `notInitializedText(active)` in `SubmodulesGroup.tsx` gives the 005 FR-048 and FR-073 text. `SubmoduleReader.active` feeds the preview.

import { afterEach, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { button, click, menuItem, settle, text } from "./sync-fake";

printOrigin("../../src/frontend/submodules/SubmoduleConfirm.tsx", import.meta.dir);
printOrigin("../../src/frontend/submodules/SubmodulesGroup.tsx", import.meta.dir);
printOrigin("../../src/frontend/submodules/lines.tsx", import.meta.dir);
printOrigin("../../src/frontend/changes/SubmodulePreview.tsx", import.meta.dir);
printOrigin("../../src/frontend/changes/file-actions.ts", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { InitConfirm } = await import("../../src/frontend/submodules/SubmoduleConfirm");
const { SubmodulesGroup, openSubmoduleReason, notInitializedText } = await import("../../src/frontend/submodules/SubmodulesGroup");
const { initOutcome, ManageLineView, refusalLine } = await import("../../src/frontend/submodules/lines");
const { S } = await import("../../src/frontend/submodules/texts");
const { SubmodulePreview } = await import("../../src/frontend/changes/SubmodulePreview");
const { DELETE_REASON } = await import("../../src/frontend/changes/file-actions");
type InitPlan = import("../../src/frontend/submodules/SubmoduleConfirm").InitPlan;
type SubmoduleReader = import("../../src/frontend/changes/SubmodulePreview").SubmoduleReader;
type ManageRow = import("../../src/frontend/submodules/manage").ManageRow;

const BUSY = "A Git operation is running. Wait for its result, or select Cancel.";
const NOT_ACTIVE = "This submodule is not active. Select Initialize, then Update.";
const INITIALIZE_FIRST = "Initialize this submodule first. Select Update submodules.";
const URL = "https://example.invalid/parser.git";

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

const plan = (update: string | null): InitPlan => ({
  row: { path: "vendor/parser", name: "parser", gitlink: "1".repeat(40), active: false, checkedOut: false, storedRepository: null, urlModules: URL, urlSettings: null },
  values: { url: URL, update },
});
async function confirm(p: InitPlan) {
  const calls = { confirms: 0, cancels: 0 };
  await render(<InitConfirm path="vendor/parser" plan={p} onConfirm={() => void calls.confirms++} onCancel={() => void calls.cancels++} />);
  return calls;
}
const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"], [role="dialog"]')!;

describe("the Initialize confirmation (plan.md D6, board M7)", () => {
  test("the title, the body, and the three values with the .gitmodules name", async () => {
    await confirm(plan("rebase"));
    expect(text(dialog())).toContain("Initialize submodule vendor/parser?");
    expect(text(dialog())).toContain("Git writes these settings:");
    expect([...dialog().querySelectorAll('[data-slot="init-values"] li')].map((li) => text(li))).toEqual([
      "submodule.parser.active = true",
      `submodule.parser.url = ${URL}`,
      "submodule.parser.update = rebase",
    ]);
  });

  test("no update mode in .gitmodules: no update line (spec FR-050)", async () => {
    await confirm(plan(null));
    expect([...dialog().querySelectorAll('[data-slot="init-values"] li')].map((li) => text(li))).toEqual(["submodule.parser.active = true", `submodule.parser.url = ${URL}`]);
  });

  test("Cancel has the first focus and comes before Initialize, which has the primary style", async () => {
    const calls = await confirm(plan(null));
    const cancel = button("Cancel", dialog());
    const init = button("Initialize", dialog());
    expect(document.activeElement).toBe(cancel);
    expect(cancel.compareDocumentPosition(init) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(init.dataset.danger).toBeUndefined();
    await click(init);
    await click(cancel);
    expect(calls).toEqual({ confirms: 1, cancels: 1 });
  });
});

// ---- The row item (plan.md D1, board M3, contract Δ7). ----
type Fields = { path: string; active: boolean | null; depth?: number; parent?: string; action?: "clone" | "reuse" | "none" | "skip" };
const ids = new Map<string, string>();
const idOf = (path: string) => ids.get(path) ?? (ids.set(path, crypto.randomUUID()), ids.get(path)!);
const ROW = ({ path, active, depth = 0, parent, action = "none" }: Fields) => ({
  rowId: idOf(path),
  pathBytes: btoa(path),
  path,
  name: path,
  depth,
  parentRowId: parent === undefined ? null : idOf(parent),
  url: null,
  head: null,
  target: null,
  remotes: [],
  action,
  active,
  notes: [],
  refusal: null,
});
const fakeUpdate = (rows: Fields[]) => ({
  rows: rows.map(ROW),
  branches: new Map(),
  results: new Map(),
  run: null,
  refusals: [],
  hosts: null,
  summary: null,
  listing: false,
  listFailure: null,
  attention: false,
  update: () => {},
  confirmHosts: () => {},
  dismissHosts: () => {},
  refreshed: () => {},
  attended: () => {},
});
let repositories = 0;
async function group(rows: Fields[], blockedReason: string | null = null) {
  const inits: ManageRow[] = [];
  await render(
    <SubmodulesGroup
      update={fakeUpdate(rows)}
      repository={`init-r${repositories++}`}
      runningReason={null}
      blockedReason={blockedReason}
      onCancel={() => {}}
      onTrustReads={() => {}}
      manage={{ onAdd: () => {}, onInit: (r) => void inits.push(r), onSync: (r) => void inits.push(r), onRemove: (r) => void inits.push(r), lines: [] }}
    />,
  );
  return inits;
}
const row = (path: string) => document.querySelector<HTMLElement>(`[role="treeitem"][data-path="${path}"]`)!;
async function menuLabels(path: string) {
  await act(async () => void row(path).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  await settle();
  return [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((e) => e.querySelector('[data-slot="menu-label"]')?.textContent);
}

describe("the row item Initialize… (plan.md D1, contract Δ7)", () => {
  test("an inactive top-level row shows Initialize… after Update, before Synchronize URL…, and it names the row", async () => {
    const inits = await group([{ path: "vendor/parser", active: false }]);
    expect(await menuLabels("vendor/parser")).toEqual(["Update", "Initialize…", "Synchronize URL…", "Copy path", "Remove submodule…"]);
    await click(menuItem("Initialize…"));
    expect(inits).toEqual([{ path: "vendor/parser", name: "vendor/parser" }]);
  });

  test("an active row has no Initialize…", async () => {
    await group([{ path: "lib/ui", active: true }]);
    expect(await menuLabels("lib/ui")).not.toContain("Initialize…");
  });

  test("a row with no active fact (null) has no Initialize…, the skip action included", async () => {
    await group([{ path: "lib/ui", active: null, action: "skip" }]);
    expect(await menuLabels("lib/ui")).not.toContain("Initialize…");
  });

  test("a nested row has no Initialize…", async () => {
    await group([
      { path: "lib", active: true },
      { path: "lib/inner", active: null, depth: 1, parent: "lib" },
    ]);
    expect(await menuLabels("lib/inner")).not.toContain("Initialize…");
  });

  test("025 T052: a nested row shows Synchronize URL… and Remove submodule… unavailable with Open <parent> first., also when busy", async () => {
    for (const busy of [null, BUSY]) {
      const calls = await group(
        [
          { path: "lib", active: true },
          { path: "lib/inner", active: true, depth: 1, parent: "lib" },
        ],
        busy,
      );
      expect(await menuLabels("lib/inner")).toEqual(["Update", "Synchronize URL…", "Copy path", "Remove submodule…"]);
      const items = [menuItem("Synchronize URL…"), menuItem("Remove submodule…")];
      for (const item of items) {
        expect(item.getAttribute("aria-disabled")).toBe("true");
        expect(text(item)).toContain("Open lib first.");
        expect(text(item)).not.toContain(BUSY);
      }
      for (const item of items) await click(item);
      expect(calls).toEqual([]);
      for (const unmount of roots.splice(0)) await unmount();
    }
  });

  test("025 T052: a top-level row keeps Synchronize URL… and Remove submodule… available", async () => {
    const calls = await group([
      { path: "lib", active: true },
      { path: "lib/inner", active: true, depth: 1, parent: "lib" },
    ]);
    await menuLabels("lib");
    for (const label of ["Synchronize URL…", "Remove submodule…"]) expect(menuItem(label).getAttribute("aria-disabled")).not.toBe("true");
    await click(menuItem("Synchronize URL…"));
    expect(calls).toEqual([{ path: "lib", name: "lib" }]);
  });

  test("a busy repository shows Initialize… unavailable with the reason", async () => {
    const inits = await group([{ path: "vendor/parser", active: false }], BUSY);
    await menuLabels("vendor/parser");
    const item = menuItem("Initialize…");
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(text(item)).toContain(BUSY);
    await click(item);
    expect(inits).toEqual([]);
  });
});

describe("the result line (spec FR-052, board M7)", () => {
  const ran = (state: string, result: Record<string, unknown>) => ({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state, result: { action: "submodule-init", ...result } });

  test("a done initialize names the path and stays under the row", () => {
    const line = initOutcome("vendor/parser", ran("succeeded", { values: { active: "true", url: URL, update: null } }) as never);
    expect(line.text).toBe("Initialized submodule vendor/parser. Select Update to check it out.");
    expect(line.path).toBe("vendor/parser");
  });

  test("a failed initialize keeps the output under the row", async () => {
    const line = initOutcome("vendor/parser", { ...ran("failed", { values: { active: null, url: null, update: null }, outputTail: "fatal: x\n" }), code: "GIT_FAILED" } as never);
    expect(line.text).not.toContain("Initialized submodule");
    expect(line.path).toBe("vendor/parser");
    const host = await render(<ManageLineView line={line} />);
    expect(button("Show output", host)).toBeDefined();
  });

  test("the running text names the path (approved 2026-12-12)", () => {
    expect(S.initializing("vendor/parser")).toBe("Initializing submodule vendor/parser…");
  });

  test.each([
    ["active", "This submodule is active. Select Update to check it out."],
    ["inactive", "This submodule is not active. Select Initialize, then Update."],
  ])("the refusal %s gives its plan.md text (approved 2026-12-12)", (reason, expected) => {
    expect(refusalLine({ requestId: crypto.randomUUID(), state: "failed", code: "UNSUPPORTED_SUBMODULE", result: { reason } } as never, { path: "vendor/parser", name: "parser" })).toBe(expected);
  });
});

// ---- The 005 texts that 025 changes (spec "Changed earlier specs"). ----
describe("005 FR-048 and FR-073: a row that Git reads as not active", () => {
  test("notInitializedText gives the 025 text only for active false", () => {
    expect([notInitializedText(false), notInitializedText(true), notInitializedText(null), notInitializedText(undefined)]).toEqual([NOT_ACTIVE, INITIALIZE_FIRST, INITIALIZE_FIRST, INITIALIZE_FIRST]);
  });

  test.each([
    ["an inactive clone row", "clone", false, NOT_ACTIVE],
    ["an inactive reuse row", "reuse", false, NOT_ACTIVE],
    ["an active clone row", "clone", true, INITIALIZE_FIRST],
    ["a clone row with no active fact", "clone", null, INITIALIZE_FIRST],
  ] as const)("Open submodule: %s", (_, action, active, expected) => {
    expect(openSubmoduleReason([ROW({ path: "lib", active, action })], btoa("lib"), 0)).toBe(expected);
  });

  test("an inactive skip row stays available, so the service checks decide", () => {
    expect(openSubmoduleReason([ROW({ path: "lib", active: false, action: "skip" })], btoa("lib"), 0)).toBeNull();
  });

  const reader = (active: boolean | null): SubmoduleReader => ({
    read: () => Promise.resolve({ requestId: crypto.randomUUID(), state: "rejected", code: "UNKNOWN_TARGET" } as never),
    cancel: () => {},
    open: () => {},
    reason: () => null,
    active: () => active,
  });
  const notInitialized = { requestId: crypto.randomUUID(), state: "succeeded", result: { pathBytes: btoa("lib"), path: "lib", kind: "submodule", old: "a".repeat(40), new: "b".repeat(40), state: { state: "not-initialized" }, limited: false } };
  const workRead = (snapshotId: string) => {
    const entry = { pathBytes: btoa("lib"), path: "lib", state: "not-initialized" };
    return { snapshotId, more: false, rows: new Map([[btoa("lib"), { entry, extra: null, snapshotId }]]), work: { snapshotId, entries: [entry], extraRows: [], limited: 0, next: null }, failure: "" };
  };
  const section = () => document.querySelector<HTMLElement>('section[aria-label="Submodule lib"]')!;
  const workValue = () => text([...section().querySelectorAll("dt")].find((d) => text(d) === "Working tree")!.nextElementSibling!);

  test.each([
    [false, NOT_ACTIVE],
    [true, INITIALIZE_FIRST],
    [null, INITIALIZE_FIRST],
  ] as const)("the preview note and the Working tree row: active %p", async (active, expected) => {
    await render(<SubmodulePreview path="lib" pathBytes={btoa("lib")} change={notInitialized as never} work={{ read: workRead("s1") as never, snapshotId: "s1" }} reader={reader(active)} />);
    expect([...section().querySelectorAll("p")].map((p) => text(p))).toContain(expected);
    expect(workValue()).toBe(expected);
  });
});

describe("005 FR-021: Delete of a submodule row", () => {
  test("the reason points to Remove submodule", () => {
    expect(DELETE_REASON.submodule).toBe("Arbareto does not delete a submodule here. Use Remove submodule in the Submodules group.");
  });
});
