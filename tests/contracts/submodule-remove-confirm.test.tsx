// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 025 tasks.md T028. Spec FR-020 to FR-033, FR-062. Plan.md D1, D4, "UI states" (Remove, refusal lines), "Texts", boards M3, M4, M5.
//
// - `RemoveConfirm` ({ path, plan, onConfirm, onCancel }) in `SubmoduleConfirm.tsx` is the Remove modal.
// - `SubmodulesGroup` `manage.lines` puts each 025 line under the row of its path. The row menu ends with the danger group.
// - `refusalLine(response, row)` and `removeOutcome(path, response)` in `lines.tsx` give the line texts.

import { afterEach, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { button, buttons, click, menuItem, settle, text } from "./sync-fake";

printOrigin("../../src/frontend/submodules/SubmoduleConfirm.tsx", import.meta.dir);
printOrigin("../../src/frontend/submodules/SubmodulesGroup.tsx", import.meta.dir);
printOrigin("../../src/frontend/submodules/lines.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { RemoveConfirm } = await import("../../src/frontend/submodules/SubmoduleConfirm");
const { SubmodulesGroup } = await import("../../src/frontend/submodules/SubmodulesGroup");
const { refusalLine, removeOutcome } = await import("../../src/frontend/submodules/lines");
type ManageLine = import("../../src/frontend/submodules/lines").ManageLine;
type RemovePlan = import("../../src/frontend/submodules/SubmoduleConfirm").RemovePlan;

const BUSY = "A Git operation is running. Wait for its result, or select Cancel.";
const STORED = ".git/modules/lib/ui";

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

const plan = (fields: Partial<RemovePlan> = {}): RemovePlan => ({
  row: { path: "lib/ui", name: "lib/ui", gitlink: "1".repeat(40), active: true, checkedOut: true, storedRepository: STORED, urlModules: "https://example.invalid/ui.git", urlSettings: "https://example.invalid/ui.git" },
  ignored: { count: 0, paths: [] },
  programs: [],
  steps: [1, 2, 3],
  section: true,
  ...fields,
});
async function confirm(p: RemovePlan) {
  const calls = { confirms: 0, cancels: 0 };
  await render(<RemoveConfirm path="lib/ui" plan={p} onConfirm={() => void calls.confirms++} onCancel={() => void calls.cancels++} />);
  return calls;
}
const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"], [role="dialog"]')!;

describe("the Remove confirmation (plan.md D4, board M4)", () => {
  test("the title, the stored-repository line above the change list, and the three changes", async () => {
    await confirm(plan());
    expect(text(dialog())).toContain("Remove submodule lib/ui?");
    const stays = "The stored repository .git/modules/lib/ui stays. Arbareto does not delete it.";
    const all = text(dialog());
    expect(all.indexOf(stays)).toBeGreaterThan(-1);
    expect(all.indexOf(stays)).toBeLessThan(all.indexOf("Delete the folder lib/ui."));
    expect([...dialog().querySelectorAll('[data-slot="remove-changes"] li')].map((li) => text(li))).toEqual([
      "Delete the folder lib/ui.",
      "Remove the submodule from the index and from .gitmodules. Git stages both changes.",
      "Remove the submodule settings from the repository settings.",
    ]);
  });

  test("T050: a row without a settings section has no settings line", async () => {
    await confirm(plan({ section: false }));
    expect(text(dialog())).not.toContain("Remove the submodule settings from the repository settings.");
  });

  test("a row that is not checked out has no folder step", async () => {
    await confirm(plan({ steps: [2, 3] }));
    expect(text(dialog())).not.toContain("Delete the folder lib/ui.");
  });

  test("Cancel has the first focus and comes before Remove submodule, so Enter acts on Cancel", async () => {
    const calls = await confirm(plan());
    const cancel = button("Cancel", dialog());
    const remove = button("Remove submodule", dialog());
    expect(document.activeElement).toBe(cancel);
    expect(cancel.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(remove.dataset.danger).toBe("true");
    await click(cancel);
    expect(calls).toEqual({ confirms: 0, cancels: 1 });
  });

  test("the ignored line names the count, the first 20 paths, and the rest", async () => {
    const paths = Array.from({ length: 20 }, (_, i) => `build/f${String(i).padStart(2, "0")}.bin`);
    await confirm(plan({ ignored: { count: 143, paths } }));
    expect(text(dialog())).toContain("Remove also deletes 143 ignored files in the submodule folder.");
    expect([...dialog().querySelectorAll("li")].filter((li) => paths.includes(text(li)))).toHaveLength(20);
    expect(text(dialog())).toContain("and 123 more files.");
  });

  test("one ignored file gives the singular form (approved 2026-12-12)", async () => {
    await confirm(plan({ ignored: { count: 1, paths: ["build/one.bin"] } }));
    expect(text(dialog())).toContain("Remove also deletes 1 ignored file in the submodule folder.");
  });

  test("one more file gives and 1 more file. (approved 2026-12-12)", async () => {
    const paths = Array.from({ length: 20 }, (_, i) => `build/f${String(i).padStart(2, "0")}.bin`);
    await confirm(plan({ ignored: { count: 21, paths } }));
    expect(text(dialog())).toContain("and 1 more file.");
  });

  test("no ignored file: no ignored line", async () => {
    await confirm(plan());
    expect(text(dialog())).not.toContain("ignored files");
  });
});

// ---- The group (plan.md D1, "UI states", boards M3 and M5). ----
const ROW = (path: string) => ({ rowId: crypto.randomUUID(), pathBytes: btoa(path), path, name: path, depth: 0, parentRowId: null, url: null, head: null, target: null, remotes: [], action: "none" as const, active: true, notes: [], refusal: null });
const fakeUpdate = (paths: string[]) => ({
  rows: paths.map(ROW),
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
async function group(lines: readonly ManageLine[], blockedReason: string | null = null) {
  const removed: { path: string; name: string | null }[] = [];
  await render(
    <SubmodulesGroup update={fakeUpdate(["lib/a", "lib/ui"])} repository={`r${repositories++}`} runningReason={null} blockedReason={blockedReason} onCancel={() => {}} onTrustReads={() => {}} manage={{ onAdd: () => {}, onInit: () => {}, onSync: () => {}, onRemove: (r) => void removed.push(r), lines }} />,
  );
  return removed;
}
const row = (path: string) => document.querySelector<HTMLElement>(`[role="treeitem"][data-path="${path}"]`)!;
const openMenu = async (path: string) => {
  await act(async () => void row(path).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  await settle();
};
const refused = (reason: string, extra: Record<string, unknown> = {}) => ({ requestId: crypto.randomUUID(), state: "failed", code: "UNSUPPORTED_SUBMODULE", result: { reason, ...extra } });

describe("the row menu (plan.md D1, board M3)", () => {
  test("Remove submodule… sits alone in the danger group Remove from the repository and names the row", async () => {
    const removed = await group([]);
    await openMenu("lib/ui");
    expect(text(document.querySelector('[role="menu"]')!)).toContain("Remove from the repository");
    const item = menuItem("Remove submodule…");
    expect(item.dataset.danger).toBe("true");
    await click(item);
    expect(removed).toEqual([{ path: "lib/ui", name: "lib/ui" }]);
  });

  test("a busy repository shows Remove submodule… unavailable with the reason", async () => {
    const removed = await group([], BUSY);
    await openMenu("lib/ui");
    const item = menuItem("Remove submodule…");
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(text(item)).toContain(BUSY);
    await click(item);
    expect(removed).toEqual([]);
  });
});

describe("refusal lines and results (plan.md 'UI states', board M5)", () => {
  const ui = { path: "lib/ui", name: "lib/ui" };
  test.each([
    ["local-changes", {}, "The submodule has local changes. Commit, stash, or delete them first."],
    ["unpushed", { count: 2 }, "The submodule has 2 commits that are not on a remote. Push them first."],
    ["unpushed", { count: 1 }, "The submodule has 1 commit that is not on a remote. Push it first."],
    ["moved", {}, "The submodule is at another commit than the parent records. Stage or update it first."],
    ["staged", {}, "The submodule has a staged change. Commit or unstage it first."],
    ["no-entry", {}, ".gitmodules does not name this path. Arbareto removes only a submodule from .gitmodules."],
    ["nested", {}, "This submodule has its own submodules. Use Git in a terminal."],
    ["git-directory", {}, 'The submodule keeps its Git folder inside its own folder. Run "git submodule absorbgitdirs" first.'],
    ["gitmodules-changed", {}, "Stage or revert the change to .gitmodules first."],
    ["gitdir-config", {}, "The repository settings set a custom location for submodule Git folders. Use Git in a terminal."],
    ["folder-not-empty", {}, "The folder lib/ui is not empty."],
    ["programs", {}, "The submodule settings name a program that a Git read can start. Use Git in a terminal. Git LFS settings also count."],
    ["active-value", {}, "The setting submodule.lib/ui.active is not true or false. Correct the setting first."],
  ])("reason %s gives its plan.md text", (reason, extra, expected) => {
    expect(refusalLine(refused(reason, extra) as never, ui)).toBe(expected);
  });

  test("a refusal line shows under its row, and its accessible name holds the path", async () => {
    await group([{ key: "refusal:lib/ui", path: "lib/ui", text: "The submodule has local changes. Commit, stash, or delete them first.", refusal: true }]);
    const line = row("lib/ui").querySelector('[data-slot="manage-refusal"]')!;
    expect(line.getAttribute("aria-label")).toBe("lib/ui: The submodule has local changes. Commit, stash, or delete them first.");
    expect(row("lib/a").querySelector('[data-slot="manage-refusal"]')).toBeNull();
  });

  test("the observe line shows the checking text under the row", async () => {
    await group([{ key: "checking:lib/ui", path: "lib/ui", text: "Arbareto reads the Git facts." }]);
    expect(text(row("lib/ui"))).toContain("Arbareto reads the Git facts.");
  });

  const ran = (steps: unknown[], extra: Record<string, unknown> = {}) => ({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "succeeded", result: { action: "submodule-remove", steps, ...extra } });

  test("a done removal names the path", () => {
    const line = removeOutcome("lib/ui", ran([{ step: 1, state: "done" }, { step: 2, state: "done" }, { step: 3, state: "done" }]) as never);
    expect(line.text).toBe("Removed submodule lib/ui. Commit the change to finish.");
  });

  test("without a command, the line names no commands; kept settings of the user get their own text", async () => {
    const line = (steps: unknown[]) => removeOutcome("lib/ui", ran(steps, { stale: true }) as never);
    const kept = line([{ step: 1, state: "done" }, { step: 2, state: "done" }, { step: 3, state: "not-done" }]);
    await group([kept]);
    const at = document.querySelector('[data-slot="manage-line"]')!;
    expect(text(at.querySelector("p")!)).toBe("Git settings for this submodule appeared after your confirmation. Arbareto kept them.");
    expect([...at.querySelectorAll("li > span")].map((s) => text(s))).toEqual(["Deinitialize: Done", "Remove from the index and .gitmodules: Done", "Remove the settings: Not done"]);
    expect(buttons("Copy command", at)).toHaveLength(0);
    expect(line([{ step: 1, state: "done" }, { step: 2, state: "done" }, { step: 3, state: "done" }]).text).toBe("Arbareto did not finish the removal.");
  });

  test("an incomplete removal lists each step state and a copy button for each open step, Unknown included", async () => {
    const line = removeOutcome(
      "lib/ui",
      ran([
        { step: 1, state: "done" },
        { step: 2, state: "not-done", command: "git rm -- lib/ui", exitCode: 128 },
        { step: 3, state: "unknown", command: "git config --local --remove-section submodule.lib/ui" },
      ]) as never,
    );
    await group([line]);
    const at = row("lib/ui");
    expect(text(at)).toContain("Arbareto did not finish the removal. Run the commands for the open steps.");
    expect([...at.querySelectorAll("li > span")].map((s) => text(s))).toEqual(["Deinitialize: Done", "Remove from the index and .gitmodules: Not done", "Remove the settings: Unknown"]);
    expect([...at.querySelectorAll("code")].map((c) => text(c))).toEqual(["git rm -- lib/ui", "git config --local --remove-section submodule.lib/ui"]);
    expect(buttons("Copy command", at)).toHaveLength(2);
  });

  // Main-session decision 2026-12-11 (arbareto-ux "one Tab stop per list"): the row buttons are no Tab stops. The row menu holds them.
  test("the Copy command and Show output buttons of a row line are no Tab stops; the row menu holds them, one group per open step", async () => {
    const copied: string[] = [];
    Object.defineProperty(globalThis.navigator, "clipboard", { configurable: true, value: { writeText: (value: string) => (copied.push(value), Promise.resolve()) } });
    const line = removeOutcome(
      "lib/ui",
      ran([
        { step: 1, state: "done" },
        { step: 2, state: "not-done", command: "git rm -- lib/ui", exitCode: 128, outputTail: "fatal: x\n" },
        { step: 3, state: "unknown", command: "git config --local --remove-section submodule.lib/ui" },
      ]) as never,
    );
    await group([line]);
    const at = row("lib/ui");
    expect([...buttons("Copy command", at), ...buttons("Show output", at)].map((b) => b.tabIndex)).toEqual([-1, -1, -1]);
    await openMenu("lib/ui");
    const groups = [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="group"]')].filter((g) => [...g.querySelectorAll('[role="menuitem"]')].some((i) => i.querySelector('[data-slot="menu-label"]')?.textContent === "Copy command"));
    expect(groups.map((g) => text(document.getElementById(g.getAttribute("aria-labelledby")!)!))).toEqual(["Remove from the index and .gitmodules", "Remove the settings"]);
    await click(groups[1]!.querySelector<HTMLElement>('[role="menuitem"]')!);
    expect(copied).toEqual(["git config --local --remove-section submodule.lib/ui"]);
    await openMenu("lib/ui");
    expect(row("lib/ui").querySelector("pre")).toBeNull();
    await click(menuItem("Show output"));
    expect(text(row("lib/ui").querySelector("pre")!)).toBe("fatal: x");
  });

  test("a line above the rows keeps its buttons as Tab stops", async () => {
    const line = removeOutcome("lib/gone", ran([{ step: 2, state: "not-done", command: "git rm -- lib/gone" }, { step: 3, state: "not-done", command: "git config --local --remove-section submodule.lib/gone" }]) as never);
    await group([line]);
    const above = document.querySelector<HTMLElement>('[data-slot="manage-line"]')!;
    expect(above.closest('[role="tree"]')).toBeNull();
    expect(buttons("Copy command", above).map((b) => b.tabIndex)).toEqual([0, 0]);
  });

  test("a stale run is incomplete even when the finished steps are done", () => {
    const line = removeOutcome("lib/ui", ran([{ step: 2, state: "done" }, { step: 3, state: "not-done", command: "git config --local --remove-section submodule.lib/ui" }], { stale: true }) as never);
    expect(line.text).toBe("Arbareto did not finish the removal. Run the commands for the open steps.");
  });
});
