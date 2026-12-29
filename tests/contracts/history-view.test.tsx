// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// tasks.md T144 and T049: the feature 001 history list rules on the feature 002 list (plan.md "History graph design", "Keyboard and focus").
// The rows come from `readHistoryRows` through the T038 fake bridge.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import type { WorkspaceSnapshot } from "../../src/contracts/envelope";
import type { BridgeResponse } from "../../src/frontend/bridge";
import { createFake, oid, stubLayout, stubListWidth, TARGET, viewIdOf, type FakeOptions } from "./history-fake";
import { hoverTooltip } from "./sync-fake";

printOrigin("../../src/frontend/history/HistoryList.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/HistoryView.tsx", import.meta.dir);
printOrigin("../../src/frontend/state/history-view.ts", import.meta.dir);
printOrigin("../../src/frontend/state/requests.ts", import.meta.dir);
// `HistoryList.tsx` loads Base UI. Base UI must first evaluate with a DOM (tests/dom.ts).
registerDom();
const { createRoot } = await import("react-dom/client");
const { HistoryList, fitChips } = await import("../../src/frontend/history/HistoryList");
const { WORKING_ROW, INDEX_ROW } = await import("../../src/frontend/history/HistoryView");
const { createHistoryView } = await import("../../src/frontend/state/history-view");
const { createRequests } = await import("../../src/frontend/state/requests");

let restore: () => void = () => {};
beforeAll(() => void (restore = stubLayout(800)));
afterAll(() => restore());

const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
});
async function show(node: ReactNode): Promise<HTMLElement> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(node));
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  return host;
}
const settle = () =>
  act(async () => {
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
const text = (host: Element) => (host.textContent ?? "").replace(/\s+/g, " ").trim();
const options = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>('[role="option"]')];
// The commit rows, after the Working directory and Index options.
const commits = (host: HTMLElement) => options(host).filter((o) => Number(o.dataset.item) >= 2 && !o.hasAttribute("data-more"));
const short = (n: number) => oid(n).slice(0, 12);
const UTC = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" });
type Entry = { category: "unstaged" | "untracked" | "staged" | "conflicted" };

async function mount(options: Partial<FakeOptions> = {}, { entries = [] as Entry[] | null, dateFormat = UTC } = {}) {
  const fake = createFake({ total: 3, loaded: 3, ...options });
  const view = createHistoryView(fake.bridge, TARGET);
  const selected: string[] = [];
  const host = await show(<HistoryList view={view} entries={entries} density="compact" dateFormat={dateFormat} onSelect={(id) => void selected.push(id)} onScope={() => {}} />);
  await act(async () => void (await view.open("all", false)));
  await settle();
  return { fake, view, host, selected, list: host.querySelector<HTMLElement>('[role="listbox"]')! };
}

describe("History list", () => {
  test("rows keep service order in one listbox with one Tab stop, and only the selected option has aria-selected true", async () => {
    const { host, view } = await mount();
    await act(async () => view.select(oid(1), 1));
    expect(host.querySelectorAll('[role="listbox"]')).toHaveLength(1);
    expect(commits(host).map((o) => o.dataset.rowId)).toEqual([oid(0), oid(1), oid(2)]);
    expect(options(host).map((o) => o.getAttribute("aria-selected"))).toEqual(["false", "false", "false", "true", "false"]);
    const list = host.querySelector('[role="listbox"]')!;
    expect(list.getAttribute("tabindex")).toBe("0");
    expect(list.querySelectorAll("[tabindex]")).toHaveLength(0);
    expect(host.querySelector("svg [tabindex], svg[tabindex]")).toBeNull();
  });

  test("T174: a History row is not selectable: no select-text on the row, inside it, or on an ancestor", async () => {
    const { host } = await mount();
    const rows = options(host);
    expect(rows.length).toBeGreaterThan(2);
    for (const row of rows) {
      expect(row.closest(".select-text")).toBeNull();
      expect(row.querySelector(".select-text")).toBeNull();
    }
  });

  test("the accessible name starts with the HEAD labels and holds the parents and boundary texts, and the labels sit outside the graph cell", async () => {
    const { host } = await mount();
    const [head, , root] = commits(host).map((o) => o.getAttribute("aria-label")!);
    expect(head!.startsWith(`HEAD, branch main, Branches: main, Commit 0, ${short(0)}`)).toBe(true);
    expect(head).toContain(`1 parent, ${short(1)}`);
    expect(root).toContain("Root commit");
    expect(commits(host)[0]!.querySelector("svg")!.textContent).toBe("");
    expect([...commits(host)[0]!.querySelectorAll(".badge, .chip")].map((b) => text(b))).toEqual(["HEAD", "main"]);
  });

  test("arrow keys, Home, and End move the active row and select it at once; a click selects too", async () => {
    const { host, list, selected } = await mount();
    const key = async (k: string) => {
      await act(async () => void list.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })));
      await settle();
    };
    await act(async () => list.focus());
    await key("ArrowDown");
    expect(list.getAttribute("aria-activedescendant")).toBe(options(host)[1]!.id);
    expect(selected).toEqual([INDEX_ROW]);
    await key("End");
    expect(selected.at(-1)).toBe(oid(2));
    await key("Home");
    expect(list.getAttribute("aria-activedescendant")).toBe(options(host)[0]!.id);
    await act(async () => options(host)[2]!.click());
    await settle();
    expect(selected).toEqual([INDEX_ROW, oid(2), WORKING_ROW, oid(0)]);
  });

  test("an unborn branch says No commits yet and keeps the Working directory and Index options", async () => {
    const { host } = await mount({ total: 0, loaded: 0, startCount: 0, head: { state: "unborn", target: "refs/heads/main" } });
    expect(text(host)).toContain("No commits yet");
    expect(commits(host)).toHaveLength(0);
    expect(options(host)).toHaveLength(2);
  });

  const INVALID = "Some bytes of this commit are not valid UTF-8 and show as replacement characters.";

  test("a non-null encoding ends the row name with the declared encoding", async () => {
    const { host } = await mount({ total: 1, loaded: 1, text: () => ({ encoding: "ISO-8859-1" }) });
    expect(commits(host)[0]!.getAttribute("aria-label")!.endsWith("Declared encoding: ISO-8859-1")).toBe(true);
  });

  test("invalidUtf8 with a null encoding ends the row name with the invalid-bytes sentence", async () => {
    const { host } = await mount({ total: 1, loaded: 1, text: () => ({ subject: "Caf�", invalidUtf8: true }) });
    expect(commits(host)[0]!.getAttribute("aria-label")!.endsWith(INVALID)).toBe(true);
    expect(text(host)).not.toContain("Declared encoding");
  });

  test("invalidUtf8 with an encoding adds the invalid-bytes sentence after the declared encoding", async () => {
    const { host } = await mount({ total: 1, loaded: 1, text: () => ({ encoding: "ISO-8859-1", invalidUtf8: true }) });
    expect(commits(host)[0]!.getAttribute("aria-label")!.endsWith(`Declared encoding: ISO-8859-1, ${INVALID}`)).toBe(true);
  });

  test("the row line shows the Invalid UTF-8 label for a true invalidUtf8, after the encoding name when both are set", async () => {
    const { host } = await mount({ text: (i) => (i === 0 ? { invalidUtf8: true } : i === 1 ? { encoding: "ISO-8859-1", invalidUtf8: true } : {}) });
    const line = (i: number) => commits(host)[i]!.textContent!;
    expect(line(0)).toContain("Invalid UTF-8");
    expect(line(0)).not.toContain("ISO-8859-1");
    expect(line(1)).toMatch(/ISO-8859-1Invalid UTF-8/);
    expect(line(2)).not.toContain("Invalid UTF-8");
  });

  test("only the encoding and invalidUtf8 fields set the label: a subject with replacement characters, a null encoding, and invalidUtf8 false shows none", async () => {
    const { host } = await mount({ total: 1, loaded: 1, text: () => ({ subject: "Caf�" }) });
    expect(text(host)).not.toContain("Declared encoding");
    expect(text(host)).not.toContain(INVALID);
    expect(text(host)).not.toContain("Invalid UTF-8");
  });

  test("rows show the author time through the injected formatter, without the ISO 8601 UTC time", async () => {
    // A pinned zone and locale keep the test independent of the machine. Tokyo is UTC+9 without daylight saving time.
    const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tokyo" });
    const local = dateFormat.format(new Date(1577836800 * 1000));
    expect(local).toContain("9:00");
    const restoreWidth = stubListWidth(1000);
    const { host } = await mount({ total: 1, loaded: 1 }, { dateFormat }).finally(restoreWidth);
    expect(commits(host)[0]!.getAttribute("aria-label")).toContain(`, Ada, ${local}`);
    expect(text(commits(host)[0]!)).toContain(local.replace(/\s+/g, " "));
    expect(text(commits(host)[0]!)).not.toContain("2020-01-01T00:00:00Z");
  });

  test("a short ID is the first 12 hex digits", async () => {
    const { host } = await mount({ total: 1, loaded: 1 });
    expect(commits(host)[0]!.getAttribute("aria-label")).toContain(`, ${short(0)}, `);
    expect(commits(host)[0]!.getAttribute("aria-label")).not.toContain(oid(0).slice(0, 13));
  });
});

// plan.md "History graph design": the Working directory and Index rows sit above the commits.
describe("Working directory and Index rows", () => {
  const entry = (category: Entry["category"]): Entry => ({ category });
  const ENTRIES = [entry("unstaged"), entry("untracked"), entry("untracked"), entry("staged"), entry("staged")];

  test("they come first with the plan.md names and counts", async () => {
    const { host } = await mount({}, { entries: ENTRIES });
    const [working, index] = options(host);
    expect(working!.getAttribute("aria-label")).toBe("Working directory, 3 working changes");
    expect(index!.getAttribute("aria-label")).toBe("Index, 2 staged");
    for (const part of ["Working directory", "3 working changes"]) expect(text(working!)).toContain(part);
    for (const part of ["Index", "2 staged"]) expect(text(index!)).toContain(part);
  });

  test("a count of 1 takes the singular, a clean complete read reads Working tree clean, and conflicts add the Warning icon and the count", async () => {
    const one = await mount({}, { entries: [entry("unstaged")] });
    expect(options(one.host)[0]!.getAttribute("aria-label")).toBe("Working directory, 1 working change");
    const clean = await mount({}, { entries: [] });
    expect(options(clean.host)[0]!.getAttribute("aria-label")).toBe("Working directory, Working tree clean");
    expect(options(clean.host)[1]!.getAttribute("aria-label")).toBe("Index, 0 staged");
    const conflicted = await mount({}, { entries: [entry("conflicted"), entry("conflicted"), entry("unstaged")] });
    const row = options(conflicted.host)[0]!;
    expect(row.getAttribute("aria-label")).toBe("Working directory, 1 working change, 2 conflicted");
    // The row holds the Warning icon beside the conflict count, outside the graph cell.
    expect(row.querySelectorAll("svg:not(.graph-cell)")).toHaveLength(1);
    expect(options(clean.host)[0]!.querySelectorAll("svg:not(.graph-cell)")).toHaveLength(0);
  });

  test("before a complete read, both rows show the Loading placeholder", async () => {
    const { host } = await mount({}, { entries: null });
    expect(options(host).slice(0, 2).map((o) => o.getAttribute("aria-label"))).toEqual(["Working directory, Loading…", "Index, Loading…"]);
  });

  test("selecting either row calls the dock callback with its row ID", async () => {
    const { host, view, selected } = await mount({}, { entries: ENTRIES });
    await act(async () => view.select(INDEX_ROW, null));
    await settle();
    expect(options(host).map((o) => o.getAttribute("aria-selected"))).toEqual(["false", "true", "false", "false", "false"]);
    await act(async () => options(host)[0]!.click());
    await settle();
    expect(selected).toEqual([INDEX_ROW, WORKING_ROW]);
  });

  test("their cells draw the dotted lane-0 line down to the HEAD node, and no node of their own", async () => {
    const { host } = await mount({}, { entries: ENTRIES });
    for (const special of options(host).slice(0, 2)) {
      expect(special.querySelectorAll("svg .working-line")).toHaveLength(1);
      expect(special.querySelectorAll("svg circle")).toHaveLength(0);
    }
    // The HEAD row continues the line from its top edge to its node.
    expect(commits(host)[0]!.querySelectorAll("svg .working-line")).toHaveLength(1);
    expect(commits(host)[1]!.querySelectorAll("svg .working-line")).toHaveLength(0);
  });

  test("an unborn branch draws no line", async () => {
    const { host } = await mount({ total: 0, loaded: 0, startCount: 0, head: { state: "unborn", target: "refs/heads/main" } }, { entries: ENTRIES });
    expect(host.querySelectorAll(".working-line")).toHaveLength(0);
  });
});

// T358 and T362: row labels (plan.md "History graph design"). Feature 002 rows carry their own labels (contract Δ3), so the 001 pairing rule is gone.
describe("row labels", () => {
  const LONG = "feature/ACS-10545-a-very-long-branch-name-that-goes-on-and-on-and-on";
  const labels = (i: number) =>
    i === 0
      ? {
          labels: [
            { kind: "branch" as const, name: "main", invalidUtf8: false },
            { kind: "branch" as const, name: "topic", invalidUtf8: false },
            { kind: "remote" as const, name: "origin/main", invalidUtf8: false },
            { kind: "tag" as const, name: "v1", invalidUtf8: false },
          ],
        }
      : i === 1
        ? { labels: [{ kind: "branch" as const, name: "old", invalidUtf8: false }] }
        : {};
  const chips = (option: HTMLElement) => [...option.querySelectorAll<HTMLElement>(".chip")].map((c) => text(c));

  test("labels follow the HEAD badge: local branches, then remote-tracking branches, then tags", async () => {
    const { host } = await mount({ text: labels });
    const [head, second] = commits(host);
    expect([...head!.querySelectorAll(".badge")].map((b) => b.textContent)).toEqual(["HEAD"]);
    expect(chips(head!)).toEqual(["main", "topic", "origin/main", "v1"]);
    expect(chips(second!)).toEqual(["old"]);
    expect(head!.getAttribute("aria-label")!.startsWith("HEAD, branch main, Branches: main, topic, remote-tracking: origin/main, tags: v1, Commit 0, ")).toBe(true);
    expect(second!.getAttribute("aria-label")!.startsWith("Branches: old, Commit 1, ")).toBe(true);
  });

  test("the label region has no native title; a hover shows every label in the house tooltip, and the row name holds the same labels (001 plan.md \"Icons\")", async () => {
    const { host } = await mount({ text: labels });
    const option = commits(host)[0]!;
    const region = option.querySelector<HTMLElement>('[data-slot="row-labels"]')!;
    expect(region.hasAttribute("title")).toBe(false);
    expect(await hoverTooltip(region)).toEqual(["HEAD, branch main", "Branches: main, topic", "remote-tracking: origin/main", "tags: v1"]);
    expect(option.getAttribute("aria-label")).toStartWith("HEAD, branch main, Branches: main, topic, remote-tracking: origin/main, tags: v1, ");
  });

  test("each label has its kind icon, and its name ends with an ellipsis beyond 160 DIPs", async () => {
    const { host } = await mount({ text: labels });
    for (const chip of commits(host)[0]!.querySelectorAll<HTMLElement>(".chip")) {
      expect(chip.querySelector("svg")).not.toBeNull();
      const name = chip.querySelector<HTMLElement>("[data-chip-name]")!;
      expect(name.className.split(/\s+/)).toEqual(expect.arrayContaining(["truncate", "max-w-[160px]"]));
    }
  });

  test("the labels of one row take at most half of the subject cell; the rest collapse into one +<n> chip", () => {
    expect(fitChips([50, 50, 50], 200, 30)).toBe(3);
    expect(fitChips([50, 50, 50], 120, 30)).toBe(1);
    expect(fitChips([50, 50, 50], 140, 30)).toBe(2);
    expect(fitChips([50, 50, 50], 20, 30)).toBe(0);
  });

  test("the label fit counts the gap between labels, so the +<n> chip never clips its count", () => {
    expect(fitChips([50, 50, 50], 158, 30, 4)).toBe(3);
    expect(fitChips([50, 50, 50], 154, 30, 4)).toBe(2);
    expect(fitChips([50, 50, 50], 137, 30, 4)).toBe(1);
  });

  test("the label measure copy gives each label and the +<n> chip the chip box", async () => {
    const { host } = await mount({ text: labels });
    const copy = commits(host)[0]!.querySelector<HTMLElement>('[data-slot="row-labels"] > [aria-hidden="true"].invisible')!;
    expect([...copy.children].map((c) => c.classList.contains("chip-measure"))).toEqual([true, true, true, true, true]);
    expect(copy.querySelectorAll(".chip").length).toBe(0);
  });

  test("the branch label of HEAD never falls into the +<n> chip", async () => {
    const saved = [Object.getOwnPropertyDescriptor(HTMLElement.prototype, "getBoundingClientRect"), globalThis.ResizeObserver] as const;
    // Each label is 100 px wide, and half of the subject cell is `room`.
    let room = 0;
    const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth")!;
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => room * 2 });
    HTMLElement.prototype.getBoundingClientRect = function () {
      return { width: this.classList.contains("chip-measure") ? 100 : 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0 } as DOMRect;
    };
    globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as never;
    try {
      const names = async (size: number) => {
        room = size;
        const { host } = await mount({ text: labels, head: { state: "branch", target: "refs/heads/topic", oid: oid(0) } });
        const chips = [...commits(host)[0]!.querySelectorAll<HTMLElement>('[data-slot="row-labels"] > .chip')];
        expect(chips.filter((c) => c.classList.contains("min-w-0")).map((c) => c.textContent)).toEqual(["topic"]);
        return chips.map((c) => c.textContent);
      };
      expect(await names(1000)).toEqual(["main", "topic", "origin/main", "v1"]);
      expect(await names(310)).toEqual(["main", "topic", "+2"]);
      expect(await names(210)).toEqual(["topic", "+3"]);
      expect(await names(40)).toEqual(["topic", "+3"]);
    } finally {
      if (saved[0] === undefined) delete (HTMLElement.prototype as { getBoundingClientRect?: unknown }).getBoundingClientRect;
      else Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", saved[0]);
      globalThis.ResizeObserver = saved[1];
      if (own === undefined) delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      else Object.defineProperty(HTMLElement.prototype, "clientWidth", own);
    }
  });

  test("the labels share one region that takes at most half of the subject cell and clips at its edge", async () => {
    const long = (i: number) => (i === 0 ? { subject: "Change 1", labels: [{ kind: "branch" as const, name: LONG, invalidUtf8: false }, { kind: "remote" as const, name: `origin/${LONG}`, invalidUtf8: false }] } : {});
    const { host } = await mount({ total: 1, loaded: 1, text: long, head: { state: "branch", target: `refs/heads/${LONG}`, oid: oid(0) } });
    const option = commits(host)[0]!;
    const region = option.querySelector<HTMLElement>('[data-slot="row-labels"]')!;
    expect(region !== null).toBe(true);
    expect(region.className.split(/\s+/)).toEqual(expect.arrayContaining(["max-w-[max(50%,min(80%,16em,var(--larger)))]", "overflow-hidden", "min-w-0"]));
    // The subject sits outside the label region and keeps its own ellipsis.
    const subject = [...option.querySelectorAll<HTMLElement>("span")].find((s) => s.textContent === "Change 1")!;
    expect(region.contains(subject)).toBe(false);
    expect(subject.className.split(/\s+/)).toEqual(expect.arrayContaining(["min-w-0", "truncate"]));
    expect(option.getAttribute("aria-label")!.startsWith(`HEAD, branch ${LONG}, Branches: ${LONG}, remote-tracking: origin/${LONG}, Change 1`)).toBe(true);
  });
});

// Spec FR-008 and FR-042: a Refresh keeps the selected commit only while the user did not select another row during the reopen.
describe("Refresh and a newer keyboard selection", () => {
  const selectedRow = (host: HTMLElement) => host.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')?.dataset.rowId ?? null;
  async function keys(list: HTMLElement, ...names: string[]) {
    for (const k of names) {
      await act(async () => void list.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })));
      await settle();
    }
  }

  // While the load is held, the new view serves `loaded` rows. The user's last row and the row below it follow from that.
  for (const { loaded, moves, last, next } of [
    { loaded: 3, moves: ["Home", "ArrowDown", "ArrowDown"], last: oid(0), next: oid(1) },
    { loaded: 0, moves: ["Home", "ArrowDown"], last: INDEX_ROW, next: oid(0) },
  ]) {
    test(`a keyboard move while the Refresh load runs wins over the kept commit (${loaded} rows while held)`, async () => {
      const hold: { load?: boolean } = {};
      const { fake, view, host, list } = await mount({ loaded, hold });
      await act(async () => list.focus());
      await act(async () => view.select(oid(1), 1));
      await settle();
      hold.load = true;
      void view.refresh();
      await settle();
      expect(fake.held()).toBe(1);
      await keys(list, ...moves);
      expect(selectedRow(host)).toBe(last);
      const active = list.getAttribute("aria-activedescendant");
      await act(async () => fake.release());
      await settle();
      expect(view.getState().selection?.id).toBe(last);
      expect(selectedRow(host)).toBe(last);
      expect(list.getAttribute("aria-activedescendant")).toBe(active);
      await keys(list, "ArrowDown");
      expect(selectedRow(host)).toBe(next);
    });

    test(`without a keyboard move, the Refresh load selects the kept commit (FR-008, ${loaded} rows while held)`, async () => {
      const hold: { load?: boolean } = {};
      const { fake, view, host, list } = await mount({ loaded, hold });
      await act(async () => list.focus());
      await act(async () => view.select(oid(1), 1));
      await settle();
      hold.load = true;
      void view.refresh();
      await settle();
      await act(async () => fake.release());
      await settle();
      expect(view.getState().selection?.id).toBe(oid(1));
      expect(selectedRow(host)).toBe(oid(1));
    });
  }

  for (const mode of ["highlight", "filter"] as const) {
    test(`with a ${mode} search, a keyboard move while the Refresh search runs wins over the kept commit`, async () => {
      const hold: { search?: boolean } = {};
      const { fake, view, host, list } = await mount({ matches: () => true, hold });
      await act(async () => void (await view.search("Commit", mode)));
      await settle();
      await act(async () => list.focus());
      await act(async () => view.select(oid(1), 1));
      await settle();
      hold.search = true;
      void view.refresh();
      await settle();
      expect(fake.held()).toBe(1);
      // The new view serves no row before its search ends.
      await keys(list, "Home", "ArrowDown");
      expect(selectedRow(host)).toBe(INDEX_ROW);
      const active = list.getAttribute("aria-activedescendant");
      await act(async () => fake.release());
      await settle();
      expect(view.getState().search).toMatchObject({ mode, state: "finished" });
      expect(view.getState().selection?.id).toBe(INDEX_ROW);
      expect(selectedRow(host)).toBe(INDEX_ROW);
      expect(list.getAttribute("aria-activedescendant")).toBe(active);
      await keys(list, "ArrowDown");
      expect(selectedRow(host)).toBe(oid(0));
    });

    test(`with a ${mode} search and no keyboard move, the Refresh search keeps the selected commit (FR-008, FR-042)`, async () => {
      const hold: { search?: boolean } = {};
      const { fake, view, host, list } = await mount({ matches: () => true, hold });
      await act(async () => void (await view.search("Commit", mode)));
      await settle();
      await act(async () => list.focus());
      await act(async () => view.select(oid(1), 1));
      await settle();
      hold.search = true;
      void view.refresh();
      await settle();
      await act(async () => fake.release());
      await settle();
      expect(view.getState().selection?.id).toBe(oid(1));
      expect(selectedRow(host)).toBe(oid(1));
    });
  }
});

// 012 T046 run: F5 sent `openHistory` while a workspace read held the newer generation. Feature 001 contract §9 rule: REPOSITORY_CHANGED sends one new request with the current generation.
describe("History open retry", () => {
  const ok = (result: unknown): BridgeResponse => ({ requestId: "r", state: "succeeded", result });
  const workspace = (generation: number): WorkspaceSnapshot => ({
    generation,
    snapshotId: crypto.randomUUID(),
    readKind: "full",
    identity: { worktreeRoot: String.raw`C:\repo`, gitDirectory: String.raw`C:\repo\.git`, commonDirectory: String.raw`C:\repo\.git`, indexPath: String.raw`C:\repo\.git\index`, objectFormat: "sha1", refFormat: "files" },
    head: { state: "branch", target: "refs/heads/main", oid: oid(0) },
    operationState: "normal",
    bisect: "none",
    recoveryState: "ready",
    completeness: { state: "complete" },
    hunkEligibility: { eligible: true },
    location: { kind: "native" },
    submoduleNotice: { count: 0, paths: [], filter: "applied" },
    entryCount: 0,
    entries: [],
    cursor: null,
  });

  // The real request store, wired as `Workbench.tsx` wires it. The test answers each workspace read. The service rejects an older generation.
  async function opened() {
    const fake = createFake({ total: 3, loaded: 3 });
    const reads: ((response: BridgeResponse) => void)[] = [];
    const never = () => new Promise<BridgeResponse>(() => {});
    const requests = createRequests({
      bridge: { restoreWorkspace: never, readWorkspace: () => new Promise((resolve) => void reads.push(resolve)), readEntries: never, readRefs: never, readStashes: never, readBisect: never, readComparison: never, cancel: () => Promise.resolve(ok({})) },
      clock: { setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {} },
      focus: { hasFocus: () => false, subscribe: () => () => {} },
    });
    let service = 9;
    const sent: number[] = [];
    const view = createHistoryView(
      {
        ...fake.bridge,
        openHistory: (target, payload, onProgress) => {
          sent.push(target.repositoryGeneration);
          const rejected = Promise.resolve<BridgeResponse>({ requestId: "r", state: "rejected", code: "REPOSITORY_CHANGED", repositoryGeneration: service });
          return requests.track(target.repositoryGeneration < service ? rejected : fake.bridge.openHistory(target, payload, onProgress));
        },
      },
      () => requests.target()!,
      undefined,
      requests.readsSettled,
    );
    const answer = (generation: number | null) =>
      reads.shift()!(generation === null ? { requestId: "r", state: "failed", code: "GIT_FAILED" } : { ...ok(workspace(generation)), repositoryGeneration: generation });
    requests.open({ repositoryId: TARGET().repositoryId, generation: 9, worktreeKey: "e".repeat(64) });
    answer(9);
    await settle();
    await view.open("all", false);
    view.select(oid(1), 1);
    await settle();
    // F5 sends a refresh read and the open together. A change read in flight already moved the service to generation 10.
    service = 10;
    requests.refresh();
    requests.refresh();
    return { fake, view, sent, answer, reads };
  }

  test("the retry waits until no workspace read is in flight and sends the generation of the last reply; the kept commit returns", async () => {
    const { fake, view, sent, answer } = await opened();
    const opening = view.open("all");
    await settle();
    expect(sent).toEqual([9, 9]);
    expect(view.getState().opening).toBe(true);
    answer(10);
    await settle();
    expect(sent).toEqual([9, 9]);
    answer(10);
    await opening;
    await settle();
    expect(sent).toEqual([9, 9, 10]);
    expect(view.getState().openFailure).toBeNull();
    expect(view.getState().view?.viewId).toBe(viewIdOf(2));
    expect(fake.of("readHistoryRows")).toContainEqual(expect.objectContaining({ viewId: viewIdOf(2), at: { oid: oid(1) }, text: "none" }));
    expect(view.getState().selection?.id).toBe(oid(1));
  });

  test("a retry that the service rejects again keeps openFailure", async () => {
    const { view, sent, answer } = await opened();
    const opening = view.open("all");
    await settle();
    answer(null);
    answer(null);
    await opening;
    expect(sent).toEqual([9, 9, 9]);
    expect(view.getState().openFailure?.code).toBe("REPOSITORY_CHANGED");
  });

  test("a newer open during the wait wins; the older open sends no retry", async () => {
    const { view, sent, answer } = await opened();
    const older = view.open("all");
    await settle();
    const newer = view.open("all");
    await settle();
    expect(sent).toEqual([9, 9, 9]);
    answer(10);
    answer(10);
    await Promise.all([older, newer]);
    await settle();
    expect(sent).toEqual([9, 9, 9, 10]);
    expect(view.getState().openFailure).toBeNull();
    expect(view.getState().view?.viewId).toBe(viewIdOf(2));
  });
});

// Plan.md D6: a row read sized for the rows of a running load. The load ends during the read and a new window comes.
describe("History row reads after a load end", () => {
  const ticks = async () => {
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  };

  test("a read that returned every row it asked for starts the next read, so the window of a demand during the read loads", async () => {
    const fake = createFake({ total: 400, loaded: 7, hold: { load: true } });
    const view = createHistoryView(fake.bridge, TARGET);
    await view.open("all", false);
    await ticks();
    const textReads = () => fake.of("readHistoryRows").filter((p) => p.text === "rows");
    // The load reports 7 rows at once, so the first row read asks for 7.
    view.demand(0, 9, false, 9);
    expect(view.getState().viewRows).toBe(7);
    fake.release();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(textReads().map((p) => p.count)).toEqual([7]);
    // The load ended during the read. A demand comes before the read replies.
    expect([view.getState().load, view.getState().viewRows]).toEqual([null, 400]);
    view.demand(0, 20, false, 20);
    await ticks();
    expect(textReads().map((p) => (p.at as { row: number }).row)).toEqual([0, 0]);
    expect(view.windowReady()).toBe(true);
  });
});

// Data-model §8 and plan.md D6 "Cache": one row read in flight per view, and the latest request wins. Contract Δ8: a stale code makes the view stale. A `DEADLINE` does not.
describe("History row reads after a failed or canceled read", () => {
  const ticks = async () => {
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  // `reply` gives the response of text row read n, or null for the fake response. The cap stops a read loop of a broken store.
  function setup(reply: (n: number) => BridgeResponse | null) {
    const fake = createFake({ total: 400, loaded: 400 });
    let n = 0;
    const bridge: typeof fake.bridge = {
      ...fake.bridge,
      readHistoryRows: (target, payload) => {
        const response = payload.text === "rows" && "row" in payload.at && n < 20 ? reply(n++) : null;
        if (response === null) return fake.bridge.readHistoryRows(target, payload);
        fake.calls.push({ operation: "readHistoryRows", payload });
        return new Promise((resolve) => setTimeout(() => resolve(response), 0));
      },
    };
    const view = createHistoryView(bridge, TARGET);
    const pageReads = () => fake.of("readHistoryRows").filter((p) => p.text === "rows" && "row" in (p.at as object)).map((p) => (p.at as { row: number }).row);
    return { fake, view, pageReads };
  }
  const DEADLINE: BridgeResponse = { requestId: "r", state: "failed", code: "DEADLINE" };

  test("a DEADLINE read with a demand for a new window during it starts a read for that window", async () => {
    const { view, pageReads } = setup((n) => (n === 0 ? DEADLINE : null));
    await view.open("all", false);
    await ticks();
    view.demand(0, 9, false, 9);
    await flush();
    expect(pageReads()).toEqual([0]);
    view.demand(130, 140, false, 140);
    await ticks();
    expect(pageReads()).toEqual([0, 128]);
    expect(view.getState().stale).toBeNull();
    expect(view.windowReady()).toBe(true);
  });

  test("a repeating DEADLINE starts no read without a new demand", async () => {
    const { view, pageReads } = setup(() => DEADLINE);
    await view.open("all", false);
    await ticks();
    view.demand(0, 9, false, 9);
    await flush();
    view.demand(130, 140, false, 140);
    await ticks();
    // One read for the demand during the first read. Its failure starts no other read.
    expect(pageReads()).toEqual([0, 128]);
    await ticks();
    expect(pageReads()).toEqual([0, 128]);
  });

  test("a read that has no rows yet, with a demand for a new window during it, starts a read for that window", async () => {
    const { view, pageReads } = setup((n) => (n === 0 ? { requestId: "r", state: "succeeded", result: { target: "unknown", rowCount: 400, lanes: 1, complete: true, bytes: 0 } } : null));
    await view.open("all", false);
    await ticks();
    view.demand(0, 9, false, 9);
    await flush();
    view.demand(130, 140, false, 140);
    await ticks();
    expect(pageReads()).toEqual([0, 128]);
    expect(view.windowReady()).toBe(true);
  });

  test("a GIT_FAILED read makes the view stale, and the demand during it starts no read", async () => {
    const { view, pageReads } = setup(() => ({ requestId: "r", state: "failed", code: "GIT_FAILED", result: {} }));
    await view.open("all", false);
    await ticks();
    view.demand(0, 9, false, 9);
    await flush();
    view.demand(130, 140, false, 140);
    await ticks();
    expect(pageReads()).toEqual([0]);
    expect(view.getState().stale?.code).toBe("GIT_FAILED");
  });

  test("a read that a newer text read cancels (contract Δ3) starts a read for the demand during it", async () => {
    const { view, pageReads } = setup((n) => (n === 1 ? { requestId: "r", state: "canceled", code: "CANCELED" } : null));
    await view.open("all", false);
    await ticks();
    view.demand(0, 9, false, 9);
    await ticks();
    expect(view.getState().complete).toBe(true);
    view.demand(130, 140, false, 140);
    await flush();
    expect(pageReads()).toEqual([0, 128]);
    view.demand(260, 270, false, 270);
    await ticks();
    expect(pageReads()).toEqual([0, 128, 256]);
    expect(view.getState().stale).toBeNull();
    expect(view.windowReady()).toBe(true);
  });

  test("End during a page read selects the last commit and cancels no text read (spec FR-009, contract Δ3)", async () => {
    const { fake, view } = setup(() => null);
    await view.open("all", false);
    await ticks();
    view.demand(0, 9, false, 9);
    await ticks();
    view.demand(130, 140, false, 140);
    await flush();
    await view.end();
    await ticks();
    expect(view.getState().selection?.id).toBe(oid(399));
    expect(fake.canceledTexts()).toBe(0);
  });
});

// Contract Δ8 condition 4: a `failed` OUTPUT_LIMIT makes the view stale. A `limited` OUTPUT_LIMIT states the limit and keeps the view fresh.
describe("OUTPUT_LIMIT by response state", () => {
  const FAILED: BridgeResponse = { requestId: "r", state: "failed", code: "OUTPUT_LIMIT", result: {} };

  test("a failed OUTPUT_LIMIT row read makes the view stale and shows Refresh", async () => {
    const fake = createFake({ total: 400, loaded: 400 });
    const bridge: typeof fake.bridge = {
      ...fake.bridge,
      readHistoryRows: (target, payload) => (payload.text === "rows" ? new Promise((resolve) => setTimeout(() => resolve(FAILED), 0)) : fake.bridge.readHistoryRows(target, payload)),
    };
    const view = createHistoryView(bridge, TARGET);
    const host = await show(<HistoryList view={view} entries={[]} density="compact" dateFormat={UTC} onSelect={() => {}} onScope={() => {}} />);
    await act(async () => void (await view.open("all", false)));
    await settle();
    expect(view.getState().stale?.code).toBe("OUTPUT_LIMIT");
    expect(text(host)).toContain("Arbareto cannot continue this history list: OUTPUT_LIMIT.");
    expect([...host.querySelectorAll("button")].some((b) => text(b) === "Refresh")).toBe(true);
  });

  test("a failed OUTPUT_LIMIT load makes the view stale and sets no limit", async () => {
    const { view } = await mount({ total: 1_000_000, loaded: 0, loadResponse: () => ({ ...FAILED, result: { rows: 0, complete: false } }) });
    await settle();
    expect(view.getState()).toMatchObject({ stale: { code: "OUTPUT_LIMIT" }, limit: null, load: null });
  });

  test("a limited OUTPUT_LIMIT load sets the limit and keeps the view fresh", async () => {
    const { view } = await mount({ total: 1_000_000, loaded: 0, loadResponse: () => ({ requestId: "r", state: "limited", code: "OUTPUT_LIMIT", result: { rows: 0, complete: false, reason: "HISTORY_VIEW_COMMITS" } }) });
    await settle();
    expect(view.getState()).toMatchObject({ stale: null, limit: { reason: "HISTORY_VIEW_COMMITS" }, load: null });
  });

  test("a limited OUTPUT_LIMIT search ends refused and keeps the view fresh", async () => {
    const { view } = await mount({ total: 300, loaded: 300, matches: (i) => i % 10 === 5, searchResponse: () => ({ requestId: "r", state: "limited", code: "OUTPUT_LIMIT", result: { reason: "HISTORY_VIEW_COMMITS" } }) });
    await act(async () => void (await view.search("Commit", "filter")));
    await settle();
    expect(view.getState().search?.state).toBe("refused");
    expect(view.getState().stale).toBeNull();
  });
});
