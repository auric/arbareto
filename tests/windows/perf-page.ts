// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// The shared page steps and verdicts of the 017, 020, 023, 025, and 026 speed tests, on top of path-tree-perf.ts.

import type { Cdp } from "./cdp";
import { MOD } from "./cdp";
import { baseWindow, cpuRecord, focusOn, js, p95, peak, press, r1, stalls, until, type Sampler, type Session } from "./path-tree-perf";
import { median, mib } from "./perf-memory";
import { ControlType, findWithin, invoke, MAX_WAIT_MS } from "./uia";

const WALK = 40;

// A closed Base UI layer stays in the DOM until its exit animation ends.
export const layers = (selector: string) => `[...document.querySelectorAll(${js(selector)})].filter((e) => !e.hasAttribute('data-closed') && !e.hasAttribute('data-ending-style'))`;
export const MENU = `${layers("[role=menu]")}[0]`;
export const MENU_LABEL = `((${MENU})?.getAttribute('aria-label') ?? null)`;
export const menuItem = (label: string) => `[...((${MENU})?.querySelectorAll('[role=menuitem]') ?? [])].find((i) => i.querySelector('[data-slot=menu-label]')?.textContent === ${js(label)})`;
export const titled = (title: string) => `${layers("[role=alertdialog],[role=dialog]")}.find((d) => document.getElementById(d.getAttribute('aria-labelledby') ?? '')?.textContent.trim() === ${js(title)})`;
export const panel = (title: string) => `[...document.querySelectorAll('section')].find((s) => document.getElementById(s.getAttribute('aria-labelledby') ?? '')?.textContent.trim() === ${js(title)})`;
export const buttonIn = (scope: string, text: string) => `[...((${scope})?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === ${js(text)})`;
export const usable = (element: string) => `(!!(${element}) && !(${element}).disabled && (${element}).getAttribute('aria-disabled') !== 'true')`;
export const NOTHING_OPEN = `(${layers("[role=menu]")}.length === 0 && ${layers("[role=alertdialog],[role=dialog]")}.length === 0)`;
export const FOCUS_LABEL = `(document.activeElement?.getAttribute('aria-label') ?? null)`;
// OperationStatus.tsx footer: every outcome is a `role=status` cell.
export const outcomeShown = (text: string) => `[...(document.querySelector('[data-slot=status-region] footer')?.querySelectorAll('[role=status]') ?? [])].some((e) => e.textContent.trim() === ${js(text)})`;

export const holds = (c: Cdp, what: string, expression: string, ms?: number) => until<boolean>(c, what, expression, (v) => v, ms);

// Shift+F10 on the focused row opens its menu. Down moves the focus to `label` and waits until the item is available.
export async function menuTo(c: Cdp, menu: string, label: string): Promise<void> {
  await press(c, "F10", MOD.Shift);
  await until<string | null>(c, menu, MENU_LABEL, (v) => v === menu);
  const at = `document.activeElement === (${menuItem(label)})`;
  for (let i = 0; i < WALK && !(await c.evaluate<boolean>(at)); i++) await press(c, "ArrowDown");
  await holds(c, `the focus on ${label}`, at);
  await holds(c, `the available item ${label}`, usable(menuItem(label)));
}
export async function toButton(c: Cdp, button: string, what: string): Promise<void> {
  await holds(c, `the available ${what}`, usable(button));
  await focusOn(c, button, what);
}
export async function showView(s: Session, name: string, view: "commit" | "history"): Promise<void> {
  const shown = `document.querySelector('[data-view="${view}"]')?.hidden === false`;
  if (await s.c.evaluate<boolean>(shown)) return;
  const button = await findWithin(s.app.pid, name, ControlType.Button, MAX_WAIT_MS);
  try {
    invoke(button);
  } finally {
    button.release();
  }
  await holds(s.c, `the ${name} view`, shown);
}

// One series of samples: the CPU seconds, the memory peak against the base before it, and the main-thread tasks above 50 ms. The base takes two memory windows.
export async function series<T>(s: Session, sampler: Sampler, label: string, body: () => Promise<T>): Promise<{ value: T; long: number[] }> {
  const base = (await baseWindow(sampler)).bytes;
  await stalls(s.c);
  await stalls(s.c);
  const cpu = cpuRecord(s.app.pid);
  const from = Date.now();
  const value = await body();
  const p = await peak(sampler, from, Date.now());
  cpu(label);
  const long = await stalls(s.c);
  console.log(`OBSERVATION PERF: ${label}: peak Arbareto ${mib(p.bytes)} MiB, ${mib(p.bytes - base)} MiB over the base; Git apart, peak ${mib(p.git)} MiB; split MiB: ${p.split}`);
  console.log(`OBSERVATION PERF: ${label}: main-thread tasks above 50 ms: ${long.length}, ms ${js(long.map(r1))}`);
  return { value, long };
}

export type Budget = { p95?: number; median?: number; max?: number };
// The p95 is the nearest rank (001 plan.md "Responsiveness metrics"). A missed budget goes into `failures`.
export function judge(failures: string[], what: string, runs: readonly number[], budget: Budget): void {
  if (runs.length === 0) throw new Error(`${what}: no counted run`);
  const seen = { p95: p95([...runs]), median: median([...runs]), max: Math.max(...runs) };
  console.log(`OBSERVATION PERF: ${what}: ${runs.length} runs ${js(runs.map(r1))} ms; median ${r1(seen.median)}, p95 ${r1(seen.p95)}, max ${r1(seen.max)} ms; budget ${js(budget)}`);
  for (const key of ["p95", "median", "max"] as const) if (budget[key] !== undefined && seen[key] > budget[key]) failures.push(`${what}: ${key} ${r1(seen[key])} ms, budget ${budget[key]} ms`);
}
