// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T057 (WP6 fix pass): `useStashActions`, `StashPanel`, and `StashesGroup` with a bridge double whose reviews wait for the test. T117 and T118 (0.1.8 F6): runs can wait too.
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

/** A run that waits for the test: `progress` sends one progress event, and `resolve` ends the run. */
type Held = { payload: Record<string, unknown>; progress(event: Record<string, unknown>): Promise<void>; resolve(reply: Reply): Promise<void> };
/** With `hold`, each run waits in `held`. Without it, each run succeeds at once. */
function double(hold = false) {
  const reviews: Pending[] = [];
  const runs: Record<string, unknown>[] = [];
  const held: Held[] = [];
  const bridge = {
    reviewWorkbench: (_target: unknown, payload: Record<string, unknown>) => new Promise<Reply>((resolve) => reviews.push({ payload, resolve })),
    runWorkbench: (_target: unknown, payload: Record<string, unknown>, onProgress?: (event: unknown) => void) => {
      runs.push(payload);
      if (!hold) return Promise.resolve({ requestId: "run", state: "succeeded", result: { removed: [{ oid: W1, command: null }], reviewedRemoved: true } });
      return new Promise<Reply>((resolve) =>
        held.push({
          payload,
          progress: async (event) => {
            await act(async () => onProgress?.({ requestId: "run", operationId: "op", counters: {}, ...event }));
            await settle();
          },
          resolve: async (reply) => {
            await act(async () => resolve(reply));
            await settle();
          },
        }),
      );
    },
  };
  return { reviews, runs, held, bridge };
}
async function answer(pending: Pending | undefined, reply: Reply) {
  if (pending === undefined) throw new Error("no pending review");
  await act(async () => pending.resolve(reply));
  await settle();
}
async function type(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(element, value);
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
function actions(fields: Partial<Options> = {}, hold = false) {
  const d = double(hold);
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
      workbench: { ended: () => Promise.resolve(null) },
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
  for (const closed of [false, true])
    test(`Apply: a trust refusal ${closed ? "after Cancel asks nothing" : "asks once"}`, async () => {
      const asked: string[] = [];
      const a = actions({ askTrust: async (action) => (asked.push(action), false) });
      await render(<a.Harness repositoryId="A" />);
      await select(a.state.api!, "Apply");
      if (closed) await click(buttonNamed("Cancel"));
      await answer(a.reviews[0], { requestId: "r", state: "rejected", code: "TRUST_REQUIRED" });
      expect(asked).toEqual(closed ? [] : ["stash"]);
    });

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

test("a dirty-tree refusal of Apply names the staged changes, and shows no confirm button (plan.md D6 step 9)", async () => {
  const a = actions();
  await render(<a.Harness repositoryId="A" />);
  await select(a.state.api!, "Apply");
  await answer(a.reviews.at(-1)!, { requestId: "r", state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "dirty-tree" } });
  expect(text(document.querySelector('[role="alert"]') ?? document.createElement("p"))).toBe("A folder has a new name, and you have staged changes. So Arbareto cannot check which files Git replaces. Commit or unstage your staged changes first. Nothing changed.");
  expect(buttonText("Apply (")).toEqual([]);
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

describe("Apply and Pop: replaced ignored files (FR-038)", () => {
  test("the popover states the count of the plan, and nothing without one", async () => {
    const a = actions();
    await render(<a.Harness repositoryId="A" />);
    for (const [item, count, line] of [["Apply", 1, "Git replaces 1 ignored file with the file of the entry."], ["Pop", 1200, "Git replaces 1,200 ignored files with the files of the entry."]] as const) {
      await select(a.state.api!, item);
      expect(text()).not.toContain("ignored file");
      await answer(a.reviews.at(-1)!, reviewed({ selector: "stash@{0}", message: "m", localChanges: false, ignoredReplaced: count }));
      expect(text()).toContain(line);
      await click(buttonNamed("Cancel"));
    }
    expect(a.runs.length).toBe(0);
  });
});

test("a folder that Git cannot check shows its sentence in the Apply popover", async () => {
  const a = actions();
  await render(<a.Harness repositoryId="A" />);
  await select(a.state.api!, "Apply");
  await answer(a.reviews.at(-1)!, reviewed({ selector: "stash@{0}", message: "m", localChanges: false, laterUnchecked: true }));
  expect(text()).toContain("Arbareto could not check all files. Git can delete files that it does not track. This includes nested repositories and submodules.");
  expect(text()).not.toContain("ignored file");
  expect(a.runs.length).toBe(0);
});

// ---- StashPanel ----

function panel() {
  const d = double(true);
  const state = { closed: 0, texts: [] as unknown[], outcomes: [] as string[], operations: new Set<string>() };
  function Harness({ generation = 1 }: { generation?: number }) {
    const [open, setOpen] = useState(true);
    return open ? (
      <StashPanel
        bridge={d.bridge as never}
        target={{ repositoryId: "A", repositoryGeneration: generation }}
        liveTarget={() => ({ repositoryId: "A", repositoryGeneration: generation })}
        blockedReason={null}
        operationRunning={false}
        onOperation={(op) => {
          state.texts.push(op.texts);
          state.operations.add(op.requestId);
          if (op.outcome !== undefined) state.outcomes.push(op.outcome);
        }}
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
const IGNORED_1 = "Git replaces 1 ignored file with the file of the current commit.";
const SUBMODULES = "Submodule changes stay in place.";
const T1 = "The check changed. Check the panel and press Stash again.";
const STALE = "The repository or the stash list changed after the review. Nothing changed.";
const EXPIRED_STASH = "The review expired. Arbareto changed nothing. Select Stash changes again.";
const TRUST = "This action uses programs or settings of this repository. Trust the repository first with the trust chip in the status bar.";
const stale = (action: string): Reply => ({ requestId: "run", state: "failed", code: "STALE_REVIEW", result: { action, reason: "stash-changed" } });
const expired: Reply = { requestId: "run", state: "rejected", code: "APPROVAL_EXPIRED" };
const unknownToken: Reply = { requestId: "run", state: "rejected", code: "UNKNOWN_TARGET" };
const trustRequired: Reply = { requestId: "run", state: "rejected", code: "TRUST_REQUIRED" };
const tokenOf = (token: string, plan: Record<string, unknown>): Reply => ({ requestId: "r", state: "succeeded", result: { workbenchToken: token, plan } });
const stashByKey = () => press(document.querySelector("textarea")!, "Enter", { ctrlKey: true });
const stashByButton = () => click(buttonNamed("Stash ("));
const optionBoxes = () => [...document.querySelectorAll<HTMLInputElement>('[data-slot="stash-panel"] input[type="checkbox"]')];
const region = () => document.querySelector<HTMLElement>('[data-slot="stash-panel"] [role="status"]')!;
const pushed = (payload: Record<string, unknown> | undefined) => (payload === undefined ? null : { token: payload.workbenchToken, message: payload.message, name: payload.name });

describe("a path that the in-the-way check refuses names the stash action, and no switch and no Discard", () => {
  const no = (reason: string): Reply => ({ requestId: "r", state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason } });
  const unreadable = (name: string) => `Arbareto cannot read a path that the stash writes, so ${name} is unavailable.`;

  test("the panel", async () => {
    for (const [reason, line] of [["unreadable", unreadable("Stash changes")], ["limit", "The stash has too many paths for the check of untracked files, so Stash changes is unavailable."], ["path", "A path that the stash writes starts with a colon, so Stash changes is unavailable."]] as const) {
      const p = panel();
      await render(<p.Harness />);
      await answer(p.reviews[0], no(reason));
      expect([text().includes(line), text().includes("the switch writes")]).toEqual([true, false]);
    }
  });

  test("Apply, Pop, and Create branch", async () => {
    for (const [item, name] of [["Apply", "Apply stash"], ["Pop", "Pop stash"], ["Create branch from stash…", "Create branch from stash"]] as const) {
      const a = actions();
      await render(<a.Harness repositoryId="A" />);
      await select(a.state.api!, item);
      await answer(a.reviews.at(-1), no("unreadable"));
      expect([item, text().includes(unreadable(name)), text().includes("the switch writes")]).toEqual([item, true, false]);
      await click(buttonNamed("Cancel"));
    }
  });
});

describe("StashPanel (review findings 6 and 7)", () => {
  test("finding 6: the in-the-way list has the height limit of the popover list and names its body", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], { requestId: "r", state: "failed", code: "UNTRACKED_IN_WAY", result: { paths: ["a.txt", "b.txt"], more: 3 } });
    const list = document.querySelector('[data-slot="stash-panel"] ul')!;
    const label = document.getElementById(list.getAttribute("aria-labelledby") ?? "");
    expect([list.className.includes("max-h-[160px]"), list.className.includes("overflow-y-auto"), text(label ?? document.createElement("p")), list.children.length]).toEqual([true, true, "These untracked files are in the place of tracked files:", 2]);
  });

  test("a stash that would lose a hidden edit names the file", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], { requestId: "r", state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "index-flag", files: [{ path: btoa("local.txt"), reason: "index-flag" }], more: 0 } });
    expect(text()).toContain("The stash would not keep your changes in local.txt, because Git marks this file assume-unchanged. Clear that mark first.");
  });

  test("finding 7: an option change clears a refused-run message", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    await stashByButton();
    await p.held[0]!.resolve(trustRequired);
    const before = text().includes(TRUST);
    const box = optionBoxes().find((b) => text(b.parentElement!) === "Include untracked files")!;
    await click(box);
    expect([before, text().includes(TRUST)]).toEqual([true, false]);
  });
});

describe("StashPanel: one run at the press (T117, plan.md D10 0.1.8 flow, contract Δ3 Run input)", () => {
  for (const [how, stash] of [["the button", stashByButton], ["Ctrl+Enter", stashByKey]] as const) {
    test(`the press by ${how} sends one run with the shown token and the message, and no review`, async () => {
      const p = panel();
      await render(<p.Harness />);
      await answer(p.reviews[0], tokenOf("shown", PUSH_PLAN));
      await type(document.querySelector("textarea")!, "Try the parser");
      await stash();
      expect([p.reviews.length, p.runs.length, pushed(p.runs[0])]).toEqual([1, 1, { token: "shown", message: "Try the parser", name: undefined }]);
    });
  }

  test("a blank message runs with message null", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], tokenOf("shown", PUSH_PLAN));
    await type(document.querySelector("textarea")!, " \n\t");
    await stashByButton();
    expect([p.runs[0]!.message, "message" in p.runs[0]!, p.reviews.length]).toEqual([null, true, 1]);
  });

  test("the pending run keeps the panel and locks the three options; only a stash-push progress event closes it", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    await stashByButton();
    const during = [p.state.closed, optionBoxes().map((b) => b.disabled)];
    await p.held[0]!.progress({ state: "accepted" });
    const accepted = p.state.closed;
    await p.held[0]!.progress({ state: "running", phase: "stash-push" });
    // S-1 and H-1.
    expect([during, accepted, p.state.closed, p.state.texts.at(-1)]).toEqual([[0, [true, true, true]], 0, 1, ["Stash changes", "Stashing changes", "Stash changes details"]]);
  });

  test("a terminal state other than rejected, failed, and canceled closes the panel without a progress event", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    await stashByButton();
    await p.held[0]!.resolve({ requestId: "run", state: "completed-with-effects", result: { action: "stash-push", created: null, selector: null } });
    expect(p.state.closed).toBe(1);
  });

  // Control 75: close the panel at the press.
  test("a refused run keeps the panel and the input, shows the refusal in the panel and the status bar, and reviews again", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], tokenOf("shown", PUSH_PLAN));
    await type(document.querySelector("textarea")!, "Keep me");
    await stashByButton();
    await p.held[0]!.resolve(trustRequired);
    const alert = document.querySelector('[data-slot="stash-panel"] [role="alert"]');
    expect([p.state.closed, document.querySelector("textarea")?.value, text(alert ?? document.createElement("p")), p.state.outcomes.at(-1), p.reviews.length, p.reviews[1]?.payload.message, optionBoxes().map((b) => b.disabled)]).toEqual([
      0,
      "Keep me",
      TRUST,
      TRUST,
      2,
      null,
      [false, false, false],
    ]);
  });

  test("message-size at the run shows at the field; no review follows, and the next press uses the same token", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], tokenOf("shown", PUSH_PLAN));
    await type(document.querySelector("textarea")!, "Long");
    await stashByButton();
    await p.held[0]!.resolve({ requestId: "run", state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "message-size" } });
    const field = document.querySelector("textarea")!;
    const described = (field.getAttribute("aria-describedby") ?? "").split(" ").map((id) => text(document.getElementById(id) ?? document.createElement("i")));
    const atField = [p.state.closed, field.getAttribute("aria-invalid"), described.includes("The message is too long. Use at most 8 KiB."), p.reviews.length];
    await type(field, "Short");
    await stashByButton();
    expect([atField, p.runs.length, pushed(p.runs[1])]).toEqual([[0, "true", true, 1], 2, { token: "shown", message: "Short", name: undefined }]);
  });
});

describe("StashPanel: the one fallback (T117, user decision 2026-12-11)", () => {
  for (const [code, first] of [["STALE_REVIEW", stale("stash-push")], ["APPROVAL_EXPIRED", expired], ["UNKNOWN_TARGET", unknownToken]] as const) {
    test(`${code}: one review without the input, then one run with the new token and the same input; one status operation`, async () => {
      const p = panel();
      await render(<p.Harness />);
      await answer(p.reviews[0], tokenOf("shown", PUSH_PLAN));
      await type(document.querySelector("textarea")!, "Again");
      await stashByButton();
      await p.held[0]!.resolve(first);
      expect([p.reviews.length, p.reviews[1]?.payload, p.runs.length]).toEqual([2, { action: "stash-push", message: null, includeUntracked: false, keepIndex: false, staged: false }, 1]);
      await answer(p.reviews[1], tokenOf("fresh", PUSH_PLAN));
      expect([p.runs.length, pushed(p.runs[1])]).toEqual([2, { token: "fresh", message: "Again", name: undefined }]);
      await p.held[1]!.progress({ state: "running", phase: "stash-push" });
      expect([p.state.closed, p.state.operations.size]).toEqual([1, 1]);
    });
  }

  // Control 76: skip `samePlan` in the fallback.
  test("a changed ignoredReplaced in the fallback review: no run, the fresh count and T-1 show, and the next press runs the fresh token", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], tokenOf("shown", PUSH_PLAN));
    await stashByButton();
    await p.held[0]!.resolve(stale("stash-push"));
    await answer(p.reviews[1], tokenOf("fresh", { submodules: false, ignoredReplaced: 1 }));
    const stopped = [p.runs.length, p.state.closed, text().includes(IGNORED_1), text(region()).includes(T1), region().className.includes("sr-only")];
    await stashByButton();
    expect([stopped, p.reviews.length, pushed(p.runs[1])?.token, text(region()).includes(T1)]).toEqual([[1, 0, true, true, false], 2, "fresh", false]);
  });

  test("a changed submodule note in the fallback review: no run, and the note shows in the same live region", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    const before = region();
    await stashByButton();
    await p.held[0]!.resolve(expired);
    await answer(p.reviews[1], reviewed({ submodules: true, ignoredReplaced: 0 }));
    expect([p.runs.length, region() === before, text(region())]).toEqual([1, true, `${T1}${SUBMODULES}`]);
  });

  test("a refused fallback review shows its refusal and runs nothing", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    await stashByButton();
    await p.held[0]!.resolve(stale("stash-push"));
    await answer(p.reviews[1], { requestId: "r", state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "nothing-staged" } });
    expect([p.runs.length, p.state.closed, text().includes("No staged change to stash.")]).toEqual([1, 0, true]);
  });

  for (const [code, again, shown] of [["STALE_REVIEW", stale("stash-push"), STALE], ["APPROVAL_EXPIRED", expired, EXPIRED_STASH]] as const) {
    test(`a second ${code} in one press shows the existing text and keeps the panel open`, async () => {
      const p = panel();
      await render(<p.Harness />);
      await answer(p.reviews[0], reviewed(PUSH_PLAN));
      await stashByButton();
      await p.held[0]!.resolve(stale("stash-push"));
      await answer(p.reviews[1], reviewed(PUSH_PLAN));
      await p.held[1]!.resolve(again);
      const alert = document.querySelector('[data-slot="stash-panel"] [role="alert"]');
      expect([p.runs.length, p.state.closed, text(alert ?? document.createElement("p")), p.state.outcomes.at(-1), p.state.operations.size]).toEqual([2, 0, shown, shown, 1]);
    });
  }

  // Control 78: start the fallback after Close (D-2 (a)).
  test("Close during the pending run closes the panel; the run goes on, its outcome reaches the status bar, and no fallback starts", async () => {
    const p = panel();
    await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    await stashByButton();
    await click(document.querySelector('button[aria-label="Close stash panel"]')!);
    const closed = p.state.closed;
    await p.held[0]!.resolve(stale("stash-push"));
    expect([closed, p.reviews.length, p.runs.length, p.state.outcomes.at(-1)]).toEqual([1, 1, 1, STALE]);
  });

  test("T-1: a new repository generation keeps the notice (review MEDIUM-1)", async () => {
    const p = panel();
    const rerender = await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    await stashByButton();
    await p.held[0]!.resolve(stale("stash-push"));
    await answer(p.reviews[1], reviewed({ submodules: false, ignoredReplaced: 1 }));
    const shown = text(region()).includes(T1);
    await rerender(<p.Harness generation={2} />);
    await settle();
    await answer(p.reviews[2], reviewed({ submodules: false, ignoredReplaced: 1 }));
    expect([shown, text(region()).includes(T1), p.reviews.length]).toEqual([true, true, 3]);
  });

  test("T-1 does not show next to a refusal, and an option change clears it (review LOW-S2)", async () => {
    const p = panel();
    const rerender = await render(<p.Harness />);
    await answer(p.reviews[0], reviewed(PUSH_PLAN));
    await stashByButton();
    await p.held[0]!.resolve(stale("stash-push"));
    await answer(p.reviews[1], reviewed({ submodules: false, ignoredReplaced: 1 }));
    await rerender(<p.Harness generation={2} />);
    await answer(p.reviews[2], { requestId: "r", state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "nothing-staged" } });
    const refused = [text(region()).includes(T1), text().includes("No staged change to stash.")];
    await rerender(<p.Harness generation={3} />);
    await answer(p.reviews[3], reviewed({ submodules: false, ignoredReplaced: 1 }));
    const again = text(region()).includes(T1);
    await click(optionBoxes().find((b) => text(b.parentElement!) === "Include untracked files")!);
    expect([refused, again, text(region()).includes(T1)]).toEqual([[false, true], true, false]);
  });
});

// ---- Create branch popover ----

const PENDING = "Arbareto reads the Git facts.";
const EXPIRED_BRANCH = "The review expired. Arbareto changed nothing. Select Create branch from stash again.";
const BRANCH_PLAN = { selector: "stash@{0}", message: "On main: Try the new parser", start: H };
const nameField = () => document.querySelector<HTMLInputElement>('[data-slot="popover-content"] input:not([type])')!;
const describedBy = (element: Element) => (element.getAttribute("aria-describedby") ?? "").split(" ").map((id) => text(document.getElementById(id) ?? document.createElement("i")));
const branchPopover = () => document.querySelector('[data-slot="popover-content"]');
async function openBranch(hold = true) {
  const a = actions({}, hold);
  await render(<a.Harness repositoryId="A" />);
  await select(a.state.api!, "Create branch from stash…");
  return a;
}

describe("Create branch popover (T118, plan.md D7 and D10 0.1.8 flow, contract Δ3 Run input)", () => {
  test("the open sends one nameless review; the name field has the focus, and Create branch waits with the pending text", async () => {
    const a = await openBranch();
    const confirm = buttonNamed("Create branch (");
    expect([a.reviews.length, a.reviews[0]?.payload, document.activeElement === nameField(), confirm.getAttribute("aria-disabled"), describedBy(confirm).includes(PENDING)]).toEqual([
      1,
      { action: "stash-branch", stash: W0, name: null },
      true,
      "true",
      true,
    ]);
  });

  // Control 77: send a review on a name edit.
  test("typing sends no review; Create branch sends one run with the shown token and the name", async () => {
    const a = await openBranch();
    await type(nameField(), "one");
    await answer(a.reviews[0], tokenOf("shown", BRANCH_PLAN));
    await type(nameField(), "two");
    await click(buttonNamed("Create branch ("));
    expect([a.reviews.length, a.runs.length, pushed(a.runs[0])]).toEqual([1, 1, { token: "shown", message: undefined, name: "two" }]);
  });

  test("the review refusal shows at the open, before a name is typed; a name edit keeps it, and Create branch is absent", async () => {
    const a = await openBranch();
    await answer(a.reviews[0], { requestId: "r", state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "local-changes" } });
    const shown = [text().includes("Create branch from stash needs a working tree without local changes. Commit or stash them first."), text().includes("The working tree has local changes.")];
    await type(nameField(), "topic");
    expect([shown, text().includes("Create branch from stash needs a working tree without local changes."), buttonText("Create branch (").length, a.reviews.length]).toEqual([[true, true], true, 0, 1]);
  });

  test("the client-side name rule shows at the field and runs nothing; a name edit clears only the name refusal", async () => {
    const a = await openBranch();
    await answer(a.reviews[0], tokenOf("shown", BRANCH_PLAN));
    await type(nameField(), "@");
    await click(buttonNamed("Create branch ("));
    const refused = [a.runs.length, nameField().getAttribute("aria-invalid"), describedBy(nameField()).includes("Git reads @ as HEAD. Use another branch name.")];
    await type(nameField(), "topic");
    expect([refused, nameField().getAttribute("aria-invalid"), text().includes("Git reads @ as HEAD."), a.reviews.length]).toEqual([[0, "true", true], "false", false, 1]);
  });

  test("name-exists at the run names the ref at the field; no review follows, and a corrected name runs with the same token", async () => {
    const a = await openBranch();
    await answer(a.reviews[0], tokenOf("shown", BRANCH_PLAN));
    await type(nameField(), "topic");
    await click(buttonNamed("Create branch ("));
    await a.held[0]!.resolve({ requestId: "run", state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "name-exists", ref: "refs/heads/Topic" } });
    const atField = [branchPopover() !== null, nameField().getAttribute("aria-invalid"), describedBy(nameField()).includes("The branch Topic exists. Use another name."), a.reviews.length, nameField().value];
    await type(nameField(), "other");
    await click(buttonNamed("Create branch ("));
    expect([atField, pushed(a.runs[1])]).toEqual([[true, "true", true, 1, "topic"], { token: "shown", message: undefined, name: "other" }]);
  });

  for (const [reason, shown] of [["invalid-name", "Git does not accept this branch name."], ["reserved-name", "Git reads @ as HEAD. Use another branch name."]] as const) {
    test(`${reason} at the run shows at the field and keeps the token`, async () => {
      const a = await openBranch();
      await answer(a.reviews[0], tokenOf("shown", BRANCH_PLAN));
      await type(nameField(), "topic");
      await click(buttonNamed("Create branch ("));
      await a.held[0]!.resolve({ requestId: "run", state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason } });
      expect([describedBy(nameField()).includes(shown), a.reviews.length]).toEqual([true, 1]);
    });
  }

  test("the pending run keeps the popover and locks the name field; only a branch progress event closes it", async () => {
    const a = await openBranch();
    await answer(a.reviews[0], tokenOf("shown", BRANCH_PLAN));
    await type(nameField(), "topic");
    await click(buttonNamed("Create branch ("));
    const during = [branchPopover() !== null, nameField().readOnly];
    await a.held[0]!.progress({ state: "running", phase: "stash-apply" });
    const other = branchPopover() !== null;
    await a.held[0]!.progress({ state: "running", phase: "branch" });
    expect([during, other, branchPopover() === null]).toEqual([[true, true], true, true]);
  });

  test("a refused run keeps the popover and the name, shows the refusal in the popover and the status bar, and reviews again without a name", async () => {
    const a = await openBranch();
    await answer(a.reviews[0], tokenOf("shown", BRANCH_PLAN));
    await type(nameField(), "topic");
    await click(buttonNamed("Create branch ("));
    await a.held[0]!.resolve(trustRequired);
    expect([branchPopover() !== null, nameField().value, nameField().readOnly, text(branchPopover()!).includes(TRUST), a.state.outcomes.at(-1), a.reviews.length, a.reviews[1]?.payload.name]).toEqual([true, "topic", false, true, TRUST, 2, null]);
  });

  for (const [code, first] of [["STALE_REVIEW", stale("stash-branch")], ["APPROVAL_EXPIRED", expired], ["UNKNOWN_TARGET", unknownToken]] as const) {
    test(`${code}: one nameless review, then one run with the new token and the same name`, async () => {
      const a = await openBranch();
      await answer(a.reviews[0], tokenOf("shown", BRANCH_PLAN));
      await type(nameField(), "topic");
      await click(buttonNamed("Create branch ("));
      await a.held[0]!.resolve(first);
      expect([a.reviews.length, a.reviews[1]?.payload, a.runs.length]).toEqual([2, { action: "stash-branch", stash: W0, name: null }, 1]);
      await answer(a.reviews[1], tokenOf("fresh", BRANCH_PLAN));
      expect(pushed(a.runs[1])).toEqual({ token: "fresh", message: undefined, name: "topic" });
      await a.held[1]!.progress({ state: "running", phase: "branch" });
      expect(branchPopover()).toBe(null);
    });
  }

  test("a refused fallback review shows its refusal and runs nothing", async () => {
    const a = await openBranch();
    await answer(a.reviews[0], tokenOf("shown", BRANCH_PLAN));
    await type(nameField(), "topic");
    await click(buttonNamed("Create branch ("));
    await a.held[0]!.resolve(stale("stash-branch"));
    await answer(a.reviews[1], { requestId: "r", state: "failed", code: "WORKBENCH_UNAVAILABLE", result: { reason: "local-changes" } });
    expect([a.runs.length, branchPopover() !== null, text().includes("Create branch from stash needs a working tree without local changes.")]).toEqual([1, true, true]);
  });

  // Control: skip the count comparison in the fallback.
  test("a fallback review with a new count of replaced ignored files shows it and runs nothing", async () => {
    const a = await openBranch();
    await answer(a.reviews[0], tokenOf("shown", BRANCH_PLAN));
    await type(nameField(), "one");
    await click(buttonNamed("Create branch ("));
    await a.held[0]!.resolve(expired);
    await answer(a.reviews[1], tokenOf("fresh", { ...BRANCH_PLAN, ignoredReplaced: 1 }));
    expect([a.runs.length, text().includes("Git replaces 1 ignored file with the file of the entry.")]).toEqual([1, true]);
    await click(buttonNamed("Create branch ("));
    expect([a.runs.length, pushed(a.runs[1])]).toEqual([2, { token: "fresh", message: undefined, name: "one" }]);
  });

  test("a second APPROVAL_EXPIRED in one confirm shows the existing text and keeps the popover", async () => {
    const a = await openBranch();
    await answer(a.reviews[0], tokenOf("shown", BRANCH_PLAN));
    await type(nameField(), "topic");
    await click(buttonNamed("Create branch ("));
    await a.held[0]!.resolve(expired);
    await answer(a.reviews[1], tokenOf("fresh", BRANCH_PLAN));
    await a.held[1]!.resolve(expired);
    expect([a.runs.length, branchPopover() !== null, text(branchPopover()!).includes(EXPIRED_BRANCH), a.state.outcomes.at(-1)]).toEqual([2, true, true, EXPIRED_BRANCH]);
  });

  test("Cancel during the pending run closes the popover; the run goes on, and no fallback starts (D-2 (a))", async () => {
    const a = await openBranch();
    await answer(a.reviews[0], tokenOf("shown", BRANCH_PLAN));
    await type(nameField(), "topic");
    await click(buttonNamed("Create branch ("));
    await click(buttonNamed("Cancel"));
    const closed = branchPopover() === null;
    await a.held[0]!.resolve(stale("stash-branch"));
    expect([closed, a.reviews.length, a.runs.length, a.state.outcomes.at(-1)]).toEqual([true, 1, 1, STALE]);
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
