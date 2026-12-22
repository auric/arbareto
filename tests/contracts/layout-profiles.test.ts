// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import {
  NATIVE_MINIMUM,
  chooseProfile,
  clampPanes,
  dialogSize,
  dockBounds,
  headerRows,
  historyFit,
  layoutFloor,
  metrics,
  overflowScroll,
  paneBounds,
  rememberedPanes,
  sidebarBounds,
  splitterStep,
  statusAreaHeight,
  workAreaHeight,
  type Density,
} from "../../src/frontend/layout/profiles";

printOrigin("../../src/frontend/layout/profiles.ts", import.meta.dir);

// All values are DIPs from plan.md "Chosen layout, sizes, and DPI", "Compact token system", and "Dialog sizes".
const DENSITIES: readonly Density[] = ["compact", "comfortable"];
const TEXT_100 = 1;
const TEXT_225 = 2.25;
const both = <T>(compact: T, comfortable: T) => (density: Density) => (density === "compact" ? compact : comfortable);

describe("profile choice", () => {
  test("the native minimum is 720x480", () => {
    expect(NATIVE_MINIMUM).toEqual({ width: 720, height: 480 });
  });

  test("wide needs width 1120 and the wide floor; narrow needs width 960 to 1119 and the narrow floor", () => {
    expect(chooseProfile({ width: 1120, height: 710 }, TEXT_100, "compact")).toBe("wide");
    expect(chooseProfile({ width: 1120, height: 709 }, TEXT_100, "compact")).toBe("constrained");
    expect(chooseProfile({ width: 1120, height: 778 }, TEXT_100, "comfortable")).toBe("wide");
    expect(chooseProfile({ width: 1120, height: 777 }, TEXT_100, "comfortable")).toBe("constrained");
    expect(chooseProfile({ width: 1119, height: 800 }, TEXT_100, "compact")).toBe("narrow");
    expect(chooseProfile({ width: 960, height: 800 }, TEXT_100, "compact")).toBe("narrow");
    expect(chooseProfile({ width: 960, height: 799 }, TEXT_100, "compact")).toBe("constrained");
    expect(chooseProfile({ width: 960, height: 884 }, TEXT_100, "comfortable")).toBe("narrow");
    expect(chooseProfile({ width: 960, height: 883 }, TEXT_100, "comfortable")).toBe("constrained");
    expect(chooseProfile({ width: 959, height: 2000 }, TEXT_100, "compact")).toBe("constrained");
    expect(chooseProfile({ width: 720, height: 480 }, TEXT_100, "compact")).toBe("constrained");
  });

  test("the plan.md sizes: 1280x800, 960x640, 1120x640, and 1120x700", () => {
    for (const density of DENSITIES) {
      expect(chooseProfile({ width: 1280, height: 800 }, TEXT_100, density)).toBe("wide");
      expect(chooseProfile({ width: 1280, height: 800 }, TEXT_225, density)).toBe("constrained");
      expect(chooseProfile({ width: 960, height: 640 }, TEXT_100, density)).toBe("constrained");
      expect(chooseProfile({ width: 1120, height: 640 }, TEXT_100, density)).toBe("constrained");
      expect(chooseProfile({ width: 1120, height: 700 }, TEXT_100, density)).toBe("constrained");
    }
  });

  test("band rows, the status area, and the repository path never change the result", () => {
    const content = { bandRows: 2, statusArea: 400, path: `C:\\${"long folder name\\".repeat(20)}repo`, distro: "x".repeat(30) };
    for (const client of [
      { width: 1280, height: 800 },
      { width: 1280, height: 876 },
      { width: 960, height: 800 },
      { width: 1120, height: 710 },
      { width: 720, height: 480 },
    ]) {
      for (const density of DENSITIES) {
        for (const scale of [TEXT_100, 1.5, TEXT_225]) {
          expect(chooseProfile({ ...client, ...content } as never, scale, density)).toBe(chooseProfile(client, scale, density));
        }
      }
    }
  });
});

describe("height budget", () => {
  test("the header row reserve: one row at 100% text from 960 DIPs, and two at every other width and text size", () => {
    for (const width of [960, 1120, 1280, 1920]) expect(headerRows(width, TEXT_100)).toBe(1);
    for (const width of [720, 800, 959]) expect(headerRows(width, TEXT_100)).toBe(2);
    for (const scale of [1.01, 1.25, 1.5, 1.75, 2, TEXT_225]) for (const width of [720, 959, 960, 1120, 1280, 1920]) expect(headerRows(width, scale)).toBe(2);
  });

  test("the header row reserve is two rows below 720 DIPs, and the work area height subtracts both", () => {
    for (const width of [320, 719]) for (const scale of [TEXT_100, 1.5, TEXT_225]) expect(headerRows(width, scale)).toBe(2);
    expect(workAreaHeight({ width: 719, height: 480 }, TEXT_100, "compact")).toBe(368);
  });

  test("the floors at 150% text with two header rows, and the profile at the floor", () => {
    for (const [profile, width, density, floor] of [
      ["wide", 1280, "compact", 876],
      ["wide", 1280, "comfortable", 996],
      ["narrow", 960, "compact", 1002],
      ["narrow", 960, "comfortable", 1108],
    ] as const) {
      expect(layoutFloor(profile, 1.5, density, 2)).toBe(floor);
      expect(chooseProfile({ width, height: floor }, 1.5, density)).toBe(profile);
      expect(chooseProfile({ width, height: floor - 1 }, 1.5, density)).toBe("constrained");
    }
  });

  test("the floors at 100% text with one header row", () => {
    expect(layoutFloor("wide", TEXT_100, "compact", 1)).toBe(710);
    expect(layoutFloor("wide", TEXT_100, "comfortable", 1)).toBe(778);
    expect(layoutFloor("narrow", TEXT_100, "compact", 1)).toBe(800);
    expect(layoutFloor("narrow", TEXT_100, "comfortable", 1)).toBe(884);
  });

  test("the floors at 225% text with two header rows", () => {
    expect(layoutFloor("wide", TEXT_225, "compact", 2)).toBeCloseTo(1129.5, 6);
    expect(layoutFloor("wide", TEXT_225, "comfortable", 2)).toBeCloseTo(1281, 6);
    expect(layoutFloor("narrow", TEXT_225, "compact", 2)).toBeCloseTo(1245, 6);
    expect(layoutFloor("narrow", TEXT_225, "comfortable", 2)).toBeCloseTo(1378, 6);
  });

  test("each extra header row adds one grown header row to a floor", () => {
    expect(layoutFloor("wide", TEXT_225, "compact", 1)).toBeCloseTo(1067, 6);
    expect(layoutFloor("wide", TEXT_225, "comfortable", 1)).toBeCloseTo(1212, 6);
    for (const profile of ["wide", "narrow"] as const) {
      for (const density of DENSITIES) {
        for (const scale of [TEXT_100, 1.5, TEXT_225]) {
          const header = metrics(density, scale).header;
          expect(layoutFloor(profile, scale, density, 2) - layoutFloor(profile, scale, density, 1)).toBeCloseTo(header, 6);
          expect(layoutFloor(profile, scale, density, 3) - layoutFloor(profile, scale, density, 2)).toBeCloseTo(header, 6);
        }
      }
    }
  });

  test("every row of the plan.md client size table gives its profile and viewport", () => {
    const rows: [number, number, number, Density, string, number][] = [
      [1280, 800, TEXT_100, "compact", "wide", 728],
      [1280, 800, TEXT_100, "comfortable", "wide", 720],
      [1280, 800, TEXT_225, "compact", "constrained", 620.5],
      [1280, 800, TEXT_225, "comfortable", "constrained", 601],
      [1120, 700, TEXT_100, "compact", "constrained", 628],
      [1120, 700, TEXT_100, "comfortable", "constrained", 620],
      [960, 640, TEXT_100, "compact", "constrained", 568],
      [960, 640, TEXT_100, "comfortable", "constrained", 560],
      [960, 640, TEXT_225, "compact", "constrained", 460.5],
      [960, 640, TEXT_225, "comfortable", "constrained", 441],
      [720, 480, TEXT_100, "compact", "constrained", 368],
      [720, 480, TEXT_100, "comfortable", "constrained", 356],
      [720, 480, TEXT_225, "compact", "constrained", 300.5],
      [720, 480, TEXT_225, "comfortable", "constrained", 281],
    ];
    for (const [width, height, scale, density, profile, viewport] of rows) {
      expect(chooseProfile({ width, height }, scale, density)).toBe(profile as never);
      expect(workAreaHeight({ width, height }, scale, density)).toBeCloseTo(viewport, 6);
    }
  });
});

describe("density metrics and section minima", () => {
  test("fixed rows: header 40/44; stage bar, hunk toolbar, status bar, and pane headings 32/36; no mode bar", () => {
    for (const density of DENSITIES) {
      const m = metrics(density, TEXT_100);
      expect("modeBar" in m).toBe(false);
      expect(m.header).toBe(both(40, 44)(density));
      for (const height of [m.stageBar, m.hunkToolbar, m.statusBar, m.paneHeading, m.bandRow, m.areaHeading]) expect(height).toBe(both(32, 36)(density));
      expect(m.row).toBe(both(26, 34)(density));
      expect(m.button).toBe(both(28, 36)(density));
      expect(m.rowButton).toBe(both(24, 28)(density));
    }
  });

  test("each row that holds a control is at least 8 DIPs taller than its control", () => {
    for (const density of DENSITIES) {
      for (const scale of [TEXT_100, TEXT_225]) {
        const m = metrics(density, scale);
        expect(m.header - m.button).toBeGreaterThanOrEqual(8);
        for (const height of [m.stageBar, m.hunkToolbar, m.statusBar, m.paneHeading, m.bandRow, m.areaHeading]) expect(height - m.rowButton).toBeGreaterThanOrEqual(8);
      }
    }
  });

  test("section minima at 100% text", () => {
    for (const density of DENSITIES) {
      const m = metrics(density, TEXT_100);
      expect(m.subgroupHeading).toBe(both(26, 28)(density));
      expect(m.helpLine).toBe(both(18, 20)(density));
      expect(m.workingChangesMin).toBe(both(102, 118)(density));
      expect(m.stagedMin).toBe(both(58, 70)(density));
      expect(m.wideLaneMin).toBe(both(192, 224)(density));
      expect(m.statusAreaMin).toBe(both(84, 104)(density));
      expect(m.trayMin).toBe(both(144, 160)(density));
      expect(m.trayDefault).toBe(both(168, 192)(density));
      expect(m.wideComparisonMin).toBe(240);
      expect(m.narrowComparisonMin).toBe(220);
      expect(m.constrainedRegionMin).toBe(220);
      expect(m.historyListMin).toBe(both(58, 70)(density));
      expect(m.commitDetailsMin).toBe(both(58, 70)(density));
      expect(m.constrainedListMin).toBe(220);
      expect(m.reducedPaneMin).toBe(both(58, 70)(density));
      // 012 T097: the details heading and the 32 px tab row, or the reduced pane when it is larger.
      expect(m.constrainedDockMin).toBe(both(64, 70)(density));
      expect(m.splitter).toBe(8);
    }
  });

  // T439: plan.md "Section minima", the constrained tray.
  test("the constrained tray minimum holds the heading line and two message lines, and the tray minimum is never below it", () => {
    for (const [scale, compact, comfortable] of [
      [TEXT_100, 85, 91],
      [1.5, 112, 121],
      [TEXT_225, 152.5, 166],
    ] as const) {
      expect(metrics("compact", scale).trayFieldMin).toBeCloseTo(compact, 6);
      expect(metrics("comfortable", scale).trayFieldMin).toBeCloseTo(comfortable, 6);
    }
    for (const density of DENSITIES) {
      for (let percent = 100; percent <= 225; percent++) {
        const m = metrics(density, percent / 100);
        expect(m.trayMin).toBeGreaterThanOrEqual(m.trayFieldMin);
      }
    }
  });

  test("the icon keeps 16 DIPs at every text size and density", () => {
    for (const density of DENSITIES) for (const scale of [TEXT_100, 1.5, TEXT_225]) expect(metrics(density, scale).icon).toBe(16);
  });

  test("text size grows each text-holding height by (factor - 1) x its 18/20 DIP line height", () => {
    const compact = metrics("compact", TEXT_225);
    expect(compact.header).toBeCloseTo(62.5, 6);
    expect(compact.stageBar).toBeCloseTo(54.5, 6);
    expect(compact.historyListMin).toBeCloseTo(103, 6);
    expect(compact.workingChangesMin).toBeCloseTo(192, 6);
    expect(compact.stagedMin).toBeCloseTo(103, 6);
    expect(compact.wideLaneMin).toBeCloseTo(349.5, 6);
    expect(compact.statusAreaMin).toBeCloseTo(151.5, 6);
    expect(compact.trayMin).toBeCloseTo(166.5, 6);
    expect(compact.wideComparisonMin).toBeCloseTo(285, 6);
    expect(compact.narrowComparisonMin).toBeCloseTo(265, 6);
    const comfortable = metrics("comfortable", TEXT_225);
    expect(comfortable.header).toBeCloseTo(69, 6);
    expect(comfortable.stageBar).toBeCloseTo(61, 6);
    expect(comfortable.historyListMin).toBeCloseTo(120, 6);
    expect(comfortable.workingChangesMin).toBeCloseTo(218, 6);
    expect(comfortable.stagedMin).toBeCloseTo(120, 6);
    expect(comfortable.wideLaneMin).toBeCloseTo(399, 6);
    expect(comfortable.statusAreaMin).toBeCloseTo(179, 6);
    expect(comfortable.trayMin).toBeCloseTo(185, 6);
    expect(comfortable.narrowComparisonMin).toBeCloseTo(270, 6);
  });
});

describe("pane bounds", () => {
  // `width` is the commit panel width: the window less the references sidebar and its splitter.
  test("the wide file lane is 240 DIPs up to the smaller of 400 and the panel width less the 520 DIP diff minimum and the lane splitter", () => {
    for (const width of [928, 1280, 1920]) {
      const lane = paneBounds("fileLane", { width, available: 696, density: "compact", textScale: TEXT_100 });
      expect(lane).toEqual({ min: 240, max: 400, default: 280 });
    }
    // At 1120 DIPs with the 240 DIP sidebar, the panel is 872 DIPs wide.
    expect(paneBounds("fileLane", { width: 872, available: 696, density: "compact", textScale: TEXT_100 })).toEqual({ min: 240, max: 344, default: 280 });
    expect(paneBounds("fileLane", { width: 768, available: 696, density: "compact", textScale: TEXT_100 })).toEqual({ min: 240, max: 240, default: 240 });
    for (const width of [768, 872, 1000]) expect(width - paneBounds("fileLane", { width, available: 696, density: "compact", textScale: TEXT_100 }).max - 8).toBeGreaterThanOrEqual(520);
  });

  test("the tray: default 168/192, minimum 144/160, maximum 35% of the available height with 240 DIPs for the comparison", () => {
    for (const density of DENSITIES) {
      const tray = paneBounds("tray", { width: 1280, available: 696, density, textScale: TEXT_100 });
      expect(tray.default).toBe(both(168, 192)(density));
      expect(tray.min).toBe(both(144, 160)(density));
      expect(tray.max).toBeCloseTo(0.35 * 696, 6);
      expect(696 - tray.max).toBeGreaterThanOrEqual(240);
    }
  });

  // T442: the constrained profile uses the same minimum (`commitBandMin`).
  test("the narrow file band: minimum the filter row, one heading, and three file rows, and maximum the larger of 160 and that minimum", () => {
    for (const [scale, compact, comfortable] of [
      [TEXT_100, 146, 182],
      [1.5, 191, 232],
      [TEXT_225, 258.5, 307],
    ] as const) {
      for (const density of DENSITIES) {
        const band = paneBounds("fileBand", { width: 960, available: 1000, density, textScale: scale });
        const min = both(compact, comfortable)(density);
        expect(band.min).toBeCloseTo(min, 6);
        expect(band.max).toBeCloseTo(Math.max(160, min), 6);
        expect(band.default).toBeCloseTo(min, 6);
      }
    }
  });
});

describe("references sidebar width", () => {
  test("the width is 180 to 420 DIPs and 240 by default", () => {
    expect(sidebarBounds("wide", 1280)).toEqual({ min: 180, max: 420, default: 240 });
    expect(sidebarBounds("narrow", 960)).toEqual({ min: 180, max: 420, default: 240 });
  });

  test("the wide rest keeps 768 DIPs beside the sidebar splitter, so at 1120 DIPs the sidebar stops at 344", () => {
    expect(sidebarBounds("wide", 1120).max).toBe(344);
    expect(sidebarBounds("wide", 1150).max).toBe(374);
    for (const width of [1120, 1150, 1280, 1920]) expect(width - sidebarBounds("wide", width).max - 8).toBeGreaterThanOrEqual(768);
  });

  test("the narrow rest keeps the 520 DIP diff minimum", () => {
    for (const width of [960, 1000, 1119]) expect(width - sidebarBounds("narrow", width).max - 8).toBeGreaterThanOrEqual(520);
  });
});

describe("dock region", () => {
  const input = (density: Density, available: number, width = 1280) => ({ width, available, density, textScale: TEXT_100 });

  test("the commit panel defaults to the area minus the history heading, three history rows, and the splitter", () => {
    expect(dockBounds("commit", input("compact", 728)).default).toBe(728 - 32 - 3 * 26 - 8);
    expect(dockBounds("commit", input("comfortable", 720)).default).toBe(720 - 36 - 3 * 34 - 8);
  });

  test("the commit details default to 40% of the area", () => {
    expect(dockBounds("details", input("compact", 728)).default).toBeCloseTo(0.4 * 728, 6);
    expect(dockBounds("details", input("comfortable", 720)).default).toBeCloseTo(0.4 * 720, 6);
  });

  test("each panel keeps its minimum, and the history list keeps its minimum above the splitter", () => {
    for (const density of DENSITIES) {
      const m = metrics(density, TEXT_100);
      const available = both(728, 720)(density);
      const commit = dockBounds("commit", input(density, available));
      expect(commit.min).toBe(m.paneHeading + Math.max(m.wideComparisonMin, m.wideLaneMin) + m.splitter + m.trayMin);
      expect(commit.max).toBe(available - m.splitter - m.historyListMin);
      const narrow = dockBounds("commit", input(density, available, 960));
      expect(narrow.min).toBe(m.paneHeading + m.workingChangesMin + m.splitter + m.narrowComparisonMin + m.splitter + m.trayMin);
      const details = dockBounds("details", input(density, available));
      expect(details.min).toBe(m.commitDetailsMin);
      expect(details.max).toBe(available - m.splitter - m.historyListMin);
    }
  });
});

describe("clamping", () => {
  // T442: the Commit view shows no history list, no dock splitter, and no commit panel heading. They take no height in any profile.
  test("at 960x884 comfortable with both reserves in use, the default tray and three file rows fit", () => {
    const result = clampPanes({ client: { width: 960, height: 884 }, textScale: TEXT_100, density: "comfortable", bandRows: 2, statusArea: 104, fileBand: 128, tray: 192 });
    expect(result).toEqual({ fileBand: 182, tray: 192, comparison: 238 });
  });

  test("at the wide floor with both reserves in use, the tray keeps its default", () => {
    const result = clampPanes({ client: { width: 1120, height: 710 }, textScale: TEXT_100, density: "compact", bandRows: 2, statusArea: 84, fileBand: 128, tray: 168 });
    expect(result).toEqual({ tray: 168, comparison: 314 });
  });

  test("a remembered tray shrinks only when the comparison reaches its minimum", () => {
    const at = { client: { width: 1120, height: 710 }, textScale: TEXT_100, density: "compact", bandRows: 2, statusArea: 84, fileBand: 128 } as const;
    expect(clampPanes({ ...at, tray: 200 })).toEqual({ tray: 200, comparison: 282 });
    // The tray maximum is 35% of the 638 DIP work area.
    expect(clampPanes({ ...at, tray: 400 }).tray).toBeCloseTo(223.3, 6);
    expect(clampPanes({ ...at, bandRows: 3, statusArea: 120, tray: 400 })).toEqual({ tray: 174, comparison: 240 });
  });

  test("in the narrow profile, the file band shrinks to three file rows first, then the tray", () => {
    const at = { client: { width: 960, height: 800 }, textScale: TEXT_100, density: "compact", bandRows: 2, statusArea: 84 } as const;
    expect(clampPanes({ ...at, fileBand: 160, tray: 184 })).toEqual({ fileBand: 160, tray: 184, comparison: 220 });
    expect(clampPanes({ ...at, fileBand: 160, tray: 190 })).toEqual({ fileBand: 154, tray: 190, comparison: 220 });
    expect(clampPanes({ ...at, fileBand: 160, tray: 400 })).toEqual({ fileBand: 146, tray: 198, comparison: 220 });
  });

  test("at each wide and narrow floor at 100 to 225% text, three file rows, all minima, and both reserves fit without a gap", () => {
    for (const [profile, width] of [
      ["wide", 1120],
      ["narrow", 960],
    ] as const) {
      for (const density of DENSITIES) {
        for (let percent = 100; percent <= 225; percent++) {
          const scale = percent / 100;
          const m = metrics(density, scale);
          const height = layoutFloor(profile, scale, density, headerRows(width, scale));
          if (chooseProfile({ width, height }, scale, density) !== profile) throw new Error(`${profile} ${density} ${percent}`);
          for (const remembered of [{ fileBand: 102, tray: 144 }, { fileBand: 160, tray: 1000 }]) {
            const result = clampPanes({ client: { width, height }, textScale: scale, density, bandRows: 2, statusArea: m.statusAreaMin, ...remembered });
            const content = workAreaHeight({ width, height }, scale, density) - 2 * m.bandRow - m.statusAreaMin;
            expect(result.tray).toBeGreaterThanOrEqual(m.trayMin - 1e-6);
            expect(result.comparison).toBeGreaterThanOrEqual((profile === "wide" ? Math.max(m.wideComparisonMin, m.wideLaneMin) : m.narrowComparisonMin) - 1e-6);
            if (profile === "narrow") expect((result.fileBand! - 8 - m.button - m.paneHeading) / m.row).toBeGreaterThanOrEqual(3 - 1e-6);
            expect((profile === "narrow" ? result.fileBand! + m.splitter : 0) + result.comparison + m.splitter + result.tray).toBeCloseTo(content, 6);
          }
        }
      }
    }
  });
});

// The Commit view shows only the file band, the comparison, and the tray. The history rows take no height there (UX1).
// The tray shrinks first to `trayFieldMin`, then the comparison to the reduced pane minimum, then the Conflicted group and the file rows to one row each. The work area scrolls only when these minima do not fit.
describe("constrained sizes", () => {
  const input = (width: number, height: number, textScale: number, density: Density, bandRows = 0) => ({ client: { width, height }, textScale, density, bandRows, statusArea: 0 });

  test("the collapsed references section is one heading row of 32/36 DIPs, grown by the text-size rule", () => {
    expect(metrics("compact", TEXT_100).referencesCollapsed).toBe(32);
    expect(metrics("comfortable", TEXT_100).referencesCollapsed).toBe(36);
    expect(metrics("compact", TEXT_225).referencesCollapsed).toBeCloseTo(54.5, 6);
  });

  test("commit panel: the file band keeps three rows, the tray and then the comparison shrink, and the comparison takes the rest; remembered sizes do not apply", () => {
    for (const [width, height, scale, density, bandRows, expected] of [
      // 568 DIPs hold 146 + 278 + 144.
      [960, 640, TEXT_100, "compact", 0, { fileBand: 146, tray: 144, comparison: 278, scrolls: false }],
      [1280, 640, TEXT_100, "compact", 1, { fileBand: 146, tray: 144, comparison: 246, scrolls: false }],
      // The tray shrinks first.
      [960, 640, TEXT_100, "comfortable", 0, { fileBand: 182, tray: 158, comparison: 220, scrolls: false }],
      [960, 640, TEXT_100, "compact", 2, { fileBand: 146, tray: 138, comparison: 220, scrolls: false }],
      [900, 600, TEXT_100, "compact", 1, { fileBand: 146, tray: 90, comparison: 220, scrolls: false }],
      [1280, 800, 1.5, "compact", 0, { fileBand: 191, tray: 153, comparison: 317, scrolls: false }],
      [1280, 800, 1.5, "comfortable", 0, { fileBand: 232, tray: 170, comparison: 244, scrolls: false }],
      // Then the comparison shrinks.
      [1280, 800, TEXT_225, "compact", 0, { fileBand: 258.5, tray: 152.5, comparison: 209.5, scrolls: false }],
      [720, 480, TEXT_100, "compact", 0, { fileBand: 146, tray: 85, comparison: 137, scrolls: false }],
      [720, 480, TEXT_100, "comfortable", 0, { fileBand: 182, tray: 91, comparison: 83, scrolls: false }],
      [720, 480, TEXT_100, "compact", 2, { fileBand: 146, tray: 85, comparison: 73, scrolls: false }],
      // Then the file band shrinks toward one row.
      [720, 480, TEXT_100, "compact", 3, { fileBand: 129, tray: 85, comparison: 58, scrolls: false }],
      [720, 480, TEXT_225, "compact", 3, { fileBand: 161.5, tray: 152.5, comparison: 103, scrolls: true }],
      [900, 600, TEXT_225, "compact", 0, { fileBand: 165, tray: 152.5, comparison: 103, scrolls: false }],
      // One file row, the constrained tray, and the reduced comparison need 417 and 475 DIPs, more than the 300.5 and 281 DIP work areas.
      [720, 480, TEXT_225, "compact", 0, { fileBand: 161.5, tray: 152.5, comparison: 103, scrolls: true }],
      [720, 480, TEXT_225, "comfortable", 0, { fileBand: 189, tray: 166, comparison: 120, scrolls: true }],
    ] as const) {
      expect(chooseProfile({ width, height }, scale, density)).toBe("constrained");
      for (const remembered of [{ fileBand: 128, tray: 192 }, { fileBand: 160, tray: 400 }]) {
        const result = clampPanes({ ...input(width, height, scale, density, bandRows), ...remembered });
        expect(result.fileBand).toBeCloseTo(expected.fileBand, 6);
        expect(result.tray).toBeCloseTo(expected.tray, 6);
        expect(result.comparison).toBeCloseTo(expected.comparison, 6);
        expect(result.scrolls).toBe(expected.scrolls);
        expect(result.tray).toBeGreaterThanOrEqual(metrics(density, scale).trayFieldMin);
      }
    }
  });

  test("the file band minimum is the filter row, one heading, and three rows, and it never shrinks below one row", () => {
    for (const density of DENSITIES) {
      expect(metrics(density, TEXT_100).commitBandMin).toBe(both(146, 182)(density));
      for (const scale of [TEXT_100, 1.5, TEXT_225]) {
        const m = metrics(density, scale);
        for (let height = 480; height <= 1100; height++) {
          const area = workAreaHeight({ width: 900, height }, scale, density);
          const result = clampPanes({ ...input(900, height, scale, density), fileBand: 128, tray: 192 });
          const rows = (result.fileBand! - 8 - m.button - m.paneHeading) / m.row;
          expect(rows).toBeGreaterThanOrEqual(1 - 1e-6);
          if (rows < 3 - 1e-6) expect(result.comparison).toBeCloseTo(m.reducedPaneMin, 6);
          if (result.comparison < m.constrainedRegionMin - 1e-6) expect(result.tray).toBeCloseTo(m.trayFieldMin, 6);
          if (!result.scrolls) expect(result.fileBand! + result.tray + result.comparison).toBeCloseTo(area, 6);
        }
      }
    }
  });

  test("the Conflicted group adds its heading, three rows, and its border: the tray gives way first, then the comparison, then the group", () => {
    for (const [width, height, bandRows, fileBand, tray, comparison] of [
      [1024, 768, 1, 257, 144, 263],
      [1280, 640, 1, 257, 85, 194],
      [900, 600, 1, 257, 85, 114],
      [720, 480, 1, 193, 85, 58],
      [720, 480, 2, 161, 85, 58],
    ] as const) {
      const result = clampPanes({ ...input(width, height, TEXT_100, "compact", bandRows), fileBand: 128, tray: 168, conflicts: true });
      expect(result).toEqual({ fileBand, tray, comparison, scrolls: false });
    }
  });

  test("with conflicts, the band keeps one row in each group until the work area scrolls, and three Changes rows while the group can still shrink", () => {
    for (const density of DENSITIES) {
      for (const scale of [TEXT_100, 1.5, TEXT_225]) {
        const m = metrics(density, scale);
        for (let height = 480; height <= 1100; height++) {
          const result = clampPanes({ ...input(900, height, scale, density, 1), fileBand: 128, tray: 192, conflicts: true });
          expect(result.fileBand!).toBeGreaterThanOrEqual(m.commitBandFloor + m.conflictedFloor - 1e-6);
          if (result.fileBand! < m.commitBandMin + m.conflictedGroup - 1e-6) expect(result.comparison).toBeCloseTo(m.reducedPaneMin, 6);
          if (result.comparison < m.constrainedRegionMin - 1e-6) expect(result.tray).toBeCloseTo(m.trayFieldMin, 6);
        }
      }
    }
  });

  test("a wrapped list heading adds its extra height and one pixel to the file band", () => {
    const base = { ...input(1280, 800, TEXT_225, "compact"), fileBand: 128, tray: 168 };
    expect(clampPanes({ ...base, listHeading: 54.5 })).toEqual(clampPanes(base));
    expect(clampPanes({ ...base, listHeading: 104.5 }).fileBand).toBeCloseTo(clampPanes(base).fileBand! + 51, 6);
  });

  test("a floating-point error in the sum does not scroll the work area", () => {
    const pinned = input(1000, 775, 1.03, "compact");
    expect(chooseProfile(pinned.client, 1.03, "compact")).toBe("constrained");
    expect(clampPanes({ ...pinned, fileBand: 128, tray: 192 }).scrolls).toBe(false);
    for (let percent = 100; percent <= 225; percent++) {
      for (let height = 480; height <= 1100; height += 5) {
        const at = input(1000, height, percent / 100, "compact");
        if (chooseProfile(at.client, at.textScale, "compact") !== "constrained") continue;
        const m = metrics("compact", percent / 100);
        const fits = workAreaHeight(at.client, at.textScale, "compact") > m.commitBandFloor + m.trayFieldMin + m.reducedPaneMin + 0.001;
        if (fits) expect({ percent, height, scrolls: clampPanes({ ...at, fileBand: 128, tray: 192 }).scrolls }).toEqual({ percent, height, scrolls: false });
      }
    }
  });

  test("commit details: the details keep the reduced pane minimum, and the list keeps 220 DIPs, then shrinks to one row", () => {
    for (const [width, height, scale, density, bandRows, expected] of [
      [720, 480, TEXT_100, "compact", 0, { listMin: 220, scrolls: false }],
      [720, 480, TEXT_100, "compact", 2, { listMin: 174, scrolls: false }],
      // The third band row of a rebase stop with a message that may be missing.
      [720, 480, TEXT_100, "compact", 3, { listMin: 142, scrolls: false }],
      [720, 480, TEXT_225, "compact", 0, { listMin: 80.5, scrolls: false }],
      [720, 480, TEXT_225, "comfortable", 0, { listMin: 59, scrolls: true }],
    ] as const) {
      const result = historyFit(input(width, height, scale, density, bandRows));
      expect(result.listMin).toBeCloseTo(expected.listMin, 6);
      expect(result.scrolls).toBe(expected.scrolls);
    }
    // 012 T091: the expanded references section takes the reduced pane minimum, so the list minimum gives up the rest of it.
    expect(historyFit({ ...input(720, 480, TEXT_100, "compact"), referencesShown: true })).toEqual({ listMin: 213, scrolls: false });
    // 012 T093: one notice row takes the band cap of two band rows, and the collapsed references section adds its 1 px border.
    expect(historyFit(input(720, 480, TEXT_100, "compact", 1))).toEqual({ listMin: 174, scrolls: false });
  });

  test("012 T097: the constrained Dock minimum holds the details heading and the tab row at every text size", () => {
    for (const density of DENSITIES)
      for (const scale of [TEXT_100, 1.5, TEXT_225]) {
        const m = metrics(density, scale);
        expect(m.constrainedDockMin).toBeGreaterThanOrEqual(m.paneHeading + m.dockTabRow);
        expect(m.constrainedDockMin).toBeGreaterThanOrEqual(m.reducedPaneMin);
      }
  });

  test("the wide and narrow profiles never scroll the work area, and the history list keeps one row below its heading", () => {
    for (const density of DENSITIES) {
      expect(clampPanes({ ...input(1280, 800, TEXT_100, density, 2), statusArea: metrics(density, TEXT_100).statusAreaMin, fileBand: 128, tray: 192 }).scrolls).toBeFalsy();
      expect(historyFit(input(1280, 800, TEXT_100, density, 2))).toEqual({ listMin: metrics(density, TEXT_100).row, scrolls: false });
    }
  });
});

describe("splitter keys", () => {
  const bounds = { min: 240, max: 400 };
  test("arrow keys move 8 DIPs, Shift+Arrow moves 32, and Home/End reach the bounds", () => {
    expect(splitterStep("ArrowRight", false, 280, bounds)).toBe(288);
    expect(splitterStep("ArrowDown", false, 280, bounds)).toBe(288);
    expect(splitterStep("ArrowLeft", false, 280, bounds)).toBe(272);
    expect(splitterStep("ArrowUp", false, 280, bounds)).toBe(272);
    expect(splitterStep("ArrowRight", true, 280, bounds)).toBe(312);
    expect(splitterStep("ArrowLeft", true, 280, bounds)).toBe(248);
    expect(splitterStep("Home", false, 280, bounds)).toBe(240);
    expect(splitterStep("End", false, 280, bounds)).toBe(400);
  });

  test("steps stop at the bounds, and other keys keep the value", () => {
    expect(splitterStep("ArrowLeft", true, 250, bounds)).toBe(240);
    expect(splitterStep("ArrowRight", true, 390, bounds)).toBe(400);
    expect(splitterStep("Enter", false, 280, bounds)).toBe(280);
    expect(splitterStep("a", false, 280, bounds)).toBe(280);
  });
});

describe("remembered proportions", () => {
  test("a constrained layout never overwrites the remembered wide proportions", () => {
    const remembered = { fileLane: 320, tray: 200 };
    expect(rememberedPanes("constrained", remembered, { fileLane: 240, tray: 144 })).toEqual(remembered);
    expect(rememberedPanes("wide", remembered, { fileLane: 360, tray: 220 })).toEqual({ fileLane: 360, tray: 220 });
  });
});

describe("overflow", () => {
  const viewportHeight = 300;
  const visible = (box: { top: number; height: number }, scrollTop: number) => box.top >= scrollTop && box.top + box.height <= scrollTop + viewportHeight;

  test("a new band row or notice scrolls into view while the focused control stays visible", () => {
    const target = { top: 400, height: 40 };
    const focused = { top: 250, height: 30 };
    const scrollTop = overflowScroll({ scrollTop: 0, viewportHeight, target, focused });
    expect(visible(target, scrollTop)).toBe(true);
    expect(visible(focused, scrollTop)).toBe(true);
  });

  test("when both cannot show, the focused control stays visible", () => {
    const target = { top: 600, height: 40 };
    const focused = { top: 50, height: 30 };
    const scrollTop = overflowScroll({ scrollTop: 0, viewportHeight, target, focused });
    expect(visible(focused, scrollTop)).toBe(true);
  });

  test("without a focused control in the work area, the target scrolls into view", () => {
    const target = { top: 600, height: 40 };
    expect(visible(target, overflowScroll({ scrollTop: 0, viewportHeight, target, focused: null }))).toBe(true);
  });

  test("a target already in view keeps the scroll position", () => {
    expect(overflowScroll({ scrollTop: 100, viewportHeight, target: { top: 150, height: 40 }, focused: { top: 120, height: 30 } })).toBe(100);
  });
});

describe("status area height", () => {
  const huge = 10_000;
  test("at 1280x800 wide without a band, the maximum is 238 compact and 198 comfortable", () => {
    expect(statusAreaHeight({ content: huge, client: { width: 1280, height: 800 }, textScale: TEXT_100, density: "compact", bandRows: 0 })).toBeCloseTo(238, 6);
    expect(statusAreaHeight({ content: huge, client: { width: 1280, height: 800 }, textScale: TEXT_100, density: "comfortable", bandRows: 0 })).toBeCloseTo(198, 6);
  });

  test("the content height clamps up to the 84/104 DIP minimum", () => {
    expect(statusAreaHeight({ content: 10, client: { width: 1280, height: 800 }, textScale: TEXT_100, density: "compact", bandRows: 0 })).toBe(84);
    expect(statusAreaHeight({ content: 10, client: { width: 1280, height: 800 }, textScale: TEXT_100, density: "comfortable", bandRows: 0 })).toBe(104);
    expect(statusAreaHeight({ content: 150, client: { width: 1280, height: 800 }, textScale: TEXT_100, density: "compact", bandRows: 0 })).toBe(150);
  });

  test("at 720x480 and 100% text, the maximum is 168 DIPs", () => {
    for (const density of DENSITIES) {
      expect(statusAreaHeight({ content: huge, client: { width: 720, height: 480 }, textScale: TEXT_100, density, bandRows: 0 })).toBeCloseTo(168, 6);
    }
  });

  test("at 720x480 and 225% text, the minimum is 151.5/179, and the comfortable maximum becomes its minimum", () => {
    const client = { width: 720, height: 480 };
    expect(statusAreaHeight({ content: 0, client, textScale: TEXT_225, density: "compact", bandRows: 0 })).toBeCloseTo(151.5, 6);
    expect(statusAreaHeight({ content: huge, client, textScale: TEXT_225, density: "compact", bandRows: 0 })).toBeCloseTo(168, 6);
    expect(statusAreaHeight({ content: 0, client, textScale: TEXT_225, density: "comfortable", bandRows: 0 })).toBeCloseTo(179, 6);
    expect(statusAreaHeight({ content: huge, client, textScale: TEXT_225, density: "comfortable", bandRows: 0 })).toBeCloseTo(179, 6);
  });
});

describe("dialog sizes", () => {
  const DEFAULTS = {
    trust: { width: 560, height: 440 },
    about: { width: 560, height: 480 },
  } as const;

  test("each dialog takes its default size when the client has room", () => {
    for (const [kind, size] of Object.entries(DEFAULTS)) expect(dialogSize(kind as keyof typeof DEFAULTS, { width: 1280, height: 800 })).toEqual(size);
  });

  test("each side is the smaller of the default and the client side minus 32 DIPs", () => {
    const client = { width: 720, height: 480 };
    expect(dialogSize("trust", client)).toEqual({ width: 560, height: 440 });
    expect(dialogSize("trust", { width: 500, height: 400 })).toEqual({ width: 468, height: 368 });
    expect(dialogSize("about", client)).toEqual({ width: 560, height: 448 });
    for (const kind of Object.keys(DEFAULTS)) {
      const size = dialogSize(kind as keyof typeof DEFAULTS, client);
      expect(size.width).toBeLessThanOrEqual(688);
      expect(size.height).toBeLessThanOrEqual(448);
    }
  });
});
