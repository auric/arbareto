// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";

// Pierre 1.5.1 renders an empty file until its worker pool starts. PatchView waits for the start in the nearest Suspense boundary.

printOrigin("../../src/frontend/changes/PatchView.tsx", import.meta.dir);
let initialized = false;
let started = 0;
let finish: () => void = () => {};
const pool = {
  isInitialized: () => initialized,
  initialize: () => (started++, new Promise<void>((resolve) => (finish = () => ((initialized = true), resolve())))),
};
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("@pierre/diffs/react", () => ({
  useWorkerPool: () => pool,
  Virtualizer: ({ children }: { children: ReactNode }) => <div data-slot="virtualizer">{children}</div>,
  FileDiff: ({ metrics }: { metrics?: { lineHeight: number } }) => <pre data-slot="file-diff" data-line-height={metrics?.lineHeight} />,
}));
registerDom();
const { act, Suspense } = await import("react");
const { createRoot } = await import("react-dom/client");
const PatchView = (await import("../../src/frontend/changes/PatchView")).default;

const { applyFonts, DEFAULT_FONTS } = await import("../../src/frontend/layout/fonts");

const PATCH = ["diff --git a/a.txt b/a.txt", "index 1..2 100644", "--- a/a.txt", "+++ b/a.txt", "@@ -1 +1 @@", "-a", "+b", ""].join("\n");
let unmount: () => void = () => {};
afterEach(() => unmount());

describe("PatchView before the Pierre pool starts", () => {
  test("only the diff body waits: the header stays, the fallback shows, and the diff mounts after the start", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    unmount = () => (act(() => root.unmount()), host.remove());
    await act(async () =>
      root.render(
        <section>
          <div data-slot="diff-header">header</div>
          <Suspense fallback={<p data-slot="reading">reading</p>}>
            <PatchView patch={PATCH} selected={null} />
          </Suspense>
        </section>,
      ),
    );
    const header = host.querySelector('[data-slot="diff-header"]');
    expect(header).not.toBeNull();
    expect(host.querySelector('[data-slot="reading"]')).not.toBeNull();
    expect(host.querySelector('[data-slot="virtualizer"]')).toBeNull();
    await act(async () => {
      finish();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(host.querySelector('[data-slot="diff-header"]')).toBe(header);
    expect(host.querySelector('[data-slot="reading"]')).toBeNull();
    expect(host.querySelector('[data-slot="virtualizer"] [data-slot="file-diff"]')).not.toBeNull();
    expect(started).toBe(1);
  });

  // Feature 018 FR-017: Pierre places its rows by `metrics`, so a chosen code size must reach it.
  test("the virtual line height follows the chosen code size", async () => {
    initialized = true;
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    unmount = () => (act(() => (applyFonts(DEFAULT_FONTS), root.unmount())), host.remove());
    await act(async () => root.render(<PatchView patch={PATCH} selected={null} />));
    const lineHeight = () => host.querySelector('[data-slot="file-diff"]')!.getAttribute("data-line-height");
    expect(lineHeight()).toBeNull();
    await act(async () => applyFonts({ ...DEFAULT_FONTS, codeSize: 20 }));
    expect(lineHeight()).toBe("25");
  });
});
