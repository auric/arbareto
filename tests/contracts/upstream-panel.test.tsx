// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 017 T033: the Upstream panel of `src/frontend/branches/UpstreamPanel.tsx` (spec FR-040 to FR-046; plan.md D6, D12 G50 to G55, G50a to G50e, G51a, G54a; board B2).

import { afterEach, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { ReviewWorkbenchResult, RunWorkbenchResult } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { contractChecked, fixtureId } from "./bridge-contract";
import type { UpstreamPanelProps } from "../../src/frontend/branches/UpstreamPanel";
import type { StatusOperation } from "../../src/frontend/status/OperationStatus";
import { answer, button, click, press, settle, text, type Call } from "./sync-fake";

printOrigin("../../src/frontend/branches/UpstreamPanel.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { UpstreamPanel } = await import("../../src/frontend/branches/UpstreamPanel");

// plan.md D12 texts, written out so that a changed text turns the test red.
const G50 = "Upstream of feature/login";
const G50a = "Current upstream";
const G50b = "missing";
const G50c = "Filter remote-tracking branches";
const G50d = "feature/login has no upstream.";
const G50e = "Reading the upstream of feature/login…";
const G51 = "Git writes branch.feature/login.remote and branch.feature/login.merge.";
const SET = "Set upstream (Ctrl+Enter)";
const REMOVE = "Remove upstream";
const G52 = "feature/login now tracks origin/main.";
const G53 = "feature/login has no upstream now.";
const G54 = "The upstream changed after the review. Nothing changed.";
const G55a = "Select a remote-tracking branch.";
const G55 = "No remote-tracking branch. Fetch first.";
const G54a = "A Git config file outside this repository sets the upstream of feature/login. Arbareto changes only the repository config file. Change the upstream in that file.";

const TARGET = { repositoryId: fixtureId(1), repositoryGeneration: 1 };
const TOKEN = fixtureId(10);
const BRANCH = { ref: "refs/heads/feature/login", name: "feature/login" };
const REMOTES = [
  { ref: "refs/remotes/origin/feature/login", name: "origin/feature/login" },
  { ref: "refs/remotes/origin/main", name: "origin/main" },
  { ref: "refs/remotes/upstream-fork/main", name: "upstream-fork/main" },
];
type Plan = { upstream: string; remote: string | null; merge: string | null; remoteMissing: boolean; chosen: string | null };
const NONE: Plan = { upstream: "", remote: null, merge: null, remoteMissing: false, chosen: null };
const SET_UP: Plan = { upstream: "refs/remotes/origin/feature/login", remote: "origin", merge: "refs/heads/feature/login", remoteMissing: false, chosen: null };

function reviewed(action: "set-upstream" | "unset-upstream", plan: Plan, token = false) {
  const result = ReviewWorkbenchResult.parse({ action, plan: { branch: BRANCH.ref, ...plan }, ...(token ? { workbenchToken: TOKEN } : {}) });
  return { requestId: fixtureId(20), operationId: fixtureId(21), state: "succeeded", repositoryGeneration: 1, result };
}
function refused(code: string, result?: Record<string, unknown>) {
  return { requestId: fixtureId(20), state: code === "WORKBENCH_UNAVAILABLE" ? "failed" : "rejected", code, ...(result === undefined ? {} : { result }) };
}
function ran(action: "set-upstream" | "unset-upstream", upstream: string) {
  const result = RunWorkbenchResult.parse({ action, branch: BRANCH.ref, upstream });
  return { requestId: fixtureId(22), operationId: fixtureId(23), state: "succeeded", repositoryGeneration: 1, result };
}

function createDouble() {
  const calls: Call[] = [];
  const make =
    (operation: string) =>
    (...args: unknown[]) =>
      new Promise((resolve) => {
        const call: Call = { operation, args, done: false, resolve: (r) => void ((call.done = true), resolve(r)) };
        calls.push(call);
      });
  const bridge = contractChecked({ reviewWorkbench: make("reviewWorkbench"), runWorkbench: make("runWorkbench") }) as unknown as UpstreamPanelProps["bridge"];
  const of = (operation: string) => calls.filter((c) => c.operation === operation);
  return { bridge, of, pending: (operation: string) => of(operation).find((c) => !c.done) };
}
type Double = ReturnType<typeof createDouble>;
const payloads = (d: Double) => d.of("reviewWorkbench").map((c) => c.args[1]);

const roots: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of roots.splice(0)) await unmount();
});
async function mount(fields: { remotes?: UpstreamPanelProps["remotes"] } = {}) {
  const double = createDouble();
  const ops: StatusOperation[] = [];
  const closed: number[] = [];
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const node = (remotes: UpstreamPanelProps["remotes"]): ReactNode => (
    <UpstreamPanel
      branch={BRANCH}
      remotes={remotes}
      bridge={double.bridge}
      target={() => TARGET}
      readKey="digest-1"
      blockedReason={null}
      operationRunning={false}
      onOperation={(op) => ops.push(op)}
      onEnded={() => {}}
      onClose={() => closed.push(1)}
    />
  );
  await act(async () => root.render(node(fields.remotes ?? REMOTES)));
  roots.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  await settle();
  return { double, ops, closed, show: (remotes: UpstreamPanelProps["remotes"]) => act(async () => root.render(node(remotes))) };
}
const panel = () => document.querySelector('[data-slot="upstream-panel"]')!;
const options = () => [...document.querySelectorAll('[role="option"]')];
/** JSX puts no space between sibling elements, so each child text joins with one space. */
const parts = (element: Element) => (element.children.length === 0 ? text(element) : [...element.children].map((c) => text(c)).join(" "));
const selected = () => parts(document.querySelector('[role="option"][aria-selected="true"]')!);
/** The `dt` and `dd` pairs of the panel. */
const facts = () => [...panel().querySelectorAll("dt")].map((dt) => `${text(dt)}: ${parts(dt.nextElementSibling!)}`);
const reasonOf = (b: HTMLElement) => text(document.getElementById(b.getAttribute("aria-describedby") ?? "") ?? undefined);

describe("Upstream panel (T033, FR-040 to FR-046)", () => {
  test("the open review sends no upstream, the filter has the first focus, and the panel states the reading text", async () => {
    const { double } = await mount();
    expect(payloads(double)).toEqual([{ action: "set-upstream", branch: BRANCH.ref, upstream: null }]);
    expect(text(document.querySelector("h2")!)).toBe(G50);
    expect(text(panel())).toContain(G50e);
    expect(panel().closest("section")!.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute("aria-label")).toBe(G50c);
    expect(document.activeElement?.getAttribute("placeholder")).toBe(G50c);
  });

  test("no upstream: Remove upstream is unavailable with G50d, and the panel names the keys (FR-042, FR-043)", async () => {
    const { double } = await mount();
    await answer(double.pending("reviewWorkbench"), reviewed("set-upstream", NONE));
    expect(facts()).toEqual([`${G50a}: No upstream`]);
    expect(text(panel())).toContain(G51);
    expect(options().map(parts)).toEqual(REMOTES.map((r) => r.name));
    const remove = button(REMOVE);
    expect(remove.hasAttribute("disabled") || remove.getAttribute("aria-disabled") === "true").toBe(true);
    expect(reasonOf(remove)).toBe(G50d);
    expect(button(SET).getAttribute("aria-describedby")).toBeNull();
    expect(button("Close upstream panel")).toBeDefined();
  });

  test("an upstream set: the values show before a click, the row is marked, and Set upstream runs after an equal review (FR-043, FR-045)", async () => {
    const { double, ops, closed } = await mount();
    await answer(double.pending("reviewWorkbench"), reviewed("set-upstream", SET_UP));
    expect(facts()).toEqual([`${G50a}: origin/feature/login`, "branch.feature/login.remote: origin", "branch.feature/login.merge: refs/heads/feature/login"]);
    expect(selected()).toBe(`origin/feature/login ${G50a}`);
    await press(document.querySelector('[role="listbox"]')!, "ArrowDown");
    expect(selected()).toBe("origin/main");
    await click(button(SET));
    expect(payloads(double)[1]).toEqual({ action: "set-upstream", branch: BRANCH.ref, upstream: "refs/remotes/origin/main" });
    await answer(double.pending("reviewWorkbench"), reviewed("set-upstream", { ...SET_UP, chosen: "refs/remotes/origin/main" }, true));
    expect(double.of("runWorkbench")[0]!.args[1]).toEqual({ workbenchToken: TOKEN, start: true });
    await answer(double.pending("runWorkbench"), ran("set-upstream", "refs/remotes/origin/main"));
    expect(ops.at(-1)!.outcome).toBe(G52);
    expect(ops.at(-1)!.texts).toEqual(["Set upstream", "Setting upstream", "Set upstream details"]);
    expect(closed).toEqual([1]);
  });

  test("a missing remote shows the configured values with the badge and allows Remove upstream (spec Edge Cases, G50b, G53)", async () => {
    const { double, ops, closed } = await mount();
    await answer(double.pending("reviewWorkbench"), reviewed("set-upstream", { upstream: "", remote: "old-remote", merge: "refs/heads/feature/login", remoteMissing: true, chosen: null }));
    expect(facts()).toEqual([`${G50a}: old-remote ${G50b}`, "branch.feature/login.remote: old-remote", "branch.feature/login.merge: refs/heads/feature/login"]);
    await click(button(REMOVE));
    expect(payloads(double)[1]).toEqual({ action: "unset-upstream", branch: BRANCH.ref });
    await answer(double.pending("reviewWorkbench"), reviewed("unset-upstream", { upstream: "", remote: "old-remote", merge: "refs/heads/feature/login", remoteMissing: true, chosen: null }, true));
    await answer(double.pending("runWorkbench"), ran("unset-upstream", ""));
    expect(ops.at(-1)!.outcome).toBe(G53);
    expect(ops.at(-1)!.texts).toEqual(["Remove upstream", "Removing upstream", "Remove upstream details"]);
    expect(closed).toEqual([1]);
  });

  test("an upstream changed after the open review gives G54 and no run (FR-044, US5 scenario 3)", async () => {
    const { double } = await mount();
    await answer(double.pending("reviewWorkbench"), reviewed("set-upstream", SET_UP));
    await click(button(SET));
    const moved = { upstream: "refs/remotes/upstream-fork/main", remote: "upstream-fork", merge: "refs/heads/main", remoteMissing: false, chosen: SET_UP.upstream };
    await answer(double.pending("reviewWorkbench"), reviewed("set-upstream", moved, true));
    expect(double.of("runWorkbench")).toHaveLength(0);
    expect(text(panel())).toContain(G54);
    expect(facts()[0]).toBe(`${G50a}: upstream-fork/main`);
  });

  test("a second REPOSITORY_CHANGED states the change, without the code (T054)", async () => {
    const { double } = await mount();
    await answer(double.pending("reviewWorkbench"), refused("REPOSITORY_CHANGED"));
    expect(text(document.querySelector('[role="alert"]')!)).toBe("The repository changed before the action started. Arbareto changed nothing. Try again.");
    expect(reasonOf(button(SET))).toBe("The repository changed before the action started. Arbareto changed nothing. Try again.");
  });

  test("a stale run without a reason gives the general text, not G54: another commit gives it too", async () => {
    const { double, ops } = await mount();
    await answer(double.pending("reviewWorkbench"), reviewed("set-upstream", SET_UP));
    await click(button(SET));
    await answer(double.pending("reviewWorkbench"), reviewed("set-upstream", { ...SET_UP, chosen: SET_UP.upstream }, true));
    await answer(double.pending("runWorkbench"), { requestId: fixtureId(22), operationId: fixtureId(23), state: "failed", code: "STALE_REVIEW" });
    expect(text(panel())).toContain("The repository changed before the action started. Arbareto changed nothing. Try again.");
    expect(text(panel())).not.toContain(G54);
    // The status bar gives the general text of a response without its own outcome (status-area.test.tsx).
    expect(ops.at(-1)!.outcome).toBeUndefined();
  });

  test("a picked row that a newer read drops leaves no pick: Set upstream is unavailable with G55a until the user selects a row (T058)", async () => {
    const { double, show } = await mount();
    await answer(double.pending("reviewWorkbench"), reviewed("set-upstream", SET_UP));
    await click(options()[2]!);
    expect(selected()).toBe("upstream-fork/main");
    await show(REMOTES.slice(0, 2));
    expect(options()).toHaveLength(2);
    expect(document.querySelector('[role="option"][aria-selected="true"]')).toBeNull();
    expect(reasonOf(button(SET))).toBe(G55a);
    await click(button(SET));
    expect(payloads(double)).toHaveLength(1);
    // A filter text selects no row in place of the dropped pick.
    const filter = document.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(filter, "main");
      filter.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(reasonOf(button(SET))).toBe(G55a);
    await click(options()[0]!);
    await click(button(SET));
    expect(payloads(double).at(-1)).toEqual({ action: "set-upstream", branch: BRANCH.ref, upstream: "refs/remotes/origin/main" });
  });

  test("the filter names the selected row for assistive technology while the arrow keys move it (T057, FR-040)", async () => {
    const { double } = await mount();
    await answer(double.pending("reviewWorkbench"), reviewed("set-upstream", NONE));
    const filter = document.activeElement!;
    const active = () => text(document.getElementById(filter.getAttribute("aria-activedescendant") ?? "") ?? undefined);
    expect(active()).toBe("origin/feature/login");
    await press(filter, "ArrowDown");
    expect(active()).toBe("origin/main");
  });

  test("no remote-tracking branch: G55 shows and Set upstream is unavailable with it", async () => {
    const { double } = await mount({ remotes: [] });
    expect(document.activeElement).toBe(panel());
    await answer(double.pending("reviewWorkbench"), reviewed("set-upstream", NONE));
    expect(text(panel())).toContain(G55);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(reasonOf(button(SET))).toBe(G55);
  });

  test("a key outside the repository config file refuses both actions with G54a (research P7)", async () => {
    const { double } = await mount();
    await answer(double.pending("reviewWorkbench"), refused("WORKBENCH_UNAVAILABLE", { reason: "config-in-include" }));
    expect(text(document.querySelector('[role="alert"]')!)).toBe(G54a);
    expect(reasonOf(button(SET))).toBe(G54a);
    expect(reasonOf(button(REMOVE))).toBe(G54a);
  });

  test("the filter narrows the rows and keeps a visible selection", async () => {
    const { double } = await mount();
    await answer(double.pending("reviewWorkbench"), reviewed("set-upstream", NONE));
    const filter = document.activeElement as HTMLInputElement;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(filter, "fork");
      filter.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    expect(options().map(parts)).toEqual(["upstream-fork/main"]);
    expect(selected()).toBe("upstream-fork/main");
  });

  test("a filter with no match keeps the selected row listed, so Set upstream never acts on a hidden row (FR-043)", async () => {
    const { double } = await mount();
    await answer(double.pending("reviewWorkbench"), reviewed("set-upstream", NONE));
    const filter = document.activeElement as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(filter, "no-such-branch");
      filter.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    expect(options().map(parts)).toEqual(["origin/feature/login"]);
    expect(selected()).toBe("origin/feature/login");
  });
});
