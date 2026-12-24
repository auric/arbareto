// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// A trust refusal that arrives after Cancel must open no trust question.

import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { A, menuWorld, option, popover, refused, rightClick } from "./commit-menu-fake";
import { stubLayout } from "./history-fake";
import { answer, button, click, menuItem, mountWorkbench, settle, unmountAll, warmWorkbench } from "./sync-fake";

printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");
await warmWorkbench(workbench);

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(unmountAll);

for (const [name, item, start] of [
  ["Reset", "Reset current branch (main) to here…", null],
  ["Check out", "Check out this commit (detached HEAD)…", null],
  ["Create branch", "Create branch here…", "Create"],
] as const)
  for (const cancel of [false, true])
    test(`${name}: a trust refusal ${cancel ? "after Cancel asks nothing" : "asks once"}`, async () => {
      const world = menuWorld();
      world.answers.reviewWorkbench = undefined;
      const double = await mountWorkbench(workbench, world);
      await rightClick(option(A)!);
      await click(menuItem(item));
      await settle();
      if (start !== null) {
        const field = popover()!.querySelector<HTMLInputElement>("input")!;
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "topic-2");
          field.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await click([...popover()!.querySelectorAll<HTMLElement>("button")].find((b) => (b.textContent ?? "").startsWith(start))!);
      }
      const review = double.pending("reviewWorkbench")!;
      if (cancel) await click(button("Cancel", popover()!));
      await answer(review, refused("TRUST_REQUIRED"));
      await settle();
      expect(double.count("approveTrust")).toBe(cancel ? 0 : 1);
    });
