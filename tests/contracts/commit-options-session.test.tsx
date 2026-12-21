// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import type { BridgeResponse } from "../../src/frontend/bridge";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { commitReviewed, fixtureId } from "./bridge-contract";
import { describedBy, pressKey, typeInto, views } from "./commit-fake";
import { COMMIT_LABEL, identity, IDENTITY, ok, optionItem, template, unavailable } from "./commit-options-fake";
import { stubLayout } from "./history-fake";
import { answer, button, click, createWorld, mountWorkbench, text, unmountAll } from "./sync-fake";

// Feature 020 tasks.md T049 (US3, US5). Data-model §1 (`author`, FR-002) and §4 (`loadedText`, FR-027).
// The tray mounts only in the Commit view, so these tests switch to History and back in the real Workbench.

printOrigin("../../src/frontend/commit/CommitTray.tsx", import.meta.dir);
printOrigin("../../src/frontend/state/workbench.ts", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(unmountAll);

const STAGED = [{ entryId: "e1", category: "staged", path: "a.ts", pathBytes: "YS50cw==" }];
const TEXT = "Subject line\n\nDetails\n";
const UNCHANGED = "The message is still the template. Edit it first.";
const REPORT = { generation: 1, programs: {}, state: "approved", persistence: "repository", approvalRequired: { reads: false, commit: false, sync: false }, entries: [], hooks: [], trustId: "trust-1" };
const world = (readCommitTemplate: () => BridgeResponse) => createWorld({ entries: STAGED as never, answers: { readCommitIdentity: () => identity(IDENTITY), readCommitTemplate } });
const message = () => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Commit message"]')!;
const commitButton = () => button(COMMIT_LABEL);
async function historyAndBack() {
  await click(button("History", views()));
  expect(document.querySelector('textarea[aria-label="Commit message"]')).toBeNull();
  await click(button("Commit", views()));
}

describe("the window session keeps the commit options of the Commit view (T049)", () => {
  test("A: an applied author stays after History and back, and the review and the commit carry it", async () => {
    const double = await mountWorkbench(workbench, world(() => template({ state: "unset" })));
    await click(button("Commit", views()));
    await typeInto(message(), "Fix the parser");
    await click(button("Commit options"));
    await click(optionItem("Set author…"));
    const field = document.activeElement as HTMLInputElement;
    await typeInto(field, "Ada Example <ada@example.org>");
    await pressKey(field, "Enter");
    await historyAndBack();
    expect(text()).toContain("Author: Ada Example <ada@example.org>");
    await click(commitButton());
    await answer(double.pending("readTrust"), ok(REPORT));
    const author = { name: "Ada Example", email: "ada@example.org" };
    expect((double.pending("reviewCommit")!.args[1] as { options?: unknown }).options).toEqual({ author });
    await answer(double.pending("reviewCommit"), ok(commitReviewed(fixtureId(0x106))));
    expect((double.pending("commit")!.args[1] as { options?: unknown }).options).toEqual({ author });
  });

  test("an open author field keeps its text after History and back, and the switch moves the focus as without the field", async () => {
    await mountWorkbench(workbench, world(() => template({ state: "unset" })));
    await click(button("Commit", views()));
    await historyAndBack();
    const focused = () => `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("aria-label")}`;
    const plain = focused();
    await click(button("Commit options"));
    await click(optionItem("Set author…"));
    await typeInto(document.activeElement as HTMLInputElement, "Ada Example <ada@example.org>");
    await historyAndBack();
    expect(document.querySelector<HTMLInputElement>("input[placeholder='Name <email>']")!.value).toBe("Ada Example <ada@example.org>");
    expect(focused()).toBe(plain);
  });

  test("B: a template inserted at open still blocks Commit after History and back", async () => {
    const double = await mountWorkbench(workbench, world(() => template({ state: "loaded", path: ".gitmessage.txt", scope: "global", origin: "file:sample", text: TEXT })));
    await click(button("Commit", views()));
    expect(message().value).toBe(TEXT);
    expect(describedBy(commitButton())).toBe(UNCHANGED);
    await historyAndBack();
    expect(message().value).toBe(TEXT);
    expect(describedBy(commitButton())).toBe(UNCHANGED);
    expect(unavailable(commitButton())).toBe(true);
    // The Workbench reads trust on its own, so the test counts only the calls after the click.
    const trustReads = double.count("readTrust");
    await click(commitButton());
    expect(double.count("readTrust")).toBe(trustReads);
    expect(double.count("reviewCommit")).toBe(0);
  });
});
