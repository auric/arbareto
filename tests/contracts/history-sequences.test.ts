// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Track 27: random sequences of user actions on the history view, with fixed seeds. The fake holds 60 commits, and every tenth one matches a filter.

import { expect, test } from "bun:test";
import { createHistoryView } from "../../src/frontend/state/history-view";
import { printOrigin } from "../origin";
import { createFake, indexOf, oid, TARGET } from "./history-fake";

printOrigin("../../src/frontend/state/history-view.ts", import.meta.dir);

const SEEDS = 180;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
function random(seed: number) {
  let n = seed * 7919 + 13;
  const next = () => (n = (n * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 5; i++) next();
  return next;
}

/** One sequence. It gives the broken rules, each with the sequence. */
async function run(seed: number): Promise<string[]> {
  const next = random(seed);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
  const fake = createFake({ total: 60, loaded: seed % 2 === 0 ? 15 : 60, matches: (i) => i % 10 === 0 });
  let pending = 0;
  const slow = <A extends unknown[], R>(call: (...args: A) => Promise<R>) => async (...args: A) => {
    pending++;
    const result = await call(...args);
    // A page read stays open longer, so filters start during it.
    await wait(next() * ((args[1] as { text?: string } | undefined)?.text === "rows" ? 30 : 8));
    pending--;
    return result;
  };
  const { openHistory, loadHistory, readHistoryRows, searchHistory } = fake.bridge;
  const view = createHistoryView({ ...fake.bridge, openHistory: slow(openHistory), loadHistory: slow(loadHistory), readHistoryRows: slow(readHistoryRows), searchHistory: slow(searchHistory) }, TARGET);
  // The list demands its first window after each change, as `HistoryList` does.
  let shown = "";
  view.subscribe(() => {
    const { view: opened, load, search } = view.getState();
    const now = JSON.stringify([opened?.viewId, load === null, search?.state, search?.searchId, search?.mode, view.listRows()]);
    if (now === shown) return;
    shown = now;
    queueMicrotask(() => view.demand(0, 12, false, 12));
  });
  await view.open("all", false);
  const log: string[] = [];
  const broken: string[] = [];
  const rule = (name: string, holds: boolean) => void (holds || broken.push(`${name}: seed ${seed}: ${log.join(", ")}`));
  // The box and the rows render again only when the view tells it.
  let box = view.filterText();
  view.subscribe(() => {
    box = view.filterText();
    for (let i = 0; i < 13; i++) {
      const row = view.row(i);
      rule("each row belongs to the shown list", row === undefined || indexOf(row.oid) === (view.filterMode() ? i * 10 : i));
    }
  });
  let draft = "";
  // The newest selection action. `selects` is true after a click that found its commit.
  let action = 0;
  let selects = false;
  let open = 0;
  const live = () => {
    const search = view.getState().search;
    return search?.state === "running" || search?.state === "finished" ? search : null;
  };
  const go = () => {
    const target = Math.floor(next() * 50);
    log.push(`go ${target}`);
    const mine = ++action;
    open++;
    void view.goToOid(oid(target)).then((result) => {
      open--;
      if (mine !== action) return;
      selects = result === "found";
      rule("a click ends with a selected row or a notice", selects || view.getState().notice !== null);
    });
  };
  const actions: Record<string, () => unknown> = {
    type: () => view.editText((draft = pick(["Commit", "Com", "x y"]))),
    enter: () => view.search(view.filterText(), next() < 0.8 ? "filter" : "highlight"),
    escape: () => view.editText((draft = "")),
    cancel: () => view.cancelSearch(),
    refresh: () => view.refresh(),
    scope: () => view.setScope(view.getState().scope === "all" ? "current" : "all"),
    paths: () => view.setPaths(["a"]),
    clearPaths: () => view.clearPaths(),
    mode: () => view.setMode(pick(["filter", "highlight"])),
    match: () => (action++, view.match("next")),
    end: () => (action++, view.end()),
    index: () => (action++, (selects = false), view.select("index", null)),
  };
  const steps = 3 + Math.floor(next() * 6);
  for (let i = 0; i <= steps; i++) {
    const name = i === steps && seed % 3 === 0 ? "go" : pick([...Object.keys(actions), "go"]);
    if (name === "go") go();
    else {
      log.push(name);
      void actions[name]!();
    }
    rule("the box shows the text of the view", box === view.filterText());
    rule("the box shows the draft or the applied filter", box === draft || (draft === "" && box === (live()?.text ?? "")));
    if (next() < 0.6) await wait(next() * 25);
  }
  const busy = () => view.getState().opening || view.getState().load !== null || live()?.state === "running" || open > 0 || pending > 0;
  for (let quiet = 0, tries = 0; quiet < 6 && tries < 400; tries++, quiet = busy() ? 0 : quiet + 1) await wait(10);
  const state = view.getState();
  const at = view.selectedIndex();
  const search = live();
  const sent = fake.of("searchHistory").at(-1);
  rule("each action ends", !busy());
  const known = view.filterMode() ? search!.matches : state.complete ? 60 : state.viewRows;
  rule("the list shows the rows that it knows", known > 0 && view.listRows() === known && view.row(0) !== undefined);
  rule("the selected row holds the selected commit", at === null || indexOf(state.selection!.id) === (view.filterMode() ? at * 10 : at));
  rule("the commit of a click keeps a selected row", !selects || at !== null);
  rule("the notice speaks of the shown list", state.notice?.kind !== "missing" || view.filterMode() || state.scope !== "all");
  rule("the notice of a running search ends with it", state.notice?.kind !== "running");
  rule("the box shows the applied text", box === draft || (search !== null && box === search.text));
  rule("the service got the applied filter", search === null || ((sent?.text ?? "") === search.text && ((sent?.paths as string[] | undefined)?.length ?? 0) === state.filterPaths.length));
  view.close();
  return broken;
}

test("random sequences keep the rules of the filter box, the selection, and the clicks", async () => {
  const broken: string[] = [];
  for (let first = 1; first <= SEEDS; first += 60) broken.push(...(await Promise.all(Array.from({ length: Math.min(60, SEEDS - first + 1) }, (_, i) => run(first + i)))).flat());
  expect(broken.sort((a, b) => a.length - b.length).slice(0, 5)).toEqual([]);
}, 60_000);
