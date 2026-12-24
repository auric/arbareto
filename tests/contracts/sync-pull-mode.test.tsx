// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { fixtureId } from "./bridge-contract";
import { answer, button, buttons, click, createWorld, mountWorkbench, oid, press, settle, succeeded, text, unmountAll } from "./sync-fake";

// tasks.md T067 (feature 003). Spec FR-027, FR-057. Plan D6, D12. Data-model §6, §7. Contract Δ3 `reviewSync` `integrate`.

printOrigin("../../src/frontend/sync/PullModeChoice.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/NoticeBand.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(unmountAll);

const TOKEN = fixtureId(101);
const TOKEN_2 = fixtureId(102);

const QUESTION = "The branch and its upstream have diverged. Choose Rebase or Merge for this pull. Arbareto does not change the Git configuration.";
const band = () => document.querySelector('[data-slot="notice-band"]')!;
const status = () => [...document.querySelectorAll('footer [role="status"]')].map((s) => text(s)).join(" | ");
const pullResult = (integration: Record<string, unknown>, modeSource: string | null) => ({ action: "pull", counts: { ahead: 2, behind: 3 }, integration, modeSource });
const done = (action: string, modeSource: string | null) => succeeded({ action, counts: { ahead: 2, behind: 3 }, integration: { state: "done" }, modeSource });

// Pull (use Git's configuration) on a diverged branch without a configured mode.
async function modeRequired(world = createWorld()) {
  const double = await mountWorkbench(workbench, world);
  await click(document.querySelector<HTMLElement>('button[data-slot="pull-main"]')!);
  const review = double.pending("reviewSync")!;
  expect(review.args[1]).toEqual({ action: "pull", expectBranch: "refs/heads/main" });
  await answer(review, succeeded({ action: "pull", plan: { remotes: ["origin"], mode: null }, syncReviewToken: TOKEN }));
  await answer(double.pending("sync"), succeeded(pullResult({ state: "mode-required" }, null)));
  return double;
}

// A pull whose integration would replace files of the user: its fetch ended, and Git did not merge.
async function reviewRequired(mode: "merge" | null, plan: Record<string, unknown>) {
  const double = await mountWorkbench(workbench, createWorld());
  await click(document.querySelector<HTMLElement>('button[data-slot="pull-main"]')!);
  await answer(double.pending("reviewSync"), succeeded({ action: "pull", plan: { remotes: ["origin"], mode }, syncReviewToken: TOKEN }));
  await answer(double.pending("sync"), succeeded(pullResult({ state: "review-required" }, null)));
  const review = double.pending("reviewSync")!;
  expect(review.args[1]).toEqual({ action: "integrate", ...(mode === null ? {} : { mode }), expectBranch: "refs/heads/main" });
  await answer(review, succeeded({ action: "integrate", plan: { remotes: ["origin"], mode, upstream: { ref: "refs/remotes/origin/main", objectId: oid(3) }, ...plan }, syncReviewToken: TOKEN_2 }));
  await settle();
  return double;
}

describe("a pull that would replace ignored files (FR-027)", () => {
  test("it asks after the fetch, Cancel has the first focus and starts nothing, and Pull runs the reviewed integration", async () => {
    for (const mode of ["merge", null] as const) for (const end of ["Cancel", "Pull"]) {
      const double = await reviewRequired(mode, { ignoredReplaced: 2 });
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
      expect(text(dialog)).toContain("Git replaces 2 ignored files with the files of origin/main.");
      expect(text(document.activeElement!)).toBe("Cancel");
      expect(double.count("sync")).toBe(1);
      expect(status()).toContain("Pull fetched. The current branch did not change.");
      await click(button(end, dialog));
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(double.count("sync")).toBe(end === "Pull" ? 2 : 1);
      if (end === "Pull") {
        expect(double.pending("sync")!.args[1]).toEqual({ syncReviewToken: TOKEN_2, start: true });
        await answer(double.pending("sync"), done("integrate", null));
        expect(status()).toContain("Pull completed");
      }
      await unmountAll();
    }
  });

  // Control: drop `expectBranch` of the `integrate` that `start` returns, and this case turns red.
  test("a branch switch outside Arbareto during the fetch: the integration names the branch of the pull", async () => {
    const world = createWorld();
    const double = await mountWorkbench(workbench, world);
    await click(document.querySelector<HTMLElement>('button[data-slot="pull-main"]')!);
    await answer(double.pending("reviewSync"), succeeded({ action: "pull", plan: { remotes: ["origin"], mode: "merge" }, syncReviewToken: TOKEN }));
    world.head = { state: "branch", target: "refs/heads/twin", oid: oid(1) };
    world.branches = [...world.branches.map((b) => ({ ...b, current: false })), { ...world.branches[0]!, name: "twin" }];
    await press(document.body, "F5");
    await settle();
    await answer(double.pending("sync"), succeeded(pullResult({ state: "review-required" }, null)));
    expect(double.pending("reviewSync")!.args[1]).toEqual({ action: "integrate", mode: "merge", expectBranch: "refs/heads/main" });
  });

  test("files that the user removed in the meantime need no question", async () => {
    const double = await reviewRequired(null, {});
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(double.pending("sync")!.args[1]).toEqual({ syncReviewToken: TOKEN_2, start: true });
  });
});

describe("pull mode choice (FR-027)", () => {
  test("integration mode-required shows the question with Rebase and Merge, and states that no configuration changes", async () => {
    await modeRequired();
    expect(text(band())).toContain(QUESTION);
    const group = band().querySelector('[role="group"][aria-label="Pull mode"]')!;
    expect(group).not.toBeNull();
    expect([...group.querySelectorAll("button")].map((b) => text(b))).toEqual(["Rebase", "Merge", "Cancel"]);
    expect(status()).not.toContain("Pull completed");
  });

  test("each choice sends reviewSync integrate with its mode, and Rebase opens no further confirmation (FR-057)", async () => {
    for (const mode of ["rebase", "merge"] as const) {
      const double = await modeRequired();
      await click(button(mode === "rebase" ? "Rebase" : "Merge", band()));
      const review = double.pending("reviewSync")!;
      expect(review.args[1]).toEqual({ action: "integrate", mode, expectBranch: "refs/heads/main" });
      await answer(review, succeeded({ action: "integrate", plan: { remotes: ["origin"], mode }, syncReviewToken: TOKEN_2 }));
      expect(document.querySelector('[role="dialog"], [role="alertdialog"]')).toBeNull();
      const start = double.pending("sync")!;
      expect(start.args[1]).toEqual({ syncReviewToken: TOKEN_2, start: true });
      expect(text(band())).not.toContain(QUESTION);
      await answer(start, done("integrate", "payload"));
      await unmountAll();
    }
  });

  test("the keyboard reaches both choices, and Escape cancels with no request", async () => {
    const double = await modeRequired();
    const rebase = button("Rebase", band());
    const merge = button("Merge", band());
    expect(document.activeElement).toBe(rebase);
    for (const b of [rebase, merge]) {
      expect(b.getAttribute("aria-disabled")).not.toBe("true");
      expect(b.tabIndex).toBe(0);
    }
    const reviews = double.count("reviewSync");
    await press(document.activeElement!, "Escape");
    expect(text(band())).not.toContain(QUESTION);
    expect(double.count("reviewSync")).toBe(reviews);
    expect(double.count("sync")).toBe(1);
  });

  test("Cancel removes the question with no request", async () => {
    const double = await modeRequired();
    await click(button("Cancel", band()));
    expect(text(band())).not.toContain(QUESTION);
    expect(double.count("reviewSync")).toBe(1);
  });

  test("the result names the mode source", async () => {
    for (const [source, line] of [
      ["payload", "Pull completed. The choice for this pull selected the mode."],
      ["branch", "Pull completed. branch.main.rebase selected the mode."],
      ["pull", "Pull completed. pull.rebase selected the mode."],
      ["pull-ff", "Pull completed. pull.ff selected the mode."],
    ] as const) {
      const double = await mountWorkbench(workbench, createWorld());
      await click(document.querySelector<HTMLElement>('button[data-slot="pull-main"]')!);
      await answer(double.pending("reviewSync"), succeeded({ action: "pull", plan: { remotes: ["origin"], mode: null }, syncReviewToken: TOKEN }));
      await answer(double.pending("sync"), done("pull", source));
      expect(status()).toContain(line);
      await unmountAll();
    }
  });

  test("another pull that ends done removes the question", async () => {
    const double = await modeRequired();
    expect(text(band())).toContain(QUESTION);
    await click(document.querySelector<HTMLElement>('button[data-slot="pull-main"]')!);
    await answer(double.pending("reviewSync"), succeeded({ action: "pull", plan: { remotes: ["origin"], mode: null }, syncReviewToken: TOKEN_2 }));
    await answer(double.pending("sync"), done("pull", "pull"));
    expect(text(band())).not.toContain(QUESTION);
  });

  // Control: drop the `head.current` compare of the outcome in `start` of `useSync`, and this case turns red.
  test("a branch switch outside Arbareto during the fetch: the text names the fetch, and no text asks for a choice", async () => {
    const world = createWorld();
    const double = await mountWorkbench(workbench, world);
    await click(document.querySelector<HTMLElement>('button[data-slot="pull-main"]')!);
    await answer(double.pending("reviewSync"), succeeded({ action: "pull", plan: { remotes: ["origin"], mode: null }, syncReviewToken: TOKEN }));
    world.head = { state: "branch", target: "refs/heads/twin", oid: oid(1) };
    world.branches = [...world.branches.map((b) => ({ ...b, current: false })), { ...world.branches[0]!, name: "twin" }];
    await press(document.body, "F5");
    await settle();
    await answer(double.pending("sync"), succeeded(pullResult({ state: "mode-required" }, null)));
    await settle();
    expect(text(document.body)).not.toContain("Choose Rebase or Merge");
    expect(status()).toContain("Pull fetched. The current branch did not change.");
  });

  // Control: drop the `headTarget` check of `modeChoice` in `useSync`, and this case turns red.
  test("another branch at the same commit removes the question", async () => {
    const world = createWorld();
    await modeRequired(world);
    expect(text(band())).toContain(QUESTION);
    world.head = { state: "branch", target: "refs/heads/twin", oid: oid(1) };
    world.branches = [...world.branches.map((b) => ({ ...b, current: false })), { ...world.branches[0]!, name: "twin" }];
    await press(document.body, "F5");
    await settle();
    expect(text(document.body)).not.toContain(QUESTION);
  });

  test("a new HEAD commit on the same branch removes the question", async () => {
    const world = createWorld();
    await modeRequired(world);
    expect(text(band())).toContain(QUESTION);
    world.head = { state: "branch", target: "refs/heads/main", oid: oid(5) };
    world.branches = world.branches.map((b) => ({ ...b, objectId: oid(5) }));
    await press(document.body, "F5");
    await settle();
    expect(text(band())).not.toContain(QUESTION);
  });

  // The workbench later moves focus back by its own rules, so this test renders the row alone.
  test("the question takes no focus from an input, a textarea, or a contenteditable element, and takes it otherwise", async () => {
    const { PullModeChoice } = await import("../../src/frontend/sync/PullModeChoice");
    const { createRoot } = await import("react-dom/client");
    const { act } = await import("react");
    const editable = () => {
      const div = document.createElement("div");
      div.contentEditable = "true";
      return div;
    };
    for (const [make, keeps] of [[() => document.createElement("input"), true], [() => document.createElement("textarea"), true], [editable, true], [() => document.createElement("button"), false]] as const) {
      const field = document.body.appendChild(make());
      field.focus();
      expect(document.activeElement).toBe(field);
      const host = document.body.appendChild(document.createElement("div"));
      const root = createRoot(host);
      await act(async () => root.render(<PullModeChoice onChoose={() => {}} onCancel={() => {}} reason={null} />));
      expect(document.activeElement === field).toBe(keeps);
      if (!keeps) expect(document.activeElement).toBe(button("Rebase", host));
      await act(async () => root.unmount());
      host.remove();
      field.remove();
    }
  });

  test("a pull result without mode-required shows no question", async () => {
    const double = await mountWorkbench(workbench, createWorld());
    await click(document.querySelector<HTMLElement>('button[data-slot="pull-main"]')!);
    await answer(double.pending("reviewSync"), succeeded({ action: "pull", plan: { remotes: ["origin"], mode: null }, syncReviewToken: TOKEN }));
    await answer(double.pending("sync"), succeeded(pullResult({ state: "up-to-date" }, null)));
    await settle();
    expect(buttons("Rebase")).toHaveLength(0);
    expect(text(document.body)).not.toContain(QUESTION);
  });
});

describe("pull mode row while an operation runs (plan D12)", () => {
  const RUNNING = "A Git operation is running. Its progress and Cancel are in the status bar.";
  async function render(props: { reason: string | null; running?: boolean }) {
    const { PullModeChoice } = await import("../../src/frontend/sync/PullModeChoice");
    const { createRoot } = await import("react-dom/client");
    const { act } = await import("react");
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    let chosen = 0;
    await act(async () => root.render(<PullModeChoice onChoose={() => void chosen++} onCancel={() => {}} {...props} />));
    return {
      host,
      chosen: () => chosen,
      done: async () => {
        await act(async () => root.unmount());
        host.remove();
      },
    };
  }
  const described = (control: Element) => document.getElementById(control.getAttribute("aria-describedby") ?? "");

  test("Rebase and Merge stay disabled and focusable; the running reason is only in the tooltip and a hidden description", async () => {
    const { BLOCKED_TEXT } = await import("../../src/frontend/changes/HunkControls");
    const { keyboardFocus, tooltipText } = await import("./sync-fake");
    const view = await render({ reason: BLOCKED_TEXT.running, running: true });
    expect(text(view.host)).not.toContain(BLOCKED_TEXT.running);
    for (const label of ["Rebase", "Merge"]) {
      const control = button(label, view.host);
      expect(control.getAttribute("aria-disabled")).toBe("true");
      expect(control.tabIndex).toBe(0);
      expect(described(control)?.textContent).toBe(RUNNING);
      expect(described(control)!.classList.contains("sr-only")).toBe(true);
      await keyboardFocus(control);
      expect(tooltipText()).toBe(RUNNING);
      await click(control);
    }
    expect(view.chosen()).toBe(0);
    await view.done();
  });

  test("a reason other than a running operation stays visible", async () => {
    const { BLOCKED_TEXT } = await import("../../src/frontend/changes/HunkControls");
    const view = await render({ reason: BLOCKED_TEXT.unknown });
    const control = button("Rebase", view.host);
    expect(described(control)?.textContent).toBe(BLOCKED_TEXT.unknown);
    expect(described(control)!.classList.contains("sr-only")).toBe(false);
    expect(text(view.host)).toContain(BLOCKED_TEXT.unknown);
    await view.done();
  });
});
