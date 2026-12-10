// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T057 (WP6 fix pass): `useStashActions`, `StashPanel`, and `StashesGroup` with a bridge double whose reviews wait for the test.
// Plan.md D6 to D8, D10, D15, M8; data-model §6. Expected texts are plan.md "Texts", word for word. The cases compare strings, booleans, and counts only.

import { afterEach, describe, expect, test } from "bun:test";
import { act, useState, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { click, press, settle, text } from "./sync-fake";

printOrigin("../../src/frontend/stash/StashActions.tsx", import.meta.dir);
printOrigin("../../src/frontend/stash/StashPanel.tsx", import.meta.dir);
printOrigin("../../src/frontend/stash/StashesGroup.tsx", import.meta.dir);
printOrigin("../../src/frontend/components/confirm-popover.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { useStashActions } = await import("../../src/frontend/stash/StashActions");
const { StashPanel } = await import("../../src/frontend/stash/StashPanel");
const { StashesGroup } = await import("../../src/frontend/stash/StashesGroup");
type Options = Parameters<typeof useStashActions>[0];
type List = NonNullable<Options["list"]>;

const W0 = "e0e0e0e0e0e0".padEnd(40, "5");
const W1 = "f0f0f0f0f0f0".padEnd(40, "8");
const W2 = "a0a0a0a0a0a0".padEnd(40, "a");
const H = "1b7e5c3d9a20".padEnd(40, "3");
const author = { name: "A", email: "a@example.invalid" };
const entry = (oid: string, position: number, message: string) => ({ oid, position, selector: `stash@{${position}}`, message, invalidUtf8: false, time: 1_700_000_000 - position * 3600, parents: [H, oid.replace(/./, "9")], author });
const ENTRIES = [entry(W0, 0, "On main: Try the new parser"), entry(W1, 1, "WIP on main: Update the guide"), entry(W2, 2, "On main: Old idea")];
const LIST: List = { entries: ENTRIES, complete: true };

type Reply = { requestId: string; state: string; code?: string; result?: unknown };
type Pending = { payload: Record<string, unknown>; resolve(reply: Reply): void };
const reviewed = (plan: Record<string, unknown>): Reply => ({ requestId: "r", state: "succeeded", result: { workbenchToken: "token", plan } });

function double() {
  const reviews: Pending[] = [];
  const runs: unknown[] = [];
  const bridge = {
    reviewWorkbench: (_target: unknown, payload: Record<string, unknown>) => new Promise<Reply>((resolve) => reviews.push({ payload, resolve })),
    runWorkbench: async (_target: unknown, payload: unknown) => {
      runs.push(payload);
      return { requestId: "run", state: "succeeded", result: { removed: [{ oid: W1, command: null }], reviewedRemoved: true } };
    },
  };
  return { reviews, runs, bridge };
}
async function answer(pending: Pending | undefined, reply: Reply) {
  if (pending === undefined) throw new Error("no pending review");
  await act(async () => pending.resolve(reply));
  await settle();
}
async function type(element: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}
const buttonText = (start: string) => [...document.querySelectorAll("button")].map((b) => text(b)).filter((t) => t.startsWith(start));
const buttonNamed = (start: string) => [...document.querySelectorAll("button")].find((b) => text(b).startsWith(start))!;

const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
});
async function render(node: ReactNode) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(node));
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await settle();
  return (next: ReactNode) => act(async () => root.render(next));
}

// ---- useStashActions ----

type Api = ReturnType<typeof useStashActions>;
function actions(fields: Partial<Options> = {}) {
  const d = double();
  const state = { api: null as Api | null, target: { repositoryId: "A", repositoryGeneration: 1 }, notices: [] as unknown[], outcomes: [] as string[], texts: [] as unknown[] };
  function Harness({ repositoryId, blockedReason = null, blockedRunning = false }: { repositoryId: string; blockedReason?: string | null; blockedRunning?: boolean }) {
    state.api = useStashActions({
      bridge: d.bridge as never,
      target: () => state.target,
      repositoryId,
      list: LIST,
      blockedReason,
      blockedRunning,
      onOperation: (op) => {
        state.texts.push(op.texts);
        if (op.outcome !== undefined) state.outcomes.push(op.outcome);
      },
      onNotice: (node) => void (node === null ? undefined : state.notices.push(node)),
      workbench: { ended: () => {} },
      ...fields,
    });
    return (
      <>
        <div id="stash-anchor" />
        {state.api.overlays}
      </>
    );
  }
  return { ...d, state, Harness };
}
const anchor = () => document.getElementById("stash-anchor")!;
async function select(api: Api, label: string) {
  const group = api.historyGroup(W0, anchor(), () => {});
  const item = group === null ? undefined : ("items" in group ? group.items : group).find((i) => i.label === label);
  if (item === undefined) throw new Error(`no item ${label}`);
  await act(async () => item.onSelect());
  await settle();
}

describe("useStashActions (review findings 2 to 5 and 8)", () => {
  test("finding 2: the Drop dialog and the outcome read the reviewed plan, not the cached list", async () => {
    const a = actions();
    await render(<a.Harness repositoryId="A" />);
    await act(async () => a.state.api!.drop(ENTRIES[1]!, anchor()));
    expect(a.reviews.length).toBe(1);
    await answer(a.reviews[0], reviewed({ selector: "stash@{0}", message: "Reviewed message" }));
    const body = text();
    expect([body.includes("Drop stash@{0}?"), body.includes("Drop stash@{1}?"), body.includes("Reviewed message"), body.includes(ENTRIES[1]!.message)]).toEqual([true, false, true, false]);
    await click(buttonNamed("Drop stash"));
    expect(a.runs.length).toBe(1);
    expect(a.state.outcomes.at(-1)).toBe(`Dropped stash@{0} (${W1.slice(0, 12)}).`);
    // S-4 and H-4.
    expect(a.state.texts.at(-1)).toEqual(["Drop stash", "Dropping stash", "Drop stash details"]);
  });

  test("finding 3: an edit of the name drops the pending review of the old name", async () => {
    const a = actions();
    await render(<a.Harness repositoryId="A" />);
    await select(a.state.api!, "Create branch from stash…");
    const field = document.querySelector<HTMLInputElement>("input:not([type])")!;
    await type(field, "one");
    await click(buttonNamed("Create branch"));
    expect(a.reviews.map((r) => r.payload.name)).toEqual(["one"]);
    await type(field, "two");
    await answer(a.reviews[0], reviewed({ selector: "stash@{0}", message: "m", start: H }));
    expect(a.runs.length).toBe(0);
  });

  test("finding 4: a late Drop review of repository A opens nothing over repository B", async () => {
    const a = actions();
    const rerender = await render(<a.Harness repositoryId="A" />);
    await act(async () => a.state.api!.drop(ENTRIES[1]!, anchor()));
    a.state.target = { repositoryId: "B", repositoryGeneration: 1 };
    await rerender(<a.Harness repositoryId="B" />);
    await answer(a.reviews[0], reviewed({ selector: "stash@{1}", message: "m" }));
    expect(text().includes("Drop stash@{1}?")).toBe(false);
  });

  test("finding 5: opening Create branch drops a pending Drop review", async () => {
    const a = actions();
    await render(<a.Harness repositoryId="A" />);
    await act(async () => a.state.api!.drop(ENTRIES[0]!, anchor()));
    await select(a.state.api!, "Create branch from stash…");
    await answer(a.reviews[0], reviewed({ selector: "stash@{0}", message: "m" }));
    expect([text().includes("Drop stash@{0}?"), text().includes("Create branch from stash@{0}")]).toEqual([false, true]);
  });

  test("finding 8: Delete while a mutation runs shows no notice; another block reason shows", async () => {
    const running = actions();
    await render(<running.Harness repositoryId="A" blockedReason="Running" blockedRunning />);
    await act(async () => running.state.api!.drop(ENTRIES[0]!, anchor()));
    const blocked = actions();
    await render(<blocked.Harness repositoryId="A" blockedReason="Blocked" />);
    await act(async () => blocked.state.api!.drop(ENTRIES[0]!, anchor()));
    expect([running.state.notices.length, running.reviews.length, blocked.state.notices]).toEqual([0, 0, ["Blocked"]]);
  });

  test("T093: Del and the Drop item show the busy state until the review returns (plan.md Budgets B1)", async () => {
    let notice: unknown = null;
    const a = actions({ onNotice: (node) => void (notice = node) });
    await render(<a.Harness repositoryId="A" />);
    const pending = "Arbareto reads the Git facts.";
    await act(async () => a.state.api!.drop(ENTRIES[0]!, anchor()));
    expect([notice, a.reviews.length, text().includes("Drop stash@{0}?")]).toEqual([pending, 1, false]);
    await answer(a.reviews[0], reviewed({ selector: "stash@{0}", message: "m" }));
    expect([notice, text().includes("Drop stash@{0}?")]).toEqual([null, true]);
    await click(buttonNamed("Cancel"));
    await select(a.state.api!, "Drop stash…");
    expect([notice, a.reviews.length, text().includes("Drop stash@{0}?")]).toEqual([pending, 2, false]);
    await answer(a.reviews[1], reviewed({ selector: "stash@{0}", message: "m" }));
    expect([notice, text().includes("Drop stash@{0}?")]).toEqual([null, true]);
    await click(buttonNamed("Cancel"));
    // A superseded review leaves no busy notice.
    await act(async () => a.state.api!.drop(ENTRIES[0]!, anchor()));
    await select(a.state.api!, "Create branch from stash…");
    expect(notice).toBe(pending);
    await answer(a.reviews[2], reviewed({ selector: "stash@{0}", message: "m" }));
    expect([notice, text().includes("Drop stash@{0}?")]).toEqual([null, false]);
  });
});

describe("Ctrl+Enter on the confirm button (gap 7, plan.md M8)", () => {
  test("Apply, Pop, and Create branch show the key and name it in aria-keyshortcuts", async () => {
    const a = actions();
    await render(<a.Harness repositoryId="A" />);
    const seen: (string | null)[] = [];
    for (const [item, label] of [["Apply", "Apply"], ["Pop", "Pop"], ["Create branch from stash…", "Create branch"]] as const) {
      await select(a.state.api!, item);
      const button = buttonNamed(`${label} (`);
      seen.push(button === undefined ? null : `${text(button)}|${button.getAttribute("aria-keyshortcuts")}`);
    }
    expect(seen).toEqual(["Apply (Ctrl+Enter)|Control+Enter", "Pop (Ctrl+Enter)|Control+Enter", "Create branch (Ctrl+Enter)|Control+Enter"]);
  });
});

describe("Apply and Pop: the staged-changes refusal (T096, plan.md D6 step 8)", () => {
  const REFUSED = "Git cannot restore the staged state of stash@{0} while other changes are staged. Nothing changed.";
  const REMEDY = 'Commit or unstage your staged changes first. Or clear "Restore staged changes".';
  const alert = () => document.querySelector('[role="alert"]');

  test("the popover shows the refusal and the remedy and runs nothing; clearing Restore staged changes reviews again and lifts the refusal", async () => {
    const a = actions();
    await render(<a.Harness repositoryId="A" />);
    for (const [item, label] of [["Apply", "Apply"], ["Pop", "Pop"]] as const) {
      await select(a.state.api!, item);
      const first = a.reviews.at(-1)!;
      await answer(first, { requestId: "r", state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "staged-changes" } });
      expect({ item, restoreIndex: first.payload.restoreIndex, alert: text(alert() ?? document.createElement("p")), remedy: text().includes(REMEDY) }).toEqual({ item, restoreIndex: true, alert: REFUSED, remedy: true });
      // A refused review shows no confirm button.
      expect({ item, confirm: buttonText(`${label} (`) }).toEqual({ item, confirm: [] });
      await click(document.querySelector('input[type="checkbox"]')!);
      const second = a.reviews.at(-1)!;
      expect({ item, reviews: a.reviews.indexOf(second) - a.reviews.indexOf(first), restoreIndex: second.payload.restoreIndex, alert: alert(), remedy: text().includes(REMEDY) }).toEqual({ item, reviews: 1, restoreIndex: false, alert: null, remedy: false });
      await answer(second, reviewed({ selector: "stash@{0}", message: "m", localChanges: true }));
      expect({ item, alert: alert(), remedy: text().includes(REMEDY), enabled: buttonNamed(`${label} (`)?.hasAttribute("disabled") === false }).toEqual({ item, alert: null, remedy: false, enabled: true });
      await click(buttonNamed("Cancel"));
    }
    expect(a.runs.length).toBe(0);
  });
});

// ---- StashPanel ----

function panel() {
  const d = double();
  const state = { closed: 0, texts: [] as unknown[] };
  function Harness({ generation = 1 }: { generation?: number }) {
    const [open, setOpen] = useState(true);
    return open ? (
      <StashPanel
        bridge={d.bridge as never}
        target={{ repositoryId: "A", repositoryGeneration: generation }}
        blockedReason={null}
        operationRunning={false}
        onOperation={(op) => void state.texts.push(op.texts)}
        onEnded={() => {}}
        opener={null}
        onClose={() => {
          state.closed++;
          setOpen(false);
        }}
      />
    ) : null;
  }
  return { ...d, state, Harness };
}
const PUSH_PLAN = { submodules: false, ignoredReplaced: 0 };

describe("StashPanel (review findings 1, 6, and 7)", () => {
  test("finding 1: Close during the second review cancels the Stash", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    await click(buttonNamed("Stash ("));
    expect(p.reviews.length).toBe(2);
    await click(document.querySelector('button[aria-label="Close stash panel"]')!);
    await answer(p.reviews[1], reviewed(PUSH_PLAN));
    expect([p.state.closed, p.runs.length]).toEqual([1, 0]);
  });

  test("finding 6: the in-the-way list has the height limit of the popover list and names its body", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], { requestId: "r", state: "failed", code: "UNTRACKED_IN_WAY", result: { paths: ["a.txt", "b.txt"], more: 3 } });
    const list = document.querySelector('[data-slot="stash-panel"] ul')!;
    const label = document.getElementById(list.getAttribute("aria-labelledby") ?? "");
    expect([list.className.includes("max-h-[160px]"), list.className.includes("overflow-y-auto"), text(label ?? document.createElement("p")), list.children.length]).toEqual([true, true, "These untracked files are in the place of tracked files:", 2]);
  });

  test("finding 7: an option change clears a refused-run message", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    await click(buttonNamed("Stash ("));
    await answer(p.reviews[1], { requestId: "r", state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "nothing-staged" } });
    const before = text().includes("No staged change to stash.");
    const box = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((b) => text(b.parentElement!) === "Include untracked files")!;
    await click(box);
    expect([before, text().includes("No staged change to stash.")]).toEqual([true, false]);
  });
});

describe("StashPanel: Stash runs only on the shown plan (T088, plan.md D10, FR-038)", () => {
  const IGNORED_1 = "Git replaces 1 ignored file with the file of the current commit.";
  const SUBMODULES = "Submodule changes stay in place.";
  const stashByKey = () => press(document.querySelector("textarea")!, "Enter", { ctrlKey: true });
  const stashByButton = () => click(buttonNamed("Stash ("));

  for (const [how, stash] of [["the button", stashByButton], ["Ctrl+Enter", stashByKey]] as const) {
    test(`ignoredReplaced 0 to 1 by ${how}: no run, the fresh count shows, and a second Stash runs`, async () => {
      const p = panel();
      await render(<p.Harness />);
      await answer(p.reviews[0], reviewed(PUSH_PLAN));
      const before = text().includes(IGNORED_1);
      await stash();
      await answer(p.reviews[1], reviewed({ submodules: false, ignoredReplaced: 1 }));
      const stopped = [p.runs.length, p.state.closed, text().includes(IGNORED_1), document.querySelectorAll('[role="alert"]').length];
      await stash();
      await answer(p.reviews[2], reviewed({ submodules: false, ignoredReplaced: 1 }));
      expect([before, stopped, p.runs.length, p.state.closed]).toEqual([false, [0, 0, true, 0], 1, 1]);
    });
  }

  test("ignoredReplaced 1 to 0: no run, and the note goes away", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], reviewed({ submodules: false, ignoredReplaced: 1 }));
    const before = text().includes(IGNORED_1);
    await stashByButton();
    await answer(p.reviews[1], reviewed(PUSH_PLAN));
    expect([before, p.runs.length, p.state.closed, text().includes(IGNORED_1)]).toEqual([true, 0, 0, false]);
  });

  test("the submodule note false to true: no run, and the note shows", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    const before = text().includes(SUBMODULES);
    await stashByButton();
    await answer(p.reviews[1], reviewed({ submodules: true, ignoredReplaced: 0 }));
    expect([before, p.runs.length, p.state.closed, text().includes(SUBMODULES)]).toEqual([false, 0, 0, true]);
  });

  test("in-the-way paths in the Stash review: no run, and the paths show", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    await stashByButton();
    await answer(p.reviews[1], { requestId: "r", state: "failed", code: "UNTRACKED_IN_WAY", result: { paths: ["a.txt"], more: 0 } });
    expect([p.runs.length, p.state.closed, document.querySelectorAll('[data-slot="stash-panel"] li').length]).toEqual([0, 0, 1]);
  });

  test("an equal fresh plan runs at once", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], reviewed({ submodules: true, ignoredReplaced: 2 }));
    await stashByKey();
    await answer(p.reviews[1], reviewed({ submodules: true, ignoredReplaced: 2 }));
    // S-1 and H-1.
    expect([p.runs.length, p.state.closed, p.state.texts.at(-1)]).toEqual([1, 1, ["Stash changes", "Stashing changes", "Stash changes details"]]);
  });

  const T1 = "The check changed. Check the panel and press Stash again.";
  const region = () => document.querySelector<HTMLElement>('[data-slot="stash-panel"] [role="status"]')!;
  test("T-1: a changed plan shows the notice in the live region; the next Stash press clears it", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    const before = [text(region()).includes(T1), region().className.includes("sr-only")];
    await stashByButton();
    await answer(p.reviews[1], reviewed({ submodules: false, ignoredReplaced: 1 }));
    const shown = [text(region()).includes(T1), region().className.includes("sr-only"), p.runs.length];
    await stashByButton();
    const cleared = text(region()).includes(T1);
    expect([before, shown, cleared]).toEqual([[false, true], [true, false, 0], false]);
  });

  test("T-1: a new repository generation keeps the notice (review MEDIUM-1)", async () => {
    const p = panel();
    const rerender = await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    await stashByButton();
    await answer(p.reviews[1], reviewed({ submodules: false, ignoredReplaced: 1 }));
    const shown = text(region()).includes(T1);
    await rerender(<p.Harness generation={2} />);
    await settle();
    const during = text(region()).includes(T1);
    await answer(p.reviews[2], reviewed({ submodules: false, ignoredReplaced: 1 }));
    expect([shown, during, text(region()).includes(T1), p.reviews.length]).toEqual([true, true, true, 3]);
  });

  test("T-1 does not show next to a refusal, and shows again when Stash can run (review LOW-S2)", async () => {
    const p = panel();
    const rerender = await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    await stashByButton();
    await answer(p.reviews[1], reviewed({ submodules: false, ignoredReplaced: 1 }));
    await rerender(<p.Harness generation={2} />);
    await answer(p.reviews[2], { requestId: "r", state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "nothing-staged" } });
    const refused = [text(region()).includes(T1), text().includes("No staged change to stash.")];
    await rerender(<p.Harness generation={3} />);
    await answer(p.reviews[3], reviewed({ submodules: false, ignoredReplaced: 1 }));
    expect([refused, text(region()).includes(T1)]).toEqual([[false, true], true]);
  });

  test("T-1: an option change during the Stash review shows the notice; the next option change clears it", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    await stashByButton();
    const box = () => [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((b) => text(b.parentElement!) === "Include untracked files")!;
    await click(box());
    await answer(p.reviews[1], reviewed(PUSH_PLAN));
    // T-1 shows once the open review of the new options allows Stash.
    const pending = text(region()).includes(T1);
    await answer(p.reviews[2], reviewed(PUSH_PLAN));
    const shown = [pending, text(region()).includes(T1), p.runs.length];
    await click(box());
    expect([shown, text(region()).includes(T1)]).toEqual([[false, true, 0], false]);
  });

  test("an option change during the Stash review keeps the newer open review", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    await stashByButton();
    const box = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((b) => text(b.parentElement!) === "Include untracked files")!;
    await click(box);
    await answer(p.reviews[2], reviewed({ submodules: false, ignoredReplaced: 3 }));
    await answer(p.reviews[1], reviewed({ submodules: false, ignoredReplaced: 1 }));
    expect([p.runs.length, text().includes("Git replaces 3 ignored files with the files of the current commit."), text().includes(IGNORED_1)]).toEqual([0, true, false]);
  });

  test("an option change during the Stash review with an equal fresh plan: no run with the old options", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    await stashByButton();
    const box = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((b) => text(b.parentElement!) === "Include untracked files")!;
    await click(box);
    await answer(p.reviews[1], reviewed(PUSH_PLAN));
    expect([p.runs.length, p.state.closed, box.checked]).toEqual([0, 0, true]);
    await answer(p.reviews[2], reviewed(PUSH_PLAN));
    await stashByButton();
    await answer(p.reviews[3], reviewed(PUSH_PLAN));
    expect([p.reviews[3]!.payload.includeUntracked, p.runs.length, p.state.closed]).toEqual([true, 1, 1]);
  });

  test("the notes sit in one polite live region that keeps its node when the count changes", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], reviewed({ submodules: true, ignoredReplaced: 1 }));
    const region = document.querySelector('[data-slot="stash-panel"] [role="status"]');
    const before = text(region ?? document.createElement("p"));
    await stashByButton();
    await answer(p.reviews[1], reviewed({ submodules: true, ignoredReplaced: 3 }));
    const after = document.querySelector('[data-slot="stash-panel"] [role="status"]');
    expect([before, after === region, text(after ?? document.createElement("p"))]).toEqual([`${SUBMODULES}${IGNORED_1}`, true, `The check changed. Check the panel and press Stash again.${SUBMODULES}Git replaces 3 ignored files with the files of the current commit.`]);
  });
});

// ---- StashesGroup ----

describe("StashesGroup (review finding 9, gap 6)", () => {
  const selected = () => [...document.querySelectorAll('[role="option"]')].filter((o) => o.getAttribute("aria-selected") === "true").map((o) => o.getAttribute("aria-label") ?? "");

  test("finding 9: the selection follows its entry after a refresh moves it", async () => {
    const rerender = await render(<StashesGroup list={LIST} rowHeight={22} />);
    await press(document.querySelector('[role="listbox"]')!, "ArrowDown");
    const NEW = "b0b0b0b0b0b0".padEnd(40, "b");
    await rerender(<StashesGroup list={{ entries: [entry(NEW, 0, "On main: New"), ...ENTRIES.map((e) => entry(e.oid, e.position + 1, e.message))], complete: true }} rowHeight={22} />);
    await settle();
    const now = selected();
    expect([now.length, now[0]?.startsWith("stash@{2}, WIP on main: Update the guide"), now[0]?.includes(W1)]).toEqual([1, true, true]);
  });

  test("gap 6: N10, G-1 with the code, G-2, and G-3 show as the failure of a read without a list", async () => {
    const shown: string[] = [];
    for (const failure of ["STASH_LISTING_BYTES", "GIT_FAILED", "HISTORY_PARENTS_PER_COMMIT", "succeeded", "failed"]) {
      await render(<StashesGroup list={{ failure }} rowHeight={22} />);
      shown.push([...document.querySelectorAll('[role="alert"]')].map((a) => text(a)).join("|"));
      for (const unmount of unmounts.splice(0)) await unmount();
    }
    expect(shown).toEqual([
      "The stash list is larger than this version can show.",
      "Arbareto cannot read the stash list: GIT_FAILED.",
      "A stash entry has more than 64 parents. Arbareto reads at most 64 parents of a commit.",
      "The stash list did not load: the result has an unknown form.",
      // Contract §2: `code` is optional, so a failed response without a code is an unknown form, not G-1.
      "The stash list did not load: the result has an unknown form.",
    ]);
  });
});

// T091 and contract Δ3: a LOCKED review shows the coded text, the lock path, and the 001 lock remedy, as `ErrorState` does. No text is new.
describe("StashPanel: a LOCKED review (T091)", () => {
  test("the panel names the lock path and the remedy after the coded text", async () => {
    const remedy = "Another Git process or a crash left this lock. Remove it only after all Git tools stop, including other Arbareto windows.";
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], { requestId: "r", state: "failed", code: "LOCKED", result: { path: "//host/repo/.git/refs/stash.lock", remedy: { text: remedy } } });
    expect(text().includes(`The action did not start: LOCKED. //host/repo/.git/refs/stash.lock ${remedy}`)).toBe(true);
  });
});
