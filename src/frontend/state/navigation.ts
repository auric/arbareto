// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { HISTORY_NAVIGATION_ENTRIES } from "../../contracts/limits";

// Feature 019 data-model §3, plan.md D4, spec FR-020 to FR-022 and FR-026, T004 user decision 1.

/** `step` is true when Up, Down, Page Up, Page Down, or Home made the selection. */
export type NavigationEntry = { readonly oid: string; readonly step: boolean };

/** The Back and Forward list of one repository window. `position` is -1 when `entries` is empty. */
export type Navigation = { readonly entries: readonly NavigationEntry[]; readonly position: number };

export const EMPTY_NAVIGATION: Navigation = { entries: [], position: -1 };

/** A user selection. A step selection on a step entry replaces that entry in place. Other selections drop the entries after `position`, append, and drop the oldest entry above the bound. */
export function select(nav: Navigation, oid: string, step: boolean): Navigation {
  const now = nav.entries[nav.position];
  if (now?.oid === oid) return nav;
  if (step && now?.step) return { ...nav, entries: nav.entries.with(nav.position, { oid, step }) };
  const entries = [...nav.entries.slice(0, nav.position + 1), { oid, step }].slice(-HISTORY_NAVIGATION_ENTRIES);
  return { entries, position: entries.length - 1 };
}

export const canBack = (nav: Navigation) => nav.position > 0;
export const canForward = (nav: Navigation) => nav.position < nav.entries.length - 1;

export const back = (nav: Navigation): Navigation => (canBack(nav) ? { ...nav, position: nav.position - 1 } : nav);
export const forward = (nav: Navigation): Navigation => (canForward(nav) ? { ...nav, position: nav.position + 1 } : nav);

/** The commit ID at `position`, or null when the list is empty. */
export const current = (nav: Navigation): string | null => nav.entries[nav.position]?.oid ?? null;

/** Repository close or switch (FR-026). */
export const clear = (): Navigation => EMPTY_NAVIGATION;
