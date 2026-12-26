// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import type { ChangeEntry } from "../../src/contracts/envelope";
import type { BridgeResponse } from "../../src/frontend/bridge";
import { LIMITATION_TEXT } from "../../src/frontend/changes/limitation-text";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { contractChecked, fixtureId } from "./bridge-contract";
import { answer, button, buttons, click, createWorld, mountWorkbench, NO_POLL, press, settle, snapshot, succeeded, text, unmountAll } from "./sync-fake";

// tasks.md T069 (feature 003). Spec FR-052, FR-053. Plan D7, D12. Data-model §9. Contract Δ3 `applyFile` direction `resolve`.

printOrigin("../../src/frontend/changes/FileControls.tsx", import.meta.dir);
printOrigin("../../src/frontend/changes/ChangesPane.tsx", import.meta.dir);
printOrigin("../../src/frontend/status/OperationStatus.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/resolve/ResolveView.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const { createRoot } = await import("react-dom/client");
const { FileControls, runFileAction } = await import("../../src/frontend/changes/FileControls");
const { STALE_TEXT } = await import("../../src/frontend/changes/HunkControls");
const { BUSY_REASON } = await import("../../src/frontend/changes/ChangesPane");
const workbench = await import("../../src/frontend/app/Workbench");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(unmountAll);

const MISSING = "The working file of this conflicted path is missing.";
const TARGET = { repositoryId: fixtureId(1), repositoryGeneration: 1 };

function comparison(fileAction: string, entryId: string = crypto.randomUUID(), snapshotId: string = crypto.randomUUID()) {
  return {
    comparisonId: crypto.randomUUID(),
    snapshotId,
    entryId,
    scope: "index-to-worktree" as const,
    completeness: { state: "complete" as const },
    patch: Buffer.from("diff --cc a.txt\n").toString("base64"),
    hunks: [],
    support: "state",
    fileAction,
    remedy: null,
    fileChange: null,
  };
}

type Call = { operation: string; target: unknown; payload: Record<string, unknown>; resolve(response: BridgeResponse): void };
function double() {
  const calls: Call[] = [];
  const bridge = new Proxy({}, { get: (_, operation) => (target: unknown, payload: Record<string, unknown>) => new Promise<BridgeResponse>((resolve) => calls.push({ operation: String(operation), target, payload, resolve })) });
  return { bridge: contractChecked(bridge) as never, calls };
}

async function mount(props: Record<string, unknown>) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<FileControls {...({ reasonId: "reason", ...props } as Parameters<typeof FileControls>[0])} />));
  return {
    host,
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

describe("Mark resolved in the stage bar (FR-052)", () => {
  test("a Conflicted entry with the decision resolve offers Mark resolved (Space) also while the operation is in progress, and sends applyFile resolve", async () => {
    const d = double();
    const value = comparison("resolve");
    const outcomes: string[] = [];
    const view = await mount({ bridge: d.bridge, target: TARGET, comparison: value, category: "conflicted", blocked: "conflicted", onOutcome: (t: string) => void outcomes.push(t) });
    try {
      const b = button("Mark resolved (Space)", view.host);
      expect(b.getAttribute("aria-disabled")).not.toBe("true");
      expect(b.getAttribute("aria-keyshortcuts")).toBe("Space");
      await act(async () => b.click());
      expect(d.calls.map((c) => [c.operation, c.payload])).toEqual([["applyFile", { comparisonId: value.comparisonId, snapshotId: value.snapshotId, direction: "resolve" }]]);
      await act(async () => d.calls[0]!.resolve({ requestId: "r", operationId: "o", state: "succeeded", result: {} } as BridgeResponse));
      expect(outcomes).toEqual(["File marked resolved"]);
    } finally {
      await view.unmount();
    }
  });

  test("a refusal names its reason, also missing, and sends nothing", async () => {
    for (const [fileAction, reason] of [
      ["missing", MISSING],
      ["symlink", LIMITATION_TEXT.symlink],
      ["filter", LIMITATION_TEXT.filter],
    ] as const) {
      const d = double();
      const reasons: (string | null)[] = [];
      const view = await mount({ bridge: d.bridge, target: TARGET, comparison: comparison(fileAction), category: "conflicted", blocked: "conflicted", onReason: (t: string | null) => void reasons.push(t) });
      try {
        const b = button("Mark resolved (Space)", view.host);
        expect(b.getAttribute("aria-disabled")).toBe("true");
        expect(reasons.at(-1)).toBe(reason);
        await act(async () => b.click());
        expect(d.calls).toEqual([]);
      } finally {
        await view.unmount();
      }
      expect(await runFileAction({ bridge: d.bridge, target: TARGET, comparison: comparison(fileAction) as never, category: "conflicted" })).toEqual({ state: "refused", text: `Mark resolved is unavailable: ${reason}` });
    }
  });

  test("another state block still disables Mark resolved", async () => {
    const view = await mount({ bridge: double().bridge, target: TARGET, comparison: comparison("resolve"), category: "conflicted", blocked: "running" });
    try {
      expect(button("Mark resolved (Space)", view.host).getAttribute("aria-disabled")).toBe("true");
    } finally {
      await view.unmount();
    }
  });

  test("STALE_SELECTION asks for a new read", async () => {
    const d = double();
    const view = await mount({ bridge: d.bridge, target: TARGET, comparison: comparison("resolve"), category: "conflicted", blocked: "conflicted" });
    try {
      await act(async () => button("Mark resolved (Space)", view.host).click());
      await act(async () => d.calls[0]!.resolve({ requestId: "r", operationId: "o", state: "rejected", code: "STALE_SELECTION", result: {} } as BridgeResponse));
      expect(view.host.textContent).toContain(STALE_TEXT);
    } finally {
      await view.unmount();
    }
  });
});

describe("Mark resolved in the workbench (FR-053)", () => {
  const entry = (category: ChangeEntry["category"], path: string): ChangeEntry => ({ entryId: crypto.randomUUID(), category, path, pathBytes: Buffer.from(path).toString("base64") }) as ChangeEntry;
  const status = () => [...document.querySelectorAll('footer [role="status"]')].map((s) => text(s)).join(" | ");

  test("Space and the button send resolve, the file leaves Conflicted and shows as staged, and Continue becomes available", async () => {
    const file = entry("conflicted", "a.txt");
    const world = createWorld({ operationState: "merging", entries: [file] });
    world.answers.readComparison = (args) => {
      const payload = args[1] as { snapshotId: string; entryId: string };
      return { ...succeeded(comparison(payload.entryId === file.entryId ? "resolve" : "stage", payload.entryId, payload.snapshotId)), entryId: payload.entryId };
    };
    world.answers.applyFile = undefined;
    const d = await mountWorkbench(workbench, world);
    const row = () => document.querySelector('[data-slot="conflict-row"]')!;
    // Feature 004 FR-102: while the file is unmerged, Resolve conflicts takes the place of Continue.
    expect(buttons("Continue", row())).toHaveLength(0);
    expect(buttons("Resolve conflicts", row())).toHaveLength(1);
    // Feature 004 T042 (plan.md P5 risk): the Commit view replaces the docked commit panel.
    await click(button("Commit", document.querySelector('header nav[aria-label="Views"]')!));
    const option = () => document.querySelector<HTMLElement>(`[role="treeitem"][data-entry-id="${file.entryId}"]`);
    await click(option()!);
    await settle();
    expect(buttons("Mark resolved (Space)")).toHaveLength(1);
    await press(option()!, " ");
    const call = d.pending("applyFile")!;
    expect((call.args[1] as { direction: string }).direction).toBe("resolve");
    expect(status()).toContain("Marking resolved");
    const staged = entry("staged", "a.txt");
    world.entries = [staged];
    await answer(call, succeeded({}));
    await settle();
    expect(status()).toContain("File marked resolved");
    expect(option()).toBeNull();
    expect(document.querySelector(`[role="treeitem"][data-entry-id="${staged.entryId}"]`)).not.toBeNull();
    expect(button("Continue", row()).getAttribute("aria-disabled")).not.toBe("true");
  });

  // tasks.md T179 (feature 004), outcome 2. Spec FR-104, FR-105, SC-017. Case 1 is in stage-key.test.tsx.
  test("T179: a Space on a Conflicted row while a file action runs shows the busy reason as visible text in the resolve view", async () => {
    const a = entry("conflicted", "a.txt");
    const b = entry("conflicted", "b.txt");
    const world = createWorld({ operationState: "merging", entries: [a, b] });
    world.answers.readComparison = (args) => {
      const payload = args[1] as { snapshotId: string; entryId: string };
      return { ...succeeded(comparison("resolve", payload.entryId, payload.snapshotId)), entryId: payload.entryId };
    };
    world.answers.applyFile = undefined;
    const d = await mountWorkbench(workbench, world);
    await click(button("Commit", document.querySelector('header nav[aria-label="Views"]')!));
    const option = (file: ChangeEntry) => document.querySelector<HTMLElement>(`[role="tree"][aria-label="Conflicted"] [role="treeitem"][data-entry-id="${file.entryId}"]`)!;
    await click(option(a));
    await settle();
    await press(option(a), " ");
    expect(d.count("applyFile")).toBe(1);
    expect(d.pending("applyFile")).toBeDefined();
    const busy = BUSY_REASON.replace(/\.$/, "");
    const region = document.querySelector('[data-section="comparison"] [data-slot="resolve-view"]')!;
    // Each reason part is a span with an ID. A hidden part stays the description of its control.
    const shown = () => [...region.querySelectorAll("span[id]")].filter((s) => text(s) === busy && s.closest("[hidden], .sr-only") === null);
    // Plan D15 running rule: without a press, the running action shows no visible reason line text.
    expect(shown()).toHaveLength(0);
    // Spec FR-105: the stage bar button keeps the decision reason as its accessible description.
    const described = document.getElementById(button("Mark resolved (Space)").getAttribute("aria-describedby") ?? "");
    expect(described === null ? null : text(described)).toBe(busy);
    await act(async () => option(b).focus());
    await press(option(b), " ");
    expect(d.count("applyFile")).toBe(1);
    expect(shown()).toHaveLength(1);
  });

  // plan.md "Keyboard and focus", Stage key row, amendment 2026-12-26: the 1 s change poll can show the result before the answer of the action.
  const LISTS = { conflicted: ["Conflicted", "staged"], unstaged: ["Changes", "staged"], staged: ["Staged", "unstaged"] } as const;
  const { hasFocus } = document;
  afterEach(() => void (document.hasFocus = hasFocus));

  /** Space or the stage bar button runs on a.txt of four files, and its answer is pending. */
  async function acting(kind: keyof typeof LISTS, stageBar?: string) {
    const [label, after] = LISTS[kind];
    const world = createWorld({ operationState: kind === "conflicted" ? "merging" : "normal", entries: ["a.txt", "b.txt", "c.txt", "dir/d.txt"].map((path) => entry(kind, path)) });
    const paths = new Map<string, string>();
    world.answers.readComparison = (args) => {
      const payload = args[1] as { snapshotId: string; entryId: string };
      const shown = world.entries.find((e) => e.entryId === payload.entryId);
      const value = comparison(shown?.category === "conflicted" ? "resolve" : shown?.category === "staged" ? "unstage" : "stage", payload.entryId, payload.snapshotId);
      paths.set(value.comparisonId, shown?.path ?? "");
      return succeeded({ ...value, scope: shown?.category === "staged" ? "head-to-index" : "index-to-worktree" });
    };
    world.answers.applyFile = undefined;
    let tick = () => {};
    document.hasFocus = () => true;
    const d = await mountWorkbench(workbench, world, undefined, { clock: { ...NO_POLL, setInterval: (run: () => void) => ((tick = run), 0) } as never });
    await click(button("Commit", document.querySelector('header nav[aria-label="Views"]')!));
    const row = (name: string) => [...document.querySelectorAll<HTMLElement>(`[role="tree"][aria-label="${label}"] [role="treeitem"]`)].find((e) => e.getAttribute("aria-label")?.startsWith(name)) ?? null;
    await click(row("a.txt")!);
    await act(async () => row("a.txt")!.focus());
    await settle();
    if (stageBar === undefined) await press(row("a.txt")!, " ");
    else {
      await act(async () => button(stageBar).focus());
      await click(button(stageBar));
    }
    /** The index holds the result: each later read gives it, with new entry IDs. */
    const publish = () => void (world.entries = world.entries.map((e) => entry(e.path === "a.txt" ? after : e.category, e.path)));
    return {
      row,
      publish,
      /** Holds the next status reads. The result answers them. */
      hold: () => {
        world.answers.readWorkspace = undefined;
        return async () => {
          delete world.answers.readWorkspace;
          await answer(d.pending("readWorkspace"), succeeded(snapshot(world)));
          await settle();
        };
      },
      poll: async () => {
        publish();
        await act(async () => tick());
        await settle();
        expect(row("a.txt")).toBeNull();
        expect(d.pending("applyFile")).toBeDefined();
      },
      key: (key: string) => press(document.activeElement!, key),
      end: async (response: unknown = succeeded({})) => {
        await answer(d.pending("applyFile"), response as never);
        await settle();
      },
      acted: () => d.calls.filter((c) => c.operation === "applyFile").map((c) => paths.get((c.args[1] as { comparisonId: string }).comparisonId)),
    };
  }

  for (const kind of ["conflicted", "unstaged", "staged"] as const)
    test(`${LISTS[kind][0]}: a Space on the next row waits when a poll shows the result before the answer`, async () => {
      const t = await acting(kind);
      await t.poll();
      expect(document.activeElement).toBe(t.row("b.txt"));
      await t.key(" ");
      expect(t.acted()).toEqual(["a.txt"]);
      await t.end();
      expect(t.acted()).toEqual(["a.txt", "b.txt"]);
    });

  test("the row that the user reached before the answer keeps the focus, with and without a poll, and Space acts on it", async () => {
    for (const polled of [true, false]) {
      const t = await acting("conflicted");
      if (polled) await t.poll();
      else await t.key("ArrowDown");
      await t.key("ArrowDown");
      if (!polled) t.publish();
      await t.end();
      expect(document.activeElement).toBe(t.row("c.txt"));
      expect(t.row("c.txt")!.getAttribute("aria-selected")).toBe("true");
      await t.key(" ");
      expect(t.acted()).toEqual(["a.txt", "c.txt"]);
      await unmountAll();
    }
  });

  // Amendment 2026-12-26: the answer moves the focus only when the user has not moved it.
  for (const polled of [true, false]) {
    const when = polled ? "after a poll" : "without a poll";
    test(`the focus stays in the commit message and on a folder row when the answer arrives, ${when}`, async () => {
      for (const place of ["message", "folder"]) {
        const t = await acting("unstaged");
        if (polled) await t.poll();
        const target = place === "message" ? document.querySelector<HTMLElement>('textarea[aria-label="Commit message"]')! : t.row("dir")!;
        await act(async () => target.focus());
        if (!polled) t.publish();
        await t.end();
        expect(document.activeElement).toBe(place === "message" ? target : t.row("dir"));
        expect(t.acted()).toEqual(["a.txt"]);
        await unmountAll();
      }
    });
  }

  test("after the stage bar button, the next file gets the focus, and a file that the user reached keeps it", async () => {
    for (const next of ["b.txt", "c.txt"]) {
      const t = await acting("conflicted", "Mark resolved (Space)");
      if (next === "c.txt") {
        await click(t.row(next)!);
        await act(async () => t.row(next)!.focus());
      }
      t.publish();
      const read = t.hold();
      await t.end();
      expect(document.activeElement).toBe(t.row(next));
      await read();
      expect(document.activeElement).toBe(t.row(next));
      await t.key(" ");
      expect(t.acted()).toEqual(["a.txt", next]);
      await unmountAll();
    }
  });

  test("a new comparison before the answer does not start the waiting Space, and the answer starts it once", async () => {
    const t = await acting("conflicted");
    await t.poll();
    await t.key("ArrowDown");
    await t.key(" ");
    await t.poll();
    expect(t.acted()).toEqual(["a.txt"]);
    await t.end();
    expect(t.acted()).toEqual(["a.txt", "c.txt"]);
  });

  test("a move after the waiting Space cancels it, and the focus stays on the new row", async () => {
    const t = await acting("conflicted");
    await t.poll();
    await t.key(" ");
    await t.key("ArrowDown");
    await t.end();
    expect(t.acted()).toEqual(["a.txt"]);
    expect(document.activeElement).toBe(t.row("c.txt"));
  });

  test("a failed answer and a lost focus drop the waiting Space, and a later selection of the row starts nothing", async () => {
    for (const failed of [true, false]) {
      const t = await acting("conflicted");
      await t.poll();
      await t.key(" ");
      if (!failed) await act(async () => (document.activeElement as HTMLElement).blur());
      await t.end(failed ? { requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "completed-with-effects", code: "GIT_FAILED", repositoryGeneration: 1, result: {} } : undefined);
      await press(t.row("b.txt")!, "Enter");
      await settle();
      expect(t.acted()).toEqual(["a.txt"]);
      await unmountAll();
    }
  });
});
