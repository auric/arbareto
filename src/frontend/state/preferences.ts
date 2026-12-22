// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import type { DiffView } from "../../contracts/diff-view";
import { DIFF_WHITESPACE } from "../../contracts/diff-view-values";
import { DIFF_CONTEXT_DEFAULT, DIFF_CONTEXT_MAX } from "../../contracts/limits";
import { dockBounds, FILE_LANE, metrics, SIDEBAR, type Density, type Profile } from "../layout/profiles";

// Bounded view scalars only. A preference never grants a Git permission, and no mode is stored (FR-034).

export type Theme = "system" | "light" | "dark";
/** plan.md "Dark palettes". System uses it when Windows is dark; Light ignores it. */
export type DarkPalette = "graphite" | "ink" | "warm";
/** DIPs (plan.md "Store pane sizes in logical units"). Null keeps the layout default, which depends on the density and the window. */
export type Panes = { fileLane: number; sidebar: number; fileBand: number | null; tray: number | null; commitDock: number | null; detailsDock: number | null };
/** Feature 016 data-model §2: one view for all repositories and all diff views. `context` keeps the count while `entireFile` is on. */
export type DiffViewPreference = { whitespace: DiffView["whitespace"]; context: number; entireFile: boolean; words: boolean };
/** `keyHintsOpen`: the stored open state of the "Keys in the tree" panel (feature 004 plan D20 "Stored state"). */
export type Preferences = { theme: Theme; darkPalette: DarkPalette; density: Density; panes: Panes; keyHintsOpen: boolean; diffView: DiffViewPreference };
export type PreferenceStorage = Pick<Storage, "getItem" | "setItem">;

export const DEFAULT_PREFERENCES: Preferences = {
  theme: "system",
  darkPalette: "graphite",
  density: "compact",
  panes: { fileLane: FILE_LANE.default, sidebar: SIDEBAR.default, fileBand: null, tray: null, commitDock: null, detailsDock: null },
  keyHintsOpen: true,
  diffView: { whitespace: "all", context: DIFF_CONTEXT_DEFAULT, entireFile: false, words: false },
};

/** Data-model §2: Show entire file sends `context: 20000` (research.md R3). */
export const appliedView = (p: DiffViewPreference): DiffView => ({ whitespace: p.whitespace, context: p.entireFile ? DIFF_CONTEXT_MAX : p.context, words: p.words });

const KEY = "arbareto.preferences.v1";
const THEMES: readonly unknown[] = ["system", "light", "dark"];
const DARK_PALETTES: readonly unknown[] = ["graphite", "ink", "warm"];

// The stored bounds hold every density and every contract text scale from 1 to 2.25. Layout clamps a size to the current window.
// The file band keeps its earlier, lower minimum, so an older stored size stays valid.
// plan.md gives the height panes no DIP maximum, so only a finite value passes there.
const LOW = metrics("compact", 1);
const HIGH = metrics("comfortable", 2.25);
const WIDE_COMPACT = { width: Number.POSITIVE_INFINITY, available: 0, density: "compact", textScale: 1 } as const;
const PANE_BOUNDS: Record<keyof Panes, readonly [number, number]> = {
  fileLane: [FILE_LANE.min, FILE_LANE.max],
  sidebar: [SIDEBAR.min, SIDEBAR.max],
  fileBand: [LOW.workingChangesMin, Math.max(160, HIGH.commitBandMin)],
  tray: [LOW.trayMin, Number.POSITIVE_INFINITY],
  commitDock: [dockBounds("commit", WIDE_COMPACT).min, Number.POSITIVE_INFINITY],
  detailsDock: [dockBounds("details", WIDE_COMPACT).min, Number.POSITIVE_INFINITY],
};

/** The `data-dark-palette` root value. index.css draws Graphite without it. */
export const darkPaletteAttribute = (palette: DarkPalette): "ink" | "warm" | null => (palette === "graphite" ? null : palette);

const field = (value: unknown, key: string): unknown =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>)[key] : undefined;

// Data-model §2: each field out of range or of the wrong type reads as its default, as PANE_BOUNDS does.
function diffView(stored: unknown): DiffViewPreference {
  const base = DEFAULT_PREFERENCES.diffView;
  const whitespace = field(stored, "whitespace");
  const context = field(stored, "context");
  return {
    whitespace: (DIFF_WHITESPACE as readonly unknown[]).includes(whitespace) ? (whitespace as DiffView["whitespace"]) : base.whitespace,
    context: Number.isInteger(context) && (context as number) >= 0 && (context as number) <= DIFF_CONTEXT_MAX ? (context as number) : base.context,
    entireFile: field(stored, "entireFile") === true,
    words: field(stored, "words") === true,
  };
}

function sanitize(value: unknown): Preferences {
  const theme = field(value, "theme");
  const darkPalette = field(value, "darkPalette");
  const density = field(value, "density");
  const stored = field(value, "panes");
  const pane = <K extends keyof Panes>(key: K): Panes[K] => {
    const size = field(stored, key);
    const [min, max] = PANE_BOUNDS[key];
    return typeof size === "number" && Number.isFinite(size) && size >= min && size <= max ? size : DEFAULT_PREFERENCES.panes[key];
  };
  return {
    theme: THEMES.includes(theme) ? (theme as Theme) : DEFAULT_PREFERENCES.theme,
    darkPalette: DARK_PALETTES.includes(darkPalette) ? (darkPalette as DarkPalette) : DEFAULT_PREFERENCES.darkPalette,
    density: density === "comfortable" ? "comfortable" : "compact",
    panes: { fileLane: pane("fileLane"), sidebar: pane("sidebar"), fileBand: pane("fileBand"), tray: pane("tray"), commitDock: pane("commitDock"), detailsDock: pane("detailsDock") },
    keyHintsOpen: field(value, "keyHintsOpen") !== false,
    diffView: diffView(field(value, "diffView")),
  };
}

/** Any invalid value reads as its default. A storage failure reads as the defaults. */
export function readPreferences(storage: PreferenceStorage): Preferences {
  try {
    const text = storage.getItem(KEY);
    return sanitize(text === null ? null : JSON.parse(text));
  } catch {
    return sanitize(null);
  }
}

/** Stores only the sanitized fields. A storage failure is ignored, so rendering never breaks. */
export function writePreferences(storage: PreferenceStorage, preferences: Preferences): void {
  try {
    storage.setItem(KEY, JSON.stringify(sanitize(preferences)));
  } catch {}
}

/** Stores the changed pane sizes. A constrained layout never overwrites the remembered sizes (plan.md "Store pane sizes in logical units"). */
export function storePanes(storage: PreferenceStorage | null, preferences: Preferences, profile: Profile, panes: Partial<Panes>): Preferences {
  if (profile === "constrained") return preferences;
  const next = { ...preferences, panes: { ...preferences.panes, ...panes } };
  if (storage !== null) writePreferences(storage, next);
  return next;
}

/** Feature 013 data-model §10 `HistoryPanes.order`: the History Changed files order and layout. */
export type HistoryOrder = { key: "path" | "extension" | "status"; layout: "tree" | "flat" };
const ORDER_KEY = "arbareto.history-order.v1";
const ORDER_KEYS: readonly unknown[] = ["path", "extension", "status"];

/** Any invalid value or a storage failure reads as path, tree. */
export function readHistoryOrder(storage: PreferenceStorage): HistoryOrder {
  try {
    const text = storage.getItem(ORDER_KEY);
    const value: unknown = text === null ? null : JSON.parse(text);
    const key = field(value, "key");
    return { key: ORDER_KEYS.includes(key) ? (key as HistoryOrder["key"]) : "path", layout: field(value, "layout") === "flat" ? "flat" : "tree" };
  } catch {
    return { key: "path", layout: "tree" };
  }
}

/** A storage failure is ignored, so rendering never breaks. */
export function writeHistoryOrder(storage: PreferenceStorage, order: HistoryOrder): void {
  try {
    storage.setItem(ORDER_KEY, JSON.stringify({ key: order.key, layout: order.layout }));
  } catch {}
}
