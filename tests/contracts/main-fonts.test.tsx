// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { expect, mock, test } from "bun:test";
import { act } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";

// Feature 018 FR-017 and FR-019: `main.tsx` applies the stored fonts at the start and gives each Windows text size to the font module.

printOrigin("../../src/frontend/main.tsx", import.meta.dir);
registerDom();
const succeeded = (result: unknown) => ({ requestId: fixtureId(1), operationId: fixtureId(2), state: "succeeded", result });
let textScaleEvent: (value: unknown) => void = () => {};
const answers: Record<string, unknown> = {
  currentSession: succeeded({ textScale: 1.25 }),
  readToolSettings: succeeded({ terminal: "windowsTerminal", fonts: { uiSize: 14, codeSize: 20, codeFont: "Fira Code" }, updateCheck: false }),
};
mock.module("../../src/frontend/bridge", () => ({
  createBridge: (_session: unknown, onTextScale: typeof textScaleEvent) => {
    textScaleEvent = onTextScale;
    return new Proxy({}, { get: (_, name) => async () => answers[String(name)] ?? { requestId: fixtureId(3), state: "rejected", code: "INVALID_REQUEST" } });
  },
}));
const Empty = () => null;
mock.module("../../src/frontend/app/Workbench", () => ({ Workbench: Empty, ChangesPaneMount: Empty, ComparisonViewMount: Empty, HistoryViewMount: Empty }));
mock.module("../../src/frontend/boot/BootView", () => ({ BootView: Empty, bootActions: () => ({}), gitSaveFailed: () => false, markBootView: () => {} }));

test("the stored fonts apply at the start, and the diff line follows each Windows text size", async () => {
  document.body.innerHTML = '<div id="root"></div>';
  const value = (name: string) => document.documentElement.style.getPropertyValue(name);
  await act(async () => {
    await import("../../src/frontend/main");
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect({ ui: value("--font-ui"), code: value("--font-code"), family: value("--font-mono") }).toEqual({ ui: "14px", code: "20px", family: '"Fira Code", var(--code-fonts)' });
  expect(value("--diffs-line-height")).toBe("31px");
  await act(async () => textScaleEvent(1.5));
  expect(value("--diffs-line-height")).toBe("38px");
});
