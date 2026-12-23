// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { Panel } from "../keyboard/shortcuts";
import { diffLineHeight, textGrowth } from "./fonts";

// All values are DIPs. Sources: plan.md "Chosen layout, sizes, and DPI", "Compact token system", and "Dialog sizes".

export type Density = "compact" | "comfortable";
export type Profile = "wide" | "narrow" | "constrained";
export type Size = { width: number; height: number };

export const NATIVE_MINIMUM: Size = { width: 720, height: 480 };
export const FILE_LANE = { min: 240, max: 400, default: 280 } as const;
// plan.md "References sidebar". The width stays in DIPs at every text size.
export const SIDEBAR = { min: 180, max: 420, default: 240 } as const;
// The width beside the sidebar: the 240 lane minimum, the lane splitter, and the 520 diff minimum; narrow keeps the diff minimum.
const SIDEBAR_REST = { wide: 768, narrow: 520 } as const;
const WIDE_WIDTH = 1120;
const NARROW_WIDTH = 960;
const SPLITTER = 8;
const DIFF_MIN = 520;
const DIALOG_MARGIN = 16;
// The sums of fractional text sizes differ by a floating-point error.
const ROUNDING = 1e-6;

export type Metrics = ReturnType<typeof metrics>;

/** The density table, with each text-holding height grown by `textGrowth`. The values change with the chosen font sizes (`useFontChanges`). */
export function metrics(density: Density, textScale: number) {
  const c = density === "compact";
  const g = textGrowth(density, textScale);
  const bar = (c ? 32 : 36) + g;
  const row = (c ? 26 : 34) + g;
  const subgroupHeading = (c ? 26 : 28) + g;
  const helpLine = (c ? 18 : 20) + g;
  // plan.md "Section minima", the constrained tray: the composer border (1) and padding (16), the heading line, the row gap (4), the field border (2), and two message lines with the field padding (8).
  const trayFieldMin = 31 + 3 * helpLine;
  const workingChangesMin = bar + subgroupHeading + helpLine + row;
  const stagedMin = bar + row;
  // One pane heading and one row: the smallest pane.
  const reducedPaneMin = bar + row;
  // The tab list of src/frontend/components/ui/tabs.tsx.
  const dockTabRow = 32 + g;
  // 012 T097: the constrained Dock holds the details heading and the tab row.
  const constrainedDockMin = Math.max(reducedPaneMin, bar + dockTabRow);
  const diffLine = diffLineHeight(textScale);
  return {
    header: (c ? 40 : 44) + g,
    stageBar: bar,
    hunkToolbar: bar,
    statusBar: bar,
    paneHeading: bar,
    bandRow: bar,
    areaHeading: bar,
    row,
    button: (c ? 28 : 36) + g,
    rowButton: (c ? 24 : 28) + g,
    subgroupHeading,
    helpLine,
    workingChangesMin,
    stagedMin,
    wideLaneMin: workingChangesMin + bar + stagedMin,
    statusAreaMin: bar + 2 * row,
    trayMin: Math.max((c ? 144 : 160) + g, trayFieldMin),
    trayDefault: c ? 168 : 192,
    // The constrained file band: the Filter files row (its 8 px top padding and its field), one pane heading, and three file rows.
    commitBandMin: 8 + (c ? 28 : 36) + g + bar + 3 * row,
    // The same band with one file row: its size before the work area scrolls.
    commitBandFloor: 8 + (c ? 28 : 36) + g + bar + row,
    // The Conflicted group in that band: its heading, three rows, and its bottom border (1 px).
    conflictedGroup: bar + 3 * row + 1,
    // The same group with one row.
    conflictedFloor: bar + row + 1,
    trayFieldMin,
    wideComparisonMin: 240 + 2 * g,
    narrowComparisonMin: 220 + 2 * g,
    // The constrained comparison region grows through its heading and toolbar, as the narrow minimum does.
    constrainedRegionMin: 220 + 2 * g,
    historyListMin: reducedPaneMin,
    commitDetailsMin: reducedPaneMin,
    // The rows region of the history list while the commit details are docked in the constrained profile.
    constrainedListMin: 220,
    reducedPaneMin,
    constrainedDockMin,
    dockTabRow,
    diffLine,
    // 005 plan.md D3 "Layout" (012 T090): the constrained Changes tab Dock that keeps 5 diff lines below a file list at its 50% cap.
    // Terms: the Dock top border (1 px), the details heading, and the tab row. The file list can take half of the rest, so the diff heading and 5 lines count twice.
    changesDockMin: 1 + bar + dockTabRow + 2 * (bar + 5 * diffLine),
    // The heading row with the Show references toggle.
    referencesCollapsed: bar,
    icon: 16,
    splitter: SPLITTER,
  };
}

/** The plan.md "Height budget" header row reserve, not the live row count: one row at 100% text from 960 DIPs, and two at every other width and text size. */
export function headerRows(width: number, textScale: number): number {
  return textScale === 1 && width >= NARROW_WIDTH ? 1 : 2;
}

const fixedRows = (m: Metrics, rows: number) => rows * m.header + m.statusBar;

/** The commit panel minimum: its heading, the content row or the file band and the comparison, the splitters, and the tray minimum. */
function commitPanelMin(m: Metrics, wide: boolean): number {
  return m.paneHeading + m.splitter + m.trayMin + (wide ? Math.max(m.wideComparisonMin, m.wideLaneMin) : m.workingChangesMin + m.splitter + m.narrowComparisonMin);
}

/** plan.md "Height budget": the fixed rows, the band and area reserves, the history list minimum, the dock splitter, and the commit panel minimum. */
export function layoutFloor(profile: "wide" | "narrow", textScale: number, density: Density, rows: number): number {
  const m = metrics(density, textScale);
  return fixedRows(m, rows) + 2 * m.bandRow + m.statusAreaMin + m.historyListMin + m.splitter + commitPanelMin(m, profile === "wide");
}

/** Only the client size, the text scale, and the density choose the profile. Content never does. */
export function chooseProfile(client: Size, textScale: number, density: Density): Profile {
  if (client.width < NARROW_WIDTH) return "constrained";
  const profile = client.width >= WIDE_WIDTH ? "wide" : "narrow";
  return client.height >= layoutFloor(profile, textScale, density, headerRows(client.width, textScale)) ? profile : "constrained";
}

/** The work area height between the header rows and the status bar. */
export function workAreaHeight(client: Size, textScale: number, density: Density): number {
  return client.height - fixedRows(metrics(density, textScale), headerRows(client.width, textScale));
}

export type PaneKind = "fileLane" | "tray" | "fileBand";
export type Bounds = { min: number; max: number; default: number };
type PaneInput = { width: number; available: number; density: Density; textScale: number };

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/** `available` is the work area height. */
export function paneBounds(kind: PaneKind, input: PaneInput): Bounds {
  if (kind === "fileLane") {
    // plan.md "Chosen layout, sizes, and DPI": the diff keeps 520 DIPs beside the lane and its splitter. `width` is the panel width.
    const max = Math.max(FILE_LANE.min, Math.min(FILE_LANE.max, input.width - DIFF_MIN - SPLITTER));
    return { min: FILE_LANE.min, max, default: clamp(FILE_LANE.default, FILE_LANE.min, max) };
  }
  const m = metrics(input.density, input.textScale);
  if (kind === "tray") {
    const max = Math.max(m.trayMin, Math.min(0.35 * input.available, input.available - m.splitter - m.wideComparisonMin));
    return { min: m.trayMin, max, default: clamp(m.trayDefault, m.trayMin, max) };
  }
  const max = Math.max(160, m.workingChangesMin);
  return { min: m.workingChangesMin, max, default: clamp(128, m.workingChangesMin, max) };
}

/**
 * Feature 004 plan.md D16 "Geometry": the Commit view has no references sidebar, so its width is the client width.
 * Outside the constrained profile, the lists sit left of the diff when that width holds the lane minimum, the splitter, and the diff minimum.
 */
export function commitViewProfile(profile: Profile, width: number): Profile {
  return profile === "narrow" && width >= FILE_LANE.min + SPLITTER + DIFF_MIN ? "wide" : profile;
}

/** plan.md "References sidebar": the sidebar width in the wide and narrow profiles. */
export function sidebarBounds(profile: "wide" | "narrow", width: number): Bounds {
  const max = Math.max(SIDEBAR.min, Math.min(SIDEBAR.max, width - SIDEBAR_REST[profile] - SPLITTER));
  return { min: SIDEBAR.min, max, default: clamp(SIDEBAR.default, SIDEBAR.min, max) };
}

/**
 * plan.md "Dock region". `available` is the height of the history list, the dock splitter, and the dock.
 * The commit panel default keeps the history heading and three rows in view. The commit details default to 40%.
 */
export function dockBounds(panel: Panel, input: PaneInput): Bounds {
  const m = metrics(input.density, input.textScale);
  const min = panel === "commit" ? commitPanelMin(m, input.width >= WIDE_WIDTH) : m.commitDetailsMin;
  const max = input.available - m.splitter - m.historyListMin;
  const preferred = panel === "commit" ? input.available - m.paneHeading - 3 * m.row - m.splitter : 0.4 * input.available;
  return { min, max, default: clamp(preferred, min, max) };
}

/** `referencesShown` is the state of the constrained references section. Only `historyFit` reads it. */
export type FitInput = { client: Size; textScale: number; density: Density; bandRows: number; statusArea: number; referencesShown?: boolean };
/**
 * `dock` is the remembered commit panel height. Without it, the commit panel default applies.
 * `conflicts` is true while the Changes list shows its Conflicted group. `listHeading` is the measured height of the taller Changes or Staged heading with the horizontal scrollbar of its list. It exceeds the pane heading when its buttons wrap.
 */
export type ClampInput = FitInput & { fileBand: number; tray: number; dock?: number; conflicts?: boolean; listHeading?: number };
/** `list` and `dock` exist in the wide and narrow profiles. `scrolls` is true only when the constrained work area cannot hold the pane minima. The tray stops at `trayFieldMin`, the comparison at `reducedPaneMin`, and the file band at one row in each group. */
export type ClampResult = { list?: number; dock?: number; fileBand?: number; tray: number; comparison: number; scrolls?: boolean };

/** The constrained pane height: the work area less the band rows and the status area. */
function constrainedContent(input: FitInput, m: Metrics): number {
  return workAreaHeight(input.client, input.textScale, input.density) - input.bandRows * m.bandRow - input.statusArea;
}

/**
 * Clamps the remembered commit panel sizes to the space that the profile leaves (plan.md "Default sizes do not always fit").
 * The history list shrinks first. Then the file band and the tray shrink in the narrow profile, and the tray in the wide profile.
 */
export function clampPanes(input: ClampInput): ClampResult {
  const { client, textScale, density } = input;
  const m = metrics(density, textScale);
  const profile = chooseProfile(client, textScale, density);
  const bandMin = m.workingChangesMin;
  const bandMax = Math.max(160, bandMin);
  if (profile === "constrained") {
    // plan.md "Constrained sizes": no splitter, so remembered sizes do not apply.
    // The Commit view shows no references section, no history list, and no panel heading. The tray shrinks first, then the comparison, the Conflicted group, and the file rows (ChangesPane.tsx splits the band in that order).
    const rest = constrainedContent(input, m);
    // The extra pixel covers the pixel rounding of the browser. A list that is a part of a pixel too short shows a scrollbar, and the scrollbar narrows the measured heading.
    const taller = (input.listHeading ?? 0) - m.paneHeading;
    const wrap = taller >= 1 ? taller + 1 : 0;
    const full = m.commitBandMin + wrap + (input.conflicts ? m.conflictedGroup : 0);
    const floor = m.commitBandFloor + wrap + (input.conflicts ? m.conflictedFloor : 0);
    const tray = clamp(rest - m.constrainedRegionMin - full, m.trayFieldMin, m.trayMin);
    const fileBand = clamp(rest - m.reducedPaneMin - tray, floor, full);
    const comparison = Math.max(m.reducedPaneMin, rest - fileBand - tray);
    return { fileBand, tray, comparison, scrolls: fileBand + tray + comparison > rest + ROUNDING };
  }
  const wide = profile === "wide";
  const workArea = workAreaHeight(client, textScale, density);
  const trayBounds = paneBounds("tray", { width: client.width, available: workArea, density, textScale });
  let tray = clamp(input.tray, trayBounds.min, trayBounds.max);
  let fileBand = clamp(input.fileBand, bandMin, bandMax);
  const content = workArea - input.bandRows * m.bandRow - input.statusArea;
  const bounds = dockBounds("commit", { width: client.width, available: content, density, textScale });
  // The dock grows into the history list until the comparison keeps its minimum beside the remembered file band and tray.
  const need = m.paneHeading + m.splitter + tray + (wide ? Math.max(m.wideComparisonMin, m.wideLaneMin) : fileBand + m.splitter + m.narrowComparisonMin);
  const dock = clamp(Math.max(input.dock ?? bounds.default, need), bounds.min, bounds.max);
  const list = content - m.splitter - dock;
  if (wide) {
    const row = Math.max(m.wideComparisonMin, m.wideLaneMin);
    const room = dock - m.paneHeading - m.splitter;
    tray = clamp(room - row, m.trayMin, tray);
    return { list, dock, tray, comparison: room - tray };
  }
  const room = dock - m.paneHeading - 2 * m.splitter;
  fileBand = clamp(room - m.narrowComparisonMin - tray, bandMin, fileBand);
  tray = clamp(room - m.narrowComparisonMin - fileBand, m.trayMin, tray);
  return { list, dock, fileBand, tray, comparison: room - fileBand - tray };
}

/** The band rows to reserve. 012 T093 and T096: a shown band can take its wrapper cap of two band rows, or three (Workbench.tsx `notice-band`), its border and wrapped rows included. */
export const reservedBandRows = (bandRows: number) => (bandRows > 0 ? Math.max(bandRows, 2) : 0);

/**
 * The rows region minimum of the history list while the commit details are docked.
 * plan.md "Constrained sizes": the details keep `constrainedDockMin`, and the list keeps 220 DIPs, then shrinks to one row.
 */
export function historyFit(input: FitInput): { listMin: number; scrolls: boolean } {
  const m = metrics(input.density, input.textScale);
  if (chooseProfile(input.client, input.textScale, input.density) !== "constrained") return { listMin: m.row, scrolls: false };
  const content = constrainedContent({ ...input, bandRows: reservedBandRows(input.bandRows) }, m);
  // 012 T091: the 1 is the header bottom border (`border-b` in Workbench.tsx). The expanded references section takes at most `reducedPaneMin`, its border included.
  // 012 T093: the collapsed references section is its heading row plus its 1 px `border-b`.
  const fixed = 1 + (input.referencesShown ? m.reducedPaneMin : m.referencesCollapsed + 1) + m.paneHeading + m.constrainedDockMin;
  const listMin = clamp(content - fixed, m.row, m.constrainedListMin);
  return { listMin, scrolls: fixed + listMin > content };
}

/** Arrow keys move 8 DIPs, Shift+Arrow 32, and Home/End reach the bounds. Other keys keep the value. */
export function splitterStep(key: string, shift: boolean, value: number, bounds: { min: number; max: number }): number {
  const step = shift ? 32 : 8;
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return clamp(value + step, bounds.min, bounds.max);
    case "ArrowLeft":
    case "ArrowUp":
      return clamp(value - step, bounds.min, bounds.max);
    case "Home":
      return bounds.min;
    case "End":
      return bounds.max;
    default:
      return value;
  }
}

/** A constrained layout never overwrites the remembered wide proportions. */
export function rememberedPanes<T extends object>(profile: Profile, remembered: T, current: Partial<T>): T {
  return profile === "constrained" ? remembered : { ...remembered, ...current };
}

type Box = { top: number; height: number };

/** Scrolls the target into view. The focused control stays visible and wins when both cannot show. */
export function overflowScroll(input: { scrollTop: number; viewportHeight: number; target: Box; focused: Box | null }): number {
  const { scrollTop, viewportHeight, target, focused } = input;
  const reach = (box: Box) => (box.top < scrollTop ? box.top : box.top + box.height > scrollTop + viewportHeight ? box.top + box.height - viewportHeight : scrollTop);
  const wanted = reach(target);
  if (!focused) return Math.max(0, wanted);
  return Math.max(0, clamp(wanted, focused.top + focused.height - viewportHeight, focused.top));
}

/** The content height between the 84/104 DIP minimum and the plan.md "Status area" maximum. */
export function statusAreaHeight(input: { content: number; client: Size; textScale: number; density: Density; bandRows: number }): number {
  const { client, textScale, density } = input;
  const m = metrics(density, textScale);
  const profile = chooseProfile(client, textScale, density);
  let max = 0.35 * client.height;
  if (profile !== "constrained") {
    const sections = m.historyListMin + m.splitter + commitPanelMin(m, profile === "wide");
    max = Math.min(max, workAreaHeight(client, textScale, density) - input.bandRows * m.bandRow - sections);
  }
  return clamp(input.content, m.statusAreaMin, Math.max(m.statusAreaMin, max));
}

export const DIALOG_DEFAULTS = {
  trust: { width: 560, height: 440 },
  about: { width: 560, height: 480 },
  shortcuts: { width: 640, height: 560 },
} as const;

/** Each side is the smaller of the default and the client side minus 16 DIPs on each side. */
export function dialogSize(kind: keyof typeof DIALOG_DEFAULTS, client: Size): Size {
  const size = DIALOG_DEFAULTS[kind];
  return { width: Math.min(size.width, client.width - 2 * DIALOG_MARGIN), height: Math.min(size.height, client.height - 2 * DIALOG_MARGIN) };
}
