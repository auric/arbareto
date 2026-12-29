// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 019 T028: the `history-view.ts` store rules of plan.md D3, D4, D8, and D9, data-model §1, §3, and §6, spec FR-013, FR-014, FR-020 to FR-026, FR-043, FR-050 to FR-054.
// The rows come from the T038 fake bridge. Row i is commit `oid(i)`. An OID at or above `total` is in no list.

import { describe, expect, test } from "bun:test";
import { printOrigin } from "../origin";
import type { BridgeResponse } from "../../src/frontend/bridge";
import { createHistoryView, dateBounds, localDayEnd, localDayStart, type HistoryView } from "../../src/frontend/state/history-view";
import { createFake, oid, TARGET, type FakeOptions } from "./history-fake";

printOrigin("../../src/frontend/state/history-view.ts", import.meta.dir);
printOrigin("../../src/frontend/state/navigation.ts", import.meta.dir);

const settle = async () => {
  for (let i = 0; i < 40; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};
const MAIN = "refs/heads/main";
const TOPIC = "refs/heads/topic";

async function opened(options: Partial<FakeOptions> = {}) {
  const fake = createFake({ total: 10, loaded: 10, ...options });
  const view = createHistoryView(fake.bridge, TARGET);
  await view.open("all", false);
  await settle();
  return { fake, view };
}
const entries = (view: HistoryView) => view.getState().navigation.entries.map((e) => [e.oid, e.step] as const);
const position = (view: HistoryView) => view.getState().navigation.position;
const selected = (view: HistoryView) => view.getState().selection?.id ?? null;
const hex = (n: number) => n.toString(16);

describe("selection source (FR-021, plan.md D4)", () => {
  test("a repository open selects nothing and adds no entry", async () => {
    const { view } = await opened();
    expect(selected(view)).toBeNull();
    expect(entries(view)).toEqual([]);
    expect(position(view)).toBe(-1);
  });

  test("a user selection adds an entry, and a step selection replaces only a step entry", async () => {
    const { view } = await opened();
    view.select(oid(2), 2);
    view.select(oid(3), 3, undefined, false, "step");
    view.select(oid(4), 4, undefined, false, "step");
    expect(entries(view)).toEqual([
      [oid(2), false],
      [oid(4), true],
    ]);
    view.select(oid(4), 4);
    expect(entries(view)).toHaveLength(2);
  });

  test("the Working directory and Index rows add no entry (FR-020)", async () => {
    const { view } = await opened();
    view.select("working-directory", null);
    view.select("index", null);
    expect(entries(view)).toEqual([]);
  });

  test("the Refresh keep and the kept selection of a scope switch add no entry", async () => {
    const { view } = await opened();
    view.select(oid(5), 5);
    await view.refresh();
    await settle();
    expect(selected(view)).toBe(oid(5));
    await view.setScope("current");
    await settle();
    expect(selected(view)).toBe(oid(5));
    expect(entries(view)).toEqual([[oid(5), false]]);
  });

  test("the Refresh fallback adds no entry", async () => {
    const { view } = await opened({ total: 1000, loaded: 10, loadResponse: (need) => ("oid" in need ? { requestId: "r", state: "succeeded", result: { rows: 10, complete: true } } : null) });
    view.select(oid(500), 500);
    await view.refresh();
    await settle();
    expect(selected(view)).toBe(oid(0));
    expect(entries(view)).toEqual([[oid(500), false]]);
  });

  test("the FR-042 mode-switch move adds no entry", async () => {
    const { view } = await opened({ matches: (i) => i % 2 === 0 });
    view.select(oid(3), 3);
    await view.search("Commit", "highlight");
    await settle();
    await view.setMode("filter");
    await settle();
    expect(selected(view)).toBe(oid(4));
    expect(entries(view)).toEqual([[oid(3), false]]);
  });

  test("Back and Forward move the position and add no entry", async () => {
    const { view } = await opened();
    view.select(oid(1), 1);
    view.select(oid(2), 2);
    expect(await view.back()).toBe("found");
    expect(selected(view)).toBe(oid(1));
    expect(position(view)).toBe(0);
    expect(await view.forward()).toBe("found");
    expect(selected(view)).toBe(oid(2));
    expect(entries(view)).toHaveLength(2);
    expect(await view.forward()).toBeNull();
  });
});

describe("Go to commit (FR-013, FR-014, plan.md D3)", () => {
  test("a resolved commit in the list is selected and adds an entry", async () => {
    const { fake, view } = await opened();
    expect(await view.resolve(hex(7))).toEqual({ state: "resolved", oid: oid(7) });
    expect(fake.of("resolveRevision")).toEqual([{ text: hex(7) }]);
    expect(await view.goToOid(oid(7))).toBe("found");
    expect(selected(view)).toBe(oid(7));
    expect(entries(view)).toEqual([[oid(7), false]]);
    expect(view.getState().notice).toBeNull();
  });

  test("the text goes to Git unchanged, and a refusal keeps its code (FR-012)", async () => {
    const { fake, view } = await opened();
    expect(await view.resolve(" main ")).toEqual({ state: "refused", code: "REVISION_NOT_RESOLVED", reason: undefined });
    expect(fake.of("resolveRevision")).toEqual([{ text: " main " }]);
    expect(selected(view)).toBeNull();
  });

  test("a commit that the full list has not loaded is loaded and selected", async () => {
    const { fake, view } = await opened({ total: 1000, loaded: 10 });
    expect(await view.goToOid(oid(500))).toBe("found");
    expect(fake.of("loadHistory").at(-1)).toEqual({ viewId: view.getState().view!.viewId, need: { oid: oid(500) } });
    expect(selected(view)).toBe(oid(500));
  });

  test("a commit that the shown list does not hold keeps the selection and shows the notice without causes in all branches", async () => {
    const { view } = await opened();
    view.select(oid(2), 2);
    expect(await view.goToOid(oid(50))).toBe("none");
    expect(selected(view)).toBe(oid(2));
    expect(view.getState().notice).toEqual({ kind: "missing", oid: oid(50), causes: [], limit: false });
    expect(entries(view)).toEqual([[oid(2), false]]);
    view.select(oid(3), 3);
    expect(view.getState().notice).toBeNull();
  });

  test("a view that stopped at its commit bound gives the limit notice", async () => {
    const limited: BridgeResponse = { requestId: "r", state: "limited", code: "OUTPUT_LIMIT", result: { rows: 10, complete: false, reason: "HISTORY_VIEW_COMMITS" } };
    const { view } = await opened({ total: 1000, loaded: 10, loadResponse: (need) => ("oid" in need ? limited : null) });
    view.select(oid(2), 2);
    expect(await view.goToOid(oid(500))).toBe("unknown");
    expect(view.getState().notice).toEqual({ kind: "missing", oid: oid(500), causes: [], limit: true });
    expect(selected(view)).toBe(oid(2));
  });

  test("the causes follow the view options: scope, first parent, and filter (FR-014)", async () => {
    const { view } = await opened({ matches: (i) => i % 2 === 0 });
    await view.setScope("current");
    await settle();
    expect(await view.goToOid(oid(50))).toBe("none");
    expect(view.getState().notice).toMatchObject({ causes: ["scope"] });
    await view.setFirstParent(true);
    await settle();
    expect(await view.goToOid(oid(50))).toBe("none");
    expect(view.getState().notice).toMatchObject({ causes: ["scope", "firstParent"] });
    await view.search("Commit", "filter");
    await settle();
    expect(await view.goToOid(oid(3))).toBe("none");
    expect(view.getState().notice).toMatchObject({ oid: oid(3), causes: ["scope", "firstParent", "filter"] });
  });

  test("the selected scope is a scope cause", async () => {
    const { view } = await opened();
    await view.setRefs([TOPIC]);
    expect(await view.goToOid(oid(50))).toBe("none");
    expect(view.getState().notice).toMatchObject({ causes: ["scope"] });
  });

  test("Show all branches and Show all parents reopen the view, then run Go to again", async () => {
    const { fake, view } = await opened({ total: 1000, loaded: 10 });
    await view.setRefs([TOPIC]);
    await view.setFirstParent(true);
    await settle();
    expect(await view.goToOid(oid(5000))).toBe("none");
    expect(view.getState().notice).toMatchObject({ oid: oid(5000), causes: ["scope", "firstParent"] });
    fake.setTotal(6000);
    expect(await view.applyNotice("firstParent")).toBe("found");
    expect(fake.of("openHistory").at(-1)).toEqual({ scope: "selected", refs: [TOPIC] });
    expect(selected(view)).toBe(oid(5000));
    expect(await view.goToOid(oid(9000))).toBe("none");
    expect(view.getState().notice).toMatchObject({ oid: oid(9000), causes: ["scope"] });
    fake.setTotal(10000);
    expect(await view.applyNotice("scope")).toBe("found");
    expect(fake.of("openHistory").at(-1)).toEqual({ scope: "all" });
    expect(selected(view)).toBe(oid(9000));
    expect(entries(view)).toEqual([
      [oid(5000), false],
      [oid(9000), false],
    ]);
  });

  test("highlight mode is no filter cause", async () => {
    const { view } = await opened({ matches: (i) => i % 2 === 0 });
    await view.search("Commit", "highlight");
    await settle();
    expect(await view.goToOid(oid(50))).toBe("none");
    expect(view.getState().notice).toMatchObject({ causes: [] });
  });

  test("filter mode with a running search that has not reached the commit gives the running notice", async () => {
    const { view } = await opened({ total: 100, loaded: 10, matches: (i) => i % 2 === 0, hold: { search: true } });
    void view.search("Commit", "filter");
    await settle();
    expect(view.getState().search?.state).toBe("running");
    void view.goToOid(oid(50));
    await settle();
    expect(view.getState().notice).toEqual({ kind: "running" });
  });

  test("Clear filter applies the change and runs Go to again with the same commit", async () => {
    const { fake, view } = await opened({ matches: (i) => i % 2 === 0 });
    await view.search("Commit", "filter");
    await settle();
    expect(await view.goToOid(oid(3))).toBe("none");
    const searches = fake.of("searchHistory").length;
    expect(await view.applyNotice("filter")).toBe("found");
    expect(view.getState().search).toBeNull();
    expect(selected(view)).toBe(oid(3));
    expect(fake.of("searchHistory")).toHaveLength(searches);
    expect(await view.applyNotice("scope")).toBeNull();
  });

  // Default chosen 2026-12-14 at the merge of features 014 and 019.
  test("Clear filter also clears the feature 014 path filter, so Go to shows the commit", async () => {
    const { fake, view } = await opened({ matches: (i) => i % 2 === 0 });
    await view.setPaths(["src/a.ts"]);
    await settle();
    expect(await view.goToOid(oid(3))).toBe("none");
    expect(view.getState().notice).toMatchObject({ oid: oid(3), causes: ["filter"] });
    const searches = fake.of("searchHistory").length;
    expect(await view.applyNotice("filter")).toBe("found");
    expect(view.getState().filterPaths).toEqual([]);
    expect(view.getState().search).toBeNull();
    expect(selected(view)).toBe(oid(3));
    expect(fake.of("searchHistory")).toHaveLength(searches);
  });

  test("a stale view refuses Go to with its code and sends no request", async () => {
    const { fake, view } = await opened();
    view.select(oid(2), 2);
    view.markStale("HISTORY_CHANGED");
    expect(await view.resolve(hex(7))).toEqual({ state: "refused", code: "HISTORY_CHANGED", reason: undefined });
    expect(await view.goToOid(oid(7))).toBeNull();
    expect(fake.of("resolveRevision")).toEqual([]);
    expect(selected(view)).toBe(oid(2));
  });
});

describe("the newest selection action wins (T050, T057)", () => {
  for (const mode of ["full", "filter"] as const)
    test(`a selection during the last read of End in the ${mode} list wins`, async () => {
      const { view } = await opened({ matches: () => true });
      if (mode === "filter") await view.search("Commit", "filter");
      await settle();
      const end = view.end();
      view.select(oid(3), 3, undefined, false, "step");
      await end;
      await settle();
      expect(selected(view)).toBe(oid(3));
      await view.end();
      expect(selected(view)).toBe(oid(9));
    });

  test("a selection during the End load wins, the load goes on, and a second End during that load selects the last row", async () => {
    const { fake, view } = await opened({ total: 1000, hold: { load: true } });
    void view.end();
    await settle();
    view.select(oid(3), 3, undefined, false, "step");
    fake.release();
    await settle();
    expect(selected(view)).toBe(oid(3));
    expect(view.getState().complete).toBe(true);

    const again = await opened({ total: 1000, hold: { load: true } });
    void again.view.end();
    await settle();
    again.view.select(oid(3), 3, undefined, false, "step");
    void again.view.end();
    await settle();
    expect(again.fake.of("loadHistory")).toHaveLength(1);
    again.fake.release();
    await settle();
    expect(selected(again.view)).toBe(oid(999));
  });

  // Rows 0, 2, 4, 6, and 8 match. In the filter list, row k is commit 2k.
  for (const mode of ["highlight", "filter"] as const)
    describe(`Next and Previous match in the ${mode === "filter" ? "filter" : "full"} list`, () => {
      const index = (i: number) => (mode === "filter" ? i / 2 : i);
      async function searched() {
        const o = await opened({ matches: (i) => i % 2 === 0 });
        await o.view.search("Commit", mode);
        await settle();
        o.view.select(oid(2), index(2));
        return o;
      }

      test("a click during the match read wins, and the match that ends later changes nothing", async () => {
        const { fake, view } = await searched();
        const read = fake.bridge.readHistoryRows;
        let release = () => {};
        const held = new Promise<void>((resolve) => (release = resolve));
        fake.bridge.readHistoryRows = async (target, payload) => (await held, read(target, payload));
        const match = view.match("next");
        await settle();
        view.select(oid(8), index(8));
        release();
        await match;
        await settle();
        expect(selected(view)).toBe(oid(8));
        expect(view.getState()).toMatchObject({ waiting: false, matchEnd: null });
      });

      test("two fast match keys move twice, and a match wins over an earlier End", async () => {
        const { view } = await searched();
        await Promise.all([view.match("next"), view.match("next")]);
        expect(selected(view)).toBe(oid(6));
        await Promise.all([view.match("previous"), view.match("previous")]);
        expect(selected(view)).toBe(oid(2));
        await Promise.all([view.end(), view.match("next")]);
        await settle();
        expect(selected(view)).toBe(oid(4));
      });
    });

  /** The entries `first`, `second`, and row 1 in a view that holds 10 rows again. */
  async function twoTargets(first: number, second: number) {
    const o = await opened({ total: 5000, hold: { load: true } });
    for (const i of [first, second, 1]) o.view.select(oid(i), i);
    return o;
  }

  test("two fast Back moves: a first target that ends after the second does not win", async () => {
    const { fake, view } = await twoTargets(2, 4000);
    const first = view.back();
    await settle();
    expect(fake.held()).toBe(1);
    const second = view.back();
    await settle();
    fake.release();
    expect([await first, await second]).toEqual([null, "found"]);
    await settle();
    expect(position(view)).toBe(0);
    expect(selected(view)).toBe(oid(2));
  });

  test("two fast Back moves that both need a load select the second target", async () => {
    const { fake, view } = await twoTargets(4000, 500);
    void view.back();
    await settle();
    const second = view.back();
    await settle();
    // The second move waits for the running load. Its own load starts after it.
    expect(fake.of("loadHistory")).toHaveLength(1);
    fake.release();
    await settle();
    expect(fake.of("loadHistory")).toHaveLength(2);
    fake.release();
    expect(await second).toBe("found");
    expect(position(view)).toBe(0);
    expect(selected(view)).toBe(oid(4000));
  });

  for (const [first, second] of [
    ["Back", "Refresh"],
    ["Refresh", "Back"],
  ] as const)
    for (const order of ["load first", "open first"] as const)
      test(`${first}, then ${second} during its load (${order}): the target of Back is selected in the new view (track 41)`, async () => {
        const { fake, view } = await twoTargets(4000, 2);
        view.select(oid(4000), 4000);
        view.select(oid(1), 1);
        const open = fake.bridge.openHistory;
        const opens: (() => void)[] = [];
        fake.bridge.openHistory = async (...args) => (await new Promise<void>((resolve) => opens.push(resolve)), open(...args));
        let back: ReturnType<HistoryView["back"]>;
        const run = { Back: () => void (back = view.back()), Refresh: () => void view.refresh() };
        run[first]();
        await settle();
        run[second]();
        await settle();
        const steps = [() => fake.release(), () => opens.shift()?.()];
        for (const step of order === "load first" ? steps : steps.toReversed()) {
          step();
          await settle();
        }
        for (let i = 0; i < 10 && fake.held() > 0; i++) {
          fake.release();
          await settle();
        }
        expect(await back!).toBe("found");
        expect(selected(view)).toBe(oid(4000));
        expect(view.getState().selectedIn).toBe(view.getState().view!.viewId);
        expect(entries(view)[position(view)]![0]).toBe(oid(4000));
      });

  test("a selection during the first read of Back wins", async () => {
    const { view } = await opened();
    for (const i of [1, 2]) view.select(oid(i), i);
    const back = view.back();
    view.select(oid(5), 5);
    expect(await back).toBeNull();
    expect(selected(view)).toBe(oid(5));
  });

  test("a selection during a Back load wins, and Cancel of the load ends a waiting move", async () => {
    const { fake, view } = await twoTargets(4000, 500);
    void view.back();
    await settle();
    view.select(oid(3), 3);
    fake.release();
    await settle();
    expect(selected(view)).toBe(oid(3));

    const other = await twoTargets(4000, 500);
    void other.view.back();
    await settle();
    const second = other.view.back();
    await settle();
    other.view.stopLoad();
    expect(await second).toBe("unknown");
    expect(other.fake.of("loadHistory")).toHaveLength(1);
    expect(selected(other.view)).toBe(oid(1));
  });
});

describe("one turn rule for each action that selects after a read (review of T050 and T057)", () => {
  /** Holds each call of one bridge operation that passes `when`, until the returned release runs. */
  function hold(fake: ReturnType<typeof createFake>, operation: "readHistoryRows" | "openHistory" | "resolveRevision", when: (payload: never) => boolean = () => true) {
    const bridge = fake.bridge as unknown as Record<string, (target: unknown, payload: never, onProgress: unknown) => Promise<unknown>>;
    const call = bridge[operation]!;
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    bridge[operation] = async (target, payload, onProgress) => {
      if (when(payload)) await held;
      return call(target, payload, onProgress);
    };
    return release;
  }

  test("a later action ends the waiting state of a match, also when it finds no earlier match", async () => {
    const { view } = await opened({ total: 100, loaded: 10, matches: (i) => i === 50, hold: { search: true } });
    view.select(oid(5), 5);
    void view.search("Commit", "highlight");
    await settle();
    void view.match("next");
    await settle();
    expect(view.getState().waiting).toBe(true);
    view.select(oid(0), 0);
    expect(view.getState().waiting).toBe(false);
    await view.match("previous");
    expect(view.getState()).toMatchObject({ waiting: false, matchEnd: "first" });
  });

  test("a repository open ends a running Back: no notice and no selection in the new repository", async () => {
    const { fake, view } = await opened({ total: 1000, loaded: 10, hold: { load: true } });
    for (const i of [2000, 1]) view.select(oid(i), i);
    const back = view.back();
    await settle();
    expect(fake.held()).toBe(1);
    fake.setTotal(10);
    await view.open("all", false);
    // The old load ends after the new view is complete.
    fake.release();
    expect(await back).toBeNull();
    await settle();
    expect(view.getState()).toMatchObject({ notice: null, selection: null });
  });

  test("a repository open or close ends a running resolve, and a later selection does too", async () => {
    for (const later of [(v: HistoryView) => v.open("all", false), async (v: HistoryView) => v.close(), async (v: HistoryView) => v.select(oid(4), 4)]) {
      const { fake, view } = await opened();
      const release = hold(fake, "resolveRevision");
      const outcome = view.resolve(hex(7));
      await later(view);
      release();
      expect(await outcome).toEqual({ state: "canceled" });
    }
  });

  test("a click during the last row read of a find wins", async () => {
    const { fake, view } = await opened();
    view.demand(0, 9, false, 9);
    await settle();
    const release = hold(fake, "readHistoryRows", (p: { text: string }) => p.text === "none");
    const found = view.find("commit 7", 0);
    await settle();
    expect(fake.of("findHistoryRow")).toHaveLength(1);
    view.select(oid(3), 3);
    release();
    expect(await found).toEqual({ state: "canceled" });
    expect(selected(view)).toBe(oid(3));
  });

  test("a click during the open of a notice action wins", async () => {
    const { fake, view } = await opened();
    await view.setFirstParent(true);
    await view.goToOid(oid(50));
    expect(view.getState().notice).toMatchObject({ causes: ["firstParent"] });
    fake.setTotal(100);
    fake.setLoaded(100);
    const release = hold(fake, "openHistory");
    const action = view.applyNotice("firstParent");
    await settle();
    view.select(oid(3), 3);
    release();
    expect(await action).toBeNull();
    await settle();
    expect(selected(view)).toBe(oid(3));
  });

  test("a click during the fallback reads of a Refresh wins", async () => {
    const { fake, view } = await opened();
    view.select(oid(50), 50);
    const release = hold(fake, "readHistoryRows", (p: { at: { oid?: string } }) => p.at.oid === oid(0));
    const refresh = view.refresh();
    await settle();
    view.select(oid(3), 3);
    release();
    await refresh;
    expect(selected(view)).toBe(oid(3));
  });

  for (const [name, act] of [
    ["a find without a match", async (v: HistoryView) => expect(await v.find("no such commit", 0)).toMatchObject({ state: "none" })],
    ["a Go to with a bad name", async (v: HistoryView) => expect(await v.resolve("no-such-ref")).toMatchObject({ state: "refused" })],
  ] as const)
    test(`${name} during the fallback reads of a Refresh keeps the fallback`, async () => {
      const { fake, view } = await opened();
      view.select(oid(50), 50);
      const release = hold(fake, "readHistoryRows", (p: { at: { oid?: string } }) => p.at.oid === oid(0));
      const refresh = view.refresh();
      await settle();
      await act(view);
      expect(selected(view)).toBe(oid(50));
      release();
      await refresh;
      expect(selected(view)).toBe(oid(0));
    });

  test("End during a Go to load waits for it, and then selects the last row", async () => {
    const { fake, view } = await opened({ total: 5000, loaded: 10, hold: { load: true } });
    const go = view.goToOid(oid(500));
    await settle();
    const end = view.end();
    await settle();
    expect(fake.of("loadHistory")).toHaveLength(1);
    fake.release();
    expect(await go).toBeNull();
    await settle();
    expect(fake.of("loadHistory").map((c) => c.need)).toEqual([{ oid: oid(500) }, { end: true }]);
    fake.release();
    await end;
    expect(selected(view)).toBe(oid(4999));
  });

  for (const [name, start] of [["End", (v: HistoryView) => v.end()], ["Go to", (v: HistoryView) => v.goToOid(oid(4000))]] as const)
    for (const next of ["open", "close"] as const)
      test(`${name} that waits for a canceled scroll load starts nothing after a repository ${next}`, async () => {
        const { fake, view } = await opened({ total: 5000, loaded: 200, hold: { load: true } });
        view.demand(0, 199, true, 199);
        await settle();
        expect(view.getState().load?.kind).toBe("scroll");
        // The cancel reaches the bridge, and its answer comes after the switch.
        const answer = fake.bridge.cancel;
        fake.bridge.cancel = async () => ({ requestId: "r", state: "succeeded", result: {} });
        const action = start(view);
        await settle();
        fake.bridge.cancel = answer;
        if (next === "open") await view.open("all", false);
        else view.close();
        fake.release();
        await action;
        await settle();
        expect(fake.of("loadHistory")).toHaveLength(1);
        expect(view.getState()).toMatchObject({ load: null, selection: null, notice: null });
      });
});

describe("Back and Forward targets (FR-024, FR-025)", () => {
  test("a target that the shown list does not hold moves the position, keeps the selection, and shows the notice", async () => {
    const { view } = await opened({ matches: (i) => i % 2 === 0 });
    view.select(oid(1), 1);
    view.select(oid(2), 2);
    await view.search("Commit", "filter");
    await settle();
    expect(selected(view)).toBe(oid(2));
    expect(await view.back()).toBe("none");
    expect(position(view)).toBe(0);
    expect(selected(view)).toBe(oid(2));
    expect(view.getState().notice).toEqual({ kind: "missing", oid: oid(1), causes: ["filter"], limit: false });
  });

  test("a target that the full list has not loaded is loaded", async () => {
    const { fake, view } = await opened({ total: 1000, loaded: 10 });
    await view.goToOid(oid(500));
    view.select(oid(1), 1);
    await view.refresh();
    await settle();
    fake.setLoaded(10);
    expect(await view.back()).toBe("found");
    expect(selected(view)).toBe(oid(500));
    expect(fake.of("loadHistory").at(-1)).toEqual({ viewId: view.getState().view!.viewId, need: { oid: oid(500) } });
  });

  test("a target beyond the view limit gives the limit notice", async () => {
    let limit = false;
    const limited: BridgeResponse = { requestId: "r", state: "limited", code: "OUTPUT_LIMIT", result: { rows: 10, complete: false, reason: "HISTORY_VIEW_COMMITS" } };
    const { view } = await opened({ total: 1000, loaded: 10, loadResponse: (need) => (limit && "oid" in need ? limited : null) });
    await view.goToOid(oid(500));
    view.select(oid(1), 1);
    limit = true;
    await view.refresh();
    await settle();
    expect(await view.back()).toBe("unknown");
    expect(position(view)).toBe(0);
    expect(selected(view)).toBe(oid(1));
    expect(view.getState().notice).toEqual({ kind: "missing", oid: oid(500), causes: [], limit: true });
  });

  test("a Refresh whose keep load ends at the limit before the kept commit selects the checkout commit", async () => {
    let limit = false;
    const limited: BridgeResponse = { requestId: "r", state: "limited", code: "OUTPUT_LIMIT", result: { rows: 10, complete: false, reason: "HISTORY_VIEW_COMMITS" } };
    const { view } = await opened({ total: 1000, loaded: 10, loadResponse: (need) => (limit && "oid" in need ? limited : null) });
    await view.goToOid(oid(500));
    expect(selected(view)).toBe(oid(500));
    limit = true;
    await view.refresh();
    await settle();
    expect(view.getState().limit).not.toBeNull();
    expect(selected(view)).toBe(oid(0));
  });

  test("a stale view selects nothing and keeps the position", async () => {
    const { view } = await opened();
    view.select(oid(1), 1);
    view.select(oid(2), 2);
    view.markStale();
    expect(await view.back()).toBeNull();
    expect(position(view)).toBe(1);
    expect(selected(view)).toBe(oid(2));
  });
});

describe("date fields (FR-033, plan.md D7, data-model §2)", () => {
  test("the bounds are local whole days, and a start before the epoch becomes 0", () => {
    expect(dateBounds("2026-11-01", "2026-11-02")).toEqual({ since: new Date(2026, 10, 1).getTime() / 1000, until: new Date(2026, 10, 2, 23, 59, 59).getTime() / 1000 });
    expect(dateBounds("1970-01-01")).toEqual({ since: Math.max(0, localDayStart(1970, 1, 1)) });
    expect(dateBounds(undefined, "2026-11-02")).toEqual({ until: localDayEnd(2026, 11, 2) });
  });

  test("a start after the end, an invalid day, and a day outside the range refuse", () => {
    expect(dateBounds("2026-11-03", "2026-11-02")).toEqual({ refused: "order" });
    expect(dateBounds("2026-02-30")).toEqual({ refused: "range" });
    expect(dateBounds("1969-12-31")).toEqual({ refused: "range" });
    expect(dateBounds(undefined, "10000-01-01")).toEqual({ refused: "range" });
  });

  test("a refused date starts no search", async () => {
    const { fake, view } = await opened();
    await view.search("", "filter", { from: "2026-11-03", to: "2026-11-02" });
    expect(view.getState().search).toMatchObject({ state: "refused", code: "UNSUPPORTED_FILTER_TEXT", reason: "date-range" });
    expect(fake.of("searchHistory")).toEqual([]);
  });
});

describe("view options (FR-026, FR-043, FR-050 to FR-054, data-model §1)", () => {
  test("the selected scope transitions send the refs in the order of the user", async () => {
    const { fake, view } = await opened();
    await view.setRefs([TOPIC]);
    await view.setRefs([TOPIC, MAIN]);
    await view.setRefs([TOPIC, MAIN]);
    await view.setRefs([MAIN]);
    await view.setRefs([]);
    await view.setRefs([]);
    expect(fake.of("openHistory")).toEqual([{ scope: "all" }, { scope: "selected", refs: [TOPIC] }, { scope: "selected", refs: [TOPIC, MAIN] }, { scope: "selected", refs: [MAIN] }, { scope: "all" }]);
    expect(view.getState()).toMatchObject({ scope: "all", refs: [] });
  });

  test("Current branch only stays unchecked in the selected scope, and checking it selects the current scope (FR-054)", async () => {
    const { fake, view } = await opened();
    await view.setRefs([TOPIC]);
    expect(view.getState().scope === "current").toBe(false);
    await view.setScope("current");
    expect(fake.of("openHistory").at(-1)).toEqual({ scope: "current" });
    expect(view.getState()).toMatchObject({ scope: "current", refs: [] });
  });

  test("a first-parent switch keeps the selection and runs the search again", async () => {
    const { fake, view } = await opened({ matches: () => true });
    view.select(oid(4), 4);
    await view.search("Commit", "highlight");
    await settle();
    const searches = fake.of("searchHistory").length;
    await view.setFirstParent(true);
    await settle();
    expect(fake.of("openHistory").at(-1)).toEqual({ scope: "all", firstParent: true });
    expect(fake.of("searchHistory")).toHaveLength(searches + 1);
    expect(selected(view)).toBe(oid(4));
    await view.setRefs([MAIN]);
    expect(fake.of("openHistory").at(-1)).toEqual({ scope: "selected", refs: [MAIN], firstParent: true });
  });

  test("the filter fields stay through Refresh, a scope switch, and a first-parent switch", async () => {
    const { fake, view } = await opened({ matches: () => true });
    await view.search("Commit", "filter", { author: "Ada", committer: "" });
    await settle();
    await view.refresh();
    await settle();
    await view.setScope("current");
    await settle();
    await view.setFirstParent(true);
    await settle();
    const viewIds = fake.of("openHistory").length;
    expect(viewIds).toBe(4);
    expect(fake.of("searchHistory").map((p) => [p.text, p.author, "committer" in p])).toEqual([
      ["Commit", "Ada", false],
      ["Commit", "Ada", false],
      ["Commit", "Ada", false],
      ["Commit", "Ada", false],
    ]);
    expect(view.getState().search?.fields).toEqual({ author: "Ada" });
  });

  test("the navigation list stays through view switches and clears on a repository open and close (FR-026)", async () => {
    const { view } = await opened({ matches: () => true });
    view.select(oid(1), 1);
    view.select(oid(2), 2);
    await view.refresh();
    await view.setScope("current");
    await view.setFirstParent(true);
    await view.setRefs([MAIN]);
    await view.search("Commit", "filter");
    await view.clearSearch();
    await settle();
    expect(entries(view)).toEqual([
      [oid(1), false],
      [oid(2), false],
    ]);
    await view.open("all", false);
    await settle();
    expect(entries(view)).toEqual([]);
    view.select(oid(3), 3);
    view.close();
    expect(view.getState().navigation).toEqual({ entries: [], position: -1 });
  });
});
