// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { HISTORY_NAVIGATION_ENTRIES } from "../../contracts/limits";

// Feature 019 data-model §3, plan.md D4, spec FR-020 to FR-022 and FR-026.
// The step replace rule of FR-021 waits for T004 user decision 1.

/** The Back and Forward list of one repository window. `position` is -1 when `entries` is empty. */
export type Navigation = { readonly entries: readonly string[]; readonly position: number };

export const EMPTY_NAVIGATION: Navigation = { entries: [], position: -1 };

/** A user selection: drops the entries after `position`, appends `oid`, and drops the oldest entry above the bound. */
export function select(nav: Navigation, oid: string): Navigation {
  if (nav.entries[nav.position] === oid) return nav;
  const entries = [...nav.entries.slice(0, nav.position + 1), oid].slice(-HISTORY_NAVIGATION_ENTRIES);
  return { entries, position: entries.length - 1 };
}

export const canBack = (nav: Navigation) => nav.position > 0;
export const canForward = (nav: Navigation) => nav.position < nav.entries.length - 1;

export const back = (nav: Navigation): Navigation => (canBack(nav) ? { ...nav, position: nav.position - 1 } : nav);
export const forward = (nav: Navigation): Navigation => (canForward(nav) ? { ...nav, position: nav.position + 1 } : nav);

/** The entry at `position`, or null when the list is empty. */
export const current = (nav: Navigation): string | null => nav.entries[nav.position] ?? null;

/** Repository close or switch (FR-026). */
export const clear = (): Navigation => EMPTY_NAVIGATION;
