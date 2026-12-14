// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import { ServiceEvent } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { fixtureId } from "./bridge-contract";
import { createWorld, mountWorkbench, REGISTRATION, settle, succeeded, text, unmountAll } from "./sync-fake";

// Feature 027 tasks.md T058 (Workbench part). Spec FR-004, FR-024, FR-026. Contract Δ1 `setBackgroundTarget` and the `backgroundFetch` event.

printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/status/BackgroundFetchStatus.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");
const { BACKGROUND_TIME } = await import("../../src/frontend/status/BackgroundFetchStatus");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(unmountAll);

const AT = "2026-12-11T14:32:05Z";
const event = (repositoryId: string, fields: Record<string, unknown>) => ServiceEvent.parse({ type: "backgroundFetch", repositoryId, at: AT, ...fields });
const backgroundLine = () => text(document.querySelector('footer [data-slot="background-line"] [role="status"]')!);

describe("renderer wiring (T058)", () => {
  test("the Workbench sends one setBackgroundTarget for each change of the active repository", async () => {
    const world = createWorld();
    const second = { ...REGISTRATION, repositoryId: fixtureId(2), worktreeKey: "b".repeat(64) };
    const double = await mountWorkbench(workbench, world);
    const targets = () => double.calls.filter((c) => c.operation === "setBackgroundTarget").map((c) => c.args[0]);
    expect(targets()).toEqual([{ repositoryId: REGISTRATION.repositoryId }]);
    // A render without a repository change sends nothing.
    await double.rerender({ textScale: 1 });
    expect(targets()).toEqual([{ repositoryId: REGISTRATION.repositoryId }]);
    // Contract §8 "Service restart": the repository clears, then `restoreWorkspace` opens the next one.
    world.answers.restoreWorkspace = () => succeeded(second);
    await double.rerender({ session: 1 });
    await settle();
    expect(targets()).toEqual([{ repositoryId: REGISTRATION.repositoryId }, { repositoryId: null }, { repositoryId: second.repositoryId }]);
  });

  test("a background-fetch event of the open repository reaches the status line; an event of another repository does not", async () => {
    const double = await mountWorkbench(workbench, createWorld());
    expect(backgroundLine()).toBe("");
    await double.rerender({ backgroundFetch: event(REGISTRATION.repositoryId, { outcome: "running", remote: "origin" }) });
    expect(backgroundLine()).toBe("Fetching origin in the background…");
    await double.rerender({ backgroundFetch: event(REGISTRATION.repositoryId, { outcome: "fetched", changed: 0 }) });
    expect(backgroundLine()).toBe(`Background fetch at ${BACKGROUND_TIME.format(new Date(AT))}: no change.`);
    await double.rerender({ backgroundFetch: event(fixtureId(9), { outcome: "paused", reason: "metered" }) });
    expect(backgroundLine()).toBe("");
  });

  test("a background fetch that changed references runs the reads of a user Fetch end (FR-026)", async () => {
    const double = await mountWorkbench(workbench, createWorld());
    const count = (operation: string) => double.calls.filter((c) => c.operation === operation).length;
    const counts = () => [count("openHistory"), count("readWorkspace"), count("readTracking")];
    const before = counts();
    await double.rerender({ backgroundFetch: event(REGISTRATION.repositoryId, { outcome: "fetched", changed: 0 }) });
    expect(counts()).toEqual(before);
    await double.rerender({ backgroundFetch: event(REGISTRATION.repositoryId, { outcome: "fetched", changed: 2 }) });
    const after = counts();
    expect(after.every((n, i) => n > before[i]!)).toBe(true);
    expect(double.calls.findLast((c) => c.operation === "readWorkspace")!.args[1]).toEqual({ refresh: false, check: "full" });
  });

  // Orchestrator default 2026-12-14: a failed attempt can still have updated the references of another remote.
  test("a failed background fetch end runs the reads of a user Fetch end too", async () => {
    const double = await mountWorkbench(workbench, createWorld());
    const count = (operation: string) => double.calls.filter((c) => c.operation === operation).length;
    const counts = () => [count("openHistory"), count("readWorkspace"), count("readTracking")];
    const before = counts();
    await double.rerender({ backgroundFetch: event(REGISTRATION.repositoryId, { outcome: "failed", remote: "origin", output: "", failures: [{ remote: "origin", output: "" }] }) });
    expect(counts().every((n, i) => n > before[i]!)).toBe(true);
  });

  test("a return to a repository does not repeat the reads of its old background event", async () => {
    const second = { ...REGISTRATION, repositoryId: fixtureId(2), worktreeKey: "b".repeat(64) };
    // Runs A, B, A and gives the reads of that path. A mount without the event gives the reads of the switches alone.
    const reads = async (backgroundFetch: unknown) => {
      const world = createWorld();
      const double = await mountWorkbench(workbench, world, undefined, { backgroundFetch });
      const count = (operation: string) => double.calls.filter((c) => c.operation === operation).length;
      const counts = () => [count("openHistory"), count("readWorkspace"), count("readTracking")];
      const before = counts();
      world.answers.restoreWorkspace = () => succeeded(second);
      await double.rerender({ session: 1 });
      await settle();
      world.answers.restoreWorkspace = () => succeeded(REGISTRATION);
      await double.rerender({ session: 2 });
      await settle();
      return counts().map((n, i) => n - before[i]!);
    };
    const old = event(REGISTRATION.repositoryId, { outcome: "fetched", changed: 2 });
    const plain = await reads(null);
    expect(plain.every((n) => n > 0)).toBe(true);
    expect(await reads(old)).toEqual(plain);
  });
});
