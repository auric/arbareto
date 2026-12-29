// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { PatchDouble } from "./revert-fake";
import { stubLayout } from "./history-fake";
import type { Mounted, MountOptions } from "./history-revert-fake";

// tasks.md T058 and T100 (feature 013, WP5b). Stories US1 to US5. Spec FR-002, FR-009, FR-013, FR-018, FR-020, FR-021, FR-024, FR-025, FR-032, FR-033, FR-036, FR-042 to FR-047, FR-049 to FR-054, FR-059, FR-062, SC-009, SC-012.
// Plan D3 (the fresh status read after any openDifftool end), D4 (trust), D10, D11, D12. Data-model §1 payloads.

printOrigin("../../src/frontend/history/CommitChanges.tsx", import.meta.dir);
printOrigin("../../src/frontend/changes/ChangesPane.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/file-tools-text.ts", import.meta.dir);

mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children?: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: PatchDouble }));
registerDom();
const H = await import("./history-revert-fake");
const { mountHistory, row, files, key, clickWith, menu, menuItems, historyBody, statusBar, snapshot, succeeded, failed, b64, settle, TOKEN } = H;
const workbench = await import("../../src/frontend/app/Workbench");
const { openFiles, shownDiff, diffBody } = await import("./revert-fake");
const { entry } = await import("./commit-fake");
const { unmountAll, warmWorkbench, mountWorkbench, click: clickFake, createWorld, refList, menuItem: syncMenuItem } = await import("./sync-fake");
await warmWorkbench(workbench);
const { view: remotesView, remote: remoteRow } = await import("./remotes-fake");
const { RUNNING_REASON } = await import("../../src/frontend/components/running-tooltip");
const { menuWorld, A, B, C } = await import("./commit-menu-fake");
const { fixtureId } = await import("./bridge-contract");
const { tagWorld } = await import("./tag-fake");
const { BisectState } = await import("../../src/contracts/envelope");

const { createShortcutHandler } = await import("../../src/frontend/keyboard/shortcuts");
/** The page handler answer for F3 with `target` as the event target. */
const pageF3 = (target: Element) =>
  createShortcutHandler()(
    { key: "F3", code: "F3", keyCode: 114, type: "keydown", repeat: false, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, isComposing: false, getModifierState: () => false, preventDefault: () => {}, composedPath: () => [target] } as never,
    { messageField: null, comparisonPane: null, modalOpen: false, menuOpen: false, commitEnabled: false },
  );
const MATCH_NEXT = { type: "match", direction: "next" } as const;

const clipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, "clipboard");
const copied: string[] = [];
let restoreLayout: () => void = () => {};
beforeAll(() => {
  restoreLayout = stubLayout(800);
  Object.defineProperty(globalThis.navigator, "clipboard", { configurable: true, value: { writeText: (value: string) => (copied.push(value), Promise.resolve()) } });
});
afterAll(() => {
  restoreLayout();
  if (clipboard) Object.defineProperty(globalThis.navigator, "clipboard", clipboard);
  else delete (globalThis.navigator as { clipboard?: unknown }).clipboard;
});
const mounts: Mounted[] = [];
afterEach(async () => {
  for (const m of mounts.splice(0)) await m.unmount();
  await unmountAll();
  copied.length = 0;
  localStorage.clear();
  await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
});
async function mounted(options: MountOptions = {}) {
  const m = await mountHistory(options);
  mounts.push(m);
  return m;
}
const rightClick = async (element: HTMLElement) => {
  await act(async () => void element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  await settle();
};
const labelOf = (item: Element) => item.querySelector('[data-slot="menu-label"]')?.textContent ?? item.textContent ?? "";
const groupLabels = () => [...(menu()?.querySelectorAll('[role="group"]') ?? [])].map((g) => [...g.querySelectorAll('[role="menuitem"]')].map(labelOf));
const item = (label: string) => {
  const all = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')];
  const found = all.find((i) => labelOf(i) === label);
  if (found === undefined) throw new Error(`no menu item "${label}" in ${all.map(labelOf).join(" | ")}`);
  return found;
};
const select = async (label: string) => clickWith(item(label));
const pointer = async (label: string) => clickWith(item(label), { detail: 1 });
/** Opens the submenu of `parent` with ArrowRight. */
const submenu = async (parent: string) => {
  const trigger = item(parent);
  await act(async () => trigger.focus());
  await key(trigger, "ArrowRight");
};
const payload = (m: Mounted, operation: string) => m.sent(operation).at(-1)?.args[0] as Record<string, unknown> | undefined;
const focusRow = async (name: string) => {
  const r = row(name);
  await act(async () => r.focus());
  return r;
};

const GROUPS_013 = [
  ["Open with difftool", "Edit working file", "Open working file", "Open working file with…", "Open this version", "Open this version with…", "Save as…"],
  // Feature 014 spec FR-031: the Workbench passes the 014 path tools, so T, F, and H close group 2. Feature 026 spec FR-002: Find in files… follows Find file….
  ["Show in Explorer", "Copy path(s)", "Blame", "Find file…", "Find in files…", "Show in File tree", "Filter file in grid", "File history"],
  ["Rename / move…", "Stop tracking"],
  ["Sort and group by"],
];
const DESTRUCTIVE_ONE = ["Revert this commit's change…", "Cherry-pick this commit's change…", "Reset file to the version before this commit…", "Reset file to the version in this commit…"];

describe("History row menu (spec FR-049, FR-053)", () => {
  test("a right click, Shift+F10, and the Menu key open the menu with the D11 groups, then the 012 destructive group", async () => {
    await mounted();
    await rightClick(row("a.txt"));
    expect(groupLabels()).toEqual([...GROUPS_013, DESTRUCTIVE_ONE]);
    await key(menu()!, "Escape");
    await key(row("a.txt"), "F10", { shiftKey: true });
    expect(groupLabels()).toEqual([...GROUPS_013, DESTRUCTIVE_ONE]);
    await key(menu()!, "Escape");
    await key(row("a.txt"), "ContextMenu");
    expect(groupLabels()).toEqual([...GROUPS_013, DESTRUCTIVE_ONE]);
    // The case mounts the Workbench and opens three menus: 2 s of work, and 5.8 s on a busy computer, above the 5 s Bun default.
  }, 30_000);
});

describe("F3 owner (spec FR-021; review 017 finding 5)", () => {
  test("with file tools, F3 in the History tree and diff body belongs to the region handler", async () => {
    await mounted();
    expect(pageF3(row("a.txt"))).toBeNull();
    expect(pageF3(historyBody())).toBeNull();
  });

  test("while the status read loads, the History tree and diff body have no 013 handler, so F3 keeps the 002 match action", async () => {
    await mounted({ workspace: "hold" });
    expect(pageF3(row("a.txt"))).toEqual(MATCH_NEXT);
    expect(pageF3(historyBody())).toEqual(MATCH_NEXT);
  });
});

describe("History keys and items send the data-model §1 payloads and no path (spec FR-002, FR-050)", () => {
  // src/a.txt has fileId 0 (history-revert-fake FILES).
  const KEYS: [string, KeyboardEventInit, string, Record<string, unknown>][] = [
    ["F3", {}, "openDifftool", { variant: "parent-commit", source: { fileIds: [0] } }],
    ["F3", { altKey: true }, "openDifftool", { variant: "parent-working", source: { fileIds: [0] } }],
    ["F3", { shiftKey: true, altKey: true }, "openDifftool", { variant: "commit-working", source: { fileIds: [0] } }],
    ["F3", { ctrlKey: true }, "openFile", { version: "revision", verb: "open", source: { fileId: 0 } }],
    ["F3", { ctrlKey: true, shiftKey: true }, "openFile", { version: "revision", verb: "openWith", source: { fileId: 0 } }],
    ["F4", {}, "openFile", { version: "working", verb: "edit", source: { fileId: 0 } }],
    ["F4", { shiftKey: true }, "openFile", { version: "working", verb: "open", source: { fileId: 0 } }],
    ["F4", { ctrlKey: true, shiftKey: true }, "openFile", { version: "working", verb: "openWith", source: { fileId: 0 } }],
    ["s", { ctrlKey: true }, "saveFiles", { fileIds: [0], defaultName: "a.txt" }],
  ];
  for (const [k, init, operation, want] of KEYS) {
    test(`${JSON.stringify(init)} ${k} on a row sends ${operation} ${JSON.stringify(want)}`, async () => {
      const m = await mounted();
      await key(await focusRow("a.txt"), k, init);
      const sent = payload(m, operation)!;
      const changesId = m.changesId();
      const source = want.source as Record<string, unknown> | undefined;
      expect(sent).toEqual({ ...want, repositoryId: expect.any(String), ...(source === undefined ? { changesId } : { source: { changesId, ...source } }) });
      // Data-model §1: `defaultName` is the only text, and it holds no folder part.
      expect(JSON.stringify(sent)).not.toContain("src/");
    });
  }

  test("a held F3 (one keydown, then repeat keydowns) starts exactly one diff tool", async () => {
    const m = await mounted();
    const r = await focusRow("a.txt");
    await key(r, "F3");
    await key(r, "F3", { repeat: true });
    await key(r, "F3", { repeat: true });
    expect(m.sent("openDifftool")).toHaveLength(1);
  });

  test("Shift+F3 in the list does nothing; F3 in the Filter files field keeps the 002 match action and starts no diff tool", async () => {
    const m = await mounted();
    await key(await focusRow("a.txt"), "F3", { shiftKey: true });
    const filter = document.querySelector<HTMLInputElement>('[data-slot="changed-files"] input[aria-label="Filter files"]')!;
    await act(async () => filter.focus());
    await key(filter, "F3");
    expect(m.sent("openDifftool")).toHaveLength(0);
  });

  test("F3 in the History diff body opens Parent → this commit for the shown file", async () => {
    const m = await mounted();
    await clickWith(row("b.txt"));
    await m.serve();
    await key(historyBody(), "F3");
    expect(payload(m, "openDifftool")).toEqual({ repositoryId: expect.any(String), source: { changesId: m.changesId(), fileIds: [1] }, variant: "parent-commit" });
  });

  test("a pointer click on Open with difftool runs Parent → this commit; the submenu items run their variants", async () => {
    const m = await mounted();
    await rightClick(row("a.txt"));
    await pointer("Open with difftool");
    expect((payload(m, "openDifftool") as { variant: string }).variant).toBe("parent-commit");
    await rightClick(row("a.txt"));
    await submenu("Open with difftool");
    await select("This commit → working file");
    expect((payload(m, "openDifftool") as { variant: string }).variant).toBe("commit-working");
  });

  test("marked rows: Save <n> files… and the diff tool send every marked ID in tree order", async () => {
    const m = await mounted();
    await clickWith(row("b.txt"));
    await clickWith(row("c.txt"), { ctrlKey: true });
    await rightClick(row("b.txt"));
    expect(labelOf(item("Save 2 files…"))).toBe("Save 2 files…");
    await select("Save 2 files…");
    expect(payload(m, "saveFiles")).toEqual({ repositoryId: expect.any(String), changesId: m.changesId(), fileIds: [2, 1] });
    await key(await focusRow("b.txt"), "F3");
    expect((payload(m, "openDifftool") as { source: { fileIds: number[] } }).source.fileIds).toEqual([2, 1]);
  });

  test("Show in Explorer sends the source form of revealPath", async () => {
    const m = await mounted();
    await rightClick(row("a.txt"));
    await select("Show in Explorer");
    expect(payload(m, "revealPath")).toEqual({ repositoryId: expect.any(String), source: { changesId: m.changesId(), fileId: 0 } });
  });

  test("B opens the blame view of the row at this commit", async () => {
    const m = await mounted();
    await key(await focusRow("a.txt"), "b");
    const sent = m.sent("readBlame").at(-1)?.args[1] as { source?: unknown } | undefined;
    expect(sent?.source).toEqual({ changesId: m.changesId(), fileId: 0 });
  });

  test("Find file… focuses the Filter files field and shows Ctrl+F", async () => {
    await mounted();
    // The Filter files field sits in the Changes tab. Base UI makes a hidden tab panel inert.
    await clickWith([...document.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === "Changes")!);
    await rightClick(row("a.txt"));
    expect(item("Find file…").getAttribute("aria-keyshortcuts")).toBe("Control+F");
    await select("Find file…");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Filter files");
  });
});

describe("Copy path(s) (spec FR-045)", () => {
  test("relative, full, and distinct paths joined with a line feed", async () => {
    await mounted();
    await clickWith(row("b.txt"));
    await clickWith(row("c.txt"), { ctrlKey: true });
    await rightClick(row("b.txt"));
    await submenu("Copy path(s)");
    expect([...menu()!.ownerDocument.querySelectorAll('[role="menu"]')].length).toBe(2);
    await select("Copy relative path(s)");
    await rightClick(row("b.txt"));
    await submenu("Copy path(s)");
    await select("Copy full path(s)");
    expect(copied).toEqual(["docs/c.txt\nsrc/b.txt", "C:\\repo\\docs\\c.txt\nC:\\repo\\src\\b.txt"]);
  });

  test("a WSL repository adds Copy WSL path(s) with the Linux form", async () => {
    const root = "\\\\wsl.localhost\\Ubuntu\\home\\u\\repo";
    await mounted({ workspace: snapshot({ location: { kind: "wsl", distro: "Ubuntu", git: { path: "/usr/bin/git", version: "2.55.0" } }, identity: { worktreeRoot: root, gitDirectory: `${root}\\.git`, commonDirectory: `${root}\\.git`, indexPath: `${root}\\.git\\index`, objectFormat: "sha1", refFormat: "files" } }) });
    await rightClick(row("a.txt"));
    await submenu("Copy path(s)");
    await select("Copy WSL path(s)");
    await rightClick(row("a.txt"));
    await submenu("Copy path(s)");
    await select("Copy full path(s)");
    expect(copied).toEqual(["/home/u/repo/src/a.txt", `${root}\\src\\a.txt`]);
  });
});

describe("diff tool status and the fresh status read (plan D3, spec FR-018, FR-020)", () => {
  test('the status shows "1 diff tool open" with Close, and Close sends Cancel', async () => {
    const m = await mounted();
    await key(await focusRow("a.txt"), "F3");
    const call = m.pending("openDifftool")!;
    const onProgress = call.args[1] as (event: unknown) => void;
    await act(async () => onProgress({ requestId: "r", operationId: "11111111-1111-4111-8111-111111111111", state: "running", phase: "difftool", counters: { open: 1 } }));
    await settle();
    expect(statusBar()).toContain("1 diff tool open");
    const close = [...document.querySelectorAll("footer button")].find((b) => b.textContent === "Close") as HTMLElement;
    await act(async () => close.click());
    await settle();
    expect(payload(m, "cancel")).toEqual({ operationId: "11111111-1111-4111-8111-111111111111" });
  });

  test("progress open 0 removes the status and Close before the response arrives (review T074 finding 3)", async () => {
    const m = await mounted();
    await key(await focusRow("a.txt"), "F3");
    const onProgress = m.pending("openDifftool")!.args[1] as (event: unknown) => void;
    const progress = (open: number) => act(async () => onProgress({ requestId: "r", operationId: "11111111-1111-4111-8111-111111111111", state: "running", phase: "difftool", counters: { open } }));
    await progress(1);
    await settle();
    expect(statusBar()).toContain("1 diff tool open");
    await progress(0);
    await settle();
    expect(m.pending("openDifftool")).toBeDefined();
    expect(statusBar()).not.toContain("diff tools open");
    expect(statusBar()).not.toContain("diff tool open");
    expect([...document.querySelectorAll("footer button")].some((b) => b.textContent === "Close")).toBe(false);
  });

  const ENDS: [string, unknown, string | null][] = [
    ["succeeded", succeeded({ exits: [0] }), null],
    ["failed GIT_FAILED", failed("GIT_FAILED", { outputTail: "fatal: no such tool" }), "Git stopped: fatal: no such tool."],
    ["canceled", { requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "canceled", code: "CANCELED", repositoryGeneration: 1 }, null],
    ["failed DEADLINE", failed("DEADLINE"), "Arbareto ended the diff tool after 4 hours. Changes that you did not save in the tool are lost."],
  ];
  for (const [name, response, text] of ENDS) {
    test(`an openDifftool end (${name}) starts the fresh workspace status read${text === null ? "" : " and shows its text"}`, async () => {
      const m = await mounted();
      await key(await focusRow("a.txt"), "F3");
      const before = m.sent("readWorkspace").length;
      await m.answer(m.pending("openDifftool"), response);
      expect(m.sent("readWorkspace").length).toBeGreaterThan(before);
      if (text !== null) expect(statusBar()).toContain(text);
    });
  }
});

describe("busy line (SC-010 B1, plan D12 busy line; user decision 2026-12-11)", () => {
  // The first live element of the footer is the Workbench notice slot. `statusBar()` joins every slot, so it cannot tell the slot.
  const notice = () => document.querySelector('footer [role="status"]')?.textContent ?? "";
  const OPERATION = "11111111-1111-4111-8111-111111111111";
  const CASES: [string, string, KeyboardEventInit, string, unknown, string][] = [
    ["F3", "F3", {}, "openDifftool", succeeded({ exits: [0] }), "Opening the diff tool…"],
    ["Shift+F4", "F4", { shiftKey: true }, "openFile", succeeded({}), "Opening the file…"],
    ["Ctrl+F3", "F3", { ctrlKey: true }, "openFile", succeeded({}), "Copying this version…"],
    ["Ctrl+S", "s", { ctrlKey: true }, "saveFiles", succeeded({ saved: 1 }), "Saving…"],
  ];
  for (const [name, k, init, operation, response, text] of CASES) {
    test(`${name} shows "${text}" while ${operation} is held, and its response clears it`, async () => {
      const m = await mounted();
      await key(await focusRow("a.txt"), k, init);
      expect(m.pending(operation)).toBeDefined();
      expect(notice()).toBe(text);
      await m.answer(m.pending(operation), response);
      expect(notice()).not.toContain(text);
    });
  }

  test('Save 2 files… shows "Saving 2 files…" while saveFiles is held', async () => {
    const m = await mounted();
    await clickWith(row("b.txt"));
    await clickWith(row("c.txt"), { ctrlKey: true });
    await key(await focusRow("b.txt"), "s", { ctrlKey: true });
    expect(m.pending("saveFiles")).toBeDefined();
    expect(notice()).toBe("Saving 2 files…");
    await m.answer(m.pending("saveFiles"), succeeded({ saved: 2 }));
    expect(notice()).not.toContain("Saving");
  });

  test("a failed response clears the line and shows the refusal", async () => {
    const m = await mounted();
    await key(await focusRow("a.txt"), "F4", { shiftKey: true });
    expect(notice()).toBe("Opening the file…");
    await m.answer(m.pending("openFile"), failed("WORKBENCH_UNAVAILABLE", { reason: "dangerous" }));
    expect(notice()).not.toContain("Opening the file…");
    expect(statusBar()).toContain("Windows marks this file type as unsafe to open. Use Edit or Show in Explorer.");
  });

  test("TRUST_REQUIRED clears the line while the trust request runs", async () => {
    const m = await mounted();
    await key(await focusRow("a.txt"), "F3", { ctrlKey: true });
    expect(notice()).toBe("Copying this version…");
    await m.answer(m.pending("openFile"), failed("TRUST_REQUIRED"));
    expect(m.sent("approveTrust").at(-1)?.args[1]).toEqual({ action: "open" });
    expect(notice()).not.toContain("Copying this version…");
  });

  test("the first difftool progress event clears the line; the late response does not clear a later line", async () => {
    const m = await mounted();
    await key(await focusRow("a.txt"), "F3");
    const difftool = m.pending("openDifftool")!;
    expect(notice()).toBe("Opening the diff tool…");
    await act(async () => (difftool.args[1] as (event: unknown) => void)({ requestId: "r", operationId: OPERATION, state: "running", phase: "difftool", counters: { open: 1 } }));
    await settle();
    expect(notice()).not.toContain("Opening the diff tool…");
    expect(statusBar()).toContain("1 diff tool open");
    await key(await focusRow("a.txt"), "F4", { shiftKey: true });
    expect(notice()).toBe("Opening the file…");
    await m.answer(difftool, succeeded({ exits: [0] }));
    expect(notice()).toBe("Opening the file…");
  });

  test('Stop tracking shows "Stop tracking" while the review is held, and the run start clears it', async () => {
    const m = await mounted();
    await rightClick(row("a.txt"));
    await select("Stop tracking");
    expect(m.pending("reviewWorkbench")).toBeDefined();
    expect(notice()).toBe("Stop tracking");
    await m.answer(m.pending("reviewWorkbench"), succeeded({ action: "stop-tracking", plan: { path: b64("src/a.txt") }, workbenchToken: TOKEN }));
    expect(m.pending("runWorkbench")).toBeDefined();
    expect(notice()).not.toContain("Stop tracking");
  });

  test("a Stop tracking review refusal clears the line", async () => {
    const m = await mounted();
    await rightClick(row("a.txt"));
    await select("Stop tracking");
    expect(notice()).toBe("Stop tracking");
    await m.answer(m.pending("reviewWorkbench"), failed("WORKBENCH_UNAVAILABLE", { reason: "staged" }));
    expect(notice()).not.toContain("Stop tracking");
    expect(statusBar()).toContain("Unstage the file first.");
  });
});

// Tasks.md T108, spec User Story 3 scenario 5, plan D7 and D12 "Busy line". The shell forwards `saveFiles` only after its dialog returns,
// so the service `accepted` event marks the dialog end. The cases above send no event: they stay on the busy line and the pane status.
describe("Save as status operation with Cancel (tasks.md T108)", () => {
  const notice = () => document.querySelector('footer [role="status"]')?.textContent ?? "";
  const OPERATION = "11111111-1111-4111-8111-111111111111";
  const RUNNING = "A Git operation is running. Its progress and Cancel are in the status bar.";
  const cancelButton = () => [...document.querySelectorAll<HTMLElement>("footer button")].find((b) => b.textContent === "Cancel");
  const accepted = async (m: Mounted) => {
    const call = m.pending("saveFiles")!;
    await act(async () => (call.args[1] as (event: unknown) => void)({ requestId: "r", operationId: OPERATION, state: "accepted", counters: {} }));
    await settle();
    return call;
  };
  const canceled = (result: unknown) => ({ requestId: crypto.randomUUID(), operationId: OPERATION, state: "canceled", code: "CANCELED", repositoryGeneration: 1, result });

  test("the busy line covers the dialog; accepted hands over to the status operation with the same text and Cancel; Cancel sends its operationId; canceled {removed} ends it", async () => {
    const m = await mounted();
    await clickWith(row("b.txt"));
    await clickWith(row("c.txt"), { ctrlKey: true });
    await key(await focusRow("b.txt"), "s", { ctrlKey: true });
    expect({ notice: notice(), cancel: cancelButton() }).toEqual({ notice: "Saving 2 files…", cancel: undefined });
    const call = await accepted(m);
    expect(notice()).not.toContain("Saving");
    expect(statusBar()).toContain("Saving 2 files…");
    await act(async () => cancelButton()!.click());
    await settle();
    expect(payload(m, "cancel")).toEqual({ operationId: OPERATION });
    await m.answer(call, canceled({ removed: 1 }));
    expect(cancelButton()).toBeUndefined();
    expect(statusBar()).toContain("Save 2 files canceled");
  });

  test("while the save runs, Git actions wait: Stop tracking takes the running reason, and Ctrl+S sends no second save", async () => {
    const m = await mounted();
    await key(await focusRow("a.txt"), "s", { ctrlKey: true });
    const call = await accepted(m);
    await rightClick(row("b.txt"));
    expect(item("Stop tracking").querySelector<HTMLElement>('[data-slot="menu-reason"]')?.textContent).toBe(RUNNING);
    await key(menu()!, "Escape");
    await key(await focusRow("b.txt"), "s", { ctrlKey: true });
    expect(m.sent("saveFiles").length).toBe(1);
    await m.answer(call, succeeded({ saved: 1 }));
    expect(cancelButton()).toBeUndefined();
    expect(statusBar()).toContain("Arbareto saved src/a.txt.");
  });

  test("TRUST_REQUIRED after accepted removes the operation and Cancel while the trust request runs", async () => {
    const m = await mounted();
    await key(await focusRow("a.txt"), "s", { ctrlKey: true });
    const call = await accepted(m);
    expect(cancelButton()).toBeDefined();
    await m.answer(call, failed("TRUST_REQUIRED"));
    expect(m.sent("approveTrust").at(-1)?.args[1]).toEqual({ action: "revision" });
    expect(cancelButton()).toBeUndefined();
    expect(statusBar()).not.toContain("Saving…");
  });

  test("exists after accepted ends the operation with the text and the list of existing targets", async () => {
    const m = await mounted();
    await clickWith(row("b.txt"));
    await clickWith(row("c.txt"), { ctrlKey: true });
    await key(await focusRow("b.txt"), "s", { ctrlKey: true });
    await m.answer(await accepted(m), failed("WORKBENCH_UNAVAILABLE", { reason: "exists", paths: [b64("c.txt"), b64("b.txt")], more: 0 }));
    expect(statusBar()).toContain("These files exist already. Arbareto wrote nothing:");
    const area = document.querySelector('section[data-slot="status-area"]')!;
    expect([...area.querySelectorAll("p.break-all")].map((p) => p.textContent)).toEqual(["c.txt", "b.txt"]);
    expect(statusBar()).not.toContain("did not complete");
    expect(cancelButton()).toBeUndefined();
  });

  test("a refusal after accepted ends the operation with its text", async () => {
    const m = await mounted();
    await key(await focusRow("a.txt"), "s", { ctrlKey: true });
    await m.answer(await accepted(m), failed("WORKBENCH_UNAVAILABLE", { reason: "in-repository" }));
    expect(statusBar()).toContain("Save as does not write into this repository. Use Reset file to the version in this commit.");
    expect(cancelButton()).toBeUndefined();
  });

  test("a Cancel after the files exist ends with the saved text (contract Δ7 canceled {saved})", async () => {
    const m = await mounted();
    await key(await focusRow("a.txt"), "s", { ctrlKey: true });
    await m.answer(await accepted(m), canceled({ saved: 1 }));
    expect(statusBar()).toContain("Arbareto saved src/a.txt.");
    expect(statusBar()).not.toContain("canceled");
  });

  test("while an operation runs, Save as follows the running rule: the reason only in the tooltip, and Ctrl+S sends nothing (004 plan.md D15)", async () => {
    const m = await mounted();
    await rightClick(row("a.txt"));
    await select("Stop tracking");
    await m.answer(m.pending("reviewWorkbench"), succeeded({ action: "stop-tracking", plan: { path: b64("src/a.txt") }, workbenchToken: TOKEN }));
    expect(m.pending("runWorkbench")).toBeDefined();
    await rightClick(row("b.txt"));
    const reason = item("Save as…").querySelector<HTMLElement>('[data-slot="menu-reason"]');
    expect(reason?.textContent).toBe(RUNNING);
    expect(reason?.hidden).toBe(true);
    await key(menu()!, "Escape");
    const before = statusBar();
    await key(await focusRow("b.txt"), "s", { ctrlKey: true });
    expect(m.sent("saveFiles").length).toBe(0);
    expect(statusBar()).toBe(before);
  });

  test("an accepted event while another operation holds the status bar leaves that operation there; the save result goes to the pane status (plan D12 note of 2026-12-11)", async () => {
    const m = await mounted();
    await key(await focusRow("a.txt"), "s", { ctrlKey: true });
    await rightClick(row("b.txt"));
    await select("Stop tracking");
    await m.answer(m.pending("reviewWorkbench"), succeeded({ action: "stop-tracking", plan: { path: b64("src/b.txt") }, workbenchToken: TOKEN }));
    expect(statusBar()).toContain("Stop tracking in ");
    const call = await accepted(m);
    expect(statusBar()).toContain("Stop tracking in ");
    await m.answer(call, succeeded({ saved: 1 }));
    expect(statusBar()).toContain("Stop tracking in ");
    expect(statusBar()).toContain("Arbareto saved src/a.txt.");
  });

  // Plan D7: other Git actions wait during a save. A save that starts during a review collides with the run that the review starts.
  const collide = async (m: Mounted, save: () => Promise<unknown>) => {
    await rightClick(row("a.txt"));
    await select("Stop tracking");
    await save();
    expect(m.sent("saveFiles").length).toBe(1);
    await m.answer(m.pending("reviewWorkbench"), succeeded({ action: "stop-tracking", plan: { path: b64("src/a.txt") }, workbenchToken: TOKEN }));
    expect(m.pending("runWorkbench")).toBeDefined();
    return accepted(m);
  };

  test("a save without Cancel still blocks Git actions after the other operation ends, until its own response (plan D7)", async () => {
    const m = await mounted();
    const call = await collide(m, async () => key(await focusRow("b.txt"), "s", { ctrlKey: true }));
    await m.answer(m.pending("runWorkbench"), succeeded({ action: "stop-tracking", outcome: "untracked" }));
    await m.serve();
    // The repository switch waits too: the switcher entries stay disabled until the save response.
    const switcherDisabled = async () => {
      await clickWith(document.querySelector<HTMLElement>('header button[aria-keyshortcuts="Control+R"]')!);
      await m.answer(m.pending("listRecentRepositories"), succeeded({ entries: [] }));
      const option = document.querySelector<HTMLElement>('[role="listbox"][aria-label="Recent repositories"] [role="option"]')!;
      const disabled = option.getAttribute("aria-disabled");
      await key(option, "Escape");
      return disabled;
    };
    expect(await switcherDisabled()).toBe("true");
    await rightClick(row("c.txt"));
    const reason = item("Stop tracking").querySelector<HTMLElement>('[data-slot="menu-reason"]');
    expect(reason?.textContent).toBe(RUNNING);
    expect(reason?.hidden).toBe(true);
    await select("Stop tracking");
    await key(await focusRow("c.txt"), "s", { ctrlKey: true });
    expect({ reviews: m.sent("reviewWorkbench").length, saves: m.sent("saveFiles").length }).toEqual({ reviews: 1, saves: 1 });
    // The Workbench `blocked` state: the Repository menu shows the 001 running reason on Update submodules.
    const trigger = [...document.querySelectorAll<HTMLElement>('[role="menubar"] [role="menuitem"]')].find((e) => e.textContent === "Repository")!;
    await act(async () => trigger.focus());
    await clickWith(trigger);
    const update = [...document.querySelectorAll<HTMLElement>('[data-slot="menubar-content"] [role="menuitem"]')].find((e) => e.textContent === "Update submodules")!;
    expect(document.getElementById(update.getAttribute("aria-describedby") ?? "")?.textContent).toBe("A Git operation is running. Wait for its result, or select Cancel.");
    await key(update, "Escape");
    await m.answer(call, succeeded({ saved: 1 }));
    expect(await switcherDisabled()).toBeNull();
    await rightClick(row("c.txt"));
    expect(item("Stop tracking").querySelector('[data-slot="menu-reason"]')).toBeNull();
    // The case works through several menus of the full Workbench. It takes over 5 s on a busy computer, above the Bun default.
  }, 30_000);

  // Feature 022 plan.md D16: the remote node menu takes its busy reason from the Workbench getter. Plan D7 makes a save without Cancel a running state.
  test("a save without Cancel keeps the 022 remote node items unavailable after the other operation ends, until its own response (plan D7, 022 plan.md D16)", async () => {
    const m = await mounted();
    await m.answer(m.pending("readRefs"), succeeded(refList(createWorld())));
    await m.answer(m.pending("listRemotes"), succeeded(remotesView([remoteRow("origin")])));
    const call = await collide(m, async () => key(await focusRow("b.txt"), "s", { ctrlKey: true }));
    await m.answer(m.pending("runWorkbench"), succeeded({ action: "stop-tracking", outcome: "untracked" }));
    await m.serve();
    const toggle = document.querySelector<HTMLElement>('button[aria-label="Show references"]');
    if (toggle !== null && toggle.getAttribute("aria-expanded") !== "true") await clickWith(toggle);
    const tree = () => [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')];
    const group = tree().find((i) => (i.getAttribute("aria-label") ?? "").startsWith("Remotes,"))!;
    if (group.getAttribute("aria-expanded") !== "true") await clickWith(group);
    const node = () => tree().find((i) => (i.getAttribute("aria-label") ?? "").startsWith("origin, folder,"))!;
    const reasons = async () => {
      await key(node(), "F10", { shiftKey: true });
      const shown = ["Manage remotes…", "Prune…", "Rename…", "Remove…"].map((label) => {
        const found = syncMenuItem(label);
        return found.getAttribute("aria-disabled") === "true" ? document.getElementById(found.getAttribute("aria-describedby") ?? "")?.textContent : null;
      });
      await key(menu()!, "Escape");
      return shown;
    };
    expect(await reasons()).toEqual([null, RUNNING_REASON, RUNNING_REASON, RUNNING_REASON]);
    await m.answer(call, succeeded({ saved: 1 }));
    expect(await reasons()).toEqual([null, null, null, null]);
    // The case works through several menus of the full Workbench. It takes over 5 s on a busy computer, above the Bun default.
  }, 30_000);

  // Feature 017 spec FR-017: `useTagActions` takes `waiting`, so a save without Cancel blocks the tag actions.
  test("a save without Cancel keeps the 017 tag menu actions unavailable after the other operation ends, until its own response (plan D7)", async () => {
    const m = await mounted();
    await m.answer(m.pending("readRefs"), tagWorld().answers.readRefs!([]));
    const call = await collide(m, async () => key(await focusRow("b.txt"), "s", { ctrlKey: true }));
    await m.answer(m.pending("runWorkbench"), succeeded({ action: "stop-tracking", outcome: "untracked" }));
    await m.serve();
    const toggle = document.querySelector<HTMLElement>('button[aria-label="Show references"]');
    if (toggle !== null && toggle.getAttribute("aria-expanded") !== "true") await clickWith(toggle);
    const filter = document.querySelector<HTMLInputElement>('input[aria-label="Filter references"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(filter, "v1.0");
      filter.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    const tag = () => [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((i) => (i.getAttribute("aria-label") ?? "").startsWith("v1.0,"))!;
    const unavailable = async () => {
      await rightClick(tag());
      const shown = ["Push tag…", "Delete tag…", "Delete tag on remote…"].map((label) => syncMenuItem(label).getAttribute("aria-disabled") === "true");
      await key(menu()!, "Escape");
      return shown;
    };
    expect(await unavailable()).toEqual([true, true, true]);
    await m.answer(call, succeeded({ saved: 1 }));
    expect(await unavailable()).toEqual([false, false, false]);
  });

  // Plan D7: the 024 bisect bar and the 025 Add submodule panel take `waiting`, not `running`.
  test("a save without Cancel keeps the 024 bisect bar actions unavailable and the 025 Add submodule reason quiet, until its own response (plan D7)", async () => {
    const m = await mounted({ workspace: snapshot({ bisect: "active" }) });
    await m.answer(m.pending("readBisect"), succeeded(BisectState.parse({ state: "testing", bad: A, good: [C], skip: [], head: B, rangeCount: 2, ancestorsOk: true, mergeBase: null, firstBad: null, subject: null, possible: null, headMarked: false })));
    const trigger = [...document.querySelectorAll<HTMLElement>('[role="menubar"] [role="menuitem"]')].find((e) => e.textContent === "Repository")!;
    await act(async () => trigger.focus());
    await clickWith(trigger);
    await clickWith([...document.querySelectorAll<HTMLElement>('[data-slot="menubar-content"] [role="menuitem"]')].find((e) => e.textContent === "Add submodule…")!);
    const call = await collide(m, async () => key(await focusRow("b.txt"), "s", { ctrlKey: true }));
    await m.answer(m.pending("runWorkbench"), succeeded({ action: "stop-tracking", outcome: "untracked" }));
    await m.serve();
    const good = () => [...document.querySelectorAll<HTMLElement>('section[aria-label="Bisect"] button')].find((b) => b.textContent === "Good")!;
    const addReason = () => [...document.querySelectorAll<HTMLElement>("section h2")].find((h) => h.textContent === "Add submodule")!.closest("section")!.querySelector('[data-slot="panel-foot"] > span');
    expect(good().getAttribute("aria-disabled")).toBe("true");
    expect(addReason()?.textContent).toBe(RUNNING_REASON);
    expect(addReason()?.className).toBe("sr-only");
    await m.answer(call, succeeded({ saved: 1 }));
    expect(good().getAttribute("aria-disabled")).toBe("false");
  });

  test("an exists result of a save without Cancel leaves the other operation and its outcome in the status bar; the pane status gets the text", async () => {
    const m = await mounted();
    const call = await collide(m, async () => {
      await clickWith(row("b.txt"));
      await clickWith(row("c.txt"), { ctrlKey: true });
      await key(await focusRow("b.txt"), "s", { ctrlKey: true });
    });
    await m.answer(call, failed("WORKBENCH_UNAVAILABLE", { reason: "exists", paths: [b64("dst/b.txt"), b64("dst/c.txt")], more: 0 }));
    // Plan.md D7 (approved 2026-12-14): the pane status cannot show the list, so its text ends with a period, not a colon.
    expect(statusBar()).toContain("Stop tracking in ");
    expect(statusBar()).toContain("Some target files exist already. Arbareto wrote nothing.");
    expect(statusBar()).not.toContain("Arbareto wrote nothing:");
    await m.answer(m.pending("runWorkbench"), succeeded({ action: "stop-tracking", outcome: "untracked" }));
    expect(statusBar()).toContain("Git no longer tracks src/a.txt.");
    expect(statusBar()).toContain("Some target files exist already. Arbareto wrote nothing.");
  });

  test("a result text that cannot be read still ends the status operation with the 001 failure text", async () => {
    const m = await mounted();
    await clickWith(row("b.txt"));
    await clickWith(row("c.txt"), { ctrlKey: true });
    await key(await focusRow("b.txt"), "s", { ctrlKey: true });
    // `%` is not base64, so `atob` in `saveText` throws.
    await m.answer(await accepted(m), failed("WORKBENCH_UNAVAILABLE", { reason: "exists", paths: ["%"], more: 0 }));
    expect(cancelButton()).toBeUndefined();
    expect(statusBar()).toContain("Save 2 files did not complete: ");
    expect(statusBar()).toContain("WORKBENCH_UNAVAILABLE");
  });
});

describe("trust (plan D4, spec FR-016, FR-059)", () => {
  const CASES: [string, KeyboardEventInit, string, string][] = [
    ["F3", {}, "openDifftool", "difftool"],
    ["F4", {}, "openFile", "open"],
    ["F3", { ctrlKey: true }, "openFile", "open"],
    ["s", { ctrlKey: true }, "saveFiles", "revision"],
  ];
  for (const [k, init, operation, action] of CASES) {
    test(`${operation} with TRUST_REQUIRED asks with the action ${action}`, async () => {
      const m = await mounted();
      await key(await focusRow("a.txt"), k, init);
      await m.answer(m.pending(operation), failed("TRUST_REQUIRED"));
      expect(m.sent("approveTrust").at(-1)?.args[1]).toEqual({ action });
    });
  }
});

describe("refusal texts (plan D12)", () => {
  const T = {
    dangerousWorking: "Windows marks this file type as unsafe to open. Use Edit or Show in Explorer.",
    dangerousVersion: "Windows marks this file type as unsafe to open. Use Save as… to get a copy.",
  };
  const CASES: [string, string, KeyboardEventInit, unknown, string][] = [
    ["no-difftool", "F3", {}, failed("WORKBENCH_UNAVAILABLE", { reason: "no-difftool" }), "Set a diff tool in Settings."],
    ["no-difference", "F3", { altKey: true }, failed("WORKBENCH_UNAVAILABLE", { reason: "no-difference" }), "The versions are equal. Git opens no diff tool."],
    ["dangerous, working", "F4", { shiftKey: true }, failed("WORKBENCH_UNAVAILABLE", { reason: "dangerous" }), T.dangerousWorking],
    ["dangerous, version", "F3", { ctrlKey: true }, failed("WORKBENCH_UNAVAILABLE", { reason: "dangerous" }), T.dangerousVersion],
    ["no-edit-verb", "F4", {}, failed("WORKBENCH_UNAVAILABLE", { reason: "no-edit-verb" }), "Windows has no edit program for this file type. Use Open with…."],
    ["in-repository", "s", { ctrlKey: true }, failed("WORKBENCH_UNAVAILABLE", { reason: "in-repository" }), "Save as does not write into this repository. Use Reset file to the version in this commit."],
    ["Save as unreadable", "s", { ctrlKey: true }, failed("WORKBENCH_UNAVAILABLE", { reason: "unreadable" }), "Arbareto cannot check this folder. Pick another folder."],
    ["version limit", "F3", { ctrlKey: true }, failed("OUTPUT_LIMIT"), "This version is larger than 512 MiB."],
    ["save limit", "s", { ctrlKey: true }, failed("OUTPUT_LIMIT"), "Arbareto saves at most 1,000 files and 2 GiB at a time."],
  ];
  for (const [name, k, init, response, text] of CASES) {
    test(`${name}: ${text}`, async () => {
      const m = await mounted();
      await key(await focusRow("a.txt"), k, init);
      const operation = k === "s" ? "saveFiles" : k === "F3" && init.ctrlKey !== true ? "openDifftool" : "openFile";
      await m.answer(m.pending(operation), response);
      expect(statusBar()).toContain(text);
    });
  }

  test("exists: the text and the list of existing targets", async () => {
    const m = await mounted();
    await clickWith(row("b.txt"));
    await clickWith(row("c.txt"), { ctrlKey: true });
    await key(await focusRow("b.txt"), "s", { ctrlKey: true });
    await m.answer(m.pending("saveFiles"), failed("WORKBENCH_UNAVAILABLE", { reason: "exists", paths: [b64("c.txt"), b64("b.txt")], more: 0 }));
    expect(statusBar()).toContain("These files exist already. Arbareto wrote nothing:");
    // Board 14 d: the area lists the paths in the service order, and it adds no failure line.
    const area = document.querySelector('section[data-slot="status-area"]')!;
    expect([...area.querySelectorAll("p.break-all")].map((p) => p.textContent)).toEqual(["c.txt", "b.txt"]);
    expect(statusBar()).not.toContain("did not complete");
    expect(area.querySelector("code")).toBeNull();
  });

  test("Save as of one file states its result", async () => {
    const m = await mounted();
    await key(await focusRow("a.txt"), "s", { ctrlKey: true });
    await m.answer(m.pending("saveFiles"), succeeded({ saved: 1 }));
    expect(statusBar()).toContain("Arbareto saved src/a.txt.");
  });
});

describe("Rename / move and Stop tracking (spec FR-036 to FR-042)", () => {
  const rename = async (m: Mounted, to: string) => {
    await key(await focusRow("a.txt"), "F2");
    const field = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
    expect(field.value).toBe("src/a.txt");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, to);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await key(field, "Enter");
    return m.pending("reviewWorkbench");
  };

  test("F2 opens the dialog; Rename sends rename-file with the new path bytes, then runs and states the result", async () => {
    const m = await mounted();
    const review = await rename(m, "src/main.ts");
    expect(review!.args[1]).toEqual({ action: "rename-file", snapshotId: m.snapshot.snapshotId, changesId: m.changesId(), fileId: 0, to: b64("src/main.ts") });
    await m.answer(review, succeeded({ action: "rename-file", plan: { from: b64("src/a.txt"), to: b64("src/main.ts") }, workbenchToken: TOKEN }));
    expect(m.pending("runWorkbench")?.args[1]).toEqual({ workbenchToken: TOKEN, start: true });
    await m.answer(m.pending("runWorkbench"), succeeded({ action: "rename-file", outcome: "renamed" }));
    expect(statusBar()).toContain("Arbareto renamed src/a.txt to src/main.ts.");
  });

  test("a review refusal shows its reason in the dialog (target-exists)", async () => {
    const m = await mounted();
    const review = await rename(m, "src/b.txt");
    await m.answer(review, failed("WORKBENCH_UNAVAILABLE", { reason: "target-exists" }));
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe("src/b.txt exists already.");
  });

  test("Rename / move… from the menu opens the dialog with the focus in New path", async () => {
    await mounted();
    await rightClick(row("a.txt"));
    await select("Rename / move…");
    await settle();
    const field = document.querySelector<HTMLInputElement>('[role="dialog"] input');
    expect(field?.value).toBe("src/a.txt");
    expect(document.activeElement).toBe(field);
  });

  test("a review refusal shows its reason in the dialog (target-name)", async () => {
    const m = await mounted();
    const review = await rename(m, "src/con/a.txt");
    await m.answer(review, failed("WORKBENCH_UNAVAILABLE", { reason: "target-name" }));
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe("A part of src/con/a.txt is not a valid file name.");
  });

  const RUNS: [string, Record<string, unknown>, string][] = [
    ["both-names", { outcome: "both-names" }, "The index moved. The file now has two names: src/a.txt and src/main.ts. Remove src/a.txt yourself."],
    ["index-only reason", { outcome: "index-only", reason: "target-exists" }, "The index moved. The file did not move: src/main.ts exists already."],
    ["index-only code", { outcome: "index-only", code: "INVALID_REQUEST" }, "The index moved. The file did not move: Arbareto got no move result (INVALID_REQUEST)."],
    ["index-only error", { outcome: "index-only", error: "access-denied" }, "The index moved. The file did not move: WSL could not move the file (access-denied)."],
  ];
  for (const [name, result, text] of RUNS) {
    test(`the run result ${name} shows its D12 text`, async () => {
      const m = await mounted();
      const review = await rename(m, "src/main.ts");
      await m.answer(review, succeeded({ action: "rename-file", plan: { from: b64("src/a.txt"), to: b64("src/main.ts") }, workbenchToken: TOKEN }));
      await m.answer(m.pending("runWorkbench"), succeeded({ action: "rename-file", ...result }));
      expect(statusBar()).toContain(text);
    });
  }

  test("Stop tracking sends stop-tracking, runs with no confirmation, and states the result", async () => {
    const m = await mounted();
    await rightClick(row("a.txt"));
    await select("Stop tracking");
    const review = m.pending("reviewWorkbench");
    expect(review!.args[1]).toEqual({ action: "stop-tracking", snapshotId: m.snapshot.snapshotId, changesId: m.changesId(), fileId: 0 });
    await m.answer(review, succeeded({ action: "stop-tracking", plan: { path: b64("src/a.txt") }, workbenchToken: TOKEN }));
    await m.answer(m.pending("runWorkbench"), succeeded({ action: "stop-tracking", outcome: "untracked" }));
    expect(statusBar()).toContain("Git no longer tracks src/a.txt. The file stays on disk. Commit to remove it from the repository.");
  });

  test("while a run is pending, Rename and Stop tracking follow the running rule: the reason only in the tooltip, and F2 shows no status (004 plan.md D15)", async () => {
    const m = await mounted();
    await rightClick(row("a.txt"));
    await select("Stop tracking");
    await m.answer(m.pending("reviewWorkbench"), succeeded({ action: "stop-tracking", plan: { path: b64("src/a.txt") }, workbenchToken: TOKEN }));
    expect(m.pending("runWorkbench")).toBeDefined();
    await rightClick(row("b.txt"));
    for (const label of ["Rename / move…", "Stop tracking"]) {
      const reason = item(label).querySelector<HTMLElement>('[data-slot="menu-reason"]');
      expect(reason?.textContent).toBe("A Git operation is running. Its progress and Cancel are in the status bar.");
      expect(reason?.hidden).toBe(true);
    }
    await key(menu()!, "Escape");
    const before = statusBar();
    await key(await focusRow("b.txt"), "F2");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(statusBar()).toBe(before);
  });

  test("Stop tracking refused with staged shows Unstage the file first.", async () => {
    const m = await mounted();
    await rightClick(row("a.txt"));
    await select("Stop tracking");
    await m.answer(m.pending("reviewWorkbench"), failed("WORKBENCH_UNAVAILABLE", { reason: "staged" }));
    expect(statusBar()).toContain("Unstage the file first.");
  });
});

describe("Sort and group by (plan D10, spec FR-047)", () => {
  const FILES = [{ path: "src/b.md" }, { path: "src/a.txt", status: "added" as const }, { path: "docs/c.json", status: "deleted" as const }];
  const shown = () => [...files().querySelectorAll('[role="treeitem"]')].map((i) => i.getAttribute("aria-label")!.split(", ")[0]);
  const choose = async (label: string) => {
    await rightClick(row(shown().find((n) => n!.includes("."))!));
    await submenu("Sort and group by");
    await select(label);
  };

  test("grouping reads the group value of each file once (review 017 finding 2)", async () => {
    const { commitRows, extensionOf } = await import("../../src/frontend/history/CommitChanges");
    const entries = Array.from({ length: 200 }, (_, fileId) => ({ fileId, status: "modified", kind: "file", pathBytes: b64(`src/f${fileId}.${fileId % 3 === 0 ? "ts" : "md"}`) })) as never as Parameters<typeof commitRows>[0];
    const real = globalThis.atob;
    let calls = 0;
    globalThis.atob = (data: string) => (calls++, real(data));
    try {
      extensionOf(entries[0]!.pathBytes);
      const perFile = calls;
      calls = 0;
      commitRows(entries, "flat", new Set(), undefined, "extension");
      expect(calls).toBe(entries.length * perFile);
    } finally {
      globalThis.atob = real;
    }
  });

  test("Extension, flat orders by the extension; Status, flat by the status; the radio item shows the choice", async () => {
    await mounted({ files: FILES });
    await choose("Extension, flat");
    expect(shown()).toEqual(["c.json", "b.md", "a.txt"]);
    await choose("Status, flat");
    expect(shown()).toEqual(["a.txt", "c.json", "b.md"]);
    await rightClick(row("a.txt"));
    await submenu("Sort and group by");
    expect(item("Status, flat").getAttribute("aria-checked")).toBe("true");
  });

  test("Extension, tree puts the path tree of each extension under a group row", async () => {
    await mounted({ files: FILES });
    await choose("Extension, tree");
    expect([...files().querySelectorAll('[role="treeitem"]')].map((i) => i.getAttribute("aria-label"))).toEqual(["json, 1", "docs, 1", "c.json, deleted", "md, 1", "src, 1", "b.md, modified", "txt, 1", "src, 1", "a.txt, added"]);
  });

  test("the choice survives a remount and a profile reload", async () => {
    const first = await mounted({ files: FILES });
    await choose("Extension, flat");
    await first.unmount();
    mounts.splice(mounts.indexOf(first), 1);
    await mounted({ files: FILES });
    expect(shown()).toEqual(["c.json", "b.md", "a.txt"]);
  });
});

describe("Commit view rows (plan D11, spec FR-014, FR-054)", () => {
  const unstaged = () => entry("unstaged", "login.ts", { xy: ".M", modes: ["100644", "100644", "100644"] });
  const staged = () => entry("staged", "app.ts", { xy: "M.", modes: ["100644", "100644", "100644"] });
  const commitRow = (name: string) => document.querySelector<HTMLElement>(`[data-file-tree] [role="treeitem"][aria-label^="${name}"]`)!;
  const sentTo = (calls: { operation: string; args: unknown[] }[], operation: string) => calls.filter((c) => c.operation === operation).at(-1)?.args[0] as Record<string, unknown> | undefined;

  test("the four items close group 1 after Show in Explorer and before Revert file…", async () => {
    const e = unstaged();
    await openFiles(workbench, [e]);
    await rightClick(commitRow("login.ts"));
    const flat = menuItems().map(labelOf);
    const at = flat.indexOf("Show in Explorer");
    expect(flat.slice(at, at + 6)).toEqual(["Show in Explorer", "Open with difftool", "Edit file", "Open file", "Open file with…", "Revert file…"]);
    for (const label of ["Rename / move…", "Stop tracking", "Copy path(s)"]) expect(flat).not.toContain(label);
  });

  test("F3, F4, Shift+F4, and Ctrl+Shift+F4 on an unstaged row and F3 on a staged row send their payloads", async () => {
    const a = unstaged();
    const b = staged();
    const { double } = await openFiles(workbench, [a, b]);
    const r = commitRow("login.ts");
    await act(async () => r.focus());
    await key(r, "F3");
    expect(sentTo(double.calls, "openDifftool")).toEqual({ repositoryId: expect.any(String), source: { snapshotId: expect.any(String), entryIds: [a.entryId], list: "unstaged" } });
    await key(r, "F4");
    expect(sentTo(double.calls, "openFile")).toEqual({ repositoryId: expect.any(String), source: { entryId: a.entryId }, version: "working", verb: "edit" });
    await key(r, "F4", { shiftKey: true });
    expect((sentTo(double.calls, "openFile") as { verb: string }).verb).toBe("open");
    await key(r, "F4", { ctrlKey: true, shiftKey: true });
    expect((sentTo(double.calls, "openFile") as { verb: string }).verb).toBe("openWith");
    const s = commitRow("app.ts");
    await act(async () => s.focus());
    await key(s, "F3");
    expect((sentTo(double.calls, "openDifftool") as { source: unknown }).source).toEqual({ snapshotId: expect.any(String), entryIds: [b.entryId], list: "staged" });
  });

  test("F3 in the comparison body runs the variant of the shown row", async () => {
    const { double, file } = await shownDiff(workbench);
    await key(diffBody(), "F3");
    expect((sentTo(double.calls, "openDifftool") as { source: unknown }).source).toEqual({ snapshotId: expect.any(String), entryIds: [file.entryId], list: "unstaged" });
  });
});

describe("stash part rows (spec FR-062; tasks.md T100)", () => {
  // Feature 015 data-model §1: stash@{0} = W0 with parents [A, I0]. Its working part lists src/lexer.ts.
  const W0 = "e0e0e0e0e0e0".padEnd(40, "5");
  const I0 = "e1e1e1e1e1e1".padEnd(40, "6");
  const VIEWS = { working: fixtureId(0x1501), staged: fixtureId(0x1502), untracked: fixtureId(0x1503) };
  const WORKING = fixtureId(0x1610);
  const person = { name: "A", email: "a@example.invalid" };
  function world() {
    const w = menuWorld();
    const rows = [
      { oid: W0, parents: [A], labels: [{ kind: "stash", name: "stash", invalidUtf8: false }] },
      { oid: A, parents: [B], labels: [{ kind: "branch", name: "main", invalidUtf8: false }] },
      { oid: B, parents: [C], labels: [] },
      { oid: C, parents: [], labels: [] },
    ];
    w.oids = rows.map((r) => r.oid);
    w.answers.readHistoryRows = (args) => {
      const p = args[1] as { at: Record<string, unknown>; count: number; text: string };
      const first = "row" in p.at ? (p.at.row as number) : "oid" in p.at ? w.oids.indexOf(p.at.oid as string) : rows.length - 1;
      const counts = { rowCount: rows.length, lanes: 1, complete: true, bytes: 1024 };
      const found = first < 0 || first >= rows.length ? [] : rows.slice(first, first + p.count);
      if (found.length === 0) return succeeded({ target: "none", ...counts });
      return succeeded({
        target: "found",
        cut: false,
        ...counts,
        rows: found.map((r, k) => ({
          index: first + k,
          oid: r.oid,
          parents: r.parents,
          cell: { node: 0, color: 0, merge: false, limited: false, segments: [], marks: r.parents.length === 0 ? ["root"] : [] },
          labels: r.labels,
          checkout: r.oid === A,
          ...(p.text === "none" ? {} : { subject: `Commit ${first + k}`, author: person, date: 1_700_000_000, encoding: null, invalidUtf8: false }),
          ...(p.text === "details" ? { body: "", bodyCut: false, committer: person, committerDate: 1_700_000_000, children: [] } : {}),
        })),
      });
    };
    w.answers.loadHistory = () => succeeded({ rows: rows.length, complete: true });
    w.answers.readStashes = () => succeeded({ entries: [{ oid: W0, position: 0, selector: "stash@{0}", message: "On main: Try", invalidUtf8: false, time: 1_700_000_000, parents: [A, I0], author: person }], complete: true, views: VIEWS });
    w.answers.readCommitChanges = (args) => {
      const p = args[1] as { viewId: string; oid: string };
      const working = p.viewId === VIEWS.working && p.oid === W0;
      return succeeded({ changesId: working ? WORKING : fixtureId(0x1611), viewId: p.viewId, oid: p.oid, parents: [A], base: { kind: "parent", index: 0, oid: A }, files: working ? [{ fileId: 0, status: "modified", pathBytes: b64("src/lexer.ts"), kind: "file" }] : [], completeness: { state: "complete" } });
    };
    w.answers.readCommitFile = (args) => {
      const p = args[1] as { changesId: string; fileId: number };
      return succeeded({ changesId: p.changesId, fileId: p.fileId, patchId: fixtureId(0x1700), facts: {}, binary: false, patch: b64("diff --git a/a b/a\n"), completeness: { state: "complete" } });
    };
    return w;
  }
  async function openStash() {
    const double = await mountWorkbench(workbench, world());
    const toggle = document.querySelector<HTMLElement>('button[aria-label="Show references"]');
    if (toggle !== null && toggle.getAttribute("aria-expanded") !== "true") await clickFake(toggle);
    const stash = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.getAttribute("aria-label")?.startsWith("stash@{0}, "))!;
    await clickFake(stash);
    await settle();
    const lexer = document.querySelector<HTMLElement>('[data-slot="stash-details"] [role="treeitem"][aria-label^="lexer.ts"]');
    if (lexer === null) throw new Error("no stash part row lexer.ts");
    return { double, lexer };
  }
  const STASH_GROUPS = [["Open with difftool", "Edit working file", "Open working file", "Open working file with…", "Open this version", "Open this version with…", "Save as…"], ["Show in Explorer"], ["Rename / move…", "Stop tracking"]];
  const READ_ONLY = "Files of a stash entry are read-only.";

  test("a right click, Shift+F10, and the Menu key open the stash menu: no variants, no keys, no 012 item, read-only Rename and Stop tracking", async () => {
    const { lexer } = await openStash();
    for (const open of [() => rightClick(lexer), () => key(lexer, "F10", { shiftKey: true }), () => key(lexer, "ContextMenu")]) {
      await open();
      expect(groupLabels()).toEqual(STASH_GROUPS);
      expect(menuItems().filter((i) => i.hasAttribute("aria-keyshortcuts"))).toEqual([]);
      expect(menu()!.querySelector('[role="menu"] [role="menu"]')).toBeNull();
      for (const label of ["Rename / move…", "Stop tracking"]) {
        expect(item(label).getAttribute("aria-disabled")).toBe("true");
        expect(item(label).textContent).toContain(READ_ONLY);
      }
      await key(menu()!, "Escape");
    }
  });

  test("F3 on a stash part row and in the stash diff body keeps the 002 match action (spec FR-021; review 017 finding 5)", async () => {
    const { lexer } = await openStash();
    expect(pageF3(lexer)).toEqual(MATCH_NEXT);
    await clickFake(lexer);
    await settle();
    const body = document.querySelector<HTMLElement>('[data-slot="stash-details"] [data-slot="diff-body"]');
    if (body === null) throw new Error("no stash diff body");
    expect(pageF3(body)).toEqual(MATCH_NEXT);
  });

  test("each available item sends the stash entry source; Rename and Stop tracking send nothing; F3 on the row sends nothing", async () => {
    const { double, lexer } = await openStash();
    const last = (operation: string) => double.calls.filter((c) => c.operation === operation).at(-1)?.args[0];
    const pick = async (label: string) => {
      await rightClick(lexer);
      await select(label);
      if (menu() !== null) await key(menu()!, "Escape");
    };
    await pick("Open with difftool");
    expect(last("openDifftool")).toEqual({ repositoryId: expect.any(String), source: { changesId: WORKING, fileIds: [0] }, variant: "parent-commit" });
    await pick("Open this version");
    expect(last("openFile")).toEqual({ repositoryId: expect.any(String), source: { changesId: WORKING, fileId: 0 }, version: "revision", verb: "open" });
    await pick("Edit working file");
    expect(last("openFile")).toEqual({ repositoryId: expect.any(String), source: { changesId: WORKING, fileId: 0 }, version: "working", verb: "edit" });
    await pick("Save as…");
    expect(last("saveFiles")).toEqual({ repositoryId: expect.any(String), changesId: WORKING, fileIds: [0], defaultName: "lexer.ts" });
    await pick("Show in Explorer");
    expect(last("revealPath")).toEqual({ repositoryId: expect.any(String), source: { changesId: WORKING, fileId: 0 } });
    const before = double.calls.length;
    await pick("Rename / move…");
    await pick("Stop tracking");
    await key(lexer, "F3");
    await key(lexer, "F2");
    expect(double.calls.slice(before).map((c) => c.operation).filter((o) => o === "reviewWorkbench" || o === "openDifftool")).toEqual([]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

test("a stale rename, stop-tracking, or file action states the change in place of the code (track 41)", async () => {
  const { renameText, reviewRefusal, stopText } = await import("../../src/frontend/history/file-tools-text");
  const { filesRefusal } = await import("../../src/frontend/changes/file-actions");
  const STALE = "The repository changed before the action started. Arbareto changed nothing. Try again.";
  for (const code of ["STALE_REVIEW", "REPOSITORY_CHANGED"] as const) {
    const r = { requestId: null, state: "failed", code, result: { reason: "files-changed" } } as const;
    expect([renameText(r, "Rename / move", "a", "b"), stopText(r, "Stop tracking", "a"), reviewRefusal(r, "Stop tracking"), filesRefusal(r, [], "Stage files")]).toEqual([STALE, STALE, STALE, STALE]);
    // Git ran, so nothing states that Arbareto changed nothing.
    expect(renameText({ ...r, state: "failed-with-effects" }, "Rename / move", "a", "b")).toContain(code);
  }
});
