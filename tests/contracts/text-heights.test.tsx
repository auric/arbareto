// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { stubLayout } from "./history-fake";
import { entry } from "./commit-fake";
import { button, click, createWorld, mountWorkbench, settle, unmountAll, warmWorkbench } from "./sync-fake";
import { expectTextRows, rowsOf, TEXT_CASES } from "./text-heights";

// Feature 018 spec FR-017 and FR-020: a chosen text size or a Windows text size cuts no text. One rule in layout/fonts.ts gives each height.

printOrigin("../../src/frontend/layout/fonts.ts", import.meta.dir);
printOrigin("../../src/frontend/history/CommitChanges.tsx", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { applyFonts, DEFAULT_FONTS, labelColumns, scaleFonts, setFontDensity, textRow, textWidth } = await import("../../src/frontend/layout/fonts");
const { metrics } = await import("../../src/frontend/layout/profiles");
const { FileTree } = await import("../../src/frontend/history/CommitChanges");
const { buttonVariants } = await import("../../src/frontend/components/ui/button");
const { Lines } = await import("../../src/frontend/history/TreeFileView");
const { DEFAULT_PREFERENCES } = await import("../../src/frontend/state/preferences");
const workbench = await import("../../src/frontend/app/Workbench");
await warmWorkbench(workbench);

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
  applyFonts(DEFAULT_FONTS);
  scaleFonts(1);
  setFontDensity("compact");
});
async function show(node: ReactNode) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(node));
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  return host;
}

describe("the height rule", () => {
  test("the density table keeps its values at the default fonts, and grows by the same rule for a chosen size", () => {
    for (const density of ["compact", "comfortable"] as const) {
      const line = density === "compact" ? 18 : 20;
      const base = metrics(density, 1);
      for (const [factor, uiSize, codeSize] of TEXT_CASES) {
        applyFonts({ ...DEFAULT_FONTS, uiSize, codeSize });
        const g = Math.max(line, 1.25 * (uiSize ?? 0), 1.25 * (codeSize ?? 0)) * factor - line;
        const m = metrics(density, factor);
        for (const key of ["row", "statusBar", "header", "button", "helpLine", "subgroupHeading"] as const) expect(m[key]).toBeCloseTo(base[key] + g, 6);
        applyFonts(DEFAULT_FONTS);
      }
    }
  });

  test("a list row is never lower than its text line, in both densities", () => {
    for (const density of ["compact", "comfortable"] as const) {
      setFontDensity(density);
      expect([18, 20, 22, 26, 28].map(textRow)).toEqual([18, 20, 22, 26, 28]);
      for (const factor of [1, 1.25, 1.5, 2.25])
        for (const size of [10, 14, 15, 16, 18, 20]) {
          scaleFonts(factor);
          applyFonts({ ...DEFAULT_FONTS, codeSize: size });
          expect(textRow(18)).toBeGreaterThanOrEqual(1.25 * size * factor);
        }
      applyFonts(DEFAULT_FONTS);
      scaleFonts(1);
    }
  });

  test("the tray minimum always holds the heading line and two message lines", () => {
    for (const density of ["compact", "comfortable"] as const)
      for (const factor of [1, 1.5, 2.25])
        for (const codeSize of [null, 20]) {
          applyFonts({ ...DEFAULT_FONTS, codeSize });
          const m = metrics(density, factor);
          expect(m.trayFieldMin).toBeCloseTo(31 + 3 * m.helpLine, 6);
          expect(m.trayMin).toBeGreaterThanOrEqual(m.trayFieldMin);
        }
  });

  test("the header row and the tab row of the height budget hold the menu bar and the tabs at each text size", () => {
    for (const [density, line, header] of [["compact", 18, 40], ["comfortable", 20, 44]] as const)
      for (const factor of [1, 1.5, 2.25])
        for (const uiSize of [12, 20]) {
          applyFonts({ ...DEFAULT_FONTS, uiSize });
          const text = Math.max(line, 1.25 * uiSize) * factor;
          const m = metrics(density, factor);
          expect({ density, factor, uiSize, header: m.header, tabs: m.dockTabRow }).toEqual({ density, factor, uiSize, header: header - line + text, tabs: 32 - line + text });
        }
    const ui = (file: string) => readFileSync(join(import.meta.dir, "../../src/frontend/components/ui", file), "utf8");
    expect(ui("tabs.tsx")).toContain("group-data-horizontal/tabs:h-[calc(32px+var(--grow))]");
    expect(ui("menubar.tsx")).toContain("flex h-[calc(36px+var(--grow))]");
    // The 1.625 line of the trigger is taller than the reserved row at 20 px and 225%.
    expect(ui("menubar.tsx")).toContain("max-h-(--h-header)");
  });

  test("the diff line of the height budget is the line that the diff draws", () => {
    expect(metrics("compact", 1).diffLine).toBe(20);
    applyFonts({ ...DEFAULT_FONTS, codeSize: 20 });
    expect(metrics("compact", 1.5).diffLine).toBe(38);
  });
});

describe("the Workbench", () => {
  test("a font change after the mount reaches the rows, in the stored density", async () => {
    localStorage.setItem("arbareto.preferences.v1", JSON.stringify({ ...DEFAULT_PREFERENCES, density: "comfortable" }));
    try {
      await mountWorkbench(workbench, createWorld({ entries: [entry("untracked", "notes.txt")] }));
      const heights = () => [...document.querySelectorAll<HTMLElement>('[data-history-list] [role="option"], [data-history-list] [role="row"]')].map((e) => e.style.height);
      const tree = () => [...document.querySelectorAll<HTMLElement>('[role="tree"] [role="treeitem"]')].map((e) => e.style.height).filter((h) => h !== "");
      expect(new Set(heights())).toEqual(new Set(["34px"]));
      expect(textRow(26)).toBe(26);
      await act(async () => applyFonts({ ...DEFAULT_FONTS, uiSize: 20 }));
      // The Comfortable line is 20 px, so a size of 20 px adds 5 px. Compact would add 7 px.
      expect(new Set(heights())).toEqual(new Set(["39px"]));
      expect(textRow(26)).toBe(31);
      await click(button("Commit", document.querySelector('header nav[aria-label="Views"]')!));
      await settle();
      expect(new Set(tree())).toEqual(new Set(["39px"]));
      await act(async () => applyFonts(DEFAULT_FONTS));
      expect(new Set(tree())).toEqual(new Set(["34px"]));
    } finally {
      await unmountAll();
      localStorage.clear();
    }
  });
});

test("no text has a fixed line height, and each button size with text grows", () => {
  const root = join(import.meta.dir, "../../src/frontend");
  const fixed = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx") && /(?<![\w-])(leading-|text-(xs|sm|base|lg|\d?xl|\[[^\]]+\])\/)(\[[\d.]+(px|rem)\]|\d)/.test(readFileSync(join(root, f), "utf8")));
  expect(fixed).toEqual([]);
  for (const size of ["default", "xs", "sm", "lg"] as const) expect(buttonVariants({ size })).toMatch(/(^| )h-\[calc\(\d+px\+var\(--grow\)\)\]( |$)/);
});

test("no column that holds text has a fixed width", () => {
  const root = join(import.meta.dir, "../../src/frontend");
  const sources = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx")).map((f) => [f, readFileSync(join(root, f), "utf8")] as const);
  // A second fixed track, or a fixed track before the field track. The 4 px age bar of the blame holds no text.
  const fixed = sources.filter(([, source]) => /gridTemplateColumns: [^\n]*["`? ](?!4px)[\d.]+(px|rem) /.test(source) || /data-slot="status-letter" className=\{`w-\d/.test(source));
  expect(fixed.map(([f]) => f)).toEqual([]);
  // The default text sizes, 12 px and 13 px, keep each width at 100%.
  for (const px of [80, 96, 110, 130, 150, 220]) {
    const em = Number(/, (\d+)em\)\)$/.exec(textWidth(px, 40))![1]);
    expect(em * 13).toBeLessThanOrEqual(px);
    expect(labelColumns(px)).toBe(`minmax(min-content, max(${px}px, min(40%, ${em}em))) minmax(0, 1fr)`);
  }
});

describe("virtual lists", () => {
  const folders = (count: number) => Array.from({ length: count }, (_, i) => ({ kind: "folder" as const, key: `k${i}`, depth: 0, name: `f${i}`, path: `f${i}`, count: 1, expanded: false, pos: i + 1, size: count, pathBytes: "" }));
  const content = (lines: number) => ({ content: Buffer.from("x\n".repeat(lines)).toString("base64"), lines });

  // Above 200 rows, TanStack Virtual keeps its sizes until `measure()`.
  test.each([3, 600])("the changed files of %d rows follow the font and the text size", async (count) => {
    const host = await show(<FileTree label="Files" rows={folders(count) as never} selectedId={null} onSelect={() => {}} onToggle={() => {}} />);
    await expectTextRows(26, count, () => ({ ...rowsOf(host, '[role="treeitem"]'), ...(count > 200 ? { rows: undefined } : {}) }));
  });

  test.each([3, 3000])("the file content of %d lines follows the font and the text size", async (count) => {
    const host = await show(<Lines result={content(count) as never} mark={null} />);
    const box = host.querySelector<HTMLElement>('[role="region"] > div')!;
    await expectTextRows(18, count, () => ({ rows: [...box.children].map((e) => (e as HTMLElement).style.height), total: box.style.height }));
  });

  test("each TanStack list measures again after a height change", () => {
    const root = join(import.meta.dir, "../../src/frontend");
    const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"));
    const missing = files.filter((f) => {
      const source = readFileSync(join(root, f), "utf8");
      // SubmodulesGroup measures each shown row (`measureElement`).
      return source.includes("useVirtualizer(") && !source.includes("useRemeasure(virtualizer, ") && !source.includes("virtualizer.measureElement");
    });
    expect(missing).toEqual([]);
  });
});
