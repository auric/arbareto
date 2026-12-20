// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import { HISTORY_NAVIGATION_ENTRIES } from "../../src/contracts/limits";
import { back, canBack, canForward, clear, current, EMPTY_NAVIGATION, forward, type Navigation, type NavigationEntry, select } from "../../src/frontend/state/navigation";

printOrigin("../../src/frontend/state/navigation.ts", import.meta.dir);

// Feature 019 data-model §3, spec FR-020 to FR-022, FR-026, SC-002, T004 user decision 1.

const oid = (n: number) => n.toString(16).padStart(40, "0");
const run = (nav: Navigation, ...steps: ((n: Navigation) => Navigation)[]) => steps.reduce((n, step) => step(n), nav);
const pick = (n: number) => (nav: Navigation) => select(nav, oid(n), false);
const stepTo = (n: number) => (nav: Navigation) => select(nav, oid(n), true);
const entry = (n: number, step = false): NavigationEntry => ({ oid: oid(n), step });

/** Reference model of FR-020 to FR-022 with two stacks. */
class Reference {
  past: NavigationEntry[] = [];
  now: NavigationEntry | null = null;
  future: NavigationEntry[] = [];
  select(id: string, step: boolean) {
    if (this.now?.oid === id) return;
    if (step && this.now?.step) {
      this.now = { oid: id, step };
      return;
    }
    if (this.now !== null) this.past.push(this.now);
    this.now = { oid: id, step };
    this.future = [];
    while (this.past.length + 1 > HISTORY_NAVIGATION_ENTRIES) this.past.shift();
  }
  back() {
    const prev = this.past.pop();
    if (prev === undefined || this.now === null) return;
    this.future.push(this.now);
    this.now = prev;
  }
  forward() {
    const next = this.future.pop();
    if (next === undefined || this.now === null) return;
    this.past.push(this.now);
    this.now = next;
  }
  view(): Navigation {
    if (this.now === null) return EMPTY_NAVIGATION;
    return { entries: [...this.past, this.now, ...[...this.future].reverse()], position: this.past.length };
  }
}

describe("history navigation model", () => {
  test("SC-002: a 150-step script of selections, step selections, Back, and Forward equals the reference model after every step", () => {
    // Fixed-seed LCG (Numerical Recipes constants): the script is the same on every run.
    let seed = 19;
    const next = () => (seed = (seed * 1664525 + 1013904223) >>> 0);
    const ref = new Reference();
    let nav = EMPTY_NAVIGATION;
    const kinds = new Set<string>();
    for (let i = 0; i < 150; i++) {
      const r = next() % 10;
      if (r < 6) {
        const id = oid(next() % 40);
        const step = next() % 2 === 0;
        kinds.add(ref.now?.oid === id ? "repeat" : step && ref.now?.step ? "replace" : "select");
        ref.select(id, step);
        nav = select(nav, id, step);
      } else if (r < 8) {
        kinds.add("back");
        ref.back();
        nav = back(nav);
      } else {
        kinds.add("forward");
        ref.forward();
        nav = forward(nav);
      }
      expect({ i, nav }).toEqual({ i, nav: ref.view() });
    }
    for (const kind of ["select", "replace", "back", "forward"]) expect(kinds.has(kind)).toBe(true);
  });

  test("FR-020: the list holds at most 100 entries and drops the oldest", () => {
    let nav = EMPTY_NAVIGATION;
    for (let n = 1; n <= HISTORY_NAVIGATION_ENTRIES + 5; n++) nav = select(nav, oid(n), false);
    expect(HISTORY_NAVIGATION_ENTRIES).toBe(100);
    expect(nav.entries.length).toBe(100);
    expect(nav.entries[0]).toEqual(entry(6));
    expect(current(nav)).toBe(oid(105));
    expect(nav.position).toBe(99);
  });

  test("FR-022: a new entry removes the entries after the current position", () => {
    const nav = run(EMPTY_NAVIGATION, pick(1), pick(2), pick(3), back, back, pick(4));
    expect(nav).toEqual({ entries: [entry(1), entry(4)], position: 1 });
    expect(canForward(nav)).toBe(false);
  });

  test("FR-021: a selection of the current entry adds no entry and keeps the forward entries", () => {
    const nav = run(EMPTY_NAVIGATION, pick(1), pick(2), back, pick(1));
    expect(nav).toEqual({ entries: [entry(1), entry(2)], position: 0 });
    const walked = run(EMPTY_NAVIGATION, stepTo(1), stepTo(2));
    expect(stepTo(2)(walked)).toBe(walked);
  });

  test("FR-021: a step selection replaces the current entry only when that entry is a step entry", () => {
    const walk = run(EMPTY_NAVIGATION, pick(1), stepTo(2), stepTo(3), stepTo(4));
    expect(walk).toEqual({ entries: [entry(1), entry(4, true)], position: 1 });
    expect(stepTo(5)(run(EMPTY_NAVIGATION, pick(1)))).toEqual({ entries: [entry(1), entry(5, true)], position: 1 });
    expect(pick(5)(walk)).toEqual({ entries: [entry(1), entry(4, true), entry(5)], position: 2 });
    const kept = run(walk, pick(5), back, stepTo(6));
    expect(kept).toEqual({ entries: [entry(1), entry(6, true), entry(5)], position: 1 });
    expect(canForward(kept)).toBe(true);
  });

  test("Back and Forward move the position, add no entry, and stop at the ends", () => {
    const start = run(EMPTY_NAVIGATION, pick(1), pick(2));
    expect(canBack(start)).toBe(true);
    expect(canForward(start)).toBe(false);
    expect(forward(start)).toBe(start);
    const first = run(start, back, back);
    expect(first).toEqual({ entries: [entry(1), entry(2)], position: 0 });
    expect(canBack(first)).toBe(false);
    expect(forward(first)).toEqual(start);
    expect(back(EMPTY_NAVIGATION)).toBe(EMPTY_NAVIGATION);
    expect(forward(EMPTY_NAVIGATION)).toBe(EMPTY_NAVIGATION);
    expect(current(EMPTY_NAVIGATION)).toBeNull();
  });

  test("FR-026: clear empties the list", () => {
    const nav = clear();
    expect(nav).toEqual({ entries: [], position: -1 });
    expect(canBack(nav) || canForward(nav)).toBe(false);
    expect(select(nav, oid(7), true)).toEqual({ entries: [entry(7, true)], position: 0 });
  });
});
